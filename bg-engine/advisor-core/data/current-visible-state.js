'use strict';
const _modCardCatalog = require('./card-catalog.json');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const MEMORY_NUMBER_FIELDS=Object.freeze({COST:'cost',INTERACTABLE_OBJECT_COST:'activationCost',
 HEROPOWER_ACTIVATIONS_THIS_TURN:'heroPowerActivations',ADDITIONAL_HERO_POWER_INDEX:'additionalHeroPowerIndex',HERO_POWER_DISABLED:'heroPowerDisabled',
 QUEST_PROGRESS:'questProgress',QUEST_PROGRESS_TOTAL:'questProgressTotal',QUEST_REWARD_DATABASE_ID:'questRewardDbfId',
 SILENCED:'silenced',DORMANT:'dormantState',EXHAUSTED:'exhaustedState',TAUNT:'taunt',DIVINE_SHIELD:'divineShield',
 REBORN:'reborn',WINDFURY:'windfury',MEGA_WINDFURY:'megaWindfury',STEALTH:'stealth',VENOMOUS:'venomous',POISONOUS:'poisonous'});
// These realtime axes already come from the same producer frame. They are
// not extra raw tag requests, and HEALTH remains maximum health.
const MEMORY_STAT_FIELDS=Object.freeze({ATK:'attack',HEALTH:'maxHealth',DAMAGE:'damage',ARMOR:'armor'});
const memoryField=key=>MEMORY_NUMBER_FIELDS[key]??MEMORY_STAT_FIELDS[key];
const memoryBasis=field=>'memory-read-entity-'+(field==='maxHealth'?'max-health':field);
const currentNumberTagIds=()=>Object.keys(MEMORY_NUMBER_FIELDS).filter(k=>k!=='COST').map(k=>require('@firestone-hs/reference-data').GameTag[k]);
// CHANGE_ENTITY updates the card form, not the entity's owner or provenance.
// Retain identity/location through a public minion form change; the extra
// origin/effect fields still require the existing normal/golden relation.
// Stats, keywords, text, costs and script values never use this.
const CONTINUED_TAGS=new Set(['CONTROLLER','ZONE','ZONE_POSITION','ENTITY_ID','CREATOR','CREATOR_DBID',
 'DARK_GIFT_ENTITY','COPIED_FROM_ENTITY_ID','HAS_DARK_GIFT','AURA','CARDTYPE','BACON_TRINKET']);
