'use strict';
const _reqHeroResourcePlan = () => require('./hero-resource-plan');
const powerActivity=require('../data/current-hero-power');

const {chooseTarget}=require('./targets');
const {effectProfile,withObservedBuffAmounts}=require('../data/effects');
const {copyEligibility}=require('./copy-eligibility');
const {baseCard}=require('./stats');
const {POWER_ID}=require('./secret-power');

function openingGoldenPowerReserved(ctx,target,brain){
 if(!(ctx.round<6))return false;
 const risk=ctx.survivalRisk??require('./survival-risk').survivalRisk({
  health:ctx.rawHealth??ctx.health,armor:ctx.rawHealth==null?0:ctx.armor,
  previousCombat:ctx.previousCombat??brain.lastDecisionAudit?.previousCombat,
  round:ctx.round,gameId:ctx.gameId});
 if(risk.emergencySurvival)return false;
 const unit=ctx.board.find(unit=>(unit.entityId??unit.id)===target);
 return !unit||(brain.cardTier?brain.cardTier(unit):Number(unit.tier||0))<4;
}

// One owner for the existing recruit utility and its state-dependent gates.
// An offered choice is only a conditional opportunity: this function creates
// neither legal actions nor targets, received cards, stats or spendable gold.
function assessHeroPowerOpportunity({cardId,profile=null,sourceEntity=null,target,ctx,brain,cost,
 state=null,scope='offered-choice'}={}){
 const offered=scope==='offered-choice',e=sourceEntity;
 const result={applicable:false,known:true,value:0,utility:0,handGain:0,handDiscover:false,
  unknown:[],conditions:['observe-selected-power-and-fresh-options-before-use'],scope};
 const blocked=(reason,unknown=false)=>({...result,known:!unknown,reason,
  unknown:unknown?[reason]:[],conditions:[...result.conditions,reason]});
 if(!ctx||!brain)return blocked('current-context-unobserved',true);
 const catalogHeroPowers={
  TB_BaconShop_HP_081:63600,
  BG27_Anomaly_805t:108849,
  BG28_HERO_400p2:105395,
  TB_BaconShop_HP_017:57957,
  TB_BaconShop_HP_050:60373,
  BG31_Anomaly_117t:118677,
  BG25_HERO_103p:98728,
 };
 if(Object.hasOwn(catalogHeroPowers,cardId)){
  const card=brain.card?.(cardId)??brain.cards?.getCard?.(cardId,false);
  const season=require('../data/season-card-data').seasonCardData(card?.clientBuild);
  const fact=(season?.catalog.records??require('../data/card-catalog.json').records)[cardId];
  const clean=s=>String(s||'').replace(/<[^>]*>|\s/g,'');
  if(!card||card.id!==cardId||card.dbfId!==catalogHeroPowers[cardId]||String(card.type||'').toUpperCase()!=='HERO_POWER'
   ||String(card.set||'').toUpperCase()!=='BATTLEGROUNDS'||!fact||clean(card.text)!==clean(fact.printed.templateText??fact.printed.text)){
   return blocked('effect-profile-unbound',true);
  }
  if(cardId==='BG25_HERO_103p'){
   if(ctx.timewarpFutureFunding!==true)return blocked('effect-profile-unbound',true);
   const active=(ctx.board||[]).filter(u=>!u?.tags?.DORMANT&&!u?.dormant);
   const drCount=active.filter(u=>u?.tags?.DEATHRATTLE||u?.tags?.REBORN||brain.card?.(u?.cardId)?.mechanics?.some(m=>m==='DEATHRATTLE'||m==='REBORN')).length;
   const val=Number((0.35+Math.min(2,drCount)*0.55+(active.length?0.25:0)).toFixed(8));
   return {...result,applicable:true,known:true,cost:0,costBasis:'printed-conditional-starting-cost',
    value:val,utility:val,reason:'timewarp-offered-resummon-opportunity',
    unknown:['future-combat-board-space-and-target-selection-unverified']};
  }
  if(cardId==='TB_BaconShop_HP_081'||cardId==='BG27_Anomaly_805t'){
   return {...blocked('opponent-combat-winner-prediction-unverified',true),missingFields:['next-combat-pair-matchup-observation']};
  }
  if(cardId==='BG28_HERO_400p2'){
   const cd=e?.tags?.TAG_SCRIPT_DATA_NUM_1;
   if((Number.isSafeInteger(cd)&&cd>0)||e?.tags?.EXHAUSTED===1||powerActivity.disabled(e)===true){
    return blocked('current-power-cooldown-active');
   }
   return blocked('snake-eyes-cooldown-unobserved',true);
  }
  const activeBoard=(ctx.board||[]).filter(u=>!u?.tags?.DORMANT&&!u?.dormant);
  if(cardId==='TB_BaconShop_HP_017'){
   if(!Number.isFinite(ctx.gold)||ctx.gold<1)return blocked('current-gold-insufficient');
   if(!activeBoard.length)return blocked('current-friendly-board-required');
   const val=Number((Math.min(7,activeBoard.length)*0.14).toFixed(8));
   return {...result,applicable:true,known:true,cost:1,costBasis:'printed-conditional-starting-cost',
    value:val,utility:val,reason:'next-combat-murloc-deathrattle-opportunity',
    unknown:['combat-board-space-and-death-order-unobserved']};
  }
  if(cardId==='TB_BaconShop_HP_050'){
   if(activeBoard.length<2)return blocked('current-adjacent-friendly-board-required');
   return blocked('friendly-removal-adjacent-buff-target-policy-unverified',true);
  }
  if(cardId==='BG31_Anomaly_117t'){
   const hasVisibleTarget=[...(ctx.board||[]),...(ctx.shop||[])].some(u=>u?.tags?.CARDTYPE==='MINION'
    ||(brain.card?.(u?.cardId)??brain.cards?.getCard?.(u?.cardId,false))?.type==='Minion');
   if(!hasVisibleTarget)return blocked('current-target-unavailable');
   return blocked('pool-removal-target-value-unverified',true);
  }
 }
 profile=profile||withObservedBuffAmounts(effectProfile(cardId,brain.cards),e);
 if(!profile||profile.executionReady===false)return blocked('effect-profile-unbound',true);
 const effectKind=profile.effect?.kind;
 const dedicated=['scheduled-friendly-resummon','choose-combat-invocation','random-same-tier-card-replacement','steal-tavern-card-for-health',
  'growing-end-turn-buff','gain-gold','summon-identical-friendly-copy','copy-last-tavern-spell'];
 if(offered&&dedicated.includes(effectKind)&&cardId!=='TB_BaconShop_HP_104'
  &&!(cardId==='BG31_HERO_005p'&&ctx.timewarpFutureFunding===true)){
  if(cardId==='TB_BaconShop_HP_076'){
   if(e?.cardId===cardId&&e.tags?.EXHAUSTED===1&&require('../data/current-visible-state').currentTag(e,'EXHAUSTED'))
    return blocked('current-power-exhausted');
   return {...blocked('kragg-current-income-and-unused-state-required',true),
   missingFields:['observed-current-power-counter','observed-once-per-game-unused-state',
    'actual-current-power-option','actual-recruit-time-and-economic-cashout-window'],
   conditions:[...result.conditions,'observe-live-counter-and-once-per-game-availability-before-cashout'],
   unknown:['kragg-current-income-and-unused-state-required','future-kragg-growth-and-cashout-unpriced']};
  }
  return blocked('dedicated-current-source-model-required',true);
 }
 const offer=offered&&ctx.choiceOfferState?.status==='bound'&&ctx.choiceOfferState.cardId===cardId?ctx.choiceOfferState:null;
 if(offer?.cost.present){
  if(!Number.isSafeInteger(offer.cost.value)||offer.cost.value<0)return blocked('current-offer-use-cost-unobserved',true);
  cost=offer.cost.value;result.costBasis='observed-current-offer-use-cost';
 }else if(!Number.isFinite(cost)){
  if(Number.isFinite(e?.tags?.COST)){cost=Math.max(0,e.tags.COST);result.costBasis='observed-current-cost';}
  else if(Number.isFinite(profile.resources?.gold)){cost=profile.resources.gold;result.costBasis='modeled-cost';}
  else if(offered){
   const printed=brain.card?.(cardId)?.cost;
   if(Number.isInteger(printed)&&printed>=0){cost=printed;result.costBasis='printed-conditional-starting-cost';}
  }
 }else result.costBasis=offered?'provided-conditional-cost':'provided-current-cost';
 if(!Number.isFinite(cost)||cost<0)return blocked('power-cost-unobserved',true);
 result.cost=cost;
 if(offered){
  if(!Number.isFinite(ctx.gold))return blocked('current-gold-unobserved',true);
  if(cost>ctx.gold)return blocked('current-gold-insufficient');
  if(cardId==='BG31_HERO_005p'&&ctx.timewarpFutureFunding===true){
   const active=(ctx.board||[]).filter(u=>!u?.tags?.DORMANT&&!u?.dormant);
   const bestBody=active.reduce((best,u)=>Math.max(best,(Number(u?.tags?.ATK??u?.attack??0)||0)+(Number(u?.tags?.HEALTH??u?.health??0)||0)),0);
   const val=Number((0.45+Math.min(2.2,bestBody/25)).toFixed(8));
   return {...result,applicable:true,value:val,utility:val,effectKind,
    components:[{component:'timewarp-offered-identical-copy-opportunity',value:val,bestBody,
     basis:'conditional-once-per-game-friendly-copy-prior',scope:'conditional-future'}],
    unknown:['future-copy-target-and-board-space-unverified'],reason:'timewarp-offered-zerek-copy-opportunity'};
  }
  if(cardId==='TB_BaconShop_HP_104'&&effectKind==='growing-end-turn-buff'){
   if(ctx.choiceLifetimeTurns===0)return blocked('choice-lifetime-expired');
   const model=require('./cthun-growth'),current=require('../data/current-visible-state');
   if(offer){
    const repeats=offer.slots?.[0]?.value;
    if(!Number.isSafeInteger(repeats)||repeats<0||repeats>=Number.MAX_SAFE_INTEGER)
     return {...blocked('cthun-offer-repeat-count-unobserved',true),missingFields:['observed-offered-repeat-count']};
    if(!model.hasCurrentBoard(ctx.board,ctx.playerId))return blocked('cthun-current-friendly-board-required');
    const applications=repeats+1,utility=model.growthOpportunity(applications);
    return {...result,applicable:true,value:utility,utility,effectKind,
     components:[{component:'offered-delayed-cthun-opportunity',value:utility,applications,
      basis:'observed-offer-repeat-and-shared-cthun-linear-stat-prior',scope:'conditional-current-end-of-turn'}],
     conditions:[...result.conditions,'observe-selected-power-availability-and-actual-cost',
      'activate-before-this-turn-ends','retain-current-friendly-bodies-until-end-of-turn',
      'observe-server-selected-end-of-turn-allocation'],
     unknown:['selected-power-activation-availability','end-of-turn-recipients-and-order','future-cthun-repeat-growth-and-activations-unpriced'],
     reason:'observed-offer-cthun-delayed-opportunity'};
   }
   const sources=(ctx.heroPowers||[]).filter(power=>power.cardId===cardId
    &&power.id===(e?.id??e?.entityId));
   if(sources.length!==1)return {...blocked('cthun-current-source-and-repeat-count-required',true),
    missingFields:['actual-current-owned-power','observed-current-repeat-count','current-activation-availability']};
   const source=sources[0],repeats=require('../data/observed-counters').observedScriptCounters(source).scriptDataNum1;
   if(source.tags?.EXHAUSTED===1&&current.currentTag(source,'EXHAUSTED'))return blocked('current-power-exhausted');
   if(powerActivity.disabled(source)===true)return blocked('current-power-deactivated');
   const runtime=model.runtime(source,brain.cards);
   if(!runtime||runtime.controller!==ctx.playerId||runtime.repeats!==repeats
    ||runtime.cost!==cost
    ||source.tags.EXHAUSTED!==0||!['COST','HAS_ACTIVATE_POWER','END_OF_TURN_TRIGGER','EXHAUSTED'].every(key=>current.currentTag(source,key)))
    return {...blocked('cthun-current-repeat-or-availability-unobserved',true),
     missingFields:['observed-current-repeat-count','observed-current-cost','current-activation-availability']};
   if(!model.hasCurrentBoard(ctx.board,runtime.controller))return blocked('cthun-current-friendly-board-required');
   const utility=model.growthOpportunity(runtime.applications);
   return {...result,applicable:true,value:utility,utility,effectKind,
    components:[{component:'current-delayed-cthun-opportunity',value:utility,applications:runtime.applications,
     basis:'shared-cthun-current-body-linear-stat-prior',scope:'current-end-of-turn'}],
    conditions:[...result.conditions,'activate-before-this-turn-ends','retain-current-friendly-bodies-until-end-of-turn',
     'observe-server-selected-end-of-turn-allocation'],
    unknown:['end-of-turn-recipients-and-order','future-cthun-repeat-growth-and-activations-unpriced'],
    reason:'existing-cthun-delayed-opportunity'};
  }
  if(cardId==='BG32_HERO_001p'&&effectKind==='increase-gold-cap'){
   if(ctx.choiceLifetimeTurns===0)return blocked('choice-lifetime-expired');
   if(!Number.isSafeInteger(ctx.round)||ctx.round<1||!Number.isFinite(ctx.health))
    return {...blocked('capacity-current-horizon-unobserved',true),missingFields:['current-round','current-health']};
   if(e?.tags?.EXHAUSTED===1)return blocked('current-power-exhausted');
   const definition=brain.card?.(cardId);
   if(definition?.id!==cardId||definition.dbfId!==116921||definition.set!=='Battlegrounds'||definition.type!=='Hero_power'
    ||String(definition.text||'').replace(/<[^>]*>|\s/g,'')!=='你的铸币上限提高1枚。'||profile.effect.amount!==1)
    return blocked('capacity-current-definition-unbound',true);
   const investment=require('./economy-investment').capacityInvestment(ctx,{amount:profile.effect.amount,cost});
   if(!investment)return blocked('current-capacity-investment-window-unavailable');
   return {...result,applicable:true,value:investment.utility,utility:investment.utility,goldPaymentValue:investment.goldPaymentValue,effectKind,
    components:[{component:'capacity-investment-opportunity',value:investment.utility,
     conditionalWindow:investment.conditionalWindow,basis:investment.basis,scope:'conditional-future-income'}],
    conditions:[...result.conditions,'activate-with-current-gold-before-power-expires',...investment.conditions],
    unknown:['actual-future-income-and-purchases','future-activations-unpriced'],
    reason:'existing-capacity-investment-opportunity'};
  }
  // These are observed entities, not a game legal-target list. The existing
  // target policy supplies a read-only feasibility check; its selection never
  // leaves this function or authorizes execution.
  {
   const targets=['none','secret-choice'].includes(profile.targetType)?[]
    :target!=null?[target]:[...(ctx.board||[]),...(ctx.shop||[])].map(unit=>unit.id??unit.entityId).filter(id=>id!=null);
   const selected=chooseTarget({cardId,sourceEntity:e,targets,ctx,brain});
   if(!selected.supported)return blocked(selected.reason||'current-target-unavailable');
   target=selected.target;
   profile=selected.profile||profile;
  }
  if(profile.targetType!=='none'&&profile.targetType!=='secret-choice'&&target==null)
   return blocked('current-target-unavailable');
 }
 if(cardId==='BG20_HERO_283p')return {...result,applicable:true,value:.45,utility:.45,effectKind,
  reason:'existing-flight-route-policy-option',conditions:[...result.conditions,
   'observe-actual-route-choices','complete-chosen-flight','observe-actual-reward']};
 if(cardId==='BG31_HERO_006p'){
  const spells=ctx.shop.filter(card=>card.tags.CARDTYPE==='BATTLEGROUND_SPELL'
   &&Number.isFinite(card.tags.COST)&&card.tags.COST>0);
  const useful=spells.filter(card=>require('./spell-purchase').assessSpellPurchase(card,ctx,brain,
   Math.max(0,card.tags.COST-1)).worth);
  const discountCoin=spells.some(card=>card.cardId==='BG28_810'&&card.tags.COST===1),discountUseful=useful.length>0;
  const utility=_reqHeroResourcePlan().spellDiscountPrior(discountCoin,discountUseful);
  return {...result,applicable:true,value:utility,utility,effectKind,discountCoin,discountUseful,
   reason:'existing-next-spell-discount-opportunity',conditions:[...result.conditions,
    'observe-next-spell-discount-and-actual-purchase']};
 }
 const selected={profile,target};
 const secretChoice=cardId===POWER_ID;
 const tierDiscover=cardId==='TB_BaconShop_HP_047';
 const buddyDiscover=effectKind==='discover-buddy';
 const magneticDiscover=effectKind==='discover-magnetic-mech';
 const dragonDiscover=effectKind==='discover-dragon';
 // Preserve Reno's opening reservation, including the entityId snapshot form.
 if(effectKind==='make-friendly-golden'&&openingGoldenPowerReserved(ctx,target,brain))
  return blocked('reserve-once-per-game-power-for-engine');
 const newDiscover=['discover-opponent-original','discover-last-combat-death',
  'discover-current-tribe-minion'].includes(effectKind);
 const sacrificeDiscover=effectKind==='remove-for-lower-tier-discover';
 const sacrificeUndead=effectKind==='destroy-undead-for-undead';
 const handDiscover=tierDiscover||buddyDiscover||magneticDiscover||dragonDiscover
  ||newDiscover||sacrificeDiscover;
 const gemPower=effectKind==='generate-blood-gems',resourcePlan=_reqHeroResourcePlan(),
  gemQuantity=gemPower?resourcePlan.generatedResourceQuantity(effectKind,ctx,
   id=>brain.card?.(id)??brain.cards?.getCard?.(id,false)):null;
 if(gemPower&&!gemQuantity)return blocked('current-blood-gem-copy-source-unobserved',true);
 let handGain=gemPower?gemQuantity.requestedCount
  :['generate-random-tavern-spell','generate-pirate','generate-lantern-light',
   'steal-random-tavern-minion-double-health','take-tavern-minion-as-two-two','find-third-copy',
   'destroy-undead-for-undead','deferred-hand-card'].includes(effectKind)?1
   :effectKind==='generate-coupled-random-minions'?2:0;
 const currentHandMax=Number.isSafeInteger(ctx.handMax)?ctx.handMax:10,
  requestedHandGain=handGain,partialGeneration=['generate-blood-gems','generate-coupled-random-minions'].includes(effectKind);
 if(partialGeneration)handGain=Math.min(handGain,Math.max(0,currentHandMax-ctx.hand.length));
 Object.assign(result,{handGain,handDiscover,...(partialGeneration?{requestedHandGain,burnedCount:requestedHandGain-handGain}:{}),
  ...(gemQuantity?.bloodGemCopies?{bloodGemCopies:gemQuantity.bloodGemCopies}:{})});
 if(partialGeneration&&!handGain)return blocked('current-hand-capacity-insufficient');
 if((handDiscover||handGain)&&ctx.hand.length+handGain+(handDiscover?1:0)>currentHandMax)
  return blocked('current-hand-capacity-insufficient');
 const digRemaining=offer?offer.slots?.[0]?.value:e?.tags?.TAG_SCRIPT_DATA_NUM_1;
 if(effectKind==='dig-for-golden-minion'){
  if(!Number.isInteger(digRemaining)||digRemaining<0||digRemaining>4)return blocked('dig-counter-unobserved',true);
  if(digRemaining<=1&&ctx.hand.length>=currentHandMax)return blocked('current-hand-capacity-insufficient');
 }
 if(effectKind==='find-third-copy'){
  const counts=new Map();
  for(const card of [...ctx.board,...ctx.hand]){
   if(!copyEligibility(card,brain.cards).eligible)continue;
   const id=baseCard(card.cardId);counts.set(id,(counts.get(id)||0)+1);
  }
  if(![...counts.values()].some(count=>count>=2))return blocked('ordinary-pair-required');
 }
 if((sacrificeDiscover||sacrificeUndead)&&!ctx.board.some(unit=>unit.id===target))
  return blocked('current-sacrifice-target-unavailable');
 if(effectKind==='steal-random-tavern-minion-double-health'&&!ctx.shop.some(card=>card.tags.CARDTYPE==='MINION'))
  return blocked('current-tavern-minion-required');
 if(effectKind==='random-friendly-stat-buff'&&!ctx.board.length)return blocked('current-friendly-board-required');
 if(effectKind==='steal-whole-tavern'&&(ctx.shop.length===0||ctx.hand.length>=currentHandMax))
  return blocked('current-tavern-or-hand-capacity-insufficient');
 if(['copy-first-killed-next-combat','summon-and-gain-current-tier-minion-next-combat'].includes(effectKind)){
  const handMax=Number.isSafeInteger(ctx.handMax)?ctx.handMax:null,
   boardMax=Number.isSafeInteger(ctx.boardMax)?ctx.boardMax:null;
  result.deferredCapacity={timing:'next-combat',handCount:ctx.hand.length,handMax,
   handFull:handMax===null?null:ctx.hand.length>=handMax,
   ...(effectKind==='summon-and-gain-current-tier-minion-next-combat'?{
    boardCount:ctx.board.length,boardMax,boardFull:boardMax===null?null:ctx.board.length>=boardMax}:{}),
   scope:'current capacity risk; scheduling creates no resource; reprice at final recruit state'};
 }
 const capInvestment=effectKind==='increase-gold-cap'&&brain.experiment?.sevenPillars===true
  &&brain.experiment.heroPlanning!==false
  ?require('./economy-investment').cenariusInvestment({entity:e,ctx,cardFor:id=>brain.card(id)}):null;
 if(effectKind==='increase-gold-cap'&&(brain.experiment?.sevenPillars===true
  &&brain.experiment.heroPlanning!==false?!capInvestment:ctx.round>7||ctx.board.length<3||ctx.health<=20))
  return blocked('current-capacity-investment-window-unavailable');
 const refreshKinds=['refresh-tavern-to-previous-opponent','refresh-tavern-to-spells','refresh-with-higher-tier-minions'];
 if(offered&&refreshKinds.includes(effectKind)&&ctx.shop.some(card=>card.tags.CARDTYPE==='MINION')
  &&!Number.isFinite(ctx.buyCost)&&!state)return blocked('current-purchase-cost-unobserved',true);
 const shopHasWorthwhileMinion=()=>ctx.shop.some(card=>{
  if(card.tags.CARDTYPE!=='MINION')return false;
  if(!offered&&Array.isArray(ctx.legal)&&ctx.legal.length>0
    &&!ctx.legal.some(a=>(a.kind==='buy'&&a.entityId===(card.id??card.entityId))||a.kind==='sell'||a.kind==='freeze'))return false;
  const quote=require('./health-purchase').selectionQuote(card,ctx,{cardFor:id=>brain.card(id),goldBudget:ctx.gold});
  // Do not erase an attainable card just because selling might be needed.
  // But when current legal actions contain no sale, an unaffordable gold
  // purchase cannot by itself suppress a useful refresh.
  if(quote.known&&!quote.allowed&&quote.currency==='gold'&&Array.isArray(ctx.legal)
    &&!ctx.legal.some(a=>a.kind==='sell'))return false;
  const cost=quote.known?quote.goldCost:offered&&Number.isFinite(ctx.buyCost)?ctx.buyCost:brain.buyCost(state);
  return brain.purchaseAssessment(card,ctx,cost).value>=1.5;
 });
 const shopHasReservedTarget=()=>!!brain.freezePlan&&ctx.shop.some(card=>
  (card.id??card.entityId)===brain.freezePlan.entityId&&card.cardId===brain.freezePlan.cardId);
 if(effectKind==='refresh-tavern-to-previous-opponent'
  &&(shopHasReservedTarget()||shopHasWorthwhileMinion()))
  return blocked('current-shop-retention-preferred');
 if(effectKind==='refresh-tavern-to-spells'&&shopHasWorthwhileMinion())return blocked('current-shop-retention-preferred');
 if(effectKind==='refresh-with-higher-tier-minions'
  &&(shopHasReservedTarget()||shopHasWorthwhileMinion()))
  return blocked('current-shop-retention-preferred');
 const randomBuff=effectKind==='random-friendly-stat-buff'
  ?_reqHeroResourcePlan().randomBoardBuffOption(e,ctx,brain.cards):null;
 if(offered&&effectKind==='random-friendly-stat-buff'&&!randomBuff)return blocked('random-buff-parameters-unobserved',true);
 // Fallback utility in the action path remains unchanged. Offered unknown
 // effects never inherit it merely because a profile exists.
 const pricedKinds=new Set(['choose-battlegrounds-secret','discover-opponent-original','discover-last-combat-death',
  'discover-current-tribe-minion','generate-coupled-random-minions','find-third-copy',
  'remove-for-lower-tier-discover','destroy-undead-for-undead','unlock-zerg-tier','dig-for-golden-minion',
  'discover-buddy','discover-current-tier-minion','discover-magnetic-mech','discover-dragon','generate-blood-gems',
  'generate-random-tavern-spell','generate-pirate','generate-lantern-light','random-gold','refresh-with-higher-tier-minions',
  'steal-random-tavern-minion-double-health','random-friendly-stat-buff','steal-whole-tavern',
  'refresh-tavern-to-spells','copy-first-killed-next-combat','take-tavern-minion-as-two-two',
  'refresh-tavern-to-previous-opponent','summon-and-gain-current-tier-minion-next-combat',
  'increase-gold-cap','summon-identical-friendly-copy','make-friendly-golden','tier-stat-buff','stats','keyword',
  'deferred-hand-card','delayed-random-projectile']);
 if(offered&&!pricedKinds.has(effectKind))return blocked('shared-utility-unmodeled',true);
 const stockTarget=['take-tavern-minion-as-two-two','deferred-hand-card'].includes(effectKind)?ctx.shop.find(e=>e.id===selected.target):null,
  stockTargetValue=stockTarget?brain.cardValue(effectKind==='take-tavern-minion-as-two-two'
   ?{...stockTarget,tags:{...stockTarget.tags,ATK:2,HEALTH:2,DAMAGE:0}}:stockTarget,ctx):null;
 const utilityForCost=cost=>secretChoice?0.55:newDiscover?Math.max(0.15,0.65-0.1*cost)
  :effectKind==='generate-coupled-random-minions'?0.5*handGain/2
  :effectKind==='find-third-copy'?1.1
  :sacrificeDiscover?0.62
  :sacrificeUndead?0.52
  :effectKind==='unlock-zerg-tier'?_reqHeroResourcePlan().zergUnlockPrior(cost)
  :effectKind==='dig-for-golden-minion'?
   (digRemaining===0?1.3:0.25+0.12*(4-digRemaining))
  :buddyDiscover?Math.max(0,0.7-0.08*cost):tierDiscover?
   Math.max(0,0.4+0.18*ctx.tier-0.12*cost):magneticDiscover||dragonDiscover?
   Math.max(0,0.5-0.08*cost):effectKind==='generate-blood-gems'?
   resourcePlan.generatedResourceValue(effectKind,ctx,handGain,{contract:true}).quantityValue:effectKind==='generate-random-tavern-spell'?0.38
  :effectKind==='generate-pirate'?0.42
  :effectKind==='generate-lantern-light'?_reqHeroResourcePlan().generatedResourcePolicy(effectKind).value
  :effectKind==='random-gold'?_reqHeroResourcePlan().randomGoldPrior(ctx.gold)
  :effectKind==='refresh-with-higher-tier-minions'?_reqHeroResourcePlan().refreshPriors[effectKind]
  :effectKind==='steal-random-tavern-minion-double-health'?_reqHeroResourcePlan().heroStockPrior(effectKind,1)
  :effectKind==='random-friendly-stat-buff'?(randomBuff?.value??0.28)
  :effectKind==='steal-whole-tavern'?_reqHeroResourcePlan().heroStockPrior(effectKind,Math.min(ctx.shop.length,currentHandMax-ctx.hand.length))
  :effectKind==='refresh-tavern-to-spells'?_reqHeroResourcePlan().refreshPriors[effectKind]
  :effectKind==='copy-first-killed-next-combat'?0.18
  :effectKind==='take-tavern-minion-as-two-two'?_reqHeroResourcePlan().heroStockPrior(effectKind,1,stockTargetValue)
  :effectKind==='refresh-tavern-to-previous-opponent'?_reqHeroResourcePlan().refreshPriors[effectKind]
  :effectKind==='summon-and-gain-current-tier-minion-next-combat'?
   Math.min(0.85,0.25+0.09*ctx.tier)
  :effectKind==='increase-gold-cap'?(capInvestment?capInvestment.utility+(cost===0?capInvestment.goldPaymentValue:0):0.25)
  :effectKind==='summon-identical-friendly-copy'?
   Math.min(1.8,0.5+0.1*brain.boardKeepValue(ctx.board.find(e=>e.id===selected.target),ctx))
  :effectKind==='make-friendly-golden'?
   Math.min(1.5,0.45+0.08*brain.boardKeepValue(ctx.board.find(e=>e.id===selected.target),ctx))
  :effectKind==='tier-stat-buff'?
   Math.min(0.95,0.16*Math.max(1,Math.min(6,ctx.tier))-0.08*cost)
  :effectKind==='stats'?Math.max(0.1,Math.min(0.75,
   0.15*(selected.profile.effect.attack+selected.profile.effect.health)-0.08*cost))
  :selected.profile?.effect?.keyword==='DIVINE_SHIELD'?0.6
  :selected.profile?.effect?.keyword==='REBORN'?0.55:0.22-cost*0.08;
 const utility=utilityForCost(cost),goldPaymentValue=utilityForCost(0)-utility;
 if(offered&&!Number.isFinite(utility))return blocked('current-value-input-unobserved',true);
 return {...result,applicable:true,value:utility,utility,goldPaymentValue,effectKind,stockTargetValue,randomBuff,capInvestment,secretChoice,tierDiscover,
  buddyDiscover,magneticDiscover,dragonDiscover,newDiscover,sacrificeDiscover,sacrificeUndead,
  reason:'existing-recruit-conditional-opportunity',
  basis:'shared-existing-recruit-utility-not-guaranteed-gain'};
}

module.exports={assessHeroPowerOpportunity,openingGoldenPowerReserved};
