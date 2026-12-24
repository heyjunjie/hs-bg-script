'use strict';

const START = 'owner-turn-start', END = 'owner-turn-end', PLAY = 'minion-played', CAST = 'spell-cast';
const hand = { owner: 'self', zone: 'HAND', selector: 'available-capacity' };
const board = (selector, extra = {}) => ({ owner: 'self', zone: 'PLAY', selector, ...extra });
const rightmost = board('rightmost-minion', { count: 1 });
const target = { selector: 'one-minion', count: 1, requiresCurrentLegalOptions: true };
const slot = (index, printedDefault) => ({ basis: 'current-script-slot', slot: index, value: null, printedDefault });
const stats = (targets, attack, health, extra = {}) => ({ operation: 'add-stats', targets,
  attack, health, duration: 'permanent', ...extra });
const keyword = (targets, value, duration = 'permanent') => ({ operation: 'grant-keyword', targets, keyword: value, duration });
const generate = (cardId, count = 1) => ({ operation: 'generate-card', cardId, count, destination: 'HAND', targets: hand });
const rewardAt = (event, effects, required = [], options = {}) => ({
  triggers: [{ event, owner: 'self' }], effects: effects.map(effect => ({ trigger: event, ...effect })),
  observationRequired: ['current-owned-quest-reward', ...required, 'source-linked-effect-receipt'], ...options,
});
const turnEnd = (effects, required, options) => rewardAt(END, effects, required, options);
const turnStart = (effects, required, options) => rewardAt(START, effects, required, options);
const parts = ['BG24_Reward_715t', 'BG24_Reward_715t2', 'BG24_Reward_715t3', 'BG24_Reward_715t4'];
const input = (effects, options = {}) => ({
  triggers: [{ event: CAST, owner: 'self', from: 'HAND' }], effects: effects.map(effect => ({ trigger: CAST, ...effect })),
  executionStatus: 'requires-current-legal-option',
  observationRequired: ['current-owned-spell', 'current-legal-minion-target', 'source-linked-effect-receipt'], ...options,
});
const part = value => input([stats(target, 5, 5), keyword(target, value)]);
const spellcraft = cardId => rewardAt('spellcraft-issuance-due', [generate(cardId)],
  ['current-quest-spellcraft-issuance', 'available-hand-space']);
const wheelOutcomeDefinitions = [1, 2, 3, 5, 6, 7, 8].map(index => 'TB_BaconShop_HERO_35_Buddy_t' + index);
const taughtSpellSelected = 'quest-taught-spell-choice-confirmed';

