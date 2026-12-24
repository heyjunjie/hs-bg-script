'use strict';
const _modModule = require('node:module');
const { gateEternalKnightRecipients, installMorglHandGrowth, installMurculesHandGrowth, murculesIds } = require('./engine-native-death-hand-activity');
const { bindMrrgltonBattlecries, currentMrrgltonBattlecry } = require('./engine-mrrglton-runtime-bindings');
const _modDataCardCatalog = require('../../data/card-catalog.json');
const _reqDataHistorySelfScaling = () => require('../../data/history-self-scaling');
const _reqDataBattlegroundQuestRewardCombat = () => require('../../data/battleground-quest-reward-combat');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const SOURCE = '7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299';
const ID = 'frozen-current-combat-primary-activity/v1', installed = new WeakMap();
const zeroRecruitHistory=(input,key)=>input.gameState.phase==='recruit'
  &&input.hero.handSelfCounterKnowledge?.[key]===0&&input.hero.globalInfo[key]===0;
const currentStatIds=new Set(['BG33_701','BG33_701_G']);
const morglIds=new Set(['BG27_513','BG27_513_G']);
const winterfinnerIds=new Set(['BG29_300','BG29_300_G']);
const currentTierImplementations=new WeakMap();
const currentBeetleImplementations=new WeakMap();
const currentCompoundBeetleImplementations=new WeakMap();
const mrrgltonIds=new Set(['BG35_140','BG35_140_G','BG35_141','BG35_141_G']);
const cyclistIds=new Set(['BG31_925','BG31_925_G']);
const battleScarsIds=new Set(['BG36_MidGameEffect_000t28e','BG36_MidGameEffect_000t28te']);
const CHARISMA='BG36_MidGameEffect_000t3e2';
const ATTACK_REPLACEMENT='BG36_MagicItem_407',SUMMON_REPLACEMENT='BG36_MagicItem_410';
const MAMA_BEAR_STICKER='BG35_MagicItem_871';
const combatTrinketAmounts = {
  BG32_MagicItem_862: { literal: [2, 2] },
  BG32_MagicItem_862t: { slots: [1, 2] },
  BG35_MagicItem_431t: { slots: [3, 5] },
  BG35_MagicItem_922: { slots: [1] },
  BG30_MagicItem_989: { literal: [3] },
  BG30_MagicItem_989t: { slots: [1] },
};
function selectedCombatTrinketPair(source, cards) {
  const selected = cards?.cardsSource;
  const rule = combatTrinketAmounts[source.cardId];
  if (!rule || selected?.immutable !== true || selected.sha256 !== SOURCE) return undefined;
  if (source.silenced === true || source.dormant === true) return null;
  const fixed = _modDataCardCatalog.records[source.cardId];
  const card = cards.getCard(source.cardId, false);
  const pair = rule.literal ?? rule.slots.map(slot => source['scriptDataNum' + slot]);
  if (card?.dbfId !== fixed.identity.dbfId || card.text !== fixed.printed.templateText ||
      !pair.every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw Object.assign(Error('unknown-current-combat-input:trinket-current-amount:' + source.cardId), { sdkBoundary: true });
  }
  return pair;
}

function installCurrentTrinketAmounts(simDir, stats) {
  const trinket = file => require(path.join(simDir, 'dist/cards/impl/trinket', file + '.js'));
  const { UnholySanctum } = trinket('unholy-sanctum');
  const { ThornspikePauldron } = trinket('thornspike-pauldron');
  const { ArtisanalUrn } = trinket('artisanal-urn');
  const { TideRaiserPortrait } = trinket('tide-raiser-portrait');
  const nativeSanctum = UnholySanctum.onDeathrattleTriggered;
  const nativePauldron = ThornspikePauldron.onDeathrattleTriggered;
  const nativeUrn = ArtisanalUrn.startOfCombat;
  const nativePortrait = TideRaiserPortrait.afterTavernSpellCast;
  UnholySanctum.onDeathrattleTriggered = function(source, input) {
    const pair = selectedCombatTrinketPair(source, input.gameState.allCards);
    if (pair === undefined) return nativeSanctum.call(this, source, input);
    if (!pair) return;
    const modify = stats.modifyStats;
    stats.modifyStats = (target, origin, attack, health, ...rest) => {
      if (origin !== source) return modify(target, origin, attack, health, ...rest);
      stats.modifyStats = modify;
      return modify(target, origin, ...pair, ...rest);
    };
    try {
      return nativeSanctum.call(this, source, input);
    } finally {
      stats.modifyStats = modify;
    }
  };
  ThornspikePauldron.onDeathrattleTriggered = function(source, input) {
    const pair = selectedCombatTrinketPair(source, input.gameState.allCards);
    if (pair === undefined) return nativePauldron.call(this, source, input);
    if (!pair) return;
    const info = input.boardWithDeadEntityHero.globalInfo;
    info.BloodGemAttackBonus += pair[0];
    info.BloodGemHealthBonus += pair[1];
  };
  ArtisanalUrn.startOfCombat = function(source, input) {
    const pair = selectedCombatTrinketPair(source, input.gameState.allCards);
    if (pair === undefined) return nativeUrn.call(this, source, input);
    if (!pair) return false;
    const info = input.playerEntity.globalInfo;
    info.UndeadAttackBonus = (info.UndeadAttackBonus ?? 0) + pair[0];
    return { hasTriggered: true, shouldRecomputeCurrentAttacker: false };
  };
  TideRaiserPortrait.afterTavernSpellCast = function(source, input) {
    const cards = input.gameState.allCards;
    if (cards?.cardsSource?.immutable === true && cards.cardsSource.sha256 === SOURCE && input.gameState.phase === 'recruit') return;
    const pair = selectedCombatTrinketPair(source, cards);
    if (pair === undefined) return nativePortrait.call(this, source, input);
    // A known zero is spent. The old callback treats it as a fresh allowance.
    if (pair?.[0] > 0) return nativePortrait.call(this, source, input);
  };
  TideRaiserPortrait.startOfCombatTiming = 'pre-combat';
  TideRaiserPortrait.startOfCombat = function(source, input) {
    const cards = input.gameState.allCards;
    if (cards?.cardsSource?.immutable !== true || cards.cardsSource.sha256 !== SOURCE ||
        source.silenced === true || source.dormant === true) return false;
    // The whole battle is simulated from its opening. Refill exactly once here
    // so previous combat's spent charges never influence a new battle.
    source.scriptDataNum1 = source.scriptDataNum2 ??
      _modDataCardCatalog.records.BG35_MagicItem_922.printed.scriptSlots[1];
    return false;
  };
}
const balanceDefinitions=new Map(require('../../data/sources/balance-37.0.2-256589.json').cards.map(row=>[row.definition.cardId,row.definition]));
function balanceDefinition(cards,cardId){
  const definition=balanceDefinitions.get(cardId),card=cards?.getCard(cardId,false),selected=cards?.cardsSource;
  return selected?.immutable===true&&selected.sha256===SOURCE&&definition&&card?.id===cardId
    &&card.dbfId===definition.dbfId&&card.text===definition.tags.CARDTEXT?definition:null;
}
function assertMamaBearStickerSource(source,cards,side='playerBoard'){
  if(source?.cardId!==MAMA_BEAR_STICKER||source.silenced===true||source.dormant===true)return null;
  const fixed=_modDataCardCatalog.records[MAMA_BEAR_STICKER],card=cards.getCard(source.cardId,false),
    pair=[source.scriptDataNum1,source.scriptDataNum2],text=fixed.printed.templateText,
    rendered=text.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
  if(card?.dbfId!==fixed.identity.dbfId||card.type!=='Battleground_trinket'||card.set!=='Battlegrounds'||card.text!==text
    ||!fixed.printed.scriptSlots.every((n,i)=>(card.scriptNums?.[i]??null)===n)
    ||!Number.isSafeInteger(source.entityId)||source.entityId<=0||!pair.every(n=>Number.isSafeInteger(n)&&n>=0)
    ||[3,4,5,6].some(n=>source['scriptDataNum'+n]!=null&&source['scriptDataNum'+n]!==0)
    ||source.cardText!=null&&source.cardText!==text&&source.cardText!==rendered)
    throw Object.assign(Error(`unknown-current-combat-input:${side}:${source.entityId}:mama-bear-sticker-current-pair`),
      {sdkBoundary:true,sourceEntityId:source.entityId,sourceCardId:source.cardId});
  return pair;
}
function assertTrinketReplacementSource(source,cards,side,cardId,limit,rule){
  if(source?.cardId!==cardId)return null;
  const card=cards.getCard(source.cardId,false),fixed=_modDataCardCatalog.records[cardId],
    remaining=source.scriptDataNum1,threshold=source.scriptDataNum2,
    reject=field=>{throw Object.assign(Error(`unknown-current-combat-input:${side}:${source.entityId}:${rule}-${field}`),
      {sdkBoundary:true,sourceEntityId:source.entityId,sourceCardId:source.cardId});};
  if(card?.dbfId!==fixed.identity.dbfId||card.type!=='Battleground_trinket'||card.set!=='Battlegrounds'
    ||card.text!==fixed.printed.templateText||!fixed.printed.scriptSlots.every((n,i)=>(card.scriptNums?.[i]??null)===n)
    ||!Number.isSafeInteger(source.entityId)||source.entityId<=0)return reject('current-source');
  if(!Number.isSafeInteger(remaining)||remaining<1||remaining>limit||threshold!==limit)return reject('current-counter');
  return {remaining,threshold};
}
function assertAttackReplacementSource(source,cards,side='playerBoard'){
  const current=balanceDefinition(cards,ATTACK_REPLACEMENT);
  return assertTrinketReplacementSource(source,cards,side,ATTACK_REPLACEMENT,current?.tags.TAG_SCRIPT_DATA_NUM_2??13,'dragon-staff');
}
function assertSummonReplacementSource(source,cards,side='playerBoard'){
  return assertTrinketReplacementSource(source,cards,side,SUMMON_REPLACEMENT,25,'soul-siphon');
}
const hasBattleScars=e=>e.enchantments?.some(m=>battleScarsIds.has(m.cardId));
const battleScarsMark=(entity,binding)=>entity.enchantments?.find(m=>m.cardId===binding.enchantmentCardId
  &&(binding.enchantmentEntityId!=null?(m.entityId??m.id)===binding.enchantmentEntityId:m.projectionAttachmentKey===binding.attachmentProjectionKey));
