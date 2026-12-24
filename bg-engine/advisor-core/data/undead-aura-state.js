'use strict';

const CARD = 'BG25_011pe';
const DBF = 100130;
const integer = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => integer(n) && n > 0;
const knownHealth = layer => integer(layer?.health);

function boundHandLayer(entity) {
  const marker = entity?.currentUndeadPlayerBonus;
  return marker?.schemaVersion === 1 && marker.status === 'bound'
    && (integer(marker.attack) || knownHealth(marker)) ? marker : null;
}

function ready(aura) {
  return aura?.schema === 'undead-player-bonus/v1' && aura.cardId === CARD && aura.dbfId === DBF
    && [aura.playerId, aura.playerEntityId, aura.auraEntityId].every(positive)
    && aura.auraEntityId !== aura.playerEntityId && typeof aura.gameId === 'string' && aura.gameId.length > 0
    && integer(aura.turn) && aura.phase === 'recruit' && integer(aura.attack)
    && (aura.health === null || integer(aura.health));
}

module.exports = { CARD, DBF, boundHandLayer, knownHealth, ready };
