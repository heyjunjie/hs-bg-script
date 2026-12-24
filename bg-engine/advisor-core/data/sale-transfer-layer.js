'use strict';

const records = require('./card-catalog.json').records;
const current = require('./current-visible-state');
const slots = require('./current-script-slots');
const rules = new Map([
  ['BG20_HERO_301pe', { sourceCardId: 'BG20_HERO_301p', sourceDbfId: 71914, markerDbfId: 71915 }],
  ['EBG_Spell_032e', { sourceCardId: 'EBG_Spell_032', sourceDbfId: 100899, markerDbfId: 100900 }],
]);
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;

function inspect(mark, recipient) {
  const rule = rules.get(mark.cardId);
  if (!rule) return null;
  const id = recipient.id ?? recipient.entityId;
  const raw = { id: mark.entityId, cardId: mark.cardId, tags: mark.sourceTags, tagSnapshot: mark.tagSnapshot,
    tagSources: mark.tagSources, memoryScriptSlots: mark.memoryScriptSlots };
  const tags = raw.tags;
  const definition = records[mark.cardId];
  const result = { attachmentId: raw.id, attachmentCardId: raw.cardId, recipientId: id,
    sourceCardId: rule.sourceCardId, line: raw.tagSnapshot?.line };
  const attack = slots.read(raw, 1).value;
  const health = slots.read(raw, 2).value;
  const expectedText = definition.printed.templateText;
  const rendered = expectedText.replace('{0}', String(attack)).replace('{1}', String(health));
  if (definition.identity.dbfId !== rule.markerDbfId || definition.printed.templateText !== '+{0}/+{1}。'
      || records[rule.sourceCardId].identity.dbfId !== rule.sourceDbfId
      || !current.visible(raw, { types: ['ENCHANTMENT'], zones: ['PLAY'] })
      || recipient.tags.CARDTYPE !== 'MINION' || tags.CONTROLLER !== recipient.tags.CONTROLLER || tags.ATTACHED !== id
      || tags.CREATOR_DBID !== rule.sourceDbfId || !Number.isSafeInteger(tags.CREATOR) || tags.CREATOR <= 0
      || !['ATTACHED', 'CREATOR', 'CREATOR_DBID'].every(key => raw.tagSources?.[key] && current.currentTag(raw, key))
      || [tags.CARDTEXT, mark.cardText].some(text => text != null && text !== expectedText && text !== rendered)
      || ![attack, health].every(nonnegative) || !slots.unused(raw, 3)) return { ...result, status: 'unbound' };
  return { ...result, status: 'bound', sourceEntityId: tags.CREATOR, sourceDbfId: tags.CREATOR_DBID,
    attack, health, alreadyApplied: true };
}

module.exports = { rules, inspect };
