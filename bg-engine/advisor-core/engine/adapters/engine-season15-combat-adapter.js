'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { compilePatchedModule } = require('../adapter-kit');
const { keysForBuild } = require('../../data/current-bonus-keywords');
const { SEASON_15_BUILD } = require('../../data/season-card-data');
const { knownCounter } = require('./engine-spell-siphon-adapter');
const { boundParameters, parameterTags, read: currentSlot } = require('../../data/current-script-slots');
const { exactVariants } = require('../../data/guide-rule-text');
const gemCombatQuality = require('../../data/gem-quality-combat-rules');

const installed = new WeakMap();
const observedDamageCap = new AsyncLocalStorage();
const volumizers = new Set(['BG34_170t', 'BG34_170t2', 'BG34_170t3',
  'BG34_170t_G', 'BG34_170t2_G', 'BG34_170t3_G']);
const inactive = source => source.silenced === true || source.dormant === true;
const nightmare = require('../../data/season15-nightmare-deathrattle');
const chameleonMark = 'BG37_321e';

function copiedDeathrattle(host, mark, gameState) {
  if (mark.cardId !== chameleonMark) return null;
  const card = gameState.allCards.getCardFromDbfId(mark.tagScriptDataNum2);
  if (!card?.mechanics?.includes('DEATHRATTLE')) {
    throw Object.assign(Error('chameleon-copied-deathrattle-unbound:' + (card?.id ?? 'unobserved')), {sdkBoundary:true});
  }
  const copy = {...host, cardId:card.id, enchantments:[], additionalCards:[]};
  for (let index = 0; index < 6; index++) copy['scriptDataNum' + (index + 1)] = card.scriptNums[index];
  return copy;
}

function modifyModule(file, edit) {
  const source = fs.readFileSync(file, 'utf8');
  return compilePatchedModule(file, edit(source), module);
}

function installActivityGates(location) {
  function patch(name, method, edit) {
    const file = location(name);
    const native = require(file);
    const adapted = modifyModule(file, edit);
    adapted.isInactiveSource = inactive;
    native[method] = adapted[method];
    return { native, adapted };
  }

  // Keep the attached triggers in the SDK's existing order and suppress the printed ability.
  const deathrattle = patch('simulation/deathrattle-spawns', 'spawnEntitiesFromDeathrattle', source => source
    .replace('].sort((a, b) => a.timing - b.timing)', '].map(mark => exports.nativeNightmareMark(deadEntity, mark)).sort((a, b) => a.timing - b.timing)')
    .replace('    for (const card of cards) {', `    const host = deadEntity;
    const hostTrigger = deathrattleTriggeredInput;
    for (const entry of cards) {
        if ((entry === host || entry.cardId === exports.chameleonMark) && exports.isInactiveSource(host)) continue;
        const copy = exports.copiedDeathrattle(host, entry, gameState);
        const card = copy ?? entry;
        const deadEntity = copy ?? host;
        const deathrattleTriggeredInput = copy ? { ...hostTrigger, deadEntity } : hostTrigger;`)
    .replace('onDeathrattleTriggered)(deathrattleTriggeredInput);', 'onDeathrattleTriggered)(hostTrigger);'));
  deathrattle.adapted.nativeNightmareMark = nightmare.nativeMark;
  deathrattle.adapted.chameleonMark = chameleonMark;
  deathrattle.adapted.copiedDeathrattle = copiedDeathrattle;
  deathrattle.adapted.spawnEntities = (...args) => deathrattle.native.spawnEntities(...args);
  const deathrattleUtils = require(location('simulation/deathrattle-utils'));
  const hasValidDeathrattle = deathrattleUtils.hasValidDeathrattle;
  deathrattleUtils.hasValidDeathrattle = function(source, hero, state) {
    // The client reuses the Recurring Nightmare enchantment with a different creator.
    if (source.enchantments?.some(mark => nightmare.nativeMark(source, mark) !== mark)) return true;
    if (inactive(source)) {
      return source.enchantments?.some(mark => deathrattleUtils.isValidDeathrattleEnchantment(mark.cardId)) === true;
    }
    if (source.enchantments?.some(mark => mark.cardId === chameleonMark)) return true;
    return hasValidDeathrattle.call(this, source, hero, state);
  };

  patch('simulation/start-of-combat/soc-minion', 'performStartOfCombatMinionsForPlayer', source => source.replace(
    '        hasProcessed = (0, soc_action_processor_1.performStartOfCombatAction)(minion.cardId, minion, input, true, undefined) || hasProcessed;',
    '        if (!exports.isInactiveSource(minion)) hasProcessed = (0, soc_action_processor_1.performStartOfCombatAction)(minion.cardId, minion, input, true, undefined) || hasProcessed;'));
  patch('mechanics/rally', 'triggerRally', source => source
    .replace('const isAttackerRallying = ', 'const isAttackerRallying = !exports.isInactiveSource(attacker) && ')
    .replace('if ((0, card_interface_1.hasRally)(onAttackImpl)) {',
      'if (!exports.isInactiveSource(attacker) && (0, card_interface_1.hasRally)(onAttackImpl)) {'));
  patch('simulation/deathrattle-on-trigger', 'onDeathrattleTriggered', source => source.replace(
    'if ((0, card_interface_1.hasOnDeathrattleTriggered)(onDeathrattleTriggered)) {',
    'if (!exports.isInactiveSource(boardEntity) && (0, card_interface_1.hasOnDeathrattleTriggered)(onDeathrattleTriggered)) {'));

  // The native death dispatcher keeps both printed stat auras and attached effects.
  const { gateEternalKnightRecipients } = require('./engine-native-death-hand-activity');
  const deathEffects = patch('simulation/deathrattle-effects', 'applyWheneverMinionDiesEffect', source => {
    const gnoll = 'board[i].cardId === card_ids_1.CardIds.RotHideGnoll_BG25_013 || board[i].cardId === card_ids_1.CardIds.RotHideGnoll_BG25_013_G';
    return gateEternalKnightRecipients(source).replace(`if (${gnoll})`, `if (!exports.isInactiveSource(board[i]) && (${gnoll}))`)
      .replace('const validDeathrattles = deadEntities', 'const validDeathrattles = deadEntities.filter(entity => !exports.isInactiveSource(entity))');
  });
  deathEffects.native.rememberDeathrattles = deathEffects.adapted.rememberDeathrattles;
}

