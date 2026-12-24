'use strict';

const {seasonCardData,SEASON_15_BUILD} = require('./season-card-data');
const {revisedEffect} = require('./season15-revised-effects');
const {read} = require('./current-script-slots');
const {currentTag} = require('./current-visible-state');
const {active} = require('./observed-values');

const templates = new Map();
const FULL_WARBAND_IDS = new Set(['BG37_400','BG37_400_G']);
const MISSION_PRIZE_KIND = 'mission-darkmoon-prize';
const MISSION_TRIPLE_REWARD_KIND = 'mission-triple-reward';
const TRIPLE_REWARD = 'TB_BaconShop_Triples_01';
const season15MissionHandRewards = [
  {id:'BG37_886',kind:'mission-surprise-elemental',count:1,race:'ELEMENTAL',form:'normal',fixedMinion:'BG26_175'},
  {id:'BG37_008',kind:'mission-golden-demon',count:1,race:'DEMON',form:'golden'},
  {id:'BG37_180',kind:'mission-magnetic-mech',count:2,race:'MECHANICAL',form:'normal',mechanic:'MAGNETIC'},
  {id:'BG37_324',kind:'mission-tier-seven-minion',count:1,form:'normal',tier:7},
  {id:'BG37_863',kind:MISSION_PRIZE_KIND,count:1,fixedReward:'BGS_Treasures_030'},
  {id:'BG30_103',kind:MISSION_TRIPLE_REWARD_KIND,count:1,fixedReward:TRIPLE_REWARD,trigger:'survived-combat'},
];
const handRewardsByCard = new Map(season15MissionHandRewards.flatMap(rule => [[rule.id,rule],[rule.id+'_G',rule]]));
const missionHandReward = cardId => handRewardsByCard.get(cardId);

function matchesMissionHandReward(cardId, rule) {
  const record = seasonCardData(SEASON_15_BUILD).catalog.records[cardId];
  if (rule.kind === MISSION_TRIPLE_REWARD_KIND)
    return cardId === rule.fixedReward && record?.printed.type === 'SPELL';
  if (rule.fixedReward)
    return cardId === rule.fixedReward && record?.printed.type === 'SPELL'
      && Number.isInteger(record.printed.rawTags.BATTLEGROUNDS_DARKMOON_PRIZE_TURN);
  return record?.identity.form === rule.form && record.printed.type === 'MINION'
    && (!rule.race || record.printed.races?.some(race => race === rule.race || race === 'ALL'))
    && (rule.tier == null || record.printed.tier === rule.tier)
    && (!rule.fixedMinion || cardId === rule.fixedMinion)
    && (!rule.mechanic || record.printed.mechanics?.includes(rule.mechanic));
}

function missionProgress(entity, playerId) {
  if (!entity || entity.tags?.ZONE !== 'PLAY' || entity.tags.CONTROLLER !== playerId || !active(entity)
    || entity.tags.BACON_MISSION !== 1 || !currentTag(entity, 'BACON_MISSION')) return null;
  const completed = entity.tags.USE_ALTERNATE_CARD_TEXT ?? 0;
  if (completed && !currentTag(entity, 'USE_ALTERNATE_CARD_TEXT')) return null;
  return { cardId: entity.cardId, remaining: read(entity, 1).value, completed: completed === 1 };
}

function currentMissionReward(cardId,counters) {
  if (!templates.has(cardId)) {
    const facts=seasonCardData(SEASON_15_BUILD).catalog.records[cardId];
    const rule=facts && revisedEffect(facts);
    templates.set(cardId,rule?.effects.filter(e=>e.trigger==='mission-completed') ?? []);
  }
  const effects=templates.get(cardId);
  if (!effects.length) return null;
  const resolve = value => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(resolve);
    if (value.basis==='current-script-slot')
      return {...value,value:counters['scriptDataNum'+value.slot] ?? null};
    return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,resolve(v)]));
  };
  return {effects:effects.map(resolve),actualGainConfirmed:false};
}

function fullWarbandReward(ctx,source,cardFor) {
  if (!FULL_WARBAND_IDS.has(source.cardId)||(ctx.clientBuild??ctx.game?.clientBuild)!==SEASON_15_BUILD||ctx.mode!=='solo'
    ||!active(source)||source.tags.CONTROLLER!==ctx.playerId||source.tags.BACON_MISSION!==1||!currentTag(source,'BACON_MISSION')
    ||(source.tags.USE_ALTERNATE_CARD_TEXT??0)!==0||read(source,1).value!==1) return null;
  const card=cardFor(source.cardId),fixed=seasonCardData(SEASON_15_BUILD).card(source.cardId);
  const attack=read(source,2).value,health=read(source,3).value;
  if (card?.dbfId!==fixed.dbfId||card.text!==fixed.text||attack!==fixed.scriptNums[1]||health!==fixed.scriptNums[2]) return null;
  return {family:'board-entry-full-warband-mission',entityId:source.id,cardId:source.cardId,dbfId:card.dbfId,attack,health};
}

function fullWarbandSources(ctx, entering, cardFor) {
  if (!entering||ctx.board.length!==6) return [];
  const board=[...ctx.board,entering],targetIds=board.map(row=>row.id);
  return board.flatMap(source=>{
    const reward=fullWarbandReward(ctx,source,cardFor);
    return reward?[{...reward,entryEntityId:entering.id,targetIds}]:[];
  });
}

module.exports={currentMissionReward,fullWarbandReward,fullWarbandSources,missionProgress,
  MISSION_PRIZE_KIND,MISSION_TRIPLE_REWARD_KIND,TRIPLE_REWARD,season15MissionHandRewards,
  missionHandReward,matchesMissionHandReward};
