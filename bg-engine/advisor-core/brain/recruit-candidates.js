'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqScoutSaleEffect = () => require('./scout-sale-effect');
const _reqDataEffects = () => require('../data/effects');
const _reqUpgradeRefund = () => require('./upgrade-refund');
const _reqTavernSpellPrimary = () => require('./tavern-spell-primary');
const _reqMinionAcquisitionNative = () => require('./minion-acquisition-native');
const _reqDataCurrentActivity = () => require('../data/current-activity');
const _reqDataBloodGemFamily = () => require('../data/blood-gem-family');
const _reqTripleReward = () => require('./triple-reward');
const _reqAberrationPayout = () => require('./aberration-payout');
const _reqGemQualityBattlecry = () => require('./gem-quality-battlecry');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqSharkSale = () => require('./shark-sale');
const _reqGemSaleResource = () => require('./gem-sale-resource');
const _reqSpellQualitySale = () => require('./spell-quality-sale');
const _reqHeroChoiceOpener = () => require('./hero-choice-opener');
const _reqHeroResourcePlan = () => require('./hero-resource-plan');
const _reqTribalBattlecry = () => require('./tribal-battlecry');
const _reqGoldenHammer = () => require('./golden-hammer');
const _reqDeferredGoldPrimary = () => require('./deferred-gold-primary');
const _reqBeastChoice = () => require('./beast-choice');
const _reqActivationModel = () => require('./activation-model');
const _reqAutomaticGemBattlecry = () => require('./automatic-gem-battlecry');
const _reqRefreshQuote = () => require('./refresh-quote');
const _reqPlanningState = () => require('./planning-state');
const _reqSpellSpecialists = () => require('./spell-specialists');
const _reqShudderwockReplay = () => require('./shudderwock-replay');
const _reqHeroPowerOpportunity = () => require('./hero-power-opportunity');
const _reqHeroCurrentStats = () => require('./hero-current-stats');
const _reqHeroDamageDiscount = () => require('./hero-damage-discount');
const _reqActivationRandomResource = () => require('./activation-random-resource');
const _reqTargets = () => require('./targets');
const _reqSpendChest = () => require('./spend-chest');
const _reqBattlecryResource = () => require('./battlecry-resource');
const _reqTaughtSpellBattlecry = () => require('./taught-spell-battlecry');
const _reqEconomyInvestment = () => require('./economy-investment');
const _reqHandKnownSpells = () => require('./hand-known-spells');
const _reqMagneticMerge = () => require('./magnetic-merge');
const _reqHeroRandomExchange = () => require('./hero-random-exchange');
const _reqCapacityCycle = () => require('./capacity-cycle');
const _reqGuideSpellGrowth = () => require('./guide-spell-growth');
const _reqSpellForecastState = () => require('./spell-forecast-state');
const _reqHealthPurchase = () => require('./health-purchase');
const _reqNobundoSpellCopy = () => require('./nobundo-spell-copy');
const _reqHeldActivation = () => require('./held-activation');

const {chooseTarget,noMinionTarget}=_reqTargets();
const {activationProfile,activationRuntime}=require('../data/activated-effects');
const {isHandPlayLocked}=require('../data/current-visible-state');
const {stepsFor,applyNextPurchase}=_reqActivationModel();
const {shouldPreserveInHand,tavernSpellValueBonus}=require('../data/card-behaviors');
const {copyEligibility,potentialCopies,copyAcquisition,goldenPlayReward}=require('./copy-eligibility');
const routeTactics=require('./route-tactics');

// Placement used to be "append to the right" for every minion. Order decides
// who attacks first and where a deathrattle summon lands, so at least keep
// taunts grouped at the front (they eat the enemy's first swings) and let
// deathrattle bodies sit to the right of the pack.
function choosePlayPosition(entity, ctx, brain, deployedForm = null) {
  const board = Array.isArray(ctx.board) ? ctx.board : [];
  // The final form affects insertion; the physical play still owns its ID and triggers.
  const held=deployedForm||(ctx.hand||[]).find(e=>e.id===entity.id&&e.cardId===entity.cardId)||entity;
  const isTaunt = u => u?.tags?.TAUNT === 1 || u?.tags?.TAUNT === true;
  // Compare real insertion positions when an observed left-neighbor gift
  // can benefit. This is a forecast only; the subsequent action receipt and
  // normal board-order optimizer still use the actual state.
  if([held,...board].some(e=>e?.enchantments?.some(a=>a.cardId==='BG36_MidGameEffect_000t9e2'))){
    // Pick the combat position for this gift. The committed board receives
    // its end-turn and economic forecast once in the normal turn evaluation.
    const evaluate=require('./board-value').evaluateCurrentCombat,projected={...held,
      tags:{...held.tags,ZONE:'PLAY',CONTROLLER:ctx.playerId}},
      context={...ctx,cards:brain.cards,hand:(ctx.hand||[]).filter(e=>e.id!==entity.id)};
    let best=null,recognized=false;
    for(let position=0;position<=board.length;position++){
      const rows=[...board.slice(0,position),projected,...board.slice(position)]
        .map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
      const result=evaluate(rows,context),score=result?.tempo;
      if(result?.combatLeftGiftDetail?.length)recognized=true;
      if(Number.isFinite(score)&&(!best||score>best.score))best={position,score};
    }
    if(best&&recognized)return best.position;
  }
  const fallback=isTaunt(held) ? board.findLastIndex(isTaunt)+1 : board.length;
  return require('./board-order').bestAdjacentInsertion(held,board,fallback,ctx,brain.cards);
}
const {assessSpellPurchase}=require('./spell-purchase');

// 三连的分数随阶段上升。
// 环都拿全（completed）之后，三连是唯一还能大幅提升盘面的动作：
// 金色 = 效果翻倍，还附赠一张高本发现。1.4 是"有更好选择时的普通权重"，
// 2.4 才是"这是当前最优动作"的量级。
function tripleWorth(brain,ctx){
  try{
    const st=brain.stageCached?brain.stageCached(ctx):null;
    if(st&&st.stage==='completed')return 2.4;
  }catch(_){}
  const tier=Number(ctx?.tier)||1;
  if(tier>=5)return 2.3;
  if(tier===4)return 2.1;
  if(tier===3)return 1.7;
  return 1.4;
}
const {effectProfile}=_reqDataEffects();
const {forecastSpellWithBoardTriggers}=require('./effect-transition');
const {describeSpellGrowth}=require('./growth-macros');
const {heroTriggerOpportunity}=require('./hero-trigger-opportunity');
const {minionChoiceSupported}=require('../data/choice-capability');
const {IDS:copyIds,binding:copyBinding,applyFriendlyCopy,forecastFriendlyCopy}=require('./minion-copy');
const ballerSale=require('./baller-sale-effect');
const {demonDiscoveryPreview,isDiscoverySource}=require('./demon-play-growth');
const {forecastTribalBattlecry,applyTribalBattlecry}=_reqTribalBattlecry();

// DIRECTOR-D11: immutable commitment/stage anchor for the state-potential Φ.
// Every candidate carries a read-only Φ evaluator; the planner composes the
// ACTUAL parent/child states from applyCandidateTransition, so play, consume,
// summon and transform are all covered by the same potential (no guessing from
// ids, no {cardId}-only synthetic entity).
function captureRouteAnchor(brain,ctx,legal){
  if(brain?.experiment?.archetypeStrategy===false)return null;
  return brain&&typeof brain.routePotential==='function'?{
    routeCommitment: brain.routeCommitment?JSON.parse(JSON.stringify(brain.routeCommitment)):null,
    stageKey: brain._stageKey, stageSinceRound: brain._stageSinceRound,
    sellableIds:require('./deployment-opportunity').timedSaleIds(ctx,legal,kind=>brain.actionDuration?.(kind)??1200),
  }:null;
}

function forecastPlayable(entity,node,ctx,brain,raw=null,tribalForecast=null,automaticGemForecast=null){
 const projected={...ctx,board:node.board,hand:node.hand,shop:node.shop,gold:node.gold};
  const card=brain.card(entity.cardId),profile=effectProfile(entity.cardId,brain.cards);
  if(!minionChoiceSupported(entity.cardId,entity.tags,card))return false;
  if(_reqUpgradeRefund().isDiscountBattlecry(entity,brain.cards))return true;
  // A projected, unprofiled Battlecry cannot justify a prior irreversible
  // sale: its target and side effects are still unknown until fresh options.
  if(isDiscoverySource(entity.cardId,ctx.clientBuild,ctx.mode)&&!demonDiscoveryPreview(entity,ctx,brain))return false;
  if(!profile&&!demonDiscoveryPreview(entity,ctx,brain)
    &&node.steps?.some(step=>step.kind==='sell')
    &&!require('./triple-discovery-receipt').battlecryDiscoveryBinding(node,
      {kind:'play',entityId:entity.id,cardId:entity.cardId},id=>brain.card(id),brain.cards)
    &&(tribalForecast??forecastTribalBattlecry(node,entity,id=>brain.card(id),{cards:brain.cards})).status!=='known'
    &&(automaticGemForecast??_reqAutomaticGemBattlecry().forecast(node,entity,brain.cards)).status!=='known'
    &&require('./undead-player-bonus').forecastBattlecry(node,entity,brain.cards).status!=='known'
    &&!_reqSpendChest().inspectBattlecry(node,node.hand.find(e=>e.id===entity.id),id=>brain.card(id))
    &&!_reqGemQualityBattlecry().inspect(node,node.hand?.find(e=>e.id===entity.id&&e.cardId===entity.cardId),id=>brain.card(id))
    &&_reqDeferredGoldPrimary().source(node,{kind:'play',entityId:entity.id,cardId:entity.cardId},id=>brain.card(id)).status!=='bound'
    &&!_reqBattlecryResource().forecastPlay(node,entity.id,id=>brain.card(id))
    &&!_reqTaughtSpellBattlecry().binding(node,entity.id,id=>brain.card(id))
    &&!(['BG31_330','BG31_330_G'].includes(entity.cardId)&&(()=>{const f=_modDataCardCatalog.records[entity.cardId];
      return card?.dbfId===f?.identity.dbfId&&card.text===f.printed.templateText&&[entity.tags?.CARDTEXT,entity.cardText].every(t=>t==null||t===card.text);})())
    &&require('./random-refresh-shop').trigger(entity,id=>brain.card(id))?.trigger!=='battlecry'
    &&!_reqHeroResourcePlan().magneticBattlecryOption(node.hand?.find(e=>e.id===entity.id&&e.cardId===entity.cardId),{...ctx,...node},brain.cards)
    &&(entity.tags?.BATTLECRY||card?.mechanics?.includes('BATTLECRY')))return false;
 // A future buy or capacity change must be followed by a fresh target list.
 // Do not pretend a destructive Battlecry merely adds its own body while
 // leaving the sacrificed minion on the board.
 if(profile?.steps?.includes('destroy-target'))return false;
 const available=new Set([...node.board,...node.hand,...node.shop].map(e=>e.id));
 const hasTargets=raw?.targets?.length>0;
 // An untargeted Battlecry can still be played as a board minion. Its unknown
 // result ends this forecast branch, but blocking the play entirely makes a
 // first-turn buy look like a pure three-gold loss and strands an empty board.
 // Keep unknown targeted effects blocked until their target policy is modeled.
 if(!raw && !profile && (card?.otherTags||[]).some(t=>/TARGET/.test(t)))return false;
 const targets=raw ? (raw.targets||[]).filter(t=>t.error==='NONE'&&available.has(t.entityId)).map(t=>t.entityId)
   : profile ? [...node.board,...node.hand,...node.shop].filter(e=>e.id!==entity.id).map(e=>e.id) : [];
 if(hasTargets&&!targets.length)return false;
 return chooseTarget({cardId:entity.cardId,sourceEntity:entity,targets,ctx:projected,brain}).supported;
}

// Triple rewards (incl. anomaly variants) and Quick Browse (two free rolls).
const NEVER_DISCARD=/^TB_BaconShop_Triples|_Anomaly_\d+t$|^BG28_827/;

function rankDiscardTargets(action,ctx,brain,runtime=null,purchaseValueScope=null){
 const profile=activationProfile(action.cardId);
 if(!profile)return [];
 const amount=runtime?.amount??profile.amount;
 const evaluations=purchaseValueScope?.discardContext===ctx?purchaseValueScope.discardEvaluations:null;
 const keepValue=evaluations?purchaseValueScope.keepValue:null;
 const gemRewards=new Map(),gemReward=count=>{
  if(!gemRewards.has(count)){
   const context={...ctx,cards:brain.cards,brain},binding=require('./hand-gem-strength').inspect(context,id=>brain.card(id));
   const base=binding.status==='known'?require('./board-value').evaluateBoardValue(ctx.board,{...context,projectEndTurn:false}):null;
   const use=base?require('./activation-gem-payout').primaryUseValue(context,count,binding.strength,base,{gem:true}):0;
   // Quantity is an admission hint only; terminal valuation owns the actual
   // current-quality use value, including observed repeat sources.
   gemRewards.set(count,Math.max(.15*count,use));
  }
  return gemRewards.get(count);
 };
 const tactic=routeTactics.forBrain(brain,ctx);
 const adjCache=new WeakMap();
 const discardAdj=entity=>{
  if(!tactic||!entity)return {protected:false,delta:0};
  if(!adjCache.has(entity))adjCache.set(entity,routeTactics.discardRetentionAdjustment(entity,ctx,tactic,id=>brain.card(id)));
  return adjCache.get(entity);
 };
 const protectedOpportunity=(entity,context)=>copyEligibility(entity,brain.cards).golden===true
  ||entity.tags.CARDTYPE==='MINION'&&potentialCopies([...context.board,...context.hand],entity.cardId,brain.cards).length>=2
  ||(brain.compositions||[]).some(c=>c.phase==='committed'&&(c.ownedCore||[])
   .some(x=>x===entity.cardId||x.cardId===entity.cardId||x.cardIds?.includes(entity.cardId)))
  ||discardAdj(entity).protected;
 const retentionCost=(value,protectedAsset)=>protectedAsset?value*.6:Math.min(.7,value*.6);
 const standaloneCtx=ctx.wanderingSpellGroups?.length?{...ctx,wanderingSpellGroups:[]}:ctx;
 const heldSeasonValue=(entity,context)=>{
  const model=_reqSpellRuntimeContext().season15HeldSpells();
  if(!model.supported(entity.cardId))return 0;
  const action={kind:'play',entityId:entity.id,cardId:entity.cardId,target:null,targets:[]};
  return model.buildCandidates({brain,ctx:context,entity,action,durationMs:0})[0]?.utility??0;
 };
 return ctx.hand.filter(e=>(action.targets||[]).includes(e.id)).flatMap(e=>{
  // A hand-combat role has a retention cost, not absolute discard immunity.
  // The existing card value and terminal hand-combat model price its loss.
  const investment=brain.experiment?.sevenPillars===true
    ?_reqEconomyInvestment().corruptedCoinInvestment({entity:e,ctx,cardFor:id=>brain.card(id)}):null;
  // Keep earned/unknown resources protected. An ordinary held spell with a
  // bound definition can enter the retention comparison when its cast has
  // a complete forecast or a bound set of possible tribal recipients.
  if(NEVER_DISCARD.test(e.cardId))return [];
  if(e.tags.CARDTYPE==='MINION'&&copyEligibility(e,brain.cards).golden===null
    &&potentialCopies([...ctx.board,...ctx.hand],e.cardId,brain.cards).length>=2)return [];
  let evaluation=evaluations?.get(e);
  if(!evaluation){evaluation={};evaluations?.set(e,evaluation);}
  const selfCast=require('./resource-growth').discardSelfCastPrimary(e,id=>brain.card(id));
  const seasonalValue=e.tags.CARDTYPE==='SPELL'?heldSeasonValue(e,standaloneCtx):0;
  if(e.tags.CARDTYPE==='SPELL'&&!selfCast&&!_reqDataBloodGemFamily().isGem(e.cardId)&&!investment){
   if(evaluation.knownCastSupported==null){
    const known=_reqHandKnownSpells().definitionBound(e,brain);
    evaluation.knownCastSupported=false;
    if(known?.kind==='known-spell-supply'){
     evaluation.knownCastSupported=!!require('./activation-spell-payout').inspectHand(standaloneCtx,e.id,id=>brain.card(id),brain.cards);
    }else if(known||_reqTavernSpellPrimary().IDS.has(e.cardId)||require('./tribal-primary-spells').configs[e.cardId]){
     const profile=_reqDataEffects().effectProfile(e.cardId,brain.cards),
      targets=noMinionTarget(profile)?[]:
       [...ctx.board,...ctx.shop].filter(t=>t.tags.CARDTYPE==='MINION').map(t=>t.id),
      selected=chooseTarget({cardId:e.cardId,sourceEntity:e,targets,ctx,brain,keepValue}),
      cast=selected.supported&&require('./spell-purchase').previewOwnedCast(e,
       standaloneCtx,brain,selected.profile||profile,selected.target);
     evaluation.knownCastSupported=!!cast?.nextState&&(cast.status==='deterministic'
      ||cast.tribalRecipients?.status==='bound'||cast.fourRecipients?.count>0);
    }
   }
   if(!evaluation.knownCastSupported&&seasonalValue<=0)return [];
  }
  const isMinion=e.tags.CARDTYPE==='MINION';
  const spellValue=isMinion?0:(evaluation.assessment??=assessSpellPurchase(e,standaloneCtx,brain,0,{keepValue}));
  const boardSpellValue=isMinion?0:tavernSpellValueBonus(e.cardId,ctx,id=>brain.races(id));
  const retention=isMinion?Math.max(0,brain.cardValue(e,ctx))
   :Math.max(0,spellValue.value||0,boardSpellValue);
  const protectedAsset=protectedOpportunity(e,ctx);
  const retainedCost=Math.max(0,Math.max(retentionCost(retention,protectedAsset),seasonalValue)
   +_reqTripleReward().earnedGoldenReward(e,ctx,brain.cards).optionValue+discardAdj(e).delta);
  // Paired/golden/core identities carry their uncapped retention below.
  // The terminal ledger also owns any earned golden reward; compare the
  // complete conversion instead of requiring an immediate board stat gain.
  // Admit known conversions to the whole-turn comparison. Retention and the
  // actual discard effects are priced there, without a duplicate primary run.
  // A zero-price purchase hint is not the value of retaining this held card.
  // On a full board, price its loss and the discard payout in the same line.
    // Compare the full resource payout with retained-card loss, not immediate board gain alone.
  const slotsAfterDiscard=Math.max(0,(ctx.handMax??10)-ctx.hand.length+1);
  const reward=profile.kind==='generate-tavern-spell'?0.65*Math.min(amount,slotsAfterDiscard)
    :profile.kind==='generate-aberration'?0.8*Math.min(amount,slotsAfterDiscard)
    :profile.kind==='discard-for-blood-gems'?gemReward(Math.min(amount,slotsAfterDiscard))
    :profile.kind==='discard-for-deity'?0
    :amount*(0.25+0.1*ctx.hand.filter(c=>c.tags.CARDTYPE!=='MINION').length);
  // The planner's hand delta includes composition commitment, but not the
  // full future card value. Charge a bounded opportunity cost so the lowest
  // value legal hand card is discarded first.
  // The cap option belongs to the terminal ledger. Casting for two coins is
  // its own alternative branch; retain only the extra known cast-synergy loss.
  const terminalPrimary=profile.kind==='generate-tavern-spell',qualityPrimary=profile.kind==='grow-tavern-spells',
   primaryPrior=terminalPrimary||qualityPrimary?0:reward;
  const utility=investment?primaryPrior-Math.max(0,retention-.3)
    :primaryPrior-retainedCost;
  const payoff=profile.kind==='generate-tavern-spell'?'法术资源'
   :profile.kind==='generate-aberration'?'畸变怪资源'
   :profile.kind==='discard-for-blood-gems'?'鲜血宝石':profile.kind==='discard-for-deity'?'神明成长':'法术成长';
  return [{target:e.id,utility,cardId:e.cardId,discardSelfCast:!!selfCast,
   ...(terminalPrimary?{discardResourcePrimary:profile.kind}:{}),
   ...(profile.kind==='discard-for-blood-gems'?{terminalResourceRewardValue:reward}:{}),
   ...(!investment?{discardRetentionValue:retainedCost,discardRetentionForState:node=>{
    const held=node.hand?.find(h=>h.id===e.id&&h.cardId===e.cardId);
    if(!held)return null;
    const current={...ctx,...node},cleanCurrent=current.wanderingSpellGroups?.length?{...current,wanderingSpellGroups:[]}:current,
     value=isMinion?brain.cardValue(held,current):Math.max(0,
      assessSpellPurchase(held,cleanCurrent,brain,0).value||0,tavernSpellValueBonus(held.cardId,cleanCurrent,id=>brain.races(id)));
    return Number.isFinite(value)?Math.max(0,Math.max(retentionCost(Math.max(0,value),protectedOpportunity(held,current)),
     held.tags.CARDTYPE==='SPELL'?heldSeasonValue(held,cleanCurrent):0)
      +_reqTripleReward().earnedGoldenReward(held,current,brain.cards).optionValue+discardAdj(held).delta):null;
   }}:{}),
   ...(investment?{investment,terminal:true,modelBoundary:'discard-gold-cap-and-trigger-effects-require-observation'}:{}),
   reason:investment?`弃掉腐蚀的铸币：比较未来上限投资与现在2金；实际效果到账后重算`:`弃掉可替代手牌，兑现${payoff}`}];
 }).sort((a,b)=>b.utility-a.utility||a.target-b.target);
}

