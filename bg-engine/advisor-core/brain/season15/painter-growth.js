'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const {SEASON_15_BUILD,seasonCardData}=require('../../data/season-card-data');
const current=require('../../data/current-visible-state'),activity=require('../../data/current-activity');
const slots=require('../../data/current-script-slots');
const painter=/^BG33_893(?:_G)?$/,squad=/^BG37_Giant_902(?:_G)?$/,endPainter=/^BG34_Giant_319(?:_G)?$/;
const endImprovement='played-tier-end-turn-improvement';
const isCarrier=cardId=>painter.test(cardId)||squad.test(cardId)||endPainter.test(cardId);
const isSource=source=>['played-tier-murloc','played-tier-board-growth',endImprovement].includes(source.family);
const markId=source=>source.family==='played-tier-murloc'?'BG33_893e':'BG37_Giant_902e';
const num=n=>Number.isSafeInteger(n)&&n>=0;
const type=e=>e.tags.CARDTYPE;
const stats=e=>[e.tags.ATK,e.tags.HEALTH];
const own=(entity,owner,zone,types=['MINION'])=>entity?.tags.CONTROLLER===owner&&current.visible(entity,{types,zones:[zone]});
const rated=e=>current.currentTag(e,'TECH_LEVEL')&&Number.isInteger(e.tags.TECH_LEVEL)&&e.tags.TECH_LEVEL>0?e.tags.TECH_LEVEL:null;
const boundary=reason=>({status:'observation_boundary',reason,sources:[]});

