'use strict';

/**
 * 33 套炉石盒子酒馆战棋流派编译战术表统一解析与原语查询器。
 *
 * 所有流派战术均声明在 `src/data/route-tactics-compiled.json` 中，
 * 本模块仅提供 O(1) 无副作用查询与实体匹配辅助，不在行为层硬编码具体流派分支。
 */

const compiled = require('../data/route-tactics-compiled.json');
const catalog = require('../data/local-battleground-guides.json');
const { normalize } = require('../data/current-static-races');

const GOLDEN_ALIASES = Object.assign(
  Object.create(null),
  catalog?.aliases || {},
  compiled?.goldenAliases || {},
);

const ROUTES_BY_ID = new Map();
const ROUTES_BY_NAME = new Map();
const ROUTE_LIST = Object.values(compiled?.routes || {});

for (const route of ROUTE_LIST) {
  if (route?.routeId) ROUTES_BY_ID.set(route.routeId, route);
  if (route?.name) ROUTES_BY_NAME.set(route.name, route);
}

/** 归一化卡牌 ID（去 `_G` 后缀并映射旧版金色 `TB_BaconUps_*`） */
function baseCardId(cardId) {
  if (!cardId) return '';
  const raw = String(cardId);
  const noGold = raw.endsWith('_G') ? raw.slice(0, -2) : raw;
  return GOLDEN_ALIASES[raw] || GOLDEN_ALIASES[noGold] || noGold;
}

function entityCardId(entityOrId) {
  if (!entityOrId) return '';
  return typeof entityOrId === 'string' ? entityOrId : (entityOrId.cardId || '');
}

function matchesCardId(entityOrId, idList) {
  if (!Array.isArray(idList) || !idList.length) return false;
  const cid = entityCardId(entityOrId);
  if (!cid) return false;
  const base = baseCardId(cid);
  for (let i = 0; i < idList.length; i++) {
    const target = idList[i];
    if (cid === target || base === baseCardId(target)) return true;
  }
  return false;
}

function isEntityActive(entity) {
  return !entity?.tags?.SILENCED && !entity?.tags?.DORMANT && !entity?.silenced && !entity?.dormant;
}

/** 根据 routeCommitment 对象、routeId 或中文流派名查找编译战术 */
function resolveRouteTactics(routeOrId) {
  if (!routeOrId) return null;
  if (typeof routeOrId === 'string') {
    return ROUTES_BY_ID.get(routeOrId) || ROUTES_BY_NAME.get(routeOrId) || null;
  }
  if (typeof routeOrId === 'object') {
    return (
      (routeOrId.routeId && ROUTES_BY_ID.get(routeOrId.routeId)) ||
      (routeOrId.id && ROUTES_BY_ID.get(routeOrId.id)) ||
      (routeOrId.name && ROUTES_BY_NAME.get(routeOrId.name)) ||
      null
    );
  }
  return null;
}

/** 从 Brain 实例或上下文安全读取当前流派编译战术（当关闭流派策略或未承诺时返回 null） */
function forBrain(brain, ctx = null) {
  if (!brain || brain.experiment?.archetypeStrategy === false) return null;
  return resolveRouteTactics(brain.routeCommitment || ctx?.routeCommitment || ctx?.route || null);
}

function entityRaces(entity, brain) {
  const cid = entityCardId(entity);
  if (!cid) return [];
  if (brain && typeof brain.races === 'function') {
    return (brain.races(cid) || []).map(normalize);
  }
  const t = entity?.tags || {};
  const list = [t.CARDRACE, t.CARDRACE2, t.race].filter(Boolean).map(normalize);
  if (t.BACON_SUBSET_DRAGON === 1 && !list.includes('DRAGON')) list.push('DRAGON');
  if (t.BACON_SUBSET_MECH === 1 && !list.includes('MECH')) list.push('MECH');
  return list;
}

function hasActiveEngine(ctx, tactic) {
  const gateIds = tactic?.cyclePolicy?.engineGateIds;
  if (!Array.isArray(gateIds) || !gateIds.length) return false;
  const board = Array.isArray(ctx?.board) ? ctx.board : [];
  if (board.some(e => isEntityActive(e) && matchesCardId(e, gateIds))) return true;
  if (tactic.routeId === 'guide-murloc-hand') {
    const hand = Array.isArray(ctx?.hand) ? ctx.hand : [];
    if (hand.some(e => isEntityActive(e) && matchesCardId(e, gateIds))) return true;
  }
  return false;
}

function isProtectedCore(entity, tactic) {
  return matchesCardId(entity, tactic?.cyclePolicy?.protectedCoreIds);
}

