'use strict';

const current = require('./current-visible-state');
const slots = require('./current-script-slots');
const { CARD, DBF, ready } = require('./undead-aura-state');

const TEXT = '使亡灵获得攻击力。';
const BATTLECRIES = new Set(['BG25_011', 'BG25_011_G']);
const integer = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => integer(n) && n > 0;
const plain = s => String(s ?? '').replace(/<[^>]*>|\s/g, '');

function battlecryDefinition(card, id) {
  const gold = id === 'BG25_011_G';
  return BATTLECRIES.has(id) && card?.id === id && card.dbfId === (gold ? 95268 : 95267)
    && card.type === 'Minion' && card.set === 'Battlegrounds'
    && plain(card.text) === `战吼：在本局对战中，你的亡灵拥有+${gold ? 2 : 1}攻击力（无论它们在哪）。`;
}

function definition(card) {
  return card?.id === CARD && card.dbfId === DBF && card.type === 'Enchantment' && card.set === 'Battlegrounds'
    && plain(card.text) === TEXT && card.tags?.UNKNOWN_2860 === 1
    && Array.from({ length: 6 }, (_, i) => i + 1).every(n => (card.scriptNums?.[n - 1] ?? null) === null && card.tags?.['TAG_SCRIPT_DATA_NUM_' + n] == null);
}

function currentAuraHealth(state, aura, cardFor) {
  const tags = aura.tags, key = 'TAG_SCRIPT_DATA_NUM_2';
  if (Object.hasOwn(tags, key)) return tags[key] ?? null;
  const creator = state.entities.get(tags.CREATOR), card = creator && cardFor(creator.cardId);
  if (current.visible(aura, { types: ['ENCHANTMENT'], zones: ['PLAY'] })
    && ['ATTACHED', 'CREATOR', 'CREATOR_DBID', 'TAG_SCRIPT_DATA_NUM_1'].every(tag =>
      aura.tagSources?.[tag]?.channel === 'PowerTaskList' && current.currentTag(aura, tag))
    && creator?.tags.CONTROLLER === tags.CONTROLLER && creator.tags.CARDTYPE === 'MINION'
    && battlecryDefinition(card, creator.cardId) && tags.CREATOR_DBID === card.dbfId) return 0;
  return null;
}

function observe(state, cardFor) {
  const me = state?.humanPlayer?.(), player = state?.entities?.get(me?.entityId);
  if (typeof cardFor !== 'function' || !definition(cardFor(CARD)) || !positive(me?.playerId) || !positive(me?.entityId)
    || player?.id !== me.entityId || player.tags?.CARDTYPE !== 'PLAYER' || player.tags.CONTROLLER !== me.playerId) return null;
  const rows = [...state.entities.values()].filter(e => e.cardId === CARD && e.tags?.ZONE === 'PLAY'
    && (e.tags.ATTACHED === me.entityId || e.tags.CONTROLLER === me.playerId));
  if (rows.length !== 1) return null;
  const aura = rows[0], t = aura.tags;
  if (t.CARDTYPE !== 'ENCHANTMENT' || t.CONTROLLER !== me.playerId || t.ATTACHED !== me.entityId
    || !integer(t.TAG_SCRIPT_DATA_NUM_1) || t.TAG_SCRIPT_DATA_NUM_2 != null && !integer(t.TAG_SCRIPT_DATA_NUM_2)
    || !slots.unused(aura, 3) || t.CARDTEXT != null && plain(t.CARDTEXT) !== TEXT) return null;
  const p = {
    schema: 'undead-player-bonus/v1', cardId: CARD, dbfId: DBF, playerId: me.playerId, playerEntityId: me.entityId,
    auraEntityId: aura.id, attack: t.TAG_SCRIPT_DATA_NUM_1, health: currentAuraHealth(state, aura, cardFor),
    gameId: state.gameId, turn: state.turn, phase: state.phase,
  };
  return ready(p) ? p : null;
}

module.exports = { TEXT, BATTLECRIES, battlecryDefinition, definition, currentAuraHealth, observe };
