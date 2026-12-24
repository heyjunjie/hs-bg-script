'use strict';

const { records } = require('./card-catalog.json');
const sources = new Map();
const board = { zone: 'BOARD', owner: 'self' };
const self = { ...board, selector: 'source', count: 1 };
const atPosition = (selector, count = 1, extras = {}) => ({ ...board, selector, count, ...extras });
const replay = (ability, targets, timing) => ({ operation: 'trigger-minion-ability', ability, targets, targetTiming: timing,
  ...(ability === 'deathrattle' && { requiresCarrierDeath: false }) });
const read = (selector, stat, extra = {}) => ({ ...board, selector, stat, ...extra });
const add = (targets, values, multiplier = 1) => ({ operation: 'add-stats-from-observation', targets, values, multiplier });
const pair = (cardId, event, hook, build, options = {}) => {
  sources.set(cardId, { event, hook, ...build(false), ...options });
  const goldenId = records[cardId].identity.goldenId;
  sources.set(goldenId, { event, hook, ...build(true), ...options });
};
const summon = (cardId, count, fields = {}) => ({
  operation: 'summon', cardId, count, targets: board, destination: 'BOARD', capacity: 'current-board-limit',
  placement: 'native-source-relative-order', ...fields,
});
const summonPair = (cardId, hook, normal, golden = normal) => pair(cardId, 'deathrattle', hook,
  isGolden => ({ effects: [summon(...(isGolden ? golden : normal))] }));

