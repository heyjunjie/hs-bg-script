'use strict';

// 逐句解析“确定性法术”：每张卡必须同时满足 cardId + dbfId + 原文 + 脚本槽位与 card-catalog 一致，
// 并且每一句都能被下表的句式完整识别，才会判定为已解析；任何一句不认识就整张卡回退（返回 null）。
const { statAndKeywordOperations } = require('./attachment-stat-rules');
const { records } = require('./card-catalog.json');
const season260747Records = require('./card-catalog-37.2.2-260747.json').records;
const catalogRecordsFor = facts => facts?.availability?.rulesetId === 'hsdata-260747-37.2.2' ? season260747Records : records;

const clean = value => String(value ?? '').replace(/<[^>]*>|\[x\]|\[DNT\]|\s/g, '');
const numerals = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const N = '(\\{[0-5]\\}|[一两二三四五六七八九十]|\\d+)';
const races = new Map([['野兽', 'BEAST'], ['恶魔', 'DEMON'], ['龙', 'DRAGON'], ['元素', 'ELEMENTAL'], ['机械', 'MECH'],
  ['鱼人', 'MURLOC'], ['纳迦', 'NAGA'], ['海盗', 'PIRATE'], ['野猪人', 'QUILBOAR'], ['亡灵', 'UNDEAD']]);
const raceNames = [...races.keys()].join('|');
const keywordIds = { 嘲讽: 'TAUNT', 圣盾: 'DIVINE_SHIELD', 剧毒: 'POISONOUS', 烈毒: 'VENOMOUS', 复生: 'REBORN', 风怒: 'WINDFURY' };

const friendly = (extra = {}) => ({ owner: 'self', zone: 'BOARD', cardType: 'MINION', count: 1, requiresCurrentLegalOptions: true, ...extra });
const anyMinion = { owner: 'any', zone: 'BOARD_OR_SHOP', cardType: 'MINION', count: 1, requiresCurrentLegalOptions: true };
const boardAll = (extra = {}) => ({ owner: 'self', zone: 'BOARD', cardType: 'MINION', count: 'all', ...extra });
const shopAll = { owner: 'tavern', zone: 'SHOP', cardType: 'MINION', count: 'all' };
const player = { owner: 'self', zone: 'PLAYER' };
const prevTarget = { selector: 'previous-effect-target' };

function subject(text) {
  const exact = {
    一个友方随从: friendly(), 一个随从: anyMinion, 你的随从: boardAll(), 所有友方随从: boardAll(),
    酒馆中的随从: shopAll, 你具有圣盾的随从: boardAll({ requiredKeyword: 'DIVINE_SHIELD' }),
    你的神明: boardAll({ family: 'deity' }), 一条龙: { ...anyMinion, race: 'DRAGON' },
    一个友方海盗或纳迦: friendly({ allowedRaces: ['PIRATE', 'NAGA'] }), 你的所有随从: boardAll(),
  };
  if (exact[text]) return exact[text];
  const own = new RegExp('^你的(' + raceNames + ')$').exec(text);
  if (own) return boardAll({ race: races.get(own[1]) });
  const one = new RegExp('^一个友方(' + raceNames + ')$').exec(text);
  return one ? friendly({ race: races.get(one[1]) }) : null;
}

const stats = (clause, target) => {
  const operations = statAndKeywordOperations(clause.replace(/以及/g, '，'));
  return operations && operations.map(operation => ({ ...operation, targets: target, duration: 'permanent' }));
};

const secretTriggers = new Map([
  ['你的随从受到攻击', 'friendly-minion-attacked'], ['一个友方随从受到攻击', 'friendly-minion-attacked'],
  ['一个友方随从死亡', 'friendly-minion-died'], ['你的随从死亡', 'friendly-minion-died'],
  ['你的回合开始', 'owner-turn-start'], ['一回合中当你的第二个随从死亡', 'second-friendly-minion-died-this-turn'],
  ['你的英雄将要承受致命伤害', 'friendly-hero-lethal-damage'], ['一个敌方随从造成3点或以上伤害', 'enemy-minion-dealt-3-or-more-damage'],
]);
const notes = [
  [/（你的对手没有随从。）/, ctx => { ctx.condition = { opponentHasNoMinions: true }; }],
  [/（每回合都会提升！）/, ctx => { ctx.growth = 'per-turn'; }],
  [/（在本回合中，你每使用过一张元素牌都会提升！）/, ctx => { ctx.scaling = { event: 'elemental-played', scope: 'current-turn' }; }],
  [/（还剩\{0\}回合！）/, ctx => { ctx.remaining = ctx.n('{0}'); }],
  [/（还剩\{0\}个！）/, ctx => { ctx.remaining = ctx.n('{0}'); }],
  [/（已完成！）/, ctx => { ctx.completed = true; }],
  [/（被传递后提升，\+(\d+)攻击力！）/, (ctx, m) => { ctx.growth = { event: 'passed-to-owner', stat: 'attack', amount: Number(m[1]) }; }],
];

