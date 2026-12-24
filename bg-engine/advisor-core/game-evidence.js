'use strict';

function classifyGameEvidence({hasStart,hasEnd,hasGap=false,manualObserved=false,
 actorKnown=false,resultConflict=false,versionChange=false}){
 const reasons=[];
 if(!hasStart)reasons.push('missing-start');
 if(!hasEnd)reasons.push('missing-end');
 if(hasGap)reasons.push('record-gap');
 if(manualObserved)reasons.push('manual-intervention');
 else if(!actorKnown)reasons.push('actor-unknown');
 if(resultConflict)reasons.push('result-conflict');
 if(versionChange)reasons.push('version-change');
 const completeness=hasStart&&hasEnd&&!hasGap?'complete':'partial';
 const actor=manualObserved?'mixed':actorKnown?'automatic':'unknown';
 return {completeness,actor,eligible:reasons.length===0,reasons};
}

function classifyJournal(rows){
 const start=rows.find(r=>r.type==='gameStart'&&r.gameStartedAt);
 const end=rows.find(r=>r.type==='gameOver');
 const actions=rows.filter(r=>r.type==='action');
 const versions=new Set(rows.map(r=>r.versionSetHash).filter(Boolean));
 const hasGap=rows.some(r=>r.provenance==='resumed'
  ||r.type==='segmentStart'&&r.reason==='process-resume');
 const manualObserved=rows.some(r=>r.manualIntervention===true||r.actor==='manual');
 const actorKnown=!!start&&start.provenance==='live'&&actions.length>0
  &&actions.every(r=>r.actor==='auto'&&r.manualIntervention===false)
  &&rows.some(r=>r.manualIntervention===false);
 const resultConflict=rows.some(r=>r.type==='resultConflict'
  ||r.type==='gameOver'&&r.place===1&&r.playState==='LOST'
  ||r.type==='gameOver'&&Number.isInteger(r.place)&&r.place>1&&r.playState==='WON');
 return classifyGameEvidence({hasStart:!!start,hasEnd:!!end,hasGap,manualObserved,
  actorKnown,resultConflict,versionChange:versions.size>1});
}
module.exports={classifyGameEvidence,classifyJournal};
