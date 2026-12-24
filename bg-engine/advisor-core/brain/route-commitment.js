'use strict';
const _reqDataCardSemantics = () => require('../data/card-semantics.json');

// The engine used to score a route only by the cores it already owned, so a
// route could never tell it what to buy — you had to have the fish before the
// game would suggest fish. That is why 571 recorded actions carried routeId
// null while the UI listed 37 playable routes.
//
// This module picks a route *before* the cores arrive: tribes that are actually
// in the lobby, the measured placement from the local statistics cache, and
// whether a core is already visible in the shop or hand. The result is a soft
// commitment the purchase scorer can lean on, not a hard lock.

const ROUND_START = 2;
const ROUND_LATE = 7;
// Measured scores land in 0.24-0.48 before any core is visible, so a 0.55 gate
// would never commit. 0.30 lets the best supported tribe win on statistics,
// and a visible/owned core overrides a thin lead over the runner-up.
// Verified by the user on ladder: playing only quilboar / dragon / mechanical
// and following the box's tactic lines reached 8000. Prefer those archetypes
// when the lobby offers them instead of treating all 37 as equal.
const PREFERRED_RACES = new Set(['QUILBOAR', 'DRAGON', 'MECHANICAL']);
const PREFERRED_BONUS = 0;

const MIN_SCORE = 0.3;
const MIN_LEAD = 0.05;

// Retained for reading historical image metadata only; not a gameplay bonus.
const STRENGTH_BONUS = { T0: 0.55, T1: 0.4, T2: 0.2, T3: 0.05 };

// Our own results, not just the box numbers: a tribe we actually place well
// with should outrank one that only looks good on paper. Until a tribe has a
// few finished games the sample is noise, so it is ignored.
let ownCache = null;
function ownStats() {
  if (ownCache) return ownCache;
  try {
    ownCache = require('../data/own-archetype-stats.json').races || {};
  } catch (_) { ownCache = {}; }
  return ownCache;
}

// What is the table actually offering? Route weight must follow the situation:
// what the tavern offers, plus the hand and board we already hold. A preset
// tribe preference cannot override it — if the opening shops are all Murlocs,
// the murloc route is the hand we were dealt, and forcing quilboar because the
// user likes quilboar throws the game away.
let raceSemantics = null;
function racesFor(cardId, clientBuild) {
  const season = require('../data/season-card-data').seasonCardData(clientBuild);
  if (season) return season.catalog.records[cardId]?.printed.races ?? [];
  if (!cardId) return [];
  if (raceSemantics === null) {
    try { raceSemantics = _reqDataCardSemantics().cards || {}; }
    catch (_) { raceSemantics = {}; }
  }
  const s = raceSemantics[cardId] || raceSemantics[`${cardId}_G`];
  return (s && s.races) || [];
}

// Current pool evidence is separate from a historical printed tier.
function inPool(cardId,{clientBuild,availableRaces=null,observedPool=null}={}) {
  if (!cardId) return false;
  return require('../data/pool-view').buildPoolView({clientBuild,lobbyTribes:availableRaces?.length?availableRaces:null,tier:6,mode:observedPool?.mode||'solo',observedPool}).cards.some(c=>c.cardId===cardId);
}

// Race profile across board + hand + shop. The shop counts because it is what
// we can actually buy next; board and hand count because they are the
// investment we would be abandoning.
function situationRaces({ clientBuild, board = [], hand = [], shop = [] }) {
  const weights = new Map();
  let total = 0;
  for (const e of [...board, ...hand, ...shop]) {
    const rs = racesFor(e.cardId, clientBuild);
    if (!rs.length) continue;
    total += 1;
    for (const r of rs) weights.set(r, (weights.get(r) || 0) + 1);
  }
  return { weights, total };
}

