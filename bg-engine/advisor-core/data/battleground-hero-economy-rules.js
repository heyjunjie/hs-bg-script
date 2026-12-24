'use strict';

const catalogRecords = require('./card-catalog.json').records;
const { SEASON_15_BUILD, seasonCardData } = require('./season-card-data');
const { discoverOfferPolicy, openingGiftPool } = require('./dark-gift-mechanisms.json');
const plain = value => String(value ?? '').replace(/<[^>]*>|\[x\]|\s/g, '');
const powerUse = 'hero-power-used', ownerStart = 'owner-turn-start', flightSettles = 'flight-countdown-completed';
const openingMatch = 'owner-match-start';
const player = { owner: 'self', zone: 'PLAYER' };
const hand = { owner: 'self', zone: 'HAND', selector: 'available-capacity' };
const use = { event: powerUse, owner: 'self', requiresCurrentLegalOptions: true };
const start = { event: ownerStart, owner: 'self' };
const passive = 'passive-trigger';
const opening = ['current-own-recruit-opening', 'source-linked-effect-receipt'];
const choice = (kind, offerCount) => ({ kind, offerCount, required: 1, requiresCurrentLegalOptions: true });
const literal = value => ({ value, slot: null, basis: 'printed-literal' });
const currentSlot = (slot, printedDefault = null) => ({ value: null, slot, basis: 'current-script-slot', printedDefault });
const nextPowerDiscount = trigger => ({ operation: 'discount-next-hero-power-use', trigger, amount: literal(1), uses: 1 });
const tavernSpellBought = 'tavern-spell-bought', minionBought = 'minion-bought', elementalPlayed = 'minion-played';
const purchaseQuote = 'tavern-purchase-cost-quoted', tavernCardBought = 'tavern-card-bought';
const goldSpent = 'gold-spent', shopMinionStats = 'current-shop-minion-stats-quoted';
const tavernSpellStats = 'own-tavern-spell-grants-minion-stats';
const tavernRefreshed = 'tavern-refreshed', tavernStockCreated = 'tavern-stock-created';
const darkmoonTicketCollected = 'own-darkmoon-ticket-collected';
const minionSold = 'friendly-minion-sold', minionDied = 'friendly-minion-died';
const friendlyMinionAttack = 'friendly-minion-attacked';
const friendlyMinionDamage = 'friendly-minion-dealt-damage';
const friendlyWarbandAttack = 'friendly-warband-attack-total-changed';
const tavernCardTypes = ['MINION', 'BATTLEGROUND_SPELL'];
const growthCountdown = (event, threshold, progress = {}) => ({ mode: 'growth-countdown', advanceOn: event,
  remaining: currentSlot(1, threshold), threshold, settleAt: 0, ...progress });

const startRule = (effects, details = {}) => ({
  triggers: [start], effects: effects.map(effect => ({ trigger: ownerStart, ...effect })),
  executionStatus: passive, observationRequired: opening, ...details,
});
const heroSchedules = require('../brain/periodic-turn-start-resources').HERO_POWER_RULES;
const scheduledOfferSelected = 'scheduled-hero-power-offer-selected';
const scheduledOwnerOpening = 'scheduled-owner-recruit-opening';

function scheduledOpening(recruitRound, effects, { followUp = [], observations = [], ...details } = {}) {
  return {
    triggers: [{ event: scheduledOwnerOpening, owner: 'self', recruitRound, once: true }, ...followUp],
    counter: { mode: 'turns-until-scheduled-opening', remaining: currentSlot(1, recruitRound - 1),
      advanceOn: ownerStart, recruitRound },
    effects: effects.map(effect => ({ trigger: scheduledOwnerOpening, ...effect })), executionStatus: passive,
    observationRequired: ['current-owned-power-and-schedule', 'actual-client-opening-boundary-and-source', ...observations],
    ...details,
  };
}

const actualScheduledSelection = { event: scheduledOfferSelected, owner: 'self', requiresCurrentLegalOptions: true };
const openingOfferSelected = 'opening-hero-power-offer-selected';
const minionOfferSelected = 'source-linked-minion-offer-selected';

function triggeredMinionChoice(trigger, kind, offer, reward, details = {}) {
  return {
    triggers: [trigger, { event: minionOfferSelected, owner: 'self', requiresCurrentLegalOptions: true }],
    choice: choice(kind, null), executionStatus: passive,
    effects: [{ operation: 'open-minion-discovery', trigger: trigger.event, ...offer },
      { operation: 'receive-selected-offer', trigger: minionOfferSelected, selection: 'authoritative-current-offer',
        count: 1, destination: 'HAND', targets: hand, ...reward }],
    observationRequired: ['actual-current-trigger-and-source-linked-offer', 'actual-authoritative-selection-and-owned-reward'],
    ...details,
  };
}

function skippedOpeningDiscovery(skippedRounds, trigger, tiers, { locked = false, unresolved } = {}) {
  const upgrade = 'tavern-upgraded';
  const discovery = triggeredMinionChoice(trigger, 'discover-tiered-opening-minions',
    { tierCohorts: tiers.map(tier => ({ tier, selections: 1 })), order: 'actual-current-offer-sequence' },
    locked ? { operation: 'lock-selected-reward', destination: null, targets: { owner: 'self', selector: 'current-selected-minion' },
      playable: false, unlockAt: { basis: 'owner-tavern-tier-reaches-selected-minion-tier' } } : {}, {
      choice: { ...choice('discover-tiered-opening-minions', null), totalSelected: tiers.length },
      semanticUnresolved: unresolved,
    });
  return {
    ...discovery,
    triggers: [{ event: openingMatch, owner: 'self', once: true }, ...discovery.triggers,
      ...(locked ? [{ event: upgrade, owner: 'self' }] : [])],
    effects: [{ operation: 'skip-initial-recruit-rounds', trigger: openingMatch, count: skippedRounds }, ...discovery.effects,
      ...(locked ? [{ operation: 'unlock-selected-rewards', trigger: upgrade,
        targets: { owner: 'self', selector: 'retained-selected-minions-with-tier-at-or-below-new-tavern-tier' } }] : [])],
  };
}

function matchOpeningChoice(kind, offerCount, offer, outcome, { followUp = [], effects = [], observations = [], ...details } = {}) {
  return {
    triggers: [{ event: openingMatch, owner: 'self', once: true },
      { event: openingOfferSelected, owner: 'self', requiresCurrentLegalOptions: true }, ...followUp],
    choice: choice(kind, offerCount), executionStatus: passive,
    effects: [{ trigger: openingMatch, ...offer }, { trigger: openingOfferSelected, selection: 'authoritative-current-offer', ...outcome },
      ...effects],
    observationRequired: ['actual-source-linked-opening-offer-and-ownership', 'actual-authoritative-selection', ...observations],
    ...details,
  };
}

function lockedOpeningReward(kind, offerCount, pool, event, threshold, progress, lockMarkerCardId) {
  const observedLock = lockMarkerCardId ? { destination: 'HAND', lockMarkerCardId } : {};
  const observedRelease = lockMarkerCardId ? { counterSource: 'hero-power-current-slot', markerExpiryZone: 'GRAVEYARD',
    requiresObservedUnlockedHandEntity: true } : {};
  return matchOpeningChoice(kind, offerCount,
    { operation: 'open-locked-minion-choice', pool },
    { operation: 'lock-selected-reward', count: 1, playable: false, ...observedLock }, {
      followUp: [{ event, owner: 'self' }], counter: growthCountdown(event, threshold, progress),
      effects: [{ operation: 'unlock-selected-reward', trigger: event, requiresCounterRemaining: 0, ...observedRelease,
        targets: { owner: 'self', selector: 'retained-selected-reward', count: 1 } }],
      ...(!lockMarkerCardId ? { semanticUnresolved: ['opening-selected-entity-zone-and-actual-unlock-lifecycle-unbound'] } : {}),
      observations: ['actual-retained-selected-minion', 'actual-qualified-progress-and-current-counter', 'actual-usable-selected-minion-and-options'],
    });
}

function paidTrinketOpening(recruitRound, edition) {
  return scheduledOpening(recruitRound, [{ operation: 'open-trinket-purchase-offer', edition }, {
    operation: 'purchase-selected-trinket', trigger: scheduledOfferSelected, edition, count: 1,
    selection: 'authoritative-current-offer', payment: { resource: 'gold', value: null, basis: 'current-selected-offer-price' },
    destination: 'PLAY', cardType: 'BATTLEGROUND_TRINKET', requiresAffordableCurrentOffer: true,
  }], {
    choice: choice('paid-trinket', null), followUp: [actualScheduledSelection],
    observations: ['actual-trinket-offers-and-prices', 'actual-selected-offer-payment-and-trinket-arrival'],
  });
}

function timewarpOpening(recruitRound, edition) {
  return scheduledOpening(recruitRound, [{ operation: 'enter-timewarp', edition }], {
    semanticUnresolved: ['timewarp-stock-chronum-and-purchase-receipt-unbound'],
    observations: ['actual-timewarp-shop-entry-from-owned-power'],
  });
}
const guessSelected = 'hero-power-guess-selected';
const wagerCombatSettled = 'wagered-combat-result-settled';
const potOfferSelected = 'pot-offer-selected';

function combatGuess(kind, prediction, { offerCount = null, reward = null, settlement = guessSelected, ...details } = {}) {
  const select = { event: guessSelected, owner: 'self', requiresCurrentLegalOptions: true };
  const resultTrigger = settlement === guessSelected ? [] : [{ event: settlement, owner: 'self', requiresRecordedGuess: true }];
  return {
    triggers: [use, select, ...resultTrigger], choice: choice(kind, offerCount),
    effects: [{ operation: 'open-combat-guess', trigger: powerUse, prediction, offers: 'actual-source-linked-options' },
      { operation: 'record-selected-guess', trigger: guessSelected, selection: 'authoritative-current-option' },
      ...(reward ? [{ operation: 'generate-card', trigger: settlement, condition: 'actual-correct-guess',
        cardId: 'BG28_810', count: reward, destination: 'HAND', targets: hand }] : [])],
    observationRequired: ['fresh-current-source-and-paid-price', 'actual-offers-and-authoritative-selection',
      'actual-source-linked-guess-result-and-payout'],
    ...details,
  };
}

function scheduledDiscovery(schedule, kind, pool) {
  return {
    triggers: [start, { event: scheduledOfferSelected, owner: 'self', requiresCurrentLegalOptions: true }],
    counter: { mode: 'turns-remaining', remaining: currentSlot(1, schedule.cadence), cadence: schedule.cadence,
      advanceOn: ownerStart, dueBeforeAdvance: 1 },
    choice: choice(kind, null), executionStatus: passive, random: true,
    effects: [{ operation: 'open-scheduled-discover', trigger: ownerStart, requiresCounterBeforeAdvance: 1, pool },
      { operation: 'receive-selected-offer', trigger: scheduledOfferSelected, selection: 'authoritative-selected-offer',
        count: schedule.requestedCount, retainsDarkGift: schedule.extra.darkGift === true, destination: 'HAND', targets: hand }],
    observationRequired: ['active-source-current-countdown', 'actual-source-linked-discover-offers-and-selection',
      'actual-source-linked-selected-reward-arrival'],
  };
}

function lockedOpeningDiscovery(schedule) {
  return {
    triggers: [{ event: openingMatch, owner: 'self', once: true },
      { event: scheduledOfferSelected, owner: 'self', requiresCurrentLegalOptions: true },
      { ...start, recruitRound: schedule.extra.unlockAtRound }],
    counter: { mode: 'unlock-turns-remaining', remaining: currentSlot(1, schedule.cadence), advanceOn: ownerStart,
      unlockAtRound: schedule.extra.unlockAtRound },
    choice: choice('discover-dark-gift-tier-five-minion', null), executionStatus: passive, random: true,
    effects: [{ operation: 'open-scheduled-discover', trigger: openingMatch,
      pool: { cardType: 'MINION', tier: schedule.extra.tier, darkGift: true, darkGiftPool: openingGiftPool } },
    { operation: 'lock-selected-reward', trigger: scheduledOfferSelected, selection: 'authoritative-selected-offer',
      count: schedule.requestedCount, playable: false, retainsDarkGift: true },
    { operation: 'unlock-selected-reward', trigger: ownerStart, recruitRound: schedule.extra.unlockAtRound,
      targets: { owner: 'self', selector: 'retained-selected-reward', count: schedule.requestedCount } }],
    observationRequired: ['actual-opening-offers-and-authoritative-selection', 'current-retained-selected-reward-and-countdown',
      'source-linked-reward-and-dark-gift-after-unlock', 'actual-current-options-before-play'],
  };
}
const triggeredGold = (event, amount, filter) => ({
  triggers: [{ event, owner: 'self', ...(filter ? { filter } : {}) }],
  effects: [{ operation: 'gain-gold', trigger: event, amount: literal(amount), targets: player }],
  executionStatus: passive, observationRequired: ['actual-qualifying-action', 'source-linked-gold-receipt'],
});
const flight = (turns, outcome, details = {}) => ({
  triggers: [start, { event: flightSettles, owner: 'self', once: true }],
  counter: { mode: 'turns-remaining', remaining: currentSlot(1, turns), advanceOn: ownerStart, settleAt: 0 },
  effects: [{ trigger: flightSettles, ...outcome }],
  duration: 'until-flight-settlement', executionStatus: passive,
  observationRequired: [...opening, 'current-flight-countdown'], ...details,
});
const countedReward = (event, counter, effect, observationRequired, details = {}) => ({
  triggers: [{ event, owner: 'self' }], counter: { advanceOn: event, settleAt: 0, ...counter },
  effects: [{ trigger: event, requiresCounter: 0, ...effect }], executionStatus: passive,
  observationRequired, ...details,
});
const thresholdPowerUnlock = (event, counter, nextPowerId, unresolved) => ({
  triggers: [{ event, owner: 'self' }], counter, executionStatus: passive,
  effects: [{ operation: 'unlock-hero-power', trigger: event, requiresVerifiedThreshold: true, usablePowerId: nextPowerId }],
  semanticUnresolved: [unresolved],
  observationRequired: ['actual-current-threshold-source-and-progress', 'actual-source-linked-replacement-power'],
});

