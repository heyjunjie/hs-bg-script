'use strict';
const {visible,currentTag,memoryNumber,memoryNumberView}=require('./current-visible-state'),tags=['SILENCED','DORMANT'];
function read(e,tag,{types}={}){
 const unknown={value:null,basis:'unobserved'};if(!tags.includes(tag))return unknown;
 if(Object.hasOwn(e?.tags||{},tag)){
  const v=e.tags[tag];return (v===0||v===1)&&currentTag(e,tag)?{value:v===1,
   basis:memoryNumber(e,tag)!==null?'observed-memory':'observed-tag'}:unknown;
 }
 return visible(e,{types,zones:['PLAY','HAND','GRAVEYARD']})
  ?{value:false,basis:'complete-current-visible-zero-default'}:unknown;
}
function capture(e){
 const keys=['CONTROLLER','ZONE','CARDTYPE',...tags],observation={id:e.id??e.entityId,cardId:e.cardId,
  tags:Object.fromEntries(keys.filter(k=>Object.hasOwn(e.tags||{},k)).map(k=>[k,e.tags[k]])),
  tagSnapshot:structuredClone(e.tagSnapshot??null),tagSources:Object.fromEntries(keys.filter(k=>e.tagSources?.[k]).map(k=>[k,structuredClone(e.tagSources[k])]))},
  live=memoryNumberView(e,tags);
 if(live)observation.live=live;
 return {silenced:read(e,'SILENCED').value,dormant:read(e,'DORMANT').value,observation};
}
function captured(row){
 const c=row?.ballerActivity,e=c?.observation;
 if(!e||e.id!==row.id||e.cardId!==row.cardId||e.tags?.CONTROLLER!==row.controller||e.tags.ZONE!==row.zone||e.tags.CARDTYPE!==row.cardType)return null;
 const s=read(e,'SILENCED').value,d=read(e,'DORMANT').value;
 return c.silenced===s&&c.dormant===d?{silenced:s,dormant:d}:null;
}
module.exports={read,capture,captured};
