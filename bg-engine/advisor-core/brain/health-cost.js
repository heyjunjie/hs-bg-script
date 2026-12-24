'use strict';
const _reqRefreshQuote = () => require('./refresh-quote');
const _reqHealthPurchase = () => require('./health-purchase');
const _reqLifePayment = () => require('./life-payment');
const { lifeValue } = require('../data/life-value');

// Health is a separate resource. Current owned observations establish whether
// it can be spent; strategic lifeValue is an estimate, never a price receipt.
// Shop spell COST and the bound minion buyer supply distinct current amounts.

const BUY_HEALTH_PAID = new Set(['BG25_520', 'BG25_520_G', 'BG28_571']);
const REFRESH_HEALTH_PAID = new Set(['BG26_524', 'BG26_524_G']);
const FREE_REFRESH_PLAYER_ENCHANTMENT = 'Bacon_Free_Refresh_Player_Ench';

// 1 点生命值折合多少"价值"（与盘面分同量纲）。锚点：
//   轮 1-4：还挨得起 2-3 次，血换节奏很划算      ≈ 0.35
//   轮 5-7：开始要算账                            ≈ 0.6
//   轮 8-9：一次团战 12-15 点                      ≈ 1.0
//   轮 10+：一次团战可能直接带走                   ≈ 1.6
// 血量额外修正：<=10 翻 2.5 倍，<=15 翻 1.6 倍，>=25 打 0.7 折。
// Strategic reserve for diagnostics, not an action's resource eligibility.
function safetyFloor(round) {
  const r = Number.isFinite(round) ? round : 1;
  return r <= 5 ? 8 : r <= 8 ? 14 : 20;
}

// Printed SDK cost does not establish a current purchase resource amount.
function purchaseHealthPrice(entity,resources,action) {
  if(!entity?.tags||_reqHealthPurchase().currency(entity)!=='health')return null;
  return _reqHealthPurchase().currentPrice(entity,resources,action)?.price??null;
}

// 一次刷新付多少血。文本是"消耗生命值而非铸币"，正常刷新 1 金 → 1 点。
const REFRESH_HEALTH_PRICE = 1;

function healthPaidPurchase(cardOrId) {
  if (typeof cardOrId === 'string') return BUY_HEALTH_PAID.has(cardOrId);
  return _reqHealthPurchase().currency(cardOrId)!=='gold';
}

