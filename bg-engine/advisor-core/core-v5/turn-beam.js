'use strict';

const { performance } = require('node:perf_hooks');
const { matchesLegalAction, samePlannedAction } = require('../actions');
const { buildRecruitCandidates } = require('../brain/recruit-candidates');
const { makeSearchState } = require('../brain/state-semantics');
const { planTurn } = require('../brain/turn-planner');
const { matchesKnownStep, pruneUnusedPurchases } = require('../brain/resource-closure');
const { POWER: ZEREK_POWER } = require('../brain/zerek-copy');
const { compareCurrentRecruitLines, compareRecruitOpenings } = require('../brain/season15/recruit-short-comparisons');
const { sourceGroup } = require('../brain/route-source-zones');
const { combatPresence } = require('../brain/deployment-opportunity');
const { operatingDepth, recruitSearchWindow } = require('../brain/decision-budget');
const { staticOrderScore, improvingStaticMoves } = require('../brain/board-order');
const { refreshOpportunity } = require('../brain/spare-gold-refresh');
const { evaluateCurveUpgrade } = require('./tavern-curve');
const { boardPower, openingCombatFloor } = require('../brain/placement-value');
const { evaluateEndOfTurnFreeze, routeCardAlignment, scoreMinionDeploymentValue } = require('./unit-scorer');
const { choosePlayPosition } = require('./selector-and-order');
const { enrichEntity } = require('./state-model');
const { buildSynergyGraph, shouldHoldInHand } = require('./synergy-graph');
const { counterTechBonus, staleSlotDrag, empiricalPriorAdjustment } = require('./tactical-advisor');
const { zeroCostActionBonus, paidLowTierActivatePenalty, lineChurnPenalty, isTrinketAnchoredMinion, hasMagneticSupport, isProtectedTribalCore, bigBodySacrificePenalty, tribeDilutionPenalty } = require('./turn-arbitrage');
const { isProtectedDarkGiftUnit, darkGiftSellPenalty } = require('./dark-gift-strategy');
const { sequencingOrderAdjustment } = require('./turn-sequencing');
const { estimateCardEffects, roundStatDivisor } = require('../brain/card-effect-value');
const { HAND_KNOWN_SPELL_BINDINGS } = require('../data/effects');
const { handCombatBehavior } = require('../data/card-behaviors');
const { activationProfile } = require('../data/activated-effects');
const { priorsOf } = require('../data/empirical-priors');
const { hardwarePerformanceProfile } = require('../config/runtime-env');
function routeBadge(route) {
  return route?.commitment?.name || '基础经营';
}

function matchesInput(input, action) {
  if (input.kind === 'buy' && input.buyerId !== action.buyerId) return false;
  if (input.optionIndex != null && action.optionIndex != null && input.optionIndex !== action.optionIndex) return false;
  // An effect with two targets supplies the second target through its rule.
  const complete = input.additionalTarget == null && action.additionalTarget != null
    ? { ...input, additionalTarget: action.additionalTarget } : input;
  return samePlannedAction(complete, action);
}

function selectSearchMoves(actions, state) {
  const rawMoves = actions.moves || [];
  if (!rawMoves.length || (state.brain?.turnMemo?.moves || 0) >= 2) return [];
  if (actions.techUp || actions.plays.length || actions.activates.length || actions.darkGifts.length) return [];
  if (actions.buys.length && state.gold >= Math.min(2, state.buyCost)) return [];
  return improvingStaticMoves(state.board.map(unit=>unit.raw),rawMoves,state.brain?.cards,state.bgState,state.ctx);
}

function currentActions(actions, state, freeze) {
  const controls = [
    actions.techUp,
    actions.refresh && { ...actions.refresh, rollBet: true },
    freeze,
  ];
  return [...actions.plays, ...actions.buys, ...actions.activates, ...actions.heroPowers,
    ...actions.darkGifts, ...actions.sells, ...controls, ...selectSearchMoves(actions, state)].filter(Boolean);
}

function cardName(action) {
  return action.entity?.cardDef?.name || action.cardId || '';
}

