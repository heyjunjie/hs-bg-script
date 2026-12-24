'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const {seasonCardData,SEASON_15_BUILD}=require('../../data/season-card-data');
const current=require('../../data/current-visible-state'),activity=require('../../data/current-activity');
const slots=require('../../data/current-script-slots');
const match=id=>/^BG31_300(?:_G)?$/.test(id||'');
const supported=(ctx,id)=>ctx?.mode==='solo'&&ctx.clientBuild===SEASON_15_BUILD&&match(id);
const spell='BG28_814',marker='BG28_814e';
const integer=value=>Number.isSafeInteger(value)&&value>=0;

function roarPair(ctx,cardFor){
  const fixed=seasonCardData(SEASON_15_BUILD).card(spell),card=cardFor(spell);
  if(card?.dbfId!==fixed.dbfId||card.text!==fixed.text)return null;
  const quality=require('../global-info-state').select(ctx);
  const axes=['TavernSpellAttackBuff','TavernSpellHealthBuff'];
  return { spellDbfId:fixed.dbfId, pair:axes.map((key,i)=>fixed.scriptNums[i]+(quality?.[key]??0)) };
}

function captureMarks(state,recipients,spellDbfId){
  const targets=new Set(recipients.map(row=>row.id));
  return [...state.entities.values()].filter(mark=>mark.cardId===marker&&mark.tags.CARDTYPE==='ENCHANTMENT'
    &&targets.has(mark.tags.ATTACHED)&&mark.tags.CREATOR_DBID===spellDbfId&&mark.tags.ZONE==='PLAY')
    .map(mark=>({id:mark.id,targetId:mark.tags.ATTACHED,owner:mark.tags.CONTROLLER,creator:mark.tags.CREATOR,
      first:mark.tagSources?.ATTACHED,zone:'PLAY',transitions:mark.zoneTransitions??[],pair:[slots.read(mark,1).value,slots.read(mark,2).value]}));
}

