'use strict';
const _reqLifePayment = () => require('./life-payment');
const ashenShop = require('./season15/ashen-purchase-receipt');
const integer=n=>Number.isSafeInteger(n)&&n>=0,positive=n=>integer(n)&&n>0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
const intrinsic=new Set(['BG25_520','BG25_520_G','BG28_571']);
function currency(entity){
 const flag=entity?.tags?.BACON_COSTS_HEALTH_TO_BUY;
 if(flag===1)return 'health';if(flag===0)return 'gold';
 if(flag!=null||intrinsic.has(entity?.cardId))return 'unknown';return 'gold';
}
function isCompleteZeroCostBuyer(buyer){
 return !!buyer&&!Object.hasOwn(buyer.tags,'COST')&&buyer.tags.CARDTYPE==='MOVE_MINION_HOVER_TARGET'
  &&buyer.tags.ZONE==='PLAY'&&buyer.tagSnapshot?.complete===true&&!Object.hasOwn(buyer.tagSnapshot,'hiddenAt');
}
function observe(state,snapshot){
 const me=state?.humanPlayer?.(),bot=state?.botPlayer?.(),player=state?.entities?.get(me?.entityId),hero=state?.entities?.get(player?.tags?.HERO_ENTITY),t=hero?.tags;
 const boundary=reason=>({schema:'purchase-resources/v1',known:false,reason});
 if(!positive(me?.playerId)||!positive(me?.entityId)||player?.id!==me.entityId||player.tags?.CARDTYPE!=='PLAYER'||player.tags.CONTROLLER!==me.playerId
  ||!positive(bot?.playerId)||bot.playerId===me.playerId||typeof state.gameId!=='string'||!state.gameId||!positive(state.turn)||state.phase!=='recruit')return boundary('health-purchase-player-unobserved');
 const resources=_reqLifePayment().heroResources(state.currentEntity?.(hero)??hero,me.playerId);
 if(!hero?.cardId||!positive(hero.id)||!resources)return boundary('health-purchase-life-unobserved');
 const rawHealth=resources.rawHealth,armor=resources.armor,round=Math.ceil(state.turn/2);
 if(snapshot&&(snapshot.turn!==state.turn||snapshot.round!==round||snapshot.me?.hero?.cardId!==hero.cardId
  ||snapshot.me.hero.health!==rawHealth||snapshot.me.hero.armor!==armor))return boundary('health-purchase-life-snapshot-inconsistent');
 const buyers=[],shop=[];
 for(const e of state.entities.values()){
  const t=e.tags||{},buyer=t.CONTROLLER===me.playerId&&t.ZONE==='PLAY'&&['TB_BaconShop_DragBuy','TB_BaconShop_DragBuy_Spell'].includes(e.cardId),
   offered=t.CONTROLLER===bot.playerId&&t.ZONE==='PLAY'&&['MINION','BATTLEGROUND_SPELL','SPELL'].includes(t.CARDTYPE);
  if(!buyer&&!offered)continue;
  const visible=state.currentEntity?.(e)??e,tags=visible.tags;
  if(buyer){
   const options=state.parser?.options?.list?.filter(o=>o.entityId===e.id),option=options?.length===1&&options[0].cardId===e.cardId?options[0]:null;
   buyers.push({id:e.id,cardId:e.cardId,type:tags.CARDTYPE??null,cardText:tags.CARDTEXT??null,cost:tags.COST??null,targetId:tags[2442]??null,
    ...(isCompleteZeroCostBuyer(visible)?{completeZeroCost:true}:{}),
    targets:option?(option.targets||[]).filter(t=>t.error==='NONE').map(t=>t.entityId):null,
    optionError:option?.error??null});
  }
  if(offered)
   shop.push({id:e.id,cardId:e.cardId,type:tags.CARDTYPE,owner:tags.CONTROLLER,zone:tags.ZONE,cost:tags.COST??null,healthFlag:tags.BACON_COSTS_HEALTH_TO_BUY??null});
 }
 return {schema:'purchase-resources/v1',known:true,gameId:state.gameId,turn:state.turn,round,phase:state.phase,owner:me.playerId,shopOwner:bot.playerId,
  lifeObservation:state.parser?.lifeResourceWatermark?.()??null,
  heroId:hero.id,heroCardId:hero.cardId,rawHealth,armor,resourceProvenance:resources.provenance,buyers,shop,
  playerDamageProtection:Object.fromEntries(['IMMUNE','CANT_BE_DAMAGED','CANT_BE_FATAL'].map(k=>[k,player.tags[k]??null]))};
}
function boundCard(entity,cardFor){
 const catalog=require('../data/card-catalog.json');
 const f=catalog.records[entity?.cardId],c=cardFor?.(entity?.cardId);
 return !!f&&!!c&&c.id===entity.cardId&&c.dbfId===f.identity.dbfId&&c.type?.toUpperCase()===f.printed.type
  &&c.set?.toUpperCase()===f.printed.set&&plain(c.text)===plain(f.printed.templateText??f.printed.text)
  &&entity.tags?.CARDTYPE===f.printed.type
  &&(entity.tags.CARDTEXT==null||plain(entity.tags.CARDTEXT)===plain(c.text));
}
function currentPrice(entity,resources,action={},cardFor){
 if(!resources?.known||!Array.isArray(resources.buyers))return null;
 const minion=entity.tags.CARDTYPE==='MINION',id=entity.id??entity.entityId,expected=minion?'TB_BaconShop_DragBuy':'TB_BaconShop_DragBuy_Spell';
 let buyers=resources.buyers.filter(b=>b.cardId===expected&&b.type==='MOVE_MINION_HOVER_TARGET'
  &&b.optionError==='NONE'&&b.targets?.includes(id)&&(b.targetId==null||b.targetId===id)&&(!b.cardText||plain(b.cardText)===''));
 if(action.buyerId!=null)buyers=buyers.filter(b=>b.id===action.buyerId);
 if(buyers.length!==1)return null;
 const b=buyers[0],price=minion?b.cost??(b.completeZeroCost&&currency(entity)==='gold'?0:null):entity.tags.COST;
 if(cardFor){const c=cardFor(b.cardId);if(c?.id!==b.cardId||c.dbfId!==(minion?59894:104997)
  ||c.type?.toUpperCase()!=='MOVE_MINION_HOVER_TARGET'||c.set!=='Battlegrounds'||plain(c.text)!=='')return null;}
 return integer(price)?{price,buyerId:b.id,priceBasis:minion?'current-bound-minion-buyer':'current-shop-spell-cost'}:null;
}
function ashenPurchaseRewind(ctx,cardFor,resources,price){
 if(!positive(price)||!positive(ctx.rawHealth)||!resources.lifeObservation)return null;
 // The ready Eye converts this bound purchase into an ordinary damage event.
 const id='BG30_MagicItem_701',def=cardFor?.(id),fact=require('../data/card-catalog.json').records[id];
 if(def?.dbfId!==fact.identity.dbfId||def.text!==fact.printed.templateText)return null;
 const eye=(ctx.trinkets||[]).find(e=>e.cardId===id&&e.tags?.CARDTYPE==='BATTLEGROUND_TRINKET'
  &&e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'&&e.tags.HEALING_DOES_DAMAGE_HINT===1
  &&require('../data/current-script-slots').read(e,1).value===0);
 if(!eye)return null;
 const weaver=require('./weaver-play-growth'),sources=(ctx.board||[]).filter(e=>weaver.ashenRewindSource(e,cardFor,ctx.playerId));
 if(!sources.length)return null;
 const shopGrowth=weaver.ashenShopGrowth(sources);
 return {trinketId:eye.id,sources:sources.map(e=>({entityId:e.id,cardId:e.cardId})).sort((a,b)=>a.entityId-b.entityId),shopGrowth};
}
function check(entity,ctx={}, {cardFor,action={}}={}){
 const resource=currency(entity),boundary=reason=>({schema:'health-purchase/v1',status:'observation-boundary',currency:resource,allowed:false,price:null,goldCost:null,cost:null,reason});
 if(resource==='gold')return {status:'not-health-priced',currency:'gold',allowed:true,price:null,goldCost:null,cost:0};
 if(resource!=='health')return boundary('health-purchase-currency-unobserved');
 if(!boundCard(entity,cardFor))return boundary('health-purchase-definition-unbound');
 const r=ctx.purchaseResources,id=entity.id??entity.entityId;
 if(r?.known&&['gameId','turn','phase'].some(k=>ctx[k]!=null&&ctx[k]!==r[k]))return boundary('health-purchase-current-clock-inconsistent');
 if(action.entityId!=null&&action.entityId!==id||action.cardId!=null&&action.cardId!==entity.cardId)return boundary('health-purchase-action-identity-inconsistent');
 if(!r?.known||r.schema!=='purchase-resources/v1'||r.owner!==ctx.playerId||r.shopOwner!==ctx.botPlayerId
  ||r.rawHealth!==ctx.rawHealth||r.armor!==ctx.armor||r.round!==ctx.round)return boundary(r?.reason||'health-purchase-resource-unobserved');
 const row=r.shop?.find(e=>e.id===id);
 if(!positive(id)||!row||row.cardId!==entity.cardId||entity.tags?.CONTROLLER!==r.shopOwner||entity.tags.ZONE!=='PLAY'
  ||row.type!==entity.tags.CARDTYPE||row.healthFlag!==1||row.cost!==(entity.tags.COST??null))return boundary('health-purchase-current-shop-unbound');
 const observed=currentPrice(entity,r,action,cardFor);if(!observed)return boundary('health-purchase-current-price-unobserved');
 const assessment=require('./health-cost').assessHealthPayment(r,observed.price);if(!assessment)return boundary('health-purchase-life-payment-unobserved');
 const ashenRewind=ashenPurchaseRewind(ctx,cardFor,r,observed.price),allowed=!!ashenRewind||assessment.allowed;
 const ashenShopExpected=ashenRewind?.shopGrowth&&ctx.shop&&ashenShop.bind(ctx,id,ashenRewind.shopGrowth,
  require('./weaver-play-growth').currentAshenShopRecipients(ctx));
 return {schema:'health-purchase/v1',status:'source-bound',currency:'health',...assessment,...observed,goldCost:0,nativePriceReceiptVerified:false,
  ...(ashenRewind?{ashenRewind,allowed,cost:0,risk:{...assessment.risk,
   afterEffectiveHealth:assessment.payment.beforeEffectiveHealth,
   belowReserve:assessment.payment.beforeEffectiveHealth<assessment.risk.reserve}}:{}),
  gameId:r.gameId,turn:r.turn,phase:r.phase,owner:r.owner,shopOwner:r.shopOwner,heroId:r.heroId,heroCardId:r.heroCardId,
  entityId:id,cardId:entity.cardId,cardType:entity.tags.CARDTYPE,rawHealth:r.rawHealth,armor:r.armor,
  ...(ashenShopExpected?.length?{ashenShopExpected}:{}),
  ...(r.lifeObservation?{lifeObservation:structuredClone(r.lifeObservation)}:{}),
  ...(!allowed?{reason:'health-purchase-life-insufficient'}:{})};
}
// A selection quote is an option, not an executed or reserved purchase.
// Reuse current payment evidence while keeping gold and life prices separate.
function selectionQuote(entity,ctx,{cardFor,goldBudget}={}){
 const kind=currency(entity);
 if(kind==='health'){
  const q=check(entity,ctx,{cardFor});
  return q.status==='source-bound'?{known:true,allowed:q.allowed,currency:'health',goldCost:0,healthPrice:q.price}
   :{known:false,allowed:false,reason:q.reason};
 }
 if(kind!=='gold'||!integer(goldBudget))return {known:false,allowed:false,reason:'current-purchase-price-unobserved'};
 const resources=ctx.purchaseResources,
  sameScope=!['gameId','turn','phase'].some(k=>ctx[k]!=null&&resources?.[k]!=null&&ctx[k]!==resources[k]),
  bound=sameScope?currentPrice(entity,resources):null,
  fallback=entity?.tags?.CARDTYPE==='MINION'?ctx.buyCost:entity?.tags?.COST,
  price=bound?.price??fallback;
 if(!integer(price))return {known:false,allowed:false,reason:'current-purchase-price-unobserved'};
 return {known:true,allowed:goldBudget>=price,currency:'gold',goldCost:price,healthPrice:0};
}
function continuation(ctx,cardFor){
 const p=ctx.refreshPriceInventory,r=ctx.purchaseResources;
 if(!p?.known||p.owner!==r?.owner||p.rawHealth!==r.rawHealth||p.armor!==r.armor||p.turn!==r.turn)
  return {known:false,reason:'health-purchase-life-effects-inventory-unobserved'};
 if(Object.values(r.playerDamageProtection||{}).some(v=>v!=null&&v!==0))
  return {known:false,reason:'health-purchase-player-damage-protection-unmodeled'};
 const priceContext=require('./health-cost').standardRefreshPriceContext({...ctx,heroCardId:r.heroCardId,round:r.round},cardFor);
 if(!priceContext.known)return {known:false,reason:priceContext.reason};
 for(const e of p.rows){
  if(e.family==='hero'&&(e.tags?.IMMUNE||e.tags?.CANT_BE_DAMAGED||e.tags?.CANT_BE_FATAL))
   return {known:false,reason:'health-purchase-hero-damage-protection-unmodeled'};
  if(e.tags?.SILENCED||e.tags?.DORMANT)continue;
  const c=cardFor?.(e.cardId),text=plain(c?.text);
  if(e.tags?.CARDTEXT!=null&&plain(e.tags.CARDTEXT)!==text)
   return {known:false,reason:'health-purchase-life-source-text-changed',cardId:e.cardId};
  if(/回溯|免疫|免受|治疗|(?:回复|恢复).{0,12}(?:生命|护甲)|英雄.{0,20}(?:伤害|生命|护甲)|(?:伤害|生命|护甲).{0,20}英雄/.test(text))
   return {known:false,reason:'health-purchase-life-feedback-requires-observation',cardId:e.cardId};
 }
 return {known:true,scope:'declared-current-payment-and-acquisition-with-bound-no-life-feedback-context'};
}
function guard({brain,ctx,legal,state}){
 const checks=[];const actions=legal.filter(a=>{
  if(a.kind!=='buy')return true;const e=state.entities.get(a.entityId);if(currency(e)==='gold')return true;
  const q=check(e,ctx,{cardFor:id=>brain.card(id),action:a});checks.push(q);return q.allowed;
 });return {actions,checks};
}
function bindAction(action,{ctx,brain,state}){
 if(action?.kind!=='buy')return action;const entity=state.entities.get(action.entityId);
 if(currency(entity)==='gold')return action;
 const q=check(entity,ctx,{cardFor:id=>brain.card(id),action});return q.allowed?{...action,healthPurchaseExpected:q}:null;
}
function decorate(candidate,{ctx,brain,legal}){
 if(candidate.action.kind!=='buy')return candidate;
 const entity=ctx.shop.find(e=>e.id===candidate.action.entityId);if(currency(entity)==='gold')return candidate;
 if(!legal?.some(a=>a.kind==='buy'&&a.entityId===candidate.action.entityId))return null;
 const q=check(entity,ctx,{cardFor:id=>brain.card(id),action:candidate.action});if(!q.allowed)return null;
 const next=q.price===0?{known:true,scope:'explicit-zero-health-payment'}:q.ashenRewind
  ?{known:false,scope:'observed-life-rewind-and-new-prices-required'}:continuation(ctx,id=>brain.card(id));
 const decorateAction=a=>a?{...a,healthPurchaseExpected:q}:null;
 return {...candidate,action:decorateAction(candidate.action),cost:0,terminal:!next.known||!!candidate.terminal,healthPurchaseContinuation:next,
  ...(!next.known?{modelBoundary:'health-purchase-payment-and-acquisition-require-observation'}:{}),
  utility:(candidate.utility||0)-q.cost,
  ...(typeof candidate.utilityForState==='function'?{utilityForState:node=>(candidate.utilityForState(node)||0)-q.cost}:{}),
  validate:node=>!(node.steps?.length)&&node.rawHealth===q.rawHealth&&node.armor===q.armor&&(!candidate.validate||candidate.validate(node)),
  actionForState:node=>decorateAction(candidate.actionForState?candidate.actionForState(node):candidate.action)};
}
// A health purchase can end at a receipt boundary even when the price and the
// acquired coin are known. Value its observed use as a conditional alternative;
// the executable line still stops at payment, with no future entity or gold credited.
function priceCoinFollowUp(rows,ctx,brain){
 if(ctx.board.length>=ctx.boardMax||ctx.hand.length>=ctx.handMax)return;
 for(const paid of rows)if(paid.action.healthPurchaseExpected&&paid.action.cardId==='BG28_571'&&paid.terminal)
  pricePurchasedCoin(paid,rows,ctx,brain);
}
function pricePurchasedCoin(paid,rows,ctx,brain){
 const coin=rows.find(c=>c.action.kind==='play'&&c.action.entityId===paid.action.entityId&&c.action.coinCastExpected);
 if(!coin||coin.terminal||!(coin.gainGold>0))return;
 const amount=coin.gainGold,candidates=rows.filter(c=>c.action.kind==='buy'&&!c.terminal&&!c.action.healthPurchaseExpected
  &&c.cost>ctx.gold&&c.cost<=ctx.gold+amount&&c.addHand?.tags?.CARDTYPE==='MINION');
 const assess=c=>brain.purchaseAssessment(c.addHand,{...ctx,gold:ctx.gold+amount},c.cost);
 const options=candidates.map(c=>({buy:c,assessment:assess(c),
  play:rows.find(r=>r.action.kind==='play'&&r.action.entityId===c.action.entityId&&r.addBoard)}))
  .filter(o=>o.play&&o.assessment.worth&&Number.isFinite(o.assessment.value)).sort((a,b)=>b.assessment.value-a.assessment.value);
 if(!options.length)return;
 const apply=(node,c)=>require('./effect-transition').applyCandidateTransition(node,c,{cards:brain.cards,strict:true});
 const payment=apply(ctx,paid).nextState;if(!payment?.flags?.healthPurchaseObservationRequired)return;
 // This detached quote asks what the acquired coin would enable *if* the
 // client's receipt matches its quoted payment. Never return it as nextState.
 const confirmedPayment={...ctx,...payment,flags:{...payment.flags}};
 delete confirmedPayment.flags.healthPurchaseObservationRequired;
 const cast=apply(confirmedPayment,coin);
 if(cast.status!=='known'||cast.nextState?.gold!==ctx.gold+amount)return;
 const funded={...ctx,...cast.nextState};
 for(const {buy,play,assessment} of options){
  const inputMs=[paid,coin,buy,play].reduce((sum,c)=>sum+c.durationMs,0);
  if(ctx.recruitTimeAssumed!==true&&Number.isFinite(ctx.recruitRemainingMs)&&ctx.recruitRemainingMs<inputMs+600)continue;
  const acquired=apply(funded,buy);if(acquired.status!=='known')continue;
  const deployed=apply({...ctx,...acquired.nextState},play),end=deployed.nextState;
  if(deployed.status!=='known'||!end||end.board.length!==ctx.board.length+1)continue;
  const price=require('./value-ledger').goldUtility,value=Math.max(0,assessment.value-price(buy.cost)+price(amount));
  if(!value)continue;
  const quote={kind:'held-coin-funded-deployment',scope:'conditional-after-observed-health-purchase',
   sourceEntityId:paid.action.entityId,paymentPrice:paid.action.healthPurchaseExpected.price,
   goldBefore:ctx.gold,coinGain:amount,bodyId:buy.action.entityId,bodyCardId:buy.action.cardId,bodyPrice:buy.cost,
   goldAfter:end.gold,boardSize:end.board.length,handSize:end.hand.length,value,
   basis:'current-shop purchase assessment after typed coin, purchase and deployment forecasts',
   actualGainConfirmed:false,requires:['matching-life-payment-and-owned-coin','fresh-cast-and-returned-gold','fresh-minion-buy-and-play']};
  paid.conditionalCoinUse=quote;
  const bind=paid.actionForState;
  const explain=a=>a&&{...a,conditionalCoinUse:quote,reason:`${a.reason}；若付款和入手到账，施放得${amount}金可买${brain.card(quote.bodyCardId)?.name??quote.bodyCardId}补到${quote.boardSize}人`};
  paid.action=explain(paid.action);
  paid.actionForState=node=>explain(bind(node));
  return;
 }
}
function validatePrefix(node,action,cards){
 const entity=node.shop?.find(e=>e.id===action.entityId);if(currency(entity)==='gold')return {allowed:true};
 if(node.steps?.length)return {allowed:false,reason:'HEALTH_PURCHASE_REQUIRES_CURRENT_OBSERVATION'};
 const q=check(entity,{...node,round:node.purchaseResources?.round},{cardFor:id=>cards?.getCard?.(id),action});
 const expected=action.healthPurchaseExpected;
 return q.allowed&&expected&&['entityId','cardId','cardType','price','goldCost','buyerId','owner','shopOwner','heroId','heroCardId','rawHealth','armor','gameId','turn','phase'].every(k=>q[k]===expected[k])
  &&require('node:util').isDeepStrictEqual(q.ashenRewind,expected.ashenRewind)
  ?{...q,continuationKnown:q.price===0||!q.ashenRewind&&continuation({...node,heroCardId:node.purchaseResources.heroCardId},id=>cards?.getCard?.(id)).known}
  :{allowed:false,reason:'HEALTH_PURCHASE_RESOURCE_UNVERIFIED'};
}
function recordAudit(audit,checks,count,{idle=false}={}){
 if(!audit)return;checks=Array.isArray(checks)?checks:[];audit.purchaseResourceChecks=checks;
 if(integer(count)){
  audit.legalCounts={...audit.legalCounts,buy:count};audit.eligiblePurchaseCount=count-checks.filter(q=>!q.allowed).length;
  if(audit.idleNoAction?.legal)audit.idleNoAction.legal.buy=count;
 }
 const blocked=checks.find(q=>!q.allowed);
 if(idle&&blocked)audit.purchaseResourceBoundary={reason:blocked.reason==='health-purchase-life-insufficient'?
  '当前生命不足，暂缓付血购牌':'当前购牌生命资源或价格待确认',code:blocked.reason};
}
function capture(state,action){
 const me=state?.humanPlayer?.(),bot=state?.botPlayer?.(),p=state?.entities?.get(me?.entityId),hero=state?.entities?.get(p?.tags?.HERO_ENTITY),raw=state?.entities?.get(action.entityId),
  e=raw&&(state.currentEntity?.(raw)??raw),t=hero?.tags;
 const resources=_reqLifePayment().heroResources(state.currentEntity?.(hero)??hero,me?.playerId),valid=positive(me?.playerId)&&p?.tags?.CARDTYPE==='PLAYER'&&p.tags.CONTROLLER===me.playerId&&positive(hero?.id)&&!!resources;
 return {known:!!valid,gameId:state.gameId,turn:state.turn,phase:state.phase,owner:me?.playerId??null,shopOwner:bot?.playerId??null,
  heroId:hero?.id??null,heroCardId:hero?.cardId??null,rawHealth:valid?resources.rawHealth:null,armor:valid?resources.armor:null,
  heroResources:resources,
  evidence:action.healthPurchaseExpected?.lifeObservation&&state.parser?.lifeResourceEvidenceSince?.(action.healthPurchaseExpected.lifeObservation)||null,
  ...(action.healthPurchaseExpected?.ashenShopExpected
   ?{ashenShop:ashenShop.capture(state,action.healthPurchaseExpected)}:{}),
  gold:state.snapshot?.()?.me?.gold??null,currentPrice:e&&currency(e)==='health'?currentPrice(e,observe(state),action):null,
  entity:e?{id:e.id,cardId:e.cardId,type:e.tags.CARDTYPE,owner:e.tags.CONTROLLER,zone:e.tags.ZONE,cost:e.tags.COST??null,healthFlag:e.tags.BACON_COSTS_HEALTH_TO_BUY??null}:null};
}
function verify(action,before,after){
 const q=action.healthPurchaseExpected,a=before?.healthPurchase,b=after?.healthPurchase,result={resource:'unobserved',acquisition:'unobserved',status:'unobserved'};
 if(!q||q.schema!=='health-purchase/v1'||!q.allowed||q.currency!=='health'||!integer(q.price)||!a?.known||!b?.known)return result;
 if(!['gameId','turn','phase','owner','shopOwner','heroId','heroCardId'].every(k=>a[k]===q[k]&&b[k]===a[k]))return result;
 const e=a.entity,n=b.entity;
 if(!e||e.id!==q.entityId||e.cardId!==q.cardId||e.type!==q.cardType||e.owner!==q.shopOwner||e.zone!=='PLAY'||e.healthFlag!==1)return result;
 if(!a.currentPrice||a.currentPrice.price!==q.price||a.currentPrice.buyerId!==q.buyerId||a.currentPrice.priceBasis!==q.priceBasis)return result;
 // Applied PTL receipts change a Tavern spell from BATTLEGROUND_SPELL in
 // Bob's shop to SPELL in hand. Keep this exact zone conversion separate
 // from a changed identity or a minion masquerading as the bought card.
 const acquiredType=n?.type===e.type||e.type==='BATTLEGROUND_SPELL'&&n?.type==='SPELL';
 if(n?.id===e.id&&n.cardId===e.cardId&&acquiredType&&n.owner===q.owner&&n.zone==='HAND')result.acquisition='confirmed';
 const triple=action.tripleExpected;
 if(result.acquisition!=='confirmed'&&triple?.stage==='acquisition'&&triple.source?.id===q.entityId
  &&triple.source.cardId===q.cardId&&triple.playerId===q.owner&&Array.isArray(triple.owned)
  &&[before.tripleRows,after.tripleRows].every(r=>r&&['board','hand','shop'].every(k=>Array.isArray(r[k])))
  &&require('./triple-reward').verifyTripleAcquisition(triple,before.tripleRows,after.tripleRows)==='confirmed')
  result.acquisition='confirmed';
 const payment=_reqLifePayment().plan({rawHealth:a.rawHealth,armor:a.armor,price:q.price});
 // A separate effect may add gold as the purchase resolves. Record the
 // observed change without claiming which effect produced it; a decrease
 // still leaves the payment ambiguous.
 const goldCompatible=integer(a.gold)&&integer(b.gold)&&b.gold>=a.gold;
 if(integer(a.gold)&&integer(b.gold))result.observedGoldDelta=b.gold-a.gold;
 if(q.lifeObservation){
  const proof=require('./life-payment-receipt').verify(q,a,b,{entityId:q.buyerId,
   cardId:q.cardType==='MINION'?'TB_BaconShop_DragBuy':'TB_BaconShop_DragBuy_Spell',targetId:q.entityId});
  if(proof.confirmed&&goldCompatible){result.resource='confirmed';result.payment=proof;}
 }else if(payment&&a.rawHealth===q.rawHealth&&a.armor===q.armor&&b.rawHealth===payment.afterRawHealth&&b.armor===payment.afterArmor
  &&goldCompatible)result.resource='confirmed';
 if(q.ashenShopExpected) result.ashenShop=result.payment&&ashenShop.verify(q.ashenShopExpected,a,b,result.payment)
  ?'confirmed':'unobserved';
 if(result.resource==='confirmed'&&result.acquisition==='confirmed'&&result.ashenShop!=='unobserved')
  result.status='confirmed';
 return result;
}
module.exports={intrinsic,currency,isCompleteZeroCostBuyer,observe,currentPrice,check,selectionQuote,guard,decorate,validatePrefix,capture,verify,recordAudit,bindAction,continuation,priceCoinFollowUp};
