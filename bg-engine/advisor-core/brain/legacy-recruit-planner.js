'use strict';

const _reqDataEffects = () => require('../data/effects');
const _reqMinionAcquisitionNative = () => require('./minion-acquisition-native');
const _reqHealthCost = () => require('./health-cost');
const _reqHealthPurchase = () => require('./health-purchase');
const _reqResourceClosure = () => require('./resource-closure');
const _reqTrinketRuleValue = () => require('./trinket-rule-value');
const _reqSurvivalRisk = () => require('./survival-risk');
const _reqCthunGrowth = () => require('./cthun-growth');
const _reqHandKnownSpells = () => require('./hand-known-spells');
const _reqEonarNative = () => require('./eonar-native');
const _reqTribalPrimarySpells = () => require('./tribal-primary-spells');
const _reqNatureBlessingNative = () => require('./nature-blessing-native');
const _reqSpellActionPreflight = () => require('./spell-action-preflight');
const _reqUpgradeRefund = () => require('./upgrade-refund');
const _reqZerekCopy = () => require('./zerek-copy');
const _reqBoardOrder = () => require('./board-order');

const { copyAcquisition } = require('./copy-eligibility');
const { isHandPlayLocked } = require('../data/current-visible-state');
const { shouldUpgrade } = require('./economy');
const { nextRecruitBudget } = require('./scheduled-trinket-income');
const { chooseTarget } = require('./targets');
const { handCombatBehavior, shouldPreserveInHand } = require('../data/card-behaviors');
const { aberrationPlan, aberrationStrategyBonus } = require('./tribe-strategy');
const { targetTier, maxTavernTier } = require('./tempo-plan');
const routeTactics = require('./route-tactics');
const { minionChoiceSupported } = require('../data/choice-capability');
const { growthSpec } = require('./route-evaluator');

const BOARD_MAX = 7;
const HAND_MAX = 10;
const GROWTH_SWAP_MIN_DEFICIT = 3;
const GROWTH_SWAP_DEFICIT_RATIO = 0.7;
const MAX_REFRESH_PER_TURN = 8;
const MAX_LOW_HEALTH_REFRESH_PER_TURN = 11;
const num = v => (typeof v === 'number' ? v : 0);

function currentEntityLookup(state, ctx) {
  const rows = new Map([...ctx.board, ...ctx.hand, ...ctx.shop, ...ctx.heroPowers || [], ...ctx.trinkets || [],
    ...(ctx.refreshEntity ? [ctx.refreshEntity] : [])].map(e => [e.id ?? e.entityId, e]));
  return id => {
    if (rows.has(id)) return rows.get(id);
    const raw = state.entities.get(id), e = raw && (state.currentEntity?.(raw) ?? raw);
    rows.set(id, e);
    return e;
  };
}

function retainedShopOffer(offers, intent, entities) {
  const sameCard = offers.filter(offer => offer.entity.cardId === intent.cardId);
  const exact = sameCard.find(offer => offer.entity.id === intent.entityId);
  if (exact) return exact;
  return sameCard.find(offer => {
    let parent = offer.entity.tags.COPIED_FROM_ENTITY_ID;
    const visited = new Set();
    while (parent && !visited.has(parent)) {
      if (parent === intent.entityId) return true;
      visited.add(parent);
      const entity = entities.get(parent);
      if (entity?.cardId !== intent.cardId) break;
      parent = entity.tags.COPIED_FROM_ENTITY_ID;
    }
    return false;
  });
}

function legacyRecruitAction(brain, snap, state, legal, positioning = null, previousCombat = null, existingContext = null, decisionValuation = null, currentLookup = null, forecastBudget = null) {
  const ctx = existingContext || brain.context(snap, state),
    lookup = currentLookup || currentEntityLookup(state, ctx),
    action = brain._legacyRecruitAction(snap, state, legal, positioning, previousCombat, ctx, decisionValuation, lookup, forecastBudget);
  const bound = _reqSpellActionPreflight().bindLegacy(action, { state, ctx, brain, legal, forecastBudget }),
    payable = _reqHealthPurchase().bindAction(bound, { ctx, brain, state });
  return payable?.kind === 'refresh' ? _reqUpgradeRefund().bindRefreshDiscount(payable, ctx, id => brain.card(id)) : payable;
}

