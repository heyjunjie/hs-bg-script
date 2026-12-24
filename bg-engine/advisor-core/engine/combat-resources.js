'use strict';
// Observe actual selected SDK production. Simulated IDs and identities never
// become recruit inventory, spendable gold, Options, or input authority.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),
 {MYSTIC_ESSENCE,LAST_TAVERN_COPY_IDS,randomHandSpellRule}=require('./adapters/engine-hand-arrival-adapter'),
 SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 KEEPER_IDS=new Set(['BG34_633','BG34_633_G']),
 BOUNTY_IDS=new Set(['BG33_821','BG33_821_G','BG33_822','BG33_822_G']),BOUNTY_KIND='pirate-bounty',
 DARK_RALLY_IDS=new Set(['BG36_360t5','BG36_360_Gt5']),
 IDS=new Set(['BG36_204','BG36_204_G','BG34_171','BG34_171_G','BG36_242','BG36_242_G',...DARK_RALLY_IDS]),
 CHARISMA='BG36_MidGameEffect_000t3e2',MYSTIC_KIND='mystic-essence',RANDOM_SPELL='random-hand-spell',
 HOGGY_BANK='BG30_MagicItem_411',HOGGY_ATTACHMENT='BG30_MagicItem_411e',HOGGY_KIND='hoggy-bank-blood-gem',BLOOD_GEM='BG20_GEM',
 ROADBOAR_IDS=new Set(['BG20_101','BG20_101_G']),ROADBOAR_KIND='roadboar-blood-gem',
 LOCKBOX_IDS=new Set(['BG36_521','BG36_521_G']),
 {LOCKED_CHEST,lockedChestReward}=require('../data/current-visible-state'),
 CHOICE_IDS=new Set(['BG36_331','BG36_331_G']), CHOICE_KIND='bramble-tunneler-choice',
 PARROT_IDS=new Set(['BG36_763','BG36_763_G']), PARROT_KIND='treasure-parrot-golden-touch', GOLDEN_TOUCH='BG28_830',
 PARROT_HOOK='cards/impl/minion/treasure-parrot.js',
 PARROT_HASH='cb5ef53ff6a27d72e5882d02af704d915123073f091afe173b57d7c0be2d3b9c',
 parrotInstalls=new WeakMap(),
 DRUST_IDS=new Set(['BG32_324','BG32_324_G']),DRUST_KIND='drustfallen-butchering',BUTCHERING='BG28_604',
 SPELL_HEALTH_RALLY=new Set(['BG33_924','BG33_924_G']),
 FIXED_SPELL_KIND='fixed-tavern-spell-deathrattle',LAST_TAVERN_COPY_KIND='last-tavern-spell-deathrattle',
 fixedSpellDeathrattles=new Map([
  ['BG32_111','BG28_888'],['BG32_336','BG32_337'],['BG32_820','BG28_168'],
  ['BG34_682','BG34_689'],['BG35_881','BG35_911'],['BG36_103','BG36_371'],
  ['BG36_731','BG36_880'],['BG36_854','BG36_624'],
 ]),
 {OLD_SOUL,GOLDEN_SOUL,oldSoulRule}=require('../brain/hand-transform-lifecycle'),
 deferredGold=require('../brain/deferred-gold-primary'),
 {supportsCombatHandStatGrowth}=require('./adapters/engine-current-combat-primary-adapter'),
 SHOP_IDS=new Set(['BG27_016','BG27_016_G','BG36_362','BG36_362_G']),
 BAIT_IDS=require('../brain/demon-bait-growth').BATTLECRY_IDS,
 hooks={
  'simulation/simulator.js':'2d4159f9f8a7425c161bb0f45de9699b83977569123ecacacc4f21701a5c51dd',
  'simulation/cards-in-hand.js':'9293d5d342ea84761c9f83b7ed99d65f101de20161eda6a25daa48b08c02c168',
  'cards/impl/minion/headhunter-gryphon.js':'03d4031be44c5169aca67524ab371ede50ef54f6ac1b9ff2cd024515acc1d843',
  'cards/impl/minion/bronze-timewalker.js':'90ce79d98dfab9e08df72e14d9aa17c4dd64bcc48b60d193696e17dcfc396d60',
  'cards/impl/minion/conveyor-construct.js':'ddb718bbdfee54b6339faff278766f98201aa4b74e17aa3b61394c7e2ce6fbe7',
  'cards/impl/enchantments/fresh-perspective.js':'ac88eb1d0a1974eda3f76c0cd7a9f33cd6ee0c7fd0414b8ad5fd16eeabcf90f2',
  'cards/impl/enchantments/charisma.js':'9c17cdaa45a1036e7f1009e481b371af827a08b5377d3405f4bd0e9ed30eb695',
  'cards/impl/minion/drustfallen-butcher.js':'2ab3af737ad3716d4480865d6a6d22a5090153dd0976da2400891ee8484f62b7',
  'cards/impl/minion/blue-whelp.js':'f4eabf2dcc887203dec1464d0cbf3e00413db7e6cd3ef1d26defbc29651f1a8e',
  'cards/impl/minion/bramble-tunneler.js':'8405dbbdc2ee728b43b486922527ec4453692d4573b4d6b5aede1bb83870d103'
 },snap=e=>({entityId:e.entityId,cardId:e.cardId,attack:e.attack,health:e.health,maxAttack:e.maxAttack,maxHealth:e.maxHealth,
  ...(e.resourceFamily?{resourceFamily:e.resourceFamily}:{}),
  ...(e.resourcePrintedCost==null?{}:{resourcePrintedCost:e.resourcePrintedCost}),
  ...(e.resourceMinPrintedCost==null?{}:{resourceMinPrintedCost:e.resourceMinPrintedCost}),
  ...(e.resourceMaxTier==null?{}:{resourceMaxTier:e.resourceMaxTier}),
  ...(e.resourcePool?{resourcePool:e.resourcePool}:{}),
  ...(e.currentVolumizerQuality?{volumizerQuality:structuredClone(e.currentVolumizerQuality)}:{})});