// 句式表：返回效果数组（可含 mark 字段给上下文）；null 表示不认识。
function clauseTable(ctx) {
  const n = ctx.n, gen = (cardName, count) => ({ operation: 'generate-card', cardName, count: n(count), destination: 'HAND', capacity: 'current-hand-limit' });
  const disc = (pool, count = '一', extra = {}) => ({ operation: 'discover-card', pool, count: n(count), destination: 'HAND', random: true, capacity: 'current-hand-limit', ...extra });
  const tier = token => token === '@' ? { value: null, basis: 'runtime-display-value' } : { value: Number(token), basis: 'printed-literal' };
  return [
    [new RegExp('^获取' + N + '张(酒馆币|香蕉果盘)$'), m => [gen(m[2], m[1])]],
    [new RegExp('^随机获取' + N + '张暗月奖品$'), m => [{ ...gen('暗月奖品', m[1]), random: true }]],
    [new RegExp('^(?:使你)?获得' + N + '枚铸币$'), m => [{ operation: 'gain-gold', amount: n(m[1]), targets: player, ...(ctx.condition ? { condition: ctx.condition } : {}) }]],
    [new RegExp('^使你获得' + N + '枚铸币$'), m => [{ operation: 'gain-gold', amount: n(m[1]), targets: player }]],
    [new RegExp('^获得' + N + '点护甲值$'), m => [{ operation: 'gain-armor', amount: n(m[1]), targets: player }]],
    [new RegExp('^你的铸币上限提高' + N + '枚$'), m => [{ operation: 'raise-gold-cap', amount: n(m[1]), targets: player }]],
    [new RegExp('^获得' + N + '次免费的刷新$'), m => [{ operation: 'grant-free-refreshes', count: n(m[1]), targets: player }]],
    [new RegExp('^在每个回合开始时，再获得' + N + '次$'), m => [{ operation: 'grant-free-refreshes', count: n(m[1]), trigger: 'owner-turn-start', targets: player }]],
    [/^在本局对战的剩余时间内，在每个回合开始时获得1次免费的刷新$/, () => [{ operation: 'grant-free-refreshes', count: n('1'), trigger: 'owner-turn-start', duration: 'match', targets: player }]],
    [new RegExp('^发现一[个张]等级(\\d+|@)的(随从|暗月奖品|酒馆法术)牌?$'), m => [disc({ cardType: m[2] === '随从' ? 'MINION' : m[2] === '暗月奖品' ? 'DARKMOON_PRIZE' : 'BATTLEGROUND_SPELL', tier: tier(m[1]) })]],
    [/^发现一张你当前等级的(随从|酒馆法术)牌$/, m => [disc({ cardType: m[1] === '随从' ? 'MINION' : 'BATTLEGROUND_SPELL', tier: 'current-tavern-tier' })]],
    [new RegExp('^发现' + N + '个你当前等级的随从$'), m => [disc({ cardType: 'MINION', tier: 'current-tavern-tier' }, m[1], { offerCount: n(m[1]) })]],
    [/^发现一个高一级的随从（最高等级7）$/, () => [disc({ cardType: 'MINION', tier: 'current-tavern-tier-plus-one', maximumTier: 7 })]],
    [/^发现一个等级7的金色随从$/, () => [disc({ cardType: 'MINION', tier: 7, golden: true })]],
    [/^发现一个等级5或以上的亡语随从$/, () => [disc({ cardType: 'MINION', minimumTier: 5, keyword: 'DEATHRATTLE' })]],
    [/^发现一个新的英雄技能$/, () => [disc({ cardType: 'HERO_POWER' }, '一', { destination: 'PLAYER' })]],
    [/^从你上一个对手的战队中发现一个随从$/, () => [disc({ cardType: 'MINION', source: 'last-opponent-warband' })]],
    [/^从你上一局对战的战队中发现一个随从$/, () => [disc({ cardType: 'MINION', source: 'previous-combat-own-warband' })]],
    [/^保留其属性值和额外关键词$/, () => [{ operation: 'keep-source-stats-and-keywords', targets: prevTarget }]],
    [new RegExp('^将其属性值变为' + N + '/' + N + '$'), m => [{ operation: 'set-stats', attack: n(m[1]), health: n(m[2]), targets: prevTarget }]],
    [/^从之前每个等级的奖励选项中发现一个暗月奖品$/, () => [disc({ cardType: 'DARKMOON_PRIZE', source: 'earlier-tier-reward-options' })]],
    [/^发现来自小型时空扭曲的消耗为（1）和（2）的随从牌各一张$/, () => [disc({ cardType: 'MINION', source: 'lesser-timewarp', cost: 1 }), disc({ cardType: 'MINION', source: 'lesser-timewarp', cost: 2 })]],
    [new RegExp('^发现一张来自大型时空扭曲的消耗为（?(\\d)）?的(卡牌|随从牌)$'), m => [disc({ cardType: m[2] === '卡牌' ? 'ANY' : 'MINION', source: 'greater-timewarp', cost: Number(m[1]) })]],
    [new RegExp('^将其锁入你的手牌' + N + '个回合$'), m => [{ operation: 'lock-in-hand', turns: n(m[1]), targets: prevTarget }]],
    [/^将其锁入你的手牌1个回合$/, () => [{ operation: 'lock-in-hand', turns: n('1'), targets: prevTarget }]],
    [/^在你的下一次时空扭曲中额外获得1枚时光标记$/, () => [{ operation: 'add-chronum-next-timewarp', amount: n('1'), targets: player }]],
    [/^获取等级1，2和3的随机随从牌各一张$/, () => [1, 2, 3].map(t => ({ operation: 'generate-card', pool: { cardType: 'MINION', tier: t }, count: n('1'), destination: 'HAND', random: true }))],
    [/^选择一个随从，获取相同类型的等级4，5，6的随机随从牌各一张$/, () => [4, 5, 6].map(t => ({ operation: 'generate-card', pool: { cardType: 'MINION', tier: t, raceFrom: 'selected-minion' }, count: n('1'), destination: 'HAND', random: true, targets: anyMinion }))],
    [/^用随机的(塑造法术法术牌|酒馆法术)填满你的手牌$/, m => [{ operation: 'fill-hand', pool: { cardType: m[1] === '酒馆法术' ? 'BATTLEGROUND_SPELL' : 'SPELL', ...(m[1] === '酒馆法术' ? {} : { school: 'SPELLCRAFT' }) }, random: true, capacity: 'current-hand-limit' }]],
    [/^用香蕉果盘填满你的手牌$/, () => [{ operation: 'fill-hand', cardName: '香蕉果盘', capacity: 'current-hand-limit' }]],
    [new RegExp('^在本局对战中，你的酒馆法术使随从额外获得\\+' + N + '/\\+' + N + '$'), m => [{ operation: 'increase-cast-quality', family: 'tavern-spell', attack: n(m[1]), health: n(m[2]), duration: 'match', targets: player }]],
    [/^获取一张(闪亮的戒指|附魔链索|酒馆异变)$/, m => [gen(m[1], '一')]],
    [/^每三个回合，在回合开始时重复一次$/, () => { ctx.repeat = { cadence: 3 }; return []; }],
    [/^在每个回合开始时重复一次$/, () => { ctx.repeat = { cadence: 1 }; return []; }],
    [new RegExp('^选择一个友方(随从|' + raceNames + ')，召唤一个完全相同的复制$'), m => [{ operation: 'summon-exact-copy', count: n('1'), destination: 'BOARD', capacity: 'current-board-limit',
      targets: friendly(m[1] === '随从' ? {} : { race: races.get(m[1]) }) }]],
    [/^选择一个随从，将其变为金色$/, () => [{ operation: 'make-golden', targets: anyMinion, grantsEarnedTripleReward: false }]],
    [/^使一个友方随从变为金色$/, () => [{ operation: 'make-golden', targets: friendly(), grantsEarnedTripleReward: false }]],
    [/^将其移回你的手牌$/, () => [{ operation: 'return-to-hand', targets: prevTarget, destination: 'HAND' }]],
    [/^将酒馆中的所有牌替换为高一级的牌$/, () => [{ operation: 'transform-shop-cards', tierDelta: 1, targets: { owner: 'tavern', zone: 'SHOP', count: 'all' } }]],
    [/^偷取酒馆中的所有(?:卡牌|随从)$/, () => [{ operation: 'steal-shop-card', count: 'all', destination: 'HAND', targets: { owner: 'tavern', zone: 'SHOP', count: 'all' } }]],
    [/^刷新酒馆$/, () => [{ operation: 'refresh-tavern', origin: 'effect' }]],
    [new RegExp('^刷新酒馆，使其中变为战吼随从牌$'), () => [{ operation: 'refresh-tavern', origin: 'effect', pool: { cardType: 'MINION', keyword: 'BATTLECRY' } }]],
    [/^这些牌的消耗为（1）$/, () => [{ operation: 'set-offer-cost', amount: n('1'), targets: { owner: 'tavern', zone: 'SHOP', selector: 'just-refreshed-cards' } }]],
    [new RegExp('^刷新酒馆，使其中额外加入' + N + '张酒馆法术牌，其消耗的铸币减少（1）枚$'), m => [{ operation: 'refresh-tavern', origin: 'effect', extraTavernSpells: n(m[1]), extraSpellDiscount: n('1') }]],
    [/^在本局对战中，酒馆中随从的铸币消耗为（2）枚$/, () => [{ operation: 'set-tavern-minion-cost', amount: n('2'), duration: 'match', targets: shopAll }]],
    [/^在本回合中，你的战吼额外触发一次$/, () => [{ operation: 'add-trigger-repeats', family: 'battlecry', count: n('1'), duration: 'current-turn', targets: player }]],
    [new RegExp('^在本回合中，酒馆法术消耗的铸币减少（' + N + '）枚$'), m => [{ operation: 'reduce-cost', appliesTo: 'tavern-spell', amount: n(m[1]), duration: 'current-turn', targets: player }]],
    [new RegExp('^在本局对战中，酒馆额外提供一个具有\\+' + N + '/\\+' + N + '的随从$'), m => [{ operation: 'add-tavern-offer-slot', attack: n(m[1]), health: n(m[2]), duration: 'match', targets: shopAll }]],
    [new RegExp('^在本局对战中，使酒馆中的随从获得\\+' + N + '/\\+' + N + '$'), m => [{ operation: 'persistent-shop-stats', attack: n(m[1]), health: n(m[2]), duration: 'match', targets: shopAll }]],
    [/^酒馆中始终会有7张牌$/, () => [{ operation: 'set-tavern-card-count', count: n('7'), duration: 'match', targets: shopAll }]],
    [/^使所有友方随从获得等同于你当前等级的攻击力$/, () => [{ operation: 'add-stat', stat: 'attack', amount: { from: 'current-owner-tavern-tier' }, targets: boardAll(), duration: 'permanent' }]],
    [/^获得1枚铸币，在回合结束时，将本牌移回你的手牌$/, () => [{ operation: 'gain-gold', amount: n('1'), targets: player }, { operation: 'return-source-to-hand', trigger: 'owner-turn-end' }]],
    [/^在回合结束时，将本牌移回你的手牌$/, () => [{ operation: 'return-source-to-hand', trigger: 'owner-turn-end' }]],
    [/^在本局对战的剩余时间内，你的英雄技能会在使用时额外触发一次$/, () => [{ operation: 'add-hero-power-uses', extra: 1, duration: 'match', targets: player }]],
    [/^一个随机友方随从获得另一个友方随从的属性值$/, () => [{ operation: 'transfer-stats', from: friendly(), targets: friendly({ selector: 'random' }), random: true }]],
    [new RegExp('^随机施放' + N + '个酒馆法术$'), m => [{ operation: 'cast-tavern-spell', count: n(m[1]), random: true, doesNotCreateHandCard: true }]],
    [/^使一个友方随从获得“在你的回合结束时，获得\+(\{[0-5]\}|\d+)\/\+(\{[0-5]\}|\d+)。?”$/, m => [{ operation: 'attach-turn-end-effect', targets: friendly(),
      effect: { operation: 'add-stats', attack: n(m[1]), health: n(m[2]), duration: 'permanent' } }]],
    [/^选择一个随从，在酒馆中添加(一|两)个与其同类型的随从$/, m => [{ operation: 'add-tavern-minions', count: n(m[1]), pool: { raceFrom: 'selected-minion' }, targets: anyMinion }]],
    [/^选择一个随从，将酒馆中的所有随从变形成为原有等级的所选类型的随从$/, () => [{ operation: 'transform-shop-cards-to-selected-type', preserveTier: true, targets: shopAll, selected: anyMinion }]],
    [/^选择一个等级6或以下的随从，将它的原始版复制加入你的随从池$/, () => [{ operation: 'add-original-copy-to-minion-pool', maximumTier: 6, targets: anyMinion }]],
    [/^选择一个友方随从，使其属性值翻倍$/, () => [{ operation: 'multiply-stats', multiplier: 2, targets: friendly() }]],
    [/^使其属性值翻倍$/, () => [{ operation: 'multiply-stats', multiplier: 2, targets: prevTarget }]],
    [/^使其(攻击力|生命值)翻倍$/, m => [{ operation: 'multiply-stat', stat: m[1] === '攻击力' ? 'attack' : 'health', multiplier: 2, targets: prevTarget }]],
    [/^选择一个友方随从，使其属性值翻倍$/, () => [{ operation: 'multiply-stats', multiplier: 2, targets: friendly() }]],
    [/^选择一个随从，在本回合中，在该随从在战斗之外获得属性值后，你的神明也会获得等量属性值$/, () => [{ operation: 'mirror-stat-gains', source: anyMinion, targets: boardAll({ family: 'deity' }), duration: 'current-turn', outsideCombatOnly: true }]],
    [/^将一个随从变形成为高一级的随从$/, () => [{ operation: 'transform-minion', tierDelta: 1, targets: anyMinion }]],
    [/^选择一张非金色的牌，将其移入你的手牌$/, () => [{ operation: 'move-card-to-hand', filter: { golden: false }, destination: 'HAND' }]],
    [/^选择一个随从，将其变形成为你发现的等级6的随从$/, () => [{ operation: 'transform-minion', into: { cardType: 'MINION', tier: 6, source: 'discovered' }, targets: anyMinion, random: true }]],
    [/^将其属性值变为30\/30$/, () => [{ operation: 'set-stats', attack: n('30'), health: n('30'), targets: prevTarget }]],
    [/^使其获得复生$/, () => [{ operation: 'grant-keyword', keyword: 'REBORN', targets: prevTarget }]],
    [/^选择一个随从，将其攻击力与生命值变为与你的战队中最高的数值相同$/, () => [{ operation: 'set-stats-to-warband-maximums', targets: friendly() }]],
    [/^选择一个友方随从，将其攻击力与生命值变为与你的战队中最高的数值相同$/, () => [{ operation: 'set-stats-to-warband-maximums', targets: friendly() }]],
    [/^你每控制一个海盗，随机偷取酒馆中的一张牌$/, () => [{ operation: 'steal-shop-card', countFrom: 'friendly-pirate-count', random: true, destination: 'HAND' }]],
    [/^将一个非金色的友方随从和酒馆中随机一个随从交换$/, () => [{ operation: 'swap-with-shop-minion', targets: friendly({ golden: false }), shopTarget: { owner: 'tavern', zone: 'SHOP', selector: 'random', count: 1 }, random: true }]],
    [/^转动尤格-萨隆的命运之轮$/, () => [{ operation: 'spin-wheel-of-yogg', random: true }]],
    [/^获取你上一个对手的战队中一个随机随从的一张原始版复制$/, () => [{ operation: 'copy-card', source: 'random-last-opponent-board-minion', originalForm: true, count: n('1'), destination: 'HAND', random: true }]],
    [/^使一个友方元素获得酒馆中生命值最高的随从的一半属性值$/, () => [{ operation: 'add-stats-from-shop-highest-health', fraction: 0.5, targets: friendly({ race: 'ELEMENTAL' }) }]],
    [new RegExp('^你此后的背靠背使随从额外获得\\+' + N + '/\\+' + N + '$'), m => [{ operation: 'increase-cast-quality', family: 'back-to-back', attack: n(m[1]), health: n(m[2]), duration: 'match', targets: player }]],
    [/^从4个小型饰品中选择一项并购买$/, () => [{ operation: 'offer-trinket-purchase', edition: 'lesser', offerCount: n('4') }]],
    [/^选择一个消耗（4）枚铸币或以下的(小型|大型)饰品并购买$/, m => [{ operation: 'offer-trinket-purchase', edition: m[1] === '小型' ? 'lesser' : 'greater', maximumCost: 4 }]],
    [/^传递一个非金色随从(?:（井边许愿者除外）)?$/, () => [{ operation: 'pass-card', recipient: 'teammate', targets: friendly({ golden: false }) }]],
    [/^随机获取一张你的队友多数随从的类型的随从牌，然后传递它$/, () => [{ operation: 'generate-card', pool: { cardType: 'MINION', raceFrom: 'teammate-majority-race' }, count: n('1'), random: true, destination: 'HAND' },
      { operation: 'pass-card', recipient: 'teammate', targets: prevTarget }]],
    [new RegExp('^你的队伍升级酒馆所需的铸币减少' + N + '枚$'), m => [{ operation: 'reduce-tavern-upgrade-cost', amount: n(m[1]), scope: 'team', targets: player }]],
    [new RegExp('^随机获取' + N + '张该类型的不同随从牌$'), m => [{ operation: 'generate-card', pool: { cardType: 'MINION', raceFrom: 'selected-minion', distinct: true }, count: n(m[1]), random: true, destination: 'HAND' }]],
    [/^选择一个随从，随机获取(一|2)张该类型的不同随从牌$/, m => [{ operation: 'generate-card', pool: { cardType: 'MINION', raceFrom: 'selected-minion', distinct: true }, count: n(m[1] === '一' ? '1' : '2'), random: true, destination: 'HAND', targets: anyMinion }]],
    [/^传递(?:这张牌|这些牌)$/, () => [{ operation: 'pass-card', recipient: 'teammate', targets: prevTarget }]],
    [/^随机获取一张野兽牌$/, () => [{ operation: 'generate-card', pool: { cardType: 'MINION', race: 'BEAST' }, count: n('1'), random: true, destination: 'HAND' }]],
    [/^持续(\d+)回合$/, m => { ctx.durationOverride = m[1] + '-turns'; return []; }],
    [new RegExp('^召唤(一|三)[条个只](\\d+)/(\\d+)(?:并具有(剧毒|嘲讽|圣盾|复生|风怒|烈毒))?的([^，]+?)$'), m => [{ operation: 'summon', identity: { name: m[5] }, attack: Number(m[2]), health: Number(m[3]),
      keywords: m[4] ? [keywordIds[m[4]] ?? 'VENOMOUS'] : [], count: n(m[1] === '一' ? '1' : '3'), destination: 'BOARD', capacity: 'current-board-limit' }]],
    [/^召唤一个该随从的复制$/, () => [{ operation: 'summon-copy', copyFrom: { selector: 'triggering-minion' }, count: n('1'), destination: 'BOARD', capacity: 'current-board-limit' }]],
    [/^召唤一个该随从的3\/3的复制$/, () => [{ operation: 'summon-copy', copyFrom: { selector: 'triggering-minion' }, setStats: { attack: 3, health: 3 }, count: n('1'), destination: 'BOARD', capacity: 'current-board-limit' }]],
    [/^随机召唤一个法力值消耗相同的随从$/, () => [{ operation: 'summon', pool: { cardType: 'MINION', cost: 'same-as-triggering-minion' }, count: n('1'), random: true, destination: 'BOARD', capacity: 'current-board-limit' }]],
    [/^在本场战斗中，该圣盾承受2次伤害才会破灭$/, () => [{ operation: 'set-divine-shield-hits', hits: 2, duration: 'combat', targets: prevTarget }]],
    [/^随机使(.+?)获得(.+)$/, m => { const target = subject(m[1]); return target ? stats(m[2], { ...target, selector: 'random' }).map(e => ({ ...e, random: true })) : null; }],
    [/^使其回到战场，并具有1点生命值$/, () => [{ operation: 'resurrect-minion', health: 1, targets: { selector: 'triggering-minion' } }]],
    [/^使其回到战场，并具有所有生命值和附加效果$/, () => [{ operation: 'resurrect-minion', keepFullHealthAndEnchantments: true, targets: { selector: 'triggering-minion' } }]],
    [/^将其复活$/, () => [{ operation: 'resurrect-minion', targets: { selector: 'triggering-minion' } }]],
    [/^防止这些伤害$/, () => [{ operation: 'prevent-lethal-damage', targets: { owner: 'self', zone: 'HERO' } }]],
    [/^使其在本回合中免疫$/, () => [{ operation: 'grant-immunity', duration: 'current-turn', targets: { owner: 'self', zone: 'HERO' } }]],
    [/^将其消灭$/, () => [{ operation: 'destroy-entity', targets: { selector: 'triggering-minion' } }]],
    [/^使其获得(.+)$/, m => stats(m[1], prevTarget)],
    [/^获得@枚铸币$/, () => [{ operation: 'gain-gold', amount: n('{0}'), targets: player }]],
    [/^使你的随从获得\+@攻击力$/, () => [{ operation: 'add-stat', stat: 'attack', amount: n('{0}'), targets: boardAll(), duration: 'permanent' }]],
    [/^随机获取一张你的队友多数随从的类型的随从牌$/, () => [{ operation: 'generate-card', pool: { cardType: 'MINION', raceFrom: 'teammate-majority-race' }, count: n('1'), random: true, destination: 'HAND' }]],
    [/^传递它$/, () => [{ operation: 'pass-card', recipient: 'teammate', targets: prevTarget }]],
    [/^在本回合中，在该随从在战斗之外获得属性值后，你的神明也会获得等量属性值$/, () => [{ operation: 'mirror-stat-gains', source: anyMinion, targets: boardAll({ family: 'deity' }), duration: 'current-turn', outsideCombatOnly: true }]],
    [/^每场战斗中，在(\d+)个友方畸变怪死亡后，唤醒一个\{1\}\/\{2\}的\{5\}$/, m => [{ operation: 'awaken-minion', trigger: 'friendly-aberration-died', perCombat: true, threshold: Number(m[1]), attack: n('{1}'), health: n('{2}'), cardDbfId: n('{5}'), destination: 'COMBAT_BOARD' }]],
    [/^将一个非金色友方随从移回你的手牌$/, () => [{ operation: 'return-to-hand', targets: friendly({ golden: false }), destination: 'HAND' }]],
    [/^吞噬酒馆中的所有随从，使你的随从获得其属性值$/, () => [{ operation: 'consume-shop-minions', count: 'all', targets: shopAll }, { operation: 'add-stats-from-consumed', targets: boardAll() }]],
    [/^选择一个酒馆中的随从$/, () => [{ operation: 'select-target', targets: { owner: 'tavern', zone: 'SHOP', cardType: 'MINION', count: 1, requiresCurrentLegalOptions: true } }]],
    [/^选择一个随从$/, () => [{ operation: 'select-target', targets: anyMinion }]],
    [/^直到下个回合，使一个随机友方随从获得选中随从的(双倍)?属性值$/, m => [{ operation: 'add-stats-from-selected', multiplier: m[1] ? 2 : 1, duration: 'until-next-owner-turn', random: true, targets: friendly({ selector: 'random' }) }]],
    [/^在本局对战中，使酒馆中该类型的随从获得\+(\{[0-5]\}|\d+)\/\+(\{[0-5]\}|\d+)$/, m => [{ operation: 'persistent-shop-stats', attack: n(m[1]), health: n(m[2]), duration: 'match', race: 'from-selected-minion', targets: shopAll }]],
    [/^获取相同类型的另一张随从牌$/, () => [{ operation: 'generate-card', pool: { cardType: 'MINION', raceFrom: 'selected-minion', distinct: true }, count: n('1'), random: true, destination: 'HAND' }]],
    [/^发现一个你的多数随从的类型的随从$/, () => [disc({ cardType: 'MINION', raceFrom: 'majority-friendly-race' })]],
    [/^发现一张等级(@)的酒馆法术牌$/, () => [disc({ cardType: 'BATTLEGROUND_SPELL', tier: tier('@') })]],
    [new RegExp('^随机获取一张消耗为（' + N + '）或以上的酒馆法术牌$'), m => [{ operation: 'generate-card', pool: { cardType: 'BATTLEGROUND_SPELL', minimumCost: n(m[1]) }, count: n('1'), random: true, destination: 'HAND' }]],
    [/^无法使用$/, () => [{ operation: 'mark-unplayable', until: 'chest-opens' }]],
    [/^(\d+)回合后，打开宝箱并随机获取一张具有类型的金色随从牌$/, m => [{ operation: 'generate-card', pool: { cardType: 'MINION', golden: true, requiresRace: true }, count: n('1'), random: true, destination: 'HAND', afterOwnerTurns: Number(m[1]) }]],
    [/^每当你的队伍使用金色随从牌时，你和你的队友均会获取三连奖励$/, () => [{ operation: 'grant-triple-reward', trigger: 'team-golden-minion-played', recipients: ['self', 'teammate'], reward: 'standard-triple-discover', count: n('1') }]],
    [/^偷取酒馆中的所有(?:卡牌|随从)$/, () => [{ operation: 'steal-shop-card', count: 'all', destination: 'HAND', targets: { owner: 'tavern', zone: 'SHOP', count: 'all' } }]],
    [/^使(.+?)获得(.+)$/, m => { const target = subject(m[1]); return target ? stats(m[2], target) : null; }],
    [/^随机触发友方的战吼，亡语和进击效果各一个$/, () => ['battlecry', 'deathrattle', 'rally'].map(family => ({ operation: 'trigger-effect', effectFamily: family, selector: 'random-friendly', count: 1, random: true }))],
    [/^召唤一个1\/1并具有烈毒的草苗刺客，使其立即攻击$/, () => [{ operation: 'summon', identity: { name: '草苗刺客' }, attack: 1, health: 1, keywords: ['VENOMOUS'], count: n('1'), destination: 'COMBAT_BOARD', attackImmediately: true }]],
    [/^冻结所有敌方随从$/, () => [{ operation: 'freeze-minions', targets: { owner: 'enemy', zone: 'BOARD', count: 'all' } }]],
    [/^在本局对战中，在酒馆刷新后，施放意外之果$/, () => [{ operation: 'schedule-cast-on-event', event: 'tavern-refreshed', spellName: '意外之果', duration: 'match', targets: player }]],
    [/^如果这张牌在你的手牌中，每个回合都会随机变成一张来自小型时空扭曲的消耗为2的牌$/, () => [{ operation: 'transform-source-each-turn', condition: 'source-in-hand', pool: { source: 'lesser-timewarp', cost: 2 }, random: true }]],
    [/^触发风暴之力效果$/, () => [{ operation: 'open-hero-power-choice', sourceHeroPowerId: 'BG20_HERO_202p', choiceCount: 2, targets: player }]],
    [/^将一个敌方随从的一张复制置入你的手牌$/, () => [{ operation: 'copy-card', targets: { owner: 'enemy', zone: 'BOARD', cardType: 'MINION', count: 1, requiresCurrentLegalOptions: true }, count: n('1'), destination: 'HAND', capacity: 'current-hand-limit' }]],
    [new RegExp('^你的对手获取' + N + '张幸运币$'), m => [{ operation: 'generate-card', cardName: '幸运币', count: n(m[1]), destination: 'HAND', recipient: 'opponent', targets: { owner: 'opponent', zone: 'PLAYER' } }]],
    [new RegExp('^发现一张法力值消耗为（' + N + '）的随从牌$'), m => [disc({ cardType: 'MINION', manaCost: n(m[1]) })]],
    [new RegExp('^复原' + N + '个法力水晶$'), m => [{ operation: 'refresh-mana-crystals', amount: n(m[1]), targets: player }]],
    [/^抽一张随从牌$/, () => [{ operation: 'draw-card', pool: { cardType: 'MINION' }, count: n('1'), destination: 'HAND', capacity: 'current-hand-limit' }]],
    [new RegExp('^获取' + N + '张它的复制$'), m => [{ operation: 'copy-card', source: 'last-drawn-card', count: n(m[1]), destination: 'HAND', capacity: 'current-hand-limit', targets: prevTarget }]],
    [new RegExp('^随机施放使随从获得\\+' + N + '/\\+' + N + '的“炎霸术”，直到击中调酒师或你的英雄$'), m => [{ operation: 'repeatedly-cast-random-stat-buff', spellName: '炎霸术', attack: n(m[1]), health: n(m[2]), targets: { owner: 'any', zone: 'BOARD_OR_SHOP', cardType: 'MINION', selector: 'random', count: 1 }, until: 'hits-bartender-or-owner-hero', random: true, duration: 'permanent' }]],
  ];
}

