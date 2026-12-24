'use strict';

const equal=require('node:util').isDeepStrictEqual,
 catalog=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),
 runtime=require('./spell-runtime-context'),
 identity=require('../life-resource-events'),
 inventory=require('./activation-spell-payout'),
 portrait=require('./undead-sacrifice-models').plaguewalker,
 undead=require('./undead-player-bonus'),
 triple=require('./triple-reward'),
 graverobber=require('./graverobber');

const POWER_TASK='PowerTaskList',CHECKER='TB_BaconShop_CheckTriples',
 integer=n=>Number.isSafeInteger(n)&&n>=0;

function readEntity(state,entityId){
 const e=state.entities.get(entityId);
 return {id:entityId,cardId:e?.cardId,owner:e?.tags.CONTROLLER,zone:e?.tags.ZONE,cardType:e?.tags.CARDTYPE};
}

function capture(state,action,cardFor){
 const e=action.graverobberExpected,ctx=runtime.fromState(state,cardFor),
  context=runtime.observedStamp(state),owner=e?.context.playerId,
  binding=ctx?graverobber.inspect(ctx,action,cardFor):null,
  source=e?readEntity(state,e.sourceEntityId):null,
  target=e?readEntity(state,e.targetEntityId):null,
  frames=identity.captureIdentityFrames(state,[
   e&&state.entities.get(e.sourceEntityId),
   e&&state.entities.get(e.targetEntityId),
  ].filter(Boolean)),
  rebornBirths=e?identity.captureRebornBirths(state,ctx?.board||[],e.targetEntityId,e.targetCardId):[],
  aura=undead.observe(state,cardFor),
  checkers=(frames?.frames||[]).filter(f=>f.cardId===CHECKER&&f.type==='POWER'&&f.owner===owner).map(f=>{
   const raw=state.entities.get(f.entityId);
   return {frameId:f.frameId,id:f.entityId,current:current.currentTag(raw,'CREATOR'),
    creator:raw?.tags.CREATOR,cardId:raw?.cardId,owner:raw?.tags.CONTROLLER,type:raw?.tags.CARDTYPE};
  });
 return {
  ...inventory.captureArrivalInventory(state),
  context,line:state.parser?.lineNumber,binding,source,target,identity:frames,rebornBirths,
  portrait:portrait.capture(state,cardFor),aura,
  auraUpdate:aura&&state.entities.get(aura.auraEntityId)?.tagSources?.TAG_SCRIPT_DATA_NUM_1,
  generatedAcquisition:triple.captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId}),
  helpers:triple.captureRewardHelpers(state,cardFor),checkers,
 };
}

function causalFrames(e,p,q){
 const owner=e.context.playerId;
 if(!p.identity||!q.identity||p.identity.lost||q.identity.lost
  ||typeof p.identity.watermark?.streamId!=='string'
  ||p.identity.watermark.streamId!==q.identity.watermark?.streamId
  ||p.identity.watermark.epoch!==q.identity.watermark?.epoch
  ||!integer(p.line)||!integer(q.line)||q.line<=p.line)return null;
 const roots=f=>f.frameId>p.identity.watermark.frameSequence&&f.channel===POWER_TASK
  &&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===owner
  &&f.targetId===e.targetEntityId&&f.line>p.line,
  source=q.identity.bodies.find(b=>b.id===e.sourceEntityId),
  target=q.identity.bodies.find(b=>b.id===e.targetEntityId),
  play=source?.transitions.find(t=>t.cardId===e.sourceCardId&&!t.initial&&t.channel===POWER_TASK
   &&t.from==='HAND'&&t.to==='PLAY'&&t.line>p.line&&t.line<=q.line
   &&t.causes?.some(f=>f.type==='PLAY'&&roots(f))),
  outerCause=play?.causes.find(f=>f.type==='PLAY'&&roots(f)&&f.line<=play.line),
  outer=outerCause&&q.identity.frames.find(f=>f.frameId===outerCause.frameId&&f.completed
   &&f.completedAtSource?.channel===POWER_TASK&&f.completedAtSource.line>=play.line
   &&f.completedAtSource.line<=q.line&&!q.identity.open.some(o=>o.frameId===f.frameId));
 if(!outer)return null;
 const pulses=q.identity.frames.filter(f=>f.type==='POWER'&&roots(f)&&f.completed
  &&f.completedAtSource?.channel===POWER_TASK&&f.line>play.line
  &&f.completedAtSource.line<=outer.completedAtSource.line
  &&f.parents.some(parent=>parent.frameId===outer.frameId)
  &&!q.identity.open.some(o=>o.frameId===f.frameId)).sort((a,b)=>a.line-b.line);
 if(pulses.length<1||pulses.length>e.battlecryRepeats
  ||pulses.some((frame,i)=>frame.completedAtSource.line>=(pulses[i+1]?.line??Infinity)))return null;
 const primary=pulses[0],
  death=target?.transitions.find(t=>t.cardId===e.targetCardId&&!t.initial&&t.channel===POWER_TASK
   &&t.from==='PLAY'&&t.to==='GRAVEYARD'&&t.line>primary.line&&t.line<primary.completedAtSource.line
   &&t.causes?.some(f=>f.frameId===outer.frameId)&&t.causes?.some(f=>f.frameId===primary.frameId));
 return death?{outer,pulses,primary,death}:null;
}

