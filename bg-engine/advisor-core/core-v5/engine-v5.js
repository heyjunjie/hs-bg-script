'use strict';

const { performance } = require('node:perf_hooks');
const { matchesLegalAction, samePlannedAction, isExcludedVariant } = require('../actions');
const { actionKey } = require('../brain/candidate-funnel');
const healthPurchase = require('../brain/health-purchase');
const healthCost = require('../brain/health-cost');
const tripleReward = require('../brain/triple-reward');
const planCommitment = require('../brain/plan-commitment');
const { validateCurrentAction } = require('../brain/action-staleness');
const { handIsFull } = require('../brain/hand-relief');
const { buildStateV5, canonicalCardId, materializeLegalActions } = require('./state-model');
const { evaluateRouteLifecycle } = require('./route-engine');
const { planTurnV5 } = require('./turn-beam');
const { rankRecruitPlansByCombat, recruitCombatBudget } = require('../brain/season15/recruit-combat-ranking');
const { rankTargets, pickChoiceV5, pickHeroV5 } = require('./selector-and-order');
const { priorsOf } = require('../data/empirical-priors');

function commandFields(candidate) {
  const {
    entity, goldCost, goldGain, healthCost, healthQuote, durationMs, targetRank,
    score, isMagneticAttach, subOptions, rootTargets, excludedVariants, receiptCandidate, ...command
  } = candidate;
  return { ...command, cardId: candidate.cardId || entity?.cardId || '', targets: candidate.targets || [] };
}

function addressKey(action) {
  return JSON.stringify([actionKey(action), action.cardId, action.optionIndex, action.buyerId, action.targetIndex,
    action.additionalTarget, action.subOptionCardId, action.desiredFrozen]);
}

function sameInput(planned, typed, group) {
  return samePlannedAction(planned, typed) && matchesLegalAction(typed, group)
    && (typed.buyerId == null || typed.buyerId === (planned.buyerId ?? group.buyerId))
    && (planned.position == null || typed.position == null || planned.position === typed.position);
}

function bindFirstAction(candidate, legal, stateV5, receiptCandidate, receiptsBound) {
  const group = legal.find(option => matchesLegalAction(candidate, option)
    && (candidate.buyerId == null || option.buyerId === candidate.buyerId));
  if (!group) return { reason: '当前合法选项中没有这个入口、目标或抉择' };
  if (isExcludedVariant(candidate, group)) return { reason: '这个具体输入已收到执行失败回执' };

  const state = stateV5.bgState;
  const node = stateV5.receiptState ?? stateV5.ctx;
  const cards = stateV5.brain?.cards;
  const intent = commandFields(candidate);
  if (intent.buyerId == null && group.buyerId != null) intent.buyerId = group.buyerId;
  intent.optionIndex ??= group.optionIndex;
  intent.basedOnRevision = stateV5.revision;

  let input = intent;
  if (!receiptsBound) {
    const row = receiptCandidate ?? stateV5.receiptCandidates?.find(model =>
      !model.forecastOnly && !model.action.forecastOnly && sameInput(intent, model.action, group));
    if (row) {
      const modeled = row.actionForState ? row.actionForState(node) : row.action;
      if (!modeled || !sameInput(intent, modeled, group)) {
        return { reason: '效果绑定需要的实体、目标、选择或位置与当前输入不符' };
      }
      input = { ...modeled, ...intent };
    }
    const deploys = input.kind === 'play' && candidate.entity?.isMinion && !input.magneticExpected;
    if (!row && (input.kind === 'buy' || deploys)) {
      const decorated = tripleReward.decorateTripleCandidate(
        { action: input, addBoard: deploys }, { ctx: node, cards });
      if (decorated) input = decorated.action;
    }
    const metadata = row ?? { cost: candidate.goldCost, addBoard: deploys ? candidate.entity.raw : null };
    input = planCommitment.bindRecruitActionReceipts(node, metadata, input, { cards });
  }
  if (input.kind === 'activate' && !input.activationExpected) {
    const activation = planCommitment.validateTyraelActivation(input, {
      entities: state?.entities, playerId: stateV5.ctx?.playerId ?? state?.humanPlayer?.()?.playerId,
      cardFor: id => stateV5.brain?.card?.(id), gold: stateV5.gold,
    }, { prepare: true, bind: true });
    if (!activation.ok) return { reason: activation.reasons.join('、') };
    if (activation.activation) Object.assign(input, { activation: activation.activation, activationExpected: activation.activationExpected });
  }
  const action = healthPurchase.bindAction(input, { ctx: stateV5.ctx, brain: stateV5.brain, state });
  if (!action) return { reason: '当前生命余额或报价无法支付所选购买' };
  if (state?.phase === 'recruit' && state.parser?.options && !state.parser.options.sent && state.parser.optionsCaughtUp?.() === true) {
    const execCtx = { state, cardFor: id => stateV5.brain?.card?.(id), cards };
    validateCurrentAction(execCtx, action);
  }
  return { action };
}

