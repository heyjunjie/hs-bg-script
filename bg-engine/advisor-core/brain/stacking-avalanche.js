'use strict';
const _reqEffectTransition = () => require('./effect-transition');
const _reqSpellSaleResource = () => require('./spell-sale-resource');
// Current held input and primary transfer. Common spell/sale transitions own
// callbacks, payment and resources; this adapter grants no independent value.
const CARD='BG33_899',runtime=require('./spell-runtime-context'),id=e=>e.id??e.entityId,
 integer=n=>Number.isSafeInteger(n)&&n>=0,
 KINDS=new Set(['sell-transfer-left-elemental','sell-transfer-random-friendly']);
function input(ctx,sourceId,targetId,cardFor){
 const source=ctx.hand.find(e=>id(e)===sourceId),context=runtime.stamp(ctx),
  spec=source&&require('./hand-known-spells').definitionBound(source,{card:cardFor});
 if(!context||!KINDS.has(spec?.kind)||source.tags.CONTROLLER!==ctx.playerId)return null;
 const random=spec.kind==='sell-transfer-random-friendly',board=ctx.board.map(e=>{const races=random?null:require('../data/current-effective-races').read(e,ctx,cardFor);
  return (random||races)&&e.tags.CONTROLLER===ctx.playerId&&require('../data/current-visible-state').visible(e,{zones:['PLAY']})
   &&[e.tags.ATK,e.tags.HEALTH,e.tags.ZONE_POSITION].every(integer)&&e.tags.HEALTH>0
   ?{entityId:id(e),cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH,position:e.tags.ZONE_POSITION,
    races:races?.races??null,modifier:races?.modifier??null,sellValue:e.tags.BACON_SELL_VALUE??1,
    ...(e.tags.DAMAGE!=null?{damage:e.tags.DAMAGE}:{})}:null;});
 if(board.some(e=>!e))return null;
 const sold=board.find(e=>e.entityId===targetId);if(!sold||!integer(sold.sellValue))return null;
 const elements=board.filter(e=>e.races?.some(r=>r==='ELEMENTAL'||r==='ALL')).sort((a,b)=>a.position-b.position),
  recipient=elements.find(e=>e.entityId!==targetId)??null,
  remaining=random?board.filter(e=>e.entityId!==targetId):null,
  forecastBoundary=sold.damage>0&&(!random||remaining.length)?'avalanche-wounded-seller-transfer-health-unobserved'
   :!random&&elements[0]?.entityId===targetId?'avalanche-self-leftmost-sale-recipient-order-unobserved':null;
 return {schema:'tavern-spell-sale-transfer/v1',context,sourceEntityId:sourceId,sourceCardId:source.cardId,cost:0,
  sourcePurchaseQuote:source.tags.COST??null,sold,recipient:random||forecastBoundary?null:recipient,
  ...(random?{recipients:remaining}:{}),
  board,recipientRule:random?'random-remaining-friendly':'leftmost-remaining-elemental',...(forecastBoundary?{forecastBoundary}:{})};
}
function buildCandidates({ctx,brain,action,entity,durationMs=900,prospective=false}){
 const cardFor=cid=>brain.card(cid);
 return [...new Set(action.targets||[])].flatMap(targetId=>{
  const refillCache={},previews=new WeakMap(),at=node=>{if(!previews.has(node))previews.set(node,castPreview(node,{...action,entityId:id(entity),target:targetId},brain.cards));return previews.get(node);},
   bind=node=>{const preview=at(node),expected=preview?.expected;if(!expected)return null;
   const a={...action,cardId:entity.cardId,target:targetId,spellSource:'tavern',spellSaleExpected:expected,
    ...(preview.guide?{guideSpellExpected:preview.guide}:{}),
    reason:expected.recipientRule==='random-remaining-friendly'?'出售当前友方随从，逐一比较随机友方承接属性后的经营；按实际回执重读':'出售当前友方随从，将其属性转移给最左元素；按实际售出与属性回执重新经营'},
    use=require('./spell-action-preflight').terminalBinding(a,node,cardFor,{cards:brain.cards});
   return use?_reqSpellSaleResource().decorate(node,{...a,terminalCastExpected:use},brain.cards):null;
  },initial=bind(ctx);if(!initial)return [];
  return [{action:initial,actionForState:bind,handEntity:id(entity),cost:0,utility:0,durationMs,terminal:true,
   spellSaleTransfer:true,...(prospective?{forecastOnly:true}:{}),
   ...(initial.spellSaleExpected.recipientRule==='random-remaining-friendly'?{boundedOutcomesFor:node=>{const p=at(node);return p?.worlds?{scope:'admissible-not-probabilistic',expectedCount:p.worlds.length,outcomes:p.worlds.map(w=>w.forecast.nextState)}:null;}}:{}),observedRefillCache:()=>refillCache,validate:node=>!!bind(node),modelBoundary:initial.spellSaleExpected.forecastBoundary??'sale-and-transfer-require-observation',
   apply:(draft,node)=>applyPreview(draft,at(node),id(entity))}];
 });
}
function applyPreview(draft,preview,sourceEntityId){
 if(!preview)return false;
 if(preview.primarySale)draft.transitionEvents=preview.saleEvents;
 if(preview.forecast?.nextState)require('./spell-forecast-state').applySpellForecast(draft,preview.forecast,{sourceEntityId,allowKnownPrefix:true});
 // The common spell projection deliberately leaves gold to its caller.
 // This primary contains the already settled sale, with no second refund.
 if(preview.primarySale)draft.gold=preview.forecast.nextState.gold;
 if(preview.expected.forecastBoundary)draft.flags={...draft.flags,avalancheTransferObservationRequired:preview.expected.forecastBoundary};
 return true;
}
function castPreview(node,action,cards){
 const cardFor=cid=>cards?.getCard?.(cid,false),expected=input(node,action.entityId,action.target,cardFor);
 if(!expected)return null;
 if(expected.recipientRule==='random-remaining-friendly')return randomPreview(node,action,cards,expected);
 if(!expected.forecastBoundary){
  let primary;
  const spell=node.hand.find(e=>id(e)===action.entityId),forecast=_reqEffectTransition().forecastSpellWithBoardTriggers(node,
   {kind:'cast-callbacks-only'},action.target,cardFor,spell,{cards,projectCastPrimary:(base,stage)=>{
    primary=_reqSpellSaleResource().projectPrimary(base,stage,action,expected,cards);return primary.forecast;
   }});
  if(primary?.sale&&forecast.status==='deterministic'){
   const guide=require('./guide-spell-growth').spellExpectation(forecast,node,spell,action.target);
   return {expected,forecast,...(guide.sources.length?{guide}:{}),primarySale:primary.sale,saleEvents:primary.saleEvents,sideExpected:primary.sideExpected};
  }
 }
 const spell=node.hand.find(e=>id(e)===action.entityId),forecast=_reqEffectTransition().forecastSpellWithBoardTriggers(node,
  {kind:'cast-callbacks-only'},action.target,cardFor,spell,{cards}),watched=[expected.sold,expected.recipient].filter(Boolean),
  altered=watched.some(e=>{const after=forecast.nextState?.board.find(t=>id(t)===e.entityId);
   return !after||after.cardId!==e.cardId||after.tags.ATK!==e.attack||after.tags.HEALTH!==e.health;});
 // The guide's no-repeat fast path returns its singleCast directly, without
 // castCount. Read the common typed expectation rather than inventing a count.
 const guide=require('./guide-spell-growth').spellExpectation(forecast,node,spell,action.target),
  casts=guide?.scope==='known-cast-chain'?guide.castCount:null;
 if(forecast.status!=='deterministic'||casts!==1||altered)
  expected.forecastBoundary=forecast.status!=='deterministic'?'avalanche-cast-callbacks-unmodeled:'+(forecast.reasons||[]).join(',')
   :casts===null?'avalanche-cast-count-unobserved':casts!==1?'avalanche-repeated-cast-sale-order-unobserved':'avalanche-callback-transfer-stat-order-unobserved';
 return {expected,forecast,...(forecast.status==='deterministic'&&casts===1&&(guide.sources.length>0||guide.recipients.length>0)?{
  guide}:{})};
}
function inspect(node,action,cards){return castPreview(node,action,cards)?.expected??null;}
function randomPreview(node,action,cards,expected){
 const cardFor=cid=>cards?.getCard?.(cid,false),spell=node.hand.find(e=>id(e)===action.entityId);
 const run=recipientIndex=>{
  let primary;
  const forecast=_reqEffectTransition().forecastSpellWithBoardTriggers(node,{kind:'cast-callbacks-only'},action.target,cardFor,spell,
   {cards,projectCastPrimary:(base,stage)=>{primary=_reqSpellSaleResource().projectPrimary(base,stage,action,expected,cards,{recipientIndex});return primary.forecast;}});
  if(forecast.status!=='deterministic'||!forecast.nextState||!primary?.sale)return {expected,forecast};
  return {expected,forecast,primarySale:primary.sale,saleEvents:primary.saleEvents,sideExpected:primary.sideExpected,
   recipientCount:primary.recipientCount,recipientEntityId:primary.recipientEntityId};
 };
 const first=run(0);
 if(!first.primarySale){
  expected.forecastBoundary=expected.forecastBoundary??(first.forecast.reasons||[])[0]??'spell-sale-primary-requires-observation';
  return first;
 }
 const worlds=[first];
 for(let n=1;n<first.recipientCount;n++){
  const world=run(n);
  if(!world.primarySale){
   expected.forecastBoundary=(world.forecast.reasons||[])[0]??'spell-sale-random-recipient-callback-unobserved';
   return {expected,forecast:{status:'observation-boundary',reasons:[expected.forecastBoundary]}};
  }
  worlds.push(world);
 }
 return {...first,worlds};
}
function projectTransfer(draft,expected,{cards,recipientIndex=0}={}){
 if(expected.forecastBoundary)return {status:'observation_boundary',reasons:[expected.forecastBoundary]};
 const random=expected.recipientRule==='random-remaining-friendly',
  recipients=random?draft.board.filter(e=>e.tags.CONTROLLER===expected.context.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'&&!e.tags.DORMANT):null,
  selected=random?recipients[recipientIndex]:null,
  recipient=random?selected:expected.recipient&&draft.board.find(e=>id(e)===expected.recipient.entityId&&e.cardId===expected.recipient.cardId),
  selection=random?{recipientCount:recipients.length,recipientEntityId:recipient?id(recipient):null}:{};
 if(random&&!recipients.length||!random&&!expected.recipient)return {status:'known',events:[],...selection};
 if(random&&expected.sold.damage>0)return {status:'observation_boundary',reasons:['avalanche-wounded-seller-transfer-health-unobserved']};
 if(!recipient)return {status:'observation_boundary',reasons:['avalanche-sale-recipient-no-longer-present'],...selection};
 const effect={kind:'stats',attack:expected.sold.attack,health:expected.sold.health,duration:'permanent'},
  source={id:expected.sourceEntityId,cardId:expected.sourceCardId},cardFor=cid=>cards?.getCard?.(cid,false),
  r=random?require('./hand-keyword-primary').projectNative(draft,effect,id(recipient),source,cardFor,{cards,applyKeyword:false})
   :_reqEffectTransition().forecastTargetedSpell(draft,effect,id(recipient),cardFor,source);
 if(r.status!=='deterministic')return {status:'observation_boundary',reasons:r.reasons,...selection};
 require('./spell-forecast-state').applySpellForecast(draft,r,{sourceEntityId:expected.sourceEntityId});
 return {status:'known',events:r.events,...selection};
}
module.exports={CARD,KINDS,input,inspect,castPreview,applyPreview,projectTransfer,buildCandidates};
