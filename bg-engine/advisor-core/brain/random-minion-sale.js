'use strict';
const _reqTripleReward = () => require('./triple-reward');
// Random minion sale quantity is an observed-source contract, not a discovery
// or a forecast inventory. Existing arrival/merge receipts own actual bodies.
const equal=require('node:util').isDeepStrictEqual,current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),runtime=require('./spell-runtime-context'),
 payout=require('./activation-spell-payout'),saleProof=require('./gem-sale-resource'),rules=require('../data/minion-mechanisms.json').rules,
 catalog=require('../data/card-catalog.json').records,slots=require('../data/current-script-slots'),
 {SEASON_15_BUILD,isSeason15Build,seasonCardData}=require('../data/season-card-data'),
 IDS=new Set(['BG22_202','BG22_202_G','BG33_140','BG33_140_G','BG34_Giant_333','BG34_Giant_333_G']),
 STAGES=['generated-minion-arrival','observe-merges-and-options','refill-sold-board-slot'];
function ruleFor(cardId){const rule=IDS.has(cardId)?rules[cardId]:null,effect=rule?.effects.find(e=>e.operation==='generate-card');
 return rule&&effect?{rule,effect}:null;}
function expected(source,ctx,cards){
 const found=ruleFor(source?.cardId),context=runtime.stamp(ctx),c=source&&cards?.getCard?.(source.cardId,false),t=source?.tags;
 if(!found||!context||c?.dbfId!==found.rule.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==found.rule.sourceText
  ||!current.visible(source,{zones:['PLAY'],types:['MINION']})||t.CONTROLLER!==ctx.playerId
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||!Number.isSafeInteger(ctx.handMax)||ctx.handMax<1
  ||!Array.isArray(ctx.hand)||ctx.hand.length>ctx.handMax||!Number.isSafeInteger(ctx.gold))return null;
 const countSlot=found.effect.countSlot,count=countSlot?slots.read(source,countSlot).value:found.effect.count;
 const text=countSlot?(t.CARDTEXT??source.cardText):t.CARDTEXT;
 if(!Number.isSafeInteger(count)||count<1||text!=null&&text!==c.text&&text!==c.text.replaceAll('{0}',String(count)))return null;
 const arrivals=Math.min(count,ctx.handMax-ctx.hand.length),sellValue=t.BACON_SELL_VALUE??1;
 const clientBuild=ctx.mode==='solo'&&isSeason15Build(ctx.clientBuild??ctx.game?.clientBuild)?SEASON_15_BUILD:null;
 return {schema:'random-minion-sale/v1',family:'random-minion-sale',context,sourceEntityId:source.id??source.entityId,
  cardId:source.cardId,sourceCardId:source.cardId,owner:ctx.playerId,dbfId:c.dbfId,heroCardId:ctx.heroCardId,clientBuild,
  ...(found.effect.pool.race?{race:found.effect.pool.race}:{tier:found.effect.pool.tier}),resourceType:'MINION',count,requested:count,arrivals,arrivalsMax:count,
  handMax:ctx.handMax,handBefore:ctx.hand.map(payout.handRow).sort((a,b)=>a.id-b.id),goldBefore:ctx.gold,sellValue,
  modelBoundary:arrivals?'random-minion-sale-arrival-unobserved':null,pendingStages:arrivals?[...STAGES]:[],
  scope:'observed quantity and current free-slot lower bound; random identities, merges, final capacity and use await observation'};
}
function validateAction(state,action,cardFor){
 if(action.kind!=='sell'||!IDS.has(action.cardId))return true;
 const source=state.entities.get(action.entityId);
 if(activity.read(source,'SILENCED').value===true)return !action.randomMinionSaleExpected;
 const ctx=runtime.fromState(state,cardFor),e=ctx&&expected(ctx.board.find(s=>s.id===action.entityId),ctx,{getCard:cardFor});
 return !!e&&equal(e,action.randomMinionSaleExpected);
}
function capture(state,action,cardFor){const ctx=runtime.fromState(state,cardFor);
 return {...payout.capture(state,action,cardFor),selection:ctx&&expected(ctx.board.find(s=>s.id===action.entityId),ctx,{getCard:cardFor}),
  generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId}),
  saleFrames:saleProof.captureSaleFrames(state,action.entityId),
  openFrames:state.parser.lifeResourceLedger().frames.map(f=>({frameId:f.frameId,entityId:f.entityId,cardId:f.cardId,owner:f.owner,line:f.line}))};}
