'use strict';

// Periodic countdown (upbeat / unlock) Hero Powers and trinkets, plus matching
// every-turn-start resource trinkets, sharing the bounded turn-start hand
// capacity and selection-value model without inventing spendable assets.
const catalog = require('../data/card-catalog.json').records;
const currentVisible = require('../data/current-visible-state');
const currentSlots = require('../data/current-script-slots');
const currentHeroPower = require('../data/current-hero-power');

const clean = text => String(text ?? '').replace(/<\/?(?:b|i)>/g, '').replace(/\s+/g, '');
const integer = n => Number.isSafeInteger(n) && n >= 0;
const lookupCard = (getCard, id) => (typeof getCard === 'function' ? getCard(id) : getCard?.getCard?.(id, false));

const HERO_POWER_RULES = Object.freeze({
  BG36_HERO_105p: Object.freeze({
    dbfId: 134010,
    mode: 'countdown',
    cadenceSlot: null,
    cadence: catalog.BG36_HERO_105p.printed.scriptSlots[0],
    upbeat: true,
    arrivalMode: 'discover',
    requestedCount: 1,
    extra: Object.freeze({ darkGift: true }),
  }),
  TB_BaconShop_HP_106: Object.freeze({
    dbfId: 67357,
    mode: 'countdown',
    cadenceSlot: null,
    cadence: catalog.TB_BaconShop_HP_106.printed.scriptSlots[0],
    upbeat: true,
    arrivalMode: 'discover',
    requestedCount: 1,
    extra: Object.freeze({ darkmoonPrize: true }),
  }),
  BG36_HERO_101p: Object.freeze({
    dbfId: 132581,
    mode: 'unlock',
    cadenceSlot: null,
    cadence: catalog.BG36_HERO_101p.printed.scriptSlots[0],
    upbeat: false,
    arrivalMode: 'automatic',
    requestedCount: 1,
    extra: Object.freeze({ darkGift: true, tier: 5, unlockAtRound: 7 }),
  }),
  TB_BaconShop_HP_036t: Object.freeze({
    dbfId: 123087,
    mode: 'every-turn',
    cadenceSlot: null,
    cadence: null,
    upbeat: false,
    arrivalMode: 'automatic',
    requestedCount: 2,
    extra: Object.freeze({ race: 'DEMON' }),
  }),
  BG26_HERO_104p: Object.freeze({
    dbfId: 99034,
    mode: 'countdown',
    cadenceSlot: null,
    cadence: 3,
    upbeat: true,
    arrivalMode: 'automatic',
    requestedCount: 1,
    extra: Object.freeze({ leftmostHandCopy: true }),
  }),
});