function syncCombatBattleScars(entity,hero){
  const marker=hero.currentCombatBattleScars;
  if(!marker||!hasBattleScars(entity)||entity.silenced===true||entity.dormant===true||entity.definitelyDead||entity.health<=0)return;
  const inherited=entity.currentCombatBattleScarsBinding,
    binding=marker.sources.find(s=>s.carrierEntityId===entity.entityId&&s.carrierCardId===entity.cardId)
      ??marker.sources.find(s=>inherited&&s.carrierCardId===entity.cardId&&[
        'carrierEntityId','carrierCardId','enchantmentEntityId','enchantmentCardId','attachmentProjectionKey','multiplier','counterBefore'
      ].every(k=>s[k]===inherited[k])),mark=binding&&battleScarsMark(entity,binding);
  if(!binding||!mark){marker.unknown.push('combat-generated-battle-scars-host-unmodeled:'+entity.entityId);return;}
  const counter=mark.tagScriptDataNum2,after=hero.globalInfo.BattlecriesTriggeredThisGame;
  if(!Number.isSafeInteger(after)||!Number.isSafeInteger(counter)||counter<0||counter>after){
    marker.unknown.push('combat-battle-scars-attachment-counter-unobserved:'+entity.entityId);return;
  }
  if(counter===after)return;
  const layer={board:[{id:entity.entityId,cardId:entity.cardId,tags:{ATK:entity.attack,HEALTH:entity.maxHealth},enchantments:[mark]}],
    globalInfo:{BattlecriesTriggeredThisGame:counter},transitionEvents:[]};
  require('../../brain/battlecry-history-model').projectBattleScars(layer,{sourceEntityId:entity.entityId,count:after-counter,globalBefore:counter,
    sources:[{...binding,carrierEntityId:entity.entityId,counterBefore:counter}]});
  const gain=layer.transitionEvents[0],updated=layer.board[0].enchantments[0];
  entity.attack+=gain.attack;entity.maxAttack+=gain.attack;entity.health+=gain.health;entity.maxHealth+=gain.health;
  entity.enchantments=entity.enchantments.map(m=>m===mark?updated:m);
}
function currentCombatScarsScope(hero,gameState){
  const selected=gameState?.allCards?.cardsSource;
  return gameState?.phase!=='recruit'&&selected?.immutable===true&&selected.sha256===SOURCE&&hero.currentCombatBattleScars
    &&[gameState.gameState?.player?.player,gameState.gameState?.opponent?.player].includes(hero);
}
function prepareBattleScarsSide(side,cards,key){
  if(Object.hasOwn(side.player,'currentCombatBattleScars'))return;
  const sources=[],before=side.player.battleScarsObservedGlobalBefore,
    reject=entity=>{throw Error('unknown-current-combat-input:'+key+':'+entity.entityId+':battle-scars-source-or-global');};
  let modeled=false;
  for(const entity of side.board){
    if(!hasBattleScars(entity)||entity.silenced===true||entity.dormant===true)continue;
    const observation=entity.battleScarsObservation,prebound=entity.currentCombatBattleScarsBinding;
    if(entity.silenced!==false||entity.dormant!==false)return reject(entity);
    let binding;
    if(prebound){
      const mark=battleScarsMark(entity,prebound),owner=side.player.handSelfCounterOwner;
      if(prebound.carrierEntityId!==entity.entityId||prebound.carrierCardId!==entity.cardId
        ||!Number.isSafeInteger(owner)||owner<=0||entity.controller!==owner
        ||!mark||mark.tagScriptDataNum2!==prebound.counterBefore)return reject(entity);
      binding=prebound;modeled=true;
    }else{
      if(!observation||observation.id!==entity.entityId||observation.cardId!==entity.cardId)return reject(entity);
      binding=require('../../brain/spell-siphon').currentBattleScars({...observation,enchantments:entity.enchantments},
        observation.tags.CONTROLLER,id=>cards.getCard(id,false));
    }
    if(!binding||!Number.isSafeInteger(before)||before<0||binding.counterBefore!==before)return reject(entity);
    entity.currentCombatBattleScarsBinding=structuredClone(binding);sources.push(structuredClone(binding));
  }
  side.player.currentCombatBattleScars=sources.length?{globalBefore:before,globalAfter:before,delta:0,sources,sdkDispatches:[],unknown:[],
    scope:modeled?'source-bound-modeled-and-observed-recruit-attached-hosts-only':'observed-recruit-attached-hosts-only',actualGainConfirmed:false}:null;
}
function assertBattleScarsSide(side,key){
  for(const entity of side.board)if(hasBattleScars(entity)&&entity.silenced!==true&&entity.dormant!==true
    &&(!entity.currentCombatBattleScarsBinding||!side.player.currentCombatBattleScars))
    throw Error('unknown-current-combat-input:'+key+':'+entity.entityId+':battle-scars-binding');
}
function currentCyclistPair(source,cards,{ability=true}={}){
  if(ability&&(source.silenced===true||source.dormant===true))return null;
  const c=cards.getCard(source.cardId,false),f=_modDataCardCatalog.records[source.cardId],pair=[source.scriptDataNum2,source.scriptDataNum4],
    tags=Object.fromEntries(Array.from({length:6},(_,i)=>['TAG_SCRIPT_DATA_NUM_'+(i+1),source['scriptDataNum'+(i+1)]]));
  if(ability&&(source.silenced!==false||source.dormant!==false)||!pair.every(n=>Number.isSafeInteger(n)&&n>=0)
    ||c?.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==f.printed.templateText
    ||!f.printed.scriptSlots.every((v,i)=>(c.scriptNums?.[i]??null)===v)
    ||!require('../../brain/played-resource-growth').qualityTextMatches(source.cardId,source.cardText,tags))
    throw Error('unknown-current-combat-input:showy-cyclist:'+source.entityId);
  return pair;
}
function assertCurrentStatSource(source,cards){
  if(cyclistIds.has(source?.cardId))return currentCyclistPair(source,cards);
  if(mrrgltonIds.has(source?.cardId)){
    if(source.silenced===true||source.dormant===true)return null;
    const c=cards.getCard(source.cardId,false),f=_modDataCardCatalog.records[source.cardId],value=source.scriptDataNum1;
    if(source.silenced!==false||source.dormant!==false||!Number.isSafeInteger(value)||value<0
      ||source.nativeBattlecryObservation?.schema==='current-mrrglton-parameters/v1'&&source.nativeBattlecryObservation.parameterCurrent!==true
      ||c?.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==f.printed.templateText
      ||!f.printed.scriptSlots.every((v,i)=>(c.scriptNums?.[i]??null)===v)
      ||source.cardText!=null&&!require('../../data/guide-rule-text').exactVariants(c.text,{TAG_SCRIPT_DATA_NUM_1:value}).includes(source.cardText))
      throw Error('unknown-current-combat-input:mrrglton:'+source.entityId);
    return source.cardId.startsWith('BG35_140')?[value,0]:[0,value];
  }
  if(!currentStatIds.has(source?.cardId)&&!murculesIds.has(source?.cardId))return null;
  if(source.silenced===true||source.dormant===true)return null;
  const reject=()=>{throw Error('unknown-current-combat-input:'+(murculesIds.has(source.cardId)?'murcules':'caretaker')+':'+source.entityId);},
    f=_modDataCardCatalog.records[source.cardId],c=cards.getCard(source.cardId,false),
    pair=[source.scriptDataNum1,source.scriptDataNum2],integer=n=>Number.isSafeInteger(n)&&n>=0,
    plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
  if(source.silenced!==false||source.dormant!==false||!pair.every(integer)
    ||!Number.isSafeInteger(source.entityId)||source.entityId<=0||!Number.isFinite(source.health)
    ||c?.id!==source.cardId||c.dbfId!==f.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
    ||c.text!==f.printed.templateText||!f.printed.scriptSlots.every((v,i)=>(c.scriptNums?.[i]??null)===v)
    ||[3,4,5,6].some(n=>source['scriptDataNum'+n]!=null&&source['scriptDataNum'+n]!==0)
    ||source.cardText!=null&&!require('../../data/guide-rule-text').exactVariants(c.text,
      {TAG_SCRIPT_DATA_NUM_1:pair[0],TAG_SCRIPT_DATA_NUM_2:pair[1]}).some(t=>plain(t)===plain(source.cardText)))return reject();
  return pair;
}
const hooks = {
  'amber-guardian': ['AmberGuardian', 'startOfCombat', ['BG24_500', 'BG24_500_G']],
  'scarlet-skull': ['ScarletSkull', 'deathrattleEffect', ['BG25_022', 'BG25_022_G']],
  'very-hungry-winterfinner': ['VeryHungryWinterfinner', 'onDamaged', [...winterfinnerIds]],
  'diremuck-forager': ['DiremuckForager', 'startOfCombat', ['BG27_556', 'BG27_556_G']],
  'expert-aviator': ['ExpertAviator', 'rally', ['BG34_140', 'BG34_140_G']],
  'stalwart-kodo': ['StalwartKodo', 'afterOtherSpawned', ['BG34_322', 'BG34_322_G']],
  'humming-bird': ['HummingBird', 'startOfCombat', ['BG26_805', 'BG26_805_G']],
  'boom-in-a-box': ['BoomInABox', 'startOfCombat', ['BG36_620', 'BG36_620_G']],
  'choral-mrrrglr': ['ChoralMrrrglr', 'startOfCombat', ['BG26_354', 'BG26_354_G']],
  'costume-enthusiast': ['CostumeEnthusiast', 'startOfCombat', ['BG34_142', 'BG34_142_G']],
  'flighty-scout': ['FlightyScout', 'startOfCombat', ['BG32_330', 'BG32_330_G']],
  'sinodorei-straight-shot': ['SindoreiStraightShot', 'rally', ['BG25_016', 'BG25_016_G']],
  'banana-slamma': ['BananaSlamma', 'afterOtherSpawned', ['BG26_802', 'BG26_802_G']],
  'glim-guardian': ['GlimGuardian', 'rally', ['BG29_888', 'BG29_888_G']],
  'heroic-underdog': ['HeroicUnderdog', 'rally', ['BG34_604', 'BG34_604_G']],
  'wildfire-elemental': ['WildfireElemental', 'onMinionKilled', ['BGS_126', 'TB_BaconUps_166']],
  'blue-whelp': ['BlueWhelp', 'rally', ['BG33_924', 'BG33_924_G']],
  'drifting-sacrifice': ['DriftingSacrifice', 'deathrattleEffect', ['BG36_113', 'BG36_113_G']],
  'flittering-bat': ['FlitteringBat', 'rally', ['BG36_200', 'BG36_200_G']],
  'crimson-vindicator': ['CrimsonVindicator', 'rally', ['BG36_241', 'BG36_241_G'], 'solo'],
  'runic-arcanist': ['RunicArcanist', 'startOfCombat', ['BG36_245', 'BG36_245_G'], 'solo'],
  'heroic-broodmother': ['HeroicBroodmother', 'startOfCombat', ['BG36_849', 'BG36_849_G'], 'solo'],
  'electric-synthesizer': ['ElectricSynthesizer', 'startOfCombat', ['BG26_963', 'BG26_963_G'], 'solo'],
  'obisidian-ravager': ['ObsidianRavager', 'rally', ['BG27_017', 'BG27_017_G'], 'solo'],
  // DIRECTOR-D05: current fixed SDK 1.1.773/3.0.218 only.
  'monstrous-macaw': ['MonstrousMacaw', 'rally', ['BGS_078', 'TB_BaconUps_135']],
};
const common = {
  'amber-guardian': '8be9b2e7c06920815c51e8c77257178f15193ce96f272103befe1d1f9757ef60',
  'scarlet-skull': '5e56703b7fd4d3f2c691fd7f1ab87e2e51bc468fc3858450cf915e1ffb2aa542',
  'very-hungry-winterfinner': '45e48b8dc02175c36db2d5ce1b703a53820baa827ea1d87b0376808dc5e2c35c',
  'stalwart-kodo': '4ceaea3d27a0c92832752cda68e47aab424db78be455dada762942aeb19b7ada',
};
const combinations = {
  '1.1.755/3.0.211': { ...common,
    'diremuck-forager': 'ef00a3cc735506e49f431b3ba552f5abe41efbfe2a7437d7a9d0234812a93df6',
    'expert-aviator': '8b9fb6164127d7dfaa010d85de73cbcfde307d631fdd33ec89dd8e299d1e6b3e' },
  '1.1.773/3.0.218': { ...common,
    'diremuck-forager': '01e5869cbc6212428b4f3683b228c981fb7aedf2c1624f65858596a104033d4a',
    'expert-aviator': 'a10fdff9e8416c2f99e166748a50557f7c9c97fe62c658e0255a20b5d96fda70',
    'humming-bird': 'cc3362a8feda3b47be8b513d1fa2da1d81134c6e8d5dabb62a4534784c68362b',
    'boom-in-a-box': '893c5e824463ebc088746c140b16499cc5df702f3a37a4aaf88cf96a3ae7108d',
    'choral-mrrrglr': '6a1475cc1c7b4087a9fca66b1a3c5a612d7bd578ef10450c0ca68b42741c8224',
    'costume-enthusiast': '4b4e6c1afe5dcdef4fb852ab81660370b1b25598536103f0b0bc1a66009e7b7d',
    'flighty-scout': 'ca726c7efde6b5d4dee039def729e23b407b4f7512582401c284cbcb58078b12',
    'sinodorei-straight-shot': '2b2f95c7fb8a093b2c60ac4d65fc00041bf9041ebaac94498e7dc9953471f312',
    'banana-slamma': 'be4b2ef644ec83c14c49c547c0690ec844c981aa87d12821d0c586526a78ed51',
    'glim-guardian': 'a2fcc5b9c7c036482906231e020d7690cb75af056495f1fda21295702061b9be',
    'heroic-underdog': '5590d3c4d4958aad829d366e42d6aded3e208294e16bfdc77f1d6d95af53f365',
    'wildfire-elemental': '56739d0b36f5dce27162a90bace34ecb2a3e1b31d4e3df75791d154aa8500932',
    'blue-whelp': 'f4eabf2dcc887203dec1464d0cbf3e00413db7e6cd3ef1d26defbc29651f1a8e',
    'drifting-sacrifice': '518dce3f33d33831c0789ecd2de4f038ca6b3721a1d57c24a46b7e25c23eab1e',
    'flittering-bat': 'a2ea21cd37ddd5b56f60450fbf3a8cc4498f8f3566a540680ba1705a0ec96a95',
    'crimson-vindicator': 'a3df10071cbe8b595e0cda4b81c23f8186edb9dd10d9d86a922d50b925fef565',
    'runic-arcanist': 'd5347332d7b8f8c41d4f6c5662661a613bf07f518ce2614d04050d02ffb5ae7a',
    'heroic-broodmother': '11390fb8bc075228ac696f54ee1edfce5dde3f2a49cdc199aecc6746411df925',
    'electric-synthesizer': '0144ce670e60abdf044359b1df0ac4ac6147958ec73250055653542b2094df35',
    'obisidian-ravager': '027403f75ad106f51bb54d33e0e5f2bf0468a72227ef0c55b8b6e36cf11e866f',
    'bassgill': '0ac42bb0a6db1943a72a6656097e577fb8aac8e9ab6ffc6878e3345cba50559f',
    'timewarped-bassgill':'3fe1e9e18426870aa57771bb26eba8b9c19e826849160be953b18c0e29d8bb76',
    'monstrous-macaw': '63f5e6c118783c3b7fe82945d9d784a4b3edb41968e7d560cfebad910d6d8edd',
    'exceptionnal-caretaker':'756aa1fa8e4703f8d90a2bb7a0ebf027a9054fddf8c7a7d1569435c44c86bce7',
    'silver-handed-recruit':'08bfa31bf728839c08c9e21ec28fc234b018de1930f8b83634c8a47173e81db6',
    'forest-rover':'db0cb15f7fe2423e62f74f5b490d3639e71d06113b1c6e62ead8caf775f82298',
    'runed-progenitor':'a25a7e4ac9ba87582a67ddbe003fea7eccdd05c2c1420e188f6e1a31c0c5ac0b',
    'timewarped-nest-swarmer':'6563f7bcbb95640e5a2675afcb4ccbeb4a9e100f9fcb0c68818cf8a2505d8dc9',
    'mama-mrrglton':'eb33aba5146b5d6e5a259e530ee1761293e9d4c347a498f3ee48d49d5a6f2727',
    'papa-mrrglton':'50d4b4a74af92ec4a8ead769c225148081d940d8aa6ac03986bcaf3bf25936e1',
    'showy-cyclist':'ffe09715dc930cd2025199fc44564e068366959db6dd1b65f7b73401e5eac7ba',
    'abyssal-bruiser':'2ae17a905dde7394e18248d0344c40e5e06fdf8ffebe684d5c0186bcd3b9787c',
    'bellowing-tyrant':'36f356176b1ef9fa5186b28ea11e0ef103173b3d86881c2627e1d0e98522c5e0',
    'falling-sky-golem':'b938cd03a5257ed4047f747abbcdbd17be6b9d4cb11796cf6f2318567dfcfdf6',
    'maritime-extortionist':'c5483c11a26f25c5a89898c2563441bffdd34e8b987dd643276629fe870a73fe',
    'dark-paradox':'ebcdf1d66ab3f9f0df5a7711b50032d4b7e144b3d1d92e022d85b0d13bf452eb',
    'spellbound-soul':'5bc144ea84103482fc1c48a30642b3bc0cf3a21babd61e4d7c7e4ed86f003a32',
    'flourishing-frostling':'5c6e9cb617bab5419f9496926e579fc0022145fa5879b1c09a70bfa4741a5342',
    'malorne':'c29c244009031565c5c2a7b088c5e04c1ebc33e2f48c9003ac7c6eb78fa6a1b6',
    'reckless-cliffdiver':'27e2ade5e1f0b45cd810d8a68828b05cd205ac839e1b9476e6c5b8655be38970',
    'myrmidon-sticker':'01c9d36c8f94ac0b95cfaeeea1d19d89375907d0feaf7487a10e78ab808bdf8d',
    // addImpliedMechanics: printed IMMUNE_WHEN_ATTACK_IDS (BG24_004/_G).
    'implied-mechanics': '6672ac50916300d70dbe471f79a893ab8d0dd53fa6a6c54914f65af84aeb951f' },
};
function recordHistorySelfGlobalGrowth(entity,input,before){
 const history=_reqDataHistorySelfScaling(),key=history.handCounterKey(entity.cardId),
  values=input.values.filter(value=>value.type===key);
 if(!values.length)return;
 let count=values[0].oldValue,chain=true;
 for(const value of values){if(value.oldValue!==count)chain=false;count=value.newValue;}
 const layer=history.recordExecutedIncrement(entity,{globalKey:key,owner:input.hero.handSelfCounterOwner??null,
  oldCount:chain?values[0].oldValue:null,newCount:count,pair:history.currentPair(entity,input.gameState.allCards),
  attack:entity.attack-before.attack,health:entity.maxHealth-before.health,eventType:'native-global-info-updated'});
 if(layer)Object.defineProperty(entity,'currentHistorySelfScalingLayer',{configurable:true,enumerable:true,value:layer});
}
function recordHistorySelfSpawnIncrement(entity,input,before,eventType){
 const history=_reqDataHistorySelfScaling(),key=history.handCounterKey(entity.cardId),count=input.hero.globalInfo[key],
  layer=history.recordExecutedIncrement(entity,{globalKey:key,owner:input.hero.handSelfCounterOwner??null,
   oldCount:count-1,newCount:count,pair:history.currentPair(entity,input.gameState.allCards),
   attack:entity.attack-before.attack,health:entity.maxHealth-before.health,eventType});
 if(layer)Object.defineProperty(entity,'currentHistorySelfScalingLayer',{configurable:true,enumerable:true,value:layer});
}
function currentHistorySelfLayer(entity,hero,cards){
 const history=_reqDataHistorySelfScaling(),layer=history.boundLayer(entity,{includeStripped:true});
 if(!layer||layer.owner!==hero.handSelfCounterOwner||hero.handSelfCounterKnowledge?.[layer.globalKey]==null
  ||hero.globalInfo[layer.globalKey]!==layer.count)return null;
 const pair=history.currentPair(entity,cards);
 if(!pair?.every((value,i)=>value===layer.pair[i]))return null;
 if(layer.globalKey==='FrostlingBonus'&&(hero.handSelfCounterKnowledge.ElementalAttackBuff==null
  ||hero.handSelfCounterKnowledge.ElementalHealthBuff==null||hero.globalInfo.ElementalAttackBuff!==0||hero.globalInfo.ElementalHealthBuff!==0))return null;
 return layer;
}
function recordHistorySelfReapplication(entity,input,before){
 const history=_reqDataHistorySelfScaling(),key=history.handCounterKey(entity.cardId),
  layer=history.recordLayerApplication(entity,{owner:input.hero.handSelfCounterOwner??null,count:input.hero.globalInfo[key],
   pair:history.currentPair(entity,input.gameState.allCards),attack:entity.attack-before.attack,health:entity.maxHealth-before.health,
   applyAttackAuras:input.applyAttackAuras,applyHealthAuras:input.applyHealthAuras});
 if(layer)Object.defineProperty(entity,'currentHistorySelfScalingLayer',{configurable:true,enumerable:true,value:layer});
}
function setCurrentTotalStats({stats,auraHelpers},target,attack,health,board,hero,gameState){
 const apply=auraHelpers.applyAurasToSelf,remove=auraHelpers.removeAurasFromSelf;
 // Exact current-total assignments retain existing layers and keyword state.
 // The original setter still owns null axes and assigned-health healing.
 auraHelpers.applyAurasToSelf=(entity,...args)=>entity===target?undefined:apply.call(auraHelpers,entity,...args);
 auraHelpers.removeAurasFromSelf=(entity,...args)=>entity===target?undefined:remove.call(auraHelpers,entity,...args);
 try{return stats.setEntityStats(target,attack,health,board,hero,gameState,false,false);}
 finally{auraHelpers.applyAurasToSelf=apply;auraHelpers.removeAurasFromSelf=remove;}
}
function installCurrentDeathScope(simDir){
 const file=path.join(simDir,'dist/simulation/deathrattle-orchestration.js'),bytes=fs.readFileSync(file);
 if(crypto.createHash('sha256').update(bytes).digest('hex')!=='0391b5f38240fd61ea1d33e3ec7d78b31013464af203ab5182f249c7d50e0089')return;
 const Module=_modModule,compiled=new Module(file,module),hooks=require(file),
  original=hooks.orchestrateMinionDeathEffects,
  start='    (0, deity_1.beginAfterAwakenPhase)(deathrattleInput.gameState);',
  cleanup=[
   '    if (_deathEffectsDepth === 1) {',
   '        deathrattleInput.gameState.sharedState.deathPhaseSpawnIds.clear();',
   '        deathrattleInput.gameState.sharedState.sweepClosedSpawnIds.clear();',
   '    }',
   '    _deathEffectsDepth--;'
  ].join('\n'),
  text=bytes.toString('utf8').replace(/\r\n/g,'\n'),
  dagger='BG24_Reward_113',fixed=_modDataCardCatalog.records[dagger],
  [{attack,health}]=_reqDataBattlegroundQuestRewardCombat().RULES[dagger].effects,
  {hasValidDeathrattle}=require(path.join(simDir,'dist/simulation/deathrattle-utils.js'));
 // The recruit planner unwinds native RNG calls to enumerate their choices.
 // Release each abandoned death frame so independent branches start at depth zero.
 compiled.filename=file;
 compiled.paths=Module._nodeModulePaths(path.dirname(file));
 compiled._compile(text.replace(start,'    try {\n'+start)
  .replace(cleanup,'    } finally {\n'+cleanup+'\n    }')
  .replace(/    if \(\(_a = deadEntityPlayerState\.player\.questRewards\).*?"BG24_Reward_113"\)\) \{[\s\S]*?\n    \}/,
   '    (0, exports.applyCurrentRitualDagger)(deadEntity, deadEntityPlayerState.player, gameState);'),file);
 compiled.exports.applyCurrentRitualDagger=function(dead,hero,state){
  if(state.phase==='recruit'||!hero.questRewardEntities?.some(e=>e.cardId===dagger)
   ||dead.silenced||dead.dormant||!hasValidDeathrattle(dead,hero,state))return;
  const self=state.allCards.getCard(dagger,false);
  if(self?.dbfId!==fixed.identity.dbfId||self.text!==fixed.printed.templateText)return;
  const record=state.sharedState.deaths.findLast(e=>e.entityId===dead.entityId&&e.friendly===dead.friendly);
  if(!record)return;
  for(const reward of hero.questRewardEntities){
   if(reward.cardId!==dagger)continue;
   record.attack+=attack.value;
   record.health+=health.value;
   record.maxAttack+=attack.value;
   record.maxHealth+=health.value;
   state.recordRitualDagger?.(hero,dead,reward,attack.value,health.value);
  }
 };
 hooks.orchestrateMinionDeathEffects=function(input,...args){
  const state=input.gameState,selected=state.allCards?.cardsSource;
  const current=selected?.immutable===true&&selected.sha256===SOURCE;
  const patched=current&&(state.phase==='recruit'||[state.gameState.player.player,state.gameState.opponent.player].some(hero=>
   hero.questRewardEntities?.some(e=>e.cardId===dagger)));
  const implementation=patched?compiled.exports.orchestrateMinionDeathEffects:original;
  return implementation.call(this,input,...args);
 };
}
function installSoloDeathrattleActivity(simDir){
 const file=path.join(simDir,'dist/simulation/deathrattle-spawns.js'),bytes=fs.readFileSync(file);
 if(crypto.createHash('sha256').update(bytes).digest('hex')!=='f56a892d544578ce61340833c2272323152cb3553f6342c2312cc5f0efdfb4c4')return;
 const compiled=new _modModule(file,module),spawns=require(file),originalSpawn=spawns.spawnEntitiesFromDeathrattle,
  validity=require(path.join(simDir,'dist/simulation/deathrattle-utils.js')),originalValid=validity.hasValidDeathrattle;
 const silenced=(entity,state)=>entity?.silenced===true&&state?.cardsData?.currentBattlegroundMode==='solo'
  &&state.allCards?.cardsSource?.immutable===true&&state.allCards.cardsSource.sha256===SOURCE;
 compiled.filename=file;
 compiled.paths=_modModule._nodeModulePaths(path.dirname(file));
 // The native dispatcher sees printed cards as well as already-applied effects.
 // Skip the body and keep the current attached Deathrattles in native order.
 compiled._compile(bytes.toString('utf8').replace('    for (const card of cards) {',
  '    for (const card of cards) {\n        if (card === deadEntity) continue;'),file);
 compiled.exports.spawnEntities=(...args)=>spawns.spawnEntities(...args);
 spawns.spawnEntitiesFromDeathrattle=function(entity,...args){
  const dispatch=silenced(entity,args.at(-1))?compiled.exports.spawnEntitiesFromDeathrattle:originalSpawn;
  return dispatch.call(this,entity,...args);
 };
 validity.hasValidDeathrattle=function(entity,hero,state){
  if(silenced(entity,state))return entity.enchantments?.some(mark=>validity.isValidDeathrattleEnchantment(mark.cardId))===true;
  return originalValid.call(this,entity,hero,state);
 };
}
function installCombatDeathAuraActivity(simDir) {
  const file = path.join(simDir, 'dist/simulation/deathrattle-effects.js');
  const bytes = fs.readFileSync(file);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== 'e53cde7026dad58f08d4eb58b883ec7b7eb0ba6be3aff817af52defb164090c3') return;
  const compiled = new _modModule(file, module);
  compiled.filename = file;
  compiled.paths = _modModule._nodeModulePaths(path.dirname(file));
  // Native per-death auras retain their order and side counters, but inactive
  // recipients do not apply their own printed stat layer.
  const check = 'board[i].cardId === "BG25_013" || board[i].cardId === "BG25_013_G"';
  compiled._compile(gateEternalKnightRecipients(bytes.toString('utf8')).replace('if (' + check + ')',
    'if ((' + check + ') && !board[i].silenced && !board[i].dormant)'), file);
  const effects = require(file);
  const original = effects.applyWheneverMinionDiesEffect;
  const knight = new Set(['BG25_008', 'BG25_008_G']);
  const aura = new Set(['BG25_013', 'BG25_013_G', ...knight]);
  const inactive = body => body.silenced === true || body.dormant === true;
  effects.applyWheneverMinionDiesEffect = function (dead, index, board, hero, enemies, enemyHero, state) {
    const cards = state.allCards?.cardsSource;
    const useCurrent = state.phase !== 'recruit' && state.cardsData?.currentBattlegroundMode === 'solo'
      && cards?.immutable === true && cards.sha256 === SOURCE;
    const needsActivity = useCurrent && (board.some(body => aura.has(body.cardId) && inactive(body))
      || knight.has(dead.cardId) && hero.hand.some(body => knight.has(body.cardId) && inactive(body)));
    const apply = needsActivity ? compiled.exports.applyWheneverMinionDiesEffect : original;
    return apply.apply(this, arguments);
  };
}
function installCombatAvengeDispatch(simDir){
 const file=path.join(simDir,'dist/simulation/avenge.js'),bytes=fs.readFileSync(file);
 if(crypto.createHash('sha256').update(bytes).digest('hex')!=='589c8ee14453eee7a5cd6eb0b6a1afcc86528cd18024265fd94e163e57f72642')return;
 const Module=_modModule,compiled=new Module(file,module),hooks=require(file),original=hooks.applyAvengeEffects,
  [{count}]=_reqDataBattlegroundQuestRewardCombat().RULES.BG33_Reward_004.effects;
 compiled.filename=file;
 compiled.paths=Module._nodeModulePaths(path.dirname(file));
 // Keep the native count, payout cadence and board order.
 compiled._compile(bytes.toString('utf8').replace('.filter((e) => !!e.avengeDefault && e.avengeCurrent <= 0)',
  '.filter((e) => !!e.avengeDefault && e.avengeCurrent <= 0 && e.silenced !== true && e.dormant !== true)')
  .replace('            case "BG28_Reward_504":', `
            case "BG33_Reward_004":
                if (gameState.phase !== "recruit") {
                    boardWithDeadEntityHero.globalInfo.FreeRefreshesGainedThisCombat += ${count.value};
                }
                break;
            case "BG28_Reward_504":`),file);
 hooks.applyAvengeEffects=function(dead,indexFromRight,board,hero,otherBoard,otherHero,state){
  const selected=state.allCards?.cardsSource,apply=selected?.immutable===true&&selected.sha256===SOURCE
   ?compiled.exports.applyAvengeEffects:original;
  return apply.apply(this,arguments);
 };
}
function installCurrentQuestAvengeThreshold(simDir){
 const {CardsData}=require(path.join(simDir,'dist/cards/cards-data.js'));
 const original=CardsData.prototype.avengeValue,{records}=_modDataCardCatalog,
  {RULES}=_reqDataBattlegroundQuestRewardCombat(),
  currentThresholds=new Map(['BG28_Reward_504','BG33_Reward_004'].map(id=>[id,RULES[id].triggers[0].threshold]));
 CardsData.prototype.avengeValue=function(id){
  const threshold=currentThresholds.get(id),selected=this.allCards.cardsSource;
  if(threshold!=null&&selected?.immutable===true&&selected.sha256===SOURCE){
   const fixed=records[id],card=this.allCards.getCard(id,false);
   if(card?.dbfId===fixed.identity.dbfId&&card.text===fixed.printed.templateText)return threshold;
  }
  return original.call(this,id);
 };
}
function installCurrentStaffOfOrigination(simDir){
 const file=path.join(simDir,'dist/cards/impl/quest-reward/staff-of-origination.js'),bytes=fs.readFileSync(file);
 if(crypto.createHash('sha256').update(bytes).digest('hex')!=='d26832d89443ca6315c8a5d364873a26bb4f0ce294ac2ddc4244c37a6cc88fed')return;
 const cardId='BG24_Reward_312',fixed=_modDataCardCatalog.records[cardId],
  [{attack,health}]=_reqDataBattlegroundQuestRewardCombat().RULES[cardId].effects,
  Module=_modModule,compiled=new Module(file,module),hook=require(file).StaffOfOrigination,original=hook.startOfCombat;
 compiled.filename=file;
 compiled.paths=Module._nodeModulePaths(path.dirname(file));
 compiled._compile(bytes.toString('utf8').replace('entity, trinket, 15, 15,',`entity, trinket, ${attack.value}, ${health.value},`),file);
 hook.startOfCombat=function(source,input){
  const cards=input.gameState?.allCards,selected=cards?.cardsSource,card=cards?.getCard(cardId,false),
   current=selected?.immutable===true&&selected.sha256===SOURCE&&card?.dbfId===fixed.identity.dbfId
    &&card.text===fixed.printed.templateText&&source===input.playerEntity&&source.questRewards?.includes(cardId);
  return (current?compiled.exports.StaffOfOrigination.startOfCombat:original).apply(this,arguments);
 };
}
function patchFallingSkyGolem(file,sourceHash){
  const hook=require(file).FallingSkyGolem,Module=_modModule,
    text=fs.readFileSync(file,'utf8')
      .replaceAll(/const mult = minion\.cardId === (?:"BG35_342_G"|card_ids_1\.CardIds\.FallingSkyGolem_BG35_342_G) \? 2 : 1;/g,
        'const mult = 1, [attackBonus, healthBonus] = module.currentHistorySelfPair(minion, input);')
      .replaceAll('4 * mult * n','attackBonus * n').replaceAll('2 * mult * n','healthBonus * n')
      .replaceAll('4 * mult','attackBonus').replaceAll('2 * mult','healthBonus')
      .replace('                minion.maxHealth = Math.max(minion.maxHealth, minion.health);','                minion.maxHealth += hp;')
      .replace('            minion.maxHealth = Math.max(minion.maxHealth, minion.health);','            minion.maxHealth += hp;'),
    compiled=new Module(file,module);
  compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
  compiled.currentHistorySelfPair=(source,input)=>{
    const pair=_reqDataHistorySelfScaling().currentPair(source,input.gameState.allCards);
    if(pair)return pair;
    if(!input.values&&zeroRecruitHistory(input,'DeathrattlesTriggeredThisGame'))return [0,0];
    throw Object.assign(Error('unknown-current-combat-input:falling-sky-golem:'+source.entityId),input.gameState?.phase==='recruit'?{sdkBoundary:true}:{});
  };
  compiled._compile(text,file);
  for(const method of ['onSpawned','stripAurasFromSelf','onGlobalInfoUpdated']){
    const original=hook[method];hook[method]=function(source,input){
      const selected=input.gameState?.allCards?.cardsSource;
      if(selected?.immutable!==true||selected.sha256!==sourceHash)return original.apply(this,arguments);
      if(method==='stripAurasFromSelf'&&zeroRecruitHistory(input,'DeathrattlesTriggeredThisGame'))return;
      // Stripping an old layer is cleanup, not a new active growth event.
      if(method!=='stripAurasFromSelf'&&(source.silenced===true||source.dormant===true))return;
      const before=method==='onGlobalInfoUpdated'||method==='onSpawned'?{attack:source.attack,health:source.maxHealth}:null,
        result=compiled.exports.FallingSkyGolem[method].apply(this,arguments);
      if(before){if(method==='onGlobalInfoUpdated')recordHistorySelfGlobalGrowth(source,input,before);
        else recordHistorySelfReapplication(source,input,before);}
      return result;
    };
  }
}

