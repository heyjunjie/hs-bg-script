'use strict';
// Whole-side completeness and individually observed counters are different.
// A legacy/default zero without the extractor's field list stays unknown.
function fields(state={}){
 const g=state.globalInfo;
 return [...new Set(state.globalInfoKnownFields||[])].filter(k=>Object.hasOwn(g||{},k)
  &&Number.isSafeInteger(g[k])&&g[k]>=0).sort();
}
function select(state={}){
 if(state.globalInfoKnown!==false)return state.globalInfo??null;
 const keys=fields(state);return keys.length?Object.fromEntries(keys.map(k=>[k,state.globalInfo[k]])):null;
}
module.exports={fields,select};
