'use strict';

/**
 * Core v5 — 第一性原理涌现协同图
 *
 * 不依赖任何教程名单：把场上/手牌/饰品/英雄技能/任务奖励/畸变在 18 个因果通道上的
 * 供给（supply）、转化（payoff）与放大（amp）汇总成实时通量，找出当前局面真正的
 * 主导成长闭环，并给任意单卡计算“加入后闭环增量”。卡牌语义来自编译好的全卡池先验。
 */

const { priorsOf } = require('../data/empirical-priors');
const { Role } = require('../data/card-taxonomy-schema');

const ZONE_WEIGHT = Object.freeze({ board: 1, hand: 0.45, trinket: 1, heroPower: 0.9, reward: 1, anomaly: 0.8 });
const CHANNEL_LABEL = Object.freeze({
  spell_cast: '法术连放', spellcraft: '塑造法术', battlecry_cycle: '战吼循环', deathrattle_summon: '亡语铺场',
  end_turn: '回合末成长', shop_buff: '酒馆加成', blood_gem: '鲜血宝石', divine_shield: '圣盾进击', hand_buff: '手牌培养',
  magnetic: '磁力叠装', self_damage: '自伤收益', discard: '弃牌神明', economy: '经济滚雪球', deity_aberration: '神明畸变',
  shop_consume: '吞食酒馆', rally: '进击连锁', avenge: '复仇体系', menagerie: '多族混编',
});
const MULTIPLIER_CHANNEL = Object.freeze({
  battlecry: 'battlecry_cycle', deathrattle: 'deathrattle_summon', turn_end: 'end_turn',
  spell: 'spell_cast', rally: 'rally', avenge: 'avenge',
});

const isSilenced = e => Boolean(e?.raw?.tags?.SILENCED || e?.raw?.tags?.DORMANT || e?.tags?.SILENCED || e?.tags?.DORMANT);

function weightOf(entity, zone, round = 1) {
  const base = ZONE_WEIGHT[zone] ?? 0;
  const golden = entity?.isGolden ? 2 : 1;
  const tier = entity?.tier || 1;
  const tierScale = entity?.isMinion && tier >= 5 ? 1.15
    : (zone === 'board' && entity?.isMinion && tier <= 2 && round >= 7 ? 0.5 : 1);
  return base * golden * tierScale;
}

function contributionOf(entity, zone, round = 1) {
  const priors = priorsOf(entity?.cardId);
  if (!priors || isSilenced(entity)) return null;
  const weight = weightOf(entity, zone, round);
  if (!weight) return null;
  return {
    produces: priors.produces || [], consumes: priors.consumes || [], amplifies: priors.amplifies || [], weight,
  };
}

function tribeFactor(priors, state) {
  const required = priors?.requiredTribes;
  if (!required?.length) return 1;
  const owned = [...(state.board || []), ...(state.hand || [])].some(u => u.tribes?.some(t => required.includes(t) || t === 'ALL'));
  if (state.lobbyTribes?.length && !required.some(t => state.lobbyTribes.includes(t))) return owned ? 1 : 0.15;
  if (state.round >= 7 && (state.board?.length || 0) >= 5 && !owned) return 0.15;
  return 1;
}

function buildSynergyGraph(state) {
  const supply = Object.create(null);
  const payoff = Object.create(null);
  const ampRaw = Object.create(null);
  const bump = (map, ch, w) => { map[ch] = (map[ch] || 0) + w; };

  const zones = [
    ['board', state.board], ['hand', state.hand], ['trinket', state.trinkets], ['heroPower', state.heroPowers],
    ['reward', state.questRewardEntities], ['anomaly', state.anomalies],
  ];
  const owned = [];
  const round = state.round || 1;
  for (const [zone, list] of zones) {
    for (const entity of list || []) {
      const c = contributionOf(entity, zone, round);
      if (!c) continue;
      owned.push({ entity, zone, c });
      for (const ch of c.produces) bump(supply, ch, c.weight);
      for (const ch of c.consumes) bump(payoff, ch, c.weight);
      for (const ch of c.amplifies) bump(ampRaw, ch, c.weight);
    }
  }

  const multipliers = state.activeModifiers?.multipliers || {};
  const amp = Object.create(null);
  const flux = Object.create(null);
  const channels = new Set([...Object.keys(supply), ...Object.keys(payoff)]);
  for (const ch of channels) {
    const fromCards = 1 + 0.45 * Math.min(3, ampRaw[ch] || 0);
    const fromRule = Object.entries(MULTIPLIER_CHANNEL)
      .filter(([, mapped]) => mapped === ch).reduce((m, [key]) => Math.max(m, multipliers[key] || 1), 1);
    amp[ch] = Math.min(3, Math.max(fromCards, fromRule));
    flux[ch] = Math.min((supply[ch] || 0) + 0.35, payoff[ch] || 0) * amp[ch];
  }

  const ranked = [...channels].filter(ch => flux[ch] > 0.25).sort((a, b) => flux[b] - flux[a]);
  const dominant = ranked.slice(0, 2);
  const score = dominant.length
    ? Math.min(2.5, 0.55 * flux[dominant[0]] + (dominant[1] ? 0.3 * flux[dominant[1]] : 0))
    : 0;

  const coreBaseIds = new Set();
  let coreTierPeak = 0;
  for (const { entity, zone, c } of owned) {
    if (zone !== 'board' || !entity.isMinion) continue;
    const hits = dominant.some(ch => c.consumes.includes(ch) || c.amplifies.includes(ch));
    const tier = entity.tier || 1;
    const engine = round <= 5
      ? (entity.roles?.includes(Role.ENGINE) || entity.roles?.includes(Role.MULTIPLIER) || tier >= 4)
      : round <= 8
        ? (tier >= 4 || (tier === 3 && (entity.roles?.includes(Role.ENGINE) || entity.roles?.includes(Role.MULTIPLIER))))
        : (tier >= 4 || (tier === 3 && (entity.roles?.includes(Role.MULTIPLIER) || entity.isGolden)));
    if (hits && engine) {
      coreBaseIds.add(entity.baseId);
      coreTierPeak = Math.max(coreTierPeak, tier);
    }
  }
  const plan = score > 0 ? {
    score: Number(score.toFixed(4)),
    channels: dominant,
    title: `自主演化·${dominant.map(ch => CHANNEL_LABEL[ch] || ch).join('+')}`,
    targetTier: Math.max(4, Math.min(6, coreTierPeak || 4)),
    coreBaseIds,
  } : null;

  const graph = { supply, payoff, amp, flux, dominant, emergentPlan: plan, owned };
  graph.isEmergentFuel = entity => {
    const p = priorsOf(entity?.cardId);
    return Boolean(plan && p?.produces?.some(ch => plan.channels.includes(ch)));
  };
  graph.isEmergentCore = entity => Boolean(plan && coreBaseIds.has(entity?.baseId));
  return graph;
}

