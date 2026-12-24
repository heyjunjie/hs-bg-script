'use strict';
const history = require('./patch-history.json');
// Only source-declared bilingual pairs; no fuzzy translation or rolling card DB.
function sourceNames(record) {
  const names = new Set();
  if (typeof record.entity !== 'string' || !record.entity.trim()) return [];
  names.add(record.entity);
  const parts = record.entity.split(' / ');
  if (parts.length === 2 && /[\u3400-\u9fff]/.test(parts[0])
    && !/[\u3400-\u9fff]/.test(parts[1]) && /[A-Za-z]/.test(parts[1])) {
    for (const name of parts) {
      names.add(name.trim());
      // Remove explicit source tier annotations only; keep Timewarped prefixes,
      // edition labels, races and arbitrary punctuation distinct.
      names.add(name.replace(/\s*(?:（等级\d+）|\(Tier \d+\))$/, '').trim());
    }
  }
  if (typeof record.entity_en === 'string' && record.entity_en.trim()) names.add(record.entity_en);
  return [...names];
}
function referenceMetadata(record, {changes=history.changes,sourceSha256=history.sourceSha256}={}) {
  const names = sourceNames(record), corrections = [];
  let entityKind = null, identityStatus = 'historical-card-id-unverified';
  if (record.eventId === 'HS-P0038' && record.source_ids?.includes('HS-S0105')
    && record.source_language === 'en-US'
    && ['数值或效果调整','卡池回归并调整','卡池移除','卡池回归'].includes(record.category)) {
    entityKind = 'minion';
    corrections.push({field:'entityKind', value:'minion', basis:'HS-S0105 official S13 minion catalog',
      sourceIds:['HS-S0105'], changeIds:[record.change_id]});
  }
  if (record.change_id === 'HS-P0023-C0003' && record.entity === 'Hand of Deios'
    && record.category === '随从池移除' && record.source_ids?.includes('HS-S0030')) {
    const introduction = changes.find(r => r.change_id === 'HS-P0016-C0440'
      && r.entity === '戴欧斯之手（等级6） / Hand of Deios (Tier 6)' && r.category === '新增酒馆法术');
    if (introduction) {
      names.push(...sourceNames(introduction));
      entityKind = 'spell';
      corrections.push({field:'entityKind', originalCategory:record.category, value:'spell',
        basis:'Explicit Tavern spell introduction; original removal category retained',
        sourceIds:[...introduction.source_ids,...record.source_ids], changeIds:[introduction.change_id,record.change_id]});
    }
  }
  if (record.change_id === 'HS-P0025-C0201' && record.entity === '全视长者。1/1。战斗开始时'
    && record.source_ids?.includes('HS-S0031')) {
    names.push('全视长者');
    entityKind = 'unknown'; identityStatus = 'scope-unconfirmed';
    corrections.push({field:'referenceName', value:'全视长者', originalEntity:record.entity,
      basis:'Name/card-text boundary only; type, tier and historical CardID remain pending',
      sourceIds:record.source_ids, changeIds:[record.change_id]});
  }
  return {names:[...new Set(names)], entityKind, identityStatus, corrections,
    sourceSha256, executionAuthority:false};
}
function referenceNames(record) { return referenceMetadata(record).names; }
// No date default: historical snapshots must never silently inherit today's rules.
function changesFor(entity, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return [];
  if (typeof entity !== 'string' || !entity.trim()) return [];
  return history.changes.filter(c => referenceNames(c).includes(entity) && c.date <= date
    && c.assertion_status === 'official_source_fact'
    && !['announced_future', 'pre_release_specification_superseded'].includes(c.temporal_status))
    .sort((a,b) => a.date.localeCompare(b.date));
}
function latestEffect(entity, date) {
  return changesFor(entity,date).filter(c => c.new_value && typeof c.new_value === 'object'
    && typeof c.new_value.effect === 'string').at(-1) || null;
}
function azeriteGrowth(card) {
  const literal=require('./cast-growth-source'),rule=literal.rules[card?.id],attack=card?.tags?.TAG_SCRIPT_DATA_NUM_1,health=card?.tags?.TAG_SCRIPT_DATA_NUM_2;
  if(card?.dbfId!=null){
   if(rule?.kind!=='azerite'||!literal.definitionMatches(card.id,card))return null;
   return {attack:attack*rule.triggers,health:health*rule.triggers,parameterAttack:attack,parameterHealth:health,triggers:rule.triggers,exactCurrent:true};
  }
  // Independent historical no-DBF arithmetic; never reinterpret a changed
  // current definition as an older source with current identity.
  const normal=literal.rules.BG28_707.sourceText;
  if(card?.text!==normal||card.id==='BG28_707'&&(card.type!=null&&card.type!=='Minion'||card.set!=null&&card.set!=='Battlegrounds')
    ||!((attack===3&&health===2)||(attack===4&&health===3)))return null;
  return {attack,health};
}
function verifyAzeriteSource(source,before,after){
 const golden=source.cardId==='BG28_707_G';
 if(!golden&&source.cardId!=='BG28_707'||source.dbfId!==(golden?107940:107939)||source.triggers!==(golden?2:1)
  ||source.scope!=='visible-shop-recipients-only'||source.zone!=='PLAY'||!before||!after
  ||[before,after].some(e=>e.id!==source.entityId||e.cardId!==source.cardId||e.controller!==source.owner
    ||e.zone!=='PLAY'||e.cardType!=='MINION'||e.silenced||e.dormant))return false;
 const literal=require('./cast-growth-source'),rule=literal.rules[source.cardId],text=rule.sourceText;
 if(source.ruleText!==text||!rule.defaults.every((value,index)=>source.parameters?.['TAG_SCRIPT_DATA_NUM_'+(index+1)]===value))return false;
 for(const e of [before,after]){
  if(!literal.currentMatches(source.cardId,e.cardText,source.parameters))return false;
  for(let n=1;n<=6;n++){const key='TAG_SCRIPT_DATA_NUM_'+n,value=e.scriptData?.[key];if(n<=2?value!==source.parameters[key]:value!=null&&(value!==0||require('./current-script-slots').captured(e,n)!==0))return false;}
 }
 return true;
}
module.exports={changesFor,latestEffect,azeriteGrowth,verifyAzeriteSource,referenceNames,referenceMetadata};