const HEALTH_REFRESH_DEFS={BG26_524:{dbfId:99199,limit:2,word:'两'},BG26_524_G:{dbfId:99220,limit:4,word:'四'}};
const integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
function inspectHealthRefresh(board,{playerId,cardFor}={}){
 const sources=[],unknown=reason=>({status:'observation-boundary',reason,sources});
 if(!Array.isArray(board))return unknown('health-refresh-board-unobserved');
 for(const e of board){
  const d=HEALTH_REFRESH_DEFS[e?.cardId];if(!d)continue;
  const t=e.tags||{};
  if(t.SILENCED||t.DORMANT||e.silenced||e.dormant||['HAND','GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(t.ZONE))continue;
  if(integer(t.CONTROLLER)&&t.CONTROLLER>0&&integer(playerId)&&t.CONTROLLER!==playerId)continue;
  if(!integer(playerId)||playerId<=0||t.CONTROLLER!==playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
   ||!integer(e.id??e.entityId)||(e.id??e.entityId)<=0)return unknown('health-refresh-owned-source-unobserved');
  const c=typeof cardFor==='function'?cardFor(e.cardId):null,
   text=`每回合中，有${d.word}次刷新会消耗生命值，而非铸币。<i>（还剩@次！）</i>`;
  if(c?.id!==e.cardId||c.dbfId!==d.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!==plain(text)
   ||[1,2,3,4,5,6].some(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)!==(n===1?d.limit:null)
    ||c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]!=null&&c.tags['TAG_SCRIPT_DATA_NUM_'+n]!== (n===1?d.limit:null)))
   return unknown('health-refresh-current-definition-unbound');
  const remaining=t.TAG_SCRIPT_DATA_NUM_1;
  if(!integer(remaining)||remaining>d.limit||[2,3,4,5,6].some(n=>t['TAG_SCRIPT_DATA_NUM_'+n]!=null)
   ||t.CARDTEXT!=null&&![plain(text),plain(text.replace('@',String(remaining)))].includes(plain(t.CARDTEXT)))
   return unknown('health-refresh-current-counter-unobserved');
  if(sources.some(s=>s.entityId===(e.id??e.entityId)))return unknown('health-refresh-source-identity-ambiguous');
  sources.push({entityId:e.id??e.entityId,cardId:e.cardId,dbfId:d.dbfId,owner:playerId,remaining,limit:d.limit});
 }
 return {status:'source-bound',sources,remaining:sources.reduce((n,s)=>n+s.remaining,0)};
}
function hasHealthRefresh(board,options) {
 const r=inspectHealthRefresh(board,options);return r.status==='source-bound'&&r.remaining>0;
}
function observeFreeRefreshCounter(state,buttonId=null){
 const me=state?.humanPlayer?.(),player=state?.entities?.get(me?.entityId),n=player?.tags?.BACON_FREE_REFRESH_COUNT;
 const {currentTag,visible}=require('../data/current-visible-state'),entities=[...state?.entities?.values?.()||[]];
 // The owned account is credited during combat and debited before the
 // button mirror catches up. Some captures expose only the button or player.
 const banks=entities.filter(e=>e.cardId===FREE_REFRESH_PLAYER_ENCHANTMENT&&e.tags?.CONTROLLER===me?.playerId
  &&e.tags.ATTACHED===me?.entityId&&visible(e,{types:['ENCHANTMENT'],zones:['PLAY']})&&currentTag(e,'ATTACHED'));
 const bank=banks.length===1?banks[0]:null,bankCount=bank?.tags.BACON_FREE_REFRESH_COUNT;
 if(integer(bankCount)&&currentTag(bank,'BACON_FREE_REFRESH_COUNT'))
  return {count:bankCount,entityId:bank.id,owner:me.playerId,basis:'player-enchantment'};
 const {isRefreshButton}=_reqRefreshQuote();
 const buttons=entities.filter(e=>isRefreshButton(e.cardId)
  &&e.tags?.CONTROLLER===me?.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='GAME_MODE_BUTTON'),
  option=state?.parser?.options?.list?.find(o=>isRefreshButton(o.cardId)),
  button=buttons.find(e=>e.id===(buttonId??option?.entityId))??(buttonId==null&&buttons.length===1?buttons[0]:null),
  count=button?.tags.BACON_FREE_REFRESH_COUNT,buttonObserved=integer(count)&&currentTag(button,'BACON_FREE_REFRESH_COUNT'),
  playerObserved=integer(n)&&currentTag(player,'BACON_FREE_REFRESH_COUNT');
 if(bank&&!Object.hasOwn(bank.tags,'BACON_FREE_REFRESH_COUNT')&&!(buttonObserved&&count>0)&&!(playerObserved&&n>0))
  return {count:0,entityId:bank.id,owner:me.playerId,basis:'player-enchantment',defaultZero:true};
 if(buttonObserved)
  return {count,entityId:button.id,owner:me.playerId,basis:'button-tag'};
 const bound=integer(me?.playerId)&&me.playerId>0&&integer(me?.entityId)&&me.entityId>0&&player?.id===me.entityId
  &&player.tags?.CARDTYPE==='PLAYER'&&player.tags.CONTROLLER===me.playerId;
 if(!bound)return null;
 if(playerObserved)
  return {count:n,entityId:player.id,owner:me.playerId,basis:'player-tag'};
 return !Object.hasOwn(player.tags,'BACON_FREE_REFRESH_COUNT')&&player.tagSnapshot?.complete===true
  &&player.tagSnapshot.kind==='player'&&player.tags.PLAYER_ID===me.playerId
  ?{count:0,entityId:player.id,owner:me.playerId,basis:'player-default'}:null;
}
function observedFreeRefreshCount(state,buttonId=null){
 return observeFreeRefreshCounter(state,buttonId)?.count??null;
}
function observedRefreshPriceInventory(state,snapshot){
 const unknown=reason=>({schema:'refresh-price-inventory/v1',known:false,reason}),me=state?.humanPlayer?.(),
  player=state?.entities?.get(me?.entityId),hero=state?.myHero?.()||state?.entities?.get(player?.tags?.HERO_ENTITY),
  game=state?.entities?.get(state?.parser?.gameEntityId),anomaly=game?.tags?.BACON_GLOBAL_ANOMALY_DBID;
 if(!integer(me?.playerId)||me.playerId<=0||!integer(me?.entityId)||me.entityId<=0||player?.id!==me.entityId
  ||player?.tags?.CARDTYPE!=='PLAYER'||player.tags.CONTROLLER!==me.playerId
  ||typeof state.gameId!=='string'||!state.gameId||!integer(state.turn)||state.phase!=='recruit')return unknown('health-refresh-price-player-unobserved');
 if(!hero||hero.cardId!==snapshot?.me?.hero?.cardId||hero.tags?.CARDTYPE!=='HERO'
  ||hero.tags.CONTROLLER!==me.playerId||hero.tags.ZONE!=='PLAY'||hero.id!==player.tags.HERO_ENTITY
  ||state.entities.get(hero.id)!==hero)return unknown('health-refresh-price-hero-unobserved');
 const ht=hero.tags,resources=_reqLifePayment().heroResources(state.currentEntity?.(hero)??hero,me.playerId),rawHealth=resources?.rawHealth;
 if(!resources||snapshot.me.hero.health!==rawHealth||snapshot.me.hero.armor!==resources.armor)
  return unknown('health-refresh-raw-health-inconsistent');
 if(state.turn<1||snapshot.turn!==state.turn||snapshot.round!==Math.ceil(state.turn/2))
  return unknown('health-refresh-observation-clock-inconsistent');
 if(!integer(state.parser?.gameEntityId)||state.parser.gameEntityId<=0||game?.id!==state.parser.gameEntityId
  ||game?.tags?.CARDTYPE!=='GAME'||!integer(anomaly))return unknown('health-refresh-price-game-rule-unobserved');
 const fields=['heroPowers','trinkets','questEntities','questRewardEntities'];
 if(fields.some(k=>!Array.isArray(snapshot.me[k])))return unknown('health-refresh-price-inventory-unobserved');
 const board=state.minionsOf?.(me.playerId,'PLAY');if(!Array.isArray(board))return unknown('health-refresh-price-board-unobserved');
 const observations=[['hero',hero],...board.map(e=>['board',e]),...fields.flatMap(k=>snapshot.me[k].map(e=>[k,e]))],rows=[],seen=new Set();
 for(const [family,row] of observations){
  const id=row.entityId??row.id,raw=state.entities.get(id),e=raw&&(state.currentEntity?.(raw)??raw);
  if(!integer(id)||id<=0||seen.has(id)||!e||row.cardId&&row.cardId!==e.cardId||!e.cardId
   ||e.tags?.CONTROLLER!==me.playerId||typeof e.tags.CARDTYPE!=='string')
   return unknown('health-refresh-price-live-source-unobserved');
  const t=e.tags,valid=family==='questEntities'?t.ZONE==='SECRET'&&t.CARDTYPE==='SPELL'&&(t.QUEST||t.SIDEQUEST||t.QUESTLINE):
   t.ZONE==='PLAY'&&(family==='hero'?t.CARDTYPE==='HERO':family==='board'?t.CARDTYPE==='MINION':
    family==='heroPowers'?t.CARDTYPE==='HERO_POWER':family==='trinkets'?!!t.BACON_TRINKET:t.CARDTYPE==='BATTLEGROUND_QUEST_REWARD');
  if(!valid)return unknown('health-refresh-price-live-source-unobserved');
  seen.add(id);rows.push({id,cardId:e.cardId,family,tags:structuredClone(t)});
 }
 return {schema:'refresh-price-inventory/v1',known:true,gameId:state.gameId,turn:state.turn,phase:state.phase,
  owner:me.playerId,rawHealth,armor:resources.armor,resourceProvenance:resources.provenance,anomalyDbfId:anomaly,rows};
}
function standardRefreshPriceContext(context,cardFor){
 const fields=['board','heroPowers','trinkets','questEntities','questRewardEntities'];
 if(typeof context.heroCardId!=='string'||!context.heroCardId||fields.some(k=>!Array.isArray(context[k])))
  return {known:false,reason:'health-refresh-price-context-unobserved'};
 const observed=context.refreshPriceInventory;
 if(observed&&(!observed.known||observed.schema!=='refresh-price-inventory/v1'||observed.owner!==context.playerId
  ||!Array.isArray(observed.rows)))return {known:false,reason:observed.reason||'health-refresh-price-inventory-unobserved'};
 if(observed?.known&&(observed.rawHealth!==context.rawHealth||observed.armor!==context.armor
  ||context.round!==Math.ceil(observed.turn/2)))return {known:false,reason:'health-refresh-raw-health-inconsistent'};
 const anomaly=observed?.known?observed.anomalyDbfId:context.game?.anomalyDbfId;
 if(!integer(anomaly)||context.game?.missingFields?.includes('anomalyDbfId'))return {known:false,reason:'health-refresh-price-game-rule-unobserved'};
 if(anomaly>0||context.game?.anomalyDbfId>0||context.anomalies?.length||context.specialRules?.length||context.game?.specialRules?.length)
  return {known:false,reason:'health-refresh-special-price-rule-unmodeled'};
 const rows=observed?.known?observed.rows:[{cardId:context.heroCardId},...fields.flatMap(k=>context[k])],catalog=require('../data/card-catalog.json');
 for(const e of rows){
  if(e.tags?.SILENCED||e.tags?.DORMANT||e.silenced||e.dormant||['HAND','GRAVEYARD','REMOVEDFROMGAME'].includes(e.tags?.ZONE))continue;
  const c=typeof cardFor==='function'?cardFor(e.cardId):null,f=catalog.records[e.cardId];
  if(!c||!f||c.id!==e.cardId||c.dbfId!==f.identity.dbfId||c.type?.toUpperCase()!==f.printed.type
   ||e.tags?.CARDTYPE!=null&&e.tags.CARDTYPE!==f.printed.type
   ||c.set?.toUpperCase()!==f.printed.set||plain(c.text)!==plain(f.printed.templateText??f.printed.text))
   return {known:false,reason:'health-refresh-price-rule-source-unobserved'};
  if(HEALTH_REFRESH_DEFS[e.cardId])continue; // already fully bound by source inspection
  const text=plain(c.text),live=e.tags?.CARDTEXT;
  if(live!=null&&plain(live)!==text)return {known:false,reason:'health-refresh-price-rule-changed'};
  if(/刷新.{0,30}(?:铸币|金币|消耗|费用|免费|生命)|(?:铸币|金币|免费|费用).{0,30}刷新/.test(text))
   return {known:false,reason:'health-refresh-nonstandard-price-rule-unmodeled',cardId:e.cardId};
 }
 return {known:true};
}

