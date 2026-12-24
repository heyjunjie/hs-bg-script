'use strict';
// Expose the pinned SDK's private arrival dispatch without changing its file
// or duplicating its listener/quest order. The random identity remains null.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),Module=require('node:module'),cache=new Map();
const MYSTIC_ESSENCE='BG36_MidGameEffect_000t5e2';
const LAST_TAVERN_COPY_IDS=new Set(['BG34_Giant_325','BG34_Giant_325_G']);
const RANDOM_HAND_SPELLS={
 BG36_101:{file:'unwilling-slacker',exportName:'UnwillingSlacker',method:'deathrattleSpawn',printedCost:1},
 BG28_635:{file:'whirling-lass-o-matic',exportName:'WhirlingLassOMatic',method:'rally'},
 BG34_520:{file:'spirit-drake',exportName:'SpiritDrake',method:'avenge',combatOnly:true},
 BG34_Giant_582:{file:'timewarped-sporebat',exportName:'TimewarpedSporebat',method:'deathrattleSpawn',minPrintedCost:2},
 BG23_014:{file:'pashmar-the-vengeful',exportName:'PashmarTheVengeful',method:'avenge',combatOnly:true,spellcraft:true,tierBound:true,tavern:false},
 BG34_Giant_211:{file:'timewarped-pashmar',exportName:'TimewarpedPashmar',method:'avenge',combatOnly:true,spellcraft:true,tierBound:true},
 BG34_PreMadeChamp_091:{file:'timewarped-calligrapher',exportName:'TimewarpedCalligrapher',methods:['battlecry','deathrattleSpawn','rally']},
 BG32_MagicItem_171:{file:'divine-signet',exportName:'DivineSignet',folder:'trinket',method:'onDivineShieldUpdated',combatOnly:true,combatLimitSlot:2},
};
const randomHandSpellRule=cardId=>RANDOM_HAND_SPELLS[cardId?.replace(/_G$/,'')];
const handlesRandomHandSpell=(cardId,method)=>{
 const rule=randomHandSpellRule(cardId);
 return rule?.method===method||rule?.methods?.includes(method)===true;
};
const handCapacity=(player,gameState)=>gameState.recruitHandMax??player.handMax??10;
function load(simDir){
 if(cache.has(simDir))return cache.get(simDir);
 const file=path.join(simDir,'dist/simulation/cards-in-hand.js'),bytes=fs.readFileSync(file),
  hash=crypto.createHash('sha256').update(bytes).digest('hex'),
  season15=hash==='6a30cad13898087542b44a94cffe0c593b5e4f9803719eb2280415775e088250';
 if(!season15&&hash!=='9293d5d342ea84761c9f83b7ed99d65f101de20161eda6a25daa48b08c02c168')
  throw Error('typed-hand-arrival-sdk-hook-unbound');
 const exposed=new Module(file,module);exposed.filename=file;exposed.paths=Module._nodeModulePaths(path.dirname(file));
 exposed.handCapacity=handCapacity;
 const original=season15?bytes.toString('utf8'):fs.readFileSync(path.join(__dirname,'../../upstream-rules/37.0.2/dist/simulation/cards-in-hand.js'),'utf8'),
  captainId=season15?'card_ids_1.CardIds.Thorncaptain_BG25_045_G':'"BG25_045_G"',
  sageId=season15?'card_ids_1.CardIds.DeathsHeadSage_BG20_HERO_103_Buddy':'"BG20_HERO_103_Buddy"',
  goldenSageId=season15?'card_ids_1.CardIds.DeathsHeadSage_BG20_HERO_103_Buddy_G':'"BG20_HERO_103_Buddy_G"',
  captain=`(0, stats_1.modifyStats)(captain, captain, 0, captain.cardId === ${captainId} ? 2 : 1, board, playerEntity, gameState);`,
  capacity='playerEntity.hand.length >= 10';
 if(original.split(captain).length!==2||original.split(capacity).length!==2)throw Error('captain-arrival-sdk-hook-unbound');
 // The callback remains the original SDK operation. A recruit observer can
 // identify this exact temporary gain without guessing from all self-buffs.
 // Both arrival paths use the receiving player’s observed capacity. A
 // detached recruit projection keeps its own override; absent data stays at ten.
 const source=original.replace('(0, spell_siphon_1.syncSpellSiphon)(cardToAdd, (_d = (_c = playerEntity.globalInfo) === null || _c === void 0 ? void 0 : _c.TavernSpellsCastThisGame) !== null && _d !== void 0 ? _d : 0);',
   'if (observedSpellSiphonCounter(playerEntity) !== null) (0, spell_siphon_1.syncSpellSiphon)(cardToAdd, observedSpellSiphonCounter(playerEntity));')
  .replace(capacity,'playerEntity.hand.length >= handCapacity(playerEntity, gameState)')
  // A count-only recruit arrival has no card object and still notifies board listeners.
  .replace('const addedImpl = _card_mappings_1.cardMappings[card.cardId];',
   'const addedImpl = card && _card_mappings_1.cardMappings[card.cardId];')
  .replace('const onCardAddedToHandImpl = _card_mappings_1.cardMappings[entity.cardId];',
   'if (entity.silenced === true || entity.dormant === true) continue;\n        const onCardAddedToHandImpl = _card_mappings_1.cardMappings[entity.cardId];')
  .replace(`board.filter((e) => e.cardId === ${sageId})`,
   `board.filter((e) => e.cardId === ${sageId} && e.silenced !== true && e.dormant !== true)`)
  .replace(`board.filter((e) => e.cardId === ${goldenSageId})`,
   `board.filter((e) => e.cardId === ${goldenSageId} && e.silenced !== true && e.dormant !== true)`)
  .replace('cardsThatWillBeAdded.push({ ...cardToAdd });',
   'cardsThatWillBeAdded.push({ ...cardToAdd, entityId: gameState.sharedState.currentEntityId++ });')
  .replace('const cardsThatWillBeAdded = [];','const cardsThatWillBeAdded = []; const recruitArrivalOrigins = new Map();')
  .replace('cardsThatWillBeAdded.push(cardToAdd);','cardsThatWillBeAdded.push(cardToAdd); recruitArrivalOrigins.set(cardToAdd, cardAdded);')
  .replace('playerEntity.hand.push(cardsThatWillBeAdded[i]);',
   'if (gameState.recruitHandAcquisition) gameState.recruitHandAcquisition(cardsThatWillBeAdded[i], recruitArrivalOrigins.get(cardsThatWillBeAdded[i]));\n        playerEntity.hand.push(cardsThatWillBeAdded[i]);')
  .replace(captain,'if (captain.silenced !== true && captain.dormant !== true) { const apply = () => { '+captain+' };\n'
  +'        if (gameState.recruitCaptainArrival) gameState.recruitCaptainArrival(captain, apply); else apply(); }');
 exposed._compile('"use strict";\nconst handCapacity = module.handCapacity;\nconst observedSpellSiphonCounter = require('+JSON.stringify(require.resolve('./engine-spell-siphon-adapter'))+').knownCounter;\n'
  +source+'\nexports.typedHandArrival = onCardAddedToHand;\n',file);
 const arrival=exposed.exports.typedHandArrival;arrival.addCardsInHand=exposed.exports.addCardsInHand;
 arrival.addTypedSpellsInHand=(player,board,count,sourceId,gameState,attribution)=>
  addTypedSpellBatch(player,board,Array(count).fill('tavern-spell'),sourceId,gameState,attribution);
 function addTypedSpellBatch(player,board,families,sourceId,gameState,
  {sourceCardId,effectCardId,printedCost,minPrintedCost,maxSpellcraftTier,minionStats=false}={}){
  const added=[],max=handCapacity(player,gameState),before=player.hand.length;
  const tavernPool=families.includes('tavern-spell')?require('../../data/pool-view').tavernSpellCandidates({
   clientBuild:gameState.cardsData?.currentClientBuild,mode:gameState.cardsData?.currentBattlegroundMode??null,printedCost:printedCost??null,minPrintedCost:minPrintedCost??null,minionStats,
  }):null;
  const poolEvidence=tavernPool&&{poolViewId:tavernPool.poolViewId,mode:tavernPool.mode,
   printedCost:tavernPool.printedCost,minPrintedCost:tavernPool.minPrintedCost,
   eligibleDefinitions:tavernPool.cardIds.length,
   ...(minionStats&&{minionStats,unresolvedDefinitions:tavernPool.unresolvedDefinitions}),scope:'fixed-tavern-eligibility-only'};
  for(const family of families){
   if(player.hand.length>=max)break;
   const token={entityId:gameState.sharedState.currentEntityId++,cardId:null,resourceFamily:family,
    resourceSourceId:sourceId,recruitSpellOnly:true,friendly:player.friendly,enchantments:[],
    ...(printedCost==null?{}:{resourcePrintedCost:printedCost}),
    ...(minPrintedCost==null?{}:{resourceMinPrintedCost:minPrintedCost}),
    ...(family==='tavern-spell'&&poolEvidence?{resourcePool:poolEvidence}:{}),
    ...(family==='spellcraft'&&maxSpellcraftTier!=null?{resourceMaxTier:maxSpellcraftTier}:{})};
   player.hand.push(token);added.push(token);arrival(player,token,board,gameState);
  }
  if(sourceCardId)gameState.recordTypedHandSpells?.({
   player,sourceId,sourceCardId,effectCardId,requested:families.length,requestedFamilies:families,handBefore:before,arrivals:added});
  return added;
 }
 arrival.addTypedSpellBatch=addTypedSpellBatch;
 cache.set(simDir,arrival);return arrival;
}
function applyMysticEssence(simDir,source,input){
 load(simDir).addTypedSpellsInHand(input.boardWithDeadEntityHero,input.boardWithDeadEntity,1,source.entityId,input.gameState,
  {sourceCardId:source.cardId,effectCardId:MYSTIC_ESSENCE});
 return [];
}
function installRandomHandSpellProducers(simDir,sourceSha){
 const hand=require(path.join(simDir,'dist/simulation/cards-in-hand.js')),frozen=require('../../data/card-catalog.json').records;
 for(const [id,rule] of Object.entries(RANDOM_HAND_SPELLS)){
  const {file,exportName,folder='minion',method:singleMethod,methods=[singleMethod],printedCost,minPrintedCost,
   combatOnly,spellcraft,tierBound,tavern,combatLimitSlot}=rule;
  const implementation=require(path.join(simDir,'dist/cards/impl',folder,file))[exportName];
  if(combatLimitSlot){
   implementation.startOfCombatTiming='pre-combat';
   implementation.startOfCombat=(source,input)=>{
    const selected=input.gameState.allCards.cardsSource;
    if(selected?.immutable===true&&selected.sha256===sourceSha&&source.cardId===id
     &&!source.silenced&&!source.dormant){
     source.scriptDataNum1=source['scriptDataNum'+combatLimitSlot]??frozen[id].printed.scriptSlots[combatLimitSlot-1];
    }
    return false;
   };
  }
  for(const method of methods){
  const original=implementation[method];
  implementation[method]=function(source,input){
   const gameState=input.gameState,cards=gameState.allCards,selected=cards.cardsSource,
    c=cards.getCard(source.cardId,false),definition=frozen[source.cardId];
   if(selected?.immutable!==true||selected.sha256!==sourceSha||!definition||c?.dbfId!==definition.identity.dbfId
    ||c.text!==definition.printed.templateText)return original.apply(this,arguments);
   if(combatOnly&&gameState.phase==='recruit'||source.silenced===true||source.dormant===true)
    return method==='deathrattleSpawn'?[]:method==='rally'?{dmgDoneByAttacker:0,dmgDoneByDefender:0}:undefined;
   if(method==='onDivineShieldUpdated'&&(input.previousValue!==true||input.target.divineShield!==false))return;
   // Intercept only the pickers this effect requests. The native callback
   // still owns ordering and quantity.
   const add=hand.addCardsInHand,data=gameState.cardsData,
    spellcraftRequest=Symbol('spellcraft'),tavernRequest=Symbol('tavern-spell'),
    selectors=['getRandomSpellcraft','getRandomTavernSpell'].map(key=>[key,Object.getOwnPropertyDescriptor(data,key)]);
   let maxSpellcraftTier;
   if(tavern!==false)data.getRandomTavernSpell=()=>tavernRequest;
   if(spellcraft)data.getRandomSpellcraft=options=>{
    if(tierBound&&Number.isSafeInteger(input.hero.tavernTier))maxSpellcraftTier=options.maxTavernTier;
    return spellcraftRequest;
   };
   const restorePicker=()=>{
    for(const [key,descriptor] of selectors){
     if(descriptor)Object.defineProperty(data,key,descriptor);
     else delete data[key];
    }
   };
   hand.addCardsInHand=(hero,board,requested,state,...rest)=>{
    if(state!==gameState||!requested.length||requested.some(id=>id!==tavernRequest&&id!==spellcraftRequest))return add(hero,board,requested,state,...rest);
    hand.addCardsInHand=add;restorePicker();
    const families=requested.map(id=>id===spellcraftRequest?'spellcraft':'tavern-spell');
    return load(simDir).addTypedSpellBatch(hero,board,families,source.entityId,state,
     {sourceCardId:source.cardId,printedCost,minPrintedCost,maxSpellcraftTier});
   };
   try{return original.apply(this,arguments);}finally{hand.addCardsInHand=add;restorePicker();}
  };
  }
 }
}
function installLastTavernSpellDeathrattle(simDir,sourceSha){
 const {TimewarpedRiplash}=require(path.join(simDir,'dist/cards/impl/minion/timewarped-riplash'));
 const native=TimewarpedRiplash.deathrattleSpawn;
 TimewarpedRiplash.deathrattleSpawn=function(source,input){
  const {allCards,cardsData}=input.gameState,selected=allCards.cardsSource;
  if(selected?.immutable!==true||selected.sha256!==sourceSha)return native.apply(this,arguments);
  const last=input.boardWithDeadEntityHero.globalInfo.LastTavernSpellCardId;
  if(source.silenced||source.dormant||!last||allCards.getCard(last,false)?.spellSchool!=='TAVERN')return [];
  const chooser=Object.getOwnPropertyDescriptor(cardsData,'getRandomTavernSpell');
  cardsData.getRandomTavernSpell=()=>last;
  try{return native.apply(this,arguments);}
  finally{
   if(chooser)Object.defineProperty(cardsData,'getRandomTavernSpell',chooser);
   else delete cardsData.getRandomTavernSpell;
  }
 };
}
function installMultiDiscoverBoundary(simDir,sourceSha){
 const {TimewarpedRitual}=require(path.join(simDir,'dist/cards/impl/bg-spell/timewarped-ritual'));
 const native=TimewarpedRitual.castTavernSpell;
 TimewarpedRitual.castTavernSpell=function(spellId,input){
  const selected=input.gameState.allCards.cardsSource;
  if(selected?.immutable!==true||selected.sha256!==sourceSha)return native.apply(this,arguments);
  // This callback would generate a minion and a spell instead of two chosen minions.
  throw Object.assign(Error('timewarped-ritual-discovery-requires-observed-choices'),{sdkBoundary:true});
 };
}
module.exports={load,MYSTIC_ESSENCE,LAST_TAVERN_COPY_IDS,applyMysticEssence,randomHandSpellRule,handlesRandomHandSpell,
 installRandomHandSpellProducers,installLastTavernSpellDeathrattle,installMultiDiscoverBoundary};
