'use strict';
const runtime=require('./spell-runtime-context'),slots=require('../data/current-script-slots'),
 current=require('../data/current-visible-state'),equal=require('node:util').isDeepStrictEqual;
const ID='TB_BaconShop_HP_074',integer=n=>Number.isSafeInteger(n)&&n>=0,
 plain=t=>String(t??'').replace(/<[^>]*>|\s/g,''),text='挖出一个金色随从！（还要挖4次）';
const frozen=require('../data/card-catalog.json').records[ID],template=plain(frozen.printed.templateText??frozen.printed.text);
const handRows=hand=>hand.map(e=>({id:e.id??e.entityId,cardId:e.cardId,cardType:e.tags.CARDTYPE,
 controller:e.tags.CONTROLLER,zone:e.tags.ZONE})).sort((a,b)=>a.id-b.id);
function definition(card){return card?.id===ID&&card.dbfId===62250&&card.set==='Battlegrounds'
 &&card.type==='Hero_power'&&[template,text].includes(plain(card.text));}
function inspect(ctx,source,cardFor){
 const t=source?.tags,context=runtime.stamp(ctx),remaining=slots.read(source,1).value;
 if(!context||!integer(ctx.gold)||source?.cardId!==ID||!integer(source.id)||!source.id||!definition(cardFor(ID))
  ||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})||t.CONTROLLER!==ctx.playerId
  ||require('../data/live-card-state').projectCardState(source).current.keywords.EXHAUSTED!==false||!integer(t.COST)||!current.currentTag(source,'COST')
  ||!integer(remaining)||remaining<1||remaining>4||ctx.gold<t.COST||!integer(ctx.handMax)||ctx.handMax<1
  ||!Array.isArray(ctx.hand)||ctx.hand.length>ctx.handMax||remaining===1&&ctx.hand.length>=ctx.handMax
  ||t.CARDTEXT!=null&&![template,text,text.replace('4次',remaining+'次')].includes(plain(t.CARDTEXT)))return null;
 const row=(ctx.heroPowers||[]).find(e=>(e.id??e.entityId)===source.id&&e.cardId===ID);
 if(!row||row.used===true||(row.scriptDataNum1??row.tags?.TAG_SCRIPT_DATA_NUM_1)!==remaining)return null;
 return {schema:'eudora-dig-progress/v1',context,sourceEntityId:source.id,sourceCardId:ID,owner:ctx.playerId,
  cost:t.COST,remainingBefore:remaining,remainingAfter:remaining>1?remaining-1:null,
  rewardDue:remaining===1,handMax:ctx.handMax,handBefore:handRows(ctx.hand)};
}
function option(ctx,expected){
 // Preserve the existing progress prior, discounting its future uses with the
 // existing economy window. Neither window nor prior is a survival probability.
 const window=require('./economy-investment').investmentWindow({...ctx,round:ctx.round??Math.ceil(ctx.turn/2)}),
  futureUses=expected.remainingBefore-1,discount=Math.min(1,(window+1)/(futureUses+1));
 return {kind:'hero-dig-progress-option',value:(.25+.12*(4-expected.remainingBefore))*discount,
  futureUses,conditionalWindow:window,pendingCount:expected.rewardDue?1:0,currentGoldGain:0,
  basis:'existing-dig-progress-prior; bounded-economy-window; current-gold-owned-by-terminal-ledger',
  conditions:expected.rewardDue?['observe-current-counter-and-actual-golden-child','replan-owned-reward']
   :['observe-counter-decrement','survive-future-combats','pay-remaining-uses-at-observed-future-cost','free-hand-slot-before-reward']};
}
function candidate({action,entity,ctx,brain,state,durationMs}){
 const cardFor=id=>brain.card(id),expectedFor=node=>inspect(node,(node.heroPowers||[]).find(e=>e.id===entity.id&&e.cardId===ID),cardFor),
  expected=expectedFor(ctx);
 if(!expected)return null;
 const opportunity=require('./hero-power-opportunity').assessHeroPowerOpportunity({cardId:ID,
  sourceEntity:entity,target:null,ctx,brain,cost:expected.cost,state,scope:'current-action'});
 if(!opportunity.applicable)return null;
 const bind=node=>{
  const current=expectedFor(node);
  return current?{...action,cardId:ID,target:null,digProgressExpected:current,
   reason:`使用埋藏的宝藏：当前还需挖${current.remainingBefore}次，结果待回执`}:null;
 };
 return {action:bind(ctx),cost:expected.cost,utility:opportunity.utility+(opportunity.goldPaymentValue??0),
  terminal:true,durationMs,digProgressSource:structuredClone(entity),actionForState:bind,validate:node=>!!expectedFor(node)};
}
function pendingEntry(before,candidate,cards){
 if(candidate.action.kind!=='heroPower'||candidate.action.cardId!==ID||!candidate.digProgressSource||!candidate.terminal)return null;
 const expected=inspect(before,candidate.digProgressSource,id=>cards?.getCard?.(id,false));
 if(!expected||candidate.cost!==expected.cost||!equal(candidate.action.digProgressExpected,expected))return null;
 return {...expected.context,sourceEntityId:expected.sourceEntityId,sourceCardId:ID,...option(before,expected),
  expected,source:structuredClone(candidate.digProgressSource)};
}
function pendingBound(ctx,entry,cards){
 const expected=inspect({...ctx,gold:ctx.gold+entry.expected?.cost},entry.source,id=>cards?.getCard?.(id,false));
 return !!expected&&equal(expected,entry.expected)&&equal(option(ctx,expected),
  Object.fromEntries(Object.keys(option(ctx,expected)).map(k=>[k,entry[k]])));
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=ctx&&inspect(ctx,ctx.heroPowers.find(e=>(e.id??e.entityId)===action.entityId),cardFor);
 return action.kind==='heroPower'&&action.cardId===ID&&!!e&&equal(e,action.digProgressExpected);
}
function capture(state,action,cardFor){
 if(typeof cardFor!=='function')cardFor=()=>null;
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),arrival=require('./activation-spell-payout').capture(state,action,cardFor);
 arrival.hand=arrival.hand.map(e=>{const c=cardFor(e.cardId);return {...e,digDefinition:c&&{id:c.id,type:c.type,set:c.set,premium:c.premium===true}};});
 return {validBefore:validateAction(state,action,cardFor),definitionBound:definition(cardFor(ID)),
  source:source?structuredClone(source):null,arrival};
}
function verify(action,before,after){
 const e=action.digProgressExpected,p=before?.digProgressProof,q=after?.digProgressProof,
  a=p?.source,b=q?.source,t=b?.tags;
 if(e?.schema!=='eudora-dig-progress/v1'||e.sourceEntityId!==action.entityId||action.cardId!==ID
  ||!p?.validBefore||!p.definitionBound||!q?.definitionBound||!runtime.receiptMatches(e.context,before,after,{required:true})
  ||!a||!b||a.id!==b.id||b.id!==e.sourceEntityId||a.cardId!==ID||b.cardId!==ID
  ||a.tags.CONTROLLER!==e.owner||t.CONTROLLER!==e.owner||a.tags.ZONE!=='PLAY'||t.ZONE!=='PLAY'
  ||a.tags.CARDTYPE!=='HERO_POWER'||t.CARDTYPE!=='HERO_POWER'||a.tags.COST!==e.cost||t.COST!==e.cost
  ||slots.read(a,1).value!==e.remainingBefore
  ||require('../data/live-card-state').projectCardState(a).current.keywords.EXHAUSTED!==false
  ||before.gold-after.gold!==e.cost||!integer(p.arrival.watermark)||!integer(q.arrival.watermark)
  ||q.arrival.watermark<=p.arrival.watermark
  ||!slots.currentUpdate(b,'TAG_SCRIPT_DATA_NUM_1',p.arrival.watermark,q.arrival.watermark))return false;
 const remaining=slots.read(b,1).value;
 if(e.rewardDue?!integer(remaining)||remaining>4:remaining!==e.remainingAfter)return false;
 return require('./activation-spell-payout').verifyArrivals({owner:e.owner,sourceEntityId:e.sourceEntityId,
  handBefore:e.handBefore,arrivals:e.rewardDue?1:0},p.arrival,q.arrival,before,after,{
   acceptCard:(row,raw)=>row.cardType==='MINION'&&raw.tags.PREMIUM===1
    &&raw.digDefinition?.premium===true&&raw.digDefinition.type==='Minion'&&raw.digDefinition.set==='Battlegrounds'});
}
module.exports={ID,inspect,option,candidate,pendingEntry,pendingBound,validateAction,capture,verify};
