'use strict';

const { seasonCardData, SEASON_15_BUILD } = require('../../data/season-card-data');
const { currentTag } = require('../../data/current-visible-state');
const { missionProgress, missionHandReward, matchesMissionHandReward, MISSION_TRIPLE_REWARD_KIND } =
  require('../../data/season15-mission-rewards');

function start(frame, entity, game, clientBuild, gameType) {
  if (clientBuild !== SEASON_15_BUILD || gameType !== 'GT_BATTLEGROUNDS'
    || frame.channel !== 'PowerTaskList' || frame.type !== 'TRIGGER'
    || frame.triggerKeyword !== 'TRIGGER_VISUAL') return;
  const rule = missionHandReward(frame.cardId);
  if (!rule) return;
  const combat = game?.tags.BACON_IN_COMBAT_PHASE === 1;
  if (!combat && rule.id !== 'BG37_886') return;
  if (rule.trigger === 'survived-combat' && (frame.effectIndex !== 0 || game?.tags.STEP !== 'MAIN_START_TRIGGERS')) return;
  const mission = missionProgress(entity, frame.owner);
  if (mission?.completed !== false || !(mission.remaining > 0)) return;
  frame.missionHandReward = { rule, turn:game?.tags.TURN, remaining:mission.remaining, arrivalLines:new Map() };
}

function observe(frame, entity, tag, before, after, initial, source) {
  if (source?.channel !== 'PowerTaskList') return;
  const observation = frame.missionHandReward;
  if (tag === 'TAG_SCRIPT_DATA_NUM_1' && entity.id === frame.entityId && entity.cardId === frame.cardId
    && !initial && before === observation.remaining && after === 0) observation.completionLine = source.line;
  if (tag === 'ZONE' && (before == null || before === 'SETASIDE') && after === 'HAND')
    observation.arrivalLines.set(entity.id, source.line);
}

function identify(reward, window, arrivedAtLine) {
  const tags = reward?.tags;
  const rule = missionHandReward(window.sourceCardId);
  if (tags?.ZONE !== 'HAND' || tags.CONTROLLER !== window.playerId || tags.CREATOR !== window.sourceEntityId
    || tags.CREATOR_DBID !== window.sourceDbfId || tags.CARDTYPE !== (rule.fixedReward ? 'SPELL' : 'MINION')
    || !['CARDTYPE','ZONE','CONTROLLER','CREATOR','CREATOR_DBID'].every(key => currentTag(reward,key))
    || !matchesMissionHandReward(reward.cardId, rule)) return null;
  const discoverTier = rule.kind === MISSION_TRIPLE_REWARD_KIND
    ? {discoverTier:currentTag(reward,'TAG_SCRIPT_DATA_NUM_1') ? tags.TAG_SCRIPT_DATA_NUM_1 ?? null : null}
    : {};
  return {entityId:reward.id,cardId:reward.cardId,arrivedAtLine,...discoverTier};
}

function close(frame, entities, players) {
  const observation = frame.missionHandReward;
  if (!observation.completionLine || !observation.arrivalLines.size) return;
  const source = entities.get(frame.entityId);
  const sourceRetained = source.tags.ZONE === 'PLAY';
  if (observation.rule.trigger === 'survived-combat' && (!sourceRetained
    || source.zoneTransitions?.some(move => move.line > frame.line && move.from === 'PLAY' && move.to !== 'PLAY'))) return;
  const player = players.get(frame.owner), tavernTier = entities.get(player?.entityId)?.tags.PLAYER_TECH_LEVEL ?? null;
  const window = { sourceEntityId:frame.entityId,sourceCardId:frame.cardId,
    sourceDbfId:seasonCardData(SEASON_15_BUILD).card(frame.cardId).dbfId,
    playerId: frame.owner, turn: observation.turn, tavernTier, frameLine: frame.line,
    missionCompletedAtLine: observation.completionLine, confirmedAtLine: frame.completedAtSource.line,
    kind:observation.rule.kind, requested:observation.rule.count * (frame.cardId.endsWith('_G') ? 2 : 1), sourceRetained };
  source.missionHandRewardWindow = { ...window, rewardEntityIds:[...observation.arrivalLines.keys()] };
  for (const [entityId, arrivedAtLine] of observation.arrivalLines) {
    const reward = entities.get(entityId);
    reward.missionHandRewardOrigin = {window,arrivedAtLine,confirmed:identify(reward,window,arrivedAtLine)};
  }
}

function handOrigin(reward, playerId) {
  const origin = reward?.missionHandRewardOrigin;
  if (!origin || origin.window.playerId !== playerId || reward.tags.ZONE !== 'HAND' || reward.tags.CONTROLLER !== playerId) return null;
  const arrival = identify(reward,origin.window,origin.arrivedAtLine);
  return arrival && {...origin.window,...arrival};
}

function receipt(source, playerId, entities) {
  const observed = source.missionHandRewardWindow;
  if (!observed || observed.sourceCardId !== source.cardId || observed.playerId !== playerId
    || source.tags.CONTROLLER !== playerId || source.tags.ZONE !== 'PLAY') return null;
  const {rewardEntityIds,...window}=observed;
  const arrivals=rewardEntityIds.flatMap(entityId=>{
    const reward=entities.get(entityId), origin=reward?.missionHandRewardOrigin;
    if (origin?.window.frameLine !== window.frameLine) return [];
    const held=identify(reward,window,origin.arrivedAtLine);
    const confirmed=held??origin.confirmed;
    return confirmed ? [{...confirmed,stillInHand:!!held}] : [];
  });
  return arrivals.length ? {...window,arrivals} : null;
}

module.exports = { start, observe, close, receipt, handOrigin };
