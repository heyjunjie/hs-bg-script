'use strict';
function key(action){
 const choice=action.subOptionIndex!=null||action.subOptionCount>1||action.subOptions?.length>1,
  target=action.target!=null,
  mode=action.additionalTarget!=null?'two-target':action.magneticExpected||action.magneticOnly?'magnetic':choice?target?'choice-target':'choice':target?'target':'plain';
 return 'input:'+action.kind+':'+mode;
}
function estimate(timings,input,percentile){
 const action=typeof input==='object'?input:null,kind=action?.kind??input,
  specific=action?timings.get(key(action)):null;
 if(action?.additionalTarget!=null){
  const samples=(specific||[]).filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b);
  if(samples.length>=5)return Math.max(700,samples[Math.ceil(samples.length*percentile)-1]);
  // Until measured as a complete two-target input, estimate one more click
  // and the existing 400ms target interval from the ordinary two-click input.
  const single={...action};delete single.additionalTarget;
  const baseline=estimate(timings,single,percentile);
  return baseline+400+Math.max(0,baseline-400)/2;
 }
 const samples=(specific?.length>=5?specific:timings.get(kind)||[]).filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b);
 return samples.length<5?kind==='activate'?1800:1400:Math.max(700,samples[Math.ceil(samples.length*percentile)-1]);
}
function record(timings,action,ms){
 for(const id of [action.kind,key(action)]){
  const samples=timings.get(id)||[];samples.push(ms);if(samples.length>100)samples.shift();timings.set(id,samples);
 }
}
function decorate(candidate,brain){
 if(typeof brain.actionDuration!=='function')return candidate;
 const ordinary=brain.actionDuration(candidate.action.kind),
  commonBase=candidate.durationMs===ordinary,
  adjust=(ms,a)=>{const shaped=brain.actionDuration(a),value=Number.isFinite(ms)?ms:ordinary;
   return commonBase?shaped+Math.max(0,value-ordinary):Math.max(value,shaped);};
 return {...candidate,durationMs:adjust(candidate.durationMs,candidate.action),
  durationForAction:a=>adjust(candidate.durationForAction?candidate.durationForAction(a):candidate.durationMs,a)};
}
module.exports={key,estimate,record,decorate};
