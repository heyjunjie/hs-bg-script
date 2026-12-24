'use strict';
const {endTurnOpportunities}=require('./end-turn-strategy');
const id=e=>e.id??e.entityId;
const signature=board=>JSON.stringify((board||[]).map(e=>[id(e),e.cardId,e.tags?.ATK??e.attack,e.tags?.HEALTH??e.health]));
function capacity(context,fallback=10){
 const value=Object.hasOwn(context,'handMax')?context.handMax
  :Object.hasOwn(context.capacityRules||{},'handMax')?context.capacityRules.handMax:fallback;
 return Number.isSafeInteger(value)&&value>0?value:null;
}
function compareHorizons({snapshot,lines=[],previous=null,cardFor=()=>null}){
 const health=snapshot.health,horizon=Number.isFinite(health)&&health>20?3:Number.isFinite(health)&&health>12?2:1;
 const rejected=[],ranked=[];
 const handMax=capacity(snapshot),baselineSize=snapshot.hand?.length;
 if(handMax==null||!Number.isSafeInteger(baselineSize)||baselineSize<0||baselineSize>handMax)
  return {ranked,rejected:lines.map(line=>({steps:line.steps,reason:'hand-capacity-unknown'})),selected:null,
   scope:'bounded-conditional-resource-planning',futureShopKnown:false};
 let baselineHeld=baselineSize,baselineConditional=0;
 for(let offset=0;offset<horizon;offset++){
  const outcome=endTurnOpportunities(snapshot.board,{...snapshot,cardFor,handMax,hand:Array(baselineHeld).fill(null)});
  baselineHeld=Math.min(handMax,baselineHeld+outcome.generatedCards);
  if(offset>0)baselineConditional+=outcome.generatedCards;
 }
 for(const line of lines){
  if(line.searchStatus!=='complete'||!line.board||!Number.isFinite(line.score)
   ||line.completion?.closed===false||line.completion?.obligations?.length
   ||!Number.isFinite(line.durationMs)||!Number.isFinite(snapshot.remainingMs)||line.durationMs+600>snapshot.remainingMs){
   rejected.push({steps:line.steps,reason:'incomplete-or-unfinishable'});continue;}
  const routeIds=[...new Set([...(line.engineRouteIds||[]),...(line.growthRouteIds||[]),...(line.resourceRouteIds||[])])];
  const branch=horizon===1?'stabilize':previous?.routeId&&routeIds.length&&!routeIds.includes(previous.routeId)?'pivot'
   :routeIds.length?'continue':'stabilize';
  const terminal={...snapshot,...line.semanticState},limit=capacity(terminal,handMax),turns=[];
  let held=line.resourceOutcome?.handSize,conditional=0;
  if(limit==null||!Number.isSafeInteger(held)||held<0||held>limit){rejected.push({steps:line.steps,reason:'hand-capacity-unknown'});continue;}
  for(let offset=0;offset<horizon;offset++){
   const outcome=endTurnOpportunities(line.board,{...terminal,cardFor,handMax:limit,hand:Array(held).fill(null)});
   const added=outcome.generatedCards;held=Math.min(limit,held+added);
   if(offset>0)conditional+=added;
   turns.push({round:snapshot.round+offset,shop:offset?'unknown':'current-observed',
    conditionalOn:offset?['survive-combat','retain-sources-and-adjacency','unchanged-effect-rules']:['retain-sources-until-end-turn'],
    resourceEvents:outcome.events,generatedCards:added,handSizeWithoutSpending:held,unknown:outcome.unknown});
  }
  const futureResourceDelta=conditional-baselineConditional;
  // The shared terminal forecast already carries modeled later end turns.
  // Horizon explains their timing; it cannot pay the same resources again.
  const sharedFuture=line.scoreBreakdown?.futureResourceValueOwner==='terminal-valuation';
  const futureOptionValue=sharedFuture?0:Math.max(-.45,Math.min(.45,futureResourceDelta*.075));
  const obligations=(line.completion?.obligations||[]).length;
  const budget={currentGoldAfter:line.resourceOutcome?.gold??null,
   // Unknown future targets receive no reserved coins; actual deployments
   // and freeze commitments retain the existing executor reservations.
   reservedGold:0,refreshGoldLimit:obligations?0:Math.max(0,line.resourceOutcome?.gold??0),
   nextTurnIncome:null,missingTargets:'conditional-not-a-purchase-command'};
  ranked.push({...line,horizon:{branch,turns,routeIds,budget,handMax:limit,
   contextBasis:line.semanticState?'terminal-semantic-state':'legacy-current-context',conditionalResourceCards:conditional,
   guaranteedFutureStatGain:0,baselineConditionalResourceCards:baselineConditional,futureResourceDelta,
   futureOptionValue,futureValueOwner:sharedFuture?'terminal-valuation':'legacy-bounded-resource-option',currentScore:line.score,
   score:line.score+futureOptionValue,missingAxes:routeIds.length?['reobserve-next-turn-resources']:[],
   exitWhen:['core-lost','manual-override','rules-changed','expired-without-progress','better-current-survival-line']}});
 }
 ranked.sort((a,b)=>b.horizon.score-a.horizon.score||a.durationMs-b.durationMs);
 return {ranked,rejected,selected:ranked[0]||null,scope:'bounded-conditional-resource-planning',futureShopKnown:false};
}
function reconcileHorizon(previous,snapshot,comparison,{manualOverride=false}={}){
 const clear=reason=>({intent:null,reason});
 if(manualOverride)return clear('manual-override');
 if(!snapshot.gameId||!snapshot.rulesVersion||!Number.isInteger(snapshot.round))return clear('identity-unknown');
 if(previous&&(previous.gameId!==snapshot.gameId||previous.rulesVersion!==snapshot.rulesVersion))return clear('identity-changed');
 if(previous&&snapshot.round>previous.expiresRound)return clear('expired-without-progress');
 const selected=comparison.selected,routeId=selected?.horizon.routeIds[0];
 if(!selected||!routeId)return clear('prefer-stabilize-or-no-route');
 if(previous?.coreEntityIds?.length&&previous.coreEntityIds.some(core=>!snapshot.board.some(e=>id(e)===core)))return clear('core-lost');
 const current=signature(snapshot.board),same=previous?.routeId===routeId;
 const prior=new Map((previous?.observedCore||[]).map(e=>[e[0],e]));
 const progress=same&&(previous.coreEntityIds||[]).some(core=>{
  const old=prior.get(core),now=snapshot.board.find(e=>id(e)===core);
  return old&&now&&old[1]===now.cardId&&Number.isFinite(old[2])&&Number.isFinite(old[3])
   &&((now.tags?.ATK??now.attack)>old[2]||(now.tags?.HEALTH??now.health)>old[3]);
 });
 const sources=selected.horizon.turns[0].resourceEvents.map(e=>e.sourceEntityId);
 const coreEntityIds=[...new Set([...sources,...(snapshot.coreByRoute?.[routeId]||[])].filter(core=>snapshot.board.some(e=>id(e)===core)))];
 return {intent:{gameId:snapshot.gameId,rulesVersion:snapshot.rulesVersion,routeId,coreEntityIds,
  createdRound:same?previous.createdRound:snapshot.round,expiresRound:same&&!progress?previous.expiresRound:snapshot.round+2,
  observedBoard:current,observedCore:snapshot.board.filter(e=>coreEntityIds.includes(id(e)))
   .map(e=>[id(e),e.cardId,e.tags?.ATK??e.attack,e.tags?.HEALTH??e.health]),
  branch:selected.horizon.branch,budget:selected.horizon.budget,
  nextTurnGoals:selected.horizon.turns.slice(1),exitWhen:selected.horizon.exitWhen},
  reason:progress?'observed-core-progress':same?'retained-without-renewal':'selected-supported-route'};
}
module.exports={compareHorizons,reconcileHorizon};
