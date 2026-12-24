'use strict';

const { isDeepStrictEqual } = require('node:util');
const _reqActions = () => require('../actions');
const _reqResourceClosure = () => require('./resource-closure');
const _reqSurvivalRisk = () => require('./survival-risk');
const _reqOpponentCounter = () => require('./opponent-counter');
const _reqEndTurnStrategy = () => require('./end-turn-strategy');
const { makeCombatScorer } = require('./combat-scorer');
const { hardwarePerformanceProfile } = require('../config/runtime-env');

const BOARD_MAX = 7;
const HAND_MAX = 10;
const SIM_WEIGHT = 1.5;
const _perf = hardwarePerformanceProfile();
const SIM_BUDGET_MS = _perf.combatRerankDefaultMs;
const SIM_MAX_BUDGET_MS = _perf.combatRerankMaxMs;

function rerankByCombat(brain, plan, ctx, state, snap, createScorer = makeCombatScorer) {
  if (!plan.lines?.length) return plan;
  if (plan.observedRefillPolicy) return { ...plan, combatRerank: { skipped: 'observed-branch-refill; no single terminal board' } };
  if (plan.tripleResourceObservationRequired) return { ...plan,
    combatRerank: { skipped: 'mixed-triple-merge-requires-observation; no deterministic combat projection' } };
  const freshTime = snap.recruitTimeAssumed !== true && Number.isFinite(snap.recruitRemainingMs);
  const allottedMs = Math.min(snap.decisionBudgetMs ?? Infinity, freshTime ? Math.max(0, Math.min(SIM_MAX_BUDGET_MS,
    (plan.lines.length + 1) * 200, (snap.recruitRemainingMs - 1800) * .05)) : SIM_BUDGET_MS);
  const comparisonStarted = performance.now();
  plan = _reqResourceClosure().pruneBoundPlan(plan, { budgetMs: Math.min(80, allottedMs * .2), now: () => performance.now() });
  if (!brain.combatRerank || !brain.experiment.combatRerank) return plan;
  if (allottedMs === 0) return { ...plan, combatRerank: { skipped: 'insufficient-combat-time', budgetMs: 0 } };
  const incompleteLines = plan.lines.flatMap((line, index) =>
    line.steps?.some(step => step.magneticExpected && step.magneticExpected.combatModeled !== true) ? [index] : []);
  const incumbentSteps = plan.steps ?? (plan.firstAction ? [plan.firstAction] : []);
  if (incompleteLines.length && incumbentSteps.some(step => step.magneticExpected && step.magneticExpected.combatModeled !== true)) return { ...plan,
    combatRerank: { skipped: 'magnetic-effects-unmodeled', incompleteLines } };
  const purchaseIncompleteLines = plan.lines.flatMap((line, index) =>
    line.steps?.some(step => step.purchaseGrowthExpected) ? [index] : []);
  if (purchaseIncompleteLines.length && incumbentSteps.some(step => step.purchaseGrowthExpected)) return { ...plan,
    combatRerank: { skipped: 'purchase-growth-effects-unmodeled', incompleteLines: purchaseIncompleteLines } };
  const observedBranchLines = plan.lines.flatMap((line, index) => line.observedRefillPolicy ? [index] : []);
  const mixedTripleLines = plan.lines.flatMap((line, index) => line.tripleResourceObservationRequired ? [index] : []);
  const unresolved = plan.lines.flatMap((line, index) => line.combatProjection?.status === 'observation-boundary'
    ? [{ index, reason: line.combatProjection.reasons?.[0] ?? 'unavailable-combat-projection' }] : []);
  const excludedLines = new Set([...incompleteLines, ...purchaseIncompleteLines, ...observedBranchLines, ...mixedTripleLines,
    ...unresolved.map(row => row.index)]);
  if (excludedLines.size === plan.lines.length) return { ...plan, combatRerank: { skipped: 'no-complete-combat-lines', incompleteLines: [...excludedLines] } };
  if (brain.simCache.turn !== snap.turn) brain.simCache = { turn: snap.turn, map: new Map() };
  const scorer = createScorer({ state, cards: brain.cards, cache: brain.simCache.map,
    nextOpponentOnly: true, recentFallback: true, recruitContext: ctx });
  if (!scorer) return plan;
  const budgetMs = Math.max(0, allottedMs - (performance.now() - comparisonStarted));
  const deadline = Date.now() + budgetMs;
  const evaluateCombat = (board, projection) => scorer.scoreDetail
    ? scorer.scoreDetail(board, deadline, projection) : { value: scorer.score(board, deadline, projection) };
  const baseDetail = evaluateCombat(ctx.board), base = baseDetail?.value;
  if (base == null) return { ...plan, combatRerank: { skipped: scorer.failure?.reason || 'timeout', budgetMs,
    ...(scorer.opponentFallback ? { opponentFallback: scorer.opponentFallback } : {}) } };
  const nextModel = baseDetail?.scenarios?.find(s => s.next);
  const replaceCombat = ['modeled', 'admissible', 'enumerated', 'sampled'].includes(baseDetail?.endTurnProjection?.status)
    && nextModel?.ageRounds >= 0 && nextModel.ageRounds <= 1;
  const combatDelta = line => {
    const parts = line.foundationValue?.terminalComponents;
    if (!replaceCombat || !Array.isArray(parts?.before) || !Array.isArray(parts.after)) return 0;
    let delta = 0;
    for (const name of ['tempo', 'nextEndTurn']) {
      const before = parts.before.find(p => p.component === name)?.value, after = parts.after.find(p => p.component === name)?.value;
      if (!Number.isFinite(before) || !Number.isFinite(after)) return 0;
      delta += after - before;
    }
    return delta;
  };
  const scopedSurvivalRisk = nextModel
    ? _reqSurvivalRisk().survivalRisk({ health: nextModel.effectiveHealth ?? ctx.rawHealth ?? ctx.health,
      armor: nextModel.effectiveHealth != null || ctx.rawHealth == null ? 0 : ctx.armor, gameId: state.gameId, turn: state.turn, round: snap.round,
      previousCombat: brain.lastDecisionAudit?.previousCombat,
      combatModel: nextModel.effectiveHealth == null ? null : nextModel }) : ctx.survivalRisk;
  const same = isDeepStrictEqual,
    incumbent = plan.steps?.length ? plan.lines.find(line => same(line.steps, plan.steps)
      && ['board', 'hand', 'gold', 'resourceOutcome', 'completion'].every(field => plan[field] === undefined || same(line[field], plan[field]))) : null,
    emptyIncumbent = !plan.firstAction && !plan.steps?.length,
    scheduled = plan.lines.filter(line => line.steps?.[0]?.heroStatsExpected?.combatDamage || line.steps?.[0]?.heroStatsExpected?.marker),
    ordered = [...new Set([...(incumbent ? [incumbent] : []), ...scheduled, ...plan.lines])].filter(line => !excludedLines.has(plan.lines.indexOf(line))), evaluated = [];
  for (const line of ordered) {
    const detail = evaluateCombat(line.board, line.combatProjection), sim = detail?.value;
    if (sim == null) {
      if (!scorer.failure?.observationBoundary) break;
      unresolved.push({ index: plan.lines.indexOf(line), reason: scorer.failure.reason });
      continue;
    }
    const next = detail?.scenarios?.find(s => s.next && s.opponentId === nextModel?.opponentId && s.seenTurn === nextModel?.seenTurn);
    const risk = next ? _reqSurvivalRisk().survivalRisk({ health: next.effectiveHealth,
      armor: 0, gameId: state.gameId, turn: state.turn, combatModel: next }) : null;
    const riskDelta = scopedSurvivalRisk?.modeledLethalProbability != null && risk?.modeledLethalProbability != null
      ? scopedSurvivalRisk.modeledLethalProbability - risk.modeledLethalProbability : null;
    const currentCombatDelta = next && replaceCombat && baseDetail.endTurnProjection?.status === 'modeled'
      && detail.endTurnProjection?.status === 'modeled'
      ? detail.combatScores?.[detail.scenarios.indexOf(next)] - baseDetail.combatScores?.[baseDetail.scenarios.indexOf(nextModel)] : null;
    const removedCombatDelta = ['modeled', 'admissible', 'enumerated', 'sampled'].includes(detail?.endTurnProjection?.status) ? combatDelta(line) : 0;
    evaluated.push({ line, sim, detail, riskDelta, currentCombatDelta, removedCombatDelta,
      total: line.score - removedCombatDelta + SIM_WEIGHT * (sim - base) });
  }
  const partial = evaluated.length !== plan.lines.length, incumbentEvaluated = emptyIncumbent || !!incumbent && evaluated.some(e => e.line === incumbent);
  const audit = { base: Number(base.toFixed(3)), opponents: scorer.opponents, budgetMs,
    ...(scorer.opponentFallback ? { opponentFallback: scorer.opponentFallback } : {}),
    comparisonStatus: partial ? 'partial' : 'complete', evaluatedLines: evaluated.length, plannedLines: plan.lines.length,
    ...(excludedLines.size ? { incompleteLines: [...excludedLines] } : {}),
    ...(unresolved.length ? { unresolvedLines: unresolved } : {}),
    incumbentEvaluated, globalBestProven: false, ...(partial ? { failure: scorer.failure } : {}),
    ...(baseDetail?.valueRange ? { combatValueRange: baseDetail.valueRange } : {}),
    combatValuePolicy: replaceCombat ? 'replace-bound-current-combat' : 'historical-scenario-supplement',
    endTurnProjection: baseDetail?.endTurnProjection ?? null,
    lines: evaluated.map(x => ({ lineIndex: plan.lines.indexOf(x.line), score: x.total,
      steps: x.line.steps.map(a => a.kind), heuristic: Number(x.line.score.toFixed(3)),
      simDelta: Number((x.sim - base).toFixed(3)), modeledSurvivalDelta: x.riskDelta,
      ...(Number.isFinite(x.currentCombatDelta) ? { currentCombatDelta: x.currentCombatDelta } : {}),
      ...(x.detail?.valueRange ? { combatValueRange: x.detail.valueRange,
        conditionalLossRanges: x.detail.scenarios.map(s => ({ opponentId: s.opponentId, loss: s.lossProbabilityRange,
          lethal: s.lostLethalProbabilityRange, probabilitiesKnown: s.endTurnProbabilitiesKnown === true })) } : {}),
      removedCombatDelta: x.removedCombatDelta,
      retainedGrowthDelta: (x.detail?.retainedGrowth?.value || 0) - (baseDetail?.retainedGrowth?.value || 0),
      futureResourcesDelta: (x.detail?.futureResources?.value || 0) - (baseDetail?.futureResources?.value || 0),
      total: Number(x.total.toFixed(3)) })), survivalModel: scopedSurvivalRisk?.modelEvidence || null,
    survivalRisk: nextModel ? scopedSurvivalRisk : null };
  if (partial && !incumbentEvaluated)
    return { ...plan, combatRerank: { ...audit, skipped: 'incumbent-uncompared' } };
  if (!evaluated.length) return { ...plan, combatRerank: { ...audit, skipped: 'timeout' } };
  const best = evaluated.reduce((a, b) => (b.total > a.total + 1e-6 ? b : a));
  if (partial && best.total <= 0) return { ...plan, combatRerank: { ...audit, skipped: 'partial-no-positive-line' } };
  const lineDetails = evaluated.map(item => item.detail);
  const scenarios = baseDetail?.scenarioScores;
  if (Array.isArray(scenarios) && scenarios.length >= 2
    && lineDetails.every(item => Array.isArray(item?.scenarioScores)
      && item.scenarioScores.length === scenarios.length)) {
    const winners = scenarios.map((baseline, scenario) => evaluated.reduce((winner, item, index) => {
      const total = item.line.score - item.removedCombatDelta + SIM_WEIGHT
        * (lineDetails[index].scenarioScores[scenario] - baseline);
      return total > winner.total + 1e-6 ? { index, total } : winner;
    }, { index: -1, total: -Infinity }).index);
    audit.scenarioAgreement = winners.every(index => index === evaluated.indexOf(best))
      ? 'agree' : 'disagree';
    audit.scenarioWinners = winners;
    if (audit.scenarioAgreement === 'disagree')
      return { ...plan, combatRerank: { ...audit, skipped: 'scenario-disagreement' } };
  } else audit.scenarioAgreement = Array.isArray(scenarios) && scenarios.length === 1
    ? 'single-source' : 'unavailable';
  if (best.total <= 0) {
    return { ...plan, firstAction: null, steps: [], score: 0, combatRerank: { ...audit, chosen: null },
      reason: '模拟对战后没有正收益方案' };
  }
  return { ...plan, ...best.line, firstAction: best.line.steps[0], steps: best.line.steps, score: best.total,
    searchStatus: plan.searchStatus,
    estimatedDurationMs: best.line.durationMs,
    combatRerank: { ...audit, chosen: evaluated.indexOf(best) } };
}

