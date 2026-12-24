'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { currentTag, visible } = require('../../data/current-visible-state');
const { turnLayerRule } = require('../../data/attachment-stat-rules');
const { scheduledReturnMarkers } = require('./held-tavern-spells');

const spellTypes = ['BATTLEGROUND_SPELL', 'SPELL'];
const entityId = row => row.id ?? row.entityId;
const parents = new Map([...scheduledReturnMarkers].map(([parent, marker]) => [marker, parent]));

function observe(state, hand = []) {
  const sources = [], heldArrivals = [];
  const { clientBuild, gameType } = state.parser ?? {};
  if (clientBuild !== SEASON_15_BUILD || !/BATTLEGROUNDS/.test(gameType) || /DUO/.test(gameType))
    return { sources, heldArrivals };
  const player = state.humanPlayer();
  if (!player) return { sources, heldArrivals };
  const { playerId: owner, entityId: playerEntityId } = player;
  const season = seasonCardData(clientBuild);
  for (const attachment of state.enchantmentsOn(playerEntityId)) {
    const markerId = attachment.cardId, parentId = parents.get(markerId);
    if (!parentId) continue;
    const mark = state.entities.get(attachment.entityId), tags = mark.tags;
    if (tags.CONTROLLER !== owner || tags.ATTACHED !== playerEntityId
      || tags.CREATOR_DBID !== season.card(parentId).dbfId || !Number.isSafeInteger(tags.CREATOR) || tags.CREATOR <= 0
      || !visible(mark, { types: ['ENCHANTMENT'], zones: ['PLAY'] })
      || !['ATTACHED', 'CREATOR', 'CREATOR_DBID'].every(key => currentTag(mark, key))) continue;
    const { identity, printed } = season.catalog.records[markerId];
    const rule = turnLayerRule(markerId, identity, printed);
    const rewardCardId = rule?.effects.find(effect => effect.operation === 'return-linked-card-to-hand')?.cardId;
    if (!rewardCardId) continue;
    const markerDbfId = season.card(markerId).dbfId;
    sources.push({ sourceEntityId: mark.id, sourceCardId: markerId, rewardCardId });
    for (const card of hand) {
      const raw = state.entities.get(entityId(card));
      if (raw?.cardId !== rewardCardId || raw.tags.CONTROLLER !== owner
        || raw.tags.CREATOR !== mark.id || raw.tags.CREATOR_DBID !== markerDbfId
        || !visible(raw, { types: spellTypes, zones: ['HAND'] })
        || !['CREATOR', 'CREATOR_DBID'].every(key => currentTag(raw, key))) continue;
      const move = raw.zoneTransitions?.findLast(row => row.to === 'HAND' && row.channel === 'PowerTaskList');
      const trigger = move?.cardId === rewardCardId && move.causes?.find(frame => frame.type === 'TRIGGER'
        && frame.channel === 'PowerTaskList' && frame.entityId === mark.id && frame.cardId === markerId && frame.owner === owner);
      if (trigger) heldArrivals.push({ sourceEntityId: mark.id, sourceCardId: markerId,
        entityId: raw.id, cardId: rewardCardId, triggerLine: trigger.line, arrivalLine: move.line, actualGainConfirmed: true });
    }
  }
  return { sources, heldArrivals };
}

function requests(context) {
  return (context.openingSpellReturns || []).map(source => ({
    ...source, kind: 'turn-start-spell-return-option', requestedCount: 1, arrivalMode: 'automatic',
    scope: 'conditional-next-turn-start', actualGainConfirmed: false,
    conditions: ['survive-to-next-turn', 'retain-return-marker', 'free-hand-space-at-arrival', 'observe-arrival-before-use'],
  }));
}

module.exports = { observe, requests };
