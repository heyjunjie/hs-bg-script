'use strict';

const current = require('./current-visible-state');
const { currentTag } = current;

const integer = n => Number.isSafeInteger(n) && n >= 0;
const REFRESH_BUTTONS = new Map([['TB_BaconShop_8p_Reroll_Button', 59559], ['TB_BaconShop_1p_Reroll_Button', 59920]]);
const isRefreshButton = id => REFRESH_BUTTONS.has(id);
const offerTier = (e, cardFor) => {
  const n = e.tags?.TECH_LEVEL;
  return integer(n) && n > 0 ? n : cardFor?.(e.cardId)?.techLevel ?? null;
};

function frozenShopOrigin(offer, entities, bob) {
  const seed = entities?.get(offer.tags?.COPIED_FROM_ENTITY_ID), original = entities?.get(seed?.tags?.COPIED_FROM_ENTITY_ID);
  if (bob == null || offer.tags?.CONTROLLER !== bob || seed?.tags?.CONTROLLER !== bob || original?.tags?.CONTROLLER !== bob
    || seed.cardId !== offer.cardId || original.cardId !== offer.cardId || seed.tags.FROZEN !== 1 || seed.tags.ZONE !== 'REMOVEDFROMGAME') return null;
  const applied = (e, key) => e.tagSources?.[key]?.channel === 'PowerTaskList' && currentTag(e, key);
  const carry = applied(offer, 'COPIED_FROM_ENTITY_ID') && applied(seed, 'COPIED_FROM_ENTITY_ID') && applied(seed, 'FROZEN')
    && seed.zoneTransitions?.some(z => z.channel === 'PowerTaskList' && z.from === 'SETASIDE' && z.to === 'REMOVEDFROMGAME' && z.cardId === seed.cardId)
    && original.zoneTransitions?.some(z => z.channel === 'PowerTaskList' && z.to === 'PLAY' && z.cardId === original.cardId);
  return carry ? original : null;
}

function attributedOfferInsertions(state, block, { source, dbfId, owner, bob, cardFor }) {
  const rows = [...state.entities.values()],
    matches = z => z.channel === 'PowerTaskList' && z.line > block.line && z.line <= block.completedAtSource.line
      && z.causes?.some(f => f.frameId === block.frameId && f.entityId === source.id && f.cardId === source.cardId),
    produced = rows.filter(e => e.tags.CARDTYPE === 'MINION' && e.tags.CREATOR === source.id && e.tags.CREATOR_DBID === dbfId);
  const seeds = new Map();
  for (const entity of produced) {
    if (entity.tags.CONTROLLER !== owner) continue;
    const move = entity.zoneTransitions?.find(z => z.cardId === entity.cardId && z.to === 'SETASIDE' && matches(z));
    if (!move) continue;
    const group = seeds.get(entity.cardId) ?? [];
    group.push({ id: entity.id, line: move.line });
    seeds.set(entity.cardId, group);
  }
  for (const group of seeds.values()) group.sort((a, b) => a.line - b.line);
  const arrivals = produced.flatMap(e => {
    if (e.tags.CONTROLLER !== bob || !current.visible(e, { types: ['MINION'], zones: ['PLAY'] })
      || !['CREATOR', 'CREATOR_DBID', 'ZONE_POSITION'].every(k => current.currentTag(e, k))) return [];
    const entry = e.zoneTransitions?.find(z => z.cardId === e.cardId && z.to === 'PLAY' && matches(z));
    if (!entry) return [];
    const roll = entry.causes.findLast(f => ['PLAY', 'POWER'].includes(f.type) && f.owner === owner
      && isRefreshButton(f.cardId));
    return [{
      entityId: e.id, cardId: e.cardId, tier: offerTier(e, cardFor),
      position: e.tags.ZONE_POSITION, line: entry.line,
      refreshFrame: roll ? { entityId: roll.entityId, cardId: roll.cardId, owner: roll.owner, type: roll.type, startLine: roll.line, frameId: roll.frameId } : null,
    }];
  });
  const confirmed = [];
  for (const [cardId, group] of seeds) {
    const inserted = arrivals.filter(row => row.cardId === cardId).sort((a, b) => a.line - b.line);
    if (inserted.length !== group.length || !inserted.every((row, index) => group[index].line < row.line)) continue;
    inserted.forEach((row, index) => confirmed.push({ ...row, seedEntityId: group[index].id }));
  }
  return confirmed.sort((a, b) => a.line - b.line);
}

module.exports = { REFRESH_BUTTONS, isRefreshButton, offerTier, frozenShopOrigin, attributedOfferInsertions };
