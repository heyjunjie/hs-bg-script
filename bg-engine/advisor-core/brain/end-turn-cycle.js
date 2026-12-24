'use strict';
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqStateSemantics = () => require('./state-semantics');
const _reqHeroCurrentStats = () => require('./hero-current-stats');
const _reqResourceGrowth = () => require('./resource-growth');
const plain=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const scout=require('./scout-sale-effect');
const sourceIds=new Set(['BG34_684','BG36_320','BG36_114','BG35_123','BG26_152','BG32_821','BG33_820','BG24_715','BG37_Giant_895']);
const sdkEndTurn=require('./sdk-end-turn');
const seasonEndEconomy=require('./season15/end-turn-economy');
const {periodicHandRule,periodicHandCountdown,selectLeftmostTavernSpells}=require('./end-turn-strategy');
let _ffs,_fleshling;
const ffsMod=()=>_ffs??(_ffs=require('./four-friendly-spell')),fleshlingMod=()=>_fleshling??(_fleshling=require('./current-fleshling-source'));
const {checkForecastBudget}=require('./decision-budget');
const {cloneSharingLive}=_reqStateSemantics();
const inheritedMagnetic=require('./inherited-magnetic-end-turn');
const current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),
 runtime=require('./spell-runtime-context'),etId=e=>e.id??e.entityId;
