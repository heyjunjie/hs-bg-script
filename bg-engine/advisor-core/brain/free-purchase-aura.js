'use strict';

// Shared model for zero-cost purchase auras (e.g. Demon Hunter Training /
// Spectral Sight, Anomalies, and Trinkets that make the first matching N shop
// purchases each turn cost 0 gold). Real client COST/options still own execution.
const catalog = require('../data/card-catalog.json').records;
const currentEffectiveRaces = require('../data/current-effective-races');
const normalizeRace = require('../data/current-static-races').normalize;
const slots = require('../data/current-script-slots');
const upgrades = require('./season15/battlecruiser-offers');

const integer = n => Number.isSafeInteger(n) && n >= 0;
const plain = text => String(text ?? '').replace(/<[^>]*>|\s/g, '');

const RULES = Object.freeze({
  TB_BaconShop_HP_065t2: {
    dbf: 62035,
    sourceType: 'HERO_POWER',
    offerKind: 'minion',
    perTurn: 1,
    enchantment: 'TB_BaconShop_HP_065t2e',
  },
  BG27_Anomaly_303: {
    dbf: 102085,
    sourceType: 'BATTLEGROUND_ANOMALY',
    offerKind: 'minion',
    perTurn: 1,
  },
  BG32_MagicItem_957: {
    dbf: 121036,
    sourceType: 'BATTLEGROUND_TRINKET',
    offerKind: 'minion',
    race: 'PIRATE',
    perTurn: 1,
  },
  BG36_MagicItem_202: {
    dbf: 133389,
    sourceType: 'BATTLEGROUND_TRINKET',
    offerKind: 'minion',
    mechanic: 'BATTLECRY',
    slot: 1,
  },
  BG30_MagicItem_986: {
    dbf: 112009,
    sourceType: 'BATTLEGROUND_TRINKET',
    offerKind: 'spell',
    slot: 1,
  },
});

function definition(entity, cardFor) {
  const rule = RULES[entity?.cardId];
  const fact = rule && catalog[entity.cardId];
  if (!rule || !fact || String(entity.tags?.CARDTYPE || '') !== rule.sourceType) return null;
  if (typeof cardFor === 'function') {
    const card = cardFor(entity.cardId);
    if (card) {
      if (card.id && card.id !== entity.cardId) return null;
      if (card.dbfId !== fact.identity.dbfId) return null;
      if (String(card.type || '').toUpperCase() !== rule.sourceType) return null;
      if (plain(card.text) !== plain(fact.printed.templateText)) return null;
    }
  }
  return rule;
}

function matchesOffer(rule, offer, cardFor) {
  const cardType = offer?.tags?.CARDTYPE;
  if (rule.offerKind === 'battlecruiser-upgrade') return upgrades.pricedUpgrade(offer);
  if (rule.offerKind === 'minion' && cardType !== 'MINION') return false;
  if (rule.offerKind === 'spell' && (!['SPELL', 'BATTLEGROUND_SPELL'].includes(cardType)
    || upgrades.isBattlecruiserUpgrade(offer.cardId))) return false;
  const card = typeof cardFor === 'function' ? cardFor(offer.cardId) : null;
  if (rule.race) {
    const effective = cardFor && typeof offer.cardId === 'string'
      ? currentEffectiveRaces.read(offer, {
        playerId: offer.tags?.CONTROLLER,
        botPlayerId: offer.tags?.CONTROLLER,
        trinkets: [],
      }, cardFor)?.races
      : null;
    const rawRaces = effective
      || (Array.isArray(card?.races)
        ? card.races
        : card?.race
          ? [card.race]
          : catalog[offer.cardId]?.printed?.races || []).map(normalizeRace);
    if (!rawRaces.some(r => r === rule.race || r === 'ALL')) return false;
  }
  if (rule.mechanic === 'BATTLECRY') {
    if (offer.tags?.BATTLECRY !== 1 && !card?.mechanics?.includes('BATTLECRY')) return false;
  }
  return true;
}