function _legacyRecruitAction(brain, snap, state, legal, positioning = null, previousCombat = null, existingContext = null, decisionValuation = null, currentLookup = null, forecastBudget = null) {
  brain.targetPolicyBlocked = null;
  let targetPolicyBlocked = null;
  if (brain.turnMemo.turn !== snap.turn) brain.turnMemo = { turn: snap.turn, refreshes: 0, froze: false, moves: 0 };
  const memo = brain.turnMemo;
  const ctx = existingContext || brain.context(snap, state);
  if (!Number.isSafeInteger(ctx.observedPurchaseLegalCount) || ctx.observedPurchaseLegalCount < 0)
    ctx.observedPurchaseLegalCount = legal.filter(a => a.kind === 'buy').length;
  const purchaseGuard = _reqHealthPurchase().guard({ brain, ctx, state, legal });
  legal = purchaseGuard.actions;
  if (!Array.isArray(ctx.purchaseResourceChecks)) ctx.purchaseResourceChecks = purchaseGuard.checks;
  if (!Number.isSafeInteger(ctx.observedRefreshLegalCount) || ctx.observedRefreshLegalCount < 0)
    ctx.observedRefreshLegalCount = legal.filter(a => a.kind === 'refresh').length;
  const refreshHealthGuard = _reqHealthCost().guardRefreshActions({ brain, ctx, state, legal });
  legal = refreshHealthGuard.actions;
  if (!Array.isArray(ctx.refreshHealthChecks)) ctx.refreshHealthChecks = refreshHealthGuard.checks;
  if (brain.freezePlan && (snap.turn < brain.freezePlan.turn || snap.turn > brain.freezePlan.turn + 2)) brain.freezePlan = null;
  const by = kind => legal.filter(a => a.kind === kind);
  const ent = currentLookup || currentEntityLookup(state, ctx);
  const valueOf = id => brain.cardValue(ent(id), ctx);
  const boardFull = ctx.board.length >= BOARD_MAX;
  const shopScores = snap.shop
    .map(m => ent(m.entityId))
    .filter(Boolean)
    .map(e => ({ entityId: e.id, cardId: e.cardId, value: valueOf(e.id) }))
    .sort((a, b) => b.value - a.value);
  const handScores = ctx.hand.map(e => ({ entityId: e.id, cardId: e.cardId, cardType: e.tags.CARDTYPE, value: valueOf(e.id) }))
    .sort((a, b) => b.value - a.value);
  decisionValuation ??= {};
  const purchaseValueScope = decisionValuation.purchaseValueScope ??= brain.purchaseValueScope(ctx, null, decisionValuation);
  const currentKeepRows = decisionValuation.rows ?? purchaseValueScope.boardKeepRows;
  const assessCurrentPurchase = (entity, cost) => brain.purchaseAssessment(entity, ctx, cost, purchaseValueScope);
  const boardKeepScores = currentKeepRows.map(({ entity: e, keep }) => ({
    entityId: e.id, cardId: e.cardId, keepScore: keep,
    attack: num(e.tags.ATK), health: num(e.tags.HEALTH),
    ...brain.boardInvestment(e),
  })).sort((a, b) => a.keepScore - b.keepScore);
  const weakest = ctx.board.find(e => e.id === boardKeepScores[0]?.entityId);
  const keepScore = boardKeepScores[0]?.keepScore ?? null;
  const buys = by('buy').filter(a => ent(a.entityId));
  const handFull = ctx.hand.length >= (ctx.handMax ?? HAND_MAX);
  const shopOffers = ctx.shop.map(entity => {
    const action = buys.find(a => a.entityId === entity.id);
    const raw = state.parser.options.list.find(o =>
      ['TB_BaconShop_DragBuy', 'TB_BaconShop_DragBuy_Spell'].includes(o.cardId)
      && (o.targets || []).some(t => t.entityId === entity.id && t.error === 'NONE'));
    const offer = action || { entityId: entity.id, buyerId: raw && raw.entityId };
    const cost = brain.buyCost(state, offer);
    const assessment = assessCurrentPurchase(entity, cost);
    const needsSale = boardFull && brain.isMinionCard(entity)
      && !copyAcquisition(entity, ctx, brain.cards).completes;
    const canMakeRoom = !needsSale || by('sell').some(a => a.entityId === (weakest && weakest.id));
    return { entity, action, cost, ...assessment, rawWorth: assessment.worth === true,
      worth: assessment.worth && canMakeRoom };
  });
  const desiredBuys = shopOffers.filter(o => o.action && o.worth && !handFull && ctx.gold >= o.cost)
    .sort((a, b) => b.value - a.value || a.cost - b.cost);
  const intended = brain.freezePlan && snap.turn > brain.freezePlan.turn
    ? retainedShopOffer(shopOffers, brain.freezePlan, state.entities) : null;
  const frozenPurchase = intended && desiredBuys.find(o => o.entity.id === intended.entity.id);
  const freezeRecheck = brain.freezePlan && snap.turn > brain.freezePlan.turn ? {
    cardId: brain.freezePlan.cardId, originalEntityId: brain.freezePlan.entityId,
    currentEntityId: intended?.entity.id ?? null,
    result: frozenPurchase ? '上轮保留目标当前可买，参加本轮比较' : !intended ? '未找到能与上轮目标对应的实体，重新比较当前商店'
      : intended.worth ? '目标仍有收益，等待合法购买条件' : '当前目标已无收益，取消保留',
  } : null;
  if (freezeRecheck && (!intended || !intended.worth)) brain.freezePlan = null;
  const tribePlan = aberrationPlan(ctx, id => brain.races(id));
  const survivalRisk = _reqSurvivalRisk().survivalRisk({ health: ctx.rawHealth ?? ctx.health,
    armor: ctx.rawHealth == null ? 0 : ctx.armor, previousCombat, round: snap.round, gameId: state.gameId });
  ctx.survivalRisk = survivalRisk;
  const emergencySurvival = survivalRisk.emergencySurvival;
  const refreshLimit = ctx.health > 2 && ctx.health <= 20 ? MAX_LOW_HEALTH_REFRESH_PER_TURN
    : MAX_REFRESH_PER_TURN;
  const minionBuys = desiredBuys.filter(o => brain.isMinionCard(o.entity));
  const bestBuyValue = minionBuys.reduce((best, o) => Math.max(best, o.value), -Infinity);
  const minionBudget = brain.buyCost(state, minionBuys[0] && minionBuys[0].action);
  const techCandidate = by('techUp')[0];
  const techEntity = techCandidate && ent(techCandidate.entityId);
  const upgradeCost = brain.upgradeCostOf(techEntity);
  const deferUpgradeForEarlyTempo = ctx.round <= 4 && ctx.board.length < 3 && !handFull
    && buys.length > 0 && bestBuyValue >= 0.8
    && Number.isFinite(upgradeCost) && ctx.gold - upgradeCost < minionBudget;
  const deferUpgradeForBoardTempo = ctx.round >= 5 && ctx.board.length < BOARD_MAX && !handFull
    && buys.length > 0 && bestBuyValue >= 0.8
    && Number.isFinite(upgradeCost) && ctx.gold - upgradeCost < minionBudget;
  const deferUpgradeForTempo = (ctx.round >= 5 && ctx.board.length < 5 && !handFull
    && bestBuyValue >= 1.0) || deferUpgradeForEarlyTempo || deferUpgradeForBoardTempo;
  const recentExpectedLoss = previousCombat && previousCombat.odds
    ? (num(previousCombat.odds.lost) / 100) * num(previousCombat.odds.avgDamageLost)
    : 0;
  const recentDamageTaken = previousCombat && Number.isFinite(Number(previousCombat.damageTaken))
    ? Math.max(0, Number(previousCombat.damageTaken))
    : 0;
  const upgradeSurplus = Number.isFinite(upgradeCost) ? ctx.gold - upgradeCost : -Infinity;
  const lateGameMustClimb = ctx.round >= 10 && ctx.tier < 6
    && Number.isFinite(upgradeCost) && ctx.gold >= upgradeCost
    && upgradeSurplus >= 3;
  const deferUpgradeForCombatRisk = ctx.round >= 5 && !lateGameMustClimb
    && previousCombat && previousCombat.actual === 'lost'
    && upgradeSurplus < 4
    && ((num(previousCombat.odds && previousCombat.odds.lost) >= 75 && recentExpectedLoss >= 8)
       || recentDamageTaken >= 8);
  const deferUpgradeForSpellTempo = desiredBuys.some(o => !brain.isMinionCard(o.entity)
    && o.value >= 0.6 && ctx.board.length >= 3 && (ctx.health <= 20 || recentDamageTaken >= 8)
    && Number.isFinite(upgradeCost) && ctx.gold - upgradeCost < o.cost);
  const preservedHandCards = ctx.hand.filter(e => {
    const behavior = handCombatBehavior(e.cardId);
    return behavior && shouldPreserveInHand(e.cardId, ctx.board, id => brain.card(id));
  }).map(e => ({ entityId: e.id, cardId: e.cardId, reason: '留在手牌触发战斗开始效果' }));
  brain.lastDecisionAudit = {
    round: ctx.round,
    gold: ctx.gold,
    tier: ctx.tier,
    boardSize: ctx.board.length,
    handSize: ctx.hand.length,
    resourceClosure: _reqResourceClosure().checkClosure({ gold: ctx.gold, buyCost: brain.buyCost(state),
      legal: [...by('buy'), ...by('refresh'), ...by('techUp')] }),
    winCondition: brain.experiment.archetypeStrategy !== false && brain.winCondition ? { ...brain.winCondition } : null,
    route: brain.experiment.archetypeStrategy !== false && brain.routeCommitment ? {
      routeId: brain.routeCommitment.routeId ?? null,
      name: brain.routeCommitment.name ?? null,
      coreIds: (brain.routeCommitment.coreIds || []).slice(0, 6),
      growthType: (() => { try { return growthSpec(brain.routeCommitment.name)?.growthType ?? null; } catch (_) { return null; } })(),
    } : null,
    critiquePrior: brain.currentCritiquePrior ? { source: 'online-critique',
      weights: brain.currentCritiquePrior.weights,
      critiques: brain.currentCritiquePrior.critiques } : null,
    legalCounts: Object.fromEntries(['buy', 'sell', 'play', 'techUp', 'heroPower', 'darkGift', 'refresh'].map(kind => [kind, by(kind).length])),
    weakestBoard: weakest ? { cardId: weakest.cardId, keepScore: Number(keepScore.toFixed(2)) } : null,
    shopTop: shopScores.slice(0, 3).map(x => ({ cardId: x.cardId, value: Number(x.value.toFixed(2)) })),
    shopCandidates: shopScores.map(x => ({
      cardId: x.cardId,
      value: Number(x.value.toFixed(2)),
      aberrationBonus: aberrationStrategyBonus(ent(x.entityId), ctx, id => brain.races(id), tribePlan, id => brain.cards.getCard(id)),
    })),
    handCandidates: handScores.map(x => ({
      entityId: x.entityId, cardId: x.cardId, cardType: x.cardType, value: Number(x.value.toFixed(2)),
    })),
    boardKeepCandidates: boardKeepScores.map(x => ({
      entityId: x.entityId,
      cardId: x.cardId,
      keepScore: Number(x.keepScore.toFixed(2)),
      attack: x.attack,
      health: x.health,
      addedStats: x.addedStats,
      expired: brain.expiredSlot(ent(x.entityId), ctx),
      bodyBonus: Number(x.bodyBonus.toFixed(2)),
      aberrationBonus: aberrationStrategyBonus(ent(x.entityId), ctx, id => brain.races(id), tribePlan, id => brain.cards.getCard(id)),
    })),
    opponentThreat: ctx.opponentThreat,
    aberrationPlan: tribePlan,
    targetPolicyBlocked: null,
    upgradeCost: brain.upgradeCostOf(techEntity),
    upgradeDeferredForTempo: deferUpgradeForTempo,
    upgradeDeferredForEarlyTempo: deferUpgradeForEarlyTempo,
    upgradeDeferredForBoardTempo: deferUpgradeForBoardTempo,
    upgradeDeferredForCombatRisk: !!deferUpgradeForCombatRisk,
    upgradeDeferredForSpellTempo: deferUpgradeForSpellTempo,
    upgradeDeferredForEmergency: emergencySurvival,
    previousCombat: previousCombat ? {
      actual: previousCombat.actual,
      won: num(previousCombat.odds && previousCombat.odds.won),
      tied: num(previousCombat.odds && previousCombat.odds.tied),
      lost: num(previousCombat.odds && previousCombat.odds.lost),
      avgDamageLost: num(previousCombat.odds && previousCombat.odds.avgDamageLost),
      expectedLoss: Number(recentExpectedLoss.toFixed(2)),
      damageTaken: recentDamageTaken,
    } : null,
    refreshLimit,
    emergencySurvival,
    survivalRisk,
    targetEvaluations: [],
    preservedHandCards,
    purchaseCandidates: shopOffers.map(o => ({ entityId: o.entity.id, cardId: o.entity.cardId,
      cardType: o.entity.tags.CARDTYPE, cost: Number.isFinite(o.cost) ? o.cost : null,
      value: Number(o.value.toFixed(2)), worthwhile: o.worth, legal: !!o.action, reason: o.reason })),
    freezeRecheck,
    frozenPurchaseIntent: frozenPurchase ? { entityId: frozenPurchase.entity.id, cost: frozenPurchase.cost,
      triple: copyAcquisition(frozenPurchase.entity, ctx, brain.cards).completes } : null,
  };

  // 1. 手里的非随从牌：铸币、三连奖励、酒馆法术，能用就用
  for (const a of by('play')) {
    const e = ent(a.entityId);
    if (!e || brain.isMinionCard(e)) continue;
    if (['combat-spell', 'combat-outcome-income', 'consume-current-shop', 'discover-hero-power', 'sell-transfer-random-friendly', 'held-battlecry-replay'].includes(_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[e.cardId]?.kind)) {
      const native = _reqHandKnownSpells().buildHandKnownSpellCandidates({ brain, ctx, action: a, entity: e, durationMs: 900, forecastBudget });
      if (native.length) return native[0].action;
      if (!targetPolicyBlocked) targetPolicyBlocked = '当前法术主效果或施法链需要重新观测';
      continue;
    }
    if (e.cardId === 'BG35_912') {
      const native = _reqEonarNative().buildCandidates({ brain, ctx, action: a, entity: e }); if (native.length) return native[0].action;
      if (!targetPolicyBlocked) targetPolicyBlocked = '当前酒馆类型或永久增益结算需要重新观测'; continue;
    }
    if (['BG28_518', 'BG28_521'].includes(e.cardId)) {
      const native = _reqMinionAcquisitionNative().buildCandidates({ brain, ctx, action: a, entity: e });
      if (native.length) return native[0].action;
      if (!targetPolicyBlocked) targetPolicyBlocked = '当前类型或发现流程需要重新观测'; continue;
    }
    if (['BG28_888', 'BG34_272'].includes(e.cardId)) {
      const native = _reqTribalPrimarySpells().buildCandidates({ brain, ctx, action: a, entity: e });
      if (native.length) return native[0].action;
      if (!targetPolicyBlocked) targetPolicyBlocked = '当前法术类型选择或已有附魔需要重新观测';
      continue;
    }
    if (e.cardId === 'BG28_845') {
      const native = _reqNatureBlessingNative().buildCandidates({ brain, ctx, action: a, entity: e });
      if (native.length) return native[0].action;
      if (!targetPolicyBlocked) targetPolicyBlocked = '自然祝福当前原生收款集合或附魔观察尚未核实';
      continue;
    }
    const selected = chooseTarget({ cardId: e.cardId, sourceEntity: e, targets: a.targets, ctx, brain });
    if (!selected.supported) {
      if (!targetPolicyBlocked) targetPolicyBlocked = selected.reason;
      continue;
    }
    const targetEvaluation = selected.audit || {
      cardId: e.cardId,
      policy: selected.profile && selected.profile.targetPolicy || 'unprofiled',
      selectedTarget: selected.target,
    };
    brain.lastDecisionAudit.targetEvaluations.push(targetEvaluation);
    return { ...a, cardId: a.cardId || e.cardId, target: selected.target,
      ...(selected.targetBuffExpected ? { targetBuffExpected: selected.targetBuffExpected } : {}),
      ...(selected.gemTransferExpected ? { gemTransferExpected: selected.gemTransferExpected } : {}),
      ...(selected.goldenExpected ? { goldenExpected: selected.goldenExpected } : {}),
      ...(selected.bouncerExpected ? { bouncerExpected: selected.bouncerExpected } : {}),
      ...(selected.originalCopyExpected ? { originalCopyExpected: selected.originalCopyExpected } : {}),
      reason: '使用手牌' };
  }

  if (frozenPurchase) {
    brain.freezePlan = null;
    return { ...frozenPurchase.action, reason: `购买上轮冻结目标：${frozenPurchase.reason}` };
  }

  // 2. 升本
  const tech = by('techUp')[0];
  if (tech && !emergencySurvival && !deferUpgradeForTempo && !deferUpgradeForCombatRisk && !deferUpgradeForSpellTempo) {
    const cost = num(ent(tech.entityId) && ent(tech.entityId).tags.COST);
    const behind = ctx.tier < targetTier(ctx.round, maxTavernTier(snap.game));
    if (shouldUpgrade({
      cost,
      gold: ctx.gold,
      health: ctx.health,
      behindSchedule: behind,
      boardSize: ctx.board.length,
      round: ctx.round,
    })) {
      return { ...tech, reason: `升本（${ctx.tier}→${ctx.tier + 1}，费用 ${cost}）` };
    }
  }

  // 3. 出随从
  const playable = by('play').filter(a => {
    if (a.magneticOnly) return false;
    const entity = ent(a.entityId);
    return brain.isMinionCard(entity)
      && minionChoiceSupported(entity.cardId, entity.tags, brain.card(entity.cardId))
      && !shouldPreserveInHand(entity.cardId, ctx.board, id => brain.card(id));
  });
  if (playable.length && !boardFull) {
    const enablerRank = entity => {
      const sem = brain.semanticsOf(entity.cardId);
      const eff = (sem && sem.effects) || [];
      if (eff.includes('repeat')) return 3;
      if (eff.includes('tavernSpell')) return 3;
      if (eff.includes('globalBuff') || eff.includes('scaling')) return 2;
      if (eff.includes('retain')) return 2;
      if (eff.includes('bloodGem')) return 2;
      return 0;
    };
    playable.sort((x, y) => {
      const ex = ent(x.entityId), ey = ent(y.entityId);
      return (enablerRank(ey) - enablerRank(ex))
        || (valueOf(y.entityId) - valueOf(x.entityId));
    });
    for (const a of playable) {
      const selected = chooseTarget({ cardId: ent(a.entityId).cardId, sourceEntity: ent(a.entityId), targets: a.targets, ctx, brain });
      if (!selected.supported) {
        if (!targetPolicyBlocked) targetPolicyBlocked = selected.reason;
        continue;
      }
      if (selected.audit) brain.lastDecisionAudit.targetEvaluations.push(selected.audit);
      return { ...a, cardId: a.cardId || ent(a.entityId).cardId, position: ctx.board.length, target: selected.target, reason: '出随从' };
    }
  }

  // 4. 场满了但手里有更好的随从：卖掉场上最弱的
  const capacityBlockedHand = ctx.hand.filter(e =>
    brain.isMinionCard(e) && !isHandPlayLocked(e) && !shouldPreserveInHand(e.cardId, ctx.board, id => brain.card(id))
    && !by('play').some(a => a.entityId === e.id && a.magneticOnly)
    && state.parser.options.list.some(o => o.entityId === e.id && o.error === 'REQ_MINION_CAP'));
  if (boardFull && capacityBlockedHand.length && weakest) {
    const bestHandEntity = capacityBlockedHand
      .slice().sort((a, b) => valueOf(b.id) - valueOf(a.id))[0];
    const bestHand = bestHandEntity ? valueOf(bestHandEntity.id) : -Infinity;
    const sell = by('sell').find(a => a.entityId === weakest.id);
    const weakestKeep = Math.max(0, brain.boardKeepValue(weakest, ctx));
    const paybackLeft = Number.isFinite(ctx.round) && ctx.round >= 12 ? 0.45 : 1;
    const engineAllowance = bestHandEntity && brain.isGrowthEngine(bestHandEntity.cardId, ctx.round)
      ? Math.max(GROWTH_SWAP_MIN_DEFICIT, weakestKeep * GROWTH_SWAP_DEFICIT_RATIO)
        * paybackLeft : 0;
    if (sell && bestHand + engineAllowance > weakestKeep + 0.05
      && brain.emergencyReplacementAllowed(bestHandEntity, weakest, ctx)) {
      return { ...sell, reason: engineAllowance ? '腾位置（换上成长引擎）' : '腾位置' };
    }
  }

  // 4c. 满场换血
  if (ctx.board.length >= BOARD_MAX && (ctx.round || 0) >= 7
    && (brain.turnMemo.swaps || 0) < 3) {
    const shopHas = (ctx.shop || []).length > 0;
    const statOf = e => (Number(e?.tags?.ATK) || 0) + (Number(e?.tags?.HEALTH) || 0);
    const expired = ctx.board.filter(e => brain.expiredSlot(e, ctx))
      .sort((a, b) => statOf(a) - statOf(b));
    const hasUpgrade = brain.turnMemo.swapUpgrade
      ?? (ctx.shop || []).some(e => {
        if (!brain.isMinionCard(e)) return false;
        try { return assessCurrentPurchase(e, 3).worth === true; } catch (_) { return false; }
      });
    const left = Number.isFinite(snap.recruitRemainingMs) ? snap.recruitRemainingMs : null;
    const sellWindowMs2 = (() => { try { return brain.actionDuration('sell') + 1800; } catch (_) { return 3200; } })();
    if (shopHas && hasUpgrade && expired.length && ctx.gold >= 1
      && (left == null || left > sellWindowMs2)) {
      const target = expired[0];
      const sell = by('sell').find(a => a.entityId === target.id);
      if (sell) {
        brain.turnMemo.swaps = (brain.turnMemo.swaps || 0) + 1;
        return { ...sell,
          reason: `换血腾位：${brain.card(target.cardId)?.name || target.cardId}（${target.tags?.ATK}/${target.tags?.HEALTH}）已过期，先卖掉再买` };
      }
    }
  }

  // 4a-2 手里的强随从必须上场
  {
    const statOf = e => (Number(e?.tags?.ATK ?? e?.attack) || 0)
      + (Number(e?.tags?.HEALTH ?? e?.maxHealth ?? e?.health) || 0);
    const playableList = by('play');
    const handMinions = ctx.hand.filter(e => e.tags?.CARDTYPE === 'MINION'
      && playableList.some(a => a.entityId === e.id));
    const bestHand = handMinions.sort((a, b) => statOf(b) - statOf(a))[0];
    if (bestHand) {
      const weakestBody = ctx.board.slice().sort((a, b) => statOf(a) - statOf(b))[0];
      const margin = weakestBody && brain.isGrowthEngine(weakestBody.cardId, ctx.round) ? 10 : 6;
      if (!weakestBody || statOf(bestHand) >= statOf(weakestBody) + margin) {
        const act = playableList.find(a => a.entityId === bestHand.id);
        const nm = brain.card(bestHand.cardId)?.name || bestHand.cardId;
        if (ctx.board.length < BOARD_MAX && act) {
          return { ...act, reason: `上强牌：${nm} ${bestHand.tags.ATK}/${bestHand.tags.HEALTH}（场下最弱 ${statOf(weakestBody || {})}）` };
        }
        if (ctx.board.length >= BOARD_MAX && weakestBody) {
          const sell = by('sell').find(a => a.entityId === weakestBody.id);
          if (sell) {
            return { ...sell,
              reason: `腾位给手中强牌 ${nm} ${bestHand.tags.ATK}/${bestHand.tags.HEALTH}（换掉 ${statOf(weakestBody)}）` };
          }
        }
      }
    }
  }

  // 4c-2 零钱凑单
  if ((ctx.round || 0) >= 6 && ctx.board.length > 0) {
    const statOf = e => (Number(e?.tags?.ATK ?? e?.attack) || 0)
      + (Number(e?.tags?.HEALTH ?? e?.maxHealth ?? e?.health) || 0);
    const weakestBody = ctx.board.slice().sort((a, b) => statOf(a) - statOf(b))[0];
    const sellValue = Number(weakestBody?.tags?.BACON_SELL_VALUE) || 1;
    const budget = (ctx.gold || 0) + sellValue;
    const reachable = (ctx.shop || [])
      .filter(e => Number.isFinite(e.cost) && e.cost > ctx.gold && e.cost <= budget)
      .sort((a, b) => statOf(b) - statOf(a))[0];
    if (weakestBody && reachable && statOf(reachable) >= statOf(weakestBody) + 8) {
      const sell = by('sell').find(a => a.entityId === weakestBody.id);
      if (sell) {
        return { ...sell,
          reason: `零钱凑单：卖掉 ${brain.card(weakestBody.cardId)?.name || weakestBody.cardId}（${statOf(weakestBody)}）凑够 ${reachable.cost} 金买更强的牌` };
      }
    }
  }

  // 4b. Tavern-infrastructure spells
  const infraRank = e => {
    const sem = brain.semanticsOf(e.cardId);
    const eff = (sem && sem.effects) || [];
    if (eff.includes('shopEffect')) return 2;
    if (eff.includes('refreshRate')) return 1;
    return 0;
  };
  const infraSpell = ctx.hand.filter(e => e.cardId !== 'BG28_845' && infraRank(e) > 0)
    .sort((a, b) => infraRank(b) - infraRank(a))[0];
  if (infraSpell) {
    const act = by('play').find(a => a.entityId === infraSpell.id);
    if (act) {
      const why = infraRank(infraSpell) === 2 ? '先改造酒馆再买牌' : '尽早拿到免费刷新';
      return { ...act, cardId: infraSpell.cardId,
        reason: `${why}（${brain.card(infraSpell.cardId)?.name || infraSpell.cardId}）` };
    }
  }

  // 4c. Activations timing rule
  const shopMinions = (ctx.shop || []).filter(e => brain.isMinionCard(e));
  const activationRank = a => {
    const e = ent(a.entityId);
    const sem = brain.semanticsOf(a.cardId || (e && e.cardId));
    const eff = (sem && sem.effects) || [];
    if (eff.includes('shopEffect')) return 2;
    if ((eff.includes('devour') || eff.includes('steal')) && shopMinions.length) return 1;
    return 0;
  };
  const timedActivation = by('activate')
    .map(a => ({ a, rank: activationRank(a) }))
    .filter(x => x.rank > 0)
    .sort((x, y) => y.rank - x.rank)[0];
  if (timedActivation) {
    return { ...timedActivation.a,
      reason: timedActivation.rank === 2 ? '买牌前先改造酒馆（发动）' : '吞食商店随从（发动）' };
  }

  // 5. Buy a usable minion OR a useful spell
  if (desiredBuys.length) {
    const best = desiredBuys[0];
    return { ...best.action, reason: `买（${best.reason}，收益评分 ${best.value.toFixed(2)}）` };
  }

  // 5b. 钱不够买：卖掉场上最弱的凑钱
  const shopBest = shopOffers.filter(o => o.worth && brain.isMinionCard(o.entity) && ctx.gold < o.cost)
    .sort((a, b) => b.value - a.value)[0];
  if (shopBest && weakest && !handFull) {
    const sellValue = num(weakest.tags.BACON_SELL_VALUE) || 1;
    const gap = shopBest.value - brain.boardKeepValue(weakest, ctx);
    const affordableAfterSell = ctx.gold + sellValue >= shopBest.cost;
    const sell = by('sell').find(a => a.entityId === weakest.id);
    if (sell && affordableAfterSell && gap > 0.25
      && brain.emergencyReplacementAllowed(shopBest.entity, weakest, ctx)) {
      return { ...sell, reason: `卖掉换钱买${shopBest.entity.cardId}` };
    }
  }

  // 6. 英雄技能
  const hp = by('heroPower')[0];
  if (hp?.cardId === 'BG31_HERO_005p') {
    const copies = _reqZerekCopy().buildZerekCandidates({ brain, ctx, state, legal,
      durationMs: brain.actionDuration('heroPower') });
    const best = copies.filter(c => c.action.optionIndex != null).sort((a, b) =>
      brain.boardKeepValue(ctx.board.find(e => e.id === b.action.target), ctx)
      - brain.boardKeepValue(ctx.board.find(e => e.id === a.action.target), ctx))[0];
    if (best) return best.action;
  } else if (hp?.cardId === 'TB_BaconShop_HP_104') {
    const candidate = _reqCthunGrowth().candidate({ brain, ctx, state, action: hp, durationMs: brain.actionDuration('heroPower') });
    if (candidate) return candidate.action;
  } else if (hp) {
    const selected = chooseTarget({ cardId: hp.cardId || (ent(hp.entityId) && ent(hp.entityId).cardId), targets: hp.targets, ctx, brain });
    if (selected.supported) {
      if (selected.replacementExpected) {
        const power = ent(hp.entityId);
        const cost = Number.isFinite(power?.tags.COST) ? Math.max(0, power.tags.COST) : selected.profile.resources.gold;
        if (!Number.isFinite(cost) || cost > ctx.gold || !Number.isFinite(ctx.recruitRemainingMs)
          || ctx.recruitRemainingMs < brain.actionDuration('heroPower') + 2000) return null;
        if (selected.audit) brain.lastDecisionAudit.targetEvaluations.push(selected.audit);
        return { ...hp, target: selected.target,
          replacementExpected: { ...selected.replacementExpected, powerCost: cost },
          reason: '使用奥术变易，确认换牌结果后重新比较购买和成长' };
      }
      if (selected.audit) brain.lastDecisionAudit.targetEvaluations.push(selected.audit);
      return { ...hp, target: selected.target, reason: '英雄技能' };
    }
    if (!targetPolicyBlocked) targetPolicyBlocked = selected.reason;
  }

  // Freeze target
  const freeze = by('freeze')[0];
  const nextBudget = ctx.nextRecruitBudget ??= nextRecruitBudget(ctx, { cardFor: id => brain.card(id), endTurnState: decisionValuation.endTurnState }),
    nextGold = nextBudget.conditionalGold ?? nextBudget.gold;
  const nextTierDue = targetTier(ctx.round + 1, maxTavernTier(snap.game)) > ctx.tier;
  const minFreezeGain = Math.max(1.0, 0.2 + 0.15 * ctx.tier);
  const earlyTempo = Number.isFinite(ctx.round) && ctx.round <= 4
    && (ctx.board || []).length < 4;
  const maxTavern = maxTavernTier(snap.game);
  const freezeTactic = routeTactics.forBrain(brain, ctx);
  const freezeGate = o => {
    if (copyAcquisition(o.entity, ctx, brain.cards).completes) return !earlyTempo;
    if (!earlyTempo && freezeTactic && o.value >= 0.1
      && routeTactics.shouldFreezeOffer(o.entity, ctx, freezeTactic, id => brain.card(id))) {
      return true;
    }
    const tierNow = brain.cardTier(o.entity);
    const highTier = Number.isFinite(tierNow) && tierNow >= 4
      && tierNow >= Math.min(ctx.tier || 1, maxTavern);
    if (highTier) return o.value >= 0.35;
    return o.value >= minFreezeGain;
  };
  const openingHand = ctx.nextRecruitHandCapacity ??= _reqTrinketRuleValue().nextRecruitHandCapacity(ctx, decisionValuation.endTurnState),
    nextHandSlots = openingHand.available;
  brain.lastDecisionAudit.nextRecruitHandCapacity = openingHand;
  if (ctx.heldOpeningSpellReturns?.length) brain.lastDecisionAudit.heldOpeningSpellReturns = ctx.heldOpeningSpellReturns;
  const freezeTarget = nextHandSlots > 0 && nextGold != null
    ? shopOffers.filter(o => (o.rawWorth ?? o.worth) && (ctx.gold < o.cost || handFull && !o.action) && o.cost <= nextGold
       && freezeGate(o))
      .sort((a, b) => b.value - a.value)[0] : null;
  const isFrozen = ctx.shop.length > 0 && ctx.shop.every(e => e.tags.FROZEN === 1);
  const targetFrozen = freezeTarget?.entity.tags.FROZEN === 1;
  brain.lastDecisionAudit.freezeTarget = freezeTarget ? {
    entityId: freezeTarget.entity.id, cardId: freezeTarget.entity.cardId, cost: freezeTarget.cost, reason: freezeTarget.reason,
    minBoardGain: minFreezeGain, nextTierDue, nextGold, nextBudget,
    nextHandSlotsBeforeArrivals: openingHand.beforeArrivals, nextHandSlots, expiringHandCards: openingHand.expiringHandCards,
    evidence: 'heuristic-not-observed-next-shop',
  } : null;
  const passiveFreeze = require('./visible-shop-fruit').hasAutomaticFreeze(ctx);
  if (freezeTarget && (freeze || passiveFreeze)) {
    if (!targetFrozen || !brain.freezePlan || intended?.entity.id !== freezeTarget.entity.id) {
      brain.freezePlan = { turn: snap.turn, entityId: freezeTarget.entity.id,
        cardId: freezeTarget.entity.cardId, cost: freezeTarget.cost, reason: freezeTarget.reason };
    }
    if (freeze && !targetFrozen && !passiveFreeze) {
      memo.froze = true;
      return require('./plan-commitment').freezeState.bindFreeze({ ...freeze, desiredFrozen: true,
        reason: `冻结待购买目标：${freezeTarget.reason}（需${freezeTarget.cost}金，下轮回合金约${nextGold}）` },state);
    }
  }

  // 6.5 零钱发动
  if ((ctx.gold || 0) >= 1) {
    const costs = by('buy').map(a => brain.buyCost(state, a)).filter(Number.isFinite);
    const cheapest = costs.length ? Math.min(...costs) : Infinity;
    if (!(cheapest <= ctx.gold)) {
      const act = by('activate')[0];
      if (act) {
        return { ...act,
          reason: `零钱发动：剩 ${ctx.gold} 金买不起牌（最低 ${Number.isFinite(cheapest) ? cheapest : '无'}），先把能发动的发动掉` };
      }
    }
  }

  // 7. 刷新
  const refresh = by('refresh')[0];
  const healthRoll = _reqHealthCost().refreshResourceCheck({ brain, ctx, state, action: refresh });
  const refreshCost = healthRoll.goldCost;
  const baseBuyCost = brain.buyCost(state);
  const purchaseReserve = Math.min(Number.isFinite(baseBuyCost) ? baseBuyCost : 3,
    ...shopOffers.filter(o => o.worth && o.cost > 0).map(o => o.cost));
  const canBuyAfter = refreshCost != null && ctx.gold - refreshCost >= purchaseReserve;
  const canScoutFreeze = !emergencySurvival && ctx.health > 6 && (ctx.round || 0) >= 6 && !!freeze
    && refreshCost != null && ctx.gold >= refreshCost
    && !canBuyAfter && nextGold != null && nextGold >= purchaseReserve && nextHandSlots > 0;
  const scoutTime = brain.actionDuration('refresh') + brain.actionDuration('freeze') + 1200;
  const scoutTimeOk = !Number.isFinite(snap.recruitRemainingMs)
    || snap.recruitRemainingMs >= scoutTime;
  const extraRollTimeOk = memo.refreshes < MAX_REFRESH_PER_TURN
    || Number.isFinite(snap.recruitRemainingMs)
      && snap.recruitRemainingMs >= brain.actionDuration('refresh')
        + brain.actionDuration(canBuyAfter ? 'buy' : 'freeze') + 1200;
  const earlyBoardFirst = (ctx.round || 0) <= 5
    && (ctx.board || []).length < 4
    && !(ctx.gold >= 6);
  const canRefresh = refresh && !earlyBoardFirst
    && !freezeTarget && !handFull && !memo.froze
    && memo.refreshes < refreshLimit && extraRollTimeOk && refreshCost != null
    && !(healthRoll.paid && !healthRoll.allowed)
    && ctx.gold >= refreshCost && (refreshCost === 0 || canBuyAfter
      || canScoutFreeze && scoutTimeOk);
  brain.lastDecisionAudit.refreshBudget = { cost: refreshCost, reserve: purchaseReserve,
    attempts: memo.refreshes, limit: refreshLimit, allowed: !!canRefresh,
    healthPaid: healthRoll.paid === true,
    healthPrice: healthRoll.paid === true ? healthRoll.price : 0,
    healthCost: healthRoll.paid === true ? Number(healthRoll.cost.toFixed(2)) : 0,
    purpose: canBuyAfter ? 'current-buy' : canScoutFreeze ? 'next-turn-freeze' : null, nextGold, nextBudget,
    reason: freezeTarget ? '保留明确购买目标' : handFull ? '手牌已满'
      : healthRoll.paid && !healthRoll.allowed ? '当前生命资源不足或付血刷新报价待确认，本轮不刷'
      : memo.refreshes >= refreshLimit ? '达到本轮刷新上限'
        : !extraRollTimeOk ? '追加刷新所需时间不足或计时未知'
        : refreshCost == null ? '当前刷新费用未知'
          : !canBuyAfter && !canScoutFreeze ? '刷新后买不起目标且下轮冻结购买条件不足'
            : canScoutFreeze && !scoutTimeOk ? '招募剩余时间不足以刷新并确认冻结目标'
              : canScoutFreeze ? '可刷新寻找下轮冻结目标' : '仍有购买预算' };
  if (canRefresh) {
    memo.refreshes++;
    return { ...refresh, reason: canScoutFreeze ? '刷新寻找下轮值得冻结的随从'
      : `刷新（保留至少${purchaseReserve}金购买）` };
  }

  // 8. 调站位
  const moveAction = brain.nextMove(positioning, ctx, by('move'), memo, {
    forecastBudget, sharedLeftmostComparison: brain.experiment.engineLifecycle && !!_reqBoardOrder().leftmostEndTurnSource(ctx, brain.cards) });
  if (moveAction) return moveAction;

  if (freeze && isFrozen && !freezeTarget && !memo.unfroze) {
    memo.unfroze = true;
    memo.froze = false;
    brain.freezePlan = null;
    return require('./plan-commitment').freezeState.bindFreeze({ ...freeze, desiredFrozen: false, reason: '取消冻结：没有值得下轮购买的目标' },state);
  }
  brain.targetPolicyBlocked = targetPolicyBlocked;
  brain.lastDecisionAudit.targetPolicyBlocked = targetPolicyBlocked;

  // 9. 绝对兜底
  if ((ctx.gold || 0) >= 1) {
    const buyCandidates = by('buy').map(a => {
      const cost = brain.buyCost(state, a);
      let v = -Infinity;
      try {
        const e = ent(a.entityId);
        const assessment = assessCurrentPurchase(e, cost);
        v = assessment.purchaseScope === 'current-owned-board-only' && assessment.worth !== true ? -Infinity : assessment.value;
      } catch (_) { v = -Infinity; }
      return { a, cost, v: Number.isFinite(v) ? v : -Infinity };
    }).filter(x => Number.isFinite(x.cost) && x.cost <= ctx.gold)
      .sort((x, y) => y.v - x.v);
    const bestBuy = buyCandidates[0] && buyCandidates[0].v > -1.5 ? buyCandidates[0].a : null;
    const fallbackPlay = by('play').map(a => {
      const e = ent(a.entityId);
      if (['combat-spell', 'combat-outcome-income', 'consume-current-shop', 'discover-hero-power', 'sell-transfer-random-friendly', 'held-battlecry-replay'].includes(_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[e?.cardId]?.kind)) return _reqHandKnownSpells().buildHandKnownSpellCandidates({ brain, ctx, action: a, entity: e, durationMs: 900 })[0]?.action ?? null;
      if (e?.cardId === 'BG35_912') return _reqEonarNative().buildCandidates({ brain, ctx, action: a, entity: e })[0]?.action ?? null;
      if (['BG28_518', 'BG28_521'].includes(e?.cardId)) return _reqMinionAcquisitionNative().buildCandidates({ brain, ctx, action: a, entity: e })[0]?.action ?? null;
      if (['BG28_888', 'BG34_272'].includes(e?.cardId)) return _reqTribalPrimarySpells().buildCandidates({ brain, ctx, action: a, entity: e })[0]?.action ?? null;
      if (e?.cardId !== 'BG28_845') return a;
      return _reqNatureBlessingNative().buildCandidates({ brain, ctx, action: a, entity: e })[0]?.action ?? null;
    }).find(Boolean);
    const fallback = bestBuy || by('activate')[0] || fallbackPlay || null;
    if (fallback) {
      const label = fallback.kind === 'buy' ? '买牌'
        : fallback.kind === 'activate' ? '发动' : '打出手牌';
      return { ...fallback,
        reason: `兜底${label}：本轮没有完整方案，先把这一步走掉（剩 ${ctx.gold} 金）` };
    }
    if (brain.lastDecisionAudit) {
      brain.lastDecisionAudit.idleNoAction = {
        gold: ctx.gold,
        board: (ctx.board || []).length,
        shop: (ctx.shop || []).length,
        hand: (ctx.hand || []).length,
        legal: { buy: by('buy').length, activate: by('activate').length,
          play: by('play').length, sell: by('sell').length, refresh: by('refresh').length,
          techUp: by('techUp').length },
      };
    }
  }
  _reqHealthCost().recordRefreshAudit(brain.lastDecisionAudit, ctx.refreshHealthChecks, ctx.observedRefreshLegalCount, { idle: true });
  _reqHealthPurchase().recordAudit(brain.lastDecisionAudit, ctx.purchaseResourceChecks, ctx.observedPurchaseLegalCount, { idle: true });
  return null;
}

module.exports = {
  currentEntityLookup,
  retainedShopOffer,
  legacyRecruitAction,
  _legacyRecruitAction,
};
