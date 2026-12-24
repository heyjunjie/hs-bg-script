'use strict';

const chest = require('./spend-chest');
const { run } = require('./chest-sequence');
const current = require('../data/current-visible-state');
const slots = require('../data/current-script-slots');
const { records } = require('../data/card-catalog.json');

const ID = 'BG36_MagicItem_301';
const { CHEST } = chest;
const DBF = records[ID].identity.dbfId;
const ADVANCE = records[ID].printed.scriptSlots[0];
const SLOT = 'TAG_SCRIPT_DATA_NUM_1';
const recruitGrants = new WeakMap();

function definition(cardFor) {
  const card = cardFor(ID);
  return require('./periodic-turn-start-resources').trinketDefinition(ID, cardFor)
    && card.tags?.[SLOT] === ADVANCE && ADVANCE === 2;
}

function ownedSource(source, owner, cardFor) {
  if (source?.cardId !== ID || source.tags.CONTROLLER !== owner || source.tags.BACON_TRINKET !== 1
    || source.tags.SILENCED || source.tags.DORMANT || !definition(cardFor)
    || !current.visible(source, { types: ['BATTLEGROUND_TRINKET'], zones: ['PLAY'] })) return null;
  return Object.hasOwn(source.tags, SLOT) ? slots.read(source, 1).value : ADVANCE;
}

function singleHeldChest(context, cardFor) {
  if (!Array.isArray(context.hand)) return { bound: false };
  const boxes = context.hand.filter(entity => entity.cardId === CHEST);
  if (!boxes.length) return { bound: true, box: null };
  const box = boxes.length === 1 ? chest.currentChest(boxes[0], context, cardFor) : null;
  return { bound: Boolean(box), box };
}

function forecastAcquisition(context, cardFor) {
  const { bound, box } = singleHeldChest(context, cardFor);
  if (!bound || !definition(cardFor)) return null;
  const sequence = run({ initialChest: box, handSize: context.hand.length, handMax: context.handMax, triggers: 1, advance: ADVANCE });
  if (sequence.status !== 'bound') return null;
  return { operation: sequence.operation, requestedCount: sequence.arrivals, remainingBefore: box?.remaining ?? null,
    remainingAfter: sequence.chestAfter ?? sequence.newChestRemaining, actualGainConfirmed: false };
}

function forecastOpening(context, cardFor) {
  const sources = (context.trinkets ?? []).filter(source => source.cardId === ID && !source.projectionOnly);
  if (sources.length !== 1) return null;
  const source = sources[0], advance = ownedSource(source, context.playerId, cardFor);
  const { bound, box } = singleHeldChest(context, cardFor);
  if (!Number.isSafeInteger(advance) || advance < 1 || !bound || !box) return null;
  const remaining = Math.max(0, box.remaining - advance - 1);
  const result = { sourceEntityId: source.id ?? source.entityId, chestEntityId: box.entityId, remainingBefore: box.remaining,
    remainingAfter: remaining, operation: remaining ? 'accelerate' : 'open', actualGainConfirmed: false };
  if (box.remaining === 1) result.possibleRequest = { sourceEntityId: result.sourceEntityId, sourceCardId: ID,
    rewardCardId: CHEST, requestedCount: 1, arrivalMode: 'automatic', condition: 'old-chest-opens-before-portrait' };
  return result;
}

function capture(state, cardFor, owner, handMax) {
  return { ...chest.captureSequence(state, cardFor, { owner, ctx: { playerId: owner, handMax } }),
    context: { gameId: state.gameId, turn: state.turn, playerId: owner } };
}

function recruitGrantKey(window) {
  return [window.gameId, window.turn, window.streamId, window.epoch].join('/');
}

