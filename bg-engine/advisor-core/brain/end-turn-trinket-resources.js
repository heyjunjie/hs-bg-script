'use strict';
const endTurnSdk = () => require('./sdk-end-turn');

// End-of-turn steal & dynamic-scaling/last-spell resource trinkets:
// - BG32_MagicItem_817 (伦德尔标签): steal highest-tier tavern card each end of turn.
// - BG36_MagicItem_372 (记忆之球): gain 3 copies of your last cast tavern spell at end of turn.
// - BG32_MagicItem_832 / BG32_MagicItem_832t (骤落飓风肖像): sells scale bonus (+1/+1 or +2/+2),
//   generating a buffed BG31_817 (骤落飓风) at end of turn.
// - BG36_MagicItem_810 / BG36_MagicItem_810t (磁感旋刃): one Satellite
//   at the observed current quality. The client still owns its actual identity.
const catalog = require('../data/card-catalog.json').records;
const currentVisible = require('../data/current-visible-state');
const currentSlots = require('../data/current-script-slots');

const clean = text => String(text ?? '').replace(/<\/?(?:b|i)>/g, '').replace(/\s+/g, '');
const integer = n => Number.isSafeInteger(n) && n >= 0;
const idOf = e => e?.id ?? e?.entityId ?? null;
const lookupCard = (getCard, id) => (typeof getCard === 'function' ? getCard(id) : getCard?.getCard?.(id, false));
const satelliteStatValue = (attack, health) => Math.min(40, attack + health) * 0.015;

const RULES = Object.freeze({
  BG32_MagicItem_817: Object.freeze({
    dbfId: 120154,
    spellSchool: 'LESSER_TRINKET',
    kind: 'steal-highest-tier',
  }),
  BG36_MagicItem_372: Object.freeze({
    dbfId: 133712,
    spellSchool: 'GREATER_TRINKET',
    kind: 'copy-last-tavern-spell',
    countSlot: 1,
    defaultCount: catalog.BG36_MagicItem_372.printed.scriptSlots[0],
  }),
  BG32_MagicItem_832: Object.freeze({
    dbfId: 120801,
    spellSchool: 'LESSER_TRINKET',
    kind: 'sale-scaled-cyclone',
    step: catalog.BG32_MagicItem_832.printed.scriptSlots[0],
    rewardCardId: 'BG31_817',
    rewardDbfId: 116738,
    rewardType: 'Minion',
  }),
  BG32_MagicItem_832t: Object.freeze({
    dbfId: 120927,
    spellSchool: 'GREATER_TRINKET',
    kind: 'sale-scaled-cyclone',
    step: catalog.BG32_MagicItem_832t.printed.scriptSlots[0],
    rewardCardId: 'BG31_817',
    rewardDbfId: 116738,
    rewardType: 'Minion',
  }),
  BG36_MagicItem_810: Object.freeze({
    dbfId: 133062,
    spellSchool: 'LESSER_TRINKET',
    kind: 'current-satellite',
    triggerTag: 'TRIGGER_VISUAL',
  }),
  BG36_MagicItem_810t: Object.freeze({
    dbfId: 133694,
    spellSchool: 'GREATER_TRINKET',
    kind: 'current-satellite',
  }),
  BG36_MagicItem_812: Object.freeze({
    dbfId: 133695,
    spellSchool: 'LESSER_TRINKET',
    kind: 'repair-first-friendly-mech',
  }),
});

const IDS = Object.freeze(new Set(Object.keys(RULES)));
const CYCLONE_END_ARRIVAL = 'native-cyclone-portrait-end-arrival';
const MEMORY_ORB = 'BG36_MagicItem_372';

