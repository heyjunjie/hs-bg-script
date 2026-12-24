'use strict';

const { statAndKeywordOperations } = require('./attachment-stat-rules');
const { records } = require('./card-catalog.json');
const season260747Records = require('./card-catalog-37.2.2-260747.json').records;
const catalogRecordsFor = rulesetId => rulesetId === 'hsdata-260747-37.2.2' ? season260747Records : records;

const tribes = new Map([
  ['野兽', 'BEAST'], ['恶魔', 'DEMON'], ['龙', 'DRAGON'], ['元素', 'ELEMENTAL'],
  ['机械', 'MECH'], ['鱼人', 'MURLOC'], ['纳迦', 'NAGA'], ['海盗', 'PIRATE'],
  ['野猪人', 'QUILBOAR'], ['亡灵', 'UNDEAD'], ['畸变怪', 'ABERRATION'],
]);
const minion = '(' + [...tribes.keys(), '随从'].join('|') + ')';
const groups = [
  [/^(?:你的|你)(所有其他|其他|所有)?/, 'BOARD', 'self'],
  [/^酒馆中的(?:所有)?/, 'SHOP', 'tavern'],
];
const edges = new Map([['最左边', 'leftmost'], ['最右边', 'rightmost'], ['本随从左边', 'left-of-source'],
  ['本随从右边', 'right-of-source'], ['相邻', 'adjacent-to-source']]);
const positions = new RegExp('^(?:你)?(' + [...edges.keys()].join('|') +
  ')的(?:(一|两|二|三|[1-7])[个条只])?' + minion + '$');
const targetOne = new RegExp('^(?:一个|一只|一条)(友方的?|敌方的?)?' + minion + '$');
const exactMinion = new RegExp('^' + minion + '$');

const primary = { 战吼: 'battlecry', 亡语: 'deathrattle', 进击: 'rally', 战斗开始时: 'combat-start' };
const schedules = [
  ['在你的回合结束时，', 'owner-turn-end'],
  ['在你的回合开始时，', 'owner-turn-start'],
  ['在战斗中，在你召唤一个随从后，', 'friendly-minion-summoned', 'combat'],
  ['在一个友方随从复生后，', 'friendly-minion-reborn'],
  ['每当一个友方随从死亡，', 'friendly-minion-died'],
  ['每当一个友方野兽死亡，', 'friendly-beast-died'],
  ['每当一个友方机械死亡，', 'friendly-mech-died'],
  ['每当一个友方恶魔死亡，', 'friendly-demon-died'],
  ['每当一个友方亡灵死亡，', 'friendly-undead-died'],
  ['每当一个友方鱼人死亡，', 'friendly-murloc-died'],
  ['每当一个友方海盗死亡，', 'friendly-pirate-died'],
  ['每当一个友方元素死亡，', 'friendly-elemental-died'],
  ['每当一个友方龙死亡，', 'friendly-dragon-died'],
  ['每当一个友方纳迦死亡，', 'friendly-naga-died'],
  ['每当一个友方野猪人死亡，', 'friendly-quilboar-died'],
  ['每当一个随从死亡，', 'minion-died'],
  ['在鲜血宝石被用于本随从后，', 'blood-gem-applied-to-source'],
  ['在一个友方随从消灭敌人后，', 'friendly-minion-killed-enemy'],
  ['在一个友方随从失去圣盾后，', 'friendly-divine-shield-lost'],
  ['在一个友方元素获得属性值后，', 'friendly-elemental-gained-stats'],
  ['每当一条友方的龙获得攻击力，', 'friendly-dragon-gained-attack'],
  ['在你使用没有类型的随从牌后，', 'typeless-minion-played'],
  ['在你使用一张机械牌后，', 'mech-minion-played'],
  ['每当你使用一张具有战吼的牌，便', 'owner-battlecry-card-played'],
  ['每当你对一个随从施放法术时，', 'owner-spell-cast-on-minion'],
  ['每当你对本随从施放一个法术，', 'spell-cast-on-source'],
  ['每当你施放一个酒馆法术时，', 'owner-tavern-spell-cast'],
  ['每当你施放一个酒馆法术，', 'owner-tavern-spell-cast'],
  ['在你施放一个酒馆法术后，', 'owner-tavern-spell-cast'],
  ['在你施放一个法术后，', 'owner-spell-cast'],
  ['每当你施放一个法术，便', 'owner-spell-cast'],
  ['每当你施放一个法术，', 'owner-spell-cast'],
  ['每当一张卡牌被置入你的手牌，', 'card-added-to-hand'],
  ['每当本随从获得攻击力，', 'source-gained-attack'],
  ['每当另一个友方海盗获得攻击力时，', 'other-friendly-pirate-gained-attack'],
  ['每当一个友方随从获得攻击力，', 'friendly-minion-gained-attack'],
  ['每当本随从受到伤害，', 'source-damaged'],
  ['每当另一只友方野兽受到伤害时，', 'other-friendly-beast-damaged'],
  ['每当一只友方野兽受到伤害时，', 'friendly-beast-damaged'],
  ['在你的英雄受到伤害后，', 'friendly-hero-damaged'],
  ['在你磁力吸附一个随从后，', 'owner-magnetized-minion'],
  ['每当一个随从被磁力吸附，', 'minion-magnetized'],
  ['每当你使用或磁力吸附一个机械时，', 'mech-played-or-magnetized'],
  ['在你将本随从磁力吸附到机械上后，', 'source-magnetized-to-mech'],
  ['在你使用一张抉择牌后，', 'owner-choose-one-played'],
  ['在你购买一张牌后，', 'owner-card-bought'],
  ['在你出售一个元素后，', 'owner-elemental-sold'],
  ['当你出售本随从时，', 'source-sold'],
  ['在你触发一个战吼后，', 'owner-battlecry-triggered'],
  ['如果你输掉了上一场战斗，', 'lost-previous-combat'],
  ['在你召唤一个鱼人后，', 'friendly-murloc-summoned'],
  ['在你召唤一个野兽后，', 'friendly-beast-summoned'],
  ['在你召唤一个龙后，', 'friendly-dragon-summoned'],
  ['每当你召唤一条雏龙，', 'friendly-whelp-summoned'],
  ['在酒馆刷新后，', 'tavern-refreshed'],
  ['每当一条友方的龙攻击时，', 'friendly-dragon-attacked'],
  ['每当一个友方进击随从攻击时，', 'friendly-rally-minion-attacked'],
  ['在一个友方恶魔造成伤害后，', 'friendly-demon-dealt-damage'],
  ['在你出售一个野猪人后，', 'owner-quilboar-sold'],
  ['每当你使用一张随从牌，', 'minion-played'],
  ['每当酒馆刷新时，', 'tavern-refreshed'],
  ['每当法术被施放在本随从身上，', 'spell-cast-on-source'],
  ['每当你获取一个你已有的随从，', 'duplicate-minion-acquired'],
  ['在一只友方野兽死亡后，', 'friendly-beast-died'],
  ['在一个友方亡语随从死亡后，', 'friendly-deathrattle-minion-died'],
  ['在一个友方嘲讽随从死亡后，', 'friendly-taunt-minion-died'],
  ['在你召唤一个亡灵后，', 'friendly-undead-summoned'],
  ['每当一个友方海盗攻击时，', 'friendly-pirate-attacked'],
  ['在你获得铸币后，', 'owner-gold-gained'],
  ['在你使用一张鱼人牌后，', 'murloc-minion-played'],
  ['在你使用奇数等级的牌后，', 'odd-tier-card-played'],
  ['在你使用偶数等级的牌后，', 'even-tier-card-played'],
  ['每当一个友方随从受到攻击时，', 'friendly-minion-attacked'],
  ['在战斗中，每当你召唤一个随从，', 'friendly-minion-summoned', 'combat'],
  ['每当另一个友方随从攻击，', 'other-friendly-minion-attacked'],
  ['每当一个友方野猪人攻击，', 'friendly-quilboar-attacked'],
  ['每当本随从受到攻击时，', 'source-attacked'],
  ['在本随从攻击后', 'source-after-attack'],
  ['每当本随从攻击时，', 'source-attacks'],
];
const numerals = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const subsetCount = count => numerals[count] ?? Number(count);
const number = '(\\{[0-5]\\}|[一两二三四五六七八九十]|\\d+)';
const amount = token => token.startsWith('{')
  ? { slot: Number(token[1]) + 1, value: null, basis: 'current-script-slot' }
  : { value: subsetCount(token), basis: 'printed-literal' };
const race = name => tribes.has(name) ? { race: tribes.get(name) } : {};
const ownSource = { zone: 'BOARD', owner: 'self', selector: 'source', count: 1 };
const generatedCards = new Map([['鲜血宝石', 'BG20_GEM'], ['酒馆币', 'BG28_810'], ['幸运币', 'GAME_005']]);
// 名称 -> 酒馆战棋非附魔、非金色的定义；只有“关联卡牌”或“全库唯一同名”才允许绑定真实 cardId。
const namedCards = new Map(), namedAll = new Map(), namedMinionsAnySet = new Map();
for (const record of Object.values(records)) {
  const card = record.printed;
  if (card?.name && card.type === 'MINION') {
    const anyKey = String(card.name).replace(/<[^>]*>|\s/g, '');
    namedMinionsAnySet.set(anyKey, [...(namedMinionsAnySet.get(anyKey) ?? []), record]);
  }
  if (!card?.name || card.set !== 'BATTLEGROUNDS' || card.type === 'ENCHANTMENT') continue;
  const key = String(card.name).replace(/<[^>]*>|\s/g, '');
  namedAll.set(key, [...(namedAll.get(key) ?? []), record]);
  if (record.identity.form === 'golden') continue;
  const list = namedCards.get(String(card.name).replace(/<[^>]*>|\s/g, '')) ?? [];
  list.push(record);
  namedCards.set(String(card.name).replace(/<[^>]*>|\s/g, ''), list);
}
function linkedNamedCard(source, name) {
  const links = card => (card?.identity.relations ?? []).filter(link => link.status === 'linked' &&
    ['battlegroundsRelatedCard', 'BACON_GUIDE_RELATED_CARD', 'BACON_EVOLUTION_CARD_ID'].includes(link.kind)).map(link => records[link.cardId]);
  const pool = [...new Set([...links(source), ...links(records[source?.identity.normalId])].filter(card => card && card.printed.type !== 'ENCHANTMENT' &&
    card.identity.form !== 'golden' && String(card.printed.name).replace(/<[^>]*>|\s/g, '') === name))];
  const found = pool.length ? pool : (namedCards.get(name) ?? []);
  return found.length === 1 ? found[0] : null;
}
const offeredPools = new Map([
  ['磁力机械牌', { cardType: 'MINION', keyword: 'MAGNETIC', race: 'MECH' }],
  ['磁力机械-恶魔牌', { cardType: 'MINION', keyword: 'MAGNETIC', allRaces: ['MECH', 'DEMON'] }],
  ['酒馆法术牌', { cardType: 'BATTLEGROUND_SPELL' }],
  ['战吼随从牌', { cardType: 'MINION', keyword: 'BATTLECRY' }],
  ['亡语随从牌', { cardType: 'MINION', keyword: 'DEATHRATTLE' }],
  ['塑造法术的法术牌', { cardType: 'SPELL', school: 'SPELLCRAFT' }],
  ['悬赏令', { cardType: 'BATTLEGROUND_SPELL', family: 'bounty' }],
  ['磁力扩音机', { cardType: 'MINION', family: 'magnetic-megaphone' }],
  ['多彩幼龙', { cardType: 'MINION', family: 'chromadrake' }],
  ['抉择牌', { family: 'choose-one' }],
]);
const avengeHeader = new RegExp('^复仇[（(]' + number + '[）)]：');
const generate = new RegExp('^(随机)?获取' + number + '张([^。.]+)[。.]?$');
const gems = new RegExp('^本随从对(.+?)(?:各)?使用' + number + '张(永久的)?鲜血宝石[。.]?$');
const damage = new RegExp('^对(.+?)造成' + number + '点伤害[。.]?$');
const friendlySubset = new RegExp('^' + number + '个友方随从$');
const namedSummon = new RegExp('^召唤' + number +
  '[个只条头](?:(\\d+)/(\\d+)(?:并具有(嘲讽|复生|圣盾|风怒|“[^”]+”))?的)?(金色的)?([^，。.]+?)(，并使其(?:率先|立即)攻击(?:目标)?)?[。.]?$');
