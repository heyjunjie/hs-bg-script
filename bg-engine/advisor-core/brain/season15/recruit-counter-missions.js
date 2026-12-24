'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { read } = require('../../data/current-script-slots');
const { missionProgress: progress } = require('../../data/season15-mission-rewards');
const { select } = require('../global-info-state');
const { captureChoiceOffer, ownedRecruitChoiceScope } = require('../../bg-choice');
const { stamp, observedStamp, receiptMatches } = require('../spell-runtime-context');
const { protectedSpawnCapacity } = require('../trinket-rule-value');

const purchaseMission = /^BG37_001(?:_G)?$/;
const arrivalMission = /^BG37_516(?:_G)?$/;
const qualityKeys = ['TavernSpellAttackBuff', 'TavernSpellHealthBuff'];
const currentSolo = ctx => ctx.mode === 'solo' && (ctx.clientBuild ?? ctx.game?.clientBuild) === SEASON_15_BUILD;
const handlesArrival = (ctx, cardId) => currentSolo(ctx) && arrivalMission.test(cardId);
const isArtisanChoice = (state, choice) => state.parser?.clientBuild === SEASON_15_BUILD
  && state.parser.gameType === 'GT_BATTLEGROUNDS' && purchaseMission.test(choice?.source);
const quality = globals => qualityKeys.map(key => globals?.[key] ?? null);

function apply(before, draft, action, acquiredCount, cardFor) {
  if (!currentSolo(before) || (action.kind !== 'buy' && acquiredCount <= 0)) return null;
  const counters = [], reasons = [];
  const delta = [0, 0];
  let discoveries = 0;
  for (const source of before.board) {
    const purchases = purchaseMission.test(source.cardId);
    if (!purchases && !arrivalMission.test(source.cardId)) continue;
    const count = purchases ? Number(action.kind === 'buy') : acquiredCount;
    const current = progress(source, before.playerId);
    const next = draft.board.find(entity => entity.id === source.id && entity.cardId === source.cardId);
    if (!count || !current || current.completed || !next) continue;
    const fixed = seasonCardData(SEASON_15_BUILD).card(source.cardId);
    const card = cardFor(source.cardId);
    const reward = purchases ? null : [read(source, 3).value, read(source, 4).value];
    if (current.remaining === null || current.remaining < 1 || current.remaining > fixed.scriptNums[0]
      || card?.dbfId !== fixed.dbfId || card.text !== fixed.text
      || reward?.some((value, index) => value !== fixed.scriptNums[index + 2])) {
      reasons.push('season15-recruit-mission-current-counter-unobserved');
      continue;
    }
    const remaining = Math.max(0, current.remaining - count);
    const completed = remaining === 0;
    next.tags = { ...next.tags, TAG_SCRIPT_DATA_NUM_1: remaining, USE_ALTERNATE_CARD_TEXT: Number(completed) };
    next.scriptDataNum1 = remaining;
    const offers = completed && purchases ? (source.cardId.endsWith('_G') ? 2 : 1) : 0;
    counters.push({ entityId: source.id, cardId: source.cardId, before: current.remaining, after: remaining, offers });
    discoveries += offers;
    if (completed && reward) {
      delta[0] += reward[0];
      delta[1] += reward[1];
    }
  }
  const hand = discoveries ? protectedSpawnCapacity(draft) : null;
  const discoverySlots = hand ? Math.min(discoveries, hand.freeSlots - hand.pendingCount) : 0;
  if (discoverySlots) {
    const prior = require('../hero-resource-plan').discoverPrior('discover-current-tier-minion', 4);
    draft.flags.recruitOptionValue = (draft.flags.recruitOptionValue || 0) + prior * discoverySlots;
  }
  if (discoveries) {
    reasons.push('season15-artisan-discover-offer-unobserved');
  }
  let qualityChange = null;
  if (delta[0] || delta[1]) {
    require('../activation-model').projectKnownSpellQuality(draft,
      { [qualityKeys[0]]: delta[0], [qualityKeys[1]]: delta[1] }, cardFor);
    qualityChange = { delta, before: quality(select(before)), after: quality(select(draft)) };
  }
  return { reasons, expected: counters.length ? { context: stamp(before), counters, qualityChange,
    ...(discoveries ? { discoverySlots } : {}) } : null };
}

