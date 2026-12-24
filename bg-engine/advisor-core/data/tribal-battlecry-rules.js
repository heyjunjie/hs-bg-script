'use strict';

const { records } = require('./card-catalog.json');

const BATTLECRY = 'battlecry';
const deployed = 'shared-physical-deployment-and-replay-current-input';
const deployedReceipt = 'complete-known-entity-current-frame-natural-live-pending';
const slot = i => i == null ? { value: 0, slot: null, basis: 'printed-literal' }
  : { slot: i, value: null, basis: 'current-script-slot' };
const literal = n => ({ value: n, basis: 'printed-literal' });
const board = (fields = {}) => ({ owner: 'friendly', zone: 'BOARD', count: 'all', ...fields });
const stats = (targets, attack, health, fields = {}) => ({
  operation: 'add-stats', attack, health, targets, duration: 'permanent', ...fields,
});
const keyword = (targets, value) => ({ operation: 'grant-keyword', keyword: value, targets, duration: 'permanent' });

function tribalBattlecryRule(cardId, facts, context, runtime, { rulesetId, live } = {}) {
  const composite = runtime.compositeTargetRules[cardId], damaging = runtime.damagingNativeRules[cardId];
  const herdDamage = runtime.heroDamageRules[cardId], split = runtime.splitTargetRules[cardId];
  const all = runtime.boardTargetRules[cardId], distinct = runtime.multiTypeRules[cardId];
  const target = runtime.literalTargetRules[cardId], axes = runtime.axisTargetRules[cardId];
  const balladist = runtime.balladistIds.has(cardId);
  const hookfang = require('./hookfang-ids').HOOKFANG_IDS.has(cardId);
  if (!(composite || damaging || herdDamage || split || all || distinct || target || axes || balladist || hookfang)) return null;

  const fixed = records[cardId];
  const { identity, printed } = facts;
  if (identity?.cardId !== cardId || identity.dbfId !== fixed.identity.dbfId ||
      printed.type !== fixed.printed.type || printed.set !== fixed.printed.set ||
      (printed.templateText ?? printed.text) !== fixed.printed.templateText ||
      !fixed.printed.scriptSlots.every((value, i) => (printed.scriptSlots?.[i] ?? null) === value))
    return { conflict: 'native-battlecry-definition-conflict' };

  const implementation = runtime.nativeImplementation(cardId);
  const finish = (forecast, targets, effects, options = {}) => ({
    forecast,
    rule: {
      targets,
      triggers: [{ event: BATTLECRY, owner: 'self' }],
      effects: effects.map((effect, sequence) => ({ trigger: BATTLECRY, implementation, sequence, ...effect })),
      duration: 'permanent',
      executionStatus: deployed,
      receiptStatus: deployedReceipt,
      observationRequired: ['same-deployed-or-replayed-source', 'actual-recipient-and-result',
        'current-effect-parameters', 'natural-client-trigger-and-callback-order'],
      ...options,
    },
  });
  const grant = (targets, pair, fields) => stats(targets, literal(pair[0]), literal(pair[1]), fields);
  const repeatOwner = 'shared-battlecry-repeat';
  const repeated = count => ({ sequenceRepeat: { count, owner: 'fixed-native-primary', battlecryRepeatOwner: repeatOwner } });

  if (balladist) {
    const targets = board({ count: 1, race: 'PIRATE', requiresCurrentLegalOptions: true });
    const golden = fixed.identity.form === 'golden';
    const primary = stats(targets, slot(1), slot(2), {
      repeatOwner, applicationsPerBattlecry: runtime.targetApplications(cardId),
    });
    const afterGold = { event: 'owner-gold-spent', owner: 'self', scope: 'current-turn' };
    const turnReset = { event: 'owner-turn-start', owner: 'self' };
    const offerReveal = { event: 'current-tavern-offer-revealed', owner: 'tavern' };
    const portraitObserved = context?.trinkets?.some(row => row.cardId === 'BG30_MagicItem_987') || live?.current?.scriptSlots?.[0] > 0;
    const fixedPool = rulesetId === 'hsdata-255130-manual-37.0.2-256589';
    const effects = [primary];
    if (!golden) {
      const { baseHealth, healthPerGold } = runtime.ordinaryBalladistSpend;
      effects.push({
        operation: 'initialize-effect-parameter', trigger: offerReveal.event, slot: 2,
        base: baseHealth, addPerGold: healthPerGold, goldFrom: 'owner-gross-gold-spent-this-recruit-turn',
        requiresHealthOnlyVariant: true,
      }, {
        operation: 'increase-effect-parameter', trigger: afterGold.event, slot: 2,
        amountPerGold: healthPerGold, sourceZones: ['HAND', 'BOARD', 'SHOP'],
        appliesToPurchasedOfferBeforeHandArrival: true, requiresHealthOnlyVariant: true,
      }, {
        operation: 'reset-effect-parameter', trigger: turnReset.event, slot: 2,
        value: baseHealth, requiresHealthOnlyVariant: true,
      });
    }
    const compiled = finish('current-battlecry-and-known-resident-health-growth', targets, effects, {
      triggers: [{ event: BATTLECRY, owner: 'self' }, afterGold, turnReset, ...(!golden ? [offerReveal] : [])],
      ...(!golden && fixedPool ? { semanticReferences: [
        { type: 'fixed-pool-exclusion', cardId: 'BG30_MagicItem_987', patch: '36.2.2', url: 'https://hearthstone.blizzard.com/en-gb/news/24293284' },
        { type: 'applied-original', directory: 'Hearthstone_2026_11_28_22_54_54', lines: [174539, 178904, 184159, 185487, 186105] },
      ] } : {}),
      semanticUnresolved: golden ? ['golden-per-gold-axes-and-reset-unbound']
        : fixedPool && !portraitObserved ? [] : ['alternate-portrait-attack-growth-unbound'],
    });
    return compiled;
  }

  if (hookfang) {
    const discover = { event: 'owned-discover-completed', owner: 'self', sourceMustRemainOnBoard: true };
    const goldPlay = { event: 'friendly-golden-minion-played', from: 'HAND', owner: 'self' };
    const targets = board({ race: 'PIRATE', excludeSelf: (printed.templateText ?? printed.text).includes('其他海盗') });
    const amountPerPlay = fixed.identity.form === 'golden' ? 2 : 1;
    return {
      forecast: 'current-discover-growth-and-bound-resident-golden-history',
      rule: {
        targets, triggers: [discover, goldPlay], duration: 'permanent',
        effects: [stats(targets, slot(1), slot(2), {
          trigger: discover.event, implementation: 'hookfang-discovery/shared-SDK-stat-sequence',
        }), {
          operation: 'increase-effect-parameters', trigger: goldPlay.event, slots: [1, 2],
          amountPerPlay, historyKey: 'GoldenMinionsPlayedThisGame', sourceZone: 'BOARD',
          implementation: 'hookfang-discovery/shared-physical-entry-history',
        }],
        semanticUnresolved: ['self-entry-and-discover-merger-trigger-order-unobserved'],
        observationRequired: ['retained-same-source', 'committed-owned-choice', 'source-linked-recipient-stat-gain'],
        receiptStatus: 'same-selected-offer-plus-per-caster-attachment-delta-or-closed-discovery-window',
      },
    };
  }

  if (composite) {
    const targets = { owner: 'friendly-or-tavern', zone: ['BOARD', 'SHOP'], type: 'MINION', count: 1,
      requiresCurrentLegalOptions: true };
    const effects = [keyword(targets, composite.keyword)];
    if (composite.pair.some(Boolean)) effects.push(grant(board({ keyword: composite.keyword, includeNewlyGranted: true }), composite.pair));
    return finish('complete-current-target-keyword-board-followup-worlds', targets, effects, {
      executionStatus: 'shared-targeted-deployment-and-random-replay-current-input',
      receiptStatus: 'complete-owned-and-tavern-current-frame-natural-live-pending',
      replay: { target: 'native-random-board-or-tavern', forecast: 'shared-complete-SDK-worlds', repeatOwner },
    });
  }
  if (damaging || herdDamage) {
    const targets = board({ types: damaging?.races ?? [herdDamage.race], excludeSelf: true });
    const increase = damaging ? stats(targets, slot(1), slot(2)) : grant(targets, herdDamage.pair);
    const hurt = { operation: 'deal-damage', amount: damaging ? 1 : herdDamage.damage,
      targets: damaging ? targets : { owner: 'self', zone: 'HERO', count: 1 }, duration: 'immediate' };
    return finish('complete-current-native-buff-damage-worlds', targets, [increase, hurt], {
      receiptStatus: 'current-max-health-damage-keyword-frame-natural-live-pending',
      ...repeated((damaging ?? herdDamage).loops),
    });
  }
  if (split) {
    const targets = { selector: 'per-effect' };
    const effects = ['BOARD', 'HAND'].map(zone => grant({
      owner: 'friendly', zone, type: 'MINION', count: 1, excludeSelf: zone === 'BOARD',
    }, split.pair, { selection: 'independent-current-random-target', repeatOwner }));
    return finish('complete-current-board-hand-primary-worlds', targets, effects, { random: true });
  }
  if (all) {
    const targets = board({ race: all.race ?? null, keyword: all.keyword ?? null, excludeSelf: !all.includeSelf });
    return finish('complete-current-board-primary-worlds', targets, [grant(targets, all.pair, { repeatOwner })]);
  }
  if (distinct) {
    const targets = board({ count: distinct.limit ?? 1, types: distinct.races ? 'each-listed-current-type' : 'distinct-current-effective-types',
      ...(distinct.races ? { races: distinct.races, independentSelections: true, sameCarrierMayReceiveMultiple: true }
        : { allTypeConsumesOneSlot: true }) });
    const selection = distinct.races ? 'ordered-independent-listed-types' : 'existing-bipartite-matching-with-current-total-limit';
    return finish('complete-current-distinct-type-worlds', targets, [grant(targets, distinct.pair, { selection, repeatOwner })], {
      random: true,
    });
  }

  const targets = board({ race: target?.race ?? (runtime.murlocTargetIds.has(cardId) ? 'MURLOC' : null),
    count: target?.targetCount ?? 1, requiresCurrentLegalOptions: true });
  const tier = context?.tier;
  const valueFromTier = { value: Number.isInteger(tier) && tier >= 1 && tier <= 7 ? tier : null, basis: 'current-tavern-tier' };
  const pair = target ? target.tier ? [valueFromTier, valueFromTier] : target.pair.map(literal) : axes.map(slot);
  const typeCount = runtime.murlocCountTargetIds.has(cardId);
  const axisScale = typeCount ? 'current-friendly-murloc-count-including-deployed-source'
    : runtime.keywordTargetIds.has(cardId) ? 'current-friendly-bonus-keyword-count'
    : ['BG31_841', 'BG31_841_G', 'BG33_846', 'BG33_846_G'].includes(cardId) ? 'friendly-minions-dead-last-combat'
    : runtime.castTargetRules[cardId] ? 'tavern-spells-cast-this-turn'
    : null;
  const effects = [];
  if (target?.tier || axes || target.pair.some(Boolean)) effects.push(stats(targets, ...pair, {
    ...(target?.tier ? { scale: 'current-player-tier' } : axes ? typeCount
      ? { scale: axisScale }
      : { ...(axisScale ? { scale: axisScale } : {}), currentTupleAlreadyIncludesHistory: true } : {}),
    repeatOwner, applicationsPerBattlecry: runtime.targetApplications(cardId),
  }));
  if (target?.keyword) effects.push(keyword(targets, target.keyword));
  return finish('current-target-primary-shared-native-stat-and-repeat', targets, effects, {
    executionStatus: target?.replayOnly ? 'multi-target-current-input-unbound'
      : 'current-targeted-deployment-preflight-implemented-natural-live-pending',
    receiptStatus: target?.replayOnly ? 'native-replay-projection-only'
      : 'current-source-target-retained-stats-and-granted-keywords-implemented-natural-live-pending',
    replay: { target: 'native-random-current-roster', forecast: 'shared-finite-SDK-worlds', repeatOwner },
    semanticUnresolved: axes && !axisScale ? ['current-tuple-growth-and-reset-not-fully-bound'] : [],
  });
}

module.exports = { tribalBattlecryRule };