const summonKeywords = { 嘲讽: 'TAUNT', 复生: 'REBORN', 圣盾: 'DIVINE_SHIELD', 风怒: 'WINDFURY' };
const comparisonText = text => String(text ?? '').replace(/<[^>]*>|\s|[。.]$/g, '');

function fixedSummon(body, card) {
  if (card?.identity.cardId === 'TB_BaconUps_042' && /^为你的对手召唤一个3\/3的皮普·急智[。.]?$/.test(body)) {
    const finkle = records.EX1_finkle;
    if (!finkle) return null;
    return {
      targets: { zone: 'BOARD', owner: 'opponent' },
      stats: [{
        operation: 'summon',
        cardId: finkle.identity.cardId,
        dbfId: finkle.identity.dbfId,
        attack: 3,
        health: 3,
        count: amount('一'),
        destination: 'BOARD',
        capacity: 'current-board-limit',
      }],
    };
  }
  const summon = namedSummon.exec(body);
  if (!summon || !card) return null;
  const [, count, attack, health, keyword, golden, label, strike] = summon;
  const extra = strike ? { attackImmediately: true } : {};
  const targets = { zone: 'BOARD', owner: 'self' };
  const guideCards = source => (source?.identity.relations ?? []).filter(link => link.status === 'linked' &&
    ['battlegroundsRelatedCard', 'BACON_GUIDE_RELATED_CARD', 'BACON_EVOLUTION_CARD_ID'].includes(link.kind))
    .map(link => records[link.cardId]);
  const matches = candidate => {
    const token = candidate?.printed;
    if (token?.type !== 'MINION' || (golden && token.rawTags.PREMIUM !== 1)) return false;
    const statedStats = attack != null && token.attack === Number(attack) && token.health === Number(health);
    const matchesAddition = !keyword || (keyword.startsWith('“')
      ? comparisonText(token.templateText ?? token.text) === comparisonText(keyword.slice(1, -1))
      : token.mechanics?.includes(summonKeywords[keyword]));
    return (attack == null || statedStats) && matchesAddition &&
      (token.name === label || (statedStats && !!keyword && token.name.endsWith(label)));
  };
  const direct = [...new Set(guideCards(card).filter(matches))];
  const inherited = [...new Set(guideCards(records[card.identity.normalId]).flatMap(candidate =>
    [candidate, records[candidate?.identity.goldenId]]).filter(matches))];
  // 同词干衍生物：卡库里 <卡号>t（普通）/ <普通号>_Gt（金色）且面板、关键词与原文一致时才绑定。
  const stemIds = card.identity.cardId.endsWith('_G') ? [card.identity.cardId + 't', card.identity.cardId.replace(/_G$/, '_Gt')] : [card.identity.cardId + 't'];
  const stem = [...new Set(stemIds.map(id => records[id]).filter(Boolean).filter(matches))];
  const roles = direct.length ? direct : inherited.length ? inherited : stem;
  if (roles.length !== 1) {
    // 只有“原文名称是库内真实随从、面板一致、且无逗号杂质”时才用同名定义回退；找不到就保持未解析。
    if (attack == null || /[，、]/.test(label)) return null;
    const panel = record => record.printed.type === 'MINION' && record.printed.attack === Number(attack) && record.printed.health === Number(health) && (!golden || record.printed.rawTags.PREMIUM === 1);
    const primary = (namedAll.get(label) ?? []).filter(panel);
    const named = primary.length ? primary : (namedMinionsAnySet.get(label) ?? []).filter(panel);
    if (!named.length || keyword?.startsWith('“')) return null;
    return { targets, stats: [{ operation: 'summon', ...(named.length === 1 ? { cardId: named[0].identity.cardId } : { cardName: label }),
      attack: Number(attack), health: Number(health), keywords: keyword ? [summonKeywords[keyword]] : [], ...extra,
      count: amount(count), destination: 'BOARD', capacity: 'current-board-limit' }] };
  }
  return { targets, stats: [{ operation: 'summon', cardId: roles[0].identity.cardId, ...extra,
    count: amount(count), destination: 'BOARD', capacity: 'current-board-limit' }] };
}