function capture(state, expected, cardFor) {
  const owner = state.humanPlayer()?.playerId;
  const counters = expected.counters.map(({ entityId }) => {
    const raw = state.entities.get(entityId);
    return progress(state.currentEntity?.(raw) ?? raw, owner);
  });
  const discoverySources = expected.counters.filter(row => row.offers);
  const choiceIds = [], offers = [];
  if (discoverySources.length) {
    const choices = new Map(state.choiceHistory);
    if (state.pendingChoice) choices.set(state.pendingChoice.id, state.pendingChoice);
    for (const choice of choices.values()) {
      if (!discoverySources.some(row => row.entityId === choice.sourceEntityId && row.cardId === choice.source)) continue;
      choiceIds.push(choice.id);
      const offer = artisanOffer(state, choice, cardFor);
      if (!offer) continue;
      const payout = choice.authoritativeResult
        && require('../triple-discovery-receipt').selection(state, choice, null, cardFor);
      offers.push(payout?.actualGainConfirmed ? { ...offer, payout } : offer);
    }
  }
  const globals = expected.qualityChange ? require('../../bg-extras').currentPlayerGlobals(state).globalInfo : null;
  return { context: observedStamp(state), counters, quality: quality(globals), line: state.parser.lineNumber, choiceIds, offers };
}

function artisanOffer(state, choice, cardFor) {
  if (!isArtisanChoice(state, choice) || !ownedRecruitChoiceScope(state, choice) || choice.countMin !== 1) return null;
  const source = state.entities.get(choice.sourceEntityId);
  if (source?.cardId !== choice.source || !progress(source, choice.playerId)?.completed) return null;
  const offer = captureChoiceOffer(state, cardFor, choice);
  return new Set(offer.entities.map(row => row.id)).size === offer.entities.length
    && offer.entities.every(row => row.cardType === 'Minion' && row.set === 'Battlegrounds'
    && cardFor(row.cardId)?.techLevel === 4) ? offer : null;
}

function newOffer(before, after, choiceId = null) {
  return before?.choiceIds && after?.offers?.find(offer => (choiceId === null || offer.id === choiceId) && !before.choiceIds.includes(offer.id));
}

function receipt(expected, before, after, action) {
  if (!receiptMatches(expected.context, { castContext: before?.context }, { castContext: after?.context }, { required: true })) return null;
  const countersMatch = expected.counters.every((row, index) => {
    const old = before.counters[index], next = after.counters[index];
    return old?.cardId === row.cardId && next?.cardId === row.cardId && old.remaining === row.before && !old.completed
      && next.remaining === row.after && next.completed === (row.after === 0);
  });
  if (!countersMatch) return null;
  const change = expected.qualityChange;
  if (change && !change.before.every((value, index) => value !== null && value === before.quality[index]
    && change.after[index] === after.quality[index])) return null;

  const sources = expected.counters.filter(row => row.offers).map(row => {
    const offers = after.offers.filter(offer => offer.sourceEntityId === row.entityId && offer.source === row.cardId
      && !before.choiceIds.includes(offer.id));
    const payouts = offers.map(offer => offer.payout).filter(payout => {
      const origin = payout?.purchaseOrigin;
      return origin && action && origin.line > before.line && origin.buyerEntityId === action.buyerId
        && origin.targetEntityId === action.entityId;
    });
    return { sourceEntityId: row.entityId, sourceCardId: row.cardId, requested: row.offers,
      choiceIds: offers.map(offer => offer.id), payouts };
  });
  const requested = sources.reduce((total, source) => total + source.requested, 0);
  const capacity = expected.discoverySlots ?? requested;
  const choiceOpeningConfirmed = capacity === 0 || (capacity >= requested
    ? sources.every(source => source.choiceIds.length > 0) : sources.some(source => source.choiceIds.length > 0));
  const payouts = sources.flatMap(source => source.payouts);
  const actualGainConfirmed = capacity > 0 && payouts.length === capacity
    && sources.every(source => source.payouts.length <= source.requested)
    && payouts.every(payout => payout.purchaseOrigin.frameId === payouts[0].purchaseOrigin.frameId)
    && new Set(payouts.map(payout => payout.arrivalEntityId)).size === capacity;
  return { status: actualGainConfirmed ? 'payout-observed' : choiceOpeningConfirmed ? 'trigger-observed' : 'awaiting-choice',
    countersConfirmed: true, choiceOpeningConfirmed: capacity > 0 && choiceOpeningConfirmed,
    effectConfirmed: choiceOpeningConfirmed, requested, capacity, sources,
    ...(requested ? { actualGainConfirmed } : {}) };
}

module.exports = { apply, capture, handlesArrival, isArtisanChoice, artisanOffer, newOffer, receipt };
