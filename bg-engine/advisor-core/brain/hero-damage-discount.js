'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modUtil = require('node:util');
const _reqBattlecryReplayActor = () => require('./battlecry-replay-actor');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqSpendTrinketModel = () => require('./spend-trinket-model');
const _reqHealthPurchase = () => require('./health-purchase');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
// SDK773 Archimonde owns the rollback only. Its frozen printed discount is
// a one-purchase option; real COST/options still own the eventual input.
const ids=new Set(['BG31_873','BG31_873_G','BG34_Giant_596','BG34_Giant_596_G']);
function amount(source,cards){
 if(!ids.has(source.cardId))return 0;
 const f=require('../data/card-catalog.json').records[source.cardId],c=cards.getCard(source.cardId,false),
  text=c?.text,match=text?.match(/下一个酒馆法术消耗的铸币减少（(\d+)）枚/);
 return c?.dbfId===f?.identity.dbfId&&text===f?.printed.templateText&&match?Number(match[1]):0;
}
function add(node,sources){
 if(!sources.length)return;
 const old=node.flags?.nativeNextSpellDiscount;
 node.flags={...node.flags,nativeNextSpellDiscount:{schema:'native-next-spell-discount/v1',
  context:_reqSpellRuntimeContext().stamp(node),amount:(old?.amount||0)+sources.reduce((n,s)=>n+s.amount,0),
  sources:[...old?.sources||[],...sources],scope:'one-next-gold-tavern-spell; current-price-observation-required'}};
}
function potential(node,brain){
 const pending=node.flags?.nativeNextSpellDiscount,empty={total:0,entries:[],pendingCount:0},
  contextStamp=_reqSpellRuntimeContext().stamp(node);
 if(!pending||!(pending.amount>0)||!contextStamp||!_modUtil.isDeepStrictEqual(pending.context,contextStamp))return empty;
 // Quote the same spell twice without letting its coupon value bid itself up.
 const flags={...node.flags};delete flags.nativeNextSpellDiscount;
 const context={...node,flags},quote=require('./spell-purchase').assessSpellPurchase,
  gold=require('./value-ledger').goldUtility;
 const keepValues=new Map();let sharedKeep=null;
 const keepValue=entity=>{
  if(!keepValues.has(entity)){
   if(!sharedKeep&&typeof brain?.evaluationContext==='function'&&Array.isArray(context.board)){
    const evalCtx=brain.evaluationContext(context);
    sharedKeep={context:evalCtx,current:require('./board-value').evaluateBoardValue(context.board,evalCtx)};
   }
   keepValues.set(entity,sharedKeep?brain.boardKeepValue(entity,context,sharedKeep):brain.boardKeepValue(entity,context));
  }
  return keepValues.get(entity);
 };
 let best=null;
 for(const e of node.hand.length>=(node.handMax??10)?[]:node.shop||[]){
  const cost=e.tags?.COST;
  if(!['SPELL','BATTLEGROUND_SPELL'].includes(e.tags?.CARDTYPE)||!Number.isSafeInteger(cost)||cost<=0
   ||_reqHealthPurchase().currency(e)!=='gold')continue;
  const after=Math.max(0,cost-pending.amount);if(after>node.gold)continue;
  require('./decision-budget').checkForecastBudget(node.forecastBudget,'native-discount.quote');
  const useful=quote(e,context,brain,after,{keepValue});if(!useful.worth)continue;
  const before=quote(e,context,brain,cost,{keepValue}),value=Math.max(0,Math.min(useful.value-before.value,gold(cost)-gold(after)));
  require('./decision-budget').checkForecastBudget(node.forecastBudget,'native-discount.quoted');
  if(!best||value>best.value)best={entityId:e.id,cardId:e.cardId,before:cost,conditionalAfter:after,value};
 }
 const value=best?.value??require('./hero-resource-plan').spellDiscountPrior(false,false);
 return {total:value,pendingCount:0,entries:[{kind:'native-next-spell-discount',value,
  amount:pending.amount,sources:pending.sources,...(best?{offer:best}:{}),currentGoldGain:0,actualGainConfirmed:false,
  scope:pending.scope,conditions:best?['observe-current-discounted-price','buy-one-useful-current-offer']:
   ['observe-future-discounted-price','buy-one-useful-offer']}]};
}
function prices(node){return (node.shop||[]).filter(e=>['SPELL','BATTLEGROUND_SPELL'].includes(e.tags?.CARDTYPE)
 &&Number.isSafeInteger(e.tags.COST)&&_reqHealthPurchase().currency(e)==='gold')
 .map(e=>({entityId:e.id,cardId:e.cardId,cost:e.tags.COST}));}
function receipt(expected,before,after){
 const quotes=expected.offersBefore||[],same=_modUtil.isDeepStrictEqual;
 const consistent=same(quotes,before)&&quotes.some(e=>e.cost>0)&&(expected.amounts||[expected.amount]).some(amount=>
  amount>0&&quotes.every(e=>after?.some(a=>a.entityId===e.entityId&&a.cardId===e.cardId&&a.cost===Math.max(0,e.cost-amount))));
 return {status:consistent?'consistent-current-price-delta':'unobserved',attribution:'not-established',trainingLabel:false};
}

