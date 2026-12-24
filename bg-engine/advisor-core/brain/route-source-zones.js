'use strict';

// DIRECTOR-D10/D11: the guide's typed coreGroups already know the REAL zone of
// each ring: PLAY for deployed capability, HAND for a held/deployment source.
// Legacy routeProgress treated board+hand as one owned set, so a held, silenced
// or dormant core filled the same ring as an active board copy.
//
// This module is the single read-only projection of that source graph. It does
// not add a second table: card ids, roles and zones come from
// local-battleground-guides.json, the same catalog guide-strategy.js assesses.
const catalog = require('../data/local-battleground-guides.json');
const base = cardId => catalog.aliases[cardId] || cardId;

// Tri-state activity from the existing current-activity projection:
//   true  -> explicitly silenced/dormant (known inactive)
//   false -> explicitly 0 / complete-current-visible zero-default (known active)
//   null  -> no activity evidence (UNKNOWN; never coerced to active or 0)
const activity = require('../data/current-activity');
function stateOf(e) {
  const tagS = activity.read(e, 'SILENCED').value;
  const tagD = activity.read(e, 'DORMANT').value;
  const s = typeof e?.silenced === 'boolean' ? e.silenced : tagS;
  const d = typeof e?.dormant === 'boolean' ? e.dormant : tagD;
  if (s == null || d == null) return null;
  return { silenced: s, dormant: d, active: !s && !d };
}
const active = e => stateOf(e)?.active === true;

// Guide roles → route-matrix rings. The source role is a STRUCTURAL fact, not a
// claim of permanent stat growth:
//  · `payoff` is the route's payoff carrier (BG36_102 dbf131702: damage after
//    attacking). It stays `payoff`, unvalued by the growth matrix.
//  · `growth` is projected from the frozen card effect: a permanent stat
//    producer is `growth`; a combat trigger/spell source (BG36_241 dbf132953:
//    Divine Shield + Rally cast 威猛龙息) is `trigger`, not permanent growth.
//  · `protection` is a body, not a ring.
const ROLE_MAP = {
  multiplier: 'multiplier', retention: 'retain', supply: 'resource',
  generator: 'generator', scaler: 'scaler', compounder: 'compounder',
  resource: 'resource', payoff: 'payoff', protection: 'body',
};
const SEMANTICS = require('../data/card-semantics.json').cards || {};
const semantics = cardId => SEMANTICS[cardId] || SEMANTICS[String(cardId || '').replace(/_G$/, '')] || null;
function permanentGrowth(cardId) {
  const s = semantics(cardId);
  if (!s) return false;
  if (Number.isFinite(s.statPerProc) && s.statPerProc > 0) return true;
  return (s.effects || []).some(e => ['gainStats', 'buffOthers', 'buffSelf', 'scaling'].includes(e));
}
function projectRole(group, cardId) {
  if (!group) return null;
  if (group.role === 'growth') return permanentGrowth(cardId) ? 'growth' : 'trigger';
  return ROLE_MAP[group.role] || null;
}

let BY_NAME = null;
function routesByName() {
  if (!BY_NAME) {
    BY_NAME = new Map();
    for (const route of catalog.routes || []) BY_NAME.set(route.name, route);
  }
  return BY_NAME;
}
function coreGroups(routeName) {
  const route = routesByName().get(routeName);
  return (route && route.coreGroups) || [];
}
function sourceGroup(routeName, cardId) {
  const route = routesByName().get(routeName);
  if (!route || !cardId) return null;
  const cid = base(cardId);
  for (const g of route.coreGroups || []) {
    if ((g.cardIds || []).includes(cid)) return g;
  }
  return null;
}
function sourceRole(routeName, cardId) {
  return projectRole(sourceGroup(routeName, cardId), cardId);
}
// State of ONE owned entity for this route's source graph.
//   effective: in the source zone and active (capability currently deployed)
//   held:      a PLAY-zone ring held in HAND and deployable (opportunity only)
//   inactive:  explicitly silenced/dormant (known not running)
//   misplaced: in the wrong zone for its source ring (e.g. HAND ring on board)
//   unknown:   no activity tags at all — keep unknown, never coerce to inactive
function entityState(routeName, entity, zoneHint) {
  const g = sourceGroup(routeName, entity?.cardId);
  // With no typed source group, the real capability zone is the deployed board,
  // not "wherever the card currently is". A HAND copy is therefore `held`, not
  // effective (Brann in hand does not make Battlecries repeat). Source groups
  // that legitimately require HAND (e.g. BG26_137) keep their HAND zone.
  const expected = g?.zone || 'PLAY';
  const zone = entity?.tags?.ZONE ?? entity?.zone ?? zoneHint ?? null;
  if (!entity?.tags) return { group: g?.id || null, role: projectRole(g, entity?.cardId),
    expectedZone: expected, zone, state: 'unknown', activity: null };
  const act = stateOf(entity);
  if (act == null) {
    return { group: g?.id || null, role: projectRole(g, entity?.cardId),
      expectedZone: expected, zone, state: 'unknown', activity: null };
  }
  if (!act.active) {
    return { group: g?.id || null, role: projectRole(g, entity?.cardId),
      expectedZone: expected, zone, state: 'inactive', activity: act };
  }
  // A PLAY ring held in HAND is deployable but not running. Check before the
  // zone mismatch: HAND is the correct HOLDING zone, just not the active one.
  if (zone === 'HAND' && expected === 'PLAY') {
    return { group: g?.id || null, role: projectRole(g, entity?.cardId),
      expectedZone: expected, zone, state: 'held', activity: act };
  }
  if (zone && zone !== expected) {
    return { group: g?.id || null, role: projectRole(g, entity?.cardId),
      expectedZone: expected, zone, state: 'misplaced', activity: act };
  }
  return { group: g?.id || null, role: projectRole(g, entity?.cardId),
    expectedZone: expected, zone, state: 'effective', activity: act };
}

module.exports = { coreGroups, sourceGroup, sourceRole, entityState, active, stateOf, ROLE_MAP, projectRole, base };
