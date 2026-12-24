'use strict';

const healthPurchase = require('./health-purchase');
const { observedOffer } = require('./season15/turn-start-shop-discount');
const futureFighter = require('./season15/future-fighter-price');
const { tavernSpellMinionStatType } = require('../data/pool-view');
const { SEASON_15_BUILD, isBattlecruiserUpgrade } = require('../data/season15-hero-sources');

function turnStartDiscount(state, buy, {cardFor}={}) {
  return observedOffer(state, buy, healthPurchase, cardFor);
}

/**
 * Computes effective gold purchase cost for a shop action/entity (with non-gold
 * health/armor purchase gates and live drag-buyer fallback matching).
 */
function buyCost(state, buy, { cardFor } = {}) {
  const current = raw => raw && (state.currentEntity?.(raw) ?? raw);
  const entity = buy && current(state.entities.get(buy.entityId));
  const buyer = buy && current(state.entities.get(buy.buyerId));
  const { isCompleteZeroCostBuyer } = healthPurchase;
  if (entity && healthPurchase.currency(entity) !== 'gold') {
    const r = healthPurchase.observe(state);
    const q = healthPurchase.check(
      entity,
      { purchaseResources: r, playerId: r.owner, botPlayerId: r.shopOwner, rawHealth: r.rawHealth, armor: r.armor, round: r.round },
      { cardFor, action: buy },
    );
    return q.allowed ? 0 : Infinity;
  }
  if (state.parser?.clientBuild === SEASON_15_BUILD && state.parser.gameType === 'GT_BATTLEGROUNDS'
    && isBattlecruiserUpgrade(entity?.cardId))
    return require('./tavern-spell-purchase').observedOfferCost(entity, state.botPlayer()?.playerId) ?? Infinity;
  const futureQuote = futureFighter.observedQuote(state, buy, healthPurchase, cardFor, tavernSpellMinionStatType);
  if (futureQuote?.sources?.length) return futureQuote.quote?.price ?? Infinity;
  if (buy?.tavernSpellPurchaseExpected) {
    const quote = require('./tavern-spell-purchase').quote(state, buy);
    return quote?.cost ?? Infinity;
  }
  const discount = turnStartDiscount(state, buy, {cardFor});
  if (discount) return discount.quote?.price ?? Infinity;
  if (futureQuote) return futureQuote.quote?.price ?? Infinity;
  if (buyer && Number.isSafeInteger(buyer.tags.COST) && buyer.tags.COST >= 0) return buyer.tags.COST;
  if (isCompleteZeroCostBuyer(buyer)) return 0;
  const me = state.humanPlayer();
  const spell = entity && ['BATTLEGROUND_SPELL', 'SPELL'].includes(entity.tags.CARDTYPE);
  const buyerCardId = spell ? 'TB_BaconShop_DragBuy_Spell' : 'TB_BaconShop_DragBuy';
  if (entity?.tags?.CARDTYPE === 'MINION' || spell) {
    const matched = [...state.entities.values()].filter(e => {
      if (e.cardId !== buyerCardId || e.tags.CONTROLLER !== me?.playerId || e.tags.ZONE !== 'PLAY') return false;
      const targets = (state.parser?.options?.list || []).filter(o => o.entityId === e.id)
        .flatMap(o => (o.targets || []).filter(t => t.error === 'NONE'));
      return targets.length ? targets.some(t => t.entityId === entity.id) : e.tags[2442] === entity.id;
    });
    if (matched.length) {
      const prices = matched.map(e => {
        const ce = current(e);
        const cost = ce.tags.COST;
        if (Number.isSafeInteger(cost) && cost >= 0) return cost;
        if (isCompleteZeroCostBuyer(ce)) return 0;
        return spell && entity.tags.ZONE === 'PLAY' && entity.tags.COST === 0 ? 0 : null;
      });
      return prices.every(n => Number.isSafeInteger(n) && n >= 0) && new Set(prices).size === 1 ? prices[0] : Infinity;
    }
  }
  if (spell) return Number.isSafeInteger(entity.tags.COST) && entity.tags.COST >= 0 ? entity.tags.COST : Infinity;
  let hasCompleteZeroBuyer = false;
  for (const raw of state.entities.values()) {
    if (raw.cardId !== 'TB_BaconShop_DragBuy' || raw.tags.CONTROLLER !== me?.playerId || raw.tags.ZONE !== 'PLAY') continue;
    const e = current(raw);
    if (Number.isSafeInteger(e.tags.COST) && e.tags.COST >= 0) return e.tags.COST;
    if (isCompleteZeroCostBuyer(e)) hasCompleteZeroBuyer = true;
  }
  if (hasCompleteZeroBuyer) return 0;
  if (Number.isSafeInteger(state.observedBuyCost) && state.observedBuyCost >= 0) return state.observedBuyCost;
  return Infinity;
}

module.exports = { buyCost, turnStartDiscount };
