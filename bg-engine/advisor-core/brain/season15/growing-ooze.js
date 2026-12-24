'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { read, projectPair } = require('../../data/current-script-slots');
const { visible } = require('../../data/current-visible-state');
const { select } = require('../global-info-state');

const CARD_ID = 'BG36_305';
const COUNTER = 'GrowingOozesDiscardedThisGame';
const id = row => row.id ?? row.entityId;
const known = value => Number.isSafeInteger(value) && value >= 0;
const currentPair = row => [read(row, 1).value, read(row, 2).value];

function creationPair(card, count) {
  return known(count) ? card.scriptNums.slice(0, 2).map(step => step * (count + 1)) : [null, null];
}

function project(before, draft, discarded, { cards, random, forecastBudget }) {
  const unavailable = reason => ({ status: 'unmodeled', events: [], reasons: [reason] });
  if (before.mode !== 'solo' || (before.clientBuild ?? before.game?.clientBuild) !== SEASON_15_BUILD)
    return unavailable('growing-ooze-outside-fixed-season');
  const fixed = seasonCardData(SEASON_15_BUILD).card(CARD_ID), card = cards.getCard(CARD_ID, false);
  if (card?.dbfId !== fixed.dbfId || card.text !== fixed.text
    || !(visible(discarded, { types: ['MINION'], zones: ['HAND'] })
      || discarded.generated === true && discarded.projectionOnly === true))
    return unavailable('growing-ooze-discard-source-unbound');
  const [attack, health] = currentPair(discarded);
  if (attack === null || health === null) return unavailable('growing-ooze-current-pair-unobserved');

  const source = { family: 'growing-ooze-discard', entityId: id(discarded), cardId: CARD_ID, attack, health };
  const recipients = draft.board.filter(row => row.tags.CONTROLLER === before.playerId && row.tags.CARDTYPE === 'MINION');
  const count = select(before)?.[COUNTER];
  const reasons = known(count) ? [] : ['growing-ooze-future-growth-unobserved'];
  let events = [];
  if (recipients.length) {
    const result = require('../sdk-end-turn').project(draft, { ...discarded, id: id(discarded) }, {
      cards, random, forecastBudget, projectedOrder: true, primaryEndOnly: true,
      primaryStatSequence: recipients.map(row => ({ targetId: id(row), targetZone: 'BOARD', attack, health })),
    });
    if (result.status === 'random-branch') return result;
    if (result.status === 'modeled') {
      events = result.events.map(event => ({ ...event, sourceEntityId: event.sourceEntityId ?? source.entityId,
        sourceCardId: event.sourceCardId ?? CARD_ID, trigger: source.family }));
      reasons.push(...(result.unpriced ?? []));
    } else reasons.push(result.reason ?? 'growing-ooze-board-growth-unmodeled');
  }
  if (known(count)) draft.globalInfo = { ...draft.globalInfo, [COUNTER]: count + 1 };
  const advance = row => {
    if (row.cardId !== CARD_ID || row.tags.CONTROLLER !== before.playerId) return row;
    const pair = currentPair(row);
    if (known(count)) return projectPair(row, fixed.text, pair, creationPair(fixed, count + 1));
    if (pair.every(known)) return projectPair(row, fixed.text, pair, pair.map((value, i) => value + fixed.scriptNums[i]));
    return row;
  };
  draft.hand = draft.hand.map(advance);
  draft.board = draft.board.map(advance);
  return { status: 'modeled', source, events, reasons };
}

function discardSources(state, cards) {
  const { activationProfile, activationRuntime } = require('../../data/activated-effects');
  const activity = require('../../data/current-activity');
  const { isDiscardKind } = require('../resource-growth');
  const fixed = seasonCardData(SEASON_15_BUILD);
  return state.board.flatMap(actor => {
    const profile = activationProfile(actor.cardId);
    if (!profile?.executionReady || profile.targetZone !== 'HAND' || !isDiscardKind(profile.kind)
      || actor.tags.CONTROLLER !== state.playerId || actor.tags.EXHAUSTED === 1
      || actor.tags.INTERACTABLE_OBJECT !== 1 || !visible(actor, { zones: ['PLAY'] })
      || ['SILENCED', 'DORMANT'].some(tag => activity.read(actor, tag).value !== false)) return [];
    const card = cards.getCard(actor.cardId, false), definition = fixed.card(actor.cardId);
    if (!definition || card?.dbfId !== definition.dbfId || card.text !== definition.text) return [];
    const cost = activationRuntime(actor, profile)?.cost;
    return known(cost) ? [{ actor, cost }] : [];
  }).sort((a, b) => a.cost - b.cost);
}

