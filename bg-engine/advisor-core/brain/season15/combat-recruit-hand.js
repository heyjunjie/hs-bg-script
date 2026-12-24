'use strict';

const { knownEndTurnRefill } = require('../deployment-opportunity');
const { ForecastBudgetExceeded } = require('../decision-budget');
const { evaluateBoardTempo } = require('../board-value');

const id = entity => entity.id ?? entity.entityId;

function retainedGrowthOutcomes(samples) {
  const outcomes = new Map();
  for (const sample of samples) {
    if (!sample.nextRecruitPossible || !sample.retainedHandGrowth?.length) continue;
    const growth = summarizeGrowth(sample.retainedHandGrowth);
    const key = JSON.stringify(growth);
    const outcome = outcomes.get(key) ?? { growth, count:0 };
    outcome.count++;
    outcomes.set(key, outcome);
  }
  return outcomes.values();
}

function summarizeGrowth(events) {
  const recipients = new Map();
  for (const row of events) {
    const recipient = recipients.get(row.entityId) ?? { entityId:row.entityId, cardId:row.cardId, attack:0, health:0 };
    recipient.attack += row.attack;
    recipient.health += row.health;
    recipients.set(row.entityId, recipient);
  }
  return [...recipients.values()].sort((a, b) => a.entityId - b.entityId);
}

function prepareCombatRecruit(context, cards) {
  if (!context) return { reason:'next-recruit-context-unbound' };
  if (require('../quest-start-growth').readsOpeningHand(context)) return { reason:'next-recruit-start-effects-unbound' };
  const expired = require('../hero-current-stats').expireTurnEffects(context, { cards });
  if (expired.status !== 'modeled' || !sameHand(context, expired)) return { reason:'next-recruit-start-effects-unbound' };
  const cardFor = cardId => cards.getCard(cardId, false);
  const state = require('../battlecry-repeat').prepareNextRecruit(
    require('../scheduled-trinket-income').projectNextRecruitEconomy({ ...expired.nextState, shop:[] }, { cardFor }), cardFor);
  return { state };
}

function sameHand(ending, expired) {
  if (!expired.startEvents?.length) return true;
  const next = require('../../data/current-spellcraft').nextTurn({hand:ending.hand}).hand ?? [];
  const hand = expired.nextState.hand;
  return next.length === hand.length && next.every((row, index) => {
    const current = hand[index];
    return id(row) === id(current) && row.cardId === current.cardId && row.tags?.ATK === current.tags?.ATK
      && row.tags?.HEALTH === current.tags?.HEALTH;
  }) && expired.startEvents.every(event => !event.generatedCards && event.targetZone !== 'HAND' && event.zone !== 'hand');
}

function unknownRetainedSlots(ending, retained, original, arrivals) {
  const current = new Set(original.map(id));
  const atBattleEnd = new Set(retained.originalEntityIds);
  const departed = ending.filter(row => atBattleEnd.has(id(row)) && !current.has(id(row))).length;
  return retained.size - original.length - arrivals - departed;
}

function withGrowth(unit, growth) {
  return { ...unit, tags:{ ...unit.tags, ATK:unit.tags.ATK + growth.attack, HEALTH:unit.tags.HEALTH + growth.health } };
}

function retainedGrowthUse(context, cards, samples, forecastBudget) {
  const report = { value:0, opportunities:[], unpriced:[...new Set(samples.flatMap(sample =>
    sample.nextRecruitPossible ? sample.retainedHandGrowthUnpriced ?? [] : []))], actualGainConfirmed:false };
  const outcomes = [...retainedGrowthOutcomes(samples)];
  if (!outcomes.length) return report;
  const { state:recruit, reason } = prepareCombatRecruit(context, cards);
  if (!recruit) return { ...report, unpriced:[...report.unpriced,`combat-held-growth-${reason}`] };
  const valueBoard = board => evaluateBoardTempo(board, { ...recruit, cards, board });
  const quotes = new Map();
  const quote = (state, targets) => knownEndTurnRefill(state, targets,
    { cards, valueBoard, forecastBudget, recruit:state });

  try {
    for (const { growth, count } of outcomes) {
      const recipients = new Map(growth.map(row => [row.entityId, row]));
      const original = recruit.hand.filter(unit => {
        const row = recipients.get(id(unit));
        return row?.cardId === unit.cardId && unit.tags?.CONTROLLER === recruit.playerId
          && unit.tags.ZONE === 'HAND' && unit.tags.CARDTYPE === 'MINION';
      });
      if (!original.length) {
        report.unpriced.push('combat-held-growth-retained-recipient-unbound');
        continue;
      }
      const upgraded = original.map(unit => withGrowth(unit, recipients.get(id(unit))));
      const upgradedById = new Map(upgraded.map(unit => [id(unit), unit]));
      const after = { ...recruit, hand:recruit.hand.map(unit => upgradedById.get(id(unit)) ?? unit) };
      const key = JSON.stringify(original.map(id));
      if (!quotes.has(key)) quotes.set(key, quote(recruit, original));
      const before = quotes.get(key);
      const improved = quote(after, upgraded);
      const value = Math.max(0, improved.value - before.value);
      if (!value) continue;
      const probability = count / samples.length;
      report.value += probability * value;
      report.opportunities.push({ probability, value, growth, upgradedDeployment:improved.deployments,
        ...(improved.soldEntityId == null ? {} : { soldEntityId:improved.soldEntityId }) });
    }
  } catch (error) {
    if (!(error instanceof ForecastBudgetExceeded)) throw error;
    report.unpriced.push('combat-held-growth-deployment-budget');
  }
  report.unpriced = [...new Set(report.unpriced)];
  return report;
}

module.exports = { retainedGrowthUse, prepareCombatRecruit, summarizeGrowth, withGrowth, sameHand, unknownRetainedSlots };
