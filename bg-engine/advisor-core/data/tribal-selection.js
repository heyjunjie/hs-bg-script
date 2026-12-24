'use strict';
// Frozen Firestone 1.1.755 and 1.1.773 use a maximum minion-to-type
// matching, then append each ALL minion once. A dual minion fills one slot.
const TYPES=new Set(['BEAST','DEMON','DRAGON','MECH','MURLOC','PIRATE','ELEMENTAL','QUILBOAR','NAGA','UNDEAD','ABERRATION']);
function matchingSize(rows){
 const matched=new Map();
 const visit=(index,seen)=>{for(const race of rows[index].races){if(seen.has(race))continue;seen.add(race);
  const previous=matched.get(race);if(previous===undefined||visit(previous,seen)){matched.set(race,index);return true;}}
  return false;};
 let count=0;for(let i=0;i<rows.length;i++)if(visit(i,new Set()))count++;return count;
}
function representativeSets(rows,{limit=null}={}){
 if(!Array.isArray(rows)||rows.length>7||rows.some(r=>!Array.isArray(r.races)||r.races.some(t=>t!=='ALL'&&!TYPES.has(t))))return null;
 if(Number.isSafeInteger(limit)&&limit>=0){
  // A printed total such as "3 minions of different types" includes ALL
  // carriers in that limit. Reuse the same matching, giving each ALL one
  // available type instead of appending it beyond the printed target count.
  const eligible=rows.filter(r=>r.races.length).map(r=>({...r,races:r.races.includes('ALL')?[...TYPES]:r.races})),
   count=Math.min(limit,matchingSize(eligible)),sets=[];
  const pick=(from,selected)=>{if(selected.length===count){if(matchingSize(selected)===count)
    sets.push(selected.map(r=>r.entityId).sort((a,b)=>a-b));return;}
   for(let i=from;i<=eligible.length-(count-selected.length);i++)pick(i+1,[...selected,eligible[i]]);};
  pick(0,[]);return {count,sets};
 }
 const all=rows.filter(r=>r.races.includes('ALL')),typed=rows.filter(r=>r.races.length&&!r.races.includes('ALL')),count=matchingSize(typed),sets=[];
 const pick=(from,selected)=>{if(selected.length===count){if(matchingSize(selected)===count)sets.push([...selected,...all].map(r=>r.entityId).sort((a,b)=>a-b));return;}
  for(let i=from;i<=typed.length-(count-selected.length);i++)pick(i+1,[...selected,typed[i]]);};
 pick(0,[]);return {count:count+all.length,sets};
}
module.exports={matchingSize,representativeSets};
