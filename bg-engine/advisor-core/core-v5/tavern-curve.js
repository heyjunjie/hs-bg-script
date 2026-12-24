'use strict';

/**
 * Core v5 — Layer 3: First-Principles Tavern Upgrade Governor
 *
 * Replaces the legacy 576-line, 32-boolean-veto `upgrade-choice.js` with a fast,
 * deterministic O(1) analytical curve evaluator that:
 *   1. Never vetoes upgrades due to search timeouts or low-tier freeze traps;
 *   2. Enforces a hard <= 20 HP survival floor (`lowHpTechUp === 0`);
 *   3. Drives standard & route-unlocked climbs (`T2@R2, T3@R4-5, T4@R6-7, T5@R8-9, T6@R10+`).
 */

const { boardPower, openingCombatFloor } = require('../brain/placement-value');

function wantsCurrentShop(routeLifecycle, round) {
  return routeLifecycle?.routeSaturated || (round < 12 && routeLifecycle?.preferCurrentShop);
}

function curveScheduleTier(round, maxTier = 6, routeLifecycle = null, currentTier = 1) {
  let scheduled = 1;
  if (round >= 2) scheduled = 2;
  if (round >= 4) scheduled = 3;
  if (round >= 6) scheduled = 4;
  if (round >= 8) scheduled = 5;
  if (round >= 10) scheduled = 6;
  if (round >= 13 && maxTier >= 7) scheduled = 7;

  if (wantsCurrentShop(routeLifecycle, round) && currentTier >= 5 && round < 12) {
    scheduled = Math.min(scheduled, currentTier);
  } else if (routeLifecycle?.targetTier && round >= 6 && routeLifecycle.stage !== 'committed') {
    // When still hunting core engines at higher tiers, keep curve pressure toward targetTier
    scheduled = Math.max(scheduled, Math.min(routeLifecycle.targetTier, round >= 8 ? 5 : 4));
  }
  return Math.min(maxTier, scheduled);
}

function hasBlockingHighTierShopLock(stateV5, legalActions, routeLifecycle, leftoverGold, gap = 1) {
  // NEVER let Tier 1 or Tier 2 cards delay climbing out of Tier 1/2/3!
  if (stateV5.tier <= 2) return null;
  const minCoreTierToBlock = gap >= 2 ? 5 : 4;

  for (const buy of legalActions.buys || []) {
    const offer = buy.entity;
    if (!offer || buy.goldCost <= leftoverGold) continue; // still affordable after upgrading!

    // 1. True endgame Core Engine already sitting in shop right now
    if (routeLifecycle?.isTrueCore?.(offer.cardId) && offer.tier >= minCoreTierToBlock) {
      return {
        defer: true,
        cardId: offer.cardId,
        reason: `酒馆已出现核心引擎，先保留${buy.goldCost}金购入核心再评估升本`,
      };
    }
    // 1b. 非教程的高协同涌现引擎同样值得保留金币
    if (stateV5.synergyGraph && offer.tier >= minCoreTierToBlock
      && require('./synergy-graph').marginalSynergyDelta(offer, stateV5, stateV5.synergyGraph) >= 2.2) {
      return {
        defer: true,
        cardId: offer.cardId,
        reason: `酒馆已出现与当前体系高度协同的引擎，先保留${buy.goldCost}金购入再评估升本`,
      };
    }
    // 2. Completable Triple on Tier >= 3 (discovers Tier 4/5/6 immediately!)
    if (offer.completesTriple && stateV5.tier >= 3 && offer.tier >= (gap >= 2 ? 3 : 2)) {
      return {
        defer: true,
        cardId: offer.cardId,
        reason: `酒馆存在可立即合成的高本三连，先完成三连对子兑现发现奖励`,
      };
    }
  }
  return null;
}

function evaluateCurveUpgrade(stateV5, legalActions, routeLifecycle, combatFloor = openingCombatFloor(stateV5)) {
  const { observedBodyValue } = require('../brain/board-value');
  const { combatPresence } = require('../brain/deployment-opportunity');
  return evaluateCurveWithMeasurements(stateV5, legalActions, routeLifecycle, combatFloor, { observedBodyValue, combatPresence });
}

