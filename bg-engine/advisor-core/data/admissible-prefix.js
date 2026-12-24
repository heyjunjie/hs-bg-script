'use strict';

const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');

const SHARK_SALE_IDS = new Set(['BG36_206', 'BG36_206_G']);
const scope = 'observe-native-arrival-then-refill';
const spellSaleScope = 'current-spell-sale-owned-refill';
const deathSpellScope = 'current-butchering-owned-refill';
const ownedSpellPrefix = root => root?.scope === spellSaleScope || root?.scope === deathSpellScope;

function matchesOwnedSpellPrefix(root, action, transition) {
  if (root?.scope === spellSaleScope) {
    return !!action.spellSaleSideExpected && isDeepStrictEqual(
      action.spellSaleSideExpected, transition.spellSaleSideExpected);
  }
  return root?.scope === deathSpellScope && action.kind === 'play' && action.entityId === root.sourceEntityId
    && action.cardId === root.sourceCardId && action.target === root.targetEntityId
    && isDeepStrictEqual(action.butcheringExpected, root.expected);
}

function completeSteps(branch, spellSale) {
  const steps = branch.foundationProof.steps,
    bounded = steps.some((step, i) => step.known === 'bounded' && !(spellSale && i === 0)),
    done = bounded && completeAdmissiblePrefix(branch);
  return steps.every((step, i) => step.known === true || step.known === 'bounded' && (spellSale && i === 0 || done));
}

function completeObservedRefill(plan) {
  const policy = plan?.observedRefillPolicy, envelope = plan?.admissibleForecast, root = envelope?.rootSource,
    allowed = root?.ownedContinuationEntityIds, branches = policy?.branches;
  const spellSale = ownedSpellPrefix(root), kind = spellSale ? 'play' : 'sell';
  const rootAction = a => a?.kind === kind && a.entityId === root.sourceEntityId && a.cardId === root.sourceCardId
    && (root.scope !== deathSpellScope || a.target === root.targetEntityId);
  return policy?.scope === scope && envelope?.scope === 'admissible-not-probabilistic'
    && envelope.ownedContinuationsOnly === true && envelope.sameFirstActionInEveryState === true
    && envelope.sameActionInEveryState === false && envelope.completeEnumeration === true
    && (root?.scope === 'complete-shark-sale-native-outcomes' || spellSale) && Array.isArray(allowed)
    && branches?.length > 0 && branches.length === envelope.requiredOutcomes && branches.length === envelope.outcomes
    && branches.length === root.completeOutcomes && rootAction(plan.steps[0])
    && Math.min(...branches.map(b => b.score)) === envelope.lowerValue
    && branches.every(b => rootAction(b.steps[0]) && b.completion?.closed === true && !b.completion.obligations?.length
      && b.foundationProof?.closed === true && b.foundationProof.steps.length === b.steps.length
      && completeSteps(b, spellSale) && b.steps.slice(1).every(a => a.kind === 'play' && allowed.includes(a.entityId))
      && b.resourceOutcome?.boardSize >= policy.minimumBoardSize
      && b.durationMs <= plan.estimatedDurationMs);
}