// The hand-written compositions carry one or two core cards each. The box ships
// 88 core markers grouped by archetype (Beast 20, Elemental 18, Undead 17 ...),
// which is the real answer to "what should I be feeding". Merge them in so a
// committed route protects and buys every card the archetype is actually built
// around, not just our shortlist.
// The box's own 33 sub-builds: four core cards each, the tactic sentence, and
// (for 19 of them) the card that tells you when to pivot. Our compositions kept
// one or two cards and dropped the tactic entirely.
let playbookCache = null;
function playbookByName() {
  if (playbookCache) return playbookCache;
  playbookCache = new Map();
  try {
    const data = require('../data/box-playbook.json');
    for (const b of data.builds || []) if (b.name) playbookCache.set(b.name, b);
  } catch (_) { /* no playbook -> compositions only */ }
  return playbookCache;
}

let markerCache = null;
function markersByGroup() {
  if (markerCache) return markerCache;
  markerCache = new Map();
  try {
    const data = require('../data/local-box-statistics.json');
    for (const m of data.coreMarkers || []) {
      if (!m.group || !m.cardId) continue;
      if (!markerCache.has(m.group)) markerCache.set(m.group, []);
      markerCache.get(m.group).push(m.cardId);
    }
  } catch (_) { /* no box cache -> hand-written cores only */ }
  return markerCache;
}

const coreIdsCache = new WeakMap();
let growthSpecBuilds = null;
let cardSemCache = null;
let catalogRecordsCache = null;
function catalogRecords() {
  return catalogRecordsCache ??= (require('../data/card-catalog.json').records || {});
}
function cardTierOf(id) {
  const rec = catalogRecords()[id];
  if (Number.isFinite(rec?.printed?.tier)) return rec.printed.tier;
  cardSemCache ??= (_reqDataCardSemantics().cards || {});
  return Number.isFinite(cardSemCache[id]?.tier) ? cardSemCache[id].tier : 0;
}
function computeCoreIds(route) {
  if(route.source==='local-guide'||route.id?.startsWith('guide-')){
    growthSpecBuilds??=require('../data/growth-specs.json').builds;
    cardSemCache??=(_reqDataCardSemantics().cards||{});
    const {entryOnly}=require('./growth-rate');
    const spec=growthSpecBuilds[route.name]||{};
    const roles=new Map([...(spec.mentions||[]),...(spec.transitions||[]),...(spec.coreCards||[]),...(spec.engines||[])]
      .map(e=>[e.cardId,e.role]));
    return [...new Set((route.coreGroups||[]).filter(g=>!['multiplier','retention','protection'].includes(g.role))
      .flatMap(g=>(g.cardIds||[]).filter(cid=>(g.role!=='payoff'||roles.get(cid)!=='body')&&!entryOnly(cardSemCache[cid]))))];
  }
  const ids = [];
  const build = playbookByName().get(route.name);
  for (const id of (build && build.coreCardIds) || []) if (!ids.includes(id)) ids.push(id);
  // The tactic sentence names its engines by hand (棘刺挖掘工, 鲜血勇士 ...).
  // Those are cores too, often the ones the four-card list omits.
  for (const id of (build && build.mentionedCardIds) || []) if (!ids.includes(id)) ids.push(id);
  for (const group of route.coreGroups || []) {
    for (const id of group.cardIds || []) if (id && !ids.includes(id)) ids.push(id);
  }
  const boxed = markersByGroup().get(route.group) || [];
  for (const id of boxed) if (!ids.includes(id)) ids.push(id);
  return ids;
}
function coreIdsOf(route) {
  if (route && typeof route === 'object') {
    let cached = coreIdsCache.get(route);
    if (!cached) {
      cached = computeCoreIds(route);
      coreIdsCache.set(route, cached);
    }
    return cached.slice();
  }
  return computeCoreIds(route);
}