const TRINKET_RULES = Object.freeze({
  BG30_MagicItem_707: Object.freeze({
    dbfId: 117860,
    spellSchool: 'LESSER_TRINKET',
    mode: 'countdown',
    cadenceSlot: null,
    cadence: catalog.BG30_MagicItem_707.printed.scriptSlots[0],
    upbeat: true,
    arrivalMode: 'discover',
    requestedCount: 1,
    initialCount: 1,
    initialCapabilities: Object.freeze(['discover']),
    extra: Object.freeze({ darkmoonPrizeTier: 3 }),
  }),
  BG35_MagicItem_305: Object.freeze({
    dbfId: 131137,
    spellSchool: 'LESSER_TRINKET',
    mode: 'countdown',
    cadenceSlot: 2,
    cadence: catalog.BG35_MagicItem_305.printed.scriptSlots[1],
    upbeat: true,
    arrivalMode: 'automatic',
    requestedCount: 1,
    initialCount: 1,
    rewardCardId: 'BG28_601',
    rewardDbfId: 110400,
    rewardType: 'Battleground_spell',
    initialCapabilities: Object.freeze([]),
  }),
  BG35_MagicItem_890: Object.freeze({
    dbfId: 130890,
    spellSchool: 'LESSER_TRINKET',
    mode: 'every-turn',
    countSlot: 1,
    requestedCount: catalog.BG35_MagicItem_890.printed.scriptSlots[0],
    arrivalMode: 'automatic',
    initialCount: catalog.BG35_MagicItem_890.printed.scriptSlots[0],
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ resourceType: 'bounty' }),
  }),
  BG35_MagicItem_712: Object.freeze({
    dbfId: 130891,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: 1,
    requestedCount: catalog.BG35_MagicItem_712.printed.scriptSlots[0],
    arrivalMode: 'automatic',
    initialCount: 1 + catalog.BG35_MagicItem_712.printed.scriptSlots[0],
    initialMinionCardId: 'BG33_825',
    initialMinionDbfId: 122520,
    initialMinionType: 'Minion',
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ resourceType: 'bounty' }),
  }),
  BG32_MagicItem_172: Object.freeze({
    dbfId: 120866,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: 'BG31_176',
    rewardDbfId: 115676,
    rewardType: 'Minion',
    initialCapabilities: Object.freeze([]),
  }),
  BG35_MagicItem_817: Object.freeze({
    dbfId: 130835,
    spellSchool: 'LESSER_TRINKET',
    mode: 'countdown',
    cadence: 2,
    cadenceSlot: 2,
    upbeat: true,
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: 'BG35_MagicItem_817t',
    rewardDbfId: 130853,
    rewardType: 'Spell',
    initialCapabilities: Object.freeze([]),
  }),
  BG36_MagicItem_301: Object.freeze({
    dbfId: 133341,
    spellSchool: 'LESSER_TRINKET',
    mode: 'every-turn-if-absent',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: 'BG36_520t',
    rewardDbfId: 132766,
    rewardType: 'Spell',
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ accelerateIfHeld: true }),
  }),
  BG32_MagicItem_831: Object.freeze({
    dbfId: 120800,
    spellSchool: 'LESSER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: 'BGS_115',
    rewardDbfId: 64038,
    rewardType: 'Minion',
    initialCapabilities: Object.freeze([]),
  }),
  BG30_MagicItem_543: Object.freeze({
    dbfId: 112385,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: 'EBG_Spell_032',
    rewardDbfId: 100899,
    rewardType: 'Battleground_spell',
    initialCapabilities: Object.freeze([]),
  }),
  BG30_MagicItem_942: Object.freeze({
    dbfId: 117855,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 2,
    arrivalMode: 'automatic',
    initialCount: 2,
    rewardCardId: null,
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ resourceType: 'magnetic-mech-demon', mechanic: 'MAGNETIC', races: Object.freeze(['MECH', 'DEMON']) }),
  }),
  BG30_MagicItem_987: Object.freeze({
    dbfId: 112011,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: 'BG26_814',
    rewardDbfId: 99011,
    rewardType: 'Minion',
    initialCapabilities: Object.freeze([]),
  }),
  BG32_MagicItem_931: Object.freeze({
    dbfId: 120617,
    spellSchool: 'LESSER_TRINKET',
    mode: 'every-turn',
    countSlot: 1,
    requestedCount: 3,
    arrivalMode: 'automatic',
    initialCount: 3,
    rewardCardId: null,
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ resourceType: 'spellcraft-spell', spellcraftSpell: true }),
  }),
  BG32_MagicItem_944: Object.freeze({
    dbfId: 121499,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: 'BG28_169',
    rewardDbfId: 109232,
    rewardType: 'Battleground_spell',
    initialCapabilities: Object.freeze([]),
  }),
  BG35_MagicItem_301: Object.freeze({
    dbfId: 130879,
    spellSchool: 'LESSER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: null,
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ resourceType: 'magnetic-mech', mechanic: 'MAGNETIC', races: Object.freeze(['MECH']) }),
  }),
  BG35_MagicItem_309: Object.freeze({
    dbfId: 131296,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: null,
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ resourceType: 'morgl-pair', cardIds: Object.freeze(['BG35_140', 'BG35_141']) }),
  }),
  BG36_MagicItem_423: Object.freeze({
    dbfId: 134439,
    spellSchool: 'LESSER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: null,
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ resourceType: 'volumizer', cardIds: Object.freeze(['BG34_170t', 'BG34_170t2', 'BG34_170t3']) }),
  }),
  BG36_MagicItem_423t: Object.freeze({
    dbfId: 134461,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 2,
    arrivalMode: 'automatic',
    initialCount: 2,
    rewardCardId: null,
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ resourceType: 'volumizer', cardIds: Object.freeze(['BG34_170t', 'BG34_170t2', 'BG34_170t3']) }),
  }),
  BG36_MagicItem_611: Object.freeze({
    dbfId: 134641,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: 'BG34_272',
    rewardDbfId: 130527,
    rewardType: 'Battleground_spell',
    initialCapabilities: Object.freeze([]),
  }),
  BG32_MagicItem_950: Object.freeze({
    dbfId: 120804,
    spellSchool: 'LESSER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: null,
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({ resourceType: 'sandhead-portrait', cardIds: Object.freeze(['BG31_822']) }),
  }),
  BG35_MagicItem_434: Object.freeze({
    dbfId: 130904,
    spellSchool: 'LESSER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 1,
    rewardCardId: null,
    initialCapabilities: Object.freeze([]),
    extra: Object.freeze({
      resourceType: 'keyword-blood-gem',
      spellCardIds: Object.freeze(['BG20_GEM_Taunt', 'BG20_GEM_DivineShield', 'BG20_GEM_Reborn']),
    }),
  }),
  BG30_MagicItem_916: Object.freeze({
    dbfId: 111253,
    spellSchool: 'GREATER_TRINKET',
    mode: 'every-turn',
    countSlot: 2,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 2,
    rewardCardId: 'BG28_883',
    rewardDbfId: 105266,
    rewardType: 'Battleground_spell',
    initialCapabilities: Object.freeze([]),
  }),
  BG30_MagicItem_930: Object.freeze({
    dbfId: 117800,
    spellSchool: 'LESSER_TRINKET',
    mode: 'every-turn',
    countSlot: null,
    requestedCount: 1,
    arrivalMode: 'automatic',
    initialCount: 0,
    rewardCardId: null,
    initialCapabilities: Object.freeze([]),
  }),
  BG32_MagicItem_300: Object.freeze({
    dbfId: 120827,
    spellSchool: 'LESSER_TRINKET',
    mode: 'countdown',
    cadenceSlot: null,
    cadence: 2,
    upbeat: true,
    arrivalMode: 'discover',
    requestedCount: 1,
    initialCount: 1,
    initialCapabilities: Object.freeze(['discover']),
    extra: Object.freeze({ customUndead: true }),
  }),
});

