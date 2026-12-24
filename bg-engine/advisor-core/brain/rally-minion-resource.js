'use strict';
const _reqTripleReward = () => require('./triple-reward');
// Quantity-only recruit resource prefix over the frozen SDK primary. Pool
// members are eligibility bounds, never selected or usable forecast cards.
const equal=require('node:util').isDeepStrictEqual,rally=require('./rally-replay'),shared=require('./sdk-end-turn'),
 runtime=require('./spell-runtime-context'),payout=require('./activation-spell-payout'),
 {normalizeRace,sameRaceList}=require('../data/race-alias'),{seasonCardData}=require('../data/season-card-data'),
 frozen=require('../data/card-catalog.json').records,integer=n=>Number.isSafeInteger(n)&&n>=0,
 CHARISMA='BG36_MidGameEffect_000t3e2',
 DEFS={BG36_242:'chromadrake',BG36_242_G:'chromadrake',BG36_204:'beast',BG36_204_G:'beast',
  BG36_360t5:'majority',BG36_360_Gt5:'majority'},
 charismaCandidate=e=>e?.tags?.BACON_RALLY===1&&e.enchantments?.some(m=>m.cardId===CHARISMA),
 supports=e=>Object.hasOwn(DEFS,e?.cardId)||charismaCandidate(e)===true;
function charismaBinding(target,owner,cardFor){
 const gift=charismaCandidate(target)&&require('./spell-siphon').copyableNonCastGift(target,owner,cardFor,CHARISMA);
 return gift?.attachment??null;
}
const seasonFor=ctx=>ctx?.mode==='solo'?seasonCardData(ctx.clientBuild??ctx.game?.clientBuild):null;
const service=(fn,season)=>season?require('../engine/season15-runtime').season15Runtime().cards
 :require('./automatic-gem-battlecry').forCardFunction(fn);
function definition(c,records){const f=c&&records[c.id];return c?.type==='Minion'&&c.set==='Battlegrounds'&&c.dbfId===f?.identity.dbfId
 &&c.text===(f?.printed.templateText??f?.printed.text)&&sameRaceList(c.races,f.printed.races);}
