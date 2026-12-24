'use strict';

const catalog = require('../data/card-catalog.json').records;
const amounts = { BG28_585: 4, BG28_585_G: 8 };
const id = entity => entity.id ?? entity.entityId;
const spellTypes = new Set(['SPELL', 'BATTLEGROUND_SPELL']);

const supports = entity => Object.hasOwn(amounts, entity?.cardId);
function amount(cardId, dbfId, type, text) {
  const reference = catalog[cardId];
  return amounts[cardId] && dbfId === reference.identity.dbfId
    && type === 'MINION' && text === reference.printed.templateText ? amounts[cardId] : null;
}

function boundSource(entity, ctx, cards) {
  const card = cards.getCard(entity?.cardId, false);
  return entity?.tags.CONTROLLER === ctx.playerId && entity.tags.ZONE === 'PLAY'
    && entity.tags.CARDTYPE === 'MINION' && !entity.tags.DORMANT && !entity.tags.SILENCED
    && card?.id === entity.cardId && card.set === 'Battlegrounds'
    ? amount(entity.cardId, card.dbfId, card.type?.toUpperCase(), card.text) : null;
}

function project(draft, source, { cards, random, forecastBudget }) {
  const active = draft.board.find(entity => id(entity) === id(source));
  if (!active || active.tags.DORMANT || active.tags.SILENCED)
    return { status: 'modeled', events: [] };
  const gold = boundSource(active, draft, cards);
  if (gold === null) return { status: 'observation-boundary', reason: 'opening-discard-source-unbound' };
  const hand = draft.hand.filter(entity => entity.tags?.CONTROLLER === draft.playerId
    && entity.tags.ZONE === 'HAND' && !entity.tags.CANT_DISCARD);
  if (hand.some(entity => entity.tags.CARDTYPE == null || entity.tags.CARDTYPE === 'INVALID'))
    return { status: 'observation-boundary', reason: 'opening-discard-hand-type-unobserved' };
  const spells = hand.filter(entity => spellTypes.has(entity.tags.CARDTYPE));
  let target;
  try {
    target = require('./sdk-end-turn').pickProjected(spells, random, { probabilityKnown: false });
  } catch (error) {
    if (!error.sdkBoundary) throw error;
    return { status: 'random-branch', choiceCount: error.choiceCount, probabilityKnown: false };
  }
  if (!target) return { status: 'modeled', events: [] };
  if (draft.trinkets.some(entity => entity.cardId === 'BG36_MagicItem_430' && !entity.tags.SILENCED))
    return { status: 'observation-boundary', reason: 'opening-discard-sludge-portrait-arrival-unbound' };

  const before = require('./state-semantics').makeSearchState(draft, { shareLiveObservations: true });
  draft.hand = draft.hand.filter(entity => id(entity) !== id(target))
    .map((entity, index) => ({ ...entity, tags: { ...entity.tags, ZONE_POSITION: index + 1 } }));
  const resolution = require('./resource-growth').applyResourceGrowth(before, draft, {
    simulationOnly: true,
    action: { kind: 'startTurnDiscard', entityId: id(source), cardId: source.cardId, target: id(target) },
    handEntity: id(target),
  }, { cards, projectedOrder: true, random, forecastBudget });
  if (resolution.status === 'random-branch') return resolution;
  if (resolution.status === 'observation-boundary' || resolution.reasons?.length)
    return { status: 'observation-boundary', reason: resolution.reasons?.[0] ?? resolution.reason };

  const event = { sourceEntityId: id(source), sourceCardId: source.cardId, targetId: id(target),
    discardedCardId: target.cardId, trigger: 'opening-discard-income', gold, actualGainConfirmed: false };
  draft.flags = { ...draft.flags, projectedOpeningDiscardIncome: [...draft.flags.projectedOpeningDiscardIncome || [], event] };
  return { status: 'modeled', events: [event, ...resolution.events] };
}

function observedDiscard(state, source) {
  const removals = [];
  for (const entity of state.entities.values()) {
    if (entity.tags.CONTROLLER !== source.owner || !spellTypes.has(entity.tags.CARDTYPE)) continue;
    const move = (entity.zoneTransitions || []).find(transition => transition.from === 'HAND'
      && ['GRAVEYARD', 'REMOVEDFROMGAME', 'SETASIDE'].includes(transition.to)
      && transition.channel === 'PowerTaskList' && transition.line > source.line
      && transition.causes?.at(-1)?.frameId === source.frameId);
    if (move) removals.push({ entityId: id(entity), cardId: move.cardId, line: move.line });
  }
  return removals.length === 1 ? { status: 'observed-source-hand-discard', ...removals[0] }
    : { status: 'source-hand-discard-unobserved' };
}

module.exports = { supports, amount, boundSource, project, observedDiscard };