function minionTargets(subject, allowsInput, random) {
  if (subject === '自身' || subject === '本随从') return ownSource;
  if (subject === '目标' || subject === '其' || subject === '触发效果的随从') return { zone: 'BOARD', owner: 'self', selector: 'triggering-minion', count: 1 };
  if (subject === '每个类型的各一个不同友方随从' || subject === '每个类型的各一个友方随从') {
    return { zone: 'BOARD', owner: 'self', selector: 'one-per-minion-type', distinct: true };
  }
  const distinctMatch = /^(\d+)个不同类型的友方随从$/.exec(subject);
  if (distinctMatch) return { zone: 'BOARD', owner: 'self', selector: 'distinct-minion-types', count: Number(distinctMatch[1]) };
  const tauntMatch = /^(\d+)个友方嘲讽随从$/.exec(subject);
  if (tauntMatch) return { zone: 'BOARD', owner: 'self', keyword: 'TAUNT', count: Number(tauntMatch[1]) };
  const tierCap = /^两个等级(\d+)或以下的友方随从$/.exec(subject);
  if (tierCap) return { zone: 'BOARD', owner: 'self', count: 2, maxTier: Number(tierCap[1]), selector: 'current-legal-option', requiresCurrentLegalOptions: !!allowsInput };
  if (subject === '2个距离最近的敌方随从') return { zone: 'BOARD', owner: 'enemy', selector: 'nearest-to-source', count: 2 };
  const otherOne = new RegExp('^另一个友方' + minion + '$').exec(subject);
  if (otherOne) return { zone: 'BOARD', owner: 'self', count: 1, exclude: 'source', ...race(otherOne[1]) };
  if (subject === '目标机械') return { zone: 'BOARD', owner: 'self', race: 'MECH', selector: 'magnetic-host', count: 1 };
  if (subject === '该受伤野兽之外的一只友方野兽') return { zone: 'BOARD', owner: 'self', race: 'BEAST', count: 1, exclude: 'triggering-minion' };
  if (subject === '所有友方随从') return { zone: 'BOARD', owner: 'self', count: 'all' };
  const lowestTier = /^你等级最低的(两个)?随从$/.exec(subject);
  if (lowestTier) return { zone: 'BOARD', owner: 'self', count: lowestTier[1] ? 2 : 1, rankBy: 'tavern-tier', rank: 'lowest', selector: 'lowest-tier' };
  if (subject === '你的偶数等级的随从') return { zone: 'BOARD', owner: 'self', count: 'all', tierParity: 'even' };
  const adjacentTier = /^(一个|所有)?相邻的等级(\d)的随从$/.exec(subject);
  if (adjacentTier) return { zone: 'BOARD', owner: 'self', selector: 'adjacent-to-source', count: adjacentTier[1] === '一个' ? 1 : 'all', tier: Number(adjacentTier[2]) };
  const tierCapRace = /^(\d)个等级(\d)或以下的友方(海盗|鱼人|野兽|机械|恶魔|龙|元素|纳迦|亡灵)$/.exec(subject);
  if (tierCapRace) return { zone: 'BOARD', owner: 'self', count: Number(tierCapRace[1]), maxTier: Number(tierCapRace[2]), ...race(tierCapRace[3]), selector: 'current-legal-option' };
  const keywordAura = /^你的(圣盾|嘲讽|亡语|战吼|复生)随从$/.exec(subject);
  if (keywordAura) return { zone: 'BOARD', owner: 'self', count: 'all', requiredKeyword: { 圣盾: 'DIVINE_SHIELD', 嘲讽: 'TAUNT', 亡语: 'DEATHRATTLE', 战吼: 'BATTLECRY', 复生: 'REBORN' }[keywordAura[1]] };
  const tierOne = /^一个等级(\d)的随从$/.exec(subject);
  if (tierOne) return { zone: 'BOARD', owner: 'self', count: 1, tier: Number(tierOne[1]), selector: 'current-legal-option' };
  if (subject === '一个友方金色随从') return { zone: 'BOARD', owner: 'self', count: 1, golden: true, selector: 'current-legal-option' };
  const handRaceCard = new RegExp('^你手牌中的一张(' + [...tribes.keys()].join('|') + ')牌$').exec(subject);
  if (handRaceCard) return { zone: 'HAND', owner: 'self', count: 1, ...race(handRaceCard[1]), selector: 'current-legal-option' };
  if (subject === '一个相邻的随从') return { zone: 'BOARD', owner: 'self', selector: 'adjacent-to-source', count: 1 };
  const nFriendlyRace = new RegExp('^' + number + '[条个只]友方的?(' + [...tribes.keys()].join('|') + ')$').exec(subject);
  if (nFriendlyRace) return { zone: 'BOARD', owner: 'self', count: amount(nFriendlyRace[1]), ...race(nFriendlyRace[2]), selector: 'current-legal-option' };
  const shopHighest = /^酒馆中等级最高的(两个)?随从$/.exec(subject);
  if (shopHighest) return { zone: 'SHOP', owner: 'tavern', selector: 'highest-tier', count: shopHighest[1] ? 2 : 1 };
  if (subject === '本随从和相邻的随从') return { zone: 'BOARD', owner: 'self', selector: 'source-and-adjacent', count: 'all' };
  const handLeft = new RegExp('^你手牌中最左边的(?:' + number + '张)?随从牌$').exec(subject);
  if (handLeft) return { zone: 'HAND', owner: 'self', selector: 'leftmost', count: handLeft[1] ? amount(handLeft[1]) : 1, cardType: 'MINION' };
  if (subject === '等级与其相同或更低的友方随从') return { zone: 'BOARD', owner: 'self', count: 'all', maxTierFrom: 'triggering-card' };
  if (subject === '你的队友的随从' || subject === '你的队伍的随从') return { zone: 'BOARD', owner: subject.startsWith('你的队友') ? 'teammate' : 'team', count: 'all' };
  const teammateBoard = new RegExp('^你的队友战队中的' + number + '个随从$').exec(subject);
  if (teammateBoard) return { zone: 'BOARD', owner: 'teammate', count: amount(teammateBoard[1]), selector: 'current-legal-option' };
  if (subject === '一个友方随从和你手牌中的一张随从牌') return { zone: ['BOARD', 'HAND'], owner: 'self', count: 2, selector: 'one-board-and-one-hand' };
  if (subject === '酒馆中最右边的随从') return { zone: 'SHOP', owner: 'tavern', selector: 'rightmost', count: 1 };
  if (subject === '酒馆中等级最高的随从') return { zone: 'SHOP', owner: 'tavern', selector: 'highest-tier', count: 1 };
  if (subject === '其之外的友方随从') return { zone: 'BOARD', owner: 'self', count: 'all', exclude: 'triggering-minion' };
  if (subject === '一个被使用的元素之外的友方元素') return { zone: 'BOARD', owner: 'self', race: 'ELEMENTAL', count: 1, exclude: 'triggering-minion', selector: 'client-selected-eligible-minion' };
  if (subject === '你的甲虫') return { zone: 'BOARD', owner: 'self', family: 'beetle', count: 'all' };
  if (subject === '你攻击力低于本随从的随从') return { zone: 'BOARD', owner: 'self', count: 'all', attackBelow: 'source-attack' };
  if (subject === '你的奇数等级的随从') return { zone: 'BOARD', owner: 'self', count: 'all', tierParity: 'odd' };
  const keywordMinion = /^(一个|所有)友方(亡语|战吼)随从$/.exec(subject);
  if (keywordMinion) return { zone: 'BOARD', owner: 'self', count: keywordMinion[1] === '所有' ? 'all' : 1, requiredKeyword: keywordMinion[2] === '亡语' ? 'DEATHRATTLE' : 'BATTLECRY',
    ...(keywordMinion[1] === '所有' ? {} : { selector: allowsInput ? 'current-legal-option' : 'client-selected-eligible-minion', requiresCurrentLegalOptions: !!allowsInput }) };
  if (subject === '你手牌中和场上的随从') return { zone: ['HAND', 'BOARD'], owner: 'self', count: 'all' };
  const handBoardOthers = new RegExp('^你手牌中和场上的所有其他(' + [...tribes.keys()].join('|') + ')$').exec(subject);
  if (handBoardOthers) return { zone: ['HAND', 'BOARD'], owner: 'self', count: 'all', exclude: 'source', ...race(handBoardOthers[1]) };
  const tierCapAll = /^你等级(\d+)或更低的随从$/.exec(subject);
  if (tierCapAll) return { zone: 'BOARD', owner: 'self', count: 'all', maxTier: Number(tierCapAll[1]) };
  if (subject === '你的其他偶数等级的随从') return { zone: 'BOARD', owner: 'self', count: 'all', exclude: 'source', tierParity: 'even' };
  const multiFriendly = new RegExp('^' + number + '个(其他|不同的)?友方' + minion + '$').exec(subject);
  if (multiFriendly) {
    return { zone: 'BOARD', owner: 'self', count: amount(multiFriendly[1]),
      ...(multiFriendly[2] === '其他' ? { exclude: 'source' } : multiFriendly[2] === '不同的' ? { distinct: true } : {}),
      ...race(multiFriendly[3]) };
  }
  const oneRace = new RegExp('^(?:一个|一条)(' + [...tribes.keys()].join('|') + ')$').exec(subject);
  if (oneRace) {
    return { zone: allowsInput ? 'BOARD_OR_SHOP' : 'BOARD', owner: 'legal-option', count: 1,
      selector: allowsInput ? 'current-legal-option' : 'client-selected-eligible-minion',
      requiresCurrentLegalOptions: !!allowsInput, ...race(oneRace[1]) };
  }
  if (random && subject === '你手牌中的一张随从牌') return { zone: 'HAND', owner: 'self', count: 1 };
  const positional = !random && positions.exec(subject);
  if (positional) return { zone: 'BOARD', owner: 'self', selector: edges.get(positional[1]),
    count: positional[2] ? subsetCount(positional[2]) : positional[1] === '相邻' ? 'all' : 1, ...race(positional[3]) };
  const one = targetOne.exec(subject);
  if (one) {
    const input = !random && allowsInput;
    const owner = one[1]?.startsWith('友方') ? 'self' : one[1]?.startsWith('敌方') ? 'enemy' : 'legal-option';
    return { zone: input && owner === 'legal-option' ? 'BOARD_OR_SHOP' : 'BOARD', owner, count: 1,
      selector: input ? 'current-legal-option' : 'client-selected-eligible-minion',
      requiresCurrentLegalOptions: input, ...race(one[2]) };
  }
  if (random) return null;
  for (const [pattern, zone, owner] of groups) {
    const qualifier = pattern.exec(subject);
    const type = qualifier && exactMinion.exec(subject.slice(qualifier[0].length));
    if (type) return { zone, owner, count: 'all', ...race(type[1]),
      ...(qualifier[1]?.includes('其他') ? { exclude: 'source' } : {}) };
  }
  return null;
}

function statTarget(body, allowsInput) {
  const leadRet = /^(直到(?:你的)?下个?回合|在本局对战中|永久)[，,]?/.exec(body);
  const rest = leadRet ? body.slice(leadRet[0].length) : body;
  if (/^(?:便)?(?:永久)?获得/.test(rest)) {
    return { targets: ownSource, body: rest.replace(/^便/, ''), retention: leadRet?.[1] };
  }
  const condGain = /^如果(.+?)，(?:永久|便)?获得(.+)$/.exec(rest);
  if (condGain && condGain[1] === '你有未花费的铸币') {
    return { targets: ownSource, body: condGain[2], condition: 'owner-has-unspent-gold', retention: leadRet?.[1] };
  }
  const grant = /^(随机)?使(.+?)(永久|在本局对战中|直到下个回合|直到下回合)?获得(.+)$/.exec(rest);
  if (!grant) return null;
  const [, random, subject, retention, benefit] = grant;
  const normalizedSubject = subject === '一个被召唤的鱼人之外的友方鱼人' ? '另一个友方鱼人' : subject;
  const targets = minionTargets(normalizedSubject, allowsInput, !!random);
  return targets ? { targets, body: benefit, retention: retention ?? leadRet?.[1], random: !!random } : null;
}