// The native Choose One picker reads the minion pool. Add the frozen
// pool-eligible Tavern spells for this picker alone.
const choiceSpellsByCards=new WeakMap();
function bindChoicePool(data,cards,engine){
 if(engine.version!=='1.1.773'||engine.refVersion!=='3.0.218'
  ||cards.cardsSource?.immutable!==true||cards.cardsSource.sha256!==SOURCE||!cards.cardCatalogIdentity)return;
 const native=data.getRandomChooseOneCard;
 let pool;
 data.getRandomChooseOneCard=function(){
  let spells=choiceSpellsByCards.get(cards);
  if(!spells){
   spells=cards.getCards().filter(c=>c.set==='Battlegrounds'&&c.type==='Battleground_spell'
    &&c.tags?.IS_BACON_POOL_SPELL===1&&c.mechanics?.includes('CHOOSE_ONE'));
   choiceSpellsByCards.set(cards,spells);
  }
  pool??=[...this.pool,...spells];
  return native.call({pool});
 };
}
const hasFreeRefreshGift=(board,rewards=[])=>rewards.includes('BG33_Reward_004')||Array.isArray(board)&&board.some(e=>
 (e.enchantments||[]).some(a=>a.cardId==='BG36_MidGameEffect_000t52e'));
const hasDemonBaitStock=board=>board.some(e=>BAIT_IDS.has(e.cardId));
const hasScheduledDeathrattle=(board,hand=[])=>[...board,...hand].some(e=>
 deferredGold.COMBAT_DEATHRATTLE_IDS.has(e.cardId)||e.additionalCards?.some(id=>deferredGold.COMBAT_DEATHRATTLE_IDS.has(id)));
const hasLockboxDeathrattle=(board,hand=[])=>[...board,...hand].some(e=>
 LOCKBOX_IDS.has(e.cardId)||e.additionalCards?.some(id=>LOCKBOX_IDS.has(id)));
function heldLockbox(hand){
 const boxes=hand.filter(e=>e.cardId===LOCKED_CHEST);
 if(!boxes.length)return {remaining:null};
 const box=boxes[0];
 return boxes.length===1&&Number.isSafeInteger(box.scriptDataNum1)&&box.scriptDataNum1>0
  ?{entityId:box.entityId,remaining:box.scriptDataNum1}:null;
}
function retainedLockbox(frame,finalEntities){
 const final=heldLockbox(frame.hero.hand);
 return {initial:frame.lockbox.initial,final,events:frame.lockbox.events,
  retainedGolden:[...frame.lockbox.goldens].filter(entity=>finalEntities.get(entity.entityId)===entity).length,
  known:!!frame.lockbox.initial&&!!final&&frame.lockbox.events.every(event=>event.operation!=='unbound')};
}
const hasHoggyBank=(board,trinkets)=>trinkets?.some(t=>t.cardId===HOGGY_BANK)||
 board.some(e=>e.enchantments?.some(mark=>mark.cardId===HOGGY_ATTACHMENT));
const season15MountSpells = new Map([['BG37_304','BG28_814'],['BG37_Giant_400','BG37_311']]);
const FIXED_RALLY_SPELL_KIND='fixed-tavern-spell-rally';
const FIXED_RALLY_MINION_KIND='fixed-minion-rally';
const FIXED_MINION_KIND='fixed-minion-combat';
const SECOND_KILL_BUDDY='TB_BaconShop_HERO_45_Buddy', SECOND_KILL_KIND='second-kill-plain-copy';
const STITCHED_FESTERGUT='BG34_Giant_590', STITCHED_KIND='stitched-undead-creation';
const nativeMinionSources = new Map([
 [SECOND_KILL_BUDDY,SECOND_KILL_KIND],[SECOND_KILL_BUDDY+'_G',SECOND_KILL_KIND],
 [STITCHED_FESTERGUT,STITCHED_KIND],[STITCHED_FESTERGUT+'_G',STITCHED_KIND],
]);
const season15FixedRallySpells = new Map([...season15MountSpells,['BG37_327','BG37_320']]);
const season15FixedRallyMinions = new Map([['BG37_521','BG36_305']]);
const season15FixedSpellDeathrattles = new Map([
 ['BG32_891','BG28_886'],['BG33_809','BG33_817'],['BG34_694','BG34_888'],
 ['BG35_143','BG35_149'],['BG35_432','BG20_GEM_Taunt'],['BG36_854','BG36_624'],['BG37_326','BG28_897'],
 ['BG34_Giant_204','BG28_810'],['BG37_Giant_302','BG37_320'],['BG34_Giant_078','BG34_689'],
 ['BG37_Giant_535','BG36_303'],['BG37_Giant_830','BG37_894'],
 ...season15MountSpells,
]);
const season15FixedDeathrattleSources = ['BG35_881','BG36_731','BG32_336','BG32_820',...season15FixedSpellDeathrattles.keys()];
const TIMEWARP_GEM_KIND='timewarp-geomancer-blood-gem', TIMEWARP_MINOR_KIND='timewarp-traveler-minor-award',
 TIMEWARP_KEYWORD_GEM_KIND='timewarp-scrapsmith-keyword-blood-gem';