// The same upgrade policy also accepts a board measurement limited to plain minions.
function evaluateCurveWithMeasurements(stateV5, legalActions, routeLifecycle, combatFloor, { observedBodyValue, combatPresence }) {
  const targetTier = curveScheduleTier(stateV5.round, stateV5.maxTier, routeLifecycle, stateV5.tier);
  const gap = Math.max(0, targetTier - stateV5.tier);
  const techAction = legalActions.techUp;

  const no = (reason, extra = {}) => ({
    eligible: false,
    selected: 'stay',
    upgradeFirst: false,
    upgradeAfterFreeActions: false,
    targetTier,
    gap,
    reason,
    scores: {
      upgrade: null,
      stay: 0,
      curveTarget: targetTier,
      tierDebt: gap,
      ...extra,
    },
  });

  if (!techAction || stateV5.tier >= stateV5.maxTier || !Number.isFinite(stateV5.upgradeCost)) {
    return no('当前不可升本或已达最高酒馆等级');
  }
  if (stateV5.gold < stateV5.upgradeCost) {
    return no(`当前金币(${stateV5.gold})不足以支付升本费用(${stateV5.upgradeCost})`);
  }

  const timeOk = stateV5.timeAssumed || stateV5.remainingMs >= techAction.durationMs + 600;
  if (!timeOk) {
    return no('招募剩余时间不足以安全执行升本');
  }

  const cost = stateV5.upgradeCost;
  const leftover = Number.isFinite(stateV5.upgradeGoldAfter)
    ? stateV5.upgradeGoldAfter
    : Math.max(0, stateV5.gold - cost);

  if (cost === 0 || (Number.isFinite(stateV5.upgradeRefund) && stateV5.upgradeRefund >= cost)) {
    return {
      eligible: true,
      selected: 'upgrade',
      upgradeFirst: true,
      upgradeAfterFreeActions: false,
      targetTier,
      gap,
      reason: cost === 0
        ? `升本费用为0金，无损提升至${stateV5.tier + 1}本解锁更高牌池`
        : `升本花费${cost}金并立即返还${stateV5.upgradeRefund}金（升后${leftover}金），无损直上${stateV5.tier + 1}本`,
      scores: { upgrade: 5.2, stay: 0, curveTarget: targetTier, tierDebt: gap, freeUpgradeKnown: true },
    };
  }

  if (stateV5.lowHpNoClimb || (stateV5.prioritizeCurrentCombat && cost > 1)
    || (stateV5.cautionHealth && (leftover < stateV5.buyCost || gap < 1))) {
    return no(`有效生命${stateV5.effectiveHealth}，升本后余${leftover}金，按这一轮能兑现的战力比较`, {
      survivalHold: true,
    });
  }

  // Check if there is a 0-cost minion in hand that should hit an open board slot first
  const hasFreeHandMinionDeploy = stateV5.board.length < stateV5.boardMax
    && (legalActions.plays || []).some(p => p.goldCost === 0 && p.entity?.isMinion && !p.entity?.keywords?.battlecry);

  // 1-Gold cheap upgrade at healthy HP
  if (cost <= 1 && stateV5.round >= 2) {
    return {
      eligible: true,
      selected: 'upgrade',
      upgradeFirst: !hasFreeHandMinionDeploy,
      upgradeAfterFreeActions: hasFreeHandMinionDeploy,
      targetTier,
      gap,
      reason: `升本仅需${cost}金，果断升至${stateV5.tier + 1}本提升后续全部刷新与发现质量`,
      scores: { upgrade: 4.2, stay: 0.5, curveTarget: targetTier, tierDebt: gap, cheapUpgradeKnown: true },
    };
  }

  // Severe Curve Debt (gap >= 2, e.g. Tier 2 on R6+, Tier 3 on R8+, Tier 4 on R10+):
  // Mandatory immediate catch-up when HP > 20!
  if (gap >= 2) {
    const shopLock = hasBlockingHighTierShopLock(stateV5, legalActions, routeLifecycle, leftover, gap);
    if (shopLock?.defer) {
      return no(shopLock.reason, { deferredForCoreOrTriple: true });
    }
    return {
      eligible: true,
      selected: 'upgrade',
      upgradeFirst: !hasFreeHandMinionDeploy,
      upgradeAfterFreeActions: hasFreeHandMinionDeploy,
      targetTier,
      gap,
      reason: `当前${stateV5.tier}本落后标准节奏${gap}级（目标${targetTier}本），健康血量(${stateV5.effectiveHealth})下立即追本解锁核心池`,
      scores: { upgrade: 5.0 + gap, stay: 1.0, curveTarget: targetTier, tierDebt: gap, catchupBudgetKnown: true },
    };
  }

  // Standard On-Curve Climb (gap === 1)
  if (gap === 1) {
    // Round 2 (1 -> 2, 4g) or Round 3 (1 -> 2, 5g)
    if (stateV5.tier === 1 && stateV5.round >= 2) {
      return {
        eligible: true,
        selected: 'upgrade',
        upgradeFirst: true,
        upgradeAfterFreeActions: false,
        targetTier,
        gap,
        reason: `第${stateV5.round}回合标准节奏升2本（余${leftover}金），脱离1本低效池`,
        scores: { upgrade: 3.4, stay: 1.2, curveTarget: targetTier, tierDebt: gap },
      };
    }

    // Round 4 vs Round 5 (2 -> 3)
    if (stateV5.tier === 2) {
      const earlyThinBoard = stateV5.round === 4 && stateV5.board.length <= 3;
      const damagedThinBoard = stateV5.round === 5 && stateV5.recentDamage >= 5
        && combatPresence(stateV5.ctx.board, stateV5.ctx.hand).count <= stateV5.boardMax - 2;
      const hasOpeningBoard = combatFloor != null && boardPower(stateV5.ctx.board) >= combatFloor;
      if ((earlyThinBoard || damagedThinBoard) && !hasOpeningBoard) {
        const buys = (legalActions.buys || []).filter(buy => buy.entity?.isMinion);
        let providers = buys;
        if (damagedThinBoard || stateV5.board.length === 3) {
          const hasAffordableFollowUp = [...(legalActions.plays || []), ...(legalActions.buys || [])]
            .some(action => action.entity?.isMinion && !action.magneticOnly && action.goldCost <= leftover);
          const context = { cards: stateV5.brain?.cards, playerId: stateV5.ctx?.playerId, boardSize: stateV5.board.length };
          const current = stateV5.board.map(unit => observedBodyValue(unit.raw, context));
          const median = current.every(Number.isFinite) ? current.sort((a, b) => a - b)[Math.floor(current.length / 2)] : null;
          providers = hasAffordableFollowUp || median == null ? []
            : buys.filter(buy => !buy.healthCost && observedBodyValue(buy.entity.raw, context) > median);
        }
        const [first, second] = providers.map(buy => buy.goldCost).sort((a, b) => a - b);
        const twoAffordable = second != null && first + second <= stateV5.gold;
        const hasDeployableMinion = (legalActions.plays || []).some(action => action.entity?.isMinion
          && !action.magneticOnly && action.goldCost <= leftover);
        const onlyTwoBodies = stateV5.board.length <= 2 && first != null && leftover === 0 && !hasDeployableMinion;
        if ((twoAffordable || onlyTwoBodies) && leftover < first) {
          const reason = damagedThinBoard || stateV5.board.length === 3 ? '商店有两个当前战力更高的随从'
            : `场上只有${stateV5.board.length}个随从`;
          return no(`第${stateV5.round}回合${reason}，升本后余${leftover}金买不到随从，先补场再升3本`, { prioritizeShopDeployment: true });
        }
      }
      return {
        eligible: true,
        selected: 'upgrade',
        upgradeFirst: !hasFreeHandMinionDeploy,
        upgradeAfterFreeActions: hasFreeHandMinionDeploy,
        targetTier,
        gap,
        reason: `第${stateV5.round}回合按曲线升3本（余${leftover}金），拒绝停留在2本刷低星牌`,
        scores: { upgrade: stateV5.round >= 5 ? 5.1 : 3.8, stay: 1.4, curveTarget: targetTier, tierDebt: gap },
      };
    }

    // Tier 3 -> 4 (R6-R7), Tier 4 -> 5 (R8-R9), Tier 5 -> 6 (R10+)
    const shopLock = hasBlockingHighTierShopLock(stateV5, legalActions, routeLifecycle, leftover);
    if (shopLock?.defer) {
      return no(shopLock.reason, { deferredForCoreOrTriple: true });
    }

    if (stateV5.tier >= 4 && routeLifecycle?.targetTier <= stateV5.tier
      && stateV5.recentDamage >= 7 && leftover < stateV5.buyCost && legalActions.buys?.length) {
      return no(`核心已在${stateV5.tier}本可找，上轮承伤${stateV5.recentDamage}，升本后余${leftover}金，先比较本轮补强路线`, {
        cautionStabilize: true,
      });
    }

    if (leftover < stateV5.buyCost && stateV5.board.length < 6 && stateV5.recentDamage >= 7) {
      const immediateBuys = (legalActions.buys || []).filter(b => b.entity?.isMinion
        && b.entity.tier >= stateV5.tier);
      const goldBuys = immediateBuys.filter(b => !b.entity.completesTriple && !b.healthCost);
      const prices = [...new Map(goldBuys.map(b => [b.entityId, b.goldCost])).values()].sort((a, b) => a - b);
      const presence = combatPresence(stateV5.ctx.board, stateV5.ctx.hand);
      const canFillTwoSlots = stateV5.boardMax - presence.count >= 2
        && prices.length >= 2 && leftover < prices[0] && prices[0] + prices[1] <= stateV5.gold;
      if (immediateBuys.length && (stateV5.effectiveHealth <= 24 || canFillTwoSlots)) {
        return no(`上轮承伤${stateV5.recentDamage}且场上只有${stateV5.board.length}个随从，升本后余${leftover}金买不到随从，先补场`, {
          cautionStabilize: true,
          prioritizeShopDeployment: canFillTwoSlots,
        });
      }
    }

    // Route-saturated hold at Tier 5
    if (stateV5.tier >= 5 && wantsCurrentShop(routeLifecycle, stateV5.round) && cost >= 7) {
      return no(`当前${stateV5.tier}本可继续补强路线，升本需${cost}金，优先保留刷新和买牌预算`, {
        routeSaturatedHold: true,
      });
    }

    const routeTargetNote = routeLifecycle?.commitment?.name && routeLifecycle.targetTier > stateV5.tier
      ? `奔向「${routeLifecycle.commitment.name}」${routeLifecycle.targetTier}本核心池`
      : `推进至${stateV5.tier + 1}本高阶卡池`;
    return {
      eligible: true,
      selected: 'upgrade',
      upgradeFirst: !hasFreeHandMinionDeploy,
      upgradeAfterFreeActions: hasFreeHandMinionDeploy,
      targetTier,
      gap,
      reason: `第${stateV5.round}回合节奏升${stateV5.tier + 1}本（余${leftover}金），${routeTargetNote}`,
      scores: { upgrade: 3.5, stay: 1.5, curveTarget: targetTier, tierDebt: gap, catchupBudgetKnown: true },
    };
  }

  // Ahead-of-Curve Opportunistic Fast Tech (gap === 0):
  // When very healthy (>= 31 HP), board >= 6, route wants higher tier, and we still keep >= 3g or shop has no core
  const wantsHigherTier = (routeLifecycle?.targetTier || 5) > stateV5.tier;
  const shopHasCore = (legalActions.buys || []).some(b =>
    b.entity && (routeLifecycle?.isTrueCore?.(b.entity.cardId) || (b.entity.completesTriple && stateV5.tier >= 3)),
  );
  if (
    gap === 0
    && wantsHigherTier
    && !shopHasCore
    && stateV5.effectiveHealth >= 31
    && stateV5.board.length >= 6
    && leftover >= stateV5.buyCost
  ) {
    return {
      eligible: true,
      selected: 'upgrade',
      upgradeFirst: false,
      upgradeAfterFreeActions: true,
      targetTier: stateV5.tier + 1,
      gap: 0,
      reason: `血量健康(${stateV5.effectiveHealth})且余金充足(升本后余${leftover}金)，提前跳${stateV5.tier + 1}本抢搜核心`,
      scores: { upgrade: 2.9, stay: 1.6, curveTarget: targetTier, tierDebt: 0 },
    };
  }

  return no(`当前${stateV5.tier}本已对齐第${stateV5.round}回合节奏曲线（目标${targetTier}本），优先兑现本层阵容战力`);
}

module.exports = {
  curveScheduleTier,
  evaluateCurveUpgrade,
  evaluateCurveWithMeasurements,
};