function bind(runtime,readRaces,projectStats) {
  function inspect(node,played,cards,{magnetic=false}={}) {
    const none={status:'not-applicable',sources:[]};
    if(node?.clientBuild!==SEASON_15_BUILD||node.mode!=='solo')return none;
    const carriers=node.board.filter(e=>isCarrier(e.cardId)&&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true);
    if(!carriers.length)return none;
    const owner=node.playerId,context=runtime.stamp(node),cardFor=id=>cards?.getCard?.(id,false);
    const tier=rated(played);
    if(!context||!own(played,owner,'HAND',['MINION','SPELL','BATTLEGROUND_SPELL'])||tier===null)
      return boundary('painter-played-tier-unobserved');
    const bound=carriers.map(source=>{
      const exact=seasonCardData(SEASON_15_BUILD).card(source.cardId),card=cardFor(source.cardId),murloc=painter.test(source.cardId),
        endTurn=endPainter.test(source.cardId);
      const [attack,health]=[1,2].map(n=>slots.read(source,n).value),limit=endTurn?3:murloc?slots.read(source,3).value:null;
      if(!own(source,owner,'PLAY')||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
        ||!exact||card?.dbfId!==exact.dbfId||card.text!==exact.text||![attack,health].every(num)||murloc&&!num(limit))return null;
      return {family:endTurn?endImprovement:murloc?'played-tier-murloc':'played-tier-board-growth',
        entityId:source.id,cardId:source.cardId,dbfId:exact.dbfId,controller:owner,
        attack,health,...(limit!==null?{limit}:{}),...(endTurn?{after:[attack+exact.scriptNums[0],health+exact.scriptNums[1]]}:{}),
        playedTier:tier,context,recipients:[]};
    });
    if(bound.includes(null))return boundary('painter-current-source-unobserved');
    const matched=bound.filter(row=>row.limit==null||tier<=row.limit);
    if(!matched.length)return none;
    const statGrants=matched.filter(source=>source.family!==endImprovement);
    if(magnetic&&statGrants.length)return boundary('painter-magnetic-recruit-order-unobserved');
    if(!statGrants.length)return {status:'known',sources:matched};
    for(const unit of [...node.board,...(type(played)==='MINION'?[played]:[])]){
      if(activity.read(unit,'DORMANT').value===true)continue;
      for(const source of statGrants){
        if(source.family==='played-tier-murloc'){
          const race=readRaces(unit,node,cardFor);
          if(!race)return boundary('painter-current-effective-race-unobserved');
          if(!race.races.some(r=>r==='MURLOC'||r==='ALL'))continue;
        }else{
          const unitTier=rated(unit);
          if(unitTier===null)return boundary('tier-play-growth-recipient-tier-unobserved');
          if(unitTier<tier)continue;
        }
        if(!own(unit,owner,unit.id===played.id?'HAND':'PLAY')||!stats(unit).every(num))
          return boundary('tier-play-growth-current-recipient-unobserved');
        source.recipients.push({id:unit.id,cardId:unit.cardId,stats:stats(unit)});
      }
    }
    return {status:'known',sources:matched};
  }

  function project(draft,sources,cards,playedEntityId) {
    for(const source of sources){
      if(source.family===endImprovement){
        const carrier=draft.board.find(e=>e.id===source.entityId&&e.cardId===source.cardId);
        if(!carrier)return 'painter-source-left-board';
        const [attack,health]=source.after;
        carrier.tags={...carrier.tags,TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health};
        carrier.scriptDataNum1=attack;
        carrier.scriptDataNum2=health;
        continue;
      }
      if(!source.recipients.length)continue;
      const carrier=draft.board.find(e=>e.id===source.entityId&&e.cardId===source.cardId);
      if(!carrier)return 'painter-source-left-board';
      const result=projectStats(draft,carrier,{cards,projectedOrder:true,primaryEndOnly:true,
        primaryStatSequence:source.recipients.map(row=>({targetId:row.id,targetZone:'BOARD',attack:source.attack,health:source.health}))});
      if(result.status!=='modeled'||result.unpriced?.length)return 'painter-applied-recruit-stats-unobserved';
      const effectId=source.family==='played-tier-murloc'?'painter-tier-play-growth':source.family;
      draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.map(event=>({...event,
        sourceId:String(source.entityId),targetId:String(event.targetId),effectId:`${effectId}:${playedEntityId}`,
        phase:'recruit',lifetime:'permanent',benefit:event.attack+event.health,uncertainty:'deterministic'}))];
    }
    return null;
  }

  function validate(state,action,cardFor) {
    const ctx=runtime.fromState(state,cardFor),played=ctx?.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
    return equal(inspect(ctx,played,{getCard:cardFor},{magnetic:!!action.magneticExpected}).sources,
      action.playedCardGrowthExpected.sources.filter(isSource));
  }

  function capture(state,action) {
    const ledger=state.parser.lifeResourceLedger(),sources=action.playedCardGrowthExpected.sources.filter(isSource);
    const recipients=new Set(sources.flatMap(row=>row.recipients.map(e=>e.id)));
    const markIds=new Set(sources.map(markId));
    const counters=sources.filter(source=>source.family===endImprovement).map(source=>{
      const entity=state.entities.get(source.entityId);
      if(!own(entity,source.controller,'PLAY')||entity.cardId!==source.cardId)return null;
      const entityNow=state.currentEntity?.(entity)??entity;
      return {id:entity.id,pair:[1,2].map(n=>slots.read(entityNow,n).value),
        changes:[1,2].map(n=>entity.tagSources?.['TAG_SCRIPT_DATA_NUM_'+n])};
    }).filter(Boolean);
    const marks=[...state.entities.values()].filter(e=>markIds.has(e.cardId)&&e.tags.CARDTYPE==='ENCHANTMENT'
      &&e.tags.ZONE==='PLAY'&&recipients.has(e.tags.ATTACHED)).map(e=>({id:e.id,cardId:e.cardId,zone:'PLAY',creator:e.tags.CREATOR,
        creatorDbfId:e.tags.CREATOR_DBID,attached:e.tags.ATTACHED,owner:e.tags.CONTROLLER,first:e.tagSources?.ATTACHED,
        transitions:e.zoneTransitions??[],stats:[slots.read(e,1).value,slots.read(e,2).value],
        ...(e.cardId==='BG37_Giant_902e'?{statSources:['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].map(key=>
          current.currentTag(e,key)?e.tagSources?.[key]:null)}:{})}));
    return {context:runtime.observedStamp(state),line:state.parser.lineNumber,stream:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
      marks,counters,frames:ledger.identityFrames.filter(f=>f.painterPlay||f.painterTrigger),
      recipients:[...recipients].map(id=>state.entities.get(id)).filter(Boolean)
        .map(row=>({id:row.id,cardId:row.cardId,owner:row.tags.CONTROLLER,zone:row.tags.ZONE,stats:stats(row)}))};
  }
  return {inspect,project,validate,capture,verify,isSource};
}

