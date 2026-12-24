'use strict';

const { currentPair } = require('../data/history-self-scaling');

const fields = new Map([
  ['BG25_008', 'EternalKnightsDeadThisGame'],
  ['BG35_342', 'DeathrattlesTriggeredThisGame'],
  ['BG_TTN_401', 'AstralAutomatonsSummonedThisGame'],
]);
// The two Automaton definitions print these values directly, without script slots.
const printedPairs = { BG_TTN_401:[4,2], BG_TTN_401_G:[8,4] };
const family = cardId => cardId?.replace(/_G$/, '');
const supports = cardId => fields.has(family(cardId));
const known = value => Number.isSafeInteger(value) && value >= 0;

const deathGifts = new Map([
  ['BG36_MidGameEffect_000t29e',2], ['BG36_MidGameEffect_000t29te',1],
]);

function bind(entities, observedCounts = {}, cards) {
  return entities.flatMap(unit => {
    const { entityId, cardId } = unit;
    const cardFamily = family(cardId);
    const counter = fields.get(cardFamily);
    if (unit.silenced !== false || unit.dormant !== false) return [];
    const attached = [];
    for (const mark of unit.enchantments ?? []) {
      const amount = deathGifts.get(mark.cardId);
      if (!amount) continue;
      const key = 'DeathrattlesTriggeredThisGame';
      attached.push({ entityId, cardId, counter:key, pair:[amount,amount],
        before:mark.tagScriptDataNum2 === observedCounts[key] && known(mark.entityId) ? observedCounts[key] : null,
        attachment:{entityId:mark.entityId,cardId:mark.cardId,conditionalLifetime:'while-attached'} });
    }
    if (!counter) return attached;
    const pair = cardFamily === 'BG35_342' ? currentPair(unit, cards)
      : printedPairs[cardId] ?? cards.getCard(cardId, false).scriptNums.slice(0, 2);
    return [...attached, { entityId, cardId, counter, pair, before: observedCounts[counter] }];
  });
}

function observe(bindings, globals) {
  const gains = [], unpriced = new Set();
  for (const { entityId, cardId, counter, pair, before, attachment } of bindings) {
    const after = globals[counter];
    if (!known(before) || !known(after) || after < before) {
      unpriced.add(`combat-history-${counter}-unbound`);
      continue;
    }
    if (after === before) continue;
    if (!pair?.every(known)) {
      unpriced.add(`combat-history-${cardId}-stats-unbound`);
      continue;
    }
    gains.push({ entityId, cardId, sourceEntityId: attachment?.entityId ?? entityId, sourceCardId: attachment?.cardId ?? cardId,
      ...(attachment ? {providers:[attachment],mechanism:'death-embrace-global-history'} : {}),
      attack: pair[0] * (after - before), health: pair[1] * (after - before),
      history: { counter, before, after } });
  }
  return { gains, unpriced: [...unpriced] };
}

module.exports = { supports, bind, observe };
