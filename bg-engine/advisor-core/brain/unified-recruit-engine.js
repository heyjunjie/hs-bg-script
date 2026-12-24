'use strict';

const taxonomy = require('./card-taxonomy');
const routeTactics = require('./route-tactics');
const { PlayMode } = require('../data/card-taxonomy-schema');
const { estimateCardEffects } = require('./card-effect-value');

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function evaluateEntityUtility(cardId, ctx = {}, entity = null) {
  const entry = taxonomy.lookup(cardId);
  const breakdown = { tempo: 0, growth: 0, economy: 0, synergy: 0 };
  let score = 0;
  let pendingChoice = false;
  let unpricedCondition = null;
  if (entry?.playable) {
    const subject = {
      clauses: taxonomy.resolveLiveClauses(cardId, entity, ctx),
      roles: entry.roles,
      synergyAxes: entry.synergyAxes,
      tier: entity?.live?.current?.cardTier ?? entity?.tags?.TECH_LEVEL ?? entry.tier,
      isMinion: entry.cardType === 'MINION',
      isGolden: Boolean(entity?.tags?.PREMIUM || entity?.golden || taxonomy.isGoldenCardId(cardId)),
      zone: 'choice',
    };
    const activeModifiers = ctx.activeModifiers ?? taxonomy.summarizeActiveModifiers(ctx);
    const value = estimateCardEffects(subject, { ...ctx, activeModifiers });
    pendingChoice = value.pendingChoice;
    unpricedCondition = value.unpricedCondition;
    const sum = value.tempo + value.growth + value.economy + value.synergy;
    const scale = Math.abs(sum) > 4.5 ? 4.5 / Math.abs(sum) : 1;
    score = Number((sum * scale).toFixed(3));
    for (const key of Object.keys(breakdown)) breakdown[key] = Number((value[key] * scale).toFixed(3));
  }
  return {
    score, breakdown, roles: entry?.roles || [], synergyAxes: entry?.synergyAxes || [],
    source: 'card-taxonomy-v2', ...(pendingChoice ? { pendingChoice } : {}),
    ...(unpricedCondition ? { unpricedCondition } : {}),
  };
}

const NON_BOARD_MODS_CACHE = new WeakMap();

function getCachedNonBoardModifiers(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  const hasAny = Boolean(
    (ctx.trinkets && ctx.trinkets.length)
    || (ctx.heroPowers && ctx.heroPowers.length)
    || (ctx.questRewardEntities && ctx.questRewardEntities.length)
    || (ctx.anomalies && ctx.anomalies.length)
  );
  if (!hasAny) return null;
  let cached = NON_BOARD_MODS_CACHE.get(ctx);
  if (!cached) {
    cached = taxonomy.summarizeActiveModifiers({
      trinkets: ctx.trinkets || [],
      heroPowers: ctx.heroPowers || [],
      questRewardEntities: ctx.questRewardEntities || [],
      anomalies: ctx.anomalies || [],
      board: [],
    });
    NON_BOARD_MODS_CACHE.set(ctx, cached);
  }
  return cached;
}

/**
 * Computes how well currently owned trinkets, hero powers, quest rewards, and
 * active lobby anomalies align with a compiled Box guide route via orthogonal `SYNERGY_AXES`.
 */
function computeRouteModifierSynergy(routeId, ctx = {}) {
  const mods = getCachedNonBoardModifiers(ctx);
  if (!mods || mods.axisWeights.size === 0) return 0;

  const rAxes = routeTactics.routeSynergyAxes(routeId);
  if (!rAxes || !rAxes.length) return 0;

  let overlap = 0;
  for (const axis of rAxes) {
    const w = mods.axisWeights.get(axis) || 0;
    if (w > 0) {
      overlap += axis.startsWith('mech:') ? Math.min(1.5, w) * 0.14 : Math.min(1.5, w) * 0.09;
    }
  }
  return Number(clamp(overlap, 0, 0.45).toFixed(3));
}

/**
 * Computes a bounded synergy bonus for a shop/hand candidate given currently
 * active trinkets, hero powers, quest rewards, and anomalies.
 */
function scoreCandidateWithActiveModifiers(entity, ctx = {}) {
  if (!entity?.cardId) return 0;
  const mods = getCachedNonBoardModifiers(ctx);
  if (!mods || (mods.axisWeights.size === 0 && mods.activeAuras.size === 0)) return 0;

  const entry = taxonomy.lookup(entity.cardId);
  if (!entry || !entry.playable) return 0;

  let bonus = 0;
  const cardAxes = entry.synergyAxes || [];
  for (const axis of cardAxes) {
    const w = mods.axisWeights.get(axis) || 0;
    if (w > 0) {
      bonus += axis.startsWith('mech:') ? 0.14 : 0.08;
    }
  }

  if (mods.multipliers.battlecry > 1 && entry.clauses.some(c => c.playMode === PlayMode.SELF_BATTLECRY)) {
    bonus += 0.18;
  }
  if (mods.multipliers.deathrattle > 1 && entry.clauses.some(c => c.trigger === 'DEATHRATTLE')) {
    bonus += 0.18;
  }
  if (mods.multipliers.turn_end > 1 && entry.clauses.some(c => c.trigger === 'TURN_END')) {
    bonus += 0.18;
  }
  if ((mods.multipliers.spell > 1 || mods.activeAuras.has('tavern_spell')) && entry.family === 'shop-spell') {
    bonus += 0.2;
  }
  if (mods.activeAuras.has('blood_gem') && cardAxes.includes('mech:blood_gem')) {
    bonus += 0.18;
  }
  if (mods.activeAuras.has('shop_buff') && entry.family === 'shop-minion') {
    bonus += 0.08;
  }

  return Number(clamp(bonus, 0, 0.45).toFixed(3));
}

module.exports = {
  evaluateEntityUtility,
  computeRouteModifierSynergy,
  scoreCandidateWithActiveModifiers,
};
