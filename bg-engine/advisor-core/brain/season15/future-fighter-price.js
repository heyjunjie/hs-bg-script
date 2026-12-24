'use strict';

const current = require('../../data/current-visible-state');
const activity = require('../../data/current-activity');
const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { tavernSpellMinionStatType } = require('../../data/pool-view');
const { currency } = require('../health-purchase');
const { captureGoldPayment, observedGoldPayment } = require('../receipts/gold-payment');
const { isDeepStrictEqual } = require('node:util');

const sourceForms = new Map([[134529, 'BG37_009'], [134530, 'BG37_009_G']]);
const activeForms = {
  'battlecry': ['BG37_Giant_402', 'BG37_Giant_402_G'],
  'stat-spell': ['BG37_Giant_231', 'BG37_Giant_231_G'],
};

function offerKind(offer, card, classifyTavernSpell) {
  if (offer.tags.CARDTYPE === 'MINION' && card?.type === 'Minion' && card.mechanics?.includes('BATTLECRY')) return 'battlecry';
  if (offer.tags.CARDTYPE === 'BATTLEGROUND_SPELL' && card?.type === 'Battleground_spell' && card.spellSchool === 'TAVERN'
    && classifyTavernSpell?.(card.id, SEASON_15_BUILD) === 'known-minion-stat-effect') return 'stat-spell';
  return null;
}

function activeSource(row, forms, owner, cardFor, season) {
  if (!forms.includes(row.cardId) || row.tags.CONTROLLER !== owner || !current.visible(row, { zones: ['PLAY'] })
    || activity.read(row, 'SILENCED').value !== false || activity.read(row, 'DORMANT').value !== false) return false;
  const card = cardFor(row.cardId), fixed = season.card(row.cardId);
  return card?.dbfId === fixed.dbfId && card.text === fixed.text;
}

function creditRow(mark, owner, heroId) {
  const tags = mark.tags;
  if (!heroId || mark.cardId !== 'BG37_009e' || tags.CONTROLLER !== owner || tags.ATTACHED !== heroId
    || !current.visible(mark, { types: ['ENCHANTMENT'], zones: ['PLAY'] })
    || !['ATTACHED', 'CREATOR', 'CREATOR_DBID'].every(tag => current.currentTag(mark, tag))
    || mark.tagSources?.ATTACHED?.channel !== 'PowerTaskList') return null;
  const sourceCardId = sourceForms.get(tags.CREATOR_DBID);
  return sourceCardId && Number.isSafeInteger(tags.CREATOR) && tags.CREATOR > 0
    ? { markId: mark.id, sourceEntityId: tags.CREATOR, sourceCardId } : null;
}

function providerForms(board, kind, owner) {
  return board.filter(row => activeForms[kind].includes(row.cardId) && row.tags?.CONTROLLER === owner
    && !row.tags.SILENCED && !row.tags.DORMANT).map(row => `${row.id ?? row.entityId}:${row.cardId}`).sort();
}

function pricingSources(state, board, owner) {
  if (state.parser?.clientBuild !== SEASON_15_BUILD || state.parser.gameType !== 'GT_BATTLEGROUNDS'
    || state.phase !== 'recruit') return null;
  const heroId = state.entities.get(owner.entityId)?.tags?.HERO_ENTITY;
  const credits = heroId ? state.enchantmentsOn(heroId).map(row =>
    creditRow(state.entities.get(row.entityId), owner.playerId, heroId)).filter(Boolean) : [];
  return { credits, providers: Object.fromEntries(Object.keys(activeForms).map(kind => [kind, providerForms(board, kind, owner.playerId)])) };
}

function boundQuoteKind(node, candidate) {
  if (candidate.action.kind !== 'buy' || !node.purchaseResources?.season15Pricing) return null;
  const offer = node.shop.find(row => (row.id ?? row.entityId) === candidate.action.entityId);
  return offer && currency(offer) === 'gold'
    ? offerKind(offer, seasonCardData(SEASON_15_BUILD).card(offer.cardId), tavernSpellMinionStatType) : null;
}

function bindPurchase(node, candidate) {
  const kind = boundQuoteKind(node, candidate);
  if (!kind) return candidate;
  const { providers } = node.purchaseResources.season15Pricing;
  const forms = providerForms(node.board, kind, node.playerId);
  if (!isDeepStrictEqual(providers[kind], forms)
    || kind === 'battlecry' && node.flags?.battlecryPurchaseQuoteConsumed) return null;
  return candidate;
}

function projectPurchase(node, draft, candidate) {
  if (node.purchaseResources?.season15Pricing?.credits.length
    && boundQuoteKind(node, candidate) === 'battlecry')
    draft.flags = { ...draft.flags, battlecryPurchaseQuoteConsumed: true };
}

function creditPurchase(context, action, price) {
  const credits = context.purchaseResources?.season15Pricing?.credits;
  if (!credits?.length || !Number.isSafeInteger(action.buyerId) || !Number.isSafeInteger(price) || price < 0
    || boundQuoteKind(context, { action }) !== 'battlecry') return null;
  return { gameId: context.gameId, turn: context.turn, owner: context.playerId, buyerId: action.buyerId,
    offerId: action.entityId, cardId: action.cardId, price, credits };
}