function nextMove(brain, positioning, ctx, moves, memo, { forecastBudget = null, sharedLeftmostComparison = false } = {}) {
  if (!moves.length || memo.moves >= 12) return null;
  const explicitPositioning = Array.isArray(positioning) && positioning.length === ctx.board.length
    && new Set(positioning).size === ctx.board.length
    && positioning.every(id => ctx.board.some(e => e.id === id));
  const cardFor = id => brain.card(id), counterApi = _reqOpponentCounter(), endTurnStrategy = _reqEndTurnStrategy();
  const resources = board => endTurnStrategy.endTurnOpportunities(board, { cardFor, hand: ctx.hand }).value;
  const countersEnabled = brain.experiment.sevenPillars && brain.experiment.opponentCounters !== false;
  const counter = countersEnabled && !positioning
    ? counterApi.counterOrder(ctx.board, ctx.counterThreats, resources,
      { cardFor, preserveAttackEntityIds: ctx.preserveAttackEntityIds }) : null;
  if (counter) positioning = counter.order;
  const positioned = Array.isArray(positioning) && positioning.length === ctx.board.length
    && new Set(positioning).size === ctx.board.length
    ? positioning.map(id => ctx.board.find(e => e.id === id)) : null;
  const comparisonBoard = positioned?.every(Boolean) ? positioned : ctx.board;
  const current = ctx.board.map(e => e.id);
  const protectedAttacks = explicitPositioning ? [] : ctx.board.filter(e => counterApi.attackResourceProtected(e,
    { cardFor, preserveAttackEntityIds: ctx.preserveAttackEntityIds }))
    .map(e => e.id);
  const precedences = [], targets = new Set();
  if (!explicitPositioning && countersEnabled && ctx.counterThreats?.status === 'observed') {
    if (ctx.counterThreats.shields > 0) {
      const venom = comparisonBoard.find(e => ['VENOMOUS', 'POISONOUS'].some(key => {
        const field = key === 'VENOMOUS' ? 'venomous' : 'poisonous';
        const value = e.tags?.[key] ?? e[field] ?? e.keywords?.[field];
        return value === true || Number.isFinite(value) && value > 0;
      }));
      if (venom) targets.add(venom.id);
    }
    const guide = counterApi.endgameGuidance(comparisonBoard, ctx.counterThreats);
    if (guide?.concentrationRisk && ctx.counterThreats.tauntLethalHitters > 0)
      targets.add(guide.ownStatConcentration.entityId);
    for (const target of targets) {
      const index = comparisonBoard.findIndex(e => e.id === target);
      for (const prior of comparisonBoard.slice(0, index)) precedences.push([prior.id, target]);
    }
  }
  const orderAllowed = board => {
    if (explicitPositioning) return true;
    const ids = board.map(e => e.id);
    return protectedAttacks.every(id => ids.indexOf(id) <= current.indexOf(id))
      && precedences.every(([prior, target]) => ids.indexOf(prior) < ids.indexOf(target))
      && (!counter || resources(board) >= counter.resources.after);
  };
  const growthOrder = !explicitPositioning && !sharedLeftmostComparison && brain.experiment?.endTurnStrategy !== false
    ? endTurnStrategy.suggestEndTurnOrder(comparisonBoard, {
      cardFor, hand: ctx.hand || [], singleMove: true, forecastBudget, movableEntityIds: new Set(moves.map(move => move.entityId)),
      evaluateOrder: board => orderAllowed(board) ? brain.boardPlanValue(board, { ...ctx, board, forecastBudget }) : -Infinity,
    }) : null;
  const proposals = [...(growthOrder ? [growthOrder] : []),
    ...(positioning ? [{ order: positioning, reason: counter?.reason || '调站位' }] : [])];
  for (const proposal of proposals) {
    const ordered = proposal.order.map(id => ctx.board.find(e => e.id === id));
    if (ordered.length !== ctx.board.length || new Set(proposal.order).size !== ctx.board.length
      || !ordered.every(Boolean) || !orderAllowed(ordered)) continue;
    if (proposal.singleMove) {
      const selected = proposal.singleMove, move = moves.find(a => a.entityId === selected.entityId),
        fromPosition = current.indexOf(selected.entityId), staged = ctx.board.slice(), [source] = staged.splice(fromPosition, 1);
      staged.splice(selected.position, 0, source);
      if (move && staged.every((e, i) => e.id === proposal.order[i]) && orderAllowed(staged)) {
        memo.moves++;
        return { ...move, position: selected.position, fromPosition, reason: proposal.reason };
      }
      continue;
    }
    for (let i = 0; i < proposal.order.length; i++) {
      if (current[i] === proposal.order[i]) continue;
      const move = moves.find(a => a.entityId === proposal.order[i]);
      if (move) {
        const fromPosition = current.indexOf(proposal.order[i]), staged = ctx.board.slice();
        const [source] = staged.splice(fromPosition, 1); staged.splice(i, 0, source);
        if (orderAllowed(staged)) {
          memo.moves++;
          return { ...move, position: i, fromPosition, reason: proposal.reason };
        }
      }
      break;
    }
  }
  return null;
}

