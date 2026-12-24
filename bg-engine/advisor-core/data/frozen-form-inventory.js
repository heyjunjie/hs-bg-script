'use strict';

// G82：冻结库（build 255130，CardDefs.Bacon.e456d49.xml + cards-255130-zhCN.json）
// 内可以**精确枚举**的形态、分支与关联产物清单。
//
// 只登记冻结原件里确实存在的实体及其印刷身材/等级/效果文本/金色对应关系。
// 不推断任何分布、不推断未来增量、不推断随机选择规则、不推断生成或传递时序。
// 凡是需要"前后事件链"才能确定的部分，一律留在 unresolved 里继续挂账。
//
// 用途：把"随机形态的具体ID/stats/等级""分支集合""关联法术身份""金色印刷当前对"
// 这类**静态可枚举**的缺口从待取证列表里摘出来。摘出来不等于机制、输入、回执
// 或实机验收通过，也不等于可以预测下一局会出现哪一个形态。

const CATALOG = require('./card-catalog.json');

const FROZEN_SOURCE = Object.freeze({
  build: 255130,
  baconXml: 'CardDefs.Bacon.e456d49.xml',
  baconSha256: 'c60d62b350f2d0361cd88b12e4941bfe6a9f24125c1af003858adb7728b3f413',
  hsjson: 'cards-255130-zhCN.json',
  hsjsonSha256: '7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
  catalogSha256: CATALOG.sha256 || null,
});

// 黑暗悖论体 BG36_360：冻结库内只有 t3/t4/t5/t6/t9 五种形态（各普通+金色）。
// 每种形态的效果文本、身材、等级、金色对应关系都来自冻结原件，不是推断。
// 暴雪确认每局开场从这五种中选一次，五本形态排除亡灵局。
const DARK_PARADOX_RULE_SOURCE='https://hearthstone.blizzard.com/en-us/news/24302091';
const DARK_PARADOX_FORMS = Object.freeze([
  Object.freeze({
    form: 't3', effect: '每当你使用一张牌，获得+{0}攻击力。@每当你使用一张牌，获得+{0}/+{1}。',
    normal: Object.freeze({ cardId: 'BG36_360t3', dbfId: 134704, attack: 6, health: 2, tier: 2, scriptSlots: [null, 2, null, null, null, null], tripleUpgradeDbfId: 134705, evolutionDbfId: 134401 }),
    golden: Object.freeze({ cardId: 'BG36_360_Gt3', dbfId: 134705, attack: 12, health: 4, tier: 2, scriptSlots: [null, 4, null, null, null, null], tripleUpgradeDbfId: null, evolutionDbfId: 134402 }),
  }),
  Object.freeze({
    form: 't4', effect: '<b>圣盾</b>。本随从的<b>圣盾</b>承受{0}次伤害才会破灭。', excludedLobbyTribes:Object.freeze(['UNDEAD']),
    normal: Object.freeze({ cardId: 'BG36_360t4', dbfId: 134706, attack: 8, health: 4, tier: 5, scriptSlots: [3, null, null, null, null, null], tripleUpgradeDbfId: 134707, evolutionDbfId: 134401 }),
    golden: Object.freeze({ cardId: 'BG36_360_Gt4', dbfId: 134707, attack: 16, health: 8, tier: 5, scriptSlots: [4, null, null, null, null, null], tripleUpgradeDbfId: null, evolutionDbfId: 134402 }),
  }),
  Object.freeze({
    form: 't5', effect: '<b>进击：</b>随机获取{0}张你的多数随从的类型的随从牌。',
    normal: Object.freeze({ cardId: 'BG36_360t5', dbfId: 134708, attack: 2, health: 6, tier: 4, scriptSlots: [null, null, null, null, null, null], tripleUpgradeDbfId: 134709, evolutionDbfId: 134401 }),
    golden: Object.freeze({ cardId: 'BG36_360_Gt5', dbfId: 134709, attack: 4, health: 12, tier: 4, scriptSlots: [null, null, null, null, null, null], tripleUpgradeDbfId: null, evolutionDbfId: 134402 }),
  }),
  Object.freeze({
    form: 't6', effect: '在本局对战中，你每触发过一次<b>战吼</b>，便拥有+{0}/+{1}<i>（无论本随从在哪）</i>。',
    normal: Object.freeze({ cardId: 'BG36_360t6', dbfId: 134710, attack: 4, health: 4, tier: 3, scriptSlots: [4, 4, null, null, null, null], tripleUpgradeDbfId: 134711, evolutionDbfId: 134401 }),
    golden: Object.freeze({ cardId: 'BG36_360_Gt6', dbfId: 134711, attack: 8, health: 8, tier: 3, scriptSlots: [8, 8, null, null, null, null], tripleUpgradeDbfId: null, evolutionDbfId: 134402 }),
  }),
  Object.freeze({
    form: 't9', effect: '<b>亡语：</b>召唤一个具有本随从{0}属性值的魔像。',
    normal: Object.freeze({ cardId: 'BG36_360t9', dbfId: 134716, attack: 10, health: 2, tier: 6, scriptSlots: [null, null, null, null, null, null], tripleUpgradeDbfId: 134717, evolutionDbfId: 134401 }),
    golden: Object.freeze({ cardId: 'BG36_360_Gt9', dbfId: 134717, attack: 20, health: 4, tier: 6, scriptSlots: [null, null, null, null, null, null], tripleUpgradeDbfId: null, evolutionDbfId: 134402 }),
  }),
]);