const friendlyBoardMinion = { owner: 'self', zone: 'BOARD', type: 'MINION', count: 1, requiresCurrentLegalOptions: true };
const tavernMinion = { owner: 'tavern', zone: 'SHOP', type: 'MINION', count: 1, requiresCurrentLegalOptions: true };
const tavernCard = { owner: 'tavern', zone: 'SHOP', cardTypes: tavernCardTypes, count: 1, requiresCurrentLegalOptions: true };
const refreshMinion = { owner: 'tavern', zone: 'SHOP', type: 'MINION', count: 1 };
const afterTavernRefresh = (effects, { observations = [], ...details } = {}) => ({
  triggers: [{ event: tavernRefreshed, owner: 'self' }], executionStatus: passive,
  effects: effects.map(effect => ({ trigger: tavernRefreshed, ...effect })),
  observationRequired: ['actual-own-tavern-refresh', 'actual-new-shop-stock-and-prices', ...observations], ...details,
});
const stockTransfer = (source, details = {}) => ({ operation: 'transfer-shop-card-to-hand', trigger: powerUse,
  source, count: source.count, destination: 'HAND', targets: hand, form: 'same-entity', ...details });
const selectedShopOffer = 'hero-power-shop-offer-selected';
const handUnlockDue = 'locked-shop-card-unlock-due';
const comparableMinionAcquired = 'eligible-minion-copy-acquired';
const goldenMinionPlayed = 'eligible-golden-minion-played';
const shopRefresh = (stock, details = {}) => ({
  triggers: [use],
  effects: [{ operation: 'refresh-tavern', trigger: powerUse, destination: 'SHOP', stock }],
  observationRequired: ['fresh-current-power-and-price', 'actual-replacement-shop-stock-and-prices'],
  ...details,
});
const generatedOwnedHand = (effect = {}) => ({ operation: 'generate-card', trigger: powerUse, count: 1,
  destination: 'HAND', targets: hand, ...effect });

function generatedHandResource(kind, { before = [], after = [], generation = {}, observations = [], ...details } = {}) {
  const arrival = require('../brain/hero-choice-opener').ARRIVAL_RULES[kind];
  const requested = require('../brain/hero-resource-plan').generatedResourcePolicy(kind).count;
  return {
    triggers: [use], random: !arrival.cardId,
    effects: [...before, generatedOwnedHand({ count: requested,
      cardType: arrival.tavern ? 'BATTLEGROUND_SPELL' : arrival.type, random: !arrival.cardId,
      ...(arrival.cardId ? { cardId: arrival.cardId } : {}), ...(arrival.race ? { race: arrival.race } : {}),
      ...generation }), ...after],
    receiptStatus: 'actual-source-generation-and-owned-arrival-contract-modeled',
    observationRequired: ['fresh-current-power-and-price', 'actual-source-linked-hand-arrival-or-merge', ...observations],
    ...details,
  };
}
const zergMutationMenu = 'current-own-zerg-mutation-menu';
const zergMutationAccess = mutationTier => ({ operation: 'enable-zerg-mutation-tier', trigger: zergMutationMenu,
  mutationTier, source: { owner: 'self', selector: 'current-eligible-zerg' }, options: 'actual-source-options-only' });

function zergUnlockStage(fromTier, mutationTier, nextPowerId, passiveEffect, passiveObservation) {
  return {
    triggers: [use, start, { event: passiveEffect.trigger, owner: 'self' }],
    effects: [{ operation: 'unlock-zerg-mutation-tier', trigger: powerUse, fromTier, mutationTier },
      { operation: 'replace-hero-power-form', trigger: powerUse, nextPowerId },
      { operation: 'reduce-hero-power-price', trigger: ownerStart, amount: literal(1), affectedForm: 'current-unspent-form' },
      passiveEffect],
    receiptStatus: 'requires-source-linked-hero-power-form-change',
    observationRequired: ['fresh-legal-source-and-current-priced-cost', 'actual-payment-and-next-owned-power-form', passiveObservation],
  };
}
const handDiscoveries = {
  BG21_HERO_010p: { kind: 'discover-opponent-original', pool: { from: 'next-opponent-warband', form: 'original-copy' } },
  BG22_HERO_007p2: { kind: 'discover-current-tribe-minion', pool: { race: 'NAGA' } },
  BG23_HERO_306p: { kind: 'discover-last-combat-death', minimumRecruitRound: 3,
    pool: { from: 'minions-that-died-in-last-combat', form: 'original-copy' } },
  BG25_HERO_105p: { kind: 'discover-buddy', minimumTavernTier: 2, pool: { family: 'buddy' } },
  TB_BaconShop_HP_015: { kind: 'discover-magnetic-mech', minimumTavernTier: 4,
    pool: { race: 'MECH', requiredMechanic: 'MAGNETIC' } },
  TB_BaconShop_HP_064: { kind: 'discover-dragon', minimumTavernTier: 4, pool: { race: 'DRAGON' } },
  TB_BaconShop_HP_075: { kind: 'remove-for-lower-tier-discover',
    pool: { tierFrom: 'removed-minion-current-tier', tierDelta: -1 }, targets: friendlyBoardMinion },
};
const rotatingTribe = /^TB_BaconShop_HP_041(?:[a-df-l])?$/;
const turnChanged = 'owner-recruit-turn-changed';
const endTurn = 'owner-turn-end', combatStart = 'combat-start';
const combatEnded = 'owner-combat-ended', heroUpgradeSelected = 'hero-upgrade-selected';
const boardOrTavernMinion = { owner: 'self-or-tavern', zones: ['BOARD', 'SHOP'], type: 'MINION',
  count: 1, requiresCurrentLegalOptions: true };
const currentTier = { value: null, basis: 'current-owner-tavern-tier' };
const statChange = (attack, health, targets, duration = 'permanent') => ({
  operation: 'add-stats', trigger: powerUse, attack, health, targets, duration,
});
const statPower = (effect, details = {}) => ({
  triggers: [use], effects: [effect], duration: effect.duration,
  observationRequired: ['fresh-current-power-and-target', 'source-linked-primary-effect-receipt'], ...details,
});
const keywordPower = (keyword, duration) => statPower({ operation: 'grant-keyword', trigger: powerUse,
  keyword, targets: boardOrTavernMinion, duration }, { targets: boardOrTavernMinion });

function rotatingTierStat(axis, nextPowerId) {
  const primary = statChange(axis === 'attack' ? currentTier : literal(0), axis === 'health' ? currentTier : literal(0), boardOrTavernMinion);
  return statPower(primary, {
    triggers: [use, { event: turnChanged, owner: 'self' }], targets: boardOrTavernMinion,
    effects: [primary, { operation: 'switch-hero-power-form', trigger: turnChanged, nextPowerId }],
    limits: { perTurn: 2, reset: ownerStart },
    counter: { mode: 'uses-this-turn', used: { value: null, basis: 'current-hero-power-tag', tag: 'HEROPOWER_ACTIVATIONS_THIS_TURN' } },
    observationRequired: ['current-own-tavern-tier', 'current-power-use-count-and-form', 'fresh-legal-target-and-price',
      'source-linked-stat-change', 'actual-new-power-form'],
  });
}

function growingStatPower(event, threshold, initial, growth) {
  const primary = statChange(currentSlot(2, initial), currentSlot(2, initial), boardOrTavernMinion);
  return statPower(primary, {
    triggers: [use, { event, owner: 'self', ...(event === tavernCardBought ? { filter: { cardTypes: tavernCardTypes } } : {}) }],
    targets: boardOrTavernMinion,
    counter: { mode: 'qualifying-events-remaining', remaining: currentSlot(1, threshold), threshold, advanceOn: event, settleAt: 0 },
    effects: [primary, { operation: 'increase-hero-power-stat-amount', trigger: event,
      requiresCounter: 0, affectedSlot: 2, ...(growth != null ? { amount: literal(growth), resetTo: threshold } : {}) }],
    ...(growth == null ? { semanticUnresolved: ['exact-improvement-step-and-cycle-reset-unbound'] } : {}),
    observationRequired: ['current-primary-stat-slot', 'current-threshold-countdown', 'fresh-legal-target-and-price',
      'source-linked-stat-change', 'observed-next-stat-amount-after-qualifying-events'],
  });
}

function nextCombatDamage(damage, count) {
  const all = count === 'all';
  return { triggers: [use, { event: combatStart, owner: 'self', requiresArmedPower: true }], duration: 'next-combat-only', random: !all,
    effects: [{ operation: 'arm-next-combat-effect', trigger: powerUse },
      { operation: 'deal-minion-damage', trigger: combatStart, amount: literal(damage),
        targets: { owner: 'enemy', zone: 'BOARD', count, selector: all ? 'all' : 'random-distinct' } }],
    observationRequired: ['fresh-current-power-and-cost', 'source-linked-power-activation', 'actual-combat-damage-resolution'],
  };
}

const combatBoard = { owner: 'self', zone: 'BOARD', type: 'MINION' };
const enemyCombatBoard = { ...combatBoard, owner: 'enemy' };
const boardSpace = 'friendly-combat-board-space-available';
const combatKill = 'friendly-minion-kills-enemy-minion';
const combatSummon = 'friendly-minion-summoned-in-combat';
const avenge = 'combat-avenge-threshold-reached';
const combatFlanks = { ...combatBoard, selector: 'distinct-leftmost-and-rightmost-alive', count: 'up-to-two' };
const summonedCombatMinion = { ...combatBoard, selector: 'actual-summoned-friendly-minion', count: 1 };
const grantedDeathrattle = 'source-granted-deathrattle';
const combatCompanionDeathrattle = 'combat-companion-deathrattle';
const invocationChoice = 'combat-invocation-selected';
const invocationIds = [1, 2, 3, 4].map(stage => `BG22_HERO_001p_t${stage}`);
const combatAimSelected = 'combat-aim-option-selected';
const combatAimForms = [1, 2, 3, 4].map(stage => `BG22_HERO_000p_t${stage}`);
const openingMinion = (cardId, attack, health) => ({ operation: 'grant-opening-minion', trigger: openingMatch,
  cardId, count: 1, attack: literal(attack), health: literal(health), owner: 'self' });

function openingCompanion(cardId, attack, health, effect, requirements) {
  return {
    triggers: [{ event: openingMatch, owner: 'self', once: true }, { event: effect.trigger, owner: 'self', phase: 'combat' }],
    executionStatus: passive,
    effects: [openingMinion(cardId, attack, health),
    { companionCardId: cardId, duration: 'combat-only', ...effect }],
    observationRequired: ['actual-owned-starting-companion-and-zone', ...requirements],
  };
}

const combatTriggerRule = (event, effects, details = {}) => ({
  triggers: [{ event, owner: 'self' }],
  effects: effects.map(effect => ({ trigger: event, ...effect })),
  duration: 'combat-only', executionStatus: passive,
  observationRequired: ['current-combat-source-and-board', 'actual-source-linked-combat-result'], ...details,
});
const combatStartRule = (effects, details) => combatTriggerRule(combatStart, effects, details);
const armedInvocation = effect => combatStartRule([effect], {
  triggers: [{ event: combatStart, owner: 'self', requiresArmedInvocation: true }],
  observationRequired: ['actual-selected-and-armed-invocation', 'actual-source-linked-combat-result'],
});
const summonOnSpace = (operation, detail) => ({
  operation, trigger: boardSpace, count: 1, targets: { ...combatBoard, selector: 'available-combat-space' }, ...detail,
});
const copyOnCombatSpace = selector => ({
  triggers: [{ event: boardSpace, owner: 'self', minimumRecruitRound: 7 }],
  effects: [summonOnSpace('summon-copy', { source: { ...combatBoard, selector }, form: 'copy' })],
  duration: 'combat-only', executionStatus: passive,
  observationRequired: ['current-recruit-round', 'current-combat-source-minion', 'actual-board-space-and-copy-summon'],
});
const nextCombatResource = (event, effect, details = {}) => ({
  triggers: [use, { event, owner: 'self', requiresArmedPower: true }], duration: 'next-combat-only',
  effects: [{ operation: 'arm-next-combat-effect', trigger: powerUse }, { trigger: event, ...effect }],
  observationRequired: ['fresh-current-power-and-cost', 'source-linked-power-activation', 'actual-combat-and-hand-result'],
  ...details,
});
const snipe = selector => combatStartRule([{ operation: 'deal-minion-damage', amount: currentSlot(2),
  targets: { ...enemyCombatBoard, selector, count: 1 } }], {
  observationRequired: ['observed-current-aim-form', 'current-combat-damage-slot', 'actual-target-and-damage'],
});

function handDiscoveryRule(cardId, printed, dbfId) {
  const rotates = rotatingTribe.test(cardId), spec = handDiscoveries[cardId];
  if (!rotates && !spec) return null;
  const fixed = require('./card-catalog.json').records[cardId];
  if (!fixed || (dbfId != null && dbfId !== fixed.identity.dbfId)
    || plain(printed.templateText ?? printed.text) !== plain(fixed.printed.templateText ?? fixed.printed.text)) return null;
  const bound = require('../brain/hero-choice-opener').specForFacts(fixed);
  const kind = rotates ? 'discover-current-tribe-minion' : spec.kind;
  if (bound?.policy !== 'minion' || bound.kind !== kind) return null;
  const observedRace = bound.profile.effect.race;
  const pool = rotates ? (observedRace ? { race: observedRace } : { raceFrom: 'observed-current-power-form' }) : spec.pool;
  const triggers = [{ ...use,
    ...(spec?.minimumRecruitRound ? { minimumRecruitRound: spec.minimumRecruitRound } : {}),
    ...(spec?.minimumTavernTier ? { minimumTavernTier: spec.minimumTavernTier } : {}),
  }];
  const effects = [];
  if (spec?.targets) effects.push({ operation: 'remove-friendly-minion', trigger: powerUse,
    targets: spec.targets, grantsSaleGold: false });
  effects.push({ operation: 'open-discover-minion', trigger: powerUse, pool, count: 1,
    destinationAfterChoice: 'HAND', targets: hand });
  if (rotates) {
    triggers.push({ event: turnChanged, owner: 'self' });
    effects.push({ operation: 'rotate-discovery-tribe', trigger: turnChanged, raceFrom: 'observed-new-power-form' });
  }
  return { triggers, effects, choice: choice(kind, null),
    ...(spec?.targets ? { targets: spec.targets } : {}),
    observationRequired: ['actual-source-linked-discovery-offers', 'authoritative-selection', 'source-linked-hand-arrival',
      ...(spec?.targets ? ['actual-target-removal', 'current-target-tier'] : []),
      ...(rotates ? ['observed-current-rotating-power-form'] : [])],
  };
}

