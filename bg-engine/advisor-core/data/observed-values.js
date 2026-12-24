'use strict';

// Snapshot convenience fields may predate a modeled transition. A supplied
// raw tag, including zero, false or an explicit unknown, takes precedence.
// Flat-only observations remain supported; this does not certify freshness.
function observedValue(entity,name,tag){
 return Object.hasOwn(entity?.tags||{},tag)?entity.tags[tag]:entity?.[name];
}
// Most keyword tags are 0/1, but a live Divine Shield can be a hit count.
const present=value=>value===true||Number.isSafeInteger(value)&&value>0;
const keyword=(entity,name,tag)=>present(observedValue(entity,name,tag));
// This only excludes explicit inactive values. Source-specific bindings own
// the stronger proof that activity is currently known.
function active(entity){
 return !observedValue(entity,'silenced','SILENCED')&&!observedValue(entity,'dormant','DORMANT');
}
module.exports={observedValue,active,present,keyword};