// 灵巧的逃亡者 BG36_621：4 个分支附魔在冻结库内确实存在。
// 每个受益者是共用一次掷点还是各自掷点，冻结库没有说明。
const DEFT_ESCAPEE_BRANCHES = Object.freeze([
  Object.freeze({ cardId: 'BG36_621e', dbfId: 134153, keyword: 'TAUNT', text: '+{0}/+{1}和<b>嘲讽</b>。' }),
  Object.freeze({ cardId: 'BG36_621e2', dbfId: 134292, keyword: 'DIVINE_SHIELD', text: '+{0}/+{1}和<b>圣盾</b>。' }),
  Object.freeze({ cardId: 'BG36_621e3', dbfId: 134293, keyword: 'WINDFURY', text: '+{0}/+{1}和<b>风怒</b>。' }),
  Object.freeze({ cardId: 'BG36_621e4', dbfId: 134477, keyword: null, text: '+{0}/+{1}。' }),
]);

// 关联塑造法术产物：冻结库内存在的 token 身份（只登记身份，不是效果规则）。
const SPELLCRAFT_TOKENS = Object.freeze({
  BG31_920: Object.freeze({ normal: 'BG31_920t', golden: 'BG31_920_Gt', tierSlot: 1 }),
  BGDUO31_209: Object.freeze({ normal: 'BGDUO31_209t', golden: 'BGDUO31_209t_G', tierSlot: null }),
});

// 金色形态的**印刷**当前对：冻结模板原始槽位里有确定值。
// 只说明"金色卡面印着什么"，不代表未来增量；未观测到当前槽位时一律拒绝。
const PRINTED_GOLDEN_PAIRS = Object.freeze({
  BG31_035: Object.freeze({ normal: Object.freeze({ attack: 1, health: 1, slots: [2, 2] }), golden: Object.freeze({ attack: 2, health: 2, slots: [2, 2] }) }),
  BG35_921: Object.freeze({ normal: Object.freeze({ attack: 2, health: 1, slots: [1, 2] }), golden: Object.freeze({ attack: 4, health: 2, slots: [1, 2] }) }),
  BG36_344: Object.freeze({ normal: Object.freeze({ attack: 1, health: 1, slots: [1, 2] }), golden: Object.freeze({ attack: 2, health: 2, slots: [1, 2] }) }),
  BG36_362: Object.freeze({ normal: Object.freeze({ attack: 2, health: 1, slots: [1, 2] }), golden: Object.freeze({ attack: 4, health: 2, slots: [1, 2] }) }),
  BG36_621: Object.freeze({ normal: Object.freeze({ attack: 8, health: 8, slots: [2, 3] }), golden: Object.freeze({ attack: 16, health: 16, slots: [2, 3] }) }),
  BG36_851: Object.freeze({ normal: Object.freeze({ attack: 2, health: 2, slots: [2, 3] }), golden: Object.freeze({ attack: 4, health: 4, slots: [2, 3] }) }),
});

