'use strict';

// 组合式随从子句解析：把随从文字拆成 [触发头] + [动作] + [括号里的计数/限次说明] + [后置修饰句]。
// 每一句都必须被识别，任何一句不认识整张卡返回 null；身份必须与卡库完全一致。
const { records } = require('./card-catalog.json');
const season260747Records = require('./card-catalog-37.2.2-260747.json').records;
const catalogRecordsFor = facts => facts?.availability?.rulesetId === 'hsdata-260747-37.2.2' ? season260747Records : records;
const { statAndKeywordOperations } = require('./attachment-stat-rules');
const base = require('./minion-event-rules');
const { resourceOrDamage, statTarget, fixedSummon, minionTargets, amount, subsetCount, tribes, race, ownSource, linkedNamedCard, number } = base;

const clean = value => String(value ?? '').replace(/<[^>]*>|\[x\]|\s/g, '');
const raceNames = [...tribes.keys()].join('|');
const REFUSED = new Set([
  'BG29_100_G', 'BG25_HERO_100pt', 'CRED_379', 'CRED_666', 'BG_CS2_200_G',
  'BG21_004_G', 'BG26_814_G', 'BG35_150t', 'BG35_150t_G', 'BG36_344_G', 'BG36_621_G',
  'BG25_044', 'BG25_044_G', 'BG31_HERO_811t', 'BG31_HERO_811t_G',
  'BGMinionAbilityTest', 'BGMinionAbilityTestCost', 'BG23_HERO_303pt', 'BG31_BOB',
  'RLK_070', 'RLK_Prologue_RLK_070', 'RLK_833', 'TB_BaconUps_309', 'EX1_577', 'TB_BaconUps_042',
]);
const keywordWord = '嘲讽|圣盾|剧毒|烈毒|复生|风怒|超级风怒|磁力|潜行|冲锋|突袭|神明';
const player = { owner: 'self', zone: 'PLAYER' };
const board = (extra = {}) => ({ owner: 'self', zone: 'BOARD', cardType: 'MINION', count: 'all', ...extra });
const tokenCount = token => token === '@' ? { value: null, basis: 'client-displayed-value' } : amount(token);

// ---------- 触发头（逗号形式） ----------
const subjectRace = `(?:(${raceNames})|随从)`;
const cardKind = `(元素|鱼人|纳迦|野兽|亡灵|机械|恶魔|海盗|龙|野猪人|亡语随从|战吼随从|随从|奇数等级的|偶数等级的|等级\\d+或以下的|等级\\d+或以上的|等级\\d+或更低的)?`;
const events = [
  [/^在你的回合结束时$/, () => ['owner-turn-end']], [/^在你的回合开始时$/, () => ['owner-turn-start']],
  [/^在每个回合结束时$/, () => ['any-turn-end']], [/^在每个回合开始时$/, () => ['any-turn-start']],
  [/^每(\d+|两|二|三)个回合，在回合(开始|结束)时$/, m => [m[2] === '开始' ? 'owner-turn-start' : 'owner-turn-end', { every: subsetCount(m[1]) }]],
  [/^每两个回合，在回合(开始|结束)时$/, m => [m[1] === '开始' ? 'owner-turn-start' : 'owner-turn-end', { every: 2 }]],
  [/^当你出售本随从时$/, () => ['source-sold']], [/^当你购买或发现本随从时$/, () => ['source-acquired']],
  [/^在本随从第一次被出售后$/, () => ['source-first-sold']], [/^在本随从被传递后$/, () => ['source-passed']],
  [/^在本随从被唤醒后$/, () => ['source-awakened']], [/^当本牌在你手牌中时，在一个不同的友方鱼人获得属性值后$/, () => ['other-friendly-murloc-gained-stats', { whileIn: 'HAND' }]],
  [/^每当本随从受到伤害时?$/, () => ['source-damaged']], [/^每当本随从即将受到伤害$/, () => ['source-about-to-be-damaged']],
  [/^每当本随从受到攻击时$/, () => ['source-attacked']], [/^在本随从攻击后$/, () => ['source-after-attack']],
  [/^在本随从消灭一个随从并存活下来后$/, () => ['source-killed-and-survived']], [/^每当本随从攻击并消灭一个随从时$/, () => ['source-attacked-and-killed']],
  [/^在本随从获得属性值后$/, () => ['source-gained-stats']], [/^每当本随从获得属性值时$/, () => ['source-gained-stats']],
  [/^每当本随从通过其他来源获得攻击力时$/, () => ['source-gained-attack-from-other-source']],
  [/^在你对本随从使用一张鲜血宝石后$/, () => ['blood-gem-applied-to-source']], [/^在鲜血宝石被用于本随从后$/, () => ['blood-gem-applied-to-source']],
  [/^每当一张鲜血宝石被用于本随从时$/, () => ['blood-gem-applied-to-source']],
  [/^每当你对本随从施放一个法术$/, () => ['spell-cast-on-source']], [/^每当法术被施放在本随从身上$/, () => ['spell-cast-on-source']],
  [new RegExp('^在你使用一张' + cardKind + '牌后$'), m => ['owner-card-played', { filter: m[1] ?? 'any' }]],
  [/^在你使用一张等级(\{\d\}|\d+)的随从牌后$/, m => ['owner-card-played', { tier: amount(m[1]) }]],
  [new RegExp('^每当你使用一张' + cardKind + '牌时?$'), m => ['owner-card-played', { filter: m[1] ?? 'any' }]],
  [/^在你使用一张在本回合中使用过的随从牌后$/, () => ['owner-repeat-minion-played']],
  [/^每当你使用一张(?:攻击力小于本随从的随从)牌$/, () => ['owner-weaker-minion-played']],
  [new RegExp('^在你购买(?:一个|一张)?' + cardKind + '(?:随从牌?|牌)后$'), m => ['owner-card-bought', { filter: m[1] ?? 'any' }]],
  [/^在你购买一个酒馆法术后$/, () => ['owner-tavern-spell-bought']],
  [/^每当你购买消耗[（(]?(\d+)[）)]?枚铸币的酒馆法术牌时$/, m => ['owner-tavern-spell-bought', { cost: Number(m[1]) }]],
  [new RegExp('^在你购买一个' + subjectRace + '后$'), m => ['owner-minion-bought', m[1] ? { race: tribes.get(m[1]) } : {}]],
  [new RegExp('^在你购买' + number + '张牌后$'), m => ['owner-card-bought-count', { threshold: amount(m[1]) }]],
  [new RegExp('^一旦你购买了' + number + '张牌$'), m => ['owner-card-bought-count', { threshold: amount(m[1]) }]],
  [new RegExp('^在你花掉' + number + '枚铸币后$'), m => ['owner-gold-spent', { threshold: amount(m[1]) }]],
  [new RegExp('^每当你花掉' + number + '枚铸币$'), m => ['owner-gold-spent', { threshold: amount(m[1]) }]],
  [new RegExp('^在你刷新' + number + '次后$'), m => ['owner-refresh-count', { threshold: amount(m[1]) }]],
  [new RegExp('^每当你刷新' + number + '次$'), m => ['owner-refresh-count', { threshold: amount(m[1]) }]],
  [new RegExp('^在酒馆刷新' + number + '次后$'), m => ['owner-refresh-count', { threshold: amount(m[1]) }]],
  [new RegExp('^在你获得铸币' + number + '次后$'), m => ['owner-gold-gained-count', { threshold: amount(m[1]) }]],
  [/^在你施放(?:一个)?(?:酒馆)?法术后$/, () => ['owner-spell-cast']], [/^每当你施放一个(?:酒馆)?法术时?$/, () => ['owner-spell-cast']],
  [new RegExp('^在你施放' + number + '个(酒馆法术|塑造法术的法术)后$'), m => ['owner-spell-cast-count', { threshold: amount(m[1]), spell: m[2] }]],
  [new RegExp('^在你召唤一个' + subjectRace + '后$'), m => ['friendly-minion-summoned', m[1] ? { race: tribes.get(m[1]) } : {}]],
  [new RegExp('^在战斗中，在你召唤(?:一个|一只|一条)' + subjectRace + '后$'), m => ['friendly-minion-summoned', { phase: 'combat', ...(m[1] ? { race: tribes.get(m[1]) } : {}) }]],
  [new RegExp('^在战斗中，在你召唤一个不同的随从后$'), () => ['friendly-minion-summoned', { phase: 'combat', different: true }]],
  [new RegExp('^在战斗中，在你召唤' + number + '个随从后$'), m => ['friendly-minion-summoned-count', { phase: 'combat', threshold: amount(m[1]) }]],
  [new RegExp('^在战斗中，每当你召唤一个随从$'), () => ['friendly-minion-summoned', { phase: 'combat' }]],
  [new RegExp('^每当你召唤一个' + subjectRace + '$'), m => ['friendly-minion-summoned', m[1] ? { race: tribes.get(m[1]) } : {}]],
  [new RegExp('^每当你召唤一只(' + raceNames + ')$'), m => ['friendly-minion-summoned', { race: tribes.get(m[1]) }]],
  [new RegExp('^在你召唤一只(' + raceNames + ')后$'), m => ['friendly-minion-summoned', { race: tribes.get(m[1]) }]],
  [/^当你在战斗中有空位时$/, () => ['combat-board-has-space']],
  [new RegExp('^在你出售一个' + subjectRace + '后$'), m => ['owner-minion-sold', m[1] ? { race: tribes.get(m[1]) } : {}]],
  [new RegExp('^在你出售' + number + '个(' + raceNames + ')后$'), m => ['owner-minion-sold-count', { threshold: amount(m[1]), race: tribes.get(m[2]) }]],
  [/^在你出售一个等级(\d+)的随从后$/, m => ['owner-minion-sold', { tier: Number(m[1]) }]],
  [new RegExp('^在你出售' + number + '个元素后$'), m => ['owner-minion-sold-count', { threshold: amount(m[1]), race: 'ELEMENTAL' }]],
  [new RegExp('^在一个友方' + subjectRace + '死亡后$'), m => ['friendly-minion-died', m[1] ? { race: tribes.get(m[1]) } : {}]],
  [new RegExp('^每当一个友方' + subjectRace + '死亡$'), m => ['friendly-minion-died', m[1] ? { race: tribes.get(m[1]) } : {}]],
  [new RegExp('^每当一只友方(' + raceNames + ')死亡$'), m => ['friendly-minion-died', { race: tribes.get(m[1]) }]],
  [new RegExp('^在一只友方(' + raceNames + ')死亡后$'), m => ['friendly-minion-died', { race: tribes.get(m[1]) }]],
  [new RegExp('^在另一个友方(' + raceNames + ')死亡后$'), m => ['other-friendly-minion-died', { race: tribes.get(m[1]) }]],
  [new RegExp('^每当另一个友方(' + raceNames + ')死亡时$'), m => ['other-friendly-minion-died', { race: tribes.get(m[1]) }]],
  [/^在一个友方(亡语|嘲讽)随从死亡后$/, m => ['friendly-minion-died', { keyword: m[1] === '亡语' ? 'DEATHRATTLE' : 'TAUNT' }]],
  [/^在一个不同的友方亡语随从在战斗中死亡后$/, () => ['other-friendly-deathrattle-minion-died', { phase: 'combat' }]],
  [/^在一个友方随从复生后$/, () => ['friendly-minion-reborn']],
  [/^在一个友方随从失去圣盾后$/, () => ['friendly-divine-shield-lost']],
  [/^在一个友方随从攻击后$/, () => ['friendly-minion-attacked-after']], [/^在一个友方进击随从攻击后$/, () => ['friendly-rally-minion-attacked-after']],
  [new RegExp('^每当一个友方' + subjectRace + '攻击时$'), m => ['friendly-minion-attacks', m[1] ? { race: tribes.get(m[1]) } : {}]],
  [new RegExp('^每当一条友方的龙攻击时$'), () => ['friendly-minion-attacks', { race: 'DRAGON' }]],
  [/^每当一个友方随从攻击时$/, () => ['friendly-minion-attacks']],
  [/^每当一个友方嘲讽随从受到攻击时$/, () => ['friendly-taunt-minion-attacked']],
  [/^每当一个友方随从受到攻击时$/, () => ['friendly-minion-attacked']],
  [/^在一个友方恶魔造成伤害后$/, () => ['friendly-demon-dealt-damage']],
  [/^在你触发一个(亡语|战吼)后$/, m => ['owner-' + (m[1] === '亡语' ? 'deathrattle' : 'battlecry') + '-triggered']],
  [new RegExp('^在你获取一张(鲜血宝石)后$'), () => ['owner-blood-gem-acquired']],
  [new RegExp('^在你获取' + number + '张牌后$'), m => ['owner-card-acquired-count', { threshold: amount(m[1]) }]],
  [/^每当你将(\d+)张牌置入你的手牌$/, m => ['owner-card-added-count', { threshold: Number(m[1]) }]],
  [new RegExp('^每当你获取' + number + '张海盗牌$'), m => ['owner-pirate-acquired-count', { threshold: amount(m[1]) }]],
  [/^在你的英雄受到伤害后$/, () => ['friendly-hero-damaged']], [/^每当你的英雄在你的回合受到伤害$/, () => ['friendly-hero-damaged-on-owner-turn']],
  [/^在你发现随从后$/, () => ['owner-minion-discovered']], [/^在你发现一个随从后$/, () => ['owner-minion-discovered']],
  [/^每当一个随从被吞食$/, () => ['minion-devoured']], [/^在你唤起一种新的元素后$/, () => ['owner-new-element-invoked']],
  [/^在你对一个随从使用你的英雄技能后$/, () => ['owner-hero-power-used-on-minion']],
  [/^在你对一个不同的友方随从施放法术后$/, () => ['owner-spell-cast-on-other-friendly-minion']],
  [/^在酒馆刷新后$/, () => ['tavern-refreshed']], [/^每当酒馆刷新时?$/, () => ['tavern-refreshed']],
  [/^每当你刷新(\d+)次$/, m => ['owner-refresh-count', { threshold: Number(m[1]) }]],

  [/^在你用“子弹上膛”移除一个随从后$/, () => ['owner-bullet-removed-minion']], [/^在你用“特邀侦探”猜中随从后$/, () => ['owner-detective-guess-correct']],
  [/^在一个塑造法术随从出现在酒馆中后$/, () => ['spellcraft-minion-offered']],
  [/^每当你获取一个你已有的随从$/, () => ['duplicate-minion-acquired']],
  [/^每当你使用一张具有战吼的牌$/, () => ['owner-battlecry-card-played']],
  [/^在你对一个随从施放法术后$/, () => ['owner-spell-cast-on-minion']],
  [/^在你磁力吸附本随从后$/, () => ['source-magnetized']], [/^每当你磁力吸附一个随从时$/, () => ['owner-minion-magnetized']],
  [/^每当你刷新(\d+)次$/, m => ['owner-refresh-count', { threshold: Number(m[1]) }]],
  [new RegExp('^在你施放' + number + '个法术后$'), m => ['owner-spell-cast-count', { threshold: amount(m[1]) }]],
  [new RegExp('^在你使用' + number + '张元素牌后$'), m => ['owner-card-played-count', { threshold: amount(m[1]), filter: '元素' }]],
  [/^在你用“子弹上膛”移除一个随从后$/, () => ['owner-bullet-removed-minion']],
  [/^每当你获取一张海盗牌$/, () => ['owner-pirate-acquired']], [/^每当你购买一个(海盗|元素)$/, m => ['owner-minion-bought', { race: tribes.get(m[1]) }]],
  [/^每当你即将召唤随从且你的战队放不下时$/, () => ['owner-summon-blocked-by-full-board']],
  [/^每当一个友方随从在战斗中失去一个额外关键词时$/, () => ['friendly-minion-lost-extra-keyword', { phase: 'combat' }]],
  [/^本随从第一次被使用或磁力吸附时$/, () => ['source-first-played-or-magnetized']],
  [/^在另一个友方纳迦获得生命值后$/, () => ['other-friendly-naga-gained-health']],
  [/^每当你的融合怪获得属性值时$/, () => ['friendly-amalgam-gained-stats']],
  [/^每当你手牌中或场上的不同的友方随从获得生命值时$/, () => ['other-friendly-minion-gained-health']],
  [/^每当友方随从在战斗阶段获得攻击力时$/, () => ['friendly-minion-gained-attack', { phase: 'combat' }]],
  [/^每当一条龙进入你的战队或酒馆时$/, () => ['dragon-entered-board-or-tavern']],
  [/^在你使用你的英雄技能后$/, () => ['owner-hero-power-used']],
  [/^在“翠绿魔珠”触发后$/, () => ['emerald-orb-triggered']], [/^在你使用一张“铸币”后$/, () => ['owner-coin-played']],
  [/^在你使用“变废为宝”后$/, () => ['owner-trash-to-treasure-used']],
  [/^在你召唤一个你当前等级的随从后$/, () => ['friendly-minion-summoned', { tier: 'current-tavern-tier' }]],
  [/^每当你的英雄即将受到伤害时$/, () => ['friendly-hero-about-to-be-damaged']],
  [/^在一个不同的友方随从获得属性值后$/, () => ['other-friendly-minion-gained-stats']],
  [/^每当波戈蒙斯塔攻击并消灭一个随从$/, () => ['source-attacked-and-killed']],
  [/^当本随从攻击并消灭一个随从时$/, () => ['source-attacked-and-killed']],
  [/^每场战斗中，在你消灭第二个随从后$/, () => ['owner-second-kill-each-combat']],
  [/^每有三只友方时空扭曲野猪死亡$/, () => ['friendly-timewarp-boar-died-count', { threshold: 3 }]],
  [/^每当你对机械施放法术$/, () => ['owner-spell-cast-on-mech']], [/^每当你对本随从施放一个法术$/, () => ['spell-cast-on-source']],
  [/^一旦本随从造成(\{\d\}|\d+)点伤害$/, m => ['source-damage-dealt-total', { threshold: amount(m[1]) }]],
  [/^每当酒馆刷新$/, () => ['tavern-refreshed']],
  [/^在战斗阶段中，每当你召唤一个(机械|野兽|随从)$/, m => ['friendly-minion-summoned', { phase: 'combat', ...(tribes.has(m[1]) ? { race: tribes.get(m[1]) } : {}) }]],
  [/^(\d+)回合后$/, m => ['after-owner-turns', { turns: Number(m[1]) }]],
  [/^在你传递酒馆法术牌后$/, () => ['owner-tavern-spell-passed']],
  [/^在你的队伍传递后$/, () => ['team-pass']], [/^在你的队友出售一个随从后$/, () => ['teammate-minion-sold']],
  [/^每回合中你的队伍第一次传递时$/, () => ['team-pass', { firstPerTurn: true }]],
  [/^在你弃掉一张牌后$/, () => ['owner-card-discarded']], [/^在你的英雄受到(\d+|\{\d\})点伤害后$/, () => ['friendly-hero-damaged-count']],
  [/^每当你对一个不同的随从磁力吸附时$/, () => ['other-minion-magnetized']],
  [/^当塑造法术的法术被用于本随从时$/, () => ['spellcraft-targets-self']],
  [/^在你从手牌中对一个随从施放塑造法术的法术后$/, () => ['owner-spellcraft-cast-from-hand-on-minion']],
  [/^在一条不同的友方的龙获得攻击力后$/, () => ['other-friendly-dragon-gained-attack']],
  [/^当你“吞噬”本随从时$/, () => ['source-devoured']],
  [/^每场战斗中，在本随从(第一次|前两次)受到伤害并存活下来后$/, m => ['source-damaged-and-survived', { scope: 'combat', limit: m[1] === '第一次' ? 1 : 2 }]],
  [/^在本随从攻击并消灭一个随从后$/, () => ['self-attack-kills-minion']],
];

function parseHeader(sentence) {
  let combat = false;
  let rest = sentence;
  const periodic = /^每(\d+|两|二|三)个回合，在回合(开始|结束)时[，]?(.*)$/.exec(rest);
  if (periodic) {
    return { event: periodic[2] === '开始' ? 'owner-turn-start' : 'owner-turn-end', extra: { every: subsetCount(periodic[1]) }, rest: periodic[3], combat };
  }
  const commas = [];
  for (let i = 0; i < rest.length; i++) if (rest[i] === '，') commas.push(i);
  for (const index of commas.slice(0, 3)) {
    const head = rest.slice(0, index);
    for (const [pattern, build] of events) {
      const hit = pattern.exec(head);
      if (!hit) continue;
      const [event, extra = {}] = build(hit);
      return { event, extra, rest: rest.slice(index + 1), combat };
    }
  }
  return null;
}

const COLON_EVENT = { 战吼: 'battlecry', 亡语: 'deathrattle', 进击: 'rally', 战斗开始时: 'combat-start', 暴怒: 'frenzy', 超杀: 'overkill' };

