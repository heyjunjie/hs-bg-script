'use strict';

const { LEGACY_SEASON_15_BUILD, seasonCardData } = require('./season-card-data');

function season15Foundation(clientBuild, mode) {
  if (mode !== 'solo') return null;
  if (clientBuild === LEGACY_SEASON_15_BUILD) return require('./foundation-258741-solo.json');
  return require('./foundation-260747-solo.json');
}

function season15FoundationMetadata(clientBuild, mode) {
  return season15Foundation(clientBuild, mode)?.metadata ?? null;
}

function season15CardDiagnostics(cardId, {clientBuild,mode}={}) {
  const data = season15Foundation(clientBuild, mode);
  if (!data) return null;
  const season = seasonCardData(clientBuild);
  const facts = season.catalog.records[cardId];
  if (!facts) return null;
  const effect = require('./effect-semantics').compileEffect(cardId,{facts,clientBuild});
  const taxonomy = require('../brain/card-taxonomy').lookup(cardId,clientBuild);
  return {
    metadata:data.metadata, scope:data.cards[cardId]?'audited-solo':'catalog-definition-only',
    capability:data.cards[cardId] ?? null, facts, effect, taxonomy,
  };
}

module.exports = { season15Foundation, season15FoundationMetadata, season15CardDiagnostics };