function executionBinding(candidate, legal, stateV5, receiptCandidate, receiptsBound) {
  try {
    return bindFirstAction(candidate, legal, stateV5, receiptCandidate, receiptsBound);
  } catch (error) {
    return { reason: error.message, code: error.code ?? 'ACTION_BINDING_ERROR' };
  }
}

function sanitizeActionForExecution(candidate, legal, stateV5) {
  return candidate ? executionBinding(candidate, legal, stateV5).action ?? null : null;
}

function selectExecutablePlan(search, legal, stateV5) {
  const ranked = [search, ...(search.alternatives ?? [])];
  const minimum = stateV5.requiredBoardSize;
  if (stateV5.prioritizeCurrentCombat && stateV5.board.length < minimum) {
    // Settle an observed empty slot before optional spending when a legal
    // first action can close it. The next decision uses the actual refill.
    const refills = plan => plan.action != null && plan.foundationProof?.steps?.[0]?.boardSize >= minimum;
    ranked.sort((a, b) => Number(refills(b)) - Number(refills(a)));
  }
  const rejected = new Map();
  for (const plan of ranked) {
    if (!plan.action) {
      return { plan, finalAction: null, ranked, rejected };
    }
    const key = addressKey(plan.action);
    if (rejected.has(key)) continue;
    const result = executionBinding(plan.action, legal, stateV5, plan.receiptCandidate, plan.receiptsBound);
    if (result.action) return { plan, finalAction: result.action, ranked, rejected };
    rejected.set(key, { action: plan.action, reason: result.reason, code: result.code });
  }
  return { plan: { action: null, steps: [], score: 0, upgradeDecision: search.upgradeDecision },
    finalAction: null, ranked, rejected };
}