// Exact fixed hero-power templates. Current parameters, choice entries and
// payouts are supplied by their existing runtime observers.
const RULES = {
  BG20_HERO_100p: [80229, '在友方随从消灭敌人后，使其永久获得+1攻击力。',
    combatTriggerRule(combatKill, [{ operation: 'add-stats', attack: literal(1), health: literal(0),
      targets: { ...combatBoard, selector: 'surviving-friendly-killer', count: 1 }, duration: 'permanent' }], {
      duration: 'permanent',
      observationRequired: ['actual-enemy-death-attributed-to-friendly-killer', 'source-linked-permanent-attack-and-retained-identity'],
    })],
  BG22_HERO_305p: [82114, '复仇（4）：召唤一条{0}/{0}的雏龙，并使其立即发起攻击。此效果提升+1/+1。',
    combatTriggerRule(avenge, [{ operation: 'summon-minion', cardId: 'BG22_HERO_305t', count: 1,
      attack: currentSlot(1, 1), health: currentSlot(1, 1), immediateAttack: true,
      targets: { ...combatBoard, selector: 'available-combat-space' } },
    { operation: 'increase-future-summon-stats', attack: literal(1), health: literal(1), affectedSlot: 1 }], {
      counter: { mode: 'avenge', advanceOn: minionDied, threshold: 4, reset: 'each-cycle' },
      semanticUnresolved: ['blocked-summon-counter-and-cross-combat-writeback-unobserved'],
      observationRequired: ['actual-eligible-combat-deaths-and-current-whelp-size', 'actual-whelp-summon-and-attack', 'actual-next-whelp-size'],
    })],
  TB_BaconShop_HP_061: [61406, '战斗开始时：使所有随从永久获得+2攻击力。',
    combatStartRule([{ operation: 'add-stats', attack: literal(2), health: literal(0), duration: 'permanent',
      targets: { ...combatBoard, owner: 'both', count: 'all' } }], {
      duration: 'permanent',
      observationRequired: ['current-power-and-both-combat-boards', 'source-linked-permanent-attack-and-retained-identities'],
    })],
  TB_BaconShop_HP_069: [61851, '战斗开始时：你最左边和最右边的随从获得+2/+1并立即发起攻击。',
    combatStartRule([{ operation: 'add-stats', attack: literal(2), health: literal(1), targets: combatFlanks },
      { operation: 'force-minion-attacks', targets: combatFlanks, order: 'left-then-right', requiresAliveAtAttack: true }], {
      observationRequired: ['current-distinct-living-flank-identities', 'actual-flank-stat-changes-and-attacks'],
    })],
  TB_BaconShop_HP_107: [67554, '使你在战斗阶段中召唤的随从获得+1/+2和嘲讽。',
    combatTriggerRule(combatSummon, [{ operation: 'grant-keyword', keyword: 'TAUNT', targets: summonedCombatMinion },
      { operation: 'add-stats', attack: literal(1), health: literal(2), targets: summonedCombatMinion }], {
      observationRequired: ['actual-combat-summon-identity', 'source-linked-taunt-and-stat-changes'],
    })],
  BG20_HERO_101p: [70957, '选择酒馆中的一个随从，将其属性值变为2并置入你的手牌。', {
    triggers: [use], targets: tavernMinion,
    effects: [{ operation: 'set-stats', trigger: powerUse, attack: literal(2), health: literal(2), targets: tavernMinion },
      stockTransfer(tavernMinion)],
    observationRequired: ['fresh-legal-shop-target-and-hand-capacity', 'source-linked-transfer-or-merge', 'actual-incoming-two-two-stats'],
  }],
  BG20_HERO_102p: [71455, '酒馆中的随从拥有+{1}/+{1}。在你购买3个随从后提升此效果。（还剩{0}个！）', {
    triggers: [{ event: shopMinionStats, owner: 'self' }, { event: minionBought, owner: 'self', from: 'SHOP' }],
    executionStatus: 'passive-modifier', counter: growthCountdown(minionBought, 3, { resetTo: 3 }),
    effects: [{ operation: 'apply-tavern-minion-stat-aura', trigger: shopMinionStats,
      attack: currentSlot(2, 1), health: currentSlot(2, 1), includedInObservedStats: true,
      targets: { owner: 'tavern', zone: 'SHOP', type: 'MINION', count: 'all' } },
    { operation: 'increase-tavern-minion-stat-aura', trigger: minionBought, requiresCounter: 0, slot: 2,
      attack: literal(1), health: literal(1), targets: { owner: 'tavern', zone: 'SHOP', type: 'MINION',
        selector: 'remaining-shop-minions-after-purchase', count: 'all' } }],
    observationRequired: ['actual-minion-purchase', 'current-owned-power-countdown-and-strength',
      'actual-counter-and-remaining-shop-stat-changes'],
  }],
  BG20_HERO_103p: [71459, '获取2张鲜血宝石。（每回合两次。）',
    generatedHandResource('generate-blood-gems', {
      limits: { perTurn: 2, reset: ownerStart },
      counter: { mode: 'uses-this-turn', used: { value: null, basis: 'current-hero-power-tag', tag: 'HEROPOWER_ACTIVATIONS_THIS_TURN' } },
      observations: ['current-power-use-count', 'current-blood-gem-copy-effects-and-hand-space'],
    })],
  BG26_HERO_104p: [99034, '每3个回合，在回合结束时获取你最左边的手牌的一张原始版复制。（还剩{0}回合！）@每3个回合，在回合结束时获取你最左边的手牌的一张原始版复制。（就是这回合！）', {
    triggers: [{ event: endTurn, owner: 'self' }], executionStatus: passive,
    counter: { mode: 'turns-remaining', remaining: currentSlot(1, 3), cadence: 3, dueAt: 1, resetTo: 3, resetEvenWhenSkipped: true },
    effects: [{ operation: 'copy-original-hand-card', trigger: endTurn, requiresCounter: 1, count: 1, form: 'original-copy',
      source: { owner: 'self', zone: 'HAND', selector: 'leftmost-at-trigger' }, destination: 'HAND', targets: hand,
      skipWhen: ['empty-hand', 'hand-full'] }],
    observationRequired: ['current-three-turn-countdown', 'actual-ordered-hand-at-trigger', 'source-linked-original-copy-arrival'],
  }],
  BG28_HERO_801p: [110472, '随机获取一张酒馆法术牌。', generatedHandResource('generate-random-tavern-spell')],
  BG30_HERO_304p: [113311, '在第5回合，选择一项小型饰品并购买。（还剩{0}回合！）@在第5回合，选择一项小型饰品并购买。（已完成！）',
    paidTrinketOpening(5, 'LESSER_TRINKET')],
  BG31_HERO_005p: [117410, '每局对战限一次。召唤一个友方随从的一个完全相同的复制。@每局对战限一次。召唤一个友方随从的一个完全相同的复制。（时空扭曲随从除外。）', {
    triggers: [use], limits: { perMatch: 1 }, targets: friendlyBoardMinion,
    effects: [{ operation: 'summon-exact-minion-copy', trigger: powerUse, count: 1, source: friendlyBoardMinion,
      destination: 'BOARD', boardSlotsRequired: 1, retains: ['observed-form', 'observed-stats', 'observed-keywords', 'modeled-effect-layers'],
      restrictedByCurrentVariant: { excludedFlag: 'BACON_TIMEWARPED', when: 'timewarp-exclusion-text-observed' },
      acquisition: 'actual-board-summon-with-native-merge-when-eligible' }],
    observationRequired: ['fresh-legal-owned-target-and-board-capacity', 'actual-source-linked-exact-copy-or-native-merge-and-arrival'],
  }],
  BG31_HERO_802p: [119196, '对战开始时，从2个星灵随从中选择一个，在你购买14张牌后才可使用。（还剩{0}张！）@对战开始时，从2个星灵随从中选择一个，在你购买14张牌后才可使用。（已完成！）',
    lockedOpeningReward('choose-protoss-minion', 2, { cardType: 'MINION', family: 'protoss' }, tavernCardBought, 14,
      { qualifyingCardTypes: tavernCardTypes, decrementBy: 'each-actual-purchased-card' })],
  BG31_HERO_811p: [120362, '解锁等级2的异虫。每个回合，消耗的铸币都会减少（1）枚。被动：开局时拥有一个2/2的幼虫。',
    zergUnlockStage(1, 2, 'BG31_HERO_811p2', openingMinion('BG31_HERO_811t', 2, 2), 'actual-starting-larva-and-zone')],
  BG31_HERO_811p2: [120363, '解锁等级3的异虫。每个回合，消耗的铸币都会减少（1）枚。被动：你的异虫可以变异为等级2的异虫。',
    zergUnlockStage(2, 3, 'BG31_HERO_811p3', zergMutationAccess(2), 'actual-source-specific-tier-two-mutation-options')],
  BG31_HERO_811p3: [120364, '你的异虫可以变异为等级3的异虫。', {
    triggers: [{ event: zergMutationMenu, owner: 'self' }], executionStatus: passive,
    effects: [zergMutationAccess(3)],
    observationRequired: ['current-owned-third-form', 'actual-source-specific-tier-three-mutation-options', 'actual-selected-mutation-result'],
  }],
  BG32_HERO_002p: [120650, '在第8回合，选择一项大型饰品并购买。（还剩{0}回合！）@在第8回合，选择一项大型饰品并购买。（已完成！）',
    paidTrinketOpening(8, 'GREATER_TRINKET')],
  BG33_HERO_001p_ALT: [129164, '在{1}个友方随从攻击后，获取一份三连奖励。（还剩{0}个！）',
    countedReward(friendlyMinionAttack, { mode: 'friendly-attacks-remaining', remaining: currentSlot(1, 15), threshold: currentSlot(2, 15),
      resetToSlot: 2, overflowCarry: true, repeat: 'unbounded' },
    { operation: 'generate-card', cardId: 'TB_BaconShop_Triples_01', count: 1, destination: 'HAND', targets: hand,
      rewardTierFormula: 'min(6, ownerTavernTier + 1)' },
    ['actual-current-friendly-attacker-progress-and-threshold', 'actual-source-linked-triple-reward-arrival'], {
      triggers: [{ event: friendlyMinionAttack, owner: 'self', filter: { role: 'attacker', phase: 'combat' } }],
    })],
  BG34_HERO_000p: [127697, '在第8回合，前往大型时空扭曲。（还剩{0}回合！）@在第8回合，前往大型时空扭曲。（已结束！）',
    timewarpOpening(8, 'GREATER')],
  BG34_HERO_001p: [126538, '刷新酒馆，使其中变为酒馆法术牌。',
    shopRefresh({ cardType: 'BATTLEGROUND_SPELL', selector: 'all-stock', random: true }, { random: true })],
  BG34_HERO_002p: [126533, '你只需2个复制即可将随从变为金色。使用金色随从不会获取三连奖励，改为获取酒馆币。', {
    triggers: [{ event: comparableMinionAcquired, owner: 'self' }, { event: goldenMinionPlayed, owner: 'self', from: 'HAND' }],
    executionStatus: passive,
    effects: [{ operation: 'set-golden-merge-copy-threshold', trigger: comparableMinionAcquired, requiredCopies: 2,
      scope: 'ordinary-owned-eligible-minion-copies' },
    { operation: 'replace-golden-play-reward', trigger: goldenMinionPlayed, replaces: 'triple-discover', count: 1,
      cardId: 'BG28_810', destination: 'HAND', targets: hand }],
    observationRequired: ['current-active-hero-power', 'actual-eligible-owned-forms-and-merge', 'source-linked-golden-play-coin-arrival'],
  }],
  BG34_HERO_004p: [129174, '在第5回合，前往小型时空扭曲。（还剩{0}回合！）@在第5回合，前往小型时空扭曲。（已结束！）',
    timewarpOpening(5, 'LESSER')],
  BG35_HERO_001p: [129685, '在第4回合，发现两项英雄技能以替换本技能。（还剩{0}回合！）@在第4回合，发现两项英雄技能以替换本技能。（已完成！）',
    scheduledOpening(4, [{ operation: 'open-hero-power-discover', requestedSelectionCount: 2 }, {
      operation: 'replace-source-hero-power-with-selected-powers', trigger: scheduledOfferSelected,
      requestedCount: 2, selection: 'authoritative-current-offers', source: 'current-owned-scheduled-form',
    }], {
      choice: { ...choice('replace-with-two-hero-powers', null), required: null, totalSelected: 2 }, followUp: [actualScheduledSelection],
      semanticUnresolved: ['two-power-choice-staging-and-replacement-receipt-unbound'],
      observations: ['actual-sequence-of-choice-stages', 'actual-selected-and-currently-owned-powers'],
    })],
  BG36_HERO_002p: [134505, '随机获取2张随从牌。当你使用其中一张时，弃掉另一张。@随机获取2张随从牌。当你使用或传递其中一张时，弃掉另一张。',
    generatedHandResource('generate-coupled-random-minions', {
      triggers: [use, { event: 'linked-own-member-played', owner: 'self' },
        { event: 'linked-own-member-passed', owner: 'self', mode: 'duos' }],
      generation: { group: 'one-source-linked-generation' },
      after: [{ operation: 'discard-retained-linked-partner', trigger: 'linked-own-member-played', count: 1 },
        { operation: 'discard-retained-linked-partner', trigger: 'linked-own-member-passed', mode: 'duos', count: 1 }],
      observations: ['actual-retained-link-members', 'actual-member-use-and-other-member-discard'],
      semanticUnresolved: ['linked-merged-member-use-unbound', 'duos-transfer-and-discard-receipt-unbound'],
    })],
  BG36_HERO_000p: [134503, '弃一张牌以随机获取一张畸变怪。', {
    triggers: [use], random: true,
    targets: { owner: 'self', zone: 'HAND', selector: 'current-legal-owned-card', count: 1, requiresCurrentLegalOptions: true },
    effects: [{ operation: 'discard-owned-hand-card', trigger: powerUse, count: 1,
      targets: { owner: 'self', zone: 'HAND', selector: 'current-selected-legal-card' } },
      generatedOwnedHand({ cardType: 'MINION', race: 'ABERRATION', effectiveTypes: ['ABERRATION', 'ALL'], random: true,
        requiresActualDiscard: true, capacityTiming: 'after-actual-discard-and-associated-effects' })],
    observationRequired: ['fresh-current-power-price-and-legal-owned-discard', 'actual-discard-and-callback-effects',
      'actual-source-linked-aberration-arrival'],
  }],
  BG36_HERO_101p: [heroSchedules.BG36_HERO_101p.dbfId,
    '对战开始时，发现一张具有黑暗之赐的等级5的随从牌。该随从牌会在第7回合解锁。（还剩{0}回合！）@对战开始时，发现一张具有黑暗之赐的等级5的随从牌。该随从牌会在第7回合解锁。（已完成！）',
    lockedOpeningDiscovery(heroSchedules.BG36_HERO_101p)],
  BG36_HERO_105p: [heroSchedules.BG36_HERO_105p.dbfId, '每4个回合，发现一张具有黑暗之赐的随从牌。（还剩{0}回合！）',
    scheduledDiscovery(heroSchedules.BG36_HERO_105p, 'discover-dark-gift-minion', { cardType: 'MINION', darkGift: true,
      tiersByRound: discoverOfferPolicy.publishedMinions.tiersByRound, source: discoverOfferPolicy.publishedMinions.source })],
  TB_BaconShop_HP_011: [57555, '选择酒馆中的一个随从，另选一个更高等级的随从将其替换。', {
    triggers: [use, { event: selectedShopOffer, owner: 'self', requiresCurrentLegalOptions: true }], targets: tavernMinion,
    choice: choice('discover-higher-tier-shop-replacement', null), random: true,
    effects: [{ operation: 'open-shop-replacement-choice', trigger: powerUse,
      pool: { cardType: 'MINION', tier: { basis: 'strictly-above-current-target-tier' } }, targets: tavernMinion },
    { operation: 'replace-selected-shop-slot', trigger: selectedShopOffer,
      replacement: 'authoritative-selected-offer', destination: 'SHOP', targets: tavernMinion, requiresPurchase: true }],
    receiptStatus: 'actual-source-choice-and-payout-contract-modeled',
    observationRequired: ['fresh-legal-shop-target-and-tier', 'actual-offers-and-authoritative-selection', 'actual-selected-card-in-target-shop-slot'],
  }],
  TB_BaconShop_HP_014: [57945, '随从消耗（2）枚铸币。酒馆中提供的随从减少一个，且每回合结束时都会冻结。', {
    triggers: [{ event: purchaseQuote, owner: 'self', filter: { cardType: 'MINION' } },
      { event: tavernStockCreated, owner: 'self' }, { event: endTurn, owner: 'self' }], executionStatus: 'passive-modifier',
    effects: [{ operation: 'set-tavern-purchase-price', trigger: purchaseQuote, basePrice: literal(2), cardType: 'MINION' },
      { operation: 'modify-tavern-minion-count', trigger: tavernStockCreated, delta: -1 },
      { operation: 'freeze-shop-stock', trigger: endTurn, targets: { owner: 'tavern', zone: 'SHOP', selector: 'actual-remaining-stock', count: 'all' } }],
    observationRequired: ['actual-final-minion-cost-and-stock-after-other-modifiers', 'actual-end-turn-frozen-remaining-stock'],
  }],
  TB_BaconShop_HP_028: [58537, '刷新酒馆，其中包含两个比当前酒馆等级高一级的随从。',
    shopRefresh({ guaranteedCount: 2, cardType: 'MINION', tier: { ...currentTier, offset: 1 }, random: true }, {
      random: true, semanticUnresolved: ['empty-next-tier-shop-pool-fallback-unbound'],
      observationRequired: ['fresh-current-power-and-price', 'current-tavern-tier-and-eligible-pool', 'actual-replacement-shop-stock-and-prices'],
    })],
  TB_BaconShop_HP_033: [59201, '开局时拥有一个具有烈毒和全部随从类型的2/2的融合怪。', {
    triggers: [{ event: openingMatch, owner: 'self', once: true }], executionStatus: passive,
    effects: [{ ...openingMinion('TB_BaconShop_HP_033t', 2, 2), keywords: ['VENOMOUS'], effectiveTypes: ['ALL'] }],
    observationRequired: ['actual-owned-amalgam-identity-variant-and-opening-zone'],
  }],
  TB_BaconShop_HP_036: [59808, '在友方随从造成150点伤害后，打开一道通往扭曲虚空的传送门！（还剩@点！）',
    thresholdPowerUnlock(friendlyMinionDamage,
      growthCountdown(friendlyMinionDamage, 150, { decrementBy: 'actual-qualifying-friendly-minion-damage', settleCondition: 'remaining-at-or-below-zero' }),
      'TB_BaconShop_HP_036t', 'exact-damage-qualification-and-portal-form-change-unbound')],
  TB_BaconShop_HP_037a: [59863, '战斗开始时：使每个类型的各一个友方随从获得+{2}/+{2}。（在你花掉10枚铸币后提升！）@战斗开始时：使每个类型的各一个友方随从获得+{2}/+{2}。（花掉{0}枚铸币即可提升！）', {
    triggers: [{ event: goldSpent, owner: 'self' }, { event: combatStart, owner: 'self' }],
    executionStatus: passive,
    counter: growthCountdown(goldSpent, 10, { decrementBy: 'actual-qualifying-gold-spent', settleCondition: 'remaining-at-or-below-zero',
      overflowCarry: true, resetTo: 10 }),
    effects: [{ operation: 'increase-combat-buff-strength', trigger: goldSpent, requiresCounter: 0, slot: 3, amount: literal(1), resetTo: 10 },
      { operation: 'add-stats', trigger: combatStart, attack: currentSlot(3, 1), health: currentSlot(3, 1),
        attachmentCardId: 'TB_BaconShop_HP_037te2',
        targets: { ...combatBoard, selector: 'one-per-current-eligible-type' }, duration: 'combat-only' }],
    observationRequired: ['current-spend-progress', 'observed-current-combat-strength', 'actual-selected-combat-minions-and-buffs'],
  }],
  TB_BaconShop_HP_040: [59832, '随机偷取酒馆中的一个随从，使其生命值翻倍。', {
    triggers: [use], random: true,
    effects: [stockTransfer({ ...tavernMinion, selector: 'random-current-stock-minion', requiresCurrentLegalOptions: false }, { random: true }),
      { operation: 'multiply-stat', trigger: powerUse, stat: 'health', multiplier: 2, basis: 'current-stock-max-health-before-transfer',
        targets: { owner: 'self', selector: 'actual-incoming-minion-before-any-merge', count: 1 } }],
    observationRequired: ['current-shop-minion-stock-and-hand-capacity', 'actual-source-linked-incoming-minion-or-merge', 'actual-doubled-incoming-max-health'],
  }],
  TB_BaconShop_HP_042: [59860, '当你使用随从牌时，使其获得一顶+1/+1的帽子。帽子会在出售随从时传递给一个友方随从。', {
    triggers: [{ event: 'minion-played', owner: 'self', from: 'HAND' }, { event: minionSold, owner: 'self' }],
    duration: 'permanent', executionStatus: passive,
    effects: [{ operation: 'add-stats', trigger: 'minion-played', attack: literal(1), health: literal(1),
      targets: { owner: 'self', zone: 'BOARD', selector: 'actual-played-minion', count: 1 },
      retainedAttachmentCardId: 'TB_BaconShop_HP_042e' },
    { operation: 'transfer-attached-stat-bonus', trigger: minionSold, attachmentCardId: 'TB_BaconShop_HP_042e',
      amountFrom: 'actual-source-linked-hat-attack-and-health-counters',
      targets: { owner: 'self', zone: 'BOARD', selector: 'actual-remaining-friendly-recipient' } }],
    semanticUnresolved: ['recipient-choice-and-multiple-hat-transfer-allocation-unbound', 'magnetic-entry-recipient-and-order-unbound'],
    observationRequired: ['same-owned-power-and-actual-played-minion', 'actual-hat-attachment-growth',
      'source-linked-sale-and-retained-hat-recipients'],
  }],
  TB_BaconShop_HP_044: [59891, '跳过你的前两个回合，然后发现等级3和等级4的随从各一个。',
    skippedOpeningDiscovery(2, { event: scheduledOwnerOpening, owner: 'self', recruitRound: 3, once: true }, [3, 4], {
      unresolved: ['actual-multiple-openings-order-and-owned-minion-receipts-unbound'],
    })],
  TB_BaconShop_HP_049: [60285, '偷取酒馆中的一张牌。受到2点伤害。', {
    triggers: [use], targets: tavernCard,
    effects: [stockTransfer(tavernCard), { operation: 'damage-hero', trigger: powerUse, amount: literal(2),
      targets: { owner: 'self', zone: 'HERO', count: 1 }, timing: 'same-activation', damagePolicy: 'armor-first' }],
    observationRequired: ['fresh-legal-shop-target-current-cost-and-hand-capacity', 'current-hero-health-and-armor',
      'actual-source-linked-transfer-or-merge', 'actual-source-linked-damage-and-hero-damage-triggers'],
  }],
  TB_BaconShop_HP_052: [60378, '将一张牌随机替换为一张等级相同的牌。（每回合可使用两次。）', {
    triggers: [use], random: true,
    targets: { owner: 'self-or-tavern', zones: ['BOARD', 'HAND', 'SHOP'], cardTypes: tavernCardTypes,
      count: 1, requiresCurrentLegalOptions: true },
    limits: { perTurn: 2, reset: ownerStart },
    effects: [{ operation: 'replace-card-in-place', trigger: powerUse, count: 1, random: true,
      replacementType: 'same-card-type', baseTier: { value: null, basis: 'current-target-tier' },
      tierModifiers: 'current-source-bound-arcane-alteration-modifier', destination: 'current-target-slot' }],
    observationRequired: ['current-power-use-count', 'fresh-legal-card-target-and-tier-modifiers', 'actual-replacement-or-merge'],
  }],
  TB_BaconShop_HP_057: [60450, '对战开始时，发现一个英雄技能。',
    matchOpeningChoice('discover-hero-power', 3, { operation: 'open-hero-power-discover', cardType: 'HERO_POWER' },
      { operation: 'adopt-selected-hero-power', count: 1, destination: 'primary-hero-power-slot', replacesSource: true }, {
        semanticUnresolved: ['opening-hero-power-eligible-pool-and-selection-distribution-unbound'],
        observations: ['actual-selected-and-active-hero-power-form'],
      })],
  TB_BaconShop_HP_062: [61408, '每当酒馆刷新时，总会额外提供一条龙。',
    afterTavernRefresh([{ operation: 'add-shop-minion', destination: 'SHOP', count: 1, extraStock: true,
      cardType: 'MINION', pool: { race: 'DRAGON', selector: 'current-eligible-shop-stock-pool' } }], {
      observations: ['actual-extra-dragon-entity-and-its-price'],
    })],
  TB_BaconShop_HP_068: [61919, '选择酒馆中的一张牌锁入你的手牌，2回合后解锁。', {
    triggers: [use, { event: handUnlockDue, owner: 'self' }], targets: tavernCard,
    effects: [stockTransfer(tavernCard, { playable: false, unlockAfterTurns: 2 }),
    { operation: 'unlock-retained-hand-card', trigger: handUnlockDue,
      targets: { owner: 'self', zone: 'HAND', selector: 'original-locked-shop-card' } }],
    observationRequired: ['fresh-legal-shop-target-and-hand-capacity', 'source-linked-locked-shop-transfer', 'fresh-play-options-after-unlock'],
  }],
  TB_BaconShop_HP_074: [62250, '挖出一个金色随从！（还要挖@次）', {
    triggers: [use], random: true,
    counter: { mode: 'digs-remaining', remaining: currentSlot(1, 4), advanceOn: powerUse, delta: -1 },
    effects: [{ operation: 'generate-card', trigger: powerUse, whenRemainingBeforeUse: 1,
      cardType: 'MINION', form: 'golden', count: 1, random: true, destination: 'HAND', targets: hand }],
    semanticUnresolved: ['eligible-random-golden-pool-and-post-payout-counter-reset-unbound'],
    observationRequired: ['actual-current-dig-counter-and-price', 'hand-space-when-golden-due', 'source-linked-counter-and-golden-child'],
  }],
  TB_BaconShop_HP_077: [63162, '刷新酒馆，使其中的随从变为你上一个对手战队随从的原始版复制。',
    shopRefresh({ cardType: 'MINION', source: 'previous-opponent-warband', form: 'original-copy' }, {
      observationRequired: ['fresh-current-power-and-price', 'actual-previous-opponent-identity', 'actual-replacement-shop-stock-and-prices'],
    })],
  TB_BaconShop_HP_080: [63320, '在一个其他英雄死亡后，从其战队中发现一个随从。保留所有附加效果。',
    triggeredMinionChoice({ event: 'other-hero-eliminated', owner: 'self' }, 'discover-eliminated-hero-minion', {
      pool: { cardType: 'MINION', basis: 'actual-eliminated-other-heros-warband' },
      emptyWarbandFallback: { definitionCardId: 'TB_BaconShop_HP_080t', requiresObservedOffer: true },
    }, { retained: 'all-observed-source-minion-enchantments' }, {
      semanticUnresolved: ['eliminated-warband-order-fallback-and-copied-attachment-receipts-unbound'],
    })],
  TB_BaconShop_HP_081: [63600, '猜测下一场战斗中获胜的玩家。如果猜中，获取3张酒馆币。',
    combatGuess('guess-combat-winner', { subject: 'player', matchup: 'actual-offered-next-combat' }, {
      reward: 3, settlement: wagerCombatSettled,
      semanticUnresolved: ['actual-wager-matchup-menu-and-combat-result-payout-unbound'],
    })],
  TB_BaconShop_HP_084: [63607, '将一个非金色的友方随从和酒馆中随机一个随从交换。', {
    triggers: [use], targets: { ...friendlyBoardMinion, form: 'non-golden' }, random: true,
    effects: [{ operation: 'exchange-board-and-shop-minions', trigger: powerUse, form: 'same-entities',
      outgoing: { ...friendlyBoardMinion, form: 'non-golden', destination: 'SHOP' },
      incoming: { ...tavernMinion, selector: 'random-current-stock', destination: 'BOARD' } }],
    observationRequired: ['fresh-legal-non-golden-board-target', 'current-visible-shop-minions', 'actual-both-moves-or-native-merge'],
  }],
  TB_BaconShop_HP_085: [64401, '获取一张灯笼火光。灯笼火光可以使一个随从获得等同于你当前等级的属性值。',
    generatedHandResource('generate-lantern-light', {
      generation: { generatedCardUse: { trigger: 'separate-owned-spell-cast', operation: 'add-stats',
        attack: currentTier, health: currentTier, targets: boardOrTavernMinion } },
      observations: ['current-tavern-tier-and-spell-quality-at-cast'],
    })],
  TB_BaconShop_HP_085t: [122960, '你的酒馆法术使随从额外获得+{1}/+{1}。每3个回合，在回合开始时，提升此效果。（还剩{0}个回合！）', {
    triggers: [start, { event: tavernSpellStats, owner: 'self' }], executionStatus: 'passive-modifier',
    counter: growthCountdown(ownerStart, 3, { cadence: 3, resetTo: 3 }),
    effects: [{ operation: 'modify-tavern-spell-stat-effect', trigger: tavernSpellStats,
      attack: currentSlot(2, 1), health: currentSlot(2, 1), targets: { type: 'MINION', selector: 'actual-spell-stat-recipients' } },
    { operation: 'increase-tavern-spell-stat-modifier', trigger: ownerStart, requiresCounter: 0, slot: 2,
      amount: literal(1), resetTo: 3, writeback: ['player-tavern-spell-stat-buffs', 'eligible-tavern-spell-script-slots'] }],
    observationRequired: ['actual-current-turn-countdown-and-spell-modifier', 'actual-tavern-spell-stat-effect-and-recipients',
      'actual-periodic-modifier-change'],
  }],
  TB_BaconShop_HP_101: [64481, '酒馆中加入了暗月奖券！收集3张，发现一个你当前等级的随从。', {
    triggers: [{ event: tavernStockCreated, owner: 'self' }, { event: darkmoonTicketCollected, owner: 'self' }], executionStatus: passive,
    counter: { mode: 'collected-tickets', value: null, threshold: 3, basis: 'actual-source-linked-count', advanceOn: darkmoonTicketCollected },
    choice: choice('discover-current-tier-minion', null),
    effects: [{ operation: 'attach-darkmoon-tickets-to-shop-stock', trigger: tavernStockCreated, destination: 'SHOP',
      attachmentCardId: 'TB_BaconShop_HP_101e' },
    { operation: 'offer-current-tier-discover-reward', trigger: darkmoonTicketCollected, requiresCounter: 3,
      cardType: 'MINION', tier: currentTier, count: 1, destinationAfterChoice: 'HAND' }],
    semanticUnresolved: ['ticket-placement-frequencies-collection-and-counter-reset-unbound', 'prize-arrival-versus-direct-discover-staging-unbound'],
    observationRequired: ['actual-ticketed-shop-stock-and-source-linked-collection', 'actual-current-ticket-counter',
      'actual-tier-offers-selection-and-owned-reward'],
  }],
  TB_BaconShop_HP_104: [66246, '在回合结束时，使一个友方随从获得+1/+1。重复@次。（每回合都会提升！）', {
    triggers: [use, { event: endTurn, owner: 'self', requiresArmedPower: true }, start],
    counter: { mode: 'repeat-count', repeats: currentSlot(1), advancesOn: ownerStart },
    effects: [{ operation: 'arm-end-turn-effect', trigger: powerUse, targetless: true },
      { operation: 'add-stats', trigger: endTurn, attack: literal(1), health: literal(1),
        applications: { initial: 1, repeats: currentSlot(1) },
        targets: { owner: 'self', zone: 'BOARD', type: 'MINION', selector: 'client-selected-for-each-application', count: 1 } },
      { operation: 'increase-repeat-counter', trigger: ownerStart, slot: 1 }],
    semanticUnresolved: ['exact-repeat-step-and-source-linked-end-turn-buff-allocation-unbound'],
    observationRequired: ['current-legal-targetless-power-priced-cost-and-repeat-count', 'actual-paid-arming',
      'actual-end-turn-recipients-and-retained-stats', 'actual-next-turn-repeat-count'],
  }],
  TB_BaconShop_HP_702t: [122959, '消灭一个友方亡灵以随机获取一张亡灵牌。（等级2时解锁。）',
    generatedHandResource('destroy-undead-for-undead', {
      targets: { ...friendlyBoardMinion, effectiveTypes: ['UNDEAD', 'ALL'] },
      minimumTavernTier: 2,
      before: [{ operation: 'destroy-friendly-minion', trigger: powerUse,
        targets: { ...friendlyBoardMinion, effectiveTypes: ['UNDEAD', 'ALL'] }, saleGold: false }],
      generation: { requiresSuccessfulDestruction: true, capacityTiming: 'after-native-death-effects' },
      observations: ['fresh-legal-current-undead-target', 'source-linked-destruction-and-native-death-effects'],
    })],
  BG20_HERO_283p: [75703, '选择一条新航线，完成飞行时获得特效！', {
    triggers: [use], choice: choice('flight-route', 3),
    effects: [{ operation: 'open-flight-route-choice', trigger: powerUse,
      offerCardIds: ['BG20_HERO_283p_t1', 'BG20_HERO_283p_t2', 'BG20_HERO_283p_t3'] }],
    observationRequired: ['current-flight-menu', 'source-linked-scheduled-stage'],
  }],
  BG20_HERO_283p_t1: [75704, '1回合后，随机获取一张消耗1枚铸币的酒馆法术牌。（还剩@回合！）',
    flight(1, { operation: 'generate-card', cardType: 'BATTLEGROUND_SPELL', printedCost: 1,
      destination: 'HAND', count: 1, random: true, targets: hand }, { random: true })],
  BG20_HERO_283p_t2: [75705, '2回合后，获得2枚铸币。（还剩@回合！）',
    flight(2, { operation: 'gain-gold', amount: literal(2), targets: player })],
  BG20_HERO_283p_t3: [75706, '3回合后，发现一个你当前等级的随从。（还剩@回合！）',
    flight(3, { operation: 'open-discover-minion', tier: 'current-tavern-tier-at-settlement', count: 1,
      destinationAfterChoice: 'HAND' }, { choice: choice('discover-current-tier-minion', null) })],
  BG20_HERO_202p: [71909, '在每个回合开始时，从2个新英雄技能中选择一个。',
    startRule([{ operation: 'open-hero-power-choice', choiceCount: 2 }], {
      choice: choice('replacement-hero-power', 2), observationRequired: [...opening, 'current-new-power-menu'],
    })],
  BG20_HERO_242p: [68130, '在你购买总计20级的卡牌后，获取一份三连奖励。（还剩@级！）',
    countedReward(tavernCardBought, { mode: 'purchased-tiers-remaining', threshold: 20, remaining: currentSlot(1, 20),
      decrementBy: 'purchased-card-current-tavern-tier', payoutCondition: 'remaining-at-or-below-zero' },
    { operation: 'generate-card', count: 1, cardId: 'TB_BaconShop_Triples_01', destination: 'HAND', targets: hand },
    ['current-purchased-tier-progress', 'actual-purchased-card-tavern-tier', 'source-linked-triple-reward-arrival', 'actual-counter-after-payout'], {
      triggers: [{ event: tavernCardBought, owner: 'self', filter: { cardTypes: tavernCardTypes } }],
    })],
  BG20_HERO_280p5: [104875, '每回合一次：在你购买3个随从后，获取所购买的一个随从的一张原始版复制。（还剩{0}个！）@每回合一次：在你购买3个随从后，获取所购买的一个随从的一张原始版复制。（已获取！）',
    countedReward(minionBought, { mode: 'minion-purchases-remaining', threshold: 3, remaining: currentSlot(1, 3),
      chargesRemaining: currentSlot(2, 1), resetOn: ownerStart },
    { operation: 'copy-original-purchased-minion', selection: 'one-of-own-qualifying-purchases-this-turn',
      count: 1, destination: 'HAND', targets: hand },
    ['current-purchase-progress-and-charge', 'actual-reward-card-from-purchases', 'source-linked-hand-arrival'], {
      limits: { perTurn: 1, reset: ownerStart },
    })],
  BG20_HERO_282p: [77911, '战斗开始时：使你攻击力最低的随从获得“亡语：使你的其他随从获得本随从的属性值。”',
    combatStartRule([{ operation: 'grant-deathrattle', attachmentCardId: 'BG20_HERO_282e2',
      targets: { ...combatBoard, selector: 'lowest-attack', count: 1, tieBreaker: 'random' } },
    { operation: 'add-stats', trigger: grantedDeathrattle, attachmentCardId: 'BG20_HERO_282e2',
      attack: { value: null, basis: 'dying-carrier-current-maximum-attack' },
      health: { value: null, basis: 'dying-carrier-current-maximum-health' },
      targets: { ...combatBoard, selector: 'other-surviving-friendly-minions', count: 'all' } }], {
      triggers: [{ event: combatStart, owner: 'self' }, { event: grantedDeathrattle, owner: 'self' }],
      random: true,
    })],
  BG21_HERO_000p: [73941, '随机使{2}个友方随从获得+{0}/+{1}。被动：在每场战斗后，选择一项提升。@随机使{2}个友方随从获得+{0}/+{1}。被动：在每场战斗后，选择一项提升。', {
    triggers: [use, { event: combatEnded, owner: 'self' }, { event: heroUpgradeSelected, owner: 'self', requiresCurrentLegalOptions: true }],
    choice: choice('hero-power-upgrade', null), random: true, duration: 'permanent',
    effects: [statChange(currentSlot(1, 1), currentSlot(2, 1), {
      owner: 'self', zone: 'BOARD', type: 'MINION', selector: 'distinct-random-eligible-minions',
      count: currentSlot(3, 1), limit: 'current-eligible-recipient-count',
    }), { operation: 'open-hero-power-upgrade-offer', trigger: combatEnded },
    { operation: 'apply-current-hero-power-upgrade', trigger: heroUpgradeSelected, selection: 'authoritative-current-option',
      observeResultingSlots: [1, 2, 3] }],
    semanticUnresolved: ['natural-post-combat-upgrade-offer-and-current-slot-change-unbound'],
    observationRequired: ['actual-legal-power-cost-and-three-current-parameters', 'actual-random-recipient-set-and-stats',
      'authoritative-upgrade-selection-and-actual-changed-parameters'],
  }],
  BG21_HERO_020p: [77434, '将一个随从投入你的锅中。当你集齐3个随从时，从它们的类型中发现一个随从。（还剩@个！）', {
    triggers: [use, { event: potOfferSelected, owner: 'self', requiresCurrentLegalOptions: true }], targets: boardOrTavernMinion, random: true,
    counter: { mode: 'pot-minions-remaining', remaining: currentSlot(1, 3), threshold: 3,
      decrementOn: 'actual-successful-pot-removal', offerDueWhenRemainingBeforeUse: 1 },
    choice: choice('discover-pot-minion-type', null),
    effects: [{ operation: 'remove-minion-into-pot', trigger: powerUse, targets: boardOrTavernMinion,
      saleGold: false, triggersDeath: false },
    { operation: 'open-minion-discovery', trigger: powerUse, requiresRemainingBeforeUse: 1,
      pool: { cardType: 'MINION', basis: 'types-of-three-actually-collected-minions' } },
    { operation: 'receive-selected-offer', trigger: potOfferSelected, count: 1,
      selection: 'authoritative-current-pot-offer', destination: 'HAND', targets: hand }],
    semanticUnresolved: ['pot-completion-reset-and-exact-type-offer-pool-unbound'],
    observationRequired: ['current-legal-minion-cost-and-pot-progress', 'actual-removal-and-counter-or-new-source-linked-offer',
      'authoritative-selection-and-actual-owned-reward'],
  }],
  BG21_HERO_030p: [76520, '开局时拥有一台2/1的伐木机。伐木机可以召唤你手牌中生命值最高的随从并使其获得圣盾。',
    openingCompanion('BG21_HERO_030t', 2, 1, { operation: 'summon-copy', trigger: combatCompanionDeathrattle,
      source: { owner: 'self', zone: 'HAND', type: 'MINION', selector: 'highest-current-health', tieBreaker: 'random' },
      targets: { ...combatBoard, selector: 'available-combat-space' }, count: 1, onSummonKeywords: ['DIVINE_SHIELD'] },
    ['actual-companion-deathrattle-and-eligible-hand', 'actual-combat-copy-and-divine-shield'])],
  BG22_HERO_000p: [77990, '瞄准敌人！战斗开始时：对你的目标造成{1}点伤害。', {
    triggers: [use, { event: combatAimSelected, owner: 'self', requiresCurrentLegalOptions: true },
      { event: combatStart, owner: 'self', requiresObservedAimForm: true }],
    choice: choice('combat-aim', null),
    effects: [{ operation: 'open-combat-aim', trigger: powerUse, possibleFormIds: combatAimForms },
      { operation: 'record-current-aim-form', trigger: combatAimSelected, selection: 'authoritative-current-option' },
      { operation: 'deal-minion-damage', trigger: combatStart, amount: currentSlot(2),
        targets: { ...enemyCombatBoard, selector: 'actual-observed-aim-form', count: 1 } }],
    semanticUnresolved: ['base-aim-input-options-and-form-change-receipt-unbound'],
    observationRequired: ['fresh-current-power-and-legal-aim', 'actual-current-aim-form-and-damage-slot', 'actual-combat-target-and-damage'],
  }],
  BG22_HERO_000p_Alt: [123150, '移除一个酒馆中的随从。下场战斗中，当你有空位时，随机对一个敌方随从发射该随从。', {
    triggers: [use, { event: boardSpace, owner: 'self', requiresLoadedCopy: true, scope: 'next-combat' }],
    targets: tavernMinion, duration: 'next-combat-only', random: true,
    effects: [{ operation: 'remove-shop-minion', trigger: powerUse, targets: tavernMinion, saleGold: false },
      { operation: 'load-source-linked-projectile-copy', trigger: powerUse, count: 1,
        source: tavernMinion, destination: 'SETASIDE', playable: false },
      { operation: 'launch-loaded-combat-copy', trigger: boardSpace, source: { owner: 'self', zone: 'SETASIDE',
        selector: 'actual-current-load-linked-copy' }, count: 1, immediateAttack: true,
        attackTargets: { ...enemyCombatBoard, selector: 'random-eligible-enemy', count: 1 },
        targets: { ...combatBoard, selector: 'available-combat-space' } }],
    receiptStatus: 'observed-load-and-separate-combat-shot-contract-modeled',
    observationRequired: ['fresh-legal-shop-minion-and-cost', 'actual-shop-removal-and-source-linked-load',
      'actual-combat-vacancy-and-launched-attack'],
  }],
  BG22_HERO_000p_t1: [77991, '被动战斗开始时：对最左边的敌方随从造成{1}点伤害。', snipe('leftmost')],
  BG22_HERO_000p_t2: [77992, '被动战斗开始时：对生命值最低的敌方随从造成{1}点伤害。', snipe('lowest-health')],
  BG22_HERO_000p_t3: [77993, '被动战斗开始时：对生命值最高的敌方随从造成{1}点伤害。', snipe('highest-health')],
  BG22_HERO_000p_t4: [77994, '被动战斗开始时：对最右边的敌方随从造成{1}点伤害。', snipe('rightmost')],
  BG22_HERO_001p: [79720, '选择一个元素。战斗开始时：唤起选择的元素。', {
    triggers: [use, { event: invocationChoice, owner: 'self', requiresCurrentLegalOptions: true }],
    choice: choice('combat-invocation', null), duration: 'next-combat-only',
    effects: [{ operation: 'open-invocation-choice', trigger: powerUse, offerCardIds: invocationIds },
      { operation: 'arm-observed-selected-invocation', trigger: invocationChoice, appliesAt: combatStart }],
    observationRequired: ['fresh-current-invocation-choice', 'authoritative-selection', 'actual-invocation-arming'],
  }],
  BG22_HERO_001p_t1: [79721, '战斗开始时：随机使4个友方随从获得“亡语：召唤一个1/1的元素。”',
    combatStartRule([{ operation: 'grant-deathrattle', attachmentCardId: 'BG22_HERO_001p_t1e',
      targets: { ...combatBoard, selector: 'random-distinct', count: 4 } },
    { operation: 'summon-minion', trigger: grantedDeathrattle, attachmentCardId: 'BG22_HERO_001p_t1e',
      cardId: 'BG22_HERO_001p_t1et', attack: literal(1), health: literal(1), count: 1,
      targets: { ...combatBoard, selector: 'available-combat-space' } }], {
      triggers: [{ event: combatStart, owner: 'self', requiresArmedInvocation: true }, { event: grantedDeathrattle, owner: 'self' }],
      random: true, observationRequired: ['actual-selected-and-armed-invocation', 'actual-affected-minions-and-combat-summons'],
    })],
  BG22_HERO_001p_t2: [79722, '战斗开始时：使你最左边的随从的攻击力翻倍。',
    armedInvocation({ operation: 'multiply-stats', attackMultiplier: 2,
      targets: { ...combatBoard, selector: 'leftmost-alive', count: 1 } })],
  BG22_HERO_001p_t3: [79723, '战斗开始时：使你最右边的随从获得圣盾和嘲讽。',
    armedInvocation({ operation: 'grant-keywords', keywords: ['DIVINE_SHIELD', 'TAUNT'],
      targets: { ...combatBoard, selector: 'rightmost-alive', count: 1 } })],
  BG22_HERO_001p_t4: [79724, '战斗开始时：随机对5个敌方随从造成1点伤害。', {
    ...armedInvocation({ operation: 'deal-minion-damage', amount: literal(1),
      targets: { ...enemyCombatBoard, selector: 'random-distinct', count: 5 } }), random: true,
  }],
  BG22_HERO_002p: [80244, '当你在战斗中有空位时，召唤你攻击力最高的随从的一个复制。（第7回合解锁。）',
    copyOnCombatSpace('highest-attack')],
  BG22_HERO_003p: [80248, '当你在战斗中有空位时，召唤你生命值最高的随从的一个复制。（第7回合解锁。）',
    copyOnCombatSpace('highest-health')],
  BG22_HERO_004p: [80539, '在酒馆刷新后，复制酒馆中等级最高的随从并冻结这两个随从。',
    afterTavernRefresh([{ operation: 'copy-shop-minion', source: { ...refreshMinion, selector: 'highest-current-tavern-tier' },
      destination: 'SHOP', count: 1, tiedCandidates: 'all-highest-tier-observed-offers', copyMarkerCardId: 'TB_BaconShopBadsongE' },
    { operation: 'freeze-shop-stock', targets: { ...refreshMinion, selector: 'actual-original-and-its-observed-copy', count: 2 } }], {
      semanticUnresolved: ['highest-tier-tie-selection-distribution-unbound', 'copied-active-buffs-and-paid-refresh-callback-order-unbound'],
      observations: ['actual-original-and-copy-identities', 'actual-both-frozen-states', 'actual-copy-purchase-quote'],
    })],
  BG22_HERO_007p: [79619, '当你的战队总计达到30点攻击力时，开启纳迦远征。@当你的战队总计达到30点攻击力时，开启纳迦远征。（还剩{0}点！）',
    thresholdPowerUnlock(friendlyWarbandAttack, { mode: 'current-warband-attack-threshold', threshold: 30,
      remaining: currentSlot(1), recalculateOn: friendlyWarbandAttack },
      'BG22_HERO_007p2', 'exact-warbands-attack-timing-and-expedition-form-change-unbound')],
  BG22_HERO_200p: [81572, '在9个友方随从死亡后，随机获取一张机械牌。@在9个友方随从死亡后，随机获取一张机械牌。（还剩{0}个！）',
    countedReward(minionDied, { mode: 'friendly-deaths-remaining', threshold: 9, remaining: currentSlot(1, 9) },
      { operation: 'generate-card', cardFamily: 'mech', count: 1, random: true, destination: 'HAND', targets: hand },
      ['current-friendly-death-counter', 'actual-friendly-minion-death', 'source-linked-mech-arrival', 'actual-counter-after-payout'], {
        triggers: [{ event: minionDied, owner: 'self', phases: ['recruit', 'combat'] }], random: true,
      })],
  BG22_HERO_201p: [81570, '跳过你的第一个回合。发现等级6，4和2的随从各一个，当你达到对应等级时才可使用。',
    skippedOpeningDiscovery(1, { event: 'initial-tiered-minion-offers-available', owner: 'self', once: true }, [6, 4, 2], {
      locked: true, unresolved: ['actual-offer-timing-order-selected-entity-zone-and-tier-unlock-receipt-unbound'],
    })],
  BG23_HERO_201p: [86014, '在战斗中，当你有空位时，召唤一条@/@并具有嘲讽的触须。（在你出售一个随从后获得+1/+1！）', {
    triggers: [{ event: minionSold, owner: 'self' }, { event: boardSpace, owner: 'self' }],
    effects: [{ operation: 'increase-summon-stats', trigger: minionSold, affectedSlot: 1,
      attack: currentSlot(2, 1), health: currentSlot(2, 1) },
    summonOnSpace('summon-minion', { cardId: 'BG23_HERO_201pt', attack: currentSlot(1, 2), health: currentSlot(1, 2), keywords: ['TAUNT'] })],
    duration: 'combat-summon-only', executionStatus: passive,
    observationRequired: ['actual-friendly-minion-sale-and-current-size', 'actual-board-space-and-tentacle-summon'],
  }],
  BG23_HERO_304p: [85126, '在每个回合开始时，随机获取一张塑造法术的法术牌。',
    startRule([{ operation: 'generate-card', cardFamily: 'spellcraft-spell', destination: 'HAND',
      count: 1, random: true, targets: hand }], { random: true })],
  BG23_HERO_303p2: [90403, '检视2个随从。猜中来自你下一个对手上一场战斗的随从，即可获取一张酒馆币。',
    combatGuess('guess-opponent-minion', { subject: 'minion', matchup: 'next-opponent-last-combat' }, {
      offerCount: 2, reward: 1, receiptStatus: 'actual-source-choice-and-payout-contract-modeled',
      observationRequired: ['fresh-current-source-and-price', 'actual-two-offers-and-current-opponent-last-combat',
        'authoritative-selected-minion-and-actual-source-created-coin'],
    })],
  BG23_HERO_305p: [86292, '偷取酒馆中的所有牌。每个回合，你的下一个英雄技能消耗的铸币减少（1）枚。', {
    triggers: [use, start],
    effects: [stockTransfer({ ...tavernCard, count: 'all', requiresCurrentLegalOptions: false }, {
      operation: 'take-all-tavern-cards', sourceZone: 'TAVERN', possibleStockFates: ['hand', 'consumed-by-merge', 'overflow-burn'],
    }), nextPowerDiscount(ownerStart)],
    semanticUnresolved: ['whole-tavern-overflow-order-unbound'],
    observationRequired: ['current-tavern-stock-and-hand-capacity', 'current-hero-power-cost', 'actual-source-linked-per-stock-card-fate'],
  }],
  BG24_HERO_100p: [92961, '对战开始时，从两个任务中选择一个。',
    matchOpeningChoice('choose-quest', 2, { operation: 'open-quest-choice', cardType: 'SPELL', family: 'battleground-quest' },
      { operation: 'adopt-selected-quest', count: 1 }, {
        semanticUnresolved: ['natural-opening-quest-choice-and-owned-quest-receipt-unbound'],
        observations: ['actual-current-owned-quest-and-its-reward-binding'],
      })],
  BG24_HERO_204p: [96872, '在酒馆刷新后，随机使其中的一个随从获得一项随机额外关键词，触发两次。',
    afterTavernRefresh([{ operation: 'grant-bonus-keyword', repetitions: 2, random: true,
      keyword: { basis: 'actual-random-bonus-keyword' }, targets: { ...refreshMinion, selector: 'random-current-shop-minion' } }], {
      random: true, semanticUnresolved: ['exact-keyword-pool-and-repeat-recipient-reselection-unbound'],
      observations: ['actual-recipients-and-applied-keywords-for-both-triggers'],
    })],
  BG26_HERO_101p: [101132, '在你购买一个海盗后，获得1枚铸币。',
    triggeredGold('minion-bought', 1, { effectiveTypes: ['PIRATE', 'ALL'] })],
  BG26_HERO_102p: [103501, '每回合两次。使一个随从获得等同于你当前等级的攻击力。（下回合切换为生命值！）',
    rotatingTierStat('attack', 'BG26_HERO_102p2')],
  BG26_HERO_102p2: [103503, '每回合两次。使一个随从获得等同于你当前等级的生命值。（下回合切换为攻击力！）',
    rotatingTierStat('health', 'BG26_HERO_102p')],
  BG27_Anomaly_805t: [108849, '猜测在你下一场战斗中获胜的玩家。',
    combatGuess('guess-combat-winner', { subject: 'player', matchup: 'own-next-combat' }, {
      settlement: wagerCombatSettled, semanticUnresolved: ['actual-wager-matchup-menu-and-anomaly-origin-payout-unbound'],
      observationRequired: ['actual-current-anomaly-and-hero-power-source', 'actual-matchup-offers-and-selected-player',
        'actual-combat-result-and-any-source-linked-payout'],
    })],
  BG27_HERO_801p2: [104628, '被动对战开始时，发现一个等级7的随从，在你花掉60枚铸币后才可使用。（还剩{0}枚！）@被动对战开始时，发现一个等级7的随从，在你花掉60枚铸币后才可使用。（已完成！）',
    lockedOpeningReward('discover-tier-seven-minion', null, { cardType: 'MINION', tier: 7 }, goldSpent, 60,
      { decrementBy: 'actual-qualifying-gold-spent', settleCondition: 'remaining-at-or-below-zero' }, 'BG27_HERO_801p2e')],
  BG28_HERO_400p: [105315, '投一枚6面骰，获得等量的铸币。（在相应数量的回合内无法再次使用！）', {
    triggers: [use], random: true,
    effects: [{ operation: 'roll-die', trigger: powerUse, sides: 6, result: 'roll' },
      { operation: 'gain-gold', trigger: powerUse, amountFrom: 'roll', targets: player },
      { operation: 'set-hero-power-cooldown', trigger: powerUse, turnsFrom: 'roll' }],
    observationRequired: ['actual-die-result', 'source-linked-gold-receipt', 'current-cooldown-power'],
  }],
  BG28_HERO_400p2: [105395, '投一枚6面骰，获得等量的铸币。（@回合后可以再次使用！）', {
    triggers: [start], executionStatus: passive, duration: 'until-cooldown-settlement',
    counter: { mode: 'turns-remaining', remaining: currentSlot(1), advanceOn: ownerStart, settleAt: 0 },
    effects: [{ operation: 'unlock-hero-power', trigger: ownerStart, requiresCounter: 0, usablePowerId: 'BG28_HERO_400p' }],
    observationRequired: ['current-cooldown-counter', 'actual-usable-hero-power-option'],
  }],
  BG28_HERO_800p: [105432, '你每购买三张酒馆法术牌，第三张消耗的铸币为（0）枚。（还剩{0}张！）@你每购买三张酒馆法术牌，第三张消耗的铸币为（0）枚。（就是这张！）', {
    triggers: [{ event: purchaseQuote, owner: 'self', filter: { cardType: 'BATTLEGROUND_SPELL' } },
      { event: tavernSpellBought, owner: 'self' }], executionStatus: 'passive-modifier',
    counter: { mode: 'purchases-before-free-spell', remaining: currentSlot(1, 2),
      advanceOn: tavernSpellBought, threshold: 3, resetAfter: 'third-qualifying-purchase' },
    effects: [{ operation: 'set-next-tavern-spell-purchase-cost', trigger: purchaseQuote,
      cost: literal(0), requiresCounter: 0 }],
    observationRequired: ['current-spell-purchase-counter', 'actual-tavern-spell-purchase-cost', 'source-linked-qualified-purchase'],
  }],
  BG31_HERO_003p: [116924, '获取你施放的上一个酒馆法术的一张复制。每个回合，你的下一个英雄技能消耗的铸币减少（1）枚。', {
    triggers: [use, start],
    effects: [{ operation: 'copy-last-own-tavern-spell', trigger: powerUse, count: 1,
      destination: 'HAND', targets: hand }, nextPowerDiscount(ownerStart)],
    observationRequired: ['last-confirmed-own-tavern-spell-cast', 'current-hero-power-cost', 'source-linked-hand-arrival'],
  }],
  BG31_HERO_006p: [117426, '你购买的下一张酒馆法术牌消耗的铸币减少（1）枚。（第3回合解锁。）', {
    triggers: [{ ...use, minimumRecruitRound: 3 }], duration: 'until-consumed',
    effects: [{ operation: 'discount-next-tavern-spell-purchase', trigger: powerUse, amount: literal(1), uses: 1,
      consumeOn: tavernSpellBought, appliedCouponCardId: 'BG31_HERO_006pe' }],
    observationRequired: ['current-recruit-round', 'source-linked-coupon-installation', 'actual-tavern-spell-purchase-cost'],
  }],
  BG32_HERO_001p: [116921, '你的铸币上限提高1枚。', {
    triggers: [use], effects: [{ operation: 'increase-gold-cap', trigger: powerUse,
      amount: literal(1), targets: player, duration: 'permanent' }],
    observationRequired: ['current-gold-cap', 'source-linked-gold-cap-receipt'],
  }],
  TB_BaconShop_HP_001: [57567, '使一个随从获得+{1}/+{1}。在你购买4张牌后提升。（还剩{0}张！）',
    growingStatPower(tavernCardBought, 4, 2)],
  TB_BaconShop_HP_009: [57561, '升级酒馆所需的铸币减少（1）枚。', {
    triggers: [{ event: 'tavern-upgrade-cost-quoted', owner: 'self' }], executionStatus: 'passive-modifier',
    effects: [{ operation: 'modify-tavern-upgrade-cost', trigger: 'tavern-upgrade-cost-quoted', delta: -1 }],
    observationRequired: ['current-upgrade-cost-after-all-modifiers'],
  }],
  TB_BaconShop_HP_010: [57562, '使一个随从获得圣盾。', keywordPower('DIVINE_SHIELD', 'permanent')],
  TB_BaconShop_HP_017: [57957, '在下一场战斗开始时，使你的所有随从获得“亡语：召唤一个1/1的鱼人。”', {
    duration: 'next-combat-only',
    triggers: [use, { event: combatStart, owner: 'self', requiresArmedPower: true }, { event: grantedDeathrattle, owner: 'self' }],
    effects: [{ operation: 'arm-next-combat-effect', trigger: powerUse },
      { operation: 'grant-deathrattle', trigger: combatStart, attachmentCardId: 'TB_BaconShop_HP_017e', targets: { ...combatBoard, count: 'all' } },
      { operation: 'summon-minion', trigger: grantedDeathrattle, attachmentCardId: 'TB_BaconShop_HP_017e',
        cardId: 'EX1_506a', attack: literal(1), health: literal(1), count: 1,
        targets: { ...combatBoard, selector: 'available-combat-space' } }],
    observationRequired: ['fresh-current-power-and-cost', 'source-linked-power-activation', 'actual-murloc-deathrattle-and-combat-summon'],
  }],
  TB_BaconShop_HP_018: [57962, '直到下个回合，使一个友方随从获得+10攻击力。',
    statPower(statChange(literal(10), literal(0), friendlyBoardMinion, 'until-next-turn'), { targets: friendlyBoardMinion })],
  TB_BaconShop_HP_019: [58017, '战斗开始时：随机对两个敌方随从造成8点伤害。', nextCombatDamage(8, 2)],
  TB_BaconShop_HP_022: [58028, '触发一个友方随从的战吼。（第3回合解锁。）', {
    triggers: [{ ...use, minimumRecruitRound: 3 }], minimumRecruitRound: 3,
    targets: { ...friendlyBoardMinion, requiredMechanic: 'BATTLECRY' },
    effects: [{ operation: 'replay-owned-minion-battlecry', trigger: powerUse, repetitions: 1,
      targets: { ...friendlyBoardMinion, requiredMechanic: 'BATTLECRY' }, stacking: 'current-native-battlecry-repeat-entitlement' }],
    observationRequired: ['fresh-legal-source-target-and-price', 'actual-replayed-battlecry-and-effect-receipts'],
  }],
  TB_BaconShop_HP_024: [58040, '直到下个回合，使一个随从获得复生。', keywordPower('REBORN', 'until-next-turn')],
  TB_BaconShop_HP_027: [58527, '战斗开始时：随机对两个敌方随从造成4点伤害。', nextCombatDamage(4, 2)],
  TB_BaconShop_HP_036t: [123087, '在每个回合开始时，随机获取2张恶魔牌。',
    startRule([{ operation: 'generate-cards', cardFamily: 'demon', destination: 'HAND',
      count: 2, random: true, targets: hand }], { random: true })],
  TB_BaconShop_HP_038: [59815, '在你的回合开始时，获取2根香蕉，并使其他所有人获得一根。',
    startRule([{ operation: 'generate-cards', cardFamily: 'banana', destination: 'HAND', count: 2, targets: hand },
      { operation: 'generate-card', cardFamily: 'banana', destination: 'HAND', count: 1,
        countPerRecipient: true, targets: { ...hand, owner: 'each-other-player' } }], {
      semanticUnresolved: ['banana-variant-selection-unbound'],
    })],
  TB_BaconShop_HP_039t: [122958, '在你的回合开始时，随机施放一个酒馆法术。（第3回合解锁。）',
    startRule([{ operation: 'cast-random-tavern-spell', count: 1, random: true }], {
      triggers: [{ ...start, minimumRecruitRound: 3 }], random: true,
      observationRequired: [...opening, 'actual-cast-spell-and-resolved-targets'],
    })],
  TB_BaconShop_HP_043: [59862, '战斗开始时：对所有敌方随从造成1点伤害。', nextCombatDamage(1, 'all')],
  TB_BaconShop_HP_047: [60217, '发现一个你当前等级的随从。每次使用后消耗的铸币增加（1）枚。', {
    triggers: [use], choice: choice('discover-current-tier-minion', null),
    effects: [{ operation: 'open-discover-minion', trigger: powerUse, tier: 'current-tavern-tier-at-use',
      count: 1, destinationAfterChoice: 'HAND' },
    { operation: 'increase-hero-power-use-cost', trigger: powerUse, amount: literal(1) }],
    observationRequired: ['current-tavern-tier', 'current-hero-power-cost', 'current-discovery-menu', 'source-linked-hand-arrival'],
  }],
  TB_BaconShop_HP_048: [60218, '在你购买4个战吼随从后，获取一张布莱恩·铜须。（每局对战限一次）@在你购买4个战吼随从后，获取一张布莱恩·铜须。（还剩{0}个！）',
    countedReward(minionBought, { mode: 'battlecry-purchases-remaining', threshold: 4, remaining: currentSlot(1) },
      { operation: 'generate-card', count: 1, cardId: 'BG_LOE_077', destination: 'HAND', targets: hand },
      ['current-battlecry-purchase-progress', 'purchased-minion-has-battlecry', 'source-linked-brann-arrival'], {
        triggers: [{ event: minionBought, owner: 'self', filter: { requiredMechanic: 'BATTLECRY' } }],
        limits: { perMatch: 1 },
      })],
  TB_BaconShop_HP_051: [60376, '使你没有类型的所有随从获得+1/+1。',
    statPower(statChange(literal(1), literal(1), { owner: 'self', zone: 'BOARD', type: 'MINION',
      count: 'all', filter: { effectiveTypes: [] } }), {
      observationRequired: ['current-effective-types-after-all-modifiers', 'fresh-current-power-and-cost', 'source-linked-stat-change'],
    })],
  TB_BaconShop_HP_053: [60381, '下一场战斗，获取你消灭的第一个随从的一张原始版复制。',
    nextCombatResource('first-owner-caused-enemy-minion-death-next-combat', { operation: 'copy-original-minion',
      source: { ...enemyCombatBoard, selector: 'first-enemy-minion-killed-by-owner' },
      count: 1, destination: 'HAND', targets: hand })],
  TB_BaconShop_HP_054: [60405, '购买随从和刷新的消耗改为（2）枚铸币。升级酒馆所需的铸币增加（1）枚。', {
    triggers: [{ event: 'recruit-action-cost-quoted', owner: 'self' }], executionStatus: 'passive-modifier',
    effects: [{ operation: 'set-base-recruit-action-cost', trigger: 'recruit-action-cost-quoted',
      actions: ['buy-minion', 'refresh'], baseGold: 2 },
      { operation: 'modify-tavern-upgrade-cost', trigger: 'recruit-action-cost-quoted', delta: 1 }],
    observationRequired: ['current-recruit-cost-after-all-modifiers'],
  }],
  TB_BaconShop_HP_056: [60448, '在你出售5个随从后，随机获取一个鱼人。（还剩@个！）',
    countedReward(minionSold, { mode: 'friendly-sales-remaining', remaining: currentSlot(1, 5), threshold: currentSlot(2, 5) },
      { operation: 'generate-card', cardFamily: 'murloc', count: 1, random: true, destination: 'HAND', targets: hand },
      ['current-sale-countdown-and-threshold', 'actual-friendly-minion-sale', 'source-linked-murloc-arrival', 'actual-counter-after-payout'],
      { random: true })],
  TB_BaconShop_HP_063: [61491, '在你的回合开始时，获得一次免费的刷新。',
    startRule([{ operation: 'gain-free-refreshes', count: 1, targets: player }])],
  TB_BaconShop_HP_065: [61915, '在14个友方随从攻击后，每回合你购买的第一个随从免费。（还剩@个！）', {
    triggers: [{ event: 'friendly-minion-after-attack', owner: 'self' }], executionStatus: passive,
    counter: { mode: 'friendly-attacks-remaining', remaining: currentSlot(1, 14),
      advanceOn: 'friendly-minion-after-attack', settleAt: 0 },
    effects: [{ operation: 'unlock-hero-power', trigger: 'friendly-minion-after-attack', requiresCounter: 0,
      usablePowerId: 'TB_BaconShop_HP_065t2' }],
    observationRequired: ['current-friendly-attack-counter', 'source-linked-hero-power-unlock'],
  }],
  TB_BaconShop_HP_065t2: [62035, '每回合你购买的第一个随从免费。', {
    triggers: [{ event: purchaseQuote, owner: 'self', filter: { cardType: 'MINION', perTurnIndex: 1 } }],
    executionStatus: 'passive-modifier', limits: { perTurn: 1, reset: ownerStart },
    effects: [{ operation: 'set-next-minion-purchase-cost', trigger: purchaseQuote, cost: literal(0),
      uses: 1, consumeOn: minionBought }],
    observationRequired: ['current-first-purchase-availability', 'actual-minion-purchase-cost'],
  }],
  TB_BaconShop_HP_066: [61917, '在你购买3个随从后，获取一张酒馆币。', {
    triggers: [{ event: minionBought, owner: 'self' }], executionStatus: passive,
    counter: { mode: 'qualifying-purchases', value: null, basis: 'source-linked-observed-purchases',
      advanceOn: minionBought, threshold: 3, resetAfter: 'payout-cycle' },
    effects: [{ operation: 'generate-card', trigger: minionBought, requiresCounter: 3, count: 1,
      cardId: 'BG28_810', destination: 'HAND', targets: hand }],
    observationRequired: ['current-source-bound-purchase-progress', 'source-linked-coin-arrival'],
  }],
  TB_BaconShop_HP_072: [62243, '获取一个海盗。在你购买一个海盗后，你的下一个英雄技能消耗减少（1）枚铸币。', {
    triggers: [use, { event: minionBought, owner: 'self', filter: { effectiveTypes: ['PIRATE', 'ALL'] } }], random: true,
    effects: [{ operation: 'generate-card', trigger: powerUse, count: 1, cardFamily: 'pirate',
      destination: 'HAND', random: true, targets: hand }, nextPowerDiscount(minionBought)],
    observationRequired: ['actual-purchased-minion-current-type', 'current-hero-power-cost', 'source-linked-hand-arrival'],
  }],
  TB_BaconShop_HP_076: [62269, '获得@枚铸币。每回合都会提高1枚。（每局对战限一次。）', {
    triggers: [{ ...start, whileUnused: true }, use],
    counter: { mode: 'stored-gold', amount: currentSlot(1, 2), advanceOn: ownerStart, delta: 1 },
    effects: [{ operation: 'gain-gold', trigger: powerUse, amount: currentSlot(1, 2), targets: player }],
    observationRequired: ['current-unspent-once-per-match-use', 'current-gold-cap', 'source-linked-gold-receipt'],
    limits: { perMatch: 1 },
  }],
  TB_BaconShop_HP_082: [63605, '在你升级酒馆后，获得2枚铸币。', triggeredGold('tavern-upgraded', 2)],
  TB_BaconShop_HP_086: [64402, '战斗开始时：使你最左边的随从获得风怒，圣盾以及嘲讽。',
    combatStartRule([{ operation: 'grant-keywords', keywords: ['WINDFURY', 'DIVINE_SHIELD', 'TAUNT'],
      targets: { ...combatBoard, selector: 'leftmost-alive', count: 1 } }])],
  TB_BaconShop_HP_087: [64424, '在你购买12张牌后，获得萨弗拉斯。（还剩@张！）',
    countedReward(tavernCardBought, { mode: 'card-purchases-remaining', threshold: 12, remaining: currentSlot(1, 12) },
      { operation: 'unlock-hero-power', usablePowerId: 'TB_BaconShop_HP_087t' },
      ['current-card-purchase-progress', 'actual-qualifying-card-purchase', 'source-linked-sulfuras-unlock'], {
        triggers: [{ event: tavernCardBought, owner: 'self', filter: { cardTypes: tavernCardTypes } }],
      })],
  TB_BaconShop_HP_087t: [64426, '在你的回合结束时，使你最左边和最右边的随从获得+8/+8。', {
    triggers: [{ event: endTurn, owner: 'self' }], executionStatus: passive, duration: 'permanent',
    effects: [{ ...statChange(literal(8), literal(8), { owner: 'self', zone: 'BOARD', type: 'MINION',
      selector: 'distinct-leftmost-and-rightmost', count: 'up-to-two', singletonBehavior: 'single-grant-matching-edges' }), trigger: endTurn }],
    observationRequired: ['actual-ordered-board', 'source-linked-end-turn-stat-change'],
  }],
  TB_BaconShop_HP_088: [64476, '在你使用3张元素牌后，升级酒馆所需的铸币减少（3）枚。', {
    triggers: [{ event: elementalPlayed, owner: 'self', from: 'HAND', filter: { effectiveTypes: ['ELEMENTAL', 'ALL'] } }],
    executionStatus: passive,
    counter: { mode: 'qualifying-elemental-plays', value: null, advanceOn: elementalPlayed, threshold: 3, resetAfter: 'payout-cycle' },
    effects: [{ operation: 'modify-tavern-upgrade-cost', trigger: elementalPlayed, requiresCounter: 3, delta: -3 }],
    observationRequired: ['current-elemental-cycle-progress', 'actual-post-play-tavern-upgrade-price'],
  }],
  TB_BaconShop_HP_102: [64486, '如果你有两个相同的随从，找到第三个。（还剩@个愿望）', {
    triggers: [use], counter: { mode: 'wishes-remaining', remaining: currentSlot(1, 3), spendOn: powerUse, amount: 1 },
    effects: [generatedOwnedHand({ cardType: 'MINION', form: 'eligible-ordinary-copy',
      cardFrom: { owner: 'self', zones: ['BOARD', 'HAND'], selector: 'actual-eligible-matching-ordinary-pair', count: 2 },
      requiresStandardThreeCopyMerge: true, acquisition: 'native-acquisition-then-earned-golden-arrival' })],
    semanticUnresolved: ['multiple-eligible-pair-selection-distribution-unbound'],
    observationRequired: ['current-legal-source-and-wish-count-cost-and-eligible-owned-pairs',
      'actual-source-linked-ordinary-arrival-merge-and-earned-golden'],
  }],
  TB_BaconShop_HP_103: [66197, '战斗开始时：召唤并获取一个你当前等级的随机随从。',
    nextCombatResource(combatStart, { operation: 'summon-and-gain-minion', count: 1,
      tier: { value: null, basis: 'current-owner-tavern-tier' }, random: true,
      destinations: ['COMBAT_BOARD', 'HAND'], identityLink: 'same-resolved-card-definition',
      resultEntities: 'separate-source-linked-combat-summon-and-owned-hand-arrival' }, {
        random: true, semanticUnresolved: ['tavern-tier-binding-time-and-full-destination-order-unbound'],
        observationRequired: ['fresh-current-power-and-cost', 'source-linked-power-activation',
          'actual-resolved-tavern-tier', 'actual-related-combat-summon-and-hand-arrival'],
      })],
  BGDUO_HERO_101p: [104672, '选择一个友方随从。战斗开始时：将其变形成为你的队友的等级最高的随从。', {
    triggers: [{ ...use, mode: 'duos' }, { event: combatStart, owner: 'self', mode: 'duos', requiresArmedPower: true }],
    targets: friendlyBoardMinion, duration: 'next-combat-only',
    effects: [{ operation: 'attach-combat-marker', trigger: powerUse, cardId: 'BGDUO_HERO_101pe2', targets: friendlyBoardMinion },
      { operation: 'transform-combat-minion', trigger: combatStart,
        source: { owner: 'teammate', zone: 'BOARD', selector: 'highest-tavern-tier', tieBreaker: 'random' },
        targets: { ...combatBoard, attachmentCardId: 'BGDUO_HERO_101pe2', count: 1 },
        destination: 'same-combat-board-slot', duration: 'combat-only' }],
    semanticUnresolved: ['duos-current-marker-input-and-combat-form-receipt-unbound'],
    observationRequired: ['current-duos-teammate-board-and-eligible-target', 'actual-attached-marker-and-combat-only-transformation'],
  }],
  TB_BaconShop_HP_106: [heroSchedules.TB_BaconShop_HP_106.dbfId, '每4个回合，发现一个暗月奖品。（还剩@回合！）',
    scheduledDiscovery(heroSchedules.TB_BaconShop_HP_106, 'discover-darkmoon-prize', { cardFamily: 'darkmoon-prize' })],
  TB_BaconShop_HP_105: [66484, '开局时拥有一条可以在战斗中获得你的所有亡语效果的2/2的鱼。',
    openingCompanion('TB_BaconShop_HP_105t', 2, 2, { operation: 'remember-friendly-deathrattles', trigger: minionDied,
      source: { ...combatBoard, selector: 'other-eligible-dead-friendly-minion' },
      effects: 'actual-eligible-native-and-attached-deathrattles', stacking: 'current-fish-form-and-fixed-sdk' },
    ['actual-friendly-death-and-eligible-deathrattles', 'actual-companion-form-and-remembered-effects'])],
  TB_BaconShop_HP_702: [97185, '使一个随从获得+{1}/+{1}。在五个友方随从死亡后提升。（还剩{0}个！）@使一个随从获得+{1}/+{1}。在五个友方随从死亡后提升。（还剩{0}个！）',
    growingStatPower(minionDied, 5, 1, 1)],
};

