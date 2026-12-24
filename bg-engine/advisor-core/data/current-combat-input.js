'use strict';
const _reqEngineCurrentCombatPrimaryAdapter = () => require('../engine/adapters/engine-current-combat-primary-adapter');
const path = require('node:path');
const SOURCE = '7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299';
const families = ['BG24_500', 'BG25_022', 'BG29_300', 'BG27_556', 'BG34_140', 'BG34_322', 'BG27_023', 'BG34_Giant_207',
  // DIRECTOR-D05: printed attack immunity and Macaw rally.
  'BG24_004', 'BGS_078', 'BG26_350', 'BG34_Giant_071', 'BG27_513'];
const family = new Map([
  ...families.flatMap(id => [[id, id], [id + '_G', id]]),
  // Real golden Macaw id (not a fabricated _G suffix).
  ['TB_BaconUps_135', 'BGS_078'],
]);
const season15ActivityFamilies = new Set(['BG24_500', 'BG25_022', 'BG27_513']);
const handEffects = new Set(['BG29_300', 'BG27_556', 'BG34_140', 'BG27_023', 'BG34_Giant_207', 'BG26_350', 'BG34_Giant_071', 'BG27_513']);
const { choralIds, foragerIds, rallyIds, deitySpellSourceIds } = require('./combat-input-ids');
const { DEFS: GEM_QUALITY_COMBAT_DEFS } = require('./gem-quality-combat-rules');
const combatHandPayoffs = new Set([...choralIds, ...foragerIds, ...rallyIds,
  'BG26_350', 'BG26_350_G', 'BG34_Giant_071', 'BG34_Giant_071_G']);
const evokers = new Set(['BG32_822', 'BG32_822_G']);
const nonnegative = n => Number.isFinite(n) && n >= 0;
function unavailable(side, entity, field) {
  throw new Error(`unknown-current-combat-input:${side}:${entity?.entityId ?? 'player'}:${field}`);
}
function assertObservedActivity(side, entity) {
  if (entity.silenced !== false || entity.dormant !== false) unavailable(side, entity, 'activity');
  if (!Number.isFinite(entity.health)) unavailable(side, entity, 'health');
}

function assertSeason15Activity(input, cards) {
  for (const side of ['playerBoard', 'opponentBoard']) {
    const { board, player } = input[side];
    let needsHand = false;
    for (const entity of board) {
      const handPayoff = combatHandPayoffs.has(entity.cardId);
      if ((!handPayoff && !season15ActivityFamilies.has(family.get(entity.cardId))) || entity.silenced === true || entity.dormant === true
        || (Number.isFinite(entity.health) && entity.health <= 0)) continue;
      assertObservedActivity(side, entity);
      needsHand ||= handPayoff || side === 'playerBoard' && family.get(entity.cardId) === 'BG27_513';
    }
    if (!needsHand) continue;
    if (player.handKnown !== true) unavailable(side, null, 'handKnown');
    for (const entity of player.hand) {
      const card = entity.cardId && cards.getCard(entity.cardId, false);
      if (!card?.type) unavailable(side, entity, 'hand-identity');
      if (card.type.toUpperCase() !== 'MINION') continue;
      if (![entity.attack, entity.health, entity.maxHealth].every(nonnegative)) unavailable(side, entity, 'hand-stats');
    }
  }
}

