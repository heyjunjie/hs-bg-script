'use strict';

const activity = require('./current-activity');
const { seasonCardData } = require('./season-card-data');
const current = require('./current-visible-state');
const slots = require('./current-script-slots');
const frozen = require('./card-catalog.json').records;

const TEMPORARY_KEYWORD_MARKS = {
  BG37_312e: 'WINDFURY', BG37_312e2: 'REBORN', BG37_312e3: 'TAUNT',
  BG37_312e4: 'KEYWORD_RESILIENT', BG37_312e5: 'VENOMOUS', BG37_312e6: 'DIVINE_SHIELD',
};

const spellcraftAttachments = {
  BG23_000e: ['BG23_000t', 'BG23_000_Gt'], BG26_501e: ['BG26_501t', 'BG26_501_Gt'],
  BG26_502e: ['BG26_502t', 'BG26_502_Gt'], BG29_879e: ['BG29_879t', 'BG29_879t_G'],
  BG30_MagicItem_714te: ['BG30_MagicItem_714t'], BG31_924e: ['BG31_924t', 'BG31_924_Gt'],
  BG23_004e: ['BG23_004t', 'BG23_004_Gt'], BG23_007e2: ['BG23_007t', 'BG23_007_Gt'],
  BG23_008e: ['BG23_008t'], BG23_008_Ge: ['BG23_008_Gt'], BG26_171e: ['BG26_171t', 'BG26_171_Gt'],
  BG31_830te2: ['BG31_830t', 'BG31_830_Gt'],
};
const plainText = text => String(text ?? '').replace(/<[^>]*>|\s/g, '');
const temporaryKeywordDefinitions = new Map();
const permanentKeywordAttachments = {
  BG24_Reward_715e: ['TAUNT'], BG24_Reward_715e2: ['WINDFURY'],
  BG24_Reward_715e3: ['DIVINE_SHIELD'], BG24_Reward_715e4: ['REBORN'],
  BG33_Reward_006e: ['DIVINE_SHIELD', 'WINDFURY'], BG34_Giant_035e: ['DIVINE_SHIELD'], BG35_814e: ['DIVINE_SHIELD'],
};
const invocationKeywordAttachments = {
  BG37_890e: 'DIVINE_SHIELD', BG37_891e: 'TAUNT', BG37_892e: 'REBORN', BG37_893e: 'WINDFURY',
};

for (const [cardId, f] of Object.entries(frozen)) {
  if (f.printed.type !== 'ENCHANTMENT' || f.printed.set !== 'BATTLEGROUNDS') continue;
  const m = plainText(f.printed.text).match(/^直到下个回合，(?:获得|\+\d+\/\+\d+和)(嘲讽|圣盾|复生|烈毒|风怒|潜行)。$/);
  const plainTemporary = /^直到下个回合，\+\d+\/\+\d+。$/.test(plainText(f.printed.text));
  const statSlots = plainText(f.printed.templateText).match(/\+\{(\d+)\}\/\+\{(\d+)\}/);
  if (m || plainTemporary) {
    temporaryKeywordDefinitions.set(cardId, {
      ...(m ? { keyword: { 嘲讽: 'TAUNT', 圣盾: 'DIVINE_SHIELD', 复生: 'REBORN', 烈毒: 'VENOMOUS', 风怒: 'WINDFURY', 潜行: 'STEALTH' }[m[1]] } : {}),
      ...(statSlots ? { statSlots: { attack: Number(statSlots[1]) + 1, health: Number(statSlots[2]) + 1 } } : {}),
      producerIds: Object.entries(frozen).filter(([, p]) => spellcraftAttachments[cardId]?.some(id => frozen[id]?.identity.dbfId === p.printed.rawTags?.BACON_SPELLCRAFT_ID)).map(([id]) => id),
    });
  }
}

