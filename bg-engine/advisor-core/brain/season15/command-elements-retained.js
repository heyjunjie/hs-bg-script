'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { projectedEntityId, isGeneratedProjection } = require('../planning-state');
const { primaryDefinitionMatches } = require('../tavern-spell-primary');

const CARD_ID = 'BG37_894';
// The SDK requests Earth, Fire, Air, Water. Four local 37.2 client casts
// instead showed Water, Air, Earth, Fire in the actual hand slots.
const clientOrder = ['BG37_890', 'BG37_893', 'BG37_891', 'BG37_892'];
const knownRequests = new WeakMap();
const id = card => card?.id ?? card?.entityId;
const unavailable = reason => ({ status: 'observation-boundary', reason });

function nativeRequests(context) {
  const native = require('../sdk-end-turn').sdk(context);
  const cached = knownRequests.get(native);
  if (cached) return cached;
  const requests = [], add = native.handInventory.addCardsInHand;
  try {
    native.handInventory.addCardsInHand = (_hero, _board, cards) => requests.push(...cards);
    native.mappings[CARD_ID].castTavernSpell(CARD_ID, { hero: {}, board: [] });
  } finally {
    native.handInventory.addCardsInHand = add;
  }
  if (requests.length !== clientOrder.length || !clientOrder.every(cardId => requests.includes(cardId))) return null;
  knownRequests.set(native, requests);
  return requests;
}

function project(context, source, cards, { reservedSlots = 0 } = {}) {
  const build = context.clientBuild ?? context.game?.clientBuild;
  if (context.mode !== 'solo' || build !== SEASON_15_BUILD) return unavailable('command-elements-outside-fixed-season');
  const fixed = seasonCardData(build).card(CARD_ID), spell = cards.getCard(CARD_ID, false);
  const input = context.hand.find(card => id(card) === id(source) && card.cardId === CARD_ID);
  if (spell?.dbfId !== fixed.dbfId || spell.text !== fixed.text || source?.cardId !== CARD_ID
    || !isGeneratedProjection(input) || input.tags.CONTROLLER !== context.playerId || input.tags.ZONE !== 'HAND')
    return unavailable('command-elements-projected-source-unbound');
  const handMax = context.handMax;
  if (!Number.isSafeInteger(handMax) || !Number.isSafeInteger(reservedSlots) || reservedSlots < 0
    || handMax < context.hand.length + reservedSlots) return unavailable('command-elements-hand-capacity-unbound');
  const definitions = clientOrder.map(cardId => cards.getCard(cardId, false));
  if (definitions.some((card, index) => !primaryDefinitionMatches(clientOrder[index], card)) || !nativeRequests(context))
    return unavailable('command-elements-printed-invocations-unbound');

  const hand = context.hand.filter(card => id(card) !== id(input));
  const freeSlots = handMax - hand.length - reservedSlots;
  const generated = definitions.slice(0, freeSlots).map((card, index) => {
    const [attack, health] = card.scriptNums;
    return { id: projectedEntityId(context, `command-elements:${id(input)}:${index}`), cardId: card.id,
      generated: true, projectionOnly: true, sourceEntityId: id(input), sourceCardId: CARD_ID,
      printedSpell: { tavernBuyCost: card.cost, slots: [attack, health] },
      tags: { CONTROLLER: context.playerId, ZONE: 'HAND', ZONE_POSITION: hand.length + index + 1,
        CARDTYPE: 'BATTLEGROUND_SPELL', SPELL_SCHOOL: 9, COST: 0,
        TAG_SCRIPT_DATA_NUM_1: attack, TAG_SCRIPT_DATA_NUM_2: health } };
  });
  const requested = definitions.length, arrivals = generated.length, burned = requested - arrivals;
  return { status: 'modeled', nextState: { ...context, hand: [...hand.map((card, index) => ({ ...card,
      tags: { ...card.tags, ZONE_POSITION: index + 1 } })), ...generated] },
    generated, requested, arrivals, burned,
    boundaries: ['command-elements-current-arrival-and-callbacks-unobserved',
      ...(burned ? ['command-elements-overflow-identity-inferred'] : [])],
    actualGainConfirmed: false, executionAuthority: false };
}

module.exports = { CARD_ID, project };
