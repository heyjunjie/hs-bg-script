'use strict';
const _reqSpellRuntimeContext = () => require('../data/runtime-stamp');
const _modUtil = require('node:util');
const powerActivity=require('../data/current-hero-power');

const POWER='TB_BaconShop_HP_104';
function observedSource(state,id){const raw=state.entities.get(id);return raw&&(state.currentEntity?.(raw)??raw);}
// 与 data/effects.js 的绑定期望保持一致：客户端把重复次数换成 @ 占位，
// 实际次数在 TAG_SCRIPT_DATA_NUM_1。改绑定文本时必须同步这里。
const TEXT='在回合结束时，使一个友方随从获得+1/+1。重复@次。（每回合都会提升！）';
const clean=text=>String(text||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
function cardMatches(card){
 return card?.id===POWER&&card.set==='Battlegrounds'&&card.type==='Hero_power'&&clean(card.text)===TEXT;
}
function runtime(source,cards){
 const t=source?.tags;
 if(source?.cardId!==POWER||!Number.isSafeInteger(source.id)||source.id<=0||!t
  ||!cardMatches(cards?.getCard?.(POWER))||t.CARDTYPE!=='HERO_POWER'||t.ZONE!=='PLAY'
  ||!Number.isSafeInteger(t.CONTROLLER)||t.CONTROLLER<=0
  ||t.HAS_ACTIVATE_POWER!==1||t.END_OF_TURN_TRIGGER!==1||t.EXHAUSTED===1||powerActivity.disabled(source)===true
  ||t.ENTITY_ID!=null&&t.ENTITY_ID!==source.id
  ||!Number.isSafeInteger(t.COST)||t.COST<0
  ||!Number.isSafeInteger(t.TAG_SCRIPT_DATA_NUM_1)||t.TAG_SCRIPT_DATA_NUM_1<0
  ||t.TAG_SCRIPT_DATA_NUM_1>=Number.MAX_SAFE_INTEGER)return null;
 return {entityId:source.id,cardId:POWER,controller:t.CONTROLLER,cost:t.COST,
  repeats:t.TAG_SCRIPT_DATA_NUM_1,applications:t.TAG_SCRIPT_DATA_NUM_1+1};
}
function hasCurrentBoard(board,owner){
 return Array.isArray(board)&&board.length>0&&new Set(board.map(e=>e.id)).size===board.length
  &&board.every(e=>Number.isSafeInteger(e.id)&&e.id>0&&typeof e.cardId==='string'&&!!e.cardId
   &&e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
   &&e.tags.DORMANT!==1&&Number.isFinite(e.tags.HEALTH)&&e.tags.HEALTH>0);
}
// Shared delayed sorting prior. The caller still owns observed repeats,
// current bodies and availability; this does not allocate any actual buffs.
function growthOpportunity(applications){
 return Number.isSafeInteger(applications)&&applications>0?Math.min(4,applications*2/16):null;
}
function passiveEndTurn(ctx,cardFor){
 if((ctx.clientBuild??ctx.game?.clientBuild)!==260747||(ctx.mode??ctx.game?.mode)!=='solo'
  ||!hasCurrentBoard(ctx.board,ctx.playerId))return [];
 const card=cardFor(POWER),current=require('../data/current-visible-state');
 if(!cardMatches(card)||card.dbfId!==66246||card.cost!==0)return [];
 return (ctx.heroPowers||[]).flatMap(source=>{
  const t=source.tags,applications=t?.TAG_SCRIPT_DATA_NUM_1+1,value=growthOpportunity(applications);
  if(source.cardId!==POWER||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})
   ||t.CONTROLLER!==ctx.playerId||t.HAS_ACTIVATE_POWER||t.END_OF_TURN_TRIGGER!==1
   ||t.COST!=null&&t.COST!==0||powerActivity.disabled(source)===true||value===null
   ||!['END_OF_TURN_TRIGGER','TAG_SCRIPT_DATA_NUM_1'].every(tag=>current.currentTag(source,tag)))return [];
  return [{kind:'cthun-passive-end-turn',sourceEntityId:source.id,sourceCardId:POWER,applications,
   attack:applications,health:applications,value,allocation:'server-selected',
   basis:'observed-passive-repeat-count-and-linear-stat-prior'}];
 });
}
function candidate({brain,ctx,state,action,durationMs}){
 if(action.kind!=='heroPower'||action.cardId!==POWER||action.target!=null
  ||!Array.isArray(action.targets)||action.targets.length||action.subOptions?.length)return null;
 const source=observedSource(state,action.entityId),r=runtime(source,brain.cards);
 if(!r||r.controller!==ctx.playerId||!hasCurrentBoard(ctx.board,r.controller)
  ||!Number.isFinite(ctx.gold)||ctx.gold<r.cost||!Number.isSafeInteger(state.turn)
  ||typeof state.gameId!=='string'||!state.gameId)return null;
 const expected={...r,gameId:state.gameId,turn:state.turn};
 return {action:{...action,target:null,cthunGrowthExpected:expected,
  reason:`花${r.cost}金发动古神恩典：回合结束时强化${r.applications}次，具体分配待观察`},
  cost:r.cost,durationMs,terminal:true,
  // This bounded delayed prior prices only the linear stat component of
  // current bodies. It never chooses recipients, edits the current board,
  // or guarantees a payout after other end-turn effects.
  utility:growthOpportunity(r.applications),
  cthunSource:structuredClone(source),
  modelBoundary:'cthun-end-turn-allocation-requires-observation',
  validate:node=>hasCurrentBoard(node.board,r.controller)&&!node.flags?.cthunOpportunityUsed?.[r.entityId],
  apply:draft=>{draft.flags={...draft.flags,cthunOpportunityUsed:{...draft.flags?.cthunOpportunityUsed,[r.entityId]:true}};}};
}
function pendingEntry(ctx,candidate,cards){
 const expected=candidate.action?.cthunGrowthExpected,source=candidate.cthunSource,
  context=_reqSpellRuntimeContext().stamp(ctx),r=runtime(source,cards);
 if(!context||!r||candidate.action.kind!=='heroPower'||candidate.terminal!==true||candidate.cost!==r.cost
  ||r.controller!==ctx.playerId||!hasCurrentBoard(ctx.board,ctx.playerId)
  ||!_modUtil.isDeepStrictEqual(expected,{...r,gameId:ctx.gameId,turn:ctx.turn}))return null;
 return {...context,kind:'cthun-end-turn-option',sourceEntityId:r.entityId,sourceCardId:POWER,source:structuredClone(source),expected,
  value:growthOpportunity(r.applications),pendingCount:0,currentGoldGain:0,actualGainConfirmed:false,
  conditions:['observe-activation','retain-eligible-board-until-end-turn','observe-actual-recipients-and-growth']};
}
function pendingBound(ctx,entry,cards){
 const r=runtime(entry.source,cards);
 return !!r&&ctx.flags?.cthunOpportunityUsed?.[r.entityId]===true&&entry.sourceEntityId===r.entityId&&entry.sourceCardId===POWER
  &&r.controller===ctx.playerId&&hasCurrentBoard(ctx.board,ctx.playerId)&&entry.pendingCount===0
  &&entry.value===growthOpportunity(r.applications)
  &&_modUtil.isDeepStrictEqual(entry.expected,{...r,gameId:ctx.gameId,turn:ctx.turn});
}
function actionStillValid(state,action,cardFor){
 const expected=action.cthunGrowthExpected,me=state.humanPlayer?.();
 if(action.kind!=='heroPower'||action.cardId!==POWER||action.target!=null||!expected
  ||expected.gameId!==state.gameId||expected.turn!==state.turn||me?.playerId!==expected.controller)return false;
 const r=runtime(observedSource(state,action.entityId),{getCard:cardFor});
 if(!r||['entityId','cardId','controller','cost','repeats','applications'].some(k=>r[k]!==expected[k]))return false;
 return hasCurrentBoard(state.minionsOf(me.playerId,'PLAY').map(e=>state.currentEntity?.(e)??e),me.playerId)
  &&Number.isFinite(state.snapshot()?.me?.gold)&&state.snapshot().me.gold>=r.cost;
}
function description(power,cards){
 if(power?.cardId!==POWER||!cardMatches(cards?.getCard?.(POWER)))return null;
 const counters=require('../data/observed-counters').observedScriptCounters(power);
 const repeats=counters.scriptDataNum1;
 const applications=Number.isSafeInteger(repeats)&&repeats>=0&&repeats<Number.MAX_SAFE_INTEGER?repeats+1:null;
 return {activation:'pay-now-with-no-target',timing:'end-of-turn',repeatCount:repeats??null,applications,
  recipient:'server-selected-at-end-of-turn',currentBoardBuffCredited:false,
  scope:'delayed-model-not-an-observed-growth-receipt'};
}
function capture(state,action,cardFor){
 const source=observedSource(state,action.entityId),r=runtime(source,{getCard:cardFor});
 return {context:_reqSpellRuntimeContext().observedStamp(state),
  binding:r?{...r,gameId:state.gameId,turn:state.turn}:null,
  exhausted:source?require('../data/live-card-state').projectCardState(source).current.keywords.EXHAUSTED:null,
  uses:source?.tags.HEROPOWER_ACTIVATIONS_THIS_TURN};
}
function verify(action,before,after){
 const e=action.cthunGrowthExpected,p=before?.cthunGrowthProof,q=after?.cthunGrowthProof,
  equal=_modUtil.isDeepStrictEqual,a=before?.entity,b=after?.entity;
 if(action.kind!=='heroPower'||action.cardId!==POWER||!e||!p?.context||!equal(e,p.binding)
  ||!equal(p.context,q?.context)||e.gameId!==p.context.gameId||e.turn!==p.context.turn||e.controller!==p.context.playerId
  ||[a,b].some(row=>!row||row.id!==e.entityId||row.cardId!==POWER||row.controller!==e.controller||row.zone!=='PLAY'||row.cardType!=='HERO_POWER')
  ||a.cost!==e.cost||!Number.isFinite(before.gold)||before.gold<e.cost||after.gold!==before.gold-e.cost
  ||!(p.exhausted===false&&q.exhausted===true||Number.isSafeInteger(p.uses)&&p.uses>=0&&q.uses===p.uses+1))return false;
 action.cthunGrowthReceipt={status:'confirmed-current-use',sourceEntityId:e.entityId,sourceCardId:POWER,cost:e.cost,
  applications:e.applications,currentUseConfirmed:true,actualGainConfirmed:false,
  scope:'paid activation only; end-turn recipients and growth require actual settlement'};
 return true;
}
// Remember the paid activation across fresh contexts, without settling its
// random end-turn payout or changing the observed bodies.
function observe(brain,action,receipt){
 const e=action.cthunGrowthExpected,r=action.cthunGrowthReceipt,
  context=_reqSpellRuntimeContext().stamp(receipt.growthSnapshot);
 if(action.kind!=='heroPower'||action.cardId!==POWER||!e||!r||!context
  ||receipt.result!=='ok'||receipt.effectStatus!=='confirmed'||receipt.receiptLevel!=='sendOption'
  ||e.gameId!==context.gameId||e.turn!==context.turn||e.controller!==context.playerId
  ||e.entityId!==action.entityId||e.cardId!==POWER
  ||r.status!=='confirmed-current-use'||r.currentUseConfirmed!==true||r.actualGainConfirmed!==false
  ||r.sourceEntityId!==e.entityId||r.sourceCardId!==POWER||r.cost!==e.cost||r.applications!==e.applications
  ||growthOpportunity(e.applications)===null)return;
 const row={...context,kind:'cthun-confirmed-end-turn-option',sourceEntityId:e.entityId,sourceCardId:POWER,
  expected:structuredClone(e),value:growthOpportunity(e.applications),pendingCount:0,currentGoldGain:0,
  currentUseConfirmed:true,actualGainConfirmed:false,
  conditions:['retain-eligible-board-until-end-turn','observe-actual-recipients-and-growth']};
 brain.confirmedCthunGrowth=[...(brain.confirmedCthunGrowth||[]).filter(p=>p.gameId===context.gameId
  &&p.turn===context.turn&&p.playerId===context.playerId&&p.sourceEntityId!==row.sourceEntityId),row];
}
function current(brain,state,cardFor){
 const context=_reqSpellRuntimeContext().observedStamp(state);
 if(!context)return [];
 brain.confirmedCthunGrowth=(brain.confirmedCthunGrowth||[]).filter(e=>e.gameId===context.gameId
  &&e.turn===context.turn&&e.playerId===context.playerId);
 const board=state.minionsOf(context.playerId,'PLAY').map(e=>state.currentEntity?.(e)??e);
 if(!hasCurrentBoard(board,context.playerId)||!cardMatches(cardFor(POWER)))return [];
 return brain.confirmedCthunGrowth.filter(e=>{
  const source=observedSource(state,e.sourceEntityId);
  return source?.cardId===POWER&&source.tags.CONTROLLER===context.playerId
   &&source.tags.ZONE==='PLAY'&&source.tags.CARDTYPE==='HERO_POWER';
 });
}
function potential(ctx){
 const context=_reqSpellRuntimeContext().stamp(ctx),entries=[],seen=new Set(),
  pending=ctx.pendingConditionedOpportunity??ctx.flags?.conditionedOpportunityObservationRequired;
 if(!context||!hasCurrentBoard(ctx.board,ctx.playerId))return {total:0,entries,pendingCount:0};
 for(const row of ctx.confirmedCthunGrowth||[]){
  if(!Object.entries(context).every(([k,v])=>row[k]===v)||seen.has(row.sourceEntityId))continue;
  seen.add(row.sourceEntityId);
  if(pending?.entries?.some(e=>e.kind==='cthun-end-turn-option'&&e.sourceEntityId===row.sourceEntityId
   &&Object.entries(context).every(([k,v])=>e[k]===v)))continue;
  entries.push({...row,value:growthOpportunity(row.expected.applications)});
 }
 return {total:entries.reduce((n,e)=>n+e.value,0),entries,pendingCount:0};
}
module.exports={POWER,cardMatches,runtime,hasCurrentBoard,candidate,actionStillValid,description,growthOpportunity,passiveEndTurn,pendingEntry,pendingBound,capture,verify,observe,current,potential};
