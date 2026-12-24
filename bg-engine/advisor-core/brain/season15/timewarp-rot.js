'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const slots = require('../../data/current-script-slots');
const { CARD_ID: OOZE } = require('./growing-ooze');

const ids = new Set(['BG37_Giant_524', 'BG37_Giant_524_G']);
const id = row => row.id ?? row.entityId;
const remainingTag = 'TAG_SCRIPT_DATA_NUM_1';

function inspect(entity, owner, cardFor) {
  const cardId = entity?.cardId;
  if (!ids.has(cardId)) return null;
  const card = cardFor(cardId), fixed = seasonCardData(SEASON_15_BUILD).card(cardId);
  const remainingBefore = slots.read(entity, 1).value, threshold = slots.read(entity, 2).value;
  if (card?.clientBuild !== SEASON_15_BUILD || card.dbfId !== fixed.dbfId || card.text !== fixed.text
    || !current.visible(entity, { types: ['MINION'], zones: ['PLAY'] }) || entity.tags.CONTROLLER !== owner
    || entity.tags.SILENCED || entity.tags.DORMANT || remainingBefore === null
    || threshold !== fixed.scriptNums[1] || remainingBefore > threshold) return null;
  return { family: 'board-cast-resource', entityId: id(entity), cardId, owner, remainingBefore, threshold, text: fixed.text };
}

function ownCast(state, spell, targetId, entity, cardFor) {
  return state.mode === 'solo' && (state.clientBuild ?? state.game?.clientBuild) === SEASON_15_BUILD
    && targetId === id(entity) && !spell?.projectionOnly && spell?.tags?.CONTROLLER === state.playerId
    && state.hand.some(card => id(card) === id(spell) && card.cardId === spell.cardId)
    && require('../spell-trigger-source').spellTriggerSource(spell, cardFor, SEASON_15_BUILD) !== 'unknown';
}

function payout(state, source) {
  const native = require('../sdk-end-turn').sdk(state);
  // The live client exposes the remaining charges in slot 1. The pinned SDK
  // consumes slot 2, so translate only the detached callback actor.
  const actor = { cardId: source.cardId, entityId: source.entityId, scriptDataNum2: source.remainingBefore };
  const hero = {}, requests = [], add = native.handInventory.addCardsInHand;
  try {
    native.handInventory.addCardsInHand = (_hero, _board, cardIds) => requests.push(...cardIds);
    native.mappings[source.cardId].afterTavernSpellCast(actor, { source: hero, hero, target: actor, board: [actor] });
  } finally {
    native.handInventory.addCardsInHand = add;
  }
  return { remainingAfter: actor.scriptDataNum2, requested: requests.length };
}

function prepareNextRecruit(ctx, cardFor) {
  if (ctx.mode !== 'solo' || (ctx.clientBuild ?? ctx.game?.clientBuild) !== SEASON_15_BUILD) return ctx;
  return { ...ctx, board: ctx.board.map(entity => {
    const source = inspect(entity, ctx.playerId, cardFor);
    if (!source || source.remainingBefore === source.threshold) return entity;
    const tags = { ...entity.tags, [remainingTag]: source.threshold };
    if (tags.CARDTEXT != null) tags.CARDTEXT = source.text;
    return { ...entity, scriptDataNum1: source.threshold, tags,
      ...(entity.cardText != null ? { cardText: source.text } : {}) };
  }) };
}

function capture(state, rows) {
  const ledger = state.parser?.lifeResourceLedger?.(), playerId = state.humanPlayer?.()?.playerId;
  if (!ledger || !rows.some(row => ids.has(row.cardId) && row.tags.CONTROLLER === playerId && row.tags.ZONE === 'PLAY')) return null;
  return { streamId: ledger.streamId, epoch: ledger.epoch, lost: ledger.lost,
    gameId: state.gameId, turn: state.turn, playerId };
}

function arrivalProof(action, source, p, q) {
  const a = p?.rot, b = q?.rot;
  if (action.target !== source.sourceEntityId || !a || !b || a.lost || b.lost || a.streamId !== b.streamId || a.epoch !== b.epoch
    || a.playerId !== source.owner || b.playerId !== source.owner || a.gameId !== b.gameId || a.turn !== b.turn) return null;
  const dbfId = seasonCardData(SEASON_15_BUILD).card(source.sourceCardId).dbfId;
  return row => row.zoneTransitions?.some(move => move.to === 'HAND' && move.channel === 'PowerTaskList'
    && move.line <= q.watermark && (row.tags.CREATOR_DBID == null || row.tags.CREATOR_DBID === dbfId)
    && move.causes?.some(cause => cause.channel === 'PowerTaskList' && ['PLAY', 'POWER'].includes(cause.type)
      && cause.entityId === action.entityId && cause.cardId === action.cardId && cause.owner === source.owner
      && cause.targetId === source.sourceEntityId && cause.line > p.watermark && cause.line <= move.line));
}

module.exports = { ids, OOZE, inspect, ownCast, payout, prepareNextRecruit, capture, arrivalProof };
