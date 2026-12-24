'use strict';

const { records } = require('./card-catalog.json');

const ACQUIRE = 'quest-reward-acquired';
const START = 'owner-turn-start';
const END = 'owner-turn-end';
const REFRESH = 'tavern-refreshed';
const BOUGHT = 'tavern-card-purchased';
const MINION_BOUGHT = 'minion-bought';
const CAST = 'spell-cast';
const ATTACH = 'attached-effect-active';
const NEXT_START = 'next-owner-turn-start-after-acquisition';
const HAND = 'HAND';
const SHOP = 'SHOP';

const at = (trigger, operation, fields = {}) => ({ trigger, operation, ...fields });
const target = (zone, count = 1, fields) => ({ zone, cardType: 'MINION', count, ...fields });
const slot = (number, printedDefault = null) =>
  ({ slot: number, value: null, basis: 'current-script-slot', printedDefault });
const addStats = (trigger, recipient, attack, health, fields) =>
  at(trigger, 'add-stats', { targets: recipient, attack, health, duration: 'permanent', ...fields });
const gainCard = (trigger, cardId, count = 1) => at(trigger, 'generate-card', { cardId, count, destination: HAND });
const copy = (trigger, source, fields) => at(trigger, 'copy-card', { source, count: 1, destination: HAND, ...fields });
const discover = (trigger, pool, fields) =>
  at(trigger, 'discover-card', { pool, count: 1, destination: HAND, requiresCurrentLegalOptions: true, ...fields });
const highestShop = () => target(SHOP, 1, { rankBy: 'tavern-tier', rank: 'highest' });
const gild = (trigger, targets) => at(trigger, 'make-golden', {
  targets, grantsEarnedTripleReward: false, replaysBattlecry: false,
});
const rule = (effects, { observations = [], unresolved = [], limits, counter, random = effects.some(effect => effect.random) } = {}) => ({
  effects, random, duration: 'while-reward-active',
  observationRequired: observations, semanticUnresolved: unresolved, ...(limits ? { limits } : {}), ...(counter ? { counter } : {}),
});

function linkedMinion(id, fields) {
  const printedDbfId = records[id].printed.rawTags.BACON_CARD_DBID_REWARD;
  return copy(ACQUIRE, { basis: 'reward-linked-card-identity', printedDbfId }, { form: 'base-definition', ...fields });
}

function repeats(id, event) {
  return rule([linkedMinion(id), at(event, 'add-trigger-repeat', { additional: 1 })], {
    observations: ['actual-reward-linked-card-and-hand-arrival', 'qualifying-trigger-and-other-repeat-sources'],
  });
}

function parity(tierParity, replacesWith) {
  return rule([
    at('tavern-stat-aura-evaluated', 'apply-stat-aura', {
      targets: target(SHOP, 'all', { tierParity }), attack: 7, health: 7, duration: 'while-eligible',
    }),
    at(START, 'switch-active-reward-form', { cardId: replacesWith }),
  ], { observations: ['current-reward-form-and-aura-layer', 'observed-reward-form-change'] });
}

function trinketNextTurn(size) {
  return rule([
    at(NEXT_START, 'gain-gold', { amount: 4, requiresActualResourceObservation: true }),
    at(NEXT_START, 'offer-trinket-purchase', { size, requiresCurrentLegalOptions: true }),
  ], { observations: ['recruit-opening-after-this-acquisition', 'settled-gold-and-current-trinket-prices', 'actual-trinket-equipped'],
    limits: { perAcquisition: 1 } });
}