function wouldBreakMinTribeFloor(entity, board, tactic, brain) {
  const floors = tactic?.cyclePolicy?.minTribeCount;
  if (!entity || !floors || !Array.isArray(board)) return false;
  const races = entityRaces(entity, brain);
  if (!races.length) return false;
  for (const [rawTribe, minCount] of Object.entries(floors)) {
    const tribe = normalize(rawTribe);
    if (!(minCount > 0)) continue;
    if (!races.includes(tribe) && !races.includes('ALL')) continue;
    let count = 0;
    for (let i = 0; i < board.length; i++) {
      const memberRaces = entityRaces(board[i], brain);
      if (memberRaces.includes(tribe) || memberRaces.includes('ALL')) count++;
    }
    if (count <= minCount) return true;
  }
  return false;
}

function isTargetedSpellEntity(entity, card) {
  const t = entity?.tags || {};
  const isSpell =
    t.CARDTYPE === 'BATTLEGROUND_SPELL' ||
    t.CARDTYPE === 'SPELL' ||
    card?.type === 'BATTLEGROUND_SPELL' ||
    card?.type === 'SPELL';
  if (!isSpell) return false;
  const text = String(card?.text || t.CARDTEXT || '');
  return /使一个|选择一个|对.*随从|指向/.test(text) || /塑造法术|鲜血宝石/.test(text);
}

/** 判断候选卡牌是否符合流派 cyclePolicy.fuelKind */
function matchesFuelKind(entity, card, brain, fuelKind) {
  if (!entity || !fuelKind) return false;
  const t = entity.tags || {};
  const cardType = t.CARDTYPE || card?.type;
  const isMinion = cardType === 'MINION' || cardType === 'Minion';
  const isSpell = cardType === 'BATTLEGROUND_SPELL' || cardType === 'SPELL' || cardType === 'Battleground_Spell';
  const mechanics = Array.isArray(card?.mechanics) ? card.mechanics : [];
  const text = String(card?.text || t.CARDTEXT || '');
  const races = entityRaces(entity, brain);

  switch (fuelKind) {
    case 'battlecry':
      return isMinion && (t.BATTLECRY === 1 || mechanics.includes('BATTLECRY'));
    case 'tavern-spell':
      return isSpell && (t.IS_BACON_POOL_SPELL === 1 || cardType === 'BATTLEGROUND_SPELL');
    case 'targeted-spell':
      return isTargetedSpellEntity(entity, card) || (isMinion && /塑造法术|鲜血宝石/.test(text));
    case 'elemental-play':
      return isMinion && (races.includes('ELEMENTAL') || races.includes('ALL'));
    case 'murloc-play':
      return isMinion && (races.includes('MURLOC') || races.includes('ALL'));
    case 'demon-play':
      return isMinion && (races.includes('DEMON') || races.includes('ALL'));
    case 'choose-one':
      return mechanics.includes('CHOOSE_ONE') || t.CHOOSE_ONE === 1 || /抉择/.test(text);
    case 'hand-gen':
      return isSpell || (isMinion && /获取|发现|置于你的手牌/.test(text));
    case 'discard-fodder':
      return isSpell || (isMinion && /弃掉|随机置入|战吼/.test(text));
    case 'gold-spent':
    case 'purchase': {
      const cost = Number(entity.cost ?? t.COST ?? card?.cost);
      return Number.isFinite(cost) ? cost <= 3 : true;
    }
    default:
      return false;
  }
}

function deployOrderPriority(entity, ctx, tactic) {
  if (!tactic?.playOrderPolicy || !entity) return 0;
  const pop = tactic.playOrderPolicy;
  if (matchesCardId(entity, pop.deployBeforeFuelIds)) return 2;
  if (matchesCardId(entity, pop.deferDeployIds)) {
    const round = Number.isFinite(ctx?.round) ? ctx.round : 0;
    const boardLen = Array.isArray(ctx?.board) ? ctx.board.length : 0;
    const deityStats = (Number(ctx?.deity?.attack) || 0) + (Number(ctx?.deity?.health) || 0);
    if (round < 9 && boardLen >= 6 && deityStats < 40) return -1;
  }
  return 0;
}

function castOrderPriority(entity, ctx, tactic, cardFor) {
  if (!tactic?.playOrderPolicy || !entity) return 0;
  const pop = tactic.playOrderPolicy;
  const hand = Array.isArray(ctx?.hand) ? ctx.hand : [];
  const consumeIds = pop.consumeSpellIds || [];
  const bufferIds = pop.castBeforeConsumeIds || [];

  if (!consumeIds.length) {
    return matchesCardId(entity, bufferIds) ? 2 : 0;
  }
  const hasConsumeInHand = hand.some(h => matchesCardId(h, consumeIds));
  if (!hasConsumeInHand) return 0;

  const isTriggerSpell = h => {
    if (matchesCardId(h, consumeIds)) return false;
    if (matchesCardId(h, bufferIds)) return true;
    if (!tactic.targetPolicy?.spellTriggerTargets?.length) return false;
    const activeTriggerOnBoard = (ctx?.board || []).some(
      u => isEntityActive(u) && matchesCardId(u, tactic.targetPolicy.spellTriggerTargets),
    );
    return activeTriggerOnBoard && isTargetedSpellEntity(h, cardFor?.(h.cardId));
  };

  if (matchesCardId(entity, consumeIds)) {
    return hand.some(isTriggerSpell) ? -1 : 0;
  }
  return isTriggerSpell(entity) ? 2 : 0;
}

