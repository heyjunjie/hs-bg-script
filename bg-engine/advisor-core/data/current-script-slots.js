'use strict';
// Zero is an observed client default for these audited current stat fields,
// never a printed parameter or a default for arbitrary missing script data.
const SLOTS=Object.freeze({...Object.fromEntries(['BG33_811','BG33_812','BG27_005','BG27_005_G',
 'BG28_168','BG28_897','BG36_624','BG36_301t','BG31_816','BG31_816_G','BG31_818','BG31_818_G','BG26_159pe',
 'BG36_360t3','BG36_360_Gt3','EBG_Spell_014'].map(id=>[id,[1,2]])),BG35_150pe:[1,2,3],BG36_300:[3],BG36_300_G:[3],BG36_099:[3],BG36_099_G:[3],
 BG36_312:[1],BG36_312_G:[1],BG34_170e:[1,2],BG33_817:[2],
 ...Object.fromEntries(['BG34_170t','BG34_170t2','BG34_170t3'].flatMap(id=>[[id,[6]],[id+'_G',[6]]]))});
const evidence=require('./current-visible-state'),baller=id=>/^BG31_81[68](?:_G)?$/.test(id||'');
const minionSlots=id=>id.startsWith('BG27_005')||baller(id)||/^BG34_170t(?:2|3)?(?:_G)?$/.test(id)
 ||/^BG36_(?:360(?:_G)?t3|(?:099|300|312)(?:_G)?)$/.test(id);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function boundParameters(values, count, { allowUnusedZero = false } = {}) {
  const active = values.slice(0, count);
  const unused = values.slice(count);
  return active.length === count && active.every(integer)
    && unused.every(value => value == null || allowUnusedZero && value === 0) ? active : null;
}
function parameterTags(values) {
  return Object.fromEntries(values.map((value, index) => ['TAG_SCRIPT_DATA_NUM_' + (index + 1), value]));
}
function projectPair(entity, template, before, after) {
  const render = ([attack,health]) => template?.replaceAll('{0}',String(attack)).replaceAll('{1}',String(health));
  const prior = render(before), next = render(after);
  const tags = {...entity.tags,...parameterTags(after)};
  if (prior!=null && tags.CARDTEXT===prior) tags.CARDTEXT=next;
  return {...entity,tags,scriptDataNum1:after[0],scriptDataNum2:after[1],
    ...(prior!=null&&entity.cardText===prior?{cardText:next}:{})};
}
const slotTagIds=()=>Array.from({length:6},(_,i)=>require('@firestone-hs/reference-data').GameTag['TAG_SCRIPT_DATA_NUM_'+(i+1)]);
function withMemory(entity,proof){
 if(Object.hasOwn(entity.tagSnapshot||{},'hiddenAt')||!proof?.binding?.complete||proof.entityId!==(entity.id??entity.entityId)||proof.cardId!==entity.cardId
  ||proof.controller!==entity.tags?.CONTROLLER||proof.zone!==entity.tags?.ZONE)return entity;
 const values=proof.values.map((value,i)=>{const key='TAG_SCRIPT_DATA_NUM_'+(i+1);
  return Object.hasOwn(entity.tags,key)&&evidence.currentTag(entity,key)&&evidence.memoryScriptSlot(entity,key)===null?null:value;});
 if(values.every(v=>v===null))return entity;
 return {...entity,memoryScriptSlots:{...proof,values},tags:{...entity.tags,
  ...Object.fromEntries(values.flatMap((value,i)=>value===null?[]:[['TAG_SCRIPT_DATA_NUM_'+(i+1),value]]))}};
}
function withLive(entity,live){
 if(!live)return entity;
 const result={...entity,live},values=Array.from({length:6},(_,i)=>live.provenance?.['current.scriptSlots.'+i]?.basis==='memory-read-entity-script-slot'?live.current.scriptSlots[i]:null),
  first=values.findIndex(v=>v!==null);
 if(live.entityId!==(entity.id??entity.entityId)||live.cardId!==entity.cardId
  ||live.controller!==entity.tags?.CONTROLLER||live.zone!==entity.tags?.ZONE)return result;
 // Share the live proof for parameters, current costs, activity and combat
 // axes. Keep explicit log values and the original entity untouched.
 if(!Object.hasOwn(entity.tags,'ATK')&&live.provenance?.['current.attack']?.basis==='complete-sale-tentacle-zero-attack')
  result.tags={...entity.tags,ATK:live.current.attack};
 for(const [key,field]of Object.entries({...evidence.MEMORY_NUMBER_FIELDS,...evidence.MEMORY_STAT_FIELDS})){
  const p=live.provenance?.['current.'+field];
  if(p?.basis===evidence.memoryBasis(field)&&p.binding?.complete&&(!Object.hasOwn(entity.tags,key)||!evidence.currentTag(entity,key)))
   result.tags={...result.tags,[key]:live.current[field]};
 }
 if(first<0)return result;
 const proof={entityId:live.entityId,cardId:live.cardId,controller:live.controller,zone:live.zone,values,
  capturedAt:live.provenance['current.scriptSlots.'+first].capturedAt,
  binding:structuredClone(live.provenance['current.scriptSlots.'+first].binding),basis:'bound-memory-script-slots'};
 return {...withMemory(result,proof),live};
}
function read(e,slot){
 const key='TAG_SCRIPT_DATA_NUM_'+slot,t=e?.tags||{},unknown={value:null,basis:'unobserved'};
 if(Object.hasOwn(t,key))return integer(t[key])&&evidence.currentTag(e,key)?{value:t[key],basis:evidence.memoryScriptSlot(e,key)!==null?'observed-memory':'observed-tag'}:unknown;
 if(e?.cardId==='BG26_814'&&slot===1&&e.tagSources?.TAG_SCRIPT_DATA_NUM_2?.channel==='PowerTaskList'&&evidence.visible(e)){
  const health=read(e,2).value,template=require('./card-catalog.json').records.BG26_814.printed.templateText,
   healthOnly=template.split('@')[0],plain=s=>String(s).replace(/<[^>]*>|\s/g,'');
  if(integer(health)&&[t.CARDTEXT,e.cardText].every(text=>text==null||
   [template,healthOnly,healthOnly.replaceAll('{1}',String(health))].some(value=>plain(value)===plain(text))))
   return {value:0,basis:'complete-current-zero-default'};
 }
 if(e?.cardId==='BG28_503'&&slot===1&&evidence.visible(e,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})){
  const health=read(e,2).value;
  if(integer(health)){
   if(t.CARDTEXT==null&&e.cardText==null)return {value:0,basis:'complete-current-zero-default'};
   const template=require('./card-catalog.json').records.BG28_503.printed.templateText.split('@')[0],
    plain=s=>String(s).replace(/<[^>]*>|\s/g,'');
   if(t.CARDTEXT!=null&&evidence.currentTag(e,'CARDTEXT')
    &&[template,template.replaceAll('{1}',String(health))].some(text=>plain(text)===plain(t.CARDTEXT)))
    return {value:0,basis:'current-health-only-display'};
  }
 }
 if(!SLOTS[e?.cardId]?.includes(slot))return unknown;
 const enchantment=['BG26_159pe','BG35_150pe','BG34_170e'].includes(e.cardId);
 if(!evidence.visible(e,{types:enchantment?['ENCHANTMENT']:minionSlots(e.cardId)?['MINION']:['SPELL','BATTLEGROUND_SPELL'],
  zones:enchantment?['PLAY']:e.cardId==='EBG_Spell_014'?['PLAY','HAND','GRAVEYARD','SETASIDE','REMOVEDFROMGAME']
    :baller(e.cardId)?['PLAY','HAND','GRAVEYARD']:['PLAY','HAND']}))return unknown;
 return {value:0,basis:'complete-current-zero-default'};
}
function observation(e){
 const defaults=SLOTS[e?.cardId]?.some(n=>read(e,n).basis==='complete-current-zero-default')
  ||e?.cardId==='BG26_814'&&read(e,1).basis==='complete-current-zero-default'
  ||e?.cardId==='BG28_503'&&['complete-current-zero-default','current-health-only-display'].includes(read(e,1).basis),
  stale=Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1)).some(key=>Object.hasOwn(e?.tags||{},key)&&!evidence.currentTag(e,key));
 if(!defaults&&!stale&&!e?.memoryScriptSlots)return null;
 const keys=['CONTROLLER','ZONE','CARDTYPE','CARDTEXT',...Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1))];
 return {id:e.id??e.entityId,cardId:e.cardId,tags:Object.fromEntries(keys.filter(k=>Object.hasOwn(e.tags,k)).map(k=>[k,e.tags[k]])),
  tagSnapshot:structuredClone(e.tagSnapshot),tagSources:Object.fromEntries(keys.filter(k=>e.tagSources?.[k]).map(k=>[k,structuredClone(e.tagSources[k])])),
  ...(e.memoryScriptSlots?{memoryScriptSlots:structuredClone(e.memoryScriptSlots)}:{})};
}
function captured(row,slot){
 const key='TAG_SCRIPT_DATA_NUM_'+slot,n=row?.scriptData?.[key];
 const e=row?.scriptSlotObservation;
 if(e){
  if(e.id!==row.id||e.cardId!==row.cardId||e.tags?.CONTROLLER!==row.controller||e.tags.ZONE!==row.zone||e.tags.CARDTYPE!==row.cardType
   ||e.tags[key]!==n||!evidence.currentTag(e,key))return null;
 }
 if(n!==undefined)return integer(n)?n:null;
 if(!e||e.id!==row.id||e.cardId!==row.cardId||e.tags?.CONTROLLER!==row.controller||e.tags.ZONE!==row.zone||e.tags.CARDTYPE!==row.cardType)return null;
 const result=read(e,slot);return ['complete-current-zero-default','current-health-only-display'].includes(result.basis)?result.value:null;
}
// Copied/revealed client entities can explicitly carry zero in unused slots.
// Only a current zero is inactive; a nonzero value or stale zero is an
// unmodeled parameter. Never use this helper to fill a required active slot.
function unused(entity,first=1){
 for(let i=first;i<=6;i++){
  const key='TAG_SCRIPT_DATA_NUM_'+i,value=entity?.tags?.[key];
  if(value!=null&&(value!==0||!evidence.currentTag(entity,key)))return false;
 }
 return true;
}
function unusedCaptured(row,first=1){
 for(let i=first;i<=6;i++){
  const value=row?.scriptData?.['TAG_SCRIPT_DATA_NUM_'+i];
  if(value!=null&&(value!==0||captured(row,i)!==0))return false;
 }
 return true;
}
// Bound memory slots and numbers use the outer action receipt's epoch/read
// window. Log updates retain their original applied-line interval.
function currentUpdate(entity,key,beforeLine,afterLine){
 if(evidence.memoryScriptSlot(entity,key)!==null||evidence.memoryNumber(entity,key)!==null)return true;
 const source=entity?.tagSources?.[key];return evidence.currentTag(entity,key)&&source?.channel==='PowerTaskList'
  &&source.line>beforeLine&&source.line<=afterLine;
}
module.exports={read,boundParameters,parameterTags,projectPair,observation,captured,unused,unusedCaptured,slotTagIds,withLive,withMemory,currentUpdate};
