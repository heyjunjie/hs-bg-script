'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const { read } = require('../../data/current-script-slots');

const sourceForms = new Map([['BG37_Giant_805', 136342], ['BG37_Giant_805_G', 136343]]);
const IDS = new Set(sourceForms.keys());
const TOKEN = 'BG33_890t';
const learningTags = ['ADDITIONAL_PLAY_REQS_1', '1304', 'BACON_EVOLUTION_CARD_ID'];

function acceptsSpellRecord(record) {
  const printed = record?.printed;
  return printed?.type === 'BATTLEGROUND_SPELL' && printed.set === 'BATTLEGROUNDS'
    && printed.rawTags.SPELL_SCHOOL === 9;
}

function learnedDbfId(entity) {
  const learned = read(entity, 1).value;
  if (learned === null || learningTags.some(tag => Object.hasOwn(entity.tags, tag) && current.currentTag(entity, tag)
    && entity.tags[tag] !== learned)) return null;
  return learned;
}

function award(state, { scope, power, choice, picked }) {
  if (!picked || !IDS.has(scope.sourceCardId) || state.parser.clientBuild !== SEASON_15_BUILD
    || state.parser.gameType !== 'GT_BATTLEGROUNDS') return null;
  const record = seasonCardData(SEASON_15_BUILD).catalog.records[picked.cardId];
  if (!acceptsSpellRecord(record)) return null;
  const learnedSpellDbfId = record.identity.dbfId;
  const nextOfferLine = [...state.choiceHistory.values()].filter(row => row.gameId === choice.gameId
    && row.turn === choice.turn && row.playerId === scope.playerId && row.sourceEntityId === scope.sourceEntityId
    && row.source === scope.sourceCardId && row.offerLine > choice.offerLine)
    .reduce((limit, row) => Math.min(limit, row.offerLine), Infinity);
  const matches = state.minionsOf(scope.playerId, 'HAND').flatMap(entity => {
    if (entity.cardId !== TOKEN || learnedDbfId(entity) !== learnedSpellDbfId
      || !current.visible(entity, { zones: ['HAND'] })) return [];
    const displayed = entity.tags.DISPLAYED_CREATOR === scope.sourceEntityId && current.currentTag(entity, 'DISPLAYED_CREATOR');
    const direct = entity.tags.CREATOR === scope.sourceEntityId && entity.tags.CREATOR_DBID === sourceForms.get(scope.sourceCardId)
      && ['CREATOR', 'CREATOR_DBID'].every(tag => current.currentTag(entity, tag));
    if (!displayed && !direct) return [];
    const arrival = entity.zoneTransitions?.find(move => move.cardId === TOKEN && move.to === 'HAND'
      && (move.from == null || move.from === 'SETASIDE') && move.channel === 'PowerTaskList'
      && move.line > choice.offerLine && move.line < nextOfferLine
      && move.causes.some(frame => frame.frameId === power.frameId && frame.entityId === scope.sourceEntityId
        && frame.cardId === scope.sourceCardId && frame.owner === scope.playerId)
      && state.parser.completedTaskLists.has(move.taskListId));
    return arrival ? [{ entity, arrival, learnedSpellDbfId, spellCardId: picked.cardId }] : [];
  });
  return matches.length === 1 ? matches[0] : null;
}

function castLearnedSanctify(api, original, cardId, cast, printed) {
  const modify = api.stats.modifyStats, global = cast.hero.globalInfo;
  const attack = printed[0] + (global.TavernSpellAttackBuff ?? 0);
  const health = printed[1] + (global.TavernSpellHealthBuff ?? 0);
  let depth = 0;
  api.stats.modifyStats = (target, source, a, h, ...rest) => {
    const direct = source === cast.source && depth === 0;
    depth++;
    try { return modify(target, source, direct ? attack : a, direct ? health : h, ...rest); }
    finally { depth--; }
  };
  try { return original(cardId, cast); }
  finally { api.stats.modifyStats = modify; }
}

module.exports = { IDS, TOKEN, acceptsSpellRecord, learnedDbfId, award, castLearnedSanctify };