function recordRoarChange(frame,mark,tag,prev,value,source,initial){
  if(frame?.type!=='POWER'||frame.cardId!==spell||!['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].includes(tag)
    ||source?.channel!=='PowerTaskList'||!integer(value))return;
  const before=integer(prev)?prev:initial?0:null;
  if(before!=null&&value>before)(frame.roarMarkChanges??=[]).push({id:mark.id,axis:tag.endsWith('1')?0:1,amount:value-before});
}

function settledMarks(actor,closed,frames,prior,latest,recipients,count){
  const targets=new Map(recipients.map(row=>[row.id,row]));
  const casts=frames.filter(frame=>closed(frame)&&frame.cardId===spell&&frame.type==='POWER'&&frame.owner===actor.owner
    &&frame.parents.some(parent=>parent.frameId===actor.frameId)&&targets.has(frame.targetId));
  if(casts.length!==recipients.length*count||recipients.some(row=>casts.filter(frame=>frame.targetId===row.id).length!==count))return null;
  const records=[];
  const increase=(frame,id,axis)=>(frame.roarMarkChanges??[]).filter(change=>change.id===id&&change.axis===axis)
    .reduce((sum,change)=>sum+change.amount,0);
  for(const frame of casts){
    const matches=latest.filter(mark=>mark.targetId===frame.targetId&&mark.owner===actor.owner&&mark.pair.every(integer));
    const fresh=matches.find(mark=>mark.creator===frame.entityId&&current.newAttachmentInFrame(mark,frame,prior));
    const updated=fresh??matches.find(mark=>[0,1].every(axis=>increase(frame,mark.id,axis)>0));
    if(!updated)return null;
    const pair=updated.pair.map((value,axis)=>increase(frame,updated.id,axis)||(fresh?value-casts.filter(next=>next.line>frame.line)
      .reduce((sum,next)=>sum+increase(next,updated.id,axis),0):0));
    if(!pair.every(n=>integer(n)&&n>0))return null;
    records.push({id:updated.id,targetId:frame.targetId,pair});
  }
  return records;
}

function bind(runtime,battlecryRepeats,readRaces) {
  function inspect(ctx,action,cardFor) {
    if(!supported(ctx,action.cardId)||action.kind!=='play')return null;
    const context=runtime.stamp(ctx),source=ctx.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
    const target=ctx.board.find(e=>e.id===action.target),exact=seasonCardData(SEASON_15_BUILD).card(action.cardId);
    const card=cardFor(action.cardId);
    if(!context||!source||!target||card?.dbfId!==exact.dbfId||card.text!==exact.text
      ||source.tags.CONTROLLER!==ctx.playerId||target.tags.CONTROLLER!==ctx.playerId
      ||!current.visible(source,{types:['MINION'],zones:['HAND']})||!current.visible(target,{types:['MINION'],zones:['PLAY']})
      ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
      ||activity.read(target,'DORMANT').value!==false)return null;
    const repeats=battlecryRepeats(ctx,cardFor,{source});
    const roar=roarPair(ctx,cardFor);
    if(!Number.isSafeInteger(repeats.count)||repeats.consumed?.length||!roar)return null;
    return {context,sourceId:source.id,sourceCardId:source.cardId,targetId:target.id,targetCardId:target.cardId,
      count:repeats.count*(source.cardId.endsWith('_G')?2:1),...roar};
  }

  function buildCandidates({brain,ctx,action,entity,durationMs}) {
    const cardFor=id=>brain.card(id);
    return [...new Set(action.targets)].flatMap(target=>{
      const input={...action,target}, bind=node=>{
        const e=inspect(node,input,cardFor);
        return e?{...input,seasonRoarExpected:e}:null;
      }, initial=bind(ctx);
      return initial?[{action:initial,actionForState:bind,validate:node=>!!bind(node),cost:0,durationMs,
        addBoard:entity,handEntity:entity.id,terminal:true,modelBoundary:'echoing-roar-attachments-await-observation',
        apply(draft,node){
          const e=bind(node)?.seasonRoarExpected;
          return !!e&&require('./held-tavern-spells').projectSpellMarks(draft,{...e,marker,
            recipients:[{id:e.targetId,cardId:e.targetCardId,owner:e.context.playerId}]});
        }}]:[];
    });
  }
  function validate(state,action,cardFor) {
    return equal(inspect(runtime.fromState(state,cardFor),action,cardFor),action.seasonRoarExpected);
  }
  function capture(state,action,cardFor) {
    const e=action.seasonRoarExpected,ledger=state.parser.lifeResourceLedger(),target=state.entities.get(e.targetId);
    const marks=captureMarks(state,[{id:e.targetId}],e.spellDbfId);
    const frames=ledger.identityFrames.filter(frame=>frame.cardId===e.sourceCardId&&frame.entityId===e.sourceId
      ||frame.cardId===spell&&frame.targetId===e.targetId);
    const expected=state.entities.get(e.sourceId)?.tags.ZONE==='HAND'?inspect(runtime.fromState(state,cardFor),action,cardFor):null;
    return {line:state.parser.lineNumber,stream:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
      context:runtime.observedStamp(state),expected,frames,marks,
      target:target&&{id:target.id,cardId:target.cardId,zone:target.tags.ZONE,owner:target.tags.CONTROLLER}};
  }
  return {buildCandidates,validate,capture};
}

function verify(action,before,after) {
  const e=action.seasonRoarExpected,p=before.seasonRoarProof,q=after.seasonRoarProof;
  if(!p||!q||p.lost||q.lost||!equal(e,p.expected)||!equal(p.context,q.context)
    ||p.stream!==q.stream||p.epoch!==q.epoch||before.entity?.zone!=='HAND'||after.entity?.zone!=='PLAY'
    ||after.entity?.id!==e.sourceId||after.entity.cardId!==e.sourceCardId||after.entity.controller!==e.context.playerId
    ||q.target?.id!==e.targetId||q.target.cardId!==e.targetCardId||q.target.owner!==e.context.playerId||q.target.zone!=='PLAY')return 'unobserved';
  const closed=frame=>frame.completed&&frame.channel==='PowerTaskList'&&frame.line>p.line&&frame.completedAtSource.line<=q.line;
  const actor=q.frames.find(frame=>closed(frame)&&frame.type==='PLAY'&&frame.cardId===e.sourceCardId
    &&frame.entityId===e.sourceId&&frame.owner===e.context.playerId&&frame.targetId===e.targetId);
  if(!actor)return 'unobserved';
  const settled=settledMarks(actor,closed,q.frames,p.marks,q.marks,[{id:e.targetId}],e.count);
  if(!settled)return 'unobserved';
  action.seasonRoarReceipt={status:'confirmed',targetId:e.targetId,marks:settled.map(({id,pair})=>({id,pair})),futureGrowthConfirmed:false};
  return 'confirmed';
}
module.exports={supported,bind,verify,roarPair,captureMarks,recordRoarChange,settledMarks,spell,marker};