function orbCopyTarget(context, source, cardFor) {
  const { copyTarget } = require('./nobundo-spell-copy');
  const target = copyTarget(context, cardFor);
  const key = 'BACON_EVOLUTION_CARD_ID', marker = source?.tags?.[key];
  if (context.lastTavernSpell?.basis === 'projected-known-cast' || !integer(marker)
    || source.tagSources?.[key]?.channel !== 'PowerTaskList' || !currentVisible.currentTag(source, key)) return target;
  if (context.globalInfoKnownFields?.includes('LastTavernSpellDbfId')) {
    return context.globalInfo?.LastTavernSpellDbfId === marker ? target
      : { status: 'unobserved', basis: 'conflicting-applied-copy-markers' };
  }
  const evidence = copyTarget({ ...context, globalInfo: { ...context.globalInfo, LastTavernSpellDbfId: marker },
    globalInfoKnownFields: [...(context.globalInfoKnownFields ?? []), 'LastTavernSpellDbfId'] }, cardFor);
  return { ...evidence, basis: 'applied-orb-copy-marker' };
}

const supports = (entity, context = null) => Boolean(entity && Object.hasOwn(RULES, entity.cardId)
  && (entity.cardId !== 'BG36_MagicItem_812' || !context
    || (context.clientBuild ?? context.game?.clientBuild) === 260747 && context.mode === 'solo'));

function definition(id, getCard) {
  const rule = RULES[id];
  const fact = catalog[id];
  if (!rule || !fact || fact.identity?.dbfId !== rule.dbfId) return false;
  if (fact.printed?.type !== 'BATTLEGROUND_TRINKET' || fact.printed?.set !== 'BATTLEGROUNDS') return false;
  if (fact.printed.rawTags?.[rule.triggerTag ?? 'END_OF_TURN_TRIGGER'] !== 1) return false;

  const expectedSchool = fact.printed.rawTags?.SPELL_SCHOOL === 11
    ? 'LESSER_TRINKET'
    : fact.printed.rawTags?.SPELL_SCHOOL === 12
      ? 'GREATER_TRINKET'
      : null;
  if (!expectedSchool || expectedSchool !== rule.spellSchool) return false;

  if (rule.kind === 'copy-last-tavern-spell' && fact.printed.scriptSlots?.[0] !== rule.defaultCount) return false;
  if (rule.kind === 'sale-scaled-cyclone' && fact.printed.scriptSlots?.[0] !== rule.step) return false;

  const card = lookupCard(getCard, id);
  if (!card || card.id !== id || card.dbfId !== fact.identity.dbfId) return false;
  if (card.type !== 'Battleground_trinket' || card.set !== 'Battlegrounds' || card.spellSchool !== expectedSchool) return false;

  const actualText = clean(card.text);
  if (actualText !== clean(fact.printed.templateText) && actualText !== clean(fact.printed.text)) return false;

  if (rule.rewardCardId) {
    if (card.tags?.BACON_EVOLUTION_CARD_ID !== rule.rewardDbfId) return false;
    if (!Array.isArray(fact.identity.relatedIds) || !fact.identity.relatedIds.includes(rule.rewardCardId)) return false;
    const reward = lookupCard(getCard, rule.rewardCardId);
    if (!reward || reward.id !== rule.rewardCardId || reward.dbfId !== rule.rewardDbfId) return false;
    if (reward.type !== rule.rewardType || reward.set !== 'Battlegrounds') return false;
    if (!integer(reward.attack) || !integer(reward.health)) return false;
  }
  return true;
}

function readSlot1WithDefault(entity, fallback, { min = 0, max = Infinity } = {}) {
  const hasTag = Object.hasOwn(entity?.tags || {}, 'TAG_SCRIPT_DATA_NUM_1');
  const hasFlat = Object.hasOwn(entity || {}, 'scriptDataNum1');
  if (!hasTag) {
    if (entity?.tagSources) return null;
    if (hasFlat) {
      return integer(entity.scriptDataNum1) && entity.scriptDataNum1 >= min && entity.scriptDataNum1 <= max
        ? entity.scriptDataNum1
        : null;
    }
    return fallback;
  }
  const res = currentSlots.read(entity, 1);
  if (!integer(res.value) || res.value < min || res.value > max) return null;
  if (hasFlat && entity.scriptDataNum1 !== res.value) return null;
  return res.value;
}

