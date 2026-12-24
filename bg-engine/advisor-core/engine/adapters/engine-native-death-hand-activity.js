'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { CURRENT_CARDS_SHA256, compilePatchedModule } = require('../adapter-kit');
const murculesIds = new Set(['BG27_023', 'BG27_023_G', 'BG34_Giant_207', 'BG34_Giant_207_G']);

function gateEternalKnightRecipients(source) {
  return source.replace('if (eternal_portrait_1.eternalKnightCards.includes(board[i].cardId))',
    'if (eternal_portrait_1.eternalKnightCards.includes(board[i].cardId) && !board[i].silenced && !board[i].dormant)')
    .replace('if (eternal_portrait_1.eternalKnightCards.includes(entity.cardId))',
      'if (eternal_portrait_1.eternalKnightCards.includes(entity.cardId) && !entity.silenced && !entity.dormant)');
}

function installMorglHandGrowth(simDir, rulesetId = null){
 const file=path.join(simDir,'dist/simulation/minion-kill.js'),text=fs.readFileSync(file,'utf8'),
  start='if (gameState.sharedState.currentAttackerEntityId != null &&',
  guard='gameState.sharedState.currentAttackerEntityId === killer.entityId) {',
  grant='(0, stats_1.modifyStats)(tideOracleMorgleTarget, killer, tideOracleMorgleMultiplier * victim.attack, tideOracleMorgleMultiplier * victim.maxHealth, killerBoard, killerHero, gameState);';
 if(![start,guard,grant].every(anchor=>text.includes(anchor)))throw Error('fixed-morgl-kill-dispatch-unbound');
 // Keep the SDK's kill order, random recipient and native stat callbacks.
 const identity=rulesetId?('gameState.allCards.cardCatalogIdentity?.rulesetId === '+JSON.stringify(rulesetId)):
  ("gameState.allCards.cardsSource.sha256 === '"+CURRENT_CARDS_SHA256+"'");
 const adapted=text.replace(start,`const currentMorgl = gameState.allCards.cardsSource?.immutable === true && ${identity};\n            ${start}`)
  .replace(guard,'gameState.sharedState.currentAttackerEntityId === killer.entityId &&\n                (!currentMorgl || (killerIsAttacking && !killer.silenced && !killer.dormant))) {')
  .replace(grant,[
   'const record = currentMorgl && gameState.recordCombatHandGrowth;',
   'const before = record && [tideOracleMorgleTarget.attack, tideOracleMorgleTarget.maxHealth];',
   grant,
   'if (record) record({ source: killer, target: tideOracleMorgleTarget, hero: killerHero,',
   '    attack: tideOracleMorgleTarget.attack - before[0], health: tideOracleMorgleTarget.maxHealth - before[1] });',
  ].join('\n                    '));
 require(file).onMinionKill=compilePatchedModule(file,adapted,module).onMinionKill;
}

function installMurculesHandGrowth(simDir, matchesCards, parameters) {
  const stats = require(path.join(simDir, 'dist/simulation/stats.js'));
  for (const [file, name] of [['murcules', 'Murcules'], ['timewarped-murcules', 'TimewarpedMurcules']]) {
    const hook = require(path.join(simDir, 'dist/cards/impl/minion', file + '.js'))[name];
    const original = hook.onMinionKilled;
    hook.onMinionKilled = function (source, input) {
      const allCards = input.gameState?.allCards;
      if (!allCards || !matchesCards(allCards)) return original.apply(this, arguments);
      const pair = input.killer === source && parameters(source, allCards);
      if (!pair) return { dmgDoneByAttacker: 0, dmgDoneByDefender: 0 };

      const modify = stats.modifyStats;
      let depth = 0;
      stats.modifyStats = (target, origin, attack, health, ...rest) => {
        const direct = origin === source && depth === 0;
        const record = direct && input.gameState.recordCombatHandGrowth;
        const before = record && [target.attack, target.maxHealth];
        depth++;
        try {
          const result = modify(target, origin, ...(direct ? pair : [attack, health]), ...rest);
          if (record) record({ source, target, hero: input.attackingHero,
            attack: target.attack - before[0], health: target.maxHealth - before[1] });
          return result;
        } finally { depth--; }
      };
      try { return original.apply(this, arguments); }
      finally { stats.modifyStats = modify; }
    };
  }
}

module.exports = { gateEternalKnightRecipients, installMorglHandGrowth, installMurculesHandGrowth, murculesIds };