const heldSpells=()=>runtime.season15HeldSpells();
const gemTransfer={
 sourceIds:new Set(['BG34_684','BG34_684_G']),
 inspect:(source,cards)=>{
  const card=cards?.getCard?.(source?.cardId,false),gold=source?.cardId==='BG34_684_G',
   count=gold?2:1,text='在你的回合结束时，获取'+(gold?'2':'一')+'张查抄宝石。';
  if(!gemTransfer.sourceIds.has(source?.cardId)||card?.dbfId!==(gold?126672:126671)||card.type!=='Minion'
   ||card.set!=='Battlegrounds'||card.text!==text)return null;
  return {count,generatedCardId:'BG28_698'};
 },
 project:(draft,source,options)=>{
  const rule=gemTransfer.inspect(source,options.cards);
  if(!rule)return {status:'observation-boundary',reason:'end-gem-transfer-current-rule-unbound'};
  return sdkEndTurn.project(draft,source,{...options,primaryHandCards:Array(rule.count).fill(rule.generatedCardId)});
 },
 conditionalUse:(snapshot,generated,{cards,valueBoard})=>{
  const spells=generated.filter(e=>e.cardId==='BG28_698'&&e.generated===true&&e.projectionOnly===true),
   out={count:spells.length,value:0,scope:'conditional next-recruit held gem transfer; observed quality and retained participants',
    actualGainConfirmed:false,executionAuthority:false,uses:[],unpriced:[]};
  if(!spells.length)return out;
  const expired=_reqHeroCurrentStats().expireTurnEffects(snapshot,{cards});
  if(expired.status!=='modeled')return {...out,unpriced:expired.unknown};
  let cur=expired.nextState;
  const start=valueBoard(cur.board),cardFor=cid=>cards.getCard(cid,false);
  for(const spell of spells){
   let best=null,bestValue=valueBoard(cur.board);
   for(const target of cur.board){
    const result=require('./gem-transfer-model').forecastGemTransfer(cur,spell,etId(target),cardFor,cards);
    if(result.status!=='deterministic'&&!result.knownPrefix)continue;
    const value=valueBoard(result.nextState.board);
    if(value>bestValue){bestValue=value;best=result;}
   }
   if(!best){out.unpriced.push('next-recruit-gem-transfer-no-bound-positive-primary');break;}
   cur={...best.nextState,hand:cur.hand.filter(e=>etId(e)!==etId(spell))};
   out.uses.push({targetId:best.expected.targetId,fresh:best.expected.fresh,transferred:best.expected.transferred});
   out.unpriced.push(...best.reasons||[]);
  }
  out.value=Math.max(0,valueBoard(cur.board)-start)*.5;
  return out;
 },
};
const RT_CARD='BG32_MagicItem_111';
const randomTrinket={
 CARD:RT_CARD,
 candidate:e=>e?.cardId===RT_CARD,
 inspect:(ctx,source,cards)=>{
  const f=_modDataCardCatalog.records[RT_CARD],card=cards.getCard(RT_CARD,false),t=source?.tags||{};
  if(!randomTrinket.candidate(source)||!runtime.stamp(ctx)||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'
   ||t.CARDTYPE!=='BATTLEGROUND_TRINKET'||t.BACON_TRINKET!==1||t.SILENCED||t.DORMANT
   ||!(source.projectionOnly===true&&source.hypotheticalAcquisition===true)&&!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
   ||card?.dbfId!==121690||card.type!=='Battleground_trinket'||card.set!=='Battlegrounds'
   ||plain(card.text)!==plain(f.printed.templateText)||t.CARDTEXT!=null&&plain(t.CARDTEXT)!==plain(card.text))return null;
  const eligible=[];
  for(const e of ctx.board||[]){
   if(!current.visible(e,{types:['MINION'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId)return null;
   const dormant=require('../data/current-activity').read(e,'DORMANT').value;if(dormant===true)continue;if(dormant===null)return null;
   const types=require('../data/current-effective-races').read(e,ctx,cid=>cards.getCard(cid,false));if(!types)return null;
   if(types.races.some(r=>r==='MURLOC'||r==='ALL'))eligible.push(etId(e));
  }
  return {sourceEntityId:etId(source),eligible,attack:8,health:8,keyword:'VENOMOUS'};
 },
 project:(ctx,source,{cards,random,forecastBudget}={})=>{
  const binding=randomTrinket.inspect(ctx,source,cards),boundary=reason=>({status:'observation-boundary',reason});
  if(!binding)return boundary('random-trinket-current-source-or-types-unobserved');
  if(!binding.eligible.length)return {status:'modeled',nextState:ctx,events:[]};
  try{
   const target=sdkEndTurn.pickProjected(binding.eligible,random,{probabilityKnown:false}),native=require('./hand-keyword-primary'),
    effect={attack:8,health:8,keyword:'VENOMOUS',duration:'permanent'},cardFor=cid=>cards.getCard(cid,false),variants=[];
   for(const order of ['stats-first','keyword-first']){
    checkForecastBudget(forecastBudget,'end-turn.random-trinket-primary');
    const stages=order==='stats-first'?[{stats:true,applyKeyword:true}]:[{stats:false,applyKeyword:true},{stats:true,applyKeyword:false}];
    let state=ctx;const events=[];
    for(const stage of stages){
     checkForecastBudget(forecastBudget,'end-turn.random-trinket-stage');
     const result=native.projectNative(state,stage.stats?effect:{...effect,attack:0,health:0},target,source,cardFor,{...stage,cards});
     if(result.status!=='deterministic')return boundary(result.reasons?.[0]??'random-trinket-native-callback-unmodeled');
     state=result.nextState;events.push(...result.events.map(e=>({...e,zone:e.zone??'board',
      sourceEntityId:etId(source),sourceCardId:RT_CARD,trigger:'end-turn-random-trinket'})));
    }
    variants.push({status:'modeled',nextState:state,events});
   }
   const hash=_reqStateSemantics().hashSearchState;
   return hash(variants[0].nextState)===hash(variants[1].nextState)?variants[0]
    :sdkEndTurn.pickProjected(variants,random,{probabilityKnown:false});
  }catch(error){if(!error.sdkBoundary)throw error;
   return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}:boundary(error.message);
  }
 },
 forecastOffer:(ctx,choice,{cards,forecastBudget}={})=>{
  const entityId=etId(choice);if(!integer(entityId)||entityId<=0)return {status:'observation-boundary',unknown:['trinket-offer-identity-unobserved']};
  const actor={id:entityId,cardId:RT_CARD,projectionOnly:true,hypotheticalAcquisition:true,
   tags:{CARDTYPE:'BATTLEGROUND_TRINKET',ZONE:'PLAY',CONTROLLER:ctx.playerId,BACON_TRINKET:1}};
  return forecastEndTurnDistribution({...ctx,trinkets:[...(ctx.trinkets||[]),actor]},
   {cards,projectedOrder:true,maxBranches:32,forecastBudget});
 },
};
const GS_CARD='BG30_MagicItem_435',GS_REWARD='BG26_813t';
const gildingSupply={
 supports:entity=>entity?.cardId===GS_CARD,
 rule:cardFor=>{
  const catalog=_modDataCardCatalog.records,printed=catalog[GS_CARD].printed,reward=catalog[GS_REWARD],
   source=cardFor(GS_CARD),spell=cardFor(GS_REWARD);
  if(source?.id!==GS_CARD||source.dbfId!==112082||source.type!=='Battleground_trinket'
   ||source.set!=='Battlegrounds'||source.spellSchool!=='LESSER_TRINKET'||source.text!==printed.templateText
   ||source.tags?.BACON_TRIGGER_UPBEAT!==1||source.tags?.TAG_SCRIPT_DATA_NUM_2!==3
   ||source.tags?.BACON_EVOLUTION_CARD_ID!==98914||spell?.id!==GS_REWARD||spell.dbfId!==98914
   ||spell.type!=='Battleground_spell'||spell.set!=='Battlegrounds'||spell.cost!==0
   ||spell.text!==reward.printed.templateText)return null;
  return {dbfId:source.dbfId,count:1,rewardCardId:spell.id,cadence:3};
 },
 inspect:(entity,owner,cardFor)=>{
  if(!gildingSupply.supports(entity)||entity.tags?.CONTROLLER!==owner||entity.tags.BACON_TRINKET!==1
   ||entity.tags.BACON_TRIGGER_UPBEAT!==1||entity.tags.SILENCED||entity.tags.DORMANT
   ||!current.visible(entity,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return null;
  const bound=gildingSupply.rule(cardFor),remaining=slots.read(entity,1).value,cadence=slots.read(entity,2).value;
  return bound&&cadence===bound.cadence&&remaining!=null&&remaining<=cadence?{...bound,remaining}:null;
 },
 due:entity=>[0,1].includes(slots.read(entity,1).value),
 payoutSource:(source,owner,cardFor,block,step)=>{
  if(!gildingSupply.supports(source)||step!=='MAIN_END'||block.triggerKeyword!=='TRIGGER_VISUAL'||block.effectIndex!==0)return null;
  const bound=gildingSupply.inspect(source,owner,cardFor);
  return bound?.remaining===0?bound:null;
 },
 project:(draft,source,{cards,projectedOrder,random,countdownOnly=false,repeats=1})=>{
  const bound=gildingSupply.inspect(source,draft.playerId,id=>cards.getCard(id,false));
  if(!bound||countdownOnly&&bound.remaining===0)
   return {status:'observation-boundary',reason:'gilding-supply-countdown-unobserved'};
  const {remaining,cadence,rewardCardId}=bound,ready=!countdownOnly&&remaining<=1,
   after=ready?cadence:remaining-1,counter={sourceEntityId:etId(source),sourceCardId:GS_CARD,
    trigger:'gilding-supply-countdown',counterBefore:remaining,counterAfter:after};
  draft.trinkets=draft.trinkets.map(e=>etId(e)===etId(source)?{...e,scriptDataNum1:after,
   tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:after}}:e);
  if(!ready)return {status:'modeled',events:[counter],unpriced:[]};
  const unpriced=repeats>1?['gilding-supply-extra-trigger-unobserved']:[];
  if(draft.hand.length===draft.handMax)return {status:'modeled',events:[{...counter,capacityBlocked:true}],
   unpriced:[...unpriced,'gilding-supply-full-hand-disposition-unobserved']};
  const result=sdkEndTurn.project(draft,source,{cards,projectedOrder,random,primaryHandCards:[rewardCardId]});
  return result.status==='modeled'?{...result,events:[counter,...result.events],unpriced:[...unpriced,...(result.unpriced||[])]}:result;
 },
};
const endTurnTrinketResources=require('./end-turn-trinket-resources');
const questStats=require('./quest-end-stat-growth');
const economy=require('./economy-investment');
const {PERIODIC_ORIGINAL_COPY,currentPeriodicOriginalCopy,PERIODIC_TRIBE_MINION,currentPeriodicTribeGift}=require('./spell-siphon');
// This identifies a hook to account for, not permission to forecast its
// unknown timing or reward. Only primary nightmare attachments qualify.
const giftRoots=Object.values(require('../data/dark-gift-mechanisms.json').rules)
 .filter(r=>r.triggers?.some(t=>t.event==='own-turn-end')).map(r=>r.cardId),
 endTurnGiftIds=new Set(Object.values(_modDataCardCatalog.records)
  .filter(r=>r.printed.type==='ENCHANTMENT'&&r.printed.rawTags?.IS_NIGHTMARE_BONUS===1
   &&giftRoots.some(root=>new RegExp('^'+root+'e[0-9]*$').test(r.identity.cardId))).map(r=>r.identity.cardId));
const endTurnGifts=e=>(e?.enchantments||[]).filter(a=>endTurnGiftIds.has(a.cardId));
function advanceGiftCountdown(mark,countdown,source,full,events){
 const after=countdown===1?2:1;
 mark.tagScriptDataNum1=after;
 mark.sourceTags={...mark.sourceTags,TAG_SCRIPT_DATA_NUM_1:after,USE_ALTERNATE_CARD_TEXT:after===1?1:0};
 events.push({sourceEntityId:source.id,attachmentId:mark.entityId,cardId:mark.cardId,
  trigger:'end-turn-gift-countdown',counterBefore:countdown,counterAfter:after,
  ...(mark.cardId===PERIODIC_TRIBE_MINION?{handFullAtCountdown:full}:{capacityBlocked:countdown===1&&full})});
}
const unspentGoldRules = {
 BG23_352: { attack: 1, health: 2 },
 BG23_352_G: { attack: 2, health: 4 },
 BG34_Giant_604: { capacity: 1 },
 BG34_Giant_604_G: { capacity: 2 },
};
const usesUnspentGold = (entity, context = {}) => {
 const rule=unspentGoldRules[entity?.cardId];
 const season15=(context.clientBuild??context.game?.clientBuild)===260747
  ||context.cardCatalogIdentity?.rulesetId==='hsdata-260747-37.2.2';
 return !!rule&&(!rule.capacity||!season15);
};
const supportsEndTurnSource=(entity,cards)=>heldSpells().endTurnMarks(entity).length>0||entity?.cardId===economy.GOBLIN_WALLET||seasonEndEconomy.isCapMission(entity)||usesUnspentGold(entity,cards)||questStats.supports(entity)||randomTrinket.candidate(entity)||gildingSupply.supports(entity)||endTurnTrinketResources.supports(entity)||sourceIds.has(String(entity?.cardId||'').replace(/_G$/,''))||!!periodicHandRule(entity)||sdkEndTurn.supports(entity,cards)||!cards&&sdkEndTurn.isSeasonEndSource(entity)||inheritedMagnetic.candidate(entity)||endTurnGifts(entity).length>0;
const additiveDiscardSources=new Set(['BG36_115','BG36_115_G','BG36_320','BG36_320_G']);
const staticDiscardTrinkets=new Set(['BG36_MagicItem_400','BG30_MagicItem_426','BG30_MagicItem_426t']);
// The discard generator and consumer read only the ordered hand and their
// counters. Their two self-casts target the whole board or the player's deity.
// With this roster the native cycle adds the same deltas in every stat world.
function additiveDiscardInputs(snapshot,cards){
 const {board,hand,flags}=snapshot;
 if(!board.some(e=>e.cardId==='BG36_320'||e.cardId==='BG36_320_G')
  ||snapshot.questRewardEntities?.length||flags?.temporaryStats?.length||flags?.temporaryGoldenForms?.length
  ||snapshot.trinkets?.some(e=>!staticDiscardTrinkets.has(e.cardId))
  ||!require('./four-friendly-spell').independentRecipientOrder(snapshot,sdkEndTurn.sdk()))return null;
 const cardFor=id=>cards.getCard(id,false);
 if(board.some(e=>![e.tags.ATK,e.tags.HEALTH].every(integer)||endTurnGifts(e).length||inheritedMagnetic.candidate(e)
  ||!additiveDiscardSources.has(e.cardId)&&(supportsEndTurnSource(e)||/回合结束/.test(plain(cardFor(e.cardId)?.text))))
  ||hand.some(e=>require('./spell-trigger-source').spellTriggerSource(e,cardFor)==='tavern'
   &&!_reqResourceGrowth().discardSelfCastPrimary(e,cardFor)))return null;
 return {...snapshot,board:board.map(e=>({...e,tags:{...e.tags,ATK:0,HEALTH:0}}))};
}
function rebaseAdditiveDiscardCycle(cycle,from,to){
 const shifts=new Map(from.map((e,i)=>[e.id,{
  attack:to[i].tags.ATK-e.tags.ATK,health:to[i].tags.HEALTH-e.tags.HEALTH}]));
 const board=cycle.nextState.board.map(e=>{
  const shift=shifts.get(e.id);
  return {...e,tags:{...e.tags,ATK:e.tags.ATK+shift.attack,HEALTH:e.tags.HEALTH+shift.health}};
 });
 const resourceGrowthPhases=cycle.resourceGrowthPhases.map(p=>{
  const expected=p.resourceGrowthExpected;
  if(!expected)return p;
  const recipients=expected.recipients.map(r=>{
   const shift=r.zone==='board'?shifts.get(r.entityId):null;
   return shift?{...r,before:{attack:r.before.attack+shift.attack,health:r.before.health+shift.health}}:r;
  });
  const sources=expected.sources.map(s=>{
   const shift=shifts.get(s.entityId);
   return shift&&[s.attackBefore,s.healthBefore].every(integer)
    ?{...s,attackBefore:s.attackBefore+shift.attack,healthBefore:s.healthBefore+shift.health}:s;
  });
  const castRoster=expected.castRoster?.map(r=>{
   const shift=r.zone==='board'?shifts.get(r.entityId):null;
   return shift?{...r,attack:r.attack+shift.attack,health:r.health+shift.health}:r;
  });
  return {...p,resourceGrowthExpected:{...expected,recipients,sources,...(castRoster?{castRoster}:{})}};
 });
 return {...cycle,nextState:{...cycle.nextState,board},resourceGrowthPhases};
}
const selfShopConsumeSources=new Set(['BG34_500','BG34_500_G','BG29_140','BG29_140_G']);
const shopConsumeModifyingTrinkets=new Set(['BG32_MagicItem_902','BG36_MagicItem_801','BG32_MagicItem_824']);
const nonConsumerTextBlockedCache=new Map();
function independentShopConsumeInputs(snapshot,cards){
 const board=snapshot?.board||[];
 const consumers=board.filter(e=>selfShopConsumeSources.has(e.cardId));
 if(!consumers.length||consumers.length>=board.length)return null;
 if(!Number.isInteger(snapshot.handMax)||snapshot.handMax<1||(snapshot.hand||[]).length>snapshot.handMax)return null;
 if(board.some(e=>!Number.isInteger(e.tags?.ZONE_POSITION))||new Set(board.map(e=>e.tags.ZONE_POSITION)).size!==board.length)return null;
 if(consumers.some(e=>![e.tags?.ATK,e.tags?.HEALTH].every(integer)||e.tags.HEALTH<=0||(e.tags.DAMAGE??0)!==0))return null;
 if(snapshot.questRewardEntities?.length||snapshot.questEntities?.length
  ||snapshot.flags?.temporaryStats?.length||snapshot.flags?.temporaryGoldenForms?.length)return null;
 if((snapshot.trinkets||[]).some(e=>supportsEndTurnSource(e)||shopConsumeModifyingTrinkets.has(e.cardId)))return null;
 const repeat=endTurnRepeatInfo(snapshot,cards);
 if(repeat.count!==1||repeat.unknown.length)return null;
 if(!ffsMod().independentRecipientOrder(snapshot,sdkEndTurn.sdk()))return null;
 const cardFor=id=>cards.getCard(id,false);
 if(consumers.some(e=>endTurnGifts(e).length||inheritedMagnetic.candidate(e)))return null;
 for(const e of board){
  if(selfShopConsumeSources.has(e.cardId))continue;
  if(e.copiedTimedEffectsUnknown?.length||supportsEndTurnSource(e)||endTurnGifts(e).length||inheritedMagnetic.candidate(e))return null;
  const card=cardFor(e.cardId);
  if(!card)return null;
  const rawText=card.text||'';
  let blocked=nonConsumerTextBlockedCache.get(rawText);
  if(blocked===undefined){
   blocked=/回合结束|吞食/.test(plain(rawText));
   if(nonConsumerTextBlockedCache.size<2048)nonConsumerTextBlockedCache.set(rawText,blocked);
  }
  if(blocked)return null;
 }
 const normalizedConsumers=consumers.map((e,i)=>({...e,tags:{...e.tags,ATK:0,HEALTH:1,ZONE_POSITION:i+1}}));
 return {...snapshot,gold:0,board:normalizedConsumers,hand:[]};
}
function rebaseIndependentShopConsume(result,targetBoard,targetHand,{projectedOrder=true}={}){
 const rebaseCycle=cycle=>{
  if(!cycle?.nextState)return cycle;
  const updated=new Map(cycle.nextState.board.map(e=>[e.id,e]));
  const board=targetBoard.map((e,idx)=>{
   const u=updated.get(e.id),nextPos=projectedOrder?idx+1:(e.tags?.ZONE_POSITION??u?.tags?.ZONE_POSITION);
   if(!u)return !projectedOrder||e.tags?.ZONE_POSITION===nextPos?e:{...e,tags:{...e.tags,ZONE_POSITION:nextPos}};
   if(selfShopConsumeSources.has(e.cardId)&&[e.tags?.ATK,e.tags?.HEALTH,u.tags?.ATK,u.tags?.HEALTH].every(integer)){
    const dAtk=u.tags.ATK,dHealth=u.tags.HEALTH-1;
    return {...e,tags:{...e.tags,ATK:e.tags.ATK+dAtk,HEALTH:e.tags.HEALTH+dHealth,ZONE_POSITION:nextPos}};
   }
   return {...u,tags:{...u.tags,ZONE_POSITION:nextPos}};
  });
  return {...cycle,nextState:{...cycle.nextState,board,hand:targetHand}};
 };
 if(result?.nextState)return rebaseCycle(result);
 if(Array.isArray(result?.outcomes))return {...result,outcomes:result.outcomes.map(o=>({...o,cycle:rebaseCycle(o.cycle)}))};
 return result;
}
function endTurnRepeatInfo(snapshot,cards){
 const board=snapshot.board||[],cardFor=id=>cards.getCard(id,false),
  active=e=>e.tags?.CONTROLLER===snapshot.playerId&&!e.tags.SILENCED&&!e.tags.DORMANT,
  fleshling=fleshlingMod(),repeats=require('./end-turn-trinket').endTurnRepeats(snapshot,cardFor);
 if(repeats.unknown.length)return {...repeats,count:null};
 if(board.some(e=>active(e)&&fleshling.applicable(e,cards))){
  if(fleshling.repeatCount({cards,board,playerId:snapshot.playerId})===null)
   return {count:null,sources:[],unknown:['current-end-repeat-unobserved']};
 }
 return repeats;
}
function endTurnInputs(snapshot) {
 return {
  availableRaces:snapshot.availableRaces?.length?snapshot.availableRaces:snapshot.game?.availableRaces,
  demonBaitInventory:snapshot.demonBaitInventory,
  ballerSaleCounter:snapshot.ballerSaleCounter,
  turnBattlecryPrizes:snapshot.turnBattlecryPrizes,
 };
}

function forecastEndTurnCycle(snapshot,{cards,maxEvents=96,projectedOrder=false,randomChoices=null,randomPicker=null,
 observedTriggerSourceId=null,observedTriggerSources=null,observedEffectCardId=null,observedGiftAttachmentId=null,observedGiftStage='countdown',forecastBudget=null}={}){
 checkForecastBudget(forecastBudget,'end-turn.cycle');
 const random=randomPicker?{pick:randomPicker,offset:0}:randomChoices?{choices:randomChoices,offset:0}:null;
 const draft=cloneSharingLive({board:snapshot.board,hand:snapshot.hand,shop:snapshot.shop||[],deity:snapshot.deity,
  playerId:snapshot.playerId,boardMax:snapshot.boardMax,handMax:snapshot.handMax,globalInfo:snapshot.globalInfo,globalInfoKnown:snapshot.globalInfoKnown,
  globalInfoKnownFields:snapshot.globalInfoKnownFields,lastTavernSpell:snapshot.lastTavernSpell,
  undeadPlayerBonus:snapshot.undeadPlayerBonus,botPlayerId:snapshot.botPlayerId??null,shopRaceBuffs:snapshot.shopRaceBuffs??null,goldCap:snapshot.goldCap??null,
  gold:snapshot.gold,scheduledGold:snapshot.scheduledGold,freeRefreshCount:snapshot.freeRefreshCount,upgradeEntity:snapshot.upgradeEntity,
  observedRecruitBaseGold:snapshot.observedRecruitBaseGold,projectedRecruitBaseGold:snapshot.projectedRecruitBaseGold,
  tavernSpellDiscounts:snapshot.tavernSpellDiscounts,
  gameId:snapshot.gameId,turn:snapshot.turn,phase:snapshot.phase,mode:snapshot.mode,bloodGemStats:snapshot.bloodGemStats,
  clientBuild:snapshot.clientBuild??snapshot.game?.clientBuild,
  ...endTurnInputs(snapshot),
  maxTavernTier:snapshot.maxTavernTier??snapshot.game?.maxTavernTier,
  typeModifiers:snapshot.typeModifiers,
  trinkets:snapshot.trinkets,questEntities:snapshot.questEntities,questRewardEntities:snapshot.questRewardEntities,
  heroPowers:snapshot.heroPowers,heroCardId:snapshot.heroCardId,tier:snapshot.tier,health:snapshot.health,
  rawHealth:snapshot.rawHealth,heroMaxHealth:snapshot.heroMaxHealth,armor:snapshot.armor,
  flags:{nativeNextSpellDiscount:snapshot.flags?.nativeNextSpellDiscount,spellcraftRetentionRemaining:snapshot.flags?.spellcraftRetentionRemaining,
   spellcraftRetentionInputs:snapshot.flags?.spellcraftRetentionInputs,
   temporaryHeroKeywords:_reqHeroCurrentStats().temporaryKeywordMarks(snapshot),
   temporaryStats:_reqHeroCurrentStats().temporaryStatMarks(snapshot),
   temporaryGoldenForms:require('./golden-hammer').temporaryForms(snapshot),
   temporaryGoldenParameterGaps:snapshot.flags?.temporaryGoldenParameterGaps||[],
   ...(snapshot.flags?.combatParameterObservationRequired?{combatParameterObservationRequired:snapshot.flags.combatParameterObservationRequired}:{}),
   ...(snapshot.flags?.goldSpentRemainder?{goldSpentRemainder:snapshot.flags.goldSpentRemainder}:{}),
   ...(snapshot.flags?.nativeBeetleGrowthFloor?{nativeBeetleGrowthFloor:snapshot.flags.nativeBeetleGrowthFloor}:{})},transitionEvents:[]}),events=[],resourceGrowthPhases=[],unknown=[],unpriced=new Set();
 for(const e of snapshot.board||[])if(!e.tags?.SILENCED&&!e.tags?.DORMANT)
  for(const row of e.copiedTimedEffectsUnknown||[])if(row.phase==='end')unpriced.add(row.reason);
 const nativeEndAttachment=mark=>mark.projectionKind==='native-magnetic'&&mark.inheritedEndBinding;
 const startingNativeEndAttachments=new Set(draft.board.flatMap(e=>(e.enchantments||[])
  .filter(nativeEndAttachment).map(mark=>mark.projectionAttachmentKey)));
 const hasUnobservedWindow=mark=>observedTriggerSourceId==null&&nativeEndAttachment(mark)
  &&!startingNativeEndAttachments.has(mark.projectionAttachmentKey);
 const projectEndStats=(source,primaryStatSequence)=>sdkEndTurn.project(draft,source,
  {cards,projectedOrder,random,forecastBudget,primaryStatSequence,primaryEndOnly:true});
 const withNativeEndTurn=(source,attachments,projectAttachment)=>{
  // Compare each placement of the native effect within the attachment sequence.
  const positions=Array.from({length:attachments.length+1},(_,i)=>i);
  let position;
  try{position=sdkEndTurn.pickProjected(positions,random,{probabilityKnown:false});}
  catch(error){
   if(!error.sdkBoundary)throw error;
   return {status:'random-branch',choiceCount:positions.length,probabilityKnown:false};
  }
  for(const attachment of [...attachments.slice(0,position),null,...attachments.slice(position)]){
   const host=draft.board.find(e=>e.id===source.id);
   const result=attachment?projectAttachment(host,attachment)
    :sdkEndTurn.project(draft,host,{cards,projectedOrder,random,forecastBudget,primaryEndOnly:true});
   if(result.status!=='modeled')return result;
   events.push(...result.events);
   for(const reason of result.unpriced||[])unpriced.add(reason);
  }
  return {status:'modeled'};
 };
 const projectInherited=(host,steps,effectCardId)=>{
  const primaryStatSequence=inheritedMagnetic.endStatSequence(steps,host,draft,cards);
  if(!primaryStatSequence)return {status:'observation-boundary',reason:'inherited-magnetic-end-recipient-types-unbound'};
  if(!primaryStatSequence.length)return {status:'modeled',events:[]};
  const result=projectEndStats(host,primaryStatSequence);
  if(result.status!=='modeled')return result;
  const trigger=steps.every(s=>s.health!=null)?'inherited-magnetic-self-health'
   :steps.every(s=>s.attack!=null)?'inherited-magnetic-other-mech-attack':'inherited-magnetic-stats';
  return {...result,events:result.events.map(e=>({...e,trigger,...(effectCardId?{effectCardId}:{})}))};
 };
 const finish=()=>{
  for(const e of draft.board)for(const mark of e.enchantments||[])if(hasUnobservedWindow(mark))
   unpriced.add('inherited-magnetic-end-new-attachment-trigger-unobserved:'+mark.cardId);
  return {status:unknown.length?'observation-boundary':'modeled',nextState:draft,events,resourceGrowthPhases,unknown,unpriced:[...unpriced],
   scope:'conditional-end-turn-resource-cycle',actualGainConfirmed:false};
 };
 if(!Number.isInteger(draft.handMax)||draft.handMax<1||draft.hand.length>draft.handMax){unknown.push('end-turn-capacity-unobserved');return finish();}
 const active=e=>e.tags?.CONTROLLER===draft.playerId&&!e.tags.SILENCED&&!e.tags.DORMANT;
 if(draft.board.some(e=>!Number.isInteger(e.tags?.ZONE_POSITION))
  ||new Set(draft.board.map(e=>e.tags.ZONE_POSITION)).size!==draft.board.length){unknown.push('end-turn-order-unobserved');return finish();}
 if(projectedOrder)draft.board=require('./board-order').withBoardPositions(draft.board);
 const sorted=draft.board.slice();
 if(!projectedOrder)sorted.sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
 const passive=(draft.trinkets||[]).filter(randomTrinket.candidate);
 if(passive.length&&observedTriggerSourceId==null){
  const repeatApi=require('./end-turn-trinket'),otherSources=[...sorted,...(draft.trinkets||[]),...(draft.heroPowers||[]),...(draft.questRewardEntities||[])];
  if(passive.length>1||otherSources.some(e=>active(e)&&!randomTrinket.candidate(e)&&e.cardId!==economy.GOBLIN_WALLET
   &&e.cardId!=='BG32_MagicItem_367'&&e.cardId!==repeatApi.QUEST_EXTRA_END&&!repeatApi.endTurnRepeatRule(e.cardId)
   &&(!gildingSupply.supports(e)||gildingSupply.due(e))
   &&(supportsEndTurnSource(e)||/回合结束/.test(plain(cards.getCard(e.cardId,false)?.text))))){
   unknown.push('random-trinket-other-end-source-order-unobserved');return finish();
  }
 }
 sorted.push(...passive);
 // Reward triggers share the current native cycle. Their position relative
 // to minion/passive triggers is unobserved, so compare insertion points;
 // a closed client source block already fixes the one trigger to execute.
 const rewards=[...(draft.questRewardEntities||[]).filter(e=>active(e)&&(supportsEndTurnSource(e)
  ||/在你的回合结束时/.test(plain(cards.getCard(e.cardId,false)?.text)))),
  ...(draft.trinkets||[]).filter(e=>active(e)&&(gildingSupply.supports(e)||endTurnTrinketResources.supports(e,draft)))];
 for(const reward of rewards){
  if(observedTriggerSourceId!=null||gildingSupply.supports(reward)&&!gildingSupply.due(reward)){sorted.push(reward);continue;}
  const positions=sorted.flatMap((e,i)=>active(e)&&(supportsEndTurnSource(e)
   ||/在你的回合结束时/.test(plain(cards.getCard(e.cardId,false)?.text)))?[i]:[]).concat(sorted.length);
  try{sorted.splice(sdkEndTurn.pickProjected(positions,random,{probabilityKnown:false}),0,reward);}
  catch(error){if(!error.sdkBoundary)throw error;return {status:'branch-required',choiceCount:error.choiceCount,probabilityKnown:false};}
 }
 const inheritedAtStart=new Set(sorted.filter(e=>inheritedMagnetic.candidate(e)).map(e=>e.id));
 const observedOrder=observedTriggerSources?.map(({entityId,effectCardId})=>({
  entity:sorted.find(e=>e.id===entityId&&active(e)&&supportsEndTurnSource(e,cards)),effectCardId}));
 if(observedOrder?.some(({entity})=>!entity)||observedTriggerSourceId!=null&&!observedOrder&&
  ![...sorted,...(draft.trinkets||[]).filter(e=>e.cardId===economy.GOBLIN_WALLET)]
   .some(e=>e.id===observedTriggerSourceId&&active(e)&&supportsEndTurnSource(e,cards))){
  unknown.push('observed-end-turn-trigger-source-unbound');return finish();
 }
 // A closed client source block is one actual trigger. Its repeated siblings
 // have their own blocks, rather than another Drakkari multiplier here.
 const repeatInfo=observedTriggerSourceId==null?endTurnRepeatInfo(draft,cards):{count:1,unknown:[]},
  repeats=repeatInfo.count;
 if(repeatInfo.unknown.length){unknown.push(...repeatInfo.unknown);return finish();}
 const wallet=economy.projectEndTurnWallets(draft,cards,{sourceId:observedTriggerSourceId,repeats});
 events.push(...wallet.events);for(const reason of wallet.unknown)unpriced.add(reason);
 const sources=observedOrder??sorted.filter(e=>active(e)&&(observedTriggerSourceId==null||e.id===observedTriggerSourceId))
  .map(entity=>({entity,effectCardId:observedEffectCardId}));
 for(const [sourceIndex,{entity:old,effectCardId}] of sources.entries())for(let repeat=0;repeat<repeats;repeat++){
  checkForecastBudget(forecastBudget,'end-turn.source');
  const source=[...draft.board,...(draft.trinkets||[]),...(draft.questRewardEntities||[])].find(e=>e.id===old.id);
  if(!source||!active(source))continue;
  const base=source.cardId.replace(/_G$/,''),c=cards.getCard(source.cardId,false),text=plain(c?.text);
  if(gildingSupply.supports(source)){
   if(repeat>0)continue;
   const result=gildingSupply.project(draft,source,{cards,projectedOrder,random,
    countdownOnly:observedTriggerSourceId!=null,repeats});
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
   if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
   events.push(...result.events);for(const reason of result.unpriced)unpriced.add(reason);continue;
  }
  if(endTurnTrinketResources.supports(source)){
   const result=endTurnTrinketResources.project(draft,source,{cards,random,repeat});
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
   if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
   events.push(...result.events);for(const reason of result.unpriced||[])unpriced.add(reason);continue;
  }
  if(questStats.supports(source)){
   const result=questStats.project(draft,source,{cards,random,forecastBudget,projectedOrder});
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
   if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
   Object.assign(draft,result.nextState);events.push(...result.events);for(const reason of result.unknown||[])unpriced.add(reason);continue;
  }
  if(randomTrinket.candidate(source)){
   const result=randomTrinket.project(draft,source,{cards,random,forecastBudget});
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:false};
   if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
   Object.assign(draft,result.nextState);events.push(...result.events);continue;
  }
  const gifts=endTurnGifts(source),observedGift=observedGiftAttachmentId!=null,
   observedGiftArrival=observedGift&&observedGiftStage==='arrival';
  const unmodeledGift=gifts.find(a=>!['BG36_MidGameEffect_000t10e2','BG36_MidGameEffect_000t51e',PERIODIC_ORIGINAL_COPY,PERIODIC_TRIBE_MINION].includes(a.cardId));
  if(!observedGift&&unmodeledGift){unknown.push('end-turn-gift-trigger-unmodeled:'+unmodeledGift.cardId);return finish();}
  if(supportsEndTurnSource(source)&&draft.flags.temporaryGoldenParameterGaps.some(g=>g.entityId===source.id)){
   unknown.push('temporary-golden-expired-current-parameters-unobserved:'+source.cardId);return finish();
  }
  if(events.length>=maxEvents){unknown.push('end-turn-model-budget');return finish();}
  const tribeMark=gifts.find(mark=>mark.cardId===PERIODIC_TRIBE_MINION&&(observedGift?mark.entityId===observedGiftAttachmentId
   :observedTriggerSourceId==null&&repeat===0));
  if(tribeMark){
   const bound=currentPeriodicTribeGift(source,draft.playerId,id=>cards.getCard(id,false),draft);
   if(bound?.attachmentId!==tribeMark.entityId){unknown.push('end-turn-periodic-tribe-countdown-unbound');return finish();}
   if(!observedGiftArrival)advanceGiftCountdown(tribeMark,bound.observedCountdown,source,draft.hand.length===draft.handMax,events);
   if(observedGiftArrival||!observedGift&&bound.observedCountdown===1){
    events.push({sourceEntityId:source.id,attachmentId:tribeMark.entityId,cardId:tribeMark.cardId,
     trigger:'end-turn-periodic-tribe-card-request',countPerTrigger:1,carrierRaces:bound.races,
     handCount:draft.hand.length,handMax:draft.handMax,actualGainConfirmed:false});
    unknown.push('end-turn-periodic-tribe-random-arrival-unobserved');return finish();
   }
   if(observedGift)continue;
  }
  if(observedGift||observedTriggerSourceId==null&&repeat===0&&gifts.some(a=>a.cardId===PERIODIC_ORIGINAL_COPY)){
   const binding=currentPeriodicOriginalCopy(source,draft.playerId,id=>cards.getCard(id,false));
   if(!binding||observedGift&&binding.mark.entityId!==observedGiftAttachmentId){
    unknown.push('end-turn-original-copy-countdown-unbound');return finish();
   }
   const {mark,countdown}=binding;
   if(countdown===1&&!observedGift&&(sdkEndTurn.supports(source,cards)||usesUnspentGold(source,draft)||sourceIds.has(base)||gifts.length>1||inheritedMagnetic.candidate(source))){
    unknown.push('end-turn-original-copy-trigger-order-unobserved');return finish();
   }
   const full=draft.hand.length===draft.handMax;
   // The client applies the attachment countdown before the carrier's
   // separate reward triggers. Repeat rewards against the hand as it fills.
   if(!observedGiftArrival)advanceGiftCountdown(mark,countdown,source,full,events);
   const copyCount=observedGiftArrival?1:!observedGift&&countdown===1?repeats:0;
   for(let i=0;i<copyCount&&draft.hand.length<draft.handMax;i++){
    const carrier=draft.board.find(e=>e.id===source.id);
    if(!carrier){unknown.push('end-turn-original-copy-carrier-merged');return finish();}
    const identity=_modDataCardCatalog.records[carrier.cardId]?.identity,
     originalCardId=identity?.normalId??carrier.cardId;
    if(identity?.form==='golden'&&!identity.normalId){
     unknown.push('end-turn-original-copy-golden-form-unobserved');return finish();
    }
    const result=sdkEndTurn.project(draft,carrier,{cards,projectedOrder,random,primaryHandCards:[originalCardId]});
    if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
    if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
    events.push(...result.events.map(event=>({...event,attachmentId:mark.entityId})));
    for(const reason of result.unpriced||[])unpriced.add(reason);
   }
   if(observedGift)continue;
  }
  // Preserve the window's existing effects across Drakkari repeats. Newly
  // attached effects stay on the projected carrier for a later window.
  const eligibleEnchantments=(source.enchantments||[]).filter(mark=>!hasUnobservedWindow(mark));
  let inherited=inheritedAtStart.has(source.id)
   ?inheritedMagnetic.inspect({...source,enchantments:eligibleEnchantments},draft,cards):null;
  if(inherited?.status==='bound'&&observedTriggerSourceId!=null&&effectCardId){
   const step=inherited.steps.find(s=>s.sourceCardId===effectCardId);
   if(step){
    const layers=step.enchantmentEntityId==null?[step]:inherited.steps.filter(s=>s.enchantmentEntityId===step.enchantmentEntityId);
    const result=projectInherited(source,layers,effectCardId);
    if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
    if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
    events.push(...result.events);for(const reason of result.unpriced||[])unpriced.add(reason);continue;
   }
   if(effectCardId===source.cardId&&sdkEndTurn.supports(source,cards))inherited=null;
  }
  if(inherited&&(sdkEndTurn.supports(source,cards)||sourceIds.has(base))){
   if(inherited.status==='bound'&&sdkEndTurn.supports(source,cards)){
    if(observedTriggerSourceId!=null){unknown.push('inherited-magnetic-end-trigger-order-unbound:'+source.cardId);return finish();}
    const extra=eligibleEnchantments.find(m=>/回合结束/.test(cards.getCard(m.cardId,false)?.text||'')&&!inheritedMagnetic.ownsAttachment(inherited,m));
    if(extra)unpriced.add('inherited-magnetic-end-other-attachment-unbound:'+extra.cardId);
    const result=withNativeEndTurn(source,inherited.steps,(host,step)=>projectInherited(host,[step]));
    if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
    if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
    continue;
   }
   unpriced.add(inherited.reason||'inherited-magnetic-end-own-trigger-order-unbound:'+source.cardId);
  }else if(inherited){
   if(inherited.status!=='bound'){unknown.push(inherited.reason);return finish();}
   if(inherited.hasAttachments&&(observedTriggerSourceId!=null||!inherited.natural&&/在你的回合结束时/.test(text))){unknown.push('inherited-magnetic-end-trigger-order-unbound:'+source.cardId);return finish();}
   const extra=eligibleEnchantments.find(m=>/回合结束/.test(cards.getCard(m.cardId,false)?.text||'')&&!inheritedMagnetic.ownsAttachment(inherited,m));
   if(extra){unknown.push('inherited-magnetic-end-other-attachment-unbound:'+extra.cardId);return finish();}
   const result=projectInherited(source,inherited.steps);
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
   if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
   events.push(...result.events);for(const reason of result.unpriced||[])unpriced.add(reason);continue;
  }
  const spellMarks=heldSpells().endTurnMarks(source);
  if(draft.clientBuild===260747 && draft.mode==='solo' && spellMarks.length
   && (observedTriggerSourceId==null || Object.hasOwn(heldSpells().endTurnSpellMarks,effectCardId))){
   const forecastAll=observedTriggerSourceId==null,nativeEnd=sdkEndTurn.supports(source,cards);
   const joinNativeEnd=forecastAll&&nativeEnd&&!gifts.length&&!inherited
    &&!usesUnspentGold(source,draft)&&!gemTransfer.sourceIds.has(source.cardId);
   const anotherEndEffect=forecastAll&&!joinNativeEnd&&(gifts.length||inherited||nativeEnd
    ||sourceIds.has(base)||/在你的回合结束时/.test(text));
   const marks=observedTriggerSourceId==null?spellMarks:spellMarks.filter(mark=>mark.cardId===effectCardId);
   const changes=anotherEndEffect||observedTriggerSourceId!=null&&marks.length!==1?null
    :heldSpells().endTurnChanges(source,marks,id=>cards.getCard(id,false));
   if(changes){
    const projectAttachment=(host,stats,cardId)=>{
     const result=projectEndStats(host,stats);
     if(result.status!=='modeled')return result;
     return {...result,events:result.events.map(event=>({...event,trigger:'dragonstorm-end-turn',effectCardId:cardId}))};
    };
    const result=joinNativeEnd
     ?withNativeEndTurn(source,changes.map((change,i)=>({change,cardId:marks[i].cardId})),
      (host,{change,cardId})=>projectAttachment(host,[change],cardId))
     :projectAttachment(source,changes,marks.length===1?marks[0].cardId:effectCardId);
    if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
    if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
    if(!joinNativeEnd)events.push(...result.events);
    continue;
   }
   if(anotherEndEffect)unpriced.add('dragonstorm-order-between-own-and-attached-callback-unobserved:'+source.id);
   else {unknown.push('dragonstorm-current-attachment-unobserved:'+source.id);return finish();}
  }
  if(draft.mode==='solo'&&draft.clientBuild===260747&&seasonEndEconomy.isCapMission(source)){
   const result=seasonEndEconomy.projectCapMission(draft,source,economy.projectGoldCap);
   if(result.event)events.push(result.event);
   if(result.status==='unobserved')unpriced.add('end-turn-gold-cap-mission-progress-unobserved:'+source.id);
   continue;
  }
  if(usesUnspentGold(source,draft)){
   const fixed=_modDataCardCatalog.records[source.cardId],rule=unspentGoldRules[source.cardId];
   if(c?.id!==source.cardId||c.dbfId!==fixed.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
    ||text!==plain(fixed.printed.templateText)||[source.cardText,source.tags.CARDTEXT].some(value=>value!=null&&plain(value)!==text)){
    unknown.push('unspent-gold-end-turn-rule-unverified:'+source.cardId);return finish();
   }
   if(!integer(draft.gold)){unknown.push('unspent-gold-end-turn-balance-unobserved');return finish();}
   if(draft.gold===0)continue;
   if(rule.capacity){
    events.push({kind:'gold-cap-increase',sourceEntityId:source.id,sourceCardId:source.cardId,
     ...economy.projectGoldCap(draft,draft,rule.capacity),phase:'end-turn',lifetime:'permanent',actualGainConfirmed:false});
    continue;
   }
   const result=sdkEndTurn.project(draft,source,{cards,projectedOrder,random,forecastBudget,
    primaryStats:{mode:'add',targetZone:'BOARD',targetId:source.id,attack:rule.attack,health:rule.health}});
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
   if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
   events.push(...result.events);for(const reason of result.unpriced||[])unpriced.add(reason);
   continue;
  }
  if(gemTransfer.sourceIds.has(source.cardId)){
   const result=gemTransfer.project(draft,source,{cards,projectedOrder,random});
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
   if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
   events.push(...result.events);for(const reason of result.unpriced||[])unpriced.add(reason);
   continue;
  }
  if(sdkEndTurn.supports(source,cards)){
   const following=sources[sourceIndex+1]?.entity,
    coalesceNetherStats=draft.clientBuild===260747&&repeats===1&&source.cardId==='BG24_003'
     &&following?.cardId===source.cardId&&following.id!==source.id&&endTurnGifts(following).length===0;
   const result=sdkEndTurn.project(draft,source,{cards,projectedOrder,random,primaryEndOnly:true,coalesceNetherStats});
   if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,sourceCardId:source.cardId,
    ...(result.probabilityKnown===false?{probabilityKnown:false}:{})};
   if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
   events.push(...result.events);for(const reason of result.unpriced||[])unpriced.add(reason);
   if(result.beetleBounds?.unknownFields.length&&result.events.some(e=>e.summoned))unpriced.add('beetle-spawn-absolute-stats-unobserved; guaranteed-floor-only');
   continue;
  }
  const periodic=periodicHandRule(source);
  if(periodic){
   if(repeat>0)continue;
   const remaining=periodicHandCountdown(source,periodic,draft.playerId);
   if(remaining===null&&observedTriggerSourceId==null)continue;
   if(remaining===null||remaining<=1||observedTriggerSourceId!=null){
    const reason=remaining===null?'periodic-hand-countdown-unobserved':remaining<=1?
     'periodic-hand-random-arrival-unobserved':'periodic-hand-observed-trigger-stage-unbound';
    unknown.push(reason+':'+etId(source));return finish();
   }
   const after=remaining-1;
   const slot=periodic.currentSlot;
   draft.board=draft.board.map(e=>e===source?{...e,[`scriptDataNum${slot}`]:after,
    tags:{...e.tags,[`TAG_SCRIPT_DATA_NUM_${slot}`]:after}}:e);
   events.push({sourceEntityId:etId(source),sourceCardId:source.cardId,trigger:'periodic-hand-countdown',
    counterBefore:remaining,counterAfter:after});continue;
  }
  if(!sourceIds.has(base)){
   if(/在你的回合结束时/.test(text)){unknown.push('other-end-turn-callback:'+source.cardId);return finish();}
   continue;
  }
  if(c?.id!==source.cardId||c.type!=='Minion'||c.set!=='Battlegrounds'){unknown.push('end-turn-rule-unverified');return finish();}
  if(scout.growingScout(source.cardId)){
   const tier=scout.forecastEndTier(source,draft.maxTavernTier,c);
   if(!tier){unpriced.add('scout-end-turn-discover-tier-unobserved:'+source.id);continue;}
   const {before,after,slot}=tier;
   const tag='TAG_SCRIPT_DATA_NUM_'+slot;
   if(after!==before){
    draft.board=draft.board.map(e=>e.id!==source.id?e:{...e,tags:{...e.tags,[tag]:after},[`scriptDataNum${slot}`]:after});
    events.push({sourceEntityId:source.id,sourceCardId:source.cardId,trigger:'end-turn-scout-discover-tier',
     counterBefore:before,counterAfter:after,slot});
   }
  }else if(base==='BG33_820'){
   const bounty=endTurnBounty,binding=bounty.inspect(source,{cards,playerId:draft.playerId});
   if(!binding){unknown.push('end-turn-bounty-source-unbound');return finish();}
   const before=cloneSharingLive(draft),count=Math.min(binding.count,draft.handMax-draft.hand.length);
   for(let i=0;i<count;i++){
    const token=bounty.token(binding,repeat,i,draft.hand.length+1);
    token.id=require('./planning-state').projectedEntityId(draft,token.id);draft.hand.push(token);
   }
   events.push({sourceEntityId:source.id,sourceCardId:source.cardId,trigger:'end-turn-bounty',generatedCards:count,
    requested:binding.count,burned:binding.count-count,resourceFamily:'bounty',scope:'typed-count-not-observed-identity'});
   unpriced.add('end-turn-bounty-primary-and-next-recruit-use-unobserved');
   const r=_reqResourceGrowth().applyResourceGrowth(before,draft,{action:{kind:'endTurnBounty',entityId:source.id,cardId:source.cardId}},{cards,projectedOrder,random});
   if(r.status==='random-branch')return {status:'branch-required',choiceCount:r.choiceCount};
   events.push(...r.events);if(r.reasons.length){unknown.push(...r.reasons);return finish();}
  }else if(base==='BG26_152'){
   const a=source.tags.TAG_SCRIPT_DATA_NUM_1,h=source.tags.TAG_SCRIPT_DATA_NUM_2;
   if(text!=='在你的回合结束时，你的随从每拥有一个磁力效果，使其获得+{0}/+{1}。'||![a,h].every(integer)){
    unknown.push('magnetization-growth-rule-unverified');return finish();
   }
   for(const target of draft.board){
    if(!Array.isArray(target.enchantments)||target.enchantments.some(e=>!cards.getCard(e.cardId,false))){unknown.push('magnetization-ledger-unobserved');return finish();}
    const magnetic=require('./magnetic-effects').magneticDefinition,
     count=target.enchantments.filter(e=>magnetic(cards.getCard(e.cardId,false))).length
     +(target.magneticAttachments||[]).filter(e=>e.projectionOnly&&magnetic(cards.getCard(e.sourceCardId,false))).length;
    if(!count)continue;
    if(![target.tags.ATK+a*count,target.tags.HEALTH+h*count].every(integer)){unknown.push('magnetic-growth-overflow');return finish();}
    draft.board=draft.board.map(e=>e.id!==target.id?e:{...e,tags:{...e.tags,ATK:e.tags.ATK+a*count,HEALTH:e.tags.HEALTH+h*count}});
    events.push({sourceEntityId:source.id,targetId:target.id,attack:a*count,health:h*count,trigger:'end-turn-magnetic-count'});
   }
  }else if(base==='BG32_821'){
   const a=source.tags.TAG_SCRIPT_DATA_NUM_1,h=source.tags.TAG_SCRIPT_DATA_NUM_2;
   if(text!=='在你的回合结束时，你的酒馆法术在本局对战中使随从额外获得+{0}/+{1}。'
    ||![a,h].every(integer)){unknown.push('current-spell-strength-delta-unobserved');return finish();}
   require('./activation-model').projectKnownSpellQuality(draft,{TavernSpellAttackBuff:a,TavernSpellHealthBuff:h},id=>cards.getCard(id,false));
   events.push({sourceEntityId:source.id,targetId:'future-tavern-spells',attack:a,health:h,trigger:'end-turn-spell-strength'});
  }else if(base==='BG36_320'){
   const a=source.tags.TAG_SCRIPT_DATA_NUM_1,h=source.tags.TAG_SCRIPT_DATA_NUM_2,count=source.tags.TAG_SCRIPT_DATA_NUM_3;
   if(text!=='在你的回合结束时，弃掉你最左边的{2}张酒馆法术牌。每弃掉一张，便获得+{0}/+{1}。'
    ||![a,h,count].every(integer)||count>10){unknown.push('end-discard-parameters-unobserved');return finish();}
   const {spells,reason}=selectLeftmostTavernSpells(draft.hand,count,id=>cards.getCard(id,false));
   if(reason){unknown.push('end-'+reason);return finish();}
   let discardedCount=0;
   for(const [discardIndex,target]of spells.entries()){
    if(!draft.hand.some(e=>e.id===target.id))continue;
    const before=cloneSharingLive(draft);draft.hand=draft.hand.filter(e=>e.id!==target.id).map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
    const r=_reqResourceGrowth().applyResourceGrowth(before,draft,{simulationOnly:true,
     action:{kind:'endTurnDiscard',entityId:source.id,cardId:source.cardId,target:target.id},handEntity:target.id},{cards,projectedOrder,random,forecastBudget});
    if(r.status==='random-branch')return {status:'branch-required',choiceCount:r.choiceCount};
    resourceGrowthPhases.push({phase:'end-turn-discard',sourceEntityId:source.id,sourceCardId:source.cardId,
     triggerIteration:repeat,requestedCount:count,selectedVictims:spells.map(e=>({entityId:e.id,cardId:e.cardId})),
     discardIndex,resourceGrowthExpected:r.expected??null});
    discardedCount++;events.push(...r.events);
    if(r.reasons.length){unknown.push(...r.reasons);return finish();}
   }
   for(let discardedIndex=0;discardedIndex<discardedCount;discardedIndex++){
    const current=draft.board.find(e=>e.id===source.id),result=sdkEndTurn.project(draft,current,
     {cards,projectedOrder,random,primaryStats:{mode:'add',targetZone:'BOARD',targetId:source.id,attack:a,health:h}});
    if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
    if(result.status!=='modeled'){unknown.push(result.reason);return finish();}
    events.push(...result.events.map(event=>({...event,
     ...(event.targetId===source.id?{trigger:'end-turn-discard'}:{})})));
    for(const reason of result.unpriced||[])unpriced.add(reason);
   }
  }else if(base==='BG36_114'){
   const current=require('./current-fleshling-source');
   if(current.applicable(source,cards)){
    const binding=current.inspect(source,{cards,board:draft.board,playerId:draft.playerId,projectedOrder});
    if(!binding){unknown.push('current-fleshling-source-unobserved');return finish();}
    draft.board=draft.board.map(e=>e.id!==binding.targetId?e:current.projectObservedAttachment(
     {...e,tags:{...e.tags,ATK:e.tags.ATK+binding.attack,HEALTH:e.tags.HEALTH+binding.health}},binding,cards,draft));
    events.push({sourceEntityId:source.id,targetId:binding.targetId,attack:binding.attack,health:binding.health,trigger:'end-turn-leftmost'});continue;
   }
   const a=source.tags.TAG_SCRIPT_DATA_NUM_1,h=source.tags.TAG_SCRIPT_DATA_NUM_2,target=draft.board.find(e=>e.id===sorted[0].id);
   if(text!=='在你的回合结束时，使你最左边的随从获得+{0}/+{1}。（在本局对战中你每弃掉一张牌都会提升！）'
    ||![a,h,target?.tags?.ATK,target?.tags?.HEALTH].every(integer)){unknown.push('end-buff-parameters-unobserved');return finish();}
   draft.board=draft.board.map(e=>e.id!==target.id?e:{...e,tags:{...e.tags,ATK:e.tags.ATK+a,HEALTH:e.tags.HEALTH+h}});
   events.push({sourceEntityId:source.id,targetId:target.id,attack:a,health:h,trigger:'end-turn-leftmost'});
  }
 }
 return finish();
}
// SDK pickRandom is uniform over array entries. Replay a detached cycle for
// each choice; never merge the bodies or expose one draw as a known state.
function forecastEndTurnDistribution(snapshot,{maxBranches=null,maxSamples=Infinity,cycleProjector=forecastEndTurnCycle,triggerScope='end-turn',...options}={}){
 maxBranches??=(snapshot.questRewardEntities||[]).some(e=>questStats.supports(e)||require('./end-turn-shop-consume').supports(e))?96
  :snapshot.board.some(e=>e.cardId==='BG32_173_G'||inheritedMagnetic.candidate(e)&&sdkEndTurn.supports(e,options.cards))?96
  :snapshot.board.some(e=>e.cardId==='BG32_332_G')?36:(snapshot.trinkets||[]).some(randomTrinket.candidate)?32:12;
 const pending=[{choices:[],probability:1}],outcomes=[];let admissible=false;
 while(pending.length){
  checkForecastBudget(options.forecastBudget,'end-turn.distribution-branch');
  const branch=pending.shift(),cycle=cycleProjector(snapshot,{...options,randomChoices:branch.choices});
  if(cycle.status==='branch-required'){
   if(cycle.probabilityKnown===false)admissible=true;
   if(pending.length+outcomes.length+cycle.choiceCount>maxBranches){
    if(cycleProjector===forecastEndTurnCycle&&!admissible){
     const sampleOptions={...options,count:Math.min(maxBranches,maxSamples)};
     if(cycle.sourceCardId==='BG34_Giant_594'||cycle.sourceCardId==='BG34_Giant_594_G')
      return sampleEndTurn(snapshot,sampleOptions,'bounded-stratified-tier-pool-estimate','current-tier-pool-sampled-not-exact');
     if(snapshot.board.some(require('./end-turn-shop-consume').supports))
      return sampleEndTurn(snapshot,sampleOptions,'bounded-stratified-meal-estimate','meal-permutations-sampled-not-exact');
    }
    return {status:'observation-boundary',unknown:[triggerScope+'-branch-budget'],outcomes:[]};
   }
   for(let index=0;index<cycle.choiceCount;index++)pending.push({choices:[...branch.choices,index],probability:branch.probability/cycle.choiceCount});
  }else if(cycle.status==='modeled')outcomes.push({...branch,cycle});
  else return {status:'observation-boundary',unknown:cycle.unknown,outcomes:[],
   ...(cycle.resourceGrowthPhases?.length?{resourceGrowthPhases:cycle.resourceGrowthPhases,
    resourceGrowthScope:'partial-source-observation-metadata; no-complete-outcome-or-probability'}:{})};
 }
 // Equal complete semantic states need only one continuation. Order traces
 // remain unobserved; equivalence does not invent their probabilities.
 const unique=admissible?new Map():null;
 if(unique)for(const row of outcomes){const key=_reqStateSemantics().hashSearchState(row.cycle.nextState),prior=unique.get(key);
  if(prior)prior.cycle.unpriced=[...new Set([...(prior.cycle.unpriced||[]),...(row.cycle.unpriced||[])])];else unique.set(key,row);
 }
 return admissible?{status:'admissible',outcomes:[...unique.values()].map(({probability,...row})=>row),probabilitiesKnown:false,
  representedOutcomes:outcomes.length,completeEquivalentState:unique.size===1,
  scope:'complete admissible '+triggerScope+' states; selection probabilities unobserved',actualGainConfirmed:false,
  unknown:[triggerScope+'-selection-probabilities-unobserved']}:
  {status:'enumerated',outcomes,scope:'fixed-sdk-uniform-pickRandom-distribution',actualGainConfirmed:false};
}
// A bounded sample prices known uniform draws without claiming actual arrivals.
function sampleEndTurn(snapshot,{count,...options},scope,uncertainty){
 const outcomes=[];
 for(let seed=0;seed<count;seed++){
  checkForecastBudget(options.forecastBudget,'end-turn.sample');
  let drawSeed=Math.imul(seed+1,0x9e3779b9)>>>0;
  const choices=[],cycle=forecastEndTurnCycle(snapshot,{...options,randomPicker:(size,depth)=>{
   // Stratify the first draw and vary later draws so the same card can recur.
   drawSeed=(Math.imul(drawSeed,1664525)+1013904223)>>>0;
   const fraction=depth===0?(seed+.5)/count:drawSeed/0x100000000;
   const index=Math.floor(fraction*size);choices.push(index);return index;
  }});
  if(cycle.status!=='modeled')return {status:'observation-boundary',unknown:cycle.probabilityKnown===false
   ?['end-turn-selection-probabilities-unobserved']:cycle.unknown||['end-turn-sample-unclosed'],outcomes:[]};
  outcomes.push({probability:1/count,choices,cycle});
 }
 return {status:'sampled',outcomes,scope,sampleCount:count,unknown:[uncertainty],actualGainConfirmed:false};
}
const endTurnBounty = (() => {
// Typed forecast resources, never future card identities or executable inputs.
const current=require('../data/current-visible-state'),activity=require('../data/current-activity');
const IDS=new Set(['BG33_820','BG33_820_G']);
function inspect(source,{cards,playerId}){
 const gold=source?.cardId==='BG33_820_G',c=cards?.getCard?.(source?.cardId,false),t=source?.tags||{},
  text='<b>嘲讽</b>。在你的回合结束时，随机获取'+(gold?'2张':'一张')+'<b>悬赏令</b>。';
 if(!IDS.has(source?.cardId)||c?.id!==source.cardId||c.dbfId!==(gold?122176:122175)||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.text!==text||!c.mechanics?.includes('END_OF_TURN_TRIGGER')||!Number.isSafeInteger(source.id)||source.id<=0
  ||!current.visible(source)||t.CONTROLLER!==playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||t.CARDTEXT!=null&&t.CARDTEXT!==text
  ||[1,2,3,4,5,6].some(n=>t['TAG_SCRIPT_DATA_NUM_'+n]!=null||(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)!==null)
  ||!require('./bounty-supply').familyBound(id=>cards.getCard(id,false)))return null;
 return {sourceEntityId:source.id,sourceCardId:source.cardId,owner:playerId,count:gold?2:1};
}
function token(binding,repeat,index,position){
 return {id:`end-bounty:${binding.sourceEntityId}:${repeat}:${index}`,cardId:null,resourceFamily:'bounty',
  generated:true,projectionOnly:true,sourceEntityId:binding.sourceEntityId,sourceCardId:binding.sourceCardId,
  tags:{CONTROLLER:binding.owner,ZONE:'HAND',CARDTYPE:'BATTLEGROUND_SPELL',BACON_BOUNTY:1,ZONE_POSITION:position}};
}
return { IDS, inspect, token };
})();
module.exports={forecastEndTurnCycle,forecastEndTurnDistribution,endTurnInputs,endTurnRepeatInfo,supportsEndTurnSource,usesUnspentGold,additiveDiscardInputs,rebaseAdditiveDiscardCycle,independentShopConsumeInputs,rebaseIndependentShopConsume,gemTransfer,randomTrinket,gildingSupply,endTurnBounty};