function quoteDiscards(opening, sources, options) {
  const { cards, forecastBudget } = options;
  const { evaluateBoardTempo, deityAssetValue } = require('../board-value');
  const { checkForecastBudget } = require('../decision-budget');
  const { cloneSharingLive } = require('../state-semantics');
  const { deityReady } = require('../deity-state');
  const value = state => evaluateBoardTempo(state.board, { ...state, cards, projectEndTurn: false })
    + deityAssetValue(state.board, { ...state, cards });
  let state = opening, spent = 0;
  const uses = [];
  for (const { actor, cost } of sources) {
    if (spent + cost > (opening.gold ?? 0)) break;
    const target = state.hand.filter(row => row.cardId === CARD_ID)
      .map(row => ({ row, pair: currentPair(row) })).filter(({ pair }) => pair.every(known))
      .sort((a, b) => b.pair[0] + b.pair[1] - a.pair[0] - a.pair[1])[0];
    if (!target) break;
    checkForecastBudget(forecastBudget, 'combat-retained-ooze.discard');
    const draft = cloneSharingLive(state);
    draft.hand = draft.hand.filter(row => id(row) !== id(target.row));
    const growth = project(state, draft, target.row, options);
    if (growth.status !== 'modeled' || !growth.events.length) break;
    if (deityReady(draft.deity)) draft.deity = { ...draft.deity,
      attack: draft.deity.attack + growth.source.attack, health: draft.deity.health + growth.source.health };
    state = draft;
    spent += cost;
    uses.push({ targetId: id(target.row), actorId: id(actor), actorCardId: actor.cardId,
      attack: growth.source.attack, health: growth.source.health, cost });
  }
  return { value: uses.length ? Math.max(0, (value(state) - value(opening)) * .5 - require('../value-ledger').goldUtility(spent)) : 0, uses };
}

function retainedUse(context, cards, samples, assetUnit, forecastBudget) {
  const report = { value: 0, opportunities: [], unpriced: [],
    actualGainConfirmed: false, executionAuthority: false };
  const unknown = 'combat-growing-ooze-next-recruit-discard-use-unobserved';
  const { prepareCombatRecruit, summarizeGrowth, withGrowth } = require('./combat-recruit-hand');
  const { state: recruit } = prepareCombatRecruit(context, cards);
  const sources = recruit ? discardSources(recruit, cards) : [];
  if (!sources.length) return { ...report, unpriced: [unknown] };
  const groups = new Map(), unpriced = new Set();
  for (const sample of samples) {
    if (!sample) continue;
    if (!sample.retainedHand) { unpriced.add(unknown); continue; }
    const growth = summarizeGrowth(sample.growth ?? []);
    const key = JSON.stringify([sample.arrivals, sample.retainedHand.originalEntityIds, growth]);
    const group = groups.get(key) ?? { ...sample, growth, count: 0 };
    group.count++;
    groups.set(key, group);
  }
  const { ForecastBudgetExceeded } = require('../decision-budget');
  try {
    for (const { arrivals, retainedHand, growth, count } of groups.values()) {
      const retainedIds = new Set(retainedHand.originalEntityIds);
      const hand = recruit.hand.filter(row => retainedIds.has(id(row))).map(row => {
        const gain = growth.find(event => event.entityId === id(row) && event.cardId === row.cardId);
        return gain ? withGrowth(row, gain) : row;
      });
      const produced = arrivals.filter(row => row.discardPair?.every(known));
      const byId = new Map(produced.map(row => [`combat-ooze:${row.entityId}`, row]));
      const units = [...byId].map(([id, row]) => ({ id, cardId: CARD_ID, generated: true, projectionOnly: true,
        tags: { CONTROLLER: recruit.playerId, ZONE: 'HAND', CARDTYPE: 'MINION', ATK: row.attack, HEALTH: row.maxHealth,
          TAG_SCRIPT_DATA_NUM_1: row.discardPair[0], TAG_SCRIPT_DATA_NUM_2: row.discardPair[1] } }));
      if (!units.length) { unpriced.add(unknown); continue; }
      const options = { cards, forecastBudget };
      const before = quoteDiscards({ ...recruit, hand }, sources, options);
      const after = quoteDiscards({ ...recruit, hand: [...hand, ...units] }, sources, options);
      const used = after.uses.filter(use => byId.has(use.targetId));
      if (used.length < arrivals.length) unpriced.add(unknown);
      const value = Math.max(0, after.value - before.value - Math.max(0, after.uses.length - before.uses.length) * assetUnit);
      if (!used.length || !value) continue;
      const probability = count / samples.length;
      report.value += probability * value;
      report.opportunities.push({ probability, value, uses: used.map(({ targetId, ...use }) => {
        const row = byId.get(targetId);
        return { ...use, entityId: row.entityId, producerEntityId: row.sourceEntityId, producerCardId: row.sourceCardId };
      }) });
    }
  } catch (error) {
    if (!(error instanceof ForecastBudgetExceeded)) throw error;
    unpriced.add('combat-retained-ooze-discard-budget');
  }
  return { ...report, unpriced: [...unpriced] };
}

module.exports = { CARD_ID, COUNTER, creationPair, project, retainedUse };