// Rules with a typed transition own the effect. Where only the public option
// is known, its certain cost and zone change end at the next observation.
function publicCandidate(action, state, route) {
  const row = { action, cost: action.goldCost ?? 0, durationMs: action.durationMs, utility: 0 };
  const source = action.entity;
  switch (action.kind) {
    case 'freeze':
      return { ...row, terminal: true };
    case 'refresh':
      return { ...row, terminal: true, modelBoundary: 'new-shop-unknown' };
    case 'move': {
      const { entityId, position } = action;
      return { ...row, terminal: true, combatKnownBeforeReceipt: true, apply(draft) {
        const index = draft.board.findIndex(e => e.id === entityId);
        if (index < 0 || position < 0 || position >= draft.board.length) return false;
        const [unit] = draft.board.splice(index, 1);
        draft.board.splice(position, 0, unit);
        draft.board = draft.board.map((e, i) => ({ ...e, tags: { ...e.tags, ZONE_POSITION: i + 1 } }));
      }};
    }
    case 'play': {
      if (!source || action.magneticExpected || action.magneticOnly || action.sacrificesFriendly) return null;
      const preflight = require('../brain/spell-action-preflight');
      if (source.isSpell && preflight.nativePrimaryPreflight(source.cardId)) return null;
      const play = source.isMinion ? {
        ...action, position: action.position ?? choosePlayPosition(source, state, route),
        reason: '部署' + cardName(action) + '，比较战前场面',
      } : { ...action, reason: '施放' + cardName(action) + '，等待效果结算' };
      const candidate = { ...row, action: play, handEntity: source.id,
        ...(source.isMinion ? { addBoard: source.raw } : {}),
        terminal: true, modelBoundary: 'play-effect-requires-observation' };
      return source.isMinion ? candidate : preflight.decorateTerminalCandidate(candidate,
        { ctx: state.ctx, state: state.bgState, brain: state.brain, getRuntimeContext: () => state.ctx });
    }
    case 'activate':
      if (require('../brain/season15/activation').supported(action.cardId)
        || activationProfile(action.cardId)?.kind === 'generate-tavern-spell') return null;
      return { ...row, terminal: true, modelBoundary: 'ability-result-unobserved' };
    case 'heroPower':
      // The once-per-game copy is eligible only through its modeled candidate.
      if (action.cardId === ZEREK_POWER) return null;
      return { ...row, terminal: true, modelBoundary: 'ability-result-unobserved' };
    default:
      return null;
  }
}

function rulesForOptions(state, actions, route, curve) {
  const purchaseValueScope = state.brain.purchaseValueScope(state.ctx);
  const standard = buildRecruitCandidates({
    brain: state.brain, ctx: state.ctx, state: state.bgState, legal: state.legal, previousCombat: state.previousCombat,
    forecastBudget: state.generationBudget, purchaseValueScope,
  });
  const freeze = evaluateEndOfTurnFreeze(state, actions, route, purchaseValueScope);
  const inputs = currentActions(actions, state, freeze);
  const sellRankMap = new Map((actions.sells || []).map((s, i) => [s.entityId, i]));
  const candidates = [];
  const matchedRows = new Set();
  const modeledCastIds = new Set(standard.filter(r => r.action?.kind === 'play' && r.handEntity != null).map(r => r.handEntity));
  const boundStockPowerIds = new Set(standard.filter(r => r.action?.heroStockExpected).map(r => r.action.entityId));
  function withOption(row, input) {
    const { entity, targetRank, ...address } = input;
    const action = { ...address, ...row.action };
    if (address.buyerId != null) action.buyerId = address.buyerId;
    if (address.rollBet) action.rollBet = true;
    if (address.desiredFrozen != null) action.desiredFrozen = address.desiredFrozen;
    if (address.retainedOffer) action.retainedOffer = address.retainedOffer;
    if (action.kind === 'techUp' && !curve.scores.survivalHold) {
      action.reason = curve.reason?.startsWith('升本（') ? curve.reason : `升本（${state.tier}→${state.tier + 1}）：${curve.reason}`;
    }
    let opportunity = 0;
    if (action.kind === 'freeze') opportunity = freeze?.score || -0.5;
    if (action.kind === 'refresh') opportunity = refreshOpportunity(input, state, freeze);
    if (row.observedDiscovery?.tierSource === 'fixed-rule') opportunity += row.utility;
    const tierDiscoveryValue = row.observedDiscovery?.tierSource === 'current-tavern-tier' ? row.utilityForState : null;
    if (action.kind === 'buy' && entity?.isSpell && row.addHand && !row.apply
      && !modeledCastIds.has(row.shopEntity) && !HAND_KNOWN_SPELL_BINDINGS[entity.cardId]
      && Number.isFinite(row.utility) && row.utility > 0) opportunity = row.utility;
    if (row.modelBoundary === 'ability-result-unobserved' || row.modelBoundary === 'play-effect-requires-observation') {
      const activating = input.kind === 'activate' || input.kind === 'heroPower';
      const value = estimateCardEffects(entity, state, { choiceBranch: input.choiceBranch, activateOnly: activating });
      opportunity = value.tempo + value.economy + (entity?.isMinion && !activating ? 0 : value.growth + value.synergy);
    }
    opportunity += zeroCostActionBonus(input, entity, state)
      + paidLowTierActivatePenalty(input, entity, state)
      + sequencingOrderAdjustment(input, entity, state, route);
    // A shop/unknown-effect opportunity belongs to this line once. It never
    // creates a resource, reveals an offer, or permits another predicted use.
    const apply = row.apply;
    const result = { ...row, action,
      ...(action.kind === 'sell' && sellRankMap.has(action.entityId) ? { sellPriorityOrder: sellRankMap.get(action.entityId) } : {}) };
    if (row.actionForState) result.actionForState = (node, options) => {
      const bound = row.actionForState(node, options);
      return bound && !node.steps?.length
        ? { ...action, ...bound, ...(action.kind === 'techUp' && !curve.scores.survivalHold && action.reason ? { reason: action.reason } : {}) }
        : bound;
    };
    if (input.kind === 'freeze' || input.kind === 'refresh' && opportunity !== 0) {
      result.validate = node => node.steps.length === 0 && (!row.validate || row.validate(node));
    }
    if (opportunity || tierDiscoveryValue) result.apply = (draft, parent) => {
      const result = apply?.(draft, parent);
      if (result === false || result?.status) return result;
      draft.flags.recruitOptionValue = (draft.flags.recruitOptionValue || 0) + opportunity + (tierDiscoveryValue?.(parent) ?? 0);
      return result;
    };
    return result;
  }
  for (const input of inputs) {
    const hits = standard.filter(row => matchesInput(input, row.action));
    if (hits.length) for (const row of hits) { matchedRows.add(row); candidates.push(withOption(row, input)); }
    else if (input.kind === 'heroPower' && boundStockPowerIds.has(input.entityId)) continue;
    else { const row = publicCandidate(input, state, route); if (row) candidates.push(withOption(row, input)); }
  }
  for (const row of standard) {
    if (!matchedRows.has(row) && !state.legal.some(group => matchesLegalAction(row.action, group))) {
      // A currently full board or insufficient gold can unlock this row after
      // a real sale. The planner still requires a legal first action.
      candidates.push(row);
    }
  }
  return candidates;
}