/** 单卡加入当前体系后的边际闭环增量（0 ~ 3.6）。onBoard 时扣掉自身已计入的贡献。 */
function marginalSynergyDelta(entity, state, graph, { onBoard = false } = {}) {
  const priors = priorsOf(entity?.cardId);
  if (!priors || !graph) return 0;
  const own = onBoard ? contributionOf(entity, 'board') : null;
  const owns = (list, ch) => (own && list.includes(ch) ? own.weight : 0);
  let gain = 0;
  for (const ch of priors.consumes || []) {
    const sup = Math.max(0, (graph.supply[ch] || 0) - owns(own?.produces || [], ch));
    gain += Math.min(1.8, sup) * 0.75 * Math.min(1.6, graph.amp[ch] || 1);
  }
  for (const ch of priors.produces || []) {
    const pay = Math.max(0, (graph.payoff[ch] || 0) - owns(own?.consumes || [], ch));
    gain += Math.min(1.8, pay) * 0.6;
  }
  for (const ch of priors.amplifies || []) {
    const sup = Math.max(0, (graph.supply[ch] || 0) - owns(own?.produces || [], ch));
    const pay = Math.max(0, (graph.payoff[ch] || 0) - owns(own?.consumes || [], ch));
    gain += Math.min(1.6, Math.min(sup, pay)) * 0.9;
  }
  const magFactor = priors.requiresMagnetic
    && !(state.hand || []).some(h => h.keywords?.magnetic)
    && !(state.board || []).some(u => u !== entity && (u.tribes?.includes('MECH') || u.tribes?.includes('ALL')))
    ? 0.15 : 1;
  gain *= tribeFactor(priors, state) * magFactor * (state.round >= 3 ? 1 : 0.6);
  return Number(Math.max(0, Math.min(3.6, gain)).toFixed(3));
}

/** 手牌成长/弃牌收益牌：体系内有培养或弃牌来源且身材尚小时宜留手，而不是裸拍占格。 */
function shouldHoldInHand(entity, state, graph) {
  const priors = priorsOf(entity?.cardId);
  if (!priors || !graph || entity?.zone !== 'hand') return false;
  const small = (entity.statSum || 0) < (state.round || 1) * 3.5;
  if (priors.dynamicModel === 'hand_grow') {
    const density = [...(state.board || []), ...(state.hand || [])]
      .filter(u => u !== entity && u.tribes?.some(t => entity.tribes?.includes(t))).length;
    return small && (graph.supply.hand_buff > 0.4 || density >= 2);
  }
  if (priors.dynamicModel === 'hand_combat_summon') {
    return (graph.supply.hand_buff || 0) > 0 || (state.board?.length || 0) >= 5;
  }
  if (priors.makeGoldenTargeter) {
    const eligible = u => !u.isGolden && (u.tier || 1) >= 3 && (u.tier || 1) <= (priors.makeGoldenMaxTier || 6)
      && (u.roles?.includes('ENGINE') || u.roles?.includes('MULTIPLIER') || priorsOf(u.cardId)?.spellTriggerHost
        || priorsOf(u.cardId)?.damageRewinder || priorsOf(u.cardId)?.spellStatScaler);
    return !(state.board || []).some(eligible);
  }
  if (priors.wildTripleTribe) {
    const tribe = priors.wildTripleTribe;
    const owned = [...(state.board || []), ...(state.hand || [])].filter(u => u !== entity && !u.isGolden
      && (u.tier || 1) >= 5 && (u.tribes?.includes(tribe) || u.tribes?.includes('ALL')));
    return (state.board?.length || 0) >= 6 && owned.length >= 1;
  }
  if (priors.discardPayoff) {
    const activeDiscard = (state.board || []).some(u => priorsOf(u.cardId)?.discardActivator);
    return activeDiscard || (graph.payoff.discard || 0) + (graph.supply.discard || 0) > 0;
  }
  return false;
}

module.exports = {
  CHANNEL_LABEL, buildSynergyGraph, marginalSynergyDelta, shouldHoldInHand, contributionOf, tribeFactor,
};
