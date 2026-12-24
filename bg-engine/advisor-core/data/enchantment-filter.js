'use strict';
// 纯永久身材附魔识别器（L1 纯数据边界）：
// 随从当前的攻击力与生命值已权威写入随从本体的 ATK / HEALTH 标签中。
// 对于“仅改附着体面板攻血、无触发/亡语/磁力/临时过期/代码逻辑依赖”的纯白板附魔，
// 无需挂载到实时战棋实体的 enchantments 列表里反复投影与深拷贝。

const { SEASON_15_BUILD, seasonCardData } = require('./season-card-data');

// 虽在 effect-ir 中表现为被动加攻血，但在 src/ 或战斗模拟器中按 cardId 被明确引用的附魔，
// 以及测试夹具显式检查保留关系的永久附魔，必须保留，绝不剔除。
const REFERENCED_ADD_STATS_IDS = Object.freeze(new Set([
  ...require('./sale-transfer-layer').rules.keys(),
  'BG20_GEMe2',
  'BG24_Reward_125e',
  'BG25_011e2',
  'BG25_027e',
  'BG25_043e',
  'BG26_146e3',
  'BG26_354e',
  'BG27_030e',
  'BG28_845e',
  'BG28_888e',
  'BG28_966e',
  'BG30_MagicItem_995e',
  'BG31_177e',
  'BG31_881te3',
  'BG32_235e',
  'BG32_337e',
  'BG34_170e',
  'BG34_272e',
  'BG34_854e',
  'BG35_MagicItem_710e',
  'BG36_114e',
  'BG36_301te',
  'BG36_372e',
  'BG36_621e4',
  'BG36_MagicItem_403e',
  'BGDUO31_208e',
  'TB_BaconShop_HERO_36_Buddy_e',
  'TB_BaconShop_HP_042e',
]));

const DYNAMIC_TEXT_RE = /直到下个回合|在本场战斗|下场战斗/;

function pureDefinition(id, p, ir) {
  if (p?.type !== 'ENCHANTMENT') return false;
  if (id.startsWith('BG36_MidGameEffect_') || id.endsWith('pe') || REFERENCED_ADD_STATS_IDS.has(id)) return false;
  if (!ir || ir.semanticStatus !== 'resolved') return false;
  if (!Array.isArray(ir.triggers) || ir.triggers.length !== 1) return false;
  if (!Array.isArray(ir.effects) || ir.effects.length !== 1) return false;
  const eff = ir.effects[0];
  const triggerEvent = ir.triggers[0]?.event;
  const legacyShape = ir.executionStatus === 'passive-attached-effect'
    && ir.duration === 'while-attached' && triggerEvent === 'attachment-applied'
    && eff?.operation === 'add-stats' && eff.duration === 'while-attached' && eff.targets?.selector === 'attached-entity';
  const season15Shape = ir.executionStatus === 'source-and-host-observation'
    && ir.duration === 'per-trigger' && triggerEvent === 'enchantment-attached'
    && eff?.operation === 'add-stats' && eff.duration === 'permanent' && eff.targets?.selector === 'attached-minion';
  if (!legacyShape && !season15Shape) return false;
  if ((ir.referencedTags && ir.referencedTags.length) || (ir.unknown && ir.unknown.length) || ir.random !== false) return false;
  if (p.mechanics?.length || p.keywords?.length || p.referencedTags?.length) return false;
  const rt = p.rawTags || {};
  if (rt.IS_NIGHTMARE_BONUS || rt.AURA || rt.DEATHRATTLE || rt.START_OF_COMBAT
    || rt.TRIGGER_VISUAL || rt.BACON_RALLY || rt.END_OF_TURN || rt.MAGNETIC) return false;
  const text = String(p.templateText || p.text || '').replace(/<[^>]*>|\s/g, '');
  return !DYNAMIC_TEXT_RE.test(text);
}

let legacyPureSet;
function legacyPermanentStatEnchantments() {
  if (!legacyPureSet) {
    const { records } = require('./card-catalog.json');
    const { cards } = require('./effect-ir.json');
    legacyPureSet = Object.freeze(new Set(Object.keys(records)
      .filter(id => pureDefinition(id,records[id].printed,cards[id]))));
  }
  return legacyPureSet;
}

const season15PermanentStats = new Map();
function pureInSeason15(id) {
  if (!season15PermanentStats.has(id)) {
    const facts = seasonCardData(SEASON_15_BUILD).catalog.records[id];
    const ir = facts?.printed.type === 'ENCHANTMENT'
      ? require('./effect-semantics').compileEffect(id,{facts,clientBuild:SEASON_15_BUILD}) : null;
    season15PermanentStats.set(id,pureDefinition(id,facts?.printed,ir));
  }
  return season15PermanentStats.get(id);
}

/**
 * 判断附魔是否为可安全跳过的“纯永久攻血白板附魔”。
 */
function isPurePermanentStatEnchantment(raw, state = null) {
  const season15 = state?.parser?.clientBuild === SEASON_15_BUILD && state.parser.gameType === 'GT_BATTLEGROUNDS';
  if (!raw?.cardId || !(season15 ? pureInSeason15(raw.cardId) : legacyPermanentStatEnchantments().has(raw.cardId))) return false;
  const t = raw.tags || {};
  if (t.IS_NIGHTMARE_BONUS || t.AURA || t.DEATHRATTLE || t.START_OF_COMBAT
    || t.BACON_RALLY || t.MAGNETIC || t.END_OF_TURN) return false;
  if (state) {
    const eid = raw.id ?? raw.entityId;
    if (eid != null) {
      if (state.ruleDerivedStatLifetimes?.some(r => r.enchantmentEntityId === eid)) return false;
      if (state.ruleDerivedKeywordLifetimes?.some(r => r.enchantmentEntityId === eid)) return false;
      if (state.ruleDerivedCopiedEffects?.some(r => r.actualAttachmentId === eid)) return false;
    }
  }
  return true;
}

module.exports = {
  get PURE_PERMANENT_STAT_ENCHANTMENT_IDS() { return legacyPermanentStatEnchantments(); },
  REFERENCED_ADD_STATS_IDS,
  isPurePermanentStatEnchantment,
};