function preserveUnknownSpellHistory(simDir) {
  const field = 'TavernSpellsCastThisGame';
  for (const [file, method, player, dispatch] of [
    ['input-sanitation', 'buildFinalInput', 'playerInfo.player', 'syncHandSpellSiphon'],
    ['simulation/auras', 'setImplicitDataHero', 'hero', 'syncHandSpellSiphon'],
  ]) {
    const filename = path.join(simDir, 'dist', file + '.js');
    const known = `(${player}.globalInfoKnownFields?.includes('${field}') || Number.isSafeInteger(${player}.handSelfCounterKnowledge?.${field}))`;
    const original = `(0, spell_siphon_1.${dispatch})(`;
    const adapted = modifyModule(filename, source => source.replace(original, `if (${known}) ${original}`));
    require(filename)[method] = adapted[method];
  }
  const { SpellSiphon } = require(path.join(simDir, 'dist/cards/impl/enchantments/spell-siphon.js'));
  const onSpawned = SpellSiphon.onSpawnedEnchantment;
  SpellSiphon.onSpawnedEnchantment = function(_source, _enchantment, input) {
    if (knownCounter(input.hero) !== null) return onSpawned.apply(this, arguments);
  };
}

function install({ simDir, Race, GameTag, magneticDefinition, secretRules }) {
  const location = name => path.join(simDir, 'dist', name + '.js');
  const sdk = name => require(location(name));
  const card = (file, name) => sdk('cards/impl/minion/' + file)[name];
  const utils = sdk('utils');
  if (installed.has(utils)) return installed.get(utils);
  // The generated hand gems are Tavern spells. The SDK hook incorrectly
  // dispatches Tavern callbacks for every gem while Bloodbinder is present.
  card('timewarped-bloodbinder', 'TimewarpedBloodbinder').playedBloodGemsOnAny = undefined;
  const damageCap = sdk('simulation/damage-cap');
  const getCombatDamageCap = damageCap.getCombatDamageCap;
  damageCap.getCombatDamageCap = (...args) => observedDamageCap.getStore() ?? getCombatDamageCap(...args);
  preserveUnknownSpellHistory(simDir);
  require('./engine-mrrglton-runtime-bindings').bindMrrgltonBattlecries(name=>location('cards/impl/minion/'+name));
  installActivityGates(location);
  require('./engine-season15-carried-minions').install(simDir);
  require('./engine-season15-native-shop-adapter').install(simDir, compilePatchedModule);

  const nightmareFile = location('cards/impl/minion/timewarped-nightmare');
  const currentNightmare = modifyModule(nightmareFile, source => source.replace(
    '            !NIGHTMARE_IDS.includes(entity.cardId) &&',
    '            !entity.dormant &&',
  )).TimewarpedNightmare;
  card('timewarped-nightmare', 'TimewarpedNightmare').deathrattleEffect = currentNightmare.deathrattleEffect;

  const timewarpedBassgill = location('cards/impl/minion/timewarped-bassgill');
  const filteredBassgill = modifyModule(timewarpedBassgill, require('./engine-hand-summon-filter').timewarpedBassgillMinions);
  require(timewarpedBassgill).TimewarpedBassgill.deathrattleSpawn = filteredBassgill.TimewarpedBassgill.deathrattleSpawn;

  const tavernSpells = sdk('mechanics/cast-tavern-spell');
  const blessingId = 'BG37_320';
  const castGoldrinnBlessing = (source, repeats, input) => {
    const casts = repeats * (source.cardId.endsWith('_G') ? 2 : 1);
    for (let count = 0; count < casts; count++) {
      tavernSpells.castTavernSpell(blessingId, { ...input, spellCardId: blessingId, source, target: null });
    }
  };
  card('timewarped-goldrinn', 'TimewarpedGoldrinn').deathrattleSpawn = (source, input) => {
    if (inactive(source)) return [];
    castGoldrinnBlessing(source, 2, {
      board: input.boardWithDeadEntity, hero: input.boardWithDeadEntityHero,
      otherBoard: input.otherBoard, otherHero: input.otherBoardHero, gameState: input.gameState,
    });
    return [];
  };
  card('timewarped-cage-gnawer', 'TimewarpedCageGnawer').onWheneverAnotherMinionAttacks = (source, input) => {
    const { attacker, attackingHero: hero, attackingBoard: board, defendingHero: otherHero,
      defendingBoard: otherBoard, gameState } = input;
    if (!inactive(source) && source !== attacker && utils.hasCorrectTribe(attacker, hero, Race.BEAST,
      gameState.anomalies, gameState.allCards)) {
      castGoldrinnBlessing(source, 1, { board, hero, otherBoard, otherHero, gameState });
    }
    return { dmgDoneByAttacker: 0, dmgDoneByDefender: 0 };
  };

  const primalfin = card('primalfin-lookout', 'PrimalfinLookout');
  const nativePrimalfin = primalfin.battlecry;
  primalfin.battlecry = function(source, input) {
    if (inactive(source)) return true;
    const { board, hero, gameState } = input;
    if (!board.some(unit => unit.entityId !== source.entityId && unit.health > 0 && !unit.dormant
      && utils.hasCorrectTribe(unit, hero, Race.MURLOC, gameState.anomalies, gameState.allCards))) return true;
    return nativePrimalfin.call(this, source, input);
  };

  const rage = sdk('cards/impl/hero-power/embrace-your-rage').EmbraceYourRage;
  const startRage = rage.startOfCombat;
  rage.startOfCombat = function(source, input) {
    const hero = input.playerEntity;
    const power = hero.heroPowers.find(p => p.cardId === 'TB_BaconShop_HP_103' && p.used);
    if (!power || (typeof power.info === 'string' && power.info.length)) return startRage.call(this,source,input);
    const tier = hero.tavernTier;
    if (!Number.isInteger(tier) || !input.gameState.cardsData.minionsForTier[tier]?.length
      || input.playerBoard.length >= 7) return false;
    const previous = power.info;
    power.info = input.gameState.cardsData.getRandomMinionForTavernTier(tier);
    try { return startRage.call(this,source,input); }
    finally { power.info = previous; }
  };

  const stats = sdk('simulation/stats');
  const cardsData = sdk('cards/cards-data');
  const { cardMappings } = sdk('cards/impl/_card-mappings');
  const printedSlots = (source, gameState) => gameState.allCards.getCard(source.cardId).scriptNums;
  const matchesCurrentText = (source, gameState, pair) => source.cardText == null
    || exactVariants(gameState.allCards.getCard(source.cardId).text, parameterTags(pair)).includes(source.cardText);
  const scriptSlots = (source, gameState) => {
    const values = Array.from({ length: 6 }, (_, index) => source['scriptDataNum' + (index + 1)]);
    // Fresh SDK summons have no input slots. Initial or copied bodies keep their own values.
    return source.inInitialState !== true && values.every(value => value == null)
      ? printedSlots(source, gameState) : values;
  };
  card('timewarped-phalanx', 'TimewarpedPhalanx').deathrattleEffect = (source, input) => {
    const { boardWithDeadEntity, boardWithDeadEntityHero, gameState } = input;
    const pair = boundParameters(scriptSlots(source, gameState), 2);
    if (!pair || !matchesCurrentText(source, gameState, pair)) {
      throw Object.assign(Error('phalanx-current-pair-unobserved:' + source.cardId), { sdkBoundary: true });
    }
    utils.grantStatsToMinionsOfEachType(source, boardWithDeadEntity, boardWithDeadEntityHero, ...pair, gameState);
  };
  for (const [hook, method, owner, noOp] of [
    [card('sanguine-refiner', 'SanguineRefiner'), 'rally', 'attackingHero',
      () => ({ dmgDoneByAttacker: 0, dmgDoneByDefender: 0 })],
    [card('sanguine-champion', 'SanguineChampion'), 'deathrattleSpawn', 'boardWithDeadEntityHero', () => []],
  ]) {
    hook[method] = (source, input) => {
      if (inactive(source)) return noOp();
      const pair = boundParameters(scriptSlots(source, input.gameState), 2);
      if (!pair || !matchesCurrentText(source, input.gameState, pair)) {
        throw Object.assign(Error('gem-combat-quality-current-source-unbound:' + source.cardId), { sdkBoundary: true });
      }
      const info = input[owner].globalInfo;
      info.BloodGemAttackBonus += pair[0];
      info.BloodGemHealthBonus += pair[1];
      return noOp();
    };
  }
  const timewarpedJazzer = card('timewarped-jazzer', 'TimewarpedJazzer');
  const nativeJazzerDeathrattle = timewarpedJazzer.deathrattleSpawn;
  timewarpedJazzer.deathrattleSpawn = (source, input) => {
    if (inactive(source)) return [];
    const pair = gemCombatQuality.parameters(source.cardId, [null, source.scriptDataNum2], source.cardText);
    if (!pair || !gemCombatQuality.definition(source.cardId, id => input.gameState.allCards.getCard(id))) {
      throw Object.assign(Error('gem-combat-quality-current-source-unbound:' + source.cardId), { sdkBoundary: true });
    }
    const info = input.boardWithDeadEntityHero.globalInfo;
    const before = info.BloodGemHealthBonus;
    const result = nativeJazzerDeathrattle(source, input);
    info.BloodGemHealthBonus = before + pair[1];
    return result;
  };
  const bonusKeywords = keysForBuild(SEASON_15_BUILD).map(tag =>
    tag === 'KEYWORD_RESILIENT' ? cardsData.RESILIENT_KEYWORD : GameTag[tag]);
  cardsData.validBonusKeywords = bonusKeywords;
  const amberFile = location('cards/impl/minion/amber-guardian');
  const correctedAmber = modifyModule(amberFile, source => source.replace(
    '                else {\n                    otherDragon.extraDivineShieldCharges = 0;\n                }\n',
    '',
  )).AmberGuardian;
  card('amber-guardian', 'AmberGuardian').startOfCombat = correctedAmber.startOfCombat;

  const bubblebotFile = location('cards/impl/minion/timewarped-bubblebot');
  const currentBubblebot = modifyModule(bubblebotFile, source => source.replace(
    '        const extra = 2 * g(minion.cardId);',
    '        const extra = input.gameState.allCards.getCard(minion.cardId).scriptNums[0];'
  )).TimewarpedBubblebot;
  card('timewarped-bubblebot', 'TimewarpedBubblebot').startOfCombat = currentBubblebot.startOfCombat;

  const henchman = card('loyal-henchman', 'LoyalHenchman');
  const onHenchmanKill = henchman.onMinionKilled;
  henchman.onMinionKilled = function(source,input) {
    if(input.gameState.phase==='recruit'||inactive(source)){
      return {dmgDoneByAttacker:0,dmgDoneByDefender:0};
    }
    return onHenchmanKill.call(this,source,input);
  };
  card('hackerfin', 'Hackerfin').battlecry = (source, input) => {
    if (inactive(source)) return true;
    const { board, hero, gameState } = input;
    const times = 1 + bonusKeywords.filter(keyword => board.some(entity => cardsData.hasKeyword(entity, keyword))).length;
    const [attack, health] = printedSlots(source, gameState);
    for (const target of board) {
      if (target.entityId !== source.entityId) {
        stats.modifyStats(target, source, attack * times, health * times, board, hero, gameState);
      }
    }
    return true;
  };

  const rallyResult = () => ({ dmgDoneByAttacker: 0, dmgDoneByDefender: 0 });
  card('the-last-one-standing', 'TheLastOneStanding').rally = (source, input) => {
    if (inactive(source)) return rallyResult();
    const { attackingBoard, attackingHero, gameState } = input;
    const [attackStep, healthStep] = printedSlots(source, gameState);
    let attack = source.scriptDataNum1 ?? (source.inInitialState ? null : attackStep);
    let health = source.scriptDataNum2 ?? (source.inInitialState ? null : healthStep);
    if (![attack, health].every(value => Number.isSafeInteger(value) && value >= 0)) {
      throw Object.assign(Error('last-standing-current-pair-unobserved:' + source.cardId), { sdkBoundary: true });
    }
    const repetitions = source.cardId === 'BG34_320_G' ? 2 : 1;
    for (let pass = 0; pass < repetitions; pass++) {
      // In both client locales the golden form repeats the buff and its
      // improvement together. Each pass uses the SDK's own fresh selection.
      utils.grantStatsToMinionsOfEachType(source, attackingBoard, attackingHero, attack, health, gameState);
      attack += attackStep;
      health += healthStep;
      source.scriptDataNum1 = attack;
      source.scriptDataNum2 = health;
    }
    return rallyResult();
  };

  const tormentor=card('tainted-tormentor','TaintedTormentor');
  const buffAberration=tormentor.onOtherSpawned;
  tormentor.onOtherSpawned=(source,input)=>{
    const {hero,spawned,gameState}=input;
    if(inactive(source))return;
    // The SDK fills absent global counters with zero. Require the original observation only for a qualifying birth.
    if(hero.handSelfCounterKnowledge?.CardsDiscardedThisGame==null
      &&utils.hasCorrectTribe(spawned,hero,Race.ABERRATION,gameState.anomalies,gameState.allCards))
      throw Object.assign(Error('tormentor-discard-history-unobserved'),{sdkBoundary:true});
    return buffAberration(source,input);
  };

  card('lurking-leviathan', 'LurkingLeviathan').onOtherSpawned = (source, input) => {
    const { spawned, hero, board, gameState } = input;
    if (inactive(source) || source.entityId === spawned.entityId
        || !utils.hasCorrectTribe(spawned, hero, Race.BEAST, gameState.anomalies, gameState.allCards)) return;
    const step = printedSlots(source, gameState)[1];
    const attack = source.scriptDataNum2 ?? (source.inInitialState ? null : step);
    if (!Number.isSafeInteger(attack) || attack < 0)
      throw Object.assign(Error('leviathan-current-attack-unobserved:' + source.cardId), { sdkBoundary:true });
    stats.modifyStats(spawned, source, attack, 0, board, hero, gameState);
    source.scriptDataNum1 = attack;
    source.scriptDataNum2 = attack + step;
  };

  const kodoFile = location('cards/impl/minion/stalwart-kodo');
  const correctedKodo = modifyModule(kodoFile, source => source.replace(' ? 4 : 2;', ' ? 3 : 2;')).StalwartKodo;
  card('stalwart-kodo', 'StalwartKodo').afterOtherSpawned = (source, input) => {
    if (!inactive(source) && source.entityId !== input.spawned.entityId) correctedKodo.afterOtherSpawned(source, input);
  };

  const salvagerFile = location('cards/impl/minion/stitched-salvager');
  const correctedSalvager = modifyModule(salvagerFile, source => source.replace(
    '                destroy(right);\n            }',
    '                destroy(right);\n            } else {\n                minion.memory.pop();\n            }',
  )).StitchedSalvager;
  card('stitched-salvager', 'StitchedSalvager').startOfCombat = correctedSalvager.startOfCombat;

  // The current catalog already spawns the printed 1/1 tentacle.
  // Keep both the existing tentacles and the callbacks applied to new ones.
  const underrotFile = location('cards/impl/minion/underrot-spawn');
  const correctedUnderrot = modifyModule(underrotFile, source => source.replace(
    /        for \(const tentacle of input\.boardWithDeadEntity\.filter\(\(e\) => e\.cardId === tentacleId\)\) \{[\s\S]*?\n        \}\n/,
    '',
  )).UnderrotSpawn;
  card('underrot-spawn', 'UnderrotSpawn').deathrattleSpawn = correctedUnderrot.deathrattleSpawn;

  const hopebringer = card('hopebringer', 'Hopebringer');
  hopebringer.startOfCombat = (source, input) => {
    if (inactive(source)) return true;
    const { playerBoard, playerEntity, gameState } = input;
    const [baseAttack, baseHealth] = printedSlots(source, gameState);
    for (const target of playerBoard) {
      stats.modifyStats(target, source, source.scriptDataNum1 ?? baseAttack, source.scriptDataNum2 ?? baseHealth,
        playerBoard, playerEntity, gameState);
    }
    return true;
  };
  hopebringer.onDivineShieldUpdated = (source, input) => {
    if (inactive(source) || input.previousValue !== true || input.newValue !== false) return;
    const [baseAttack, baseHealth] = printedSlots(source, input.gameState);
    source.scriptDataNum1 = (source.scriptDataNum1 ?? baseAttack) + baseAttack;
    source.scriptDataNum2 = (source.scriptDataNum2 ?? baseHealth) + baseHealth;
  };

  card('showy-cyclist', 'ShowyCyclist').deathrattleSpawn = (source, input) => {
    if (inactive(source)) return [];
    const { boardWithDeadEntity: board, boardWithDeadEntityHero: hero, gameState } = input;
    const [, attack, , health] = printedSlots(source, gameState);
    utils.addStatsToAliveBoard(source, board, hero, source.scriptDataNum2 ?? attack, source.scriptDataNum4 ?? health,
      gameState, Race[Race.NAGA]);
    return [];
  };

  card('ship-master-eudora', 'ShipMasterEudora').deathrattleSpawn = (source, input) => {
    if (inactive(source)) return [];
    const { boardWithDeadEntity: board, boardWithDeadEntityHero: hero, gameState } = input;
    const [attack, health] = printedSlots(source, gameState);
    const count = source.cardId === 'BG33_828_G' ? 2 : 1;
    for (let index = 0; index < count; index++) utils.addStatsToBoard(source, board, hero, attack, health, gameState);
    return [];
  };

  card('roaring-rallier', 'RoaringRallier').onWheneverAnotherMinionAttacks = (source, input) => {
    const { attacker, attackingBoard, attackingHero, gameState } = input;
    if (!inactive(source) && source !== attacker
        && utils.hasCorrectTribe(attacker, attackingHero, Race.DRAGON, gameState.anomalies, gameState.allCards)) {
      const [baseAttack, baseHealth] = printedSlots(source, gameState);
      stats.modifyStats(attacker, source, source.scriptDataNum1 ?? baseAttack, source.scriptDataNum2 ?? baseHealth,
        attackingBoard, attackingHero, gameState);
    }
    return rallyResult();
  };

  const deity = sdk('simulation/deity');
  const aphlass = card('harbinger-aphlass', 'HarbingerAphlass');
  aphlass.onDiscard = (source, input) => {
    if (inactive(source)) return;
    const [attackStep, healthStep] = printedSlots(source, input.gameState);
    const attack = source.scriptDataNum1 ?? attackStep;
    const health = source.scriptDataNum2 ?? healthStep;
    deity.buffYourDeity(input.hero, input.board, source, attack, health, input.gameState);
    source.scriptDataNum3 = attack;
    source.scriptDataNum4 = health;
    source.scriptDataNum1 = attack + attackStep;
    source.scriptDataNum2 = health + healthStep;
  };

  const converter = card('faceless-converter', 'FacelessConverter');
  const nativeConverter = converter.deathrattleEffect;
  converter.deathrattleEffect = function(source, input) {
    if (inactive(source)) return;
    const { gameState } = input;
    const owned = gameState.phase === 'recruit' && gameState.recruitCurrentDeitySources?.find(entity =>
      entity.id === source.entityId && entity.cardId === source.cardId);
    const observed = owned ? [currentSlot(owned, 1).value, currentSlot(owned, 2).value] : source.deityEventObservedPair;
    const [attack, health] = observed ?? [];
    if (!Number.isInteger(attack) || !Number.isInteger(health)) return nativeConverter.apply(this, arguments);
    deity.buffYourDeity(input.boardWithDeadEntityHero, input.boardWithDeadEntity, source,
      attack, health, gameState);
  };
  const nativeConverterUpdate = converter.onGlobalInfoUpdated;
  converter.onGlobalInfoUpdated = function(source, input) {
    if (inactive(source)) return;
    const [attack, health] = source.deityEventObservedPair ?? [];
    if (!Number.isInteger(attack) || !Number.isInteger(health)) return nativeConverterUpdate.apply(this, arguments);
    const [attackStep, healthStep] = printedSlots(source, input.gameState);
    const delta = input.values.filter(value => value.type === 'TavernSpellsCastThisGame')
      .reduce((sum, value) => sum + value.newValue - value.oldValue, 0);
    source.scriptDataNum1 += attackStep * delta;
    source.scriptDataNum2 += healthStep * delta;
    source.deityEventObservedPair = [source.scriptDataNum1, source.scriptDataNum2];
  };

  for (const [cardId,rule] of require('../../data/graverobber-marks').marks) {
    cardMappings[cardId]={ cardIds:[cardId], deathrattleSpawnEnchantmentEffect(enchantment,source,input) {
      if (inactive(source)) return [];
      const { boardWithDeadEntity:board, boardWithDeadEntityHero:hero, otherBoard, otherBoardHero, gameState }=input;
      if (board.length>=7) return [];
      const donor=enchantment.graverobberCopy;
      if (!donor) throw Object.assign(Error('fading-image-copy-body-unobserved'),{sdkBoundary:true});
      const payload={...utils.copyEntity(donor),pendingAttackBuffs:[]};
      return sdk('simulation/deathrattle-spawns').spawnEntities(donor.cardId,rule.count,board,hero,otherBoard,otherBoardHero,
        gameState,source.friendly,true,false,true,payload);
    }};
  }

  const czarinaFile = location('cards/impl/minion/charging-czarina');
  const czarina = card('charging-czarina', 'ChargingCzarina');
  const nativeCzarina = modifyModule(czarinaFile, source => source
    .replace('const mult = entity.cardId === card_ids_1.CardIds.ChargingCzarina_BG28_741_G ? 2 : 1;',
      'const attack = exports.currentCzarinaAttack(entity, input.gameState);')
    .replaceAll('chargingCzarinaAttackBuff * mult', 'attack'));
  nativeCzarina.currentCzarinaAttack = (entity, gameState) => {
    const pair = boundParameters(scriptSlots(entity, gameState), 1, { allowUnusedZero: true });
    if (!pair || !matchesCurrentText(entity, gameState, pair)) {
      throw Object.assign(Error('czarina-current-source-unbound:' + entity.cardId), { sdkBoundary: true });
    }
    return pair[0];
  };
  czarina.onTavernSpellCast = function(source, input) {
    if (input.source === input.hero && !inactive(source))
      return nativeCzarina.ChargingCzarina.onTavernSpellCast.call(this, source, input);
  };

  const magnetize = sdk('simulation/magnetize');
  const muscle = card('timewarped-muscle-o-tron', 'TimewarpedMuscleOTron');
  const advanceMuscle = muscle.onAfterMagnetizeToSelf;
  muscle.onAfterMagnetizeToSelf = (target, input) => {
    if (target === input.magnetizeTarget && !inactive(target)) advanceMuscle(target, input);
  };
  muscle.onMissionComplete = (target, { board, hero, gameState }) => {
    const { currentMissionReward } = require('../../data/season15-mission-rewards');
    const factor = currentMissionReward(target.cardId, {}).effects[0].multiplier - 1;
    stats.modifyStats(target, target, target.attack * factor, target.health * factor, board, hero, gameState);
  };
  const afterDonorHook = '                const onAfterMagnetizeImpl = _card_mappings_1.cardMappings[modularBoardEntity.cardId];';
  const adaptedMagnetize = modifyModule(location('simulation/magnetize'), source => source.replace(afterDonorHook,
    '                exports.advanceMagnetizedHost(target, modularBoardEntity, board, hero, gameState);\n' + afterDonorHook));
  adaptedMagnetize.advanceMagnetizedHost = (target, donor, board, hero, gameState) => {
    if (!muscle.cardIds.includes(target.cardId) || inactive(target)
      || !utils.hasCorrectTribe(donor, hero, Race.MECH, gameState.anomalies, gameState.allCards)) return;
    if (target.inInitialState && target.scriptDataNum1 == null) {
      throw Object.assign(Error('magnetic-mission-current-progress-unobserved'), { sdkBoundary: true });
    }
    muscle.onAfterMagnetizeToSelf(target, { magnetizeTarget: target, board, hero, gameState });
  };
  magnetize.magnetizeToTarget = adaptedMagnetize.magnetizeToTarget;
  card('glambot', 'Glambot').onTavernSpellCast = (source, input) => {
    const { target, board, hero, otherBoard, otherHero, gameState } = input;
    const { allCards, anomalies } = gameState;
    if (input.source !== hero || !target || source.silenced || source.dormant
        || !utils.hasCorrectTribe(target, hero, Race.MECH, anomalies, allCards)) return;
    const pair = boundParameters(scriptSlots(source, gameState), 2, { allowUnusedZero: true });
    if (!pair || !matchesCurrentText(source, gameState, pair)) {
      throw Object.assign(Error('glambot-current-source-unbound:' + source.cardId), { sdkBoundary: true });
    }
    const [attack, health] = pair;
    const token = allCards.getCard('BG31_171t');
    const satellite = { ...token, attack, health, enchantmentDbfId: token.enchantmentDbfId ?? token.tags.UNKNOWN_2787 };
    const count = source.cardId === 'BG36_853_G' ? 2 : 1;
    for (let index = 0; index < count; index++) {
      magnetize.magnetizeToTarget([target], source, [satellite], board, hero, otherBoard, otherHero, gameState);
    }
  };

  const random = sdk('services/utils');
  const { pickRandom } = random;
  card('lovesick-balladist', 'LovesickBalladist').battlecry = (source, input) => {
    if (inactive(source)) return true;
    const { board, hero, otherBoard, otherHero, gameState } = input;
    const { allCards, anomalies } = gameState;
    const [baseAttack, baseHealth] = printedSlots(source, gameState);
    const attack = source.scriptDataNum1 ?? (source.inInitialState ? null : baseAttack);
    const health = source.scriptDataNum2 ?? (source.inInitialState ? null : baseHealth);
    if (attack === null || health === null) {
      throw Error(`unknown-current-combat-input:balladist:${source.entityId}:balladist-current-tuple`);
    }
    const targets = [...board, ...otherBoard].filter(target =>
      utils.hasCorrectTribe(target, board.includes(target) ? hero : otherHero, Race.PIRATE, anomalies, allCards));
    const count = source.cardId === 'BG26_814_G' ? 2 : 1;
    for (let index = 0; index < count; index++) {
      const target = random.pickRandom(targets);
      if (target) {
        const friendly = board.includes(target);
        stats.modifyStats(target, source, attack, health, friendly ? board : otherBoard,
          friendly ? hero : otherHero, gameState);
      }
    }
    return true;
  };

  const isVolumizer = utils.isVolumizer;
  utils.isVolumizer = (cardId, ...args) => volumizers.has(cardId) || isVolumizer(cardId, ...args);
  magnetize.getMagnetizations = (entity, gameState) => entity.enchantments.filter(enchantment =>
    magneticDefinition(gameState.allCards.getCard(enchantment.cardId, false))).length;

  const simulator = location('simulation/simulator');
  const survivalMissions = sdk('simulation/mission');
  const adaptedSimulator = modifyModule(simulator, source => source
    .replaceAll('this.gameState.applyIceBlock && damage > 0 &&',
      'this.gameState.applyIceBlock && losingHero?.hpLeft > 0 && damage >= losingHero.hpLeft &&')
    .replace('let playerBoard = playerState.board;', `const pendingMissions = exports.pendingSurvivalMissions(playerState.board, opponentState.board);
        let playerBoard = playerState.board;`)
    .replace('if (areBothBoards0Attack) {', `if (areBothBoards0Attack) {
                exports.completeSurvivalMissions(pendingMissions, playerState.board, playerState.player, this.gameState);
                exports.completeSurvivalMissions(pendingMissions, opponentState.board, opponentState.player, this.gameState);`)
    .replace(/if \(playerEntity && opponentEntity\) \{\s*\(0, mission_1\.advanceSurvivedCombatMissions\)[^\n]*\s*\(0, mission_1\.advanceSurvivedCombatMissions\)[^\n]*\s*\}/,
      `if (!this.hasShowShortCircuitWarning) {
            exports.completeSurvivalMissions(pendingMissions, playerBoard, playerEntity, this.gameState);
            exports.completeSurvivalMissions(pendingMissions, opponentBoard, opponentEntity, this.gameState);
        }`));
  adaptedSimulator.pendingSurvivalMissions = (friendly, enemy) => new Map([...friendly, ...enemy]
    .filter(source => (source.cardId === 'BG30_103' || source.cardId === 'BG30_103_G') && source.scriptDataNum1 === 1)
    .map(source => [source, source.cardId]));
  adaptedSimulator.completeSurvivalMissions = (pending, board, hero, gameState) => {
    if (!hero || !pending.size) return;
    for (const source of board) {
      if (pending.get(source) === source.cardId && source.scriptDataNum1 === 1
        && source.health > 0 && !source.definitelyDead && !inactive(source)) {
        survivalMissions.advanceMission(source, 1, { hero, board, gameState });
      }
    }
  };
  require(simulator).Simulator.prototype.simulateSingleBattle = adaptedSimulator.Simulator.prototype.simulateSingleBattle;
  const secrets = sdk('simulation/secrets');
  secrets.handleSplittingImage = (...args) => secrets.handlePackTactics(...args, secretRules.SPLITTING_IMAGE);
  const deathEffects = location('simulation/death-effects');
  const deathHook = modifyModule(deathEffects, source => source
    .replace('            case card_ids_1.CardIds.Redemption_TB_Bacon_Secrets_10:',
      `            case 'TB_Bacon_Secrets_11': {
                const [, secondDeath] = gameState.sharedState.deaths.filter(entity => entity.friendly === deadEntity.friendly);
                if (secondDeath?.entityId !== deadEntity.entityId || boardWithDeadEntity.length + allSpawns.length >= 7) break;
                const revived = (0, deathrattle_spawns_1.spawnEntities)(deadEntity.cardId, 1, boardWithDeadEntity, boardWithDeadEntityHero,
                    otherBoard, otherBoardHero, gameState, deadEntity.friendly, true, false, true);
                secret.triggered = true;
                allSpawns.push(...revived);
                gameState.spectator.registerPowerTarget(secret, revived[0], boardWithDeadEntity, null, null);
                break;
            }
            case card_ids_1.CardIds.Redemption_TB_Bacon_Secrets_10:`)
    .replace(/case card_ids_1\.CardIds\.Effigy_TB_Bacon_Secrets_05:[\s\S]*?(?=\n        })/,
      `case card_ids_1.CardIds.Effigy_TB_Bacon_Secrets_05:
                throw Object.assign(Error("${secretRules.EFFIGY_POOL_UNBOUND}"), { sdkBoundary: true });`));
  require(deathEffects).applyAfterDeathEffects = deathHook.applyAfterDeathEffects;

  const snapper = card('sharptooth-snapper', 'SharptoothSnapper');
  snapper.startOfCombat = source => {
    if (!inactive(source)) source.abiityChargesLeft = source.cardId === 'BG32_201_G' ? 2 : 1;
    return { hasTriggered: false, shouldRecomputeCurrentAttacker: false };
  };

  // These callbacks arm a single deferred ability, including when the native
  // Start of Combat dispatcher invokes the same source more than once.
  for (const [file, name, queue, sourceKey] of [
    ['prototype-builder', 'PrototypeBuilder', 'PrototypeBuilderPending', 'builderEntityId'],
    ['diremuck-forager', 'DiremuckForager', 'DiremuckPendingSummons', 'foragerEntityId'],
  ]) {
    const mapping = card(file, name), arm = mapping.startOfCombat;
    mapping.startOfCombat = function (source, input) {
      if (input.playerEntity.globalInfo[queue]?.some(entry => entry[sourceKey] === source.entityId)) return false;
      return arm.call(this, source, input);
    };
  }
  const prototypeFile = location('cards/impl/minion/prototype-builder');
  const prototypeSummons = modifyModule(prototypeFile, source => source
    .replace('!builder || builder.health <= 0 || builder.definitelyDead',
      '!builder || builder.health <= 0 || builder.definitelyDead || exports.isInactive(builder)')
    .replace(/        \(0, spawns_1\.performEntitySpawns\)[\s\S]*?        summonedAny = true;/,
      `        const summoned = (0, spawns_1.performEntitySpawns)(spawned, playerBoard, playerEntity, builder, Math.max(0, indexFromRight), opponentBoard, opponentEntity, gameState);
        for (const automaton of summoned) {
            exports.grantPrototypeKeywords(builder, automaton, playerBoard, playerEntity, opponentEntity, gameState);
        }
        summonedAny = summoned.length > 0 || summonedAny;`));
  prototypeSummons.isInactive = inactive;
  const keywordApi = require('./engine-recruit-keyword-adapter').load(simDir);
  const prototypeKeywordGrants = new Map([
    [GameTag.TAUNT, keywordApi.taunt.updateTaunt],
    [GameTag.DIVINE_SHIELD, (entity, value, board, hero, otherHero, state) =>
      sdk('keywords/divine-shield').updateDivineShield(entity, board, hero, otherHero, value, state)],
    [GameTag.REBORN, keywordApi.reborn.updateReborn],
    [GameTag.VENOMOUS, keywordApi.venomous.updateVenomous],
    [GameTag.WINDFURY, keywordApi.windfury.updateWindfury],
    [cardsData.RESILIENT_KEYWORD, keywordApi.updateResilient],
  ]);
  prototypeSummons.grantPrototypeKeywords = (builder, automaton, board, hero, otherHero, state) => {
    for (const keyword of bonusKeywords) {
      if (cardsData.hasKeyword(builder, keyword) && !cardsData.hasKeyword(automaton, keyword)) {
        prototypeKeywordGrants.get(keyword)(automaton, true, board, hero, otherHero, state);
      }
    }
  };
  require(prototypeFile).handlePrototypeBuilderPendingSummons = prototypeSummons.handlePrototypeBuilderPendingSummons;

  const crocheted = sdk('cards/impl/trinket/crocheted-sungill').CrochetedSungill;
  const pendingSungills = new WeakMap();
  const { isHandMinionCandidate } = sdk('services/hand-minion-priority');
  const { spawnEntities } = sdk('simulation/deathrattle-spawns');
  const { performEntitySpawns } = sdk('simulation/spawns');
  const { removeAurasFromSelf } = sdk('simulation/add-minion-to-board');
  delete crocheted.onAfterDeath;
  crocheted.startOfCombatTiming = 'start-of-combat';
  crocheted.startOfCombat = (trinket, input) => {
    const { playerEntity: hero, playerBoard: board, gameState } = input;
    const candidates = hero.hand.filter(entity => Number.isFinite(entity.health) && entity.health > 0
      && isHandMinionCandidate(entity, id => gameState.allCards.getCard(id, false)?.type?.toUpperCase()));
    const highest = Math.max(...candidates.map(entity => entity.health));
    const target = pickRandom(candidates.filter(entity => entity.health === highest));
    if (!target) return false;
    stats.modifyStats(target, trinket, 4, 4, board, hero, gameState);
    pendingSungills.set(trinket, target);
    return true;
  };

  const summons = location('simulation/summon-when-space');
  const summonHook = modifyModule(summons, source => source.replace(
    /const handleBoonOfBeetlesForPlayer = [\s\S]+?(?=const handleStableAmalgamationForPlayer)/,
    `const handleBoonOfBeetlesForPlayer = (board, hero, otherBoard, otherHero, gameState) => {
      let summoned = false;
      for (const secret of hero.secrets.filter(entity => entity.cardId === card_ids_1.CardIds.BoonOfBeetles_BG28_603)) {
        while (secret.triggersLeft > 0) {
          const spawns = handleSummon(board, hero, otherBoard, otherHero, gameState, card_ids_1.CardIds.BoonOfBeetles_BeetleToken_BG28_603t, 0, true);
          if (!spawns) return summoned;
          for (const minion of spawns) (0, taunt_1.updateTaunt)(minion, true, board, hero, otherHero, gameState);
          secret.triggersLeft--;
          summoned = true;
        }
      }
      return summoned;
    };
`).replace(
    '    return shouldRecomputeCurrentAttacker;\n};\nconst handleSharptoothSnapperForPlayer',
    `    for (const trinket of targetEntity.trinkets) {
        shouldRecomputeCurrentAttacker =
            (0, exports.handleCrochetedSungill)(trinket, playerBoard, playerEntity, opponentBoard, opponentEntity, gameState)
                || shouldRecomputeCurrentAttacker;
    }
    return shouldRecomputeCurrentAttacker;
};
const handleSharptoothSnapperForPlayer`
  ).replace(
    '        entity.abiityChargesLeft--;\n',
    ''
  ).replace(
    '        candidates.forEach((t) => (t.attackImmediately = true));',
    '        entity.abiityChargesLeft--;\n        candidates.forEach((t) => (t.attackImmediately = true));'
  ).replace('while (playerBoard.length < 7 && entity.abiityChargesLeft > 0) {',
    'while (playerBoard.length < 7 && entity.abiityChargesLeft > 0 && entity.health > 0 && !entity.definitelyDead && !exports.isInactive(entity)) {'
  ).replace(
    '        heroPower.activated = true;\n    }\n    return true;\n};\nconst handleFrostwolfFervorForPlayer',
    '        heroPower.activated = true;\n        return true;\n    }\n    return false;\n};\nconst handleFrostwolfFervorForPlayer'
  ).replaceAll(
    '    if (playerBoard.length < 7) {\n        heroPower.activated = true;\n        const target =',
    '    if (playerBoard.length < 7) {\n        const target ='
  ).replaceAll(
    '            (0, attack_order_1.inheritAttackOrderBesideRightNeighbor)(spawns, target, entityToTheRight);\n            gameState.spectator.registerPowerTarget',
    '            (0, attack_order_1.inheritAttackOrderBesideRightNeighbor)(spawns, target, entityToTheRight);\n            heroPower.activated = true;\n            gameState.spectator.registerPowerTarget'
  ));
  summonHook.isInactive = inactive;
  summonHook.handleCrochetedSungill = (trinket, board, hero, otherBoard, otherHero, gameState) => {
    const target = pendingSungills.get(trinket);
    if (!target || board.length >= 7 || target.locked || !hero.hand.includes(target)) return false;
    const copy = utils.copyEntity(target);
    removeAurasFromSelf(copy, board, hero, gameState, true, true, false);
    const candidates = spawnEntities(copy.cardId, 1, board, hero, otherBoard, otherHero, gameState,
      hero.friendly, false, false, true, copy);
    target.locked = true;
    pendingSungills.delete(trinket);
    const summoned = performEntitySpawns(candidates, board, hero, trinket, 0, otherBoard, otherHero, gameState);
    return summoned.length > 0;
  };
  require(summons).handleSummonsWhenSpace = (board, hero, otherBoard, otherHero, gameState, deferLockAndLoad) => {
    const size = board.length, otherSize = otherBoard.length;
    const changedAttacker = summonHook.handleSummonsWhenSpace(board, hero, otherBoard, otherHero, gameState, deferLockAndLoad);
    // Some native deferred handlers spawn successfully without returning a flag.
    return changedAttacker || board.length !== size || otherBoard.length !== otherSize;
  };

  const result = Object.freeze({ id: 'season-15-combat-callbacks/v1', installed: true,
    withObservedDamageCap: (cap, run) => observedDamageCap.run(cap, run),
    scope: 'start of combat, Rally and Deathrattle activity, Hackerfin keywords, Glambot and Balladist repeats, Volumizer identity, combat secrets and post-opening space' });
  installed.set(utils, result);
  return result;
}

module.exports = { install };
