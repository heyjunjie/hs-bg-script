'use strict';

const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { sha256Hex } = require('../../shared/hash');
const { SEASON15_BUILD } = require('../../data/current-bonus-keywords');

const ATTACK_HASHES = {
  '1.1.773/3.0.218': '08ffdc13ca72a911fd35a36555f8568d0e2c9c5dd5ff9284e432fe9d0272da25',
  '2.1.5/3.0.223': '9a4d124a3d26ecb0f55d1300697a5a2d81ec69c231ff930245b72bfefdee9781',
};
const installed = new WeakMap();

function install({ simDir, version, refVersion }) {
  const metadata = { id: 'season15-attack/v1', engine: version, reference: refVersion, clientBuild: SEASON15_BUILD };
  const expectedHash = ATTACK_HASHES[version + '/' + refVersion];
  if (!expectedHash) {
    return { ...metadata, installed: false, reason: 'different-engine-version' };
  }
  const file = path.join(simDir, 'dist/simulation/attack.js');
  const attack = require(file);
  if (installed.has(attack)) return installed.get(attack);
  const source = fs.readFileSync(file);
  if (sha256Hex(source) !== expectedHash) {
    return { ...metadata, installed: false, reason: 'different-attack-hook' };
  }

  // Preserve the SDK attack pipeline. The 37.2 SDK adds a direct-hit marker,
  // but its rounding differs from the game (31 became 16 on client 260747).
  const sdkSource = source.toString('utf8');
  const seasonSource = (version === '2.1.5'
    ? sdkSource.replace('damageDealt = Math.floor(damageDealt / 2);', 'damageDealt = Math.ceil(damageDealt / 2);')
      .replace('if (attackingEntity.cleave) {',
        'if (attackingEntity.cleave && attackingEntity.silenced !== true && attackingEntity.dormant !== true) {')
    : sdkSource
    .replace('gameState, applyVenomous = true, forceVenomous = false) => {',
      'gameState, applyVenomous = true, forceVenomous = false, attacked = false) => {')
    .replace('defendingEntity, attackingEntity, defendingBoard, defendingBoardHero, attackingBoard, attackingBoardHero, gameState);',
      'defendingEntity, attackingEntity, defendingBoard, defendingBoardHero, attackingBoard, attackingBoardHero, gameState, true, false, true);')
    .replace('newTarget, newSource, otherBoard, otherHero, entityBoard, entityBoardHero, gameState, false);',
      'newTarget, newSource, otherBoard, otherHero, entityBoard, entityBoardHero, gameState, false, false, attacked);')
    .replace('const damageDealt = (entity.damageMultiplier || 1) * bumpInto.attack;',
      'const rawDamage = (entity.damageMultiplier || 1) * bumpInto.attack;\n    const damageDealt = entity.resilient && attacked ? Math.ceil(rawDamage / 2) : rawDamage;'))
    .replace('neighbour, attackingEntity, defendingBoard, defendingBoardHero, attackingBoard, attackingBoardHero, gameState, true, hadVenomous);',
      'neighbour, attackingEntity, defendingBoard, defendingBoardHero, attackingBoard, attackingBoardHero, gameState, false);')
    .replace('return bumpInto.attack;', 'return entity.resilient && attacked ? damageDealt : bumpInto.attack;');
  const compiled = new Module(file, module);
  compiled.filename = file;
  compiled.paths = Module._nodeModulePaths(path.dirname(file));
  compiled._compile(seasonSource, file);
  compiled.exports.getNeighbours = attack.getNeighbours;
  compiled.exports.processMinionDeath = attack.processMinionDeath;
  if (version === '2.1.5') {
    const utils = require(path.join(simDir, 'dist/utils.js'));
    const imply = utils.addImpliedMechanics;
    utils.addImpliedMechanics = function (entity, cardsData) {
      const resilience = entity.seasonResilienceObserved ? entity.resilient : undefined;
      const result = imply.call(this, entity, cardsData);
      if (resilience !== undefined) result.resilient = resilience;
      return result;
    };
  }

  const original = attack.doFullAttack;
  attack.doFullAttack = function (attacker, board, hero, target, defendingBoard, defendingHero, gameState, options) {
    const run = gameState.cardsData?.currentClientBuild === SEASON15_BUILD ? compiled.exports.doFullAttack : original;
    return run.call(this, attacker, board, hero, target, defendingBoard, defendingHero, gameState, options);
  };
  const result = Object.freeze({ ...metadata, installed: true });
  installed.set(attack, result);
  return result;
}

module.exports = { install };
