'use strict';
// A purchase aggregate on the existing complete recruit-turn anchor. Count
// server-applied DragBuy frames, including manual purchases and earned triples.
const FIELD='PiratesBoughtThisTurn',turnProgress=require('./elemental-turn-progress'),
 current=require('../data/current-visible-state'),races=require('../data/current-effective-races'),
 integer=n=>Number.isSafeInteger(n)&&n>=0;
function turn(state,ev){
 if(ev.entity.id!==state.parser.gameEntityId||ev.tag!=='TURN'||ev.value===ev.prev
  ||state.parser.appliedSource?.channel!=='PowerTaskList')return;
 const owner=state.humanPlayer()?.playerId,anchor=turnProgress.currentAnchor(state,owner);
 state.pirateTurnPurchases=anchor?{gameId:anchor.gameId,turn:anchor.turn,owner,
  streamId:anchor.streamId,epoch:anchor.epoch,anchorLine:anchor.anchorLine,count:0,lastFrameId:0,unknown:false}:null;
}
function progress(state,owner){
 const anchor=turnProgress.currentAnchor(state,owner),x=state.pirateTurnPurchases;
 return anchor&&x&&!x.unknown&&['gameId','turn','owner','streamId','epoch','anchorLine'].every(k=>x[k]===anchor[k])?x:null;
}
function read(state,owner){
 const x=progress(state,owner);return x&&!state.parser.lifeResourceLedger().frames.some(f=>f.pirateTurnBuy)?x.count:null;
}
function start(state,b){
 const x=progress(state,state.humanPlayer()?.playerId),actor=state.entities.get(b.entityId);
 if(!x||b.type!=='PLAY'||b.observation?.channel!=='PowerTaskList'||actor?.cardId!=='TB_BaconShop_DragBuy')return;
 const frame=state.parser.lifeResourceLedger().frames.find(f=>f.frameId===b.frameId),raw=state.entities.get(b.targetId),
  shopOwner=state.botPlayer()?.playerId;
 if(!frame)return;
 const e=raw&&(state.currentEntity?.(raw)||raw),valid=e&&current.visible(e,{types:['MINION','SPELL','BATTLEGROUND_SPELL'],zones:['PLAY']})
  &&e.tags.CONTROLLER===shopOwner&&shopOwner!==x.owner,
  ctx={playerId:x.owner,botPlayerId:shopOwner,trinkets:[],typeModifiers:races.fromState(state)},
  spell=valid&&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE),
  types=valid&&!spell?races.read({...e,enchantments:state.enchantmentsOn(e.id)},ctx,turnProgress.cardFor):null;
 frame.pirateTurnBuy={turn:x.turn,targetId:b.targetId,cardId:e?.cardId,known:spell||!!types,
  pirate:types?.races.some(r=>r==='PIRATE'||r==='ALL')===true,enteredHand:false,owned:false};
}
function tag(state,ev){
 if(state.parser.appliedSource?.channel!=='PowerTaskList')return;
 const frame=state.parser.lifeResourceLedger().frames.findLast(f=>f.pirateTurnBuy?.targetId===ev.entity.id),r=frame?.pirateTurnBuy,
  x=state.pirateTurnPurchases;if(!r||!x||r.turn!==x.turn||ev.entity.cardId!==r.cardId)return;
 if(ev.tag==='ZONE'&&ev.value==='HAND')r.enteredHand=true;
 if(ev.entity.tags.CONTROLLER===x.owner)r.owned=true;
}
function end(state,b){
 const r=b.pirateTurnBuy,x=state.pirateTurnPurchases;
 if(!r||!x||r.turn!==x.turn||b.streamId!==x.streamId||b.epoch!==x.epoch||b.frameId<=x.lastFrameId)return;
 x.lastFrameId=b.frameId;
 if(!b.completed||!r.known||!r.enteredHand||!r.owned){x.unknown=true;return;}
 if(r.pirate)x.count++;
}
function project(node,draft,action,cards){
 if(action.kind!=='buy')return;
 const count=require('./global-info-state').select(node)?.[FIELD];if(!integer(count))return;
 const e=node.shop.find(e=>e.id===action.entityId);if(e?.tags?.CARDTYPE!=='MINION')return;
 const types=races.read(e,node,cid=>cards?.getCard?.(cid,false));
 draft.globalInfo={...draft.globalInfo};
 if(!types){delete draft.globalInfo[FIELD];draft.globalInfoKnownFields=(draft.globalInfoKnownFields||[]).filter(k=>k!==FIELD);return;}
 draft.globalInfo[FIELD]=count+(types.races.some(r=>r==='PIRATE'||r==='ALL')?1:0);
 draft.globalInfoKnownFields=[...new Set([...(draft.globalInfoKnownFields||[]),FIELD])];
}
module.exports={FIELD,turn,read,start,tag,end,project};