function resourceOrDamage(body, events, sourceCard = null) {
  if (body.startsWith('使其触发的')) return null;
  const produced = generate.exec(body);
  if (produced) {
    const [, random, count, reward] = produced;
    const cardId = generatedCards.get(reward);
    const tribe = reward.endsWith('牌') && tribes.get(reward.slice(0, -1));
    const spellTier = /^等级(\d+)的酒馆法术牌$/.exec(reward);
    const spellCost = /^消耗(\d+)枚铸币的酒馆法术牌$/.exec(reward);
    const pool = offeredPools.get(reward) ?? (tribe ? { cardType: 'MINION', race: tribe } : null)
      ?? (spellTier ? { cardType: 'BATTLEGROUND_SPELL', tier: Number(spellTier[1]) } : null)
      ?? (spellCost ? { cardType: 'BATTLEGROUND_SPELL', cost: Number(spellCost[1]) } : null);
    const linked = !cardId && !pool && !/[的牌你随从法术]/.test(reward) ? linkedNamedCard(sourceCard, reward) : null;
    if (!cardId && !pool && !linked) return null;
    const targets = { zone: 'HAND', owner: 'self' };
    return { targets, random: !!random || (!cardId && !linked), stats: [{ operation: 'generate-card',
      ...(cardId ? { cardId } : linked ? { cardId: linked.identity.cardId } : { pool }), count: amount(count), destination: 'HAND', capacity: 'current-hand-limit' }] };
  }
  const applied = gems.exec(body);
  if (applied) {
    const [, subject, count, permanent] = applied;
    const subset = friendlySubset.exec(subject);
    const shop = /^(酒馆中)(最右边|最左边)的随从$/.exec(subject);
    const targets = subset ? { zone: 'BOARD', owner: 'self', count: amount(subset[1]), selector: 'actual-distinct-eligible-subset' }
      : shop ? { zone: 'SHOP', owner: 'tavern', count: 1, selector: edges.get(shop[2]) }
      : subject === '其' && events.includes('other-friendly-minion-attacked') ? { zone: 'BOARD', owner: 'self', selector: 'triggering-attacker', count: 1 }
      : minionTargets(subject, false, false);
    if (!targets) return null;
    return { targets, random: !!subset, stats: [{ operation: 'play-blood-gems', countPerRecipient: amount(count),
      consumesHandCards: false, ...(permanent ? { duration: 'permanent' } : {}) }] };
  }
  const hit = damage.exec(body);
  if (hit) {
    const [, subject, count] = hit;
    const healthRank = /^生命值(最高|最低)的敌方随从$/.exec(subject);
    const targets = subject === '你的英雄' ? { zone: 'HERO', owner: 'self', count: 1 }
      : subject === '所有敌方随从' ? { zone: 'BOARD', owner: 'enemy', count: 'all' }
      : subject === '你所有的随从' ? { zone: 'BOARD', owner: 'self', count: 'all' }
      : healthRank ? { zone: 'BOARD', owner: 'enemy', count: 1, rankBy: 'current-health',
        rank: healthRank[1] === '最高' ? 'highest' : 'lowest', ties: 'actual-trigger-selection' }
      : subject === '目标' && events.every(event => event === 'rally') ? { zone: 'BOARD', selector: 'current-rally-target', count: 1 }
      : minionTargets(subject, false, false);
    return targets ? { targets, stats: [{ operation: 'deal-damage', amount: amount(count), duration: 'immediate' }] } : null;
  }
  const golden = /^(?:使|将)(.+?)变为金色[。.]?$/.exec(body);
  if (golden) {
    const targets = minionTargets(golden[1], events.includes('battlecry'), false);
    if (targets) return { targets, stats: [{ operation: 'make-golden', grantsEarnedTripleReward: false }] };
  }
  const mult = /^(本随从|其)的属性值(翻倍|变为三倍)[。.]?$/.exec(body);
  if (mult) {
    const targets = mult[1] === '本随从' ? ownSource : { zone: 'BOARD', owner: 'self', selector: 'triggering-minion', count: 1 };
    return { targets, stats: [{ operation: 'multiply-stats', multiplier: mult[2] === '变为三倍' ? 3 : 2 }] };
  }
  const setStat = /^将(.+?)的攻击力和生命值变为(\d+)[。.]?$/.exec(body);
  if (setStat) {
    const targets = minionTargets(setStat[1], events.includes('battlecry'), false);
    const val = amount(setStat[2]);
    if (targets) return { targets, stats: [{ operation: 'set-stats', attack: val, health: val }] };
  }
  const matchRaceAura = new RegExp('^在本局对战中，你的(' + [...tribes.keys()].join('|') + ')拥有\\+(\\d+)(?:(攻击力|生命值)|/\\+(\\d+))(?:（无论它们在哪）)?[。.]?$').exec(body);
  if (matchRaceAura) {
    const r = tribes.get(matchRaceAura[1]), atk = Number(matchRaceAura[2]);
    const stats = matchRaceAura[4] ? [{ operation: 'player-race-stat-aura', race: r, attack: atk, health: Number(matchRaceAura[4]), duration: 'match', zones: 'wherever-they-are' }]
      : [{ operation: 'player-race-stat-aura', race: r, stat: matchRaceAura[3] === '生命值' ? 'HEALTH' : 'ATK', amount: atk, duration: 'match', zones: 'wherever-they-are' }];
    return { targets: { owner: 'self', zone: 'PLAYER' }, retention: '在本局对战中', stats };
  }
const matchShopAura = /^在本局对战中，酒馆中的(元素|随从)拥有\+(\{\d+\}|\d+)(?:(攻击力|生命值)|\/\+(\{\d+\}|\d+))[。.]?$/.exec(body);
  if (matchShopAura) {
    const targets = matchShopAura[1] === '元素' ? { zone: 'SHOP', owner: 'tavern', race: 'ELEMENTAL', count: 'all' } : { zone: 'SHOP', owner: 'tavern', count: 'all' };
    const atk = matchShopAura[3] === '生命值' ? { value: 0, basis: 'printed-literal' } : amount(matchShopAura[2]);
    const hp = matchShopAura[4] ? amount(matchShopAura[4]) : matchShopAura[3] === '生命值' ? amount(matchShopAura[2]) : { value: 0, basis: 'printed-literal' };
    return { targets, retention: '在本局对战中', stats: [{ operation: 'persistent-shop-stats', attack: atk, health: hp, duration: 'match' }] };
  }
  const turnShopAura = /^(下个回合，)?酒馆中的随从(?:在本回合中)?拥有\+(\{\d+\}|\d+)\/\+(\{\d+\}|\d+)[。.]?$/.exec(body);
  if (turnShopAura) {
    const targets = { zone: 'SHOP', owner: 'tavern', count: 'all' };
    const duration = turnShopAura[1] ? 'next-owner-turn' : 'current-turn';
    return { targets, stats: [{ operation: 'shop-stat-aura', attack: amount(turnShopAura[2]), health: amount(turnShopAura[3]), duration }] };
  }
  const combatRemainingAura = new RegExp('^在本场战斗的剩余时间内，你的(?:(' + [...tribes.keys()].join('|') + ')|奇数等级的随从)拥有\\+(\\d+)(?:(攻击力|生命值)|/\\+(\\d+))[。.]?$').exec(body);
  if (combatRemainingAura) {
    const targets = combatRemainingAura[1]
      ? { zone: 'BOARD', owner: 'self', race: tribes.get(combatRemainingAura[1]), count: 'all' }
      : { zone: 'BOARD', owner: 'self', tierParity: 'odd', count: 'all' };
    const atk = combatRemainingAura[3] === '生命值' ? 0 : Number(combatRemainingAura[2]);
    const hp = combatRemainingAura[4] ? Number(combatRemainingAura[4]) : combatRemainingAura[3] === '生命值' ? Number(combatRemainingAura[2]) : 0;
    return { targets, stats: [{ operation: 'bind-combat-stat-aura', attack: atk, health: hp, duration: 'combat' }] };
  }
  const spellBonus = /^(?:在本局对战中，你的酒馆法术|你的酒馆法术在本局对战中)使随从额外获得\+(\{\d+\}|\d+)(?:(攻击力|生命值)|\/\+(\{\d+\}|\d+))[。.]?$/.exec(body);
  if (spellBonus) {
    const attack = spellBonus[2] === '生命值' ? { value: 0, basis: 'printed-literal' } : amount(spellBonus[1]);
    const health = spellBonus[3] ? amount(spellBonus[3]) : spellBonus[2] === '生命值' ? amount(spellBonus[1]) : { value: 0, basis: 'printed-literal' };
    return { targets: { owner: 'self', zone: 'PLAYER' }, retention: '在本局对战中',
      stats: [{ operation: 'increase-cast-quality', quality: 'tavern-spell', attack, health, duration: 'match' }] };
  }
  const bloodGemBonus = /^在本局对战中，你的鲜血宝石会额外获得\+(\{\d+\}|\d+)(攻击力|生命值)[。.]?$/.exec(body);
  if (bloodGemBonus) {
    const value = amount(bloodGemBonus[1]), zero = { value: 0, basis: 'printed-literal' };
    return { targets: { owner: 'self', zone: 'PLAYER' }, retention: '在本局对战中', stats: [{ operation: 'increase-cast-quality', quality: 'blood-gem',
      attack: bloodGemBonus[2] === '攻击力' ? value : zero, health: bloodGemBonus[2] === '生命值' ? value : zero, duration: 'match' }] };
  }
  const elementBonus = /^在本局对战中，你的元素使随从额外获得\+(\{\d+\}|\d+)(?:(攻击力|生命值)|\/\+(\{\d+\}|\d+))[。.]?$/.exec(body);
  if (elementBonus) {
    const zero = { value: 0, basis: 'printed-literal' };
    const attack = elementBonus[2] === '生命值' ? zero : amount(elementBonus[1]);
    const health = elementBonus[3] ? amount(elementBonus[3]) : elementBonus[2] === '生命值' ? amount(elementBonus[1]) : zero;
    return { targets: { owner: 'self', zone: 'PLAYER' }, retention: '在本局对战中', stats: [{ operation: 'increase-cast-quality', quality: 'elemental-play', attack, health, duration: 'match' }] };
  }
  const tierShopStats = /^在本局对战中，使酒馆中等级(\d+)或以下的随从获得\+(\{\d+\}|\d+)\/\+(\{\d+\}|\d+)[。.]?$/.exec(body);
  if (tierShopStats) {
    const targets = { zone: 'SHOP', owner: 'tavern', count: 'all', maxTier: Number(tierShopStats[1]) };
    return { targets, retention: '在本局对战中', stats: [{ operation: 'persistent-shop-stats', attack: amount(tierShopStats[2]), health: amount(tierShopStats[3]), duration: 'match' }] };
  }
  const goldCap = new RegExp('^你的铸币上限提高' + number + '枚[。.]?$').exec(body);
  if (goldCap) return { targets: { owner: 'self', zone: 'PLAYER' }, stats: [{ operation: 'raise-gold-cap', amount: amount(goldCap[1]) }] };
  const nextTurnGold = new RegExp('^下回合获得' + number + '枚铸币[。.]?$').exec(body);
  if (nextTurnGold) return { targets: { owner: 'self', zone: 'PLAYER' }, stats: [{ operation: 'schedule-gold', amount: amount(nextTurnGold[1]), dueIn: 1, currentSpendableGold: 0 }] };
  const shopUpgrade = /^将酒馆中的牌替换为高(一|二|两|\d+)级的牌[。.]?$/.exec(body);
  if (shopUpgrade) return { targets: { owner: 'tavern', zone: 'SHOP', count: 'all' }, stats: [{ operation: 'transform-shop-cards', tierDelta: subsetCount(shopUpgrade[1]) }] };
  const statSwap = /^使一个随从的攻击力和生命值互换[。.]?$/.test(body);
  if (statSwap) return { targets: { owner: 'legal-option', zone: 'BOARD_OR_SHOP', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true }, stats: [{ operation: 'swap-attack-and-health' }] };
  const sourceStat = /^使(另一个友方随从|一个友方随从)获得本随从的(生命值上限|攻击力|生命值)[。.]?$/.exec(body);
  if (sourceStat) {
    const stat = sourceStat[2] === '攻击力' ? 'attack' : 'health';
    return { targets: { owner: 'self', zone: 'BOARD', count: 1, ...(sourceStat[1].startsWith('另一个') ? { exclude: 'source' } : {}), selector: 'client-selected-eligible-minion' },
      stats: [{ operation: 'add-stat', stat, amountFrom: sourceStat[2] === '生命值上限' ? 'source-maximum-health' : 'source-current-' + stat }] };
  }
  const randomSourceAtk = /^随机使一个友方随从获得本随从的攻击力[。.]?$/.test(body);
  if (randomSourceAtk) return { targets: { owner: 'self', zone: 'BOARD', count: 1, selector: 'random' }, random: true, stats: [{ operation: 'add-stat', stat: 'attack', amountFrom: 'source-current-attack' }] };
  const devour = /^(?:(随机)?吞食酒馆中的(一个|所有)随从|选择一个友方恶魔，使其吞食酒馆中的一个随从)，获得其(双倍|两倍的?)?属性值[。.]?$/.exec(body);
  if (devour) {
    const demon = body.startsWith('选择一个友方恶魔');
    return { targets: demon ? { zone: 'BOARD', owner: 'self', race: 'DEMON', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true } : ownSource,
      random: !!devour[1], stats: [{ operation: 'consume-shop-minion', count: devour[2] === '所有' ? 'all' : 1, statsFactor: devour[3] ? 2 : 1,
        from: { owner: 'tavern', zone: 'SHOP', cardType: 'MINION' }, ...(devour[1] ? { selection: 'random' } : {}) }] };
  }
  const devourFriend = /^吞食一个友方恶魔，获得其(两倍的?)?属性值和(\d+)枚铸币[。.]?$/.exec(body);
  if (devourFriend) return { targets: ownSource, stats: [{ operation: 'consume-friendly-minion', race: 'DEMON', statsFactor: devourFriend[1] ? 2 : 1,
    from: { owner: 'self', zone: 'BOARD', race: 'DEMON', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true } },
  { operation: 'gain-gold', amount: { value: Number(devourFriend[2]), basis: 'printed-literal' } }] };
  const saleBonus = /^出售本随从可多获得(\d+)枚铸币[。.]?$/.exec(body);
  if (saleBonus) return { targets: { owner: 'self', zone: 'PLAYER' }, stats: [{ operation: 'add-sale-gold-bonus', amount: Number(saleBonus[1]), duration: 'while-source-active' }] };
  const extraOffer = new RegExp('^总会额外提供' + number + '个(' + [...tribes.keys()].join('|') + ')[。.]?$').exec(body);
  if (extraOffer) return { targets: { owner: 'tavern', zone: 'SHOP' }, stats: [{ operation: 'add-tavern-offer', race: tribes.get(extraOffer[2]), count: amount(extraOffer[1]) }] };
  const gemQuality = /^你的鲜血宝石在本局对战中使随从额外获得\+(\d+)\/\+(\d+)[。.]?$/.exec(body);
  if (gemQuality) return { targets: { owner: 'self', zone: 'PLAYER' }, retention: '在本局对战中', stats: [{ operation: 'increase-cast-quality', quality: 'blood-gem',
    attack: { value: Number(gemQuality[1]), basis: 'printed-literal' }, health: { value: Number(gemQuality[2]), basis: 'printed-literal' }, duration: 'match' }] };
  const weakerAllies = new RegExp('^使你攻击力低于本随从的随从获得\\+' + number + '攻击力[。.]?$').exec(body);
  if (weakerAllies) return { targets: { owner: 'self', zone: 'BOARD', count: 'all', attackBelow: 'source-attack' }, stats: [{ operation: 'add-stat', stat: 'attack', amount: amount(weakerAllies[1]), duration: 'permanent' }] };
  const randomSummon = new RegExp('^随机召唤' + number + '[个只条]?(' + [...tribes.keys()].join('|') + '|亡语随从|传说随从)(?:，其属性值变为' + number + '/' + number + ')?[。.]?$').exec(body);
  if (randomSummon) {
    const pool = randomSummon[2] === '亡语随从' ? { cardType: 'MINION', keyword: 'DEATHRATTLE' } : randomSummon[2] === '传说随从' ? { cardType: 'MINION', rarity: 'LEGENDARY' }
      : { cardType: 'MINION', ...race(randomSummon[2]) };
    return { targets: { zone: 'BOARD', owner: 'self' }, random: true, stats: [{ operation: 'summon', pool, count: amount(randomSummon[1]), destination: 'BOARD', capacity: 'current-board-limit',
      ...(randomSummon[3] ? { setStats: { attack: amount(randomSummon[3]), health: amount(randomSummon[4]) } } : {}) }] };
  }
  const summonAndGain = new RegExp('^召唤并获取' + number + '(?:个)?随机(亡灵造物|海盗)[。.]?$').exec(body);
  if (summonAndGain) return { targets: { zone: 'BOARD', owner: 'self' }, random: true, stats: [{ operation: 'summon-and-gain', pool: summonAndGain[2] === '海盗' ? { cardType: 'MINION', race: 'PIRATE' } : { cardType: 'MINION', family: 'undead-creation' },
    count: amount(summonAndGain[1]), destinations: ['BOARD', 'HAND'], capacity: 'current-board-limit' }] };
  const gainGold = new RegExp('^获得' + number + '枚铸币[。.]?$').exec(body);
  if (gainGold) return { targets: { owner: 'self', zone: 'PLAYER' }, stats: [{ operation: 'gain-gold', amount: amount(gainGold[1]) }] };
  const laterGold = new RegExp('^在下回合获得' + number + '枚铸币[。.]?$').exec(body);
  if (laterGold) return { targets: { owner: 'self', zone: 'PLAYER' }, stats: [{ operation: 'schedule-gold', amount: amount(laterGold[1]), dueIn: 1, currentSpendableGold: 0 }] };
  const discoverHigher = new RegExp('^发现' + number + '张比当前酒馆等级高一级的随从牌[。.]?$').exec(body);
  if (discoverHigher) return { targets: { zone: 'HAND', owner: 'self' }, random: true, stats: [{ operation: 'discover-card', count: amount(discoverHigher[1]),
    pool: { cardType: 'MINION', tier: 'current-tavern-tier-plus-one' }, destination: 'HAND', capacity: 'current-hand-limit' }] };
  const discoverRace = new RegExp('^发现' + number + '张(' + [...tribes.keys()].join('|') + ')牌[。.]?$').exec(body);
  if (discoverRace) return { targets: { zone: 'HAND', owner: 'self' }, random: true, stats: [{ operation: 'discover-card', count: amount(discoverRace[1]),
    pool: { cardType: 'MINION', ...race(discoverRace[2]) }, destination: 'HAND', capacity: 'current-hand-limit' }] };
  const becomeCopy = /^选择一个随从，成为它的复制[。.]?$/.test(body);
  if (becomeCopy) return { targets: { owner: 'legal-option', zone: 'BOARD_OR_SHOP', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true },
    stats: [{ operation: 'become-copy-of-target' }] };
  const refreshInto = /^刷新酒馆，使其中的随从变为(你的多数随从的类型的随从|每个等级一个|每个对手的战队中等级最高的随从)[。.]?$/.exec(body);
  if (refreshInto) return { targets: { owner: 'tavern', zone: 'SHOP', count: 'all' }, random: true, stats: [{ operation: 'refresh-tavern', origin: 'effect',
    replacement: { 你的多数随从的类型的随从: 'majority-friendly-race', 每个等级一个: 'one-per-tier', 每个对手的战队中等级最高的随从: 'highest-tier-of-each-opponent' }[refreshInto[1]] }] };
  const shopRace = /^将酒馆中的随从变形成为(相同等级|高一级)的鱼人[。.]?$/.exec(body);
  if (shopRace) return { targets: { owner: 'tavern', zone: 'SHOP', count: 'all' }, random: true, stats: [{ operation: 'transform-shop-cards', race: 'MURLOC',
    tierDelta: shopRace[1] === '高一级' ? 1 : 0 }] };
  const stealHighest = new RegExp('^偷取酒馆中等级最高的(?:' + number + '张)?牌[。.]?$').exec(body);
  if (stealHighest) return { targets: { owner: 'tavern', zone: 'SHOP', selector: 'highest-tier', count: stealHighest[1] ? amount(stealHighest[1]) : 1 }, stats: [{ operation: 'steal-shop-card', destination: 'HAND', selector: 'highest-tier' }] };
  const randomSourceStats = new RegExp('^随机使' + number + '个友方随从获得本随从的属性值[。.]?$').exec(body);
  if (randomSourceStats) return { targets: { owner: 'self', zone: 'BOARD', count: amount(randomSourceStats[1]), selector: 'random' }, random: true, stats: [{ operation: 'add-stats-from-source' }] };
  const frontShield = new RegExp('^使你和你的对手最左边的' + number + '个随从获得圣盾[。.]?$').exec(body);
  if (frontShield) return { targets: { owner: 'both', zone: 'BOARD', selector: 'leftmost', count: amount(frontShield[1]) }, stats: [{ operation: 'grant-keyword', keyword: 'DIVINE_SHIELD' }] };
  const rewindSpell = /^回溯该伤害并使你下一个酒馆法术消耗的铸币减少（(\d+)）枚[。.]?$/.exec(body);
  if (rewindSpell) {
    return { targets: { owner: 'self', zone: 'PLAYER' }, stats: [
      { operation: 'rewind-hero-damage', duration: 'immediate' },
      { operation: 'reduce-purchase-cost', appliesTo: 'tavern-spell', amount: Number(rewindSpell[1]), uses: 1, duration: 'until-next-eligible-purchase' },
    ] };
  }
  const freeRef = new RegExp('^获得' + number + '次免费的刷新[。.]?$').exec(body);
  if (freeRef) return { targets: { owner: 'self', zone: 'PLAYER' }, stats: [{ operation: 'gain-free-refreshes', amount: amount(freeRef[1]), duration: 'until-spent' }] };
  const trigAdjCry = /^触发相邻随从的战吼[。.]?$/.test(body);
  if (trigAdjCry) return { targets: { zone: 'BOARD', owner: 'self', selector: 'adjacent-to-source', count: 'all' }, stats: [{ operation: 'trigger-effect', effectFamily: 'battlecry' }] };
  const sellGold = /^出售本随从可以获得(\d+)枚铸币[。.]?$/.exec(body);
  if (sellGold) return { targets: { owner: 'self', zone: 'PLAYER' }, stats: [{ operation: 'set-sale-gold', amount: Number(sellGold[1]), duration: 'immediate' }] };
  const discPool = new RegExp('^发现' + number + '[个张]等级(\\d+)的(' + [...tribes.keys(), '随从'].join('|') + ')[。.]?$').exec(body);
  if (discPool) {
    const targets = { zone: 'HAND', owner: 'self' };
    return { targets, random: true, stats: [{ operation: 'discover-card', count: amount(discPool[1]),
      pool: { cardType: 'MINION', tier: Number(discPool[2]), ...race(discPool[3]) }, destination: 'HAND', capacity: 'current-hand-limit' }] };
  }
  const coinToHand = new RegExp('^将' + number + '张铸币置入你的手牌[。.]?$').exec(body);
  if (coinToHand) {
    return { targets: { zone: 'HAND', owner: 'self' }, stats: [{ operation: 'generate-card', cardId: 'GAME_005', count: amount(coinToHand[1]), destination: 'HAND', capacity: 'current-hand-limit' }] };
  }
  if (body === '消灭本随从。' && events.includes('source-after-attack'))
    return { targets: ownSource, stats: [{ operation: 'destroy-entity', duration: 'immediate' }] };
  return null;
}

