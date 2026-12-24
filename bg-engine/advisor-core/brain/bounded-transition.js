'use strict';
// Advance one COMMON action through every currently admissible state using the
// existing transition. No optimistic branch selection, probabilities, or new
// decision engine. The real next observation always replaces this envelope.
function advance(node,candidate,options,{apply,evaluate,valueOf,tempoOf,riskOf,immediateOf,statOf,resolveAction,initialAction,now,deadline,limit=64,deferValuation=false}){
 const initial=node.admissibleStates?null:apply(node,candidate,options);
 if(initial&&!initial.admissibleOutcomes)return {transition:initial};
 const single=initial?.admissibleOutcomes;
 if(single?.scope==='admissible-not-probabilistic'&&single.completeTransitions===true
  &&single.expectedCount===1&&single.outcomes?.length===1&&!single.ownedContinuationsOnly){
  const [outcome]=single.outcomes;
  const known=initial.status==='known'&&!single.terminalObservation;
  const ownedPurchase=candidate.action.kind==='buy'&&initial.status==='observation_boundary'
   &&require('./purchase-trinket-resources').purchasedBodyPrefix(outcome,options.cards);
  if(known||ownedPurchase)return {transition:{...initial,nextState:outcome,admissibleOutcomes:undefined}};
 }
 const parents=node.admissibleStates||[node],entries=[];
 let bounded=!!node.admissibleStates,rootSource=node.admissibleForecast?.rootSource??null,terminalObservation=false,
  ownedContinuationsOnly=node.admissibleForecast?.ownedContinuationsOnly===true;
 const fail=reason=>({transition:{status:'unsupported',reasons:[reason]}});
 for(const state of parents){
  // Structural history (pending refill, shared steps and spent budget) is
  // common to every world; entity/counter facts come from that world.
  const parent=node.admissibleStates?{...node,...state,admissibleStates:undefined,admissibleForecast:undefined}:state;
  if(now('turn-plan.admissible-transition')>=deadline)return fail('admissible-time-budget');
  const action=initial?(initialAction??candidate.action):resolveAction?resolveAction(parent)
   :candidate.actionForState?candidate.actionForState(parent,{forecastBudget:options.forecastBudget}):candidate.action;
  if(!action)return fail('ADMISSIBLE_ACTION_UNAVAILABLE');
  if(ownedContinuationsOnly&&!rootSource.ownedContinuationEntityIds.includes(action.entityId))
   return fail('ADMISSIBLE_CONTINUATION_NOT_OWNED');
  const result=initial||apply(parent,{...candidate,action},options),set=result.admissibleOutcomes;
  if(set){
   if(set.scope!=='admissible-not-probabilistic'||set.completeTransitions!==true||!Array.isArray(set.outcomes)
    ||set.outcomes.length!==set.expectedCount||set.expectedCount<1)return fail('ADMISSIBLE_TRANSITION_INCOMPLETE');
   bounded=true;rootSource=rootSource??set.source;
   ownedContinuationsOnly=ownedContinuationsOnly||set.ownedContinuationsOnly===true;
   terminalObservation=terminalObservation||set.terminalObservation===true;
   for(let i=0;i<set.outcomes.length;i++)entries.push({state:set.outcomes[i],hash:set.outcomeHashes?.[i],result,parent,action});
  }else{
   if(node.admissibleStates&&result.status!=='known')return fail('ADMISSIBLE_CONTINUATION_UNMODELED');
   if(!node.admissibleStates)return {transition:result};
   entries.push({state:result.nextState,result,parent,action});
  }
  if(entries.length>(terminalObservation||ownedContinuationsOnly?2048:limit))return fail('admissible-outcome-cap');
 }
 if(!bounded||!entries.length)return fail('ADMISSIBLE_TRANSITION_EMPTY');
 const identity=e=>[e.id,e.cardId],shape=s=>JSON.stringify([s.gold,s.board.map(e=>[...identity(e),...['DIVINE_SHIELD','TAUNT','WINDFURY','MEGA_WINDFURY','REBORN','VENOMOUS','POISONOUS','STEALTH'].map(k=>e.tags?.[k]??null)]),s.hand.map(identity),s.shop.map(identity)]),expectedShape=shape(entries[0].state);
 const commonResourceShape=entries.every(e=>shape(e.state)===expectedShape);
 if(!commonResourceShape&&!terminalObservation&&!ownedContinuationsOnly)return fail('ADMISSIBLE_RESOURCE_SHAPE_CHANGED');
 const pendingValuation=deferValuation&&!terminalObservation;
 let worst=null,low=Infinity,high=-Infinity,minTempo=Infinity,tempoKnown=true,maxRisk=-Infinity,minImmediate=Infinity,minStats=Infinity,riskKnown=true,immediateKnown=true,statsKnown=true;
 const keys=[];
 for(const entry of entries){
  if(now('turn-plan.admissible-evaluation')>=deadline)return fail('admissible-time-budget');
  if(pendingValuation)continue;
  const evaluated=evaluate(entry.state,entry.parent,entry.action),value=valueOf(evaluated),tempo=tempoOf(evaluated);
  if(!Number.isFinite(value))return fail('ADMISSIBLE_VALUATION_UNKNOWN');
  if(Number.isFinite(tempo))minTempo=Math.min(minTempo,tempo);else tempoKnown=false;
  const risk=riskOf?.(evaluated),immediate=immediateOf?.(evaluated),stats=statOf?.(entry.state);
  if(Number.isFinite(risk))maxRisk=Math.max(maxRisk,risk);else riskKnown=false;
  if(Number.isFinite(immediate))minImmediate=Math.min(minImmediate,immediate);else immediateKnown=false;
  if(Number.isFinite(stats))minStats=Math.min(minStats,stats);else statsKnown=false;
  if(value<low){low=value;worst=entry;}high=Math.max(high,value);
  keys.push(entry.hash??require('./state-semantics').hashSearchState(entry.state,{sharedLiveCache:options.sharedLiveCache}));
 }
 if(pendingValuation)worst=entries[0];
 const completedAfterDeadline=now('turn-plan.admissible-complete')>=deadline;
 return {...(completedAfterDeadline?{completedAfterDeadline:true}:{}),
  transition:{...worst.result,status:terminalObservation?'observation_boundary':'known',nextState:worst.state,admissibleOutcomes:undefined,reasons:terminalObservation?(worst.result.reasons||[]):[]},
  sourceNode:worst.parent,sourceAction:worst.action,states:entries.map(e=>e.state),keys:keys.sort(),
  evidence:{scope:'admissible-not-probabilistic',completeEnumeration:true,outcomes:entries.length,requiredOutcomes:entries.length,
   lowerValue:pendingValuation?null:low,upperValue:pendingValuation?null:high,minimumTempoDelta:!pendingValuation&&tempoKnown?minTempo:null,rootSource,
   maximumRiskIncrease:!pendingValuation&&riskKnown?Math.max(0,maxRisk):null,minimumImmediateDelta:!pendingValuation&&immediateKnown?minImmediate:null,minimumStatDelta:!pendingValuation&&statsKnown?minStats:null,
   sameActionInEveryState:true,commonResourceShape,...(ownedContinuationsOnly?{ownedContinuationsOnly:true}:{}),...(terminalObservation?{terminalObservation:true}:{}),selectionRuleKnown:false,actualGainConfirmed:false,
   routeOpportunityExcluded:true}};
}
module.exports={advance};
