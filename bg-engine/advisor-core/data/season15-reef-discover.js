'use strict';

const { SEASON_15_BUILD } = require('./season-card-data');
const current = require('./current-visible-state');
const { normalizeRace } = require('./race-alias');

const copies = { BG23_016: 1, BG23_016_G: 2 };
const isReefExplorer = (id, build, solo) => solo && build === SEASON_15_BUILD && Object.hasOwn(copies, id);

function ownedTypes(ctx, cardFor, readRaces) {
  const types = new Set();
  for (const unit of ctx.board) {
    if (unit.tags.CONTROLLER !== ctx.playerId || !current.visible(unit, { zones: ['PLAY'] })) return null;
    const confirmed = readRaces(unit, ctx, cardFor);
    if (!confirmed) return null;
    for (const race of confirmed.races) types.add(normalizeRace(race));
  }
  return types;
}

function missingTypes(ctx, cardFor, {readRaces,buildPoolView}) {
  const lobby = ctx.observedPool?.activeMinionTypes ?? ctx.availableRaces ?? ctx.game?.availableRaces;
  if (!lobby?.length || !Number.isInteger(ctx.tier)) return null;
  const owned = ownedTypes(ctx, cardFor, readRaces);
  if (!owned || owned.has('ALL')) return null;
  const pool = buildPoolView({ clientBuild: SEASON_15_BUILD, mode: 'solo', tier: ctx.tier, lobbyTribes: lobby });
  if (pool.status !== 'complete') return null;
  const eligible = new Set(pool.cards.flatMap(row => row.races));
  const missing = (pool.lobbyTribes ?? []).filter(race => race !== 'ALL' && eligible.has(race) && !owned.has(race));
  return missing.length ? missing : null;
}

function offeredTypes(ctx, cardIds, cardFor, {readRaces,buildPoolView}, quotedMissing = null) {
  const owned = quotedMissing ? null : ownedTypes(ctx, cardFor, readRaces);
  if ((!quotedMissing && (!owned || owned.has('ALL'))) || !Number.isInteger(ctx.tier) || !cardIds?.length) return false;
  const lobby = ctx.observedPool?.activeMinionTypes ?? ctx.availableRaces ?? ctx.game?.availableRaces;
  const pool = buildPoolView({ clientBuild: SEASON_15_BUILD, mode: 'solo', tier: ctx.tier, lobbyTribes: lobby });
  return cardIds.every(id => pool.cards.some(row => row.cardId === id && row.races.some(race => race !== 'ALL'
    && (quotedMissing ? quotedMissing.includes(race) : !owned.has(race))
    && (!pool.lobbyTribes || pool.lobbyTribes.includes(race)))));
}

module.exports = { copies, isReefExplorer, missingTypes, offeredTypes };
