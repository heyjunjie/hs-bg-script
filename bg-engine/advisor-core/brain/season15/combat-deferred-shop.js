'use strict';

const { SEASON_15_BUILD } = require('../../data/season-card-data');
const { KIND: RANDOM_SHOP_KIND } = require('../random-refresh-shop');
const refreshQuote = require('../refresh-quote');
const shopLedger = require('../shop-race-buff-ledger');
const demonBait = require('../demon-bait-growth');
const { nextRecruitBaseGold } = require('../economy-investment');

const FODDER_KIND = 'refresh-demon-fodder';
const RANDOM_EFFECT = 'refresh-random-shop-stats';
const kinds = new Map([
  ['BG36_730', FODDER_KIND], ['BG36_730_G', FODDER_KIND],
  ['BG34_856', RANDOM_EFFECT], ['BG34_856_G', RANDOM_EFFECT],
]);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const sourceKey = ({ sourceEntityId, sourceCardId }) => `${sourceEntityId}:${sourceCardId}`;
const scope = 'conditional-first-next-refresh';

function supports(input) {
  return input?.gameState?.battlegroundMode === 'solo' && input.gameState.clientBuild === SEASON_15_BUILD
    && input.playerBoard.board.some(unit => kinds.has(unit.cardId));
}

function quoteNextRefresh(ctx, cardFor) {
  const quote = refreshQuote.inspect({ ...ctx, cardFor, requireAppliedQuote:true });
  if (quote.status !== 'bound' || quote.currency !== 'gold') return null;
  const printed = cardFor(quote.cardId)?.cost;
  const budget = nextRecruitBaseGold(ctx);
  if (!integer(printed) || !integer(budget)) return null;
  // Expiring free credits and current discounts are not needed to afford this hypothetical use.
  const refreshCost = Math.max(printed, quote.goldCost);
  return budget >= refreshCost ? { buttonEntityId:quote.entityId, refreshCost, nextRecruitBaseGold:budget,
    remainingGold:budget-refreshCost, freshQuoteRequired:true } : null;
}

function demonHosts(input, cards) {
  const { engine } = require('../../engine/season15-runtime').season15Runtime();
  const { board, player } = input.playerBoard;
  const keywords = { DIVINE_SHIELD:'divineShield', WINDFURY:'windfury', REBORN:'reborn', TAUNT:'taunt',
    VENOMOUS:'venomous', POISONOUS:'poisonous' };
  return board.filter(unit => unit.dormant === false && unit.health > 0
    && engine.effectiveTribes.read(unit,player,input.gameState.anomalies??[],cards)?.some(race=>race===engine.Race.DEMON||race===engine.Race.ALL))
    .map(unit => ({ id:unit.entityId, cardId:unit.cardId, attack:unit.attack, health:unit.maxHealth,
      keywords:Object.fromEntries(Object.entries(keywords).map(([tag,key])=>[tag,unit[key]])) }));
}

function fodderQuote(ctx, cards, hosts, added, existingCombatStock, useValues) {
  const stock = ctx.demonBaitInventory;
  if (stock?.schema !== 'demon-bait-inventory/v1' || stock.owner !== ctx.playerId
    || stock.context?.gameId !== ctx.gameId || stock.context?.turn !== ctx.turn || !integer(stock.queue?.[0]))
    return { value:0, reason:'deferred-fodder-current-stock-unobserved' };
  if (!hosts.length) return { value:0, reason:'deferred-fodder-current-demon-unobserved' };
  const baseline = stock.queue[0] + existingCombatStock;
  const beforeCount = demonBait.firstRefreshFeedCount(ctx,baseline);
  const afterCount = demonBait.firstRefreshFeedCount(ctx,baseline+added);
  const use = count => {
    if (!useValues.has(count)) useValues.set(count,demonBait.option({ context:{playerId:ctx.playerId}, recipients:hosts,
      countLowerBound:count, attackLowerBound:2, healthLowerBound:2 },cards));
    return useValues.get(count);
  };
  const before = use(beforeCount), after = use(afterCount);
  if (!before || !after) return { value:0, reason:'deferred-fodder-current-demon-use-unobserved' };
  return { value:Math.max(0,after.value-before.value), beforeCount, afterCount, currentStock:stock.queue[0],
    existingCombatStock, recipientEntityIds:hosts.map(host=>host.id), laterRefreshesPriced:false };
}

