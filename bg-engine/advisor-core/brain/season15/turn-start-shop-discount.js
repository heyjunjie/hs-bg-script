'use strict';

const BUILT_IN = new Set(['BG37_031', 'BG37_031_G']);
const OFFER_TYPES = new Set(['MINION', 'SPELL', 'BATTLEGROUND_SPELL']);
const MARK = 'BG37_031e';
const REDUCTION = 'BACON_REDUCE_BUY_COST';
const BUILD = 260747;
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;

function sourceFrame(frame, entity, game) {
  const turn = game?.tags.TURN, amount = entity?.tags.TAG_SCRIPT_DATA_NUM_1;
  if (frame.channel !== 'PowerTaskList' || !BUILT_IN.has(frame.cardId) || frame.type !== 'TRIGGER'
    || game?.tags.STEP !== 'MAIN_START_TRIGGERS' || game.tags.BACON_IN_COMBAT_PHASE === 1
    || !nonnegative(turn) || turn % 2 !== 1 || !nonnegative(amount)
    || entity.tags.ZONE !== 'PLAY' || entity.tags.CARDTYPE !== 'MINION'
    || entity.tags.SILENCED || entity.tags.DORMANT) return null;
  return { turn, amount, writes: [] };
}

function tag(ledger, entity, tag, prev, value, source) {
  if (source?.channel !== 'PowerTaskList' || tag !== REDUCTION && tag !== 'COST'
    || entity.tags.ZONE !== 'PLAY' || !OFFER_TYPES.has(entity.tags.CARDTYPE) || value === prev) return;
  const frame = ledger.frames.findLast(f => f.turnStartShopDiscount);
  if (frame && (!ledger.hasTaskMetadata || ledger.taskBelongsTo(frame.taskListId))) {
    frame.turnStartShopDiscount.writes.push({
      entityId: entity.id, cardId: entity.cardId, controller: entity.tags.CONTROLLER,
      tag, prev, value, line: source.line,
    });
  }
}

function isSourceMark(mark, frame, offer, shopOwner) {
  const { tags, tagSnapshot } = mark, attached = mark.tagSources?.ATTACHED;
  return mark.cardId === MARK && tags.CARDTYPE === 'ENCHANTMENT' && tags.ZONE === 'PLAY'
    && tags.ATTACHED === offer.id && [offer.id, frame.entityId].includes(tags.CREATOR)
    && [shopOwner, frame.owner].includes(tags.CONTROLLER) && tagSnapshot?.complete
    && tagSnapshot.channel === 'PowerTaskList' && tagSnapshot.line >= frame.line
    && attached?.channel === 'PowerTaskList' && attached.line > frame.line
    && attached.line <= frame.completedAtSource.line;
}

function observedOffer(state, action, pricing, cardFor) {
  if (state.phase !== 'recruit' || state.parser?.clientBuild !== BUILD || !action?.entityId) return null;
  const ledger = state.parser.lifeResourceLedger?.();
  if (!ledger || ledger.lost) return null;
  const frames = ledger.identityFrames.filter(f => f.turnStartShopDiscount?.turn === state.turn && f.completed
    && f.completedAtSource?.channel === 'PowerTaskList' && f.owner === state.humanPlayer()?.playerId
    && f.turnStartShopDiscount.writes.some(row => row.entityId === action.entityId));
  if (!frames.length) return null;
  const raw = state.entities.get(action.entityId), offer = raw && (state.currentEntity?.(raw) ?? raw);
  const shopOwner = state.botPlayer()?.playerId;
  if (!offer || offer.tags.ZONE !== 'PLAY' || offer.tags.CONTROLLER !== shopOwner
    || !OFFER_TYPES.has(offer.tags.CARDTYPE)) return null;
  const sources = [];
  for (const frame of frames) {
    const amount = frame.turnStartShopDiscount.amount;
    const change = frame.turnStartShopDiscount.writes.find(row => row.entityId === offer.id
      && row.cardId === offer.cardId && row.controller === shopOwner
      && row.line > frame.line && row.line <= frame.completedAtSource.line
      && (row.tag === REDUCTION && nonnegative(row.value) && row.value - (row.prev ?? 0) === amount
        || row.tag === 'COST' && offer.tags.CARDTYPE !== 'MINION' && nonnegative(row.prev) && nonnegative(row.value)
          && row.prev - row.value === Math.min(amount, row.prev)));
    if (!change) continue;
    const mark = [...state.entities.values()].find(mark => isSourceMark(mark, frame, offer, shopOwner));
    if (!mark) continue;
    sources.push({ entityId: frame.entityId, cardId: frame.cardId, amount, frameId: frame.frameId,
      markId: mark.id, attachedLine: mark.tagSources.ATTACHED.line, change });
  }
  if (!sources.length) return null;
  const quote = pricing.currency(offer) === 'gold'
    ? pricing.currentPrice(offer, pricing.observe(state), action, cardFor) : null;
  return { offerId: offer.id, cardId: offer.cardId, turn: state.turn, sources,
    status: quote ? 'confirmed-current-quote' : 'confirmed-discount-quote-unobserved', quote };
}

module.exports = { sourceFrame, tag, observedOffer };
