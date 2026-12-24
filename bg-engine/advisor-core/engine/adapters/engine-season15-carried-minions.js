'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { compilePatchedModule } = require('../adapter-kit');

const inactive = source => source.silenced === true || source.dormant === true;
const noDamage = () => ({ dmgDoneByAttacker: 0, dmgDoneByDefender: 0 });
const roadboarIds = new Set(['BG20_101', 'BG20_101_G']);
const blueWhelpIds = new Set(['BG33_924', 'BG33_924_G']);

function install(simDir) {
  const sdk = name => require(path.join(simDir, 'dist', name));
  const { cardMappings } = sdk('cards/impl/_card-mappings');
  const inventory = sdk('simulation/cards-in-hand');
  const deathrattles = sdk('simulation/deathrattle-effects');
  const baseMultiplier = deathrattles.computeDeathrattleMultiplier;
  deathrattles.computeDeathrattleMultiplier = function(board, ...rest) {
    return baseMultiplier.call(this, board.filter(source => !inactive(source)), ...rest);
  };

  for (const [id, method, skip] of [
    ['BG26_802', 'afterOtherSpawnedMultiplier', () => undefined],
    ['BGS_071', 'onOtherSpawned', () => undefined],
    ['BG33_884', 'onWheneverAnotherMinionAttacks', noDamage],
    ['BG30_124', 'onOtherSpawned', () => undefined],
    ['BG30_124', 'onSpawnFail', () => undefined],
    ['BG30_129', 'onSpawnFail', () => undefined],
    ['BG37_039', 'onSpawnFail', () => undefined],
    ['BG37_008', 'onAttacked', () => undefined],
    ['BG37_176', 'onDivineShieldUpdated', () => undefined],
    ['BG37_180', 'onDivineShieldUpdated', () => undefined],
    ['BG37_042', 'onAfterDeath', () => undefined],
    ['BG37_876', 'onAfterDeath', () => undefined],
    ['BG37_324', 'afterDealDamage', () => undefined],
    ['BG37_863', 'afterDealDamage', () => undefined],
    ['BG34_Giant_081', 'onDamaged', () => undefined],
    ['BG34_Giant_069', 'onDamaged', () => undefined],
    ['BG34_Giant_679', 'onDamaged', () => undefined],
    ['BG34_Giant_027', 'onAttacked', () => undefined],
    ['BG34_Giant_581', 'onAfterDeath', () => undefined],
    ['BGS_126', 'onMinionKilled', noDamage],
  ]) {
    const mapping = cardMappings[id], original = mapping[method];
    mapping[method] = function(source, input) {
      if (inactive(source)) return skip();
      return original.call(this, source, input);
    };
  }

  const cookfire = cardMappings.BG37_886, gainKeyword = cookfire.onBonusKeywordGained;
  cookfire.onBonusKeywordGained = function(source, impacted, input) {
    if (!inactive(source)) return gainKeyword.call(this, source, impacted, input);
  };

  cardMappings.BG20_101.rally = (source, input) => {
    if (inactive(source)) return noDamage();
    const amount = source.cardId === 'BG20_101_G' ? 2 : 1;
    inventory.addCardsInHand(input.attackingHero, input.attackingBoard, Array(amount).fill('BG20_GEM'), input.gameState);
    return noDamage();
  };

  const blueWhelp = cardMappings.BG33_924;
  const nativeRally = blueWhelp.rally;
  blueWhelp.rally = function(source, input) {
    if (inactive(source)) return noDamage();
    const observed = source.currentCombatGrowthObservation;
    const amount = observed?.slots?.[0];
    if (observed?.entityId !== source.entityId || observed.cardId !== source.cardId
      || !Number.isSafeInteger(amount) || amount < 0 || source.scriptDataNum1 !== amount)
      return nativeRally.call(this, source, input);
    input.attackingHero.globalInfo.TavernSpellHealthBuff += amount;
    return noDamage();
  };

  const sacrificeFile = path.join(simDir, 'dist/cards/impl/minion/drifting-sacrifice.js');
  const sacrifice = cardMappings.BG36_113;
  const nativeSacrificeDeath = sacrifice.deathrattleEffect;
  const observedSlotsSource = fs.readFileSync(sacrificeFile, 'utf8')
    .replace(/(minion\.scriptDataNum[12]) \|\|/g, '$1 ??');
  const observedSacrificeDeath = compilePatchedModule(sacrificeFile, observedSlotsSource, module)
    .DriftingSacrifice.deathrattleEffect;
  sacrifice.deathrattleEffect = function(source, input) {
    if (inactive(source)) return;
    const observation = source.currentCombatGrowthObservation;
    const bound = observation?.entityId === source.entityId && observation.cardId === source.cardId
      && observation.slots.length === 2 && observation.slots.every((value, i) =>
        Number.isSafeInteger(value) && value >= 0 && source['scriptDataNum' + (i + 1)] === value);
    // A native Reborn body has no carried slot proof; use its printed callback.
    return (bound ? observedSacrificeDeath : nativeSacrificeDeath).call(this, source, input);
  };

  const roverFile = path.join(simDir, 'dist/cards/impl/minion/forest-rover.js');
  const rover = require(roverFile).ForestRover;
  const roverSource = fs.readFileSync(roverFile, 'utf8')
    .replace('        input.hero.globalInfo.BeetleAttackBuff =',
      '        const attack = minion.scriptDataNum3 ?? 2 * mult;\n        const health = minion.scriptDataNum4 ?? 1 * mult;\n        input.hero.globalInfo.BeetleAttackBuff =')
    .replace('input.hero.globalInfo.BeetleAttackBuff + 2 * mult;', 'input.hero.globalInfo.BeetleAttackBuff + attack;')
    .replace('input.hero.globalInfo.BeetleHealthBuff + 1 * mult;', 'input.hero.globalInfo.BeetleHealthBuff + health;')
    .replace('(e, minion, 2 * mult, 1 * mult, input.board', '(e, minion, attack, health, input.board');
  rover.battlecry = compilePatchedModule(roverFile, roverSource, module).ForestRover.battlecry;

  const undead = require('../../data/undead-aura-state');
  const { Race } = require(require.resolve('@firestone-hs/reference-data', { paths: [simDir] }));
  const { hasCorrectTribe } = sdk('utils');
  const gameStats = sdk('simulation/global-info-helpers');
  for (const [axis, maxAxis, helper] of [
    ['attack', 'maxAttack', 'increaseUndeadAttackBonus'],
    ['health', 'maxHealth', 'increaseUndeadHealthBonus'],
  ]) {
    const apply = gameStats[helper];
    gameStats[helper] = function(source, board, hero, amount, gameState) {
      if (axis === 'health' && gameState.phase !== 'recruit') return apply.apply(this, arguments);
      const aura = undead.ready(hero.undeadPlayerBonus) ? hero.undeadPlayerBonus : null;
      if (Number.isSafeInteger(aura?.[axis])) hero.undeadPlayerBonus = { ...aura, [axis]: aura[axis] + amount };
      const isUndead = entity => hasCorrectTribe(entity, hero, Race.UNDEAD, gameState.anomalies, gameState.allCards);
      for (const held of hero.hand) {
        if (gameState.allCards.getCard(held.cardId, false)?.type !== 'Minion' || !isUndead(held)) continue;
        held[axis] += amount;
        held[maxAxis] += amount;
        const before = undead.boundHandLayer(held) ?? held.currentUndeadPlayerBonus ?? {
          schemaVersion: 1, status: aura ? 'bound' : 'unknown', attack: aura?.attack ?? null,
          health: aura?.health ?? null, scope: 'current-own-player-aura',
        };
        held.currentUndeadPlayerBonus = { ...before,
          [axis]: Number.isSafeInteger(before[axis]) ? before[axis] + amount : null };
      }
      // The native health aura changes current health without changing maxHealth.
      if (axis === 'health') for (const entity of board) {
        if (isUndead(entity)) entity.maxHealth += amount;
      }
      return apply.apply(this, arguments);
    };
  }
}

module.exports = { install, roadboarIds, blueWhelpIds };
