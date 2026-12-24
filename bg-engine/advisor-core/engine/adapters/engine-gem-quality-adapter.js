'use strict';
const fs=require('fs'),path=require('path'),rule=require('../../data/gem-quality-combat-rules'),
 {CURRENT_CARDS_SHA256:SOURCE,compilePatchedModule}=require('../adapter-kit'),{sha256Hex}=require('../../shared/hash'),installed=new WeakMap(),integer=n=>Number.isSafeInteger(n)&&n>=0;
const hooks={
 'sanguine-refiner':{hash:'be527f6315a69bfa956e604d183c6645eb12eb1d56028995827d5476280f609b',name:'SanguineRefiner',method:'rally'},
 'sanguine-champion':{hash:'2691f441f757b3e8713f034018fded71e4ddbab2f20fe462dd1e311539601f34',name:'SanguineChampion',method:'deathrattleSpawn'}};
const gemHash='32e5b7cf687991c76af2ec9e2ef2132d414234c58d9dd75f6bc52cc08fdce824';
function installGemPhase(file){
 const gems=require(file),
  source=fs.readFileSync(file,'utf8'),original='const cronesMult = goldenCrones > 0 ? 3 : crones > 0 ? 2 : 1;';
 if(source.split(original).length!==2)throw Error('gem-recruit-phase-hook-unbound');
 // Keep native batches, ledgers and callbacks. An explicit recruit prefix
 // may omit only an unresolved Roogug target; complete worlds never opt in.
 const exposedExports=compilePatchedModule(file,source.replace(original,'const cronesMult = gameState.phase === "recruit" ? 1 : goldenCrones > 0 ? 3 : crones > 0 ? 2 : 1;')
  .replace('const roogugTarget = (0, utils_1.pickRandom)(roogugTargets);',
   'const roogugTarget = gameState.phase === "recruit" && gameState.recruitRoogugPrefix?.(source, target, roogugTargets) ? undefined : (0, utils_1.pickRandom)(roogugTargets);'),module);
 const adapted=exposedExports.playBloodGemsOn;
 // Recursive native gems still travel through the same public dispatcher.
 exposedExports.playBloodGemsOn=(...args)=>gems.playBloodGemsOn(...args);
 gems.playBloodGemsOn=adapted;
}
function unboundSource(source){
 throw Object.assign(Error('gem-combat-quality-current-source-unbound:'+source.cardId),{sdkBoundary:true});
}
function assertCurrentSource(source,cards){if(source.silenced===true||source.dormant===true)return null;
 const pair=rule.parameters(source.cardId,Array.from({length:6},(_,i)=>source['scriptDataNum'+(i+1)]),source.cardText);
 if(!rule.definition(source.cardId,id=>cards.getCard(id))||source.silenced!==false||source.dormant!==false||!pair)
  return unboundSource(source);
 return pair;
}
function install({simDir,version,refVersion}){const metadata={id:'frozen-current-gem-combat-quality/v1',engine:version,reference:refVersion,sourceSha256:SOURCE},files={};
 if(version!=='1.1.773'||refVersion!=='3.0.218')return {...metadata,installed:false,reason:'different-engine-version'};
 for(const [name,h]of Object.entries(hooks)){const file=path.join(simDir,'dist/cards/impl/minion/'+name+'.js');
  if(!fs.existsSync(file)||sha256Hex(fs.readFileSync(file))!==h.hash)return {...metadata,installed:false,reason:'different-engine-hook'};
  files[name]=file;}
 const gemFile=path.join(simDir,'dist/simulation/blood-gems.js');
 if(!fs.existsSync(gemFile)||sha256Hex(fs.readFileSync(gemFile))!==gemHash)
  return {...metadata,installed:false,reason:'different-engine-gem-hook'};
 const first=require(files['sanguine-refiner']).SanguineRefiner;if(installed.has(first))return installed.get(first);
 installGemPhase(gemFile);
 for(const [name,h]of Object.entries(hooks)){const hook=require(files[name])[h.name],original=hook[h.method];
  hook[h.method]=(source,input)=>{const cards=input.gameState?.allCards,selected=cards?.cardsSource;
   if(selected?.immutable!==true||selected.sha256!==SOURCE)return original(source,input);
   const noOp=()=>h.method==='rally'?{dmgDoneByAttacker:0,dmgDoneByDefender:0}:[];
   if(source.silenced===true||source.dormant===true)return noOp();
   const hero=input.attackingHero||input.boardWithDeadEntityHero,board=input.attackingBoard||input.boardWithDeadEntity,
    pair=assertCurrentSource(source,cards),
    present=Array.isArray(board)&&board.includes(source),detached=h.method==='deathrattleSpawn'&&Array.isArray(board)&&input.deadEntity===source
     &&(source.health<=0||source.definitelyDead===true)&&board.every(e=>e.entityId!==source.entityId),info=hero?.globalInfo;
   if(!rule.definition(source.cardId,id=>cards.getCard(id))||rule.DEFS[source.cardId].event!==(h.method==='rally'?'rally':'deathrattle')
    ||source.silenced!==false||source.dormant!==false||!integer(source.entityId)||source.entityId===0||!present&&!detached
    ||typeof hero?.friendly!=='boolean'||source.friendly!==hero.friendly||!pair
    ||source.nativeOriginalCombatGemSource&&!['BloodGemAttackBonus','BloodGemHealthBonus'].every(k=>integer(hero.handSelfCounterKnowledge?.[k]))
    ||![info?.BloodGemAttackBonus,info?.BloodGemHealthBonus].every(integer)
    ||![info.BloodGemAttackBonus+pair[0],info.BloodGemHealthBonus+pair[1]].every(integer))return unboundSource(source);
   info.BloodGemAttackBonus+=pair[0];info.BloodGemHealthBonus+=pair[1];return noOp();
  };
 }
 const result=Object.freeze({...metadata,installed:true,hookSha256:{...Object.fromEntries(Object.entries(hooks).map(([name,h])=>[name,h.hash])),bloodGems:gemHash},
  scope:'current ordinary/golden Refiner rally and Champion deathrattle own quality counters; Crone multiplier only outside explicit recruit phase; native gem/enchantment/callback order retained; cross-round attribution/live separate'});
 installed.set(first,result);return result;
}
module.exports={install,assertCurrentSource};
