'use strict';
const _reqTripleReward = () => require('./triple-reward');
const recyclebot = require('./season15/recyclebot-sale');
// Known sale quantity reuses the shared hand-resource value and arrival
// receipt. Forecast rows reserve capacity; only real server IDs can be used.
const {isDeepStrictEqual:equal}=require('node:util'),runtime=require('./spell-runtime-context'),
 current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 {joinedSaleCapacity,saleArrivalAllocation}=require('./resource-payment-join'),
 {SEASON_15_BUILD,seasonCardData}=require('../data/season-card-data'),
 payout=require('./activation-spell-payout'),integer=n=>Number.isSafeInteger(n)&&n>=0;
const { profiles, IDS, saleDefinition } = require('../data/gem-sale-profiles');
const isKnownMinionSale=cardId=>profiles[cardId]?.cardType==='MINION';
const seasonSale=(profile,build)=>profile?.satellite||profile?.generatedCardId==='BG37_894'||profile?.generatedCardId==='BGFYM_002t'&&build===SEASON_15_BUILD;
function fixedMinionSale(e){
 return e?.generatedCardType==='MINION'&&!e.mergeExpected&&(e.satellite||e.arrivals===e.count);
}
function expected(ctx,sourceId,cardFor){
 const e=ctx.board?.find(e=>e.id===sourceId),profile=profiles[e?.cardId],
  context=runtime.stamp(ctx),count=profile?.count,gem=profile?.generatedCardId==='BG20_GEM',minion=profile?.cardType==='MINION';
 const build=ctx.game?.clientBuild??ctx.clientBuild,
  versioned=seasonSale(profile,build),season=versioned&&ctx.mode==='solo'?seasonCardData(build):null,
  records=season?.catalog.records??require('../data/card-catalog.json').records,
  lookup=season?id=>season.card(id):cardFor,c=e&&lookup(e.cardId);
 if(versioned&&!season)return null;
 if(!context||!IDS.has(e?.cardId)||!current.visible(e,{zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||c?.dbfId!==profile.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.text!==(gem?`当你出售本随从时，获取${count}张<b>鲜血宝石</b>。`
    :records[e.cardId].printed.templateText)
  ||e.tags.CARDTEXT!=null&&e.tags.CARDTEXT!==c.text)return null;
 const max=ctx.handMax,hand=ctx.hand||[],sellValue=e.tags.BACON_SELL_VALUE??1;
 if(!integer(max)||max<1||hand.length>max||!integer(sellValue)||!integer(ctx.gold))return null;
 const token=gem?null:lookup(profile.generatedCardId),tokenFacts=gem?null:records[profile.generatedCardId];
 if(!gem&&(token?.dbfId!==tokenFacts.identity.dbfId||token.type?.toUpperCase()!==profile.cardType||token.set!=='Battlegrounds'
  ||minion&&(token.attack!==tokenFacts.printed.attack||token.health!==tokenFacts.printed.health)||token.text!==tokenFacts.printed.templateText))return null;
 const arrivals=Math.min(count,max-hand.length);
 const satellite=profile.satellite?recyclebot.inheritedBody(e):null;
 if(profile.satellite&&!satellite)return null;
 const copies=require('./copy-eligibility'),mixed=minion&&arrivals?_reqTripleReward().mixedElementalAcquisition(
  {cardId:profile.generatedCardId,tags:{CARDTYPE:'MINION',PREMIUM:0}},
  {...ctx,board:ctx.board.filter(b=>b.id!==sourceId)},{getCard:lookup},{copiesArriving:arrivals}):null,
  mergeExpected=minion&&(!!mixed||copies.eligibleCopies([...ctx.board,...hand],profile.generatedCardId,lookup).length+arrivals
   >=copies.requiredCopies(ctx,{cardId:profile.generatedCardId},lookup));
 return {schema:gem?'known-gem-sale/v1':'known-sale-resource/v1',context,sourceEntityId:sourceId,sourceCardId:e.cardId,owner:ctx.playerId,
  dbfId:c.dbfId,goldBefore:ctx.gold,sellValue,count,arrivals,burned:mergeExpected?null:count-arrivals,handMax:max,
  ...(season?{clientBuild:build}:{}),...(satellite?{satellite}:{}),
  handBefore:hand.map(payout.handRow).sort((a,b)=>a.id-b.id),generatedCardId:profile.generatedCardId,
  ...(!gem?{generatedCardType:profile.cardType,...(minion?{generatedPrinted:{attack:token.attack,health:token.health}}:{}),
   heroCardId:ctx.heroCardId,requested:count,mergeExpected,...(mixed?{mixedElementalAcquisition:mixed}:{}),
   arrivalsMin:arrivals,arrivalsMax:mergeExpected?count:arrivals}:{}),
  scope:gem?'known sale quantity and capacity; conditional gem use, no forecast input authority'
    :minion?'known sale token quantity; pre-merge arrivals are a lower bound, native lifecycle and receipt own final capacity'
   :'known sale spell quantity and capacity; native arrival callbacks, actual hand IDs required before spending'};
}
function candidate(action,ctx,cards){
 const source=[...ctx.board,...ctx.hand,...ctx.shop].find(e=>e.id===action.entityId),
  profile=profiles[source?.cardId??action.cardId],gem=profile.generatedCardId==='BG20_GEM',route=gem?'known-gem-sale':'known-sale-resource',
  seasonal=seasonSale(profile,ctx.game?.clientBuild??ctx.clientBuild),
  lookup=id=>cards.getCard(id,false),inspect=node=>expected(node,action.entityId,lookup),
  initial=inspect(ctx),
  bind=node=>{const e=inspect(node);return e?{...action,cardId:e.sourceCardId,...(gem?{knownGemSaleExpected:e}:{knownSaleResourceExpected:e}),
   growthRouteIds:[route],reason:gem?'出售产宝石随从：按当前手牌容量接收，继续补场和兑现宝石收益'
    :'出售产牌随从：按当前手牌容量接收，看到返牌后继续经营'}:null;};
 return {action:bind(ctx)||action,removeBoard:action.entityId,gainGold:initial?.sellValue??source?.tags.BACON_SELL_VALUE??1,
  cost:0,utility:0,growthRouteIds:[route],actionForState:bind,validate:node=>!!inspect(node),
  ...(seasonal?{terminal:!fixedMinionSale(initial),terminalForState:node=>!fixedMinionSale(inspect(node)),
   ...(!fixedMinionSale(initial)?{modelBoundary:'season15-sale-arrival-requires-observation'}:{})}:{}),
  apply:(draft,node)=>{
   const e=inspect(node);if(!e||draft.board.some(s=>s.id===e.sourceEntityId)||draft.gold!==e.goldBefore+e.sellValue)return false;
   if(e.mixedElementalAcquisition)return {status:'observation-boundary',reason:e.mixedElementalAcquisition.reason,
    mixedElementalAcquisition:true};
   const family=gem?'gemSaleSources':'saleResourceSources';
   draft.flags={...draft.flags,[family]:{...draft.flags?.[family],[e.sourceEntityId]:e}};
   if(joinedSaleCapacity(require('./sale-reward-counter').inspect(node,{...action,cardId:e.sourceCardId,
    [gem?'knownGemSaleExpected':'knownSaleResourceExpected']:e},cards)))
    return e.clientBuild&&fixedMinionSale(e)?{status:'observation-boundary',reason:'joined-sale-capacity-requires-observation'}:true;
   if(e.clientBuild&&!fixedMinionSale(e))return true;
   if(e.satellite&&!e.arrivals)return true;
   if(!gem){
    const working=e.clientBuild?require('./state-semantics').makeSearchState(draft):draft,
     held=new Set(draft.hand.map(h=>h.id)),result=require('./sdk-end-turn').project(working,
     node.board.find(h=>h.id===e.sourceEntityId),{cards,projectedOrder:true,
      primaryHandCards:Array.from({length:e.count},()=>e.satellite?recyclebot.nativeSatellite(e.satellite):e.generatedCardId),
      primaryHandCardsGenerationScope:'native-recruit-sale-arrival'});
    if(result.status!=='modeled')return e.clientBuild
     ?{status:'observation-boundary',reason:result.reason??'season15-sale-arrival-requires-observation'}:false;
    if(working!==draft)Object.assign(draft,working);
    draft.hand=draft.hand.map(h=>held.has(h.id)?h:{...h,sdkArrivalCallbacksApplied:true,
     ...(e.satellite&&h.cardId===e.generatedCardId?{tags:{...h.tags,MAGNETIC:1,
      KEYWORD_RESILIENT:Number(e.satellite.keywords.includes('KEYWORD_RESILIENT'))}}:{}),
     resourceSourceId:e.sourceEntityId,resourceFamily:e.generatedCardType==='MINION'?'sale-minion':'sale-spell'});
    draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.map(event=>({...event,
     sourceId:String(e.sourceEntityId),targetId:String(event.targetId),effectId:e.generatedCardType==='MINION'?'sale-minion-arrival':'sale-spell-arrival',phase:'recruit',
     lifetime:event.lifetime??'permanent',uncertainty:'deterministic-native-prefix'}))];
    return true;
   }
   for(let i=0;i<e.arrivals;i++)draft.hand.push({id:`gen:gem-sale:${e.sourceEntityId}:${i}`,cardId:e.generatedCardId,
    generated:true,projectionOnly:true,resourceSourceId:e.sourceEntityId,resourceFamily:'sale-gem',
    tags:{CONTROLLER:e.owner,ZONE:'HAND',ZONE_POSITION:draft.hand.length+1,CARDTYPE:'SPELL'}});
   return true;
  }};
}
function validateAction(state,action,cardFor){
 if(action.kind!=='sell'||!IDS.has(action.cardId))return true;
 if(activity.read(state.entities.get(action.entityId),'SILENCED').value===true)return !(action.knownGemSaleExpected||action.knownSaleResourceExpected);
 const ctx=runtime.fromState(state,cardFor),e=ctx&&expected(ctx,action.entityId,cardFor);
 return !!e&&equal(e,action.knownGemSaleExpected??action.knownSaleResourceExpected);
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),proof={...payout.capture(state,action,cardFor),selection:ctx&&expected(ctx,action.entityId,cardFor)};
 if(action.knownSaleResourceExpected?.generatedCardType!=='MINION')return proof;
 return {...proof,generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId}),
  hasAppliedTasks:state.parser.lifeResourceLedger().hasTaskMetadata,
  saleFrames:captureSaleFrames(state,action.entityId)};
}
function captureSaleFrames(state,entityId){
 const ledger=state.parser.lifeResourceLedger();
 return structuredClone([...ledger.frames,...ledger.identityFrames].filter(f=>
  f.knownMinionSale&&f.targetId===entityId||f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'));
}
function saleFrame(frames,e,from,through){
 return frames?.find(f=>f.knownMinionSale&&f.targetId===e.sourceEntityId&&f.owner===e.owner
  &&f.line>from&&f.line<=through);
}
function saleBirth(row,e,root,from,through,source={entityId:e.sourceEntityId,cardId:e.sourceCardId,dbfId:e.dbfId}){
 return row?.tags.CREATOR_DBID===source.dbfId&&current.currentTag(row,'CREATOR_DBID')&&row.zoneTransitions?.find(z=>
  z.cardId===(e.generatedCardId??row.cardId)&&z.to==='HAND'&&z.channel==='PowerTaskList'&&z.line>from&&z.line<=through
  &&z.causes?.some(f=>f.frameId===root.frameId&&f.cardId===root.cardId&&f.owner===e.owner&&f.targetId===e.sourceEntityId)
  &&z.causes.some(f=>f.type==='TRIGGER'&&f.entityId===source.entityId&&f.cardId===source.cardId&&f.owner===e.owner));
}
function saleMergeEvidence(e,p,q,sale,birthFor=row=>saleBirth(row,e,sale,p.watermark,sale.completedAtSource.line)){
 const tripleCheckerFrames=q.saleFrames.filter(f=>f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'&&f.owner===e.owner
  &&f.completed&&f.completedAtSource.channel==='PowerTaskList'&&f.parents?.some(parent=>parent.frameId===sale.frameId));
 const selectedArrivals=q.generatedAcquisition.rows.flatMap(row=>{
  const birth=birthFor(row);
  return birth?.from==='SETASIDE'?[{entityId:row.id,cardId:row.cardId,arrivalLine:birth.line}]:[];
 });
 return {saleRoot:sale,tripleCheckerFrames,selectedArrivals,directMergeFromSetaside:true};
}
function receivedQuantity(requested,received){
 const unreceivedCount=requested-received;
 return {burned:unreceivedCount?null:0,unreceivedCount,actualGainConfirmed:received>0};
}
function verify(action,before,after){
 const e=action.knownGemSaleExpected??action.knownSaleResourceExpected,p=before?.gemSaleProof,a=before.entity,b=after.entity;
 let q=after?.gemSaleProof;
 if(action.kind!=='sell'||!e||!equal(e,p?.selection)||!q||!runtime.receiptMatches(e.context,before,after,{required:true})
  ||a?.id!==e.sourceEntityId||a.cardId!==e.sourceCardId||a.controller!==e.owner||a.zone!=='PLAY'
  ||b?.id!==a.id||b.cardId!==a.cardId||b.controller!==e.owner||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(b.zone)
  ||p.activity?.silenced!==false||p.activity?.dormant!==false
  ||before.gold!==e.goldBefore||after.gold!==before.gold+e.sellValue||p.handMax!==e.handMax||q.handMax!==e.handMax)return false;
 const minion=e.generatedCardType==='MINION',sale=minion&&saleFrame(q.saleFrames,e,p.watermark,q.watermark);
 if(minion&&q.hasAppliedTasks&&!sale)return false;
 const boundSatellite=raw=>!e.satellite||recyclebot.matchesArrival(raw,e.satellite);
 const capacity=joinedSaleCapacity(action.saleRewardCounterExpected),joint=capacity&&saleArrivalAllocation(action,before,after);
 if(capacity){
  if(!joint||sale&&!sale.completed&&joint.primaryArrivals<e.requested||!joint.primaryIds.every(id=>{
   const row=q.hand.find(next=>next.id===id);
   return boundSatellite(row)&&(!sale||saleBirth(row,e,sale,p.watermark,q.watermark));
  }))return false;
  action.saleResourceReceipt={status:'confirmed',generatedCardId:e.generatedCardId,generatedCardType:e.generatedCardType??'SPELL',
   generatedCount:joint.primaryArrivals,arrivals:joint.primaryIds.map(entityId=>({entityId,cardId:e.generatedCardId})),
   burned:null,actualGainConfirmed:joint.primaryArrivals>0,scope:'actual attributed arrivals; unreceived output fate unobserved',
   ...(e.satellite&&joint.primaryArrivals?{inherited:e.satellite}:{}),
   ...(sale?{saleFrameId:sale.frameId}:{})};
  return true;
 }
 const counter=action.saleRewardCounterReceipt;
 if(counter?.status==='confirmed'&&counter.arrivals>0){
  const expected=action.saleRewardCounterExpected,removed=new Set(counter.incomingIds),old=new Set(e.handBefore.map(r=>r.id));
  if(!equal(expected,before.saleRewardCounterProof?.selection)||!equal(expected?.context,e.context)
   ||!equal(counter.context,e.context)||counter.soldEntityId!==e.sourceEntityId||counter.soldCardId!==e.sourceCardId
   ||removed.size!==counter.arrivals||[...removed].some(id=>old.has(id)||!after.handCards.some(r=>r.id===id)))return false;
  // As in resource-payment-join.views, remove only another component's
  // already source-verified arrivals. The primary still owns the entire rest.
  const keep=r=>!removed.has(r.id);
  after={...after,handCards:after.handCards.filter(keep)};
  q={...q,hand:q.hand.filter(keep),...(q.generatedAcquisition?{
   generatedAcquisition:{...q.generatedAcquisition,rows:q.generatedAcquisition.rows.filter(keep)}}:{})};
 }
 const options=minion?{acceptCard:(r,raw)=>r.cardId===e.generatedCardId&&r.cardType==='MINION'
  &&boundSatellite(raw)&&(!sale||!!saleBirth(raw,e,sale,p.watermark,q.watermark))}:{};
 if(!e.mergeExpected&&payout.verifyArrivals(e,p,q,before,after,options)){
  if(sale&&!sale.completed&&e.arrivals<e.requested)return false;
  if(e.generatedCardType)action.saleResourceReceipt={status:'confirmed',generatedCardId:e.generatedCardId,
   generatedCardType:e.generatedCardType,generatedCount:e.arrivals,...receivedQuantity(e.requested,e.arrivals),
   arrivals:(after.handCards||[]).filter(r=>!e.handBefore.some(old=>old.id===r.id)).map(r=>({entityId:r.id,cardId:r.cardId})),
   ...(e.satellite&&e.arrivals?{inherited:e.satellite}:{}),...(sale?{saleFrameId:sale.frameId}:{})};
  return true;
 }
 if(!minion||sale&&!sale.completed)return false;
 const mergeEvidence=sale?saleMergeEvidence(e,p,q,sale):null;
 if(mergeEvidence&&!mergeEvidence.tripleCheckerFrames.length)return false;
 const merged=_reqTripleReward().verifyGeneratedAcquisition(e,p,q,before,after,
  {...options,creatorIds:[e.sourceEntityId],removedEntityId:e.sourceEntityId,
   acceptDirectCard:(r,raw)=>r.cardId===e.generatedCardId&&r.cardType==='MINION'&&boundSatellite(raw),
   ...mergeEvidence});
 if(merged.confirmed){
  const receipt={status:'confirmed',...merged,...receivedQuantity(e.requested,merged.generatedCount)};
  action.generatedAcquisitionReceipt=receipt;
  action.saleResourceReceipt={...receipt,...(sale?{saleFrameId:sale.frameId}:{})};
 }
 return merged.confirmed;
}
function generatedArrivalBound(ctx,generation,cardId){
 const e=ctx.flags?.saleResourceSources?.[generation.sourceEntityId],profile=profiles[generation.sourceCardId];
 return profile?.cardType==='MINION'&&e?.schema==='known-sale-resource/v1'&&e.sourceCardId===generation.sourceCardId
  &&e.sourceEntityId===generation.sourceEntityId&&e.generatedCardId===cardId&&e.owner===ctx.playerId
  &&equal(e.context,runtime.stamp(ctx))&&ctx.gold===e.goldBefore+e.sellValue;
}
function observedSaleToken(entity,owner){
 const creator=entity.tags.CREATOR;
 return entity.tags.CONTROLLER===owner&&entity.tags.CARDTYPE==='MINION'&&integer(creator)
  &&entity.zoneTransitions?.some(z=>{
   if(!z.initial||z.to!=='HAND'||z.channel!=='PowerTaskList'||z.cardId!==entity.cardId)return false;
   const frames=z.causes||[],sale=frames.findIndex(f=>f.type==='PLAY'&&f.cardId==='TB_BaconShop_DragSell'
    &&f.owner===owner&&f.targetId===creator);
   return sale>=0&&frames.slice(sale+1).some(f=>f.type==='TRIGGER'&&f.entityId===creator&&f.owner===owner
    &&profiles[f.cardId]?.cardType==='MINION'&&profiles[f.cardId].generatedCardId===entity.cardId);
  })===true;
}
module.exports={IDS,isKnownMinionSale,saleDefinition,expected,candidate,validateAction,capture,verify,generatedArrivalBound,observedSaleToken,
 captureSaleFrames,saleFrame,saleBirth,saleMergeEvidence,receivedQuantity};
