'use strict';

const { baseCard } = require('./stats');

// Patch 36.6 added a discard-and-Deity archetype. Keep its interaction map in
// source control: the live card/stat feeds provide data, not decision rules.
const DISCARD_ENABLERS = new Set([
  'BG36_099', // Brain Rotter: discard for Deity stats
  'BG36_300', // N'raqi Frostcaller: discard to improve Tavern Spell buffs
  'BG36_311', // Abyssal Envoy: discard for Tavern spells
  'BG36_312', // Mindbending Recruiter: discard for an Aberration
  'BG36_320', // Mysterious K'Thir: consumes Tavern spells at end of turn
]);

const DISCARD_PAYOFFS = new Set([
  'BG36_097', // Mindbender Ghur'sha
  'BG36_106', // Cutthroat K'Thir
  'BGFYM_005', // Harbinger Aph'lass
  'BG36_320',
]);

const SPELL_SOURCES = new Set([
  'BG36_100', // sells for Tavern spells; playing one discards the other
  'BG36_101', // deathrattle generates a Tavern spell
  'BG36_112', // Battlecry generates Sludge Corrosion
  'BG36_115', // deathrattle generates Sludge Corrosion
  'BG36_311', // discard generates Tavern spells
]);

const SPELL_PAYOFFS = new Set([
  'BG36_108', // Tavern spells buff this and the Deity
  'BG36_111', // Tavern spells buff the board and Deity
  'BG36_300', // improves Tavern Spell buffs for the rest of the game
  'BG36_318', // improves its Deity Deathrattle with Tavern Spells
]);

const YSHAARJ_DEATH_PAYOFFS = new Set([
  'BG36_098', 'BG36_101', 'BG36_113', 'BG36_115', 'BG36_318',
]);

const CTHUN_DEITY_BUFFERS = new Set([
  'BG36_097', 'BG36_099', 'BG36_106', 'BG36_110', 'BG36_300', 'BGFYM_005',
]);

const countSet = (entities, ids) => entities.filter(entity => ids.has(baseCard(entity.cardId))).length;
const cap = (value, max) => Math.min(value, max);
const FODDER_ABERRATION_TOKENS = new Set(['BGFYM_002t']);
const hasAberrationRace = races => races.includes('ABERRATION') || races.includes('ALL');

function aberrationPlan(ctx, racesFor, cardFor = null) {
  const deity = ctx.board.find(entity => ['BGFYM_000', 'BGFYM_011'].includes(baseCard(entity.cardId)));
  return {
    boardCount: ctx.board.filter(entity => hasAberrationRace(racesFor(entity.cardId))).length,
    discardEnablers: countSet(ctx.board, DISCARD_ENABLERS),
    discardPayoffs: countSet(ctx.board, DISCARD_PAYOFFS),
    spellSources: countSet(ctx.board, SPELL_SOURCES),
    spellPayoffs: countSet(ctx.board, SPELL_PAYOFFS),
    handCards: ctx.hand.length,
    handSpells: ctx.hand.filter(entity => entity.tags && entity.tags.CARDTYPE === 'SPELL').length,
    deity: ctx.deity?.identityKnown
      ? ctx.deity.cardId : deity ? baseCard(deity.cardId) : null,
    boardDeity: deity ? baseCard(deity.cardId) : null,
    deityStats: ctx.deity || null,
  };
}

function aberrationStrategyBonus(entity, ctx, racesFor, plan = aberrationPlan(ctx, racesFor), cardFor = null) {
  const id = baseCard(entity.cardId);
  if (FODDER_ABERRATION_TOKENS.has(id)) return 0;
  const isAberration = hasAberrationRace(racesFor(entity.cardId));
  let bonus = 0;

  // Light early-game invitation; the bonus grows only after the board commits.
  if (isAberration) bonus += plan.boardCount === 0 ? 0.08 : cap(0.16 + 0.10 * plan.boardCount, 0.52);

  if (DISCARD_PAYOFFS.has(id)) {
    bonus += cap(0.20 * plan.discardEnablers + 0.06 * Math.max(0, plan.handCards - 1), 0.50);
  }
  if (DISCARD_ENABLERS.has(id)) {
    bonus += cap(0.18 * plan.discardPayoffs + 0.08 * plan.boardCount, 0.44);
  }
  if (SPELL_PAYOFFS.has(id)) {
    bonus += cap(0.22 * plan.spellSources + 0.08 * plan.handSpells, 0.56);
  }
  if (SPELL_SOURCES.has(id)) {
    bonus += cap(0.16 * plan.spellPayoffs + 0.06 * plan.handSpells, 0.40);
  }

  // Preserve the old board-dependent rating. Global God identity is useful
  // telemetry, but does not prove an awakening or a combat stat payoff.
  const strategyDeity = Object.hasOwn(plan, 'boardDeity') ? plan.boardDeity : plan.deity;
  if (strategyDeity === 'BGFYM_000' && CTHUN_DEITY_BUFFERS.has(id)) bonus += 0.18;
  const deathPayoff = YSHAARJ_DEATH_PAYOFFS.has(id)
    && (id !== 'BG36_115' || (cardFor ? cardFor(entity.cardId)?.mechanics?.includes('DEATHRATTLE') : true));
  if (strategyDeity === 'BGFYM_011' && deathPayoff && !entity.tags?.SILENCED) bonus += 0.18;

  return Number(bonus.toFixed(3));
}

module.exports = { aberrationPlan, aberrationStrategyBonus };
