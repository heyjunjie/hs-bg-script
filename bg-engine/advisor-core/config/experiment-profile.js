'use strict';

const { strategyExperimentFromEnv } = require('./runtime-env');

const DEFAULT_STRATEGY_EXPERIMENT = 'core-v5';

// Only strategy experiments are switchable. Option freshness, effect support,
// stop locks, receipts and destructive-action commitments are never switches.
const BASE = { semanticBeam: false, growthRoutes: true, growthLoops: true, combatRerank: true, llmRanking: true, routeShadow: true, knownMinionCopies: true, spareGoldSearch: true, resourceSpellValue: true, heldActivations: true, heldGrowth: true, deityGrowth: true, upgradeEvidence: true, temporaryGolden: true, arcaneReplacement: true, bouncerBuff: true, originalMinionCopy: true, zerekCopy: true, magneticMerge: true, purchaseGrowth: true, placementObjective: false, routeFirst: false, riskTiering: false };
const VARIANTS = {
  baseline: {},
  'semantic-beam': { semanticBeam: true },
  'growth-off': { growthRoutes: false },
  'engine-lifecycle': { engineLifecycle: true },
  'seven-pillars': { engineLifecycle: true, sevenPillars: true },
  'foundation-rules': { archetypeStrategy: false, engineLifecycle: true, sevenPillars: true, localGuideStrategies: false, llmRanking: false, llmProposals: false, routeShadow: false },
  'local-guides': { engineLifecycle: true, sevenPillars: true, localGuideStrategies: true, llmRanking: false, llmProposals: false, routeShadow: false },
  'core-v5': { coreV5: true, archetypeStrategy: true, engineLifecycle: true, sevenPillars: true, localGuideStrategies: true, llmRanking: false, llmProposals: false, routeShadow: false, riskTiering: false },
  'placement-v1': { engineLifecycle: true, sevenPillars: true, localGuideStrategies: true, placementObjective: true, routeFirst: true, riskTiering: true, llmRanking: false, llmProposals: false, routeShadow: false },
  ...Object.fromEntries(['growthEconomy', 'financedCore', 'horizonPlanning', 'heroPlanning', 'opponentCounters', 'llmProposals', 'decisionFunnel'].map(key => ['seven-' + key + '-off', { engineLifecycle: true, sevenPillars: true, [key]: false }])),
  'year-automatic-triggers-off': { yearAutomaticTriggerBoundaries: false },
  'year-automatic-counter-off': { yearAutomaticCounterModel: false },
  'gem-transfer-off': { gemTransferModel: false },
  'discard-trinket-reward-off': { discardTrinketReward: false },
  'spend-trinket-model-off': { yearSpendTrinketModel: false },
  'played-card-growth-off': { yearPlayedCardGrowthModel: false },
  'battlecry-history-off': { yearBattlecryHistoryModel: false },
  'year-sewer-keyword-off': { yearSewerKeywordBoundary: false },
  'year-dagger-suffix-off': { yearDaggerCounterSuffix: false },
  'gem-shop-targets-off': { gemShopTargets: false },
  'snapshot-simple-spells-off': { snapshotSimpleSpells: false },
  'azerite-shop-growth-off': { azeriteShopGrowth: false },
  'terror-growth-off': { terrorGrowth: false },
  'end-turn-strategy-off': { endTurnStrategy: false },
  'growth-loops-off': { growthLoops: false },
  'minion-copies-off': { knownMinionCopies: false },
  'spare-gold-search-off': { spareGoldSearch: false },
  'resource-spells-off': { resourceSpellValue: false },
  'held-activations-off': { heldActivations: false },
  'held-growth-off': { heldGrowth: false },
  'deity-growth-off': { deityGrowth: false },
  'upgrade-evidence-off': { upgradeEvidence: false },
  'temporary-golden-off': { temporaryGolden: false },
  'arcane-replacement-off': { arcaneReplacement: false },
  'bouncer-buff-off': { bouncerBuff: false },
  'original-copy-off': { originalMinionCopy: false },
  'zerek-copy-off': { zerekCopy: false },
  'magnetic-merge-off': { magneticMerge: false },
  'purchase-growth-off': { purchaseGrowth: false },
  'combat-off': { combatRerank: false },
  'llm-off': { llmRanking: false },
  'route-shadow-off': { routeShadow: false },
};

function experimentProfile(name = strategyExperimentFromEnv() || DEFAULT_STRATEGY_EXPERIMENT || 'baseline') {
  if (!Object.hasOwn(VARIANTS, name)) throw new Error(`Unknown strategy experiment: ${name}`);
  return Object.freeze({ id: name, ...BASE, azeriteShopGrowth: true, terrorGrowth: true, endTurnStrategy: true, snapshotSimpleSpells: true, gemShopTargets: true, yearAutomaticTriggerBoundaries: true, yearAutomaticCounterModel: true, gemTransferModel: true, discardTrinketReward: true, yearSpendTrinketModel: true, yearPlayedCardGrowthModel: true, yearBattlecryHistoryModel: true, yearSewerKeywordBoundary: true, yearDaggerCounterSuffix: true, ...VARIANTS[name] });
}

module.exports = { DEFAULT_STRATEGY_EXPERIMENT, experimentProfile };
