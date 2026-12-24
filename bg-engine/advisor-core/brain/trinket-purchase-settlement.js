'use strict';

const { records } = require('../data/card-catalog.json');
const current = require('../data/current-visible-state');
const { trinketCost } = require('./offered-power-state');
const { heroTrinketSource, heroTrinketDefinition } = require('../data/season15-hero-trinkets');
const slots = new Map([['BG30_Trinket_1st', 11], ['BG30_Trinket_2nd', 12]]);

function capture(state, choice, selectedIds) {
  const heroSource = heroTrinketSource(state.parser.clientBuild,state.parser.gameType,choice.source);
  const school = heroSource?.school ?? slots.get(choice.source);
  if (!school || selectedIds.length !== 1) return null;
  const player = state.humanPlayer();
  const slot = state.entities.get(choice.sourceEntityId);
  const offer = state.entities.get(selectedIds[0]);
  const printed = heroSource ? heroTrinketDefinition(choice.source,offer?.cardId) : records[offer?.cardId]?.printed;
  if (choice.playerId !== player?.playerId || slot?.cardId !== choice.source || slot.tags.CONTROLLER !== player.playerId
      || slot.tags.ZONE !== 'PLAY' || offer?.tags.CONTROLLER !== player.playerId || offer.tags.ZONE !== 'SETASIDE'
      || printed?.type !== 'BATTLEGROUND_TRINKET' || printed.set !== 'BATTLEGROUNDS' || printed.rawTags.SPELL_SCHOOL !== school)
    return null;
  const line = state.parser.lineNumber;
  const quote = trinketCost(offer, { gameId: state.gameId, turn: state.turn, playerId: player.playerId,
    pendingChoice: choice, observationWatermark: line }, {
    id: offer.cardId, type: 'Battleground_trinket', set: 'Battlegrounds', cost: printed.cost,
  });
  return { line, selectedEntityId: offer.id, selectedCardId: offer.cardId, playerEntityId: player.entityId,
    quote: quote?.value ?? null, quoteBasis: quote?.basis ?? 'unobserved', watermark: state.parser.lifeResourceLedger().watermark() };
}

function payment(ledger, input, taskList, equippedLine) {
  const quote = { quote: input.quote, quoteBasis: input.quoteBasis };
  const window = ledger.since(input.watermark);
  if (!window.known || !ledger.taskBelongsTo(taskList, taskList)) return { ...quote, status: 'unobserved', paid: null };
  const balances = window.events.filter(event => event.entityId === input.playerEntityId && event.channel === 'PowerTaskList'
    && event.line > input.line && event.line < equippedLine && event.actionId == null
    && ledger.taskBelongsTo(taskList, event.taskListId)
    && ['RESOURCES_USED', 'TEMP_RESOURCES'].includes(event.tag));
  const charges = balances.filter(event => event.tag === 'RESOURCES_USED' ? event.value > event.prev : event.value < event.prev);
  if (balances.some(event => !Number.isSafeInteger(event.prev) || !Number.isSafeInteger(event.value)) || !charges.length && input.quote !== 0)
    return { ...quote, status: 'unobserved', paid: null };
  const paid = charges.reduce((total, event) => total + Math.abs(event.value - event.prev), 0);
  return { ...quote, status: input.quote == null ? 'observed-payment' : paid === input.quote ? 'confirmed' : 'mismatch',
    paid, chargeLines: charges.map(event => event.line) };
}

function receipt(state, choice) {
  const input = choice.trinketPurchaseInput;
  if (!input || choice.gameId !== state.gameId || choice.turn !== state.turn) return null;
  const result = choice.authoritativeResult;
  const observed = { schema: 'trinket-purchase-settlement/v1', choiceId: choice.id, sourceCardId: choice.source,
    sourceEntityId: choice.sourceEntityId, selectedEntityId: input.selectedEntityId, selectedCardId: input.selectedCardId,
    equipmentConfirmed: false, payment: { status: 'unobserved', quote: input.quote, quoteBasis: input.quoteBasis, paid: null } };
  if (choice.offerConflict || choice.clientConflict || choice.resultConflict
      || choice.clientSent?.selectedEntities?.[0] !== input.selectedEntityId) return null;
  if (!result) return { ...observed, status: 'awaiting-selection' };
  const selected = result.selectedReferences?.[0];
  if (!result.authoritative || result.count !== 1 || result.selectedEntities[0] !== input.selectedEntityId
      || selected?.cardId !== input.selectedCardId || result.sourceEntityId !== choice.sourceEntityId) return null;
  const slot = state.entities.get(choice.sourceEntityId);
  if (slot?.cardId !== input.selectedCardId || slot.tags.CONTROLLER !== choice.playerId || slot.tags.BACON_TRINKET !== 1
      || !current.visible(slot, { types: ['BATTLEGROUND_TRINKET'], zones: ['PLAY'] }))
    return { ...observed, status: 'selection-observed' };
  const change = slot.tagSources?.ZONE?.identityContinuity?.find(event => event.from === choice.source && event.to === slot.cardId
    && event.channel === 'PowerTaskList' && event.line > input.line && event.line === slot.tagSnapshot.line);
  if (!change) return { ...observed, status: 'selection-observed' };
  return { ...observed, status: 'equipped', equipmentConfirmed: true, equippedEntityId: slot.id, equippedLine: change.line,
    payment: payment(state.parser.lifeResourceLedger(), input, result.taskList, change.line) };
}

module.exports = { capture, receipt };
