'use strict';

// Shared model for "your next <Race> purchase becomes Golden" effects
// (currently BG32_MagicItem_901 镀金罗盘). The upgraded golden copy adds printed
// golden delta stats on top of existing buffs and carries noTripleReward: true.
const catalog = require('../data/card-catalog.json').records;
const currentEffectiveRaces = require('../data/current-effective-races');
const normalizeRace = require('../data/current-static-races').normalize;
const slots = require('../data/current-script-slots');
const { copyEligibility } = require('./copy-eligibility');

const TRINKET_ID = 'BG32_MagicItem_901';
const TRINKET_DBF = 120159;
const integer = n => Number.isSafeInteger(n) && n >= 0;
const plain = text => String(text ?? '').replace(/<[^>]*>|\s/g, '');
const cardFn = cards => typeof cards === 'function' ? cards : id => cards?.getCard?.(id, false);
const idOf = e => e?.id ?? e?.entityId;

function validTrinketDefinition(cardFor) {
  const fact = catalog[TRINKET_ID];
  if (!fact) return false;
  const c = cardFor?.(TRINKET_ID);
  if (!c) return true;
  if (c.id && c.id !== TRINKET_ID) return false;
  if (c.dbfId !== TRINKET_DBF) return false;
  if (String(c.type || '').toUpperCase() !== 'BATTLEGROUND_TRINKET') return false;
  if (String(c.set || '').toUpperCase() !== 'BATTLEGROUNDS') return false;
  const actual = plain(c.text);
  const expectedTemplate = plain(fact.printed.templateText);
  const expectedRendered = plain(fact.printed.text);
  if (actual && actual !== expectedTemplate && actual !== expectedRendered) return false;
  return true;
}

function resolveTrinketRace(entity) {
  const data = require('@firestone-hs/reference-data');
  const slot = slots.read(entity, 1);
  let val = slot.value;
  if (!integer(val) && !entity?.tagSources && integer(entity?.tags?.TAG_SCRIPT_DATA_NUM_1)) {
    val = entity.tags.TAG_SCRIPT_DATA_NUM_1;
  }
  if (!integer(val) || !data.ALL_BG_RACES.includes(val)) return null;
  if (val === data.Race.NAGA && entity?.tagSources && entity.tagSources.TAG_SCRIPT_DATA_NUM_1?.initial !== false) {
    return null;
  }
  const race = data.Race[val];
  return race ? { race, raceId: val } : null;
}

function observe(stateOrCtx, cards = null) {
  if (!stateOrCtx) return null;
  const lookup = cardFn(cards);
  if (!validTrinketDefinition(lookup)) return null;

  const isState = typeof stateOrCtx.humanPlayer === 'function';
  if (isState && stateOrCtx.phase !== 'recruit') return null;

  const ownerId = isState
    ? stateOrCtx.humanPlayer()?.playerId
    : (stateOrCtx.playerId ?? stateOrCtx.me?.playerId);
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0) return null;

  let candidates;
  if (isState && stateOrCtx.entities) {
    candidates = [];
    for (const raw of stateOrCtx.entities.values()) {
      if (raw.cardId !== TRINKET_ID || raw.tags?.CONTROLLER !== ownerId || raw.tags.ZONE !== 'PLAY') continue;
      candidates.push(stateOrCtx.currentEntity?.(raw) ?? raw);
    }
  } else {
    candidates = Array.isArray(stateOrCtx.trinkets) ? stateOrCtx.trinkets : [];
  }

  const entries = [];
  for (const e of candidates) {
    if (e?.cardId !== TRINKET_ID) continue;
    const t = e.tags || {};
    if (t.CONTROLLER !== ownerId || t.ZONE !== 'PLAY' || t.CARDTYPE !== 'BATTLEGROUND_TRINKET') continue;
    if (t.BACON_TRINKET !== 1 || t.SILENCED || t.DORMANT) continue;
    if (t.EXHAUSTED === 1 || t.TRIGGER_VISUAL !== 1) continue;
    const resolved = resolveTrinketRace(e);
    if (!resolved) continue;
    const eid = idOf(e);
    if (!Number.isSafeInteger(eid)) continue;
    entries.push({
      entityId: eid,
      cardId: TRINKET_ID,
      race: resolved.race,
      raceId: resolved.raceId,
      remaining: 1,
    });
  }

  return entries.length ? { schema: 'next-purchase-golden/v1', entries } : null;
}

function resolveEntityRaces(entity, node, lookup) {
  if (!entity?.cardId) return [];
  if (typeof lookup === 'function') {
    const effective = currentEffectiveRaces.read(entity, {
      playerId: node?.playerId ?? entity.tags?.CONTROLLER,
      botPlayerId: node?.botPlayerId ?? entity.tags?.CONTROLLER,
      typeModifiers: node?.typeModifiers,
      trinkets: node?.trinkets || [],
    }, lookup)?.races;
    if (Array.isArray(effective) && effective.length) return effective.map(normalizeRace);
  }
  const c = lookup?.(entity.cardId);
  const raw = Array.isArray(c?.races)
    ? c.races
    : c?.race
      ? [c.race]
      : catalog[entity.cardId]?.printed?.races || [];
  return raw.map(normalizeRace);
}

