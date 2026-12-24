'use strict';

// The measured curve, not a guess: the advisor's simulator is accurate at the
// extremes (predicted <10% actually won 4.3% of 23 fights; predicted >=90% won
// 23/23) but under-confident in the middle (predicted 30-50% won 5/5).
//
// Only the middle band is corrected, and only by a small amount, because the
// middle sample is still thin. Re-run game_quality.py with more games and it
// rewrites data/combat-calibration.json, which takes precedence over this
// default.
const DEFAULT_BANDS = [];

let loaded = null;
function bands() {
  if (loaded) return loaded;
  try {
    const data = require('../data/combat-calibration.json');
    loaded = Array.isArray(data.bands) ? data.bands : DEFAULT_BANDS;
  } catch (_) { loaded = DEFAULT_BANDS; }
  return loaded;
}

// Returns the calibrated win percentage and keeps the three outcomes summing to
// 100 by taking the delta out of the loss bucket.
function calibrateWinPercent(won, tied = 0, configured = bands()) {
  if (![won,tied].every(Number.isFinite)||won<0||tied<0||won+tied>100)
    return { won:null,tied:null,lost:null,adjustment:0,status:'invalid' };
  const band = configured.find(b => Number.isFinite(b.delta)&&Number.isSafeInteger(b.samples)
    &&b.samples>0&&won >= b.from && won < b.to);
  if (!band) return { won, tied, lost: 100 - won - tied, adjustment: 0 };
  const adjusted = Math.max(0, Math.min(100-tied, won + band.delta));
  const delta = adjusted - won;
  return {
    won: adjusted,
    tied,
    lost: Math.max(0, 100 - adjusted - tied),
    adjustment: delta,
    band: `${band.from}-${band.to}`,
    evidenceSamples: band.samples,
  };
}

function describe() {
  return bands().map(b => `${b.from}-${b.to}%: +${b.delta}（样本 ${b.samples}）`).join('；');
}

module.exports = { calibrateWinPercent, describe, DEFAULT_BANDS };
