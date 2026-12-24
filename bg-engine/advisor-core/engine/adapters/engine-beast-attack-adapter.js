'use strict';
const path = require('node:path');
const { Race } = require('@firestone-hs/reference-data');
const { records } = require('../../data/card-catalog.json');

const statSources = new Set(['BG36_207', 'BG36_209', 'BG36_211'].flatMap(id => [id, id + '_G']));
const gnawers = new Set(['BG36_211', 'BG36_211_G']);
const noDamage = () => ({ dmgDoneByAttacker: 0, dmgDoneByDefender: 0 });
const inactive = unit => unit.silenced === true || unit.dormant === true;
const alive = unit => unit.health > 0 && !unit.definitelyDead;

function currentPair(source, offset) {
  const observation = source.currentCombatGrowthObservation;
  const { scriptSlots } = records[source.cardId].printed;
  const known = observation?.entityId === source.entityId && observation.cardId === source.cardId ? observation.slots : [];
  return [offset, offset + 1].map(i => known[i] ?? scriptSlots[i]);
}

function install(simDir, sourceSha) {
  const sdk = file => require(path.join(simDir, 'dist', file));
  const stats = sdk('simulation/stats.js'), utils = sdk('utils.js'), rally = sdk('mechanics/rally.js');
  const { cardMappings: mappings } = sdk('cards/impl/_card-mappings.js');
  const selected = gs => gs.allCards?.cardsSource?.immutable === true &&
    gs.allCards.cardsSource.sha256 === sourceSha && gs.cardsData?.currentBattlegroundMode === 'solo';
  const wrap = (cardId, method, current) => {
    const impl = mappings[cardId], previous = impl[method];
    impl[method] = function(source, input) {
      if (!selected(input.gameState)) return previous.apply(this, arguments);
      if (inactive(source)) return noDamage();
      return current.call(this, source, input, previous);
    };
  };

  wrap('BG36_207', 'rally', (source, input) => {
    const { attacker, attackingBoard: board, attackingHero: hero, gameState } = input;
    const [attack, health] = currentPair(source, 0);
    for (const target of board) if (target !== attacker && alive(target)) {
      stats.modifyStats(target, source, attack, health, board, hero, gameState);
    }
    return noDamage();
  });

  wrap('BG36_208', 'afterAnotherMinionAttacks', function(source, input, previous) {
    return alive(source) && !inactive(input.attacker) ? previous.call(this, source, input) : noDamage();
  });

  wrap('BG36_210', 'rally', function(source, input, previous) {
    return previous.call(this, source, input);
  });

  const increaseBeetles = (source, input) => {
    const { attackingBoard: board, attackingHero: hero, gameState } = input;
    const [attack, health] = currentPair(source, 2);
    hero.globalInfo.BeetleAttackBuff += attack;
    hero.globalInfo.BeetleHealthBuff += health;
    for (const target of board) if (alive(target) && ['BG28_603t', 'BG28_603t_G'].includes(target.cardId)) {
      stats.modifyStats(target, source, attack, health, board, hero, gameState);
    }
    return noDamage();
  };
  wrap('BG36_209', 'rally', noDamage);
  wrap('BG36_209', 'afterAnotherMinionAttacks', (source, input) => alive(source) ? increaseBeetles(source, input) : noDamage());
  mappings.BG36_209.afterThisAttacks = (source, input) => {
    if (selected(input.gameState) && !inactive(source)) increaseBeetles(source, input);
  };

  const rat = mappings.BG36_211;
  wrap('BG36_211', 'rally', noDamage);
  wrap('BG36_211', 'onWheneverAnotherMinionAttacks', (source, input) => {
    const { attacker, attackingBoard: board, attackingHero: hero, gameState } = input;
    if (alive(source) && utils.hasCorrectTribe(attacker, hero, Race.BEAST, gameState.anomalies, gameState.allCards)) {
      const [attack, health] = currentPair(source, 0);
      utils.addStatsToAliveBoard(source, board, hero, attack, health, gameState, 'BEAST');
    }
    return noDamage();
  });
  const triggerRally = rally.triggerRally;
  rally.triggerRally = function(board, hero, attacker, defendingBoard, defendingHero, defendingEntity, gameState) {
    // The native dispatch skips the attacker in its other-minion loop.
    // Execute its own attack listener once, outside any repeated Rally.
    if (selected(gameState) && gnawers.has(attacker.cardId)) {
      rat.onWheneverAnotherMinionAttacks(attacker, { attacker, attackingBoard: board, attackingHero: hero, gameState });
    }
    return triggerRally.apply(this, arguments);
  };
}

module.exports = { install, statSources };