function tribePool(races,tier,cardFor,mode=null,clientBuild=null){
 const cards=service(cardFor,seasonFor({mode,clientBuild})),api=shared.sdk(cards),data=shared.projectionData(cards,mode),
  ids=new Set(),oldPick=api.random.pickRandom;
 try{api.random.pickRandom=pool=>{for(const c of pool)if(c?.id)ids.add(c.id);return null;};
  for(const race of races)data.getRandomMinionForTribe(api.engine.Race[normalizeRace(race)],tier);
 }finally{api.random.pickRandom=oldPick;}
 return [...ids].sort();
}
function eligible(ctx,kind,cardFor){
 const season=seasonFor(ctx);
 if(kind==='chromadrake')return {ids:[...shared.sdk(service(cardFor,season)).chromadrakeIds].sort(),selection:{kind}};
 if(!integer(ctx.tier)||ctx.tier<1||ctx.tier>6)return null;
 const majority=kind==='majority'?require('./minion-acquisition-native').currentMajority(ctx,cardFor):null;
 if(majority&&majority.status!=='bound')return null;
 const races=majority?majority.races:['BEAST'];
 return {ids:tribePool(races,ctx.tier,cardFor,ctx.mode,season?.clientBuild),selection:{kind,tier:ctx.tier,races,...(majority?{majority}: {})}};
}
function majorityPool(ctx,cardFor){
 const pool=eligible(ctx,'majority',cardFor),records=seasonFor(ctx)?.catalog.records??frozen;
 if(!pool?.ids.length||pool.ids.some(id=>!definition(cardFor(id),records)))return null;
 return {poolCardIds:pool.ids,races:pool.selection.races};
}
function acquisitionBounds(ctx,batches,cardFor){
 const poolCardIds=[...new Set(batches.flatMap(b=>b.poolCardIds))].sort(),copies=require('./copy-eligibility'),
  requested=batches.reduce((total,b)=>total+b.requested,0),arrivals=Math.min(requested,ctx.handMax-ctx.hand.length),
  automaticMergePossible=typeof ctx.heroCardId!=='string'||!ctx.heroCardId
   ||_reqTripleReward().possibleMixedAcquisition(ctx,batches,cardFor)||poolCardIds.some(cardId=>
   copies.copyEligibility({cardId,tags:{CARDTYPE:'MINION'}},cardFor).eligible
   &&copies.eligibleCopies([...(ctx.board||[]),...ctx.hand],cardId,cardFor).length
    +batches.reduce((n,row)=>n+(row.poolCardIds.includes(cardId)?row.requested:0),0)>=copies.requiredCopies(ctx,{cardId},cardFor));
 return {poolCardIds,requested,arrivals,burned:automaticMergePossible?null:requested-arrivals,
  burnedBounds:{min:automaticMergePossible?0:requested-arrivals,max:requested-arrivals},automaticMergePossible};
}
function sequence(ctx,base,triggers,cardFor){
 if(base.requested!==triggers.length)return null;
 const batches=triggers.map(trigger=>({...trigger,requested:1}));
 return {...base,...acquisitionBounds(ctx,batches,cardFor),selection:{kind:'sequential-majority',triggers}};
}
// The same fixed primary can be triggered by an actual recruit attack.
// Keep the actor outside this quantity/pool binding: Lionfish is not a243.
function inspectPrimary(ctx,targetId,cardFor,{count=1,onlyGift=false}={},diagnose=()=>{}){
 const fail=reason=>{diagnose(reason);return null;},target=ctx.board?.find(e=>e.id===targetId);
 if(!supports(target))return fail('RALLY_UNMODELED_RESOURCE_PRIMARY');
 if(!rally.bound(target,ctx.playerId,cardFor)||!integer(ctx.handMax)||ctx.handMax<1
  ||!Array.isArray(ctx.hand)||ctx.hand.length>ctx.handMax)return fail('RALLY_UNOBSERVED:resource-target-or-capacity');
 if(!require('./nature-blessing-native').callbackInputsObserved(ctx))return fail('RALLY_UNOBSERVED:resource-callback-inputs');
 const season=seasonFor(ctx),cards=service(cardFor,season),records=season?.catalog.records??frozen,
  api=shared.sdk(cards),gift=charismaBinding(target,ctx.playerId,cardFor),nativeKind=onlyGift?null:DEFS[target.cardId],
  attachments=target.enchantments?.filter(m=>api.mappings[m.cardId]?.rally)||[];
 if(attachments.some(m=>m.cardId!==CHARISMA)||(attachments.length||onlyGift)&&!gift
  ||gift&&!onlyGift&&!nativeKind&&typeof api.mappings[target.cardId]?.rally==='function')
  return fail('RALLY_UNMODELED:composed-resource-primary');
 const mixed=!!gift&&!!nativeKind&&nativeKind!=='majority',
  nativePool=eligible(ctx,nativeKind??'majority',cardFor),giftPool=mixed?eligible(ctx,'majority',cardFor):null,
  pools=mixed?[nativePool,giftPool]:[nativePool];
 if(pools.some(pool=>!pool?.ids.length||pool.ids.some(id=>!definition(cardFor(id),records))))return fail('RALLY_UNOBSERVED:fixed-generation-pool');
 if(!integer(count)||count<1||count>32)return fail('RALLY_UNMODELED:resource-repeat-cap32');
 const resourceRequests=[],giftResourceRequests=mixed?[]:null,
  draft=require('./state-semantics').makeSearchState(ctx),
  result=shared.project(draft,draft.board.find(e=>e.id===targetId),{cards,projectedOrder:true,
   primaryRally:{count,resourceRequests,...(gift?{gift,skipNative:!nativeKind}:{}),...(mixed?{giftResourceRequests}:{})},
   random:{pick:()=>0,offset:0}});
 // The probe's representative IDs have no asset value and never leave here.
 const batches=pools.map(({ids,selection},i)=>({poolCardIds:ids,selection,requests:i?giftResourceRequests:resourceRequests})),
  requested=batches.reduce((n,row)=>n+row.requests.length,0);
 if(result.status!=='modeled'||requested<1||requested>64
  ||batches.some(row=>row.requests.some(id=>!row.poolCardIds.includes(id))))
  return fail('RALLY_UNOBSERVED:SDK-resource-request-shape');
 const quotas=batches.map(({requests,...row})=>({...row,requested:requests.length}));
 return {targetEntityId:targetId,targetCardId:target.cardId,owner:ctx.playerId,heroCardId:ctx.heroCardId??null,count,
  ...acquisitionBounds(ctx,quotas,cardFor),handMax:ctx.handMax,
  handBefore:ctx.hand.map(payout.handRow).sort((a,b)=>a.id-b.id),
  selection:mixed?{kind:'mixed',pools:quotas}:nativePool.selection,
  ...(gift?{gift}:{})};
}
function inspect(ctx,sourceId,targetId,cardFor,diagnose=()=>{},{onlyGift=false}={}){
 const fail=reason=>{diagnose(reason);return null;},context=runtime.stamp(ctx),source=ctx.board?.find(e=>e.id===sourceId),
  target=ctx.board?.find(e=>e.id===targetId),actor=rally.actor(ctx,source,cardFor),repeat=rally.repeats(ctx,cardFor);
 if(!supports(target))return fail('RALLY_UNMODELED_RESOURCE_PRIMARY');
 if(!context||!actor||!repeat||sourceId===targetId||!Number.isFinite(ctx.gold)||ctx.gold<actor.cost
  ||!integer(ctx.handMax)||ctx.handMax<1||!Array.isArray(ctx.hand))return fail('RALLY_UNOBSERVED:resource-source-target-cost-or-capacity');
 if(!onlyGift&&ctx.handMax-ctx.hand.length<1)return fail('RALLY_UNMODELED:full-hand-generation-merge-order');
 const count=actor.replays*repeat.count,primary=inspectPrimary(ctx,targetId,cardFor,{count,onlyGift},diagnose);if(!primary)return null;
 return {schema:'rally-minion-resource/v1',context,actor,sourceEntityId:sourceId,sourceCardId:source.cardId,
  ...primary,cost:actor.cost,goldBefore:ctx.gold,repeatSources:repeat.sources,repeatCount:repeat.count,
  ...(onlyGift?{onlyGift:true}:{}),
  scope:'SDK quantity prefix and frozen eligibility bound; no chosen reward/body/gold or input before actual arrival'};
}
function buildCandidates({action,entity,ctx,brain,durationMs,diagnostics=[]}){
 const cardFor=id=>brain.card(id);return [...new Set(action.targets||[])].flatMap(target=>{
  const expected=node=>inspect(node,entity.id,target,cardFor),initial=inspect(ctx,entity.id,target,cardFor,
   reason=>diagnostics.push({action:{...action,target},reason}));if(!initial)return [];
  const bind=node=>{const e=expected(node);return e&&e.cost===initial.cost?{...action,cardId:entity.cardId,target,targetZone:'PLAY',
   activation:{kind:'replay-rally',cost:e.cost},rallyResourceExpected:e,
   reason:`发动进击获取随从：当前可入手${e.arrivals}张，真实到账后比较出牌、三连与成长`}:null;};
  return [{action:bind(ctx),actionForState:bind,cost:initial.cost,utility:0,durationMs,terminal:true,
   modelBoundary:'rally-minion-arrival-identity-requires-observation',validate:n=>!n.flags?.activated?.[entity.id]&&!!expected(n),
   apply:(draft,node)=>{const e=expected(node);if(!e||e.cost!==initial.cost||node.flags?.activated?.[entity.id])return false;
    draft.flags={...draft.flags,activated:{...draft.flags?.activated,[entity.id]:true}};
    applyPending(draft,e);return true;}}];
 });
}
function pendingValid(ctx,p){const e=p?.expected;
 return p?.schema==='pending-rally-minion/v1'&&e?.schema==='rally-minion-resource/v1'
  &&equal(e.context,runtime.stamp(ctx))&&ctx.handMax===e.handMax&&integer(p.count)&&p.count>0
  &&(ctx.pendingMinionAcquisitions??ctx.flags?.pendingMinionAcquisitions??[]).some(row=>equal(row,p))
  &&equal((ctx.hand||[]).map(payout.handRow).sort((a,b)=>a.id-b.id),p.forecastHand??e.handBefore)
  &&(p.forecastHand?p.count<=e.requested&&ctx.hand.length+p.count<=ctx.handMax:p.count===e.arrivals)
  &&ctx.board?.some(x=>x.id===e.sourceEntityId&&x.cardId===e.sourceCardId&&x.tags.CONTROLLER===e.owner)
  &&ctx.board?.some(x=>x.id===e.targetEntityId&&x.cardId===e.targetCardId&&x.tags.CONTROLLER===e.owner&&supports(x));
}
function applyPending(draft,e,forecastCount=null){
 const count=forecastCount??e.arrivals;
 if(!count)return;
 draft.flags={...draft.flags,minionAcquisitionReceiptRequired:e.sourceEntityId,
  pendingMinionAcquisitions:[...(draft.flags?.pendingMinionAcquisitions||[]),{schema:'pending-rally-minion/v1',expected:e,count,
   ...(forecastCount==null?{}:{forecastHand:draft.hand.map(payout.handRow).sort((a,b)=>a.id-b.id)})}]};
}
function arrivalCount(before,draft,candidate,cards){const e=candidate.action?.rallyResourceExpected;if(!e)return 0;
 if(draft.flags?.rallyArrivalCallbacksProjected===e.sourceEntityId)return 0;
 const linked=candidate.action.rallyReplayExpected,
  actual=linked?.resource??inspect(before,candidate.action.entityId,candidate.action.target,id=>cards?.getCard?.(id,false),undefined,e),
  p=draft.flags?.pendingMinionAcquisitions?.find(p=>p.schema==='pending-rally-minion/v1');
 return equal(e,actual)&&equal(p?.expected,e)&&pendingValid(draft,p)?p.count:0;
}
function validateAction(state,action,cardFor){const ctx=runtime.fromState(state,cardFor),e=ctx&&inspect(ctx,action.entityId,action.target,cardFor);
 return !!e&&equal(e,action.rallyResourceExpected)&&action.activation?.kind==='replay-rally'&&action.activation.cost===e.cost;}
