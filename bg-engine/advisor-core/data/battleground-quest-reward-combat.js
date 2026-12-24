'use strict';

const START = 'combat-start';
const END = 'combat-end';
const DEATH = 'friendly-minion-died';
const SUMMON = 'friendly-minion-summoned';
const AURA = 'conditional-aura';
const AVENGE = 'avenge';
const amount = value => ({ value, basis: 'printed-literal' });
const stats = (attack, health) => ({ attack: amount(attack), health: amount(health) });
const effect = (trigger, operation, fields) => ({ trigger, operation, ...fields });
const avenge = threshold => ({ event: AVENGE, scope: 'combat', actor: 'self', countEvent: DEATH,
  threshold, thresholdTag: 'SCORE_VALUE_1', reset: 'on-payout' });
const friendly = selector => ({ owner: 'friendly', zone: 'BOARD', selector });

const RULES = {
  BG24_Reward_109: {
    triggers: [{ event: START, owner: 'self' }],
    effects: [effect(START, 'make-golden', { targets: friendly('distinct-leftmost-and-rightmost-minions'), duration: 'combat' })],
    observationRequired: ['current-combat-board-order-and-golden-forms'],
    duration: 'combat',
  },
  BG24_Reward_111: {
    triggers: [{ event: START, owner: 'self' }],
    effects: [effect(START, 'summon-copy', { targets: friendly('highest-health-minion'), count: amount(1),
      destination: 'BOARD', capacity: 'combat-board-limit', copies: 'current-minion-form', duration: 'combat' })],
    observationRequired: ['current-combat-minion-health-and-board-space'],
    semanticUnresolved: ['highest-health-copy-tie-selection-unbound'],
    duration: 'combat',
  },
  BG24_Reward_113: {
    triggers: [{ event: DEATH, owner: 'self', requiredKeyword: 'DEATHRATTLE' }],
    effects: [effect(DEATH, 'add-stats', { ...stats(5, 5), recipient: 'dead-friendly-minion', duration: 'permanent' })],
    observationRequired: ['same-minion-recruit-stat-retention', 'source-linked-original-deathrattle-minion-death'],
    duration: 'permanent',
  },
  BG24_Reward_123: {
    triggers: [{ event: 'battlecry-triggered', owner: 'self', ordinal: 1, scope: 'owner-turn' }],
    effects: [effect('battlecry-triggered', 'extra-trigger', { effectFamily: 'battlecry', amount: amount(2),
      target: 'same-first-battlecry', reset: 'owner-turn-start' })],
    observationRequired: ['observed-owner-turn-first-battlecry-and-repeat-order'],
  },
  BG24_Reward_125: {
    triggers: [{ event: AURA, owner: 'self' }],
    effects: [effect(AURA, 'add-stats', { ...stats(4, 0), targets: friendly('all-friendly-minions'), duration: 'while-reward-active' })],
    observationRequired: ['current-owned-reward-and-already-applied-minion-auras'],
    duration: 'while-reward-active',
  },
  BG24_Reward_138: {
    triggers: [{ event: END, owner: 'self' }],
    effects: [effect(END, 'copy-original-minion', { source: 'last-friendly-minion-death-in-combat',
      destination: 'HAND', count: amount(1), capacity: 'current-hand-limit' })],
    observationRequired: ['ordered-friendly-combat-deaths', 'current-hand-space-and-source-linked-arrival'],
  },
  BG24_Reward_312: {
    triggers: [{ event: START, owner: 'self' }],
    effects: [effect(START, 'add-stats', { ...stats(12, 12), targets: friendly('all-friendly-minions-at-trigger'), duration: 'combat' })],
    observationRequired: ['current-combat-roster-and-source-dispatch'],
    duration: 'combat',
  },
  BG24_Reward_364: {
    triggers: [{ event: AURA, owner: 'self' }, { event: 'friendly-minion-after-attack', owner: 'self' }],
    effects: [effect(AURA, 'add-stats', { ...stats(7, 7), targets: friendly('all-friendly-minions'), duration: 'while-reward-active' }),
      effect('friendly-minion-after-attack', 'destroy-friendly-minion', { recipient: 'attacking-minion', duration: 'combat' })],
    observationRequired: ['current-owned-reward-and-already-applied-minion-auras', 'resolved-attack-actor'],
    duration: 'per-effect',
  },
  BG27_Reward_502: {
    triggers: [avenge(3)],
    effects: [effect(AVENGE, 'deal-damage', { amount: amount(10),
      targets: { owner: 'enemy', zone: 'BOARD', selector: 'highest-current-health-minion', count: 1 }, duration: 'combat' })],
    observationRequired: ['current-combat-deaths-and-enemy-health'],
    semanticUnresolved: ['highest-health-damage-tie-selection-unbound'],
    duration: 'combat',
  },
  BG27_Reward_806: {
    triggers: [{ event: END, owner: 'self' }],
    effects: [effect(END, 'discover-minion', { source: { owner: 'last-opponent', zone: 'BOARD', golden: false },
      preservesAttachments: true, count: amount(1), destination: 'HAND', requiresCurrentLegalOptions: true })],
    observationRequired: ['observed-opponent-minion-offers', 'selection-and-retained-attachments'],
    semanticUnresolved: ['last-opponent-offer-roster-capture-point-unbound'],
    executionStatus: 'selection-requires-live-options',
  },
  BG28_Reward_504: {
    triggers: [avenge(3)],
    effects: [effect(AVENGE, 'generate-cards', { count: amount(1), pool: { cardType: 'BATTLEGROUND_SPELL', family: 'tavern-spell' },
      destination: 'HAND', capacity: 'current-hand-limit', random: true })],
    observationRequired: ['source-linked-random-tavern-spell-arrival'],
    random: true,
  },
  BG28_Reward_505: {
    triggers: [{ event: SUMMON, owner: 'self', scope: 'combat' }, avenge(4)],
    effects: [effect(SUMMON, 'add-stats', { axes: ['attack', 'health'],
      amount: { value: null, slot: 1, basis: 'current-script-slot', printedDefault: 1 },
      recipient: 'summoned-minion', duration: 'combat' }),
      effect(AVENGE, 'increase-source-stat-counter', { slot: 1, amount: { value: 1, basis: 'fixed-sdk-callback' }, duration: 'permanent' })],
    observationRequired: ['observed-combat-summon-and-reward-slot', 'retained-increment-after-combat'],
    duration: 'per-effect',
  },
  BG28_Reward_518: {
    triggers: [avenge(7), { event: 'friendly-board-space-available', owner: 'self', scope: 'combat' }],
    effects: [effect(AVENGE, 'queue-combat-summon', { count: amount(1), pendingSlot: 1, cardId: 'BG28_Reward_518t' }),
      effect('friendly-board-space-available', 'summon', { cardId: 'BG28_Reward_518t', dbfId: 110552,
        attack: amount(50), health: amount(50), races: ['ALL'], count: amount(1), fromPendingSlot: 1,
        when: 'summon-queued', destination: 'BOARD', duration: 'combat' })],
    observationRequired: ['observed-avenge-progress-and-board-space', 'actual-token-summon'],
    duration: 'combat',
  },
  BG33_Reward_003: {
    triggers: [{ event: START, owner: 'self' }],
    effects: [effect(START, 'grant-keyword', { keyword: 'DIVINE_SHIELD', targets: friendly('leftmost-minion'), duration: 'combat' }),
      effect(START, 'force-attack', { attacker: 'same-shield-recipient', order: 'immediate-after-shield', duration: 'combat' })],
    observationRequired: ['current-leftmost-minion-and-engine-attack-resolution'],
    duration: 'combat',
  },
  BG33_Reward_004: {
    triggers: [avenge(2)],
    effects: [effect(AVENGE, 'gain-free-refreshes', { count: amount(1), destination: 'player-refresh-bank',
      duration: 'until-consumed' })],
    observationRequired: ['observed-combat-source-death-count-and-free-refresh-grant', 'current-recruit-refresh-quote'],
    duration: 'until-consumed',
  },
};

module.exports = { RULES };
