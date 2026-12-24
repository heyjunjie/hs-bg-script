'use strict';

// Offered powers are conditional opportunities, not recruit actions. The
// frozen definitions and each power's own mode bind these narrow adapters.
const legacyFacts=require('../data/card-catalog.json').records;
const { seasonCardData } = require('../data/season-card-data');
const {heroPowerStrategy}=require('../data/hero-power-strategy');
const current=require('../data/current-visible-state');
const slots=require('../data/current-script-slots');
const saleCounter=require('./sale-reward-counter');
const {unnamedAssetValue}=require('./minion-acquisition-native');
const {FREQ_PER_TURN,growthScore}=require('./growth-rate');
const {randomSpellCastOpportunity}=require('./activation-model');
const {goldUtility}=require('./value-ledger');
const {goldAfterUpgrade,upgradeRefundForPower,maxTavernTier,tempoDecision}=require('./tempo-plan');
const modes={TB_BaconShop_HP_056:'triggered',BG32_HERO_002p:'choice',TB_BaconShop_HP_039t:'triggered',
 BG26_HERO_101p:'triggered',TB_BaconShop_HP_082:'triggered',
 TB_BaconShop_HP_038:'triggered',TB_BaconShop_HP_063:'triggered',BG23_HERO_304p:'triggered',
 TB_BaconShop_HP_085t:'triggered',BG33_HERO_001p_ALT:'triggered',TB_BaconShop_HP_054:'triggered',
 TB_BaconShop_HP_080:'triggered',TB_BaconShop_HP_101:'triggered',
 BG21_HERO_030p:'triggered',BG22_HERO_201p:'triggered',TB_BaconShop_HP_033:'triggered',
 TB_BaconShop_HP_035:'triggered',TB_BaconShop_HP_044:'triggered',
 BG30_HERO_304p:'choice',BG34_HERO_000p:'choice',BG34_HERO_004p:'choice',BG35_HERO_001p:'choice',
 BG24_HERO_100p:'choice',BG27_HERO_801p2:'choice',TB_BaconShop_HP_057:'choice',
 TB_BaconShop_HP_009:'triggered',TB_BaconShop_HP_086:'triggered',BG20_HERO_242p:'triggered',BG34_HERO_002p:'triggered',
 BG35_Anomaly_002t:'choice',BG35_Anomaly_007t:'triggered',BG35_Anomaly_008t:'triggered'};
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const unitGrowth={textPlain:'每回合',triggers:['startOfTurn'],statPerProc:1,statTargets:'self'};

function definitionMatches(id,definition,f){
 const p=f?.printed;
 if(!p||f.status!=='resolved'||definition?.id!==id||definition.dbfId!==f.identity.dbfId
  ||String(definition.type).toUpperCase()!=='HERO_POWER'||String(definition.set).toUpperCase()!=='BATTLEGROUNDS'
  ||definition.cost!==p.cost||definition.text!==(p.templateText??p.text))return false;
 return id==='TB_BaconShop_HP_056'?saleCounter.definitionMatches(id,definition)
  :p.scriptSlots.every((value,index)=>(definition.scriptNums?.[index]??definition.tags?.['TAG_SCRIPT_DATA_NUM_'+(index+1)]??null)===value);
}

function opportunityWindow(ctx){
 // Same finite career boundary as growthScore, extended far enough to retain
 // a permanent turn-eight option at the opening. This is not survival proof.
 const career=Math.max(0,13-ctx.round),explicit=Number.isFinite(ctx.survivalTurns)&&ctx.survivalTurns>=0;
 let futureTurns=explicit?Math.min(career,Math.floor(ctx.survivalTurns)):career;
 let basis=explicit?(ctx.growthWindowSource||'explicit-survival-window'):'growth-rate-finite-career-prior';
 if(!explicit&&Number.isFinite(ctx.health)&&ctx.health<=10){futureTurns=Math.min(futureTurns,1);basis='low-health-finite-window-prior';}
 if(Number.isFinite(ctx.health)&&ctx.health<=0){futureTurns=0;basis='no-positive-current-health';}
 if(integer(ctx.choiceLifetimeTurns))futureTurns=Math.min(futureTurns,Math.max(0,ctx.choiceLifetimeTurns-1));
 return {futureTurns,basis,lifetimeTurns:integer(ctx.choiceLifetimeTurns)?ctx.choiceLifetimeTurns:null,
  conditional:true,includesCurrentTurn:ctx.choiceLifetimeTurns!==0};
}