const conditions = [
  [/^本随从在上一场战斗中存活下来$/, 'source-survived-last-combat'], [/^你有未花费的铸币$/, 'owner-has-unspent-gold'],
  [/^你没有具有圣盾的随从$/, 'owner-has-no-divine-shield-minion'], [/^你输掉了上一场战斗$/, 'owner-lost-last-combat'],
  [/^你控制着其他鱼人$/, 'owner-controls-other-murloc'], [/^你控制着(\d+)个不同类型的随从$/, 'owner-controls-distinct-types'], [/^你控制着(\d)个不同类型的随从$/, 'owner-controls-distinct-types'],
];

// ---------- 动作（header 之后的一句） ----------
function sourceStat(phrase) {
  const map = {
    其: 'triggering-minion', 目标的: 'attack-target', 被消灭随从的: 'killed-minion', 其余选项的: 'other-discover-options',
    酒馆中最右边的随从的: 'rightmost-shop-minion', 酒馆中生命值最高的随从的: 'highest-health-shop-minion',
    你购买的上一个随从的: 'last-bought-minion', 你在本回合中出售的所有随从的: 'all-sold-this-turn', 你手牌中攻击力最高的随从牌的: 'highest-attack-hand-minion',
    不同类型的3个友方随从的: 'three-distinct-type-friendly-minions', 战场上最高的: 'highest-on-board', 你的随从中最高的: 'highest-friendly',
  };
  return map[phrase] ?? null;
}
function resolveName(sourceCard, name) {
  const found = linkedNamedCard(sourceCard, name);
  return found ? found.identity.cardId : null;
}
// 召唤物：优先同名唯一链接；其次按“关联卡牌”里唯一以该名结尾的真实随从（金色来源取金色版）；魔像/触手无链接时仅标记类别，不伪造卡号。
const linkKinds = ['battlegroundsRelatedCard', 'BACON_GUIDE_RELATED_CARD', 'BACON_EVOLUTION_CARD_ID'];
const linkedCards = card => (card?.identity.relations ?? []).filter(link => link.status === 'linked' && linkKinds.includes(link.kind)).map(link => records[link.cardId]).filter(Boolean);
function resolveTokenOrFamily(sourceCard, label) {
  const id = resolveName(sourceCard, label);
  if (id) return { cardId: id };
  const pool = [...new Set([...linkedCards(sourceCard), ...linkedCards(records[sourceCard.identity.normalId])].filter(card =>
    card.printed.type === 'MINION' && card.identity.form !== 'golden' && String(card.printed.name).replace(/<[^>]*>|\s/g, '').endsWith(label)))];
  if (pool.length === 1) {
    const golden = sourceCard.identity.form === 'golden' ? records[pool[0].identity.goldenId] : null;
    return { cardId: (golden ?? pool[0]).identity.cardId };
  }
  if (pool.length === 0 && (label === '魔像' || label === '触手')) return { tokenFamily: label === '魔像' ? 'golem' : 'tentacle' };
  return null;
}
function shadowId(sourceCard, attack) {
  const base = resolveName(sourceCard, '影子');
  if (!base) return null;
  return ['BG29_875t', 'BG29_875_Gt'].find(id => records[id]?.printed.attack === Number(attack) && records[id].printed.name === '影子') ?? null;
}
function apeId(sourceCard) {
  const linked = [...new Set([...linkedCards(sourceCard), ...linkedCards(records[sourceCard.identity.normalId])].filter(card => card.printed.name === '黄金猿'))];
  if (linked.length === 1) return linked[0].identity.cardId;
  return resolveName(sourceCard, '黄金猿');
}
function linkedMinion(sourceCard, name, golden = false) {
  const found = [...new Set([...linkedCards(sourceCard), ...linkedCards(records[sourceCard.identity.normalId])])].filter(card =>
    card.printed.type === 'MINION' && card.printed.name === name && (!golden || card.identity.form === 'golden'));
  return found.length === 1 ? found[0].identity.cardId : null;
}
function questRewardGoldCard(goldAmount) {
  const id = goldAmount === 8 ? 'BG24_HERO_100_Buddyt' : goldAmount === 16 ? 'BG24_HERO_100_Buddy_Gt' : null;
  return id && records[id]?.printed.type === 'SPELL' ? id : null;
}

