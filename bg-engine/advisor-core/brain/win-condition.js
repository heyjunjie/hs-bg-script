'use strict';

// The win condition is the route the planner is actually committing to. It is
// derived before candidate generation so plans can be judged by whether they
// advance it, not labelled afterwards.
function deriveWinCondition(compositions, preferredRouteId = null) {
  const list = Array.isArray(compositions) ? compositions.filter(Boolean) : [];
  // A route advised by the online layer is still only a preference: it must
  // exist locally and remain available before it can steer candidates.
  const preferred = preferredRouteId
    ? list.find(row => row.id === preferredRouteId && row.available !== false)
    : null;
  const route = preferred
    || list.find(row => row.phase === 'committed' && row.available !== false)
    || list.find(row => row.phase === 'assembling' && row.available !== false)
    || list.find(row => row.available !== false && row.coverage?.status !== 'unavailable')
    || null;
  if (!route) return null;
  return {
    routeId: route.id,
    name: route.name || route.id,
    phase: route.phase || 'open',
    missingCoreCardIds: [...new Set((route.missingCore || []).flatMap(group => group.cardIds || []))],
    keyCardIds: [...new Set((route.ownedCore || []).flatMap(group => group.cardIds || []))],
    axes: route.strategyScores || null,
  };
}

function planRouteBonus(board, ctx, winCondition) {
  return 0;
}

// Single-owner route priority (DIRECTOR-REVIEW D01).
//
// The route-opportunity diagnostic hint applies to ONE action only: the
// acquisition ('buy'). Buying a route core already reflects the hand/route
// opportunity value (see brain.routePurchaseBonus, the stage-aware
// purchase-time valuation), so deploying it ('play') or selling it ('sell')
// must not re-claim the same missing-core bonus. Previously this helper
// returned +0.6 for both buy and play of a missing core (a buy->play plan
// therefore carried 1.2 of route priority) and +0.15 for selling an owned
// core. Now only the buy action carries this diagnostic hint value;
// play/sell/activate return 0, and the route tag is still recorded
// (provenance) only where the hint is actually present. This value is NOT
// accumulated into candidate.utility (see recruit-candidates.js); the real
// route value is owned by brain.routePurchaseBonus plus terminal/growth
// evaluation, so it is a diagnostic hint, not a second scoring number.
function candidateRoutePriority(candidate, winCondition) {
  if (!winCondition) return 0;
  if (candidate?.action?.kind !== 'buy') return 0;
  const id = candidate?.action?.cardId || candidate?.addHand?.cardId
    || candidate?.addBoard?.cardId;
  if (!id) return 0;
  if ((winCondition.missingCoreCardIds || []).includes(id)) return 0.6;
  if ((winCondition.keyCardIds || []).includes(id)) return 0.15;
  return 0;
}

module.exports = { deriveWinCondition, planRouteBonus, candidateRoutePriority };