// The fixed combat engine already dispatches these callbacks. These bindings
// expose their inputs, ordering and scope to the shared effect model.
const leftDeath = (count, extras) => atPosition('leftmost-eligible', count, { filter: 'valid-deathrattle', ...extras });
for (const [cardId, count, hook] of [
  ['BG27_079', 2, 'hawkstrider-herald'],
  ['BG34_Giant_370', 'all', 'timewarped-hawkstrider'],
]) {
  pair(cardId, 'combat-start', hook, golden => ({
    effects: [replay('deathrattle', leftDeath(count), 'snapshot-at-activation')],
    repetitions: golden ? 2 : 1, repeatOrder: 'all-repeats-per-target',
  }));
}
for (const [cardId, ability, hook, exceptions] of [
  ['BG26_801', 'battlecry', 'rylak-metalhead', []],
  ['BG34_Giant_331', 'deathrattle', 'timewarped-warghoul', ['BG34_Giant_331', 'BG34_Giant_331_G']],
]) {
  pair(cardId, 'deathrattle', hook, golden => ({
    effects: [replay(ability, atPosition('adjacent-to-source',
      golden ? 'all' : 1, { filter: 'valid-' + ability, excludeCardIds: exceptions }), 'select-from-current-neighbors')],
    random: !golden,
  }));
}
pair('BGS_078', 'rally', 'monstrous-macaw', golden => ({
  effects: [replay('deathrattle', leftDeath(1, { exclude: 'source' }), 'snapshot-at-activation')],
  repetitions: golden ? 2 : 1, repeatOrder: 'repeat-selected-target',
}));
for (const [cardId, includeDeathrattle, hook] of [
  ['BG30_008', false, 'greenskeeper'],
  ['BG34_Giant_041', true, 'timewarped-greenskeeper'],
]) {
  pair(cardId, 'rally', hook, golden => ({
    effects: (includeDeathrattle ? ['battlecry', 'deathrattle'] : ['battlecry']).map(ability =>
      replay(ability, atPosition('rightmost-eligible', 1, { filter: 'living-valid-' + ability }), 'reselect-before-each-effect')),
    repetitions: golden ? 2 : 1, repeatOrder: 'effects-in-order-per-iteration',
  }));
}
pair('BG34_Giant_318', 'owner-turn-end', 'timewarped-murk-eye', golden => ({
  effects: [replay('battlecry', { ...board, filter: 'board-battlecry', count: 'all' }, 'snapshot-at-activation')],
  repetitions: golden ? 2 : 1, repeatOrder: 'board-order-per-iteration',
}));
pair('BG30_119', 'combat-start', 'sky-pirate-flagbearer', golden => ({
  effects: [{ operation: 'attach-deathrattle', cardId: golden ? 'BG30_119_Ge' : 'BG30_119e',
    targets: { ...board, count: 'all', race: 'PIRATE', exclude: 'source' } }],
}));
pair('BG34_Giant_342', 'combat-start', 'timewarped-hag', golden => {
  const targets = atPosition(golden ? 'adjacent-to-source' : 'right-of-source',
    golden ? 'all' : 1, { race: 'UNDEAD' });
  return { effects: [{ operation: 'grant-keyword', keyword: 'REBORN', targets },
    { operation: 'attach-reborn-retention', cardId: 'BG31_HERO_801ptje', retainHealth: 'max',
      retainAttachments: true, targets }] };
});
pair('BG32_330', 'combat-start', 'flighty-scout', golden => ({
  effects: [{ operation: 'summon-copy', source: { owner: 'self', zone: 'HAND', selector: 'source', requiresUnlocked: true },
    targets: board, count: 1, consumesHandCard: false, statsMultiplier: golden ? 2 : 1, capacity: 'current-board-limit' }],
}));
for (const [cardId, adjacent, hook] of [
  ['BG26_354', false, 'choral-mrrrglr'],
  ['BG34_Giant_321', true, 'timewarped-mrrrglr'],
]) {
  pair(cardId, 'combat-start', hook, golden => ({
    effects: [add(adjacent ? atPosition('adjacent-to-source', 'all', { race: 'MURLOC' }) : self,
      { attack: 'sum-current-friendly-hand-minion-attack', health: 'sum-current-friendly-hand-minion-health' },
      adjacent ? 1 : golden ? 2 : 1)],
    ...(adjacent && { repetitions: golden ? 2 : 1, repeatOrder: 'board-order-per-iteration' }),
    observationRequired: ['actual-hand-stats-or-native-observed-choral-total'],
  }));
}
pair('BG33_300', 'combat-start', 'all-seeing-elder', golden => ({
  effects: [add(self, { attack: read('leftmost', 'current-attack'), health: read('rightmost', 'current-health') })],
  repetitions: golden ? 2 : 1, repeatOrder: 'repeat-values-read-at-activation',
}));
for (const [cardId, statPrefix, hook] of [
  ['BG31_HERO_802pt4', 'current', 'immortal'],
  ['BG34_Giant_597', 'max', 'timewarped-immortal'],
]) {
  pair(cardId, 'combat-start', hook, golden => ({
    effects: [add(self, { attack: read('adjacent-to-source', statPrefix + '-attack', { aggregate: 'sum' }),
      health: read('adjacent-to-source', statPrefix + '-health', { aggregate: 'sum' }) }, golden ? 2 : 1)],
  }));
}
pair('BG20_HERO_201_Buddy', 'combat-start', 'master-gadrin', golden => ({
  effects: [add(atPosition(golden ? 'adjacent-to-source' : 'left-of-source', golden ? 'all' : 1),
    { health: { from: 'recipient', stat: 'current-attack' } })],
}));

