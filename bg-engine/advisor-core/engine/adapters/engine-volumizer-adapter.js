'use strict';
// Fixed SDK expects a mechanic absent from the frozen client's six exact
// Volumizer definitions. Bind this category at the SDK predicate boundary.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),installed=new WeakMap(),handWrappers=new WeakMap(),
 SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 HASH='6672ac50916300d70dbe471f79a893ab8d0dd53fa6a6c54914f65af84aeb951f',
 prefix='<b>磁力</b>。本随从第一次被使用或<b>磁力吸附</b>时，你的扩音机在本局对战中拥有',suffix='<i>（无论它们在哪）</i>。',
 definitions=[['BG34_170t',126822,'+{1}攻击力',[null,3,null,null,null,null]],
  ['BG34_170t_G',126823,'+{1}攻击力',[null,6,null,null,null,null]],
  ['BG34_170t2',126824,'+{1}生命值',[null,3,null,null,null,null]],
  ['BG34_170t2_G',126825,'+{1}生命值',[null,6,null,null,null,null]],
  ['BG34_170t3',126826,'+{1}/+{2}',[null,1,1,null,null,null]],
  ['BG34_170t3_G',126827,'+{1}/+{2}',[null,2,2,null,null,null]]];
let transferredHandCopies=new WeakSet();
const volumizerIds = new Set(definitions.map(([id]) => id));

function applyHandQuality(entity, hero, sourceSha256) {
  const { VolumizerAttackBuff: attack, VolumizerHealthBuff: health } = hero.globalInfo ?? {};
  const known = hero.volumizerQualityKnown === true
    && [attack, health].every(value => Number.isSafeInteger(value) && value >= 0);
  const before = { attack: entity.attack, health: entity.health, maxAttack: entity.maxAttack, maxHealth: entity.maxHealth };
  if (known) {
    entity.attack += attack;
    entity.maxAttack += attack;
    entity.health += health;
    entity.maxHealth += health;
    entity.enchantments = [...(entity.enchantments ?? []), { cardId: 'BG34_170e', originEntityId: entity.entityId,
      tagScriptDataNum1: attack, tagScriptDataNum2: health, projectionOnly: true }];
  }
  Object.defineProperty(entity, 'currentVolumizerQuality', { configurable: true, value: {
    schemaVersion: 1, status: known ? 'bound' : 'unknown', sourceSha256,
    ...(known ? { attack, health, before } : {}),
    scope: 'new-hand-entity-current-global-quality; no first-use increment',
  } });
}

function applyFleshlingHandParameters(entity, hero, cards) {
  if (!['BG36_114', 'BG36_114_G'].includes(entity.cardId)) return;
  const model = require('../../brain/current-fleshling-source');
  if (!model.definitionMatches(entity.cardId,cards.getCard(entity.cardId,false))) return;
  const known = hero.handSelfCounterKnowledge?.CardsDiscardedThisGame;
  const parameters = model.creationParameters(entity.cardId,Number.isSafeInteger(known)&&known>=0
    ? hero.globalInfo?.CardsDiscardedThisGame : null);
  entity.scriptDataNum1=parameters.pair[0];
  entity.scriptDataNum2=parameters.pair[1];
  Object.defineProperty(entity,'currentFleshlingCreationParameters',{configurable:true,enumerable:true,value:parameters});
}

