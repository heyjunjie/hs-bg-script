'use strict';

/**
 * Core v5 — 黑暗之赐（黑暗发现）与悖论随从专属策略模块
 *
 * 从编译期先验表读取全部 47 种黑暗之赐及附魔/悖论形态语义（零卡号硬编码）：
 *   1. 生命周期修正：挂载回合引擎/孵化/复制/进击产牌的战吼怪不再被当成一次性残骸误卖；
 *   2. 隐藏战力折算：开战翻倍/三倍/召唤复制/左吸攻/神明吸等倍率身材计入战力与卖位排序；
 *   3. 养核与保护：倍增/3层圣盾/孵化胚子优先吃永久法术与磁力，禁止作死献祭与误卖；
 *   4. 发现配对与站位：黑暗发现按载体×赐福协同估值，倾心于左贴最高攻右侧，进击产牌前置。
 */

const { priorsOf, darkGiftOf } = require('../data/empirical-priors');
const { BoardLifecycle } = require('../data/card-taxonomy-schema');
const { roundStatDivisor } = require('../brain/card-effect-value');

function enchCountdown(ench) {
  if (!ench) return null;
  for (const v of [ench.tagScriptDataNum1, ench.tags?.TAG_SCRIPT_DATA_NUM_1, ench.sourceTags?.TAG_SCRIPT_DATA_NUM_1]) {
    if (Number.isInteger(v)) return v;
  }
  return null;
}

function isIncubationFinished(ench) {
  if (!ench) return false;
  const cd = enchCountdown(ench);
  const txt = String(ench.tags?.CARDTEXT || ench.sourceTags?.CARDTEXT || ench.cardText || '');
  return (cd === 0 && Boolean(txt || ench.tags || ench.sourceTags)) || /已完成/.test(txt);
}

function resolveEntityDarkGifts(raw, cardId, bgState = null) {
  const byRoot = new Map();
  const pushSpec = (id, ench = null) => {
    const spec = darkGiftOf(id);
    if (!spec) return;
    const finished = spec.category === 'incubating_double' && isIncubationFinished(ench);
    const active = spec.category === 'spent_on_discover' || (spec.category === 'flat_stat' && !spec.hugeAtkBonus)
      ? false : !finished;
    const countdown = enchCountdown(ench);
    const prev = byRoot.get(spec.rootId);
    if (!prev || (!prev.hasEnch && ench)) {
      byRoot.set(spec.rootId, {
        ...spec,
        active,
        countdown,
        hasEnch: Boolean(ench),
        ...(finished ? { overridesSpentLifecycle: false, keepBonus: 0, buffPriority: 0, statMult: null } : {}),
      });
    }
  };

  for (const ench of raw?.enchantments || []) {
    pushSpec(ench?.cardId, ench);
  }
  if (raw?.darkGiftCardId) pushSpec(raw.darkGiftCardId);
  for (const gid of raw?.darkGift?.cardIds || []) pushSpec(gid);
  const giftEntId = raw?.tags?.DARK_GIFT_ENTITY;
  if (Number.isInteger(giftEntId) && giftEntId > 0 && bgState?.entities) {
    pushSpec(bgState.entities.get(giftEntId)?.cardId);
  }
  const paradox = priorsOf(cardId)?.paradoxGift;
  if (paradox && !byRoot.size) {
    byRoot.set('paradox', { ...paradox, rootId: 'paradox', active: true, countdown: null, hasEnch: false });
  }
  if (!byRoot.size && (raw?.tags?.HAS_DARK_GIFT === 1 || priorsOf(cardId)?.isParadox) && !raw?.spentDoubleVision) {
    byRoot.set('unknown', {
      rootId: 'unknown', category: 'observed_unknown_gift', overridesSpentLifecycle: true,
      keepBonus: 420, active: true, countdown: null, hasEnch: false,
    });
  }
  return [...byRoot.values()];
}

function carrierCompatible(spec, entity) {
  if (!spec || !entity) return false;
  switch (spec.carrierRequires) {
    case 'battlecry':
      return Boolean(entity.keywords?.battlecry);
    case 'deathrattle':
      return Boolean(entity.keywords?.deathrattle || entity.darkGifts?.some(g => g.grantsDeathrattle));
    case 'activate':
      return Boolean((entity.clauses || []).some(c => c.trigger === 'ON_ACTIVATE')
        || /<b>发动|\b发动（/.test(entity.text || ''));
    case 'spellcraft':
      return Boolean(entity.keywords?.spellcraft);
    case 'end_turn':
      return Boolean((entity.clauses || []).some(c => c.trigger === 'TURN_END') || /回合结束时/.test(entity.text || ''));
    default:
      return true;
  }
}

