'use strict';

const records = require('../data/card-catalog.json').records;
const current = require('../data/current-visible-state');
const slots = require('../data/current-script-slots');
const activity = require('../data/current-activity');
const globals = require('./global-info-state');
const runtime = require('./spell-runtime-context');

const IDs = new Set(['BG34_170t', 'BG34_170t2', 'BG34_170t3'].flatMap(id => [id, id + '_G']));
const keys = ['VolumizerAttackBuff', 'VolumizerHealthBuff'];
const usedSlot = 'TAG_SCRIPT_DATA_NUM_6';
const qualityCardId = 'BG34_170e';
const validAxes = values => values.every(value => Number.isSafeInteger(value) && value >= 0);

function qualityLayer(entity, owner) {
  if (!Array.isArray(entity.enchantments)) return null;
  const marks = entity.enchantments.filter(mark => mark.cardId === qualityCardId);
  if (marks.length === 0) return [0, 0];
  if (marks.length !== 1) return null;
  const mark = marks[0];
  if (mark.projectionOnly === true) {
    const axes = [mark.tagScriptDataNum1, mark.tagScriptDataNum2];
    return validAxes(axes) ? axes : null;
  }
  const tags = mark.sourceTags;
  const raw = { id: mark.entityId, cardId: mark.cardId, tags, tagSnapshot: mark.tagSnapshot, tagSources: mark.tagSources };
  if (!current.visible(raw, { types: ['ENCHANTMENT'], zones: ['PLAY'] }) || tags.ATTACHED !== entity.id
      || tags.CONTROLLER !== owner || tags.CREATOR_DBID !== records.BG34_170pe.identity.dbfId) return null;
  const axes = [1, 2].map(slot => slots.read(raw, slot).value);
  return validAxes(axes) ? axes : null;
}

function setQualityMark(entity, [attack, health]) {
  entity.enchantments = (entity.enchantments ?? []).filter(mark => mark.cardId !== qualityCardId);
  if (attack || health) entity.enchantments.push({ cardId: qualityCardId, attachedEntityId: entity.id,
    tagScriptDataNum1: attack, tagScriptDataNum2: health, projectionOnly: true });
}

function mergeQuality(origins, state) {
  // Bob owns the offer, but the local player's aura already applies in the Tavern.
  const layers = origins.map(entity => qualityLayer(entity, state.playerId));
  if (layers.some(layer => !layer)) return null;
  const known = globals.select(state), total = keys.map(key => known?.[key]);
  // A positive current counter and its matching attachments can establish the
  // other axis's zero before the client ever prints that player counter.
  for (const [i, value] of total.entries()) if (value == null) {
    const other = total[1 - i], applied = layers.filter(layer => layer.some(Boolean));
    if (other > 0 && applied.length && applied.every(layer => layer[1 - i] === other && layer[i] === 0)) total[i] = 0;
  }
  if (!validAxes(total)) return null;
  return { total, carried: total.map((_, i) => layers.reduce((sum, layer) => sum + layer[i], 0)) };
}

function definitionBound(card) {
  const row = records[card?.id];
  return IDs.has(card?.id) && card.dbfId === row.identity.dbfId && card.text === row.printed.templateText;
}

function axesFor(cardId, first, second) {
  return cardId.startsWith('BG34_170t2') ? [0, first] : [first, second ?? 0];
}

function increment(source, cardFor) {
  if (!IDs.has(source?.cardId) || typeof cardFor !== 'function' || !definitionBound(cardFor(source.cardId))) return null;
  const printed = records[source.cardId].printed;
  const used = slots.read(source, 6).value;
  if (used !== 0 || activity.read(source, 'SILENCED').value !== false || activity.read(source, 'DORMANT').value !== false) return null;
  const firstAxis = slots.read(source, 2).value, secondAxis = slots.read(source, 3).value;
  if (firstAxis !== printed.scriptSlots[1] || secondAxis !== printed.scriptSlots[2]) return null;
  return axesFor(source.cardId, firstAxis, secondAxis);
}

function retainedQuality(row, cards) {
  const quality = row.volumizerQuality;
  if (quality?.schemaVersion !== 1 || quality.status !== 'bound' || quality.sourceSha256 !== cards.cardsSource?.sha256) return null;
  const [attack, health] = [quality.attack, quality.health];
  return validAxes([attack, health, quality.before?.attack, quality.before?.health])
    && row.attack >= quality.before.attack + attack && row.maxHealth >= quality.before.health + health
    ? [attack, health] : null;
}

