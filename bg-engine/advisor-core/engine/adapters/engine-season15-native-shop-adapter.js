'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Supply the existing adapter-kit compiler. The host installs this from its
// 2.1.5 / 3.0.223 branch after its other native card patches.
function install(simDir, compilePatchedModule) {
  const sdk = file => require(path.join(simDir, 'dist', file + '.js'));
  const chef = sdk('cards/impl/bg-spell/chefs-choice').ChefsChoice;
  const castChef = chef.castTavernSpell;
  const { getEffectiveTribesForEntity } = sdk('utils');
  const { pickRandom } = sdk('services/utils');
  const hand = sdk('simulation/cards-in-hand');
  const {sequentialMinionDiscoveries} = require('../../data/season15-timewarp');
  for (const [file, implementation] of [
    ['timewarped-on-the-house', 'TimewarpedOnTheHouse'], ['timewarped-ritual', 'TimewarpedRitual'],
  ]) {
    // An automatic cast samples rewards. An actual player cast goes through the recruit choice menus.
    sdk('cards/impl/bg-spell/' + file)[implementation].castTavernSpell = (id, {board, hero, gameState}) => {
      const rule = sequentialMinionDiscoveries.get(id);
      const tier = rule.tier === 'tavern' ? hero.tavernTier : rule.tier;
      if (!Number.isInteger(tier) || tier < 1 || tier > 7)
        throw Object.assign(Error('timewarp-discovery-tavern-tier-unobserved'), {sdkBoundary:true});
      const outcomes = Array.from({length:rule.count}, () => gameState.cardsData.getRandomMinionForTavernTier(tier));
      hand.addCardsInHand(hero, board, outcomes, gameState);
    };
  }
  chef.castTavernSpell = function (spellCardId, input) {
    const { board, hero, gameState } = input;
    const target = input.target ?? pickRandom(board.filter(unit => unit.health > 0 && !unit.definitelyDead));
    if (!target) return;
    const { allCards, anomalies } = gameState;
    if (allCards.getCard(target.cardId)?.type === 'Minion'
      && !getEffectiveTribesForEntity(target, hero, anomalies, allCards).length) {
      hand.addCardsInHand(hero, board, ['BG28_521t'], gameState);
      return;
    }
    return castChef.call(this, spellCardId, { ...input, target });
  };

  function patch(file, exported, methods, update) {
    const filename = path.join(simDir, 'dist', 'cards', 'impl', 'minion', file + '.js');
    const source = fs.readFileSync(filename, 'utf8');
    const candidate = update(source);
    const original = require(filename)[exported];
    const adapted = compilePatchedModule(filename, candidate, module)[exported];
    for (const method of methods) original[method] = adapted[method];
  }

  patch('underrot-infestor', 'UnderrotInfestor', ['deathrattleSpawn'], text => text.replace(
    '            tentacle.attack = minion.attack;',
    '            tentacle.attack += minion.attack;\n            tentacle.maxAttack = tentacle.attack;',
  ));
  patch('ucha-the-mighty', 'UchaTheMighty', ['deathrattleSpawn'], text => text.replace(
    'MonkeyToken_BG37_330t, mult, input.boardWithDeadEntity,',
    'MonkeyToken_BG37_330t, 1, input.boardWithDeadEntity,',
  ));
  patch('defense-mechanism', 'DefenseMechanism', ['onAttacked'], text => text.replace(
    '        const others = input.defendingBoard.filter((e) => !defenseMechanismIds.includes(e.cardId));',
    '        const others = input.defendingBoard.filter((e) => e.entityId !== minion.entityId);',
  ));
  const nativeUtils = JSON.stringify(path.join(simDir,'dist','utils.js'));
  for (const [file, exported, aggregate, repeated] of [
    ['driftaway-djinni', 'DriftawayDjinni',
      '(0, stats_1.modifyStats)(minion, minion, 3 * mult, 4 * mult, input.board, input.hero, input.gameState);',
      '(0, stats_1.modifyStats)(minion, minion, 3, 4, input.board, input.hero, input.gameState);'],
    ['desert-duelist', 'DesertDuelist',
      '(0, utils_1.addStatsToBoard)(minion, input.board, input.hero, 6 * mult, 6 * mult, input.gameState);',
      '(0, utils_1.addStatsToBoard)(minion, input.board, input.hero, 6, 6, input.gameState);'],
  ]) {
    patch(file, exported, ['onBonusKeywordGained'], text => text.replace(
      'onBonusKeywordGained: (minion, _impacted, input) => {',
      `onBonusKeywordGained: (minion, impacted, input) => {
        if (minion.silenced === true || minion.dormant === true) return;
        if (!require(${nativeUtils}).hasCorrectTribe(impacted, input.hero,
            require("@firestone-hs/reference-data").Race.ELEMENTAL, input.gameState.anomalies,
            input.gameState.allCards)) return;`,
    ).replace(aggregate, 'for (let pass = 0; pass < mult; pass++) ' + repeated));
  }

  patch('land-upheaver', 'LandUpheaver', ['deathrattleSpawn'], text => text.replace(
    `        const attack = Math.max(minion.scriptDataNum1 || 0, fromGlobal);
        const health = Math.max(minion.scriptDataNum2 || 0, fromGlobal);
        const mult = golden(minion.cardId);
        (0, utils_1.addStatsToBoard)(minion, input.boardWithDeadEntity, input.boardWithDeadEntityHero, attack * mult, health * mult, input.gameState, reference_data_1.Race[reference_data_1.Race.ELEMENTAL]);`,
    `        const fallback = minion.inInitialState ? null : fromGlobal;
        const attack = minion.scriptDataNum1 ?? fallback;
        const health = minion.scriptDataNum2 ?? fallback;
        if (attack === null || health === null) {
            throw Object.assign(Error('land-upheaver-current-pair-unobserved'), { sdkBoundary: true });
        }
        for (let pass = 0; pass < golden(minion.cardId); pass++) {
            (0, utils_1.addStatsToBoard)(minion, input.boardWithDeadEntity, input.boardWithDeadEntityHero, attack, health, input.gameState, reference_data_1.Race[reference_data_1.Race.ELEMENTAL]);
        }`,
  ));

  patch('ambitious-recruit', 'AmbitiousRecruit', ['battlecry'], text => text.replace(
    '        const spellsThisTurn = ',
    `        if (input.gameState.phase === 'recruit') {
            const attack = minion.scriptDataNum1;
            const health = minion.scriptDataNum2;
            if (attack == null || health == null) {
                throw Object.assign(Error('ambitious-recruit-current-pair-unobserved'), { sdkBoundary: true });
            }
            target.maxAttack = (target.maxAttack ?? target.attack) + attack;
            target.maxHealth = (target.maxHealth ?? target.health) + health;
            target.attack += attack;
            target.health += health;
            return true;
        }
        const spellsThisTurn = `,
  ));

  patch('ossifier', 'Ossifier', ['onTavernSpellCast'], text => text.replace(
    `        const limit = 3 * golden(entity.cardId);
        entity.scriptDataNum1 = (_a = entity.scriptDataNum1) !== null && _a !== void 0 ? _a : 0;
        if (entity.scriptDataNum1 >= limit) {
            return;
        }
        entity.scriptDataNum1++;`,
    `        const remaining = entity.scriptDataNum1 ?? (entity.inInitialState ? null : 3);
        if (remaining === null) {
            throw Object.assign(Error('ossifier-current-charge-unobserved'), { sdkBoundary: true });
        }
        if (remaining <= 0) return;
        entity.scriptDataNum1 = remaining - 1;`,
  ).replace('CardIds.SkeletonToken, 1, input.board,', 'CardIds.SkeletonToken, golden(entity.cardId), input.board,')
    .replace('            skeleton.attack = 1;', '            skeleton.attack = skeleton.maxAttack = 1;'));

  patch('hammer-hero', 'HammerHero', ['onDivineShieldUpdated','onAfterMagnetize'], text => text
    .replace('onAfterMagnetize: (entity, _input) => {', `onAfterMagnetize: (entity, _input) => {
        if (entity.silenced || entity.dormant) return;`)
    .replaceAll('entity.scriptDataNum1 || step', 'entity.scriptDataNum1 ?? step')
    .replaceAll('entity.scriptDataNum2 || attack', 'entity.scriptDataNum2 ?? attack')
    .replaceAll('entity.scriptDataNum2 || step', 'entity.scriptDataNum2 ?? step'));

  const history = require('../../data/history-self-scaling');
  const pain = sdk('cards/impl/minion/pain-promoter');
  const noteHeroDamage = pain.noteHeroDamageForPainPromoter;
  pain.noteHeroDamageForPainPromoter = function (hero, board, damage, gameState) {
    const key = 'HeroDamageTakenThisGame';
    const before = hero.globalInfo?.[key];
    const carriers = [...board, ...(hero.hand ?? [])].filter(unit => history.painPromoters.has(unit.cardId)&&history.boundLayer(unit)?.globalKey === key)
      .map(unit => ({ unit, attack:unit.attack, health:unit.maxHealth }));
    const result = noteHeroDamage.apply(this, arguments);
    for (const { unit, attack, health } of carriers) {
      const layer = history.recordExecutedIncrement(unit, { globalKey:key, owner:hero.handSelfCounterOwner,
        oldCount:before, newCount:hero.globalInfo[key], pair:history.currentPair(unit,gameState.allCards),
        attack:unit.attack-attack, health:unit.maxHealth-health, eventType:'native-hero-damage' });
      if (layer) Object.defineProperty(unit,'currentHistorySelfScalingLayer',{configurable:true,enumerable:true,value:layer});
    }
    return result;
  };
}
module.exports = { install };
