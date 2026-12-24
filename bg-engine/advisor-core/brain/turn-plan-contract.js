'use strict';

const UNKNOWN_RECRUIT_ACTION_LIMIT_MS=6000;
const entityId=e=>e?.id??e?.entityId;
function ownedMinion(snapshot,rows,action,zone){
 const row=(rows||[]).find(e=>entityId(e)===action.entityId&&e.cardId===action.cardId),
  entity=row&&(snapshot.entities?.get?.(entityId(row))??row),tags=entity?.tags||{};
 return !!row&&entity.cardId===row.cardId&&Number.isSafeInteger(entityId(entity))&&entityId(entity)>0
  &&entity.generated!==true&&entity.projectionOnly!==true&&row.generated!==true&&row.projectionOnly!==true
  &&Number.isSafeInteger(snapshot.playerId)&&snapshot.playerId>0&&tags.CONTROLLER===snapshot.playerId
  &&tags.CARDTYPE==='MINION'&&tags.ZONE===zone;
}
function hasOwnedRefillCandidate(snapshot,candidates,cards=snapshot.cards??snapshot.brain?.cards){
 return (candidates||[]).some(candidate=>{
  const action=candidate.action;
  return action?.kind==='play'&&!action.sacrificesFriendly&&!action.magneticOnly&&candidate.cost===0
   &&candidate.addBoard?.id===action.entityId&&candidate.addBoard.cardId===action.cardId
   &&(!candidate.terminal&&!candidate.modelBoundary
    ||require('./battlecry-resource').spellDeploymentCandidate(candidate,snapshot)
    ||require('./quilboar-cycle').resourceDeploymentCandidate(candidate,snapshot,cards))
   &&(!candidate.saleFollowUp||candidate.saleFollowUp.optional===true)
   &&Number.isFinite(candidate.durationMs)&&candidate.durationMs>=0&&candidate.durationMs<=UNKNOWN_RECRUIT_ACTION_LIMIT_MS
   &&ownedMinion(snapshot,snapshot.hand,action,'HAND');
 });
}
function isKnownOwnedShortRefill(plan,snapshot={}){
 const steps=plan?.steps,proof=plan?.foundationProof,duration=plan?.estimatedDurationMs??plan?.durationMs,
  score=typeof plan?.score==='number'?plan.score:plan?.score?.total,
  admissible=proof?.steps?.some(row=>row.known==='bounded')&&require('./engine-transition').completeAdmissiblePrefix(plan);
 if(plan?.diagnosticOnly===true||plan?.executable===false||steps?.length!==2
  ||steps[0].kind!=='sell'||steps[1].kind!=='play'||steps[1].sacrificesFriendly||steps[1].magneticOnly
  ||snapshot.commitmentAvailable!==true||!Number.isFinite(score)||score<=0
  ||!Number.isFinite(duration)||duration<0||duration>UNKNOWN_RECRUIT_ACTION_LIMIT_MS
  ||Number.isFinite(snapshot.remainingMs)&&snapshot.recruitTimeAssumed!==true&&duration+600>snapshot.remainingMs
  ||!plan.completion?.closed||plan.completion.obligations?.length||proof?.closed!==true||proof.steps?.length!==2
  ||proof.steps.some((row,index)=>row.cost!==0||row.known!==true&&!(row.known==='bounded'&&admissible)
    &&!(index===1&&([false,'bounded'].includes(row.known)&&require('./battlecry-resource').hasClosedDeploymentProof(steps[index],snapshot,row,plan)
      ||[false,'bounded'].includes(row.known)&&require('./quilboar-cycle').hasClosedDeploymentProof(steps[index],snapshot,row,plan))))
  ||!ownedMinion(snapshot,snapshot.board,steps[0],'PLAY')||!ownedMinion(snapshot,snapshot.hand,steps[1],'HAND')
  ||!snapshot.legal?.some(action=>require('../actions').matchesLegalAction(steps[0],action)))return false;
 const board=snapshot.board.length,hand=snapshot.hand.length;
 return board>0&&hand>0&&proof.initial?.boardSize===board&&proof.initial.handSize===hand
  &&proof.steps[0].boardSize===board-1&&proof.steps[1].boardSize===board
  &&proof.steps[0].handSize===hand&&proof.steps[1].handSize===hand-1
  &&plan.resourceOutcome?.boardSize===board&&plan.resourceOutcome.handSize===hand-1;
}
function validatePlan({plan,snapshot,legal=[],remainingMs,riskPolicy=null}){
 const reasons=[];
 const first=plan?.firstAction;
 if(!first)return {ok:false,reasons:['no-first-action']};
 const duration=plan.estimatedDurationMs??plan.durationMs;
 if(plan.diagnosticOnly===true)reasons.push('diagnostic-only-plan');
 if(plan.stateRevision!==snapshot?.stateRevision)reasons.push('stale-revision');
 if(!legal.some(a=>require('../actions').matchesLegalAction(first,a)))reasons.push('first-action-not-legal');
 if(plan.foundationProof){const {validateClosedPrefix}=require('./candidate-portfolio');const check=validateClosedPrefix(plan,{...snapshot,remainingMs,legal,commitmentAvailable:snapshot?.commitmentAvailable===true});reasons.push(...check.reasons);}
 const destructive=first.kind==='sell'||first.sacrificesFriendly===true;
 if(destructive){
  const scoutPrefix=require('./scout-sale-effect').coversSale(plan,{...snapshot,remainingMs},legal,snapshot?.cards);
  if(!scoutPrefix&&(!plan.completion?.closed||plan.completion.obligations?.length))reasons.push('unfinished-destructive-plan');
  if(!Number.isFinite(plan.score)||plan.score<=0)reasons.push('no-positive-final-gain');
  if(!Number.isFinite(duration)||duration<0)reasons.push('unknown-plan-duration');
  if(!Number.isFinite(remainingMs)||snapshot?.recruitTimeAssumed===true){
    if(!isKnownOwnedShortRefill(plan,{...snapshot,legal,remainingMs}))reasons.push('unknown-timer');
    if(duration>10000)reasons.push('unknown-timer-long-destructive-plan');
  }
  else if(Number.isFinite(duration)&&duration+600>remainingMs)reasons.push('insufficient-confirmed-time');
  if((plan.steps||[]).length<2&&!plan.completion?.standaloneEffect&&!scoutPrefix)reasons.push('no-follow-through');
 }
 if(riskPolicy){const risk=require('./risk-policy').apply(reasons,riskPolicy),adjustedScore=Number.isFinite(plan.score)?plan.score-risk.penalty:null;
  if(destructive&&risk.penalty>0&&!(adjustedScore>0))risk.hard.push('no-positive-risk-adjusted-gain');
  return {ok:risk.hard.length===0,reasons:risk.hard,penalties:risk.soft,penalty:risk.penalty,adjustedScore};}
 return {ok:reasons.length===0,reasons,penalties:[],penalty:0,adjustedScore:Number.isFinite(plan.score)?plan.score:null};
}
module.exports={validatePlan,isKnownOwnedShortRefill,hasOwnedRefillCandidate,UNKNOWN_RECRUIT_ACTION_LIMIT_MS};
