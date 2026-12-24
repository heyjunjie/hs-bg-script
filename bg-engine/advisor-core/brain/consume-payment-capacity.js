'use strict';
const _reqChestSequence = () => require('./chest-sequence');
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
// Capacity schedules only. The existing consume primary and pinned SDK own
// all stat/keyword/arrival callbacks; reward identity and use stay unknown.
const expired=budget=>budget&&budget.now('consume.capacity-work')>=budget.deadline;
function enumerate(ctx,sourceId,{cards,binding,cost,initial,forecastBudget=null}){
 const fail=reason=>({status:'unmodeled',reason}),firstMeal=Math.min(...binding.statues.map(s=>s.remaining)),
  eligible=firstMeal<=Math.min(binding.recipientIds.length,ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION').length)
   ?binding.statues.filter(s=>s.remaining===firstMeal).map(s=>({entityId:s.id??s.entityId,cardId:s.cardId,count:1})):[],
  join=_reqResourcePaymentJoin().plan(ctx,cost,eligible,id=>cards.getCard(id,false),{consumeCapacity:true});
 if(join.status!=='bound')return fail(join.reason);
 const {hashSearchState}=require('./state-semantics'),sdk=require('./sdk-end-turn'),old=new Set(ctx.hand.map(e=>e.id)),
  statueIds=new Set(eligible.map(s=>s.entityId)),bountyIds=new Set(join.join.bountySources.filter(s=>s.quantity).map(s=>s.entityId)),
  chestSources=join.join.chestSources.filter(s=>s.triggers),chestIds=new Set(chestSources.map(s=>s.entityId)),worlds=new Map();
 let expanded=0;
 if(expired(forecastBudget))return fail('consume-capacity-time-budget');
 const add=world=>{
  const added=world.draft.hand.filter(e=>!old.has(e.id));
  if(added.length!==1||added[0].sdkArrivalCallbacksApplied!==true
   ||!['tavern-spell','bounty','chest'].includes(added[0].resourceFamily)||![...statueIds,...bountyIds,...chestIds].includes(added[0].resourceSourceId))return false;
  const winner=added[0].resourceSourceId,allocation=join.join.allocations.find(a=>
   (statueIds.has(winner)?a.primaryArrivals.length===1&&a.primaryArrivals[0].entityId===winner:a.primaryArrivals.length===0)
   &&(bountyIds.has(winner)?1:0)===a.bountyCount
   &&(chestIds.has(winner)?a.chestSequence.arrivals===1&&a.chestSequence.tokens.some(t=>t.kind==='chest'&&t.createdBy===winner):a.chestSequence.arrivals===0));
  if(!allocation)return false;
  worlds.set(hashSearchState(world.draft),{...world,capacityAllocation:allocation});return true;
 };
 // Only the first successful arrival owns the last slot. Enumerate source
 // orders at that meal; later orders/arrivals burn without further callbacks.
 // Original shop consumption and SDK handArrival still own every effect.
 const orders=[],permutations=(left,prefix=[])=>{
  if(expired(forecastBudget))return;
  if(orders.length>2048)return;
  if(!left.length){orders.push(prefix);return;}
  left.forEach((id,i)=>permutations(left.filter((_,j)=>i!==j),[...prefix,id]));
 };permutations(binding.statues.map(s=>s.id??s.entityId));
 if(expired(forecastBudget))return fail('consume-capacity-time-budget');
 if(orders.length>2048)return fail('consume-capacity-complete-world-budget-exceeded');
 const last=2*firstMeal;
 const incoming=[...join.join.bountySources.filter(s=>s.quantity).map(s=>({entityId:s.entityId,family:'bounty'})),
  ...chestSources.map(s=>({entityId:s.entityId,family:'chest'}))];
 const merge=r=>{
  if(r.status!=='enumerated'||!r.worlds.length)return fail('consume-capacity-'+(r.reason||r.status));
  if((expanded+=r.expanded)>8192)return fail('consume-capacity-complete-work-budget-exceeded');
  if(r.worlds.some(w=>!add(w)))return fail('consume-capacity-generated-resource-contract');
  if(worlds.size>2048)return fail('consume-capacity-complete-world-budget-exceeded');
  return null;
 };
 // Initial is exactly the first observed source order; do not recompute it.
 for(let i=0;i<orders.length;i++){
  if(expired(forecastBudget))return fail('consume-capacity-time-budget');
  const consumeStatueOrder=orders[i],base=i===0?initial:sdk.enumerate(ctx,sourceId,{cards,projectedOrder:true,primaryConsume:true,consumeStatueOrder,forecastBudget}),error=merge(base);
  if(error)return error;
  for(const source of incoming)for(let at=0;at<last;at++){
   const r=sdk.enumerate(ctx,sourceId,{cards,projectedOrder:true,primaryConsume:true,consumeStatueOrder,consumePayment:{at,...source},forecastBudget}),error=merge(r);
   if(error)return error;
  }
 }
 if(join.join.allocations.some(a=>![...worlds.values()].some(w=>require('node:util').isDeepStrictEqual(w.capacityAllocation,a))))return fail('consume-capacity-missing-allocation-world');
 return {status:'enumerated',worlds:[...worlds.values()],expanded,paymentJoin:join.join};
}
// Multiple successful slots: enumerate external arrivals between the original
// primary/stat/claw/Statue callbacks. This constructs only timing/counts; the
// pinned SDK still owns every resulting body, counter and arrival reaction.
function scheduledContract(ctx,sourceId,cost,cardFor,{binding=null,forecastBudget=null}={}){
 const room=ctx.handMax-ctx.hand.length,fail=reason=>({status:'unmodeled',reason});
 if(expired(forecastBudget))return fail('consume-capacity-time-budget');
 if(!Number.isSafeInteger(ctx.handMax)||ctx.handMax<1||room<0)return {status:'not-applicable'};
 const held=ctx.hand.filter(e=>e.cardId==='BG36_520t');
 if(held.length>1)return {status:'not-applicable'};
 const heldChest=held.length?require('./spend-chest').currentChest(held[0],ctx,cardFor):null;
 if(held.length&&!heldChest)return {status:'not-applicable'};
 const cards=require('./automatic-gem-battlecry').forCardFunction(cardFor),source=ctx.board.find(e=>e.id===sourceId);
 binding=binding||source&&require('./end-turn-shop-consume').bind(ctx,source,cards,{activation:true});
 if(!binding?.recipientIds.length)return fail('consume-capacity-current-binding-unbound');
 const b=cost===0?{status:'none',sources:[]}:require('./spend-bounty').inspect(ctx,cost,cardFor),
  c=cost===0?{status:'none',sources:[]}:require('./spend-chest').inspect(ctx,cost,cardFor);
 if(!['bound','none'].includes(b.status)||!['bound','none'].includes(c.status))return fail('consume-payment-current-source-unbound');
 const activeChestSources=c.sources.filter(s=>s.triggers),advancement=activeChestSources.reduce((n,s)=>n+s.triggers*s.advance,0),
  // Every proper prefix stays closed, regardless of producer order. Hence
  // the last trigger opens the owned box without creating a successor box.
  opening=!!heldChest&&advancement>=heldChest.remaining
   &&advancement-Math.min(...activeChestSources.map(s=>s.advance))<heldChest.remaining,
  chestSources=heldChest&&!opening?[]:activeChestSources,chestTriggers=chestSources.reduce((n,s)=>n+s.triggers,0);
 if(activeChestSources.length&&(heldChest&&advancement>=heldChest.remaining&&!opening
   ||!heldChest&&advancement-Math.min(...activeChestSources.map(s=>s.advance))>=5))
  return sequentialContract(ctx,cost,cardFor,{binding,bountySources:b.sources,chestSources:c.sources,heldChest,forecastBudget});
 if(heldChest&&advancement>=heldChest.remaining&&!opening)return {status:'not-applicable'};
 if(room<2&&!opening)return {status:'not-applicable'};
 // This envelope includes creation without reopening, or one observed box's
 // opening on the last trigger. Repeated removal/draw cycles retain their separate boundary.
 if(chestTriggers&&chestSources.reduce((n,s)=>n+s.triggers*s.advance,0)-Math.min(...chestSources.map(s=>s.advance))>=5)
  return {status:'not-applicable'};
 const validated=_reqResourcePaymentJoin().plan(ctx,cost,[],cardFor,{consumeCapacity:true});
 if(validated.status!=='bound'&&validated.reason!=='consume-payment-capacity-envelope-unbound')return fail(validated.reason);
 const bounty=b.sources.filter(s=>s.quantity),requested=bounty.reduce((n,s)=>n+s.quantity,0);
 if(!requested&&!chestTriggers&&binding.statues.length<2)return {status:'not-applicable'};
 const meals=Math.min(binding.recipientIds.length,ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION').length),
  primary=binding.statues.map(s=>({entityId:s.id??s.entityId,cardId:s.cardId,
   count:meals<s.remaining?0:1+Math.floor((meals-s.remaining)/2)})).filter(s=>s.count),
  totalArrivals=Math.min(room,requested+primary.reduce((n,s)=>n+s.count,0)+(chestTriggers&&!opening?1:0))+(opening?1:0);
 if(!totalArrivals)return {status:'not-applicable'};
 if(heldChest&&activeChestSources.reduce((n,s)=>n+s.triggers,0)>8192)return fail('consume-capacity-complete-schedule-budget-exceeded');
 const retainedOrder=heldChest?activeChestSources.flatMap(s=>Array.from({length:s.triggers},()=>({entityId:s.entityId,advance:s.advance}))):[],
  chestSequence=_reqChestSequence().run({initialChest:heldChest,handSize:ctx.hand.length,handMax:ctx.handMax,
   triggers:retainedOrder.length,advance:1,...(heldChest?{triggerOrder:retainedOrder}:{})});
 if(chestSequence.status!=='bound')return fail('consume-capacity-chest-counter-unbound');
 const orders=[],schedules=new Map(),allocations=new Map();let work=0,exceeded=false;
 const permute=(left,prefix=[])=>{
  if(expired(forecastBudget))return;
  if(orders.length>=2048){exceeded=true;return;}
  if(!left.length){orders.push(prefix);return;}
  left.forEach((id,i)=>permute(left.filter((_,j)=>i!==j),[...prefix,id]));
 };permute(binding.statues.map(s=>s.id??s.entityId));
 for(const order of orders){
  // Boundary zero is before the primary. Each completed stats/Statue callback
  // creates the next boundary, including a non-triggering Statue counter.
  const timeline=[null],remaining=new Map(binding.statues.map(s=>[s.id??s.entityId,s.remaining]));
  for(let meal=0;meal<meals;meal++){
   timeline.push(null);
   if(binding.demons.includes(binding.recipientIds[meal]))for(const claw of binding.claws)timeline.push(null);
   for(const id of order){let n=remaining.get(id)-1;const emits=n===0;
    if(emits)n=2;remaining.set(id,n);timeline.push(emits?id:null);}
  }
  const visit=(at,slots,quota,payments,counts,bountyCount,chestOrder=[],chestCreated=false)=>{
   if(expired(forecastBudget))return;
   if(++work>8192){exceeded=true;return;}
   if(exceeded)return;
   if(slots===room&&quota.slice(bounty.length).every(n=>n===0)||at===timeline.length-1&&quota.every(n=>n===0)){
    if(slots!==totalArrivals-(opening?1:0)){exceeded=true;return;}
    const sequence=opening?chestSequence:chestTriggers?_reqChestSequence().run({initialChest:null,
     handSize:chestCreated?ctx.hand.length:ctx.handMax,handMax:ctx.handMax,
     triggers:chestTriggers,advance:1,triggerOrder:chestOrder}):chestSequence;
    if(sequence.status!=='bound'){exceeded=true;return;}
    const primaryArrivals=primary.filter(s=>counts[s.entityId]).map(s=>({...s,count:counts[s.entityId]})),
     allocation={primaryArrivals,bountyCount,chestSequence:sequence},
     k=JSON.stringify([primaryArrivals,bountyCount,_reqChestSequence().outcomeKey(sequence)]);
    if(!allocations.has(k))allocations.set(k,allocation);
    const key=JSON.stringify([order,payments,k]);
    schedules.set(key,{order,payments,allocation:allocations.get(k)});
    if(schedules.size>2048)exceeded=true;
    return;
   }
   for(let i=0;i<quota.length;i++)if(quota[i]>0){const next=quota.slice();next[i]--;
    const chest=i>=bounty.length,source=chest?chestSources[i-bounty.length]:bounty[i],
     arrives=slots<room&&(!chest||!chestCreated)&&!(chest&&opening),
     delivered=arrives||chest&&opening,
     opens=chest&&opening&&next.slice(bounty.length).every(n=>n===0);
    // Burned non-Chest suffixes cannot affect callbacks or free another slot.
    if(!chest&&slots===room){next[i]=0;}
    visit(at,slots+(arrives?1:0),next,
     delivered?[...payments,{atBoundary:at,entityId:source.entityId,family:chest?(opening?(opens?'chest-open':'chest-advance'):'chest'):'bounty',
      ...(chest&&opening?{chestEntityId:heldChest.entityId,advance:source.advance}:{})}]:payments,
     counts,bountyCount+(!chest&&arrives?1:0),
     chest?[...chestOrder,{entityId:source.entityId,advance:source.advance}]:chestOrder,chestCreated||chest&&arrives);
   }
   if(at+1<timeline.length){const id=timeline[at+1],arrives=id!=null&&slots<room;
    visit(at+1,slots+(arrives?1:0),quota,payments,arrives?{...counts,[id]:(counts[id]||0)+1}:counts,bountyCount,chestOrder,chestCreated);
   }
  };
  visit(0,0,[...bounty.map(s=>s.quantity),...chestSources.map(s=>s.triggers)],[],{},0);
  if(exceeded||expired(forecastBudget))break;
 }
 if(expired(forecastBudget))return fail('consume-capacity-time-budget');
 if(exceeded||!schedules.size)return fail('consume-capacity-complete-schedule-budget-exceeded');
 return {status:'bound',scheduleWork:work,schedules:[...schedules.values()],join:{enabled:true,schema:'consume-payment-join/v1',
  scope:'consume-capacity',mode:chestTriggers?'scheduled-payment-arrivals':'scheduled-bounty-arrivals',cost,primary:0,bountyCount:0,bountySources:b.sources,
  chestSources:c.sources,capacityIndependent:false,primaryArrivalsMax:primary,totalArrivals,
  ...(opening?{sdkOpenedChestId:heldChest.entityId}:{}),
  forecast:'complete-callback-boundary-SDK-schedules/component-lower-bound',allocations:[...allocations.values()]}};
}
// Repeated box lifecycles use the SAME sequence contract and SDK callbacks.
// Every external arrival is placed between actual Chest triggers and consume
// callbacks. The existing sequence tracks only successful arrivals/lineage;
// the pinned SDK owns the real callbacks in every complete schedule.
function sequentialContract(ctx,cost,cardFor,{binding,bountySources,chestSources,heldChest,forecastBudget=null}){
 const fail=reason=>({status:'unmodeled',reason}),
  meals=Math.min(binding.recipientIds.length,ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION').length),
  primary=binding.statues.map(s=>({entityId:s.id??s.entityId,cardId:s.cardId,
   count:meals<s.remaining?0:1+Math.floor((meals-s.remaining)/2)})).filter(s=>s.count);
 const validated=_reqResourcePaymentJoin().plan(ctx,cost,[],cardFor,{consumeCapacity:true});
 if(validated.status!=='bound'&&validated.reason!=='consume-payment-capacity-envelope-unbound')return fail(validated.reason);
 const orders=[],timelines=[];let exceeded=false;
 const permute=(left,prefix=[])=>{if(expired(forecastBudget))return;if(orders.length>=2048){exceeded=true;return;}
  if(!left.length){orders.push(prefix);return;}left.forEach((id,i)=>permute(left.filter((_,j)=>i!==j),[...prefix,id]));};
 permute(binding.statues.map(s=>s.id??s.entityId));
 for(const order of orders){
  if(expired(forecastBudget))return fail('consume-capacity-time-budget');
  const timeline=[null],remaining=new Map(binding.statues.map(s=>[s.id??s.entityId,s.remaining]));
  for(let meal=0;meal<meals;meal++){
   timeline.push(null);if(binding.demons.includes(binding.recipientIds[meal]))for(const claw of binding.claws)timeline.push(null);
   for(const id of order){let n=remaining.get(id)-1;const emits=n===0;if(emits)n=2;remaining.set(id,n);timeline.push(emits?id:null);}
  }
  timelines.push({order,timeline});
 }
 if(expired(forecastBudget))return fail('consume-capacity-time-budget');
 if(exceeded)return fail('consume-sequential-chest-complete-schedule-budget-exceeded');
 return sequenceSchedules(ctx,{cost,primary,bountySources,chestSources,heldChest,timelines,forecastBudget});
}
// Shared timing/count allocator. Callers supply real primary callback slots;
// the existing Chest sequence owns creation, opening, lineage and capacity.
function sequenceSchedules(ctx,{cost,primary,bountySources,chestSources,heldChest=null,timelines,forecastBudget=null}){
 const sequence=_reqChestSequence(),fail=reason=>({status:'unmodeled',reason}),
  active=chestSources.filter(s=>s.triggers),bounty=bountySources.filter(s=>s.quantity),
  totalTriggers=active.reduce((n,s)=>n+s.triggers,0),schedules=new Map(),allocations=new Map();let work=0,exceeded=false;
 if(!Number.isSafeInteger(totalTriggers)||totalTriggers>8192)return fail('consume-sequential-chest-complete-schedule-budget-exceeded');
 for(const {order,timeline}of timelines){
  const prefix=(chestOrder,external)=>sequence.run({initialChest:heldChest,handSize:ctx.hand.length,handMax:ctx.handMax,
   triggers:chestOrder.length,advance:1,triggerOrder:chestOrder,externalArrivals:external}),
   increment=external=>external.map((n,i)=>i===external.length-1?n+1:n);
  const visit=(at,left,payments,chestOrder=[],external=[0],counts={},bountyCount=0)=>{
   if(expired(forecastBudget))return;
   if(++work>8192){exceeded=true;return;}if(exceeded)return;
   const s=prefix(chestOrder,external);if(s.status!=='bound'){exceeded=true;return;}
   if(s.handSize===ctx.handMax&&left.slice(bounty.length).every(n=>n===0)
    ||at===timeline.length-1&&left.every(n=>n===0)){
    const primaryArrivals=primary.filter(p=>counts[p.entityId]).map(p=>({...p,count:counts[p.entityId]})),
     key=JSON.stringify([primaryArrivals,bountyCount,sequence.outcomeKey(s)]);
    if(!allocations.has(key))allocations.set(key,{primaryArrivals,bountyCount,chestSequence:s});
    schedules.set(JSON.stringify([order,payments]),{order,payments,allocation:allocations.get(key)});
    if(schedules.size>2048)exceeded=true;return;
   }
   for(let i=0;i<left.length;i++)if(left[i]){
    const next=left.slice();next[i]--;const chest=i>=bounty.length,source=chest?active[i-bounty.length]:bounty[i],arrives=s.handSize<ctx.handMax;
    if(!chest&&!arrives)next[i]=0;
    visit(at,next,chest||arrives?[...payments,{atBoundary:at,entityId:source.entityId,family:chest?'chest-trigger':'bounty',
     ...(chest?{advance:source.advance,triggerIndex:chestOrder.length}:{})}]:payments,
     chest?[...chestOrder,{entityId:source.entityId,advance:source.advance}]:chestOrder,
     chest?[...external,0]:arrives?increment(external):external,counts,bountyCount+(!chest&&arrives?1:0));
   }
   if(at+1<timeline.length){const id=timeline[at+1],arrives=id!=null&&s.handSize<ctx.handMax;
    visit(at+1,left,payments,chestOrder,arrives?increment(external):external,
     arrives?{...counts,[id]:(counts[id]||0)+1}:counts,bountyCount);}
  };
  visit(0,[...bounty.map(s=>s.quantity),...active.map(s=>s.triggers)],[]);if(exceeded||expired(forecastBudget))break;
 }
 if(expired(forecastBudget))return fail('consume-capacity-time-budget');
 if(exceeded||!schedules.size)return fail('consume-sequential-chest-complete-schedule-budget-exceeded');
 const complete=[...allocations.values()],arrivalCounts=new Set(complete.map(a=>a.bountyCount
  +a.primaryArrivals.reduce((n,s)=>n+s.count,0)+a.chestSequence.arrivals));
 const variableArrivalCount=arrivalCounts.size!==1;
 if(variableArrivalCount)for(const allocation of complete)allocation.totalArrivals=allocation.bountyCount
  +allocation.primaryArrivals.reduce((n,s)=>n+s.count,0)+allocation.chestSequence.arrivals;
 const oldOpened=complete[0].chestSequence.oldOpened;
 if(complete.some(a=>a.chestSequence.oldOpened!==oldOpened))return fail('consume-sequential-chest-old-removal-varies');
 return {status:'bound',scheduleWork:work,schedules:[...schedules.values()],join:{enabled:true,schema:'consume-payment-join/v1',
  scope:'consume-capacity',mode:'scheduled-payment-arrivals',cost,primary:0,bountyCount:0,bountySources,chestSources,
  sequentialChest:true,capacityIndependent:false,primaryArrivalsMax:primary,
  totalArrivals:variableArrivalCount?null:[...arrivalCounts][0],
  ...(variableArrivalCount?{variableArrivalCount:true,arrivalCounts:[...arrivalCounts].sort((a,b)=>a-b)}:{}),
  ...(oldOpened?{sdkOpenedChestId:heldChest.entityId}:{}),
  forecast:'complete-interleaved-capacity-sequence-and-callback-boundary-SDK-schedules',allocations:complete}};
}
function enumerateScheduled(ctx,sourceId,{cards,cost,binding,initial,contract,forecastBudget=null}){
 contract=contract||scheduledContract(ctx,sourceId,cost,id=>cards.getCard(id,false),{binding,forecastBudget});
 if(contract.status!=='bound')return contract;
 const fail=reason=>({status:'unmodeled',reason}),sdk=require('./sdk-end-turn'),equal=require('node:util').isDeepStrictEqual,
  hash=require('./state-semantics').hashSearchState,worlds=new Map(),old=new Set(ctx.hand.map(e=>e.id)),
  statues=new Map(contract.join.primaryArrivalsMax.map(s=>[s.entityId,s])),
  bounty=new Map(contract.join.bountySources.map(s=>[s.entityId,s]));
 let expanded=contract.scheduleWork;
 for(const schedule of contract.schedules){
  if(expired(forecastBudget))return fail('consume-capacity-time-budget');
  const r=!schedule.payments.length&&equal(schedule.order,binding.statues.map(s=>s.id??s.entityId))?initial
   :sdk.enumerate(ctx,sourceId,{cards,projectedOrder:true,primaryConsume:true,
    consumeStatueOrder:schedule.order,consumePayments:schedule.payments,forecastBudget});
  if(r.status!=='enumerated'||!r.worlds.length)return fail('consume-capacity-'+(r.reason||r.status));
  if((expanded+=r.expanded)>8192)return fail('consume-capacity-complete-work-budget-exceeded');
  for(const w of r.worlds){
   const added=w.draft.hand.filter(e=>!old.has(e.id)),counts=new Map();let bountyCount=0;const chestRows=[];
   if(w.draft.hand.filter(e=>old.has(e.id)).length!==old.size-(contract.join.sdkOpenedChestId?1:0)
    ||contract.join.sdkOpenedChestId&&w.draft.hand.some(e=>e.id===contract.join.sdkOpenedChestId)
    ||added.length!==(contract.join.sequentialChest?schedule.allocation.primaryArrivals.reduce((n,s)=>n+s.count,0)
      +schedule.allocation.bountyCount+schedule.allocation.chestSequence.finalCount:contract.join.totalArrivals))
    return fail('consume-capacity-generated-resource-contract');
   for(const e of added){
    if(e.sdkArrivalCallbacksApplied!==true)return fail('consume-capacity-generated-resource-contract');
    if(e.resourceFamily==='tavern-spell'&&statues.has(e.resourceSourceId))
     counts.set(e.resourceSourceId,(counts.get(e.resourceSourceId)||0)+1);
    else if(e.resourceFamily==='bounty'&&bounty.has(e.resourceSourceId))bountyCount++;
    else if(e.resourceFamily==='chest'&&(e.resourceSourceId===contract.join.sdkOpenedChestId
      ||contract.join.chestSources.some(s=>s.entityId===e.resourceSourceId)))chestRows.push(e);
    else return fail('consume-capacity-generated-resource-contract');
   }
   const arrivals=[...statues.values()].filter(s=>counts.has(s.entityId)).map(s=>({...s,count:counts.get(s.entityId)}));
   const chestTokens=schedule.allocation.chestSequence.tokens.filter(t=>t.kind==='chest'&&t.entityId==null);
   if(contract.join.sequentialChest){
    const tokens=schedule.allocation.chestSequence.finalResources;
    if(chestRows.length!==tokens.length||new Set(chestRows.map(e=>e.resourceTokenKey)).size!==tokens.length
     ||tokens.some(t=>{const row=chestRows.find(e=>e.resourceTokenKey===t.key),parent=t.parentKey
       &&schedule.allocation.chestSequence.tokens.find(p=>p.key===t.parentKey);
      if(!row)return true;
      return t.kind==='chest'?row.cardId!=='BG36_520t'||row.tags.TAG_SCRIPT_DATA_NUM_1!==t.remaining||row.resourceSourceId!==t.createdBy
       :!parent||row.cardId!=null||row.resourceParentKey!==t.parentKey||row.resourceSourceId!==(parent.entityId??parent.createdBy);}))
     return fail('consume-capacity-generated-sequence-lineage-contract');
   }else if(chestRows.length!==(contract.join.sdkOpenedChestId?1:chestTokens.length)
    ||chestTokens.some(t=>!chestRows.some(e=>e.resourceSourceId===t.createdBy))
    )return fail('consume-capacity-generated-resource-contract');
   if(!equal(arrivals,schedule.allocation.primaryArrivals)||bountyCount!==schedule.allocation.bountyCount
    ||[...bounty.values()].some(s=>added.filter(e=>e.resourceSourceId===s.entityId).length>s.quantity))
    return fail('consume-capacity-generated-resource-contract');
   worlds.set(hash(w.draft)+(contract.join.sequentialChest?JSON.stringify(schedule.allocation):''),{...w,capacityAllocation:schedule.allocation});
   if(worlds.size>2048)return fail('consume-capacity-complete-world-budget-exceeded');
  }
 }
 if(contract.join.allocations.some(a=>![...worlds.values()].some(w=>equal(w.capacityAllocation,a))))
  return fail('consume-capacity-missing-allocation-world');
 return {status:'enumerated',worlds:[...worlds.values()],expanded,paymentJoin:contract.join};
}
module.exports={enumerate,scheduledContract,enumerateScheduled,sequenceSchedules};