function explainNoAction(brain, snap, state, legalActionsNow, rawActions = legalActionsNow) {
  const options = state.parser.options;
  if (!options || !state.parser.optionsCaughtUp()) return '等待日志追上最新合法操作列表';
  if (state.pendingChoice) return '等待当前选择流程完成';
  if (rawActions.length && !legalActionsNow.length) return '当前局面的动作已连续失败两次，等待局面变化后重算';
  if (!legalActionsNow.length) return '游戏日志当前没有可执行操作';
  const audit = brain.lastDecisionAudit;
  const plan = audit?.turnPlan;
  const gold = snap.me.gold;
  if (plan?.stateRevision != null && plan.stateRevision !== options.seq)
    return '合法操作列表已更新，等待按新局面重算';
  const currentAudit = options.seq != null && plan?.stateRevision === options.seq && audit.round === snap.round
    && audit.gold === gold && audit.boardSize === snap.me.board.length && audit.handSize === snap.me.hand.length;
  const observationReasons = new Map();
  if (currentAudit) for (const row of audit.candidateFunnel?.rows || []) {
    if (!row.currentlyLegal || row.retained || row.selected || !legalActionsNow.some(action => action.kind === row.kind
      && action.entityId === row.entityId && (!action.cardId || !row.cardId || action.cardId === row.cardId))) continue;
    for (const code of row.diagnosis?.neededObservation || []) {
      const reason = code === 'CURRENT_DISCARD_SPELL_QUALITY_UNOBSERVED'
        ? '弃牌强化酒馆法术的来源状态、实时参数或目标未满足当前效果绑定' : code;
      observationReasons.set(`${row.entityId}:${code}`, `「${brain.card(row.cardId)?.name || row.cardId || row.entityId}」：${reason}`);
    }
  }
  const observationReason = observationReasons.size
    ? `部分动作尚未形成可用的主效绑定：${[...observationReasons.values()].join('；')}` : null;
  if (plan && !plan.firstAction && options.seq != null && plan.stateRevision === options.seq) {
    const legal = action => action && legalActionsNow.some(current => _reqActions().matchesLegalAction(action, current));
    const timedOut = plan.timedOut || plan.searchStatus === 'budget_exhausted';
    const modelBoundary = currentAudit && plan.searchStatus === 'model_boundary';
    const upgrade = plan.rootUpgrade?.completion?.closed && legal(plan.rootUpgrade.action) ? plan.rootUpgrade : null;
    const closedLines = (plan.lines || []).filter(line => line.completion?.closed && !line.completion.obligations?.length
      && !line.diagnosticOnly && line.executable !== false && legal(line.steps?.[0]) && line.resourceOutcome);
    const retained = closedLines.find(line => line.score > 0 && line.steps[0].kind !== 'techUp');
    const reservedForDiscard = closedLines.find(line => line.steps.length === 1 && line.steps[0].kind === 'play'
      && line.score < 0 && line.scoreBreakdown?.futureEndTurn < 0
      && line.scoreBreakdown.nextCombatEndTurn?.before?.discardedHandIds?.includes(line.steps[0].entityId));
    if (timedOut || upgrade || retained || reservedForDiscard || modelBoundary || plan.searchStatus === 'no_feasible_candidate') {
      const buys = legalActionsNow.filter(a => a.kind === 'buy'), level = legalActionsNow.find(a => a.kind === 'techUp');
      const boardSize = snap.me.board.length, boardMax = snap.capacityRules?.boardMax ?? BOARD_MAX;
      const formatOutcome = out => `预计余 ${out.gold} 金，${out.boardSize} 场、${out.handSize} 手牌`;
      const details = [`剩 ${gold} 金，场面 ${boardSize}/${boardMax}，手牌 ${snap.me.hand.length} 张`];
      if (upgrade) details.push(`已比较单次升至 ${upgrade.tier} 本：支付 ${upgrade.cost} 金，${formatOutcome(upgrade.resourceOutcome)}`);
      else if (level) {
        const cost = state.entities.get(level.entityId)?.tags?.COST;
        details.push(Number.isFinite(cost) ? `当前升本标价 ${cost} 金，未保留单步升本结果` : '有升本选项，当前费用未知');
      }
      if (retained) {
        const first = retained.steps[0], verb = { buy: '买入', sell: '出售', play: '打出', activate: '发动', heroPower: '使用技能' }[first.kind] ?? first.kind;
        details.push(`已比较以${verb}「${brain.card(first.cardId)?.name || first.cardId || first.entityId}」开头的正收益方案，${formatOutcome(retained.resourceOutcome)}`);
      }
      if (reservedForDiscard) {
        const spell = reservedForDiscard.steps[0];
        details.push(`「${brain.card(spell.cardId)?.name || spell.cardId}」预计会在回合末被弃掉并触发效果，本次比较中直接打出会降低后续成长收益`);
      }
      const remainingMs = snap.recruitRemainingMs;
      const shortestInputMs = Math.min(...legalActionsNow.map(action => brain.bestEffortActionDuration(action))) + 600;
      if (timedOut && snap.recruitTimeAssumed !== true && Number.isFinite(remainingMs) && remainingMs < shortestInputMs) {
        details.push(`招募只剩 ${Math.round(remainingMs)} 毫秒，当前最短操作预计需要 ${Math.round(shortestInputMs)} 毫秒（含预留）`);
      } else if (timedOut) details.push(plan.searchStopReason === 'node-limit'
        ? `本次已用完搜索节点额度${Number.isInteger(plan.expanded) ? `（${plan.expanded} 个节点）` : ''}，尚未完成所有方案的比较`
        : '本次限时搜索已到预算，尚未完成所有方案的比较');
      else if (!modelBoundary && !retained && !(upgrade?.score > 0)) details.push(upgrade || closedLines.length
        ? '本次已比较的闭合方案中没有选出正收益首步' : '本次未得到可执行的闭合方案');
      if (modelBoundary) {
        const reasons = [...new Set([plan.searchStopReason, plan.boundaryReason,
          ...(plan.completion?.obligations || [])].filter(reason => typeof reason === 'string' && reason.length))];
        details.push(`当前方案仍有未完成的效果确认${reasons.length ? `：${reasons.join('、')}` : ''}`);
      }
      if (retained || upgrade?.score > 0) details.push(plan.guardrail || '本次未选出可执行首步');
      details.push(`当前商店提供 ${buys.length} 个购买选项`);
      if (audit.refreshBudget?.allowed === false
        && (audit.refreshBudget.followUpTimeInsufficient || !modelBoundary && !timedOut && !retained && !upgrade))
        details.push(`停止刷新：${audit.refreshBudget.reason}`);
      if (brain.targetPolicyBlocked) details.push(`暂缓定向动作：${brain.targetPolicyBlocked}`);
      if (audit.purchaseResourceBoundary && audit.eligiblePurchaseCount === 0) details.push(audit.purchaseResourceBoundary.reason);
      if (observationReason) details.push(observationReason);
      if (boardSize === boardMax && legalActionsNow.some(a => a.kind === 'sell')) {
        const closedSale = closedLines.reduce((best, line) => line.steps[0].kind === 'sell'
            && line.resourceOutcome.boardSize >= boardSize && (!best || line.score > best.score) ? line : best, null),
          clock = brain.experiment?.engineLifecycle && (!Number.isFinite(snap.recruitRemainingMs) || snap.recruitTimeAssumed === true)
            ? '招募剩余时间未确认，' : '';
        if (closedSale && closedSale.score <= 0) {
          const [sale, play] = closedSale.steps;
          const describe = (step, entity) => {
            const attack = entity?.attack ?? entity?.tags?.ATK, health = entity?.health ?? entity?.tags?.HEALTH;
            const name = brain.card(step.cardId)?.name || step.cardId || step.entityId;
            return `「${name}」${Number.isFinite(attack) && Number.isFinite(health) ? `(${attack}/${health})` : ''}`;
          };
          const sold = snap.me.board.find(e => (e.entityId ?? e.id) === sale.entityId);
          const replacement = closedSale.steps.length === 2 && play?.kind === 'play'
            ? `，打出${describe(play, closedSale.board?.find(e => (e.entityId ?? e.id) === play.entityId))}` : '，随后补回场位';
          details.push(`${clock}已比较出售${describe(sale, sold)}${replacement}，${formatOutcome(closedSale.resourceOutcome)}；本次比较净收益不足`);
        } else details.push(clock + (closedSale ? '已保留能补回原场位的出售方案，但未选为首步' : '未保留卖出后能补回原场位的方案'));
      }
      return details.join('；');
    }
  }
  if (observationReason) return `本次尚未选出可执行首步；${observationReason}`;
  if (brain.targetPolicyBlocked) return `暂缓定向动作：${brain.targetPolicyBlocked}`;
  if (audit?.purchaseResourceBoundary && audit.eligiblePurchaseCount === 0) return audit.purchaseResourceBoundary.reason;
  if (/insufficient-input-time/.test(String(plan?.guardrail || plan?.searchStopReason || ''))) return '当前回合剩余可操作时间不足，本轮停手保护';
  if (plan?.guardrail && /insufficient-confirmed-time|unknown-timer|TIME_INSUFFICIENT/.test(plan.guardrail)) {
    return Number.isFinite(snap.recruitRemainingMs) && snap.recruitTimeAssumed !== true
      ? '招募剩余时间不足以完成出售及后续补位'
      : '招募剩余时间未确认，暂缓出售及后续补位';
  }
  const budget = brain.lastDecisionAudit && brain.lastDecisionAudit.refreshBudget;
  if (budget && !budget.allowed) {
    const held = snap.me.board.length >= BOARD_MAX && snap.me.hand.length
      ? `；场面已满，手牌尚未打出：${snap.me.hand.map(e => {
        const entity = state.entities.get(e.entityId ?? e.id) || e;
        return brain.card(entity.cardId)?.name || entity.cardId || '名称未知';
      }).join('、')}` : '';
    return `停止刷新：${budget.reason}；没有明确购买目标则不冻结${held}`;
  }
  const me = state.humanPlayer();
  const lockedHand = me ? [...state.entities.values()].filter(e =>
    e.tags.CONTROLLER === me.playerId && e.tags.ZONE === 'HAND' && Number(e.tags.LITERALLY_UNPLAYABLE) === 1) : [];
  if (lockedHand.length) {
    const names = lockedHand.map(e => brain.card(e.cardId)?.name || e.cardId).join('、');
    return `手牌被游戏标记为暂不可打出：${names}；本轮没有其他正收益动作`;
  }
  if (snap.me.hand.length >= (snap.capacityRules?.handMax ?? snap.me.handMax ?? HAND_MAX)) return '手牌已满，暂不买入新牌';
  if (snap.me.board.length >= BOARD_MAX && snap.me.hand.length) {
    return '场面已满，手牌暂留；当前没有足够收益的替换方案';
  }
  const preserved = (brain.lastDecisionAudit && brain.lastDecisionAudit.preservedHandCards || [])
    .map(card => card.cardId).join('、');
  if (preserved) return `保留手牌触发战斗效果：${preserved}；当前没有更高收益的合法动作`;
  return '当前规则没有选出收益为正的动作，保留资源等待新局面';
}

module.exports = {
  rerankByCombat,
  nextMove,
  explainNoAction,
};
