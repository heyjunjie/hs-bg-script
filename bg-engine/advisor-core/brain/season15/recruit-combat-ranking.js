'use strict';

const { hardwarePerformanceProfile } = require('../../config/runtime-env');
const { combatRerankDefaultMs } = hardwarePerformanceProfile();

function recruitCombatBudget(search, state, ctx, snap, at, spentMs, knownContinuation) {
  const searchSlack = search.deadline - at;
  if (!ctx.prioritizeCurrentCombat || knownContinuation || search.pendingDeployment
    || snap.recruitTimeAssumed || !Number.isFinite(snap.recruitRemainingMs)
    || Number.isFinite(snap.manualReadOnlyBudgetMs)) return searchSlack;
  const opponent = state.opponentBoards?.get(state.nextOpponentId);
  if (!opponent?.board?.length || opponent.turn > state.turn
    || Math.ceil(state.turn / 2) - Math.ceil(opponent.turn / 2) > 1) return searchSlack;
  // A completed beam has its own deadline. Use remaining decision time for
  // the current opponent without taking time reserved for physical input.
  const currentCombat = Math.min(combatRerankDefaultMs,
    search.decisionDeadline - at, (snap.recruitRemainingMs - spentMs - 1800) * .05);
  return Math.max(searchSlack, currentCombat);
}

function compareCurrentCombatWithRefresh(search, lines, brain, state, ctx, snap) {
  const result = brain.rerankByCombat({ firstAction: null, steps: [], lines }, ctx, state, snap);
  const audit = result.combatRerank;
  if (!audit) return search;
  const urgent = ctx.prioritizeCurrentCombat === true;
  const scoped = { ...audit, comparisonScope: urgent ? 'bound-current-combat-versus-hold-before-refresh'
    : 'bound-combat-spell-versus-hold-before-refresh' };
  if (audit.skipped) return { ...search, combatRerank: scoped };
  if (audit.combatValuePolicy !== 'replace-bound-current-combat') {
    return { ...search, combatRerank: { ...scoped, skipped: 'combat-spell-next-opponent-not-current' } };
  }
  const chosen = urgent ? audit.lines.reduce((best, row, index) =>
    row.currentCombatDelta > 0 && row.score > Math.max(0, search.score, audit.lines[best]?.score ?? -Infinity) ? index : best, -1)
    : audit.chosen;
  const evaluated = audit.lines?.[chosen];
  const selected = lines[evaluated?.lineIndex];
  if (!selected || evaluated.score <= search.score) return { ...search, combatRerank: scoped };
  const { alternatives, ...refresh } = search;
  return { ...search, ...selected, heuristicScore: selected.score, score: evaluated.score, combatEvaluated: true,
    alternatives: [refresh, ...alternatives.filter(line => line !== selected)], combatRerank: { ...scoped, chosen } };
}

function rankRecruitPlansByCombat(search, brain, state, ctx, snap, spentMs = 0, decisionBudgetMs = Infinity) {
  if (!brain.combatRerank || !brain.experiment?.combatRerank || !state?.opponentBoards?.size) return search;
  if (decisionBudgetMs <= 0) return { ...search, combatRerank: { skipped: 'decision-clock-exhausted', budgetMs: 0 } };
  const ranked = [search, ...(search.alternatives ?? [])];
  const actions = ranked.filter(line => line.action);
  if (!actions.length) return search;
  if (search.upgradeDecision?.eligible && search.upgradeDecision?.upgradeFirst && search.action?.kind === 'techUp') {
    return { ...search, combatRerank: { skipped: 'curve-upgrade-protected', plannedLines: actions.length } };
  }
  if (actions.length === ranked.length) ranked.push({ action: null, steps: [], score: 0 });
  const freshClock = snap.recruitTimeAssumed !== true && Number.isFinite(snap.recruitRemainingMs);
  const remainingMs = freshClock ? Math.max(0, snap.recruitRemainingMs - spentMs) : null;
  function boundary(line) {
    if (line.combatProjection?.status !== 'modeled' || !Array.isArray(line.board)
      || line.combatObservationBoundary || line.observedRefillPolicy || line.tripleResourceObservationRequired) {
      return line.combatProjection?.reasons?.[0] ?? line.boundaryReason ?? 'unobserved-terminal-board';
    }
    const duration = line.estimatedDurationMs ?? line.durationMs;
    if (freshClock && !(Number.isFinite(duration) && duration <= remainingMs)) return 'line-exceeds-recruit-clock';
    return null;
  }
  const boundaries = actions.map(boundary);
  const combatSnap = { ...snap, ...(freshClock ? { recruitRemainingMs: remainingMs } : {}), decisionBudgetMs };
  if (search.steps?.length === 1 && search.action?.kind === 'refresh' && boundaries[0] === 'new-shop-unknown') {
    const ready = actions.filter((line, index) => !boundaries[index] && (line.scope === 'current-shop-combat-spell'
      || ctx.prioritizeCurrentCombat === true && line.completion?.closed === true));
    if (ready.length) return compareCurrentCombatWithRefresh(search, ready, brain, state, ctx, combatSnap);
  }
  if ((search.action && boundaries[0]) || boundaries.every(Boolean)) {
    return { ...search, combatRerank: { skipped: 'incumbent-or-terminal-board-unavailable',
      reason: boundaries[0], plannedLines: actions.length } };
  }
  const lines = actions.map((line, i) => boundaries[i] ? { ...line, combatProjection: {
    status: 'observation-boundary', reasons: [boundaries[i]],
  } } : line);
  const result = brain.rerankByCombat({ ...search, firstAction: search.action, lines }, ctx, state, combatSnap);
  const audit = result.combatRerank;
  if (!audit) return search;
  if (audit.skipped || !audit.lines?.length) return { ...search, combatRerank: audit };

  const evaluated = new Map(audit.lines.map(row => {
    const line = actions[row.lineIndex];
    return [line, { ...line, heuristicScore: line.score, score: row.score, combatEvaluated: true }];
  }));
  const scored = [...evaluated.values()].sort((a, b) => b.score - a.score);
  const preferred = result.firstAction && evaluated.get(actions[audit.lines[audit.chosen].lineIndex]);
  if (preferred && preferred !== scored[0]) {
    scored.splice(scored.indexOf(preferred), 1);
    scored.unshift(preferred);
  }
  // Unassessed plans retain their side of the original wait decision.
  const holdAt = ranked.findIndex(line => !line.action);
  const hold = ranked[holdAt];
  const merge = (previous, assessed) => {
    const ordered = [];
    let i = 0;
    for (const line of previous) {
      if (!evaluated.has(line)) ordered.push(line);
      else if (i < assessed.length) ordered.push(assessed[i++]);
    }
    return [...ordered, ...assessed.slice(i)];
  };
  const before = merge(ranked.slice(0, holdAt), scored.filter(line => line.score > 0));
  const after = merge(ranked.slice(holdAt + 1), scored.filter(line => line.score <= 0));
  const wait = result.firstAction ? hold : { ...hold, guardrail: result.reason };
  const [first, ...alternatives] = [...before, wait, ...after];
  return { ...first, alternatives, combatRerank: audit, expanded: search.expanded, timedOut: search.timedOut,
    pendingDeployment: search.pendingDeployment, searchReport: search.searchReport, rejections: search.rejections,
    searchStatus: search.searchStatus, searchStopReason: search.searchStopReason };
}

module.exports = { rankRecruitPlansByCombat, recruitCombatBudget };