const INVOCATION_HAND_KIND='elemental-invocation';
const SAMPLED_TAVERN_SPELL_KIND='sampled-combat-tavern-spell';
const season15InvocationSources=new Set(['BG37_016','BG37_016_G']);
const season15InvocationSpells=new Set(['BG37_890','BG37_891','BG37_892','BG37_893']);
const season15RandomHandProducers = [
 {ids:['BG37_006','BG37_006_G'],kind:SAMPLED_TAVERN_SPELL_KIND,method:'onAttacked',actingHero:'defendingHero',trigger:'attacked'},
 {ids:['BG37_Giant_816','BG37_Giant_816_G'],kind:TIMEWARP_KEYWORD_GEM_KIND,method:'deathrattleSpawn',trigger:'deathrattle',
  rewards:new Set(['BG20_GEM_Taunt','BG20_GEM_DivineShield','BG20_GEM_Reborn'])},
 {ids:[...season15InvocationSources],kind:INVOCATION_HAND_KIND,method:'deathrattleSpawn',trigger:'deathrattle',rewards:season15InvocationSpells},
 {ids:[...season15InvocationSources],kind:INVOCATION_HAND_KIND,method:'battlecry',actingHero:'hero',trigger:'battlecry',rewards:season15InvocationSpells},
 {ids:['BG37_514','BG37_514_G'],kind:FIXED_MINION_KIND,method:'deathrattleSpawn',trigger:'deathrattle',fixedReward:'BG36_305'},
 {ids:['BG37_514','BG37_514_G'],kind:FIXED_MINION_KIND,method:'battlecry',actingHero:'hero',trigger:'battlecry',fixedReward:'BG36_305'},
 {ids:['BG34_PreMadeChamp_031','BG34_PreMadeChamp_031_G'],kind:'timewarp-stormcloud-tempest',method:'avenge',actingHero:'hero',trigger:'avenge',fixedReward:'BGS_123'},
 {ids:['BG34_PreMadeChamp_031','BG34_PreMadeChamp_031_G'],kind:'timewarp-stormcloud-tempest',method:'deathrattleSpawn',trigger:'deathrattle',fixedReward:'BGS_123'},
 {ids:['BG34_Giant_328','BG34_Giant_328_G'],kind:'timewarp-tide-razor-pirate',method:'deathrattleSpawn',race:'PIRATE',trigger:'deathrattle'},
 {ids:['BG34_Giant_305','BG34_Giant_305_G'],kind:TIMEWARP_GEM_KIND,method:'avenge',actingHero:'hero',trigger:'avenge',fixedReward:'BG20_GEM'},
 {ids:['BG34_Giant_605','BG34_Giant_605_G'],kind:TIMEWARP_MINOR_KIND,method:'avenge',actingHero:'hero',trigger:'avenge',minorCost:1},
 {ids:['BG26_148','BG26_148_G'],kind:'scrap-scraper-magnetic',method:'deathrattleEffect',pool:'scrapScraperSpawns'},
 {ids:['BGS_121','TB_BaconUps_165'],kind:'gentle-djinni-elemental',method:'deathrattleSpawn',pool:'gentleDjinniSpawns'},
 {ids:['BG34_Giant_302','BG34_Giant_302_G'],kind:'timewarp-copter-mechanical',method:'avenge',actingHero:'hero',race:'MECHANICAL'},
 {ids:['BG34_Giant_584','BG34_Giant_584_G'],kind:'timewarp-kilrek-demon',method:'deathrattleSpawn',race:'DEMON'},
 {ids:['BG34_Giant_585','BG34_Giant_585_G'],kind:'timewarp-vaelastrasz-dragon',method:'rally',actingHero:'attackingHero',race:'DRAGON'},
 {ids:['BG31_835','BG31_835_G'],kind:'deathly-striker-undead',method:'avenge',actingHero:'hero',race:'UNDEAD',trigger:'avenge'},
 {ids:['BG34_319','BG34_319_G'],kind:'highkeeper-ra-tier-six',method:'rally',actingHero:'attackingHero',tier:6,trigger:'rally'},
 {ids:['BG34_319','BG34_319_G'],kind:'highkeeper-ra-tier-six',method:'deathrattleSpawn',tier:6,trigger:'deathrattle'},
];
const season15SampledTavernSources = new Set(season15RandomHandProducers.filter(rule=>rule.kind===SAMPLED_TAVERN_SPELL_KIND)
 .flatMap(rule=>rule.ids));
const randomHandProducerById = new Map(season15RandomHandProducers.flatMap(rule=>rule.ids.map(id=>[id,rule])));
const copiedHandDeathrattleIds = new Set([
 ...season15FixedDeathrattleSources.flatMap(id=>[id,id+'_G']),
 ...season15RandomHandProducers.filter(rule=>rule.method.startsWith('deathrattle')).flatMap(rule=>rule.ids),
]);
function copiedHandDeathrattle(mark) {
 if(mark.cardId!=='BG37_321e')return false;
 const card = require('../data/season-card-data').seasonCardData(260747).card(mark.tagScriptDataNum2);
 return card?.mechanics?.includes('DEATHRATTLE')&&copiedHandDeathrattleIds.has(card.id);
}
function matchesRandomHandReward(row, rule) {
 if(typeof row.cardId!=='string'||row.kind!==rule.kind)return false;
 if(rule.kind===SAMPLED_TAVERN_SPELL_KIND)return Number.isSafeInteger(row.maxTier)&&row.maxTier>=1&&row.maxTier<=7
  &&require('../data/pool-view').tavernSpellCandidates({clientBuild:260747,mode:'solo',maxTier:row.maxTier}).cardIds.includes(row.cardId);
 if(rule.fixedReward)return row.cardId===rule.fixedReward;
 if(rule.rewards)return rule.rewards.has(row.cardId);
 if(rule.minorCost)return require('../data/season15-timewarp').minorHandAwards(260747,rule.minorCost)
  .some(card=>card.cardId===row.cardId);
 if(!rule.race&&!rule.tier)return true;
 const record=require('../data/season-card-data').seasonCardData(260747).catalog.records[row.cardId];
 return record?.printed.type==='MINION'&&record.availability.channels.minion===true
  &&(!rule.tier||record.printed.tier===rule.tier)
  &&(!rule.race||record.printed.races?.some(race=>race===rule.race||race==='ALL'));
}
const { MISSION_PRIZE_KIND, MISSION_TRIPLE_REWARD_KIND, TRIPLE_REWARD,
  season15MissionHandRewards, missionHandReward, matchesMissionHandReward } = require('../data/season15-mission-rewards');
const season15TimewarpedPiperIds = new Set(['BG34_Giant_069','BG34_Giant_069_G']);
const season15RecyclerIds = new Set(['BG34_Giant_082','BG34_Giant_082_G']);
const season15CapDeathrattleIds = new Set(['BG34_PreMadeChamp_067','BG34_PreMadeChamp_067_G']);
const season15GoldCapTrigger = id => season15RecyclerIds.has(id) ? 'avenge'
  : season15CapDeathrattleIds.has(id) ? 'deathrattle' : null;
function fixedDeathrattleReward(sourceId, clientBuild){
 const base=sourceId?.replace(/_G$/,'');
 return (clientBuild===260747?season15FixedSpellDeathrattles.get(base):null)??fixedSpellDeathrattles.get(base);
}
const hasBloodGemProducer=(board,trinkets,clientBuild)=>hasHoggyBank(board,trinkets)||board.some(e=>ROADBOAR_IDS.has(e.cardId)
 ||clientBuild===260747&&[TIMEWARP_GEM_KIND,TIMEWARP_KEYWORD_GEM_KIND].includes(randomHandProducerById.get(e.cardId)?.kind));