function delayDiscount(round,delay){
 const now=growthScore(unitGrowth,{round}),later=growthScore(unitGrowth,{round:round+delay});
 return now>0?Math.min(1,later/now):0;
}

function assessPassivePowerChoice({choice,ctx={},brain,strategy,definition}={}){
 const cardId=choice?.cardId??(typeof choice?.id==='string'?choice.id:null);
 const result={applicable:false,known:false,value:null,pricing:'unpriced',components:[],conditions:[],unknown:[],
  model:'passive-power-conditional-opportunity/v1'};
 const unpriced=(reason,extra=[])=>({...result,reason,unknown:[...new Set([...result.unknown,reason,...extra])]});
 if(!Object.hasOwn(modes,cardId||''))return unpriced('passive-choice-adapter-unavailable');
 definition??=brain?.card?.(cardId)??brain?.cards?.getCard?.(cardId,false);
 strategy??=heroPowerStrategy(null,cardId,brain?.cards);
 const season = seasonCardData(definition?.clientBuild);
 const facts = season?.catalog.records ?? legacyFacts;
 if(!definitionMatches(cardId,definition,facts[cardId]))return unpriced('passive-choice-definition-mismatch');
 if(strategy?.powerId!==cardId||strategy.modeSource!=='own'||strategy.mode!==modes[cardId]||strategy.executable===true)
  return unpriced('passive-choice-own-mode-mismatch');
 result.applicable=true;
 result.conditions.push('observe-selected-power-and-actual-trigger-before-realizing-benefit');
 if(!integer(ctx.round)||ctx.round<1)return unpriced('current-round-unobserved');
 const window=opportunityWindow(ctx);result.timing={round:ctx.round,...window};
 if(window.futureTurns>0)result.conditions.push('survive-each-future-combat-with-power-retained');
 if(!Number.isFinite(ctx.survivalTurns))result.unknown.push('survival-not-proven');
 if(!Number.isFinite(ctx.health))result.unknown.push('current-health-unobserved');
 const priced=(value,reason)=>({...result,known:true,value,pricing:'conditional-prior',reason});
 const missing=(reason,fields)=>({...unpriced(reason),missingFields:fields});
 if(!window.includesCurrentTurn||Number.isFinite(ctx.health)&&ctx.health<=0)return priced(0,'no-current-power-lifetime');

 if(cardId==='TB_BaconShop_HP_056'){
  const choiceId=choice?.entityId??choice?.id,owned=(ctx.heroPowers||[]).filter(e=>e.cardId===cardId
   &&(e.entityId??e.id)===choiceId),threshold=facts[cardId].printed.scriptSlots[1],offer=ctx.choiceOfferState;
  if(owned.length>1)return unpriced('owned-sale-counter-ambiguous');
  let remaining=threshold,counterBasis='printed-initial-choice-condition';
  if(owned.length){
   const source=owned[0];remaining=slots.read(source,1).value;
   const observedThreshold=slots.read(source,2).value;
   if(source.tags?.CONTROLLER!==ctx.playerId||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})
    ||!integer(remaining)||remaining<1||!integer(observedThreshold)||observedThreshold<1||remaining>observedThreshold)
    return unpriced('owned-sale-counter-unobserved');
   // A live changed threshold is not the frozen mechanic this adapter prices.
   if(observedThreshold!==threshold)return unpriced('owned-sale-threshold-mismatch');
   counterBasis='observed-owned-countdown';
  }else if(offer){
   if(offer.cardId!==cardId||offer.entityId!==choiceId)return unpriced('offered-sale-state-identity-mismatch');
   if(offer.status!=='bound')return unpriced('offered-sale-state-unbound');
   const offeredRemaining=offer.slots?.[0],offeredThreshold=offer.slots?.[1];
   if(offeredRemaining?.present===true&&(!integer(offeredRemaining.value)||offeredRemaining.value<1)
    ||offeredThreshold?.present===true&&offeredThreshold.value!==threshold)
    return unpriced('offered-sale-counter-or-threshold-unobserved');
   if(offeredRemaining?.present===true){remaining=offeredRemaining.value;counterBasis='observed-offered-choice-condition';}
   if(remaining>threshold)return unpriced('offered-sale-counter-threshold-conflict');
   result.unknown.push('offered-countdown-requires-selection-confirmation');
  }else result.unknown.push('initial-countdown-requires-selection-observation');
  result.timing.counterBasis=counterBasis;
  result.timing.currentRemaining=owned.length?remaining:null;
  result.timing.conditionalInitialRemaining=owned.length?null:remaining;
  result.conditions.push('sell-only-when-the-real-recruit-plan-benefits','retain-power-until-sale-threshold',
   'have-hand-space-at-each-random-murloc-arrival','observe-source-attributed-murloc-before-valuing-its-use');
  result.unknown.push('random-murloc-identity-and-future-sale-plan','future-hand-space-and-counter-resets');
  if(!Array.isArray(ctx.hand)||!integer(ctx.handMax)||ctx.handMax<1||ctx.hand.length>ctx.handMax)
   return unpriced('current-hand-capacity-unobserved');
  const freeSlots=ctx.handMax-ctx.hand.length;
  const currentMinions=(ctx.board||[]).filter(e=>e.tags?.CARDTYPE==='MINION').length;
  // The existing generic event-rate prior is a conditional sale cadence,
  // bounded by currently present minions for the current turn. It is not a
  // command to sell engines, nor a claim that the sale plan will occur.
  const currentSales=Math.min(currentMinions,FREQ_PER_TURN.perEvent);
  const currentRewards=currentSales>=remaining?1+Math.floor((currentSales-remaining)/threshold):0;
  const totalSales=currentSales+FREQ_PER_TURN.perEvent*window.futureTurns;
  const totalRewards=totalSales>=remaining?1+Math.floor((totalSales-remaining)/threshold):0;
  const futureRewards=Math.max(0,totalRewards-currentRewards);
  const firstDelay=futureRewards?Math.max(1,Math.ceil(Math.max(0,remaining-currentSales)/FREQ_PER_TURN.perEvent)):null;
  const currentValue=unnamedAssetValue(Math.min(freeSlots,currentRewards));
  // Preserve the existing unnamed-asset ceiling across both components.
  const futureBase=freeSlots?Math.max(0,unnamedAssetValue(totalRewards)-currentValue):0;
  const futureValue=futureBase*(firstDelay==null?0:delayDiscount(ctx.round,firstDelay));
  result.components.push({component:'current-sale-reward-option',value:currentValue,
   conditionalRewardCount:Math.min(freeSlots,currentRewards),basis:'existing-unnamed-hand-asset-prior',scope:'current-turn'},
  {component:'future-sale-cadence-option',value:futureValue,conditionalRewardCount:futureRewards,
   eventRate:FREQ_PER_TURN.perEvent,firstEligibleDelay:firstDelay,
   basis:'growth-rate-generic-event-frequency-and-unnamed-asset-prior',scope:'conditional-future'});
  if(!freeSlots)result.unknown.push('future-rewards-unpriced-until-hand-space-is-available');
  return priced(currentValue+futureValue,!freeSlots?'current-hand-full-no-priced-arrival'
   :currentValue+futureValue>0?'sale-countdown-conditioned-opportunity':'sale-threshold-outside-conditional-window');
 }

 if(cardId==='BG26_HERO_101p'){
  if(!integer(ctx.gold))return missing('current-purchase-budget-unobserved',['current-gold']);
  if(!Array.isArray(ctx.shop)||!integer(ctx.botPlayerId)||ctx.botPlayerId===ctx.playerId)
   return missing('current-pirate-shop-unobserved',['current-shop','current-shop-owner']);
  if(!Array.isArray(ctx.hand)||!integer(ctx.handMax))return missing('current-hand-capacity-unobserved',['current-hand','current-hand-max']);
  if(ctx.hand.length>=ctx.handMax)return priced(0,'current-hand-full-no-pirate-purchase');
  const triggerBrain={races:id=>brain.races?brain.races(id):brain.card?.(id)?.races||[],card:id=>brain.card(id)};
  if(typeof brain?.purchaseAssessment!=='function')return missing('current-purchase-assessment-unavailable',['current-minion-purchase-assessment']);
  if(ctx.shop.some(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.CONTROLLER===ctx.botPlayerId
   &&(!current.visible(e,{types:['MINION'],zones:['PLAY']})||!brain.card?.(e.cardId))))
   return missing('current-shop-minion-visibility-or-definition-unobserved',['current-shop-minion-observation','current-minion-definition']);
  const visible=ctx.shop.filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.CONTROLLER===ctx.botPlayerId
   &&current.visible(e,{types:['MINION'],zones:['PLAY']}));
  let best=0,eligible=0,unpricedCurrency=false,unknownRace=false,healthEligible=0;
  for(const entity of visible){
   const trigger=require('./hero-trigger-opportunity').heroTriggerOpportunity('buy',entity,
    {...ctx,heroPowerStrategies:[strategy]},triggerBrain);
   if(!trigger.raceKnown){unknownRace=true;continue;}
   if(trigger.gainGold<=0)continue;
   const quote=require('./health-purchase').selectionQuote(entity,ctx,{cardFor:id=>brain.card(id),goldBudget:ctx.gold});
   if(!quote.known){unpricedCurrency=true;continue;}
   if(!quote.allowed)continue;
   const currency=quote.currency,payment=quote.goldCost;
   const assessment=brain.purchaseAssessment(entity,ctx,payment);
   if(assessment?.worth!==true)continue;
   eligible++;
   if(currency==='health')healthEligible++;
   // The real purchase needs all its money up front. Price only the first
   // conditional receipt with the existing capped budget and money weight;
   // it cannot finance another hypothetical purchase in this comparison.
   const before=goldAfterUpgrade(ctx.gold,payment,0,ctx.goldCap),after=goldAfterUpgrade(ctx.gold,payment,trigger.gainGold,ctx.goldCap);
   best=Math.max(best,Number((goldUtility(after)-goldUtility(before)).toFixed(8)));
  }
  if(unpricedCurrency&&!eligible)return missing('current-pirate-purchase-currency-unpriced',['current-pirate-purchase-payment']);
  if(unknownRace&&!eligible)return missing('current-pirate-purchase-type-unobserved',['current-minion-effective-type']);
  if(unpricedCurrency)result.unknown.push('other-pirate-purchase-currency-unpriced');
  if(unknownRace)result.unknown.push('other-pirate-purchase-type-unobserved');
  result.components.push({component:'current-pirate-purchase-refund-option',value:best,eligiblePurchaseCount:eligible,healthPaymentOptions:healthEligible,
   maxCurrentReceiptsPriced:1,scope:'conditional-current-purchase',basis:'existing-hero-trigger-receipt-and-terminal-gold-delta'});
  result.conditions.push('observe-selected-power-and-actual-minion-purchase-price','fund-entire-purchase-before-the-refund',
   'buy-only-a-current-worthwhile-pirate','observe-real-refund-before-spending-it');
  result.unknown.push('purchase-availability-and-price-after-power-replacement','future-pirate-purchases-unpriced');
  return priced(best,best>0?'current-pirate-purchase-conditioned-refund':'no-current-worthwhile-pirate-purchase');
 }

 if(cardId==='TB_BaconShop_HP_082'){
  const button=ctx.upgradeEntity;
  if(!integer(ctx.gold)||!integer(ctx.tier)||ctx.tier<1||!Number.isFinite(ctx.health)||!integer(ctx.buyCost))
   return missing('current-upgrade-budget-unobserved',['current-gold','current-tier','current-health','current-minion-buy-cost']);
  const maxTier=maxTavernTier(ctx.game||ctx);
  if(ctx.tier>=maxTier)return priced(0,'already-at-current-maximum-tavern-tier');
  if(!button||!/^TB_BaconShopTechUp0?[2-7]_Button$/.test(button.cardId||'')||button.tags?.CONTROLLER!==ctx.playerId
   ||!current.visible(button,{types:['GAME_MODE_BUTTON'],zones:['PLAY']})
   ||!integer(button.tags.COST)||!current.currentTag(button,'COST')||brain.card?.(button.cardId)?.techLevel!==ctx.tier+1)
   return missing('current-upgrade-button-or-cost-unobserved',['current-local-upgrade-button','current-upgrade-cost']);
  const cost=button.tags.COST;
  if(cost>ctx.gold)return priced(0,'current-upgrade-cannot-be-prefunded-by-refund');
  const refund=upgradeRefundForPower(cardId),decision=tempoDecision({round:ctx.round,tier:ctx.tier,gold:ctx.gold,
   upgradeCost:cost,upgradeRefund:refund,upgradeCapacity:ctx.goldCap,health:ctx.health,buyCost:ctx.buyCost,maxTier});
  const before=goldAfterUpgrade(ctx.gold,cost,0,ctx.goldCap),after=goldAfterUpgrade(ctx.gold,cost,refund,ctx.goldCap);
  const value=decision.upgrade?Number((goldUtility(after)-goldUtility(before)).toFixed(8)):0;
  result.components.push({component:'current-tavern-upgrade-refund-option',value,scope:'conditional-current-upgrade',
   tempoDecision:decision.upgrade,tempoReason:decision.reason,basis:'existing-upgrade-budget-tempo-policy-and-terminal-gold-delta'});
  result.conditions.push('observe-selected-power-and-actual-upgrade-price','fund-entire-upgrade-before-the-refund',
   'upgrade-only-when-the-current-tempo-plan-benefits','observe-real-upgrade-and-refund-before-spending-it');
  result.unknown.push('upgrade-price-after-power-replacement','complete-upgrade-versus-stay-lines-not-compared','future-upgrade-refunds-unpriced');
  return priced(value,decision.upgrade?'current-upgrade-conditioned-refund':'current-tempo-policy-prefers-staying');
 }

 if(['BG32_HERO_002p','BG30_HERO_304p','BG34_HERO_000p','BG34_HERO_004p','BG35_HERO_001p'].includes(cardId)){
  const isTrinketTurn8=cardId==='BG32_HERO_002p';
  const triggerRound=Number(facts[cardId].printed.templateText.match(/第(\d+)回合/)?.[1]);
  const delay=triggerRound-ctx.round;
  Object.assign(result.timing,{triggerRound,firstEligibleDelay:delay,withinConditionalWindow:delay>=0&&delay<=window.futureTurns});
  if (season && ['BG34_HERO_004p','BG34_HERO_000p'].includes(cardId)) {
   const market = cardId === 'BG34_HERO_004p' ? 'minor' : 'major';
   result.conditions.push('retain-power-until-timewarp', 'observe-market-offers-and-chronum');
   result.unknown.push('timewarp-offers-and-token-balance-unobserved');
   result.components.push({component:'scheduled-timewarp-visit',market,triggerRound,delay,
    currency:'chronum',value:null,scope:'conditional-market-visit'});
   if (delay < 0 || delay > window.futureTurns) return priced(0,'timewarp-outside-power-lifetime');
   return unpriced('scheduled-timewarp-offers-unobserved');
  }
  result.conditions.push(...(isTrinketTurn8
   ?['retain-power-through-turn-eight-trigger','survive-until-the-scheduled-choice',
     'observe-actual-greater-trinket-offers-and-prices','purchase-only-if-affordable-and-better-than-other-gold-uses']
   :['retain-power-through-scheduled-trigger','survive-until-the-scheduled-choice']));
  result.unknown.push(...(isTrinketTurn8
   ?['greater-trinket-offer-identities','actual-greater-trinket-price','future-gold-and-purchase-opportunity-cost']
   :['scheduled-choice-offer-identities','future-gold-and-purchase-opportunity-cost']));
  result.components.push({component:isTrinketTurn8?'scheduled-greater-trinket-purchase-option':'scheduled-choice-option',value:null,
   scope:delay===0?'current-timing-unobserved':'conditional-future',triggerRound,delay,withinConditionalWindow:delay>=0&&delay<=window.futureTurns,
   basis:isTrinketTurn8?'frozen-scheduled-paid-choice-no-unseen-offer-prior':'frozen-scheduled-choice-no-unseen-offer-prior'});
  if(delay<0)return priced(0,isTrinketTurn8?'scheduled-turn-eight-trigger-already-passed':'scheduled-trigger-already-passed');
  if(delay>window.futureTurns)return priced(0,'scheduled-trigger-outside-conditional-lifetime');
  if(delay===0)result.unknown.push(isTrinketTurn8?'turn-eight-trigger-may-have-preceded-this-selection':'scheduled-trigger-may-have-preceded-this-selection');
  return unpriced(isTrinketTurn8?'scheduled-paid-trinket-option-unpriced':'scheduled-choice-option-unpriced');
 }

 if(cardId==='TB_BaconShop_HP_085t'){
  const bonus=integer(choice?.tags?.TAG_SCRIPT_DATA_NUM_2)?choice.tags.TAG_SCRIPT_DATA_NUM_2
   :(integer(definition?.tags?.TAG_SCRIPT_DATA_NUM_2)?definition.tags.TAG_SCRIPT_DATA_NUM_2:1);
  const heldSpells=(ctx.hand||[]).filter(e=>{
   const c=brain?.card?.(e?.cardId)??brain?.cards?.getCard?.(e?.cardId,false);
   return c?.type==='Battleground_spell';
  }).length;
  const val=Number((heldSpells*bonus*0.08+Math.min(3,window.futureTurns)*0.12).toFixed(8));
  result.unknown.push('future-tavern-spell-casts-and-periodic-scaling-unpriced');
  result.components.push({component:'tavern-spell-aura-option',value:val,bonus,heldSpells,scope:'conditional-future'});
  return priced(val,val>0?'tavern-spell-aura-conditioned-opportunity':'no-current-spell-or-future-window');
 }

 if(['BG33_HERO_001p_ALT','TB_BaconShop_HP_080','TB_BaconShop_HP_101'].includes(cardId)){
  if(!Array.isArray(ctx.hand)||!integer(ctx.handMax)||ctx.handMax<1||ctx.hand.length>ctx.handMax)
   return missing('current-hand-capacity-unobserved',['current-hand','current-hand-max']);
  const freeSlots=ctx.handMax-ctx.hand.length;
  let val=0;
  if(freeSlots>0){
   if(cardId==='BG33_HERO_001p_ALT'&&window.futureTurns>0){
    val=Number((0.55*delayDiscount(ctx.round,Math.min(3,window.futureTurns))).toFixed(8));
   }else if(cardId==='TB_BaconShop_HP_080'&&window.futureTurns>0){
    val=Number((0.45*delayDiscount(ctx.round,Math.min(2,window.futureTurns))).toFixed(8));
   }else if(cardId==='TB_BaconShop_HP_101'&&window.futureTurns>=2){
    val=Number((0.4*delayDiscount(ctx.round,2)).toFixed(8));
   }
  }
  result.unknown.push('reward-identity-and-trigger-timing-unobserved');
  result.components.push({component:'triggered-hand-reward-option',value:val,freeSlots,scope:'conditional-future'});
  return priced(val,val>0?'triggered-hand-reward-opportunity':'current-hand-full-or-window-insufficient');
 }

 if(cardId==='TB_BaconShop_HP_054'){
  const val=window.futureTurns===0?0.15:Number(Array.from({length:Math.min(4,window.futureTurns)},(_,i)=>
   (goldUtility(1)*0.6)*delayDiscount(ctx.round,i+1)).reduce((a,b)=>a+b,0).toFixed(8));
  result.unknown.push('future-shop-purchases-and-upgrade-penalty-unpriced');
  result.components.push({component:'millhouse-economy-option',value:val,scope:'conditional-future'});
  return priced(val,'millhouse-shop-refresh-economy-opportunity');
 }

 if(['BG21_HERO_030p','BG22_HERO_201p','BG24_HERO_100p','BG27_HERO_801p2','TB_BaconShop_HP_033','TB_BaconShop_HP_035','TB_BaconShop_HP_044','TB_BaconShop_HP_057'].includes(cardId)){
  result.unknown.push('opening-only-power-window-check');
  if(ctx.round>1)return priced(0,'opening-only-power-window-passed');
  return unpriced('opening-power-selection-unpriced');
 }

 if(cardId==='TB_BaconShop_HP_009'){
  const maxTier=maxTavernTier(ctx.game||ctx);
  if(integer(ctx.tier)&&ctx.tier>=maxTier)return priced(0,'already-at-current-maximum-tavern-tier');
  const val=Number((goldUtility(1)*Math.min(3,Math.max(1,window.futureTurns))*0.5).toFixed(8));
  result.unknown.push('future-upgrade-timing-not-projected');
  result.components.push({component:'passive-upgrade-discount-option',value:val,scope:'conditional-future'});
  return priced(val,'passive-upgrade-discount-opportunity');
 }

 if(cardId==='TB_BaconShop_HP_086'){
  const active=(ctx.board||[]).filter(u=>!u?.tags?.DORMANT&&!u?.dormant);
  const left=active[0],atk=Number(left?.tags?.ATK??left?.attack??0)||0;
  const val=Number((window.futureTurns===0&&!active.length?0:(active.length?0.95+Math.min(0.65,atk*0.025):0.45)+Math.min(3,window.futureTurns)*0.18).toFixed(8));
  result.unknown.push('future-combat-board-position-unobserved');
  result.components.push({component:'leftmost-combat-keywords-option',value:val,boardCount:active.length,scope:'conditional-future'});
  return priced(val,'alakir-leftmost-keywords-opportunity');
 }

 if(cardId==='BG20_HERO_242p'){
  const remaining=integer(ctx.choiceOfferState?.slots?.[0]?.value)?ctx.choiceOfferState.slots[0].value:(facts[cardId]?.printed?.scriptSlots?.[0]??20);
  const delay=Math.max(1,Math.ceil(remaining/8));
  const val=window.futureTurns<delay?0:Number((unnamedAssetValue(1)*delayDiscount(ctx.round,delay)*0.85).toFixed(8));
  result.unknown.push('future-purchases-and-triple-identity-unobserved');
  result.components.push({component:'passive-tier-sum-triple-option',value:val,remaining,firstEligibleDelay:delay,scope:'conditional-future'});
  return priced(val,val>0?'guff-tier-sum-triple-opportunity':'triple-threshold-outside-conditional-window');
 }

 if(cardId==='BG34_HERO_002p'){
  const pairs=Math.max(0,[...(ctx.board||[]),...(ctx.hand||[])].filter(e=>e?.cardId&&!e?.tags?.PREMIUM&&!e?.golden).length);
  const val=window.futureTurns===0&&pairs<2?0:Number((unnamedAssetValue(1)*0.45+Math.min(4,window.futureTurns)*goldUtility(1)*0.32).toFixed(8));
  result.unknown.push('future-pair-and-golden-coin-identity-unobserved');
  result.components.push({component:'two-copy-golden-economy-option',value:val,scope:'conditional-future'});
  return priced(val,val>0?'two-copy-golden-economy-opportunity':'no-current-golden-coin-window');
 }

 if(cardId==='BG35_Anomaly_002t'){
  const delay=Math.max(0,5-ctx.round);
  Object.assign(result.timing,{triggerRound:5,firstEligibleDelay:delay,withinConditionalWindow:delay<=window.futureTurns});
  result.unknown.push('anomaly-turnly-trinket-offer-identities-unobserved');
  result.components.push({component:'anomaly-turnly-trinket-swap',value:null,triggerRound:5,delay,scope:'conditional-future'});
  if(delay>window.futureTurns)return priced(0,'scheduled-trigger-outside-conditional-lifetime');
  return unpriced('anomaly-turnly-trinket-swap-unpriced');
 }

 if(cardId==='BG35_Anomaly_007t'||cardId==='BG35_Anomaly_008t'){
  if (season) {
   const edition = cardId === 'BG35_Anomaly_007t' ? 'lesser' : 'greater';
   result.conditions.push('observe-purchase-of-corresponding-trinket-before-copy');
   result.unknown.push('anomaly-trinket-copy-identity-unobserved');
   result.components.push({component:'trinket-purchase-copy-option',edition,value:null,scope:'conditional-on-purchase'});
   return unpriced('anomaly-trinket-copy-identity-unpriced');
  }
  const triggerRound=cardId==='BG35_Anomaly_007t'?6:9,delay=triggerRound-ctx.round;
  Object.assign(result.timing,{triggerRound,firstEligibleDelay:delay,withinConditionalWindow:delay>=0&&delay<=window.futureTurns});
  result.unknown.push('anomaly-trinket-copy-identity-unobserved');
  result.components.push({component:'anomaly-trinket-copy-option',value:null,triggerRound,delay,scope:'conditional-future'});
  if(delay<0)return priced(0,'scheduled-trigger-already-passed');
  if(delay>window.futureTurns)return priced(0,'scheduled-trigger-outside-conditional-lifetime');
  return unpriced('anomaly-trinket-copy-identity-unpriced');
 }

 if(['TB_BaconShop_HP_038','TB_BaconShop_HP_063','BG23_HERO_304p'].includes(cardId)){
  const refresh=cardId==='TB_BaconShop_HP_063',bananas=cardId==='TB_BaconShop_HP_038',
   kind=refresh?'free-refresh':bananas?'bananas':'random-spellcraft';
  result.conditions.push('retain-power-and-survive-until-each-future-turn-start',
   refresh?'observe-the-free-refresh-before-using-it':'observe-actual-hand-space-and-received-spells-before-use');
  result.unknown.push('turn-start-current-sequence-unobserved',
   refresh?'future-shop-and-refresh-value-unobserved':'future-spell-identity-and-hand-space-unobserved');
  if(bananas)result.unknown.push('opponent-banana-benefit-unpriced');
  if(window.futureTurns===0&&ctx.choiceLifetimeTurns===1)return unpriced('current-turn-start-sequence-unobserved');
  if(!refresh&&(!Array.isArray(ctx.hand)||!integer(ctx.handMax)||ctx.handMax<1||ctx.hand.length>ctx.handMax))
   return missing('current-hand-capacity-unobserved',['current-hand','current-hand-max']);
  const slots=refresh?Infinity:ctx.handMax-ctx.hand.length,perTurn=bananas?2:1,
   unit=refresh?goldUtility(1)-goldUtility(0):require('./hero-resource-plan').randomTavernSpellPrior(1);
  let remaining=slots,count=0,value=0;
  for(let delay=1;delay<=window.futureTurns&&remaining>0;delay++){
   const granted=Math.min(perTurn,remaining);count+=granted;remaining-=granted;
   value+=unit*granted*delayDiscount(ctx.round,delay);
  }
  result.components.push({component:'turn-start-resource-option',resourceKind:kind,value,conditionalCount:count,
   scope:'conditional-future',basis:refresh?'existing-gold-utility-for-one-usable-refresh'
    :'existing-unknown-spell-resource-prior-with-current-capacity-bound',actualGainConfirmed:false});
  if(!refresh&&slots===0)result.unknown.push('future-rewards-unpriced-until-hand-space-is-available');
  return priced(value,count?'future-turn-start-resource-opportunity':'no-priced-future-turn-start-resource');
 }

 const unlockRound=Number(facts[cardId].printed.templateText.match(/第(\d+)回合/)?.[1]);
 // Selection during recruit occurs after this turn's start. Even at round
 // three, a newly selected power cannot retroactively receive that cast.
 const firstDelay=Math.max(1,unlockRound-ctx.round);
 const opportunities=Math.max(0,window.futureTurns-firstDelay+1);
 const value=Array.from({length:opportunities},(_,index)=>randomSpellCastOpportunity(FREQ_PER_TURN.perTurn)
  *delayDiscount(ctx.round,firstDelay+index)).reduce((a,b)=>a+b,0);
 Object.assign(result.timing,{unlockRound,firstEligibleDelay:firstDelay});
 result.conditions.push('retain-power-and-survive-until-each-eligible-future-turn-start','observe-the-actual-random-cast-result-before-replanning');
 result.unknown.push('random-tavern-spell-and-target','random-cast-result','player-cast-growth-trigger-not-proven');
 result.components.push({component:'future-automatic-random-cast-option',value,conditionalCastCount:opportunities,
  frequency:FREQ_PER_TURN.perTurn,scope:'conditional-future',basis:'shared-activation-random-cast-prior-with-growth-rate-delay-discount'});
 return priced(value,opportunities?'future-turn-start-random-cast-opportunity':'no-eligible-future-turn-start');
}

module.exports={assessPassivePowerChoice,opportunityWindow,delayDiscount};
