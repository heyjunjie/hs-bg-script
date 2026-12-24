'use strict';

// 明确写出规则的附魔/玩家状态层。必须 cardId + dbfId + 原文 与卡库一致；
// 只写“提高”而不给出数值/来源的泛化附魔不在此处理（保持未解析）。
const { records } = require('./card-catalog.json');

const clean = value => String(value ?? '').replace(/<[^>]*>|\[x\]|\s/g, '');
const lit = value => ({ value, slot: null, basis: 'printed-literal' });
const slotRef = (slot, printedDefault = null) => ({ slot, value: null, basis: 'current-script-slot', printedDefault });
const attached = { selector: 'attached-entity', count: 1 };
const player = { owner: 'self', zone: 'PLAYER' };
const shop = { owner: 'tavern', zone: 'SHOP', cardType: 'MINION', count: 'all' };

const spec = (trigger, effects, extra = {}) => ({
  triggers: [{ event: trigger }],
  effects: effects.map((effect, sequence) => ({ trigger, sequence, ...effect })),
  executionStatus: 'passive-attached-effect', duration: 'while-attached',
  observationRequired: ['current-attachment-and-host'], ...extra,
});
const onAttach = (effects, extra) => spec('attachment-applied', effects.map(e => ({ targets: attached, ...e })), { targets: attached, ...extra });
const playerState = (effects, extra) => spec('current-player-aura-read', effects.map(e => ({ targets: player, ...e })), { targets: player, duration: 'match', ...extra });
const keyword = key => ({ operation: 'grant-keyword', keyword: key, duration: 'while-attached' });
const observedLayer = (trigger, targets, duration, effect) => spec(trigger, [{ ...effect, targets, duration }], {
  targets,
  duration,
  executionStatus: 'observed-layer-only',
  observationRequired: ['current-attachment-and-host', 'source-linked-attachment-stat-layer'],
});
const namedLayer = (sourceCardId, sourceCardName, toShop = false) => observedLayer(
  toShop ? 'tavern-stat-layer-read' : 'attachment-applied',
  toShop ? shop : attached,
  toShop ? 'match' : 'while-attached',
  { operation: 'bind-named-source-stat-layer', sourceCardId, sourceCardName, amountsFrom: 'source-linked-attachment-slots' }
);
const scalingLayer = (sourceCardIds, scalingEvent) => observedLayer('attachment-applied', attached, 'while-attached', {
  operation: 'bind-source-scaling-stat-layer',
  sourceCardIds,
  scalingEvent,
  amountsFrom: 'source-linked-attachment-slots',
});
const beastBoard = { owner: 'self', zone: 'BOARD', cardType: 'MINION', race: 'BEAST', count: 'all' };
const hand = { selector: 'attached-entity', owner: 'self', zone: 'HAND', cardType: 'MINION', count: 1 };
const HAND_LOCKS = {
  BG22_HERO_201pe: { sourceCardId: 'BG22_HERO_201p', release: 'reach-attached-minion-tavern-tier' },
  BG27_HERO_801p2e: { sourceCardId: 'BG27_HERO_801p2', slot: 1, release: 'spend-required-gold' },
  BG31_HERO_802pe: { sourceCardId: 'BG31_HERO_802p', slot: 1, release: 'buy-required-cards' },
  BG36_HERO_101pe: { sourceCardId: 'BG36_MidGameEffect_010', originatingPowerCardId: 'BG36_HERO_101p', slot: 1,
    release: 'reach-recruit-round', unlockRound: 7 },
  TB_BaconShop_HP_068e3: { sourceCardId: 'BG34_330', slot: 1, release: 'wait-owner-recruit-turns' },
};
const ETERNUS_HAND_LOCK = { sourceCardId: 'BG37_HERO_301p', sourceDbfId: 136237,
  slot: 1, release: 'spend-required-gold', types: ['MINION', 'SPELL', 'BATTLEGROUND_SPELL'] };
const handLockRule = ({ slot, ...rule }) => spec('held-lock-read', [{
  operation: 'read-source-linked-hand-lock', ...rule, targets: hand, lockedTag: 'LITERALLY_UNPLAYABLE',
  ...(slot ? { remaining: slotRef(slot) } : {}),
}], { targets: hand, observationRequired: ['current-owned-hand-minion-and-lock', 'current-source-linked-attachment',
  'actual-unlock-and-fresh-play-options'] });
