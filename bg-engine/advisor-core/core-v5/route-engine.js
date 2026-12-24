'use strict';

/**
 * Core v5 — Layer 2: 3-Stage Champion Route Lifecycle Engine
 *
 * Covers all 33 Box Champion Playbooks across 3 explicit stages:
 *   1. `scout`     (探路过渡期, R1–R3): Lobby tribe filtering + early tempo/economy scouting
 *   2. `direction` (方向孕育期, R4+):   Continuous multi-signal route locking (cores + transitions +
 *                                        taxonomy synergy axes + board tribes + trinkets) & targetTier guidance
 *   3. `committed` (核心成型期):        Full route-tactics execution (core protection, cycle slot, fuel buying,
 *                                        shop-buff shield, positioning) with 3-round stall pivot valve
 */

const taxonomy = require('../brain/card-taxonomy');
const { BoardLifecycle } = require('../data/card-taxonomy-schema');
const routeTactics = require('../brain/route-tactics');
const knowledge = require('../brain/local-box-knowledge');
const { sourceGroup } = require('../brain/route-source-zones');
const growthSpecsData = require('../data/growth-specs.json');
const playbookData = require('../data/box-playbook.json');
const boxStatsData = require('../data/local-box-statistics.json');
const season15Routes = require('../brain/season15/route-entry');
const { planningGuides } = require('../brain/season15/guide-migration');
const { routeTierAccess } = require('../brain/route-evaluator');
const { goldUtility } = require('../brain/value-ledger');
const { normTribe, canonicalCardId, printedTierOf } = require('./state-model');

const routeCatalogs = new Map();

function coreWorksOnBoard(route, cardId) {
  const current = route.guideGroups?.find(group=>group.cardIds.some(id=>canonicalCardId(id)===canonicalCardId(cardId)));
  return (current ?? sourceGroup(route.name, cardId))?.zone !== 'HAND';
}