// Explicit token identities from the pinned dispatcher, including the four
// legacy tokens served by the shared card reader outside the main BG catalog.
const externalTokens = {
  BRM_006t: 2779,
  skele21: 471,
  RLK_833t: 85153,
  AV_309t: 70303,
};
for (const [id, normalToken, normalCount, goldenToken, goldenCount = normalCount] of [
  ['BOT_445', 'BOT_445t', 1, 'TB_BaconUps_002t'],
  ['BG_AV_309', 'AV_309t', 1, 'AV_309t', 2],
  ['BG21_029', 'BRM_006t', 2, 'BRM_006t', 4],
  ['BG_EX1_556', 'skele21', 1, 'TB_BaconUps_006t'],
  ['BG_KAR_005', 'BG_KAR_005a', 1, 'TB_BaconUps_004t'],
  ['BGS_014', 'BRM_006t', 1, 'TB_BaconUps_030t'],
  ['BG_BOT_312', 'BG_BOT_312t', 3, 'TB_BaconUps_032t'],
  ['BOT_537', 'BOT_537t', 1, 'TB_BaconUps_039t'],
  ['BG_EX1_534', 'BG_EX1_534t', 2, 'TB_BaconUps_049t'],
  ['BG_DMF_533', 'BG_DMF_533t', 2, 'TB_BaconUps_309t'],
  ['BG_LOOT_368', 'BG_CS2_065', 3, 'TB_BaconUps_059t'],
  ['BG26_ETC_321', 'BG_GVG_085', 3, 'BG_GVG_085_G'],
]) summonPair(id, 'deathrattle-spawns', [normalToken, normalCount], [goldenToken, goldenCount]);
for (const [id, token, count] of [
  ['OG_216', 'OG_216a', 2], ['UNG_010', 'UNG_201t', 3], ['BG26_RLK_833', 'RLK_833t', 1],
]) sources.set(id, { event: 'deathrattle', hook: 'deathrattle-spawns', effects: [summon(token, count)] });
for (const [id, hook, normal, golden] of [
  ['BG32_172', 'auto-assembler', ['BG_TTN_401', 1], ['BG_TTN_401_G', 1]],
  ['BG27_008t', 'mechorse', ['BG27_008t2', 1], ['BG27_008_Gt2', 1]],
  ['BG35_604', 'sewer-lord', ['BG19_010', 2], ['BG19_010_G', 2]],
  ['BG33_157', 'void-earl', ['BG_CS2_065', 2], ['BG_CS2_065', 4]],
  ['BGS_061', 'scallywag', ['BGS_061t', 1, { attackImmediately: true }],
    ['TB_BaconUps_141t', 1, { attackImmediately: true }]],
  ['BG34_630', 'twilight-hatchling', ['BG34_630t', 1, { attackImmediately: true }],
    ['BG34_630t', 2, { attackImmediately: true }]],
  ['BG34_731', 'twilight-broodmother', ['BG34_630', 2, { addedKeywords: ['TAUNT'] }],
    ['BG34_630', 4, { addedKeywords: ['TAUNT'] }]],
]) summonPair(id, hook, normal, golden);
const beetle = count => summon('BG28_603t', count, { stats: 'current-owner-beetle-stats' });
const nativeDeathrattle = { registryPriority: true, duration: 'trigger-phase' };
pair('BG31_803', 'deathrattle', 'buzzing-vermin', golden => ({
  effects: [{ ...beetle(golden ? 2 : 1), duration: 'trigger-phase' }],
}), nativeDeathrattle);
pair('BG31_807', 'deathrattle', 'nest-swarmer', golden => ({ effects: [beetle(golden ? 6 : 3)] }));
const growthSlot = slot => ({ basis: 'current-script-slot', slot, value: null });
for (const [id, hook, race, keyword, counts, excluded] of [
  ['BG28_309', 'mummifier', 'UNDEAD', 'REBORN', [1, 2], ['BG28_309', 'BG28_309_G']],
  ['BGS_040', 'deathrattle-spawns', 'DRAGON', 'DIVINE_SHIELD', [3, 6], []],
]) pair(id, 'deathrattle', hook, golden => ({
  effects: [{ operation: 'grant-keyword', keyword, duration: 'trigger-phase',
    targets: atPosition('current-eligible-random', counts[Number(golden)],
    { race, distinct: true, exclude: 'already-has-keyword', ...(excluded.length && { excludeCardIds: excluded }) }) }],
  random: true,
}), nativeDeathrattle);
const literal = value => ({ value, basis: 'printed-literal' });
for (const [id, hook, attackAxis] of [
  ['BG32_880', 'friendly-geist', true], ['BG36_104', 'dark-puppeteer', false],
]) pair(id, 'deathrattle', hook, golden => ({
  effects: [{ operation: 'increase-cast-quality', quality: 'tavern-spell',
    attack: literal(attackAxis ? golden ? 2 : 1 : 0),
    health: attackAxis ? literal(0) : { ...growthSlot(1), fallbackWhenZeroOrMissing: golden ? 8 : 4 },
    duration: 'match', targets: { owner: 'self', zone: 'PLAYER' } }],
}), { registryPriority: true, duration: 'match' });
const beetleGrowth = trigger => ({
  operation: 'increase-owner-beetle-stats', trigger, duration: 'match',
  attack: growthSlot(3), health: growthSlot(4), affectsExistingAndFutureBeetles: true,
});
pair('BG31_801', 'battlecry', 'forest-rover', golden => ({
  effects: [beetleGrowth('battlecry'), { ...beetle(golden ? 2 : 1), trigger: 'deathrattle' }],
}));
pair('BG34_Giant_687', 'battlecry', 'timewarped-nest-swarmer', golden => ({
  effects: ['battlecry', 'deathrattle', 'rally'].flatMap(trigger =>
    [beetleGrowth(trigger), { ...beetle(golden ? 2 : 1), trigger }]),
}));
pair('BG31_808', 'avenge', 'runed-progenitor', golden => ({
  counter: { threshold: 3, scope: 'combat', advancesOn: 'friendly-minion-died', reset: 'on-payout' },
  effects: [beetleGrowth('avenge'), { ...beetle(golden ? 2 : 1), trigger: 'deathrattle' }],
}));

