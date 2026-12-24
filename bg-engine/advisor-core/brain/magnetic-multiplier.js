'use strict';
const {isDeepStrictEqual:equal}=require('node:util'),activity=require('../data/current-activity');
const DEFS={BG34_177:{dbf:127492,repeats:2,text:'你的<b><b>磁力吸附</b></b>会发生两次。'},
 BG34_177_G:{dbf:127493,repeats:3,text:'你的<b><b>磁力吸附</b></b>会发生三次。'}};
function inspect({board=[],playerId},cardFor){
 const sources=[];let repeats=1;
 for(const e of board){const d=DEFS[e.cardId];if(!d)continue;
  const silenced=activity.read(e,'SILENCED').value,dormant=activity.read(e,'DORMANT').value;
  if(e.tags?.CONTROLLER!==playerId||e.tags.ZONE!=='PLAY'||silenced===true||dormant===true)continue;
  const c=cardFor?.(e.cardId);
  if(silenced!==false||dormant!==false||c?.dbfId!==d.dbf||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==d.text)return null;
  repeats=Math.max(repeats,d.repeats);sources.push({entityId:e.id??e.entityId,cardId:e.cardId,owner:playerId});
 }
 return {schemaVersion:1,repeats,sources:sources.sort((a,b)=>a.entityId-b.entityId)};
}
function sameRoster(expected,board,owner){
 if(!expected||expected.schemaVersion!==1)return false;
 const active=board.filter(e=>DEFS[e.cardId]&&e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY'
  &&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true);
 return active.every(e=>activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false)
  &&equal(active.map(e=>({entityId:e.id??e.entityId,cardId:e.cardId,owner})).sort((a,b)=>a.entityId-b.entityId),expected.sources)
  &&expected.repeats===Math.max(1,...active.map(e=>DEFS[e.cardId].repeats));
}
function capture(state,cardFor){
 const playerId=state.humanPlayer?.()?.playerId,board=[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===playerId&&e.tags.ZONE==='PLAY')
  .map(e=>state.currentEntity?.(e)??e);
 return {gameId:state.gameId,turn:state.turn,phase:state.phase,owner:playerId,binding:inspect({board,playerId},cardFor)};
}
function verify(expected,before,after,owner){return !!expected&&before?.phase==='recruit'&&after?.phase==='recruit'
 &&before.gameId===after.gameId&&before.turn===after.turn&&before.owner===owner&&after.owner===owner
 &&equal(expected,before.binding)&&equal(expected,after.binding);}
module.exports={inspect,sameRoster,capture,verify};
