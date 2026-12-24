'use strict';

const id = e => e?.id ?? e?.entityId;
const handRow = e => ({
  id: id(e), cardId: e.cardId, cardType: e.tags?.CARDTYPE,
  controller: e.tags?.CONTROLLER, zone: e.tags?.ZONE,
});

function capturePaidUse(state, action) {
  const ledger = state.parser?.lifeResourceLedger?.();
  return ledger ? {
    mark: ledger.watermark(), lost: ledger.lost, playerEntityId: state.humanPlayer?.()?.entityId,
    payments: structuredClone(ledger.events.filter(e => e.tag === 'RESOURCES_USED'
      && e.causes?.some(f => f.entityId === action.entityId && f.cardId === action.cardId))),
    openFrameIds: ledger.frames.map(f => f.frameId),
  } : null;
}

function captureArrivalInventory(state, rows = [...state.entities.values()]) {
  const owner = state.humanPlayer?.()?.playerId;
  return {
    watermark: state.parser?.lineNumber ?? null, existingIds: rows.map(id),
    handMax: state.entities.get(state.humanPlayer?.()?.entityId)?.tags.MAXHANDSIZE ?? state.snapshot?.()?.capacityRules?.handMax ?? null,
    hand: rows.filter(e => e.tags.CONTROLLER === owner && e.tags.ZONE === 'HAND').map(e => structuredClone(e)),
  };
}

module.exports = { handRow, capturePaidUse, captureArrivalInventory };
