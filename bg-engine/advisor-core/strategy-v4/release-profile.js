'use strict';

const { DEFAULT_STRATEGY_EXPERIMENT } = require('../config/experiment-profile');

// This is the single compiled feature combination for the next staged build.
// It describes bounded capabilities; it does not grant permission to enable
// autopilot or expand the online model's action authority.
const RELEASE_PROFILE = Object.freeze({
  schemaVersion: 1,
  strategyExperiment: DEFAULT_STRATEGY_EXPERIMENT,
  traceV2: true,
  planningStateV2: true,
  effectTransitions: true,
  planCommitment: true,
  sellFirstMacro: true,
  growthMacros: 'known-routes',
  scoreLedgerV2: 'known-routes',
  combatScenarioGuard: true,
  routeProposer: 'off',
  onlineRanker: 'off',
});

// Enforce the compiled local release at both automatic and manual-observer
// entry points. Saved API credentials/preferences are not rewritten.
function runtimeStrategyMode(requested, experiment={}, profile=RELEASE_PROFILE, llmEnabled=false) {
  // The offline/local planner is the product. The explicit runtime switch is
  // the only way to add an online enhancement layer; it never replaces local
  // candidate generation, legality checks or execution authority.
  if(!llmEnabled)return 'local';
  return ['local','hybrid-jev-shadow','hybrid-llm-shadow','hybrid-jev','hybrid-llm'].includes(requested)?requested:'local';
}
function runtimeRouteProposals(experiment={},profile=RELEASE_PROFILE,{llmEnabled=false,shadow=false}={}) {
  // Proposals are a bounded request for local regeneration. Shadow mode only
  // records the ranking, so it never queues one. The explicit enhancement
  // switch authorizes this path even in a compiled local-only release.
  if(!llmEnabled||shadow)return false;
  return true;
}

// Match the packaged capabilities to the live planner prerequisites. Explicit
// rollback/shadow settings remain authoritative; dependent defaults only turn
// on when their prerequisite is on. This does not change auto-enable state.
function runtimeFoundationConfig(input) {
  const {foundationConfig}=require('../brain/foundation-config');
  const supplied=input??{};
  if(typeof supplied!=='object'||Array.isArray(supplied))return foundationConfig(supplied);
  const effective={stateSemantics:RELEASE_PROFILE.planningStateV2?'on':'off',...supplied};
  if(!Object.hasOwn(supplied,'planContinuity'))
    effective.planContinuity=RELEASE_PROFILE.planCommitment&&effective.stateSemantics==='on'?'on':'off';
  return foundationConfig(effective);
}

function validateReleaseProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile))
    return ['profile-invalid'];
  const errors = [];
  if (profile.schemaVersion !== 1) errors.push('schema-version-unsupported');
  if(profile.strategyExperiment!=null&&!['core-v5','foundation-rules','local-guides','baseline','seven-pillars','placement-v1'].includes(profile.strategyExperiment))errors.push('strategy-experiment-unsupported');
  if (profile.sellFirstMacro && !profile.planningStateV2)
    errors.push('sell-first-requires-planning-state');
  if (profile.sellFirstMacro && !profile.planCommitment)
    errors.push('sell-first-requires-commitment');
  if (profile.growthMacros === 'known-routes' && !profile.effectTransitions)
    errors.push('growth-requires-effect-transitions');
  if (profile.scoreLedgerV2 === 'known-routes'
    && profile.growthMacros !== 'known-routes')
    errors.push('ledger-requires-growth-routes');
  if (profile.routeProposer !== 'shadow' && profile.routeProposer !== 'off')
    errors.push('route-proposer-not-certified');
  if (profile.onlineRanker !== 'restricted' && profile.onlineRanker !== 'off')
    errors.push('online-ranker-not-certified');
  if (!['known-routes', 'off'].includes(profile.growthMacros))
    errors.push('growth-mode-invalid');
  if (!['known-routes', 'off'].includes(profile.scoreLedgerV2))
    errors.push('ledger-mode-invalid');
  return errors;
}

module.exports = { RELEASE_PROFILE, validateReleaseProfile, runtimeFoundationConfig,runtimeStrategyMode,runtimeRouteProposals };