const UNRESOLVED = Object.freeze({
  BG36_360: Object.freeze(['开场随机选择的权重', '客户端发布当前形态与具体黑暗之赐的事件回执']),
  BG36_621: Object.freeze(['每个受益者是否共用同一次随机分支', '无关键词附魔的触发条件及已有关键词时的选择规则']),
  BG31_920: Object.freeze(['实际娜迦生成池与排除条件', '每回合封顶与增量时机', '塑造法术 token 的当前效果与回执']),
  BGDUO31_209: Object.freeze(['双族/ALL 目标如何选族', '生成后传递与队友入手回执', '塑造法术 token 的当前效果与回执']),
  BG31_035: Object.freeze(['每 3 次施法的真实增量与重置顺序', '触发区域与来源绑定']),
  BG35_921: Object.freeze(['来源区域初值', '生成/施法/移除历史与当前属性叠加规则']),
  BG36_344: Object.freeze(['发现闭环回执', '每使用一张金色随从牌的增量与区域顺序']),
  BG36_362: Object.freeze(['发动结算后的真实槽位增量', '保留生命周期']),
  BG36_851: Object.freeze(['下一次磁力卫星增长的增量', '卫星与宿主的关联回执']),
});

const integer = (n) => Number.isSafeInteger(n) && n >= 0;

function recordsById() {
  const records = CATALOG.records || {};
  const map = new Map();
  for (const rec of Object.values(records)) {
    if (rec && rec.identity && rec.identity.cardId && !map.has(rec.identity.cardId)) map.set(rec.identity.cardId, rec);
  }
  return map;
}

function rawNum(rec, index) {
  const tags = rec && rec.printed && rec.printed.rawTags;
  if (!tags) return null;
  const v = tags['TAG_SCRIPT_DATA_NUM_' + index];
  return v == null ? null : Number(v);
}

// 当前槽位值：只有观测方明确给出"当前值"才采用；印刷值不能冒充当前值。
function currentPair(cardId, observedSlots) {
  const pair = PRINTED_GOLDEN_PAIRS[cardId];
  if (!pair || !observedSlots || typeof observedSlots !== 'object') return null;
  const golden = observedSlots.golden === true;
  const side = golden ? pair.golden : pair.normal;
  const [aSlot, hSlot] = side.slots;
  const attack = observedSlots[aSlot];
  const health = observedSlots[hSlot];
  if (!integer(attack) || !integer(health)) return null;
  return { cardId, golden, attack, health, printed: { attack: side.attack, health: side.health } };
}

// 形态清单：只返回冻结库内确实存在的形态。
function formsOf(cardId, lobbyTribes=null) {
  if (cardId !== 'BG36_360' && cardId !== 'BG36_360_G') return null;
  const golden = cardId === 'BG36_360_G';
  return DARK_PARADOX_FORMS.filter(f=>!f.excludedLobbyTribes?.some(tribe=>lobbyTribes?.includes(tribe))).map((f) => Object.freeze({
    form: f.form,
    effect: f.effect,
    golden,
    ...(f.excludedLobbyTribes?{excludedLobbyTribes:f.excludedLobbyTribes}:{}),
    ...(golden ? f.golden : f.normal),
  }));
}

function isKnownForm(cardId) {
  if (typeof cardId !== 'string') return false;
  if (cardId === 'BG36_360' || cardId === 'BG36_360_G') return true;
  if (DARK_PARADOX_FORMS.some((f) => f.normal.cardId === cardId || f.golden.cardId === cardId)) return true;
  if (DEFT_ESCAPEE_BRANCHES.some((b) => b.cardId === cardId)) return true;
  return Object.values(SPELLCRAFT_TOKENS).some((t) => t.normal === cardId || t.golden === cardId);
}

function branchesOf(cardId) {
  if (cardId !== 'BG36_621' && cardId !== 'BG36_621_G') return null;
  return Object.freeze({ branches: DEFT_ESCAPEE_BRANCHES, probability: null, sharedRoll: null });
}

function spellcraftTokensOf(cardId) {
  return SPELLCRAFT_TOKENS[cardId] || null;
}