pair('BG_CFM_316', 'deathrattle', 'deathrattle-spawns', golden => ({
  effects: [summon(golden ? 'TB_BaconUps_027t' : 'BG_CFM_316t', { from: 'source-current-attack', maximum: 7 })],
}));
pair('BG34_Giant_674', 'deathrattle', 'timewarped-icky-imp', golden => ({
  effects: [summon('BG_AV_309t', golden ? 4 : 2, { stats: { attack: 'source-max-attack', health: 'source-max-health' } })],
}));
pair('BG34_Giant_618', 'deathrattle', 'timewarped-caretaker', golden => ({
  effects: [summon('BG_ICC_026t', golden ? 10 : 5),
    { operation: 'increase-owner-race-stat', race: 'UNDEAD', attack: 1, duration: 'match', condition: 'per-canceled-source-summon' }],
}));
pair('BG21_025', 'deathrattle', 'deathrattle-spawns', golden => ({
  effects: [summon(golden ? 'TB_BaconUps_032t' : 'BG_BOT_312t', 6),
    { operation: 'add-stats', attack: golden ? 2 : 1, health: golden ? 2 : 1, condition: 'per-source-summon-exceeding-board-capacity',
      targets: { ...board, count: 'all', race: 'MECH', includeSourceSpawnsThatFit: true } }],
}));
pair('BG32_430', 'deathrattle', 'glowgullet-warlord', golden => ({
  effects: [summon(golden ? 'BG32_430t_G' : 'BG32_430t', 2),
    { operation: 'play-blood-gems', countPerRecipient: golden ? 2 : 1, consumesHandCards: false,
      targets: { ...board, selector: 'new-minions-from-this-trigger' }, timing: 'before-summon-placement' }],
}));
pair('BG27_081', 'deathrattle', 'deathrattle-spawns', golden => ({
  effects: [{ operation: 'resummon-combat-death', targets: board, count: golden ? 2 : 1, capacity: 'current-board-limit',
    source: { from: 'same-combat-friendly-death-order', race: 'DEMON', selector: 'first-eligible' },
    stats: { attack: 'dead-minion-max-attack', health: 'dead-minion-max-health' } }],
}));
for (const [id, hook, race, shield] of [
  ['BG26_350', 'bassgill', 'MURLOC', false], ['BG34_Giant_071', 'timewarped-bassgill', null, true],
]) pair(id, 'deathrattle', hook, golden => ({
  effects: [{ operation: 'summon-copy', targets: board, count: golden ? 2 : 1, capacity: 'current-board-limit',
    source: { owner: 'self', zone: 'HAND', cardType: 'MINION', excludeLocked: true, rankBy: 'current-health',
      ties: 'native-eligible-selection', ...(race && { race }) },
    consumesHandCard: false, distinctSources: true, ...(shield && { addedKeywords: ['DIVINE_SHIELD'] }) }],
  random: true,
}));