function buildRecruitCandidates({brain,ctx,state,legal,fallback,previousCombat,forecastBudget=null,boardKeepRows=null,purchaseValueScope=null,skipBlockedPurchases=false}){
 const bannerCache=new Map();
 const observedEntities=new Map([...ctx.board||[],...ctx.hand||[],...ctx.shop||[],...ctx.heroPowers||[],...ctx.trinkets||[]]
  .filter(e=>e?.tags).map(e=>[e.id??e.entityId,e]));
 const get=id=>{
  if(!observedEntities.has(id)){
   const raw=state.entities.get(id);
   observedEntities.set(id,state.currentEntity?.(raw)??raw);
  }
  return observedEntities.get(id);
 };
 const out=[],generationDiagnostics=[],legalByKind=Map.groupBy(legal,a=>a.kind),by=k=>legalByKind.get(k)??[];
 const purchasesByEntity=Map.groupBy(by('buy'),a=>a.entityId);
 const options=state.parser?.options?.list??[],optionsByEntity=Map.groupBy(options,o=>o.entityId);
 const valuationScope=purchaseValueScope??brain.purchaseValueScope?.(ctx,boardKeepRows);
 let currentKeepRows=boardKeepRows;
 const keepRows=()=>currentKeepRows??=(valuationScope?.boardKeepRows??(typeof brain.boardKeepRows==='function'?brain.boardKeepRows(ctx)
  :ctx.board.map(entity=>({entity,keep:brain.boardKeepValue(entity,ctx)}))));
 const keepAtRoot=entity=>keepRows().find(row=>row.entity===entity)?.keep;
 // All root target comparisons share the board removals already valued for
 // this decision. Projected nodes still compute their own changed board.
 const chooseTarget=args=>_reqTargets().chooseTarget({...args,
  ...(args.ctx===ctx?{keepValue:keepAtRoot}:{})});
 const purchaseComparison=valuationScope??{get boardKeepRows(){return keepRows();}};
 const discardComparison={discardContext:ctx,discardEvaluations:new WeakMap(),keepValue:keepAtRoot};
 const currentWeakest=()=>ctx.board.length>=7?keepRows().slice().sort((a,b)=>a.keep-b.keep)[0]?.entity:null;
 const routeAnchor=captureRouteAnchor(brain,ctx,legal);
 const duration=kind=>brain.actionDuration?brain.actionDuration(kind):1200;
 const tribalPurchaseRawForecasts=new WeakMap(),tribalPurchaseForecasts=new WeakMap();
 const tribalPurchaseRaw=entity=>{
  if(brain.experiment?.engineLifecycle!==true&&!_reqTribalBattlecry().nativeIds.has(entity.cardId)||!ctx.shop.some(e=>e.id===entity.id&&e.cardId===entity.cardId))return null;
  if(tribalPurchaseRawForecasts.has(entity))return tribalPurchaseRawForecasts.get(entity);
  const acquired={...entity,tags:{...entity.tags,ZONE:'HAND',CONTROLLER:ctx.playerId}};
  const probe={...ctx,hand:[...ctx.hand,acquired]};
  const result=_reqAutomaticGemBattlecry().IDS.has(entity.cardId)
   ?_reqAutomaticGemBattlecry().forecast(probe,acquired,brain.cards)
   :forecastTribalBattlecry(probe,acquired,id=>brain.card(id),{cards:brain.cards});
  tribalPurchaseRawForecasts.set(entity,result);return result;
 };
 const tribalPurchaseProbe=entity=>{
  if(tribalPurchaseForecasts.has(entity))return tribalPurchaseForecasts.get(entity);
  const result=tribalPurchaseRaw(entity);
  const current=result?.status==='known'&&(result.recipients.length||result.deityGrowth
   ||result.globalGrowth&&Object.values(result.globalGrowth.delta).some(n=>n>0))?result:null;
  tribalPurchaseForecasts.set(entity,current);return current;
 };
 const spellDiscountModel=_reqHeroDamageDiscount(),cardForDiscount=id=>brain.card(id);
 const activeTactic=routeTactics.forBrain(brain,ctx);
 const withRoutePriority=(cand,sourceEntity)=>{
  if(!activeTactic||!cand?.action||cand.action.kind!=='play')return cand;
  const held=sourceEntity||get(cand.handEntity??cand.action.entityId);
  if(!held)return cand;
  const ct=held.tags?.CARDTYPE;
  if(ct==='MINION'){
   const dp=routeTactics.deployOrderPriority(held,ctx,activeTactic);
   return dp?{...cand,routeDeployPriority:dp}:cand;
  }
  if(ct==='SPELL'||ct==='BATTLEGROUND_SPELL'){
   const cp=routeTactics.castOrderPriority(held,ctx,activeTactic,cardForDiscount);
   return cp?{...cand,routeCastPriority:cp}:cand;
  }
  return cand;
 };
 const positionHashCache=new WeakMap();
 const add=(action,extra,initialTribalForecast=null,output=out)=>{
  const source=get(action.entityId);
  if((_reqTavernSpellPrimary().IDS.has(source?.cardId)||_reqDataBloodGemFamily().isGem(source?.cardId))
    &&!['SPELL','BATTLEGROUND_SPELL'].includes(source.tags?.CARDTYPE))return;
  const entity=extra?.addBoard;
  const reward=action.kind==='play'&&entity?.tags?.CARDTYPE==='MINION'
    ?goldenPlayReward(entity,ctx,brain.cards):'none';
  const nativeTribal=_reqTribalBattlecry().nativeIds.has(entity?.cardId),
    rewardBoundary=reward!=='none'&&(!nativeTribal||_reqTripleReward().earnedGoldenReward(entity,ctx,brain.cards).handSlots>0);
  const discountPlay=action.kind==='play'&&action.target==null&&!rewardBoundary&&spellDiscountModel.doomsayerCards.has(entity?.cardId);
  const tribalOptions={targetId:action.target,cards:brain.cards},targetedNative=_reqTribalBattlecry().targetNativeIds.has(entity?.cardId),
    alleycat=!!_reqTribalBattlecry().alleycatTokens[entity?.cardId],
    tribalCache=new WeakMap(),tribalAt=node=>{
      if(!tribalCache.has(node)){
        const sourcePosition=alleycat?(extra.positionForState?.(node)??action.position??choosePlayPosition(entity,node,brain)):null;
        tribalCache.set(node,forecastTribalBattlecry(node,entity,id=>brain.card(id),{...tribalOptions,sourcePosition}));
      }
      return tribalCache.get(node);
    };
  if(initialTribalForecast)tribalCache.set(ctx,initialTribalForecast);
  const tribal=!extra.nativeTribalPrimary&&(brain.experiment?.engineLifecycle===true||_reqTribalBattlecry().nativeIds.has(entity?.cardId))&&entity&&action.kind==='play'&&(action.target==null||targetedNative)
    &&!_reqAutomaticGemBattlecry().IDS.has(entity.cardId)
    &&(reward==='none'||nativeTribal)&&!extra.modelBoundary&&(tribalAt(ctx).status==='known'
      ||tribalPurchaseProbe(entity));
  const relevantHeld=entity&&(ctx.hand||[]).find(e=>e.id===entity.id&&e.cardId===entity.cardId),
   positional=action.kind==='play'&&entity&&[...(ctx.board||[]),relevantHeld]
    .some(e=>e?.enchantments?.some(a=>a.cardId==='BG36_MidGameEffect_000t9e2'));
  // Operating-slot and replacement-seed searches can reach the exact same
  // successor. Reuse only a completed positional comparison within this
  // generated candidate; never carry it across observed decisions. Hash the
  // entire successor, rather than IDs or mutable board references, so changed
  // stats, attachments, order, resources or effect flags cannot reuse it.
  const positions=new Map();
  const positionForState=node=>{
    let key;
    try{key=require('./state-semantics').hashSearchState(node,{sharedLiveCache:positionHashCache});}catch{ /* Non-search callers may carry opaque cyclic handles. */ }
    if(key&&positions.has(key))return positions.get(key);
    const copiedForm=action.copiedFormExpected?forecastFriendlyCopy(
      (node.hand||[]).find(e=>e.id===entity.id&&e.cardId===entity.cardId),
      (node.board||[]).find(e=>e.id===action.target)):null;
    const position=choosePlayPosition(entity,{...ctx,...node},brain,copiedForm);
    if(key&&Number.isInteger(position)){
      positions.set(key,position);if(positions.size>16)positions.delete(positions.keys().next().value);
    }
    return position;
  };
  const base=_reqTargets().bindElementalTargetCandidate({action,cost:0,durationMs:duration(action.kind),...extra,
    ...(discountPlay?{terminal:false,
      terminalForState:node=>!spellDiscountModel.battlecryDiscount(node,action,cardForDiscount)}:{}),
    ...(positional?{positionForState}:{})},ctx,brain);
  if(!base)return;
  if(action.kind==='activate'&&action.activation?.kind==='grow-tavern-spells'){
   const bound=_reqActivationModel().bindSpellQualityCandidate(base,ctx,id=>brain.card(id));
   if(bound)output.push(bound);
   else generationDiagnostics.push({action,reason:'CURRENT_DISCARD_SPELL_QUALITY_UNOBSERVED',scope:'current-state'});
   return;
  }
  const quality=!extra.modelBoundary&&_reqGemQualityBattlecry().bindCandidate(base,ctx,brain);
  const bounty=!extra.modelBoundary&&require('./bounty-supply').bindCandidate(base,ctx,brain);
  const discovery=require('./triple-discovery-receipt').bindBattlecryCandidate(base,ctx,brain);
  const autoGemModel=_reqAutomaticGemBattlecry();
  const automaticGems=!extra.modelBoundary&&autoGemModel.bindCandidate(base,ctx,brain,
   {prospectiveForecast:autoGemModel.IDS.has(entity?.cardId)?tribalPurchaseRaw(entity):null});
  const automaticGemBoundary=!extra.modelBoundary&&!automaticGems&&action.kind==='play'&&action.target==null
   &&autoGemModel.IDS.has(entity?.cardId)&&(ctx.hand||[]).some(e=>e.id===entity.id&&e.cardId===entity.cardId)
   ?(autoGemModel.forecast(ctx,entity,brain.cards).reason||'automatic-gem-battlecry-requires-observation'):null;
  const undead=!extra.modelBoundary&&require('./undead-player-bonus').bindBattlecry(base,ctx,brain);
  const chest=!extra.modelBoundary&&_reqSpendChest().bindBattlecry(base,ctx,brain);
  output.push(withRoutePriority(require('./wandering-spell-link').decorateDeployment({...base,...(quality||{}),...(bounty||{}),...(discovery||{}),...(automaticGems||{}),...(undead||{}),...(chest||{}),
    ...(automaticGemBoundary?{terminal:true,modelBoundary:automaticGemBoundary}:{}),
    ...(tribal?{terminal:!!tribalAt(ctx).randomHandOutcomes,
      terminalForState:node=>!!tribalAt(node).randomHandOutcomes||!!base.terminalForState?.(node),
      validate:node=>{const forecast=tribalAt(node);return forecast.status==='known'&&(!extra.validate||extra.validate(node,{tribalForecast:forecast}));},
      apply:(draft,node)=>extra.apply?.(draft,node,{tribalForecast:tribalAt(node)}),
      actionForState:node=>{const base=extra.actionForState?extra.actionForState(node):action;
        if(!base)return null;const expected=tribalAt(node);
        return expected.status==='known'?{...base,growthRouteIds:[...(base.growthRouteIds||[]),'observed-tribal-battlecry-growth'],
          tribalBattlecryExpected:{...expected,sourceCardId:entity.cardId}}:null;},
      growthRouteIds:[...(extra.growthRouteIds||[]),'observed-tribal-battlecry-growth']}:{}),
    ...(rewardBoundary?{terminal:true,modelBoundary:'golden-play-reward-requires-observation'}:{})},ctx,id=>brain.card(id)), entity));
 };
 const addUpgradeDiscountPlay=(entity,action,{forecastOnly=false}={})=>{
  add({...action,cardId:entity.cardId,target:null,position:choosePlayPosition(entity,ctx,brain),
    ...(forecastOnly?{forecastOnly:true}:{}),reason:'部署甲板杂兵，按已知战吼次数减升本费用，再比较后续操作'},
   {handEntity:entity.id,addBoard:entity,cost:0,utility:0,terminal:false,
    positionForState:node=>choosePlayPosition(entity,{...ctx,...node},brain),
    validate:node=>node.hand.some(e=>e.id===entity.id&&e.cardId===entity.cardId)});
 };
 const addNativeWorldPlay=(entity,action,{forecastOnly=false}={})=>{
  if(action.targets?.length&&action.target==null){
   let added=false;for(const target of action.targets)added=addNativeWorldPlay(entity,{...action,target,targets:undefined},{forecastOnly})||added;
   return added;
  }
  const tribal=_reqTribalBattlecry(),bound=node=>tribal.bindNativePlay(node,node.hand.find(row=>row.id===entity.id),id=>brain.card(id),{cards:brain.cards,targetId:action.target??null});
  const initial=bound(ctx);if(!initial)return false;
  const position=node=>choosePlayPosition(entity,node,brain),
   input={...action,cardId:entity.cardId,position:position(ctx),tribalBattlecryExpected:initial,
    ...(action.target!=null?{targetZone:ctx.shop.some(e=>e.id===action.target)?'SHOP':'PLAY'}:{}),reason:'部署后比较当前受益者和完整触发结果'};
  add(input,{handEntity:entity.id,addBoard:entity,cost:0,terminal:false,nativeTribalPrimary:true,
   ...(forecastOnly?{forecastOnly:true}:{}),positionForState:position,
   validate:node=>!!bound(node),actionForState:node=>{const expected=bound(node);return expected?{...input,position:position(node),tribalBattlecryExpected:expected}:null;}});
  return true;
 };
 const addTargetedNativePlays=(entity,action,{forecastOnly=false}={})=>{
  if(_reqTribalBattlecry().nativeWorldPlay(entity.cardId,ctx))
   return addNativeWorldPlay(entity,action,{forecastOnly});
  let added=0;
  for(const targetId of action.targets||[]){
   const options={targetId,cards:brain.cards};
   const forecast=forecastTribalBattlecry(ctx,entity,id=>brain.card(id),options);
   if(forecast.status!=='known')continue;
   add({...action,cardId:entity.cardId,target:targetId,position:choosePlayPosition(entity,ctx,brain),
    reason:'比较当前定向战吼与腾场后的实际留场收益'},
    {handEntity:entity.id,addBoard:entity,cost:0,terminal:false,...(forecastOnly?{forecastOnly:true}:{}),
     apply:(draft,node,bound)=>applyTribalBattlecry(draft,node,entity,id=>brain.card(id),{...options,forecast:bound?.tribalForecast})},forecast);
   added++;
  }
  return added;
 };
 const addFreeRefreshBattlecryPlay=(entity,action,{forecastOnly=false}={})=>{
  const model=_reqRefreshQuote();
  if(!model.isFreeRefreshBattlecry(entity,brain.cards))return false;
  const base={...action,cardId:entity.cardId,target:null},bind=node=>{
   const result=model.inspectBattlecryGrant({...ctx,...node},base,brain.cards);
   return result.status==='known'?{...base,position:choosePlayPosition(entity,{...ctx,...node},brain),
    freeRefreshExpected:result.expected,reason:'部署后获得免费刷新；次数与新报价到账后继续经营'}:null;
  },initial=bind(ctx);
  if(!initial&&!forecastOnly){generationDiagnostics.push({action:base,
   reason:model.inspectBattlecryGrant(ctx,base,brain.cards).reason,scope:'current-state'});return true;}
  add(initial||base,{handEntity:entity.id,addBoard:entity,cost:0,utility:0,durationMs:duration('play'),
   terminal:false,
   ...(forecastOnly?{forecastOnly:true}:{}),actionForState:bind,validate:node=>!!bind(node)});
  return true;
 };
 const handPlay=new Set(by('play').filter(a=>!a.magneticOnly).map(a=>a.entityId));
 const compileCurrentCopy=(entity,action,targetId,at=ctx,{deployedTarget=null}={})=>{
  const current=node=>{
   const source=node.hand.find(e=>e.id===entity.id&&e.cardId===entity.cardId&&e.tags.ZONE==='HAND'
     &&e.tags.CONTROLLER===ctx.playerId),
    target=deployedTarget?_reqPlanningState().deployedEntity(node,deployedTarget,ctx.playerId)
     :node.board.find(e=>e.id===targetId),expected=source&&copyBinding(source,target);
   return expected?{source,target,expected}:null;
  },bind=node=>{const selected=current(node);return selected?{...action,cardId:entity.cardId,target:targetId,
   copiedFormExpected:selected.expected,position:choosePlayPosition(selected.source,{...ctx,...node},brain,
     forecastFriendlyCopy(selected.source,selected.target)),reason:'比较当前合法复制目标及完整场面；复制到账后重新规划'}:null;},initial=bind(at);
  return initial?{action:initial,handEntity:entity.id,addBoard:entity,cost:0,utility:0,terminal:false,durationMs:duration('play'),
   actionForState:bind,validate:node=>!!current(node),
   apply:(draft,node)=>{const selected=current(node);return !!selected&&applyFriendlyCopy(draft,selected.source,targetId,brain.cards);}}:null;
 };
 const addCurrentCopies=(entity,action,selected)=>{
  for(const row of selected.audit.candidates){
   const candidate=compileCurrentCopy(entity,action,row.entityId);if(!candidate)continue;
   const {action:bound,...extra}=candidate;add(bound,extra);
  }
 };
 const addNoTargetBody=(entity,action)=>{
  const model=require('./minion-copy'),profile=effectProfile(entity.cardId,brain.cards);
  if(entity.tags.CARDTYPE!=='MINION'||!model.NO_TARGET_IDS.has(entity.cardId)
   ||!Array.isArray(action.targets)||action.targets.length!==0||(action.subOptions||[]).length
   ||profile?.executionReady===false)return false;
  const input={...action,cardId:entity.cardId,target:null},
   initialExpected=model.noTargetBinding(ctx,input,brain.cards);
  if(!initialExpected)return false;
  const bind=node=>{
   const expected=node===ctx?initialExpected:model.noTargetBinding(node,{...input,noTargetCopyExpected:initialExpected},brain.cards);
   if(!expected)return null;
   const source=node.hand.find(h=>h.id===entity.id&&h.cardId===entity.cardId);
   return {...input,noTargetCopyExpected:expected,position:choosePlayPosition(source,{...ctx,...node},brain),
    reason:'部署当前没有合法战吼目标的随从；只比较本体及实际入场触发'};
  },initial=bind(ctx);
  if(!initial)return false;
  add(initial,{handEntity:entity.id,addBoard:entity,cost:0,utility:0,terminal:false,
   actionForState:bind,validate:node=>!!bind(node)});
  return true;
 };
 const addDeploymentCopies=()=>{
  const shared=_reqPlanningState(),targets=shared.observedDeployments(ctx,out),
   sources=[...ctx.hand,...ctx.shop.filter(e=>out.some(c=>c.action.kind==='buy'&&c.action.entityId===e.id
    &&!c.terminal&&c.addHand?.id===e.id&&c.addHand.cardId===e.cardId))].filter(e=>copyIds.has(e.cardId)
    &&effectProfile(e.cardId,brain.cards)?.executionReady);
  for(const entity of sources)for(const target of targets.values()){
   if(target.id===entity.id)continue;
   const action={kind:'play',entityId:entity.id,cardId:entity.cardId,target:target.id,targets:[target.id],
    forecastOnly:true,futureCopy:true,reason:'先部署已观察到的目标，再比较复制其实际形态；真实出牌等待新选项'},
    candidate=shared.afterDeploymentCandidate({ctx,target,action,cost:0,durationMs:duration('play'),handEntity:entity.id,
     build:node=>{
      const current=compileCurrentCopy(entity,action,target.id,node,{deployedTarget:target});if(!current)return null;
      const {action:bound,...extra}=current,compiled=[];
      add(bound,extra,null,compiled);return compiled[0]??null;
     }});
   out.push({...candidate,addBoard:entity});
  }
 };
 out.push(...require('./shark-sale').setupMoves({ctx,legal,cards:brain.cards,durationMs:duration('move')}));
 const quilboar=require('./quilboar-cycle'),maw=require('./undead-sacrifice-models').mawCaster,graverobber=require('./graverobber');
 const clunkerJunker=_reqSpellRuntimeContext().season15ClunkerJunker();
 out.push(...quilboar.buildQuilboarCandidates({brain,ctx,state,legal,durationMs:duration('play'),forecastBudget}));
 out.push(..._reqDeferredGoldPrimary().buildParentCandidates({brain,ctx,state,legal,durationMs:duration('play')}));
 out.push(..._reqMagneticMerge().buildMagneticCandidates({brain,ctx,state,legal,durationMs:duration('play')}));
 for(const action of by('play')){
  if(action.magneticOnly)continue;
  const e=get(action.entityId);if(!e)continue;
  const zerus=require('./season15/timewarped-zerus');
  if(zerus.playBinding(ctx,e,cardForDiscount)){
   const bind=node=>{
    const source=node.hand.find(unit=>unit.id===e.id&&unit.cardId===e.cardId);
    const expected=zerus.playBinding(node,source,cardForDiscount);
    return expected?{...action,cardId:source.cardId,position:choosePlayPosition(source,{...ctx,...node},brain),
      zerusPlayExpected:expected,reason:'部署时空扭曲泽鲁斯，按实际变形选项和保留身材重算'}:null;
   };
   add(bind(ctx),{handEntity:e.id,addBoard:e,cost:0,utility:0,terminal:true,
    modelBoundary:'timewarped-zerus-choice-unobserved',actionForState:bind,validate:node=>!!bind(node)});
   continue;
  }
  if(maw.IDS.has(e.cardId)&&(action.targets||[]).length){
   out.push(...maw.candidates({brain,ctx,action,entity:e,durationMs:duration('play')}));continue;
  }
  if(clunkerJunker.supported(ctx,e.cardId)&&(action.targets||[]).length){
   out.push(...clunkerJunker.candidates({brain,ctx,action,entity:e,durationMs:duration('play')}));continue;
  }
  if(graverobber.IDS.has(e.cardId)&&(action.targets||[]).length){
   out.push(...graverobber.candidates({brain,ctx,action,entity:e,durationMs:duration('play')}));continue;
  }
  if(_reqUpgradeRefund().isDiscountBattlecry(e,brain.cards)){
   addUpgradeDiscountPlay(e,action);continue;
  }
  if(e.cardId==='BG28_612'){
   out.push(..._reqHeroRandomExchange().buildCandidates({brain,ctx,action,entity:e,durationMs:duration('play')}));continue;
  }
  if(e.cardId==='BG27_Reward_504t'){
   out.push(...require('./minion-evolution').buildCandidates({brain,ctx,action,entity:e,durationMs:duration('play')}));continue;
  }
  if(_reqDeferredGoldPrimary().PARENTS[e.cardId])continue;
  if(_reqBeastChoice().IDS.has(e.cardId)){
   for(const candidate of _reqBeastChoice().buildCandidates({brain,ctx,state,action,entity:e,durationMs:duration('play')})){
    const {action:branch,...extra}=candidate;add(branch,extra);
   }
   continue;
  }
  if(e.cardId==='BG28_886'){
   out.push(..._reqSpellSpecialists().staffOfEnrichment.buildCandidates({brain,ctx,entity:e,action,durationMs:duration('play')}));continue;
  }
  if(e.cardId==='BG35_912'){
    out.push(...require('./eonar-native').buildCandidates({brain,ctx,action,entity:e,durationMs:duration('play'),forecastBudget}));continue;
  }
  if(_reqMinionAcquisitionNative().configs[e.cardId]){
   out.push(..._reqMinionAcquisitionNative().buildCandidates({brain,ctx,action,entity:e,durationMs:duration('play')}));continue;
  }
  if(_reqGoldenHammer().GOLDEN_BATTLECRIES.has(e.cardId)){
   out.push(..._reqGoldenHammer().battlecryCandidates({action,entity:e,ctx,brain,durationMs:duration('play')}));continue;
  }
  const drake=require('./season15/reverberdrake');
  if(drake.supported(ctx,e.cardId)&&action.targets?.length){
   out.push(..._reqSpellRuntimeContext().season15Reverberdrake().buildCandidates({brain,ctx,action,entity:e,durationMs:duration('play')}));continue;
  }
  if(e.cardId===_reqGoldenHammer().TIMEWARP_GILDING){
   const golden=_reqGoldenHammer();
   const selected=golden.chooseGoldenHammerTarget({targets:action.targets??[],ctx,brain,sourceCardId:e.cardId});
   if(selected.supported)out.push(...(golden.spellCandidates({action:{...action,spellSource:'tavern'},entity:e,selected,ctx,brain,
    durationMs:duration('play')})??[]));
   continue;
  }
  const heldSeasonSpell=_reqSpellRuntimeContext().season15HeldSpells();
  if(((ctx.game?.clientBuild??ctx.clientBuild)===260747||(ctx.game?.clientBuild??ctx.clientBuild)===258741) && ctx.mode==='solo' && heldSeasonSpell.supported(e.cardId)){
   out.push(...heldSeasonSpell.buildCandidates({brain,ctx,action,entity:e,durationMs:duration('play')}).map(c=>withRoutePriority(c,e)));continue;
  }
  const strictPrimary=_reqTavernSpellPrimary().IDS.has(e.cardId)||_reqDataBloodGemFamily().isGem(e.cardId);
  if(strictPrimary&&!['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE))continue;
  if(activeTactic&&e.tags.CARDTYPE!=='MINION'&&fallback?.entityId!==e.id
    &&routeTactics.shouldPreserveSpellForEndTurnDiscard(e,ctx,activeTactic,cardForDiscount))continue;
  // 手中"已建模效果"的四张牌（拼命发掘/圣光在售/三连奖励/夺心护目镜）：
  // 目标选择、效果预测、状态推进全部走共享模块，不另建 pipeline，也不靠 fallback。
  {
   const knownHand=_reqHandKnownSpells().buildHandKnownSpellCandidates(
     {action,entity:e,ctx,brain,durationMs:duration('play'),forecastBudget});
   if(knownHand.length){out.push(...knownHand.map(c=>withRoutePriority(c,e)));continue;}
   // 模型明确拒绝（定义未绑定 / 槽位缺失 / 容量顺序未知 / 无收益）时，这四张牌
   // 不再落到通用估值或 legacy fallback：否则"未绑定也能出手"等于没门禁。
   if(_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[e.cardId])continue;
  }
  if(e.cardId==='BG31_880'){
   out.push(...require('./alliance-banner').buildAllianceBannerCandidates({action,entity:e,ctx,brain,durationMs:duration('play'),bannerCache}));
   continue;
  }
  if(quilboar.isQuilboarChoice(e.cardId))continue;
  if(isDiscoverySource(e.cardId,ctx.clientBuild,ctx.mode)&&!demonDiscoveryPreview(e,ctx,brain))continue;
  // A held payoff is an alternative, not a ban on playing the card. The
  // shared SDK board/hand valuation prices the body lost from hand together
  // with the deployed body and recruit callbacks (for example held Bream).
  if(e.tags.CARDTYPE==='MINION'&&!minionChoiceSupported(e.cardId,e.tags,brain.card(e.cardId)))continue;
  if(['BG23_357','BG23_357_G'].includes(e.cardId)){
   if(addNoTargetBody(e,action))continue;
   out.push(..._reqCapacityCycle().consumeCandidates({entity:e,action,ctx,brain,durationMs:duration('play'),forecastBudget}));continue;
  }
  if(e.cardId!=='BG28_698'&&(strictPrimary||brain.experiment?.growthRoutes!==false)&&e.tags.CARDTYPE!=='MINION'){
   const guide=_reqGuideSpellGrowth().buildGuideSpellCandidates({brain,ctx,action,entity:e,durationMs:duration('play'),diagnostics:generationDiagnostics,forecastBudget});
   if(guide.length){out.push(...guide.map(c=>withRoutePriority(c,e)));continue;}
   if(strictPrimary){
    const effects=_reqDataEffects(),profile=effects.withObservedBuffAmounts(effects.effectProfile(e.cardId,brain.cards),e),
      primaryModel=_reqTavernSpellPrimary(),primary=e.cardId==='BG32_815'
       ?(action.targets||[]).map(targetId=>primaryModel.inspectPrimarySpell(ctx,profile?.effect,e,id=>brain.card(id),{targetId})).find(result=>result.status==='bound')
       :primaryModel.inspectPrimarySpell(ctx,profile?.effect,e,id=>brain.card(id));
    // An unknown secondary gift does not invalidate a known current primary.
    // Keep its legal terminal input, but never invent a closed cast forecast.
    // Missing/contradictory primary slots still stop this card alone.
    if(primary?.status!=='bound'||!['stats','stats-all-friendly','stats-leftmost-friendly','stats-and-toggle-keyword'].includes(profile?.effect?.kind))continue;
   }
  }
  if(addFreeRefreshBattlecryPlay(e,action))continue;
  if(_reqTribalBattlecry().nativeWorldPlay(e.cardId,ctx)){
   addNativeWorldPlay(e,action);continue;
  }
  if(_reqTribalBattlecry().targetNativeIds.has(e.cardId)&&action.targets?.length){
   addTargetedNativePlays(e,action);continue;
  }
  const selected=chooseTarget({cardId:e.cardId,sourceEntity:e,targets:action.targets,ctx,brain});
  if(!selected.supported){
   addNoTargetBody(e,action);
   continue;
  }
  if(selected.profile?.effect?.kind==='copy-friendly-current'){
   addCurrentCopies(e,action,selected);continue;
  }
  const a={...action,cardId:e.cardId,target:selected.target,
    position:choosePlayPosition(e,ctx,brain),reason:'打出可用手牌'};
  if(selected.profile?.effect?.kind==='evolve-preserve-stats'){
   out.push(...require('./stable-evolution').candidates(ctx,brain,e,a,selected.audit.candidates,5000));
   continue;
  }
  if(selected.targetBuffExpected)a.targetBuffExpected=selected.targetBuffExpected;
  if(selected.profile?.targetPolicy==='friendly-blood-gem-consolidate'&&brain.experiment?.gemTransferModel!==false){
   const model=require('./gem-transfer-model');
   const available=r=>r.status==='deterministic'||r.status==='observation-boundary'&&r.knownPrefix===true&&!!r.nextState&&!!r.expected;
   const hydrate=node=>({...node,board:node.board.map(e=>({...e,enchantments:e.enchantments??ctx.bloodGemEnchantments?.get(e.id)})),
    shop:node.shop.map(e=>({...e,enchantments:e.enchantments??ctx.bloodGemEnchantments?.get(e.id)}))});
   const forecasts=new WeakMap();
   const forecastAt=(node,targetId)=>{
    let group=forecasts.get(node);
    if(!group){group={state:hydrate(node),targets:new Map()};forecasts.set(node,group);}
    if(!group.targets.has(targetId))group.targets.set(targetId,model.forecastGemTransfer(group.state,e,targetId,id=>brain.card(id),brain.cards));
    return group.targets.get(targetId);
   };
   const alternatives=(selected.audit?.candidates||[]).flatMap(row=>{
    if(!(action.targets||[]).includes(row.entityId))return [];
    const forecast=forecastAt(ctx,row.entityId);
    return available(forecast)?[{targetId:row.entityId,expected:forecast.expected}]:[];
   });
   for(const {targetId,expected} of alternatives){
   add({...a,target:targetId,gemTransferExpected:expected,reason:expected.primaryOnly
    ?'使用查抄宝石主效果；附加触发到账后重新观测':'使用查抄宝石：先按当前宝石强度增益，再转移两侧已记录的宝石'},
    {handEntity:e.id,cost:0,utility:0,terminal:expected.primaryOnly===true,
     durationForAction:bound=>require('./bounty-repeat').physicalPlayMs(bound.gemTransferExpected?.repeat?.castCount??1,duration('play')),
     ...(expected.primaryOnly?{modelBoundary:'gem-primary-only-callbacks-require-observation'}:{}),
     terminalForState:node=>forecastAt(node,targetId).status!=='deterministic',
     // A preceding modeled buff can change the recipient or donors. Bind
     // each proposed receipt to that projected state, not the root snapshot.
     actionForState:node=>{
      const r=forecastAt(node,targetId);
      return available(r)?{...a,target:targetId,gemTransferExpected:r.expected}:null;
     },
     validate:node=>available(forecastAt(node,targetId)),
     apply:draft=>{
      const r=model.forecastGemTransfer(hydrate(draft),e,targetId,id=>brain.card(id),brain.cards);
      if(!available(r))return false;
      Object.assign(draft,r.nextState);
      if(expected.scope==='shop')draft.flags={...draft.flags,gemShopAcquisition:{entityId:targetId,cardId:expected.participants[0].cardId}};
      // Redistribution affects the terminal board value; only new gems are
      // recorded as permanent growth, so the transfer is never counted twice.
      draft.transitionEvents=(draft.transitionEvents||[]).concat(r.events.filter(event=>['permanent-stats','sdk-keyword-secondary-stats'].includes(event.kind)).map((event,i)=>({
       sourceId:String(event.sourceEntityId??e.id),targetId:String(event.targetId),effectId:event.trigger??`new-blood-gems:${i}`,
       phase:'recruit',lifetime:'permanent',benefit:event.attack+event.health,
       uncertainty:r.expected.primaryOnly?'primary-before-unmodeled-callbacks':'deterministic'})));
     }});
   if(expected.scope==='shop'){
    const recipient=ctx.shop.find(x=>x.id===targetId);
    for(const buy of purchasesByEntity.get(targetId)??[]){
     const price=typeof brain.buyCost==='function'?brain.buyCost(state,buy):ctx.buyCost;
     if(recipient&&Number.isFinite(price)&&price>=0)add({...buy,cardId:recipient.cardId,
     reason:'购买刚接受查抄宝石转移的酒馆随从，到账后重新规划'},
     {cost:price,shopEntity:recipient.id,addHand:recipient,terminal:true,
      modelBoundary:'gem-shop-recipient-arrival-requires-fresh-options',utility:0,
      validate:node=>node.flags?.gemShopAcquisition?.entityId===recipient.id
       &&node.flags.gemShopAcquisition.cardId===recipient.cardId
       &&(node.hand?.length??10)<(node.handMax??ctx.handMax??10),
      apply:draft=>{draft.hand=draft.hand.map(x=>x.id===recipient.id?
       {...x,tags:{...x.tags,ZONE:'HAND',CONTROLLER:ctx.playerId}}:x);
       draft.flags={...draft.flags,gemShopAcquisition:null};}});
    }
   }
   }
   // Retain the old observed single-cast path when the heuristic winner's
   // full redistribution remains unknown; other verified alternatives may
   // still be compared without erasing that boundary.
   if(alternatives.some(row=>row.targetId===selected.target))continue;
  }
  if (selected.originalCopyExpected) {
    const model = require('./mirroring-lens');
    // Each real target is a different hand resource. No projected ID is
    // executable: this branch ends at arrival, including automatic triples.
    for (const row of selected.audit.candidates) {
      const expected = row.expected;
      const action = { ...a, target: row.entityId, originalCopyExpected: expected,
        reason: `使用复映透镜，复制${brain.card(expected.copy.cardId)?.name || expected.copy.cardId}的原始版；到手后重新决策` };
      const copy = model.originalEntity(expected, -10000000 - e.id);
      add(action, { handEntity: e.id, cost: 0, terminal: true, modelBoundary: model.BOUNDARY,
        ...(expected.triple || expected.mixedTriple ? {} : { addHand: copy }),
        utility: expected.triple || expected.mixedTriple ? row.value : 0.18,
        validate: node => model.lensCandidateValid(node, action, brain.cards),
        apply: draft => { draft.flags = { ...draft.flags, originalCopyPending: structuredClone(expected) }; } });
    }
    continue;
  }
  if (selected.bouncerExpected) {
    const assessment = assessSpellPurchase(e, ctx, brain, 0);
    if (!assessment.worth) continue;
    const profile = selected.profile, options = { cards:brain.cards,terrorGrowth: brain.experiment?.terrorGrowth !== false, azeriteShopGrowth: brain.experiment?.azeriteShopGrowth !== false, deityGrowth: brain.experiment?.deityGrowth !== false };
    const forecast = forecastSpellWithBoardTriggers(ctx, profile.effect, selected.target, id => brain.card(id), e, options);
    const closed = brain.experiment?.growthRoutes !== false && forecast.status === 'deterministic';
    const exposureRisk = selected.audit.candidates.find(row => row.entityId === selected.target).exposureRisk;
    add({ ...a, bouncerExpected: selected.bouncerExpected,
      reason: '使用护馆保镖：给予目标嘲讽并使其当前生命值翻倍' },
    { handEntity: e.id, cost: 0, utility: closed ? exposureRisk ? -exposureRisk : 0 : assessment.value, terminal: !closed,
      ...(closed ? {} : { modelBoundary: 'bouncer-cast-trigger-requires-fresh-state' }),
      validate: node => require('./bouncer-prize').bouncerTargetStillValid(node.board, selected.bouncerExpected),
      ...(closed ? { apply: draft => {
        const result = forecastSpellWithBoardTriggers(draft, profile.effect, selected.target,
          id => brain.card(id), e, options);
        if (result.status !== 'deterministic') return false;
        return _reqSpellForecastState().applySpellForecast(draft,result,{sourceEntityId:e.id});
      } } : {}) });
    continue;
  }
  if (selected.goldenExpected) {
    const modeled=_reqGoldenHammer().spellCandidates({action:a,entity:e,selected,ctx,brain,
      durationMs:duration('play')});
    if(modeled){out.push(...modeled);continue;}
    const assessment = assessSpellPurchase(e, ctx, brain, 0);
    if (assessment.worth) add({ ...a, goldenExpected: selected.goldenExpected,
      reason: '使用金锤临时强化友方随从，确认变金后重新决策' },
    { handEntity: e.id, cost: 0, utility: assessment.value, terminal: true,
      modelBoundary: 'temporary-golden-form-requires-fresh-options',
      validate: node => node.board.some(unit => unit.id === selected.target
        && unit.cardId === selected.goldenExpected.targetCardId && Number(unit.tags?.PREMIUM) !== 1) });
    continue;
  }
  // Battlegrounds minions cost nothing to play from hand. COST may still carry
  // the printed/shop price; charging it here makes the planner strand cards.
   if(e.tags.CARDTYPE==='MINION'){
     const destroysTarget=selected.profile?.steps?.includes('destroy-target');
     const victim=destroysTarget
       ? ctx.board.find(unit=>unit.id===selected.target) : null;
     if(destroysTarget&&!victim)continue;
    add(a,{handEntity:e.id,addBoard:e,cost:0,
      ...(victim?{
        validate:node=>node.board.some(unit=>unit.id===victim.id),
       }:{}),
       apply:(draft,node,bound)=>{
         if(victim)draft.board=draft.board.filter(unit=>unit.id!==victim.id);
         applyTribalBattlecry(draft,node,e,id=>brain.card(id),{forecast:bound?.tribalForecast});
         const discovery=demonDiscoveryPreview(e,ctx,brain);
         if(discovery)draft.flags={...draft.flags,demonDiscoveryObservationRequired:discovery};
       },
      terminal:!!e.tags.BATTLECRY||!!selected.target||!!brain.card(e.cardId)?.mechanics?.includes('BATTLECRY')});
   }
  else{
   // A legal play casts a spell already in hand. COST and the effect profile's
   // gold field describe buying it from Bob, not paying for it a second time.
   // Legacy supports no-target coins/triple rewards; keep its verified legal
   // choice available even when purchase valuation has no profile for it.
   const isFallback=fallback?.kind==='play'&&fallback.entityId===e.id;
   // Candidate admission does not value every held terminal spell in advance.
   // The ordinary search prices the one it actually considers, against that
   // node's resources. Known closed effects use their terminal state alone.
    add(a,{handEntity:e.id,cost:selected.profile?.effect?.kind==='schedule-gold'?(e.tags.COST??0):0,
      ...(()=>{
        const profile=selected.profile;
        const noInteractingCaster=!ctx.board.some(unit=>
          ['BG28_707','BG35_883','BG35_883_G'].includes(unit.cardId));
         const growth=(selected.target!=null||e.cardId==='BG28_168'||profile?.effect?.kind==='schedule-gold')&&profile?.effect
           ?describeSpellGrowth({...ctx,cards:brain.cards,board:ctx.board,shop:ctx.shop,hand:ctx.hand,deity:ctx.deity,
             terrorGrowth:brain.experiment?.terrorGrowth!==false,azeriteShopGrowth:brain.experiment?.azeriteShopGrowth!==false,deityGrowth:brain.experiment?.deityGrowth!==false,spell:e,
             targetId:selected.target,effect:profile.effect,
             cardFor:id=>brain.card(id)}):null;
         const predictable=brain.experiment?.growthRoutes!==false&&(selected.target!=null||e.cardId==='BG28_168'||profile?.effect?.kind==='schedule-gold')&&profile?.executionReady!==false
           &&(profile?.effect?.kind==='stats'&&profile.steps?.length===2
             &&!profile.effect.scalesWithTavernEffects&&!profile.effect.scalesWithTavernSpellBuff
             ||profile?.effect?.kind==='schedule-gold'
             ||e.cardId==='BG28_168'&&profile?.effect?.kind==='stats-all-friendly'
             ||e.cardId==='BG35_911'&&profile?.effect?.kind==='tavern-half-stats'
               &&noInteractingCaster)
           &&growth?.status==='deterministic'&&(growth.routes.length>0||e.cardId==='BG28_168'||profile?.effect?.kind==='schedule-gold'
             ||profile?.effect?.kind==='stats'&&profile.effect.duration==='until-next-turn');
         if(predictable)a.growthRouteIds=growth.routes.map(route=>route.routeId);
         if(predictable)a.spellSource=require('./spell-trigger-source').spellTriggerSource(e,id=>brain.card(id));
         if(predictable&&growth.spellGrowthExpected)a.spellGrowthExpected=growth.spellGrowthExpected;
         if(predictable&&growth.shopGrowthExpected)a.shopGrowthExpected=growth.shopGrowthExpected;
         if(predictable&&growth.guideSpellExpected)a.guideSpellExpected=growth.guideSpellExpected;
        return predictable?{
          utility:0,terminal:false,
          apply:(draft,node)=>{
            // The shared forecast binds a paired cast before the physical
            // transition removes its source. The resulting hand and bank
            // are applied once; current spendable gold remains with T.
            const schedule=profile.effect.kind==='schedule-gold',beforeCast=schedule?node:draft,
             source=schedule?node.hand.find(card=>card.id===e.id&&card.cardId===e.cardId):e;
            const result=forecastSpellWithBoardTriggers(beforeCast,profile.effect,
              selected.target,id=>brain.card(id),source,{cards:brain.cards,terrorGrowth:brain.experiment?.terrorGrowth!==false,azeriteShopGrowth:brain.experiment?.azeriteShopGrowth!==false,deityGrowth:brain.experiment?.deityGrowth!==false});
            if(result.status!=='deterministic')return false;
            return _reqSpellForecastState().applySpellForecast(draft,result,{sourceEntityId:e.id});
          },
        }:(()=>{
          const values=new WeakMap(),assessment=node=>{
            if(!values.has(node)){
              const source=node.hand.find(unit=>unit.id===e.id&&unit.cardId===e.cardId);
              values.set(node,source?assessSpellPurchase(source,{...ctx,...node},brain,0):{worth:false,value:0});
            }
            return values.get(node);
          };
          return {utility:0,terminal:true,ownedSpellAssessment:true,
            validate:node=>assessment(node).worth||isFallback,
            utilityForState:node=>Math.max(0.1,assessment(node).value)};
        })();
      })(),
      ...(e.cardId==='BG28_521'?{durationMs:5000}:{})});
  }
 }
 // Capacity-blocked hand minions are forecast steps, never executable before
 // the first legal sale has produced a new options list.
 for(const e of ctx.hand.filter(e=>e.tags.CARDTYPE==='MINION'&&!handPlay.has(e.id))){
  if(isHandPlayLocked(e))continue;
  if(_reqDeferredGoldPrimary().PARENTS[e.cardId])continue;
  if(quilboar.isQuilboarChoice(e.cardId))continue;
  const raw=(optionsByEntity.get(e.id)??[]).find(o=>o.error==='REQ_MINION_CAP');if(!raw)continue;
  if(maw.IDS.has(e.cardId)){
   out.push(...maw.candidates({brain,ctx,entity:e,durationMs:duration('play'),forecastOnly:true,
    action:{kind:'play',entityId:e.id,cardId:e.cardId,targets:ctx.board.map(unit=>unit.id)}}));continue;
  }
  if(graverobber.IDS.has(e.cardId)){
   out.push(...graverobber.candidates({brain,ctx,entity:e,durationMs:duration('play'),forecastOnly:true,
    action:{kind:'play',entityId:e.id,cardId:e.cardId,targets:ctx.board.map(unit=>unit.id)}}));continue;
  }
  if(_reqRefreshQuote().isFreeRefreshBattlecry(e,brain.cards)){
   addFreeRefreshBattlecryPlay(e,{kind:'play',entityId:e.id,cardId:e.cardId},{forecastOnly:true});continue;
  }
  if(_reqUpgradeRefund().isDiscountBattlecry(e,brain.cards)){
   addUpgradeDiscountPlay(e,{kind:'play',entityId:e.id,cardId:e.cardId},{forecastOnly:true});continue;
  }
  if(_reqBeastChoice().IDS.has(e.cardId)){
   for(const candidate of _reqBeastChoice().buildCandidates({brain,ctx,state,
    action:{kind:'play',entityId:e.id,cardId:e.cardId},entity:e,durationMs:duration('play'),forecastOnly:true})){
    const {action:branch,...extra}=candidate;add(branch,extra);
   }
   continue;
  }
  if(_reqGoldenHammer().GOLDEN_BATTLECRIES.has(e.cardId)){
   out.push(..._reqGoldenHammer().battlecryCandidates({entity:e,
    action:{kind:'play',entityId:e.id,cardId:e.cardId,targets:ctx.board.map(e=>e.id)},ctx,brain,durationMs:duration('play')})
    .map(c=>({...c,forecastOnly:true})));continue;
  }
  if(['BG23_357','BG23_357_G'].includes(e.cardId)){
   out.push(..._reqCapacityCycle().consumeCandidates({entity:e,action:{kind:'play',entityId:e.id,cardId:e.cardId},ctx,brain,
    durationMs:duration('play'),forecastOnly:true,forecastBudget}));continue;
  }
  if(_reqTribalBattlecry().targetNativeIds.has(e.cardId)&&addTargetedNativePlays(e,
    {kind:'play',entityId:e.id,cardId:e.cardId,targets:ctx.board.map(e=>e.id)},{forecastOnly:true}))continue;
  if(_reqTribalBattlecry().nativeWorldPlay(e.cardId,ctx)&&addNativeWorldPlay(e,
    {kind:'play',entityId:e.id,cardId:e.cardId},{forecastOnly:true}))continue;
  const profile=effectProfile(e.cardId,brain.cards);
  if(profile?.effect?.kind==='copy-friendly-current'){
    const selected=chooseTarget({cardId:e.cardId,sourceEntity:e,targets:ctx.board.map(unit=>unit.id),ctx,brain});
    if(!selected.supported)continue;
    addCurrentCopies(e,{kind:'play',entityId:e.id,cardId:e.cardId},selected);
    continue;
  }
  add({kind:'play',entityId:e.id,cardId:e.cardId,forecastOnly:true,boardSpacePlayForecast:true,reason:'腾位后打出手牌'},
    {handEntity:e.id,addBoard:e,cost:0,forecastOnly:true,
     validate:(node,bound)=>forecastPlayable(e,node,ctx,brain,raw,bound?.tribalForecast,bound?.automaticGemForecast),
     apply:(draft,node,bound)=>{
      applyTribalBattlecry(draft,node,e,id=>brain.card(id),{forecast:bound?.tribalForecast});
      const discovery=demonDiscoveryPreview(e,ctx,brain);
      if(discovery)draft.flags={...draft.flags,demonDiscoveryObservationRequired:discovery};
     },
     terminal:!!e.tags.BATTLECRY||!!brain.card(e.cardId)?.mechanics?.includes('BATTLECRY')});
 }
 // When gold is short, the game reports REQ_ENOUGH_MANA on the buyer and
 // sometimes omits its target list entirely. Such a buy may be forecast after
 // a legal sale, but it is never executable until fresh options confirm it.
  const buyOptions=options.filter(o=>
   ['TB_BaconShop_DragBuy','TB_BaconShop_DragBuy_Spell'].includes(o.cardId));
  const listedBuyers=new Set(buyOptions.map(o=>o.entityId));
  // Kragg's once-per-game power raises current gold by its live counter. Its
  // printed 2 is only the starting value. Forecast at most ten spendable gold
  // and require a fresh legal power option; a changed card text or missing
  // counter must not create a projected purchase.
  const kraggOption=by('heroPower').find(action=>
    (action.cardId||get(action.entityId)?.cardId)==='TB_BaconShop_HP_076');
  const kraggIncome=_reqHeroResourcePlan().knownHeroIncome({ctx,state,legal,cards:brain.cards,
   minimumRemainingMs:duration('heroPower')+2000,allowUnknownTime:true,allowCapped:true});
  const kraggAmount=kraggIncome?.amount,kraggGain=kraggIncome?.gain??0;
 // A hand/gold resource error may omit buy targets. The live purchase button's
 // tag 2442 identifies its shop entity (Power.log, 2026-09-26). Button order
 // changes when the hand is full, so never infer this binding from position
 // or adjacent entity IDs. This only admits forecast steps: fresh legal
 // options must confirm the real buy after capacity/funding is received.
 const blockedBuyers=new Map();
 {
  const playerId=state.humanPlayer()?.playerId;
  for(const option of buyOptions){
   if(!['REQ_HAND_NOT_FULL','REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(option.error)||(option.targets||[]).length
    ||option.error==='REQ_HAND_NOT_FULL'&&ctx.hand.length<(ctx.handMax??10))continue;
   const buyer=get(option.entityId),targetId=buyer?.tags?.[2442];
   if(!Number.isInteger(targetId)||targetId<=0||buyer.cardId!==option.cardId
     ||buyer.tags.ZONE!=='PLAY'||buyer.tags.CONTROLLER!==playerId)continue;
   const entity=ctx.shop.find(e=>e.id===targetId);
   const expectedType=option.cardId==='TB_BaconShop_DragBuy'?'MINION':'BATTLEGROUND_SPELL';
   if(entity?.tags.CARDTYPE!==expectedType||entity.tags.ZONE!=='PLAY')continue;
   const rows=blockedBuyers.get(targetId)??[];
   rows.push(option);
   blockedBuyers.set(targetId,rows);
  }
 }
  const funding=_reqHeroResourcePlan(),
   ownedSpellIncome=[...funding.currentFundingOptions(out,ctx,legal)].reduce((n,[c,gain])=>n+(c.action.kind==='play'?gain:0),0),
   saleAmounts=new Map(by('sell').flatMap(a=>{const unit=get(a.entityId);return unit?[[unit.id,
    Math.max(0,Number.isFinite(unit.tags.BACON_SELL_VALUE)?unit.tags.BACON_SELL_VALUE:1)]]:[];}));
  // Admission is an upper bound, not an income forecast. A closed operating
  // line may sell more than one body, including a known free deployment.
  // Keep each currently observed source once; never include the offer being
  // financed or put these proceeds into the current spendable balance.
  for(const c of out)if(c.action.kind==='play'&&c.addBoard&&c.cost===0&&!c.terminal&&!c.modelBoundary){
   const unit=ctx.hand.find(e=>e.id===c.addBoard.id&&e.cardId===c.addBoard.cardId);
   if(!unit)continue;
   let amount=Math.max(0,Number.isFinite(unit.tags.BACON_SELL_VALUE)?unit.tags.BACON_SELL_VALUE:1);
   const copy=c.action.copiedFormExpected,target=copy?.schema==='copied-form/v1'
    ?ctx.board.find(e=>e.id===copy.target.id&&e.cardId===copy.target.cardId):null;
   if(target&&c.action.entityId===unit.id&&c.action.cardId===unit.cardId&&c.action.target===target.id
    &&copy.source.id===unit.id&&copy.source.cardId===unit.cardId
    &&copy.source.cardType===unit.tags.CARDTYPE&&copy.source.controller===unit.tags.CONTROLLER&&copy.source.zone===unit.tags.ZONE
    &&copy.target.cardType===target.tags.CARDTYPE&&copy.target.controller===target.tags.CONTROLLER&&copy.target.zone===target.tags.ZONE
    &&Number.isFinite(target.tags.BACON_SELL_VALUE))amount=Math.max(amount,target.tags.BACON_SELL_VALUE);
   saleAmounts.set(unit.id,Math.max(saleAmounts.get(unit.id)??0,amount));
  }
  const ownedCopyTargets=[..._reqPlanningState().observedDeployments(ctx,out).values()]
   .filter(target=>ctx.hand.some(e=>e.id===target.id&&e.cardId===target.cardId)
    &&Number.isFinite(target.tags?.BACON_SELL_VALUE)&&target.tags.BACON_SELL_VALUE>=0);
  for(const source of ctx.hand.filter(e=>copyIds.has(e.cardId))){
   const targets=ownedCopyTargets.filter(e=>e.id!==source.id);if(!targets.length)continue;
   saleAmounts.set(source.id,Math.max(saleAmounts.get(source.id)??0,
    Number.isFinite(source.tags.BACON_SELL_VALUE)?Math.max(0,source.tags.BACON_SELL_VALUE):1,
    ...targets.map(e=>e.tags.BACON_SELL_VALUE)));
  }
  const optionalSaleIncome=[...saleAmounts.values()].reduce((n,amount)=>n+amount,0);
  // Candidate admission must consider the same combined current resources
  // as the planner. No single source has to finance the purchase alone.
  // This is only an upper bound for retaining the observed offer: each
  // actual income/sale, capacity, payment and fresh option still binds later.
  const fundedAfterCurrentResources=cost=>Number.isFinite(cost)&&cost>ctx.gold
   &&ctx.gold+ownedSpellIncome+kraggGain+optionalSaleIncome>=cost;
  const pendingSpellDiscount=ctx.flags?.nativeNextSpellDiscount,spellDiscountSources=new Map();
  for(const source of pendingSpellDiscount?.sources||[])spellDiscountSources.set(source.entityId,0);
  for(const action of by('heroPower')){
   const source=get(action.entityId);
   if(source?.cardId==='BG31_HERO_006p'&&!spellDiscountSources.has(source.id)
    &&_reqHeroResourcePlan().spellDiscountBinding(ctx,source,brain.cards,false))spellDiscountSources.set(source.id,1);
  }
  for(const {action} of out)if(action.kind==='play'){
   if(pendingSpellDiscount?.sources?.some(source=>source.entityId===action.entityId))continue;
   const discount=action.surgingScalesExpected?.coupon??spellDiscountModel.battlecryDiscount(ctx,action,cardForDiscount);
   if(discount)spellDiscountSources.set(action.entityId,Math.max(spellDiscountSources.get(action.entityId)??0,discount.amount));
  }
  // Active replays are built later in the frontier. Keep a blocked shop
  // quote for comparison when an already legal replay can fund it.
  const discountTargets=ctx.board.filter(e=>spellDiscountModel.doomsayerCards.has(e.cardId)).map(e=>e.id);
  if(discountTargets.length){
   const actors=require('./battlecry-replay-actor');
   for(const action of legal){
    if(!actors.matchesAction({...action,cardId:get(action.entityId)?.cardId}))continue;
    for(const target of discountTargets){
     if(!action.targets?.includes(target))continue;
     const discount=spellDiscountModel.inspectReplay(ctx,action.entityId,target,cardForDiscount,brain.cards);
     if(discount)spellDiscountSources.set(action.entityId,Math.max(spellDiscountSources.get(action.entityId)??0,discount.amount));
    }
   }
  }
  const spellDiscountAdmission=(pendingSpellDiscount?.amount??0)+[...spellDiscountSources.values()].reduce((n,amount)=>n+amount,0);
 const priceBuyActions=actions=>actions.map(action=>({action,cost:brain.buyCost(state,action)}))
  .filter(quote=>Number.isFinite(quote.cost));
 let unlistedBuyers;
 const pricedShopBuys=e=>{
  const current=purchasesByEntity.get(e.id)??[];
  if(current.length||skipBlockedPurchases)return priceBuyActions(current);
  const resourceErrors=['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA','REQ_HAND_NOT_FULL'];
  const blocked=buyOptions.filter(o=>(o.error==='NONE'||resourceErrors.includes(o.error))&&(o.targets||[]).some(t=>
   t.entityId===e.id&&(t.error==='NONE'||resourceErrors.includes(t.error))&&(o.error!=='NONE'||t.error!=='NONE')));
  blocked.push(...(blockedBuyers.get(e.id)??[]));
  if(blocked.length)return priceBuyActions(blocked.map(option=>({
   kind:'buy',entityId:e.id,cardId:e.cardId,buyerId:option.entityId,optionIndex:option.index,
   ...(([option.error,...(option.targets||[]).filter(t=>t.entityId===e.id).map(t=>t.error)]
     .some(error=>error==='REQ_ENOUGH_MANA'||error==='REQ_NOT_ENOUGH_MANA'))?{purchaseRequiresGold:true}:{}),
   ...((option.error==='REQ_HAND_NOT_FULL'||option.targets?.some(t=>t.entityId===e.id&&t.error==='REQ_HAND_NOT_FULL'))
    ?{purchaseRequiresHandSpace:true}:{})
  })));
  if(_reqHealthPurchase().currency(e)!=='gold')return [];
  const action={kind:'buy',entityId:e.id,cardId:e.cardId,forecastOnly:true};
  const buyerCardId=e.tags.CARDTYPE==='MINION'?'TB_BaconShop_DragBuy':'TB_BaconShop_DragBuy_Spell';
  const blockedWithoutTarget=buyOptions.some(o=>o.cardId===buyerCardId
   &&['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(o.error)&&!(o.targets||[]).length
   &&!(get(o.entityId)?.tags?.[2442]>0));
  let cost;
  if(blockedWithoutTarget){
   cost=brain.buyCost(state,action);
  }else{
   // A purchase button can be visible even when this revision omits its option for lack of gold.
   // Its price supports a funded continuation; an input address comes from the next Options.
   if(e.tags.ZONE!=='PLAY'||e.tags.CONTROLLER!==(ctx.botPlayerId??state.botPlayer?.()?.playerId))return [];
   unlistedBuyers??=[...state.entities.values()].filter(b=>
    ['TB_BaconShop_DragBuy','TB_BaconShop_DragBuy_Spell'].includes(b.cardId)
    &&!listedBuyers.has(b.id)).map(b=>get(b.id)).filter(b=>
     b.tags?.CARDTYPE==='MOVE_MINION_HOVER_TARGET'&&b.tags.ZONE==='PLAY'&&b.tags.CONTROLLER===ctx.playerId);
   const matches=unlistedBuyers.filter(b=>b.cardId===buyerCardId&&(!(b.tags[2442]>0)||b.tags[2442]===e.id));
   if(!matches.length)return [];
   cost=matches[0].tags.COST;
   if(!Number.isSafeInteger(cost)||cost<0||!matches.every(b=>b.tags.COST===cost))return [];
   if(buyerCardId==='TB_BaconShop_DragBuy_Spell'&&e.tags.COST!==cost)return [];
  }
  const discountedFunding=cost>ctx.gold&&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)
   &&spellDiscountAdmission>0&&cost-spellDiscountAdmission<=ctx.gold+ownedSpellIncome+kraggGain+optionalSaleIncome;
  return fundedAfterCurrentResources(cost)||discountedFunding
   ?[{action:{...action,...(cost>ctx.gold?{purchaseRequiresGold:true}:{})},cost}]:[];
 };
 for(const e of ctx.shop){
  const strictPrimary=_reqTavernSpellPrimary().IDS.has(e.cardId)||_reqDataBloodGemFamily().isGem(e.cardId);
  if(strictPrimary&&(!['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)||e.tags.ZONE!=='PLAY'
    ||!Number.isSafeInteger(e.tags.CONTROLLER)||e.tags.CONTROLLER<=0||e.tags.CONTROLLER===ctx.playerId
    ||ctx.botPlayerId!=null&&e.tags.CONTROLLER!==ctx.botPlayerId))continue;
  const quotes=pricedShopBuys(e);
  if(!quotes.length)continue;
   const trigger=heroTriggerOpportunity('buy',e,ctx,brain,{currentRecruit:true});
   // A weak primary buff may have a valuable, fully visible engine payoff.
   // Admit the affordable buy/cast alternatives before the isolated-card gate;
   // the existing whole-turn evaluator still decides whether to spend on them.
   let guideCasts=[],knownCasts=quilboar.isShopChoiceSpell(e.cardId)
    ?quilboar.buildProspectiveCandidates({brain,ctx,entity:e,durationMs:duration('play')}):[];
   if(e.tags.CARDTYPE!=='MINION'&&(strictPrimary||brain.experiment?.growthRoutes!==false)){
    // This preview establishes the observed spell's model, not permission to
    // buy it now. A held play may release capacity before this acquisition;
    // the shared buy transition checks that node's real hand limit, and the
    // cast binds again to the actually acquired source in its successor.
    const acquired=require('./tavern-spell-purchase').projectOwnedShopCard(e,ctx.playerId);
    const future={...ctx,hand:[...ctx.hand,acquired],shop:ctx.shop.filter(unit=>unit.id!==e.id)};
    const profile=effectProfile(e.cardId,brain.cards),
     targets=['friendly-board','none'].includes(profile?.targetType)?[]:
      [...ctx.board,...(require('./stat-assignment-primary').IDS.has(e.cardId)&&profile?.targetType==='live-board-or-tavern-minion'?ctx.shop:[])]
       .filter(u=>u.tags?.CARDTYPE==='MINION').map(u=>u.id);
    if(profile?.effect?.nativeKeywordPrimary&&profile.effect.keyword==='TAUNT'){
     const preferred=chooseTarget({cardId:e.cardId,sourceEntity:acquired,targets,ctx,brain}).target;
     targets.sort((a,b)=>Number(b===preferred)-Number(a===preferred));
    }
    guideCasts=_reqGuideSpellGrowth().buildGuideSpellCandidates({brain,ctx:future,entity:acquired,
     action:{kind:'play',entityId:e.id,cardId:e.cardId,targets},
     durationMs:duration('play'),forecastBudget});
    const heldSpells=_reqSpellRuntimeContext().season15HeldSpells();
    if (heldSpells.isEndTurnStatSpell(e.cardId))
      knownCasts=heldSpells.buildCandidates({brain,ctx:future,entity:acquired,
       action:{kind:'play',entityId:e.id,cardId:e.cardId,targets:e.cardId==='BG28_814'?targets:[]},durationMs:duration('play')})
       .map(candidate=>({...candidate,forecastOnly:true}));
    else if(require('./season15/battlecruiser-offers').isBattlecruiserUpgrade(e.cardId))
      knownCasts=heldSpells.buildCandidates({brain,ctx:future,entity:acquired,
       action:{kind:'play',entityId:e.id,cardId:e.cardId,targets:[]},durationMs:duration('play')})
       .map(candidate=>({...candidate,forecastOnly:true}));
    else if(e.cardId==='BG35_912')
      knownCasts=require('./eonar-native').buildCandidates({brain,ctx:future,entity:acquired,
       action:{kind:'play',entityId:e.id,cardId:e.cardId,targets:[...future.board,...future.shop].filter(u=>u.tags.CARDTYPE==='MINION').map(u=>u.id)},
       durationMs:duration('play'),forecastBudget,prospective:true});
    else if(_reqMinionAcquisitionNative().configs[e.cardId]){
      const minionAcquisition=_reqMinionAcquisitionNative();
      const targets=minionAcquisition.configs[e.cardId].mode==='generate'
       ?[...future.board,...future.shop].filter(unit=>unit.tags.CARDTYPE==='MINION').map(unit=>unit.id):[];
      knownCasts=minionAcquisition.buildCandidates({brain,ctx:future,entity:acquired,
       action:{kind:'play',entityId:e.id,cardId:e.cardId,targets},durationMs:duration('play')})
       .map(candidate=>({...candidate,forecastOnly:true}));
    }
    else if(e.cardId===_reqSpellSpecialists().staffOfEnrichment.ID)
      knownCasts=_reqSpellSpecialists().staffOfEnrichment.buildCandidates({brain,ctx:future,entity:acquired,
       action:{kind:'play',entityId:e.id,cardId:e.cardId},durationMs:duration('play')}).map(c=>({...c,forecastOnly:true}));
    else if(_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[e.cardId])
      knownCasts=_reqHandKnownSpells().buildHandKnownSpellCandidates({brain,ctx:future,entity:acquired,
        action:{kind:'play',entityId:e.id,cardId:e.cardId,targets:profile?.targetType==='live-board-or-tavern-minion'
        ?[...ctx.board,...ctx.shop].filter(u=>u.tags?.CARDTYPE==='MINION').map(u=>u.id)
         :profile?.targetType==='friendly-demon'?targets
          :['sell-transfer-left-elemental','sell-transfer-random-friendly'].includes(_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[e.cardId]?.kind)
           ?ctx.board.filter(u=>u.tags?.CARDTYPE==='MINION').map(u=>u.id):[]},durationMs:duration('play'),prospective:true,
        ...(profile?.targetType==='friendly-demon'?{forecastBudget}:{})});
   }
   const acquisition=copyAcquisition(e,ctx,brain.cards),triple=acquisition.completes;
   const nextPurchaseGolden=require('./next-purchase-golden');
   const gildedPurchase=!triple?nextPurchaseGolden.matchesPurchase(ctx,e,brain.cards):null;
   const magneticPlays=!triple&&(e.tags.MAGNETIC===1||e.tags.MODULAR===1)
    ?_reqMagneticMerge().buildMagneticCandidates({brain,ctx,state,legal,durationMs:duration('play'),purchasedOffer:e}):[];
   let gildedMagneticPlays=[];
   if(gildedPurchase&&(e.tags.MAGNETIC===1||e.tags.MODULAR===1)){
    const gildedOffer=nextPurchaseGolden.projectOwnedGolden(e,gildedPurchase);
    gildedMagneticPlays=_reqMagneticMerge().buildMagneticCandidates({brain,ctx,state,legal,durationMs:duration('play'),purchasedOffer:gildedOffer});
   }
  const spellTargets=new Set();
  for(const {action,cost} of quotes){
   const firstQuote=action===quotes[0].action;
   const refundModel=require('./hero-trigger-opportunity'),refundAt=(node,currentCost=node.flags?.freePurchaseRestored?.[e.id]??cost)=>
     refundModel.inspectPurchaseRefund({...ctx,...node},
      node.shop.find(unit=>unit.id===e.id&&unit.cardId===e.cardId),id=>brain.card(id),currentCost);
   const currentRefund=e.tags.CARDTYPE==='MINION'?refundAt(ctx).expected:null;
   const refundValue=currentRefund?.refund??0;
   const assessment=brain.purchaseAssessment(e,ctx,Math.max(0,cost-refundValue),purchaseComparison);
   const purchaseModel=require('./purchase-growth');
   const purchaseGrowth=node=>purchaseModel.purchaseExpectation({board:node.board,shop:node.shop,questRewardEntities:node.questRewardEntities,
    flags:node.flags,playerId:ctx.playerId,botPlayerId:ctx.botPlayerId,cardFor:id=>brain.card(id),
    turn:node.turn,clientBuild:ctx.clientBuild,mode:ctx.mode,slabPurchaseMarks:ctx.slabPurchaseMarks,
    entityId:e.id,goldCost:cost,enabled:brain.experiment?.purchaseGrowth!==false});
   const pendingFlags=brain.pendingPurchaseBuff?.turn===state.turn?{nextPurchaseStats:brain.pendingPurchaseBuff}:{};
   const initialGrowth=purchaseGrowth({...ctx,flags:pendingFlags});
   const growthProbe=!assessment.worth&&!!initialGrowth
    &&brain.purchaseAssessment(purchaseModel.projectedPurchase(e,initialGrowth),ctx,cost,purchaseComparison).worth;
  // A full board can hide a strong sell -> buy -> play route. Keep safe
  // higher-tier minions in the search even when the single-card heuristic
  // rejects them; the complete line still has to beat the present board.
  const tier=brain.cardTier?brain.cardTier(e):Number(e.tier||0);
  const replacementProbe=!assessment.worth&&e.tags.CARDTYPE==='MINION'
    &&ctx.board.length>=7&&(tier>=4||assessment.comparisonOnly===true)
    &&minionChoiceSupported(e.cardId,e.tags,brain.card(e.cardId))
    &&(effectProfile(e.cardId,brain.cards)?.executionReady!==false
      || effectProfile(e.cardId,brain.cards)?.activationOnly===true)
    &&brain.emergencyReplacementAllowed(e,currentWeakest(),ctx);
  const spending=brain.experiment?.yearSpendTrinketModel!==false
    ?require('./spend-trinket-model').inspectSpendTrinket(ctx,{action,cost},{cards:brain.cards}):null;
  const spendingProbe=spending?.expected?.triggered===true&&spending.recipients.length>0;
  if (e.cardId === 'BG33_817' && assessment.purchaseScope === 'current-owned-board-only'
    && !assessment.worth && !spendingProbe) continue;
  const engineOpportunity=brain.experiment?.engineLifecycle===true
    &&!e.tags.BATTLECRY&&!brain.card(e.cardId)?.mechanics?.includes('BATTLECRY')
    &&!shouldPreserveInHand(e.cardId,ctx.board,id=>brain.card(id))
    &&forecastPlayable(e,{...ctx,steps:[]},ctx,brain)
    ?require('./engine-lifecycle').enginePurchaseOpportunity(e,{...ctx,cost,legal,allowFinanced:brain.experiment?.sevenPillars===true&&brain.experiment.financedCore!==false},brain.compositions):null;
  const counterProbe=brain.experiment?.sevenPillars&&brain.experiment.opponentCounters!==false
    &&e.tags.CARDTYPE==='MINION'&&!e.tags.BATTLECRY&&!brain.card(e.cardId)?.mechanics?.includes('BATTLECRY')
    &&!shouldPreserveInHand(e.cardId,ctx.board,id=>brain.card(id))
    &&forecastPlayable(e,{...ctx,steps:[]},ctx,brain)
    ?require('./opponent-counter').counterAdmission(e,ctx.counterThreats):null;
  if(brain.experiment?.sevenPillars)brain.sevenAdmissions?.push({entityId:e.id,cardId:e.cardId,
    worthwhile:assessment.worth,core:engineOpportunity||null,counter:counterProbe||null,
    reason:engineOpportunity?'complete-engine-comparison':counterProbe?'counter-comparison':assessment.reason});
  // The purchased body's marginal score is only one component. An owned,
  // bound expenditure trigger can make this otherwise weak purchase useful;
  // its actual cost and whole-board outcome must still win the turn search.
  const tribalPurchase=e.tags.CARDTYPE==='MINION'&&tribalPurchaseProbe(e);
   const a={...action,reason:spendingProbe?'比较购买花费触发鲨鱼火炮：按当前数值强化海盗，到账后重算':growthProbe?'比较石器时代顽石强化后的购买、腾位、打出路线':replacementProbe?'比较完整的腾位、购买、打出路线'
     :`购买：${assessment.reason}${trigger.evidence.length?'；'+trigger.evidence.join('；'):''}`};
   if(magneticPlays.length||gildedMagneticPlays.length)a.reason=`比较花${cost}金购买${brain.card(e.cardId)?.name||e.cardId}${gildedPurchase?'（镀金罗盘变金）':''}并吸附场上合法宿主，到手后按新选项重算`;
   else if(gildedPurchase)a.reason=`${a.reason}（镀金罗盘变金为${gildedPurchase.goldenCard?.name||gildedPurchase.goldenCardId}）`;
   if(currentRefund?.sources)a.reason+=`；在场购买触发返还${refundValue}金，到账后重算`;
  if(e.tags.CARDTYPE==='MINION'){
    const shopGrowthAt=node=>refundModel.purchaseShopGrowth({...ctx,...node},
        node.shop.find(unit=>unit.id===e.id&&unit.cardId===e.cardId),id=>brain.card(id)),
      currentShopGrowth=shopGrowthAt(ctx);
    const routeBonus = brain.routePurchaseBonus?.(e,ctx) || 0;
    const credit=require('./season15/future-fighter-price').creditPurchase(ctx,a,cost);
    const minionQuote=ctx.clientBuild===260747&&!triple&&!gildedPurchase&&a.buyerId
      ?require('./tavern-spell-purchase').quote(state,a,{cardFor:id=>brain.card(id)}):null;
    const paidMinion=minionQuote?.cost===cost?{tavernMinionPurchaseExpected:minionQuote}:{};
    const buyAction={...a,...(currentRefund?{purchaseRefundExpected:currentRefund}:{}),...(currentShopGrowth?{heroShopPurchaseExpected:currentShopGrowth}:{}),
      ...(credit?{battlecryPurchaseCreditExpected:credit}:{}),...paidMinion};
    // DIRECTOR-D11: the scored route term is the STATE-POTENTIAL delta
    // Φ(S + this card) - Φ(S), not a per-purchase premium. That keeps the
    // planner's per-node re-evaluation (DIRECTOR-D09 root0 -> later
    // opportunity) while making buy/sell/buy-back a zero-sum ownership change.
    // routePurchaseBonus stays as a diagnostic/legacy projection only.
    add({...buyAction,...(gildedPurchase?{gildedPurchaseExpected:{sourceEntityId:gildedPurchase.sourceEntityId,sourceCardId:gildedPurchase.sourceCardId,goldenCardId:gildedPurchase.goldenCardId}}:{})},{cost,shopEntity:e.id,addHand:e,
      ...(!triple&&assessment.comparisonOnly&&!spendingProbe&&!(trigger.utility>0)&&refundValue<cost
        ?{requiredDeployment:{entityId:e.id,cardId:e.cardId,reason:'purchase-value-requires-current-deployment'}}:{}),
      ...(!triple&&(engineOpportunity||counterProbe)?{engineDeployment:engineOpportunity||{
       entityId:e.id,cardId:e.cardId,routeId:'counter:'+counterProbe.matches[0],counter:true}}:{}),
      utility:(triple?(acquisition.reward==='hero-coin'?0.7:tripleWorth(brain,ctx)):0)+trigger.utility,
      // DIRECTOR-D09/D11: route opportunity is NOT baked into utility. The
      // planner owns it as one Φ(parent)->Φ(child) delta per real transition,
      // identical for legacy and value-ledger scoring. routePurchaseBonus stays
      // here only as the legacy diagnostic projection.
      routePurchaseBonus: routeBonus,
      gainGold:refundValue,cappedHeroPurchaseRefund:!!currentRefund,purchaseRefundForState:refundAt,
      terminal:triple,satisfiesSale:triple,
    actionForState:node=>{
     const expected=!triple?purchaseGrowth(node):null;
     const refund=refundAt(node).expected,shopGrowth=shopGrowthAt(node);
     const copy=_reqActivationModel().purchaseCopyExpectation({...ctx,...node},e.id,id=>brain.card(id));
     const gilded=!triple?nextPurchaseGolden.matchesPurchase({...ctx,...node},e,brain.cards):null;
     return {...a,...(gilded?{}:paidMinion),...(credit?{battlecryPurchaseCreditExpected:credit}:{}),...(expected?{purchaseGrowthExpected:expected}:{} ),...(refund?{purchaseRefundExpected:refund}:{}),
      ...(copy?{purchaseCopyExpected:copy}:{}),...(shopGrowth?{heroShopPurchaseExpected:shopGrowth}:{}),
      ...(gilded?{gildedPurchaseExpected:{sourceEntityId:gilded.sourceEntityId,sourceCardId:gilded.sourceCardId,goldenCardId:gilded.goldenCardId}}:{})};
    },
    apply:(draft,node)=>{
     const expected=!triple?purchaseGrowth(node):null;
     if(expected)return purchaseModel.applyPurchaseGrowth(draft,expected);
     applyNextPurchase(draft,e.id);
     purchaseModel.markUnmodeledPurchase(draft,{...node,slabPurchaseMarks:ctx.slabPurchaseMarks});
    },
    validate:node=>{
     if(node.flags?.purchaseGrowthSourceObservationRequired)return false;
     if(engineOpportunity?.funding?.retainedEntityIds.some(id=>!node.board.some(e=>e.id===id)))return false;
     // A consumed first-purchase trigger does not make the next ordinary buy
     // illegal. actionForState binds only the effects still observed here.
     // A crowded hand does not make the buy illegal: the complete plan can
     // sell, deploy or trigger a purchase effect afterwards. Capacity is
     // checked by the shared transition against the actual hand limit.
     // Forecasts cannot keep a triple reward after selling one of its copies,
     // or continue as a plain buy after another step newly creates a triple.
      return triple===copyAcquisition(e,{...ctx,board:node.board,hand:node.hand,
       trinkets:node.trinkets??ctx.trinkets,questRewardEntities:node.questRewardEntities??ctx.questRewardEntities,
       heroPowers:node.heroPowers??ctx.heroPowers},brain.cards).completes;
    }});
   // All buyers acquire the same visible entity and share its subsequent deployments.
   if(!firstQuote)continue;
   out.push(...magneticPlays,...gildedMagneticPlays);
   // Buying changes mana cost / targets. Only forecast a plain minion play;
   // Battlecries stop here rather than inventing a random/discover outcome.
   if(!triple&&['BG23_357','BG23_357_G'].includes(e.cardId)){
    // The original targeted consume adapter owns the complete current-shop
    // floor. The purchased source is no longer food, and is not a live hand
    // action until the actual buy has produced fresh options.
    const acquired={...e,tags:{...e.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}},future={...ctx,
     hand:[...ctx.hand,acquired],shop:ctx.shop.filter(unit=>unit.id!==e.id)};
    out.push(..._reqCapacityCycle().consumeCandidates({entity:acquired,
     action:{kind:'play',entityId:e.id,cardId:e.cardId},ctx:future,brain,durationMs:duration('play'),forecastOnly:true,forecastBudget}));
   }else if(!triple&&_reqGoldenHammer().GOLDEN_BATTLECRIES.has(e.cardId)){
    const acquired={...e,tags:{...e.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}},future={...ctx,
     hand:[...ctx.hand,acquired],shop:ctx.shop.filter(unit=>unit.id!==e.id)};
    out.push(..._reqGoldenHammer().battlecryCandidates({entity:acquired,
     action:{kind:'play',entityId:e.id,cardId:e.cardId,targets:ctx.board.map(e=>e.id)},ctx:future,brain,durationMs:duration('play')})
     .map(c=>({...c,forecastOnly:true})));
   }else if(!triple&&_reqBeastChoice().IDS.has(e.cardId)){
    for(const candidate of _reqBeastChoice().buildProspectiveCandidates({brain,ctx,entity:e,durationMs:duration('play')})){
     const {action:branch,...extra}=candidate;add(branch,extra);
    }
   }else if(!triple&&quilboar.isQuilboarBody(e.cardId)){
    for(const candidate of quilboar.buildProspectiveCandidates({brain,ctx,entity:e,durationMs:duration('play')})){
     const {action:branch,...extra}=candidate;add(branch,extra);
    }
   }else if(!triple&&_reqRefreshQuote().isFreeRefreshBattlecry(e,brain.cards)){
    addFreeRefreshBattlecryPlay(e,{kind:'play',entityId:e.id,cardId:e.cardId},{forecastOnly:true});
   }else if(!triple&&_reqUpgradeRefund().isDiscountBattlecry(e,brain.cards)){
    addUpgradeDiscountPlay(e,{kind:'play',entityId:e.id,cardId:e.cardId},{forecastOnly:true});
   }else if(!triple&&!_reqDeferredGoldPrimary().PARENTS[e.cardId]){
    add({kind:'play',entityId:e.id,cardId:e.cardId,reason:'购买后补强场面'},
     {handEntity:e.id,addBoard:e,utility:counterProbe?.bonus||0,validate:(node,bound)=>node.hand.some(h=>h.id===e.id&&h.cardId===e.cardId)
       &&forecastPlayable(e,node,ctx,brain,null,bound?.tribalForecast,bound?.automaticGemForecast),
      apply:(draft,node,bound)=>{applyTribalBattlecry(draft,node,e,id=>brain.card(id),{forecast:bound?.tribalForecast});},
      terminal:!!e.tags.BATTLECRY||!!brain.card(e.cardId)?.mechanics?.includes('BATTLECRY')});
    if(gildedPurchase){
     const gildedForm=nextPurchaseGolden.projectOwnedGolden({...e,tags:{...e.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}},gildedPurchase);
     add({kind:'play',entityId:e.id,cardId:gildedForm.cardId,reason:'购买后触发镀金罗盘变金，打出金色随从补强场面'},
      {handEntity:e.id,addBoard:gildedForm,utility:counterProbe?.bonus||0,
       validate:(node,bound)=>node.hand.some(h=>h.id===e.id&&h.cardId===gildedForm.cardId)
         &&forecastPlayable(gildedForm,node,ctx,brain,null,bound?.tribalForecast,bound?.automaticGemForecast),
       apply:(draft,node,bound)=>{applyTribalBattlecry(draft,node,gildedForm,id=>brain.card(id),{forecast:bound?.tribalForecast});},
       terminal:!!gildedForm.tags.BATTLECRY||!!brain.card(gildedForm.cardId)?.mechanics?.includes('BATTLECRY')});
    }
   }
   if(tribalPurchase&&!triple&&!ballerSale.isBallerId(e.cardId)&&!_reqSharkSale().IDS.has(e.cardId))add({kind:'sell',entityId:e.id,cardId:e.cardId,reason:'战吼收益已到账后腾出循环位；按新鲜合法选项执行'},
    {removeBoard:e.id,gainGold:Number.isFinite(e.tags.BACON_SELL_VALUE)?e.tags.BACON_SELL_VALUE:1,
     validate:node=>node.board.some(x=>x.id===e.id&&(x.cardId===e.cardId||x.cardId===gildedPurchase?.goldenCardId)&&x.tags?.CONTROLLER===ctx.playerId&&x.tags.ZONE==='PLAY')
       &&node.steps.some(a=>a.kind==='play'&&a.entityId===e.id)});
  }else{
   let profile=effectProfile(e.cardId,brain.cards);
   const targetIds=ctx.board.filter(unit=>unit.tags?.CARDTYPE==='MINION').map(unit=>unit.id);
    if(guideCasts.length){
     add(a,{cost,shopEntity:e.id,addHand:e,utility:trigger.utility});
     if(firstQuote)out.push(...guideCasts);
     continue;
    }
    if(knownCasts.length){
     if(e.cardId==='BG35_912')a.reason='买入艾欧娜尔的眷顾以比较强化酒馆后兑现收益的方案；到手后按当前目标重算';
     if(e.cardId==='BG31_890')a.reason='比较买入并发现当前等级的随从或酒馆法术；到手后按当前抉择重算';
     else if(quilboar.isShopChoiceSpell(e.cardId))a.reason='比较买入抉择法术后能兑现的收益；到手后按当前分支和目标重算';
     else if(ctx.retainedShopOffer&&knownCasts.some(c=>c.action.staffOfEnrichmentExpected?.rows.some(row=>
      row.entityId===ctx.retainedShopOffer.entityId&&row.cardId===ctx.retainedShopOffer.cardId)))
      a.reason='买入后强化已冻结的随从，保留下回合购买机会';
     add(a,{cost,shopEntity:e.id,addHand:e,utility:trigger.utility});
     if(firstQuote)out.push(...knownCasts);
     continue;
    }
   const pick=targetIds.length?chooseTarget({cardId:e.cardId,sourceEntity:e,sourcePurchaseCost:cost,
     targets:noMinionTarget(profile)?[]:targetIds,ctx,brain}):null;
   profile=pick?.profile||profile;
   const growth=pick?.supported&&(pick.target!=null||e.cardId==='BG28_168'||profile?.effect?.kind==='schedule-gold')&&profile?.effect
     ?describeSpellGrowth({...ctx,cards:brain.cards,
       terrorGrowth:brain.experiment?.terrorGrowth!==false,azeriteShopGrowth:brain.experiment?.azeriteShopGrowth!==false,deityGrowth:brain.experiment?.deityGrowth!==false,spell:e,
       targetId:pick.target,effect:profile.effect,
       cardFor:id=>brain.card(id),sourceZone:'shop'}):null;
   const knownTarget=brain.experiment?.growthRoutes!==false&&pick?.supported&&(pick.target!=null||e.cardId==='BG28_168'||profile?.effect?.kind==='schedule-gold')
     &&(profile?.effect?.kind==='stats'&&profile.steps?.length===2
       &&!profile.effect.scalesWithTavernEffects&&!profile.effect.scalesWithTavernSpellBuff
       ||profile?.effect?.kind==='schedule-gold'
             ||e.cardId==='BG28_168'&&profile?.effect?.kind==='stats-all-friendly'
       ||e.cardId==='BG35_911'&&profile?.effect?.kind==='tavern-half-stats')
     &&profile.executionReady!==false
     &&growth?.status==='deterministic'&&(growth.routes.length>0||e.cardId==='BG28_168'||profile?.effect?.kind==='schedule-gold');
   if(!knownTarget){
     // The isolated assessment already prices health. Candidate decoration
     // owns the common life fee, so hand it the heuristic before that fee.
     const pricedLife=assessment.healthPurchase?.allowed&&assessment.healthPurchase.currency==='health'
       ?assessment.healthPurchase.cost:0;
     // Buying only acquires this observed card; unsupported casting stays local to its play model.
     add(a,{cost,shopEntity:e.id,addHand:e,utility:assessment.value+(assessment.goldPaymentValue??0)+pricedLife+trigger.utility,terminal:false,
      utilityForState:node=>{
       const current=node.shop.find(unit=>unit.id===e.id&&unit.cardId===e.cardId),
        quote=_reqHeroDamageDiscount().bindPurchase(node,{action:a,cost}),
        value=brain.purchaseAssessment(current,{...ctx,...node},Math.max(0,quote.cost-trigger.gainGold));
       const life=value.healthPurchase?.allowed&&value.healthPurchase.currency==='health'?value.healthPurchase.cost:0;
       return value.value+(value.goldPaymentValue??0)+life+trigger.utility;
      }});
    continue;
   }
   // The spell itself is a known card, but its post-purchase play option is
   // not yet live. Search may price the complete buy→cast line; execution
   // still waits for a fresh option list and exact target after the buy.
    add(a,{cost,shopEntity:e.id,addHand:e,utility:trigger.utility});
   if(spellTargets.has(pick.target))continue;
   spellTargets.add(pick.target);
   add({kind:'play',entityId:e.id,cardId:e.cardId,target:pick.target,
     ...(pick.targetBuffExpected?{targetBuffExpected:pick.targetBuffExpected}:{}),
     spellSource:require('./spell-trigger-source').spellTriggerSource(e,id=>brain.card(id)),
     growthRouteIds:growth.routes.map(route=>route.routeId),
     ...(growth.spellGrowthExpected?{spellGrowthExpected:growth.spellGrowthExpected}:{}),
     ...(growth.shopGrowthExpected?{shopGrowthExpected:growth.shopGrowthExpected}:{}),
     ...(growth.guideSpellExpected?{guideSpellExpected:growth.guideSpellExpected}:{}),
     reason:pick.target==null?'购买后施放法术，到账后重新规划':'购买后对已观察到的友方随从施放法术'},
    {handEntity:e.id,cost:0,utility:0,terminal:false,
     validate:node=>node.hand.some(card=>card.id===e.id)
       &&(pick.target==null||node.board.some(card=>card.id===pick.target)),
     apply:(draft,node)=>{
       const current=node.hand.find(card=>card.id===e.id&&card.cardId===e.cardId);
       if(!current)return false;
       const result=forecastSpellWithBoardTriggers(draft,profile.effect,
         pick.target,id=>brain.card(id),current,{cards:brain.cards,terrorGrowth:brain.experiment?.terrorGrowth!==false,azeriteShopGrowth:brain.experiment?.azeriteShopGrowth!==false,deityGrowth:brain.experiment?.deityGrowth!==false});
        if(result.status!=='deterministic')return false;
        return _reqSpellForecastState().applySpellForecast(draft,result,{sourceEntityId:e.id});
     }});
   }
  }
 }
 out.push(..._reqDeferredGoldPrimary().buildParentCandidates({brain,ctx,state,legal,includeOwned:false,
  prospective:ctx.shop.filter(e=>out.some(c=>c.action.kind==='buy'&&c.action.entityId===e.id)),durationMs:duration('play')}));
 addDeploymentCopies();
 // Owned and observed purchased bodies share the same sale primitive. A shop
 // source is forecast-only: current ownership/zone and initial legality still
 // prevent selling it before its real purchase and deployment.
 const purchasedBodies=ctx.shop.filter(e=>out.some(c=>c.action.kind==='buy'&&c.action.entityId===e.id&&!c.terminal)
  &&out.some(c=>c.action.kind==='play'&&c.action.entityId===e.id&&c.addBoard&&!c.terminal));
 const purchasedBodyIds=new Set(purchasedBodies.map(e=>e.id));
 const observedGamblerSale=entity=>{
  const rule={BGS_049:[61049,3],TB_BaconUps_127:[62187,6]}[entity.cardId];
  if(!rule||entity.tags.CARDTYPE!=='MINION')return false;
  const definition=brain.card(entity.cardId),fixed=_modDataCardCatalog.records[entity.cardId];
  return definition?.id===entity.cardId&&definition.dbfId===rule[0]&&definition.type==='Minion'
   &&definition.set==='Battlegrounds'&&definition.text===(fixed.printed.templateText??fixed.printed.text)
   &&ballerSale.observedSaleValue(entity)===rule[1];
 };
 // A shop copy still carries its shop sale value. A same-game loss unlocks
 // the printed price only in the plan after deployment. Live sales use the
 // client quote again once the card is on the player's board.
 const lossSaleQuote=entity=>{
  if(previousCombat?.actual!=='lost'||previousCombat.gameId!==ctx.gameId
   ||previousCombat.round!==ctx.round-1||entity.tags.CARDTYPE!=='MINION')return 0;
  const definition=brain.card(entity.cardId),fixed=_modDataCardCatalog.records[entity.cardId];
  if(definition?.dbfId!==fixed?.identity?.dbfId)return 0;
  const text=fixed?.printed?.templateText??fixed?.printed?.text;
  if(definition?.text!==text)return 0;
  return Number(text?.match(/^如果你输掉了上一场战斗，出售本随从可以获得(\d+)枚铸币。$/)?.[1]??0);
 };
 const projectedLossSales=new Map([...ctx.hand,...purchasedBodies].map(e=>[e.id,lossSaleQuote(e)]).filter(([,gold])=>gold>1));
 const saleActions=[...by('sell'),...[...ctx.hand,...purchasedBodies].filter(e=>(ballerSale.isBallerId(e.cardId)
  ||observedGamblerSale(e)||projectedLossSales.has(e.id)
  ||_reqSharkSale().IDS.has(e.cardId)||_reqGemSaleResource().IDS.has(e.cardId)
  ||_reqScoutSaleEffect().supportsProspectiveSale(e.cardId)||_reqSpellQualitySale().IDS.has(e.cardId)
  ||e.tags.CARDTYPE==='MINION'&&!/出售|卖出/.test(brain.card(e.cardId)?.text||''))
  &&!by('sell').some(a=>a.entityId===e.id)&&!out.some(c=>c.action.kind==='sell'&&c.action.entityId===e.id)).map(e=>({kind:'sell',entityId:e.id,cardId:e.cardId}))];
 const compileSaleCandidates=(action,e,ctx,setupCandidates=[])=>{
  const result=[],saleAdd=(action,extra)=>add(action,extra,null,result);
  const projectedLossSale=!ctx.board.some(unit=>unit.id===e.id)&&projectedLossSales.get(e.id);
  if(projectedLossSale){
   saleAdd({...action,gainGold:projectedLossSale,reason:'上一战战败后出售已部署随从，售前按客户端实际报价执行'},
    {removeBoard:e.id,gainGold:projectedLossSale,saleAfterDefeat:true,
     validate:node=>node.board.some(unit=>unit.id===e.id&&unit.cardId===e.cardId
      &&unit.tags.CONTROLLER===node.playerId&&unit.tags.ZONE==='PLAY')});
   return result;
  }
  if(ctx.clientBuild===260747&&require('./season15/bounty-shop-sale').IDS.has(e.cardId)){
   const model=_reqRefreshQuote().currentBountyShopSale(),get=id=>brain.card(id);
   const bind=node=>model.inspect(node,action,get),expected=bind(ctx);
   if(expected){
    const decorate=bound=>({...action,cardId:bound.sellerCardId,bountyShopSaleExpected:bound});
    saleAdd(decorate(expected),{removeBoard:e.id,gainGold:expected.sellValue,terminal:true,
     modelBoundary:'sold-bounty-shop-requires-new-offers',validate:node=>!!bind(node),
     actionForState:node=>{const bound=bind(node);return bound?decorate(bound):null;},
     apply(draft){draft.shop=[];draft.flags={...draft.flags,shopRefreshUnobserved:true};}});
    return result;
   }
  }
  if(_reqSpellQualitySale().IDS.has(e.cardId)&&_reqDataCurrentActivity().read(e,'SILENCED').value!==true){
   const {action:bound,...extra}=_reqSpellQualitySale().bindCandidate({...action,cardId:e.cardId},ctx,id=>brain.card(id));
   saleAdd(bound,extra);
   for(const play of setupCandidates.filter(c=>c.action.kind==='play'&&c.action.entityId===e.id&&c.addBoard))
    play.saleFollowUp={kind:'sell',entityId:e.id,model:'observed-spell-quality-sale',optional:true};
   return result;
  }
  if(_reqGemSaleResource().IDS.has(e.cardId)&&_reqDataCurrentActivity().read(e,'SILENCED').value!==true){
   const model=_reqGemSaleResource(),built=model.candidate({...action,cardId:e.cardId},ctx,brain.cards),{action:bound,...extra}=built;
   if(bound.knownSaleResourceExpected?.arrivals>0
    ||!bound.knownSaleResourceExpected&&built.growthRouteIds.includes('known-sale-resource')){
    const cache={};extra.observedRefillCache=()=>cache;
    extra.observedRefillCandidates=projected=>{
     // A held source gets its sale binding only after deployment. The native
     // sale transition retains that current binding beside its real forecast
     // arrivals, including any merge that changed the final hand capacity.
     const expected=projected.flags?.saleResourceSources?.[e.id]
      ??model.expected(projected,e.id,id=>brain.card(id));
     if(expected?.generatedCardType!=='MINION')return [];
     const legal=projected.hand.filter(h=>_reqPlanningState().isGeneratedProjection(h)
      &&h.resourceFamily==='sale-minion'&&h.resourceSourceId===e.id)
      .map(h=>({kind:'play',entityId:h.id,cardId:h.cardId}));
     // These Options exist only inside the sale forecast. The actual sale
     // receipt and rolling replan supply server entities before any input.
     return buildRecruitCandidates({brain,ctx:{...ctx,...projected},state,legal})
      .filter(c=>c.action.kind==='play'&&legal.some(a=>a.entityId===c.action.entityId));
    };
   }
   saleAdd(bound,extra);
   for(const play of setupCandidates.filter(c=>c.action.kind==='play'&&c.action.entityId===e.id&&c.addBoard))
    play.saleFollowUp={kind:'sell',entityId:e.id,model:built.growthRouteIds[0],optional:true};
   return result;
  }
  // The committed route's core is the whole point of the plan: selling it to
  // make room throws away every gold already spent pushing that archetype.
  const committed = brain.routeCommitment;
  // Retention is priced by the whole-board valuation and final sale guard.
  // A route label cannot remove an otherwise legal replacement from search.
  // 流派引擎不能当"腾位"的牺牲品。实测 2026-10-19 局 ee16adec：第 5 轮按
  // "补齐进击龙链路：multiplier" 买了泰蕾苟萨，第 8 轮就被"整队替换方案"
  // 卖掉换杂牌，之后再也堆不起乘数 —— 后期翻倍成长就是这么断掉的。
  const routeRole = committed?.name && typeof brain.chainRoleOf === 'function'
    ? brain.chainRoleOf(e.cardId, committed.name) : null;
  // DIRECTOR-D11: a sale loses the opportunity carried by the sold entity. The
  // planner owns that loss as the same Φ(parent)->Φ(child) delta it applies to
  // every other action, so sell -> buy-back nets exactly zero.
  if(ballerSale.isBallerId(e.cardId)&&_reqDataCurrentActivity().read(e,'SILENCED').value!==true){
   const {action:bound,...transition}=ballerSale.bindSaleCandidate({
    ...action,reason:'出售已观察投球手：按实时参数强化剩余己方随从；售后重新观测',
   },e,ctx,{cardFor:id=>brain.card(id),cardsHash:brain.cards?.cardsSource?.sha256});
   saleAdd(bound,transition);
   if((e.tags.ZONE==='HAND'||purchasedBodyIds.has(e.id))&&ballerSale.observedSaleValue(e)!==null
    &&ballerSale.describeBallerText(brain.card(e.cardId),{entity:e,cardsHash:brain.cards?.cardsSource?.sha256??null})){
    for(const play of setupCandidates.filter(c=>c.action.kind==='play'&&c.action.entityId===e.id&&c.addBoard))
     play.saleFollowUp={kind:'sell',entityId:e.id,model:'observed-baller-sale',optional:true};
   }
   return result;
  }
  // Search must end with a positive replacement; a sale alone loses its board
  // marginal value and is never rewarded simply for generating one coin.
  // Only a pair you are holding is an asset worth protecting: it costs no board
  // space and its triple is one buy away. Two copies already on the board do
  // NOT block selling when space is what the turn needs (protecting them froze
  // the board and left 8-9 gold unspent at rounds 10-11).
  const copiesOf = cid => [...ctx.board, ...ctx.hand].filter(u => u.cardId === cid).length;
  const pairInHand = ctx.hand.some(u => u.cardId === e.cardId);
  // DIRECTOR-D08: the Scout sale is an executable sale prefix plus an
  // UNOBSERVED discover. Keep the body/gold loss priced as before, but mark the
  // plan boundary so a sale-only line is not reported as a completed effect.
  const scout = _reqScoutSaleEffect().expected(e, ctx, brain.cards),
    sharkSale=_reqSharkSale().IDS.has(e.cardId)&&_reqDataCurrentActivity().read(e,'SILENCED').value!==true,
    sharkMemo=sharkSale?{key:null,result:null,cards:null,hits:0,misses:0}:null;
  const modeledSale=_reqScoutSaleEffect().supportsProspectiveSale(e.cardId)&&_reqDataCurrentActivity().read(e,'SILENCED').value!==true,
    wanderingSale=modeledSale&&require('./wandering-sale').IDS.has(e.cardId),
    randomMinionSale=modeledSale&&require('./random-minion-sale').IDS.has(e.cardId),
    conditionalSale=modeledSale&&_reqScoutSaleEffect().ruleFor(e.cardId)?.rule.condition==='source-is-golden',
    conditionalIdentity=conditionalSale?_modDataCardCatalog.records[e.cardId].identity:null,
    conditionalForms=conditionalSale?[e.cardId,conditionalIdentity.normalId,conditionalIdentity.goldenId].filter(Boolean):[],
    prospectiveSale=modeledSale&&(e.tags.ZONE==='HAND'||purchasedBodyIds.has(e.id)
      &&!ctx.board.some(unit=>unit.id===e.id&&unit.cardId===e.cardId)),
    saleSourceAt=node=>node.board.find(s=>(s.id??s.entityId)===e.id&&(s.cardId===e.cardId||conditionalForms.includes(s.cardId))
      &&s.tags.CONTROLLER===node.playerId&&s.tags.ZONE==='PLAY'),
    ordinaryConditionalAt=node=>conditionalSale&&require('./copy-eligibility').copyEligibility(saleSourceAt(node),brain.cards).golden===false;
  if(wanderingSale&&!scout&&!prospectiveSale)return result;
  const saleAt=modeledSale?node=>_reqScoutSaleEffect().expected(saleSourceAt(node),node,brain.cards):null;
  if(prospectiveSale)for(const play of setupCandidates.filter(c=>c.action.kind==='play'&&c.action.entityId===e.id&&c.addBoard))
   play.saleFollowUp={kind:'sell',entityId:e.id,model:wanderingSale?'wandering-spell-sale':'scout-discover-sale',optional:true};
  if(sharkSale&&(e.tags.ZONE==='HAND'||purchasedBodyIds.has(e.id))){
   for(const play of setupCandidates.filter(c=>c.action.kind==='play'&&c.action.entityId===e.id&&c.addBoard))
    play.saleFollowUp={kind:'sell',entityId:e.id,model:'shark-sale-native',optional:true};
  }
  const saleGold=Number.isFinite(e.tags.BACON_SELL_VALUE)?e.tags.BACON_SELL_VALUE:1;
  saleAdd({...action, ...(saleGold>1?{gainGold:saleGold}:{}), ...(scout ? { [_reqScoutSaleEffect().effectKey(scout)]: scout } : {}),
    reason: randomMinionSale?`出售获取随机${scout?.race==='MURLOC'?'鱼人':scout?.tier?`${scout.tier}本随从`:'随从'}：实际入手或三连后重新经营`:scout?.family==='wandering-spell-sale' ? scout.resourceType==='MINION'?'出售无面行动者：生成配对畸变怪，按实际成员使用、弃余和补场重新经营':'出售摧心怪：比较实际法术数量及入手成长，到账后按真实法术重算并补场' : scout?.family==='stat-inheriting-discover-sale'?'出售骤落飓风：发现元素并按实际到账属性重新经营；未预支继承数值':scout ? '出售侦查员：先确认离场与金币；发现选项/选择/到账尚未观察'
      : '整队替换方案：先腾位或补足购买费用'},
   {removeBoard:e.id, gainGold:saleGold,
     ...(sharkSale?{sharkSale:true,sharkTransitionCache:()=>sharkMemo}:{}),
     ...(scout ? { [_reqScoutSaleEffect().effectKey(scout)]: scout, modelBoundary: scout.modelBoundary, terminal: _reqScoutSaleEffect().needsObservation(scout) } : {}),
     ...(saleAt?{...(prospectiveSale?{terminal:true,modelBoundary:randomMinionSale||wanderingSale&&require('./wandering-sale').ruleFor(e.cardId).effect.resourceType==='MINION'?'random-minion-sale-arrival-unobserved':wanderingSale?'wandering-spell-arrival-unobserved':'scout-discovery-unobserved'}:{}),
       ...(conditionalSale||randomMinionSale||wanderingSale?{modelBoundaryForState:node=>saleAt(node)?.modelBoundary??null}:{}),
       validate:node=>!!saleAt(node)||ordinaryConditionalAt(node),terminalForState:node=>_reqScoutSaleEffect().needsObservation(saleAt(node)),
       actionForState:node=>{const x=saleAt(node);return x?{...action,cardId:x.cardId,
        [_reqScoutSaleEffect().effectKey(x)]:x}
         :ordinaryConditionalAt(node)?{...action,cardId:saleSourceAt(node).cardId}:null;}}:{})});
  return result;
 };
 for(const action of saleActions){
  const e=get(action.entityId);if(e)out.push(...compileSaleCandidates(action,e,ctx,out));
 }
 const copiedSaleSources=new Map(out.filter(c=>c.action.kind==='play'&&c.addBoard
  &&(c.action.copiedFormExpected?.schema==='copied-form/v1'||c.action.futureCopy===true)
  &&[...ctx.hand,...ctx.shop].some(e=>e.id===c.addBoard.id&&e.cardId===c.addBoard.cardId))
  .map(c=>[c.addBoard.id,c.addBoard])),saleDeployment=_reqPlanningState();
 for(const source of copiedSaleSources.values()){
  for(let index=out.length-1;index>=0;index--)
   if(out[index].action.kind==='sell'&&out[index].action.entityId===source.id)out.splice(index,1);
  const action={kind:'sell',entityId:source.id,cardId:source.cardId,forecastOnly:true,
   reason:'复制体实际部署后，按当前卡种、售值及出售效果比较腾位与资源用途'},
   candidate=saleDeployment.afterDeploymentCandidate({ctx,target:source,action,cost:0,durationMs:duration('sell'),build:node=>{
    const actual=saleDeployment.deployedEntity(node,source,ctx.playerId);
    return actual?compileSaleCandidates({kind:'sell',entityId:actual.id,cardId:actual.cardId},actual,{...ctx,...node})[0]??null:null;
   }});
  out.push({...candidate,removeBoard:source.id,cost:0});
 }
  let buffedBuys=false;
  const resourceOptionErrors=['REQ_HAND_NOT_FULL','REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'];
  const resourcePreviewTargets=option=>(option.error==='NONE'||resourceOptionErrors.includes(option.error))
   ?(option.targets||[]).filter(t=>(t.error==='NONE'||resourceOptionErrors.includes(t.error))
     &&(option.error!=='NONE'||t.error!=='NONE')).map(t=>t.entityId):[];
  const missingLegalTargets=(kind,entityId,targets)=>targets.filter(id=>!by(kind).some(a=>a.entityId===entityId
   &&(a.target===id||(a.targets||[]).includes(id))));
  const activationActions=[...by('activate')];
  for(const option of options){
   if(option.type!=='POWER'||(option.subOptions||[]).length)continue;
   const source=get(option.entityId),profile=activationProfile(source?.cardId);
   if(!profile?.executionReady||profile.targetZone==null||['BG36_345','BG36_345_G'].includes(source.cardId)
    ||option.cardId&&source.cardId!==option.cardId||source.tags?.CONTROLLER!==ctx.playerId
    ||source.tags.ZONE!=='PLAY'||source.tags.CARDTYPE!=='MINION'
    ||source.tags.INTERACTABLE_OBJECT!==1||source.tags.EXHAUSTED===1)continue;
   let targets=missingLegalTargets('activate',option.entityId,resourcePreviewTargets(option));
   // A shortfall suppresses Deathbell's target rows. Its existing binding
   // filters current Undead and holds all output until a funded successor.
   if(profile.kind==='sacrifice-undead'&&option.cardId===source.cardId&&!option.targets?.length
    &&['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(option.error)
    &&require('../data/current-script-slots').read(source,1).value>ctx.gold)
    targets=ctx.board.filter(e=>e.id!==source.id).map(e=>e.id);
   if(!targets.length)continue;
   activationActions.push({kind:'activate',entityId:source.id,cardId:source.cardId,
    optionIndex:option.index,targets,subOptions:[],forecastOnly:true});
  }
  // An explicitly hand-blocked targetless resource activation can become
  // available after a played card. This is forecast only: the first action
  // still has to be legal and fresh client options are required afterwards.
  const tavernSteal=require('./tavern-steal');
  for(const option of options){
   if(!resourceOptionErrors.includes(option.error)||option.type!=='POWER'||option.targets?.length
    ||activationActions.some(a=>a.entityId===option.entityId))continue;
   const source=get(option.entityId),profile=activationProfile(source?.cardId),runtime=source&&activationRuntime(source,profile),
    isTavernSteal=tavernSteal.IDS.has(source?.cardId),handBlocked=option.error==='REQ_HAND_NOT_FULL';
   if(!source||option.cardId&&source.cardId!==option.cardId||source.tags?.CONTROLLER!==ctx.playerId
    ||source.tags.ZONE!=='PLAY'||source.tags.CARDTYPE!=='MINION'
    ||source.tags.INTERACTABLE_OBJECT!==1||source.tags.EXHAUSTED===1
    ||!isTavernSteal&&(handBlocked&&ctx.hand.length<(ctx.handMax??10)
     ||!handBlocked&&(!Number.isFinite(runtime?.cost)||!Number.isFinite(ctx.gold)||ctx.gold>=runtime.cost))
    ||profile?.targetZone!==null
    ||!isTavernSteal&&!_reqActivationRandomResource().KINDS.has(profile.kind)
    ||profile.kind==='cast-random-spells'&&handBlocked)continue;
   const forecastAction={kind:'activate',entityId:source.id,cardId:source.cardId,
    optionIndex:option.index,targets:[],subOptions:[],forecastOnly:true};
   if(isTavernSteal){
    if(brain.activationBlocked?.has(`${state.turn}:${source.id}`)
     ||brain.activationStates?.has(brain.activationFingerprint(forecastAction,ctx)))continue;
    const candidate=tavernSteal.blockedCandidate({action:forecastAction,entity:source,ctx,brain,
     durationMs:duration('activate'),handBlocked});
    if(!candidate)continue;
    out.push(candidate);
   }
   for(const prefix of out)if(handBlocked&&prefix.action.kind==='play'&&prefix.handEntity!=null){
    prefix.activationHandReliefSources??=[];
    if(!prefix.activationHandReliefSources.some(s=>s.entityId===source.id))
     prefix.activationHandReliefSources.push({entityId:source.id,cardId:source.cardId});
   }
   if(!isTavernSteal)activationActions.push(forecastAction);
  }
  for(const action of activationActions){
  const activationContext=action.forecastOnly&&action.targets?.length?{...ctx,
   gold:Math.max(ctx.gold,activationRuntime(get(action.entityId))?.cost??ctx.gold)}:ctx;
  if(brain.activationBlocked?.has(`${state.turn}:${action.entityId}`))continue;
  if(brain.activationStates?.has(brain.activationFingerprint(action,ctx)))continue;
  // Successful resource-changing uses are not retries. Failed/unconfirmed
  // effects and unchanged-state repetition are handled above; actual budget,
  // fresh options and current effect value decide further paid activations.
  const entity=get(action.entityId),cardId=action.cardId||entity?.cardId;
  // A weak body may be replaceable while its current activation remains
  // useful. Compare the bound effect, payment and alternatives in the shared
  // planner; the body/slot replacement valuation still owns retention cost.
  const profile=activationProfile(cardId);
  if(!profile?.executionReady)continue;
  if(profile.clientBuild){
   const discardOptions=profile.kind==='discard-for-board-blood-gems'
    ?new Map(rankDiscardTargets(action,ctx,brain,activationRuntime(entity,profile),purchaseValueScope)
     .map(row=>[row.target,row])):null;
   out.push(...require('./season15/activation').buildCandidates({action:{...action,cardId},ctx,brain,
    durationMs:duration('activate'),discardOptions,forecastBudget}));
   continue;
  }
  if(tavernSteal.IDS.has(cardId)){
   out.push(...tavernSteal.buildCandidates({action:{...action,cardId},entity,ctx:activationContext,brain,durationMs:duration('activate'),diagnostics:generationDiagnostics}));continue;
  }
  if(profile.kind==='replay-rally'){
   out.push(...require('./rally-replay').buildCandidates({action:{...action,cardId},entity,ctx:activationContext,brain,durationMs:duration('activate'),diagnostics:generationDiagnostics}));
   continue;
  }
  if(_reqAberrationPayout().IDS.has(cardId)){
   out.push(...require('./aberration-payout').buildCandidates({action:{...action,cardId},entity,ctx:activationContext,brain,durationMs:duration('activate')}));
   continue;
  }
  if(require('./consume-activation').IDS.has(cardId)){
   out.push(...require('./consume-activation').buildCandidates({action:{...action,cardId},entity,ctx:activationContext,brain,durationMs:duration('activate'),diagnostics:generationDiagnostics,forecastBudget}));continue;
  }
  const runtime=activationRuntime(entity,profile);
  // A re-trigger activation ("trigger a friendly minion's Battlecry twice")
  // with nothing on board that has a trigger to repeat is a pure gold sink:
  // it pays the cost and produces no effect. Same first principle as the
  // shop-buff timing -- value depends on the board state, not just the card.
  const actSem = brain.semanticsOf && brain.semanticsOf(cardId);
  if (actSem && (actSem.effects || []).includes('repeat')) {
    const hasTriggerable = (ctx.board || []).some(e => {
      const s = brain.semanticsOf && brain.semanticsOf(e.cardId);
      return !!s && (s.triggers || []).some(t => t === 'battlecry' || t === 'rally'
        || t === 'endOfTurn' || t === 'startOfCombat' || t === 'avenge' || t === 'activate');
    });
    if (!hasTriggerable) continue;
  }
  const steps=stepsFor({action:{...action,cardId},entity,ctx:activationContext,brain,
   discardTargets:(p,r)=>rankDiscardTargets({...action,cardId},activationContext,brain,r,activationContext===ctx?discardComparison:null)
     .filter((target,index)=>target.discardSelfCast||index<(brain.experiment?.sevenPillars===true?3:1))});
  out.push(...require('./bounty-supply').buildReplayCandidates({action,entity,ctx,brain,durationMs:duration('activate')}));
  out.push(..._reqSpendChest().buildReplayCandidates({action,entity,ctx:activationContext,brain,durationMs:duration('activate')}));
  out.push(..._reqTaughtSpellBattlecry().buildReplayCandidates({action,entity,ctx:activationContext,brain,durationMs:duration('activate'),forecastBudget}));
  out.push(...require('./random-refresh-shop').buildReplayCandidates({action,entity,ctx:activationContext,brain,durationMs:duration('activate')}));
  out.push(..._reqHeroDamageDiscount().buildReplayCandidates({action,entity,ctx:activationContext,brain,durationMs:duration('activate')}));
  out.push(..._reqShudderwockReplay().buildUpgradeDiscountCandidates({action,entity,ctx:activationContext,brain,durationMs:duration('activate')}));
  out.push(..._reqShudderwockReplay().buildFreeRefreshBattlecryReplayCandidates({action,entity,ctx:activationContext,brain,durationMs:duration('activate')}));
  out.push(...require('./tribal-battlecry-replay').buildCandidates({action,entity,ctx,brain,durationMs:duration('activate')}));
  for(const baseStep of steps){
   const step=require('./held-activation').adaptDiscardStep({step:baseStep,action,profile,runtime,brain,ctx,state});
   const {target,cost,reason,utility=0,terminal=false,modelBoundary=null,apply,handEntity=null}=step;
   const randomActivationResource=_reqActivationRandomResource().KINDS.has(profile.kind);
   if(profile.kind==='generate-known-spells'||profile.kind==='generate-blood-gems'){
    const model=profile.kind==='generate-known-spells'?require('./activation-spell-payout'):require('./activation-gem-payout');
    for(const bound of model.buildCandidates({action:{...action,cardId,target:null,reason},durationMs:duration('activate'),
     ctx:{...ctx,gameId:state.gameId,turn:state.turn,phase:state.phase},brain})){
     const {action:boundAction,...extra}=bound;add(boundAction,extra);
    }
    continue;
   }
   if(profile.kind==='replay-battlecry'&&_reqGemQualityBattlecry().IDS.has(ctx.board.find(e=>e.id===target)?.cardId)){
    const bound=require('./gem-quality-replay').bindCandidate({action:{...action,cardId,target,activation:{kind:profile.kind,...runtime}},cost,durationMs:duration('activate')},activationContext,brain);
    if(bound){const {action:boundAction,...extra}=bound;add(boundAction,{...(action.forecastOnly?{forecastOnly:true}:{}),...extra});}continue;
   }
   if(step.battlecryReplayExpected){
    const bound=_reqBattlecryResource().bindCandidate({action:{...action,cardId,target,targetZone:profile.targetZone},cost,durationMs:duration('activate')},activationContext,brain);
    if(bound){const {action:boundAction,...extra}=bound;add(boundAction,{...(action.forecastOnly?{forecastOnly:true}:{}),...extra});}continue;
   }
   if(profile.randomExtraKeyword){
    const bound=require('./sewer-activation').bindCandidate({action:{...action,cardId,target,targetZone:profile.targetZone,reason,
      activation:{kind:profile.kind,...runtime}},cost,utility,terminal,modelBoundary,apply,durationMs:duration('activate')},activationContext,brain);
    if(bound){const {action:boundAction,...extra}=bound;add(boundAction,{...(action.forecastOnly?{forecastOnly:true}:{}),...extra});}continue;
   }
   if(profile.kind==='buff-tavern-minions'){
    const bound=require('./sewer-activation').bindTavernCandidate({action:{...action,cardId,target:null,reason,
      activation:{kind:profile.kind,...runtime}},cost,utility,terminal,apply,durationMs:duration('activate')},ctx,brain,{diagnostics:generationDiagnostics});
    if(bound){const {action:boundAction,...extra}=bound;add(boundAction,extra);}continue;
   }
   const recipient=ctx.board.find(e=>e.id===target);
   const repeatable=brain.experiment?.engineLifecycle===true&&profile.kind==='buff-friendly-minion'&&!terminal&&!modelBoundary
     &&recipient?.tags.CONTROLLER===ctx.playerId&&[runtime?.attack,runtime?.health].every(n=>Number.isSafeInteger(n)&&n>=0)
     &&runtime.attack+runtime.health>0;
   const activationGrowthExpected=repeatable?{sourceEntityId:entity.id,sourceCardId:cardId,
     recipients:[{entityId:target,cardId:recipient.cardId,attack:runtime.attack,health:runtime.health}]}:null;
   const fundedActivationExpected=repeatable?require('./funded-activation').expected(ctx,{...action,cardId,target},id=>brain.card(id)):null;
   add({...action,target:target??null,cardId,targetZone:profile.targetZone,reason,activation:{kind:profile.kind,...runtime},
     ...(profile.kind==='empower-next-magnetic'?{magneticEmpowerExpected:{sourceEntityId:entity.id,cardId,repeats:cardId.endsWith('_G')?3:2}}:{}),
      ...(step.battlecryReplayExpected?{battlecryReplayExpected:step.battlecryReplayExpected}:{}),
    ...(repeatable?{growthRouteIds:['observed-activate-stat-growth'],activationGrowthExpected}:{}),
    ...(fundedActivationExpected?{fundedActivationExpected}:{}),
    ...(step.sacrificeExpected?{sacrificeExpected:step.sacrificeExpected}:{}),
    ...(step.baitActivationExpected?{baitActivationExpected:step.baitActivationExpected}:{}),
    ...(step.discardRewardExpected?{discardRewardExpected:step.discardRewardExpected}:{}),
    ...(step.investment?{discardCapacityExpected:{context:_reqSpellRuntimeContext().stamp(ctx),
     sourceEntityId:action.entityId,sourceCardId:cardId,targetEntityId:target,targetCardId:'BG36_303',
     capacityIncrease:step.investment.capacityIncrease,currentGoldGain:0}}:{})},
    {cost,handEntity,utility,...(action.forecastOnly?{forecastOnly:true}:{}),...(step.discardResourcePrimary?{discardResourcePrimary:step.discardResourcePrimary}:{}),
     ...(step.utilityForState?{utilityForState:step.utilityForState}:{}),
     ...(Number.isFinite(step.discardRetentionValue)?{discardRetentionValue:step.discardRetentionValue,
      discardRetentionForState:step.discardRetentionForState}:{}),terminal,modelBoundary,
     ...(randomActivationResource?{randomActivationResource:true}:{}),apply:randomActivationResource?(draft,node)=>
      _reqActivationRandomResource().applyActivation(draft,node,{action:{...action,cardId},cost}):repeatable?(draft,node)=>{
      const result=apply?.(draft,node);if(result===false||result?.status&&result.status!=='modeled')return result;
      draft.transitionEvents=[...(draft.transitionEvents||[]),{sourceId:String(entity.id),targetId:String(target),
        effectId:'observed-activate-stat-growth',phase:'recruit',lifetime:'permanent',cost,
        benefit:runtime.attack+runtime.health,uncertainty:'deterministic'}];
    }:apply,...(step.investment?{investment:step.investment}:{}),durationMs:duration('activate'),
     ...(step.sacrificeExpected?{actionForState:node=>{
      if(action.forecastOnly&&node.gold<cost)return null;
      const a={...action,cardId,target,activation:{kind:profile.kind,...runtime}},expected=_reqActivationModel().sacrificeBinding(node,a,id=>brain.card(id));
      return expected&&require('node:util').isDeepStrictEqual(expected.source,step.sacrificeExpected.source)?{...a,sacrificeExpected:expected}:null;
     }}:{}),
     ...(step.baitActivationExpected?{actionForState:node=>{
      const a={...action,cardId,target,targetZone:profile.targetZone,activation:{kind:profile.kind,...runtime}},
       expected=_reqActivationModel().baitBinding(node,a,id=>brain.card(id));
      return expected&&expected.source.cost===cost?{...a,baitActivationExpected:expected}:null;
     }}:{}),
     validate:node=>!node.flags?.activated?.[action.entityId]
      &&node.board.some(unit=>unit.id===action.entityId&&unit.cardId===cardId)
      &&(!step.discardDependencies?.length||step.discardDependencies.some(s=>{
       const e=node.board.find(e=>e.id===s.entityId&&e.cardId===s.cardId),r=require('./sdk-discard-growth').inspect(node,e,brain.cards);
       return r&&r.attack+r.health>0;
      }))});
  }
  if(steps.length&&['buff-tavern-minions','buff-next-purchase'].includes(profile.kind))buffedBuys=true;
  }
  out.push(...require('./funded-activation').buildCandidates({brain,ctx,legal,durationMs:duration('activate')}));
  // A tavern or next-purchase buff can make an otherwise unwanted shop
  // minion worth buying; offer those buys only in branches after the buff.
  // A buff already activated this turn lives in brain.pendingPurchaseBuff.
  if(buffedBuys||brain.pendingPurchaseBuff?.turn===state.turn){
   for(const e of ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION'&&!out.some(c=>c.action.kind==='buy'&&c.action.entityId===e.id))){
    const quotes=pricedShopBuys(e);
    if(!quotes.length)continue;
    for(const {action,cost} of quotes)add({...action,reason:'购买：发动强化后更值得购买'},{cost,shopEntity:e.id,addHand:e,utility:0,
     apply:draft=>applyNextPurchase(draft,e.id),
     validate:node=>!!(node.flags?.tavernBuffed||node.flags?.nextPurchaseStats)
       &&node.hand.length<(node.handMax??ctx.handMax??10)});
    add({kind:'play',entityId:e.id,cardId:e.cardId,reason:'购买后补强场面'},
     {handEntity:e.id,addBoard:e,validate:node=>forecastPlayable(e,node,ctx,brain),
      terminal:!!e.tags.BATTLECRY||!!brain.card(e.cardId)?.mechanics?.includes('BATTLECRY')});
   }
  }
  // A roll competes with buying from the current shop on this game's own
  // record of what a fresh shop at this tier offers.
  // Owned free deployments compete with a roll rather than deleting it.
  // The shared transition stops any line whose new shop must be observed.
  const currentHeroRoll=ctx.mode==='solo'
   &&(ctx.clientBuild??ctx.game?.clientBuild)===require('../data/season-card-data').SEASON_15_BUILD;
  const heroRoll=legal.some(a=>a.kind==='refresh')?heroTriggerOpportunity('refresh',null,ctx,brain,{currentRecruit:true}):null;
  const roll=brain.rollCandidate?.(ctx,state,legal,purchaseComparison,currentHeroRoll?heroRoll?.utility:0);
   if(roll){
     const trigger=heroRoll??heroTriggerOpportunity('refresh',null,ctx,brain,{currentRecruit:true});
     add({...roll.action,reason:[roll.action.reason,...trigger.evidence].filter(Boolean).join('；')},
       {cost:roll.cost,utility:roll.utility+require('./value-ledger').goldUtility(roll.cost)+(currentHeroRoll?0:trigger.utility),terminal:true,durationMs:duration('refresh'),
        ...(roll.requiresCurrentHealthObservation?{validate:node=>!(node.steps||[]).length}:{} )});
   }
 out.push(..._reqShudderwockReplay().buildResourceBlockedCandidates({brain,ctx,state,
  durations:{heroPower:duration('heroPower'),activate:duration('activate')}}));
 const darkActions=[...by('darkGift')];
  for(const option of options){
   if(option.cardId!=='BG36_Button_DarkGift'||!['REQ_HAND_NOT_FULL','REQ_ENOUGH_MANA'].includes(option.error)
     ||darkActions.some(a=>a.entityId===option.entityId))continue;
   darkActions.push({kind:'darkGift',entityId:option.entityId,cardId:option.cardId,optionIndex:option.index,
    targets:[],subOptions:[]});
  }
  for(const action of darkActions){
   const button=get(action.entityId),cost=Number.isFinite(button?.tags.COST)?Math.max(0,button.tags.COST):null;
   if(cost===null)continue;
   // The button's TAG_SCRIPT_DATA_NUM_3..4 are the lowest and highest tier it
   // offers (30 live presses on 2026-09-24/25: 2-3 gave 2/2/3, 4-6 gave
   // 4/5/6, 4-4 gave 4/4/4); NUM_2 counts the uses left. A discover above
   // our tier is worth much more than one below it.
   const lo=Number(button?.tags?.TAG_SCRIPT_DATA_NUM_3),hi=Number(button?.tags?.TAG_SCRIPT_DATA_NUM_4);
   const model=require('./dark-discovery'),runtime=model.runtime(button,{gold:Math.max(ctx.gold,cost),
    handSize:Math.min(ctx.hand.length,ctx.handMax-1),tier:ctx.tier,handMax:ctx.handMax});
   if(!runtime)continue;
   const inspect=node=>model.binding(node,button,id=>brain.card(id)),expected=inspect(ctx);
   const known=true;
   // Current legal options, dynamic ranges and resources own availability.
   // An early or lower-tier discovery still competes as an unknown reward;
   // a historical fixed round window is not an execution gate.
   const utility=runtime.utility;
   if(state.parser?.options?.list?.some(o=>o.entityId===action.entityId&&o.error==='REQ_HAND_NOT_FULL'))
    for(const prefix of out)if(prefix.action.kind==='play'&&prefix.handEntity!=null)
     prefix.darkHandReliefSource=structuredClone(button);
   add({...action,cardId:button.cardId,...(expected?{darkDiscoveryExpected:expected}:{}),reason:known?`使用黑暗发现：花费${cost}金发现等级${lo===hi?lo:lo+'-'+hi}的随从（当前${ctx.tier}本）`
     :`使用黑暗发现：花费${cost}金发现随从`},
    {cost,utility,terminal:true,durationMs:duration('darkGift'),darkDiscoverySource:structuredClone(button),
     actionForState:node=>{const x=inspect(node);return x?{...action,cardId:button.cardId,darkDiscoveryExpected:x,
      reason:'按当前费用与等级范围使用黑暗发现；奖励入手后重新规划'}:null;},
     validate:node=>!!inspect(node)&&!node.flags?.darkDiscoveryUsed?.[action.entityId],
     apply:(draft,node)=>{if(!inspect(node)||node.flags?.darkDiscoveryUsed?.[action.entityId])return false;
      draft.flags={...draft.flags,darkDiscoveryUsed:{...draft.flags?.darkDiscoveryUsed,[action.entityId]:true}};return true;}});
  }
  const addRefreshPower=(action,e,{forecastOnly=false,profile=effectProfile(e.cardId,brain.cards)}={})=>{
   const cardId=e.cardId,refreshKind=profile?.effect?.kind,refreshModel=_reqHeroResourcePlan(),
    cost=refreshModel.heroRefreshCost(e,brain.cards,profile);
   if(refreshModel.refreshPriors[refreshKind]==null||!Number.isSafeInteger(cost)||cost<0)return;
   const inspect=node=>refreshModel.heroRefreshBinding({...ctx,...node},e,brain.cards),expected=inspect(ctx);
   if(!expected&&!forecastOnly)return;
   const retention=new WeakMap(),retentionAllows=node=>{
    if(!['refresh-tavern-to-previous-opponent','refresh-with-higher-tier-minions'].includes(refreshKind))return true;
    if(!retention.has(node))retention.set(node,_reqHeroPowerOpportunity().assessHeroPowerOpportunity({
     cardId,profile,sourceEntity:e,target:null,ctx:{...ctx,...node},brain,cost,state,scope:'current-action'}).applicable);
    return retention.get(node);
   };
   const bind=node=>{const current=inspect(node);return current?{...action,cardId,target:null,heroRefreshExpected:current,
     reason:refreshKind==='refresh-tavern-to-spells'?'将酒馆刷新成法术，看到实际法术和价格后重新比较'
       :refreshKind==='refresh-with-higher-tier-minions'?'刷新酒馆并提供两个高一级随从，看到实际来牌后重新比较'
         :'将酒馆刷新为上一位对手的原始随从，看到实际来牌后重新比较'}:null;};
   add(bind(ctx)||{...action,cardId,target:null},{cost,utility:expected?.value??refreshModel.refreshPriors[refreshKind],
     terminal:true,heroRefreshSource:structuredClone(e),actionForState:bind,
     ...(forecastOnly?{forecastOnly:true}:{}),
     validate:node=>!node.flags?.heroRefreshUsed?.[e.id]&&!!inspect(node)&&retentionAllows(node),
     apply:draft=>{draft.flags={...draft.flags,heroRefreshUsed:{...draft.flags?.heroRefreshUsed,[e.id]:true}};},
     durationMs:duration('heroPower')});
  };
  const addScheduledPower=(action,e,{forecastOnly=false}={})=>{
   const deferred=require('./deferred-hero-power-settlement'),cardId=e.cardId,
    inspect=node=>deferred.bindSchedule(node,{...action,cardId,target:null},brain.cards),initial=inspect(ctx);
   if(!initial&&!forecastOnly)return;
   const cost=initial?.cost??e.tags.COST;
   if(!Number.isSafeInteger(cost)||cost<0)return;
   const bind=node=>{const expected=inspect(node);return expected?{...action,cardId,target:null,
     heroPowerScheduleExpected:expected,reason:cardId==='TB_BaconShop_HP_053'
       ?`花${expected.cost}金预备下场战斗首次击杀复制；奖励身份和实际到账待战斗`
       :`花${expected.cost}金预备下场战斗召唤并获取当前等级随从；奖励待战斗`}:null;};
   add(bind(ctx)||{...action,cardId,target:null},{cost,utility:0,terminal:false,costForState:node=>inspect(node)?.cost,
     ...(forecastOnly?{forecastOnly:true}:{}),
     actionForState:bind,validate:node=>!!inspect(node),durationMs:duration('heroPower'),
     apply:draft=>{draft.heroPowers=draft.heroPowers.map(power=>
       (power.id??power.entityId)===action.entityId?{...power,used:true,tags:{...power.tags,
         EXHAUSTED:1,BACON_HERO_POWER_ACTIVATED:1,
         ...(Number.isSafeInteger(power.tags?.HEROPOWER_ACTIVATIONS_THIS_TURN)
           ?{HEROPOWER_ACTIVATIONS_THIS_TURN:power.tags.HEROPOWER_ACTIVATIONS_THIS_TURN+1}:{})}}:power);
       draft.flags={...draft.flags,heroPowerScheduleUsed:{...draft.flags?.heroPowerScheduleUsed,[action.entityId]:true}};}});
  };
  const addRandomGoldPower=(action,e,{forecastOnly=false,utility=null}={})=>{
   const model=_reqHeroResourcePlan(),cardId=e.cardId,
    inspect=node=>model.randomGoldBinding({...ctx,...node},e,brain.cards),expected=inspect(ctx),cost=expected?.cost??e.tags.COST;
   if(!expected&&!forecastOnly)return;
   const bind=node=>{const current=inspect(node);return current?{...action,cardId,target:null,randomGoldExpected:current,
     reason:`花${current.cost}金掷骰获取1至6金，实际金币和冷却到账后重算`}:null;};
   add(bind(ctx)||{...action,cardId,target:null},{cost,utility:utility??expected?.value??0,terminal:true,
     randomGoldSource:structuredClone(e),actionForState:bind,
     ...(forecastOnly?{forecastOnly:true,utilityForState:node=>inspect(node)?.value??0}:{}),
     validate:node=>!node.flags?.randomGoldUsed?.[e.id]&&!!inspect(node),
     apply:draft=>{draft.flags={...draft.flags,randomGoldUsed:{...draft.flags?.randomGoldUsed,[e.id]:true}};},
     durationMs:duration('heroPower')});
  };
  const addFundedCurrentPower=(action,e,build)=>{
   const cache=new WeakMap(),durationMs=duration('heroPower'),resolve=node=>{
    if(cache.has(node))return cache.get(node);
    const context={...ctx,...node},source=context.heroPowers?.find(power=>(power.id??power.entityId)===e.id&&power.cardId===e.cardId);
    const candidate=source&&source.tags.CONTROLLER===ctx.playerId&&source.tags.ZONE==='PLAY'
     ?build({action,entity:source,ctx:context,brain,state,durationMs}):null;
    cache.set(node,candidate?{...candidate,forecastOnly:true}:null);return cache.get(node);
   };
   out.push({action:{...action,target:action.target??null},cost:e.tags.COST,utility:0,durationMs,terminal:true,forecastOnly:true,
    candidateForState:resolve,actionForState:node=>{const candidate=resolve(node);
     return candidate?.actionForState?candidate.actionForState(node):candidate?.action??null;},
    utilityForState:node=>resolve(node)?.utility??0,costForState:node=>resolve(node)?.cost??null,
    validate:node=>{const candidate=resolve(node);return !!candidate&&(!candidate.validate||candidate.validate(node));},
    terminalForState:node=>resolve(node)?.terminal??true,modelBoundaryForState:node=>resolve(node)?.modelBoundary??null,
    apply:()=>false});
  };
  const addStockPower=(action,e,{forecastOnly=false}={})=>{
   const model=_reqHeroResourcePlan(),profile=effectProfile(e.cardId,brain.cards),kind=profile?.effect?.kind,
    cost=e.tags?.COST??profile?.resources?.gold;
   if(!model.stockKinds.has(kind)||!Number.isSafeInteger(cost)||cost<0)return;
   const inspect=node=>{
    const context={...ctx,...node},selected=chooseTarget({cardId:e.cardId,sourceEntity:e,targets:action.targets,ctx:context,brain});
    if(!selected.supported)return null;
    const opportunity=_reqHeroPowerOpportunity().assessHeroPowerOpportunity({cardId:e.cardId,profile,
      sourceEntity:e,target:selected.target,ctx:context,brain,cost,state,scope:'current-action'});
    return opportunity.applicable?model.heroStockBinding(context,e,brain.cards,selected.target,opportunity.stockTargetValue):null;
   },initial=inspect(ctx),bind=node=>{
    const current=inspect(node);return current?{...action,cardId:e.cardId,target:current.target,heroStockExpected:current,
     reason:kind==='steal-whole-tavern'?(current.capacityLimited
      ?`尝试拿取酒馆${current.requestedCount}张牌，当前有${current.initialCapacityCount}个手牌空位；入手、三连与溢出观察后重算`
      :`拿取当前酒馆${current.pendingCount}张牌，实际入手与三连结算后重算`)
      :kind==='take-tavern-minion-as-two-two'?'将选定酒馆随从变为2/2并收入手牌，实际属性与入手后重算'
        :kind==='deferred-hand-card'?'锁入已观察到的酒馆卡牌；解锁及出牌等待客户端新选项'
        :'随机拿取酒馆随从并使其生命值翻倍，实际目标与入手后重算'}:null;
   };
   // The address is retained for a later node, while current affordability,
   // actual target list and usable hand capacity still gate execution.
   add(bind(ctx)||{...action,cardId:e.cardId,target:null},{cost,utility:initial?.value??0,
    utilityForState:node=>inspect(node)?.value??0,terminal:true,heroStockSource:structuredClone(e),
    forecastOnly:forecastOnly||!initial,actionForState:bind,
    validate:node=>!node.flags?.heroStockUsed?.[e.id]&&!!inspect(node),
    apply:draft=>{draft.flags={...draft.flags,heroStockUsed:{...draft.flags?.heroStockUsed,[e.id]:true}};},
    durationMs:duration('heroPower')});
   if(!initial){
    const preview=inspect({...ctx,handMax:Math.max(ctx.handMax??10,ctx.hand.length+ctx.shop.length),gold:Math.max(ctx.gold,cost)});
    if(preview)for(const prefix of out)if(prefix.action.kind==='play'&&prefix.handEntity!=null)
     prefix.heroHandReliefOptions=[...(prefix.heroHandReliefOptions||[]),{entityId:e.id,cardId:e.cardId,kind,cost,
      stock:true,target:preview.target,targetValue:preview.targetValue,source:structuredClone(e)}];
   }
  };
  const addZergUnlockPower=(action,source,{forecastOnly=false}={})=>{
   const model=_reqHeroResourcePlan(),cardId=source.cardId,cost=source.tags.COST,
    inspect=node=>model.zergUnlockBinding({...ctx,...node},
      node.heroPowers.find(power=>(power.id??power.entityId)===action.entityId),brain.cards),initial=inspect(ctx),
    bind=node=>{const current=inspect(node);return current?{...action,cardId,target:null,zergUnlockExpected:current,
      reason:`使用当前异虫解锁技能：花${current.cost}金解锁等级${current.unlockedTier}，确认技能变化后重算`}:null;};
   if(!initial&&!forecastOnly)return;
   add(bind(ctx)||{...action,cardId,target:null},{cost,utility:0,terminal:true,actionForState:bind,
    forecastOnly:forecastOnly||!initial,validate:node=>!!inspect(node),durationMs:duration('heroPower')});
  };
  const fundedTargetlessPowers={
   TB_BaconShop_HP_077:(action,e,profile)=>addRefreshPower(action,e,{forecastOnly:true,profile}),
   TB_BaconShop_HP_028:(action,e,profile)=>addRefreshPower(action,e,{forecastOnly:true,profile}),
   TB_BaconShop_HP_053:(action,e)=>addScheduledPower(action,e,{forecastOnly:true}),
   TB_BaconShop_HP_103:(action,e)=>addScheduledPower(action,e,{forecastOnly:true}),
   BG28_HERO_400p:(action,e)=>addRandomGoldPower(action,e,{forecastOnly:true}),
   BG32_HERO_001p:(action,e)=>addFundedCurrentPower(action,e,args=>_reqEconomyInvestment().cenariusCandidate(args)),
   TB_BaconShop_HP_104:(action,e)=>addFundedCurrentPower(action,e,args=>require('./cthun-growth').candidate(args)),
   TB_BaconShop_HP_074:(action,e)=>addFundedCurrentPower(action,e,require('./eudora-dig-progress').candidate),
  };
  const dispatchFundedTargetlessPower=(option,e,legalPower,profile)=>{
   const build=fundedTargetlessPowers[e?.cardId];
   if(!build||legalPower||e.tags.CARDTYPE!=='HERO_POWER'||e.tags.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='PLAY'
    ||option.type!=='POWER'||option.cardId!==e.cardId||(option.targets||[]).length||(option.subOptions||[]).length
    ||!['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(option.error)
    ||!Number.isSafeInteger(e.tags.COST)||!(e.tags.COST>ctx.gold))return false;
   build({kind:'heroPower',entityId:e.id,cardId:e.cardId,optionIndex:option.index,targets:[],subOptions:[]},e,profile);
   return true;
  };
  // A client-reported full hand or shortfall is a reversible obstacle. Keep a
  // targetless resource/discover power as a later step after a hand play or income;
  // it cannot be the first action until new client options make it legal.
  const choiceModel=_reqHeroChoiceOpener();
  for(const option of options){
   const targets=missingLegalTargets('heroPower',option.entityId,resourcePreviewTargets(option)),
    legalPower=by('heroPower').some(a=>a.entityId===option.entityId);
   if(!resourceOptionErrors.includes(option.error)&&!targets.length)continue;
   const e=get(option.entityId),profile=e&&effectProfile(e.cardId,brain.cards),kind=profile?.effect?.kind,
    capacity=ctx.handMax??10,cost=e?.tags?.COST??profile?.resources?.gold,
    discover=['discover-current-tier-minion','discover-buddy','discover-magnetic-mech','discover-dragon',
      'discover-opponent-original','discover-last-combat-death','discover-current-tribe-minion'].includes(kind),
    opponentGuess=kind==='guess-opponent-minion';
   if(dispatchFundedTargetlessPower(option,e,legalPower,profile))continue;
   const hatching=e?.cardId===_reqAberrationPayout().HERO;
   if((hatching||e?.cardId==='TB_BaconShop_HP_011')&&option.type==='POWER'&&option.cardId===e.cardId&&!legalPower
    &&!(option.subOptions||[]).length&&['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(option.error)
    &&Number.isSafeInteger(e.tags.COST)&&e.tags.COST>ctx.gold){
    // A mana-blocked Options row can omit all target children. The current
    // shop or hand can still be compared after funding; fresh Options authorize input.
    const row=hatching?'hand':'shop',types=hatching?['MINION','SPELL','BATTLEGROUND_SPELL']:['MINION'],
     build=hatching?_reqAberrationPayout().buildCandidates:_reqHeroChoiceOpener().buildCandidates;
    for(const target of ctx[row])if(types.includes(target.tags.CARDTYPE)&&(!option.targets?.length||targets.includes(target.id))){
     addFundedCurrentPower({kind:'heroPower',entityId:e.id,cardId:e.cardId,optionIndex:option.index,
      target:target.id,targets:[target.id],subOptions:[]},e,args=>{
      const current=args.ctx[row].find(e=>e.id===target.id&&e.cardId===target.cardId);
      return current?build(args)[0]??null:null;
     });
    }
    continue;
   }
   if(e?.cardId==='TB_BaconShop_HP_049'&&option.type==='POWER'&&(!option.cardId||option.cardId===e.cardId)
    &&!(option.subOptions||[]).length&&targets.length){
    for(const target of targets){
     const error=option.error==='NONE'?option.targets.find(row=>row.entityId===target)?.error:option.error;
     out.push(...tavernSteal.blockedLichCandidates({action:{kind:'heroPower',entityId:e.id,cardId:e.cardId,
      optionIndex:option.index,targets:[target],subOptions:[]},source:e,ctx,brain,
      durationMs:duration('heroPower'),handBlocked:error==='REQ_HAND_NOT_FULL'}));
    }
    continue;
   }
   if(_reqHeroCurrentStats().IDS.has(e?.cardId)
    &&option.type==='POWER'&&option.cardId===e.cardId&&!(option.subOptions||[]).length
    &&Number.isSafeInteger(cost)&&cost>=0&&(targets.length||!option.targets?.length&&!legalPower
      &&['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(option.error)&&cost>ctx.gold)){
    // Compile the existing current primary behind actual owned income. The
    // original dynamic inspect/payment still needs real gold at every node;
    // fresh legal options, not this preview, authorize the later input.
    out.push(..._reqHeroCurrentStats().buildCandidates({brain,ctx:{...ctx,gold:Math.max(ctx.gold,cost)},
     entity:e,action:{kind:'heroPower',entityId:e.id,cardId:e.cardId,optionIndex:option.index,targets,subOptions:[]},
     durationMs:duration('heroPower'),forecastTargets:!(option.targets||[]).length}).map(c=>({...c,forecastOnly:true})));
    continue;
   }
   if(e?.tags?.CARDTYPE==='HERO_POWER'&&e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'
    &&_reqHeroResourcePlan().stockKinds.has(kind)&&targets.length){
    addStockPower({kind:'heroPower',entityId:e.id,cardId:e.cardId,optionIndex:option.index,targets,subOptions:[]},e,{forecastOnly:true});
    continue;
   }
   if(!resourceOptionErrors.includes(option.error)||legalPower)continue;
   if(kind==='unlock-zerg-tier'&&['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(option.error)
    &&option.type==='POWER'&&!(option.targets||[]).length&&!(option.subOptions||[]).length
    &&Number.isSafeInteger(cost)&&cost>ctx.gold){
    addZergUnlockPower({kind:'heroPower',entityId:e.id,cardId:e.cardId,optionIndex:option.index,targets:[],subOptions:[]},e,{forecastOnly:true});
    continue;
   }
   if(e?.cardId===_reqNobundoSpellCopy().ID){
    out.push(..._reqNobundoSpellCopy().buildCandidates({brain,ctx,state,
     action:{kind:'heroPower',entityId:e.id,cardId:e.cardId,optionIndex:option.index,targets:[],subOptions:[]},
     durationMs:duration('heroPower'),forecastOnly:true}));
    continue;
   }
   if(e?.tags?.CARDTYPE==='HERO_POWER'&&e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'
    &&_reqHeroResourcePlan().stockKinds.has(kind)&&!(option.targets||[]).length){
    addStockPower({kind:'heroPower',entityId:e.id,cardId:e.cardId,optionIndex:option.index,targets:[],subOptions:[]},e,{forecastOnly:true});
    continue;
   }
   if(option.targets?.length||e?.tags?.CARDTYPE!=='HERO_POWER'||e.tags.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='PLAY'
    ||profile?.targetType!=='none'||profile.executionReady===false
    ||!discover&&!opponentGuess&&!choiceModel.ARRIVAL_RULES[kind]
    ||!Number.isSafeInteger(cost)||cost<0
    ||option.error==='REQ_HAND_NOT_FULL'&&ctx.hand.length<capacity
    ||option.error==='REQ_ENOUGH_MANA'&&ctx.gold>=cost)continue;
    if(choiceModel.specFor(e.cardId,brain.cards)){
     const action={kind:'heroPower',entityId:e.id,cardId:e.cardId,optionIndex:option.index,targets:[],subOptions:[]},
      choices=choiceModel.buildCandidates({brain,ctx,state,action,forecastOnly:true,
       durationMs:discover||opponentGuess?5000:duration('heroPower')});
     out.push(...choices);
     if(choices.length&&option.error==='REQ_HAND_NOT_FULL')for(const prefix of out)
      if(prefix.action.kind==='play'&&prefix.handEntity!=null)
       prefix.heroHandReliefOptions=[...(prefix.heroHandReliefOptions||[]),{entityId:e.id,cardId:e.cardId,kind,cost,
       discover,opponentGuess,source:structuredClone(e)}];
     continue;
    }
   const future={...ctx,hand:ctx.hand.length>=capacity?ctx.hand.slice(1):ctx.hand,gold:Math.max(ctx.gold,cost)},
    opportunity=_reqHeroPowerOpportunity().assessHeroPowerOpportunity({
    cardId:e.cardId,profile,sourceEntity:e,ctx:future,brain,cost,state,scope:'current-action'});
   if(!opportunity.applicable)continue;
   const action={kind:'heroPower',entityId:e.id,cardId:e.cardId,optionIndex:option.index,targets:[],subOptions:[],
    reason:option.error==='REQ_HAND_NOT_FULL'?'先腾出手牌位置，再按新选项使用技能':'先获得金币，再按新选项使用技能'};
   if(option.error==='REQ_HAND_NOT_FULL')for(const prefix of out){
    if(prefix.action.kind==='play'&&prefix.handEntity!=null){
     prefix.heroHandReliefOptions=[...(prefix.heroHandReliefOptions||[]),{entityId:e.id,cardId:e.cardId,kind,cost,
      discover,source:structuredClone(e)}];
    }
   }
   add(action,{cost,utility:opportunity.utility+(opportunity.goldPaymentValue??0),terminal:true,durationMs:discover?5000:duration('heroPower'),
    ...(discover?{discoverOptionSource:structuredClone(e)}:{handResourceOptionSource:structuredClone(e)}),forecastOnly:true,
    validate:node=>node.hand.length<(node.handMax??capacity)&&node.gold>=cost,
    actionForState:node=>node.hand.length<(node.handMax??capacity)&&node.gold>=cost?action:null});
  }
  for (const candidate of require('./zerek-copy').buildZerekCandidates({ brain, ctx, state, legal,
    durationMs: duration('heroPower') })) out.push(candidate);
  for(const action of by('heroPower')){
    if((action.cardId||get(action.entityId)?.cardId)===require('./tavern-projectile').ID){
      out.push(...require('./tavern-projectile').buildCandidates({brain,ctx,state,action,durationMs:duration('heroPower')}));
      continue;
    }
    if((action.cardId||get(action.entityId)?.cardId)==='BG21_HERO_000p'){
      const native=_reqSpellSpecialists().randomBoardBuff.buildCandidates({action,entity:get(action.entityId),ctx,brain,durationMs:duration('heroPower')});
      if(native.length){out.push(...native);continue;}
    }
    const stockSource=get(action.entityId);
    if(stockSource&&_reqHeroResourcePlan().stockKinds.has(effectProfile(stockSource.cardId,brain.cards)?.effect?.kind)){
      addStockPower(action,stockSource);continue;
    }
    if((action.cardId||get(action.entityId)?.cardId)===_reqHeroRandomExchange().POWER){
      out.push(..._reqHeroRandomExchange().buildCandidates({action,entity:get(action.entityId),ctx,brain,durationMs:duration('heroPower')}));
      continue;
    }
    if(_reqHeroChoiceOpener().specFor(action.cardId||get(action.entityId)?.cardId,brain.cards,state.parser?.clientBuild)){
      const durationMs=(action.cardId||get(action.entityId)?.cardId)===require('./holmes-guess').ID?5000:duration('heroPower');
      out.push(...require('./hero-choice-opener').buildCandidates({brain,ctx,state,action,durationMs}));continue;
    }
    if((action.cardId||get(action.entityId)?.cardId)==='BG21_HERO_020p'){
      out.push(...require('./cookie-pot').buildCandidates({brain,ctx,state,action,durationMs:duration('heroPower')}));continue;
    }
    if((action.cardId||get(action.entityId)?.cardId)===_reqAberrationPayout().HERO){
      out.push(...require('./aberration-payout').buildCandidates({action,entity:get(action.entityId),ctx,brain,durationMs:duration('heroPower')}));
      continue;
    }
    if (action.cardId === 'BG31_HERO_005p') continue;
    if(_reqHeroCurrentStats().IDS.has(action.cardId||get(action.entityId)?.cardId)){
      out.push(..._reqHeroCurrentStats().buildCandidates({action,entity:get(action.entityId),ctx,brain,durationMs:duration('heroPower')}));
      continue;
    }
    if((action.cardId||get(action.entityId)?.cardId)==='TB_BaconShop_HP_022'){
      out.push(..._reqShudderwockReplay().buildCandidates({brain,ctx,state,action,durationMs:duration('heroPower')}));
      continue;
    }
    if((action.cardId||get(action.entityId)?.cardId)==='BG31_HERO_003p'){
      out.push(..._reqNobundoSpellCopy().buildCandidates({brain,ctx,state,action,durationMs:duration('heroPower')}));
      continue;
    }
    if(action.cardId==='TB_BaconShop_HP_104'){
      const candidate=require('./cthun-growth').candidate({brain,ctx,state,action,durationMs:duration('heroPower')});
      if(candidate)out.push(candidate);
      continue;
    }
    const e=get(action.entityId),cardId=action.cardId||e?.cardId;
    if(cardId==='TB_BaconShop_HP_074'){
      const candidate=require('./eudora-dig-progress').candidate({action,entity:e,ctx,brain,state,durationMs:duration('heroPower')});
      if(candidate)out.push(candidate);
      continue;
    }
    if(cardId==='BG32_HERO_001p'){
      const candidate=_reqEconomyInvestment().cenariusCandidate({action,entity:e,ctx,brain,durationMs:duration('heroPower')});
      if(candidate)out.push(candidate);
      continue;
    }
    const selected=chooseTarget({cardId,sourceEntity:e,targets:action.targets,ctx,brain});
    if(!selected.supported)continue;
    // A targetless option can still have unknown cost, delayed effects or
    // choices. Only an explicit, current-card profile may create a power step.
    //
    // Retain the bounded targetless combat-effect fallback, with current cost
    // and legality. Combat timing does not imply once-per-game consumption.
    // Enumeration is read-only: only observed options/receipts can consume use.
    if(!selected.profile){
      const cost=Number.isFinite(e?.tags?.COST)?Math.max(0,e.tags.COST):null;
      let text='';
      try{
        const cat=require('../data/hero-power-catalog.json').entries
          .find(x=>x&&x.powerId===cardId);
        const sem=require('../data/card-semantics.json').cards[cardId]||{};
        text=String(cat?.text||sem.textPlain||'');
      }catch(_){text='';}
      const aura=/战斗开始时|本局对战中|永久/.test(text);
      if(cost!=null&&cost<=1&&aura){
        add({...action,cardId,target:null,
          reason:`发动英雄技能「${text.slice(0,14)}」：按当前合法选项使用，结算后重新评估`},
          {cost,utility:0.7,terminal:true,durationMs:duration('heroPower')});
      }
      continue;
    }
    if(cardId==='TB_BaconShop_HP_076'){
      if(!kraggIncome||action.entityId!==kraggOption.entityId)continue;
      const income=node=>_reqHeroResourcePlan().currentHeroIncome({...ctx,...node},get(action.entityId),brain.cards);
      add({...action,cardId,target:null,
        heroIncomeExpected:kraggIncome.expected,
        reason:kraggGain?`使用招财小猪：实时可得${kraggAmount}金，本次保守按${kraggGain}金规划；回执后重新比较商店`
          :'保留当前招财小猪：支付已有金币后，按新余额比较收入与再投入'},
        {cost:0,gainGold:kraggGain,
          actionForState:node=>{const expected=income(node);return expected?{...action,cardId,target:null,heroIncomeExpected:expected,
            reason:`使用招财小猪：按当前余额可兑现${expected.gain}金；回执后重新比较商店`}:null;},
          apply:(draft,node)=>{const expected=income(node);if(!expected)return false;draft.gold=node.gold+expected.gain;
            draft.flags={...draft.flags,heroIncomeUsed:{...draft.flags?.heroIncomeUsed,[action.entityId]:true}};return true;},
          utility:ctx.health<=20?0.08:-0.12,
          durationMs:duration('heroPower')});
      continue;
    }
    if(cardId==='BG31_HERO_006p'){
      const cost=e?.tags.COST??selected.profile?.resources?.gold;
      const opportunity=_reqHeroPowerOpportunity().assessHeroPowerOpportunity({
        cardId,profile:selected.profile,sourceEntity:e,target:selected.target,ctx,brain,cost,state,scope:'current-action'});
      const {discountCoin:coin,discountUseful:useful}=opportunity;
      const expected=_reqHeroResourcePlan().spellDiscountBinding(ctx,e,brain.cards,useful);
      if(!opportunity.applicable||!expected)continue;
      const inspect=node=>!node.flags?.spellDiscountUsed?.[e.id]&&_reqHeroResourcePlan().spellDiscountBinding(node,
        (node.heroPowers||[]).find(source=>source.id===e.id&&source.cardId===cardId),brain.cards,useful);
      // Forecast the known coupon through the shared next-spell resource;
      // real input still re-reads the observed discount before purchasing.
      const powerAction={...action,cardId,target:null,spellDiscountExpected:expected,reason:coin
        ?'使用奥术知识：将酒馆币从1金降为0金，随后重新比较购买'
        :useful?'使用奥术知识：下张酒馆法术减1金，重新比较酒馆'
          :'使用奥术知识：保留下一张酒馆法术的1金折扣'};
      add(powerAction,
      {cost,utility:0,spellDiscountSource:structuredClone(e),spellDiscountExpected:expected,
        actionForState:node=>{const binding=inspect(node);return binding?{...powerAction,spellDiscountExpected:binding}:null;},
        costForState:node=>inspect(node)?.cost,
        validate:node=>!!inspect(node),
        apply:draft=>{draft.flags={...draft.flags,spellDiscountUsed:{...draft.flags?.spellDiscountUsed,[e.id]:true}};
          _reqHeroDamageDiscount().add(draft,[{entityId:e.id,cardId,amount:1}]);},
        durationMs:duration('heroPower')});
      continue;
    }
    const refreshModel=_reqHeroResourcePlan();
    if(refreshModel.refreshPriors[selected.profile.effect?.kind]!=null){
      addRefreshPower(action,e,{profile:selected.profile});
      continue;
    }
    const cost=Number.isFinite(e?.tags.COST)?Math.max(0,e.tags.COST):selected.profile?.resources?.gold;
   if(!Number.isFinite(cost))continue;
    if(selected.profile?.effect?.kind==='steal-tavern-card-for-health'){
      out.push(...require('./tavern-steal').candidates({action:{...action,cardId},source:e,cost,ctx,brain,
        durationMs:duration('heroPower')}));
      continue;
    }
    if (selected.replacementExpected) {
      const durationMs = duration('heroPower');
      if (cost > ctx.gold || !Number.isFinite(ctx.recruitRemainingMs)
        || ctx.recruitRemainingMs < durationMs + 2000) continue;
      const expected = { ...selected.replacementExpected, powerCost: cost };
      const value = selected.audit.candidates.find(c => c.entityId === selected.target)?.value;
      add({ ...action, cardId, target: selected.target, replacementExpected: expected,
        reason: `使用奥术变易：替换${expected.row === 'shop' ? '酒馆中暂不值得购买的牌' : expected.row === 'hand' ? '价值较低的手牌' : '价值较低的场上随从'}，看到结果后再决定第二次` },
      { cost, utility: value, terminal: true, durationMs,
        modelBoundary: expected.modelBoundary,
        arcaneOpportunity:{assessment:structuredClone(selected.audit.candidates.find(c=>c.entityId===selected.target)),
          powerSource:{entityId:e.id,cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE,cost}},
        validate: node => require('./arcane-alteration').replacementSourceStillValid(node, expected) });
      continue;
    }
     const opportunity=_reqHeroPowerOpportunity().assessHeroPowerOpportunity({
       cardId,profile:selected.profile,sourceEntity:e,target:selected.target,ctx,brain,cost,state,scope:'current-action'});
     if(!opportunity.applicable)continue;
     const {secretChoice,tierDiscover,buddyDiscover,magneticDiscover,dragonDiscover,effectKind,
       newDiscover,sacrificeDiscover,sacrificeUndead,handDiscover,handGain,capInvestment,randomBuff}=opportunity;
     const utility=opportunity.utility+(opportunity.goldPaymentValue??0);
     const deferred=require('./deferred-hero-power-settlement');
     if(deferred.isAction({...action,cardId})){
       addScheduledPower(action,e);
       continue;
     }
     if(effectKind==='unlock-zerg-tier'){
       addZergUnlockPower({...action,cardId},e);
       continue;
     }
     if(effectKind==='random-gold'){
       addRandomGoldPower(action,e,{utility});
       continue;
     }
     add({...action,target:selected.target,reason:secretChoice?'选择一项酒馆奥秘':
       effectKind==='discover-opponent-original'?'使用间谍探查：从下个对手的战队发现原始版随从，按实际选项选择':
       effectKind==='discover-last-combat-death'?'使用重拾灵魂：发现上场战斗死亡随从的原始版，按实际选项选择':
       effectKind==='discover-current-tribe-minion'?'使用鼠王的故事：发现当前类型随从，按实际选项选择':
       effectKind==='generate-coupled-random-minions'?'使用黑暗仪式：获得两张关联随从；打出一张会弃掉另一张，到账后重算':
       effectKind==='find-third-copy'?'使用三个愿望：已有一对相同随从，寻找第三张并重新规划':
       sacrificeDiscover?'使用变废为宝：移除低价值友方随从，发现低一级随从并重新规划':
       sacrificeUndead?'使用咒罚符文：消灭低价值友方亡灵，随机获取亡灵牌并重新规划':
       effectKind==='unlock-zerg-tier'?`解锁等级${selected.profile.effect.tier}的异虫，观察技能变化后重新规划`:buddyDiscover?
      `花${cost}金币使用“签约新人”，从实际选项中挑选伙伴；拿到手牌后重新决定上场`:tierDiscover?
      `花${cost}金发现一个${ctx.tier}本随从`:magneticDiscover?
      `花${cost}金发现磁力机械，按实际选项再决定`:dragonDiscover?
      `花${cost}金发现龙，按实际选项再决定`:effectKind==='generate-blood-gems'?
      `花${cost}金获取2张鲜血宝石，到账后重新比较`:effectKind==='generate-random-tavern-spell'?
      `花${cost}金随机获取酒馆法术，到账后重新比较`:effectKind==='generate-pirate'?
      `花${cost}金获取海盗，到账后重新比较`:effectKind==='random-gold'?
      `花${cost}金掷骰获取1至6金，实际点数未知`:effectKind==='refresh-with-higher-tier-minions'?
      `花${cost}金刷新酒馆并提供两个高一级随从，按实际商店重新比较`:
      effectKind==='steal-random-tavern-minion-double-health'?
      `花${cost}金随机偷取酒馆随从并使其生命值翻倍，目标未知`:
      effectKind==='random-friendly-stat-buff'?randomBuff
        ?`花${cost}金使${randomBuff.recipientCount}个随机友方随从获得+${randomBuff.attack}/+${randomBuff.health}；实际目标与收益待回执`
        :`花${cost}金随机强化友方随从，实际目标和幅度待回执`:
      effectKind==='steal-whole-tavern'?`花${cost}金偷取当前酒馆所有牌，到账后重新规划`:
      effectKind==='refresh-tavern-to-spells'?`花${cost}金将酒馆刷新成法术，按实际法术重算`:
      effectKind==='copy-first-killed-next-combat'?`花${cost}金为下场战斗预备首次击杀复制，结果未知`:
      effectKind==='take-tavern-minion-as-two-two'?
      `花${cost}金将选定酒馆随从变成2/2并拿到手牌，到账后重算`:
      effectKind==='refresh-tavern-to-previous-opponent'?
      `花${cost}金将酒馆刷新为上一位对手随从的原始版，按新商店重算`:
      effectKind==='summon-and-gain-current-tier-minion-next-combat'?
      `花${cost}金预备下场战斗召唤并获取${ctx.tier}本随机随从，结果待战斗回执`:
      effectKind==='increase-gold-cap'?
      `花${cost}金提高1枚铸币上限；当前不增加金币，需在未来回合兑现`:
      effectKind==='summon-identical-friendly-copy'?`使用技能复制选定友方随从，观察新随从再重算`:
      effectKind==='make-friendly-golden'?`使用技能将选定友方随从变为金色，确认实际形态后重算；不当作三连`:
      effectKind==='tier-stat-buff'?
      `使用${cardId==='BG26_HERO_102p'?'大调颂歌':'小调颂歌'}：使选定友方随从获得+${ctx.tier}${selected.profile.effect.stat==='attack'?'攻击力':'生命值'}`:
      effectKind==='stats'?`花${cost}金强化选定随从，先按+2/+2的最低已知效果计分`:
      selected.profile?.effect?.keyword==='DIVINE_SHIELD'?
      `花${cost}金给选定友方随从圣盾`:
      '比较技能收益与购买方案'},
       {cost,utility,terminal:true,...(capInvestment?{investment:capInvestment,capacityInvestmentSource:structuredClone(e)}:{}),durationMs:secretChoice||handDiscover?5000:duration('heroPower'),
         ...(randomBuff?{randomStatBuffOptionSource:structuredClone(e)}:{}),
         ...(selected.profile?.targetPolicy==='friendly-divine-shield'?{
           validate:node=>node.board.some(unit=>unit.id===selected.target&&!unit.tags?.DIVINE_SHIELD),
         }:{}),
         ...(['generate-random-tavern-spell','generate-pirate','generate-coupled-random-minions','generate-blood-gems'].includes(effectKind)?{
           handResourceOptionSource:structuredClone(e),validate:node=>node.hand.length+handGain<=(node.handMax??ctx.handMax??10)}:{}),
         ...(effectKind==='find-third-copy'?{handResourceOptionSource:structuredClone(e),
           validate:node=>node.hand.length<(node.handMax??ctx.handMax??10)&&_reqHeroResourcePlan().thirdCopyPairs({...ctx,...node},brain.cards).length>0}:{}),
         ...(handDiscover?{discoverOptionSource:structuredClone(e)}:{}),
         ...((sacrificeDiscover||sacrificeUndead)?{
           validate:node=>node.hand.length<(node.handMax??ctx.handMax??10)&&node.board.some(unit=>unit.id===selected.target),
           apply:draft=>{draft.board=draft.board.filter(unit=>unit.id!==selected.target);},
         }:handDiscover?{validate:node=>node.hand.length<(node.handMax??ctx.handMax??10)}:{})});
  }
 const refreshActions=by('refresh'),refreshCost=ctx.refreshEntity?.tags?.COST;
 const blockedRefresh=!refreshActions.length&&refreshCost>ctx.gold?state.parser?.options?.list?.find(o=>
   o.entityId===ctx.refreshEntity.id&&['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(o.error)):null;
 if(blockedRefresh)refreshActions.push({kind:'refresh',entityId:ctx.refreshEntity.id,cardId:ctx.refreshEntity.cardId,
   optionIndex:blockedRefresh.index});
 const forecastFunding=!!blockedRefresh&&fundedAfterCurrentResources(refreshCost);
 for(const action of refreshActions){
  const candidate=require('./demon-bait-growth').candidate(ctx,action,brain.cards,duration('refresh'))
   ||((!blockedRefresh||forecastFunding)&&(require('./spare-gold-refresh').spendGrowthCandidate(ctx,action,brain.cards,
      duration('refresh'),{spendTrinketEnabled:brain.experiment?.yearSpendTrinketModel!==false,forecastFunding})
     ||require('./cheese-wheel').candidate(ctx,action,brain.cards,duration('refresh'),{forecastFunding})))
   ||!blockedRefresh&&_reqRefreshQuote().freeCreditCandidate(ctx,action,id=>brain.card(id),duration('refresh'));
  if(candidate)out.push(candidate);
 }
 const upgrades=[...by('techUp')];
 // Any modeled current income can fund this observed button, not only one
 // particular hero power. Keep its observed address and price for later
 // nodes; real node gold and fresh legal options still gate actual use.
 for(const option of options){
  const e=get(option.entityId),cost=e?.tags.COST;
  if(!upgrades.some(a=>a.entityId===option.entityId)&&/TechUp\d*_Button/.test(e?.cardId||'')
   &&['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(option.error)
   &&e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'
   &&Number.isSafeInteger(cost)&&cost>ctx.gold)
   upgrades.push({kind:'techUp',entityId:e.id,cardId:e.cardId,optionIndex:option.index});
 }
 for(const action of upgrades){
  const cost=get(action.entityId)?.tags.COST;if(!Number.isSafeInteger(cost)||cost<0)continue;
  const tempo=require('./tempo-plan'),upgradeIncome=_reqUpgradeRefund(),terms=upgradeIncome.terms(ctx,state),
   costAt=node=>upgradeIncome.quoteCost(node,action),
   refund=terms.refund,refundAt=node=>upgradeIncome.expectation(node,action,costAt(node),terms);
  const actualDamage=Number(previousCombat?.damageTaken)||0;
  const purchaseCost=brain.buyCost(state),utilityForState=node=>{
   const cost=costAt(node),economy=tempo.goldAfterUpgrade(node.gold,cost,refund,terms.capacity);
   const behind=node.tier<tempo.targetTier(ctx.round,tempo.maxTavernTier(ctx.game));
   const empty=Math.max(0,(node.boardMax??ctx.boardMax??7)-node.board.length);
   return (behind?0.6:0.15)+(cost<=1?0.6:0)-empty*0.1
    -(actualDamage>=8?0.9:0)-(node.health<=20?0.2:0)-(economy<purchaseCost?0.2:0);
  };
  const bind=node=>{
   const quote=upgradeIncome.buttonExpectation(node,action);
   return {...action,...(quote?{upgradeButtonExpected:quote}:{}),...(refund?{upgradeRefundExpected:refundAt(node)}:{}),
    reason:'比较升本收益、已知返金、场面缺口与剩余购买预算'};
  };
  add(bind(ctx),
   {cost,costForState:costAt,actionForState:bind,...(refund?{gainGold:refund,cappedHeroPurchaseRefund:true,upgradeCapacity:terms.capacity}:{}),
    // The shared transition already owns tier/payment/refund and any spend
    // trigger observation boundary. A known primary tier change can precede
    // owned actions whose result depends on the new tier; it does not reveal
    // another shop or another upgrade button/price.
    utility:utilityForState(ctx),utilityForState,terminal:false,
    validate:node=>node.tier===ctx.tier});
 }
 // A legacy refresh with a tiny positive score used to bypass the bounded
 // no-plan scouting budget and repeatedly consumed the whole turn's gold.
 if(fallback?.kind==='move')add(fallback,{cost:0,utility:0.005,terminal:true});
 if(fallback?.kind==='freeze'){
  const target=brain.lastDecisionAudit?.freezeTarget;
  const option=fallback.desiredFrozen===true&&target
   ?{kind:'retain-visible-affordable-offer',entityId:target.entityId,cardId:target.cardId,
     cost:target.cost,nextGold:target.nextGold,nextHandSlots:target.nextHandSlots}
   :fallback.desiredFrozen===false?{kind:'release-shop-without-qualified-offer'}:null;
  // Preserve the existing small shop preference. It is conditional and
  // belongs to the actual shop only. Later steps need their own fresh quote.
  if(option)add(require('./plan-commitment').freezeState.bindFreeze(fallback,state),{cost:0,utility:0,terminal:true,
   shopOption:{...option,value:0.005,actualGainConfirmed:false},
   validate:node=>!node.steps?.length});
 }
 const heldActivations=_reqHeldActivation().heldActivationCandidates({brain,ctx,state,
   prospective:purchasedBodies,durationMs:duration('activate')});
 for(const candidate of out){
  if(candidate.action.kind==='play'&&candidate.addBoard&&!candidate.terminal){
   if(require('./played-resource-growth').typedOperatingResource(ctx,candidate,brain.cards)){
    candidate.operatingTemporary=true;
    candidate.growthRouteIds=[...new Set([...(candidate.growthRouteIds||[]),'observed-typed-play-growth'])];
   }
   const held=heldActivations.find(activation=>activation.action.entityId===candidate.action.entityId);
   if(held?.deferredCurrentPrimary)candidate.operatingTemporary=true;
   else if(held)candidate.saleFollowUp={kind:'activate',entityId:candidate.action.entityId,model:'held-activate-current-primary',optional:true};
  }
 }
 out.push(...heldActivations);
 out.push(...require('./season15/activation').deploymentCandidates({brain,ctx,candidates:out,durationMs:duration('activate')}));
 out.push(...require('./season15/activation').rearmedSovereignCandidates({brain,ctx,durationMs:duration('activate')}));
 out.push(..._reqHeldActivation().purchasedTargetCandidates({brain,ctx,state,candidates:out,durationMs:duration('activate'),heroDurationMs:duration('heroPower')}));
 out.push(..._reqHeroCurrentStats().deploymentTargetCandidates({brain,ctx,candidates:out,durationMs:duration('heroPower')}));
 out.push(..._reqShudderwockReplay().deploymentTargetCandidates({brain,ctx,state,candidates:out,durationMs:duration('heroPower')}));
 out.push(..._reqHeldActivation().deploymentTargetCandidates({brain,ctx,candidates:out,durationMs:duration('activate'),forecastBudget}));
 out.push(..._reqSpellSpecialists().randomBoardBuff.deploymentCandidates({brain,ctx,candidates:out,durationMs:duration('heroPower')}));
 out.push(..._reqGuideSpellGrowth().deploymentTargetCandidates({brain,ctx,candidates:out,durationMs:duration('play'),forecastBudget}));
 out.push(..._reqGoldenHammer().deploymentTargetCandidates({brain,ctx,candidates:out,durationMs:duration('play')}));
 for(const candidate of out.filter(c=>c.action.kind==='buy')){
  const quests=require('./quest-growth-models'),model=quests.purchaseBoardGrowth,previous=candidate.actionForState,
   bind=node=>{
    const {questPurchaseGrowthExpected:old,cheapPurchaseGrowthExpected:prior,...action}=previous?.(node)??candidate.action,
     expected=model.inspect(node,action,candidate.cost,brain.cards),
     cheap=node.clientBuild===260747?quests.currentCheapPurchaseGrowth().inspect(node,action,brain.cards):null;
    return {...action,...(expected?.status==='known'?{questPurchaseGrowthExpected:expected}:{}),
     ...(cheap?.status==='known'?{cheapPurchaseGrowthExpected:cheap}:{})};
   },action=bind(ctx);
  if(action.questPurchaseGrowthExpected||action.cheapPurchaseGrowthExpected){candidate.action=action;candidate.actionForState=bind;}
 }
 for(const candidate of out.filter(c=>c.action.kind==='sell')){
  const model=require('./quest-growth-models').saleShopGrowth,quest=model.inspect(ctx,candidate.action.entityId,brain.cards);
  if(quest?.status==='known'){
   candidate.action={...candidate.action,questSaleGrowthExpected:quest};
   const previous=candidate.actionForState;
   candidate.actionForState=node=>({... (previous?.(node)??candidate.action),
    questSaleGrowthExpected:model.inspect(node,candidate.action.entityId,brain.cards)});
   candidate.growthRouteIds=[...new Set([...(candidate.growthRouteIds||[]),'observed-sale-shop-growth'])];
  }
  const hats=require('./deryl-hat-sale').inspect(ctx,candidate.action.entityId,brain.cards);
  if(hats?.status==='known'){
   candidate.action={...candidate.action,derylHatSaleExpected:hats};
   candidate.growthRouteIds=[...new Set([...(candidate.growthRouteIds||[]),'observed-hat-sale'])];
  }
 }
 out.push(...require('./held-growth').heldGrowthCandidates({brain,ctx,state,legal,candidates:out,
   durationMs:duration('play')}));
 // D01 (DIRECTOR-REVIEW / DIRECTOR-ROUTE-EVIDENCE): candidateRoutePriority is a
 // DIAGNOSTIC / ORDERING HINT only. It is deliberately NOT accumulated into
 // candidate.utility. Route value is owned by the stage-aware
 // brain.routePurchaseBonus (applied at purchase, recruit-candidates.js:602) plus
 // the real terminal/growth evaluation, so the same missing core can no longer
 // 刷 a fixed route hint on every buy/play/sell or on a repeat purchase. The
 // tag is retained for downstream inspection and provenance.
 if(ctx.winCondition){
  const {candidateRoutePriority}=require('./win-condition');
  for(const candidate of out){
   const priority=candidateRoutePriority(candidate,ctx.winCondition);
   if(priority>0)candidate.routePriority=priority;
  }
 }
 // Online critique prior: reweight a family only within a bounded band.
 if(ctx.critiqueWeights){
  const {applyCritiqueToCandidate}=require('./critique-prior');
  for(const candidate of out){
   const bonus=applyCritiqueToCandidate(candidate,ctx.critiqueWeights);
   if(bonus){candidate.critiqueWeight=bonus;
    candidate.utility=(candidate.utility??0)+bonus;}
  }
 }
 out.push(...require('./activation-gem-payout').setupMoves({ctx,legal,candidates:out,durationMs:duration('move')}));
 if(brain.experiment?.engineLifecycle&&brain.experiment.endTurnStrategy!==false){
  const existing=new Set(out.filter(c=>c.action.kind==='move').map(c=>`${c.action.entityId}:${c.action.position}`));
  const moves=require('./board-order').leftmostEndTurnMoves({ctx,legal,cards:brain.cards,durationMs:duration('move')});
  out.push(...moves.filter(c=>!existing.has(`${c.action.entityId}:${c.action.position}`)));
 }
 const third=require('./find-third-copy');
 for(let i=out.length-1;i>=0;i--)if(out[i].action.kind==='heroPower'&&out[i].action.cardId===third.ID){
  const bound=third.bindCandidate(out[i],ctx,get(out[i].action.entityId),brain.cards);
  if(bound)out[i]=bound;else out.splice(i,1);
 }
 const triple=_reqTripleReward();
 const preflight=require('./spell-action-preflight');
 let preflightRuntimeContext,preflightRuntimeResolved=false;
 const getRuntimeContext=()=>{
  if(!preflightRuntimeResolved){
   preflightRuntimeContext=_reqSpellRuntimeContext().fromState(state,id=>brain.card(id));
   preflightRuntimeResolved=true;
  }
  return preflightRuntimeContext;
 };
 const decorated=out.filter(({action})=>action.kind!=='play'||!ctx.unavailableRecruitPlays?.includes(action.entityId))
    .map(candidate=>triple.decorateTripleCandidate(candidate,{ctx,cards:brain.cards,
   legacyTripleUtility:candidate.action.kind==='buy'&&copyAcquisition(ctx.shop.find(e=>e.id===candidate.action.entityId),ctx,brain.cards).completes
    ?(ctx.heroCardId==='BG34_HERO_002'?.7:1.4):0})).filter(Boolean)
    .map(candidate=>_reqHealthPurchase().decorate(candidate,{ctx,brain,legal})).filter(Boolean)
    .map(candidate=>_reqRefreshQuote().decorate(candidate,ctx,id=>brain.card(id)))
    .map(candidate=>require('./sale-reward-counter').decorate(candidate,ctx,brain.cards))
    .map(candidate=>require('./purchase-trinket-resources').decorate(candidate,ctx,brain.cards))
    .map(candidate=>require('./purchase-trinket-outcomes').decorate(candidate,ctx,brain.cards))
    .map(candidate=>require('./weaver-play-growth').decorateAshenPurchase(candidate,ctx,brain.cards))
    .map(candidate=>require('./scheduled-trinket-income').decorateSale(candidate,ctx,brain.cards))
    .map(candidate=>_reqDeferredGoldPrimary().decorate(candidate,ctx,brain.cards))
    .map(candidate=>_reqActivationRandomResource().decorate(candidate,ctx))
    .map(candidate=>_reqBattlecryResource().decoratePlay(candidate,ctx,brain.cards))
    .map(candidate=>_reqTaughtSpellBattlecry().bindCandidate(candidate,ctx,brain,{diagnostics:generationDiagnostics,forecastBudget}))
    .filter(({action})=>action.kind!=='play'||!maw.IDS.has(action.cardId)||action.mawCasterExpected
     ||legal.some(group=>group.kind==='play'&&group.entityId===action.entityId&&!(group.targets||[]).length))
    .filter(({action})=>action.kind!=='play'||!graverobber.IDS.has(action.cardId)||action.graverobberExpected
     ||legal.some(group=>group.kind==='play'&&group.entityId===action.entityId&&!(group.targets||[]).length))
    .filter(({action})=>action.kind!=='play'||!clunkerJunker.supported(ctx,action.cardId)||action.clunkerJunkerExpected
     ||legal.some(group=>group.kind==='play'&&group.entityId===action.entityId&&!(group.targets||[]).length))
    .map(candidate=>require('../data/current-spellcraft').decorateKeywordTransfer(candidate,ctx))
    .filter(candidate=>{
      const action=candidate.action;
      const group=legal.find(a=>a.kind===action.kind&&a.entityId===action.entityId
       &&(action.buyerId==null||a.buyerId===action.buyerId)
       &&(action.optionIndex==null||a.optionIndex===action.optionIndex));
      if(!require('../actions').isExcludedVariant(candidate.action,group))return true;
      generationDiagnostics.push({action:candidate.action,reason:'INPUT_VARIANT_QUARANTINED',scope:'current-state'});return false;
    })
    .map(candidate=>preflight.decorateTerminalCandidate(candidate,{ctx,state,brain,diagnostics:generationDiagnostics,getRuntimeContext,bannerCache})).filter(Boolean)
    .map(candidate=>require('./tomb-turning').decorate(candidate,ctx))
    .map(candidate=>require('./action-timing').decorate(candidate,brain));
 // DIRECTOR-D11: ONE decoration point for every producer (add(), quilboar,
 // magnetic merge, held activations, held growth, fallback). Those builders
 // bypass add() and can consume/deploy/transform, so attaching Φ only inside
 // add() left them uncounted and broke path conservation.
 const sharedRoutePotentialAt=routeAnchor?stateCtx=>brain.routePotential(stateCtx,routeAnchor):null;
 if(sharedRoutePotentialAt)for(const candidate of decorated)
  candidate.routePotentialAt=sharedRoutePotentialAt;
 _reqHealthPurchase().priceCoinFollowUp(decorated,ctx,brain);
 Object.defineProperty(decorated,'generationDiagnostics',{value:generationDiagnostics});
 return decorated;
}
module.exports={buildRecruitCandidates,rankDiscardTargets};
