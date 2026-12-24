'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const activity = require('../../data/current-activity');
const slots = require('../../data/current-script-slots');
const { goldenPair } = require('../golden-hammer');

const forms = new Map([['BG34_Giant_038', 1], ['BG34_Giant_038_G', 2]]);
const rolls = new WeakMap();

function quote(source, owner, cardFor) {
  const count = forms.get(source?.cardId);
  if (!count || source.tags.CONTROLLER !== owner
    || !current.visible(source, { types: ['MINION'], zones: ['PLAY'] })
    || ['SILENCED', 'DORMANT'].some(tag => activity.read(source, tag).value !== false)) return null;
  const record = seasonCardData(SEASON_15_BUILD).catalog.records[source.cardId];
  const card = cardFor(source.cardId);
  if (card?.dbfId !== record.identity.dbfId || card.text !== record.printed.templateText) return null;
  const remaining = slots.read(source, 1).value;
  const interval = slots.read(source, 2).value ?? record.printed.scriptSlots[1];
  if (!(remaining > 0 && remaining <= interval)) return null;
  return { sourceEntityId: source.id, sourceCardId: source.cardId, remaining, interval, count,
    goldenOffersDue: remaining === 1 };
}

function expected(ctx, cardFor) {
  if (ctx.mode !== 'solo' || (ctx.game?.clientBuild ?? ctx.clientBuild) !== SEASON_15_BUILD) return [];
  return (ctx.board ?? []).map(source => quote(source, ctx.playerId, cardFor)).filter(Boolean);
}

function start(state, block, cards) {
  const source = state.entities.get(block.entityId);
  if (block.type !== 'TRIGGER' || !forms.has(source?.cardId)
    || block.observation?.channel !== 'PowerTaskList' || state.parser.clientBuild !== SEASON_15_BUILD
    || state.parser.gameType !== 'GT_BATTLEGROUNDS') return;
  const owner = state.humanPlayer()?.playerId;
  const terms = quote(source, owner, id => cards.getCard(id, false));
  const { isRefreshButton } = require('../refresh-quote');
  const refresh = state.parser.lifeResourceLedger().frames.findLast(frame => frame.owner === owner
    && ['PLAY', 'POWER'].includes(frame.type) && isRefreshButton(frame.cardId));
  if (!terms || !refresh) return;
  const bob = state.botPlayer()?.playerId;
  const offers = !terms.goldenOffersDue ? [] : [...state.entities.values()].flatMap(row => {
    if (row.tags.CONTROLLER !== bob || !current.visible(row, { types: ['MINION'], zones: ['PLAY'] })) return [];
    const pair = goldenPair(row, cards);
    const tier = row.tags.TECH_LEVEL ?? pair?.normal.techLevel;
    return pair && Number.isInteger(tier) ? [{ entityId: row.id, cardId: row.cardId,
      goldenCardId: pair.golden.id, tier }] : [];
  });
  let history = rolls.get(state);
  if (!history || history.gameId !== state.gameId) {
    history = { gameId: state.gameId, pending: new Map(), bySource: new Map() };
    rolls.set(state, history);
  }
  history.pending.set(block.frameId, { ...terms, bob, offers,
    refreshFrame: { entityId: refresh.entityId, cardId: refresh.cardId, type: refresh.type,
      owner, startLine: refresh.line, frameId: refresh.frameId } });
}

function end(state, block) {
  const history = rolls.get(state);
  const terms = history?.pending.get(block.frameId);
  if (!terms) return null;
  history.pending.delete(block.frameId);
  if (history.gameId !== state.gameId || block.lost || !block.completed) return null;
  const endLine = block.completedAtSource.line;
  const inTrigger = event => event?.channel === 'PowerTaskList' && event.line > block.line && event.line <= endLine;
  const source = state.entities.get(terms.sourceEntityId);
  const after = slots.read(source, 1).value;
  const remainingAfter = terms.goldenOffersDue ? terms.interval : terms.remaining - 1;
  if (after !== remainingAfter || !inTrigger(source.tagSources?.TAG_SCRIPT_DATA_NUM_1)) return null;
  const transformed = terms.offers.flatMap(offer => {
    const currentOffer = state.entities.get(offer.entityId), change = currentOffer.tagSnapshot;
    if (currentOffer.cardId !== offer.goldenCardId || currentOffer.tags.CONTROLLER !== terms.bob
      || currentOffer.tags.ZONE !== 'PLAY' || !inTrigger(change) || change.changeRef?.cardId !== offer.cardId
      || change.changeRef.zone !== 'PLAY' || change.changeRef.controller !== terms.bob) return [];
    return [{ ...offer, line: change.line }];
  });
  const eligibleTiers = terms.offers.map(row => row.tier).sort((a, b) => b - a).slice(0, terms.count);
  const actualTiers = transformed.map(row => row.tier).sort((a, b) => b - a);
  if (eligibleTiers.length !== actualTiers.length
    || eligibleTiers.some((tier, index) => actualTiers[index] !== tier)) return null;
  const proof = { type: 'timewarpedEliseRefresh', status: 'confirmed', gameId: state.gameId, turn: state.turn,
    sourceEntityId: terms.sourceEntityId, sourceCardId: terms.sourceCardId, remainingBefore: terms.remaining,
    remainingAfter, transformed, refreshFrame: terms.refreshFrame, frameId: block.frameId, endLine, trainingLabel: false };
  history.bySource.set(terms.sourceEntityId, proof);
  return proof;
}

function capture(state, sources) {
  const history = rolls.get(state);
  if (!history || history.gameId !== state.gameId) return [];
  return sources.map(source => history.bySource.get(source.sourceEntityId)).filter(row => row?.turn === state.turn);
}

function comparisonKey(base, ctx, cardFor, state) {
  if (base == null) return null;
  const count = state
    ? capture(state, expected(ctx, cardFor)).reduce((sum, row) => sum + row.transformed.filter(offer =>
      ctx.shop.some(entity => entity.id === offer.entityId && entity.cardId === offer.goldenCardId)).length, 0)
    : expected(ctx, cardFor).reduce((sum, row) => sum + (row.goldenOffersDue ? row.count : 0), 0);
  return count ? base + ':elise:' + count : base;
}

function settled(action, before, after) {
  return (after.elise ?? []).filter(row => row.endLine > before.line && row.endLine <= after.line
    && row.refreshFrame.entityId === action.entityId && row.refreshFrame.cardId === action.cardId
    && row.refreshFrame.startLine > before.line
    && action.timewarpedEliseExpected.some(source => source.sourceEntityId === row.sourceEntityId
      && source.sourceCardId === row.sourceCardId && source.remaining === row.remainingBefore));
}

module.exports = { expected, start, end, capture, comparisonKey, settled };
