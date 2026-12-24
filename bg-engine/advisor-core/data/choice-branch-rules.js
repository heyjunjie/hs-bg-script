'use strict';

const { records } = require('./card-catalog.json');
const { statAndKeywordOperations } = require('./attachment-stat-rules');

const player = { owner: 'self', zone: 'PLAYER' };
const hand = { owner: 'self', zone: 'HAND', selector: 'available-capacity' };
const board = { owner: 'friendly', zone: 'BOARD', count: 'all' };
const target = { owner: 'current-legal-option', zone: 'BOARD_OR_SHOP', count: 1, requiresCurrentLegalOptions: true };
const beast = { ...target, race: 'BEAST' };
const event = 'confirmed-parent-choice-branch';
const plain = text => String(text ?? '').replace(/<[^>]*>|\s/g, '');
const number = '(\\{[0-5]\\}|[一两二三四]|\\d+)';
const numeric = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4 };
const produce = new RegExp('^获取' + number + '张(鲜血宝石|宝石特训)。$');
const refill = new RegExp('^获得' + number + '次免费的刷新。$');
const cap = new RegExp('^你的铸币上限提高' + number + '枚。$');
const randomBoar = new RegExp('^随机获取' + number + '张野猪人牌。$');
const gems = new RegExp('^对所有友方随从各使用' + number + '张鲜血宝石。$');
const barrage = new RegExp('^施放' + number + '次鲜血宝石弹幕。$');
const parentSlot = {
  BG30_123t2: 3, BG30_123_Gt2: 3,
  BG36_330t2: 2, BG36_330_Gt2: 2,
  BG36_341t2: 2, BG36_341_Gt2: 2,
  BG27_084t2: 3, BG27_084_Gt2: 3,
};
const take = (count, fields) => ({ operation: 'generate-card', count, targets: hand,
  destination: 'HAND', capacity: 'current-hand-limit', ...fields });

function branchEffects(id, text, printed) {
  const amount = token => {
    if (!token.startsWith('{')) return { value: numeric[token] ?? Number(token), basis: 'printed-literal' };
    const slot = Number(token[1]) + 1;
    return { slot, parentParameterSlot: parentSlot[id] ?? slot,
      printedDefault: printed.scriptSlots[slot - 1] ?? null, value: null, basis: 'current-script-slot' };
  };
  const bindAmounts = effect => Object.fromEntries(Object.entries(effect).map(([key, value]) => [
    key, value?.basis === 'current-script-slot' ? amount('{' + (value.slot - 1) + '}') : value,
  ]));
  const draw = produce.exec(text);
  if (draw) return [take(amount(draw[1]), { cardId: draw[2] === '鲜血宝石' ? 'BG20_GEM' : 'BG31_893' })];
  const refresh = refill.exec(text);
  if (refresh) return [{ operation: 'grant-free-refresh', count: amount(refresh[1]), targets: player,
    settlement: 'observe-next-refresh-quote' }];
  const limit = cap.exec(text);
  if (limit) return [{ operation: 'increase-gold-cap', amount: amount(limit[1]), targets: player, duration: 'match' }];
  const boar = randomBoar.exec(text);
  if (boar) return [take(amount(boar[1]), { pool: { cardType: 'MINION', race: 'QUILBOAR' }, random: true })];

  const income = /^(下回合|两回合后)获得(\d+)枚铸币。$/.exec(text);
  if (income) return [{ operation: 'schedule-gold', amount: amount(income[2]), targets: player,
    dueIn: income[1] === '下回合' ? 1 : 2, currentSpendableGold: 0 }];
  const applyGems = gems.exec(text);
  if (applyGems) return [{ operation: 'play-blood-gems', countPerRecipient: amount(applyGems[1]),
    consumesHandCards: false, targets: board }];
  const cast = barrage.exec(text);
  if (cast) return [{ operation: 'cast-linked-tavern-spell', cardId: 'BG34_689', count: amount(cast[1]),
    consumesHandCards: false, targets: player, settleEachCast: true }];

  const discover = /^发现一张你当前等级的(随从牌|酒馆法术牌)。$/.exec(text);
  if (discover) return [{ operation: 'offer-discover-choice', choiceKind: 'tier-card', count: 1,
    pool: { cardType: discover[1] === '随从牌' ? 'MINION' : 'BATTLEGROUND_SPELL', tierFrom: 'current-owner-tier' },
    targets: player, observedChoiceAndArrivalRequired: true, random: true }];
  const quality = /^在本局对战中，你的(酒馆法术|鲜血宝石)(?:会)?使随从额外获得(.+)。$/.exec(text);
  if (quality) return (statAndKeywordOperations(quality[2]) ?? []).map(effect => ({
    ...bindAmounts(effect), statOperation: effect.operation, operation: 'increase-cast-quality',
    quality: quality[1] === '酒馆法术' ? 'tavern-spell' : 'blood-gem', targets: player, duration: 'match',
  }));

  const buff = /^(在你的下个回合开始时，)?使(你的随从|一个随从|一只野兽)获得(.+?)(，触发两次)?。$/.exec(text);
  if (buff) return (statAndKeywordOperations(buff[3]) ?? []).map(effect => ({
    ...bindAmounts(effect), targets: buff[2] === '一只野兽' ? beast : buff[2] === '一个随从' ? target : board,
    applications: buff[4] ? 2 : 1, duration: 'permanent',
    ...(buff[1] ? { statOperation: effect.operation, operation: 'schedule-owner-turn-start-stat-effect', dueIn: 1 } : {}),
  }));
  return [];
}

