'use strict';
const _reqCurrentBonusKeywords = () => require('./current-bonus-keywords');

const { Race } = require('@firestone-hs/reference-data');
const legacyCatalog = require('./card-catalog.json').records;
const ACQUIRE = 'trinket-acquired';
const START = 'owner-turn-start';
const END = 'owner-turn-end';
const BUY = 'card-bought';
const QUOTE = 'tavern-purchase-price';
const REFRESH = 'tavern-refreshed';
const PLAY = 'minion-played';
const CAST = 'spell-cast';
const SALE = 'minion-sold';
const AURA = 'trinket-aura-active';
const SPEND = 'gold-spent';
const CRY = 'battlecry-triggered';
const CONSUME = 'minion-consumed';
const COMBAT = 'combat-start';
const SPELL = { cardType: 'BATTLEGROUND_SPELL' };
const MINION = { cardType: 'MINION' };
const clean = s => String(s ?? '').replace(/<[^>]*>|\[x\]|\s/g, '');
const positive = n => Number.isSafeInteger(n) && n > 0;
const gain = text => text === '一' ? 1 : text === '两' ? 2 : text === '三' ? 3 : Number(text);

// These selectors name the actual pool, rather than embedding every current
// member or treating an unknown random reward as an owned card.
const RANDOM_POOLS = {
  '战吼随从牌': { cardType: 'MINION', keyword: 'BATTLECRY' },
  '磁力机械牌': { cardType: 'MINION', keyword: 'MAGNETIC', race: 'MECH' },
  '磁力机械-恶魔牌': { cardType: 'MINION', keyword: 'MAGNETIC', allRaces: ['MECH', 'DEMON'] },
  '等级7的随从牌': { cardType: 'MINION', tier: 7 },
  '多彩幼龙': { cardType: 'MINION', family: 'chromadrake' },
  '塑造法术的法术牌': { cardType: 'SPELL', school: 'SPELLCRAFT' },
  '悬赏令': { cardType: 'BATTLEGROUND_SPELL', family: 'bounty' },
  '磁力扩音机': { cardType: 'MINION', family: 'magnetic-megaphone' },
};

// 双打（Duos）饰品：与队友“传递”相关的确定性规则，全部按 cardId + dbfId + 原文精确绑定。
const PASS = 'duos-team-pass';
const teammate = { owner: 'teammate', zone: 'BOARD' };
const DUOS_TRINKETS = {
  BGDUO_MagicItem_001: { dbfId: 117932, text: '传递你每回合中购买的第一张牌的一张复制。',
    effects: (at, first) => [at(BUY, { operation: 'pass-card-copy', source: 'purchased-card', recipient: 'teammate',
      condition: first(BUY), destination: 'teammate-hand' })] },
  BGDUO_MagicItem_002: { dbfId: 117933, text: '每当你的队伍使用金色随从牌时，你和你的队友均会获取三连奖励。',
    effects: at => [at('team-golden-minion-played', { operation: 'grant-triple-reward', recipients: ['self', 'teammate'],
      reward: 'standard-triple-discover', count: 1 })] },
  BGDUO_MagicItem_003: { dbfId: 117934, text: '战斗开始时：召唤你的队友生命值最高的随从的一个复制。',
    effects: (at, first, upgradePrice, parameter) => [at(COMBAT, { operation: 'summon-copy',
      copyFrom: { ...teammate, cardType: 'MINION', selector: 'highest-health' },
      count: parameter('一'), destination: 'BOARD', capacity: 'combat-board-limit', duration: 'combat' })] },
  BGDUO_MagicItem_004: { dbfId: 117935, text: '在你的队伍传递后，使你的随从获得+2攻击力。',
    effects: at => [at(PASS, { operation: 'add-stat', stat: 'attack', amount: { value: 2, slot: null, basis: 'printed-literal' },
      targets: { ...fixedMinionBoard }, duration: 'permanent' })] },
  BGDUO_MagicItem_006: { dbfId: 117937, text: '每回合中，在你出售第一个随从后，传递该随从。',
    effects: (at, first) => [at(SALE, { operation: 'pass-card', source: 'sold-minion', recipient: 'teammate',
      condition: first(SALE), destination: 'teammate-hand' })] },
  BGDUO_MagicItem_008: { dbfId: 117939, text: '跳过本回合。在本回合结束时，将你的战队替换为你队友的战队的复制。',
    effects: at => [at(ACQUIRE, { operation: 'skip-current-recruit-turn' }),
      at(END, { operation: 'replace-warband-with-copy', source: teammate, destination: { owner: 'self', zone: 'BOARD' } })] },
  BGDUO_MagicItem_009: { dbfId: 117940, text: '在你传递后，升级酒馆所需的铸币减少（1）枚。',
    effects: (at, first, upgradePrice, parameter) => [at(PASS, upgradePrice('1'))] },
  BGDUO_MagicItem_010: { dbfId: 117941, text: '成为你队友的小型饰品的复制。',
    effects: at => [at(ACQUIRE, { operation: 'transform-to-trinket-copy',
      from: { owner: 'teammate', zone: 'EQUIPPED_TRINKET', cardType: 'BATTLEGROUND_TRINKET', edition: 'lesser' },
      target: 'this-trinket', preservesTargetEntity: true })] },
  BGDUO_MagicItem_010t: { dbfId: 117942, text: '成为你队友的大型饰品的复制。',
    effects: at => [at(ACQUIRE, { operation: 'transform-to-trinket-copy',
      from: { owner: 'teammate', zone: 'EQUIPPED_TRINKET', cardType: 'BATTLEGROUND_TRINKET', edition: 'greater' },
      target: 'this-trinket', preservesTargetEntity: true })] },
};
const fixedMinionBoard = { cardType: 'MINION', owner: 'self', zone: 'BOARD', count: 'all' };