const HERO_POWER_IDS = Object.freeze(new Set(Object.keys(HERO_POWER_RULES)));
const TRINKET_IDS = Object.freeze(new Set(Object.keys(TRINKET_RULES)));

function heroPowerDefinition(id, getCard) {
  const rule = HERO_POWER_RULES[id];
  const fact = catalog[id];
  if (!rule || !fact || fact.identity?.dbfId !== rule.dbfId) return false;
  if (fact.printed?.type !== 'HERO_POWER' || fact.printed?.set !== 'BATTLEGROUNDS') return false;
  if (rule.mode !== 'every-turn' && (!integer(rule.cadence) || rule.cadence <= 0 || fact.printed.scriptSlots?.[0] !== rule.cadence)) return false;
  if (rule.upbeat && fact.printed.rawTags?.BACON_TRIGGER_UPBEAT !== 1) return false;

  const card = lookupCard(getCard, id);
  if (!card || card.id !== id || card.dbfId !== fact.identity.dbfId) return false;
  if (card.type !== 'Hero_power' || card.set !== 'Battlegrounds') return false;
  if (rule.upbeat && card.tags?.BACON_TRIGGER_UPBEAT !== 1) return false;

  const actualText = clean(card.text);
  const templateText = clean(fact.printed.templateText);
  const renderedText = clean(fact.printed.text);
  if (actualText !== templateText && actualText !== renderedText) return false;
  return true;
}

