'use strict';

// Reconstruct the obligation from existing authoritative choice/arrival records.
// No synthetic enchantment, second history, or card-name based inheritance.
const ID='BG34_888',ATTACHMENT='BG34_888e',schema='same-turn-discovered-play-death/v1',
 equal=require('node:util').isDeepStrictEqual,context=require('./spell-runtime-context');
function definitionBound(cardFor){
 const c=cardFor?.(ID),s=require('./hand-known-spells').SPECS[ID];
 return !!c&&c.id===ID&&c.dbfId===s.dbfId&&c.type===s.type&&c.set===s.set&&c.text===s.text&&c.cost===s.cost;
}
function appliedAttachment(state,unit,sourceId,arrival){
 const owner=unit.tags.CONTROLLER;
 const play=arrival.causes.find(frame=>frame.type==='PLAY'&&frame.cardId===ID&&frame.entityId===sourceId&&frame.owner===owner);
 const current=require('../data/current-visible-state');
 if(!play||unit.tags.IMMOLATING!==1||!current.currentTag(unit,'IMMOLATING'))return null;
 const proof=state.enchantmentsOn(unit.id).find(mark=>{
  const raw=state.entities.get(mark.entityId),tags=raw?.tags;
  return raw?.cardId===ATTACHMENT&&tags.ZONE==='PLAY'&&tags.CARDTYPE==='ENCHANTMENT'
   &&tags.CONTROLLER===owner&&tags.ATTACHED===unit.id&&tags.CREATOR===sourceId&&tags.CREATOR_DBID===126957
   &&['ATTACHED','CREATOR','CREATOR_DBID'].every(tag=>current.currentTag(raw,tag))
   &&raw.zoneTransitions?.some(move=>move.from==='SETASIDE'&&move.to==='PLAY'&&move.line>arrival.line
    &&move.channel==='PowerTaskList'&&move.causes?.some(frame=>frame.frameId===play.frameId));
 });
 return proof?.entityId??null;
}
function observe(state,cardFor){
 const stamp=context.observedStamp(state);
 if(!stamp||!definitionBound(cardFor))return [];
 return [...(state.choiceHistory?.values()||[])].filter(h=>h.source===ID&&h.gameId===stamp.gameId
  &&h.turn===stamp.turn&&h.playerId===stamp.playerId).flatMap(h=>{
   const s=require('./triple-discovery-receipt').selection(state,h,null,cardFor);
   if(!s?.actualGainConfirmed)return [];
   return [{schema,context:stamp,entityId:s.arrivalEntityId,cardId:s.selectedCardId,
    sourceEntityId:s.sourceEntityId,sourceCardId:ID,choiceId:s.choiceId,arrivalLine:s.arrivalLine}];
  });
}
function binding(ctx,entityId){
 const stamp=context.stamp(ctx),held=ctx.hand?.find(e=>(e.id??e.entityId)===entityId);
 if(!stamp||!held||held.tags?.ZONE!=='HAND'||held.tags.CONTROLLER!==stamp.playerId)return null;
 return ctx.playDeathObligations?.find(e=>e.schema===schema&&e.entityId===entityId&&e.cardId===held.cardId
  &&e.sourceCardId===ID&&equal(e.context,stamp))??null;
}
function capture(state,action,cardFor){
 const e=state.entities.get(action.entityId),ledger=state.parser?.lifeResourceLedger?.();
 return {context:context.observedStamp(state),line:state.parser?.lineNumber,streamId:ledger?.streamId,
  epoch:ledger?.epoch,lost:ledger?.lost,openFrameIds:ledger?.frames.map(f=>f.frameId),
  obligation:observe(state,cardFor).find(r=>r.entityId===action.entityId&&r.cardId===action.cardId)??null,
  entity:e?{entityId:e.id??e.entityId,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE}:null,
  transitions:structuredClone(e?.zoneTransitions||[])};
}
function verify(action,before,after){
 const e=action.playDeathExpected,p=before?.playDeathProof,q=after?.playDeathProof;
 if(action.kind!=='play'||e?.schema!==schema||e.entityId!==action.entityId||e.cardId!==action.cardId
  ||e.sourceCardId!==ID||!equal(e,p?.obligation)||!equal(e,q?.obligation)
  ||!equal(e.context,p.context)||!equal(e.context,q.context)||p.lost||q.lost
  ||typeof p.streamId!=='string'||p.streamId!==q.streamId||p.epoch!==q.epoch
  ||!Number.isSafeInteger(p.line)||!Number.isSafeInteger(q.line)||q.line<=p.line
  ||p.entity?.zone!=='HAND'||p.entity.cardType!=='MINION'||p.entity.cardId!==e.cardId
  ||p.entity.controller!==e.context.playerId||q.entity?.cardId!==e.cardId
  ||q.entity.controller!==e.context.playerId)return false;
 const moves=q.transitions.filter(t=>t.cardId===e.cardId&&t.channel==='PowerTaskList'&&!t.initial
   &&t.line>p.line&&t.line<=q.line),
  play=moves.find(t=>t.from==='HAND'&&t.to==='PLAY'&&t.line>e.arrivalLine&&t.causes?.some(f=>
   f.type==='PLAY'&&f.entityId===e.entityId&&f.cardId===e.cardId&&f.owner===e.context.playerId
   &&f.channel==='PowerTaskList'&&f.line>p.line&&f.line<=t.line)),
  frame=play?.causes.find(f=>f.type==='PLAY'&&f.entityId===e.entityId&&f.cardId===e.cardId&&f.owner===e.context.playerId),
  death=frame?.frameId!=null&&moves.find(t=>t.from==='PLAY'&&t.to==='GRAVEYARD'&&t.line>play.line&&t.causes?.some(f=>
   f.frameId===frame.frameId&&f.type==='PLAY'&&f.entityId===e.entityId&&f.cardId===e.cardId
   &&f.owner===e.context.playerId&&f.line===frame.line));
 action.playDeathReceipt={...e,schema:'same-turn-discovered-play-death-result/v1',
  status:death?'confirmed-death':play?'confirmed-input-death-unobserved':'input-unobserved',
  inputAccepted:!!play,deathConfirmed:!!death,actualGainConfirmed:false,trainingLabel:false,
  ...(play?{playLine:play.line,playFrameId:frame.frameId}:{}),...(death?{deathLine:death.line}:{}),
  nativeCallbackStatus:'unobserved',scope:'actual same-entity deployment and death; callback rewards, silence and triple inheritance require independent evidence'};
 return !!death;
}
function decorate(candidate,ctx){
 const action=candidate.action,e=action?.kind==='play'&&binding(ctx,action.entityId);
 if(!e)return candidate;
 const physical=candidate.addBoard&&(candidate.addBoard.id??candidate.addBoard.entityId)===e.entityId
  &&candidate.addBoard.cardId===e.cardId&&!action.magneticExpected&&!action.magneticOnly,
  resolve=candidate.actionForState;
 return {...candidate,action:{...action,playDeathExpected:e},
  actionForState:(node,...args)=>{
   const a=resolve?resolve(node,...args):action,expected=a&&binding(node,a.entityId);
   return a&&expected?{...a,playDeathExpected:expected}:null;
  },...(!physical?{forecastOnly:true,tombDeathUnsupported:true,modelBoundary:'tomb-play-death-inheritance-unobserved'}:{})};
}
// This owns only the post-deployment death. Payment, the physical play and
// all normal play callbacks have already gone through the common transition.
function complete(node,candidate,base,{cards,forecastBudget=null}={}){
 const e=candidate.action?.playDeathExpected;
 if(!e)return base;
 const fail=reason=>({status:'unsupported',reasons:[reason]});
 if(candidate.tombDeathUnsupported||!candidate.addBoard||candidate.action.magneticExpected||candidate.action.magneticOnly)
  return fail('TOMB_PLAY_DEATH_INHERITANCE_UNOBSERVED');
 return projectDeath(base,e,{cards,forecastBudget,consumeObligation:true});
}
// Offer previews have no arrival proof and must never create an obligation.
// They share only the post-play native death calculation with actual plays.
function previewComplete(node,candidate,base,options={}){
 return projectDeath(base,{entityId:candidate.action.entityId,cardId:candidate.action.cardId,
  context:{playerId:node.playerId},sourceCardId:ID,previewOnly:true},options);
}
function projectDeath(base,e,{cards,forecastBudget=null,consumeObligation=false}={}){
 const fail=reason=>({status:'unsupported',reasons:[reason]});
 if(!base.nextState||!['known','observation_boundary'].includes(base.status))return base;
 const records=new Map(),unpriced=[],outcomes=[],projections=[];
 for(const state of new Set([base.nextState,...(base.admissibleOutcomes?.outcomes||[])])){
  const source=state.board.find(row=>(row.id??row.entityId)===e.entityId
   &&row.cardId===e.cardId&&row.tags?.CONTROLLER===e.context.playerId&&row.tags.ZONE==='PLAY');
  if(!source){
   if(base.status!=='known'||state.hand.some(row=>(row.id??row.entityId)===e.entityId))
    return fail('TOMB_PLAY_DEATH_NORMAL_DEPARTURE_UNOBSERVED');
   const departed=structuredClone(state);
   if(consumeObligation)departed.playDeathObligations=(departed.playDeathObligations||[]).filter(row=>!equal(row,e));
   records.set(state,[departed]);outcomes.push(departed);
   projections.push({status:'already-departed-in-normal-play',actualGainConfirmed:false});
   continue;
  }
  const enumeration=require('./sdk-end-turn').enumerate(state,e.entityId,
   {cards,forecastBudget,projectedOrder:true,primaryRecruitDeath:{targetId:e.entityId}});
  if(enumeration.status!=='enumerated')return fail(enumeration.reason??'TOMB_RECRUIT_DEATH_NATIVE_UNSUPPORTED');
  const local=[];
  for(const world of enumeration.worlds){
   const projected=world.result,draft={...structuredClone(state),...world.draft};
   require('./tavern-spell-primary').projectQualityChange(draft,projected.nativeGlobalGrowth?.delta??{},id=>cards.getCard(id,false));
   if(consumeObligation)draft.playDeathObligations=(draft.playDeathObligations||[]).filter(row=>!equal(row,e));
   draft.transitionEvents=[...(state.transitionEvents||[]),...(world.events||[]).map(row=>({...row,
    sourceId:String(e.entityId),targetId:String(row.targetId??e.entityId),effectId:'tomb-turning-play-death',
    phase:'recruit',uncertainty:enumeration.worlds.length>1?'admissible-not-probabilistic':'deterministic',actualGainConfirmed:false}))];
   if(projected.unpriced?.length){
    unpriced.push(...projected.unpriced);
    draft.flags={...draft.flags,tombPlayDeathObservationRequired:true};
   }
   local.push(draft);outcomes.push(draft);
   projections.push({implementation:projected.implementation,choices:world.choices,
    unpriced:projected.unpriced||[],actualGainConfirmed:false});
  }
  records.set(state,local);
 }
 const boundary=unpriced.length>0,nextState=records.get(base.nextState)[0];
 return {...base,status:boundary?'observation_boundary':base.status,nextState,events:nextState.transitionEvents,
  ...(boundary?{reasons:[...(base.reasons||[]),...new Set(unpriced)]}:{}),
  playDeathProjection:{...e,scope:boundary?'current-input-only':'native-recruit-death',
   nativeCallbackStatus:boundary?'unpriced':'modeled',unpriced:[...new Set(unpriced)],outcomes:projections,
   actualGainConfirmed:false,executionAuthority:false},
  ...(base.admissibleOutcomes||outcomes.length>1?{admissibleOutcomes:{...base.admissibleOutcomes,
   scope:'admissible-not-probabilistic',completeTransitions:true,expectedCount:outcomes.length,outcomes,
   source:{scope:'tomb-turning-native-death',entityId:e.entityId,cardId:e.cardId,deathOrigin:e,
    ...(base.admissibleOutcomes?.source?{priorSource:base.admissibleOutcomes.source}:{})},
   ...(boundary?{terminalObservation:true}:{})}}:{})};
}
module.exports={ID,definitionBound,appliedAttachment,observe,binding,capture,verify,decorate,complete,previewComplete};
