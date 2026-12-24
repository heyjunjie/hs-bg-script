'use strict';

/**
 * Core v5 — 第一性原理回合套利、出牌顺序与反空转守卫
 *
 * 规则全部基于全卡池语义先验与实时经济/身材状态驱动，不出现任何卡号字面量。
 * 覆盖四类核心机制：
 *   1. 零费资源与发现先行（铸币/零费抉择/零费弃牌技能优先于花钱搜买）；
 *   2. 按实际出手比较金币到账与弃牌收益，路线标签不另加金币上限分；
 *   3. 机动位电表套利（买-拍-卖净损<=1金且产牌/触发协同，及幼龙卖出回1金腾位）；
 *   4. 反无意义倒卖空转（禁止后期买1-2本白板同回合贱卖，或同回合卖后原价买回）。
 */

const { priorsOf } = require('../data/empirical-priors');
const { BoardLifecycle } = require('../data/card-taxonomy-schema');
const { roundStatDivisor } = require('../brain/card-effect-value');
const { observedBodyValue } = require('../brain/board-value');
const { isProtectedDarkGiftUnit, darkGiftActionBonus } = require('./dark-gift-strategy');

function isTrinketAnchoredMinion(entity, state = {}) {
  if (!entity?.isMinion || !entity?.baseId) return false;
  const trinkets = state?.trinkets || state?.ctx?.trinkets || [];
  if (priorsOf(entity.cardId)?.damageRewinder && (state?.board || []).some(u => u !== entity
    && priorsOf(u.cardId)?.damageRewinder && (u.tier || 1) > (entity.tier || 1))) return false;
  const anchored = trinkets.some(tr => priorsOf(tr?.cardId)?.anchoredMinions?.includes(entity.baseId));
  if (!anchored) return false;
  const boardCopies = (state?.board || []).filter(u => (u.baseId || String(u.cardId || '').replace(/_G$/, '')) === entity.baseId).length;
  return boardCopies <= 1;
}

function isDisposableCycleUnit(entity, state = {}) {
  if (!entity?.isMinion || isTrinketAnchoredMinion(entity, state) || isProtectedDarkGiftUnit(entity, state)) return false;
  const priors = priorsOf(entity.cardId);
  if (!priors) return false;
  const round = state.round || 5;
  const boardFull = (state.board?.length || 0) >= (state.boardMax || 7);
  if (priors.sellScaler) {
    // 卖牌全体叠加层数随从（如元素投球手、卖出永久加法术怪）：只要在场即应卖出兑现成长并回1金
    return (entity.statSum || 0) < roundStatDivisor(round) * 3.0;
  }
  if (priors.whelpToken) {
    // 已结算战吼的多彩幼龙是典型“吃特效后卖1金腾格”机动燃料；除非场不满且身材极高。
    return boardFull || (entity.statSum || 0) < roundStatDivisor(round) * 2.4;
  }
  if (priors.fullGoldRebate) {
    const cond = !/输掉/.test(String(entity.text || '')) || state.previousCombat?.actual === 'lost' || state.ctx?.survivalRisk?.previousLost === true;
    if (cond && (entity.statSum || 0) < roundStatDivisor(round) * 2.2) return true;
  }
  if (priors.cycleArbitrage && entity.boardLifecycle === BoardLifecycle.SPENT_ONCE_PLAYED) {
    const hasActiveEngine = (state.activeModifiers?.multipliers?.battlecry || 1) >= 2
      || (state.synergyGraph?.flux?.spell_cast || 0) >= 0.6
      || (state.synergyGraph?.flux?.battlecry_cycle || 0) >= 0.6
      || (state.synergyGraph?.flux?.economy || 0) >= 0.6;
    if ((entity.statSum || 0) < round * 3.5 && (boardFull || hasActiveEngine)) return true;
  }
  return false;
}