const appliedEqualLayer = (sourceCardId, targets, duration) => observedLayer('attachment-applied', targets, duration, {
  operation: 'read-applied-current-stat-layer', sourceCardId, attack: slotRef(1), health: slotRef(1), alreadyApplied: true,
});
const historyLayer = (sourceCardIds, globalKey, eventsPerStep = 1) => observedLayer('attachment-applied', attached, 'while-attached', {
  operation: 'bind-already-applied-self-history-layer', sourceCardIds, globalKey, eventsPerStep,
  pairFrom: 'current-host-attack-and-health-increments', requireHostAsCreator: true,
});

const RULES = {
  BG20_GEMe: observedLayer('attachment-applied', attached, 'while-attached', {
    operation: 'read-blood-gem-application-marker', attack: slotRef(1), health: slotRef(2), alreadyApplied: true,
    cumulativeStatLedgerCardId: 'BG20_GEMe2', includeInCumulativeTransfer: false,
  }),
  BG20_HERO_102pe: appliedEqualLayer('BG20_HERO_102p', { ...attached, zone: 'SHOP' }, 'while-attached'),
  TB_BaconShop_HP_001e: appliedEqualLayer('TB_BaconShop_HP_001', attached, 'permanent'),
  TB_BaconShop_HP_037te2: appliedEqualLayer('TB_BaconShop_HP_037a', { ...attached, zone: 'BOARD' }, 'combat-only'),
  BG32_HERO_001_Buddye: historyLayer(['BG32_HERO_001_Buddy', 'BG32_HERO_001_Buddy_G'], 'GoldSpentThisGame', 3),
  BG35_342e: historyLayer(['BG35_342', 'BG35_342_G'], 'DeathrattlesTriggeredThisGame'),
  BG36_524e: historyLayer(['BG36_524', 'BG36_524_G'], 'GoldenMinionsPlayedThisGame'),
  BG29_140e: onAttach([{ operation: 'record-consumed-stat-layer' }]),
  BG31_871e: onAttach([{ operation: 'record-consumed-stat-layer' }]),
  BG31_874e: onAttach([{ operation: 'record-consumed-stat-layer' }]),
  TB_BaconShop_HP_036e3: onAttach([{ operation: 'record-consumed-stat-layer' }]),
  BG_EX1_059e: onAttach([{ operation: 'swap-attack-and-health' }]),
  TB_BaconShop_HERO_08_Buddy_e: spec('attachment-applied', [{ operation: 'grant-attack-immunity', scope: 'single-attack', targets: attached }], { targets: attached }),
  TB_BaconShop_HERO_11_Buddy_e: playerState([{ operation: 'add-trigger-repeats', family: 'turn-end', count: lit(1) }]),
  TB_BaconShop_HERO_11_Buddy_G_e: playerState([{ operation: 'add-trigger-repeats', family: 'turn-end', count: lit(2) }]),
  TB_BaconShop_HERO_35_Buddy_t1e: playerState([{ operation: 'add-hero-power-uses', extra: 1 }]),
  TB_BaconShop_HERO_62_Buddy_e: playerState([{ operation: 'next-hero-power-makes-target-golden', uses: 1 }], { duration: 'until-next-hero-power' }),
  TB_BaconUps_045e: playerState([{ operation: 'set-trigger-multiplier', family: 'battlecry', count: 3 }]),
  TB_BaconUps_068e: onAttach([{ operation: 'add-stats', attack: lit(4), health: lit(4), duration: 'while-attached' }, keyword('TAUNT')]),
  BGS_Treasures_022pe: playerState([{ operation: 'set-tavern-minion-cost', amount: lit(2), targets: shop }]),
  BGS_Treasures_023pe: playerState([{ operation: 'grant-free-refreshes', count: lit(5), trigger: 'owner-turn-start' }]),
  BGS_Treasures_029e: playerState([{ operation: 'grant-free-refreshes', count: lit(1), trigger: 'owner-turn-start' }]),
  BGS_Treasures_033e: playerState([{ operation: 'add-tavern-offer-slot', count: lit(1), targets: shop }]),
  BG34_Treasure_917e: playerState([{ operation: 'set-tavern-card-count', count: lit(7), targets: shop }]),
  BG33_Reward_010pe: playerState([{ operation: 'set-maximum-tavern-tier', tier: lit(7) }]),
  BG31_808pe: playerState([{ operation: 'bind-owner-beetle-stats', attack: slotRef(1), health: slotRef(2),
    attackField: 'BeetleAttackBuff', healthField: 'BeetleHealthBuff',
    appliesTo: ['BG28_603t', 'BG28_603t_G'], scope: 'same-owner-current-attachment' }],
  { observationRequired: ['single-current-player-attachment-with-matching-owner', 'independently-observed-attack-and-health-slots'] }),
  BGDUO_MagicItem_002e: playerState([{ operation: 'grant-triple-reward', trigger: 'team-golden-minion-played', recipients: ['self', 'teammate'], reward: 'standard-triple-discover' }]),
  BGDUO_100e: playerState([{ operation: 'make-pass-free' }]),
  BG35_150pe: playerState([
    { operation: 'read-scheduled-refresh-stock', cardId: 'BG35_150t', queue: [1, 2, 3].map(slot => slotRef(slot)) },
    { operation: 'advance-scheduled-refresh-stock', trigger: 'owner-tavern-refreshed', releasedSlot: 1,
      nextQueueFromSlots: [2, 3], append: lit(0), cardId: 'BG35_150t' },
  ], { triggers: [{ event: 'current-player-aura-read' }, { event: 'owner-tavern-refreshed' }],
    observationRequired: ['owned-current-player-attachment-and-three-slots', 'actual-refresh-and-food-arrivals'] }),
  BG31_873pe2: playerState([{ operation: 'read-ashen-shop-stat-count', count: slotRef(1),
    sourceCardIds: ['BG32_873', 'BG32_873_G'], shopAttachmentCardId: 'BG32_873e',
    statsPerCount: { attack: 1, health: 2 }, targets: shop }], { duration: 'current-turn',
    semanticUnresolved: ['ashen-count-reset-and-mixed-source-order-unobserved'],
    observationRequired: ['owned-current-player-attachment-and-slot', 'source-linked-current-tavern-layer'] }),
  BG36_MagicItem_417te: onAttach([{ operation: 'mirror-stat-gains', to: { owner: 'self', zone: 'BOARD', family: 'deity' }, outsideCombatOnly: true }]),
  BG36_506e: onAttach([{ operation: 'extra-magnetic-copy', race: 'MECH', extraCopies: 1 }]),
  BG_BT_258e: onAttach([{ operation: 'dormant-countdown', remaining: slotRef(1, 2) }]),
  BGDUO31_208e: onAttach([{ operation: 'add-stats', attack: slotRef(1, 1), health: slotRef(1, 1), duration: 'while-attached' }]),
  TB_BaconShop_HP_065t2e: playerState([{ operation: 'set-purchase-price', actionKind: 'buy-minion', amount: lit(0), limit: 'first-per-turn' }], { duration: 'current-turn' }),
  BG34_Anomaly_805t: playerState([{ operation: 'guarantee-timewarp-minion-next-refresh', count: lit(1) }], { duration: 'until-next-refresh' }),
  BG34_Treasure_610e: onAttach([{ operation: 'transform-source-each-turn', pool: { source: 'lesser-timewarp' } }]),
  BG26_175e: onAttach([{ operation: 'bind-stat-layer', amountsFrom: 'source-linked-attachment-slots' }, keyword('DIVINE_SHIELD')]),
  // Batch #958: deterministic state / marker / observed-layer enchantments
  BG20_HERO_202pe: spec('owner-turn-start', [{
    operation: 'transform-hero-power',
    sourceCardId: 'BG20_HERO_202p',
    pool: { cardType: 'HERO_POWER' },
    random: true,
    targets: { owner: 'self', zone: 'HERO_POWER', count: 1 },
  }], { targets: { owner: 'self', zone: 'HERO_POWER', count: 1 }, duration: 'match', random: true }),
  BG30_MagicItem_541e: namedLayer('BG30_MagicItem_541', '虚空坠饰'),
  TB_BaconShop_HERO_35_Buddy_t82: namedLayer('TB_BaconShop_HERO_35_Buddy_t8', '夺心护目镜', true),
  BG31_176e2: scalingLayer(['BG31_176', 'BG31_176_G'], 'minion-magnetized'),
  BGDUO31_211e2: scalingLayer(['BGDUO31_211', 'BGDUO31_211_G'], 'team-pass'),
  BG31_Anomaly_115e: onAttach([{ operation: 'mark-tavern-offer-ticket', sourceCardId: 'BG31_Anomaly_115', triggerOnPurchase: 'spell-coupon-collected' }]),
  TB_BaconShop_HP_101e: onAttach([{ operation: 'mark-tavern-offer-ticket', sourceCardId: 'TB_BaconShop_HP_101', triggerOnPurchase: 'own-darkmoon-ticket-collected' }]),
  BG31_HERO_811_Buddye2: onAttach([
    { operation: 'set-stats', attack: slotRef(1, 0), health: slotRef(2, 0), duration: 'while-attached' },
    { operation: 'prevent-mutation', family: 'zerg', sourceCardId: 'BG31_HERO_811_Buddy', duration: 'while-attached' },
  ]),
  BG34_BlackMarket: spec('owner-turn-start', [{
    operation: 'schedule-timewarp-tavern-visits',
    rounds: [6, 9],
    nextTargetRound: slotRef(1, 6),
    remainingTurns: slotRef(2, 1),
    targets: player,
  }], { targets: player, duration: 'match' }),
  BG34_Giant_671e: playerState([{
    operation: 'enable-periodic-minion-transform',
    sourceCardIds: ['BG34_Giant_671', 'BG34_Giant_671_G'],
    cadence: 'each-owner-turn',
    pool: { source: 'lesser-timewarp', cardType: 'MINION' },
  }]),
  BG34_Giant_671e2: onAttach([
    { operation: 'set-stats', attack: slotRef(1, 0), health: slotRef(2, 0), duration: 'while-attached' },
    { operation: 'transform-source-each-turn', sourceCardIds: ['BG34_Giant_671', 'BG34_Giant_671_G'], pool: { source: 'lesser-timewarp', cardType: 'MINION' } },
  ]),
  BG34_Treasure_902e: onAttach([{ operation: 'mark-card-origin', sourceCardId: 'BG34_Treasure_902', origin: 'previous-combat-own-warband' }]),
  BGDUO_HERO_101pe2: spec('combat-start', [{
    operation: 'transform-combat-minion',
    sourceCardId: 'BGDUO_HERO_101p',
    source: { owner: 'teammate', zone: 'BOARD', selector: 'highest-tavern-tier', tieBreaker: 'random' },
    targets: attached,
    duration: 'combat',
  }], {
    targets: attached,
    duration: 'combat',
    mode: 'duos',
    observationRequired: ['current-attachment-and-host', 'current-duos-teammate-board'],
  }),
  BGS_018pe: observedLayer('current-player-aura-read', beastBoard, 'until-next-owner-turn', {
    operation: 'bind-player-race-stat-layer',
    sourceCardId: 'BGS_018',
    race: 'BEAST',
    amountsFrom: 'source-linked-attachment-slots',
  }),
  BGS_Treasures_026e: onAttach([
    keyword('TAUNT'),
    { operation: 'add-stat', stat: 'health', amount: slotRef(2, 0), duration: 'while-attached' },
  ]),
  // Batch #962: non-DNT explicit state / cost-modifier / counter / lock enchantments
  BGS_Treasures_022e: onAttach([{ operation: 'set-card-cost', amount: lit(2), duration: 'while-attached' }]),
  TB_BaconShopBadsongE: onAttach([{ operation: 'read-source-linked-copy-marker', duration: 'while-attached' }], {
    executionStatus: 'observed-layer-only',
    observationRequired: ['current-attachment-and-host', 'source-entity-and-dbf-id', 'actual-host-or-buyer-cost'],
    semanticUnresolved: ['copy-marker-source-specific-price-and-form-rules-unbound'],
  }),
  TB_Baconshop_HP_054e: onAttach([{ operation: 'modify-card-cost', delta: lit(-1), duration: 'while-attached' }]),
  TB_Baconshop_HP_054e2: onAttach([{ operation: 'modify-card-cost', delta: lit(1), duration: 'while-attached' }]),
  TB_BaconShop_HP_076_e: spec('owner-turn-start', [{
    operation: 'increment-disabled-hero-power-slot',
    targetCardId: 'TB_BaconShop_HP_076',
    slot: 1,
    delta: lit(1),
    targets: player,
  }], { targets: player, duration: 'match' }),
  BGS_028pe: playerState([{ operation: 'track-played-card-count', sourceCardIds: ['BGS_028', 'TB_BaconUps_077'] }]),
  BG35_MagicItem_838te_lock: onAttach([{ operation: 'lock-in-hand', remainingTurns: slotRef(3, 1), duration: 'while-attached' }]),
};