const avengeCounter = threshold => ({
  threshold, scope: 'combat', advancesOn: 'friendly-minion-died', reset: 'on-payout',
});
const hand = { zone: 'HAND', owner: 'self' };
const award = (cardId, count, extra = {}) => ({
  operation: 'generate-card', ...(cardId && { cardId }), count, targets: hand, destination: 'HAND',
  capacity: 'current-hand-limit', ...extra,
});
for (const [id, hook, threshold, cardId, deathrattle] of [
  ['BG33_153', 'cupcake-peddler', 4, 'BG28_607'],
  ['BG32_324', 'drustfallen-butcher', 4, 'BG28_604'],
  ['BG34_PreMadeChamp_022', 'timewarped-primscale', 2, 'BG28_169'],
  ['BG34_PreMadeChamp_031', 'timewarped-stormcloud', 3, 'BGS_123', true],
]) pair(id, 'avenge', hook, golden => ({
  counter: avengeCounter(threshold),
  effects: [award(cardId, golden ? 2 : 1),
    ...(deathrattle ? [award(cardId, golden ? 2 : 1, { trigger: 'deathrattle' })] : [])],
}));
const randomAward = (poolSelector, count, fields = {}) =>
  award(null, count, { ...fields, poolSelector, random: true });
for (const [id, hook, threshold, pool, eligibility] of [
  ['BG34_632', 'incubation-researcher', 3, 'current-chromadrake-pool'],
  ['BG31_HERO_802pt7', 'mothership', 4, 'current-protoss-minion-pool', { maxTier: 'current-owner-tavern-tier' }],
  ['BG34_Giant_598', 'timewarped-mothership', 4, 'current-protoss-minion-pool', { maxTier: 'current-owner-tavern-tier' }],
  ['BG23_014', 'pashmar-the-vengeful', 3, 'current-spellcraft-pool', { maxTier: 'current-owner-tavern-tier' }],
  ['BG34_Giant_605', 'timewarped-traveler', 4, 'current-lesser-timewarp-pool', { cost: 1, maxTier: 4, golden: false }],
]) pair(id, 'avenge', hook, golden => ({
  counter: avengeCounter(threshold), random: true,
  effects: [randomAward(pool, golden ? 2 : 1, eligibility)],
}));
pair('BG34_Giant_211', 'avenge', 'timewarped-pashmar', golden => ({
  counter: avengeCounter(3), random: true,
  effects: [
    randomAward('current-spellcraft-pool', golden ? 2 : 1, { maxTier: 'current-owner-tavern-tier' }),
    randomAward('current-tavern-spell-pool', golden ? 2 : 1),
  ],
  observationRequired: ['source-linked-spellcraft-and-tavern-spell-arrivals', 'actual-draw-identities'],
}));
pair('BG34_PreMadeChamp_091', 'battlecry', 'timewarped-calligrapher', golden => ({
  random: true,
  effects: ['battlecry', 'deathrattle', 'rally'].map(trigger =>
    randomAward('current-tavern-spell-pool', golden ? 2 : 1, { trigger })),
  observationRequired: ['source-linked-actual-arrivals-with-current-hand-space'],
}));
pair('BG34_Giant_325', 'deathrattle', 'timewarped-riplash', golden => ({
  effects: [{ ...award(null, golden ? 2 : 1), operation: 'copy-card-into-hand',
    identityFrom: 'last-owner-tavern-spell-cast', requiresKnownLastCast: true, noCastResult: 'none' }],
  observationRequired: ['same-game-owner-last-applied-tavern-spell', 'source-linked-actual-hand-arrival'],
}));
pair('BG34_Giant_305', 'avenge', 'timewarped-geomancer', golden => ({
  counter: avengeCounter(5),
  effects: [award('BG20_GEM', 1),
    { operation: 'increase-owner-blood-gem-stats', attack: golden ? 2 : 1, health: golden ? 2 : 1, duration: 'match' }],
  ...(golden && { semanticUnresolved: ['golden-fixed-sdk-awards-two-gems-while-card-text-says-one'] }),
}));
pair('BG34_Giant_082', 'avenge', 'timewarped-recycler', golden => ({
  counter: avengeCounter(4),
  effects: [{ operation: 'increase-gold-cap', amount: golden ? 2 : 1, currentSpendableGold: 0, duration: 'match' }],
}));
pair('BG27_029', 'avenge', 'champion-of-the-primus', golden => ({
  counter: avengeCounter(2),
  effects: [{ operation: 'increase-owner-race-stat', race: 'UNDEAD', attack: golden ? 2 : 1, duration: 'match' }],
}));
pair('BG31_HERO_802pt1', 'avenge', 'carrier', golden => {
  const base = golden ? 14 : 7;
  return { counter: avengeCounter(4), effects: [
    summon(golden ? 'BG31_HERO_802pt1t_G' : 'BG31_HERO_802pt1t', 1,
      { stats: { attack: base, health: base, addToBoth: growthSlot(1) } }),
    { operation: 'increment-source-counter', slot: 1, amount: base, duration: 'match' },
  ] };
});
pair('BG25_HERO_103_Buddy', 'friendly-minion-died', 'shadowy-construct', golden => ({
  effects: [{ ...add(self, { attack: 'triggering-dead-minion-max-attack', health: 'triggering-dead-minion-max-health' }),
    limit: { count: golden ? 2 : 1, scope: 'combat' }, requiresLivingSource: true }],
}));
pair('BG33_371', 'avenge', 'poultron', golden => ({
  counter: avengeCounter(5), repetitions: golden ? 2 : 1, repeatOrder: 'effects-in-order-per-iteration',
  effects: [{ operation: 'grant-keyword', keyword: 'DIVINE_SHIELD', targets: self, requiresLivingSource: true },
    { operation: 'force-attack', targets: self, normalAttackOrderConsumed: false, ignoreWindfuryForForcedAttack: true }],
}));
pair('BG34_405', 'avenge', 'relentless-deflector', () => ({
  counter: avengeCounter(3),
  effects: [{ operation: 'grant-keyword', keyword: 'DIVINE_SHIELD', targets: self },
    { operation: 'grant-keyword', keyword: 'TAUNT', trigger: 'source-divine-shield-updated',
      targets: self, duration: 'while-source-has-divine-shield', preserveIndependentTaunt: true }],
}));