function soldCopyThisTurn(state, baseId) {
  if (!baseId) return null;
  const records = state?.brain?.turnMemo?.soldRecords;
  if (!records?.size) return null;
  const boardIds = new Set((state.board || []).map(u => u.id));
  for (const [entId, sold] of records) {
    if ((sold?.baseId ?? sold) === baseId && !boardIds.has(entId)) return sold;
  }
  return null;
}

function soldSameBaseThisTurn(state, baseId) {
  return soldCopyThisTurn(state, baseId) !== null;
}

function repurchasePenalty(state, step) {
  if (step.completesTriple || step.expectedTriple || step.tripleExpected) return 0;
  const sold = soldCopyThisTurn(state, step.cardId?.replace(/_G$/, ''));
  if (!sold) return 0;
  const offer = state.shop?.find(unit => unit.id === step.entityId);
  if (!offer || sold.cardId !== offer.cardId || offer.keywords?.battlecry || offer.keywords?.chooseOne) return -2.6;
  const context = { cards: state.brain.cards, playerId: state.ctx?.playerId, boardSize: state.board.length,
    opponentThreat: state.ctx?.opponentThreat };
  const before = observedBodyValue(sold.raw, context), after = observedBodyValue(offer.raw, context);
  return -2.6 - (before != null && after != null ? Math.max(0, before - after) : 0);
}

function zeroCostActionBonus(input, entity, state) {
  if (!input || !state) return 0;
  const priors = priorsOf(entity?.cardId || input.cardId);
  const cost = input.goldCost ?? 0;

  if (input.kind === 'play' && cost === 0 && entity?.isSpell) {
    // The typed discard action prices any bound capacity gain. A card name or
    // a tagged board engine alone does not justify penalizing this legal cast.
    if (priors?.discardPayoff) return 0;
    const text = String(entity.text || '');
    if (!/造成\d+点伤害/.test(text)) {
      return 0.85; // 零费发现、铸币、免费资源优先前置执行
    }
  }

  if (input.kind === 'activate') {
    const dgActBonus = darkGiftActionBonus(input, entity, state);
    if (cost === 0 && priors?.discardActivator) {
      const gemSup = (state.synergyGraph?.supply?.blood_gem || 0) + (state.synergyGraph?.payoff?.blood_gem || 0);
      if (priors.consumes?.includes('blood_gem') || gemSup > 0 || (state.hand || []).some(h => h.isSpell && !h.keywords?.chooseOne && !priorsOf(h.cardId)?.discardPayoff)) {
        return 1.15 + dgActBonus;
      }
    }
    if (priors?.whelpGenerator) {
      const canCycle = (state.board?.length || 0) < (state.boardMax || 7)
        || (state.board || []).some(u => isDisposableCycleUnit(u, state));
      if (canCycle && (state.hand?.length || 0) < (state.handMax || 10)) {
        return 0.65 + dgActBonus; // 产幼龙 -> 拍幼龙触发战吼/龙体系 -> 卖幼龙回1金折价补偿
      }
    }
    return dgActBonus;
  }

  return darkGiftActionBonus(input, entity, state);
}

