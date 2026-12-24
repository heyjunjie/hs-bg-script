'use strict';

const { records } = require('./card-catalog.json');

const products = {
  BG31_326: 'BG31_893',
  BG33_337: 'BG33_899',
  BG28_592: 'BG25_309t',
  BG34_Giant_067: 'BGS_115t',
  BG34_PreMadeChamp_032: 'BG31_819',
  BG34_PreMadeChamp_047: 'BG28_601',
  BG35_433: 'BG20_GEM_Reborn',
  BG36_115: 'BG36_301t',
};
const spellChoices = {
  BG28_595: { count: 2 },
  BG31_178: { count: 1 },
  BG36_764: { count: 2, printedCost: 1 },
};
const timedPools = {
  BG26_529: { cardType: 'MINION', race: 'DRAGON' },
  BG30_160: { cardType: 'MINION', race: 'ELEMENTAL' },
  BG31_329: { keyword: 'CHOOSE_ONE' },
};
const receiver = { owner: 'self', zone: 'HAND', selector: 'current-hand-capacity' };
const sdk = 'shared-end-turn/fixed-sdk-hand-arrival';
const trigger = 'owner-turn-end';
const draw = (count, fields) => ({
  operation: 'generate-card', count, ...fields, destination: 'HAND', capacity: 'current-hand-limit',
});

function endTurnResourceRule(printed, identity) {
  if (printed.type !== 'MINION' || printed.set !== 'BATTLEGROUNDS') return null;
  const id = identity?.cardId, base = id?.replace(/_G$/, ''), fixed = records[id];
  if (!fixed || identity.dbfId !== fixed.identity.dbfId || printed.templateText !== fixed.printed.templateText ||
      !fixed.printed.scriptSlots.every((n, i) => printed.scriptSlots?.[i] === n)) return null;
  const copies = fixed.identity.form === 'golden' ? 2 : 1;
  const handRule = (effects, { unknown = [], counter = null, random = false } = {}) => ({
    triggers: [{ event: trigger, owner: 'self', sourceZone: 'BOARD', cadence: counter ? 'periodic' : 'each-turn' }],
    targets: receiver, duration: 'immediate', random,
    effects: effects.map((effect, sequence) => ({ trigger, sequence, implementation: sdk, targets: receiver, ...effect })),
    ...(counter ? { counter } : {}),
    executionStatus: 'automatic-on-active-owner-end-turn',
    receiptStatus: 'actual-source-linked-arrival-or-capacity-result',
    semanticUnresolved: unknown,
    observationRequired: ['current-source-and-repeat-entitlement', 'actual-hand-capacity-and-arrival'],
  });
  if (products[base]) {
    const cardId = products[base];
    return handRule([draw(copies, { cardId, cardType: records[cardId].printed.type })]);
  }
  if (spellChoices[base]) {
    const { count, printedCost } = spellChoices[base];
    return handRule([draw(count * copies, {
      pool: { cardType: 'BATTLEGROUND_SPELL', ...(printedCost ? { printedCost } : {}) },
      identityFrom: 'actual-eligible-generation', random: true,
    })], { random: true });
  }
  if (base === 'BG34_Giant_603') return handRule([draw({
    slot: 1, value: null, basis: 'current-script-slot', printedDefault: fixed.printed.scriptSlots[0],
  }, {
    pool: { cardType: 'BATTLEGROUND_SPELL', requiresMinionStatEffect: true },
    identityFrom: 'actual-eligible-generation', random: true,
  })], { random: true });
  if (base === 'BG35_123') {
    return handRule([{ ...draw(copies, {
      identityFrom: 'last-owner-tavern-spell-cast', requiresKnownLastCast: true, noCastResult: 'none',
    }), operation: 'copy-card-into-hand' }]);
  }
  if (base === 'BG35_142') {
    const parents = ['BG35_140', 'BG35_141'];
    return copies === 2 ? handRule(parents.map(cardId => draw(1, { cardId })))
      : handRule([draw(1, { pool: { cardIds: parents }, random: true })], { random: true });
  }
  if (base === 'BG34_PreMadeChamp_038') {
    const variants = ['BG34_170t2', 'BG34_170t3', 'BG34_170t'];
    return handRule([draw(variants.length * copies, {
      cardsInArrivalOrder: Array.from({ length: copies }, () => variants).flat(),
      batches: copies,
    })], { unknown: ['live-explicit-variant-order-and-partial-batches-unobserved'] });
  }
  if (base === 'BG31_171') {
    const amount = { slot: 2, basis: 'current-script-slot', value: null };
    return handRule([draw(2, { cardId: 'BG31_171t', initialStats: { attack: amount, health: amount } }), {
      operation: 'improve-effect-parameter', slot: 2,
    }], { unknown: ['next-satellite-quality-step-unobserved'] });
  }
  if (base === 'BG26_531') {
    return handRule([{
      operation: 'play-blood-gems', countPerRecipient: 2 * copies, consumesHandCards: false,
      targets: { owner: 'self', zone: 'BOARD', selector: 'source' },
    }, draw(2 * copies, { cardId: 'BG20_GEM' })], { unknown: ['live-self-cast-and-hand-generation-order-unobserved'] });
  }
  const pool = timedPools[base];
  if (!pool) return null;
  const { getProgressBinding } = require('../brain/card-taxonomy');
  const progress = getProgressBinding(id, { cardId: id });
  const timed = progress?.payout?.phase === 'turn-end' && progress.payout.kind === 'random-hand-card' ? progress : null;
  if (!timed) return null;
  return handRule([draw(timed.payout.count, {
    pool, random: true, requiresCountdownDue: true,
  })], {
    random: true, counter: {
      cadence: timed.cadenceTurns, slot: timed.currentSlot,
      remaining: { slot: timed.currentSlot, value: null, basis: 'current-script-slot' },
      advancesOn: trigger, decrement: 1, payoutWhen: 'remaining-at-most-one', advanceOncePerOwnerTurn: true,
    },
    unknown: ['post-payout-countdown-reset-and-current-pool-unobserved'],
  });
}

module.exports = { endTurnResourceRule };
