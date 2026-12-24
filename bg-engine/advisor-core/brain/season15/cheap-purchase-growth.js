'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const { captureGoldPayment, observedGoldPayment } = require('../receipts/gold-payment');

const forms = new Map([['BG37_033', 1], ['BG37_033_G', 2]]);
const rowId = e => e?.id ?? e?.entityId;
const integer = n => Number.isSafeInteger(n) && n >= 0;
const row = e => ({ id: rowId(e), cardId: e.cardId, attack: e.tags.ATK, health: e.tags.HEALTH });
const boundary = reason => ({ status: 'observation_boundary', reason });

function createCheapPurchaseGrowth({ seasonCardData, clientBuild, current, activity, slots, races, pricing, runtime, projectStats }) {
  const active = e => activity.read(e, 'SILENCED').value === false
    && activity.read(e, 'DORMANT').value === false;

  function inspect(node, action, cards) {
    if (node.clientBuild !== clientBuild || action?.kind !== 'buy') return null;
    const carriers = (node.board || []).filter(e => forms.has(e.cardId) && active(e));
    if (!carriers.length) return null;
    const cardFor = id => cards?.getCard?.(id, false);
    const offer = node.shop.find(e => rowId(e) === action.entityId && e.cardId === action.cardId);
    if (!offer || pricing.currency(offer) !== 'gold') return boundary('cheap-purchase-gold-currency-unobserved');
    const quote = pricing.currentPrice(offer, node.purchaseResources, action, cardFor);
    if (!quote || !current.visible(offer, { types: ['MINION', 'BATTLEGROUND_SPELL', 'SPELL'], zones: ['PLAY'] }) || offer.tags.CONTROLLER !== node.botPlayerId)
      return boundary('cheap-purchase-bound-quote-unobserved');
    if (quote.price > 2) return null;
    const context = runtime.stamp(node);
    if (!context) return boundary('cheap-purchase-recruit-scope-unobserved');
    const catalog = seasonCardData(node.clientBuild).catalog.records;
    const sources = carriers.map(source => {
      const definition = catalog[source.cardId], card = cardFor(source.cardId);
      if (card?.dbfId !== definition.identity.dbfId || card.text !== definition.printed.templateText
        || !current.visible(source, { types: ['MINION'], zones: ['PLAY'] }) || source.tags.CONTROLLER !== node.playerId) return null;
      const attack = slots.read(source, 1).value, health = slots.read(source, 2).value;
      return [attack, health].every(integer) ? { id: rowId(source), cardId: source.cardId, attack, health,
        times: forms.get(source.cardId) } : null;
    });
    if (sources.includes(null)) return boundary('cheap-purchase-caster-slots-unobserved');
    const recipients = [];
    for (const unit of node.board) {
      if (activity.read(unit, 'DORMANT').value === true) continue;
      const types = races.read(unit, node, cardFor);
      if (!types) return boundary('cheap-purchase-effective-tribe-unobserved');
      if (!types.races.some(type => type === 'PIRATE' || type === 'ALL')) continue;
      if (!current.visible(unit, { types: ['MINION'], zones: ['PLAY'] }) || unit.tags.CONTROLLER !== node.playerId
        || ![unit.tags.ATK, unit.tags.HEALTH].every(integer)) return boundary('cheap-purchase-target-unobserved');
      recipients.push(row(unit));
    }
    return { status: 'known', context, offerId: rowId(offer), offerCardId: offer.cardId,
      cardType: offer.tags.CARDTYPE, shopOwner: node.botPlayerId, quote, sources, recipients };
  }

  function complete(base, expected, cards) {
    if (!base.nextState || !['known', 'observation_boundary'].includes(base.status)) return base;
    const unavailable = reason => ({ ...base, status: 'observation_boundary', admissibleOutcomes: undefined,
      nextState: { ...base.nextState, flags: { ...base.nextState.flags, cheapPurchaseGrowthObservationRequired: true }},
      reasons: [...(base.reasons || []), reason] });
    if (expected.status !== 'known') return unavailable(expected.reason);
    const result = { ...base, cheapPurchaseGrowthExpected: expected };
    if (!expected.recipients.length) return result;
    const worlds = [];
    for (const state of base.admissibleOutcomes?.outcomes ?? [base.nextState]) {
      const draft = structuredClone(state);
      if (!expected.recipients.every(target => draft.board.some(e => rowId(e) === target.id && e.cardId === target.cardId)))
        return unavailable('cheap-purchase-current-roster-changed');
      for (const source of expected.sources) {
        const primaryStatSequence = Array.from({ length: source.times }, () => expected.recipients.map(target => ({
          mode: 'add', targetZone: 'BOARD', targetId: target.id, attack: source.attack, health: source.health,
        }))).flat();
        const modeled = projectStats(draft, source, {
          cards, primaryStatSequence, primaryEndOnly: true, projectedOrder: true,
        });
        if (modeled.status !== 'modeled' || modeled.unpriced?.length) return unavailable('cheap-purchase-stat-callback-unobserved');
        draft.transitionEvents = [...(draft.transitionEvents || []), ...modeled.events.map(event => ({
          ...event, phase: 'recruit', lifetime: 'permanent', effectId: 'cheap-purchase-pirate-growth',
        }))];
      }
      worlds.push(draft);
    }
    return { ...result, nextState: worlds[0], events: worlds[0].transitionEvents,
      ...(base.admissibleOutcomes ? { admissibleOutcomes: { ...base.admissibleOutcomes, outcomes: worlds }} : {}) };
  }

  function capture(state, action, cardFor) {
    const ctx = runtime.fromState(state, cardFor);
    if (!ctx) return null;
    const ledger = state.parser?.lifeResourceLedger?.();
    const candidates = action.cheapPurchaseGrowthExpected?.recipients.map(e => e.id) ?? [];
    const marks = [...state.entities.values()].filter(e => e.cardId === 'BG37_033e'
      && e.tags.CONTROLLER === ctx.playerId && candidates.includes(e.tags.ATTACHED)).map(e => ({
      id: e.id, creator: e.tags.CREATOR, attached: e.tags.ATTACHED, zone: e.tags.ZONE,
      snapshot: e.tagSnapshot, applied: e.tagSources?.ATTACHED,
      attack: slots.read(e, 1).value, health: slots.read(e, 2).value,
    }));
    return { expected: inspect({ ...ctx, purchaseResources: pricing.observe(state) }, action, { getCard: cardFor }),
      context: runtime.stamp(ctx), mark: ledger?.watermark(), line: state.parser?.lineNumber,
      ledgerKnown: ledger && !ledger.lost, actions: ledger?.actions.filter(e => e.targetId === action.entityId) ?? [],
      payment:captureGoldPayment(state,action),marks,board:ctx.board.map(row) };
  }

  function validate(state, action, cardFor) {
    return equal(capture(state, action, cardFor)?.expected, action.cheapPurchaseGrowthExpected);
  }

  function verify(action, before, after) {
    const expected = action.cheapPurchaseGrowthExpected, prior = before?.cheapPurchaseGrowthProof, next = after?.cheapPurchaseGrowthProof;
    const unknown = reason => ({ status: 'unobserved', reason });
    if (!expected || !prior?.ledgerKnown || !next?.ledgerKnown || !equal(prior.expected, expected)
      || !equal(prior.context, next.context) || prior.mark.streamId !== next.mark.streamId || prior.mark.epoch !== next.mark.epoch)
      return unknown('cheap-purchase-receipt-context');
    const actor = expected.cardType === 'MINION' ? 'TB_BaconShop_DragBuy' : 'TB_BaconShop_DragBuy_Spell';
    const frames = next.actions.filter(p => p.actionId > prior.mark.actionSequence && p.completed && p.channel === 'PowerTaskList'
      && p.owner === expected.context.playerId && p.cardId === actor && p.entityId === expected.quote.buyerId
      && p.targetId === expected.offerId);
    if (frames.length !== 1) return unknown('cheap-purchase-applied-buy-frame');
    const [frame] = frames;
    const acquired = after.entity;
    const merged=action.tripleAcquisitionReceipt?.status==='confirmed'
      && action.tripleAcquisitionReceipt.consumedIds?.includes(expected.offerId);
    if (!merged && (acquired?.id !== expected.offerId || acquired.cardId !== expected.offerCardId
      || acquired.controller !== expected.context.playerId || acquired.zone !== 'HAND'))
      return unknown('cheap-purchase-acquisition');
    const payment=observedGoldPayment(prior.payment,next.payment,{cost:expected.quote.price,context:expected.context});
    if(!payment||payment.paid>0&&payment.frameId!==frame.frameId)
      return unknown('cheap-purchase-applied-price');
    const beforeMarks = new Set(prior.marks.map(m => m.id));
    const marks = next.marks.filter(m => !beforeMarks.has(m.id) && m.applied?.channel === 'PowerTaskList'
      && m.snapshot?.complete && m.snapshot.channel === 'PowerTaskList' && m.zone === 'PLAY' && m.applied.line > frame.line
      && m.applied.line <= frame.completedAtSource?.line);
    for (const target of expected.recipients) {
      const actual = next.board.find(e => e.id === target.id && e.cardId === target.cardId);
      if (!actual) return unknown('cheap-purchase-recipient');
      let attack = 0, health = 0;
      for (const source of expected.sources) {
        const own = marks.filter(m => m.creator === source.id && m.attached === target.id);
        const a = source.attack * source.times, h = source.health * source.times;
        if (!own.length || own.some(m => !integer(m.attack) || !integer(m.health))
          || own.reduce((sum, m) => sum + m.attack, 0) !== a || own.reduce((sum, m) => sum + m.health, 0) !== h)
          return unknown('cheap-purchase-source-enchantment');
        attack += a;
        health += h;
      }
      if (actual.attack < target.attack + attack || actual.health < target.health + health)
        return unknown('cheap-purchase-recipient-stats');
    }
    return { status: 'confirmed', actionId: frame.actionId, paidGold: payment.paid,
      recipients: expected.recipients.map(e => e.id) };
  }

  return { inspect, complete, capture, validate, verify };
}

module.exports = { createCheapPurchaseGrowth };