function captureSpellDiscount(state,action){
 if(action.kind!=='heroPower'||action.cardId!=='BG31_HERO_006p'||!action.spellDiscountExpected)return null;
 const runtime=_reqSpellRuntimeContext(),bob=state.botPlayer?.(),raw=state.entities.get(action.entityId),
  source=raw&&(state.currentEntity?.(raw)??raw),binding=action.spellDiscountExpected,
  shop=[...state.entities.values()].filter(e=>e.tags.ZONE==='PLAY'&&e.tags.CONTROLLER===bob?.playerId)
   .map(e=>state.currentEntity?.(e)??e);
 const ledger=state.parser?.lifeResourceLedger?.(),observedMarks=observe(state)?.marks||[];
 return {castContext:runtime.observedStamp(state),expected:{amount:1,sourceEntityId:binding.sourceEntityId,sourceCardId:binding.sourceCardId,
   offersBefore:binding.shop.map(e=>({entityId:e.id,cardId:e.cardId,cost:e.cost}))},
  source:source?.cardId===action.cardId?{entityId:source.id,cardId:source.cardId}:null,
  offers:prices({shop}),marks:observedMarks,
  arming:ledger&&!ledger.lost?{streamId:ledger.streamId,epoch:ledger.epoch,line:state.parser.lineNumber,
   frames:[...ledger.identityFrames,...ledger.frames].filter(f=>f.type==='PLAY'&&f.channel==='PowerTaskList'
    &&f.entityId===action.entityId&&f.cardId===action.cardId),
   transitions:observedMarks.filter(m=>m.cardId==='BG31_HERO_006pe'&&m.sourceEntityId===action.entityId)
    .map(m=>{const mark=state.entities.get(m.entityId);
      return {entityId:m.entityId,amount:m.amount,events:mark?.zoneTransitions||[],amountChanges:mark?.couponAmountChanges||[]};
    })}:null};
}
function supplementalReceipt(expected,before,after,{parentConfirmed=false}={}){
 expected=expected||{amount:1,offersBefore:[]};
 const same=_modUtil.isDeepStrictEqual,source={entityId:expected.sourceEntityId,cardId:expected.sourceCardId},
  bound=parentConfirmed&&!!before?.castContext&&same(before.castContext,after?.castContext)
   &&same(expected,before.expected)&&same(expected,after.expected)&&same(source,before.source)&&same(source,after.source),
  delta=receipt(expected,bound?before.offers:[],bound?after.offers:[]),p=before?.arming,q=after?.arming;
 let installation=null;
 if(bound&&p&&q&&p.streamId===q.streamId&&p.epoch===q.epoch){
  for(const mark of q.transitions){
   const prior=before.marks.find(m=>m.entityId===mark.entityId);
   const event=prior?mark.amountChanges?.find(t=>t.from===prior.amount&&t.to===mark.amount
      &&t.controller===before.castContext.playerId&&t.line>p.line&&t.line<=q.line)
    :mark.events.find(t=>t.to==='PLAY'&&t.cardId==='BG31_HERO_006pe'&&t.channel==='PowerTaskList'
      &&t.line>p.line&&t.line<=q.line);
   const added=prior?(Number.isSafeInteger(prior.amount)?mark.amount-prior.amount:null):mark.amount;
   if(added!==expected.amount)continue;
   const frame=event&&q.frames.find(f=>f.owner===before.castContext.playerId&&f.line>p.line
    &&event.causes?.some(c=>c.frameId===f.frameId));
   if(!frame||frame.completed===false)continue;
   installation={status:frame.completed?'coupon-installed':'pending-actor-close',
    entityId:mark.entityId,amount:added,line:event.line,actorFrameId:frame.frameId,
    ...(prior?{previousAmount:prior.amount,totalAmount:mark.amount}:{})};
   break;
  }
 }
 return {...delta,parentConfirmed,source,castContext:before?.castContext??null,amount:1,installation,
  offersBefore:before?.offers||[],offersAfter:after?.offers||[],marksBefore:before?.marks||[],marksAfter:after?.marks||[]};
}

const doomsayerCards=new Set(['BG31_330','BG31_330_G']);
const singleUseMarks=new Set(['BG31_330e','BG31_873pe','BG30_MagicItem_979e','BG31_HERO_006pe']);
const purchaseObservedMarks=new Set(['BG31_330e','BG31_HERO_006pe']);
const spellOffer=e=>['SPELL','BATTLEGROUND_SPELL'].includes(e?.tags?.CARDTYPE)
 &&_reqHealthPurchase().currency(e)==='gold';
const ownedCouponMark=(e,me,host)=>(singleUseMarks.has(e.cardId)||e.cardId==='BG33_870pe')
 &&e.tags.CARDTYPE==='ENCHANTMENT'&&e.tags.CONTROLLER===me.playerId
 &&(e.tags.ATTACHED===me.entityId||host!=null&&e.tags.ATTACHED===host);
