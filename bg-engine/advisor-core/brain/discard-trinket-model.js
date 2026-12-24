'use strict';

// Opt-in, pure resource model. Evidence: test/fixtures/discard-trinket-cards.json.
// This forecasts neither the initial acquisition bonus nor a Sludge cast. The
// legacy snapshot cost=2 is NOT the patch's old cost=3 catalogue edition.
const PORTRAIT = 'BG36_MagicItem_430';
const SLUDGE = 'BG36_301t';
const OLD_TEXT = '获取一张腐泥侵蚀。在你弃掉一张牌后，获取一张腐泥侵蚀。';
const CURRENT_TEXT = '获取一张腐泥侵蚀。在你弃掉一张法术牌后，获取一张腐泥侵蚀。';
const SLUDGE_TEXT = '使你的随从获得+{0}/+{1}。如果你弃掉本牌，则施放两次。';
const BANDIT_TEXT = '<b>发动（{1}）：</b>弃掉一张牌以获取{0}张<b><b>鲜血宝石</b>。</b>';
const DRIVER_TEXT = '在你的回合开始时，弃掉一张法术牌以获得4枚铸币。';
// These complete rules respond to a played minion, a played Demon, or a
// purchase/pressed power. A discard without a self-cast cannot fire them.
// Merely lacking the word "discard" does not prove an arbitrary rule inert.
const NON_DISCARD_RULES = new Map([
  ['BG36_MagicItem_811', '每回合中，你使用的第一个随从获得\n<b>圣盾</b>。'],
  ['BGS_004', '在你使用一张恶魔牌后，对你的英雄造成1点伤害并获得+{0}/+{1}。'],
  ['TB_BaconShop_HP_001', '使一个随从获得+{1}/+{1}。在你购买4张牌后提升。<i>（还剩{0}张！）</i>'],
]);
const integer = n => Number.isSafeInteger(n) && n >= 0;
const idOf = e => e?.id ?? e?.entityId;
const spellType = type => ['SPELL', 'BATTLEGROUND_SPELL'].includes(type);
const active = e => e?.tags?.ZONE === 'PLAY' && !e.tags.SILENCED
  && !e.tags.DORMANT && !e.tags.TO_BE_DESTROYED;
const lookup = (entities, id) => entities?.get?.(id) || null;
const cardFor = (cards, id) => cards?.getCard?.(id, false) || null;
const nonDiscardSemantics = new Map();
// These already defined events do not occur in this discard-only, all-rewards-
// fit prefix. Discard, hand-arrival and stat-change callbacks remain managed
// boundaries here; a partial or unknown semantic model supplies no proof.
const unrelatedEvents = new Set(['battlecry','deathrattle','rally','turn-end','turn-start',
  'purchase','sale','card-play','spell-cast','avenge','combat-start','combat-end',
  'activate','modify-battlecry-trigger','modify-turn-end-trigger']);
function resolvedNonDiscardRule(card) {
  const facts = require('../data/card-catalog.json').records[card.id];
  if (card.dbfId !== facts?.identity.dbfId || card.set !== 'Battlegrounds'
    || card.text !== (facts.printed.templateText ?? facts.printed.text)) return false;
  if (!nonDiscardSemantics.has(card.id)) {
    const model = require('../data/effect-semantics').compileEffect(card.id, { facts });
    nonDiscardSemantics.set(card.id, model.semanticStatus === 'resolved'
      && model.triggers.every(t => unrelatedEvents.has(t.event))
      && (model.scalingDependencies || []).every(t => unrelatedEvents.has(t.event))
      && model.effects.every(e => e.trigger == null || unrelatedEvents.has(e.trigger)));
  }
  return nonDiscardSemantics.get(card.id);
}

