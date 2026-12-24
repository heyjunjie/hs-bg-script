'use strict';
const fields={taunt:'TAUNT',divineShield:'DIVINE_SHIELD',venomous:'VENOMOUS',poisonous:'POISONOUS',windfury:'WINDFURY',stealth:'STEALTH',reborn:'REBORN'};
const FIELD_ENTRIES=Object.entries(fields);
let _vis;
const visMod=()=>_vis??(_vis=require('./current-visible-state'));
// Client string, not the constructed-format "Bonus Effects" pool. Keep this
// local snapshot fixed; reading this module never fetches external updates.
const KEYS=Object.freeze(['TAUNT','DIVINE_SHIELD','REBORN','VENOMOUS','WINDFURY','STEALTH']);
const source=Object.freeze({url:'https://raw.githubusercontent.com/HearthSim/hsdata/master/Strings/zhCN/GLOBAL.txt',
 key:'GLOBAL_KEYWORD_BACON_BONUS_KEYWORDS_TEXT',text:'嘲讽，圣盾，复生，烈毒，风怒，潜行',observedAt:'2026-10-28'});
const SEASON15_BUILD=260747,RESILIENT_TAG='KEYWORD_RESILIENT';
const BUBBLE_GUNNER_IDS=new Set(['BG31_149','BG31_149_G']);
const SEASON15_KEYS=Object.freeze(KEYS.map(tag=>tag==='STEALTH'?RESILIENT_TAG:tag));
const SEASON15_FIELD_ENTRIES=[...FIELD_ENTRIES,['resilient',RESILIENT_TAG]];
const keysForBuild=build=>build===SEASON15_BUILD?SEASON15_KEYS:KEYS;
const entriesForBuild=build=>build===SEASON15_BUILD?SEASON15_FIELD_ENTRIES:FIELD_ENTRIES;
const fieldForTag=(tag,build)=>entriesForBuild(build).find(([,key])=>key===tag)?.[0];
function knowledge(entity,build){
 const {currentTag,visible}=visMod(),tags=entity?.tags||{};
 return Object.fromEntries(entriesForBuild(build).map(([field,tag])=>[field,Object.hasOwn(tags,tag)
  ?(tag==='DIVINE_SHIELD'?Number.isSafeInteger(tags[tag])&&tags[tag]>=0:tags[tag]===0||tags[tag]===1)
    &&currentTag(entity,tag):visible(entity,{zones:['PLAY','HAND','GRAVEYARD']})]));
}
module.exports={fields,knowledge,KEYS,source,SEASON15_BUILD,RESILIENT_TAG,keysForBuild,entriesForBuild,fieldForTag,BUBBLE_GUNNER_IDS};