// Batch #948：最后 6 个未建模的英雄技能（含双打“传递”类），均按 dbfId + 原文精确绑定。
const passEvent = 'duos-team-pass';
RULES.TB_BaconShop_HP_035 = [59399, '开局时额外拥有30点生命值。', {
  triggers: [{ event: openingMatch, owner: 'self', once: true }],
  effects: [{ operation: 'add-starting-hero-health', trigger: openingMatch, amount: literal(30) }],
  targets: player, duration: 'match', executionStatus: passive, observationRequired: opening,
}];
RULES.BGDUO_HERO_100p = [104569, '对战开始时：复制你的队友的英雄技能。', {
  triggers: [{ event: openingMatch, owner: 'self', mode: 'duos', once: true }],
  effects: [{ operation: 'copy-teammate-hero-power', trigger: openingMatch, source: { owner: 'teammate', zone: 'HERO_POWER' } }],
  targets: player, duration: 'match', executionStatus: passive,
  observationRequired: [...opening, 'current-duos-teammate-hero-power'],
}];
RULES.BGDUO_HERO_104p = [107184, '传递一个非金色随从。', {
  triggers: [{ ...use, mode: 'duos' }],
  effects: [{ operation: 'pass-card', trigger: powerUse, recipient: 'teammate', destination: 'teammate-hand',
    targets: { owner: 'self', zone: 'BOARD', cardType: 'MINION', golden: false, count: 1, requiresCurrentLegalOptions: true } }],
  duration: 'immediate', observationRequired: ['current-legal-non-golden-minion', 'current-duos-teammate-pass-receipt'],
}];
RULES.BGDUO_Anomaly_003t = [119214, '将一个随从变为金色并传递。（每局对战限一次。）', {
  triggers: [{ ...use, mode: 'duos' }],
  limits: { scope: 'match', uses: 1 },
  effects: [{ operation: 'make-golden', trigger: powerUse, grantsEarnedTripleReward: false,
    targets: { owner: 'self', zone: 'BOARD', cardType: 'MINION', count: 1, requiresCurrentLegalOptions: true } },
  { operation: 'pass-card', trigger: powerUse, recipient: 'teammate', destination: 'teammate-hand', source: 'the-gilded-minion' }],
  duration: 'immediate', observationRequired: ['current-legal-minion', 'current-duos-teammate-pass-receipt'],
}];
RULES.BG35_Anomaly_002t = [132432, '每回合中，免费从2个新的小型饰品中选择一个以替换本饰品。（第5回合解锁。）', {
  triggers: [{ ...use }],
  limits: { scope: 'turn', uses: 1, unlockRound: 5 }, choice: choice('trinket-replacement', 2),
  effects: [{ operation: 'offer-trinket-replacement', trigger: powerUse, edition: 'lesser', offerCount: 2, payment: 'free',
    replaces: 'this-trinket', selection: 'authoritative-current-offer' }],
  duration: 'immediate', random: true,
  observationRequired: ['actual-source-linked-trinket-offer', 'actual-authoritative-selection-and-replacement'],
}];
RULES.BG31_Anomaly_117t = [118677, '选择一个随从，从你的池中永久移除其所有复制。（每回合两次）', {
  triggers: [{ ...use }],
  limits: { scope: 'turn', uses: 2 },
  effects: [{ operation: 'remove-from-minion-pool', trigger: powerUse, scope: 'all-copies', permanent: true,
    targets: { zone: 'any-visible-minion', count: 1, requiresCurrentLegalOptions: true } }],
  duration: 'match', observationRequired: ['current-legal-minion-and-pool-removal-receipt'],
}];

