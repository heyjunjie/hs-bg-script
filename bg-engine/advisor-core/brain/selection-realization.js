'use strict';
const _reqEffectTransition = () => require('./effect-transition');
const _reqBoardValue = () => require('./board-value');
const _reqDecisionBudget = () => require('./decision-budget');
const _reqResourceValuation = () => require('./resource-valuation');
const _reqQuilboarCycle = () => require('./quilboar-cycle');
// Acquisition valuation only. It never supplies executable options. Compare
// the same held resource on the present and proposed boards with the product's
// effect model, stopping at random/generated results and spending each source
// once. No unseen next-shop card contributes to this score.
const {makeSearchState}=require('./state-semantics');
const {forecastSpellWithBoardTriggers}=_reqEffectTransition();
const id=e=>e.id??e.entityId;
function statGain(before,after){
 let sum=0;
 for(const e of before){const n=after.find(x=>id(x)===id(e)&&x.cardId===e.cardId);
  if(!n||![e.tags?.ATK,e.tags?.HEALTH,n.tags?.ATK,n.tags?.HEALTH].every(Number.isFinite))return null;
  sum+=n.tags.ATK+n.tags.HEALTH-e.tags.ATK-e.tags.HEALTH;
 }
 return sum;
}
// Spell forecasting covers per-cast callbacks; a physical hand play is a
// separate trigger. Reuse the production play model once after the complete
// cast, so repeats do not create extra played-card triggers.
function includePhysicalPlay(state,forecast,resource,cards){
 if(!forecast.nextState||cards?.cardsSource?.immutable!==true)return forecast;
 const model=require('./played-card-growth-model'),candidate={action:{kind:'play',entityId:id(resource),cardId:resource.cardId}},
  growth=model.inspectPlayedCardGrowth(state,candidate,{cards});
 if(growth.status==='not-applicable')return forecast;
 if(growth.status==='observation_boundary')return {...forecast,status:'observation-boundary',knownPrefix:true,
  reasons:[...(forecast.reasons||[]),...growth.reasons]};
 const next=makeSearchState(forecast.nextState),applied=model.applyPlayedCardGrowth(next,growth,{cards});
 if(applied?.status==='random-branch')return {...forecast,status:'observation-boundary',knownPrefix:true,
  reasons:[...(forecast.reasons||[]),...(applied.reasons||[]),applied.reason??'selection-play-growth-random-target-requires-observation']};
 if(applied===false)return {...forecast,status:'observation-boundary',knownPrefix:true,
  reasons:[...(forecast.reasons||[]),'selection-play-growth-base-effect-contradiction']};
 if(growth.status==='observation_boundary')return {...forecast,status:'observation-boundary',knownPrefix:true,
  reasons:[...(forecast.reasons||[]),...growth.reasons]};
 return {...forecast,nextState:next};
}
function heldResourceRealization(board,context={}, {includeRefillState=false}={}){
 const result={scope:'held-resources-after-hypothetical-acquisition',modeledRetainedStatGain:0,
  realizedStatGain:null,executable:false,sources:[],unknown:[],probes:0};
 const p=context.playerId,cards=context.cards||context.brain?.cards,
  cardFor=context.cardFor||((cid)=>cards?.getCard?.(cid,false)??context.brain?.card(cid));
 if(!Number.isSafeInteger(p)||p<=0||!Array.isArray(board)||!board.length)return result;
 let state=makeSearchState({...context,board,hand:context.hand||[],shop:context.shop||[]});
 state.phase='recruit';
 const resourceIds=context.resourceEntityIds&&new Set(context.resourceEntityIds),valueBoard=context.valueBoard,
  initialTempo=typeof valueBoard==='function'?valueBoard(board,state):null;
 let inputMs=0,inputPlays=0;
 const playBudget=action=>_reqDecisionBudget().resourcePlayBudget(context,{priorMs:inputMs,inputAction:action});
 const maxProbes=Math.min(32,Math.max(0,context.maxProbes??24));
 for(const originallyHeld of context.hand||[]){
  if(inputPlays>=(context.resourcePlayLimit??Infinity))break;
  if(resourceIds&&!resourceIds.has(id(originallyHeld)))continue;
  if(result.probes>=maxProbes){result.unknown.push('resource-probe-budget');break;}
  const resource=state.hand.find(e=>id(e)===id(originallyHeld)&&e.cardId===originallyHeld.cardId);
  if(!resource)continue;
  if(resource.tags?.CONTROLLER===p&&resource.tags.ZONE==='HAND'&&resource.tags.CARDTYPE==='MINION'
    &&cards?.cardsSource?.immutable===true&&state.board.length<(context.boardMax??7)){
   const card=cardFor(resource.cardId),mechanics=card?.mechanics||[],tags=resource.tags;
   // An already-held plain minion can fill a currently open slot. Triggered
   // entry effects and magnetic merges need their own ordering; keep them for
   // the real rolling planner rather than assuming their outcomes here.
   if(card?.type!=='Minion'||tags.BATTLECRY===1||tags.CHOOSE_ONE===1||tags.MODULAR===1
    ||card.tags?.BATTLECRY===1||card.tags?.CHOOSE_ONE===1||card.tags?.MODULAR===1
    ||mechanics.some(k=>['BATTLECRY','CHOOSE_ONE','MODULAR','MAGNETIC'].includes(k)))continue;
   const budget=playBudget({kind:'play'});if(budget.known&&budget.physicalPlays<1)continue;
   result.probes++;
   const transition=_reqEffectTransition().applyCandidateTransition(state,
    {action:{kind:'play',entityId:id(resource),cardId:resource.cardId},handEntity:id(resource),addBoard:resource,cost:0,utility:0},{cards}),
    draft=transition.nextState;
   if(transition.status!=='known'||!draft){result.unknown.push(...transition.reasons||['held-minion-play-growth-unavailable']);continue;}
   const gain=statGain(state.board,draft.board);
   if(!(gain>0)&&!(includeRefillState&&draft.board.length>state.board.length))continue;
   result.modeledRetainedStatGain+=gain;
   result.sources.push({sourceEntityId:id(resource),cardId:resource.cardId,targetId:null,modeledStatGain:gain,status:'deterministic'});
   state=draft;inputMs+=budget.perCardMs;inputPlays++;continue;
  }
  if(resource.tags?.CONTROLLER!==p||resource.tags.ZONE!=='HAND'
    ||!['SPELL','BATTLEGROUND_SPELL'].includes(resource.tags.CARDTYPE))continue;
  const profile=require('./guide-spell-growth').currentGuideProfile(resource,state,{cards:cards??{getCard:cardFor}}),effect=profile?.effect;
  if(profile?.executionReady===false||effect?.duration!=='permanent'
    ||!['stats','stats-all-friendly','tavern-half-stats'].includes(effect.kind)
    ||!['friendly-minion','friendly-elemental','friendly-board','live-board-or-tavern-minion','none',null,undefined].includes(profile.targetType))continue;
  const targets=effect.kind==='stats-all-friendly'?[null]:state.board.filter(e=>e.tags?.CONTROLLER===p
   &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'&&!e.tags.DORMANT
   &&(profile.targetType!=='friendly-elemental'||cardFor(e.cardId)?.races?.some(r=>['ELEMENTAL','ALL'].includes(r)))).map(id);
  const budget=playBudget({kind:'play',...(effect.kind==='stats-all-friendly'?{}:{target:1})});
  if(budget.known&&budget.physicalPlays<1)continue;
  let best=null;
  for(const target of targets){
   if(result.probes>=maxProbes)break;result.probes++;
   const forecast=includePhysicalPlay(state,forecastSpellWithBoardTriggers(state,effect,target,cardFor,resource,{cards}),resource,cards);
   if(!forecast.nextState){result.unknown.push(...forecast.reasons||['effect-unavailable']);continue;}
   const gain=statGain(state.board,forecast.nextState.board);
   if(gain>0&&(!best||gain>best.gain))best={gain,target,forecast};
  }
  if(!best)continue;
  result.modeledRetainedStatGain+=best.gain;
  result.sources.push({sourceEntityId:id(resource),cardId:resource.cardId,targetId:best.target,
   modeledStatGain:best.gain,status:best.forecast.status});
  state={...state,...best.forecast.nextState,gold:state.gold,
   hand:(best.forecast.nextState.hand||state.hand).filter(e=>id(e)!==id(resource))};
  inputMs+=budget.perCardMs;inputPlays++;
  if(best.forecast.status!=='deterministic'){
   result.unknown.push(...best.forecast.reasons||['observe-effect-before-continuing']);break;
  }
 }
 if(typeof valueBoard==='function')result.modeledTempoGain=Number.isFinite(initialTempo)
  &&result.sources.every(s=>s.status==='deterministic')?Math.max(0,valueBoard(state.board,state)-initialTempo):0;
 result.conditionalInputMs=inputMs;
 result.conditionalPlays=inputPlays;
 if(includeRefillState)result.terminal=state;
 result.unknown=[...new Set(result.unknown)];return result;
}
function heldAbsorptionPotential(board,context={}){
 const cardFor=context.cardFor||((cid)=>context.cards?.getCard?.(cid,false)??context.brain?.card(cid)),
  card=cardFor('BG35_911'),ids=new Set(context.opportunities?.castableTavernSpellIds||[]),
  spells=(context.hand||[]).filter(e=>e.cardId==='BG35_911'&&ids.has(id(e))),none={count:0,total:0};
 if(card?.text!=='使一个友方元素获得酒馆中生命值最高的随从的一半\n属性值。'||!spells.length)return none;
 const realization=heldResourceRealization(board,{...context,resourceEntityIds:spells.map(id),cardFor,
  valueBoard:(rows,state)=>_reqBoardValue().evaluateBoardTempo(rows,{...context,...state,projectEndTurn:false})});
 return {count:spells.length,total:(realization.modeledTempoGain??0)*.5,resourceRealization:realization,
  sourceEntityIds:realization.sources.map(s=>s.sourceEntityId),
  scope:'one finite owned-resource chain; current use discounted once, no recurring-growth premium'};
}
function fruitVendorPrimary(choice,board,context,prepMs){
 const brain=context.brain,cards=context.cards||brain?.cards,cardFor=cid=>cards?.getCard(cid,false);
 if(!brain||brain.experiment?.heldActivations===false||!Number.isSafeInteger(context.handMax)
  ||context.hand.length>=context.handMax||choice.tags.INTERACTABLE_OBJECT!==1
  ||[1,2].some(n=>require('../data/current-script-slots').read(choice,n).value===null)
  ||require('./copy-eligibility').copyAcquisition(choice,context,cardFor).completes)return [];
 const api=require('./activation-spell-payout'),node={...context,board},
  candidate=api.bindCandidate({action:{kind:'activate',entityId:id(choice),cardId:choice.cardId}},node,brain),
  expected=candidate?.action.knownSpellPayoutExpected;
 if(!expected?.arrivals||expected.paymentCapacityDependent||!candidate.validate(node))return [];
 const budget=_reqDecisionBudget().resourcePlayBudget,use=budget(context),
  remaining=use.known?Math.max(0,use.remainingMs-prepMs):null,
  forecastContext={...node,cards,gold:node.gold-candidate.cost,conditionalRecruitRemainingMs:remaining};
 if(!candidate.apply(forecastContext,node))return [];
 // The activated flag removes the current repeatable-use allowance. Keep the
 // board intact and price only the conditional inventory in the remaining window.
 const boardValue=_reqBoardValue().evaluateBoardValue(board,forecastContext),
  held=heldResourceRealization(board,forecastContext),gems=require('../data/blood-gem-family'),
  otherHeldMs=held.sources.filter(s=>!gems.isGem(s.cardId)&&s.cardId!=='BG35_911')
   .reduce((ms,s)=>ms+budget(forecastContext,{inputAction:{kind:'play',target:s.targetId}}).perCardMs,0),
  allocationContext={...forecastContext,conditionalRecruitRemainingMs:remaining===null?null:Math.max(0,remaining-otherHeldMs)},
  priced=_reqResourceValuation().priceCurrentResources(allocationContext,boardValue),
  payout=priced.knownSpellPayout;
 if(!payout.count)return [];
 return [{board,boardValue,forecastContext,heldResources:held,kind:'activation-spell-supply',cost:candidate.cost,
  sourceEntityId:id(choice),sourceCardId:choice.cardId,generatedCardId:expected.generatedCardId,
  quantity:expected.count,arrivals:expected.arrivals,burned:expected.burned,modeledStatGain:0,
  resources:{value:payout.total-priced.allocation.heldOpportunityCost,conditionalUseValue:payout.total,
   primaryUse:payout.primaryUse,heldOpportunityCost:priced.allocation.heldOpportunityCost},
  scope:'conditional-inventory-after-deployment-and-payment',actualGainConfirmed:false,
  unknown:['generated-entity-values-and-cast-results-require-observation'],
  conditions:['observe-selected-card-arrival','replan-sale-and-deployment','observe-legal-activation',
   'observe-produced-cards-and-fresh-cast-targets']}];
}
// A discover offer is not owned yet. Reuse the existing choose-one primary
// model on detached states only; the actual arrival, legal sub-option, sale
// and physical input remain decisions for the next observed recruit state.
function choiceMinionPrimaries(choice,board,context={}){
 if(context.pendingChoice?.source===require('./tomb-turning').ID)return tombTurningPrimaries(choice,board,context);
 if(require('./tribal-battlecry').nativeIds.has(choice?.cardId))return nativeBattlecryPrimaries(choice,board,context);
 if(require('./battlecry-resource').supplierIds.has(choice?.cardId))return battlecryResourcePrimaries(choice,board,context);
 const cycle=_reqQuilboarCycle(),sewer=require('./sewer-activation'),isSewer=sewer.IDS.has(choice?.cardId),
  isVendor=require('./activation-spell-payout').IDS.has(choice?.cardId),
  isActivation=isVendor||isSewer||['BG36_356','BG36_356_G'].includes(choice?.cardId);
 if(!isActivation&&!cycle.isQuilboarChoice(choice?.cardId)||!Array.isArray(board)
  ||!Array.isArray(choice.enchantments)||!Number.isSafeInteger(context.playerId))return [];
 const cards=context.cards||context.brain?.cards;
 if(typeof cards?.getCard!=='function'||!board.some(e=>id(e)===id(choice)&&e.cardId===choice.cardId))return [];
 const needed=[...((context.board||[]).length>=(context.boardMax??7)?['sell']:[]),'play',...(isActivation?['activate']:[])],
  estimate=needed.reduce((sum,kind)=>sum+(context.brain?.actionDuration?.(kind)??1500),0);
 if(isActivation&&context.recruitTimeAssumed!==true&&Number.isFinite(context.recruitRemainingMs)
  &&context.recruitRemainingMs<estimate+600)return [];
 if(isVendor)return fruitVendorPrimary(choice,board,context,estimate);
 if(isActivation){
  const brain=context.brain,source=board.find(e=>id(e)===id(choice)),cardFor=cid=>cards.getCard(cid,false);
  if(!brain||brain.experiment?.heldActivations===false||!Number.isFinite(context.gold))return [];
  const nextContext={...context,board},action={kind:'activate',entityId:id(source),cardId:source.cardId,
   targets:board.filter(e=>id(e)!==id(source)&&e.tags?.CONTROLLER===context.playerId
    &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION').map(id)};
  let steps;
  if(isSewer){
   // The hypothetical board merges printed tags for body valuation; payable
   // activation parameters must come from the actual offer itself.
   if([1,2,3].some(n=>require('../data/current-script-slots').read(choice,n).value===null)
    ||choice.tags.INTERACTABLE_OBJECT!==1||require('./copy-eligibility').copyAcquisition(choice,context,cardFor).completes)return [];
   steps=sewer.buildCandidates({action,entity:source,ctx:nextContext,brain,forecastDeployment:true});
  }else{
   // Printed tags describe the hypothetical body, not this offer's activation.
   const binding=require('./plan-commitment'),runtime=binding.tyraelParameters(choice);
   if(!binding.tyraelCardMatches(cardFor(choice.cardId),choice.cardId)||!runtime||context.gold<runtime.cost)return [];
   steps=require('./activation-model').stepsFor({action,entity:source,ctx:nextContext,brain,discardTargets:()=>[]});
  }
  const evaluate=_reqBoardValue().evaluateBoardValue,price=require('./value-ledger').goldUtility;
  let best=null;
  for(const step of steps){
   const draft={...nextContext,board:structuredClone(board),flags:{...(context.flags||{})},gold:context.gold-step.cost};
   const applied=step.apply(draft,nextContext);
   if(applied===false||applied?.status&&applied.status!=='modeled')continue;
   const total=evaluate(draft.board,draft).total-price(step.cost);
   if(Number.isFinite(total)&&(!best||total>best.total))best={total,draft,cost:step.cost,targetEntityId:step.action?.target??step.target};
  }
  if(!best)return [];
  const gain=statGain(board,best.draft.board);if(!(gain>0))return [];
  return [{board:best.draft.board,kind:'activation',modeledStatGain:gain,cost:best.cost,targetEntityId:best.targetEntityId,
   ...(isSewer?{forecastContext:best.draft,unknown:['random-extra-keyword-and-actual-grant-unobserved']}:{}),
   sourceEntityId:id(source),sourceCardId:source.cardId,scope:'conditional-choice-activation-only',actualGainConfirmed:false,
   conditions:['observe-selected-card-arrival','replan-sale-and-open-slot','observe-remaining-time','observe-legal-activation-and-target','confirm-stat-result']}];
 }
 return quilboarChoicePrimaries(choice,board,context);
}
function displayedCandidates(context,current,action){
 const entities=new Map([...current.board,...current.hand,...current.shop].map(e=>[id(e),e])),
  state={gameId:current.gameId,turn:current.turn,phase:'recruit',entities,humanPlayer:()=>({playerId:current.playerId}),parser:{options:{list:[]}}};
 return require('./recruit-candidates').buildRecruitCandidates({brain:context.brain,ctx:{...context,...current},state,
  forecastBudget:context.forecastBudget,legal:[{forecastOnly:true,targets:[],subOptions:[],...action}]})
  .filter(c=>c.action.kind===action.kind&&c.action.entityId===action.entityId);
}
function displayedMinionPlay(choice,board,context,{native=false,resource=false}={}){
 const menu=context.pendingChoice,brain=context.brain,cards=context.cards||brain?.cards;
 if(!brain||!cards||!Array.isArray(board)||!menu?.entityIds?.includes(id(choice))||choice.tags?.ZONE!=='SETASIDE')return null;
 const projected=board.find(e=>id(e)===id(choice)&&e.cardId===choice.cardId);
 if(!projected)return null;
 // The current displayed entity is reused only inside this detached forecast.
 // No choice history, actual arrival receipt or play-death obligation is added.
 const offered=native?choice:projected;
 if(native&&(!menu.choicesComplete||menu.playerId!==context.playerId||choice.tags.CONTROLLER!==context.playerId
  ||choice.tagSnapshot?.complete!==true))return null;
 const held={...structuredClone(offered),projectionOnly:true,tags:{...offered.tags,ZONE:'HAND'},
  ...(native?{tagSnapshot:{...choice.tagSnapshot,visibility:'local-known'}}:{})},
  original=context.board||[],removed=original.filter(e=>!board.some(r=>id(r)===id(e))),
  budget=_reqDecisionBudget().resourcePlayBudget(context),
  inputMs=(brain.actionDuration?.('play')??1500)+(removed.length?(brain.actionDuration?.('sell')??1500):0);
 if(removed.length>1||context.hand.length>=(context.handMax??10)||budget.known&&budget.remainingMs<inputMs+600)return null;
 let node=makeSearchState({...context,phase:'recruit',hand:[...(context.hand||[]),held]});
 const transition=_reqEffectTransition().applyCandidateTransition;
 if(removed.length){
  const sale=displayedCandidates(context,node,{kind:'sell',entityId:id(removed[0]),cardId:removed[0].cardId}).find(c=>!c.modelBoundary);
  if(!sale)return null;
  const sold=transition(node,sale,{cards});
  if(sold.status!=='known'||!sold.nextState||sold.admissibleOutcomes)return null;
  node=sold.nextState;
 }
 const position=board.findIndex(e=>id(e)===id(choice));
 const plays=displayedCandidates(context,node,{kind:'play',entityId:id(choice),cardId:choice.cardId})
  .filter(candidate=>candidate.addBoard&&(!candidate.modelBoundary||resource&&candidate.action.battlecryReplayExpected)
    &&!candidate.action.magneticExpected&&!candidate.action.magneticOnly)
  .map(candidate=>({...candidate,positionForState:()=>position,action:{...candidate.action,position}}));
 return {node,cards,plays,remainingMs:budget.known?Math.max(0,budget.remainingMs-inputMs):null};
}
function battlecryResourcePrimaries(choice,board,context){
 const preview=displayedMinionPlay(choice,board,context,{native:true,resource:true});
 if(!preview)return [];
 const {node,cards,plays,remainingMs}=preview,out=[];
 for(const play of plays){
  const result=_reqEffectTransition().applyCandidateTransition(node,play,{cards}),state=result.nextState,
   expected=state?.flags?.knownSpellPayoutObservationRequired?.expected;
  if(!['known','observation_boundary'].includes(result.status)||expected?.mode!=='resource-battlecry-play'
   ||expected.sourceEntityId!==id(choice)||result.admissibleOutcomes)continue;
  const forecastContext={...context,...state,cards,conditionalRecruitRemainingMs:remainingMs},
   boardValue=_reqBoardValue().evaluateBoardValue(state.board,forecastContext),
   priced=_reqResourceValuation().priceCurrentResources(forecastContext,boardValue),
   payout=priced.knownSpellPayout;
  if(!(payout.count>0))continue;
  out.push({board:state.board,boardValue,forecastContext,kind:'battlecry-resource-supply',
   sourceEntityId:id(choice),sourceCardId:choice.cardId,arrivals:expected.arrivals,selection:expected.selection,
   generatedCardId:expected.generatedCardId,cost:0,resources:{value:payout.total-priced.allocation.heldOpportunityCost},
   scope:'conditional production after displayed offer enters play',actualGainConfirmed:false,executionAuthority:false,
   unknown:['actual-selected-card-play-and-resource-arrivals-require-observation']});
 }
 return out;
}
function nativeBattlecryPrimaries(choice,board,context){
 const preview=displayedMinionPlay(choice,board,context,{native:true});
 if(!preview)return [];
 const {node,cards,plays,remainingMs}=preview,transition=_reqEffectTransition().applyCandidateTransition,out=[];
 for(const play of plays){
  const expected=play.actionForState?.(node)?.tribalBattlecryExpected;
  if(!expected)continue;
  const result=transition(node,play,{cards}),state=result.nextState;
  if(result.status!=='known'||!state||result.admissibleOutcomes)continue;
  const forecastContext={...context,...state,conditionalRecruitRemainingMs:remainingMs};
  out.push({board:state.board,forecastContext,kind:'native-battlecry',sourceEntityId:id(choice),sourceCardId:choice.cardId,
   modeledStatGain:statGain(node.board,state.board),cost:0,scope:'displayed-offer-detached-sale-and-play',
   actualGainConfirmed:false,executionAuthority:false});
 }
 return out;
}
function tombTurningPrimaries(choice,board,context){
 const tomb=require('./tomb-turning'),preview=displayedMinionPlay(choice,board,context);
 if(!preview||!require('./triple-discovery-receipt').ordinarySelectionEligibility(tomb.ID,[choice],cid=>preview.cards.getCard(cid,false)))return [];
 const {node,cards,plays,remainingMs}=preview,transition=_reqEffectTransition().applyCandidateTransition,out=[];
 for(const physical of plays){
  const base=transition(node,physical,{cards});
  // An unobserved play callback cannot be completed by killing a guessed body.
  if(base.status!=='known')continue;
  const result=tomb.previewComplete(node,physical,base,{cards}),draft=result.nextState;
  if(result.status!=='known'||!draft||result.admissibleOutcomes&&!result.admissibleOutcomes.completeTransitions)continue;
  const worlds=(result.admissibleOutcomes?.outcomes??[draft]).map(state=>{
   const forecastContext={...context,...state,conditionalRecruitRemainingMs:remainingMs};
   return {board:state.board,forecastContext,boardValue:_reqBoardValue().evaluateBoardValue(state.board,forecastContext)};
  });
  // These worlds belong to one input. Selection prices each complete world
  // and chooses the worst result for comparison, never a preferred outcome.
  out.push({...(worlds.length===1?worlds[0]:{}),kind:'tomb-turning-play-death',sourceEntityId:id(choice),sourceCardId:choice.cardId,
   ...(worlds.length>1?{admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,
    expectedCount:worlds.length,outcomes:worlds}}:{}),
   playDeathProjection:result.playDeathProjection,cost:0,unknown:['tomb-offer-arrival-play-and-death-unobserved'],
   scope:'displayed-offer-detached-play-and-native-death-preview',actualGainConfirmed:false,executionAuthority:false});
 }
 return out;
}
function choiceSpellPrimaries(choice,board,context={}){
 const cards=context.cards||context.brain?.cards,card=cards?.getCard?.(choice?.cardId,false);
 if(!['Spell','Battleground_spell'].includes(card?.type)||!Array.isArray(board)||!Number.isSafeInteger(context.playerId))return [];
 if(_reqQuilboarCycle().isQuilboarChoice(choice.cardId))
  return Array.isArray(choice.enchantments)?quilboarChoicePrimaries(choice,board,context):[];
 return card.spellSchool==='TAVERN'?displayedTavernSpellPrimaries(choice,board,context,cards):[];
}
function displayedTavernSpellPrimaries(choice,board,context,cards){
 const {brain,pendingChoice:menu,playerId,hand,choiceSpellBudget:forecastBudget}=context;
 if(!brain||!menu?.choicesComplete||menu.playerId!==playerId||!menu.entityIds.includes(id(choice))
  ||choice.tags?.ZONE!=='SETASIDE'||choice.tags.CONTROLLER!==playerId||choice.tagSnapshot?.complete!==true
  ||hand.length>=(context.handMax??10))return [];
 const profile=require('../data/effects').effectProfile(choice.cardId,cards);
 if(!profile||profile.executionReady===false)return [];
 const targetType=profile.targetType,targeted=targetType!=null&&!['none','friendly-board'].includes(targetType)
  &&profile.targetPolicy!=='friendly-board-buff',
  targets=targeted?[...board,...context.shop||[],...hand].filter(e=>e.tags?.CARDTYPE==='MINION').map(id):[],
  action={kind:'play',entityId:id(choice),cardId:choice.cardId,targets},
  {resourcePlayBudget,ForecastBudgetExceeded,checkForecastBudget}=_reqDecisionBudget(),
  budget=resourcePlayBudget(context,{inputAction:targeted?{...action,target:targets[0]}:action});
 if(budget.known&&budget.physicalPlays<1)return [];
 // This detached source represents an eventual reward. The menu's COST is the
 // tavern price; an acquired tavern spell is played from hand and is rebound
 // from the live entity after selection.
 const held={...structuredClone(choice),projectionOnly:true,tags:{...choice.tags,CARDTYPE:'SPELL',ZONE:'HAND',COST:0},
  tagSnapshot:{...choice.tagSnapshot,visibility:'local-known'}},
  node=makeSearchState({...context,board,hand:[...hand,held]}),
  value=state=>{const detail=brain.boardPlanDetail(state.board,{...state,forecastBudget});return detail.foundationValuation?.total??detail.total;},
  transition=_reqEffectTransition().applyCandidateTransition,out=[];
 try{
  checkForecastBudget(forecastBudget,'discover-spell.candidates');
  const plays=displayedCandidates({...context,forecastBudget},node,action).filter(c=>c.apply);
  if(!plays.length)return out;
  const before=value(context);
  for(const play of plays){
   checkForecastBudget(forecastBudget,'discover-spell.transition');
   const result=transition(node,play,{cards,forecastBudget,strict:true});
   if(!result.nextState||result.admissibleOutcomes||!['known','observation_boundary'].includes(result.status))continue;
   const forecastContext={...context,...result.nextState,conditionalRecruitRemainingMs:budget.known?budget.remainingMs-budget.perCardMs:null};
   out.push({board:forecastContext.board,forecastContext,kind:'tavern-spell-cast',cost:0,
    terminalDelta:value(forecastContext)-before,modeledStatGain:statGain(board,forecastContext.board),
    sourceEntityId:id(choice),sourceCardId:choice.cardId,targetEntityId:play.action.target??null,
    transitionStatus:result.status,unknown:result.reasons,actualGainConfirmed:false,executionAuthority:false});
  }
 }catch(error){if(!(error instanceof ForecastBudgetExceeded))throw error;}
 return out;
}
function quilboarChoicePrimaries(choice,board,context){
 const cycle=_reqQuilboarCycle(),cards=context.cards||context.brain?.cards,
  isMinion=cards.getCard(choice.cardId,false)?.type==='Minion',grant=context.discoveryChooseBoth,
  discoveryBoth=grant?.schema==='discovery-choose-both/v1'&&grant.playerId===context.playerId
   &&grant.gameId===context.gameId&&grant.turn===context.turn&&grant.offerEntityIds.includes(id(choice))?grant:null,
  source={...choice,tags:{...choice.tags,ZONE:'HAND',CONTROLLER:context.playerId}},
  originalHand=context.hand||[],before=makeSearchState({...context,phase:'recruit',
   board:board.filter(e=>id(e)!==id(choice)),hand:[...originalHand,source]}),
  action={kind:'play',entityId:id(source),cardId:source.cardId},
  both=cycle.chooseMode(before,source,action,cid=>cards.getCard(cid,false),{forecast:true,discoveryBoth})?.both,
  branches=both?[null]:cycle.branchIds(source.cardId),out=[],
  useBudget=_reqDecisionBudget().resourcePlayBudget(context),
  saleMs=isMinion&&(context.board||[]).length>=(context.boardMax??7)?context.brain?.actionDuration?.('sell')??1500:0;
 for(const branch of branches){
  const targeted=source.cardId==='BG31_880'&&both
   ||source.cardId==='BG31_886'&&(branch===null||branch===cycle.branchIds(source.cardId)[0]),
   targets=targeted?board.filter(e=>e.tags?.CONTROLLER===context.playerId&&e.tags.ZONE==='PLAY'
    &&e.tags.CARDTYPE==='MINION'&&!e.tags.DORMANT).map(id):[null];
  for(const target of targets){
  const inputMs=saleMs+(context.brain?.actionDuration?.({kind:'play',...(branch?{subOptionCount:2}:{}),...(target!=null?{target}:{})})??1500);
  if(useBudget.known&&useBudget.remainingMs<inputMs+600)continue;
  const selected={...action,...(branch?{deferredSubOptionCardId:branch}:{}),...(target!=null?{target}:{}),
    ...(isMinion?{position:board.findIndex(e=>id(e)===id(choice))}:{})},
   transition=_reqEffectTransition().applyCandidateTransition(before,{action:selected,handEntity:id(source),
    ...(isMinion?{addBoard:source}:{}),cost:0,utility:0,quilboarCycle:{forecastChoice:true,discoveryBoth}},{cards}),
   expected=transition.resourceGrowthExpected?.quilboar,draft=transition.nextState;
  if(!draft||!expected)continue;
  const forecastContext={...context,...draft,pendingGemPayout:draft.flags?.gemPayoutObservationRequired,
    conditionalRecruitRemainingMs:useBudget.known?Math.max(0,useBudget.remainingMs-inputMs):null},
   baseline=_reqBoardValue().evaluateBoardValue(draft.board,forecastContext),
   priced=expected.generated.length?_reqResourceValuation().priceCurrentResources(forecastContext,baseline):null,
   gems=priced?.gemPayout??{count:0,total:0},
   discoveries=expected.generated.some(g=>['discover-current-tier-minion','discover-current-tier-tavern-spell'].includes(g.kind))
    ?priced.knownSpellPayout:{count:0,total:0},
   training=expected.generated.some(g=>g.kind==='gem-training')
    ?priced.knownSpellPayout:{count:0,total:0},
   bountyCast=priced?.bountyCast??{count:0,total:0},bountyPrimary=priced?.bountyPrimary??{total:0},
   free=Number.isSafeInteger(draft.freeRefreshCount)&&Number.isSafeInteger(before.freeRefreshCount)
    ?Math.max(0,draft.freeRefreshCount-before.freeRefreshCount):0,
   heldOpportunityCost=priced?.allocation.heldOpportunityCost??0,
   resources={gems,discoveries,training,bountyCast,bountyPrimary,freeRefreshCount:free,heldOpportunityCost,allocation:priced?.allocation,
    value:gems.total+discoveries.total+training.total+bountyCast.total+bountyPrimary.total+require('./value-ledger').goldUtility(free)-heldOpportunityCost},
   gain=statGain(board,draft.board);
  out.push({board:draft.board,boardValue:baseline,forecastContext,kind:!isMinion?'quilboar-spell-choice':source.cardId.replace(/_G$/,'')==='BG36_341'?'quilboar-gems':'quilboar-choice',
   modeledStatGain:gain,cost:0,sourceEntityId:id(source),sourceCardId:source.cardId,mode:expected.mode,
   branch,targetEntityId:target,gemStrength:expected.gemStrength,generated:expected.generated,resources,unknown:transition.reasons,
   transitionStatus:transition.status,primarySpell:expected.primarySpell,pendingStartBuff:expected.pendingStartBuff,
   ...(expected.forecastChooseBothGrant?{chooseBothGrant:expected.forecastChooseBothGrant}:{}),
   scope:'conditional-choice-primary-and-resource-use',actualGainConfirmed:false,
   conditions:['observe-selected-card-arrival',...(isMinion?['replan-sale-and-open-slot']:[]),'observe-remaining-time','observe-legal-play-and-branch','confirm-effect-and-resource-arrivals']});
  }
 }
 return out;
}
module.exports={heldResourceRealization,heldAbsorptionPotential,choiceMinionPrimaries,choiceSpellPrimaries};