function verify(source,action,before,after) {
  if(source.family!==endImprovement&&!source.recipients.length)return true;
  const p=before.painterGrowthProof,q=after.painterGrowthProof;
  if(!p||!q||p.lost||q.lost||p.stream!==q.stream||p.epoch!==q.epoch
    ||!equal(source.context,p.context)||!equal(p.context,q.context))return false;
  const closed=f=>f.completed&&f.channel==='PowerTaskList'&&f.line>p.line&&f.completedAtSource.line<=q.line;
  const play=q.frames.find(f=>f.painterPlay&&closed(f)&&f.type==='PLAY'&&f.entityId===action.entityId
    &&f.cardId===action.cardId&&f.owner===source.controller);
  if(!play)return false;
  const trigger=q.frames.find(f=>f.painterTrigger&&closed(f)&&f.entityId===source.entityId&&f.cardId===source.cardId
    &&f.owner===source.controller&&f.parents.some(parent=>parent.frameId===play.frameId));
  if(!trigger)return false;
  if(source.family===endImprovement){
    const old=p.counters?.find(row=>row.id===source.entityId),next=q.counters?.find(row=>row.id===source.entityId);
    return equal(old?.pair,[source.attack,source.health])&&equal(next?.pair,source.after)
      &&next.changes.every(change=>change?.channel==='PowerTaskList'&&change.line>trigger.line&&change.line<=play.completedAtSource.line);
  }
  const isSquad=source.family==='played-tier-board-growth',gain=[source.attack,source.health];
  const own=q.marks.filter(mark=>{
    if((mark.cardId??'BG33_893e')!==markId(source)||mark.creatorDbfId!==source.dbfId||mark.owner!==source.controller)return false;
    if(mark.creator===source.entityId&&current.newAttachmentInFrame(mark,trigger,p.marks))return equal(mark.stats,gain);
    if(!isSquad)return false;
    // A retained Timewarp buff increments its existing mark in this trigger.
    // The creator tag can still point at the pre-combat body after a copy.
    const prior=p.marks.find(e=>e.id===mark.id&&e.cardId===mark.cardId&&e.owner===mark.owner
      &&e.creator===mark.creator&&e.creatorDbfId===mark.creatorDbfId&&e.attached===mark.attached);
    return prior?.stats.every(num)&&mark.stats.every(num)
      &&mark.statSources?.every(s=>s?.channel==='PowerTaskList'&&s.line>trigger.line&&s.line<=trigger.completedAtSource.line)
      &&equal(mark.stats.map((amount,index)=>amount-prior.stats[index]),gain);
  });
  if(own.length!==source.recipients.length)return false;
  return source.recipients.every(row=>{
    const mark=own.find(e=>e.attached===row.id),prior=p.recipients.find(e=>e.id===row.id),now=q.recipients.find(e=>e.id===row.id);
    return mark&&prior?.cardId===row.cardId&&equal(prior.stats,row.stats)
      &&now?.cardId===row.cardId&&now.zone==='PLAY'&&now.owner===source.controller
      &&now.stats[0]>=row.stats[0]+source.attack&&now.stats[1]>=row.stats[1]+source.health;
  });
}

module.exports={bind,isCarrier,isSource};