function keywordAttachmentBinding(e, m, definition = frozen[m.cardId]) {
  const raw = { id: m.entityId, cardId: m.cardId, tags: m.sourceTags, tagSnapshot: m.tagSnapshot, tagSources: m.tagSources, memoryScriptSlots: m.memoryScriptSlots, live: m.live },
    t = raw.tags || {},
    template = plainText(definition.printed.templateText ?? definition.printed.text),
    rendered = template.replace(/\{(\d+)\}/g, (match, n) => slots.read(raw, Number(n) + 1).value ?? match),
    bound = current.visible(raw, { types: ['ENCHANTMENT'], zones: ['PLAY'] }) && t.ATTACHED === (e.id ?? e.entityId)
      && t.CONTROLLER === e.tags.CONTROLLER && current.currentTag(raw, 'ATTACHED')
      && [t.CARDTEXT, m.cardText].every(text => text == null || [template, rendered].includes(plainText(text)));
  return { raw, bound };
}

function temporaryKeywordAttachment(ctx, e, m) {
  const keyword = invocationKeywordAttachments[m.cardId] ?? TEMPORARY_KEYWORD_MARKS[m.cardId]
    ?? (m.cardId === 'BG37_512e2' ? 'REBORN' : null);
  if (keyword) {
    const season = seasonCardData(ctx.game?.clientBuild ?? ctx.clientBuild),
      facts = season?.catalog.records, definition = facts?.[m.cardId];
    if (!definition) return null;
    const { bound } = keywordAttachmentBinding(e, m, definition),
      permanentLayer = facts[e.cardId]?.printed.keywords?.includes(keyword) && activity.read(e, 'SILENCED').value === false;
    return {
      keyword, bound, duration: bound ? 'until-next-turn' : 'unverified-retention',
      ...(permanentLayer ? { permanentLayer: true } : {}), ...(!bound ? { reason: 'temporary-keyword-current-attachment-unbound' } : {}),
    };
  }
  const rule = temporaryKeywordDefinitions.get(m.cardId);
  if (!rule) return null;
  const { raw, bound } = keywordAttachmentBinding(e, m),
    ambiguous = !!spellcraftAttachments[m.cardId] && (
      rule.keyword === 'REBORN' && (ctx.trinkets || []).some(s => s.cardId === 'BG32_MagicItem_933')
      || m.cardId === 'BG31_924e' && (ctx.trinkets || []).some(s => s.cardId === 'BG32_MagicItem_920')
      || ['BG23_009', 'BG23_009_G'].includes(e.cardId)
      || (ctx.board || []).some(s => rule.producerIds.includes(s.cardId) && s.enchantments?.some(a => a.cardId === 'BG36_MidGameEffect_000t62e')));
  return {
    ...rule, bound, ...(rule.statSlots ? Object.fromEntries(Object.entries(rule.statSlots).map(([axis, slot]) =>
      [axis, bound && !ambiguous ? slots.read(raw, slot).value : null])) : {}),
    duration: bound && !ambiguous ? 'until-next-turn' : 'unverified-retention',
    ...(!bound ? { reason: 'temporary-keyword-current-attachment-unbound' } : ambiguous ? { reason: 'spellcraft-observed-permanence-unbound' } : {}),
  };
}

function attachedPermanentKeyword(e, keyword) {
  return (e.enchantments || []).some(m => permanentKeywordAttachments[m.cardId]?.includes(keyword) && keywordAttachmentBinding(e, m).bound);
}

function intrinsicKeyword(e, keyword, mark = null) {
  return mark?.permanentLayer === true || mark?.beforeKeyword !== false
    && (frozen[e.cardId]?.printed.keywords?.includes(keyword) || attachedPermanentKeyword(e, keyword))
    && activity.read(e, 'SILENCED').value === false;
}

function sameKeywordCarrier(mark, e) {
  return mark.id === (e.id ?? e.entityId) && (mark.cardId === e.cardId
    || frozen[mark.cardId]?.identity.goldenId === e.cardId || frozen[e.cardId]?.identity.goldenId === mark.cardId);
}

