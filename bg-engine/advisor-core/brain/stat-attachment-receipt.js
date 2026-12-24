'use strict';
const { attachmentIncrements } = require('./guide-magnetic-receipt');
const { rules } = require('../data/tavern-spell-mechanisms.json');
const AXES = ['TAG_SCRIPT_DATA_NUM_1', 'TAG_SCRIPT_DATA_NUM_2'];
const PERFECT_VISION = 'BG28_838';
const ABSOLUTE_MARK = 'BG28_838e';
const implicitMarks = {
  BG28_168: 'BG28_168e', BG28_503: 'BG28_503e', BG28_520: 'BG28_520e',
  BG28_825: 'BG28_825e', BG28_897: 'BG28_897e', BG28_966: 'BG28_966e',
  BG33_813: 'BG33_813e', BG34_990: 'BG34_990e', BG36_246: 'BG36_246e', BG36_624: 'BG36_624e',
  BG31_881: 'BG31_881te',
  BG36_883: 'BG36_883e2',
  BG36_301t: 'BG36_301te',
};
const fourMarks = { BG33_811: 'BG33_811e', BG33_812: 'BG33_812e', BG35_951: 'BG35_951e' };
const implicitSources = new Map(Object.entries({ ...implicitMarks, ...fourMarks }).map(([spell, mark]) => [mark, spell]));
const SPELL_MARKS = {
  ...Object.fromEntries([...implicitSources].map(([mark, spell]) => [spell, [mark]])),
  BG31_880: ['BG31_880te', 'BG31_880te2'],
  BG31_886: ['BG31_886te', 'BG31_886t2e'],
  [PERFECT_VISION]: [ABSOLUTE_MARK],
};
const markIds = new Set([...Object.values(SPELL_MARKS).flat(), 'BG31_881te2', 'BG34_272e']);
const key = (cardId, targetId) => cardId + ':' + targetId;

function recordsProvenance(cardId, tag) {
  return markIds.has(cardId) && (AXES.includes(tag) || tag === 'ZONE' && implicitSources.has(cardId));
}

function primaryEvent(event, spell) {
  const cardId = implicitMarks[spell?.cardId];
  return cardId ? { ...event, statAttachmentCardId: cardId, primarySpellEffect: true,
    sourceEntityId: spell.id ?? spell.entityId, sourceCardId: spell.cardId } : event;
}

function fromEvents(events, spell) {
  const marks = new Map(), sourceId = spell.id ?? spell.entityId;
  for (const event of events ?? []) {
    const cardId = event.statAttachmentCardId ?? implicitMarks[spell.cardId];
    if (!cardId || !event.primarySpellEffect || event.sourceEntityId !== sourceId
      || event.sourceCardId !== spell.cardId || !(event.attack || event.health)) continue;
    const stamp = key(cardId, event.targetId);
    const row = marks.get(stamp) ?? { cardId, targetId: event.targetId, attack: 0, health: 0 };
    row.attack += event.attack;
    row.health += event.health;
    marks.set(stamp, row);
  }
  return [...marks.values()];
}

function capture(state, action, rows) {
  const ledger = state.parser?.lifeResourceLedger?.(), ids = SPELL_MARKS[action.cardId];
  if (!ledger?.hasTaskMetadata || !ids) return null;
  const isAssignment = action.cardId === PERFECT_VISION;
  const matches = frame => frame.entityId === action.entityId && frame.cardId === action.cardId
    && frame.owner === state.humanPlayer()?.playerId && frame.targetId === action.target;
  const open = new Set(ledger.frames.map(frame => frame.frameId));
  const casts = isAssignment ? (state.entities.get(action.entityId)?.zoneTransitions ?? [])
    .filter(move => move.from === 'HAND' && move.to !== 'HAND' && !move.initial
      && move.cardId === action.cardId && move.channel === 'PowerTaskList')
    .flatMap(move => (move.causes ?? []).filter(frame => frame.type === 'PLAY' && matches(frame))
      .map(frame => ({ line: frame.line, taskListId: move.taskListId }))) : [];
  return { line: state.parser.lineNumber, streamId: ledger.streamId, epoch: ledger.epoch,
    marks: rows.filter(e => ids.includes(e.cardId) && e.tags.CARDTYPE === 'ENCHANTMENT' && e.tags.ZONE === 'PLAY')
      .map(e => {
        const { CARDTYPE: cardType, ZONE: zone, CONTROLLER: controller, ATTACHED: attached,
          CREATOR: creator, CREATOR_DBID: creatorDbf } = e.tags;
        const sourceId = implicitSources.get(e.cardId), origin = state.entities.get(creator);
        const implicit = sourceId && creatorDbf === rules[sourceId]?.dbfId
          && origin?.cardId === sourceId && origin.tags.CONTROLLER === controller;
        const scriptData = Object.fromEntries(Object.entries(e.tags).filter(([tag]) => /^TAG_SCRIPT_DATA_NUM_/.test(tag)));
        // The first application can omit the artwork's script slots, even
        // with a quality bonus. Its exact originating spell held the pair.
        const observations = AXES.map((axis, index) => {
          if (Object.hasOwn(scriptData, axis)) return e.tagSources?.[axis] ?? null;
          if (!implicit) return null;
          const value = origin.tags[axis] ?? (rules[sourceId].printedSlots[index] === 0 ? 0 : null);
          if (!Number.isSafeInteger(value)) return null;
          scriptData[axis] = value;
          return e.tagSources?.ZONE ?? null;
        });
        const assignmentCastLine = casts.find(cast => observations.every(observation => observation?.channel === 'PowerTaskList'
          && observation.line > cast.line && ledger.taskBelongsTo(cast.taskListId, observation.taskListId)
          && observation.causes?.some(frame => matches(frame) && !open.has(frame.frameId)
            && ['PLAY', 'POWER'].includes(frame.type))))?.line;
        return { id: e.id, cardId: e.cardId, cardType, zone, controller, attached, creator, creatorDbf,
          scriptData, observations, ...(isAssignment ? { assignmentCastLine } : {}) };
      }) };
}

