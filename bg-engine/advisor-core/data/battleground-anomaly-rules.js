'use strict';

const { records } = require('./card-catalog.json');

const OPEN = 'match-start';
const MATCH = 'match-rules-established';
const QUOTE = 'recruit-action-quoted';
const OFFER = 'tavern-offer-generated';
const START = 'turn-start';

const at = (trigger, operation, parameters = {}) => ({ trigger, operation, ...parameters });
const openingGold = amount => at(OPEN, 'set-starting-gold', { amount });
const openingTier = tier => at(OPEN, 'set-starting-tavern-tier', { tier });
const openingArmor = amount => at(OPEN, 'add-starting-armor', { amount });
const tiers = available => at(MATCH, 'set-available-tavern-tiers', { tiers: available });
const slots = count => at(OFFER, 'set-tavern-card-count', { count });
const quote = (actionKind, mode, amount) =>
  at(QUOTE, 'modify-recruit-quote', { actionKind, mode, amount });
const currentTierTriple = () => at('triple-reward-created', 'set-triple-reward-discover-pool', {
  cardType: 'MINION', tier: 'current-tavern-tier', rewardCount: 1,
});
const feature = (operation, fields) => at(MATCH, operation, fields);
const slotRef = (slot, printedDefault) => ({ slot, basis: 'current-script-slot', printedDefault });

