'use strict';
const _reqSlots=()=>require('../data/current-script-slots');
const _reqRaces=()=>require('../data/current-effective-races');
const { withReadScope, currentReadScope } = require('../data/memory-game-binding');
const { stamp, observedStamp, observedSourceStamp } = require('../data/runtime-stamp');
const id=e=>e.id??e.entityId;
function receiptMatches(expected,before,after,{required=false}={}){
 const bound=stamp(expected);if(!bound)return !required&&expected==null;
 const equal=require('node:util').isDeepStrictEqual;
 return equal(bound,expected)&&equal(stamp(before?.castContext),bound)&&equal(stamp(after?.castContext),bound);
}
function roster(ctx){const activity=require('../data/current-activity');return ['board','hand','shop'].flatMap(zone=>(ctx[zone]||[])
 .filter(e=>e.tags?.CARDTYPE==='MINION').map(e=>({entityId:id(e),cardId:e.cardId,zone,controller:e.tags.CONTROLLER,
  attack:e.tags.ATK,health:e.tags.HEALTH,silenced:activity.read(e,'SILENCED').value,dormant:activity.read(e,'DORMANT').value})))
 .sort((a,b)=>a.entityId-b.entityId);}
function fromState(state,cardFor,{includeProtectedHand=false}={}){
 return withReadScope(state,()=>{
  const scope=currentReadScope(state),cacheKey=includeProtectedHand?'ctxProtected':'ctxPlain';
  if(scope&&scope[cacheKey]&&scope.ctxCardFor===cardFor)return scope[cacheKey];
 if(typeof cardFor!=='function'||typeof state.enchantmentsOn!=='function')return null;
 const owner=state.humanPlayer?.()?.playerId,shopOwner=state.botPlayer?.()?.playerId,snap=state.snapshot?.(),all=[...state.entities.values()],
  order=(a,b)=>(a.tags.ZONE_POSITION??id(a))-(b.tags.ZONE_POSITION??id(b)),
  // Match Brain.context for every held card, including spell attachments.
  liveRows=new Map([...snap?.me?.board||[],...snap?.me?.hand||[],...snap?.shop||[]].map(e=>[e.entityId??e.id,e.live])),
  project=raw=>{const e=state.currentEntity?.(raw,{live:liveRows.get(id(raw))})??raw,
   inferred=require('../data/current-spellcraft').keywordInferencesFor(state,e),stats=require('./stat-lifetime-receipt').forEntity(state,e);
   return require('./copied-timed-effects').view(state,{...(e.tags.CARDTYPE==='MINION'?require('./tribal-battlecry').observeKeywordSource(e,state,cardFor):e),
    enchantments:state.enchantmentsOn(id(e)),...(inferred.length?{ruleDerivedKeywordLifetimes:inferred}:{}),...(stats.length?{ruleDerivedStatLifetimes:stats}:{})},cardFor);},
  observed=rows=>(rows||[]).map(e=>{const raw=state.entities.get(e.entityId??e.id);if(raw?.cardId!==e.cardId)return e;
   const current=state.currentEntity?.(raw)??raw;return _reqSlots().withMemory({...current,...e,tags:current.tags},e.memoryScriptSlots);});
 if(!snap?.me)return null;
 const ctxOut={gameId:state.gameId,turn:state.turn,phase:state.phase,playerId:owner,botPlayerId:shopOwner,gold:snap.me.gold,clientBuild:state.parser?.clientBuild??null,
  mode:/BATTLEGROUNDS/.test(state.parser?.gameType||'')?(/DUO/.test(state.parser.gameType)?'duos':'solo'):null,
  game:snap.game,availableRaces:snap.game?.availableRaces,
  rulesVersion:snap.capacityRules?.rulesVersion??snap.rulesVersion??null,
  rawHealth:Number.isFinite(snap.me.hero?.health)?snap.me.hero.health:null,
  heroMaxHealth:Number.isFinite(snap.me.hero?.maxHealth)?snap.me.hero.maxHealth:null,
  armor:Number.isFinite(snap.me.hero?.armor)?snap.me.hero.armor:null,
  health:Number.isFinite(snap.me.hero?.health)&&Number.isFinite(snap.me.hero?.armor)?snap.me.hero.health+snap.me.hero.armor:null,
  wanderingSpellGroups:require('./wandering-spell-link').observe(state,cardFor),
  heroCardId:require('../data/hero-power-strategy').baseHero(snap.me.hero?.cardId)||null,
  tier:snap.me.hero?.tier??null,maxTavernTier:snap.game?.maxTavernTier??null,
  // A stale board-capacity option does not invalidate the observed player hand limit.
  handMax:snap.capacityRules?.handMax??snap.me.handMax??null,boardMax:snap.capacityRules?.boardMax??null,
  ...(includeProtectedHand?{protectedHandSpawns:require('./trinket-hand-arrival').pendingProtected(state,{getCard:cardFor})}:{}),
  upgradeEntity:(()=>{const raw=all.find(e=>/TechUp\d*_Button/.test(e.cardId||'')&&e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY');
   return raw?(state.currentEntity?.(raw)??raw):null;})(),
  board:all.filter(e=>e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION').sort(order).map(project),
  hand:all.filter(e=>e.tags?.CONTROLLER===owner&&e.tags.ZONE==='HAND').sort(order).map(project),
  shop:all.filter(e=>e.tags?.CONTROLLER===shopOwner&&e.tags.ZONE==='PLAY'&&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)).sort(order).map(project),
  trinkets:observed(snap.me.trinkets),heroPowers:observed(snap.me.heroPowers),questEntities:observed(snap.me.questEntities),questRewardEntities:observed(snap.me.questRewardEntities),
  turnBattlecryPrizes:require('./season15/brann-prize').observe(state),
  freeRefreshCount:require('./health-cost').observedFreeRefreshCount(state),
  combatSecrets:structuredClone(snap.me.combatSecrets||[]),combatSecretsUnknown:structuredClone(snap.me.combatSecretsUnknown||[]),
  deity:require('./deity-state').observedDeity(state),bloodGemStats:require('./gem-transfer-model').observedBloodGemStats(state,{getCard:cardFor}),
  undeadPlayerBonus:require('./undead-player-bonus').observe(state,cardFor),globalInfo:snap.me.globalInfo??null,
  scheduledGold:require('./scheduled-trinket-income').observe(state),
  goldCap:require('./economy-investment').observedGoldCap(state),
  playDeathObligations:require('./tomb-turning').observe(state,cardFor),
  shopRaceBuffs:require('./shop-race-buff-ledger').observe(state),
  ballerSaleCounter:require('./baller-sale-effect').observedBallerCounter(state),
  tavernSpellDiscounts:require('./hero-damage-discount').observe(state),
  typeModifiers:_reqRaces().fromState(state),
  globalInfoKnown:snap.me.globalInfoKnown??null,globalInfoKnownFields:require('./global-info-state').fields(snap.me),flags:{...state.flags}};
  if(scope){scope.ctxCardFor=cardFor;scope[cacheKey]=ctxOut;}
  return ctxOut;
 });
}
const warbandSpellQuality = (() => {
const ID='BG36_MagicItem_373',facts=require('../data/card-catalog.json').records[ID],
 {read}=_reqSlots(),current=require('../data/current-visible-state'),
 types=_reqRaces(),{matchingSize}=require('../data/tribal-selection'),
 {normalizeRace}=require('../data/race-alias'),globalInfo=require('./global-info-state'),
 keys=['TavernSpellAttackBuff','TavernSpellHealthBuff'],id=e=>e.id??e.entityId,
 allTypeGift=e=>e.enchantments?.some(mark=>mark.cardId==='BG36_MidGameEffect_000t22e');

function pairFor(state,cardFor){
 const roster=state.board.map(e=>types.read(e,state,cardFor)?.races?.map(normalizeRace));
 if(roster.some(races=>!races||races.includes('ALL'))||state.board.some(e=>e.tags.DORMANT))return null;
 const multiplier=1+matchingSize(roster.map(races=>({races})));
 return facts.printed.scriptSlots.slice(0,2).map(base=>base*multiplier);
}

function changed(before,after){
 return before.length!==after.length||before.some(e=>{
  const next=after.find(other=>id(other)===id(e));
  return !next||next.cardId!==e.cardId||next.originalCardId!==e.originalCardId||allTypeGift(next)!==allTypeGift(e)
   ||['CARDRACE','CARDRACE2','DORMANT'].some(key=>next.tags[key]!==e.tags[key]);
 });
}

function project(before,draft,cardFor){
 if(before.mode!=='solo')return null;
 const trinket=before.trinkets?.find(e=>e.cardId===ID);
 if(!trinket||!changed(before.board,draft.board))return null;
 const unavailable='warband-tavern-spell-quality-requires-observation',
  next=draft.trinkets?.find(e=>id(e)===id(trinket)&&e.cardId===ID),card=cardFor(ID),
  observed=[read(trinket,1).value,read(trinket,2).value],prior=pairFor(before,cardFor),after=pairFor(draft,cardFor);
 if(!next||trinket.tags.CONTROLLER!==before.playerId||trinket.tags.BACON_TRINKET!==1
  ||!current.visible(trinket,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||card?.dbfId!==facts.identity.dbfId||card.text!==facts.printed.templateText
  ||!prior||!after||observed.some((value,index)=>value!==prior[index]))return unavailable;
 if(after[0]===prior[0])return null;
 const aggregate=globalInfo.select(draft),values=keys.map(key=>aggregate?.[key]);
 if(values.some((value,index)=>!Number.isSafeInteger(value)||value<prior[index]))return unavailable;
 const delta=Object.fromEntries(keys.map((key,index)=>[key,after[index]-prior[index]]));
 draft.globalInfo={...draft.globalInfo,...Object.fromEntries(keys.map((key,index)=>[key,values[index]+delta[key]]))};
 draft.trinkets=draft.trinkets.map(e=>e===next?{...e,scriptDataNum1:after[0],scriptDataNum2:after[1],
  tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:after[0],TAG_SCRIPT_DATA_NUM_2:after[1]}}:e);
 require('./tavern-spell-primary').projectQualityChange(draft,delta,cardFor);
 return null;
}
return { project };
})();
let heldSpells;
function season15HeldSpells(){
 if(heldSpells)return heldSpells;
 const {darkmoonPrizeSpell,darkmoonPrizeSpellTier}=require('../data/season15-hero-sources');
 return heldSpells=require('./season15/held-tavern-spells').createHeldTavernSpells({
  current:require('../data/current-visible-state'),slots:_reqSlots(),
  races:_reqRaces(), runtime:{stamp,observedStamp,fromState},
  handPayout:()=>require('./activation-spell-payout'),
  resourcePlan:()=>require('./hero-resource-plan'),
  shopLedger:()=>require('./shop-race-buff-ledger'),
  sourcedDiscover:()=>require('./season15/timewarp-deliverer'),
  heldGiftCast:(state,source,expected)=>require('./dark-gift-settlement').heldGiftCast(state,source,expected),
  evolution:()=>require('./minion-evolution'),
  economy:()=>require('./economy-investment'),
  goldAfterUpgrade:(...args)=>require('./tempo-plan').goldAfterUpgrade(...args),
  darkmoonPrize:{cardId:darkmoonPrizeSpell,tier:darkmoonPrizeSpellTier,
   offer:(...args)=>require('./hero-choice-opener').seasonSpecialOffer(...args)},
  projectStats(draft,source,steps,cards){
   const result=require('./sdk-end-turn').project(draft,source,{cards,primaryStatSequence:steps,primaryEndOnly:true,projectedOrder:true});
   if(result.status==='modeled')draft.transitionEvents.push(...result.events.map(event=>({
    ...event,sourceId:String(event.sourceEntityId??source.id),targetId:String(event.targetId),
    effectId:source.cardId,phase:'recruit',lifetime:event.lifetime??'permanent',uncertainty:'deterministic',
   })));
   return result.status==='modeled';
  },
 });
}
let reverberdrake;
function season15Reverberdrake(){
  return reverberdrake??=require('./season15/reverberdrake').bind({stamp,observedStamp,fromState},
    require('./battlecry-repeat').battlecryRepeats,_reqRaces().read);
}
let painter,clunkerJunker;
function season15Painter(){
  return painter??=require('./season15/painter-growth').bind({stamp,observedStamp,fromState},_reqRaces().read,
    require('./sdk-end-turn').project);
}
function season15ClunkerJunker(){
  return clunkerJunker??=require('./season15/clunker-junker').bind({stamp,fromState},
    require('./magnetic-merge').observedMagneticHosts,require('../bg-choice'),require('./scout-choice-chain').selectionStages);
}
module.exports={season15Painter,season15ClunkerJunker,season15Reverberdrake,fromState,stamp,observedStamp,observedSourceStamp,roster,receiptMatches,warbandSpellQuality,season15HeldSpells};
