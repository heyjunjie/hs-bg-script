'use strict';

const { records, rulesetId, sources } = require('./card-catalog-37.2.2-260747.json');
const { heroSourceDefinitions, convictionChoices } = require('./season15-hero-sources');
const { battlecruiserRule } = require('./battlecruiser-upgrade-rules');
const SEASON_15_BUILD = sources['hsjson-260747'].build;

const stagePowers = new Set(['BG31_HERO_811p', 'BG31_HERO_811p2', 'BG31_HERO_811p3']);
const openingLocks = { BG22_HERO_201p: 'BG22_HERO_201pe', BG31_HERO_802p: 'BG31_HERO_802pe' };
const sourceTier = (slot, value = null) => ({ basis: 'current-script-slot', slot, value });
const owner = (event, fields = {}) => ({ event, owner: 'self', ...fields });
const roundEnd = 'own-turn-end';
const roundStart = 'own-turn-start';
const MISSILE_POD_MARK = 'BG31_HERO_801ptie';

function season15HeroEffect(facts, live, heroEconomyRule) {
  if (facts.availability?.rulesetId !== rulesetId) return null;
  const { cardId, dbfId } = facts.identity;
  const expected = records[cardId];
  const printed = facts.printed;
  if (!expected || expected.identity.dbfId !== dbfId || expected.printed.templateText !== printed.templateText
    || expected.printed.type !== printed.type || expected.printed.cost !== printed.cost
    || !expected.printed.scriptSlots.every((value, index) => value === printed.scriptSlots[index])) return null;

  if (cardId === 'TB_BaconShop_HP_104') {
    return {
      triggers: [owner(roundEnd), owner(roundStart)],
      effects: [
        { operation: 'add-stats', trigger: roundEnd, sequence: 0, attack: 1, health: 1,
          attachmentCardId: 'TB_BaconShop_HP_104e',
          targets: { owner: 'self', zone: 'BOARD', count: 1, selector: 'current-server-recipient-per-application' },
          applications: { initial: 1, repeats: sourceTier(1) } },
        { operation: 'increase-repeat-counter', trigger: roundStart, sequence: 1, slot: 1, amount: sourceTier(2, 1) },
      ],
      executionStatus: 'requires-current-power-mode-and-legal-option-if-active',
      receiptStatus: 'observed-source-activation-if-required-and-actual-end-turn-stat-arrivals',
      observationRequired: ['current-power-mode-and-cost', 'current-repeat-count', 'same-source-end-turn-buffs'],
      semanticUnresolved: ['current-activation-mode', 'actual-end-turn-allocation-and-counter-advance'],
    };
  }

  if (cardId === 'TB_BaconShop_HP_106' || cardId === 'BG25_HERO_105p' || stagePowers.has(cardId)) {
    const base = heroEconomyRule?.(cardId, printed, dbfId, rulesetId);
    if (!base) return null;
    const family = cardId === 'TB_BaconShop_HP_106' ? 'darkmoon-prizes' : cardId === 'BG25_HERO_105p' ? 'buddies' : 'zerg-mutations';
    const { serverMembership } = heroSourceDefinitions(SEASON_15_BUILD)[family];
    return {
      ...base,
      observationRequired: [...(base.observationRequired ?? []), 'source-linked-current-server-menu'],
      semanticUnresolved: [...(base.semanticUnresolved ?? []), serverMembership],
    };
  }
  if (openingLocks[cardId]) {
    const base = heroEconomyRule?.(cardId, printed, dbfId, rulesetId);
    if (!base) return null;
    return {
      ...base,
      effects: base.effects.map(effect => effect.operation === 'lock-selected-reward'
        ? { ...effect, attachmentCardId: openingLocks[cardId] } : effect),
      receiptStatus: 'selected-card-and-owned-hand-lock-observed-separately',
      observationRequired: [...(base.observationRequired ?? []), 'fresh-legal-play-after-source-lock-release'],
    };
  }
  if (cardId === 'TB_BaconShop_HP_044') {
    const base = heroEconomyRule?.(cardId, printed, dbfId, rulesetId);
    if (!base) return null;
    const spell = 'TB_BaconShop_Triples_01';
    const [skip,open,receive] = base.effects;
    const cast = owner('opening-reward-spell-played', { requiresCurrentLegalOptions: true });
    return { ...base, triggers: [...base.triggers, cast], effects: [
      skip,
      { operation: 'generate-card', trigger: open.trigger, cardId: spell, count: 2, destination: 'HAND',
        tiersInArrivalOrder: [3,4], tierSlot: 1, capacity: 'current-hand-space' },
      { ...open, trigger: cast.event, sourceCardId: spell, tier: sourceTier(1) },
      receive,
    ], receiptStatus: 'owned-opening-spells-and-separate-selected-minion-arrivals',
    observationRequired: ['same-source-opening-reward-spells','observed-tier-menu-per-spell','actual-selected-minion-arrival'],
    semanticUnresolved: [] };
  }

  if (['BG24_HERO_100p','TB_BaconShop_HP_080'].includes(cardId)) {
    const base = heroEconomyRule?.(cardId, printed, dbfId, rulesetId);
    if (!base) return null;
    return {
      ...base,
      receiptStatus: cardId === 'BG24_HERO_100p' ? 'authoritative-quest-and-active-owned-quest-observed-separately'
        : 'authoritative-selected-minion-and-owned-hand-arrival-observed-separately',
    };
  }
  if (cardId === 'BG21_HERO_000p') {
    const base = heroEconomyRule?.(cardId, printed, dbfId, rulesetId);
    if (!base) return null;
    return {
      ...base,
      effects: base.effects.map(effect => effect.operation === 'open-hero-power-upgrade-offer'
        ? { ...effect, knownOptionCardIds: Object.keys(convictionChoices) } : effect),
      receiptStatus: 'authoritative-option-and-independent-current-power-slot-increase',
    };
  }
  if (Object.hasOwn(convictionChoices,cardId)) {
    const [slot,amount] = convictionChoices[cardId], event = 'conviction-upgrade-selected';
    return {
      triggers: [owner(event,{requiresCurrentLegalOptions:true})],
      effects: [{ operation:'increase-hero-power-script-slot', slot, amount, sequence:0, trigger:event,
        targets:{ owner:'self', zone:'HERO_POWER', cardId:'BG21_HERO_000p' } }],
      duration: 'match', executionStatus: 'choose-observed-source-option',
      receiptStatus: 'same-owned-power-slot-increase',
      observationRequired: ['actual-source-menu-and-authoritative-choice','same-power-current-slot-tuple'],
    };
  }
  if (cardId === 'BG34_HERO_004p') {
    const base = heroEconomyRule?.(cardId, printed, dbfId, rulesetId);
    if (!base) return null;
    return {
      ...base,
      effects: base.effects.map(effect => effect.operation === 'enter-timewarp' ? { ...effect,
        observation: { capture: '2026_12_02_08_51_22', buildLine: 215341, offerLine: 240781, coinBalanceLine: 243224,
          quotedPriceLine: 243260, selectedLine: 243429, ownedHandArrivalLine: 244268, closeLine: 244278,
          sampleCardId: 'BG37_Giant_895', visitEdition: 'minor', initialChronum: 2, quotedChronum: 2 } } : effect),
      semanticUnresolved: ['chronum-debit-for-selected-purchase-and-remaining-market-reorder-unobserved'],
    };
  }
  if (cardId === MISSILE_POD_MARK && printed.rawTags?.ENCHANTMENT_INVISIBLE === 1) {
    const event = 'current-host-attachment-observed';
    return {
      triggers: [owner(event)],
      effects: [{ operation: 'observe-attached-state', trigger: event, sequence: 0,
        attachmentCardId: MISSILE_POD_MARK, hostCardIds: ['BG31_HERO_801pt', 'BG31_HERO_801pt_G'],
        relatedUpgradeIds: ['BG31_HERO_801pti', 'BG31_HERO_801pti2'], invisible: true }],
      executionStatus: 'non-interactive-state-marker',
      receiptStatus: 'requires-host-attachment-and-independent-host-multiplier-tag',
      semanticUnresolved: ['missile-pod-marker-emission-and-host-flag-coupling-unobserved'],
    };
  }
  if (cardId === 'BG31_HERO_801p' || cardId.startsWith('BG31_HERO_801pt')) {
    return battlecruiserRule(facts, live, records);
  }
  return null;
}

module.exports = { season15HeroEffect, heroSourceDefinitions };