const base = new Map([
  ['BG27_Anomaly_000', [openingGold(10)]],
  ['BG27_Anomaly_001', [openingTier(2)]],
  ['BG27_Anomaly_002', [
    at('turn-end', 'retain-unspent-gold-for-next-turn'),
    at(START, 'award-gold-carryover-bonus', { minimumRetained: 5, amount: 1 }),
  ]],
  ['BG27_Anomaly_005', [
    feature('disable-recruit-control', { actionKind: 'paid-upgrade' }),
    at('recruit-round-boundary', 'auto-upgrade-tavern', { cadence: 2, tierDelta: 1, until: 'highest-available-tier' }),
  ]],
  ['BG27_Anomaly_006', [
    at(OPEN, 'set-starting-hero-health', { amount: 5 }),
    openingGold(5),
    at('positive-hero-damage', 'cap-damage-per-instance', { maximum: 1 }),
  ]],
  ['BG27_Anomaly_100', [tiers([3, 4, 5, 6]), openingArmor(10)]],
  ['BG27_Anomaly_101', [tiers([1, 3, 5]), currentTierTriple()]],
  ['BG27_Anomaly_102', [tiers([2, 4, 6]), currentTierTriple()]],
  ['BG27_Anomaly_103', [
    feature('set-tavern-minion-tribe-scope', { scope: 'all-tribes-enabled-in-this-version' }),
    slots(7),
  ]],
  ['BG27_Anomaly_501', [
    openingTier(3), openingGold(9), at('opening-tavern-offer-generated', 'restrict-tavern-offer-tier', { tier: 3 }),
  ]],
  ['BG27_Anomaly_502', [at(START, 'set-hero-health', { amount: 12 })]],
  ['BG27_Anomaly_504', [feature('enable-tavern-tier', { tier: 7 }), openingArmor(10)]],
  ['BG27_Anomaly_505', [at(OFFER, 'grant-random-keyword', {
    targets: { zone: 'SHOP', cardType: 'MINION', count: 'each' }, countPerMinion: 1,
    keywords: ['TAUNT', 'WINDFURY', 'DIVINE_SHIELD', 'REBORN'], random: true,
  })]],
  ['BG27_Anomaly_555', [
    at('recruit-turn-guess-offered', 'offer-opponent-combat-guess', {
      offerCount: 2, choose: 1, source: 'next-opponent-previous-combat', requiresCurrentLegalOptions: true,
    }),
    at('opponent-combat-guess-confirmed-correct', 'generate-card', {
      cardName: '铸币', count: 1, destination: 'HAND', identity: 'from-source-linked-arrival',
    }),
  ]],
  ['BG27_Anomaly_556', [
    feature('exclude-tavern-tier', { tier: 1 }), quote('buy-minion', 'set', 'offered-minion-tier'),
  ]],
  ['BG27_Anomaly_721', [
    openingGold(1), quote('buy-minion', 'set', 1),
    at('minion-sold', 'set-minion-sale-proceeds', { amount: 0 }),
    quote('upgrade-tavern', 'discount', 2),
  ]],
  ['BG27_Anomaly_750', [slots(7)]],
  ['BG27_Anomaly_800', [tiers([1, 2, 3, 4])]],
  ['BG27_Anomaly_801', [
    feature('use-golden-minions', { targets: { cardType: 'MINION', count: 'all' } }),
    feature('disable-triple-reward'),
  ]],
  ['BG27_Anomaly_802', ['battlecry', 'deathrattle'].map(event => at(event, 'add-trigger-repeat', { additional: 1 }))],
  ['BG27_Anomaly_810', [feature('allow-buddies-in-tavern-pool')]],
  ['BG27_Anomaly_900', [
    quote('buy-minion', 'set', 2),
    feature('disable-recruit-control', { actionKind: 'manual-refresh' }),
    at('tavern-card-purchased', 'refresh-tavern', { purchaseCardType: 'any', origin: 'game' }),
  ]],
  ['BG27_Anomaly_Buddies', [feature('enable-buddy-system')]],
  ['BG31_Anomaly_101', [at('tavern-refreshed', 'add-tavern-spell-offer', { count: 1 })]],
  ['BG31_Anomaly_111', [at(OFFER, 'restrict-tavern-offer-tier', { tier: 'current-tavern-tier' })]],
  ['BG31_Anomaly_112', [feature('treat-typeless-minions-as-all-tribes')]],
  ['BG31_Anomaly_116', [
    at('tavern-refreshed', 'advance-refresh-count', { threshold: 2, currentCounter: { basis: 'current-script-slot', slot: 1, value: null } }),
    at('refresh-count-reached', 'schedule-gold', { amount: 1, dueIn: 1, currentSpendableGold: 0 }),
  ]],
  ['BG32_Anomaly_003', [at(START, 'set-trinket-purchase-schedule', { lesser: [5], greater: [8] })]],
  ['BG34_Anomaly_802', [at(START, 'set-timewarp-visit-schedule', { lesser: [], greater: [8, 9] })]],
  ['BG34_Anomaly_805', [at(START, 'add-timewarp-minions-to-tavern-pool', { lesser: 7, greater: 10 })]],
  ['BG27_Anomaly_559', [at(START, 'discover-golden-minion-on-round', { targetRound: 6, tier: 4, remaining: { slot: 1, basis: 'current-script-slot', printedDefault: 5 }, random: true })]],
  ['BG27_Anomaly_570', [at(START, 'discover-golden-minion-on-round', { targetRound: 7, tier: 5, remaining: { slot: 1, basis: 'current-script-slot', printedDefault: 6 }, random: true })]],
  ['BG27_Anomaly_571', [at(START, 'discover-golden-minion-on-round', { targetRound: 8, tier: 6, remaining: { slot: 1, basis: 'current-script-slot', printedDefault: 7 }, random: true })]],
  ['BG27_Anomaly_572', [at(START, 'discover-golden-minion-on-round', { targetRound: 5, tier: 3, remaining: { slot: 1, basis: 'current-script-slot', printedDefault: 4 }, random: true })]],
  ['BG27_Anomaly_573', [at(START, 'discover-golden-minion-on-round', { targetRound: 9, tier: 7, remaining: { slot: 1, basis: 'current-script-slot', printedDefault: 8 }, random: true })]],
  ['BG27_Anomaly_575', [
    at('combat-lethal-hero-damage', 'prevent-lethal-damage-once', { scope: 'once-per-match' }),
    at('lethal-damage-prevented', 'schedule-gold', { amount: 11, dueIn: 1, currentSpendableGold: 0 }),
  ]],
  ['BG27_Anomaly_577', [at(START, 'generate-periodic-card', { cardId: 'BG_EX1_564', cadence: 4, remaining: { slot: 1, basis: 'current-script-slot', printedDefault: 4 }, destination: 'HAND' })]],
  ['BG31_Anomaly_124', [at(START, 'generate-periodic-card', { cardId: 'BG31_Anomaly_124t4', cadence: 3, remaining: { slot: 1, basis: 'current-script-slot', printedDefault: 3 }, destination: 'HAND' })]],
  ['BG27_Anomaly_714', [
    at(OPEN, 'deal-damage-to-hero', { amount: 25 }),
    at('other-hero-died', 'restore-hero-health', { amount: 5 }),
  ]],
  ['BG27_Anomaly_723', [at(OPEN, 'discover-shared-minion-pool', { tier: 6, sharedOffers: true, random: true })]],
  ['BG27_Anomaly_726', [
    at('combat-start', 'grant-keyword', { targets: { owner: 'self', zone: 'BOARD', selector: 'leftmost', count: 1 }, keyword: 'DIVINE_SHIELD' }),
    at('combat-start', 'grant-keyword', { targets: { owner: 'self', zone: 'BOARD', selector: 'rightmost', count: 1 }, keyword: 'REBORN' }),
  ]],
  ['BG27_Anomaly_751', [at(OPEN, 'generate-card', { cardId: 'BG26_813t', count: 1, destination: 'HAND' })]],
  ['BG31_Anomaly_109', [at(START, 'discover-tavern-spell', { minimumRound: 3, count: 1, destination: 'HAND', random: true })]],
  ['BG31_Anomaly_120', [at(OPEN, 'summon-starting-minion', { cardId: 'BG24_715_G', form: 'golden', count: 1, destination: 'BOARD' })]],
  ['BG27_Anomaly_301', [feature('set-golden-merge-requirement', { copiesRequired: 2 }), feature('replace-triple-reward-with-card', { cardId: 'BG28_810' })]],
  ['BG27_Anomaly_718', [at('tavern-upgraded', 'refresh-tavern-with-majority-tribe')]],
  ['BG27_Anomaly_822', [at(OPEN, 'grant-second-hero-power', { cardId: 'BG24_HERO_100p' })]],
  ['BG31_Anomaly_106', [feature('set-all-heroes', { heroName: 'Marin' }), at(OPEN, 'grant-second-hero-power', { cardId: 'BG30_HERO_304p' })]],
  ['BG31_Anomaly_117', [feature('grant-second-button', { cardId: 'BG31_Anomaly_117t', usesPerTurn: 2 })]],
  ['BG32_Anomaly_001', [at(OPEN, 'grant-second-hero-power', { cardId: 'BG30_HERO_304p' })]],
  ['BG32_Anomaly_002', [at(OPEN, 'grant-second-hero-power', { heroPowerName: '神奇宝藏' })]],
  ['BG33_Anomaly_001', [at('tavern-upgraded', 'discount-next-buddy', { amount: 2 })]],
  ['BG33_Anomaly_003', [feature('modify-buddy-meter', { thirdPressForGolden: true, halfCost: true })]],
  ['BG33_Anomaly_005', [feature('set-buddy-tribe-scope', { races: 'ALL' })]],
  ['BG33_Anomaly_009', [feature('modify-buddy-meter', { costMultiplier: 1.5 }), at('card-bought', 'discount-buddy-button', { amount: 1 })]],
  ['BG34_Anomaly_800', [feature('modify-timewarp', { edition: 'greater', goldenOfferCount: { slot: 1, basis: 'current-script-slot', printedDefault: 5 }, disableTripleReward: true })]],
  ['BG34_Anomaly_800t', [feature('modify-timewarp', { edition: 'lesser', goldenOfferCount: { slot: 1, basis: 'current-script-slot', printedDefault: 5 }, disableTripleReward: true })]],
  ['BG34_Anomaly_801', [feature('add-chronum-per-timewarp', { amount: 1 })]],
  ['BG34_Anomaly_804', [feature('share-chronum-across-lesser-and-greater-timewarp', { totalTokens: 4 })]],
  ['BG35_Anomaly_004', [at(OPEN, 'grant-second-hero-power', { cardId: 'BG34_HERO_004p' })]],
  ['BG35_Anomaly_005', [at(OPEN, 'grant-second-hero-power', { cardId: 'BG34_HERO_000p' })]],
  ['BG35_Anomaly_007', [at(OPEN, 'grant-second-hero-power', { cardId: 'BG35_Anomaly_007t' })]],
  ['BG35_Anomaly_008', [at(OPEN, 'grant-second-hero-power', { cardId: 'BG35_Anomaly_008t' })]],
  ['BGDUO_Anomaly_003', [feature('grant-match-power', { cardId: 'BGDUO_Anomaly_003t', usesPerMatch: 1 })]],
  ['BGDUO_Anomaly_006', [at(OPEN, 'summon-starting-minion', { minionName: '流沙幻象', count: 1, destination: 'BOARD' })]],
  ['BGDUO_Anomaly_007', [feature('set-duos-gold-send-cap', { perTurn: 2 })]],
  // Batch #948：文本已完整说明机制的畸变。含“有用的刷新”“铸币牌/深沉蓝调”等定义不明者保持原状。
  ['BG27_Anomaly_302', [at(OPEN, 'generate-card', { cardName: '招财小猪', count: 2, destination: 'HAND', identity: 'source-linked-upgrading-piggy' })]],
  ['BG27_Anomaly_303', [{ ...quote('buy-minion', 'set', 0), limit: 'first-per-turn', excludes: 'timewarp-minion-when-stated' }]],
  ['BG27_Anomaly_307', [feature('set-tavern-minion-tribe-scope', { scope: 'single-tribe', tribe: slotRef(1, 92), flavor: 'evil' })]],
  ['BG27_Anomaly_503', [at(START, 'spin-shared-wheel-of-yogg', { shared: true, recipients: 'all-players', random: true })]],
  ['BG27_Anomaly_558', [at('other-hero-died', 'discover-card', { pool: { source: 'dead-hero-warband', cardType: 'MINION' },
    keepEnchantments: true, count: 1, destination: 'HAND', random: true })]],
  ['BG27_Anomaly_560', [at('combat-start', 'summon-copy', { copyFrom: { owner: 'self', zone: 'BOARD', selector: 'highest-health' },
    count: 1, destination: 'BOARD', capacity: 'combat-board-space' })]],
  ['BG27_Anomaly_561', [at('minion-sold', 'transfer-stats', { from: 'sold-minion', targets: { owner: 'tavern', zone: 'SHOP', cardType: 'MINION', count: 1 } })]],
  ['BG27_Anomaly_580', [at(START, 'offer-shared-card-choice', { chooser: 'one-player', recipients: 'all-players' }),
    at('turn-end', 'generate-card', { identity: 'chosen-shared-card', recipients: 'all-players', destination: 'HAND' })]],
  ['BG27_Anomaly_711', [at('tavern-card-purchased', 'generate-card-copy', { copyOf: 'purchased-card', count: 1,
    limit: 'first-per-turn', excludes: 'timewarp-card-when-stated', destination: 'HAND' })]],
  ['BG27_Anomaly_715', [
    at('combat-ended', 'discover-card', { condition: 'owner-won', pool: { cardType: 'MINION', tier: 'current-tavern-tier' }, count: 1, destination: 'HAND', random: true }),
    at('combat-ended', 'generate-card', { condition: 'owner-not-won', pool: { cardType: 'MINION', tier: 'current-tavern-tier-minus-one' }, count: 1, destination: 'HAND', random: true }),
  ]],
  ['BG27_Anomaly_716', [at('tavern-upgraded', 'discover-darkmoon-prize', { tier: slotRef(2, 1), tierIncreaseCountdown: slotRef(1, 3), count: 1, destination: 'HAND', random: true })]],
  ['BG27_Anomaly_754', [
    at('tavern-refreshed', 'advance-refresh-count', { threshold: 5, currentCounter: slotRef(1, 5) }),
    at('refresh-count-reached', 'find-card', { cardName: '黄金猿', destination: 'source-linked-arrival' }),
  ]],
  ['BG27_Anomaly_755', [at('triple-reward-created', 'set-triple-reward-discover-pool', { cardType: 'DARKMOON_PRIZE', tier: slotRef(2, 1),
    tierIncreaseCountdown: slotRef(1, 4), rewardCount: 1, replacesMinionReward: true })]],
  ['BG27_Anomaly_Prizes2', [at(START, 'discover-periodic-card', { cardFamily: 'darkmoon-prize', cadence: 4, remaining: slotRef(1, 3), destination: 'HAND', random: true })]],
  ['BG31_Anomaly_104', [at('tavern-upgraded', 'discover-tavern-spell', { tier: slotRef(2, 1), tierIncreaseCountdown: slotRef(1, 2), count: 1, destination: 'HAND', random: true })]],
  ['BG31_Anomaly_105', [at('tavern-card-purchased', 'generate-card-copy', { purchaseCardType: 'BATTLEGROUND_SPELL', copyOf: 'purchased-card',
    count: 1, limit: 'first-per-turn', unlockRound: 5, destination: 'HAND' })]],
  ['BG31_Anomaly_114', [at('turn-end', 'generate-periodic-copy', { cadence: 2, remaining: slotRef(1, 2), originalForm: true,
    copyFrom: { owner: 'self', zone: 'BOARD', selector: 'leftmost', count: 1 }, destination: 'HAND' })]],
  ['BG31_Anomaly_115', [
    at(OFFER, 'add-tavern-offer-token', { cardName: '法术奖券' }),
    at('spell-coupon-collected', 'advance-collect-count', { threshold: 3, remaining: slotRef(1, 3) }),
    at('spell-coupon-threshold-reached', 'discover-tavern-spell', { tier: 'current-tavern-tier', count: 1, destination: 'HAND', random: true }),
  ]],
  ['BG31_Anomaly_123', [at(OPEN, 'discover-second-hero-power', { count: 1, random: true })]],
  ['BG31_Anomaly_126', [at(START, 'generate-card', { pool: { cardType: 'MINION', race: 'majority-friendly-race' }, count: 1, unlockRound: 2, destination: 'HAND', random: true })]],
  ['BG31_Anomaly_127', [at(OPEN, 'generate-card', { pool: { cardType: 'MINION', tier: 2, distinct: true }, count: 3, destination: 'HAND', random: true })]],
  ['BG33_Anomaly_002', [at('buddy-button-pressed', 'discover-card', { pool: { cardType: 'MINION', isBuddy: true }, count: 1, destination: 'HAND', random: true })]],
  ['BG34_Anomaly_809', [at(OPEN, 'schedule-timewarp-visit', { round: 'random-owner-determined', visits: 1, random: true })]],
  ['BG35_Anomaly_001', [at(START, 'generate-periodic-card', { cardId: 'BG35_Anomaly_001t', cadence: slotRef(2, 3), remaining: slotRef(1, 3), destination: 'HAND' })]],
  ['BG35_Anomaly_002', [at(OPEN, 'grant-second-hero-power', { cardId: 'BG35_Anomaly_002t', unlockRound: 5, remaining: slotRef(1, 4) })]],
  ['BG35_Anomaly_006', [at(OPEN, 'discover-tiered-minions', { tiers: [6, 4, 2], selectionsPerTier: 1, destination: 'HAND', usableAtTier: true, random: true })]],
  ['BG36_Anomaly_002', [feature('grant-paid-action', { actionKind: 'dark-discovery', cost: 3, minimumRound: 3, usesPerMatch: 3,
    effect: { operation: 'discover-card', pool: { cardType: 'MINION', hasDarkGift: true }, count: 1, destination: 'HAND', random: true } })]],
  ['BGDUO_Anomaly_005', [at(START, 'generate-card', { cardId: 'BGDUO_113', count: 1, destination: 'HAND' })]],
  ['BG27_Anomaly_820', [
    at(START, 'generate-card', { cardId: 'BG26_502t', dbfId: 98916, count: 2, destination: 'HAND', temporary: true, expiresAt: 'turn-end' }),
    at('deep-blues-cast', 'improve-deep-blues', { sourceCardIds: ['BG26_502t', 'BG26_502_Gt'], step: { attack: 1, health: 1 }, duration: 'match' }),
  ]],
]);