function scoutAfterRecruitWait(stateV5, legalMat, search, routeLifecycle, spentMs, mayScoutPurchase) {
  const { ctx, bgState, brain, gold, buyCost, remainingMs, timeAssumed } = stateV5;
  const refresh = legalMat.refresh;
  if (stateV5.hand.length >= stateV5.handMax) return null;
  const preservesTriple = [search, ...search.alternatives].some(plan => plan.score > 0
    && plan.completion?.closed === true
    && plan.steps.some(step => step.tripleExpected?.stage === 'acquisition'));
  if (preservesTriple) return null;
  const cardFor = id => brain.card(id);
  const quote = require('../brain/refresh-quote').inspect({ ...ctx, cardFor, requireAppliedQuote: true });
  if (quote.status !== 'bound' || !Number.isFinite(buyCost)) return null;
  const canBuyAfter = gold - quote.goldCost >= buyCost;
  if (canBuyAfter && !mayScoutPurchase) return null;
  if (!canBuyAfter) {
    // When only the roll is affordable, a fresh offer can still be frozen for
    // the next recruit. Leave target valuation to the ordinary freeze planner.
    if (quote.currency !== 'gold' || quote.goldCost <= 0 || !legalMat.freeze || timeAssumed
      || stateV5.round < 6 || stateV5.acuteLethal || stateV5.effectiveHealth <= 6
      || brain.turnMemo.froze || brain.experiment.spareGoldSearch === false) return null;
    const next = require('../brain/scheduled-trinket-income').nextRecruitBudget(ctx, { cardFor });
    const opening = require('../brain/trinket-rule-value').nextRecruitHandCapacity(ctx);
    if (next.gold == null || next.gold < buyCost || opening.available <= 0) return null;
  }
  const healthPayment = refresh.healthRefreshExpected;
  if (quote.currency === 'health' && (!healthPayment || !healthPayment.soulRewind && !healthPayment.ashenRewind
    && (healthPayment.risk?.belowReserve || stateV5.prioritizeCurrentCombat))) return null;
  const scout = require('../brain/spare-gold-refresh').spareGoldRefresh({
    gold, boardSize: stateV5.board.length, handSize: stateV5.hand.length, handMax: stateV5.handMax,
    legal: [refresh], entities: bgState.entities, currentEntity: raw => bgState.currentEntity(raw),
    remainingMs: timeAssumed ? null : Math.max(0, remainingMs - spentMs),
    durationMs: refresh.durationMs, followUpDurationMs: brain.actionDuration(canBuyAfter ? 'buy' : 'freeze'),
    refreshes: brain.turnMemo.refreshes, freeRefreshCount: stateV5.freeRefreshCount,
    frozenTarget: stateV5.allShopFrozen || !!ctx.retainedShopOffer, pendingDeployment: search.pendingDeployment,
    retainedFruit: require('../brain/visible-shop-fruit').retention(ctx),
    buffedShopGuard: require('../brain/route-tactics').shouldPreserveBuffedShop(ctx, routeLifecycle.tactic, cardFor),
    comparison: search, upgradeCost: stateV5.upgradeCost, ctx, cardFor,
  });
  if (!canBuyAfter) scout.audit.purpose = 'next-turn-freeze';
  return scout;
}

function auditAddress(action) {
  if (!action) return null;
  const fields = ['kind', 'entityId', 'cardId', 'optionIndex', 'buyerId', 'targetIndex', 'target',
    'additionalTarget', 'targetZone', 'subOptionIndex', 'subOptionCardId', 'position', 'desiredFrozen'];
  return Object.fromEntries(fields.filter(key => action[key] != null).map(key => [key, action[key]]));
}