function temporaryKeywordMarks(ctx) {
  const zones = ['board', 'shop', 'hand'];
  if (ctx.flags?.temporaryHeroKeywords != null || ctx.temporaryHeroKeywords != null) {
    return (ctx.flags?.temporaryHeroKeywords ?? ctx.temporaryHeroKeywords).map(m => {
      const zone = zones.find(z => (ctx[z] || []).some(e => sameKeywordCarrier(m, e)));
      return zone && zone !== m.zone ? { ...m, zone } : m;
    });
  }
  let marks = zones.flatMap(zone => (ctx[zone] || []).filter(e => e.enchantments?.some(m => m.cardId === 'TB_BaconShop_HP_024e2'))
    .map(e => ({ id: e.id, cardId: e.cardId, zone, keyword: 'REBORN', enchantmentEntityId: e.enchantments.find(m => m.cardId === 'TB_BaconShop_HP_024e2').entityId })));
  for (const zone of zones) for (const e of ctx[zone] || []) for (const m of e.enchantments || []) {
    if (m.projectionKind === 'copied-form') continue;
    if (m.cardId === 'TB_BaconShop_HP_024e2') continue;
    if (permanentKeywordAttachments[m.cardId]) {
      for (const keyword of permanentKeywordAttachments[m.cardId]) if (!intrinsicKeyword(e, keyword)) {
        marks.push({
          id: e.id ?? e.entityId, cardId: e.cardId, zone, keyword, enchantmentEntityId: m.entityId, duration: 'unverified-retention',
          reason: 'permanent-keyword-current-attachment-unbound',
        });
      }
      continue;
    }
    const rule = temporaryKeywordAttachment(ctx, e, m);
    if (!rule?.keyword) continue;
    marks.push({
      id: e.id ?? e.entityId, cardId: e.cardId, zone, keyword: rule.keyword, enchantmentEntityId: m.entityId,
      duration: rule.duration, ...(rule.permanentLayer ? { permanentLayer: true } : {}), ...(rule.reason ? { reason: rule.reason } : {}),
    });
  }
  for (const zone of zones) for (const e of ctx[zone] || []) for (const inference of e.ruleDerivedKeywordLifetimes || []) {
    if (inference.gameId !== ctx.gameId || inference.observedTurn !== ctx.turn || inference.targetId !== (e.id ?? e.entityId)
      || inference.targetCardId !== e.cardId || inference.owner !== ctx.playerId || inference.basis !== 'confirmed-input-rule-inference'
      || inference.lifecycleObserved !== false) continue;
    const own = m => m.id === inference.targetId && m.keyword === inference.keyword, previous = marks.filter(own);
    marks = marks.filter(m => !own(m));
    if (inference.duration === 'permanent') {
      marks.push(...previous.filter(m => m.duration !== 'unverified-retention').map(m => ({
        ...m, permanentLayer: true,
        inferenceBasis: inference.basis, sourceReceipt: inference.actionAttemptId,
      })));
    }
    if (inference.duration !== 'permanent' && !intrinsicKeyword(e, inference.keyword)) {
      marks.push(...(previous.length ? previous : [{}]).map(m => ({
        ...m,
        id: inference.targetId, cardId: e.cardId, zone, keyword: inference.keyword, duration: inference.duration,
        reason: inference.reason, inferenceBasis: inference.basis, sourceReceipt: inference.actionAttemptId,
      })));
    }
  }
  return marks;
}

module.exports = {
  TEMPORARY_KEYWORD_MARKS,
  spellcraftAttachments,
  temporaryKeywordDefinitions,
  permanentKeywordAttachments,
  invocationKeywordAttachments,
  keywordAttachmentBinding,
  temporaryKeywordAttachment,
  attachedPermanentKeyword,
  intrinsicKeyword,
  sameKeywordCarrier,
  temporaryKeywordMarks,
};
