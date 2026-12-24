'use strict';

const activity = require('./current-activity');
const slots = require('./current-script-slots');
const current = require('./current-visible-state');

const id = e => e?.id ?? e?.entityId;
const integer = n => Number.isSafeInteger(n) && n >= 0;
const roaringText = '每当另一条友方的龙攻击时，使其获得+{0}/+{1}。';

function roaringBuff(source, { cardFor = () => null, playerId = null } = {}) {
  const cid = source?.cardId, gold = cid === 'BG29_816_G', c = cardFor(cid), t = source?.tags || {},
    a = slots.read(source, 1).value, h = slots.read(source, 2).value;
  if (!['BG29_816', 'BG29_816_G'].includes(cid) || c?.id !== cid || c.dbfId !== (gold ? 109807 : 109806) || c.type !== 'Minion' || c.set !== 'Battlegrounds'
    || c.text !== roaringText || c.tags?.CARDTEXT != null && c.tags.CARDTEXT !== roaringText
    || [gold ? 6 : 3, gold ? 2 : 1, null, null, null, null].some((v, i) => (c.scriptNums?.[i] ?? c.tags?.['TAG_SCRIPT_DATA_NUM_' + (i + 1)] ?? null) !== v)
    || !integer(id(source)) || id(source) === 0 || !integer(t.CONTROLLER) || t.CONTROLLER === 0 || playerId != null && t.CONTROLLER !== playerId
    || t.ZONE !== 'PLAY' || t.CARDTYPE !== 'MINION' || activity.read(source, 'SILENCED').value !== false || activity.read(source, 'DORMANT').value !== false
    || ![a, h].every(integer) || !slots.unused(source, 3)
    || t.CARDTEXT != null && (!current.currentTag(source, 'CARDTEXT') || ![roaringText, roaringText.replace('{0}', String(a)).replace('{1}', String(h))].includes(t.CARDTEXT))) return null;
  return { attack: a, health: h };
}

module.exports = { roaringBuff };