function observe(state, { buyCost, cardFor } = {}) {
  const me = state?.humanPlayer?.();
  const bob = state?.botPlayer?.();
  if (!me || !bob || state.phase !== 'recruit') return null;

  const currentEntity = raw => state.currentEntity?.(raw) ?? raw;
  const sources = [];
  const shopEntities = [];
  const freeEnchAttachedIds = new Map();
  let constructionMark;

  // Location and identity are log facts. Bind live script slots and prices
  // only for sources/offers that can participate in this purchase effect.
  for (const raw of state.entities.values()) {
    if (raw.tags?.ZONE !== 'PLAY') continue;
    const { CARDTYPE: type, CONTROLLER: owner, ATTACHED: attached } = raw.tags;
    if (type === 'BATTLEGROUND_ANOMALY' || owner === me.playerId && ['HERO_POWER', 'BATTLEGROUND_TRINKET'].includes(type)) {
      const rule = definition(raw, cardFor);
      if (rule) sources.push({ raw, rule });
    } else if (owner === bob.playerId && ['MINION', 'SPELL', 'BATTLEGROUND_SPELL'].includes(type)) {
      shopEntities.push(raw);
    } else if (type === 'ENCHANTMENT' && Number.isSafeInteger(attached)) {
      if (!constructionMark && raw.cardId === upgrades.construction
        && upgrades.activeAttachment(state, raw, me.playerId)) constructionMark = raw;
      if (!freeEnchAttachedIds.has(raw.cardId)) freeEnchAttachedIds.set(raw.cardId, new Set());
      freeEnchAttachedIds.get(raw.cardId).add(attached);
    }
  }

  if (!sources.length && !constructionMark) return null;

  const offers = [];
  const shopById = new Map();
  for (const raw of shopEntities) {
    const offer = currentEntity(raw);
    shopById.set(offer.id, offer);
    const cost = typeof buyCost === 'function' ? buyCost(state, { entityId: offer.id }) : null;
    if (integer(cost)) {
      offers.push({
        entityId: offer.id,
        cardId: offer.cardId,
        cardType: offer.tags.CARDTYPE,
        observedCost: cost,
      });
    }
  }

  const positiveMinionPrices = [...new Set(offers.filter(o => o.cardType === 'MINION' && o.observedCost > 0).map(o => o.observedCost))];
  let nonFreeMinionCost = null;
  if (positiveMinionPrices.length === 1) nonFreeMinionCost = positiveMinionPrices[0];
  else if (positiveMinionPrices.length === 0 && integer(state.observedBuyCost) && state.observedBuyCost > 0) {
    nonFreeMinionCost = state.observedBuyCost;
  }

  const auras = [];
  for (const { raw, rule } of sources) {
    const source = currentEntity(raw);
    let remaining = null;
    if (rule.slot != null) {
      const n = slots.read(source, rule.slot).value;
      if (integer(n) && n > 0) remaining = n;
    } else {
      if (Number.isSafeInteger(source.tags?.TAG_SCRIPT_DATA_NUM_1) && source.tags.TAG_SCRIPT_DATA_NUM_1 <= 0) continue;
      const matchingFree = offers.some(o => o.observedCost === 0 && matchesOffer(rule, shopById.get(o.entityId), cardFor));
      const attachedSet = rule.enchantment ? freeEnchAttachedIds.get(rule.enchantment) : null;
      const hasEnch = !!attachedSet && offers.some(o => attachedSet.has(o.entityId) && matchesOffer(rule, shopById.get(o.entityId), cardFor));
      if (matchingFree || hasEnch) remaining = 1;
    }
    if (!integer(remaining) || remaining <= 0) continue;
    auras.push({
      entityId: source.id,
      cardId: source.cardId,
      sourceType: rule.sourceType,
      offerKind: rule.offerKind,
      race: rule.race ?? null,
      mechanic: rule.mechanic ?? null,
      remaining,
      undiscountedCost: rule.offerKind === 'minion' ? nonFreeMinionCost : null,
    });
  }

  // One observed zero quote supports one purchase. After that, the client must
  // reprice the upgrades, including when the player owns several Battlecruisers.
  if (constructionMark && offers.some(offer => offer.observedCost === 0
    && upgrades.pricedUpgrade(shopById.get(offer.entityId)))) {
    auras.push({ entityId: constructionMark.id, cardId: constructionMark.cardId, sourceType: 'ENCHANTMENT',
      offerKind: 'battlecruiser-upgrade', race: null, mechanic: null, remaining: 1, undiscountedCost: null });
  }
  if (!auras.length) return null;
  return { auras, offers };
}