function trinketDefinition(id, getCard) {
  const rule = TRINKET_RULES[id];
  const fact = catalog[id];
  if (!rule || !fact || fact.identity?.dbfId !== rule.dbfId) return false;
  if (fact.printed?.type !== 'BATTLEGROUND_TRINKET' || fact.printed?.set !== 'BATTLEGROUNDS') return false;

  const expectedSchool = fact.printed.rawTags?.SPELL_SCHOOL === 11
    ? 'LESSER_TRINKET'
    : fact.printed.rawTags?.SPELL_SCHOOL === 12
      ? 'GREATER_TRINKET'
      : null;
  if (!expectedSchool || expectedSchool !== rule.spellSchool) return false;
  if (rule.upbeat && fact.printed.rawTags?.BACON_TRIGGER_UPBEAT !== 1) return false;

  if (rule.cadenceSlot != null) {
    if (!integer(rule.cadence) || rule.cadence <= 0) return false;
    if (fact.printed.scriptSlots?.[rule.cadenceSlot - 1] !== rule.cadence) return false;
    if (fact.printed.scriptSlots?.[0] !== rule.cadence) return false;
  } else if (rule.cadence != null) {
    if (!integer(rule.cadence) || rule.cadence <= 0 || fact.printed.scriptSlots?.[0] !== rule.cadence) return false;
  }
  if (rule.countSlot != null && fact.printed.scriptSlots?.[rule.countSlot - 1] !== rule.requestedCount) return false;

  const card = lookupCard(getCard, id);
  if (!card || card.id !== id || card.dbfId !== fact.identity.dbfId) return false;
  if (card.type !== 'Battleground_trinket' || card.set !== 'Battlegrounds' || card.spellSchool !== expectedSchool) return false;
  if (rule.upbeat && card.tags?.BACON_TRIGGER_UPBEAT !== 1) return false;

  const actualText = clean(card.text);
  if (actualText !== clean(fact.printed.templateText) && actualText !== clean(fact.printed.text)) return false;

  const linkedId = rule.rewardCardId ?? rule.initialMinionCardId;
  const linkedDbfId = rule.rewardDbfId ?? rule.initialMinionDbfId;
  const linkedType = rule.rewardType ?? rule.initialMinionType;
  if (linkedId) {
    if (card.tags?.BACON_EVOLUTION_CARD_ID !== linkedDbfId) return false;
    if (!Array.isArray(fact.identity.relatedIds) || !fact.identity.relatedIds.includes(linkedId)) return false;
    const linked = lookupCard(getCard, linkedId);
    if (!linked || linked.id !== linkedId || linked.dbfId !== linkedDbfId) return false;
    if (linked.type !== linkedType || linked.set !== 'Battlegrounds') return false;
  }
  return true;
}

function readSlotExact(source, slotIndex) {
  const res = currentSlots.read(source, slotIndex);
  const flatKey = 'scriptDataNum' + slotIndex;
  if (Object.hasOwn(source || {}, flatKey) && source[flatKey] !== res.value) {
    return { value: null, basis: 'conflict' };
  }
  return res;
}

function readCountdown(source, rule) {
  const remaining = readSlotExact(source, 1);
  if (!integer(remaining.value) || remaining.value > rule.cadence) {
    return { status: 'unknown', remaining: null };
  }
  if (rule.cadenceSlot != null) {
    const cadenceRead = readSlotExact(source, rule.cadenceSlot);
    if (cadenceRead.value !== rule.cadence) {
      return { status: 'unknown', remaining: null };
    }
  }
  return { status: 'known', remaining: remaining.value };
}

function choiceTextMatches(choice, card, fact) {
  if (choice?.tags?.CARDTEXT == null) return true;
  const actual = clean(choice.tags.CARDTEXT);
  if (actual === clean(card.text) || actual === clean(fact.printed.text)) return true;
  const rendered = String(card.text ?? '').replace(/\{(\d+)\}/g, (_, idx) => {
    const slotKey = 'TAG_SCRIPT_DATA_NUM_' + (Number(idx) + 1);
    const flatKey = 'scriptDataNum' + (Number(idx) + 1);
    const val = Object.hasOwn(choice.tags || {}, slotKey)
      ? choice.tags[slotKey]
      : Object.hasOwn(choice || {}, flatKey)
        ? choice[flatKey]
        : card.tags?.[slotKey];
    return String(val ?? '');
  });
  return actual === clean(rendered);
}

