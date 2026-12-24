'use strict';

const { projectKnownSpellQuality } = require('../activation-model');
const { inspectPrimarySpell, withCurrentTier } = require('../tavern-spell-primary');
const { effectProfile, withObservedBuffAmounts } = require('../../data/effects');
const { primaryUseEstimate } = require('../activation-gem-payout');
const { tavernSpellQuality } = require('../../data/season15-combat-spell-quality');

const forms = (...ids) => ids.flatMap(id => [id, id + '_G']);
const families = [
  { name: 'tavernSpell', fields: [
    { field: 'tavernSpellQualityIncreases', sources: forms(...tavernSpellQuality.map(({ cardId }) => cardId)) },
    { field: 'tavernSpellHealthGrowth', sources: forms('BG33_924') },
  ] },
  { name: 'bloodGem', fields: [
    { field: 'gemsplitterQualityIncreases', sources: forms('BG34_Giant_644') },
    { field: 'gemQualityIncreases', sources: forms('BG34_Giant_305') },
    { field: 'piperQualityIncreases', sources: forms('BG34_Giant_069') },
  ] },
];
const zero = { attack: 0, health: 0 };
const pairs = ['TavernSpellAttackBuff', 'TavernSpellHealthBuff'];
const entityId = entity => entity.id ?? entity.entityId;

function supported(input) {
  return input.gameState.clientBuild === 260747 && input.gameState.battlegroundMode === 'solo'
    && input.playerBoard.board.some(entity => families.some(family => family.fields.some(row => row.sources.includes(entity.cardId))));
}

function summarize(samples, input) {
  const detail = {};
  const roster = new Set(input.playerBoard.board.map(entity => entity.cardId));
  for (const { name, fields } of families) {
    const required = fields.filter(row => row.sources.some(source => roster.has(source)));
    if (!required.length && !fields.some(({field}) => samples.some(sample => Array.isArray(sample[field])))) continue;
    if (samples.some(sample => sample.nextRecruitPossible === true
      && required.some(({field}) => !Array.isArray(sample[field])))) {
      detail[name] = { expectedAttack: null, expectedHealth: null, outcomes: [], status: 'unmodeled', actualGainConfirmed: false };
      continue;
    }
    const outcomes = samples.map(sample => {
      if (sample.nextRecruitPossible !== true) return { ...zero, events: [] };
      const events = fields.flatMap(({field}) => sample[field] ?? []);
      return { attack: events.reduce((total, event) => total + (event.attack ?? 0), 0),
        health: events.reduce((total, event) => total + (event.health ?? 0), 0), events };
    });
    detail[name] = {
      expectedAttack: outcomes.reduce((total, outcome) => total + outcome.attack, 0) / samples.length,
      expectedHealth: outcomes.reduce((total, outcome) => total + outcome.health, 0) / samples.length,
      outcomes, actualGainConfirmed: false,
    };
  }
  return detail;
}

function gemOutcomes(samples, quality, isBloodGemKind) {
  const grouped = new Map();
  for (const [index, { attack, health }] of (quality?.outcomes ?? []).entries()) {
    if (!(attack || health)) continue;
    const { retainedGemHand: hand, resources } = samples[index];
    const newGems = resources?.filter(row => isBloodGemKind(row.kind)).length ?? 0;
    const key = JSON.stringify([attack, health, newGems, hand]);
    const outcome = grouped.get(key) ?? { hand, count: 0, attack, health, newGems };
    outcome.count++;
    grouped.set(key, outcome);
  }
  return [...grouped.values()];
}

function knownSpellUse(context, spell, baseline, cardFor, cards) {
  const profile = withCurrentTier(withObservedBuffAmounts(effectProfile(spell.cardId, cards), spell), context);
  const effect = profile?.effect;
  if (profile?.executionReady === false || !['stats', 'stats-all-friendly', 'stats-leftmost-friendly'].includes(effect?.kind)
    || effect.duration !== 'permanent') return null;
  const binding = inspectPrimarySpell(context, effect, spell, cardFor);
  if (binding.status !== 'bound' || binding.source.nativeRecipients) return null;
  const targetSets = effect.kind === 'stats-all-friendly' ? [context.board.map(entityId)]
    : effect.kind === 'stats-leftmost-friendly' ? [context.board.slice(0, 1).map(entityId)] : null;
  return primaryUseEstimate(context, 1, { attack: binding.source.attack, health: binding.source.health }, baseline,
    { cardFor, targetSets, targeted: effect.kind === 'stats', currentRecruit: false });
}

function tavernUse(context, cards, samples, quality) {
  const report = { value: 0, opportunities: [], unpriced: [],
    scope: 'conditional marginal primary use of one retained Tavern Spell', actualGainConfirmed: false };
  if (!quality || !(quality.expectedAttack || quality.expectedHealth)) return report;
  if (!context) return { ...report, unpriced: ['combat-tavern-spell-next-recruit-context-unbound'] };
  const expired = require('../hero-current-stats').expireTurnEffects(context, { cards });
  if (expired.status !== 'modeled' || expired.startEvents?.length)
    return { ...report, unpriced: ['combat-tavern-spell-next-recruit-start-effects-unbound'] };
  const ctx = expired.nextState, cardFor = id => cards.getCard(id, false);
  const baseline = { tempo: require('../board-value').evaluateBoardTempo(ctx.board, { ...ctx, cards, projectEndTurn: false }) };
  const distributions = new Map();
  for (const [index, { attack, health }] of quality.outcomes.entries()) {
    if (!(attack || health)) continue;
    const retained = samples[index].retainedTavernSpells;
    if (retained == null) {
      report.unpriced.push('combat-tavern-spell-retained-hand-unbound');
      continue;
    }
    const key = JSON.stringify([attack, health, retained]);
    const outcome = distributions.get(key) ?? { attack, health, retained, count: 0 };
    outcome.count++;
    distributions.set(key, outcome);
  }
  for (const { attack, health, retained, count } of distributions.values()) {
    const hand = ctx.hand.filter(spell => retained.some(row => row.entityId === entityId(spell) && row.cardId === spell.cardId));
    const assumed = { ...ctx, hand, shop: [] };
    projectKnownSpellQuality(assumed, { [pairs[0]]: attack, [pairs[1]]: health }, cardFor);
    let best = null;
    for (const spell of hand) {
      const projected = assumed.hand.find(row => entityId(row) === entityId(spell));
      const before = knownSpellUse(ctx, spell, baseline, cardFor, cards);
      const after = knownSpellUse(assumed, projected, baseline, cardFor, cards);
      if (!before || !after || !after.targetEntityIds.length) continue;
      const value = Math.max(0, after.value - before.value);
      if (!best || value > best.value) best = { entityId: entityId(spell), cardId: spell.cardId,
        targetEntityIds: after.targetEntityIds, value };
    }
    if (!best) {
      report.unpriced.push('combat-tavern-spell-next-recruit-use-unobserved');
      continue;
    }
    const probability = count / samples.length;
    report.value += best.value * probability;
    report.opportunities.push({ ...best, attack, health, probability });
  }
  report.unpriced = [...new Set(report.unpriced)];
  return report;
}

module.exports = { supported, summarize, gemOutcomes, tavernUse };
