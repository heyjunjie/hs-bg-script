'use strict';

const { currentTag } = require('./current-visible-state');
const { SEASON_15_BUILD, seasonCardData } = require('./season-card-data');
const markerId = 'TB_BaconShopBadsongE';

function copyOrigin(state, marker) {
  if (state.parser.clientBuild !== SEASON_15_BUILD || state.parser.gameType !== 'GT_BATTLEGROUNDS'
      || marker.cardId !== markerId || marker.tags.ZONE !== 'PLAY') return null;
  const host = state.entities.get(marker.tags.ATTACHED);
  const creator = state.entities.get(marker.tags.CREATOR);
  if (!host?.cardId || !creator?.cardId || !['HAND','PLAY'].includes(host.tags.ZONE)
      || !['CREATOR','CREATOR_DBID','ATTACHED','ZONE'].every(tag => currentTag(marker,tag))
      || !currentTag(host,'ZONE')) return null;
  const definition = seasonCardData(SEASON_15_BUILD).catalog.records[creator.cardId];
  if (!definition || definition.identity.dbfId !== marker.tags.CREATOR_DBID) return null;
  const cost = host.tags.COST;
  return {creatorEntityId:creator.id, creatorCardId:creator.cardId, creatorDbfId:marker.tags.CREATOR_DBID,
    hostEntityId:host.id, hostCardId:host.cardId, hostZone:host.tags.ZONE, hostController:host.tags.CONTROLLER,
    hostCost:Number.isInteger(cost) && currentTag(host,'COST') ? cost : null};
}

module.exports={markerId,copyOrigin};
