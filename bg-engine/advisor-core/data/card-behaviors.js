'use strict';

// Exact-card combat behaviors verified against the installed Battlegrounds
// card snapshot. Keep the list narrow: hand effects can be harmful if guessed.
const HAND_COMBAT_BEHAVIORS = Object.freeze({
  BG26_137: Object.freeze({
    cardId: 'BG26_137',
    kind: 'grow-in-hand-for-murloc-payoff',
    valueBonus: 0.5,
    preserveInHand: true,
    coverage: 'installed-card-data-verified',
  }),
  BG26_137_G: Object.freeze({
    cardId: 'BG26_137_G',
    kind: 'grow-in-hand-for-murloc-payoff',
    valueBonus: 0.8,
    preserveInHand: true,
    coverage: 'installed-card-data-verified',
  }),
  BG32_330: Object.freeze({
    cardId: 'BG32_330',
    kind: 'summon-copy-from-hand',
    copyStatsMultiplier: 1,
    valueBonus: 0.7,
    preserveInHand: true,
    coverage: 'installed-card-data-verified',
  }),
  BG32_330_G: Object.freeze({
    cardId: 'BG32_330_G',
    kind: 'summon-copy-from-hand',
    copyStatsMultiplier: 2,
    valueBonus: 1.0,
    preserveInHand: true,
    coverage: 'installed-card-data-verified',
  }),
});

// Card-value additions for Tavern Spells whose payoff scales with the current
// board. Keep this exact-ID based until the reference feed exposes a reliable
// structured effect for all-friendly buffs.
const TAVERN_SPELL_VALUE_PROFILES = Object.freeze({
  BG36_301t: Object.freeze({
    cardId: 'BG36_301t',
    kind: 'all-friendly-stats',
    attack: 1,
    health: 1,
    valuePerMinion: 0.25,
    maxValue: 2.0,
    coverage: 'current-reference-card-text-and-live-effect-verified',
  }),
  BG28_604: Object.freeze({
    cardId: 'BG28_604',
    kind: 'tribe-global-stat',
    race: 'UNDEAD',
    attack: 5,
    valuePerMinion: 0.35,
    maxValue: 2.0,
    coverage: 'current-reference-card-text-and-live-patch-data-verified',
  }),
});

const TARGETED_MINION_VALUE_PROFILES = Object.freeze({
  BG28_303: Object.freeze({
    cardId: 'BG28_303',
    kind: 'copy-friendly-tribe',
    race: 'UNDEAD',
    valueWithTarget: 0.65,
    valuePerAdditionalTarget: 0.12,
    maxValue: 1.0,
    coverage: 'current-reference-card-text-and-live-legal-targets-verified',
  }),
  BG28_303_G: Object.freeze({
    cardId: 'BG28_303_G',
    kind: 'copy-friendly-tribe',
    race: 'UNDEAD',
    valueWithTarget: 1.0,
    valuePerAdditionalTarget: 0.15,
    maxValue: 1.35,
    coverage: 'current-reference-card-text-and-live-legal-targets-verified',
  }),
});

function handCombatBehavior(cardId) {
  return HAND_COMBAT_BEHAVIORS[cardId] || null;
}

function shouldPreserveInHand(cardId, board, cardFor = () => null) {
  const behavior = handCombatBehavior(cardId);
  if (!behavior || !behavior.preserveInHand) return false;
  const boardSize = Array.isArray(board) ? board.length : board;
  if (behavior.kind === 'grow-in-hand-for-murloc-payoff') {
    if (!Array.isArray(board)) return false;
    const {active}=require('./observed-values');
    return board.some(e => /^BG34_140(?:_G)?$/.test(e.cardId) && active(e)
      && require('./current-patch-rules').flightyScoutRule(cardFor(e.cardId)))
      || board.some(e => /^BG26_354(?:_G)?$/.test(e.cardId)&&active(e))
      || boardSize < 7 && board.some(e => /^BG27_556(?:_G)?$/.test(e.cardId)&&active(e));
  }
  // Flighty Scout's hand trigger summons a copy. Once all seven board slots
  // are occupied, keeping it in hand cannot produce that combat body.
  return !Number.isFinite(boardSize) || boardSize < 7;
}

function tavernSpellValueBonus(cardId, ctx, racesFor = () => []) {
  const profile = TAVERN_SPELL_VALUE_PROFILES[cardId];
  if (!profile) return 0;
  if (profile.kind === 'all-friendly-stats') {
    return Math.min(profile.maxValue, (ctx && ctx.board ? ctx.board.length : 0) * profile.valuePerMinion);
  }
  if (profile.kind === 'tribe-global-stat') {
    const entities = [...(ctx.board || []), ...(ctx.hand || [])];
    const count = entities.filter(entity => racesFor(entity.cardId).includes(profile.race)).length;
    return Math.min(profile.maxValue, count * profile.valuePerMinion);
  }
  return 0;
}

function targetedMinionValueBonus(cardId, ctx, racesFor) {
  const profile = TARGETED_MINION_VALUE_PROFILES[cardId];
  if (!profile || profile.kind !== 'copy-friendly-tribe') return 0;
  const count = ctx.board.filter(entity => racesFor(entity.cardId).includes(profile.race)).length;
  if (!count) return 0;
  return Math.min(profile.maxValue, profile.valueWithTarget + (count - 1) * profile.valuePerAdditionalTarget);
}

module.exports = {
  HAND_COMBAT_BEHAVIORS,
  TARGETED_MINION_VALUE_PROFILES,
  TAVERN_SPELL_VALUE_PROFILES,
  handCombatBehavior,
  shouldPreserveInHand,
  tavernSpellValueBonus,
  targetedMinionValueBonus,
};