function choiceBranchRule(printed, identity) {
  const id = identity?.cardId;
  if (printed.type !== 'SPELL' || printed.set !== 'BATTLEGROUNDS') return null;
  const runtime = require('./quilboar-branch-defs');
  const branch = runtime.branchDefinition(id), fixed = records[id];
  const text = plain(printed.templateText ?? printed.text);
  if (!branch || identity.dbfId !== branch[0] || text !== branch[1] ||
      !fixed.printed.scriptSlots.every((value, i) => printed.scriptSlots?.[i] === value)) return null;
  const effects = branchEffects(id, text, printed);
  if (!effects.length) return null;
  const parentCardId = /^BG31_326t2?$/.test(id) ? 'BG31_893' : id.replace(/t2?$/, '');
  return {
    triggers: [{ event, owner: 'self', parentCardId, branchCardId: id }],
    effects: effects.map((effect, sequence) => ({ ...effect, trigger: event, sequence,
      implementation: 'quilboar-cycle/current-parent-choice' })),
    targets: { selector: 'per-effect' },
    random: effects.some(effect => effect.random),
    executionStatus: 'via-current-parent-choice-only',
    receiptStatus: 'actual-choice-source-and-result',
    observationRequired: ['current-parent-options-or-both-branches-entitlement', 'source-linked-branch-result'],
  };
}