const TRINKET_SLOT_TAGS=new Set(['CONTROLLER','ZONE','ZONE_POSITION','ENTITY_ID']);
const LOCKED_CHEST='BG36_520t';
const TIMEWARP_SCROLL='BG34_Treasure_610';
let scrollForms;
const TRAVEL_VOUCHER='BG30_MagicItem_891';
const QUARTERMASTER_HOOK='BG36_MagicItem_408';
const TRANSMUTATION_RUNE='BG36_MagicItem_305';
function greaterTribeTrinket(cardId,tribe){
 const card=_modCardCatalog.records[cardId]?.printed;
 return card?.type==='BATTLEGROUND_TRINKET'&&card.set==='BATTLEGROUNDS'
  &&card.rawTags.SPELL_SCHOOL===12&&card.rawTags['BACON_SUBSET_'+tribe]===1;
}
const greaterPirateTrinket=id=>greaterTribeTrinket(id,'PIRATE');
const greaterNagaTrinket=id=>greaterTribeTrinket(id,'NAGA');
function lockedChestReward(cardId){
 const card=_modCardCatalog.records[cardId];
 return card?.availability.mode==='battlegrounds'&&card.printed.type==='MINION'
  &&card.printed.rawTags.PREMIUM===1&&card.printed.races?.length>0;
}
const TRINKET_REPLACEMENT_IDS=new Set([TRANSMUTATION_RUNE,'BG36_MagicItem_407',QUARTERMASTER_HOOK,'BG36_MagicItem_409','BG36_MagicItem_410',TRAVEL_VOUCHER]);
function normalGoldenPair(records,from,to){
 const a=records[from],b=records[to];
 return !!a&&!!b&&a.printed.type==='MINION'&&b.printed.type==='MINION'
  &&(a.identity.goldenId===to&&b.identity.normalId===from||a.identity.normalId===to&&b.identity.goldenId===from);
}
function identityFieldContinues(from,to,key,replacementRule,clientBuild){
 if(replacementRule==='season15-hero-trinket')
  return TRINKET_SLOT_TAGS.has(key)&&!!require('./season15-hero-trinkets').heroTrinketDefinition(from,to);
 const records=require('./season-card-data').seasonCardData(clientBuild)?.catalog.records??_modCardCatalog.records;
 if(normalGoldenPair(records,from,to))return key!=='CARDTYPE'&&key!=='BACON_TRINKET';
 const a=records[from],b=records[to];
 // Battlegrounds also uses minion definitions with their original expansion
 // set. Location belongs to the same entity, not to that printed set label.
 if(TRINKET_SLOT_TAGS.has(key)&&a?.printed.type==='MINION'&&b?.printed.type==='MINION')return true;
 if(TRINKET_SLOT_TAGS.has(key)&&from===LOCKED_CHEST&&lockedChestReward(to))return true;
 if(TRINKET_SLOT_TAGS.has(key)&&(from===TIMEWARP_SCROLL||replacementRule==='timewarp-scroll')){
  const {SEASON_15_BUILD,isSeason15Build}=require('./season-card-data');
  scrollForms??=new Set(require('./season15-timewarp').minorHandAwards(SEASON_15_BUILD,2).map(row=>row.cardId));
  return scrollForms.has(to)&&(from===TIMEWARP_SCROLL||isSeason15Build(clientBuild)&&scrollForms.has(from));
 }
 // A Tavern spell form can change in place while its hand slot and owner persist.
 // Re-read the new form's type, price and spell parameters.
 if(TRINKET_SLOT_TAGS.has(key)&&(from==='BG31_Anomaly_102t'||a?.printed.type==='BATTLEGROUND_SPELL')
  &&b?.printed.type==='BATTLEGROUND_SPELL'&&b.printed.set==='BATTLEGROUNDS')return true;
 // A public power replacement retains its entity's owner and location;
 // the new power's costs, activation counters and effects are read anew.
 if(TRINKET_SLOT_TAGS.has(key)&&a?.printed.type==='HERO_POWER'&&b?.printed.type==='HERO_POWER'
  &&a.printed.set==='BATTLEGROUNDS'&&b.printed.set==='BATTLEGROUNDS')return true;
 // Threshold and observed Cube replacements keep their equipped slot.
 // The replacement's counters and effects need fresh observations.
 const equippedTrinketField=TRINKET_SLOT_TAGS.has(key)||key==='CARDTYPE'||key==='BACON_TRINKET';
 const observedCubeReplacement=replacementRule==='mystery-cube'&&a?.printed.rawTags.SPELL_SCHOOL===11&&b?.printed.rawTags.SPELL_SCHOOL===11;
 if(equippedTrinketField&&(TRINKET_REPLACEMENT_IDS.has(from)||observedCubeReplacement)
  &&a?.printed.type==='BATTLEGROUND_TRINKET'&&b?.printed.type==='BATTLEGROUND_TRINKET'
  &&(from!==TRAVEL_VOUCHER||b.printed.rawTags.SPELL_SCHOOL===12)
  &&(from!==QUARTERMASTER_HOOK||greaterPirateTrinket(to))
  &&(from!==TRANSMUTATION_RUNE||greaterNagaTrinket(to))
  &&a.printed.set==='BATTLEGROUNDS'&&b.printed.set==='BATTLEGROUNDS')return true;
 // Selection changes an existing lesser/greater slot into its concrete
 // trinket. Only slot identity/ownership persist; not prices or counters.
 if(!equippedTrinketField||!['BG30_Trinket_1st','BG30_Trinket_2nd'].includes(from)
  ||['BG30_Trinket_1st','BG30_Trinket_2nd'].includes(to))return false;
 const school=from==='BG30_Trinket_1st'?11:12;
 return a?.printed.type==='BATTLEGROUND_TRINKET'&&b?.printed.type==='BATTLEGROUND_TRINKET'
  &&a.printed.set==='BATTLEGROUNDS'&&b.printed.set==='BATTLEGROUNDS'
  &&a.printed.rawTags?.SPELL_SCHOOL===school&&b.printed.rawTags?.SPELL_SCHOOL===school;
}
function continuedTag(e,key,source,snapshot){
 const chain=source.identityContinuity;
 if(!CONTINUED_TAGS.has(key)||!Array.isArray(chain)||!chain.length||snapshot?.complete!==true
  ||snapshot.channel!=='PowerTaskList'||snapshot.cardId!==e.cardId||Object.hasOwn(snapshot,'hiddenAt'))return false;
 let from=source.cardId,line=source.line;
 for(const event of chain){
  if(event.entityId!==(e.id??e.entityId)||event.kind!=='CHANGE_ENTITY'||event.channel!=='PowerTaskList'
   ||event.from!==from||event.value!==e.tags?.[key]||!identityFieldContinues(event.from,event.to,key,event.replacementRule,event.clientBuild)
   ||!integer(event.line)||event.line<=line)return false;
  from=event.to;line=event.line;
 }
 return from===e.cardId&&line===snapshot.line;
}
function identityContinuations(e,to,observation,replacementRule,clientBuild){
 if(!e?.cardId||e.cardId===to||observation?.channel!=='PowerTaskList'||!integer(observation.line)
   ||observation.line<=0||Object.hasOwn(e.tagSnapshot||{},'hiddenAt'))return {};
 if(e.cardId===LOCKED_CHEST&&(e.tags.ZONE!=='HAND'||e.tags.CARDTYPE!=='SPELL'))return {};
 if(e.cardId===TIMEWARP_SCROLL&&(e.tags.ZONE!=='HAND'||!['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)))return {};
 if(e.cardId===TRAVEL_VOUCHER&&e.tags.ZONE!=='PLAY')return {};
 const out={};
 for(const key of CONTINUED_TAGS){
  if(!identityFieldContinues(e.cardId,to,key,replacementRule,clientBuild))continue;
  const source=e.tagSources?.[key];
  if(!Object.hasOwn(e.tags||{},key)||!source||source.channel!=='PowerTaskList'||!currentTag(e,key))continue;
  out[key]={...source,identityContinuity:[...(source.identityContinuity||[]),{
   entityId:e.id,from:e.cardId,to,kind:'CHANGE_ENTITY',channel:observation.channel,line:observation.line,value:e.tags[key],
   ...(clientBuild?{clientBuild}:{}),
   ...(replacementRule?{replacementRule}:{})}].slice(-16)};
 }
 return out;
}
function memoryScriptSlot(e,key){
 const m=e?.memoryScriptSlots,slot=/^TAG_SCRIPT_DATA_NUM_([1-6])$/.exec(key);
 if(!slot||Object.hasOwn(e?.tagSnapshot||{},'hiddenAt')||!m?.binding?.complete||m.entityId!==(e.id??e.entityId)||m.cardId!==e.cardId
  ||m.controller!==e.tags?.CONTROLLER||m.zone!==e.tags?.ZONE)return null;
 const value=m.values[Number(slot[1])-1];return integer(value)&&e.tags[key]===value?value:null;
}
function currentTag(e,key){
 if(memoryScriptSlot(e,key)!==null)return true;
 if(memoryNumber(e,key)!==null)return true;
 const source=e?.tagSources?.[key],snapshot=e?.tagSnapshot,hidden=Object.hasOwn(snapshot||{},'hiddenAt'),cardId=e?.cardId||null;
 if(hidden&&(!integer(snapshot.hiddenAt)||snapshot.hiddenAt===0))return false;
 if(!source)return !hidden; // Explicit callers may omit provenance, but cannot revive hidden data.
 if(!integer(source.line)||source.line===0||!['GameState','PowerTaskList'].includes(source.channel))return false;
 if(((source.cardId||null)!==cardId||(snapshot?.cardId||null)===cardId&&integer(snapshot?.line)&&source.line<snapshot.line)
  &&!continuedTag(e,key,source,snapshot))return false;
 if(hidden&&source.line<snapshot.hiddenAt)return false;
 if(snapshot?.channel==='PowerTaskList'&&source.channel!=='PowerTaskList')return false;
 return true;
}
function isHandPlayLocked(entity){
 return entity?.tags?.ZONE==='HAND'&&entity.tags.LITERALLY_UNPLAYABLE===1
  &&currentTag(entity,'LITERALLY_UNPLAYABLE');
}

function memoryNumber(e,key){
 const field=memoryField(key);if(!field)return null;
 const live=e?.live,p=live?.provenance?.['current.'+field],value=live?.current?.[field];
 return !Object.hasOwn(e?.tagSnapshot||{},'hiddenAt')&&p?.basis===memoryBasis(field)&&p.binding?.complete
  &&live.entityId===(e.id??e.entityId)&&live.cardId===e.cardId&&live.controller===e.tags?.CONTROLLER&&live.zone===e.tags?.ZONE
  &&integer(value)&&e.tags[key]===value?value:null;
}
const memoryCost=e=>memoryNumber(e,'COST');
function memoryNumberView(entity,keys=[...Object.keys(MEMORY_NUMBER_FIELDS),...Object.keys(MEMORY_STAT_FIELDS)]){
 const fields=keys.filter(key=>memoryNumber(entity,key)!==null).map(memoryField);
 if(!fields.length)return null;
 const live=entity.live;
 return {entityId:live.entityId,cardId:live.cardId,controller:live.controller,zone:live.zone,
  current:Object.fromEntries(fields.map(field=>[field,live.current[field]])),
  provenance:Object.fromEntries(fields.map(field=>['current.'+field,structuredClone(live.provenance['current.'+field])]))};
}
function visible(e,{types=['MINION'],zones=['PLAY','HAND'],allowRevealedObjective=false}={}){
 const t=e?.tags||{},s=e?.tagSnapshot,z=e?.tagSources?.ZONE,id=e?.id??e?.entityId;
 const installedSecret=t.ZONE==='SECRET'&&t.SECRET===1&&currentTag(e,'SECRET');
 const revealedObjective=allowRevealedObjective&&t.ZONE==='SECRET'&&s?.revealedCardId===e.cardId
  &&t.OBJECTIVE===1&&currentTag(e,'OBJECTIVE');
 const publicNow=['public','local-known'].includes(s?.visibility)||(t.ZONE==='PLAY'||installedSecret||revealedObjective)&&z?.channel==='PowerTaskList'
  &&z.cardId===e.cardId&&integer(z.line)&&z.line>=s?.line;
 return integer(id)&&id>0&&typeof e?.cardId==='string'&&!!e.cardId&&e.invalidEntityPlaceholder!==true&&!Object.hasOwn(s||{},'hiddenAt')
  &&integer(t.CONTROLLER)&&t.CONTROLLER>0&&types.includes(t.CARDTYPE)&&zones.includes(t.ZONE)
  &&s?.complete===true&&s.cardId===e.cardId&&s.channel==='PowerTaskList'&&integer(s.line)&&s.line>0
  &&['full','full-update','reveal-or-change'].includes(s.kind)&&publicNow&&['ZONE','CONTROLLER','CARDTYPE'].every(key=>currentTag(e,key));
}
function observedTrinketReplacement(source,p,q){
 if(!TRINKET_REPLACEMENT_IDS.has(source.cardId))return null;
 const id=e=>e?.id??e?.entityId,b=q.trinkets.find(e=>id(e)===source.entityId),
  revealed=e=>e?.tags?.CONTROLLER===source.owner&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='BATTLEGROUND_TRINKET'
   &&e.tagSnapshot?.complete===true&&e.tagSnapshot.cardId===e.cardId&&e.tagSnapshot.channel==='PowerTaskList'
   &&e.tagSnapshot.line>p.watermark&&e.tagSnapshot.line<=q.watermark&&!Object.hasOwn(e.tagSnapshot,'hiddenAt'),
  same=b&&b.cardId!==source.cardId&&revealed(b)&&(b.trinketReplacementChanges||[]).some(change=>change.sourceEntityId===source.entityId
   &&change.sourceCardId===source.cardId&&change.owner===source.owner&&change.from===source.cardId&&change.to===b.cardId
   &&change.channel==='PowerTaskList'&&change.frameLine>p.watermark&&change.line>=change.frameLine&&change.line<=q.watermark
   &&b.tagSnapshot.line>=change.line),
  old=q.sources?.find(e=>e?.id===source.entityId),
  added=!b&&old?.id===source.entityId&&old.controller===source.owner&&typeof old.zone==='string'&&old.zone!=='PLAY'
   &&q.trinkets.find(e=>id(e)!==source.entityId&&!p.trinkets.some(old=>id(old)===id(e))&&revealed(e)
    &&e.zoneTransitions?.some(z=>z.to==='PLAY'&&z.cardId===e.cardId&&z.channel==='PowerTaskList'
     &&z.line>p.watermark&&z.line<=q.watermark&&z.causes?.some(cause=>cause.entityId===source.entityId
      &&cause.cardId===source.cardId&&cause.owner===source.owner&&cause.channel==='PowerTaskList'
      &&cause.line>p.watermark&&cause.line<=z.line)));
 return same?b:added||null;
}
function newAttachmentInFrame(row,root,previous){
 return row && row.zone==='PLAY' && !previous.some(entity=>entity.id===row.id)
  && row.first?.channel==='PowerTaskList' && row.first.line>=root.line && row.first.line<=root.completedAtSource.line
  && (row.creator===root.entityId || row.transitions.some(zone=>zone.causes?.some(cause=>cause.frameId===root.frameId)));
}
module.exports={visible,currentTag,newAttachmentInFrame,isHandPlayLocked,identityContinuations,memoryScriptSlot,memoryCost,memoryNumber,memoryNumberView,MEMORY_NUMBER_FIELDS,MEMORY_STAT_FIELDS,memoryField,memoryBasis,currentNumberTagIds,TRINKET_REPLACEMENT_IDS,observedTrinketReplacement,LOCKED_CHEST,lockedChestReward,TRAVEL_VOUCHER,QUARTERMASTER_HOOK,greaterPirateTrinket,TRANSMUTATION_RUNE,greaterNagaTrinket};