function goldenDefinitionPair(normalCardId, cards) {
  const lookup = cardFn(cards);
  const normalCard = lookup?.(normalCardId);
  if (!normalCard || normalCard.id !== normalCardId) return null;
  const premDbf = normalCard.battlegroundsPremiumDbfId;
  const goldenCard = Number.isInteger(premDbf) ? lookup?.(premDbf) : null;
  if (!goldenCard || goldenCard.dbfId !== premDbf || goldenCard.battlegroundsNormalDbfId !== normalCard.dbfId) {
    return null;
  }
  if (goldenCard.type !== 'Minion' || goldenCard.set !== 'Battlegrounds') return null;
  return { normalCard, goldenCard };
}

function matchesPurchase(node, shopEntity, cards) {
  if (!node || !shopEntity) return null;
  if (shopEntity.tags?.CARDTYPE !== 'MINION') return null;
  const auraState = node.nextPurchaseGolden ?? observe(node, cards);
  if (!auraState?.entries?.length) return null;
  const active = auraState.entries.find(e => e.remaining > 0);
  if (!active) return null;
  if (copyEligibility(shopEntity, cards).golden !== false) return null;

  const lookup = cardFn(cards);
  const races = resolveEntityRaces(shopEntity, node, lookup);
  if (!races.some(r => r === active.race || r === 'ALL')) return null;

  const pair = goldenDefinitionPair(shopEntity.cardId, cards);
  if (!pair) return null;
  return {
    sourceEntityId: active.entityId,
    sourceCardId: active.cardId,
    race: active.race,
    normalCard: pair.normalCard,
    goldenCard: pair.goldenCard,
    goldenCardId: pair.goldenCard.id,
  };
}

function projectOwnedGolden(owned, match) {
  const normAtk = Number.isFinite(match.normalCard.attack) ? match.normalCard.attack : 0;
  const normHp = Number.isFinite(match.normalCard.health) ? match.normalCard.health : 0;
  const goldAtk = Number.isFinite(match.goldenCard.attack) ? match.goldenCard.attack : normAtk * 2;
  const goldHp = Number.isFinite(match.goldenCard.health) ? match.goldenCard.health : normHp * 2;
  const atkDelta = Math.max(0, goldAtk - normAtk);
  const hpDelta = Math.max(0, goldHp - normHp);
  const baseAtk = Number.isFinite(owned.tags?.ATK) ? owned.tags.ATK : normAtk;
  const baseHp = Number.isFinite(owned.tags?.HEALTH) ? owned.tags.HEALTH : normHp;

  return {
    ...owned,
    cardId: match.goldenCardId,
    tags: {
      ...(owned.tags || {}),
      PREMIUM: 1,
      ATK: baseAtk + atkDelta,
      HEALTH: baseHp + hpDelta,
    },
    gildedByPurchaseAura: {
      schema: 'gilded-purchase/v1',
      sourceEntityId: match.sourceEntityId,
      sourceCardId: match.sourceCardId,
      normalCardId: match.normalCard.id,
      goldenCardId: match.goldenCardId,
      noTripleReward: true,
    },
  };
}

function project(before, draft, candidate, cards) {
  if (candidate?.action?.kind !== 'buy' || candidate.shopEntity == null || candidate.satisfiesSale) return;
  const shopEntity = (before.shop || []).find(e => idOf(e) === candidate.shopEntity);
  if (!shopEntity) return;
  const match = matchesPurchase(before, shopEntity, cards);
  if (!match) return;

  const handIndex = (draft.hand || []).findIndex(e => idOf(e) === candidate.shopEntity);
  if (handIndex < 0) return;
  const owned = draft.hand[handIndex];
  const gilded = projectOwnedGolden(owned, match);
  draft.hand = draft.hand.map((e, i) => (i === handIndex ? gilded : e));

  const prevState = draft.nextPurchaseGolden ?? before.nextPurchaseGolden;
  if (prevState?.entries?.length) {
    let consumed = false;
    draft.nextPurchaseGolden = {
      ...prevState,
      entries: prevState.entries.map(entry => {
        if (!consumed && entry.entityId === match.sourceEntityId && entry.remaining > 0) {
          consumed = true;
          return { ...entry, remaining: entry.remaining - 1 };
        }
        return { ...entry };
      }),
    };
  }
  if (Array.isArray(draft.trinkets)) {
    draft.trinkets = draft.trinkets.map(t => idOf(t) === match.sourceEntityId
      ? { ...t, tags: { ...(t.tags || {}), EXHAUSTED: 1, TRIGGER_VISUAL: 0 } }
      : t);
  }
  draft.flags = {
    ...(draft.flags || {}),
    gildedPurchaseObservationRequired: {
      entityId: idOf(owned),
      normalCardId: match.normalCard.id,
      goldenCardId: match.goldenCardId,
      sourceCardId: match.sourceCardId,
    },
  };
}