// Up-front survival and strategic value are separate obligations.
function affordableWithHealth({ health, armor, price }) {
  return _reqLifePayment().plan({rawHealth:health,armor,price})?.allowed===true;
}
function assessHealthPayment({rawHealth,armor,round},price){
 const payment=_reqLifePayment().plan({rawHealth,armor,price});
 if(!payment||!integer(round)||round<1)return null;
 const unitValue=lifeValue({round,health:payment.beforeEffectiveHealth}),reserve=safetyFloor(round);
 return {payment,allowed:payment.allowed,cost:price*unitValue,
  risk:{basis:'strategic-life-value-estimate',unitValue,reserve,belowReserve:payment.afterEffectiveHealth<reserve,
   beforeEffectiveHealth:payment.beforeEffectiveHealth,afterEffectiveHealth:payment.afterEffectiveHealth}};
}

// 把生命代价折进一次购买评估。返回新的 {worth,value,reason,...}，
// 不修改入参；非付血牌原样返回。
function applyPurchaseHealthCost(base, entity, ctx,cardFor) {
  if(!base||!entity)return base;
  if(entity.tags?.ZONE==='HAND'&&entity.tags.CONTROLLER===ctx?.playerId)return base;
  const q=_reqHealthPurchase().check(entity,ctx,{cardFor});
  if(q.currency==='gold')return base;
  if(!q.allowed)return {...base,worth:false,value:Number.NEGATIVE_INFINITY,healthPurchase:q,
    reason:q.reason==='health-purchase-life-insufficient'?'当前生命不足，暂缓付血购牌':'当前购牌生命资源或价格待确认'};
  const value=(Number.isFinite(base.value)?base.value:0)-q.cost;
  const priceReason=q.ashenRewind?`购牌触发${q.price}点伤害，预计由灰烬腐蚀者回溯，等待实际结算`
   :`付血买牌：${q.price}点生命≈${q.cost.toFixed(2)}价值`;
  return {...base,value,worth:base.worth&&value>0,healthPurchase:q,
    reason:`${base.reason||''}${base.reason?'；':''}${priceReason}`};
}

