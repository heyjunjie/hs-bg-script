'use strict';
const fs=require('node:fs'),path=require('node:path'),{sha256Hex,sha256Json}=require('../shared/hash');
// The build hook generates this file for the package. Only model source belongs in the binding.
const PACKAGE_METADATA='build-info.json';
const DERIVED=new Set(['data/card-catalog.json','data/bg-ruleset.json','data/effect-ir.json',
 'data/card-capabilities.json','data/foundation-runtime.json','data/foundation-260747-solo.json']);
const isDerivedFoundationFile=relative=>DERIVED.has(relative);
const hash=sha256Hex,rootDefault=path.resolve(__dirname,'..');
const digest=sha256Json;
function sourceFiles(root){const files=[];
 const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
  const absolute=path.join(dir,entry.name),relative=path.relative(root,absolute).replaceAll('\\','/');
  if(entry.name==='__pycache__'||entry.name.endsWith('.pyc')||relative===PACKAGE_METADATA||isDerivedFoundationFile(relative))continue;
  if(entry.isSymbolicLink())throw Error('native-source-symlink:'+relative);
  if(entry.isDirectory())walk(absolute);else if(entry.isFile())files.push({path:relative,sha256:hash(fs.readFileSync(absolute))});
 }};walk(root);return files.sort((a,b)=>a.path.localeCompare(b.path,'en'));
}
function modelIds(rows){return rows.filter(r=>r.layers?.forecast==='verified').map(r=>({cardId:r.cardId,effectId:r.effectId,
 definitionHash:r.evidence?.model?.definitionHash,effectHash:r.evidence?.model?.effectHash})).sort((a,b)=>a.cardId.localeCompare(b.cardId,'en')||a.effectId.localeCompare(b.effectId,'en'));}
function captureNativeModelBinding(rows,root=rootDefault){
 const files=sourceFiles(root),models=modelIds(rows);
 for(const row of rows.filter(r=>r.layers?.forecast==='verified')){
  const accepted=row.evidence?.model?.sources?.map(f=>{const normalized=f.path.replaceAll('\\','/'),index=normalized.lastIndexOf('/src/');
   if(index<0)throw Error('accepted-model-source-closure-path');return {path:normalized.slice(index+5),sha256:f.sha256};
  }).sort((a,b)=>a.path.localeCompare(b.path,'en'));
  if(!accepted||digest(accepted)!==digest(files))throw Error('accepted-model-source-closure-mismatch:'+row.cardId);
 }
 const content={schema:'native-model-binding/v1',models,files};return {...content,sha256:digest(content)};
}
function verifyNativeModelBinding(binding,rows,root=rootDefault){
 try{
  if(binding?.schema!=='native-model-binding/v1'||!Array.isArray(binding.files)||!Array.isArray(binding.models))return {verified:false,reason:'native-model-binding-missing'};
  const actual={schema:binding.schema,models:binding.models,files:binding.files};
  if(digest(actual)!==binding.sha256||digest(binding.models)!==digest(modelIds(rows)))return {verified:false,reason:'native-model-members-or-binding-changed'};
  if(digest(binding.files)!==digest(sourceFiles(root)))return {verified:false,reason:'native-model-runtime-source-changed'};
  return {verified:true,models:binding.models.length,sha256:binding.sha256};
 }catch(error){return {verified:false,reason:'native-model-source-unavailable',error:error.message};}
}
module.exports={captureNativeModelBinding,verifyNativeModelBinding,isDerivedFoundationFile};