function potential(node, cards) {
  const hand = Array.isArray(node?.hand) ? node.hand : [];
  if (!hand.length) return { total: 0, entries: [] };
  const boardIds = new Set((node.board || []).map(idOf));
  const bv = require('./board-value');
  const entries = [];
  for (const e of hand) {
    const aura = e?.gildedByPurchaseAura;
    if (!aura || aura.schema !== 'gilded-purchase/v1') continue;
    const eid = idOf(e);
    if (boardIds.has(eid)) continue;
    let delta = null;
    if (aura.normalCardId && cards) {
      const pair = goldenDefinitionPair(aura.normalCardId, cards);
      if (pair) {
        const atkDiff = Math.max(0, (pair.goldenCard.attack ?? 0) - (pair.normalCard.attack ?? 0));
        const hpDiff = Math.max(0, (pair.goldenCard.health ?? 0) - (pair.normalCard.health ?? 0));
        const normalEntity = {
          ...e,
          cardId: aura.normalCardId,
          tags: {
            ...(e.tags || {}),
            PREMIUM: 0,
            ATK: Math.max(0, (e.tags?.ATK ?? pair.goldenCard.attack ?? 0) - atkDiff),
            HEALTH: Math.max(1, (e.tags?.HEALTH ?? pair.goldenCard.health ?? 1) - hpDiff),
          },
        };
        const evalCtx = { ...node, cards: cards ?? node.cards };
        const goldenBody = bv.observedBodyValue(e, evalCtx);
        const normalBody = bv.observedBodyValue(normalEntity, evalCtx);
        if (Number.isFinite(goldenBody) && Number.isFinite(normalBody)) {
          delta = Math.max(0, goldenBody - normalBody);
        }
      }
    }
    const value = Number.isFinite(delta) ? Math.min(0.85, Math.max(0.25, delta * 0.5)) : 0.3;
    entries.push({
      kind: 'gilded-purchase-hand-floor',
      entityId: eid,
      cardId: e.cardId,
      normalCardId: aura.normalCardId,
      value,
      actualGainConfirmed: false,
      scope: 'conditional-gilded-hand-asset; zero-once-deployed-or-sold',
    });
  }
  const total = entries.reduce((sum, entry) => sum + entry.value, 0);
  return { total, entries };
}

function trinketSelectionValue(id, card, context, choice = {}) {
  if (id !== TRINKET_ID) return undefined;
  const fact = catalog[TRINKET_ID];
  if (!fact || !card || card.dbfId !== TRINKET_DBF) return null;
  if (String(card.type || '').toUpperCase() !== 'BATTLEGROUND_TRINKET') return null;
  const text = plain(card.text);
  if (text !== plain(fact.printed.templateText) && text !== plain(fact.printed.text)) return null;

  const owned = (context.trinkets || []).some(t => t.cardId === TRINKET_ID);
  if (owned) {
    return {
      requiredCapabilities: [],
      immediate: {},
      source: 'installed-card-rule:' + id,
      unknown: ['equipped-next-purchase-golden-already-owned'],
    };
  }
  const resolved = resolveTrinketRace(choice) ?? resolveTrinketRace({ ...choice, tags: { ...(choice.tags || {}), ...(card.tags || {}) } });
  const refreshEconomy = require('./value-ledger').goldUtility(5);
  const raceMatchInVisible = !!(resolved && [...(context.board || []), ...(context.hand || []), ...(context.shop || [])].some(e => {
    const races = resolveEntityRaces(e, context, cid => context.cards?.getCard?.(cid, false) ?? context.brain?.card?.(cid));
    return races.some(r => r === resolved.race || r === 'ALL');
  }));
  const gildingOption = resolved ? (raceMatchInVisible ? 0.55 : 0.35) : 0.25;
  return {
    requiredCapabilities: [],
    immediate: { economy: refreshEconomy + gildingOption },
    source: 'installed-card-rule:' + id,
    reason: '按5次免费刷新与单次种族随从买后变金期权估值；不虚构未观察未来商店牌',
    unknown: [
      'heuristic-utility-not-execution-proof',
      'future-gilded-shop-offer-unobserved',
      ...(!resolved ? ['current-gilded-compass-race-unobserved'] : []),
    ],
    nextPurchaseGolden: {
      refreshCredits: 5,
      race: resolved?.race ?? null,
      actualGainConfirmed: false,
    },
  };
}

module.exports = {
  TRINKET_ID,
  observe,
  matchesPurchase,
  projectOwnedGolden,
  project,
  potential,
  trinketSelectionValue,
};
