'use strict';

// ── 生命值战略估值（估算值，不作为价格或可行性依据）────────────────────────────
function lifeValue({ round = 1, health = 30 } = {}) {
  const r = Number.isFinite(round) ? round : 1;
  let base = r <= 4 ? 0.35 : r <= 7 ? 0.6 : r <= 9 ? 1.0 : 1.6;
  const h = Number.isFinite(health) ? health : 30;
  if (h <= 10) base *= 2.5;
  else if (h <= 15) base *= 1.6;
  else if (h >= 25) base *= 0.7;
  return Math.max(0.2, Math.min(4, base));
}

module.exports = { lifeValue };
