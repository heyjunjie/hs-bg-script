'use strict';
const _reqEndTurnCycle = () => require('./end-turn-cycle');

// Feed the existing combat engine the state AFTER the known current end turn.
// This reuses the recruit callbacks; it neither ticks a later round nor writes
// their projected gains back into the observed state.
function projectCombatEnding(board, projection, context, cards, {allowBranches=false,maxBranches,maxSamples,forecastBudget}={}) {
 const node={...context,...projection?.endTurnState,board,
  hand:projection?.hand??context.hand??[]};
 for(const key of ['trinkets','heroPowers','questEntities','questRewardEntities','globalInfo','deity','combatSecrets','combatSecretsUnknown','demonBaitInventory','tier','rawHealth','armor'])
  if(Object.hasOwn(projection||{},key))node[key]=projection[key];
 if(Number.isFinite(node.rawHealth)&&Number.isFinite(node.armor))node.health=node.rawHealth+node.armor;
 const {active}=require('../data/observed-values');
 const callback=e=>{const c=cards.getCard(e.cardId,false);
  return !c||_reqEndTurnCycle().supportsEndTurnSource(e)||c.mechanics?.some(k=>k==='END_OF_TURN'||k==='END_OF_TURN_TRIGGER')||e.tags?.END_OF_TURN_TRIGGER
   ||/回合结束/.test(String(e.tags?.CARDTEXT??c.text??''));};
 const others=[...(node.trinkets||[]),...(node.heroPowers||[]),...(node.questEntities||[]),...(node.questRewardEntities||[])];
 const trinket=require('./end-turn-trinket').forecastEndTurnTrinket(node,{cards,forecastBudget});
 const boundary=reason=>({status:'observation-boundary',reason});
 const finish=(state,events)=>{
  const side=projection?{...projection}:require('./planning-state').projectCombatState({...node,steps:[]},node);
  for(const key of ['hand','heroPowers','trinkets','questEntities','questRewardEntities','globalInfo','globalInfoKnownFields','undeadPlayerBonus','deity','combatSecrets','combatSecretsUnknown','demonBaitInventory','tier','rawHealth','armor'])
   if(Object.hasOwn(side,key)&&Object.hasOwn(state,key))side[key]=state[key];
  for(const key of ['shop','gold','scheduledGold','goldCap','bloodGemStats','flags','shopRaceBuffs','freeRefreshCount',
    'availableRaces','ballerSaleCounter','turnBattlecryPrizes'])if(Object.hasOwn(state,key)&&state[key]!==undefined)
   side.endTurnState={...side.endTurnState,[key]:state[key]};
  return {status:'modeled',board:state.board,projection:side,
   evidence:{status:'modeled',scope:'one-current-end-turn',actualGainConfirmed:false,
    currentEndTurnIncluded:true,futureDoublingProjected:false,eventCount:events.length}};
 };
 const unboundCombatEffect = reason => reason.startsWith('sdk-inherited-magnetic-end-turn-unmodeled:')
  || reason.startsWith('recruit-jungle-king-summon-growth-unobserved:');
 let ending=node,events=[];
 if(trinket.status!=='not-applicable'){
  // The existing Gauntlet forecast deliberately omits interacting callbacks.
  // Do not promote that partial forecast to a complete combat side.
  if(trinket.status!=='modeled')return boundary(trinket.unknown.join(';'));
  ending={...node,board:trinket.projectedBoard,hand:trinket.projectedHand??node.hand,
   flags:trinket.projectedFlags??node.flags,
   questEntities:trinket.projectedQuestEntities??node.questEntities,
   questRewardEntities:trinket.projectedQuestRewardEntities??node.questRewardEntities,
   globalInfo:trinket.projectedGlobalInfo??node.globalInfo,
   globalInfoKnownFields:trinket.projectedGlobalInfoKnownFields??node.globalInfoKnownFields,
   goldCap:trinket.projectedGoldCap??node.goldCap,
   undeadPlayerBonus:trinket.projectedUndeadPlayerBonus??node.undeadPlayerBonus};events=trinket.callbackEvents||trinket.events;
 }else{
  if(others.some(e=>active(e)&&e.cardId!=='BG32_MagicItem_367'&&callback(e)&&!_reqEndTurnCycle().supportsEndTurnSource(e)))return boundary('side-end-turn-callback-unmodeled');
  if([...board,...others].some(e=>active(e)&&callback(e)&&e.cardId!=='BG32_MagicItem_367')){
   const cycle=_reqEndTurnCycle().forecastEndTurnCycle(node,{cards,projectedOrder:true,forecastBudget});
   const needsBranches=cycle.status==='branch-required'||cycle.unknown?.some(reason=>
    ['sdk-end-turn-admissible-branch-unexpanded','sdk-end-turn-random-branch-unexpanded'].includes(reason));
   if(allowBranches&&needsBranches){
    const outcomes=_reqEndTurnCycle().forecastEndTurnDistribution(node,{cards,projectedOrder:true,maxBranches,maxSamples,forecastBudget});
    if(!['admissible','enumerated','sampled'].includes(outcomes.status))return boundary((outcomes.unknown||['end-turn-outcomes-unclosed']).join(';'));
    const unbound=outcomes.outcomes.flatMap(o=>o.cycle.unpriced||[]).find(unboundCombatEffect);
    if(unbound)return boundary(unbound);
    const probabilitiesKnown=outcomes.status==='enumerated';
    return {status:outcomes.status,branches:outcomes.outcomes.map(o=>({...finish(o.cycle.nextState,o.cycle.events),
      ...(probabilitiesKnown?{probability:o.probability}:outcomes.status==='sampled'?{sampleWeight:o.probability}:{})})),
     evidence:{status:outcomes.status,scope:outcomes.scope,
      ...(probabilitiesKnown?{probabilityBasis:'fixed-SDK pickRandom model; client distribution not independently calibrated'}:{}),
      ...(outcomes.status==='sampled'?{sampleCount:outcomes.sampleCount,uncertainty:outcomes.unknown}:{}),
      currentEndTurnIncluded:true,probabilitiesKnown,actualGainConfirmed:false,branchCount:outcomes.outcomes.length}};
   }
   if(cycle.status!=='modeled')return boundary((cycle.unknown||['random-end-turn-requires-branches']).join(';'));
   const unbound=cycle.unpriced?.find(unboundCombatEffect);
   if(unbound)return boundary(unbound);
   ending=cycle.nextState;events=cycle.events;
  }
 }
 return finish(ending,events);
}
module.exports={projectCombatEnding};