function ownedRows(board, hand, owner) {
  return [...board, ...hand].filter(row => IDs.has(row.cardId) && row.tags.CONTROLLER === owner
    && Number.isSafeInteger(row.tags.ATK) && Number.isSafeInteger(row.tags.HEALTH));
}

function project(draft, before, source, cardFor) {
  if (!IDs.has(source?.cardId) || !current.visible(source, { zones: ['HAND'] })) return [];
  const delta = increment(source, cardFor);
  if (!delta) return [];
  return applyDelta(draft, before, source, delta);
}

function projectRetained(draft, before, source, cardFor) {
  if (source.unusedRetainedVolumizer !== true || source.tags.ZONE !== 'HAND'
    || !require('./planning-state').isGeneratedProjection(source) || !definitionBound(cardFor(source.cardId)))
    return project(draft, before, source, cardFor);
  const [, attack, health] = records[source.cardId].printed.scriptSlots;
  return applyDelta(draft, before, source, axesFor(source.cardId, attack, health));
}

function applyDelta(draft, before, source, delta) {
  const known = globals.select(draft);
  for (const [index, key] of keys.entries()) {
    if (delta[index] && Number.isSafeInteger(known?.[key])) {
      draft.globalInfo = { ...draft.globalInfo, [key]: known[key] + delta[index] };
    }
  }
  return ownedRows(draft.board, draft.hand, before.playerId).map(row => {
    const layer = qualityLayer(row, before.playerId);
    row.tags.ATK += delta[0];
    row.tags.HEALTH += delta[1];
    if (layer) setQualityMark(row, layer.map((value, i) => value + delta[i]));
    if (row.id === source.id) row.tags[usedSlot] = 1;
    return { sourceId: String(source.id), targetId: String(row.id), effectId: 'volumizer-first-use',
      phase: 'recruit', lifetime: 'permanent', attack: delta[0], health: delta[1], uncertainty: 'deterministic' };
  });
}

function capture(state, action, cardFor) {
  const owner = state.humanPlayer()?.playerId, raw = state.entities.get(action.entityId);
  const source = raw && (state.currentEntity?.(raw) ?? raw), handSource = current.visible(source, { zones: ['HAND'] });
  const delta = handSource && source.tags.CONTROLLER === owner ? increment(source, cardFor) : null;
  const observed = require('../bg-extras').currentPlayerGlobals(state, { fields: keys });
  const totals = globals.select(observed);
  const rows = [...state.entities.values()].filter(row => current.visible(row));
  const recipients = ownedRows(rows, [], owner).map(row => ({ id: row.id, cardId: row.cardId, zone: row.tags.ZONE,
    attack: row.tags.ATK, health: row.tags.HEALTH }));
  const use = source?.tagSources?.[usedSlot];
  return { context: runtime.observedStamp(state), line: state.parser.lineNumber, delta, totals: keys.map(key => totals?.[key] ?? null),
    recipients, use: use?.channel === 'PowerTaskList' && use.cardId === action.cardId && current.currentTag(source, usedSlot)
      && source.tags[usedSlot] === 1 ? use.line : null };
}

function verify(action, before, after) {
  const a = before.volumizerFirstUse, b = after.volumizerFirstUse;
  if (!a?.delta) return true;
  if (!b || !require('node:util').isDeepStrictEqual(a.context, b.context) || !(b.use > a.line && b.use <= b.line)) return false;
  if (!a.delta.every((amount, i) => !amount || (a.totals[i] === null ? b.totals[i] >= amount : b.totals[i] === a.totals[i] + amount))) return false;
  const matches = a.recipients.every(row => {
    if (row.id === action.entityId && action.magneticExpected) return true;
    const next = b.recipients.find(candidate => candidate.id === row.id && candidate.cardId === row.cardId);
    return next?.zone === (row.id === action.entityId ? 'PLAY' : row.zone)
      && next.attack >= row.attack + a.delta[0] && next.health >= row.health + a.delta[1];
  });
  if (matches) action.volumizerFirstUseReceipt = { sourceEntityId: action.entityId, sourceCardId: action.cardId,
    attack: a.delta[0], health: a.delta[1], from: a.totals, to: b.totals, usedAt: b.use, actualGainConfirmed: true };
  return matches;
}

module.exports = { IDs, definitionBound, project, projectRetained, capture, verify, qualityLayer, mergeQuality, setQualityMark, retainedQuality };