const choGallTriplePower = teammateHero => ({
  triggers: [{ event: goldenMinionPlayed, owner: 'self', from: 'HAND', mode: 'duos' }],
  executionStatus: passive, duration: 'match', limits: { perMatch: 3 },
  counter: { mode: 'uses-remaining', remaining: currentSlot(1, 3), threshold: 3, advanceOn: goldenMinionPlayed, settleAt: 0 },
  effects: [{ operation: 'grant-triple-reward', trigger: goldenMinionPlayed, recipients: ['self', 'teammate'],
    teammateHero, reward: 'standard-triple-discover', count: 1, cardId: 'TB_BaconShop_Triples_01', destination: 'HAND' }],
  observationRequired: ['current-remaining-trigger-count', 'actual-golden-minion-played', 'source-linked-triple-reward-arrivals-for-self-and-teammate'],
});

const trinketCopyAnomaly = (edition, triggerRound) => ({
  triggers: [{ event: 'card-bought', owner: 'self' }, { event: 'hero-power-transformed-in-place', owner: 'self' }],
  executionStatus: passive, duration: 'until-transformed',
  targets: { owner: 'self', zone: 'HERO_POWER', selector: 'this-hero-power', count: 1 },
  effects: [
    { operation: 'transform-to-trinket-copy', trigger: 'card-bought', from: 'just-purchased-trinket', target: 'this-hero-power',
      sourceFilter: { cardType: 'BATTLEGROUND_TRINKET', edition }, preservesTargetEntity: true, expectedRound: currentSlot(1, triggerRound) },
    { operation: 'run-acquisition-effects-of-transformed-trinket', trigger: 'hero-power-transformed-in-place',
      rulesFrom: 'transformed-trinket-definition', effectSource: 'same-replaced-entity', usesCurrentOptions: true },
  ],
  observationRequired: ['current-purchased-trinket-and-in-place-replacement', 'actual-transformed-hero-power-and-initialized-state'],
});