function turnStartRequests(context, getCard) {
  const entries = [];
  const unknown = [];
  const heroPowers = context?.heroPowers || [];
  const trinkets = context?.trinkets || [];

  for (const source of heroPowers) {
    const rule = HERO_POWER_RULES[source?.cardId];
    if (!rule) continue;
    if (source.tags?.SILENCED || source.tags?.DORMANT) continue;
    if (heroPowers.filter(e => e?.cardId === source.cardId).length !== 1
      || !currentVisible.visible(source, { types: ['HERO_POWER'], zones: ['PLAY'] })
      || source.tags.CONTROLLER !== context.playerId) {
      unknown.push('periodic-hero-power-source-unbound:' + source.cardId);
      continue;
    }
    const disabled = currentHeroPower.disabled(source);
    if (disabled === true) continue;
    if (disabled === null) {
      unknown.push('periodic-hero-power-disabled-unobserved:' + source.cardId);
      continue;
    }
    if (!heroPowerDefinition(source.cardId, getCard)) {
      unknown.push('periodic-hero-power-definition-unbound:' + source.cardId);
      continue;
    }
    let periodicMeta = {};
    if (rule.mode !== 'every-turn') {
      const countdown = readCountdown(source, rule);
      if (countdown.status !== 'known') {
        unknown.push('periodic-hero-power-countdown-unobserved:' + source.cardId);
        continue;
      }
      if (countdown.remaining !== 1) continue;
      periodicMeta = { remaining: 1, cadence: rule.cadence };
    }
    if (rule.extra?.leftmostHandCopy && !(context.hand || []).length) continue;
    entries.push({
      kind: 'turn-start-hero-power-option',
      sourceEntityId: source.id ?? source.entityId,
      sourceCardId: source.cardId,
      rewardCardId: null,
      arrivalMode: rule.arrivalMode,
      requestedCount: rule.requestedCount,
      ...periodicMeta,
      ...(rule.extra || {}),
      actualGainConfirmed: false,
      scope: 'conditional-next-turn-start',
      conditions: ['survive-to-next-turn', 'retain-hero-power', 'free-hand-space-at-arrival', 'observe-arrival-before-use'],
    });
  }

  for (const source of trinkets) {
    const rule = TRINKET_RULES[source?.cardId];
    if (!rule) continue;
    if (source.tags?.SILENCED || source.tags?.DORMANT || source.projectionOnly) continue;
    if (trinkets.filter(e => e?.cardId === source.cardId).length !== 1
      || !currentVisible.visible(source, { types: ['BATTLEGROUND_TRINKET'], zones: ['PLAY'] })
      || source.tags.CONTROLLER !== context.playerId
      || source.tags.BACON_TRINKET !== 1) {
      unknown.push('turn-start-trinket-source-unbound:' + source.cardId);
      continue;
    }
    if (!trinketDefinition(source.cardId, getCard)) {
      unknown.push('turn-start-trinket-definition-unbound:' + source.cardId);
      continue;
    }

    let requestedCount = rule.requestedCount;
    if (rule.mode === 'countdown') {
      const countdown = readCountdown(source, rule);
      if (countdown.status !== 'known') {
        unknown.push('periodic-trinket-countdown-unobserved:' + source.cardId);
        continue;
      }
      if (countdown.remaining !== 1) continue;
    } else if (rule.mode === 'every-turn-if-absent') {
      if ((context.hand || []).some(e => e?.cardId === rule.rewardCardId)) continue;
    } else if (rule.countSlot != null) {
      const slotKey = 'TAG_SCRIPT_DATA_NUM_' + rule.countSlot;
      const flatKey = 'scriptDataNum' + rule.countSlot;
      const hasTag = Object.hasOwn(source.tags || {}, slotKey);
      const hasFlat = Object.hasOwn(source || {}, flatKey);
      if (hasTag) {
        const read = readSlotExact(source, rule.countSlot);
        if (!Number.isSafeInteger(read.value) || read.value <= 0) {
          unknown.push('turn-start-trinket-count-unobserved:' + source.cardId);
          continue;
        }
        requestedCount = read.value;
      } else if (hasFlat) {
        if (!Number.isSafeInteger(source[flatKey]) || source[flatKey] <= 0) {
          unknown.push('turn-start-trinket-count-unobserved:' + source.cardId);
          continue;
        }
        requestedCount = source[flatKey];
      }
    }

    entries.push({
      kind: 'turn-start-trinket-option',
      sourceEntityId: source.id ?? source.entityId,
      sourceCardId: source.cardId,
      rewardCardId: rule.rewardCardId ?? null,
      arrivalMode: rule.arrivalMode,
      requestedCount,
      ...(rule.mode === 'countdown' ? { remaining: 1, cadence: rule.cadence } : {}),
      ...(rule.extra || {}),
      actualGainConfirmed: false,
      scope: 'conditional-next-turn-start',
      conditions: ['survive-to-next-turn', 'retain-trinket', 'free-hand-space-at-arrival', 'observe-arrival-before-use'],
    });
  }

  return { entries, unknown };
}

