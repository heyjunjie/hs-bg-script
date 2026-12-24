'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { SPLITTING_IMAGE, EFFIGY_POOL_UNBOUND } = require('../../data/secret-constants');

const ID = 'frozen-hero-secret-callbacks/v1';
const installed = new WeakMap();

function patchModule(file, patch) {
  const current = new Module(file, module);
  current.filename = file;
  current.paths = Module._nodeModulePaths(path.dirname(file));
  current._compile(patch(fs.readFileSync(file, 'utf8')), file);
  return current.exports;
}

function install({ simDir, version, refVersion }) {
  if (version !== '1.1.773' || refVersion !== '3.0.218') return { id: ID, installed: false };
  const file = path.join(simDir, 'dist/simulation/simulator.js');
  const { Simulator } = require(file);
  if (installed.has(Simulator)) return installed.get(Simulator);

  // Let the SDK apply its damage cap before checking lethal damage, and
  // preserve the combat result and spectator damage for the same battle.
  const current = patchModule(file, text => text.replaceAll(
    'this.gameState.applyIceBlock && damage > 0 &&',
    'this.gameState.applyIceBlock && losingHero?.hpLeft > 0 && damage >= losingHero.hpLeft &&'
  ));
  Simulator.prototype.simulateSingleBattle = current.Simulator.prototype.simulateSingleBattle;

  // Use the SDK's full-copy spawning path with aura removal, board capacity
  // and attack-order transfer. Pack Tactics retains its own 3/3 branch.
  const secrets = require(path.join(simDir, 'dist/simulation/secrets.js'));
  secrets.handleSplittingImage = (...args) => secrets.handlePackTactics(...args, SPLITTING_IMAGE);

  // Only real deaths enter the SDK history. Reuse its ordering, board limits
  // and resurrection path. Client ordering for simultaneous deaths and the
  // exact attributes on revival remain unverified for this historical secret.
  const deathFile = path.join(simDir, 'dist/simulation/death-effects.js');
  const deathEffects = patchModule(deathFile, text => text.replace(
    'case "TB_Bacon_Secrets_10":',
    `case "TB_Bacon_Secrets_11": {
      const [, secondDeath] = gameState.sharedState.deaths.filter(entity => entity.friendly === deadEntity.friendly);
      if (!secondDeath || secondDeath.entityId !== deadEntity.entityId ||
          boardWithDeadEntity.length + allSpawns.length >= 7) break;

      const revived = (0, deathrattle_spawns_1.spawnEntities)(
        deadEntity.cardId, 1, boardWithDeadEntity, boardWithDeadEntityHero,
        otherBoard, otherBoardHero, gameState, deadEntity.friendly, true, false, true
      );
      secret.triggered = true;
      allSpawns.push(...revived);
      gameState.spectator.registerPowerTarget(secret, revived[0], boardWithDeadEntity, null, null);
      break;
    }
    case "TB_Bacon_Secrets_10":`
  ).replace(
    /case "TB_Bacon_Secrets_05":[\s\S]*?(?=\r?\n        \})/,
    // Effigy uses the deceased minion's mana cost. The old SDK substitutes
    // Tavern tier and bypasses the observed-secret boundary on raw input.
    `case "TB_Bacon_Secrets_05":
                throw Object.assign(Error("${EFFIGY_POOL_UNBOUND}"), { sdkBoundary: true });`
  ));
  require(deathFile).applyAfterDeathEffects = deathEffects.applyAfterDeathEffects;

  // The original loop continued only the first Boon of Beetles instance.
  // Preserve the native spawn, taunt and attack-order callbacks; spend ready
  // charges on each installed source in order until the board is full.
  const summonFile = path.join(simDir, 'dist/simulation/summon-when-space.js');
  const summon = patchModule(summonFile, text => text.replace(
    /const handleBoonOfBeetlesForPlayer = [\s\S]+?(?=const handleStableAmalgamationForPlayer)/,
    `const handleBoonOfBeetlesForPlayer = (playerBoard, playerEntity, opponentBoard, opponentEntity, gameState) => {
      let summonedAny = false;
      for (const secret of playerEntity.secrets.filter(entity => entity.cardId === "BG28_603")) {
        while (secret.triggersLeft > 0) {
          const spawns = handleSummon(playerBoard, playerEntity, opponentBoard, opponentEntity, gameState, "BG28_603t", 0, true);
          if (!spawns) return summonedAny;
          for (const minion of spawns) (0, taunt_1.updateTaunt)(minion, true, playerBoard, playerEntity, opponentEntity, gameState);
          secret.triggersLeft--;
          summonedAny = true;
        }
      }
      return summonedAny;
    };
`
  ));
  require(summonFile).handleSummonsWhenSpace = summon.handleSummonsWhenSpace;

  const result = { id: ID, installed: true, scope: 'lethal-only Ice Block, full Splitting Image, Hand of Salvation second death, distinct Boon of Beetles charges' };
  installed.set(Simulator, result);
  return result;
}

module.exports = { ID, install };