function parse(printed, facts) {
  const slotsOf = printed.scriptSlots ?? [];
  const ctx = {
    n: token => {
      if (token.startsWith('{')) {
        const slot = Number(token[1]) + 1;
        return { slot, value: null, basis: 'current-script-slot', printedDefault: slotsOf[slot - 1] ?? null };
      }
      return { value: numerals[token] ?? Number(token), basis: 'printed-literal' };
    },
  };
  let text = clean(printed.templateText ?? printed.text).replace(/。”/g, '”');
  const slotRef = (slot, printedDefault = null) => ({ slot, value: null, basis: 'current-script-slot', printedDefault });
  if (facts?.identity?.cardId === 'BG23_018t' && text === 'Givecertainfriendlyminions+{0}/+{1}.') {
    const targets = boardAll({ race: 'QUILBOAR' });
    return {
      trigger: 'spell-cast',
      effects: [{
        operation: 'add-stats',
        attack: slotRef(1, 0),
        health: slotRef(2, 0),
        targets,
        duration: 'permanent',
        sourceCardIds: ['BG23_018', 'BG23_018_G'],
      }],
      secret: false,
      ctx,
    };
  }
  if (!text || /[A-Za-z]{4}/.test(text) || /废案/.test(text)) return null;
  for (const [pattern, apply] of notes) { const hit = pattern.exec(text); if (hit) { apply(ctx, hit); text = text.replace(pattern, ''); } }
  if (/（[^）]*[！。][^）]*）/.test(text)) return null;
  let trigger = 'spell-cast', secret = false;
  const secretMatch = /^奥秘：(?:当|在)(.+?)(?:时|后)，(.+)$/.exec(text);
  if (secretMatch) {
    trigger = secretTriggers.get(secretMatch[1]);
    if (!trigger) return null;
    secret = true; text = secretMatch[2];
  }
  const lead = /^(战斗开始时|购买时施放|在你的回合结束时，|复仇（([一二三四五六七八九十\d]|\{[0-5]\})）)[：]?(.+)$/.exec(text);
  if (lead) {
    trigger = lead[1] === '战斗开始时' ? 'combat-start' : lead[1] === '购买时施放' ? 'tavern-card-purchased'
      : lead[1].startsWith('在你的回合') ? 'owner-turn-end' : 'avenge';
    if (lead[2]) ctx.avenge = ctx.n(lead[2]);
    text = lead[3];
  }
  const second = /^购买时施放将“(.+)”变为你的第二英雄技能。?$/.exec(clean(printed.templateText ?? printed.text));
  if (second) {
    const links = (facts.identity?.relations ?? []).filter(link => link.status === 'linked' && link.kind === 'BACON_EVOLUTION_CARD_ID');
    const hero = links.length === 1 ? records[links[0].cardId] : null;
    if (!hero || hero.identity.dbfId !== links[0].dbfId || hero.printed.type !== 'HERO_POWER' || clean(hero.printed.name) !== second[1]) return null;
    return { trigger: 'tavern-card-purchased', effects: [{ operation: 'grant-second-hero-power', cardId: hero.identity.cardId, dbfId: hero.identity.dbfId,
      heroPowerName: second[1], targets: player }], secret: false, ctx };
  }
  const table = clauseTable(ctx);
  const effects = [];
  for (const sentence of text.split(/[。！]/).filter(Boolean)) {
    for (const part of sentence.split(/，?然后|，?并(?=使其|将其|保留)/).filter(Boolean)) {
      let produced = null;
      for (const [pattern, build] of table) {
        const match = pattern.exec(part);
        if (match && (produced = build(match))) break;
      }
      if (!produced) return null;
      const previous = effects[effects.length - 1];
      for (const effect of produced) {
        if (effect.targets === prevTarget && previous?.targets) effect.targets = { ...previous.targets, selector: previous.targets.selector ?? 'same-as-previous-effect' };
        effects.push(effect);
      }
    }
  }
  if (!effects.length) return null;
  return { trigger, effects, secret, ctx };
}

