'use strict';
// Reuse the pinned shield implementation in both phases. Activity restricts
// providers and observers, while their callbacks still see the full board.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),cache=new Map();
const cyborgAttack={BG25_043:6,BG25_043_G:12};
const inactive=entity=>entity.silenced===true||entity.dormant===true;
function cyborgAttackBonus(board){
 return board.reduce((sum,entity)=>sum+(inactive(entity)?0:cyborgAttack[entity.cardId]??0),0);
}
function compile(file,source){
 const copy=new Module(file,module);copy.filename=file;copy.paths=Module._nodeModulePaths(path.dirname(file));
 copy.cyborgAttackBonus=cyborgAttackBonus;
 copy._compile(source,file);
 return copy.exports;
}
function load(dir){
 if(cache.has(dir))return cache.get(dir);
 const file=path.join(dir,'dist/keywords/divine-shield.js'),source=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n'),
  season15=require(path.join(dir,'package.json')).version==='2.1.5',
  drake=season15?'card_ids_1.CardIds.CyborgDrake_BG25_043':'"BG25_043"',
  goldenDrake=season15?'card_ids_1.CardIds.CyborgDrake_BG25_043_G':'"BG25_043_G"',
  bolvarId=season15?'card_ids_1.CardIds.BolvarFireblood_ICC_858':'"ICC_858"',
  bonus=`6 * boardForDrake.filter((e) => e.cardId === ${drake}).length +\n            12 * boardForDrake.filter((e) => e.cardId === ${goldenDrake}).length`,
  strong='entity.strongDivineShield = false;',
  listener='for (const boardEntity of board) {',
  bolvar=`if (board[i].cardId === ${bolvarId}) {`;
 if(source.split(bonus).length!==3||![strong,listener,bolvar].every(needle=>source.split(needle).length===2))
  return {status:'unavailable',reason:'keyword-provider-filter-unbound'};
 const shieldSource=source.replaceAll(bonus,'module.cyborgAttackBonus(boardForDrake)')
  .replace(strong,strong+(season15?'\n        notify(true, true, preventedDamage);':'')+'\n        return;')
  .replace(listener,listener+'\n        if (boardEntity.silenced === true || boardEntity.dormant === true) continue;')
  .replace(bolvar,`if (board[i].cardId === ${bolvarId} && board[i].silenced !== true && board[i].dormant !== true) {`);
 const result={status:'bound',divineShield:compile(file,shieldSource),reborn:require(path.join(dir,'dist/keywords/reborn')),
  taunt:require(path.join(dir,'dist/keywords/taunt')),
  venomous:require(path.join(dir,'dist/keywords/venomous')),windfury:require(path.join(dir,'dist/keywords/windfury')),
  stealth:require(path.join(dir,'dist/keywords/stealth'))};
 if(season15){
  const {hasKeyword,RESILIENT_KEYWORD}=require(path.join(dir,'dist/cards/cards-data')),
   {notifyBonusKeywordGained}=require(path.join(dir,'dist/simulation/bonus-keyword'));
  result.updateResilient=(entity,value,board,hero,otherHero,gameState)=>{
   if(hasKeyword(entity,RESILIENT_KEYWORD)===value)return;
   entity.resilient=value;
   if(value)notifyBonusKeywordGained(entity,board,hero,otherHero,gameState);
  };
 }
 cache.set(dir,result);return result;
}
function installCombat(dir,sourceSha256){
 const adapter=load(dir);
 if(adapter.status!=='bound')return;
 const selected=cards=>cards?.cardsSource?.immutable===true&&cards.cardsSource.sha256===sourceSha256,
  shield=require(path.join(dir,'dist/keywords/divine-shield')),originalShield=shield.updateDivineShield;
 shield.updateDivineShield=function(entity,board,hero,otherHero,newValue,state){
  const update=selected(state.allCards)?adapter.divineShield.updateDivineShield:originalShield;
  return update.apply(this,arguments);
 };
 const {CyborgDrake}=require(path.join(dir,'dist/cards/impl/minion/cyborg-drake'));
 for(const hook of ['onSpawnedBoardAura','onOtherSpawned','onDespawned','stripAuraFromOther']){
  const original=CyborgDrake[hook];
  CyborgDrake[hook]=function(source,input){
   if(selected(input.gameState.allCards)&&inactive(source))return;
   return original.apply(this,arguments);
  };
 }
 const file=path.join(dir,'dist/simulation/auras.js'),source=fs.readFileSync(file,'utf8'),
  cyborg='setMissingAura(divineShielded, "BG25_043", "BG25_043e", 6, 0, false);';
 if(!source.includes(cyborg))return;
 const repaired=compile(file,source.replace(cyborg,`const cyborgBonus = module.cyborgAttackBonus(board);
    for (const target of divineShielded) {
        if (!target.attackIncludesBoardAuras && !target.enchantments.some((ench) => ench.cardId === "BG25_043e")) target.attack += cyborgBonus;
    }`)
    .replace('const buffers = board.filter((e) => e.cardId === minionCardId);',
      'const buffers = board.filter((e) => e.cardId === minionCardId && e.silenced !== true && e.dormant !== true);')
    .replace('e.attack += attack;', 'if (!e.attackIncludesBoardAuras) e.attack += attack;')
    .replace('e.health += health;', 'if (!e.healthIncludesBoardAuras) e.health += health;')
    .replace('e.attack += 4;', 'if (!e.attackIncludesBoardAuras) e.attack += 4;')
    .replace('e.attack += 7;', 'if (!e.attackIncludesBoardAuras) e.attack += 7;')
    .replace('e.health += 7;', 'if (!e.healthIncludesBoardAuras) e.health += 7;'));
 const auras=require(file),originalAuras=auras.setMissingAuras;
 auras.setMissingAuras=function(board,hero,anomalies,cards){
  return (selected(cards)?repaired.setMissingAuras:originalAuras).apply(this,arguments);
 };
}
module.exports={load,installCombat,cyborgAttackBonus};