function minionEventRule(text, printed, identity, rulesetId) {
  const catalogRecord = catalogRecordsFor(rulesetId)[identity?.cardId];
  const isCatalogMinion = catalogRecord && identity?.dbfId === catalogRecord.identity.dbfId
    && catalogRecord.printed.type === 'MINION' && printed.type === 'MINION';
  if (catalogRecord && (identity?.dbfId !== catalogRecord.identity.dbfId
      || catalogRecord.printed.type !== 'MINION' || printed.type !== 'MINION'
      || (printed.templateText ?? printed.text) !== (catalogRecord.printed.templateText ?? catalogRecord.printed.text)
      || catalogRecord.printed.scriptSlots.some((v, i) => (printed.scriptSlots?.[i] ?? null) !== v))) return null;
  if (printed.type !== 'MINION' || (printed.set !== 'BATTLEGROUNDS' && !isCatalogMinion)) return null;
  if (/^(?:嘲讽|圣盾|风怒|复生|潜行)（你找到啦！）$/.test(text)) {
    return { triggers: [], effects: [], targets: ownSource, duration: 'intrinsic', executionStatus: 'passive-keyword-only', observationRequired: [] };
  }
  const stop = text.indexOf('。');
  const head = stop > 0 ? text.slice(0, stop) : '';
  const prefix = head ? statAndKeywordOperations(head) : null;
  if (prefix?.every(effect => effect.operation === 'grant-keyword')
      || /^(?:(?:嘲讽|圣盾|剧毒|烈毒|复生|风怒|超级风怒|磁力|潜行)[，、]*)+$/.test(head)) {
    text = text.slice(stop + 1);
  } else if (/^(?:嘲讽|圣盾|风怒|复生|潜行|烈毒|磁力)(?=在|每当|你的|本随从|可以)/.test(text)) {
    text = text.replace(/^(?:嘲讽|圣盾|风怒|复生|潜行|烈毒|磁力)/, '');
  }
  const dualMagnetic = /^可以磁力吸附在机械和(恶魔|元素)上[。.]?$/.exec(text);
  if (dualMagnetic) {
    return {
      triggers: [{ event: 'magnetic-target-rules-read', owner: 'self' }],
      effects: [{ operation: 'bind-magnetic-target-races', races: ['MECH', dualMagnetic[1] === '恶魔' ? 'DEMON' : 'ELEMENTAL'],
        trigger: 'magnetic-target-rules-read', targets: ownSource, sequence: 0 }],
      targets: ownSource, duration: 'intrinsic', executionStatus: 'passive-keyword-only',
      observationRequired: ['current-owned-active-source'],
    };
  }
  if (/^本随从复生时会具有所有属性值和额外关键词[。.]?$/.test(text)) {
    return {
      triggers: [{ event: 'source-reborn', owner: 'self' }],
      effects: [{ operation: 'restore-stats-on-reborn', keepStats: true, keepExtraKeywords: true, trigger: 'source-reborn', targets: ownSource, sequence: 0 }],
      targets: ownSource, duration: 'combat', executionStatus: 'passive-trigger',
      observationRequired: ['current-combat-source-and-form'],
    };
  }
  if (/^本随从可永久保留战斗阶段获得的额外关键词和双倍属性值[。.]?$/.test(text)) {
    return {
      triggers: [{ event: 'combat-enchantment-gained', owner: 'self' }],
      effects: [{ operation: 'retain-combat-gains', statMultiplier: 2, retainExtraKeywords: true, trigger: 'combat-enchantment-gained', targets: ownSource, sequence: 0 }],
      targets: ownSource, duration: 'permanent', executionStatus: 'passive-trigger',
      observationRequired: ['actual-combat-gain-and-same-recruit-recipient'],
    };
  }
  if (text.includes('@') && !/每回合变异|下回合切换/.test(text) && identity?.cardId !== 'BG29_100_G') {
    const hint = /（(?:还剩[^）]*|就是这回合！|已完成！|可额外获得[^）]*|第\d+回合解锁[^）]*)）$/;
    const cores = text.split('@').map(branch => branch.replace(hint, ''));
    if (cores.every(core => core === cores[0])) text = cores[0];
    else if (cores.length === 2 && cores[0].replace('+{0}攻击力', '+{0}/+{1}').replace('+{1}生命值', '+{0}/+{1}') === cores[1]) text = cores[1];
  }
  const chooseOne = /^抉择：(.+?)；或者(.+)$/.exec(text);
  if (chooseOne) {
    const source = records[identity?.cardId]?.identity.dbfId === identity?.dbfId ? records[identity.cardId] : null;
    const branchEffects = raw => {
      let part = raw.replace(/[。.]$/, '');
      if (/^\+/.test(part)) part = '获得' + part;
      const trig = /^触发一个友方随从的战吼(两次)?$/.exec(part);
      if (trig) return [{ operation: 'trigger-effect', effectFamily: 'battlecry', repetitions: trig[1] ? 2 : 1,
        targets: { owner: 'self', zone: 'BOARD', cardType: 'MINION', count: 1, selector: 'current-legal-option', requiresCurrentLegalOptions: true } }];
      const disc = new RegExp('^发现' + number + '张(战吼|亡语)随从牌$').exec(part);
      if (disc) return [{ operation: 'discover-card', count: amount(disc[1]), pool: { cardType: 'MINION', keyword: disc[2] === '战吼' ? 'BATTLECRY' : 'DEATHRATTLE' },
        destination: 'HAND', capacity: 'current-hand-limit', targets: { zone: 'HAND', owner: 'self' }, random: true }];
      const grant = /^获得“亡语：(.+?)[。.]?”$/.exec(part);
      if (grant) {
        const inner = resourceOrDamage(grant[1], ['deathrattle'], source);
        return inner?.stats?.length === 1 ? [{ operation: 'grant-deathrattle', targets: ownSource, deathrattle: inner.stats[0] }] : null;
      }
      const picked = resourceOrDamage(part, [], source) ?? statTarget(part, false);
      const operations = picked && (picked.stats ?? statAndKeywordOperations(picked.body.replace(/^永久获得/, '')));
      return operations ? operations.map(operation => ({ ...operation, targets: picked.targets, duration: operation.duration ?? 'permanent' })) : null;
    };
    const left = branchEffects(chooseOne[1]), right = branchEffects(chooseOne[2]);
    if (!left || !right) return null;
    return {
      triggers: [{ event: 'choose-one', owner: 'self' }], choice: { kind: 'choose-one', required: 1, optionCount: 2 },
      effects: [...left.map(effect => ({ ...effect, trigger: 'choose-one', guard: { choiceBranch: 0 } })),
        ...right.map(effect => ({ ...effect, trigger: 'choose-one', guard: { choiceBranch: 1 } }))].map((effect, sequence) => ({ ...effect, sequence })),
      targets: ownSource, duration: 'immediate', random: [...left, ...right].some(effect => effect.random === true),
      executionStatus: 'requires-current-legal-option', observationRequired: ['current-choose-one-selection-and-source'],
    };
  }
  const repeatRule = /^你的(亡语|战吼|回合结束效果)(?:额外触发|会触发)(一|两|三|\d+)次[。.]?$/.exec(text);
  if (repeatRule) {
    const family = { 亡语: 'deathrattle', 战吼: 'battlecry', 回合结束效果: 'turn-end' }[repeatRule[1]];
    const total = subsetCount(repeatRule[2]) + (text.includes('额外触发') ? 1 : 0);
    return {
      triggers: [{ event: 'trigger-multiplier-read', owner: 'self' }],
      effects: [{ operation: 'set-trigger-multiplier', family, count: total, trigger: 'trigger-multiplier-read', targets: { owner: 'self', zone: 'PLAYER' }, sequence: 0 }],
      targets: { owner: 'self', zone: 'PLAYER' }, duration: 'while-source-active', executionStatus: 'passive-aura',
      observationRequired: ['current-owned-active-source'],
    };
  }
  const passiveRule = new Map([
    ['可以与任意元素三连。', { operation: 'set-triple-wildcard-race', race: 'ELEMENTAL' }],
    ['购买本随从会消耗生命值，而非铸币。', { operation: 'set-purchase-currency', currency: 'health' }],
  ]).get(text);
  const mergeNeed = new RegExp('^本随从仅需' + number + '个复制即可变为金色[。.]?$').exec(text);
  if (passiveRule || mergeNeed) {
    const effect = passiveRule ?? { operation: 'set-golden-merge-requirement', copiesRequired: amount(mergeNeed[1]) };
    return {
      triggers: [{ event: 'source-rules-read', owner: 'self' }],
      effects: [{ ...effect, trigger: 'source-rules-read', targets: ownSource, sequence: 0 }],
      targets: ownSource, duration: 'while-source-active', executionStatus: 'passive-keyword-only',
      observationRequired: ['current-owned-active-source'],
    };
  }
  const extraUse = /^每个回合你可以额外使用(一|两|\d+)次英雄技能[。.]?$/.exec(text)
    || /^你的(磁力吸附|航线效果)(?:会触发|会发生)(一|两|三|\d+)次[。.]?$/.exec(text);
  if (extraUse) {
    const isHp = extraUse.length === 2;
    const op = isHp
      ? { operation: 'add-hero-power-uses', extra: subsetCount(extraUse[1]) }
      : { operation: 'set-trigger-multiplier', family: extraUse[1] === '磁力吸附' ? 'magnetic' : 'flight', count: subsetCount(extraUse[2]) };
    const trig = isHp ? 'hero-power-quota-read' : 'trigger-multiplier-read';
    return {
      triggers: [{ event: trig, owner: 'self' }],
      effects: [{ ...op, trigger: trig, targets: { owner: 'self', zone: 'PLAYER' }, sequence: 0 }],
      targets: { owner: 'self', zone: 'PLAYER' }, duration: 'while-source-active', executionStatus: 'passive-aura',
      observationRequired: ['current-owned-active-source'],
    };
  }
  const matchHistory = /^在本局对战中，?你每(施放一个酒馆法术|使用过一张元素牌|触发过一次战吼|磁力吸附过一次|召唤过一只野兽|花费(\d+)枚铸币)，便拥有\+(\{\d+\}|\d+)(?:(攻击力|生命值)|\/?\+(\{\d+\}|\d+))(?:（无论本随从在哪）)?[。.]?$/.exec(text);
  if (matchHistory) {
    const evMap = { 施放一个酒馆法术: 'tavern-spell-cast', 使用过一张元素牌: 'elemental-played',
      触发过一次战吼: 'battlecry-triggered', 磁力吸附过一次: 'minion-magnetized', 召唤过一只野兽: 'beast-summoned' };
    const ev = matchHistory[2] ? 'gold-spent' : evMap[matchHistory[1]];
    const atk = matchHistory[4] === '生命值' ? { value: 0, basis: 'printed-literal' } : amount(matchHistory[3]);
    const hp = matchHistory[5] ? amount(matchHistory[5]) : matchHistory[4] === '生命值' ? amount(matchHistory[3]) : { value: 0, basis: 'printed-literal' };
    return {
      triggers: [{ event: ev, owner: 'self' }],
      effects: [{ operation: 'stats-from-match-history', event: ev, ...(matchHistory[2] ? { stepGold: Number(matchHistory[2]) } : {}),
        attack: atk, health: hp, where: 'wherever-it-is', trigger: ev, targets: ownSource, sequence: 0 }],
      targets: ownSource, duration: 'match', executionStatus: 'passive-history-aura',
      observationRequired: ['current-player-history-counter'],
    };
  }
  const combatDeathHistory = /^在本场战斗中，每有一个友方随从死亡，便拥有\+(\{\d+\}|\d+)攻击力[。.]?$/.exec(text);
  if (combatDeathHistory) {
    return {
      triggers: [{ event: 'friendly-minion-died', owner: 'self' }],
      effects: [{ operation: 'stats-from-combat-deaths', stat: 'attack', amount: amount(combatDeathHistory[1]),
        trigger: 'friendly-minion-died', targets: ownSource, sequence: 0 }],
      targets: ownSource, duration: 'combat', executionStatus: 'passive-aura',
      observationRequired: ['current-combat-death-count'],
    };
  }
  const gemQualityAura = /^你的鲜血宝石使随从额外获得\+(\d+)\/\+(\d+)[。.]?$/.exec(text);
  if (gemQualityAura) {
    const trigger = 'owner-blood-gem-cast';
    const targets = { owner: 'self', zone: 'PLAYER' };
    return {
      triggers: [{ event: trigger, owner: 'self' }],
      effects: [{ operation: 'increase-cast-quality', quality: 'blood-gem', attack: Number(gemQualityAura[1]),
        health: Number(gemQualityAura[2]), trigger, targets, sequence: 0 }],
      targets, duration: 'while-source-active', executionStatus: 'passive-aura',
      observationRequired: ['current-owned-active-source', 'observed-blood-gem-cast-delta'],
    };
  }
  const kwAura = /^你的(圣盾|亡语|战吼|嘲讽|复生)随从拥有\+(\{\d+\}|\d+)(?:(攻击力|生命值)|\/\+(\{\d+\}|\d+))[。.]?$/.exec(text);
  if (kwAura) {
    const kwMap = { 圣盾: 'DIVINE_SHIELD', 亡语: 'DEATHRATTLE', 战吼: 'BATTLECRY', 嘲讽: 'TAUNT', 复生: 'REBORN' };
    const targets = { owner: 'self', zone: 'BOARD', requiredKeyword: kwMap[kwAura[1]], count: 'all' };
    const attack = kwAura[3] === '生命值' ? { value: 0, basis: 'printed-literal' } : amount(kwAura[2]);
    const health = kwAura[4] ? amount(kwAura[4]) : kwAura[3] === '生命值' ? amount(kwAura[2]) : { value: 0, basis: 'printed-literal' };
    return {
      triggers: [{ event: 'board-aura-evaluated', owner: 'self' }],
      effects: [{ operation: 'grant-board-aura', attack, health, trigger: 'board-aura-evaluated', targets, sequence: 0 }],
      targets, duration: 'while-source-active', executionStatus: 'passive-aura',
      observationRequired: ['current-owned-active-source'],
    };
  }
  const friendlyAura = new RegExp('^你的其他(' + [...tribes.keys()].join('|') + '|随从)拥有\\+(\\d+)(?:(攻击力|生命值)|/\\+(\\d+))[。.]?$').exec(text);
  if (friendlyAura) {
    const targets = { owner: 'self', zone: 'BOARD', exclude: 'source', count: 'all', ...race(friendlyAura[1]) };
    const attack = friendlyAura[3] === '生命值' ? 0 : Number(friendlyAura[2]);
    const health = friendlyAura[4] ? Number(friendlyAura[4]) : friendlyAura[3] === '生命值' ? Number(friendlyAura[2]) : 0;
    const trigger = 'board-aura-evaluated';
    return {
      triggers: [{ event: trigger, owner: 'self' }],
      effects: [{ operation: 'grant-board-aura', attack, health, trigger, targets, sequence: 0 }],
      targets, duration: 'while-source-active', executionStatus: 'passive-aura',
      observationRequired: ['current-owned-active-source'],
    };
  }
  const shopAura = /^酒馆中的随从拥有\+(\d+)\/\+(\d+)[。.]?$/.exec(text);
  if (shopAura) {
    const targets = { owner: 'tavern', zone: 'SHOP', count: 'all' };
    const trigger = 'tavern-aura-evaluated';
    return {
      triggers: [{ event: trigger, owner: 'tavern' }],
      effects: [{ operation: 'grant-tavern-aura', attack: Number(shopAura[1]), health: Number(shopAura[2]), trigger, targets, sequence: 0 }],
      targets, duration: 'while-source-active', executionStatus: 'passive-aura',
      observationRequired: ['current-owned-active-source'],
    };
  }
  const compoundAvenge = new RegExp('^复仇[（(]' + number + '[）)]，(亡语|战吼)：').exec(text);
  const avenge = compoundAvenge ? null : avengeHeader.exec(text);
  const fixed = compoundAvenge ? null : /^(战吼|亡语|进击|战斗开始时|暴怒)(?:，(战吼|亡语|进击|战斗开始时))?(?:，(战吼|亡语|进击|战斗开始时))?：/.exec(text);
  const scheduled = compoundAvenge || fixed || avenge ? null : schedules.find(([lead]) => text.startsWith(lead));
  if (!compoundAvenge && !fixed && !scheduled && !avenge) return null;
  const primaryWithFrenzy = { ...primary, 暴怒: 'frenzy' };
  const events = compoundAvenge ? ['avenge', primary[compoundAvenge[2]]]
    : fixed ? [...new Set(fixed.slice(1).filter(Boolean).map(event => primaryWithFrenzy[event]))]
    : [avenge ? 'avenge' : scheduled[1]];
  const repeat = /，触发(一|两|三|[1-7])次。?$/.exec(text);
  let body = text.slice(compoundAvenge?.[0].length ?? fixed?.[0].length ?? avenge?.[0].length ?? scheduled[0].length, repeat?.index).replace(/^&/, '');
  const improve = /并(?:永久)?提升此效果[。.]?$/.exec(body);
  if (improve) body = body.slice(0, improve.index);
  const scaleNote = /（((?:在本回合中你每施放过一个法术|每有一个在上一场战斗中死亡的友方随从|在本随从获得攻击力后永久|在本场战斗中你每召唤过一只野兽)[^）]*)！）$/.exec(body);
  if (scaleNote) body = body.slice(0, scaleNote.index);
  const inherit = /^(.+?)(?:以及|和)此(亡语|进击效果)[。.]?$/.exec(body);
  if (inherit) body = inherit[1];
  const record = records[identity?.cardId];
  const source = record?.identity.dbfId === identity?.dbfId && record?.printed.templateText === printed.templateText ? record : null;
  const selected = resourceOrDamage(body, events, source) ?? statTarget(body, events.includes('battlecry')) ?? fixedSummon(body, source);
  if (!selected) return null;
  const { targets, retention, random, condition } = selected;
  const stats = selected.stats ?? statAndKeywordOperations(selected.body.replace(/^永久获得/, ''));
  if (stats && inherit) stats.push({ operation: 'grant-source-ability-copy', ability: inherit[2] === '亡语' ? 'deathrattle' : 'rally' });
  if (!stats || stats.some(effect => effect.operation.startsWith('set-') && effect.operation !== 'set-stats')) return null;
  const persistentShop = targets.zone === 'SHOP' && retention === '在本局对战中';
  if (persistentShop && !stats.every(effect => effect.operation === 'add-stats' || effect.operation === 'add-stat' || effect.operation === 'persistent-shop-stats')) return null;
  const duration = retention === '永久' || body.startsWith('永久获得') ? 'permanent'
    : persistentShop || retention === '在本局对战中' ? 'match'
    : retention ? 'until-next-owner-turn'
    : scheduled?.[2] || (events.every(event => event === 'combat-start' || event === 'frenzy') ? 'combat' : 'trigger-phase');
  const effects = events.flatMap(trigger => {
    const addressed = trigger !== 'battlecry' && targets.requiresCurrentLegalOptions
      ? { ...targets, zone: 'BOARD', selector: 'client-selected-eligible-minion', requiresCurrentLegalOptions: false }
      : targets;
    const lifetime = trigger === 'combat-start' && duration === 'trigger-phase' ? 'combat' : duration;
    return stats.map(effect => ({
      ...effect, targets: addressed, duration: effect.duration ?? lifetime, trigger,
      ...(persistentShop && effect.operation !== 'persistent-shop-stats' ? { operation: 'persistent-shop-stats', statOperation: effect.operation } : {}),
      ...(condition ? { condition } : {}),
      ...(improve ? { selfImprove: true } : {}), ...(scaleNote ? { scalingNote: scaleNote[1] } : {}),
      ...(repeat ? { repetitions: subsetCount(repeat[1]) } : {}),
    }));
  });
  return {
    triggers: events.map(event => ({ event, owner: event === 'minion-died' ? 'any' : 'self', ...(condition ? { condition } : {}) })),
    effects: effects.map((effect, sequence) => ({ ...effect, sequence })),
    targets, duration, random: !!random,
    ...((avenge || compoundAvenge) ? { counter: { threshold: amount((avenge ?? compoundAvenge)[1]), scope: 'combat', advancesOn: 'friendly-minion-died',
      reset: 'on-payout' } } : {}),
    executionStatus: targets.requiresCurrentLegalOptions ? 'requires-current-legal-option' : 'automatic-on-source-event',
    observationRequired: ['current-source-trigger-and-recipient', 'current-effect-slots-and-retention'],
  };
}