function purchaseArbitrageAdjustment(entity, state) {
  if (!entity || !state) return 0;
  const priors = priorsOf(entity.cardId);
  let adj = 0;
  if (entity.zone === 'shop' || entity.zone === 'choice') {
    if (missingRequiredTribeSupport(entity, state.board, state.hand)) {
      adj -= 2.8;
    }
    if (soldSameBaseThisTurn(state, entity.baseId) && !entity.completesTriple && (entity.shopBuffTotal || 0) < 8) {
      adj -= 2.8;
    }
    if (entity.zone === 'shop' && entity.isMinion && state.round >= 7 && entity.tier <= 2
      && !entity.completesTriple && !priors?.cycleArbitrage && !priors?.discardActivator && (entity.shopBuffTotal || 0) < 8) {
      adj -= 1.25;
    }
    const hasSpendEngine = (state.board || []).some(u => priorsOf(u.cardId)?.goldSpendEngine);
    if (hasSpendEngine && priors?.fullGoldRebate) {
      const cond = !/输掉/.test(String(entity.text || '')) || state.previousCombat?.actual === 'lost' || state.ctx?.survivalRisk?.previousLost === true;
      if (cond) adj += 1.45; // 零损刷花钱计数/海盗触发：买3卖3白嫖触发与叠层
    }
    if (priors?.sellScaler && !entity.requiredTribes?.length) {
      adj += 0.65;
    }
    if (priors?.freeRefreshBattlecry && !entity.completesTriple) {
      const bcMult = state.activeModifiers?.multipliers?.battlecry || 1;
      const elemFlux = state.synergyGraph?.flux?.economy || 0;
      const hasBoardRoom = (state.board?.length || 0) < (state.boardMax || 7);
      if (!hasBoardRoom && bcMult < 2 && elemFlux < 1.2 && (state.gold || 0) < 6) {
        adj -= 1.8; // 满场低金无战吼翻倍时，花3金买免费刷新战吼再卖格位纯属负收益凑钱空转
      }
    }
    const spellHost = u => priorsOf(u.cardId)?.spellTriggerHost;
    const doubler = u => priorsOf(u.cardId)?.doubleTargetSpell;
    const ownedAll = [...(state.board || []), ...(state.hand || [])];
    if (priors?.multiSpellGenerator >= 2 && (ownedAll.some(spellHost) || ownedAll.some(doubler)
      || (state.synergyGraph?.payoff?.spell_cast || 0) >= 1.0)) {
      adj += ownedAll.some(spellHost) && ownedAll.some(doubler) ? 2.2 : 1.4;
    }
    if (priors?.doubleTargetSpell && ((state.board || []).some(spellHost)
      || (state.hand || []).filter(h => h.isSpell).length >= 2)) adj += 1.35;
    if (priors?.winBetEconomy >= 3) {
      const bodySum = (state.board || []).reduce((s, u) => s + (u.statSum || 0), 0);
      if ((state.effectiveHealth || state.rawHealth || 0) >= 22 && (state.previousCombat?.actual === 'won' || bodySum >= (state.round || 1) * 16)) adj += 1.25;
      else if (state.lowHpNoClimb) adj -= 0.8;
    }
    if (priors?.activateStealHighestAtk && (state.round || 1) <= 6) {
      adj += entity.completesTriple ? 1.8 : entity.createsPair ? 1.15 : 0.65;
    }
    if (priors?.cycleArbitrage) {
      const flux = state.synergyGraph?.flux || {};
      const activeLoop = (state.activeModifiers?.multipliers?.battlecry || 1) >= 2
        || hasSpendEngine
        || (flux.spell_cast || 0) >= 0.75 || (flux.battlecry_cycle || 0) >= 0.75 || (flux.economy || 0) >= 0.75;
      const hasCycleRoom = (state.board?.length || 0) < (state.boardMax || 7)
        || (state.board || []).some(u => isDisposableCycleUnit(u, state));
      if (activeLoop && hasCycleRoom) adj += 0.95;
    }
  }
  return adj;
}

