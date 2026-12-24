'use strict';

const runtime = require('../data/runtime-stamp');
const current = require('../data/current-visible-state');
const CARD_ID = 'BG36_883';
const PENDING_ID = 'BG36_883e';
const STATS_ID = 'BG36_883e2';
const DBF = require('../data/card-catalog.json').records[CARD_ID].identity.dbfId;
const AXES = ['TAG_SCRIPT_DATA_NUM_1', 'TAG_SCRIPT_DATA_NUM_2'];

function observe(state) {
  const context = runtime.observedStamp(state);
  if (!context) return [];
  const owner = context.playerId, ledger = state.parser.lifeResourceLedger();
  const owned = [...state.entities.values()].filter(e => e.tags.CONTROLLER === owner && e.tags.ZONE === 'PLAY');
  return owned.flatMap(raw => {
    if (raw.cardId !== PENDING_ID || raw.tags.CONTROLLER !== owner || raw.tags.ZONE !== 'PLAY') return [];
    const marker = state.currentEntity?.(raw) ?? raw;
    const { ATTACHED, CREATOR, CREATOR_DBID, TAG_SCRIPT_DATA_NUM_3 } = marker.tags;
    const target = state.entities.get(ATTACHED), source = state.entities.get(CREATOR);
    const [attack, health] = AXES.map(axis => marker.tags[axis]);
    const stats = owned.filter(e => e.cardId === STATS_ID && e.tags.ATTACHED === ATTACHED
      && e.tags.CREATOR === CREATOR && e.tags.CREATOR_DBID === DBF);
    if (!current.visible(marker, { types: ['ENCHANTMENT'], zones: ['PLAY'] })
      || !['ATTACHED', 'CREATOR', 'CREATOR_DBID', 'TAG_SCRIPT_DATA_NUM_3', ...AXES].every(tag => current.currentTag(marker, tag))
      || CREATOR_DBID !== DBF || TAG_SCRIPT_DATA_NUM_3 !== context.turn || stats.length !== 1
      || source?.cardId !== CARD_ID || source.tags.CONTROLLER !== owner
      || target?.tags.CONTROLLER !== owner || target.tags.CARDTYPE !== 'MINION' || target.tags.ZONE !== 'PLAY'
      || ![attack, health].every(amount => Number.isSafeInteger(amount) && amount >= 0)) return [];
    return [{ context, streamId: ledger.streamId, epoch: ledger.epoch, sourceEntityId: CREATOR, sourceCardId: CARD_ID,
      markerEntityId: marker.id, statsEntityId: stats[0].id, targetEntityId: ATTACHED, targetCardId: target.cardId, attack, health }];
  });
}

function start(frame, marker, target, game) {
  if (marker.tags.CREATOR_DBID !== DBF || target?.tags.CONTROLLER !== frame.owner
    || target.tags.CARDTYPE !== 'MINION' || target.tags.ZONE !== 'PLAY') return;
  frame.winnersBread = { sourceEntityId: marker.tags.CREATOR, markerOrigin: marker.tags.COPIED_FROM_ENTITY_ID ?? marker.id,
    targetEntityId: target.id, targetCardId: target.cardId, targetOrigin: target.tags.COPIED_FROM_ENTITY_ID ?? target.id,
    castTurn: marker.tags.TAG_SCRIPT_DATA_NUM_3, gameTurn: game?.tags.TURN, gameStep: game?.tags.STEP, updates: [], consumed: false };
}

function observeChange(frame, entity, tag, before, after, line) {
  const effect = frame.winnersBread, tags = entity.tags;
  if (entity.id === frame.entityId && tag === 'ZONE' && before === 'PLAY' && after === 'GRAVEYARD') {
    effect.consumed = true;
    return;
  }
  if (entity.cardId !== STATS_ID || tags.CONTROLLER !== frame.owner || tags.ZONE !== 'PLAY'
    || tags.ATTACHED !== effect.targetEntityId || tags.CREATOR !== effect.sourceEntityId || tags.CREATOR_DBID !== DBF
    || !AXES.includes(tag) || !Number.isSafeInteger(before) || !Number.isSafeInteger(after) || after === before) return;
  effect.updates.push({ attachmentEntityId: entity.id, attachmentOrigin: tags.COPIED_FROM_ENTITY_ID ?? entity.id,
    axis: tag === AXES[0] ? 'attack' : 'health', before, after, amount: after - before, line });
}

function settlements(state) {
  const context = runtime.observedSourceStamp(state), combat = state.lastCombat;
  if (!context || combat?.gameId !== context.gameId || combat.turn + 1 !== context.turn
    || !['won', 'tied', 'lost'].includes(combat.actual) || !combat.winnersBread?.length) return [];
  const ledger = state.parser.lifeResourceLedger();
  if (ledger.lost) return [];
  return combat.winnersBread.flatMap(pending => {
    if (pending.streamId !== ledger.streamId || pending.epoch !== ledger.epoch) return [];
    const eligible = ledger.scheduledGrowthActivations.filter(frame => {
      const effect = frame.winnersBread;
      return effect && frame.completed && frame.owner === context.playerId && effect.consumed
        && effect.gameTurn === context.turn && ['MAIN_READY', 'MAIN_START_TRIGGERS'].includes(effect.gameStep)
        && effect.castTurn === pending.context.turn && effect.markerOrigin === pending.markerEntityId
        && effect.sourceEntityId === pending.sourceEntityId && effect.targetOrigin === pending.targetEntityId
        && effect.targetCardId === pending.targetCardId;
    });
    if (eligible.length !== 1) return [];
    const [frame] = eligible, effect = frame.winnersBread, won = combat.actual === 'won';
    const attack = won ? pending.attack : 0, health = won ? pending.health : 0;
    const updates = effect.updates.filter(row => row.attachmentOrigin === pending.statsEntityId);
    const total = axis => updates.filter(row => row.axis === axis).reduce((sum, row) => sum + row.amount, 0);
    const observedAttack = total('attack'), observedHealth = total('health');
    return [{ schema: 'winners-bread-settlement/v1', context, result: combat.actual,
      sourceEntityId: pending.sourceEntityId, sourceCardId: CARD_ID, markerEntityId: frame.entityId,
      originMarkerEntityId: pending.markerEntityId, originalTargetEntityId: pending.targetEntityId,
      targetEntityId: effect.targetEntityId, targetCardId: pending.targetCardId, combatId: combat.combatId ?? null,
      expectedAttack: attack, expectedHealth: health, observedAttack, observedHealth,
      actualGainConfirmed: frame.effectIndex === (won ? 1 : 0) && observedAttack === attack && observedHealth === health,
      observationId: ['winners-bread', ledger.streamId, ledger.epoch, pending.markerEntityId, frame.frameId].join(':'),
      frameId: frame.frameId, fromLine: frame.line, toLine: frame.completedAtSource.line, updates, trainingLabel: false }];
  });
}

module.exports = { PENDING_ID, observe, start, observeChange, settlements };