function collectMarks(prior, next, owner, cardId, sourceIds, matchesCast) {
  if (!prior || !next || prior.streamId !== next.streamId || prior.epoch !== next.epoch) return null;
  const old = new Map(prior.marks.map(row => [row.id, row]));
  const observedForCast = source => {
    if (source?.channel !== 'PowerTaskList' || source.line <= prior.line || source.line > next.line) return false;
    const frame = source.causes?.findLast(f => ['PLAY', 'POWER'].includes(f.type) && f.cardId === cardId);
    return frame?.owner === owner && frame.line > prior.line && matchesCast(frame, source.line);
  };
  const deltas = new Map();
  for (const row of next.marks.filter(mark => mark.observations.some(observedForCast))) {
    // Existing marks may retain the first cast as their creator. Their new
    // amounts belong to the current applied cast's frame.
    if (!old.has(row.id) && (!sourceIds.includes(row.creator)
      || implicitSources.has(row.cardId) && row.creatorDbf !== rules[cardId]?.dbfId)) return null;
    const delta = attachmentIncrements([row], old, owner);
    if (!delta || delta.attack && !observedForCast(row.observations[0])
      || delta.health && !observedForCast(row.observations[1])) return null;
    if (!delta.attack && !delta.health) continue;
    const stamp = key(row.cardId, row.attached);
    const entry = deltas.get(stamp) ?? { cardId: row.cardId, targetId: row.attached, attack: 0, health: 0, attachmentIds: [] };
    entry.attack += delta.attack;
    entry.health += delta.health;
    entry.attachmentIds.push(row.id);
    deltas.set(stamp, entry);
  }
  return [...deltas.values()];
}

function matchesAmounts(expected, marks) {
  if (!marks || expected.length !== marks.length) return false;
  const byTarget = new Map(marks.map(row => [key(row.cardId, row.targetId), row]));
  return expected.every(row => {
    const actual = byTarget.get(key(row.cardId, row.targetId));
    return actual?.attack === row.attack && actual?.health === row.health;
  });
}

function heldMarks(action, prior, next, owner) {
  return collectMarks(prior, next, owner, action.cardId, [action.entityId],
    frame => frame.entityId === action.entityId && (frame.targetId || null) === (action.target ?? null)
      && frame.subOption === (action.subOptionIndex ?? -1));
}

function verifyAssignment(action, source, prior, next) {
  if (!prior || !next || prior.streamId !== next.streamId || prior.epoch !== next.epoch) return false;
  const [attack, health] = AXES.map(axis => source.parameters[axis]);
  const marks = next.marks.filter(mark => mark.attached === action.target && mark.creator === action.entityId
    && mark.creatorDbf === source.dbfId && mark.scriptData[AXES[0]] === attack && mark.scriptData[AXES[1]] === health
    && mark.assignmentCastLine > prior.line);
  if (!marks.length) return false;
  action.statAttachmentReceipt = { sourceEntityId: action.entityId, marks: [{ cardId: ABSOLUTE_MARK,
    targetId: action.target, attack, health, attachmentIds: marks.map(mark => mark.id) }] };
  return true;
}

function verify(action, before, after) {
  const prior = before.statAttachmentProof, next = after.statAttachmentProof;
  if (!prior && !next) return true;
  const source = action.cardId === PERFECT_VISION
    && action.guideSpellExpected.sources?.find(row => row.family === 'stat-assignment-primary');
  if (source) return verifyAssignment(action, source, prior, next);
  const expected = action.guideSpellExpected.primaryStatAttachments;
  if (!expected?.length) return true;
  const marks = heldMarks(action, prior, next, before.entity.controller);
  if (!matchesAmounts(expected, marks)) return false;
  action.statAttachmentReceipt = { sourceEntityId: action.entityId, marks };
  return true;
}

function captureDiscard(state, expected, rows) {
  const proof = capture(state, { cardId: 'BG36_301t' }, rows);
  return proof && { ...proof, cast: state.entities.get(expected.entityId)?.appliedDiscardCasts ?? null };
}

function verifyDiscard(action, before, after) {
  const expected = action.resourceGrowthExpected.discardStatAttachments;
  const prior = before.discardStatAttachmentProof, next = after.discardStatAttachmentProof;
  if (!prior && !next) return true;
  const cast = next?.cast;
  if (!prior || !cast || cast.actorEntityId !== action.entityId || cast.actorCardId !== action.cardId
    || cast.sourceEntityId !== expected.entityId || cast.owner !== before.entity.controller
    || cast.actorLine <= prior.line || cast.moveLine <= cast.actorLine || cast.endLine > next.line) return false;
  const castEntityIds = cast.children.map(child => child.entityId);
  const marks = collectMarks(prior, next, cast.owner, 'BG36_301t', castEntityIds,
    (frame, line) => cast.children.some(child => frame.frameId === child.frameId && frame.entityId === child.entityId
      && line >= child.startLine && line <= child.endLine));
  if (!matchesAmounts(expected.marks, marks)) return false;
  action.discardStatAttachmentReceipt = { sourceEntityId: expected.entityId, castEntityIds, marks };
  return true;
}
module.exports = { recordsProvenance, primaryEvent, fromEvents, capture, heldMarks, verify, captureDiscard, verifyDiscard };