function fixedSaleRule(printed, identity) {
  if (printed.type !== 'MINION' || printed.set !== 'BATTLEGROUNDS') return null;
  const id = identity?.cardId;
  const sale = require('./gem-sale-profiles').saleDefinition(id);
  if (!sale || identity.dbfId !== sale.dbfId || printed.templateText !== records[id].printed.templateText) return null;
  const product = records[sale.generatedCardId];
  const trigger = 'source-sold';
  const targets = { owner: 'self', zone: 'HAND', selector: 'post-sale-capacity' };
  return {
    triggers: [{ event: trigger, owner: 'self', sourceZone: 'BOARD' }],
    targets,
    effects: [{
      operation: 'generate-card', trigger, sequence: 0, targets, cardId: sale.generatedCardId,
      dbfId: product.identity.dbfId, cardType: sale.cardType, count: sale.count,
      capacity: 'shared-current-hand-arrival', ...(sale.cardType === 'MINION' ? { settleTriplesBetweenArrivals: true } : {}),
      implementation: 'known-sale-resource/shared-hand-arrival',
    }],
    duration: 'immediate',
    executionStatus: 'shared-current-sale-input',
    receiptStatus: 'source-linked-sale-and-actual-hand-arrival-or-merged-result',
    observationRequired: ['current-legal-sale-and-payment', 'same-source-and-actual-arrival'],
  };
}