// compositions-v3 spells the tribes MECH / ABERRATION while the game, the
// lobby detector and the trinket table use MECHANICAL / ABERRANT. Comparing the
// raw strings silently dropped every mechanical route from the lobby filter and
// denied it the preferred-tribe bonus — the exact archetype the user climbs
// with. Normalise both sides before any comparison.
const RACE_ALIAS = {
  MECH: 'MECHANICAL', MECHANICAL: 'MECHANICAL',
  ABERRATION: 'ABERRANT', ABERRANT: 'ABERRANT',
  PIG: 'QUILBOAR', QUILBOAR: 'QUILBOAR',
  NAGA: 'NAGA', MURLOC: 'MURLOC', DRAGON: 'DRAGON', BEAST: 'BEAST',
  DEMON: 'DEMON', ELEMENTAL: 'ELEMENTAL', PIRATE: 'PIRATE', UNDEAD: 'UNDEAD', ALL: 'ALL',
};
function normRace(race) {
  if (!race) return null;
  const key = String(race).toUpperCase();
  return RACE_ALIAS[key] || key;
}

function raceOf(route) {
  return normRace(route.race);
}

// Only 19 of the 33 builds ship an explicit transition card in the JSON. The
// doc images do not print one either, so for the other 14 we fall back to the
// engines the tactic sentence names but the four-card core list omits: those
// are exactly the cards that make the pivot possible.
function transitionsOf(build) {
  if (!build) return [];
  const declared = build.transitionCardIds || [];
  if (declared.length) return declared;
  const core = new Set(build.coreCardIds || []);
  return (build.mentionedCardIds || []).filter(id => !core.has(id)).slice(0, 3);
}

// The box's per-build trinket picks (3 each, with the gold cost printed on the
// image). Trinket selection was previously scored by a hand-written profile
// table that covered a fraction of the pool, so unknown trinkets tied and the
// bot picked effectively at random.
function trinketsOf(routeName) {
  const build = playbookByName().get(routeName);
  return (build && build.trinkets) || [];
}

function strengthOf(routeName) {
  const build = playbookByName().get(routeName);
  return (build && build.strength) || null;
}