function applyOriginalResourceParameters(entity,cards){
 const resource=require('../../brain/resource-growth').originalSourceDefinition(entity.cardId,cards);
 if(!resource)return;
 for(let i=0;i<6;i++)entity['scriptDataNum'+(i+1)]=resource.parameters[i];
 entity.nativeBattlecryObservation={schema:resource.schema,family:resource.family,
  basis:'new-original-hand-native-parameters',sourceEntityId:entity.entityId,cardId:entity.cardId,
  parameters:resource.parameters.slice(),parameterCurrent:true,
  creation:{kind:'original-string',sourceSha256:cards.cardsSource.sha256},
  scope:'new original current resource-trigger parameters; no raw or copied reconstruction/input authority'};
}
function applyOriginalDiscardParameters(entity,cards){
 const discardSlots=require('../../brain/sdk-discard-growth').originalParameters(entity.cardId,cards);
 if(!discardSlots)return;
 for(let i=0;i<6;i++)entity['scriptDataNum'+(i+1)]=discardSlots[i];
 entity.nativeBattlecryObservation={schema:'current-discard-growth-parameters/v1',
  basis:'new-original-hand-native-parameters',sourceEntityId:entity.entityId,cardId:entity.cardId,
  parameters:discardSlots.slice(),parameterCurrent:true,creation:{kind:'original-string',sourceSha256:cards.cardsSource.sha256},
  scope:'new original current discard-growth parameters; no raw identity or input authority'};
}
function applyOwnHistorySelfHandLayer(entity,hero,gs,cards,simDir){
  const history=require('../../data/history-self-scaling'),creation=history.creationParameters(entity.cardId,cards);
  if(!creation)return;
  for(let i=0;i<6;i++)entity['scriptDataNum'+(i+1)]=creation.scriptSlots[i];
  Object.defineProperty(entity,'currentHistorySelfScalingCreationParameters',{configurable:true,enumerable:true,value:creation});
  const globalKey=history.handCounterKey(entity.cardId),knowledge=hero.handSelfCounterKnowledge||{},
   known=n=>Number.isSafeInteger(n)&&n>=0,countKnown=known(knowledge[globalKey])&&known(hero.globalInfo?.[globalKey]),
   count=countKnown?hero.globalInfo[globalKey]:null,frostling=globalKey==='FrostlingBonus',
   compositionKnown=!frostling||known(knowledge.ElementalAttackBuff)&&known(knowledge.ElementalHealthBuff)
    &&hero.globalInfo.ElementalAttackBuff===0&&hero.globalInfo.ElementalHealthBuff===0,
   applied=countKnown&&compositionKnown,before={attack:entity.attack,health:entity.maxHealth};
  if(applied){
   const mappings=require(path.join(simDir,'dist/cards/impl/_card-mappings')).cardMappings;
   mappings[entity.cardId].onSpawned(entity,{board:[entity],hero,gameState:gs,applyAttackAuras:true,applyHealthAuras:true});
  }
  Object.defineProperty(entity,'currentHistorySelfScalingLayer',{configurable:true,enumerable:true,value:{
   schema:'current-history-self-scaling-layer/v1',status:applied?'bound':'unknown',entityId:entity.entityId,
   cardId:entity.cardId,owner:hero.handSelfCounterOwner??null,globalKey,count,pair:[...creation.pair],
   attack:applied?entity.attack-before.attack:null,health:applied?entity.maxHealth-before.health:null,applied,
   creationParameters:creation,...(!applied?{reason:countKnown?'original-hand-frostling-aura-composition-unobserved':'original-hand-history-counter-unobserved'}:{}),
   scope:'new-original-hand-history-self-layer; no permanent or hand-buff event'}});
}

