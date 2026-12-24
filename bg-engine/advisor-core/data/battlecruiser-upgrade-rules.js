'use strict';

const { records } = require('./card-catalog.json');
const prefix = 'BG31_HERO_801pt';
const ships = [prefix, prefix + '_G'];
const liftOff = 'BG31_HERO_801p';
const upgrades = {
  a: { attachment: 'ae', slot: 1, stat: 'attack' },
  b: { attachment: 'be', slot: 2, stat: 'health' },
  c: { attachment: 'ce', slot: 1, event: 'combat-start' },
  d: { attachment: 'de', slot: 1, event: 'rally' },
  e: { attachment: 'ee', slot: 1, event: 'deathrattle' },
  f: { attachment: 'fe', event: 'owner-turn-start' },
  h: { attachment: 'he', event: 'owner-turn-end' },
  i: { event: 'attachment-applied' },
  j: { attachment: 'je', event: 'reborn' },
};
const byAttachment = Object.fromEntries(Object.entries(upgrades).filter(([, rule]) => rule.attachment)
  .map(([key, rule]) => [rule.attachment, key]));
const host = { owner: 'self', selector: 'actual-battlecruiser-installation-host', cardIds: ships };
const combatSdk = 'fixed-sdk/battlecruiser';
const battlecruiserUpgrade = { cardType: 'BATTLEGROUND_SPELL', pool: 'battlecruiser-upgrades' };
const slotValue = (slot, printedDefault) => ({
  slot, value: null, basis: 'current-script-slot', ...(printedDefault == null ? {} : { printedDefault }),
});
const matchFixed = (id, identity, printed, catalog) => {
  const frozen = catalog[id];
  return frozen && identity.dbfId === frozen.identity.dbfId && printed.type === frozen.printed.type &&
    printed.set === 'BATTLEGROUNDS' && printed.templateText === frozen.printed.templateText &&
    printed.cost === frozen.printed.cost && printed.tier === frozen.printed.tier &&
    frozen.printed.scriptSlots.every((v, i) => printed.scriptSlots?.[i] === v);
};

function payoff(kind, amount) {
  switch (kind) {
    case 'c':
      return { operation: 'deal-damage', amount, targets: {
        zone: 'BOARD', owner: 'enemy', count: 1, selector: 'highest-current-health',
        excludesDefeated: true, tiedTargets: 'native-random',
        retargetPolicy: 'reuse-opening-target-while-living-otherwise-reselect-highest',
      }, repetitionsFrom: { tag: 'BACON_YAMATO_CANNON', default: 1, whenSet: 2 },
      perAttachment: true, duration: 'immediate', implementation: combatSdk };
    case 'd':
      return { operation: 'add-stat', stat: 'attack', amount, targets: {
        zone: 'BOARD', owner: 'self', count: 'all', exclude: 'source',
      }, attachmentStack: 'sum-before-application', duration: 'combat', implementation: combatSdk };
    case 'e':
      return { operation: 'add-stats', attack: amount, health: amount, targets: {
        zone: 'BOARD', owner: 'self', selector: 'leftmost-living-minion',
      }, attachmentStack: 'sum-before-application', duration: 'combat', implementation: combatSdk };
    case 'f':
      return { operation: 'grant-free-purchase', count: 1, applicableTo: battlecruiserUpgrade,
        duration: 'current-owner-turn', target: 'upgrade-purchase-cost' };
    case 'h':
      return { operation: 'generate-card', count: 1, destination: 'HAND', capacity: 'current-hand-limit',
        pool: { cardType: 'MINION', race: 'MECH', keyword: 'MAGNETIC' }, random: true };
    case 'j':
      return { operation: 'restore-reborn-source',
        restore: ['maximum-health', 'maximum-attack', 'enchantments', 'divine-shield', 'taunt', 'windfury', 'poisonous'],
        targets: { selector: 'same-battlecruiser-reborn-result' }, implementation: combatSdk };
  }
}

