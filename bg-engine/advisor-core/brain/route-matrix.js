'use strict';

// 流派获取的「成长型 × 阶段 × 角色」矩阵。
//
// ── 为什么需要这一层 ──────────────────────────────────────────────
// 之前 routePurchaseBonus 对**所有**流派用同一套角色权重：
//   multiplier 1.6 > retain 1.4 > resource 1.2 > scaler 1.0 > compounder 0.9
// 这套顺序对 multiplier 型流派是对的（乘数最贵），但对另外三类是错的：
//
//   · retain 型（圣盾龙/进击龙）：**保留牌必须最早拿到**。它的价值是
//     「从拿到那回合开始算累积轮数」，晚一轮就永久少一轮身材。给它 1.4
//     而给乘数 1.6，等于让助手先去追乘数、把保留牌留到第 8 轮 —— 那时
//     只剩 5 轮可累积，一张第 4 轮拿的保留牌已经多长了 4 轮。
//
//   · compounding 型（抉择猪/宰割流）：本质是「触发源 → 放大器」。
//     没有触发源（generator 产抉择牌/产亡语）时，compounder 是**死牌**。
//     给它 compounder 0.9 而 generator 1.2，方向刚好反了。
//
//   · multiplier-over-resource 型（手牌猪/喝茶）：资源是入场券，乘数
//     乘在资源上。资源端没到位时乘数 = 0×N = 0。
//
// ── 核心概念：依赖满足度 ──────────────────────────────────────────
// 每个角色有前置依赖。依赖没满足时，这张牌的**边际价值**接近 0，
// 不是"稍微差一点"。这是乘法的性质，不是加法的。
//
//   compounding:            generator → compounder → multiplier
//   compounding-resource:   resource  → compounder → multiplier
//   multiplier:             scaler/compounder（载体）→ multiplier
//   multiplier-over-resource: resource → multiplier
//   retain:                 retain（累积底座）→ scaler（buff 源）→ multiplier
//
// ── 阶段怎么改 ────────────────────────────────────────────────────
//   opening（r1-5）：站住。依赖未满足的配件 ×0.35，不买一堆"以后有用"的。
//                    例外：retain 型流派的 retain 牌 ×1.3（早拿=多累积）。
//   filling（r6-8）：补环。依赖未满足 ×0.6，缺的那环本来就有 1.5 溢价。
//   hunting（r9+）：极限搜最后一环。缺的就是它 ×1.6；不缺且依赖未满足 ×0.2。
//   abandoned：×0.3（上游处理，这里不重复）。

// 每种成长型下，各角色的基础权重。
//
// 数值是"相对值"，1.0 = 中性。不用绝对分，因为最终还要乘
// chainTier（core/transition/mention）和缺环溢价。
const BASE_BY_TYPE = {
  compounding: {
    generator: 1.50,   // 触发源：没有它 compounder 不转
    compounder: 1.35,
    multiplier: 1.15,
    growth: 1.15,      // 成长响应者（如卡雷）：触发后真正产出身材的环
    amplifier: 1.00,   // 触发放大器（如铜须）：放大战吼/效果次数，依赖 growth 在场
    scaler: 1.00,
    resource: 0.90,
    retain: 0.70,
  },
  'compounding-resource': {
    resource: 1.50,    // 产宝石/法术的一端
    compounder: 1.35,
    multiplier: 1.15,
    growth: 1.15,
    amplifier: 1.00,
    scaler: 1.00,
    generator: 1.00,
    retain: 0.70,
  },
  multiplier: {
    // 载体 > 乘数：乘数是 0×N。先有会长的东西，再买放大它。
    scaler: 1.45,
    compounder: 1.20,
    multiplier: 1.30,
    growth: 1.30,      // 成长响应者 = 该流派真正的产出环（替代原 multiplier 核心位）
    amplifier: 1.15,   // 触发放大器 = 让战吼/效果触发更多次，依赖 growth
    generator: 1.10,
    resource: 0.90,
    retain: 0.80,
  },
  'multiplier-over-resource': {
    resource: 1.50,    // 资源是入场券
    multiplier: 1.35,
    growth: 1.35,
    amplifier: 1.15,
    scaler: 1.00,
    compounder: 1.10,
    generator: 1.00,
    retain: 0.75,
  },
  retain: {
    // 保留牌 > 一切：它决定累积从第几轮开始
    retain: 1.60,
    scaler: 1.30,
    resource: 1.15,
    multiplier: 1.10,
    growth: 1.10,
    amplifier: 1.00,
    generator: 1.00,
    compounder: 0.85,
  },
};