function turnTrinketRule(facts, live = null) {
  const printed = facts?.printed;
  if (printed?.set !== 'BATTLEGROUNDS' || printed.type !== 'BATTLEGROUND_TRINKET') return null;
  const catalog = facts.availability?.rulesetId === 'hsdata-260747-37.2.2'
    ? require('./card-catalog-37.2.2-260747.json').records : legacyCatalog;
  const text = clean(printed.templateText ?? printed.text), slots = printed.scriptSlots ?? [];
  const requiredObservation = new Set();
  const parameter = (token, { race = false, remaining = false } = {}) => {
    const index = /^\{([0-5])\}$/.exec(token)?.[1];
    if (index == null) return { value: gain(token), slot: null, basis: 'printed-literal' };
    const slot = Number(index) + 1;
    const read = raw => race ? (positive(raw) ? Race[raw] ?? null : null)
      : Number.isSafeInteger(raw) && raw >= (remaining ? 0 : 1) ? raw : null;
    const value = read(live?.current?.scriptSlots?.[slot - 1]);
    if (value == null) requiredObservation.add(`current-script-slot-${slot}-unobserved`);
    return { value, slot, basis: 'current-script-slot', printedDefault: read(slots[slot - 1]) };
  };
  const linkedCard = (kind = 'BACON_EVOLUTION_CARD_ID') => {
    const dbfId = printed.rawTags?.[kind];
    const link = facts.identity?.relations?.find(r => r.kind === kind && r.dbfId === dbfId);
    const reward = catalog[link?.cardId];
    return reward?.identity.dbfId === dbfId && link ? reward : null;
  };
  const named = name => {
    const reward = linkedCard();
    return reward && clean(reward.printed.name) === name
      ? { cardId: reward.identity.cardId, dbfId: reward.identity.dbfId, cardType: reward.printed.type } : null;
  };
  const hand = fields => ({ operation: 'generate-cards', destination: 'HAND', capacity: 'current-hand-limit', ...fields });
  const exactReward = (reward, count = '一') => hand({ ...reward, count: parameter(count) });
  const random = (pool, count = '一') => hand({ pool, count: parameter(count), random: true });
  const copy = fields => hand({ operation: 'copy-card', count: parameter('一'), ...fields });
  const discover = pool => ({ operation: 'discover-card', destination: 'HAND', capacity: 'current-hand-limit',
    pool, choices: 1, random: true, usesCurrentOptions: true });
  const at = (trigger, effect) => ({ ...effect, trigger });
  const finish = (effects, fields = {}) => ({
    triggers: [...new Set(effects.map(e => e.trigger))].map(event => ({ event, owner: 'self' })),
    effects: effects.map((e, sequence) => ({ ...e, sequence })),
    random: effects.some(e => e.random === true),
    requiredObservation: [...requiredObservation], semanticUnresolved: [], executionStatus: 'passive-trigger',
    ...fields,
  });
  const recur = (effect, start = effect, fields) => finish([at(ACQUIRE, effect), at(START, start)], fields);
  const countdown = (cadenceToken, remainingToken, event) => {
    const cadence = parameter(cadenceToken), remaining = parameter(remainingToken, { remaining: true });
    return { kind: 'turn-countdown', cadence, remaining, advancesOn: event, reset: 'on-payout' };
  };
  const slotCap = (limit, remaining, reset = START) => ({
    kind: reset === COMBAT ? 'combat-cap' : reset ? 'turn-cap' : 'match-cap',
    limit: parameter(limit), remaining: parameter(remaining, { remaining: true }), reset,
  });
  const first = event => ({ event, uses: 1, reset: START });
  const price = (operation, filter, fields = {}) => ({ operation, filter, currency: 'gold', ...fields });
  const upgradePrice = amount => price('reduce-tavern-upgrade-cost', { button: 'tavern-upgrade' }, { amount: parameter(amount) });
  const gold = amount => ({ operation: 'gain-gold', amount: parameter(amount) });
  const cap = amount => ({ operation: 'raise-gold-cap', amount: parameter(amount) });

  const fixedBoard = { ...MINION, owner: 'self', zone: 'BOARD' };
  const shop = { ...MINION, owner: 'tavern', zone: 'SHOP' };
  const pair = (attack, health) => ({ attack: parameter(attack, { remaining: true }), health: parameter(health, { remaining: true }) });
  const fixedSlot = token => {
    const slot = Number(token[1]) + 1;
    return { value: slots[slot - 1], slot, basis: 'fixed-printed-script-slot' };
  };
  const printedPair = (attack, health) => ({ attack: fixedSlot(attack), health: health ? fixedSlot(health) : parameter('0') });
  const addStats = (attack, health, targets, duration = 'permanent') => ({ operation: 'add-stats', ...pair(attack, health), targets, duration });
  const auraStats = (attack, health, targets, duration = 'while-source-equipped') => ({ operation: 'stat-aura', ...pair(attack, health), targets, duration });
  const amountGrowth = (amount, duration, fields = {}) => ({ operation: 'increase-trinket-stat-amount', amount, duration, ...fields });
  const offerCount = count => ({ operation: 'set-tavern-offer-count', count: parameter(count), scope: 'all-offer-card-types' });
  const standingBoard = /^你的(?:等级(\d+)或更低的)?随从拥有\+(\d+)\/\+(\d+)。$/.exec(text);
  if (standingBoard) return finish([at(AURA, auraStats(standingBoard[2], standingBoard[3], {
    ...fixedBoard, ...(standingBoard[1] == null ? {} : { maximumTier: Number(standingBoard[1]) }),
  }))]);
  const shopSize = /^酒馆中的随从拥有\+(\{[0-5]\})\/\+(\{[0-5]\})。酒馆中始终会有(\d+)张牌。$/.exec(text);
  if (shopSize) return finish([at(AURA, { operation: 'stat-aura', ...printedPair(shopSize[1], shopSize[2]),
    targets: shop, duration: 'while-source-equipped',
  }), at('tavern-offer-generation', offerCount(shopSize[3]))]);
  const rewardAndShopSize = /^获取一张([^。]+)。酒馆中始终会有(\d+)张牌。$/.exec(text);
  if (rewardAndShopSize) {
    const reward = named(rewardAndShopSize[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('tavern-offer-generation', offerCount(rewardAndShopSize[2]))]);
  }
  const sellShop = /^在本回合中，你每出售一个随从，酒馆中的随从拥有\+(\d+)\/\+(\d+)。$/.exec(text);
  if (sellShop) return finish([at(SALE, {
    ...auraStats(sellShop[1], sellShop[2], shop, 'current-owner-turn'), stacking: 'per-sold-minion',
  })]);
  const shopRefresh = /^在酒馆刷新后，在本回合中使酒馆中的随从获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (shopRefresh) {
    requiredObservation.add('current-source-linked-turn-total-and-new-shop');
    requiredObservation.add('purchase-retention-requires-client-entity');
    return finish([at(REFRESH, { operation: 'add-stats', ...printedPair(shopRefresh[1], shopRefresh[2]),
      targets: shop, duration: 'current-owner-turn', stacking: 'per-refresh',
    })]);
  }
  const bait = /^获取一张([^。]+)。酒馆中的恶魔饲料拥有\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (bait) {
    const reward = named(bait[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(AURA, auraStats(bait[2], bait[3], { ...shop, family: 'demon-feed' }))]);
  }
  const tap = /^在你使用一张元素牌后，使酒馆中的元素在本局对战中获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  const dagger = /^每当你施放一个酒馆法术，在本局对战中使酒馆中的随从获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (tap || dagger) {
    const [, attack, health] = tap ?? dagger;
    return finish([at(tap ? PLAY : CAST, { operation: tap ? 'persistent-shop-race-stats' : 'persistent-shop-stats', ...pair(attack, health),
      sourceFilter: tap ? { ...MINION, race: 'ELEMENTAL', from: 'HAND' } : SPELL,
      targets: tap ? { ...shop, race: 'ELEMENTAL' } : shop, duration: 'match', applications: 'current-and-subsequent-matching-offers',
    })]);
  }
  const hammer = /^你的随从拥有\+(\{[0-5]\})(?:\/\+(\{[0-5]\})|攻击力)。（在本局对战中你每弃掉一张牌都会提升！）$/.exec(text);
  if (hammer && ['BG36_MagicItem_403', 'BG36_MagicItem_403t'].includes(facts.identity?.cardId)) {
    return finish([at(AURA, auraStats(hammer[1], hammer[2] ?? '0', fixedBoard)),
      at('owner-card-discarded', amountGrowth(printedPair(hammer[1], hammer[2]), 'match'))]);
  }

  const shieldEnd = /^在每个回合结束时，使你具有圣盾的随从获得\+(\d+)攻击力。$/.exec(text);
  if (shieldEnd) return finish([at(END, addStats(shieldEnd[1], '0', { ...fixedBoard, keyword: 'DIVINE_SHIELD' }))]);
  const goldenEnd = /^在每个回合结束时，使你的金色随从获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (goldenEnd) return finish([at(END, addStats(goldenEnd[1], goldenEnd[2], { ...fixedBoard, golden: true }))]);
  const repeatGoldenEnd = /^在每个回合结束时，使你最左边的随从获得\+(\d+)\/\+(\d+)。每有一个友方金色随从，重复一次。$/.exec(text);
  if (repeatGoldenEnd) return finish([at(END, { ...addStats(repeatGoldenEnd[1], repeatGoldenEnd[2], { ...fixedBoard, position: 'leftmost' }),
    repeat: { base: 1, extraPer: { ...fixedBoard, golden: true } },
  })]);
  const undeadEnd = /^在每个回合结束时，你的亡灵在本局对战中拥有\+(\d+)攻击力（无论它们在哪）。$/.exec(text);
  if (undeadEnd) return finish([at(END, { operation: 'increase-global-race-stats', ...pair(undeadEnd[1], '0'),
    targets: { ...MINION, owner: 'self', zone: 'ANY', race: 'UNDEAD' }, duration: 'match',
  })]);
  if (text === '你的回合结束效果额外触发一次。') {
    return finish([at('owner-turn-end-effect', { operation: 'extra-trigger', count: parameter('一') })]);
  }
  const growEnd = /^在(?:你的|每个)回合结束时，使你(的随从|最左边的随从|最左边的两个随从)获得\+(\{[0-5]\})\/\+(\{[0-5]\})。(.+)$/.exec(text);
  if (growEnd) {
    const [, recipients, attack, health, growth] = growEnd;
    const current = addStats(attack, health, { ...fixedBoard,
      ...(recipients === '的随从' ? {} : { position: 'leftmost', count: recipients === '最左边的两个随从' ? 2 : 1 }),
    });
    if (growth === '（在每个回合开始时翻倍！）') {
      return finish([at(END, current), at(START, { operation: 'multiply-trinket-stat-amount', factor: 2, duration: 'match' })]);
    }
    if (growth === '（在本局对战中你每使用过一张金色随从牌都会提升！）' &&
      ['BG36_MagicItem_302', 'BG36_MagicItem_302t'].includes(facts.identity?.cardId)) {
      return finish([at(END, current), at(PLAY, amountGrowth(printedPair(attack, health), 'match', {
        sourceFilter: { ...MINION, golden: true, from: 'HAND' },
      }))]);
    }
    const battlecry = /^（在本(回合|局对战)中你每触发一个战吼都会提升！）$/.exec(growth);
    if (battlecry || growth === '在你施放一个法术后，提升此效果。') {
      return finish([at(END, current), at(battlecry ? 'battlecry-triggered' : CAST,
        amountGrowth(null, battlecry?.[1] === '回合' ? 'current-owner-turn' : 'match'))], {
        semanticUnresolved: ['improvement-increment-and-reset-require-current-event-source'],
      });
    }
  }
  const elementalStatGrant = /^你的能使随从获得属性值的元素额外使随从获得\+(\d+)\/\+(\d+)。$/.exec(text);
  if (elementalStatGrant) return finish([at('elemental-stat-grant', {
    operation: 'increase-minion-family-stat-grant', ...pair(elementalStatGrant[1], elementalStatGrant[2]),
    sourceFilter: { ...MINION, race: 'ELEMENTAL' }, targets: 'same-stat-grant-recipients', duration: 'while-source-equipped',
  })]);

  const directStats = /^(每当你对一个随从施放法术时，使其|在你施放一个酒馆法术后，使你的海盗|每当你施放一个酒馆法术，使你手牌和战队中最左边的随从|每当你施放一个酒馆法术，使你没有类型的所有随从|在你施放一个酒馆法术后，使你的神明)获得\+(\{[0-5]\}|\d+)\/\+(\{[0-5]\}|\d+)。$/.exec(text);
  if (directStats) {
    const [, sentence, attack, health] = directStats;
    if (sentence.includes('使其')) return finish([at(CAST, addStats(attack, health, { ...MINION, selector: 'spell-target' }))]);
    if (sentence.includes('最左边')) return finish(['HAND', 'BOARD'].map(zone => at(CAST, {
      ...addStats(attack, health, { ...fixedBoard, zone, position: 'leftmost', count: 1 }), sourceFilter: SPELL,
    })));
    if (sentence.endsWith('神明')) return finish([at(CAST, { operation: 'add-deity-stats', ...pair(attack, health),
      targets: { owner: 'self', selector: 'deity' }, sourceFilter: SPELL, duration: 'permanent',
    })]);
    const targets = sentence.endsWith('海盗') ? { ...fixedBoard, race: 'PIRATE' } : { ...fixedBoard, typeless: true };
    return finish([at(CAST, { ...addStats(attack, health, targets), sourceFilter: SPELL })]);
  }
  const ribbon = /^每当你施放一个法术，使你的随从永久获得\+(\{[0-5]\})\/\+(\{[0-5]\})。（战斗中改为\+(\{[0-5]\})\/\+(\{[0-5]\})！）$/.exec(text);
  if (ribbon) return finish([at(CAST, { ...addStats(ribbon[1], ribbon[2], fixedBoard), when: 'recruit' }),
    at(CAST, { ...addStats(ribbon[3], ribbon[4], fixedBoard), when: 'combat' })]);
  const coffin = /^每当你施放一个酒馆法术，你的亡灵在本局对战中拥有\+(\d+)攻击力（无论它们在哪）。$/.exec(text);
  if (coffin) return finish([at(CAST, { operation: 'increase-global-race-stats', ...pair(coffin[1], '0'), sourceFilter: SPELL,
    targets: { ...MINION, owner: 'self', zone: 'ANY', race: 'UNDEAD' }, duration: 'match',
  })]);
  const shields = /^获取一张([^。]+)。在你施放一个塑造法术的法术后，使你具有圣盾的随从获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  const scouts = /^获取一张([^。]+)。在你施放一个酒馆法术后，使你手牌和战队中的\1获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (shields || scouts) {
    const [, name, attack, health] = shields ?? scouts;
    const reward = named(name);
    if (reward) {
      const statEffects = shields ? [{ ...addStats(attack, health, { ...fixedBoard, keyword: 'DIVINE_SHIELD' }),
        sourceFilter: { cardType: 'SPELL', school: 'SPELLCRAFT' } }]
        : ['HAND', 'BOARD'].map(zone => ({ ...addStats(attack, health, { ...fixedBoard, zone, canonicalCardId: reward.cardId }), sourceFilter: SPELL }));
      return finish([at(ACQUIRE, exactReward(reward)), ...statEffects.map(effect => at(CAST, effect))]);
    }
  }
  const stormcoil = /^每当你施放塑造法术的法术时，施放([^。]+)。$/.exec(text);
  if (stormcoil) {
    const reward = named(stormcoil[1]);
    if (reward) return finish([at(CAST, { operation: 'cast-tavern-spell', ...reward,
      sourceFilter: { cardType: 'SPELL', school: 'SPELLCRAFT' }, count: parameter('一'), doesNotCreateHandCard: true,
    })]);
  }
  if (text === '在你对一个友方随从施放法术后，本饰品对另一个友方随从施放该法术。') {
    requiredObservation.add('current-spell-definition-target-scope-and-reflected-result');
    return finish([at(CAST, { operation: 'cast-same-spell', castOrigin: 'trinket',
      sourceTarget: fixedBoard, targets: { ...fixedBoard, exclude: 'original-spell-target', livingOnly: true },
      doesNotCreateHandCard: true, random: true,
    })]);
  }

  const castCounter = (thresholdToken, remainingToken, filter, reset = 'on-payout') => ({
    kind: 'cast-countdown', threshold: parameter(thresholdToken), remaining: parameter(remainingToken, { remaining: true }),
    advancesOn: CAST, filter, reset,
  });
  const castPayout = /^在你(对随从)?施放(\{[0-5]\})个法术后，(本饰品对你的所有随从各使用(一|两)张鲜血宝石|随机获取一张纳迦牌|获得(\d+)枚铸币)。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (castPayout) {
    const [, targeted, threshold, payout, gemCount, goldAmount, remaining] = castPayout;
    const filt = targeted ? { spellTarget: MINION } : { cardType: 'any-owner-spell' };
    const reward = gemCount ? { operation: 'play-blood-gems', countPerRecipient: parameter(gemCount), targets: fixedBoard }
      : goldAmount ? gold(goldAmount) : payout === '随机获取一张纳迦牌'
        ? random({ ...MINION, race: 'NAGA', maximumTier: 'current-owner-tavern-tier' }) : null;
    if (reward) return finish([at(CAST, { ...reward, when: 'countdown-due' })], { counter: castCounter(threshold, remaining, filt) });
  }
  const castReplace = /^在你(?:施放(\d+)个法术|从手牌中使用(\{[0-5]\})张鲜血宝石)后，随机用一个大型(纳迦|野猪人)饰品替换本饰品。（还剩(\{[0-5]\})[个张]！）$/.exec(text);
  if (castReplace) {
    const [, spells, gems, race, remaining] = castReplace;
    const filter = gems ? { family: 'blood-gem', from: 'HAND', physicalInputOnly: true } : { cardType: 'any-owner-spell' };
    requiredObservation.add('actual-source-trinket-replacement');
    return finish([at(CAST, { operation: 'replace-trinket', target: 'this-trinket', when: 'countdown-due',
      pool: { cardType: 'BATTLEGROUND_TRINKET', edition: 'greater', race: race === '纳迦' ? 'NAGA' : 'QUILBOAR' }, random: true,
    })], { counter: castCounter(gems ?? spells, remaining, filter, null) });
  }
  const forest = /^你的酒馆法术使随从额外获得\+(\{[0-5]\})\/\+(\{[0-5]\})。在你(从手牌)?施放(\d+|\{[0-5]\})个酒馆法术后，提升此效果。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (forest) {
    const [, attack, health, handOnly, threshold, remaining] = forest;
    return finish([at('tavern-spell-stat-grant', { operation: 'increase-spell-stat-grant', ...pair(attack, health),
      sourceFilter: SPELL, duration: 'while-source-equipped',
    }), at(CAST, { ...amountGrowth(null, 'match'), when: 'countdown-due' })], {
      counter: castCounter(threshold, remaining, handOnly ? { ...SPELL, from: 'HAND', physicalInputOnly: true } : SPELL, null),
      semanticUnresolved: ['spell-strength-increment-and-reset-value-unbound'],
    });
  }

  const growingSpellQuality = /^你的酒馆法术使随从额外获得\+(\{[0-5]\})\/\+(\{[0-5]\})。(在每个回合开始时，提升此效果。|在你对随从施放法术后，在本回合中提升此效果。|（每有一个不同的友方随从类型都会提升！）)$/.exec(text);
  if (growingSpellQuality) {
    const [, attack, health, condition] = growingSpellQuality;
    const aura = { operation: 'increase-spell-stat-grant', ...pair(attack, health), sourceFilter: SPELL,
      duration: 'while-source-equipped' };
    if (condition.startsWith('（')) {
      requiredObservation.add('current-source-amount-and-effective-friendly-minion-types');
      if(facts.identity?.cardId==='BG36_MagicItem_373')return finish([at('tavern-spell-stat-grant', { ...aura,
        scalesWith: 'maximum-distinct-effective-type-representatives', base: { attack: 1, health: 2 },
        perRepresentative: { attack: 1, health: 2 }, maximumTypesPerMinion: 1 })],
      { semanticUnresolved: ['all-type-and-dormant-warband-spell-quality-unobserved'] });
      return finish([at('tavern-spell-stat-grant', { ...aura, scalesWith: 'distinct-effective-friendly-minion-types' })],
        { semanticUnresolved: ['spell-quality-per-type-step-and-multitype-counting-unverified'] });
    }
    const atStart = condition.startsWith('在每个');
    const growth = amountGrowth(null, atStart ? 'match' : 'current-owner-turn', atStart ? {}
      : { sourceTarget: { ...MINION, selector: 'direct-spell-target' }, timing: 'after-cast' });
    return finish([at('tavern-spell-stat-grant', aura), at(atStart ? START : CAST, growth)],
      { semanticUnresolved: ['spell-quality-improvement-amount-unverified'] });
  }
  const spellAttackAura = /^(你的随从拥有\+(\{[0-5]\})攻击力。)（在本局对战中，你每施放(\d+)个法术都会提升！）@\1（施放(\{[0-5]\})\/\3个法术即可提升！）$/.exec(text);
  if (spellAttackAura) return finish([at(AURA, auraStats(spellAttackAura[2], '0', fixedBoard)),
    at(CAST, { ...amountGrowth(null, 'match'), when: 'countdown-due' })], {
    counter: { kind: 'spell-cast-progress-cycle', threshold: parameter(spellAttackAura[3]),
      progress: parameter(spellAttackAura[4], { remaining: true }), advancesOn: CAST },
    semanticUnresolved: ['spell-attack-aura-rollover-increment-and-reset-unverified'],
  });
  const elementalQuality = /^你的元素使随从额外获得\+(\{[0-5]\})\/\+(\{[0-5]\})。在你使用(\d+)张元素牌后，提升此效果。（还剩(\{[0-5]\})张！）$/.exec(text);
  if (elementalQuality) {
    const [, attack, health, threshold, remaining] = elementalQuality;
    const elemental = { ...MINION, race: 'ELEMENTAL' };
    return finish([at('elemental-stat-grant', { operation: 'increase-minion-family-stat-grant', ...pair(attack, health),
      sourceFilter: elemental, duration: 'while-source-equipped',
    }), at(PLAY, { ...amountGrowth(null, 'match'), when: 'countdown-due' })], {
      counter: { ...countdown(threshold, remaining, PLAY), kind: 'event-countdown', filter: { ...elemental, from: 'HAND' }, reset: null },
      semanticUnresolved: ['elemental-quality-increment-and-reset-unverified'],
    });
  }
  const discardQuality = /^在你弃掉(\{[0-5]\})张牌后，在本局对战中，你的酒馆法术使随从额外获得\+(\{[0-5]\})\/\+\2。（还剩(\{[0-5]\})张！）$/.exec(text);
  if (discardQuality) {
    const [, threshold, amount, remaining] = discardQuality;
    const discarded = 'owner-card-discarded';
    return finish([at(discarded, { operation: 'install-spell-stat-grant-modifier', when: 'countdown-due', modifier: {
      trigger: 'tavern-spell-stat-grant', ...pair(amount, amount), sourceFilter: SPELL, duration: 'match',
    } })], { counter: { ...countdown(threshold, remaining, discarded), kind: 'event-countdown', reset: null },
      semanticUnresolved: ['discard-quality-repeat-and-reset-unverified'],
    });
  }

  const globe = /^每两个回合，在回合开始时获得(\{[0-5]\})枚铸币并发现一个等级(\d+)的随从。（还剩(\{[0-5]\})回合！）$/.exec(text);
  if (globe) return finish([at(START, { ...gold(globe[1]), when: 'countdown-due' }),
    at(START, { ...discover({ ...MINION, tier: Number(globe[2]) }), when: 'countdown-due' })], {
    counter: countdown('两', globe[3], START), executionStatus: 'selection-requires-live-options',
  });
  const mapGold = /^(两回合后，获得(\d+)枚铸币。)（每局对战限一次）@\1（还剩(\{[0-5]\})回合！）$/.exec(text);
  if (mapGold) return finish([at(START, { ...gold(mapGold[2]), when: 'countdown-due' })], {
    counter: { ...countdown('两', mapGold[3], START), reset: null, payouts: 'once-per-match' },
  });
  const damageIncome = /^获得(\d+)枚铸币并受到(\d+)点伤害。在每个回合开始时，重复此效果（如果可行）。$/.exec(text);
  if (damageIncome) {
    const condition = 'owner-can-take-required-self-damage';
    const damage = { operation: 'deal-damage', targets: { owner: 'self', type: 'HERO' }, amount: parameter(damageIncome[2]) };
    requiredObservation.add('current-life-eligibility-and-resource-receipt');
    return finish([at(ACQUIRE, gold(damageIncome[1])), at(ACQUIRE, damage),
      at(START, { ...gold(damageIncome[1]), condition }), at(START, { ...damage, condition })], {
      semanticUnresolved: ['self-damage-and-gold-cap-settlement-order-unbound'],
    });
  }
  const typeIncome = /^在你的回合开始时，每有一个不同的友方随从类型，获得(\d+)枚铸币。$/.exec(text);
  if (typeIncome) return finish([at(START, { ...gold(typeIncome[1]), forEach: {
    ...fixedBoard, selection: 'maximum-distinct-effective-type-representatives', typelessExcluded: true, allTypesCountPerMinion: 1,
  } })]);
  const goldenIncome = /^每有一个友方金色随从，获得(\{[0-5]\})枚铸币。在你的回合开始时，重复此效果。$/.exec(text);
  if (goldenIncome) return recur({ ...gold(goldenIncome[1]), forEach: { ...fixedBoard, golden: true } });

  const cyclone = /^在每个回合结束时，获取一张([^。]+)并使其获得\+(\{[0-5]\})\/\+\2。（在本回合中你每出售一个随从都会提升！）$/.exec(text);
  if (cyclone) {
    const reward = named(cyclone[1]);
    if (reward) return finish([at(END, { ...exactReward(reward), stats: { operation: 'add', ...pair(cyclone[2], cyclone[2]) } }),
      at(SALE, amountGrowth(printedPair(cyclone[2], cyclone[2]), 'current-owner-turn'))]);
  }
  const blade = /^在你的回合结束时，获取一张(\{[0-5]\})\/(\{[0-5]\})的磁力卫星。（在本回合中你每施放一个酒馆法术都会提升！）$/.exec(text);
  if (blade) return finish([at(END, hand({ ...MINION, family: 'magnetic-satellite', count: parameter('一'),
    stats: { operation: 'set', ...pair(blade[1], blade[2]) },
  })), at(CAST, { ...amountGrowth(null, 'current-owner-turn'), sourceFilter: SPELL })], {
    semanticUnresolved: ['satellite-amount-increment-and-repeated-end-trigger-unbound'],
  });
  const endVenom = /^在每个回合结束时，随机使一个友方鱼人获得\+(\d+)\/\+(\d+)和烈毒。$/.exec(text);
  if (endVenom) return finish([at(END, { ...addStats(endVenom[1], endVenom[2], { ...fixedBoard, race: 'MURLOC', count: 1 }),
    operation: 'add-stats-and-keyword', keyword: 'VENOMOUS', random: true,
  })]);
  const chest = /^获取一张([^。]+)。如果你已有宝箱，改为使其提前(\{[0-5]\})回合打开。在每个回合开始时，重复此效果。$/.exec(text);
  if (chest) {
    const reward = named(chest[1]);
    if (reward) {
      const earn = { ...exactReward(reward), when: 'matching-chest-not-in-hand' };
      const accelerate = { operation: 'reduce-card-countdown', target: { cardId: reward.cardId, owner: 'self', zone: 'HAND' },
        amount: parameter(chest[2]), when: 'matching-chest-in-hand' };
      return finish([at(ACQUIRE, earn), at(ACQUIRE, accelerate), at(START, earn), at(START, accelerate)]);
    }
  }
  const blessing = /^获取一张([^。]+)。在每个回合开始时，再获取一张。你的\1还会影响手牌中的随从牌。$/.exec(text);
  if (blessing) {
    const reward = named(blessing[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(START, exactReward(reward)), at('spell-target-scope', {
      operation: 'extend-spell-recipients', cardId: reward.cardId, additionalTargets: { ...fixedBoard, zone: 'HAND' },
      keepsPrimarySpellRecipientFilter: true,
    })]);
  }
  const balladist = /^获取一张([^。]+)。在每个回合开始时，再获取一张。你的\1还会使随从获得攻击力。$/.exec(text);
  if (balladist && facts.identity?.cardId === 'BG30_MagicItem_987') {
    const reward = named(balladist[1]);
    if (reward) {
      const grant = { ...exactReward(reward), overflow: 'wait-for-hand-space' };
      requiredObservation.add('triggering-balladist-current-attack-and-health-script-slots');
      return finish([at(ACQUIRE, grant), at(START, grant), at(CRY, {
        operation: 'extend-stat-grant-axis', familyCardId: reward.cardId, axis: 'attack',
        amount: { source: 'triggering-minion-current-script-slot', slot: 1 },
        alongside: { axis: 'health', source: 'triggering-minion-current-script-slot', slot: 2 },
        target: 'same-battlecry-pirate-target', duration: 'while-source-equipped',
      })]);
    }
  }
  const chooseOneSupply = /^随机获取(一|\d+)张抉择牌。在每个回合开始时，再获取\1张。$/.exec(text);
  if (chooseOneSupply) return recur({ ...random({ keyword: 'CHOOSE_ONE' }, chooseOneSupply[1]), overflow: 'wait-for-hand-space' });
  const periodicGolden = /^随机使一个等级(\{[0-5]\})或以下的友方随从变为金色。在每个回合开始时，重复此效果。$/.exec(text);
  if (periodicGolden) return recur({ operation: 'make-golden', targets: { ...fixedBoard, golden: false, livingOnly: true, count: 1,
    maximumTier: parameter(periodicGolden[1]) }, random: true, duration: 'permanent',
  });
  const buildUndead = /^制造一个自定义的亡灵。每(\d+)个回合，在回合开始时，重复此效果。（还剩(\{[0-5]\})回合！）$/.exec(text);
  if (buildUndead) {
    const effect = { ...discover({ ...MINION, race: 'UNDEAD', customCombination: true }), operation: 'build-custom-minion',
      overflow: 'wait-for-hand-space' };
    return recur(effect, { ...effect, when: 'countdown-due' }, { counter: countdown(buildUndead[1], buildUndead[2], START),
      executionStatus: 'selection-requires-live-options', semanticUnresolved: ['custom-undead-stage-order-and-pools-unbound'],
    });
  }
  if (text === '转动尤格-萨隆的命运之轮。在每个回合开始时，再次转动。') {
    const effect = { operation: 'spin-wheel', wheel: 'yogg-saron-wheel-of-fate', random: true };
    return recur(effect, effect, { semanticUnresolved: ['current-wheel-outcome-rules-unbound'] });
  }
  if (text === '在每个回合开始时，获取你上一个对手的战队中等级最高的随从的一张原始版复制。') {
    requiredObservation.add('previous-opponent-warband-snapshot-and-tier');
    return finish([at(START, { ...copy({ source: 'highest-tier-minion-in-previous-opponents-warband', originalForm: true }),
      overflow: 'wait-for-hand-space',
    })], { semanticUnresolved: ['previous-opponent-warband-snapshot-stage-and-highest-tier-tie-unbound'] });
  }
  if (text === '偷取酒馆中等级最高的牌。在每个回合结束时，重复此效果。') {
    requiredObservation.add('current-shop-tiers-and-attributed-steal-arrival');
    const effect = { operation: 'steal-tavern-card', targets: { owner: 'tavern', zone: 'SHOP', position: 'highest-tier', count: 1 },
      destination: 'HAND', capacity: 'current-hand-limit' };
    return finish([at(ACQUIRE, effect), at(END, effect)], { semanticUnresolved: ['equal-tier-tavern-card-selection-unbound'] });
  }
  const relatedMinion = /^获取一张能使你获得一张([^。]+)的([^。]+)。在每个回合开始时，重复此效果。$/.exec(text);
  if (relatedMinion && facts.identity?.cardId === 'BG32_MagicItem_950') {
    const contract = named(relatedMinion[1]), minion = catalog.BG31_822;
    if (contract && minion.printed.name === relatedMinion[2]) return recur(exactReward({
      cardId: minion.identity.cardId, dbfId: minion.identity.dbfId, cardType: minion.printed.type,
    }));
  }
  const choiceReward = /^获取一张([^。]+)或([^。]+)。在每个回合开始时，重复此效果。$/.exec(text);
  if (choiceReward) {
    const families = { BG36_MagicItem_390: ['BG31_816', 'BG31_818'], BG35_MagicItem_309: ['BG35_140', 'BG35_141'] };
    const ids = families[facts.identity?.cardId];
    if (ids?.every((id, index) => catalog[id].printed.name === choiceReward[index + 1])) {
      const effect = hand({ ...MINION, pool: { cardIds: ids }, count: parameter('一'),
        arrivalMode: 'automatic', overflow: 'wait-for-hand-space',
      });
      return recur(effect, effect, { semanticUnresolved: ['dual-minion-reward-selection-method-unbound'] });
    }
  }
  if (text === '获取一张能使野猪人获得嘲讽，圣盾或复生的鲜血宝石。在每个回合开始时，重复此效果。') {
    const effect = hand({ cardType: 'SPELL', pool: { family: 'blood-gem', race: 'QUILBOAR', grantsOneOf: ['TAUNT', 'DIVINE_SHIELD', 'REBORN'],
      cardIds: ['BG20_GEM_Taunt', 'BG20_GEM_DivineShield', 'BG20_GEM_Reborn'],
    }, count: parameter('一'), overflow: 'wait-for-hand-space' });
    return recur(effect, effect, { semanticUnresolved: ['keyword-blood-gem-variant-selection-unbound'] });
  }
  const coinGift = /^获取两张([^。]+)。$/.exec(text);
  if (coinGift && facts.identity?.cardId === 'BG36_MagicItem_400') {
    const reward = named(coinGift[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward, '两'))]);
  }
  const tierDraw = /^(随机获取(三|\d+)张等级(\d+)的随从牌|获取六张不同的等级1的随从牌)。$/.exec(text);
  if (tierDraw) {
    const [, , count, tier] = tierDraw;
    return finish([at(ACQUIRE, { ...random({ ...MINION, tier: tier == null ? 1 : Number(tier) }, count ?? '6'),
      distinct: count == null, overflow: 'wait-for-hand-space',
    })]);
  }
  if (text === '获取等级1，2和3的随从牌各两张。') return finish([at(ACQUIRE, {
    ...random(MINION, '6'), groups: [1, 2, 3].map(tier => ({ tier, count: parameter('两') })), overflow: 'wait-for-hand-space',
  })]);
  const magneticSupply = /^获取(\{[0-5]\})张不同的任意等级的磁力机械牌。$/.exec(text);
  if (magneticSupply) return finish([at(ACQUIRE, { ...random({ ...MINION, race: 'MECH', keyword: 'MAGNETIC', tier: 'any-tavern-tier' },
    magneticSupply[1]), distinct: true, overflow: 'wait-for-hand-space',
  })]);
  const correspondingBuddy = /^获取一张你的英雄技能对应的(金色)?伙伴。$/.exec(text);
  if (correspondingBuddy) {
    requiredObservation.add('current-hero-power-and-associated-buddy-identity');
    return finish([at(ACQUIRE, hand({ ...MINION, family: 'buddy', count: parameter('一'),
      from: 'currently-used-hero-power-associated-buddy', golden: Boolean(correspondingBuddy[1]), overflow: 'wait-for-hand-space',
    }))], { semanticUnresolved: ['buddy-selection-with-multiple-or-replaced-hero-powers-unverified'] });
  }

  const sailor = /^(在你使用(\d+)张随从牌后，随机获取一张等级(\{[0-5]\})的酒馆法术牌)并提升此效果。（还剩(\{[0-5]\})张！）@\1。$/.exec(text);
  if (sailor) {
    const [, , threshold, tier, remaining] = sailor;
    const filter = { ...MINION, from: 'HAND' };
    return finish([at(PLAY, { ...random({ ...SPELL, tier: parameter(tier) }), when: 'countdown-due',
      tierFrom: 'source-value-before-improvement', overflow: 'wait-for-hand-space',
    }), at(PLAY, { operation: 'increase-trinket-reward-tier', when: 'countdown-due-and-improvement-branch', amount: null })], {
      counter: { ...countdown(threshold, remaining, PLAY), kind: 'event-countdown', filter },
      semanticUnresolved: ['sailor-exact-tier-increment-and-final-tier-unverified'],
    });
  }

  const paid = (threshold, remaining, reset) => ({ kind: 'gold-spend-countdown', threshold: parameter(threshold),
    remaining: parameter(remaining, { remaining: true }), advancesOn: SPEND, reset });
  const bookSpend = /^在你花掉(\{[0-5]\})枚铸币后，施放([^。]+)。（还剩(\{[0-5]\})枚！）$/.exec(text);
  if (bookSpend) {
    const spell = named(bookSpend[2]);
    if (spell) return finish([at(SPEND, { operation: 'cast-tavern-spell', ...spell,
      when: 'countdown-due', doesNotCreateHandCard: true,
    })], { counter: { ...paid(bookSpend[1], bookSpend[3], 'on-payout'), excess: 'carry-to-next-countdown' } });
  }
  const cannon = /^在你花掉(\{[0-5]\})枚铸币后，使你的海盗获得\+(\{[0-5]\})\/\+\2并提升此效果。（还剩(\{[0-5]\})枚！）$/.exec(text);
  if (cannon) return finish([at(SPEND, { ...addStats(cannon[2], cannon[2], { ...fixedBoard, race: 'PIRATE' }), when: 'countdown-due' }),
    at(SPEND, { ...amountGrowth(null, 'match'), when: 'countdown-due' })], {
    counter: paid(cannon[1], cannon[3], null), semanticUnresolved: ['spend-improvement-increment-reset-and-excess-unbound'],
  });
  const hook = /^在你花掉(\{[0-5]\})枚铸币后，随机用一个大型海盗饰品替换本饰品。（还剩(\{[0-5]\})枚！）$/.exec(text);
  if (hook) {
    requiredObservation.add('actual-source-trinket-replacement');
    return finish([at(SPEND, { operation: 'replace-trinket', target: 'this-trinket', when: 'countdown-due', random: true,
      pool: { cardType: 'BATTLEGROUND_TRINKET', edition: 'greater', race: 'PIRATE' },
    })], { counter: { ...paid(hook[1], hook[2], null), payouts: 'once-per-source', excess: 'discard-after-source-replacement' } });
  }
  const spendDouble = /^当你花掉(\d+)枚铸币时，你的随从的攻击力翻倍。（每局对战限两次）@当你花掉\1枚铸币时，你的随从的攻击力翻倍。（还剩(\{[0-5]\})枚！）$/.exec(text);
  if (spendDouble) return finish([at(SPEND, { operation: 'multiply-stats', axes: ['attack'], factor: 2,
    targets: fixedBoard, duration: 'permanent', when: 'countdown-due',
  })], { counter: { ...paid(spendDouble[1], spendDouble[2], null), maxPayouts: 2 },
    semanticUnresolved: ['spend-double-second-charge-and-overflow-unbound'],
  });
  const spendPirates = /^每当你花费铸币，使两个友方海盗获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (spendPirates) return finish([at(SPEND, addStats(spendPirates[1], spendPirates[2], {
    ...fixedBoard, race: 'PIRATE', count: 2,
  }))], { semanticUnresolved: ['spend-pirate-grant-per-event-versus-per-coin-and-recipient-selection-unbound'] });
  const attackIncome = /^每场战斗中，在(\d+)个友方海盗攻击后，下回合获得(\d+)枚铸币。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (attackIncome) {
    const event = 'friendly-minion-attacked', filter = { ...fixedBoard, race: 'PIRATE' };
    const counter = { ...countdown(attackIncome[1], attackIncome[3], event), kind: 'combat-event-countdown',
      filter, reset: COMBAT };
    return finish([at(event, { operation: 'schedule-gold', amount: parameter(attackIncome[2]),
      when: 'countdown-due', paysOn: START, sourceFilter: filter,
    })], { counter, semanticUnresolved: ['pirate-attack-repeat-and-combat-payout-limit-unbound'] });
  }
  const buyBuff = /^在你购买一张牌后，使两个随机友方随从获得\+(\d+)\/\+(\d+)。$/.exec(text);
  if (buyBuff) return finish([at(BUY, { ...addStats(buyBuff[1], buyBuff[2], { ...fixedBoard, count: 2 }), random: true })], {
    semanticUnresolved: ['purchase-buff-recipient-replacement-and-singleton-resolution-unbound'],
  });
  const alternates = /^在你购买一个随从后，获得(\{[0-5]\})枚铸币。（然后切换为酒馆法术！）@在你购买一个酒馆法术后，获得\1枚铸币。（然后切换为随从！）$/.exec(text);
  if (alternates) {
    requiredObservation.add('current-purchase-kind-from-rendered-branch');
    return finish([at(BUY, { ...gold(alternates[1]), sourceFilter: MINION, when: 'minion-branch', then: 'tavern-spell-branch' }),
      at(BUY, { ...gold(alternates[1]), sourceFilter: SPELL, when: 'tavern-spell-branch', then: 'minion-branch' })], {
      counter: { kind: 'alternating-purchase-category', switchesOn: 'successful-matching-purchase', reset: null },
    });
  }
  const taught = /^(在你购买一个酒馆法术后，获取一张(\d+)\/(\d+)的鱼人并教会它该法术。)（每回合(\{[0-5]\})次。）@\1（还剩(\{[0-5]\})次！）$/.exec(text);
  if (taught && facts.identity?.cardId === 'BG35_MagicItem_750') {
    const reward = linkedCard();
    if (reward) return finish([at(BUY, { ...exactReward({ cardId: reward.identity.cardId, dbfId: reward.identity.dbfId,
      cardType: reward.printed.type }), when: 'allowance-remaining', sourceFilter: SPELL,
    stats: { operation: 'set', ...pair(taught[2], taught[3]) }, teachesSpellFrom: 'just-purchased-spell',
    })], { counter: slotCap(taught[4], taught[5]) });
  }

  const saleCounter = (threshold, remaining) => ({ kind: 'sale-countdown', threshold: parameter(threshold),
    remaining: parameter(remaining, { remaining: true }), advancesOn: SALE, sourceFilter: MINION,
    reset: 'requires-client-observation',
  });
  const saleRacial = /^在你出售(\d+|\{[0-5]\})个随从后，随机获取一张(鱼人|元素)牌。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (saleRacial) {
    const race = saleRacial[2] === '鱼人' ? 'MURLOC' : 'ELEMENTAL';
    return finish([at(SALE, { ...random({ ...MINION, race }), when: 'countdown-due', overflow: 'wait-for-hand-space' })], {
      counter: saleCounter(saleRacial[1], saleRacial[3]), semanticUnresolved: ['sale-reward-generated-tier-limit-and-reset-unbound'],
    });
  }
  const saleLinked = /^获取一张([^。]+)。在你出售(\{[0-5]\})个随从后，重复此效果。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (saleLinked) {
    const reward = named(saleLinked[1]);
    if (reward) {
      const effect = { ...exactReward(reward), overflow: 'wait-for-hand-space' };
      return finish([at(ACQUIRE, effect), at(SALE, { ...effect, when: 'countdown-due' })], {
        counter: saleCounter(saleLinked[2], saleLinked[3]), semanticUnresolved: ['sale-reward-reset-timing-unbound'],
      });
    }
  }
  const saleGems = /^每回合中，你出售的第一个随从会对酒馆中等级最高的(\d+)个随从使用其鲜血宝石。$/.exec(text);
  if (saleGems) return finish([at(SALE, { operation: 'play-blood-gems', gemCountFrom: 'just-sold-minions-attached-blood-gems',
    targets: { ...shop, position: 'highest-tier', count: Number(saleGems[1]) }, allowance: first(SALE),
  })], { semanticUnresolved: ['last-slot-tier-tie-and-gem-application-shape-unbound'] });
  const dragonOnPlay = /^每当你使用一张牌时，使一条友方的龙获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (dragonOnPlay) return finish([at('card-played', { ...addStats(dragonOnPlay[1], dragonOnPlay[2], {
    ...fixedBoard, race: 'DRAGON', count: 1,
  }), physicalInputOnly: true, random: true })]);
  const shadow = /^获得(\d+)点护甲值。在你使用一张恶魔牌后，对你的英雄造成(\d+)点伤害。$/.exec(text);
  if (shadow) return finish([at(ACQUIRE, { operation: 'gain-armor', amount: parameter(shadow[1]) }), at(PLAY, {
    operation: 'deal-damage', amount: parameter(shadow[2]), targets: { owner: 'self', type: 'HERO' },
    sourceFilter: { ...MINION, from: 'HAND', race: 'DEMON' },
  })]);
  const wrench = /^在你使用一张磁力随从牌后，随机对一个友方机械施放([^。]+)。$/.exec(text);
  if (wrench) {
    const spell = named(wrench[1]);
    if (spell) return finish([at(PLAY, { operation: 'cast-tavern-spell', ...spell,
      sourceFilter: { ...MINION, from: 'HAND', keyword: 'MAGNETIC' }, targets: { ...fixedBoard, race: 'MECH', count: 1 },
      doesNotCreateHandCard: true, random: true,
    })]);
  }

  const flanks = { ...fixedBoard, position: 'leftmost-and-rightmost' };
  const skull = /^每当你触发一个战吼，使你最左边和最右边的随从获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (skull) return finish([at(CRY, addStats(skull[1], skull[2], { ...flanks, distinct: true }))]);
  if (text === '你的龙的战吼额外触发一次。') return finish([at(CRY, {
    operation: 'extra-trigger', count: parameter('一'), sourceFilter: { ...fixedBoard, race: 'DRAGON' },
  })]);
  const drum = /^每回合中，有一个战吼会额外触发两次。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (drum) {
    requiredObservation.add('current-other-battlecry-repeat-modifiers');
    return finish([at(CRY, { operation: 'extra-trigger', count: parameter('两'), when: 'allowance-remaining' })],
      { counter: slotCap('一', drum[1]) });
  }
  if (text === '你的英雄技能会触发两次。') return finish([at('hero-power-triggered', {
    operation: 'set-trigger-count', count: parameter('两'), sourceFilter: { cardType: 'HERO_POWER', owner: 'self' },
  })]);
  if (text === '在你的回合结束时，触发你最左边和最右边的随从的战吼。') return finish([at(END, {
    operation: 'trigger-battlecry', targets: flanks, skipWithoutBattlecry: true,
  })], { semanticUnresolved: ['end-turn-battlecry-singleton-and-flank-order-unbound'] });
  if (text === '在你的回合结束时，触发你最左边的两个亡语。') return finish([at(END, {
    operation: 'trigger-deathrattle', targets: { ...fixedBoard, position: 'leftmost', maximum: 2, keyword: 'DEATHRATTLE' },
  })], { semanticUnresolved: ['leftmost-deathrattle-counting-on-multi-effect-carriers-unbound'] });
  const accordion = /^在每个回合结束时，对你最左边和最右边的机械各磁力吸附一个([^。]+)。$/.exec(text);
  if (accordion) {
    const reward = named(accordion[1]);
    if (reward) return finish([at(END, { operation: 'magnetize', ...reward, targets: { ...flanks, race: 'MECH' }, copiesPerTarget: 1 })],
      { semanticUnresolved: ['magnetic-single-recipient-overlap-and-callback-order-unbound'] });
  }
  const sameBattlecry = /^获取一张([^。]+)。你的\1的效果还会以战吼形式触发。$/.exec(text);
  if (sameBattlecry && facts.identity?.cardId === 'BG32_MagicItem_804') {
    const reward = named(sameBattlecry[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(AURA, {
      operation: 'enable-effect-trigger', familyCardId: reward.cardId, sourceEffect: 'deathrattle', additionalTrigger: 'battlecry',
      duration: 'while-source-equipped',
    })]);
  }
  const macaw = /^获取一张([^。]+)。你的\1还会触发你的最左边的战吼。$/.exec(text);
  if (macaw && facts.identity?.cardId === 'BG32_MagicItem_803') {
    const reward = named(macaw[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('rally-triggered', {
      operation: 'trigger-battlecry', sourceFilter: { ...MINION, cardIds: [reward.cardId, 'TB_BaconUps_135'] },
      targets: { ...fixedBoard, position: 'leftmost', count: 1, keyword: 'BATTLECRY', exclude: 'rally-source' },
      timing: 'after-normal-deathrattle-attempt', repetitions: 'once-per-rally-iteration',
    })]);
  }

  const statue = /^在酒馆中的(\d+)个随从被吞食后，随机获取一张酒馆法术牌。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (statue) return finish([at(CONSUME, { ...random(SPELL), when: 'countdown-due' })], {
    counter: { kind: 'consume-countdown', threshold: parameter(statue[1]), remaining: parameter(statue[2], { remaining: true }),
      advancesOn: CONSUME, sourceFilter: shop, reset: 'on-payout' },
  });
  const claws = /^每当友方恶魔吞食随从，还会获得其额外关键词和\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (claws) return finish([at(CONSUME, { ...addStats(claws[1], claws[2], { ...fixedBoard, race: 'DEMON', selector: 'consuming-minion' }),
    operation: 'add-stats-and-copy-bonus-keywords', keywordsFrom: 'consumed-minion',
  })]);
  const highestMeal = /^获取(\d+)张([^。]+)。你的恶魔总会吞食酒馆中生命值最高的随从。$/.exec(text);
  if (highestMeal) {
    const reward = named(highestMeal[2]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward, highestMeal[1])), at('consume-target-selection', {
      operation: 'override-consume-target-selection', sourceFilter: { ...fixedBoard, race: 'DEMON' },
      targets: { ...shop, position: 'highest-health', count: 1 },
    })], { semanticUnresolved: ['equal-health-shop-consume-selection-priority-unbound'] });
  }
  if (text === '在你对酒馆中的随从施放法术后，随机使一个友方随从吞食该随从并获得其属性值。') return finish([at(CAST, {
    operation: 'consume-minion-for-stats', meal: { ...shop, selector: 'spell-target-after-resolution' },
    targets: { ...fixedBoard, count: 1 }, random: true,
  })]);
  if (text === '在你使用一张恶魔牌后，使另一个友方恶魔吞食酒馆中的一个随从并获得其属性值。') return finish([at(PLAY, {
    operation: 'consume-minion-for-stats', sourceFilter: { ...MINION, race: 'DEMON', from: 'HAND' },
    meal: shop, targets: { ...fixedBoard, race: 'DEMON', count: 1, exclude: 'just-played-minion' },
  })], { semanticUnresolved: ['demon-consume-recipient-and-meal-selection-unbound'] });

  const cube = /^免费从(\d+)个新的小型饰品中选择一个以替换本饰品。在每个回合开始时，重复此效果。$/.exec(text);
  if (cube && facts.identity?.cardId === 'BG30_MagicItem_703') {
    requiredObservation.add('current-source-bound-lesser-trinket-options-and-replaced-entity');
    const replacement = { operation: 'choose-trinket-replacement', offerCount: parameter(cube[1]), choices: 1, edition: 'lesser',
      target: 'same-equipped-trinket-entity', price: { currency: 'gold', amount: 0 }, usesCurrentOptions: true,
      activationCardId: 'BG30_MagicItem_703t', random: true,
    };
    return recur(replacement, { ...replacement, sourceCardId: 'BG30_MagicItem_703e', survivesReplacement: true },
      { executionStatus: 'selection-requires-live-options' });
  }
  const voucher = /^(2回合后，选择一个大型饰品并购买以替换本饰品。)（还剩2回合！）@\1（就在下回合！）$/.exec(text);
  if (voucher) {
    requiredObservation.add('actual-greater-trinket-options-price-and-replacement');
    return finish([at(START, { operation: 'purchase-replacement-trinket', edition: 'greater', target: 'this-trinket',
      when: 'countdown-due', usesCurrentOptions: true, priceFrom: 'current-client-option',
    })], { counter: { ...countdown('两', '{0}', START), reset: null }, executionStatus: 'selection-requires-live-options' });
  }
  const shopOpening = /^((小型|大型)饰品商店将于)(\{[0-5]\})回合后开启！@\1下回合开启！$/.exec(text);
  if (shopOpening) {
    const [, , edition, remaining] = shopOpening;
    return finish([at(START, { operation: 'offer-trinket-purchase', edition: edition === '小型' ? 'lesser' : 'greater',
      when: 'countdown-due', priceFrom: 'current-client-option', usesCurrentOptions: true,
    })], { counter: { kind: 'turn-countdown', remaining: parameter(remaining, { remaining: true }), advancesOn: START, reset: null },
      executionStatus: 'selection-requires-live-options',
    });
  }
  const chooseAndBuy = /^选择一个消耗（(\d+)）枚铸币或以下的(小型|大型)饰品并购买。将本饰品和你的英雄技能变形成为该饰品的复制。$/.exec(text);
  if (chooseAndBuy) {
    const [, maximumCost, edition] = chooseAndBuy;
    const choice = { operation: 'purchase-trinket', edition: edition === '小型' ? 'lesser' : 'greater',
      maximumCost: parameter(maximumCost), currency: 'gold', usesCurrentOptions: true, priceFrom: 'current-client-option' };
    return finish([at(ACQUIRE, choice), at('selected-trinket-purchase-completed', {
      operation: 'transform-to-trinket-copy', from: 'just-purchased-trinket', targets: ['this-trinket', 'owner-hero-power'],
      receipt: 'observe-each-replacement-on-its-own-original-entity',
    })], { executionStatus: 'selection-requires-live-options',
      semanticUnresolved: ['dual-copy-acquisition-callbacks-and-shared-counters-unbound'],
    });
  }
  if (text === '当你购买大型饰品时，本饰品变形成为它的复制。') {
    requiredObservation.add('current-purchased-trinket-and-in-place-replacement');
    const filter = { cardType: 'BATTLEGROUND_TRINKET', edition: 'greater' };
    return finish([at(BUY, { operation: 'transform-to-trinket-copy', from: 'just-purchased-trinket', target: 'this-trinket',
      sourceFilter: filter, preservesTargetEntity: true,
    }), at('trinket-transformed-in-place', { operation: 'run-acquisition-effects-of-transformed-trinket',
      rulesFrom: 'transformed-trinket-definition', effectSource: 'same-replaced-entity', usesCurrentOptions: true,
    })], { semanticUnresolved: ['trinket-copy-initialization-of-dynamic-runtime-state-unverified'] });
  }
  const triplePrize = /^获取一张([^。]+)。每当你即将获取三连奖励时，改为获取\1。$/.exec(text);
  if (triplePrize) {
    const reward = named(triplePrize[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('triple-reward-grant', {
      ...exactReward(reward), operation: 'replace-triple-reward', replaces: 'standard-triple-reward',
    })]);
  }
  const extraDiscovery = /^每回合中，在你前(\{[0-5]\})次发现卡牌时，额外获取一张复制。（还剩(\{[0-5]\})次！）$/.exec(text);
  if (extraDiscovery) return finish([at('discover-card-selected', copy({ source: 'just-selected-discovery-card', when: 'allowance-remaining' }))],
    { counter: slotCap(extraDiscovery[1], extraDiscovery[2]) });

  // Spellcraft sources create a specific held spell. Its printed primary is
  // attached to the generated card, never applied at the trinket's turn start.
  if (text.startsWith('塑造法术：')) {
    const frozen = catalog[facts.identity?.cardId], child = linkedCard('BACON_SPELLCRAFT_ID');
    if (frozen?.identity.dbfId !== facts.identity?.dbfId || text !== clean(frozen?.printed.templateText)) return null;
    if (child?.printed.type !== 'SPELL' || child.printed.rawTags?.SPELL_SCHOOL !== 10 || child.printed.cost !== 0) return null;
    const primary = text.slice('塑造法术：'.length);
    const target = { ...MINION, count: 1, usesCurrentOptions: true };
    const friendly = { ...target, ...fixedBoard };
    let applies, pending = [];
    const temp = /^直到下个回合，使一个随从获得\+(\d+)\/\+(\d+)。$/.exec(primary);
    const reborn = /^使一只野兽获得\+(\d+)\/\+(\d+)和复生。$/.exec(primary);
    const destroy = /^消灭一个友方亡灵以随机获取(一|\d+)张亡灵牌。$/.exec(primary);
    const roll = /^刷新酒馆，使其中变为战吼随从牌。这些牌的消耗为（(\d+)）。$/.exec(primary);
    const lock = /^选择一个友方随从，使其属性值翻倍，并将其锁入你的手牌(\d+)个回合。$/.exec(primary);
    if (temp) {
      applies = addStats(temp[1], temp[2], target, 'until-next-turn');
    } else if (reborn) {
      applies = { ...addStats(reborn[1], reborn[2], { ...friendly, race: 'BEAST' }, 'until-next-turn'),
        operation: 'add-stats-and-keyword', keyword: 'REBORN' };
    } else if (destroy) {
      const boundJailer = child.identity.cardId === 'BG35_MagicItem_733t';
      const pool = { ...MINION, race: 'UNDEAD', ...(boundJailer ? { maximumTier: 'current-owner-tavern-tier', golden: false } : {}) };
      applies = { operation: 'destroy-and-generate', targets: { ...friendly, race: 'UNDEAD' },
        reward: random(pool, destroy[1]), generatedAfter: 'friendly-destroy-and-callbacks',
        ...(boundJailer ? { destroyCount: 1, generationCountBasis: 'per-resolved-cast',
          availableHandSpaceFrom: 'after-consuming-spell-and-competing-death-arrivals',
        } : {}),
      };
      if (!boundJailer) pending = ['spellcraft-undead-reward-tier-limit-and-overflow-order-unbound'];
    } else if (roll) {
      applies = { operation: 'refresh-tavern', filter: { ...MINION, keyword: 'BATTLECRY' },
        generatedOfferPrice: { currency: 'gold', amount: Number(roll[1]) } };
    } else if (lock) {
      applies = { operation: 'double-and-lock-stats', targets: friendly, factor: 2, destination: 'HAND',
        lockedTurns: Number(lock[1]), preservesTargetIdentity: true, statsFrom: 'target-before-being-locked',
        statAttachmentCardId: 'BG35_MagicItem_838te', lockAttachmentCardId: 'BG35_MagicItem_838te_lock' };
      pending = ['spellcraft-doubled-stats-and-keyword-retention-through-hand-unbound'];
    } else if (primary === '选择一个随从，将其变形成为你另选的高一级的随从。') {
      applies = { operation: 'choose-and-transform-minion', targets: { ...target, zones: ['BOARD', 'SHOP'] },
        choice: { tierDifference: 1, usesCurrentOptions: true, sourceBound: true },
        receipt: { requiresSameEntity: true, usesObservedResultTierAndStats: true } };
      pending = ['spellcraft-transformation-tier-ceiling-and-retention-unbound'];
    } else if (primary === '选择一个友方随从，使其吞食酒馆中的一个随机随从，获得其属性值。') {
      applies = { operation: 'consume-minion-for-stats', targets: friendly, meal: shop, random: true };
    } else if (primary === '使一个鱼人随机获得一个额外关键词。') {
      applies = { operation: 'grant-random-bonus-keyword', targets: { ...target, race: 'MURLOC' }, count: 1, random: true,
        pool: _reqCurrentBonusKeywords().KEYS };
      pending = ['spellcraft-bonus-keyword-no-new-keyword-and-retention-unbound'];
    } else if (primary === '触发一个友方随从的亡语。') {
      applies = { operation: 'trigger-deathrattle', targets: { ...friendly, keyword: 'DEATHRATTLE' } };
    } else if (primary === '选择一个随从。在本回合中，在该随从在战斗之外获得属性值后，你的神明也会获得等量属性值。') {
      applies = { operation: 'share-gained-stats-with-deity', targets: target, recipient: { owner: 'self', selector: 'deity' },
        advancesOn: 'out-of-combat-target-stat-gain', factor: 1, duration: 'current-owner-turn' };
    }
    if (applies) return finish([at(START, exactReward({ cardId: child.identity.cardId, dbfId: child.identity.dbfId,
      cardType: 'SPELL', school: 'SPELLCRAFT', heldCast: { cost: { currency: 'gold', value: 0 }, ...applies },
    }))], { semanticUnresolved: pending });
  }
  const permanentSpellcraft = /^获取(一|\d+)张([^。]+)。你的\2的塑造法术永久有效。$/.exec(text);
  if (permanentSpellcraft) {
    const reward = named(permanentSpellcraft[2]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward, permanentSpellcraft[1])), at('spellcraft-effect-duration', {
      operation: 'set-spellcraft-effect-duration', producerFamily: reward.cardId, duration: 'permanent',
    })]);
  }
  const repeatSpellcraft = /^获取一张([^。]+)。每个回合中，你的前两个塑造法术的法术额外施放一次。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (repeatSpellcraft) {
    const reward = named(repeatSpellcraft[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(CAST, { operation: 'extra-cast',
      count: parameter('一'), sourceFilter: { cardType: 'SPELL', school: 'SPELLCRAFT' }, when: 'allowance-remaining',
    })], { counter: slotCap('两', repeatSpellcraft[2]) });
  }

  const discovery = (pool, fields = {}) => ({ ...discover(pool), ...fields });
  const choiceRule = effects => finish(effects, { executionStatus: 'selection-requires-live-options' });
  if (text === '你的抉择牌同时拥有两种效果。') {
    requiredObservation.add('current-choose-both-tag-and-source-effect-results');
    return finish([at('choose-one-card-resolved', { operation: 'apply-both-choice-effects',
      sourceFilter: { owner: 'self', keyword: 'CHOOSE_ONE' }, usesUnderlyingCardEffects: true,
    })]);
  }
  const candle = /^发现一张来自(小型|大型)时空扭曲的消耗为(\d+)的随从牌。$/.exec(text);
  if (candle && ['BG35_MagicItem_823', 'BG35_MagicItem_823t'].includes(facts.identity?.cardId)) {
    const lesser = candle[1] === '小型';
    return choiceRule([at(ACQUIRE, discovery({ ...MINION, timewarp: lesser ? 'lesser' : 'greater',
      tier: lesser ? 3 : 5, printedChronumCost: Number(candle[2]), requiresTimewarpedFlag: true,
    }))]);
  }
  const gift = /^发现一张具有黑暗之赐的(你多数随从的类型的)?(?:等级(\d+)的随从牌|(金色)随从)，?(该随从不会获取三连奖励)?。$/.exec(text);
  if (gift) {
    const [, majority, tier, golden, noTriple] = gift;
    if (majority) requiredObservation.add('current-owned-board-types-and-source-bound-gift-options');
    const rule = choiceRule([at(ACQUIRE, discovery({ ...MINION, ...(majority ? { race: 'current-friendly-majority-type' } : {}),
      ...(tier ? { tier: Number(tier) } : {}), ...(golden ? { golden: true } : {}),
    }, { modifier: 'dark-gift', settlement: 'selected-card-and-source-attributed-gift-attachment',
      ...(noTriple ? { awardsTripleReward: false } : {}),
    }))]);
    if (majority) rule.semanticUnresolved = ['dark-discovery-majority-tie-and-no-type-selection-unbound'];
    return rule;
  }
  const locked = /^发现一张等级(\d+)的(金色)?随从牌。将其锁入你的手牌(\{[0-5]\})回合。$/.exec(text);
  if (locked) return choiceRule([at(ACQUIRE, discovery({ ...MINION, tier: Number(locked[1]), ...(locked[2] ? { golden: true } : {}) })),
    at(ACQUIRE, { operation: 'lock-in-hand', target: 'selected-discover-result', duration: parameter(locked[3]),
      preservesSelectedCardIdentity: true })]);
  const hearth = /^发现(一|两)张(?:你当前等级|(等级\d+))的随从牌。将其属性值变为(\d+|\{[0-5]\})\/(\d+|\{[0-5]\})。$/.exec(text);
  if (hearth) return choiceRule([at(ACQUIRE, discovery({ ...MINION, tier: hearth[2] ? Number(hearth[2].slice(2)) : 'current-owner-tavern-tier' },
    { count: parameter(hearth[1]) })), at(ACQUIRE, { operation: 'set-stats', target: 'each-selected-discover-result', ...pair(hearth[3], hearth[4]) })]);
  const device = /^发现(一|\d+)张磁力机械牌。每当一个友方随从被磁力吸附时，使其获得\+(\d+)\/\+(\d+)。$/.exec(text);
  if (device) return choiceRule([at(ACQUIRE, discovery({ ...MINION, race: 'MECH', keyword: 'MAGNETIC' }, { count: parameter(device[1]) })),
    at('minion-magnetized', addStats(device[2], device[3], { ...fixedBoard, selector: 'attachment-recipient' }))]);
  const phylactery = /^发现一个亡语随从。每场战斗中你的第一个亡语额外触发一次。$/.exec(text);
  if (phylactery) return choiceRule([at(ACQUIRE, discovery({ ...MINION, keyword: 'DEATHRATTLE' })), at('deathrattle-triggered', {
    operation: 'extra-trigger', count: parameter('一'), allowance: { event: 'deathrattle-triggered', uses: 1, reset: 'combat-start' },
  })]);
  const secondPower = /^发现一项第二英雄技能。获得(\{[0-5]\})枚铸币。$/.exec(text);
  if (secondPower) return choiceRule([at(ACQUIRE, { operation: 'discover-hero-power', equips: 'second-hero-power-slot', usesCurrentOptions: true,
    pool: { cardType: 'HERO_POWER' }, choices: 1, random: true,
  }), at(ACQUIRE, gold(secondPower[1]))]);

  const combatStat = (attack, health, targets = fixedBoard) => addStats(attack, health, targets, 'combat');
  const combatKeyword = (keywords, targets, fields = {}) => ({ operation: 'grant-keywords', keywords, targets,
    duration: 'combat', ...fields });
  const spawn = fields => ({ operation: 'summon-minion', count: parameter('一'), destination: 'BOARD',
    capacity: 'combat-board-limit', duration: 'combat', ...fields });
  const multiply = (multiplier, targets, axes = ['attack', 'health']) => ({ operation: 'multiply-stats',
    factor: multiplier, axes, targets, amountFrom: 'current-combat-stats', duration: 'combat' });
  if (text.startsWith('战斗开始时：')) {
    const body = text.slice('战斗开始时：'.length);
    const medal = /^使你的随从获得\+(\d+)\/\+(\d+)。$/.exec(body);
    if (medal) return finish([at(COMBAT, combatStat(medal[1], medal[2]))]);
    if (body === '使你没有类型的随从的属性值变为三倍。') return finish([at(COMBAT,
      multiply(3, { ...fixedBoard, typeless: true }))]);
    if (body === '使你攻击力最低的两个随从的属性值翻倍。') return finish([at(COMBAT, {
      ...multiply(2, { ...fixedBoard, position: 'lowest-attack', maximum: 2, distinct: true, tieSelection: 'random' }),
      amountFrom: 'current-combat-max-stats', random: true,
    })]);
    if (body === '使你的每个随从获得等同于其攻击力的一半的生命值。') return finish([at(COMBAT, {
      ...combatStat('0', '0'), health: { source: 'recipient-current-attack', divisor: 2, rounding: 'ceil' },
    })]);
    if (body === '将你的龙的攻击力变为你战队中的最高值。') return finish([at(COMBAT, {
      operation: 'set-attack', targets: { ...fixedBoard, race: 'DRAGON' },
      amount: { source: 'friendly-board-highest-current-attack' }, duration: 'combat',
    })]);
    if (body === '你最左边的随从获得你手牌中生命值最高的随从牌的属性值。') return finish([at(COMBAT, {
      operation: 'add-current-stats', targets: { ...fixedBoard, position: 'leftmost' },
      donor: { ...fixedBoard, zone: 'HAND', position: 'highest-health', count: 1, pinnedTieSelection: 'first-hand-order',
        existingForecastTieSelection: 'lowest-attack' },
      duration: 'combat',
    })], { semanticUnresolved: ['highest-health-hand-donor-tie-client-rule-unverified'] });
    if (body === '使你的鱼人获得你手牌中攻击力最高的随从牌的攻击力。') return finish([at(COMBAT, {
      ...combatStat('0', '0', { ...fixedBoard, race: 'MURLOC' }), attack: { source: 'highest-current-hand-minion-attack' },
    })]);
    if (body === '使你最左边和最右边的随从获得圣盾。') return finish([at(COMBAT,
      combatKeyword(['DIVINE_SHIELD'], { ...flanks, distinct: true }))]);
    if (body === '使你最左边和最右边的亡灵获得复生。') return finish([at(COMBAT,
      combatKeyword(['REBORN'], { ...flanks, race: 'UNDEAD', distinct: true }))]);
    if (body === '使你最左边和最右边的纳迦的属性值翻倍。') return finish([at(COMBAT,
      multiply(2, { ...flanks, race: 'NAGA', distinct: true }))]);
    if (body === '使你的进击随从获得圣盾。') return finish([at(COMBAT,
      combatKeyword(['DIVINE_SHIELD'], { ...fixedBoard, keyword: 'RALLY' }))]);
    const pirateShield = /^随机使(\{[0-5]\})个友方海盗获得圣盾。$/.exec(body);
    if (pirateShield) return finish([at(COMBAT, combatKeyword(['DIVINE_SHIELD'], { ...fixedBoard, race: 'PIRATE',
      count: parameter(pirateShield[1]), distinct: true }, { random: true }))]);
    if (body === '使你等级最高的龙变为金色。') return finish([at(COMBAT, {
      operation: 'make-golden', targets: { ...fixedBoard, race: 'DRAGON', golden: false, position: 'highest-tier',
        count: 1, tieSelection: 'random' }, duration: 'combat', random: true,
    })]);
    const menagerie = /^使每个不同类型的各一个友方随从获得\+(\{[0-5]\})\/\+(\{[0-5]\})。永久提升此效果。$/.exec(body);
    if (menagerie) return finish([at(COMBAT, {
      ...combatStat(menagerie[1], menagerie[2], { ...fixedBoard, selection: 'maximum-distinct-effective-type-representatives',
        typelessExcluded: true, allTypesCountPerMinion: 1 }), random: true,
    }), at(COMBAT, { ...amountGrowth(pair('1', '1'), 'match'), when: 'friendly-board-nonempty' })]);
    const anemone = /^(使你的纳迦获得\+(\{[0-5]\})生命值。)（在本局对战中，你每施放(\d+)个法术都会提升！）@战斗开始时：\1（施放(\{[0-5]\})\/\3个法术即可提升！）$/.exec(body);
    if (anemone) return finish([at(COMBAT, combatStat('0', anemone[2], { ...fixedBoard, race: 'NAGA' })),
      at(CAST, { ...amountGrowth(pair('0', '1'), 'match'), when: 'cadence-reached' })], { counter: {
      kind: 'spell-cast-progress-cycle', threshold: parameter(anemone[3]), progress: parameter(anemone[4], { remaining: true }), advancesOn: CAST,
    } });
    const gemsAtStart = /^本饰品对你的所有随从各使用(\d+)张鲜血宝石。$/.exec(body);
    if (gemsAtStart) return finish([at(COMBAT, { operation: 'play-blood-gems', targets: fixedBoard,
      countPerRecipient: parameter(gemsAtStart[1]), amountFrom: 'current-owner-blood-gem-strength' })]);
    if (body === '触发所有友方亡语。') return finish([at(COMBAT, {
      operation: 'trigger-deathrattle', targets: { ...fixedBoard, keyword: 'DEATHRATTLE' }, destroysCarrier: false,
    })]);
    if (body === '召唤你最左边的随从的一个复制。') return finish([at(COMBAT, spawn({ source: 'current-leftmost-friendly-minion',
      copy: 'current-entity-with-auras-reapplied', position: 'next-to-leftmost-source' }))]);
    const goldFish = /^召唤一条金色的会复制亡语的([^。]+)。$/.exec(body);
    if (goldFish) {
      const reward = named(goldFish[1]);
      if (reward) return finish([at(COMBAT, spawn({ ...reward, golden: true, inherits: 'deathrattle-rule-of-linked-minion' }))]);
    }
    const automaton = /^当你有空位时，召唤一个([^。]+)。$/.exec(body);
    if (automaton) {
      const reward = named(automaton[1]);
      if (reward) return finish([at(COMBAT, { operation: 'arm-combat-summon', count: parameter('一') }),
        at('combat-board-slot-open', spawn({ ...reward, requiresArmedSummon: true }))]);
    }
    const assembly = /^为你的所有机械各磁力吸附一个([^。]+)。$/.exec(body);
    if (assembly) {
      const reward = named(assembly[1]);
      if (reward) return finish([at(COMBAT, { operation: 'magnetize', ...reward, targets: { ...fixedBoard, race: 'MECH' },
        copiesPerTarget: 1, duration: 'combat' })]);
    }
    if (body === '召唤并获取一个随机海盗，并使其立即发起攻击。') return finish([at(COMBAT, {
      operation: 'generate-and-summon-same-card', pool: { ...MINION, race: 'PIRATE', selector: 'combat-pirate-spawn-pool' },
      when: 'combat-board-slot-available', hand: { destination: 'HAND', capacity: 'current-hand-limit' },
      board: { destination: 'BOARD', duration: 'combat', attackImmediately: true }, count: parameter('一'), random: true,
    })]);
  }

  const startPortrait = /^获取一张([^。]+)。战斗开始时：(使你的\1获得(嘲讽和复生|复生)|使你的\1的生命值翻倍|触发你的\1的亡语|使你最左边的两只野兽获得圣盾)。$/.exec(text);
  if (startPortrait) {
    const [, name, action, keywords] = startPortrait;
    const stegodon = facts.identity?.cardId === 'BG35_MagicItem_702' && catalog.BG33_840.printed.name === name ? catalog.BG33_840 : null;
    const reward = named(name) ?? (stegodon ? { cardId: stegodon.identity.cardId, dbfId: stegodon.identity.dbfId, cardType: stegodon.printed.type } : null);
    if (reward) {
      const targets = { ...fixedBoard, canonicalCardId: catalog[reward.cardId].identity.canonicalId };
      const effect = keywords ? combatKeyword(keywords === '复生' ? ['REBORN'] : ['TAUNT', 'REBORN'], targets)
        : action.startsWith('触发') ? { operation: 'trigger-deathrattle', targets, destroysCarrier: false }
          : stegodon ? combatKeyword(['DIVINE_SHIELD'], { ...fixedBoard, race: 'BEAST', position: 'leftmost', maximum: 2 })
            : multiply(2, targets, ['health']);
      return finish([at(ACQUIRE, exactReward(reward)), at(COMBAT, effect)]);
    }
  }
  const firstStart = /^获取一张([^。]+)。每场战斗中，你的第一个战斗开始时效果额外触发一次。$/.exec(text);
  if (firstStart) {
    const reward = named(firstStart[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('combat-start-effect', {
      operation: 'extra-trigger', count: parameter('一'), allowance: { event: 'combat-start-effect', uses: 1, reset: COMBAT },
    })]);
  }
  if (text === '你的战斗开始时效果额外触发一次。') return finish([at('combat-start-effect', {
    operation: 'extra-trigger', count: parameter('一'),
  })]);
  const deathrattleGrant = (targets, effect, fields = {}) => ({ operation: 'grant-deathrattle', targets,
    effect: at('deathrattle-triggered', effect), duration: 'combat', ...fields });
  const deathGem = /^战斗开始时：使你的野猪人获得“亡语：获取(\d+)张鲜血宝石。”$/.exec(text);
  if (deathGem) return finish([at(COMBAT, deathrattleGrant({ ...fixedBoard, race: 'QUILBOAR' },
    hand({ cardType: 'SPELL', family: 'blood-gem', count: parameter(deathGem[1]) })))]);
  if (text === '战斗开始时：使你的纳迦获得“亡语：随机获取一张塑造法术的法术牌。”') {
    return finish([at(COMBAT, deathrattleGrant({ ...fixedBoard, race: 'NAGA' },
      random(RANDOM_POOLS.塑造法术的法术牌)))]);
  }
  const frostlings = /^战斗开始时：使(\d+)个友方元素获得“亡语：召唤一个([^”]+)”。$/.exec(text);
  if (frostlings) {
    const reward = named(frostlings[2]);
    if (reward) return finish([at(COMBAT, deathrattleGrant({ ...fixedBoard, race: 'ELEMENTAL', maximum: Number(frostlings[1]), distinct: true },
      spawn(reward), { random: true }))]);
  }
  const powder = /^战斗开始时：使(\{[0-5]\})个友方海盗获得“亡语：召唤一个1\/1的空中海盗，使其获得本随从的攻击力并使其立即发起攻击。”$/.exec(text);
  if (powder) return finish([at(COMBAT, deathrattleGrant({ ...fixedBoard, race: 'PIRATE', maximum: parameter(powder[1]), distinct: true },
    spawn({ cardId: 'BGS_061t', ...pair('1', '1'), bonusAttackFrom: 'deathrattle-carrier-current-attack', attackImmediately: true }),
    { random: true }))]);
  const golem = /^获取一张([^。]+)。战斗开始时：使你的随从获得“亡语：使你的随从永久获得\+(\{[0-5]\})\/\+(\{[0-5]\})。”$/.exec(text);
  if (golem) {
    const reward = named(golem[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(COMBAT, deathrattleGrant(fixedBoard,
      addStats(golem[2], golem[3], fixedBoard, 'permanent')))]);
  }

  const AVENGE = 'avenge', ATTACK = 'friendly-minion-attacked', SUMMON = 'friendly-minion-summoned';
  const REBORN = 'friendly-minion-reborn', DEATHRATTLE = 'deathrattle-triggered', SHIELD_LOST = 'friendly-divine-shield-lost';
  const gemQuality = (a, h, duration = 'match') => ({ operation: 'increase-blood-gem-strength', ...pair(a, h), duration });
  const spellQuality = (a, h, duration = 'match') => ({ operation: 'increase-tavern-spell-stat-grant', ...pair(a, h), duration });
  const advance = (threshold, event, fields = {}) => ({ kind: 'event-countdown', threshold: parameter(threshold),
    advancesOn: event, reset: 'on-payout', ...fields });
  const avenge = /^(发现一张战吼随从牌。)?复仇（(\d+|\{[0-5]\})）：(.+)$/.exec(text);
  if (avenge) {
    const [, initialChoice, threshold, payout] = avenge;
    const counter = advance(threshold, 'friendly-minion-died', { kind: 'avenge-countdown', startsAt: COMBAT });
    const statPayout = /^使你的随从(永久)?获得\+(\d+|\{[0-5]\})\/\+(\d+|\{[0-5]\})(并对其造成1点伤害)?。$/.exec(payout);
    const qualityPayout = /^(?:在本局对战中，你的(鲜血宝石)|你的(酒馆法术)在本局对战中)使随从额外获得\+(\d+|\{[0-5]\})(?:(攻击力|生命值)|\/\+(\d+|\{[0-5]\}))。$/.exec(payout);
    const beetle = /^召唤(一|两)只(\{[0-5]\})\/(\{[0-5]\})的甲虫，使其获得嘲讽。$/.exec(payout);
    if (statPayout) {
      const [, permanent, a, h, damage] = statPayout;
      return finish([at(AVENGE, addStats(a, h, fixedBoard, permanent ? 'permanent' : 'combat')),
        ...(damage ? [at(AVENGE, { operation: 'deal-damage', targets: fixedBoard, amount: parameter('1') })] : [])], { counter });
    }
    if (qualityPayout) {
      const [, gem, , amount, axis, health] = qualityPayout;
      return finish([at(AVENGE, (gem ? gemQuality : spellQuality)(axis === '生命值' ? '0' : amount, health ?? (axis === '生命值' ? amount : '0')))], { counter });
    }
    if (beetle) return finish([at(AVENGE, spawn({ family: 'beetle', count: parameter(beetle[1]),
      stats: { ...pair(beetle[2], beetle[3]), source: 'current-beetle-strength' }, keywords: ['TAUNT'],
    }))], { counter });
    if (payout === '随机获取一张磁力随从牌。') return finish([at(AVENGE, random({ ...MINION, keyword: 'MAGNETIC',
      maximumTier: 'current-owner-tavern-tier',
    }))], { counter });
    if (payout === '随机使一个友方亡灵获得复生。') return finish([at(AVENGE,
      combatKeyword(['REBORN'], { ...fixedBoard, race: 'UNDEAD', count: 1 }, { random: true }))], { counter });
    if (payout === '使另一条友方的龙获得你最右边的随从的攻击力。') return finish([at(AVENGE, {
      ...combatStat('0', '0', { ...fixedBoard, race: 'DRAGON', count: 1, exclude: 'current-rightmost-minion' }),
      attack: { source: 'current-rightmost-friendly-minion-attack' }, random: true,
    })], { counter });
    if (initialChoice && payout === '触发一个友方战吼。') return finish([at(ACQUIRE, discover({ ...MINION, keyword: 'BATTLECRY' })),
      at(AVENGE, { operation: 'trigger-battlecry', targets: { ...fixedBoard, keyword: 'BATTLECRY', count: 1 }, random: true })],
    { counter, executionStatus: 'selection-requires-live-options' });
  }

  const shieldCounter = /^(每当你召唤一个随从时，使其获得圣盾。|每当一条友方的龙攻击时，使其获得圣盾。)（每场战斗限(\{[0-5]\})次。）@\1（还剩(\{[0-5]\})次！）$/.exec(text);
  if (shieldCounter) {
    const summon = shieldCounter[1].startsWith('每当你召唤'), event = summon ? SUMMON : ATTACK;
    const target = { ...fixedBoard, selector: summon ? 'summoned-minion' : 'attacking-minion',
      ...(summon ? {} : { race: 'DRAGON' }), missingKeyword: 'DIVINE_SHIELD' };
    return finish([at(event, combatKeyword(['DIVINE_SHIELD'], target, { when: 'allowance-remaining' }))], {
      counter: { ...slotCap(shieldCounter[2], shieldCounter[3], COMBAT), consumedOn: 'shield-granted' },
    });
  }
  const shieldReward = /^(在一个友方随从失去圣盾后，随机获取一张酒馆法术牌。)（每场战斗限(\{[0-5]\})次。）@\1（还剩(\{[0-5]\})次！）$/.exec(text);
  if (shieldReward) return finish([at(SHIELD_LOST, { ...random(SPELL), when: 'allowance-remaining' })], {
    counter: slotCap(shieldReward[2], shieldReward[3], COMBAT),
  });
  const shieldRestore = /^(在一个友方机械失去圣盾后，使其获得圣盾。)（每场战斗限(\d+)次。）@\1（还剩(\{[0-5]\})次！）$/.exec(text);
  if (shieldRestore) return finish([at(SHIELD_LOST, combatKeyword(['DIVINE_SHIELD'], { ...fixedBoard, race: 'MECH',
    selector: 'shield-losing-minion' }, { when: 'allowance-remaining' }))], {
    counter: { ...slotCap(shieldRestore[2], shieldRestore[3], COMBAT), consumedOn: 'shield-granted' },
  });

  const rebornCopy = /^(在一个友方随从复生后，获取一张它的原始版复制。)（每场战斗限(\{[0-5]\})次。）@\1（还剩(\{[0-5]\})次！）$/.exec(text);
  if (rebornCopy) return finish([at(REBORN, copy({ source: 'just-reborn-friendly-minion', originalForm: true,
    when: 'allowance-remaining' }))], { counter: slotCap(rebornCopy[2], rebornCopy[3], COMBAT) });
  const rebornRestore = /^(在一个友方亡灵复生后，使其获得复生。)（每回合限(\{[0-5]\})次。）@\1（还剩(\{[0-5]\})次！）$/.exec(text);
  if (rebornRestore) return finish([at(REBORN, combatKeyword(['REBORN'], { ...fixedBoard, selector: 'just-reborn-friendly-minion',
    race: 'UNDEAD', missingKeyword: 'REBORN' }, { when: 'allowance-remaining' }))], {
    counter: { ...slotCap(rebornRestore[2], rebornRestore[3]), consumedOn: 'reborn-granted' },
  });
  const rebornStats = /^在一个友方随从复生后，使你的随从获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (rebornStats) return finish([at(REBORN, combatStat(rebornStats[1], rebornStats[2]))]);
  if (text === '在战斗中，在你召唤一只野兽后，使其攻击力翻倍。') return finish([at(SUMMON, {
    ...multiply(2, { ...fixedBoard, race: 'BEAST', selector: 'summoned-minion' }, ['attack']), phase: 'combat',
  })]);
  const mama = /^每当你召唤一只野兽，使其获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (mama) return finish([at(SUMMON, addStats(mama[1], mama[2], { ...fixedBoard, race: 'BEAST', selector: 'summoned-minion' }, 'current-phase'))]);
  const summonShield = /^获取一张([^。]+)。在战斗中，在你召唤一个鱼人后，使其获得圣盾。$/.exec(text);
  if (summonShield) {
    const reward = named(summonShield[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(SUMMON,
      combatKeyword(['DIVINE_SHIELD'], { ...fixedBoard, race: 'MURLOC', selector: 'summoned-minion' }, { phase: 'combat' }))]);
  }
  const beastCounter = /^在你召唤(\{[0-5]\})只野兽后，随机获取一张野兽牌。（还剩(\{[0-5]\})只！）$/.exec(text);
  if (beastCounter) return finish([at(SUMMON, { ...random({ ...MINION, race: 'BEAST', maximumTier: 'current-owner-tavern-tier' }),
    when: 'countdown-due',
  })], { counter: advance(beastCounter[1], SUMMON, { remaining: parameter(beastCounter[2], { remaining: true }),
    sourceFilter: { ...MINION, race: 'BEAST' } }) });
  const replacementOnCombat = /^(?:在(\{[0-5]\})个友方随从攻击|在你召唤(\{[0-5]\})个随从)后，随机用一个大型(?:的龙|亡灵)饰品替换本饰品。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (replacementOnCombat) {
    const [, attackThreshold, summonThreshold, remaining] = replacementOnCombat;
    const event = attackThreshold ? ATTACK : SUMMON;
    return finish([at(event, { operation: 'replace-trinket', target: 'this-trinket', when: 'countdown-due', random: true,
      pool: { cardType: 'BATTLEGROUND_TRINKET', edition: 'greater', race: attackThreshold ? 'DRAGON' : 'UNDEAD' },
    })], { counter: advance(attackThreshold ?? summonThreshold, event, {
      remaining: parameter(remaining, { remaining: true }), reset: null,
    }) });
  }

  const jar = /^每场战斗中，在一个友方野猪人攻击后，本饰品对你的所有野猪人各使用一张鲜血宝石。$/.exec(text);
  if (jar) return finish([at(ATTACK, { operation: 'play-blood-gems', countPerRecipient: parameter('一'),
    targets: { ...fixedBoard, race: 'QUILBOAR' }, allowance: { event: ATTACK, uses: 1, reset: COMBAT },
    sourceFilter: { ...MINION, race: 'QUILBOAR' },
  })]);
  const lion = /^获取一张([^。]+)。每当一只友方野兽攻击，使其获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (lion) {
    const reward = named(lion[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(ATTACK,
      combatStat(lion[2], lion[3], { ...fixedBoard, selector: 'attacking-minion', race: 'BEAST' }))]);
  }
  const sanctum = /^(?:在你触发一个亡语后|每当你触发一个亡语时)，使你最右边的随从永久获得\+(\d+|\{[0-5]\})\/\+(\d+|\{[0-5]\})。$/.exec(text);
  if (sanctum) return finish([at(DEATHRATTLE, { ...addStats(sanctum[1], sanctum[2], { ...fixedBoard, position: 'rightmost' }),
    positionFrom: 'board-at-deathrattle-callback', retentionVerifiedOn: 'observed-original-living-recipient',
  })], {
    semanticUnresolved: ['rightmost-during-death-retained-target-and-snapshot-unbound'],
  });
  const riderRetention = /^获取一张([^。]+)。你的\1的亡语使随从永久获得属性值。$/.exec(text);
  if (riderRetention && facts.identity?.cardId === 'BG36_MagicItem_362') {
    const reward = named(riderRetention[1]);
    if (reward) {
      requiredObservation.add('current-cyclist-stat-slots-and-retained-recipient-identities');
      return finish([at(ACQUIRE, exactReward(reward)), at(DEATHRATTLE, {
        operation: 'retain-deathrattle-stat-grant', sourceFilter: { ...MINION, cardIds: [reward.cardId, 'BG31_925_G'] },
        targets: { ...fixedBoard, race: 'NAGA', livingOnly: true },
        attack: { source: 'triggering-minion-current-script-slot', slot: 2 },
        health: { source: 'triggering-minion-current-script-slot', slot: 4 }, duration: 'permanent',
      })]);
    }
  }
  if (text === '你的最左边和最右边的龙可永久保留战斗阶段获得的额外关键词和属性值。') {
    requiredObservation.add('original-board-recipient-and-attributed-combat-buff');
    return finish([at('combat-buff-granted', { operation: 'retain-combat-stats-and-bonus-keywords',
      targets: { ...fixedBoard, race: 'DRAGON', position: 'leftmost-and-rightmost' }, duration: 'permanent',
      keywordPool: _reqCurrentBonusKeywords().KEYS,
    })], { semanticUnresolved: ['dragon-edge-set-and-retention-window-or-snapshot-unverified'] });
  }
  const pauldron = /^在你触发一个亡语后，直到下一场战斗，你的鲜血宝石使随从额外获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (pauldron) return finish([at(DEATHRATTLE, gemQuality(pauldron[1], pauldron[2], 'until-next-combat'))]);
  const pendant = /^在你触发一个亡语后，本饰品随机对(\{[0-5]\})个友方随从各使用一张永久的鲜血宝石。$/.exec(text);
  if (pendant) return finish([at(DEATHRATTLE, { operation: 'play-blood-gems', countPerRecipient: parameter('一'),
    targets: { ...fixedBoard, count: parameter(pendant[1]), distinct: true }, random: true, duration: 'permanent',
  })]);

  const DEATH = 'friendly-minion-died', RECRUIT_DAMAGE = 'owner-hero-damaged', ATTACH = 'minion-magnetized';
  if (text === '每当一个没有类型的友方随从死亡时，随机获取一张酒馆法术牌。') {
    return finish([at(DEATH, { ...random(SPELL), sourceFilter: { ...fixedBoard, effectiveTypeCount: 0 }, overflow: 'wait-for-hand-space' })],
      { semanticUnresolved: ['typeless-death-spell-tier-pool-and-client-phase-unverified'] });
  }
  const inheritFirstDeath = /^每场战斗中，在友方随从第一次死亡时，使(一个|\d+个)随机友方随从获得其属性值。$/.exec(text);
  if (inheritFirstDeath) return finish([at(DEATH, { operation: 'add-stats', duration: 'combat',
    targets: { ...fixedBoard, count: parameter(inheritFirstDeath[1] === '一个' ? '一' : inheritFirstDeath[1].slice(0, -1)),
      livingOnly: true, distinct: true }, amountFrom: 'dead-minion-maximum-attack-and-health', random: true,
  })], { counter: { ...slotCap('一', '{0}', COMBAT), consumedOn: 'first-friendly-death-even-with-no-recipient' } });
  const afterBlockedSummon = /^每当你即将召唤随从且你的战队放不下时，使你的随从获得\+(\d+)攻击力。$/.exec(text);
  if (afterBlockedSummon) return finish([at('combat-summon-blocked-by-board-capacity', {
    ...combatStat(afterBlockedSummon[1], '0'), countBasis: 'each-blocked-summon',
  })]);
  const firstSummon = /^当你有空位时，召唤每场战斗中你召唤的第一个随从的(一个|\d+个)复制。$/.exec(text);
  const firstDeadMech = text === '当你有空位时，召唤每场战斗中你死亡的第一个机械的完全相同的复制。';
  if (firstSummon || firstDeadMech) {
    const token = firstSummon?.[1], count = parameter(token && token !== '一个' ? token.slice(0, -1) : '一');
    const event = firstDeadMech ? DEATH : SUMMON;
    const remember = { operation: 'remember-combat-minion-snapshot', take: 'first-per-combat',
      sourceFilter: { ...fixedBoard, ...(firstDeadMech ? { race: 'MECH' } : {}) } };
    return finish([at(event, remember), at('combat-board-slot-open', spawn({ count,
      from: 'remembered-combat-minion-copy', minimumFreeSlots: count, reapplyCurrentAuras: true,
      placement: firstDeadMech ? 'recorded-death-position-clamped-to-current-board' : 'rightmost',
    }))], { counter: { kind: 'combat-summon-once', reset: COMBAT, consumedOn: 'copy-summon-dispatched' },
      semanticUnresolved: count.value > 1 ? ['greater-lantern-sdk-count-default-one-without-client-binding'] : [],
    });
  }
  if (text === '在战斗中，在你召唤一个机械后，使一个友方机械获得圣盾。') {
    return finish([at(SUMMON, combatKeyword(['DIVINE_SHIELD'], { ...fixedBoard, race: 'MECH', count: 1 }, {
      sourceFilter: { ...fixedBoard, race: 'MECH' }, random: true,
    }))], { semanticUnresolved: ['mech-only-recipient-contradicts-sdk-unrestricted-shield-target'] });
  }
  const voidPendant = /^酒馆中的随从拥有\+(\{[0-5]\})\/\+\1。你的英雄在战斗之外每受到(\d+)次伤害后提升。（还剩(\{[0-5]\})次！）$/.exec(text);
  if (voidPendant) return finish([at(AURA, auraStats(voidPendant[1], voidPendant[1], shop)),
    at(RECRUIT_DAMAGE, { ...amountGrowth(null, 'match'), when: 'countdown-due', phase: 'outside-combat' })], {
    counter: { ...countdown(voidPendant[2], voidPendant[3], RECRUIT_DAMAGE), kind: 'event-countdown',
      filter: { actualDamage: true, phase: 'outside-combat' }, reset: null },
    semanticUnresolved: ['hero-damage-shop-aura-rollover-increment-and-reset-unverified'],
  });
  const deathResource = /^在(\{[0-5]\})个友方随从死亡后，随机获取一张(野兽|机械|亡灵)牌。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (deathResource) {
    const [, threshold, tribe, remaining] = deathResource;
    const beast = tribe === '野兽';
    const undead = tribe === '亡灵';
    const pool = beast ? { ...MINION, race: 'BEAST', selector: 'combat-beast-spawn-pool' }
      : { ...MINION, race: undead ? 'UNDEAD' : 'MECH', maximumTier: 'current-owner-tavern-tier' };
    return finish([at(DEATH, { ...random(pool), when: 'countdown-due', ...(undead ? { overflow: 'wait-for-hand-space' } : {}) })], {
      counter: advance(threshold, DEATH, { remaining: parameter(remaining, { remaining: true }),
        reset: beast ? 'rearm-on-next-qualifying-death' : 'on-payout' }),
      ...(undead ? { semanticUnresolved: ['death-countdown-carry-into-next-client-combat-unverified'] } : {}),
    });
  }
  const goose = /^获取一张([^。]+)。在你召唤(\d+)只银羽雏鹅后，获取一张([^。]+)。（还剩(\{[0-5]\})只！）$/.exec(text);
  if (goose) {
    const reward = named(goose[1]), egg = linkedCard('BACON_EVOLUTION_CARD_ID_2');
    if (reward && egg?.printed.name === goose[3]) {
      const filter = { ...fixedBoard, cardIds: ['BG29_801t'] };
      return finish([at(ACQUIRE, { ...exactReward(reward), overflow: 'wait-for-hand-space' }), at(SUMMON, {
        ...exactReward({ cardId: egg.identity.cardId, dbfId: egg.identity.dbfId, cardType: egg.printed.type }),
        when: 'countdown-due', sourceFilter: filter, overflow: 'wait-for-hand-space',
      })], { counter: advance(goose[2], SUMMON, { remaining: parameter(goose[4], { remaining: true }), filter, reset: null }),
        semanticUnresolved: ['goose-token-G-variant-eligibility-and-egg-countdown-reset-unverified'],
      });
    }
  }
  const tiger = /^每当一个友方随从受到伤害，使另一个友方随从永久获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (tiger) return finish([at('friendly-minion-damaged', { ...addStats(tiger[1], tiger[2], {
    ...fixedBoard, count: 1, livingOnly: true, exclude: 'damaged-minion',
  }), random: true })]);
  const driver = /^获取一张([^。]+)。每当你弃掉一张卡牌，本饰品对你的所有随从各使用一张鲜血宝石。$/.exec(text);
  if (driver) {
    const reward = named(driver[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('owner-card-discarded', {
      operation: 'play-blood-gems', countPerRecipient: parameter('一'), targets: { ...fixedBoard, livingOnly: true },
      amountFrom: 'current-owner-blood-gem-strength',
    })]);
  }
  if (text === '每当一个友方野猪人死亡，召唤一个属性值等同于其鲜血宝石加成的魔像。') return finish([at(DEATH, spawn({
    cardId: 'BG30_MagicItem_442t', sourceFilter: { ...MINION, race: 'QUILBOAR' }, timing: 'before-reborn',
    stats: { operation: 'set', source: 'dead-minion-blood-gem-attachment-total' }, when: 'positive-gem-attachment-total',
  }))]);
  const scrapsmith = /^获取一张([^。]+)。在一个友方嘲讽随从死亡后，对你的废料铁匠使用一张永久的鲜血宝石。$/.exec(text);
  if (scrapsmith) {
    const reward = named(scrapsmith[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(DEATH, { operation: 'play-blood-gems',
      countPerRecipient: parameter('一'), sourceFilter: { ...MINION, keyword: 'TAUNT' },
      targets: { ...fixedBoard, canonicalCardId: catalog[reward.cardId].identity.canonicalId, livingOnly: true }, duration: 'permanent',
    })]);
  }
  const eternal = /^获取一张金色([^。]+)。在一个友方亡灵死亡后，在本局对战中，你的\1拥有\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (eternal) {
    const reward = named(eternal[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(DEATH, { operation: 'increase-global-minion-family-stats',
      ...pair(eternal[2], eternal[3]), sourceFilter: { ...MINION, race: 'UNDEAD' },
      familyCardId: catalog[reward.cardId].identity.canonicalId, duration: 'match',
    })]);
  }
  const baitDeath = /^获取(\d+)张([^。]+)。每当一个鱼饵死亡，使你的野兽获得\+(\{[0-5]\})\/\+(\{[0-5]\})并提升此效果。$/.exec(text);
  if (baitDeath) {
    const reward = named(baitDeath[2]);
    if (reward) {
      const sourceFilter = { ...MINION, canonicalCardId: 'BG36_205' };
      const stats = addStats(baitDeath[3], baitDeath[4], { ...fixedBoard, race: 'BEAST' });
      const recruitFishbait = { ...sourceFilter, owner: 'tavern' };
      return finish([at(ACQUIRE, exactReward(reward, baitDeath[1])), at('minion-died', {
        ...stats, sourceFilter: recruitFishbait, phase: 'recruit',
      }), at('minion-died', { ...amountGrowth(pair('4', '4'), 'match'), sourceFilter: recruitFishbait, phase: 'recruit' }), at(DEATH, {
        ...stats, sourceFilter, phase: 'combat', duration: 'combat',
      })], {
        semanticUnresolved: ['other-bait-death-scopes-and-combat-current-amount-binding-unverified'],
      });
    }
  }
  const urn = /^你的亡灵拥有\+(\d+|\{[0-5]\})攻击力。$/.exec(text);
  if (urn && printed.rawTags?.AURA === 1) return finish([at(AURA,
    auraStats(urn[1], '0', { ...fixedBoard, race: 'UNDEAD' }))]);
  const kibble = /^每当一只友方野兽攻击时，使其获得\+(\{[0-5]\})攻击力并永久提升此效果。$/.exec(text);
  if (kibble) return finish([at(ATTACK, combatStat(kibble[1], '0', { ...fixedBoard, race: 'BEAST', selector: 'attacking-minion' })),
    at(ATTACK, { ...amountGrowth(printedPair(kibble[1]), 'match'), sourceFilter: { ...MINION, race: 'BEAST' } })]);
  const attackSword = /^每当一个友方随从攻击时，使其获得\+(\d+)攻击力。$/.exec(text);
  if (attackSword) return finish([at(ATTACK, combatStat(attackSword[1], '0', { ...fixedBoard, selector: 'attacking-minion' }))]);
  if (text === '在你的神明被唤醒后，使其获得复生。') return finish([at('deity-awakened',
    combatKeyword(['REBORN'], { ...fixedBoard, selector: 'just-awakened-owned-deity' }))]);
  if (text === '在本局对战中，使你的神明变为金色。') {
    requiredObservation.add('actual-player-deity-identity-and-golden-activation');
    return finish([at('deity-form-resolved', { operation: 'make-golden', targets: { owner: 'self', family: 'deity' },
      duration: 'match', formByCardId: { BGFYM_000: 'BGFYM_000_G', BGFYM_011: 'BGFYM_011_G' },
    })], { semanticUnresolved: ['golden-deity-awakening-counter-and-resource-stats-mapping-unverified'] });
  }
  const heroDamage = /^在你的英雄受到伤害后，在本回合中，你的酒馆法术使随从额外获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (heroDamage) return finish([at(RECRUIT_DAMAGE, spellQuality(heroDamage[1], heroDamage[2], 'current-owner-turn'))]);
  const coil = /^每当你磁力吸附一个随从时，使其获得\+(\{[0-5]\})\/\+(\{[0-5]\})并提升此效果。$/.exec(text);
  if (coil) return finish([at(ATTACH, { ...addStats(coil[1], coil[2], { ...MINION, selector: 'magnetic-donor' }),
    appliesThrough: 'same-magnetic-attachment', timing: 'before-merge',
  }), at(ATTACH, amountGrowth(null, 'match'))], { semanticUnresolved: ['magnetic-coil-next-amount-increment-unbound'] });
  const crowbar = /^每当你获取一张海盗牌，使你最左边的随从获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (crowbar) return finish([at('card-added-to-hand', { ...addStats(crowbar[1], crowbar[2], { ...fixedBoard, position: 'leftmost' }),
    sourceFilter: { ...MINION, zone: 'HAND', race: 'PIRATE' },
  })]);

  const bubble = /^(一旦你施放了(\{[0-5]\})个法术，你的酒馆法术使随从额外获得\+(\{[0-5]\})\/\+(\{[0-5]\})。)（还剩(\{[0-5]\})个！）@\1（已完成！）$/.exec(text);
  if (bubble) {
    requiredObservation.add('current-source-trigger-visual-and-spell-quality');
    return finish([at(CAST, { ...spellQuality(bubble[3], bubble[4]), when: 'first-countdown-completion', timing: 'before-triggering-spell-primary' })], {
      counter: { ...castCounter(bubble[2], bubble[5], { cardType: 'any-owner-spell' }, null), completedWhen: 'source-trigger-visual-disabled' },
    });
  }
  const tide = /^(获取一张([^。]+)。在战斗中，在你施放一个法术后，获取一张该法术的复制。)（每场战斗(\{[0-5]\})次。）@\1（还剩(\{[0-5]\})次！）$/.exec(text);
  if (tide) {
    const reward = named(tide[2]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(CAST,
      copy({ source: 'same-spell-cast', phase: 'combat', when: 'allowance-remaining' }))], { counter: slotCap(tide[3], tide[4], COMBAT) });
  }
  const beastAura = /^战斗开始时：在本场战斗中，你的野兽拥有\+(\{[0-5]\})\/\+(\{[0-5]\})。在你召唤一只野兽后，永久提升此效果。$/.exec(text);
  if (beastAura && facts.identity?.cardId === 'BG35_MagicItem_701') return finish([at(COMBAT, {
    ...auraStats(beastAura[1], beastAura[2], { ...fixedBoard, race: 'BEAST' }, 'combat'), amountSnapshotAt: COMBAT,
  }), at(SUMMON, { ...amountGrowth(pair('1', '1'), 'match'), sourceFilter: { ...fixedBoard, race: 'BEAST' },
    changes: 'future-combat-opening-source-amount',
  })]);

  if (text === '每场战斗中，在你最后一个随从死亡后，召唤你死亡的第一个恶魔，且其具有其最大属性值。') return finish([at(DEATH,
    spawn({ from: 'first-friendly-demon-dead-this-combat', stats: { operation: 'set', source: 'recorded-demon-max-attack-and-health' },
      when: 'friendly-board-empty-and-allowance-remaining', allowance: { event: DEATH, uses: 1, reset: COMBAT } }))]);
  const fermented = /^战斗开始时：消灭你最左边的(\d+)个随从。在你的最后一个随从死亡后，再次召唤消灭的随从。$/.exec(text);
  if (fermented) return finish([at(COMBAT, { operation: 'destroy-and-remember-minions', targets: { ...fixedBoard, position: 'leftmost',
    maximum: Number(fermented[1]) }, snapshot: 'current-minion-without-reapplied-auras',
  }), at(DEATH, { operation: 'summon-remembered-minions', from: 'own-opening-sacrifice', when: 'friendly-board-empty-before-death-callbacks',
    clearsRemembered: true, destination: 'BOARD', capacity: 'combat-board-limit', duration: 'combat',
  })]);
  const knit = /^战斗开始时：使你手牌中生命值最高的随从获得\+(\d+)\/\+(\d+)。当你有空位时，召唤该随从，其登场仅限本场战斗。$/.exec(text);
  if (knit) return finish([at(COMBAT, { ...addStats(knit[1], knit[2], { ...fixedBoard, zone: 'HAND', position: 'highest-health', count: 1 }),
    storesBuffedMinion: true,
  }), at('combat-board-slot-open', spawn({ from: 'same-selected-hand-minion' }))], {
    semanticUnresolved: ['highest-health-hand-lock-and-same-minion-combat-receipt-unbound'],
  });

  const plainGrant = /^获取一张([^。]+)。$/.exec(text);
  if (plainGrant) {
    const reward = named(plainGrant[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward))]);
  }
  const transformBoard = /^随机将你的所有随从变形成为等级(\d+)的随从。$/.exec(text);
  if (transformBoard) return finish([at(ACQUIRE, { operation: 'transform-minions', targets: fixedBoard,
    pool: { ...MINION, tier: Number(transformBoard[1]) }, random: true,
  })], { semanticUnresolved: ['whole-board-transformation-sampling-and-stat-retention-unverified'] });
  if (text === '获取{0}的一张复制。' && facts.identity?.cardId === 'BG32_MagicItem_906') {
    const reward = linkedCard();
    if (reward) return finish([at(ACQUIRE, { ...exactReward({ cardId: reward.identity.cardId, dbfId: reward.identity.dbfId,
      cardType: reward.printed.type }), overflow: 'wait-for-hand-space',
    })]);
  }
  const curatorsExhibit = /^获取一张金色([^。]+)和一张(\{[0-5]\})\/\2并具有烈毒的融合怪。$/.exec(text);
  if (curatorsExhibit && facts.identity?.cardId === 'BG32_MagicItem_807') {
    const reward = named(curatorsExhibit[1]);
    if (reward) return finish([at(ACQUIRE, { ...exactReward(reward), overflow: 'wait-for-hand-space' }),
      at(ACQUIRE, hand({ ...MINION, family: 'amalgam', count: parameter('一'), stats: { operation: 'set',
        ...pair(curatorsExhibit[2], curatorsExhibit[2]) }, keywords: ['VENOMOUS'], overflow: 'wait-for-hand-space' })),
    ], { semanticUnresolved: ['curator-second-amalgam-identity-and-arrival-order-unverified'] });
  }
  const shaker = /^获取一张([^。]+)。你的\1会额外获取一张法术牌的复制。$/.exec(text);
  if (shaker && facts.identity?.cardId === 'BG30_MagicItem_828') {
    const reward = named(shaker[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('spellcraft-copy-grant', {
      operation: 'increase-card-grant-count', familyCardId: reward.cardId, count: parameter('一'),
      source: 'same-spellcraft-spell-targeted-at-shaker', preservesBaseGrantAllowance: true,
      overflow: 'wait-for-hand-space',
    })]);
  }
  const czarina = /^获取一张([^。]+)。你的\1还会使随从获得生命值。$/.exec(text);
  if (czarina && facts.identity?.cardId === 'BG32_MagicItem_283') {
    const reward = named(czarina[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(CAST, {
      operation: 'extend-stat-grant-axis', familyCardId: reward.cardId, axis: 'health', sourceFilter: SPELL,
      targets: { ...fixedBoard, keyword: 'DIVINE_SHIELD' },
      amount: { source: 'triggering-minion-current-script-slot', slot: 1 },
    })]);
  }
  const vinespeaker = /^获取一张([^。]+)。你的\1还会提高你的鲜血宝石获得的生命值。$/.exec(text);
  if (vinespeaker && facts.identity?.cardId === 'BG35_MagicItem_433') {
    const reward = named(vinespeaker[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(DEATH, {
      operation: 'increase-blood-gem-strength', familyCardId: reward.cardId, sourceFilter: { ...fixedBoard, keyword: 'DEATHRATTLE' },
      health: { normal: 1, golden: 2, basis: 'triggering-minion-current-form' }, duration: 'match', stacksPerPortrait: false,
    })]);
  }
  const statRecipientPortrait = /^获取一张([^。]+)。(?:(?:每当你的\1触发其效果时，还会使其相邻的随从获得等量的属性值)|(?:你的\1还会使(其左边的随从|相邻的随从)获得属性值))。$/.exec(text);
  if (statRecipientPortrait) {
    const reward = named(statRecipientPortrait[1]);
    const positions = { BG35_MagicItem_156: { position: 'adjacent', parentTrigger: END },
      BG35_MagicItem_924: { position: 'immediately-left', parentTrigger: 'friendly-naga-card-played' },
      BG36_MagicItem_402: { position: 'adjacent', parentTrigger: CAST, sourceFilter: SPELL } };
    const rule = positions[facts.identity?.cardId];
    if (reward && rule) {
      const { position, ...parent } = rule;
      return finish([at(ACQUIRE, exactReward(reward)), at('minion-family-stat-grant', {
        operation: 'add-stat-grant-recipients', familyCardId: reward.cardId, ...parent,
        targets: { ...fixedBoard, relativeTo: 'triggering-minion', position }, amountFrom: 'same-source-primary-stat-grant',
      })]);
    }
  }
  if (text === '你只需2个复制即可将海盗变为金色。') return finish([at('golden-merge-eligibility', {
    operation: 'set-required-copy-count', targets: { ...MINION, race: 'PIRATE', golden: false, usesEffectiveRace: true },
    count: parameter('2'), sameBaseIdentity: true, expectedReward: 'triple-discover',
  })]);
  const portraitTypes = /^获取一张([^。，]+)(?:，将其属性值变为(\d+)\/(\d+))?。你的\1(视为龙|视为机械和元素|拥有全部随从类型)。$/.exec(text);
  if (portraitTypes) {
    const [, name, attack, health, changes] = portraitTypes, reward = named(name);
    const races = changes === '视为龙' ? ['DRAGON'] : changes === '视为机械和元素' ? ['MECH', 'ELEMENTAL'] : ['ALL'];
    if (reward) return finish([at(ACQUIRE, { ...exactReward(reward), ...(attack ? { stats: { operation: 'set', ...pair(attack, health) } } : {}) }),
      at(AURA, { operation: 'set-effective-minion-types', canonicalCardId: catalog[reward.cardId].identity.canonicalId,
        races, duration: 'while-source-equipped' })]);
  }
  const twoGrants = /^获取一张([^。]+)和一张([^。]+)。(.*)$/.exec(text);
  if (twoGrants && ['BG30_MagicItem_868', 'BG32_MagicItem_953'].includes(facts.identity?.cardId)) {
    const [, firstReward, secondReward, suffix] = twoGrants, first = named(firstReward);
    const other = catalog[facts.identity.cardId === 'BG30_MagicItem_868' ? 'BGS_004' : 'BG32_236'];
    if (first && other.printed.name === secondReward) {
      const second = { cardId: other.identity.cardId, dbfId: other.identity.dbfId, cardType: other.printed.type };
      const rewards = [at(ACQUIRE, exactReward(first)), at(ACQUIRE, exactReward(second))];
      if (suffix === '') return finish(rewards);
      if (suffix === '你的灵魂回溯者还会获得攻击力。') return finish([...rewards, at(RECRUIT_DAMAGE, {
        operation: 'extend-stat-grant-axis', familyCardId: first.cardId, axis: 'attack', target: 'triggering-minion',
        amount: { source: 'same-source-health-grant', normal: 2, golden: 4 }, timing: 'after-normal-rewind-and-health-grant',
      })]);
    }
  }
  const boombot = /^获取一张([^。]+)。你的\1的亡语额外造成(\d+)点伤害。$/.exec(text);
  if (boombot && facts.identity?.cardId === 'BG30_MagicItem_803') {
    const reward = named(boombot[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(DEATHRATTLE, {
      operation: 'increase-deathrattle-damage', sourceFilter: { ...MINION, cardIds: [reward.cardId, 'TB_BaconUps_028'] },
      amount: parameter(boombot[2]), appliesTo: 'each-damage-hit',
    })]);
  }
  const trickster = /^获取一张(\d+)\/(\d+)的([^。]+)。你的\3的亡语会以相邻随从为目标。$/.exec(text);
  if (trickster && facts.identity?.cardId === 'BG32_MagicItem_820') {
    const reward = named(trickster[3]);
    if (reward) return finish([at(ACQUIRE, { ...exactReward(reward), stats: { operation: 'set', ...pair(trickster[1], trickster[2]) } }),
      at(DEATHRATTLE, { operation: 'replace-deathrattle-targets', familyCardId: reward.cardId,
        targets: { ...fixedBoard, position: 'adjacent-to-deathrattle-source', maximum: 2 },
        amountFrom: { health: 'deathrattle-source-maximum-health' }, appliesTo: 'each-normal-or-golden-iteration',
      })]);
  }
  const skyPirates = /^获取一张([^。]+)。你的空中海盗拥有\+(\d+)攻击力。$/.exec(text);
  if (skyPirates && facts.identity?.cardId === 'BG30_MagicItem_921') {
    const reward = named(skyPirates[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(AURA,
      auraStats(skyPirates[2], '0', { ...fixedBoard, cardIds: ['BGS_061t', 'TB_BaconUps_141t'] }))],
    { semanticUnresolved: ['sky-pirate-aura-removal-sdk-uses-unrelated-card-and-amount'] });
  }
  const felblood = /^获取一张([^。]+)。你的\1和([^。]+)会使随从获得攻击力和生命值。$/.exec(text);
  if (felblood && facts.identity?.cardId === 'BG30_MagicItem_869') {
    const reward = named(felblood[1]);
    if (reward && catalog.BG29_877.printed.name === felblood[2]) return finish([at(ACQUIRE, exactReward(reward)),
      at(CRY, { operation: 'extend-stat-grant-axis', familyCardId: reward.cardId, axis: 'attack', targets: shop, duration: 'match' }),
      at(DEATHRATTLE, { operation: 'extend-stat-grant-axis', familyCardId: 'BG29_877', axis: 'health', targets: shop, duration: 'match' }),
    ], { semanticUnresolved: ['felblood-secondary-axis-amount-and-deathrattle-retention-unverified'] });
  }
  const mechSpring = /^获取一张(\d+)\/(\d+)的([^。]+)。每当酒馆刷新时，在其中添加一项战列巡航舰升级。$/.exec(text);
  if (mechSpring) {
    const reward = named(mechSpring[3]);
    if (reward) return finish([at(ACQUIRE, { ...exactReward(reward), stats: { operation: 'set', ...pair(mechSpring[1], mechSpring[2]) } }),
      at(REFRESH, { operation: 'add-tavern-offer', filter: { ...SPELL, family: 'battlecruiser-upgrade' }, count: parameter('一') })]);
  }
  const murlocDiscover = /^获取一张([^。]+)。在你发现随从后，随机获取一张酒馆法术牌。$/.exec(text);
  if (murlocDiscover) {
    const reward = named(murlocDiscover[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('discover-card-completed', {
      ...random(SPELL), sourceFilter: MINION,
    })]);
  }
  const radio = /^获取一张([^。，]+)，使其获得复生。$/.exec(text);
  if (radio) {
    const reward = named(radio[1]);
    if (reward) return finish([at(ACQUIRE, { ...exactReward(reward), keywords: ['REBORN'] })]);
  }
  const venom = /^获取一张([^。]+)。每当一个友方随从失去烈毒，该随从永久获得\+(\d+)\/\+(\d+)。$/.exec(text);
  if (venom) {
    const reward = named(venom[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('friendly-venomous-lost',
      addStats(venom[2], venom[3], { ...fixedBoard, selector: 'venomous-losing-minion' }))]);
  }
  const copyAfterDiscard = /^获取一张([^。]+)。在你弃掉一张法术牌后，获取一张\1。$/.exec(text);
  if (copyAfterDiscard) {
    const reward = named(copyAfterDiscard[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('owner-card-discarded', {
      ...exactReward(reward), sourceFilter: { cardTypes: ['SPELL', 'BATTLEGROUND_SPELL'] },
    })]);
  }
  const discardAbomination = /^在你弃掉一张法术牌后，随机获取一张畸变怪。$/.exec(text);
  if (discardAbomination) return finish([at('owner-card-discarded', { ...random({ ...MINION, race: 'ABERRATION' }),
    sourceFilter: { cardTypes: ['SPELL', 'BATTLEGROUND_SPELL'] },
  })], { semanticUnresolved: ['random-aberration-pool-tier-boundary-unverified'] });
  const discardDouble = /^每回合中，在你第一次弃掉随从牌后，获取一张该牌的具有双倍属性值的复制。（还剩(\{[0-5]\})张！）$/.exec(text);
  if (discardDouble) {
    const event = 'owner-card-discarded', filter = { ...MINION, from: 'HAND' };
    return finish([at(event, copy({ source: 'just-discarded-minion-card', sourceFilter: filter, when: 'allowance-remaining',
      stats: { operation: 'multiply', factor: 2, source: 'discarded-card-stats-at-discard' }, overflow: 'wait-for-hand-space',
    }))], { counter: { ...slotCap('一', discardDouble[1]), consumedOn: 'first-matching-minion-discard', filter },
      semanticUnresolved: ['discard-copy-attachment-retention-and-actual-hand-arrival-unverified'],
    });
  }
  const nextTurnEgg = /^获取一张金色的([^。]+)。它会在下回合孵化。$/.exec(text);
  if (nextTurnEgg) {
    const reward = named(nextTurnEgg[1]);
    if (reward) return finish([at(ACQUIRE, { ...exactReward(reward), incubation: { turns: 1, advancesOn: START, whileIn: 'HAND' } }),
      at(START, { operation: 'choose-and-transform-minion', from: reward.cardId, when: 'egg-ready',
        pool: { ...MINION, race: 'DRAGON', tier: 6, golden: true }, usesCurrentOptions: true })],
    { executionStatus: 'selection-requires-live-options' });
  }
  const chestPortrait = /^获取一张金色的([^。]+)。你的上锁宝箱提前(\{[0-5]\})回合打开。$/.exec(text);
  if (chestPortrait) {
    const reward = named(chestPortrait[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('locked-card-countdown-duration', {
      operation: 'reduce-card-countdown', target: { cardId: 'BG36_520t', owner: 'self', zone: 'HAND' }, amount: parameter(chestPortrait[2]),
    })], { semanticUnresolved: ['locked-chest-existing-and-future-countdown-application-unbound'] });
  }
  const extraGem = /^获取(\d+)张鲜血宝石。你的鲜血宝石使随从额外获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (extraGem) return finish([at(ACQUIRE, hand({ cardType: 'SPELL', family: 'blood-gem', cardId: 'BG20_GEM', count: parameter(extraGem[1]) })),
    at('blood-gem-stat-grant', gemQuality(extraGem[2], extraGem[3], 'while-source-equipped'))]);
  const gemPortrait = /^获取一张([^。]+)。从你手牌中使用的鲜血宝石使随从额外获得\+(\{[0-5]\})\/\+(\{[0-5]\})。$/.exec(text);
  if (gemPortrait) {
    const reward = named(gemPortrait[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at('blood-gem-stat-grant', {
      ...gemQuality(gemPortrait[2], gemPortrait[3], 'while-source-equipped'), sourceFilter: { family: 'blood-gem', from: 'HAND' },
    })]);
  }
  if (text === '从你手牌中使用的鲜血宝石还会使随从获得直到下回合的圣盾。') return finish([at('blood-gem-played', {
    operation: 'grant-keywords', keywords: ['DIVINE_SHIELD'], targets: { ...MINION, selector: 'blood-gem-target' },
    sourceFilter: { family: 'blood-gem', from: 'HAND' }, duration: 'until-next-turn',
  })]);
  if (text === '在你从手牌中使用一张鲜血宝石后，本饰品对你具有圣盾的随从各使用一张鲜血宝石。') {
    return finish([at('blood-gem-played', { operation: 'play-blood-gems', countPerRecipient: parameter('一'),
      sourceFilter: { family: 'blood-gem', from: 'HAND' }, targets: { ...fixedBoard, keyword: 'DIVINE_SHIELD' },
    })]);
  }
  const broadenGrant = /^获取一张([^。]+)。你的\1(还会使友方元素获得属性值|会对所有友方随从使用鲜血宝石|使随从额外获得\+(\{[0-5]\})\/\+(\{[0-5]\}))。$/.exec(text);
  if (broadenGrant) {
    const [, name, modification, attack, health] = broadenGrant, reward = named(name);
    if (reward) {
      const scope = modification.startsWith('还会') ? { operation: 'add-stat-grant-recipients', targets: { ...fixedBoard, race: 'ELEMENTAL' } }
        : modification.startsWith('会对') ? { operation: 'set-blood-gem-recipients', targets: fixedBoard }
          : { operation: 'increase-minion-family-stat-grant', ...pair(attack, health) };
      return finish([at(ACQUIRE, exactReward(reward)), at('minion-family-effect', { ...scope, familyCardId: reward.cardId })]);
    }
  }

  const freeSpell = /^每回合中你购买的前(\{[0-5]\})张酒馆法术牌免费。（还剩(\{[0-5]\})张！）$/.exec(text);
  const freeCry = /^每回合中，你购买的前两个战吼随从免费。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (freeSpell || freeCry) {
    const filter = freeSpell ? SPELL : { ...MINION, keyword: 'BATTLECRY' };
    const counter = freeSpell ? slotCap(freeSpell[1], freeSpell[2]) : slotCap('两', freeCry[1]);
    return finish([at(QUOTE, price('set-purchase-cost', filter, { amount: parameter('0'), when: 'allowance-remaining',
      consumedOn: 'successful-eligible-purchase' }))], { counter });
  }
  const health = /^每回合中，有一张(恶魔牌|酒馆法术牌)可用生命值购买，而非铸币。（还剩(\{[0-5]\})张！）$/.exec(text);
  if (health) {
    const filter = health[1] === '恶魔牌' ? { ...MINION, race: 'DEMON' } : SPELL;
    requiredObservation.add('current-health-priced-offer-and-price');
    return finish([at(QUOTE, price('replace-purchase-currency', filter, { currency: 'health', when: 'allowance-remaining',
      amountFrom: 'current-client-price', consumedOn: 'successful-eligible-purchase' }))], { counter: slotCap('一', health[2]) });
  }
  const eye = /^(你每购买四张牌，第四张牌会消耗生命值，而非铸币。)（还剩(\{[0-5]\})张！）@\1（已经就绪！）$/.exec(text);
  if (eye) {
    requiredObservation.add('current-health-priced-offer-and-price');
    const counter = { kind: 'purchase-cycle', threshold: 4, beforeReady: parameter(eye[2], { remaining: true }), reset: 'after-ready-purchase' };
    return finish([at(QUOTE, price('replace-purchase-currency', { cardType: 'any-tavern-card' }, { currency: 'health',
      amountFrom: 'current-client-price', when: 'next-purchase-ready' }))], { counter });
  }
  const dryland = /^每当酒馆刷新，酒馆额外提供一张酒馆法术牌。每回合你购买的第一张酒馆法术消耗的铸币减少（(\d+)）枚。$/.exec(text);
  if (dryland) return finish([
    at(REFRESH, { operation: 'add-tavern-offer', filter: SPELL, count: parameter('一') }),
    at(QUOTE, price('reduce-purchase-cost', SPELL, { amount: parameter(dryland[1]), allowance: first(BUY) })),
  ]);
  const magnet = /^磁力机械牌消耗的铸币为（(\d+)）枚。每当酒馆刷新时，总会额外提供一个磁力机械。$/.exec(text);
  if (magnet) {
    const filter = { ...MINION, race: 'MECH', keyword: 'MAGNETIC' };
    return finish([at(QUOTE, price('set-purchase-cost', filter, { amount: parameter(magnet[1]) })),
      at(REFRESH, { operation: 'add-tavern-offer', filter, count: parameter('一') })]);
  }
  const necklace = /^使随从获得属性值的酒馆法术消耗的铸币减少（(\d+)）枚。$/.exec(text);
  if (necklace) return finish([at(QUOTE, price('reduce-purchase-cost', { ...SPELL, grantsMinionStats: true },
    { amount: parameter(necklace[1]) }))]);
  const pirate = /^获取一张([^。]+)。每回合你购买的第一个海盗免费。$/.exec(text);
  if (pirate) {
    const reward = named(pirate[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(QUOTE, price('set-purchase-cost',
      { ...MINION, race: 'PIRATE' }, { amount: parameter('0'), allowance: first(BUY) }))]);
  }
  const ice = /^在你刷新后，升级酒馆所需的铸币减少（(\d+)）枚。$/.exec(text);
  if (ice) return finish([at(REFRESH, upgradePrice(ice[1]))]);
  if (text === '每当酒馆刷新时，会额外提供一个更高等级的随从。') {
    requiredObservation.add('current-owner-and-maximum-tavern-tiers');
    return finish([at(REFRESH, { operation: 'add-tavern-offer', count: parameter('一'), filter: { ...MINION,
      tier: { source: 'current-owner-tavern-tier', offset: 1 },
    }, when: 'owner-tavern-tier-below-current-cap' })]);
  }
  const lure = /^每当酒馆刷新时，总会额外提供(\d+)个(\{[0-5]\})。$/.exec(text);
  if (lure) return finish([at(REFRESH, { operation: 'add-tavern-offer', count: parameter(lure[1]),
    filter: { ...MINION, race: parameter(lure[2], { race: true }) },
  })], { semanticUnresolved: ['extra-tribe-offer-tier-and-empty-pool-fallback-unverified'] });
  const freeRefresh = amount => ({ operation: 'grant-free-refresh', count: parameter(amount), consumedOn: 'successful-free-refresh' });
  const goldenCompass = /^使你购买的下一个(\{[0-5]\})变为金色。获得(\d+)次免费的刷新。$/.exec(text);
  if (goldenCompass) {
    requiredObservation.add('current-golden-purchase-source-and-matching-race');
    return finish([at(ACQUIRE, freeRefresh(goldenCompass[2])), at(BUY, { operation: 'make-golden',
      targets: { ...MINION, selector: 'just-purchased-minion', race: parameter(goldenCompass[1], { race: true }), golden: false },
      allowance: { limit: 1, consumedOn: 'successful-matching-purchase' }, awardsTripleReward: false,
      stats: 'apply-printed-golden-delta-to-observed-current-stats',
    })]);
  }
  if (text === '每当一个友方进击随从攻击时，获得一次免费刷新。') return finish([at('friendly-minion-attacked', {
    ...freeRefresh('一'), sourceFilter: { ...fixedBoard, keyword: 'RALLY' },
  })]);
  if (text === '获得一次免费的刷新，其中会包含你的战队随从的原始版复制。') return finish([at(ACQUIRE, {
    ...freeRefresh('一'), futureOfferModifier: { operation: 'include-minion-copies', source: fixedBoard, originalForm: true },
  })], { semanticUnresolved: ['warband-copy-refresh-base-offer-and-slot-order-unverified'] });
  if (text === '每当你施放一个酒馆法术，在你的下一次刷新中添加一个恶魔饲料。') {
    requiredObservation.add('current-demon-feed-stock-and-resulting-offers');
    return finish([at(CAST, { operation: 'queue-tavern-offer', sourceFilter: SPELL,
      filter: { ...MINION, family: 'demon-feed' }, count: parameter('一'), deliveredOn: REFRESH,
    })]);
  }
  const cheese = /^酒馆中的随从拥有\+(\{[0-5]\})\/\+\1。你每刷新(\d+)次后提升。（还剩(\{[0-5]\})次！）$/.exec(text);
  if (cheese) {
    const step = facts.identity?.cardId === 'BG30_MagicItem_879t' ? pair('2', '2') : null;
    return finish([at(AURA, auraStats(cheese[1], cheese[1], shop)),
      at(REFRESH, { ...amountGrowth(step, 'match'), when: 'countdown-due' })], {
      counter: countdown(cheese[2], cheese[3], REFRESH),
      semanticUnresolved: step ? [] : ['lesser-cheese-wheel-rollover-increment-unverified'],
    });
  }
  const shopKeywords = /^在酒馆刷新后，使其中的鱼人获得\+(\d+)\/\+(\d+)和一个随机额外关键词。$/.exec(text);
  if (shopKeywords) {
    const targets = { ...shop, race: 'MURLOC' };
    return finish([at(REFRESH, addStats(shopKeywords[1], shopKeywords[2], targets)), at(REFRESH, {
      operation: 'grant-keywords', targets, pool: _reqCurrentBonusKeywords().KEYS, countPerRecipient: 1, random: true,
    })], { semanticUnresolved: ['shop-keyword-existing-keyword-and-per-offer-selection-unverified'] });
  }
  if (text === '在酒馆刷新后，使其中攻击力最低的随从获得其中攻击力最高的随从的属性值。') {
    return finish([at(REFRESH, { operation: 'add-stats', targets: { ...shop, position: 'lowest-attack', count: 1 },
      amountFrom: { ...shop, position: 'highest-attack', count: 1 }, allowSameEntity: true,
    })], { semanticUnresolved: ['shop-attack-tie-and-wounded-donor-health-unverified'] });
  }
  if (text === '在你刷新后，使酒馆中生命值最高的随从属性值翻倍。') return finish([at(REFRESH, {
    operation: 'multiply-stats', targets: { ...shop, position: 'highest-health', count: 1 }, factor: 2,
  })], { semanticUnresolved: ['shop-health-tie-and-wounded-multiplication-unverified'] });
  const guidingCandle = /^每个回合中，你的前两次刷新只会包含等级(\d+)的牌。（还剩(\{[0-5]\})次！）$/.exec(text);
  if (guidingCandle) {
    requiredObservation.add('current-eligible-refresh-and-resulting-shop-tier');
    return finish([at(REFRESH, { operation: 'restrict-tavern-offer-tier', tier: parameter(guidingCandle[1]),
      scope: 'all-offer-card-types', when: 'allowance-remaining', preservesRefreshPrice: true,
    })], { counter: { ...slotCap('两', guidingCandle[2]), consumedOn: 'successful-refresh' } });
  }
  const healthRefresh = /^在你刷新(\{[0-5]\})次后，酒馆中等级最高的随从改为消耗生命值，而非铸币。（还剩(\{[0-5]\})次！）$/.exec(text);
  if (healthRefresh) {
    requiredObservation.add('current-health-priced-offer-and-price');
    return finish([at(QUOTE, price('replace-purchase-currency', { ...MINION, selector: 'highest-tier-tavern-minion' }, {
      currency: 'health', amountFrom: 'current-client-price', when: 'countdown-due',
    }))], { counter: { ...countdown(healthRefresh[1], healthRefresh[2], REFRESH), reset: null },
      semanticUnresolved: ['highest-tier-tie-choice-and-refresh-price-reset-unbound'],
    });
  }
  const tierGold = /^当你升至等级(\{[0-5]\})时，获得(\{[0-5]\})枚铸币。$/.exec(text);
  if (tierGold) return finish([at('tavern-upgraded', { ...gold(tierGold[2]), newTier: parameter(tierGold[1]) })]);
  const goldThreshold = /^当你拥有(\{[0-5]\})枚铸币时，随机获取一张等级(\d+)的金色随从牌。（每局对战限一次）$/.exec(text);
  if (goldThreshold) {
    const event = 'owner-gold-threshold-met', minimumGold = parameter(goldThreshold[1]);
    requiredObservation.add('current-spendable-gold-and-hand-capacity');
    return finish([at(event, { ...random({ ...MINION, tier: Number(goldThreshold[2]), golden: true }), minimumGold })],
      { counter: { kind: 'gold-balance-threshold', minimumGold, limit: 1, reset: null } });
  }
  const destroyPortrait = /^获取一张([^。]+)。在战斗之外，(.+)$/.exec(text);
  if (destroyPortrait) {
    const [, name, clause] = destroyPortrait, reward = named(name);
    if (reward) {
      const onDestroy = effect => finish([at(ACQUIRE, exactReward(reward)), at('owner-destroyed-minion', {
        ...effect, phase: 'outside-combat',
      })]);
      const refund = /^每当你消灭一个随从，获得(\{[0-5]\})枚铸币。$/.exec(clause);
      if (refund) return onDestroy(gold(refund[1]));
      const buff = /^在你消灭一个随从后，使你的随从获得\+(\d+)\/\+(\d+)。$/.exec(clause);
      if (buff) return onDestroy(addStats(buff[1], buff[2], fixedBoard));
      const replacement = /^在你消灭一个([^。]+)后，获取一张它的原始版复制。$/.exec(clause);
      if (replacement?.[1] === name) return onDestroy({ ...exactReward(reward), originalForm: true,
        overflow: 'wait-for-hand-space', sourceFilter: { ...fixedBoard, canonicalCardId: reward.cardId },
      });
    }
  }
  const liquidate = /^移除你的所有随从。每移除一个随从，获得(\d+)枚铸币。$/.exec(text);
  if (liquidate) return finish([at(ACQUIRE, { operation: 'remove-minions', targets: fixedBoard }),
    at(ACQUIRE, { ...gold(liquidate[1]), per: 'minion-previously-removed-by-this-effect' })]);
  const randomOrb = /^随机获取一项(小型|大型)饰品(?:和(\{[0-5]\})枚铸币)?。$/.exec(text);
  if (randomOrb) {
    requiredObservation.add('actual-granted-trinket-identity');
    const edition = randomOrb[1] === '小型' ? 'lesser' : 'greater';
    return finish([at(ACQUIRE, { operation: 'grant-trinket', pool: { cardType: 'BATTLEGROUND_TRINKET', edition },
      count: parameter('一'), random: true,
    }), ...(randomOrb[2] ? [at(ACQUIRE, gold(randomOrb[2]))] : [])]);
  }
  const lesserOrb = /^获得(\{[0-5]\})枚铸币。你的下一件饰品为小型饰品。$/.exec(text);
  if (lesserOrb) return finish([at(ACQUIRE, gold(lesserOrb[1])), at('trinket-offer-generation', {
    operation: 'set-next-trinket-edition', edition: 'lesser', limit: 1,
  })]);
  const safetyBadge = /^施放(寒冰屏障)。获得(\{[0-5]\})枚铸币。$/.exec(text);
  if (safetyBadge) {
    const reward = named(safetyBadge[1]);
    if (reward) return finish([at(ACQUIRE, { operation: 'cast-spell', ...reward, doesNotCreateHandCard: true }),
      at(ACQUIRE, gold(safetyBadge[2]))]);
  }
  const cape = /^在每个回合结束时，你的铸币上限提高(\d+)枚。$/.exec(text);
  if (cape) return finish([at(END, cap(cape[1]))]);
  const capGain = /^获得(\d+)枚铸币。你的铸币上限提高(\d+)枚。$/.exec(text);
  if (capGain) return finish([at(ACQUIRE, gold(capGain[1])), at(ACQUIRE, cap(capGain[2]))]);
  const restricted = /^获得(\d+)枚铸币。酒馆中不会再提供等级(\d+)和等级(\d+)的牌。$/.exec(text);
  if (restricted) return finish([at(ACQUIRE, gold(restricted[1])), at('tavern-offer-generation',
    { operation: 'exclude-tavern-tiers', tiers: [Number(restricted[2]), Number(restricted[3])] })]);
  const clock = /^获得(\d+)枚铸币。在下个回合购买你的大型饰品，而非第(\d+)回合。$/.exec(text);
  if (clock) return finish([at(ACQUIRE, gold(clock[1])), at(START, {
    operation: 'offer-early-trinket-purchase', edition: 'greater', schedule: 'next-owner-turn', replacesRound: Number(clock[2]),
    usesCurrentOptions: true,
  })], { executionStatus: 'selection-requires-live-options' });
  if (text === '每个回合你的第一个法术会额外施放一次。') {
    return finish([at('spell-cast', { operation: 'extra-cast', count: parameter('一'), allowance: first('spell-cast') })]);
  }
  if (text === '每回合中，你使用的第一个随从获得圣盾。') {
    return finish([at('minion-played', { operation: 'grant-keyword', keyword: 'DIVINE_SHIELD', from: 'HAND',
      target: 'played-minion', allowance: first('minion-played') })]);
  }
  const chef = /^每个回合你可以额外使用一次英雄技能。在你使用英雄技能后，获得（(\d+)）枚铸币。$/.exec(text);
  if (chef) return finish([at('hero-power-usage-limit', { operation: 'increase-hero-power-uses', count: parameter('一'), reset: START }),
    at('hero-power-used', gold(chef[1]))]);
  const typewriter = /^(获取你购买的下(\{[0-5]\})个随从的各一张额外复制。)（还剩(\{[0-5]\})个！）@\1（已完成！）$/.exec(text);
  if (typewriter) return finish([at(BUY, copy({ source: 'just-purchased-minion', filter: MINION, when: 'allowance-remaining' }))],
    { counter: slotCap(typewriter[2], typewriter[3], null) });
  const plans = /^在你购买一个机械后，随机获取一张消耗为（(\d+)）或以上的酒馆法术牌。$/.exec(text);
  if (plans) return finish([at(BUY, { ...random({ ...SPELL, costAtLeast: Number(plans[1]) }), sourceFilter: { ...MINION, race: 'MECH' } })]);
  const prayer = /^在你购买(\d+)个战吼随从后，随机获取一张战吼随从牌。（还剩(\{[0-5]\})个！）$/.exec(text);
  if (prayer) {
    const sourceFilter = { ...MINION, keyword: 'BATTLECRY' };
    return finish([at(BUY, { ...random(sourceFilter), sourceFilter, when: 'countdown-due' })],
      { counter: { kind: 'purchase-cycle', threshold: Number(prayer[1]),
        remaining: parameter(prayer[2], { remaining: true }), reset: 'on-payout' } });
  }
  const battery = /^(在你购买随从后，获取一张具有该随从属性值的磁力卫星。)（每回合限两次。）@\1（还剩(\{[0-5]\})次）$/.exec(text);
  if (battery) return finish([at(BUY, hand({ family: 'magnetic-satellite', count: parameter('一'), sourceFilter: MINION,
    statsFrom: 'just-purchased-minion', when: 'allowance-remaining' }))], { counter: slotCap('两', battery[2]) });

  const period = /^(获取一张(.+?)|发现一个等级(\d+)的暗月奖品|制造一个自定义的亡灵|发现一个友方随从的原始版复制，该复制具有黑暗之赐)。每(\{[0-5]\}个|[一两三\d]+个?)回合，在回合开始时，重复此效果。（还剩(\{[0-5]\})回合！）$/.exec(text);
  if (period && printed.rawTags?.BACON_TRIGGER_UPBEAT === 1) {
    const cadence = period[4].replace(/个$/, ''), counter = countdown(cadence, period[5], START);
    const reward = period[2] && named(period[2]);
    const effect = reward ? exactReward(reward)
      : period[3] ? discover({ family: 'darkmoon-prize', tier: Number(period[3]) })
      : period[1].startsWith('制造') ? { operation: 'build-custom-undead', destination: 'HAND', usesCurrentOptions: true }
      : !period[2] ? { ...discover({ owner: 'self', zone: 'BOARD', cardType: 'MINION' }),
        operation: 'discover-original-copy', modifier: 'dark-gift' } : null;
    if (effect) {
      const fields = effect.usesCurrentOptions ? { executionStatus: 'selection-requires-live-options' } : {};
      if (effect.operation === 'build-custom-undead') fields.semanticUnresolved = ['custom-undead-stage-order-and-pools-unbound'];
      return recur(effect, { ...effect, when: 'countdown-due' }, { counter, ...fields });
    }
  }

  const recurring = /^(随机)?(获取|发现)(一|两|\d+|\{[0-5]\})张([^。]+)。在每个回合开始时，(?:再\2(一|两|\d+|\{[0-5]\})张|重复此效果)。$/.exec(text);
  if (recurring) {
    const [, isRandom, verb, initial, name, repeat = initial] = recurring;
    const reward = !isRandom && verb === '获取' && named(name);
    if (reward) return recur(exactReward(reward, initial), exactReward(reward, repeat));
    if (verb === '发现' && name === '酒馆法术牌') {
      const effect = count => ({ ...discover({ cardType: 'BATTLEGROUND_SPELL', family: 'tavern-spell' }), count: parameter(count) });
      return recur(effect(initial), effect(repeat), { executionStatus: 'selection-requires-live-options' });
    }
    if (verb === '获取' && isRandom && Object.hasOwn(RANDOM_POOLS, name)) {
      return recur(random(RANDOM_POOLS[name], initial), random(RANDOM_POOLS[name], repeat));
    }
    if (verb === '获取' && isRandom && name === '{0}牌') {
      const pool = { cardType: 'MINION', race: parameter('{0}', { race: true }) };
      return recur(random(pool, initial), random(pool, repeat));
    }
  }
  const midas = /^(每(\{[0-5]\})个回合，在回合结束时，获取一张([^。]+)。)（还剩(\{[0-5]\})回合！）@\1（就是这回合！）$/.exec(text);
  if (midas && printed.rawTags?.BACON_TRIGGER_UPBEAT === 1) {
    const reward = named(midas[3]);
    if (reward) return finish([at(END, { ...exactReward(reward), when: 'countdown-due' })],
      { counter: countdown(midas[2], midas[4], END) });
  }
  const conch = /^获取一张([^。]+)和随机(\{[0-5]\})张悬赏令。在每个回合开始时，再获取\2张悬赏令。$/.exec(text);
  if (conch) {
    const first = named(conch[1]);
    if (first) return finish([at(ACQUIRE, exactReward(first)), at(ACQUIRE, random(RANDOM_POOLS.悬赏令, conch[2])),
      at(START, random(RANDOM_POOLS.悬赏令, conch[2]))]);
  }

  const pocket = /^发现一张等级(\d+)的具有类型的随从牌。在每个回合开始时，再获取一张它的复制。$/.exec(text);
  if (pocket) return recur({ ...discover({ cardType: 'MINION', tier: Number(pocket[1]), requiresRace: true }),
    retainsSelectedIdentity: true }, copy({ source: 'initial-discovered-minion', identityRequiresInitialChoice: true }),
    { executionStatus: 'selection-requires-live-options' });
  const breeze = /^施放([^。，]+)(?:，触发(四)次)?。在每个回合开始时，再施放(一|两)次。$/.exec(text);
  if (breeze) {
    const spell = named(breeze[1]);
    if (spell) {
      const cast = count => ({ operation: 'cast-tavern-spell', ...spell, count: parameter(count),
        doesNotCreateHandCard: true });
      return recur(cast(breeze[2] === '四' ? '4' : '一'), cast(breeze[3]));
    }
  }
  const upgrade = /^升级酒馆所需的铸币减少（(\d+)）枚。在每个回合开始时，重复此效果。$/.exec(text);
  if (upgrade) return recur({ operation: 'reduce-tavern-upgrade-cost', currency: 'gold', amount: parameter(upgrade[1]) });
  if (text === '获取一个随机友方随从的一张原始版复制。在每个回合开始时，重复此效果。') {
    return recur(copy({ source: 'random-friendly-board-minion', originalForm: true, random: true }));
  }
  if (text === '在每个回合结束时，获取你控制的每个不同类型的随机随从牌各一张。') {
    return finish([at(END, random({ cardType: 'MINION', forEach: 'distinct-friendly-board-race' }))]);
  }
  if (text === '在每个回合开始时，获取你上一个对手的战队中等级最高的随从的一张原始版复制。') {
    return finish([at(START, copy({ source: 'highest-tier-last-opponent-board-minion', originalForm: true }))],
      { semanticUnresolved: ['equal-tier-opponent-minion-selection-unbound'] });
  }
  if (text === '偷取酒馆中等级最高的牌。在每个回合结束时，重复此效果。') {
    const effect = { operation: 'steal-tavern-card', from: 'SHOP', destination: 'HAND', selector: 'highest-tier',
      capacity: 'current-hand-limit', count: parameter('一') };
    return finish([at(ACQUIRE, effect), at(END, effect)],
      { semanticUnresolved: ['equal-tier-tavern-card-selection-unbound'] });
  }
  const orb = /^在你的回合结束时，获取你施放的上一个酒馆法术的(\{[0-5]\})张复制。$/.exec(text);
  if (orb) return finish([at(END, copy({ source: 'last-owner-cast-tavern-spell', count: parameter(orb[1]) }))]);
  if (text === '每有一个不同的友方随从类型，随机施放一个酒馆法术。在每个回合开始时，重复此效果。') {
    return recur({ operation: 'cast-tavern-spell', pool: { family: 'tavern-spell' },
      forEach: 'distinct-friendly-board-race', random: true, doesNotCreateHandCard: true });
  }
  const gems = /^在你的回合结束时，本饰品对每个类型的各一个友方随从使用(\{[0-5]\})张鲜血宝石。$/.exec(text);
  if (gems) return finish([at(END, { operation: 'play-blood-gems', countPerRecipient: parameter(gems[1]),
    targetSelector: 'one-friendly-minion-of-each-race' })]);
  const repeatCry = /^获取一张([^。]+)。在每个回合结束时，触发你的\1的战吼。$/.exec(text);
  if (repeatCry) {
    const reward = named(repeatCry[1]);
    if (reward) return finish([at(ACQUIRE, exactReward(reward)), at(END,
      { operation: 'trigger-battlecry', selector: 'owned-board-minion-family', familyCardId: reward.cardId })]);
  }
  const leftmostCast = /^在你的回合结束时，对你最左边的机械施放([^。]+)。$/.exec(text);
  if (leftmostCast) {
    const spell = named(leftmostCast[1]);
    if (spell) return finish([at(END, { operation: 'cast-tavern-spell', ...spell,
      selector: 'leftmost-friendly-mech', doesNotCreateHandCard: true })]);
  }
  if (text === '在你的回合结束时，触发所有友方进击效果。') {
    return finish([at(END, { operation: 'trigger-effect', effectFamily: 'rally', selector: 'all-friendly-rally-effects' })]);
  }
  const duos = DUOS_TRINKETS[facts.identity?.cardId];
  const fixed = catalog[facts.identity?.cardId];
  if (duos && fixed && facts.identity.dbfId === duos.dbfId && text === clean(duos.text) &&
      (printed.templateText ?? printed.text) === (fixed.printed.templateText ?? fixed.printed.text) &&
      fixed.printed.scriptSlots.every((value, index) => (slots[index] ?? null) === value)) {
    requiredObservation.add('current-duos-teammate-and-pass-receipt');
    return finish(duos.effects(at, first, upgradePrice, parameter), { ...(duos.fields ?? {}) });
  }
  return null;
}

module.exports = { turnTrinketRule };
