'use strict';

/**
 * Core v5 — 通用回合时序与跨流派联动引擎（零卡号硬编码）
 *
 * 从 138 局前三名实机与全卡池规则文本提炼的通用顺序约束：
 *   1. 引擎/倍增器先于燃料（先下倍增/监听引擎再打战吼、法术、鱼人、自伤）；
 *   2. 永久增幅器先于载体法术/宝石（先提法术/宝石永久面板再放增益）；
 *   3. 先养店再吞店 & 护店禁刷（酒馆已被养大且有吞店手段时严禁付费刷新）；
 *   4. 技能联动顺序（磁力双倍先开再贴、吸收下次买先开再买、无目标禁空按）；
 *   5. 塑造法术最强词条优先（保护每回合首张永久锁定）& 回合末弃法术保留。
 */

const { priorsOf } = require('../data/empirical-priors');
const { Role } = require('../data/card-taxonomy-schema');
const routeTactics = require('../brain/route-tactics');

function hasDisposableBoardSlot(state) {
  if ((state.board?.length || 0) < (state.boardMax || 7)) return true;
  return (state.board || []).some(u => {
    const p = priorsOf(u.cardId);
    return Boolean(p?.whelpToken || p?.sellScaler);
  });
}

function overlaps(a = [], b = []) {
  return a.some(x => b.includes(x));
}

function isUsefulEngineOnHand(unit, state) {
  if (!unit?.isMinion) return false;
  const p = priorsOf(unit.cardId);
  if (!p) return false;
  if (p.sellScaler && !p.spellStatScaler) return false;
  return Boolean(unit.roles?.includes(Role.ENGINE) || unit.roles?.includes(Role.MULTIPLIER) || p.amplifies?.length);
}

function spellBuffPayloadScore(entity, priors) {
  if (!entity?.isSpell) return 0;
  let s = (entity.atk || 0) + (entity.hp || 0);
  if (priors?.consumes?.includes('divine_shield') || entity.keywords?.divineShield) s += 12;
  if (priors?.consumes?.includes('deathrattle_summon') || entity.keywords?.reborn) s += 8;
  return s + (entity.tier || 1) * 2;
}

function isUnusedActivateOnBoard(boardUnit, state) {
  const key = `${state.turn}:${boardUnit.id}`;
  if (state.brain?.activationBlocked?.has(key)) return false;
  return (state.brain?.activationAttempts?.get(key) || 0) === 0;
}

