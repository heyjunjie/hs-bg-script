'use strict';
class ForecastBudgetExceeded extends Error{
 constructor(stage){super('Forecast time budget exhausted: '+stage);this.name='ForecastBudgetExceeded';this.stage=stage;}
}
function checkForecastBudget(budget,stage){
 if(budget&&budget.now(stage)>=budget.deadline)throw new ForecastBudgetExceeded(stage);
}
// A valuation's future inputs share the observed recruit clock. Automatic
// repeats belong to one physical input; unknown clocks remain conditional.
function resourcePlayBudget(ctx,{priorPlays=0,priorMs=0,currentRecruit=true,inputAction=null}={}){
 const remaining=Object.hasOwn(ctx,'conditionalRecruitRemainingMs')?ctx.conditionalRecruitRemainingMs
  :Number.isFinite(ctx.recruitRemainingMs??ctx.remainingMs)
   ?Math.max(0,(ctx.recruitRemainingMs??ctx.remainingMs)-(ctx.forecastElapsedMs??0)):null,
  measured=ctx.brain?.actionDuration?.(inputAction??'play'),perCardMs=Number.isFinite(measured)&&measured>0?measured:1400,
  known=currentRecruit&&ctx.recruitTimeAssumed!==true&&Number.isFinite(remaining);
 return {known,window:currentRecruit?'current-recruit':'future-recruit',remainingMs:known?remaining:null,perCardMs,priorPlays,priorMs,
  physicalPlays:known?Math.max(0,Math.min(Math.floor((remaining-600-priorMs)/perCardMs),ctx.resourcePlayLimit??Infinity)-priorPlays):null};
}
// Allocate one physical-input window among existing resource valuations.
// These are conditional assets, not another action search or input queue.
function allocateResourcePlays(pools,physicalPlays,{forecastBudget=null}={}){
 let states=new Map([[0,{total:0,quotes:{},allocations:{},used:0}]]);
 for(const pool of pools){
  const cost=pool.costPerPlay??1,quotes=Array.from({length:Math.min(pool.count,Math.floor(physicalPlays/cost))+1},(_,n)=>{
   checkForecastBudget(forecastBudget,'resource-allocation.quote');const q=pool.quote(n);
   checkForecastBudget(forecastBudget,'resource-allocation.quoted');return q;
  }),next=new Map();
  for(const [spent,state]of states)for(let n=0;n<quotes.length&&spent+n*cost<=physicalPlays;n++){
   const total=state.total+quotes[n].total,key=spent+n*cost,old=next.get(key);
   if(!old||total>old.total+1e-9)next.set(key,{total,used:state.used+n,
    quotes:{...state.quotes,[pool.id]:quotes[n]},allocations:{...state.allocations,[pool.id]:n}});
  }
  states=next;
 }
 let best=null;
 for(const [cost,state]of states)if(!best||state.total>best.total+1e-9||Math.abs(state.total-best.total)<1e-9&&cost<best.cost)best={...state,cost};
 return best??{total:0,quotes:{},allocations:{},used:0,cost:0};
}
// One decision owns one search deadline. Stage limits reserve time for a
// usable current line before counterfactual/diagnostic work. No timeout stops
// Auto or promotes an incomplete proof to a completed effect.
function needsCapacitySearch({boardSize=0,boardMax=7,handSize=0,handMax=10,remainingMs=null,timeAssumed=false,hasReplacement=false}={}){
 // This changes search depth/beam/budget only. The ordinary transition and
 // execution guards still own payment, refill, source and deadline validity.
 return timeAssumed!==true&&Number.isFinite(remainingMs)&&remainingMs>=10000
  &&(handSize>=handMax||handSize>=handMax-1&&boardSize>=boardMax||boardSize>=boardMax&&hasReplacement);
}
// A long observed turn can contain several closed operating cycles. Six
// actions are not an economic horizon. Actual per-step timing, resources,
// observation boundaries and the shared CPU deadline still bound the search.
function operatingDepth({candidates=[],remainingMs=null,timeAssumed=false,defaultDepth=4}={}){
 if(timeAssumed||!Number.isFinite(remainingMs))return defaultDepth;
 const shortest=candidates.reduce((ms,c)=>Math.min(ms,
  Number.isFinite(c.durationMs)&&c.durationMs>0?c.durationMs:1400),Infinity);
 return Math.max(0,Math.floor((remainingMs-600)/(Number.isFinite(shortest)?shortest:1400)));
}
function recruitSearchWindow({now, startedAt, budgetMs, remainingMs, lateComparisonMs}) {
 const deadline = startedAt + budgetMs;
 const obsDigests = new WeakMap();
 const valuations = new WeakMap();
 return {
  deadline,
  wideDeadline: deadline - lateComparisonMs,
  input(evaluate, limit, cap) {
   let evaluationMemo = valuations.get(evaluate);
   if (!evaluationMemo) {
    evaluationMemo = new Map();
    valuations.set(evaluate, evaluationMemo);
   }
   const at = now();
   const end = Math.min(deadline, limit, at + cap);
   return { evaluate, evaluationMemo, obsDigests, deadline: end, now,
    budgetMs: Math.max(0, end - at),
    remainingMs: remainingMs == null ? null : Math.max(0, remainingMs - (at - startedAt)) };
  },
 };
}
function preparationBudget({remainingMs=null,timeAssumed=false,now=()=>require('perf_hooks').performance.now()}={}){
 // Missing recruit time limits the action horizon, not the native rule work
 // required to construct that action. The old 400ms preparation ceiling made
 // a full observed hand exhaust the entire decision before search even began.
 const known=Number.isFinite(remainingMs)&&remainingMs>=0,actionable=known&&timeAssumed!==true?Math.max(0,remainingMs-1800):3000,
  maxTotalMs=Math.min(3000,actionable),
  startedAt=now('brain.generation.begin'),reserve=Math.min(220,maxTotalMs*.55);
 return {now,deadline:startedAt+Math.max(0,maxTotalMs-reserve),finish(){
  return {startedAt,elapsedMs:Math.max(0,now('brain.generation.complete')-startedAt),maxTotalMs};
 }};
}
function decisionBudget({remainingMs=null,capacityPressure=false,heldResources=0,upgradeAvailable=false,currentActionBudgetMs=0,urgentRefillDurationMs=null,currentCashoutDurationMs=null,boundedPayoffDurationMs=null,singleInputOnly=false,timeAssumed=false,preparation=null,now=()=>require('perf_hooks').performance.now()}={}){
 const known=Number.isFinite(remainingMs)&&remainingMs>=0&&timeAssumed!==true;
 const actionable=known?Math.max(0,remainingMs-1800):null;
 const ceiling=capacityPressure?1000:heldResources>2?650:400;
 const highCapacityWork=known&&remainingMs>=20000&&Number.isFinite(currentActionBudgetMs)
  ?Math.min(capacityPressure?3000:1600,Math.max(0,currentActionBudgetMs),actionable*.06):0;
 // A visible, affordable buy/use can have several exact recipient sets.
 // Give that comparison unused preparation time only after reserving time
 // for the complete physical sequence and observation.
 const preparationMs=Number.isFinite(preparation?.elapsedMs)?Math.max(0,preparation.elapsedMs):0;
 const currentWork=Math.max(highCapacityWork,known&&Number.isFinite(boundedPayoffDurationMs)
  ?Math.min(1600,Math.max(0,remainingMs-boundedPayoffDurationMs-600-preparationMs)):0);
 // Once a sale was actually confirmed, retain enough bounded search time to
 // compare an immediately legal one-card refill before the remaining clock.
 const refillWork=known&&Number.isFinite(urgentRefillDurationMs)
  ?Math.min(180,Math.max(0,remainingMs-urgentRefillDurationMs-600)):0;
 // A directly observed one-input payoff needs a valued closed line before
 // broader search. Reserve only slack after that actual input and600ms tail,
 // within the original overall preparation ceiling (no new global budget).
 const cashoutWork=known&&Number.isFinite(currentCashoutDurationMs)&&currentCashoutDurationMs>0
  ?Math.min(480,Math.max(0,remainingMs-currentCashoutDurationMs-600)):0;
 // This only allocates unused CPU time under the existing preparation cap.
 // Held resources do not prove more recruit time or authorize more actions.
 const heldWork=!known&&(heldResources>0||capacityPressure)&&preparation?Math.max(0,preparation.maxTotalMs-preparationMs):0,
  capacityRate=capacityPressure&&remainingMs>=10000?.038:.018,
  ordinaryPlanningMs=Math.max(known?Math.min(ceiling,Math.max(0,actionable*capacityRate)):400,currentWork,refillWork,cashoutWork),
  // A single-input frontier uses what remains inside the same deadline.
  singleWork=known&&singleInputOnly&&preparation?Math.max(0,preparation.maxTotalMs-preparationMs):0,
  planningMs=Math.max(ordinaryPlanningMs,heldWork,singleWork),
  totalMs=preparation?Math.min(preparation.maxTotalMs,preparationMs+planningMs):planningMs,
  started=Number.isFinite(preparation?.startedAt)?preparation.startedAt:now(),stages=[];
 let deadline=started+totalMs,continuationSlack=null;
 const remaining=()=>Math.max(0,deadline-now());
 // Preparation has already spent part of this same deadline. Reserving
 // counterfactual time from the original total could consume the entire
 // remaining executable window before the first candidate was expanded.
 const planningWindow=remaining(),upgradeReserveMs=upgradeAvailable?Math.min(80,planningWindow*.2):0,
  executableReserveMs=Math.min(120,planningWindow*.35);
 let reservedUpgrade=upgradeReserveMs,reservedExecutable=executableReserveMs;
 const currentRemaining=()=>Math.max(0,remaining()-reservedUpgrade-reservedExecutable);
 const shares={prefix:.35,operating:.35,executable:.65,shadow:.2,diagnostic:.08};
 return {get deadline(){return deadline;},totalMs,cashoutWork,remaining,currentRemaining,
  releaseContinuationSlack(){
   const at=now('brain.continuation.release'),previous=deadline;
   // Once a usable cast has been valued, release only the extra held-resource
   // CPU allowance. This neither supplies recruit time nor changes input rights.
   if(!known&&heldWork>ordinaryPlanningMs)deadline=Math.min(deadline,at+ordinaryPlanningMs);
   continuationSlack={deadline,releasedMs:Math.max(0,previous-deadline),comparisonMs:Math.max(0,deadline-at)};
   return {...continuationSlack};
  },
  beginExecutableSearch(){reservedExecutable=0;},
  beginUpgradeComparison(){reservedUpgrade=0;reservedExecutable=0;},
  cap(stage){return Math.min(currentRemaining(),stage==='executable'&&(currentWork>0||singleWork>0)
   ?totalMs:totalMs*(shares[stage]??1));},
  record(stage,startedAt,report={},allocatedBudgetMs=report.searchReport?.budgetMs??null){stages.push({stage,elapsedMs:Math.max(0,now()-startedAt),
   budgetMs:allocatedBudgetMs,
   expanded:report.expanded??null,status:report.searchStatus??null,timedOut:report.timedOut===true});},
  view(){return {schemaVersion:1,totalMs,effectiveTotalMs:Math.max(0,deadline-started),...(preparation?{preparationMs,ordinaryPlanningMs,planningMs}:{}),
   ...(continuationSlack?{continuationSlack:{...continuationSlack}}:{}),elapsedMs:Math.max(0,now()-started),remainingMs:remaining(),
   recruitRemainingMs:known?remainingMs:null,currentActionBudgetMs:currentWork,actionReserveMs:1800,upgradeReserveMs,executableReserveMs,stages,
   policy:'executable-before-counterfactual',autoStopOnExhaustion:false};}
 };
}
module.exports={decisionBudget,preparationBudget,needsCapacitySearch,operatingDepth,recruitSearchWindow,resourcePlayBudget,allocateResourcePlays,ForecastBudgetExceeded,checkForecastBudget};