const SPELL_CLAUSE_CACHE = new Map();

function buildSpellClauseRule(facts, printed) {
  const branches = clean(printed.templateText ?? printed.text).split(/(?<=[。！）”])@/);
  const parsed = [];
  for (const branch of branches) {
    const copy = { ...printed, templateText: branch, text: branch };
    const result = parse(copy, facts);
    if (!result) return null;
    parsed.push(result);
  }
  // “@” 两个分支只是客户端按槽位显示的两种文案：要求两支操作序列一致（仅数值写法不同），取信息最完整的最后一支。
  if (parsed.length > 1 && !parsed.every(branch => JSON.stringify(branch.effects.map(effect => effect.targets)) === JSON.stringify(parsed[0].effects.map(effect => effect.targets)))) return null;
  const { trigger, effects, secret, ctx } = parsed[parsed.length - 1];
  const bind = value => {
    if (Array.isArray(value)) return value.map(bind);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, bind(entry)]));
  };
  const timed = [];
  for (const effect of effects) timed.push({ ...effect, trigger: effect.trigger ?? trigger });
  if (ctx.repeat) {
    for (const effect of effects) timed.push({ ...effect, trigger: 'owner-turn-start', cadence: ctx.repeat.cadence, repeatOfCast: true });
  }
  const events = [...new Set(timed.map(effect => effect.trigger))];
  return {
    triggers: events.map(event => ({ event, owner: 'self', ...(secret ? { secret: true } : {}) })),
    targets: timed.find(effect => effect.targets)?.targets ?? player,
    duration: ctx.durationOverride ?? (ctx.repeat ? 'match' : 'immediate'),
    random: timed.some(effect => effect.random === true),
    ...(ctx.condition ? { condition: ctx.condition } : {}),
    ...(ctx.growth ? { growth: ctx.growth } : {}),
    ...(ctx.scaling ? { scaling: ctx.scaling } : {}),
    ...(ctx.remaining ? { remaining: ctx.remaining } : {}),
    ...(ctx.avenge ? { counter: { threshold: ctx.avenge, scope: 'combat', advancesOn: 'friendly-minion-died', reset: 'on-payout' } } : {}),
    effects: bind(timed).map((effect, sequence) => ({ ...effect, sequence })),
    executionStatus: timed.some(effect => effect.targets?.requiresCurrentLegalOptions) ? 'requires-current-legal-option' : 'automatic-on-source-event',
    observationRequired: ['current-owned-spell-and-legal-options', 'observed-source-linked-result'],
  };
}

