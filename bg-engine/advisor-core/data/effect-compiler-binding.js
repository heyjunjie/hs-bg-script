'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const SOURCES=Object.freeze(['data/effect-semantics.js','data/season15-revised-effects.js','data/season15-yogg-wheel.js','data/season15-hero-effects.js','data/season15-hero-sources.js','data/season-card-data.js','data/current-bonus-keywords.js','data/spell-siphon-rules.js','data/dark-gift-mechanisms.json','data/cast-growth-mechanisms.json','data/tavern-spell-mechanisms.json','data/minion-mechanisms.json',
 'data/physical-play-rules.js','data/battleground-quest-rules.js','data/battleground-hero-economy-rules.js','data/battleground-anomaly-rules.js','data/turn-trinket-rules.js',
 'data/battleground-quest-reward-rules.js','data/battleground-quest-reward-growth.js','data/battleground-quest-reward-combat.js',
 'data/battleground-hero-identity.js','data/current-spellcraft.js','data/minion-rule-alias.js','data/attachment-stat-rules.js','data/sale-transfer-layer.js','data/minion-event-rules.js',
 'data/tribal-battlecry-rules.js','data/battlecruiser-upgrade-rules.js','data/end-turn-resource-rules.js','data/choice-branch-rules.js',
 'data/minion-native-trigger-rules.js','data/spell-clause-rules.js','data/enchantment-state-rules.js','data/minion-clause-rules.js','data/frozen-form-inventory.js',
 'actions.js','brain/dark-discovery.js','brain/baller-sale-effect.js','brain/hookfang-discovery.js','data/card-record.js','diagnostics/evaluation-evidence.js','data/effect-compiler-binding.js']);
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const sourceRoot=path.resolve(__dirname,'..');
function captureEffectCompilerBinding(root=sourceRoot){
 const content={schema:'effect-compiler-binding/v1',files:SOURCES.map(name=>{
  const file=path.resolve(root,name);if(!fs.lstatSync(file).isFile())throw Error('compiler-source-not-regular-file:'+name);
  return {path:name,sha256:hash(fs.readFileSync(file))};
 })};
 return {...content,sha256:hash(JSON.stringify(content))};
}
function verifyEffectCompilerBinding(binding,root=sourceRoot){
 try{
  if(binding?.schema!=='effect-compiler-binding/v1'||!Array.isArray(binding.files)
    ||binding.files.length!==SOURCES.length||new Set(binding.files.map(f=>f.path)).size!==SOURCES.length
    ||binding.files.some(f=>!SOURCES.includes(f.path)))return {verified:false,reason:'compiler-binding-members-missing-or-unexpected'};
  const expected=captureEffectCompilerBinding(root);
  const actual=hash(JSON.stringify({schema:binding.schema,files:binding.files}));
  if(actual!==binding.sha256||expected.sha256!==binding.sha256)return {verified:false,reason:'compiler-code-or-rule-data-changed'};
  return {verified:true,sha256:expected.sha256};
 }catch(error){return {verified:false,reason:'compiler-source-unavailable',error:error.message};}
}
module.exports={SOURCES,captureEffectCompilerBinding,verifyEffectCompilerBinding};