function cardType(entity, cards) {
  const card = cardFor(cards, entity?.cardId);
  if (card?.id !== entity?.cardId || card.set !== 'Battlegrounds'
    || !integer(card.dbfId) || card.dbfId === 0 || typeof card.text !== 'string'
    || entity.tags?.CARDTEXT != null && entity.tags.CARDTEXT !== card.text) return null;
  if (['Spell', 'Battleground_spell'].includes(card.type) && spellType(entity.tags?.CARDTYPE)) return 'spell';
  if (card.type === 'Minion' && entity.tags?.CARDTYPE === 'MINION') return 'minion';
  return null;
}
function evidence(card, cards) {
  return { cardId: card.id, dbfId: card.dbfId, text: card.text,
    catalogCost: card.cost, sourceSha256: cards.cardsSource.sha256,
    sourcePath: cards.cardsSource.cardsFile ?? null,
    jsonPointer: cards.cardsSource.cardPointers?.[card.id] ?? null };
}
function validHand(hand, playerId) {
  return Array.isArray(hand) && new Set(hand.map(idOf)).size === hand.length
    && hand.every(e => idOf(e) != null && e.cardId && e.tags?.ZONE === 'HAND'
      && e.tags.CONTROLLER === playerId);
}

/** before: exact pre-discard snapshot, including hero slot tags and handMax.
 * afterBase: the parent's known base result, WITHOUT this trinket reward.
 * event: one already selected discard (not a play/cast/sell), stable eventId,
 * discardedEntityId/cardId, sourceEntityId, phase, baseResolution.status='known',
 * unclipped baseResolution.generatedCount, and explicit unresolvedEffects[].
 * options: immutable, hash-bound cards and the real pre-discard entity Map.
 *
 * Only the Bandit (3/6 gems) and Driver (no generated cards) base event shapes
 * are recognized here. The parent still owns their legality, gold, stats and
 * base effects. Unknown chains are never upgraded by a supplied 'known'.
 * unresolvedEffects must come from the parent's effect inventory, including
 * quests, enchantments and persistent/global modifiers. An empty list cannot
 * be inferred from a static search for discard words. Other board/power rules
 * outside this model's complete non-discard rules remain unresolved here.
 * A fitting reward is added to an unordered membership projection. Competing
 * hand arrival order remains a boundary; overflow order is never guessed.
 */
