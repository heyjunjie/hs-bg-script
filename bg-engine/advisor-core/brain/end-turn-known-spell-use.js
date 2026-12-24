'use strict';
const _reqEffectTransition = () => require('./effect-transition');

// Conditional use of this end cycle's new spells. These shadows never supply
// client entities, legal options or execution permission.
const {ForecastBudgetExceeded,checkForecastBudget}=require('./decision-budget');
const id=e=>e?.id??e?.entityId;
const statKinds=new Set(['stats','stats-and-keyword','stats-and-toggle-keyword','stats-all-friendly','stats-four-friendly','stats-leftmost-friendly']);
const capacityKind='increase-gold-cap';
const resourceSpells=new Map([['BG28_810','gain-gold'],['BG28_521t','gain-gold'],['BG36_303','gain-gold'],
 ['BG28_800','schedule-gold'],['BG28_827','gain-free-refresh']]);
const isCoin=cardId=>resourceSpells.get(cardId)==='gain-gold';
const excluded=new Set(['BG31_819','BG28_698']);
function profileFor(spell,cards){
 if(!spell?.generated||spell.projectionOnly!==true||excluded.has(spell.cardId)
  ||require('../data/blood-gem-family').isGem(spell.cardId)
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(spell.tags?.CARDTYPE))return null;
 const card=cards?.getCard?.(spell.cardId,false);
 if(!card||!['Spell','Battleground_spell'].includes(card.type))return null;
 const profile=require('../data/effects').effectProfile(spell.cardId,cards),kind=profile?.effect?.kind;
 return kind&&(statKinds.has(kind)||kind===capacityKind||resourceSpells.get(spell.cardId)===kind)?profile:null;
}
const unavailable=reason=>({status:'observation-boundary',reasons:[reason]});
function projectUse({state,spellId,targetId,useQualityFloor=false},{cards,forecastBudget}={}){
 checkForecastBudget(forecastBudget,'end-turn-known-spell.project');
 const spell=state.hand.find(e=>id(e)===spellId),profile=profileFor(spell,cards),
  cardFor=cid=>cards.getCard(cid,false),primary=require('./tavern-spell-primary');
 if(!profile||profile.executionReady===false||spell.tags.ZONE!=='HAND'||spell.tags.CONTROLLER!==state.playerId)
  return unavailable('next-recruit-known-spell-source-unbound');
 if(primary.IDS.has(spell.cardId)&&!primary.primaryDefinitionMatches(spell.cardId,cardFor(spell.cardId)))
  return unavailable('next-recruit-known-spell-definition-unbound');
 if(profile.currentSpellcraft||profile.effect.deepBlues)
  return unavailable('next-recruit-known-spell-dynamic-lifetime-unbound');
 if(resourceSpells.has(spell.cardId)){
  if(!require('./planning-state').isGeneratedProjection(spell)||(spell.tags.COST??0)!==0||targetId!=null)
   return unavailable('next-recruit-known-resource-spell-source-unbound');
  const cash=profile.effect.kind==='gain-gold',refresh=profile.effect.kind==='gain-free-refresh',
   bank=profile.effect.kind==='schedule-gold',
   binding=!bank&&require('./hand-known-spells').definitionBound(spell,{card:cardFor});
  if(!bank&&(binding?.kind!==(cash?'coin':'free-refresh')||binding.amount!==profile.effect.amount))
   return unavailable('next-recruit-known-resource-definition-unbound');
  const r=_reqEffectTransition().forecastSpellWithBoardTriggers(state,profile.effect,null,cardFor,spell,
   {cards,forecastBudget,conditionalBoardValue:true,conditionalGeneratedSource:bank});
  if(r.status!=='deterministic'||!r.nextState)return r;
  const scheduled=require('./scheduled-trinket-income'),horizon=profile.effect.dueIn??0,
   quote=ctx=>scheduled.forecast(ctx,{cardFor,horizon}),after=bank?quote(r.nextState):null,
   deposits=(after?.events||[]).filter(e=>e.kind==='projected-deferred-gold'&&e.sourceEntityId===spellId&&e.available)
    .map(e=>({amount:e.nominalGold,futureTurn:1+e.futureTurn})),
   nextRecruitGoldGain=cash?r.nextState.gold-state.gold:0,
   nextRecruitFreeRefreshGain=refresh?r.events.filter(e=>e.kind==='free-refresh').reduce((sum,e)=>sum+e.count,0):0,
   scheduledValue=deposits.length?after.value-quote(state).value:0;
  return {...r,nextState:{...r.nextState,hand:r.nextState.hand.filter(e=>id(e)!==spellId)},
   conditionalSource:{sourceEntityId:spellId,sourceCardId:spell.cardId,targetId:null,currentGoldGain:0,
    nextRecruitGoldGain,deposits,scheduledValue,...(refresh?{nextRecruitFreeRefreshGain}:{}),
    replacesQuantityPrior:nextRecruitGoldGain>0||scheduledValue>0||nextRecruitFreeRefreshGain>0,
    basis:cash?'fixed coin in the retained next recruit':bank?'fixed investment deposited in the later recruit bank'
     :'fixed refresh credits in the retained next recruit; actual quote and shop unobserved'}};
 }
 if(profile.effect.kind===capacityKind){
  const result=_reqEffectTransition().forecastSpellWithBoardTriggers(state,profile.effect,null,cardFor,spell,
   {cards,forecastBudget,conditionalBoardValue:true});
  if(result.status!=='deterministic'||!result.nextState)return result;
  const futureRecruitGold=require('./economy-investment').nextRecruitBaseIncrease(state,result,state.observedRecruitBaseGold);
  return {...result,nextState:{...result.nextState,hand:result.nextState.hand.filter(e=>id(e)!==spellId)},
   conditionalSource:{sourceEntityId:spellId,sourceCardId:spell.cardId,targetId:null,futureRecruitGold,currentGoldGain:0,
    basis:'fixed capacity spell and current recruit base; future gold requires the next observed income'}};
 }
 const target=state.board.find(e=>id(e)===targetId&&e.tags?.CONTROLLER===state.playerId
  &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'&&!e.tags.DORMANT);
 if(targetId!=null&&!target)return unavailable('next-recruit-known-spell-retained-target-unbound');
 // Reuse the existing generated-card parameter binder, without its reflected
 // cast dispatcher or a fictional trinket origin. A copied card ID is a new
 // original card, not the old physical cast's observed slot values.
 const origin={entityId:id(spell),cardId:spell.cardId,generatedCardId:spell.cardId,
  targetEntityId:targetId,castSource:'hero'},
  bound=require('./generated-tavern-cast').reflected.primary(state,origin,cardFor,{boardwide:profile.targetType==='friendly-board'});
 if(bound.status!=='bound')return unavailable((bound.reasons||[])[0]||'next-recruit-known-spell-parameters-unbound');
 const qualityKnown=bound.source.qualityKnown===true;
 if(!qualityKnown&&!useQualityFloor)return unavailable('next-recruit-known-spell-tavern-quality-unobserved');
 const tags=Object.fromEntries(Object.entries(spell.tags).filter(([key])=>!/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(key))),
  slots=profile.effect.parameterSlots??{};
 for(const [stat,slot]of Object.entries(slots)){
  const value=bound.effect[stat];
  if(!Number.isSafeInteger(value)||value<0)return unavailable('next-recruit-known-spell-parameters-unbound');
  tags['TAG_SCRIPT_DATA_NUM_'+slot]=value;
 }
 const definition=cardFor(spell.cardId),source={...spell,tags:{...tags,CARDTEXT:definition.text},cardText:definition.text},
  shadow=require('./state-semantics').makeSearchState(state,{copyValues:false});
 shadow.hand=shadow.hand.map(e=>id(e)===spellId?source:e);
 const guide=require('./guide-spell-growth'),current=guide.currentGuideProfile(source,shadow,{cards,card:cardFor});
 if(!current||current.executionReady===false||!statKinds.has(current.effect?.kind))
  return unavailable('next-recruit-known-spell-current-primary-unbound');
 checkForecastBudget(forecastBudget,'end-turn-known-spell.forecast');
 const result=_reqEffectTransition().forecastSpellWithBoardTriggers(shadow,current.effect,targetId,cardFor,source,
  {cards,forecastBudget,conditionalBoardValue:true});
 if(result.status!=='deterministic'||!result.nextState)
  return {...result,status:'observation-boundary',reasons:result.reasons?.length?result.reasons:['next-recruit-known-spell-complete-cast-unavailable']};
 return {...result,nextState:{...result.nextState,hand:result.nextState.hand.filter(e=>id(e)!==spellId)},
  conditionalSource:{sourceEntityId:id(spell),sourceCardId:spell.cardId,targetId,
   parameters:{attack:current.effect.attack,health:current.effect.health},qualityKnown,
   unpriced:[...(!qualityKnown?['next-recruit-known-spell-tavern-quality-unobserved']:[]),
    ...(result.unpricedConditionalFelboar?['felboar-next-shop-meal-and-counter']:[])],
   basis:qualityKnown?'fixed native new-card parameters and known current quality'
    :'native generation with printed stats and a bound minimum quality',
   scope:'conditional next-recruit current cast only; future victory bonus excluded'}};
}

function prepareRecruit(next,{cards,settleEconomy}){
 const expired=require('./hero-current-stats').expireTurnEffects(next,{cards});
 if(expired.status!=='modeled')return expired;
 const cardFor=id=>cards.getCard(id,false);
 let recruit=require('./state-semantics').makeSearchState({...expired.nextState,shop:[]},{copyValues:false});
 if(settleEconomy)recruit=require('./scheduled-trinket-income').projectNextRecruitEconomy(recruit,{cardFor});
 recruit=require('./first-spell-repeat').prepareNextRecruit(recruit,cardFor);
 recruit=require('./battlecry-repeat').prepareNextRecruit(recruit,cardFor);
 recruit=require('./season15/timewarp-rot').prepareNextRecruit(recruit,cardFor);
 recruit=require('./season15/timewarp-endurer').prepareNextRecruit(recruit,cardFor);
 for(const key of ['remainingMs','recruitRemainingMs','conditionalRecruitRemainingMs','forecastElapsedMs'])delete recruit[key];
 return {status:'modeled',nextState:recruit,startEvents:expired.startEvents};
}

function conditionalUse(next,generated,{cards,valueBoard,forecastBudget,projectUse:project=projectUse,recruit,onSettled,
  readProfile=profileFor,minimumUseValue=0,arrivalTrigger=null}={},events=[]){
 const arrivals=new Map(events.filter(e=>((arrivalTrigger!=null&&e.trigger===arrivalTrigger)||['sdk-end-turn','end-turn-copy'].includes(e.trigger))&&e.generatedCards)
   .map(e=>[e.targetId,e])),
  spells=(generated||[]).filter(e=>arrivals.has(id(e))&&e.tags?.CONTROLLER===next.playerId
   &&e.tags.ZONE==='HAND'&&readProfile(e,cards)),
  out={count:spells.length,value:0,uses:[],unpriced:[],comparisonComplete:true,
   actualGainConfirmed:false,executionAuthority:false,
   scope:'conditional next-recruit use of new spells with known inputs'};
 if(!spells.length)return out;
 let current,currentValue,baseValue,retainedBudgetValue=0,stopped=false;
 const note=(source,reason)=>out.unpriced.push('next-recruit-known-spell:'+id(source)+':'+reason),
  budgetError=error=>{
   if(!(error instanceof ForecastBudgetExceeded))throw error;
   out.comparisonComplete=false;stopped=true;
   out.unpriced.push('next-recruit-known-spell-budget:'+error.stage);
  };
 try{
  checkForecastBudget(forecastBudget,'end-turn-known-spell.expire');
  const opening=recruit?{status:'modeled',nextState:recruit}
   :prepareRecruit(next,{cards,settleEconomy:spells.some(e=>resourceSpells.has(e.cardId))});
  if(opening.status!=='modeled'){
   out.comparisonComplete=false;out.unpriced.push(...opening.unknown||['next-recruit-known-spell-expiry-unbound']);return out;
  }
  current=opening.nextState;
  checkForecastBudget(forecastBudget,'end-turn-known-spell.base');
  baseValue=currentValue=valueBoard(current.board);
 }catch(error){budgetError(error);return out;}
 if(!Number.isFinite(baseValue)){
  out.comparisonComplete=false;out.unpriced.push('next-recruit-known-spell-board-value-unavailable');return out;
 }
 for(const original of spells){
  if(stopped)break;
  const source=current.hand.find(e=>id(e)===id(original)&&e.cardId===original.cardId);
  if(!source){note(original,'source-expired-or-no-longer-retained');continue;}
  const profile=readProfile(source,cards),untargeted=profile?.targetType==='friendly-board'||profile?.effect.kind===capacityKind||resourceSpells.has(source.cardId),
   targets=untargeted?[null]:current.board.filter(e=>e.tags?.CONTROLLER===current.playerId
    &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'&&!e.tags.DORMANT).map(id);
  const threshold=typeof minimumUseValue==='function'?minimumUseValue(source):minimumUseValue;
  let best=null,bestValue=currentValue+threshold;
  for(const targetId of targets){
   try{
    checkForecastBudget(forecastBudget,'end-turn-known-spell.target');
    const arrival=arrivals.get(id(source));
    const result=project({state:current,spellId:id(source),targetId,
     ...(arrival.trigger==='sdk-end-turn'&&arrival.generatedTavernQualityKnown===false?{useQualityFloor:true}:{})},
     {cards,forecastBudget});
    if(result?.status!=='deterministic'||!result.nextState){
     out.comparisonComplete=false;
     for(const reason of result?.reasons||['complete-cast-unavailable'])note(source,reason);
     continue;
    }
    checkForecastBudget(forecastBudget,'end-turn-known-spell.target-value');
    const boardValue=valueBoard(result.nextState.board);
    if(!Number.isFinite(boardValue)){out.comparisonComplete=false;note(source,'target-value-unavailable');continue;}
    const benefit=result.conditionalSource,
     budgetValue=require('./value-ledger').goldUtility((benefit?.futureRecruitGold??0)
      +(benefit?.nextRecruitGoldGain??0)+(benefit?.nextRecruitFreeRefreshGain??0))
      +(benefit?.scheduledValue??0),
     value=boardValue+retainedBudgetValue+budgetValue;
    if(value>bestValue){bestValue=value;best={result,targetId,budgetValue};}
   }catch(error){budgetError(error);break;}
  }
  if(!best){
   if(!targets.length)note(source,'no-retained-friendly-target');
   else if(!stopped)note(source,'no-complete-positive-use');
   continue;
  }
  // Carry one completed cast before valuing another copy. Capacity, callbacks
  // and retained gains are therefore shared rather than independent maxima.
  current={...best.result.nextState,hand:best.result.nextState.hand.filter(e=>id(e)!==id(source))};
  retainedBudgetValue+=best.budgetValue;
  if(best.result.conditionalSource?.qualityKnown===false)out.comparisonComplete=false;
  for(const reason of best.result.conditionalSource?.unpriced||[])note(source,reason);
  out.uses.push({sourceEntityId:id(source),sourceCardId:source.cardId,targetId:best.targetId,
   beforeValue:currentValue,afterValue:bestValue,
   ...(best.result.conditionalSource??{}),actualGainConfirmed:false,executionAuthority:false});
  currentValue=bestValue;out.value=Math.max(0,currentValue-baseValue)*.5;
 }
 if(out.uses.length)onSettled?.(current);
 out.unpriced=[...new Set(out.unpriced)];return out;
}

function compareWithRefill(next,generated,options,events,score){
 const refill=require('./deployment-opportunity').knownEndTurnRefill,
  spells=(extra={})=>conditionalUse(next,generated,{...options,...extra},events),
  minions=(extra={})=>refill(next,generated,{...options,...extra});
 if(!generated.some(e=>e.tags?.CARDTYPE==='MINION'&&e.cardId)||!generated.some(e=>profileFor(e,options.cards)))
  return {spells:spells(),minions:minions()};

 const opening=prepareRecruit(next,{cards:options.cards,settleEconomy:true}),recruit=opening.nextState;
 let afterSpells,afterMinions;
 const keptBoardSpells=spells({recruit,onSettled:state=>{afterSpells=state;}}),
  noMinions={value:0,deployments:[]},noSpells={...keptBoardSpells,value:0,uses:[]};
 let best={spells:keptBoardSpells,minions:noMinions,order:'keep-board'};
 let bestScore=score(best);
 const compare=(cast,refill,order)=>{
  const proposal={spells:cast,minions:refill,order},value=score(proposal);
  if(value>bestScore){best=proposal;bestScore=value;}
 };
 try{
  const deployed=minions({recruit,onSettled:state=>{afterMinions=state;}});
  compare(noSpells,deployed,'refill-only');
  if(afterMinions)compare(spells({recruit:afterMinions}),deployed,'minion-then-spell');
  if(afterSpells){
   const afterCast=minions({recruit:afterSpells});
   if(afterCast.deployments.length)compare(keptBoardSpells,afterCast,'spell-then-minion');
  }
 }catch(error){
  if(!(error instanceof ForecastBudgetExceeded))throw error;
  best.spells={...best.spells,comparisonComplete:false,
   unpriced:[...best.spells.unpriced,'next-recruit-mixed-budget:'+error.stage]};
 }
 return best;
}

module.exports={isCoin,projectUse,prepareRecruit,conditionalUse,compareWithRefill};
