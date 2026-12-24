'use strict';

const { active } = require('../../data/observed-values');
const { read: effectiveRaces } = require('../../data/current-effective-races');
const { selectionQuote } = require('../health-purchase');
const { refreshHealthCheck } = require('../health-cost');
const { quoteCost } = require('../upgrade-refund');
const { observedMagneticHosts } = require('../magnetic-merge');
const { magneticDefinition } = require('../magnetic-effects');

const id = entity => entity.id ?? entity.entityId;
const asInput = (action, targets) => ({ kind: action.kind, entityId: action.entityId, cardId: action.cardId,
  ...(targets?.length ? { targetEntityIds: targets } : {}) });
const availableToPlay = entity => !entity.tags?.LITERALLY_UNPLAYABLE
  && (!entity.timewarpPurchaseLock || entity.timewarpPurchaseLock.playLocked === false);

function liveGuideInputs(ctx, cardFor) {
  const hand = new Map(ctx.hand.map(entity => [id(entity), entity]));
  const shop = new Map(ctx.shop.map(entity => [id(entity), entity]));
  const legal = ctx.legal ?? [];
  const board = ctx.board.filter(entity => active(entity));
  const plays = legal.filter(action => action.kind === 'play' && hand.has(action.entityId)
    && (!action.cardId || action.cardId === hand.get(action.entityId).cardId) && availableToPlay(hand.get(action.entityId)));
  let purchaseRows, paidRows, magneticRows, refreshQuote;
  const purchases = () => purchaseRows ??= legal.filter(action => action.kind === 'buy' && shop.has(action.entityId)).map(action => {
    const entity = shop.get(action.entityId);
    const quote = selectionQuote(entity, ctx, { cardFor, goldBudget: ctx.gold });
    if (quote.currency === 'gold' && ctx.state?.entities && ctx.brain?.buyCost) {
      const goldCost = ctx.brain.buyCost(ctx.state, action);
      return { action, quote: { ...quote, goldCost, allowed: Number.isSafeInteger(goldCost) && goldCost >= 0 && goldCost <= ctx.gold } };
    }
    return { action, quote };
  });
  const refresh = legal.find(action => action.kind === 'refresh' && action.entityId === ctx.refreshEntity?.id);
  const readRefresh = () => refresh ? refreshQuote ??= refreshHealthCheck({ ...ctx, cardFor, requireAppliedQuote: true }) : null;
  function paid() {
    if (paidRows) return paidRows;
    paidRows = purchases().filter(row => row.quote.allowed && row.quote.currency === 'gold' && row.quote.goldCost > 0)
      .map(row => ({ ...asInput(row.action), gold: row.quote.goldCost }));
    const quote = readRefresh();
    if (quote?.allowed && !quote.paid && quote.goldCost > 0) paidRows.push({ ...asInput(refresh), gold: quote.goldCost });
    const upgrade = legal.find(action => action.kind === 'techUp' && action.entityId === ctx.upgradeEntity?.id);
    const upgradeGold = upgrade && quoteCost(ctx, upgrade);
    if (Number.isSafeInteger(upgradeGold) && upgradeGold > 0 && upgradeGold <= ctx.gold)
      paidRows.push({ ...asInput(upgrade), gold: upgradeGold });
    return paidRows;
  }

  const canStand = ctx.board.length < ctx.boardMax;
  const ofRace = (entity, race) => effectiveRaces(entity, ctx, cardFor)?.races.some(type => type === race || type === 'ALL');
  const playable = (test, { minion = false } = {}) => plays.filter(action => {
    const entity = hand.get(action.entityId);
    return (!minion || (canStand && !action.magneticOnly && entity.tags.CARDTYPE === 'MINION')) && test(entity, action);
  }).map(action => asInput(action));
  const magnetic = () => magneticRows ??= plays.flatMap(action => {
    const entity = hand.get(action.entityId);
    if (!magneticDefinition(cardFor(entity.cardId))) return [];
    const hosts = observedMagneticHosts(board, ctx.playerId, { ctx, cardFor, sourceCardId: entity.cardId });
    const targets = hosts.map(id).filter(target => !action.targets?.length || action.targets.includes(target));
    return targets.length ? [asInput(action, targets)] : [];
  });
  const demons = () => playable((entity, action) => ofRace(entity, 'DEMON')
    && require('../weaver-play-growth').inspect(ctx, { action }, ctx.cards ?? ctx.brain?.cards).payment?.allowed === true, { minion: true });

  const lifeRefresh = () => {
    const quote = readRefresh();
    return quote?.allowed && quote.paid ? [asInput(refresh)] : [];
  };
  return { board, purchases, paid, playable, ofRace, magnetic, demons, lifeRefresh };
}

module.exports = { liveGuideInputs };