function currentCreditPurchase(state, action, cardFor) {
  const owner = state.humanPlayer();
  const offer = state.entities.get(action.entityId);
  if (!owner || offer?.tags.ZONE !== 'PLAY' || offer.tags.CONTROLLER !== state.botPlayer()?.playerId) return null;
  const board = state.minionsOf(owner.playerId, 'PLAY');
  const season15Pricing = pricingSources(state, board, owner);
  return creditPurchase({ gameId: state.gameId, turn: state.turn, playerId: owner.playerId,
    shop: [offer], purchaseResources: { season15Pricing } },
  action, require('../shop-pricing').buyCost(state, action, { cardFor }));
}

function validateCredit(state, action, cardFor) {
  return isDeepStrictEqual(currentCreditPurchase(state, action, cardFor), action.battlecryPurchaseCreditExpected);
}

function captureCredit(state, action, cardFor) {
  const ledger = state.parser.lifeResourceLedger(), expected = action.battlecryPurchaseCreditExpected;
  const player = state.humanPlayer();
  // The client can send new Options while the buy's outer animation is
  // still open. A closed credit trigger inside it can settle payment first.
  const actions = [...ledger.actions.filter(row => row.completed), ...ledger.frames].filter(row =>
    Number.isSafeInteger(row.actionId) && row.channel === 'PowerTaskList'
    && row.cardId === 'TB_BaconShop_DragBuy' && row.owner === expected.owner
    && row.entityId === expected.buyerId && row.targetId === expected.offerId);
  const uses = ledger.identityFrames.filter(row => row.battlecryPurchaseCreditUse && row.completed
    && row.owner === expected.owner && expected.credits.some(credit => credit.markId === row.entityId));
  return { gameId: state.gameId, turn: state.turn, owner: player?.playerId, watermark: ledger.watermark(),
    expected: currentCreditPurchase(state, action, cardFor), known: !ledger.lost,
    payment: captureGoldPayment(state,action),
    purchases: actions.map(row => ({ actionId: row.actionId,frameId:row.frameId,
      creditUses: uses.filter(use => use.line > row.line && (use.parents.some(p => p.frameId === row.frameId)
        || ledger.hasTaskMetadata && ledger.taskBelongsTo(row.taskListId, use.taskListId)))
        .map(use => ({ markId: use.entityId, ...use.battlecryPurchaseCreditUse })),
    })) };
}

function verifyCredit(action, before, after) {
  const expected = action.battlecryPurchaseCreditExpected;
  const prior = before?.battlecryPurchaseCreditProof, next = after?.battlecryPurchaseCreditProof;
  if (!prior?.known || !next?.known || !isDeepStrictEqual(prior.expected, expected)
    || prior.watermark.streamId !== next.watermark.streamId || prior.watermark.epoch !== next.watermark.epoch
    || ['gameId', 'turn', 'owner'].some(key => prior[key] !== expected[key] || next[key] !== expected[key])) return null;
  const rows = next.purchases.filter(row => row.actionId > prior.watermark.actionSequence);
  if (rows.length !== 1 || !rows[0].creditUses.length) return null;
  const {actionId,frameId,creditUses}=rows[0];
  const payment=observedGoldPayment(prior.payment,next.payment,{cost:expected.price,
    context:{playerId:expected.owner,turn:expected.turn}});
  if(!payment||payment.paid>0&&payment.frameId!==frameId)return null;
  return {status:'confirmed',actionId,paidGold:payment.paid,creditUses};
}

function observedQuote(state, action, pricing, cardFor, classifyTavernSpell) {
  if (state.phase !== 'recruit' || state.parser?.clientBuild !== SEASON_15_BUILD
    || state.parser.gameType !== 'GT_BATTLEGROUNDS' || !action?.entityId) return null;
  const offer = state.entities.get(action.entityId);
  const definition = offer && cardFor?.(offer.cardId);
  const owner = state.humanPlayer();
  if (!owner || !offer || (action.cardId != null && offer.cardId !== action.cardId) || offer.tags.CONTROLLER !== state.botPlayer()?.playerId
    || !current.visible(offer, { types: ['MINION', 'BATTLEGROUND_SPELL'], zones: ['PLAY'] })
    || pricing.currency(offer) !== 'gold') return null;
  const kind = offerKind(offer, definition, classifyTavernSpell);
  if (!kind) return null;
  const season = seasonCardData(SEASON_15_BUILD), heroId = state.entities.get(owner.entityId)?.tags?.HERO_ENTITY;
  const sources = [], credits = [];
  for (const mark of state.entities.values()) {
    if (activeSource(mark, activeForms[kind], owner.playerId, cardFor, season)) {
      sources.push({ sourceEntityId: mark.id, sourceCardId: mark.cardId });
    }
    const credit = kind === 'battlecry' ? creditRow(mark, owner.playerId, heroId) : null;
    if (credit) credits.push(credit);
  }
  if (!credits.length && !sources.length) return null;
  // The buyer already includes the server's current modifiers. The mark is
  // preserved here as provenance only, without subtracting from the quote again.
  const priced = pricing.currentPrice(offer, pricing.observe(state), action, cardFor);
  const authority = kind === 'battlecry' && priced ? state.entities.get(priced.buyerId) : offer;
  const applied = current.currentTag(authority, 'COST') && authority.tagSources?.COST?.channel === 'PowerTaskList';
  const quote = sources.length && !applied ? null : priced;
  return { credits, quote, offerId: offer.id, cardId: offer.cardId, ...(sources.length ? { sources } : {}) };
}

module.exports = { observedQuote, pricingSources, bindPurchase, projectPurchase,
  creditPurchase, validateCredit, captureCredit, verifyCredit };