// 刷新付血的分支用：还能不能刷、这一次刷新的隐含代价。
function refreshHealthCheck(context) {
  const {board,rawHealth,armor,round,playerId,cardFor,refreshCost,freeRefreshCount}=context;
  if(!integer(refreshCost))return {status:'observation-boundary',reason:'refresh-current-cost-unobserved',sources:[],paid:null,allowed:false,price:null,cost:null};
  const source=inspectHealthRefresh(board,{playerId,cardFor}),unpaid={...source,paid:false,allowed:true,price:0,cost:0};
  const refresh=_reqRefreshQuote(),quote=refresh.inspect(context),boundary=reason=>({...source,status:'observation-boundary',reason,paid:null,allowed:false,price:null,cost:null});
  if(quote.status==='observation-boundary')return boundary(quote.reason);
  if(quote.status==='bound'){
   if(quote.cost!==refreshCost)return boundary('refresh-current-quote-cost-inconsistent');
   if(refresh.freeCreditQuotePending(quote,freeRefreshCount))return boundary('refresh-free-credit-quote-pending');
   if(quote.currency==='gold')return {...unpaid,quote,goldCost:quote.goldCost,priceBasis:'observed-current-button-gold-cost'};
   if(source.status!=='source-bound'||source.remaining<1)return boundary(source.reason||'health-refresh-current-source-counter-unbound');
   if(!integer(freeRefreshCount))return boundary('health-refresh-free-counter-unobserved');
   const assessment=assessHealthPayment({rawHealth,armor,round},quote.healthPrice);
   if(!assessment)return boundary('health-refresh-life-payment-unobserved');
   const activeBoard=assessment.allowed&&quote.healthPrice>0?(board||[]):[],weaver=require('./weaver-play-growth');
   const soulSources=activeBoard.flatMap(e=>{
    const bind=weaver.soulRewinderSource(e,cardFor,playerId);
    const activity=require('../data/current-activity');
    return bind&&['SILENCED','DORMANT'].every(tag=>activity.read(e,tag).value===false)
     ?[{entityId:bind.entityId,cardId:bind.cardId}]:[];
   });
   const ashenSources=activeBoard.filter(e=>weaver.ashenRewindSource(e,cardFor,playerId))
    .map(e=>({entityId:e.id,cardId:e.cardId}));
   const rewind=sources=>sources.length?{sources:sources.sort((a,b)=>a.entityId-b.entityId)}:null;
   const soulRewind=rewind(soulSources),ashenRewind=rewind(ashenSources);
   return {...source,...assessment,quote,paid:true,price:quote.healthPrice,goldCost:0,
    ...(soulRewind?{soulRewind}:{}),...(ashenRewind?{ashenRewind}:{}),
    ...(soulRewind||ashenRewind?{cost:0,risk:{...assessment.risk,
     afterEffectiveHealth:assessment.payment.beforeEffectiveHealth,
     belowReserve:assessment.payment.beforeEffectiveHealth<assessment.risk.reserve}}:{}),
    priceBasis:'observed-current-button-health-cost',nativePriceReceiptVerified:false};
  }
  if(source.status==='source-bound'&&source.remaining===0)return unpaid;
  if(source.status!=='source-bound')return boundary(source.reason);
  if(refreshCost!==0)return boundary('health-refresh-button-currency-unverified');
  if(!integer(freeRefreshCount))return boundary('health-refresh-free-counter-unobserved');
  if(freeRefreshCount>0)return boundary('health-refresh-free-currency-priority-unproven');
  if(!integer(rawHealth))return boundary('health-refresh-raw-health-unobserved');
  if(!integer(armor))return boundary('health-refresh-armor-unobserved');
  if(!integer(round)||round<1)return boundary('health-refresh-round-unobserved');
  const pricing=standardRefreshPriceContext(context,cardFor);if(!pricing.known)return boundary(pricing.reason);
  const price = REFRESH_HEALTH_PRICE;
  const assessment=assessHealthPayment({rawHealth,armor,round},price);
  if(!assessment)return boundary('health-refresh-life-payment-unobserved');
  return { ...source,...assessment,paid: true,price,priceBasis:'declared-standard-refresh-health-substitution',nativePriceReceiptVerified:false };
}