function bindPurchase(node, candidate) {
  if (candidate?.action?.kind !== 'buy') return candidate;
  const restoredMap = node?.flags?.freePurchaseRestored;
  if (!restoredMap || !Object.hasOwn(restoredMap, candidate.action.entityId)) return candidate;
  const restored = restoredMap[candidate.action.entityId];
  if (restored == null) return null;
  return Number.isSafeInteger(restored) && restored >= 0
    ? { ...candidate, cost: restored }
    : null;
}

function project(node, draft, candidate, cards) {
  if (candidate?.action?.kind !== 'buy' || candidate.cost !== 0) return;
  const auraState = node?.freePurchaseAura;
  if (!auraState?.auras?.length) return;
  const offer = node.shop?.find(e => e.id === candidate.action.entityId);
  if (!offer) return;
  const cardFor = id => cards?.getCard?.(id, false);

  // Consume the most constrained matching active aura first (e.g. Pirate/Battlecry before general minion).
  const candidateIndexes = auraState.auras
    .map((aura, index) => ({ aura, index }))
    .filter(({ aura }) => aura.remaining > 0 && matchesOffer(aura, offer, cardFor))
    .sort((a, b) => (b.aura.race || b.aura.mechanic ? 1 : 0) - (a.aura.race || a.aura.mechanic ? 1 : 0));
  if (!candidateIndexes.length) return;

  const consumedIndex = candidateIndexes[0].index;
  const nextAuras = auraState.auras.map((a, i) => (i === consumedIndex ? { ...a, remaining: a.remaining - 1 } : { ...a }));
  const consumedAura = nextAuras[consumedIndex];

  if (offer.tags?.CARDTYPE === 'MINION') {
    const prevAssets = Array.isArray(draft.flags?.freePurchasedHandAssets) ? draft.flags.freePurchasedHandAssets : [];
    if (!prevAssets.some(a => a.entityId === offer.id)) {
      draft.flags = {
        ...draft.flags,
        freePurchasedHandAssets: [...prevAssets, { entityId: offer.id, cardId: offer.cardId, offerKind: 'minion' }],
      };
    }
  }

  if (consumedAura.remaining === 0) {
    const restoredMap = { ...(draft.flags?.freePurchaseRestored || {}) };
    const priceUpdates = new Map();
    for (const o of auraState.offers || []) {
      if (o.entityId === offer.id || o.observedCost !== 0) continue;
      const shopOffer = draft.shop?.find(e => e.id === o.entityId);
      if (!shopOffer || !matchesOffer(consumedAura, shopOffer, cardFor)) continue;
      const stillCovered = nextAuras.some(a => a.remaining > 0 && matchesOffer(a, shopOffer, cardFor));
      if (stillCovered) continue;
      restoredMap[o.entityId] = consumedAura.undiscountedCost ?? null;
      if (Number.isSafeInteger(consumedAura.undiscountedCost)) {
        priceUpdates.set(o.entityId, consumedAura.undiscountedCost);
      }
    }
    if (Object.keys(restoredMap).length) {
      draft.flags = { ...draft.flags, freePurchaseRestored: restoredMap };
    }
    if (priceUpdates.size) {
      draft.shop = draft.shop.map(e => {
        const nextCost = priceUpdates.get(e.id);
        return nextCost != null && (e.tags?.COST === 0 || e.tags?.COST == null)
          ? { ...e, tags: { ...e.tags, COST: nextCost } }
          : e;
      });
    }
  }

  draft.freePurchaseAura = { ...auraState, auras: nextAuras };
}

function potential(ctx) {
  const assets = Array.isArray(ctx?.flags?.freePurchasedHandAssets) ? ctx.flags.freePurchasedHandAssets : [];
  if (!assets.length) return { total: 0, entries: [] };
  const handIds = new Set((ctx.hand || []).map(e => e.id ?? e.entityId));
  const value = require('./value-ledger').goldUtility(1) * 0.8;
  const entries = [];
  for (const asset of assets) {
    if (asset.offerKind === 'minion' && handIds.has(asset.entityId)) {
      entries.push({
        kind: 'free-purchase-hand-floor',
        entityId: asset.entityId,
        cardId: asset.cardId,
        value,
        actualGainConfirmed: false,
        scope: '0-gold-purchased-minion-retained-in-hand-resale-floor',
      });
    }
  }
  const total = entries.reduce((sum, e) => sum + e.value, 0);
  return { total, entries };
}

module.exports = {
  RULES,
  definition,
  matchesOffer,
  observe,
  bindPurchase,
  project,
  potential,
};
