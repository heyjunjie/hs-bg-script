'use strict';
// A native arrival can merge board copies in only some worlds. Price a real
// closure in each world with the production planner; execute only the common
// first action. The existing rolling commitment replans after its actual receipt.
const { scope, deathSpellScope, ownedSpellPrefix, matchesOwnedSpellPrefix, completeObservedRefill: complete } = require('../data/admissible-prefix');
function plan(input,sale,{now,deadline}){
 const held=new Set(input.snapshot.hand.map(e=>e.id)),
  plays=input.candidates.filter(c=>c.action.kind==='play'&&c.addBoard&&!c.action.magneticOnly
   &&held.has(c.handEntity??c.action.entityId)),memo=sale.observedRefillCache?.()??sale.sharkTransitionCache?.(),
  key=JSON.stringify([input.snapshot,sale.action,plays,input.maxDepth,input.remainingMs,input.foundationUpgrade],
   (name,value)=>typeof value==='function'?undefined:value instanceof Set?[...value]:value);
 let work=memo?.refillWork;
 if(!work||work.key!==key||work.evaluate!==input.evaluate){
  const transition=require('./effect-transition').applyCandidateTransition(input.snapshot,sale,{cards:input.cards,
   strict:input.foundationUpgrade?.stateSemantics==='on',boardMax:input.snapshot.boardMax,handMax:input.snapshot.handMax,
   yearAutomaticTriggerBoundaries:input.yearAutomaticTriggerBoundaries,
   yearAutomaticCounterModel:input.yearAutomaticCounterModel,yearSpendTrinketModel:input.yearSpendTrinketModel,
   yearPlayedCardGrowthModel:input.yearPlayedCardGrowthModel,yearBattlecryHistoryModel:input.yearBattlecryHistoryModel,
   forecastBudget:{now,deadline}}),set=transition.admissibleOutcomes;
  const spellSale=require('./spell-sale-resource').ownedRefillSource(input.snapshot,sale.action,transition,input.cards)
   ??require('./butchering').ownedRefillSource(input.snapshot,sale.action,transition);
  if(spellSale){
   work={key,evaluate:input.evaluate,transition,states:set?.outcomes??[transition.nextState],branches:[],index:0,done:false,spellSale};
  }else if(sale.observedRefillCandidates){
   if(transition.status!=='known')return null;
   work={key,evaluate:input.evaluate,transition,states:[transition.nextState],branches:[],index:0,done:false,
    knownArrival:sale.action.knownSaleResourceExpected};
  }else{
  if(transition.status!=='known'||set?.source?.scope!=='complete-shark-sale-native-outcomes'
   ||!set.completeTransitions||set.outcomes.length!==set.expectedCount
   ||!set.outcomes.some(s=>s.board.length<input.snapshot.board.length-1))return null;
  work={key,evaluate:input.evaluate,transition,states:set.outcomes,branches:[],index:0,done:false};
  }
  if(memo)memo.refillWork=work;
 }
 if(work.done)return work.result;
 while(work.index<work.states.length){
  const remaining=deadline-now('observed-refill.branch');if(remaining<=0)return null;
  const state=work.states[work.index],continuations=[...plays,...(sale.observedRefillCandidates?.(state)||[])],
   allowed=new Set(continuations.map(c=>c.action.entityId)),
   branch={...work.transition,nextState:state,admissibleOutcomes:undefined},
   initialNativeBranch={action:sale.action,transition:branch,...(work.spellSale?{ownedRefillPrefix:work.spellSale}:{})},
   branchInput={...input,now,budgetMs:remaining,initialNativeBranch,
    legal:input.legal.filter(a=>require('../actions').matchesLegalAction(sale.action,a))},
   needed=input.snapshot.board.length-state.board.length,
   ready=continuations.filter(c=>state.hand.some(e=>e.id===(c.handEntity??c.action.entityId)))
    .sort((a,b)=>(b.addBoard.tags.ATK+b.addBoard.tags.HEALTH)-(a.addBoard.tags.ATK+a.addBoard.tags.HEALTH)),
   distinct=ready.filter((c,i)=>ready.findIndex(other=>other.action.entityId===c.action.entityId)===i);
  // Price a closed incumbent first. The exact-sequence path evaluates only
  // the original and final states, rather than every intermediate permutation.
  // Native T still owns capacity, callbacks and ordering. Failed compound
  // deployments retain the ordinary planner below, with the SAME deadline.
  let line=needed>0&&needed+1<=input.maxDepth&&distinct.length>=needed
   ?require('./resource-closure').planCandidateSequence(branchInput,[sale,...distinct.slice(0,needed)]):null;
  if(!line){
   const rest=deadline-now('observed-refill.closure-search');if(rest<=0)return null;
   const result=require('./turn-planner').planTurn({...branchInput,budgetMs:rest,
    candidates:[sale,...continuations],initialNativeBranch,
    maxLines:8});
   line=result.lines.find(l=>l.completion?.closed===true&&!l.completion.obligations?.length
     &&l.foundationProof?.closed===true&&completeSteps(l,work.spellSale)
     &&l.searchStatus==='complete'&&l.board.length>=input.snapshot.board.length
     &&l.steps[0]?.kind===sale.action.kind&&l.steps[0].entityId===sale.action.entityId
     &&l.steps.slice(1).every(a=>a.kind==='play'&&allowed.has(a.entityId)));
   if(!line){
    // The unfinished branch stays at this index; the next decision stage uses
    // cached native worlds and already completed closures rather than root work.
    if(result.timedOut)return null;
    work.done=true;work.result=null;return null;
   }
  }
  work.branches.push(line);work.index++;
 }
 const branches=work.branches,worst=branches.reduce((a,b)=>b.score<a.score?b:a),
  duration=Math.max(...branches.map(b=>b.durationMs)),count=branches.length,
  sum=rows=>rows.reduce((n,e)=>n+e.tags.ATK+e.tags.HEALTH,0),
  delta=key=>branches.map(b=>b.scoreBreakdown?.[key]),minimum=xs=>xs.every(Number.isFinite)?Math.min(...xs):null,
  summary=branches.map((b,i)=>{
   const bounded=b.foundationProof.steps.slice(1).some(step=>step.known==='bounded');
   return {world:i,steps:bounded?b.steps:b.steps.map(a=>({kind:a.kind,entityId:a.entityId,cardId:a.cardId,
    position:a.position??null,target:a.target??null})),score:b.score,completion:b.completion,
    foundationProof:b.foundationProof,resourceOutcome:b.resourceOutcome,durationMs:b.durationMs,
    ...(bounded?{admissibleForecast:b.admissibleForecast}:{})};
  });
 if(work.knownArrival){
  const e=work.knownArrival,steps=worst.steps.map((a,i)=>i&&!held.has(a.entityId)?{...a,
   observedRefillTemplate:{sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,cardId:a.cardId}}:a);
  work.result={...worst,steps,firstAction:steps[0],durationMs:duration,estimatedDurationMs:duration,
   scope:'current-candidate-observed-refill',combatObservationBoundary:true,
   observedRefillPolicy:{scope,execute:'first-action-only; observe and use rolling replan',
    sourceScope:'known-sale-native-arrival',expected:e,branches:summary,
    maximumSteps:steps.length,minimumBoardSize:input.snapshot.board.length}};
  work.done=true;return work.result;
 }
 work.result={...worst,firstAction:worst.steps[0],durationMs:duration,estimatedDurationMs:duration,
  scope:'current-candidate-observed-refill',combatObservationBoundary:true,
  foundationProof:{...worst.foundationProof,steps:worst.foundationProof.steps.map((s,i)=>i? s:{...s,known:'bounded'})},
  observedRefillPolicy:{scope,execute:'first-action-only; observe and use rolling replan',branches:summary,
   ...(work.spellSale?.scope===deathSpellScope?{sourceScope:deathSpellScope,targetEntityId:work.spellSale.targetEntityId}:{}),
   maximumSteps:Math.max(...branches.map(b=>b.steps.length)),minimumBoardSize:input.snapshot.board.length},
  admissibleForecast:{scope:'admissible-not-probabilistic',completeEnumeration:true,outcomes:count,requiredOutcomes:count,
   sameActionInEveryState:false,sameFirstActionInEveryState:true,ownedContinuationsOnly:true,
   rootSource:work.spellSale??work.transition.admissibleOutcomes.source,commonResourceShape:false,
   lowerValue:worst.score,upperValue:Math.max(...branches.map(b=>b.score)),minimumTempoDelta:minimum(delta('tempo')),
   minimumImmediateDelta:minimum(branches.map(b=>b.scoreBreakdown?.tempo+b.scoreBreakdown?.nextEndTurn)),
   minimumStatDelta:Math.min(...branches.map(b=>sum(b.board)-sum(input.snapshot.board))),
   maximumRiskIncrease:minimum(delta('risk'))===null?null:Math.max(0,...delta('risk')),
   selectionRuleKnown:false,actualGainConfirmed:false,routeOpportunityExcluded:true}};
 work.done=true;return work.result;
}
module.exports={plan,complete,ownedSpellPrefix,matchesOwnedSpellPrefix};
