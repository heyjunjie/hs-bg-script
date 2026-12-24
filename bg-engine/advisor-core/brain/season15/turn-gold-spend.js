'use strict';

const { currentCounter } = require('../../data/current-counter');
const FIELD = 'GoldSpentThisTurn';
const COUNTER = 'NUM_RESOURCES_SPENT_THIS_GAME';
const integer = value => Number.isSafeInteger(value) && value >= 0;

function appliedTotal(state, entityId) {
  const player = state.entities.get(entityId);
  const source = player?.tagSources?.[COUNTER] ?? player?.tagSources?.[418];
  const total = currentCounter(player, COUNTER);
  return source?.channel === 'PowerTaskList' && integer(total) ? total : null;
}

function onTurn(state, { entity, tag, value, prev }) {
  const parser = state.parser, source = parser.appliedSource;
  if (tag !== 'TURN' || entity.id !== parser.gameEntityId || source?.channel !== 'PowerTaskList'
      || parser.gameType !== 'GT_BATTLEGROUNDS' || value === prev) return;
  state.turnGoldSpend = null;
  if (!integer(value) || value % 2 !== 1 || !integer(prev) || prev >= value) return;
  const player = state.humanPlayer();
  if (!player) return;
  const total = appliedTotal(state, player.entityId);
  if (total === null) return;
  const ledger = parser.lifeResourceLedger();
  state.turnGoldSpend = { turn: value, gameId: state.gameId, owner: player.playerId,
    playerEntityId: player.entityId, total, streamId: ledger.streamId, epoch: ledger.epoch };
}

function read(state, owner) {
  const anchor = state.turnGoldSpend;
  if (!anchor || state.phase !== 'recruit' || anchor.owner !== owner
      || state.turn !== anchor.turn || state.gameId !== anchor.gameId) return null;
  const ledger = state.parser.lifeResourceLedger();
  if (ledger.lost || ledger.streamId !== anchor.streamId || ledger.epoch !== anchor.epoch
      || state.humanPlayer()?.entityId !== anchor.playerEntityId) return null;
  const total = appliedTotal(state, anchor.playerEntityId);
  return total !== null && total >= anchor.total ? total - anchor.total : null;
}

function project(before, draft, cost) {
  const spent = require('../global-info-state').select(before)?.[FIELD];
  if (integer(spent) && integer(cost) && cost > 0)
    draft.globalInfo = { ...draft.globalInfo, [FIELD]: spent + cost };
}

module.exports = { FIELD, onTurn, read, project };
