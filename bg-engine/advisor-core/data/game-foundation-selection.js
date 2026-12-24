'use strict';

const { versionSetHash, freezeVersionSet } = require('./strategy-manifest');

let seasonSimulatorVersion;
function seasonSimulatorIdentity(runtime) {
  // The journal records the locked npm archives. Local adapter changes already
  // have their own source identity in the application version set.
  const simulatorIntegrity='sha512-NPyZBO9j7+fKiVs//87L4y5LyqUyM+iMuKeeNOEwodEZdBPOBdD9GL2r9mzeg/ox15D9Dc74NQJuNdmtlsCPrQ==';
  const referenceIntegrity='sha512-Tu03D+27HSf3zdZDbNUZF3VZADzuiQ16rTT6L7P1tgP4apuVU/KGzwg5LEqCDKc4Vxq6yx6FE/p1kRFgyDPiag==';
  return {version:runtime.engine.version,refVersion:runtime.engine.refVersion,simulatorIntegrity,referenceIntegrity,
    sha256:versionSetHash({simulatorIntegrity,referenceIntegrity}),clientBuild:runtime.identity.clientBuild};
}

function selectGameFoundation(parser, baseVersion, baseCards) {
  const build = parser?.clientBuild;
  const solo = parser?.gameType === 'GT_BATTLEGROUNDS';
  const season = solo ? require('./season-card-data').seasonCardData(build) : null;
  if (season) {
    const runtime = require('../engine/season15-runtime').season15Runtime();
    const simulator = seasonSimulatorVersion ??= seasonSimulatorIdentity(runtime);
    const foundation = require('./season15-foundation-artifacts').season15FoundationMetadata(build,'solo');
    const versionSet = { ...baseVersion, simulator, cards: {
      sha256: runtime.cards.cardsSource.sha256, catalogHash: season.catalog.sha256,
      rulesetId: season.ruleset.id, patch: season.ruleset.patch, clientBuild: build,
      rulesetHash: foundation?.rulesetHash ?? null,
      taxonomyHash: foundation?.taxonomyHash ?? null,
      artifacts: foundation?.artifacts ?? null,
    }};
    return {versionSet, cards:runtime.cards};
  }
  return {versionSet:baseVersion, cards:baseCards};
}

function bindGameFoundation(pilot, parser, baseVersion, baseCards) {
  const {versionSet, cards} = selectGameFoundation(parser,baseVersion,baseCards);
  if (cards) {
    pilot.brain.cards = cards;
    pilot.executor.cards = cards;
    if (pilot.observerBrain) pilot.observerBrain.cards = cards;
    if (pilot.endTurnFeedback) pilot.endTurnFeedback.cards = cards;
  }
  pilot.versionSet = freezeVersionSet(versionSet);
  return pilot.versionSet;
}

module.exports = { selectGameFoundation, bindGameFoundation };
