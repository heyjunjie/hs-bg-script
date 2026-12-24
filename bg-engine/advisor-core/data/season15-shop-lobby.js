'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('./season-card-data');
const { visible, currentTag } = require('./current-visible-state');
const { normalizeRace } = require('./race-alias');

const STOCK_SOURCES = {
  57980: { cardId: 'TB_BaconShop_8P_PlayerE', type: 'TRIGGER', effectIndex: 1 },
  59559: { cardId: 'TB_BaconShop_8p_Reroll_Button', type: 'POWER', effectIndex: 0 },
};
const SOLO_TRIBE_COUNT = 5;

function standardSolo(parser) {
  return parser.clientBuild === SEASON_15_BUILD && parser.gameType === 'GT_BATTLEGROUNDS'
    && !(parser.entities.get(parser.gameEntityId)?.tags.BACON_GLOBAL_ANOMALY_DBID > 0);
}

function observeStock(parser, entity) {
  const tags = entity.tags, source = STOCK_SOURCES[tags.CREATOR_DBID];
  if (!source || tags.COPIED_FROM_ENTITY_ID > 0 || !standardSolo(parser)
    || parser.appliedSource?.channel !== 'PowerTaskList') return;
  const frame = parser.lifeResourceLedger().frames.at(-1);
  if (frame?.channel !== 'PowerTaskList' || frame.entityId !== tags.CREATOR
    || frame.cardId !== source.cardId || frame.type !== source.type || frame.effectIndex !== source.effectIndex) return;
  const player = parser.players.get(frame.owner), shop = parser.players.get(tags.CONTROLLER);
  if (!player?.isHuman || shop?.isHuman !== false || !visible(entity, { zones:['PLAY'] })
    || !['CREATOR', 'CREATOR_DBID'].every(key => entity.tagSources?.[key]?.initial && currentTag(entity,key))) return;

  const row = seasonCardData(SEASON_15_BUILD).catalog.records[entity.cardId];
  const races = row?.printed.races;
  if (row?.identity.form !== 'normal' || row.availability.channels.minion !== true
    || row.availability.channels.duosExclusive === true || row.availability.channels.buddy === true
    || races?.length !== 1 || races[0] === 'ALL') return;
  const race = normalizeRace(races[0]);
  if (!parser.shopTribeWitnesses.has(race)) parser.shopTribeWitnesses.set(race, {
    race, cardId:entity.cardId, entityId:entity.id, sourceCardId:frame.cardId,
    line:entity.tagSnapshot.line, frameLine:frame.line,
  });
}

function lobbyFromStock(parser) {
  if (!standardSolo(parser) || parser.shopTribeWitnesses.size !== SOLO_TRIBE_COUNT) return null;
  // A native offer of a single-tribe minion proves presence. Five such
  // witnesses exhaust the ordinary solo lobby. Dual types prove less.
  const availableRaces = [...parser.shopTribeWitnesses.keys()].sort();
  return { availableRaces, ordinaryShopTribeEvidence:availableRaces.map(race => parser.shopTribeWitnesses.get(race)) };
}

module.exports = { observeStock, lobbyFromStock };
