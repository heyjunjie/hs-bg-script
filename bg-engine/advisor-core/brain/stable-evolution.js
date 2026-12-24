'use strict';

const CARD = 'BG30_804';
const MARK = 'BG30_804e';
const catalog = require('../data/card-catalog.json').records;
const { seasonCardData } = require('../data/season-card-data');
const current = require('../data/current-visible-state');
const runtime = require('./spell-runtime-context');
const tierOf = (cardId, tags) => tags.TECH_LEVEL ?? catalog[cardId]?.printed.tier;

function sourceBound(source, owner, cardFor) {
  const card = cardFor(CARD);
  return source?.cardId === CARD && source.tags.CONTROLLER === owner
    && current.visible(source, { types: ['SPELL', 'BATTLEGROUND_SPELL'], zones: ['HAND'] })
    && card?.dbfId === catalog[CARD].identity.dbfId && card.set === 'Battlegrounds'
    && card.text === catalog[CARD].printed.templateText;
}

function targetIn(ctx, id, cardFor) {
  const board = ctx.board.find(row => row.id === id);
  const target = board ?? ctx.shop.find(row => row.id === id);
  const owner = board ? ctx.playerId : ctx.botPlayerId;
  if (!target || target.tags.CONTROLLER !== owner
    || !current.visible(target, { types: ['MINION'], zones: ['PLAY'] })) return null;
  const definition = cardFor(target.cardId);
  const tier = tierOf(target.cardId, target.tags);
  const maxTier = ctx.maxTavernTier ?? ctx.game?.maxTavernTier ?? 6;
  if (!require('./copy-eligibility').battlegroundMinionDefinition(definition)
    || !Number.isInteger(tier) || tier < 1 || tier > maxTier
    || ![target.tags.ATK, target.tags.HEALTH].every(Number.isFinite)) return null;
  return { entityId: id, cardId: target.cardId, owner, scope: board ? 'board' : 'shop', tier, maxTier,
    attack: target.tags.ATK, health: target.tags.HEALTH };
}

function bind(ctx, action, cardFor) {
  const context = runtime.stamp(ctx);
  const source = ctx.hand.find(row => row.id === action.entityId);
  const target = targetIn(ctx, action.target, cardFor);
  if (!context || !target || !sourceBound(source, context.playerId, cardFor)) return null;
  return { schema: 'stable-evolution/v1', context, sourceEntityId: source.id, sourceCardId: CARD, target };
}

function chooseTarget({ targets = [], ctx, brain, profile, keep }) {
  const cardFor = id => brain.card(id);
  const options = targets.flatMap(id => {
    const target = targetIn(ctx, id, cardFor);
    if (!target) return [];
    const unit = target.scope === 'board' ? ctx.board.find(row => row.id === id) : null;
    const plainBattlecry = unit && cardFor(unit.cardId)?.mechanics?.join() === 'BATTLECRY';
    return [{ ...target, value: target.scope === 'shop' || plainBattlecry ? 0.22 : 0,
      keepValue: unit ? keep(unit) : 0 }];
  }).sort((a, b) => b.value - a.value || a.keepValue - b.keepValue || a.tier - b.tier || a.entityId - b.entityId);
  return { target: options[0]?.entityId ?? null, supported: options.length > 0, profile,
    audit: { cardId: CARD, policy: profile.targetPolicy, candidates: options } };
}

function candidates(ctx, brain, source, action, options, durationMs) {
  const cardFor = id => brain.card(id);
  return options.flatMap(option => {
    const rebind = node => {
      const candidate = { ...action, target: option.entityId, spellSource: 'tavern' };
      const expected = bind(node, candidate, cardFor);
      if (!expected) return null;
      const bound = { ...candidate, stableEvolutionExpected: expected };
      const input = require('./spell-action-preflight').terminalBinding(bound, node, cardFor, { cards: brain.cards });
      return input ? { ...bound, terminalCastExpected: input, reason: '保留目标攻血，等实际高一等级形态后重新规划' } : null;
    };
    const first = rebind(ctx);
    return first ? [{ action: first, actionForState: rebind, handEntity: source.id, cost: 0,
      utility: option.value, durationMs, terminal: true, modelBoundary: 'stable-evolution-result-requires-observation' }] : [];
  });
}