function inspect(entity, owner, getCard) {
  if (!supports(entity)) return null;
  const t = entity.tags || {};
  const eid = idOf(entity);
  if (!integer(eid) || eid <= 0 || t.SILENCED || t.DORMANT || entity.projectionOnly) return null;
  if (t.CONTROLLER !== owner || t.BACON_TRINKET !== 1) return null;
  if (!currentVisible.visible(entity, { types: ['BATTLEGROUND_TRINKET'], zones: ['PLAY'] })) return null;
  if (!definition(entity.cardId, getCard)) return null;

  const rule = RULES[entity.cardId];
  if (rule.kind === 'sale-scaled-cyclone') {
    const bonus = readSlot1WithDefault(entity, rule.step, { min: 1 });
    if (bonus === null) return null;
    return { entityId: eid, cardId: entity.cardId, rule, bonus };
  }
  if (rule.kind === 'copy-last-tavern-spell') {
    const count = readSlot1WithDefault(entity, rule.defaultCount, { min: 1, max: 10 });
    if (count === null) return null;
    return { entityId: eid, cardId: entity.cardId, rule, count };
  }
  if (rule.kind === 'current-satellite') {
    const attack = currentSlots.read(entity, 1).value;
    const health = currentSlots.read(entity, 2).value;
    const template = catalog[entity.cardId].printed.templateText;
    const rendered = template.replaceAll('{0}', String(attack)).replaceAll('{1}', String(health));
    if (!integer(attack) || !integer(health) || health === 0
      || [t.CARDTEXT, entity.cardText].some(text => text != null && ![clean(template), clean(rendered)].includes(clean(text)))) return null;
    return { entityId: eid, cardId: entity.cardId, rule, attack, health };
  }
  return { entityId: eid, cardId: entity.cardId, rule };
}

function bindCycloneArrival(source, owner, getCard) {
  const bound = inspect(source, owner, getCard);
  if (bound?.rule.kind !== 'sale-scaled-cyclone') return null;
  const reward = lookupCard(getCard, bound.rule.rewardCardId);
  return { cardId: reward.id, attack: reward.attack + bound.bonus, health: reward.health + bound.bonus };
}

function projectSale(before, draft, candidate, cards = null) {
  if (candidate?.action?.kind !== 'sell') return { status: 'not-applicable', updated: [] };
  const getCard = cid => cards?.getCard?.(cid, false);
  const ownedCyclones = (draft?.trinkets || []).filter(e => {
    const r = RULES[e?.cardId];
    return r?.kind === 'sale-scaled-cyclone' && !e.tags?.SILENCED && !e.tags?.DORMANT && e.tags?.CONTROLLER === before.playerId;
  });
  if (!ownedCyclones.length) return { status: 'not-applicable', updated: [] };

  const updates = new Map();
  for (const e of ownedCyclones) {
    const eid = idOf(e);
    if (!integer(eid) || eid <= 0 || !definition(e.cardId, getCard)) {
      return { status: 'unsupported', reason: 'cyclone-portrait-counter-unobserved' };
    }
    const rule = RULES[e.cardId];
    const hasTag = Object.hasOwn(e.tags || {}, 'TAG_SCRIPT_DATA_NUM_1');
    const hasFlat = Object.hasOwn(e || {}, 'scriptDataNum1');
    let current = rule.step;
    if (hasTag) {
      const slot = currentSlots.read(e, 1);
      if (!integer(slot.value) || (hasFlat && e.scriptDataNum1 !== slot.value)) {
        return { status: 'unsupported', reason: 'cyclone-portrait-counter-unobserved' };
      }
      current = slot.value;
    } else if (e.tagSources) {
      return { status: 'unsupported', reason: 'cyclone-portrait-counter-unobserved' };
    } else if (hasFlat) {
      if (!integer(e.scriptDataNum1)) {
        return { status: 'unsupported', reason: 'cyclone-portrait-counter-unobserved' };
      }
      current = e.scriptDataNum1;
    }
    updates.set(eid, { entityId: eid, cardId: e.cardId, before: current, after: current + rule.step, step: rule.step });
  }

  const updated = [];
  draft.trinkets = (draft.trinkets || []).map(e => {
    const u = updates.get(idOf(e));
    if (!u) return e;
    updated.push(u);
    return {
      ...e,
      scriptDataNum1: u.after,
      tags: { ...e.tags, TAG_SCRIPT_DATA_NUM_1: u.after },
    };
  });

  return { status: 'known', updated };
}

