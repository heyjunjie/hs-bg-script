'use strict';

const path = require('node:path');
const { loadSeason15Engine } = require('./index');
const { bindCardFacts, toSdkCard } = require('../data/card-record');
const { SEASON_15_BUILD, seasonCardData } = require('../data/season-card-data');

let runtime;

function isSeason15Solo(gameState) {
  return gameState.clientBuild === SEASON_15_BUILD && gameState.battlegroundMode === 'solo';
}

function season15Runtime() {
  if (runtime) return runtime;
  const engine = loadSeason15Engine();
  const season = seasonCardData(SEASON_15_BUILD);
  const definitions = [...Object.keys(season.catalog.records),...season.sharedCards].map(id => season.card(id)).filter(Boolean);
  // Rafam's copied Coin keeps this shared identity in hand. Load its pinned
  // SDK definition without treating the printed spell as its live effect.
  const copiedCoin = require('../data/sources/cards-260747-zhCN.json').find(card => card.id === 'ETC_COIN2');
  definitions.push(toSdkCard(copiedCoin, season.catalog));
  const cards = new engine.AllCardsService();
  // The SDK repeat dispatcher reads mechanics, while this build records
  // Bounties in BACON_BOUNTY. Keep the immutable catalog untouched.
  cards.initializeCardsDbFromCards(definitions.map(card =>
    card.tags?.BACON_BOUNTY === 1 && !card.mechanics?.includes('BACON_BOUNTY')
      ? { ...card, mechanics: [...(card.mechanics ?? []), 'BACON_BOUNTY'] } : card));
  const { sha256 } = season.catalog.sources['hsjson-260747'];
  const cardsFile = path.join(__dirname, '..', 'data', 'sources', 'cards-260747-zhCN.json');
  Object.defineProperty(cards, 'cardsSource', { value: Object.freeze({ cardsFile, immutable: true, sha256 }), enumerable: true });
  bindCardFacts(cards, season.catalog, { cardsSha256: sha256 });
  require('./season15-pools').prepareSeason15Pools(cards, engine.season15Pools);
  runtime = { engine, cards, identity: Object.freeze({
    clientBuild: SEASON_15_BUILD, engine: engine.version, reference: engine.refVersion, catalogHash: season.catalog.sha256,
  }) };
  return runtime;
}

module.exports = { isSeason15Solo, season15Runtime };