function actionTable(ctx) {
  const A = (operation, fields = {}) => ({ operation, ...fields });
  const sourceCard = ctx.source;
  const gain = (stat, from, fields = {}) => [A('add-stats-from', { stat, from, ...fields, targets: ownSource })];
  return [
    // 自身增益
    [new RegExp('^获得(其|目标的|被消灭随从的|其余选项的|酒馆中最右边的随从的|酒馆中生命值最高的随从的|你购买的上一个随从的|你在本回合中出售的所有随从的|你手牌中攻击力最高的随从牌的|不同类型的3个友方随从的|战场上最高的|你的随从中最高的)(?:(双倍|两倍的?|一半)的?)?(最大)?(属性值|攻击力|生命值)$'),
      m => { const from = sourceStat(m[1]); return from ? gain(m[4] === '攻击力' ? 'attack' : m[4] === '生命值' ? 'health' : 'both', from,
        { multiplier: m[2] === '一半' ? 0.5 : m[2] ? 2 : 1, ...(m[3] ? { basis: 'maximum' } : {}) }) : null; }],
    [/^获得(?:(双倍|两倍的?)的?)?等同于(你当前等级|其等级|本随从攻击力)(两倍|双倍)?的(属性值|攻击力|生命值)$/, m => gain(m[4] === '攻击力' ? 'attack' : m[4] === '生命值' ? 'health' : 'both',
      m[2] === '你当前等级' ? 'current-owner-tavern-tier' : m[2] === '其等级' ? 'triggering-minion-tier' : 'source-attack', { multiplier: (m[1] || m[3]) ? 2 : 1 })],
    [/^获得等同于你当前等级双倍的属性值$/, () => gain('both', 'current-owner-tavern-tier', { multiplier: 2 })],
    [/^获得等同于你当前等级两倍的属性值$/, () => gain('both', 'current-owner-tavern-tier', { multiplier: 2 })],
    [/^获得目标的双倍攻击力$/, () => gain('attack', 'attack-target', { multiplier: 2 })],
    [/^获得其所获生命值两倍的攻击力$/, () => gain('attack', 'triggering-health-gain', { multiplier: 2 })],
    [/^使其获得(等量|所获生命值两倍)的攻击力$/, m => [A('add-stat', { stat: 'attack', amountFrom: 'triggering-health-gain', ...(m[1] === '所获生命值两倍' ? { multiplier: 2 } : {}), targets: { selector: 'triggering-minion' } })]],
    [/^获得其亡语$/, () => [A('copy-deathrattle-from', { from: 'triggering-minion', targets: ownSource })]],
    [/^获得其(双倍)?属性值$/, m => gain('both', 'triggering-minion', { multiplier: m[1] ? 2 : 1 })],
    [/^本随从也会获得(双倍)?$/, m => [A('mirror-stat-gain', { multiplier: m[1] ? 2 : 1, targets: ownSource })]],
    [/^获得量增加\+(\d+)\/\+(\d+)$/, m => [A('increase-gain-amount', { attack: Number(m[1]), health: Number(m[2]), targets: ownSource })]],
    [/^获得一次免费的刷新$/, () => [A('grant-free-refreshes', { count: { value: 1, basis: 'printed-literal' }, targets: player })]],
    [/^获得两次免费的刷新$/, () => [A('grant-free-refreshes', { count: { value: 2, basis: 'printed-literal' }, targets: player })]],
    [/^获得圣盾$/, () => [A('grant-keyword', { keyword: 'DIVINE_SHIELD', targets: ownSource })]],
    [/^获得烈毒$/, () => [A('grant-keyword', { keyword: 'VENOMOUS', targets: ownSource })]],
    [/^获得\+(\d+)\/\+(\d+)和嘲讽$/, m => [A('add-stats', { attack: { value: Number(m[1]), basis: 'printed-literal' }, health: { value: Number(m[2]), basis: 'printed-literal' }, targets: ownSource }), A('grant-keyword', { keyword: 'TAUNT', targets: ownSource })]],
    [new RegExp('^获得' + number + '个随机额外关键词$'), m => [A('grant-random-bonus-keyword', { count: amount(m[1]), targets: ownSource, random: true })]],
    [/^获得\+(\{\d+\}|\d+)\/\+(\{\d+\}|\d+)和(一|两)个随机额外关键词$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: ownSource }), A('grant-random-bonus-keyword', { count: amount(m[3]), targets: ownSource, random: true })]],
    [/^从(.+)中获得(一项|一种)$/, m => { const options = m[1].split(/[，或]/).filter(Boolean); return options.every(o => /^(?:\+\d+\/\+\d+|风怒|复生|嘲讽|圣盾|烈毒)$/.test(o)) ? [A('grant-one-of', { options, targets: ownSource, random: true })] : null; }],
    [/^你每有一个随从类型，便从\+(\d+)\/\+(\d+)，风怒，复生或嘲讽中获得一项$/, m => [A('grant-one-of-per-minion-type', { options: ['+' + m[1] + '/+' + m[2], '风怒', '复生', '嘲讽'], targets: ownSource, random: true })]],
    [/^将本随从的攻击力与生命值分别变为(?:与)?战场上最高(?:的)?数值(?:相同|的两倍)?$/, () => [A('set-stats-to-board-maximums', { targets: ownSource })]],
    [/^将本随从的攻击力与生命值分别变为战场上最高数值的两倍$/, () => [A('set-stats-to-board-maximums', { multiplier: 2, targets: ownSource })]],
    [/^本随从的属性值(翻倍|变为三倍)$/, m => [A('multiply-stats', { multiplier: m[1] === '翻倍' ? 2 : 3, targets: ownSource })]],
    [/^(?:本随从的)?(攻击力|生命值)(翻倍|变为三倍)；?$/, m => [A('multiply-stat', { stat: m[1] === '攻击力' ? 'attack' : 'health', multiplier: m[2] === '翻倍' ? 2 : 3, targets: ownSource })]],
    // 目标属性
    [/^使其属性值(翻倍|变为三倍)$/, m => [A('multiply-stats', { multiplier: m[1] === '翻倍' ? 2 : 3, targets: { selector: 'triggering-minion' } })]],
    [/^使其攻击力变为三倍$/, () => [A('multiply-stat', { stat: 'attack', multiplier: 3, targets: { selector: 'triggering-minion' } })]],
    [/^使(.+?)(?:的)?(攻击力|生命值|属性值)(翻倍|变为三倍)$/, m => { const t = minionTargets(m[1], false, false); return t ? [A(m[2] === '属性值' ? 'multiply-stats' : 'multiply-stat', { ...(m[2] !== '属性值' ? { stat: m[2] === '攻击力' ? 'attack' : 'health' } : {}), multiplier: m[3] === '翻倍' ? 2 : 3, targets: t })] : null; }],
    [/^使其获得等同于其攻击力的生命值$/, () => [A('add-stat', { stat: 'health', amountFrom: 'triggering-attack', targets: { selector: 'triggering-minion' } })]],
    [/^使其获得等同于其双倍攻击力的生命值$/, () => [A('add-stat', { stat: 'health', amountFrom: 'triggering-attack', multiplier: 2, targets: { selector: 'triggering-minion' } })]],
    [/^使(.+?)获得本随从的(双倍)?(?:最大)?(属性值|攻击力|生命值|生命值上限)$/, m => { const t = minionTargets(m[1], false, false); return t ? [A('add-stats-from', { stat: m[3] === '攻击力' ? 'attack' : m[3].startsWith('生命值') ? 'health' : 'both', from: 'source', multiplier: m[2] ? 2 : 1, targets: t })] : null; }],
    [/^使(.+?)获得本随从(一半)的(攻击力|生命值)$/, m => { const t = minionTargets(m[1], false, false); return t ? [A('add-stats-from', { stat: m[3] === '攻击力' ? 'attack' : 'health', from: 'source', multiplier: 0.5, targets: t })] : null; }],
    [/^使(.+?)获得本随从的(?:最大)?属性值$/, m => { const t = minionTargets(m[1], true, false); return t ? [A('add-stats-from', { stat: 'both', from: 'source', targets: t })] : null; }],
    [/^使(.+?)获得本随从的攻击力$/, m => { const t = minionTargets(m[1], false, false); return t ? [A('add-stats-from', { stat: 'attack', from: 'source', targets: t })] : null; }],
    [/^将目标的属性值变为(\d+)\/(\d+)$/, m => [A('set-stats', { attack: { value: Number(m[1]), basis: 'printed-literal' }, health: { value: Number(m[2]), basis: 'printed-literal' }, targets: { selector: 'current-rally-target' } })]],
    [/^使其获得本随从的攻击力$/, () => [A('add-stats-from', { stat: 'attack', from: 'source', targets: { selector: 'triggering-minion' } })]],
    [/^使击杀本随从的随从获得\+(\{\d+\}|\d+)\/\+(\{\d+\}|\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: { selector: 'killer-of-source' } })]],
    [/^使每个类型的各一个友方随从(永久)?获得\+(\d+)\/\+(\d+)$/, m => [A('add-stats', { attack: amount(m[2]), health: amount(m[3]), duration: 'permanent', targets: { zone: 'BOARD', owner: 'self', selector: 'one-per-minion-type', distinct: true } })]],
    [/^使其(?:之外的友方随从|获得\+(\{\d+\}|\d+)\/\+(\{\d+\}|\d+))$/, () => null],
    // 召唤
    [/^召唤一个具有本随从(双倍)?(属性值|攻击力)的(魔像|空中海盗|雌斑虎)$/, m => resolveTokenOrFamily(sourceCard, m[3]) && [A('summon', { ...resolveTokenOrFamily(sourceCard, m[3]), statsFrom: 'source', stat: m[2] === '攻击力' ? 'attack' : 'both', multiplier: m[1] ? 2 : 1, count: amount('一'), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤(?:一个|一只)具有本随从(双倍)?(属性值|攻击力)的(魔像|空中海盗|雌斑虎)，并使其率先攻击目标$/, m => resolveTokenOrFamily(sourceCard, m[3]) && [A('summon', { ...resolveTokenOrFamily(sourceCard, m[3]), statsFrom: 'source', stat: m[2] === '攻击力' ? 'attack' : 'both', multiplier: m[1] ? 2 : 1, attackImmediately: true, count: amount('一'), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤(一|2|两)(?:只|个)具有本随从属性值的雌斑虎$/, m => resolveName(sourceCard, '雌斑虎') && [A('summon', { cardId: resolveName(sourceCard, '雌斑虎'), statsFrom: 'source', stat: 'both', count: amount(m[1]), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [new RegExp('^召唤一个\\{(\\d)\\}/\\{(\\d)\\}的(魔像|触手)$'), m => resolveTokenOrFamily(sourceCard, m[3]) && [A('summon', { ...resolveTokenOrFamily(sourceCard, m[3]), attack: amount('{' + m[1] + '}'), health: amount('{' + m[2] + '}'), count: amount('一'), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [new RegExp('^召唤' + number + '[只个条](\\{\\d\\})/(\\{\\d\\})的([^，。]+)$'), m => { const id = resolveName(sourceCard, m[4]); return id ? [A('summon', { cardId: id, attack: amount(m[2]), health: amount(m[3]), count: amount(m[1]), destination: 'BOARD', capacity: 'current-board-limit' })] : null; }],
    [new RegExp('^召唤' + number + '[只个条]?(' + raceNames + ')，其属性值变为' + number + '/' + number + '$'), m => [A('summon', { pool: { cardType: 'MINION', ...race(m[2]) }, setStats: { attack: amount(m[3]), health: amount(m[4]) }, count: amount(m[1]), random: true, destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤等级(\d)，(\d)和(\d)的随机(金色)?野兽各一只$/, m => [2, 3, 4].map((_, i) => A('summon', { pool: { cardType: 'MINION', race: 'BEAST', tier: Number(m[i + 1]), ...(m[4] ? { golden: true } : {}) }, count: amount('一'), random: true, destination: 'BOARD', capacity: 'current-board-limit' }))],
    [/^召唤你手牌中生命值最高的(一个|2个|\d个)?随从并使其获得圣盾，其登场仅限本场战斗$/, m => [A('summon', { from: { zone: 'HAND', owner: 'self', selector: 'highest-health', count: subsetCount((m[1] ?? '一').replace('个', '')) }, grantKeyword: 'DIVINE_SHIELD', combatOnly: true, destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤你手牌中生命值最高的(\d)个随从并使其获得圣盾，其登场仅限本场战斗$/, m => [A('summon', { from: { zone: 'HAND', owner: 'self', selector: 'highest-health', count: Number(m[1]) }, grantKeyword: 'DIVINE_SHIELD', combatOnly: true, destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^随机使你手牌中的一张随从牌获得\+(\{\d+\}|\d+)\/\+(\{\d+\}|\d+)并召唤它，其登场仅限本场战斗$/, m => [A('summon', { from: { zone: 'HAND', owner: 'self', selector: 'random', count: 1 }, addStats: { attack: amount(m[1]), health: amount(m[2]) }, combatOnly: true, random: true, destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^从你的手牌中召唤(?:本随从|它们)，其登场仅限本场战斗$/, () => [A('summon', { from: { zone: 'HAND', owner: 'self', selector: 'source-or-linked' }, combatOnly: true, destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤你本场战斗中最先死亡的(\d|\{\d\})个机械的原始版复制$/, m => [A('summon-copy', { copyFrom: { owner: 'self', zone: 'GRAVE', race: 'MECH', selector: 'first-died-this-combat', count: amount(m[1]) }, originalForm: true, destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤你在本场战斗中死亡的前(\{\d\}|\d)个畸变怪，且其具有其最大属性值$/, m => [A('summon-copy', { copyFrom: { owner: 'self', zone: 'GRAVE', race: 'ABERRATION', selector: 'first-died-this-combat', count: amount(m[1]) }, keepMaximumStats: true, exclude: 'deity', destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤并获取(?:来自一个随机对手的战队的一个随从|一个随机进击随从|一个随机战吼随从|2个随机进击随从|2个随机战吼随从)$/, m => [A('summon-and-gain', { pool: { cardType: 'MINION', keyword: /进击/.test(m[0]) ? 'RALLY' : /战吼/.test(m[0]) ? 'BATTLECRY' : undefined, source: /对手/.test(m[0]) ? 'random-opponent-warband' : undefined }, count: amount(/2个/.test(m[0]) ? '2' : '一'), random: true, destinations: ['BOARD', 'HAND'], capacity: 'current-board-limit' })]],
    [/^召唤并获取一个随机(?:亡灵造物|海盗)$/, () => null],
    [/^召唤你的队友战队中(一个|2个)随从的复制，将其生命值变为1$/, m => [A('summon-copy', { copyFrom: { owner: 'teammate', zone: 'BOARD', selector: 'current-legal-option', count: amount(m[1] === '一个' ? '一' : '2') }, setHealth: 1, exclude: '宽厚的驼鹿', destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^在战斗中，在你召唤一个不同的随从后，额外召唤(一个|两个)它的复制$/, () => null],
    [/^额外召唤(一个|两个)它的复制$/, m => [A('summon-copy', { copyFrom: { selector: 'triggering-minion' }, count: amount(m[1] === '一个' ? '一' : '两'), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤被消灭随从的完全相同的复制$/, () => [A('summon-copy', { copyFrom: { selector: 'minions-destroyed-by-source' }, exact: true, destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^消灭相邻的随从$/, () => [A('destroy-entity', { targets: { zone: 'BOARD', owner: 'self', selector: 'adjacent-to-source', count: 'all' } })]],
    [/^消灭本随从左侧的亡灵并再次召唤完全相同的复制$/, () => [A('destroy-and-resummon-exact', { targets: { zone: 'BOARD', owner: 'self', race: 'UNDEAD', selector: 'left-of-source', count: 1 } })]],
    [/^消灭(?:相邻的亡灵)并再次召唤完全相同的复制$/, () => [A('destroy-and-resummon-exact', { targets: { zone: 'BOARD', owner: 'self', race: 'UNDEAD', selector: 'adjacent-to-source', count: 'all' } })]],
    [/^消灭一个友方亡灵以(获取2张它的原始版复制|发现2张亡灵牌)$/, m => [A('destroy-entity', { targets: { zone: 'BOARD', owner: 'self', race: 'UNDEAD', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true } }),
      m[1].startsWith('获取') ? A('copy-card', { source: 'destroyed-minion', originalForm: true, count: amount('2'), destination: 'HAND', capacity: 'current-hand-limit' }) : A('discover-card', { pool: { cardType: 'MINION', race: 'UNDEAD' }, count: amount('2'), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    // 复制 / 获取
    [new RegExp('^获取(?:你上一个对手的战队中一个随从的|一个随机敌方随从的)(?:一)?(?:张)?(?:' + number + '张)?原始版复制$'), m => [A('copy-card', { source: /对手/.test(m[0]) ? 'last-opponent-warband-minion' : 'random-enemy-minion', originalForm: true, count: amount(m[1] ?? '一'), destination: 'HAND', capacity: 'current-hand-limit', random: true })]],
    [new RegExp('^获取(?:你最左边的手牌|本随从左边随从|本随从相邻随从|你每回合出售的第一个元素|击杀本随从的随从|你队友的等级最高的随从)的(?:各)?(?:一|' + number + ')?张?(原始版|新)?复制$'), m => [A('copy-card', { source: m[0].includes('手牌') ? 'leftmost-hand-card' : m[0].includes('击杀') ? 'killer-of-source' : m[0].includes('相邻') ? 'adjacent-minions' : m[0].includes('元素') ? 'first-sold-elemental-each-turn' : m[0].includes('队友') ? 'teammate-highest-tier-minion' : 'left-of-source', originalForm: m[2] === '原始版', count: amount(m[1] ?? '一'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取你每回合出售的第一个元素的(\d+|一)?张原始版复制（灯中熔岩除外）$/, () => null],
    [/^获取本随从左边随从的原始版复制$/, () => null],
    [/^获取击杀本随从的敌方随从的(一|\d+)张复制$/, m => [A('copy-card', { source: 'killer-of-source', count: amount(m[1] === '一' ? '一' : m[1]), destination: 'HAND', capacity: 'current-hand-limit', keepStatsAndEnchantments: true })]],
    [/^获取酒馆中一个酒馆法术的(一|\d+)张复制$/, m => [A('copy-card', { source: 'random-shop-spell', count: amount(m[1] === '一' ? '一' : m[1]), destination: 'HAND', capacity: 'current-hand-limit', random: true })]],
    [new RegExp('^获取(?:一个)?(?:酒馆中)?([^，。]*?)的(一|' + number + ')?张?复制$'), m => { const id = resolveName(sourceCard, m[1]); return id ? [A('copy-card', { cardId: id, count: amount(m[2] === undefined || m[2] === '一' ? '一' : m[2]), destination: 'HAND', capacity: 'current-hand-limit' })] : null; }],
    [/^获取一张它的复制$/, () => null],
    [/^额外获取(一|\d+)张(?:它的)?新?复制$/, m => [A('copy-card', { source: 'triggering-card', count: amount(m[1] === '一' ? '一' : m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^额外获取一张该宝石的复制$/, () => [A('copy-card', { source: 'triggering-blood-gem', count: amount('一'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^额外获取2张该宝石的复制$/, () => [A('copy-card', { source: 'triggering-blood-gem', count: amount('2'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [new RegExp('^获取' + number + '张(?:消耗(\\{\\d\\}|\\d+)枚铸币的)?酒馆法术牌$'), () => null],
    [new RegExp('^随机获取' + number + '张(?:消耗(\\{\\d\\}|\\d+)枚铸币的|消耗为(\\d)或以上的)?酒馆法术牌$'), m => [A('generate-card', { pool: { cardType: 'BATTLEGROUND_SPELL', ...(m[2] ? { cost: amount(m[2]) } : {}), ...(m[3] ? { minimumCost: Number(m[3]) } : {}) }, count: amount(m[1]), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [new RegExp('^随机获取' + number + '张(相同等级的酒馆法术牌|你当前等级的随从牌|塑造法术的法术牌|磁力机械牌|战吼随从牌|鱼人牌|元素牌|海盗牌|龙牌|亡灵牌|野兽牌|机械牌|恶魔牌|多彩幼龙|悬赏令|畸变怪|战列巡航舰升级)$'), m => {
      const poolBy = { 相同等级的酒馆法术牌: { cardType: 'BATTLEGROUND_SPELL', tier: 'same-as-source-purchase' }, 你当前等级的随从牌: { cardType: 'MINION', tier: 'current-tavern-tier' }, 塑造法术的法术牌: { cardType: 'SPELL', school: 'SPELLCRAFT' },
        磁力机械牌: { cardType: 'MINION', keyword: 'MAGNETIC', race: 'MECH' }, 战吼随从牌: { cardType: 'MINION', keyword: 'BATTLECRY' }, 多彩幼龙: { cardType: 'MINION', family: 'chromadrake' }, 悬赏令: { cardType: 'BATTLEGROUND_SPELL', family: 'bounty' }, 畸变怪: { cardType: 'MINION', race: 'ABERRATION' }, 战列巡航舰升级: { cardType: 'BATTLEGROUND_SPELL', family: 'battlecruiser-upgrade' } };
      const pool = poolBy[m[2]] ?? { cardType: 'MINION', ...race(m[2].replace(/牌$/, '')) };
      return [A('generate-card', { pool, count: amount(m[1]), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]; }],
    [/^随机获取(\d|\{\d\}|两)张(?:你的多数随从的类型的随从牌|你的多数随从类型的随从牌)$/, m => [A('generate-card', { pool: { cardType: 'MINION', raceFrom: 'majority-friendly-race' }, count: amount(m[1]), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机获取一张你的多数随从的类型的随从牌$/, () => [A('generate-card', { pool: { cardType: 'MINION', raceFrom: 'majority-friendly-race' }, count: amount('一'), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机获取一张你当前等级的随从牌$/, () => [A('generate-card', { pool: { cardType: 'MINION', tier: 'current-tavern-tier' }, count: amount('一'), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机获取两张你当前等级的随从牌$/, () => [A('generate-card', { pool: { cardType: 'MINION', tier: 'current-tavern-tier' }, count: amount('两'), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机获取一张(元素|鱼人|海盗|龙|亡灵|野兽|机械|恶魔)牌$/, m => [A('generate-card', { pool: { cardType: 'MINION', ...race(m[1]) }, count: amount('一'), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [new RegExp('^随机获取一张(酒馆法术牌|塑造法术的法术牌|战吼随从牌|磁力机械牌|消耗为2或以上的酒馆法术牌)$'), m => [A('generate-card', { pool: m[1] === '酒馆法术牌' ? { cardType: 'BATTLEGROUND_SPELL' } : m[1] === '塑造法术的法术牌' ? { cardType: 'SPELL', school: 'SPELLCRAFT' } : m[1] === '战吼随从牌' ? { cardType: 'MINION', keyword: 'BATTLECRY' } : m[1] === '磁力机械牌' ? { cardType: 'MINION', keyword: 'MAGNETIC', race: 'MECH' } : { cardType: 'BATTLEGROUND_SPELL', minimumCost: 2 }, count: amount('一'), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机获取一张(?:等级|相同等级)(\d+)?的?(?:酒馆法术牌|随从牌)$/, () => null],
    [new RegExp('^随机获取' + number + '张(?:消耗为（2）或以上的酒馆法术牌|金色随从牌)$'), () => null],
    [new RegExp('^随机获取两张等级(\\{\\d\\})的金色随从牌，这些金色随从牌不会获得三连奖励$'), m => [A('generate-card', { pool: { cardType: 'MINION', tier: amount(m[1]), golden: true }, count: amount('两'), random: true, destination: 'HAND', capacity: 'current-hand-limit', grantsEarnedTripleReward: false })]],
    [/^获取一张(\d+)\/(\d+)并具有“战吼：使一条龙获得\+(\d+)攻击力”的燃翼$/, m => resolveName(sourceCard, '燃翼') && [A('generate-card', { cardId: resolveName(sourceCard, '燃翼'), attack: Number(m[1]), health: Number(m[2]), grantBattlecry: { operation: 'add-stat', stat: 'attack', amount: Number(m[3]), target: 'one-dragon' }, count: amount('一'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取两张(\d+)\/(\d+)并具有“战吼：使一条龙获得\+(\d+)攻击力”的燃翼$/, m => resolveName(sourceCard, '燃翼') && [A('generate-card', { cardId: resolveName(sourceCard, '燃翼'), attack: Number(m[1]), health: Number(m[2]), grantBattlecry: { operation: 'add-stat', stat: 'attack', amount: Number(m[3]), target: 'one-dragon' }, count: amount('两'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [new RegExp('^获取' + number + '张(?:视为酒馆法术的)?鲜血宝石$'), m => [A('generate-card', { cardId: 'BG20_GEM', count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [new RegExp('^获取' + number + '张([^，。]+?)$'), m => { const id = linkedNamedCard(sourceCard, m[2])?.identity.cardId; return id ? [A('generate-card', { cardId: id, count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })] : null; }],
    [new RegExp('^获取(一|两|' + number + ')张([^，。]+?)$'), m => { const id = linkedNamedCard(sourceCard, m[3])?.identity.cardId; return id ? [A('generate-card', { cardId: id, count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })] : null; }],
    [/^获取你的英雄技能对应的伙伴(?:的(\d+)张复制)?$/, m => [A('generate-hero-buddy', { count: amount(m[1] ?? '一'), source: 'own-hero-power', destination: 'HAND' })]],
    [/^获取(一|2)张(?:上一个对手的|下一个对手的)伙伴$/, m => [A('generate-hero-buddy', { count: amount(m[1] === '一' ? '一' : m[1]), source: /下一个/.test(m[0]) ? 'next-opponent' : 'last-opponent', destination: 'HAND' })]],
    [/^获取一张(?:下一个|上一个)对手的伙伴$/, m => [A('generate-hero-buddy', { count: amount('一'), source: /下一个/.test(m[0]) ? 'next-opponent' : 'last-opponent', destination: 'HAND' })]],
    [/^获取一张你队友的英雄技能对应的伙伴$/, () => [A('generate-hero-buddy', { count: amount('一'), source: 'teammate-hero-power', destination: 'HAND' })]],
    [/^获取2张你队友的英雄技能对应的伙伴$/, () => [A('generate-hero-buddy', { count: amount('2'), source: 'teammate-hero-power', destination: 'HAND' })]],
    [/^获取生命值最低的对手的战队中的(一个|2个)原始版随从$/, m => [A('copy-card', { source: 'lowest-health-opponent-warband', originalForm: true, count: amount(m[1] === '一个' ? '一' : '2'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [new RegExp('^获取酒馆中生命值最高的' + number + '个随从的属性值$'), m => gain('both', 'highest-health-shop-minions', { count: amount(m[1]) })],
    [/^获取一份三连奖励$/, () => [A('grant-triple-reward', { count: amount('一'), reward: 'standard-triple-discover' })]],
    [/^获取(\d+)份三连奖励$/, m => [A('grant-triple-reward', { count: amount(m[1]), reward: 'standard-triple-discover' })]],
    [/^将其移除并获取一份三连奖励$/, () => [A('remove-entity', { targets: ownSource }), A('grant-triple-reward', { count: amount('一'), reward: 'standard-triple-discover' })]],
    [/^将其移除并获取2份三连奖励$/, () => [A('remove-entity', { targets: ownSource }), A('grant-triple-reward', { count: amount('2'), reward: 'standard-triple-discover' })]],
    // 发现
    [new RegExp('^发现(一|' + number + ')个?(伙伴|任务|暗月奖品)$'), () => null],
    [/^发现(一个|2个)伙伴$/, m => [A('discover-card', { pool: { cardType: 'HERO_BUDDY' }, count: amount(m[1] === '一个' ? '一' : '2'), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^发现(一个|2个)下一等级的暗月奖品$/, m => [A('discover-card', { pool: { cardType: 'DARKMOON_PRIZE', tier: 'current-tavern-tier-plus-one' }, count: amount(m[1] === '一个' ? '一' : '2'), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [new RegExp('^发现' + number + '张酒馆法术牌$'), m => [A('discover-card', { pool: { cardType: 'BATTLEGROUND_SPELL' }, count: amount(m[1]), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [new RegExp('^发现(一张|两张|一个|两个|' + number + '张|' + number + '个)?等级(\\{\\d\\}|\\d+)的(随从牌?|酒馆法术牌|金色随从牌)$'), () => null],
    [new RegExp('^发现(两个|一个|2个)等级(\\d+)的随从$'), m => [A('discover-card', { pool: { cardType: 'MINION', tier: Number(m[2]) }, count: amount(/一/.test(m[1]) ? '一' : '2'), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^发现(一张|2张)你当前等级的(随从牌|酒馆法术牌)$/, m => [A('discover-card', { pool: { cardType: m[2] === '随从牌' ? 'MINION' : 'BATTLEGROUND_SPELL', tier: 'current-tavern-tier' }, count: amount(m[1] === '一张' ? '一' : '2'), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^发现你尚未控制的一个类型的(一张|2张|\d张)随从牌$/, m => [A('discover-card', { pool: { cardType: 'MINION', raceNotOnBoard: true }, count: amount(m[1] === '一张' ? '一' : m[1].replace('张', '')), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^发现(2|两|一)张(?:任意等级的)?消耗（3）枚或以上铸币的酒馆法术牌$/, () => null],
    [/^发现(一|两)张任意等级的消耗3枚或以上铸币的酒馆法术牌$/, m => [A('discover-card', { pool: { cardType: 'BATTLEGROUND_SPELL', minimumCost: 3 }, count: amount(m[1]), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^发现(\d)张恶魔牌，对你的英雄造成等同于其等级的伤害$/, m => [A('discover-card', { pool: { cardType: 'MINION', race: 'DEMON' }, count: amount(m[1]), destination: 'HAND', random: true, capacity: 'current-hand-limit' }), A('deal-damage', { amountFrom: 'selected-card-tier', targets: { zone: 'HERO', owner: 'self' } })]],
    [/^发现并变形成为一个等级(\d)的金色随从$/, m => [A('discover-and-transform', { pool: { cardType: 'MINION', tier: Number(m[1]), golden: true }, targets: ownSource, random: true })]],
    [/^发现(一|2)张相同类型的随从牌$/, () => null],
    [/^选择一个友方随从，发现(一张|\d张)相同类型的随从牌$/, m => [A('discover-card', { pool: { cardType: 'MINION', raceFrom: 'selected-friendly-minion' }, count: amount(m[1] === '一张' ? '一' : m[1].replace('张', '')), destination: 'HAND', random: true, capacity: 'current-hand-limit', targets: { zone: 'BOARD', owner: 'self', count: 1, requiresCurrentLegalOptions: true } })]],
    [/^发现(一|两)张(?:等级对应点数的酒馆法术牌|等级分别对应点数的两张酒馆法术牌)$/, () => null],
    [/^投(一|两)枚6面骰$/, m => [A('roll-dice', { sides: 6, count: amount(m[1]) })]],
    [/^发现一张等级对应点数的酒馆法术牌$/, () => [A('discover-card', { pool: { cardType: 'BATTLEGROUND_SPELL', tierFrom: 'dice-roll' }, count: amount('一'), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^发现等级分别对应点数的两张酒馆法术牌$/, () => [A('discover-card', { pool: { cardType: 'BATTLEGROUND_SPELL', tierFrom: 'dice-roll' }, count: amount('两'), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^发现一张(?:等级对应点数的)?酒馆法术牌$/, () => null],
    [/^选择酒馆中一个不同的随从，获取(\d)张复制$/, m => [A('copy-card', { source: 'selected-shop-minion', count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit', targets: { zone: 'SHOP', owner: 'tavern', count: 1, requiresCurrentLegalOptions: true } })]],
    // 经济 / 酒馆
    [new RegExp('^获得' + number + '枚铸币$'), m => [A('gain-gold', { amount: amount(m[1]), targets: player })]],
    [/^你和你的队友各获得(?:2|两|四|\d+)(?:枚铸币|次免费的刷新)$/, m => [A(m[0].includes('铸币') ? 'gain-gold' : 'grant-free-refreshes', { amount: amount(/四/.test(m[0]) ? '4' : /2|两/.test(m[0]) ? '2' : '1'), recipients: ['self', 'teammate'] })]],
    [/^你和你的队友各获得四次免费的刷新$/, () => [A('grant-free-refreshes', { count: amount('4'), recipients: ['self', 'teammate'] })]],
    [/^你和你的队友各获得2枚铸币$/, () => [A('gain-gold', { amount: amount('2'), recipients: ['self', 'teammate'] })]],
    [/^你的队友会获得(@|\{\d\})枚铸币$/, m => [A('gain-gold', { amount: tokenCount(m[1]), recipients: ['teammate'] })]],
    [/^你的队友获取(一|2|\d+)张(酒馆币)$/, m => [A('generate-card', { cardId: 'BG28_810', count: amount(m[1] === '一' ? '一' : m[1]), recipients: ['teammate'], destination: 'HAND' })]],
    [/^你的队友随机获取(2|一|\d+)张亡语随从牌$/, m => [A('generate-card', { pool: { cardType: 'MINION', keyword: 'DEATHRATTLE' }, count: amount(m[1] === '一' ? '一' : m[1]), recipients: ['teammate'], random: true, destination: 'HAND' })]],
    [/^你的队友获取(2|一)张其多数随从的类型的随从牌$/, m => [A('generate-card', { pool: { cardType: 'MINION', raceFrom: 'teammate-majority-race' }, count: amount(m[1] === '一' ? '一' : m[1]), recipients: ['teammate'], random: true, destination: 'HAND' })]],
    [/^你和你的队友各获取2张鲜血宝石$/, () => [A('generate-card', { cardId: 'BG20_GEM', count: amount('2'), recipients: ['self', 'teammate'], destination: 'HAND' })]],
    [/^你和你的队友各随机获取两张等级1的牌$/, () => [A('generate-card', { pool: { tier: 1 }, count: amount('两'), recipients: ['self', 'teammate'], random: true, destination: 'HAND' })]],
    [/^你的队伍的铸币上限提高（?(\d)）?枚$/, m => [A('raise-gold-cap', { amount: amount(m[1]), scope: 'team' })]],
    [/^你的队伍升级酒馆所需的铸币减少（?(\d)）?枚$/, m => [A('reduce-tavern-upgrade-cost', { amount: amount(m[1]), scope: 'team', targets: player })]],
    [new RegExp('^你的铸币上限提高' + number + '枚$'), m => [A('raise-gold-cap', { amount: amount(m[1]), targets: player })]],
    [new RegExp('^使你的铸币上限提高' + number + '枚$'), m => [A('raise-gold-cap', { amount: amount(m[1]), targets: player })]],
    [/^升级酒馆(?:所需|消耗)的铸币减少（?(\d)）?枚$/, m => [A('reduce-tavern-upgrade-cost', { amount: amount(m[1]), targets: player })]],
    [/^你购买的下(一|两|2)?张酒馆法术牌消耗的铸币减少（?(\{\d\}|\d)）?枚$/, m => [A('reduce-purchase-cost', { appliesTo: 'tavern-spell', amount: amount(m[2]), uses: amount(m[1] ?? '一'), duration: 'until-next-eligible-purchase', targets: player })]],
    [/^你购买的下(一|两)张酒馆法术牌消耗的铸币减少枚$/, () => null],

    [/^你购买的下两张酒馆法术牌消耗的铸币减少（(\d)）枚$/, m => [A('reduce-purchase-cost', { appliesTo: 'tavern-spell', amount: amount(m[1]), uses: 2, targets: player })]],
    [/^你购买的下一张酒馆法术牌消耗的铸币减少（(\{\d\}|\d)）枚$/, m => [A('reduce-purchase-cost', { appliesTo: 'tavern-spell', amount: amount(m[1]), uses: 1, targets: player })]],

    [new RegExp('^在你的下(?:' + number + ')次刷新中各添加(一|两)个恶魔饲料$'), m => resolveName(sourceCard, '恶魔饲料') && [A('schedule-refresh-add-card', { refreshes: amount(m[1]), cardId: resolveName(sourceCard, '恶魔饲料'), count: amount(m[2]), targets: { owner: 'tavern', zone: 'SHOP' } })]],
    [/^在你的下3次刷新中各添加两个恶魔饲料$/, () => resolveName(sourceCard, '恶魔饲料') && [A('schedule-refresh-add-card', { refreshes: amount('3'), cardId: resolveName(sourceCard, '恶魔饲料'), count: amount('两'), targets: { owner: 'tavern', zone: 'SHOP' } })]],
    [/^在你的下一次刷新中添加两个恶魔饲料$/, () => resolveName(sourceCard, '恶魔饲料') && [A('schedule-refresh-add-card', { refreshes: amount('一'), cardId: resolveName(sourceCard, '恶魔饲料'), count: amount('两'), targets: { owner: 'tavern', zone: 'SHOP' } })]],
    [/^在本回合中使酒馆中的随从获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('shop-stat-aura', { attack: amount(m[1]), health: amount(m[2]), duration: 'current-turn', targets: { owner: 'tavern', zone: 'SHOP', count: 'all' } })]],
    [/^使酒馆中的随从在本局对战中获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('persistent-shop-stats', { attack: amount(m[1]), health: amount(m[2]), duration: 'match', targets: { owner: 'tavern', zone: 'SHOP', count: 'all' } })]],
    [/^在本局对战中使酒馆中该类型的随从获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('persistent-shop-stats', { attack: amount(m[1]), health: amount(m[2]), duration: 'match', raceFrom: 'triggering-minion', targets: { owner: 'tavern', zone: 'SHOP', count: 'all' } })]],
    [/^在本局对战中，在酒馆刷新后，使酒馆中(?:一个随机|最右边的)随从获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('persistent-shop-stats', { attack: amount(m[1]), health: amount(m[2]), duration: 'match', trigger: 'tavern-refreshed', targets: { owner: 'tavern', zone: 'SHOP', count: 1, selector: /随机/.test(m[0]) ? 'random' : 'rightmost' }, random: /随机/.test(m[0]) })]],
    [/^在酒馆刷新后，使酒馆中最右边的随从(?:获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)(和圣盾)?|获得\+(\{\d\}|\d+)攻击力和复生|生命值翻倍|属性值翻倍)$/, () => null],
    [/^将酒馆中的随从变形成为(?:相同等级|高一级)的鱼人$/, () => null],
    [/^刷新酒馆，使其中变为海盗，然后偷取(一个|两个)$/, m => [A('refresh-tavern', { origin: 'effect', replacement: { race: 'PIRATE' } }), A('steal-shop-card', { count: amount(m[1] === '一个' ? '一' : '两'), destination: 'HAND', selector: 'current-legal-option' })]],
    [/^刷新酒馆，使其中额外加入(\d)张消耗生命值而非铸币的酒馆法术牌$/, m => [A('refresh-tavern', { origin: 'effect', extraTavernSpells: amount(m[1]), payWith: 'health' })]],
    [/^刷新酒馆且其中有一个金色鱼饵，并使你最左边的野兽攻击该鱼饵$/, () => null],
    [/^偷取酒馆中攻击力最高的(\d)张随从牌$/, m => [A('steal-shop-card', { count: amount(m[1]), selector: 'highest-attack', destination: 'HAND' })]],
    [/^传递酒馆中等级最高的(\d个|随从)$/, () => null],
    [/^传递酒馆中等级最高的(随从|2个随从)$/, m => [A('pass-card', { source: { owner: 'tavern', zone: 'SHOP', selector: 'highest-tier', count: m[1] === '随从' ? 1 : 2 }, recipient: 'teammate' })]],
    [/^获取一张(?:2|\d)\/(?:\d)并具有“.+”的.+$/, () => null],
    [/^转动尤格-萨隆的命运之轮(并使其效果翻倍)?$/, m => [A('spin-wheel-of-yogg', { random: true, ...(m[1] ? { effectMultiplier: 2 } : {}) })]],
    [/^复原你的英雄技能$/, () => [A('refresh-hero-power', { targets: player })]],
    [/^进化你所有的鱼人(两次)?$/, m => [A('evolve', { targets: board({ race: 'MURLOC' }), times: m[1] ? 2 : 1 })]],
    [/^对你的英雄造成(\d+)点伤害$/, m => [A('deal-damage', { amount: amount(m[1]), targets: { zone: 'HERO', owner: 'self' } })]],
    [/^对相邻随从造成(\d)点伤害并使其获得\+(\{\d\}|\d+)攻击力$/, m => [A('deal-damage', { amount: amount(m[1]), targets: { zone: 'BOARD', owner: 'self', selector: 'adjacent-to-source', count: 'all' } }), A('add-stat', { stat: 'attack', amount: amount(m[2]), targets: { zone: 'BOARD', owner: 'self', selector: 'adjacent-to-source', count: 'all' } })]],
    [/^对所有(?:其他)?随从造成(\{\d\}|\d+)点伤害$/, m => [A('deal-damage', { amount: amount(m[1]), targets: { zone: 'BOARD', owner: 'both', count: 'all', exclude: /其他/.test(m[0]) ? 'source' : undefined } })]],
    [/^对生命值最高的敌方随从造成(\{\d\}|\d+)点伤害$/, m => [A('deal-damage', { amount: amount(m[1]), targets: { zone: 'BOARD', owner: 'enemy', count: 1, rankBy: 'current-health', rank: 'highest' } })]],
    [/^对生命值最高的敌方随从造成等同于本随从(两倍|双倍)?攻击力(两倍)?的伤害$/, m => [A('deal-damage', { amountFrom: 'source-attack', multiplier: (m[1] || m[2]) ? 2 : 1, targets: { zone: 'BOARD', owner: 'enemy', count: 1, rankBy: 'current-health', rank: 'highest' } })]],
    [/^对目标及相邻的随从造成等同于本随从攻击力的伤害$/, () => [A('deal-damage', { amountFrom: 'source-attack', targets: { selector: 'current-rally-target-and-adjacent' } })]],
    [/^对目标的相邻随从造成(\{\d\}|\d+)点伤害$/, m => [A('deal-damage', { amount: amount(m[1]), targets: { selector: 'adjacent-to-rally-target' } })]],
    [/^随机对(一个|\d+个|一个目标之外的|2个目标之外的)(?:目标之外的)?敌方随从造成等同于本随从攻击力的伤害$/, m => [A('deal-damage', { amountFrom: 'source-attack', targets: { zone: 'BOARD', owner: 'enemy', selector: 'random', count: /2/.test(m[1]) ? 2 : 1, excludeTarget: /目标之外/.test(m[0]) }, random: true })]],
    [/^随机对两个敌方随从造成(\{\d\}|\d+)点伤害$/, m => [A('deal-damage', { amount: amount(m[1]), targets: { zone: 'BOARD', owner: 'enemy', selector: 'random', count: 2 }, random: true })]],
    [/^随机对四个敌方随从造成(\{\d\}|\d+)点伤害$/, m => [A('deal-damage', { amount: amount(m[1]), targets: { zone: 'BOARD', owner: 'enemy', selector: 'random', count: 4 }, random: true })]],
    [/^随机对一个敌方随从造成(\{\d\}|\d+)点伤害$/, m => [A('deal-damage', { amount: amount(m[1]), targets: { zone: 'BOARD', owner: 'enemy', selector: 'random', count: 1 }, random: true })]],
    [/^随机对一个敌方随从造成(\d+)点伤害$/, () => null],
    [/^对你的英雄造成(\d+)点伤害并获取一张酒馆币$/, () => null],
    [/^立即发起两次攻击$/, () => [A('attack-immediately', { times: 2, targets: ownSource })]],
    [/^和最近的敌方随从战斗至死！?$/, () => [A('fight-to-the-death', { target: 'nearest-enemy-minion', targets: ownSource })]],
    [/^和最近的敌方随从战斗至死，\（?如果存活下来\）?然后再战一次！?$/, () => null],
    [/^你最左边的随从立即攻击消灭本随从的敌方随从$/, () => [A('attack-immediately', { attacker: { zone: 'BOARD', owner: 'self', selector: 'leftmost', count: 1 }, target: 'killer-of-source' })]],
    [/^触发你最左边的亡语$/, () => [A('trigger-effect', { effectFamily: 'deathrattle', selector: 'leftmost-friendly' })]],
    [/^触发(?:一个友方随从|你的等级3或以下的随从)的(战吼|回合结束效果|进击效果)(?:（小瞎眼除外）)?$/, m => [A('trigger-effect', { effectFamily: { 战吼: 'battlecry', 回合结束效果: 'turn-end', 进击效果: 'rally' }[m[1]], selector: /等级3/.test(m[0]) ? 'friendly-tier-3-or-lower' : 'current-legal-option', requiresCurrentLegalOptions: !/等级3/.test(m[0]) })]],
    [/^触发你的等级3或以下的随从的战吼$/, () => [A('trigger-effect', { effectFamily: 'battlecry', selector: 'friendly-tier-3-or-lower' })]],
    [/^触发一个友方随从的回合结束效果$/, () => [A('trigger-effect', { effectFamily: 'turn-end', selector: 'current-legal-option', requiresCurrentLegalOptions: true })]],
    [/^触发一个友方随从的进击效果$/, () => [A('trigger-effect', { effectFamily: 'rally', selector: 'current-legal-option', requiresCurrentLegalOptions: true })]],
    [/^复制你最左边的两个亡语$/, () => [A('copy-deathrattles', { selector: 'leftmost-friendly', count: 2, exclude: 'same-card-family' })]],
    [/^复制你最左边的两个亡语，复制两次$/, () => [A('copy-deathrattles', { selector: 'leftmost-friendly', count: 2, times: 2, exclude: 'same-card-family' })]],
    [/^复制所有友方进击效果$/, () => [A('copy-effects', { family: 'rally', selector: 'all-friendly', exclude: 'same-card-family' })]],
    [/^复制所有友方进击效果，复制两次$/, () => [A('copy-effects', { family: 'rally', selector: 'all-friendly', times: 2, exclude: 'same-card-family' })]],
    [/^使你的其他随从获得“亡语：召唤一个(\d)\/(\d)的影子”$/, m => shadowId(sourceCard, m[1]) && [A('grant-deathrattle', { targets: board({ exclude: 'source' }), deathrattle: { operation: 'summon', cardId: shadowId(sourceCard, m[1]), attack: Number(m[1]), health: Number(m[2]), count: amount('一') } })]],
    [/^使你的其他随从获得“亡语：召唤一个(\d)\/(\d)的影子。?”?$/, m => shadowId(sourceCard, m[1]) && [A('grant-deathrattle', { targets: board({ exclude: 'source' }), deathrattle: { operation: 'summon', cardId: shadowId(sourceCard, m[1]), attack: Number(m[1]), health: Number(m[2]), count: amount('一') } })]],
    [/^使相邻的随从获得“.+”$/, () => null],
    // 磁力 / 施放
    [/^为本随从磁力吸附(一个|2个)随机磁力机械$/, m => [A('magnetize', { target: ownSource, pool: { race: 'MECH', keyword: 'MAGNETIC' }, count: amount(m[1] === '一个' ? '一' : '2'), random: true })]],
    [/^为本随从磁力吸附一个随机磁力机械$/, () => null],
    [/^为你的所有机械磁力吸附一个(\{\d\}|\d)\/(\{\d\}|\d)的卫星(?:，触发两次)?$/, m => [A('magnetize', { targets: board({ race: 'MECH' }), satellite: { attack: amount(m[1]), health: amount(m[2]) }, count: amount('一') })]],
    [/^为一个其他友方机械磁力吸附一个随机磁力扩音机$/, () => [A('magnetize', { targets: { zone: 'BOARD', owner: 'self', race: 'MECH', exclude: 'source', count: 1, selector: 'current-legal-option' }, pool: { family: 'magnetic-megaphone' }, count: amount('一'), random: true })]],
    [/^为2个其他友方机械各磁力吸附一个随机磁力扩音机$/, () => [A('magnetize', { targets: { zone: 'BOARD', owner: 'self', race: 'MECH', exclude: 'source', count: 2, selector: 'current-legal-option' }, pool: { family: 'magnetic-megaphone' }, count: amount('一'), random: true })]],
    [/^随机为本随从磁力吸附(一个|2个)(?:扩音机|磁力扩音机)，并获取(?:一张该扩音机的复制|这两个扩音机的复制|两张该扩音机的复制|2张该扩音机的复制)$/, m => [A('magnetize', { target: ownSource, pool: { family: 'magnetic-megaphone' }, count: amount(m[1] === '一个' ? '一' : '2'), random: true }), A('copy-card', { source: 'magnetized-card', count: amount(m[1] === '一个' ? '一' : '2'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机为本随从磁力吸附一个扩音机，并获取(一张|两张|2张)该扩音机的复制$/, m => [A('magnetize', { target: ownSource, pool: { family: 'magnetic-megaphone' }, count: amount('一'), random: true }), A('copy-card', { source: 'magnetized-card', count: amount(m[1] === '一张' ? '一' : '2'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^对其磁力吸附一个(\{\d\}|\d)\/(\{\d\}|\d)的卫星并提升此效果$/, () => null],
    [/^对其磁力吸附一个(\{\d\}|\d)\/(\{\d\}|\d)的卫星$/, m => [A('magnetize', { targets: { selector: 'triggering-minion' }, satellite: { attack: amount(m[1]), health: amount(m[2]) }, count: amount('一') })]],
    [/^使其(?:与本随从)?(?:额外)?(?:磁力)?$/, () => null],
    [/^使其获得“(.+)”$/, () => null],
    [/^施放闪亮的戒指$/, () => resolveName(sourceCard, '闪亮的戒指') && [A('cast-tavern-spell', { spellId: resolveName(sourceCard, '闪亮的戒指'), count: amount('一'), doesNotCreateHandCard: true })]],
    [new RegExp('^施放(?:一次)?(' + '[^，。，（）0-9]+?' + ')$'), m => { const id = resolveName(sourceCard, m[1]); return id ? [A('cast-tavern-spell', { spellId: id, count: amount('一'), doesNotCreateHandCard: true })] : null; }],
    [new RegExp('^施放' + number + '张([^，。]+)$'), m => { const id = resolveName(sourceCard, m[2]); return id ? [A('cast-tavern-spell', { spellId: id, count: amount(m[1]), doesNotCreateHandCard: true })] : null; }],
    [new RegExp('^(?:对(.+?))?施放([^，。0-9]+?)(?:，触发(两|三|四|六|\\d+)次)?$'), m => { const id = resolveName(sourceCard, m[2]); if (!id) return null; const t = m[1] ? minionTargets(m[1], false, false) : null; return (m[1] && !t) ? null : [A('cast-tavern-spell', { spellId: id, count: amount('一'), ...(t ? { targets: t } : {}), doesNotCreateHandCard: true })]; }],
    [/^对一条友方的龙施放回响咆哮$/, () => { const id = resolveName(sourceCard, '回响咆哮'); return id ? [A('cast-tavern-spell', { spellId: id, targets: { zone: 'BOARD', owner: 'self', race: 'DRAGON', count: 1, requiresCurrentLegalOptions: true } })] : null; }],
    [/^对本随从右边的随从施放主厨甄选$/, () => { const id = resolveName(sourceCard, '主厨甄选'); return id ? [A('cast-tavern-spell', { spellId: id, targets: { zone: 'BOARD', owner: 'self', selector: 'right-of-source', count: 1 } })] : null; }],
    [/^本随从对(?:你的所有随从|你的所有野猪人|你的队友的所有随从|一个友方随从|自身|你的所有机械)各使用(一|两|\d+|\{\d\})张(永久的)?鲜血宝石$/, m => [A('play-blood-gems', { countPerRecipient: amount(m[1]), recipients: /队友/.test(m[0]) ? 'teammate-board' : /野猪人/.test(m[0]) ? 'friendly-quilboar' : /自身/.test(m[0]) ? 'source' : 'friendly-board' })]],
    [/^本随从对你的所有野猪人各使用两张鲜血宝石$/, () => [A('play-blood-gems', { countPerRecipient: amount('两'), recipients: 'friendly-quilboar' })]],
    [/^本随从随机对一个友方随从使用(\{\d\}|\d+)张鲜血宝石$/, m => [A('play-blood-gems', { countPerRecipient: amount(m[1]), recipients: 'random-friendly-minion', random: true })]],
    [/^本随从对自身再使用(\d)张$/, m => [A('play-blood-gems', { countPerRecipient: amount(m[1]), recipients: 'source' })]],
    [/^本随从对你的所有随从各使用(一|\d)张鲜血宝石$/, m => [A('play-blood-gems', { countPerRecipient: amount(m[1] === '一' ? '一' : m[1]), recipients: 'friendly-board' })]],
    [/^使你的随从获得“.+”$/, () => null],
    [/^弃(?:掉)?一张(法术)?牌，?(?:以|并)?$/, () => null],
    [/^获取等级(\d)，(\d)和(\d)的随机随从牌各一张$/, m => [m[1], m[2], m[3]].map(tier => A('generate-card', { pool: { cardType: 'MINION', tier: Number(tier) }, count: amount('一'), random: true, destination: 'HAND', capacity: 'current-hand-limit' }))],
    [/^随机获取等级(\d)，(\d)和(\d)的随从牌各(两|一)张$/, m => [m[1], m[2], m[3]].map(tier => A('generate-card', { pool: { cardType: 'MINION', tier: Number(tier) }, count: amount(m[4]), random: true, destination: 'HAND', capacity: 'current-hand-limit' }))],
    [/^随机获取(一|两|\d+)张等级(\d|\{\d\})的(随从牌|金色随从牌)$/, m => [A('generate-card', { pool: { cardType: 'MINION', tier: m[2].startsWith('{') ? amount(m[2]) : Number(m[2]), ...(m[3].startsWith('金色') ? { golden: true } : {}) }, count: amount(m[1]), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机获取(一|两|\d+)张金色野兽牌$/, m => [A('generate-card', { pool: { cardType: 'MINION', race: 'BEAST', golden: true }, count: amount(m[1]), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机将一张龙牌置入你的手牌$/, () => [A('generate-card', { pool: { cardType: 'MINION', race: 'DRAGON' }, count: amount('一'), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^将(两|一|\d)张(\d)\/(\d)的“(.+?)”置入你的手牌$/, m => { const id = resolveName(sourceCard, m[4]); return id ? [A('generate-card', { cardId: id, attack: Number(m[2]), health: Number(m[3]), count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })] : null; }],
    [/^获取(?:一|两|\d+)张可以使随从获得\+(\d+)\/\+(\d+)和嘲讽的(.+)$/, m => { const id = resolveName(sourceCard, m[3]); const c = /四/.test(m[0]) ? '四' : /两/.test(m[0]) ? '两' : '一'; return id ? [A('generate-card', { cardId: id, count: amount(c), destination: 'HAND', capacity: 'current-hand-limit' })] : null; }],
    [/^获取(四|两|一)张可以使随从获得\+(\d+)\/\+(\d+)和嘲讽的(.+)$/, m => { const id = resolveName(sourceCard, m[4]); return id ? [A('generate-card', { cardId: id, count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })] : null; }],
    [/^获取它的(一|\d+)?张?(原始版|新)?复制$/, m => [A('copy-card', { source: 'triggering-card', originalForm: m[2] === '原始版', count: amount(m[1] ?? '一'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取(一|两|\d+)张它的(原始版|新)?复制$/, m => [A('copy-card', { source: 'triggering-card', originalForm: m[2] === '原始版', count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^额外获取它的(一|\d+)张复制$/, m => [A('copy-card', { source: 'triggering-card', count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取(一|两|\d+)张(本随从左边随从|你最左边的手牌|你队友的等级最高的随从|你上一个对手的战队中一个随从)的?(原始版)?复制$/, m => [A('copy-card', { source: { 本随从左边随从: 'left-of-source', 你最左边的手牌: 'leftmost-hand-card', 你队友的等级最高的随从: 'teammate-highest-tier-minion', 你上一个对手的战队中一个随从: 'last-opponent-warband-minion' }[m[2]], originalForm: !!m[3], count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取(一|两|\d+)张本随从左边随从的原始版复制$/, m => [A('copy-card', { source: 'left-of-source', originalForm: true, count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取本随从相邻随从的各一张原始版复制$/, () => [A('copy-card', { source: 'adjacent-minions', originalForm: true, count: amount('一'), eachAdjacent: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取(?:一|两|(\d+))?张?你上一个对手的战队中一个随从一张原始版复制$/, () => [A('copy-card', { source: 'last-opponent-warband-minion', originalForm: true, count: amount('一'), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取你每回合出售的第一个元素的(一|\d+)张原始版复制$/, m => [A('copy-card', { source: 'first-sold-elemental-each-turn', originalForm: true, count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取(一|\d+)张猜中的随从的原始版复制$/, m => [A('copy-card', { source: 'detective-guessed-minion', heroPowerId: 'BG23_HERO_303p2', originalForm: true, count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^获取(一|两|\d+)张你的英雄技能对应的伙伴$/, m => [A('generate-hero-buddy', { count: amount(m[1]), source: 'own-hero-power', destination: 'HAND' })]],
    [/^获取(一|两|\d+)张(?:上一个|下一个)对手的伙伴$/, m => [A('generate-hero-buddy', { count: amount(m[1]), source: /下一个/.test(m[0]) ? 'next-opponent' : 'last-opponent', destination: 'HAND' })]],
    [/^获取(一|两|\d+)张你队友的英雄技能对应的伙伴$/, m => [A('generate-hero-buddy', { count: amount(m[1]), source: 'teammate-hero-power', destination: 'HAND' })]],
    [/^随机获取(\{\d\}|\d+)张能使随从获得属性值的酒馆法术牌$/, m => [A('generate-card', { pool: { cardType: 'BATTLEGROUND_SPELL', category: 'stat-granting-tavern-spell', excludeGoldAndDeity: true }, count: amount(m[1]), random: true, destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^从你只有一个的其他随从中发现一张原始版复制$/, () => [A('discover-card', { pool: { source: 'friendly-singletons', originalForm: true }, count: amount('一'), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^从你只有一个的其他随从中发现一张原始版复制，发现两次$/, () => [A('discover-card', { pool: { source: 'friendly-singletons', originalForm: true }, count: amount('一'), times: 2, destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^找到(一尊|两尊)?黄金猿$/, m => apeId(sourceCard) && [A('find-card', { cardId: apeId(sourceCard), count: amount(m[1] === '两尊' ? '两' : '一'), destination: 'source-linked-arrival' })]],
    [/^使(一个|两个)等级(\d)或更高的敌方随从获得嘲讽，在本场战斗中其受到的伤害翻倍$/, m => [A('grant-keyword', { keyword: 'TAUNT', targets: { zone: 'BOARD', owner: 'enemy', minimumTier: Number(m[2]), count: amount(m[1] === '一个' ? '一' : '两'), selector: 'current-legal-option' } }), A('set-damage-taken-multiplier', { multiplier: 2, duration: 'combat', targets: { selector: 'previous-effect-target' } })]],
    [/^将一个随从变形成为高(一|\d)级的随从$/, m => [A('transform-minion', { tierDelta: subsetCount(m[1]), targets: { owner: 'legal-option', zone: 'BOARD_OR_SHOP', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true }, random: true })]],
    [/^购买的随从每拥有一个额外关键词，本随从获得\+(\d+)\/\+(\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), perExtraKeywordOf: 'purchased-minion', targets: ownSource })]],
    [/^使你下一个伙伴消耗的铸币减少(\d)枚$/, m => [A('reduce-purchase-cost', { appliesTo: 'hero-buddy', amount: amount(m[1]), uses: 1, targets: player })]],
    [/^使“探险者领队”消耗的铸币减少(\d)枚$/, m => [A('reduce-cost-of-named-hero-power', { amount: amount(m[1]) })]],
    [/^你每控制一个随从类型，使一个随从获得\+(\d+)\/\+(\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), perDistinctFriendlyMinionType: true, targets: { owner: 'legal-option', zone: 'BOARD_OR_SHOP', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true } })]],
    [/^使你手牌中的一张随从牌获得被消灭随从的(双倍)?最大属性值$/, m => [A('add-stats-from', { stat: 'both', from: 'killed-minion', basis: 'maximum', multiplier: m[1] ? 2 : 1, targets: { zone: 'HAND', owner: 'self', cardType: 'MINION', count: 1, selector: 'current-legal-option' } })]],
    [/^改为对一个随机敌方随从造成此伤害$/, () => [A('redirect-damage', { targets: { zone: 'BOARD', owner: 'enemy', selector: 'random', count: 1 }, random: true })]],
    [/^总会额外提供(一|两|\d+)(?:张酒馆法术牌|个海盗|个冻结的元素|个更高等级的随从)$/, m => [A('add-tavern-offer', { count: amount(m[1]), kind: /酒馆法术/.test(m[0]) ? 'tavern-spell' : /海盗/.test(m[0]) ? 'pirate' : /冻结/.test(m[0]) ? 'frozen-elemental' : 'higher-tier-minion', targets: { owner: 'tavern', zone: 'SHOP' } })]],
    [/^会额外提供(一|两|\d+)个更高等级的随从$/, m => [A('add-tavern-offer', { count: amount(m[1]), kind: 'higher-tier-minion', targets: { owner: 'tavern', zone: 'SHOP' } })]],
    [/^酒馆额外提供(两|一)个具有\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)的恶魔$/, m => [A('add-tavern-offer', { count: amount(m[1]), kind: 'demon', attack: amount(m[2]), health: amount(m[3]), targets: { owner: 'tavern', zone: 'SHOP' } })]],
    [/^和最近的敌方随从战斗至死，然后再战一次$/, () => [A('fight-to-the-death', { target: 'nearest-enemy-minion', times: 2, targets: ownSource })]],
    [/^和最近的敌方随从战斗至死，再战一次$/, () => [A('fight-to-the-death', { target: 'nearest-enemy-minion', times: 2, targets: ownSource })]],
    [/^选择一个友方机械，发现(一个|\d个)机械以对其磁力吸附$/, m => [A('discover-and-magnetize', { pool: { cardType: 'MINION', race: 'MECH', keyword: 'MAGNETIC' }, count: amount(m[1] === '一个' ? '一' : m[1].replace('个', '')), targets: { zone: 'BOARD', owner: 'self', race: 'MECH', count: 1, requiresCurrentLegalOptions: true }, random: true })]],
    [/^使(.+?)获得等同于本随从攻击力的(生命值|攻击力)$/, m => { const t2 = minionTargets(m[1], false, false); return t2 ? [A('add-stat', { stat: m[2] === '生命值' ? 'health' : 'attack', amountFrom: 'source-attack', targets: t2 })] : null; }],
    [/^使(.+?)获得等同于你当前等级(两倍)?的属性值$/, m => { const t2 = minionTargets(m[1], false, false); return t2 ? [A('add-stats-from', { stat: 'both', from: 'current-owner-tavern-tier', multiplier: m[2] ? 2 : 1, targets: t2 })] : null; }],
    [/^使(本随从和相邻的随从)获得等同于你当前等级(两倍)?的属性值$/, m => [A('add-stats-from', { stat: 'both', from: 'current-owner-tavern-tier', multiplier: m[2] ? 2 : 1, targets: { zone: 'BOARD', owner: 'self', selector: 'source-and-adjacent', count: 'all' } })]],
    [/^使(.+?)获得你手牌中攻击力最高的随从牌的属性值$/, m => { const t2 = minionTargets(m[1], false, false); return t2 ? [A('add-stats-from', { stat: 'both', from: 'highest-attack-hand-minion', targets: t2 })] : null; }],
    [/^使其和本随从永久获得\+(\d+)攻击力$/, m => [A('add-stat', { stat: 'attack', amount: amount(m[1]), duration: 'permanent', targets: { selector: 'triggering-minion-and-source' } })]],
    [/^使(\{\d\}|\d)(?:条|个|只)友方的?(龙|鱼人|野兽|机械|海盗|亡灵|元素|纳迦|恶魔|野猪人)获得本随从的生命值上限$/, m => [A('add-stats-from', { stat: 'health', from: 'source', basis: 'maximum', targets: { zone: 'BOARD', owner: 'self', ...race(m[2]), count: amount(m[1]), selector: 'current-legal-option' } })]],
    [/^使其(?:永久)?获得\+(\{\d\}|\d+)生命值$/, m => [A('add-stat', { stat: 'health', amount: amount(m[1]), duration: 'permanent', targets: { selector: 'triggering-minion' } })]],
    [/^使其获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: { selector: 'triggering-minion' } })]],
    [/^本随从(永久)?获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('add-stats', { attack: amount(m[2]), health: amount(m[3]), duration: m[1] ? 'permanent' : undefined, targets: ownSource })]],
    [/^本随从(?:会)?获得(双倍)?$/, m => [A('mirror-stat-gain', { multiplier: m[1] ? 2 : 1, targets: ownSource })]],
    [/^获得\+@生命值$/, () => [A('add-stat', { stat: 'health', amount: tokenCount('@'), targets: ownSource })]],
    [/^使(本随从左边的随从|相邻的随从)获得\+@生命值$/, m => [A('add-stat', { stat: 'health', amount: tokenCount('@'), targets: { zone: 'BOARD', owner: 'self', selector: m[1] === '相邻的随从' ? 'adjacent-to-source' : 'left-of-source', count: m[1] === '相邻的随从' ? 'all' : 1 } })]],
    [/^(?:在本局对战中，)?你的(亡灵|野兽|元素|甲虫|雏龙|扩音机|机械)(?:在本局对战中)?(?:额外)?拥有\+(\{\d\}|\d+)(?:(攻击力|生命值)|\/\+(\{\d\}|\d+))$/, m => { const rn = { 亡灵: { race: 'UNDEAD' }, 野兽: { race: 'BEAST' }, 元素: { race: 'ELEMENTAL' }, 机械: { race: 'MECH' }, 甲虫: { family: 'beetle' }, 雏龙: { family: 'whelp' }, 扩音机: { family: 'magnetic-megaphone' } }[m[1]]; const zero = { value: 0, basis: 'printed-literal' };
      const build = (atk, hp, extra = {}) => A('player-race-stat-aura', { ...rn, attack: atk, health: hp, duration: 'match', zones: 'wherever-they-are', targets: player, ...extra });
      const primary = build(m[3] === '生命值' ? zero : amount(m[2]), m[4] ? amount(m[4]) : m[3] === '生命值' ? amount(m[2]) : zero, ctx.outsideCombatAmount ? { condition: 'combat' } : {});
      return ctx.outsideCombatAmount ? [primary, build(m[3] === '生命值' ? zero : ctx.outsideCombatAmount, m[3] === '生命值' ? ctx.outsideCombatAmount : zero, { condition: 'outside-combat' })] : [primary]; }],
    [/^在本场战斗(?:中|的剩余时间内)?，你的(随从|亡灵|野兽|元素|机械|龙|海盗|鱼人)拥有\+(\{\d\}|\d+)(?:(攻击力|生命值)|\/\+(\{\d\}|\d+))$/, m => { const zero = { value: 0, basis: 'printed-literal' };
      return [A('bind-combat-stat-aura', { attack: m[3] === '生命值' ? zero : amount(m[2]), health: m[4] ? amount(m[4]) : m[3] === '生命值' ? amount(m[2]) : zero, duration: 'combat', targets: board(m[1] === '随从' ? {} : race(m[1])) })]; }],
    [/^(?:在本局对战中，)?你的?(鲜血宝石|酒馆法术|元素)(?:会在本局对战中)?使随从额外获得\+(\{\d\}|\d+)(?:(攻击力|生命值)|\/\+(\{\d\}|\d+))$/, m => { const zero = { value: 0, basis: 'printed-literal' }; const q = m[1] === '鲜血宝石' ? 'blood-gem' : m[1] === '酒馆法术' ? 'tavern-spell' : 'elemental-play'; return [A('increase-cast-quality', { quality: q, attack: m[3] === '生命值' ? zero : amount(m[2]), health: m[4] ? amount(m[4]) : m[3] === '生命值' ? amount(m[2]) : zero, duration: 'match', targets: player })]; }],
    [/^你的鲜血宝石会在本局对战中使随从额外获得\+(\{\d\}|\d+)(攻击力|生命值)$/, m => { const zero = { value: 0, basis: 'printed-literal' }; return [A('increase-cast-quality', { quality: 'blood-gem', attack: m[2] === '攻击力' ? amount(m[1]) : zero, health: m[2] === '生命值' ? amount(m[1]) : zero, duration: 'match', targets: player })]; }],
    [/^直到下个回合，你的(野兽)拥有\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('player-race-stat-aura', { race: 'BEAST', attack: amount(m[2]), health: amount(m[3]), duration: 'until-next-owner-turn', targets: player })]],
    [/^使本随从获得\+(\d+)\/\+(\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: ownSource })]],
    [/^使你的随从获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)，金色随从改为\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), goldenAttack: amount(m[3]), goldenHealth: amount(m[4]), targets: board() })]],
    [/^对它们造成(\d+)点伤害$/, m => [A('deal-damage', { amount: amount(m[1]), targets: { selector: 'previous-effect-target' } })]],
    [/^回溯该伤害$/, () => [A('rewind-hero-damage', { duration: 'immediate' })]],
    [/^回溯该伤害并获得等同于伤害量(两倍)?的属性值$/, m => [A('rewind-hero-damage', { duration: 'immediate' }), A('add-stats-from', { stat: 'both', from: 'rewound-damage', multiplier: m[1] ? 2 : 1, targets: ownSource })]],
    [/^随机将酒馆中被冻结的(一个|\d个)随从变为金色$/, m => [A('make-golden', { targets: { owner: 'tavern', zone: 'SHOP', frozen: true, count: amount(m[1] === '一个' ? '一' : m[1].replace('个', '')), selector: 'random' }, random: true, grantsEarnedTripleReward: false })]],
    [/^你的下(一|\d)个英雄技能会使目标变为金色$/, m => [A('next-hero-power-makes-target-golden', { uses: amount(m[1] === '一' ? '一' : m[1]), targets: player })]],
    [/^获得你的随从中最高的(?:攻击力和生命值|属性值)(的双倍)?$/, m => gain('both', 'highest-friendly', { multiplier: m[1] ? 2 : 1 })],
    [/^获得等同于被移除随从等级(两倍)?的铸币$/, m => [A('gain-gold', { amountFrom: 'removed-minion-tier', multiplier: m[1] ? 2 : 1, targets: player })]],
    [/^获得(\d+)枚铸币$/, m => [A('gain-gold', { amount: amount(m[1]), targets: player })]],
    [/^在本局对战中，你每使用过一张其他蹦蹦兔，便获得\+(\d+)\/\+(\d+)$/, m => [A('stats-from-match-history', { event: 'other-hopper-played', attack: amount(m[1]), health: amount(m[2]), targets: ownSource })]],
    [/^每有一(?:条|个|只)(?:其他的)?(?:友方的)?(龙|鱼人|野兽|机械|海盗|亡灵|元素|纳迦|恶魔)，便获得\+(\d+)\/\+(\d+)$/, m => [A('add-stats', { attack: amount(m[2]), health: amount(m[3]), perFriendly: { ...race(m[1]), excludeSource: true }, targets: ownSource })]],
    [/^每有一个友方(元素)，便获得\+(\{\d\}|\d+)(?:\/\+(\{\d\}|\d+)|生命值)$/, m => [A('add-stats', { attack: m[3] ? amount(m[2]) : { value: 0, basis: 'printed-literal' }, health: m[3] ? amount(m[3]) : amount(m[2]), perFriendly: race(m[1]), targets: ownSource })]],
    [/^每有一个金色友方随从，便获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), perFriendly: { golden: true }, targets: ownSource })]],
    [/^每有一个不同的友方随从类型，便获得\+(\d+)\/\+(\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), perDistinctFriendlyMinionType: true, targets: ownSource })]],
    [/^使一个友方随从获得等同于该元素等级的属性值$/, () => [A('add-stats-from', { stat: 'both', from: 'triggering-minion-tier', targets: { zone: 'BOARD', owner: 'self', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true } })]],
    [/^将另一个随从的属性值变为(\{\d\})\/(\{\d\})$/, m => [A('set-stats', { attack: amount(m[1]), health: amount(m[2]), targets: { zone: 'BOARD_OR_SHOP', owner: 'legal-option', exclude: 'source', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true } })]],
    [/^获得你在本回合中购买的下一个随从的(双倍)?属性值$/, m => gain('both', 'next-minion-bought-this-turn', { multiplier: m[1] ? 2 : 1 })],
    [/^获得该随从的属性值$/, () => gain('both', 'triggering-minion')],
    [/^获得(酒馆中生命值最高的随从的)(双倍)?属性值$/, m => gain('both', 'highest-health-shop-minion', { multiplier: m[2] ? 2 : 1 })],
    [/^传递本随从$/, () => [A('pass-card', { source: 'source', recipient: 'teammate' })]],
    [/^获取(\d)张额外复制并传递$/, m => [A('copy-card', { source: 'source', count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' }), A('pass-card', { source: 'copies', recipient: 'teammate' })]],
    [/^传递一张该牌的原始版复制$/, () => [A('copy-card', { source: 'discarded-card', originalForm: true, count: amount('一') }), A('pass-card', { source: 'copy', recipient: 'teammate' })]],
    [/^获取(\d+|一|两)张它的新复制$/, m => [A('copy-card', { source: 'triggering-card', fresh: true, count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机从(.+)中获得(一项|一种)$/, m => { const options = m[1].split(/[，或]/).filter(Boolean); return [A('grant-one-of', { options, targets: ownSource, random: true })]; }],
    [/^直到下回合，从(.+)中获得(一项|一种)$/, m => { const options = m[1].split(/[，或]/).filter(Boolean); return [A('grant-one-of', { options, duration: 'until-next-owner-turn', targets: ownSource, random: true })]; }],
    [/^使你的(圣盾|嘲讽)随从获得\+(\d+)攻击力$/, m => [A('add-stat', { stat: 'attack', amount: amount(m[2]), targets: board({ requiredKeyword: m[1] === '圣盾' ? 'DIVINE_SHIELD' : 'TAUNT' }) })]],
    [/^使一个等级(\d)的随从获得本随从的属性值$/, m => [A('add-stats-from', { stat: 'both', from: 'source', targets: { zone: 'BOARD', owner: 'self', tier: Number(m[1]), count: 1, selector: 'current-legal-option' } })]],
    [/^使一个友方金色随从获得\+(\d+)\/\+(\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: { zone: 'BOARD', owner: 'self', golden: true, count: 1, selector: 'random' }, random: true })]],
    [/^随机使一个友方金色随从获得\+(\d+)\/\+(\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: { zone: 'BOARD', owner: 'self', golden: true, count: 1, selector: 'random' }, random: true })]],
    [/^使你的随从获得等同于你当前等级(两倍)?的属性值$/, m => [A('add-stats-from', { stat: 'both', from: 'current-owner-tavern-tier', multiplier: m[1] ? 2 : 1, targets: board() })]],
    [/^在酒馆刷新后，使酒馆中最右边的随从(生命值|属性值)翻倍$/, () => null],
    [/^使酒馆中最右边的随从(生命值|属性值)翻倍$/, m => [A(m[1] === '生命值' ? 'multiply-stat' : 'multiply-stats', { ...(m[1] === '生命值' ? { stat: 'health' } : {}), multiplier: 2, targets: { owner: 'tavern', zone: 'SHOP', selector: 'rightmost', count: 1 } })]],
    [/^使酒馆中最右边的随从获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)(和圣盾)?$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: { owner: 'tavern', zone: 'SHOP', selector: 'rightmost', count: 1 }, duration: 'permanent' }), ...(m[3] ? [A('grant-keyword', { keyword: 'DIVINE_SHIELD', targets: { owner: 'tavern', zone: 'SHOP', selector: 'rightmost', count: 1 } })] : [])]],
    [/^使酒馆中最右边的随从获得\+(\{\d\}|\d+)攻击力和复生$/, m => [A('add-stat', { stat: 'attack', amount: amount(m[1]), targets: { owner: 'tavern', zone: 'SHOP', selector: 'rightmost', count: 1 } }), A('grant-keyword', { keyword: 'REBORN', targets: { owner: 'tavern', zone: 'SHOP', selector: 'rightmost', count: 1 } })]],
    [/^从(\d)个来自小型时空扭曲的(金色)?随从中选择一个，变形成为该随从，并保留本随从的属性值$/, m => [A('transform-minion', { into: { cardType: 'MINION', source: 'lesser-timewarp', ...(m[2] ? { golden: true } : {}) }, offerCount: Number(m[1]), keepStats: true, targets: ownSource, requiresCurrentLegalOptions: true })]],
    [/^使你等级最低的(?:两个)?随从变为金色$/, () => null],
    [/^召唤一个金色(.+?)并使其立即发起攻击$/, m => { const id = resolveName(sourceCard, '金色' + m[1]) ?? resolveName(sourceCard, m[1]); return id ? [A('summon', { cardId: id, golden: true, attackImmediately: true, count: amount('一'), destination: 'BOARD', capacity: 'current-board-limit' })] : null; }],
    [/^召唤一只金色(.+)$/, m => { const id = resolveName(sourceCard, m[1]); return id ? [A('summon', { cardId: id, golden: true, count: amount('一'), destination: 'BOARD', capacity: 'current-board-limit' })] : null; }],
    [new RegExp('^召唤' + number + '[只个条](\\{\\d\\})/(\\{\\d\\})的([^，。]+?)(，并使其率先攻击目标)?$'), m => { const id = resolveName(sourceCard, m[4]) ?? (m[4] === '雏龙' ? resolveTokenOrFamily(sourceCard, m[4])?.cardId : null); return id ? [A('summon', { cardId: id, attack: amount(m[2]), health: amount(m[3]), ...(m[5] ? { attackImmediately: true } : {}), count: amount(m[1]), destination: 'BOARD', capacity: 'current-board-limit' })] : null; }],
    [new RegExp('^召唤' + number + '[只个条](\\{\\d\\})/(\\{\\d\\})的(' + raceNames + ')$'), m => [A('summon', { pool: { cardType: 'MINION', ...race(m[4]) }, attack: amount(m[2]), health: amount(m[3]), count: amount(m[1]), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [new RegExp('^召唤' + number + '[只个条](\\d+)/(\\d+)(?:并具有(嘲讽|复生|圣盾|风怒))?的(' + raceNames + ')(，并使其立即攻击)?$'), m => [A('summon', { pool: { cardType: 'MINION', ...race(m[5]) }, attack: Number(m[2]), health: Number(m[3]), keywords: m[4] ? [{ 嘲讽: 'TAUNT', 复生: 'REBORN', 圣盾: 'DIVINE_SHIELD', 风怒: 'WINDFURY' }[m[4]]] : [], ...(m[6] ? { attackImmediately: true } : {}), count: amount(m[1]), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [new RegExp('^召唤' + number + '[只个条](\\d+)/(\\d+)(?:并具有(嘲讽|复生|圣盾|风怒))?的(' + raceNames + ')并使其立即攻击$'), m => [A('summon', { pool: { cardType: 'MINION', ...race(m[5]) }, attack: Number(m[2]), health: Number(m[3]), attackImmediately: true, count: amount(m[1]), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [new RegExp('^召唤' + number + '[只个条](\\d+)/(\\d+)的(' + raceNames + ')并使其立即攻击$'), m => [A('summon', { pool: { cardType: 'MINION', ...race(m[4]) }, attack: Number(m[2]), health: Number(m[3]), attackImmediately: true, count: amount(m[1]), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤一个属性值等同于本随从的鲜血宝石的魔像$/, () => [A('summon', { tokenFamily: 'blood-gem-golem', statsFrom: 'source-blood-gem-bonus', count: amount('一'), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^召唤(\d)个属性值等同于本随从的鲜血宝石的魔像$/, m => [A('summon', { tokenFamily: 'blood-gem-golem', statsFrom: 'source-blood-gem-bonus', count: amount(m[1]), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^使(.+?)获得本随从的鲜血宝石$/, () => null],
    [/^使(\{\d\}|\d)个不同的友方野猪人获得本随从的鲜血宝石$/, m => [A('copy-blood-gems', { from: 'source', targets: { zone: 'BOARD', owner: 'self', race: 'QUILBOAR', distinct: true, count: amount(m[1]) } })]],
    [/^使其(?:之外的)?友方随从获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, () => null],
    [/^使其之外的友方随从获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: { zone: 'BOARD', owner: 'self', count: 'all', exclude: 'triggering-minion' } })]],
    [/^还会使你手牌中最左边的(两张)?随从牌获得(双倍)?属性值$/, m => [A('add-stats-from', { stat: 'both', from: 'source-gained-stats', multiplier: m[2] ? 2 : 1, targets: { zone: 'HAND', owner: 'self', cardType: 'MINION', selector: 'leftmost', count: amount(m[1] ? '两' : '一') } })]],
    [/^使你的其他随从获得属性值，获得的总量为本随从的(双倍)?属性值$/, m => [A('distribute-stats-evenly', { from: 'source', multiplier: m[1] ? 2 : 1, targets: board({ exclude: 'source' }) })]],
    [/^施放(\{\d\}|\d+)次鲜血宝石弹幕$/, m => { const id = resolveName(sourceCard, '鲜血宝石弹幕'); return id ? [A('cast-tavern-spell', { spellId: id, count: amount(m[1]), doesNotCreateHandCard: true })] : null; }],
    [/^本随从施放(.+?)$/, m => { const id = resolveName(sourceCard, m[1]); return id ? [A('cast-tavern-spell', { spellId: id, count: amount('一'), targets: ownSource, doesNotCreateHandCard: true })] : null; }],
    [/^本随从对其施放一个\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)的深沉蓝调$/, m => { const id = resolveName(sourceCard, '深沉蓝调'); return id ? [A('cast-tavern-spell', { spellId: id, attack: amount(m[1]), health: amount(m[2]), targets: { selector: 'triggering-minion' }, doesNotCreateHandCard: true })] : null; }],
    [/^升级酒馆消耗的铸币减少(\d+)枚$/, m => [A('reduce-tavern-upgrade-cost', { amount: amount(m[1]), targets: player })]],
    [/^对(.+?)施放(.+)$/, m => { const id = resolveName(sourceCard, m[2]); const t2 = minionTargets(m[1], false, false); return id && t2 ? [A('cast-tavern-spell', { spellId: id, count: amount('一'), targets: t2, doesNotCreateHandCard: true })] : null; }],

    // 吞食
    [/^(?:你的)?(恶魔|其他恶魔)各吞食酒馆中的一个随从，获得其(双倍)?属性值$/, m => [A('consume-shop-minion', { consumers: board({ race: 'DEMON', ...(m[1] === '其他恶魔' ? { exclude: 'source' } : {}) }), count: 1, statsFactor: m[2] ? 2 : 1 })]],
    [/^你的恶魔各吞食酒馆中的一个随从，获得其(双倍)?属性值$/, m => [A('consume-shop-minion', { consumers: board({ race: 'DEMON' }), count: 1, statsFactor: m[1] ? 2 : 1 })]],
    [/^吞食酒馆中的一个随从以获得其(双倍)?属性值$/, m => [A('consume-shop-minion', { consumers: ownSource, count: 1, statsFactor: m[1] ? 2 : 1 })]],
    [/^吞食酒馆中的(\d)个随从(?:，获得其(双倍)?属性值)?$/, m => [A('consume-shop-minion', { consumers: ownSource, count: Number(m[1]), statsFactor: m[2] ? 2 : 1, ...(m[2] ? {} : {}) })]],
    [/^吞食酒馆中生命值最高的随从以获得其(双倍)?属性值$/, m => [A('consume-shop-minion', { consumers: ownSource, count: 1, selector: 'highest-health', statsFactor: m[1] ? 2 : 1 })]],
    [/^吞食酒馆中的一个随从，获得其(双倍)?属性值$/, m => [A('consume-shop-minion', { consumers: ownSource, count: 1, statsFactor: m[1] ? 2 : 1 })]],
    [/^另一个友方恶魔会吞食酒馆中的一个随从以获得其(双倍)?属性值$/, m => [A('consume-shop-minion', { consumers: { zone: 'BOARD', owner: 'self', race: 'DEMON', exclude: 'source', count: 1, selector: 'current-legal-option' }, count: 1, statsFactor: m[1] ? 2 : 1 })]],
    [/^吞食本随从右边的恶魔以获得其(双倍)?属性值以及(\{\d\}|\d+)枚铸币$/, m => [A('consume-friendly-minion', { consumer: ownSource, from: { zone: 'BOARD', owner: 'self', selector: 'right-of-source', race: 'DEMON', count: 1 }, statsFactor: m[1] ? 2 : 1 }), A('gain-gold', { amount: amount(m[2]), targets: player })]],
    [/^将它的属性值吐到额外(\d)个随从身上$/, m => [A('transfer-stats', { from: 'devoured-source', toCount: Number(m[1]), targets: { zone: 'BOARD', owner: 'self', count: Number(m[1]), selector: 'current-legal-option' } })]],
    [/^出售一个友方随从，将其(双倍)?属性值均等分配到其相邻随从身上$/, m => [A('sell-friendly-minion', { targets: { zone: 'BOARD', owner: 'self', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true } }), A('distribute-stats-evenly', { from: 'sold-minion', multiplier: m[1] ? 2 : 1, targets: { selector: 'adjacent-to-sold-minion' } })]],
    [/^在战斗中，在你召唤一个随从后，使其属性值(翻倍|变为三倍)$/, () => null],
    [/^每当你召唤一个随从，使其获得\+(\d+)\/\+(\d+)$/, () => null],
    [/^如果你没有空位，则本随从永久获得\+(\d+)\/\+(\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), duration: 'permanent', condition: 'combat-board-full', targets: ownSource })]],
    [/^则本随从永久获得\+(\d+)\/\+(\d+)$/, () => null],
    [/^在本场战斗的剩余时间内，在你召唤一个海盗后，使其获得\+(\d+)攻击力$/, m => [A('schedule-trigger', { event: 'friendly-minion-summoned', race: 'PIRATE', duration: 'combat', effect: { operation: 'add-stat', stat: 'attack', amount: Number(m[1]), targets: { selector: 'triggering-minion' } } })]],
    [/^使你的随从永久获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), duration: 'permanent', targets: board() })]],
    [/^还会对本随从磁力吸附(两次)?$/, m => [A('repeat-magnetic-attachment', { source: 'same-magnetic-card', count: amount(m[1] ? '两' : '一'), targets: ownSource })]],
    [/^获取一张1\/1的鱼人并教会它该法术$/, () => { const murlocId = linkedMinion(sourceCard, '魔鳍学徒'); return murlocId ? [A('generate-card', { cardId: murlocId, attack: 1, health: 1, learnedSpell: 'just-bought-tavern-spell', count: amount('一'), destination: 'HAND', capacity: 'current-hand-limit' })] : null; }],
    [/^使你的神明获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: { owner: 'self', zone: 'RESERVED_DEITY', count: 1 } })]],
    [/^选择酒馆中的一张牌，将其替换为金色鱼饵并使你最左边的野兽攻击该鱼饵$/, () => { const baitId = linkedMinion(sourceCard, '鱼饵', true); return baitId ? [A('replace-shop-card', { cardId: baitId, golden: true, targets: { owner: 'tavern', zone: 'SHOP', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true } }), A('force-attack', { attacker: { owner: 'self', zone: 'BOARD', race: 'BEAST', selector: 'leftmost', count: 1 }, target: 'replacement-bait' })] : null; }],
    [/^刷新酒馆且其中有一个金色鱼饵，并使你最左边的野兽攻击该鱼饵$/, () => { const baitId = linkedMinion(sourceCard, '鱼饵', true); return baitId ? [A('refresh-tavern', { origin: 'effect', requiredAddition: baitId, golden: true }), A('force-attack', { attacker: { owner: 'self', zone: 'BOARD', race: 'BEAST', selector: 'leftmost', count: 1 }, target: 'added-bait' })] : null; }],
    [/^弃(?:掉)?一张(法术)?牌$/, m => [A('discard-card', { count: 1, from: 'HAND', ...(m[1] ? { cardType: 'SPELL' } : {}), targets: { zone: 'HAND', owner: 'self', count: 1, requiresCurrentLegalOptions: true } })]],
    [/^弃掉你最左边的(\{\d\}|\d+)张酒馆法术牌$/, m => [A('discard-cards', { targets: { owner: 'self', zone: 'HAND', cardType: 'BATTLEGROUND_SPELL', selector: 'leftmost', count: amount(m[1]) } })]],
    [/^在本回合中，对本随从的下一个磁力吸附额外触发(一|\d+)次$/, m => [A('register-next-magnetic-extra-trigger', { extra: amount(m[1]), expires: 'turn-end', uses: 1, targets: ownSource })]],
    [/^随机施放(\{\d\}|\d+)个酒馆法术$/, m => [A('cast-random-tavern-spells', { count: amount(m[1]), ...(ctx.preferSource ? { preferredTarget: 'self', fallback: 'current-legal-target' } : {}), random: true })]],
    [/^使(.+?)获得等同于复生的随从(双倍)?攻击力的属性值$/, m => { const t = minionTargets(m[1], false, false); return t ? [A('add-stats-from', { stat: 'both', from: 'reborn-minion-attack', multiplier: m[2] ? 2 : 1, targets: t })] : null; }],
    [/^使(.+?)获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)和(一|两|\d+)个随机额外关键词$/, m => { const t = minionTargets(m[1].replace(/^另一个(?!友方)/, '另一个友方'), false, false); return t ? [A('add-stats', { attack: amount(m[2]), health: amount(m[3]), targets: t }), A('grant-random-bonus-keyword', { count: amount(m[4]), targets: t, random: true })] : null; }],
    [/^获取本场战斗中在你初始战队中的一个随从的(一|\d+)张原始版复制$/, m => [A('copy-card', { source: 'initial-friendly-current-combat-warband', originalForm: true, count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^随机提升“定罪”$/, () => [A('upgrade-hero-power', { heroPowerId: 'BG21_HERO_000p', random: true })]],
    [/^记住该元素$/, () => [A('remember-invoked-element', { from: 'triggering-invocation', targets: ownSource })]],
    [/^唤起记住的元素$/, () => [A('invoke-remembered-elements', { from: 'remembered-on-source', targets: player })]],
    [/^还会对本随从施放$/, () => [A('mirror-spell-cast-on-self', { source: 'triggering-spell', targets: ownSource })]],
    [/^获取其法术的(一|\d+)张复制$/, m => [A('copy-card', { source: 'offered-spellcraft-spell', count: amount(m[1]), destination: 'HAND', capacity: 'current-hand-limit' })]],
    [/^发现一个任务$/, () => [A('discover-card', { pool: { cardType: 'SPELL', family: 'quest' }, count: amount('一'), destination: 'PLAYER', random: true })]],
    [/^使(一个|\d+个)伙伴变为金色$/, m => [A('make-golden', { targets: { zone: 'BOARD_OR_HAND', owner: 'self', cardType: 'HERO_BUDDY', count: amount(m[1] === '一个' ? '一' : m[1].replace('个', '')), selector: 'current-legal-option', requiresCurrentLegalOptions: true }, grantsEarnedTripleReward: false })]],
    [/^将本随从左侧的随从变形成为高(一|两|\d+)级的随从$/, m => [A('transform-minion', { tierDelta: subsetCount(m[1]), maxTier: ctx.maxTier ?? 6, targets: { zone: 'BOARD', owner: 'self', selector: 'left-of-source', count: 1 }, random: true })]],
    [/^选择一个酒馆中的随从，变形成为它的(金色)?复制$/, m => [A('transform-into-copy', { source: { owner: 'tavern', zone: 'SHOP', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true }, golden: !!m[1], targets: ownSource })]],
    [/^发现(一个|两个)异虫随从并将其属性值变为(\d+)\/(\d+)(?:，该随从不会变异)?$/, m => [A('discover-card', { pool: { cardType: 'MINION', family: 'zerg' }, setStats: { attack: Number(m[2]), health: Number(m[3]) }, disableMutation: true, count: amount(m[1] === '一个' ? '一' : '两'), destination: 'HAND', random: true, capacity: 'current-hand-limit' })]],
    [/^在本场战斗中每有一个你的(机械)死亡，随机对一个敌方随从造成(\d+)点伤害$/, m => [A('deal-damage', { amount: amount(m[2]), repeatPer: { event: 'friendly-minion-died', phase: 'combat', race: tribes.get(m[1]) }, targets: { zone: 'BOARD', owner: 'enemy', selector: 'random', count: 1 }, random: true })]],
    [/^获得(两|四)顶\+(\d+)\/\+(\d+)的帽子$/, m => [A('grant-transferable-buff', { buffId: 'TB_BaconShop_HERO_36_Buddy_e', attack: amount(m[2]), health: amount(m[3]), count: amount(m[1]), passOnSale: true, targets: ownSource })]],
    [/^喂给你的随从(\{\d\}|\d+)根香蕉$/, m => { const banana = linkedNamedCard(sourceCard, '香蕉'); return banana ? [A('cast-spell-on-board', { spellId: banana.identity.cardId, count: amount(m[1]), targets: board(), random: true })] : null; }],
    [/^重复在本局对战中你所使用过的所有其他卡牌的战吼效果$/, () => [A('replay-battlecries-from-match-history', { exclude: 'source', randomTargets: true, random: true })]],
    [/^晋升至下一等级$/, () => [A('advance-tracked-tier', { maxTier: 6, slot: 1, targets: ownSource })]],
    [/^召唤一个@\/@的(触手)$/, m => resolveTokenOrFamily(sourceCard, m[1]) && [A('summon', { ...resolveTokenOrFamily(sourceCard, m[1]), attack: tokenCount('@'), health: tokenCount('@'), count: amount('一'), destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^使一个(元素)获得\+@\/\+@$/, m => [A('add-stats', { attack: tokenCount('@'), health: tokenCount('@'), targets: { zone: 'BOARD_OR_SHOP', owner: 'legal-option', count: 1, ...race(m[1]), selector: 'current-legal-option', requiresCurrentLegalOptions: true } })]],
    [/^(?:都会)?转换属性值，变为1点生命值以存活下来$/, () => [A('rebalance-stats-to-survive', { minimumHealth: 1, targets: ownSource })]],
    [/^变形成为本随从左边的随从的(金色)?复制$/, m => [A('transform-into-copy', { source: { zone: 'BOARD', owner: 'self', selector: 'left-of-source', count: 1 }, golden: !!m[1], targets: ownSource })]],
    [/^随机召唤(一|\d+)个圣盾随从$/, m => [A('summon', { pool: { cardType: 'MINION', keyword: 'DIVINE_SHIELD' }, count: amount(m[1]), random: true, destination: 'BOARD', capacity: 'current-board-limit' })]],
    [/^本随从施放(\{\d\})$/, m => [A('cast-learned-spell', { spellRef: amount(m[1]), targets: ownSource })]],
    [/^本随从施放(?:它的|它们的)(?:一张)?复制$/, () => [A('cast-spell-copy', { source: 'generated-cards', targets: ownSource, ...(ctx.preferSource ? { preferSource: true } : {}) })]],
    [/^使一只友方野兽获得\+(\d+)\/\+(\d+)以及此亡语$/, m => [A('add-stats', { attack: amount(m[1]), health: amount(m[2]), targets: { zone: 'BOARD', owner: 'self', race: 'BEAST', count: 1, selector: 'random' }, random: true }), A('grant-deathrattle', { deathrattle: { copyOf: 'source-deathrattle' }, targets: { selector: 'previous-effect-target' } })]],
    [/^为这艘船发现(一|2)位海盗船员$/, m => [A('discover-card', { pool: { cardType: 'MINION', race: 'PIRATE' }, count: amount(m[1]), destination: 'stored-on-source', random: true })]],
    [/^召唤并获取船上的海盗$/, () => [A('summon-and-gain', { from: 'stored-on-source', destinations: ['BOARD', 'HAND'], capacity: 'current-board-limit' })]],
    [/^目标的属性值(翻倍|变为三倍)$/, m => [A('multiply-stats', { multiplier: m[1] === '翻倍' ? 2 : 3, targets: { zone: 'BOARD', owner: 'self', selector: 'magnetic-host', count: 1 } })]],
    [/^还会对本随从施放(一|2)张永久的复制$/, m => [A('copy-and-cast-spell', { source: 'triggering-spell', count: amount(m[1]), duration: 'permanent', targets: ownSource })]],
    [/^你的队伍中每有一个不同的额外关键词，使你的队伍的随从获得\+(\d+)攻击力$/, m => [A('add-stat', { stat: 'attack', amount: amount(m[1]), perDistinctTeamExtraKeyword: true, targets: { zone: 'BOARD', owner: 'team', count: 'all' } })]],
    [/^使其获得圣盾和突袭$/, () => [A('grant-keyword', { keyword: 'DIVINE_SHIELD', targets: { selector: 'triggering-minion' } }), A('grant-keyword', { keyword: 'RUSH', targets: { selector: 'triggering-minion' } })]],
    [/^对相邻的敌人均造成超过目标生命值的伤害$/, () => [A('deal-excess-attack-damage', { targets: 'both-adjacent-to-attack-target', amount: 'actual-attack-damage-minus-target-remaining-health', minimum: 0 })]],
  ];
}

// ---------- 主流程 ----------
const hintTail = /（(?:还剩[^）]*|就是这回合！|就是下回合！|已完成！|已出售过！|可额外获得[^）]*|施放\{\d\}\/\d+个法术即可提升！)）$/;

function normalizeAt(text) {
  if (!text.includes('@')) return text;
  const branches = text.split(/(?<=[。！）”])@/);
  if (branches.length === 1) return text;
  const scaleNote = /（(?:在|当|会|你的|你每|每有|本回合中|施放|如果|每回合都会)[^）]*(?:提升|增加|升级)[！。]?）/;
  const cores = branches.map(branch => branch.replace(/\*\{(\d)\}\*/g, '{$1}').replace(hintTail, '').replace(scaleNote, '').replace(/（每场战斗限\{\d\}次。）$/, '').replace(/（每回合限\{\d\}次。）$/, '').replace(/（每回合两次。）$/, '').replace(/（还剩\{0\}次。）$/, ''));
  if (cores.every(core => core === cores[0])) return branches[0].replace(/\*\{(\d)\}\*/g, '{$1}').replace(hintTail, '').replace(/（每场战斗限\{\d\}次。）$/, '').replace(/（每回合限\{\d\}次。）$/, '').replace(/（每回合两次。）$/, '').replace(/（还剩\{0\}次。）$/, '');
  if (cores.length === 2) {
    const tierAdvance = /^在你使用一张等级\{0\}的随从牌后，晋升至下一等级并(使你的随从获得\+\d+\/\+\d+)。$/.exec(cores[0]);
    if (tierAdvance && cores[1] === `在你使用一张等级6的随从牌后，${tierAdvance[1]}。`) return cores[0];
    const expanded = cores[0].replace('+{1}生命值', '+{0}/+{1}').replace('+{0}攻击力', '+{0}/+{1}');
    if (expanded === cores[1]) return cores[1];
    const strip = value => value.replace(/（下回合切换为(?:生命值|攻击力)！）/g, '');
    if ((/下回合切换为/.test(branches[0]) || /下回合切换为/.test(branches[1]))
        && strip(branches[0]).replace(/攻击力|生命值/, 'X') === strip(branches[1]).replace(/攻击力|生命值/, 'X')) {
      return strip(branches[0]) + '\u0000alternating';
    }
  }
  return null;
}

const noteRules = [
  [/（还剩(\{\d\}|@)(?:[枚张个次只点]|回合)[！。]?）/, (ctx, m) => { ctx.remaining = tokenCount(m[1]); }],
  [/（还剩\{\d\}回合）/, ctx => { ctx.remaining = { value: null, basis: 'current-script-slot' }; }],
  [/（还剩\{\d\}张！）/, ctx => { ctx.remaining = { value: null, basis: 'current-script-slot' }; }],
  [/（每(场战斗|回合)限?(\{\d\}|一|两|二|\d+)次。?）/, (ctx, m) => { ctx.limit = { scope: m[1] === '回合' ? 'turn' : 'combat', times: amount(m[2]) }; }],
  [/（每场战斗限(一|两)次）/, (ctx, m) => { ctx.limit = { scope: 'combat', times: amount(m[1]) }; }],
  [/（每回合(一|两)次。）/, (ctx, m) => { ctx.limit = { scope: 'turn', times: amount(m[1]) }; }],
  [/（重复(@|\{\d\})次）/, (ctx, m) => { ctx.repeatDisplay = tokenCount(m[1]); }],
  [/（无论(?:它们|本随从)在哪）/, ctx => { ctx.whereverIt = true; }],
  [/，无论它们在哪/, ctx => { ctx.whereverIt = true; }],
  [/（([^）]+?)除外[。]?）/, (ctx, m) => { ctx.exclude = m[1]; }],
  [/（(?:\d+)%的几率传递发现的牌！）/, ctx => { ctx.passChance = true; }],
  [/（目标随机而定）/, () => {}], [/（尽可能以本随从为目标）/, ctx => { ctx.preferSource = true; }], [/（尽可能）/, () => {}],
  [/（\{\d\}\/\{\d\}）/, () => {}],
  [/（(?:在|当|会|你的|你每|每有|本回合中|施放|如果|每回合都会|每回合升级|被传递)[^）]*(?:提升|增加|升级)[！。]?）/, (ctx, m) => { ctx.scalingNote = m[0].slice(1, -1); }],
  [/（最高不超过7级！?）/, ctx => { ctx.maxTier = 7; }], [/（最高等级7）/, ctx => { ctx.maxTier = 7; }],
  [/（本随从无法三连。）/, ctx => { ctx.noTriple = true; }],
  [/（如果在战斗之外触发，改为\+(\{\d\}|\d+)！）/, (ctx, m) => { ctx.outsideCombatAmount = amount(m[1]); }],
  [/（在战斗中，在你召唤一个随从后，触手永久获得\+(\d+)\/\+(\d+)！）/, (ctx, m) => { ctx.tentacleGrowth = { attack: Number(m[1]), health: Number(m[2]) }; }],
  [/(?<!消耗)（0）/, () => {}], [/（如果存活下来）/, ctx => { ctx.fightTwice = true; }],
];

const MINION_CLAUSE_CACHE = new Map();

function buildMinionClauseEntry(fixed, printed) {
  let text = clean(printed.templateText ?? printed.text).replace(/\*\{(\d)\}\*/g, '{$1}').replace(/\(/g, '（').replace(/\)/g, '）').replace(/^([^：]*?)在战斗阶段中，/, '$1在战斗阶段中，');
  if (!text || /DNT|不要翻|废案|[A-Za-z]{4}|每回合变异|有用的刷新|有用的卡牌/.test(text)) return null;
  const at = normalizeAt(text);
  if (at == null) return null;
  const ctx = { source: fixed };
  if (at.endsWith('\u0000alternating')) { ctx.alternatingAxis = ['attack', 'health']; text = at.replace('\u0000alternating', ''); } else text = at;
  if (text.includes('@') && !/（还剩@|（重复@|获得@枚|\+@|@\/@/.test(text)) return null;
  if (/^（本随从仅需\d+个复制即变为了金色。）$/.test(text)) text = text.slice(1, -1);
  // 前导关键词（含粘连写法）
  const keywords = [];
  for (let guard = 0; guard < 6; guard++) {
    const hit = new RegExp('^(' + keywordWord + ')[，、。]?').exec(text);
    if (!hit || (hit[1] === '复生' && /^复生(?:本随从|可以)/.test(text) === false && false)) break;
    keywords.push(hit[1]); text = text.slice(hit[0].length);
  }
  text = text.replace(/复仇（([^）]+)）/g, '复仇<$1>').replace(/发动（([^）]+)）/g, '发动<$1>');
  for (const [pattern, apply] of noteRules) { for (let i = 0; i < 3; i++) { const hit = pattern.exec(text); if (!hit) break; apply(ctx, hit); text = text.replace(pattern, ''); } }
  text = text.replace(/（(\{\d\}|\d+)）/g, '$1');
  if (/[（）]/.test(text.replace(/<[^>]*>/g, ''))) return null;
  text = text.replace(/。”/g, '”');
  const sentences = text.split(/[。！]/).filter(Boolean);
  if (!sentences.length) return null;
  const table = actionTable(ctx);
  const groups = [];
  const parseAction = (body, evs) => {
    const strip = body.replace(/^&/, '').replace(/^本随从(?=(?:永久)?获得)/, '');
    let repeat = null;
    let work = strip;
    const discard = /^弃(?:掉)?一张(法术)?牌(?:，)?以(.+)$/.exec(work);
    if (discard) {
      const inner = parseAction(discard[2].replace(/^使(?=本随从对)/, ''), evs);
      return inner ? { effects: [{ operation: 'discard-card', count: 1, from: 'HAND', ...(discard[1] ? { cardType: 'SPELL' } : {}), targets: { zone: 'HAND', owner: 'self', count: 1, requiresCurrentLegalOptions: true } }, ...inner.effects], repeat: inner.repeat, improve: inner.improve } : null;
    }
    const trig = /，触发(一|两|三|四|六|\d+)次$/.exec(work) ?? /，(?:获得|发现|复制)(两)次$/.exec(work);
    if (trig) { repeat = subsetCount(trig[1]); work = work.slice(0, trig.index); }
    const upgrade = /并(?:永久)?提升此效果$/.exec(work);
    if (upgrade) work = work.slice(0, upgrade.index);
    const pieces = [work];
    const split = /^(.+?)(?:，并|并|，然后|，)(?=使|将|获|召|对|施|获取|吞|触发|弃|消灭|发现|传递|随机|提升|本随从)(.+)$/.exec(work);
    if (split) pieces.push(split[1], split[2]);
    for (const attempt of (split ? [[work], [split[1], split[2]]] : [[work]])) {
      const effects = [];
      let ok = true;
      for (const piece of attempt) {
        const produced = singleAction(piece, evs, table, ctx);
        if (!produced) { ok = false; break; }
        effects.push(...produced);
      }
      if (ok && effects.length) return { effects, repeat, improve: !!upgrade };
    }
    return null;
  };
  for (const sentence of sentences) {
    let evs = null, extra = {}, rest = null, counter = null, head = null;
    const colon = /^((?:战吼|亡语|进击|战斗开始时|暴怒|超杀)(?:，(?:战吼|亡语|进击|战斗开始时))*)：(.*)$/.exec(sentence);
    const avenge = /^复仇<([^>]+)>(?:，(战吼|亡语))?：(.*)$/.exec(sentence);
    const activate = /^发动<([^>]+)>：(.*)$/.exec(sentence);
    const oncePerTurn = /^每(回合|场战斗)(一|两)次：(.*)$/.exec(sentence);
    const standaloneLimit = /^每(回合|场战斗)(一|两)次$/.exec(sentence);
    const choose = /^抉择：(.+?)；或者(.+)$/.exec(sentence);
    if (standaloneLimit) { ctx.limit = { scope: standaloneLimit[1] === '回合' ? 'turn' : 'combat', times: amount(standaloneLimit[2]) }; continue; }
    if (colon) { evs = colon[1].split('，').map(name => COLON_EVENT[name]); rest = colon[2]; }
    else if (avenge) { evs = ['avenge', ...(avenge[2] ? [COLON_EVENT[avenge[2]]] : [])]; counter = { threshold: tokenCount(avenge[1]), scope: 'combat', advancesOn: 'friendly-minion-died', reset: 'on-payout' }; rest = avenge[3]; }
    else if (activate) { evs = ['activate']; ctx.activationCost = tokenCount(activate[1]); extra = { activationCost: ctx.activationCost }; rest = activate[2]; }
    else if (oncePerTurn) { ctx.limit = { scope: oncePerTurn[1] === '回合' ? 'turn' : 'combat', times: amount(oncePerTurn[2]) }; const inner = parseHeader(oncePerTurn[3]); evs = inner ? [inner.event] : ['turn-limited-effect']; extra = inner ? inner.extra : {}; rest = inner ? inner.rest : oncePerTurn[3]; }
    else if (choose) {
      const left = parseAction(choose[1].replace(/^\+/, '获得+'), ['choose-one']), right = parseAction(choose[2].replace(/^\+/, '获得+'), ['choose-one']);
      if (!left || !right) return null;
      const inheritedTargets = left.effects[0]?.targets;
      const rightEffects = right.effects.map(e => ({ ...e, ...(inheritedTargets && e.targets?.selector === 'triggering-minion' ? { targets: inheritedTargets } : {}), guard: { choiceBranch: 1 } }));
      groups.push({ events: ['choose-one'], extra: {}, counter: null, condition: null, repeat: null, improve: false, modifiers: [],
        effects: [...left.effects.map(e => ({ ...e, guard: { choiceBranch: 0 } })), ...rightEffects], choice: { kind: 'choose-one', required: 1, optionCount: 2 } });
      continue;
    }
    else {
      head = parseHeader(sentence);
      if (head) { evs = [head.event]; extra = head.extra; rest = head.rest; }
    }
    if (!evs) {
      // 无触发头的句子：后置修饰句、被动，或延续上一句触发的动作
      const mod = modifierSentence(sentence, groups, ctx);
      if (mod) continue;
      const passive = passiveSentence(sentence, ctx);
      if (passive) { groups.push(passive); continue; }
      const last = groups[groups.length - 1];
      if (last?.events && !last.events.includes('passive-read')) {
        const cont = /^如果你没有空位，则(.+)$/.exec(sentence);
        const contDiscard = /^每弃掉一张，便获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/.exec(sentence);
        const contOverflow = /^对你最左边的随从施放手牌中放不下的宝石$/.exec(sentence);
        const contQuestReward = /^完成该任务即可获取一袋(\d+)枚装的铸币$/.exec(sentence);
        const contTempDeathrattle = /^直到下回合，获得“亡语：获取(一|2)张该牌的复制”$/.exec(sentence);
        if (contDiscard) {
          last.effects.push({ operation: 'add-stats', attack: amount(contDiscard[1]), health: amount(contDiscard[2]), repeat: 'actual-cards-discarded-by-this-trigger', targets: ownSource });
          continue;
        }
        if (contOverflow) {
          last.effects.push({ operation: 'play-blood-gems', condition: 'hand-overflow', targets: { owner: 'self', zone: 'BOARD', selector: 'leftmost', count: 1 } });
          continue;
        }
        if (contQuestReward) {
          const rewardId = questRewardGoldCard(Number(contQuestReward[1]));
          if (!rewardId) return null;
          last.effects.push({ operation: 'grant-quest-reward-card', cardId: rewardId, goldAmount: Number(contQuestReward[1]), trigger: 'selected-quest-completed', destination: 'HAND' });
          continue;
        }
        if (contTempDeathrattle) {
          last.effects.push({ operation: 'grant-temporary-deathrattle', duration: 'until-next-owner-turn', deathrattle: { operation: 'copy-card', source: 'discovered-card', count: amount(contTempDeathrattle[1]), destination: 'HAND', capacity: 'current-hand-limit' }, targets: ownSource });
          continue;
        }
        const next = parseAction(cont ? cont[1] : sentence, last.events);
        if (!next) return null;
        last.effects.push(...next.effects.map(e => ({ ...e, ...(cont ? { condition: 'combat-board-full' } : {}) })));
        continue;
      }
      return null;
    }
    if ((avenge || activate || colon || head) && /^(?:此效果)?(?:永久)?提升(?:此效果|\+\d+\/\+\d+)?$/.test(rest)) {
      const last = groups[groups.length - 1];
      if (!last) return null;
      last.modifiers.push({ kind: 'improve-on', event: evs[0] });
      continue;
    }
    let condition = null;
    const cond = /^如果(.+?)，则?(.+)$/.exec(rest);
    if (cond) { const hit = conditions.find(([pattern]) => pattern.test(cond[1])); if (!hit) return null; condition = hit[1]; rest = cond[2]; }
    const parsed = parseAction(rest, evs);
    if (!parsed) return null;
    groups.push({ events: evs, extra, counter, condition, ...parsed, modifiers: [] });
  }
  if (ctx.tentacleGrowth) {
    groups.push({
      events: ['friendly-minion-summoned'], extra: { phase: 'combat' }, counter: null, condition: null, repeat: null, improve: false, modifiers: [],
      effects: [{ operation: 'grow-token-family', tokenFamily: 'tentacle', attack: { value: ctx.tentacleGrowth.attack, basis: 'printed-literal' }, health: { value: ctx.tentacleGrowth.health, basis: 'printed-literal' }, duration: 'permanent' }],
    });
  }
  if (!groups.length) return null;
  const triggers = [], effects = [];
  for (const group of groups) {
    for (const event of group.events ?? ['passive']) {
      if (!triggers.some(t => t.event === event)) triggers.push({ event, owner: 'self', ...(group.extra ?? {}), ...(group.condition ? { condition: group.condition } : {}) });
      for (const effect of group.effects) {
        effects.push({ ...effect, trigger: effect.trigger ?? event, ...(group.condition ? { condition: group.condition } : {}),
          ...(group.repeat ? { repetitions: group.repeat } : {}), ...(group.improve ? { selfImprove: true } : {}),
          ...(group.modifiers?.length ? { modifiers: group.modifiers } : {}) });
      }
    }
  }
  const counter = groups.find(g => g.counter)?.counter;
  const choice = groups.find(g => g.choice)?.choice;
  return {
    activationCost: ctx.activationCost ?? null,
    baseRule: {
      triggers, effects: effects.map((effect, sequence) => ({ ...effect, sequence })),
      targets: effects.find(e => e.targets)?.targets ?? ownSource,
      duration: groups.every(g => (g.events ?? []).every(e => e === 'combat-start' || e === 'frenzy')) ? 'combat' : 'trigger-phase',
      random: effects.some(e => e.random === true),
      ...(choice ? { choice } : {}), ...(counter ? { counter } : {}), ...(ctx.limit ? { limits: ctx.limit } : {}), ...(ctx.remaining ? { remaining: ctx.remaining } : {}),
      ...(ctx.alternatingAxis ? { alternatingAxis: ctx.alternatingAxis } : {}), ...(ctx.scalingNote ? { scalingNote: ctx.scalingNote } : {}),
      ...(ctx.whereverIt ? { appliesWhereverSource: true } : {}), ...(keywords.length ? { passiveKeywords: keywords } : {}),
      executionStatus: effects.some(e => e.targets?.requiresCurrentLegalOptions) ? 'requires-current-legal-option' : 'automatic-on-source-event',
      observationRequired: ['current-source-trigger-and-recipient', 'current-effect-slots-and-retention'],
    },
  };
}

function minionClauseRule(facts, live = null) {
  const { identity, printed } = facts ?? {};
  const fixed = catalogRecordsFor(facts)[identity?.cardId];
  if (!fixed || printed?.type !== 'MINION' || fixed.printed.type !== 'MINION' || fixed.identity.dbfId !== identity.dbfId || REFUSED.has(identity.cardId)
      || clean(printed.templateText ?? printed.text) !== clean(fixed.printed.templateText ?? fixed.printed.text)
      || fixed.printed.scriptSlots.some((value, index) => (printed.scriptSlots?.[index] ?? null) !== value)) return null;
  const cacheKey = `${facts?.availability?.rulesetId ?? 'base'}:${identity.cardId}`;
  let cached = MINION_CLAUSE_CACHE.get(cacheKey);
  if (cached === undefined) {
    cached = buildMinionClauseEntry(fixed, printed);
    MINION_CLAUSE_CACHE.set(cacheKey, cached);
  }
  if (!cached) return null;
  const observedCost = live?.current?.activationCost;
  const cost = cached.activationCost ? { type: 'gold', ...(typeof observedCost === 'number' && Number.isFinite(observedCost) ? { value: observedCost, slot: null, basis: 'current-activation-cost' } : cached.activationCost) } : null;
  return { ...structuredClone(cached.baseRule), ...(cost ? { cost } : {}) };
}

function singleAction(body, evs, table, ctx) {
  const text = body.replace(/^&/, '');
  const selected = resourceOrDamage(text, evs, ctx.source) ?? statTarget(text, evs.includes('battlecry')) ?? fixedSummon(text, ctx.source);
  if (selected) {
    const stats = selected.stats ?? statAndKeywordOperations(String(selected.body).replace(/^永久获得/, ''));
    if (stats && !stats.some(effect => effect.operation.startsWith('set-') && !['set-stats', 'set-sale-gold', 'set-sale-gold-bonus'].includes(effect.operation))) {
      const duration = selected.retention === '永久' || String(selected.body ?? '').startsWith('永久获得') ? 'permanent' : selected.retention === '在本局对战中' ? 'match' : selected.retention ? 'until-next-owner-turn' : undefined;
      const persistentShop = selected.targets?.zone === 'SHOP' && selected.retention === '在本局对战中' && stats.every(effect => ['add-stats', 'add-stat', 'persistent-shop-stats'].includes(effect.operation));
      return stats.map(effect => ({ ...effect, targets: selected.targets, ...(effect.duration ?? duration ? { duration: effect.duration ?? duration } : {}), ...(selected.random ? { random: true } : {}), ...(selected.condition ? { condition: selected.condition } : {}),
        ...(persistentShop && effect.operation !== 'persistent-shop-stats' ? { operation: 'persistent-shop-stats', statOperation: effect.operation } : {}) }));
    }
  }
  for (const [pattern, build] of table) {
    const hit = pattern.exec(text);
    if (!hit) continue;
    const produced = build(hit);
    if (produced) return produced;
  }
  return null;
}

function modifierSentence(sentence, groups, ctx) {
  const last = groups[groups.length - 1];
  if (!last) return false;
  const add = (kind, extra = {}) => { last.modifiers.push({ kind, ...extra }); return true; };
  let m;
  if ((m = /^触发(一|两|三|四|六|\d+)次$/.exec(sentence))) { last.repeat = subsetCount(m[1]); return true; }
  if (/^在本回合中你每使用过一张元素牌，(?:就)?重复一次$/.test(sentence)) return add('repeat-per', { per: 'elemental-played-this-turn' });
  if (/^在本回合中你每使用过一张(?:其他)?牌，重复一次$/.test(sentence)) return add('repeat-per', { per: 'card-played-this-turn' });
  if (/^在本回合中你每使用过一张(?:其他)?随从牌，重复一次$/.test(sentence)) return add('repeat-per', { per: 'minion-played-this-turn' });
  if (/^在本回合中你每购买过一个海盗，重复一次$/.test(sentence)) return add('repeat-per', { per: 'pirate-bought-this-turn' });
  if (/^每有一个友方金色随从，重复一次$/.test(sentence)) return add('repeat-per', { per: 'friendly-golden-minion' });
  if (/^本随从每拥有一个额外关键词，重复一次$/.test(sentence)) return add('repeat-per', { per: 'source-extra-keyword' });
  if ((m = /^在你(.+?)后，?(?:永久|在本回合中)?提升此效果$/.exec(sentence)) || (m = /^在你(.+?)后提升此效果$/.exec(sentence)) || (m = /^在你(.+?)后提升$/.exec(sentence))) return add('improve-on', { event: m[1] });
  if (/^在你的回合结束时，提升此效果$/.test(sentence)) return add('improve-on', { event: 'owner-turn-end' });
  if (/^复仇<[^>]+>：(?:此效果)?(?:永久)?提升(?:此效果|\+\d+\/\+\d+)?$/.test(sentence) || /^复仇<[^>]+>：永久提升此效果$/.test(sentence)) return add('improve-on', { event: 'avenge' });
  if ((m = /^复仇：此效果永久提升\+(\d+)\/\+(\d+)$/.exec(sentence))) return add('improve-on', { event: 'avenge', attack: Number(m[1]), health: Number(m[2]) });
  if ((m = /^金色随从改为(?:获得)?\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/.exec(sentence))) return add('golden-values', { attack: amount(m[1]), health: amount(m[2]) });
  if (/^金色随从可永久保留此效果$/.test(sentence)) return add('golden-retains');
  if ((m = /^该宝石还能使野猪人获得(圣盾|嘲讽)$/.exec(sentence))) return add('gem-extra-keyword', { keyword: m[1] === '圣盾' ? 'DIVINE_SHIELD' : 'TAUNT' });
  if (/^保留附加效果$/.test(sentence)) return add('keep-enchantments');
  if (/^复制具有所有生命值和附加效果$/.test(sentence)) return add('copy-keeps-health-and-enchantments');
  if ((m = /^如果你已有宝箱，改为使其提前(\{\d\}|\d+)回合打开$/.exec(sentence))) return add('existing-chest-advance', { turns: amount(m[1]) });
  if (/^这些金色随从牌不会获得三连奖励$/.test(sentence)) return add('no-triple-reward');
  if ((m = /^本随从无法三连$/.exec(sentence))) { ctx.noTriple = true; return true; }
  if (/^这两个异虫不会变异$/.test(sentence)) return add('disable-mutation');
  if (/^帽子会在出售时传递给一个友方随从$/.test(sentence)) return add('pass-buff-on-sale', { target: 'friendly-minion' });
  if (/^然后依此法检定并获得生命值$/.test(sentence)) return add('repeat-for-health');
  if ((m = /^你的鲜血宝石使随从额外获得\+(\{\d\}|\d+)(攻击力|生命值)$/.exec(sentence))) return false;
  return false;
}

function passiveSentence(sentence, ctx) {
  const A = (operation, fields = {}) => ({ operation, ...fields });
  const wrap = (effects, extra = {}) => ({ events: ['passive-read'], extra: {}, effects, modifiers: [], ...extra });
  let m;
  const zeroValue = { value: 0, basis: 'printed-literal' };
  if ((m = /^升级酒馆消耗的铸币减少(\d+)枚$/.exec(sentence))) return wrap([A('reduce-tavern-upgrade-cost', { amount: amount(m[1]), targets: player })]);
  if ((m = /^每回合中，有(两|四)张酒馆法术的消耗减少(\d+)$/.exec(sentence))) return wrap([A('reduce-purchase-cost', { appliesTo: 'tavern-spell', amount: amount(m[2]), limitPerTurn: amount(m[1]), targets: player })]);
  if (/^圣盾$/.test(sentence)) return null;
  if (/^本随从始终为金色，但不会获取三连奖励$/.test(sentence)) return wrap([A('force-golden-form', { grantsTripleReward: false, targets: ownSource })]);
  if ((m = /^你的(其他)?(亡灵|野兽|元素|龙|海盗|鱼人|机械|恶魔|纳迦|野猪人)拥有\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/.exec(sentence))) return wrap([A('grant-board-aura', { attack: amount(m[3]), health: amount(m[4]), targets: board({ ...race(m[2]), ...(m[1] ? { exclude: 'source' } : {}) }) })]);
  if (/^你的英雄免疫$/.test(sentence)) return wrap([A('grant-hero-immunity', { targets: { zone: 'HERO', owner: 'self' } })]);
  if ((m = /^出售本随从可以获得(\d+)枚铸币$/.exec(sentence))) return wrap([A('set-sale-gold', { amount: Number(m[1]), targets: player })]);
  if ((m = /^如果你输掉了上一场战斗，出售本随从可以获得(\d+)枚铸币$/.exec(sentence))) return wrap([A('set-sale-gold', { amount: Number(m[1]), condition: 'owner-lost-last-combat', targets: player })]);
  if ((m = /^冲锋，在战场上每有一个其他鱼人便拥有\+(\d+)攻击力$/.exec(sentence)) || (m = /^在战场上每有一个其他鱼人便拥有\+(\d+)攻击力$/.exec(sentence))) return wrap([A('add-stat', { stat: 'attack', amount: amount(m[1]), perFriendly: { race: 'MURLOC', excludeSource: true }, targets: ownSource })]);
  if (/^如果这张牌在你的手牌中，每个回合都会随机变成一张(金色)?随从牌$/.test(sentence)) return wrap([A('transform-source-each-turn', { condition: 'source-in-hand', pool: { cardType: 'MINION', ...(/金色/.test(sentence) ? { golden: true } : {}) }, keepEnchantments: true, random: true })]);
  if ((m = /^获取你每回合出售的第一个元素的(一|\d+)张原始版复制$/.exec(sentence))) return wrap([A('copy-card', { source: 'first-sold-elemental-each-turn', originalForm: true, count: amount(m[1]), trigger: 'owner-minion-sold', limit: 'first-per-turn', destination: 'HAND', capacity: 'current-hand-limit' })]);
  if ((m = /^在本局对战中，你每使用一张金色随从牌，便拥有\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/.exec(sentence))) return wrap([A('stats-from-match-history', { event: 'golden-minion-played', attack: amount(m[1]), health: amount(m[2]), where: 'wherever-it-is', targets: ownSource })]);
  if ((m = /^在本局对战中，你每召唤过一个(海盗)，便拥有\+(\d+)\/\+(\d+)$/.exec(sentence))) return wrap([A('stats-from-match-history', { event: 'friendly-minion-summoned', filter: m[1], attack: amount(m[2]), health: amount(m[3]), where: 'wherever-it-is', targets: ownSource })]);
  if (/^本随从的攻击力始终等同于其生命值$/.test(sentence)) return wrap([A('bind-attack-to-health', { targets: ownSource })]);
  if ((m = /^你的(亡语|战吼|进击|回合结束效果)(?:和(亡语|战吼|进击))?(?:，(亡语|战吼|进击))?(?:和(进击))?会触发(两|三)次$/.exec(sentence))) {
    const names = [m[1], m[2], m[3], m[4]].filter(Boolean);
    const fam = { 亡语: 'deathrattle', 战吼: 'battlecry', 进击: 'rally', 回合结束效果: 'turn-end' };
    return wrap(names.map(n => A('set-trigger-multiplier', { family: fam[n], count: m[5] === '两' ? 2 : 3, targets: player })));
  }
  if ((m = /^你的战吼，亡语和进击会触发(两|三)次$/.exec(sentence))) return wrap(['battlecry', 'deathrattle', 'rally'].map(f => A('set-trigger-multiplier', { family: f, count: m[1] === '两' ? 2 : 3, targets: player })));
  if ((m = /^你的亡语额外触发(两|一)次$/.exec(sentence))) return wrap([A('set-trigger-multiplier', { family: 'deathrattle', count: m[1] === '两' ? 3 : 2, targets: player })]);
  if ((m = /^你的召唤随从的卡牌召唤数量(翻倍|变为三倍)$/.exec(sentence))) return wrap([A('set-summon-count-multiplier', { multiplier: m[1] === '翻倍' ? 2 : 3, targets: player })]);
  if (/^你的风怒随从拥有超级风怒$/.test(sentence)) return wrap([A('upgrade-keyword', { from: 'WINDFURY', to: 'MEGA_WINDFURY', targets: board() })]);
  if ((m = /^相邻的随从拥有\+(\d+)攻击力$/.exec(sentence))) return wrap([A('grant-board-aura', { attack: amount(m[1]), health: { value: 0, basis: 'printed-literal' }, targets: { zone: 'BOARD', owner: 'self', selector: 'adjacent-to-source', count: 'all' } })]);
  if ((m = /^你的(海盗和元素|元素|海盗)使随从额外获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/.exec(sentence))) return wrap([A('increase-cast-quality', { quality: 'race-play', races: m[1] === '海盗和元素' ? ['PIRATE', 'ELEMENTAL'] : [m[1] === '元素' ? 'ELEMENTAL' : 'PIRATE'], attack: amount(m[2]), health: amount(m[3]), targets: player })]);
  if ((m = /^你的酒馆法术使随从额外获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/.exec(sentence))) return wrap([A('increase-cast-quality', { quality: 'tavern-spell', attack: amount(m[1]), health: amount(m[2]), targets: player })]);
  if ((m = /^你的鲜血宝石会在本局对战中使随从额外获得\+(\{\d\}|\d+)(攻击力|生命值)$/.exec(sentence))) return null;
  if ((m = /^你在战斗中的鲜血宝石使随从获得的属性值变为(两倍|三倍)$/.exec(sentence))) return wrap([A('multiply-cast-quality', { quality: 'blood-gem', phase: 'combat', multiplier: m[1] === '两倍' ? 2 : 3, targets: player })]);
  if ((m = /^你的其他(亡灵|野兽)额外拥有等同于你当前等级(两倍)?的攻击力$/.exec(sentence))) return wrap([A('grant-board-aura', { attackFrom: 'current-owner-tavern-tier', multiplier: m[2] ? 2 : 1, targets: board({ race: tribes.get(m[1]), exclude: 'source' }) })]);
  if (/^本随从总会攻击攻击力最低的敌方随从$/.test(sentence)) return wrap([A('set-attack-targeting', { rule: 'lowest-attack-enemy', targets: ownSource })]);
  if (/^本随从总会攻击可以击杀的敌方随从$/.test(sentence)) return wrap([A('set-attack-targeting', { rule: 'killable-enemy', targets: ownSource })]);
  if (/^本随从无法获得属性值$/.test(sentence)) return wrap([A('block-stat-gain', { targets: ownSource })]);
  if (/^本随从的攻击力始终等同于其生命值$/.test(sentence)) return wrap([A('bind-attack-to-health', { targets: ownSource })]);
  if ((m = /^本随从的圣盾承受(\{\d\}|\d+)次伤害才会破灭$/.exec(sentence))) return wrap([A('set-divine-shield-hits', { hits: amount(m[1]), targets: ownSource })]);
  if (/^本随从复生时会具有所有攻击力(和生命值)?$/.test(sentence)) return wrap([A('restore-stats-on-reborn', { stats: /生命值/.test(sentence) ? 'attack-and-health' : 'attack', targets: ownSource })]);
  if (/^本随从获得的亡语会触发两次$/.test(sentence)) return wrap([A('set-trigger-multiplier', { family: 'granted-deathrattle', count: 2, targets: ownSource })]);
  if (/^你的所有龙均可永久保留战斗阶段获得的额外关键词和(双倍)?属性值$/.test(sentence) || /^相邻的龙可永久保留战斗阶段获得的额外关键词和(双倍)?属性值$/.test(sentence)) return wrap([A('retain-combat-gains', { statMultiplier: /双倍/.test(sentence) ? 2 : 1, retainExtraKeywords: true, targets: board({ race: 'DRAGON' }) })]);
  if (/^你的酒馆法术在战斗中会额外施放(一|2)次$/.test(sentence) || /^在战斗中，你的法术会额外施放(一|2)次$/.test(sentence)) return wrap([A('add-spell-casts', { phase: 'combat', extra: /2/.test(sentence) ? 2 : 1, targets: player })]);
  if (/^从你手牌中使用的鲜血宝石会额外施放2次$/.test(sentence)) return wrap([A('add-blood-gem-casts', { extra: 2, from: 'hand', targets: player })]);
  if (/^你的以友方随从为目标的法术会施放三次$/.test(sentence)) return wrap([A('set-spell-cast-multiplier', { count: 3, targets: player })]);
  if (/^你的抉择牌和英雄技能可以同时拥有两种效果$/.test(sentence)) return wrap([A('enable-dual-choose-one', { scope: ['choose-one-cards', 'hero-power'], targets: player })]);
  if ((m = /^每回合中(?:有|你的)?(一|两|\{\d\})张?(?:酒馆法术牌|恶魔牌|抉择牌)可用生命值购买，而非铸币$/.exec(sentence))) return wrap([A('set-purchase-currency', { currency: 'health', limitPerTurn: amount(m[1]), appliesTo: /酒馆法术/.test(sentence) ? 'tavern-spell' : 'demon', targets: player })]);
  if ((m = /^每回合中，有(一|两)张(酒馆法术牌|恶魔牌)可用生命值购买，而非铸币$/.exec(sentence))) return wrap([A('set-purchase-currency', { currency: 'health', limitPerTurn: amount(m[1]), appliesTo: m[2] === '酒馆法术牌' ? 'tavern-spell' : 'demon', targets: player })]);
  if ((m = /^每回合中，有(两)张酒馆法术的消耗减少2$/.exec(sentence))) return null;
  if ((m = /^每回合中有两张抉择牌可以同时拥有两种效果$/.exec(sentence))) return wrap([A('enable-dual-choose-one', { limitPerTurn: amount('两'), scope: ['choose-one-cards'], targets: player })]);
  if ((m = /^每回合中，你召唤的(一|两)个随从获得复生$/.exec(sentence))) return wrap([A('grant-keyword-to-summons', { keyword: 'REBORN', limitPerTurn: amount(m[1]), targets: player })]);
  if ((m = /^每回合中，有一个酒馆法术会额外施放(一|两)次$/.exec(sentence))) return wrap([A('add-spell-casts', { limitPerTurn: 1, extra: amount(m[1]), targets: player })]);
  if ((m = /^每回合中(有|你的)?(一|两|四)次(?:刷新免费|免费传递)$/.exec(sentence)) || (m = /^每回合中，有(一|两|四)次刷新免费$/.exec(sentence))) return wrap([A(/传递/.test(sentence) ? 'make-pass-free' : 'grant-free-refreshes', { count: amount(m[2] ?? m[1]), trigger: 'owner-turn-start', targets: player })]);
  if (/^每回合中有两次免费传递$/.test(sentence)) return wrap([A('make-pass-free', { count: amount('两'), trigger: 'owner-turn-start', targets: player })]);
  if (/^当酒馆中没有你的英雄技能对应的随从类型时，你的刷新免费$/.test(sentence)) return wrap([A('make-refresh-free', { condition: 'no-hero-power-race-in-tavern', targets: player })]);
  if (/^每回合中你的队伍第一次传递时，获得\+(\d+)\/\+(\d+)$/.test(sentence)) return null;
  if ((m = /^酒馆总会额外提供(\{\d\}|一|\d+)张酒馆法术牌$/.exec(sentence))) return wrap([A('add-tavern-offer', { cardType: 'BATTLEGROUND_SPELL', count: amount(m[1]), targets: { owner: 'tavern', zone: 'SHOP' } })]);
  if ((m = /^每当酒馆刷新时，总会额外提供(一|2|两)(张酒馆法术牌|个海盗|个冻结的元素|个更高等级的随从|个具有\+\{\d\}\/\+\{\d\}的恶魔)$/.exec(sentence))) return null;
  if ((m = /^在本局对战中，你的(元素)使随从额外获得\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/.exec(sentence))) return wrap([A('increase-cast-quality', { quality: 'elemental-play', attack: amount(m[2]), health: amount(m[3]), duration: 'match', targets: player })]);
  if ((m = /^本随从仅需(\d+)个复制即变为了金色$/.exec(sentence))) return wrap([A('set-golden-merge-requirement', { copiesRequired: { value: Number(m[1]), basis: 'printed-literal' }, targets: ownSource })]);
  if ((m = /^可以磁力吸附在(机械|亡灵)或(机械|亡灵)上$/.exec(sentence))) return wrap([A('magnetic-allowed-races', { races: [tribes.get(m[1]), tribes.get(m[2])], logic: 'either', targets: ownSource })]);
  if ((m = /^每回合中，你使用的(?:第)?(一|前两)张三连奖励会发现金色随从$/.exec(sentence))) return wrap([A('upgrade-triple-reward-discover', { golden: true, limitPerTurn: amount(m[1] === '一' ? '一' : '两'), targets: player })]);
  if ((m = /^你的(第一个|前两个)攻击的随从拥有仅在一次攻击中有效的“攻击时免疫”$/.exec(sentence))) return wrap([A('grant-first-attack-immunity', { count: amount(m[1] === '第一个' ? '一' : '两'), usesPerAttack: 1, targets: board() })]);
  if ((m = /^“神奇魔术”会从优化的奥秘中选择(两次)?$/.exec(sentence))) return wrap([A('upgrade-hero-power-pool', { heroPowerId: 'TB_BaconShop_HP_020', pool: 'upgraded-secrets', ...(m[1] ? { times: 2 } : {}), targets: player })]);
  if ((m = /^“奥术变易”会将牌随机替换为高(一|两)级的牌$/.exec(sentence))) return wrap([A('modify-hero-power-transform', { heroPowerId: 'TB_BaconShop_HP_052', tierDelta: subsetCount(m[1]), random: true, targets: player })]);
  if (/^同时对其攻击目标相邻的随从造成伤害$/.test(sentence)) return { events: ['source-attacks'], extra: {}, effects: [A('cleave-damage', { amountFrom: 'current-attacking-minion', targets: 'both-adjacent-to-attack-target', duration: 'combat' })], modifiers: [] };
  if ((m = /^在本局对战中，你的(亡灵|野兽|甲虫|雏龙|扩音机|元素)(?:额外)?拥有\+(\{\d\}|\d+)(?:(攻击力|生命值)|\/\+(\{\d\}|\d+))(?:，?无论它们在哪)?$/.exec(sentence))) {
    const rn = { 亡灵: { race: 'UNDEAD' }, 野兽: { race: 'BEAST' }, 元素: { race: 'ELEMENTAL' }, 甲虫: { family: 'beetle' }, 雏龙: { family: 'whelp' }, 扩音机: { family: 'magnetic-megaphone' } }[m[1]];
    const zero = { value: 0, basis: 'printed-literal' };
    return wrap([A('player-race-stat-aura', { ...rn, attack: m[3] === '生命值' ? zero : amount(m[2]), health: m[4] ? amount(m[4]) : m[3] === '生命值' ? amount(m[2]) : zero, duration: 'match', zones: 'wherever-they-are', targets: player })]);
  }
  if ((m = /^在本局对战中，你每召唤过一个(其他星元自动机|海盗)，便拥有\+(\d+)\/\+(\d+)$/.exec(sentence))) return wrap([A('stats-from-match-history', { event: 'friendly-minion-summoned', filter: m[1], attack: amount(m[2]), health: amount(m[3]), where: 'wherever-it-is', targets: ownSource })]);
  if ((m = /^在本局对战中，你每使用过一张金色随从牌，便拥有\+(\{\d\}|\d+)\/\+(\{\d\}|\d+)$/.exec(sentence))) return wrap([A('stats-from-match-history', { event: 'golden-minion-played', attack: amount(m[1]), health: amount(m[2]), where: 'wherever-it-is', targets: ownSource })]);
  if ((m = /^在本局对战中，每有一个你的队伍的萨莱因铭文师死亡，便拥有\+(\d+)\/\+(\d+)$/.exec(sentence))) return wrap([A('stats-from-match-history', { event: 'team-scribe-died', attack: amount(m[1]), health: amount(m[2]), where: 'wherever-it-is', targets: ownSource })]);
  if ((m = /^每个回合中第一张被用于本随从的鲜血宝石使其额外获得\+(\d+)\/\+(\d+)$/.exec(sentence))) return wrap([A('increase-gem-quality-on-source', { attack: amount(m[1]), health: amount(m[2]), limit: 'first-per-turn', targets: ownSource })]);
  if (/^在你的回合结束时，本随从对你的所有随从各使用(一|2)张鲜血宝石$/.test(sentence)) return null;
  if ((m = /^你的队伍中每有一个不同的额外关键词，使你的队伍的随从获得\+(\d+)攻击力$/.exec(sentence))) return null;
  if (/^每回合从手牌对本随从使用的前(\d)张塑造法术的法术牌永久有效$/.test(sentence)) return wrap([A('make-spellcraft-permanent', { limitPerTurn: amount(sentence.match(/前(\d)张/)[1]), targets: ownSource })]);
  if (/^每回合一次：当塑造法术的法术被用于本随从时，获取它的(\d)张新复制$/.test(sentence)) return null;
  if (/^好事成霜还会使这两个随从获得等同于你当前等级的属性值(?:，获得两次)?$/.test(sentence)) return wrap([A('add-stats-from', { stat: 'both', from: 'current-owner-tavern-tier', targets: { selector: 'hero-power-targets' } })]);
  return null;
}

module.exports = { minionClauseRule };