function comparisonFunnel(legal, materialized, selection) {
  const { ranked, rejected, plan: selected, finalAction } = selection;
  const rows = new Map();
  const groups = new Set();
  const materializedKeys = new Set();
  const groupKey = action => JSON.stringify([action.kind, action.entityId, action.optionIndex, action.buyerId]);
  function record(action, stage, reason, rank) {
    const key = addressKey(action);
    if (rows.has(key)) return;
    groups.add(groupKey(action));
    const isSelected = stage === 'selected';
    const generated = stage !== 'generation';
    const reasons = reason ? [reason] : [];
    const reasonKind = { selected: 'selected', execution: 'execution', comparison: 'comparison',
      generation: 'unavailable', search: 'not-compared' }[stage];
    rows.set(key, { actionKey: key, ...auditAddress(action), currentlyLegal: true, generated,
      model: 'core-v5', retained: rank != null && stage !== 'execution', selected: isSelected,
      ...(rank != null ? { rank } : {}),
      diagnosis: { stage, reasonKind, reasons, reasonKinds: [reasonKind], neededObservation: [] } });
  }
  ranked.forEach((line, i) => {
    if (!line.action) return;
    const action = line.action;
    const failure = rejected.get(addressKey(action));
    record(action, failure ? 'execution' : line === selected && finalAction ? 'selected' : 'comparison',
      failure?.reason, i + 1);
    materializedKeys.add(addressKey(action));
    if (action.kind === 'play' && !action.magneticExpected && Number.isInteger(action.position)) {
      materializedKeys.add(addressKey({ ...action, position: undefined }));
    }
  });
  for (const [kind, options] of Object.entries(materialized)) {
    if (kind === 'unavailable') continue;
    for (const action of Array.isArray(options) ? options : options ? [options] : []) {
      if (!materializedKeys.has(addressKey(action))) record(action, 'search', null);
    }
  }
  for (const entry of materialized.unavailable ?? []) record(entry, 'generation', entry.reason);
  for (const entry of legal) {
    if (!groups.has(groupKey(entry))) record(entry, 'generation', '该合法选项尚未生成可比较的动作');
  }
  return { schemaVersion: 'candidate-funnel/v1', searchComplete: !ranked[0].timedOut && ranked[0].searchStatus !== 'budget_exhausted',
    selectedOutsideGeneratedCandidates: false,
    counts: { legal: legal.length, generated: [...rows.values()].filter(row => row.generated).length,
      retainedLines: ranked.filter(line => line.action && !rejected.has(addressKey(line.action))).length },
    rows: [...rows.values()] };
}

function countLegalActions(legal, ctx) {
  const counts = { buy: 0, sell: 0, play: 0, techUp: 0, heroPower: 0, darkGift: 0, refresh: 0, activate: 0, freeze: 0, move: 0 };
  for (const action of legal) counts[action.kind] = (counts[action.kind] ?? 0) + 1;
  counts.buy = ctx?.observedPurchaseLegalCount ?? counts.buy;
  counts.refresh = ctx?.observedRefreshLegalCount ?? counts.refresh;
  return counts;
}

