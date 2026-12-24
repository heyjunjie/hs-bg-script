'use strict';

const {matchesLegalAction}=require('../actions');
const {applyCandidateTransition}=require('./effect-transition');
const {performance}=require('node:perf_hooks');
const currentGoldenDeployment=c=>c.addBoard&&c.action?.tripleExpected?.stage==='golden-play';
function routeFromLine(line,{ctx,evaluate=null,baseline=0,finishReserve=1200}){
 if(!(line.score>0)||line.completion?.closed!==true||line.completion.obligations?.length
  ||line.searchStatus!=='complete'||line.foundationProof?.closed!==true
  ||!line.foundationProof.steps.every(s=>s.known===true)
  ||line.durationMs+finishReserve>ctx.recruitRemainingMs)return null;
 const node=line.semanticState;
 if(!node||node.board.length<ctx.board.length
  ||Object.entries(node.flags||{}).some(([key,value])=>value&&/ObservationRequired$/.test(key)))return null;
 const gain=evaluate?evaluate(node.board,{...ctx,...node})-baseline:line.scoreBreakdown.boardDelta;
 if(!Number.isFinite(gain)||gain<=.00001)return null;
 return {steps:line.steps,durationMs:line.durationMs,reserveMs:line.durationMs+finishReserve,
  modeledBoardGain:gain,goldAfter:node.gold,score:line.score,
  completion:line.completion,foundationProof:line.foundationProof,resourceOutcome:line.resourceOutcome};
}
function closedPayoffs({ctx,candidates,legal,cards,evaluate,baseline,now,forecastBudget}){
 if(!Number.isFinite(ctx.gold)||ctx.gold<0)return [];
 const eligible=candidates.filter(c=>['play','buy','sell','activate','heroPower'].includes(c.action?.kind)
  &&(!c.terminal||c.candidateForState)&&!c.modelBoundary&&Number.isFinite(c.cost)&&c.cost>=0
  &&Number.isFinite(c.durationMs)&&c.durationMs>0);
 if(!eligible.some(c=>legal.some(a=>matchesLegalAction(c.action,a))))return [];
 const closeHeldRefill=ctx.board.length<(ctx.boardMax||7)&&eligible.some(c=>c.action.kind==='play'
  &&c.cost===0&&c.currentPrimaryOrderHint?.area==='board'&&c.action.target==null
  &&legal.some(a=>matchesLegalAction(c.action,a)));
 const root={...ctx,boardMax:ctx.boardMax??7,handMax:ctx.handMax??10,
  board:structuredClone(ctx.board),hand:structuredClone(ctx.hand),
  shop:structuredClone(ctx.shop),flags:structuredClone(ctx.flags||{}),steps:[]};
 const plan=require('./turn-planner').planTurn({snapshot:root,legal,
  candidates:eligible.map(c=>({...c,durationMs:c.durationMs+600,
    ...(c.durationForAction?{durationForAction:action=>c.durationForAction(action)+600}:{}),
    ...(Number.isFinite(c.minimumDurationMs)?{minimumDurationMs:c.minimumDurationMs+600}:{})})),
  evaluate:s=>evaluate(s.board,{...ctx,...s}),baselineValue:baseline,remainingMs:ctx.recruitRemainingMs,
  engineLifecycle:true,foundationUpgrade:{stateSemantics:'on',planContinuity:'on',candidatePortfolio:'on'},
  maxDepth:4,width:6,maxLines:6,maxExpansions:96,budgetMs:closeHeldRefill?55:24,closeHeldRefill,now,cards,
  ...(forecastBudget?{deadline:forecastBudget.deadline}:{})});
 const routes=[];
 for(const line of plan.lines||[]){
  // The production planner already applied every primitive and priced this
  // exact terminal. Its board delta is the same combat-only evaluator passed
  // here; candidate utility cannot impersonate a fighting-strength increase.
  const route=routeFromLine(line,{ctx});if(route)routes.push(route);
 }
 return routes.slice(0,3);
}
function resourceBudget(ctx,casts,routes,durationFor,comparisonActions=[]){
 const rollMs=durationFor('refresh'),buyMs=durationFor('buy'),playMs=durationFor('play');
 if(![rollMs,buyMs,playMs].every(n=>Number.isFinite(n)&&n>0))return null;
 const reserveMs=Math.max(casts.length?casts.reduce((n,c)=>n+c.durationMs+600,0)+1200:0,...routes.map(r=>r.reserveMs)),
  explorationMs=rollMs+buyMs+playMs+1200;
 return {active:ctx.recruitRemainingMs<=reserveMs+explorationMs,
  reason:ctx.recruitRemainingMs<=reserveMs+explorationMs?'reserve-visible-combat-payoffs':'time-for-both-search-and-cashout',
  remainingMs:ctx.recruitRemainingMs,reserveMs,explorationMs,casts,routes,
  firstActions:[...casts.map(c=>c.action),...routes.map(r=>r.steps[0]),...comparisonActions],
  comparisonActions,
  basis:'current-legal-known-positive-closed-payoffs; per-step-observation-budget; re-evaluate-after-every-receipt'};
}
function extendCompletedPayoff(current,{ctx,plan,legal,evaluate,baseline,durationFor}){
 if(ctx.recruitTimeAssumed===true||!Number.isFinite(ctx.recruitRemainingMs)||plan?.diagnosticOnly||plan?.executable===false)return current;
 const line=require('./operating-cycle').selectedPlanLine(plan);
 if(!line||!legal.some(a=>matchesLegalAction(line.steps[0],a)))return current;
 const initial=Number.isFinite(baseline)?baseline:evaluate(ctx.board,ctx),
  route=routeFromLine(line,{ctx,evaluate,baseline:initial,finishReserve:600});
 if(!route)return current;
 // Reuse the completed terminal, not its transitions. Its input/settle and
 // any positioning steps are already priced; retain the planner's600ms tail.
 const budget=resourceBudget(ctx,current.casts||[],[...(current.routes||[]),{...route,source:'completed-plan-reuse'}],durationFor,current.comparisonActions);
 return budget?{...current,...budget}:current;
}
// Reserve time for visible, deterministic combat improvements before buying
// another unknown shop. This never supplies an action, a target or a receipt.
function cashoutBudget({ctx,candidates=[],legal=[],cards,evaluate,baseline:currentBaseline,durationFor,now=()=>performance.now(),firstActionAllowed=()=>true,forecastBudget=null,endTurnCycle=null}){
 legal=legal.filter(firstActionAllowed);
 const empty={active:false,reason:'no-known-positive-hand-cast',casts:[],reserveMs:0,
  remainingMs:Number.isFinite(ctx.recruitRemainingMs)?ctx.recruitRemainingMs:null};
 if(ctx.recruitTimeAssumed===true||!Number.isFinite(ctx.recruitRemainingMs)||ctx.recruitRemainingMs<0
  ||typeof evaluate!=='function'||typeof durationFor!=='function')return {...empty,reason:'timer-or-evaluator-unavailable'};
 // The existing debt/urgent-refill planner owns a confirmed open slot. A
 // small stand-alone cast cannot preempt that obligation's remaining input.
 if(Number.isInteger(ctx.requiredBoardSize)&&ctx.board.length<ctx.requiredBoardSize)
  return {...empty,reason:'confirmed-refill-obligation-first'};
 const baseline=currentBaseline===undefined?evaluate(ctx.board,ctx):currentBaseline;
 if(!Number.isFinite(baseline))return {...empty,reason:'board-value-unavailable'};
 // This quick comparison prices board changes before the end-turn engine.
 // Let the full evaluator compare spending a card that the engine already
 // consumes. Do not retain such a move on the strength of board-only gain.
 const reserved=new Set(endTurnCycle?.status==='modeled'?endTurnCycle.discardedHandIds:undefined);
 const competes=c=>reserved.has(c.handEntity??c.action?.entityId);
 const fillsVacancy=c=>ctx.board.length<(ctx.boardMax||7)&&c.action.kind==='play'&&c.addBoard
  &&!c.action.magneticOnly&&!c.action.sacrificesFriendly&&c.removeBoard==null&&c.cost===0
  &&c.durationMs+600<=ctx.recruitRemainingMs&&ctx.hand.some(e=>e.id===c.handEntity
   &&e.cardId===c.action.cardId&&e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='HAND');
 // An open slot can be closed by one of several held bodies. Keep them in
 // the same timed comparison without adding every alternative to the reserve.
 const comparisonActions=candidates.filter(c=>(competes(c)||fillsVacancy(c))
  &&legal.some(a=>matchesLegalAction(c.action,a))).map(c=>c.action);
 candidates=candidates.filter(c=>!competes(c));
 const castsById=new Map(),sources=new Map();
 for(const candidate of candidates){
  const a=candidate.action,e=ctx.hand.find(e=>e.id===a?.entityId),
   heldSpell=a?.kind==='play'&&e&&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags?.CARDTYPE),
   currentAbility=['activate','heroPower'].includes(a?.kind),goldenDeployment=currentGoldenDeployment(candidate);
  if(!heldSpell&&!currentAbility&&!goldenDeployment
   ||!Number.isFinite(candidate.cost)||candidate.cost<0
   ||(candidate.terminal||candidate.modelBoundary)&&!candidate.candidateForState&&!candidate.knownClosingBoardGain&&!goldenDeployment
   ||!legal.some(l=>matchesLegalAction(a,l)))continue;
  const duration=candidate.durationMs;
  if(!Number.isFinite(duration)||duration<=0||duration+600>ctx.recruitRemainingMs)continue;
  const key=a.kind+':'+a.entityId;
  if(!sources.has(key))sources.set(key,[]);
  sources.get(key).push(candidate);
 }
 // Deferred comparisons can affect the closing reserve only while the
 // visible inputs and one exploration already compete for the same time.
 const possibleCasts=[...sources.values()].map(rows=>rows.reduce((longest,c)=>c.durationMs>longest.durationMs?c:longest));
 const possibleActive=resourceBudget(ctx,possibleCasts,[],durationFor)?.active===true;
 if(!possibleActive){
  for(const [key,rows]of sources)sources.set(key,rows.filter(c=>!c.modelBoundary));
 }
 const probeNow=stage=>forecastBudget?forecastBudget.now(stage):now();
 const probeCapMs=possibleActive?180:80;
 const cashoutProbeBudget={now:probeNow,deadline:Math.min(forecastBudget?.deadline??Infinity,probeNow('cashout.begin')+probeCapMs)};
 const dedupGroups=new Map(),probedSources=new Map();
 for(const [key,rows]of sources){
  if(!rows.length){continue;}
  const firstAction=rows[0]?.action,entity=firstAction?.kind==='play'?ctx.hand.find(e=>e.id===firstAction.entityId):null;
  const dedupable=!!entity&&['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags?.CARDTYPE)
   &&!entity.generated&&!entity.projectionOnly&&!(entity.enchantments?.length);
  if(!dedupable){probedSources.set(key,rows);continue;}
  const groupKey=[
   entity.cardId,
   entity.tags?.COST??'',
   entity.tags?.TAG_SCRIPT_DATA_NUM_1??'',
   entity.tags?.TAG_SCRIPT_DATA_NUM_2??'',
   entity.tags?.TAG_SCRIPT_DATA_NUM_3??'',
   entity.tags?.TAG_SCRIPT_DATA_NUM_4??'',
   rows.map(c=>`${c.action?.target??''}:${c.cost}:${c.durationMs}:${c.modelBoundary??''}`).join('|'),
  ].join('::');
  const existing=dedupGroups.get(groupKey);
  if(!existing){probedSources.set(key,rows);dedupGroups.set(groupKey,{repKey:key,clones:[]});}
  else existing.clones.push({key,rows});
 }
 // A full hand can already occupy all70 probes with ten seven-target spells.
 // Interleave observed sources so abilities cannot disappear merely because
 // their candidate rows come last. Keep the same total probe ceiling.
 const frontier=[];
 for(let target=0;frontier.length<70&&[...probedSources.values()].some(rows=>rows[target]);target++){
  for(const rows of probedSources.values())if(rows[target]){frontier.push(rows[target]);if(frontier.length===70)break;}
 }
 for(const candidate of frontier){
  if(cashoutProbeBudget.now('cashout.probe')>=cashoutProbeBudget.deadline)break;
  const a=candidate.action,duration=candidate.durationMs;
  // Ten held resources can each have seven legal targets. Compare bounded
  // targets per source instead of binding the first array target or counting
  // the same gem twice. Current abilities and affordable paid spells share
  // this one-input comparison; the deeper route probe's extra per-step and
  // closing allowances must not hide a larger already executable payoff.
  const probeNode={...ctx,
   board:structuredClone(ctx.board),hand:structuredClone(ctx.hand),shop:structuredClone(ctx.shop),
   flags:structuredClone(ctx.flags||{}),steps:[]};
  const projected=applyCandidateTransition(probeNode,candidate,{cards,forecastBudget:cashoutProbeBudget});
  // A bound current-board payout can still need its receipt before another input.
  const goldenOnBoard=currentGoldenDeployment(candidate)&&projected.nextState?.board.some(e=>e.id===a.entityId&&e.cardId===a.cardId),
    modeledGoldenBoundary=goldenOnBoard&&projected.reasons?.every(reason=>reason===candidate.modelBoundary
      ||reason==='DEMON_GROWTH_AND_REWIND_REQUIRE_CLIENT_RECEIPT'
      ||reason==='DEMON_GROWTH_REQUIRES_CLIENT_RECEIPT');
  if(projected.status!=='known'&&!(projected.status==='observation_boundary'&&(modeledGoldenBoundary
    ||candidate.knownClosingBoardGain&&projected.reasons?.includes(candidate.modelBoundary))))continue;
  const set=projected.admissibleOutcomes;
  if(set&&(set.scope!=='admissible-not-probabilistic'||!set.completeTransitions
   ||set.outcomes.length!==set.expectedCount||!set.expectedCount))continue;
  const outcomes=set?set.outcomes:[projected.nextState];
  if(outcomes.some(after=>after.board.length<ctx.board.length))continue;
  const gain=Math.min(...outcomes.map(after=>evaluate(after.board,{...ctx,...after})-baseline));
  if(!Number.isFinite(gain)||gain<=.00001)continue;
  const key=a.kind+':'+a.entityId,previous=castsById.get(key);
  if(!previous||gain/duration>previous.modeledBoardGain/previous.durationMs){
   const boundAction=(candidate.actionForState?candidate.actionForState(probeNode,{forecastBudget:cashoutProbeBudget}):null)??a;
   castsById.set(key,{entityId:a.entityId,cardId:a.cardId,durationMs:duration,modeledBoardGain:gain,
    modeledGainPerSecond:gain*1000/duration,action:boundAction});
  }
 }
 for(const {repKey,clones}of dedupGroups.values()){
  const rep=castsById.get(repKey);
  if(!rep||!clones.length)continue;
  for(const {key,rows}of clones){
   const matching=rows.find(c=>(c.action?.target??null)===(rep.action?.target??null))??rows[0];
   if(!matching)continue;
   let cloneAction=matching.action;
   if(matching.actionForState&&cashoutProbeBudget.now('cashout.clone')<cashoutProbeBudget.deadline){
    const probeNode={...ctx,board:structuredClone(ctx.board),hand:structuredClone(ctx.hand),shop:structuredClone(ctx.shop),
     flags:structuredClone(ctx.flags||{}),steps:[]};
    cloneAction=matching.actionForState(probeNode,{forecastBudget:cashoutProbeBudget})??matching.action;
   }
   castsById.set(key,{entityId:matching.action.entityId,cardId:rep.cardId,durationMs:rep.durationMs,
    modeledBoardGain:rep.modeledBoardGain,modeledGainPerSecond:rep.modeledGainPerSecond,action:cloneAction});
  }
 }
 const casts=[...castsById.values()].sort((a,b)=>b.modeledGainPerSecond-a.modeledGainPerSecond);
 const routes=candidates.some(c=>c.action?.kind!=='play'||!ctx.hand.some(e=>e.id===c.action?.entityId))
  ?closedPayoffs({ctx,candidates,legal,cards,evaluate,baseline,now,forecastBudget:cashoutProbeBudget}):[];
 if(!casts.length&&!routes.length)return empty;
 // Per cast: input/settle estimate plus one re-observation allowance. Retain
 // one positioning allowance. A refresh also needs time to buy AND play.
 return resourceBudget(ctx,casts,routes,durationFor,comparisonActions)??{...empty,reason:'action-duration-unavailable'};
}
function retainedPayoff(cashout,snapshot,legal){
 if(!cashout.active)return null;
 const {validatePlan}=require('./turn-plan-contract');
 for(const route of [...(cashout.routes||[])].sort((a,b)=>b.modeledBoardGain-a.modeledBoardGain||a.durationMs-b.durationMs)){
  const line={...route,firstAction:route.steps[0],stateRevision:snapshot.stateRevision,
    estimatedDurationMs:route.durationMs,scoreBasis:'observed-combat-payoff'};
  if(validatePlan({plan:line,snapshot,legal,remainingMs:snapshot.remainingMs}).ok)return line;
 }
 return null;
}
module.exports={cashoutBudget,extendCompletedPayoff,retainedPayoff};