const combatTraits = {
  BG24_004: 'attack-immunity', BG24_004_G: 'attack-immunity',
  BG34_Treasure_990: 'attack-immunity', BG34_Treasure_990_G: 'attack-immunity',
  BG31_HERO_811t8: 'attack-immunity', BG31_HERO_811t8_G: 'attack-immunity',
  BG_LOOT_078: 'cleave', TB_BaconUps_151: 'cleave', BG_GVG_113: 'cleave', TB_BaconUps_153: 'cleave',
  BG34_Treasure_994: 'cleave-start-stats', BG34_Treasure_994_G: 'cleave-start-stats',
  BG31_HERO_811t10: 'cleave-start-stats', BG31_HERO_811t10_G: 'cleave-start-stats',
  BG34_Giant_680: 'cleave-rally-shield', BG34_Giant_680_G: 'cleave-rally-shield',
  BG27_503: 'combat-source-copy', BG27_503_G: 'combat-source-copy',
};

function fixedCombatTraitRule(printed, identity) {
  const id = identity?.cardId, trait = combatTraits[id];
  if (!trait) return null;
  const fixed = records[id];
  if (identity.dbfId !== fixed.identity.dbfId || printed.type !== 'MINION' || printed.set !== 'BATTLEGROUNDS' ||
      printed.templateText !== fixed.printed.templateText ||
      !fixed.printed.scriptSlots.every((value, i) => printed.scriptSlots?.[i] === value)) return null;
  const golden = fixed.identity.form === 'golden';
  const cleave = { operation: 'cleave-damage', trigger: 'source-attacks', amountFrom: 'current-attacking-minion',
    targets: 'both-adjacent-to-attack-target', implementation: 'fixed-sdk/attack' };
  let effects;
  switch (trait) {
    case 'attack-immunity':
      effects = [{ operation: 'ignore-defender-retaliation-during-attack', trigger: 'source-attacks',
        targets: ownSource, implementation: 'fixed-sdk/attack-implied-mechanics' }];
      break;
    case 'cleave':
      effects = [cleave];
      break;
    case 'cleave-start-stats':
      effects = [cleave, { operation: 'multiply-stats', trigger: 'combat-start',
        targets: ownSource, multiplier: golden ? 3 : 2, basis: 'current-combat-stats',
        implementation: 'fixed-sdk/ultralisk' }];
      break;
    case 'cleave-rally-shield':
      effects = [cleave, { operation: 'grant-keyword', trigger: 'rally',
        targets: ownSource, keyword: 'DIVINE_SHIELD', minimumFriendlyGoldens: 4,
        includesGoldenSource: true, implementation: 'fixed-sdk/timewarped-collector' }];
      break;
    case 'combat-source-copy':
      effects = [{ operation: 'summon-copy', trigger: 'combat-start', copyFrom: 'same-current-source',
        count: golden ? 2 : 1, destination: 'BOARD', capacity: 'native-combat-board-limit',
        placement: 'native-source-relative', implementation: 'fixed-sdk/carbonic-copy' }];
      break;
  }
  const mutates = printed.templateText.includes('每回合变异');
  return {
    triggers: effects.map(effect => ({ event: effect.trigger, owner: 'self' })),
    effects: effects.map((effect, sequence) => ({ ...effect, duration: 'combat', sequence })),
    duration: 'combat',
    executionStatus: 'fixed-sdk-combat-callback',
    observationRequired: ['current-combat-source-and-form', 'actual-attack-or-source-callback'],
    ...(mutates ? { semanticUnresolved: ['owner-turn-mutation-choice-and-state-retention-unobserved'] } : {}),
  };
}

