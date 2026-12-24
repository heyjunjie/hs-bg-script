'use strict';

// Blizzard 36.6.1: Aberrations occur in every lobby for the first two weeks
// from Sep 22, 2026, while Naga are temporarily out of the minion pool.
// This is a bounded fallback for incomplete lobby data, never a replacement
// for current in-game sightings or later patch data.
const START = Date.parse('2026-09-22T17:00:00Z');
const END = Date.parse('2026-10-06T17:00:00Z');
const SOLO_37_0_2 = 'hsdata-255130-manual-37.0.2-256589';
const NAGA_ROTATION = Object.freeze(['NAGA']);
const NO_ROTATION = Object.freeze([]);

function fixedSoloAbsentTribes(rulesetId, mode) {
  return rulesetId === SOLO_37_0_2 && mode === 'solo' ? NAGA_ROTATION : NO_ROTATION;
}

function temporaryAbsentTribes({ now = Date.now(), seenRaces = [] } = {}) {
  const time = now instanceof Date ? now.getTime() : Number(now);
  const seen = seenRaces instanceof Set ? seenRaces : new Set(seenRaces);
  return Number.isFinite(time) && time >= START && time < END && !seen.has('NAGA')
    ? new Set(['NAGA']) : new Set();
}

module.exports = { fixedSoloAbsentTribes, temporaryAbsentTribes };