function applyDarkGiftEnrichment(entity, bgState = null) {
  if (!entity?.isMinion) {
    if (entity) entity.darkGifts = [];
    return entity;
  }
  const gifts = resolveEntityDarkGifts(entity.raw, entity.cardId, bgState);
  entity.darkGifts = gifts;
  if (!gifts.length) return entity;

  const kw = { ...(entity.keywords || {}) };
  let tribes = entity.tribes || [];
  for (const g of gifts) {
    if (g.grantsVenomous) kw.venomous = true;
    if (g.grantsDivineShield) kw.divineShield = true;
    if (g.grantsWindfury) kw.windfury = true;
    if (g.grantsReborn) kw.reborn = true;
    if (g.grantsStealth) kw.stealth = true;
    if (g.grantsDeathrattle) kw.deathrattle = true;
    if (g.grantsAllTribes && !tribes.includes('ALL')) tribes = [...tribes, 'ALL'];
  }
  entity.keywords = kw;
  entity.tribes = tribes;

  const upgradesLifecycle = gifts.some(g => g.active !== false && g.overridesSpentLifecycle && carrierCompatible(g, entity));
  if (upgradesLifecycle && (!entity.boardLifecycle || entity.boardLifecycle === BoardLifecycle.SPENT_ONCE_PLAYED
    || entity.boardLifecycle === BoardLifecycle.PASSIVE_CARRIER)) {
    entity.boardLifecycle = BoardLifecycle.CONTINUOUS_ENGINE;
  }
  return entity;
}

function activeDarkGifts(entity) {
  return (entity?.darkGifts || []).filter(g => g.active !== false && carrierCompatible(g, entity));
}

function isProtectedDarkGiftUnit(entity, state = {}) {
  if (!entity?.isMinion) return false;
  const active = activeDarkGifts(entity).filter(g => g.overridesSpentLifecycle);
  if (!active.length) return false;
  if (state?.round >= 11 && state?.acuteLethal) {
    const hasHighCombat = active.some(g => g.category !== 'combat_generator' && g.category !== 'observed_unknown_gift');
    if (!hasHighCombat && (entity.statSum || 0) < state.round * 2.2) return false;
  }
  return true;
}

function darkGiftKeepWeight(entity, state = {}) {
  if (!isProtectedDarkGiftUnit(entity, state)) return 0;
  let best = 0;
  for (const g of activeDarkGifts(entity)) {
    let w = g.keepBonus || 0;
    if ((g.category === 'incubating_double' || g.periodicCopy) && g.countdown === 1) w += 180;
    if (w > best) best = w;
  }
  return best;
}

function darkGiftSellPenalty(entity, state = {}) {
  const kw = darkGiftKeepWeight(entity, state);
  if (kw <= 0) return 0;
  return kw >= 780 ? 3.0 : kw >= 600 ? 2.4 : 1.7;
}

function darkGiftEffectiveBodyBonus(entity, state = {}) {
  const active = activeDarkGifts(entity);
  if (!active.length || !entity?.isMinion) return 0;
  const div = roundStatDivisor(state.round || 5);
  let bonus = 0;
  for (const g of active) {
    if (g.statMult) {
      const m = g.statMult;
      const atkExtra = Math.max(0, (m.atk || 1) * (1 + (m.clone || 0)) - 1) * (entity.atk || 0);
      const hpExtra = Math.max(0, (m.hp || 1) * (1 + (m.clone || 0)) - 1) * (entity.effectiveHp || 0);
      bonus += (atkExtra + hpExtra) * 0.65 / div;
    } else if (g.category === 'left_atk_copy') {
      const maxOtherAtk = (state.board || [])
        .filter(u => u !== entity && u.id !== entity.id)
        .reduce((m, u) => Math.max(m, u.atk || 0), 0);
      bonus += Math.min(2.8, maxOtherAtk * 0.7 / div);
    } else if (g.category === 'deity_stat_copy') {
      const deityAtk = Number(state.ctx?.deity?.attack || state.snap?.me?.deity?.attack || 0);
      const deityHp = Number(state.ctx?.deity?.health || state.snap?.me?.deity?.health || 0);
      bonus += Math.min(3.5, (deityAtk + deityHp) * 0.65 / div);
    }
    if (g.multiShield) bonus += 1.35;
    if (g.immuneAttack) bonus += 1.25;
    if (g.hugeAtkBonus && state.foundationBuild !== 260747) bonus += 2.2;
  }
  return Math.min(6.5, bonus);
}

function darkGiftBuffTargetBonus(entity, isMagnetic = false) {
  let best = 0;
  for (const g of activeDarkGifts(entity)) {
    let b = g.buffPriority || 0;
    if (isMagnetic && (g.combatPermRetain || g.grantsMagneticFeed || g.statMult)) b += 2.0;
    if (b > best) best = b;
  }
  return best;
}

