'use strict';

function stamp(ctx) {
  return typeof ctx?.gameId === 'string' && ctx.gameId && Number.isSafeInteger(ctx.turn) && ctx.turn >= 0
    && ctx.phase === 'recruit' && Number.isSafeInteger(ctx.playerId) && ctx.playerId > 0
    ? { gameId: ctx.gameId, turn: ctx.turn, phase: ctx.phase, playerId: ctx.playerId } : null;
}

function observedStamp(state) {
  return stamp({ gameId: state.gameId, turn: state.turn, phase: state.phase, playerId: state.humanPlayer?.()?.playerId });
}

// Passive source evidence also arrives during combat and before the next
// recruit phase opens. This carries observations, never recruit input authority.
function observedSourceStamp(state) {
  const playerId = state.humanPlayer?.()?.playerId;
  return typeof state.gameId === 'string' && state.gameId && Number.isSafeInteger(state.turn) && state.turn >= 0
    && ['recruit', 'combat'].includes(state.phase) && Number.isSafeInteger(playerId) && playerId > 0
    ? { gameId: state.gameId, turn: state.turn, phase: state.phase, playerId } : null;
}

module.exports = { stamp, observedStamp, observedSourceStamp };
