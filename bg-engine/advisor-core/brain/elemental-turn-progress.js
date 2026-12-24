'use strict';
// One recruit-turn aggregate over the parser's existing completed PLAY frames.
// No turn anchor means unknown; per-game2878 is not this field's provider.
const FIELD='ElementalsPlayedThisTurn',FLAME='BG35_910',catalog=require('../data/card-catalog.json'),
 current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),cache=new Map(),
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
const upheavers=new Set(['BG37_014','BG37_014_G']);
const soloData=ctx=>ctx.mode==='solo'?require('../data/season-card-data').seasonCardData(ctx.game?.clientBuild??ctx.clientBuild):null;
const isSource=p=>['elemental-turn-progress','elemental-flame-parameters','elemental-play-deathrattle-parameters'].includes(p.family);
function cardFor(cid){
 if(cache.has(cid))return cache.get(cid);const f=catalog.records[cid];if(!f)return null;
 const c=require('../data/card-record').toSdkCard({id:cid,dbfId:f.identity.dbfId,type:f.printed.type,set:f.printed.set,
  races:f.printed.races||[],text:f.printed.templateText??f.printed.text,mechanics:f.printed.mechanics||[]},catalog);
 cache.set(cid,c);return c;
}
function classifyPlay(state,e,owner){
 const ctx={clientBuild:state.parser?.clientBuild,playerId:owner,botPlayerId:state.botPlayer()?.playerId,
  trinkets:require('../bg-extras').trinketsOf(state.entities,owner,e=>state.currentEntity?.(e)||e),
  typeModifiers:require('../data/current-effective-races').fromState(state)};
 const source={...e,enchantments:state.enchantmentsOn(id(e))},f=(require('../data/season-card-data').seasonCardData(ctx.clientBuild)?.catalog??catalog).records[e.cardId],
  types=f?.printed.type==='MINION'&&current.visible(e,{types:['MINION'],zones:['HAND','PLAY']})
   ?require('../data/current-effective-races').read(source,ctx,cardFor):null;
 return {known:!!types,elemental:types?.races.some(r=>r==='ELEMENTAL'||r==='ALL')===true};
}
const {turn,currentAnchor,read,start,end}=require('./tavern-spell-turn-progress').bindPlayTurnProgress(
 'elementalTurnProgress','elementalTurnPlay','elemental',['MINION'],classifyPlay);