function lineChurnPenalty(state, node) {
  const steps = node?.steps;
  if (!Array.isArray(steps) || !steps.length) return 0;
  const boughtInLine = new Map();
  const boughtTriples = new Set();
  const memoBought = state?.brain?.turnMemo?.boughtEntityIds;
  const flux = state?.synergyGraph?.flux || {};
  const hasApmRebate = (state?.activeModifiers?.multipliers?.battlecry || 1) >= 2
    || (flux.economy || 0) >= 1.25 || (flux.spell_cast || 0) >= 1.25
    || ((flux.self_damage || 0) >= 0.65 && (state?.board || []).some(u => priorsOf(u.cardId)?.damageRewinder))
    || (flux.discard || 0) >= 0.75
    || (state?.board || []).filter(u => priorsOf(u.cardId)?.discardActivator).length >= 2;

  let penalty = 0;
  for (const step of steps) {
    if (step.kind === 'buy' && step.entityId != null) {
      boughtInLine.set(step.entityId, step.goldCost ?? state.buyCost ?? 3);
      if (step.completesTriple || step.expectedTriple) boughtTriples.add(step.entityId);
      penalty += repurchasePenalty(state, step);
    } else if (step.kind === 'sell' && step.entityId != null) {
      const sameTurnBuy = boughtInLine.has(step.entityId) || memoBought?.has(step.entityId);
      if (!sameTurnBuy || step.gainGold > (boughtInLine.get(step.entityId) ?? state.buyCost ?? 3)) continue;
      const priors = priorsOf(step.cardId);
      if (priors?.freeRefreshBattlecry) {
        const allowRefreshChurn = ((state?.activeModifiers?.multipliers?.battlecry || 1) >= 2 || (flux.spell_cast || 0) >= 1.25)
          && (state?.gold || 0) >= 6;
        if (!allowRefreshChurn) {
          penalty -= 3.2;
          continue;
        }
      }
      const boardFull = (state?.board?.length || 0) >= (state?.boardMax || 7);
      if (priors?.cycleArbitrage || priors?.whelpToken || boughtTriples.has(step.entityId) || hasApmRebate
        || (priors?.discardActivator && boardFull)) continue;
      penalty -= 3.2;
    }
  }
  return penalty + earlyUnderfilledSellPenalty(state, node);
}

function earlyUnderfilledSellPenalty(state, node) {
  const steps = node?.steps;
  if ((state?.round || 1) > 6 || (state?.board?.length || 0) >= (state?.boardMax || 7)) return 0;
  if (steps?.[0]?.kind !== 'sell') return 0;
  const sold = (state.board || []).find(u => u.id === steps[0].entityId);
  const sp = priorsOf(sold?.cardId || steps[0].cardId);
  if (!sold || isDisposableCycleUnit(sold, state) || sp?.sellScaler || sp?.fullGoldRebate) return 0;
  if (sold.clauses?.some(c => c.op === 'ON_SELL' || c.op === 'ACQUIRE_CARD') || sp?.whelpToken || sp?.cycleArbitrage) return 0;
  if (steps[0].scoutSaleEffect || require('../brain/scout-sale-effect').supportsProspectiveSale(sold.cardId)) return 0;
  const isMinionStep = s => {
    const id = s.cardId ? String(s.cardId).replace(/_G$/, '') : '';
    const ent = (state.hand || []).find(h => h.id === s.entityId) || (state.shop || []).find(sh => sh.id === s.entityId);
    return ent ? Boolean(ent.isMinion) : compiledTax.entries?.[id]?.cardType === 'MINION';
  };
  if (steps.some(s => s.kind === 'techUp' || ((s.kind === 'buy' || s.kind === 'play') && isMinionStep(s)))) return 0;
  return -2.4;
}

const staticRaces = require('../data/current-static-races');
const compiledTax = require('../data/card-taxonomy-compiled.json');

function unitTribesFast(u) {
  const out = new Set();
  for (const r of u?.tribes || []) {
    const s = String(r).trim().toUpperCase();
    out.add(s === 'MECHANICAL' ? 'MECH' : s === 'PIG' ? 'QUILBOAR' : s);
  }
  const entry = u?.cardId ? compiledTax.entries?.[String(u.cardId).replace(/_G$/, '')] || compiledTax.entries?.[u.cardId] : null;
  for (const r of entry?.races || []) {
    const n = staticRaces.normalize(r);
    if (n) out.add(n === 'MECHANICAL' ? 'MECH' : n);
  }
  for (const raw of [u?.tags?.CARDRACE, u?.tags?.CARDRACE2, u?.race]) {
    if (raw == null) continue;
    const n = staticRaces.normalize(raw);
    if (n) out.add(n === 'MECHANICAL' ? 'MECH' : n);
  }
  return out;
}