RULES.TB_BaconShop_HP_050 = [60373, '移除一个友方随从。使相邻的随从获得+1/+1。', {
  triggers: [use], targets: friendlyBoardMinion, duration: 'permanent',
  effects: [
    { operation: 'remove-friendly-minion', trigger: powerUse, targets: friendlyBoardMinion, grantsSaleGold: false },
    statChange(literal(1), literal(1), { owner: 'self', zone: 'BOARD', type: 'MINION',
      selector: 'adjacent-to-removed-target', count: 'up-to-two' }),
  ],
  observationRequired: ['fresh-legal-board-target-and-price', 'actual-target-removal-and-adjacent-stat-change'],
}];
RULES.BGDUO_Anomaly_007t = [119144, '你的队友获得1枚铸币。（每回合限两次。）@你的队友获得1枚铸币。（还剩{0}次！）', {
  triggers: [{ ...use, mode: 'duos' }], limits: { perTurn: 2, reset: ownerStart },
  counter: { mode: 'uses-remaining-this-turn', remaining: currentSlot(1, 2), threshold: 2, spendOn: powerUse, reset: ownerStart },
  targets: { owner: 'teammate', zone: 'PLAYER' }, duration: 'immediate',
  effects: [{ operation: 'gain-gold', trigger: powerUse, amount: literal(1), targets: { owner: 'teammate', zone: 'PLAYER' } }],
  observationRequired: ['fresh-current-power-cost-and-remaining-uses', 'current-duos-teammate-gold-receipt'],
}];
RULES.BGDUO_HERO_222p = [104983, '每当你使用一张金色随从牌时，你和加尔均会获取三连奖励。（还剩@次！）', choGallTriplePower('gall')];
RULES.BGDUO_HERO_223p = [104985, '每当你使用一张金色随从牌时，你和古均会获取三连奖励。（还剩@次！）', choGallTriplePower('cho')];
RULES.BG35_Anomaly_007t = [131645, '当你购买小型饰品时，本技能变形成为它的复制。', trinketCopyAnomaly('lesser', 6)];
RULES.BG35_Anomaly_008t = [131647, '当你购买大型饰品时，本技能变形成为它的复制。', trinketCopyAnomaly('greater', 9)];

