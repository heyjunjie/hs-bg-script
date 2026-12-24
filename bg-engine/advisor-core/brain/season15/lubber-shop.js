'use strict';

const { seasonCardData, SEASON_15_BUILD } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const activity = require('../../data/current-activity');
const slots = require('../../data/current-script-slots');
const { exactVariants } = require('../../data/guide-rule-text');
const forms = /^BG34_Giant_066(?:_G)?$/;

function inspect(context, source, cardFor) {
  if (context.mode !== 'solo' || context.clientBuild !== SEASON_15_BUILD || !forms.test(source?.cardId)
    || !current.visible(source, { types: ['MINION'], zones: ['HAND'] })
    || activity.read(source, 'DORMANT').value !== false || activity.read(source, 'SILENCED').value !== false) return null;
  const definition = seasonCardData(SEASON_15_BUILD).card(source.cardId), card = cardFor(source.cardId);
  const count = slots.read(source, 1).value;
  if (card?.id !== definition.id || card.dbfId !== definition.dbfId || card.text !== definition.text
    || count !== definition.scriptNums[0]
    || [source.cardText, source.tags.CARDTEXT].some(text => text != null && !exactVariants(definition.text, source.tags).includes(text))) return null;
  return { sourceEntityId: source.id, cardId: source.cardId, dbfId: definition.dbfId, count,
    quality: 2*count, shopOwner: context.botPlayerId, build: SEASON_15_BUILD };
}

function capture(state, binding, cardFor) {
  const parser = state.parser, ledger = parser.lifeResourceLedger();
  const rows = [];
  for (const entity of state.entities.values()) {
    const tags = entity.tags, snapshot = entity.tagSnapshot;
    if (tags.CONTROLLER !== binding.shopOwner || tags.CREATOR !== binding.sourceEntityId || tags.CREATOR_DBID !== binding.dbfId
      || !current.visible(entity, { types: ['BATTLEGROUND_SPELL'], zones: ['PLAY'] })
      || cardFor(entity.cardId)?.spellSchool !== 'TAVERN') continue;
    const move = entity.zoneTransitions?.findLast(z => z.to === 'PLAY' && z.cardId === entity.cardId && z.channel === 'PowerTaskList');
    if (!move || !snapshot?.complete || !['CREATOR','CREATOR_DBID'].every(tag => current.currentTag(entity, tag))) continue;
    rows.push({ entityId: entity.id, cardId: entity.cardId, position: tags.ZONE_POSITION, line: move.line });
  }
  return { line: parser.lineNumber, streamId: ledger.streamId, epoch: ledger.epoch, rows };
}

function receipt(binding, before, after, entered) {
  const offers = entered && before?.streamId === after?.streamId && before?.epoch === after?.epoch
    ? after.rows.filter(row => row.line > before.line && !before.rows.some(old => old.entityId === row.entityId)) : [];
  const matched = offers.length === binding.count;
  return { status: matched ? 'confirmed' : 'unobserved', expectedCount: binding.count, offers,
    stockCountConfirmed: matched, scope: 'new source-attributed Tavern spells in the physical shop' };
}

module.exports = { inspect, capture, receipt };