function open(state, block, source, cards, select) {
  if (block.type !== 'TRIGGER' || block.observation?.channel !== 'PowerTaskList' || state.turn % 2 !== 1) return null;
  const me = state.humanPlayer(), owner = me?.playerId, cardFor = id => cards.getCard(id, false),
    advance = ownedSource(source, owner, cardFor), step = state.entities.get(state.parser.gameEntityId)?.tags?.STEP,
    acquisition = state.phase === 'recruit' && block.triggerKeyword === 'TAG_NOT_SET',
    turnStart = ['MAIN_READY', 'MAIN_START_TRIGGERS'].includes(step) && block.triggerKeyword === 'TRIGGER_VISUAL';
  if (!Number.isSafeInteger(advance) || advance < 1 || !acquisition && !turnStart) return null;
  const handMax = state.entities.get(me.entityId)?.tags?.MAXHANDSIZE;
  const before = capture(state, cardFor, owner, handMax), { bound, box } = singleHeldChest({ hand: before.hand, playerId: owner }, cardFor);
  if (!bound) return null;
  const sequence = run({ initialChest: box, handSize: before.hand.length, handMax, triggers: 1, advance });
  if (sequence.status !== 'bound') return null;
  const selection = acquisition ? select() : null;
  if (acquisition && !selection) return null;
  const handBefore = before.hand.map(require('./activation-spell-payout').handRow).sort((a, b) => a.id - b.id);
  const expected = { ...sequence, sequence, owner, handMax, handBefore, handAfterBase: handBefore, chestBefore: box,
    sources: [{ entityId: source.id, triggers: 1 }] };
  return { gameId: state.gameId, turn: state.turn, owner, frameId: block.frameId, streamId: block.streamId, epoch: block.epoch,
    sourceEntityId: source.id, sourceCardId: ID, dbfId: DBF, startLine: block.observation.line,
    timing: acquisition ? 'acquisition' : 'turn-start', selection, lockboxPortrait: { before, expected, countdown: [] } };
}

function observeCountdown(state, window, event) {
  const { expected, countdown } = window.lockboxPortrait, entity = event.entity;
  const tag = entity?.tagSources?.[SLOT], root = state.parser.lifeResourceLedger().frames.at(-1);
  if (window.turn !== state.turn || window.gameId !== state.gameId || root?.frameId !== window.frameId
    || root.entityId !== window.sourceEntityId || entity.id !== expected.chestBefore?.entityId
    || entity.tags.CONTROLLER !== window.owner || entity.tags.ZONE !== 'HAND' || tag?.channel !== 'PowerTaskList'
    || tag.line <= window.startLine || !current.currentTag(entity, SLOT)) return;
  countdown.push({ line: tag.line, from: event.prev, to: event.value });
}