// Fixed reward contracts; recipient, repeated-trigger and receipt execution
// stay with the shared SDK-backed recruit transitions.
const RULES = {
  BG24_Reward_107: turnEnd([
    { operation: 'trigger-battlecry', targets: board('eligible-active-battlecry-minions', { maximum: 2, distinct: true }),
      order: 'resolve-one-at-a-time' },
  ], ['actual-battlecry-source-order', 'individual-battlecry-results'], { random: true }),
  BG24_Reward_115: turnEnd([
    keyword(rightmost, 'STEALTH', 'until-next-turn'), stats(rightmost, 0, 8),
  ], ['current-board-order', 'observed-stealth-expiry']),
  BG24_Reward_131: turnStart([
    stats({ owner: 'self', zone: 'HAND', selector: 'one-minion', count: 1 }, 12, 12),
  ], ['actual-hand-minion-recipient'], { random: true }),
  BG24_Reward_134: turnStart([
    { operation: 'generate-cards', count: 2, destination: 'HAND', targets: hand,
      pool: { cardType: 'MINION', raceId: slot(1, 92) }, random: true },
  ], ['current-reward-race', 'actual-eligible-pool', 'available-hand-space'], { random: true }),
  BG24_Reward_135: turnStart([
    { operation: 'spin-wheel-of-yogg-saron', spins: 1, random: true,
      outcomeDefinitions: { cardIds: wheelOutcomeDefinitions, scope: 'recognize-observed-card-identity' } },
  ], ['actual-wheel-outcome-card-id', 'actual-wheel-effect-application-and-targets'], {
    random: true, semanticUnresolved: ['current-wheel-outcome-pool-and-weights-unbound'],
  }),
  BG24_Reward_136: turnEnd([
    stats(board('low-tier-friendly-minions', { maximum: 3, maximumTier: 3, distinct: true }), 3, 3),
  ], ['current-minion-tiers', 'actual-recipient-set'], { random: true }),
  BG24_Reward_331: turnEnd([
    stats(board('all-friendly-minions'), 1, 1, { multiplier: 'current-distinct-friendly-minion-type-count' }),
  ], ['current-effective-types', 'distinct-type-assignment']),
  BG24_Reward_362: turnEnd([
    { ...generate('BGS_029'), generatedCardLifecycle: 'owned-hand-random-minion-form' },
  ], ['actual-shifter-arrival', 'new-owned-random-form-on-future-turn']),
  BG24_Reward_708: turnEnd([
    stats(rightmost, { basis: 'missing-owner-health', formula: 'maximum-health-minus-current-health', armorIncluded: false }, 0),
  ], ['current-board-order', 'current-hero-maximum-and-remaining-health']),
  BG24_Reward_712: rewardAt(PLAY, [
    stats(board('other-friendly-minions-at-played-minion-tier', { maximum: 2, distinct: true }), 4, 4),
  ], ['actual-played-minion-and-tier', 'current-recipient-tiers-and-selected-identities']),
  BG24_Reward_715: turnStart([
    { operation: 'generate-card', count: 1, destination: 'HAND', targets: hand,
      candidateCardIds: parts, random: true },
  ], ['actual-chosen-enhancement-part', 'available-hand-space'], { random: true }),
  BG24_Reward_715t: part('TAUNT'),
  BG24_Reward_715t2: part('WINDFURY'),
  BG24_Reward_715t3: part('DIVINE_SHIELD'),
  BG24_Reward_715t4: part('REBORN'),
  BG24_Reward_718: spellcraft('BG24_Reward_718t'),
  BG24_Reward_719: spellcraft('BG24_Reward_719t'),
  BG24_Reward_719t: input([
    { operation: 'make-golden', targets: { ...target, owner: 'self', zone: 'PLAY' },
      duration: 'until-next-turn', earnsTripleReward: false },
  ], { duration: 'until-next-turn', observationRequired: ['current-owned-spell', 'current-legal-friendly-minion-target',
    'actual-golden-form-and-restoration'] }),
  BG27_Reward_804: turnEnd([
    stats(board('all-friendly-minions-without-taunt'), 1, 2, { multiplier: 'current-friendly-taunt-minion-count' }),
  ], ['current-friendly-taunt-status']),
  BG27_Reward_810: rewardAt(PLAY, [
    stats(board('one-friendly-minion-per-effective-type', { distinct: true, snapshot: 'after-play',
      candidateSelectionHelper: 'getMinionsOfDifferentTypes' }), 2, 2),
  ], ['physical-minion-play', 'pre-play-owned-effective-types', 'actual-menagerie-recipient-set'], {
    triggers: [{ event: PLAY, owner: 'self', from: 'HAND', filter: {
      typeNovelty: { snapshot: 'before-play', ordinarySingleType: 'type-not-controlled', dualOrAllType: 'unbound' },
    } }],
    random: true, semanticUnresolved: ['dual-type-and-all-type-novelty-resolution-unbound'],
  }),
  BG27_Reward_815: {
    triggers: [{ event: START, owner: 'self' }, { event: 'blood-gem-stats-quoted', owner: 'self' }],
    effects: [{ ...generate('BG20_GEM', 2), trigger: START },
      { operation: 'blood-gem-quality-aura', trigger: 'blood-gem-stats-quoted', attack: 1, health: 1, duration: 'while-reward-active' }],
    observationRequired: ['current-owned-quest-reward', 'available-hand-space', 'source-linked-gem-arrivals', 'current-blood-gem-stat-quality'],
  },
  BG33_Reward_006: spellcraft('BG33_Reward_006t'),
  BG33_Reward_011: turnStart([
    { operation: 'generate-card', count: 1, destination: 'HAND', cardType: 'MINION', race: 'MURLOC',
      attack: 1, health: 1, targets: hand },
    { operation: 'open-discover-tavern-spell', count: 1, destinationAfterChoice: 'generated-murloc-taught-spell' },
    { operation: 'teach-selected-tavern-spell-to-created-minion', trigger: taughtSpellSelected,
      targets: { owner: 'self', zone: 'HAND', selector: 'source-created-murloc' },
      knownImplementationIfObserved: { cardId: 'BG33_890t', dbfId: 122285,
        learnedSpellDbfId: { basis: 'current-generated-child-script-slot', slot: 1, value: null },
        onBattlecry: { operation: 'cast-tavern-spell', spellFrom: 'learned-spell-dbf-id' } } },
  ], ['available-hand-space', 'actual-created-murloc', 'actual-discovery-and-taught-spell-link'], {
    triggers: [{ event: START, owner: 'self' }, { event: taughtSpellSelected, owner: 'self' }],
    choice: { kind: 'discover-tavern-spell-to-teach', required: 1, offerCount: null, requiresCurrentLegalOptions: true },
    semanticUnresolved: ['quest-specific-generated-murloc-card-identity-unbound', 'full-hand-generation-discover-order-unbound'],
  }),
  BG33_Reward_020: rewardAt('tavern-spell-stat-gain-quoted', [
    { operation: 'tavern-spell-stat-quality-aura', attack: slot(4, 2), health: slot(2, 1),
      duration: 'while-reward-active', repeatableReward: true, stackLimit: null },
  ], ['current-source-linked-attack-and-health-amounts', 'actual-tavern-spell-stat-gain']),
};

module.exports = { RULES };