function scoreRoute(route, { clientBuild, availableRaces, observedPool, ownedIds, shopIds, handIds, board = null, boardIds = null, round, tier, prior, racePrior,
  situation = null, lobbyRaces = null, getPoolCardIds = null, getPrior = null, getRacePrior = null,
  modifierSynergyOf = null }) {
  const race = raceOf(route);
  const resolvedLobbyRaces = lobbyRaces ?? (Array.isArray(availableRaces) ? availableRaces.map(normRace).filter(Boolean) : []);
  if (race && resolvedLobbyRaces.length && !resolvedLobbyRaces.includes(race)) return null;

  const core = coreIdsOf(route);
  if (!core.length) return null;

  const ownedCores = core.filter(id => ownedIds.has(id)).length;
  const shopCores = core.filter(id => shopIds.has(id)).length;
  const handCores = core.filter(id => handIds.has(id)).length;
  // A chart position alone cannot start a build. Its actual engine must be
  // owned or offered now; shared tribe markers and future rolls do not count.
  if((route.source==='local-guide'||route.id?.startsWith('guide-'))&&!ownedCores&&!shopCores&&!handCores)return null;
  // Never commit to a route we cannot actually assemble: if every core card is
  // out of this season's pool, the route is unbuildable no matter how good its
  // statistics look. Keep routes that still have at least one obtainable core.
  if(!ownedCores&&!shopCores&&!handCores){
    const poolCardIds=typeof getPoolCardIds==='function'?getPoolCardIds():null;
    const obtainable=poolCardIds
      ?core.some(id=>poolCardIds.has(id))
      :core.some(id=>inPool(id,{clientBuild,availableRaces,observedPool}));
    if(!obtainable)return null;
  }
  // Past round 7 you do not start a new archetype, you finish the one you are
  // already holding. Returning null here (the old behaviour) deleted the route
  // exactly when feeding the cores matters most: the board still had to be
  // built, but nothing was marked "this is the thing I am growing", so growth
  // purchases stopped being recognised as such.
  // 晚轮次不许"从零开新流派"是对的，但不能一刀切：如果场上已经攒了
  // 三只以上这个流派的种族（比如野猪人），说明它就是现实里的方向，
  // 应当允许认领。用户明确说过："承诺可以改啊"。
  const late = round >= ROUND_LATE;
  const boardCores = boardIds ? core.filter(id => boardIds.has(id)).length : ownedCores;
  if (late && boardCores === 0) {
    const highTierHandCore = core.some(id => handIds?.has(id) && cardTierOf(id) >= 4);
    if (!highTierHandCore) {
      const routeRaces = (route.races || (race ? [race] : [])).map(normRace).filter(Boolean);
      let boardRaceHits = 0;
      const boardArr = Array.isArray(board) ? board : [];
      for (const e of boardArr) {
        const rs = racesFor(e?.cardId || e, clientBuild).map(normRace);
        if (routeRaces.some(r => rs.includes(r))) boardRaceHits += 1;
      }
      const boardOnlyFit = boardArr.length ? boardRaceHits / boardArr.length : (situation?.total ? (routeRaces.reduce((s, r) => s + (situation.weights.get(r) || 0), 0) / situation.total) : 0);
      const isLocalGuide = route.source === 'local-guide' || route.id?.startsWith('guide-');
      const highTierShopCore = core.some(id => shopIds?.has(id) && cardTierOf(id) >= 3);
      const allowLateClaim = boardArr.length > 0
        ? (boardRaceHits >= 3 && boardOnlyFit >= 0.45 && (!isLocalGuide || !shopCores || highTierShopCore))
        : (!boardIds && ownedCores > 0);
      if (!allowLateClaim) return null;
    }
  }
  if (late && ownedCores > 0) {
    const matchedOwned = core.filter(id => ownedIds.has(id));
    const maxOwnedTier = Math.max(0, ...matchedOwned.map(cardTierOf));
    if (matchedOwned.length === 1 && maxOwnedTier <= 3) {
      const soleCore = matchedOwned[0];
      const routeRaces = (route.races || (race ? [race] : [])).map(normRace).filter(Boolean);
      const boardArr = Array.isArray(board) ? board : [];
      const otherBoardRaceHits = boardArr.filter(e => {
        const cid = e?.cardId || e;
        if (!cid || cid === soleCore) return false;
        const rs = racesFor(cid, clientBuild).map(normRace);
        return routeRaces.some(r => rs.includes(r));
      }).length;
      if (boardArr.length > 0 && otherBoardRaceHits < 2) return null;
    }
  }

  let score = 0;
  const reasons = [];

  // Route weight follows the table, not a preset preference: how much of what
  // we hold and what the shop offers actually belongs to this route's tribes.
  let raceFit = 0;
  if (situation && situation.total > 0) {
    const routeRaces = route.races || (race ? [race] : []);
    let hit = 0;
    for (const r of routeRaces) hit += situation.weights.get(normRace(r)) || 0;
    raceFit = Math.min(1, hit / situation.total);
  }
  if (raceFit > 0) {
    score += raceFit * 0.6;
    reasons.push(`局面种族契合 ${(raceFit * 100).toFixed(0)}%`);
  }
  // "胡牌": the opening dealt us a tribe. Rounds 1-2 with half or more of the
  // visible cards sharing one tribe is the strongest signal in the whole game
  // — it is free direction, and it overrides a tribe preference, because the
  // preference is a prior about what we would like, not about what we were
  // given. This is also why murlocs (a fast, early, aggro route) get picked up
  // at all: they only ever win when the opening is actually murloc.
  const nuts = round != null && round <= 2 && raceFit >= 0.5;
  if (nuts) {
    score += 0.9;
    reasons.push('开局胡牌（种族聚集，压过预设偏好）');
  }

  // A dated external prior is secondary to owned engines and current offers.
  const resolvedPrior = prior !== undefined ? prior : (typeof getPrior === 'function' ? getPrior() : null);
  const placement = resolvedPrior?.adjustment;
  if (Number.isFinite(placement)) {
    score += placement;
    reasons.push(resolvedPrior.rankingMetric==='first-place-rate'
      ?`9000+过去3天夺冠率 ${(resolvedPrior.firstPlaceRate*100).toFixed(2)}%（${resolvedPrior.sampleSize}样本，仅参考）`
      :`统计 ${resolvedPrior.averagePlacement?.toFixed(2)} → ${placement >= 0 ? '+' : ''}${placement.toFixed(2)}`);
  }

  if (ownedCores) {
    score += 0.5 * Math.min(2, ownedCores);
    reasons.push(`已持有核心 ${ownedCores}`);
  }
  if (shopCores) {
    score += 0.35;
    reasons.push('商店有核心');
  }
  if (handCores) {
    score += 0.2;
    reasons.push('手牌有核心');
  }
  // A preset preference is a prior, not an order. When the opening dealt a
  // tribe (nuts), the table wins — see the raceFit block above.
  if (PREFERRED_BONUS>0 && PREFERRED_RACES.has(race) && !nuts) {
    score += PREFERRED_BONUS;
    reasons.push('优先种族');
  }
  if (round >= 3) score += 0.1;
  if (tier >= 3) score += 0.15;

  // The box names the card that unlocks a pivot into this build (19 of 33 have
  // one). Seeing it in the shop or hand means the build is actually reachable.
  const build = playbookByName().get(route.name);
  const trans = transitionsOf(build);
  const transitionVisible = trans.length > 0
    && trans.some(id => shopIds.has(id) || handIds.has(id));
  if (transitionVisible) {
    score += 0.25;
    reasons.push('转型卡已出现');
  }

  // Race-level statistics are more stable than a single build's sample.
  const resolvedRacePrior = racePrior !== undefined ? racePrior : (typeof getRacePrior === 'function' ? getRacePrior() : null);
  const raceAdj = Number.isFinite(resolvedRacePrior?.adjustment) ? resolvedRacePrior.adjustment : 0;
  if (Math.abs(raceAdj) >= 0.05) {
    score += raceAdj * 0.5;
    reasons.push(`种族 ${resolvedRacePrior.averagePlacement?.toFixed(2)} → ${(raceAdj * 0.5).toFixed(2)}`);
  }

  const mine = ownStats()[race];
  if (mine && mine.samples >= 3) {
    const swing = Math.max(-0.3, Math.min(0.3, (4.5 - mine.averagePlacement) * 0.25));
    score += swing;
    reasons.push(`自己 ${mine.samples} 局均次 ${mine.averagePlacement}（${swing >= 0 ? '+' : ''}${swing.toFixed(2)}）`);
  }

  if (typeof modifierSynergyOf === 'function') {
    const modBoost = modifierSynergyOf(route.id);
    if (Number.isFinite(modBoost) && modBoost > 0) {
      score += modBoost;
      reasons.push(`技能/饰品/奖励正交契合 +${modBoost.toFixed(2)}`);
    }
  }

  return { route, score, reasons, core, adjustment: Number.isFinite(placement) ? placement : 0 };
}