function sequencingOrderAdjustment(input, entity, state, routeLifecycle = null) {
  if (!input || !state) return 0;
  const priors = priorsOf(entity?.cardId || input.cardId);
  const tactic = routeLifecycle?.active?.route?.tactic || null;
  const hand = state.hand || [];
  const board = state.board || [];
  const shop = state.shop || [];
  const canDeployMore = hasDisposableBoardSlot(state);
  let adj = 0;

  if (input.kind === 'play' && entity) {
    // 1. Engine-Before-Fuel：手牌同时有本通道引擎/倍增器与同通道燃料时，先下引擎再打燃料
    if (canDeployMore) {
      if (isUsefulEngineOnHand(entity, state)) {
        const engCh = [...(priors?.consumes || []), ...(priors?.amplifies || [])];
        const hasMatchingFuel = hand.some(h => h.id !== entity.id && overlaps(priorsOf(h.cardId)?.produces, engCh));
        if (hasMatchingFuel) adj += 1.45;
      } else if (priors?.produces?.length) {
        const hasPendingEngine = hand.some(h => h.id !== entity.id && isUsefulEngineOnHand(h, state)
          && overlaps([...(priorsOf(h.cardId)?.consumes || []), ...(priorsOf(h.cardId)?.amplifies || [])], priors.produces));
        if (hasPendingEngine) adj -= 0.95;
      }
      if (tactic) {
        const deployPrio = routeTactics.deployOrderPriority(entity.raw, state.ctx, tactic);
        if (deployPrio > 0) adj += 0.9;
        else if (deployPrio < 0) adj -= 0.8;
      }
    }

    const isTargetedFriendlySpell = Boolean(entity.isSpell && !priors?.discardPayoff && !priors?.shopBuffer
      && /选择一个友方|使一个(友方)?随从|对一个友方|吞食酒馆/.test(String(entity.text || '')));
    if (priors?.doubleTargetSpell && entity.isMinion && canDeployMore
      && hand.some(h => h.id !== entity.id && h.isSpell && /友方|使一个.*随从|尖利箭矢|吞食/.test(String(h.text || '')))) {
      adj += 1.65;
    } else if ((isTargetedFriendlySpell || priors?.multiSpellGenerator) && canDeployMore
      && hand.some(h => h.id !== entity.id && h.isMinion && priorsOf(h.cardId)?.doubleTargetSpell)) {
      adj -= 1.25;
    }
    if (priors?.multiSpellGenerator && board.some(u => priorsOf(u.cardId)?.spellTriggerHost)
      && hand.length <= (state.handMax || 10) - 3) adj += 0.9;

    // 2. Scaler-Before-Payload：先下法术/宝石永久增幅器，再放法术/宝石
    const isBuffTavernSpell = entity.isSpell && /使.*获得\+|香蕉|苹果|戒指|法茶|乱炖/.test(String(entity.text || ''))
      && !priors?.discardPayoff && !priors?.shopBuffer;
    if (priors?.spellStatScaler && entity.isMinion) {
      if (hand.some(h => h.isSpell && /获得\+/.test(String(h.text || '')))) adj += 1.35;
    } else if (isBuffTavernSpell) {
      const pendingHandSpellScaler = hand.some(h => h.id !== entity.id && h.isMinion && priorsOf(h.cardId)?.spellStatScaler) && canDeployMore;
      const pendingBoardActivateScaler = board.some(u => priorsOf(u.cardId)?.spellStatScaler && priorsOf(u.cardId)?.discardActivator
        && isUnusedActivateOnBoard(u, state) && hand.length >= 2);
      if (pendingHandSpellScaler || pendingBoardActivateScaler) adj -= 0.85;
    }

    const gemPayload = entity.isSpell && /鲜血宝石/.test(String(entity.text || '')) && !priors?.gemQualityScaler;
    if (priors?.gemQualityScaler && hand.some(h => h.isSpell && /鲜血宝石/.test(String(h.text || '')))) {
      adj += 1.35;
    } else if (gemPayload && hand.some(h => h.id !== entity.id && priorsOf(h.cardId)?.gemQualityScaler) && canDeployMore) {
      adj -= 0.85;
    }

    // 3. 先养店再吞店
    if (tactic) {
      const cp = routeTactics.castOrderPriority(entity.raw, state.ctx, tactic, id => state.brain?.card?.(id));
      if (cp !== 0) adj += cp * 0.75;
    }
    const hasShopConsumerAvail = board.some(u => priorsOf(u.cardId)?.shopConsumer) || hand.some(h => priorsOf(h.cardId)?.shopConsumer);
    const hasShopBufferAvail = hand.some(h => h.id !== entity.id && priorsOf(h.cardId)?.shopBuffer)
      || board.some(u => priorsOf(u.cardId)?.activateShopBuff && isUnusedActivateOnBoard(u, state) && (state.gold ?? 0) >= 1);
    if (priors?.shopBuffer && hasShopConsumerAvail) adj += 1.6;
    if (priors?.shopConsumer && hasShopBufferAvail) adj -= 1.15;

    // 4. 无人机双倍磁力先行：先开无人机再贴磁力
    if (entity.keywords?.magnetic) {
      const droneReady = board.some(u => priorsOf(u.cardId)?.activateMagnetizeDoubler && isUnusedActivateOnBoard(u, state));
      if (droneReady && (state.gold ?? 0) >= 1) adj -= 1.35;
    }

    // 5. 熔岩潜伏者永久锁：手里有多张塑造法术时，优质词条/高身材先行，弱塑造垫后
    if (priors?.isSpellcraftSpell && board.some(u => priorsOf(u.cardId)?.spellcraftPermHost)) {
      const others = hand.filter(h => h.id !== entity.id && priorsOf(h.cardId)?.isSpellcraftSpell);
      if (others.length) {
        const myP = spellBuffPayloadScore(entity, priors);
        const maxOtherP = Math.max(...others.map(o => spellBuffPayloadScore(o, priorsOf(o.cardId))));
        if (myP > maxOtherP) adj += 1.15;
        else if (myP < maxOtherP) adj -= 0.95;
      }
    }

    // 6. 回合末弃法术引擎：保留低费普通法术喂克熙尔
    const hasEndDiscard = board.some(u => priorsOf(u.cardId)?.endTurnSpellDiscarder)
      || (tactic && routeTactics.shouldPreserveSpellForEndTurnDiscard(entity.raw, state.ctx, tactic, id => state.brain?.card?.(id)));
    if (entity.isSpell && !priors?.discardPayoff && !priors?.shopBuffer && (entity.cost ?? 2) <= 2 && hasEndDiscard) {
      const spellCount = hand.filter(h => h.isSpell).length;
      if (spellCount <= 3) adj -= 1.4;
    }
  }

  if (input.kind === 'activate' && priors) {
    if (priors.activateMagnetizeDoubler) {
      const hasMag = hand.some(h => h.keywords?.magnetic)
        || ((state.gold ?? 0) >= (state.buyCost ?? 3) + (input.goldCost ?? 1) && shop.some(s => s.keywords?.magnetic));
      adj += hasMag ? 3.2 : -2.6;
    }
    if (priors.activateNextBuyAbsorb) {
      const canBuy = (state.gold ?? 0) >= (state.buyCost ?? 3) + (input.goldCost ?? 1) && shop.some(s => s.isMinion);
      adj += canBuy ? 1.85 : -2.6;
    }
    if (priors.activateShopBuff) {
      const hasConsumer = board.some(u => priorsOf(u.cardId)?.shopConsumer) || hand.some(h => priorsOf(h.cardId)?.shopConsumer);
      if (shop.some(s => s.isMinion) && ((state.gold ?? 0) >= 4 || hasConsumer)) adj += 1.65;
    }
    if (priors.spellStatScaler && priors.discardActivator && (input.goldCost ?? 0) === 0 && hand.length >= 2) {
      adj += 1.8;
    }
    if (priors.discardActivator && !priors.spellStatScaler && (input.goldCost ?? 0) === 0
      && board.some(u => priorsOf(u.cardId)?.spellStatScaler && priorsOf(u.cardId)?.discardActivator
        && isUnusedActivateOnBoard(u, state))) adj -= 1.1;
  }

  if (input.kind === 'buy' && priors?.shopBuffer) {
    if (board.some(u => priorsOf(u.cardId)?.shopConsumer) || hand.some(h => priorsOf(h.cardId)?.shopConsumer)) {
      adj += 0.85;
    }
  }

  if (input.kind === 'refresh' && (input.goldCost ?? 0) > 0) {
    const hasConsumer = board.some(u => priorsOf(u.cardId)?.shopConsumer) || hand.some(h => priorsOf(h.cardId)?.shopConsumer);
    const maxShopBuff = Math.max(0, ...shop.map(s => s.shopBuffTotal || 0));
    const guidePreserve = tactic && routeTactics.shouldPreserveBuffedShop(state.ctx, tactic, id => state.brain?.card?.(id))?.preserve;
    if ((hasConsumer && maxShopBuff >= 10) || guidePreserve || state.brain?.turnMemo?.activatedShopBuffThisTurn) {
      adj -= 2.4; // 护店禁刷：严禁洗掉已养肥准备吞食/购买的酒馆
    }
  }

  return adj;
}

module.exports = {
  sequencingOrderAdjustment,
  spellBuffPayloadScore,
  hasDisposableBoardSlot,
};
