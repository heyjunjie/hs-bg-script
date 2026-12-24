'use strict';

function currentElementalAnchor(state, owner) {
  const x = state.elementalTurnProgress, ledger = state.parser?.lifeResourceLedger?.();
  return x && x.gameId === state.gameId && x.turn === state.turn && x.owner === owner
    && ledger && x.streamId === ledger.streamId && x.epoch === ledger.epoch && !ledger.lost ? x : null;
}

function readPirateTurnPurchases(state, owner) {
  const anchor = currentElementalAnchor(state, owner), x = state.pirateTurnPurchases;
  const active = anchor && x && !x.unknown
    && ['gameId', 'turn', 'owner', 'streamId', 'epoch', 'anchorLine'].every(k => x[k] === anchor[k]) ? x : null;
  return active && !state.parser.lifeResourceLedger().frames.some(f => f.pirateTurnBuy) ? active.count : null;
}

module.exports = { currentElementalAnchor, readPirateTurnPurchases };