function darkGiftDiscoverChoiceBonus(entity, raw, stateV5, combatBodyScore) {
  if (raw?.fixedStatGift) {
    const preview = raw.fixedStatGiftPreview;
    if (!preview?.printedBody || preview.body[0] !== entity.atk || preview.body[1] !== entity.hp)
      return { bonus: 0, reason: null, fixedStats: true };
    const [attack, health] = preview.fixedStats;
    const projected = { ...entity, atk: entity.atk + attack, hp: entity.hp + health,
      effectiveHp: entity.effectiveHp + health, statSum: entity.statSum + attack + health };
    return { bonus: combatBodyScore(projected, stateV5) - combatBodyScore(entity, stateV5),
      reason: '按当前候选尚未展示的黑暗之赐身材估值', fixedStats: true };
  }
  const gifts = resolveEntityDarkGifts(raw, entity?.cardId, stateV5?.bgState);
  if (!gifts.length) return { bonus: 0, reason: null };
  let bonus = 0;
  let reason = null;
  const owned = stateV5?.ownedCopiesByBase?.get(entity?.baseId) || 0;
  for (const g of gifts) {
    if (!carrierCompatible(g, entity)) continue;
    let delta = 0;
    if (g.extraCopy && owned >= 1 && !entity.isGolden) {
      delta = 4.2;
      reason = '黑暗之赐复制直接凑成三连';
    } else if (g.makesGolden) {
      delta = entity?.roles?.includes('ENGINE') || entity?.tier >= 4 ? 3.2 : 1.6;
    } else if (g.category === 'turn_engine' || g.category === 'activate_doubler') {
      delta = 2.6;
      reason = '黑暗之赐激活高频引擎配合';
    } else if (g.category === 'combat_stat_mult') {
      delta = (g.buffPriority || 3) * 0.38;
      reason = '黑暗之赐战斗倍率成长胚子';
    } else if (g.category === 'incubating_double') {
      delta = (stateV5?.effectiveHealth || 30) >= 18 ? 2.4 : 0.9;
    } else if (g.grantsVenomous) {
      delta = (stateV5?.acuteLethal || stateV5?.giantEnemyThreat) ? 3.6 : 2.1;
      reason = '黑暗之赐直补烈毒战力';
    } else if (g.category === 'super_keyword' || g.category === 'play_scaler' || g.category === 'history_scaler') {
      delta = 1.65;
    } else if (g.category === 'combat_generator' || g.category === 'left_atk_copy' || g.category === 'deity_stat_copy') {
      delta = 1.45;
    }
    if (delta > bonus) bonus = delta;
  }
  return { bonus: Number(bonus.toFixed(3)), reason };
}

function darkGiftPlayPosition(entity, board = []) {
  const n = board.length;
  if (!n || !entity?.isMinion) return null;
  const active = activeDarkGifts(entity);
  if (!active.length) return null;

  if (active.some(g => g.position === 'right_of_max_atk')) {
    let bestIdx = 0;
    for (let i = 1; i < n; i += 1) {
      if ((board[i]?.atk || 0) > (board[bestIdx]?.atk || 0)) bestIdx = i;
    }
    return bestIdx + 1;
  }
  if (active.some(g => g.position === 'front_rally')) {
    return board[0]?.keywords?.cleave && n > 1 ? 1 : 0;
  }
  if (active.some(g => g.position === 'backline')) {
    return n;
  }
  return null;
}

function darkGiftActionBonus(input, entity, state) {
  if (!input || !state) return 0;
  if (input.kind === 'darkGift') {
    const cost = input.goldCost ?? 0;
    if (cost === 0) return 1.4;
    const hasSpace = (state.hand?.length || 0) <= (state.handMax || 10) - 2;
    const shopHasCore = (state.shop || []).some(o => o.completesTriple || state.routeLifecycle?.isTrueCore?.(o.cardId));
    if (hasSpace && !shopHasCore && (state.gold || 0) >= cost + 3) return 0.45;
    return 0;
  }
  if (input.kind === 'activate' && entity?.darkGifts?.some(g => g.active !== false && g.category === 'activate_doubler')) {
    return 0.85;
  }
  return 0;
}

module.exports = {
  resolveEntityDarkGifts,
  applyDarkGiftEnrichment,
  isProtectedDarkGiftUnit,
  darkGiftKeepWeight,
  darkGiftSellPenalty,
  darkGiftEffectiveBodyBonus,
  darkGiftBuffTargetBonus,
  darkGiftDiscoverChoiceBonus,
  darkGiftPlayPosition,
  darkGiftActionBonus,
};