function spellClauseRule(facts, live = null) {
  const { identity, printed } = facts ?? {};
  const fixed = catalogRecordsFor(facts)[identity?.cardId];
  if (!fixed || fixed.identity.dbfId !== identity.dbfId || !['SPELL', 'BATTLEGROUND_SPELL'].includes(printed?.type)
      || printed.type !== fixed.printed.type || printed.set !== fixed.printed.set
      || clean(printed.templateText ?? printed.text) !== clean(fixed.printed.templateText ?? fixed.printed.text)
      || fixed.printed.scriptSlots.some((value, index) => (printed.scriptSlots?.[index] ?? null) !== value)) return null;
  const tags = printed.rawTags ?? {};
  if (tags.QUEST === 1 || tags.SIDE_QUEST === 1 || tags.BACON_IS_BOB_QUEST === 1) return null;
  const cacheKey = `${facts?.availability?.rulesetId ?? 'base'}:${identity.cardId}`;
  let cached = SPELL_CLAUSE_CACHE.get(cacheKey);
  if (cached === undefined) {
    cached = buildSpellClauseRule(facts, printed);
    SPELL_CLAUSE_CACHE.set(cacheKey, cached);
  }
  if (!cached) return null;
  const seenCost = live?.current?.cost;
  const cost = printed.type === 'BATTLEGROUND_SPELL'
    ? { type: 'gold', value: Number.isSafeInteger(seenCost) && seenCost >= 0 ? seenCost : null, basis: 'current-cost', printedDefault: printed.cost }
    : { type: 'none', value: 0, basis: 'generated-or-suboption-spell' };
  return { ...structuredClone(cached), cost };
}

module.exports = { spellClauseRule, stats };