function battlecruiserRule(facts, live, catalog = records) {
  const { identity, printed } = facts;
  const id = identity?.cardId;
  if (id === liftOff && matchFixed(id, identity, printed, catalog)) {
    const start = 'match-start', refresh = 'tavern-refreshed';
    const opening = { owner: 'self', selector: 'actual-opening-arrival', count: 1 };
    const tavern = { owner: 'tavern', zone: 'SHOP', count: 1 };
    return {
      triggers: [{ event: start, owner: 'self' }, { event: refresh, owner: 'self' }],
      targets: { selector: 'per-effect' },
      effects: [{
        operation: 'generate-card', trigger: start, cardId: ships[0], count: 1, targets: opening,
        baseStats: { attack: 2, health: 2 }, sequence: 0,
      }, {
        operation: 'add-special-tavern-offer', trigger: refresh, pool: battlecruiserUpgrade,
        count: 1, requiresOwnedCardIds: ships, targets: tavern, sequence: 1,
      }],
      random: true,
      executionStatus: 'automatic-on-source-event',
      receiptStatus: 'actual-opening-ship-arrival-and-refresh-linked-upgrade-entity',
      observationRequired: ['opening-arrival-zone', 'actual-refresh-and-upgrade-entity'],
      semanticUnresolved: ['opening-arrival-zone-and-owned-ship-eligible-zones-unbound', 'current-upgrade-pool-selection-unbound'],
    };
  }
  if (!id?.startsWith(prefix)) return null;
  const suffix = id.slice(prefix.length);
  const isAttachment = printed.type === 'ENCHANTMENT';
  const kind = isAttachment ? byAttachment[suffix] : /^([a-fh-j])(?:[2-7])?$/.exec(suffix)?.[1];
  const spec = upgrades[kind];
  if (!spec || printed.type !== (isAttachment ? 'ENCHANTMENT' : 'BATTLEGROUND_SPELL') ||
      !matchFixed(id, identity, printed, catalog)) return null;

  const trigger = isAttachment ? spec.event ?? 'attachment-applied' : 'upgrade-spell-resolved';
  const amount = spec.slot ? slotValue(spec.slot, isAttachment ? null : printed.scriptSlots[spec.slot - 1]) : null;
  const attachmentId = spec.attachment ? prefix + spec.attachment : null;
  const later = payoff(kind, amount);
  const install = spec.stat ? { operation: 'add-stat', stat: spec.stat, amount, attachmentId }
    : kind === 'i' ? { operation: 'set-entity-trigger-multiplier', tag: 'BACON_YAMATO_CANNON', count: 2,
      attachmentId: prefix + 'ie', appliesTo: prefix + 'ce' }
    : { operation: 'attach-battlecruiser-upgrade', attachmentId, ...(amount ? { amount } : {}),
      ...(kind === 'j' ? { grantsKeyword: 'REBORN' } : {}), effectWhileAttached: { ...later, trigger: spec.event } };
  const observedCost = live?.current?.cost;
  const semanticUnresolved = kind === 'f' ? ['free-upgrade-credit-stacking-with-several-hosts-unbound']
    : kind === 'h' ? ['current-magnetic-generation-pool-membership-and-stacking-unbound'] : [];
  return {
    triggers: [{ event: trigger, owner: 'self' }],
    targets: host,
    effects: [{ targets: host, ...(isAttachment && later ? later : install), trigger, sequence: 0 }],
    duration: 'while-attached',
    ...(!isAttachment ? {
      tavernTier: printed.tier,
      cost: { type: 'current-action-payment', value: Number.isSafeInteger(observedCost) && observedCost >= 0 ? observedCost : null,
        printedDefault: printed.cost },
    } : {}),
    random: kind === 'c' || kind === 'h',
    executionStatus: isAttachment ? ['c', 'd', 'e', 'j'].includes(kind) ? 'fixed-sdk-battlecruiser-callback' : 'attached-host-passive'
      : 'upgrade-install-input-form-awaits-current-client-options',
    receiptStatus: isAttachment ? 'actual-host-attachment-and-trigger-result' : 'actual-upgrade-payment-and-host-change',
    observationRequired: ['same-owned-battlecruiser-host', isAttachment ? 'current-host-attachment-slots' : 'current-upgrade-offer-and-host-installation'],
    semanticUnresolved,
  };
}

module.exports = { battlecruiserRule };
