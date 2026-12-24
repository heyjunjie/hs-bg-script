'use strict';
const rules={BG30_MagicItem_879:{dbfId:111384,mark:'BG30_MagicItem_879e',base:1,step:null},
 BG30_MagicItem_879t:{dbfId:115236,mark:'BG30_MagicItem_879_Ge',base:2,step:2}};
const kind='cheese-wheel-shop-stats',positive=n=>Number.isSafeInteger(n)&&n>0;
function source(entity,owner,cardFor){
 const rule=rules[entity?.cardId],t=entity?.tags;
 if(!rule||t?.CONTROLLER!==owner||t.ZONE!=='PLAY'||t.CARDTYPE!=='BATTLEGROUND_TRINKET')return null;
 const fixed=require('../data/card-catalog.json').records[entity.cardId];
 if(cardFor){
  const card=cardFor(entity.cardId);
  if(card?.dbfId!==rule.dbfId||card.text!==fixed.printed.templateText)return null;
 }
 const read=require('../data/current-script-slots').read,remaining=read(entity,1).value,amount=read(entity,2).value;
 if(!positive(remaining)||remaining>4||!positive(amount))return null;
 return {sourceEntityId:entity.id??entity.entityId,cardId:entity.cardId,remaining,amount,step:rule.step};
}
function expected(ctx,cardFor){
 const rows=(ctx.trinkets||[]).map(e=>source(e,ctx.playerId,cardFor)).filter(Boolean);
 if(!rows.length)return null;
 return rows.map(s=>({...s,nextRemaining:s.remaining===1?4:s.remaining-1,
  // The greater source was observed paying +2 at a rollover. The lesser
  // definition states it improves without specifying the amount.
  nextAmount:s.remaining!==1?s.amount:s.step!=null?s.amount+s.step:null}));
}
function observe(state,sources,marks){
 const owner=state.humanPlayer()?.playerId,bob=state.botPlayer()?.playerId;
 return sources.flatMap(raw=>{
  const src=source(state.currentEntity?.(raw)??raw,owner);if(!src)return [];
  const rule=rules[src.cardId],fresh=[];
  for(const e of marks){
   const t=e.tags,host=state.entities.get(t.ATTACHED);
   if(e.cardId!==rule.mark||t.CARDTYPE!=='ENCHANTMENT'||t.ZONE!=='PLAY'||t.CONTROLLER!==owner
    ||t.CREATOR!==src.sourceEntityId||t.CREATOR_DBID!==rule.dbfId||host?.tags.CARDTYPE!=='MINION'
    ||host.tags.ZONE!=='PLAY'||host.tags.CONTROLLER!==bob)continue;
   const amount=require('../data/current-script-slots').read(e,1).value;
   if(!positive(amount))continue;
   const entry=e.zoneTransitions?.findLast(z=>z.cardId===e.cardId&&z.to==='PLAY'&&z.channel==='PowerTaskList');
   const roll=entry?.causes?.findLast(f=>f.owner===owner&&['POWER','PLAY'].includes(f.type)
    &&(f.cardId==='TB_BaconShop_8p_Reroll_Button'||require('./hero-resource-plan').refreshPriors[
     require('../data/effects').effectProfile(f.cardId)?.effect?.kind]!=null));
   const startLine=roll?.line,endLine=e.tagSources?.TAG_SCRIPT_DATA_NUM_1?.line;
   fresh.push({status:'observed-cheese-wheel-shop-mark',applicationEntityId:e.id,sourcePlayerMarkId:src.sourceEntityId,
    targetEntityId:host.id,targetCardId:host.cardId,attack:amount,health:amount,currentShop:true,ownedCombatGain:0,
    ...(roll&&endLine>=entry.line?{startLine,endLine,refreshFrame:{entityId:roll.entityId,cardId:roll.cardId,owner:roll.owner,
      type:roll.type,startLine,frameId:roll.frameId}}:{})});
  }
  return [{...src,effectKind:kind,status:'observed-effect',gameId:state.gameId,playerId:owner,attack:src.amount,health:src.amount,
   shopMarks:fresh,refreshPayments:fresh.filter(p=>p.refreshFrame),ownedCombatGain:0}];
 });
}
function project(draft,rows){
 if(!rows?.length)return;
 const byId=new Map(rows.map(r=>[r.sourceEntityId,r]));
 draft.trinkets=draft.trinkets.map(e=>{const r=byId.get(e.id??e.entityId);if(!r)return e;
  return {...e,scriptDataNum1:r.nextRemaining,scriptDataNum2:r.nextAmount,
   tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:r.nextRemaining,TAG_SCRIPT_DATA_NUM_2:r.nextAmount}};
 });
 if(draft.shopRaceBuffs)draft.shopRaceBuffs={...draft.shopRaceBuffs,entries:draft.shopRaceBuffs.entries.map(e=>{
  const r=byId.get(e.sourceEntityId);if(!r||e.effectKind!==kind)return e;
  return {...e,status:'planned-cast',remaining:r.nextRemaining,amount:r.nextAmount,attack:r.nextAmount??e.attack,health:r.nextAmount??e.health,
   shopMarks:[],refreshPayments:[],actualGainConfirmed:false};
 })};
}
function value(entry){
 const progress=entry.step!=null?(4-entry.remaining)*entry.step/16:0;
 return (entry.attack+entry.health+2*progress)*.02;
}
function candidate(ctx,action,cards,durationMs,{forecastFunding=false}={}){
 const cardFor=id=>cards?.getCard?.(id,false),quote=node=>require('./refresh-quote').inspect({...node,cardFor,requireAppliedQuote:true}),q=quote(ctx);
 if(q.status!=='bound'||q.currency!=='gold'||q.entityId!==action.entityId||!forecastFunding&&q.cost>ctx.gold
  ||!expected(ctx,cardFor))return null;
 return {action:{...action,cardId:q.cardId,reason:'刷新推进奶酪轮计数；仅在新商店出现后评估随从'},
  cost:q.cost,durationMs,utility:0,terminal:true,modelBoundary:'cheese-wheel-new-offers-unobserved',
  validate:node=>q.cost<=node.gold&&quote(node).cost===q.cost&&!!expected(node,cardFor),
  apply:draft=>{draft.shop=[];return true;}};
}
function receipt(before,after,added){
 const sources=before?.persistentShopResourceProof?.resource.entries?.filter(e=>e.effectKind===kind)??[];
 const later=after?.persistentShopResourceProof?.resource.entries??[],addedOffers=new Map(added.map(e=>[e.entityId,e]));
 return sources.map(s=>{
  const current=later.find(e=>e.effectKind===kind&&e.cardId===s.cardId&&e.sourceEntityId===s.sourceEntityId);
  const due=s.remaining===1,next=due?4:s.remaining-1,matched=!!current&&current.remaining===next&&
   (due?s.step!=null?current.amount===s.amount+s.step:current.amount>s.amount:current.amount===s.amount);
  return {sourceEntityId:s.sourceEntityId,sourceCardId:s.cardId,beforeRemaining:s.remaining,afterRemaining:current?.remaining??null,
   beforeAmount:s.amount,afterAmount:current?.amount??null,thresholdDue:due,status:matched?'counter-observed':'counter-unobserved',
   shopApplications:(current?.shopMarks||[]).filter(p=>require('./refresh-quote').sameFrame(p.refreshFrame,addedOffers.get(p.targetEntityId)?.refreshFrame)),ownedCombatGain:0};
 });
}
function verify(action,refresh){
 const expected=action.cheeseWheelExpected,rows=refresh?.cheeseWheel;
 if(!expected?.length||refresh?.status!=='confirmed'||!rows)return false;
 const offers=refresh.added.filter(e=>e.type==='MINION');
 return expected.every(e=>{
  const row=rows.find(r=>r.sourceEntityId===e.sourceEntityId&&r.sourceCardId===e.cardId);
  return row?.status==='counter-observed'&&row.beforeRemaining===e.remaining&&row.beforeAmount===e.amount
   &&row.afterRemaining===e.nextRemaining&&(e.nextAmount==null?row.afterAmount>e.amount:row.afterAmount===e.nextAmount)
   &&offers.every(offer=>row.shopApplications.some(mark=>mark.targetEntityId===offer.entityId&&mark.targetCardId===offer.cardId
    &&mark.attack===row.afterAmount&&mark.health===row.afterAmount));
 });
}
module.exports={rules,kind,expected,observe,project,value,candidate,receipt,verify};