const ENCHANTMENT_STATE_CACHE = new Map();
const recordsByDbfId = new Map();
const magneticDonorsByAttachmentDbfId = new Map();
for (const { identity, printed } of Object.values(records)) {
  recordsByDbfId.set(identity.dbfId, identity.cardId);
  // The donor points to the actual enchantment DBF. ENCHANTMENT_AS_ENTITY
  // can point to a different displayed card, even a different family.
  const dbfId = printed.rawTags?.UNKNOWN_2787;
  if (printed.set !== 'BATTLEGROUNDS' || printed.type !== 'MINION' || printed.rawTags?.MAGNETIC !== 1 || !dbfId) continue;
  if (!magneticDonorsByAttachmentDbfId.has(dbfId)) magneticDonorsByAttachmentDbfId.set(dbfId, []);
  magneticDonorsByAttachmentDbfId.get(dbfId).push(identity.cardId);
}

function parentCard(cardId) {
  const bases = new Set();
  const stripped = cardId.replace(/(?:pe|te|e\d*)$/, '');
  bases.add(stripped);
  bases.add(stripped.replace(/_G$/, ''));
  bases.add(stripped.replace(/_Gt?$/, ''));
  bases.add(stripped.replace(/_G([a-z])?$/, ''));
  return [...bases].map(id => records[id]).find(record => record && record.printed.type !== 'ENCHANTMENT' && record.printed.set === 'BATTLEGROUNDS') ?? null;
}