function buildRouteCatalog(clientBuild) {
  const season = require('../data/season-card-data').seasonCardData(clientBuild);
  const key = season?.clientBuild ?? null;
  if (routeCatalogs.has(key)) return routeCatalogs.get(key);
  const archived = knowledge.activeGuideRoutes();
  const guides = season ? [...planningGuides(archived, clientBuild), ...season15Routes] : archived;
  const specs = growthSpecsData?.builds || Object.create(null);
  const playbooks = new Map((playbookData?.builds || []).map(b => [b.name, b]));
  const markersByGroup = new Map();
  for (const m of boxStatsData?.coreMarkers || []) {
    if (!m?.group || !m?.cardId) continue;
    if (!markersByGroup.has(m.group)) markersByGroup.set(m.group, []);
    markersByGroup.get(m.group).push(canonicalCardId(m.cardId));
  }

  const routes = guides.map(guide => {
    const tactic = guide.migration ? null : routeTactics.resolveRouteTactics(guide.id) || routeTactics.resolveRouteTactics(guide.name);
    const spec = specs[guide.name] || Object.create(null);
    const pb = playbooks.get(guide.name) || Object.create(null);
    const primaryTribe = normTribe(guide.race);
    const allTribes = [...new Set([
      primaryTribe,
      ...((spec.races || []).map(normTribe)),
    ].filter(Boolean))];

    // True Core Engines: cards that define the scaling loop
    // Never classify pure one-shot ON_PLAY battlecry generators as protected core anchors.
    const coreSet = new Set();
    const isOneShotBattlecryOnly = id => taxonomy.lookup(id, clientBuild)?.boardLifecycle === BoardLifecycle.SPENT_ONCE_PLAYED;
    const addCoreOrSupport = (id, intoSupport) => {
      const c = canonicalCardId(id);
      if (!c) return;
      if (isOneShotBattlecryOnly(c)) intoSupport.add(c);
      else coreSet.add(c);
    };
    const demotedSupport = new Set();
    if (!guide.migration) {
      for (const e of spec.engines || []) if (e?.cardId) addCoreOrSupport(e.cardId, demotedSupport);
      for (const c of spec.coreCards || []) if (c?.cardId && c.role !== 'body') addCoreOrSupport(c.cardId, demotedSupport);
    }
    for (const id of tactic?.cyclePolicy?.engineGateIds || []) addCoreOrSupport(id, demotedSupport);
    for (const id of tactic?.cyclePolicy?.protectedCoreIds || []) addCoreOrSupport(id, demotedSupport);
    for (const g of guide.coreGroups || []) {
      if (['multiplier', 'protection'].includes(g.role)) continue;
      for (const id of g.cardIds || []) addCoreOrSupport(id, demotedSupport);
    }

    // Support / Transition / Bridge / Group Marker cards: signal direction before Tier 5/6 cores arrive
    const supportSet = new Set(demotedSupport);
    for (const t of spec.transitions || []) if (t?.cardId) supportSet.add(canonicalCardId(t.cardId));
    for (const m of spec.mentions || []) if (m?.cardId) supportSet.add(canonicalCardId(m.cardId));
    for (const id of guide.transitionCardIds || []) supportSet.add(canonicalCardId(id));
    for (const id of guide.referenceCardIds || []) supportSet.add(canonicalCardId(id));
    for (const id of pb.transitionCardIds || []) supportSet.add(canonicalCardId(id));
    for (const id of pb.mentionedCardIds || []) supportSet.add(canonicalCardId(id));
    for (const id of tactic?.targetPolicy?.preferredCarriers || []) supportSet.add(canonicalCardId(id));
    for (const id of markersByGroup.get(guide.group) || []) {
      if (!coreSet.has(id)) supportSet.add(id);
    }
    for (const id of coreSet) supportSet.delete(id);

    if (season) {
      const offered = id => season.catalog.records[id]?.availability.channels.minion === true;
      const declared = new Set(guide.coreGroups.flatMap(group=>group.cardIds.map(canonicalCardId)));
      for (const id of coreSet) if (!offered(id)&&!declared.has(id)) coreSet.delete(id);
      for (const id of supportSet) if (!offered(id)) supportSet.delete(id);
    }
    const coreIds = [...coreSet].filter(Boolean);
    const supportIds = [...supportSet].filter(Boolean);
    const engineTiers = coreIds.map(id => season ? season.catalog.records[id]?.printed.tier : printedTierOf(id)).filter(t => t >= 2);
    const minCoreTier = engineTiers.length ? Math.min(...engineTiers) : 4;
    const peakCoreTier = engineTiers.length ? Math.max(...engineTiers) : 5;
    const synergyAxes = routeTactics.routeSynergyAxes(guide.id);
    const trinketNames = new Set((pb.trinkets || spec.trinkets || []).filter(Boolean));

    return Object.freeze({
      id: guide.id,
      name: guide.name,
      group: guide.group || null,
      primaryTribe,
      tribes: allTribes,
      learningRank: guide.learningRank ?? 99,
      tacticText: pb.tactic || spec.tactic || guide.description || null,
      lateGameHint: pb.lateGameHint || null,
      trinketNames,
      coreIds,
      coreSet,
      supportIds,
      supportSet,
      minCoreTier: Math.max(3, minCoreTier),
      peakCoreTier: Math.max(4, peakCoreTier),
      synergyAxes,
      tactic,
      entry: guide.entry,
      ...(guide.clientBuild?{guideGroups:guide.coreGroups}:{}),
    });
  });

  routeCatalogs.set(key, routes);
  return routes;
}

function collectZoneAxisWeights(stateV5) {
  const weights = new Map(stateV5.activeModifiers?.axisWeights || []);
  for (const u of stateV5.board) {
    const scale = u.tier >= 4 ? 0.55 : u.tier === 3 ? 0.35 : 0.18;
    for (const ax of u.synergyAxes || []) {
      weights.set(ax, (weights.get(ax) || 0) + scale);
    }
  }
  for (const h of stateV5.hand) {
    if (!h.isMinion) continue;
    for (const ax of h.synergyAxes || []) {
      weights.set(ax, (weights.get(ax) || 0) + 0.22);
    }
  }
  return weights;
}