// This is an observation preflight, not another implementation of the effects.
// Check before SDK sanitation can supply charges/zero stats, and before callers
// hash the input for shared score caches. No observation is filled in or changed.
function assertCurrentCombatInput(input, cards, engine) {
  if (input.gameState.clientBuild === 260747 && input.gameState.battlegroundMode === 'solo'
    && cards?.cardCatalogIdentity?.rulesetId === 'hsdata-260747-37.2.2'
    && engine?.version === '2.1.5' && engine.refVersion === '3.0.223') {
    return assertSeason15Activity(input, cards);
  }
  if (cards?.cardsSource?.immutable !== true || cards.cardsSource.sha256 !== SOURCE
    || engine?.version !== '1.1.773' || engine.refVersion !== '3.0.218') return;
  const opts = engine.baseDir ? { paths: [path.join(engine.baseDir, 'node_modules')] } : undefined;
  const sdkDir = path.dirname(require.resolve('@firestone-hs/simulate-bgs-battle/package.json', opts));
  const { getEffectiveTribesForEntity } = require(path.join(sdkDir, 'dist/utils'));
  const balladistValidatedAtUse = engine.adapters?.some(a => a.id === 'frozen-current-balladist/v1' && a.installed);
  for (const key of ['playerBoard', 'opponentBoard']) {
    const side = input[key], player = side.player;
    _reqEngineCurrentCombatPrimaryAdapter().assertBattleScarsSide(side,key);
    for(const trinket of player.trinkets||[]){
      _reqEngineCurrentCombatPrimaryAdapter().assertMamaBearStickerSource(trinket,cards,key);
      _reqEngineCurrentCombatPrimaryAdapter().assertAttackReplacementSource(trinket,cards,key);
      _reqEngineCurrentCombatPrimaryAdapter().assertSummonReplacementSource(trinket,cards,key);
    }
    const active = [];
    for (const entity of side.board) {
      if(!(Number.isFinite(entity.health)&&entity.health<=0))
        _reqEngineCurrentCombatPrimaryAdapter().assertCurrentStatSource(entity,cards);
      if(GEM_QUALITY_COMBAT_DEFS[entity.cardId]&&!(Number.isFinite(entity.health)&&entity.health<=0))
        require('../engine/adapters/engine-gem-quality-adapter').assertCurrentSource(entity,cards);
      if(['BG29_816','BG29_816_G'].includes(entity.cardId)&&!(Number.isFinite(entity.health)&&entity.health<=0))
        require('../engine/adapters/engine-combat-growth-adapter').assertCurrentRoaringSource(entity,cards);
      if (evokers.has(entity.cardId) && entity.silenced !== true && entity.dormant !== true
        && !(Number.isFinite(entity.health) && entity.health <= 0)) {
        // The SDK stat grant treats a missing axis as zero. Zero is only usable when observed.
        for (const field of ['scriptDataNum1', 'scriptDataNum2']) {
          if (!Number.isSafeInteger(entity[field]) || entity[field] < 0) unavailable(key, entity, field);
        }
      }
      if(deitySpellSourceIds.has(entity.cardId)&&!(Number.isFinite(entity.health)&&entity.health<=0))
        require('../engine/adapters/engine-current-deity-adapter').assertCurrentCastSource(entity,cards);
      // Balladist has no passive stat callback. Its native Battlecry adapter
      // binds the observed tuple if a combat replay actually invokes it.
      if (!balladistValidatedAtUse && ['BG26_814','BG26_814_G'].includes(entity.cardId)
        && !(Number.isFinite(entity.health) && entity.health <= 0))
        require('../engine/adapters/engine-current-balladist-adapter').assertCurrentSource(entity, cards);
      if (['BGDUO_119','BGDUO_119_G'].includes(entity.cardId) && !(Number.isFinite(entity.health) && entity.health <= 0))
        require('../engine/adapters/engine-current-orc-adapter').assertCurrentSource(entity, cards);
      const id = family.get(entity.cardId);
      if (!id || entity.silenced === true || entity.dormant === true
        || (Number.isFinite(entity.health) && entity.health <= 0)) continue;
      // A known exhausted Kodo cannot grant stats regardless of activity.
      if (id === 'BG34_322' && entity.scriptDataNum1 === 0) continue;
      assertObservedActivity(key, entity);
      if (id === 'BG34_322') {
        if (!Number.isSafeInteger(entity.scriptDataNum1) || entity.scriptDataNum1 < 0) unavailable(key, entity, 'scriptDataNum1');
        if (!nonnegative(entity.attack) || !nonnegative(entity.maxHealth)) unavailable(key, entity, 'grant-stats');
      }
      if (handEffects.has(id)) active.push(id);
    }
    if (!active.length) continue;
    if (player.handKnown !== true) unavailable(key, null, 'handKnown');
    const morgl = active.includes('BG27_513');
    const handKillGrant = morgl || active.includes('BG27_023') || active.includes('BG34_Giant_207');
    const timewarpedBassgill=active.includes('BG34_Giant_071');
    for (const entity of player.hand) {
      const card = entity.cardId && cards.getCard(entity.cardId, false);
      if (!card?.type) unavailable(key, entity, 'hand-identity');
      if (card.type.toUpperCase() !== 'MINION') continue;
      const winterfinner = active.includes('BG29_300'), forager = active.includes('BG27_556');
      const tribes = getEffectiveTribesForEntity(entity, player, input.gameState.anomalies || [], cards);
      const murloc = tribes.includes(engine.Race.MURLOC) || tribes.includes(engine.Race.ALL);
      // Forager's SDK start positioning also asks whether ANY hand minion has
      // maxHealth; its attack only matters when it can actually be deployed.
      if ((winterfinner || forager || murloc || handKillGrant || timewarpedBassgill)
        && !nonnegative(entity.maxHealth)) unavailable(key, entity, 'hand-maxHealth');
      // Earlier combat effects may have removed the first held minion.
      const killGrantTarget = morgl || handKillGrant && entity.maxHealth > 0;
      if ((winterfinner || murloc || killGrantTarget || timewarpedBassgill)
        && (!nonnegative(entity.attack) || !nonnegative(entity.health))) unavailable(key, entity, 'hand-stats');
    }
  }
}
module.exports = { assertCurrentCombatInput };
