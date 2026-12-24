'use strict';

const routeTactics = require('../brain/route-tactics');
const { estimateCardEffects, roundStatDivisor } = require('../brain/card-effect-value');
const { Op } = require('../data/card-taxonomy-schema');
const { marginalSynergyDelta } = require('./synergy-graph');
const { counterTechBonus, empiricalPriorAdjustment } = require('./tactical-advisor');
const { purchaseArbitrageAdjustment } = require('./turn-arbitrage');
const { darkGiftEffectiveBodyBonus } = require('./dark-gift-strategy');
const { priorsOf } = require('../data/empirical-priors');

// 纯“亡语触发倍增器”挂件：自身无身材收益，只有场上有足够亡语随从才值钱。
function isPureDrMultiplier(entity) {
  return Boolean(entity?.isMinion && entity.clauses?.length
    && entity.clauses.every(c => c.op === Op.TRIGGER_MULTIPLIER && c.params?.multiplierTarget === 'deathrattle'));
}

function lowValueDrMultiplier(entity, stateV5, routeLifecycle) {
  if (!isPureDrMultiplier(entity)) return false;
  const drCount = (stateV5.board || []).filter(u => u !== entity && u.keywords?.deathrattle).length;
  if (drCount > 1) return false;
  const axes = routeLifecycle?.active?.route?.synergyAxes || [];
  return ![...axes].some(axis => /death|亡语/i.test(String(axis)));
}

// 针对超巨型对手的“收割牌”：剧毒/烈毒或按规则文本直接消灭/重置对手单位。
function isGiantCounter(entity) {
  const kw = entity?.keywords || {};
  return Boolean(entity?.isMinion && (kw.venomous || kw.poisonous
    || /消灭攻击本随从的随从|消灭其攻击的目标|属性值变为\s*[1-3]\/[1-3]/.test(entity.text || '')));
}

function combatBodyScore(entity, stateV5) {
  if (!entity?.isMinion) return 0;
  const div = roundStatDivisor(stateV5.round);
  let val = entity.statSum / div;
  const kw = entity.keywords || {};
  if (kw.divineShield) val += 0.95 + (entity.atk / (div * 1.6));
  if (kw.venomous || kw.poisonous) {
    const giantThreat = stateV5.ctx?.opponentThreat?.maxStat >= 80 ? 2.4 : 1.55;
    val += giantThreat;
  }
  if (kw.reborn) val += 0.65;
  if (kw.cleave) val += 0.65 + (entity.atk / (div * 1.8));
  if (kw.windfury) val += 0.35;
  if (kw.taunt) val += 0.2;
  return val + darkGiftEffectiveBodyBonus(entity, stateV5);
}

function taxonomyClauseUtility(entity, state, _route, options) {
  const value = estimateCardEffects(entity, state, options);
  return { immediate: value.tempo, scaling: value.growth + value.synergy, economy: value.economy };
}

function routeCardAlignment(entity, stateV5, routeLifecycle) {
  if (!entity || !routeLifecycle?.active) return { bonus: 0, tag: null };
  const active = routeLifecycle.active;
  const tactic = active.route.tactic;
  const guide = active.guideState;
  if (guide && !guide.allowAssembly) return { bonus: 0, tag: null };
  const stageScale = routeLifecycle.stage === 'committed' ? 1.0
    : routeLifecycle.stage === 'direction' ? 0.78
    : 0.35;

  if (routeLifecycle.isTrueCore(entity.cardId, entity.zone)) {
    const readiness = guide && guide.phase !== 'committed' ? stageScale * stageScale : Math.max(0.75, stageScale);
    const coreBonus = (entity.tier >= 5 ? 4.8 : entity.tier >= 4 ? 3.8 : 2.6) * readiness;
    return { bonus: coreBonus, tag: `「${active.route.name}」核心引擎` };
  }
  if (routeLifecycle.isSupportCard(entity.cardId)) {
    const reqMag = priorsOf(entity.cardId)?.requiresMagnetic;
    const hasMagOrMech = !reqMag
      || (stateV5.hand || []).some(h => h.keywords?.magnetic)
      || (stateV5.board || []).some(u => u !== entity && (u.tribes?.includes('MECH') || u.tribes?.includes('ALL')));
    if (hasMagOrMech) {
      const supBonus = (entity.tier >= 4 ? 2.1 : 1.35) * stageScale;
      return { bonus: supBonus, tag: `「${active.route.name}」体系组件` };
    }
  }
  if (tactic?.cyclePolicy?.fuelKind && routeTactics.hasActiveEngine(stateV5.ctx, tactic)) {
    if (routeTactics.matchesFuelKind(entity.raw, entity.cardDef, stateV5.brain, tactic.cyclePolicy.fuelKind)) {
      return { bonus: 1.75 * stageScale, tag: `「${active.route.name}」循环燃料` };
    }
  }
  if (entity.isMinion && active.route.primaryTribe) {
    const matchesTribe = entity.tribes.includes(active.route.primaryTribe)
      || (active.route.primaryTribe === 'ABERRATION' && entity.tribes.includes('ALL'));
    if (matchesTribe && entity.tier >= 3) {
      return { bonus: 0.55 * stageScale, tag: `契合「${active.route.name}」种族` };
    }
  }
  return { bonus: 0, tag: null };
}