function saleAwaitingClock(state, rows) {
  if (!state.timeAssumed) return null;
  const sales = rows.filter(row => row.action.kind === 'sell' && state.board.some(e => e.id === row.removeBoard));
  if (!sales.length) return null;
  const income = Math.max(...sales.map(row => row.gainGold || 0));
  const purchase = rows.find(row => row.action.kind === 'buy' && row.addHand &&
    row.cost > state.gold && row.cost <= state.gold + income && rows.some(play => play.addBoard?.id === row.shopEntity));
  const held = state.board.length === state.boardMax && rows.some(row => row.addBoard &&
    state.hand.some(unit => unit.id === row.handEntity));
  const payout = sales.find(row => row.modelBoundary && row.terminal);
  if (!purchase && !held && !payout) return null;
  const reason = purchase ? '现有' + state.gold + '金，卖出可凑到' + purchase.cost + '金买入并补场，等待招募计时'
    : held ? '满场腾位后可以部署已有手牌，等待确认两次操作的时间' : '出售后还要等待游戏结算效果，等待确认操作时间';
  return { gameId: state.gameId, turn: state.turn, requiresTimerConfirmation: true,
    shopEntity: purchase?.shopEntity ?? null, requiredGold: purchase?.cost ?? 0, reason };
}

function outsideCommittedTribe(unit, route) {
  const tribe = route?.stage === 'committed' ? route.commitment?.race : null;
  return Boolean(tribe && unit.tribes?.length && !unit.tribes.includes(tribe) && !unit.tribes.includes('ALL'));
}

