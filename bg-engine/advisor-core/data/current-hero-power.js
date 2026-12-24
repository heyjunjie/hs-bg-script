'use strict';
const current=require('./current-visible-state'),KEY='HERO_POWER_DISABLED',LEGACY='HERO_POWER_DEACTIVATED';
// Pinned GameTag777 is the client's flag. Retain the old local name only
// when reading earlier records; do not rename or write raw protocol tags.
function read(entity){
 const tags=entity?.tags||{};
 for(const key of [KEY,'777',LEGACY])if(Object.hasOwn(tags,key)){
  const value=tags[key];return (value===0||value===1)&&current.currentTag(entity,key)
   ?{value:value===1,key,basis:current.memoryNumber(entity,key)!==null?'observed-memory':'observed-tag'}
   :{value:null,key,basis:'unobserved'};
 }
 const complete=current.visible(entity,{types:['HERO_POWER'],zones:['PLAY']});
 return {value:complete?false:null,key:null,basis:complete?'complete-current-visible-zero-default':'unobserved'};
}
const disabled=entity=>read(entity).value;
module.exports={KEY,LEGACY,read,disabled};