function tierOf(entity, getCard) {
  const observed = entity?.tags?.TECH_LEVEL;
  if (observed != null && !currentVisible.currentTag(entity, 'TECH_LEVEL')) return null;
  const card = observed == null ? getCard(entity?.cardId) : null;
  const tier = observed ?? card?.techLevel ?? card?.tier;
  return Number.isSafeInteger(tier) && tier >= 1 && tier <= 7 ? tier : null;
}

function highestTavernStock(shop, getCard) {
  const highest = [];
  let tier = 0;
  for (const entity of shop) {
    const current = tierOf(entity, getCard);
    if (current === null) return null;
    if (current > tier) {
      highest.length = 0;
      tier = current;
    }
    if (current === tier) highest.push(entity);
  }
  return { tier, highest };
}

function project(draft, source, { cards, random = null, repeat = 0 } = {}) {
  const getCard = id => cards?.getCard?.(id, false);
  const bound = inspect(source, draft.playerId, getCard);
  if (!bound) {
    return { status: 'observation-boundary', reason: 'end-turn-trinket-resource-source-unbound:' + source?.cardId };
  }

  const { entityId: sourceEntityId, cardId: sourceCardId, rule } = bound;
  const unpriced = [];

  if (rule.kind === 'repair-first-friendly-mech') {
    const build = draft.clientBuild ?? draft.game?.clientBuild;
    if (build !== 260747 || draft.mode !== 'solo')
      return { status:'observation-boundary', reason:'emergency-gearblade-client-build-unobserved' };
    const races = require('../data/current-effective-races');
    const board = draft.board.slice().sort((a,b) => a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
    for (const unit of board) {
      if (unit.tags.CONTROLLER !== draft.playerId || unit.tags.DORMANT === 1) continue;
      const current = races.read(unit,draft,getCard);
      if (!current) return { status:'observation-boundary', reason:'emergency-gearblade-earlier-friendly-type-unobserved' };
      if (!current.races.some(race => race === 'MECH' || race === 'ALL')) continue;
      const result = endTurnSdk().project(draft,source,{cards,random,projectedOrder:true,
        primaryTavernSpell:{mode:'trinket-repair-job',targetId:idOf(unit),targetZone:'BOARD'}});
      if (result.status !== 'modeled') return result;
      return {...result,events:result.events.map(event => ({...event,trigger:'end-turn-repair-job',effectCardId:'BG36_624'}))};
    }
    return {status:'modeled',events:[],unpriced};
  }

  if (rule.kind === 'current-satellite') {
    if (repeat > 0) {
      return { status: 'modeled', events: [], unpriced: ['magnetic-blade-repeat-payout-unobserved'] };
    }
    const event = { sourceEntityId, sourceCardId, subTrigger: 'end-turn-magnetic-blade', actualGainConfirmed: false };
    if (draft.hand.length >= draft.handMax) {
      return { status: 'modeled', events: [{ ...event, trigger: 'end-turn-magnetic-blade', capacityBlocked: true }],
        unpriced: ['magnetic-blade-full-hand-disposition-unobserved'] };
    }
    const { attack, health } = bound;
    const id = require('./planning-state').projectedEntityId(draft, 'end-magnetic-blade:' + sourceEntityId);
    draft.hand.push({
      id, cardId: null, generated: true, projectionOnly: true, resourceFamily: 'magnetic-satellite',
      sourceEntityId, sourceCardId,
      tags: {
        CARDTYPE: 'MINION', ZONE: 'HAND', CONTROLLER: draft.playerId,
        ZONE_POSITION: draft.hand.length + 1, ATK: attack, HEALTH: health,
      },
    });
    return { status: 'modeled',
      events: [{ ...event, trigger: 'end-turn-copy', targetId: id, cardId: null, generatedCards: 1, attack, health }],
      unpriced: ['magnetic-blade-satellite-identity-and-next-quality-unobserved'] };
  }

  if (rule.kind === 'steal-highest-tier') {
    if (draft.hand.length >= draft.handMax) {
      return {
        status: 'modeled',
        events: [{
          sourceEntityId,
          sourceCardId,
          trigger: 'end-turn-trinket-steal',
          capacityBlocked: true,
          actualGainConfirmed: false,
        }],
        unpriced: ['end-turn-steal-full-hand-disposition-unobserved'],
      };
    }

    const shopCards = (draft.shop || []).filter(e => e?.tags?.ZONE === 'PLAY' && e.tags.CONTROLLER !== draft.playerId);
    const stock = highestTavernStock(shopCards, getCard);
    if (!stock) return { status: 'observation-boundary', reason: 'end-turn-steal-shop-tier-unobserved' };
    if (!stock.highest.length) return { status: 'modeled', events: [], unpriced: [] };
    const { tier: maxTier, highest } = stock;
    const select = rows => rows.length === 1 ? rows[0]
      : endTurnSdk().pickProjected(rows, random, { probabilityKnown: false });
    let stolen, world;
    try {
      stolen = select(highest);
      const outcomes = require('./tavern-steal').forecastOrder(draft, [idOf(stolen)], cards);
      if (!Array.isArray(outcomes)) return { status: 'observation-boundary', reason: outcomes.reason };
      world = select(outcomes);
    } catch (error) {
      if (!error.sdkBoundary) throw error;
      return error.choiceCount != null
        ? { status: 'random-branch', choiceCount: error.choiceCount, probabilityKnown: error.probabilityKnown ?? false }
        : { status: 'observation-boundary', reason: error.message };
    }
    if (world.mixed) return { status: 'observation-boundary', reason: world.mixed.reason };

    Object.assign(draft, world.state);
    const merge = world.merges[0];
    const retained = merge ? draft.hand.find(e => idOf(e) === idOf(merge.golden))
      : draft.hand.find(e => idOf(e) === idOf(stolen));
    if (merge) require('./triple-reward').applyMergedLayers(draft, { ...merge, golden: retained });
    return {
      status: 'modeled',
      events: [...world.events, {
        sourceEntityId,
        sourceCardId,
        targetId: idOf(retained),
        cardId: retained.cardId,
        trigger: 'end-turn-copy',
        subTrigger: 'end-turn-trinket-steal',
        stolenEntityId: idOf(stolen),
        ...(merge ? { tripleMerge: { owned: merge.expected.owned } } : {}),
        generatedCards: 1,
        stolenTier: maxTier,
        actualGainConfirmed: false,
      }],
      unpriced,
    };
  }

  if (rule.kind === 'copy-last-tavern-spell') {
    const last = orbCopyTarget(draft, source, getCard);
    if (last.status !== 'known') {
      return { status: 'modeled', events: [], unpriced: last.status === 'none' ? [] : ['memory-orb-last-tavern-spell-unobserved'] };
    }

    const { projectedEntityId } = require('./planning-state');
    const freeSlots = Math.max(0, draft.handMax - draft.hand.length);
    const count = Math.min(bound.count, freeSlots);
    const events = [];
    for (let i = 0; i < count; i++) {
      const copy = {
        id: projectedEntityId(draft, `end-memory-orb:${sourceEntityId}:${repeat}:${i}`),
        cardId: last.cardId,
        generated: true,
        projectionOnly: true,
        sourceEntityId,
        sourceCardId,
        tags: {
          CARDTYPE: 'BATTLEGROUND_SPELL',
          ZONE: 'HAND',
          CONTROLLER: draft.playerId,
          ZONE_POSITION: draft.hand.length + 1,
        },
      };
      draft.hand.push(copy);
      events.push({
        sourceEntityId,
        sourceCardId,
        targetId: copy.id,
        cardId: last.cardId,
        trigger: 'end-turn-copy',
        subTrigger: 'end-turn-memory-orb',
        generatedCards: 1,
        actualGainConfirmed: false,
      });
    }
    if (bound.count > count) unpriced.push('memory-orb-hand-capacity-overflow-unobserved');
    return { status: 'modeled', events, unpriced };
  }

  // sale-scaled-cyclone
  if (draft.hand.length >= draft.handMax) {
    return {
      status: 'modeled',
      events: [{
        sourceEntityId,
        sourceCardId,
        trigger: 'end-turn-cyclone-grant',
        capacityBlocked: true,
        actualGainConfirmed: false,
      }],
      unpriced: ['end-turn-cyclone-full-hand-disposition-unobserved'],
    };
  }

  const result = endTurnSdk().project(draft, source, {
    cards, projectedOrder: true, random, primaryHandCards: [rule.rewardCardId],
    primaryHandCardsGenerationScope: CYCLONE_END_ARRIVAL,
  });
  if (result.status !== 'modeled') return result;
  return { ...result,
    events: result.events.map(event => event.generatedCards ? { ...event, sourceCardId, trigger: 'end-turn-copy',
      subTrigger: 'end-turn-cyclone-grant', bonusAttack: bound.bonus, bonusHealth: bound.bonus,
      actualGainConfirmed: false } : event),
    unpriced: [...(result.unpriced || []), 'end-turn-cyclone-sell-discover-unobserved'],
  };
}

function generatedBonusValue(cycle, cardFor, valuedMinionIds) {
  let total = 0;
  for (const e of cycle?.events || []) {
    if (e?.trigger === 'end-turn-copy' && e.subTrigger === 'end-turn-cyclone-grant'
      && integer(e.bonusAttack) && integer(e.bonusHealth) && !valuedMinionIds?.has(e.targetId)) {
      total += Math.min(0.6, (e.bonusAttack + e.bonusHealth) * 0.025);
    }
    if (e?.trigger === 'end-turn-copy' && e.subTrigger === 'end-turn-magnetic-blade') {
      const { board, playerId, boardMax } = cycle.nextState;
      if (board.length < (boardMax ?? 7) || cardFor
        && require('./magnetic-merge').observedMagneticHosts(board, playerId, { ctx: cycle.nextState, cardFor }).length) {
        total += satelliteStatValue(e.attack, e.health);
      }
    }
  }
  return total;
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

function trinketSelectionValue(id, card, context, choice = {}, helpers = {}) {
  const rule = RULES[id];
  if (!rule) return undefined;
  const fact = catalog[id];
  const getCard = cid => (helpers.cardFor ? helpers.cardFor(cid, context) : context?.cards?.getCard?.(cid, false));
  if (!definition(id, getCard) || !choiceTextMatches(choice, card, fact)) return null;

  const ownedRows = (context?.trinkets || []).filter(t => t?.cardId === id);
  if (ownedRows.length > 1) return null;

  if (ownedRows.length === 1) {
    return {
      requiredCapabilities: [],
      immediate: { economy: 0 },
      source: 'installed-card-rule:' + id,
      reason: '按当前手牌容量与回合结束生成规则计算有界收益',
      unknown: ['heuristic-utility-not-execution-proof', 'initial-reward-already-owned'],
      acquisition: { count: 0, actualGainConfirmed: false },
    };
  }

  const handKnown = Number.isSafeInteger(context?.handMax) && context.handMax > 0 && Array.isArray(context?.hand);
  const unknown = ['heuristic-utility-not-execution-proof'];
  if (!handKnown) {
    return {
      requiredCapabilities: [],
      immediate: { economy: 0 },
      source: 'installed-card-rule:' + id,
      reason: '按当前手牌容量与回合结束生成规则计算有界收益',
      unknown: [...unknown, 'current-hand-capacity-unobserved'],
      acquisition: { count: 0, actualGainConfirmed: false },
    };
  }

  const protectedPending = helpers.protectedSpawnCapacity ? helpers.protectedSpawnCapacity(context).pendingCount : 0;
  const freeNow = Math.max(0, context.handMax - context.hand.length - protectedPending);
  const future = helpers.futureTurnStartCapacityPotential ? helpers.futureTurnStartCapacityPotential(context) : null;
  const aliveFuture = context?.survivalTurns !== 0 && (future?.discount ?? 1) > 0;
  const discount = aliveFuture ? (future?.discount ?? 0.8) : 0;
  const { unnamedAssetValue } = require('./minion-acquisition-native');

  if (rule.kind === 'current-satellite') {
    const pair = [1, 2].map(n => choice.tags?.['TAG_SCRIPT_DATA_NUM_' + n] ?? choice['scriptDataNum' + n]
      ?? fact.printed.scriptSlots[n - 1]);
    if (!pair.every(integer) || pair[1] === 0) return null;
    const count = Number(aliveFuture && freeNow > 0);
    return {
      requiredCapabilities: [],
      immediate: { economy: count ? 0.45 + satelliteStatValue(...pair) : 0 },
      source: 'installed-card-rule:' + id,
      reason: '按当前卫星属性与手牌容量评估一次回合末入手',
      unknown: [...unknown, 'magnetic-blade-satellite-identity-and-next-quality-unobserved'],
      endTurnSatellite: { attack: pair[0], health: pair[1], count, actualGainConfirmed: false },
    };
  }

  if (rule.kind === 'steal-highest-tier') {
    const shopCards = (context.shop || []).filter(e => e?.tags?.ZONE === 'PLAY' && e.tags.CONTROLLER !== context.playerId);
    const allTiersKnown = shopCards.length > 0 && shopCards.every(e => tierOf(e, getCard) !== null);
    const immediateCount = freeNow > 0 && allTiersKnown ? 1 : 0;
    const endStealCount = aliveFuture && freeNow - immediateCount > 0 ? 1 : 0;
    const endValue = endStealCount ? unnamedAssetValue(1) * discount : 0;
    if (!allTiersKnown) unknown.push('current-shop-empty-or-unobserved');
    return {
      requiredCapabilities: [],
      immediate: { economy: immediateCount * 0.55 + endValue },
      source: 'installed-card-rule:' + id,
      reason: '按当前酒馆最高等级牌与手牌容量比较立即及回合结束偷取收益',
      unknown,
      acquisition: { count: immediateCount, actualGainConfirmed: false },
      nextEndTurnArrival: { count: endStealCount, value: endValue, actualGainConfirmed: false },
    };
  }

  if (rule.kind === 'copy-last-tavern-spell') {
    const last = require('./nobundo-spell-copy').copyTarget(context, getCard);
    const admitted = aliveFuture ? Math.min(rule.defaultCount, freeNow) : 0;
    const economy = admitted > 0 ? unnamedAssetValue(admitted) * (future?.discount ?? 0.8) : 0;
    if (last.status === 'unobserved') unknown.push('memory-orb-last-tavern-spell-unobserved');
    return {
      requiredCapabilities: [],
      immediate: { economy },
      source: 'installed-card-rule:' + id,
      reason: '按已施放酒馆法术与剩余手牌容量评估回合结束复制收益',
      unknown,
      acquisition: { count: 0, actualGainConfirmed: false },
      ...(last.status === 'known' ? { lastTavernSpellCardId: last.cardId } : {}),
      nextEndTurnArrival: { count: last.status === 'known' ? admitted : 0, value: last.status === 'known' ? economy : 0,
        ...(last.status !== 'known' ? { conditionalOnObservedTavernCast: admitted } : {}), actualGainConfirmed: false },
    };
  }

  // sale-scaled-cyclone
  const admitted = aliveFuture && freeNow > 0 ? 1 : 0;
  const economy = admitted ? unnamedAssetValue(1) * (future?.discount ?? 0.8) + Math.min(0.2, rule.step * 0.04) : 0;
  unknown.push('end-turn-cyclone-future-sales-unobserved');
  return {
    requiredCapabilities: [],
    immediate: { economy },
    source: 'installed-card-rule:' + id,
    reason: '按回合结束生成骤落飓风及每次出售缩放成长评估收益',
    unknown,
    acquisition: { count: 0, actualGainConfirmed: false },
    nextEndTurnArrival: { count: admitted, cardId: rule.rewardCardId, value: economy, actualGainConfirmed: false },
  };
}

module.exports = {
  IDS,
  MEMORY_ORB,
  orbCopyTarget,
  highestTavernStock,
  RULES,
  supports,
  definition,
  inspect,
  CYCLONE_END_ARRIVAL,
  bindCycloneArrival,
  projectSale,
  project,
  generatedBonusValue,
  trinketSelectionValue,
};
