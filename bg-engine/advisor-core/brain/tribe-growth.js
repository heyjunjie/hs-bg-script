'use strict';

// 跨种族的「复合增长」检测：把"宝石链路"升级成每个种族各自的乘数结构。
//
// 后期真正的差距不是身材，而是**每回合能不能把已有资源翻上去**：
//   转换器（把资源变成属性：使用鲜血宝石 / 吞食 / 酒馆法术给属性）
//   × 乘数（让这次转换额外获得 / 翻倍 / 三倍 / 触发两次）
//   × 生产者（每回合稳定产出资源）
// 三者叠起来才到 300-500。之前只硬编码了野猪人的鲜血宝石，
// 鱼人战吼链、恶魔吞食、元素酒馆法术、海盗铸币、机械磁力全都享受不到。
//
// 判定顺序很重要：先乘数、再生产者、最后转换器。
// 因为"获取一张鲜血宝石"是生产者，不是乘数；"你的鲜血宝石额外+X"才是乘数。

const MULTIPLIER = /额外获得|翻倍|双倍|三倍|\d+\s*倍|变为.{0,4}倍|触发两次|触发三次|再次触发/;
const PRODUCER = /获取.{0,6}(鲜血宝石|酒馆法术|法术|随从|铸币)|生成.{0,6}(宝石|法术|随从)|每回合|回合结束时|酒馆刷新后/;
const CONVERTER = /(使用|对其使用|对各使用).{0,6}鲜血宝石|吞食|获得其属性值|鲜血宝石弹幕|酒馆法术使/;

const cache = new Map();

// 返回 'multiplier' | 'producer' | 'converter' | null
function roleOf(cardId, card) {
  if (!cardId) return null;
  const raw = String((card && (card.text || card.textPlain)) || '');
  const key=cardId+':'+raw;
  if (cache.has(key)) return cache.get(key);
  const text = raw.replace(/<[^>]*>/g, '');
  let role = null;
  if (text) {
    if (MULTIPLIER.test(text)) role = 'multiplier';
    else if (PRODUCER.test(text)) role = 'producer';
    else if (CONVERTER.test(text)) role = 'converter';
  }
  if(cache.size>2048)cache.clear();cache.set(key, role);
  return role;
}

// 盘面上的三类角色数量（同一张牌只计一次，按优先级归类）。
function analyze(board, cardFor = () => null) {
  let multipliers = 0, producers = 0, converters = 0;
  const detail = [];
  for (const e of Array.isArray(board) ? board : []) {
    const role = roleOf(e && e.cardId, cardFor(e && e.cardId));
    if (!role) continue;
    if (role === 'multiplier') multipliers++;
    else if (role === 'producer') producers++;
    else converters++;
    detail.push({ cardId: e.cardId, role });
  }
  return { multipliers, producers, converters, detail };
}

// 折成"每回合额外增长率"。转换器提供基础速度，乘数放大，生产者补充燃料。
function perTurn({ multipliers, producers, converters }) {
  return 0.05 * Math.min(4, converters)
    + 0.12 * Math.min(3, multipliers)
    + 0.03 * Math.min(3, producers);
}

module.exports = { roleOf, analyze, perTurn, MULTIPLIER, PRODUCER, CONVERTER };