function couponMark(e){
 const amount=_reqDataCurrentScriptSlots().read(e,1).value;
 return {entityId:e.id,cardId:e.cardId,sourceEntityId:e.tags.CREATOR??null,
  amount:singleUseMarks.has(e.cardId)&&Number.isSafeInteger(amount)&&amount>0?amount:null};
}

function observedCouponQuote(state,offer,active,owner){
 const quote=offer.latestRecruitSpellQuote;
 if(!quote||!active.length)return null;
 const histories=active.map(mark=>state.entities.get(mark.entityId)?.couponAmountChanges);
 if(active.some((mark,i)=>{
  const latest=histories[i]?.at(-1);
  return !purchaseObservedMarks.has(mark.cardId)||latest?.cardId!==mark.cardId||latest.controller!==owner||latest.to!==mark.amount;
 }))return null;
 const ledger=state.parser.lifeResourceLedger();
 if(ledger.lost||quote.streamId!==ledger.streamId||quote.epoch!==ledger.epoch||quote.cardId!==offer.cardId
  ||quote.controller!==offer.tags.CONTROLLER||quote.line!==offer.tagSources?.COST?.line||quote.to!==offer.tags.COST)return null;
 const prices=[];
 for(let price=quote;price;price=price.prior)prices.push(price);
 let base=null,opening=null;
 for(const price of prices.reverse()){
  const grants=histories.flatMap((history,i)=>{
   const grant=history.findLast(change=>change.line<=price.line);
   return grant?.cardId===active[i].cardId&&grant.controller===owner&&grant.to>0?[grant]:[];
  });
  const inFrame=grant=>price.causes.some(frame=>frame.owner===owner&&grant.causes.some(c=>c.frameId===frame.frameId)),
   activated=price.openingQuote&&grants.length>0&&grants.every(grant=>grant.line<price.openingQuote.bornAt)
    &&price.causes.some(frame=>frame.frameId===price.openingQuote.activationFrameId&&frame.owner===owner);
  if(activated||grants.length>0&&grants.every(grant=>inFrame(grant)&&(grant.from??0)===0)){
   base=price.from;
   opening=activated?price.openingQuote:null;
  }
  const reduction=grants.reduce((total,grant)=>total+grant.to,0);
  if(base==null||!activated&&!grants.some(inFrame)||price.to!==Math.max(0,base-reduction)){base=null;opening=null;}
 }
 const reduction=active.reduce((total,mark)=>total+mark.amount,0);
 if(base==null||quote.to!==Math.max(0,base-reduction))return null;
 const entityIds=active.map(mark=>mark.entityId);
 return {...(entityIds.length===1?{entityId:entityIds[0]}:{}),entityIds,undiscountedCost:base,discountedCost:quote.to,line:quote.line,
  ...(opening?{openingQuote:{...opening}}:{})};
}

function observe(state){
 const me=state.humanPlayer?.(),bob=state.botPlayer?.();
 if(!me||!bob||state.phase!=='recruit')return null;
 const host=state.entities.get(me.entityId)?.tags?.HERO_ENTITY,marks=[];
 for(const raw of state.entities.values()){
  if(!singleUseMarks.has(raw.cardId)&&raw.cardId!=='BG33_870pe')continue;
  const entity=state.currentEntity?.(raw)??raw;
  if(entity.tags.ZONE==='PLAY'&&ownedCouponMark(entity,me,host))marks.push(couponMark(entity));
 }
 if(!marks.length)return null;
 const offers=[];
 for(const raw of state.entities.values()){
  if(raw.tags.ZONE!=='PLAY'||raw.tags.CONTROLLER!==bob.playerId||!spellOffer(raw))continue;
  const offer=state.currentEntity?.(raw)??raw;
  if(Number.isSafeInteger(offer.tags.COST)){
   const quote=observedCouponQuote(state,offer,marks,me.playerId);
   offers.push({entityId:offer.id,cardId:offer.cardId,cost:offer.tags.COST,...(quote?{couponQuote:quote}:{})});
  }
 }
 return {marks,offers};
}

function battlecryDiscount(node,action,cardFor,{zone='HAND',replays=1}={}){
 if(action?.kind!=='play'||!doomsayerCards.has(action.cardId)||action.target!=null)return null;
 const source=(zone==='PLAY'?node.board:node.hand)?.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
 const t=source?.tags;
 if(t?.ZONE!==zone||t.CONTROLLER!==node.playerId||t.CARDTYPE!=='MINION'||t.SILENCED||t.DORMANT)return null;
 const facts=require('../data/card-catalog.json').records[source.cardId],card=cardFor(source.cardId);
 if(card?.dbfId!==facts.identity.dbfId||card.text!==facts.printed.templateText||
    [source.cardText,t.CARDTEXT].some(text=>text!=null&&text!==card.text))return null;
 const perTrigger=Number(card.text.match(/减少（(\d+)）枚/)?.[1]);
 const repeats=_reqBattlecryRepeat().battlecryRepeats(node,cardFor,{source,replays});
 if(repeats.status!=='known'||!perTrigger)return null;
 return {entityId:source.id,cardId:source.cardId,amount:perTrigger*repeats.count,count:repeats.count,
  repeatSources:repeats.sources,consumed:repeats.consumed};
}

