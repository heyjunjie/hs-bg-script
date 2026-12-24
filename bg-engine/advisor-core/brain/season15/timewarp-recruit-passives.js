'use strict';

// Season 15 (37.2.0.260747) Step 3 MODULE E: bounded recruit-phase models for
// the 28 Timewarp passive / battlecry / sell / refresh minions that have no
// dedicated upstream SDK implementation (only BG34_Giant_035 has a spellcraft
// token implementation). This is a LEAF module: printed numeric slots come from
// the pinned catalog, observed slots win, unobserved values are never invented,
// and per-event trigger legality is modelled with explicit receipts.
// BG34_Giant_591 / _G bind the real src/data/season15-yogg-wheel.js rule.
const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { wheelRule } = require('../../data/season15-yogg-wheel');

// [cardId, trigger, kind, amountSlots, targetScope, requiresReceipt]
const RAW = [
  ['BG34_Giant_038', 'refresh', 'golden-highest-tier-after-refresh-count', [1, 2], 'SHOP', true],
  ['BG34_Giant_039', 'turn-start', 'triple-reward-if-survived', [], 'SELF', true],
  ['BG34_Giant_586', 'refresh', 'frozen-elemental-offer', [], 'SHOP', false],
  ['BG34_Giant_589', 'refresh', 'pirate-offer', [], 'SHOP', false],
  ['BG34_Giant_591', 'turn-start', 'yogg-wheel-spin', [], 'SELF', true],
  ['BG34_Giant_602', 'turn-start', 'hero-power-buddy', [], 'HAND', false],
  ['BG34_Giant_671', 'turn-start', 'minor-timewarp-transform-once-per-turn', [], 'SELF', true],
  ['BG37_Giant_170', 'sell', 'magnetic-satellite-with-keywords', [], 'HAND', true],
  ['BG37_Giant_815', 'play-minion', 'quilboar-blood-gem', [1, 2], 'SELF', false],
  ['BG37_Giant_835', 'play-minion', 'random-elemental-invocation', [], 'TARGET', false],
  ['BG37_Giant_895', 'sell', 'discover-dark-gift-tier', [1], 'HAND', true],
  ['BG34_Giant_006', 'play-minion', 'elemental-self-growth-escalating', [1, 2], 'SELF', false],
  ['BG34_Giant_032', 'play-minion', 'elemental-shop-permanent-growth', [1, 2], 'SHOP', false],
  ['BG34_Giant_035', 'spellcraft', 'grant-divine-shield', [], 'TARGET', false],
  ['BG34_Giant_311', 'consume', 'inherit-consumed-stats', [], 'SELF', true],
  ['BG34_Giant_313', 'refresh', 'two-buffed-demon-offers', [1], 'SHOP', false],
  ['BG34_Giant_333', 'sell', 'random-tier-seven-minions', [1], 'HAND', true],
  ['BG34_Giant_777', 'buy', 'inherit-elemental-stats', [], 'SELF', true],
  ['BG34_Giant_801', 'hand-passive', 'murloc-stat-growth', [1, 2], 'SELF', true],
  ['BG34_PreMadeChamp_011', 'buy', 'demon-board-growth', [1, 2], 'BOARD', false],
  ['BG34_PreMadeChamp_049', 'play-minion', 'murloc-hand-board-growth', [1, 2], 'HAND_AND_BOARD', false],
  ['BG34_PreMadeChamp_065', 'play-minion', 'pirate-board-growth', [1, 2], 'BOARD', false],
  ['BG34_PreMadeChamp_083', 'play-minion', 'undead-permanent-attack', [1], 'BOARD', false],
  ['BG37_Giant_233', 'refresh', 'replace-low-tier-offers-with-bounties', [], 'SHOP', false],
  ['BG37_Giant_500', 'play-minion', 'trigger-deathrattle-and-rally', [], 'TARGET', true],
  ['BG37_Giant_503', 'spell-cast', 'next-refresh-demon-feed', [1], 'SHOP', false],
  ['BG37_Giant_811', 'blood-gem', 'temporary-resilient-per-turn', [1, 2], 'TARGET', true],
  ['BG37_Giant_902', 'play-card', 'same-or-higher-tier-growth', [1, 2], 'BOARD', true],
];

const UPSTREAM_IMPL = Object.freeze({
  BG34_Giant_035: 'cards/impl/spellcraft/timewarped-crown.js',
});
const WHEEL_IDS = new Set(['BG34_Giant_591', 'BG34_Giant_591_G']);
const NEXT_REFRESH_FEED_IDS = new Set(['BG37_Giant_503', 'BG37_Giant_503_G']);
const WHEEL_BOUNDARY = 'active-wheel-result-membership-and-sampling-unobserved';

