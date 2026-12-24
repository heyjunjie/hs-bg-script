'use strict';

// A deliberately simple, monotonic placement model. It is not a win-rate
// claim: the planner uses it to prefer lines that improve expected placement
// (health, board power, tavern tier, route commitment) instead of only
// maximizing this turn's stat delta.
const KEYWORD_VALUE = {
  DIVINE_SHIELD: 2, TAUNT: 1, POISONOUS: 3, VENOMOUS: 3, REBORN: 1.5, WINDFURY: 1.5,
};

function num(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

function boardPower(board) {
  let total = 0;
  for (const unit of board || []) {
    if (!unit) continue;
    total += num(unit.tags?.ATK ?? unit.attack) + num(unit.tags?.HEALTH ?? unit.health);
    const keywords = unit.keywords || unit.tags || {};
    for (const [keyword, value] of Object.entries(KEYWORD_VALUE)) {
      if (keywords[keyword]) total += value;
    }
  }
  return total;
}

// Mid-lobby board power grows roughly exponentially with the round. This is a
// planning benchmark, not a measured opponent statistic.
function roundBenchmark(round) {
  const r = Math.max(1, num(round, 1));
  return 8 * Math.pow(1.35, r - 1);
}

function openingCombatFloor(state) {
  if (state.foundationBuild !== 260747 || state.round > 6 || state.effectiveHealth < 22
    || state.prioritizeCurrentCombat || state.recentDamage >= 8) return null;
  return roundBenchmark(state.round) * .75;
}

function estimatePlacement({ health, board, tier, round, opponentPower, route } = {}) {
  const power = boardPower(board);
  const benchmark = Math.max(roundBenchmark(round), num(opponentPower) * 0.9, 1);
  const powerRatio = clamp(power / benchmark, 0, 2.5);
  const healthScore = clamp(num(health, 40) / 40, 0, 1.5);
  const tierScore = clamp((num(tier, 1) - 3) / 3, 0, 1);
  const routeBonus = route?.phase === 'committed' ? 0.35
    : route?.phase === 'assembling' ? 0.15 : 0;
  const expectedPlacement = clamp(8.5 - 3.2 * powerRatio
    - 2.2 * Math.min(healthScore, 1.2) - 0.8 * tierScore - 2 * routeBonus, 1, 8.5);
  const top4Probability = clamp(0.12 + 0.38 * powerRatio
    + 0.22 * Math.min(healthScore, 1.2) + 0.08 * tierScore + routeBonus, 0, 0.95);
  const winProbability = clamp(top4Probability * 0.22 * powerRatio, 0, 0.35);
  const value = (8.5 - expectedPlacement) + 2 * top4Probability;
  return { value, expectedPlacement, top4Probability, winProbability,
    boardPower: power, benchmarkPower: benchmark, powerRatio };
}

function placementValue(state = {}) {
  return estimatePlacement(state).value;
}

module.exports = { estimatePlacement, placementValue, boardPower, roundBenchmark, openingCombatFloor };
