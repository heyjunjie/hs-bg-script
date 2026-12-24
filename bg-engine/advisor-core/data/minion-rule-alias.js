'use strict';

const { records: frozenRecords } = require('./card-catalog.json');
const ownEffectOperations = new Set([
  'add-stats', 'add-stat', 'grant-keyword', 'remove-keyword', 'remove-keywords',
  'cleave-damage', 'destroy-entity', 'rewind-damage', 'stats-from-match-history',
  'player-blood-gem-stat-bonus', 'persistent-shop-stats', 'multiply-stats',
]);
const sameTags = (a, b) => (a ?? []).join('|') === (b ?? []).join('|');

function ruleSlots(value, found) {
  if (!value || typeof value !== 'object') return;
  if (Number.isInteger(value.slot)) found.add(value.slot);
  for (const part of Object.values(value)) ruleSlots(part, found);
}

function linkedSpellcraftToken(facts,records=frozenRecords){
 const dbfId=facts.printed.rawTags?.BACON_SPELLCRAFT_ID;
 const link=facts.identity?.relations?.find(r=>r.kind==='BACON_SPELLCRAFT_ID'&&r.dbfId===dbfId&&r.status==='linked');
 const token=records[link?.cardId];
 return token&&token.status!=='conflict'&&token.identity.cardId===link.cardId&&token.identity.dbfId===dbfId
  &&token.printed.type==='SPELL'&&token.printed.set==='BATTLEGROUNDS'&&token.printed.rawTags?.SPELL_SCHOOL===10?token:null;
}
function linkedSpellcraft(effects, target, base, records) {
  if (effects.length !== 1 || effects[0].operation !== 'generate-spellcraft') return null;
  const parent = linkedSpellcraftToken(base, records), child = linkedSpellcraftToken(target, records);
  if (!parent || !child ||
      parent.printed.templateText !== child.printed.templateText ||
      !sameTags(parent.printed.referencedTags, child.printed.referencedTags)) return null;
  const slots = new Set();
  ruleSlots(effects[0].effect, slots);
  if (![...slots].every(slot => parent.printed.scriptSlots[slot - 1] === base.printed.scriptSlots[slot - 1] &&
    child.printed.scriptSlots[slot - 1] === target.printed.scriptSlots[slot - 1])) return null;
  return child.identity.cardId;
}

function linkedMinionRule(cardId, rules, records = frozenRecords) {
  const target = records[cardId], base = records[target?.identity.normalId];
  const sourceId = base?.identity.cardId, rule = rules[sourceId];
  if (!rule || base.identity.goldenId !== cardId || rule.semanticUnresolved?.length ||
      rule.type !== 'MINION' || rule.set !== 'BATTLEGROUNDS' ||
      base.printed.type !== rule.type || target.printed.type !== rule.type || target.printed.set !== rule.set ||
      base.identity.dbfId !== rule.dbfId || base.printed.templateText !== rule.sourceText ||
      target.printed.templateText !== rule.sourceText ||
      !sameTags(target.printed.mechanics, base.printed.mechanics) ||
      !sameTags(target.printed.referencedTags, base.printed.referencedTags) ||
      !sameTags(target.printed.races, base.printed.races)) return null;

  const effects = [...rule.effects, ...(rule.additionalEffects ?? [])];
  const spellcraft = linkedSpellcraft(effects, target, base, records);
  if (!spellcraft && !effects.every(effect => ownEffectOperations.has(effect.operation))) return null;
  const slots = new Set([rule.activationCostSlot]);
  ruleSlots(effects, slots);
  ruleSlots(rule.counter, slots);
  ruleSlots(rule.scalingDependencies, slots);
  const targetSlots = target.printed.scriptSlots;
  if (!rule.printedSlots.every((amount, index) =>
    base.printed.scriptSlots[index] === amount &&
    (targetSlots[index] === amount || (amount != null && targetSlots[index] != null && slots.has(index + 1))))) return null;

  return { ...rule, dbfId: target.identity.dbfId, printedSlots: targetSlots, sourceFormCardId: sourceId,
    ...(spellcraft ? { effects: [{ ...effects[0], cardId: spellcraft }] } : {}) };
}

module.exports = { linkedMinionRule, linkedSpellcraftToken };
