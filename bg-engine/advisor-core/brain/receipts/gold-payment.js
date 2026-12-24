'use strict';

const integer = value => Number.isSafeInteger(value) && value >= 0;

function captureGoldPayment(state, action) {
  const player = state.humanPlayer();
  const actorId = action.kind === 'buy' ? action.buyerId : action.entityId;
  const actor = state.entities.get(actorId);
  const ledger = state.parser?.lifeResourceLedger?.();
  if (!ledger) return null;
  const events = ledger.events.filter(event => event.entityId === player?.entityId
    && event.channel === 'PowerTaskList' && ['RESOURCES_USED', 'TEMP_RESOURCES'].includes(event.tag)
    && event.causes?.at(-1)?.entityId === actorId);
  return { actorId, actorCardId: actor?.cardId, playerEntityId: player?.entityId,
    mark: ledger.watermark(), lost: ledger.lost, oldestSequence: ledger.events[0]?.sequence ?? null,
    events: structuredClone(events) };
}

function observedGoldPayment(before, after, expected) {
  if (!before?.actorCardId || !after || after.lost || before.mark.streamId !== after.mark.streamId
    || before.mark.epoch !== after.mark.epoch
    || after.oldestSequence != null && before.mark.sequence < after.oldestSequence - 1) return null;
  const matches = frame => frame?.entityId === before.actorId && frame.cardId === before.actorCardId
    && frame.owner === expected.context.playerId && frame.channel === 'PowerTaskList' && ['PLAY', 'POWER'].includes(frame.type);
  const charges = after.events.flatMap(event => {
    if (event.sequence <= before.mark.sequence || event.entityId !== before.playerEntityId
      || event.owner !== expected.context.playerId || event.gameTurn != null && event.gameTurn !== expected.context.turn
      || !matches(event.causes.at(-1)) || !integer(event.prev) || !integer(event.value)) return [];
    const root = event.causes.find(matches);
    const amount = event.tag === 'RESOURCES_USED' ? event.value - event.prev : event.prev - event.value;
    return amount > 0 ? [{ amount, frameId: root.frameId, tag: event.tag }] : [];
  });
  const gold = charges.filter(charge => charge.tag === 'RESOURCES_USED').reduce((total, charge) => total + charge.amount, 0);
  const temporaryGold = charges.filter(charge => charge.tag === 'TEMP_RESOURCES').reduce((total, charge) => total + charge.amount, 0);
  const frameId = charges[0]?.frameId;
  return gold + temporaryGold === expected.cost && charges.every(charge => charge.frameId === frameId)
    ? { currency: 'gold', paid: gold + temporaryGold, gold, temporaryGold, frameId } : null;
}

module.exports = { captureGoldPayment, observedGoldPayment };
