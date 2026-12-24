'use strict';
const fs=require('node:fs'),path=require('node:path'),{sha256Hex}=require('../shared/hash');
function bundledCardOptions(root=__dirname, manifest=JSON.parse(fs.readFileSync(path.join(root,'foundation-runtime.json'),'utf8'))){
 const {cards,catalog}=manifest.artifacts;
 return {cardsFile:path.resolve(root,cards.path),immutable:true,expectedSha256:cards.sha256,
  cardCatalogFile:path.resolve(root,catalog.path),expectedCatalogSha256:catalog.sha256};
}
function bundledFoundation(root=__dirname){
 const manifestFile=path.join(root,'foundation-runtime.json');if(!fs.existsSync(manifestFile))return null;
 const manifest=JSON.parse(fs.readFileSync(manifestFile));if(manifest.schema!=='foundation-runtime/v1')throw Error('invalid-foundation-runtime');
 const files={};
 for(const [kind,artifact]of Object.entries(manifest.artifacts)){
  const file=path.resolve(root,artifact.path),relative=path.relative(root,file);
  if(relative.startsWith('..')||path.isAbsolute(relative)||fs.lstatSync(file).isSymbolicLink())throw Error('foundation-artifact-outside-data-root');
  const sha256=sha256Hex(fs.readFileSync(file));
  if(sha256!==artifact.sha256)throw Error('foundation-artifact-hash-mismatch:'+kind);files[kind]=file;
 }
 const catalog=JSON.parse(fs.readFileSync(files.catalog)),ruleset=JSON.parse(fs.readFileSync(files.ruleset));
 if(catalog.sha256!==manifest.catalogHash||ruleset.catalogHash!==catalog.sha256||ruleset.id!==manifest.rulesetId
  ||!Object.values(catalog.sources).some(s=>s.sha256===manifest.artifacts.cards.sha256))throw Error('foundation-ruleset-binding-mismatch');
 const effects=JSON.parse(fs.readFileSync(files.effects)),capabilities=JSON.parse(fs.readFileSync(files.capabilities));
 if(effects.catalogHash!==catalog.sha256||effects.rulesetHash!==ruleset.sha256
  ||capabilities.catalogHash!==catalog.sha256||capabilities.effectsHash!==effects.sha256)
  throw Error('foundation-effect-or-capability-binding-mismatch');
 const compiler=require('./effect-compiler-binding').verifyEffectCompilerBinding(effects.compilerBinding,path.resolve(root,'..'));
 if(!compiler.verified)throw Error('foundation-effect-compiler-binding-mismatch:'+compiler.reason);
 if(capabilities.rows?.some(r=>r.layers?.forecast==='verified')){
  const native=require('./native-model-binding').verifyNativeModelBinding(capabilities.nativeModelBinding,capabilities.rows,path.resolve(root,'..'));
  if(!native.verified)throw Error('foundation-native-model-binding-mismatch:'+native.reason);
 }
 const loadOptions=bundledCardOptions(root,manifest);
 return {manifest,manifestFile,files,loadOptions,cardsHash:manifest.artifacts.cards.sha256,catalogHash:catalog.sha256};
}
module.exports={bundledFoundation,bundledCardOptions};