function buildAuditV5({ stateV5, legal, legalMat, routeLifecycle, planResult, finalAction, elapsedMs, selection }) {
  const legalCounts = countLegalActions(legal, stateV5.ctx);

  const commit = routeLifecycle.commitment;
  const routeAudit = commit
    ? {
        routeId: commit.routeId,
        name: commit.name,
        stage: commit.stage,
        stageLabel: commit.stageLabel,
        targetTier: commit.targetTier,
        coreIds: commit.coreIds,
        score: commit.score,
        reasons: commit.reasons,
        ...(commit.guide?{guide:commit.guide}:{}),
      }
    : {
        routeId: null,
        name: null,
        stage: routeLifecycle.stage,
        stageLabel: routeLifecycle.stageLabel,
        targetTier: routeLifecycle.targetTier,
        coreIds: [],
      };

  const goalTitle = commit
    ? `${commit.name} · ${commit.stageLabel}（目标${commit.targetTier}本）`
    : `探路过渡 · 节奏升本（目标${routeLifecycle.targetTier}本）`;

  const { ranked, rejected } = selection;
  const search = ranked[0];
  const steps = finalAction ? [finalAction, ...(planResult.steps || []).slice(1).map(commandFields)] : [];
  const score = Number((planResult.score || 0).toFixed(3));
  const durationMs = planResult.estimatedDurationMs ?? planResult.action?.durationMs ?? 0;
  const owesSlot = !finalAction && stateV5.requiredBoardSize > stateV5.board.length;
  const completion = planResult.scoutPlanMeta?.completion ?? planResult.completion
    ?? { closed: !owesSlot, obligations: owesSlot ? ['replace-sold-board-slot'] : [] };
  const resourceOutcome = planResult.resourceOutcome ?? planResult.scoutPlanMeta?.resourceOutcome ?? planResult.resourceOutcomeOverride
    ?? (finalAction ? null : { gold: stateV5.gold, boardSize: stateV5.board.length, handSize: stateV5.hand.length,
      shopSize: stateV5.shop.length, boardSlots: stateV5.boardMax - stateV5.board.length,
      handSlots: stateV5.handMax - stateV5.hand.length });
  const pendingDeployment = planResult.pendingDeployment ?? search.pendingDeployment
    ?? ranked.find(line => line.pendingDeployment)?.pendingDeployment ?? null;
  const failureReason = [...rejected.values()][0]?.reason;
  const stopReasons = [failureReason && `更高排序的动作无法输入（${failureReason}）`,
    pendingDeployment?.reason, planResult.guardrail].filter(Boolean);
  const guardrail = finalAction ? planResult.guardrail ?? null : [...new Set(stopReasons)].join('。') || null;
  const searchStatus = planResult.scoutPlanMeta?.searchStatus ?? search.searchStatus ?? 'complete';
  const comparisons = ranked.map((line, index) => ({
    rank: index + 1, firstAction: auditAddress(line.action), score: line.score,
    ...(line.combatEvaluated ? { heuristicScore: line.heuristicScore, combatEvaluated: true } : {}),
    ...(line.steps?.length > 1 ? { continuation: line.steps.slice(1).map(auditAddress) } : {}),
    durationMs: line.estimatedDurationMs ?? line.durationMs ?? null,
    reason: line.action?.reason ?? line.guardrail ?? null,
    resourceOutcome: line.resourceOutcome ?? line.scoutPlanMeta?.resourceOutcome ?? line.resourceOutcomeOverride ?? null,
    ...(line.terminalValuation ? { terminalValuation: line.terminalValuation } : {}),
    ...(line.action && rejected.has(addressKey(line.action)) ? { unavailable: rejected.get(addressKey(line.action)).reason } : {}),
  }));

  const { action, firstAction, steps: rawSteps, receiptCandidate, receiptsBound, alternatives,
    semanticState, upgradeDecision, scoutPlanMeta, lines, searchReport, rejections,
    pendingDeployment: localPending, resourceOutcomeOverride,
    board: rawPlanBoard, hand: _rawHand, shop: _rawShop, combatProjection: _rawCombatProj, ...outcomeFields } = planResult;
  const compactBoard = Array.isArray(rawPlanBoard) ? rawPlanBoard.map(e => ({
    id: e.id, cardId: e.cardId,
    tags: { ATK: e.tags?.ATK, HEALTH: e.tags?.HEALTH, DAMAGE: e.tags?.DAMAGE || 0, ZONE_POSITION: e.tags?.ZONE_POSITION },
  })) : undefined;
  const turnPlan = {
    ...outcomeFields, ...(compactBoard ? { board: compactBoard } : {}), engine: 'core-v5', stateRevision: stateV5.revision,
    goal: { name: goalTitle, stage: routeLifecycle.stage, targetTier: routeLifecycle.targetTier },
    firstAction: finalAction, steps, score, searchStatus,
    timedOut: search.timedOut === true || searchStatus === 'budget_exhausted',
    searchStopReason: !finalAction && rejected.size ? 'no-executable-plan-before-hold' : search.searchStopReason ?? searchStatus,
    expanded: search.expanded ?? ranked.filter(line => line.action).length,
    estimatedDurationMs: durationMs, remainingMs: stateV5.remainingMs, completion,
    ...(planResult.scoutPlanMeta?.scoutPrefixClosures ? { scoutPrefixClosures: planResult.scoutPlanMeta.scoutPrefixClosures } : {}),
    ...(scoutPlanMeta?.foundationProof ? { foundationProof: scoutPlanMeta.foundationProof } : {}),
    resourceOutcome,
    ...(search.combatRerank ? { combatRerank: search.combatRerank } : {}),
    searchReport: { ...search.searchReport, plannerStopReason: search.searchStopReason, decisionElapsedMs: Number(elapsedMs.toFixed(2)),
      elapsedMs: search.searchReport?.elapsedMs ?? Number(elapsedMs.toFixed(2)), comparisons },
    ...(search.rejections?.length ? { rejections: search.rejections } : {}),
    lines: steps.length ? [{ steps, score, durationMs, completion, resourceOutcome }] : [],
    guardrail,
  };
  const funnel = comparisonFunnel(legal, legalMat, selection);
  const bestOffer = new Map();
  let aheadOfHold = true;
  for (const line of ranked) {
    if (!line.action) { aheadOfHold = false; continue; }
    const key = addressKey(line.action);
    if (bestOffer.has(key)) continue;
    const failure = rejected.get(key);
    const offer = { value: line.score, worthwhile: aheadOfHold && !failure, reason: failure?.reason ?? line.action.reason };
    bestOffer.set(key, offer);
    if (line.action.kind === 'play' && !line.action.magneticExpected && Number.isInteger(line.action.position)) {
      const unplaced = addressKey({ ...line.action, position: undefined });
      if (!bestOffer.has(unplaced)) bestOffer.set(unplaced, offer);
    }
  }

  const audit = {
    engine: 'core-v5',
    round: stateV5.round,
    gold: stateV5.gold,
    boardSize: stateV5.board.length,
    handSize: stateV5.hand.length,
    legalCounts,
    route: routeAudit,
    boardValue: { total: Number((stateV5.boardStatSum / 8).toFixed(3)) },
    upgradeCost: stateV5.upgradeCost,
    emergencySurvival: stateV5.acuteLethal,
    survivalRisk: stateV5.survivalRisk,
    v4UpgradeChoice: planResult.upgradeDecision,
    tempoTradeoff: {
      selected: finalAction?.kind === 'techUp' ? 'upgrade' : 'stay',
      reason: finalAction?.reason ?? guardrail,
      gold: stateV5.gold,
      upgradeCost: stateV5.upgradeCost,
      remainingMs: stateV5.remainingMs,
    },
    pendingDeployment,
    ...(handIsFull(stateV5.snap)
      ? {
          capacityRelief: {
            available: Boolean(finalAction && (finalAction.kind === 'play' || finalAction.kind === 'sell')),
            searchStatus, completion,
          },
        }
      : {}),
    refreshBudget: selection.refreshBudget ?? (pendingDeployment
      ? {
          allowed: finalAction?.kind === 'refresh',
          reserve: pendingDeployment.requiredGold || 0,
          reason: pendingDeployment.reason,
          timerKnown: !stateV5.timeAssumed,
        }
      : { allowed: true, reserve: 0, timerKnown: !stateV5.timeAssumed }),
    purchaseCandidates: (legalMat.buys || []).map(b => ({
      ...auditAddress(b), cost: b.goldCost,
      ...(bestOffer.get(addressKey(b)) ?? { value: null, worthwhile: null, reason: '尚未进入可完成的计划' }),
    })),
    handCandidates: (legalMat.plays || []).map(p => ({
      ...auditAddress(p), cardType: p.entity?.cardType,
      ...(bestOffer.get(addressKey(p)) ?? { value: null, worthwhile: null, reason: '尚未进入可完成的计划' }),
    })),
    candidateFunnel: funnel,
    turnPlan,
  };

  healthCost.recordRefreshAudit(audit, stateV5.ctx?.refreshHealthChecks, stateV5.ctx?.observedRefreshLegalCount, { idle: !finalAction });
  healthPurchase.recordAudit(audit, stateV5.ctx?.purchaseResourceChecks, stateV5.ctx?.observedPurchaseLegalCount, { idle: !finalAction });
  return audit;
}

