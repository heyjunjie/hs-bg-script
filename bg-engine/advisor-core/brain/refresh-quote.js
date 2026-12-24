'use strict';
const _reqSeason15TimewarpedLooter = () => require('./season15/timewarped-looter');
const _reqSeason15TimewarpedElise = () => require('./season15/timewarped-elise');
const scriptSlots=require('../data/current-script-slots');
const _modUtil = require('node:util');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqCheeseWheel = () => require('./cheese-wheel');
const integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
const current=require('../data/current-visible-state'),{currentTag}=current;
const { REFRESH_BUTTONS, isRefreshButton, offerTier, frozenShopOrigin, attributedOfferInsertions } = require('../data/shop-offer-origin');
const cumulativeShopParents={BG_ShopBuff_Ench:'BG_ShopBuff',BG_ShopBuff_Elemental_Ench:'BG_ShopBuff_Elemental'};
function grantFree(draft,count){
 if(!integer(count))return null;
 const before=draft.freeRefreshCount;
 if(before==null){
  const pending=(draft.flags?.pendingFreeRefreshGrant??0)+count;
  draft.flags={...draft.flags,pendingFreeRefreshGrant:pending,refreshQuoteObservationRequired:true};
  return {before:null,after:null,count};
 }
 const after=before+count;if(!integer(before)||!integer(after))return null;
 draft.freeRefreshCount=after;return {before,after,count};
}
const FREE_REFRESH_BATTLECRIES=Object.freeze({BGS_116:{dbfId:64042,amount:2},TB_BaconUps_167:{dbfId:64045,amount:4}});
function isFreeRefreshBattlecry(entity,cards){
 const rule=FREE_REFRESH_BATTLECRIES[entity?.cardId],card=rule&&cards?.getCard?.(entity.cardId,false);
 return !!rule&&entity.tags?.CARDTYPE==='MINION'&&card?.id===entity.cardId&&card.dbfId===rule.dbfId
  &&card.type==='Minion'&&card.set==='Battlegrounds'&&plain(card.text)===`战吼：获得${rule.amount}次免费的刷新。`
  &&Array.from({length:6},(_,i)=>card.scriptNums?.[i]??card.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null).every(n=>n===null);
}
function inspectBattlecryGrant(node,action,cards,{zone='HAND',requireCounter=true}={}){
 const actors=require('./battlecry-replay-actor'),replay=actors.matchesAction(action);
 if(!replay&&(action?.kind!=='play'||!FREE_REFRESH_BATTLECRIES[action.cardId]))return {status:'none'};
 const current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
  source=replay?node.board?.find(e=>(e.id??e.entityId)===action.target)
   :(zone==='PLAY'?node.board:node.hand)?.find(e=>(e.id??e.entityId)===action.entityId&&e.cardId===action.cardId),
  rule=FREE_REFRESH_BATTLECRIES[source?.cardId??action.cardId],context=_reqSpellRuntimeContext().stamp(node),
  boundary=reason=>({status:'observation-boundary',reason});
 if(replay&&!rule)return {status:'none'};
 const actor=replay?actors.sourceBinding(node,actors.findSource(node,action.entityId),id=>cards?.getCard?.(id,false)):null;
 if(replay&&(!actors.parametersMatch(action,actor)||(source.id??source.entityId)===actor.entityId
   ||!integer(node.gold)||node.gold<actor.cost||node.flags?.activated?.[actor.entityId]
   ||node.flags?.heroReplayOptionUsed?.[actor.entityId]!=null))return boundary('free-refresh-battlecry-current-replay-actor-unbound');
 if(!context||!isFreeRefreshBattlecry(source,cards)||!current.visible(source,{zones:[replay?'PLAY':zone]})
  ||source.tags.CONTROLLER!==node.playerId||activity.read(source,'SILENCED').value!==false
  ||activity.read(source,'DORMANT').value!==false||!replay&&action.target!=null||(action.subOptions||[]).length
  ||source.tags.CARDTEXT!=null&&plain(source.tags.CARDTEXT)!==`战吼：获得${rule.amount}次免费的刷新。`)
  return boundary('free-refresh-battlecry-current-source-unbound');
 const repeated=require('./battlecry-repeat').battlecryRepeats(node,id=>cards.getCard(id,false),{source,replays:actor?.replays??1});
 if(repeated.status!=='known')return boundary(repeated.reason);
 const before=node.freeRefreshCount,after=before+rule.amount*repeated.count,
  counterObserved=integer(before)&&integer(repeated.count)&&repeated.count>0&&integer(after);
 if(!counterObserved&&requireCounter)
  return boundary('free-refresh-current-counter-unobserved');
 return {status:'known',expected:{schema:'free-refresh-battlecry/v1',context,
  sourceEntityId:source.id??source.entityId,sourceCardId:source.cardId,owner:node.playerId,
  amount:rule.amount,castCount:repeated.count,before:counterObserved?before:null,after:counterObserved?after:null,
  repeatSources:repeated.sources,consumed:repeated.consumed,...(!requireCounter?{counterObserved}:{}),
  ...(replay?{replayActor:{kind:action.kind,...actor}}:{})}};
}
function applyBattlecryGrant(node,draft,candidate,cards){
 const result=inspectBattlecryGrant(node,candidate.action,cards);
 if(result.status!=='known')return result;
 // The shared battlecry-board-growth callback owns repeat-charge consumption.
 // This primary only grants its known credits; a new button quote is observed later.
 if(!grantFree(draft,result.expected.amount*result.expected.castCount))
  return {status:'observation-boundary',reason:'free-refresh-current-counter-unobserved'};
 return {...result,reason:'free-refresh-requires-fresh-client-quote'};
}
function validateBattlecryGrant(state,action,cardFor){
 const node=_reqSpellRuntimeContext().fromState(state,cardFor);
 if(!node)return false;
 const result=inspectBattlecryGrant(node,action,{getCard:cardFor});
 return result.status==='known'&&_modUtil.isDeepStrictEqual(result.expected,action.freeRefreshExpected);
}
function verifyBattlecryGrant(action,before,after){
 const e=action.freeRefreshExpected,replay=e?.replayActor,rule=FREE_REFRESH_BATTLECRIES[e?.sourceCardId],
  a=replay?before?.targetEntity:before?.entity,b=replay?after?.targetEntity:after?.entity,
  callbackCount=replay?0:(action.playedCardGrowthExpected?.sources||[]).filter(p=>p.family==='played-elemental-free-refresh')
   .reduce((count,p)=>count+p.count,0);
 if(e?.schema!=='free-refresh-battlecry/v1'||!rule)return 'unobserved';
 if(replay){
  const actors=require('./battlecry-replay-actor'),p=before?.freeRefreshReplayProof,q=after?.freeRefreshReplayProof,
   {kind,...actor}=replay,equal=_modUtil.isDeepStrictEqual;
  if(kind!==action.kind||!actors.parametersMatch(action,replay)||action.target!==e.sourceEntityId
   ||action.entityId===e.sourceEntityId||actor.owner!==e.owner||!integer(actor.cost)
   ||!equal(actor,p?.actor)||!equal(actor,q?.actor)||!equal(e.context,p?.context)||!equal(e.context,q?.context)
   ||!integer(before?.gold)||after?.gold!==before.gold-actor.cost
   ||!actors.verifyUse({sourceEntityId:action.entityId,sourceCardId:action.cardId,owner:actor.owner},p,q))return 'unobserved';
 }else if(action.kind!=='play'||action.target!=null||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
   ||!integer(before?.gold)||before.gold!==after?.gold)return 'unobserved';
 return e.owner===e.context?.playerId
  &&e.amount===rule.amount&&integer(e.before)&&integer(e.castCount)&&e.castCount>0
  &&integer(e.after)&&e.after===e.before+e.amount*e.castCount
  &&_reqSpellRuntimeContext().receiptMatches(e.context,before,after,{required:true})
  &&a?.id===e.sourceEntityId&&a.cardId===e.sourceCardId&&a.cardType==='MINION'&&a.controller===e.owner&&a.zone===(replay?'PLAY':'HAND')
  &&b?.id===a.id&&b.cardId===a.cardId&&b.cardType==='MINION'&&b.controller===a.controller&&b.zone==='PLAY'
  &&!a.silenced&&!a.dormant&&!b.silenced&&!b.dormant
  &&before.freeRefreshCount===e.before&&after.freeRefreshCount===e.after+callbackCount
  &&Array.isArray(before.freeRefreshRepeatSources)&&Array.isArray(after.freeRefreshRepeatSources)
  &&require('./battlecry-repeat').verifyRepeatSources({count:e.castCount,repeatSources:e.repeatSources,consumed:e.consumed},
   before.freeRefreshRepeatSources,after.freeRefreshRepeatSources,e.owner,{replays:replay?.replays??1})?'confirmed':'unobserved';
}

