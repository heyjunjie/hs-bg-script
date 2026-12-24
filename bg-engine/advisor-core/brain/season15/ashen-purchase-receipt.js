'use strict';

const current = require('../../data/current-visible-state');
const shopMarker = 'BG32_873e';
const playerMarker = 'BG31_873pe2';
const playerMarkerDbf = 121052;
const stats = ['ATK', 'HEALTH'];

function bind(ctx, purchaseId, growth, shop) {
  if (ctx.clientBuild !== 260747 || ctx.mode !== 'solo' || !growth) return null;
  return shop.filter(entity => entity.id !== purchaseId).map(entity => ({
    entityId: entity.id, cardId: entity.cardId, owner: entity.tags.CONTROLLER,
    before: [entity.tags.ATK, entity.tags.HEALTH],
    after: [entity.tags.ATK + growth.attack, entity.tags.HEALTH + growth.health],
  }));
}

function capture(state, expected) {
  if (state.parser?.clientBuild !== 260747 || state.parser.gameType !== 'GT_BATTLEGROUNDS') return null;
  const sources = new Map(expected.ashenRewind.sources.map(source => [source.entityId, source.cardId]));
  const marks = [...state.entities.values()].filter(mark => mark.cardId === shopMarker &&
    mark.tags.CARDTYPE === 'ENCHANTMENT' && mark.tags.ZONE === 'PLAY' && mark.tags.CONTROLLER === expected.owner &&
    mark.tags.CREATOR_DBID === playerMarkerDbf && state.entities.get(mark.tags.CREATOR)?.cardId === playerMarker);
  return expected.ashenShopExpected.map(row => {
    const raw = state.entities.get(row.entityId);
    const entity = raw && (state.currentEntity?.(raw) ?? raw);
    if (!entity || entity.cardId !== row.cardId || entity.tags.CONTROLLER !== row.owner ||
      entity.tags.ZONE !== 'PLAY' || entity.tags.CARDTYPE !== 'MINION') return null;
    return {
      stats: stats.map(key => entity.tags[key]),
      appliedLines: stats.map(key => current.currentTag(entity, key) && entity.tagSources?.[key]?.channel === 'PowerTaskList'
        ? entity.tagSources[key].line : null),
      sourceBound: marks.some(mark => {
        if (mark.tags.ATTACHED !== row.entityId) return false;
        const parent = state.entities.get(mark.tags.CREATOR), actor = state.entities.get(parent.tags.CREATOR);
        return parent.tags.CONTROLLER === expected.owner && parent.tags.ATTACHED === state.humanPlayer().entityId &&
          actor?.tags.CONTROLLER === expected.owner && sources.get(actor.id) === actor.cardId;
      }),
    };
  });
}

function verify(expected, before, after, payment) {
  const applied = after.evidence.actions.find(action => action.actionId === payment.actionId);
  return !!applied?.completed && expected.every((row, index) => {
    const initial = before.ashenShop?.[index], actual = after.ashenShop?.[index];
    return initial?.stats.every((value, axis) => value === row.before[axis]) && actual?.sourceBound &&
      actual.stats.every((value, axis) => value === row.after[axis] && Number.isSafeInteger(actual.appliedLines[axis]) &&
        actual.appliedLines[axis] > applied.line && actual.appliedLines[axis] <= applied.completedAtSource.line);
  });
}

module.exports = {bind, capture, verify};
