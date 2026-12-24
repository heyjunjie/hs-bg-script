'use strict';
// Preserve counters without assigning a card-specific meaning. Absence is not
// evidence of zero; an effect model must interpret each observed slot.
let _slots;
const slotsMod=()=>_slots??(_slots=require('./current-script-slots'));
function observedScriptCounters(entity) {
  return Object.fromEntries(Array.from({length:6},(_,index)=>{
    const slot=index+1,key=`scriptDataNum${slot}`,tag=`TAG_SCRIPT_DATA_NUM_${slot}`;
    // A raw observation must retain its freshness decision through every flat
    // projection. Already projected, flat-only planner states remain supported.
    const raw=Object.hasOwn(entity?.tags||{},tag)||entity?.tagSnapshot!=null;
    const value=raw?slotsMod().read(entity,slot).value:entity?.[key];
    return [key,Number.isFinite(value)?value:null];
  }));
}
function questRewardInput(rewards=[]){return (rewards||[]).map(reward=>({...reward,
 CardId:reward.cardId??reward.CardId,ScriptDataNum1:reward.scriptDataNum1??reward.ScriptDataNum1}));}
function coinPurchaseProgress(entity,ctx){
 const p=entity.hp066PurchaseProgress;
 return p&&p.gameId===ctx.gameId&&p.owner===ctx.playerId&&p.sourceId===(entity.id??entity.entityId)&&p.cardId===entity.cardId
  &&Number.isSafeInteger(p.count)&&p.count>=0&&p.count<=3&&(p.count<3||p.awaitingReward===true)?p:null;
}
module.exports={observedScriptCounters,questRewardInput,coinPurchaseProgress};
