'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const { missionProgress } = require('../../data/season15-mission-rewards');
const { active, present } = require('../../data/observed-values');
const { fieldForTag, knowledge } = require('../../data/current-bonus-keywords');

const invocation = /^BG37_89[0-3]$/;
const cookfire = /^BG37_886(?:_G)?$/;
const listeners = /^BG37_88[678](?:_G)?$/;
const rewardCardId = 'BG26_175';
const id = row => row.id ?? row.entityId;
const currentSolo = ctx => ctx.mode === 'solo'
  && (ctx.clientBuild ?? ctx.game?.clientBuild) === SEASON_15_BUILD;

function rewardPossible(draft, change) {
  return change?.targetZone === 'BOARD' && change.value !== false && currentSolo(draft)
    && draft.board.some(row => cookfire.test(row.cardId) && missionProgress(row, draft.playerId)?.remaining === 1);
}

function prepare(draft, side, change, source, gameState) {
  if (!currentSolo(draft) || change.targetZone !== 'BOARD' || change.value === false) return null;
  const field = fieldForTag(change.keyword, SEASON_15_BUILD);
  const target = draft.board.find(row => id(row) === change.targetId);
  if (!target || !field || !knowledge(target, SEASON_15_BUILD)[field] || present(target.tags[change.keyword])) return null;
  const missions = side.board.flatMap(native => {
    if (!cookfire.test(native.cardId)) return [];
    const row = draft.board.find(item => id(item) === native.entityId);
    const rule = missionProgress(row, draft.playerId);
    return [{ native, row, remaining: rule?.completed === false ? rule.remaining : 0 }];
  });
  if (!missions.length) return null;
  const reasons = [];
  const canReward = Number.isSafeInteger(draft.handMax) && draft.handMax > 0;
  for (const mission of missions) {
    if (mission.remaining === null) reasons.push('cookfire-current-mission-counter-unobserved');
    if (mission.remaining === 1 && !canReward) reasons.push('cookfire-reward-capacity-unobserved');
    // Otherwise the simulator reconstructs missing progress from the printed 8.
    mission.native.scriptDataNum1 = mission.remaining === null || mission.remaining === 1 && !canReward ? 0 : mission.remaining;
  }
  let payment = null, paymentIndex = -1;
  if (missions.some(mission => mission.remaining === 1) && canReward) {
    gameState.recruitHandMax = draft.handMax;
    paymentIndex = side.player.hand.findIndex(card => card.entityId === id(source) && card.cardId === source.cardId);
    if (paymentIndex !== -1) [payment] = side.player.hand.splice(paymentIndex, 1);
  }
  return { missions, reasons, payment, paymentIndex };
}

function finish(observed, side) {
  if (!observed) return [];
  if (observed.payment) side.player.hand.splice(observed.paymentIndex, 0, observed.payment);
  for (const { native, row, remaining } of observed.missions) {
    if (!(remaining > 0) || native.scriptDataNum1 !== remaining - 1
      || remaining === 1 && observed.reasons.includes('cookfire-reward-capacity-unobserved')) continue;
    row.tags = { ...row.tags, TAG_SCRIPT_DATA_NUM_1: native.scriptDataNum1,
      USE_ALTERNATE_CARD_TEXT: Number(native.scriptDataNum1 === 0) };
    row.scriptDataNum1 = native.scriptDataNum1;
  }
  return observed.reasons;
}

