'use strict';

// 合成的招募局面，仅计算候选动作和风险，不访问客户端、日志或网络。
const assert = require('node:assert/strict');
const { actionKey } = require('../advisor-core/brain/candidate-funnel');
const { shouldUpgrade } = require('../advisor-core/brain/economy');
const { handIsFull } = require('../advisor-core/brain/hand-relief');
const { survivalRisk } = require('../advisor-core/brain/survival-risk');

const card = { kind: 'play', cardId: 'BG28_503', entityId: 101, target: 201 };
const options = [card, { ...card, target: 202 }, { ...card, entityId: 102 }];
assert.equal(new Set(options.map(actionKey)).size, 3);
assert.equal(handIsFull({ me: { hand: Array(10).fill(null) } }), true);
assert.equal(handIsFull({ me: { hand: Array(9).fill(null) } }), false);

const turn = { cost: 5, gold: 5, health: 28, behindSchedule: true };
assert.equal(shouldUpgrade(turn), true);
assert.equal(shouldUpgrade({ ...turn, gold: 4 }), false);
assert.equal(shouldUpgrade({ ...turn, health: 9 }), false);

const player = { health: 12, armor: 3, round: 5 };
const previousCombat = { round: 4, actual: 'lost', damageTaken: 15 };
const risk = survivalRisk({ ...player, previousCombat });
assert.equal(risk.effectiveHealth, 15);
assert.equal(risk.riskBand, 'critical');
assert.equal(survivalRisk({ ...player, round: 7, previousCombat }).riskBand, 'moderate');
assert.equal(survivalRisk({}).riskBand, 'unknown');

const { planRecruit } = require('../offline-recruit.cjs');
const recruit = require('./recruit.json');
const original = JSON.stringify(recruit);
const plan = planRecruit(recruit);
assert.deepEqual(plan.steps.map(step => [step.kind, step.entityId]), [
  ['buy', 12], ['play', 12], ['buy', 13], ['play', 13],
]);
assert.equal(plan.remainingGold, 0);
assert.equal(plan.boardPower, 12);
assert.equal(JSON.stringify(recruit), original);
assert.equal(planRecruit({ ...recruit, actions: [recruit.actions[0]] }).first.entityId, 11);
assert.equal(planRecruit({ ...recruit, actions: [] }).first, null);
assert.equal(planRecruit({ ...recruit, remainingMs: 2000 }).first, null);

const fullBoard = Array.from({ length: 7 }, (_, i) => ({ entityId: 20 + i, attack: 2, health: 1 }));
const replacement = planRecruit({ ...recruit, board: fullBoard, gold: 2,
  actions: [{ kind: 'sell', entityId: 20 }] });
assert.deepEqual(replacement.steps.map(step => step.kind), ['sell', 'buy', 'play']);
assert.equal(replacement.first.entityId, 20);
assert.equal(replacement.boardPower, 24);
const level = { gold: 4, tier: 1, round: 2, health: 30, upgradeCost: 4 };
assert.equal(planRecruit(level).first.kind, 'techUp');
assert.equal(planRecruit({ ...level, health: 6 }).first, null);
assert.equal(planRecruit({ ...level, health: 30, gold: 3 }).first, null);
const spell = { entityId: 101, cardType: 'BATTLEGROUND_SPELL' };
assert.equal(planRecruit({ ...level, upgradeCost: null, hand: [spell] }).first, null);
assert.throws(() => planRecruit({ ...level, hand: [spell, spell] }), /实体编号重复/);

console.log('离线示例通过。已核对候选身份、手牌容量、生命风险和多步招募搜索。');