function nextRecruitActionV5(brain, snap, state, legal, ctx, previousCombat = null, generationBudget = null, knownContinuation = null) {
  const clock = brain.plannerClock || (() => performance.now());
  const t0 = clock();
  brain.targetPolicyBlocked = null;

  if (brain.turnMemo.turn !== snap.turn || brain.turnMemo.gameId !== state?.gameId) {
    brain.turnMemo = {
      gameId: state?.gameId ?? null, turn: snap.turn, refreshes: 0, froze: false, moves: 0,
      boughtEntityIds: new Set(), soldRecords: new Map(),
    };
    brain.activationAttempts?.clear();
    brain.activationBlocked?.clear();
    brain.activationStates?.clear();
  }

  if (snap.recruitTimeAssumed !== true && Number.isFinite(snap.recruitRemainingMs) && snap.recruitRemainingMs < 450) {
    brain.lastDecisionAudit = {
      engine: 'core-v5',
      legalCounts: countLegalActions(legal, ctx),
      turnPlan: { firstAction: null, steps: [], score: 0, timedOut: false, expanded: 0,
        searchStatus: 'not_started', searchStopReason: 'insufficient-input-time', remainingMs: snap.recruitRemainingMs,
        completion: { closed: true, obligations: [] }, guardrail: '招募剩余时间不足以完成一次输入' },
    };
    return null;
  }

  const stateV5 = buildStateV5({ brain, snap, state, ctx, legal, previousCombat });
  stateV5.generationBudget = generationBudget;
  const retainedOffer = brain.freezePlan;
  if (retainedOffer && retainedOffer.gameId === stateV5.gameId && retainedOffer.turn === stateV5.turn
    && !stateV5.prioritizeCurrentCombat && ctx.survivalTurns !== 1
    && stateV5.shop.some(offer => offer.id === retainedOffer.entityId && offer.cardId === retainedOffer.cardId
      && offer.isMinion && offer.keywords.frozen)) ctx.retainedShopOffer = retainedOffer;
  if (retainedOffer && retainedOffer.gameId === stateV5.gameId && retainedOffer.turn + 2 === stateV5.turn) {
    const offers = stateV5.shop.filter(offer => offer.isMinion).map(offer => ({ entity: offer.raw }));
    const retained = require('../brain/legacy-recruit-planner').retainedShopOffer(offers, retainedOffer, state.entities);
    if (retained) stateV5.retainedPurchase = { entityId: retained.entity.id, cardId: retained.entity.cardId };
  }
  const routeLifecycle = evaluateRouteLifecycle(stateV5, brain.routeCommitment);
  stateV5.routeLifecycle = routeLifecycle;
  brain.routeCommitment = routeLifecycle.commitment;
  if (typeof brain._commitTrace === 'function') {
    const c = routeLifecycle.commitment;
    brain._commitTrace({
      routeId: c?.routeId || null,
      name: c?.name || null,
      stage: routeLifecycle.stage,
      targetTier: routeLifecycle.targetTier,
      round: stateV5.round,
      tier: stateV5.tier,
      races: stateV5.lobbyTribes.length,
      score: c?.score ?? null,
    });
  }

  const legalMat = materializeLegalActions(stateV5, rankTargets);
  const refreshBlocked = ctx.retainedShopOffer && legalMat.refresh
    ? '保留已确认的冻结目标' : null;
  if (refreshBlocked) {
    legalMat.unavailable.push({ ...legalMat.refresh, reason: refreshBlocked });
    legalMat.refresh = null;
  }
  legalMat.activates = legalMat.activates.filter(action => {
    if (!brain.activationBlocked?.has(`${snap.turn}:${action.entityId}`)) return true;
    legalMat.unavailable.push({ ...action, reason: '这次发动的游戏效果尚未确认' });
    return false;
  });

  const heuristic = planTurnV5(stateV5, legalMat, routeLifecycle, knownContinuation);
  const at = clock();
  const { preparationMs, elapsedMs: searchMs } = heuristic.searchReport;
  const spentMs = Math.max(at - t0, preparationMs + searchMs);
  const combatContext = { ...ctx, prioritizeCurrentCombat: stateV5.prioritizeCurrentCombat };
  const combatBudgetMs = recruitCombatBudget(heuristic, state, combatContext, snap, at, spentMs, knownContinuation);
  const search = rankRecruitPlansByCombat(heuristic, brain, state, combatContext, snap, spentMs, combatBudgetMs);
  const selection = selectExecutablePlan(search, legal, stateV5);
  if (refreshBlocked) selection.refreshBudget = { allowed: false, reason: refreshBlocked, timerKnown: !stateV5.timeAssumed };
  brain.routeCommitment = routeLifecycle.commitment;
  let { plan: planResult, finalAction } = selection;
  if (!finalAction && !knownContinuation && legalMat.refresh
    && !selection.rejected.has(addressKey(legalMat.refresh))) {
    const mayScoutPurchase = selection.rejected.size > 0 || search.timedOut && !stateV5.timeAssumed;
    const spentBeforeScout = spentMs + Math.max(0, clock() - at);
    const scout = scoutAfterRecruitWait(stateV5, legalMat, search, routeLifecycle, spentBeforeScout, mayScoutPurchase);
    if (scout) selection.refreshBudget = { ...scout.audit, timerKnown: !stateV5.timeAssumed };
    if (scout?.action) {
      const bound = executionBinding(scout.action, legal, stateV5);
      if (bound.action) {
        finalAction = bound.action;
        planResult = { ...scout.plan, action: finalAction, upgradeDecision: search.upgradeDecision };
        selection.plan = planResult;
        selection.finalAction = finalAction;
        const hold = selection.ranked.findIndex(plan => !plan.action);
        selection.ranked.splice(hold < 0 ? selection.ranked.length : hold, 0, planResult);
      }
    }
  }

  if (finalAction) {
    const guideRouteIds = routeLifecycle.guideRouteIds(finalAction, routeLifecycle.active?.guideState?.id);
    if (guideRouteIds.length) finalAction = { ...finalAction, guideRouteIds };
    if (finalAction.kind === 'refresh') {
      brain.turnMemo.refreshes = (brain.turnMemo.refreshes || 0) + 1;
    } else if (finalAction.kind === 'freeze') {
      brain.turnMemo.froze = true;
      brain.freezePlan = finalAction.desiredFrozen && finalAction.retainedOffer
        ? { ...finalAction.retainedOffer, gameId: stateV5.gameId, turn: stateV5.turn } : null;
    } else if (finalAction.kind === 'move') {
      brain.turnMemo.moves = (brain.turnMemo.moves || 0) + 1;
    } else if (finalAction.kind === 'buy' && finalAction.entityId != null) {
      (brain.turnMemo.boughtEntityIds ??= new Set()).add(finalAction.entityId);
    } else if (finalAction.kind === 'sell' && finalAction.entityId != null) {
      const sold = stateV5.board.find(unit => unit.id === finalAction.entityId);
      (brain.turnMemo.soldRecords ??= new Map()).set(finalAction.entityId, sold ?? canonicalCardId(finalAction.cardId));
    } else if (finalAction.kind === 'activate') {
      const k = `${snap.turn}:${finalAction.entityId}`;
      brain.activationAttempts?.set(k, (brain.activationAttempts.get(k) || 0) + 1);
      if (priorsOf(finalAction.cardId)?.activateShopBuff) brain.turnMemo.activatedShopBuffThisTurn = true;
    }
  }

  const elapsedMs = Math.max(0, clock() - t0);
  brain.lastDecisionAudit = buildAuditV5({
    stateV5,
    legal,
    legalMat,
    routeLifecycle,
    planResult,
    finalAction,
    elapsedMs,
    selection,
  });

  return finalAction;
}

module.exports = {
  nextRecruitActionV5,
  pickChoiceV5,
  pickHeroV5,
  sanitizeActionForExecution,
  selectExecutablePlan,
  rankRecruitPlansByCombat,
};