function buildEnchantmentStateRule(cardId, text) {
  if (Object.hasOwn(HAND_LOCKS, cardId)) return handLockRule(HAND_LOCKS[cardId]);
  if (RULES[cardId]) return RULES[cardId];
  const { identity, printed } = records[cardId];
  const sourceCardIds = magneticDonorsByAttachmentDbfId.get(identity.dbfId);
  const displayedCardId = recordsByDbfId.get(printed.rawTags?.UNKNOWN_1489);
  if (text === '属性值提高。' && printed.set === 'BATTLEGROUNDS' && printed.rawTags?.MAGNETIC === 1
      && sourceCardIds && displayedCardId) {
    return observedLayer('attachment-applied', attached, 'while-attached', {
      operation: 'bind-magnetic-stat-layer', sourceCardIds, displayedCardId,
      scope: 'already-applied-attached-layer', amountsFrom: 'source-linked-attachment-slots',
    });
  }
  // “<来源名>使其/酒馆中的随从属性值提高。” 或 “<来源名>使其获得+a/+b。”：来源必须是父卡牌或全库唯一同名卡。
  const named = /^([^，。.使]+?)使(其|酒馆中的随从)(属性值提高|获得(\+\d+(?:\/\+\d+|攻击力|生命值)))[。.]?$/.exec(text);
  if (named && !/属性值|攻击力|生命值/.test(named[1])) {
    const parent = parentCard(cardId);
    const byName = Object.values(records).filter(record => record.printed.set === 'BATTLEGROUNDS' && record.printed.type !== 'ENCHANTMENT'
      && record.identity.form !== 'golden' && clean(record.printed.name) === named[1]);
    const source = parent && clean(parent.printed.name) === named[1] ? parent : byName.length === 1 ? byName[0] : null;
    if (!source) return null;
    const toShop = named[2] === '酒馆中的随从';
    const gain = named[4] ? /^\+(\d+)\/\+(\d+)$/.exec(named[4]) : null;
    const single = named[4] ? /^\+(\d+)(攻击力|生命值)$/.exec(named[4]) : null;
    const amounts = gain ? { attack: lit(Number(gain[1])), health: lit(Number(gain[2])) }
      : single ? { attack: lit(single[2] === '攻击力' ? Number(single[1]) : 0), health: lit(single[2] === '生命值' ? Number(single[1]) : 0) } : null;
    if (named[4] && !amounts) return null;
    const targets = toShop ? shop : attached;
    return spec(toShop ? 'tavern-stat-layer-read' : 'attachment-applied', [{ operation: amounts ? 'add-stats' : 'bind-named-source-stat-layer', sourceCardId: source.identity.cardId,
      sourceCardName: named[1], ...(amounts ?? { amountsFrom: 'source-linked-attachment-slots' }), targets, duration: toShop ? 'match' : 'while-attached' }],
    { targets, duration: toShop ? 'match' : 'while-attached', executionStatus: amounts ? 'passive-attached-effect' : 'observed-layer-only',
      observationRequired: ['current-attachment-and-host', 'source-linked-attachment-stat-layer'] });
  }
  return null;
}

