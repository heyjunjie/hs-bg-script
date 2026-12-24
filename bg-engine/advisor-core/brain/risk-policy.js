'use strict';

// Hard gates protect legality, receipts and explicit safety stops. Everything
// else is a soft cost: unknown timing/effects/coverage should reduce expected
// value, not freeze the turn. The local safety invariants still run first.
const SOFT_GATES = new Set([
  'unknown-effect',
  'unknown-coverage',
  'stale-opponent',
  'unknown-timer',
]);

function policyFor({ health = 40, round = 1, routePhase = null } = {}) {
  const healthFactor = Math.max(0, Math.min(1, Number.isFinite(health) ? health / 40 : 1));
  const roundFactor = Math.max(0, Math.min(1, Number.isFinite(round) ? round / 12 : 0));
  // A low-health, late-game position pays more for uncertainty; an early
  // healthy position can take a cheaper risk. This is a penalty, not a veto.
  const base = 0.5 + 1.5 * (1 - healthFactor) + 0.5 * roundFactor;
  const budget = 0.5 + 2.0 * (1 - healthFactor) + 0.5 * roundFactor;
  return {
    budget,
    penalty(reason) {
      if (!SOFT_GATES.has(reason)) return 0;
      const routeFactor = routePhase === 'committed' ? 0.25 : 0;
      return Math.min(budget, base + routeFactor);
    },
    hard(reason) {
      return !SOFT_GATES.has(reason);
    },
  };
}

function classify(reason, policy) {
  if (!policy || !SOFT_GATES.has(reason)) return { tier: 'hard', penalty: 0 };
  return { tier: 'soft', penalty: policy.penalty(reason) };
}

function apply(reasons = [], policy = null) {
  const hard = [];
  const soft = [];
  for (const reason of reasons) {
    const result = classify(reason, policy);
    if (result.tier === 'hard') hard.push(reason);
    else soft.push({ reason, penalty: result.penalty });
  }
  return {
    allowed: hard.length === 0,
    hard,
    soft,
    penalty: soft.reduce((total, row) => total + row.penalty, 0),
  };
}

module.exports = { SOFT_GATES, policyFor, classify, apply };