function observedDeathrattle(e,p,q,frames){
 const amount=e.victimDeathrattleAttack;
 if(!(Number.isSafeInteger(amount)&&amount>0))return null;
 const {aura,auraUpdate}=q,prior=p.aura;
 if(!undead.ready(aura)||auraUpdate?.channel!==POWER_TASK||auraUpdate.line<=frames.death.line)return false;
 const deathrattle=q.identity.frames.find(f=>f.type==='TRIGGER'&&f.triggerKeyword==='DEATHRATTLE'
  &&f.entityId===e.targetEntityId&&f.cardId===e.targetCardId&&f.owner===e.context.playerId
  &&f.channel===POWER_TASK&&f.completed&&f.line>=frames.death.line&&f.line<=auraUpdate.line
  &&f.completedAtSource.line>=auraUpdate.line&&f.parents.some(a=>a.frameId===frames.outer.frameId));
 if(!deathrattle)return false;
 if(undead.ready(prior)){
  const old={...prior,health:null},next={...aura,health:null};
  if(!undead.verify({before:old,after:{...old,attack:old.attack+amount}},old,next,e.context.playerId))return false;
 }else if(aura.attack<amount)return false;
 return {before:prior?.attack??null,after:aura.attack,line:auraUpdate.line,delta:prior?amount:null};
}

function enteredUnder(row,to,frame){
 return row?.zoneTransitions?.some(z=>z.initial&&z.to===to&&z.cardId===row.cardId&&z.channel===POWER_TASK
  &&z.line>frame.line&&z.line<=frame.completedAtSource.line
  &&z.causes?.some(f=>f.frameId===frame.frameId&&f.entityId===frame.entityId&&f.cardId===frame.cardId&&f.owner===frame.owner));
}

function checkerFrames(p,q,pulses,cast,e){
 return q.identity.frames.filter(f=>{
  const prior=pulses.findLast(pulse=>pulse.completedAtSource.line<f.line);
  if(f.cardId!==CHECKER||f.type!=='POWER'||f.owner!==e.context.playerId||f.channel!==POWER_TASK
   ||!f.completed||!prior||f.completedAtSource.line>cast.completedAtSource.line
   ||!f.parents.some(parent=>parent.frameId===cast.frameId))return false;
  const checker=q.checkers.find(c=>c.frameId===f.frameId&&c.id===f.entityId);
  if(!checker?.current||checker.cardId!==CHECKER||checker.owner!==f.owner||checker.type!=='SPELL'
   ||p.existingIds.includes(checker.id)||p.helpers.playerEntityId!==q.helpers.playerEntityId)return false;
  const helper=p.helpers.helpers.find(h=>h.id===checker.creator);
  return !!helper&&helper.definitionBound&&helper.current&&helper.zone==='PLAY'&&helper.type==='ENCHANTMENT'
   &&helper.owner===f.owner&&helper.attached===p.helpers.playerEntityId
   &&f.parents.some(parent=>parent.type==='TRIGGER'&&parent.channel===POWER_TASK&&parent.entityId===helper.id
    &&parent.cardId===helper.cardId&&parent.owner===helper.owner&&parent.line>prior.completedAtSource.line);
 });
}

