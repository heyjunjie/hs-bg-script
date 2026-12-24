'use strict';
const _reqTripleReward = () => require('./triple-reward');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqStateSemantics = () => require('./state-semantics');

const ID='TB_BaconShop_HP_102',runtime=require('./spell-runtime-context'),
 slots=require('../data/current-script-slots'),current=require('../data/current-visible-state'),
 equal=require('node:util').isDeepStrictEqual,integer=n=>Number.isSafeInteger(n)&&n>=0,
 plain=t=>String(t??'').replace(/<[^>]*>|\s/g,''),
 printed=require('../data/card-catalog.json').records[ID].printed,
 template=plain(printed.templateText),handRows=hand=>hand.map(e=>({id:e.id??e.entityId,cardId:e.cardId,
  cardType:e.tags.CARDTYPE,controller:e.tags.CONTROLLER,zone:e.tags.ZONE})).sort((a,b)=>a.id-b.id);
function definition(c){return c?.id===ID&&c.dbfId===64486&&c.type==='Hero_power'&&c.set==='Battlegrounds'
 &&[template,plain(printed.text)].includes(plain(c.text));}
function inspect(ctx,source,cardFor){
 const context=runtime.stamp(ctx),t=source?.tags,wishes=slots.read(source,1).value;
 if(!context||ctx.flags?.tripleObservationRequired||source?.cardId!==ID||!integer(source.id)||!source.id||!definition(cardFor(ID))
  ||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})||t.CONTROLLER!==ctx.playerId
  ||require('../data/live-card-state').projectCardState(source).current.keywords.EXHAUSTED!==false
  ||!integer(t.COST)||!current.currentTag(source,'COST')||!integer(ctx.gold)||ctx.gold<t.COST
  ||!integer(wishes)||wishes<1||wishes>3||!integer(ctx.handMax)||ctx.hand.length>=ctx.handMax
  ||typeof ctx.heroCardId!=='string'||!ctx.heroCardId
  ||t.CARDTEXT!=null&&![template,template.replace('@',wishes)].includes(plain(t.CARDTEXT)))return null;
 const power=(ctx.heroPowers||[]).find(e=>(e.id??e.entityId)===source.id&&e.cardId===ID),
  pairs=require('./hero-resource-plan').thirdCopyPairs(ctx,{getCard:cardFor});
 if(!power||power.used===true||!pairs.length||require('./copy-eligibility').requiredCopies(ctx)!==3)return null;
 return {schema:'find-third-copy/v1',context,sourceEntityId:source.id,sourceCardId:ID,owner:ctx.playerId,
  heroCardId:ctx.heroCardId,cost:t.COST,wishesBefore:wishes,wishesAfter:wishes-1,
  eligiblePairs:pairs,handMax:ctx.handMax,handBefore:handRows(ctx.hand),
  scope:'one generated ordinary copy from an observed pair; actual pair and golden require receipt'};
}
function bindCandidate(candidate,ctx,source,cards){
 const bind=node=>inspect({...ctx,...node},source,id=>cards?.getCard?.(id,false)),expected=bind(ctx);
 if(!expected)return null;
 const bound={...candidate,findThirdSource:structuredClone(source),findThirdContext:{game:ctx.game,maxTavernTier:ctx.maxTavernTier},
  action:{...candidate.action,findThirdExpected:expected},
  actionForState:node=>{const e=bind(node);return e?{...candidate.action,findThirdExpected:e}:null;},
  validate:node=>!!bind(node)&&(!candidate.validate||candidate.validate(node))};
 if(forecastChoices(ctx,bound,cards).status==='modeled')
  bound.growthRouteIds=[...new Set([...(candidate.growthRouteIds||[]),'current-third-copy-merge-option'])];
 return bound;
}
function acquisitionListeners(ctx,cards){
 const mappings=_reqSdkEndTurn().sdk().mappings,{active}=require('../data/observed-values'),
  side=[...ctx.board,...(ctx.trinkets||[]),...(ctx.heroPowers||[]),...(ctx.questEntities||[]),...(ctx.questRewardEntities||[])];
 return side.filter(s=>active(s)&&(mappings[s.cardId]?.onCardAddedToHand
   ||['BG36_109','BG36_109_G','BG25_045','BG25_045_G','BG24_Quest_314'].includes(s.cardId)
   ||/每当.*(?:置入|加入|添加到).*手牌/.test(plain(cards?.getCard?.(s.cardId,false)?.text))));
}
function forecastChoices(ctx,candidate,cards){
 ctx={...candidate.findThirdContext,...ctx};
 const e=inspect(ctx,candidate.findThirdSource,id=>cards?.getCard?.(id,false));
 if(!e)return {status:'unmodeled',reason:'current-third-copy-source-unbound'};
 // Reuse the merge model and native arrival dispatch at each inventory stage.
 // A generated ordinary and its golden replacement are separate arrivals;
 // their recipients and duplicate identities differ across the merge.
 const listeners=acquisitionListeners(ctx,cards);
 if(listeners.length&&e.cost>0){
  const bounty=require('./spend-bounty').inspect(ctx,e.cost,id=>cards.getCard(id,false)),
   chest=require('./spend-chest').inspect(ctx,e.cost,id=>cards.getCard(id,false));
  if(!['bound','none'].includes(bounty.status)||!['bound','none'].includes(chest.status)
    ||bounty.sources?.some(s=>s.quantity)||chest.sources?.some(s=>s.triggers))
   return {status:'unmodeled',reason:'third-copy-payment-arrival-order-unmodeled'};
 }
 // A listener which is itself consumed needs its own pending-trigger and
 // golden counter/temporary-enchantment transfer contract. Keep that boundary
 // rather than dropping the hard pair from the admissible set.
 if(listeners.some(s=>!ctx.board.includes(s)&&!(ctx.trinkets||[]).includes(s))
   ||e.eligiblePairs.some(pair=>pair.entityIds.some(id=>listeners.some(s=>s.id===id))))
  return {status:'unmodeled',reason:'third-copy-consumed-or-nonboard-arrival-listener-unmodeled'};
 const forecasts=[];
 for(const pair of e.eligiblePairs){
  if(require('../data/history-self-scaling').creationParameters(pair.cardId,cards)){
   const native=projectOriginalHistoryArrival(ctx,pair,e,listeners,cards);
   if(native.status!=='modeled')return native;
   forecasts.push(...native.forecasts);
  }else{
   const f=_reqTripleReward().forecastGeneratedTriple(pair.cardId,ctx,cards,e);
   if(f.status!=='modeled')return {status:'unmodeled',reason:'third-copy-complete-merge-set-unavailable'};
   forecasts.push(f);
  }
 }
 if(!listeners.length)return {status:'modeled',expected:e,forecasts};
 const outcomes=[];
 for(const f of forecasts){
  const r=f.arrivalProjection?{status:'modeled',forecasts:[f]}:projectArrivalLifecycle(ctx,f,e,listeners,cards);
  if(r.status!=='modeled')return r;
  outcomes.push(...r.forecasts);
  if(outcomes.length>2048)return {status:'unmodeled',reason:'third-copy-complete-arrival-world-budget-exceeded'};
 }
 return {status:'modeled',expected:e,forecasts:outcomes};
}
function projectOriginalHistoryArrival(ctx,pair,generation,listeners,cards){
 const sdk=_reqSdkEndTurn(),before=(ctx.flags?.nativeGeneratedTripleProjections||[]).length,
  result=sdk.enumerate(ctx,generation.sourceEntityId,{cards,completeTransition:(draft,random)=>{
   const source=draft.heroPowers.find(e=>e.id===generation.sourceEntityId&&e.cardId===ID),
    projected=sdk.project(draft,source,{cards,projectedOrder:true,random,primaryHandCards:[pair.cardId]});
   return projected.status==='modeled'?{...projected,nextState:draft}:projected;
  }});
 if(result.status!=='enumerated')return {status:'unmodeled',reason:result.reason||'third-copy-original-hand-arrival-unmodeled'};
 const forecasts=[];
 for(const world of result.worlds){
  const state=world.result.nextState,expected=(state.flags.nativeGeneratedTripleProjections||[]).slice(before).find(e=>
   e.source.cardId===pair.cardId&&e.generation?.sourceEntityId===generation.sourceEntityId
   &&equal(e.owned.map(o=>o.id).sort((a,b)=>a-b),pair.entityIds)),
   merge=expected&&(state.flags.tripleRewardProjections||[]).find(p=>equal(p.expected,expected)),
   held=merge&&state.hand.find(e=>e.id===merge.goldenId&&e.cardId===expected.goldenCardId);
  if(!held)return {status:'unmodeled',reason:'third-copy-original-hand-merge-unmodeled'};
  // Keep the public hypothetical-arrival identity. Native inventory IDs only
  // describe this forecast world; actual generated entities come from receipt.
  const publicExpected={...expected,source:{...expected.source,
   id:`generated-third:${generation.sourceEntityId}:${pair.cardId}`},generation:structuredClone(generation)},
   golden={...held,sdkArrivalCallbacksApplied:true};
  state.hand=state.hand.map(e=>e.id===golden.id?golden:e);
  forecasts.push({status:'modeled',golden,capacity:merge.capacity,reward:merge.reward,expected:publicExpected,
   arrivalProjection:{state,events:world.events,count:2,
    sources:listeners.map(s=>({family:'sdk-hand-arrival',entityId:s.id,cardId:s.cardId})),
    scope:'fixed-sdk-original-hand-arrival-then-native-merge-then-golden-arrival',actualGainConfirmed:false}});
 }
 return {status:'modeled',forecasts};
}
function projectArrivalLifecycle(ctx,initial,generation,listeners,cards,{shopSource=null,paymentGroups=null,enumerate=null,prefixCache=null}={}){
 const sdk=_reqSdkEndTurn(),triple=_reqTripleReward(),
  run=enumerate??sdk.enumerate,
  normal=cards.getCard(initial.expected.source.cardId,false),ordinaryId=initial.expected.source.id;
 let firstOutcomes=null;
 const stateSemantics=_reqStateSemantics(),
  prefixKey=prefixCache&&paymentGroups?JSON.stringify([stateSemantics.makeSearchState(ctx,{copyValues:false}),ordinaryId,paymentGroups.beforeOrdinary,paymentGroups.afterOrdinary]):null;
 if(prefixKey&&prefixCache.has(prefixKey)){
  firstOutcomes=prefixCache.get(prefixKey);
 }else{
  const ordinary=shopSource?{...structuredClone(shopSource),tags:{...shopSource.tags,
    CONTROLLER:ctx.playerId,ZONE:'HAND',ZONE_POSITION:ctx.hand.length+1}}:{id:ordinaryId,cardId:normal.id,projectionOnly:true,tags:{...normal.tags,
    CARDTYPE:'MINION',CONTROLLER:ctx.playerId,ZONE:'HAND',ZONE_POSITION:ctx.hand.length+1,
    ATK:normal.attack,HEALTH:normal.health,DAMAGE:0,SILENCED:0,DORMANT:0,PREMIUM:0}},
   beforeMerge=_reqStateSemantics().makeSearchState({...ctx,hand:[...ctx.hand,ordinary]},{shareLiveObservations:true}),
   firstEntries=paymentGroups?[...paymentGroups.beforeOrdinary.map(spellCardId=>({spellCardId})),
    shopSource?{entityId:ordinaryId}:{projectedEntityId:ordinaryId},...paymentGroups.afterOrdinary.map(spellCardId=>({spellCardId}))]:null,
   first=listeners.length?run(beforeMerge,listeners[0].id,{cards,projectedOrder:true,
    primaryArrivals:firstEntries?{count:firstEntries.length,entries:firstEntries}:{count:1,...(shopSource?{entityIds:[ordinaryId]}:{projectedEntityIds:[ordinaryId]})}})
    :{status:'enumerated',worlds:[{draft:beforeMerge,events:[]}]};
  if(first.status!=='enumerated'){
   const fail={status:'unmodeled',reason:first.reason||'third-copy-ordinary-arrival-unmodeled'};
   if(prefixKey)prefixCache.set(prefixKey,{fail});
   return fail;
  }
  firstOutcomes=[];
  for(const prefix of first.worlds){
   const working=prefix.draft,arrived=working.hand.find(h=>h.id===ordinaryId);working.hand=working.hand.filter(h=>h.id!==ordinaryId);
   const currentSource=shopSource&&{...arrived,tags:{...arrived.tags,CONTROLLER:ctx.botPlayerId,ZONE:'PLAY'}},
    merged=shopSource?triple.forecastTripleAcquisition(currentSource,{...ctx,...working,
     shop:working.shop.map(s=>s.id===ordinaryId?currentSource:s)},cards)
     :triple.forecastGeneratedTriple(normal.id,{...ctx,...working},cards,generation);
   if(merged.status!=='modeled'){
    const fail={status:'unmodeled',reason:'third-copy-post-arrival-merge-unmodeled'};
    if(prefixKey)prefixCache.set(prefixKey,{fail});
    return fail;
   }
   const consumed=new Set(merged.expected.owned.map(o=>o.id));
   if(shopSource)working.shop=working.shop.filter(s=>s.id!==ordinaryId);
   working.board=working.board.filter(b=>!consumed.has(b.id)).map((b,i)=>({...b,tags:{...b.tags,ZONE_POSITION:i+1}}));
   working.hand=[...working.hand.filter(h=>!consumed.has(h.id)),{...merged.golden,sdkArrivalCallbacksApplied:true}];
   firstOutcomes.push({working,merged,prefixEvents:prefix.events});
  }
  if(prefixKey)prefixCache.set(prefixKey,firstOutcomes);
 }
 if(firstOutcomes?.fail)return firstOutcomes.fail;
 const forecasts=[];
 for(const {working,merged,prefixEvents}of firstOutcomes){
  const workingCopy=prefixKey?_reqStateSemantics().cloneSharingLive(working):working;
  const lastEntries=paymentGroups?[...paymentGroups.beforeGolden.map(spellCardId=>({spellCardId})),{projectedEntityId:merged.golden.id},
   ...paymentGroups.afterGolden.map(spellCardId=>({spellCardId}))]:null,
   last=listeners.length?run(workingCopy,listeners[0].id,{cards,projectedOrder:true,
   primaryArrivals:lastEntries?{count:lastEntries.length,entries:lastEntries}:{count:1,projectedEntityIds:[merged.golden.id]}})
   :{status:'enumerated',worlds:[{draft:workingCopy,events:[]}]};
  if(last.status!=='enumerated')return {status:'unmodeled',reason:last.reason||'third-copy-golden-arrival-unmodeled'};
  for(const suffix of last.worlds){
   const golden=suffix.draft.hand.find(h=>h.id===merged.golden.id),
    events=[...prefixEvents,...suffix.events];
   forecasts.push({...merged,golden,expected:{...merged.expected,
    goldenStats:[golden.tags.ATK,golden.tags.HEALTH]},arrivalProjection:{
     state:suffix.draft,events,count:2,sources:listeners.map(s=>({family:'sdk-hand-arrival',entityId:s.id,cardId:s.cardId})),
     scope:'fixed-sdk-ordinary-arrival-then-merge-then-golden-arrival',actualGainConfirmed:false}});
   if(forecasts.length>2048)return {status:'unmodeled',reason:'third-copy-complete-arrival-world-budget-exceeded'};
  }
 }
 return {status:'modeled',forecasts};
}
function project(ctx,draft,candidate,cards){
 if(!candidate.findThirdChoice)return null;
 const retained=candidate.findThirdForecastInput===ctx&&candidate.findThirdForecast,
  set=retained?{status:'modeled',expected:retained.expected.generation}:forecastChoices(ctx,candidate,cards),
  f=retained||(Number.isSafeInteger(candidate.findThirdOutcome)
   ?set.forecasts?.[candidate.findThirdOutcome]:set.forecasts?.find(f=>f.expected.source.cardId===candidate.findThirdChoice));
 if(set.status!=='modeled'||!f)return false;
 if(f.expected.source.cardId!==candidate.findThirdChoice)return false;
 const consumed=new Set(f.expected.owned.map(e=>e.id));
 draft.board=draft.board.filter(e=>!consumed.has(e.id)).map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
 draft.hand=[...draft.hand.filter(e=>!consumed.has(e.id)),structuredClone(f.golden)];
 if(f.arrivalProjection)for(const field of ['board','hand','deity','questEntities','questRewardEntities'])
  draft[field]=structuredClone(f.arrivalProjection.state[field]);
 draft.flags={...draft.flags,tripleObservationRequired:{sourceId:set.expected.sourceEntityId},
  tripleRewardProjection:{stage:'acquisition',goldenId:f.golden.id,expected:f.expected,reward:f.reward,
   capacity:f.capacity,round:ctx.round??Math.ceil(ctx.turn/2),boundary:_reqTripleReward().BOUNDARY,
   ...(f.arrivalProjection?{arrivals:{count:2,events:f.arrivalProjection.events,sources:f.arrivalProjection.sources,
    scope:f.arrivalProjection.scope,actualGainConfirmed:false}}:{})}};
 return {capacity:f.capacity,cardId:f.expected.source.cardId,actualGainConfirmed:false};
}
function mergeProjection(action){
 const p=action.findThirdMergeProjection,e=action.findThirdExpected;
 if(action.kind!=='heroPower'||action.cardId!==ID||e?.schema!=='find-third-copy/v1'
  ||p?.stage!=='acquisition'||!equal(p.generation,e)||p.playerId!==e.owner||p.owned?.length!==2
  ||p.source?.id!==`generated-third:${action.entityId}:${p.source?.cardId}`
  ||p.source.controller!==e.owner||p.source.zone!=='HAND')return null;
 const pair=e.eligiblePairs?.find(pair=>pair.cardId===p.source.cardId
  &&equal(pair.entityIds,p.owned.map(s=>s.id).sort((a,b)=>a-b)));
 if(!pair||p.owned.some(s=>s.controller!==e.owner||s.cardId!==pair.cardId
  ||s.zone!==(e.handBefore.some(h=>h.id===s.id)?'HAND':'PLAY')))return null;
 return p;
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),source=ctx?.heroPowers.find(e=>e.id===action.entityId),expected=ctx&&inspect(ctx,source,cardFor);
 return action.kind==='heroPower'&&action.cardId===ID&&!!expected&&equal(expected,action.findThirdExpected);
}
function capture(state,action,cardFor){
 if(typeof cardFor!=='function')cardFor=()=>null;
 const ctx=runtime.fromState(state,cardFor),source=ctx?.heroPowers.find(e=>e.id===action.entityId),
  arrival=require('./activation-spell-payout').capture(state,action,cardFor);
 arrival.generatedAcquisition=_reqTripleReward().captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId});
 return {context:runtime.observedStamp(state),validBefore:validateAction(state,action,cardFor),definitionBound:definition(cardFor(ID)),
  source:source?structuredClone(source):null,arrival};
}
function receipt(action,before,after){
 const e=action.findThirdExpected,p=before?.findThirdProof,q=after?.findThirdProof,
  source=p?.source,next=q?.source,none={status:'unobserved',actualGainConfirmed:false};
 if(action.kind!=='heroPower'||action.cardId!==ID||e?.schema!=='find-third-copy/v1'
  ||e.sourceEntityId!==action.entityId||!p?.validBefore||!p.definitionBound||!q?.definitionBound
  ||!runtime.receiptMatches(e.context,{castContext:p.context},{castContext:q.context},{required:true})
  ||!source||!next||[source,next].some(s=>s.id!==e.sourceEntityId||s.cardId!==ID
   ||s.tags.CONTROLLER!==e.owner||s.tags.ZONE!=='PLAY'||s.tags.CARDTYPE!=='HERO_POWER')
  ||source.tags.COST!==e.cost||before.gold-after.gold!==e.cost
  ||slots.read(source,1).value!==e.wishesBefore||slots.read(next,1).value!==e.wishesAfter
  ||!slots.currentUpdate(next,'TAG_SCRIPT_DATA_NUM_1',p.arrival.watermark,q.arrival.watermark))return none;
 const result=_reqTripleReward().verifyGeneratedAcquisition({...e,requested:1,arrivals:1},p.arrival,q.arrival,before,after,
  {creatorIds:[e.sourceEntityId],receiptAction:action,directMergeFromSetaside:true,
   acceptCard:row=>e.eligiblePairs.some(pair=>pair.cardId===row.cardId)});
 if(!result.confirmed||result.goldenIds.length!==1||result.consumedIds.length!==3)return none;
 const pair=e.eligiblePairs.find(pair=>pair.entityIds.every(id=>result.consumedIds.includes(id)));
 if(!pair)return none;
 return {status:'confirmed',actualGainConfirmed:true,cardId:pair.cardId,consumedIds:result.consumedIds,
  goldenIds:result.goldenIds,wishesBefore:e.wishesBefore,wishesAfter:e.wishesAfter,
  rewardReceived:false,next:'replan-the-observed-golden-hand-and-current-options'};
}
module.exports={ID,inspect,bindCandidate,forecastChoices,project,mergeProjection,validateAction,capture,receipt,
 acquisitionListeners,projectArrivalLifecycle};
