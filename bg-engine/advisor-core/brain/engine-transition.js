'use strict';

// Historical engine labels are not permanent slot ownership. A transition
// still needs a closed, positive modeled line and an actual replacement play.
function engineTransitionAllowed({rank,score,completion,steps=[],targetId,heldIds=[]}){
 return rank===0&&Number.isFinite(score)&&score>=1
  &&completion?.closed===true&&Array.isArray(completion.obligations)&&completion.obligations.length===0
  &&steps[0]?.kind==='sell'&&steps[0].entityId===targetId
  &&steps.slice(1).some(step=>step.kind==='play'&&heldIds.includes(step.entityId));
}
// A named engine/pair is not permanent slot ownership. The production search
// must supply its exact, known, full-board replacement with an immediate
// combat gain; unknown rewards and incomplete follow-ups cannot waive a guard.
const { completeAdmissiblePrefix } = require('../data/admissible-prefix');
function combatGainBeforeNextFight(breakdown){
 const tempo=breakdown?.tempo;if(!Number.isFinite(tempo))return false;
 if(tempo>0)return true;
 const delta=breakdown.nextEndTurn,proof=breakdown.nextCombatEndTurn;
 const modeled=side=>Number.isFinite(side?.value)&&side.value>=0
  &&Array.isArray(side.cycleUnpriced)&&side.cycleUnpriced.length===0
  &&Array.isArray(side.trinketUnknown)&&side.trinketUnknown.length===0
  &&Array.isArray(side.unresolved)&&side.unresolved.length===0
  &&(side.cycleStatus==null||side.cycleStatus==='modeled')
  &&(side.trinketStatus==null||side.trinketStatus==='modeled')
  &&(side.value===0||side.cycleStatus==='modeled'||side.trinketStatus==='modeled');
 return Number.isFinite(delta)&&modeled(proof?.before)&&modeled(proof?.after)
  &&Math.abs(proof.after.value-proof.before.value-delta)<1e-8&&tempo+delta>0;
}
function closedReplacementAllowed(plan,{targetId,boardSize,handSize,gold,remainingMs,heldIds=[],shopMinions=[],reservationOnly=false,snapshot=null}={}){
 // A read-only reservation may omit the deadline. Input callers without a
 // clock must qualify through the same owned short-refill contract.
 const steps=plan?.steps,proof=plan?.foundationProof;
 const first=reservationOnly?plan?.firstAction??plan?.proposedFirstAction:plan?.firstAction;
 const bounded=completeAdmissiblePrefix(plan)&&Number.isFinite(plan.admissibleForecast.minimumTempoDelta)
  &&plan.admissibleForecast.minimumTempoDelta>0;
 const fixedSpellDeployment=!!snapshot&&[false,'bounded'].includes(proof?.steps?.at(-1)?.known)
  &&require('./battlecry-resource').hasClosedDeploymentProof(steps?.at(-1),snapshot,proof.steps.at(-1),plan);
 const quilboarDeployment=!!snapshot&&[false,'bounded'].includes(proof?.steps?.at(-1)?.known)
  &&require('./quilboar-cycle').hasClosedDeploymentProof(steps?.at(-1),snapshot,proof.steps.at(-1),plan);
 const purchaseDeployment=!!snapshot&&require('./purchase-trinket-resources').hasClosedDeploymentProof(
  steps?.at(-1),snapshot,proof?.steps?.at(-1),plan);
 const floorDeployment=!!snapshot&&!!plan?.undeadPurchaseFloor
  &&require('./undead-player-bonus').hasClosedPurchaseFloor(plan,snapshot);
 const postReplacementHandBuy=Array.isArray(steps)&&steps.length>=3
  &&steps.at(-1)?.kind==='buy'
  &&proof?.steps?.length===steps.length
  &&proof.steps.at(-2)?.known===true
  &&proof.steps.at(-2)?.boardSize>=boardSize
  &&proof.steps.at(-1)?.known===false
  &&proof.steps.at(-1)?.boardSize===proof.steps.at(-2)?.boardSize
  &&proof.steps.at(-1)?.handSize===proof.steps.at(-2)?.handSize+1
  &&(proof.handMax==null||proof.steps.at(-1)?.handSize<=proof.handMax);
 if(!Array.isArray(steps)||steps.length<2||steps[0].kind!=='sell'||steps[0].entityId!==targetId
  ||first?.entityId!==targetId||first?.kind!=='sell'
  ||!Number.isFinite(plan.score)||plan.score<=0||plan.completion?.closed!==true||plan.completion.obligations?.length
  ||proof?.closed!==true||proof.initial?.boardSize!==boardSize||proof.initial?.handSize!==handSize||proof.initial?.gold!==gold
  ||proof.steps?.length!==steps.length||!proof.steps.every((s,index)=>(s.known===true||bounded&&s.known==='bounded'
    ||index===steps.length-1&&(fixedSpellDeployment||quilboarDeployment||purchaseDeployment||floorDeployment||postReplacementHandBuy)
    ||(purchaseDeployment||floorDeployment)&&index===steps.length-2&&s.known==='bounded')&&Number.isFinite(s.gold)&&s.gold>=0)
  ||!Number.isFinite(plan.estimatedDurationMs)
  ||(!reservationOnly&&(Number.isFinite(remainingMs)?plan.estimatedDurationMs+600>remainingMs
    :!snapshot||!require('./turn-plan-contract').isKnownOwnedShortRefill(plan,{...snapshot,remainingMs}))))return false;
 const line=plan.lines?.find(line=>require('util').isDeepStrictEqual(line.steps,steps));
 // A replacement can already be held or be bought from THIS visible shop.
 // The common T/proof above owns payment and capacity; an unknown arrival or
 // an unpurchased shop body cannot waive the historical engine/pair guard.
 const deployed=unit=>steps.some((action,index)=>action.kind==='play'&&action.entityId===unit.id
  &&(heldIds.includes(unit.id)||shopMinions.some(e=>(e.id??e.entityId)===unit.id
   &&steps.slice(0,index).some(buy=>buy.kind==='buy'&&buy.entityId===unit.id&&buy.cardId===e.cardId
    &&(e.cardId===unit.cardId&&action.cardId===e.cardId
     ||buy.gildedPurchaseExpected?.goldenCardId===unit.cardId&&action.cardId===unit.cardId)))));
 return !!line&&(combatGainBeforeNextFight(line.scoreBreakdown)
    ||(fixedSpellDeployment||quilboarDeployment)&&Number.isFinite(line.scoreBreakdown?.tempo)&&line.scoreBreakdown.tempo>=-1e-8
      &&(quilboarDeployment||Number.isFinite(line.scoreBreakdown.knownSpellPayout)&&line.scoreBreakdown.knownSpellPayout>0)
    ||purchaseDeployment&&Number.isFinite(line.scoreBreakdown?.tempo)&&line.scoreBreakdown.tempo>=-1e-8
      &&proof.steps.at(-1).ownedPurchaseDeployment.primaryStatsGain>0)
  &&Array.isArray(line.board)&&line.board.length>=boardSize&&!line.board.some(e=>e.id===targetId)
  &&line.board.some(deployed)
  &&plan.resourceOutcome?.boardSize===line.board.length&&proof.steps.at(-1).boardSize===line.board.length;
}
module.exports={engineTransitionAllowed,closedReplacementAllowed,completeAdmissiblePrefix};