function chooseRouteCommitment({ clientBuild, routes, availableRaces, observedPool=null, board = [], hand = [], shop = [],
  round, tier, priorOf = () => null, racePriorOf = () => null, modifierSynergyOf = null } = {}) {
  if (!Array.isArray(routes) || !routes.length) return null;
  if (!Number.isFinite(round) || round < ROUND_START) return null;

  const aliases=require('../data/local-battleground-guides.json').aliases;
  const toIds = list => new Set((list || []).map(e => e && (e.cardId || e)).filter(Boolean).map(cid=>aliases[cid]||cid));
  const active=require('../data/observed-values').active;
  const activeBoard = board.filter(active);
  const boardIds = toIds(activeBoard);
  const ownedIds = new Set([...boardIds, ...toIds(hand)]);
  const shopIds = toIds(shop);
  const handIds = toIds(hand);
  // Weight follows the table: what we hold plus what we can buy next.
  const situation = situationRaces({ clientBuild, board, hand, shop });

  const lobbyRaces = Array.isArray(availableRaces) ? availableRaces.map(normRace).filter(Boolean) : [];
  let cachedPoolCardIds = null;
  const getPoolCardIds = () => {
    if (cachedPoolCardIds) return cachedPoolCardIds;
    const view = require('../data/pool-view').buildPoolView({
      clientBuild, lobbyTribes: availableRaces?.length ? availableRaces : null,
      tier: 6,
      mode: observedPool?.mode || 'solo',
      observedPool,
    });
    cachedPoolCardIds = new Set(view.cards.map(c => c.cardId));
    return cachedPoolCardIds;
  };

  const scored = [];
  for (const route of routes) {
    const item = scoreRoute(route, {
      clientBuild, availableRaces, observedPool, ownedIds, shopIds, handIds, board: activeBoard, boardIds, round, tier,
      situation, lobbyRaces, getPoolCardIds,
      getPrior: () => priorOf(route.name),
      getRacePrior: () => racePriorOf(route.group),
      modifierSynergyOf,
    });
    if (item) scored.push(item);
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  if (best.score < MIN_SCORE) return null;
  const strongEvidence = best.core.some(id => ownedIds.has(id) || shopIds.has(id) || handIds.has(id));
  // A thin lead over the runner-up is fine when the leader is also a strong
  // archetype in the statistics (top quartile): "the lobby has fish and fish
  // places well" is enough to commit, exactly like a human would.
  const statsStrong = best.adjustment >= 0.3;
  if (second && best.score - second.score < MIN_LEAD && !strongEvidence && !statsStrong) return null;

  const build = playbookByName().get(best.route.name);
  return {
    routeId: best.route.id,
    name: best.route.name,
    tactic: build?.tactic || build?.ocrTacticText || null,
    lateGameHint: build?.lateGameHint || null,
    transitionCardIds: transitionsOf(build),
    strength: strengthOf(best.route.name),
    trinkets: trinketsOf(best.route.name),
    race: raceOf(best.route),
    group: best.route.group || null,
    coreIds: best.core,
    score: best.score,
    runnerUp: second ? { name: second.route.name, score: second.score } : null,
    reasons: best.reasons,
    currentScores:scored.map(row=>({routeId:row.route.id,score:row.score})),
    at: Date.now(),
  };
}

function advanceRouteCommitment(previous,pick,{round,gameId,owned=[]}){
 if(!pick)return null;
 const count=(pick.coreIds||[]).filter(id=>owned.some(e=>(e.cardId||e)===id)).length;
 const same=previous?.routeId===pick.routeId&&previous.gameId===gameId;
 const committedAtRound=same?(previous.committedAtRound??previous.round??round):round;
 const bestOwnedCoreCount=same?Math.max(previous.bestOwnedCoreCount||0,count):count;
 const progressed=same&&count>(previous.bestOwnedCoreCount||0);
 const lastProgressRound=same?(progressed?round:previous.lastProgressRound??committedAtRound):round;
 return {...pick,gameId,round,committedAtRound,lastProgressRound,evaluatedAtRound:round,
  bestOwnedCoreCount,ownedCoreCount:count,stalled:round-lastProgressRound>=3,
  progressBasis:progressed?'observed-new-core-acquisition':same?'no-new-core-observed':'initial-commitment'};
}

module.exports = {
  chooseRouteCommitment, coreIdsOf, scoreRoute, transitionsOf, trinketsOf, strengthOf,
  STRENGTH_BONUS, MIN_SCORE, MIN_LEAD,
  advanceRouteCommitment,
};