function hasMagneticSupport(unit, board = [], hand = []) {
  const id = unit?.id ?? unit?.entityId;
  for (const m of [...board, ...hand]) {
    const mid = m?.id ?? m?.entityId;
    if (mid != null && mid === id) continue;
    if (m?.keywords?.magnetic || m?.tags?.MODULAR || m?.tags?.MAGNETIC) return true;
    const tribes = unitTribesFast(m);
    if (tribes.has('MECH') || tribes.has('ALL')) return true;
  }
  return false;
}

function isProtectedTribalCore(u, state = {}) {
  if (!u?.isMinion || (u.tier || 1) < 5) return false;
  const p = priorsOf(u.cardId);
  const coreLifecycle = u.boardLifecycle === BoardLifecycle.CONTINUOUS_ENGINE
    || u.boardLifecycle === BoardLifecycle.MULTIPLIER
    || u.boardLifecycle === BoardLifecycle.DEATHRATTLE_SCALER;
  const coreRole = Array.isArray(u.roles) && u.roles.some(r => r === 'ENGINE' || r === 'MULTIPLIER');
  if (!coreLifecycle && !coreRole && !((p?.scalingPower || 0) >= 0.75)) return false;
  const owned = unitTribesFast(u);
  for (const req of p?.requiredTribes || []) owned.add(String(req).toUpperCase());
  owned.delete('ALL');
  if (!owned.size) return false;
  let allies = 0;
  for (const other of state?.board || []) {
    if (!other || (other.id ?? other.entityId) === (u.id ?? u.entityId)) continue;
    const ot = unitTribesFast(other);
    if (ot.has('ALL') || [...owned].some(t => ot.has(t))) allies++;
  }
  return allies >= 2;
}

function paidLowTierActivatePenalty(action, entity, state) {
  if (action?.kind !== 'activate' || (action.goldCost || 0) < 1) return 0;
  if ((entity?.tier || 1) > 2) return 0;
  if ((state?.round || 1) < 7 && (state?.tier || 1) < 4) return 0;
  const priors = priorsOf(entity?.cardId);
  if (priors?.activateStealHighestAtk || priors?.activateStatSet || priors?.activateNextBuyAbsorb
    || priors?.activateShopBuff || priors?.activateTargetedSpellGen) return 0;
  if ((entity?.clauses || []).some(c => c.op === 'ACQUIRE_CARD' || c.op === 'ECONOMY')) return 0;
  return -1.15;
}

function bigBodySacrificePenalty(removed, keptRawBoard, state) {
  if (!removed?.length) return 0;
  const maxRootStat = Math.max(0, ...(state?.board || []).map(u => u.statSum || 0));
  if (maxRootStat < 40) return 0;
  const keptIds = new Set((keptRawBoard || []).map(e => e.id));
  const keptWeakOther = (state?.board || []).filter(u => keptIds.has(u.id)).some(other =>
    !(other.keywords?.venomous || other.keywords?.poisonous)
    && !state.routeLifecycle?.isTrueCore?.(other.cardId)
    && !state.synergyGraph?.isEmergentCore?.(other)
    && !isTrinketAnchoredMinion(other, state)
    && !isProtectedTribalCore(other, state)
    && !isProtectedDarkGiftUnit(other, state));
  if (!keptWeakOther) return 0;
  let penalty = 0;
  for (const u of removed) {
    const mergedTriple = (keptRawBoard || []).some(e => String(e.cardId || '').replace(/_G$/, '') === u.baseId);
    if (mergedTriple || isDisposableCycleUnit(u, state)) continue;
    if ((u.statSum || 0) < 40 || (u.statSum || 0) < maxRootStat * 0.72) continue;
    const keptWeaker = (state?.board || []).some(other => keptIds.has(other.id)
      && (other.statSum || 0) <= (u.statSum || 0) * 0.45
      && !(other.keywords?.venomous || other.keywords?.poisonous)
      && !state.routeLifecycle?.isTrueCore?.(other.cardId)
      && !state.synergyGraph?.isEmergentCore?.(other)
      && !isTrinketAnchoredMinion(other, state)
      && !isProtectedTribalCore(other, state)
      && !isProtectedDarkGiftUnit(other, state));
    if (keptWeaker) penalty += 2.6;
  }
  return Math.min(4.0, penalty);
}