function recordChange(entity, to, frame, play, line) {
  const previous = entity.stableEvolutionChanges ?? [];
  const currentCast = previous.at(-1)?.sourceEntityId === frame.entityId ? previous : [];
  entity.stableEvolutionChanges = [...currentCast, {
    sourceEntityId: frame.entityId, owner: frame.owner, frameId: frame.frameId, playFrameId: play?.frameId,
    frameLine: frame.line, line, entityId: entity.id, controller: entity.tags.CONTROLLER, zone: entity.tags.ZONE,
    from: entity.cardId, to, tier: tierOf(entity.cardId, entity.tags), attack: entity.tags.ATK, health: entity.tags.HEALTH,
  }];
}

function capture(state, action, cardFor) {
  const source = state.entities.get(action.entityId), target = state.entities.get(action.target);
  const use = require('./hand-known-spells').captureHandUse(state, action, cardFor);
  const owner = use.context?.playerId;
  const marks = [...state.entities.values()].flatMap(row => {
    const tags = row.tags;
    if (row.cardId !== MARK || tags.CARDTYPE !== 'ENCHANTMENT' || tags.CONTROLLER !== owner
      || tags.CREATOR !== action.entityId || tags.CREATOR_DBID !== catalog[CARD].identity.dbfId || tags.ATTACHED !== action.target) return [];
    const move = row.zoneTransitions?.find(z => z.to === 'PLAY' && z.channel === 'PowerTaskList');
    return move ? [{ id: row.id, attack: tags.TAG_SCRIPT_DATA_NUM_1, health: tags.TAG_SCRIPT_DATA_NUM_2, move }] : [];
  });
  const catalogBuild = state.parser?.gameType === 'GT_BATTLEGROUNDS' ? state.parser.clientBuild : null;
  return { use: { ...use, handBound: sourceBound(source, owner, cardFor) }, catalogBuild,
    changes: target?.stableEvolutionChanges ?? [], marks };
}

function verify(action, before, after) {
  delete action.stableEvolutionReceipt;
  const expected = action.stableEvolutionExpected, p = before?.stableEvolutionProof, q = after?.stableEvolutionProof;
  const a = before?.targetEntity, b = after?.targetEntity;
  if (!expected || !p || !q || p.catalogBuild !== q.catalogBuild || expected.sourceEntityId !== action.entityId || expected.sourceCardId !== CARD
    || expected.target.entityId !== action.target || a?.cardId !== expected.target.cardId || !b || b.id !== a.id
    || a.controller !== expected.target.owner || b.controller !== a.controller || a.zone !== 'PLAY' || b.zone !== 'PLAY') return false;
  const opening = q.changes.filter(change => change.sourceEntityId === action.entityId && change.owner === expected.context.playerId
    && change.controller === a.controller && change.zone === 'PLAY' && change.frameLine > p.use.line && change.line <= q.use.line);
  const results = [];
  const forms = seasonCardData(q.catalogBuild)?.catalog.records ?? catalog;
  let priorCardId = a.cardId;
  for (const [index, change] of opening.entries()) {
    const form = forms[change.to]?.printed;
    const tier = form?.tier;
    const nextChangeLine = opening[index + 1]?.line ?? Infinity;
    const mark = q.marks.find(row => row.move.line > change.line && row.move.line <= q.use.line
      && row.move.line < nextChangeLine
      && row.move.causes.some(frame => frame.frameId === change.frameId)
      && row.attack === change.attack && row.health === change.health);
    if (change.from !== priorCardId || tier !== Math.min(change.tier + 1, expected.target.maxTier) || form?.type !== 'MINION'
      || !mark || ![change.attack, change.health].every(Number.isFinite) || q.use.openFrameIds?.includes(change.frameId)) return false;
    results.push({ ...change, nextTier: tier, attachmentId: mark.id });
    priorCardId = change.to;
  }
  const retired = ['GRAVEYARD', 'SETASIDE', 'REMOVEDFROMGAME'].includes(after.entity?.zone);
  if (!results.length || !require('./hand-known-spells').verifyHandUse(action, expected, p.use, q.use, before, after,
    frame => retired && results.some(change => change.playFrameId === frame.frameId))) return false;
  action.stableEvolutionReceipt = { sourceEntityId: action.entityId, changes: results, currentCardId: b.cardId };
  return true;
}

module.exports = { CARD, chooseTarget, bind, candidates, recordChange, capture, verify };