const RECRUIT = {
  BG24_Reward_115e2: rule([
    at(ATTACH, 'grant-keyword', { targets: 'attached-minion', keyword: 'STEALTH', duration: 'until-next-owner-turn' }),
  ], { observations: ['actual-attached-minion-and-expiration'] }),
  BG24_Reward_128: rule([
    addStats(REFRESH, target(SHOP, 1, { selector: 'random' }), 6, 6, { random: true, bindTargetAs: 'mirrored-minion' }),
    at(REFRESH, 'grant-keyword', { keyword: 'DIVINE_SHIELD', targets: { boundTarget: 'mirrored-minion' } }),
  ], { observations: ['new-tavern-offer-and-selected-entity', 'actual-stat-and-keyword-retention'] }),
  BG24_Reward_129: rule([copy('card-discovered', 'same-resolved-discover-selection')], {
    observations: ['source-linked-discovery-selection-and-extra-hand-arrival'],
    unresolved: ['extra-copy-retention-for-modified-discovery-unbound'],
  }),
  BG24_Reward_130: repeats('BG24_Reward_130', END),
  BG24_Reward_305: rule([at('friendly-minion-sold', 'transfer-stats', {
    source: 'sold-minion-immediately-before-leaving', destination: target(SHOP, 1, { selector: 'observed-eligible-minion' }), mode: 'add',
  })], { observations: ['observed-pre-sale-stats', 'source-linked-current-tavern-recipient'],
    unresolved: ['wounded-sold-minion-health-basis-unbound'] }),
  BG24_Reward_306: rule([
    addStats(MINION_BOUGHT, target(HAND, 1, { selector: 'same-purchased-minion' }), slot(1, 2), slot(2, 2)),
    at(MINION_BOUGHT, 'improve-reward-stat-counters', { slots: [1, 2], after: 'apply-current-buff' }),
  ], { observations: ['current-attack-and-health-slots-and-purchased-entity', 'observed-post-purchase-counter-values'],
    unresolved: ['purchase-growth-increment-unbound'] }),
  BG24_Reward_308: rule([
    at('tavern-stat-aura-evaluated', 'apply-stat-aura', { targets: target(SHOP, 'all'),
      per: 'completed-qualifying-refresh-this-turn', attack: 1, health: 1, duration: 'current-recruit-turn' }),
  ], { observations: ['current-turn-refresh-count', 'aura-free-tavern-values-and-actual-retention'],
    unresolved: ['purchase-retention-and-expiration-of-the-current-turn-shop-bonus-unbound'] }),
  BG24_Reward_309: rule([at(END, 'consume-tavern-minion', {
    targets: target('BOARD', 'up-to-2', { selector: 'leftmost-and-rightmost' }),
    countPerRecipient: 1, gains: 'consumed-current-attack-and-health', removeFrom: SHOP,
  })], { observations: ['ordered-current-board-and-shop', 'linked-consumed-entities-and-per-recipient-buff'],
    unresolved: ['one-friendly-minion-occupies-both-edges'] }),
  BG24_Reward_310: rule([at(ACQUIRE, 'grant-golden-hero-buddy', {
    identityFrom: 'current-hero-buddy-definition', destination: HAND,
  })], { observations: ['current-hero-buddy-definition-and-source-linked-hand-arrival'] }),
  BG24_Reward_311: rule([discover(ACQUIRE, 'current-tavern-tier-minion')], {
    observations: ['current-tavern-tier-and-source-linked-menu'], limits: { earnsPerMatch: 'unlimited' },
  }),
  BG24_Reward_313: rule([at(REFRESH, 'replace-offers-with-helpful-refresh', {
    condition: 'game-selected-helpful-refresh', destination: SHOP, random: true,
  })], { observations: ['source-linked-special-refresh-and-actual-offers'],
    unresolved: ['helpful-refresh-cadence-and-effective-pool-unbound'] }),
  BG24_Reward_313e: rule([
    at(ATTACH, 'apply-stat-aura', { targets: 'attached-minion', attack: slot(1, 0), health: slot(2, 0), duration: 'while-attached' }),
    at(ATTACH, 'grant-keyword', { keyword: 'DIVINE_SHIELD', targets: 'attached-minion' }),
  ], { observations: ['same-attachment-current-slots-and-applied-shield'] }),
  BG24_Reward_321: parity('even', 'BG24_Reward_321t'),
  BG24_Reward_321t: parity('odd', 'BG24_Reward_321'),
  BG24_Reward_350: rule([at('minion-combination-evaluated', 'set-combination-copy-count', {
    count: 2, reward: 'ordinary-triple-reward',
  })], { observations: ['active-reward-and-eligible-copies', 'observed-golden-form-and-reward-arrival'] }),
  BG24_Reward_361: rule([
    at(START, 'gain-gold', { amount: slot(1, 1), requiresActualResourceObservation: true }),
    at(START, 'improve-reward-counter', { slot: 1, after: 'gain-current-gold' }),
  ], { observations: ['same-reward-published-gold-cap-and-count', 'credited-gold-and-later-counter'],
    unresolved: ['stored-gold-per-turn-increment-unbound'] }),
  BG24_Reward_363: rule([at(START, 'offer-quest-reward-choice', {
    offerCount: 2, choose: 1, requiresCurrentLegalOptions: true,
  })], { observations: ['current-source-bound-options-and-actual-equipped-reward'],
    unresolved: ['chosen-reward-retention-and-replacement-order-unbound'] }),
  BG24_Reward_363e: rule([at(START, 'replace-current-quest-reward', {
    associatedPrompt: 'BG24_Reward_363', selection: 'current-owner-chosen-reward',
  })], { observations: ['same-owner-replaced-reward-and-new-effect-settlement'],
    unresolved: ['replaced-reward-expiry-and-new-effect-order-unbound'] }),
  BG24_Reward_718t: rule([at(CAST, 'move-selected-card-to-hand', {
    requiresCurrentLegalOptions: true, targets: { count: 1, excludeGolden: true }, destination: HAND,
  })], { observations: ['current-legal-source-zone-and-selected-entity', 'source-linked-hand-arrival'],
    unresolved: ['selection-origin-and-full-hand-settlement-unbound'] }),
  BG24_Reward_719te: rule([
    at(ATTACH, 'retain-temporary-golden-form', { targets: 'attached-minion', duration: 'until-next-owner-turn' }),
    at(START, 'restore-underlying-minion-form', { targets: 'attached-minion' }),
  ], { observations: ['same-entity-form-and-attachment-removal'],
    unresolved: ['form-reversion-with-later-transformations-or-a-new-combination-unbound'] }),
  BG27_Anomaly_555t: rule([at('opponent-combat-guess-selected', 'resolve-opponent-combat-guess', {
    source: 'next-opponent-previous-combat', offersFrom: 'BG27_Anomaly_555', requiresCurrentLegalOptions: true,
  })], { observations: ['actual-two-source-bound-options-and-selected-entity', 'game-confirmed-guess-outcome'],
    unresolved: ['option-identity-and-coin-payout-provenance-unbound'] }),
  BG27_Reward_503: rule([at(MINION_BOUGHT, 'transfer-stats', {
    source: 'same-purchased-minion-at-reward-trigger', destination: target('BOARD', 1, { selector: 'random' }),
    mode: 'add', random: true,
  })], { observations: ['confirmed-purchase-stats-and-callback-order', 'eligible-live-board-and-actual-buff'],
    unresolved: ['wounded-purchase-health-basis-and-triple-source-read-unbound'] }),
  BG27_Reward_504: rule([gainCard(START, 'BG27_Reward_504t', 2)], {
    observations: ['source-linked-copies-and-current-hand-capacity'],
  }),
  BG27_Reward_802: repeats('BG27_Reward_802', 'battlecry'),
  BG27_Reward_803: repeats('BG27_Reward_803', 'deathrattle'),
  BG27_Reward_811: rule([at('recruit-action-quoted', 'modify-recruit-quote', { actionKind: 'buy-minion', mode: 'set', amount: 2 })],
    { observations: ['current-minion-price-and-other-modifiers'] }),
  BG27_Reward_812: rule([at(REFRESH, 'guarantee-tavern-offers-of-type', {
    count: 2, typeFrom: { tag: 'TAG_SCRIPT_DATA_NUM_1', slot: 1, encoding: 'Race', basis: 'current-owned-reward', printedDefault: 92 },
  })], { observations: ['current-reward-race-and-observed-tavern-availability'],
    unresolved: ['guaranteed-two-offers-split-and-insufficient-pool-handling-unbound'] }),
  BG28_Reward_500: rule([at('recruit-action-quoted', 'modify-recruit-quote', { actionKind: 'buy-tavern-spell', mode: 'discount', amount: 1 })],
    { observations: ['current-tavern-spell-quote-and-other-modifiers'] }),
  BG28_Reward_501: rule([at('tavern-spell-cast', 'add-trigger-repeat', { additional: 1 })],
    { observations: ['actual-spell-registration-and-repeated-cast-resolved-targets'] }),
  BG28_Reward_502: rule([copy(BOUGHT, 'same-purchased-tavern-spell', {
    condition: { cardType: 'BATTLEGROUND_SPELL', minimumGoldCost: 3 },
  })], { observations: ['settled-tavern-spell-price-and-copy-arrival'],
    unresolved: ['minimum-price-basis-with-purchase-coupons-unbound'] }),
  BG28_Reward_506: rule([copy(BOUGHT, 'same-first-purchased-card-this-turn')], {
    observations: ['first-qualifying-purchase-and-source-linked-copy-arrival'], limits: { perTurn: 1, reset: START },
  }),
  BG28_Reward_508: rule([
    at(REFRESH, 'advance-reward-countdown', { slot: 1 }),
    gild('reward-countdown-completed', highestShop()),
  ], {
    counter: { mode: 'qualifying-refreshes-remaining', value: slot(1, 5), settleAt: 0 },
    random: true,
    observations: ['current-refreshes-remaining-in-slot-1', 'observed-target-and-golden-form'],
    unresolved: ['gild-charge-recurrence-and-tie-eligibility-unbound'],
  }),
  BG28_Reward_509: rule([
    gild(START, target('BOARD', 1, { tier: slot(1, 1), owner: 'friendly' })),
    at(START, 'improve-reward-counter', { slot: 1 }),
  ], { observations: ['current-tier-and-eligible-recipients-before-start', 'resolved-golden-form-and-new-slot-value'],
    random: true,
    unresolved: ['golden-tier-upgrade-bounds-and-advance-with-no-recipient-unbound'] }),
  BG28_Reward_510: rule([linkedMinion('BG28_Reward_510', { tier: 7 })], {
    observations: ['actual-reward-linked-card-and-hand-arrival'],
  }),
  BG28_Reward_513: rule([discover(START, 'buddy')], { observations: ['actual-buddy-choice-and-hand-arrival'] }),
  BG28_Reward_514: rule([at(START, 'cast-random-tavern-spell', { count: 5, random: true })],
    { observations: ['source-linked-cast-orders-targets-and-settlements'] }),
  BG28_Reward_515: rule([at(START, 'generate-random-card', { cardType: 'BATTLEGROUND_SPELL', count: 3, destination: HAND, random: true })],
    { observations: ['current-hand-capacity-and-actual-arrivals'] }),
  BG33_Reward_010: rule([
    at(ACQUIRE, 'enable-tavern-tier', { tier: 7, scope: 'self', duration: 'match' }),
    at(NEXT_START, 'auto-upgrade-tavern', { step: 1, paid: false }),
  ], { observations: ['current-reward-and-player-tier-cap', 'observed-next-start-tier-change'], limits: { perAcquisition: 1 } }),
  BG33_Reward_012: rule([
    gainCard(ACQUIRE, 'BG33_Reward_012t'),
    at(ACQUIRE, 'increase-gold-cap', { amount: 5, duration: 'match' }),
  ], { observations: ['source-linked-hand-arrival-and-actual-player-gold-cap'] }),
  BG33_Reward_012t: rule([at('spell-cast', 'gain-gold', { amount: 5, requiresActualResourceObservation: true })],
    { observations: ['current-legal-spell-option', 'credited-gold-and-cap'], limits: { perCopy: 1 } }),
  BG33_Reward_006t: rule([at(CAST, 'grant-keywords', {
    targets: { cardType: 'MINION', count: 1, requiresCurrentLegalOptions: true },
    keywords: ['WINDFURY', 'DIVINE_SHIELD'], duration: 'permanent',
  })], { observations: ['actual-spell-target-and-retained-keywords'] }),
  BG33_Reward_006e: rule([at(ATTACH, 'grant-keywords', {
    targets: 'attached-minion', keywords: ['DIVINE_SHIELD', 'WINDFURY'], duration: 'while-attached',
  })], { observations: ['actual-attached-minion-and-live-keywords'] }),
  BG33_Reward_013: rule([gild(START, highestShop())], {
    observations: ['actual-opening-shop-and-golden-form'],
    random: true,
    unresolved: ['already-golden-shop-leader-and-tier-tie-handling-unbound'],
  }),
  BG33_Reward_014: trinketNextTurn('lesser'),
  BG33_Reward_015: trinketNextTurn('greater'),
  BG33_Reward_017: rule([at(ACQUIRE, 'discover-additional-hero-power', {
    slot: 'second', keepExisting: true, requiresCurrentLegalOptions: true,
  })], { observations: ['current-hero-power-choice-and-confirmed-second-slot'] }),
  BG33_Reward_021: repeats('BG33_Reward_021', 'rally'),
};

function questRewardRule(facts) {
  const { identity, printed } = facts;
  const id = identity?.cardId;
  const fixed = records[id];
  if (!fixed || fixed.identity.dbfId !== identity.dbfId || printed?.set !== 'BATTLEGROUNDS' ||
      printed.type !== fixed.printed.type ||
      (printed.templateText ?? printed.text) !== (fixed.printed.templateText ?? fixed.printed.text)) return null;
  const rule = RECRUIT[id] ?? require('./battleground-quest-reward-growth').RULES[id] ??
    require('./battleground-quest-reward-combat').RULES[id];
  if (!rule) return null;
  const effects = rule.effects.map((effect, sequence) => ({ ...effect, sequence }));
  const events = [...new Set(effects.map(effect => effect.trigger))];
  return {
    ...rule,
    triggers: rule.triggers ?? events.map(event => ({ event, owner: 'self' })),
    effects,
    observationRequired: [...new Set(['current-owned-quest-reward-or-source-linked-child', ...(rule.observationRequired ?? [])])],
  };
}

module.exports = { questRewardRule };
