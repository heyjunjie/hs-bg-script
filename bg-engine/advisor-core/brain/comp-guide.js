'use strict';

// Data-driven compositions. Strong players' boards grow exponentially from
// round 6 (Firestone warband curve); the assistant's boards grew linearly and
// fell to ~10% of that curve because nothing steered it toward a scaling comp.
//
// Upstream data supplies candidate cards and final-board frequencies:
//   - comp stats: winning final boards per archetype -> card frequency,
//     average placement at the top-25% bracket -> comp strength
//   - comp strategies (Firestone guides): CORE / ADDON / CYCLE card roles
// Structured route evidence gates actual commitment. Similar cards in an old
// guide may suggest a small purchase direction but cannot lock a composition.

const ROLE_WEIGHT = { CORE: 1, ADDON: 0.5, CYCLE: 0.25 };
const { temporaryAbsentTribes } = require('../data/pool-rotation');
const MIN_FREQ = 0.15;          // share of winning final boards containing the card
const STRENGTH_PRIOR_GAMES = 100;
const COMMIT_PROGRESS = 1.0;    // owned weight before a comp becomes the target
const SWITCH_MARGIN = 1.0;      // hysteresis against flip-flopping between comps

const baseId = id => String(id || '').replace(/_G$/, '');

function poolCard(cards, id) {
  const c = cards?.getCard?.(id, false);
  return c && c.id && c.isBaconPool === true ? c : null;
}

function buildCompGuide({ compStats, compStrategies } = {}, cards) {
  if (!compStats?.compStats?.length || !cards) return null;
  const guides = new Map((compStrategies || []).filter(c => c?.compId).map(c => [c.compId, c]));
  const rows = compStats.compStats.filter(c => c.archetype);
  const mean = rows.reduce((n, c) => n + c.averagePlacement * c.dataPoints, 0) / Math.max(1, rows.reduce((n, c) => n + c.dataPoints, 0));
  const comps = [];
  for (const row of rows) {
    const weights = new Map();
    let boards = 0;
    const counts = new Map();
    for (const h of row.heroStats || []) for (const fb of h.finalBoards || []) {
      const ids = new Set((fb.finalComp?.board || []).map(m => baseId(m.cardID)).filter(id => poolCard(cards, id)));
      if (!ids.size) continue;
      boards++;
      for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
    }
    for (const [id, n] of counts) if (boards && n / boards >= MIN_FREQ) weights.set(id, n / boards);
    for (const c of guides.get(row.archetype)?.cards || []) {
      const id = baseId(c.cardId);
      if (!poolCard(cards, id)) continue; // guide rows with '#N/A' ids are skipped
      weights.set(id, Math.max(weights.get(id) || 0, ROLE_WEIGHT[c.status] || 0.25));
    }
    if (!weights.size) continue;
    const top = row.averagePlacementAtMmr?.find(m => m.mmr === 25);
    const n = top?.dataPoints || 0;
    const expected = n > 0 ? (n * top.placement + STRENGTH_PRIOR_GAMES * mean) / (n + STRENGTH_PRIOR_GAMES) : mean;
    const tribeVotes = new Map();
    for (const [id, w] of weights) for (const r of poolCard(cards, id)?.races || []) {
      if (r !== 'ALL') tribeVotes.set(r, (tribeVotes.get(r) || 0) + w);
    }
    const tribe = [...tribeVotes].sort((a, b) => b[1] - a[1])[0];
    const totalWeight = [...weights.values()].reduce((a, b) => a + b, 0);
    comps.push({ id: row.archetype, name: guides.get(row.archetype)?.name || row.archetype,
      tribe: tribe && tribe[1] >= totalWeight * 0.4 ? tribe[0] : null,
      strength: mean - expected, expected, samples: n, boards, weights });
  }
  // Generic engines (Brann, Balinda, Titus...) sit in many comps. For deciding
  // which comp the cards point to, weight a card down by how many comps use it.
  const spread = new Map();
  for (const c of comps) for (const [id, w] of c.weights) if (w >= 0.5) spread.set(id, (spread.get(id) || 0) + 1);
  for (const c of comps) {
    c.signal = new Map([...c.weights].map(([id, w]) => [id, w / Math.sqrt(Math.max(1, spread.get(id) || 1))]));
  }
  return { comps, mean };
}