function scoreMinionDeploymentValue(entity, stateV5, routeLifecycle) {
  const body = combatBodyScore(entity, stateV5);
  const util = taxonomyClauseUtility(entity, stateV5, routeLifecycle);
  if (lowValueDrMultiplier(entity, stateV5, routeLifecycle)) util.scaling *= 0.25;
  const align = routeCardAlignment(entity, stateV5, routeLifecycle);
  const tierQuality = (entity.tier - 1) * (stateV5.round <= 4 ? 0.25 : 0.38);
  const bcMult = stateV5.activeModifiers?.multipliers?.battlecry || 1;
  const brannFuelBonus = entity.keywords?.battlecry && bcMult >= 2 && (util.economy + util.immediate > 0)
    ? 0.75 * Math.min(2, bcMult - 1)
    : 0;
  // 第一性原理：任意卡牌与当前体系的边际闭环增量、对手针对牌、实机名次先验（不依赖教程名单）。
  const graph = stateV5.synergyGraph;
  const synergy = graph ? marginalSynergyDelta(entity, stateV5, graph, { onBoard: entity.zone === 'board' }) : 0;
  const counter = counterTechBonus(entity, stateV5, stateV5.opponentProfile);
  const prior = empiricalPriorAdjustment(entity, stateV5, { firestone: false });
  // 巨型对手：针对牌获得加成并免除后期低本惩罚。
  const giantCounter = stateV5.giantEnemyThreat && isGiantCounter(entity);
  const giantBonus = giantCounter
    ? Math.min(5.2, 2.4 + stateV5.maxObservedEnemyStat / Math.max(150, stateV5.myMaxUnitStat || 150))
    : 0;
  // Penalize buying fresh Tier-1/2 non-core bodies past Round 5 unless completing a triple
  const lateLowTierPenalty = stateV5.round >= 6 && entity.tier <= 2 && align.bonus <= 0 && !entity.completesTriple && !giantCounter && synergy < 1.2
    ? -1.25
    : 0;
  const arbitrageAdj = purchaseArbitrageAdjustment(entity, stateV5);
  return {
    total: body + util.immediate + util.scaling + util.economy + align.bonus + tierQuality + brannFuelBonus + lateLowTierPenalty + giantBonus
      + synergy * 0.9 + counter + prior + arbitrageAdj,
    alignTag: align.tag || (synergy >= 1.2 ? '涌现协同核心' : null),
    synergy,
  };
}

