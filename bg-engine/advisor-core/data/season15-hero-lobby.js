'use strict';

const { isSeason15Build } = require('./season-card-data');
const { baseHeroId } = require('./hero-parent');
const { normalizeRace } = require('./race-alias');

const changes = new Map([
  ['TB_BaconShop_HERO_27', { tribe: 'PIRATE', allowed: false }],
  ['TB_BaconShop_HERO_49', { tribe: 'PIRATE', allowed: false }],
  ['BG34_HERO_000', { tribe: 'ABERRATION', allowed: true }],
  ['BG34_HERO_004', { tribe: 'ABERRATION', allowed: true }],
]);

function lobbyRule(cardId, clientBuild, observedTribes) {
  if (!isSeason15Build(clientBuild) || !Array.isArray(observedTribes)) return null;
  const rule = changes.get(baseHeroId(cardId, clientBuild));
  return rule && observedTribes.some(tribe => normalizeRace(tribe) === rule.tribe) ? { ...rule } : null;
}

module.exports = { lobbyRule };
