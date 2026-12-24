'use strict';
const _reqDataBranchTemplate = () => require('../data/branch-template');
const _reqHealthPurchase = () => require('./health-purchase');
const _reqValueLedger = () => require('./value-ledger');

// Shared purchase-trigger effects. Values are conditional opportunities: the
// real recipient, gold and any other callbacks are read again after buying.
const facts=require('../data/card-catalog.json').records,visible=require('../data/current-visible-state'),
 runtime=require('./spell-runtime-context'),equal=require('node:util').isDeepStrictEqual,
 id=e=>e?.id??e?.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0,
 plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
const RULES=Object.freeze({
 BG30_MagicItem_414:{kind:'growth',attack:2,health:1},
 BG30_MagicItem_414t:{kind:'growth',attack:4,health:4},
 BG36_MagicItem_609:{kind:'coin'},
});
function definition(cardId,get){
 const f=facts[cardId],c=get(cardId);return !!RULES[cardId]&&f?.status==='resolved'&&c?.id===cardId
  &&c.dbfId===f.identity.dbfId&&c.type==='Battleground_trinket'&&c.set==='Battlegrounds'
  &&plain(c.text)===plain(f.printed.templateText??f.printed.text);
}
function source(e,ctx,get){
 const rule=RULES[e?.cardId],t=e?.tags||{};
 if(!rule||!definition(e.cardId,get)||!visible.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||t.CONTROLLER!==ctx.playerId)return null;
 if(rule.kind==='growth'){
  if(t.CARDTEXT!=null&&(!visible.currentTag(e,'CARDTEXT')||plain(t.CARDTEXT)!==plain(facts[e.cardId].printed.templateText)))return null;
  return {entityId:id(e),cardId:e.cardId,...rule};
 }
 // A single rendered branch is an observation. The full export and an
 // unbound USE_ALTERNATE_CARD_TEXT tag are not evidence of a branch.
 const amount=require('../data/current-script-slots').read(e,1).value,
  template=facts[e.cardId].printed.templateText,
  r=visible.currentTag(e,'CARDTEXT')&&_reqDataBranchTemplate().resolveRendering(template,t.CARDTEXT,t),
  branches=_reqDataBranchTemplate().split(template).branches,
  branch=r?.branch===branches[0]?'minion':r?.branch===branches[1]?'tavern-spell':null;
 if(!integer(amount)||!branch)return null;
 return {entityId:id(e),cardId:e.cardId,kind:'coin',amount,branch};
}
function boughtKind(e,get){
 if(e?.tags?.CARDTYPE==='MINION')return 'minion';
 return require('./spell-trigger-source').spellTriggerSource(e,get)==='tavern'?'tavern-spell':'other';
}
function boardRows(ctx,cards){
 const get=cid=>cards?.getCard?.(cid,false),value=require('./board-value').observedBodyValue;
 const board=ctx.board||[];
 if(board.length>7||new Set(board.map(id)).size!==board.length)return null;
 const rows=[];
 for(const e of board){
  if(!visible.visible(e,{types:['MINION'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
   ||e.tags.DORMANT||value(e,{cards})==null||get(e.cardId)?.type!=='Minion')return null;
  rows.push({entityId:id(e),cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH});
 }
 return rows;
}
function growthValue(ctx,rule,cards){
 const board=ctx.board||[],rows=boardRows(ctx,cards);if(!rows||!rows.length)return 0;
 const body=require('./board-value').observedBodyValue,context={...ctx,cards},
  gain=(e,count)=>body({...e,tags:{...e.tags,ATK:e.tags.ATK+count*rule.attack,HEALTH:e.tags.HEALTH+count*rule.health}},context)-body(e,context),
  one=board.map(e=>gain(e,1)).sort((a,b)=>a-b);
 if(one.some(n=>!Number.isFinite(n)))return 0;
 // The exact random selection rule is not known; include a possible repeat
 // and price the least valuable current recipient outcome, not a fake buff.
 const lower=board.length===1?one[0]:Math.min(one[0]+one[1],...board.map(e=>gain(e,2)));
 return Math.max(0,Math.min(.8,lower));
}
function inspect(ctx,action,cards,cost){
 if(action?.kind!=='buy')return {status:'none'};
 const raw=(ctx.trinkets||[]).filter(e=>RULES[e.cardId]);if(!raw.length)return {status:'none'};
 const context=runtime.stamp(ctx),get=cid=>cards?.getCard?.(cid,false),
  bought=(ctx.shop||[]).find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  unmodeled=reason=>({schema:'purchase-trinket-outcomes/v1',status:'unmodeled',context,cost,
   currency:bought?_reqHealthPurchase().currency(bought):null,reason});
 if(!context||!bought||bought.tags?.ZONE!=='PLAY'||bought.tags.CONTROLLER!==ctx.botPlayerId
  ||!integer(cost)||new Set(raw.map(id)).size!==raw.length)return unmodeled('current-purchase-or-source-unobserved');
 const sources=raw.map(e=>source(e,ctx,get));
 // Preserve known sources even when one unrelated source lacks its branch.
 const unknown=raw.filter((_,i)=>!sources[i]).map(e=>({entityId:id(e),cardId:e.cardId,reason:'source-or-current-branch-unobserved'}));
 const kind=boughtKind(bought,get),currency=_reqHealthPurchase().currency(bought),
  bound=sources.filter(Boolean).map(s=>({...s,triggered:s.kind==='growth'||s.branch===kind})),
  rows=boardRows(ctx,cards);
 if(!bound.length)return unmodeled('source-or-current-branch-unobserved');
 return {schema:'purchase-trinket-outcomes/v1',status:'bound',context,purchasedEntityId:action.entityId,
  purchasedCardId:action.cardId,purchaseKind:kind,currency,cost,goldBefore:ctx.gold,sources:bound,unknown,board:rows,
  scope:'observed-purchase-prefix; random-stats-and-coin-require-observation'};
}
function decorate(candidate,ctx,cards){
 if(candidate.action?.kind!=='buy'||!(ctx.trinkets||[]).some(e=>RULES[e.cardId]))return candidate;
 const previous=candidate.actionForState,terminal=candidate.terminalForState,at=(node,options)=>previous?previous(node,options):candidate.action,
  bind=(node,options)=>{const action=at(node,options);if(!action)return null;const expected=inspect(node,action,cards,candidate.cost);
   return expected.status==='none'?action:{...action,purchaseOutcomeExpected:expected};};
 return {...candidate,action:bind(ctx)||candidate.action,actionForState:bind,
  terminalForState:node=>{const action=at(node),e=action&&inspect(node,action,cards,candidate.cost);
   return !!(terminal?terminal(node):candidate.terminal)||!!e&&e.status!=='none'
    &&(e.status!=='bound'||e.unknown.length>0||e.sources.some(s=>s.triggered));}};
}
function pendingEntries(before,candidate,cards){
 const e=inspect(before,candidate.action,cards,candidate.cost);if(e.status!=='bound')return [];
 return e.sources.filter(s=>s.triggered).map(s=>{
  const value=s.kind==='growth'?growthValue(before,s,cards):_reqValueLedger().goldUtility(s.amount);
  return {...e.context,kind:s.kind==='growth'?'purchase-trinket-growth-option':'purchase-trinket-coin-option',
   sourceEntityId:s.entityId,sourceCardId:s.cardId,value,currentGoldGain:0,pendingCount:0,expected:e,
   actualGainConfirmed:false,basis:s.kind==='growth'?'current-body lower-outcome heuristic; random selection not observed'
    :'current branch coin value; not current or spendable gold',
   conditions:['observe-purchase','observe-recipient-or-coin','replan-from-real-state']};
 }).filter(e=>e.value>0);
}
function purchasePresent(ctx,e){
 const triple=ctx.flags?.tripleRewardProjection,
  purchased=ctx.hand?.some(x=>id(x)===e?.purchasedEntityId&&x.cardId===e?.purchasedCardId
   &&x.tags.CONTROLLER===ctx.playerId&&x.tags.ZONE==='HAND'),
  merged=triple?.stage==='acquisition'&&triple.expected?.source?.id===e?.purchasedEntityId
   &&triple.expected.source.cardId===e?.purchasedCardId
   &&ctx.hand?.some(x=>x.id===triple.goldenId&&x.cardId===triple.expected.goldenCardId
    &&x.projectionOnly===true&&x.tags.CONTROLLER===ctx.playerId&&x.tags.ZONE==='HAND');
 return !!(purchased||merged);
}
function pendingBound(ctx,entry,cards){
 const e=entry.expected,s=e?.sources?.find(s=>s.entityId===entry.sourceEntityId&&s.cardId===entry.sourceCardId),
  get=cid=>cards?.getCard?.(cid,false),raw=(ctx.trinkets||[]).find(t=>id(t)===s?.entityId),actual=raw&&source(raw,ctx,get);
 if(e?.status!=='bound'||!s?.triggered||!equal(runtime.stamp(ctx),e.context)||!equal(actual,(({triggered,...v})=>v)(s))
  ||!purchasePresent(ctx,e))return false;
 if(s.kind==='coin')return entry.value===_reqValueLedger().goldUtility(s.amount);
 return equal(boardRows(ctx,cards),e.board)&&entry.value===growthValue(ctx,s,cards);
}
function selectionValue(cardId,ctx,choice,get){
 const rule=RULES[cardId];if(!rule)return undefined;
 if(!definition(cardId,get))return null;
 if(rule.kind==='coin'){
  const profile=(value=0,extra={})=>({requiredCapabilities:[],immediate:{economy:value},
   source:'current-purchase-coin:'+cardId,reason:'比较当前分支和可支付购买的条件返币',
   purchaseCoinOption:{value,actualGainConfirmed:false,...extra},
   unknown:['selection-and-purchase-not-yet-observed','future-branch-and-refund-require-observation']});
  if((ctx.trinkets||[]).some(e=>e.cardId===cardId))return profile();
  const tags=choice?.tags||{},amount=tags.TAG_SCRIPT_DATA_NUM_1??choice?.scriptDataNum1,
   template=facts[cardId].printed.templateText,branches=_reqDataBranchTemplate().split(template).branches,
   rendered=typeof tags.CARDTEXT==='string'&&_reqDataBranchTemplate().resolveRendering(template,tags.CARDTEXT,tags),
   branch=rendered?.branch===branches[0]?'minion':rendered?.branch===branches[1]?'tavern-spell':null,
   quote=require('./offered-power-state').trinketCost(choice,ctx,get(cardId)),
   cost=tags.COST??choice?.cost??ctx.costs?.[cardId]??quote?.value;
  if(!integer(amount)||!branch||!integer(cost)||!integer(ctx.gold)||ctx.gold<cost
    ||!Array.isArray(ctx.hand)||!integer(ctx.handMax)||ctx.hand.length>=ctx.handMax
    ||!ctx.brain?.purchaseAssessment)return profile(0,{reason:'current-branch-amount-or-purchase-unobserved'});
  const budget=ctx.gold-cost;let best=null;
  for(const e of ctx.shop||[]){
   if(e.tags?.ZONE!=='PLAY'||e.tags.CONTROLLER!==ctx.botPlayerId||boughtKind(e,get)!==branch)continue;
   const payment=_reqHealthPurchase().selectionQuote(e,ctx,{cardFor:get,goldBudget:budget});
   if(!payment.known||!payment.allowed)continue;
   let assessment;try{assessment=ctx.brain.purchaseAssessment(e,{...ctx,gold:budget},payment.goldCost);}catch{continue;}
   if(assessment?.worth!==true)continue;
   const after=budget-payment.goldCost,
    refund=require('./tempo-plan').goldAfterUpgrade(budget,payment.goldCost,amount,ctx.goldCap),
    value=Math.max(0,_reqValueLedger().goldUtility(refund)-_reqValueLedger().goldUtility(after));
   if(!best||value>best.value)best={value,entityId:id(e),branch,amount,currency:payment.currency};
  }
  return best?profile(best.value,best):profile(0,{branch,amount});
 }
 const cards=ctx.brain?.cards||{getCard:get},profile=(value,deployId=null)=>({requiredCapabilities:[],immediate:{tempo:value},
  source:'current-purchase-growth:'+cardId,reason:'比较当前可支付购买对现有随从的条件成长',
  purchaseGrowthOption:{value,requiredHeldDeploymentId:deployId,actualGainConfirmed:false},
  unknown:['purchase-and-random-recipients-not-observed','other-purchase-callback-order-unobserved',
   ...(deployId!=null?['held-deployment-and-callbacks-require-observation']:[])]});
 if((ctx.trinkets||[]).some(e=>e.cardId===cardId))return profile(0);
 const quote=require('./offered-power-state').trinketCost(choice,ctx,get(cardId)),
  cost=choice?.tags?.COST??choice?.cost??ctx.costs?.[cardId]??quote?.value;
 if(!integer(cost)||!integer(ctx.gold)||!Array.isArray(ctx.hand)||!integer(ctx.handMax)
  ||ctx.hand.length>ctx.handMax||ctx.gold<cost||!ctx.brain?.purchaseAssessment)return profile(0);
 const contexts=ctx.hand.length<ctx.handMax?[{state:ctx,deployId:null}]:
  Array.isArray(ctx.board)&&integer(ctx.boardMax)&&ctx.board.length<ctx.boardMax
   ?ctx.hand.filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.ZONE==='HAND'&&e.tags.CONTROLLER===ctx.playerId
     &&integer(id(e))&&get(e.cardId)?.type==='Minion'&&integer(e.tags.ATK)&&integer(e.tags.HEALTH)&&e.tags.HEALTH>0)
    .map(e=>({state:{...ctx,hand:ctx.hand.filter(x=>id(x)!==id(e)),
      board:[...ctx.board,{...e,tags:{...e.tags,ZONE:'PLAY',ZONE_POSITION:ctx.board.length+1}}]},deployId:id(e)}))
   :[];
 let best={value:0,deployId:null};
 for(const {state,deployId} of contexts){
 const affordable=(state.shop||[]).some(e=>{
  if(e.tags?.ZONE!=='PLAY'||e.tags.CONTROLLER!==ctx.botPlayerId
   ||!['minion','tavern-spell'].includes(boughtKind(e,get)))return false;
  const payment=_reqHealthPurchase().selectionQuote(e,state,{cardFor:get,goldBudget:ctx.gold-cost});
  if(!payment.known||!payment.allowed)return false;
  try{return ctx.brain.purchaseAssessment(e,{...state,gold:ctx.gold-cost},payment.goldCost)?.worth===true;}catch{return false;}
 });
 const value=affordable?growthValue(state,rule,cards):0;
 if(value>best.value)best={value,deployId};
 }
 return profile(best.value,best.deployId);
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),get=cid=>cardFor(cid);
 return {context:ctx&&runtime.stamp(ctx),expected:ctx&&inspect(ctx,action,{getCard:get},action.purchaseOutcomeExpected?.cost),
  gold:ctx?.gold,board:(ctx?.board||[]).map(e=>({entityId:id(e),cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH})),
  sources:(ctx?.trinkets||[]).filter(e=>RULES[e.cardId]).map(e=>source(e,ctx,get))};
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),expected=ctx&&inspect(ctx,action,{getCard:cardFor},action.purchaseOutcomeExpected?.cost),
  rawBuyer=state.entities.get(action.buyerId),rawPurchased=state.entities.get(action.entityId),
  buyer=rawBuyer&&(state.currentEntity?.(rawBuyer)??rawBuyer),purchased=rawPurchased&&(state.currentEntity?.(rawPurchased)??rawPurchased),
  cost=expected?.purchaseKind==='tavern-spell'?purchased?.tags?.COST:buyer?.tags?.COST;
 if(!expected||!equal(expected,action.purchaseOutcomeExpected))return false;
 if(expected.currency==='health')return expected.cost===0&&action.healthPurchaseExpected?.goldCost===0;
 return expected.currency==='gold'&&(!integer(cost)||cost===expected.cost);
}
function receipt(action,before,after){
 const e=action.purchaseOutcomeExpected,a=before?.purchaseOutcomeProof,b=after?.purchaseOutcomeProof;
 if(e?.status!=='bound'||!equal(a?.expected,e)||!equal(a.context,e.context)||!equal(b?.context,e.context))
  return {status:'unobserved',actualGainConfirmed:false};
 const changes=(b.board||[]).flatMap(row=>{const prior=(a.board||[]).find(x=>x.entityId===row.entityId&&x.cardId===row.cardId);
  return prior?[{entityId:row.entityId,attack:row.attack-prior.attack,health:row.health-prior.health}]:[];}),
  coins=e.sources.filter(s=>s.kind==='coin'&&s.triggered),
  amount=coins.reduce((n,s)=>n+s.amount,0),
  balanceChange=integer(a.gold)&&integer(b.gold)?b.gold-a.gold+e.cost:null;
 return {status:'purchase-effects-observed-without-source-attribution',changes,balanceChange,
  coinBranchAdvanced:coins.length>0&&coins.every(s=>b.sources?.some(next=>next?.entityId===s.entityId
   &&next.cardId===s.cardId&&next.branch===(s.branch==='minion'?'tavern-spell':'minion'))),
  coinBalanceConsistent:amount>0&&balanceChange!=null&&balanceChange>=amount,
  actualGainConfirmed:false,attribution:'unproven-without-trigger-event'};
}
module.exports={RULES,inspect,decorate,pendingEntries,pendingBound,purchasePresent,selectionValue,capture,validateAction,receipt};
