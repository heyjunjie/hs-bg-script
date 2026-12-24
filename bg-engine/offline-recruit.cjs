'use strict';

/**
 * Standalone, read-only recruitment planner for visible minion stats.
 * Uses the existing beam selector, placement model, risk and tavern curve.
 * It has no card catalogue or simulator and never issues game actions.
 */
const { selectBeam } = require('./advisor-core/brain/beam-selection');
const { recruitSurvival } = require('./advisor-core/brain/survival-risk');
const { boardPower, placementValue } = require('./advisor-core/brain/placement-value');
const { evaluateCurveWithMeasurements } = require('./advisor-core/core-v5/tavern-curve');
const { estimate } = require('./advisor-core/brain/action-timing');
const { operatingDepth } = require('./advisor-core/brain/decision-budget');

const duration = estimate(new Map(), 'play', 0.8);
const measurements = {
  observedBodyValue: unit => boardPower([unit]),
  combatPresence: board => ({ count: board.length }),
};

function integer(value, field, min = 0, max = 1000000000) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('无效字段 ' + field);
  return value;
}

function readSnapshot(input) {
  const maxTier = integer(input.maxTier ?? 6, 'maxTier', 1, 7);
  const tier = integer(input.tier, 'tier', 1, maxTier);
  const gold = integer(input.gold, 'gold');
  const round = integer(input.round, 'round', 1, 200);
  const health = integer(input.health, 'health', 1);
  const armor = integer(input.armor ?? 0, 'armor');
  const buyCost = integer(input.buyCost ?? 3, 'buyCost');
  const handMax = integer(input.handMax ?? 10, 'handMax', 1, 30);
  const boardMax = integer(input.boardMax ?? 7, 'boardMax', 1, 7);
  const upgradeCost = input.upgradeCost == null ? null : integer(input.upgradeCost, 'upgradeCost');
  const remainingMs = input.remainingMs == null ? null : integer(input.remainingMs, 'remainingMs');
  const seen = new Set();
  function zone(name, limit) {
    const rows = input[name] ?? [];
    if (!Array.isArray(rows) || rows.length > limit) throw new Error('区域无效或超出容量 ' + name);
    return rows.map(row => {
      const id = integer(row.entityId, 'entityId', 1, 2147483647);
      if (seen.has(id)) throw new Error('实体编号重复');
      seen.add(id);
      const minion = (row.cardType ?? row.type ?? 'MINION') === 'MINION' && !row.isSpell && row.isMinion !== false;
      if (!minion || row.attack == null || row.health == null || row.health === 0)
        return { id, cardId: row.cardId, isMinion: false };
      const keywords = Array.isArray(row.keywords)
        ? Object.fromEntries(row.keywords.map(k => [k, true])) : row.keywords ?? {};
      return {
        id, cardId: row.cardId, isMinion: true, keywords, tier: integer(row.tier ?? 1, 'unit.tier', 1, 7),
        attack: integer(row.attack, 'attack'), health: integer(row.health, 'unit.health', 1),
        cost: integer(row.cost ?? buyCost, 'cost'), playCost: integer(row.playCost ?? 0, 'playCost'),
        sellValue: integer(row.sellValue ?? 1, 'sellValue'),
        playable: row.playable !== false && !row.requiresTarget && !row.requiresChoice,
        sellable: row.sellable !== false && name === 'board',
      };
    });
  }
  const board = zone('board', boardMax), hand = zone('hand', handMax), shop = zone('shop', 12);
  const risk = recruitSurvival({ health, armor, round, previousCombat: input.previousCombat });
  const actions = input.actions;
  if (actions != null && !Array.isArray(actions)) throw new Error('actions 需要数组');
  return { maxTier, tier, gold, round, buyCost, handMax, boardMax, upgradeCost, remainingMs,
    board, hand, shop, risk, actions, steps: [], durationMs: 0, curveValue: 0 };
}

function upgradeQuote(node, plays, buys) {
  if (node.upgradeCost == null || node.tier >= node.maxTier || node.gold < node.upgradeCost) return null;
  const state = { ...node, ...node.risk, timeAssumed: node.remainingMs == null,
    remainingMs: node.remainingMs == null ? null : node.remainingMs - node.durationMs,
    board: node.board.map(raw => ({ ...raw, raw })), ctx: { board: node.board, hand: node.hand } };
  const quote = (entity, goldCost) => ({ entity: { ...entity, raw: entity }, entityId: entity.id, goldCost });
  const legal = { techUp: { durationMs: duration },
    buys: buys.map(unit => quote(unit, unit.cost)), plays: plays.map(unit => quote(unit, unit.playCost)) };
  return evaluateCurveWithMeasurements(state, legal, null, null, measurements);
}

function visibleScore(node) {
  const power = boardPower(node.board);
  const value = placementValue({ health: node.risk.effectiveHealth, board: node.board, tier: node.tier, round: node.round });
  // The main placement score saturates for unusually large early boards.
  return value + Math.log1p(power) * .15 + node.curveValue;
}