function ownedTrinketNames(stateV5) {
  const names = new Set();
  for (const tr of stateV5.trinkets || []) {
    const def = stateV5.brain?.card?.(tr.cardId);
    if (def?.name) names.add(String(def.name).trim());
  }
  return names;
}

function scoreSingleRoute(route, stateV5, ctxShared) {
  const { lobbyTribes, boardBases, handBases, shopBases, ownedTiers, axisWeights, trinketNames, prevCommit, guideStates, ordinaryPool } = ctxShared;
  const guideState = guideStates?.get(route.id);
  if (guideState?.available===false) return null;
  if (!guideState && route.primaryTribe && lobbyTribes.length > 0 && !lobbyTribes.includes(route.primaryTribe)) {
    return null;
  }

  const boardCores = route.coreIds.filter(id => boardBases.has(id) && coreWorksOnBoard(route, id));
  const handCores = route.coreIds.filter(id => handBases.has(id));
  const shopCores = route.coreIds.filter(id => shopBases.has(id));
  const boardSupports = route.supportIds.filter(id => boardBases.has(id));
  const handSupports = route.supportIds.filter(id => handBases.has(id));
  const shopSupports = route.supportIds.filter(id => shopBases.has(id));
  const routeReady = route.entry?.(stateV5);
  if (route.entry && !boardCores.length && !handCores.length && !shopCores.length) return null;

  let tribeBoardWeight = 0;
  let highTierTribeHits = 0;
  for (const u of stateV5.board) {
    const matchesTribe = route.primaryTribe
      ? (u.tribes.includes(route.primaryTribe) || (route.primaryTribe === 'ABERRATION' && u.tribes.includes('ALL')))
      : (route.tribes.some(t => u.tribes.includes(t)));
    if (!matchesTribe) continue;
    tribeBoardWeight += u.tier >= 4 ? 1.25 : u.tier === 3 ? 0.85 : 0.45;
    if (u.tier >= 3) highTierTribeHits += 1;
  }

  let axisScore = 0;
  for (let i = 0; i < route.synergyAxes.length && i < 6; i++) {
    const ax = route.synergyAxes[i];
    const w = axisWeights.get(ax) || 0;
    const rankFactor = i < 2 ? 0.14 : 0.08;
    axisScore += Math.min(0.35, w * rankFactor);
  }
  axisScore = Math.min(0.65, axisScore);

  let trinketBonus = 0;
  for (const tn of trinketNames) {
    if (route.trinketNames.has(tn)) trinketBonus += 0.42;
  }

  const priorObj = knowledge.statisticPrior('route', route.name, stateV5.ctx || {});
  const priorAdj = Number.isFinite(priorObj?.adjustment) ? priorObj.adjustment : 0;
  const rankPrior = Math.max(0, (34 - route.learningRank) * 0.004);

  let score = 0;
  const reasons = [];

  if (boardCores.length > 0) {
    const maxTier = Math.max(...boardCores.map(id => ownedTiers.get(id) ?? printedTierOf(id)));
    const corePts = 0.65 * Math.min(3, boardCores.length) + (maxTier >= 5 ? 0.35 : maxTier >= 4 ? 0.2 : 0);
    score += corePts;
    reasons.push(`在场核心×${boardCores.length}`);
  }
  if (handCores.length > 0) {
    score += 0.42 * Math.min(2, handCores.length);
    reasons.push(`手牌核心×${handCores.length}`);
  }
  if (shopCores.length > 0) {
    score += 0.36 * Math.min(2, shopCores.length);
    reasons.push(`酒馆出现核心×${shopCores.length}`);
  }

  const totalSupports = boardSupports.length * 1.0 + handSupports.length * 0.7 + shopSupports.length * 0.45;
  if (totalSupports > 0) {
    const supPts = Math.min(0.55, totalSupports * 0.2);
    score += supPts;
    reasons.push(`过渡/组件契合(${boardSupports.length + handSupports.length}持/${shopSupports.length}店)`);
  }

  if (tribeBoardWeight > 0) {
    const tribePts = Math.min(0.55, tribeBoardWeight * 0.16);
    score += tribePts;
    reasons.push(`场面阵容契合(${highTierTribeHits > 0 ? `${highTierTribeHits}高本` : '铺垫'})`);
  }
  if (route.primaryTribe && stateV5.board.length >= 4) {
    const tribeCounts = new Map();
    for (const u of stateV5.board) for (const t of u.tribes || []) if (t !== 'ALL') tribeCounts.set(t, (tribeCounts.get(t) || 0) + 1);
    const ownCnt = tribeCounts.get(route.primaryTribe) || 0;
    const dominantCnt = Math.max(0, ...tribeCounts.values());
    if (dominantCnt >= 4 && dominantCnt - ownCnt >= 3) score -= 0.55;
  }

  if (axisScore >= 0.08) {
    score += axisScore;
    reasons.push(`机制/饰品轴协同+${axisScore.toFixed(2)}`);
  }
  if (trinketBonus > 0) {
    score += trinketBonus;
    reasons.push('专属饰品已就位');
  }

  // Live Multiplier Synergy (Brann / Rivendare / Drakkari on board)
  const mults = stateV5.activeModifiers?.multipliers || {};
  const bcMult = mults.battlecry || 1;
  const drMult = mults.deathrattle || 1;
  const eotMult = mults.turn_end || 1;
  if (bcMult >= 2 && (route.synergyAxes.includes('mech:battlecry') || ['battlecry', 'murloc', 'elemental', 'pirate'].includes(route.tactic?.cyclePolicy?.fuelKind))) {
    const mBoost = 0.32 * Math.min(2, bcMult - 1);
    score += mBoost;
    reasons.push(`在场战吼×${bcMult}倍增`);
  }
  if (drMult >= 2 && route.synergyAxes.includes('mech:deathrattle')) {
    score += 0.30 * Math.min(2, drMult - 1);
    reasons.push(`在场亡语×${drMult}倍增`);
  }
  if (eotMult >= 2 && route.synergyAxes.includes('mech:end_turn')) {
    score += 0.30 * Math.min(2, eotMult - 1);
    reasons.push(`在场回合末×${eotMult}倍增`);
  }

  // Late engine-gate decay when shopBuff engine itself is missing at Round >= 8
  const engineGateIds = route.tactic?.cyclePolicy?.engineGateIds || [];
  const missingShopEngine = Boolean(
    route.tactic?.shopPolicy?.shopBuffRoute
    && engineGateIds.length > 0
    && stateV5.round >= 8
    && !engineGateIds.some(id => boardBases.has(canonicalCardId(id)) || handBases.has(canonicalCardId(id))),
  );
  if (missingShopEngine) {
    score -= 0.45;
  }

  score += priorAdj + rankPrior;

  const isSameAsPrev = prevCommit?.routeId === route.id && prevCommit?.gameId === stateV5.gameId;
  const prevStalled = Boolean(prevCommit?.stalled);
  if (isSameAsPrev && !prevStalled) {
    score += boardCores.length > 0 ? 0.55 : 0.30;
    reasons.push('延续既有路线规划');
  }

  const ownedCoresCount = boardCores.length + handCores.length;
  const maxOwnedCoreTier = ownedCoresCount > 0
    ? Math.max(...[...boardCores, ...handCores].map(id => ownedTiers.get(id) ?? printedTierOf(id)))
    : 0;

  const zeroAnchor = ownedCoresCount === 0 && shopCores.length === 0 && trinketBonus === 0;
  let stage = 'scout';
  if (
    !missingShopEngine
    && ((boardCores.length >= 1 && (maxOwnedCoreTier >= 4 || boardCores.length + boardSupports.length >= 2))
      || ownedCoresCount >= 2)
  ) {
    stage = 'committed';
  } else if (
    missingShopEngine && ownedCoresCount >= 2
  ) {
    stage = 'committed';
  } else if (
    stateV5.round >= 4
    && (!zeroAnchor
      ? (score >= 0.24 || ownedCoresCount >= 1 || shopCores.length >= 1 || trinketBonus > 0 || tribeBoardWeight >= 1.2)
      : ((boardSupports.length + handSupports.length >= 2 && score >= 0.34) || tribeBoardWeight >= 1.2 || score >= 0.52))
  ) {
    stage = 'direction';
  } else if (stateV5.round >= 2 && (ownedCoresCount >= 1 || shopCores.length >= 1) && score >= 0.45) {
    stage = 'direction';
  }

  if (guideState) {
    if (stage === 'committed' && guideState.phase !== 'committed') stage = 'direction';
    if (guideState.phase === 'committed') stage = 'committed';
    if (stage !== 'scout' && guideState.missingAxes.length) reasons.push('仍缺当前教程所需的核心、触发或受益目标');
    if (Number.isFinite(guideState.switchCost) && Number.isFinite(stateV5.ctx.gold)) {
      const shortfall = Math.max(0, guideState.switchCost - stateV5.ctx.gold);
      score -= goldUtility(shortfall);
      if (shortfall > 0) reasons.push(`已见缺件的当前报价仍差${shortfall}金`);
    }
  } else if (route.entry) {
    if (routeReady) {
      stage = 'committed';
      reasons.push('当前阵容具备教程的收益引擎和触发来源');
    } else {
      stage = 'direction';
      reasons.push('当前阵容仍缺教程的收益引擎或触发来源');
    }
  }

  const missingCores = route.coreIds.filter(id => !boardCores.includes(id) && !handBases.has(id));
  return {
    route,
    score: Number(score.toFixed(4)),
    stage,
    ...routeTierAccess(stateV5,{route,stage,routeReady,guideState,missingCores,ordinaryPool}),
    routeReady,
    guideState,
    boardCores,
    handCores,
    shopCores,
    boardSupports,
    ownedCoresCount,
    reasons,
  };
}