function expected(ctx, proof, source, cardFor) {
  if (!currentSolo(ctx) || !invocation.test(source.cardId) || proof.controller !== ctx.playerId
    || proof.eligible !== true || proof.keywordBefore !== false) return [];
  let room = Number.isSafeInteger(ctx.handMax) ? ctx.handMax - ctx.hand.length + 1 : null;
  return ctx.board.flatMap(row => {
    if (!listeners.test(row.cardId) || row.tags.CONTROLLER !== ctx.playerId || !active(row)) return [];
    const fixed = seasonCardData(SEASON_15_BUILD).card(row.cardId), live = cardFor(row.cardId);
    if (live?.dbfId !== fixed.dbfId || live.text !== fixed.text) return [];
    if (!cookfire.test(row.cardId)) return [{ entityId: id(row), cardId: row.cardId }];
    const mission = missionProgress(row, ctx.playerId);
    if (!(mission?.remaining > 0) || mission.completed) return [];
    const entry = { entityId: id(row), cardId: row.cardId, dbfId: fixed.dbfId, remaining: mission.remaining };
    if (mission.remaining === 1 && room !== null) {
      entry.rewardCount = Math.min(Math.max(0, room), row.cardId.endsWith('_G') ? 2 : 1);
      room -= entry.rewardCount;
    }
    return [entry];
  });
}

function retain(frame, parents) {
  if (invocation.test(frame.cardId) && frame.type === 'POWER') return true;
  return frame.type === 'TRIGGER' && frame.triggerKeyword === 'TRIGGER_VISUAL' && listeners.test(frame.cardId)
    && parents.some(parent => parent.type === 'POWER' && invocation.test(parent.cardId) && parent.owner === frame.owner);
}

function capture(state, proof) {
  const ids = [{ id: proof.sourceEntityId }, ...proof.callbackListeners.map(row => ({ id: row.entityId }))];
  const frames = require('../../data/identity-frames').captureIdentityFrames(state, ids);
  const counters = proof.callbackListeners.filter(row => row.remaining != null).map(row => {
    const raw = state.entities.get(row.entityId);
    const mission = raw && missionProgress(state.currentEntity?.(raw) ?? raw, proof.controller);
    return { entityId: row.entityId, remaining: mission?.remaining, completed: mission?.completed };
  });
  const rewards = proof.callbackListeners.some(row => row.remaining === 1) ? state.minionsOf(proof.controller, 'HAND')
    .filter(row => row.cardId === rewardCardId && current.currentTag(row, 'CREATOR') && current.currentTag(row, 'CREATOR_DBID'))
    .map(row => ({ entityId: row.id, creator: row.tags.CREATOR, dbfId: row.tags.CREATOR_DBID, moves: row.zoneTransitions ?? [] })) : [];
  return { ...frames, counters, rewards, line: state.parser.lineNumber };
}

function verify(proof, before, after) {
  const rows = proof.callbackListeners;
  if (!rows?.length) return true;
  const a = before?.keywordCallbacks, b = after?.keywordCallbacks;
  if (!a || !b || b.lost || a.watermark.streamId !== b.watermark.streamId || a.watermark.epoch !== b.watermark.epoch) return false;
  const frames = b.frames.filter(row => row.completed && row.channel === 'PowerTaskList' && row.line > a.line
    && row.completedAtSource.line <= b.line && row.owner === proof.controller);
  const root = frames.find(row => row.type === 'POWER' && row.entityId === proof.sourceEntityId
    && row.cardId === proof.sourceCardId && row.targetId === proof.targetEntityId);
  if (!root) return false;
  return rows.every(row => {
    const event = frames.find(child => child.type === 'TRIGGER' && child.entityId === row.entityId && child.cardId === row.cardId
      && child.parents.some(parent => parent.frameId === root.frameId));
    if (!event || row.remaining == null) return !!event;
    const prior = a.counters.find(counter => counter.entityId === row.entityId);
    const next = b.counters.find(counter => counter.entityId === row.entityId);
    if (prior?.remaining !== row.remaining || prior.completed !== false
      || next?.remaining !== row.remaining - 1 || next.completed !== (row.remaining === 1)) return false;
    if (row.remaining !== 1 || row.rewardCount == null) return true;
    const arrivals = b.rewards.filter(reward => reward.creator === row.entityId && reward.dbfId === row.dbfId
      && !a.rewards.some(old => old.entityId === reward.entityId)
      && reward.moves.some(move => move.cardId === rewardCardId && move.to === 'HAND'
        && move.causes.some(cause => cause.frameId === event.frameId)));
    return arrivals.length === row.rewardCount;
  });
}

module.exports = { rewardPossible, prepare, finish, expected, retain, capture, verify };
