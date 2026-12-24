'use strict';
// An official history is evidence for a version, never a generated executor.
// Preserve unknown fields, partial updates, variants, source IDs and conflicts.
const history=require('./patch-history.json');
const {referenceMetadata}=require('./patch-history');
const aliases={attack:'attack',攻击:'attack',health:'health',生命:'health',tier:'tier',tavern_tier:'tier',等级:'tier',
 effect:'effect',效果:'effect',effect_en:'effectEn',gold_cost:'goldCost',cost_gold:'goldCost',
 in_pool:'inPool',pool_available:'inPool',入池:'inPool',solo:'soloArmor',单人:'soloArmor',duos:'duosArmor',双打:'duosArmor',
 chronum_cost:'chronumCost',cost_chronum:'chronumCost',时光标记费用:'chronumCost'};
function validDate(date){
 return /^\d{4}-\d{2}-\d{2}$/.test(date||'')&&Number.isFinite(Date.parse(date+'T00:00:00Z'))
  &&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
}
function edition(category){return /小型|小饰品/.test(category)?'lesser':/大型|大饰品/.test(category)?'greater':/金色随从/.test(category)?'golden':'normal';}
function recordEdition(record,context){
 const label=String(record.entity||'').match(/\[(小型饰品|大型饰品|普通随从|金色随从)\]$/)?.[1];
 const variant=edition(label||record.category||'');
 return variant==='normal'&&recordKind(record,context)==='trinket'?'unknown':variant;
}
function recordKind(record,context){
 const declared=referenceMetadata(record,context).entityKind;
 if(declared)return declared;
 const category=String(record.category||'');
 if(/饰品/.test(category))return 'trinket';
 if(/英雄/.test(category))return 'hero';
 if(/法术/.test(category))return 'spell';
 if(/随从|神明改动|伙伴/.test(category))return 'minion';
 const label=String(record.entity||'').match(/\[(小型饰品|大型饰品|普通随从|金色随从|英雄|酒馆法术)\]$/)?.[1];
 if(label)return /饰品/.test(label)?'trinket':/随从/.test(label)?'minion':label==='英雄'?'hero':'spell';
 return 'unknown';
}
function structuredFields(record,context){
 const fields=[];
 const visit=(value,prefix='',variant=recordEdition(record,context))=>{
  if(value&&typeof value==='object'&&!Array.isArray(value)){
   for(const [key,child] of Object.entries(value)){
    if(['normal','普通','golden','金色'].includes(key)&&child!=null
      &&(typeof child==='object'||typeof child==='string'))
     visit(child,typeof child==='string'?(prefix?prefix+'.effectAmount':'effectAmount'):prefix,
      ['golden','金色'].includes(key)?'golden':'normal');
    else visit(child,prefix?(prefix+'.'+(aliases[key]||key)):(aliases[key]||key),variant);
   }
  }else if(prefix)fields.push({field:prefix,variant,value});
 };
 visit(record.new_value);
 const category=String(record.category||'');
 // Explicit pool sections contain heading text rather than a boolean. Keep
 // the pool fact separate from effect prose and never use it to veto a live offer.
 if(!fields.some(f=>f.field==='inPool')&&['minion','spell','trinket','hero'].includes(recordKind(record,context))){
  if(/(?:移除|禁用)/.test(category)&&!/(?:禁配|限制|解禁)/.test(category))
   fields.push({field:'inPool',variant:recordEdition(record,context),value:false});
  else if(/(?:回归|解禁)/.test(category)&&!/(?:禁配|限制)/.test(category))
   fields.push({field:'inPool',variant:recordEdition(record,context),value:true});
 }
 if(!fields.length&&typeof record.new_value==='number'){
  const category=record.category||'',change=String(record.change||'');
  const fee=/费用|消耗/.test(category+' '+change);
  const chronum=/时光标记|Chronum/i.test(category+' '+change)||/时空/.test(category)&&fee;
  const field=fee?(chronum?'chronumCost':'goldCost'):/等级/.test(category)?'tier':null;
  if(field)fields.push({field,variant:recordEdition(record,context),value:record.new_value});
 }
 return fields;
}
function buildTimeline(changes,{sourceSha256=history.sourceSha256}={}){
 const entries=new Map();
 const context={changes,sourceSha256};
 for(const record of changes){
  const reference={...referenceMetadata(record,context),entityKind:recordKind(record,context)},
   row={...record,reference,fields:structuredFields(record,context)};
  for(const name of reference.names){
   if(!entries.has(name))entries.set(name,[]);
   entries.get(name).push(row);
  }
 }
 for(const rows of entries.values())rows.sort((a,b)=>String(a.date).localeCompare(String(b.date))
  ||String(a.change_id).localeCompare(String(b.change_id)));
 return entries;
}
const compiled=buildTimeline(history.changes);
function resolveFacts(timeline,entity,{date,variant='normal',mode='solo',entityKind=null}={}){
 if(!validDate(date))return {status:'date-unconfirmed',facts:{},evidence:[],executionAuthority:false};
 const candidates=(timeline.get(entity)||[]).filter(r=>validDate(r.date)&&r.date<=date
  &&r.assertion_status==='official_source_fact'
  &&!['announced_future','pre_release_specification_superseded'].includes(r.temporal_status)
  &&(!entityKind||r.reference.entityKind===entityKind)
  &&(mode==='duos'||!/双人|双打|\bDuos\b/i.test(String(r.mode+' '+r.category))));
 const claims=new Map();
 for(const row of candidates)for(const item of row.fields.filter(f=>f.variant===variant)){
  const previous=claims.get(item.field);
  if(!previous||previous.date<row.date)claims.set(item.field,{date:row.date,values:[item.value],rows:[row]});
  else if(previous.date===row.date){previous.values.push(item.value);previous.rows.push(row);}
 }
 const facts={};
 for(const [field,claim] of claims){
  const distinct=[...new Map(claim.values.map(v=>[JSON.stringify(v),v])).values()];
  const explicitConflict=claim.rows.some(r=>/冲突|无法消除歧义/.test(String(r.notes||'')));
  const conflict=distinct.length>1||explicitConflict;
  const scopeUnknown=claim.rows.some(r=>r.reference.identityStatus==='scope-unconfirmed');
  facts[field]={status:scopeUnknown?'scope-unconfirmed':conflict?'conflict':distinct[0]==null?'unknown':'source-fact',value:conflict?null:distinct[0],
   date:claim.date,changeIds:[...new Set(claim.rows.map(r=>r.change_id))],
   sourceIds:[...new Set(claim.rows.flatMap(r=>r.source_ids||[]))],
   ...(conflict?{alternatives:distinct}:{}),
   dateBasis:claim.rows.map(r=>r.eventContext?.dateBasis||'source-sort-date-region-unconfirmed')};
 }
 return {status:'official-reference-only',entity,variant,facts,executionAuthority:false,
  evidence:candidates.map(r=>({changeId:r.change_id,patch:r.patch,date:r.date,category:r.category,entity:r.entity,
   sourceIds:r.source_ids||[],sourceSha256:r.reference.sourceSha256,oldValue:r.old_value,newValue:r.new_value,
   change:r.change,notes:r.notes??null,eventContext:r.eventContext||null,reference:r.reference}))};
}
function patchContextForCards(cards,{patch,maxCards=4,maxEffectLength=200}={}){
 const matching=history.changes.filter(r=>r.patch===patch&&validDate(r.date));
 if(!matching.length)return {status:'version-unconfirmed',executionAuthority:false,cards:[]};
 const date=matching.map(r=>r.date).sort().at(-1),rows=[];
 for(const card of cards.filter(Boolean)){
  if(rows.length>=maxCards)break;
  if(card.set!=='Battlegrounds'||typeof card.name!=='string')continue;
  const variant=/_G$|^TB_BaconUps_/.test(card.id)?'golden':card.type==='Battleground_trinket'?null:'normal';
  if(!variant)continue; // Same-name lesser/greater trinkets require edition evidence.
  const kind=card.type==='Minion'?'minion':card.type==='Hero'||card.type==='Hero_power'?'hero':
   ['Spell','Battleground_spell'].includes(card.type)?'spell':null;
  if(!kind)continue;
  const resolved=resolveFacts(compiled,card.name,{date,variant,entityKind:kind});
  const facts=Object.fromEntries(Object.entries(resolved.facts).filter(([key])=>
   ['effect','effectAmount','tier','goldCost','chronumCost','inPool'].includes(key)).map(([key,value])=>[key,
    {status:value.status,value:typeof value.value==='string'?value.value.slice(0,maxEffectLength):value.value,
     date:value.date,sourceIds:value.sourceIds.slice(0,4),changeIds:value.changeIds.slice(0,4),
     ...(value.status==='conflict'?{requiresResolution:true}:{})}]));
  if(Object.keys(facts).length)rows.push({cardId:card.id,name:card.name,variant,facts});
 }
 return {status:'official-reference-only',patch,date,sourceSha256:history.sourceSha256,
  executionAuthority:false,observedStateOverridesNumericFacts:true,cards:rows};
}
module.exports={buildTimeline,resolveFacts,patchContextForCards,structuredFields,validDate,recordKind};
