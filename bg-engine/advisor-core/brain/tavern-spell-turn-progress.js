'use strict';
// Exact turn delta of the observed dedicated Tavern counter, with completed
// owned physical PLAY frames retained as its pending gate and known lower bound.
const FIELD='TavernSpellsCastThisTurn',current=require('../data/current-visible-state'),
 cardFor=id=>require('./elemental-turn-progress').cardFor(id);
const GAME_FIELD='TavernSpellsCastThisGame';
// The applied player tag holds the spell eligible for replay.
const { COPY_DBF_TAG, observedCopyDbf } = require('../data/tavern-spell-copy-dbf');
const preservesCopyOnDiscard=cardId=>cardId==='BG36_301t'||cardId==='BG36_371';
function classifyPlay(state,entity){
 const source=current.visible(entity,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND','PLAY']})
  ?require('./spell-trigger-source').spellTriggerSource(entity,cardFor,state.parser.clientBuild):'unknown';
 return {known:source!=='unknown',tavern:source==='tavern'};
}
function bindPlayTurnProgress(stateKey,frameKey,matchKey,cardTypes,classify){
 const intOk=n=>Number.isSafeInteger(n)&&n>=0;
 function onTurn(state,ev){
  const p=state.parser,s=p.appliedSource;
  if(!state.isBattlegrounds||ev.entity.id!==p.gameEntityId||ev.tag!=='TURN'||s?.channel!=='PowerTaskList'||ev.value===ev.prev)return;
  state[stateKey]=null;
  if(!intOk(ev.prev)||!intOk(ev.value)||ev.value<=ev.prev||ev.value%2!==1)return;
  const owner=state.humanPlayer()?.playerId;if(!intOk(owner)||owner<1)return;
  const ledger=p.lifeResourceLedger();state[stateKey]={gameId:state.gameId,turn:ev.value,owner,
   streamId:ledger.streamId,epoch:ledger.epoch,anchorLine:s.line,count:0,lastFrameId:0,pendingFrameId:null,unknown:false};
 }
 function currentAnchor(state,owner){
  const x=state[stateKey],ledger=state.parser?.lifeResourceLedger?.();
  return x&&x.gameId===state.gameId&&x.turn===state.turn&&x.owner===owner
   &&ledger&&x.streamId===ledger.streamId&&x.epoch===ledger.epoch&&!ledger.lost?x:null;
 }
 function readCount(state,owner){
  const x=state[stateKey],p=state.parser,ledger=p?.lifeResourceLedger?.();
  if(!x||x.unknown||x.gameId!==state.gameId||x.turn!==state.turn||x.owner!==owner
   ||!ledger||x.streamId!==ledger.streamId||x.epoch!==ledger.epoch||ledger.lost||x.pendingFrameId!=null
   ||ledger.frames.some(f=>f.frameId>x.lastFrameId&&f[frameKey]&&(!f[frameKey].known||f[frameKey][matchKey])))return null;
  return x.count;
 }
 function onStart(state,b){
  const x=state[stateKey];if(!x||x.unknown||b.type!=='PLAY'||b.observation?.channel!=='PowerTaskList'||x.turn!==state.turn)return;
  const raw=state.entities.get(b.entityId);
  if(!raw||cardTypes.includes(raw.tags.CARDTYPE)&&raw.tags.CONTROLLER==null){x.unknown=true;return;}
  if(raw.tags.CONTROLLER!==x.owner||!cardTypes.includes(raw.tags.CARDTYPE))return;
  if(x.pendingFrameId!=null)x.unknown=true;
  const e=state.currentEntity?.(raw)||raw,frame=state.parser.lifeResourceLedger().frames.find(f=>f.frameId===b.frameId),
   result=classify(state,e,x.owner);
  if(frame){
   frame[frameKey]={turn:x.turn,...result};
   if(!result.known||result[matchKey])x.pendingFrameId=frame.frameId;
  }
 }
 function onEnd(state,b){
  const x=state[stateKey],r=b[frameKey];
  if(!x||!r||r.turn!==x.turn||b.streamId!==x.streamId||b.epoch!==x.epoch||b.frameId<=x.lastFrameId)return;
  x.lastFrameId=b.frameId;if(x.pendingFrameId===b.frameId)x.pendingFrameId=null;
  if(!b.completed||!r.known){x.unknown=true;return;}
  if(r[matchKey])x.count++;
 }
 return {turn:onTurn,currentAnchor,read:readCount,start:onStart,end:onEnd};
}
const physical=bindPlayTurnProgress(
 'tavernSpellTurnProgress','tavernSpellTurnPlay','tavern',['SPELL','BATTLEGROUND_SPELL'],classifyPlay),
 integer=n=>Number.isSafeInteger(n)&&n>=0;
function actualGameCount(state,owner){
 const me=state.humanPlayer(),player=state.entities.get(me?.entityId),
  count=require('../bg-extras').currentPlayerGlobals(state,{player,playerId:owner,fields:[GAME_FIELD]})
   .globalInfo[GAME_FIELD];
 return integer(count)?count:null;
}
function copyHistoryCount(cast){
 return cast.tavernSpellsCastThisGame+(cast.nonReplacingBarrageCasts??0)+(cast.nonReplacingDiscardCasts??0);
}
const copyDbf=state=>observedCopyDbf(state.entities.get(state.humanPlayer()?.entityId));
function boundAppliedCast(state,owner,ledger){
 const cast=state.lastAppliedTavernCast;
 return cast&&state.gameId===cast.gameId&&state.phase==='recruit'&&state.turn>=cast.turn
  &&owner===cast.playerId&&ledger?.streamId===cast.castProof.streamId
  &&ledger.epoch===cast.castProof.epoch&&!ledger.lost
  &&actualGameCount(state,owner)===copyHistoryCount(cast)?cast:null;
}
function turn(state,ev){
 const previous=state.tavernSpellTurnProgress;
 physical.turn(state,ev);
 const anchor=state.tavernSpellTurnProgress;
 if(anchor&&anchor!==previous)anchor.gameCastBaseline=actualGameCount(state,anchor.owner);
}
function automaticCastPending(ledger,owner){
 return ledger.frames.some(frame=>frame.owner===owner
  &&(frame.ownedBarrageCast===true||frame.automaticSpells?.length||frame.discardTavernCast));
}
function read(state,owner){
 const lower=physical.read(state,owner);if(lower===null)return null;
 if(automaticCastPending(state.parser.lifeResourceLedger(),owner))return null;
 const anchor=physical.currentAnchor(state,owner),baseline=anchor.gameCastBaseline,current=actualGameCount(state,owner);
 if(!integer(baseline)||!integer(current))return null;
 const count=current-baseline;return integer(count)&&count>=lower?count:null;
}
function startDiscardCasts(state,frame,entity,owner,ledger){
 if(frame.type!=='TRIGGER'||frame.triggerKeyword!=='335'||frame.owner!==owner||!preservesCopyOnDiscard(frame.cardId)
  ||entity.tags.ZONE!=='GRAVEYARD')return;
 const move=entity.zoneTransitions?.findLast(z=>!z.initial&&z.cardId===frame.cardId&&z.channel==='PowerTaskList'
  &&z.from==='HAND'&&z.to==='GRAVEYARD'&&z.line<frame.line);
 if(!move)return;
 const parents=ledger.frames.slice(0,-1).filter(f=>f.owner===owner&&move.causes?.some(c=>c.frameId===f.frameId));
 if(!parents.length)return;
 const before=actualGameCount(state,owner);if(!integer(before))return;
 const cast=boundAppliedCast(state,owner,ledger),dbf=copyDbf(state);
 frame.discardTavernCast={before,turn:state.turn,children:[],
  actor:parents.findLast(f=>['PLAY','POWER'].includes(f.type)&&f.targetId===entity.id)??null,
  moveLine:move.line,
  physicalPlayId:parents.findLast(f=>f.ownedTavernCast)?.frameId??null,
  prior:cast&&dbf===cardFor(cast.cardId)?.dbfId?{cast,dbf}:null};
}
function endDiscardCasts(state,block,ledger){
 const parent=ledger.frames.at(-1),active=parent?.discardTavernCast;
 if(active&&block.type==='POWER'&&block.owner===parent.owner&&block.cardId===parent.cardId&&block.completed){
  const raw=state.entities.get(block.entityId),tags=raw?.tags;
  if(raw?.cardId===block.cardId&&tags.ZONE==='SETASIDE'&&tags.CREATOR===parent.entityId
   &&tags.CREATOR_DBID===cardFor(parent.cardId)?.dbfId&&tags.CONTROLLER===parent.owner
   &&require('./spell-trigger-source').spellTriggerSource(raw,cardFor)==='tavern'
   &&!active.children.some(c=>c.entityId===block.entityId))active.children.push({entityId:block.entityId,
    frameId:block.frameId,startLine:block.line,endLine:block.completedAtSource.line});
 }
 const batch=block.discardTavernCast;
 if(!batch||!block.completed||ledger.lost||batch.turn!==state.turn||batch.children.length!==2
  ||actualGameCount(state,block.owner)!==batch.before+batch.children.length)return;
 if(block.cardId==='BG36_301t'&&batch.actor){
  const source=state.entities.get(block.entityId);
  source.appliedDiscardCasts={actorEntityId:batch.actor.entityId,actorCardId:batch.actor.cardId,
   actorLine:batch.actor.line,sourceEntityId:block.entityId,owner:block.owner,moveLine:batch.moveLine,
   endLine:block.completedAtSource.line,children:batch.children};
 }
 const physical=ledger.frames.find(f=>f.frameId===batch.physicalPlayId)?.ownedTavernCast;
 if(physical){
  physical.nonReplacingDiscardCasts=(physical.nonReplacingDiscardCasts??0)+batch.children.length;
  return;
 }
 const prior=batch.prior;
 if(prior&&state.lastAppliedTavernCast===prior.cast&&copyDbf(state)===prior.dbf){
  state.lastAppliedTavernCast={...prior.cast,
   nonReplacingDiscardCasts:(prior.cast.nonReplacingDiscardCasts??0)+batch.children.length};
 }
}
function start(state,block){
 physical.start(state,block);
 if(block.observation?.channel!=='PowerTaskList'||state.phase!=='recruit')return;
 const owner=state.humanPlayer()?.playerId,entity=state.entities.get(block.entityId),
  ledger=state.parser.lifeResourceLedger(),frame=ledger.frames.at(-1);
 if(frame?.frameId!==block.frameId)return;
 startDiscardCasts(state,frame,entity,owner,ledger);
 if(frame.barragePlayFrameId){
  const parent=ledger.frames.find(f=>f.frameId===frame.barragePlayFrameId);
  if(parent.barrageHistory===undefined){
   const cast=boundAppliedCast(state,owner,ledger),dbf=copyDbf(state);
   parent.barrageHistory=cast&&dbf===cardFor(cast.cardId)?.dbfId?{cast,dbf,completed:0}:null;
  }
 }
 if(block.type!=='PLAY'||entity?.tags.CONTROLLER!==owner||entity?.tags.ZONE!=='HAND'
  ||!(frame.tavernSpellTurnPlay?.tavern??classifyPlay(state,entity).tavern))return;
 const before=actualGameCount(state,owner);if(!integer(before))return;
 frame.ownedTavernCast={gameId:state.gameId,turn:state.turn,playerId:owner,sourceCardType:entity.tags.CARDTYPE,
  tavernSpellsCastThisGameBefore:before,casts:0};
}
function end(state,block){
 physical.end(state,block);
 if(block.channel!=='PowerTaskList'||state.phase!=='recruit')return;
 const ledger=state.parser.lifeResourceLedger();
 endDiscardCasts(state,block,ledger);
 if(block.barragePlayFrameId){
  const parent=ledger.frames.find(f=>f.frameId===block.barragePlayFrameId);
  if(parent?.barrageHistory){
   if(block.completed)parent.barrageHistory.completed++;
   else parent.barrageHistory=null;
  }
  return;
 }
 if(block.completed&&block.barrageHistory&&!ledger.lost){
  const {cast,dbf,completed}=block.barrageHistory;
  if(completed>0&&state.lastAppliedTavernCast===cast&&copyDbf(state)===dbf
   &&actualGameCount(state,cast.playerId)===copyHistoryCount(cast)+completed){
   state.lastAppliedTavernCast={...cast,nonReplacingBarrageCasts:(cast.nonReplacingBarrageCasts??0)+completed};
  }
 }
 if(!block.completed||block.type!=='POWER'&&!block.ownedTavernCast)return;
 if(block.type==='POWER'){
  const play=ledger.frames.findLast(frame=>frame.ownedTavernCast&&frame.entityId===block.entityId
   &&frame.cardId===block.cardId&&frame.owner===block.owner);
  if(play)play.ownedTavernCast.casts++;
 }
 const cast=block.ownedTavernCast;
 if(!cast||!cast.casts||cast.gameId!==state.gameId||cast.turn!==state.turn)return;
 const total=actualGameCount(state,cast.playerId),before=cast.tavernSpellsCastThisGameBefore,
  nonReplacingDiscardCasts=cast.nonReplacingDiscardCasts??0,entity=state.entities.get(block.entityId);
 if(total!==before+cast.casts+nonReplacingDiscardCasts
  ||nonReplacingDiscardCasts&&copyDbf(state)!==cardFor(block.cardId)?.dbfId
  ||entity?.tags.ZONE==='HAND'||!entity?.zoneTransitions?.some(move=>
  move.cardId===block.cardId&&move.channel==='PowerTaskList'&&move.from==='HAND'&&move.to==='PLAY'
  &&move.causes?.some(frame=>frame.frameId===block.frameId)))return;
 state.lastAppliedTavernCast={gameId:cast.gameId,turn:cast.turn,playerId:cast.playerId,cardId:block.cardId,
  sourceEntityId:block.entityId,sourceCardType:cast.sourceCardType,sourceZone:'HAND',basis:'confirmed-applied-tavern-cast',
  castCount:cast.casts,tavernSpellsCastThisGameBefore:before,tavernSpellsCastThisGame:before+cast.casts,
  ...(nonReplacingDiscardCasts?{nonReplacingDiscardCasts}:{}),
  castProof:{streamId:ledger.streamId,epoch:ledger.epoch,startLine:block.line,endLine:block.completedAtSource.line}};
}
function latestCast(state,local=null){
 const ledger=state.parser?.lifeResourceLedger?.(),owner=state.humanPlayer()?.playerId;
 if(ledger&&(ledger.frames.some(frame=>frame.ownedTavernCast)||automaticCastPending(ledger,owner)))return null;
 return boundAppliedCast(state,owner,ledger)??(local?.gameId===state.gameId?local:null);
}
// The cast history can be known even when the effect's result is unobserved.
// An unbound repeat count cannot carry old totals forward as current.
function project(before,after,castCount){
 const observed=require('./global-info-state').select(before),
  info={...after.globalInfo},fields=new Set(after.globalInfoKnownFields||[]);
 for(const key of [FIELD,GAME_FIELD]){
  if(integer(castCount)&&integer(observed?.[key])){
   info[key]=observed[key]+castCount;
   fields.add(key);
  }else if(castCount===null){
   delete info[key];
   fields.delete(key);
  }
 }
 after.globalInfo=info;
 after.globalInfoKnownFields=[...fields];
 require('./season15/timewarp-end-growth').advanceNalaa(after,castCount);
}
module.exports={FIELD,turn,start,end,read,project,latestCast,copyHistoryCount,observedCopyDbf,preservesCopyOnDiscard,bindPlayTurnProgress};
