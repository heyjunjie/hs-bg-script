'use strict';

// This proves only the current paid scheduling transition. Future combat and
// hand effects remain unknown, including when the replacement plan completes.
const CARD = 'TB_BaconShop_HP_103';
const FIRST_KILL_CARD = 'TB_BaconShop_HP_053';
const schedules = {
  [CARD]: { dbfId: 66197, cost: 2, text: '战斗开始时：召唤并获取一个你当前等级的随机随从。',
    effect: 'summon-and-gain-current-tier-minion-next-combat', trigger: 'next-combat-start',
    output: { kind: 'random-current-tier-minion', destinations: ['board', 'hand'] } },
  [FIRST_KILL_CARD]: { dbfId: 60381, cost: 1, text: '下一场战斗，获取你消灭的第一个随从的一张原始版复制。',
    effect: 'copy-first-killed-next-combat', trigger: 'next-combat-first-enemy-kill',
    output: { kind: 'original-minion-copy', destination: 'hand' } },
};
const SETTLE_MS = 2500;
const { randomUUID } = require('node:crypto');
const current = require('../data/current-visible-state');
const runtime = require('./spell-runtime-context');
const equal = require('node:util').isDeepStrictEqual;
const SCHEDULE_SCHEMA = 'current-hero-power-schedule/v1';
// Private live-process windows cannot be recreated from persisted wall times.
// Restored pending records still follow the ordinary restore rejection gate.
const liveWindows = new Map();
const integer = n => Number.isSafeInteger(n) && n >= 0;
const isAction = a => a?.kind === 'heroPower' && Object.hasOwn(schedules, a.cardId);
const untargeted = a => (a.target == null || a.target === 0)
  && a.subOptionIndex == null && a.subOptionCardId == null
  && (a.subOption == null || a.subOption === -1) && (a.subOptionEntityId == null || a.subOptionEntityId === 0)
  && !a.targets?.length && !a.subOptions?.length;
const semanticStep = a => ({ kind: a.kind, entityId: a.entityId, cardId: a.cardId,
  target: a.target ?? null, subOptionIndex: a.subOptionIndex ?? null, position: a.position ?? null });
const sameStep = (a, b) => a && b && JSON.stringify(semanticStep(a)) === JSON.stringify(semanticStep(b));
function sourceBinding(versionSet) {
  const entries = ['package', 'strategy', 'effects', 'cards'].map(k => [k, versionSet?.[k]?.sha256]);
  return entries.every(([, v]) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v))
    ? Object.fromEntries(entries) : null;
}
const sameBinding = (a, b) => !!a && !!b && ['package', 'strategy', 'effects', 'cards']
  .every(k => /^[a-f0-9]{64}$/.test(a[k]) && a[k] === b[k]);
function cardMatches(card) {
  const schedule = card && Object.hasOwn(schedules, card.id) && schedules[card.id];
  return !!schedule && card.dbfId === schedule.dbfId && card.set === 'Battlegrounds'
    && card.type === 'Hero_power' && card.cost === schedule.cost && typeof card.text === 'string'
    && card.text.replace(/<\/?[bi]>/gi, '').replace(/\s/g, '') === schedule.text
    && require('../data/effects').effectProfile(card.id, { getCard: () => card })?.effect?.kind === schedule.effect;
}
function scheduleUnused(source) {
  return source.used !== true && source.tags.BACON_HERO_POWER_ACTIVATED !== 1
    && !(source.tags.HEROPOWER_ACTIVATIONS_THIS_TURN > 0)
    && require('../data/current-hero-power').disabled(source) === false
    && require('../data/live-card-state').projectCardState(source).current.keywords.EXHAUSTED === false;
}
function bindSchedule(ctx, action, cards) {
  const context = runtime.stamp(ctx), source = (ctx?.heroPowers || []).find(e => (e.id ?? e.entityId) === action?.entityId
    && e.cardId === action?.cardId), card = cards?.getCard?.(action?.cardId, false), tags = source?.tags;
  if (!context || !isAction(action) || !untargeted(action) || !cardMatches(card) || !source
    || !current.visible(source, { types: ['HERO_POWER'], zones: ['PLAY'] }) || tags.CONTROLLER !== ctx.playerId
    || !integer(tags.COST) || !current.currentTag(source, 'COST') || !integer(ctx.gold) || ctx.gold < tags.COST
    || !scheduleUnused(source) || ctx.flags?.heroPowerScheduleUsed?.[action.entityId] === true
    || action.cardId === CARD && (tags.START_OF_COMBAT !== 1 || !integer(ctx.tier) || ctx.tier < 1 || ctx.tier > 6)) return null;
  const schedule = schedules[action.cardId];
  return { schema: SCHEDULE_SCHEMA, context, source: { entityId: action.entityId, cardId: action.cardId, owner: ctx.playerId },
    cost: tags.COST, ...(action.cardId === CARD ? { tier: ctx.tier } : {}),
    trigger: schedule.trigger, output: structuredClone(schedule.output) };
}
function validateSchedule(state, action, cardFor) {
  const expected = action?.heroPowerScheduleExpected;
  if (expected?.schema !== SCHEDULE_SCHEMA) return false;
  const ctx = runtime.fromState(state, cardFor);
  return !!ctx && equal(bindSchedule(ctx, action, { getCard: cardFor }), expected);
}
const identity = e => e ? { id: e.id, cardId: e.cardId, controller: e.tags.CONTROLLER,
  zone: e.tags.ZONE, cardType: e.tags.CARDTYPE, creator: e.tags.CREATOR,
  cost: e.tags.COST, startOfCombat: e.tags.START_OF_COMBAT,
  activated: e.tags.BACON_HERO_POWER_ACTIVATED, exhausted: e.tags.EXHAUSTED,
  activations: e.tags.HEROPOWER_ACTIVATIONS_THIS_TURN,
  ...(e.cardId === FIRST_KILL_CARD ? { costCurrent: current.currentTag(e, 'COST')
    && current.visible(e, { types: ['HERO_POWER'], zones: ['PLAY'] }) } : {}) } : null;