// Shop sightings prove presence only. They cannot prove a complete lobby list:
// dual-tribe and generated minions can expose more than five distinct races.
function lobbyTribes(shopSeen, cards) {
  const tribes = new Set();
  for (const id of shopSeen || []) for (const r of cards?.getCard?.(id, false)?.races || []) if (r !== 'ALL') tribes.add(r);
  return { tribes, complete: false };
}

function progressOf(comp, entities, table = comp.weights) {
  const owned = new Set(entities.map(e => baseId(e.cardId)));
  let p = 0;
  for (const id of owned) p += table.get(id) || 0;
  return p;
}

/**
 * @returns {{target, second, ranked}} target null until a comp is committed to
 */
function selectComp(guide, { board = [], hand = [], shop = [], shopSeen = [], availableRaces = null,
  cards, previous = null, commitEvidence = new Map() } = {}) {
  if (!guide) return { target: null, second: null, ranked: [] };
  const lobby = Array.isArray(availableRaces) && availableRaces.length
    ? {tribes:new Set(availableRaces),complete:true} : lobbyTribes(shopSeen, cards);
  const observedRaces = new Set(lobby.tribes);
  for (const entity of [...board, ...hand, ...shop]) {
    for (const race of cards?.getCard?.(entity.cardId, false)?.races || []) observedRaces.add(race);
  }
  const rotationAbsent = temporaryAbsentTribes({ seenRaces: observedRaces });
  const owned = [...board, ...hand];
  const ranked = guide.comps
    .filter(c => !(lobby.complete && c.tribe && !lobby.tribes.has(c.tribe))
      && !rotationAbsent.has(c.tribe))
    .map(c => {
      const progress = progressOf(c, owned, c.signal || c.weights);
      const shopHits = shop.filter(e => c.weights.has(baseId(e.cardId))).length;
      const evidence = commitEvidence instanceof Map ? commitEvidence.get(c.id) : commitEvidence?.[c.id];
      const commitReady = evidence?.phase === 'committed' && evidence.coverage?.status === 'ready'
        && evidence.strategyScores?.keyCards === 1 && evidence.strategyScores?.resourceSources === 1
        && evidence.strategyScores?.payoff === 1;
      return { comp: c, progress, shopHits, evidenceScore: evidence?.evidenceScore || 0, commitReady,
        score: progress + 0.8 * c.strength + 0.3 * shopHits };
    })
    .sort((a, b) => b.score - a.score);
  // Final-board frequency and CORE labels cannot show whether the resource
  // source and payoff work together. Only a verified structured route can lock.
  let best = ranked.find(r => r.commitReady && r.progress >= COMMIT_PROGRESS) || null;
  const prev = previous && ranked.find(r => r.comp.id === previous);
  if (prev?.commitReady && prev.progress >= COMMIT_PROGRESS && best && best !== prev
      && best.score < prev.score + SWITCH_MARGIN) best = prev;
  const second = ranked.find(r => r !== best && r.evidenceScore >= 4
    && r.progress >= COMMIT_PROGRESS * 0.5) || null;
  return { target: best, second, ranked };
}

// Early rounds are about tempo; the comp matters more as boards start to scale.
function roundScale(round) {
  if (!Number.isFinite(round) || round <= 3) return 0.4;
  if (round <= 5) return 0.8;
  if (round <= 8) return 1.2;
  return 1.5;
}

/** Compatibility API: guide membership supplies no utility. */
function compBonus(selection, entities, round) {
  // Guides propose actions; owning a listed name is not realized benefit.
  return 0;
}

/** Compatibility API: functional engine valuation owns retention. */
function protectedCompCards(selection, minWeight = 0.5) {
  return new Set();
}

module.exports = { buildCompGuide, selectComp, compBonus, protectedCompCards, lobbyTribes, roundScale };
