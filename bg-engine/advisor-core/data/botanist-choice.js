'use strict';

const { SEASON_15_BUILD, isSeason15Build, seasonCardData } = require('./season-card-data');
const { read } = require('./current-script-slots');
const forms = new Map([['BG32_237', 1], ['BG32_237_G', 2]]);

function isCurrent(context, cardId) {
  return forms.has(cardId) && context?.mode === 'solo'
    && isSeason15Build(context.clientBuild ?? context.game?.clientBuild);
}

function definition(cardId) {
  return seasonCardData(SEASON_15_BUILD).card(cardId);
}

function matches(card, expected) {
  return card?.id === expected.id && card.dbfId === expected.dbfId && card.type === expected.type
    && card.set === expected.set && card.text === expected.text && card.scriptNums?.[0] === expected.scriptNums[0];
}

function printedAmount(context, cardId) {
  return isCurrent(context, cardId) ? definition(cardId).scriptNums[0] : forms.get(cardId);
}

function projectedAmount(context, entity) {
  const printed = printedAmount(context, entity.cardId);
  if (!isCurrent(context, entity.cardId)) return printed;
  const { value } = read(entity, 1);
  return value === printed ? value : null;
}

module.exports = { build: SEASON_15_BUILD, isForm: cardId => forms.has(cardId), isCurrent, definition, matches, printedAmount, projectedAmount };
