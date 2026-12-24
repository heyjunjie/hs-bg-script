'use strict';
// The fixed SDK's801t callback is empty. Keep observed current quality and
// the text-defined countdown; improvement/reset numbers require a new view.
const HAND_PLAY_ONLY='BG32_MagicItem_801t';
const IDS=new Set(['BG32_MagicItem_801',HAND_PLAY_ONLY]),facts=require('../data/card-catalog.json').records,
 slots=require('../data/current-script-slots'),current=require('../data/current-visible-state'),
 id=e=>e?.id??e?.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0;
function countsCast(cardId,spell,castIndex){
 return cardId!==HAND_PLAY_ONLY||(!spell?.castOrigin&&spell?.tags?.ZONE==='HAND'&&castIndex===0);
}
function inspect(e,owner,cardFor){
 const c=cardFor(e?.cardId),f=facts[e?.cardId],values=[1,2,3,5].map(n=>slots.read(e,n).value),
  [remaining,attack,health,threshold]=values;
 if(!IDS.has(e?.cardId)||c?.id!==e.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||c.text!==f.printed.templateText||f.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??null)!==n)
  ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||e.tags.CONTROLLER!==owner||e.tags.SILENCED||e.tags.DORMANT
  ||![remaining,attack,health].every(integer)||remaining<1
  ||[4,6,...(e.cardId==='BG32_MagicItem_801'?[5]:[])].some(n=>{const key='TAG_SCRIPT_DATA_NUM_'+n,v=e.tags[key];return v!=null&&(v!==0||!current.currentTag(e,key));})
  ||e.cardId===HAND_PLAY_ONLY&&(!integer(threshold)||threshold<1||remaining>threshold))return null;
 const rendered=c.text.replace(/\{(\d+)\}/g,(_,n)=>String(slots.read(e,Number(n)+1).value));
 if([e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&t!==c.text&&t!==rendered))return null;
 return {family:'trinket-spell-quality',rule:'quality-countdown',entityId:id(e),cardId:e.cardId,owner,
  remainingBefore:remaining,attack,health,threshold:e.cardId===HAND_PLAY_ONLY?threshold:null,
  physicalOnly:e.cardId===HAND_PLAY_ONLY,text:c.text};
}
function project(state,source,{spell,castIndex=0}){
 if(!countsCast(source.cardId,spell,castIndex))
  return {status:'modeled',nextState:state};
 const draft=require('./state-semantics').makeSearchState(state),due=source.remainingBefore===1;
 if(!due)draft.trinkets=draft.trinkets.map(e=>id(e)!==source.entityId?e:{...e,scriptDataNum1:source.remainingBefore-1,
  ...(e.cardText!=null?{cardText:source.text}:{}),tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:source.remainingBefore-1,
   ...(e.tags.CARDTEXT!=null?{CARDTEXT:source.text}:{})}});
 return {status:due?'observation-boundary':'modeled',nextState:draft,
  ...(due?{reason:'forest-quality-improvement-and-reset-require-observation'}:{}),
  source:{...source,casts:1,remainingAfter:due?null:source.remainingBefore-1,improvementRequired:due}};
}
function verify(s,a,b,owner){
 if(s?.family!=='trinket-spell-quality'||!IDS.has(s.cardId)||s.owner!==owner
  ||![a,b].every(e=>e?.id===s.entityId&&e.cardId===s.cardId&&e.controller===owner&&e.zone==='PLAY'&&e.cardType==='BATTLEGROUND_TRINKET')
  ||slots.captured(a,1)!==s.remainingBefore||slots.captured(a,2)!==s.attack||slots.captured(a,3)!==s.health)return false;
 const remaining=slots.captured(b,1),attack=slots.captured(b,2),health=slots.captured(b,3);
 if(!s.improvementRequired)return remaining===s.remainingAfter&&attack===s.attack&&health===s.health;
 return integer(remaining)&&remaining>0&&integer(attack)&&integer(health)
  &&attack>=s.attack&&health>=s.health&&(attack>s.attack||health>s.health);
}
module.exports={IDS,countsCast,inspect,project,verify};