function forecastDiscardTrinketReward(before, afterBase, event, { cards, entities } = {}) {
  const result = { status: 'observation-boundary', rewardStatus: 'unknown',
    scope: 'discard-trinket-reward-only', executionAuthority: false,
    rewards: [], nextState: null, reasons: [], obligations: [], source: null };
  const stop = reason => { result.reasons.push(reason); return result; };
  if (event?.kind !== 'discard' || typeof event.eventId !== 'string' || !event.eventId.trim())
    return stop('discard-event-unverified');
  const history = [before?.flags?.discardTrinketEvents, afterBase?.flags?.discardTrinketEvents];
  if (history.some(h => h != null && !Array.isArray(h))) return stop('discard-reward-history-unverified');
  const seen = [...new Set(history.flatMap(h => h || []))];
  if (seen.includes(event.eventId)) return stop('discard-reward-already-applied');
  const binding = cards?.cardsSource;
  if (binding?.immutable !== true || !/^[a-f0-9]{64}$/.test(binding.sha256 || '')
    || before?.cardsHash !== binding.sha256 || afterBase?.cardsHash !== binding.sha256)
    return stop('frozen-card-binding-unverified');
  const playerId = before?.playerId, hero = before?.hero, h = hero?.tags;
  if (!Number.isSafeInteger(playerId) || playerId <= 0 || h?.CONTROLLER !== playerId
    || h.CARDTYPE !== 'HERO' || h.ZONE !== 'PLAY'
    || h.BACON_SECOND_TRINKET_DATABASE_ID !== 134443
    || !integer(h.BACON_FIRST_TRINKET_DATABASE_ID) || h.BACON_FIRST_TRINKET_DATABASE_ID === 134443
    || afterBase?.hero?.tags?.BACON_SECOND_TRINKET_DATABASE_ID !== 134443)
    return stop('actual-second-trinket-slot-unverified');
  // A catalogue/pool entry or a matching name is not an owned slot entity.
  const owned = Array.isArray(before?.trinkets) ? before.trinkets.filter(e => e.cardId === PORTRAIT) : [];
  const source = owned?.length === 1 ? lookup(entities, idOf(owned[0])) : null;
  const s = source?.tags;
  if (!(entities instanceof Map) || !source || source.cardId !== PORTRAIT || idOf(source) !== idOf(owned[0])
    || s?.CONTROLLER !== playerId || s.CARDTYPE !== 'BATTLEGROUND_TRINKET'
    || s.BACON_TRINKET !== 1 || !active(source)) return stop('owned-trinket-entity-unverified');
  if (Array.from(entities.values()).filter(e => e.cardId === PORTRAIT
    && e.tags?.CONTROLLER === playerId && active(e)).length !== 1)
    return stop('owned-trinket-entity-unverified');
  const printed = cardFor(cards, PORTRAIT);
  if (printed?.id !== PORTRAIT || printed.dbfId !== 134443 || printed.set !== 'Battlegrounds'
    || printed.type !== 'Battleground_trinket' || printed.spellSchool !== 'GREATER_TRINKET'
    || ![OLD_TEXT, CURRENT_TEXT].includes(printed.text)
    || printed.tags?.TAG_SCRIPT_DATA_NUM_1 !== 1 || printed.tags?.TAG_SCRIPT_DATA_NUM_2 !== 1
    || s.CARDTEXT != null && s.CARDTEXT !== printed.text
    || [1, 2].some(n => s[`TAG_SCRIPT_DATA_NUM_${n}`] != null && s[`TAG_SCRIPT_DATA_NUM_${n}`] !== 1
      || owned[0][`scriptDataNum${n}`] != null && owned[0][`scriptDataNum${n}`] !== 1))
    return stop('complete-portrait-rule-unverified');
  result.source = { ...evidence(printed, cards), entityId: idOf(source), slot: 'second',
    version: printed.text === CURRENT_TEXT ? 'current-spell-only' : 'legacy-any-card' };
  const rawTrinkets = Array.from(entities.values()).filter(e => e.tags?.CONTROLLER === playerId
    && e.tags.ZONE === 'PLAY' && e.tags.BACON_TRINKET === 1);
  const trinketCards = rawTrinkets.map(e => cardFor(cards, e.cardId));
  if (rawTrinkets.length !== 2 || before.trinkets.length !== 2
    || new Set(before.trinkets.map(idOf)).size !== 2
    || rawTrinkets.some(e => !before.trinkets.some(p => idOf(p) === idOf(e) && p.cardId === e.cardId))
    || rawTrinkets.some(e => e.tags.CARDTYPE !== 'BATTLEGROUND_TRINKET')
    || trinketCards.some((c, i) => c?.id !== rawTrinkets[i].cardId
      || c.type !== 'Battleground_trinket' || c.set !== 'Battlegrounds')
    || !trinketCards.some(c => c.dbfId === h.BACON_FIRST_TRINKET_DATABASE_ID)
    || afterBase.hero?.tags?.BACON_FIRST_TRINKET_DATABASE_ID !== h.BACON_FIRST_TRINKET_DATABASE_ID)
    return stop('trinket-inventory-unverified');
  const target = Array.isArray(before?.hand) ? before.hand.find(e => idOf(e) === event.discardedEntityId) : null;
  const rawTarget = target ? lookup(entities, idOf(target)) : null;
  if (!target || target.cardId !== event.discardedCardId || target.tags?.ZONE !== 'HAND'
    || target.tags.CONTROLLER !== playerId || target.tags.CANT_DISCARD
    || !rawTarget || idOf(rawTarget) !== idOf(target) || rawTarget.cardId !== target.cardId
    || rawTarget.tags?.CONTROLLER !== playerId || rawTarget.tags.ZONE !== 'HAND'
    || rawTarget.tags.CARDTYPE !== target.tags.CARDTYPE || rawTarget.tags.CANT_DISCARD)
    return stop('discard-target-unverified');
  const type = cardType(target, cards);
  if (!type) return stop('discarded-card-type-unverified');
  if (printed.text === CURRENT_TEXT && type !== 'spell') {
    result.status = 'not-applicable'; result.rewardStatus = 'known'; return result;
  }
  const reward = cardFor(cards, SLUDGE);
  if (reward?.id !== SLUDGE || reward.dbfId !== 132140 || reward.set !== 'Battlegrounds'
    || reward.type !== 'Battleground_spell' || reward.spellSchool !== 'TAVERN'
    || reward.text !== SLUDGE_TEXT || reward.cost !== 1 || reward.techLevel !== 4
    || reward.tags?.TAG_SCRIPT_DATA_NUM_1 !== 1 || reward.tags?.TAG_SCRIPT_DATA_NUM_2 !== 1)
    return stop('complete-sludge-card-unverified');
  result.rewardEvidence = evidence(reward, cards);
  if (event.baseResolution?.status !== 'known' || !integer(event.baseResolution.generatedCount))
    return stop('base-discard-resolution-unverified');
  if (!Array.isArray(event.unresolvedEffects) || event.unresolvedEffects.length
    || before.pendingChoice || afterBase?.pendingChoice || afterBase?.terminal)
    return stop('other-effects-unresolved');
  // Reject self-casts (Sludge, Power Cell, etc.) instead of silently forecasting
  // just the portrait while erasing the discarded card's actual effect.
  if (/弃/.test(cardFor(cards, target.cardId).text)){
    const capacity=event.baseResolution.discardCapacity,
      capacityBefore=integer(before.goldCap)?before.goldCap:null,capacityAfter=capacityBefore===null?null:capacityBefore+2;
    if (!require('./economy-investment').corruptedCoinSource(target,before,id=>cardFor(cards,id))
      ||capacity?.kind!=='gold-cap-increase'||capacity.sourceEntityId!==idOf(target)||capacity.sourceCardId!==target.cardId
      ||capacity.targetEntityId!==idOf(target)||capacity.targetCardId!==target.cardId
      ||capacity.capacityIncrease!==2||capacity.currentGoldGain!==0
      ||capacity.capacityBefore!==capacityBefore||capacity.capacityAfter!==capacityAfter||afterBase.goldCap!==capacityAfter
      ||!require('node:util').isDeepStrictEqual(capacity.context,require('./spell-runtime-context').stamp(before)))
      return stop('discarded-card-chain-unmodeled');
  }
  const boardSource = Array.isArray(before.board) ? before.board.find(e => idOf(e) === event.sourceEntityId) : null;
  const initiator = boardSource ? lookup(entities, idOf(boardSource)) : null;
  const initCard = cardFor(cards, initiator?.cardId);
  const count = event.baseResolution.generatedCount;
  const bandit = ['BG28_582', 'BG28_582_G'].includes(initiator?.cardId)
    && initCard?.text === BANDIT_TEXT && initCard.type === 'Minion' && initCard.set === 'Battlegrounds'
    && initCard.tags?.TAG_SCRIPT_DATA_NUM_1 === (initiator.cardId.endsWith('_G') ? 6 : 3)
    && integer(initiator.tags?.TAG_SCRIPT_DATA_NUM_1)
    && (initCard.scriptNums?.[1] ?? initCard.tags.TAG_SCRIPT_DATA_NUM_2) === 0 && integer(initiator.tags.TAG_SCRIPT_DATA_NUM_2)
    && initiator.tags.INTERACTABLE_OBJECT === 1 && initiator.tags.EXHAUSTED === 0
    && !before.flags?.activated?.[idOf(initiator)] && event.phase === 'recruit'
    && count === initiator.tags.TAG_SCRIPT_DATA_NUM_1;
  const driver = initiator?.cardId === 'BG28_585' && initCard?.text === DRIVER_TEXT
    && initCard.type === 'Minion' && initCard.set === 'Battlegrounds' && type === 'spell'
    && event.phase === 'turn-start' && count === 0;
  if ((!bandit && !driver) || initCard?.id !== initiator?.cardId || boardSource?.cardId !== initiator?.cardId
    || idOf(initiator) !== idOf(boardSource) || !active(initiator) || initiator.tags.CONTROLLER !== playerId
    || initiator.tags.CARDTYPE !== 'MINION' || !Number.isFinite(initiator.tags.HEALTH)
    || initiator.tags.HEALTH - (initiator.tags.DAMAGE || 0) <= 0
    || initiator.tags.CARDTEXT != null && initiator.tags.CARDTEXT !== initCard.text
      && initiator.tags.CARDTEXT !== initCard.text?.replace(/\{(\d+)\}/g,(_,n)=>String(initiator.tags['TAG_SCRIPT_DATA_NUM_'+(Number(n)+1)])))
    return stop('base-discard-resolution-unverified');
  if (!Array.isArray(before.board) || !Array.isArray(before.trinkets) || !Array.isArray(before.heroPowers))
    return stop('discard-listener-inventory-unverified');
  const listeners = [...before.board, ...before.trinkets, ...before.heroPowers];
  for (const entity of listeners) {
    if (idOf(entity) === idOf(source) || idOf(entity) === idOf(initiator)) continue;
    const card = cardFor(cards, entity.cardId);
    if (card?.id !== entity.cardId || typeof card.text !== 'string')
      return stop('discard-listener-inventory-unverified');
    if (/弃/.test(card.text)) return stop(`other-discard-chain-unmodeled:${entity.cardId}`);
    const raw = lookup(entities, idOf(entity));
    if (!raw || idOf(raw) !== idOf(entity) || raw.cardId !== entity.cardId
      || raw.tags?.CONTROLLER !== playerId || raw.tags.ZONE !== 'PLAY')
      return stop('discard-listener-inventory-unverified');
    if (card.text !== NON_DISCARD_RULES.get(entity.cardId) && !resolvedNonDiscardRule(card)
      || raw.tags.CARDTEXT != null && raw.tags.CARDTEXT !== card.text)
      return stop(`listener-rule-unmodeled:${entity.cardId}`);
  }
  const max = before.handMax;
  if (!integer(max) || max < 1 || afterBase?.handMax !== max
    || !Array.isArray(before.hand) || before.hand.length > max)
    return stop('hand-capacity-unverified');
  const afterDiscard = before.hand.length - 1, required = afterDiscard + count + 1;
  result.capacity = { max, afterDiscard, baseGeneratedCount: count, rewardCount: 1, required };
  result.order = { discardFirst: true, relativeToBaseRewards: count ? 'unverified' : 'no-base-card-rewards' };
  // Acceptance is order-independent only when ALL un-clipped rewards fit.
  if (required > max) return stop('competing-reward-capacity-order-unverified');
  if (!validHand(before.hand, playerId) || !validHand(afterBase?.hand, playerId)
    || afterBase.hand.length !== afterDiscard + count
    || afterBase.hand.some(e => idOf(e) === idOf(target))) return stop('base-hand-resolution-unverified');
  const remaining = before.hand.filter(e => idOf(e) !== idOf(target));
  if (remaining.some(e => !afterBase.hand.some(a => idOf(a) === idOf(e) && a.cardId === e.cardId)))
    return stop('base-hand-resolution-unverified');
  const additions = afterBase.hand.filter(e => !remaining.some(a => idOf(a) === idOf(e)));
  if (additions.length !== count || additions.some(e => e.cardId !== 'BG20_GEM' || !cardType(e, cards)))
    return stop('base-hand-resolution-unverified');
  const plannedId = `gen:discard-trinket:${event.eventId}:${idOf(source)}:${SLUDGE}`;
  if (lookup(entities, plannedId) || [...afterBase.hand, ...afterBase.board].some(e => idOf(e) === plannedId))
    return stop('planned-reward-id-collision');
  // Identity and membership only. Printed cost/script values are evidence,
  // NOT observed live values; the output is not a receipt or executable ID.
  const generated = { id: plannedId, cardId: SLUDGE, generated: true,
    plannedBy: 'discard-trinket-model', sourceEntityId: idOf(source), discardEventId: event.eventId,
    tags: { CARDTYPE: 'BATTLEGROUND_SPELL', ZONE: 'HAND', CONTROLLER: playerId } };
  result.rewards = [generated]; result.rewardStatus = 'known';
  result.status = count ? 'observation-boundary' : 'known';
  if (count) result.reasons.push('hand-arrival-order-unverified');
  result.obligations.push('reward-live-parameters-and-future-cast-unmodeled');
  result.nextState = { ...afterBase, hand: [...afterBase.hand, generated],
    flags: { ...afterBase.flags, discardTrinketEvents: [...seen, event.eventId],
      ...(count ? { handOrderObservationRequired: true } : {}) } };
  return result;
}

module.exports = { forecastDiscardTrinketReward };
