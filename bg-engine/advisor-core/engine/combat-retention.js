'use strict';
// Observe the selected SDK's actual death/awakening/stat calls. This never
// writes permanent stats, creates a recruit entity or grants input authority.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const timepieceRule=require('../data/combat-timepiece').combatTimepiece;
const combatHistory=require('./season15-combat-history');
const SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299';
const hooks={
 'simulation/simulator.js':'2d4159f9f8a7425c161bb0f45de9699b83977569123ecacacc4f21701a5c51dd',
 'simulation/deity.js':'ed7031ef072b8b112248fafd895f0ad897e81a6c421e7b255f8842c88c911082',
 'cards/impl/minion/cthun.js':'5d32ee4403f40156fced4683dad3be702f923b34ee0706df346c5b29f4b2e819',
 'simulation/stats.js':'e93dc63e825bc4b74db7f5c750727d543b5ce31b11c4c10216745c9259903995',
 'simulation/deathrattle-effects.js':'e53cde7026dad58f08d4eb58b883ec7b7eb0ba6be3aff817af52defb164090c3',
 'cards/impl/hero-power/all-will-burn.js':'1393cad0ff354ec47290f0561e4eb57ba7bde4ffa2e10a2a3e484680174f9005',
 'cards/impl/trinket/sky-golem-portrait.js':'1e7b174ee6f78ca792e8d81718f6cf1c0ab8be769d6156e507172e2aa951acb6',
 'cards/impl/trinket/sky-golem-portrait-enchantment.js':'9fe56fbdb72c696e037d99367ce0026f1813b1f8ce0248f757114a457161b873',
};
const season15Hooks = {
 'simulation/simulator.js':'f9bb1f0ee249902ec8c9b9f1c092721fb83eed6846d18aed869906dac02de08a',
 'simulation/deity.js':'6340f1c39dbd15dbbbad5bf740f3ea1a223cf6bb50d51d5d9d87b945a861bae0',
 'cards/impl/minion/cthun.js':'17e4eac5d4048e8ccd2514f9f62db69421d40c203a2945bc5aeeb47d22171081',
 'simulation/stats.js':'e32a4901074bec889163cdd2f89bdaae7f6024f97d50f13d5912e64c20d87a03',
 'simulation/deathrattle-effects.js':'8a6857eff689a2f2d194e4aa84819be0b6b75541c53f25d64065486bab801673',
 'cards/impl/hero-power/all-will-burn.js':hooks['cards/impl/hero-power/all-will-burn.js'],
 'cards/impl/trinket/sky-golem-portrait.js':'773a081210723b132d7e424de1f606138f3adb814f7bba7d0fdd25f0459d90d6',
 'cards/impl/trinket/sky-golem-portrait-enchantment.js':'722b142068d7ddd8d7ce0651b06c46647bf1d7bff07ebb90498b1294233293dd',
};
const tarecgosaIds=['BG21_015','BG21_015_G'];
const keywordUpdates=[
 ['divine-shield','updateDivineShield','divineShield','DIVINE_SHIELD',true],
 ['taunt','updateTaunt','taunt','TAUNT'],
 ['reborn','updateReborn','reborn','REBORN'],
 ['venomous','updateVenomous','venomous','VENOMOUS'],
 ['windfury','updateWindfury','windfury','WINDFURY'],
];
const active=e=>e?.silenced===false&&e.dormant===false&&e.health>0&&!e.definitelyDead;
const snap=e=>({entityId:e.entityId,cardId:e.cardId,attack:e.attack,health:e.health});
const retainerIds=['BG29_813','BG29_813_G','BG21_015','BG21_015_G','BG34_Giant_314','BG34_Giant_314_G'];
const COMBAT_BLESSING='BG36_MidGameEffect_000t50e';
const SACRIFICE_ATTACHMENTS=new Set(['BG36_MidGameEffect_000te2','BG36_MidGameEffect_000t2e2']);
const SANCTUMS=new Set(['BG32_MagicItem_862','BG32_MagicItem_862t']);
const EUDORAS=new Set(['BG33_828','BG33_828_G']);
const VINEWEAVERS=new Set(['BG33_883','BG33_883_G']);
const ROARING_RALLIERS=new Set(['BG29_816','BG29_816_G']);
const LEVIATHAN=new Set(['BG35_602','BG35_602_G']);
const LAST_STANDING=new Set(['BG34_320','BG34_320_G']);
const permanentAuraSources=rows=>new Map(rows.flatMap(([mechanism,...ids])=>ids.map(id=>[id,mechanism])));
const PERMANENT_TRIBE_AURAS=[
 {tribe:'UNDEAD',helper:'increaseUndeadAttackBonus',attackKey:'UndeadAttackBonus',sources:permanentAuraSources([
  ['timewarped-deathswarmer-undead-aura','BG34_Giant_081','BG34_Giant_081_G'],
  ['timewarped-caretaker-excess-skeleton-aura','BG34_Giant_618','BG34_Giant_618_G'],
  ['crypt-crawler-mission-undead-aura','BG37_042','BG37_042_G'],
  ['shackled-shade-deathrattle-undead-aura','BG37_876','BG37_876_G'],
 ])},
 {tribe:'BEAST',helper:'increaseGoldrinnBuff',attackKey:'GoldrinnBuffAtk',healthKey:'GoldrinnBuffHealth',sources:permanentAuraSources([
  ['goldrinn-deathrattle-beast-aura','BGS_018','TB_BaconUps_085'],
  ['timewarped-goldrinn-blessing-beast-aura','BG34_Giant_362','BG34_Giant_362_G'],
  ['cage-gnawer-blessing-beast-aura','BG37_Giant_303','BG37_Giant_303_G'],
 ])},
];
const CHIMERAS=new Set(['BG34_Giant_679','BG34_Giant_679_G']);
const TIMEWARP_RETAINED_STATS=[
 {cardId:'BG34_Giant_027',file:'timewarped-arm',exportName:'TimewarpedArm',method:'onAttacked',
  hero:input=>input.defendingHero,target:(_source,input)=>input.defendingEntity,mechanism:'timewarped-arm-defender'},
 {cardId:'BG34_Giant_581',file:'timewarped-hyena',exportName:'TimewarpedHyena',method:'onAfterDeath',
  hero:input=>input.hero,target:source=>source,mechanism:'timewarped-hyena-friendly-beast-death'},
 {cardId:'BG34_Giant_202',file:'timewarped-saurolisk',exportName:'TimewarpedSaurolisk',method:'onDeathrattleTriggered',
  hero:input=>input.boardWithDeadEntityHero,target:source=>source,mechanism:'timewarped-saurolisk-deathrattle-growth'},
 {cardId:'BG34_Giant_609',file:'timewarped-ghoul-acabra',exportName:'TimewarpedGhoulAcabra',method:'onDeathrattleTriggered',
  hero:input=>input.boardWithDeadEntityHero,mechanism:'timewarped-ghoul-acabra-deathrattle-growth'},
 {cardId:'BG37_Giant_894',file:'timewarped-phalanx',exportName:'TimewarpedPhalanx',method:'deathrattleEffect',
  hero:input=>input.boardWithDeadEntityHero,mechanism:'timewarped-phalanx-deathrattle-growth'},
];
const SUMMON_GROWTH=new Map([
 ['BG30_124',['thundering-abomination','ThunderingAbomination',['onOtherSpawned','onSpawnFail']]],
 ['BG30_129',['catacomb-crasher','CatacombCrasher',['onSpawnFail']]],
]);
const hasCombatBlessing=e=>e.enchantments?.some(m=>m.cardId===COMBAT_BLESSING);
function statProviders(target,board,dragon){
 const found=[];
 if(tarecgosaIds.includes(target.cardId)&&active(target))found.push(snap(target));
 for(const mark of target.enchantments||[])if(mark.cardId===COMBAT_BLESSING)
  found.push({entityId:mark.entityId,cardId:mark.cardId});
 if(dragon){
  const at=board.indexOf(target);
  for(const e of [board[at-1],board[at+1]])if(['BG29_813','BG29_813_G'].includes(e?.cardId)&&active(e))found.push(snap(e));
  for(const e of board)if(['BG34_Giant_314','BG34_Giant_314_G'].includes(e.cardId)&&active(e))found.push(snap(e));
 }
 return found;
}
function retainedStatMultiplier(providers){
 if(!providers.length)return 0;
 // Match the fixed SDK: adjacent golden Poets share one doubling, global
 // golden Poets each contribute two, and the self/blessing double competes.
 const ids=providers.map(e=>e.cardId),
  poets=(ids.includes('BG29_813_G')?2:0)+ids.filter(id=>id==='BG34_Giant_314_G').length*2,
  self=ids.includes('BG21_015_G')||ids.includes(COMBAT_BLESSING)?2:1;
 return Math.max(poets,self);
}
const HISTORY_SCOPE='selected-combat-original-recipients-and-attached-history',integer=n=>Number.isSafeInteger(n)&&n>=0;
function createObserver({simDir,version,refVersion,Race,effectiveTribes}){
 const season=version==='2.1.5'&&refVersion==='3.0.223';
 if((!season&&(version!=='1.1.773'||refVersion!=='3.0.218'))||!effectiveTribes.bound)return null;
 for(const[file,hash]of Object.entries(season?season15Hooks:hooks))if(crypto.createHash('sha256').update(fs.readFileSync(path.join(simDir,'dist',file))).digest('hex')!==hash)return null;
 const sdk=file=>require(path.join(simDir,'dist',file)),Simulator=sdk('simulation/simulator.js').Simulator,
  deity=sdk('simulation/deity.js'),cthun=sdk('cards/impl/minion/cthun.js').CThun,stats=sdk('simulation/stats.js'),
  sky=sdk('cards/impl/trinket/sky-golem-portrait-enchantment.js').SkyGolemPortraitEnchantment,
  deathrattle=sdk('simulation/deathrattle-effects.js'),burn=sdk('cards/impl/hero-power/all-will-burn.js').AllWillBurn,
  eudora=sdk('cards/impl/minion/ship-master-eudora.js').ShipMasterEudora,
  vineweaver=sdk('cards/impl/minion/razorfen-vineweaver.js').RazorfenVineweaver,
  gems=sdk('simulation/blood-gems.js'),
  sacrifices=[sdk('cards/impl/enchantments/offensive-sacrifice.js').OffensiveSacrifice,
   sdk('cards/impl/enchantments/defensive-sacrifice.js').DefensiveSacrifice];
 function run(input,cards,operation){
  if(cards.cardsSource?.immutable!==true||(season?cards.cardCatalogIdentity?.rulesetId!=='hsdata-260747-37.2.2':cards.cardsSource.sha256!==SOURCE))return operation();
  const hasRetainer=input.playerBoard.board.some(e=>retainerIds.includes(e.cardId)||hasCombatBlessing(e)),
   awakening=input.playerBoard.secrets?.some(e=>e.cardId==='BG_OldGod'&&e.scriptDataNum6===130610)&&hasRetainer,
   timepiece=hasRetainer&&input.playerBoard.player.trinkets?.some(e=>e.cardId===timepieceRule.ID)
    &&timepieceRule.definition(cards.getCard(timepieceRule.ID,false)),
   permanent=input.playerBoard.player.trinkets?.some(e=>e.cardId==='BG35_MagicItem_740'),
   ritualDagger=input.playerBoard.player.questRewards?.includes('BG24_Reward_113'),
   sacrificeRetention=hasRetainer&&input.playerBoard.board.some(e=>e.enchantments?.some(m=>SACRIFICE_ATTACHMENTS.has(m.cardId))),
   killPower=input.playerBoard.player.heroPowers?.some(e=>e.cardId==='BG20_HERO_100p'),
   burnPower=[input.playerBoard.player,input.opponentBoard.player].some(side=>side.heroPowers?.some(e=>e.cardId==='TB_BaconShop_HP_061')),
   eudoraSource=input.playerBoard.board.some(e=>EUDORAS.has(e.cardId)),
   vineweaverSource=input.playerBoard.board.some(e=>VINEWEAVERS.has(e.cardId)),
   rallierRetention=season&&hasRetainer&&input.playerBoard.board.some(e=>ROARING_RALLIERS.has(e.cardId)),
   keywordTargets=season&&new Map(input.playerBoard.board.filter(e=>tarecgosaIds.includes(e.cardId)&&active(e))
    .map(e=>[e.entityId,e])),
   leviathanSource=season&&input.playerBoard.board.some(e=>LEVIATHAN.has(e.cardId)),
   lastStandingSource=season&&input.playerBoard.board.some(e=>LAST_STANDING.has(e.cardId)),
   permanentAuraRules=season?PERMANENT_TRIBE_AURAS.filter(rule=>input.playerBoard.board.some(e=>rule.sources.has(e.cardId))):[],
   chimera=season&&input.playerBoard.board.some(e=>CHIMERAS.has(e.cardId)),
   timewarpStatRules=season?TIMEWARP_RETAINED_STATS.filter(({cardId})=>
    input.playerBoard.board.some(e=>e.cardId===cardId||e.cardId===cardId+'_G')):[],
   summonGrowth=season&&new Set(input.playerBoard.board.map(e=>e.cardId?.replace(/_G$/,'')).filter(id=>SUMMON_GROWTH.has(id))),
   sanctums=new Set((input.playerBoard.player.trinkets||[]).filter(e=>SANCTUMS.has(e.cardId)).map(e=>e.entityId)),
   scars=input.playerBoard.player.currentCombatBattleScars,
   originalScars=scars?structuredClone(scars):null;
  const historyGrowth=season?combatHistory.bind(input.playerBoard.board,input.playerBoard.player.handSelfCounterKnowledge,cards):[];
  if(!awakening&&!timepiece&&!permanent&&!ritualDagger&&!sacrificeRetention&&!killPower&&!burnPower&&!eudoraSource&&!vineweaverSource&&!rallierRetention&&!keywordTargets?.size&&!leviathanSource&&!lastStandingSource&&!permanentAuraRules.length&&!chimera&&!timewarpStatRules.length&&!summonGrowth?.size&&!sanctums.size&&!scars&&!historyGrowth.length)return operation();
  const original=new Map(input.playerBoard.board.map(e=>[e.entityId,{cardId:e.cardId,attack:e.attack,health:e.maxHealth??e.health}])),
   frames=new WeakMap(),samples=[],restore=[];let firstBattle=null;
  const wrap=(owner,key,make)=>{const old=owner[key];owner[key]=make(old);restore.push(()=>{owner[key]=old;});};
  function providers(target,board,hero,gs){
   const tribes=effectiveTribes.read(target,hero,gs.anomalies,cards);
   return statProviders(target,board,tribes.includes(Race.DRAGON)||tribes.includes(Race.ALL));
  }
  try{
   wrap(Simulator.prototype,'simulateSingleBattle',old=>function(player,opponent){
    const gs=this.gameState,frame={hero:player.player,deaths:[],awakenings:[],permanentTriggers:[],gains:[],allocation:null,permanent:null,heroKill:null,heroBurn:null,
     sanctumTargetUnpriced:false};
    // Keep the original object even after death. A reborn copy cannot replace its counters.
    const providers=leviathanSource||lastStandingSource?player.board.flatMap(unit=>{
     const slots=LEVIATHAN.has(unit.cardId)?[2]:LAST_STANDING.has(unit.cardId)?[1,2]:[];
     return active(unit)?slots.map(slot=>({unit,slot,before:unit['scriptDataNum'+slot]})):[];
    }):[];
    if(keywordTargets?.size){
     frame.keywordOriginals=new Set(player.board.filter(e=>keywordTargets.get(e.entityId)?.cardId===e.cardId));
     frame.keywordRecipients=new Map();
    }
    if(chimera||timewarpStatRules.length)frame.originalUnits=new Set(player.board);
    if(permanentAuraRules.length){
     const originalTribes=player.board.map(target=>({target,tribes:effectiveTribes.read(target,frame.hero,gs.anomalies,cards)}));
     frame.auraOriginals=new Map(permanentAuraRules.map(({tribe})=>[tribe,
      originalTribes.filter(row=>row.tribes?.some(race=>race===Race[tribe]||race===Race.ALL)).map(row=>snap(row.target))]));
    }
    frames.set(gs,frame);
    const previous=gs.recordRitualDagger;
    if(ritualDagger)gs.recordRitualDagger=(hero,target,reward,attack,health)=>{
     if(hero!==frame.hero||original.get(target.entityId)?.cardId!==target.cardId)return;
     frame.gains.push({entityId:target.entityId,cardId:target.cardId,sourceEntityId:reward.entityId,
      sourceCardId:reward.cardId,attack,health,providers:[{entityId:reward.entityId,cardId:reward.cardId,intrinsicPermanent:true}],
      mechanism:'ritual-dagger-permanent-death',certainty:'conditional-sdk-combat',actualGainConfirmed:false});
    };
    let result;
    try{result=old.apply(this,arguments);}
    finally{if(ritualDagger)gs.recordRitualDagger=previous;}
    const hp=frame.hero.hpLeft,
     nextRecruitPossible=Number.isFinite(hp)&&hp>0&&(result.result!=='lost'||result.damageDealt<hp),recipients=new Map(),unpriced=new Set();
    if(frame.sanctumTargetUnpriced)unpriced.add('unholy-sanctum-sdk-dead-rightmost-client-outcome-unobserved');
    if(originalScars){
     const history=frame.hero.currentCombatBattleScars;
     for(const reason of [...(originalScars.unknown||[]),...(history?.unknown||[])])unpriced.add(reason);
     if(!history||!integer(history.globalBefore)||!integer(history.globalAfter)||!integer(history.delta)
      ||history.globalBefore!==originalScars.globalBefore||history.globalAfter-history.globalBefore!==history.delta)
      unpriced.add('combat-battle-scars-global-dispatch-unobserved');
     else for(const binding of originalScars.sources){
      const actual=history.sources.find(s=>s.carrierEntityId===binding.carrierEntityId&&s.carrierCardId===binding.carrierCardId
       &&s.enchantmentEntityId===binding.enchantmentEntityId&&s.enchantmentCardId===binding.enchantmentCardId
       &&s.multiplier===binding.multiplier),initial=original.get(binding.carrierEntityId);
      if(!actual||initial?.cardId!==binding.carrierCardId||binding.counterBefore!==history.globalBefore){
       unpriced.add('combat-battle-scars-original-attachment-unbound');continue;
      }
      // The original recruit host returns even after dying in combat. Its
      // attached history follows the player's global, not combat stat buffs.
      const amount=binding.multiplier*history.delta;
      if(amount>0)frame.gains.push({entityId:binding.carrierEntityId,cardId:binding.carrierCardId,
       sourceEntityId:binding.enchantmentEntityId,sourceCardId:binding.enchantmentCardId,attack:amount,health:amount,
       providers:[{entityId:binding.enchantmentEntityId,cardId:binding.enchantmentCardId,conditionalLifetime:'while-attached'}],
       mechanism:'battle-scars-global-history',certainty:'conditional-sdk-combat',actualGainConfirmed:false});
     }
     frame.battleScars=structuredClone(history??null);
    }
    if(historyGrowth.length){
     const history=combatHistory.observe(historyGrowth,frame.hero.globalInfo);
     for(const reason of history.unpriced)unpriced.add(reason);
     for(const row of history.gains)frame.gains.push({...row,
      providers:row.providers ?? [{entityId:row.entityId,cardId:row.cardId,intrinsicPermanent:true}],
      mechanism:row.mechanism ?? 'original-minion-global-history',certainty:'conditional-sdk-combat',actualGainConfirmed:false});
    }
    for(const gain of frame.gains){const previous=recipients.get(gain.entityId)||{entityId:gain.entityId,cardId:gain.cardId,attack:0,health:0};
     previous.attack+=gain.attack;previous.health+=gain.health;recipients.set(gain.entityId,previous);}
    const keywordRecipients=frame.keywordRecipients&&[...frame.keywordRecipients.values()].map(row=>({
     ...row,keywords:[...row.keywords],
    }));
    const retainedSlots=nextRecruitPossible?providers.flatMap(({unit,slot,before})=>{
     const after=unit['scriptDataNum'+slot];
     return integer(before)&&integer(after)&&after>before&&original.get(unit.entityId)?.cardId===unit.cardId
      ?[{entityId:unit.entityId,cardId:unit.cardId,slot,before,after}]:[];
    }):[];
    samples.push({nextRecruitPossible,...(retainedSlots.length?{retainedSlots}:{}),recipients:[...recipients.values()],...(originalScars||unpriced.size?{unpriced:[...unpriced]}:{}),
     ...(keywordRecipients?.length?{keywordRecipients}:{}),...(originalScars?{battleScars:frame.battleScars}:{})});
    firstBattle??={deaths:frame.deaths,awakenings:frame.awakenings,permanentTriggers:frame.permanentTriggers,gains:frame.gains,
     ...(keywordRecipients?.length?{keywordRecipients}:{}),
     ...(originalScars?{battleScars:frame.battleScars}:{})};frames.delete(this.gameState);return result;
   });
   if(keywordTargets?.size){
    for(const [module,method,field,keyword,shieldOrder] of keywordUpdates)
     wrap(sdk('keywords/'+module+'.js'),method,old=>function(target,a,b,c,d,gs){
      const [granted,board,hero]=shieldOrder?[d,a,b]:[a,b,c];
      const frame=frames.get(gs),original=keywordTargets.get(target.entityId);
      if(frame?.hero!==hero||!frame.keywordOriginals.has(target)||!board.includes(target)||!active(target)
       ||target.cardId!==original.cardId||granted!==true||target[field]!==false
       ||original[field]!==false||original.bonusKeywordKnowledge?.[field]===false)return old.apply(this,arguments);
      const previous=frame.keywordGrant;
      frame.keywordGrant={target,field,keyword};
      try{return old.apply(this,arguments);}finally{frame.keywordGrant=previous;}
     });
    wrap(sdk('simulation/bonus-keyword.js'),'notifyBonusKeywordGained',old=>function(target,board,hero,other,gs){
     const frame=frames.get(gs),grant=frame?.keywordGrant;
     if(frame?.hero===hero&&grant?.target===target&&target[grant.field]===true){
      const row=frame.keywordRecipients.get(target.entityId)||{entityId:target.entityId,cardId:target.cardId,keywords:new Set()};
      row.keywords.add(grant.keyword);frame.keywordRecipients.set(target.entityId,row);
     }
     return old.apply(this,arguments);
    });
   }
   wrap(deity,'onFriendlyAberrationDied',old=>function(dead,index,board,hero,otherBoard,otherHero,gs){
    const frame=frames.get(gs),secret=deity.getDeitySecret(hero),remainingBefore=secret?.scriptDataNum1,
     result=old.apply(this,arguments);
    if(frame?.hero===hero&&remainingBefore!==secret?.scriptDataNum1)frame.deaths.push({entityId:dead.entityId,cardId:dead.cardId,
     remainingBefore,remainingAfter:secret?.scriptDataNum1,spawns:result.map(snap)});
    return result;
   });
   wrap(cthun,'afterAwaken',old=>function(source,context){
    const frame=frames.get(context.gameState);if(frame?.hero!==context.hero)return old.apply(this,arguments);
    frame.awakenings.push({...snap(source),survivors:context.board.filter(e=>e.health>0&&!e.definitelyDead).map(snap)});
    const before=frame.allocation;frame.allocation=source.entityId;
    try{return old.apply(this,arguments);}finally{frame.allocation=before;}
   });
   wrap(sky,'deathrattleSpawnEnchantmentEffect',old=>function(enchantment,source,context){
    const frame=frames.get(context.gameState);
    if(frame?.hero!==context.boardWithDeadEntityHero||enchantment.cardId!=='BG35_MagicItem_740e2')return old.apply(this,arguments);
    frame.permanentTriggers.push({sourceEntityId:source.entityId,sourceCardId:source.cardId,
     originEntityId:enchantment.originEntityId});
    const before=frame.permanent;frame.permanent={sourceEntityId:source.entityId,originEntityId:enchantment.originEntityId};
    try{return old.apply(this,arguments);}finally{frame.permanent=before;}
   });
   if(sacrificeRetention)for(const effect of sacrifices)wrap(effect,'deathrattleSpawnEnchantmentEffect',old=>function(mark,carrier,context){
    const frame=frames.get(context.gameState);
    if(!frame||frame.hero!==context.boardWithDeadEntityHero)return old.apply(this,arguments);
    const previous=frame.sacrifice;frame.sacrifice={mark,carrierEntityId:carrier.entityId};
    try{return old.apply(this,arguments);}finally{frame.sacrifice=previous;}
   });
   // Observe the SDK's own kill callback, never infer a kill from an attack
   // animation or from board statistics. The original callback still runs.
   wrap(deathrattle,'handleWheneverMinionsKillEffect',old=>function(board,hero,otherBoard,otherHero,gs){
    const frame=frames.get(gs),powers=otherHero?.heroPowers?.filter(e=>e.cardId==='BG20_HERO_100p')||[];
    if(frame?.hero!==otherHero||!powers.length)return old.apply(this,arguments);
    const previous=frame.heroKill;frame.heroKill={powerEntityId:powers.length===1?powers[0].entityId??null:null};
    try{return old.apply(this,arguments);}finally{frame.heroKill=previous;}
   });
   // This power explicitly buffs both combat sides, including when it is
   // held by the opponent. Only our original recipients enter our asset.
   wrap(burn,'startOfCombat',old=>function(power,input){
    const frame=frames.get(input.gameState);
    if(!frame||power?.cardId!=='TB_BaconShop_HP_061'
     ||frame.hero!==input.playerEntity&&frame.hero!==input.opponentEntity)return old.apply(this,arguments);
    const previous=frame.heroBurn;frame.heroBurn={source:power,powerEntityId:power.entityId??null};
    try{return old.apply(this,arguments);}finally{frame.heroBurn=previous;}
   });
   if(eudoraSource)wrap(eudora,'deathrattleSpawn',old=>function(source,input){
    const frame=frames.get(input.gameState);
    if(frame?.hero!==input.boardWithDeadEntityHero||!EUDORAS.has(source.cardId))return old.apply(this,arguments);
    const previous=frame.eudora;frame.eudora=source;
    try{return old.apply(this,arguments);}finally{frame.eudora=previous;}
   });
   if(lastStandingSource)wrap(sdk('cards/impl/minion/the-last-one-standing.js').TheLastOneStanding,'rally',old=>function(source,input){
    const frame=frames.get(input.gameState);
    if(frame?.hero!==input.attackingHero||!active(source)||original.get(source.entityId)?.cardId!==source.cardId)
     return old.apply(this,arguments);
    const previous=frame.lastStanding,before=[source.scriptDataNum1,source.scriptDataNum2];
    frame.lastStanding=source;
    try{
     const result=old.apply(this,arguments);
     frame.permanentTriggers.push({sourceEntityId:source.entityId,sourceCardId:source.cardId,
      mechanism:'last-standing-permanent-rally',before,after:[source.scriptDataNum1,source.scriptDataNum2]});
     return result;
    }finally{frame.lastStanding=previous;}
   });
   for(const id of summonGrowth||[]){
    const [file,name,methods]=SUMMON_GROWTH.get(id),owner=sdk('cards/impl/minion/'+file+'.js')[name];
    for(const method of methods)wrap(owner,method,old=>function(source,input){
      const frame=frames.get(input.gameState);
      if(frame?.hero!==input.hero||!active(source)||original.get(source.entityId)?.cardId!==source.cardId)
       return old.apply(this,arguments);
      const previous=frame.summonGrowth;
      frame.summonGrowth={source,mechanism:method==='onSpawnFail'?'permanent-failed-summon-growth':'permanent-successful-summon-growth'};
      try{return old.apply(this,arguments);}finally{frame.summonGrowth=previous;}
    });
   }
   if(vineweaverSource){
    wrap(vineweaver,'rally',old=>function(source,input){
     const frame=frames.get(input.gameState);
     if(frame?.hero!==input.attackingHero||source!==input.attacker||!active(source)
      ||original.get(source.entityId)?.cardId!==source.cardId)return old.apply(this,arguments);
     const previous=frame.permanentGemSource;frame.permanentGemSource=source;
     try{return old.apply(this,arguments);}finally{frame.permanentGemSource=previous;}
    });
    wrap(gems,'playBloodGemsOn',old=>function(source,target,quantity,board,hero,otherBoard,otherHero,gs){
     const frame=frames.get(gs);
     if(!frame||frame.hero!==hero||frame.permanentGemSource!==source||source!==target)return old.apply(this,arguments);
     const pair=()=>{
      const gem=target.enchantments.findLast(e=>e.cardId==='BG20_GEMe');
      return [gem?.tagScriptDataNum1??0,gem?.tagScriptDataNum2??0];
     };
     const [priorAttack,priorHealth]=pair(),result=old.apply(this,arguments),[afterAttack,afterHealth]=pair(),
      attack=afterAttack-priorAttack,health=afterHealth-priorHealth;
     if(attack||health)frame.gains.push({entityId:target.entityId,cardId:target.cardId,sourceEntityId:source.entityId,
      sourceCardId:source.cardId,attack,health,providers:[{entityId:source.entityId,cardId:source.cardId,intrinsicPermanent:true}],
      mechanism:'vineweaver-permanent-blood-gems',certainty:'conditional-sdk-combat',actualGainConfirmed:false});
     return result;
    });
   }
   for(const {tribe,helper,attackKey,healthKey,sources} of permanentAuraRules){
    wrap(sdk('simulation/global-info-helpers.js'),helper,old=>function(source,board,hero,attack,healthOrState,state){
     const gs=healthKey?state:healthOrState,health=healthKey?healthOrState:0;
     const frame=frames.get(gs),mechanism=sources.get(source.cardId);
     // Some native callbacks use the same helper for a combat-only aura.
     if(frame?.hero!==hero||!mechanism||original.get(source.entityId)?.cardId!==source.cardId)
      return old.apply(this,arguments);
     const oldAttack=hero.globalInfo[attackKey]??0,oldHealth=healthKey?hero.globalInfo[healthKey]??0:0;
     const result=old.apply(this,arguments);
     // A nested callback can also grant the aura. Attribute only this invocation.
     if(hero.globalInfo[attackKey]-oldAttack<attack||healthKey&&hero.globalInfo[healthKey]-oldHealth<health)return result;
     const provider={entityId:source.entityId,cardId:source.cardId,intrinsicPermanent:true};
     frame.permanentTriggers.push({sourceEntityId:source.entityId,sourceCardId:source.cardId,
      mechanism,attack,...(healthKey?{health}:{})});
     for(const target of frame.auraOriginals.get(tribe))frame.gains.push({entityId:target.entityId,cardId:target.cardId,
      sourceEntityId:source.entityId,sourceCardId:source.cardId,attack,health,providers:[provider],
      mechanism,certainty:'conditional-sdk-combat',actualGainConfirmed:false});
     return result;
    });
   }
   if(chimera)wrap(sdk('utils.js'),'grantStatsToMinionsOfEachType',old=>function(source,board,hero,attack,health,gs){
    const frame=frames.get(gs);
    if(frame?.hero!==hero||!frame.originalUnits.has(source)||!CHIMERAS.has(source.cardId))return old.apply(this,arguments);
    const previous=frame.chimera;
    frame.chimera=source;
    frame.permanentTriggers.push({sourceEntityId:source.entityId,sourceCardId:source.cardId,
     mechanism:'timewarped-chimera-damage',attack,health});
    try{return old.apply(this,arguments);}finally{frame.chimera=previous;}
   });
   for(const rule of timewarpStatRules)wrap(sdk('cards/impl/minion/'+rule.file+'.js')[rule.exportName],rule.method,old=>function(source,input){
    const frame=frames.get(input.gameState),target=rule.target?.(source,input);
    if(!frame||frame.hero!==rule.hero(input)||!frame.originalUnits.has(source)
     ||rule.target&&!frame.originalUnits.has(target))return old.apply(this,arguments);
    const previous=frame.timewarpStat;
    frame.timewarpStat={source,target,mechanism:rule.mechanism};
    try{return old.apply(this,arguments);}finally{frame.timewarpStat=previous;}
   });
   wrap(stats,'modifyStats',old=>function(target,source,a,h,board,hero,gs,register=true,enchantment=true){
    const frame=frames.get(gs),initial=original.get(target?.entityId),intrinsic=!!frame?.permanent&&frame.permanent.sourceEntityId===source?.entityId,
     sanctum=frame&&frame.hero===hero&&SANCTUMS.has(source?.cardId)&&sanctums.has(source.entityId),
     sanctumIntrinsic=sanctum&&target.health>0&&!target.definitelyDead,
     heroIntrinsic=!!frame?.heroKill&&source===hero&&a===1&&h===0,
     burnIntrinsic=!!frame?.heroBurn&&source===frame.heroBurn.source&&a===2&&h===0,
     fromEudora=!!frame?.eudora&&source===frame.eudora&&a===8&&h===8&&target.health>0&&!target.definitelyDead,
     fromLastStanding=!!frame?.lastStanding&&source===frame.lastStanding&&target.health>0&&!target.definitelyDead,
     fromSummonGrowth=frame?.summonGrowth&&frame.summonGrowth.source===source&&target.health>0&&!target.definitelyDead?frame.summonGrowth:null,
     fromChimera=frame?.chimera===source&&frame?.originalUnits?.has(target),
     timewarpStat=frame?.timewarpStat,
     fromTimewarpStat=timewarpStat&&timewarpStat.source===source&&(timewarpStat.target?timewarpStat.target===target:frame.originalUnits.has(target)),
     fromTimepiece=timepiece&&source?.cardId===timepieceRule.ID,
     fromRallier=rallierRetention&&ROARING_RALLIERS.has(source?.cardId)&&active(source)
      &&original.get(source.entityId)?.cardId===source.cardId
      &&integer(source.scriptDataNum1)&&integer(source.scriptDataNum2)&&source.scriptDataNum1===a&&source.scriptDataNum2===h,
     sacrifice=frame?.sacrifice?.mark===source?frame?.sacrifice:null,
     record=frame?.hero===hero&&enchantment&&(intrinsic||heroIntrinsic||burnIntrinsic||fromEudora||fromLastStanding||fromSummonGrowth||fromChimera||fromTimewarpStat||sanctumIntrinsic||fromTimepiece||fromRallier||sacrifice
      ||frame.allocation===source?.entityId)&&initial?.cardId===target.cardId,
     eudoraProviders=record&&fromEudora?providers(target,board,hero,gs):null,
     eudoraPermanent=eudoraProviders&&cards.getCard(initial.cardId,false)?.premium===true,
     via=record?(intrinsic?[{entityId:frame.permanent.originEntityId,cardId:'BG35_MagicItem_740',intrinsicPermanent:true}]
      :heroIntrinsic?[{entityId:frame.heroKill.powerEntityId,cardId:'BG20_HERO_100p',intrinsicPermanent:true}]
       :burnIntrinsic?[{entityId:frame.heroBurn.powerEntityId,cardId:'TB_BaconShop_HP_061',intrinsicPermanent:true}]
       :eudoraPermanent?[{entityId:source.entityId,cardId:source.cardId,intrinsicPermanent:true},...eudoraProviders]
       :sanctumIntrinsic||fromLastStanding||fromSummonGrowth||fromChimera||fromTimewarpStat?[{entityId:source.entityId,cardId:source.cardId,intrinsicPermanent:true}]
       :eudoraProviders??providers(target,board,hero,gs)):[],
     before=record?[target.maxAttack??target.attack,target.maxHealth??target.health]:null,
     result=old.apply(this,arguments);
    if(sanctum&&!sanctumIntrinsic)frame.sanctumTargetUnpriced=true;
    if(via.length){const actualAttack=Math.max(0,(target.maxAttack??target.attack)-before[0]),actualHealth=Math.max(0,(target.maxHealth??target.health)-before[1]),
      // Other stat callbacks can fire inside modifyStats. Only the printed
      // permanent +1 is attributed to this hero power; extra multipliers and
      // callback gains remain unpriced rather than being booked twice.
      multiplier=sacrifice||fromEudora||fromRallier?retainedStatMultiplier(via):1,
      attack=heroIntrinsic?Math.min(1,actualAttack):burnIntrinsic?Math.min(2,actualAttack)
       :sacrifice||sanctumIntrinsic||fromEudora||fromLastStanding||fromSummonGrowth||fromChimera||fromTimewarpStat||fromRallier?Math.min(a*multiplier,actualAttack):actualAttack,
      health=heroIntrinsic||burnIntrinsic?0:sacrifice||sanctumIntrinsic||fromEudora||fromLastStanding||fromSummonGrowth||fromChimera||fromTimewarpStat||fromRallier?Math.min(h*multiplier,actualHealth):actualHealth;
     if(attack+health>0)frame.gains.push({entityId:target.entityId,cardId:target.cardId,
      sourceEntityId:heroIntrinsic?frame.heroKill.powerEntityId:burnIntrinsic?frame.heroBurn.powerEntityId:source.entityId,
      sourceCardId:heroIntrinsic?'BG20_HERO_100p':burnIntrinsic?'TB_BaconShop_HP_061':source.cardId,
      attack,health,providers:via,...(sacrifice?{carrierEntityId:sacrifice.carrierEntityId}:{}),
      mechanism:intrinsic?'sky-golem-permanent-deathrattle':heroIntrinsic?'hero-kill-permanent-attack'
       :burnIntrinsic?'hero-combat-start-permanent-attack':fromEudora?'eudora-deathrattle-retention':fromLastStanding?'last-standing-permanent-rally'
       :fromSummonGrowth?fromSummonGrowth.mechanism:fromTimewarpStat?timewarpStat.mechanism:fromChimera?'timewarped-chimera-damage':sanctumIntrinsic?'unholy-sanctum-permanent-deathrattle':fromTimepiece?'timepiece-retained-health'
       :fromRallier?'rallier-retained-attack':sacrifice?'sacrifice-deathrattle-retention':'cthun-retained-awakening',
      certainty:'conditional-sdk-combat',actualGainConfirmed:false});}
    return result;
   });
   const result=operation();return result?{...result,combatRetention:{schemaVersion:1,
    scope:scars?HISTORY_SCOPE:permanent||ritualDagger||killPower||burnPower||eudoraSource||vineweaverSource||rallierRetention||keywordTargets?.size||leviathanSource||lastStandingSource||permanentAuraRules.length||chimera||timewarpStatRules.length||summonGrowth?.size||sanctums.size||timepiece||sacrificeRetention||historyGrowth.length?'selected-permanent-combat-original-recipients':'cthun-awakening-original-recipients',
    sourceSha256:cards.cardsSource.sha256,iterations:samples.length,samples,firstBattle,originalRecipients:[...original].map(([entityId,e])=>({entityId,...e})),
    actualGainConfirmed:false,boundary:'forecast only; original-recipient permanent effects and current attached global-history layers remain distinct; next recruit requires fresh original identities, attachment and observed stats; other retention sources unmodeled'}}:result;
  }finally{for(const undo of restore.reverse())undo();}
 }
 return {run};
}
module.exports={createObserver,statProviders,retainedStatMultiplier,COMBAT_BLESSING,isRetainer:cardId=>retainerIds.includes(cardId)};