function observedButton(state,owner){
 const buttons=[...state.entities.values()].filter(e=>isRefreshButton(e.cardId)
  &&e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY');
 const options=state.parser?.options?.list??[];
 return buttons.find(e=>options.some(o=>o.entityId===e.id&&o.error==='NONE'))
  ??buttons.find(e=>options.some(o=>o.entityId===e.id))
  ??buttons.find(e=>e.cardId==='TB_BaconShop_8p_Reroll_Button')??buttons[0];
}
function inspect({refreshEntity:e,playerId,cardFor,freeRefreshCount,requireAppliedQuote=false}){
 if(!e)return requireAppliedQuote?{status:'observation-boundary',reason:'refresh-current-button-unobserved'}:{status:'legacy-unbound'};
 const t=e.tags||{},c=cardFor?.(e.cardId),reject=reason=>({status:'observation-boundary',reason});
 if(!isRefreshButton(e.cardId)||c?.id!==e.cardId||c.dbfId!==REFRESH_BUTTONS.get(e.cardId)||c.type?.toUpperCase()!=='GAME_MODE_BUTTON'
  ||c.set!=='Battlegrounds'||plain(c.text)!=='让酒馆换上新的卡牌。'
  ||Array.from({length:6},(_,i)=>c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null).some(n=>n!==null))
  return reject('refresh-current-button-definition-unbound');
 if(!integer(e.id??e.entityId)||(e.id??e.entityId)<=0||!integer(playerId)||playerId<=0||t.CONTROLLER!==playerId
  ||t.ZONE!=='PLAY'||t.CARDTYPE!=='GAME_MODE_BUTTON'||!integer(t.COST)||!currentTag(e,'COST')
  ||t.CARDTEXT!=null&&plain(t.CARDTEXT)!==plain(c.text))return reject('refresh-current-button-source-unobserved');
 const complete=e.tagSnapshot?.complete===true&&e.tagSnapshot.cardId===e.cardId&&['public','local-known'].includes(e.tagSnapshot.visibility)
  &&!Object.hasOwn(e.tagSnapshot,'hiddenAt'),hasAlternate=Object.hasOwn(t,'CARD_ALTERNATE_COST'),
  alternate=hasAlternate&&(currentTag(e,'CARD_ALTERNATE_COST'))?t.CARD_ALTERNATE_COST:!hasAlternate&&complete?0:null;
 if(![0,1].includes(alternate))return reject('refresh-current-alternate-resource-unobserved');
 // The button can keep its life-payment flag while an observed free credit
 // temporarily lowers its price to zero. Settle the credit in that case.
 const paysHealth=alternate===1&&!(t.COST===0&&integer(freeRefreshCount)&&freeRefreshCount>0);
 return {status:'bound',entityId:e.id??e.entityId,cardId:e.cardId,owner:playerId,cost:t.COST,alternate,
  alternateBasis:hasAlternate?'observed-tag':'complete-visible-button-zero-default',
  currency:paysHealth?'health':'gold',goldCost:paysHealth?0:t.COST,healthPrice:paysHealth?t.COST:0};
}
function buttonExpectation(ctx,action,cardFor){
 const context=_reqSpellRuntimeContext().stamp(ctx),quote=inspect({...ctx,cardFor,requireAppliedQuote:true});
 if(!context||quote.status!=='bound'||quote.entityId!==action.entityId||quote.cardId!==action.cardId
  ||freeCreditQuotePending(quote,ctx.freeRefreshCount))return null;
 return {context,entityId:quote.entityId,cardId:quote.cardId,cost:quote.cost,currency:quote.currency,
  freeCredits:quote.currency==='gold'&&quote.cost===0&&integer(ctx.freeRefreshCount)?ctx.freeRefreshCount:null};
}
function freeCreditQuotePending(quote,credits){
 return quote?.currency==='gold'&&quote.goldCost>0&&integer(credits)&&credits>0;
}
function validateButton(state,action,cardFor){
 const context=_reqSpellRuntimeContext().observedStamp(state),raw=state.entities.get(action.entityId),
  expected=action.refreshButtonExpected,
  current=buttonExpectation({...context,refreshEntity:raw&&(state.currentEntity?.(raw)??raw),
   freeRefreshCount:require('./health-cost').observedFreeRefreshCount(state,action.entityId)},action,cardFor);
 return !!current&&_modUtil.isDeepStrictEqual(expected,current)
  &&(current.currency!=='gold'||state.snapshot()?.me?.gold>=current.cost);
}
const SIX_ONLY='BG32_MagicItem_366';
const STEIN='BG30_MagicItem_423',STEIN_DBF=111999;
const steinObservations=new WeakMap();
const tavernTier=n=>Number.isSafeInteger(n)&&n>=1&&n<=7;
function steinExpectation(ctx,cardFor){
 const source=(ctx.trinkets||[]).find(e=>e.cardId===STEIN&&e.tags?.CONTROLLER===ctx.playerId);
 if(!source)return null;
 const card=cardFor?.(STEIN);
 if(card?.id!==STEIN||card.dbfId!==STEIN_DBF||card.type!=='Battleground_trinket'
  ||card.spellSchool!=='LESSER_TRINKET'||card.text!==require('../data/card-catalog.json').records[STEIN].printed.templateText
  ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return null;
 const tier=ctx.tier,cap=ctx.maxTavernTier??ctx.game?.maxTavernTier,
  known=tavernTier(tier)&&tavernTier(cap)&&tier<=cap,atCap=known?tier===cap:null,
  expectedTier=known&&!atCap?tier+1:null;
 return {sourceEntityId:source.id??source.entityId,sourceCardId:STEIN,
  tier:tavernTier(tier)?tier:null,maxTavernTier:tavernTier(cap)?cap:null,expectedTier,atCap,
  higherTierCount:known?Number(!atCap):null,bonusCount:expectedTier!=null?1:null,actualGainConfirmed:false};
}

function steinHistory(state){
 const history=steinObservations.get(state);
 return history?.gameId===state.gameId?history:null;
}
function steinShelf(state,bob,offers){
 const history=steinHistory(state);
 if(!history)return [];
 return offers.flatMap(offer=>{
  const row=state.entities.get(offer.entityId),seen=new Set();
  let origin=row;
  while(origin&&!history.byOffer.has(origin.id)&&!seen.has(origin.id)){
   seen.add(origin.id);origin=frozenShopOrigin(origin,state.entities,bob);
  }
  const delivered=origin&&history.byOffer.get(origin.id);
  if(!delivered||delivered.arrival.cardId!==row.cardId)return [];
  return [{entityId:row.id,cardId:row.cardId,sourceEntityId:delivered.sourceEntityId,originEntityId:origin.id,
   tier:delivered.arrival.tier,position:currentTag(row,'ZONE_POSITION')?row.tags.ZONE_POSITION??null:null,
   frozen:[0,1].includes(row.tags.FROZEN)&&currentTag(row,'FROZEN')?row.tags.FROZEN===1:null,
   carriedFromFreeze:origin.id!==row.id}];
 });
}

function observeStein(state,block,cards){
 if(!block.completed||block.cardId!==STEIN||block.type!=='TRIGGER'||block.channel!=='PowerTaskList')return null;
 const owner=state.humanPlayer()?.playerId,bob=state.botPlayer()?.playerId,source=state.entities.get(block.entityId),
  cardFor=id=>cards.getCard(id,false),hero=state.myHero(),tier=state.heroInfo(hero)?.tier,
  rule=steinExpectation({playerId:owner,trinkets:[source].filter(Boolean),tier,
   maxTavernTier:currentTag(hero,'BACON_MAX_PLAYER_TECH_LEVEL')?hero?.tags.BACON_MAX_PLAYER_TECH_LEVEL:null},cardFor);
 if(!rule||block.owner!==owner||!bob)return null;
 const arrivals=attributedOfferInsertions(state,block,{source,dbfId:STEIN_DBF,owner,bob,cardFor});
 if(arrivals.length!==1)return null;
 const arrival=arrivals[0],step=state.entities.get(state.parser.gameEntityId)?.tags.STEP,
  timing=arrival.refreshFrame?'refresh':state.turn%2===1&&['MAIN_READY','MAIN_START_TRIGGERS'].includes(step)?'turn-start':'source-trigger';
 const proof={type:'steinShopOffer',schema:'stein-shop-offer/v1',gameId:state.gameId,turn:state.turn,owner,
  sourceEntityId:source.id,sourceCardId:STEIN,frameId:block.frameId,arrival,timing,tavernTier:tier??null,
  maxTavernTier:rule.maxTavernTier,expectedTier:rule.expectedTier,atCap:rule.atCap,
  higherTierObserved:tavernTier(tier)&&tavernTier(arrival.tier)?arrival.tier>tier:null,
  sameTierAtCapObserved:rule.atCap===true&&tavernTier(arrival.tier)?arrival.tier===tier:null,
  endLine:block.completedAtSource.line,trainingLabel:false};
 const history=steinHistory(state)??{gameId:state.gameId,byOffer:new Map()};
 history.byOffer.set(arrival.entityId,proof);history.latest=proof;
 steinObservations.set(state,history);
 return proof;
}
// Pool access and the button's payment are separate facts. A restricted roll
// does not grant any particular card, nor change the observed button price.
function pool(ctx,cardFor){
 const looter=_reqSeason15TimewarpedLooter();
 const context=_reqSpellRuntimeContext().stamp(ctx),normal={status:'known',mode:'tavern',tier:ctx.tier,
  key:String(ctx.tier),context,source:null};
 const e=(ctx.trinkets||[]).find(e=>e.cardId===SIX_ONLY&&e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY');
 if(!e)return looter.constrain(ctx,normal,cardFor);
 const c=cardFor?.(e.cardId),remaining=scriptSlots.read(e,1).value,
  source={entityId:e.id??e.entityId,cardId:e.cardId,remaining};
 if(c?.dbfId!==120928||!integer(remaining)||remaining>2)
  return looter.constrain(ctx,{status:'unknown',mode:'unknown',key:null,context,source},cardFor);
 const quote=remaining>0?{status:'known',mode:'exact-tier',tier:6,key:'exact-tier:6',context,source}: {...normal,source};
 return looter.constrain(ctx,quote,cardFor);
}
function coversNextTier(quote,tier){return quote?.status==='known'&&quote.mode==='exact-tier'
 &&quote.source?.remaining>0&&Number.isInteger(tier)&&quote.tier>=tier+1;}

function observedShopKey(ctx,cardFor,previous){
 const next=pool(ctx,cardFor);if(next.status!=='known')return null;
 if(next.looter&&!_reqSeason15TimewarpedLooter().currentShopObserved(ctx,next.looter,isRefreshButton,cardFor))return null;
 if(!next.looter&&previous?.looter)return null;
 if(!next.source)return next.key;
 const same=previous?.source?.entityId===next.source.entityId
  &&_modUtil.isDeepStrictEqual(previous.context,next.context);
 if(same&&previous.source.remaining===next.source.remaining+1)
  return ctx.shop.length&&ctx.shop.every(e=>offerTier(e,cardFor)===6)
   ?'exact-tier:6'+(next.looter?':looter:'+next.looter.cutoff:''):null;
 // On attachment mid-turn the counter alone cannot tell which refresh made
 // the current offers. Do not train an ordinary-pool estimate on that shop.
 if(!same&&next.source.remaining<2)return null;
 return same&&previous.source.remaining!==next.source.remaining?null:next.looter?String(ctx.tier)+':looter:'+next.looter.cutoff:String(ctx.tier);
}
function bindPool(action,ctx,cardFor,quote=null){
 if(!action||action.kind!=='refresh')return action;
 const {refreshPoolExpected:old,...base}=action,q=quote??pool(ctx,cardFor);
 return q.status==='known'&&q.mode==='exact-tier'?{...base,refreshPoolExpected:{schema:'refresh-pool/v1',...q}}:base;
}
function heroRefreshBound(action,ctx,cardFor){
 if(action?.kind!=='heroPower'||!action.heroRefreshExpected)return false;
 const source=(ctx.heroPowers||[]).find(e=>(e.id??e.entityId)===action.entityId&&e.cardId===action.cardId),
  expected=source&&require('./hero-resource-plan').heroRefreshBinding(ctx,source,{getCard:cardFor});
 return !!expected&&action.target==null&&_modUtil.isDeepStrictEqual(expected,action.heroRefreshExpected);
}
function bindRefreshEffects(action,ctx,cardFor){
 if(action?.kind!=='refresh'&&!heroRefreshBound(action,ctx,cardFor))return action;
 const poolQuote=action.kind==='refresh'?pool(ctx,cardFor):null;
 const {cheeseWheelExpected:previous,steinExpected:previousStein,tribalOffersExpected:oldTribes,
  timewarpedEliseExpected:oldElise,timewarpedLooterExpected:oldLooter,refreshButtonExpected:oldButton,...base}=bindPool(action,ctx,cardFor,poolQuote);
 const wheels=_reqCheeseWheel().expected(ctx,cardFor),stein=steinExpectation(ctx,cardFor);
 const button=action.kind==='refresh'?buttonExpectation(ctx,action,cardFor):null;
 const tribalOffers=require('./season15/tribal-shop-offers').expected(ctx,cardFor);
 const elise=action.kind==='refresh'?_reqSeason15TimewarpedElise().expected(ctx,cardFor):[];
 const looter=poolQuote?.looter;
 return {...base,...(button?{refreshButtonExpected:button}:{}),...(wheels?{cheeseWheelExpected:wheels}:{}),...(stein?{steinExpected:stein}:{}),
  ...(tribalOffers.length?{tribalOffersExpected:tribalOffers}:{}),...(elise.length?{timewarpedEliseExpected:elise}:{}),
  ...(looter?{timewarpedLooterExpected:looter}:{})};
}
function freeCreditCandidate(ctx,action,cardFor,durationMs){
 const currentQuote=node=>{
  if(!integer(node.freeRefreshCount)||node.freeRefreshCount===0)return null;
  const q=inspect({...node,cardFor,requireAppliedQuote:true});
  return q.status==='bound'&&q.entityId===action.entityId&&q.currency==='gold'&&q.goldCost===0?q:null;
 };
 if(!currentQuote(ctx))return null;
 // The shared transition spends the observed credit. The replacement
 // offers are unknown until the refreshed shop and options arrive.
 return {action:{...action,reason:'使用当前免费刷新次数，等待新商店到账后重新比较'},
  cost:0,durationMs,utility:0,terminal:true,modelBoundary:'free-refresh-new-shop-unobserved',
  validate:node=>!!currentQuote(node),apply:draft=>{draft.shop=[];return true;}};
}
function decorate(candidate,ctx,cardFor){
 const policy=ctx.shopRaceBuffs?.stockPolicy;
 if(candidate.action.kind==='buy'&&candidate.action.buyerId!=null&&policy?.status==='observed-installation'){
  const actionForState=(node,options)=>{
   const action=candidate.actionForState?candidate.actionForState(node,options):candidate.action;
   return action?{...action,newRecruitStockExpected:policy}:null;
  };
  return {...candidate,action:actionForState(ctx)??candidate.action,actionForState,
   terminal:true,terminalForState:()=>true,modelBoundary:candidate.modelBoundary??'new-recruit-purchase-refill-unobserved'};
 }
 const ordinary=candidate.action.kind==='refresh';
 if(!ordinary&&!heroRefreshBound(candidate.action,ctx,cardFor))return candidate;
 const cheese=_reqCheeseWheel();
 const actionForState=node=>bindRefreshEffects(candidate.actionForState?candidate.actionForState(node):candidate.action,node,cardFor);
 return {...candidate,action:actionForState(ctx)||candidate.action,actionForState,apply:(draft,node)=>{
  const result=candidate.apply?.(draft,node);if(result===false||result?.status)return result;
  cheese.project(draft,cheese.expected(node,cardFor));
  if(!ordinary)return result;
  const q=pool(node,cardFor);
  if(q.status==='known'&&q.mode==='exact-tier')draft.trinkets=(draft.trinkets||[]).map(e=>(e.id??e.entityId)===q.source.entityId
   ?{...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:q.source.remaining-1}}:e);
  return result;
 }};
}
function capturePool(state,cardFor){
 const owner=state.humanPlayer()?.playerId,bob=state.botPlayer()?.playerId,entities=[...state.entities.values()],
  context={gameId:state.gameId,turn:state.turn,phase:state.phase,playerId:owner,
   trinkets:entities.filter(e=>e.tags?.CARDTYPE==='BATTLEGROUND_TRINKET'),tier:state.myHero()?.tags?.TECH_LEVEL};
 return {quote:pool(context,cardFor),shop:entities.filter(e=>e.tags?.CONTROLLER===bob&&e.tags.ZONE==='PLAY'
  &&['MINION','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)).map(e=>({entityId:e.id,cardId:e.cardId,tier:offerTier(e,cardFor)}))};
}
function poolReceipt(action,before,after){
 const expected=action.refreshPoolExpected,b=before?.refreshPoolProof,a=after?.refreshPoolProof,equal=_modUtil.isDeepStrictEqual;
 const matched=expected&&b&&a&&equal(expected.context,b.quote.context)&&equal(expected.context,a.quote.context)
  &&equal(expected.source,b.quote.source)&&a.quote.source?.entityId===expected.source.entityId
  &&a.quote.source.remaining===expected.source.remaining-1&&a.shop.length>0&&a.shop.every(e=>e.tier===expected.tier)
  &&a.shop.some(e=>!b.shop.some(old=>old.entityId===e.entityId));
 return {status:matched?'confirmed':'unobserved',expected:expected?.source??null,
  observed:after?.refreshPoolProof??null,scope:'observed counter consumption and actual offered tiers; no predicted card identities'};
}
function sameFrame(a,b){
 return !!a&&!!b&&a.entityId===b.entityId&&a.cardId===b.cardId&&a.owner===b.owner
  &&a.type===b.type&&a.startLine===b.startLine&&a.frameId===b.frameId;
}
function capturePurchaseRefill(state,action,rows){
 const {parser}=state,ledger=parser.lifeResourceLedger(),context=_reqSpellRuntimeContext().observedStamp(state);
 const {markerId,sourceDbfId}=require('./shop-race-buff-ledger').newRecruitStock;
 const player=state.humanPlayer(),bob=state.botPlayer()?.playerId,buyer=state.entities.get(action.buyerId);
 const markers=new Set(action.newRecruitStockExpected.sources.filter(({markerEntityId,sourceEntityId})=>{
  const mark=state.entities.get(markerEntityId),tags=mark?.tags;
  return mark?.cardId===markerId&&tags.ZONE==='PLAY'&&tags.CONTROLLER===player?.playerId
   &&tags.ATTACHED===player.entityId&&tags.CREATOR===sourceEntityId&&tags.CREATOR_DBID===sourceDbfId;
 }).map(source=>source.markerEntityId));
 const offers=rows.filter(e=>e.tags.CONTROLLER===bob&&e.tags.ZONE==='PLAY'
  &&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)).map(e=>{
  const arrival=e.zoneTransitions?.findLast(z=>z.to==='PLAY'&&z.cardId===e.cardId&&z.channel==='PowerTaskList');
  const causes=arrival?.causes??[];
  const purchase=causes.find(f=>f.type==='PLAY'&&f.entityId===action.buyerId&&f.cardId===buyer?.cardId
   &&f.targetId===action.entityId&&f.owner===player?.playerId);
  const refill=purchase&&causes.find(f=>f.type==='TRIGGER'&&f.cardId===markerId&&markers.has(f.entityId)
   &&f.owner===player?.playerId&&f.line>purchase.line);
  return {entityId:e.id,cardId:e.cardId,position:e.tags.ZONE_POSITION,
   ...(refill?{arrivalLine:arrival.line,purchaseLine:purchase.line,markerEntityId:refill.entityId}:{} )};
 });
 return {context,streamId:ledger.streamId,epoch:ledger.epoch,line:parser.lineNumber,offers};
}
function fullStock(offers,count){
 const positions=new Set(offers.map(offer=>offer.position));
 return offers.length===count&&positions.size===count&&[...positions].every(p=>integer(p)&&p>=1&&p<=count);
}
function purchaseRefillReceipt(action,before,after){
 const p=before.purchaseRefillProof,q=after.purchaseRefillProof;
 if(!p?.context||!q||!_modUtil.isDeepStrictEqual(p.context,q.context)||p.streamId!==q.streamId||p.epoch!==q.epoch)return null;
 const prior=new Set(p.offers.map(row=>row.entityId));
 const arrivals=q.offers.filter(row=>!prior.has(row.entityId)&&row.purchaseLine>p.line&&row.arrivalLine<=q.line);
 if(!arrivals.length)return null;
 const {count}=action.newRecruitStockExpected;
 return {status:'observed-refill',originEntityId:action.entityId,expectedCount:count,actualCount:q.offers.length,
  countConfirmed:fullStock(q.offers,count),arrivals};
}

function previousWarband(state){
 const combat=state.lastCombat;
 if((state.parser?.clientBuild!==260747&&state.parser?.clientBuild!==258741)||combat?.gameId!==state.gameId||combat?.turn!==state.turn-1||
   !Array.isArray(combat.opponent?.board))return null;
 const records=require('../data/season-card-data').seasonCardData(260747).catalog.records;
 const originals=[];
 for(const unit of combat.opponent.board){
  const card=records[unit.cardId];
  if(card?.printed.type!=='MINION')return null;
  originals.push(card.identity.normalId||unit.cardId);
 }
 return originals;
}
function captureRefresh(state,action,cardFor){
 const owner=state.humanPlayer?.()?.playerId,bob=state.botPlayer?.()?.playerId;
 const raw=state.entities.get(action.entityId),button=raw&&(state.currentEntity?.(raw)??raw);
 const counter=require('./health-cost').observeFreeRefreshCounter(state,action.kind==='refresh'?action.entityId:null);
 const quote=inspect({refreshEntity:button,playerId:owner,cardFor,freeRefreshCount:counter?.count}),parser=state.parser,options=parser?.options;
 const all=[...state.entities.values()],offers=all.filter(e=>e.tags.CONTROLLER===bob&&e.tags.ZONE==='PLAY'
  &&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)).map(e=>{
   const visible=state.currentEntity?.(e)??e;
   const entry=e.zoneTransitions?.findLast(t=>t.to==='PLAY'&&t.cardId===e.cardId&&t.channel==='PowerTaskList');
   const frame=entry?.causes?.findLast(f=>f.entityId===action.entityId&&f.cardId===action.cardId&&f.owner===owner
    &&f.channel==='PowerTaskList'&&['POWER','PLAY'].includes(f.type)&&f.line<=entry.line);
   return {entityId:e.id,cardId:e.cardId,type:e.tags.CARDTYPE,attack:visible.tags.ATK,health:visible.tags.HEALTH,
    ...(integer(visible.tags.ZONE_POSITION)&&currentTag(visible,'ZONE_POSITION')?{position:visible.tags.ZONE_POSITION}:{}),
    ...(frame?{refreshFrame:{entityId:frame.entityId,cardId:frame.cardId,owner:frame.owner,type:frame.type,startLine:frame.line,frameId:frame.frameId}}:{})};
  });
 const offerIds=new Set(offers.map(e=>e.entityId));
 const beastLayers=(parser?.clientBuild===260747||parser?.clientBuild===258741)?all.filter(e=>e.cardId==='BGS_018pe'&&e.tags.CONTROLLER===owner
  &&e.tags.ZONE==='PLAY'&&e.tags.ATTACHED===state.humanPlayer()?.entityId)
  .map(e=>({entityId:e.id,attack:scriptSlots.read(e,1).value,health:scriptSlots.read(e,2).value})):[];
 const staffMarks=all.filter(e=>(Object.hasOwn(cumulativeShopParents,e.cardId)||['BG28_886e3','BG_ShopBuff_MultiRace_Ench','BGS_018e'].includes(e.cardId))
  &&e.tags.CARDTYPE==='ENCHANTMENT'
  &&e.tags.ZONE==='PLAY'&&offerIds.has(e.tags.ATTACHED)&&e.tagSnapshot?.channel==='PowerTaskList'&&e.tagSnapshot.complete===true)
  .map(e=>{
   const mark={entityId:e.id,cardId:e.cardId,attached:e.tags.ATTACHED,creator:e.tags.CREATOR,
    creatorDbf:e.tags.CREATOR_DBID,line:e.tagSnapshot.line};
   if(e.tags.CONTROLLER!==owner
    ||!['CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID','ZONE'].every(k=>current.currentTag(e,k)))return mark;
   if(e.cardId==='BGS_018e'){
    const target=state.entities.get(mark.attached),races=cardFor(target.cardId)?.races;
    return races?.some(r=>r==='BEAST'||r==='ALL')
     ?{...mark,owner,attack:scriptSlots.read(e,1).value,health:scriptSlots.read(e,2).value}:mark;
   }
   const parent=state.entities.get(mark.creator);
   if(e.cardId==='BG_ShopBuff_MultiRace_Ench'){
    return parent?.cardId==='BG_ShopBuff_MultiRace'&&parent.tags.CONTROLLER===owner&&parent.tags.ZONE==='PLAY'
     &&parent.tags.ATTACHED===state.humanPlayer()?.entityId&&parent.tags.CREATOR_DBID===130312
     ?{...mark,owner}:mark;
   }
   if(!Object.hasOwn(cumulativeShopParents,e.cardId))return mark;
   const keys=['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
   const inherits=e.cardId==='BG_ShopBuff_Ench'&&keys.every(k=>!Object.hasOwn(e.tags,k));
   const updates=keys.map(k=>parent?.tagSources?.[k]);
   const parentLastUpdate=inherits&&parent?.cardId==='BG_ShopBuff'&&parent.tags.CONTROLLER===owner
    &&parent.tags.ZONE==='PLAY'&&updates.every(u=>u?.channel==='PowerTaskList'&&Number.isSafeInteger(u.line))
    ?Math.max(...updates.map(u=>u.line)):null;
   return {...mark,owner,attack:scriptSlots.read(e,1).value,health:scriptSlots.read(e,2).value,
    ...(parentLastUpdate!=null?{parentLastUpdate,parentAttack:scriptSlots.read(parent,1).value,parentHealth:scriptSlots.read(parent,2).value}:{})};
  });
 const battlecruiser=require('./season15/battlecruiser-offers').captureRefresh(state,action,owner,bob,current);
 const stein=steinHistory(state)?.latest,recorded=stein?.turn===state.turn?stein:null,
  shelf=steinShelf(state,bob,offers),roll=recorded?.arrival.refreshFrame;
 const exits=roll?.entityId===action.entityId&&roll.cardId===action.cardId?all.flatMap(e=>{
  const move=e.zoneTransitions?.findLast(z=>z.from==='PLAY'&&z.to==='REMOVEDFROMGAME'&&z.channel==='PowerTaskList'
   &&z.causes?.some(f=>f.frameId===roll.frameId&&f.entityId===roll.entityId&&f.cardId===roll.cardId&&f.owner===owner));
  return move?[{entityId:e.id,cardId:move.cardId,line:move.line}]:[];
 }):[];
 return {context:_reqSpellRuntimeContext().observedStamp(state),entityId:action.entityId,line:state.parser?.lineNumber,
  ...(action.cardId==='TB_BaconShop_HP_077'?{previousWarband:previousWarband(state)}:{}),
  quote,freeRefreshCount:counter?.count??null,freeRefreshCounter:counter,offers,staffMarks,...(beastLayers.length?{beastLayers}:{}),
  ...(battlecruiser?{battlecruiser}:{}),
  ...(action.kind==='refresh'?{goldPaymentEvidence:require('./spend-trinket-model').captureGoldPayment(state,action)}:{}),
  ...(recorded?{stein:recorded}:{}),
  ...(shelf.length?{steinShelf:shelf}:{}),
  ...(action.tribalOffersExpected?{tribalOffers:require('./season15/tribal-shop-offers').shelf(state,offers,bob)}:{}),
  ...(action.timewarpedEliseExpected?{elise:_reqSeason15TimewarpedElise().capture(state,action.timewarpedEliseExpected)}:{}),
  ...(action.timewarpedLooterExpected?{looter:_reqSeason15TimewarpedLooter().capture(state,owner,bob,cardFor,offers)}:{}),
  ...(exits.length?{steinRefreshExits:exits}:{}),
  revision:options?.seq,optionsReady:options?.complete===true&&!options.sent&&parser.optionsCaughtUp(0)};
}
function offerReplacement(beforeOffers,afterOffers,beforeIds,afterIds,emptyBefore=beforeOffers.length===0){
 const old=new Set(beforeIds),current=new Set(afterIds);
 const added=afterOffers.filter(e=>!old.has(e.entityId)),removed=beforeOffers.filter(e=>!current.has(e.entityId));
 return {added,removed,shopReplaced:added.length>0&&(emptyBefore||removed.length>0)};
}

function appliedRefreshWithoutOuterClose(before,after,root){
 const p=before?.refreshObservation,q=after?.refreshObservation;
 if(!root?.refreshOptionLine||!q?.optionsReady||!(q.revision>p?.revision)
  ||root.line<=p.line||root.refreshOptionLine>q.line)return null;
 const {added,shopReplaced}=offerReplacement(p.offers,q.offers,p.offers.map(e=>e.entityId),q.offers.map(e=>e.entityId));
 return shopReplaced&&added.some(({refreshFrame:f})=>f?.entityId===root.entityId&&f.cardId===root.cardId&&f.owner===root.owner
  &&f.type==='POWER'&&f.startLine>root.line&&f.startLine<root.refreshOptionLine)?root:null;
}

// Older journals stored every entity in Bob's PLAY zone in shop, including
// attachments. Only the offer inventory or typed shop fields identify offers.
function historicalOffers(snapshot){
 if(!snapshot)return null;
 const inventory=snapshot.refreshPoolProof?.shop;
 const typed=snapshot.shopCardTypes,stats=snapshot.shopStats,tiers=snapshot.shopMinionTiers;
 if(!Array.isArray(inventory)&&!typed&&!stats&&!tiers)return null;
 const offers=new Map((inventory||[]).map(row=>[row.entityId,row]));
 for(const raw of [...Object.keys(stats||{}),...Object.keys(tiers||{}),...Object.keys(typed||{})]){
  const entityId=Number(raw),type=typed?.[raw]??'MINION';
  if(!Number.isSafeInteger(entityId)||entityId<=0||!['MINION','SPELL','BATTLEGROUND_SPELL'].includes(type))continue;
  offers.set(entityId,{...offers.get(entityId),entityId,type,...(stats?.[raw]?{attack:stats[raw][0],health:stats[raw][1]}:{})});
 }
 // An untyped Bob entity is not positive evidence of an offer, but its
 // presence does establish that this ID did not arrive/leave on this roll.
 return {rows:[...offers.values()],ids:[...new Set([...(snapshot.shop||[]),...offers.keys()])],
  emptyKnown:(Array.isArray(snapshot.shop)&&!snapshot.shop.length)||(Array.isArray(inventory)&&!inventory.length)};
}
function historicalRefreshReceipt(before,after){
 const prior=historicalOffers(before),next=historicalOffers(after);
 if(!prior||!next)return {status:'unobserved',reason:'historical-refresh-offer-identities-unobserved'};
 const result=offerReplacement(prior.rows,next.rows,prior.ids,next.ids,!prior.rows.length&&prior.emptyKnown);
 return {...result,status:result.shopReplaced?'confirmed':'unobserved',freshOptions:null,
  scope:'historical identifiable offers only; payment, options and persistent application not inferred'};
}
function refreshReceipt(action,before,after){
 const p=before?.refreshObservation,q=after?.refreshObservation;
 if(!p&&!q)return historicalRefreshReceipt(before,after);
 if(!p||!q||!p.context||!_modUtil.isDeepStrictEqual(p.context,q.context)
  ||p.entityId!==action.entityId||q.entityId!==action.entityId)
  return {status:'unobserved',reason:'current-refresh-context-unobserved'};
 if(action.kind==='refresh'&&freeCreditQuotePending(p.quote,p.freeRefreshCount))
  return {status:'unobserved',reason:'refresh-free-credit-quote-pending'};
 const expected=action.refreshButtonExpected;
 if(expected&&(!_modUtil.isDeepStrictEqual(expected.context,p.context)||p.quote.status!=='bound'
  ||['entityId','cardId','cost','currency'].some(k=>p.quote[k]!==expected[k])
  ||expected.freeCredits!=null&&p.freeRefreshCount!==expected.freeCredits))
  return {status:'unobserved',reason:'current-refresh-quote-changed'};
 const {added,removed,shopReplaced}=offerReplacement(p.offers,q.offers,p.offers.map(e=>e.entityId),q.offers.map(e=>e.entityId));
 const freshOptions=q.optionsReady&&q.revision>p.revision;
 const goldSpent=integer(before.gold)&&integer(after.gold)?before.gold-after.gold:null;
 const priorCounter=p.freeRefreshCounter,nextCounter=q.freeRefreshCounter,
  creditsUsed=priorCounter&&nextCounter&&['player-enchantment','button-tag','player-tag'].includes(priorCounter.basis)
   &&priorCounter.basis===nextCounter.basis&&priorCounter.entityId===nextCounter.entityId&&priorCounter.owner===nextCounter.owner
   &&priorCounter.count===p.freeRefreshCount&&nextCounter.count===q.freeRefreshCount
   ?priorCounter.count-nextCounter.count:null;
 const price=action.kind==='refresh'&&p.quote.status==='bound'?p.quote:null;
 const freeCredit=price?.currency==='gold'&&price.goldCost===0&&p.freeRefreshCount>0;
 const goldPayment=price?.currency==='gold'&&price.goldCost>0
  ?require('./spend-trinket-model').observedGoldPayment(p.goldPaymentEvidence,q.goldPaymentEvidence,{cost:price.goldCost,context:p.context}):null;
 const lifePayment=price?.currency==='health'&&action.healthRefreshReceipt?.status==='confirmed'
  ?action.healthRefreshReceipt.payment:null;
 const paymentObserved=!!price&&(price.currency==='health'?action.healthRefreshReceipt?.status==='confirmed':
  !!goldPayment||goldSpent===price.goldCost&&(!freeCredit||creditsUsed===1));
 const installedEntries=(before.persistentShopResourceProof?.resource?.entries??[]).filter(e=>e.status==='observed-effect');
 const installs=installedEntries.filter(e=>e.effectKind==='permanent-all-shop-stats');
 const addedIds=new Set(added.filter(e=>e.type==='MINION').map(e=>e.entityId));
 const staffApplications=q.staffMarks.flatMap(mark=>{
  if(mark.cardId!=='BG28_886e3'||!addedIds.has(mark.attached)||mark.line<=p.line||mark.line>q.line)return [];
  const install=installs.find(e=>(!e.installationCardId||e.cardId==='BG28_886')&&(e.enchantmentEntityId===mark.creator
   ||e.sourceEntityId===mark.creator&&mark.creatorDbf===105276));
  return install?[{sourceEntityId:install.sourceEntityId,playerMarkId:install.enchantmentEntityId,
   targetEntityId:mark.attached,markEntityId:mark.entityId,basis:'observed source-linked mark on a newly offered minion'}]:[];
 });
 const beastApplications=[];
 if(shopReplaced&&p.beastLayers&&_modUtil.isDeepStrictEqual(p.beastLayers,q.beastLayers)){
  for(const mark of q.staffMarks){
   if(mark.cardId!=='BGS_018e'||mark.owner!==p.context.playerId||mark.creatorDbf!==106478
    ||mark.line<=p.line||mark.line>q.line)continue;
   const layer=p.beastLayers.find(e=>e.entityId===mark.creator);
   const offer=added.find(e=>e.entityId===mark.attached&&e.refreshFrame&&mark.line>e.refreshFrame.startLine);
   if(!offer||!layer||!integer(layer.attack)||!integer(layer.health)
    ||layer.attack!==mark.attack||layer.health!==mark.health)continue;
   // The offer panel already includes this aura. Never add it a second time on purchase.
   beastApplications.push({playerMarkId:layer.entityId,targetEntityId:offer.entityId,markEntityId:mark.entityId,
    attack:layer.attack,health:layer.health,observedAttack:offer.attack,observedHealth:offer.health});
  }
 }
 const allShopApplications=[],elementalShopApplications=[];
 for(const mark of q.staffMarks){
  const parentCardId=cumulativeShopParents[mark.cardId];
  if(!parentCardId||mark.owner!==p.context.playerId||!addedIds.has(mark.attached)
   ||mark.line<=p.line||mark.line>q.line)continue;
  const install=installedEntries.find(e=>e.installationCardId===parentCardId&&e.enchantmentEntityId===mark.creator
   &&e.installationDbfId===mark.creatorDbf);
  if(!install)continue;
  const elemental=parentCardId==='BG_ShopBuff_Elemental',
   target=elemental?added.find(e=>e.entityId===mark.attached&&e.refreshFrame&&mark.line>e.refreshFrame.startLine):null;
  if(elemental&&!target)continue;
  const ownAmounts=mark.attack===install.attack&&mark.health===install.health;
  const inherited=Number.isSafeInteger(mark.parentLastUpdate)&&mark.parentLastUpdate<=p.line
   &&mark.parentAttack===install.attack&&mark.parentHealth===install.health;
  if(!ownAmounts&&!inherited)continue;
  const application={playerMarkId:install.enchantmentEntityId,targetEntityId:mark.attached,markEntityId:mark.entityId,
   attack:install.attack,health:install.health,
   basis:inherited?'observed shop attachment inherits the unchanged player layer':'observed player enchantment and matching new shop attachment'};
  if(elemental)elementalShopApplications.push({...application,cardId:target.cardId});
  else allShopApplications.push(application);
 }
 const eonarInstalls=new Map((before.persistentShopResourceProof?.resource?.entries??[])
  .filter(entry=>entry.cardId==='BG35_912'&&entry.status==='observed-effect').map(entry=>[entry.installationId,entry]));
 const eonarApplications=q.staffMarks.flatMap(mark=>{
  const install=eonarInstalls.get(mark.creator);
  const target=added.find(offer=>offer.entityId===mark.attached&&offer.type==='MINION'&&offer.refreshFrame
    &&mark.line>offer.refreshFrame.startLine);
  if(mark.cardId!=='BG_ShopBuff_MultiRace_Ench'||mark.creatorDbf!==130595||mark.owner!==p.context.playerId
   ||mark.line<=p.line||mark.line>q.line||!install||!target)return [];
  return [{sourceEntityId:install.sourceEntityId,playerMarkId:install.installationId,targetEntityId:mark.attached,
   markEntityId:mark.entityId,cardId:target.cardId,race:install.race,
   observedAttack:target.attack,observedHealth:target.health,basis:'observed typed-shop attachment on the newly offered body'}];
 });
 const stein=q.stein,steinOffer=stein&&stein.endLine>p.line&&stein.endLine<=q.line
  &&added.find(e=>e.entityId===stein.arrival.entityId&&sameFrame(e.refreshFrame,stein.arrival.refreshFrame)),
  priorSlot=steinOffer&&p.steinShelf?.find(e=>e.sourceEntityId===stein.sourceEntityId
   &&removed.some(row=>row.entityId===e.entityId)
   &&q.steinRefreshExits?.some(z=>z.entityId===e.entityId&&z.cardId===e.cardId&&z.line>p.line&&z.line<=stein.arrival.line));
 const battlecruiserUpgrades=require('./season15/battlecruiser-offers').refreshArrivals(p,q,added);
 const tribalOffers=(q.tribalOffers??[]).filter(row=>row.endLine>p.line&&added.some(offer=>
  offer.entityId===row.entityId&&sameFrame(offer.refreshFrame,row.refreshFrame)));
 const elise=action.timewarpedEliseExpected?_reqSeason15TimewarpedElise().settled(action,p,q):[];
 const looter=shopReplaced&&freshOptions&&action.timewarpedLooterExpected
  ?_reqSeason15TimewarpedLooter().settle(action.timewarpedLooterExpected,p,q,added,sameFrame):null;
 const stockPolicy=before.persistentShopResourceProof?.resource?.stockPolicy;
 const sameStockPolicy=stockPolicy?.status==='observed-installation'
  &&_modUtil.isDeepStrictEqual(stockPolicy,after.persistentShopResourceProof?.resource?.stockPolicy);
 // Applied stock and synchronized legal options are separate observations.
 return {status:shopReplaced?'confirmed':'unobserved',shopReplaced,freshOptions,added,removed,
  observedGoldSpent:goldSpent,observedFreeCreditsUsed:creditsUsed,quotedGoldCost:price?.goldCost??null,
  ...(goldPayment?{observedGoldPayment:goldPayment}:{}),
  ...(lifePayment?{observedLifePayment:lifePayment}:{}),
  ...(freeCredit?{freeCreditExpected:true}:{}),
  paymentObserved,staffApplications,allShopApplications,
  ...(beastApplications.length?{beastApplications}:{}),
  ...(elementalShopApplications.length?{elementalShopApplications}:{}),
  ...(eonarApplications.length?{eonarApplications}:{}),
  ...(sameStockPolicy?{stockPolicy:{...stockPolicy,observedCount:q.offers.length,
   countConfirmed:shopReplaced&&added.some(offer=>offer.refreshFrame)&&fullStock(q.offers,stockPolicy.count)}}:{}),
  ...(battlecruiserUpgrades.length?{battlecruiserUpgrades}:{}),
  ...(tribalOffers.length?{tribalOffers}:{}),
  ...(elise.length?{timewarpedElise:elise}:{}),
  ...(looter?{timewarpedLooter:looter}:{}),
  ...(steinOffer?{stein:{...stein,...(priorSlot?{replacedOffer:priorSlot}:{})}}:{}),
  cheeseWheel:shopReplaced?_reqCheeseWheel().receipt(before,after,added):[],scope:'newly observed offers after refresh; amounts beyond source-linked marks remain unattributed'};
}
let bountyShopSale;
function currentBountyShopSale(){
 return bountyShopSale??=require('./season15/bounty-shop-sale').createBountyShopSale({
  runtime:_reqSpellRuntimeContext(),current,activity:require('../data/current-activity'),slots:scriptSlots,
  season:require('../data/season-card-data').seasonCardData,captureRefresh,refreshReceipt,pricing:require('./health-purchase'),
 });
}

module.exports={sameFrame,captureRefresh,refreshReceipt,capturePurchaseRefill,purchaseRefillReceipt,appliedRefreshWithoutOuterClose,inspect,isRefreshButton,observedButton,validateButton,freeCreditQuotePending,pool,coversNextTier,observedShopKey,bindPool,bindRefreshEffects,freeCreditCandidate,decorate,capturePool,poolReceipt,grantFree,steinExpectation,observeStein,frozenShopOrigin,attributedOfferInsertions,currentBountyShopSale,
 FREE_REFRESH_BATTLECRIES,isFreeRefreshBattlecry,inspectBattlecryGrant,applyBattlecryGrant,validateBattlecryGrant,verifyBattlecryGrant};
