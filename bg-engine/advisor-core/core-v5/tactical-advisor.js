'use strict';

/**
 * Core v5 — 实机复盘战术顾问
 *
 * 把 557 局复盘提炼的铁律写成纯函数：对手阵容画像与针对牌加分、
 * 满场后期滞留残骸的腾位拖累、实机名次先验。全部由语义/关键词驱动，无卡号。
 */

const { priorsOf } = require('../data/empirical-priors');
const { SEASON_15_BUILD } = require('../data/season-card-data');
const { BoardLifecycle, Role } = require('../data/card-taxonomy-schema');
const { isTrinketAnchoredMinion } = require('./turn-arbitrage');
const { isProtectedDarkGiftUnit } = require('./dark-gift-strategy');

const flag = (m, name) => Boolean(m?.[name] || m?.keywords?.[name.toUpperCase()] || m?.tags?.[name.toUpperCase()]
  || m?.keywords?.[name]);
const shielded = m => Boolean(m?.divineShield || m?.keywords?.DIVINE_SHIELD || m?.tags?.DIVINE_SHIELD);
const rebornTaunt = m => Boolean((m?.reborn || m?.keywords?.REBORN || m?.tags?.REBORN) && (m?.taunt || m?.keywords?.TAUNT));

function analyzeOpponentLobby(state) {
  const opponents = state.snap?.opponents || [];
  let shieldWall = false;
  let tokenSwarm = false;
  let hasCleave = false;
  let alive = 0;
  for (const opp of opponents) {
    if (opp?.alive === false || (Number.isFinite(opp?.health) && opp.health <= 0)) continue;
    alive += 1;
    const board = opp?.lastBoard?.board || [];
    if (board.filter(shielded).length >= 3 || board.filter(rebornTaunt).length >= 2) shieldWall = true;
    if (board.length >= 6 && board.filter(m => flag(m, 'deathrattle') || flag(m, 'reborn')).length >= 4) tokenSwarm = true;
    if (board.some(m => flag(m, 'cleave') || /相邻/.test(String(m?.text || '')))) hasCleave = true;
  }
  return {
    giantBoss: Boolean(state.giantEnemyThreat),
    shieldRebornWall: shieldWall,
    tokenSwarm,
    hasCleave,
    aliveOpponents: alive,
    finalDuelCapMode: (alive > 0 && alive <= 2) || state.round >= 13 || Boolean(state.acuteLethal),
  };
}

/** 针对牌加分（-1.5 ~ 3.5）。巨型对手的剧毒类加成由 unit-scorer 既有逻辑承担，这里不重复。 */
function counterTechBonus(entity, state, opp) {
  if (!entity?.isMinion && !entity?.isSpell) return 0;
  const kw = entity.keywords || {};
  const priors = priorsOf(entity.cardId);
  const dynamic = priors?.dynamicModel;
  let bonus = 0;
  if (opp?.giantBoss && dynamic === 'enemy_hp_set_one') bonus += 1.8;
  if ((opp?.giantBoss || (opp?.finalDuelCapMode && state.acuteLethal))
    && (kw.venomous || kw.poisonous || dynamic === 'slayer_scam' || dynamic === 'venom_spread')) {
    bonus += state.acuteLethal ? 2.2 : 1.5;
  }
  if (opp?.shieldRebornWall) {
    if (dynamic === 'anti_reborn_taunt') bonus += 2.0;
    if (kw.cleave) bonus += 1.2;
    if (kw.windfury) bonus += 0.6;
    if (kw.venomous || kw.poisonous) bonus += 1.0;
  }
  if (opp?.tokenSwarm) {
    if (kw.cleave) bonus += 1.4;
    if (priors?.consumes?.includes('avenge')) bonus += 0.8;
  }
  if (opp?.finalDuelCapMode) {
    if (kw.divineShield) bonus += 0.5;
    if (kw.reborn) bonus += 0.5;
    if (entity.roles?.includes(Role.ECONOMY) && !entity.roles.includes(Role.ENGINE)) bonus -= 0.7;
  }
  return Number(Math.max(-1.5, Math.min(3.5, bonus)).toFixed(3));
}