function minionNativeTriggerRule(printed, identity) {
  const source = sources.get(identity?.cardId), fixed = records[identity?.cardId];
  if (!source || printed.type !== 'MINION' || printed.set !== 'BATTLEGROUNDS' ||
    identity.dbfId !== fixed.identity.dbfId || printed.templateText !== fixed.printed.templateText) return null;
  if (source.registryPriority && fixed.printed.scriptSlots.some((n, i) => (printed.scriptSlots?.[i] ?? null) !== n)) return null;
  const { event, hook, effects, repetitions = 1, repeatOrder, random = false, counter,
    observationRequired = [], semanticUnresolved = [], registryPriority = false, duration: explicitDuration } = source;
  const events = [...new Set(effects.map(effect => effect.trigger ?? event))];
  const lifetime = trigger => ['battlecry', 'owner-turn-end'].includes(trigger) ? 'trigger-phase' : 'combat';
  const duration = explicitDuration ?? (events.length === 1 ? lifetime(event) : 'per-effect');
  return {
    triggers: events.map(trigger => ({ event: trigger, owner: 'self' })),
    effects: effects.map((effect, sequence) => ({
      ...effect, trigger: effect.trigger ?? event, duration: effect.duration ?? lifetime(effect.trigger ?? event), sequence,
      ...(externalTokens[effect.cardId] && { cardDbfId: externalTokens[effect.cardId], cardSource: 'fixed-shared-card-reader' }),
    })),
    repetitions, ...(repeatOrder && { repeatOrder }), ...(counter && { counter }), random, duration, semanticUnresolved,
    ...(registryPriority && { registryPriority, targets: { ...effects[0].targets, requiresCurrentLegalOptions: false } }),
    intrinsicKeywords: (printed.mechanics || []).filter(keyword =>
      ['TAUNT', 'REBORN', 'DIVINE_SHIELD', 'STEALTH', 'MAGNETIC'].includes(keyword)),
    executionStatus: 'automatic-native-trigger',
    nativeCallback: { implementation: hook, dispatch: events.length === 1 ? event : events },
    observationRequired: ['current-source-form-and-activity', 'current-native-eligible-recipients', ...observationRequired],
  };
}

module.exports = { minionNativeTriggerRule };
