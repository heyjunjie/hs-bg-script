'use strict';

const { SEASON_15_BUILD, battlecruiserPower, isBattlecruiserUpgrade } = require('../../data/season15-hero-sources');
const { seasonCardData } = require('../../data/season-card-data');
const { battlecruiserRule } = require('../../data/battlecruiser-upgrade-rules');
const current = require('../../data/current-visible-state');
const slots = require('../../data/current-script-slots');

function captureRefresh(state, action, owner, shopOwner, { currentTag, visible }) {
  if (action.kind !== 'refresh' || state.parser.clientBuild !== SEASON_15_BUILD
    || state.parser.gameType !== 'GT_BATTLEGROUNDS') return null;
  const rows = [...state.entities.values()];
  const powers = rows.filter(entity => entity.cardId === battlecruiserPower && entity.tags.CONTROLLER === owner
    && visible(entity, { types: ['HERO_POWER'], zones: ['PLAY'] }));
  if (!powers.length) return null;
  const ledger = state.parser.lifeResourceLedger();
  if (ledger.lost) return null;
  const powerIds = powers.map(entity => entity.id);
  const offers = rows.flatMap(entity => {
    if (!isBattlecruiserUpgrade(entity.cardId) || entity.tags.CONTROLLER !== shopOwner
      || !visible(entity, { types: ['BATTLEGROUND_SPELL'], zones: ['PLAY'] })) return [];
    const entry = entity.zoneTransitions?.findLast(move => move.to === 'PLAY' && move.cardId === entity.cardId
      && move.channel === 'PowerTaskList');
    const frames = entry?.causes ?? [];
    const refresh = frames.find(frame => frame.entityId === action.entityId && frame.cardId === action.cardId
      && frame.owner === owner && frame.channel === 'PowerTaskList' && ['POWER', 'PLAY'].includes(frame.type));
    const power = refresh && frames.find(frame => frame.cardId === battlecruiserPower && powerIds.includes(frame.entityId)
      && frame.owner === owner && frame.channel === 'PowerTaskList' && ['POWER', 'TRIGGER'].includes(frame.type)
      && frame.line > refresh.line && frame.line < entry.line);
    if (!power || ledger.frames.some(frame => [power.frameId, refresh.frameId].includes(frame.frameId))) return [];
    const cost = entity.tags.COST;
    return [{ entityId: entity.id, cardId: entity.cardId, sourceEntityId: power.entityId, sourceCardId: power.cardId,
      refreshFrameId: refresh.frameId, sourceFrameId: power.frameId, line: entry.line,
      cost: currentTag(entity, 'COST') && Number.isSafeInteger(cost) && cost >= 0 ? cost : null }];
  });
  return { powerIds, offers };
}

function refreshArrivals(before, after, added) {
  if (!before.battlecruiser || !after.battlecruiser) return [];
  const addedIds = new Set(added.map(row => row.entityId));
  return after.battlecruiser.offers.filter(offer => addedIds.has(offer.entityId)
    && before.battlecruiser.powerIds.includes(offer.sourceEntityId)
    && offer.line > before.line && offer.line <= after.line);
}

const upgradeEffect = 'battlecruiser-upgrade-installation';
const hostIds = new Set(['BG31_HERO_801pt', 'BG31_HERO_801pt_G']);
const construction = 'BG31_HERO_801ptfe', bunker = 'BG31_HERO_801pthe';

function activeAttachment(state, mark, owner) {
  if (state.parser.clientBuild !== SEASON_15_BUILD || state.parser.gameType !== 'GT_BATTLEGROUNDS'
    || mark.tags.CONTROLLER !== owner || !current.visible(mark, { types: ['ENCHANTMENT'], zones: ['PLAY'] })) return null;
  const host = state.entities.get(mark.tags.ATTACHED);
  if (!hostIds.has(host?.cardId) || host.tags.CONTROLLER !== owner) return null;
  const unit = state.currentEntity?.(host) ?? host;
  const activity = require('../../data/current-activity');
  return current.visible(unit, { types: ['MINION'], zones: ['PLAY'] })
    && activity.read(unit, 'SILENCED').value === false && activity.read(unit, 'DORMANT').value === false ? unit : null;
}

function pricedUpgrade(offer) {
  if (!isBattlecruiserUpgrade(offer.cardId)) return false;
  return seasonCardData(SEASON_15_BUILD).catalog.records[offer.cardId].printed.cost > 0;
}

function installation(ctx, spell, target) {
  const { catalog } = seasonCardData(SEASON_15_BUILD);
  const effect = battlecruiserRule(catalog.records[spell.cardId], null, catalog.records)?.effects[0];
  if (!effect?.attachmentId) return null;
  const hosts = [...ctx.board, ...ctx.hand].filter(unit => hostIds.has(unit.cardId)
    && unit.tags.CONTROLLER === ctx.playerId && !unit.tags.DORMANT
    && current.visible(unit, { types: ['MINION'], zones: ['PLAY', 'HAND'] })
    && (target == null || unit.id === target));
  if (!hosts.length) return null;
  const slot = effect.amount?.slot ?? null;
  const amount = slot === null ? null : slots.read(spell, slot).value ?? effect.amount.printedDefault;
  if (slot !== null && (!Number.isSafeInteger(amount) || amount < 1)) return null;
  const stat = effect.stat ?? null, definiteBoardHost = hosts.length === 1 && hosts[0].tags.ZONE === 'PLAY';
  return { marker: effect.attachmentId, slot, amount,
    pair: stat && definiteBoardHost ? (stat === 'attack' ? [amount, 0] : [0, amount]) : null,
    hosts: hosts.map(unit => ({ id: unit.id, cardId: unit.cardId, owner: unit.tags.CONTROLLER, zone: unit.tags.ZONE })) };
}

function installed(expected, before, after, frame) {
  const { upgrade, source, sourceDbfId } = expected, field = upgrade.slot === null ? null : `TAG_SCRIPT_DATA_NUM_${upgrade.slot}`;
  const inFrame = source => source?.channel === 'PowerTaskList' && source.line > frame.line
    && source.line <= frame.completedAtSource.line;
  const earlier = new Map(before.marks.map(mark => [mark.id, mark]));
  const marks = after.marks.flatMap(mark => {
    const host = upgrade.hosts.find(unit => unit.id === mark.target && unit.owner === mark.owner);
    if (!host || !after.upgradeHosts.some(unit => unit.id === host.id && unit.cardId === host.cardId
      && unit.owner === host.owner && unit.zone === host.zone)) return [];
    const previous = earlier.get(mark.id);
    if (!previous) {
      if (!current.newAttachmentInFrame(mark, frame, before.marks) || mark.creator !== source.id
        || mark.creatorDbfId !== sourceDbfId || field && (!inFrame(mark.sources[field])
          || mark.pair[upgrade.slot - 1] !== upgrade.amount)) return [];
    } else if (!field || previous.target !== mark.target || previous.owner !== mark.owner
      || !Number.isSafeInteger(previous.pair[upgrade.slot - 1])
      || mark.pair[upgrade.slot - 1] !== previous.pair[upgrade.slot - 1] + upgrade.amount
      || !inFrame(mark.sources[field])) return [];
    return [{ entityId: mark.id, cardId: upgrade.marker, hostEntityId: host.id, hostCardId: host.cardId,
      ...(field ? { slot: upgrade.slot, increase: upgrade.amount } : {}) }];
  });
  return marks.length ? marks : null;
}

module.exports = { captureRefresh, refreshArrivals, upgradeEffect, isBattlecruiserUpgrade, installation, installed,
  construction, bunker, activeAttachment, pricedUpgrade };