function finishPlayTask(state, taskId) {
 const anchor=state.elementalTurnProgress, parser=state.parser;
 if(anchor?.pendingFrameId==null||!parser.completedTaskLists.has(taskId))return;
 const ledger=parser.lifeResourceLedger(),frame=ledger.frames.find(row=>row.frameId===anchor.pendingFrameId);
 if(ledger.lost||frame?.taskListId!==taskId||frame.elementalTurnPlay?.elemental!==true)return;
 const entity=state.entities.get(frame.entityId);
 if(entity?.cardId!==frame.cardId||entity.tags.ZONE!=='PLAY'||entity.tags.CONTROLLER!==anchor.owner)return;
 // Some applied PLAY tasks end without a textual BLOCK_END. Only settle the
 // physical minion entry here. Later child effects keep their own receipts.
 if(!entity.zoneTransitions?.some(move=>!move.initial&&move.channel==='PowerTaskList'&&move.cardId===frame.cardId
  &&move.from==='HAND'&&move.to==='PLAY'&&move.causes?.some(cause=>cause.frameId===frame.frameId)))return;
 end(state,{...frame,completed:true,streamId:ledger.streamId,epoch:ledger.epoch});
}
function projectAcquiredLand(entity,ctx,{preserveCurrent=false}={}){
 if(!upheavers.has(entity.cardId))return entity;
 const fixed=soloData(ctx);if(!fixed)return entity;
 const printed=fixed.catalog.records[entity.cardId].printed,count=require('./global-info-state').select(ctx)?.FrostlingBonus;
 const before=[slots.read(entity,1).value,slots.read(entity,2).value];
 if(preserveCurrent&&before.every(integer)&&before.some((value,index)=>value!==printed.scriptSlots[index]))return entity;
 if(!integer(count))return {...entity,scriptDataNum1:null,scriptDataNum2:null,
  tags:{...entity.tags,...slots.parameterTags([null,null])}};
 return slots.projectPair(entity,printed.templateText,before,printed.scriptSlots.slice(0,2).map(step=>step*(count+1)));
}
function inspect(ctx,played,cards){
 if(played?.tags?.CARDTYPE!=='MINION'||played.tags.CONTROLLER!==ctx.playerId||played.tags.ZONE!=='HAND')return [];
 const count=require('./global-info-state').select(ctx)?.[FIELD],flames=(ctx.hand||[]).filter(e=>e.cardId===FLAME);
 const fixed=soloData(ctx);
 const lands=fixed?[...ctx.board,...ctx.hand].filter(e=>upheavers.has(e.cardId)&&e.tags.CONTROLLER===ctx.playerId
  &&(current.visible(e,{types:['MINION'],zones:['PLAY','HAND']})
   ||require('./planning-state').isGeneratedProjection(e)||require('./minion-copy').isCopiedProjection(e))):[];
 if(!integer(count)&&!flames.length&&!lands.length)return [];
 const known=current.visible(played,{types:['MINION'],zones:['HAND','PLAY']})
  ||require('./minion-copy').isCopiedProjection(played)||require('./planning-state').isGeneratedProjection(played),
  types=known?require('./played-resource-growth').typeBinding(ctx,played,cid=>cards?.getCard?.(cid,false)):null;
 if(!types)return integer(count)?[{family:'elemental-turn-progress',entityId:id(played),cardId:played.cardId,controller:ctx.playerId,before:count,after:null}]:[];
 if(!types.races.some(r=>r==='ELEMENTAL'||r==='ALL'))return [];
 const out=[];
 if(integer(count))out.push({family:'elemental-turn-progress',entityId:id(played),cardId:played.cardId,controller:ctx.playerId,before:count,after:count+1});
 for(const e of flames){if(e.tags.CONTROLLER!==ctx.playerId)continue;
  const source=require('./tavern-spell-primary').currentSource(ctx,e),pair=[slots.read(source,1).value,slots.read(source,2).value];if(!pair.every(integer))continue;
  out.push({family:'elemental-flame-parameters',entityId:id(e),cardId:FLAME,controller:ctx.playerId,before:pair,after:pair.map(n=>n+1)});
 }
 for(const e of lands){
  const c=cards?.getCard?.(e.cardId,false),record=fixed.catalog.records[e.cardId];
  const pair=[slots.read(e,1).value,slots.read(e,2).value];
  if(c?.dbfId!==record.identity.dbfId||c.text!==record.printed.templateText||!pair.every(integer))continue;
  out.push({family:'elemental-play-deathrattle-parameters',entityId:id(e),cardId:e.cardId,controller:ctx.playerId,
   beforeZone:e.tags.ZONE,afterZone:id(e)===id(played)?'PLAY':e.tags.ZONE,before:pair,after:pair.map(value=>value+2)});
 }
 return out;
}
function apply(draft,sources,cards){
 for(const p of sources){
  if(p.family==='elemental-turn-progress'){
   draft.globalInfo={...draft.globalInfo};
   if(p.after===null){delete draft.globalInfo[FIELD];draft.globalInfoKnownFields=(draft.globalInfoKnownFields||[]).filter(k=>k!==FIELD);}
   else draft.globalInfo[FIELD]=p.after;
  }else if(p.family==='elemental-play-deathrattle-parameters'){
   const zone=p.afterZone==='PLAY'?'board':'hand';
   draft[zone]=draft[zone].map(e=>id(e)===p.entityId&&e.cardId===p.cardId
    ?slots.projectPair(e,cards?.getCard?.(p.cardId,false)?.text,p.before,p.after):e);
  }
 }
}
function verify(p,before,after){
 if(p.family==='elemental-turn-progress')return before.elementalTurnCount===p.before&&after.elementalTurnCount===p.after;
 const a=before.playedCardGrowthSources?.find(e=>e?.id===p.entityId),b=after.playedCardGrowthSources?.find(e=>e?.id===p.entityId);
 return a?.zone===(p.beforeZone??'HAND')&&b?.zone===(p.afterZone??'HAND')
  &&[a,b].every(e=>e.cardId===p.cardId&&e.controller===p.controller)
  &&[1,2].every((n,i)=>slots.captured(a,n)===p.before[i]&&(p.family==='elemental-flame-parameters'
    ?slots.captured(b,n)>=p.after[i]:slots.captured(b,n)===p.after[i]));
}
function validateAction(state,action){
 return (action.playedCardGrowthExpected?.sources||[]).every(p=>{
  if(p.family==='elemental-turn-progress')return read(state,p.controller)===p.before;
  if(!isSource(p))return true;
  const raw=state.entities.get(p.entityId),e=raw&&(state.currentEntity?.(raw)||raw);
  return e?.cardId===p.cardId&&e.tags.CONTROLLER===p.controller&&e.tags.ZONE===(p.beforeZone??'HAND')
   &&[1,2].every((n,i)=>slots.read(e,n).value===p.before[i]);
 });
}
module.exports={FIELD,turn,read,start,end,finishPlayTask,projectAcquiredLand,inspect,apply,isSource,verify,validateAction,currentAnchor,cardFor};
