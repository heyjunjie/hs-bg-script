'use strict';
const {cloneSharingLive}=require('./state-semantics');
const KEYS=['rawHealth','armor','health','scheduledGold','goldCap','projectedRecruitBaseGold','board','shop','hand','trinkets','questEntities','questRewardEntities','deity','globalInfo','globalInfoKnown','globalInfoKnownFields','bloodGemStats','undeadPlayerBonus','shopRaceBuffs','tavernSpellDiscounts','freeRefreshCount','lastTavernSpell'];
function projectSpellForecastState(draft,next,{sourceEntityId=null}={}){
 // Forecasts are shared by candidate binding and sibling search branches.
 for(const key of KEYS)if(Object.hasOwn(next,key))draft[key]=cloneSharingLive(key==='hand'&&sourceEntityId!=null
  ?next.hand.filter(e=>(e.id??e.entityId)!==sourceEntityId):next[key]);
 if(next.flags)draft.flags={...draft.flags,...cloneSharingLive(next.flags)};
}
function applySpellForecast(draft,result,{sourceEntityId,allowKnownPrefix=false,prefix=null}={}){
 if(!result?.nextState||result.status!=='deterministic'&&!allowKnownPrefix)return false;
 projectSpellForecastState(draft,result.nextState,{sourceEntityId});
 // Candidate.gainGold owns the spell primary. Only the separately bound
 // targeted-trinket callback enters here, including mandatory repeated casts.
 const callbackGold=(result.trinketCastSources||[]).filter(s=>s.family==='trinket-targeted-gold').reduce((n,s)=>n+s.goldGain,0);
 if(callbackGold)draft.gold+=callbackGold;
 draft.transitionEvents=[...(draft.transitionEvents||[]),...(result.events||[]).map((e,index)=>({
  sourceId:String(sourceEntityId??e.sourceEntityId),targetId:String(e.targetId??'board'),
  effectId:prefix?`${prefix}:${index}:${e.kind}`:`${e.kind}:${index}`,phase:'recruit',lifetime:e.lifetime??e.duration??'permanent',
  attack:e.attack??e.attackEach??0,health:e.health??e.healthEach??0,
  benefit:(e.attack??e.attackEach??0)+(e.health??e.healthEach??0),uncertainty:'deterministic',
  ...(e.primarySpellEffect?{primarySpellEffect:true,trigger:e.trigger??null,sourceCardId:e.sourceCardId}:{}),
  ...(e.kind==='scheduled-gold'?{amount:e.amount,dueIn:e.dueIn,currentGoldGain:0,actualGainConfirmed:false,uncertainty:'conditional-payment'}:{}),
  ...(e.kind==='next-refresh-demon-feed'?{triggerSourceId:e.sourceEntityId,sourceCardId:e.sourceCardId,count:e.count,
    due:e.due,actualGainConfirmed:false,uncertainty:'future-offers-unobserved'}:{}),
  ...(e.kind==='hero-armor-set'?{effectId:'current-armor-set',targetId:`hero:${e.owner}:cast:${index}`,
    cost:e.lifeResourceCost,beforeArmor:e.beforeArmor,afterArmor:e.afterArmor,armorDelta:e.armorDelta}:{}),
  ...(e.keyword?{keyword:e.keyword}:{})}))];
 return true;
}
module.exports={projectSpellForecastState,applySpellForecast};
