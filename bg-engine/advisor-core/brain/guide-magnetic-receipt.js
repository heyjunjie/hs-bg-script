'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const LINKS=[{cardId:'BG31_171t',dbfId:116244,enchantmentCardId:'BG31_171te',enchantmentDbfId:116246},
 {cardId:'BG31_171_Gt',dbfId:116245,enchantmentCardId:'BG31_171_Gte',enchantmentDbfId:116247}];
const ELECTRON_LINKS=[{cardId:'BG34_Giant_610t',dbfId:131462,enchantmentCardId:'BG31_171te',enchantmentDbfId:116246}],
 electron=e=>['BG34_Giant_610','BG34_Giant_610_G'].includes(e.sourceCardId);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const plain=s=>String(s||'').replace(/<[^>]*>|\s/g,'');
function definitionsBound(cardFor,links){
 return typeof cardFor==='function'&&links.every(link=>{
  const c=cardFor(link.cardId),e=cardFor(link.enchantmentCardId);
  return c?.id===link.cardId&&c.dbfId===link.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
   &&plain(c.text)==='磁力'&&c.tags?.UNKNOWN_2787===link.enchantmentDbfId
   &&e?.id===link.enchantmentCardId&&e.dbfId===link.enchantmentDbfId&&e.type==='Enchantment'&&e.set==='Battlegrounds'
   // Both current enchantments reference the normal portrait/base donor;
   // the golden donor's own link still selects its distinct enchantment.
   &&plain(e.text)==='属性值提高。'&&e.tags?.UNKNOWN_1489===116244;
 });
}
function fromEvents(events,owner){
 const groups=new Map();
 for(const event of events||[]){const e=event.magneticAttachment;if(!e)continue;
  const key=JSON.stringify([e.sourceEntityId,e.targetId,e.attack,e.health]),old=groups.get(key);
  if(old){old.generatedCount++;old.attachmentCount+=e.repeats;}
  else groups.set(key,{...e,owner,generatedCount:1,attachmentCount:e.repeats});
 }
 return [...groups.values()];
}
function capture(state,cardFor){
 const ids=new Set([...LINKS,...ELECTRON_LINKS].flatMap(x=>[x.cardId,x.enchantmentCardId]).concat('BG31_177e')),interpreter=cardFor?.('BG31_177e');
 return {definitionsBound:definitionsBound(cardFor,LINKS),electronDefinitionsBound:definitionsBound(cardFor,ELECTRON_LINKS),
  interpreterDefinitionBound:interpreter?.dbfId===116013&&interpreter.type==='Enchantment'
  &&interpreter.set==='Battlegrounds'&&interpreter.text==='+{0}/+{1}。',
  entities:[...state.entities.values()].filter(e=>ids.has(e.cardId)).map(e=>state.currentEntity?.(e)??e).map(e=>({
  id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE,
  creator:e.tags.CREATOR,creatorDbf:e.tags.CREATOR_DBID,attached:e.tags.ATTACHED,attack:e.tags.ATK,health:e.tags.HEALTH,
  magnetic:e.tags.MAGNETIC===1||e.tags.MODULAR===1,
  scriptData:Object.fromEntries(Array.from({length:6},(_,i)=>['TAG_SCRIPT_DATA_NUM_'+(i+1),e.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]])),
  scriptSlotObservation:_reqDataCurrentScriptSlots().observation(e)}))};
}
function sourceLinks(expected,before,after){
 const names=electron(expected)?'electronDefinitionsBound':'definitionsBound';
 if(!before?.[names]||!after?.[names])return null;
 return electron(expected)?ELECTRON_LINKS:['BG36_853','BG36_853_G'].includes(expected.sourceCardId)?LINKS:null;
}
function verifyFresh(expected,before,after,owner,{allowAdditional=false}={}){
 if(!Array.isArray(expected)||!expected.length
  ||![before,after].every(s=>Array.isArray(s?.entities)&&s.entities.every(e=>integer(e.id)&&e.id>0)
    &&new Set(s.entities.map(e=>e.id)).size===s.entities.length))return false;
 const oldIds=new Set(before.entities.map(e=>e.id)),fresh=after.entities.filter(e=>!oldIds.has(e.id));
 for(const e of expected){
  const links=sourceLinks(e,before,after);
  if(!links||e.owner!==owner
   ||![e.sourceEntityId,e.targetId,e.generatedCount,e.attachmentCount].every(n=>integer(n)&&n>0)
   ||![e.attack,e.health].every(integer)||e.generatedCount>32||e.attachmentCount<e.generatedCount
   ||e.attachmentCount>3*e.generatedCount)return false;
  const roots=fresh.filter(r=>links.some(l=>l.cardId===r.cardId)&&r.creator===e.sourceEntityId
   &&(!electron(e)||fresh.some(m=>m.creator===r.id&&m.attached===e.targetId)));
  const attack=e.attack+(e.interpreterAttack??0),health=e.health+(e.interpreterHealth??0);
  if((allowAdditional?roots.length<e.generatedCount:roots.length!==e.generatedCount)||roots.some(r=>r.controller!==owner||r.cardType!=='MINION'||!r.magnetic
    ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(r.zone)
    ||!(r.attack===e.attack&&r.health===e.health||r.attack===attack&&r.health===health)))return false;
  const rootIds=new Set(roots.map(r=>r.id)),marks=fresh.filter(r=>rootIds.has(r.creator)&&r.attached===e.targetId);
  if((allowAdditional?marks.length<e.attachmentCount:marks.length!==e.attachmentCount)||roots.some(r=>!marks.some(m=>m.creator===r.id)))return false;
  for(const mark of marks){const root=roots.find(r=>r.id===mark.creator),link=links.find(l=>l.cardId===root.cardId);
   if(mark.cardId!==link.enchantmentCardId||mark.cardType!=='ENCHANTMENT'||mark.zone!=='PLAY'
    ||electron(e)&&mark.creatorDbf!=null&&mark.creatorDbf!==link.dbfId
    ||mark.controller!==owner||!mark.magnetic||mark.scriptData?.TAG_SCRIPT_DATA_NUM_1!==attack
    ||mark.scriptData?.TAG_SCRIPT_DATA_NUM_2!==health
    ||!_reqDataCurrentScriptSlots().unusedCaptured(mark,3))return false;
  }
 }
 return true;
}
// Current client recordings also keep a template donor and a target-bound
// donor, then accumulate the same attachment ID on later casts. Count the
// target-bound donors, not every created portrait; prove the actual base and
// separate Interpreter increments rather than requiring a new ID each time.
function attachmentIncrements(rows,old,owner){
 let attack=0,health=0;
 for(const row of rows){const previous=old.get(row.id),same=['cardId','controller','cardType','creator','creatorDbf','attached'];
  if(row.zone!=='PLAY'||row.cardType!=='ENCHANTMENT'||row.controller!==owner
   ||previous&&(previous.zone!=='PLAY'||same.some(k=>previous[k]!==row[k]))
   ||[row,previous].filter(Boolean).some(e=>![e.scriptData?.TAG_SCRIPT_DATA_NUM_1,e.scriptData?.TAG_SCRIPT_DATA_NUM_2].every(integer)
    ||!_reqDataCurrentScriptSlots().unusedCaptured(e,3)))return null;
  const a=row.scriptData.TAG_SCRIPT_DATA_NUM_1-(previous?.scriptData.TAG_SCRIPT_DATA_NUM_1??0),
   h=row.scriptData.TAG_SCRIPT_DATA_NUM_2-(previous?.scriptData.TAG_SCRIPT_DATA_NUM_2??0);
  if(a<0||h<0)return null;attack+=a;health+=h;
 }return {attack,health};
}
function verifyAccumulated(expected,before,after,owner,{allowAdditional=false}={}){
 if(!Array.isArray(expected)||!expected.length
  ||![before,after].every(s=>Array.isArray(s?.entities)&&s.entities.every(e=>integer(e.id)&&e.id>0)
   &&new Set(s.entities.map(e=>e.id)).size===s.entities.length))return false;
 const old=new Map(before.entities.map(e=>[e.id,e])),fresh=after.entities.filter(e=>!old.has(e.id)),
  countMatches=(got,want)=>allowAdditional?got>=want:got===want;
 const increments=rows=>attachmentIncrements(rows,old,owner);
 for(const e of expected){
  const links=sourceLinks(e,before,after);
  if(!links||e.owner!==owner
   ||![e.sourceEntityId,e.targetId,e.generatedCount,e.attachmentCount].every(n=>integer(n)&&n>0)
   ||![e.attack,e.health,e.interpreterAttack??0,e.interpreterHealth??0].every(integer)||!(e.attack+e.health)
   ||e.generatedCount>32||e.attachmentCount<e.generatedCount||e.attachmentCount>3*e.generatedCount)return false;
  const roots=fresh.filter(r=>links.some(l=>l.cardId===r.cardId)&&r.creator===e.sourceEntityId
   &&r.scriptData?.TAG_SCRIPT_DATA_NUM_1===e.targetId);
  if(!countMatches(roots.length,e.generatedCount)||roots.some(r=>r.controller!==owner||r.cardType!=='MINION'||!r.magnetic
    ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(r.zone)||r.attack!==e.attack||r.health!==e.health))return false;
  const marks=after.entities.filter(m=>links.some(l=>l.enchantmentCardId===m.cardId)&&m.attached===e.targetId
   &&after.entities.some(root=>root.id===m.creator&&root.creator===e.sourceEntityId&&links.some(l=>l.cardId===root.cardId)));
  if(!marks.length||marks.some(m=>{const root=after.entities.find(r=>r.id===m.creator),link=links.find(l=>l.cardId===root.cardId);
   return root.controller!==owner||root.cardType!=='MINION'||m.cardId!==link.enchantmentCardId||m.creatorDbf!==link.dbfId||!m.magnetic
    ||old.has(m.id)&&!before.entities.some(r=>r.id===m.creator&&r.creator===e.sourceEntityId&&r.controller===owner&&r.cardType==='MINION')
    ||!old.has(m.id)&&!roots.some(r=>r.id===m.creator);
  }))return false;
  const delta=increments(marks);
  if(!delta||!countMatches(delta.attack,e.attack*e.attachmentCount)||!countMatches(delta.health,e.health*e.attachmentCount))return false;
  if((e.interpreterAttack??0)+(e.interpreterHealth??0)>0){
   if(!before.interpreterDefinitionBound||!after.interpreterDefinitionBound)return false;
   const interpreter=increments(after.entities.filter(m=>m.cardId==='BG31_177e'&&m.attached===e.targetId&&[115678,115679].includes(m.creatorDbf)));
   if(!interpreter||!countMatches(interpreter.attack,e.interpreterAttack*e.attachmentCount)
    ||!countMatches(interpreter.health,e.interpreterHealth*e.attachmentCount))return false;
  }
 }return true;
}
function verify(expected,before,after,owner,options){return verifyFresh(expected,before,after,owner,options)
 ||verifyAccumulated(expected,before,after,owner,options);}
module.exports={fromEvents,capture,verify,attachmentIncrements};
