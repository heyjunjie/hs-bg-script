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

console.log('离线示例通过。已区分法术目标与同名副本，并核对手牌容量、升本预算和上一轮伤害。');