// Observed COST already includes all installed effects. Only newly projected
// callbacks discount that quote. Purchase consumes the attached marks once,
// including if a different shop spell was bought or the source was sold.
function bindPurchase(node,candidate){
 if(candidate?.action.kind!=='buy')return candidate;
 const pending=node.flags?.nativeNextSpellDiscount,restored=node.flags?.restoredTavernSpellQuotes;
 if(!pending&&!restored)return candidate;
 const offer=node.shop?.find(e=>e.id===candidate.action.entityId);
 if(!spellOffer(offer))return candidate;
 const rootCost=candidate.observedSpellPurchaseCost??candidate.cost;
 const quote=restored?.find(e=>e.entityId===offer.id&&e.cardId===offer.cardId);
 if(quote&&(quote.cost==null||rootCost!==quote.observedCost))return null;
 const base=quote?.cost??rootCost;
 if(!Number.isSafeInteger(base))return candidate;
 const cost=Math.max(0,base-(pending?.amount??0));
 return candidate.cost===cost?candidate:{...candidate,cost,observedSpellPurchaseCost:rootCost};
}

function project(node,draft,candidate,cards){
 const action=candidate.action;
 if(action.kind==='play'&&doomsayerCards.has(action.cardId)){
  const discount=battlecryDiscount(node,action,id=>cards?.getCard?.(id,false));
  if(discount){
   add(draft,[discount]);
   _reqBattlecryRepeat().consumeRepeatCharges(draft,discount.consumed);
  }
  return;
 }
 if(action.kind!=='buy')return;
 const active=node.tavernSpellDiscounts,pending=node.flags?.nativeNextSpellDiscount;
 if(!active&&!pending||!spellOffer(node.shop.find(e=>e.id===action.entityId)))return;
 const flags={...draft.flags};delete flags.nativeNextSpellDiscount;
 if(active){
  const amount=active.marks.every(e=>e.amount!=null)?active.marks.reduce((n,e)=>n+e.amount,0):null;
  const rows=active.offers.filter(e=>e.entityId!==action.entityId).map(e=>({...e,observedCost:e.cost,
   // Zero is a clipped price. The lost part cannot be inferred by addition.
   cost:e.couponQuote?.undiscountedCost??(amount!=null&&e.cost>0?e.cost+amount:null)}));
  flags.restoredTavernSpellQuotes=rows;
  draft.shop=draft.shop.map(e=>{
   const q=rows.find(r=>r.entityId===e.id&&r.cardId===e.cardId);
   return q?{...e,tags:{...e.tags,COST:q.cost}}:e;
  });
  draft.tavernSpellDiscounts=null;
 }
 draft.flags=flags;
}

