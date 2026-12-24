'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const activity = require('../../data/current-activity');
const bounties = require('../../data/bounty-pool-defs');
const forms = new Map([['BG37_Giant_233', 2], ['BG37_Giant_233_G', 3]]);
const offerTypes = new Set(['MINION', 'SPELL', 'BATTLEGROUND_SPELL']);
const id = row => row.id ?? row.entityId;
const build = ctx => ctx.clientBuild ?? ctx.game?.clientBuild;

function sources(ctx, cardFor) {
  if (ctx.mode !== 'solo' || build(ctx) !== SEASON_15_BUILD) return [];
  return (ctx.board ?? []).flatMap(row => {
    const cutoff = forms.get(row.cardId);
    if (!cutoff || row.tags.CONTROLLER !== ctx.playerId || !current.visible(row, { zones: ['PLAY'] })
      || ['SILENCED', 'DORMANT'].some(tag => activity.read(row, tag).value !== false)) return [];
    const card = cardFor(row.cardId), fixed = seasonCardData(SEASON_15_BUILD).card(row.cardId);
    return card?.dbfId === fixed.dbfId && card.text === fixed.text
      ? [{ entityId: id(row), cardId: row.cardId, dbfId: fixed.dbfId, cutoff }] : [];
  });
}

function constrain(ctx, quote, cardFor) {
  const active = sources(ctx, cardFor);
  if (!active.length) return quote;
  const cutoff = Math.max(...active.map(row => row.cutoff)), firstTier = quote.mode === 'exact-tier' ? quote.tier : 1;
  const eligibleMinionTiers = quote.status === 'known' && Number.isSafeInteger(quote.tier)
    ? Array.from({ length: quote.tier-firstTier+1 }, (_, offset) => firstTier+offset).filter(tier => tier > cutoff) : null;
  return { ...quote, key: quote.key == null ? null : quote.key + ':looter:' + cutoff,
    looter: { sources: active, cutoff, eligibleMinionTiers,
      bountyCount: null, bountyIdentities: null, scope: 'ordinary generated minion offers only' } };
}

function currentShopObserved(ctx, expected, isRefreshButton, cardFor) {
  if (!ctx.shop.length) return false;
  // An old shelf can remain on screen after the provider entered, changed form, or was sold.
  const activeFrom = Math.max(...ctx.board.filter(row => expected.sources.some(source => source.entityId === id(row)))
    .flatMap(row => [row.tagSnapshot.line,
      ...['ZONE', 'SILENCED', 'DORMANT'].map(tag => row.tagSources?.[tag]?.line ?? 0)]));
  const origins = ctx.shop.flatMap(row => {
    if (!offerTypes.has(row.tags.CARDTYPE)) return [];
    const movement = row.zoneTransitions?.findLast(move => move.cardId === row.cardId && move.to === 'PLAY'
      && move.channel === 'PowerTaskList');
    const frame = movement?.causes?.find(ancestor => ancestor.type === 'PLAY' && ancestor.owner === ctx.playerId
      && isRefreshButton(ancestor.cardId) && ancestor.line > activeFrom);
    return frame ? [frame.frameId] : [];
  });
  return origins.length === ctx.shop.length && new Set(origins).size === 1
    && !ctx.shop.some(row => row.tags.CARDTYPE === 'MINION'
      && (row.tags.TECH_LEVEL ?? cardFor(row.cardId)?.techLevel ?? 0) <= expected.cutoff);
}

function capture(state, owner, bob, cardFor, offers) {
  const ctx = { mode: state.parser.gameType === 'GT_BATTLEGROUNDS' ? 'solo' : null, clientBuild: state.parser.clientBuild,
    playerId: owner, board: state.minionsOf(owner, 'PLAY') };
  const active = sources(ctx, cardFor);
  const attributed = offers.flatMap(offer => {
    if (!offer.refreshFrame || !['SPELL', 'BATTLEGROUND_SPELL'].includes(offer.type)) return [];
    const raw = state.entities.get(offer.entityId);
    const source = active.find(row => raw.tags.CREATOR === row.entityId && raw.tags.CREATOR_DBID === row.dbfId);
    if (!source || raw.tags.CONTROLLER !== bob || !bounties.bountyBound(raw, cardFor)
      || !['CREATOR', 'CREATOR_DBID', 'BACON_BOUNTY'].every(tag => current.currentTag(raw, tag))) return [];
    return [{ entityId: offer.entityId, cardId: offer.cardId, sourceEntityId: source.entityId,
      sourceCardId: source.cardId, creatorDbfId: source.dbfId, refreshFrame: offer.refreshFrame }];
  });
  return { sources: active, attributed };
}

function settle(expected, before, after, added, sameFrame) {
  if (!expected || !equal(before.looter?.sources, expected.sources) || !equal(after.looter?.sources, expected.sources))
    return null;
  const attributed = after.looter.attributed.filter(row => row.refreshFrame.startLine > before.line
    && added.some(offer => offer.entityId === row.entityId && sameFrame(offer.refreshFrame, row.refreshFrame)));
  return { status: attributed.length ? 'source-linked-offers-observed' : 'replacement-unobserved',
    cutoff: expected.cutoff, observedOffers: attributed, replacedMinionTiers: null };
}

module.exports = { constrain, currentShopObserved, capture, settle };
