'use strict';
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
const _reqStateSemantics = () => require('./state-semantics');
// Recruit payment/input adapter over the existing consume implementation and
// SDK callbacks. It does not add an end-of-turn trigger to the Activate actor.
const equal=require('node:util').isDeepStrictEqual,current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 slots=require('../data/current-script-slots'),runtime=require('./spell-runtime-context'),sdk=require('./sdk-end-turn'),present=require('../data/observed-values').present,
 IDS=new Set(['BG36_503','BG36_503_G']),integer=n=>Number.isSafeInteger(n)&&n>=0,projections=new WeakMap(),observedProofs=new WeakMap(),
 hash=x=>require('node:crypto').createHash('sha256').update(JSON.stringify(x)).digest('hex'),
 keys=['DIVINE_SHIELD','TAUNT','WINDFURY','REBORN','VENOMOUS','POISONOUS','STEALTH'];
function actor(ctx,e,cardFor,{spent=false,forecastDeployment=false}={}){
 const c=e&&cardFor(e.cardId),f=e&&require('../data/card-catalog.json').records[e.cardId],raw=e?.tags.INTERACTABLE_OBJECT_COST,
  cost=raw==null?slots.read(e,1).value:current.currentTag(e,'INTERACTABLE_OBJECT_COST')?raw:null,
  exhausted=Object.hasOwn(e?.tags||{},'EXHAUSTED')
   ?current.currentTag(e,'EXHAUSTED')?e.tags.EXHAUSTED:null:current.visible(e)?0:null;
 if(!IDS.has(e?.cardId)||!current.visible(e,{zones:forecastDeployment?['PLAY','HAND']:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
  ||c?.id!==e.cardId||c.dbfId!==f?.identity.dbfId||c.text!==(f.printed.templateText??f.printed.text)
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||!integer(cost)||!(spent?[0,1]:[1]).includes(e.tags.INTERACTABLE_OBJECT)
  ||!(spent?[0,1]:[0]).includes(exhausted))return null;
 return {entityId:e.id,cardId:e.cardId,owner:ctx.playerId,cost,parameter:slots.read(e,1).value};
}
function frame(ctx,{handIds=null}={}){
 const row=e=>({id:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,position:e.tags.ZONE_POSITION??null,
  attack:e.tags.ATK??null,health:e.tags.HEALTH??null,damage:e.tags.DAMAGE??0,
  keywords:Object.fromEntries(keys.map(k=>[k,e.tags[k]??0]))});
 const arrivals=ctx.board.filter(e=>/^BG31_332(?:_G)?$/.test(e.cardId)).map(e=>({entityId:e.id,cardId:e.cardId,remaining:slots.read(e,1).value}));
 return {board:ctx.board.map(row),shop:ctx.shop.map(row),hand:ctx.hand.filter(e=>!handIds||handIds.has(e.id)).map(row),handMax:ctx.handMax,deity:ctx.deity??null,
  ...(arrivals.length?{arrivalCounters:arrivals}:{}),
  trinkets:(ctx.trinkets||[]).map(e=>({id:e.id??e.entityId,cardId:e.cardId,owner:e.tags?.CONTROLLER??ctx.playerId,
   parameters:[1,2].map(n=>slots.read(e,n).value??e['scriptDataNum'+n]??null)})),
  globals:require('./global-info-state').select(ctx)};
}
function inspect(ctx,sourceId,cardFor,diagnose=()=>{},{forecastDeployment=false,forecastBudget=null,cards:cardService=null}={}){
 const fail=reason=>{diagnose(reason);return null;},source=ctx.board?.find(e=>e.id===sourceId),a=actor(ctx,source,cardFor,{forecastDeployment}),context=runtime.stamp(ctx);
 if(!a||!context||ctx.gold<a.cost||!integer(ctx.handMax)||ctx.handMax<1||!Array.isArray(ctx.hand)||ctx.hand.length>ctx.handMax)
  return fail('CONSUME_UNOBSERVED:source-cost-capacity');
 const cards=cardService??require('./automatic-gem-battlecry').forCardFunction(cardFor),binding=require('./end-turn-shop-consume').bind(ctx,source,cards,{activation:true});
 if(!binding?.recipientIds.length||!ctx.shop.some(e=>e.tags.CARDTYPE==='MINION'))return fail('CONSUME_UNOBSERVED:meal-recipient-modifiers');
 // Missing activity/owner/stats must not leak through the legacy arithmetic.
 if(ctx.board.some(e=>!current.visible(e,{zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
  ||![e.tags.ATK,e.tags.HEALTH].every(integer)||!e.tags.HEALTH)
  ||ctx.shop.some(e=>!current.visible(e,{types:['MINION','SPELL','BATTLEGROUND_SPELL'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.botPlayerId))
  return fail('CONSUME_UNOBSERVED:current-rosters');
 let result=sdk.enumerate(ctx,sourceId,{cards,projectedOrder:true,primaryConsume:true,forecastBudget});
 if(result.status!=='enumerated'||!result.worlds.length)return fail('CONSUME_UNMODELED:'+(result.reason||result.status));
 const handIds=new Set(ctx.hand.map(e=>e.id)),generated=w=>w.draft.hand.filter(e=>!handIds.has(e.id)),
  arrivalSources=w=>{const counts=new Map();for(const e of generated(w))counts.set(e.resourceSourceId,(counts.get(e.resourceSourceId)||0)+1);
   return [...counts].sort(([a],[b])=>a-b).map(([entityId,count])=>({entityId,cardId:'BG32_MagicItem_902',count}));},
  initialArrivals=arrivalSources(result.worlds[0]);
 if(result.worlds.some(w=>generated(w).some(e=>e.resourceFamily!=='tavern-spell'||e.sdkArrivalCallbacksApplied!==true
   ||!binding.statues.some(s=>(s.id??s.entityId)===e.resourceSourceId))||!equal(arrivalSources(w),initialArrivals)))
  return fail('CONSUME_UNMODELED:additional-generated-resource-contract');
 const schedules=require('./consume-payment-capacity'),contract=schedules.scheduledContract(ctx,sourceId,a.cost,cardFor,{binding,forecastBudget});
 let payment;
 if(contract.status==='bound'){
  const complete=schedules.enumerateScheduled(ctx,sourceId,{cards,binding,cost:a.cost,initial:result,contract,forecastBudget});
  if(complete.status!=='enumerated')return fail(complete.reason);
  result=complete;payment={status:'bound',join:complete.paymentJoin};
 }else{
  if(contract.status!=='not-applicable')return fail(contract.reason);
  payment=_reqResourcePaymentJoin().plan(ctx,a.cost,initialArrivals,cardFor);
 }
 if(payment.status!=='bound'||binding.statues.length>1&&ctx.handMax-ctx.hand.length===1&&initialArrivals.length){
  if(payment.status!=='bound'&&payment.reason!=='consume-payment-capacity-order-unobserved')return fail(payment.reason);
  const capacity=require('./consume-payment-capacity').enumerate(ctx,sourceId,{cards,binding,cost:a.cost,initial:result,forecastBudget});
  if(capacity.status!=='enumerated')return fail(capacity.reason);
  result=capacity;payment={status:'bound',join:capacity.paymentJoin};
 }
 const spend=require('./economy-investment').goldSpentGrowth.inspect(ctx,{action:{kind:'activate'},cost:a.cost},cards);
 for(const {draft} of result.worlds){
  if(integer(spend.after))draft.globalInfo={...draft.globalInfo,GoldSpentThisGame:spend.after};
  require('./season15/turn-gold-spend').project(ctx,draft,a.cost);
 }
 const capacity=payment.join.scope==='consume-capacity',arrivals=capacity?[]:initialArrivals,
  receiptOutcomes=capacity?payment.join.allocations.map(allocation=>({allocation,arrivals:allocation.primaryArrivals,
   afterHashes:[...new Set(result.worlds.filter(w=>equal(w.capacityAllocation,allocation)).map(w=>hash(frame(w.draft,{handIds}))))].sort()})):null;
 const frames=[...new Map(result.worlds.map(w=>{const f=frame(w.draft,{handIds});return [hash(f),f];})).values()],distinct=frames.length>1,
  expected={schemaVersion:1,context,source:a,sourceEntityId:a.entityId,sourceCardId:a.cardId,cost:a.cost,goldBefore:ctx.gold,
   recipients:binding.recipientIds,shopOwner:ctx.botPlayerId,
   before:frame(ctx),after:distinct?null:frames[0],selection:distinct?'admissible-not-probabilistic':'deterministic',arrivals,paymentJoin:payment.join,
   ...(capacity?{sdkPaymentArrivals:payment.join.totalArrivals,receiptOutcomes}:{}),
   primaryDeityAfter:result.worlds.every(w=>equal(w.draft.deity,result.worlds[0].draft.deity))?structuredClone(result.worlds[0].draft.deity):null,
   outcomeCount:result.worlds.length,afterHashes:frames.map(hash).sort(),implementation:'shared-consume-primary/fixed-sdk-stats-arrival'};
 // An exhaustive distribution already proves a per-body stat/keyword floor.
 // Keep it terminal and clearly separate from any actual selected outcome.
 // The planner can use that retained gain even if its later valuation budget
 // expires; it may refine it by comparing every complete successor as usual.
 if(distinct&&result.worlds.every(w=>equal(w.draft.board.map(e=>[e.id,e.cardId]),ctx.board.map(e=>[e.id,e.cardId]))
  &&equal(frame(w.draft,{handIds}).trinkets,frames[0].trinkets)&&equal(w.draft.deity,result.worlds[0].draft.deity)
  &&equal(w.draft.globalInfo,result.worlds[0].draft.globalInfo))){
  const draft=_reqStateSemantics().makeSearchState(result.worlds[0].draft),events=[];
  draft.board=draft.board.map(e=>{const all=result.worlds.map(w=>w.draft.board.find(b=>b.id===e.id)),old=ctx.board.find(b=>b.id===e.id),
   temporary=result.worlds.map(w=>w.events.filter(v=>v.targetId===e.id&&v.lifetime==='until-next-turn').reduce((n,v)=>n+(v.health||0),0)),
   temporaryHealth=Math.min(...temporary),permanentHealth=Math.min(...all.map((b,i)=>b.tags.HEALTH-old.tags.HEALTH-temporary[i])),
   attack=Math.min(...all.map(b=>b.tags.ATK)),health=old.tags.HEALTH+permanentHealth+temporaryHealth,
   tags={...e.tags,ATK:attack,HEALTH:health,...Object.fromEntries(keys.map(k=>[k,
    all.every(b=>present(b.tags[k]))
     ?k==='DIVINE_SHIELD'?Math.min(...all.map(b=>Number.isSafeInteger(b.tags[k])?b.tags[k]:1)):1:0]))};
   if(attack!==old.tags.ATK||permanentHealth)events.push({sourceEntityId:sourceId,targetId:e.id,
    attack:attack-old.tags.ATK,health:permanentHealth,trigger:'complete-consume-guaranteed-floor'});
   if(temporaryHealth)events.push({sourceEntityId:e.id,targetId:e.id,attack:0,health:temporaryHealth,
    lifetime:'until-next-turn',trigger:'complete-consume-guaranteed-temporary-floor'});
   return {...e,tags};
  });
  draft.shop=draft.shop.filter(e=>result.worlds.every(w=>w.draft.shop.some(b=>b.id===e.id&&b.cardId===e.cardId)));
  // Other resources and all non-stat state must agree before this floor can
  // close a terminal plan. Otherwise retain the full multi-world comparison.
  const common=d=>({...d,board:d.board.map(e=>({...e,tags:{...e.tags,ATK:null,HEALTH:null,
   ...Object.fromEntries(keys.map(k=>[k,null]))}}))}),base=common(result.worlds[0].draft),
   terminalSafe=!expected.arrivals.length&&!expected.sdkPaymentArrivals&&!expected.paymentJoin.variableArrivalCount
    &&result.worlds.every(w=>equal(common(w.draft),base));
  result.guaranteed={draft,events,terminalSafe};
 }
 projections.set(expected,result);return expected;
}
function buildCandidates({action,entity,ctx,brain,durationMs,diagnostics=[],forecastDeployment=false,forecastBudget=null}){
 const cardFor=id=>brain.card(id),cache=new Map(),expected=(node,options={})=>{
  // Search clones the root. Reusing by complete semantic state avoids running
  // every SDK timing again inside the much shorter planning time allowance.
  const key=_reqStateSemantics().hashSearchState(node);
  if(!cache.has(key)){
   const result=inspect(node,entity.id,cardFor,r=>{if(node===ctx)diagnostics.push({action,reason:r});},{forecastDeployment,forecastBudget:options.forecastBudget??null,cards:brain.cards});
   if(!result&&options.forecastBudget&&options.forecastBudget.now('consume.expected-budget')>=options.forecastBudget.deadline)return null;
   cache.set(key,result);
  }
  return cache.get(key);
 },initial=expected(ctx,{forecastBudget});if(!initial)return [];
 const bind=(node,options)=>{const e=expected(node,options);return e&&e.cost===initial.cost?{...action,cardId:entity.cardId,target:null,
  activation:{kind:'demons-consume-tavern',cost:e.cost,multiplier:entity.cardId.endsWith('_G')?2:1},consumeActivationExpected:e,
  ...(e.after?{growthRouteIds:['observed-activate-stat-growth'],activationGrowthExpected:{sourceEntityId:entity.id,sourceCardId:entity.cardId,
   recipients:e.after.board.flatMap(r=>{const b=e.before.board.find(x=>x.id===r.id),attack=r.attack-b.attack,health=r.health-b.health;
    return attack||health?[{entityId:r.id,cardId:r.cardId,attack,health}]:[];})}}:{}),
  reason:'发动恶魔吞食：按当前商店、吞魔之爪与完整可能结果比较，实际到账后重算'}:null;};
 const applyWorld=(draft,node,world)=>{
  for(const k of ['board','hand','shop','deity','globalInfo','trinkets','questEntities','questRewardEntities'])draft[k]=structuredClone(world.draft[k]);
  if(initial.arrivals.length||initial.sdkPaymentArrivals||initial.paymentJoin.variableArrivalCount){
   // SDK has already invoked arrival callbacks. Keep the known quantities as
   // pending receipts rather than hand IDs that competing producers can use.
   const owned=new Set(node.hand.map(e=>e.id));draft.hand=draft.hand.filter(e=>owned.has(e.id));
   draft.flags={...draft.flags,consumePayoutObservationRequired:{expected:expected(node)}};
  }
  draft.flags={...draft.flags,activated:{...draft.flags?.activated,[entity.id]:true}};
  draft.transitionEvents=[...(draft.transitionEvents||[]),...world.events.map((e,i)=>({...e,sourceId:String(entity.id),targetId:String(e.targetId),
   effectId:'recruit-consume:'+i,phase:'recruit',lifetime:e.lifetime??'permanent',benefit:(e.attack||0)+(e.health||0),uncertainty:'deterministic'}))];return true;
 };
 const candidate={action:bind(ctx),actionForState:bind,cost:initial.cost,utility:0,durationMs,
  terminal:initial.selection!=='deterministic'||initial.arrivals.length>0||!!initial.sdkPaymentArrivals,
  terminalForState:node=>{const e=expected(node);return e?.selection!=='deterministic'||e.arrivals.length>0||!!e.sdkPaymentArrivals;},
  validate:node=>!node.flags?.activated?.[entity.id]&&!!expected(node),
  apply:(draft,node)=>{const e=expected(node);if(!e||node.flags?.activated?.[entity.id])return false;
   if(e.selection==='deterministic')return applyWorld(draft,node,projections.get(e).worlds[0]);
   const floor=projections.get(e).guaranteed;if(floor){
    applyWorld(draft,node,floor);draft.flags={...draft.flags,consumeOutcomeFloor:{sourceEntityId:entity.id,
     scope:'complete-enumeration-component-floor',completeOutcomes:e.outcomeCount,actualOutcomeObserved:false}};return true;
   }
   draft.flags={...draft.flags,activated:{...draft.flags?.activated,[entity.id]:true}};return true;
  },boundedOutcomesFor:(node,{transition}={})=>{
   const e=expected(node),r=e&&projections.get(e);if(e?.selection!=='admissible-not-probabilistic'||!transition)return null;
    return {scope:'admissible-not-probabilistic',expectedCount:r.worlds.length,outcomeAt:i=>{
    if(!r.worlds[i])return null;const result=transition({...candidate,action:bind(node),
     consumeOutcomeBound:true,
     ...(e.paymentJoin.variableArrivalCount?{consumeOutcomeChoice:r.worlds[i].capacityAllocation}:{}),
     apply:(draft,parent)=>applyWorld(draft,parent,r.worlds[i])});
    return ['known','observation_boundary'].includes(result.status)?result.nextState:null;
   }};
  }};
 // Close one known current action before refining a wide exact distribution.
 // Both variants share the SDK proof, payment, transition and value ledger.
 // The second variant still compares exact outcomes when time permits.
 if(initial.outcomeCount>64&&projections.get(initial)?.guaranteed?.terminalSafe){
  const floor={...candidate,consumeOutcomeBound:true,terminal:true,terminalForState:()=>true,
   modelBoundary:'consume-complete-component-floor-requires-observation',boundedOutcomesFor:undefined,
   validate:node=>candidate.validate(node)&&!!projections.get(expected(node))?.guaranteed?.terminalSafe,
   apply:(draft,node)=>{
    const e=expected(node);if(!projections.get(e)?.guaranteed?.terminalSafe||candidate.apply(draft,node)===false)return false;
    draft.flags={...draft.flags,consumeFloorObservationRequired:{sourceEntityId:entity.id,completeOutcomes:e.outcomeCount,
     scope:'complete-native-component-floor; actual assignment requires observation',actualOutcomeObserved:false}};return true;
   }};
  return [floor,candidate];
 }
 return [candidate];
}
function observedProof(state,ctx,sourceId,cardFor){
 if(!ctx)return null;
 const key=sourceId+'|'+_reqStateSemantics().hashSearchState(ctx);
 let cache=observedProofs.get(state);if(!cache){cache=new Map();observedProofs.set(state,cache);}
 const hit=cache.get(key);
 // Observations and lookup results are read again. Only the expensive native
 // proof is reused; legal options, input checks and receipt watermarks stay live.
 if(hit&&hit.engine===sdk.sdk().engine&&hit.definitions.every(d=>equal(cardFor(...d.args),d.card)))
  return structuredClone(hit.expected);
 const definitions=new Map();let reusable=true;
 const lookup=(...args)=>{const card=cardFor(...args),id=JSON.stringify(args);
  if(!definitions.has(id))try{definitions.set(id,{args,card:structuredClone(card)});}catch{reusable=false;}
  return card;
 };
 const expected=inspect(ctx,sourceId,lookup);
 if(expected&&reusable){
  cache.set(key,{engine:sdk.sdk().engine,definitions:[...definitions.values()],expected:structuredClone(expected)});
  while(cache.size>2)cache.delete(cache.keys().next().value);
 }
 return expected;
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=observedProof(state,ctx,action.entityId,cardFor);
 return !!e&&equal(e,action.consumeActivationExpected)&&action.activation?.kind==='demons-consume-tavern'&&action.activation.cost===e.cost;
}
// Reuse the same full candidate transition for every already-enumerated SDK
// world. The planner's existing bounded-transition comparator evaluates the
// whole set; no acquisition count or favorable callback order is selected.
function completeTransitions(node,candidate,transition,budget=null){
 const expired=()=>budget&&budget.now('consume.complete-transition')>=budget.deadline,
  timeout=()=>({status:'unsupported',reasons:['admissible-time-budget']});
 if(expired())return timeout();
 const expected=candidate.action.consumeActivationExpected??(
  candidate.action.targetBuffExpected?.scope==='fixed-SDK-target-guaranteed-floor'?candidate.action.targetBuffExpected:null);
 if(expected&&!expected.paymentJoin?.variableArrivalCount){
  const results=[],set=candidate.boundedOutcomesFor?.(node,{transition:variant=>{
   const result=transition({...variant,consumeOutcomeBound:true});results.push(result);return result;
  }});
  if(set?.scope!=='admissible-not-probabilistic'||set.expectedCount!==expected.outcomeCount
   ||!Number.isSafeInteger(set.expectedCount)||set.expectedCount<1||set.expectedCount>2048)return null;
  for(let i=0;i<set.expectedCount;i++){if(expired())return timeout();if(!set.outcomeAt(i))return null;}
 if(expired())return timeout();
  if(results.length!==set.expectedCount||results.some(r=>!['known','observation_boundary'].includes(r.status)||!r.nextState))return null;
  const outcomes=[];
  for(const result of results){
   const nested=result.admissibleOutcomes;
   if(nested){
    if(nested.scope!=='admissible-not-probabilistic'||nested.completeTransitions!==true
     ||!Array.isArray(nested.outcomes)||nested.outcomes.length!==nested.expectedCount||nested.expectedCount<1)return null;
    outcomes.push(...nested.outcomes);
   }else outcomes.push(result.nextState);
   if(outcomes.length>2048)return null;
  }
  if(expired())return timeout();
  const floor=transition({...candidate,consumeOutcomeBound:true});
  if(expired())return timeout();
  if(!floor?.nextState)return null;
  return {...floor,status:'observation_boundary',admissibleOutcomes:{scope:'admissible-not-probabilistic',
   completeTransitions:true,terminalObservation:true,expectedCount:outcomes.length,outcomes,
   source:{scope:'complete-current-consume-outcomes',actionKind:candidate.action.kind,sourceEntityId:expected.sourceEntityId,
    sourceCardId:expected.sourceCardId,primaryOutcomes:expected.outcomeCount,completeOutcomes:outcomes.length,expectedDigest:hash(expected)}}};
 }
 const entries=[],set=candidate.boundedOutcomesFor?.(node,{transition:variant=>{
  const result=transition(variant);entries.push({result,allocation:variant.consumeOutcomeChoice});return result;
 }});
 if(!set||!Number.isSafeInteger(set.expectedCount)||set.expectedCount<1||set.expectedCount>2048)return null;
 for(let i=0;i<set.expectedCount;i++){if(expired())return timeout();if(!set.outcomeAt(i))return null;}
 if(expired())return timeout();
 if(entries.length!==set.expectedCount||entries.some(e=>!e.allocation||!['known','observation_boundary'].includes(e.result.status)))return null;
 const fallback=[...entries].sort((a,b)=>a.allocation.totalArrivals-b.allocation.totalArrivals)[0].result,
  handIds=new Set(node.hand.map(e=>e.id)),receipts=entries.map(({result,allocation})=>({
   allocation,totalArrivals:allocation.totalArrivals,resourceGrowthExpected:result.resourceGrowthExpected??null,
   afterFrame:frame(result.nextState,{handIds}),
   resourceFrame:{deity:result.resourceGrowthExpected?.deity?.after??null,
    recipients:(result.resourceGrowthExpected?.recipients||[]).map(e=>({entityId:e.entityId,
     attack:e.before.attack+e.attack,health:e.before.health+e.health}))}}));
 return {...fallback,status:'observation_boundary',consumeOutcomeReceipts:receipts,
  admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
   expectedCount:entries.length,outcomes:entries.map(e=>e.result.nextState),
   source:{scope:'complete-current-consume-payment-capacity-worlds',entityId:candidate.action.entityId}}};
}
function capture(state,action,cardFor){const ctx=runtime.fromState(state,cardFor),arrival=require('./activation-spell-payout').capture(state,action,cardFor);
 arrival.hand=arrival.hand.map(row=>{const c=cardFor(row.cardId);return {...row,consumeSpellDefinition:c&&Object.fromEntries(
  ['id','dbfId','type','set','text'].map(k=>[k,c[k]]))};});
 const {line,frames:consumeFrames}=require('./consume-attachment').captureGroups(state,action);
 return {watermark:state.parser?.ptlPowerLines,line,consumeFrames,
 context:ctx&&runtime.stamp(ctx),source:ctx&&actor(ctx,ctx.board.find(e=>e.id===action.entityId),cardFor,{spent:true}),
 frame:ctx&&frame(ctx,{handIds:new Set(action.consumeActivationExpected?.before.hand.map(e=>e.id)||[])}),
 arrival,expected:observedProof(state,ctx,action.entityId,cardFor)};}
function arrivalSource(e,p,q,row){
 const sources=new Set(e.arrivals.map(s=>s.entityId)),entry=row.zoneTransitions?.find(z=>z.cardId===row.cardId&&z.to==='HAND'&&z.initial&&z.channel==='PowerTaskList'
  &&z.line>p.arrival.watermark&&z.line<=q.arrival.watermark&&z.causes?.some(f=>f.type==='POWER'
   &&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===e.source.owner&&f.channel==='PowerTaskList'
   &&f.line>p.arrival.watermark&&f.line<=z.line));
 if(!entry)return null;
 if(sources.has(row.tags.CREATOR))return row.tags.CREATOR;
 const causes=entry.causes.filter(f=>sources.has(f.entityId)&&f.cardId==='BG32_MagicItem_902'
  &&f.owner===e.source.owner&&f.channel==='PowerTaskList');
 return causes.reduce((last,f)=>!last||f.line>last.line?f:last,null)?.entityId??null;
}
function verifyArrivals(e,p,q,before,after,{closed=null}={}){
 const expected={owner:e.source.owner,sourceEntityId:e.sourceEntityId,handBefore:e.before.hand.filter(r=>r.id!==closed).map(r=>({
  id:r.id,cardId:r.cardId,cardType:before.handCards?.find(h=>h.id===r.id)?.cardType,controller:r.owner,zone:'HAND'})).sort((a,b)=>a.id-b.id),
   arrivals:e.arrivals.reduce((n,s)=>n+s.count,0)};
 if(!expected.arrivals)return equal((before.handCards||[]).map(r=>r.id).sort(),(after.handCards||[]).map(r=>r.id).sort());
 if(!require('./activation-spell-payout').verifyArrivals(expected,p.arrival,q.arrival,before,after,{
  creatorIds:[e.sourceEntityId,...e.arrivals.map(s=>s.entityId)],acceptCard:(r,row)=>{
   const c=row?.consumeSpellDefinition,f=c&&require('../data/card-catalog.json').records[c.id];
   return ['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType)&&c?.id===r.cardId&&c.type==='Battleground_spell'
    &&c.set==='Battlegrounds'&&c.dbfId===f?.identity.dbfId&&c.text===(f.printed.templateText??f.printed.text);
  }}))return false;
 const old=new Set(e.before.hand.map(r=>r.id)),counts=new Map();
 for(const row of q.arrival.hand.filter(r=>!old.has(r.id))){
  const source=arrivalSource(e,p,q,row);
  if(!source)return false;counts.set(source,(counts.get(source)||0)+1);
 }
 return e.arrivals.every(s=>counts.get(s.entityId)===s.count);
}
function verify(action,before,after){
 const attempt=action;delete attempt.consumeActivationReceipt;
 const root=action.consumeActivationExpected;
 action=_reqResourcePaymentJoin().resolve(action,before,after);if(!action)return false;
 const joined=_reqResourcePaymentJoin().views(action,before,after,'consume');if(!joined)return false;
 ({before,after}=joined);
 const e=action.consumeActivationExpected,p=before?.consumeActivationProof,q=after?.consumeActivationProof;
 if(!(IDS.has(action.cardId)&&e?.schemaVersion===1&&e.sourceEntityId===action.entityId&&e.sourceCardId===action.cardId
  &&equal(root,p?.expected)&&equal(e.context,p.context)&&equal(e.context,q?.context)&&equal(e.source,q.source)
  &&Number.isSafeInteger(p.watermark)&&q.watermark>p.watermark&&equal(e.before,p.frame)
  &&before.gold===e.goldBefore&&after.gold===before.gold-e.cost))return false;
 const normalized=structuredClone(q.frame),growth=action.resourceGrowthExpected?.deity,closed=_reqResourcePaymentJoin().openedId(action);
 if(growth&&!e.sdkPaymentArrivals){
  if(!e.primaryDeityAfter||!equal(growth.before,e.before.deity)||!equal(growth.after,normalized.deity))return false;
  normalized.deity=structuredClone(e.primaryDeityAfter);
 }
 if(closed!=null){
  const old=e.before.hand.find(r=>r.id===closed);if(!old||normalized.hand.some(r=>r.id===closed))return false;
  const order=e.before.hand.filter(r=>r.id!==closed).map(r=>r.id);
  if(!equal(normalized.hand.map(r=>r.id),order))return false;
  normalized.hand=normalized.hand.map(r=>({...r,position:e.before.hand.find(b=>b.id===r.id).position}));
  if(e.paymentJoin?.sdkOpenedChestId!==closed)normalized.hand.push(old);
  normalized.hand.sort((a,b)=>a.position-b.position);
  before={...before,handCards:before.handCards.filter(r=>r.id!==closed)};
 }
 if(!e.afterHashes.includes(hash(normalized))||!verifyArrivals(e,p,q,before,after,{closed}))return false;
 const frames=q.consumeFrames.filter(f=>f.line>p.line&&f.completedAtSource.line<=q.line),
  mealIds=e.before.shop.filter(r=>!q.frame.shop.some(row=>row.id===r.id)).map(r=>r.id),
  meals=frames.length===1?require('./consume-attachment').groupMeals(frames[0],{owner:e.source.owner,shopOwner:e.shopOwner,
   recipientIds:e.recipients,mealIds,factor:action.cardId.endsWith('_G')?2:1}):[];
 if(meals.length)attempt.consumeActivationReceipt={sourceEntityId:action.entityId,sourceCardId:action.cardId,
  frameId:frames[0].frameId,meals};
 return true;
}
function resolveOutcome(action,before,after){
 const resolved=_reqResourcePaymentJoin().resolve(action,before,after),
  allocation=resolved?.consumeActivationExpected?.resolvedAllocation;
 if(!allocation)return null;
 for(const[index,entry]of(action.consumeOutcomeReceipts||[]).entries()){
  if(!equal(entry.allocation,allocation)||entry.totalArrivals!==allocation.totalArrivals)continue;
  const frame=entry.resourceFrame;
  if(frame?.deity&&(!after.deity||after.deity.attack!==frame.deity.attack||after.deity.health!==frame.deity.health)
   ||frame?.recipients.some(r=>{const actual=after.resourceGrowthRows?.find(e=>e.id===r.entityId);
    return !actual||actual.attack!==r.attack||actual.health!==r.health;}))continue;
  const variant={...action,consumeOutcomeReceipts:null,resourceGrowthExpected:entry.resourceGrowthExpected};
  if(verify(variant,before,after)&&(!variant.resourceGrowthExpected
   ||require('./resource-growth').verifyResourceGrowth(variant,before,after)))
   return {action:variant,index,arrivals:entry.totalArrivals};
 }
 return null;
}
module.exports={IDS,actor,frame,inspect,buildCandidates,validateAction,capture,verify,arrivalSource,completeTransitions,resolveOutcome};