const season15HeroPowers = {
  BG37_HERO_300p: [136100, '发现一个等级{0}的随从。（在本回合中你每购买一个随从都会提升！）', {
    ...triggeredMinionChoice(use, 'discover-minion-at-current-power-tier',
      { pool: { cardType: 'MINION', exactTier: currentSlot(1, 1) }, count: 1 }, {}),
    triggers: [use, { event: minionBought, owner: 'self' }, start,
      { event: minionOfferSelected, owner: 'self', requiresCurrentLegalOptions: true }],
    counter: { mode: 'current-discover-tier', value: currentSlot(1, 1), advanceOn: minionBought,
      advanceBy: literal(1), reset: ownerStart, resetTo: literal(1) },
    observationRequired: ['current-owned-power-tier-and-legal-price', 'actual-same-turn-minion-purchase',
      'actual-source-linked-discovery-offers-and-selection', 'source-linked-hand-arrival'],
  }],
  BG37_HERO_301p: [136237, '跳过你的第一回合，改为前往大型时空扭曲。锁定你在其中购买的牌，直到你花掉45枚铸币才可以使用。'
    + '（还剩{0}枚！）@跳过你的第一回合，改为前往大型时空扭曲。锁定你在其中购买的牌，直到你花掉45枚铸币才可以使用。'
    + '（已完成！）', {
    triggers: [{ event: openingMatch, owner: 'self', once: true },
      { event: 'timewarp-purchase-settled', owner: 'self' }, { event: goldSpent, owner: 'self' }],
    counter: growthCountdown(goldSpent, 45, { decrementBy: 'actual-gold-spent', payoutCondition: 'remaining-at-or-below-zero' }),
    effects: [
      { operation: 'skip-initial-recruit-rounds', trigger: openingMatch, count: 1 },
      { operation: 'enter-timewarp', trigger: openingMatch, edition: 'major' },
      { operation: 'lock-selected-reward', trigger: 'timewarp-purchase-settled',
        source: 'current-opening-timewarp-purchase', attachmentCardId: 'BG27_HERO_801p2e',
        hostTag: 'LITERALLY_UNPLAYABLE', playable: false },
      { operation: 'unlock-selected-reward', trigger: goldSpent, requiresCounterRemaining: 0,
        targets: { owner: 'self', selector: 'retained-opening-timewarp-purchases' } },
    ],
    executionStatus: passive,
    semanticUnresolved: ['source-bound-paid-opening-purchase-through-unlocked-legal-play-unobserved'],
    observationRequired: ['actual-source-bound-opening-timewarp', 'actual-opening-purchases-and-lock',
      'observed-remaining-gold-counter', 'actual-unlocked-cards-and-legal-options'],
  }],
};

