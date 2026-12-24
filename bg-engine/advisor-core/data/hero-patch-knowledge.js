'use strict';
// Exact source entities only: no inferred card IDs, translations, or executors.
const history = require('./patch-history.json');
const isHeroRow = row => String(row.mode).includes('酒馆') && /英雄/.test(row.category || '');
const heroRows = history.changes.filter(isHeroRow);
function validDate(date) {
 return /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(Date.parse(date+'T00:00:00Z'))
  && new Date(date+'T00:00:00Z').toISOString().slice(0,10) === date;
}
function heroPatchKnowledge(entity, {date, mode='solo', rankBand='high'} = {}) {
 const result = {status:'version-unconfirmed', entity, executionAuthority:false, armor:{status:'unknown',value:null}, evidence:[]};
 if (!validDate(date) || date > history.cutoff || !['solo','duos'].includes(mode) || !['high','low'].includes(rankBand)) return result;
 const rows = heroRows.filter(row => row.entity === entity && validDate(row.date) && row.date <= date
  && row.assertion_status === 'official_source_fact'
  && !['announced_future','pre_release_specification_superseded'].includes(row.temporal_status));
 result.status = 'official-reference-only';
 result.evidence = rows.map(row => ({...row}));
 const armorRows=rows.filter(row=>/护甲/.test(row.category));
 // A new armor announcement replaces the variant set. Do not carry an old
 // low-rank override into a later announcement that omitted that variant.
 const latest=armorRows.map(row=>row.date).sort().at(-1);
 const claims=armorRows.filter(row=>row.date===latest).map(row=>{
  const v=row.new_value;
  if (typeof v==='number') return rankBand==='low' && /低分段/.test(row.notes||'') ? {row,value:null,scopeUnknown:true} : null;
  if (!v || typeof v!=='object') return {row,value:null};
  const value=mode==='duos' ? v.duos ?? v['双打'] ?? v['双打护甲值']
   : rankBand==='low' && Object.hasOwn(v,'low_rank_solo') ? v.low_rank_solo
   : v.solo ?? v['单人'] ?? v['护甲值'];
  return {row,value:Number.isFinite(value)?value:null};
 }).filter(Boolean);
 if (claims.length) {
  const values=[...new Set(claims.map(c=>c.value))];
  const scopeUnknown=claims.some(c=>c.scopeUnknown);
  const conflict=values.length>1 || claims.some(c=>/冲突|无法消除歧义/.test(c.row.notes||''));
  result.armor={status:scopeUnknown?'scope-unconfirmed':conflict?'conflict':values[0]==null?'unknown':'source-fact',
   value:scopeUnknown||conflict?null:values[0], mode,rankBand,date:latest,
   changeIds:claims.map(c=>c.row.change_id),sourceIds:[...new Set(claims.flatMap(c=>c.row.source_ids||[]))],
   dateBasis:claims.map(c=>c.row.eventContext?.dateBasis||null)};
 }
 return result;
}
module.exports={heroPatchKnowledge,isHeroRow};
