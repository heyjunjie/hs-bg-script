'use strict';
const { isDeepStrictEqual }=require('node:util');
// Positively observed purchase resources. This models the purchased
// body's base stats, not every coin-spend or global trigger on the board.
const SCOPE='observed-purchased-minion-base-stats';
const RULES={BG34_950:{multiplier:2,text:'在你购买一个随从后，使其获得+{0}/+{1}并使其属性值翻倍。<i>（每回合一次。）</i>'},
 BG34_950_G:{multiplier:3,text:'在你购买一个随从后，使其获得+{0}/+{1}并使其属性值变为三倍。<i>（每回合一次。）</i>'}};
const QUEST_RULES={BG24_Reward_306:{multiplier:1,dbfId:89650,
 text:'在你购买一个随从后，使其获得+{0}/+{1}并提升此效果。'}};
const ruleFor=id=>RULES[id]??QUEST_RULES[id];
const slab=()=>require('./season15/slab-purchase');
const stat=n=>Number.isSafeInteger(n)&&n>=0;
const sourcesOf=e=>e?.sources??[e?.source];
function purchaseResults(sources,purchase,controller,copyExpected=null,transferSources=[],{limit=Infinity}={}){
 // Group identical current transforms, preserving asymmetric axes and every
 // distinct ordering. Copy callbacks can read before/between/after them.
 const grouped=new Map(),worlds=new Map();
 for(const s of sources){const key=JSON.stringify([s.multiplier,s.attackBuff,s.healthBuff]);
  if(grouped.has(key))grouped.get(key).count++;else grouped.set(key,{...s,count:1});}
 const groups=[...grouped.values()];let exhausted=false;
 const visit=(left,attack,health,prefixes)=>{
  if(exhausted)return;
  if(!left){
   const emit=gains=>{
    const transfer=(i,reads)=>{
     if(exhausted)return;
     if(i===transferSources.length){
      const world={controller,attack,health,...(copyExpected?{copyGains:gains}:{}),...(reads.length?{transferReads:reads}:{})},key=JSON.stringify(world);
      if(!worlds.has(key)&&worlds.size>=limit){exhausted=true;return;}worlds.set(key,world);return;
     }
     for(const p of prefixes)transfer(i+1,[...reads,{entityId:transferSources[i].entityId,attack:p.attack,health:p.health}]);
    };transfer(0,[]);
   };
   if(!copyExpected){emit([]);return;}
   const copies=(i,gains)=>{
    if(exhausted)return;
    if(i===copyExpected.sources.length){emit(gains);return;}
    const s=copyExpected.sources[i];for(const p of prefixes)copies(i+1,[...gains,{entityId:s.entityId,attack:p.attack*s.multiplier,health:p.health*s.multiplier}]);
   };copies(0,[]);return;
  }
  for(const g of groups)if(g.count){
   g.count--;const a=(attack+g.attackBuff)*g.multiplier,h=(health+g.healthBuff)*g.multiplier;
   visit(left-1,a,h,copyExpected||transferSources.length?[...prefixes,{attack:a,health:h}]:prefixes);g.count++;
  }
 };
 visit(sources.length,purchase.attack,purchase.health,[{attack:purchase.attack,health:purchase.health}]);
 return exhausted?null:[...worlds.values()].sort((a,b)=>a.attack-b.attack||a.health-b.health||(a.copyGains||[])
  .reduce((d,g,i)=>d||g.attack-b.copyGains[i].attack||g.health-b.copyGains[i].health,0));
}
function validExpected(e){
 const s=e?.source,p=e?.purchase,r=e?.result,sources=sourcesOf(e);
 return e?.schemaVersion===1&&e.scope===SCOPE&&!!s&&Array.isArray(sources)&&sources.length>0&&sources.every(Boolean)
  &&['id','cardId','controller','attackBuff','healthBuff','remaining','multiplier'].every(k=>s?.[k]===sources[0]?.[k])
  &&new Set(sources.map(s=>s.id)).size===sources.length&&sources.filter(s=>RULES[s.cardId]).length<=7
  &&sources.every(x=>ruleFor(x.cardId)&&x.remaining===(QUEST_RULES[x.cardId]?null:1)&&stat(x.attackBuff)&&stat(x.healthBuff)
    &&x.multiplier===ruleFor(x.cardId).multiplier&&Number.isInteger(x.id)&&x.controller===s.controller)
  &&Number.isInteger(s.controller)&&Number.isInteger(p?.id)
  &&!!p.cardId&&Number.isInteger(p.shopController)&&p.shopController!==s.controller
  &&stat(p.attack)&&stat(p.health)&&p.health>0&&stat(e.goldCost)
  &&r?.controller===s.controller&&stat(r.attack)&&stat(r.health)
  &&(()=>{const results=purchaseResults(sources,p,s.controller,e.copyExpected);
   return isDeepStrictEqual(r,results[0])&&(results.length===1?!e.outcomes:
    e.selection==='admissible-not-probabilistic'&&isDeepStrictEqual(e.outcomes,results));})();
}
function sourceMatches(unit,s){
 const t=unit?.tags,quest=QUEST_RULES[s?.cardId];
 return unit?.id===s?.id&&unit.cardId===s.cardId&&t?.CARDTYPE===(quest?'BATTLEGROUND_QUEST_REWARD':'MINION')
  &&t.CONTROLLER===s.controller&&t.ZONE==='PLAY'&&!t.SILENCED&&!t.DORMANT
  &&t.TAG_SCRIPT_DATA_NUM_1===s.attackBuff&&t.TAG_SCRIPT_DATA_NUM_2===s.healthBuff
  &&(quest||t.TAG_SCRIPT_DATA_NUM_3===1&&stat(t.HEALTH)&&t.HEALTH>0);
}
function purchaseExpectation({board,shop,questRewardEntities=[],flags={},playerId,botPlayerId,cardFor,entityId,goldCost,enabled=true,turn,clientBuild,mode,slabPurchaseMarks}){
 if(!enabled||flags.purchaseGrowthObservationRequired
  ||!Number.isInteger(playerId)||!Number.isInteger(botPlayerId))return null;
 const currentSlab=clientBuild===slab().build&&mode==='solo',slabSources=currentSlab?slab().available({turn,flags},slabPurchaseMarks):[];
 if(slabSources.length>1)return null;
 const owned=currentSlab?[]:(board||[]).filter(e=>RULES[e.cardId]&&e.tags?.CARDTYPE==='MINION'
  &&e.tags.ZONE==='PLAY'&&!e.tags.SILENCED&&!e.tags.DORMANT);
 if(owned.some(e=>![0,1].includes(e.tags.TAG_SCRIPT_DATA_NUM_3)))return null;
 const minions=owned.filter(e=>e.tags.TAG_SCRIPT_DATA_NUM_3===1);
 const rewards=questRewardEntities.filter(e=>QUEST_RULES[e.cardId]&&e.tags?.CONTROLLER===playerId
  &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='BATTLEGROUND_QUEST_REWARD'&&!e.tags.SILENCED&&!e.tags.DORMANT);
 const active=[...minions,...rewards].sort((a,b)=>a.id-b.id);
 // Spent copies do not participate. Mixed forms retain all possible orders;
 // actual follow-up input rebinds to the purchased body's real receipt.
 if(!active.length&&!slabSources.length||minions.length>7)return null;
 const bought=(shop||[]).find(e=>e.id===entityId),t=bought?.tags;
 if(active.some(e=>{const card=cardFor(e.cardId),quest=QUEST_RULES[e.cardId],baseline=quest?2:20;
  return card?.text!==ruleFor(e.cardId).text||card.tags?.TAG_SCRIPT_DATA_NUM_1!==baseline
   ||card.tags?.TAG_SCRIPT_DATA_NUM_2!==baseline||(quest?card.id!==e.cardId||card.dbfId!==quest.dbfId
    ||String(card.type).toUpperCase()!=='BATTLEGROUND_QUEST_REWARD':card.tags?.TAG_SCRIPT_DATA_NUM_3!==1);})
  ||t?.CARDTYPE!=='MINION'||t.ZONE!=='PLAY'||t.CONTROLLER!==botPlayerId
  ||!stat(t.ATK)||!stat(t.HEALTH)||t.HEALTH===0||t.DORMANT)return null;
 const sources=[...active.map(source=>({id:source.id,cardId:source.cardId,controller:playerId,attackBuff:source.tags.TAG_SCRIPT_DATA_NUM_1,healthBuff:source.tags.TAG_SCRIPT_DATA_NUM_2,
  remaining:QUEST_RULES[source.cardId]?null:1,multiplier:ruleFor(source.cardId).multiplier})),...slabSources].sort((a,b)=>a.id-b.id);
 const purchase={id:bought.id,cardId:bought.cardId,shopController:botPlayerId,attack:t.ATK,health:t.HEALTH},
  copyExpected=flags.nextPurchaseStats?require('./activation-model').purchaseCopyExpectation(
   {board,shop,flags,playerId,botPlayerId},entityId,cardFor):null;
 if(flags.nextPurchaseStats&&!copyExpected)return null;
 const results=purchaseResults(sources,purchase,playerId,copyExpected);
 const expected={schemaVersion:1,scope:SCOPE,
  source:sources[0],...(sources.length>1?{sources}:{}),
  purchase,result:results[0],...(copyExpected?{copyExpected,orderScope:'all-serial-copy-read-points; native-priority-unobserved'}:{}),
  ...(results.length>1?{selection:'admissible-not-probabilistic',outcomes:results}:{}),goldCost};
 return validExpected(expected)&&sources.every(s=>s.slab||sourceMatches(active.find(e=>e.id===s.id),s))?expected:null;
}
function projectedPurchase(entity,expected){
 return {...entity,tags:{...entity.tags,CONTROLLER:expected.result.controller,ZONE:'HAND',
  ATK:expected.result.attack,HEALTH:expected.result.health}};
}
function retentionPrior(source,{playerId,health,survivalTurns,cardFor,enabled=true}){
 const rule=RULES[source?.cardId],t=source?.tags,card=rule&&cardFor(source.cardId);
 if(!enabled||!rule||!Number.isFinite(health)||health<=20
  ||Number.isFinite(survivalTurns)&&survivalTurns<2||card?.text!==rule.text
  ||card.tags?.TAG_SCRIPT_DATA_NUM_1!==20||card.tags?.TAG_SCRIPT_DATA_NUM_2!==20
  ||!stat(t?.TAG_SCRIPT_DATA_NUM_1)||!stat(t?.TAG_SCRIPT_DATA_NUM_2)
  ||![0,1].includes(t?.TAG_SCRIPT_DATA_NUM_3)||!sourceMatches({...source,tags:{...t,TAG_SCRIPT_DATA_NUM_3:1}},
   {id:source.id,cardId:source.cardId,controller:playerId,attackBuff:t.TAG_SCRIPT_DATA_NUM_1,healthBuff:t.TAG_SCRIPT_DATA_NUM_2}))return 0;
 // An explicitly bounded option value, never +80 forecast stats or a promise
 // of another turn, gold, or a future shop. It discourages discarding the
 // repeatable engine after one use while survival tempo retains priority.
 return .4;
}
function markUnmodeledPurchase(draft,node){
 const currentSlab=node.clientBuild===slab().build&&node.mode==='solo';
 if(currentSlab&&slab().available(node,node.slabPurchaseMarks).length)
  draft.flags={...draft.flags,purchaseGrowthObservationRequired:true};
 if(!currentSlab&&(node.board||[]).some(e=>RULES[e.cardId]&&e.tags?.CARDTYPE==='MINION'
  &&e.tags.ZONE==='PLAY'&&e.tags.TAG_SCRIPT_DATA_NUM_3!==0&&!e.tags.SILENCED))
  draft.flags={...draft.flags,purchaseGrowthObservationRequired:true};
 if((node.questRewardEntities||[]).some(e=>QUEST_RULES[e.cardId]&&e.tags?.CONTROLLER===node.playerId
  &&e.tags.ZONE==='PLAY'&&!e.tags.SILENCED&&!e.tags.DORMANT))
  draft.flags={...draft.flags,purchaseGrowthObservationRequired:true,purchaseGrowthSourceObservationRequired:true};
}
function applyPurchaseGrowth(draft,expected){
 if(!validExpected(expected)||!draft.hand.some(e=>e.id===expected.purchase.id)
  ||!sourcesOf(expected).every(s=>s.slab?s.slab.turn===draft.turn&&!slab().used(draft,s.id):[...draft.board,...(draft.questRewardEntities||[])].some(e=>sourceMatches(e,s))))return false;
 draft.hand=draft.hand.map(e=>e.id===expected.purchase.id?projectedPurchase(e,expected):e);
 draft.board=draft.board.map(e=>sourcesOf(expected).some(s=>s.id===e.id)?{...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_3:0}}:e);
 const slabMarks=sourcesOf(expected).filter(s=>s.slab).map(s=>s.id);
 if(slabMarks.length)draft.flags={...draft.flags,consumedSlabMarks:[...(draft.flags?.consumedSlabMarks||[]),...slabMarks]};
 draft.transitionEvents=[...(draft.transitionEvents||[]),{sourceId:sourcesOf(expected).map(s=>s.id).join('+'),
  targetId:String(expected.purchase.id),effectId:'current-purchase-growth',phase:'recruit',lifetime:'permanent',
  attack:expected.result.attack-expected.purchase.attack,health:expected.result.health-expected.purchase.health,
  benefit:expected.result.attack+expected.result.health-expected.purchase.attack-expected.purchase.health,uncertainty:'deterministic'}];
 if(expected.copyExpected)require('./activation-model').applyNextPurchase(draft,expected.purchase.id,expected.result.copyGains);
 if(expected.outcomes)draft.flags={...draft.flags,purchaseGrowthObservationRequired:true};
 // The current bonus is known; its next improvement is not. Other known
 // actions can continue, but another purchase needs the real updated source.
 if(sourcesOf(expected).some(s=>QUEST_RULES[s.cardId]))
  draft.flags={...draft.flags,purchaseGrowthObservationRequired:true,purchaseGrowthSourceObservationRequired:true};
 // The counter is sufficient to prevent reuse in this turn. Re-observe its
 // real reset next recruit; never reset it from a forecast round number.
 return true;
}
function actionStillValid(state,action,cardFor){
 const e=action.purchaseGrowthExpected,pid=state.humanPlayer()?.playerId,bot=state.botPlayer()?.playerId;
 const current=raw=>raw&&(state.currentEntity?.(raw)??raw);
 if(!validExpected(e)||state.phase!=='recruit'||state.pendingChoice||action.kind!=='buy'
  ||pid!==e.source.controller||bot!==e.purchase.shopController||action.entityId!==e.purchase.id
  ||action.cardId!==e.purchase.cardId||!sourcesOf(e).every(s=>s.slab?slab().active(state).some(mark=>isDeepStrictEqual(mark,s)):sourceMatches(current(state.entities.get(s.id)),s)))return false;
 const bought=current(state.entities.get(action.entityId)),t=bought?.tags;
 const buyer=current(state.entities.get(action.buyerId));
 const costs=[...state.entities.values()].filter(u=>u.cardId==='TB_BaconShop_DragBuy'
  &&u.tags?.CONTROLLER===pid&&u.tags.ZONE==='PLAY').map(current).filter(u=>stat(u.tags.COST)).map(u=>u.tags.COST);
 let cost=stat(buyer?.tags?.COST)?buyer.tags.COST:costs.length&&new Set(costs).size===1?costs[0]:state.observedBuyCost;
 const health=require('./health-purchase'),currency=health.currency(bought);
 if(currency!=='gold'){
  if(typeof cardFor!=='function')return false;
  const ctx=require('./spell-runtime-context').fromState(state,cardFor);if(!ctx)return false;
  ctx.purchaseResources=health.observe(state);ctx.round=ctx.purchaseResources.round;
  const quote=health.validatePrefix({...ctx,steps:[]},action,{getCard:cardFor});
  if(!quote.allowed)return false;cost=quote.goldCost;
 }else if(action.healthPurchaseExpected)return false;
 return bought?.cardId===e.purchase.cardId&&t?.CARDTYPE==='MINION'&&t.ZONE==='PLAY'
  &&t.CONTROLLER===bot&&t.ATK===e.purchase.attack&&t.HEALTH===e.purchase.health
  &&cost===e.goldCost&&state.snapshot()?.me?.gold>=cost;
}
function verifyPurchaseGrowth(action,before,after){
 const e=action.purchaseGrowthExpected,a=before?.entity,b=after?.entity;
 const beforeSources=e?.sources?before?.purchaseGrowthSources:[before?.purchaseGrowthSource],
  afterSources=e?.sources?after?.purchaseGrowthSources:[after?.purchaseGrowthSource];
 if(!validExpected(e)||action.kind!=='buy'||action.entityId!==e.purchase.id||action.cardId!==e.purchase.cardId
  ||a?.id!==e.purchase.id||a.cardId!==e.purchase.cardId||a.cardType!=='MINION'||a.zone!=='PLAY'
  ||a.controller!==e.purchase.shopController||a.attack!==e.purchase.attack||a.health!==e.purchase.health
  ||b?.id!==a.id||b.cardId!==a.cardId||b.cardType!=='MINION'||b.zone!=='HAND'||b.controller!==e.result.controller
  ||!stat(b.attack)||!stat(b.health)||!(e.outcomes??[e.result]).some(r=>b.attack>=r.attack&&b.health>=r.health)
  ||(after.shop||[]).includes(a.id)||!after.handCards?.some(c=>c.id===b.id&&c.cardId===b.cardId)
  ||before.handCards?.some(c=>c.id===b.id)||!stat(before.gold)||before.gold<e.goldCost||!stat(after.gold)
  ||!sourcesOf(e).every(s=>{if(s.slab)return slab().consumed(s,before,after)
   &&(e.outcomes??[e.result]).some(r=>b.attack===r.attack&&b.health===r.health);
   const s0=beforeSources?.find(x=>x?.id===s.id),s1=afterSources?.find(x=>x?.id===s.id);
   return s0?.id===s.id&&s1?.id===s0.id&&s0.cardId===s.cardId&&s1.cardId===s0.cardId
  &&s0.cardType===(QUEST_RULES[s.cardId]?'BATTLEGROUND_QUEST_REWARD':'MINION')&&s1.cardType===s0.cardType&&s0.controller===s.controller&&s1.controller===s0.controller
  &&s0.zone==='PLAY'&&s1.zone==='PLAY'&&!s0.silenced&&!s1.silenced
  &&s0.scriptData?.TAG_SCRIPT_DATA_NUM_1===s.attackBuff&&s0.scriptData?.TAG_SCRIPT_DATA_NUM_2===s.healthBuff
  &&(QUEST_RULES[s.cardId]?stat(s1.scriptData?.TAG_SCRIPT_DATA_NUM_1)&&stat(s1.scriptData?.TAG_SCRIPT_DATA_NUM_2)
   :s0.scriptData?.TAG_SCRIPT_DATA_NUM_3===1&&s1.scriptData?.TAG_SCRIPT_DATA_NUM_3===0
    &&s1.scriptData?.TAG_SCRIPT_DATA_NUM_1===s.attackBuff&&s1.scriptData?.TAG_SCRIPT_DATA_NUM_2===s.healthBuff);}))return 'unobserved';
 const mark=sourcesOf(e).find(s=>s.slab);
 if(mark)action.slabPurchaseReceipt={status:'confirmed', consumedMarkEntityId:mark.id, sourceEntityId:mark.slab.casterEntityId,
  purchaseEntityId:b.id, turn:mark.slab.turn, attack:b.attack, health:b.health};
 return 'confirmed';
}
function bindOutcomeCandidate(candidate,expected,result){
 return {...candidate,purchaseGrowthOutcomeBound:true,apply:(draft,parent)=>{
   if(candidate.apply?.(draft,parent)===false)return false;
   draft.hand=draft.hand.map(e=>e.id===expected.purchase.id?projectedPurchase(e,{...expected,result}):e);
   if(expected.copyExpected)draft.board=draft.board.map(e=>{
    const from=expected.result.copyGains.find(g=>g.entityId===e.id),to=result.copyGains.find(g=>g.entityId===e.id);
    return from?{...e,tags:{...e.tags,ATK:e.tags.ATK+to.attack-from.attack,HEALTH:e.tags.HEALTH+to.health-from.health}}:e;
   });
   draft.transitionEvents=draft.transitionEvents.map(event=>{
    if(event.effectId==='current-purchase-growth'&&event.targetId===String(expected.purchase.id))
     return {...event,attack:result.attack-expected.purchase.attack,health:result.health-expected.purchase.health,
      benefit:result.attack+result.health-expected.purchase.attack-expected.purchase.health};
    const gain=result.copyGains?.find(g=>event.effectId==='next-purchase-copy:'+expected.purchase.id&&event.targetId===String(g.entityId));
    return gain?{...event,attack:gain.attack,health:gain.health,benefit:gain.attack+gain.health}:event;
   });
   // This is one explicitly enumerated world, never an observed card. The
   // shared planner can only continue with the same action in every world.
   if(!draft.flags.purchaseGrowthSourceObservationRequired)delete draft.flags.purchaseGrowthObservationRequired;
   return true;
  }};
}
function completeTransitions(node,candidate,expected,transition,budget){
 const results=[];
 for(const result of expected.outcomes){
  if(budget&&budget.now('purchase-growth.outcome')>=budget.deadline)
   return {status:'unsupported',reasons:['admissible-time-budget']};
  const r=transition(bindOutcomeCandidate(candidate,expected,result));
  if(!['known','observation_boundary'].includes(r.status)||!r.nextState)return r;
  results.push(r);
 }
 const outcomes=results.flatMap(r=>r.admissibleOutcomes?.outcomes??[r.nextState]);
 const receipts=results.flatMap(r=>require('./resource-growth').growthLeaves(r.resourceGrowthExpected));
 return {...results[0],...(receipts.length?{resourceGrowthExpected:{...receipts[0],outcomeReceipts:receipts}}:{}),
  admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,
  terminalObservation:results.some(r=>r.status==='observation_boundary'),expectedCount:outcomes.length,outcomes,
  source:{scope:'current-owned-purchase-growth',expected,completeOutcomes:outcomes.length}}};
}
module.exports={SCOPE,purchaseExpectation,projectedPurchase,retentionPrior,markUnmodeledPurchase,
 applyPurchaseGrowth,actionStillValid,verifyPurchaseGrowth,completeTransitions,purchaseResults,bindOutcomeCandidate};