const deterministicSpellIds = new Set([
  'BG20_GEM_DivineShield', 'BG20_GEM_Reborn', 'BG20_GEM_Taunt', 'BG20_GEMt',
  'BG30_117t2', 'BG30_117_Gt2', 'BG30_117t3', 'BG30_117_Gt3',
  'BG31_144t', 'BG31_144_Gt', 'BG31_144t2', 'BG31_144_Gt2',
  'BG31_325t', 'BG31_325_Gt', 'BG31_325t2', 'BG31_325_Gt2',
  'BG31_842t', 'BG31_842_Gt', 'BG31_842t2', 'BG31_842_Gt2', 'BG32_814', 'BGS_Treasures_013', 'BG33_112t',
  'BG21_HERO_000_Buddyt', 'BG21_HERO_000_Buddyt3', 'BG21_HERO_000_Buddy_Gt',
  'BG21_HERO_000_Buddyt2', 'BG21_HERO_000_Buddyt4', 'BG21_HERO_000_Buddyt_Gt2', 'BG21_HERO_000p_t1',
  'BG22_HERO_001p_t1_s', 'BG22_HERO_001p_t2_s', 'BG22_HERO_001p_t3_s', 'BG22_HERO_001p_t4_s',
  'BG28_513', 'BG28_519', 'BG28_814', 'BG28_821', 'BG26_813t', 'BG31_Anomaly_124t4',
  'BG28_509', 'BG28_843', 'BG28_955', 'BG28_871', 'BG28_885', 'BGS_Treasures_037', 'TB_BaconShop_HERO_35_Buddy_t7',
  'BG30_110t', 'BG30_110t2', 'BG30_110_Gt', 'BG30_110_Gt2',
  'BG30_128t', 'BG30_128t2', 'BG30_128_Gt', 'BG30_128_Gt2',
  'BG26_355t', 'BG26_355_Gt', 'BG28_883', 'BG36_MagicItem_208t',
  'BG26_355t2', 'BG26_355_Gt2', 'BG27_002t', 'BG27_514t', 'BG27_514t_G',
  'BG35_MagicItem_817t', 'BG35_MagicItem_812t', 'BG27_Anomaly_574t2', 'BG28_521t',
  'BG27_Anomaly_575t', 'BGDUO31_205s', 'BGDUO31_205_gs', 'BG31_884', 'BG31_884t', 'BG31_884t2',
  'BG31_893', 'BG35_MagicItem_306t', 'BG35_MagicItem_733t', 'BG30_MagicItem_429t',
  'BG28_600', 'BG33_898', 'BG33_899', 'BG31_891', 'BG28_812', 'BG34_BlackMarket_Skip',
  'BG22_BuddySpell', 'BG22_BuddySpell_2',
]);