function nodeStrategyDelta(state, node) {
  const handMinions = (node.hand || []).filter(e => e.tags?.CARDTYPE === 'MINION');
  const ownedHand = state.hand.filter(u => u.isMinion);
  // A one-fight investment window still prices the live effects in the
  // board evaluator. Route alignment is a prior for later recruit turns.
  const valueFutureRoute = !state.prioritizeCurrentCombat && state.ctx.survivalTurns !== 1;
  const sameLineup = (observed, projected) => observed.length === projected.length && observed.every((u, i) => {
    const x = projected[i], tags = u.raw?.tags;
    return u.id === x.id && u.cardId === x.cardId && tags?.PREMIUM === x.tags?.PREMIUM
      && tags?.TECH_LEVEL === x.tags?.TECH_LEVEL && tags?.SILENCED === x.tags?.SILENCED && tags?.DORMANT === x.tags?.DORMANT;
  });
  if (sameLineup(state.board, node.board)
    && (!valueFutureRoute || sameLineup(ownedHand, handMinions))) return 0;
  const sig = e => `${e.id}:${e.cardId}:${e.tags?.ATK || 0}/${e.tags?.HEALTH || 0}:${e.tags?.VENOMOUS ? 1 : 0}${e.tags?.POISONOUS ? 1 : 0}${e.tags?.DIVINE_SHIELD ? 1 : 0}${e.tags?.REBORN ? 1 : 0}`;
  const cacheKey = node.board.map(sig).join(',') + '|' + handMinions.map(sig).join(',');
  const cache = state.strategyDeltaCache ??= new Map();
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const rootIds = state.rootBoardIds ??= new Set(state.board.map(u => u.id));
  const asUnit = e => ({ cardId: e.cardId, isGolden: Boolean(e.tags?.PREMIUM), isMinion: e.tags?.CARDTYPE === 'MINION',
    tier: Number(e.tags?.TECH_LEVEL) || 1, tags: e.tags, raw: e });
  let delta = 0;
  if (valueFutureRoute) {
    const graph = buildSynergyGraph({ ...state, board: node.board.map(asUnit), hand: handMinions.map(asUnit) });
    delta = (graph.emergentPlan?.score ?? 0) - (state.synergyGraph?.emergentPlan?.score ?? 0);
  }
  const added = node.board.filter(e => !rootIds.has(e.id)).map(e => enrichEntity(e, state.ctx, state.brain, 'board'));
  const removed = state.board.filter(u => !node.board.some(e => e.id === u.id));
  const fillsVacantCombatSlot = !removed.length
    && combatPresence(node.board, node.hand).count > combatPresence(state.board, state.hand).count;
  let validTransitionAdded = false;
  for (const unit of added) {
    delta += counterTechBonus(unit, state, state.opponentProfile) * 0.5
      + empiricalPriorAdjustment(unit, state, { firestone: false });
    const priors = priorsOf(unit.cardId);
    const dyn = priors?.dynamicModel;
    if (dyn === 'venom_spread' || dyn === 'slayer_scam') {
      delta += estimateCardEffects(unit, state, { onBoard: true }).tempo * 0.45;
    }
    const alignBonus = routeCardAlignment(unit, state, state.routeLifecycle).bonus;
    const isTrueCore = Boolean(state.routeLifecycle?.isTrueCore?.(unit.cardId, 'board'));
    const handOnlyGrowth = sourceGroup(state.routeLifecycle?.active?.route.name, unit.cardId)?.zone === 'HAND'
      || handCombatBehavior(unit.cardId)?.kind === 'grow-in-hand-for-murloc-payoff';
    const offTribe = outsideCommittedTribe(unit, state.routeLifecycle) && !isTrueCore && alignBonus < 0.2;
    if (priors?.requiresMagnetic && !hasMagneticSupport(unit, node.board, handMinions)) {
      delta -= 2.3;
    } else if (!handOnlyGrowth && valueFutureRoute && !offTribe && alignBonus >= -0.05 && (unit.tier >= 4 || isTrueCore)) {
      const eff = estimateCardEffects(unit, state, { onBoard: false });
      const scaleGain = Math.max(0, alignBonus) * 0.42 + Math.max(0, eff.growth + eff.synergy) * 0.35 + (isTrueCore ? 0.65 : unit.tier >= 5 ? 0.4 : 0.15);
      if (scaleGain > 0.25) {
        delta += Math.min(2.2, scaleGain);
        validTransitionAdded = true;
      }
    }
    if (!offTribe && (unit.completesTriple || alignBonus >= 0.35 || unit.keywords?.venomous || unit.keywords?.poisonous)) {
      validTransitionAdded = true;
    }
    if (!fillsVacantCombatSlot && (state.round || 1) >= 6 && (unit.tier || 1) <= 2 && !unit.completesTriple && !priors?.cycleArbitrage
      && !(state.giantEnemyThreat && (unit.keywords?.venomous || unit.keywords?.poisonous))) {
      delta -= 1.1;
    }
    const held = state.hand.find(h => h.id === unit.id);
    if (held && shouldHoldInHand(held, state, state.synergyGraph)) delta -= 0.8;
  }
  for (const u of removed) {
    const mergedTriple = node.board.some(e => e.cardId?.replace(/_G$/, '') === u.baseId);
    if (isTrinketAnchoredMinion(u, state) && !mergedTriple) delta -= 3.2;
    if (isProtectedTribalCore(u, state) && !mergedTriple) delta -= 2.5;
    delta -= darkGiftSellPenalty(u, state);
  }
  delta -= bigBodySacrificePenalty(removed, node.board, state);
  if (!fillsVacantCombatSlot) delta -= tribeDilutionPenalty(added, node.board, state);
  if (added.length) {
    const sumStats = list => list.reduce((sum, unit) => sum + unit.statSum, 0);
    if (validTransitionAdded || sumStats(added) >= sumStats(removed)) {
      const protectedUnit = u => state.routeLifecycle?.isTrueCore?.(u.cardId, 'board')
        || state.synergyGraph?.isEmergentCore(u) || isTrinketAnchoredMinion(u, state)
        || isProtectedTribalCore(u, state) || isProtectedDarkGiftUnit(u, state);
      const freed = removed.reduce((sum, u) => sum + staleSlotDrag(u, state, protectedUnit(u)), 0);
      delta += Math.min(1.8, freed);
    }
  }
  const bounded = Math.max(-3.5, Math.min(3.8, delta)); cache.set(cacheKey, bounded); return bounded;
}

