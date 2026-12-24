'use strict';

const { isDeepStrictEqual } = require('node:util');
const current = require('../data/current-visible-state');
const { currency } = require('./health-purchase');
const { captureGoldPayment, observedGoldPayment } = require('./spend-trinket-model');

const BUYER = 'TB_BaconShop_DragBuy_Spell';
const MINION_BUYER = 'TB_BaconShop_DragBuy';
const SPELL_TYPES = ['BATTLEGROUND_SPELL', 'SPELL'];
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;

function projectOwnedShopCard(entity, playerId) {
  return { ...entity, tags: { ...entity.tags, ZONE: 'HAND',
    ...(Number.isSafeInteger(playerId) ? { CONTROLLER: playerId } : {}),
    ...(entity.cardId === 'BG31_819' ? { COST: 0 } : {}) } };
}

function observedOfferCost(spell, shopOwner) {
  return shopOwner && spell?.tags.CONTROLLER === shopOwner && currency(spell) === 'gold'
    && current.visible(spell, { types: SPELL_TYPES, zones: ['PLAY'] }) && current.currentTag(spell, 'COST')
    && nonnegative(spell.tags.COST) ? spell.tags.COST : null;
}

function quote(state, action, { cardFor } = {}) {
  if (state.parser?.gameType !== 'GT_BATTLEGROUNDS' || state.phase !== 'recruit'
    || !state.parser.gameEntityId || typeof state.parser.lifeResourceLedger !== 'function') return null;
  const owner = state.humanPlayer()?.playerId, shopOwner = state.botPlayer()?.playerId;
  const project = id => {
    const raw = state.entities.get(id);
    return raw && (state.currentEntity?.(raw) ?? raw);
  };
  const offer = project(action.entityId), buyer = project(action.buyerId);
  if (!owner || !shopOwner || owner === shopOwner || offer?.cardId !== action.cardId
    || !buyer || buyer.tags.CONTROLLER !== owner
    || !current.visible(buyer, { types: ['MOVE_MINION_HOVER_TARGET'], zones: ['PLAY'] })
    || (buyer.tags[2442] > 0 && buyer.tags[2442] !== action.entityId)) return null;
  let cost;
  if (buyer.cardId === BUYER) {
    // A generic drag button can show a different cost than its selected spell.
    cost = observedOfferCost(offer, shopOwner);
  } else if (buyer.cardId === MINION_BUYER && offer?.tags.CONTROLLER === shopOwner
    && currency(offer) === 'gold' && current.visible(offer, { types: ['MINION'], zones: ['PLAY'] })) {
    cost = require('./shop-pricing').buyCost(state, action, { cardFor });
  }
  if (!nonnegative(cost)) return null;
  return { gameId: state.gameId, turn: state.turn, playerId: owner, shopOwner, cost,
    entityId: action.entityId, cardId: action.cardId, buyerId: action.buyerId };
}

function capture(state, action, context) {
  const payment = captureGoldPayment(state, action);
  const ledger = state.parser.lifeResourceLedger();
  const offer = state.entities.get(action.entityId);
  const minion = action.tavernMinionPurchaseExpected;
  const buyer = minion ? MINION_BUYER : BUYER;
  const matches = row => row.cardId === buyer && row.entityId === action.buyerId && row.targetId === action.entityId;
  const options = state.parser.options;
  return {
    quote: quote(state, action, context), payment,
    gameId: state.gameId, turn: state.turn, phase: state.phase, owner: state.humanPlayer()?.playerId,
    line: state.parser.lineNumber,
    optionsSeq: options?.seq,
    handOption: options?.list.some(row => row.type === 'POWER' && row.entityId === action.entityId),
    offer: offer && { cardId: offer.cardId, owner: offer.tags.CONTROLLER, zone: offer.tags.ZONE,
      type: offer.tags.CARDTYPE, arrivals: structuredClone(offer.zoneTransitions ?? []) },
    paidActions: ledger.actions.filter(matches),
    appliedPowers: ledger.identityFrames.filter(row => row.type === 'POWER' && matches(row)),
    openPowers: ledger.frames.flatMap((row, i, frames) =>
      row.type === 'POWER' && matches(row) ? [{ ...row, parents: frames.slice(0, i) }] : []),
  };
}

function verify(action, before, after) {
  const minion = action.tavernMinionPurchaseExpected;
  const expected = minion ?? action.tavernSpellPurchaseExpected;
  const buyer = minion ? MINION_BUYER : BUYER;
  const types = minion ? ['MINION'] : SPELL_TYPES;
  const a = before?.tavernSpellPurchase, b = after?.tavernSpellPurchase;
  if (!expected || !a?.payment || !b?.payment || !isDeepStrictEqual(a.quote, expected)
    || b.gameId !== expected.gameId || b.turn !== expected.turn || b.phase !== 'recruit'
    || b.owner !== expected.playerId || a.payment.lost || b.payment.lost
    || b.offer?.cardId !== expected.cardId || b.offer.owner !== expected.playerId
    || b.offer.zone !== 'HAND' || !types.includes(b.offer.type)) return false;
  const newRoots = b.paidActions.filter(row => row.completed && row.channel === 'PowerTaskList'
    && row.owner === expected.playerId && row.actionId > a.payment.mark.actionSequence);
  // The applied purchase may close while the enclosing PLAY is still open.
  // The next Options can arrive before the applied POWER closes. Use that
  // options boundary only after the paid card arrives.
  const useOpenPower = b.handOption && b.optionsSeq > a.optionsSeq;
  const powers = useOpenPower ? b.appliedPowers.concat(b.openPowers) : b.appliedPowers;
  const applied = newRoots.length ? [] : powers.filter(power => {
    const parent = power.parents.at(-1);
    return power.channel === 'PowerTaskList' && power.owner === expected.playerId
      && parent?.type === 'PLAY' && parent.channel === 'PowerTaskList'
      && parent.line > a.line && parent.entityId === expected.buyerId && parent.cardId === buyer
      && parent.targetId === expected.entityId && parent.owner === expected.playerId;
  });
  if (newRoots.length + applied.length !== 1) return false;
  const power = applied[0], root = newRoots[0] ?? power.parents.at(-1);
  const payment = observedGoldPayment(a.payment, b.payment, { cost: expected.cost,
    context: { turn: expected.turn, playerId: expected.playerId } });
  return !!payment && (expected.cost === 0 || payment.frameId === root.frameId)
    && b.offer.arrivals.some(move => move.cardId === expected.cardId && move.to === 'HAND'
      && move.channel === 'PowerTaskList' && move.line > a.line
      && move.causes?.some(cause => cause.frameId === root.frameId)
      && (!power || move.line > power.line && move.line <= (power.completedAtSource?.line ?? b.line)
        && move.causes.some(cause => cause.frameId === power.frameId)));
}
module.exports = { quote, capture, verify, projectOwnedShopCard, observedOfferCost };