const isBloodGemKind=kind=>kind===HOGGY_KIND||kind===ROADBOAR_KIND||kind===TIMEWARP_GEM_KIND||kind===TIMEWARP_KEYWORD_GEM_KIND;
const hasHandProducer=(board,trinkets,clientBuild)=>hasBloodGemProducer(board,trinkets,clientBuild)||trinkets?.some(t=>randomHandSpellRule(t.cardId))||board.some(e=>
 IDS.has(e.cardId)||KEEPER_IDS.has(e.cardId)||BOUNTY_IDS.has(e.cardId)||DRUST_IDS.has(e.cardId)||fixedDeathrattleReward(e.cardId,clientBuild)||LAST_TAVERN_COPY_IDS.has(e.cardId)
 ||CHOICE_IDS.has(e.cardId)||PARROT_IDS.has(e.cardId)||randomHandSpellRule(e.cardId)
 ||clientBuild===260747&&nativeMinionSources.has(e.cardId)
 ||clientBuild===260747&&randomHandProducerById.has(e.cardId)
 ||clientBuild===260747&&missionHandReward(e.cardId)
 ||clientBuild===260747&&(season15FixedRallySpells.has(e.cardId?.replace(/_G$/,''))
  ||season15FixedRallyMinions.has(e.cardId?.replace(/_G$/,'')))
 ||e.enchantments?.some(mark=>mark.cardId===CHARISMA||mark.cardId===MYSTIC_ESSENCE
  ||clientBuild===260747&&copiedHandDeathrattle(mark)));
const hasHandStatGrowth=(board,hand=[],clientBuild=null)=>board.some(e=>supportsCombatHandStatGrowth(e.cardId))
 ||hand.some(e=>supportsCombatHandStatGrowth(e.cardId)
  ||clientBuild===260747&&require('./season15-combat-history').supports(e.cardId));
const DARK_RALLY_KIND='dark-paradox-majority';
const producers=new Map([[DRUST_KIND,DRUST_IDS],[CHOICE_KIND,CHOICE_IDS],[PARROT_KIND,PARROT_IDS],
 [DARK_RALLY_KIND,DARK_RALLY_IDS],[ROADBOAR_KIND,ROADBOAR_IDS],[BOUNTY_KIND,BOUNTY_IDS],['keeper-chromadrake',KEEPER_IDS]]),
 fixedRewards=new Map([[DRUST_KIND,BUTCHERING],[PARROT_KIND,GOLDEN_TOUCH],[ROADBOAR_KIND,BLOOD_GEM]]),
 isProducer=(kind,sourceCardId)=>kind===FIXED_SPELL_KIND?!!fixedDeathrattleReward(sourceCardId)
  :kind===LAST_TAVERN_COPY_KIND?LAST_TAVERN_COPY_IDS.has(sourceCardId):(producers.get(kind)??IDS).has(sourceCardId),
 isTypedTavernSpell=row=>row.cardId===null&&row.resourceFamily==='tavern-spell',
 matchesHandProducer=(row,clientBuild)=>clientBuild===260747&&nativeMinionSources.has(row.sourceCardId)
  ?matchesNativeMinionArrival(row):row.kind===MYSTIC_KIND?row.effectCardId===MYSTIC_ESSENCE&&isTypedTavernSpell(row)
  :row.kind===RANDOM_SPELL?validHandSpellProducer(row)
  :row.kind===HOGGY_KIND?row.effectCardId===HOGGY_ATTACHMENT&&row.cardId===BLOOD_GEM
  :row.kind===BOUNTY_KIND?BOUNTY_IDS.has(row.sourceCardId)&&row.cardId===null&&row.resourceFamily==='bounty'
  :row.kind==='charisma-majority'?row.effectCardId===CHARISMA
  :row.kind===FIXED_RALLY_SPELL_KIND?clientBuild===260747&&row.cardId!=null
   &&season15FixedRallySpells.get(row.sourceCardId?.replace(/_G$/,''))===row.cardId
  :row.kind===FIXED_RALLY_MINION_KIND?clientBuild===260747&&row.cardId!=null
   &&season15FixedRallyMinions.get(row.sourceCardId?.replace(/_G$/,''))===row.cardId
  :row.kind===FIXED_SPELL_KIND?row.cardId!=null&&fixedDeathrattleReward(row.sourceCardId,clientBuild)===row.cardId
  :clientBuild===260747&&randomHandProducerById.has(row.sourceCardId)
   ?matchesRandomHandReward(row,randomHandProducerById.get(row.sourceCardId))
  :clientBuild===260747&&missionHandReward(row.sourceCardId)
   ?row.kind===missionHandReward(row.sourceCardId).kind && matchesMissionHandReward(row.cardId,missionHandReward(row.sourceCardId))
  :isProducer(row.kind,row.sourceCardId)&&(!fixedRewards.has(row.kind)||fixedRewards.get(row.kind)===row.cardId);
function matchesNativeMinionArrival(row) {
 if(nativeMinionSources.get(row.sourceCardId)!==row.kind)return false;
 if(row.kind===SECOND_KILL_KIND)return typeof row.cardId==='string'&&row.cardId===row.copiedCardId;
 const {components}=require('../data/season15-putricide.json');
 return components[row.cardId]?.pool===1&&row.additionalCards?.length===1&&components[row.additionalCards[0]]?.pool===2;
}
function validHandSpellProducer(row){
 const rule=randomHandSpellRule(row.sourceCardId);
 if(!rule||row.cardId!==null)return false;
 if(row.resourceFamily==='spellcraft')return rule.spellcraft===true;
 return rule.tavern!==false&&row.resourceFamily==='tavern-spell'
  &&(rule.printedCost??null)===(row.resourcePrintedCost??null)
  &&(rule.minPrintedCost??null)===(row.resourceMinPrintedCost??null);
}
function resourceScope(board,hand,rewards,clientBuild=null){return (hasFreeRefreshGift(board,rewards)?'selected-combat-production-retained-hand-and-free-refresh':'selected-combat-production-retained-hand')
 +(board.some(e=>SHOP_IDS.has(e.cardId))?'-and-shop-growth':'')+(hasDemonBaitStock(board)?'-and-bait-stock':'')
 +(hasScheduledDeathrattle(board,hand)?'-and-scheduled-gold':'')+(hasHandStatGrowth(board,hand,clientBuild)?'-and-held-stat-growth':'')
 +(hasLockboxDeathrattle(board,hand)?'-and-lockbox':'')
 +(board.some(e=>SPELL_HEALTH_RALLY.has(e.cardId))?'-and-spell-health-growth':'');}