// 逐条比对冻结卡库：任何漂移都会返回 false，供验收测试直接断言。
function verifyAgainstCatalog() {
  const problems = [];
  const byId = recordsById();
  const check = (expect, label) => {
    const rec = byId.get(expect.cardId);
    if (!rec) { problems.push({ cardId: expect.cardId, problem: 'missing-in-frozen-catalog', label }); return; }
    const p = rec.printed || {};
    if (expect.dbfId != null && rec.identity.dbfId !== expect.dbfId) problems.push({ cardId: expect.cardId, problem: 'dbf-mismatch', expected: expect.dbfId, actual: rec.identity.dbfId });
    if (expect.attack != null && Number(p.attack) !== expect.attack) problems.push({ cardId: expect.cardId, problem: 'attack-mismatch', expected: expect.attack, actual: p.attack });
    if (expect.health != null && Number(p.health) !== expect.health) problems.push({ cardId: expect.cardId, problem: 'health-mismatch', expected: expect.health, actual: p.health });
    if (expect.tier != null && Number(p.tier) !== expect.tier) problems.push({ cardId: expect.cardId, problem: 'tier-mismatch', expected: expect.tier, actual: p.tier });
    if (Array.isArray(expect.scriptSlots)) {
      const actual = Array.isArray(p.scriptSlots) ? p.scriptSlots : [];
      if (expect.scriptSlots.length !== actual.length || expect.scriptSlots.some((v, i) => (v ?? null) !== (actual[i] ?? null))) {
        problems.push({ cardId: expect.cardId, problem: 'script-slot-mismatch', expected: expect.scriptSlots, actual });
      }
    }
    if (expect.tripleUpgradeDbfId != null) {
      const v = p.rawTags && p.rawTags.BACON_TRIPLE_UPGRADE_MINION_ID;
      if (Number(v) !== expect.tripleUpgradeDbfId) problems.push({ cardId: expect.cardId, problem: 'triple-upgrade-link-mismatch', expected: expect.tripleUpgradeDbfId, actual: v ?? null });
    }
    if (expect.evolutionDbfId != null) {
      const v = p.rawTags && p.rawTags.BACON_EVOLUTION_CARD_ID;
      if (Number(v) !== expect.evolutionDbfId) problems.push({ cardId: expect.cardId, problem: 'evolution-link-mismatch', expected: expect.evolutionDbfId, actual: v ?? null });
    }
    return rec;
  };
  for (const f of DARK_PARADOX_FORMS) { check(f.normal, 'BG36_360/' + f.form); check(f.golden, 'BG36_360_G/' + f.form); }
  for (const b of DEFT_ESCAPEE_BRANCHES) {
    const rec=check(b, 'BG36_621-branch');
    if(rec&&rec.printed.templateText!==b.text)problems.push({cardId:b.cardId,problem:'branch-text-mismatch'});
  }
  for (const [producer, t] of Object.entries(SPELLCRAFT_TOKENS)) {
    for (const id of [t.normal, t.golden]) {
      if (!byId.has(id)) problems.push({ cardId: id, problem: 'missing-in-frozen-catalog', label: producer + '-token' });
    }
  }
  for (const [cardId, pair] of Object.entries(PRINTED_GOLDEN_PAIRS)) {
    for (const form of ['normal', 'golden']) {
      const side = pair[form];
      const id = form === 'golden' ? cardId + '_G' : cardId;
      const rec = byId.get(id);
      if (!rec) { problems.push({ cardId: id, problem: 'missing-in-frozen-catalog', label: 'printed-pair' }); continue; }
      const [aSlot, hSlot] = side.slots;
      if (rawNum(rec, aSlot) !== side.attack) problems.push({ cardId: id, problem: 'printed-attack-slot-mismatch', slot: aSlot, expected: side.attack, actual: rawNum(rec, aSlot) });
      if (rawNum(rec, hSlot) !== side.health) problems.push({ cardId: id, problem: 'printed-health-slot-mismatch', slot: hSlot, expected: side.health, actual: rawNum(rec, hSlot) });
    }
  }
  return Object.freeze({ ok: problems.length === 0, problems: Object.freeze(problems) });
}

module.exports = {
  FROZEN_SOURCE,
  DARK_PARADOX_FORMS,
  DARK_PARADOX_RULE_SOURCE,
  DEFT_ESCAPEE_BRANCHES,
  SPELLCRAFT_TOKENS,
  PRINTED_GOLDEN_PAIRS,
  UNRESOLVED,
  formsOf,
  branchesOf,
  spellcraftTokensOf,
  isKnownForm,
  currentPair,
  verifyAgainstCatalog,
};