const singleTribes = ['BEAST', 'DEMON', 'DRAGON', 'ELEMENTAL', 'MECH', 'MURLOC', 'NAGA', 'QUILBOAR', 'UNDEAD', 'PIRATE'];
for (const [index, tribe] of singleTribes.entries()) {
  const effects = [feature('set-tavern-minion-tribe-scope', { scope: 'single-tribe', tribe })];
  if (tribe === 'PIRATE') effects.push(feature('include-tavern-pool-card', { cardId: 'BGS_072' }));
  base.set('BG27_Anomaly_104t' + (index === 0 ? '' : index + 1), effects);
}

const byTrigger = {
  [OPEN]: 'observed-match-starting-resources',
  [QUOTE]: 'current-recruit-quote',
  [OFFER]: 'observed-tavern-offer',
  [START]: 'observed-recruit-round-and-ordered-start-events',
  'recruit-round-boundary': 'observed-auto-upgrade-countdown-and-tavern-tier',
  'triple-reward-created': 'observed-discover-options',
  'tavern-card-purchased': 'purchase-settlement-and-changed-offer',
  'tavern-refreshed': 'observed-refresh-counter-and-replacement-shop',
  'refresh-count-reached': 'observed-player-future-gold-bank',
};

const tierLimits = new Map();
for (const [id, effects] of base) {
  const tiers = effects.find(effect => effect.operation === 'set-available-tavern-tiers');
  const enabled = effects.find(effect => effect.operation === 'enable-tavern-tier');
  if (tiers || enabled) tierLimits.set(records[id].identity.dbfId, tiers ? Math.max(...tiers.tiers) : enabled.tier);
}