function heroEconomyRule(cardId, printed, dbfId, rulesetId) {
  const seasonPower = season15HeroPowers[cardId];
  const fixed = seasonPower
    ? seasonCardData(SEASON_15_BUILD).catalog.records[cardId]
    : catalogRecords[cardId];
  if (!fixed || printed?.type !== 'HERO_POWER' || printed.set !== 'BATTLEGROUNDS') return null;
  if ((dbfId != null && dbfId !== fixed.identity.dbfId) || (printed.cost ?? null) !== (fixed.printed.cost ?? null)
      || fixed.printed.scriptSlots.some((value, index) => (printed.scriptSlots?.[index] ?? null) !== value)) return null;
  const entry = seasonPower ?? RULES[cardId];
  const rule = entry ? ((dbfId == null || dbfId === entry[0]) && plain(printed.templateText ?? printed.text) === entry[1]
    ? entry[2] : null) : handDiscoveryRule(cardId, printed, dbfId);
  if (rule && rulesetId === 'hsdata-260747-37.2.2' && ['BG34_HERO_000p','BG34_HERO_004p'].includes(cardId)) {
    return { ...rule, effects:rule.effects.map((effect,sequence) => ({...effect, sequence,
      stockSource:'current-shop-choice-entities', walletKind:'timewarp-token', walletScope:'active-timewarp-visit',
      walletTag:'RESOURCES', walletSpentTag:'RESOURCES_USED', priceTag:'BACON_OVERRIDE_BG_COST'})),
      semanticUnresolved:['source-paid-purchase-with-chronum-debit-and-market-reorder-unobserved'] };
  }
  return rule && { ...rule, effects: rule.effects.map((effect, sequence) => ({ ...effect, sequence })) };
}

module.exports = { heroEconomyRule };