function receipt(state, window, block, cards, { following = false, pendingProtected = [] } = {}) {
  const { lockboxPortrait, ...observation } = window, { expected, before, countdown } = lockboxPortrait;
  const end = block.completedAtSource?.line, old = expected.chestBefore, owner = window.owner;
  if (state.gameId !== window.gameId || state.turn !== window.turn || block.owner !== owner
    || block.streamId !== window.streamId || block.epoch !== window.epoch || block.channel !== 'PowerTaskList'
    || block.lost || !block.completed || !Number.isSafeInteger(end) || end <= window.startLine) return null;
  const nativeOpening = following && block.type === 'TRIGGER' && block.cardId === CHEST && block.effectIndex === 2
    && block.entityId === old?.entityId && block.line > lockboxPortrait.rootEnd;
  if (following ? !nativeOpening : block.frameId !== window.frameId) return null;
  const grantKey = window.timing === 'turn-start' ? recruitGrantKey(window) : null;
  let grants = grantKey && recruitGrants.get(state);
  if (grantKey && grants?.key !== grantKey) {
    grants = { key: grantKey, frames: new Map() };
    recruitGrants.set(state, grants);
  }
  const settledFrame = grants?.frames.get(window.sourceEntityId);
  if (settledFrame != null && settledFrame !== window.frameId) return null;

  const targetRemaining = expected.oldOpened ? 0 : expected.chestAfter;
  let remaining = old?.remaining;
  const matchingChange = old && countdown.length && countdown.every(change => {
    if (change.from !== remaining || !Number.isSafeInteger(change.to) || change.to < 0 || change.to >= remaining || change.line > end) return false;
    remaining = change.to;
    return true;
  }) && remaining === targetRemaining;
  const handMax = state.entities.get(state.humanPlayer()?.entityId)?.tags?.MAXHANDSIZE;
  const after = capture(state, id => cards.getCard(id, false), owner, handMax);
  const countdownLine = countdown.at(-1)?.line;
  const matchNative = frame => frame.type === 'TRIGGER' && frame.effectIndex === 2 && frame.entityId === old?.entityId
    && frame.cardId === CHEST && frame.owner === owner && frame.line > countdownLine;
  const transition = (entity, accept) => entity.zoneTransitions?.flatMap(move => {
    if (move.cardId !== entity.cardId || move.channel !== 'PowerTaskList' || move.line <= window.startLine || move.line > end || !accept(move)) return [];
    const source = old ? move.causes?.find(f => matchNative(f) && (following ? f.frameId === block.frameId
      : move.causes.some(parent => parent.frameId === window.frameId))) : move.causes?.find(f => f.frameId === window.frameId);
    return source ? [{ targetFrameId: source.frameId, line: move.line }] : [];
  })[0] ?? null;
  const attribution = {
    countdown: (row, prior, value) => old ? matchingChange && row.id === old.entityId && prior === old.remaining && value === remaining : prior === 5 && value === 5,
    arrival: row => (old || row.tags.CREATOR === window.sourceEntityId && row.tags.CREATOR_DBID === DBF) && transition(row, move => move.to === 'HAND'),
    departure: row => row.tagSources?.[SLOT]?.line === countdownLine && transition(row, move => move.from === 'HAND' && move.to !== 'HAND'),
    transform: row => matchingChange && row.chestHatch?.countdownLine === countdownLine
      && (following ? row.chestHatch.frameId === block.frameId : row.chestHatch.causes.some(f => f.frameId === window.frameId)),
  };
  const confirmed = (!old || matchingChange) && chest.verifySequence(expected, before, after, { attribution });
  const pendingHatch = !following && !confirmed && expected.oldOpened && matchingChange
    && after.chests.some(entity => entity.id === old.entityId && entity.tags.ZONE === 'HAND' && entity.tags[SLOT] === 0);
  if (pendingHatch) lockboxPortrait.rootEnd = end;
  const added = !confirmed ? [] : after.hand.filter(entity => expected.oldOpened
    ? entity.typedGolden && (entity.id === old.entityId || entity.tags.CREATOR === old.entityId)
    : expected.operation === 'create' && entity.cardId === CHEST && !before.existingIds.includes(entity.id));
  const pending = expected.operation === 'burn' ? pendingProtected.filter(row => row.frameId === window.frameId
    && row.sourceEntityId === window.sourceEntityId && row.cardId === CHEST && row.tags[SLOT] === 5
    && row.tags.CANT_DISCARD === 1 && row.tags.LITERALLY_UNPLAYABLE === 1) : [];
  if (grants && (confirmed || pendingHatch || pending.length === 1)) grants.frames.set(window.sourceEntityId, window.frameId);
  const arrivals = added.map(entity => ({ entityId: entity.id, cardId: entity.cardId,
    line: entity.chestHatch?.line ?? entity.tagSources?.ZONE?.line, frameId: window.frameId }));
  return { type: 'trinketHandArrival', schema: 'trinket-hand-arrival/v1', ...observation, endLine: end, arrivalTurn: state.turn,
    requestedCount: expected.arrivals || Number(expected.operation === 'burn'), arrivals, burns: [],
    ...(pending.length === 1 ? { pending } : {}),
    status: arrivals.length ? 'observed-arrival' : confirmed && expected.operation === 'accelerate' ? 'observed-acceleration'
      : pendingHatch ? 'awaiting-chest-opening' : pending.length === 1 ? 'observed-protected-wait'
        : confirmed && expected.operation === 'burn' ? 'hand-full-no-arrival' : 'arrival-unobserved',
    observedCount: arrivals.length, actualGainConfirmed: arrivals.length > 0, trainingLabel: false,
    chestPortrait: { operation: expected.operation, chestEntityId: old?.entityId ?? added[0]?.id ?? null,
      remainingBefore: old?.remaining ?? null, remainingAfter: confirmed ? targetRemaining ?? expected.newChestRemaining : null,
      effectConfirmed: Boolean(confirmed && expected.operation !== 'burn'), pendingHatch },
  };
}

module.exports = { ID, forecastAcquisition, forecastOpening, open, observeCountdown, receipt };
