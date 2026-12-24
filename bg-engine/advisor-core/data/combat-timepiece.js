'use strict';

const current = require('./current-visible-state');
const catalog = require('./card-catalog.json').records;

const CTP_ID = 'BG30_MagicItem_995', CTP_MARK = 'BG30_MagicItem_995e',
  ctpHealthForAttack = attack => Math.ceil(attack / 2);

function ctpDefinition(card) {
  const fact = catalog[CTP_ID];
  return card?.id === CTP_ID && card.dbfId === fact.identity.dbfId && card.type === 'Battleground_trinket'
    && card.set === 'Battlegrounds' && card.text === fact.printed.templateText;
}

function ctpOpen(state, block, cards) {
  if (block.type !== 'TRIGGER' || block.triggerKeyword !== 'TRIGGER_VISUAL' || block.effectIndex !== 0
    || block.observation?.channel !== 'PowerTaskList' || state.phase !== 'combat') return null;
  const source = state.entities.get(block.entityId);
  if (source?.cardId !== CTP_ID || !current.visible(source, { types: ['BATTLEGROUND_TRINKET'], zones: ['PLAY'] })
    || source.tags.BACON_TRINKET !== 1 || !ctpDefinition(cards?.getCard?.(CTP_ID, false))) return null;
  const owner = source.tags.CONTROLLER,
    recipients = state.minionsOf(owner, 'PLAY').filter(e => current.visible(e, { types: ['MINION'], zones: ['PLAY'] })
      && ['ATK', 'HEALTH'].every(key => current.currentTag(e, key) && Number.isSafeInteger(e.tags[key])) && e.tags.ATK > 0)
      .map(e => ({ entityId: e.id, cardId: e.cardId, attack: e.tags.ATK, healthBefore: e.tags.HEALTH, pulses: [] }));
  if (!recipients.length) return null;
  return {
    gameId: state.gameId, turn: state.turn, owner, sourceEntityId: source.id, sourceCardId: CTP_ID,
    frameId: block.frameId, streamId: block.streamId, epoch: block.epoch, startLine: block.observation.line, recipients,
  };
}

function ctpSettlement(window) {
  if (!window.triggerClosedLine) return null;
  const recipients = window.recipients.map(r => {
    const sourceHealthGrant = r.pulses.reduce((total, pulse) => total + pulse.amount, 0);
    const primaryHealthGrant = r.pulses.filter(pulse => pulse.origin === 'primary')
      .reduce((total, pulse) => total + pulse.amount, 0);
    return {
      ...r, expectedFirstGrant: ctpHealthForAttack(r.attack), sourceHealthGrant,
      primaryHealthGrant, triggeredHealthGrant: sourceHealthGrant - primaryHealthGrant,
    };
  });
  if (!recipients.every(r => r.pulses.length && Number.isSafeInteger(r.healthAfter)
    && r.healthAfter - r.healthBefore === r.sourceHealthGrant)) return null;
  return {
    ...window, type: 'combatStartHealth', schema: 'combat-start-health/v1', recipients,
    healthGain: recipients.reduce((total, r) => total + r.sourceHealthGrant, 0), status: 'confirmed',
    actualGainConfirmed: true, trainingLabel: false,
  };
}

function ctpClose(window, block) {
  if (!block.completed || block.lost || window.streamId !== block.streamId || window.epoch !== block.epoch) return null;
  window.triggerClosedLine = block.completedAtSource.line;
  return ctpSettlement(window);
}

function ctpObserve(state, window, event) {
  const { entity: e, tag, value } = event, mark = e.tagSources?.[tag];
  if (mark?.channel !== 'PowerTaskList' || mark.line <= window.startLine || e.tags.CONTROLLER !== window.owner) return null;
  if (tag === 'TAG_SCRIPT_DATA_NUM_2' && e.cardId === CTP_MARK && e.tags.CARDTYPE === 'ENCHANTMENT') {
    const target = window.recipients.find(r => r.entityId === e.tags.ATTACHED), ledger = state.parser.lifeResourceLedger();
    if (!target || !ledger.frames.some(f => f.frameId === window.frameId) || !current.currentTag(e, 'ATTACHED')) return null;
    const before = Number.isSafeInteger(event.prev) ? event.prev : e.tagSnapshot?.line > window.startLine ? 0 : null;
    if (before != null && Number.isSafeInteger(value) && value > before) {
      const trigger = ledger.frames.findLast(f => f.type === 'TRIGGER');
      target.pulses.push({
        entityId: e.id, amount: value - before, line: mark.line,
        origin: trigger.frameId === window.frameId ? 'primary' : 'nested-trigger',
        triggerEntityId: trigger.entityId, triggerCardId: trigger.cardId,
      });
    }
  } else if (tag === 'HEALTH') {
    const target = window.recipients.find(r => r.entityId === e.id && r.cardId === e.cardId);
    if (!target || !Number.isSafeInteger(value)) return null;
    target.healthAfter = value;
  } else return null;
  return ctpSettlement(window);
}

const combatTimepiece = {
  ID: CTP_ID, definition: ctpDefinition, healthForAttack: ctpHealthForAttack,
  open: ctpOpen, close: ctpClose, observe: ctpObserve,
};

module.exports = { combatTimepiece };
