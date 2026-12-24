'use strict';

/**
 * Canonical Battlegrounds tribe alias normalization (`MECHANICAL` -> `MECH`, `QUILLBOAR` -> `QUILBOAR`).
 * Kept dependency-free so both pool-view and static race readers share one SSOT without cycles.
 */
function normalizeRace(race) {
  return race === 'MECHANICAL' ? 'MECH' : race === 'QUILLBOAR' ? 'QUILBOAR' : race;
}

function sameRaceList(actual, expected) {
  return Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length
    && actual.every((race, index) => normalizeRace(race) === normalizeRace(expected[index]));
}

function matchesSelectedType(selected, candidate) {
  if (selected.length === 0) return candidate.length === 0;
  const allowed = selected.map(normalizeRace);
  return candidate.some(value => {
    const race = normalizeRace(value);
    return race === 'ALL' || allowed.includes('ALL') || allowed.includes(race);
  });
}

module.exports = { normalizeRace, sameRaceList, matchesSelectedType };