function applyOwnEternalKnightHandLayer(entity,hero,gs,utils){
  const layer=require('../../brain/undead-player-bonus').eternalKnightCalculate(entity.cardId,
   gs.phase==='recruit'?hero.handSelfCounterKnowledge:hero.globalInfo);
  if(!layer)return;
  const before={attack:entity.attack,health:entity.health};
  utils.addStatsToBoard(entity,[entity],hero,layer.attack,layer.health,gs,null,false);
  entity.maxAttack+=entity.attack-before.attack;entity.maxHealth+=entity.health-before.health;
  Object.defineProperty(entity,'currentEternalKnightPlayerBonus',{configurable:true,enumerable:true,writable:true,value:{...layer,
   attack:entity.attack-before.attack,health:entity.health-before.health,
   scope:gs.phase==='recruit'?'new-original-hand-eternal-knight-observed-known-player-counters'
    :'new-original-hand-eternal-knight-combat-model-player-counters'}});
}
function applyOwnUndeadHandLayer(entity,hero,gs,cards,scope,utils,Race){
  if(cards.getCard(entity.cardId,false)?.type!=='Minion'||!utils.hasCorrectTribe(entity,hero,Race.UNDEAD,gs.anomalies,cards))return;
  const undead=require('../../brain/undead-player-bonus'),proof=hero.undeadPlayerBonus,
   bonus=gs.phase==='recruit'?(undead.ready(proof)?proof.attack:null):hero.globalInfo?.UndeadAttackBonus,
   health=gs.phase==='recruit'?(undead.ready(proof)?proof.health:null):hero.globalInfo?.UndeadHealthBonus,
   known=Number.isSafeInteger(bonus)&&bonus>=0,healthKnown=undead.knownHealth({health}),
   before={attack:entity.attack,health:entity.health};
  if(known||healthKnown){utils.addStatsToBoard(entity,[entity],hero,known?bonus:0,healthKnown?health:0,gs,'UNDEAD',false);
   entity.maxAttack+=entity.attack-before.attack;entity.maxHealth+=entity.health-before.health;}
  Object.defineProperty(entity,'currentUndeadPlayerBonus',{configurable:true,enumerable:true,writable:true,value:{schemaVersion:1,status:known||healthKnown?'bound':'unknown',
   attack:known?entity.attack-before.attack:null,health:healthKnown?entity.health-before.health:null,
   scope:scope+'-existing-player-aura; no permanent or hand-buff event'}});
}

function installSeason15Hand({ simDir, version, refVersion }) {
  const utils = require(path.join(simDir, 'dist/utils.js'));
  const hand = require(path.join(simDir, 'dist/simulation/cards-in-hand.js'));
  const { Race } = require(require.resolve('@firestone-hs/reference-data', { paths: [simDir] }));
  if (handWrappers.has(hand)) return installed.get(utils);
  const generators = new WeakMap();
  let activeFrame;
  const adapt = add => {
    if (generators.has(add)) return generators.get(add);
    const addWithQuality = function(hero, _board, _requested, gameState) {
      const previous = activeFrame;
      const frame = {};
      activeFrame = frame;
      const build = utils.buildSingleBoardEntity;
      utils.buildSingleBoardEntity = function(cardId, player) {
        const entity = build.apply(this, arguments);
        if (activeFrame === frame && hero === player && typeof cardId === 'string' && !arguments[9]) {
          if (volumizerIds.has(cardId)) applyHandQuality(entity, hero, gameState.allCards.cardsSource.sha256);
          applyFleshlingHandParameters(entity,hero,gameState.allCards);
          if (cardId === 'BG36_305') {
            const ooze = require('../../brain/season15/growing-ooze');
            const fixed = require('../../data/season-card-data').seasonCardData(260747).card(cardId);
            [entity.scriptDataNum1, entity.scriptDataNum2] = ooze.creationPair(fixed, hero.handSelfCounterKnowledge?.[ooze.COUNTER]);
          }
          applyOriginalResourceParameters(entity,gameState.allCards);
          applyOriginalDiscardParameters(entity,gameState.allCards);
          applyOwnUndeadHandLayer(entity,hero,gameState,gameState.allCards,'new-original-hand-entity',utils,Race);
          applyOwnEternalKnightHandLayer(entity,hero,gameState,utils);
          if(require('../../data/history-self-scaling').painPromoters.has(cardId))
            applyOwnHistorySelfHandLayer(entity,hero,gameState,gameState.allCards,simDir);
        }
        return entity;
      };
      try {
        return add.apply(this, arguments);
      } finally {
        utils.buildSingleBoardEntity = build;
        activeFrame = previous;
      }
    };
    generators.set(add, addWithQuality);
    generators.set(addWithQuality, addWithQuality);
    return addWithQuality;
  };
  hand.addCardsInHand = adapt(require('./engine-hand-arrival-adapter').load(simDir).addCardsInHand);
  handWrappers.set(hand, adapt);
  const globalEffects = require(path.join(simDir, 'dist/mechanics/player-global-effects.js'));
  const update = globalEffects.updateVolumizerBuffs;
  globalEffects.updateVolumizerBuffs = function(hero, board, attack, health) {
    const result = update.apply(this, arguments);
    for (const entity of hero.hand ?? []) {
      if (!volumizerIds.has(entity.cardId)) continue;
      entity.attack += attack;
      entity.maxAttack += attack;
      entity.health += health;
      entity.maxHealth += health;
      const mark = entity.enchantments?.find(enchantment => enchantment.cardId === 'BG34_170e');
      if (mark?.projectionOnly === true) {
        entity.enchantments = entity.enchantments.map(enchantment => enchantment === mark
          ? { ...mark, tagScriptDataNum1: mark.tagScriptDataNum1 + attack, tagScriptDataNum2: mark.tagScriptDataNum2 + health }
          : enchantment);
      } else if (!mark) {
        entity.enchantments = [...(entity.enchantments ?? []), { cardId: 'BG34_170e', originEntityId: entity.entityId,
          tagScriptDataNum1: attack, tagScriptDataNum2: health, projectionOnly: true }];
      }
      const quality = entity.currentVolumizerQuality;
      if (quality?.status === 'bound') {
        Object.defineProperty(entity, 'currentVolumizerQuality', { configurable: true,
          value: { ...quality, attack: quality.attack + attack, health: quality.health + health } });
      }
    }
    return result;
  };
  const result = Object.freeze({ id: 'season-15-volumizer-hand-quality/v1', installed: true, engine: version, reference: refVersion,
    scope: 'hand arrival current quality, unique original bodies, copies keep totals and loaded quality markers' });
  installed.set(utils, result);
  return result;
}