function shouldPreserveSpellForEndTurnDiscard(entity, ctx, tactic, cardFor) {
  const pop = tactic?.playOrderPolicy;
  if (!pop?.preserveSpellForEndTurnDiscard || !entity) return false;
  const board = Array.isArray(ctx?.board) ? ctx.board : [];
  const hand = Array.isArray(ctx?.hand) ? ctx.hand : [];
  if (hand.length >= (ctx?.handMax ?? 10)) return false;

  const sourceIds = pop.endTurnDiscardSourceIds || [];
  let activeSourceCount = 0;
  let hasDrakkari = false;
  for (let i = 0; i < board.length; i++) {
    const u = board[i];
    if (!isEntityActive(u)) continue;
    if (matchesCardId(u, sourceIds)) activeSourceCount++;
    if (matchesCardId(u, ['BG26_ICC_901'])) hasDrakkari = true;
  }
  if (!activeSourceCount) return false;

  const card = cardFor?.(entity.cardId);
  const cardType = entity.tags?.CARDTYPE || card?.type;
  if (cardType !== 'BATTLEGROUND_SPELL' && cardType !== 'Battleground_Spell') return false;
  const cost = Number(entity.tags?.COST ?? card?.cost);
  if (!Number.isFinite(cost) || cost > 2) return false;

  const reserveCount = Math.min(2, activeSourceCount * (hasDrakkari ? 2 : 1));
  let spellCount = 0;
  for (let i = 0; i < hand.length; i++) {
    const h = hand[i];
    const hc = cardFor?.(h.cardId);
    const ht = h.tags?.CARDTYPE || hc?.type;
    if (ht === 'BATTLEGROUND_SPELL' || ht === 'Battleground_Spell') spellCount++;
  }
  return spellCount <= reserveCount;
}

function discardRetentionAdjustment(entity, _ctx, tactic, cardFor) {
  if (!tactic || !entity) return { protected: false, delta: 0 };
  const dp = tactic.discardPolicy || {};
  if (
    matchesCardId(entity, dp.neverDiscardIds) ||
    matchesCardId(entity, tactic.cyclePolicy?.protectedCoreIds) ||
    matchesCardId(entity, tactic.cyclePolicy?.neverPlayFromHand) ||
    matchesCardId(entity, tactic.targetPolicy?.preferredCarriers)
  ) {
    return { protected: true, delta: 3.0 };
  }
  const card = cardFor?.(entity.cardId);
  const ct = entity.tags?.CARDTYPE || card?.type;
  const isSpell = ct === 'BATTLEGROUND_SPELL' || ct === 'SPELL' || ct === 'Battleground_Spell' || ct === 'Spell';
  const cost = Number(entity.tags?.COST ?? card?.cost);
  if (dp.preferCheapSpellFodder && isSpell && Number.isFinite(cost) && cost <= 2) {
    return { protected: false, delta: -0.45 };
  }
  if (dp.preferNonCoreFodder !== false) {
    return { protected: false, delta: -0.25 };
  }
  return { protected: false, delta: 0 };
}

function shouldPreserveBuffedShop(ctx, tactic, cardFor) {
  const sp = tactic?.shopPolicy;
  if (!sp?.shopBuffRoute || typeof cardFor !== 'function') return null;
  const board = Array.isArray(ctx?.board) ? ctx.board : [];
  const hand = Array.isArray(ctx?.hand) ? ctx.hand : [];
  const shop = Array.isArray(ctx?.shop) ? ctx.shop : [];
  const hasConsumer = (sp.shopConsumerIds?.length && board.some(u => isEntityActive(u) && matchesCardId(u, sp.shopConsumerIds)))
    || (sp.consumeSpellIds?.length && hand.some(h => matchesCardId(h, sp.consumeSpellIds)));
  if (!hasConsumer) return null;

  const threshold = Number.isFinite(sp.minBuffThreshold) ? sp.minBuffThreshold : 12;
  let maxShopBuff = -Infinity;
  let entityId = null;
  for (let i = 0; i < shop.length; i++) {
    const m = shop[i];
    if (m?.tags?.CARDTYPE !== 'MINION') continue;
    const printed = cardFor(m.cardId);
    if (!printed || !Number.isFinite(printed.attack) || !Number.isFinite(printed.health)) continue;
    const curAtk = Number(m.tags?.ATK ?? m.attack);
    const curHp = Number(m.tags?.HEALTH ?? m.health);
    if (!Number.isFinite(curAtk) || !Number.isFinite(curHp)) continue;
    const buff = (curAtk - printed.attack) + (curHp - printed.health);
    if (buff > maxShopBuff) {
      maxShopBuff = buff;
      entityId = m.id;
    }
  }
  if (maxShopBuff >= threshold) {
    return {
      preserve: true,
      maxShopBuff,
      entityId,
      reason: `保留已强化酒馆（最高+${maxShopBuff}身材）供当前吞食/养店体系兑现，避免付费刷掉`,
    };
  }
  return null;
}