function completeAdmissiblePrefix(plan) {
  const envelope = plan?.admissibleForecast;
  if (['current-native-battlecry-play', 'current-native-battlecry-replay'].includes(envelope?.rootSource?.scope)) {
    const source = envelope.rootSource, play = source.scope === 'current-native-battlecry-play',
      action = plan.steps?.find(a => a.kind === source.actionKind && a.entityId === source.entityId && a.cardId === source.cardId),
      expected = action?.activationNativeStatsExpected,
      primary = play ? action?.tribalBattlecryExpected : action?.tribalBattlecryReplayExpected;
    return envelope.scope === 'admissible-not-probabilistic' && envelope.completeEnumeration === true
      && envelope.sameActionInEveryState === true && envelope.commonResourceShape === true
      && envelope.outcomes > 0 && envelope.outcomes === envelope.requiredOutcomes
      && expected?.schema === 'activation-native-stats/v1' && expected.scope === 'represented-full-transition'
      && expected.minimum === false && expected.outcomes?.length === envelope.requiredOutcomes
      && expected.source?.entityId === action.entityId && expected.source.cardId === action.cardId
      && (play ? action.kind === 'play' && source.battlecryEntityId === action.entityId && source.battlecryCardId === action.cardId && !!primary?.nativePrimary
        : primary?.targetEntityId === source.battlecryEntityId && primary.targetCardId === source.battlecryCardId)
      && createHash('sha256').update(JSON.stringify(expected)).digest('hex') === source.expectedDigest;
  }
  if (envelope?.rootSource?.scope === 'activation-native-stats') {
    const source = envelope.rootSource, action = plan.steps?.find(a => a.kind === 'activate'
      && a.entityId === source.entityId && a.cardId === source.cardId), expected = action?.activationNativeStatsExpected;
    return envelope.scope === 'admissible-not-probabilistic' && envelope.completeEnumeration === true
      && envelope.sameActionInEveryState === true && envelope.commonResourceShape === true
      && envelope.outcomes > 0 && envelope.outcomes === envelope.requiredOutcomes
      && expected?.schema === 'activation-native-stats/v1' && expected.scope === 'represented-full-transition'
      && expected.minimum === false && expected.outcomes?.length === envelope.requiredOutcomes
      && createHash('sha256').update(JSON.stringify(expected)).digest('hex') === source.expectedDigest;
  }
  if (envelope?.rootSource?.scope === 'physical-card-play-native-stats') {
    const source = envelope.rootSource, action = plan.steps?.find(a => a.kind === (source.actionKind ?? 'play') && a.entityId === source.sourceEntityId && a.cardId === source.sourceCardId);
    const reward = action?.tripleExpected, proof = plan.foundationProof,
      goldenEndpoint = source.expected?.scope === 'known-prefix-only' && envelope.terminalObservation === true
        && action === plan.steps?.at(-1) && action?.kind === 'play' && reward?.stage === 'golden-play'
        && reward.source?.id === action.entityId && reward.source.cardId === action.cardId && reward.reward?.entitled === true
        && proof?.closed === true && proof.steps?.at(-1)?.boardSize === proof.boardMax
        && plan.resourceOutcome?.boardSize === proof.boardMax;
    return envelope.scope === 'admissible-not-probabilistic' && envelope.completeEnumeration === true
      && envelope.sameActionInEveryState === true && envelope.commonResourceShape === true
      && envelope.outcomes > 0 && envelope.outcomes === envelope.requiredOutcomes
      && (source.expected?.scope === 'represented-full-transition' || goldenEndpoint)
      && isDeepStrictEqual(action?.playedCardStatsExpected, source.expected);
  }
  if (plan?.observedRefillPolicy) return completeObservedRefill(plan);
  if (envelope?.rootSource?.scope === 'current-owned-purchase-growth') {
    const root = envelope.rootSource, action = plan.steps?.find(a => a.kind === 'buy' && a.entityId === root.expected?.purchase?.id);
    return envelope.scope === 'admissible-not-probabilistic' && envelope.completeEnumeration === true
      && envelope.sameActionInEveryState === true && envelope.commonResourceShape === true
      && envelope.outcomes > 0 && envelope.outcomes === envelope.requiredOutcomes && envelope.outcomes === root.completeOutcomes
      && isDeepStrictEqual(action?.purchaseGrowthExpected, root.expected);
  }
  if (envelope?.rootSource?.scope === 'complete-shark-sale-native-outcomes') {
    const root = envelope.rootSource, index = plan.steps?.findIndex(a => a.kind === 'sell' && a.entityId === root.sourceEntityId
      && a.cardId === root.sourceCardId), allowed = root.ownedContinuationEntityIds;
    return envelope.scope === 'admissible-not-probabilistic' && envelope.completeEnumeration === true
      && envelope.sameActionInEveryState === true && envelope.ownedContinuationsOnly === true
      && envelope.outcomes > 0 && envelope.outcomes === envelope.requiredOutcomes && envelope.outcomes === root.completeOutcomes
      && index >= 0 && SHARK_SALE_IDS.has(root.sourceCardId) && Array.isArray(allowed)
      && plan.steps.slice(index + 1).every(a => allowed.includes(a.entityId));
  }
  if (envelope?.rootSource?.scope === 'complete-current-consume-outcomes') {
    const action = plan.steps?.at(-1), source = envelope.rootSource,
      expected = action?.consumeActivationExpected ?? (action?.kind === 'play' && action.targetBuffExpected?.scope === 'fixed-SDK-target-guaranteed-floor'
        ? action.targetBuffExpected : null);
    return envelope.scope === 'admissible-not-probabilistic' && envelope.completeEnumeration === true
      && envelope.terminalObservation === true && envelope.sameActionInEveryState === true
      && envelope.outcomes > 0 && envelope.outcomes === envelope.requiredOutcomes
      && envelope.requiredOutcomes === source.completeOutcomes && source.primaryOutcomes === expected?.outcomeCount
      && expected.selection === 'admissible-not-probabilistic'
      && (action.kind === 'activate' && action.consumeActivationExpected || action.kind === 'play'
        && source.actionKind === 'play' && expected?.kind === 'consume-tavern-minion-lower-bound')
      && action.entityId === source.sourceEntityId && action.cardId === source.sourceCardId
      && createHash('sha256').update(JSON.stringify(expected)).digest('hex') === source.expectedDigest;
  }
  const source = (plan?.steps || []).find(a => a.kind === 'sell' && a.entityId === envelope?.rootSource?.sourceEntityId && a.derylHatSaleExpected);
  return envelope?.scope === 'admissible-not-probabilistic'
    && envelope.completeEnumeration === true && envelope.outcomes > 0 && envelope.outcomes === envelope.requiredOutcomes
    && envelope.commonResourceShape === true && envelope.sameActionInEveryState === true
    && envelope.rootSource?.scope === 'current-owned-hat-sale' && source
    && isDeepStrictEqual(envelope.rootSource, source.derylHatSaleExpected);
}

module.exports = {
  SHARK_SALE_IDS,
  scope,
  spellSaleScope,
  deathSpellScope,
  ownedSpellPrefix,
  matchesOwnedSpellPrefix,
  completeObservedRefill,
  completeAdmissiblePrefix,
};