// 教程路线是“高手先验”；当局面里没有任何教程核心、而实时协同图已形成强闭环时，自主演化路线接管。
function pickEmergentPlan(stateV5, best) {
  const plan = stateV5.synergyGraph?.emergentPlan;
  if (!plan || stateV5.round < 5 || plan.score < 0.85) return null;
  const incumbentWorks = best?.guideState ? best.guideState.phase === 'committed'
    || best.guideState.phase === 'survival' && best.guideState.resources.ready
    : best?.ownedCoresCount > 0;
  if (best && (incumbentWorks || plan.score <= best.score + 0.25)) return null;
  return plan;
}

function emergentLifecycle(stateV5, plan, prev) {
  const graph = stateV5.synergyGraph;
  const coreIds = [...plan.coreBaseIds];
  const routeId = `emergent:${plan.channels.join('+')}`;
  const stage = coreIds.length >= 2 ? 'committed' : 'direction';
  const stageLabel = stage === 'committed' ? '核心成型' : '方向孕育';
  const route = {
    id: routeId, name: plan.title, group: 'emergent', primaryTribe: null, tribes: [], learningRank: 99,
    tacticText: plan.title, lateGameHint: null, trinketNames: new Set(), coreIds, coreSet: plan.coreBaseIds,
    supportIds: [], supportSet: new Set(), minCoreTier: 4, peakCoreTier: plan.targetTier, synergyAxes: [], tactic: null,
  };
  const reasons = [`实时协同闭环 ${plan.channels.join('+')}`, `涌现核心×${coreIds.length}`];
  const saturated = stage === 'committed' && stateV5.tier >= 5 && stateV5.tier >= plan.targetTier;
  const targetTier = saturated ? stateV5.tier : Math.max(stateV5.tier, plan.targetTier);
  const sameAsPrev = prev?.routeId === routeId;
  const commitment = {
    routeId, name: plan.title, stage, stageLabel, targetTier, tactic: plan.title, lateGameHint: null, race: null,
    group: 'emergent', coreIds, supportIds: [], trinkets: [], score: plan.score, runnerUp: null, reasons,
    gameId: stateV5.gameId, round: stateV5.round, committedAtRound: sameAsPrev ? (prev.committedAtRound ?? stateV5.round) : stateV5.round,
    lastProgressRound: stateV5.round, bestOwnedCoreCount: coreIds.length, ownedCoreCount: coreIds.length,
    boardSupportCount: 0, stalled: false, currentScores: [],
  };
  return {
    stage, stageLabel, tactic: null, commitment, candidates: [], targetTier, routeSaturated: saturated,
    active: { route, score: plan.score, stage, targetTier, boardCores: coreIds, handCores: [], shopCores: [],
      boardSupports: [], ownedCoresCount: coreIds.length, routeSaturated: saturated, reasons },
    isTrueCore: id => plan.coreBaseIds.has(canonicalCardId(id)),
    isSupportCard: id => graph.isEmergentFuel({ cardId: id }),
  };
}

