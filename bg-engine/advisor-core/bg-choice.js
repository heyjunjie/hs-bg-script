'use strict';

// Read BgState's normalized server offer, not the parser's transient object.
// Keep the offered identity even after the selected entity moves/transforms.
function captureChoiceOffer(state, cardFor, choice = state.pendingChoice) {
  if (!choice) return null;
  return {
    id: choice.id,
    gameId: choice.gameId,
    turn: choice.turn,
    phase: choice.phase,
    sourceEntityId: choice.sourceEntityId,
    source: choice.source,
    complete: choice.choicesComplete === true,
    countMin: choice.countMin,
    countMax: choice.countMax,
    playerId: choice.playerId,
    sourcePlayerId: choice.sourcePlayerId,
    conflict: !!(choice.offerConflict || choice.clientConflict || choice.resultConflict),
    entities: (choice.entityIds || []).map((id, index) => {
      const entity = state.entities.get(id);
      const cardId = choice.cardIds?.[index] ?? choice.entityRefs?.[index]?.cardId ?? entity?.cardId;
      const card = typeof cardFor === 'function' ? cardFor(cardId) : null;
      return { id, cardId, cardType: card?.type ?? null, set: card?.set ?? null };
    }),
  };
}

// An observed owned choice may precede MAIN_ACTION. This is a choice scope,
// not a phase override or permission to perform ordinary recruit actions.
function ownedRecruitChoiceScope(state, choice, { maxSelections = 1, allowOpening = false } = {}) {
  const owner = state.humanPlayer?.()?.playerId;
  const opening = allowOpening && state.phase === 'heroSelect' && state.turn <= 1 && choice?.phase === 'awaitingChoice';
  if (!choice || choice.type !== 'GENERAL' || typeof state.gameId !== 'string' || !state.gameId || choice.gameId !== state.gameId || choice.turn !== state.turn
    || !Number.isSafeInteger(state.turn) || state.turn < 0 || !Number.isSafeInteger(choice.id) || choice.id <= 0
    || !Number.isSafeInteger(choice.sourceEntityId) || choice.sourceEntityId <= 0 || typeof choice.source !== 'string' || !choice.source
    || !Array.isArray(choice.entityIds) || choice.entityIds.length < 1
    || choice.playerId !== owner || !Number.isSafeInteger(owner) || owner <= 0
    || choice.sourcePlayerId != null && choice.sourcePlayerId !== owner || !choice.choicesComplete
    || !Number.isInteger(choice.countMin) || !Number.isInteger(choice.countMax)
    || choice.countMin < 1 || choice.countMax < choice.countMin || choice.countMax > maxSelections
    || choice.offerConflict || choice.clientConflict || choice.resultConflict
    || !['recruit', 'awaitingChoice'].includes(choice.phase)
    || !(opening || state.phase === 'recruit' || state.phase === 'combat' && state.turn % 2 === 1 && choice.phase === 'awaitingChoice')) return null;
  return {
    scope: 'owned-recruit-choice/v1',
    gameId: state.gameId,
    turn: state.turn,
    playerId: owner,
    choiceId: choice.id,
    sourceEntityId: choice.sourceEntityId,
    sourceCardId: choice.source,
    basis: choice.phase === 'awaitingChoice' ? 'observed-choice-before-main-action' : 'observed-recruit-choice',
  };
}

const idsOf = value => (Array.isArray(value) ? value : [])
  .map(x => Number.isSafeInteger(x) ? x : (x && (Number.isSafeInteger(x.id) ? x.id : x.entityId)))
  .filter(Number.isSafeInteger);

function authoritativeIds(result) {
  if (!result) return [];
  const direct = idsOf(result.selectedEntities);
  if (direct.length) return direct;
  const refs = idsOf(result.selectedReferences);
  if (refs.length) return refs;
  return idsOf(result.entities);
}

function selectionStages(history,sourceId,gameId,turn,controller) {
    const optionIds = idsOf(history.entityIds);
    const sentIds = idsOf(history.clientSent?.selectedEntities);
    const authIds = authoritativeIds(history.authoritativeResult);
    const scope = history.gameId === gameId
      && history.turn === turn
      && history.sourceEntityId === sourceId
      && history.playerId === controller;
    return {
      history, optionIds, sentIds, authIds, scope,
      offers: scope && history.choicesComplete === true && optionIds.length > 0,
      sent: scope && sentIds.length > 0 && history.clientSent?.id === history.id
        && sentIds.every(id => optionIds.includes(id)) && !history.clientConflict,
      authoritative: scope && history.authoritativeResult?.authoritative === true
        && history.authoritativeResult?.id === history.id
        && history.authoritativeResult?.sourceEntityId === sourceId
        && authIds.length > 0 && authIds.every(id => optionIds.includes(id))
        && sentIds.every(id => authIds.includes(id))
        && (Number.isSafeInteger(history.countMin) ? authIds.length >= history.countMin : false)
        && (Number.isSafeInteger(history.countMax) ? authIds.length <= history.countMax : false)
        && !history.resultConflict,
    };
}

module.exports = { captureChoiceOffer, ownedRecruitChoiceScope, authoritativeIds, selectionStages };
