'use strict';
// Current client portrait slots are the displayed grant, not the SDK's old
// increment above a base4. Keep its native stat callbacks and improvement;
// adapt only this parameter bridge on a detached recruit invocation.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),cache=new Map(),
 SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 ID='BG36_MagicItem_450',integer=n=>Number.isSafeInteger(n)&&n>=0;
function load(dir){
 if(cache.has(dir))return cache.get(dir);
 const season15=require(path.join(dir,'package.json')).version==='2.1.5'
  ?require('../../data/season-card-data').seasonCardData(260747):null,
  definition=(season15?.catalog??require('../../data/card-catalog.json')).records[ID],
  cardsSha=season15?.catalog.sources['hsjson-260747'].sha256??SOURCE,
  file=path.join(dir,'dist/cards/impl/trinket/snarky-portrait.js'),text=fs.readFileSync(file,'utf8'),
  amount='const amount = 4 + ((_a = trinket.scriptDataNum1) !== null && _a !== void 0 ? _a : 0);',
  improvement='trinket.scriptDataNum1 = ((_b = trinket.scriptDataNum1) !== null && _b !== void 0 ? _b : 0) + 4;';
 if(text.split(amount).length!==2||text.split(improvement).length!==2)
  return {status:'unavailable',reason:'current-bait-provider-shape-unbound'};
 const copy=new Module(file,module);copy.filename=file;copy.paths=Module._nodeModulePaths(path.dirname(file));
 copy._compile(text.replace(amount,'const amount = trinket.scriptDataNum1;'),file);
 // The combat SDK has no recruit triple lifecycle. Reuse its full attack,
 // stopping the pending strike when Rally has merged the attacker into hand.
 const attackFile=path.join(dir,'dist/simulation/attack.js'),attackText=fs.readFileSync(attackFile,'utf8'),
  strike='const { damageDoneByAttacker: damageDoneByAttacker2, damageDoneByDefender: damageDoneByDefender2 } = performAttack(';
 const recruitAttack=new Module(attackFile,module);recruitAttack.filename=attackFile;
 recruitAttack.paths=Module._nodeModulePaths(path.dirname(attackFile));
 recruitAttack._compile(attackText.replace(strike,
  'if (!attackingBoard.includes(attackingEntity)) {\n'
  +'        (0, exports.processMinionDeath)(attackingBoard, attackingBoardHero, defendingBoard, defendingBoardHero, gameState, true);\n'
  +'        (0, stats_1.applyAfterStatsUpdate)(gameState);\n'
  +'        return;\n    }\n    '+strike),attackFile);
 const provider=copy.exports.SnarkyPortrait;
 if(provider?.cardIds?.length!==1||provider.cardIds[0]!==ID||typeof provider.onAfterFriendlyMinionDeath!=='function')
  return {status:'unavailable',reason:'current-bait-provider-identity-unbound'};
 const result={status:'bound',scope:'native-recruit-bait-death-primary',applyPortraitDeath(source,input){
  const boundary=reason=>({status:'observation-boundary',reason}),cards=input?.gameState?.allCards,
   c=cards?.getCard?.(ID,false),
   amount=source?.scriptDataNum1;
  if(!['BG36_205','BG36_205_G'].includes(input?.deadEntity?.cardId))return {status:'not-applicable'};
  if(cards?.cardsSource?.immutable!==true||cards.cardsSource.sha256!==cardsSha||!cards.cardCatalogIdentity
   ||season15&&cards.cardCatalogIdentity.rulesetId!==season15.catalog.rulesetId
   ||input.gameState.phase!=='recruit'||c?.dbfId!==134637||c.type!=='Battleground_trinket'
   ||c.set!=='Battlegrounds'||c.text!==(definition.printed.templateText??definition.printed.text)
   ||source?.cardId!==ID||!integer(source.entityId)||!source.entityId
   ||!integer(amount)||source.scriptDataNum2!==amount
   ||[3,4,5].some(n=>source['scriptDataNum'+n]!=null&&source['scriptDataNum'+n]!==0)
   ||source.scriptDataNum6!=null&&![0,1,2,3].includes(source.scriptDataNum6)
   ||input.hero?.friendly!==true||input.hero.trinkets?.filter(t=>t.entityId===source.entityId&&t.cardId===ID).length!==1)
   return boundary('current-bait-portrait-source-unbound');
  provider.onAfterFriendlyMinionDeath(source,input);
  source.scriptDataNum2=source.scriptDataNum1;
  return {status:'modeled',scope:'native-recruit-bait-death-primary',amount,
   nextAmount:source.scriptDataNum1,actualGrowthConfirmed:false};
 },attack({attacker,board,hero,bait,tavern,tavernHero,gameState,onGeneratedArrival=null}){
  // One real recruit strike, including native Rally, kill, deathrattle,
  // stats and after-attack hooks. A bait belongs to Bob, while the portrait
  // watches its death from our side; dispatch that existing hook once per
  // death, rather than once per repeated Fishbait deathrattle.
  const mappings=require(path.join(dir,'dist/cards/impl/_card-mappings')).cardMappings,
   fish=mappings[bait.cardId],original=fish.deathrattleEffect,
   gryphon=['BG36_204','BG36_204_G'].includes(attacker.cardId)?mappings[attacker.cardId]:null,
   hyena=['BG36_210','BG36_210_G'].includes(attacker.cardId)?mappings[attacker.cardId]:null,
   charismaId='BG36_MidGameEffect_000t3e2',
   charisma=attacker.enchantments?.some(e=>e.cardId===charismaId)?mappings[charismaId]:null,
   originalRally=gryphon?.rally,originalSummon=hyena?.rally,
   originalCharisma=charisma?.rally,
   inventory=require(path.join(dir,'dist/simulation/cards-in-hand')),
   oldArrival=inventory.addCardsInHand;
  let portraitDispatched=false,burnedRallyCards=0,inCharisma=false;
  const pendingRallyArrivals=[];
  if(onGeneratedArrival){let depth=0;
   inventory.addCardsInHand=(player,units,requested,gs,...rest)=>{
    if(player!==hero||depth)return oldArrival(player,units,requested,gs,...rest);
    const results=[];depth++;
    try{for(const request of requested){
     const batch=oldArrival(player,units,[request],gs,...rest);results.push(...batch);
     for(const arrived of batch)if(player.hand.some(e=>e.entityId===arrived.entityId)){
      const context={board:units,hero:player,gameState:gs,source:attacker,
       ...(inCharisma?{generationScope:'native-recruit-charisma-arrival'}:{})};
      if(hyena&&inCharisma)pendingRallyArrivals.push({arrived,context,zone:'HAND'});
      else onGeneratedArrival(arrived,context);
     }
    }}finally{depth--;}
    return results;
   };
  }
  if(gryphon)gryphon.rally=(source,input)=>{
   // The fixed native hand generator burns requests at ten occupied slots.
   // No chosen identity or arrival hook survives in that case. Avoid drawing
   // a meaningless random identity before the native capacity check.
   if(input.attackingHero.hand.length>=10){
    burnedRallyCards+=source.cardId.endsWith('_G')?2:1;
    return {dmgDoneByAttacker:0,dmgDoneByDefender:0};
   }
   return originalRally(source,input);
  };
  if(hyena&&onGeneratedArrival)hyena.rally=(source,input)=>{
   const existing=new Set(input.attackingBoard);
   const result=originalSummon(source,input);
   for(const arrived of input.attackingBoard.filter(e=>!existing.has(e)&&['BG36_202','BG36_202_G'].includes(e.cardId)))
    pendingRallyArrivals.push({arrived,context:{board,hero,gameState,source:attacker,arrivalZone:'PLAY',
     generationScope:'native-recruit-rally-board-arrival'},zone:'PLAY'});
   return result;
  };
  if(charisma&&onGeneratedArrival)charisma.rally=(source,input)=>{
   inCharisma=true;
   try{return originalCharisma(source,input);}finally{inCharisma=false;}
  };
  fish.deathrattleEffect=(minion,input)=>{
   const value=original(minion,input);
   if(input.deadEntity.entityId===bait.entityId&&!portraitDispatched){
    portraitDispatched=true;
    for(const source of hero.trinkets||[])if(source.cardId===ID){
     const effect=result.applyPortraitDeath(source,{deadEntity:input.deadEntity,board,hero,
      otherBoard:tavern,otherHero:tavernHero,gameState});
     if(effect.status!=='modeled'){const error=Error(effect.reason);error.sdkBoundary=true;throw error;}
    }
   }
   return value;
  };
  try{
   recruitAttack.exports.doFullAttack(attacker,board,hero,bait,tavern,tavernHero,gameState);
   // On the client the summoned Lobster occupies its slot throughout this
   // attack, including repeat Rally and the bait's deathrattle. Triple
   // settlement runs afterward, so it cannot open a slot for those repeats.
   for(const {arrived,context,zone} of pendingRallyArrivals)
    if((zone==='PLAY'?board:hero.hand).includes(arrived))onGeneratedArrival(arrived,context);
  }finally{
   fish.deathrattleEffect=original;
   if(gryphon)gryphon.rally=originalRally;
   if(hyena&&onGeneratedArrival)hyena.rally=originalSummon;
   if(charisma&&onGeneratedArrival)charisma.rally=originalCharisma;
   inventory.addCardsInHand=oldArrival;
  }
  return {status:'projected',scope:'fixed-SDK-single-recruit-attack',baitKilled:bait.health<=0||bait.definitelyDead===true,
   portraitDispatched,burnedRallyCards,actualGrowthConfirmed:false};
 }};
 cache.set(dir,result);return result;
}
module.exports={load};