function fixedTavernFeedRule(printed, identity, rulesetId) {
  const golden = identity?.cardId === 'BG35_150t_G';
  if (identity?.cardId !== 'BG35_150t' && !golden) return null;
  const fixed = catalogRecordsFor(rulesetId)[identity.cardId];
  if (identity.dbfId !== fixed.identity.dbfId || printed.type !== 'MINION' || printed.set !== fixed.printed.set
      || printed.templateText !== fixed.printed.templateText
      || fixed.printed.scriptSlots.some((value, index) => (printed.scriptSlots?.[index] ?? null) !== value)) return null;
  const trigger = 'scheduled-food-present-in-tavern';
  const targets = { owner: 'self', zone: 'BOARD', cardType: 'MINION', race: 'DEMON', excludeDormant: true,
    count: 1, selection: 'random-current-eligible-target' };
  return {
    triggers: [{ event: trigger, sourceZone: 'SHOP' }], targets, random: true, duration: 'per-effect',
    effects: [
      { operation: 'feed-tavern-source-to-minion', statsFrom: 'current-source-before-removal', multiplier: golden ? 2 : 1,
        targets, duration: 'permanent', trigger, sequence: 0 },
      { operation: 'fill-vacated-tavern-slot', after: 'successful-source-consumption', trigger, sequence: 1 },
    ],
    executionStatus: 'automatic-tavern-trigger', receiptStatus: 'observed-source-removal-stat-gain-and-fresh-shop',
    observationRequired: ['current-effective-demon-recipients', 'current-food-stats-and-owner', 'actual-source-linked-consumption-and-replacement'],
    ...(golden ? { semanticUnresolved: ['golden-food-source-and-actual-refill-sequence-unobserved'] } : {}),
  };
}

const zergBoard = { owner: 'self', zone: 'BOARD', cardType: 'MINION', count: 'all' };
const zergCurrentAttack = { selector: 'source', stat: 'current-attack' };
const zergGain = (trigger, { attack = 0, health = 0, targets = ownSource } = {}) =>
  ({ operation: 'add-stats', trigger, attack, health, targets, duration: 'permanent' });
const zergTier = multiplier => ({ basis: 'current-owner-tavern-tier', multiplier });
const ZERG_FORMS = {
  2: quantity => [{ operation: 'summon-copy', trigger: 'combat-start', copyFrom: 'same-current-source',
    count: quantity, targets: zergBoard, capacity: 'native-combat-board-limit', duration: 'combat' }],
  3: quantity => [zergGain('owner-turn-end', { health: zergTier(quantity) })],
  4: quantity => [zergGain('rally', { attack: zergTier(quantity) })],
  5: quantity => [{ operation: 'deal-damage', trigger: 'deathrattle', amount: zergCurrentAttack,
    repetitions: quantity, targets: { owner: 'opponent', zone: 'BOARD', cardType: 'MINION', selector: 'random-eligible', count: 1 },
    duration: 'combat' }],
  6: quantity => [zergGain('friendly-minion-killed-enemy', { attack: 3 * quantity })],
  7: quantity => [{ ...zergGain('avenge', { attack: quantity, health: quantity }), threshold: 1 }],
  9: quantity => [zergGain('owner-card-played', { attack: quantity, health: quantity, targets: zergBoard })],
};

function fixedZergMutationRule(printed, identity, rulesetId) {
  const form = /^BG31_HERO_811t(10|[2-9])?(_G)?$/.exec(identity?.cardId ?? '');
  if (!form) return null;
  const fixed = catalogRecordsFor(rulesetId)[identity.cardId];
  if (identity.dbfId !== fixed.identity.dbfId || printed.type !== 'MINION' || printed.set !== fixed.printed.set
      || printed.templateText !== fixed.printed.templateText
      || fixed.printed.scriptSlots.some((value, index) => (printed.scriptSlots?.[index] ?? null) !== value)) return null;
  const [, variant, golden] = form;
  const trait = fixedCombatTraitRule(printed, identity);
  const primary = trait?.effects ?? ZERG_FORMS[variant]?.(golden ? 2 : 1) ?? [];
  const mutation = { operation: 'choose-zerg-mutation', trigger: 'owner-turn-start', targets: ownSource,
    resultForm: golden ? 'golden' : 'normal', eligibleOffers: 'current-owned-mutation-menu',
    guard: 'source-currently-mutation-enabled', changes: 'same-source-into-chosen-form',
    preserveStats: true, preserveAttachments: true };
  return {
    triggers: [...new Set([...primary.map(effect => effect.trigger), mutation.trigger])].map(event => ({ event, owner: 'self' })),
    effects: [...primary, mutation].map((effect, sequence) => ({ ...effect, sequence })),
    intrinsicKeywords: (printed.mechanics || []).filter(keyword => ['TAUNT', 'WINDFURY', 'STEALTH', 'VENOMOUS'].includes(keyword)),
    forecastScope: 'fixed-current-form-ability', executionStatus: 'current-form-ability-with-observed-mutation-menu',
    semanticUnresolved: ['owner-turn-mutation-choice-and-state-retention-unobserved'],
    observationRequired: ['current-form-and-mutation-entitlement', 'current-owned-menu-and-selected-form',
      'same-entity-with-retained-stats-and-attachments'], random: variant === '5',
  };
}

module.exports = { minionEventRule, fixedSaleRule, fixedCombatTraitRule, fixedTavernFeedRule, fixedZergMutationRule, resourceOrDamage, statTarget, fixedSummon, minionTargets, amount, subsetCount, tribes, race, ownSource, linkedNamedCard, number, edges };