// Freeze preserves an observed offer only if the next recruit can use it.
function evaluateEndOfTurnFreeze(stateV5, legalActions, routeLifecycle, purchaseValueScope) {
  const freezeAct = legalActions.freeze;
  const { brain, ctx, bgState } = stateV5;
  if (!freezeAct || brain.turnMemo?.froze) return null;

  const handFull = stateV5.hand.length >= stateV5.handMax;
  const offers = stateV5.shop.filter(offer => offer.isMinion || offer.isSpell).map(offer => ({
    offer,
    cost: brain.buyCost(bgState, { entityId: offer.id }),
  })).filter(({ offer, cost }) => Number.isFinite(cost)
    && (cost > stateV5.gold || handFull && !legalActions.buys.some(action => action.entityId === offer.id)));
  let target;
  if (offers.length) {
    const tactic = routeLifecycle?.active?.route?.tactic;
    const shopGuard = tactic && routeTactics.shouldPreserveBuffedShop(ctx, tactic, id => brain.card(id));
    // Use the same known end-turn outcome for the wallet and capacity. A
    // random or incomplete outcome cannot invent a new card or hand slot.
    let endTurnState;
    try {
      require('../brain/board-value').evaluateBoardValue(ctx.board,
        { ...brain.evaluationContext(ctx), currentEndTurnOnly: true, forecastBudget: stateV5.generationBudget },
        { onKnownEndTurn: projected => { endTurnState = projected; } });
    } catch (error) {
      if (!(error instanceof require('../brain/decision-budget').ForecastBudgetExceeded)) throw error;
      return null;
    }
    const nextBudget = require('../brain/scheduled-trinket-income').nextRecruitBudget(ctx,
      { cardFor: id => brain.card(id), endTurnState });
    const nextGold = nextBudget.conditionalGold ?? nextBudget.gold;
    if (nextGold != null && offers.some(({ cost }) => cost <= nextGold)) {
      const opening = require('../brain/trinket-rule-value').nextRecruitHandCapacity(ctx, endTurnState);
      if (opening.available > 0) {
        const scope = purchaseValueScope ?? brain.purchaseValueScope(ctx);
        const ownedMinions = new Set([...stateV5.board, ...stateV5.hand]
          .filter(unit => unit.isMinion).map(unit => unit.baseId));
        target = offers.filter(({ cost }) => cost <= nextGold).map(({ offer, cost }) => {
          const assessment = brain.purchaseAssessment(offer.raw, ctx, cost, scope);
          const lowTierTripleAtHighTier = offer.tier === 1 && stateV5.tier >= 4;
          const triple = offer.completesTriple && stateV5.tier >= 3
            && (!lowTierTripleAtHighTier || assessment.worth && assessment.value >= 2.6);
          const addsCore = routeLifecycle?.isTrueCore(offer.cardId) && offer.tier >= 3
            && (!ownedMinions.has(offer.baseId) || (assessment.worth
              && (assessment.valueBeforeRoute ?? assessment.value) > 0));
          const planned = addsCore || shopGuard?.entityId === offer.id;
          const stealPair = priorsOf(offer.cardId)?.activateStealHighestAtk && stateV5.round <= 6
            && (offer.createsPair || offer.completesTriple);
          const buffedOffer = offer.isMinion && (offer.shopBuffTotal || 0) >= (stateV5.round <= 3 ? 10 : 16);
          const highTierPremium = stateV5.round >= 4 && offer.isMinion && offer.tier >= Math.max(4, stateV5.tier)
            && assessment.worth && assessment.value >= Math.max(2.6, 0.7 + 0.38 * stateV5.tier);
          const highValueSpell = stateV5.round >= 4 && offer.isSpell && assessment.worth && assessment.value >= 3.0;
          return {
            offer, cost, value: assessment.value,
            useful: Boolean(triple || planned || stealPair || buffedOffer || highTierPremium || highValueSpell),
          };
        }).filter(row => row.useful).sort((a, b) => b.value - a.value || a.cost - b.cost)[0];

        if (target) target.audit = {
          entityId: target.offer.id, cardId: target.offer.cardId, cost: target.cost,
          nextGold, nextBudget, nextHandSlots: opening.available,
          nextHandSlotsBeforeArrivals: opening.beforeArrivals,
        };
      }
    }
  }
  if (target && !stateV5.allShopFrozen && !target.offer.keywords.frozen) return {
    ...freezeAct, desiredFrozen: true, score: 0.65, retainedOffer: target.audit,
    reason: `冻结${target.offer.cardDef?.name || target.offer.cardId}，预计下回合有${target.audit.nextGold}金，可支付${target.cost}金`,
  };
  if (!target && stateV5.allShopFrozen && (handFull || !legalActions.buys.length)) return {
    ...freezeAct, desiredFrozen: false, score: 0.55,
    reason: '解冻商店，保留下回合自然刷新',
  };
  return null;
}

module.exports = {
  roundStatDivisor,
  isPureDrMultiplier,
  lowValueDrMultiplier,
  isGiantCounter,
  combatBodyScore,
  taxonomyClauseUtility,
  routeCardAlignment,
  scoreMinionDeploymentValue,
  evaluateEndOfTurnFreeze,
};
