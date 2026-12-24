'use strict';

const currentSlots = require('./current-script-slots');

const RULES = new Map([
  ['BG31_816', { dbfId: 116736, slot: 1, base: 1, text: '当你出售本随从时，使你的随从获得+{0}攻击力。提升你此后投球手的效果。' }],
  ['BG31_816_G', { dbfId: 116737, slot: 1, base: 2, text: '当你出售本随从时，使你的随从获得+{0}攻击力。提升你此后投球手的效果。' }],
  ['BG31_818', { dbfId: 117667, slot: 2, base: 1, text: '当你出售本随从时，使你的随从获得+{1}生命值。提升你此后投球手的效果。' }],
  ['BG31_818_G', { dbfId: 117668, slot: 2, base: 2, text: '当你出售本随从时，使你的随从获得+{1}生命值。提升你此后投球手的效果。' }],
]);
const FROZEN = '7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299';
const paired = '当你出售本随从时，使你的随从获得+{0}/+{1}。提升你此后投球手的效果。';
const CURRENT = new Map([
  ['BG31_816', { dbfId: 116736, bases: [1, 0], text: RULES.get('BG31_816').text + '@' + paired }],
  ['BG31_816_G', { dbfId: 116737, bases: [2, 0], text: RULES.get('BG31_816_G').text + '@' + paired }],
  ['BG31_818', { dbfId: 117667, bases: [0, 1], text: RULES.get('BG31_818').text + '@' + paired }],
  ['BG31_818_G', { dbfId: 117668, bases: [0, 2], text: RULES.get('BG31_818_G').text + '@' + paired }],
  ['BG36_181', { dbfId: 133455, bases: [2, 2], text: paired }],
  ['BG36_181_G', { dbfId: 133456, bases: [4, 4], text: paired }],
]);
const plain = t => typeof t === 'string' ? t.replace(/<[^>]*>/g, '').replace(/\s/g, '') : '';
const integer = n => Number.isSafeInteger(n) && n >= 0;
const idOf = e => e?.id ?? e?.entityId;
const isBallerId = id => RULES.has(id) || CURRENT.has(id);

function ballerRule(card, id = card?.id, cardsHash = null) {
  const current = CURRENT.get(id);
  if (current && card?.id === id && card.dbfId === current.dbfId && card.set === 'Battlegrounds' && card.type === 'Minion'
    && plain(card.text) === current.text && card.races?.includes('ELEMENTAL')
    && [...current.bases, null, null, null, null].every((n, i) => {
      const key = 'TAG_SCRIPT_DATA_NUM_' + (i + 1);
      return (card.scriptNums?.[i] ?? card.tags?.[key] ?? null) === n
        && (!Object.hasOwn(card.tags || {}, key) || card.tags[key] === n);
    })) return { ...current, paired: true };
  if (cardsHash === FROZEN) return null;
  const rule = RULES.get(id);
  return rule && card?.id === id && card.dbfId === rule.dbfId && card.set === 'Battlegrounds' && card.type === 'Minion'
    && plain(card.text) === rule.text && card.races?.includes('ELEMENTAL')
    && card.tags?.['TAG_SCRIPT_DATA_NUM_' + rule.slot] === rule.base ? rule : null;
}

function currentPair(e, captured = false) {
  const result = [];
  for (let n = 1; n <= 6; n++) {
    const key = 'TAG_SCRIPT_DATA_NUM_' + n, field = 'scriptDataNum' + n, t = (captured ? e?.scriptData : e?.tags) || {},
      hasTag = Object.hasOwn(t, key), hasFlat = !captured && Object.hasOwn(e || {}, field);
    if (hasTag && hasFlat && t[key] !== e[field]) return null;
    const value = n <= 2 ? (captured ? currentSlots.captured(e, n) : hasTag ? currentSlots.read(e, n).value : hasFlat ? e[field] : currentSlots.read(e, n).value) : hasTag ? t[key] : e?.[field];
    if (n <= 2) { if (!integer(value)) return null; result.push(value); } else if (value != null) return null;
  }
  return result;
}

function currentTextMatches(text, rule, parameters) {
  if (text == null) return true;
  const parts = rule.text.split('@'), branch = parts.length === 1 ? parts[0] : parameters[rule.bases[0] === 0 ? 0 : 1] === 0 ? parts[0] : parts[1],
    rendered = branch.replace(/\{(\d+)\}/g, (_, n) => String(parameters[Number(n)]));
  return [rule.text, branch, rendered].some(t => plain(t) === plain(text));
}

function describeBallerText(card, { entity = null, cardsHash = null, printed = false } = {}) {
  const rule = ballerRule(card, card?.id, cardsHash);
  if (!rule?.paired) return null;
  const parameters = printed ? [...rule.bases] : entity?.cardId === card.id && Number.isSafeInteger(idOf(entity)) && idOf(entity) > 0 ? currentPair(entity) : null;
  if (!parameters || !printed && !currentTextMatches(entity.tags?.CARDTEXT ?? entity.cardText, rule, parameters)) return null;
  const parts = rule.text.split('@'), branch = parts.length === 1 ? parts[0] : parameters[rule.bases[0] === 0 ? 0 : 1] === 0 ? parts[0] : parts[1];
  return {
    text: branch.replace(/\{(\d+)\}/g, (_, n) => String(parameters[Number(n)])), parameters,
    template: rule.text, status: printed ? 'printed-initial' : 'current-parameters',
  };
}

module.exports = { RULES, FROZEN, CURRENT, isBallerId, ballerRule, currentPair, currentTextMatches, describeBallerText };