function inspectReplay(ctx,sourceId,targetId,cardFor,cards=null){
 const actors=_reqBattlecryReplayActor(),runtime=_reqSpellRuntimeContext(),
  current=_reqDataCurrentVisibleState(),activity=require('../data/current-activity'),context=runtime.stamp(ctx),
  actor=actors.sourceBinding(ctx,actors.findSource(ctx,sourceId),cardFor),target=ctx.board?.find(e=>e.id===targetId);
 if(!context||!actor||sourceId===targetId||!doomsayerCards.has(target?.cardId)
  ||!Number.isSafeInteger(ctx.gold)||ctx.gold<actor.cost||ctx.flags?.activated?.[sourceId]
  ||ctx.flags?.heroReplayOptionUsed?.[sourceId]!=null||!current.visible(target,{types:['MINION'],zones:['PLAY']})
  ||target.tags.CONTROLLER!==ctx.playerId||activity.read(target,'SILENCED').value!==false
  ||activity.read(target,'DORMANT').value!==false)return null;
 const primary=battlecryDiscount(ctx,{kind:'play',entityId:target.id,cardId:target.cardId},cardFor,{zone:'PLAY',replays:actor.replays});
 return primary?{schema:'spell-discount-replay/v1',context,sourceEntityId:sourceId,sourceCardId:actor.cardId,actor,
  targetEntityId:targetId,targetCardId:target.cardId,primary,count:primary.count,amount:primary.amount,
  repeatSources:primary.repeatSources,consumed:primary.consumed,
  scope:'next-spell coupon installation; current price and actual purchase require fresh observation'}:null;
}
function bindReplayCandidate(candidate,ctx,brain){
 const actors=_reqBattlecryReplayActor();
 if(!actors.matchesAction(candidate.action))return null;
 const bindings=new WeakMap(),cardFor=id=>brain.card(id),expected=node=>{
  if(!bindings.has(node))bindings.set(node,inspectReplay(node,candidate.action.entityId,candidate.action.target,cardFor,brain.cards));
  return bindings.get(node);
 },initial=expected(ctx);
 if(!initial||initial.actor.cost!==candidate.cost)return null;
 const actionFor=node=>{const e=expected(node);return e&&e.actor.cost===candidate.cost?{...candidate.action,
  ...actors.actionFields(e.actor,candidate.action),targetZone:'PLAY',spellDiscountReplayExpected:e,
  reason:'重触发当前末日预言者战吼，安装下次法术减费；实际优惠券和报价到账后重新比较'}:null;};
 return {...candidate,action:actionFor(ctx),actionForState:actionFor,utility:0,terminal:false,modelBoundary:null,
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!actionFor(node),apply:(draft,node)=>{
   const e=expected(node);if(!e||e.actor.cost!==candidate.cost)return false;
   add(draft,[e.primary]);
   if(e.actor.cardId!==actors.HERO)draft.flags={...draft.flags,activated:{...draft.flags?.activated,[e.sourceEntityId]:true}};
   return true;
  }};
}
function buildReplayCandidates({action,entity,ctx,brain,durationMs=1200}){
 const actors=_reqBattlecryReplayActor(),actor=actors.sourceBinding(ctx,entity,id=>brain.card(id));
 if(!actor||actors.actionKind(actor.cardId)!=='activate'||!actors.matchesAction({...action,cardId:actor.cardId}))return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const candidate=bindReplayCandidate({action:{...action,cardId:actor.cardId,target,...actors.actionFields(actor,action)},
   cost:actor.cost,durationMs,utility:0},ctx,brain);return candidate?[candidate]:[];
 });
}
function validateAction(state,action,cardFor,cards=null){
 const actors=_reqBattlecryReplayActor(),ctx=_reqSpellRuntimeContext().fromState(state,cardFor),
  expected=ctx&&inspectReplay(ctx,action.entityId,action.target,cardFor,cards);
 return !!expected&&actors.parametersMatch(action,expected.actor)
  &&_modUtil.isDeepStrictEqual(expected,action.spellDiscountReplayExpected);
}
function resolveForecast(action,state,live){
 const runtime=_reqSpellRuntimeContext(),actors=_reqBattlecryReplayActor(),
  ctx=state.recruitContextForActivation?.()??runtime.fromState(state,state.cardFor),
  prior=action.spellDiscountReplayExpected,e=ctx&&inspectReplay(ctx,action.entityId,action.target,state.cardFor);
 if(!prior||!e||!_modUtil.isDeepStrictEqual(e,prior))return null;
 return {...action,...live,...require('./plan-commitment').growthActionMetadata(action),target:action.target,targetZone:'PLAY',
  ...actors.actionFields(e.actor,action),spellDiscountReplayExpected:e,optionIndex:live.optionIndex,
  basedOnRevision:state.stateRevision??state.optionsSeq??live.basedOnRevision,forecastOnly:false};
}
function captureCoupon(state){
 const runtime=_reqSpellRuntimeContext(),me=state.humanPlayer?.(),
  marks=[...state.entities.values()].filter(row=>row.cardId==='BG31_330e').map(row=>state.currentEntity?.(row)??row);
 const ledger=state.parser.lifeResourceLedger();
 return {context:runtime.observedStamp(state),watermark:state.parser.lineNumber,
  streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,openFrames:ledger.frames.map(frame=>frame.frameId),
  playerEntityId:me?.entityId,heroEntityId:state.entities.get(me?.entityId)?.tags.HERO_ENTITY??null,
  knownMarkIds:marks.map(row=>row.id),marks:structuredClone(marks),observation:observe(state)};
}
function physicalCoupon(ctx,action,cardFor){
 const discount=battlecryDiscount(ctx,action,cardFor);
 return discount&&{context:_reqSpellRuntimeContext().stamp(ctx),targetEntityId:discount.entityId,
  targetCardId:discount.cardId,amount:discount.amount};
}
function physicalCouponReceipt(expected,before,after){
 const context=_reqSpellRuntimeContext();
 if(!before||!after||before.lost||after.lost||before.streamId!==after.streamId||before.epoch!==after.epoch
  ||!context.receiptMatches(expected.context,{castContext:before.context},{castContext:after.context},{required:true}))
  return couponReceipt(expected);
 const owner=expected.context.playerId,source=f=>f.entityId===expected.targetEntityId&&f.cardId===expected.targetCardId&&f.owner===owner;
 return couponReceipt(expected,before,after,event=>{
  if(event.channel!=='PowerTaskList'||event.line<=before.watermark||event.line>after.watermark)return null;
  const play=event.causes?.find(frame=>frame.type==='PLAY'&&source(frame)&&frame.line>before.watermark
   &&!after.openFrames.includes(frame.frameId));
  const power=play&&event.causes.find(frame=>frame.type==='POWER'&&source(frame)&&frame.line>play.line
   &&!after.openFrames.includes(frame.frameId));
  return power?{actorFrameId:play.frameId,targetFrameId:power.frameId}:null;
 });
}
function captureCouponPurchase(state,action,rows){
 const raw=state.entities.get(action.entityId),offer=raw&&(state.currentEntity?.(raw)??raw),me=state.humanPlayer?.();
 if(!me||!spellOffer(offer))return null;
 const host=state.entities.get(me.entityId)?.tags.HERO_ENTITY;
 const owned=rows.filter(e=>ownedCouponMark(e,me,host)),marks=owned.filter(e=>purchaseObservedMarks.has(e.cardId));
 if(!marks.length)return null;
 const ledger=state.parser?.lifeResourceLedger?.();
 if(!ledger)return null;
 return {context:_reqSpellRuntimeContext().observedStamp(state),line:state.parser.lineNumber,
  streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,shopOwner:state.botPlayer?.()?.playerId,
  payment:_reqSpendTrinketModel().captureGoldPayment(state,action),
  offer:{cardId:offer.cardId,controller:offer.tags.CONTROLLER,zone:offer.tags.ZONE,
   cost:_reqDataCurrentVisibleState().currentTag(offer,'COST')?offer.tags.COST:null,
   couponQuote:offer.tags.ZONE==='PLAY'?observedCouponQuote(state,offer,owned.filter(e=>e.tags.ZONE==='PLAY')
    .map(e=>couponMark(state.currentEntity?.(e)??e)),me.playerId):null,
   transitions:structuredClone(offer.zoneTransitions||[])},
  marks:marks.map(e=>({id:e.id,cardId:e.cardId,zone:e.tags.ZONE,amount:_reqDataCurrentScriptSlots().read(e,1).value,
   transitions:structuredClone(e.zoneTransitions||[])})),
  purchaseFrames:[...ledger.actions,...ledger.frames].filter(f=>f.cardId==='TB_BaconShop_DragBuy_Spell'
   &&f.targetId===offer.id&&f.owner===me.playerId&&f.type==='PLAY'&&f.channel==='PowerTaskList')};
}
function observeCouponPurchase(action,before,after,{parentConfirmed}){
 const p=before?.couponPurchaseProof,q=after?.couponPurchaseProof,known=p?.marks.filter(m=>m.zone==='PLAY');
 if(!known?.length)return null;
 const result={status:'unobserved',spellEntityId:action.entityId,spellCardId:action.cardId,
  observedOfferCost:p.offer.cost??null,currentGoldBefore:before.gold,currentGoldAfter:after?.gold??null,
  consumedCoupons:[],realizedSavings:null,trainingLabel:false};
 if(!parentConfirmed||!q||p.lost||q.lost||p.streamId!==q.streamId||p.epoch!==q.epoch
  ||!p.context||!_modUtil.isDeepStrictEqual(p.context,q.context)||q.line<=p.line
  ||p.offer.cardId!==action.cardId||q.offer.cardId!==action.cardId||p.offer.zone!=='PLAY'||p.offer.controller!==p.shopOwner
  ||q.offer.controller!==p.context.playerId)return result;
 const arrivals=q.offer.transitions.filter(t=>t.from==='PLAY'&&t.to==='HAND'&&t.channel==='PowerTaskList'
  &&t.cardId===action.cardId&&t.line>p.line&&t.line<=q.line);
 const frame=q.purchaseFrames.find(f=>f.line>p.line&&(action.buyerId==null||f.entityId===action.buyerId)
  &&arrivals.some(t=>t.causes?.some(c=>c.frameId===f.frameId)));
 if(!frame)return result;
 if(frame.completed===undefined)return {...result,status:'pending-purchase-close'};
 const closedAtLine=frame.completedAtSource?.line;
 if(!frame.completed||!Number.isSafeInteger(closedAtLine)||closedAtLine>q.line)return result;
 const arrival=arrivals.find(t=>t.line<=closedAtLine&&t.causes?.some(c=>c.frameId===frame.frameId));
 if(!arrival)return result;
 const consumedCoupons=known.flatMap(old=>{
  const mark=q.marks.find(e=>e.id===old.id&&e.cardId===old.cardId);
  const spent=mark?.transitions.find(t=>t.from==='PLAY'&&['GRAVEYARD','REMOVEDFROMGAME'].includes(t.to)
   &&t.channel==='PowerTaskList'&&t.cardId===old.cardId&&t.line<=closedAtLine
   &&t.causes?.some(c=>c.frameId===frame.frameId)&&t.causes.some(c=>c.type==='TRIGGER'&&c.entityId===mark.id&&c.cardId===t.cardId));
  return spent?[{entityId:mark.id,cardId:mark.cardId,amount:old.amount,line:spent.line}]:[];
 });
 if(!consumedCoupons.length)return result;
 const debit=_reqSpendTrinketModel().observedGoldPayment(p.payment,q.payment,{context:p.context,cost:p.offer.cost});
 const payment=debit&&(debit.frameId===frame.frameId||debit.paid===0)?{...debit,frameId:frame.frameId}:null;
 const quote=p.offer.couponQuote,
  realizedSavings=quote&&payment?.paid===quote.discountedCost&&(quote.entityIds??[quote.entityId]).every(id=>consumedCoupons.some(e=>e.entityId===id))
   ?quote.undiscountedCost-payment.paid:null;
 return {...result,status:'coupon-consumed-in-purchase',consumedCoupons,payment,realizedSavings,
  ...(realizedSavings!==null?{pairedOfferQuote:quote}:{}),arrivalLine:arrival.line,
  purchaseClosedAtLine:closedAtLine,availableNow:q.offer.zone==='HAND'};
}
function capture(state,action,cardFor){
 const actors=_reqBattlecryReplayActor(),runtime=_reqSpellRuntimeContext(),
  ctx=runtime.fromState(state,cardFor),e=action.spellDiscountReplayExpected,
  source=ctx&&actors.findSource(ctx,action.entityId),target=ctx?.board.find(row=>row.id===action.target),
  ids=new Set([...(e?.repeatSources||[]),...(e?.consumed||[])].map(row=>row.entityId)),row=require('./gem-quality-battlecry').row;
 return {...captureCoupon(state),
  expected:ctx&&inspectReplay(ctx,action.entityId,action.target,cardFor),
  actor:source&&actors.sourceBinding(ctx,source,cardFor,{allowSpent:true}),sourceUse:actors.captureUse(state,action),
  payment:_reqSpendTrinketModel().captureGoldPayment(state,action),
  target:target&&structuredClone(target),
  modifiers:[...(ctx?.board||[]),...(ctx?.trinkets||[]),...(ctx?.questRewardEntities||[])].filter(e=>ids.has(e.id??e.entityId)).map(row)};
}
function couponReceipt(e,p,q,match,{amountFrame='actorFrameId'}={}){
 const current=_reqDataCurrentVisibleState(),slots=_reqDataCurrentScriptSlots(),
  integer=n=>Number.isSafeInteger(n)&&n>=0,result={status:'unobserved',currentPrefixConfirmed:false,fullEffectConfirmed:false,futurePurchaseConfirmed:false,
   trainingLabel:false,actualGainConfirmed:false,currentGoldGain:0,expectedDiscountAmount:e?.amount??null,
   observedDiscountAmount:null,installations:[],
   scope:'this actor coupon installation and independently observed amount only; discounted purchase and realized savings remain unobserved'};
 if(!match)return result;
 const bound=(mark,proof)=>mark?.cardId==='BG31_330e'&&current.visible(mark,{types:['ENCHANTMENT'],zones:['PLAY']})
  &&mark.tags.CONTROLLER===e.context.playerId&&mark.tags.CREATOR===e.targetEntityId
  &&[proof.playerEntityId,proof.heroEntityId].includes(mark.tags.ATTACHED)
  &&['ATTACHED','CREATOR','CONTROLLER'].every(key=>current.currentTag(mark,key))
  &&proof.observation?.marks.some(row=>row.entityId===mark.id&&row.cardId===mark.cardId&&row.sourceEntityId===e.targetEntityId);
 const installations=q.marks.flatMap(mark=>{
  if(!bound(mark,q)){
   // A later purchase can spend the mark and overwrite its current amount.
   // Use the original positive changes and their replay frame in that case.
   const spent=mark.zoneTransitions?.find(t=>t.from==='PLAY'&&['GRAVEYARD','REMOVEDFROMGAME'].includes(t.to)
    &&t.channel==='PowerTaskList'&&t.cardId===mark.cardId
    &&t.causes?.some(f=>f.type==='PLAY'&&f.cardId==='TB_BaconShop_DragBuy_Spell'
     &&f.owner===e.context.playerId)&&t.causes.some(f=>f.type==='TRIGGER'&&f.entityId===mark.id&&f.cardId===mark.cardId));
   if(!spent)return [];
   const newMark=!p.knownMarkIds.includes(mark.id),old=p.marks.find(row=>row.id===mark.id);
   if(!newMark&&!bound(old,p))return [];
   const installation=newMark&&mark.zoneTransitions.find(t=>t.to==='PLAY'&&t.cardId===mark.cardId&&t.line<spent.line&&match(t));
   if(newMark&&!installation)return [];
   const installedBy=installation&&match(installation);
   const rows=(mark.couponAmountChanges||[]).flatMap(change=>{
    const cause=change.line<spent.line&&change.cardId===mark.cardId&&change.controller===e.context.playerId
     &&change.creator===e.targetEntityId&&[p.playerEntityId,p.heroEntityId].includes(change.attached)&&match(change);
    const from=change.from??(newMark?0:null);
    return cause&&integer(from)&&integer(change.to)&&change.to>from
     &&(!installedBy||cause[amountFrame]===installedBy[amountFrame])
     ?[{...change,...cause,from}]:[];
   });
   if(!rows.length)return [];
   return [{enchantmentEntityId:mark.id,kind:newMark?'new-mark':'updated-mark',
    line:installation?.line??rows[0].line,actorFrameId:rows[0].actorFrameId,targetFrameId:rows[0].targetFrameId,
    beforeAmount:rows[0].from,afterAmount:rows.at(-1).to,
    discountDelta:rows.reduce((sum,row)=>sum+row.to-row.from,0)}];
  }
  const afterAmount=slots.read(mark,1).value,old=p.marks.find(row=>row.id===mark.id);
  if(!p.knownMarkIds.includes(mark.id)){
   const event=mark.zoneTransitions?.find(event=>event.to==='PLAY'&&event.cardId===mark.cardId&&event.channel==='PowerTaskList'
    &&event.line>p.watermark&&event.line<=q.watermark&&match(event));
   const cause=event&&match(event),amountSource=mark.tagSources?.TAG_SCRIPT_DATA_NUM_1,
    amountCause=amountSource?.channel==='PowerTaskList'&&current.currentTag(mark,'TAG_SCRIPT_DATA_NUM_1')&&match(amountSource);
   return cause?[{enchantmentEntityId:mark.id,kind:'new-mark',line:event.line,...cause,
    beforeAmount:0,afterAmount,discountDelta:amountCause&&amountCause[amountFrame]===cause[amountFrame]?afterAmount:null}]:[];
  }
  const beforeAmount=old&&slots.read(old,1).value,update=mark.tagSources?.TAG_SCRIPT_DATA_NUM_1,
   cause=bound(old,p)&&integer(beforeAmount)&&integer(afterAmount)&&afterAmount>beforeAmount
    &&current.currentTag(mark,'TAG_SCRIPT_DATA_NUM_1')&&update?.channel==='PowerTaskList'
    &&update.line>p.watermark&&update.line<=q.watermark&&match(update);
  return cause?[{enchantmentEntityId:mark.id,kind:'updated-mark',line:update.line,...cause,
   beforeAmount,afterAmount,discountDelta:afterAmount-beforeAmount}]:[];
 });
 if(!installations.length)return result;
 const observedDiscountAmount=installations.every(row=>integer(row.discountDelta))?installations.reduce((sum,row)=>sum+row.discountDelta,0):null,
  fullEffectConfirmed=observedDiscountAmount===e.amount;
 return {...result,status:fullEffectConfirmed?'coupon-amount-confirmed':'installation-confirmed',currentPrefixConfirmed:true,
  fullEffectConfirmed,observedDiscountAmount,installations};
}
function verify(action,before,after){
 const actors=_reqBattlecryReplayActor(),activity=require('../data/current-activity'),
  current=_reqDataCurrentVisibleState(),equal=_modUtil.isDeepStrictEqual,
  integer=n=>Number.isSafeInteger(n)&&n>=0,e=action.spellDiscountReplayExpected,
  p=before?.spellDiscountReplayProof,q=after?.spellDiscountReplayProof;
 action.spellDiscountReplayReceipt=couponReceipt(e);
 if(!actors.matchesAction(action)||e?.schema!=='spell-discount-replay/v1'||!actors.parametersMatch(action,e.actor)
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||e.targetEntityId!==action.target
  ||!equal(e,p?.expected)||!equal(e.actor,p.actor)||!equal(e.actor,q?.actor)
  ||!equal(e.context,p.context)||!equal(e.context,q.context)||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark
  ||!integer(before.gold)
  ||![p,q].every(proof=>proof.target?.id===e.targetEntityId&&proof.target.cardId===e.targetCardId
   &&proof.target.tags.CONTROLLER===e.context.playerId&&current.visible(proof.target,{types:['MINION'],zones:['PLAY']})
   &&activity.read(proof.target,'SILENCED').value===false&&activity.read(proof.target,'DORMANT').value===false)
  ||p.target.cardText!==q.target.cardText||p.target.tags.CARDTEXT!==q.target.tags.CARDTEXT
  ||!_reqBattlecryRepeat().verifyRepeatSources(e,p.modifiers,q.modifiers,e.context.playerId,{replays:e.actor.replays}))return false;
 const match=actors.replayEffectCauseMatcher(e,p.sourceUse,q.sourceUse);
 const receipt=couponReceipt(e,p,q,match);
 if(!receipt.currentPrefixConfirmed)return false;
 if(after.gold!==before.gold-e.actor.cost){
  const debit=_reqSpendTrinketModel().observedGoldPayment(p.payment,q.payment,{context:e.context,cost:e.actor.cost});
  if(!debit||debit.paid!==0&&receipt.installations.some(row=>row.actorFrameId!==debit.frameId))return false;
 }
 action.spellDiscountReplayReceipt=receipt;
 return true;
}
module.exports={amount,add,potential,prices,receipt,captureSpellDiscount,supplementalReceipt,observe,doomsayerCards,battlecryDiscount,bindPurchase,project,
 inspectReplay,bindReplayCandidate,buildReplayCandidates,validateAction,resolveForecast,capture,verify,captureCoupon,couponReceipt,
 captureCouponPurchase,observeCouponPurchase,physicalCoupon,physicalCouponReceipt};
