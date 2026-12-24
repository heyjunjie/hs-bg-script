'use strict';
function updateStrategicIntent(previous,snapshot,candidates=[],evidence={}) {
 const reasons=[];
 if(evidence.manualOverride)reasons.push('manual-override');
 if(previous && (previous.gameId!==snapshot.gameId||previous.rulesVersion!==snapshot.rulesVersion))reasons.push('identity-changed');
 if(evidence.betterRoute)reasons.push('better-route');
 if(previous && (!Number.isInteger(snapshot.round)||snapshot.round>previous.expiresRound))reasons.push('expired');
 if(reasons.length)return {intent:null,reasons};
 const candidate=candidates.find(c=>c.routeId===evidence.routeId && c.completeRoute===true);
 if(candidate && evidence.evidenceId && evidence.evidenceId!==previous?.evidenceId && snapshot.gameId && snapshot.rulesVersion && Number.isInteger(snapshot.round)) {
  return {intent:{gameId:snapshot.gameId,rulesVersion:snapshot.rulesVersion,createdRound:snapshot.round,expiresRound:snapshot.round+1,routeId:candidate.routeId,evidenceId:evidence.evidenceId,missingAxes:[...(evidence.missingAxes||[])],payoff:evidence.payoff||null,reservations:structuredClone(evidence.reservations||[])},reasons:['new-visible-evidence']};
 }
 return {intent:previous?structuredClone(previous):null,reasons:[previous?'retained-without-renewal':'no-supported-route']};
}
function resolveReservations(intent,freezeIntent,resources={}) {
 const entries=new Map(),errors=[];
 for(const item of [...(intent?.reservations||[]),...(freezeIntent?.reservations||[])]){
  if(!item.obligationId||!Number.isFinite(item.gold)||item.gold<0){errors.push('invalid-reservation');continue;}
  const fact={obligationId:item.obligationId,gold:item.gold,handSlots:item.handSlots??0,boardSlots:item.boardSlots??0};
  if(![fact.handSlots,fact.boardSlots].every(n=>Number.isInteger(n)&&n>=0)){errors.push('invalid-capacity');continue;}
  if(entries.has(fact.obligationId)&&JSON.stringify(entries.get(fact.obligationId))!==JSON.stringify(fact)){errors.push('conflicting-obligation');continue;}
  entries.set(fact.obligationId,fact);
 }
 const rows=[...entries.values()];const total=k=>rows.reduce((n,e)=>n+e[k],0);
 for(const k of ['gold','handSlots','boardSlots'])if(!Number.isFinite(resources[k])||resources[k]<total(k))errors.push('insufficient-or-unknown-'+k);
 return {entries:rows,goldReserved:total('gold'),handSlotsReserved:total('handSlots'),boardSlotsReserved:total('boardSlots'),valid:!errors.length,errors};
}
module.exports={updateStrategicIntent,resolveReservations};

function reconcileStrategicPlan(previous,snapshot,plans=[],freezeIntent=null){
 const score=p=>typeof p.score==='number'?p.score:p.score?.total;
 const empty=reason=>({intent:null,reasons:[reason],reservations:resolveReservations(null,freezeIntent,{gold:snapshot.gold,handSlots:snapshot.handMax-snapshot.hand.length,boardSlots:snapshot.boardMax-snapshot.board.length}),preferredPlan:null});
 if(!snapshot.gameId||!snapshot.rulesVersion||!Number.isInteger(snapshot.round))return empty('identity-unknown');
 if(previous&&(previous.gameId!==snapshot.gameId||previous.rulesVersion!==snapshot.rulesVersion||snapshot.round>previous.expiresRound))return empty('identity-or-expiry');
 const known=[...snapshot.board,...snapshot.hand,...snapshot.shop];
 if(previous&&(!known.some(e=>e.id===previous.sourceEntityId)||!snapshot.board.some(e=>e.id===previous.targetEntityId)))return empty('resource-or-payoff-lost');
 const candidates=plans.filter(p=>p.resourceRouteIds?.length&&p.foundationProof?.closed&&Number.isFinite(score(p))&&score(p)>0);
 candidates.sort((a,b)=>score(b)-score(a));
 const chosen=candidates.find(p=>!previous||p.resourceRouteIds.includes(previous.routeId))||candidates[0];
 if(!chosen)return empty('route-no-longer-feasible');
 const better=plans.some(p=>Number.isFinite(score(p))&&score(p)>score(chosen)+1e-6);
 if(better)return empty('better-current-plan');
 const cast=chosen.steps.find(a=>a.kind==='play'&&a.target!=null);if(!cast)return empty('payoff-missing');
 const index=chosen.steps.findIndex(a=>a.kind==='buy'&&a.entityId===cast.entityId);
 const held=snapshot.hand.some(e=>e.id===cast.entityId);
 if(!held&&!snapshot.shop.some(e=>e.id===cast.entityId))return empty('source-unobserved');
 const cost=held?0:chosen.foundationProof.steps[index]?.cost;
 if(!Number.isFinite(cost))return empty('cost-unknown');
 const routeId=chosen.resourceRouteIds[0];
 const same=previous?.routeId===routeId&&previous.sourceEntityId===cast.entityId&&previous.targetEntityId===cast.target;
 const intent={gameId:snapshot.gameId,rulesVersion:snapshot.rulesVersion,routeId,sourceEntityId:cast.entityId,targetEntityId:cast.target,createdRound:same?previous.createdRound:snapshot.round,expiresRound:same?previous.expiresRound:snapshot.round+1,missingAxes:[],payoff:'observed-permanent-stat-cast',evidenceId:[snapshot.gameId,snapshot.rulesVersion,routeId,cast.entityId,cast.target].join(':'),reservations:held?[]:[{obligationId:'buy:'+cast.entityId,gold:cost,handSlots:1}]};
 const reservations=resolveReservations(intent,freezeIntent,{gold:snapshot.gold,handSlots:snapshot.handMax-snapshot.hand.length,boardSlots:snapshot.boardMax-snapshot.board.length});
 if(!reservations.valid)return {...empty('reservation-unavailable'),reservations};
 return {intent,reasons:[same?'revalidated-without-renewal':'new-observed-route'],reservations,preferredPlan:chosen};
}
module.exports.reconcileStrategicPlan=reconcileStrategicPlan;