function capture(state, action, context = {}) {
  const me = state.humanPlayer(), player = state.entities.get(me?.entityId);
  const progress = state.parser.mutationProgress(), snapshot = state.snapshot()?.me;
  const resources = action.heroPowerScheduleExpected?.schema === SCHEDULE_SCHEMA
    ? snapshot?.resourceState?.current?.resources : null;
  const card = context.cardFor?.(action.cardId);
  const rawSource = state.entities.get(action.entityId), source = rawSource && (state.currentEntity?.(rawSource) ?? rawSource);
  return {
    context: { gameId: state.gameId, turn: state.turn, phase: state.phase, playerId: me?.playerId,
      controlEpoch: context.controlEpoch, strategyEpoch: context.strategyEpoch,
      inputAllowed: context.inputAllowed === true, observationAllowed: context.observationAllowed === true,
      inputSequence: context.inputSequence,
      planId: context.planId, decisionId: context.decisionId, actionAttemptId: context.actionAttemptId,
      restored: !!(context.restored || state.restored), logTruncated: !!(context.logTruncated || state.logTruncated),
      sourceBinding: sourceBinding(context.versionSet) },
    source: source ? { ...identity(source), currentSource: current.visible(source, { types: ['HERO_POWER'], zones: ['PLAY'] }),
      costCurrent: current.currentTag(source, 'COST'), unused: scheduleUnused(source) } : null,
    player: player ? { ...identity(player), playerId: player.tags.PLAYER_ID,
      current: player.tags.CURRENT_PLAYER, playState: player.tags.PLAYSTATE,
      resources: resources ? resources.RESOURCES : player.tags.RESOURCES,
      temporaryResources: resources ? resources.TEMP_RESOURCES : player.tags.TEMP_RESOURCES,
      used: resources ? resources.RESOURCES_USED : player.tags.RESOURCES_USED,
      totalUses: player.tags.NUM_TIMES_HERO_POWER_USED_THIS_GAME, tier: player.tags.PLAYER_TECH_LEVEL } : null,
    gold: snapshot?.gold, tier: snapshot?.hero?.tier,
    rule: card ? { id: card.id, dbfId: card.dbfId, set: card.set, type: card.type, cost: card.cost, text: card.text } : null,
    ...(cardMatches(card) ? { trigger: schedules[card.id].trigger, output: structuredClone(schedules[card.id].output) } : {}),
    board: [...state.entities.values()].filter(e => e.tags.CONTROLLER === me?.playerId
      && e.tags.ZONE === 'PLAY' && e.tags.CARDTYPE === 'MINION').map(identity).sort((a, b) => a.id - b.id),
    hand: [...state.entities.values()].filter(e => e.tags.CONTROLLER === me?.playerId
      && e.tags.ZONE === 'HAND').map(identity).sort((a, b) => a.id - b.id),
    pendingChoice: !!state.pendingChoice,
    optionsRevision: state.parser.options?.seq, optionsComplete: state.parser.options?.complete === true,
    taskProof: { activeTaskId: state.parser.activeTaskList?.id ?? null,
      gameEntityId: state.parser.gameEntityId, gsEpoch: progress.gsEpoch, ptlEpoch: progress.ptlEpoch,
      matchedMutations: progress.matchedMutations, readiness: state.parser.physicalReadiness() },
  };
}
function validContext(a, observation = false) {
  return a && typeof a.gameId === 'string' && a.gameId.length > 0 && a.phase === 'recruit'
    && integer(a.turn) && a.turn % 2 === 1 && integer(a.controlEpoch) && integer(a.strategyEpoch)
    && integer(a.playerId) && a.playerId > 0
    && (a.inputAllowed === true || observation && a.observationAllowed === true)
    && !a.restored && !a.logTruncated && integer(a.inputSequence)
    && ['planId', 'decisionId', 'actionAttemptId'].every(k => typeof a[k] === 'string' && a[k].length > 0)
    && sameBinding(a.sourceBinding, a.sourceBinding);
}
function sameContext(a, b) {
  return validContext(a) && validContext(b, true)
    && ['gameId', 'turn', 'playerId', 'controlEpoch', 'strategyEpoch', 'planId', 'decisionId', 'actionAttemptId']
      .every(k => a[k] === b[k]) && sameBinding(a.sourceBinding, b.sourceBinding);
}
function ready(p) {
  const r = p?.readiness;
  return p && p.activeTaskId == null && integer(p.gameEntityId) && p.gameEntityId > 0
    && integer(p.gsEpoch) && p.gsEpoch > 0 && p.gsEpoch === p.ptlEpoch
    && integer(p.matchedMutations) && r?.ready === true
    && r.gsEpoch === p.gsEpoch && r.ptlEpoch === p.ptlEpoch
    && r.matchedMutations === p.matchedMutations && r.latestGsMutations === p.matchedMutations;
}
function validSource(o, action, { currentSchedule = false } = {}) {
  const s = o?.source, p = o?.player, owner = o?.context?.playerId;
  return isAction(action) && untargeted(action) && cardMatches(o?.rule)
    && o.rule.id === action.cardId && s?.id === action.entityId && s.cardId === action.cardId && s.cardType === 'HERO_POWER'
    && s.controller === owner && s.zone === 'PLAY'
    && (currentSchedule ? integer(s.cost) && s.costCurrent === true && s.currentSource === true
      && (s.cardId !== CARD || s.startOfCombat === 1)
      : s.cardId === CARD ? s.cost === 2 && s.startOfCombat === 1 : integer(s.cost) && s.costCurrent === true)
    && p?.id === s.creator && p.cardType === 'PLAYER' && p.zone === 'PLAY'
    && p.controller === owner && p.playerId === owner && p.current === 1 && p.playState === 'PLAYING'
    && integer(p.resources) && integer(p.used) && (currentSchedule || integer(p.totalUses))
    && integer(o.gold) && (currentSchedule
      ? integer(p.temporaryResources) && o.gold === p.resources + p.temporaryResources - p.used
      : o.gold === p.resources - p.used)
    && (action.cardId !== CARD || integer(o.tier) && o.tier >= 1 && o.tier <= 6 && p.tier === o.tier)
    && !o.pendingChoice;
}
function verifyCurrentSchedule(action, before, after) {
  const expected = action?.heroPowerScheduleExpected, a = before?.deferredHeroPower, b = after?.deferredHeroPower;
  if (expected?.schema !== SCHEDULE_SCHEMA || !a || !b
    || !equal(runtime.stamp(a.context), expected.context) || !equal(runtime.stamp(b.context), expected.context)
    || a.context.restored || b.context.restored || a.context.logTruncated || b.context.logTruncated
    || !validSource(a, action, { currentSchedule: true }) || !validSource(b, action, { currentSchedule: true })
    || !equal(expected.source, { entityId: a.source.id, cardId: a.source.cardId, owner: a.source.controller })
    || expected.cost !== a.source.cost || expected.trigger !== schedules[action.cardId].trigger
    || !equal(expected.output, schedules[action.cardId].output)
    || action.cardId === CARD && (expected.tier !== a.tier || a.tier !== b.tier)
    || a.source.unused !== true || !ready(a.taskProof) || !ready(b.taskProof)
    || !integer(a.optionsRevision) || !(b.optionsRevision > a.optionsRevision) || b.optionsComplete !== true) return false;
  const temporaryCost = a.player.temporaryResources - b.player.temporaryResources;
  const regularCost = b.player.used - a.player.used;
  if (['id', 'creator', 'cost', 'cardId', 'controller'].some(k => a.source[k] !== b.source[k])
    || ['id', 'controller', 'playerId', 'resources'].some(k => a.player[k] !== b.player[k])
    || a.gold < expected.cost || temporaryCost < 0 || regularCost < 0 || temporaryCost + regularCost !== expected.cost
    || a.taskProof.gameEntityId !== b.taskProof.gameEntityId || a.taskProof.gsEpoch !== b.taskProof.gsEpoch
    || a.taskProof.ptlEpoch !== b.taskProof.ptlEpoch || b.taskProof.matchedMutations <= a.taskProof.matchedMutations) return false;
  const advanced = (x, y) => integer(x) && integer(y) && y === x + 1;
  return a.source.activated !== 1 && b.source.activated === 1
    || a.source.exhausted === 0 && b.source.exhausted === 1
    || advanced(a.source.activations, b.source.activations)
    || advanced(a.player.totalUses, b.player.totalUses);
}
function startAwaiting(action, receipt, { track = true } = {}) {
  const a = receipt?.actionStateBefore?.deferredHeroPower, input = receipt?.observedInput;
  if (!validContext(a?.context) || !validSource(a, action) || !ready(a.taskProof)
    || !isAction(receipt) || receipt.cardId !== action.cardId || !untargeted(receipt) || receipt.entityId !== action.entityId
    || !isAction(input) || input.cardId !== action.cardId || input.entityId !== action.entityId || !untargeted(input) || receipt.receivedCount !== 1
    || receipt.result !== 'ok' || receipt.receiptLevel !== 'sendOption' || receipt.effectStatus !== 'unknown'
    || a.context.actionAttemptId !== receipt.actionAttemptId || a.context.decisionId !== receipt.decisionId
    || a.source.activated !== 0 || a.source.exhausted !== 0 || a.source.activations !== 0
    || a.player.activations !== 0 || a.gold < a.source.cost) return null;
  const startedAt = Date.now();
  let monotonicToken;
  if (track) {
    const now = process.hrtime.bigint();
    for (const [token, window] of liveWindows) if (now >= window.deadline) liveWindows.delete(token);
    monotonicToken = randomUUID();
    liveWindows.set(monotonicToken, { deadline: now + BigInt(SETTLE_MS) * 1000000n,
      actionAttemptId: receipt.actionAttemptId, decisionId: receipt.decisionId, planId: a.context.planId });
  }
  return { kind: 'deferredHeroPower', action: { kind: action.kind, entityId: action.entityId, cardId: action.cardId },
    actionAttemptId: receipt.actionAttemptId, decisionId: receipt.decisionId,
    before: structuredClone(receipt.actionStateBefore), startedAt, deadline: startedAt + SETTLE_MS, monotonicToken,
    receipt: { result: receipt.result, receiptLevel: receipt.receiptLevel, effectStatus: receipt.effectStatus },
    observedInput: structuredClone(input) };
}
function verifySchedule(action, before, after) {
  const a = before?.deferredHeroPower, b = after?.deferredHeroPower;
  if (!sameContext(a?.context, b?.context) || !validSource(a, action) || !validSource(b, action)
    || b.context.inputSequence !== a.context.inputSequence + 1 || !ready(a.taskProof) || !ready(b.taskProof)) return false;
  if (['id', 'creator', 'cost', 'cardId', 'controller'].some(k => a.source[k] !== b.source[k])
    || ['id', 'controller', 'playerId', 'resources'].some(k => a.player[k] !== b.player[k])
    || action.cardId === CARD && a.tier !== b.tier
    || a.gold < a.source.cost || a.gold - b.gold !== a.source.cost || b.player.used - a.player.used !== a.source.cost
    || a.source.activated !== 0 || b.source.activated !== 1 || a.source.exhausted !== 0 || b.source.exhausted !== 1
    || a.source.activations !== 0 || b.source.activations !== 1 || a.player.activations !== 0 || b.player.activations !== 1
    || b.player.totalUses !== a.player.totalUses + 1
    || a.taskProof.gameEntityId !== b.taskProof.gameEntityId || a.taskProof.gsEpoch !== b.taskProof.gsEpoch
    || a.taskProof.ptlEpoch !== b.taskProof.ptlEpoch || b.taskProof.matchedMutations <= a.taskProof.matchedMutations) return false;
  const ids = list => list.map(e => [e.id, e.cardId, e.controller, e.zone, e.cardType]);
  return Array.isArray(a.board) && Array.isArray(b.board) && Array.isArray(a.hand) && Array.isArray(b.hand)
    && JSON.stringify(ids(a.board)) === JSON.stringify(ids(b.board)) && JSON.stringify(ids(a.hand)) === JSON.stringify(ids(b.hand));
}
function prefixRecord(c, expected, receipt) {
  if (c.steps[0]?.kind !== 'sell' || !isAction(c.steps.at(-1))) return {};
  return { verifiedPrefix: [...(c.verifiedPrefix || []), { index: c.nextIndex, action: semanticStep(expected),
    actionAttemptId: receipt.actionAttemptId, receiptLevel: receipt.receiptLevel, effectStatus: receipt.effectStatus }] };
}
function restoredPrefix(c, snapshot, before) {
  const a = before?.deferredHeroPower, board = snapshot.board, owner = snapshot.playerId;
  if (!c.commitmentId || c.planId !== a?.context?.planId || c.steps[0]?.kind !== 'sell'
    || c.nextIndex < 2 || c.nextIndex !== c.steps.length - 1 || !isAction(c.steps[c.nextIndex])
    || c.remainingObligations?.length !== 1 || c.remainingObligations[0] !== 'replace-sold-board-slot'
    || c.verifiedAttempts?.length !== c.nextIndex || new Set(c.verifiedAttempts).size !== c.nextIndex
    || c.lastVerifiedAttemptId !== c.verifiedAttempts.at(-1) || c.verifiedPrefix?.length !== c.nextIndex
    || c.verifiedAttempts.includes(a.context.actionAttemptId)
    || !integer(c.minBoardSize) || c.minBoardSize < 1 || !Array.isArray(board)
    || snapshot.boardSize !== board.length || board.length < c.minBoardSize || owner !== a.context.playerId
    || !snapshot.entities?.get) return false;
  if (c.verifiedPrefix.some((r, i) => r.index !== i || r.actionAttemptId !== c.verifiedAttempts[i]
    || r.receiptLevel !== 'sendOption' || r.effectStatus !== 'confirmed' || !sameStep(r.action, c.steps[i]))) return false;
  const owned = (id, cardId) => { const e = snapshot.entities.get(id);
    return !!e && e.cardId === cardId && e.tags.CONTROLLER === owner && e.tags.ZONE === 'PLAY' && e.tags.CARDTYPE === 'MINION'; };
  const expectedRequired = [...new Set(c.steps.slice(1).map(s => s.entityId))].sort((x, y) => x - y);
  if (JSON.stringify([...new Set(c.requiredEntities || [])].sort((x, y) => x - y)) !== JSON.stringify(expectedRequired)) return false;
  const lastPlay = c.steps.slice(0, c.nextIndex).filter(s => s.kind === 'play').at(-1);
  if (!lastPlay || !owned(lastPlay.entityId, lastPlay.cardId)) return false;
  for (const id of expectedRequired.filter(id => id !== c.steps[c.nextIndex].entityId)) {
    const step = c.steps.slice(1, c.nextIndex).find(s => s.entityId === id);
    if (!step || !owned(id, step.cardId)) return false;
  }
  for (const step of c.steps.slice(1, c.nextIndex).filter(s => s.kind === 'activate' && s.target != null)) {
    const e = snapshot.entities.get(step.target); if (!e || !owned(e.id, e.cardId)) return false;
  }
  const b = snapshot.deferredHeroPowerObservation?.deferredHeroPower;
  return !!b && snapshot.gold === b.gold && b.board.length === board.length && a.board.length === board.length
    && board.every(e => owned(e.id ?? e.entityId, e.cardId) && b.board.some(raw => raw.id === (e.id ?? e.entityId) && raw.cardId === e.cardId))
    && !board.some(e => (e.id ?? e.entityId) === c.steps[0].entityId);
}
function reconcile(c, snapshot, receipt) {
  const expected = c.steps[c.nextIndex], fail = (reason, next = c, status = 'blocked') =>
    ({ status, commitment: { ...next, status, reasonCodes: [reason] }, reasonCodes: [reason] });
  const observation = snapshot.deferredHeroPowerObservation, context = observation?.deferredHeroPower?.context;
  if (!validContext(context, true) || ['gameId', 'turn', 'controlEpoch', 'strategyEpoch'].some(k => context[k] !== c[k]))
    return fail('DEFERRED_HP_CONTEXT_CHANGED', c, 'cancelled');
  let next = c;
  if (receipt) {
    if (c.awaitingEffect && c.awaitingEffect.actionAttemptId !== receipt.actionAttemptId) return fail('DEFERRED_HP_ATTEMPT_CONFLICT');
    const submitted = startAwaiting(expected, receipt, { track: !c.awaitingEffect });
    if (!submitted || c.awaitingEffect && JSON.stringify(c.awaitingEffect.before.deferredHeroPower)
      !== JSON.stringify(submitted.before.deferredHeroPower)) return fail('DEFERRED_HP_INPUT_UNCONFIRMED');
    const awaiting = c.awaitingEffect || submitted;
    if (!awaiting || !sameContext(awaiting.before.deferredHeroPower.context, context)) return fail('DEFERRED_HP_INPUT_UNCONFIRMED');
    next = { ...c, status: 'waiting', awaitingEffect: awaiting, reasonCodes: ['DEFERRED_HP_SCHEDULE_PENDING'] };
  }
  const wait = next.awaitingEffect;
  if (!wait) return null; // An unsubmitted HP still follows all ordinary legal/input gates.
  if (wait.kind !== 'deferredHeroPower' || !startAwaiting(expected, { ...wait.action, ...wait.receipt,
    actionStateBefore: wait.before, decisionId: wait.decisionId, actionAttemptId: wait.actionAttemptId,
    observedInput: wait.observedInput, receivedCount: 1 }, { track: false })) return fail('DEFERRED_HP_INPUT_UNCONFIRMED', next);
  if (!sameContext(wait.before?.deferredHeroPower?.context, context)) return fail('DEFERRED_HP_CONTEXT_CHANGED', next, 'cancelled');
  if (!restoredPrefix(c, snapshot, wait.before)) return fail('DEFERRED_HP_REPLACEMENT_UNSETTLED', next);
  const window = liveWindows.get(wait.monotonicToken);
  if (!window || window.actionAttemptId !== wait.actionAttemptId || window.decisionId !== wait.decisionId
    || window.planId !== c.planId || process.hrtime.bigint() >= window.deadline
    || !Number.isFinite(wait.startedAt) || !Number.isFinite(wait.deadline) || wait.deadline - wait.startedAt !== SETTLE_MS
    || Date.now() < wait.startedAt || Date.now() > wait.deadline) return fail('DEFERRED_HP_SETTLEMENT_EXPIRED', next);
  if (!verifySchedule(expected, wait.before, observation)) return { status: 'waiting', commitment: next, reasonCodes: ['DEFERRED_HP_SCHEDULE_PENDING'] };
  const schedule = schedules[expected.cardId];
  const scheduleObservation = { type: 'actionScheduleSettled', kind: 'heroPower', cardId: expected.cardId, sourceEntityId: expected.entityId,
    actionAttemptId: wait.actionAttemptId, decisionId: wait.decisionId, planId: c.planId, gameId: c.gameId, turn: c.turn,
    scheduleStatus: 'applied', originalEffectStatus: 'unknown', futureEffectStatus: 'unknown', actorConfidence: 'unknown',
    sourceBinding: context.sourceBinding, controlEpoch: c.controlEpoch, strategyEpoch: c.strategyEpoch,
    trigger: schedule.trigger, output: structuredClone(schedule.output),
    paidGold: wait.before.deferredHeroPower.source.cost, before: wait.before.deferredHeroPower, after: observation.deferredHeroPower };
  const { awaitingEffect, ...rest } = next;
  liveWindows.delete(wait.monotonicToken);
  return { status: 'completed', commitment: { ...rest, status: 'completed', nextIndex: c.steps.length,
    remainingObligations: [], reasonCodes: [], terminalScheduleAttempt: wait.actionAttemptId,
    completionEvidence: expected.cardId === CARD ? 'observed-terminal-hp103-schedule'
      : 'observed-terminal-hp053-schedule' }, scheduleObservation, reasonCodes: [] };
}
module.exports = { CARD, isAction, cardMatches, capture, sourceBinding, prefixRecord, reconcile,
  bindSchedule, validateSchedule, verifyCurrentSchedule };