const FRIENDLY_TRIBE_TEXT_RULES = [
  [/友方的?龙/, 'DRAGON'],
  [/友方的?亡灵/, 'UNDEAD'],
  [/友方的?海盗/, 'PIRATE'],
  [/友方的?野兽/, 'BEAST'],
  [/友方的?鱼人/, 'MURLOC'],
  [/友方的?恶魔/, 'DEMON'],
  [/友方的?机械/, 'MECH'],
  [/友方的?元素/, 'ELEMENTAL'],
  [/友方的?纳迦/, 'NAGA'],
  [/友方的?野猪人/, 'QUILBOAR'],
];

function missingRequiredTribeSupport(entity, board = [], hand = []) {
  if (!entity?.isMinion || unitTribesFast(entity).size > 0) return false;
  const text = String(entity.text || entity.raw?.tags?.CARDTEXT || '');
  if (!text) return false;
  const required = [];
  for (const [re, tribe] of FRIENDLY_TRIBE_TEXT_RULES) {
    if (re.test(text)) required.push(tribe);
  }
  if (!required.length) return false;
  const selfId = entity.id ?? entity.entityId;
  for (const other of [...(board || []), ...(hand || [])]) {
    if (!other) continue;
    const oid = other.id ?? other.entityId;
    if (selfId != null && oid != null && oid === selfId) continue;
    const ot = unitTribesFast(other);
    if (ot.has('ALL') || required.some(t => ot.has(t))) return false;
  }
  return true;
}

function tribeDilutionPenalty(added, nodeBoard, state) {
  if (!added?.length || (state?.round || 1) < 6 || (state?.board?.length || 0) < 2) return 0;
  const rl = state?.routeLifecycle;
  const route = rl?.active?.route;
  const primary = route?.primaryTribe ? String(route.primaryTribe).toUpperCase() : null;
  if (primary === 'ABERRATION' || /混搭|光牙|喝茶|畸变/.test(String(route?.name || ''))) return 0;

  const rootTribes = new Set();
  for (const u of state?.board || []) {
    for (const t of unitTribesFast(u)) if (t !== 'ALL') rootTribes.add(t);
  }
  const afterTribes = new Set();
  for (const e of nodeBoard || []) {
    for (const t of unitTribesFast(e)) if (t !== 'ALL') afterTribes.add(t);
  }
  let penalty = 0;
  const routeLocked = rl?.stage === 'committed' || rl?.stage === 'direction';
  for (const u of added) {
    if (!u?.isMinion || u.completesTriple || u.keywords?.venomous || u.keywords?.poisonous) continue;
    if (rl?.isTrueCore?.(u.cardId) || rl?.isSupportCard?.(u.cardId)) continue;
    if (missingRequiredTribeSupport(u, nodeBoard, state?.hand)) {
      penalty += 1.6;
      continue;
    }
    if (afterTribes.size < 2) continue;
    const tribes = unitTribesFast(u);
    if (!tribes.size || tribes.has('ALL')) continue;
    if (routeLocked && primary && !tribes.has(primary)) {
      penalty += (rl.stage === 'committed' ? 1.15 : 0.65) + ((u.tier || 1) <= 3 ? 0.35 : 0);
    }
    if (afterTribes.size >= 3 && [...tribes].every(t => !rootTribes.has(t))) {
      penalty += 0.85;
    }
  }
  return Number(Math.min(2.6, penalty).toFixed(3));
}

module.exports = {
  isTrinketAnchoredMinion,
  hasMagneticSupport,
  isProtectedTribalCore,
  isDisposableCycleUnit,
  soldSameBaseThisTurn,
  zeroCostActionBonus,
  paidLowTierActivatePenalty,
  bigBodySacrificePenalty,
  missingRequiredTribeSupport,
  tribeDilutionPenalty,
  purchaseArbitrageAdjustment,
  lineChurnPenalty,
};