function randomShopQuote(ctx, quote, additions) {
  const stock = ctx.shopRaceBuffs;
  if (stock?.schema !== 'shop-race-buffs/v1' || stock.gameId !== ctx.gameId || stock.playerId !== ctx.playerId || !Array.isArray(stock.entries))
    return { value:0, reason:'deferred-random-shop-current-stock-unobserved' };
  if (!Number.isFinite(ctx.health) || ctx.health <= 0) return { value:0, reason:'deferred-random-shop-current-health-unobserved' };
  if (!integer(ctx.buyCost) || ctx.buyCost===0 || quote.remainingGold < ctx.buyCost
    || !integer(ctx.handMax) || !Array.isArray(ctx.hand) || ctx.hand.length >= ctx.handMax)
    return { value:0, reason:'deferred-random-shop-follow-up-purchase-unbound' };
  const before = shopLedger.potential(stock,ctx).randomShop;
  const after = shopLedger.potential({ ...stock, entries:[...stock.entries,...additions] },ctx).randomShop;
  return { value:Math.max(0,after-before), activeShopValue:before, combinedShopValue:after,
    conditionalBuyCost:ctx.buyCost, recipients:'unobserved' };
}

function summarize(input, cards, samples, ctx) {
  const result = { scope, value:0, unpriced:[], opportunities:[], currentGoldGain:0, currentOwnedStatGain:0,
    actualGainConfirmed:false, nextRecruitObservationRequired:true };
  if (!supports(input) || !samples.length) return result;
  const unpriced = new Set(), providers = new Map(input.playerBoard.board.map(unit=>[unit.entityId,unit.cardId]));
  const cardFor = id => cards.getCard(id,false);
  const useValues = new Map();
  let quote, hosts;
  for (const [index,sample] of samples.entries()) {
    if (sample.nextRecruitPossible !== true) continue;
    const deferred = (sample.deferredRecruitEffects??[]).filter(row=>row.kind===FODDER_KIND||row.kind===RANDOM_EFFECT);
    if (!deferred.length) continue;
    quote ??= quoteNextRefresh(ctx??{},cardFor) ?? false;
    if (!quote) {
      unpriced.add('deferred-shop-next-refresh-payment-unbound');
      continue;
    }
    const legacyBait = (sample.baitStockIncrements??[]).filter(row=>row.status==='known'&&integer(row.delta?.[0]));
    const legacyShop = (sample.shopIncrements??[]).filter(row=>row.status!=='unmodeled'&&[row.attack,row.health].every(integer));
    const alreadyScored = new Set([...legacyBait,...legacyShop].map(sourceKey));
    const existingCombatStock = legacyBait.reduce((count,row)=>count+row.delta[0],0);
    const newFodder = [0,0,0], randomRows = new Map();
    for (const row of deferred) {
      if (providers.get(row.sourceEntityId)!==row.sourceCardId || kinds.get(row.sourceCardId)!==row.kind) {
        unpriced.add('deferred-shop-source-unbound');
        continue;
      }
      if (alreadyScored.has(sourceKey(row))) continue;
      const repeats = row.sourceCardId.endsWith('_G') ? 2 : 1;
      if (row.kind===FODDER_KIND) {
        if (row.status==='unmodeled'||row.cardId!=='BG35_150t'||row.perRefresh!==repeats||!integer(row.refreshes)
          ||row.refreshes!==cardFor(row.sourceCardId)?.scriptNums[0]) {
          unpriced.add(row.reason??'deferred-fodder-count-unbound');
          continue;
        }
        for (let slot=0;slot<row.refreshes;slot++) newFodder[slot]+=row.perRefresh;
      } else {
        if (row.status==='unmodeled'||row.repeats!==repeats||![row.attack,row.health].every(integer)) {
          unpriced.add(row.reason??'deferred-random-shop-amount-unbound');
          continue;
        }
        const key=`${sourceKey(row)}:${row.attack}:${row.health}`;
        const prior=randomRows.get(key);
        randomRows.set(key,{ sourceEntityId:row.sourceEntityId, cardId:row.sourceCardId, gameId:ctx.gameId, playerId:ctx.playerId,
          effectKind:RANDOM_SHOP_KIND, sourceKind:'deathrattle', status:'planned-cast', attack:row.attack, health:row.health,
          futureApplications:(prior?.futureApplications??0)+row.repeats });
      }
    }
    if (newFodder[0]) {
      hosts ??= demonHosts(input,cards);
      const payoff = fodderQuote(ctx,cards,hosts,newFodder[0],existingCombatStock,useValues);
      if (payoff.reason) unpriced.add(payoff.reason);
      if (newFodder.slice(1).some(Boolean)) unpriced.add('deferred-fodder-later-refreshes-unpriced');
      result.value+=payoff.value/samples.length;
      result.opportunities.push({sample:index,kind:FODDER_KIND,increment:newFodder,...quote,...payoff});
    }
    if (randomRows.size) {
      const additions=[...randomRows.values()],payoff=randomShopQuote(ctx,quote,additions);
      if (payoff.reason) unpriced.add(payoff.reason);
      unpriced.add('deferred-random-shop-later-refreshes-unpriced');
      result.value+=payoff.value/samples.length;
      result.opportunities.push({sample:index,kind:RANDOM_EFFECT,applications:additions,...quote,...payoff});
    }
  }
  result.unpriced=[...unpriced];
  return result;
}

module.exports = { supports, summarize };