function enchantmentStateRule(cardId, facts) {
  const { identity, printed } = facts ?? {};
  const fixed = records[cardId];
  if (printed?.type !== 'ENCHANTMENT' || identity?.cardId !== cardId || !fixed || fixed.identity.dbfId !== identity.dbfId
      || clean(printed.templateText ?? printed.text) !== clean(fixed.printed.templateText ?? fixed.printed.text)
      || fixed.printed.scriptSlots.some((value, index) => (printed.scriptSlots?.[index] ?? null) !== value)) return null;
  if (fixed.printed.rawTags?.MAGNETIC === 1 && (printed.set !== fixed.printed.set || printed.rawTags?.MAGNETIC !== 1
      || printed.rawTags?.UNKNOWN_1489 !== fixed.printed.rawTags.UNKNOWN_1489)) return null;
  const text = clean(printed.templateText ?? printed.text);
  if (/DNT|不要翻/.test(text) && cardId !== 'BG31_873pe2') return null;
  let cached = ENCHANTMENT_STATE_CACHE.get(cardId);
  if (cached === undefined) {
    cached = buildEnchantmentStateRule(cardId, text);
    ENCHANTMENT_STATE_CACHE.set(cardId, cached);
  }
  return cached ? structuredClone(cached) : null;
}

function observedHandLock(unit, marks, owner) {
  const current = require('./current-visible-state');
  if (!current.isHandPlayLocked(unit) || unit.tags.CONTROLLER !== owner) return null;
  const unitId = unit.id ?? unit.entityId;
  const matches = (marks || []).flatMap(mark => {
    const tags = mark.sourceTags;
    const rule = mark.cardId === 'BG27_HERO_801p2e' && tags?.CREATOR_DBID === ETERNUS_HAND_LOCK.sourceDbfId
      ? ETERNUS_HAND_LOCK : Object.hasOwn(HAND_LOCKS, mark.cardId) && HAND_LOCKS[mark.cardId];
    if (!rule || tags?.CONTROLLER !== owner || tags.ATTACHED !== unitId
        || tags.CREATOR_DBID !== (rule.sourceDbfId ?? records[rule.sourceCardId].identity.dbfId)
        || !Number.isSafeInteger(tags.CREATOR) || tags.CREATOR <= 0
        || !current.visible(unit, { types: rule.types, zones: ['HAND'] })) return [];
    const raw = { ...mark, tags };
    if (!current.visible(raw, { types: ['ENCHANTMENT'], zones: ['PLAY'] })
        || !['ATTACHED', 'CREATOR', 'CREATOR_DBID'].every(key => current.currentTag(raw, key))) return [];
    const remaining = rule.slot ? require('./current-script-slots').read(raw, rule.slot).value : null;
    if (rule.slot && (!Number.isSafeInteger(remaining) || remaining < 0)) return [];
    return [{ unitId, markerId: mark.entityId, markerCardId: mark.cardId, sourceId: tags.CREATOR,
      sourceCardId: rule.sourceCardId, release: rule.release, remaining,
      ...(rule.unlockRound ? { unlockRound: rule.unlockRound } : {}) }];
  });
  return matches.length === 1 ? matches[0] : null;
}

module.exports = { enchantmentStateRule, observedHandLock };
