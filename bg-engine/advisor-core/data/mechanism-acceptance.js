'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function matchesDigest(e,digest){
 try{return !!e?.path&&/^[a-f0-9]{64}$/.test(e.sha256||'')&&digest(e.path)===e.sha256;}
 catch{return false;}
}
function verifiedFile(e){return matchesDigest(e,hash);}
const fileKey=(file,value)=>JSON.stringify([path.resolve(file),value]);
const flowKey=(cardId,effectId)=>JSON.stringify([cardId,effectId]);

// Reuse the immutable inputs read during one synchronous verification pass.
// Every new pass reads current disk bytes again.
function createMechanismAcceptanceVerifier(){
 const digests=new Map(),runs=new Map();
 const checkFile=e=>matchesDigest(e,file=>{
  const resolved=path.resolve(file);
  if(!digests.has(resolved))digests.set(resolved,hash(resolved));
  return digests.get(resolved);
 });
 function indexedRun(file){
  const resolved=path.resolve(file);
  if(!runs.has(resolved)){
   const run=JSON.parse(fs.readFileSync(resolved));
   const passes=new Set((run.passes??[]).map(p=>fileKey(p.file,p.name)));
   const sources=new Set((run.sources??[]).map(s=>fileKey(s.path,s.sha256)));
   const flows=new Map();
   for(const flow of run.offlineFlows??[]){
    const key=flowKey(flow.cardId,flow.effectId),group=flows.get(key)??[];
    group.push(flow);
    flows.set(key,group);
   }
   runs.set(resolved,{run,passes,sources,flows});
  }
  return runs.get(resolved);
 }
 return (item,expected)=>verify(item,expected,checkFile,indexedRun);
}

function verify(item,{cardId,effectId,definitionHash,effectHash}={},checkFile,indexedRun){
 const errors=[];
 let offlineFlowVerified=false;
 if(item?.cardId!==cardId||item?.effectId!==effectId||item?.status!=='verified')errors.push('identity-or-status');
 if(!checkFile(item?.source))errors.push('source-hash');
 if(!item?.sources?.length||!item.sources.every(checkFile))errors.push('dependent-source-hash');
 if(item?.definitionHash!==definitionHash||item?.effectHash!==effectHash)errors.push('definition-or-effect-changed');
 const cases=[...(item?.tests?.positive||[]),...(item?.tests?.negative||[])];
 if(!item?.tests?.positive?.length||!item?.tests?.negative?.length||!cases.every(c=>c.name&&checkFile(c)))errors.push('case-files');
 if(!checkFile(item?.testRun))errors.push('test-run-hash');
 else try{
  const {run,passes,sources,flows}=indexedRun(item.testRun.path);
  if(run.schema!=='card-mechanism-test-run/v1'||!run.passed||run.exitCode!==0||!run.sourceUnchanged
   ||run.fail!==0||run.skipped!==0||run.cancelled!==0||run.tests<=0)errors.push('test-run-failed');
  if(!checkFile(run.events))errors.push('test-events-hash');
  for(const c of cases)if(!passes.has(fileKey(c.path,c.name)))errors.push('named-case-not-passed:'+c.name);
  for(const source of [item.source,...item.sources||[],...cases].filter(Boolean))
   if(!sources.has(fileKey(source.path,source.sha256)))errors.push('source-not-tested:'+source.path);
  const registrations=flows.get(flowKey(cardId,effectId));
  offlineFlowVerified=registrations?.length===1&&['positive','negative'].every(p=>{
   const declared=registrations[0][p],tested=item.tests?.[p];
   return declared?.length>0&&declared.length===tested?.length&&declared.every((r,i)=>
    r.name===tested[i].name&&path.resolve(r.file)===path.resolve(tested[i].path));
  });
 }catch{errors.push('test-run-unreadable');}
 const verified=errors.length===0;
 return {verified,offlineFlowVerified:verified&&offlineFlowVerified,errors:[...new Set(errors)]};
}
const verifyMechanismAcceptance=(item,expected)=>createMechanismAcceptanceVerifier()(item,expected);
module.exports={verifiedFile,verifyMechanismAcceptance,createMechanismAcceptanceVerifier};