function capture(state,action,cardFor,replayProof){
 const ctx=runtime.fromState(state,cardFor),source=ctx?.board.find(e=>e.id===action.entityId),target=ctx?.board.find(e=>e.id===action.target),
  base=payout.capture(state,action,cardFor),gift=action.rallyResourceExpected?.gift,records=seasonFor(ctx)?.catalog.records??frozen;
 return {...base,context:ctx&&runtime.stamp(ctx),expected:action.rallyReplayExpected?replayProof?.expected?.resource
  :ctx&&inspect(ctx,action.entityId,action.target,cardFor,undefined,action.rallyResourceExpected),
  actor:ctx&&rally.actor(ctx,source,cardFor,{spent:true}),targetBound:!!ctx&&!!target&&rally.bound(target,ctx.playerId,cardFor)
   &&(!gift||equal(gift,charismaBinding(target,ctx.playerId,cardFor))),
  ...(gift?{rallyFrames:require('../life-resource-events').captureIdentityFrames(state,[])}:{}),
  repeat:ctx&&rally.repeats(ctx,cardFor),generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId}),
  hand:base.hand.map(e=>({...e,definitionBound:definition(cardFor(e.cardId),records)}))};
}
function giftPayoutCause(e,p,q){
 const a=p.rallyFrames,b=q.rallyFrames;
 if(!a||!b||a.lost||b.lost||a.watermark.streamId!==b.watermark.streamId||a.watermark.epoch!==b.watermark.epoch)return null;
 const frames=b.frames.filter(f=>f.channel==='PowerTaskList'&&f.owner===e.owner&&f.completed===true
  &&f.line>p.watermark&&f.completedAtSource?.line<=q.watermark);
 const use=frames.find(f=>f.type==='POWER'&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.targetId===e.targetEntityId);
 const targetFrames=frames.filter(f=>use&&f.type==='TRIGGER'&&['RALLY','BACON_RALLY'].includes(f.triggerKeyword)
  &&f.entityId===e.targetEntityId&&f.cardId===e.targetCardId
  &&f.parents?.some(parent=>parent.frameId===use.frameId)).sort((a,b)=>a.line-b.line);
 const sequence=e.selection?.kind==='sequential-majority'?e.selection.triggers:null;
 if(!targetFrames.length||sequence&&sequence.length!==targetFrames.length)return null;
 const triggers=new Map(targetFrames.map((frame,i)=>[frame.frameId,{frame,pool:sequence?.[i]?.poolCardIds}]));
 const cause=z=>{
  if(z.channel!=='PowerTaskList'||z.line<=p.watermark||z.line>q.watermark)return null;
  return triggers.get(z.causes?.findLast(f=>triggers.has(f.frameId))?.frameId)?.frame;
 };
 const arrivalFrame=(row,cardId,resolveObserved=false)=>row.zoneTransitions?.filter(z=>z.to==='HAND'&&z.cardId===cardId)
  .map(cause).find(frame=>frame&&(resolveObserved||!sequence||triggers.get(frame.frameId).pool.includes(cardId)));
 return {cause,arrivalFrame,targetFrames};
}
// With two pools, the exclusively matching cards reserve their producer's
// quota. Cards common to both pools can use either remaining quota.
function fitsArrivalPools(expected,cardIds){
 if(expected.selection?.kind!=='mixed')return true;
 const [native,gift]=expected.selection.pools;
 let nativeOnly=0,giftOnly=0;
 for(const id of cardIds){
  const inNative=native.poolCardIds.includes(id),inGift=gift.poolCardIds.includes(id);
  if(!inNative&&!inGift)return false;
  if(!inGift)nativeOnly++;if(!inNative)giftOnly++;
 }
 return nativeOnly<=native.requested&&giftOnly<=gift.requested&&cardIds.length<=expected.requested;
}
function verify(action,before,after,{attributedBoardArrivals=[],resolveObserved=null}={}){const e=action.rallyResourceExpected,p=before?.rallyResourceProof,q=after?.rallyResourceProof;
 if(action.kind!=='activate'||e?.schema!=='rally-minion-resource/v1'||action.entityId!==e.sourceEntityId||action.cardId!==e.sourceCardId||action.target!==e.targetEntityId
  ||!equal(e,p?.expected)||!equal(p.context,e.context)||!equal(q?.context,e.context)
  ||e.count!==e.actor.replays*e.repeatCount||after.gold!==before.gold-e.cost||before.gold!==e.goldBefore
  ||p.handMax!==e.handMax||q.handMax!==e.handMax||!integer(p.watermark)||q.watermark<=p.watermark)return false;
 const creatorIds=[e.targetEntityId,e.sourceEntityId],proof=e.gift&&giftPayoutCause(e,p,q);
 if(e.gift&&!proof)return false;
 const options={creatorIds,attributedBoardArrivals,stagedArrivals:!!resolveObserved,
  ...(proof?{matchEffectCause:proof.cause}:{}),
  acceptCard:(r,row)=>r.cardType==='MINION'&&row?.definitionBound===true
   &&(resolveObserved||e.poolCardIds.includes(r.cardId))
   &&(!proof||!!proof.arrivalFrame(row,r.cardId,!!resolveObserved))},
  direct=payout.verifyArrivals(e,p,q,before,after,options),
  result=direct?{confirmed:true,consumedIds:[]}:_reqTripleReward().verifyGeneratedAcquisition(e,p,q,before,after,options);
 if(!result.confirmed)return false;
 if(resolveObserved||e.selection.kind==='mixed'||e.selection.kind==='sequential-majority'){
  const old=new Set(e.handBefore.map(r=>r.id)),incoming=direct?q.hand.filter(row=>!old.has(row.id))
   :result.incomingIds.map(id=>q.generatedAcquisition.rows.find(r=>r.id===id));
  if(resolveObserved){
   const arrivals=new Map(incoming.map(r=>[proof.arrivalFrame(r,r.cardId,true)?.frameId,r]));
   if(proof.targetFrames.length!==e.count||arrivals.size!==incoming.length
    ||!resolveObserved(proof.targetFrames.map(f=>({frameId:f.frameId,arrival:arrivals.get(f.frameId)})),result,proof.cause))return false;
  }else{
   if(e.selection.kind==='mixed'&&!fitsArrivalPools(e,incoming.map(r=>r.cardId)))return false;
   if(e.selection.kind==='sequential-majority'&&new Set(incoming.map(r=>proof.arrivalFrame(r,r.cardId)?.frameId)).size!==incoming.length)return false;
  }
 }
 const consumed=new Set(result.consumedIds);
 const confirmed=(q.targetBound||consumed.has(e.targetEntityId))
  &&(q.actor?.entityId===e.sourceEntityId&&q.actor.cardId===e.sourceCardId||consumed.has(e.sourceEntityId))
  &&equal(q.repeat?.sources,e.repeatSources.filter(s=>!consumed.has(s.id)));
 if(confirmed&&!direct)action.generatedAcquisitionReceipt={...result,status:'confirmed'};
 return confirmed;
}
module.exports={supports,charismaBinding,inspectPrimary,inspect,majorityPool,tribePool,sequence,buildCandidates,pendingValid,applyPending,arrivalCount,validateAction,capture,verify,fitsArrivalPools};