// 依赖关系：role -> 需要先有什么（任一满足即可）
const DEPENDS = {
  compounding: {
    compounder: ['generator'],
    multiplier: ['compounder', 'generator'],
    growth: ['compounder', 'generator'],
    amplifier: ['growth'],
  },
  'compounding-resource': {
    compounder: ['resource'],
    multiplier: ['compounder', 'resource'],
    growth: ['resource'],
    amplifier: ['growth'],
  },
  multiplier: {
    // 载体可以是 scaler（自己会长）或 compounder（条件触发越打越大）
    multiplier: ['scaler', 'compounder'],
    growth: ['scaler', 'compounder'],
    amplifier: ['growth'],
  },
  'multiplier-over-resource': {
    multiplier: ['resource'],
    growth: ['resource'],
    amplifier: ['growth'],
  },
  retain: {
    // 没有保留牌时，buff 源的价值会打折（属性会被清掉），但不像乘数那样归零
    scaler: ['retain'],
    multiplier: ['retain'],
    growth: ['retain'],
    amplifier: ['growth'],
  },
};

// 阶段修正：依赖满足度对权重的影响
// 依赖未满足时的折扣。
//
// 前期不能用 0.3 这么狠：配件在前期有**期权价值** —— 先买下 compounder，
// 下回合摸到 generator 就能立刻转起来；一直不买就等于永远在等。
// 但也不能给到 1.0，否则商店里全是配件时会把钱花光、场上没有身体。
// 0.45 的效果是：有更好的即时战力就不买配件，只有配件可选时仍然买。
const STAGE_DEP_MOD = {
  'no-route': { unmet: 1.00 },   // 没有承诺时不干预
  opening: { unmet: 0.45 },
  filling: { unmet: 0.65 },
  hunting: { unmet: 0.20 },      // 后期只差一环，不缺的配件一律别买
  // completed：环齐了，不再"缺什么补什么"，所有角色按基础权重正常评估。
  // 这时候该看的是"这张牌能不能强化现有场面"，而不是"它属于哪一环"。
  completed: { unmet: 0.85 },
  abandoned: { unmet: 1.00 },
};

// hunting 阶段「缺的就是这一环」的额外倍数
const HUNTING_NEEDED = 1.60;

// 各阶段的资金用法。refreshLimit 会覆盖原来的固定值。
//   levelUp: 'on-curve' 跟着曲线走 / 'stop' 不再升（后期全押搜索）
//   saveFor: 攒钱目标（0 = 不攒，能花就花）
const STAGE_BUDGET = {
  'no-route': { refreshLimit: 2, levelUp: 'on-curve', saveFor: 0 },
  opening: { refreshLimit: 1, levelUp: 'on-curve', saveFor: 0 },
  filling: { refreshLimit: 3, levelUp: 'on-curve', saveFor: 0 },
  hunting: { refreshLimit: 6, levelUp: 'stop', saveFor: 0 },
  // 拿全之后不再为"找缺环"刷新（没有缺环），但保留 2 次用于找三连/更好的替代。
  completed: { refreshLimit: 2, levelUp: 'on-curve', saveFor: 0 },
  abandoned: { refreshLimit: 2, levelUp: 'on-curve', saveFor: 0 },
};

// 边际递减：同一角色已经好几张时，再买的增量。
// multiplier 是叠乘的，前两张最值；generator 线性，第 4 张起溢出。
const SATURATION = {
  multiplier: [{ upTo: 2, factor: 1.0 }, { upTo: 4, factor: 0.75 }, { upTo: 99, factor: 0.5 }],
  growth: [{ upTo: 2, factor: 1.0 }, { upTo: 4, factor: 0.75 }, { upTo: 99, factor: 0.5 }],
  amplifier: [{ upTo: 2, factor: 1.0 }, { upTo: 4, factor: 0.75 }, { upTo: 99, factor: 0.5 }],
  generator: [{ upTo: 2, factor: 1.0 }, { upTo: 3, factor: 0.8 }, { upTo: 99, factor: 0.6 }],
  resource: [{ upTo: 2, factor: 1.0 }, { upTo: 4, factor: 0.8 }, { upTo: 99, factor: 0.6 }],
  retain: [{ upTo: 2, factor: 1.0 }, { upTo: 99, factor: 0.85 }],
  scaler: [{ upTo: 3, factor: 1.0 }, { upTo: 99, factor: 0.85 }],
  compounder: [{ upTo: 3, factor: 1.0 }, { upTo: 99, factor: 0.85 }],
};

function saturation(role, ownedSame) {
  const table = SATURATION[role];
  if (!table) return 1;
  for (const row of table) if (ownedSame <= row.upTo) return row.factor;
  return 1;
}

