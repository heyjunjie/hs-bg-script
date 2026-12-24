'use strict';

const current = require('./current-visible-state');

function captureIdentityFrames(state, bodies, ledger = state.parser?.lifeResourceLedger?.()) {
  if (!ledger) return null;
  return {
    watermark: { ...ledger.watermark(), frameSequence: ledger.frameSequence },
    entityIds: [...state.entities.keys()],
    context: { gameId: state.gameId, turn: state.turn, playerId: state.humanPlayer?.()?.playerId },
    lost: ledger.lost,
    frames: structuredClone(ledger.identityFrames),
    open: ledger.frames.map(f => ({
      frameId: f.frameId, type: f.type, entityId: f.entityId,
      cardId: f.cardId, owner: f.owner, targetId: f.targetId, channel: f.channel,
    })),
    bodies: bodies.map(row => {
      const e = state.entities.get(row.id);
      return {
        ...row,
        created: structuredClone(e?.tagSnapshot ?? null),
        birth: structuredClone(e?.publicBirthObservation ?? null),
        transitions: structuredClone(e?.zoneTransitions ?? []),
        creationIdentity: {
          creator: e?.tags?.CREATOR ?? null, copiedFrom: e?.tags?.COPIED_FROM_ENTITY_ID ?? null,
          creatorCurrent: current.currentTag(e, 'CREATOR'), copiedFromCurrent: current.currentTag(e, 'COPIED_FROM_ENTITY_ID'),
        },
      };
    }),
  };
}

module.exports = { captureIdentityFrames };