function rootOption(node, kind, id) {
  if (node.steps.length || node.actions == null) return {};
  return node.actions.find(a => a.kind === kind && (kind === 'techUp' || a.entityId === id)
    && a.target == null && a.targetEntityId == null && !a.targetEntityIds?.length
    && a.choiceEntityId == null && a.magneticTargetEntityId == null);
}

function expand(node) {
  const next = [];
  function add(kind, unit, gold, change, reason) {
    const option = rootOption(node, kind, unit?.id);
    if (!option || gold < 0) return;
    const action = { kind, entityId: unit?.id ?? option.entityId ?? null, goldAfter: gold };
    if (kind === 'play' && option.position != null) {
      if (!Number.isInteger(option.position) || option.position < 0 || option.position > node.board.length) return;
      action.position = option.position;
    }
    if (reason) action.reason = reason;
    const child = { ...node, ...change, gold, steps: [...node.steps, action], durationMs: node.durationMs + duration };
    child.score = visibleScore(child);
    child.featureDelta = { retainedHand: child.hand.length - node.hand.length,
      handSlots: node.hand.length - child.hand.length, economy: gold - node.gold,
      tempo: child.board.length - node.board.length, growth: child.tier - node.tier };
    next.push(child);
  }
  const plays = node.hand.filter(u => u.isMinion && u.playable && u.playCost <= node.gold);
  const buys = node.shop.filter(u => u.isMinion && u.playable && u.cost <= node.gold
    && (!u.cardId || [...node.board, ...node.hand].filter(v => v.cardId === u.cardId).length < 2));
  if (node.board.length < node.boardMax) {
    for (const unit of plays) add('play', unit, node.gold - unit.playCost, {
      hand: node.hand.filter(u => u !== unit), board: [...node.board, unit],
      pendingSale: false, pendingBuy: node.pendingBuy === unit.id ? null : node.pendingBuy });
  }
  if (node.hand.length < node.handMax && !node.pendingBuy) {
    for (const unit of buys) add('buy', unit, node.gold - unit.cost, {
      shop: node.shop.filter(u => u !== unit), hand: [...node.hand, unit], pendingBuy: unit.id });
  }
  // A sale only counts in a finished line after the empty slot has been filled.
  if (!node.pendingSale && (node.board.length === node.boardMax ||
      node.shop.some(u => u.isMinion && u.cost > node.gold))) {
    for (const unit of node.board) {
      if (unit.isMinion && unit.sellable)
        add('sell', unit, node.gold + unit.sellValue, { board: node.board.filter(u => u !== unit), pendingSale: true });
    }
  }
  const curve = upgradeQuote(node, plays, buys);
  if (curve?.eligible) add('techUp', null, node.gold - node.upgradeCost, {
    tier: node.tier + 1, upgradeCost: null, curveValue: curve.scores.upgrade - curve.scores.stay,
  }, curve.reason);
  return next;
}

function stateKey(node) {
  const ids = units => units.map(u => u.id).sort((a, b) => a - b);
  return JSON.stringify([node.gold, node.tier, ids(node.board), ids(node.hand), ids(node.shop),
    node.pendingBuy, node.pendingSale, node.curveValue]);
}

function planRecruit(input) {
  const root = readSnapshot(input);
  const depth = Math.min(8, operatingDepth({ remainingMs: root.remainingMs, defaultDepth: 6,
    candidates: [{ durationMs: duration }] }));
  root.score = visibleScore(root);
  const seen = new Set([stateKey(root)]);
  let best = root, beam = [root], expanded = 0, searchedDepth = 0;
  for (let i = 0; i < depth && beam.length; i++) {
    const layer = [];
    for (const node of beam) {
      for (const next of expand(node)) {
        const key = stateKey(next);
        if (seen.has(key)) continue;
        seen.add(key);
        layer.push(next);
        expanded++;
        searchedDepth = i + 1;
        if (next.pendingSale || next.pendingBuy) continue;
        if (next.score > best.score || (next.score === best.score && next.gold > best.gold)) best = next;
      }
    }
    beam = selectBeam(layer, 48, true);
  }
  return { ok: true, engine: 'offline-recruit', first: best.steps[0] ?? null, steps: best.steps,
    score: Number(best.score.toFixed(4)), remainingGold: best.gold, tier: best.tier,
    boardPower: boardPower(best.board), risk: root.risk.riskBand, expanded, searchedDepth };
}

module.exports = { planRecruit };

if (require.main === module) {
  try {
    if (process.argv[2] !== '--stdin') throw new Error('请用 --stdin 传入一个 JSON 局面');
    const text = require('node:fs').readFileSync(0, 'utf8').replace(/^\uFEFF/, '');
    process.stdout.write(JSON.stringify(planRecruit(JSON.parse(text))) + '\n');
  } catch (error) {
    const message = error instanceof SyntaxError ? 'JSON 格式错误' : error.message;
    process.stdout.write(JSON.stringify({ ok: false, engine: 'offline-recruit', first: null, steps: [], error: message }) + '\n');
    process.exitCode = 1;
  }
}