// 场上有哪些角色（含手牌）。用于判依赖满足度。
function ownedRoles(entities, roleOf) {
  const set = new Set();
  for (const e of entities || []) {
    const r = roleOf(e && e.cardId);
    if (r) set.add(r);
  }
  return set;
}

// 依赖满足了吗：需要的角色里至少有一个在场
function dependencyMet(growthType, role, owned) {
  const dep = (DEPENDS[growthType] || {})[role];
  if (!dep || !dep.length) return true;
  return dep.some(r => owned.has(r));
}

// 核心：算一个角色在这个流派/阶段/盘面下的权重系数。
// 返回 1.0 表示"基础权重"，<1 打折，>1 加码。
function roleWeight(opts) {
  const {
    growthType = 'multiplier', role, stage = 'filling',
    owned = new Set(), missing = [], sameCount = 0,
  } = opts || {};
  if (!role) return 0;
  const baseTable = BASE_BY_TYPE[growthType] || BASE_BY_TYPE.multiplier;
  const base = baseTable[role];
  if (base == null) return 0;

  const met = dependencyMet(growthType, role, owned);
  const isNeeded = (missing || []).includes(role);
  // hunting + 这环正好是缺的 → **免掉依赖惩罚**。
  // 后期只差最后一块拼图时，"载体不在场"不是不买的理由（载体可能已经
  // 被换掉、或本来就不在这个流派的角色表里）。此时唯一正确的动作是补上它。
  // D10：但若这个环的前置依赖本身就是（仍然缺失的）成长核心 growth，则它不
  // 是"最后一块拼图"——核心本身才是。此时不能免依赖惩罚，否则放大器在核心
  // 已失的情况下仍拿满权重，等于把配件当核心重领一遍（原 D09 卖核心→买铜须
  // 虚增 3.3 的同源漏洞）。成长核心自己的"补核心/转型"在 hunting 仍免依赖。
  const dep = (DEPENDS[growthType] || {})[role] || [];
  const hardDepMissing = dep.includes('growth') && !owned.has('growth');
  const lastPiece = stage === 'hunting' && isNeeded && !hardDepMissing;
  const depMod = (met || lastPiece) ? 1 : (STAGE_DEP_MOD[stage] || STAGE_DEP_MOD.filling).unmet;

  // hunting：缺的就是这一环，给额外倍数（最后拼图）
  const huntBoost = lastPiece ? HUNTING_NEEDED : 1;

  // opening：retain 型流派的保留牌越早越好
  const earlyRetain = (stage === 'opening' && growthType === 'retain' && role === 'retain')
    ? 1.30 : 1;

  const sat = saturation(role, sameCount);

  return base * depMod * huntBoost * earlyRetain * sat;
}

function budgetFor(stage) {
  return STAGE_BUDGET[stage] || STAGE_BUDGET.filling;
}

// 给工具/日志用：把一次判定的各因子摊开
function explain(opts) {
  const {
    growthType = 'multiplier', role, stage = 'filling',
    owned = new Set(), missing = [], sameCount = 0,
  } = opts || {};
  const baseTable = BASE_BY_TYPE[growthType] || BASE_BY_TYPE.multiplier;
  const base = baseTable[role];
  if (base == null) return `未知角色 ${role}（${growthType}）`;
  const met = dependencyMet(growthType, role, owned);
  const isNeeded = (missing || []).includes(role);
  const dep = (DEPENDS[growthType] || {})[role] || [];
  const hardDepMissing = dep.includes('growth') && !owned.has('growth');
  const lastPiece = stage === 'hunting' && isNeeded && !hardDepMissing;
  const depMod = (met || lastPiece) ? 1 : (STAGE_DEP_MOD[stage] || STAGE_DEP_MOD.filling).unmet;
  const hunt = lastPiece ? HUNTING_NEEDED : 1;
  const earlyRetain = (stage === 'opening' && growthType === 'retain' && role === 'retain') ? 1.30 : 1;
  const sat = saturation(role, sameCount);
  const total = roleWeight(opts);
  const bits = [`基础 ${base}`];
  if (!met && !lastPiece) bits.push(`依赖未满足 ×${depMod}`);
  if (hunt !== 1) bits.push(`最后拼图 ×${hunt}`);
  if (earlyRetain !== 1) bits.push(`保留须早拿 ×${earlyRetain}`);
  if (sat !== 1) bits.push(`边际 ×${sat}`);
  return `${role} = ${total.toFixed(2)}（${bits.join('，')}）`;
}

module.exports = {
  BASE_BY_TYPE, DEPENDS, STAGE_DEP_MOD, STAGE_BUDGET, HUNTING_NEEDED, SATURATION,
  roleWeight, budgetFor, dependencyMet, ownedRoles, saturation, explain,
};