function trinketSelectionValue(id, card, context, choice = {}, helpers = {}) {
  const rule = TRINKET_RULES[id];
  if (!rule) return undefined;
  const fact = catalog[id];
  const getCard = cid => (helpers.cardFor ? helpers.cardFor(cid, context) : context?.cards?.getCard?.(cid, false));
  if (!trinketDefinition(id, getCard) || !choiceTextMatches(choice, card, fact)) return null;

  const ownedRows = (context?.trinkets || []).filter(t => t?.cardId === id);
  if (ownedRows.length > 1) return null;

  const baseUnknown = ['heuristic-utility-not-execution-proof', 'reward-identity',
    ...(rule.mode === 'countdown' ? ['periodic-future-triggers-not-projected'] : [])];
  const acquisitionMeta = {
    requestedCount: rule.initialCount,
    ...(rule.rewardCardId ? { rewardCardId: rule.rewardCardId } : {}),
    ...(rule.initialMinionCardId ? { initialMinionCardId: rule.initialMinionCardId } : {}),
    ...(rule.extra || {}),
    actualGainConfirmed: false,
  };

  if (ownedRows.length === 1) {
    return {
      requiredCapabilities: [...rule.initialCapabilities],
      immediate: { economy: 0 },
      source: 'installed-card-rule:' + id,
      reason: '按当前手牌容量与回合开始周期规则计算有界收益',
      unknown: [...baseUnknown, 'initial-reward-already-owned'],
      acquisition: { count: 0, ...acquisitionMeta },
    };
  }

  const handKnown = Number.isSafeInteger(context?.handMax) && context.handMax > 0 && Array.isArray(context?.hand);
  let immediateCount = 0;
  let nextCount = 0;
  let nextValue = 0;
  const chestEffect = rule.extra?.accelerateIfHeld && require('./lockbox-portrait').forecastAcquisition(context, getCard);
  const extraUnknown = [];

  if (!handKnown) {
    extraUnknown.push('current-hand-capacity-unobserved');
  } else {
    const protectedPending = helpers.protectedSpawnCapacity ? helpers.protectedSpawnCapacity(context).pendingCount : 0;
    const freeNow = Math.max(0, context.handMax - context.hand.length - protectedPending);
    const heldChest = rule.mode === 'every-turn-if-absent'
      && (context.hand || []).some(e => e?.cardId === rule.rewardCardId);
    if (heldChest) {
      immediateCount = 0;
      if (!chestEffect) extraUnknown.push('held-chest-acceleration-not-projected');
    } else {
      immediateCount = Math.min(rule.initialCount, freeNow);
    }

    if (rule.mode === 'every-turn' && helpers.futureTurnStartCapacityPotential) {
      const future = helpers.futureTurnStartCapacityPotential(context);
      const nextSlots = Math.max(0, (future?.availableSlots ?? 0) - immediateCount);
      const reservedNext = Math.min(nextSlots, future?.conditionalArrivalCount ?? 0);
      nextCount = Math.min(rule.requestedCount, nextSlots - reservedNext);
      const { unnamedAssetValue } = require('./minion-acquisition-native');
      nextValue = (unnamedAssetValue(reservedNext + nextCount) - unnamedAssetValue(reservedNext)) * (future?.discount ?? 0);
    }
  }

  const immediateEconomy = immediateCount * 0.55 + nextValue;
  return {
    requiredCapabilities: [...rule.initialCapabilities],
    immediate: { economy: immediateEconomy },
    source: 'installed-card-rule:' + id,
    reason: '按当前手牌容量与回合开始周期规则计算有界收益',
    unknown: [...baseUnknown, ...extraUnknown],
    acquisition: { count: immediateCount, ...acquisitionMeta, ...(chestEffect ? { chestEffect } : {}) },
    ...(rule.mode === 'every-turn' ? {
      nextTurnArrival: {
        count: nextCount,
        value: nextValue,
        rewardCardId: rule.rewardCardId ?? null,
        actualGainConfirmed: false,
      },
    } : {}),
  };
}

module.exports = {
  HERO_POWER_IDS,
  TRINKET_IDS,
  HERO_POWER_RULES,
  TRINKET_RULES,
  heroPowerDefinition,
  trinketDefinition,
  readCountdown,
  turnStartRequests,
  trinketSelectionValue,
};
