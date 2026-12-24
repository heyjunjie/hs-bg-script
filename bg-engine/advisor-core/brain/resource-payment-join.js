'use strict';
const _reqSpendChest = () => require('./spend-chest');
const _reqHeroChoiceOpener = () => require('./hero-choice-opener');
const _reqBattlecryResource = () => require('./battlecry-resource');
const _reqTripleReward = () => require('./triple-reward');
const _reqSpendBounty = () => require('./spend-bounty');
const _reqChestSequence = () => require('./chest-sequence');
// Composition of existing resource producers, not another effect engine.
// Every component still verifies its own source, counter, payment and births.
const equal=require('node:util').isDeepStrictEqual,activity=require('../data/current-activity');
function sharedSlotAllocations(primary,secondary,room){
 const totalArrivals=Math.min(room,primary+secondary),allocations=[];
 for(let count=Math.min(primary,totalArrivals);count>=Math.max(0,totalArrivals-secondary);count--)
  allocations.push({primaryArrivals:count,secondaryArrivals:totalArrivals-count});
 return {totalArrivals,allocations};
}
// The sold minion's own payout and its due sale counters share hand slots.
// These are allocations, not an asserted ordering or future entity inventory.
function saleArrivalCapacity(primary,counter){
 const gem=primary?.schema==='known-gem-sale/v1'&&['BG20_301','BG20_301_G'].includes(primary.sourceCardId),
  resource=primary?.schema==='known-sale-resource/v1'&&!primary.mergeExpected,
  random=primary?.schema==='random-minion-sale/v1';
 if(!gem&&!resource&&!random
  ||counter?.status!=='bound'||!counter.sources.some(s=>s.triggered)||counter.soldEntityId!==primary.sourceEntityId
  ||!equal(counter.context,primary.context)||counter.handMax!==primary.handMax)return null;
 const requested=counter.sources.filter(s=>s.triggered).reduce((n,s)=>n+s.quantity,0),
  room=primary.handMax-primary.handBefore.length;if(room>=primary.count+requested)return null;
 const {totalArrivals,allocations:shared}=sharedSlotAllocations(primary.count,requested,room),
  allocations=shared.map(({primaryArrivals,secondaryArrivals})=>({primaryArrivals,counterArrivals:secondaryArrivals}));
 return {schema:gem?'known-gem-flurgl-capacity/v1':random?'random-minion-sale-capacity/v1':'known-sale-arrival-capacity/v1',totalArrivals,allocations,
  sourceOrderKnown:false,scope:'shared current slots; actual source arrivals select allocation'};
}
const joinedSaleCapacity=counter=>counter?.jointSaleCapacity??counter?.jointGemCapacity;
function saleArrivalAllocation(action,before,after){
 const e=action.knownGemSaleExpected??action.knownSaleResourceExpected,
  counter=action.saleRewardCounterExpected,joint=joinedSaleCapacity(counter);
 if(!joint||!equal(joint,saleArrivalCapacity(e,counter)))return null;
 const primaryTypes=e.generatedCardType==='BATTLEGROUND_SPELL'?['SPELL','BATTLEGROUND_SPELL']:[e.generatedCardType??'SPELL'];
 const acceptsPrimary=r=>r.cardId===e.generatedCardId&&primaryTypes.includes(r.cardType);
 const old=new Set(e.handBefore.map(r=>r.id)),added=(after.handCards||[]).filter(r=>!old.has(r.id)),
  primary=added.filter(r=>acceptsPrimary(r)&&r.creator===e.sourceEntityId),
  secondary=added.filter(r=>counter.sources.some(s=>s.triggered&&r.creator===s.entityId
   &&(s.generatedCardId?r.cardId===s.generatedCardId&&['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType):r.cardType==='MINION'))),
  allocation={primaryArrivals:primary.length,counterArrivals:secondary.length};
 if(primary.length+secondary.length!==added.length||!joint.allocations.some(row=>equal(row,allocation)))return null;
 // This proves the primary inventory only. The counter verifier must still
 // confirm every secondary ID's source counter, tribe and fresh birth.
 const ids=new Set(secondary.map(r=>r.id)),q=after.gemSaleProof,
  view={...after,handCards:after.handCards.filter(r=>!ids.has(r.id))};
 if(!q||!require('./activation-spell-payout').verifyArrivals({...e,arrivals:primary.length},before.gemSaleProof,
  {...q,hand:q.hand.filter(r=>!ids.has(r.id))},before,view,{acceptCard:acceptsPrimary}))return null;
 return {...allocation,primaryIds:primary.map(r=>r.id),counterIds:secondary.map(r=>r.id)};
}
function planPhysicalResources(ctx,primary,sources,{outcomesForRoom=null}={}){
 const bounty=primary?.mode==='play';
 if(!bounty&&primary?.mode!=='resource-battlecry-play')return null;
 const played=require('./played-minion-resource'),due=played.dueRewards(sources),
  room=ctx.handMax-ctx.hand.length+1,requested=primary.requested??primary.count,
  sideRequested=due.reduce((sum,p)=>sum+played.rewardCount(p),0),
  protectedSpawns=require('./trinket-rule-value').protectedSpawnCapacity(ctx).queue
   .map(({entityId,cardId,sourceEntityId,sourceCardId,line,frameId})=>
    ({entityId,cardId,sourceEntityId,sourceCardId,generatedLine:line,generatedFrameId:frameId}));
 if(!due.length&&!protectedSpawns.length||!bounty&&!protectedSpawns.length&&room>=requested+(primary.jointReward?1:0)+sideRequested)return null;
 const source={kind:'physical-resource',
  entityId:primary.sourceEntityId,cardId:primary.sourceCardId,creatorId:primary.generationSourceEntityId??primary.sourceEntityId,count:requested},
  subsets=due.reduce((rows,p)=>rows.flatMap(row=>Array.from({length:played.rewardCount(p)+1},
   (_,count)=>[...row,{entityId:p.entityId,count}])),[[]]),
  allocations=subsets.flatMap(playedResourceArrivals=>{
   const used=playedResourceArrivals.reduce((n,p)=>n+p.count,0);if(used>room)return [];
   const protectedCounts=Array.from({length:Math.min(protectedSpawns.length,room-used)+1},(_,n)=>n);
   return protectedCounts.flatMap(protectedArrivals=>{
    const remaining=room-used-protectedArrivals;
    const outcomes=outcomesForRoom?outcomesForRoom(remaining).outcomes
     :[{primaryArrivals:Math.min(requested,remaining),rewardArrivals:0}];
    return outcomes.flatMap(outcome=>{
     const totalArrivals=used+protectedArrivals+outcome.primaryArrivals+outcome.rewardArrivals;
     if(totalArrivals<room&&(used<sideRequested||protectedArrivals<protectedSpawns.length))return [];
     return [{primaryArrivals:[{entityId:source.creatorId,count:outcome.primaryArrivals}],
      ...(primary.jointReward?{rewardArrivals:outcome.rewardArrivals}:{}),
      ...(protectedSpawns.length?{protectedArrivals}:{}),playedResourceArrivals,totalArrivals}];
    });
   });
  });
 return {schema:'physical-resource-arrivals/v1',scope:'physical-played-resource',enabled:true,cost:0,
  variablePrimaryCount:true,primarySource:source,sources:due,bountySources:[],chestSources:[],
  ...(protectedSpawns.length?{protectedSpawns}:{}),
  handBeforeCount:ctx.hand.length,handAfterCount:ctx.hand.length-1,totalArrivals:Math.min(...allocations.map(row=>row.totalArrivals)),allocations,
  sourceOrderKnown:false,actualGainConfirmed:false};
}
function physicalPrimary(action){
 if(action?.battlecryReplayExpected?.mode==='resource-battlecry-play')
  return {key:'battlecryReplayExpected',proof:'battlecryReplayProof',expected:action.battlecryReplayExpected};
 if(action?.bountyPayoutExpected?.mode==='play')
  return {key:'bountyPayoutExpected',proof:'bountyPayoutProof',expected:action.bountyPayoutExpected};
 return null;
}
function plan(ctx,cost,primaryArrivals,cardFor,{handAfterCount=null,consumeCapacity=false}={}){
 const bounty=_reqSpendBounty(),chest=_reqSpendChest(),b=cost===0?{status:'none',sources:[]}:bounty.inspect(ctx,cost,cardFor),c=cost===0?{status:'none',sources:[]}:chest.inspect(ctx,cost,cardFor),
  unknown=reason=>({status:'unmodeled',reason});
 if(!consumeCapacity&&(cost===0||b.status==='none'&&c.status==='none'))return {status:'bound',join:{enabled:false}};
 if(!['bound','none'].includes(b.status)||!['bound','none'].includes(c.status))return unknown('consume-payment-current-source-unbound');
 const known=new Set([...b.sources,...c.sources].map(s=>s.entityId));
 if(cost>0&&ctx.board.some(e=>!known.has(e.id)&&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true
  &&/在你花掉|在你花费|每当你花掉/.test(cardFor(e.cardId)?.text||'')))return unknown('consume-payment-extra-producer-unmodeled');
 const requested=b.sources.reduce((n,s)=>n+s.quantity,0),primary=primaryArrivals.reduce((n,s)=>n+s.count,0),
  triggers=c.sources.reduce((n,s)=>n+s.triggers,0),
  advances=[...new Set(c.sources.filter(s=>s.triggers).map(s=>s.advance))],held=ctx.hand.filter(e=>e.cardId===chest.CHEST),
  observed=held.map(e=>chest.currentChest(e,ctx,cardFor));
 if(held.length>1||observed.some(e=>!e))return unknown('consume-payment-chest-sequence-unbound');
 const sequence=_reqChestSequence(),initialChest=observed[0]??null,
  signature=s=>[s.arrivals,s.oldOpened,s.operation,s.chestAfter,s.newChestRemaining,s.finalResources,s.burned],
  sizes=[...new Set([ctx.hand.length,handAfterCount??ctx.hand.length])],quotas=[];
 const lastSlotChest=()=>{
  const burned=sequence.run({initialChest:triggers?null:initialChest,handSize:triggers?ctx.handMax:ctx.hand.length,handMax:ctx.handMax,triggers,advance:advances[0]??1});
  const win=triggers?sequence.enumerate({initialChest:null,handSize:ctx.hand.length,handMax:ctx.handMax,sources:c.sources}):{status:'bound',sequences:[]};
  return burned.status==='bound'&&win.status==='bound'&&win.sequences.every(s=>s.arrivals===1&&s.finalCount===1&&!s.oldOpened)
   ?{burned,winners:win.sequences}:null;
 };
 if(consumeCapacity){
  if(ctx.handMax-ctx.hand.length!==1||!primaryArrivals.length||primaryArrivals.some(s=>s.count!==1)
   ||new Set(primaryArrivals.map(s=>s.entityId)).size!==primaryArrivals.length
   ||triggers&&initialChest)
   return unknown('consume-payment-capacity-envelope-unbound');
  const chest=lastSlotChest();if(!chest)return unknown('consume-payment-capacity-chest-counter-unbound');
  const chestSequence=chest.burned;
  return {status:'bound',join:{enabled:true,schema:'consume-payment-join/v1',cost,primary:0,bountyCount:0,
   bountySources:b.sources,chestSources:c.sources,capacityIndependent:false,scope:'consume-capacity',
   primaryArrivalsMax:primaryArrivals,totalArrivals:1,forecast:'complete-injected-SDK-timings/component-lower-bound',
   allocations:[...(requested?[{primaryArrivals:[],bountyCount:1,chestSequence}]:[]),
    ...chest.winners.map(s=>({primaryArrivals:[],bountyCount:0,chestSequence:s})),
    ...primaryArrivals.map(s=>({primaryArrivals:[s],bountyCount:0,chestSequence}))]}};
 }
 // With one free slot and no opening/primary hand change, exactly one source
 // owns the arrival. Complete Chest orders retain each real source/countdown.
 // source quotas contingent; only their common successful-arrival count may
 // enter growth. No random identity or spendable projected card is created.
 if(primary===0&&handAfterCount===ctx.hand.length&&ctx.handMax-ctx.hand.length===1
  &&!initialChest&&triggers>0&&requested>0){
  const chest=lastSlotChest();if(!chest)return unknown('consume-payment-capacity-order-unobserved');
  const allocations=[{bountyCount:1,chestSequence:chest.burned},...chest.winners.map(s=>({bountyCount:0,chestSequence:s}))];
  return {status:'bound',join:{
   enabled:true,schema:'consume-payment-join/v1',cost,primary:0,bountyCount:0,bountySources:b.sources,chestSources:c.sources,
   capacityIndependent:false,scope:'payment-only',handBeforeCount:ctx.hand.length,handAfterCount,
   forecast:'complete-capacity-outcomes/component-lower-bound',totalArrivals:1,allocations}};
 }
 if(advances.length>1){
  if(primary&&ctx.handMax-ctx.hand.length===1&&!initialChest)return unknown('consume-payment-capacity-order-unobserved');
  if(primary||handAfterCount==null)return unknown('consume-payment-chest-sequence-unbound');
  for(const size of sizes){
   if(!Number.isSafeInteger(size)||size<0||size>ctx.handMax)return unknown('consume-payment-hand-capacity-unbound');
   if(ctx.handMax-size>=requested+triggers)continue;
   const base=sequence.enumerate({initialChest,handSize:size,handMax:ctx.handMax,sources:c.sources}),
    reserved=sequence.enumerate({initialChest,handSize:size+requested,handMax:ctx.handMax,sources:c.sources}),
    resourceSet=r=>r.sequences?.map(({handSize,...rest})=>rest);
   if(base.status!=='bound'||reserved.status!=='bound'||!equal(resourceSet(base),resourceSet(reserved)))
    return unknown('consume-payment-capacity-order-unobserved');
  }
  return {status:'bound',join:{enabled:true,schema:'consume-payment-join/v1',cost,primary:0,bountyCount:requested,
   bountySources:b.sources,chestSources:c.sources,capacityIndependent:true,scope:'payment-only',handBeforeCount:ctx.hand.length,
   handAfterCount,chestSourceOrders:'complete-current-source-orders; capacity-independent-bounty-reservation'}};
 }
 for(const size of sizes){
  if(!Number.isSafeInteger(size)||size<0||size>ctx.handMax)return unknown('consume-payment-hand-capacity-unbound');
  const room=ctx.handMax-size,bountyCount=Math.min(requested,room),
   base=sequence.run({initialChest,handSize:size,handMax:ctx.handMax,triggers,advance:advances[0]??1}),
   reserved=sequence.run({initialChest,handSize:size+primary+bountyCount,handMax:ctx.handMax,triggers,advance:advances[0]??1});
  if(base.status!=='bound'||reserved.status!=='bound'||!equal(signature(base),signature(reserved))
   ||Math.min(requested,Math.max(0,room-primary-(base.handSize-size)))!==bountyCount)
   return unknown('consume-payment-capacity-order-unobserved');
  quotas.push({bountyCount,chest:signature(base)});
 }
 if(quotas.some(q=>!equal(q,quotas[0])))return unknown('consume-payment-capacity-order-unobserved');
 const bountyCount=quotas[0].bountyCount;
 return {status:'bound',join:{enabled:true,schema:'consume-payment-join/v1',cost,primary,bountyCount,
  bountySources:b.sources,chestSources:c.sources,capacityIndependent:true,
  ...(handAfterCount!=null?{scope:'payment-only',handBeforeCount:ctx.hand.length,handAfterCount}:{})}};
}
function descriptor(action){return action?.consumeActivationExpected?.paymentJoin??action?.paymentJoinExpected
 ??action?.spendBountyExpected?.paymentJoin??action?.spendChestExpected?.paymentJoin??physicalPrimary(action)?.expected.physicalResourceJoin;}
function stockProjected(ctx,e,join){return join?.scope==='stock-primary'&&e?.projectionOnly===true&&e.tags?.PREMIUM===1
 &&e.tags.CONTROLLER===join.primarySource.expected.owner&&ctx.flags?.tripleObservationRequired?.sourceId===join.primarySource.entityId
 &&ctx.flags?.stockAcquisitionMerges?.some(m=>m.goldenId===e.id&&m.expected.goldenCardId===e.cardId);}
function stockBaseHand(ctx,join){return (ctx.hand||[]).filter(e=>!stockProjected(ctx,e,join));}
function heroArrivalKind(expected){
 if(expected?.policy!=='arrival')return null;
 const rule=_reqHeroChoiceOpener().ARRIVAL_RULES[expected.kind];
 if(rule?.type==='SPELL'&&(rule.cardId||rule.tavern))return 'hero-spell';
 if(rule?.type==='MINION'&&!expected.target)return 'hero-minion';
 return null;
}
const heroPrimary=primary=>primary?.kind==='hero-spell'||primary?.kind==='hero-minion';
function primaryForAction(ctx,action,cardFor){
 const expected=action?.heroChoiceExpected,kind=action?.kind==='heroPower'?heroArrivalKind(expected):null;
 if(kind){
  const source=ctx.heroPowers?.find(p=>p.id===action.entityId),
   fresh=_reqHeroChoiceOpener().inspect(ctx,source,cardFor,{targetId:action.target??null});
  if(fresh&&equal(fresh,expected))return {kind,entityId:expected.sourceEntityId,cardId:expected.sourceCardId,
   creatorId:expected.sourceEntityId,count:expected.pendingCount,expected};
 }
 const stock=action?.tavernStealExpected;
 if(action?.kind==='activate'&&stock?.mayMerge&&equal(stock,require('./tavern-steal').inspect(ctx,action.entityId,cardFor)))
  return {kind:'stock',entityId:stock.sourceEntityId,cardId:stock.sourceCardId,count:stock.count,expected:stock};
 const replay=action?.battlecryReplayExpected;
 if(replay?.mode==='resource-battlecry-replay'){
  const api=_reqBattlecryResource(),fresh=api.inspect(ctx,action.entityId,action.target,cardFor);
  if(fresh&&equal(fresh,replay))return {kind:'resource-replay',entityId:replay.sourceEntityId,cardId:replay.sourceCardId,
   creatorId:replay.generationSourceEntityId,count:replay.arrivals};
 }
 for(const [field,module,kind]of [['knownSpellPayoutExpected','./activation-spell-payout','known-spell'],
  ['bloodGemPayoutExpected','./activation-gem-payout','gem']]){
  const e=action?.[field],api=require(module);
  if(!e||action.kind!=='activate'||!api.IDS.has(action.cardId)||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId)continue;
  const r=api.inspect(ctx,ctx.board.find(s=>s.id===action.entityId),cardFor);
  if(r.status==='known'&&equal(r.expected,e))return {kind,entityId:e.sourceEntityId,cardId:e.sourceCardId,count:e.arrivals};
 }
 return null;
}
const withPrimary=(join,primary,ctx,handAfterCount)=>({...join,scope:'known-primary',primarySource:primary,
 handBeforeCount:ctx.hand.length,handAfterCount});
function planPrimary(ctx,cost,primary,cardFor,{handAfterCount=ctx.hand.length}={}){
 if(primary.kind==='stock'){
  const r=plan(ctx,cost,[{entityId:primary.entityId,count:primary.count}],cardFor,{handAfterCount:ctx.hand.length});
  if(r.status!=='bound'||!r.join.enabled)return r;
  const j=r.join,active=j.chestSources.filter(s=>s.triggers),advances=[...new Set(active.map(s=>s.advance))],
   boxes=ctx.hand.filter(e=>e.cardId===_reqSpendChest().CHEST),
   old=boxes.length===1?_reqSpendChest().currentChest(boxes[0],ctx,cardFor):null,
   sequence=_reqChestSequence().run({initialChest:old,handSize:ctx.hand.length,handMax:ctx.handMax,
    triggers:active.reduce((n,s)=>n+s.triggers,0),advance:advances[0]??1});
  if(sequence.status!=='bound'||sequence.oldOpened||sequence.events.some(e=>e.kind==='open'))
   return {status:'unmodeled',reason:'stock-payment-opening-minion-identity-unobserved'};
  const requested=j.bountySources.reduce((n,s)=>n+s.quantity,0),spells=[...Array(requested).fill(null),
   ...Array(sequence.arrivals).fill(_reqSpendChest().CHEST)];
  if(!j.capacityIndependent||j.bountyCount!==requested||ctx.hand.length+primary.count+spells.length>ctx.handMax)
   return {status:'unmodeled',reason:'stock-payment-merge-capacity-order-unmodeled'};
  return {status:'bound',join:{...j,scope:'stock-primary',primarySource:primary,
   handBeforeCount:ctx.hand.length,handAfterCount:null,stockPaymentSpellIds:spells}};
 }
 const quotas=[{entityId:primary.creatorId??primary.entityId,count:primary.count}],r=plan(ctx,cost,quotas,cardFor,{handAfterCount}),
  chest=_reqSpendChest(),held=ctx.hand.filter(e=>e.cardId===chest.CHEST),old=held.length===1?chest.currentChest(held[0],ctx,cardFor):null,
  heroChest=heroPrimary(primary)&&old?chest.inspect(ctx,cost,cardFor):null,
  opens=heroChest?.status==='bound'&&heroChest.sources.reduce((n,s)=>n+s.triggers*s.advance,0)>=old.remaining;
 if(r.status==='bound'&&!opens)return {status:'bound',join:r.join.enabled?withPrimary(r.join,primary,ctx,handAfterCount):r.join};
 // An old box and its golden reward occupy the same slot. Let the pinned
 // opening order compose with the other arrivals, including a full hand.
 if(handAfterCount!==ctx.hand.length||!Number.isSafeInteger(primary.count)||primary.count<1&&!opens)return r;
 let capacity;
 if(primary.count===1&&ctx.handMax-ctx.hand.length===1&&!held.length)
  capacity=plan(ctx,cost,quotas,cardFor,{consumeCapacity:true});
 else {
  if(held.length>1||held.length&&!old)return r;
  const b=_reqSpendBounty().inspect(ctx,cost,cardFor),c=heroChest??chest.inspect(ctx,cost,cardFor);
  if(!['bound','none'].includes(b.status)||!['bound','none'].includes(c.status)
   ||r.status!=='bound'&&!['consume-payment-capacity-order-unobserved','consume-payment-chest-sequence-unbound'].includes(r.reason))return r;
  capacity=require('./consume-payment-capacity').sequenceSchedules(ctx,{cost,primary:quotas,bountySources:b.sources,chestSources:c.sources,
   heldChest:old,timelines:[{order:[],timeline:[null,...Array(primary.count).fill(quotas[0].entityId)]}]});
 }
 return capacity.status==='bound'?{status:'bound',join:{...withPrimary(capacity.join,primary,ctx,handAfterCount),
  variablePrimaryCount:true}}:opens?capacity:r;
}
function bound(ctx,action,cardFor){const e=action?.consumeActivationExpected,j=descriptor(action);if(!j?.enabled)return null;
 if(j.scope==='physical-played-resource'){
  const primary=physicalPrimary(action);
  const expected=primary.key==='bountyPayoutExpected'
   ?require('./bounty-supply').inspect(ctx,ctx.hand.find(e=>e.id===action.entityId),cardFor)
   :_reqBattlecryResource().inspectPlay(ctx,action.entityId,cardFor);
  return expected&&equal(expected,primary.expected)&&equal(expected.physicalResourceJoin,j)?j:null;
 }
 if(['known-primary','stock-primary'].includes(j.scope)){
  const primary=primaryForAction(ctx,action,cardFor);if(!primary||!equal(primary,j.primarySource))return null;
  const r=planPrimary(ctx,j.cost,primary,cardFor,{handAfterCount:j.handAfterCount});
  const expected=r.status==='bound'?r.join:null;
  return expected&&equal(expected,j)?expected:null;
 }
 if(['scheduled-bounty-arrivals','scheduled-payment-arrivals'].includes(j.mode)){
  if(!e)return null;
  const r=require('./consume-payment-capacity').scheduledContract(ctx,e.sourceEntityId,e.cost,cardFor);
  return r.status==='bound'&&equal(r.join,j)?r.join:null;
 }
 const r=plan(ctx,e?.cost??j.cost,j.scope==='consume-capacity'?j.primaryArrivalsMax:e?.arrivals??[],cardFor,
  j.scope==='payment-only'?{handAfterCount:j.handAfterCount}:j.scope==='consume-capacity'?{consumeCapacity:true}:{});
 return r.status==='bound'&&equal(r.join,j)?r.join:null;
}
function prepare(ctx,draft,candidate,cardFor){
 if(candidate.action?.consumeActivationExpected||candidate.cost===0)return candidate;
 const primary=primaryForAction(ctx,candidate.action,cardFor);
 if(primary){
  const r=planPrimary(ctx,candidate.cost,primary,cardFor,{handAfterCount:draft.hand.length});
  return r.status==='bound'&&r.join.enabled?{...candidate,action:{...candidate.action,paymentJoinExpected:r.join}}:candidate;
 }
 const bounty=_reqSpendBounty(),chest=_reqSpendChest();
 if(!ctx.board.some(e=>bounty.IDS.has(e.cardId))||!ctx.board.some(e=>chest.IDS.has(e.cardId)))return candidate;
 // Before/after occupancy and either producer order must agree. Do not choose
 // a reward order merely because the current planner applies one module first.
 const r=plan(ctx,candidate.cost,[],cardFor,{handAfterCount:draft.hand.length});
 return r.status==='bound'&&r.join.enabled?{...candidate,action:{...candidate.action,paymentJoinExpected:r.join}}:candidate;
}
// Capacity is a primary-output fact, not a veto on the other effects of a
// legal spend. Consumers share this descriptor instead of per-card exceptions.
function zeroArrivalSpellUse(action,node,cost){
 if(!Number.isSafeInteger(node.handMax)||node.handMax<1||node.hand?.length!==node.handMax)return false;
 const payout=action.knownSpellPayoutExpected,hero=action.heroChoiceExpected,replay=action.battlecryReplayExpected;
 let source,requested,burned,handCount;
 if(action.kind==='activate'&&payout?.arrivals===0){source=payout;requested=payout.count;burned=payout.burned;handCount=payout.handBefore?.length;}
 else if(action.kind==='heroPower'&&hero?.zeroArrivalUse&&hero.policy==='arrival'&&hero.target==null&&hero.pendingCount===0
  &&_reqHeroChoiceOpener().ARRIVAL_RULES[hero.kind]?.type==='SPELL'){
  source=hero;requested=hero.requestedCount;burned=hero.burnedCount;handCount=hero.handCount;
 }else if(require('./battlecry-replay-actor').matchesAction(action)&&replay?.mode==='resource-battlecry-replay'
  &&replay.zeroArrivalUse&&replay.arrivals===0&&['SPELL','BATTLEGROUND_SPELL'].includes(require('../data/card-catalog.json').records[replay.generatedCardId]?.printed.type)){
  source=replay;requested=replay.requested;burned=replay.burned;handCount=replay.handBefore?.length;
 }
 return !!source&&source.sourceEntityId===action.entityId&&source.sourceCardId===action.cardId
  &&source.cost===cost&&source.owner===node.playerId&&source.handMax===node.handMax
  &&handCount===node.handMax&&Number.isSafeInteger(requested)&&requested>0&&burned===requested;
}
function heroArrivalOpportunity(draft,primary=null){
 return draft.flags?.conditionedOpportunityObservationRequired?.entries.find(e=>e.kind==='hero-choice-open-option'
  &&heroArrivalKind(e.expected)&&(!primary||equal(e.expected,primary.expected)));
}
function admitsHeroArrivalOpportunity(draft,join){
 return join?.scope==='known-primary'&&heroPrimary(join.primarySource)
  &&draft.flags?.conditionedOpportunityObservationRequired?.entries.length===1&&!!heroArrivalOpportunity(draft,join.primarySource);
}
function primaryReserved(draft){return draft.flags?.consumePayoutObservationRequired?.expected?.arrivals.reduce((n,s)=>n+s.count,0)
 ??draft.flags?.knownSpellPayoutObservationRequired?.expected?.arrivals??draft.flags?.gemPayoutObservationRequired?.expected?.arrivals
 ??heroArrivalOpportunity(draft)?.pendingCount??0;}
function openedId(action){return action.spendChestExpected?.oldOpened?action.spendChestExpected.chestBefore?.entityId:null;}
function projectionAllocation(join,candidate){
 const selected=join?.variablePrimaryCount?candidate.paymentAllocationChoice:candidate.consumeOutcomeChoice;
 return (join?.variableArrivalCount||join?.variablePrimaryCount)&&selected?join.allocations.find(a=>equal(a,selected))??null:null;
}
function selectPrimary(expected,allocation){
 if(!expected?.paymentCapacityDependent||!allocation)return expected;
 const arrivals=allocation.primaryArrivals.reduce((n,s)=>n+s.count,0),out={...expected,arrivals};
 if(expected.overflow!=null){
  out.overflow=expected.count-arrivals;
  if(expected.overflowTarget)out.overflowTarget={...expected.overflowTarget,
   attack:out.overflow*expected.overflowRepeats.count*expected.bloodGemStats.attack,
   health:out.overflow*expected.overflowRepeats.count*expected.bloodGemStats.health};
  if(expected.overflowCallbacks)out.overflowCallbacks={...expected.overflowCallbacks,
   sources:expected.overflowCallbacks.sources.map(s=>{const recipientHooks=s.entityId===out.overflowTarget.entityId?out.overflow*expected.overflowRepeats.count:0;
    return {...s,generatedHooks:out.overflow,recipientHooks,callbacks:out.overflow+recipientHooks};})};
 }else {out.burned=expected.physicalResourceJoin?null:(expected.requested??expected.count)-arrivals;if(expected.rewardCount!=null)out.rewardCount=arrivals;}
 if(expected.physicalResourceJoin&&expected.jointReward)out.jointReward={...expected.jointReward,
  totalArrivals:arrivals+allocation.rewardArrivals,outcomes:[{primaryArrivals:arrivals,rewardArrivals:allocation.rewardArrivals}]};
 return out;
}
function projectPrimary(draft,candidate,join,{node,cards}={}){
 const selected=projectionAllocation(join,candidate);
 if(join?.variablePrimaryCount){
  if(!selected)return false;
  if(heroPrimary(join.primarySource)){
   const entry=heroArrivalOpportunity(draft,join.primarySource);if(!entry)return false;
   if(join.sdkOpenedChestId)draft.hand=draft.hand.filter(e=>e.id!==join.sdkOpenedChestId);
   const pending=draft.flags.conditionedOpportunityObservationRequired;
   draft.flags={...draft.flags,conditionedOpportunityObservationRequired:{...pending,
    entries:pending.entries.map(e=>e===entry?_reqHeroChoiceOpener().paymentEntry(e,join,selected):e)}};
   return true;
  }
  const key=draft.flags?.gemPayoutObservationRequired?'gemPayoutObservationRequired':
    draft.flags?.bountyPayoutObservationRequired?.expected.physicalResourceJoin?'bountyPayoutObservationRequired':'knownSpellPayoutObservationRequired',
   old=draft.flags?.[key]?.expected,e=selectPrimary(old,selected);
  if(!old?.paymentCapacityDependent||old.sourceEntityId!==join.primarySource.entityId)return false;
  if(join.sdkOpenedChestId)draft.hand=draft.hand.filter(e=>e.id!==join.sdkOpenedChestId);
  draft.flags={...draft.flags,[key]:{...draft.flags[key],...(key==='gemPayoutObservationRequired'?{arrivals:e.arrivals,overflow:e.overflow}:{}),expected:e}};
  if(join.protectedSpawns?.length)draft.flags.protectedHandSpawnObservationRequired={
   reservedSlots:selected.protectedArrivals,concurrentReservedSlots:e.jointReward?.totalArrivals??e.arrivals,
   contested:selected.protectedArrivals>0&&selected.protectedArrivals<join.protectedSpawns.length,
  };
  if(e.physicalResourceJoin&&e.jointReward&&draft.flags.tripleRewardProjection?.rewardValueOwner==='known-spell-payout')
   draft.flags.tripleRewardProjection={...draft.flags.tripleRewardProjection,jointArrivalCount:e.jointReward.totalArrivals};
 }
 const payout=draft.flags?.gemPayoutObservationRequired?.expected;
 if(candidate.action.bloodGemPayoutExpected&&payout)return require('./activation-gem-payout').projectOverflow(draft,payout,
  {cards,random:node?.activationNativeRandom,skip:node?.activationNativeSkip===true});
 return true;
}
function sdkArrivalCount(candidate){
 const expected=candidate.action?.consumeActivationExpected,selected=projectionAllocation(expected?.paymentJoin,candidate);
 return selected?selected.totalArrivals:expected?.sdkPaymentArrivals??0;
}
function commonArrivalAdjustment(before,draft,candidate,cardFor){
 const j=bound(before,candidate.action,cardFor),b=draft.flags?.bountyPayoutObservationRequired?.expected,
  c=draft.flags?.chestPayoutObservationRequired?.expected,selected=projectionAllocation(j,candidate);
 if(j?.scope==='physical-played-resource')return selected?.protectedArrivals??0;
 return j?.allocations&&(!j.bountySources.length||equal(j,b?.paymentJoin))&&(!j.chestSources.length||equal(j,c?.paymentJoin))
  ?(selected?.totalArrivals??j.totalArrivals??0)-(b?.arrivals??0)-(c?.arrivals??0)
   -(j.variablePrimaryCount?primaryReserved(draft):0):0;
}
function isPrimaryResourceArrival(action,before,after,row,creatorId){
 const kind=descriptor(action)?.primarySource?.kind;
 if(kind==='hero-spell')
  return _reqHeroChoiceOpener().heroSpellArrivalCreator(action,before,after,row)!=null;
 if(kind==='hero-minion'){
  const merged=action.resolvedHeroMinionAcquisition;
  return merged?merged.incomingIds.includes(row.id)||merged.goldenIds.includes(row.id)
   :_reqHeroChoiceOpener().heroMinionArrivalCreator(action,before,after,row)!=null;
 }
 const expected=action.battlecryReplayExpected;
 return expected?.bloodGemCopies
  ?_reqBattlecryResource().gemArrivalCreator(expected,before.battlecryReplayProof,after.battlecryReplayProof,row)!=null
  :row.creator===creatorId;
}
// A replaced entity contributes a Chest result without adding a hand ID.
function inPlacePaymentOpening(action,before,after){
 const e=action.spendChestExpected,p=before.spendChestProof,q=after.spendChestProof,oldId=e?.chestBefore?.entityId;
 if(oldId==null||!p||!q)return null;
 const old=p.chests.find(row=>row.id===oldId&&row.definitionBound&&row.tags.ZONE==='HAND'),
  row=q.hand.find(row=>row.id===oldId&&row.typedGolden),
  mark=_reqSpendChest().observedInPlaceOpening(row,e.owner,p.watermark,q.watermark);
 if(!mark||old?.tags.ZONE_POSITION!==mark.slot)return null;
 const actor=mark.causes.find(cause=>cause.entityId===action.entityId&&cause.cardId===action.cardId),
  producer=actor??mark.causes.find(cause=>e.sources.some(s=>s.triggers>0&&s.entityId===cause.entityId&&s.cardId===cause.cardId));
 return producer&&producer.line>p.watermark&&Array.isArray(q.openFrameIds)&&!q.openFrameIds.includes(producer.frameId)?{row,mark}:null;
}
function observedHeroChestOpening(action,before,after,oldId,opening){
 const hero=_reqHeroChoiceOpener(),scopeFor=descriptor(action)?.primarySource?.kind==='hero-minion'
  ?hero.heroMinionPowerScope:hero.heroSpellPowerScope,
  scope=scopeFor(action.heroChoiceExpected,before.heroChoiceProof,after.heroChoiceProof),
  proof=after.spendChestProof;
 if(!scope||!proof)return false;
 const {root}=scope,inPower=event=>inPowerWindow(root,event),
  old=proof.chests.find(row=>row.id===oldId),
  departure=old?.zoneTransitions?.find(event=>event.cardId===old.cardId&&event.from==='HAND'
   &&['GRAVEYARD','REMOVEDFROMGAME','SETASIDE'].includes(event.to)&&inPower(event));
 if(opening?.row.id===oldId)return inPower(opening.mark)&&opening.mark.closedLine<=root.completedAtSource.line;
 return !!departure&&proof.hand.some(row=>row.typedGolden&&row.tags.CREATOR===oldId
  &&row.zoneTransitions?.some(event=>event.cardId===row.cardId&&event.to==='HAND'&&event.line>departure.line&&inPower(event)));
}
function inPowerWindow(root,event){
 return event.channel==='PowerTaskList'&&event.line>root.line&&event.line<=root.completedAtSource.line
  &&event.causes?.some(frame=>frame.frameId===root.frameId);
}
function chestSequenceMatches(seq,before,after){
 const created=seq.tokens.filter(t=>t.kind==='chest'&&t.entityId==null);
 if(!created.length)return true;
 const seen=new Set(before.spendChestProof?.existingIds||[]),actual=after.spendChestProof?.chests.filter(r=>!seen.has(r.id))||[];
 return created.every(token=>token.createdBy==null||actual.some(r=>r.tags.CREATOR===token.createdBy
  &&(token.openedAt!=null?r.definitionBound&&r.tags.ZONE!=='HAND':r.tags.ZONE==='HAND'&&r.chest?.remaining===token.remaining)));
}
const chestSequenceFields=['operation','arrivals','burned','oldOpened','finalCount','finalResources','chestAfter','newChestRemaining'];
function withChestSequence(expected,sequence){
 return {...expected,...Object.fromEntries(chestSequenceFields.map(k=>[k,sequence[k]])),sequence};
}
function mergedHeroChestReceipt(action,before,after,join,merged,bounty,chest,opening){
 const e=action.spendChestExpected,p=before.spendChestProof,q=after.spendChestProof,
  scope=_reqHeroChoiceOpener().heroMinionPowerScope(action.heroChoiceExpected,before.heroChoiceProof,after.heroChoiceProof);
 if(!scope||!p||!q)return null;
 const {root}=scope,original=new Set(before.handCards.map(r=>r.id)),
  settled=new Set(after.handCards.map(r=>r.id)),minions=new Set([...merged.incomingIds,...merged.goldenIds,...merged.consumedIds]),
  relevant=[...after.heroChoiceProof.generatedAcquisition.rows.filter(r=>minions.has(r.id)),
   ...(after.spendBountyProof?.hand||[]).filter(r=>bounty.some(n=>n.id===r.id)),
   ...q.chests.filter(r=>r.id===e.chestBefore?.entityId||!p.existingIds.includes(r.id)),
   ...q.hand.filter(r=>r.cardId!==_reqSpendChest().CHEST&&chest.some(n=>n.id===r.id))],
  changes=relevant.flatMap(row=>(row.zoneTransitions||[]).filter(z=>z.cardId===row.cardId
   &&(z.from==='HAND')!==(z.to==='HAND')&&inPowerWindow(root,z))
   .map(z=>({entityId:row.id,cardId:row.cardId,line:z.line,enter:z.to==='HAND'}))).sort((a,b)=>a.line-b.line);
 const hand=new Set(original),events=[];
 for(const change of changes){
  if(change.enter){
   if(hand.has(change.entityId)||hand.size===e.handMax)return null;
   hand.add(change.entityId);
  }else if(!hand.delete(change.entityId))return null;
  events.push({...change,handSize:hand.size});
 }
 if(hand.size!==settled.size||[...hand].some(id=>!settled.has(id)))return null;
 const prove=(row,enter)=>{
   const event=changes.find(z=>z.entityId===row.id&&z.enter===enter);
   return event?{line:event.line,targetFrameId:root.frameId}:null;
  },
  attribution={arrival:r=>prove(r,true),departure:r=>prove(r,false),
   transform:r=>r.id===opening?.row.id&&inPowerWindow(root,opening.mark)&&opening.mark.closedLine<=root.completedAtSource.line},
  onlyChest={...q,hand:q.hand.filter(r=>original.has(r.id)||chest.some(n=>n.id===r.id))},
  cancelled=new Set(merged.consumedIds),base={...e,handAfterBase:e.handAfterBase.filter(r=>!cancelled.has(r.id))},
  verifySequence=_reqSpendChest().verifySequence,
  matches=seq=>seq.finalCount===chest.length&&verifySequence(withChestSequence(base,seq),p,onlyChest,{attribution});
 let sequence=join.allocations?.map(a=>a.chestSequence).find(matches)??(matches(e.sequence)?e.sequence:null);
 if(!sequence){
  // Generate only the token lineage here, with room for new boxes. The
  // independent physical HAND trace above proves that each actual birth fit.
  const rules=_reqChestSequence().enumerate({initialChest:e.chestBefore,handSize:e.chestBefore?1:0,handMax:e.handMax,sources:e.sources});
  sequence=rules.sequences?.find(matches);
 }
 return sequence?{sequence:{...sequence,handSize:hand.size},events}:null;
}
function resolveHeroMinion(action,before,after,j){
 const hero=_reqHeroChoiceOpener(),e=action.heroChoiceExpected,b=action.spendBountyExpected,c=action.spendChestExpected,
  oldChest=j.sdkOpenedChestId??null,opening=inPlacePaymentOpening(action,before,after);
 if(j.bountySources.length&&!equal(j,b?.paymentJoin)||j.chestSources.length&&!equal(j,c?.paymentJoin)
  ||oldChest!=null&&!observedHeroChestOpening(action,before,after,oldChest,opening))return null;
 const old=new Set(before.handCards.map(r=>r.id)),added=after.handCards.filter(r=>!old.has(r.id)),
  bountySources=new Set(j.bountySources.map(s=>s.entityId)),chestSources=new Set(j.chestSources.map(s=>s.entityId));
 if(oldChest!=null)chestSources.add(oldChest);
 if(j.sequentialChest)for(const row of after.spendChestProof?.chests||[])
  if(!before.spendChestProof?.existingIds.includes(row.id))chestSources.add(row.id);
 const bounty=added.filter(row=>bountySources.has(row.creator)&&after.spendBountyProof?.hand.some(r=>r.id===row.id&&r.bountyBound)),
  chest=added.filter(row=>chestSources.has(row.creator));
 if(opening)chest.push(opening.row);
 const sideIds=new Set([...bounty,...chest].map(r=>r.id));
 const merged=hero.heroMinionAcquisition(action,before,after,{sideIds,removedEntityId:oldChest});
 const primary=added.filter(r=>!sideIds.has(r.id)),bn=bounty.length,cn=chest.length,pn=merged?.generatedCount??primary.length;
 if(bn+cn!==sideIds.size||bn>(b?.requested??0)||(!merged&&primary.some(r=>hero.heroMinionArrivalCreator(action,before,after,r)==null)))return null;
 const allocation=j.allocations?.find(a=>a.bountyCount===bn&&a.chestSequence.finalCount===cn
  &&chestSequenceMatches(a.chestSequence,before,after)&&a.primaryArrivals.reduce((n,s)=>n+s.count,0)===pn),
  predicted=j.allocations?!!allocation:pn===e.pendingCount&&bn===(b?.arrivals??0)&&cn===(c?.finalCount??0);
 if(!predicted&&!merged)return null;
 const actual=merged&&c?mergedHeroChestReceipt(action,before,after,j,merged,bounty,chest,opening):null;
 if(merged&&c&&!actual)return null;
 const seq=actual?.sequence??allocation?.chestSequence,consumed=new Set(merged?.consumedIds),
  base=e=>e.handAfterBase.filter(r=>!consumed.has(r.id));
 return {...action,resolvedPaymentAllocation:allocation,...(merged?{resolvedHeroMinionAcquisition:merged}:{}),
  ...(actual?{resolvedHeroChestCapacity:actual.events}:{}),
  heroChoiceExpected:{...e,pendingCount:pn,burnedCount:e.requestedCount-pn},
  ...(b?{spendBountyExpected:{...b,handAfterBase:base(b),arrivals:bn,burned:b.requested-bn}}:{}),
  ...(c?{spendChestExpected:{...(seq?withChestSequence(c,seq):c),handAfterBase:base(c)}}:{})};
}
function resolve(action,before,after){
 const j=descriptor(action);
 if(j?.primarySource?.kind==='hero-minion')return resolveHeroMinion(action,before,after,j);
 if(!j?.allocations)return action;
 if(j.scope==='physical-played-resource'){
  const close=protectedPhysicalCloseView(action,before,after),
   resolved=close&&resolvePhysicalResources(action,before,close.after);
  if(resolved?.resolvedProtectedMerge){
   closedPhysicalViews.set(resolved,close);
   return resolved;
  }
  return resolvePhysicalResources(action,before,after);
 }
 const opening=inPlacePaymentOpening(action,before,after);
 if(j.primarySource?.kind==='hero-spell'&&j.sdkOpenedChestId&&!observedHeroChestOpening(action,before,after,j.sdkOpenedChestId,opening))return null;
 const b=action.spendBountyExpected,c=action.spendChestExpected,e=action.consumeActivationExpected;
 if(j.bountySources.length&&(!b||!equal(j,b.paymentJoin))||j.chestSources.length&&(!c||!equal(j,c.paymentJoin)))return null;
 const old=new Set([...(before.handCards||[]),...(b?.handAfterBase||[]),...(c?.handAfterBase||[])].map(r=>r.id)),
  added=(after.handCards||[]).filter(r=>!old.has(r.id)),
  bs=new Set(j.bountySources.map(s=>s.entityId)),cs=new Set([...j.chestSources.map(s=>s.entityId),
   ...(j.sdkOpenedChestId?[j.sdkOpenedChestId]:[]),
   ...(j.sequentialChest?(after.spendChestProof?.chests||[]).filter(r=>!before.spendChestProof?.existingIds.includes(r.id)).map(r=>r.id):[])]),
  ps=new Set(j.primaryArrivalsMax?.map(s=>s.entityId)||[]),
  bn=added.filter(r=>bs.has(r.creator)).length,newChestRows=added.filter(r=>cs.has(r.creator)).length,
  cn=newChestRows+Number(!!opening),
  primaryRows=added.filter(r=>j.scope==='known-primary'&&(action.battlecryReplayExpected?.bloodGemCopies||j.primarySource?.kind==='hero-spell')
   ?isPrimaryResourceArrival(action,before,after,r,j.primarySource.creatorId)
   :ps.has(r.creator)||j.scope==='consume-capacity'&&r.creator===action.entityId),pn=primaryRows.length,
  primarySources=primaryRows.map(row=>{
   const p=before.consumeActivationProof,q=after.consumeActivationProof,raw=q?.arrival?.hand.find(r=>r.id===row.id);
   return e&&p?.arrival&&q?.arrival&&raw?require('./consume-activation').arrivalSource({...e,arrivals:j.primaryArrivalsMax},p,q,raw):null;
  }),
  allocation=j.allocations.find(a=>a.bountyCount===bn&&a.chestSequence.finalCount===cn&&(!opening||a.chestSequence.oldOpened)
   &&chestSequenceMatches(a.chestSequence,before,after)
   &&(!j.variablePrimaryCount||a.primaryArrivals.reduce((n,s)=>n+s.count,0)===pn)
   &&(j.scope!=='consume-capacity'||a.primaryArrivals.reduce((n,s)=>n+s.count,0)===pn
    &&primarySources.every(id=>id!=null)&&a.primaryArrivals.every(s=>primarySources.filter(id=>id===s.entityId).length===s.count)));
 if(!allocation||bn+newChestRows+pn!==added.length)return null;
 const seq=allocation.chestSequence;
 const receipt=j.scope==='consume-capacity'&&e?.receiptOutcomes.find(r=>equal(r.allocation,allocation));
 if(j.scope==='consume-capacity'&&!receipt)return null;
 const hero=j.primarySource?.kind==='hero-spell'&&action.heroChoiceExpected;
 return {...action,...(j.variablePrimaryCount?{resolvedPaymentAllocation:allocation,...Object.fromEntries(['knownSpellPayoutExpected','bloodGemPayoutExpected','battlecryReplayExpected']
  .filter(key=>action[key]).map(key=>[key,selectPrimary(action[key],allocation)]))}:{}),
  ...(hero&&j.variablePrimaryCount?{heroChoiceExpected:{...hero,pendingCount:pn,burnedCount:hero.requestedCount-pn}}:{}),
  ...(b?{spendBountyExpected:{...b,arrivals:bn,burned:b.requested-bn}}:{}),...(c?{spendChestExpected:{...c,
  ...Object.fromEntries(['operation','arrivals','burned','oldOpened','finalCount','finalResources','chestAfter','newChestRemaining'].map(k=>[k,seq[k]])),sequence:seq}}:{}),
  ...(receipt?{consumeActivationExpected:{...e,arrivals:receipt.arrivals,afterHashes:receipt.afterHashes,
   ...(j.variableArrivalCount?{sdkPaymentArrivals:allocation.totalArrivals,resolvedAllocation:allocation}:{})}}:{})};
}
// The played-resource verifier owns counters and births. A zero-arrival record
// settles only its counter; it never claims a generated or burned card.
function physicalPlayedResourceLabels(action,before,after){
 const primary=physicalPrimary(action).expected;
 const sources=require('./played-minion-resource').dueRewards(action.playedCardGrowthExpected?.sources??[]),delivered=new Map(),settled=new Set(),
  original=new Set((before.handCards||[]).map(r=>r.id));
 for(const record of action.playedMinionResourceReceipt?.records||[]){
  const source=sources.find(p=>p.entityId===record.sourceEntityId&&p.cardId===record.sourceCardId
   &&equal(p.before,record.before)&&p.rewardTier===record.rewardTier);
  if(!source||!equal(record.context,primary.context)
   ||!equal(record.action,{kind:action.kind,entityId:action.entityId,cardId:action.cardId}))continue;
  settled.add(record.sourceEntityId);
  if(record.rewardObserved!==true)continue;
  for(const arrival of record.arrivals||[]){
   const row=(after.handCards||[]).find(r=>r.id===arrival.entityId&&r.cardId===arrival.cardId);
   if(row&&!original.has(row.id)&&row.creator===record.sourceEntityId&&row.controller===primary.owner&&row.zone==='HAND')delivered.set(row.id,record.sourceEntityId);
  }
 }
 return {sources,settled,delivered};
}
// The primary's observed merge and the secondary's birth verify together:
// attributed rows are only a hypothesis until the original source verifier passes.
const secondaryMergeProofs=new WeakMap();
function physicalSecondaryView(action,before,after){
 const e=action.battlecryReplayExpected;
 const protectedMerge=protectedPhysicalMerge(action,before,after);
 if(protectedMerge){
  const primary=physicalPrimary(action).expected,original=new Set(primary.handBefore.map(r=>r.id)),
   consumed=new Set(protectedMerge.consumedIds),
   sideIds=new Set(primary.physicalResourceJoin.sources.map(s=>s.entityId)),
   kept=new Set(after.handCards.filter(r=>original.has(r.id)||sideIds.has(r.creator)).map(r=>r.id)),
   keepBefore=r=>!consumed.has(r.id),keepAfter=r=>kept.has(r.id);
  return {before:{...before,handCards:before.handCards.filter(keepBefore),
   playedMinionResourceProof:{...before.playedMinionResourceProof,hand:before.playedMinionResourceProof.hand.filter(keepBefore)}},
  after:{...after,handCards:after.handCards.filter(keepAfter),
   playedMinionResourceProof:{...after.playedMinionResourceProof,hand:after.playedMinionResourceProof.hand.filter(keepAfter)}}};
 }
 if(e?.resourceType!=='MINION'||!e.physicalResourceJoin)return {before,after};
 const sources=e.physicalResourceJoin.sources,old=new Set(e.handBefore.map(r=>r.id)),
  sides=(after.handCards||[]).filter(r=>!old.has(r.id)&&sources.some(s=>s.entityId===r.creator)),ids=new Set(sides.map(r=>r.id)),
  p=before.battlecryReplayProof,q=after.battlecryReplayProof,
  proof=_reqTripleReward().verifyGeneratedAcquisition(e,p,q,before,after,
   {removedEntityId:e.sourceEntityId,creatorIds:[e.generationSourceEntityId??e.sourceEntityId],
    acceptCard:(r,row)=>row.definitionBound===true&&e.poolCardIds.includes(r.cardId)&&r.cardType==='MINION',
    attributedHandArrivals:sides.map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone}))});
 if(!proof.confirmed)return {before,after};
 secondaryMergeProofs.set(action,{before,after,proof});
 const consumed=new Set(proof.consumedIds),keepBefore=r=>!consumed.has(r.id),keepAfter=r=>old.has(r.id)||ids.has(r.id);
 return {before:{...before,handCards:before.handCards.filter(keepBefore),
  playedMinionResourceProof:{...before.playedMinionResourceProof,hand:before.playedMinionResourceProof.hand.filter(keepBefore)}},
  after:{...after,handCards:after.handCards.filter(keepAfter),
   playedMinionResourceProof:{...after.playedMinionResourceProof,hand:after.playedMinionResourceProof.hand.filter(keepAfter)}}};
}
const physicalAcquisitions=new WeakMap();
function physicalAcquisition(action){return physicalAcquisitions.get(action)??null;}
function captureProtectedReleases(state,action){
 const queued=descriptor(action)?.protectedSpawns;
 if(!queued?.length)return [];
 const ledger=state.parser.lifeResourceLedger();
 return queued.flatMap(spawn=>{
  const {entityId,cardId,sourceEntityId}=spawn;
  const e=state.entities.get(entityId);
  if(e?.cardId!==cardId||e.tags.CREATOR!==sourceEntityId)return [];
  const ownsPlay=f=>f.type==='PLAY'&&f.entityId===action.entityId&&f.cardId===action.cardId&&f.owner===e.tags.CONTROLLER,
   move=e.zoneTransitions?.findLast(z=>z.cardId===cardId&&z.channel==='PowerTaskList'&&z.from==='SETASIDE'&&z.to==='HAND'
    &&z.causes?.some(ownsPlay)),
   leaf=move?.causes?.at(-1),parent=move?.causes?.find(ownsPlay);
  if(!parent||leaf?.cardId!=='TB_BaconShop_8P_PlayerE'||leaf.owner!==parent.owner||!ledger.identityFrames.some(f=>
   f.frameId===leaf.frameId&&f.completed&&f.protectedHandRelease))return [];
  const actionFrame=ledger.identityFrames.find(f=>f.frameId===parent.frameId&&f.completed
   &&f.protectedReleaseFrames?.includes(leaf.frameId));
  const actionClosedAt=actionFrame?.completedAtSource.line??null,
   departure=e.zoneTransitions.find(z=>z.cardId===cardId&&z.channel==='PowerTaskList'&&z.from==='HAND'&&z.line>move.line),
   played=departure?.to==='PLAY'&&departure.causes?.some(f=>f.type==='PLAY'&&f.entityId===e.id
    &&f.cardId===cardId&&f.owner===parent.owner);
  return [{...spawn,zone:e.tags.ZONE,line:move.line,actionFrameId:parent.frameId,
   actionClosedAt,
   presentAtPlayClose:actionClosedAt!=null&&move.line<=actionClosedAt&&(!departure||departure.line>actionClosedAt),
   ...(played?{playedAt:departure.line}:{}),
   bridge:{schema:'protected-hand-acquisition/v1',gameId:state.gameId,owner:parent.owner,...spawn,
    streamId:ledger.streamId,epoch:ledger.epoch,arrivalLine:move.line,arrivalFrameId:leaf.frameId,
    arrivalSourceEntityId:leaf.entityId,arrivalSourceCardId:leaf.cardId,arrivalFrameType:leaf.type,arrivalFrameLine:leaf.line}}];
 });
}
// Use the original applied zone at the PLAY boundary, without moving cards in
// the current game. Current printed identity must still match that observation.
function rowAtPhysicalClose(row,line){
 const source=row.tagSources?.ZONE;
 if(source?.line<=line)return row;
 const move=row.zoneTransitions?.findLast(z=>z.line<=line);
 if(!move||move.cardId!==row.cardId)return null;
 return {...row,tags:{...row.tags,ZONE:move.to},tagSources:{...row.tagSources,
  ZONE:{line:move.line,channel:move.channel,cardId:move.cardId}}};
}
function captureProtectedPhysicalPlay(state,action,cardFor,heroCardId,decorateHand=row=>row){
 const ledger=state.parser.lifeResourceLedger(),protectedReleases=captureProtectedReleases(state,action),
  generatedAcquisition=_reqTripleReward().captureGeneratedAcquisition(state,cardFor,{heroCardId}),
  base={protectedReleases,generatedAcquisition,protectedPhysicalSequence:ledger.sequence};
 const merged=protectedReleases.find(r=>r.actionClosedAt!=null&&!r.presentAtPlayClose);
 if(!merged)return base;
 const frame=ledger.identityFrames.find(f=>f.frameId===merged.actionFrameId),
  closedAtLine=merged.actionClosedAt,source=state.entities.get(action.entityId),owner=merged.bridge.owner,
  belongs=z=>z?.channel==='PowerTaskList'&&z.line>frame.line&&z.line<=closedAtLine
   &&z.causes?.some(c=>c.frameId===frame.frameId);
 const sourceAtClose=source&&rowAtPhysicalClose(source,closedAtLine);
 if(ledger.lost||frame.channel!=='PowerTaskList'||frame.completedAtSource.channel!=='PowerTaskList'
  ||sourceAtClose?.cardId!==action.cardId||sourceAtClose.tags.ZONE!=='PLAY'||sourceAtClose.tags.CARDTYPE!=='MINION'
  ||!source.zoneTransitions?.some(z=>z.cardId===action.cardId&&z.from==='HAND'&&z.to==='PLAY'&&belongs(z)))return base;
 const playerEntityId=state.humanPlayer()?.entityId,
  goldChanges=ledger.events.filter(event=>event.entityId===playerEntityId&&event.channel==='PowerTaskList'
   &&event.line<=closedAtLine&&event.prev!==event.value
   &&['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(event.tag)).map(event=>event.line),
  hand=[],playedIds=[];
 for(const row of state.entities.values()){
  if(row.tags.CONTROLLER!==owner)continue;
  const atClose=rowAtPhysicalClose(row,closedAtLine);
  if(!atClose&&row.zoneTransitions?.findLast(z=>z.line<=closedAtLine)?.to==='HAND')return base;
  if(atClose?.tags.ZONE!=='HAND')continue;
  // A later full update can replace tags from the original hand form.
  if(row.tagSnapshot?.line>closedAtLine)return base;
  hand.push(decorateHand(structuredClone(atClose)));
  if(row.zoneTransitions?.some(z=>z.line>closedAtLine&&z.from==='HAND'&&z.cardId===row.cardId
   &&z.causes?.some(c=>c.type==='PLAY'&&c.entityId===row.id&&c.cardId===row.cardId&&c.owner===owner)))playedIds.push(row.id);
 }
 return {...base,protectedPhysicalClose:{frameId:frame.frameId,openedAtLine:frame.line,closedAtLine,
  sourceAtClose:{id:source.id,cardId:sourceAtClose.cardId,controller:owner,cardType:'MINION',zone:'PLAY'},hand,playedIds,goldChanges,
  firstEvent:ledger.events[0]?.sequence??ledger.sequence+1,streamId:ledger.streamId,epoch:ledger.epoch}};
}
const closedPhysicalViews=new WeakMap();
function protectedPhysicalCloseView(action,before,after){
 const {proof}=physicalPrimary(action),p=before[proof],q=after[proof],close=q?.protectedPhysicalClose;
 if(!close||!p?.generatedAcquisition||close.openedAtLine<=p.watermark
  ||p.protectedPhysicalSequence<close.firstEvent-1||close.goldChanges.some(line=>line>p.watermark)
  ||close.streamId!==p.generatedAcquisition.streamId||close.epoch!==p.generatedAcquisition.epoch)return null;
 const {closedAtLine:line,hand:rawHand}=close,inventory=require('./activation-spell-payout'),
  handCards=rawHand.map(row=>({...inventory.handRow(row),creator:row.tags.CREATOR})),
  currentHandIds=new Set(after.handCards.map(row=>row.id));
 if(after.entity?.zone==='PLAY'&&after.gold===before.gold
  &&handCards.length===currentHandIds.size&&handCards.every(row=>currentHandIds.has(row.id)))return null;
 const rows=q.generatedAcquisition.rows.map(row=>rowAtPhysicalClose(row,line)).filter(Boolean);
 return {close,currentHandIds,after:{...after,entity:{...after.entity,...close.sourceAtClose},gold:before.gold,handCards,
  [proof]:{...q,watermark:line,hand:rawHand,generatedAcquisition:{...q.generatedAcquisition,rows},
   protectedReleases:q.protectedReleases.map(r=>({...r,
    zone:r.presentAtPlayClose?'HAND':rows.find(row=>row.id===r.entityId)?.tags.ZONE??r.zone}))}}};
}
function physicalCloseDisposition(action,receipt){
 const view=closedPhysicalViews.get(action);
 if(!view)return receipt;
 const {close,currentHandIds}=view,played=new Set(close.playedIds),goldenIds=action.resolvedProtectedMerge.goldenIds,
  byKind={Primary:receipt.primaryIds,Reward:receipt.rewardIds,PlayedResource:receipt.playedResourceIds,
   ProtectedRelease:receipt.protectedReleaseIds,Golden:goldenIds};
 for(const [kind,ids] of Object.entries(byKind)){
  if(!ids)continue;
  receipt['available'+kind+'Ids']=ids.filter(id=>currentHandIds.has(id));
  receipt['used'+kind+'Ids']=ids.filter(id=>played.has(id));
 }
 return {...receipt,sourceFrameId:close.frameId,closedAtLine:close.closedAtLine,goldenIds,
  scope:'source-attributed arrivals and triple in the original closed physical play'};
}
const protectedPhysicalMerges=new WeakMap();
function protectedPhysicalMerge(action,before,after){
 const primary=physicalPrimary(action),e=primary?.expected,j=e?.physicalResourceJoin;
 if(!j?.protectedSpawns?.length)return null;
 const cached=protectedPhysicalMerges.get(action);
 if(cached?.before===before&&cached.after===after)return cached.result;
 const p=before[primary.proof],q=after[primary.proof];
 if(!equal(e,p?.expected)||!q?.generatedAcquisition)return null;
 const releases=q.protectedReleases.filter(r=>r.line>p.watermark),root=releases[0];
 if(!releases.some(r=>r.zone!=='HAND')||!root.actionClosedAt
  ||!releases.every(r=>r.actionFrameId===root.actionFrameId&&r.actionClosedAt===root.actionClosedAt))return null;
 const minionIds=new Set(q.generatedAcquisition.rows.map(r=>r.id));
 const bridges=releases.filter(r=>minionIds.has(r.entityId)).map(r=>r.bridge);
 const sources=[...new Map(bridges.map(b=>[b.sourceEntityId,{entityId:b.sourceEntityId,cardId:b.sourceCardId}])).values()];
 const old=new Set(e.handBefore.map(r=>r.id)),releasesById=new Set(releases.map(r=>r.entityId));
 const attributed=after.handCards.filter(r=>!old.has(r.id)&&!bridges.some(b=>b.entityId===r.id)
  &&(releasesById.has(r.id)||j.sources.some(s=>s.entityId===r.creator)
   ||isPrimaryResourceArrival(action,before,after,r,j.primarySource.creatorId)
   ||_reqBattlecryResource().isJointRewardArrival(e,p,q,r)));
 if(attributed.some(r=>!q.hand.find(row=>row.id===r.id)?.zoneTransitions?.some(z=>z.to==='HAND'
  &&z.channel==='PowerTaskList'&&z.line>p.watermark&&z.line<=root.actionClosedAt
  &&z.causes?.some(f=>f.frameId===root.actionFrameId))))return null;
 const result=_reqTripleReward().verifyGeneratedAcquisition(
  {...e,sourceEntityId:sources[0]?.entityId,sourceCardId:sources[0]?.cardId,
   heroCardId:p.generatedAcquisition.heroCardId,requested:bridges.length,arrivals:bridges.length},
  p,q,before,after,{creatorIds:sources.map(s=>s.entityId),sourceBindings:sources,removedEntityId:action.entityId,
   protectedArrivals:bridges,attributedHandArrivals:attributed.map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone})),
   acceptCard:r=>bridges.some(b=>b.entityId===r.id&&b.cardId===r.cardId)});
 const settled=result.confirmed?{...result,status:'confirmed'}:null;
 protectedPhysicalMerges.set(action,{before,after,result:settled});
 return settled;
}
function resolvePhysicalResources(action,before,after){
 const {key,proof,expected:e}=physicalPrimary(action),j=e.physicalResourceJoin;
 if(!equal(e,before[proof]?.expected))return null;
 const {sources,settled,delivered}=physicalPlayedResourceLabels(action,before,after);
 if(!equal(sources.map(({sourceSha256,...source})=>source),j.sources)||j.sources.some(p=>!settled.has(p.entityId)))return null;
 const releaseRows=(after[proof]?.protectedReleases??[]).filter(r=>r.line>before[proof].watermark);
 const releaseIds=new Set(releaseRows.map(r=>r.entityId));
 const old=new Set(e.handBefore.map(r=>r.id)),added=(after.handCards||[]).filter(r=>!old.has(r.id)),
  rewards=e.jointReward?added.filter(r=>!releaseIds.has(r.id)&&!delivered.has(r.id)&&_reqBattlecryResource()
   .isJointRewardArrival(e,before[proof],after[proof],r)):[],rewardIds=new Set(rewards.map(r=>r.id)),
  primary=added.filter(r=>!releaseIds.has(r.id)&&!delivered.has(r.id)&&!rewardIds.has(r.id)
   &&isPrimaryResourceArrival(action,before,after,r,e.generationSourceEntityId??e.sourceEntityId)),
  allocation=j.allocations.find(row=>row.primaryArrivals.reduce((n,p)=>n+p.count,0)===primary.length
   &&(!e.jointReward||row.rewardArrivals===rewards.length)
   &&(row.protectedArrivals??0)===releaseIds.size
   &&row.playedResourceArrivals.every(p=>[...delivered.values()].filter(id=>id===p.entityId).length===p.count));
 if(releaseRows.some(r=>r.zone!=='HAND')){
  const merge=protectedPhysicalMerge(action,before,after);
  if(!merge||primary.length>j.primarySource.count||rewards.length>1
   ||primary.length+rewards.length+delivered.size+releaseRows.filter(r=>r.zone==='HAND').length+merge.goldenIds.length!==added.length)return null;
  const consumed=new Set(merge.consumedIds),nativeHand=e.handBefore.filter(r=>!consumed.has(r.id)),
   recovered={
    primaryArrivals:[{entityId:j.primarySource.creatorId,count:primary.length}],
    ...(e.jointReward?{rewardArrivals:rewards.length}:{}),
    playedResourceArrivals:j.sources.map(s=>({entityId:s.entityId,count:[...delivered.values()].filter(id=>id===s.entityId).length})),
    protectedArrivals:releaseRows.length,totalArrivals:releaseRows.length+rewards.length+primary.length+delivered.size,
    scope:'observed-protected-merge-released-capacity',
   };
  return {...action,resolvedPaymentAllocation:recovered,resolvedPhysicalResourceIds:[...delivered.keys()],
   resolvedProtectedReleaseIds:[...releaseIds],resolvedProtectedMerge:merge,
   ...(e.jointReward?{resolvedPhysicalRewardIds:[...rewardIds]}:{}),
   [key]:{...selectPrimary(e,recovered),handBefore:nativeHand}};
 }
 if(e.resourceType==='MINION'){
  const skip=new Set([...delivered.keys(),...rewardIds,...releaseIds]),keep=r=>!skip.has(r.id),p=before.battlecryReplayProof,q=after.battlecryReplayProof,
   cached=secondaryMergeProofs.get(action),
   lifecycle=cached?.before===before&&cached.after===after?cached.proof:_reqTripleReward().verifyGeneratedAcquisition(e,p,{...q,generatedAcquisition:{...q.generatedAcquisition,
    rows:q.generatedAcquisition.rows.filter(keep)}},before,{...after,handCards:after.handCards.filter(keep)},
    {removedEntityId:e.sourceEntityId,creatorIds:[e.generationSourceEntityId??e.sourceEntityId],
     acceptCard:(r,row)=>row.definitionBound===true&&e.poolCardIds.includes(r.cardId)&&r.cardType==='MINION'});
  if(lifecycle.confirmed){
   const observed={primaryArrivals:[{entityId:e.generationSourceEntityId??e.sourceEntityId,count:lifecycle.generatedCount}],
    ...(e.jointReward?{rewardArrivals:rewards.length}:{}),playedResourceArrivals:j.sources.map(s=>({entityId:s.entityId,
     count:[...delivered.values()].filter(id=>id===s.entityId).length})),
    ...(j.protectedSpawns?.length?{protectedArrivals:releaseIds.size}:{}),
    totalArrivals:lifecycle.generatedCount+rewards.length+delivered.size+releaseIds.size,scope:'observed-merge-released-capacity'};
   const resolved={...action,resolvedPaymentAllocation:observed,resolvedPhysicalResourceIds:[...delivered.keys()],
    ...(j.protectedSpawns?.length?{resolvedProtectedReleaseIds:[...releaseIds]}:{}),
    ...(e.jointReward?{resolvedPhysicalRewardIds:rewards.map(r=>r.id)}:{}),[key]:selectPrimary(e,observed)};
   physicalAcquisitions.set(resolved,lifecycle);return resolved;
  }
 }
 if(!allocation||primary.length+rewards.length+delivered.size+releaseIds.size!==added.length)return null;
 return {...action,resolvedPaymentAllocation:allocation,resolvedPhysicalResourceIds:[...delivered.keys()],
  ...(j.protectedSpawns?.length?{resolvedProtectedReleaseIds:[...releaseIds]}:{}),
  ...(e.jointReward?{resolvedPhysicalRewardIds:rewards.map(r=>r.id)}:{}),
  [key]:selectPrimary(e,allocation)};
}
// Only already witnessed IDs leave this primary's immutable captured view.
function physicalPlayedResourceView(action,before,after){
 const primary=physicalPrimary(action);
 if(action.kind!=='play'||!primary)return {before,after};
 after=closedPhysicalViews.get(action)?.after??after;
 const {proof,expected}=primary;
 const {delivered}=physicalPlayedResourceLabels(action,before,after);
 if(expected.physicalResourceJoin)before={...before,[proof]:{...before[proof],
  expected:selectPrimary(before[proof].expected,action.resolvedPaymentAllocation)}};
 const merge=action.resolvedProtectedMerge;
 if(merge){
  const consumed=new Set(merge.consumedIds),keep=r=>!consumed.has(r.id);
  before={...before,handCards:before.handCards.filter(keep),[proof]:{...before[proof],
   expected:{...before[proof].expected,handBefore:before[proof].expected.handBefore.filter(keep)},
   hand:before[proof].hand.filter(keep)}};
 }
 const omitted=new Set([...delivered.keys(),...(action.resolvedProtectedReleaseIds??[]),...(merge?.goldenIds??[])]);
 if(!omitted.size)return {before,after};
 const keep=row=>!omitted.has(row.id);
 return {before,after:{...after,handCards:after.handCards.filter(keep),
  [proof]:{...after[proof],hand:after[proof].hand.filter(keep),
   ...(after[proof].generatedAcquisition?{generatedAcquisition:{...after[proof].generatedAcquisition,
    rows:after[proof].generatedAcquisition.rows.filter(keep)}}:{})}}};
}
function views(action,before,after,component){
 if(component==='physical-primary'){
  ({before,after}=physicalPlayedResourceView(action,before,after));
  if(descriptor(action)?.scope==='physical-played-resource')return {before,after};
  component='primary';
 }
 if(!descriptor(action)?.enabled)return {before,after};
 const primary=['known-primary','stock-primary'].includes(descriptor(action)?.scope)?descriptor(action).primarySource:null,
  stock=descriptor(action)?.scope==='stock-primary';
 const consume=action.consumeActivationExpected,
  bounty=action.spendBountyExpected,chest=action.spendChestExpected,
  original=new Set([...(before.handCards||[]),...(bounty?.handAfterBase||[]),...(chest?.handAfterBase||[])].map(r=>r.id)),labels=new Map(),
  consumeSources=new Set((consume?.paymentJoin?.primaryArrivalsMax??consume?.arrivals??[]).map(s=>s.entityId)),bountySources=new Set(bounty?.sources.map(s=>s.entityId)||[]),
  chestSources=new Set([...(chest?.sources.map(s=>s.entityId)||[]),...(after.spendChestProof?.chests.map(s=>s.id)||[])]);
 for(const row of after.handCards||[]){if(original.has(row.id))continue;const matches=[];
  if(consumeSources.size&&(consumeSources.has(row.creator)||row.creator===action.entityId))matches.push('consume');
  if(primary&&!stock&&isPrimaryResourceArrival(action,before,after,row,primary.creatorId??primary.entityId))matches.push('primary');
  if(bountySources.has(row.creator)&&after.spendBountyProof?.hand.find(r=>r.id===row.id)?.bountyBound)matches.push('bounty');
  if(chestSources.has(row.creator))matches.push('chest');
  if(stock&&after.tavernStealProof?.generatedAcquisition?.rows.some(r=>r.id===row.id&&r.cardId===row.cardId
    &&r.definitionBound&&r.tags.PREMIUM===1&&r.tags.CONTROLLER===descriptor(action).primarySource.expected.owner&&r.tags.ZONE==='HAND'))matches.push('stock');
  if(matches.length!==1)return null;labels.set(row.id,matches[0]);
 }
 const opening=inPlacePaymentOpening(action,before,after),
  keep=row=>row.id===opening?.row.id?component==='chest':original.has(row.id)||labels.get(row.id)===component;
 const out={...after,handCards:(after.handCards||[]).filter(keep)};
 if(component==='consume')out.consumeActivationProof={...after.consumeActivationProof,
  ...(opening?{frame:{...after.consumeActivationProof.frame,hand:after.consumeActivationProof.frame.hand.filter(keep)}}:{}),
  arrival:{...after.consumeActivationProof.arrival,hand:after.consumeActivationProof.arrival.hand.filter(keep)}};
 if(component==='bounty')out.spendBountyProof={...after.spendBountyProof,hand:after.spendBountyProof.hand.filter(keep)};
 if(component==='chest')out.spendChestProof={...after.spendChestProof,hand:after.spendChestProof.hand.filter(keep)};
 if(component==='primary'){
  if(after.knownSpellPayoutProof)out.knownSpellPayoutProof={...after.knownSpellPayoutProof,hand:after.knownSpellPayoutProof.hand.filter(keep)};
  if(after.gemPayoutProof)out.gemPayoutProof={...after.gemPayoutProof,hand:after.gemPayoutProof.hand.filter(keep)};
  if(after.battlecryReplayProof)out.battlecryReplayProof={...after.battlecryReplayProof,hand:after.battlecryReplayProof.hand.filter(keep)};
  if(heroPrimary(primary)&&after.heroChoiceProof){
   const proof=after.heroChoiceProof;
   out.heroChoiceProof={...proof,handRows:proof.handRows.filter(keep),
    ...(proof.heroSpellInventory?{heroSpellInventory:{...proof.heroSpellInventory,hand:proof.heroSpellInventory.hand.filter(keep)}}:{}),
    ...(proof.generatedAcquisition?{generatedAcquisition:{...proof.generatedAcquisition,
     rows:proof.generatedAcquisition.rows.filter(r=>!labels.has(r.id)||keep(r))}}:{})};
  }
 }
 if(component==='stock')out.tavernStealProof={...after.tavernStealProof,rows:after.tavernStealProof.rows.filter(keep)};
 return {before,after:out};
}
module.exports={physicalSecondaryView,physicalAcquisition,captureProtectedPhysicalPlay,physicalCloseDisposition,plan,planPrimary,bound,prepare,primaryReserved,admitsHeroArrivalOpportunity,openedId,views,commonArrivalAdjustment,resolve,projectionAllocation,sdkArrivalCount,selectPrimary,projectPrimary,descriptor,stockProjected,stockBaseHand,zeroArrivalSpellUse,sharedSlotAllocations,saleArrivalCapacity,joinedSaleCapacity,saleArrivalAllocation,planPhysicalResources};