function storedDeity(secrets){
 const secret=secrets?.find(s=>s.cardId==='BG_OldGod'&&typeof s.entityId==='string'&&s.entityId.startsWith('deity:'));
 if(!secret||![secret.scriptDataNum2,secret.scriptDataNum3].every(n=>Number.isSafeInteger(n)&&n>=0))return null;
 return {entityId:secret.entityId,dbfId:secret.scriptDataNum6,attack:secret.scriptDataNum2,health:secret.scriptDataNum3};
}
function oldSoulProgress(hand){
 return new Map(hand.filter(e=>e.cardId===OLD_SOUL).map(e=>{
  const remaining=Number.isSafeInteger(e.scriptDataNum1)&&e.scriptDataNum1>=0?e.scriptDataNum1:null;
  return [e,{kind:'old-soul',entityId:e.entityId,sourceCardId:OLD_SOUL,remainingBefore:remaining,remainingAfter:remaining,
   status:remaining==null?'counter-unobserved':remaining===0?'golden-result-unobserved':'counting'}];
 }));
}
function progressOldSoul(entity,row,rule){
 row.remainingAfter--;
 entity.scriptDataNum1=row.remainingAfter;
 if(row.remainingAfter!==0)return;
 row.resultCardId=GOLDEN_SOUL;
 // The unmodified body has a known printed result. Modified hand cards still
 // reach the known golden identity, but retain a boundary for their carryover.
 const {normal,golden}=rule,base=entity.attack===normal.attack&&entity.health===normal.health
  &&entity.maxHealth===normal.health&&!entity.enchantments?.length;
 row.status=base?'golden-printed-form-projected':'golden-retained-stats-unobserved';
 if(base){
  Object.assign(entity,{cardId:GOLDEN_SOUL,cardText:golden.text,attack:golden.attack,maxAttack:golden.attack,
   health:golden.health,maxHealth:golden.health,scriptDataNum1:null});
  row.printedStats={attack:golden.attack,health:golden.health};
 }
}
// The current client stores a completed Parrot at zero and only grants the
// reward once per entity. Retain the native attack attribution and hand insertion.
function installCurrentParrot({simDir,version,refVersion}){
 const id='frozen-treasure-parrot-current-damage/v1',metadata={id,engine:version,reference:refVersion,sourceSha256:SOURCE};
 if(version!=='1.1.773'||refVersion!=='3.0.218')return {...metadata,installed:false,reason:'different-engine-version'};
 const file=path.join(simDir,'dist',PARROT_HOOK);
 if(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==PARROT_HASH)
  return {...metadata,installed:false,reason:'different-engine-hook'};
 const hook=require(file).TreasureParrot;
 if(parrotInstalls.has(hook))return parrotInstalls.get(hook);
 const original=hook.afterDealDamage;
 hook.afterDealDamage=function(source,input){
  const cards=input.gameState.allCards;
  if(cards?.cardsSource?.immutable!==true||cards.cardsSource.sha256!==SOURCE)return original.apply(this,arguments);
  if(input.damageDealer?.entityId!==source.entityId||input.damage<=0||source.silenced||source.dormant)return;
  const remaining=source.scriptDataNum1;
  if(!Number.isSafeInteger(remaining)||remaining<0)
   throw Error('unknown-current-combat-input:treasure-parrot:'+source.entityId+':damage-remaining');
  if(remaining===0)return;
  if(input.damage<remaining)return original.apply(this,arguments);
  // A single damaging hit may exceed the threshold many times. The original
  // hook supplies the normal/golden quantities and handles limited hand space.
  const result=original.call(this,source,{...input,damage:remaining});
  source.scriptDataNum1=0;
  return result;
 };
 const installed={...metadata,installed:true,hookSha256:PARROT_HASH};
 parrotInstalls.set(hook,installed);
 return installed;
}
function createObserver({simDir,version,refVersion,treasureParrot}){
 if(version!=='1.1.773'||refVersion!=='3.0.218')return null;
 for(const[file,hash]of Object.entries(hooks))if(crypto.createHash('sha256').update(fs.readFileSync(path.join(simDir,'dist',file))).digest('hex')!==hash)return null;
 const sdk=file=>require(path.join(simDir,'dist',file)),Simulator=sdk('simulation/simulator.js').Simulator,
  isGem=require('../data/blood-gem-family').isGem,
  hand=sdk('simulation/cards-in-hand.js'),gryphon=sdk('cards/impl/minion/headhunter-gryphon.js').HeadhunterGryphon,
  deaths=sdk('simulation/deathrattle-effects.js'),mappings=sdk('cards/impl/_card-mappings.js').cardMappings,
  darkRally=mappings.BG36_360t5,
  timewalker=sdk('cards/impl/minion/bronze-timewalker.js').BronzeTimewalker,
  keeper=sdk('cards/impl/minion/draconic-warden.js').DraconicWarden,
  construct=sdk('cards/impl/minion/conveyor-construct.js').ConveyorConstruct,
  charisma=sdk('cards/impl/enchantments/charisma.js').Charisma,
  drust=sdk('cards/impl/minion/drustfallen-butcher.js').DrustfallenButcher,
  blueWhelp=sdk('cards/impl/minion/blue-whelp.js').BlueWhelp,
  fixedSpellProducers=[...fixedSpellDeathrattles.keys()].map(id=>mappings[id]),
  riplash=sdk('cards/impl/minion/timewarped-riplash.js').TimewarpedRiplash,
  bramble=sdk('cards/impl/minion/bramble-tunneler.js').BrambleTunneler,
  parrot=treasureParrot?.installed?sdk(PARROT_HOOK).TreasureParrot:null;
 function run(input,cards,operation){
  const board=input.playerBoard.board,observeHand=input.playerBoard.player.handKnown===true,held=input.playerBoard.player.hand,
   rewards=input.playerBoard.player.questRewards,
   shopGrowth=board.some(e=>SHOP_IDS.has(e.cardId)),baitStock=hasDemonBaitStock(board),refreshGift=hasFreeRefreshGift(board,rewards),
   scheduledDeathrattle=hasScheduledDeathrattle(board,held),trackHandGrowth=observeHand&&hasHandStatGrowth(board,held),
   trackLockbox=observeHand&&hasLockboxDeathrattle(board,held),
   trackSpellHealth=board.some(e=>SPELL_HEALTH_RALLY.has(e.cardId)),
   trinkets=input.playerBoard.player.trinkets,hoggyBank=hasHoggyBank(board,trinkets),gemHand=hasBloodGemProducer(board,trinkets),
   initialDeity=storedDeity(input.playerBoard.secrets),trackHand=observeHand&&(hasHandProducer(board,trinkets)||shopGrowth||baitStock||refreshGift);
  if(cards.cardsSource?.immutable!==true||cards.cardsSource.sha256!==SOURCE||!cards.cardCatalogIdentity)return operation();
  const soulRule=observeHand&&input.playerBoard.player.hand.some(e=>e.cardId===OLD_SOUL)?oldSoulRule(cards):null;
  if(!initialDeity&&!shopGrowth&&!baitStock&&!refreshGift&&!trackHand&&!soulRule&&!scheduledDeathrattle&&!trackHandGrowth&&!trackSpellHealth&&!trackLockbox)return operation();
  const frames=new WeakMap(),samples=[],restore=[];let firstBattle=null;
  const wrap=(owner,key,make)=>{const old=owner[key];owner[key]=make(old);restore.push(()=>{owner[key]=old;});};
  try{
   wrap(Simulator.prototype,'simulateSingleBattle',old=>function(player){
    const gameState=this.gameState,previousRecord=gameState.recordTypedHandSpells,previousHandGrowth=gameState.recordCombatHandGrowth,
     frame={hero:player.player,source:null,events:[],depth:0};frames.set(gameState,frame);
    if(scheduledDeathrattle)frame.scheduledDeathrattles=[];
    if(trackLockbox)frame.lockbox={initial:heldLockbox(frame.hero.hand),events:[],goldens:new Set()};
    if(trackSpellHealth)frame.tavernSpellHealthGrowth=[];
    if(soulRule)frame.heldMinionProgress=oldSoulProgress(frame.hero.hand);
    const startingHand=trackHandGrowth?new Map(frame.hero.hand.map(entity=>[entity,entity.cardId])):null,
     growth=[];
    if(trackHandGrowth)gameState.recordCombatHandGrowth=({source,target,hero,attack,health})=>{
     if(hero!==frame.hero||startingHand.get(target)!==target.cardId
      ||![attack,health].every(n=>Number.isSafeInteger(n)&&n>=0)||!(attack||health))return;
     growth.push({target,cardId:target.cardId,sourceEntityId:source.entityId,sourceCardId:source.cardId,attack,health});
    };
    if(trackHand)gameState.recordTypedHandSpells=({player:hero,sourceId,sourceCardId,effectCardId,requested,requestedFamilies,handBefore,arrivals})=>{
     if(hero!==frame.hero)return;
     frame.events.push({source:{entityId:sourceId,cardId:sourceCardId},kind:effectCardId===MYSTIC_ESSENCE?MYSTIC_KIND:RANDOM_SPELL,
      ...(effectCardId?{effectCardId}:{}),requested,requestedFamilies,handBefore,handAfter:hero.hand.length,arrivals:arrivals.map(snap)});
    };
    frame.hero.currentCombatDemonBaitIncrements=[];
    if(shopGrowth)frame.hero.currentCombatShopIncrements=[];
    try{const result=old.apply(this,arguments),hp=frame.hero.hpLeft,
      nextRecruitPossible=Number.isFinite(hp)&&hp>0&&(result.result!=='lost'||result.damageDealt<hp),
      finalEntities=new Map(frame.hero.hand.map(e=>[e.entityId,e])),resources=frame.events.flatMap(event=>event.arrivals
       .filter(e=>finalEntities.has(e.entityId)).map(e=>({...snap(finalEntities.get(e.entityId)),sourceEntityId:event.source.entityId,sourceCardId:event.source.cardId,kind:event.kind,
        ...(event.effectCardId?{effectCardId:event.effectCardId}:{}),
        ...(event.trinketEntityId==null?{}:{trinketEntityId:event.trinketEntityId})})));
     const retainedHandGrowth=trackHandGrowth?growth.flatMap(({target,cardId,...event})=>
      finalEntities.get(target.entityId)===target&&target.cardId===cardId
       ?[{entityId:target.entityId,cardId,...event}]:[]):null;
     const retainedGemHand=gemHand&&observeHand?{
      size:frame.hero.hand.length,
      handMax:frame.hero.handMax??null,
      otherGems:frame.hero.hand.filter(e=>isGem(e.cardId)).length-resources.filter(e=>isBloodGemKind(e.kind)).length,
     }:null;
     const gemHandProof=retainedGemHand?{retainedGemHand,...(hoggyBank?{hoggyBankHand:retainedGemHand}:{})}:{};
     const finalDeity=initialDeity&&storedDeity(frame.hero.secrets);
     const deityIncrease=finalDeity&&finalDeity.entityId===initialDeity.entityId&&finalDeity.dbfId===initialDeity.dbfId
      ?{attack:finalDeity.attack-initialDeity.attack,health:finalDeity.health-initialDeity.health}:null;
     const heldMinionProgress=soulRule&&[...frame.heldMinionProgress]
      .filter(([e,row])=>finalEntities.get(e.entityId)===e&&e.cardId===(row.printedStats?GOLDEN_SOUL:OLD_SOUL))
      .map(([,row])=>row);
     const lockbox=trackLockbox?retainedLockbox(frame,finalEntities):null;
     samples.push({nextRecruitPossible,resources:observeHand?resources:null,arrivals:observeHand?frame.events.reduce((n,e)=>n+e.arrivals.length,0):null,
      ...gemHandProof,
      ...(lockbox?{lockbox}:{}),
      ...(soulRule?{heldMinionProgress}:{}),
      ...(trackHandGrowth?{retainedHandGrowth}:{}),
      ...(trackSpellHealth?{tavernSpellHealthGrowth:frame.tavernSpellHealthGrowth}:{}),
      ...(scheduledDeathrattle?{scheduledDeathrattles:frame.scheduledDeathrattles}:{}),
      ...(initialDeity?{deityIncrease}:{}),
      ...(shopGrowth?{shopIncrements:frame.hero.currentCombatShopIncrements.map(e=>({...e}))}:{}),
      ...(baitStock?{baitStockIncrements:structuredClone(frame.hero.currentCombatDemonBaitIncrements)}:{}),
      // The SDK's result writeback may lose its local playerEntity after a
      // losing board. The original player's combat object still owns the count.
      ...(refreshGift?{freeRefreshes:frame.hero.globalInfo?.FreeRefreshesGainedThisCombat}: {})});
     firstBattle??={events:frame.events,resources:observeHand?resources:null,nextRecruitPossible,
      ...gemHandProof,
      ...(lockbox?{lockbox}:{}),
      ...(soulRule?{heldMinionProgress}:{}),
      ...(trackHandGrowth?{retainedHandGrowth}:{}),
      ...(trackSpellHealth?{tavernSpellHealthGrowth:frame.tavernSpellHealthGrowth}:{}),
      ...(scheduledDeathrattle?{scheduledDeathrattles:frame.scheduledDeathrattles}:{}),
      ...(initialDeity?{deityIncrease}:{}),
      ...(shopGrowth?{shopIncrements:frame.hero.currentCombatShopIncrements.map(e=>({...e}))}:{}),
      ...(baitStock?{baitStockIncrements:structuredClone(frame.hero.currentCombatDemonBaitIncrements)}:{})};return result;
    }finally{
     if(trackHand)gameState.recordTypedHandSpells=previousRecord;
     if(trackHandGrowth)gameState.recordCombatHandGrowth=previousHandGrowth;
     frames.delete(gameState);
    }
   });
   if(trackLockbox)for(const mapping of new Set([...LOCKBOX_IDS].map(id=>mappings[id]))){
    wrap(mapping,'deathrattleEffect',old=>function(source,context){
     if(source.silenced===true||source.dormant===true)return;
     const frame=frames.get(context.gameState),hero=context.boardWithDeadEntityHero;
     if(frame?.hero!==hero)return old.apply(this,arguments);
     const before=heldLockbox(hero.hand),oldHand=new Set(hero.hand),result=old.apply(this,arguments),
      after=heldLockbox(hero.hand),arrivals=hero.hand.filter(e=>!oldHand.has(e));
     let operation='unbound';
     if(before&&after){
      if(before.remaining===null)operation=after.remaining===5?'create':after.remaining===null&&!arrivals.length?'burn':'unbound';
      else if(after.entityId===before.entityId&&after.remaining<before.remaining)operation='advance';
      else if(after.remaining===null&&arrivals.length===1&&lockedChestReward(arrivals[0].cardId)){
       operation='open';frame.lockbox.goldens.add(arrivals[0]);
      }
     }
     frame.lockbox.events.push({sourceEntityId:source.entityId,sourceCardId:source.cardId,before,after,operation});
     return result;
    });
   }
   if(trackSpellHealth)wrap(blueWhelp,'rally',old=>function(source,context){
    const frame=frames.get(context.gameState),hero=context.attackingHero;
    if(frame?.hero!==hero||!SPELL_HEALTH_RALLY.has(source.cardId))return old.apply(this,arguments);
    const before=hero.globalInfo.TavernSpellHealthBuff,result=old.apply(this,arguments),after=hero.globalInfo.TavernSpellHealthBuff;
    if(Number.isSafeInteger(before)&&Number.isSafeInteger(after)&&after>before)
     frame.tavernSpellHealthGrowth.push({sourceEntityId:source.entityId,sourceCardId:source.cardId,before,after,health:after-before});
    return result;
   });
   if(scheduledDeathrattle)for(const cardId of deferredGold.COMBAT_DEATHRATTLE_IDS){
    const mapping=mappings[cardId],rule=deferredGold.definition(cardId,id=>cards.getCard(id,false));
    mappings[cardId]={...mapping,cardIds:[cardId],deathrattleEffect(source,context){
     const frame=frames.get(context.gameState);
     if(frame?.hero!==context.boardWithDeadEntityHero||source.silenced===true||source.dormant===true)return;
     const amount=rule?.combatDeathrattle&&source.cardId===cardId&&source.silenced===false&&source.dormant===false
      ?source['scriptDataNum'+rule.slot]:null;
     frame.scheduledDeathrattles.push({sourceEntityId:source.entityId,sourceCardId:cardId,
      amount:Number.isSafeInteger(amount)&&amount>=0?amount:null,dueIn:1});
    }};
    restore.push(()=>{if(mapping)mappings[cardId]=mapping;else delete mappings[cardId];});
   }
   if(soulRule)wrap(deaths,'applyWheneverMinionDiesEffect',old=>function(dead,index,board,hero,otherBoard,otherHero,gs){
    const frame=frames.get(gs);
    // The SDK calls this once for each entity actually removed in its death
    // sweep, before Deathrattle playback. A locked hand minion is already out
    // of the active hand for combat (e.g. summoned by an Aviator).
    if(frame?.hero===hero&&(dead.health<=0||dead.definitelyDead))
     for(const e of hero.hand){
      const row=frame.heldMinionProgress.get(e);
      if(row?.remainingAfter>0&&!e.locked&&e.cardId===OLD_SOUL&&e.silenced!==true)progressOldSoul(e,row,soulRule);
     }
    return old.apply(this,arguments);
   });
   if(trackHand){
   if(hoggyBank){
    // The fixed dispatcher calls this for the exact attachment, in native
    // deathrattle order and under its native multiplier.
    mappings[HOGGY_ATTACHMENT]={cardIds:[HOGGY_ATTACHMENT],deathrattleSpawnEnchantmentEffect(mark,source,context){
     const {boardWithDeadEntityHero:hero,boardWithDeadEntity:board,gameState}=context,
      frame=frames.get(gameState),handBefore=hero.hand.length;
     const built=hand.addCardsInHand(hero,board,[BLOOD_GEM,BLOOD_GEM],gameState);
     if(frame?.hero===hero)frame.events.push({source:{entityId:source.entityId,cardId:source.cardId},kind:HOGGY_KIND,
      effectCardId:mark.cardId,trinketEntityId:mark.originEntityId,requested:2,handBefore,handAfter:hero.hand.length,
      arrivals:built.filter(entity=>hero.hand.includes(entity)).map(snap)});
     return [];
    }};
    restore.push(()=>{delete mappings[HOGGY_ATTACHMENT];});
   }
   for(const[owner,key,kind]of[[gryphon,'rally','beast'],[timewalker,'rally','chromadrake'],[construct,'deathrattleSpawn','magnetic-volumizer'],
    [mappings.BG33_821,'deathrattleSpawn',BOUNTY_KIND],[mappings.BG33_822,'rally',BOUNTY_KIND],
    [mappings.BG20_101,'rally',ROADBOAR_KIND],
    ...(typeof darkRally?.rally==='function'?[[darkRally,'rally',DARK_RALLY_KIND]]:[]),
    [keeper,'deathrattleSpawn','keeper-chromadrake'],[charisma,'rally','charisma-majority'],[drust,'avenge',DRUST_KIND],
    ...fixedSpellProducers.map(owner=>[owner,'deathrattleSpawn',FIXED_SPELL_KIND]),
    [riplash,'deathrattleSpawn',LAST_TAVERN_COPY_KIND],[bramble,'rally',CHOICE_KIND],
    ...(parrot?[[parrot,'afterDealDamage',PARROT_KIND]]:[])]){
    wrap(owner,key,old=>function(source,context){
     const frame=frames.get(context.gameState),gifted=kind==='charisma-majority',
      hero=context.attackingHero||context.boardWithDeadEntityHero||context.hero,actor=gifted?context.attacker:source;
     if(actor&&(actor.silenced===true||actor.dormant===true)
      &&[BOUNTY_KIND,'chromadrake','keeper-chromadrake',CHOICE_KIND].includes(kind))
      return key==='rally'?{dmgDoneByAttacker:0,dmgDoneByDefender:0}:[];
     if(!frame||frame.hero!==hero||!actor||actor.silenced===true||actor.dormant===true
      ||!(gifted?source.cardId===CHARISMA:isProducer(kind,source.cardId)))return old.apply(this,arguments);
     const previous=frame.source;frame.source={...snap(actor),kind,...(gifted?{effectCardId:source.cardId}:{})};
     try{return old.apply(this,arguments);}finally{frame.source=previous;}
    });
   }
   wrap(hand,'addCardsInHand',old=>function(hero,board,requested,gs){const frame=frames.get(gs),source=frame?.source;
    if(frame?.hero!==hero||!source||frame.depth)return old.apply(this,arguments);
    if(source.kind==='magnetic-volumizer'&&requested[0]==null)return [];
    const list=hero.hand,descriptor=Object.getOwnPropertyDescriptor(list,'push'),push=list.push,pushed=[],before=list.length;
    frame.depth++;
    Object.defineProperty(list,'push',{configurable:true,value:function(...items){
     if(source.kind===BOUNTY_KIND)for(const item of items)if(item.cardId==null){
      item.cardId=null;item.resourceFamily='bounty';
     }
     const result=push.apply(this,items);pushed.push(...items.map(snap));return result;
    }});
    try{const built=old.apply(this,arguments),ids=new Set(built.map(e=>e.entityId));
     frame.events.push({source:{entityId:source.entityId,cardId:source.cardId},kind:source.kind,requested:requested.length,handBefore:before,
      ...(source.effectCardId?{effectCardId:source.effectCardId}:{}),
      arrivals:pushed.filter(e=>ids.has(e.entityId)&&matchesHandProducer({...e,kind:source.kind,sourceCardId:source.cardId,
       effectCardId:source.effectCardId})),handAfter:hero.hand.length});return built;
    }finally{if(descriptor)Object.defineProperty(list,'push',descriptor);else delete list.push;frame.depth--;}
   });
   }
   const result=operation();return result?{...result,combatResources:{schemaVersion:1,
    scope:resourceScope(board,held,rewards),handKnown:observeHand,
    sourceSha256:SOURCE,iterations:samples.length,samples,firstBattle,actualGainConfirmed:false,
    boundary:'conditional SDK forecast; current recruit identities, stats, next use and physical receipt require fresh observation'}}:result;
  }finally{for(const undo of restore.reverse())undo();}
 }
 return {run};
}
module.exports={createObserver,installCurrentParrot,bindChoicePool,IDS,SHOP_IDS,BAIT_IDS,BOUNTY_KIND,CHOICE_KIND,PARROT_KIND,MYSTIC_KIND,RANDOM_SPELL,HOGGY_KIND,DRUST_IDS,FIXED_SPELL_KIND,FIXED_RALLY_SPELL_KIND,FIXED_RALLY_MINION_KIND,FIXED_MINION_KIND,SECOND_KILL_BUDDY,SECOND_KILL_KIND,STITCHED_FESTERGUT,STITCHED_KIND,season15MountSpells,season15FixedRallySpells,season15FixedRallyMinions,LAST_TAVERN_COPY_KIND,MISSION_PRIZE_KIND,MISSION_TRIPLE_REWARD_KIND,TRIPLE_REWARD,INVOCATION_HAND_KIND,season15InvocationSources,season15InvocationSpells,SAMPLED_TAVERN_SPELL_KIND,season15SampledTavernSources,
 hasFreeRefreshGift,hasDemonBaitStock,hasScheduledDeathrattle,hasLockboxDeathrattle,hasHandProducer,hasHandStatGrowth,hasHoggyBank,hasBloodGemProducer,isBloodGemKind,TIMEWARP_GEM_KIND,TIMEWARP_KEYWORD_GEM_KIND,TIMEWARP_MINOR_KIND,matchesHandProducer,fixedDeathrattleReward,copiedHandDeathrattle,season15FixedDeathrattleSources,season15RandomHandProducers,season15MissionHandRewards,season15RecyclerIds,season15CapDeathrattleIds,season15GoldCapTrigger,season15TimewarpedPiperIds,resourceScope,storedDeity};