/**
 * 后期滞留残骸的腾位拖累（0.6 ~ 1.8）。头号败因：崩盘局终局场上仍挂着一次性战吼白板。
 * 受保护核心与身材足够的随从不会被判为残骸。
 */
function staleSlotDrag(entity, state, isProtected = false) {
  if (!entity?.isMinion || isProtected || isTrinketAnchoredMinion(entity, state)
    || isProtectedDarkGiftUnit(entity, state)) return 0;
  const priors = priorsOf(entity.cardId);
  const kw = entity.keywords || {};
  if (kw.venomous || kw.poisonous || ['slayer_scam', 'enemy_hp_set_one', 'anti_reborn_taunt'].includes(priors?.dynamicModel)) {
    return 0;
  }
  if (priors?.whelpToken && (entity.statSum || 0) < (state.round || 5) * 4.5) {
    return 1.35; // 多彩幼龙落地吃过战吼即成为高优腾格回1金机动燃料
  }
  const r = state.round || 1;
  if (r < 6) return 0;
  const tier = entity.tier || 1;
  const hasKeyword = kw.divineShield || kw.reborn || kw.venomous || kw.poisonous || kw.windfury || kw.taunt || kw.cleave;
  if (r >= 11 && state.acuteLethal && !hasKeyword && (priors?.produces || []).includes('hand_buff')) {
    const hasPuller = (state.board || []).some(u => priorsOf(u.cardId)?.dynamicModel === 'summon_from_hand');
    if (!hasPuller) return 0.9;
  }
  const undeadSupported = entity.tribes?.includes('UNDEAD') && kw.reborn && (state.board || []).some(u => u !== entity
    && (u.tier || 1) >= 4 && u.tribes?.includes('UNDEAD') && (u.roles?.includes(Role.ENGINE) || u.roles?.includes(Role.MULTIPLIER)));
  if (undeadSupported) return 0;

  if (r >= 10 && (state.tier || 1) >= 5 && !hasKeyword && priors?.activateStealHighestAtk
    && (Number(entity.hp ?? entity.health) || 0) <= 18) return 1.2;
  const rawTarget = r === 6 ? r * 4.0 : r <= 8 ? r * 5.2 : r * 6.8;
  const vanillaLowPenalty = r >= 8 && tier <= 2 && !hasKeyword
    && !entity.roles?.includes(Role.ENGINE) && !entity.roles?.includes(Role.MULTIPLIER) ? 1.35 : 1;
  const target = (kw.divineShield || kw.cleave) ? rawTarget * 0.72 : rawTarget * vanillaLowPenalty;
  const stats = entity.statSum || 0;
  if (stats >= target) return 0;

  const isSpent = entity.boardLifecycle === BoardLifecycle.SPENT_ONCE_PLAYED;
  const isStaleLowTier = tier <= 2 && ((state.tier || 1) >= 3 || r >= 6);
  const isLaggingMidTier = r >= 9 && (state.tier || 1) >= 5 && tier === 3
    && !entity.roles?.includes(Role.MULTIPLIER) && stats < r * 4.5;
  if (!isSpent && !isStaleLowTier && !isLaggingMidTier) return 0;

  const deficitRatio = Math.max(0, (target - stats) / Math.max(1, target));
  const roundUrgency = r >= 9 && tier <= 2 ? 0.55 : r >= 7 && tier <= 2 ? 0.3 : 0;
  return Number(Math.min(2.4, 0.75 + deficitRatio * 1.35 + roundUrgency).toFixed(3));
}

/** 赛季 15 的卡池和模拟器都已更新，历史名次和 1.1.773 的偏差只适用于旧基础。 */
function empiricalPriorAdjustment(entity, state, { firestone = true } = {}) {
  const priors = state.foundationBuild === SEASON_15_BUILD ? null : priorsOf(entity?.cardId);
  let value = (priors?.emp || 0) * 0.45 + (priors?.sim || 0);
  if (firestone) {
    const impact = state.brain?.stats?.cardImpact?.(entity?.cardId, state.round);
    if (Number.isFinite(impact)) value += impact * 0.35;
  }
  return Number(Math.max(-0.5, Math.min(0.7, value)).toFixed(3));
}

module.exports = { analyzeOpponentLobby, counterTechBonus, staleSlotDrag, empiricalPriorAdjustment };
