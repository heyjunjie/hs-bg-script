'use strict';
// Expected resource events, never projected game entities. Uniform advance
// amounts commute across producers; mixed amounts require their observed order.
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function run({initialChest=null,handSize,handMax,triggers,advance,triggerOrder=null,externalArrivals=null}){
 if(![handSize,handMax,triggers,advance].every(integer)||!handMax||handSize>handMax||!advance
  ||initialChest&&(!integer(initialChest.entityId)||!initialChest.entityId||!integer(initialChest.remaining)||!initialChest.remaining))
  return {status:'unbound'};
 if(triggerOrder&&(!Array.isArray(triggerOrder)||triggerOrder.length!==triggers
  ||triggerOrder.some(e=>!integer(e.entityId)||!e.entityId||!integer(e.advance)||!e.advance)))return {status:'unbound'};
 if(externalArrivals&&(!Array.isArray(externalArrivals)||externalArrivals.length!==triggers+1
  ||externalArrivals.some(n=>!integer(n))))return {status:'unbound'};
 const tokens=[],events=[];let size=handSize,left=triggers,at=0,arrivals=0,burned=0,fullCapacityOpening=false;
 let active=initialChest?{key:'observed:'+initialChest.entityId,kind:'chest',entityId:initialChest.entityId,
  remaining:initialChest.remaining,createdAt:null,openedAt:null}:null;
 if(active)tokens.push(active);
 while(left){
  const external=externalArrivals?.[at]??0;
  if(size+external>handMax)return {status:'unbound'};size+=external;
  if(!active){
   if(size===handMax){
    if(externalArrivals?.slice(at+1).some(n=>n>0))return {status:'unbound'};
    burned+=left;events.push({kind:'burn',at,count:left});at+=left;left=0;break;
   }
   active={key:'chest:'+at,kind:'chest',entityId:null,remaining:5,createdAt:at,openedAt:null,
    ...(triggerOrder?{createdBy:triggerOrder[at].entityId}:{})};tokens.push(active);
   events.push({kind:'create',at,key:active.key});size++;arrivals++;at++;left--;continue;
  }
  const amount=triggerOrder?triggerOrder[at].advance:advance,count=triggerOrder||externalArrivals?1:Math.min(left,Math.ceil(active.remaining/amount));
  // Avoid work proportional to the coin count or countdown.
  const opens=count>=Math.ceil(active.remaining/amount);
  events.push({kind:'advance',at,key:active.key,count,amount,...(triggerOrder?{sourceEntityId:triggerOrder[at].entityId}:{})});at+=count;left-=count;
  if(!opens){active.remaining-=count*amount;continue;}
  // The pinned SDK removes the box before requesting the unknown reward.
  // Keep an explicit boundary if that implementation cannot be bound locally.
  if(size===handMax){
   if(!require('../engine/adapters/engine-lockbox-order-adapter').removesBeforeRewardSelection())return {status:'hand-order-unbound'};
   fullCapacityOpening=true;
  }
  active.openedAt=at-1;active.remaining=null;
  const gold={key:'gold:'+(at-1),kind:'typed-golden-minion',parentKey:active.key,createdAt:at-1};
  tokens.push(gold);events.push({kind:'open',at:at-1,key:active.key,outputKey:gold.key});arrivals++;active=null;
 }
 const suffix=externalArrivals?.[at]??0;
 if(size+suffix>handMax)return {status:'unbound'};size+=suffix;
 const finalResources=tokens.filter(t=>t.entityId==null&&(t.kind!=='chest'||t.openedAt==null)),
  oldOpened=!!initialChest&&tokens[0].openedAt!=null,
  operation=!triggers?'counter':!arrivals?(burned?'burn':'accelerate'):
   tokens.length===1&&active?.entityId==null?'create':tokens.length===2&&oldOpened?'open':'sequence';
 return {status:'bound',triggers,advance:triggerOrder?null:advance,operation,events,tokens,arrivals,burned,finalResources,finalCount:finalResources.length,
  ...(fullCapacityOpening?{openingOrder:'fixed-sdk-remove-before-reward-selection'}:{}),
  oldOpened,chestAfter:initialChest&&!oldOpened?active?.remaining??initialChest.remaining:null,
  newChestRemaining:active?.entityId==null?active?.remaining??null:null,handSize:size};
}
// Enumerate source orders, then deduplicate by observable resource lineage.
// All orders must finish; a budget/hand-order gap never prices a partial set.
function outcomeKey(s){return JSON.stringify([s.operation,s.arrivals,s.oldOpened,s.chestAfter,s.newChestRemaining,s.finalResources,s.burned,
 s.tokens.filter(t=>t.kind==='chest'),s.events.filter(e=>e.kind==='create'||e.kind==='open')]);}
function enumerate({initialChest=null,handSize,handMax,sources}){
 if(!Array.isArray(sources)||new Set(sources.map(s=>s.entityId)).size!==sources.length
  ||sources.some(s=>!integer(s.entityId)||!s.entityId||!integer(s.triggers)||!integer(s.advance)||!s.advance))return {status:'unbound'};
 const triggers=sources.reduce((n,s)=>n+s.triggers,0);if(!integer(triggers))return {status:'unbound'};
 // Even the cheapest two-source prefix tree needs T*(T+3)/2 nodes.
 // Reject provably over-budget trees before allocating their long prefixes.
 if(triggers+1>8192||sources.filter(s=>s.triggers).length>1&&triggers*(triggers+3)/2>8192)return {status:'work-budget-exceeded'};
 const stack=[{left:sources.map(s=>s.triggers),order:[]}],sequences=new Map();let expanded=0,orders=0;
 while(stack.length){
  if(++expanded>8192)return {status:'work-budget-exceeded'};
  const {left,order}=stack.pop();
  if(order.length===triggers){
   const s=run({initialChest,handSize,handMax,triggers,advance:1,triggerOrder:order});orders++;
   if(s.status!=='bound')return {status:s.status};
   const key=outcomeKey(s);
   if(!sequences.has(key))sequences.set(key,s);
   if(sequences.size>2048)return {status:'world-budget-exceeded'};
   continue;
  }
  for(let i=0;i<sources.length;i++)if(left[i]){
   const remaining=[...left];remaining[i]--;stack.push({left:remaining,order:[...order,{entityId:sources[i].entityId,advance:sources[i].advance}]});
  }
 }
 return {status:'bound',completeOrders:orders,expanded,sequences:[...sequences].sort(([a],[b])=>a.localeCompare(b)).map(([,s])=>s)};
}
module.exports={run,enumerate,outcomeKey};