function tavernTierLimitForAnomaly(dbfId) {
  return tierLimits.get(dbfId) ?? null;
}

function anomalyRule(facts) {
  const { identity, printed } = facts;
  const id = identity?.cardId;
  const fixed = records[id];
  if (printed?.type !== 'BATTLEGROUND_ANOMALY' || printed.set !== 'BATTLEGROUNDS' ||
      !fixed || fixed.identity.dbfId !== identity.dbfId ||
      (printed.templateText ?? printed.text) !== (fixed.printed.templateText ?? fixed.printed.text) ||
      fixed.printed.scriptSlots.some((value, index) => (printed.scriptSlots?.[index] ?? null) !== value)) return null;

  const effects = id === 'BG27_Anomaly_720'
    ? [feature('set-hero-pool-to-one-hero', { heroDbfId: fixed.printed.rawTags.BACON_ANOMALY_ALL_HEROES_ARE_THIS_DBID })]
    : base.get(id);
  if (!effects) return null;
  const events = [...new Set(effects.map(effect => effect.trigger))];
  const observationRequired = ['current-match-anomaly', 'observed-source-linked-result',
    ...events.map(event => byTrigger[event]).filter(Boolean)];
  const semanticUnresolved = id === 'BG27_Anomaly_555'
    ? ['bound-option-and-awarded-coin-definition-for-this-anomaly-unverified']
    : id === 'BG31_Anomaly_116' ? ['eligible-refresh-origins-and-natural-counter-reset-unobserved'] : [];
  if (id.startsWith('BG27_Anomaly_104t')) observationRequired.push('observed-neutral-and-multi-tribe-pool-eligibility');
  if (effects.some(effect => effect.random)) observationRequired.push('observed-random-keyword');
  return {
    triggers: events.map(event => ({ event, owner: 'each-player' })),
    effects: effects.map((effect, sequence) => ({ ...effect, sequence })),
    duration: 'match',
    random: effects.some(effect => effect.random),
    semanticUnresolved,
    observationRequired,
  };
}

module.exports = { anomalyRule, tavernTierLimitForAnomaly };
