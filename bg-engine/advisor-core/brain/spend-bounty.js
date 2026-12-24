'use strict';
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
// Current gold payment drives source counters. Forecast rewards remain typed
// quantities until fresh, source-attributed entities arrive.
const {isDeepStrictEqual:equal}=require('node:util'),runtime=require('./spell-runtime-context'),
 current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),activity=require('../data/current-activity'),IDS=new Set(['BG33_823','BG33_823_G']);
const integer=n=>Number.isSafeInteger(n)&&n>=0,
 row=e=>({id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE}),
 rows=list=>list.map(row).sort((a,b)=>a.id-b.id),
 key=a=>Object.fromEntries(['kind','entityId','cardId','target','position'].map(k=>[k,a[k]??null])),
 text=gold=>'在你花掉{2}枚铸币后，随机获取'+(gold?'两张':'一张')+'<b>悬赏令</b>。<i>（还剩{0}枚！）</i>',
 rendered=(literal,remaining,threshold)=>literal.replaceAll('{0}',String(remaining)).replaceAll('{2}',String(threshold));
function source(e,ctx,cardFor){
 const c=cardFor?.(e?.cardId),t=e?.tags||{},gold=e?.cardId==='BG33_823_G',literal=text(gold),
  remaining=slots.read(e,1).value,threshold=slots.read(e,3).value,
  printedThreshold=(ctx?.clientBuild??ctx?.game?.clientBuild)===260747?10:9;
 if(!IDS.has(e?.cardId)||c?.id!==e.cardId||c.dbfId!==(gold?122517:122516)||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==literal
  ||[printedThreshold,null,printedThreshold,null,null,null].some((v,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)!==v)
  ||!(current.visible(e)||require('./minion-copy').historyCopySource(e,ctx.playerId))
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||!integer(t.HEALTH)||t.HEALTH<=(t.DAMAGE??0)||!integer(remaining)||remaining<1||!integer(threshold)||threshold<1||remaining>threshold
  ||t.TAG_SCRIPT_DATA_NUM_2!=null&&slots.read(e,2).value!==0||[4,5,6].some(n=>t['TAG_SCRIPT_DATA_NUM_'+n]!=null)
  ||[1,3].some(n=>Object.hasOwn(e,'scriptDataNum'+n)&&e['scriptDataNum'+n]!==t['TAG_SCRIPT_DATA_NUM_'+n])
  ||[t.CARDTEXT,e.cardText].some(s=>s!=null&&s!==literal&&s!==rendered(literal,remaining,threshold)))return null;
 return {entityId:e.id,cardId:e.cardId,owner:ctx.playerId,remaining,threshold,each:gold?2:1};
}
function inspect(ctx,spent,cardFor){
 const candidates=(ctx.board||[]).filter(e=>IDS.has(e.cardId)&&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true),
  all=candidates.map(e=>source(e,ctx,cardFor));
 if(!all.length)return {status:'none',sources:[]};
 if(!integer(spent)||!runtime.stamp(ctx)||all.some(s=>!s)||new Set(all.map(s=>s.entityId)).size!==all.length)
  return {status:'unmodeled',sources:[],reason:'gold-spent-bounty-source-unbound'};
 return {status:'bound',sources:all.map(s=>{const triggers=spent<s.remaining?0:1+Math.floor((spent-s.remaining)/s.threshold);
  return {...s,triggers,after:s.remaining-spent+triggers*s.threshold,quantity:triggers*s.each};})};
}
function applyCounters(draft,sources,spent){
 draft.board=draft.board.map(e=>{const s=sources.find(s=>s.entityId===e.id);if(!s)return e;
  const literal=text(s.each===2),oldRendered=rendered(literal,s.remaining,s.threshold),newRendered=rendered(literal,s.after,s.threshold),
   out={...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:s.after},scriptDataNum1:s.after};
  if(out.tags.CARDTEXT===oldRendered)out.tags.CARDTEXT=newRendered;
  if(out.cardText===oldRendered)out.cardText=newRendered;
  return require('./minion-copy').advanceCopiedParameters(e,out,{1:s.after},{kind:'known-gold-expenditure',
   spent,remainingBefore:s.remaining,remainingAfter:s.after,triggers:s.triggers});});
}
function project(before,draft,candidate,{cards,otherOutput=false}={}){
 const spent=candidate.cost;if(spent===0)return {status:'none'};
 const cardFor=id=>cards?.getCard?.(id,false),bound=inspect(before,spent,cardFor);
 if(bound.status==='none')return bound;
 const unknown=reason=>{draft.flags={...draft.flags,automaticTriggerObservationRequired:{reason,sources:bound.sources}};
  return {status:'observation_boundary',reasons:[reason]};};
 if(bound.status!=='bound')return unknown(bound.reason);
 const paymentJoin=_reqResourcePaymentJoin(),joint=paymentJoin.bound(before,candidate.action,cardFor),
  requested=bound.sources.reduce((n,s)=>n+s.quantity,0),
  sameSources=bound.sources.every(s=>{const projected=source(draft.board.find(e=>e.id===s.entityId),before,cardFor);
   return projected?.cardId===s.cardId&&projected.remaining===s.remaining&&projected.threshold===s.threshold;});
 if(!Number.isFinite(draft.gold)||!sameSources)return unknown('gold-spent-bounty-post-prefix-unbound');
 if(!integer(requested)||bound.sources.some(s=>![s.triggers,s.after,s.quantity].every(integer)))return unknown('gold-spent-count-overflow');
 const expectedBase=()=>({schemaVersion:1,mode:'gold-spent',context:runtime.stamp(before),owner:before.playerId,action:key(candidate.action),
  spent,goldBefore:before.gold,goldAfter:draft.gold,sources:bound.sources,requested,
  handMax:before.handMax,handBefore:rows(before.hand),handAfterBase:rows(paymentJoin.stockBaseHand(draft,joint))});
 // A countdown that has not reached its threshold cannot compete for a
 // hand slot. Its receipt can settle alongside an unrelated primary arrival.
 if(requested===0&&!joint?.allocations){
  applyCounters(draft,bound.sources,spent);
  return {status:'known',expected:{...expectedBase(),counterOnly:true,arrivals:0,burned:0,scope:'current gold spend and source countdown only'}};
 }
 const peerIds=new Set(joint?.chestSources.map(s=>s.entityId)||[]);
 const competing=(before.board||[]).some(e=>!IDS.has(e.cardId)&&!peerIds.has(e.id)&&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true
  &&/在你花掉|在你花费|每当你花掉/.test(cardFor(e.cardId)?.text||''));
 const flags=draft.flags||{},other=['tripleObservationRequired','gemPayoutObservationRequired','knownSpellPayoutObservationRequired',
  'aberrationPayoutObservationRequired','bountyPayoutObservationRequired','minionAcquisitionReceiptRequired','conditionedOpportunityObservationRequired',
  'discardTrinketObservationRequired','handOrderObservationRequired'].some(k=>flags[k]
   &&!(joint?.scope==='stock-primary'&&k==='tripleObservationRequired')
   &&!(k==='conditionedOpportunityObservationRequired'&&_reqResourcePaymentJoin().admitsHeroArrivalOpportunity(draft,joint))
   &&!(joint?.scope==='known-primary'&&['gemPayoutObservationRequired','knownSpellPayoutObservationRequired'].includes(k)));
 const projectedHeld=e=>require('./planning-state').isGeneratedProjection(e)
  ||_reqResourcePaymentJoin().stockProjected(draft,e,joint);
 if(competing||other||otherOutput||draft.hand.some(e=>e.projectionOnly&&!projectedHeld(e)))return unknown('gold-spent-other-output-requires-observation');
 const handBound=list=>Array.isArray(list)&&new Set(list.map(e=>e?.id)).size===list.length&&list.every(e=>(integer(e?.id)&&e.id>0
  ||projectedHeld(e))
  &&typeof e.cardId==='string'&&!!e.cardId&&e.tags?.CONTROLLER===before.playerId&&e.tags.ZONE==='HAND'
  &&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE));
 if(!integer(before.handMax)||!before.handMax||draft.hand.length>before.handMax
  ||!handBound(before.hand)||!handBound(draft.hand)
  ||!require('./bounty-supply').familyBound(cardFor))
  return unknown('gold-spent-bounty-post-prefix-unbound');
 const selected=_reqResourcePaymentJoin().projectionAllocation(joint,candidate),
  reserved=joint?_reqResourcePaymentJoin().primaryReserved(draft):0,
  arrivals=joint?.allocations
   ?selected?.bountyCount??Math.min(...joint.allocations.map(a=>a.bountyCount)):Math.min(requested,before.handMax-draft.hand.length-reserved),
  expected={...expectedBase(),arrivals,burned:requested-arrivals,
   ...(['payment-only','known-primary','stock-primary'].includes(joint?.scope)||joint?.allocations?{paymentJoin:joint}:{}),
   scope:'current gross-gold-spend counters and typed quantity; independent fresh arrivals and later use require observation'};
 // Payment-versus-acquisition/consumption ordering is not in the printed
 // rule. Only price an exact quota when either ordering has the same result.
 const beforeCapacity=Math.max(0,before.handMax-before.hand.length-reserved);
 if(!joint?.allocations&&Math.min(requested,beforeCapacity)!==arrivals)
  return {status:'unsupported',reasons:['gold-spent-hand-order-requires-observation']};
 applyCounters(draft,bound.sources,spent);
 if(arrivals||joint?.allocations)draft.flags={...draft.flags,bountyPayoutObservationRequired:{expected}};
 return {status:arrivals||joint?.allocations?'observation_boundary':'known',expected};
}
function pendingBound(ctx,e,cardFor){
 return e?.mode==='gold-spent'&&equal(e.context,runtime.stamp(ctx))&&e.owner===ctx.playerId&&integer(e.arrivals)
  &&equal(rows(_reqResourcePaymentJoin().stockBaseHand(ctx,e.paymentJoin)),e.handAfterBase.filter(r=>!ctx.flags?.chestPayoutObservationRequired?.expected?.oldOpened
    ||r.id!==ctx.flags.chestPayoutObservationRequired.expected.chestBefore?.entityId))&&e.sources.every(s=>{
   const r=source(ctx.board.find(e=>e.id===s.entityId),ctx,cardFor);return r&&r.cardId===s.cardId&&r.remaining===s.after&&r.threshold===s.threshold&&r.each===s.each;
  });
}
function arrivalCount(before,draft,candidate,cards){
 const e=draft.flags?.bountyPayoutObservationRequired?.expected,cardFor=id=>cards?.getCard?.(id,false);
 return e?.mode==='gold-spent'&&candidate.cost===e.spent&&equal(inspect(before,e.spent,cardFor).sources,e.sources)
  &&pendingBound(draft,e,cardFor)?e.arrivals:0;
}
const { buyCost } = require('./shop-pricing');
function actualCost(state,action,cardFor){
 const raw=state.entities.get(action.entityId),e=raw&&(state.currentEntity?.(raw)??raw);
 if(action.kind==='buy')return buyCost(state,action,{cardFor});
 if(action.kind==='activate')return require('../data/activated-effects').activationRuntime(e)?.cost??null;
 return e&&current.currentTag(e,'COST')&&integer(e.tags.COST)?e.tags.COST:null;
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=action.spendBountyExpected;
 return !!ctx&&e?.mode==='gold-spent'&&equal(e.action,key(action))&&equal(e.context,runtime.stamp(ctx))&&e.owner===ctx.playerId
  &&ctx.gold===e.goldBefore&&ctx.handMax===e.handMax&&actualCost(state,action,cardFor)===e.spent
  &&equal(rows(ctx.hand),e.handBefore)&&equal(inspect(ctx,e.spent,cardFor).sources,e.sources)
  &&(!e.paymentJoin||!!_reqResourcePaymentJoin().bound(ctx,action,cardFor)
    &&(['known-primary','stock-primary'].includes(e.paymentJoin.scope)
      ?(!action.spendChestExpected||equal(e.paymentJoin,action.spendChestExpected.paymentJoin))
      :equal(e.paymentJoin,e.paymentJoin.scope==='consume-capacity'?action.consumeActivationExpected?.paymentJoin:action.spendChestExpected?.paymentJoin)));
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=action.spendBountyExpected,all=[...state.entities.values()];
 return {context:runtime.observedStamp(state),watermark:state.parser.lineNumber,existingIds:all.map(e=>e.id),
  validBefore:validateAction(state,action,cardFor),handMax:ctx?.handMax,
  sources:ctx?e.sources.map(s=>source(ctx.board.find(e=>e.id===s.entityId),ctx,cardFor)):[],
  hand:all.filter(r=>r.tags.CONTROLLER===e.owner&&r.tags.ZONE==='HAND').map(r=>({...structuredClone(r),
   bountyBound:require('./bounty-supply').bountyBound(r,cardFor),
   ...(e.action.kind==='buy'&&e.action.entityId===r.id
    &&require('./spell-trigger-source').spellTriggerSource(r,cardFor)==='tavern'?{boughtTavernSpell:true}:{})}))};
}
function verify(action,before,after){
 if(!action.spendBountyExpected?.counterOnly){
  const join=_reqResourcePaymentJoin();
  action=join.resolve(action,before,after);if(!action)return false;
  const joined=join.views(action,before,after,'bounty');if(!joined)return false;
  ({before,after}=joined);
 }
 const e=action.spendBountyExpected,p=before?.spendBountyProof,q=after?.spendBountyProof;
 if(e?.mode!=='gold-spent'||!p?.validBefore||!q||!equal(e.action,key(action))||!equal(p.context,q.context)
  ||!runtime.receiptMatches(e.context,before,after,{required:true})||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark
  ||p.handMax!==e.handMax||q.handMax!==e.handMax||before.gold!==e.goldBefore||after.gold!==e.goldAfter||!equal(rows(p.hand),e.handBefore)
  ||e.sources.some((s,i)=>{const r=q.sources[i];return !r||r.entityId!==s.entityId||r.cardId!==s.cardId||r.owner!==s.owner
   ||r.remaining!==s.after||r.threshold!==s.threshold||r.each!==s.each;}))return false;
 if(e.counterOnly)return e.requested===0&&e.arrivals===0&&e.burned===0
  &&!q.hand.some(r=>r.bountyBound&&!p.existingIds.includes(r.id)&&e.sources.some(s=>s.entityId===r.tags.CREATOR));
 const survivors=e.handAfterBase.filter(r=>r.id!==_reqResourcePaymentJoin().openedId(action)),
  baseIds=survivors.map(r=>r.id),added=q.hand.filter(r=>!baseIds.includes(r.id));
 if(q.hand.length!==survivors.length+e.arrivals||added.length!==e.arrivals||new Set(q.hand.map(r=>r.id)).size!==q.hand.length
  ||survivors.some(r=>{
   const raw=q.hand.find(n=>n.id===r.id);if(!raw)return true;
   const observed=row(raw);
   if(equal(observed,r))return false;
   // The same bought tavern spell is represented as SPELL when it enters
   // the client's hand. This alias never substitutes for a bounty arrival.
   return !(raw.boughtTavernSpell&&observed.cardType==='SPELL'&&r.cardType==='BATTLEGROUND_SPELL'
    &&equal({...observed,cardType:'BATTLEGROUND_SPELL'},r));
  }))return false;
 const received=new Map();
 return added.every(r=>{const t=r.tags,s=r.tagSnapshot,producer=e.sources.find(x=>x.entityId===t.CREATOR),n=(received.get(t.CREATOR)||0)+1;
  received.set(t.CREATOR,n);return !!producer&&n<=producer.quantity&&!p.existingIds.includes(r.id)&&r.bountyBound&&integer(r.id)&&r.id>0
   &&['SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE)&&t.CONTROLLER===e.owner&&t.ZONE==='HAND'
   &&s?.complete===true&&s.channel==='PowerTaskList'&&s.line>p.watermark&&!Object.hasOwn(s,'hiddenAt')
   &&['CONTROLLER','ZONE','CARDTYPE','CREATOR','BACON_BOUNTY'].every(k=>current.currentTag(r,k)&&r.tagSources?.[k]?.channel==='PowerTaskList'
    &&r.tagSources[k].line>p.watermark&&r.tagSources[k].line<=q.watermark);});
}
module.exports={IDS,inspect,project,pendingBound,arrivalCount,validateAction,capture,verify,actualCost,actionIdentity:key};