const season15GolemHash = '0198ecdc8616f8cd151b53c6fed0485367b34e71ef3c4f21f8f624761065ed0b';
const season15Golems = new WeakSet();
function installSeason15FallingSkyGolem({simDir,version,refVersion}){
  const sourceHash=require('../../data/season-card-data').seasonCardData(260747).catalog.sources['hsjson-260747'].sha256;
  const id='season15-falling-sky-golem';
  const file=path.join(simDir,'dist/cards/impl/minion/falling-sky-golem.js');
  if(version!=='2.1.5'||refVersion!=='3.0.223'||crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==season15GolemHash)
    return {id,installed:false,reason:'different-engine-hook'};
  const hook=require(file).FallingSkyGolem;
  if(!season15Golems.has(hook)){
    // 782 already dispatches the owner’s native history to their board and hand.
    patchFallingSkyGolem(file,sourceHash);
    season15Golems.add(hook);
  }
  return {id,installed:true,sourceSha256:sourceHash};
}
function install({ simDir, version, refVersion }) {
  const metadata = { id: ID, engine: version, reference: refVersion, sourceSha256: SOURCE };
  const hashes = combinations[version + '/' + refVersion], files = {};
  if (!hashes) return { ...metadata, installed: false, reason: 'different-engine-version' };
  // Validate the complete selected hook set before mutating any module export.
  // Older combinations keep their original six hooks; the extra current-combat
  // hooks only exist for 1.1.773/3.0.218.
  for (const name of Object.keys(hashes)) {
    const file = name === 'implied-mechanics'
      ? path.join(simDir, 'dist/utils.js')
      : path.join(simDir, 'dist/cards/impl', name==='myrmidon-sticker'?'trinket':'minion', name + '.js');
    if (!fs.existsSync(file) || crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== hashes[name])
      return { ...metadata, installed: false, reason: 'different-engine-hook' };
    files[name] = file;
  }
  const first = require(files['amber-guardian']).AmberGuardian;
  if (installed.has(first)) return installed.get(first);
  for (const [name, [exportName, method, cardIds, mode]] of Object.entries(hooks)) {
    if (!hashes[name]) continue;
    const hook = require(files[name])[exportName], original = hook[method],
      stats = name === 'very-hungry-winterfinner' ? require(path.join(simDir, 'dist/simulation/stats.js')) : null;
    if (name === 'heroic-broodmother') {
      const nativeRally = hook.rally;
      hook.rally = function(source, input) {
        const gs = input.gameState, selected = gs.allCards?.cardsSource;
        if (selected?.immutable === true && selected.sha256 === SOURCE && gs.cardsData?.currentBattlegroundMode === mode
          && (source.silenced === true || source.dormant === true))
          return { dmgDoneByAttacker: 0, dmgDoneByDefender: 0 };
        return nativeRally.apply(this, arguments);
      };
    }
    let currentHook = original;
    if (name === 'flighty-scout') {
      const file = files[name], compiled = new _modModule(file, module);
      compiled.filename = file;
      compiled.paths = _modModule._nodeModulePaths(path.dirname(file));
      // Later effects read the summoned copy's maximum stats as well.
      compiled._compile(fs.readFileSync(file, 'utf8').replace('copy.health = 2 * copy.health;',
        'copy.health = 2 * copy.health;\n            copy.maxAttack = copy.attack;\n            copy.maxHealth = copy.health;'), file);
      currentHook = compiled.exports[exportName][method];
    }
    if (name === 'blue-whelp' || name === 'drifting-sacrifice') {
      const file = files[name], compiled = new _modModule(file, module), text = fs.readFileSync(file, 'utf8');
      compiled.filename = file;
      compiled.paths = _modModule._nodeModulePaths(path.dirname(file));
      const patch = name === 'blue-whelp'
        ? text.replace('+= 1 * mult;', '+= minion.scriptDataNum1 ?? mult;')
        : text.replace(/(minion\.scriptDataNum[12]) \|\|/g, '$1 ??');
      compiled._compile(patch, file);
      const withObservedSlots = compiled.exports[exportName][method];
      currentHook = function(source, input) {
        const observed = source.currentCombatGrowthObservation;
        const axes = name === 'blue-whelp' ? 1 : 2;
        const bound = observed?.entityId === source.entityId && observed.cardId === source.cardId
          && observed.slots.slice(0, axes).every((slot, i) => Number.isSafeInteger(slot) && slot >= 0
            && source['scriptDataNum' + (i + 1)] === slot);
        // New native bodies can initialize a slot to 0 without observing it.
        // Use the original card's regular initialization for those bodies.
        return (bound ? withObservedSlots : original).call(this, source, input);
      };
    }
    hook[method] = function(source, input) {
      const selected = input.gameState?.allCards?.cardsSource,
        current = selected?.immutable === true && selected.sha256 === SOURCE && cardIds.includes(source.cardId)
          && (mode == null || input.gameState.cardsData?.currentBattlegroundMode === mode);
      if (current && (source.silenced === true || source.dormant === true)) {
        if (method === 'rally' || method === 'onMinionKilled') return { dmgDoneByAttacker: 0, dmgDoneByDefender: 0 };
        if (method === 'startOfCombat') return false;
        return;
      }
      const record = current && stats && input.gameState.recordCombatHandGrowth;
      if (record) {
        const modify = stats.modifyStats;
        let depth = 0;
        stats.modifyStats = function(target, origin, ...args) {
          const direct = depth === 0 && origin === source && input.hero.hand.includes(target);
          const beforeAttack = target.attack, beforeHealth = target.maxHealth;
          depth++;
          try {
            const result = modify.call(this, target, origin, ...args);
            if (direct) record({source, target, hero:input.hero,
              attack:target.attack-beforeAttack, health:target.maxHealth-beforeHealth});
            return result;
          } finally { depth--; }
        };
        try { return original.apply(this, arguments); } finally { stats.modifyStats = modify; }
      }
      // All stat formulas, targets, locks, queues and counters remain upstream.
      // Unknown activity/altered effects/generated state are not newly verified.
      return (current ? currentHook : original).apply(this, arguments);
    };
  }
  if(version==='1.1.773'&&refVersion==='3.0.218'){
    installCurrentDeathScope(simDir);
    installSoloDeathrattleActivity(simDir);
    installCombatDeathAuraActivity(simDir);
    installCurrentStaffOfOrigination(simDir);
    installCurrentQuestAvengeThreshold(simDir);
    require('./engine-recruit-keyword-adapter').installCombat(simDir,SOURCE);
    const deathrattles=require(path.join(simDir,'dist/simulation/deathrattle-effects')),
      originalDeathrattleMultiplier=deathrattles.computeDeathrattleMultiplier;
    deathrattles.computeDeathrattleMultiplier=function(board,...args){
      // Inactive repeat sources stay on the board but supply no aura.
      return originalDeathrattleMultiplier.call(this,board.filter(e=>e.silenced!==true&&e.dormant!==true),...args);
    };
    const bassgillFile=files.bassgill,Module=_modModule,
      bassgill=new Module(bassgillFile,module);
    bassgill.filename=bassgillFile;
    bassgill.paths=Module._nodeModulePaths(path.dirname(bassgillFile));
    // The lock belongs to the original hand minion. Release it only if none
    // of this source's candidates can land, including native summon copies.
    bassgill._compile(fs.readFileSync(bassgillFile,'utf8').replace(
      'for (const s of bassgillSpawns) {\n                    s.onCanceledSummon = () => (s.locked = false);',
      `let uncanceled = bassgillSpawns.length;
                for (const s of bassgillSpawns) {\n                    s.onCanceledSummon = () => { if (--uncanceled === 0) spawn.locked = false; };`
    ),bassgillFile);
    require(bassgillFile).Bassgill.deathrattleSpawn=bassgill.exports.Bassgill.deathrattleSpawn;
    const timewarpedBassgillFile=files['timewarped-bassgill'],timewarpedBassgill=new Module(timewarpedBassgillFile,module);
    timewarpedBassgill.filename=timewarpedBassgillFile;
    timewarpedBassgill.paths=Module._nodeModulePaths(path.dirname(timewarpedBassgillFile));
    timewarpedBassgill._compile(require('./engine-hand-summon-filter').timewarpedBassgillMinions(
      fs.readFileSync(timewarpedBassgillFile,'utf8')),timewarpedBassgillFile);
    require(timewarpedBassgillFile).TimewarpedBassgill.deathrattleSpawn=timewarpedBassgill.exports.TimewarpedBassgill.deathrattleSpawn;
    installCombatAvengeDispatch(simDir);
    require('./engine-beast-attack-adapter').install(simDir, SOURCE);
    const stats=require(path.join(simDir,'dist/simulation/stats'));
    installCurrentTrinketAmounts(simDir, stats);
    const {applyMysticEssence,installRandomHandSpellProducers,installLastTavernSpellDeathrattle,installMultiDiscoverBoundary}=require('./engine-hand-arrival-adapter'),
      {MysticEssence}=require(path.join(simDir,'dist/cards/impl/enchantments/mystic-essence')),
      originalMysticEssence=MysticEssence.deathrattleSpawnEnchantmentEffect;
    MysticEssence.deathrattleSpawnEnchantmentEffect=function(mark,source,input){
      const {phase,allCards,recruitMysticEssenceSources}=input.gameState;
      if(phase==='recruit'){
        if(!recruitMysticEssenceSources||!input.boardWithDeadEntityHero.friendly)
          return originalMysticEssence.apply(this,arguments);
        if(!recruitMysticEssenceSources.has(source.entityId))
          throw Object.assign(Error('recruit-death-mystic-essence-source-unobserved'),{sdkBoundary:true});
      }else if(allCards.cardsSource?.immutable!==true||allCards.cardsSource.sha256!==SOURCE)
        return originalMysticEssence.apply(this,arguments);
      // The fixed picker returns null. A known spell takes a slot and fires
      // arrival callbacks, while its individual card remains unobserved.
      return applyMysticEssence(simDir,source,input);
    };
    installRandomHandSpellProducers(simDir,SOURCE);
    installLastTavernSpellDeathrattle(simDir,SOURCE);
    installMultiDiscoverBoundary(simDir,SOURCE);
    installMorglHandGrowth(simDir);
    installMurculesHandGrowth(simDir,cards=>cards.cardsSource?.immutable===true&&cards.cardsSource.sha256===SOURCE,
      assertCurrentStatSource);
  }
  if(files['exceptionnal-caretaker']){
    const hook=require(files['exceptionnal-caretaker']).ExceptionalCaretaker,
      stats=require(path.join(simDir,'dist/simulation/stats'));
    for(const method of ['battlecry','rally','deathrattleSpawn']){
      const original=hook[method];
      hook[method]=function(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE||!currentStatIds.has(source.cardId))return original.apply(this,arguments);
        const pair=assertCurrentStatSource(source,input.gameState.allCards);
        if(!pair)return method==='rally'?{dmgDoneByAttacker:0,dmgDoneByDefender:0}:method==='deathrattleSpawn'?[]:true;
        const old=stats.modifyStats;let depth=0;
        stats.modifyStats=(target,origin,a,h,...rest)=>{const direct=origin===source&&depth===0;depth++;
          try{return old(target,origin,...(direct?pair:[a,h]),...rest);}finally{depth--;}};
        try{return original.apply(this,arguments);}finally{stats.modifyStats=old;}
      };
    }
  }
  if(files['silver-handed-recruit']){
    const file=files['silver-handed-recruit'],hook=require(file).SilverHandedRecruit,original=hook.battlecry,
      Module=_modModule,from='.filter((e) => input.gameState.cardsData.getTavernLevel(e.cardId) % 2 === 0)',
      text=fs.readFileSync(file,'utf8');
    if(text.split(from).length!==2)throw Error('fixed-even-tier-battlecry-transform-unbound');
    const compiled=new Module(file,module);compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
    compiled._compile(text.replace(from,'.filter((e) => e.entityId !== minion.entityId && input.gameState.cardsData.getTavernLevel(e.cardId) % 2 === 0)'),file);
    currentTierImplementations.set(hook,compiled.exports.SilverHandedRecruit.battlecry);
    hook.battlecry=function(source,input){
      const selected=input.gameState?.allCards?.cardsSource;
      return selected?.immutable===true&&selected.sha256===SOURCE?recruitEvenTierBattlecry(hook,source,input):original.apply(this,arguments);
    };
  }
  if(files['forest-rover']){
    const file=files['forest-rover'],hook=require(file).ForestRover,original=hook.battlecry,Module=_modModule;
    let text=fs.readFileSync(file,'utf8');
    for(const [from,to]of [
      ['input.hero.globalInfo.BeetleAttackBuff + 2 * mult','input.hero.globalInfo.BeetleAttackBuff + minion.scriptDataNum3'],
      ['input.hero.globalInfo.BeetleHealthBuff + 1 * mult','input.hero.globalInfo.BeetleHealthBuff + minion.scriptDataNum4'],
      ['(e, minion, 2 * mult, 1 * mult, input.board','(e, minion, minion.scriptDataNum3, minion.scriptDataNum4, input.board'],
    ]){if(text.split(from).length!==2)throw Error('fixed-beetle-battlecry-transform-unbound');text=text.replace(from,to);}
    const compiled=new Module(file,module);compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));compiled._compile(text,file);
    currentBeetleImplementations.set(hook,compiled.exports.ForestRover.battlecry);
    hook.battlecry=function(source,input){const selected=input.gameState?.allCards?.cardsSource;
      return selected?.immutable===true&&selected.sha256===SOURCE?recruitBeetleBattlecry(hook,source,input):original.apply(this,arguments);};
  }
  if (files['runed-progenitor']) {
    const file = files['runed-progenitor'], hook = require(file).RunedProgenitor, nativeAvenge = hook.avenge;
    const Module = _modModule, compiled = new Module(file, module);
    compiled.filename = file;
    compiled.paths = Module._nodeModulePaths(path.dirname(file));
    const corrected = fs.readFileSync(file, 'utf8')
      .replace('3 * mult;', '(minion.scriptDataNum3 ?? 3 * mult);')
      .replace('2 * mult;', '(minion.scriptDataNum4 ?? 2 * mult);')
      .replace('2 * mult, 2 * mult, input.board',
        'minion.scriptDataNum3 ?? 3 * mult, minion.scriptDataNum4 ?? 2 * mult, input.board');
    compiled._compile(corrected, file);
    hook.avenge = function(source, input) {
      const selected = input.gameState.allCards.cardsSource;
      const avenge = selected?.immutable === true && selected.sha256 === SOURCE
        ? compiled.exports.RunedProgenitor.avenge : nativeAvenge;
      return avenge.call(this, source, input);
    };
  }
  if(files['timewarped-nest-swarmer']){
    const file=files['timewarped-nest-swarmer'],hook=require(file).TimewarpedNestSwarmer,Module=_modModule;
    let text=fs.readFileSync(file,'utf8');
    for(const [scope,source]of [['boardWithDeadEntityHero','deadEntity'],['hero','minion'],['attackingHero','minion']])
      for(const [axis,slot]of [['Attack',3],['Health',4]]){
        const from='input.'+scope+'.globalInfo.Beetle'+axis+'Buff += 2 * mult';
        if(text.split(from).length!==2)throw Error('fixed-compound-beetle-global-transform-unbound');
        text=text.replace(from,'input.'+scope+'.globalInfo.Beetle'+axis+'Buff += '+source+'.scriptDataNum'+slot);
      }
    for(const [source,count]of [['deadEntity',1],['minion',2]]){
      const from='(e, '+source+', 2 * mult, 2 * mult,';
      if(text.split(from).length!==count+1)throw Error('fixed-compound-beetle-stat-transform-unbound');
      text=text.replaceAll(from,'(e, '+source+', '+source+'.scriptDataNum3, '+source+'.scriptDataNum4,');
    }
    const compiled=new Module(file,module);compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));compiled._compile(text,file);
    const spawn=require(path.join(simDir,'dist/simulation/deathrattle-spawns')),place=require(path.join(simDir,'dist/simulation/spawns'));
    currentCompoundBeetleImplementations.set(hook,{methods:compiled.exports.TimewarpedNestSwarmer,spawn,place});
    for(const method of ['battlecry','rally','deathrattleSpawn']){
      const original=hook[method];hook[method]=function(source,input){const selected=input.gameState?.allCards?.cardsSource;
        return selected?.immutable===true&&selected.sha256===SOURCE?compoundBeetlePrimary(hook,method,source,input):original.apply(this,arguments);};
    }
  }
  bindMrrgltonBattlecries(name=>files[name], (hook, original) => function(source,input) {
    const selected=input.gameState?.allCards?.cardsSource;
    return selected?.immutable===true&&selected.sha256===SOURCE
      ? recruitMrrgltonBattlecry(hook,source,input) : original.apply(this,arguments);
  });
  if(files['showy-cyclist']){
    const file=files['showy-cyclist'],hook=require(file).ShowyCyclist,Module=_modModule;let text=fs.readFileSync(file,'utf8');
    for(const [from,to]of [['minion.scriptDataNum2 || defaultAtk','minion.scriptDataNum2'],['minion.scriptDataNum4 || defaultHp','minion.scriptDataNum4'],
      ['2 * (minion.scriptDataNum2 || baseAttack)','2 * minion.scriptDataNum2'],['2 * (minion.scriptDataNum4 || baseHealth)','2 * minion.scriptDataNum4']]){
      if(text.split(from).length!==2)throw Error('fixed-cyclist-current-zero-transform-unbound');text=text.replace(from,to);
    }
    const compiled=new Module(file,module);compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));compiled._compile(text,file);
    // The combat-growth adapter already owns the current deathrattle primary,
    // including living recipients and detached-death identity. Keep that hook;
    // replacing it with the upstream clone would restore dead recipients.
    for(const method of ['onGilded']){const original=hook[method];hook[method]=function(source,input){const selected=input.gameState?.allCards?.cardsSource;
      if(selected?.immutable!==true||selected.sha256!==SOURCE||!cyclistIds.has(source.cardId))return original.apply(this,arguments);
      if(!currentCyclistPair(source,input.gameState.allCards,{ability:method==='deathrattleSpawn'}))return [];
      return compiled.exports.ShowyCyclist[method].apply(this,arguments);
    };}
  }
  if(files['abyssal-bruiser']){
    const file=files['abyssal-bruiser'],hook=require(file).AbyssalBruiser,Module=_modModule;
    let text=fs.readFileSync(file,'utf8');
    for(const source of ['minion','entity'])text=text.replaceAll(
      'const mult = '+source+'.cardId === "BG35_921_G" ? 2 : 1;',
      'const mult = 1, [attackBonus, healthBonus] = module.currentTavernSelfPair('+source+', input);');
    const compiled=new Module(file,module);compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
    compiled.currentTavernSelfPair=(source,input)=>{
      const pair=require('../../brain/spell-trigger-source').tavernSelfCurrentPair(source,input.gameState.allCards);
      if(!pair)throw Error('unknown-current-combat-input:abyssal-bruiser:'+source.entityId);
      return pair;
    };
    compiled._compile(text,file);
    for(const method of ['onSpawned','stripAurasFromSelf','onTavernSpellCast']){
      const original=hook[method];hook[method]=function(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)return original.apply(this,arguments);
        if(method==='stripAurasFromSelf'&&zeroRecruitHistory(input,'TavernSpellsCastThisGame'))return;
        return compiled.exports.AbyssalBruiser[method].apply(this,arguments);
      };
    }
  }
  if(files['myrmidon-sticker']){
    const file=files['myrmidon-sticker'],hook=require(file).MyrmidonSticker,Module=_modModule,
      text=fs.readFileSync(file,'utf8').replace(
        '(0, stats_1.setEntityStats)(target, 2 * target.attack, 2 * target.health, input.playerBoard, input.playerEntity, input.gameState);',
        'module.setCurrentTotalStats(target, 2 * target.attack, 2 * target.health, input.playerBoard, input.playerEntity, input.gameState);'),
      compiled=new Module(file,module),original=hook.startOfCombat;
    compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
    compiled.setCurrentTotalStats=(...args)=>setCurrentTotalStats({
      stats:require(path.join(simDir,'dist/simulation/stats')),
      auraHelpers:require(path.join(simDir,'dist/simulation/add-minion-to-board'))},...args);
    compiled._compile(text,file);
    hook.startOfCombat=function(source,input){
      const selected=input.gameState?.allCards?.cardsSource;
      // These arguments already contain current auras. Keep this sticker's
      // native target selection and assignment, without adding the auras again.
      return selected?.immutable===true&&selected.sha256===SOURCE
        ?compiled.exports.MyrmidonSticker.startOfCombat.apply(this,arguments):original.apply(this,arguments);
    };
  }
  if(files['flourishing-frostling']){
    const file=files['flourishing-frostling'],hook=require(file).FlourishingFrostling,Module=_modModule,
      text=fs.readFileSync(file,'utf8')
        .replaceAll('const multiplierFrostling = minion.cardId === "BG26_537_G" ? 2 : 1;',
          'const multiplierFrostling = 1, [attackBaseValue, healthBaseValue] = module.currentHistorySelfPair(minion, input);')
        .replace('const frostlingBonus = input.hero.globalInfo.FrostlingBonus;',
          'const frostlingBonus = input.recruitElementalPlayIncrement === true ? 1 : input.hero.globalInfo.FrostlingBonus;')
        .replace('minion.maxHealth = Math.max(minion.maxHealth, minion.health);','minion.maxHealth += delta * frostlingBonus;'),
      compiled=new Module(file,module);
    compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
    compiled.currentHistorySelfPair=(source,input)=>{
      const boundary=input.gameState?.phase==='recruit'?{sdkBoundary:true}:{};
      if(input.hero.globalInfo.ElementalAttackBuff!==0||input.hero.globalInfo.ElementalHealthBuff!==0)
        throw Object.assign(Error('unknown-current-combat-input:frostling-elemental-aura-composition:'+source.entityId),boundary);
      const pair=_reqDataHistorySelfScaling().currentPair(source,input.gameState.allCards);
      if(!pair)throw Object.assign(Error('unknown-current-combat-input:flourishing-frostling:'+source.entityId),boundary);
      return pair;
    };
    compiled._compile(text,file);
    for(const method of ['onSpawned','stripAurasFromSelf','onGlobalInfoUpdated']){
      const original=hook[method];hook[method]=function(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)return original.apply(this,arguments);
        if(method!=='stripAurasFromSelf'&&(source.silenced===true||source.dormant===true))return;
        const before=method==='onSpawned'?{attack:source.attack,health:source.maxHealth}:null,
          result=compiled.exports.FlourishingFrostling[method].apply(this,arguments);
        if(before){if(input.recruitElementalPlayIncrement===true)recordHistorySelfSpawnIncrement(source,input,before,'native-elemental-play');
          else recordHistorySelfReapplication(source,input,before);}
        return result;
      };
    }
  }
  if(files['malorne']){
    const file=files['malorne'],hook=require(file).Malorne,Module=_modModule,
      text=fs.readFileSync(file,'utf8')
        .replaceAll('const baseBuff = Math.floor(totalGoldSpent / 3);',
          'const baseBuff = input.recruitGoldSpendGrowthSteps ?? Math.floor(totalGoldSpent / 3);')
        .replace('minion.attack += baseBuff * mult;','minion.attack += baseBuff * mult; minion.maxAttack = minion.attack;')
        .replace('minion.health += baseBuff * mult;','minion.health += baseBuff * mult; minion.maxHealth += baseBuff * mult;'),
      compiled=new Module(file,module);
    compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));compiled._compile(text,file);
    for(const method of ['onSpawned','stripAurasFromSelf']){
      const original=hook[method];hook[method]=function(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)return original.apply(this,arguments);
        if(method==='onSpawned'&&(source.silenced===true||source.dormant===true))return;
        const history=_reqDataHistorySelfScaling(),before={attack:source.attack,health:source.maxHealth},
          prior=currentHistorySelfLayer(source,input.hero,input.gameState.allCards),
          result=compiled.exports.Malorne[method].apply(this,arguments);
        if(method==='onSpawned'){
          if(input.recruitGoldSpendGrowthSteps!=null){
            const key='GoldSpentThisGame',known=input.hero.handSelfCounterKnowledge?.[key]!=null,
              marker=history.boundLayer(source),layer=history.recordExecutedIncrement(source,{
                globalKey:key,owner:input.hero.handSelfCounterOwner??null,
                oldCount:known?marker?.count:null,newCount:known?input.hero.globalInfo[key]:null,
                pair:history.currentPair(source,input.gameState.allCards),attack:source.attack-before.attack,
                health:source.maxHealth-before.health,eventType:'native-gold-spend-self-growth'});
            if(layer)Object.defineProperty(source,'currentHistorySelfScalingLayer',{configurable:true,enumerable:true,value:layer});
          }else if(prior)recordHistorySelfReapplication(source,input,before);
          else if(history.boundLayer(source,{includeStripped:true}))Object.defineProperty(source,'currentHistorySelfScalingLayer',
            {configurable:true,enumerable:true,value:{...source.currentHistorySelfScalingLayer,status:'unknown',
              reason:'executed-history-self-reapplication-unconfirmed'}});
        }else if(prior){
          const axes=['attack','health'].filter((axis,i)=>(i===0?input.applyAttackAuras:input.applyHealthAuras)
            &&!(prior.strippedAxes||[]).includes(axis)),
            layer={...prior,strippedAxes:[...new Set([...(prior.strippedAxes||[]),...axes])]};
          for(const axis of axes)layer[axis]=0;
          layer.applied=layer.strippedAxes.length<2;
          Object.defineProperty(source,'currentHistorySelfScalingLayer',{configurable:true,enumerable:true,value:layer});
        }
        return result;
      };
    }
  }
  if(files['spellbound-soul']){
    const file=files['spellbound-soul'],hook=require(file).SpellboundSoul,Module=_modModule,
      text=fs.readFileSync(file,'utf8')
        .replaceAll('const mult = minion.cardId === "BG34_110_G" ? 2 : 1;',
          'const [attackBonus, healthBonus] = module.currentHistorySelfPair(minion, input);')
        .replaceAll('const totalSpellsCast = input.hero.globalInfo.TavernSpellsCastThisGame;',
          'const totalSpellsCast = input.recruitTavernSpellIncrement === true ? 1 : input.hero.globalInfo.TavernSpellsCastThisGame;')
        .replaceAll('2 * totalSpellsCast * mult','attackBonus * totalSpellsCast')
        .replaceAll('1 * totalSpellsCast * mult','healthBonus * totalSpellsCast')
        .replace('minion.attack += attackBonus * totalSpellsCast;',
          'minion.attack += attackBonus * totalSpellsCast; minion.maxAttack = minion.attack;')
        .replace('minion.health += healthBonus * totalSpellsCast;',
          'minion.health += healthBonus * totalSpellsCast; minion.maxHealth += healthBonus * totalSpellsCast;'),
      compiled=new Module(file,module);
    compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
    compiled.currentHistorySelfPair=(source,input)=>{
      const pair=_reqDataHistorySelfScaling().currentPair(source,input.gameState.allCards);
      if(pair)return pair;
      if(input.recruitTavernSpellIncrement!==true&&zeroRecruitHistory(input,'TavernSpellsCastThisGame'))return [0,0];
      throw Object.assign(Error('unknown-current-combat-input:spellbound-soul:'+source.entityId),input.gameState?.phase==='recruit'?{sdkBoundary:true}:{});
    };
    compiled._compile(text,file);
    for(const method of ['onSpawned','stripAurasFromSelf']){
      const original=hook[method];hook[method]=function(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)return original.apply(this,arguments);
        if(method==='onSpawned'&&(source.silenced===true||source.dormant===true))return;
        if(method==='stripAurasFromSelf'&&zeroRecruitHistory(input,'TavernSpellsCastThisGame'))return;
        const before=method==='onSpawned'?{attack:source.attack,health:source.maxHealth}:null,
          result=compiled.exports.SpellboundSoul[method].apply(this,arguments);
        if(before)recordHistorySelfReapplication(source,input,before);
        return result;
      };
    }
  }
  if(files['reckless-cliffdiver']){
    const file=files['reckless-cliffdiver'],hook=require(file).RecklessCliffdiver,Module=_modModule,
      text=fs.readFileSync(file,'utf8')
        .replace('minion.attack += mult * input.hero.globalInfo.BattlecriesTriggeredThisGame;','minion.attack += mult;')
        .replace('minion.attack - 2 * mult','minion.attack - mult * input.hero.globalInfo.BattlecriesTriggeredThisGame'),
      compiled=new Module(file,module);
    compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));compiled._compile(text,file);
    for(const method of ['onBattlecryTriggered','stripAurasFromSelf']){
      const original=hook[method];hook[method]=function(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        return selected?.immutable===true&&selected.sha256===SOURCE
          ?compiled.exports.RecklessCliffdiver[method].apply(this,arguments):original.apply(this,arguments);
      };
    }
  }
  if(files['dark-paradox']){
    const file=files['dark-paradox'],hook=require(file).DarkParadoxBattlecry,Module=_modModule,
      source=fs.readFileSync(file,'utf8'),pairHelper=`const battlecryAuraPerTrigger = (minion) => {
    const mult = minion.cardId === "BG36_360_Gt6" ? 2 : 1;
    return {
        attack: 3 * mult,
        health: 3 * mult,
    };
};`,
      text=source.replace(pairHelper,'const battlecryAuraPerTrigger = (minion, input) => { const [attack, health] = module.currentHistorySelfPair(minion, input); return { attack, health }; };')
        .replaceAll('battlecryAuraPerTrigger(minion);','battlecryAuraPerTrigger(minion, input);')
        .replace('        const { attack, health } = battlecryAuraPerTrigger(minion, input);\n        for (const value of input.values) {',
          '        for (const value of input.values) {')
        .replace("            if (value.type === 'BattlecriesTriggeredThisGame') {",
          "            if (value.type === 'BattlecriesTriggeredThisGame') {\n                const { attack, health } = battlecryAuraPerTrigger(minion, input);")
        .replace('minion.maxHealth = Math.max(minion.maxHealth, minion.health);','minion.maxHealth += delta * health;'),
      compiled=new Module(file,module);
    compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
    compiled.currentHistorySelfPair=(source,input)=>{
      const pair=_reqDataHistorySelfScaling().currentPair(source,input.gameState.allCards);
      if(pair)return pair;
      if(!input.values&&zeroRecruitHistory(input,'BattlecriesTriggeredThisGame'))return [0,0];
      throw Object.assign(Error('unknown-current-combat-input:dark-paradox-battlecry:'+source.entityId),input.gameState?.phase==='recruit'?{sdkBoundary:true}:{});
    };
    compiled._compile(text,file);
    for(const method of ['onSpawned','stripAurasFromSelf','onGlobalInfoUpdated']){
      const original=hook[method];hook[method]=function(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)return original.apply(this,arguments);
        if(method!=='stripAurasFromSelf'&&(source.silenced===true||source.dormant===true))return;
        const before=method==='onGlobalInfoUpdated'||method==='onSpawned'?{attack:source.attack,health:source.maxHealth}:null,
          result=compiled.exports.DarkParadoxBattlecry[method].apply(this,arguments);
        if(before){if(method==='onGlobalInfoUpdated')recordHistorySelfGlobalGrowth(source,input,before);
          else recordHistorySelfReapplication(source,input,before);}
        return result;
      };
    }
    const globalFile=path.join(simDir,'dist/mechanics/player-global-effects.js'),globals=require(globalFile),
      notification=fs.readFileSync(globalFile,'utf8'),start=notification.indexOf('const incrementBattlecriesTriggeredThisGame ='),
      handSources='    const battlecrySources = function* () { yield* board; yield* (hero.hand || []).filter(e => (e.cardId === "BG36_360t6" || e.cardId === "BG36_360_Gt6") && e.silenced !== true && e.dormant !== true); };\n    for (const entity of battlecrySources()) {',
      globalSource=notification.slice(0,start)+notification.slice(start).replace('    for (const entity of board) {',handSources),
      compiledGlobal=new Module(globalFile,module),original=globals.incrementBattlecriesTriggeredThisGame;
    compiledGlobal.filename=globalFile;compiledGlobal.paths=Module._nodeModulePaths(path.dirname(globalFile));
    compiledGlobal._compile(globalSource,globalFile);
    globals.incrementBattlecriesTriggeredThisGame=function(hero,board,gameState){
      const selected=gameState?.allCards?.cardsSource;
      return selected?.immutable===true&&selected.sha256===SOURCE
        ?compiledGlobal.exports.incrementBattlecriesTriggeredThisGame.apply(this,arguments):original.apply(this,arguments);
    };
  }
  if(files['maritime-extortionist']){
    const file=files['maritime-extortionist'],hook=require(file).MaritimeExtortionist,Module=_modModule,
      text=fs.readFileSync(file,'utf8')
        .replaceAll('const mult = minion.cardId === "BG36_524_G" ? 2 : 1;',
          'const mult = 1, [attackBonus, healthBonus] = module.currentHistorySelfPair(minion, input);')
        .replaceAll('const n = (_a = input.hero.globalInfo.GoldenMinionsPlayedThisGame) !== null && _a !== void 0 ? _a : 0;',
          'const n = input.recruitGoldenPlayIncrement === true ? 1 : ((_a = input.hero.globalInfo.GoldenMinionsPlayedThisGame) !== null && _a !== void 0 ? _a : 0);')
        .replaceAll('const buff = n * mult * statPerGolden;','const attackBuff = n * attackBonus, healthBuff = n * healthBonus;')
        .replaceAll('minion.attack += buff','minion.attack += attackBuff').replaceAll('minion.health += buff','minion.health += healthBuff')
        .replaceAll('minion.attack - buff','minion.attack - attackBuff').replaceAll('minion.health - buff','minion.health - healthBuff')
        .replace('minion.maxHealth = Math.max(minion.maxHealth, minion.health);','minion.maxHealth += healthBuff;'),
      compiled=new Module(file,module);
    compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
    compiled.currentHistorySelfPair=(source,input)=>{
      const pair=_reqDataHistorySelfScaling().currentPair(source,input.gameState.allCards);
      if(pair)return pair;
      if(input.recruitGoldenPlayIncrement!==true&&zeroRecruitHistory(input,'GoldenMinionsPlayedThisGame'))return [0,0];
      throw Object.assign(Error('unknown-current-combat-input:maritime-extortionist:'+source.entityId),input.gameState?.phase==='recruit'?{sdkBoundary:true}:{});
    };
    compiled._compile(text,file);
    for(const method of ['onSpawned','stripAurasFromSelf']){
      const original=hook[method];hook[method]=function(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)return original.apply(this,arguments);
        if(method==='onSpawned'&&(source.silenced===true||source.dormant===true))return;
        if(method==='stripAurasFromSelf'&&zeroRecruitHistory(input,'GoldenMinionsPlayedThisGame'))return;
        const before=method==='onSpawned'?{attack:source.attack,health:source.maxHealth}:null,
          result=compiled.exports.MaritimeExtortionist[method].apply(this,arguments);
        if(before){if(input.recruitGoldenPlayIncrement===true)recordHistorySelfSpawnIncrement(source,input,before,'native-golden-play');
          else recordHistorySelfReapplication(source,input,before);}
        return result;
      };
    }
  }
  if(files['falling-sky-golem']){
    patchFallingSkyGolem(files['falling-sky-golem'],SOURCE);
    const globalFile=path.join(simDir,'dist/mechanics/player-global-effects.js'),globals=require(globalFile),
      notification=fs.readFileSync(globalFile,'utf8'),start=notification.indexOf('const incrementDeathrattlesTriggeredThisGame ='),
      handSources='    const deathrattleSources = function* () { yield* board; yield* (hero.hand || []).filter(e => (e.cardId === "BG35_342" || e.cardId === "BG35_342_G") && e.silenced !== true && e.dormant !== true); };\n    for (const entity of deathrattleSources()) {',
      globalSource=notification.slice(0,start)+notification.slice(start).replace('    for (const entity of board) {',handSources),
      compiledGlobal=new _modModule(globalFile,module),original=globals.incrementDeathrattlesTriggeredThisGame;
    compiledGlobal.filename=globalFile;compiledGlobal.paths=_modModule._nodeModulePaths(path.dirname(globalFile));
    compiledGlobal._compile(globalSource,globalFile);
    globals.incrementDeathrattlesTriggeredThisGame=function(hero,board,gameState){
      const selected=gameState?.allCards?.cardsSource;
      return selected?.immutable===true&&selected.sha256===SOURCE
        ?compiledGlobal.exports.incrementDeathrattlesTriggeredThisGame.apply(this,arguments):original.apply(this,arguments);
    };
  }
  if(files['bellowing-tyrant']){
    const file=files['bellowing-tyrant'],hook=require(file).BellowingTyrant,Module=_modModule,
      text=fs.readFileSync(file,'utf8').replaceAll('input.hero.globalInfo.BeastsSummonedThisGame += 1;',
        'if (input.recruitPhysicalBeastEntry !== true) input.hero.globalInfo.BeastsSummonedThisGame += 1;'),
      compiled=new Module(file,module);
    compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));compiled._compile(text,file);
    for(const method of ['onSpawned','onOtherSpawned']){
      const original=hook[method];hook[method]=function(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        return input.recruitPhysicalBeastEntry===true&&selected?.immutable===true&&selected.sha256===SOURCE
          ?compiled.exports.BellowingTyrant[method].apply(this,arguments):original.apply(this,arguments);
      };
    }
  }
  if(files['bellowing-tyrant']){
    const file=path.join(simDir,'dist/simulation/add-minion-to-board.js'),births=require(file),Module=_modModule,
      beastBlock=`        if ((0, utils_2.hasCorrectTribe)(spawned, boardHero, reference_data_1.Race.BEAST, gameState.anomalies, gameState.allCards)) {
            boardHero.globalInfo.BeastsSummonedThisCombat++;
            boardHero.globalInfo.BeastsSummonedThisGame++;
        }`,
      // The physical entry owns its history before any source callback. Aura
      // reapplication and each Tyrant then reuse that history without counting
      // another summon. Other native spawn effects retain their dispatch order.
      source=fs.readFileSync(file,'utf8').replace(beastBlock,'')
        .replace('    for (const heroPower of boardHero.heroPowers) {',
          '    if (isActuallySpawned) {\n'+beastBlock+'\n    }\n    for (const heroPower of boardHero.heroPowers) {')
        .replace('    for (const entity of board) {',
          '    const entrySources = function* () { yield* board; yield* (boardHero.hand || []).filter(e => (e.cardId === "BG31_361" || e.cardId === "BG31_361_G") && e.silenced !== true && e.dormant !== true); };\n    for (const entity of entrySources()) {')
        .replace('onSpawnedImpl.onSpawned(spawned, {','onSpawnedImpl.onSpawned(spawned, { recruitPhysicalBeastEntry: true,')
        .replace('onOtherSpawnedImpl.onOtherSpawned(entity, {','onOtherSpawnedImpl.onOtherSpawned(entity, { recruitPhysicalBeastEntry: true,')
        .replace(/\(0, exports\./g,'(0, sharedBirthExports.'),
      compiled=new Module(file,module);
    compiled.filename=file;compiled.paths=Module._nodeModulePaths(path.dirname(file));
    // Calls between exported birth operations must use the live shared exports:
    // the existing Undead/Scars wrappers below still own their transformations.
    compiled._compile("\"use strict\";\nconst sharedBirthExports = require('./add-minion-to-board');\n"+source,file);
    for(const [method,gameStateIndex]of [['addMinionToBoard',6],['handleAddedMinionAuraEffect',5],['applyAurasToSelf',3]]){
      const original=births[method];births[method]=function(){
        const selected=arguments[gameStateIndex]?.allCards?.cardsSource;
        return selected?.immutable===true&&selected.sha256===SOURCE
          ?compiled.exports[method].apply(this,arguments):original.apply(this,arguments);
      };
    }
  }
  // DIRECTOR-D05: the printed "cannot be damaged while attacking" immunity is
  // assigned by addImpliedMechanics from IMMUNE_WHEN_ATTACK_IDS. A silenced /
  // dormant BG24_004 own copy must not receive that printed implied ability.
  // This runs only for the verified frozen source and only clears the printed
  // 99999 assignment made by this call; externally granted immunity elsewhere
  // is untouched.
  let impliedHooked = false;
  if (files['implied-mechanics']) {
    const utils = require(files['implied-mechanics']);
    const originalImplied = utils.addImpliedMechanics;
    const originalHasMechanic=utils.hasEntityMechanic,
      rally=require(require.resolve('@firestone-hs/reference-data',{paths:[simDir]})).GameTag.BACON_RALLY;
    utils.hasEntityMechanic=function(entity,mechanic,cards){
      const known=originalHasMechanic.apply(this,arguments);
      if(known||mechanic!==rally||!entity.enchantments?.some(mark=>mark.cardId===CHARISMA)
        ||cards.cardsSource?.immutable!==true||cards.cardsSource.sha256!==SOURCE)return known;
      const actual=cards.getCard(CHARISMA,false),rule=require('../../brain/spell-siphon').existingNonCastRule(CHARISMA);
      // The active attachment owns Rally even when the minion has no printed
      // Rally. Both attack counting and Deathstrider use this native query.
      return entity.silenced!==true&&entity.dormant!==true
        &&actual?.dbfId===rule.dbf&&actual.type==='Enchantment'&&actual.text===rule.text;
    };
    if (typeof originalImplied === 'function') {
      utils.addImpliedMechanics = function(entity, cardsData) {
        const result = originalImplied.apply(this, arguments);
        const selected = cardsData?.allCards?.cardsSource || cardsData?.cardsSource;
        if (selected?.immutable === true && selected.sha256 === SOURCE
          && (entity?.silenced === true || entity?.dormant === true)) {
          if (['BG24_004', 'BG24_004_G'].includes(entity.cardId) && entity.immuneWhenAttackCharges === 99999)
            entity.immuneWhenAttackCharges = null;
          if (['BG26_817', 'BG26_817_G'].includes(entity.cardId)) entity.cleave = false;
        }
        return result;
      };
      impliedHooked = true;
    }
  }
  if(version==='1.1.773'&&refVersion==='3.0.218'){
    const mappings=require(path.join(simDir,'dist/cards/impl/_card-mappings.js')).cardMappings,
      stats=require(path.join(simDir,'dist/simulation/stats'));
    // Keep the installed dispatchers, targets and stat callbacks. Only the
    // explicitly selected maintenance templates use these changed formulas.
    const upstream=require('../../data/upstream-rule-loader'),
      load=(folder,name)=>upstream.load(simDir,'dist/cards/impl/'+folder+'/'+name+'.js'),
      kodo=mappings.BG34_322,oldKodo=kodo.afterOtherSpawned,
      nativeKodo=load('minion','stalwart-kodo').StalwartKodo;
    kodo.afterOtherSpawned=function(source,input){
      if(!balanceDefinition(input.gameState?.allCards,source.cardId))return oldKodo.apply(this,arguments);
      if(source.silenced===true||source.dormant===true||source.entityId===input.spawned.entityId)return;
      if(source.cardId!=='BG34_322_G')return nativeKodo.afterOtherSpawned.apply(this,arguments);
      // SDK779 has 4x on golden; the selected 256589 definition says 3x.
      // Native still owns the charge, recipient and stat callback dispatch.
      const modify=stats.modifyStats;let primaryApplied=false;
      stats.modifyStats=function(target,origin,attack,health,...rest){
        if(!primaryApplied&&origin===source&&target===input.spawned){
          primaryApplied=true;attack=source.maxAttack*3;health=source.maxHealth*3;
        }
        return modify.call(this,target,origin,attack,health,...rest);
      };
      try{return nativeKodo.afterOtherSpawned.apply(this,arguments);}finally{stats.modifyStats=modify;}
    };
    const jar=mappings.BG30_MagicItem_546,oldJar=jar.afterAnotherMinionAttacks,
      nativeJar=load('trinket','jar-o-gems').JarOGems;
    jar.afterAnotherMinionAttacks=function(source,input){
      if(!balanceDefinition(input.gameState?.allCards,source.cardId))return oldJar.apply(this,arguments);
      if(source.silenced===true||source.dormant===true)return {dmgDoneByAttacker:0,dmgDoneByDefender:0};
      return nativeJar.afterAnotherMinionAttacks.apply(this,arguments);
    };
    const band=mappings.BG32_MagicItem_860t,oldBand=band.baseAvengeValue,oldBandAvenge=band.avenge,
      nativeBand=load('trinket','beetle-band').BeetleBand;
    band.baseAvengeValue=function(cardId){
      const definition=balanceDefinitions.get(cardId),fixed=_modDataCardCatalog.records[cardId];
      return cardId==='BG32_MagicItem_860t'&&fixed?.printed.templateText===definition?.tags.CARDTEXT
        ?nativeBand.baseAvengeValue.apply(this,arguments):oldBand.apply(this,arguments);
    };
    band.avenge=function(source,input){
      return balanceDefinition(input.gameState?.allCards,source.cardId)
        ?nativeBand.avenge.apply(this,arguments):oldBandAvenge.apply(this,arguments);
    };
    for(const [name,exportName,cardIds,method]of [
      ['all-purpose-kibble','AllPurposeKibble',['BG32_MagicItem_200'],'onWheneverAnotherMinionAttacks'],
      ['lucky-tabby','LuckyTabby',['BG30_MagicItem_931'],'onAfterFriendlyMinionDeath'],
      ['stormcoil-sticker','StormcoilSticker',['BG35_MagicItem_302'],'onAfterFriendlyMinionDeath'],
      ['sky-golem-portrait-enchantment','SkyGolemPortraitEnchantment',['BG35_MagicItem_740e2'],'deathrattleSpawnEnchantmentEffect'],
    ]){
      const file=path.join(simDir,'dist/cards/impl/trinket',name+'.js'),hook=require(file)[exportName],
        original=hook[method],native=load('trinket',name)[exportName];
      hook[method]=function(source,input){
        const cardId=cardIds.length===1?cardIds[0]:source.cardId,
          frame=method==='deathrattleSpawnEnchantmentEffect'?arguments[2]:input;
        return balanceDefinition(frame.gameState?.allCards,cardId)
          ?native[method].apply(this,arguments):original.apply(this,arguments);
      };
    }
    for(const [name,exportName,cardId,dbfId,text]of [
      ['resistance','Resistance','BG36_MidGameEffect_000t7e2',132229,'+15生命值。<b>战斗开始时：</b>本随从的生命值翻倍。'],
      ['hostility','Hostility','BG36_MidGameEffect_000t71e',133360,'+15攻击力。<b>战斗开始时：</b>本随从的攻击力翻倍。'],
      ['admiration','Admiration','BG36_MidGameEffect_000t9e2',132231,'<b>战斗开始时：</b>获得本随从左边的随从的攻击力。'],
    ]){
      const hook=mappings[cardId],original=hook.startOfCombat,native=load('enchantments',name)[exportName],
        fixed=_modDataCardCatalog.records[cardId];
      // The existing host dispatcher already honors this upstream timing.
      // Keep the rest of its queues, death processing and repeat ownership.
      if(fixed.identity.dbfId===dbfId&&fixed.printed.templateText===text)
        hook.startOfCombatTiming=native.startOfCombatTiming;
      hook.startOfCombat=function(source,input){
        const cards=input.gameState?.allCards,selected=cards?.cardsSource,card=cards?.getCard(cardId,false);
        return selected?.immutable===true&&selected.sha256===SOURCE&&card?.id===cardId&&card.dbfId===dbfId&&card.text===text
          ?native.startOfCombat.apply(this,arguments):original.apply(this,arguments);
      };
    }
    const mamaBearSticker=mappings[MAMA_BEAR_STICKER],originalMamaBearSticker=mamaBearSticker.onOtherSpawned;
    mamaBearSticker.onOtherSpawned=function(source,input){
      const cards=input.gameState?.allCards,selected=cards?.cardsSource;
      if(selected?.immutable!==true||selected.sha256!==SOURCE)return originalMamaBearSticker.apply(this,arguments);
      if(source.silenced===true||source.dormant===true)return;
      const old=stats.modifyStats;let primaryApplied=false;
      stats.modifyStats=function(target,origin,attack,health,...rest){
        // Let the native tribe check choose whether this source triggers. Only
        // its first direct bonus uses the observed pair; nested callbacks keep
        // their own amounts and the original stat dispatcher.
        const primary=!primaryApplied&&origin===source&&target===input.spawned;
        if(primary){primaryApplied=true;[attack,health]=assertMamaBearStickerSource(source,cards,
          input.hero.friendly?'playerBoard':'opponentBoard');}
        return old.call(this,target,origin,attack,health,...rest);
      };
      try{return originalMamaBearSticker.apply(this,arguments);}finally{stats.modifyStats=old;}
    };
    const previousAttackReplacement=mappings[ATTACK_REPLACEMENT];
    mappings[ATTACK_REPLACEMENT]={...previousAttackReplacement,cardIds:previousAttackReplacement?.cardIds??[ATTACK_REPLACEMENT],
      afterAnotherMinionAttacks(source,input){
        const cards=input.gameState?.allCards,selected=cards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)
          return previousAttackReplacement?.afterAnotherMinionAttacks?.apply(this,arguments);
        if(source.silenced===true||source.dormant===true||source.scriptDataNum1===0)return;
        const {remaining}=assertAttackReplacementSource(source,cards,input.playerIsFriendly?'playerBoard':'opponentBoard');
        // The observed staff stays equipped at zero through the current fight.
        source.scriptDataNum1=remaining-1;
      }};
    const previousSummonReplacement=mappings[SUMMON_REPLACEMENT];
    mappings[SUMMON_REPLACEMENT]={...previousSummonReplacement,cardIds:previousSummonReplacement?.cardIds??[SUMMON_REPLACEMENT],
      onFriendlyMinionSummoned(source,input){
        if(input.gameState.phase==='recruit')return;
        const cards=input.gameState.allCards,selected=cards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)
          return previousSummonReplacement?.onFriendlyMinionSummoned?.apply(this,arguments);
        if(source.silenced===true||source.dormant===true||source.scriptDataNum1===0)return;
        const {remaining}=assertSummonReplacementSource(source,cards,input.hero.friendly?'playerBoard':'opponentBoard');
        // The observed combat copy stays at zero until the fight ends.
        source.scriptDataNum1=remaining-1;
      }};
    for(const cardId of ['BG35_150','BG35_150_G']){
      const previous=mappings[cardId],original=previous?.battlecry;
      mappings[cardId]={...previous,cardIds:previous?.cardIds??[cardId],battlecry(source,input){
        const cards=input.gameState?.allCards,selected=cards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)return original?.apply(this,arguments);
        if(source.silenced===true||source.dormant===true)return;
        const duration=Object.hasOwn(input,'recruitDemonBaitDuration')?input.recruitDemonBaitDuration
          :source.currentDemonBaitBattlecryDuration??null;
        if(input.gameState.phase==='recruit')return input.gameState.recruitDemonBaitBattlecry(source,
          {...input,recruitDemonBaitDuration:duration});
        const increment=source.silenced!==false||source.dormant!==false
          ?{status:'unmodeled',reason:'current-demon-bait-battlecry-activity-unobserved:'+source.entityId}
          :require('../../brain/demon-bait-growth').battlecryIncrement(source,source.currentDemonBaitBattlecryDuration??null,cards);
        (input.hero.currentCombatDemonBaitIncrements??=[]).push({sourceEntityId:source.entityId,sourceCardId:cardId,
          kind:'next-refresh-bait-stock',...increment});
        return true;
      }};
    }
    const radioHand=require(path.join(simDir,'dist/simulation/cards-in-hand'));
    const bloodGems=require(path.join(simDir,'dist/simulation/blood-gems'));
    for(const [cardId,method] of [['BG20_101','rally'],['BG20_104','rally'],['BG33_430','onWheneverAnotherMinionAttacks'],
      ['BG33_883','rally'],['BG33_886','rally']]){
      const impl=mappings[cardId],original=impl[method];
      impl[method]=function(source,input){
        const selected=input.gameState.allCards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE)return original.apply(this,arguments);
        if(source.silenced===true||source.dormant===true)return {dmgDoneByAttacker:0,dmgDoneByDefender:0};
        if(cardId!=='BG20_101')return original.apply(this,arguments);
        const count=source.cardId==='BG20_101_G'?2:1;
        radioHand.addCardsInHand(input.attackingHero,input.attackingBoard,Array(count).fill('BG20_GEM'),input.gameState);
        return {dmgDoneByAttacker:0,dmgDoneByDefender:0};
      };
    }
    mappings.BG30_MagicItem_402={cardIds:['BG30_MagicItem_402'],onDiscard(source,input){
      const cards=input.gameState.allCards,selected=cards.cardsSource,
        definition=cards.getCard(source.cardId,false),fixed=_modDataCardCatalog.records.BG30_MagicItem_402;
      if(selected?.immutable!==true||selected.sha256!==SOURCE)return;
      if(source.cardId!=='BG30_MagicItem_402'||definition?.dbfId!==111476
        ||definition.type!=='Battleground_trinket'||definition.set!=='Battlegrounds'||definition.text!==fixed.printed.templateText)
        throw Object.assign(Error('current-driver-portrait-discard-source-unbound'),{sdkBoundary:true});
      if(input.gameState.phase==='recruit'&&input.hero.bloodGemStatsKnown!==true){
        (input.gameState.recruitDiscardUnpriced??=[]).push('driver-portrait-blood-gem-stats-unobserved');return;
      }
      for(const target of [...input.board])if(target.health>0&&!target.definitelyDead)
        bloodGems.playBloodGemsOn(source,target,1,input.board,input.hero,input.otherBoard,input.otherHero,input.gameState);
    }};
    for(const [ids,originalForm]of [[['BG25_399','BG25_399_G'],true],[['BG34_Giant_330','BG34_Giant_330_G'],false]]){
      const hook=mappings[ids[0]],original=hook.deathrattleSpawn;
      hook.deathrattleSpawn=function(source,input){
        const cards=input.gameState?.allCards,selected=cards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE||!ids.includes(source.cardId))return original.apply(this,arguments);
        const c=cards.getCard(source.cardId,false),f=_modDataCardCatalog.records[source.cardId];
        if(c?.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==f.printed.templateText)
          throw Error('fixed-radio-star-source-unbound:'+source.cardId);
        // Native death/killer eligibility, quantity and hand capacity remain
        // upstream. Timewarped copies retain the actual enemy's full body.
        const killer=source.lastAffectedByEntity;
        if((source.definitelyDead||source.health<=0)&&killer){
          if(!originalForm&&killer.friendly===source.friendly)return [];
          if(originalForm){
            const definition=cards.getCard(killer.cardId,false);
            // Constructed bodies need the missing original recipe, rather
            // than current buffs or the SDK builder's template 1/1.
            if(['BG25_HERO_100pt','BG29_100','BG29_100_G'].includes(killer.cardId)
              ||definition?.type!=='Minion'||!Number.isFinite(definition.attack)||!Number.isFinite(definition.health)||definition.health<=0)
              throw Object.assign(Error('current-radio-star-original-copy-definition-unobserved:'+killer.cardId),
                {sdkBoundary:true,radioStarOriginalCopyCardId:killer.cardId});
          }
        }
        const add=radioHand.addCardsInHand;let nativeRequest=true;
        radioHand.addCardsInHand=function(hero,board,requested,gameState,...rest){
          // Only the Radio hook's first request changes copy layers. Generation
          // nested in its native arrival callbacks keeps its own semantics.
          if(!nativeRequest)return add.call(this,hero,board,requested,gameState,...rest);
          nativeRequest=false;
          if(originalForm){
            requested=requested.map(request=>typeof request==='string'?request:request.cardId);
            return add.call(this,hero,board,requested,gameState,...rest);
          }
          // Native has copied and fully healed the enemy body. Strip using
          // that enemy's ownership before the hand builder transfers friendly.
          const auras=require(path.join(simDir,'dist/simulation/add-minion-to-board'));
          for(const request of requested)
            auras.removeAurasFromSelf(request,input.otherBoard,input.otherBoardHero,gameState,true,true,true);
          return require('./engine-volumizer-adapter').withTransferredHandCopies(requested,
            ()=>add.call(this,hero,board,requested,gameState,...rest));
        };
        try{return original.apply(this,arguments);}finally{radioHand.addCardsInHand=add;}
      };
    }
    const primaryUtils=require(path.join(simDir,'dist/utils')),
      {Race}=require(require.resolve('@firestone-hs/reference-data',{paths:[simDir]}));
    const undead=require('../../brain/undead-player-bonus'),
      globalInfoHelpers=require(path.join(simDir,'dist/simulation/global-info-helpers'));
    for(const [axis,maxAxis,helper]of [['attack','maxAttack','increaseUndeadAttackBonus'],['health','maxHealth','increaseUndeadHealthBonus']]){
      const increase=globalInfoHelpers[helper];
      globalInfoHelpers[helper]=function(source,board,hero,amount,gameState){
        const selected=gameState?.allCards?.cardsSource;
        if(selected?.immutable===true&&selected.sha256===SOURCE){
          const aura=undead.ready(hero.undeadPlayerBonus)?hero.undeadPlayerBonus:null,
            known=value=>Number.isSafeInteger(value)&&value>=0;
          // Advance held bodies and observed coordinates before native board
          // listeners can create a new body at the updated aura baseline.
          if(aura&&known(aura[axis]))hero.undeadPlayerBonus={...aura,[axis]:aura[axis]+amount};
          for(const entity of hero.hand)if(gameState.allCards.getCard(entity.cardId,false)?.type==='Minion'
            &&primaryUtils.hasCorrectTribe(entity,hero,Race.UNDEAD,gameState.anomalies,gameState.allCards)){
            entity[axis]+=amount;entity[maxAxis]+=amount;
            const included=undead.boundHandLayer(entity),marker=included?{...included}
              :entity.currentUndeadPlayerBonus?{...entity.currentUndeadPlayerBonus}
              :{schemaVersion:1,status:aura?'bound':'unknown',attack:aura?.attack??null,health:aura?.health??null,scope:'current-own-player-aura'};
            if(known(marker[axis]))marker[axis]+=amount;
            Object.defineProperty(entity,'currentUndeadPlayerBonus',{configurable:true,enumerable:true,value:marker});
          }
          // Native false-gain aura updates only current health. Keep maximum
          // health in the same coordinate, preserving existing damage.
          if(axis==='health')for(const entity of board)
            if(primaryUtils.hasCorrectTribe(entity,hero,Race.UNDEAD,gameState.anomalies,gameState.allCards))entity.maxHealth+=amount;
        }
        return increase.apply(this,arguments);
      };
    }
    // The mapped effect takes precedence over the fixed SDK's hardcoded
    // all-Undead branch. Keep its dispatcher (including death/repeat handling)
    // and native living-Undead picker; recruit already binds that picker to
    // pickProjected, so each recipient remains a separate enumerated world.
    mappings.BG_RLK_957={cardIds:['BG_RLK_957'],deathrattleEffect(source,input){
      const {boardWithDeadEntity:board,boardWithDeadEntityHero:hero,otherBoardHero,gameState}=input,
        cards=gameState.allCards,selected=cards.cardsSource,c=cards.getCard('BG_RLK_957',false);
      if(selected?.immutable!==true||selected.sha256!==SOURCE||c?.id!=='BG_RLK_957'||c.dbfId!==99117
        ||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!=='<b>亡语：</b>随机使一个友方亡灵获得+2/+1。')
        return primaryUtils.addStatsToBoard(source,board,hero,2,1,gameState,Race[Race.UNDEAD]);
      const target=primaryUtils.grantRandomStats(source,board,hero,2,1,Race.UNDEAD,false,gameState);
      if(target)gameState.spectator.registerPowerTarget(source,target,board,hero,otherBoardHero);
    }};
    const globals=require(path.join(simDir,'dist/mechanics/player-global-effects')),increment=globals.incrementBattlecriesTriggeredThisGame;
    globals.incrementBattlecriesTriggeredThisGame=function(hero,board,gameState){
      const before=hero.globalInfo.BattlecriesTriggeredThisGame,result=increment.apply(this,arguments),
        marker=hero.currentCombatBattleScars;
      if(!currentCombatScarsScope(hero,gameState))return result;
      const after=hero.globalInfo.BattlecriesTriggeredThisGame;
      if(!Number.isSafeInteger(before)||!Number.isSafeInteger(after)||after<before){
        marker.unknown.push('combat-battle-scars-actual-global-unobserved');marker.globalAfter=null;marker.delta=null;return result;
      }
      marker.globalAfter=after;marker.delta=after-marker.globalBefore;marker.sdkDispatches.push({before,after,delta:after-before});
      for(const entity of board)syncCombatBattleScars(entity,hero);
      return result;
    };
    const buildHistoryCopy=primaryUtils.buildSingleBoardEntity,
      gemQuality=require('../../brain/gem-quality-combat'),
      castParameters=require('../../brain/tavern-cast-parameters');
    primaryUtils.buildSingleBoardEntity=function(cardId,hero,board,cards){
      const from=arguments[9],original=arguments[10],entity=buildHistoryCopy.apply(this,arguments),selected=cards?.cardsSource,
        frozen=selected?.immutable===true&&selected.sha256===SOURCE,
        layer=frozen&&from&&currentHistorySelfLayer(from,hero,cards);
      if(layer&&entity.cardId===layer.cardId)Object.defineProperty(entity,'currentHistorySelfScalingLayer',{
        configurable:true,enumerable:true,value:{...structuredClone(layer),entityId:entity.entityId}});
      if(frozen&&['BG35_150','BG35_150_G'].includes(entity.cardId)){
        const origin=from??original;
        entity.currentDemonBaitBattlecryDuration=origin
          ?origin.cardId===entity.cardId?origin.currentDemonBaitBattlecryDuration??null:null
          :require('../../brain/demon-bait-growth').originalBattlecryParameters(entity.cardId,cards)?.[0]??null;
      }
      // The fixed builder fills fresh summon slots with zero and omits
      // activity flags. Initialize only newly created originals. Copied,
      // transformed and reborn forms retain their current parameters.
      if(frozen&&!from&&!original&&!arguments[6]&&!arguments[11]?.referenceCardToUse){
        const cid=entity.cardId,gemSource=gemQuality.DEFS[cid],
          history=hero.handSelfCounterKnowledge?.TavernSpellsCastThisGame;
        let pair;
        if(gemSource&&gemQuality.definition(cid,id=>cards.getCard(id,false)))pair=gemSource.pair;
        if(/^BG36_318(?:_G)?$/.test(cid)&&Number.isSafeInteger(history)&&history>=0)
          pair=castParameters.originalParameters(cid,cards,hero.globalInfo.TavernSpellsCastThisGame)?.slice(0,2);
        if(pair?.every(value=>Number.isSafeInteger(value)&&value>=0)){
          [entity.scriptDataNum1,entity.scriptDataNum2]=pair;
          entity.silenced=false;
          entity.dormant=false;
          if(gemSource)entity.nativeOriginalCombatGemSource=true;
        }
      }
      return entity;
    };
    const births=require(path.join(simDir,'dist/simulation/add-minion-to-board')),add=births.addMinionToBoard,
      removeSelf= births.removeAurasFromSelf;
    births.removeAurasFromSelf=function(entity,board,hero,gameState,applyAttackAuras=true,applyHealthAuras=true,isOnBoard=true){
      const selected=gameState?.allCards?.cardsSource,layer=undead.boundHandLayer(entity),
        handRemoval=selected?.immutable===true&&selected.sha256===SOURCE&&gameState.phase!=='recruit'
          &&isOnBoard===false&&layer
          &&primaryUtils.hasCorrectTribe(entity,hero,Race.UNDEAD,gameState.anomalies,gameState.allCards),
        consumed=handRemoval?['attack','health'].filter((axis,i)=>(i===0?applyAttackAuras:applyHealthAuras)
          &&hero.globalInfo[i===0?'UndeadAttackBonus':'UndeadHealthBonus']>0
          &&Number.isSafeInteger(layer[axis])&&layer[axis]>=0):[];
      const historyLayer=selected?.immutable===true&&selected.sha256===SOURCE&&gameState.phase!=='recruit'
        ?currentHistorySelfLayer(entity,hero,gameState.allCards):null,
        historyAxes=historyLayer?['attack','health'].filter((axis,i)=>(i===0?applyAttackAuras:applyHealthAuras)
          &&!(historyLayer.strippedAxes||[]).includes(axis)):[];
      const result=removeSelf.apply(this,arguments);
      if(historyAxes.length){
        const marker={...historyLayer,strippedAxes:[...new Set([...(historyLayer.strippedAxes||[]),...historyAxes])]};
        for(const axis of historyAxes){const max=axis==='attack'?'maxAttack':'maxHealth';
          entity[max]=Math.max(entity[axis],entity[max]-historyLayer[axis]);marker[axis]=0;}
        marker.applied=marker.strippedAxes.length<2;
        Object.defineProperty(entity,'currentHistorySelfScalingLayer',{configurable:true,enumerable:true,value:marker});
      }
      if(consumed.length){
        const marker={...layer};for(const axis of consumed)marker[axis]=0;
        Object.defineProperty(entity,'currentUndeadPlayerBonus',{configurable:true,enumerable:true,value:marker});
      }
      return result;
    };
    births.addMinionToBoard=function(board,hero,otherBoard,otherHero,index,entity,gameState,applySelfAuras=true){
      const selected=gameState?.allCards?.cardsSource,handLayer=require('../../brain/undead-player-bonus').boundHandLayer(entity);
      if(selected?.immutable===true&&selected.sha256===SOURCE&&gameState.phase!=='recruit'&&applySelfAuras
        &&handLayer){
        // HAND totals already contain this historical own-player layer. The
        // native birth applies the current global amount after removing it.
        for(const [axis,maxAxis]of [['attack','maxAttack'],['health','maxHealth']])
          if(Number.isSafeInteger(handLayer[axis])&&handLayer[axis]>=0){
            entity[axis]-=handLayer[axis];entity[maxAxis]-=handLayer[axis];
          }
        delete entity.currentUndeadPlayerBonus;
      }
      const historyLayer=selected?.immutable===true&&selected.sha256===SOURCE&&gameState.phase!=='recruit'&&applySelfAuras
        ?currentHistorySelfLayer(entity,hero,gameState.allCards):null;
      if(historyLayer){
        // Bassgill carries the HAND layer; Aviator has already stripped it.
        // Consume only the still-applied axes before the original own spawn.
        for(const [axis,maxAxis]of [['attack','maxAttack'],['health','maxHealth']]){
          entity[axis]-=historyLayer[axis];entity[maxAxis]-=historyLayer[axis];
        }
        Object.defineProperty(entity,'currentHistorySelfScalingLayer',{configurable:true,enumerable:true,value:{...historyLayer,
          attack:0,health:0,applied:false,strippedAxes:['attack','health']}});
      }
      if(currentCombatScarsScope(hero,gameState))syncCombatBattleScars(entity,hero);
      return add.apply(this,arguments);
    };
    for(const [cardId,oldAmount] of [['BG27_016',8],['BG27_016_G',16]]){
      mappings[cardId]={...mappings[cardId],deathrattleEffect(source,input){
        const selected=input.gameState?.allCards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE||source.silenced===true||source.dormant===true)return;
        const current=balanceDefinition(input.gameState.allCards,cardId),
          pair=current?[current.tags.TAG_SCRIPT_DATA_NUM_1,current.tags.TAG_SCRIPT_DATA_NUM_2]:[oldAmount,oldAmount];
        if(input.gameState.phase==='recruit')return recruitShopDeathrattle(source,input,pair,stats);
        // A callback is one actual SDK application: Titus/Macaw/reborn repeats
        // belong to the dispatcher. This is a simulation delta, not a shop,
        // a global aura total, or a confirmed live installation.
        const hero=input.boardWithDeadEntityHero;
        (hero.currentCombatShopIncrements??=[]).push({sourceEntityId:source.entityId,sourceCardId:cardId,
          attack:pair[0],health:pair[1],effectKind:'permanent-all-shop-stats'});
      }};
    }
    for(const cardId of ['BG36_362','BG36_362_G']){
      mappings[cardId]={...mappings[cardId],deathrattleEffect(source,input){
        const cards=input.gameState?.allCards,selected=cards?.cardsSource;
        if(selected?.immutable!==true||selected.sha256!==SOURCE||source.silenced===true||source.dormant===true)return;
        const c=cards.getCard(cardId,false),f=_modDataCardCatalog.records[cardId],
          pair=source.shopDeathrattleObservedPair,hero=input.boardWithDeadEntityHero,
          bound=c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
            &&c.text===f.printed.templateText&&source.silenced===false&&source.dormant===false
            &&Array.isArray(pair)&&pair.length===2&&pair.every(n=>Number.isSafeInteger(n)&&n>=0);
        if(input.gameState.phase==='recruit'){
          if(!bound)throw Object.assign(Error('current-shop-deathrattle-parameters-unobserved:'+source.entityId),{sdkBoundary:true});
          return recruitShopDeathrattle(source,input,pair,stats);
        }
        // Only the observed current deathrattle is represented. The SDK owns
        // repeat dispatch; neither golden form nor the unknown Activate adds
        // another multiplier or changes current shop/global state.
        (hero.currentCombatShopIncrements??=[]).push({sourceEntityId:source.entityId,sourceCardId:cardId,
          effectKind:'permanent-all-shop-stats',...(bound?{attack:pair[0],health:pair[1]}:
            {status:'unmodeled',reason:'current-shop-deathrattle-parameters-unobserved:'+source.entityId})});
      }};
    }
  }
  const result = Object.freeze({ ...metadata, installed: true, hookSha256: Object.freeze({ ...hashes }),
    impliedMechanics: impliedHooked,
    scope: 'current fixed primary activity, Caretaker observed axes, Murcules own-kill current hand axes with native random/left targeting, even-tier source exclusion, ForestRover current global/Beetle stats, compound NestSwarmer global-growth then native summons, and AbyssalBruiser current axes in spawn/strip/cast; other modified/generated/midcombat and whole-battle/live acceptance separate' });
  installed.set(first, result);
  return result;
}
function recruitShopDeathrattle(source,input,pair,stats){
  const context=input.gameState.recruitShopDeathrattle;
  if(!context||context.ownerHero!==input.boardWithDeadEntityHero||!Array.isArray(context.board)
    ||!context.hero||typeof context.recordTribalShopBuff!=='function')
    throw Object.assign(Error('recruit-shop-deathrattle-context-unobserved'),{sdkBoundary:true});
  for(const target of context.board)stats.modifyStats(target,source,pair[0],pair[1],[],context.hero,input.gameState);
  context.recordTribalShopBuff(source,{attack:pair[0],health:pair[1]});
}
function recruitEvenTierBattlecry(hook,source,input){
  const current=currentTierImplementations.get(hook),f=_modDataCardCatalog.records[source.cardId],
    c=input.gameState.allCards.getCard(source.cardId,false);
  if(!current||!['BG31_853','BG31_853_G'].includes(source.cardId)||c?.dbfId!==f?.identity.dbfId
    ||c.text!==f.printed.templateText||c.type!=='Minion'||c.set!=='Battlegrounds')throw Error('fixed-even-tier-battlecry-source-unbound');
  if(source.silenced===true||source.dormant===true)return true;
  return current.call(hook,source,input);
}
function recruitBeetleBattlecry(hook,source,input){
  const current=currentBeetleImplementations.get(hook),c=input.gameState.allCards.getCard(source.cardId,false),
    f=_modDataCardCatalog.records[source.cardId],pair=[source.scriptDataNum3,source.scriptDataNum4];
  if(!current||!['BG31_801','BG31_801_G'].includes(source.cardId)||c?.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
    ||c.text!==f.printed.templateText||!f.printed.scriptSlots.every((v,i)=>(c.scriptNums?.[i]??null)===v))throw Error('fixed-beetle-battlecry-source-unbound');
  if(source.silenced===true||source.dormant===true)return true;
  if(source.silenced!==false||source.dormant!==false||!pair.every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('fixed-beetle-battlecry-current-pair-unbound');
  return current.call(hook,source,input);
}
function compoundBeetlePrimary(hook,method,source,input){
  const binding=currentCompoundBeetleImplementations.get(hook),c=input.gameState.allCards.getCard(source.cardId,false),
    f=_modDataCardCatalog.records[source.cardId],pair=[source.scriptDataNum3,source.scriptDataNum4];
  if(!binding||!['BG34_Giant_687','BG34_Giant_687_G'].includes(source.cardId)||!['battlecry','rally','deathrattleSpawn'].includes(method)
    ||c?.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==f.printed.templateText
    ||!f.printed.scriptSlots.every((v,i)=>(c.scriptNums?.[i]??null)===v))throw Error('fixed-compound-beetle-source-unbound');
  if(source.silenced===true||source.dormant===true)return method==='rally'?{dmgDoneByAttacker:0,dmgDoneByDefender:0}:method==='deathrattleSpawn'?[]:true;
  if(source.silenced!==false||source.dormant!==false||!pair.every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('fixed-compound-beetle-current-pair-unbound');
  const result=binding.methods[method].call(hook,source,input);
  if(method==='deathrattleSpawn')return result;
  const rally=method==='rally',board=rally?input.attackingBoard:input.board,hero=rally?input.attackingHero:input.hero,
    otherBoard=rally?input.defendingBoard:input.otherBoard,otherHero=rally?input.defendingHero:input.otherHero,
    quantity=source.cardId.endsWith('_G')?2:1,index=board.indexOf(source),indexFromRight=index<0?0:board.length-index-1,
    spawned=binding.spawn.spawnEntities('BG28_603t',quantity,board,hero,otherBoard,otherHero,input.gameState,source.friendly,false,false,false);
  binding.place.performEntitySpawns(spawned,board,hero,source,indexFromRight,otherBoard,otherHero,input.gameState);
  return result;
}
function recruitMrrgltonBattlecry(hook,source,input){
 const primary=currentMrrgltonBattlecry(hook);
 if(!primary||!mrrgltonIds.has(source.cardId))throw Error('fixed-mrrglton-current-source-unbound');
 return assertCurrentStatSource(source,input.gameState.allCards)?primary.call(hook,source,input):true;
}
module.exports = { install,installSeason15FallingSkyGolem,setCurrentTotalStats,assertCurrentStatSource,assertMamaBearStickerSource,assertAttackReplacementSource,assertSummonReplacementSource,prepareBattleScarsSide,assertBattleScarsSide,recruitEvenTierBattlecry,recruitBeetleBattlecry,compoundBeetlePrimary,recruitMrrgltonBattlecry,
 supportsCombatHandStatGrowth:cardId=>murculesIds.has(cardId)||morglIds.has(cardId)||winterfinnerIds.has(cardId) };
