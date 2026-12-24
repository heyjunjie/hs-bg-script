'use strict';

const catalog = require('./card-catalog.json').records;
const current = require('./current-visible-state');

const CUBE_ID = 'BG30_MagicItem_703';
const CUBE_MARK = 'BG30_MagicItem_703e';
const CUBE_ACTIVATION = 'BG30_MagicItem_703t';

function cubeLesser(cardId) {
  const card = catalog[cardId]?.printed;
  return card?.type === 'BATTLEGROUND_TRINKET' && card.set === 'BATTLEGROUNDS' && card.rawTags.SPELL_SCHOOL === 11;
}

function cubeFreeOffer(option, choice) {
  return choice?.source === CUBE_ACTIVATION && choice.turn % 2 === 1 && !!choice.taskListReachedAt
    && choice.countMin === 1 && choice.countMax === 1 && choice.entityIds.length === 2 && choice.cardIds.every(cubeLesser)
    && option.tags.CONTROLLER === choice.playerId && option.tags.CREATOR === choice.sourceEntityId
    && option.tags.CREATOR_DBID === catalog[CUBE_ACTIVATION].identity.dbfId
    && ['CONTROLLER', 'CREATOR', 'CREATOR_DBID'].every(key => current.currentTag(option, key));
}

module.exports = { CUBE_ID, CUBE_MARK, CUBE_ACTIVATION, cubeLesser, cubeFreeOffer };