function guardRefreshActions({brain,ctx,state,legal}){
 const checks=[];
 const actions=legal.flatMap(action=>{
  if(action.kind!=='refresh')return [action];
  const raw=state.entities.get(action.entityId),refreshCost=(state.currentEntity?.(raw)??raw)?.tags?.COST,check=refreshResourceCheck({brain,ctx,state,action});
  checks.push({entityId:action.entityId,refreshCost,...check});
  return check.allowed?[_reqRefreshQuote().bindRefreshEffects({...action,...(check.paid&&check.quote?.status==='bound'?{healthRefreshExpected:check}:{})},ctx,id=>brain.card(id))]:[];
 });
 return {actions,checks};
}
function refreshResourceCheck({brain,ctx,state,action}){
 if(['gameId','turn','phase'].some(k=>ctx[k]!=null&&ctx[k]!==state[k]))return {schema:'health-refresh/v1',allowed:false,paid:null,
  price:null,cost:null,goldCost:null,status:'observation-boundary',reason:'health-refresh-current-clock-inconsistent',sources:[]};
 const raw=state.entities.get(action?.entityId),entity=raw&&(state.currentEntity?.(raw)??raw),strict=typeof state.parser?.lifeResourceWatermark==='function',
  boundShape=entity?.tags?.CARDTYPE==='GAME_MODE_BUTTON'||Object.hasOwn(entity?.tags||{},'CARD_ALTERNATE_COST'),
  check=refreshHealthCheck({...ctx,cardFor:id=>brain.card(id),refreshCost:entity?.tags?.COST,
   ...(strict||boundShape?{refreshEntity:entity}:{}),requireAppliedQuote:strict});
 return {...check,schema:'health-refresh/v1',buttonId:action?.entityId,buttonCardId:entity?.cardId,
  gameId:state.gameId,turn:state.turn,phase:state.phase,owner:ctx.playerId,
  heroId:ctx.purchaseResources?.heroId??state.myHero?.()?.id??null,
  heroCardId:ctx.purchaseResources?.heroCardId??state.myHero?.()?.cardId??null,
  rawHealth:ctx.rawHealth,armor:ctx.armor,goldBefore:ctx.gold,
  lifeObservation:state.parser?.lifeResourceWatermark?.()??null,
  goldCost:check.allowed?(check.goldCost??(check.paid?0:entity?.tags?.COST)):null};
}
function recordRefreshAudit(audit,checks,observedCount,{idle=false}={}){
 if(!audit)return;
 checks=Array.isArray(checks)?checks:[];
 audit.refreshHealthChecks=checks;
 audit.eligibleRefreshCount=checks.filter(c=>c.allowed).length;
 audit.legalCounts={...audit.legalCounts,...(integer(observedCount)?{refresh:observedCount}:{})};
 if(audit.idleNoAction?.legal&&integer(observedCount))audit.idleNoAction.legal.refresh=observedCount;
 const blocked=checks.find(c=>!c.allowed);if(!idle||!blocked)return;
 const code=blocked.reason||'',reason=code==='refresh-current-cost-unobserved'?'当前刷新费用未确认':
  code==='refresh-free-credit-quote-pending'?'免费次数已到账，等待刷新按钮更新报价':
  code==='health-refresh-free-currency-priority-unproven'?'免费刷新与付血刷新并存，实际扣费方式待确认':
  code==='health-refresh-raw-health-unobserved'?'当前可支付生命值未确认':
  /price|currency|game-rule/.test(code)?'当前规则下的刷新生命代价待确认':
  blocked.paid===true?'当前生命不足，暂缓本次付血刷新':'付血刷新来源或剩余次数未确认';
 audit.refreshBudget={...audit.refreshBudget,allowed:false,source:'observed-refresh-resource-boundary',reason,
  cost:blocked.refreshCost??null,healthPaid:blocked.paid,healthPrice:blocked.price,healthCost:blocked.cost};
}

module.exports = {
  BUY_HEALTH_PAID, REFRESH_HEALTH_PAID, REFRESH_HEALTH_PRICE, FREE_REFRESH_PLAYER_ENCHANTMENT,
  lifeValue, safetyFloor, purchaseHealthPrice, healthPaidPurchase, hasHealthRefresh,inspectHealthRefresh,guardRefreshActions,observedFreeRefreshCount,observeFreeRefreshCounter,standardRefreshPriceContext,observedRefreshPriceInventory,
  affordableWithHealth, assessHealthPayment, applyPurchaseHealthCost, refreshHealthCheck,refreshResourceCheck,recordRefreshAudit,
  purchaseResourceCheck:_reqHealthPurchase().check,verifyPurchaseResourceReceipt:_reqHealthPurchase().verify,
};