function evaluateRouteLifecycle(stateV5, previousCommitment = null) {
  const routes = buildRouteCatalog(stateV5.clientBuild);
  const boardBases = new Set(stateV5.board.map(e => e.baseId).filter(Boolean));
  const handBases = new Set(stateV5.hand.map(e => e.baseId).filter(Boolean));
  const shopBases = new Set(stateV5.shop.map(e => e.baseId).filter(Boolean));
  const ownedTiers = new Map();
  for (const entity of [...stateV5.hand, ...stateV5.board]) if (entity.baseId && Number.isFinite(entity.tier))
    ownedTiers.set(entity.baseId, Math.max(entity.tier, ownedTiers.get(entity.baseId) ?? 0));
  const axisWeights = collectZoneAxisWeights(stateV5);
  const trinketNames = ownedTrinketNames(stateV5);
  const { assessGuideRoutes, matchesGuideResource, ordinaryGuidePool } = require('../brain/guide-strategy');
  const guideContext = {
    ...stateV5.ctx, brain:stateV5.brain, state:stateV5.bgState, clientBuild:stateV5.clientBuild,
    gameId:stateV5.gameId, round:stateV5.round, maxTavernTier:stateV5.maxTier,
    survivalRisk:stateV5.survivalRisk, legal:stateV5.legal,
  };
  const ordinaryPool = ordinaryGuidePool(guideContext);
  const guideStates = routes.some(route=>route.guideGroups)
    ? new Map(assessGuideRoutes(guideContext, ordinaryPool).map(row=>[row.id,row])) : null;

  function guideRouteIds(action, activeGuideId) {
    const targetCallback = action.guideSpellExpected?.sources?.some(source => source.entityId === action.target);
    return [...(guideStates?.values() ?? [])].filter(guide => guide.available && guide.coverage.patch === 'card-rule-bound'
      && (guide.id === activeGuideId || (targetCallback && guide.strategyScores.payoff > 0 && guide.resources.targetBindings?.length))
      && matchesGuideResource(action, guide)).map(guide => guide.id);
  }

  const prevValid = previousCommitment?.gameId === stateV5.gameId ? previousCommitment : null;
  const ctxShared = {
    lobbyTribes: stateV5.lobbyTribes,
    boardBases,
    handBases,
    shopBases,
    ownedTiers,
    axisWeights,
    trinketNames,
    guideStates,
    ordinaryPool,
    prevCommit: prevValid,
  };

  const scored = [];
  for (const route of routes) {
    const row = scoreSingleRoute(route, stateV5, ctxShared);
    if (row) scored.push(row);
  }
  scored.sort((a, b) => b.score - a.score || a.route.learningRank - b.route.learningRank);

  const best = scored[0] || null;
  const runnerUp = scored[1] || null;
  const emergentPlan = pickEmergentPlan(stateV5, best);
  if (emergentPlan) return { ...emergentLifecycle(stateV5, emergentPlan, prevValid), guideRouteIds };
  const graph = stateV5.synergyGraph;

  if (!best) {
    return {
      stage: 'scout',
      stageLabel: '探路过渡',
      active: null,
      commitment: null,
      guideRouteIds,
      candidates: [],
      targetTier: Math.min(stateV5.maxTier, stateV5.round >= 6 ? 4 : 3),
      routeSaturated: false,
    };
  }

  // Track stall & pivot progression across rounds
  const sameAsPrev = prevValid?.routeId === best.route.id;
  const committedAtRound = sameAsPrev ? (prevValid.committedAtRound ?? stateV5.round) : stateV5.round;
  const prevBestCores = sameAsPrev ? (prevValid.bestOwnedCoreCount || 0) : 0;
  const bestOwnedCoreCount = Math.max(prevBestCores, best.ownedCoresCount);
  const progressed = !sameAsPrev || best.ownedCoresCount > prevBestCores || best.boardSupports.length > (prevValid?.boardSupportCount || 0);
  const lastProgressRound = progressed ? stateV5.round
    : Math.max(prevValid?.lastProgressRound ?? committedAtRound,best.guideState?.lastGrowthRound??0);
  const stalled = best.stage !== 'committed' && stateV5.round >= 7 && (stateV5.round - lastProgressRound >= 3);

  const stageLabel = best.stage === 'committed'
    ? '核心成型'
    : best.stage === 'direction'
      ? '方向孕育'
      : '探路过渡';

  // Expose active commitment from direction/committed (and scout from R2+ when clear signal exists)
  const shouldExposeCommitment = best.stage === 'committed'
    || best.stage === 'direction'
    || (stateV5.round >= 2 && best.score >= 0.22);

  const commitment = shouldExposeCommitment
    ? {
        routeId: best.route.id,
        name: best.route.name,
        stage: best.stage,
        stageLabel,
        targetTier: best.targetTier,
        tactic: best.route.tacticText,
        lateGameHint: best.route.lateGameHint,
        race: best.route.primaryTribe,
        group: best.route.group,
        coreIds: best.route.coreIds,
        supportIds: best.route.supportIds,
        trinkets: [...best.route.trinketNames],
        score: best.score,
        runnerUp: runnerUp ? { routeId: runnerUp.route.id, name: runnerUp.route.name, score: runnerUp.score } : null,
        reasons: best.reasons,
        gameId: stateV5.gameId,
        round: stateV5.round,
        committedAtRound,
        lastProgressRound,
        bestOwnedCoreCount,
        ownedCoreCount: best.ownedCoresCount,
        boardSupportCount: best.boardSupports.length,
        stalled,
        ...(best.guideState?{guide:{phase:best.guideState.phase,missingAxes:best.guideState.missingAxes,
          resource:best.guideState.resources.resource,
          verifiedGrowth:best.guideState.verifiedGrowth,switchCost:best.guideState.switchCost,
          exitReasons:best.guideState.exitReasons}}:{}),
        currentScores: scored.slice(0, 8).map(r => ({ routeId: r.route.id, name: r.route.name, score: r.score, stage: r.stage })),
      }
    : null;

  return {
    stage: best.stage,
    stageLabel,
    active: best,
    tactic: best.stage !== 'scout' ? best.route.tactic : null,
    commitment,
    guideRouteIds,
    candidates: scored.slice(0, 5),
    targetTier: best.targetTier,
    routeSaturated: best.routeSaturated,
    preferCurrentShop: best.preferCurrentShop,
    isTrueCore: (cardId, zone) => (zone !== 'board' || coreWorksOnBoard(best.route, cardId)
        && (!stateV5.prioritizeCurrentCombat || (!best.route.entry || best.routeReady)
          && (!best.guideState || best.guideState.phase==='committed')))
      && (best.route.coreSet.has(canonicalCardId(cardId))
        || Boolean(graph?.isEmergentCore({ baseId: canonicalCardId(cardId) }))),
    isSupportCard: cardId => best.route.supportSet.has(canonicalCardId(cardId))
      || Boolean(graph?.emergentPlan && graph.emergentPlan.score >= 0.6 && graph.isEmergentFuel({ cardId })),
  };
}

module.exports = {
  buildRouteCatalog,
  evaluateRouteLifecycle,
};