function deterministicSpellRule(facts, live) {
  const id = facts.identity?.cardId;
  const fixed = deterministicSpellIds.has(id) ? records[id] : null;
  if (!fixed || !['SPELL', 'BATTLEGROUND_SPELL'].includes(facts.printed?.type)
      || facts.printed.set !== 'BATTLEGROUNDS' || facts.identity.dbfId !== fixed.identity.dbfId
      || facts.printed.type !== fixed.printed.type
      || plain(facts.printed.templateText ?? facts.printed.text) !== plain(fixed.printed.templateText ?? fixed.printed.text)
      || !fixed.printed.scriptSlots.every((v, i) => facts.printed.scriptSlots?.[i] === v)) return null;
  const text = plain(fixed.printed.templateText ?? fixed.printed.text);
  const slot = i => ({ basis: 'current-script-slot', slot: i + 1, value: null, printedDefault: fixed.printed.scriptSlots[i] });
  const lit = n => ({ basis: 'printed-literal', value: n });
  const shop = { owner: 'tavern', zone: 'SHOP', cardType: 'MINION', count: 'all' };
  const friendlyMinion = { owner: 'self', zone: 'BOARD', cardType: 'MINION', count: 1, requiresCurrentLegalOptions: true };
  const tavernMinion = { owner: 'tavern', zone: 'SHOP', cardType: 'MINION', count: 1, requiresCurrentLegalOptions: true };
  const enemyBoard = { owner: 'enemy', zone: 'BOARD', cardType: 'MINION' };
  let triggers = [{ event: 'spell-played', owner: 'self', from: 'HAND' }], effects = [], targets = board, duration = 'permanent', random = false, extra = {};

  const gemKw = /^使一个随从获得\+\{0\}\/\+\{1\}。如果该随从是野猪人，还会使其获得(圣盾|复生|嘲讽)。$/.exec(text);
  const convStat = /^在本局对战中，“定罪”使随从额外获得\+(\d+)(攻击力|生命值)。$/.exec(text);
  const branchStat = /^使你的随从获得\+(\d+)(攻击力|生命值)。$/.exec(text);
  const getGems = /^获取(\d+)张鲜血宝石。$/.exec(text);
  const drGems = /^获得“亡语：获取(\d+)张鲜血宝石。”$/.exec(text);
  const shopBuff = /^使酒馆中的(随从|元素)在本局对战中获得\+(\{\d+\}|\d+)\/\+(\{\d+\}|\d+)。$/.exec(text);
  const pairNum = t => t.startsWith('{') ? slot(Number(t[1])) : lit(Number(t));

  if (gemKw) {
    const kwMap = { 圣盾: 'DIVINE_SHIELD', 复生: 'REBORN', 嘲讽: 'TAUNT' };
    targets = target;
    effects = [
      { operation: 'add-stats', attack: slot(0), health: slot(1), targets: target, duration: 'permanent' },
      { operation: 'grant-keyword', keyword: kwMap[gemKw[1]], condition: { targetRace: 'QUILBOAR' }, targets: target, duration: 'permanent' },
    ];
  } else if (id === 'BG20_GEMt' || id === 'BG33_112t') {
    const tmp = id === 'BG33_112t';
    duration = tmp ? 'until-next-owner-turn' : 'permanent';
    effects = [{ operation: 'add-stats', attack: slot(0), health: slot(1), targets: board, duration }];
  } else if (convStat) {
    targets = player; duration = 'match';
    effects = [{ operation: 'improve-hero-power-stats', heroPowerCardId: 'BG21_HERO_000p',
      stat: convStat[2] === '攻击力' ? 'attack' : 'health', amount: lit(Number(convStat[1])), targets: player, duration: 'match' }];
  } else if (id === 'BG21_HERO_000p_t1') {
    targets = player; duration = 'match';
    effects = [{ operation: 'improve-hero-power-recipients', heroPowerCardId: 'BG21_HERO_000p', deltaTargets: 1, targets: player, duration: 'match' }];
  } else if (branchStat) {
    effects = [{ operation: 'add-stat', stat: branchStat[2] === '攻击力' ? 'attack' : 'health', amount: lit(Number(branchStat[1])), targets: board }];
  } else if (id === 'BG31_144t' || id === 'BG31_144_Gt') {
    const val = id === 'BG31_144_Gt' ? 6 : 3;
    targets = { owner: 'self', zone: 'CARRIER', count: 1 };
    effects = [
      { operation: 'add-stat', stat: 'attack', amount: lit(val), targets },
      { operation: 'grant-keyword', keyword: 'DIVINE_SHIELD', targets },
    ];
  } else if (id === 'BG31_144t2' || id === 'BG31_144_Gt2') {
    const val = id === 'BG31_144_Gt2' ? 6 : 3;
    targets = { owner: 'self', zone: 'CARRIER', count: 1 };
    effects = [
      { operation: 'add-stat', stat: 'health', amount: lit(val), targets },
      { operation: 'grant-keyword', keyword: 'VENOMOUS', targets },
    ];
  } else if (id === 'BG31_842t2' || id === 'BG31_842_Gt2') {
    targets = { owner: 'self', zone: 'CARRIER', count: 1 };
    effects = [{ operation: 'consume-shop-minions', targets, input: shop, multiplier: id === 'BG31_842_Gt2' ? 2 : 1 }];
  } else if (/^(?:BG30_110|BG30_128)/.test(id)) {
    const isShop = id.startsWith('BG30_110');
    targets = isShop ? shop : { owner: 'self', zone: 'CARRIER', count: 1 };
    const stat = id.endsWith('t2') ? 'health' : 'attack';
    effects = [{ operation: 'multiply-stat', stat, multiplier: id.includes('_G') ? 3 : 2, targets }];
  } else if (['BG26_355t', 'BG26_355_Gt', 'BG28_883', 'BG36_MagicItem_208t'].includes(id)) {
    targets = friendlyMinion; duration = 'immediate';
    effects = [{ operation: 'trigger-effect', effectFamily: id === 'BG36_MagicItem_208t' ? 'deathrattle' : 'battlecry',
      repetitions: id === 'BG26_355_Gt' ? 2 : 1, targets }];
  } else if (id === 'BG26_355t2' || id === 'BG26_355_Gt2') {
    targets = hand; duration = 'immediate'; random = true;
    effects = [{ operation: 'discover-minion', count: id === 'BG26_355_Gt2' ? 2 : 1,
      pool: { cardType: 'MINION', keyword: 'BATTLECRY' }, destination: 'HAND', targets }];
  } else if (id === 'BG27_002t') {
    targets = target;
    effects = [
      { operation: 'add-stats', attack: lit(1), health: lit(1), targets },
      { operation: 'grant-keyword', keyword: 'TAUNT', targets },
    ];
  } else if (id === 'BG27_514t' || id === 'BG27_514t_G') {
    targets = { ...tavernMinion, excludeCardIds: ['BG27_514', 'BG27_514_G'] }; duration = 'immediate';
    effects = [{ operation: 'copy-card', count: id === 'BG27_514t_G' ? 2 : 1, destination: 'HAND', targets }];
  } else if (id === 'BG35_MagicItem_817t') {
    targets = { ...target, maxTier: 3 }; duration = 'immediate';
    effects = [{ operation: 'copy-card', form: 'plain', count: 1, destination: 'HAND', targets }];
  } else if (id === 'BG35_MagicItem_812t') {
    targets = hand; duration = 'immediate'; random = true;
    effects = [{ operation: 'discover-card', count: 1, pool: { cardFamily: 'darkmoon-prize', tier: slot(0) }, destination: 'HAND', targets }];
  } else if (id === 'BG27_Anomaly_574t2' || id === 'BG28_521t') {
    targets = player; duration = 'immediate';
    effects = [{ operation: 'gain-gold', amount: lit(id === 'BG27_Anomaly_574t2' ? 3 : 1), targets }];
  } else if (id === 'BG27_Anomaly_575t') {
    triggers = [{ event: 'combat-lethal-hero-damage', owner: 'self' }]; targets = player; duration = 'until-triggered';
    effects = [
      { operation: 'prevent-lethal-damage-once', targets },
      { operation: 'schedule-gold', amount: lit(11), dueIn: 1, currentSpendableGold: 0, targets },
    ];
  } else if (id === 'BGDUO31_205s' || id === 'BGDUO31_205_gs') {
    targets = player; duration = 'match';
    effects = [{ operation: 'increase-gold-cap', amount: lit(id === 'BGDUO31_205_gs' ? 2 : 1), targets, duration: 'match' }];
  } else if (id === 'BG31_884') {
    targets = hand; duration = 'immediate'; random = true;
    effects = [
      { operation: 'generate-cards', count: 1, pool: { cardType: 'MINION', tier: 6 }, destination: 'HAND', random: true, targets, guard: { choiceBranch: 0 } },
      { operation: 'generate-cards', count: 2, pool: { cardType: 'MINION', tier: 5 }, destination: 'HAND', random: true, targets, guard: { choiceBranch: 1 } },
    ];
    extra.choice = { kind: 'choose-one', required: 1, branches: [{ position: 0, effectSequence: 0 }, { position: 1, effectSequence: 1 }] };
  } else if (id === 'BG31_884t' || id === 'BG31_884t2') {
    targets = hand; duration = 'immediate'; random = true;
    effects = [{ operation: 'generate-cards', count: id === 'BG31_884t2' ? 2 : 1, pool: { cardType: 'MINION', tier: id === 'BG31_884t2' ? 5 : 6 }, destination: 'HAND', random: true, targets }];
  } else if (id === 'BG31_893') {
    targets = player; duration = 'match';
    effects = [
      { operation: 'increase-cast-quality', quality: 'blood-gem', stat: 'attack', amount: lit(1), targets, duration: 'match', guard: { choiceBranch: 0 } },
      { operation: 'increase-cast-quality', quality: 'blood-gem', stat: 'health', amount: lit(1), targets, duration: 'match', guard: { choiceBranch: 1 } },
    ];
    extra.choice = { kind: 'choose-one', required: 1, branches: [{ position: 0, effectSequence: 0 }, { position: 1, effectSequence: 1 }] };
  } else if (id === 'BG35_MagicItem_306t' || id === 'BG35_MagicItem_733t') {
    const undead = { ...friendlyMinion, race: 'UNDEAD' };
    targets = undead; duration = 'immediate'; random = true;
    effects = [
      { operation: 'destroy-entity', targets: undead },
      { operation: 'generate-cards', count: id === 'BG35_MagicItem_733t' ? 2 : 1, pool: { cardType: 'MINION', race: 'UNDEAD' }, destination: 'HAND', random: true, targets: hand },
    ];
  } else if (id === 'BG30_MagicItem_429t') {
    targets = friendlyMinion;
    effects = [{ operation: 'consume-shop-minions', targets, input: { ...shop, count: 1 }, random: true }];
  } else if (id === 'BG28_600') {
    triggers = [{ event: 'owner-turn-end', owner: 'self' }]; targets = hand; duration = 'turns'; random = true;
    effects = [{ operation: 'generate-cards', count: 1, pool: { cardType: 'MINION', keyword: 'MAGNETIC' }, turnsRemaining: slot(0), destination: 'HAND', random: true, targets }];
  } else if (id === 'BG33_898') {
    targets = { ...target, race: 'MURLOC' };
    effects = [{ operation: 'add-stats', attack: slot(0), health: slot(1), targets, repeatPerFriendlyRace: 'MURLOC' }];
  } else if (id === 'BG33_899') {
    targets = friendlyMinion;
    effects = [
      { operation: 'sell-friendly-minion', targets: friendlyMinion },
      { operation: 'transfer-stats', targets: { owner: 'self', zone: 'BOARD', race: 'ELEMENTAL', selector: 'leftmost', count: 1 } },
    ];
  } else if (id === 'BG31_891') {
    targets = { ...shop, race: 'PIRATE', count: 1 }; duration = 'immediate'; random = true;
    effects = [{ operation: 'steal-shop-card', targets, destination: 'HAND', random: true }];
  } else if (id === 'BG28_812') {
    targets = { owner: 'tavern', zone: 'SHOP', count: 'all' }; duration = 'immediate';
    effects = [{ operation: 'transform-shop-cards', tierDelta: 1, targets }];
  } else if (id === 'BG34_BlackMarket_Skip') {
    triggers = [{ event: 'tavern-card-purchased', owner: 'self' }]; targets = player; duration = 'match';
    effects = [{ operation: 'preserve-chronum-tokens-until-next-timewarp', targets }];
  } else if (id === 'BG22_BuddySpell' || id === 'BG22_BuddySpell_2') {
    targets = hand; duration = 'immediate';
    effects = [{ operation: 'generate-hero-buddy', count: id === 'BG22_BuddySpell_2' ? 2 : 1, destination: 'HAND', targets }];
  } else if (getGems) {
    targets = hand; duration = 'immediate';
    effects = [{ operation: 'generate-card', cardId: 'BG20_GEM', count: lit(Number(getGems[1])), destination: 'HAND', targets: hand }];
  } else if (drGems) {
    targets = { owner: 'self', zone: 'CARRIER', count: 1 };
    effects = [{ operation: 'grant-deathrattle', targets,
      deathrattle: { operation: 'generate-card', cardId: 'BG20_GEM', count: lit(Number(drGems[1])), destination: 'HAND' } }];
  } else if (shopBuff) {
    const tShop = shopBuff[1] === '元素' ? { ...shop, race: 'ELEMENTAL' } : shop;
    targets = tShop; duration = 'match';
    effects = [{ operation: 'persistent-shop-stats', attack: pairNum(shopBuff[2]), health: pairNum(shopBuff[3]), targets: tShop, duration: 'match' }];
  } else if (id === 'BG28_513') {
    targets = player; duration = 'scheduled-owner-turn';
    effects = [
      { operation: 'gain-gold', amount: lit(3), targets: player, duration: 'immediate' },
      { operation: 'schedule-gold', amount: lit(-2), dueIn: 1, currentSpendableGold: 0, targets: player, duration: 'scheduled-owner-turn' },
    ];
  } else if (id === 'BG28_519') {
    triggers = [{ event: 'combat-start', owner: 'self' }]; duration = 'combat';
    effects = [{ operation: 'add-stats', attack: slot(0), health: slot(1), targets: board, duration: 'combat' }];
  } else if (id === 'BG28_814') {
    targets = friendlyMinion;
    effects = [{ operation: 'attach-turn-end-effect', targets: friendlyMinion,
      effect: { operation: 'add-stats', attack: lit(2), health: lit(2), duration: 'permanent' } }];
  } else if (id === 'BG28_821' || id === 'BG28_871') {
    targets = hand; duration = 'immediate'; random = true;
    effects = [{ operation: 'discover-minion', count: 1, destination: 'HAND', random: true,
      pool: id === 'BG28_821' ? { cardType: 'MINION', tier: 6 } : { cardType: 'MINION', isBuddy: true }, targets: hand }];
  } else if (id === 'BG26_813t' || id === 'BG31_Anomaly_124t4') {
    targets = id === 'BG26_813t' ? friendlyMinion : tavernMinion;
    effects = [{ operation: 'make-golden', targets, grantsEarnedTripleReward: false, duration: 'permanent' }];
  } else if (id === 'BGS_Treasures_037' || id === 'TB_BaconShop_HERO_35_Buddy_t7') {
    targets = { owner: 'tavern', zone: 'SHOP', cardType: 'MINION', count: 1 }; random = true;
    effects = [{ operation: 'make-golden', targets, selection: 'random', random: true, grantsEarnedTripleReward: false }];
  } else if (id === 'BG28_509' || id === 'BG28_843' || id === 'BG28_955') {
    const family = id === 'BG28_509' ? 'battlecry' : id === 'BG28_843' ? 'deathrattle' : 'turn-end';
    targets = player; duration = id === 'BG28_955' ? 'current-turn' : 'until-next-owner-turn';
    effects = [{ operation: 'set-trigger-multiplier', family, count: 2, targets: player, duration }];
  } else if (id === 'BG28_885') {
    targets = target;
    effects = [{ operation: 'add-stats', targets: target, attack: { from: 'current-owner-tavern-tier' }, health: { from: 'current-owner-tavern-tier' } }];
  } else if (id === 'BG22_HERO_001p_t1_s') {
    targets = { ...board, count: 4 }; random = true;
    effects = [{ operation: 'grant-deathrattle', targets, random: true,
      deathrattle: { operation: 'summon', cardId: 'BG22_HERO_001p_t1et', count: 1, capacity: 'combat-board-space' } }];
  } else if (id === 'BG22_HERO_001p_t2_s') {
    targets = { owner: 'self', zone: 'BOARD', selector: 'leftmost', count: 1 };
    effects = [{ operation: 'multiply-stat', stat: 'attack', multiplier: 2, targets }];
  } else if (id === 'BG22_HERO_001p_t3_s') {
    targets = { owner: 'self', zone: 'BOARD', selector: 'rightmost', count: 1 };
    effects = [
      { operation: 'grant-keyword', keyword: 'DIVINE_SHIELD', targets },
      { operation: 'grant-keyword', keyword: 'TAUNT', targets },
    ];
  } else if (id === 'BG22_HERO_001p_t4_s') {
    targets = { ...enemyBoard, count: 5 }; random = true; duration = 'immediate';
    effects = [{ operation: 'deal-damage', amount: lit(1), targets, random: true }];
  }
  if (!effects.length) return null;
  const seenCost = live?.current?.cost;
  return {
    triggers, targets, duration, random, ...extra,
    cost: fixed.printed.type === 'BATTLEGROUND_SPELL'
      ? { type: 'gold', value: Number.isSafeInteger(seenCost) && seenCost >= 0 ? seenCost : null, basis: 'current-cost', printedDefault: fixed.printed.cost }
      : { type: 'none', value: 0, basis: 'generated-or-suboption-spell' },
    effects: effects.map((e, sequence) => ({ trigger: triggers[0].event, ...e, sequence })),
    executionStatus: 'requires-current-legal-option',
    observationRequired: ['current-owned-spell-and-legal-options', 'observed-source-linked-result'],
  };
}

module.exports = { choiceBranchRule, deterministicSpellRule };
