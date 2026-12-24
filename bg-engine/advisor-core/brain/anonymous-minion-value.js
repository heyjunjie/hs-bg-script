'use strict';
// Existing priors in one utility unit. Deployment replaces the same card's
// quantity asset; it is neither an assigned reward nor an executable plan.
const {resourcePlayBudget}=require('./decision-budget');
const quantity=count=>Number.isSafeInteger(count)&&count>=0?Math.min(.3,count*.1):0;
const deploymentPrior=.45;
function quote(ctx,entries,{playLimit=Infinity,reservedSlots=null}={}){
 const sources=[...new Map(entries.map(e=>[e.sourceKey,e])).values()].sort((a,b)=>a.sourceKey.localeCompare(b.sourceKey)),
  count=sources.reduce((n,e)=>n+e.count,0),eligible=sources.filter(e=>e.deployment!==false).reduce((n,e)=>n+e.count,0),
  budget=resourcePlayBudget(ctx,{inputAction:{kind:'play'}}),slots=Math.max(0,(ctx.boardMax??7)-(ctx.board||[]).length-(reservedSlots??0)),
  deployableCount=budget.known?Math.min(eligible,slots,budget.physicalPlays):0,
  used=Math.min(deployableCount,playLimit);
 // A fixed pool of deployable bodies can supply one otherwise empty slot.
 // With no clock this is an option after receipt, not a timed deployment.
 const refillSource=!budget.known&&slots>0&&playLimit>0&&!ctx.hand?.some(e=>e.tags?.CARDTYPE==='MINION')
  ?sources.find(e=>e.refillAfterObservation&&e.deployment!==false&&e.count>0):null,
  refillOptionCount=refillSource?1:0,remaining=count-used-refillOptionCount,quantityValue=quantity(remaining),bySource={};
 let left=used;
 for(const e of sources){const deployed=e.deployment===false?0:Math.min(e.count,left);left-=deployed;
  const refill=e===refillSource?1:0,retained=e.count-deployed-refill;
  bySource[e.sourceKey]={...e,deployedCount:deployed,refillOptionCount:refill,quantityCount:retained,
   total:deploymentPrior*(deployed+refill)+(remaining?quantityValue*retained/remaining:0)};
 }
 return {count,total:deploymentPrior*(used+refillOptionCount)+quantityValue,quantityValue,deployableCount,deployedCount:used,refillOptionCount,bySource,budget,
  deploymentPrior,quantityPrior:.1,calibrated:false,actualGainConfirmed:false,executionAuthority:false,
  scope:'conditional anonymous minion uses; deployment substitutes quantity value; no chosen identity or combat credit',
  boundaries:['current empty slots only; no assumed sale',reservedSlots!=null?'current held bodies reserve slots':'known hand deployment competition unmodeled',
   'shared allocation is a valuation budget, not a complete physical plan']};
}
module.exports={quantity,quote};