function buildProfiles() {
  const catalog = seasonCardData(SEASON_15_BUILD).catalog;
  const result = new Map();
  for (const [cardId, trigger, kind, amountSlots, targetScope, requiresReceipt] of RAW) {
    for (const [id, golden] of [[cardId, false], [cardId + '_G', true]]) {
      const record = catalog.records[id];
      if (!record) continue;
      const printed = (record.printed?.scriptSlots || []).map(value => Number.isFinite(value) ? value : null);
      result.set(id, Object.freeze({
        cardId: id, trigger, kind, targetScope, requiresReceipt, golden,
        amountSlots: Object.freeze([...amountSlots]),
        printed: Object.freeze(printed),
        amountDefaults: Object.freeze(Object.fromEntries(amountSlots.map(slot => [slot, printed[slot - 1] ?? null]))),
        upstream: UPSTREAM_IMPL[cardId] || null,
        wheel: WHEEL_IDS.has(id) ? wheelRule(id) : null,
      }));
    }
  }
  return result;
}

let cached;
function profiles() { return cached ?? (cached = buildProfiles()); }
function profileFor(cardId) { return profiles().get(cardId) || null; }

// An observed script slot wins; otherwise the printed value is used but flagged
// as unobserved. Nothing is guessed when the printed slot itself is missing.
function observeSlots(entity, profile) {
  const tags = entity?.tags || {};
  const amounts = {};
  for (const slot of profile.amountSlots) {
    const key = 'TAG_SCRIPT_DATA_NUM_' + slot;
    const observed = Number.isFinite(tags[key]);
    amounts[slot] = Object.freeze({ value: observed ? tags[key] : profile.amountDefaults[slot], observed });
  }
  return Object.freeze(amounts);
}

// Event legality: matching trigger, observed event, a receipt when the effect
// needs one, and any declared minimum count.
function canTrigger(event, profile) {
  if (!event || event.type !== profile.trigger || event.observed === false) return false;
  if (profile.requiresReceipt && !event.receipt) return false;
  if (Number.isFinite(event.minCount)
    && (!Number.isFinite(event.count) || event.count < event.minCount)) return false;
  return true;
}

function boundariesFor(profile) {
  return Object.freeze([
    ...(profile.upstream ? [] : ['upstream-sdk-implementation-absent']),
    ...(profile.wheel ? [WHEEL_BOUNDARY] : []),
    'natural-input-and-receipt-unobserved',
  ]);
}

// Bounded state transition: never claims a resolved outcome, only the modelled
// trigger, observed-vs-printed amounts, target scope and open boundaries.
function boundedTransition(event, entity, profile) {
  return Object.freeze({
    cardId: profile.cardId, trigger: profile.trigger, kind: profile.kind,
    allowed: canTrigger(event, profile), amounts: observeSlots(entity, profile),
    targetScope: profile.targetScope,
    wheel: profile.wheel ? Object.freeze({ source: 'src/data/season15-yogg-wheel.js',
      eventCount: profile.wheel.triggers?.length || 0 }) : null,
    boundaries: boundariesFor(profile),
  });
}

function nextRefreshFeed(entity, draft, card) {
  const owner = draft.playerId, profile = profileFor(entity.cardId);
  if (card?.clientBuild !== SEASON_15_BUILD || card.id !== entity.cardId || !profile
    || entity.tags?.CONTROLLER !== owner || entity.tags.ZONE !== 'PLAY' || entity.tags.CARDTYPE !== 'MINION') return null;
  const amount = require('../../data/current-script-slots').read(entity, 1).value;
  return { kind: 'next-refresh-demon-feed', sourceEntityId: entity.id ?? entity.entityId,
    sourceCardId: entity.cardId, owner, due: 'next-refresh',
    count: Number.isSafeInteger(amount) && amount > 0 ? amount : null,
    lifetime: 'next-refresh', actualGainConfirmed: false };
}

const REFLECTOR_IDS = new Set(['BG37_Giant_896', 'BG37_Giant_896_G']);
module.exports = { RAW, UPSTREAM_IMPL, WHEEL_IDS, WHEEL_BOUNDARY, REFLECTOR_IDS,
  profiles, profileFor, observeSlots, canTrigger, boundariesFor, boundedTransition, NEXT_REFRESH_FEED_IDS, nextRefreshFeed };