function shouldFreezeOffer(entity, ctx, tactic, cardFor) {
  const sp = tactic?.shopPolicy;
  if (!sp || !entity) return null;
  if (matchesCardId(entity, sp.freezeCoreIds)) {
    const owned = [...(ctx?.board || []), ...(ctx?.hand || [])];
    if (!owned.some(e => matchesCardId(e, [entity.cardId]))) {
      return { freeze: true, kind: 'missing-route-core' };
    }
  }
  if (sp.shopBuffRoute && entity.tags?.CARDTYPE === 'MINION' && typeof cardFor === 'function') {
    const printed = cardFor(entity.cardId);
    if (printed && Number.isFinite(printed.attack) && Number.isFinite(printed.health)) {
      const curAtk = Number(entity.tags?.ATK ?? entity.attack);
      const curHp = Number(entity.tags?.HEALTH ?? entity.health);
      if (Number.isFinite(curAtk) && Number.isFinite(curHp)) {
        const buff = (curAtk - printed.attack) + (curHp - printed.health);
        const threshold = Number.isFinite(sp.minBuffThreshold) ? sp.minBuffThreshold : 12;
        if (buff >= threshold && shouldPreserveBuffedShop(ctx, tactic, cardFor)?.preserve) {
          return { freeze: true, kind: 'buffed-shop-minion', buff };
        }
      }
    }
  }
  return null;
}

function routeList() {
  return ROUTE_LIST;
}

function rawData() {
  return compiled;
}

const ROUTE_AXES_CACHE = new Map();

/** Derive canonical `SYNERGY_AXES` for any of the 33 compiled routes via card-taxonomy. */
function routeSynergyAxes(routeOrId) {
  const tactic = resolveRouteTactics(routeOrId);
  if (!tactic?.routeId) return [];
  if (ROUTE_AXES_CACHE.has(tactic.routeId)) return ROUTE_AXES_CACHE.get(tactic.routeId);
  const taxonomy = require('./card-taxonomy');
  const guide = (catalog?.routes || []).find(r => r.id === tactic.routeId);
  const ids = new Set([
    ...(tactic.cyclePolicy?.protectedCoreIds || []),
    ...(tactic.cyclePolicy?.engineGateIds || []),
    ...(tactic.targetPolicy?.preferredCarriers || []),
    ...(tactic.shopPolicy?.freezeCoreIds || []),
    ...((guide?.coreGroups || []).flatMap(g => g.cardIds || [])),
  ]);
  const counts = new Map();
  for (const id of ids) {
    for (const ax of taxonomy.getSynergyAxes(id)) {
      counts.set(ax, (counts.get(ax) || 0) + 1);
    }
  }
  if (guide?.group) {
    const g = normalize(guide.group);
    if (g && !['MIXED', 'GENERAL'].includes(g)) {
      const tribeAxis = `tribe:${g === 'ABERRATION' ? 'ALL' : g}`;
      counts.set(tribeAxis, (counts.get(tribeAxis) || 0) + 2);
    }
  }
  if (tactic.shopPolicy?.shopBuffRoute) counts.set('mech:shop_buff', (counts.get('mech:shop_buff') || 0) + 2);
  if (tactic.discardPolicy?.endTurnDiscardPriority) counts.set('mech:discard', (counts.get('mech:discard') || 0) + 2);
  const ranked = [...counts.entries()]
    .filter(([, n]) => n >= 1)
    .sort((a, b) => b[1] - a[1])
    .map(([ax]) => ax);
  ROUTE_AXES_CACHE.set(tactic.routeId, ranked);
  return ranked;
}

module.exports = {
  baseCardId,
  matchesCardId,
  resolveRouteTactics,
  forBrain,
  hasActiveEngine,
  isProtectedCore,
  wouldBreakMinTribeFloor,
  matchesFuelKind,
  deployOrderPriority,
  castOrderPriority,
  shouldPreserveSpellForEndTurnDiscard,
  discardRetentionAdjustment,
  shouldPreserveBuffedShop,
  shouldFreezeOffer,
  routeSynergyAxes,
  routeList,
  rawData,
};
