'use strict';
const _reqTripleReward = () => require('./triple-reward');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
// Current observed stock acquisition, over the existing T and SDK arrival
// callbacks. Every highest-attack tie/order is a world, never a chosen draw.
const equal=require('node:util').isDeepStrictEqual,current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),slots=require('../data/current-script-slots'),runtime=require('./spell-runtime-context'),
 IDS=new Set(['BG36_354','BG36_354_G']),integer=n=>Number.isSafeInteger(n)&&n>=0;
const id=e=>e?.id??e?.entityId;
const currentCost=e=>Object.hasOwn(e.tags,'INTERACTABLE_OBJECT_COST')
 ?current.currentTag(e,'INTERACTABLE_OBJECT_COST')?e.tags.INTERACTABLE_OBJECT_COST:null:slots.read(e,1).value;
function definitionBound(cid,cardFor){
 const f=require('../data/card-catalog.json').records[cid],c=cardFor(cid);
 return IDS.has(cid)&&f&&c?.id===cid&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===(f.printed.templateText??f.printed.text);
}
function inspect(ctx,sourceId,cardFor,diagnose=()=>{}){
 const fail=r=>{diagnose(r);return null;},e=ctx.board?.find(e=>id(e)===sourceId),context=runtime.stamp(ctx);
 if(!context||ctx.phase!=='recruit'||!e||!definitionBound(e.cardId,cardFor)
  ||e.tags.CARDTEXT!=null&&e.tags.CARDTEXT!==cardFor(e.cardId).text
  ||!current.visible(e,{zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||e.tags.EXHAUSTED===1||e.tags.INTERACTABLE_OBJECT===0)return fail('tavern-steal-source-unobserved');
 const cost=currentCost(e);
 if(!integer(cost)||!integer(ctx.gold)||!integer(ctx.handMax)||!integer(ctx.botPlayerId)
  ||ctx.botPlayerId===ctx.playerId)return fail('tavern-steal-cost-or-capacity-unobserved');
 const stock=(ctx.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION');
 if(!stock.length||stock.some(e=>!current.visible(e,{zones:['PLAY']})||e.tags.CONTROLLER!==ctx.botPlayerId
  ||!integer(e.tags.ATK)||!integer(e.tags.HEALTH)||e.tags.HEALTH===0
  ||!current.currentTag(e,'ATK')||!current.currentTag(e,'HEALTH')))return fail('tavern-steal-stock-unobserved');
 const count=Math.min(e.cardId.endsWith('_G')?2:1,stock.length);
 const orders=[];
 function visit(pool,chosen){
  if(chosen.length===count){orders.push(chosen);return;}
  const high=Math.max(...pool.map(e=>e.tags.ATK));
  for(const next of pool.filter(e=>e.tags.ATK===high))visit(pool.filter(e=>id(e)!==id(next)),[...chosen,id(next)]);
 }
 visit(stock.slice().sort((a,b)=>id(a)-id(b)),[]);
 const copies=require('./copy-eligibility'),triple=_reqTripleReward();
 let deterministicMerge=false,mixedMerge=false;
 for(const order of orders){let hand=ctx.hand;
  for(const entityId of order){const next=stock.find(e=>id(e)===entityId),stepCtx={...ctx,hand};
   const mixed=triple.mixedElementalAcquisition(next,stepCtx,cardFor);
   if(mixed)mixedMerge=true;
   else if(copies.copyAcquisition(next,stepCtx,cardFor).completes)deterministicMerge=true;
   hand=[...hand,next];
  }
 }
 const mayMerge=deterministicMerge||mixedMerge;
 if(ctx.hand.length>=ctx.handMax||!deterministicMerge&&ctx.hand.length+count>ctx.handMax)return fail('tavern-steal-overflow-order-unmodeled');
 return {schema:'current-tavern-steal/v1',context,sourceEntityId:sourceId,sourceCardId:e.cardId,
  owner:ctx.playerId,shopOwner:ctx.botPlayerId,heroCardId:ctx.heroCardId,cost,count,mayMerge,goldBefore:ctx.gold,handMax:ctx.handMax,
  handBefore:ctx.hand.map(e=>({id:id(e),cardId:e.cardId,cardType:e.tags.CARDTYPE,controller:e.tags.CONTROLLER,zone:e.tags.ZONE})).sort((a,b)=>a.id-b.id),
  stock:stock.map(e=>({id:id(e),cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH})).sort((a,b)=>a.id-b.id),orders};
}
function buildCandidates({action,entity,ctx,brain,durationMs,diagnostics=[]}){
 const cardFor=cid=>brain.card(cid),initial=inspect(ctx,id(entity),cardFor,reason=>diagnostics.push({kind:'activate',entityId:id(entity),cardId:entity.cardId,reason}));
 if(!initial||initial.cost>ctx.gold)return [];
 const payment=(node,e)=>e.mayMerge?require('./resource-payment-join').planPrimary(node,e.cost,
  {kind:'stock',entityId:e.sourceEntityId,cardId:e.sourceCardId,count:e.count,expected:e},cardFor):{status:'bound',join:{enabled:false}},
  firstPayment=payment(ctx,initial);
 if(firstPayment.status!=='bound'){diagnostics.push({kind:'activate',entityId:id(entity),cardId:entity.cardId,reason:firstPayment.reason});return [];}
 const expected=node=>!node.flags?.activated?.[id(entity)]?inspect(node,id(entity),cardFor):null,
  bind=node=>{const e=expected(node),j=e&&payment(node,e);return e&&j?.status==='bound'?{...action,cardId:entity.cardId,target:null,targetZone:null,
   ...(j.join.enabled?{paymentJoinExpected:j.join}:{}),
   activation:{kind:'steal-tavern-minion',cost:e.cost,amount:e.count},tavernStealExpected:e,
   growthRouteIds:['observed-stock-acquisition'],reason:'发动偷取当前最高攻击力随从；比较全部并列与获取顺序，实际到账后重算'}:null;};
 const candidate={action:bind(ctx),actionForState:bind,cost:initial.cost,utility:0,durationMs,terminal:true,
  modelBoundary:'actual-stolen-stock-and-arrival-order-require-observation',growthRouteIds:['observed-stock-acquisition'],
  validate:node=>!!bind(node),
  // Only the shared transition may select an enumerated physical order.
  apply:()=>false};
 // This adapter is called by T once per already-enumerated order. No second
 // decision engine, alternative scorer or generated inventory is introduced.
 candidate.applyForOrder=(draft,node,order)=>{const e=expected(node);return !!e&&applyOrder(draft,node,e,order,cardFor);};
 candidate.forecastOrder=(node,order,schedule,enumerate)=>forecastOrder(node,order,brain.cards,schedule,enumerate);
 return [candidate];
}
function blockedCandidate({action,entity,ctx,brain,durationMs,handBlocked}){
 const cost=currentCost(entity);
 if(!integer(cost)||!definitionBound(entity.cardId,id=>brain.card(id))
  ||!handBlocked&&cost<=ctx.gold)return null;
 const forecastAction={...action,target:null,forecastOnly:true},initialHandSize=ctx.hand.length,cache=new WeakMap();
 const resolve=node=>{
  if(handBlocked&&node.hand.length>=initialHandSize)return null;
  if(!cache.has(node)){
   const source=node.board.find(e=>id(e)===entity.id&&e.cardId===entity.cardId);
   cache.set(node,source?buildCandidates({action:forecastAction,entity:source,ctx:node,brain,durationMs})[0]??null:null);
  }
  return cache.get(node);
 };
 return {action:forecastAction,cost,utility:0,durationMs,terminal:true,forecastOnly:true,
  candidateForState:resolve,actionForState:node=>resolve(node)?.action??null,
  validate:node=>!!resolve(node),apply:()=>false};
}
// A shop-origin adapter over the existing ordinary -> merge -> golden
// lifecycle. No generated choice, reward card or server entity ID is invented.
function forecastOrder(node,order,cards,schedule=null,enumerate=null){
 const lifecycle=require('./find-third-copy'),triple=_reqTripleReward(),sdk=_reqSdkEndTurn(),
  clone=s=>require('./state-semantics').makeSearchState(s,{shareLiveObservations:true}),fail=reason=>({status:'unmodeled',reason}),run=enumerate??sdk.enumerate;
 let worlds=[{state:clone(node),merges:[],events:[],sources:[],arrivalCount:0}];
 for(const [stepIndex,entityId]of order.entries()){const next=[];
  for(const world of worlds){const ctx=world.state,source=ctx.shop.find(e=>id(e)===entityId);
   if(!source)return fail('tavern-steal-stock-entity-missing');
   if(ctx.hand.length>=ctx.handMax)return fail('tavern-steal-overflow-order-unmodeled');
   const listeners=lifecycle.acquisitionListeners(ctx,cards);
   if(listeners.some(s=>!ctx.board.includes(s)&&!(ctx.trinkets||[]).includes(s)))return fail('tavern-steal-nonboard-arrival-listener-unmodeled');
   const sources=listeners.map(s=>({family:'sdk-hand-arrival',entityId:id(s),cardId:s.cardId}));
   const mixed=triple.mixedElementalAcquisition(source,ctx,cards);
   if(mixed){
    if(listeners.length||schedule||stepIndex<order.length-1||world.merges.length)
     return fail('tavern-steal-mixed-triple-callbacks-or-followup-unmodeled');
    const draft=clone(ctx);
    draft.shop=draft.shop.filter(e=>id(e)!==entityId).map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
    next.push({state:draft,merges:world.merges,mixed:{sourceId:id(source),reason:mixed.reason,info:{
     sourceCardId:mixed.sourceCardId,eligibleIds:[...mixed.eligibleIds],requiredCopies:mixed.requiredCopies,
     round:ctx.round??(Number.isFinite(ctx.turn)?Math.ceil(ctx.turn/2):null),tier:ctx.tier??null,
     maxTavernTier:ctx.maxTavernTier??ctx.game?.maxTavernTier??null,boardMax:ctx.boardMax??7,
     handMax:ctx.handMax??10,heroCardId:ctx.heroCardId??null}},
     events:world.events,sources:world.sources,arrivalCount:world.arrivalCount});
   }else if(require('./copy-eligibility').copyAcquisition(source,ctx,cards).completes){
    const initial=triple.forecastTripleAcquisition(source,ctx,cards);
    if(initial.status!=='modeled')return fail(initial.reasons?.[0]||'tavern-steal-current-merge-unmodeled');
    if(initial.expected.owned.some(o=>listeners.some(s=>id(s)===o.id)))return fail('tavern-steal-consumed-arrival-listener-unmodeled');
    const paymentSources=schedule?.paymentSources??[];
    if(initial.expected.owned.some(o=>paymentSources.includes(o.id)))return fail('tavern-steal-consumed-payment-producer-unmodeled');
    const at=schedule?.stages.findIndex(s=>s.entityId===entityId&&s.kind==='ordinary'),g=schedule?.groups,
     r=lifecycle.projectArrivalLifecycle(ctx,initial,null,listeners,cards,{shopSource:source,enumerate:run,
      ...(schedule?{prefixCache:schedule.prefixCaches?.[stepIndex],paymentGroups:{beforeOrdinary:g[at],afterOrdinary:g[at+1],beforeGolden:g[at+2],
       afterGolden:at+3===schedule.stages.length?g[at+3]:[]}}:{})});
    if(r.status!=='modeled')return fail(r.reason||'tavern-steal-merge-arrivals-unmodeled');
    for(const f of r.forecasts)next.push({state:f.arrivalProjection.state,merges:[...world.merges,f],
     events:[...world.events,...f.arrivalProjection.events],sources:[...world.sources,...sources],arrivalCount:world.arrivalCount+2});
   }else{
    const draft=clone(ctx);if(!require('./hand-known-spells').transferShopCards(draft,[entityId],cid=>cards.getCard(cid,false)))return fail('tavern-steal-transfer-unmodeled');
    const at=schedule?.stages.findIndex(s=>s.entityId===entityId&&s.kind==='ordinary'),
     entries=schedule?[...schedule.groups[at].map(spellCardId=>({spellCardId})),{entityId},
      ...(at+1===schedule.stages.length?schedule.groups[at+1].map(spellCardId=>({spellCardId})):[])]:null;
    const r=listeners.length?run(draft,id(listeners[0]),{cards,projectedOrder:true,
     primaryArrivals:entries?{count:entries.length,entries}:{count:1,entityIds:[entityId]}})
     :{status:'enumerated',worlds:[{draft,events:[]}]};
    if(r.status!=='enumerated')return fail(r.reason||'tavern-steal-current-arrivals-unmodeled');
    for(const w of r.worlds){w.draft.hand.find(h=>id(h)===entityId).sdkArrivalCallbacksApplied=true;
     next.push({state:w.draft,merges:world.merges,events:[...world.events,...w.events],sources:[...world.sources,...sources],arrivalCount:world.arrivalCount+1});}
   }
  }
  if(!next.length||next.length>2048)return fail('tavern-steal-complete-outcome-budget-exceeded');worlds=next;
 }
 if(schedule)for(const w of worlds)w.paymentCount=schedule.groups.reduce((n,g)=>n+g.length,0);
 return worlds;
}
function applyProjection(draft,node,e,p){
 for(const field of['board','hand','shop','deity','questEntities','questRewardEntities'])draft[field]=structuredClone(p.state[field]);
 const last=p.merges.at(-1);
 draft.flags={...draft.flags,activated:{...draft.flags?.activated,[e.sourceEntityId]:true},
  ...(p.mixed?{tripleObservationRequired:{sourceId:p.mixed.sourceId,status:'UNKNOWN',reasons:[p.mixed.reason],mixed:p.mixed.info}}
   :last?{tripleObservationRequired:{sourceId:e.sourceEntityId},
   stockAcquisitionMerges:p.merges.map(m=>({goldenId:m.golden.id,expected:m.expected})),
   ...(p.merges.length>1?{tripleRewardProjections:p.merges.map(m=>({stage:'acquisition',goldenId:m.golden.id,
    expected:m.expected,reward:m.reward,capacity:m.capacity,round:node.round??Math.ceil(node.turn/2),boundary:_reqTripleReward().BOUNDARY}))}:{}),
   tripleRewardProjection:{stage:'acquisition',goldenId:last.golden.id,expected:last.expected,reward:last.reward,
    capacity:last.capacity,round:node.round??Math.ceil(node.turn/2),boundary:_reqTripleReward().BOUNDARY}}:{})};
 return true;
}
function applyOrder(draft,node,expected,order,cardFor){
 if(!expected.orders.some(o=>equal(o,order))||node.flags?.activated?.[expected.sourceEntityId])return false;
 if(!require('./hand-known-spells').transferShopCards(draft,order,cardFor))return false;
 draft.flags={...draft.flags,activated:{...draft.flags?.activated,[expected.sourceEntityId]:true}};
 return true;
}
function completeTransitions(node,candidate,transition){
 const action=candidate.actionForState?candidate.actionForState(node):candidate.action,
  e=action?.tavernStealExpected,entries=[];
 let outcomeCount=0;
 // A private exact serialization can miss equivalent differently ordered
 // objects safely; it cannot merge different SDK inputs. Avoid repeatedly
 // sorting and hashing every observed tag for these per-decision caches.
 const { makeSearchState } = require('./state-semantics'),
  projectionKey=state=>JSON.stringify(makeSearchState(state,{copyValues:false})),
  cache=new Map(),projectionStats={calls:0,hits:0,schedules:0,uniqueProjections:0},enumerate=(state,sourceId,options)=>{
  const key=projectionKey(state)+'|'+sourceId+'|'+JSON.stringify(options.primaryArrivals);
  if(cache.has(key)){projectionStats.hits++;return structuredClone(cache.get(key));}
  projectionStats.calls++;const r=_reqSdkEndTurn().enumerate(state,sourceId,options);
  cache.set(key,structuredClone(r));return r;
 };
 if(!e?.orders?.length||e.orders.length>64)return null;
 for(const order of e.orders){
  let projections=e.mayMerge?candidate.forecastOrder(node,order,null,enumerate):[null];
  const join=action.paymentJoinExpected;
  if(Array.isArray(projections)&&join?.scope==='stock-primary'&&join.stockPaymentSpellIds.length){
   const mergeIds=projections[0].merges.map(m=>m.expected.source.id).sort((a,b)=>a-b);
   if(projections.some(p=>p.mixed)||projections.some(p=>!equal(p.merges.map(m=>m.expected.source.id).sort((a,b)=>a-b),mergeIds)))
    return {status:'unsupported',reasons:['tavern-steal-payment-merge-shape-unmodeled']};
   const stages=order.flatMap(entityId=>[{entityId,kind:'ordinary'},...(mergeIds.includes(entityId)?[{entityId,kind:'merge'},{entityId,kind:'golden'}]:[])]),
    sequences=require('./resource-growth').arrivalOrders(stages.map((_,i)=>i),join.stockPaymentSpellIds);
   if(!sequences)return {status:'unsupported',reasons:['tavern-steal-payment-schedule-budget-exceeded']};
   const all=[],prefixCaches=order.map(()=>new Map());
   for(const sequence of sequences){const groups=Array.from({length:stages.length+1},()=>[]);let at=0;
    for(const step of sequence)if(step.entityId!=null)at++;else groups[at].push(step.spellCardId);
    const p=candidate.forecastOrder(node,order,{stages,groups,prefixCaches,paymentSources:[...join.bountySources,...join.chestSources].map(s=>s.entityId)},enumerate);
    if(!Array.isArray(p))return {status:'unsupported',reasons:[p?.reason||'tavern-steal-payment-lifecycle-unmodeled']};
    all.push(...p);if(all.length>2048)return {status:'unsupported',reasons:['tavern-steal-payment-schedule-budget-exceeded']};
   }
   // Every SDK timing was run. Fold only equal completed states, merge
   // contracts and full event multisets (including source/target/lifetime),
   // so the common T need not reprice hundreds of identical successors.
   projectionStats.schedules+=sequences.length;
   const distinct=new Map();
   for(const p of all){const key=projectionKey(p.state)+'|'+JSON.stringify([
    p.events.map(e=>JSON.stringify(e)).sort(),p.sources.map(s=>JSON.stringify(s)).sort(),
    p.merges.map(m=>({expected:m.expected,reward:m.reward,capacity:m.capacity})),p.arrivalCount,p.paymentCount]);
    if(!distinct.has(key))distinct.set(key,p);}
   projections=[...distinct.values()];projectionStats.uniqueProjections+=projections.length;
  }
  if(!Array.isArray(projections))return {status:'unsupported',reasons:[projections?.reason||'tavern-steal-merge-lifecycle-unavailable']};
  for(const p of projections){
  const variant={...candidate,action,tavernStealOrder:order,resourceArrivalEntityIds:order,
   ...(p?{stockAcquisitionProjection:p}:{}),
   apply:(draft,parent)=>p?applyProjection(draft,parent,e,p):candidate.applyForOrder(draft,parent,order)},r=transition(variant);
  if(!['known','observation_boundary'].includes(r.status)||!r.nextState)return {status:'unsupported',
   reasons:r.reasons?.length?r.reasons:['tavern-steal-complete-transition-unavailable']};
  const states=r.admissibleOutcomes?.completeTransitions?r.admissibleOutcomes.outcomes:[r.nextState];
  if(!states?.length||states.length>2048)return null;
  if((outcomeCount+=states.length)>2048)return null;
  entries.push({order,result:r,states,merges:p?.merges.map(m=>m.expected)??[],...(p?.mixed?{mixedMerge:{sourceId:p.mixed.sourceId,...p.mixed.info}}:{})});
  }
 }
 const fallback=entries[0].result,outcomes=entries.flatMap(e=>e.states),
  receipts=entries.map(e=>({order:e.order,merges:e.merges,...(e.mixedMerge?{mixedMerge:e.mixedMerge}:{}),gold:e.result.nextState.gold,resourceGrowthExpected:e.result.resourceGrowthExpected??null})),
  growth=receipts.flatMap(e=>e.resourceGrowthExpected?[e.resourceGrowthExpected]:[]);
 return {...fallback,status:'observation_boundary',tavernStealOutcomeReceipts:receipts,tavernStealProjectionStats:projectionStats,
  ...(growth.length?{resourceGrowthExpected:{...growth[0],outcomeReceipts:growth}}:{}),
  admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
   expectedCount:outcomes.length,outcomes,source:{scope:'all-current-highest-attack-stock-orders',sourceEntityId:e.sourceEntityId}}};
}
function validateAction(state,action,cardFor){
 if(!IDS.has(action.cardId))return true;
 const ctx=runtime.fromState(state,cardFor),expected=ctx&&inspect(ctx,action.entityId,cardFor);
 return action.kind==='activate'&&!!expected&&expected.cost<=ctx.gold&&equal(expected,action.tavernStealExpected);
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),all=[...state.entities.values()],owner=state.humanPlayer?.()?.playerId,
  stock=new Set(action.tavernStealExpected?.stock?.map(e=>e.id));
 return {context:runtime.observedStamp(state),watermark:state.parser.lineNumber,
  existingIds:[...state.entities.keys()],
  ...(action.tavernStealExpected?.mayMerge?{generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId})}:{}),
  expected:ctx?inspect(ctx,action.entityId,cardFor):null,definitionBound:definitionBound(action.cardId,cardFor),
  rows:all.filter(e=>stock.has(id(e))||e.tags?.CONTROLLER===owner&&e.tags.ZONE==='HAND').map(e=>structuredClone(e))};
}
function verify(action,before,after){
 const e=action.tavernStealExpected,p=before?.tavernStealProof,q=after?.tavernStealProof,a=before?.entity,b=after?.entity;
 if(action.kind!=='activate'||!IDS.has(action.cardId)||!e||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||!p?.definitionBound||!q?.definitionBound||!equal(p.expected,e)||!equal(p.context,e.context)||!equal(q.context,e.context)
  ||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark
  ||!a||!b||[a,b].some(r=>r.id!==e.sourceEntityId||r.cardId!==e.sourceCardId||r.controller!==e.owner||r.cardType!=='MINION')
  ||a.zone!=='PLAY'||b.zone!=='PLAY'&&!e.mayMerge
  ||before.gold!==e.goldBefore||!integer(after.gold)
  ||!(action.tavernStealOutcomeReceipts?.length
    ?action.tavernStealOutcomeReceipts.some(r=>r.gold===after.gold)
    :after.gold===(action.resolvedStealGold??e.goldBefore-e.cost)))return false;
 const beforeIds=new Set(e.handBefore.map(r=>r.id)),arrivals=q.rows.filter(r=>!beforeIds.has(id(r))&&r.tags?.CONTROLLER===e.owner&&r.tags.ZONE==='HAND'),
  stolen=e.stock.filter(s=>arrivals.some(r=>id(r)===s.id&&r.cardId===s.cardId));
 if(stolen.length!==e.count||b.zone!=='PLAY'){
  const merged=e.mayMerge&&mergeReceipt(action,before,after);
  return !!merged?.confirmed&&(b.zone==='PLAY'||merged.consumedIds.includes(b.id));
 }
 if(!e.orders.some(order=>order.every(entityId=>stolen.some(r=>r.id===entityId))))return false;
 for(const s of stolen){const old=p.rows.find(r=>id(r)===s.id),next=arrivals.find(r=>id(r)===s.id);
  if(!old||old.cardId!==s.cardId||old.tags.CONTROLLER!==e.shopOwner||old.tags.ZONE!=='PLAY'
   ||next.tags.CARDTYPE!=='MINION'||!['CONTROLLER','ZONE'].every(k=>current.currentTag(next,k)
    &&next.tagSources?.[k]?.channel==='PowerTaskList'&&next.tagSources[k].line>p.watermark&&next.tagSources[k].line<=q.watermark))return false;
 }
 return true;
}
function mergeReceipt(action,before,after){
 const view=require('./resource-payment-join').views(action,before,after,'stock');if(!view)return null;
 ({before,after}=view);
 const e=action.tavernStealExpected,p=before.tavernStealProof,q=after.tavernStealProof,
  observedHand=proof=>proof.rows.filter(r=>r.tags.CONTROLLER===e.owner&&r.tags.ZONE==='HAND')
   .map(r=>({id:r.id,cardId:r.cardId,cardType:r.tags.CARDTYPE,controller:r.tags.CONTROLLER,zone:r.tags.ZONE})),
  result=_reqTripleReward().verifyGeneratedAcquisition({...e,requested:e.count,arrivals:e.count},p,q,
   {...before,handCards:observedHand(p)},{...after,handCards:observedHand(q)},
   {creatorIds:[e.sourceEntityId],receiptAction:action,stockSources:e.stock,acceptCard:row=>e.stock.some(s=>s.id===row.id&&s.cardId===row.cardId)});
 if(!result.confirmed||!e.orders.some(o=>equal(o.slice().sort((a,b)=>a-b),result.incomingIds.slice().sort((a,b)=>a-b))))return null;
 for(const entityId of result.incomingIds){const old=p.rows.find(r=>id(r)===entityId),s=e.stock.find(s=>s.id===entityId);
  if(!old||old.cardId!==s.cardId||old.tags.CONTROLLER!==e.shopOwner||old.tags.ZONE!=='PLAY')return null;}
 return result;
}
function resolveOutcome(action,before,after){
 if(!verify(action,before,after))return null;
 const proof=after.tavernStealProof,e=action.tavernStealExpected;
 const merged=e.mayMerge?mergeReceipt(action,before,after):null;
 for(const [index,entry]of(action.tavernStealOutcomeReceipts||[]).entries()){
  if(after.gold!==entry.gold)continue;
  if(entry.merges?.length){
   if(!merged?.confirmed||entry.merges.length!==merged.merges.length||!entry.order.every(id=>merged.incomingIds.includes(id))
    ||entry.merges.some(m=>!merged.merges.some(a=>a.goldenCardId===m.goldenCardId
      &&equal(a.consumedIds.slice().sort((a,b)=>a-b),[m.source.id,...m.owned.map(s=>s.id)].sort((a,b)=>a-b)))))continue;
  }else if(entry.mixedMerge){
   const m=merged?.merges?.[0],allowed=new Set(entry.mixedMerge.eligibleIds);
   if(!merged?.confirmed||merged.merges.length!==1||!entry.order.every(id=>merged.incomingIds.includes(id))
    ||!m||m.consumedIds.length!==entry.mixedMerge.requiredCopies||!m.consumedIds.includes(entry.mixedMerge.sourceId)
    ||m.consumedIds.filter(id=>id!==entry.mixedMerge.sourceId).some(id=>!allowed.has(id)))continue;
  }else if(merged?.confirmed||!entry.order.every(entityId=>proof.rows.some(r=>id(r)===entityId&&r.tags.CONTROLLER===e.owner&&r.tags.ZONE==='HAND')))continue;
  const variant={...action,tavernStealOutcomeReceipts:null,resolvedStealGold:entry.gold,resourceGrowthExpected:entry.resourceGrowthExpected};
  if(!entry.resourceGrowthExpected||require('./resource-growth').verifyResourceGrowth(variant,before,after))return {action:variant,index};
 }
 return null;
}
// The current stock enters hand (and may merge) before Lich's own damage.
// Reuse the complete transition enumerator and the same native terminal V.
function completeLichNative(node,candidate,options,transition,spending){
 const result=require('./activation-model').completeNative(node,candidate,options,transition,spending),
  expected=result.activationNativeStatsExpected,outcomes=result.admissibleOutcomes?.outcomes;
 if(expected&&outcomes){
  const mixedIds=new Set(outcomes.flatMap(s=>s.flags?.tripleObservationRequired?.mixed?.eligibleIds||[]));
  if(mixedIds.size>0){
   const frames=require('./played-dragon-growth');
   expected.knownIds=expected.knownIds.filter(id=>!mixedIds.has(id));
   expected.before=frames.frame(node,expected.knownIds,null,{includeShop:expected.includeShop});
   expected.outcomes=outcomes.map(s=>frames.frame(s,expected.knownIds,null,{includeShop:expected.includeShop}));
  }
  expected.heroResourcesBefore={rawHealth:node.rawHealth,armor:node.armor};
  expected.heroResourceOutcomes=outcomes.map(s=>({rawHealth:s.rawHealth,armor:s.armor}));
  expected.scope='owned-stock-acquisition-then-native-hero-damage';
  result.admissibleOutcomes.source.expectedDigest=require('node:crypto').createHash('sha256').update(JSON.stringify(expected)).digest('hex');
 }
 return result;
}
function projectLichDamage(node,draft,candidate,cards){
 const action=candidate.action;
 if(action.kind!=='heroPower'||action.cardId!=='TB_BaconShop_HP_049')return {status:'not-applicable'};
 if(node.activationNativeSkip)return {status:'observation-boundary',reason:'lich-native-damage-outcomes-unobserved'};
 const source=node.heroPowers.find(e=>e.id===action.entityId&&e.cardId===action.cardId),
  sdkApi=_reqSdkEndTurn(),
  mixed=draft.flags?.tripleObservationRequired?.mixed;
 if(mixed){
  const mixedIds=new Set(mixed.eligibleIds||[]),mappings=sdkApi.sdk().mappings;
  if((draft.board||[]).some(e=>mixedIds.has(e.id)&&(mappings[e.cardId]?.onHeroDamaged||mappings[e.cardId]?.afterHeroDamaged)))
   return {status:'observation-boundary',reason:'lich-mixed-triple-damage-callback-order-unobserved'};
 }
 const result=sdkApi.project(draft,source,{cards,random:node.activationNativeRandom,
   primaryHeroDamage:{amount:action.tavernStealExpected.healthPrice}});
 if(result.status==='modeled'&&mixed){
  const mixedIds=new Set(mixed.eligibleIds||[]);
  if((result.events||[]).some(ev=>ev.targetId!=null&&mixedIds.has(Number(ev.targetId))))
   return {status:'observation-boundary',reason:'lich-mixed-triple-damage-callback-order-unobserved'};
 }
 if(result.status==='modeled')draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events];
 return result;
}
function candidates({action,source,cost,ctx,brain,durationMs}){
 const payLife=require('./life-payment').plan;
 if(action.cardId!=='TB_BaconShop_HP_049'||source?.tags?.CONTROLLER!==ctx.playerId
  ||source.tags.ZONE!=='PLAY'||source.tags.CARDTYPE!=='HERO_POWER'||source.tags.COST!==cost)return [];
 return ctx.shop.filter(e=>(action.targets||[]).includes(e.id)).map(target=>{
  const expected={targetEntityId:target.id,targetCardId:target.cardId,healthPrice:2};
  return {action:{...action,target:target.id,tavernStealExpected:expected,
    reason:`夜鬼淘金：花${cost}金并受到2点伤害，拿取${brain.card(target.cardId)?.name||target.cardId}；到账后重算`},
   cost,durationMs,utility:0,shopEntity:target.id,addHand:target,terminal:true,
   modelBoundary:'targeted-tavern-card-arrival-requires-observation',
   validate:node=>node.hand.length<(node.handMax??10)
    &&node.shop.some(e=>e.id===target.id&&e.cardId===target.cardId)
    &&payLife({rawHealth:node.rawHealth,armor:node.armor,price:2})?.allowed===true};
 });
}
function blockedLichCandidates({action,source,ctx,brain,durationMs,handBlocked}){
 const cost=source?.tags?.COST;
 if(!integer(cost)||source.tags.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='PLAY'||source.tags.CARDTYPE!=='HERO_POWER'
  ||(handBlocked?ctx.hand.length<ctx.handMax:ctx.gold>=cost))return [];
 const triple=_reqTripleReward();
 return ctx.shop.filter(e=>(action.targets||[]).includes(e.id)).map(target=>{
  const planned={...action,target:target.id,targets:[target.id]},cache=new WeakMap();
  const resolve=node=>{
   if(node.hand.length>=node.handMax)return null;
   if(!cache.has(node)){
    const power=node.heroPowers.find(e=>id(e)===source.id&&e.cardId===source.cardId),price=power?.tags?.COST,
     currentTarget=node.shop.find(e=>e.id===target.id&&e.cardId===target.cardId);
    const base=power&&!power.used&&power.tags.EXHAUSTED!==1&&currentTarget&&integer(price)&&node.gold>=price
     ?candidates({action:planned,source:power,cost:price,ctx:node,brain,durationMs})[0]:null;
    cache.set(node,base?.validate(node)?triple.decorateTripleCandidate(base,{ctx:node,cards:brain.cards}):null);
   }
   return cache.get(node);
  };
  return {action:planned,cost,utility:0,durationMs,terminal:true,forecastOnly:true,
   candidateForState:resolve,actionForState:node=>resolve(node)?.action??null,costForState:node=>resolve(node)?.cost??null,
   validate:node=>!!resolve(node),apply:()=>false};
 });
}
module.exports={IDS,definitionBound,inspect,buildCandidates,blockedCandidate,completeTransitions,validateAction,capture,verify,resolveOutcome,candidates,blockedLichCandidates,completeLichNative,projectLichDamage,forecastOrder};