function verify(action,before,after){
 const e=action.graverobberExpected,p=before?.graverobberProof,q=after?.graverobberProof,owner=e?.context.playerId;
 if(e?.schema!=='graverobber-copy/v1'||action.kind!=='play'||!graverobber.IDS.has(action.cardId)
  ||action.cardId!==e.sourceCardId||action.entityId!==e.sourceEntityId||action.target!==e.targetEntityId
  ||!p||!q||!equal(p.binding,e)||!equal(p.context,e.context)||!equal(q.context,e.context)
  ||p.handMax!==e.handMax||q.handMax!==e.handMax
  ||!Number.isSafeInteger(before.gold)||before.gold!==after.gold
  ||[[p.source,q.source,e.sourceEntityId,e.sourceCardId],[p.target,q.target,e.targetEntityId,e.targetCardId]].every(
   ([a,b,eid,cid])=>[a,b].every(r=>r?.id===eid&&r.cardId===cid&&r.owner===owner&&r.cardType==='MINION'))===false
  ||p.source.zone!=='HAND'||q.source.zone!=='PLAY'||p.target.zone!=='PLAY'||q.target.zone!=='GRAVEYARD')return false;
 const frames=causalFrames(e,p,q);
 if(!frames)return false;
 const {outer,pulses,primary,death}=frames;
 let portraitArrivals=[];
 if(e.portraitSources?.length){
  if(!integer(p.handMax)||!p.hand.some(row=>row.id===e.sourceEntityId))return false;
  const expectedCount=Math.min(e.portraitSources.length,Math.max(0,p.handMax-p.hand.length+1));
  portraitArrivals=portrait.attributedHandArrivals(e,p,q,outer,primary,death,{throughLine:outer.completedAtSource.line});
  if(portraitArrivals.length!==expectedCount)return false;
 }
 const aura=observedDeathrattle(e,p,q,frames);
 if(aura===false)return false;
 const mysticEssenceArrivals=e.mysticEssence?inventory.mysticEssenceArrivals({
  priorInventory:p,nextInventory:q,sources:[e.mysticEssence],frames:q.identity.frames,
  owner,rootFrameId:primary.frameId,before,after}):[];
 const mysticHandArrivals=mysticEssenceArrivals.flatMap(entry=>{
  const row=q.hand.find(h=>h.id===entry.entityId);
  return row?[inventory.handRow(row)]:[];
 });
 const goldenPlayRewards=action.tripleExpected?.stage==='golden-play'
  ?(q.generatedAcquisition?.rows||[]).filter(row=>!p.existingIds.includes(row.id)
   &&['TB_BaconShop_Triples_01','BG28_810'].includes(row.cardId)&&row.tags.CONTROLLER===owner&&row.tags.ZONE==='HAND'
   &&enteredUnder(row,'HAND',outer)).map(inventory.handRow):[];
 const extraMap=new Map();
 for(const row of [...portraitArrivals,...mysticHandArrivals,...goldenPlayRewards])extraMap.set(row.id,row);
 const attributedHandArrivals=[...extraMap.values()],attributedIds=new Set(attributedHandArrivals.map(row=>row.id));
 const sourceDbfId=catalog[e.sourceCardId]?.identity.dbfId;
 if(!Number.isSafeInteger(sourceDbfId))return false;
 const sourceRows=(q.generatedAcquisition?.rows||[]).filter(row=>!p.existingIds.includes(row.id)
  &&row.tags.CREATOR===e.sourceEntityId&&row.tags.CREATOR_DBID===sourceDbfId);
 if(pulses.some(frame=>sourceRows.filter(row=>enteredUnder(row,'HAND',frame)).length>e.copyCountPerBattlecry))return false;
 const acceptSourceCopy=(entry,row)=>entry.cardType==='MINION'&&entry.cardId===e.copyCardId
  &&row?.tags.CREATOR===e.sourceEntityId&&row.tags.CREATOR_DBID===sourceDbfId
  &&pulses.some(frame=>enteredUnder(row,'HAND',frame));
 const requestedCopies=pulses.length*e.copyCountPerBattlecry,
  handRoom=Math.max(0,p.handMax-p.hand.length+1-attributedIds.size),
  handArrivalsExpected=Math.min(requestedCopies,handRoom),
  plainInventory=attributedIds.size?{...q,hand:q.hand.filter(row=>!attributedIds.has(row.id))}:q,
  plainAfter=attributedIds.size?{...after,handCards:after.handCards.filter(row=>!attributedIds.has(row.id))}:after,
  afterById=new Map((q.generatedAcquisition?.rows||[]).map(row=>[row.id,row])),
  copiesRetained=(p.generatedAcquisition?.rows||[]).filter(r=>r.id!==e.sourceEntityId&&r.id!==e.targetEntityId
   &&['PLAY','HAND'].includes(r.tags.ZONE)).every(r=>{
   const row=afterById.get(r.id);
   return row?.cardId===r.cardId&&row.tags.ZONE===r.tags.ZONE;
  });
 let result;
 if(copiesRetained&&inventory.verifyArrivals({...e,owner,arrivals:handArrivalsExpected,requested:requestedCopies},
  p,plainInventory,before,plainAfter,{removedEntityId:e.sourceEntityId,acceptCard:acceptSourceCopy,
   acceptCreator:(_r,row)=>row.tags.CREATOR===e.sourceEntityId})){
  const arrived=q.hand.filter(row=>!p.existingIds.includes(row.id)&&acceptSourceCopy(inventory.handRow(row),row));
  result={confirmed:true,generatedCount:arrived.length,burned:requestedCopies-arrived.length,
   incomingIds:arrived.map(row=>row.id),merges:[]};
 }else{
  const birthCard=triple.recruitDeathTripleCard(e.targetCardId);
  const selectedBoardArrivals=[],attributedBoardArrivals=[];
  for(const row of q.generatedAcquisition?.rows||[]){
   if(p.existingIds.includes(row.id))continue;
   const underOuter=row.zoneTransitions?.find(z=>z.initial&&z.to==='PLAY'&&z.cardId===row.cardId
    &&z.channel===POWER_TASK&&z.causes?.some(f=>f.frameId===outer.frameId));
   if(!underOuter)continue;
   if(row.tags.ZONE==='PLAY')attributedBoardArrivals.push(row.id);
   if(row.tags.CREATOR===e.targetEntityId&&(row.cardId===e.copyCardId||birthCard&&row.cardId===birthCard)
    &&underOuter.causes?.some(f=>f.frameId===primary.frameId||f.frameId===outer.frameId)){
    selectedBoardArrivals.push({entityId:row.id,cardId:row.cardId,arrivalLine:underOuter.line,stayed:row.tags.ZONE==='PLAY'});
   }
  }
  const totalRequested=selectedBoardArrivals.length+requestedCopies,
   totalArrivals=selectedBoardArrivals.length+handArrivalsExpected;
  result=triple.verifyGeneratedAcquisition({
   ...e,owner,heroCardId:p.generatedAcquisition?.heroCardId,requested:totalRequested,arrivals:totalArrivals,
  },p,q,before,after,{
   creatorIds:[e.sourceEntityId,e.targetEntityId],removedEntityIds:[e.sourceEntityId,e.targetEntityId],
   acceptCard:(entry,row)=>acceptSourceCopy(entry,row)
    ||selectedBoardArrivals.some(s=>s.entityId===row?.id&&s.cardId===entry.cardId),
   selectedBoardArrivals,attributedBoardArrivals,attributedHandArrivals,
   tripleCheckerFrames:checkerFrames(p,q,pulses,outer,e),
   matchEffectCause:(_z,frame)=>frame.frameId===outer.frameId?frame:null,
  });
  if(result.confirmed)action.generatedAcquisitionReceipt={...result,status:'confirmed'};
 }
 if(!result?.confirmed)return false;
 action.graverobberReceipt={
  schema:'graverobber-copy-result/v1',status:'confirmed',context:e.context,
  sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,
  targetEntityId:e.targetEntityId,targetCardId:e.targetCardId,copyCardId:e.copyCardId,
  pulses:pulses.length,targetDeathConfirmed:true,
  generatedCount:result.generatedCount,incomingIds:result.incomingIds,
  burned:result.burned,merges:result.merges,
  ...(portraitArrivals.length?{portraitArrivals}:{}),
  ...(aura?{undeadAttack:aura}:{}),
  ...(e.mysticEssence?{mysticEssenceArrivals}:{}),
  actualGainConfirmed:true,trainingLabel:false,
 };
 return true;
}

module.exports={capture,verify};
