'use strict';
// A Deity is a player resource before it joins combat. Do not synthesize a
// board minion from these counters, nor borrow the opponent/Bob's counters.
const DEITIES = new Map([
  [130610, 'BGFYM_000'], [134633, 'BGFYM_000_G'],
  [132532, 'BGFYM_011'], [134634, 'BGFYM_011_G'],
]);
const NZOTH = new Map([[132510, 'BGFYM_009'], [135991, 'BGFYM_009_G']]);
const { SEASON_15_BUILD } = require('../data/season-card-data');
const deityCardId = (dbfId, build) => DEITIES.get(dbfId) ?? (build === SEASON_15_BUILD ? NZOTH.get(dbfId) : null) ?? null;
function season15Sigil(secret, lobbyId, build) {
  if (build!==SEASON_15_BUILD || !secret) return null;
  const {currentTag}=require('../data/current-visible-state');
  const read=key=>currentTag(secret,key)?secret.tags[key]:undefined;
  const dbfId=read('TAG_SCRIPT_DATA_NUM_6'), evolution=read('BACON_EVOLUTION_CARD_ID');
  const cardId=deityCardId(dbfId,build), lobbyCard=deityCardId(lobbyId,build);
  if (!cardId || (evolution!=null && evolution!==dbfId)
      || (lobbyCard && lobbyCard.replace(/_G$/,'')!==cardId.replace(/_G$/,''))) return null;
  const threshold=read('TAG_SCRIPT_DATA_NUM_4'),remaining=read('TAG_SCRIPT_DATA_NUM_1');
  if (threshold!==(NZOTH.has(dbfId)?3:4) || !Number.isInteger(remaining) || remaining<0 || remaining>threshold) return null;
  const axis=n=>{const value=read('TAG_SCRIPT_DATA_NUM_'+n);return Number.isSafeInteger(value)&&value>=0?value:null;};
  return {entityId:secret.id,dbfId,cardId,threshold,remaining,attack:axis(2),health:axis(3)};
}
function observedDeity(state, observedPlayer = null, {recruitMemory=false}={}) {
  const human=state?.humanPlayer?.(),me=observedPlayer||human,player=state?.entities?.get(me?.entityId);
  const tags = player?.tags || {};
  const game = [...(state?.entities?.values() || [])].find(e => e.tags?.CARDTYPE === 'GAME');
  const current=require('../data/current-visible-state').currentTag;
  const lobbyId = current(game,'BACON_GLOBAL_OLD_GOD_DBID')?game?.tags?.BACON_GLOBAL_OLD_GOD_DBID:null;
  const build = state?.parser?.clientBuild;
  const secret=Number.isInteger(me?.playerId) && [...(state?.entities?.values()||[])].find(e=>e.cardId==='BG_OldGod'&&e.tags?.CONTROLLER===me?.playerId&&e.tags.ZONE==='SECRET');
  const sigil=state?.parser?.gameType==='GT_BATTLEGROUNDS_DUO'?null:season15Sigil(secret,lobbyId,build);
  const dbfId=sigil?.dbfId??lobbyId;
  const cardId = deityCardId(dbfId, build);
  const threshold = build === SEASON_15_BUILD && NZOTH.has(dbfId) ? 3 : 4;
  const samePlayer=player&&player.id===me?.entityId&&tags.CONTROLLER===me.playerId;
  const ownRecruit=state?.phase==='recruit'&&human?.entityId===me?.entityId&&human?.playerId===me?.playerId;
  const {currentCounter}=require('../bg-extras');
  let attack=samePlayer?currentCounter(player,'BACON_OLD_GOD_ATTACK')??null:null;
  let health=samePlayer?currentCounter(player,'BACON_OLD_GOD_HEALTH')??null:null;
  if(recruitMemory&&samePlayer&&ownRecruit&&cardId&&(attack===null||health===null)){
    const {GameTag}=require('@firestone-hs/reference-data');
    const memory=require('../data/memory-board').playerCounters({
      entityId:player.id,playerId:me.playerId,memoryContext:state.memoryContext?.(),
    });
    const read=key=>{const value=memory?.tags[GameTag[key]];return Number.isSafeInteger(value)&&value>=0?value:null;};
    attack??=read('BACON_OLD_GOD_ATTACK');
    health??=read('BACON_OLD_GOD_HEALTH');
  }
  if(samePlayer && sigil && !ownRecruit){
    attack=sigil.attack??attack;
    health=sigil.health??health;
  }
  const remaining=ownRecruit?threshold:build===SEASON_15_BUILD?sigil?.remaining:secret?.tags?.TAG_SCRIPT_DATA_NUM_1;
  return { playerEntityId: player?.id ?? null, playerId: me?.playerId ?? null,
    ...(sigil?{sigil}:{}),
    ...(Number.isInteger(remaining)&&remaining>=1&&remaining<=threshold?{awakenRemaining:remaining}:{}),
    dbfId: Number.isInteger(dbfId) ? dbfId : null, cardId, ...(build===SEASON_15_BUILD?{clientBuild:build}:{}),
    attack, health, statsKnown: attack != null && health != null,
    identityKnown: Boolean(cardId),
    missingFields: [attack == null && 'attack', health == null && 'health',
      !cardId && 'identity'].filter(Boolean) };
}
function mindflayerStats(unit, cardFor) {
  if (!['BG36_108', 'BG36_108_G'].includes(unit?.cardId)) return null;
  const card = cardFor(unit.cardId), golden = unit.cardId.endsWith('_G');
  if(card?.dbfId!=null)return require('./deity-spell-source').inspect(unit,cardFor,{allowHand:true});
  const attack = card?.tags?.TAG_SCRIPT_DATA_NUM_1, health = card?.tags?.TAG_SCRIPT_DATA_NUM_2;
  if (card?.set !== 'Battlegrounds' || card.type !== 'Minion'
    || String(card.text || '').replace(/\s/g, '') !== '每当你施放一个酒馆法术，使本随从和你的<b>神明</b>获得+{0}/+{1}。'
    || !(golden ? attack === 2 && [4, 6].includes(health) : attack === 1 && [2, 3].includes(health))
    || unit.tags?.TAG_SCRIPT_DATA_NUM_1 != null && unit.tags.TAG_SCRIPT_DATA_NUM_1 !== attack
    || unit.tags?.TAG_SCRIPT_DATA_NUM_2 != null && unit.tags.TAG_SCRIPT_DATA_NUM_2 !== health) return null;
  return { attack, health };
}
function deityReady(deity) {
  return deity?.statsKnown === true && deityCardId(deity.dbfId, deity.clientBuild) != null && deityCardId(deity.dbfId, deity.clientBuild) === deity.cardId
    && Number.isInteger(deity.playerEntityId) && Number.isInteger(deity.playerId)
    && [deity.attack, deity.health].every(n => Number.isInteger(n) && n >= 0);
}
function terrorStats(unit, cardFor) {
  if (!['BG36_111','BG36_111_G'].includes(unit?.cardId)) return null;
  if(cardFor(unit.cardId)?.dbfId!=null)return require('./deity-spell-source').inspect(unit,cardFor,{allowHand:true});
  if(unit.cardId!=='BG36_111')return null;
  const card = cardFor(unit.cardId), attack = card?.tags?.TAG_SCRIPT_DATA_NUM_1,
    health = card?.tags?.TAG_SCRIPT_DATA_NUM_2;
  if (card?.set !== 'Battlegrounds' || card.type !== 'Minion'
    || String(card.text || '').replace(/\s/g, '') !== '每当你施放一个酒馆法术，使你的随从和<b>神明</b>获得+{0}/+{1}。'
    || ![3, 4].includes(attack) || health !== 3
    || unit.tags?.TAG_SCRIPT_DATA_NUM_1 != null && unit.tags.TAG_SCRIPT_DATA_NUM_1 !== attack
    || unit.tags?.TAG_SCRIPT_DATA_NUM_2 != null && unit.tags.TAG_SCRIPT_DATA_NUM_2 !== health) return null;
  return { attack, health };
}
function deitySecrets(deity){
 if(!deityReady(deity)||!Number.isInteger(deity.awakenRemaining)||deity.awakenRemaining<1||deity.awakenRemaining>(NZOTH.has(deity.dbfId)?3:4))return [];
 return [{cardId:'BG_OldGod',entityId:`deity:${deity.playerEntityId}`,scriptDataNum1:deity.awakenRemaining,
  scriptDataNum2:deity.attack,scriptDataNum3:deity.health,scriptDataNum6:deity.dbfId}];
}
function forecastPrimary(ctx,source,cardFor,cards=null){
 const reject=reason=>({status:'observation-boundary',reasons:[reason]});
 if(!source||source.cardId!=='BG36_371'||source.effectKind!=='stats-deity'||!deityReady(ctx.deity)||ctx.deity.playerId!==ctx.playerId)
  return reject('deity-primary-current-resource-unobserved');
 const draft=require('./state-semantics').makeSearchState(ctx),hand=JSON.stringify(draft.hand.map(e=>[e.id,e.cardId])),
  r=require('./sdk-end-turn').project(draft,{id:source.entityId,cardId:source.cardId},{cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),projectedOrder:true,
   primaryDeity:{attack:source.attack,health:source.health}});
 if(r.status!=='modeled')return reject(r.reason||'deity-primary-sdk-unmodeled');
 if(hand!==JSON.stringify(draft.hand.map(e=>[e.id,e.cardId])))draft.flags={...draft.flags,deityPrimaryObservationRequired:true};
 return {status:'deterministic',nextState:draft,events:r.events.map(e=>({...e,kind:e.kind??'permanent-stats',
  ...(e.kind==='permanent-deity-stats'?{playerEntityId:ctx.deity.playerEntityId}:{}),trigger:'sdk-current-deity-primary'})),implementation:r.implementation};
}
module.exports = { deityCardId, observedDeity, mindflayerStats, terrorStats, deityReady, deitySecrets,forecastPrimary };