function matchesOutput(cardId,type,{race,tier,generatedCardId},records){
 const card=records[cardId]?.printed;
 if(generatedCardId)return cardId===generatedCardId&&type===card?.type;
 return type==='MINION'&&card
  &&(race==null||card.races.some(r=>r===race||r==='ALL'))&&(tier==null||card.tier===tier);
}
function saleContext(action,before,after){
 const e=action.randomMinionSaleExpected,p=before?.randomMinionSaleProof,q=after?.randomMinionSaleProof,a=before.entity,b=after.entity;
 if(!e||!equal(e,p?.selection)||!q||!runtime.receiptMatches(e.context,before,after,{required:true})
  ||a?.id!==e.sourceEntityId||a.cardId!==e.sourceCardId||a.controller!==e.owner||a.zone!=='PLAY'
  ||b?.id!==a.id||b.cardId!==a.cardId||b.controller!==e.owner||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(b.zone)
  ||before.gold!==e.goldBefore||after.gold!==before.gold+e.sellValue||p.handMax!==e.handMax||q.handMax!==e.handMax)return null;
 const sale=saleProof.saleFrame(q.saleFrames,e,p.watermark,q.watermark);
 return sale&&!sale.completed?null:{e,p,q,sale};
}
// Use the closed sale and actual hand mutations to allocate competing rewards.
// A single triple may consume draws from both sources and release capacity for
// the remaining draws, so the opening capacity is a floor, not the final count.
function settleJoined(action,before,after){
 const context=saleContext(action,before,after);
 if(!context?.sale)return null;
 const {e,p,q,sale}=context,counter=action.saleRewardCounterExpected,
  records=seasonCardData(e.clientBuild)?.catalog.records??catalog,
  primary={entityId:e.sourceEntityId,cardId:e.sourceCardId,dbfId:e.dbfId,quantity:e.count,race:e.race,tier:e.tier},
  due=counter.sources.filter(s=>s.triggered).map(s=>({...s,tier:s.outputTier})),
  sources=new Map([primary,...due].map(s=>[s.entityId,s])),
  requested=e.count+counter.requested,floor=Math.min(requested,e.handMax-e.handBefore.length),
  old=new Set(p.existingIds),hand=q.hand.filter(row=>!old.has(row.id)),
  raw=new Map(q.generatedAcquisition.rows.concat(hand).map(row=>[row.id,row]));
 const outputFor=row=>{
  const s=sources.get(row?.tags.CREATOR);
  return s&&matchesOutput(row.cardId,row.tags.CARDTYPE,s,records)?s:null;
 };
 const birthFor=row=>{
  const source=outputFor(row);
  return source&&saleProof.saleBirth(row,e,sale,p.watermark,sale.completedAtSource.line,source);
 };
 const spellRows=hand.filter(row=>row.tags.CARDTYPE!=='MINION'),
  spells=spellRows.map(row=>({...payout.handRow(row),creator:row.tags.CREATOR})),
  addedProof=(arrivals,rows,acceptCard)=>payout.verifyArrivals({...e,arrivals},p,q,before,{handCards:rows},
   {acceptCard,creatorIds:[...sources.keys()]});
 let generated,merges=null;
 if(addedProof(floor,after.handCards,(_,row)=>!!birthFor(row))){
  generated=hand.map(row=>row.id);
 }else{
  if(!addedProof(spells.length,[...before.handCards,...spells],(_,row)=>!!birthFor(row)))return null;
  merges=_reqTripleReward().verifyGeneratedAcquisition({...e,requested:requested-spells.length,arrivals:Math.max(0,floor-spells.length)},
   p,q,before,after,{creatorIds:[...sources.keys()],sourceBindings:due,removedEntityId:e.sourceEntityId,
    attributedHandArrivals:spells,acceptCard:(_,row)=>!!birthFor(row),acceptDirectCard:(_,row)=>!!outputFor(row),
    ...saleProof.saleMergeEvidence(e,p,q,sale,birthFor)});
  if(!merges.confirmed)return null;
  generated=[...merges.incomingIds,...spellRows.map(row=>row.id)];
 }
 const groups=new Map();
 for(const entityId of generated){
  const creator=raw.get(entityId).tags.CREATOR,ids=groups.get(creator)??[];
  ids.push(entityId);groups.set(creator,ids);
 }
 if([...sources.values()].some(s=>(groups.get(s.entityId)?.length??0)>s.quantity))return null;
 const primaryIds=groups.get(primary.entityId)??[],counterIds=due.flatMap(s=>groups.get(s.entityId)??[]),
  protectedPending=due.filter(s=>s.handProtection==='wait-for-space').reduce((n,s)=>n+s.quantity-(groups.get(s.entityId)?.length??0),0);
 return {saleFrameId:sale.frameId,primaryIds,counterIds,protectedPending,
  ...(merges?{acquisition:{...merges,...saleProof.receivedQuantity(requested-spells.length,merges.generatedCount),
   status:'confirmed',saleFrameId:sale.frameId}}:{}),
  sources:due.map(s=>({sourceEntityId:s.entityId,incomingIds:groups.get(s.entityId)??[]}))};
}
function verify(action,before,after){
 const context=saleContext(action,before,after);
 if(!context)return false;
 const {e,p,q,sale}=context;
 if(action.saleRewardCounterExpected?.requested>0){
  const counter=action.saleRewardCounterReceipt,joint=counter?.jointAllocation;
  if(counter?.status!=='confirmed'||!joint||joint.saleFrameId!==sale?.frameId)return false;
  const generatedCount=joint.primaryIds.length;
  action.randomMinionSaleReceipt={status:'confirmed',generatedCount,incomingIds:joint.primaryIds,
   ...saleProof.receivedQuantity(e.requested,generatedCount),saleFrameId:joint.saleFrameId};
  if(joint.acquisition)action.generatedAcquisitionReceipt=joint.acquisition;
  return true;
 }
 const records=seasonCardData(e.clientBuild)?.catalog.records??catalog,
  output=r=>matchesOutput(r.cardId,r.cardType,e,records),acceptCard=(r,raw)=>output(r)
  &&(!sale||!!saleProof.saleBirth(raw,e,sale,p.watermark,sale.completedAtSource.line));
 // Consuming two board copies can leave exactly the requested hand delta.
 // Preserve their actual merge receipt before ordinary arrival counting.
 if(q.openFrames.some(f=>f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===e.owner&&f.line>p.watermark))return false;
 const mergeEvidence=sale?saleProof.saleMergeEvidence(e,p,q,sale):null;
 const acquired=_reqTripleReward().verifyGeneratedAcquisition(e,p,q,before,after,
  {creatorIds:[e.sourceEntityId],acceptCard,acceptDirectCard:output,removedEntityId:e.sourceEntityId,...mergeEvidence});
 if(acquired.confirmed){
  action.randomMinionSaleReceipt={...acquired,...saleProof.receivedQuantity(e.requested,acquired.generatedCount),status:'confirmed',
   ...(sale?{saleFrameId:sale.frameId}:{})};
  action.generatedAcquisitionReceipt=action.randomMinionSaleReceipt;
  return true;
 }
 const mergeObserved=q.generatedAcquisition.rows.some(r=>r.tags.ZONE==='HAND'&&r.tags.PREMIUM===1&&!p.existingIds.includes(r.id));
 if(mergeObserved)return false;
 if(!payout.verifyArrivals(e,p,q,before,after,{acceptCard}))return false;
 const old=new Set(e.handBefore.map(r=>r.id));action.randomMinionSaleReceipt={status:'confirmed',generatedCount:e.arrivals,
  ...saleProof.receivedQuantity(e.requested,e.arrivals),incomingIds:after.handCards.filter(r=>!old.has(r.id)).map(r=>r.id),
  ...(sale?{saleFrameId:sale.frameId}:{})};return true;
}
module.exports={IDS,STAGES,ruleFor,expected,validateAction,capture,verify,settleJoined};
