'use strict';
// Current bodies already include the old global aura. Apply only the delta
// from new magnetizations, including abilities transferred by earlier merges.
const {isDeepStrictEqual:equal}=require('node:util');
const slots=require('../data/current-script-slots');
const {active}=require('../data/observed-values');
const hammers=new Set(['BG37_019','BG37_019_G']);
const DEFS={BG31_176:{dbfId:115676,amount:2},BG31_176_G:{dbfId:115677,amount:4}},
 MARKS={BG31_176e:'BG31_176',BG31_176_Ge:'BG31_176_G'};
const integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s||'').replace(/<[^>]*>|\s/g,'');
const reference=id=>DEFS[id]?{id,dbfId:DEFS[id].dbfId,type:'Minion',set:'Battlegrounds',
 text:`磁力。在本局对战中你每磁力吸附过一次，便拥有+${DEFS[id].amount}/+${DEFS[id].amount}（无论本随从在哪）。`}:null;
function definition(card){
 const d=DEFS[card?.id];return !!d&&card.dbfId===d.dbfId&&card.type==='Minion'&&card.set==='Battlegrounds'
  &&plain(card.text)===`磁力。在本局对战中你每磁力吸附过一次，便拥有+${d.amount}/+${d.amount}（无论本随从在哪）。`;
}
function weight(entity,cardFor){
 if(entity.tags?.SILENCED)return 0;
 const ids=[...(DEFS[entity.cardId]?[entity.cardId]:[]),
  ...(entity.enchantments||[]).filter(e=>MARKS[e.cardId]).map(e=>MARKS[e.cardId]),
  ...(entity.magneticAttachments||[]).filter(e=>e.projectionOnly&&DEFS[e.sourceCardId]&&e.countGrowthWeight==null).map(e=>e.sourceCardId)];
 if(ids.some(cid=>!definition(cardFor(cid))))return null;
 return ids.reduce((sum,cid)=>sum+DEFS[cid].amount,0)+(entity.magneticAttachments||[])
  .filter(e=>e.projectionOnly&&integer(e.countGrowthWeight)).reduce((sum,e)=>sum+e.countGrowthWeight,0);
}
function hammerParameters(node,cardFor){
 const fixed=node.mode==='solo'?require('../data/season-card-data').seasonCardData(node.game?.clientBuild??node.clientBuild):null;
 if(!fixed)return [];
 return (node.board||[]).flatMap(e=>{
  if(!hammers.has(e.cardId)||!active(e)||e.tags.CONTROLLER!==node.playerId)return [];
  const c=cardFor(e.cardId),record=fixed.catalog.records[e.cardId],before=[slots.read(e,1).value,slots.read(e,2).value];
  return c?.dbfId===record.identity.dbfId&&c.text===record.printed.templateText&&before.every(integer)
   ?[{entityId:e.id,cardId:e.cardId,before,step:record.printed.scriptSlots.slice(0,2)}]:[];
 });
}
function inspect(node,cardFor=reference){
 const recipients=[];
 for(const zone of ['board','hand'])for(const e of node[zone]||[]){
  if(e.tags?.CONTROLLER!==node.playerId||e.tags.CARDTYPE!=='MINION')continue;
  const amount=weight(e,cardFor);if(amount==null)return null;if(!amount)continue;
  if(![e.tags.ATK,e.tags.HEALTH].every(integer))return null;
  recipients.push({entityId:e.id,cardId:e.cardId,zone,amount,attack:e.tags.ATK,health:e.tags.HEALTH});
 }
 const parameters=hammerParameters(node,cardFor);
 return {schemaVersion:1,recipients:recipients.sort((a,b)=>a.entityId-b.entityId),
  ...(parameters.length?{parameters:parameters.sort((a,b)=>a.entityId-b.entityId)}:{})};
}
function advance(draft,cardFor,{excludeId}={}){
 const changes=[];
 for(const zone of ['board','hand'])draft[zone]=(draft[zone]||[]).map(e=>{
  if(zone==='hand'&&e.id===excludeId||e.tags?.CONTROLLER!==draft.playerId||e.tags.CARDTYPE!=='MINION')return e;
  const amount=weight(e,cardFor);if(!amount)return e;
  changes.push({zone,targetId:e.id,targetCardId:e.cardId,attack:amount,health:amount});
  return {...e,tags:{...e.tags,ATK:e.tags.ATK+amount,HEALTH:e.tags.HEALTH+amount}};
 });
 for(const p of hammerParameters(draft,cardFor)){
  const after=p.before.map((value,index)=>value+p.step[index]);
  draft.board=draft.board.map(e=>e.id===p.entityId
   ?slots.projectPair(e,cardFor(p.cardId).text,p.before,after):e);
 }
 return changes;
}
function capture(state,cardFor=reference){
 const me=state.humanPlayer?.(),owner=me?.playerId,rows=[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===owner),
  units=zone=>rows.filter(e=>e.tags.ZONE===zone&&e.tags.CARDTYPE==='MINION').map(e=>({...(state.currentEntity?.(e)??e),
   enchantments:typeof state.enchantmentsOn==='function'?state.enchantmentsOn(e.id):[]}));
 const globals=require('../bg-extras').currentPlayerGlobals(state,{fields:['MagnetizedThisGame']}),counter=globals.globalInfo.MagnetizedThisGame;
 return {gameId:state.gameId,turn:state.turn,phase:state.phase,owner,counter,
  ...(globals.counterSource?{counterSource:globals.counterSource}:{}),
  binding:inspect({playerId:owner,board:units('PLAY'),hand:units('HAND'),
   clientBuild:state.parser?.clientBuild,mode:state.parser?.gameType==='GT_BATTLEGROUNDS'?'solo':null},cardFor)};
}
function verifyCounter(expected,before,after){return !!before&&!!after&&before.phase==='recruit'&&after.phase==='recruit'
 &&before.gameId===after.gameId&&before.turn===after.turn&&before.owner===expected.owner&&after.owner===expected.owner
 &&before.counter===expected.before&&after.counter===expected.after;}
function verify(expected,before,after,{owner,hostId,sourceId,sourceWeight=0,repeats=1,copyCount=0}){
 if(!before?.binding||!after?.binding||!equal(expected,before.binding)||before.phase!=='recruit'||after.phase!=='recruit'
  ||before.gameId!==after.gameId||before.turn!==after.turn||before.owner!==owner||after.owner!==owner)return false;
 for(const old of expected.recipients){
  if(old.entityId===sourceId)continue;
  const next=after.binding.recipients.find(e=>e.entityId===old.entityId&&e.cardId===old.cardId&&e.zone===old.zone);
  if(!next||next.amount<old.amount+(old.entityId===hostId?sourceWeight*repeats:0)
   ||next.attack<old.attack+old.amount*repeats||next.health<old.health+old.amount*repeats)return false;
 }
 if(sourceWeight&&!expected.recipients.some(e=>e.entityId===hostId)){
  const host=after.binding.recipients.find(e=>e.entityId===hostId&&e.zone==='board');
  if(host?.amount!==sourceWeight*repeats)return false;
 }
 return (expected.parameters||[]).every(old=>{
  const next=after.binding.parameters?.find(e=>e.entityId===old.entityId&&e.cardId===old.cardId);
  return next&&old.before.every((value,index)=>next.before[index]===value+old.step[index]*(repeats+copyCount));
 });
}
module.exports={definition,weight,hammerParameters,inspect,advance,capture,verify,verifyCounter};