function withTransferredHandCopies(requested,run){
 const previous=transferredHandCopies;
 transferredHandCopies=new WeakSet(requested.filter(c=>c&&typeof c==='object'));
 try{return run();}finally{transferredHandCopies=previous;}
}
function install({simDir,version,refVersion}){
 if(version==='2.1.5'&&refVersion==='3.0.223')return installSeason15Hand({simDir,version,refVersion});
 const metadata={id:'frozen-volumizer-category/v1',engine:version,reference:refVersion,sourceSha256:SOURCE,hookSha256:HASH};
 if(version!=='1.1.773'||refVersion!=='3.0.218')return {...metadata,installed:false,reason:'different-engine-version'};
 const file=path.join(simDir,'dist/utils.js');
 if(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==HASH)return {...metadata,installed:false,reason:'different-engine-hook'};
 const utils=require(file);if(installed.has(utils))return installed.get(utils);
 const original=utils.isVolumizer,cache=new WeakMap();
 const selected=cards=>cards?.cardsSource?.immutable===true&&cards.cardsSource.sha256===SOURCE&&!!cards.cardCatalogIdentity;
 function boundIds(cards){
  if(!cache.has(cards)){
   const bound=definitions.every(([id,dbf,body,slots])=>{const c=cards.getCard(id,false);
    return c?.id===id&&c.dbfId===dbf&&c.type==='Minion'&&c.set==='Battlegrounds'&&c.text===prefix+body+suffix
     &&c.techLevel===2&&c.mechanics?.includes('MAGNETIC')&&c.races?.includes('MECH')
     &&slots.every((n,i)=>(c.scriptNums?.[i]??null)===n);});
   if(!bound)throw Error('current-volumizer-definitions-unbound');cache.set(cards,new Set(definitions.map(d=>d[0])));
  }
  return cache.get(cards);
 }
 utils.isVolumizer=function(cardId,hero,anomalies,cards){
  return selected(cards)?boundIds(cards).has(cardId)||original.apply(this,arguments):original.apply(this,arguments);
 };
 const magnetize=require(path.join(simDir,'dist/simulation/magnetize.js')),countMagnetizations=magnetize.getMagnetizations;
 magnetize.getMagnetizations=function(entity,gs){
  return selected(gs?.allCards)?entity.enchantments.filter(e=>
   require('../../brain/magnetic-effects').magneticDefinition(gs.allCards.getCard(e.cardId,false))).length
   :countMagnetizations.apply(this,arguments);
 };
 const handFile=path.join(simDir,'dist/simulation/cards-in-hand.js'),
  handHash='9293d5d342ea84761c9f83b7ed99d65f101de20161eda6a25daa48b08c02c168';
 if(crypto.createHash('sha256').update(fs.readFileSync(handFile)).digest('hex')!==handHash)
  throw Error('current-volumizer-hand-hook-unbound');
 const hand=require(handFile),wrapped=new WeakMap(),{Race}=require(require.resolve('@firestone-hs/reference-data',{paths:[simDir]}));let activeHandFrame=null;
 function applyOriginalHandHealthCondition(entity,hero,gs,cards){
  if(!['BG36_372','BG36_372_G'].includes(entity.cardId)||typeof gs.recruitHandAcquisition==='function')return;
  const observed=hero.handAcquisitionHealthContext,
   ctx={playerId:observed?.playerId??null,gameId:observed?.gameId??null,rawHealth:observed?.rawHealth??null,board:[],hand:[]},
   result=require('../../brain/life-payment').applyNativeHandAcquisition(entity,entity.cardId,ctx,id=>cards.getCard(id,false),ctx.rawHealth);
  if(result.status==='observation-boundary')
   throw Error('unknown-current-combat-input:new-original-vanguard-raw-health-unobserved:'+entity.entityId);
 }
 const adapt=add=>{
 if(wrapped.has(add))return wrapped.get(add);
 const generator=function(hero,board,requested,gs){
  if(!selected(gs?.allCards)||!requested.some(c=>typeof c==='string'||transferredHandCopies.has(c)))return add.apply(this,arguments);
  // The SDK applies this aura when spawning or magnetizing, but its hand
  // creation path skips it. Apply only to newly built string requests before
  // arrival callbacks. Only explicitly transferred copies have already had
  // their source auras removed; other object copies retain their own layers.
  const ids=new Set(),build=utils.buildSingleBoardEntity,list=hero.hand,frame=Symbol('new-original-hand'),previousFrame=activeHandFrame,
   descriptor=Object.getOwnPropertyDescriptor(list,'push'),push=list.push;
  activeHandFrame=frame;
  utils.buildSingleBoardEntity=function(cid,owner,row,cards){
   const entity=build.apply(this,arguments);
   const original=typeof cid==='string'&&!arguments[9],transferred=transferredHandCopies.has(arguments[9]);
   if(activeHandFrame===frame&&owner===hero&&cards===gs.allCards&&(original||transferred)){
    if(original&&boundIds(cards).has(cid))ids.add(entity.entityId);
    // Original hand bodies share the native everywhere-Undead baseline.
    // Apply before acquisition/arrival callbacks, without hand-buff events.
    // Recruit's sanitized global zero is not an observed player aura.
    applyOwnUndeadHandLayer(entity,hero,gs,cards,transferred?'transferred-hand-copy':'new-original-hand-entity',utils,Race);
    if(original){
     const knownActualCounters=Object.fromEntries(['FriendlyMinionsDeadLastCombat','MrrgltonsPlayedThisGame','TavernSpellsCastThisGame','TavernSpellsCastThisTurn'].map(key=>{
      const known=hero.handSelfCounterKnowledge?.[key],actual=hero.globalInfo?.[key];
      return [key,Number.isSafeInteger(known)&&known>=0&&Number.isSafeInteger(actual)&&actual>=0?actual:null];
     })),tribal=require('../../brain/tribal-battlecry'),scriptSlots=tribal.originalHandScriptSlots(entity.cardId,cards,knownActualCounters);
     if(scriptSlots)for(let i=0;i<6;i++)entity['scriptDataNum'+(i+1)]=scriptSlots[i];
     if(tribal.mrrgltonIds.has(entity.cardId))entity.nativeBattlecryObservation={schema:'current-mrrglton-parameters/v1',
      sourceEntityId:entity.entityId,cardId:entity.cardId,familyPlay:null,
      parameterCurrent:knownActualCounters.MrrgltonsPlayedThisGame!==null,
      basis:'new-original-hand-native-parameters',creation:{kind:'original-string',sourceSha256:SOURCE,
       counterKey:'MrrgltonsPlayedThisGame',count:knownActualCounters.MrrgltonsPlayedThisGame},
      scope:'new original current parameters only; own physical-play history increment unobserved'};
     if(tribal.castTargetRules[entity.cardId])entity.nativeBattlecryObservation={schema:'current-cast-target-parameters/v1',
      sourceEntityId:entity.entityId,cardId:entity.cardId,parameters:scriptSlots.slice(),
      parameterCurrent:knownActualCounters.TavernSpellsCastThisTurn!==null,
      basis:'new-original-hand-native-parameters',creation:{kind:'original-string',sourceSha256:SOURCE,
       counterKey:'TavernSpellsCastThisTurn',count:knownActualCounters.TavernSpellsCastThisTurn},
      scope:'new original current-turn Tavern-cast target parameters; no whole-game or raw reconstruction/input authority'};
     if(tribal.keywordNativeIds.has(entity.cardId)){
      const keywords=tribal.bonusKeywordRoster(board,{sdk:true,requireKnown:true,clientBuild:cards.getCard(entity.cardId,false)?.clientBuild});
      if(keywords){
       const pair=tribal.originalKeywordPair(entity.cardId,cards,keywords);
       entity.scriptDataNum1=pair[0];entity.scriptDataNum2=pair[1];
       entity.nativeBattlecryObservation={schema:'current-battlecry-keywords/v1',sourceEntityId:entity.entityId,
        cardId:entity.cardId,keywords,basis:'new-original-hand-native-parameters',
        creation:{kind:'original-string',sourceSha256:SOURCE},scope:'new original current keyword-derived parameters'};
      }
     }
     applyOriginalDiscardParameters(entity,cards);
     const tavernCast=require('../../brain/tavern-cast-parameters'),
      tavernCastSlots=tavernCast.originalParameters(entity.cardId,cards,knownActualCounters.TavernSpellsCastThisGame);
     if(tavernCastSlots){
      const historyRequired=tavernCast.originalHistoryRequired(entity.cardId);
      for(let i=0;i<6;i++)entity['scriptDataNum'+(i+1)]=tavernCastSlots[i];
      entity.nativeBattlecryObservation={schema:'current-tavern-cast-parameters/v1',
       basis:'new-original-hand-native-parameters',sourceEntityId:entity.entityId,cardId:entity.cardId,
       parameters:tavernCastSlots.slice(),parameterCurrent:!historyRequired||knownActualCounters.TavernSpellsCastThisGame!==null,
       creation:{kind:'original-string',sourceSha256:SOURCE,...(historyRequired?{counterKey:'TavernSpellsCastThisGame',
        count:knownActualCounters.TavernSpellsCastThisGame}:{})},
       scope:'new original current Tavern-cast parameters; no raw or copied reconstruction/input authority'};
     }
     const combatGrowthSlots=require('../../brain/combat-growth').originalParameters(entity.cardId,cards);
     if(combatGrowthSlots){
      for(let i=0;i<6;i++)entity['scriptDataNum'+(i+1)]=combatGrowthSlots[i];
      entity.nativeBattlecryObservation={schema:'current-combat-growth-parameters/v1',
       basis:'new-original-hand-native-parameters',sourceEntityId:entity.entityId,cardId:entity.cardId,
       parameters:combatGrowthSlots.slice(),parameterCurrent:true,
       creation:{kind:'original-string',sourceSha256:SOURCE},
       scope:'new original current combat-growth parameters; later Elemental-play increments require observation'};
     }
     const refreshSlots=require('../../brain/random-refresh-shop').originalMinionParameters(entity.cardId,cards);
     if(refreshSlots)for(let i=0;i<6;i++)entity['scriptDataNum'+(i+1)]=refreshSlots[i];
     applyOriginalResourceParameters(entity,cards);
     applyOwnEternalKnightHandLayer(entity,hero,gs,utils);
     applyOwnHistorySelfHandLayer(entity,hero,gs,cards,simDir);
     applyOriginalHandHealthCondition(entity,hero,gs,cards);
     applyFleshlingHandParameters(entity,hero,cards);
    }
   }
   return entity;
  };
  Object.defineProperty(list,'push',{configurable:true,value:function(...entities){
   for(const e of entities)if(activeHandFrame===frame&&ids.delete(e.entityId))applyHandQuality(e,hero,SOURCE);
   return push.apply(this,entities);
  }});
  try{return add.apply(this,arguments);}finally{
   utils.buildSingleBoardEntity=build;activeHandFrame=previousFrame;if(descriptor)Object.defineProperty(list,'push',descriptor);else delete list.push;
  }
 };
 wrapped.set(add,generator);return generator;
 };
 hand.addCardsInHand=adapt(require('./engine-hand-arrival-adapter').load(simDir).addCardsInHand);handWrappers.set(hand,adapt);
 const result=Object.freeze({...metadata,installed:true,ids:definitions.map(d=>d[0]),
  handHookSha256:handHash,scope:'selected fixed SDK predicate and newly generated hand quality; exact six frozen definitions, canonical cards unchanged, object copies preserve stats; first-use/server receipt separate'});
 installed.set(utils,result);return result;
}
function adaptHandGenerator(hand,add){
 const adapt=handWrappers.get(hand);if(!adapt)throw Error('current-volumizer-hand-adapter-unavailable');
 return adapt(add);
}
function bindPools(data,cards,engine){
 if(cards?.cardsSource?.immutable!==true||cards.cardsSource.sha256!==SOURCE||!cards.cardCatalogIdentity)return {status:'not-applicable'};
 if(engine?.version!=='1.1.773'||engine.refVersion!=='3.0.218'||!engine.adapters?.some(a=>a.id==='frozen-volumizer-category/v1'&&a.installed))
  throw Error('current-magnetic-pool-engine-unbound');
 // Reference enum849 reverses to MODULAR while client mechanics say MAGNETIC.
 // Preserve the selected SDK's already-filtered lobby/anomaly/form pool.
 const magnetic=data.pool.filter(c=>c.type==='Minion'&&c.set==='Battlegrounds'&&c.mechanics?.some(m=>m==='MAGNETIC'||m==='MODULAR')),
  before=(data.magneticMinions||[]).map(c=>c.id);
 data.magneticMinions=magnetic;data.scrapScraperSpawns=magnetic.map(c=>c.id);
 return data.currentMagneticPoolBinding={status:'bound',before,ids:magnetic.map(c=>c.id),sourceSha256:SOURCE,
  scope:'selected SDK existing pool subset; MAGNETIC/MODULAR enum alias; Volumizer predicate remains exact frozen definitions'};
}
module.exports={install,bindPools,adaptHandGenerator,withTransferredHandCopies};
