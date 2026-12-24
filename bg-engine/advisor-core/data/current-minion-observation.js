'use strict';
const current=require('./current-visible-state'),activity=require('./current-activity');
const keys=['CONTROLLER','ZONE','CARDTYPE','ATK','HEALTH','DAMAGE','CARDRACE','CARDRACE2','DORMANT','SILENCED'];
// A compact identity projection of the supplied observations, not permission
// to use an invalid tag. The validity bits remain alongside the raw values.
function project(entity){
 if(entity.tags!=null){
  if(entity.tags.CARDTYPE!=='MINION')return null;
  return {schema:'current-minion-observation/v1',
   raw:Object.fromEntries(keys.map(key=>[key,entity.tags[key]??null])),
   current:Object.fromEntries(keys.map(key=>[key,current.currentTag(entity,key)])),
   silenced:activity.read(entity,'SILENCED').value,dormant:activity.read(entity,'DORMANT').value};
 }
 // The public board projection can be projected again without discarding its
 // existing evidence. Raw tags, when present, always take precedence above.
 return entity.currentMinionEvidence==null?null:structuredClone(entity.currentMinionEvidence);
}
module.exports={project};