function planTurnV5(state, actions, route, knownContinuation = null) {
  const now = state.brain.plannerClock || performance.now.bind(performance);
  const started = now();
  const combatFloor = openingCombatFloor(state);
  const curve = evaluateCurveUpgrade(state, actions, route, combatFloor);
  const rows = rulesForOptions(state, actions, route, curve);
  state.receiptCandidates = rows;
  const root = makeSearchState({ ...state.ctx, gold: state.gold, tier: state.tier,
    boardMax: state.boardMax, handMax: state.handMax, remainingMs: state.remainingMs,
    ...(state.requiredBoardSize != null ? { requiredBoardSize: state.requiredBoardSize } : {}),
    flags: {}, steps: [], transitionEvents: [],
  }, { shareLiveObservations: true });
  Object.assign(root, { round: state.round, steps: [], transitionEvents: [],
    recruitTimeAssumed: state.timeAssumed, requiredBoardSize: state.requiredBoardSize });
  state.receiptState = root;
  const lowHealthHold = curve.scores.survivalHold === true;
  const tierValue = curve.eligible ? curve.scores.upgrade : lowHealthHold ? 0 :
    (curve.scores.prioritizeShopDeployment || curve.scores.cautionStabilize || curve.scores.routeSaturatedHold ? 0 : 0.35);
  const startOrder = staticOrderScore(root.board, state.brain.cards, state.bgState, { ctx: state.ctx });
  const evaluate = (node, details) => {
    const value = state.brain.boardPlanDetail(node.board, {
      ...state.ctx, ...node, ownedHandBaseline: state.ctx.hand, excludeActivationPotential: true, useTerminalLedger: true,
      prioritizeCurrentCombat: state.prioritizeCurrentCombat,
      forecastBudget: details?.forecastBudget, retainedHandGrowth: node.flags?.retainedHandGrowth,
      pendingConditionedOpportunity: node.flags?.conditionedOpportunityObservationRequired,
    });
    const sameUnits = node.board.length === root.board.length && node.board.every(e => root.board.some(b => b.id === e.id));
    const order = sameUnits && node.board.some((e,i) => e.id !== root.board[i].id)
      ? staticOrderScore(node.board, state.brain.cards, state.bgState, { ctx: state.ctx }) : startOrder;
    const tierOpportunity = Math.max(0, node.tier - state.tier) * tierValue;
    const orderGain = Number.isFinite(order) && Number.isFinite(startOrder) ? order - startOrder : 0;
    // 濒死时把能立刻上场的大身材留在手里是亏的：未部署的高身材随从按差额扣分。
    let holdPenalty = 0;
    if (state.prioritizeCurrentCombat && node.board.length && Array.isArray(node.hand)) {
      const stat = e => (Number(e.tags?.ATK) || 0) + Math.max(0, (Number(e.tags?.HEALTH) || 0) - (Number(e.tags?.DAMAGE) || 0));
      const best = node.hand.filter(e => e.tags?.CARDTYPE === 'MINION').reduce((m, e) => Math.max(m, stat(e)), 0);
      const weakest = Math.min(...node.board.map(stat));
      const open = node.board.length < state.boardMax;
      if (best > 0 && (best - weakest >= 25 || open && best >= 15)) {
        holdPenalty = -Math.min(3.5, (open ? best : best - weakest) / roundStatDivisor(state.round));
      }
      const hasPuller = node.board.some(e => /召唤.*手牌/.test(String(e.tags?.CARDTEXT || '')));
      const hasScamInHand = !hasPuller && node.hand.some(e => e.tags?.CARDTYPE === 'MINION'
        && (e.tags?.VENOMOUS || e.tags?.POISONOUS || /消灭击杀本随从|消灭攻击本随从/.test(String(e.tags?.CARDTEXT || ''))));
      if (hasScamInHand) holdPenalty -= 1.6;
    }
    const emergent = nodeStrategyDelta(state, node);
    // Above a healthy opening board's floor, surplus stats have lower value.
    // Keep the unscaled tempo available to combat simulation and reporting.
    const surplus = combatFloor == null ? 0 : Math.min(Math.max(0, value.components.tempo ?? 0),
      Math.max(0, boardPower(node.board) - combatFloor) / 8);
    const openingTempoAdjustment = -.55 * surplus;
    const extra = tierOpportunity + orderGain + (node.flags?.recruitOptionValue || 0) + holdPenalty + emergent + openingTempoAdjustment;
    const additions = { tierOpportunity, orderGain, conditionalOption: node.flags?.recruitOptionValue || 0, survivalHold: holdPenalty, emergent,
      ...(combatFloor == null ? {} : { openingTempoAdjustment }) };
    const ledger = value.foundationValuation;
    return { ...value, total: value.total + extra, components: { ...value.components, ...additions },
      ...(ledger && Number.isFinite(ledger.total) ? { foundationValuation: {
        ...ledger, total: ledger.total + extra, components: [...ledger.components, ...Object.entries(additions).map(
          ([component, amount]) => ({ component, value: amount, actualOrPotential: 'potential', source: 'recruit-options' }))],
      } } : {}) };
  };
  const timed = !state.timeAssumed && Number.isFinite(state.remainingMs);
  const legal = state.legal;
  const pendingDeployment = saleAwaitingClock(state, rows);
  const candidates = rows.filter(row => {
    // A priced sale can still use this shop this turn. Revisit locking or
    // discarding it once the clock arrives; all independent inputs compete now.
    if (!pendingDeployment) return true;
    if (row.action.kind === 'freeze') return pendingDeployment.shopEntity == null;
    if (row.action.kind === 'refresh') return pendingDeployment.shopEntity == null
      && (row.cost === 0 || state.gold - row.cost >= state.buyCost);
    return true;
  });
  const preparation = state.generationBudget?.finish();
  const searchStarted = now();
  const preparationMs = preparation?.elapsedMs ?? searchStarted - started;
  const perf = hardwarePerformanceProfile();
  const remainingMs = timed ? Math.max(0, state.remainingMs - preparationMs) : null;
  const budgetMs = Math.min(timed ? Math.min(perf.beamBudgetMaxMs, remainingMs / 10) : perf.beamUntimedMs,
    Number.isFinite(state.snap?.manualReadOnlyBudgetMs) ? state.snap.manualReadOnlyBudgetMs : Infinity,
    preparation ? Math.max(0, preparation.maxTotalMs - preparationMs) : Infinity);
  const followUpPossible = state.requiredBoardSize > root.board.length
    || !knownContinuation && ((curve.eligible && actions.techUp) || actions.refresh || actions.darkGifts?.length
    || state.board.length >= state.boardMax && actions.sells.length);
  const reserve = followUpPossible ? Math.min(200, budgetMs * 0.35) : 0;
  const refillComparison = timed && (state.requiredBoardSize > root.board.length
    || root.board.length === state.boardMax && actions.sells.length)
    && candidates.filter(row => row.action.kind === 'buy' && row.cost > 0).length > 1
    ? Math.min(80, budgetMs * 0.15) : 0;
  const heldRelease = timed && !knownContinuation && root.hand.length >= state.handMax
    ? require('../brain/hand-known-spells').ownedHandReleaseCandidates(candidates, root.hand, legal, root)
    : [];
  const heldReleaseBudget = heldRelease.length ? Math.min(120, budgetMs * 0.25) : 0;
  const window = recruitSearchWindow({ now, startedAt: searchStarted, budgetMs, remainingMs,
    lateComparisonMs: Math.max(refillComparison, Math.min(80, reserve)) });
  const { deadline } = window;
  const decisionDeadline = preparation ? preparation.startedAt + preparation.maxTotalMs : deadline;
  const searchInput = ({ deadline: limit = deadline, budgetMs = Infinity, evaluate: valuation = evaluate, ...options }) =>
    ({ snapshot: root, candidates, legal, scoreChurn: steps => lineChurnPenalty(state, { steps }), cards: state.brain.cards,
      evaluationKey: 'shared-recruit-outcome', engineLifecycle: true, semanticBeam: true,
      foundationUpgrade: { stateSemantics: 'on', planContinuity: 'on', valueLedger: 'on' },
      ...window.input(valuation, limit, budgetMs), ...options });
  const runSearch = options => planTurn(searchInput(options));
  const refill = state.requiredBoardSize > root.board.length ? state.snap?.executionObligation : null;
  const continuation = refill ?? knownContinuation;
  const depthCap = Math.max(continuation?.steps?.length || 0, state.board.length >= state.boardMax || state.hand.length >= state.handMax - 1 ? 5 : 4);
  const maxDepth = Math.max(1, Math.min(depthCap, operatingDepth({ candidates, remainingMs, timeAssumed: state.timeAssumed })));
  const width = Math.min(perf.beamWidth, candidates.length >= 24 ? 8 : 12);
  const opening = [];
  if (continuation?.steps?.length) {
    // A confirmed sale carries its unexecuted refill into the same opening comparison.
    for (const step of continuation.steps.slice(0, maxDepth)) {
      const prior = opening.at(-1)?.action;
      const afterPurchase = prior?.kind === 'buy' && step.kind === 'play'
        && step.entityId === prior.entityId && step.cardId === prior.cardId;
      const row = candidates.find(c => (afterPurchase || !c.forecastOnly && !c.action.forecastOnly)
        && matchesKnownStep(c.action, step));
      if (!row || !opening.length && !legal.some(group => matchesLegalAction(row.action, group))) break;
      opening.push(row);
    }
  }
  if (!opening.length && curve.eligible && curve.upgradeFirst) {
    const techUpRow = candidates.find(c => c.action.kind === 'techUp'
      && legal.some(group => matchesLegalAction(c.action, group)));
    if (techUpRow) opening.push(techUpRow);
  }
  let unlockLines = [];
  if (timed && !knownContinuation) {
    // A purchase counter can make several affordable buys worth comparing
    // together, even when none of the intermediate purchases wins the beam.
    const unlock = candidates.flatMap(row => row.action.purchaseTrinketExpected?.sources ?? [])
      .find(source => source.upgradeTo && source.remaining > 0
        && source.remaining <= Math.min(maxDepth, root.handMax - root.hand.length));
    if (unlock) {
      const purchases = candidates.filter(row => row.action.kind === 'buy'
        && row.action.purchaseTrinketExpected?.sources.some(source => source.entityId === unlock.entityId && source.upgradeTo === unlock.upgradeTo)
        && legal.some(option => matchesLegalAction(row.action, option)));
      const costs = purchases.map(row => row.cost).sort((a, b) => a - b).slice(0, unlock.remaining);
      if (costs.length === unlock.remaining && costs.reduce((total, cost) => total + cost, 0) <= root.gold) {
        const comparison = runSearch({ candidates: purchases, budgetMs: 160,
          deadline: window.wideDeadline - heldReleaseBudget,
          maxDepth: unlock.remaining, width, maxLines: perf.beamMaxLines, oneLinePerInput: true });
        unlockLines = comparison.lines.filter(line => line.completion?.closed === true
          && line.semanticState?.heroPowers?.some(power => power.id === unlock.entityId && power.cardId === unlock.upgradeTo));
      }
    }
  }
  const mayReplace = unit => !isTrinketAnchoredMinion(unit,state) && !isProtectedTribalCore(unit,state)
    && !isProtectedDarkGiftUnit(unit,state) && !state.routeLifecycle?.isTrueCore?.(unit?.cardId,'board');
  const preserveHeld = unit => shouldHoldInHand(unit, state, state.synergyGraph);
  const counterValues = new Map(state.round >= 9 && state.prioritizeCurrentCombat
    ? (actions.buys ?? []).map(({ entity, entityId }) => [entityId, counterTechBonus(entity, state, state.opponentProfile)])
      .filter(([, value]) => value >= 1.5) : []);
  const short = compareRecruitOpenings({ state, root, candidates, legal, curve, actions, searchInput, runSearch,
    reserve: Math.max(0, Math.min(reserve, window.wideDeadline - now() - heldReleaseBudget)),
    remainingMs: timed ? remainingMs-(now()-searchStarted) : null, timed, knownContinuation,
    mayReplace, preserveHeld, heldRelease, heldReleaseBudget, now, counterValues });
  let result = runSearch({ deadline: window.wideDeadline,
    maxDepth, width, maxLines: perf.beamMaxLines, oneLinePerInput: true,
    ...(opening.length ? { orderedOpening: opening } : {}) });
  if (refillComparison > 0) {
    result = pruneUnusedPurchases(searchInput({ maxDepth }), result, {
      reserve: Math.max(0, Math.min(refillComparison, deadline - now())), now,
    });
  }
  result.lines.push(...short.confirmedRefill, ...short.handRelease, ...short.combatSpells, ...unlockLines, ...short.deployment);
  if (result.timedOut) {
    result.lines.push(...short.ownedReplacement, ...short.retainedDeployment);
    const comparesDevelopment = result.lines.some(line => line.score > 0 && line.completion?.closed === true
      && line.resourceOutcome?.boardSize > root.board.length);
    if (!comparesDevelopment) result.lines.push(...short.earlyDeployment);
  }
  const hasPositiveLine = () => result.lines.some(l => l.steps?.length && l.completion?.closed !== false && l.score > 0);
  if (!result.lines.some(l => l.steps?.length && l.steps[0].kind !== 'refresh'
    && l.completion?.closed !== false && l.score > 0)) result.lines.push(...short.triple);
  const initialPresence = combatPresence(root.board, root.hand).count;
  const fillsThinBoard = line => curve.scores.prioritizeShopDeployment === true && line.score > 0
    && combatPresence(line.semanticState?.board, line.semanticState?.hand).count > initialPresence;
  compareCurrentRecruitLines({ state, actions, route, knownContinuation, result, root, candidates, legal, curve, timed,
    now, deadline, runSearch, searchInput, evaluate, fillsThinBoard, hasPositiveLine, matchesInput,
    mayReplace, preserveHeld,
    isStaleSlot: unit => staleSlotDrag(unit, state, false) > 0,
    fitsShopReplacement: unit => route?.isTrueCore?.(unit.cardId) || unit.completesTriple
      || unit.tier >= Math.max(3, state.tier - 1) && (!outsideCommittedTribe(unit, route) || route?.isSupportCard?.(unit.cardId)),
    scoreShopBody: unit => scoreMinionDeploymentValue(unit, state, route).total,
  });
  const upgradeTie = (a, b) => {
    const d = b.score - a.score;
    if (curve.eligible && curve.upgradeFirst && Math.abs(d) <= 1e-6) {
      const t = Number(b.steps?.[0]?.kind === 'techUp') - Number(a.steps?.[0]?.kind === 'techUp');
      if (t) return t;
    }
    return d;
  };
  const hasCurrentReplacement = result.lines.some(line => line.scope === 'current-pressure-replacement');
  const scout = actions.refresh;
  // A funded scout with time to buy and deploy can improve this fight. Compare
  // it with minor replacements, while keeping speculative spending behind
  // current combat when the follow-up window has closed.
  const canScoutCurrentFight = hasCurrentReplacement && scout && !scout.healthRefreshExpected
    && !state.timeAssumed && state.gold - scout.goldCost >= state.buyCost
    && state.remainingMs - (now() - searchStarted) >= scout.durationMs + state.brain.actionDuration('buy')
      + state.brain.actionDuration('sell') + state.brain.actionDuration('play') + 1200;
  const deferredEconomy = line => line.steps.length === 1 && (line.steps[0].kind === 'refresh' && !canScoutCurrentFight
    || line.steps[0].kind === 'techUp' && state.upgradeCost - (state.upgradeRefund ?? 0) > 1);
  const pressurePriority = line => hasCurrentReplacement && line.score > 0 && !deferredEconomy(line);
  const rank = (a, b) => Number(fillsThinBoard(b)) - Number(fillsThinBoard(a))
    || Number(pressurePriority(b)) - Number(pressurePriority(a)) || upgradeTie(a, b);
  const take = line => {
    const action = line.firstAction || line.steps[0];
    const board = line.board ?? line.semanticState?.board;
    const knownStats = !line.combatObservationBoundary && board?.every(e =>
      Number.isFinite(e.tags?.ATK) && Number.isFinite(e.tags?.HEALTH));
    const components = line.scoreBreakdown || {};
    const outcome = { ...line.resourceOutcome,
      ...(Number.isInteger(line.semanticState?.tier) ? { tavernTier: line.semanticState.tier } : {}) };
    return { ...line, action, upgradeDecision: curve, receiptsBound: true,
      estimatedDurationMs: line.estimatedDurationMs ?? line.durationMs,
      resourceOutcome: outcome,
      terminalValuation: { scope: 'forecast', boundary: line.boundaryReason ?? null, components: {
        boardAttack: knownStats ? board.reduce((total, e) => total + e.tags.ATK, 0) : null,
        boardHealth: knownStats ? board.reduce((total, e) => total + e.tags.HEALTH - (e.tags.DAMAGE || 0), 0) : null,
        tempoDelta: components.tempo ?? null, growthDelta: components.growth ?? null,
        endTurnDelta: components.nextEndTurn ?? null,
      } },
      ...(line.scoutPrefixClosures?.length ? { scoutPlanMeta: line } : {}) };
  };
  const lines = result.lines.filter(line => line.steps.length && line.completion?.closed !== false)
    .sort((a,b) => rank(a, b) || a.durationMs - b.durationMs);
  const compared = result.timedOut && lines.length
    ? '已算完' + lines.length + '种起手的后续，其他走法尚未算完。' : result.reason;
  const stop = { action: null, steps: [], score: 0, upgradeDecision: curve, guardrail:
    pendingDeployment?.reason ?? ('剩余' + state.gold + '金，场上' + state.board.length + '个随从、手中' +
      state.hand.length + '张牌。' + compared) };
  const ranked = lines.map(take);
  if (result.firstAction && !ranked.some(line => samePlannedAction(line.action, result.firstAction))) ranked.push(take(result));
  ranked.push(stop);
  ranked.sort((a,b) => rank(a, b) || Number(!b.action) - Number(!a.action));
  const [first, ...alternatives] = ranked;
  const ready = result.searchReport?.firstUsablePlanMs;
  const rebound = opening[0]?.action;
  return { ...first, alternatives, expanded: result.expanded, timedOut: result.timedOut,
    pendingDeployment, deadline, decisionDeadline, searchReport: { ...result.searchReport, preparationMs, budgetMs, elapsedMs: now() - searchStarted,
      ...(result.unusedPurchaseComparison ? { unusedPurchaseComparison: result.unusedPurchaseComparison } : {}),
      ...(continuation ? { knownContinuation: { sourceActionAttemptId: continuation.sourceActionAttemptId,
        requestedSteps: continuation.steps.length, reboundSteps: opening.length,
        first: rebound ? { entityId: rebound.entityId, subOptionCardId: rebound.subOptionCardId ?? null, subOptionIndex: rebound.subOptionIndex ?? null } : null } } : {}),
      firstUsablePlanMs: Number.isFinite(ready) ? preparationMs + ready : null }, rejections: result.rejections,
    searchStatus: result.searchStatus, searchStopReason: result.searchStopReason };
}
module.exports = { routeBadge, planTurnV5, nodeStrategyDelta };
