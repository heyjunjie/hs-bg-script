'use strict';

// Build the Choose One prompt index directly from card-catalog.json so every
// normal and golden Battlegrounds Choose One minion/spell is covered uniformly
// instead of maintaining brittle per-card whitelists.
const CATALOG = require('./card-catalog.json');

const MANUAL_BRANCH_MAP = {
  BG31_893: ['BG31_326t', 'BG31_326t2'],
  BG30_117t: ['BG30_117t2', 'BG30_117t3'],
  BG30_117_Gt: ['BG30_117_Gt2', 'BG30_117_Gt3'],
};

function buildCatalogChooseOneSpecs(records = CATALOG.records || {}) {
  const specs = new Map();
  const register = (cardId, baseId, isGolden, branchIds) => {
    const rec = records[cardId];
    const [b0, b1] = branchIds;
    const r0 = records[b0], r1 = records[b1];
    if (!rec?.printed || !r0?.printed || !r1?.printed) return;
    specs.set(cardId, Object.freeze({
      cardId,
      baseId,
      isGolden,
      cardType: rec.printed.type || null,
      branchIds: Object.freeze([b0, b1]),
      titles: Object.freeze([String(r0.printed.name || ''), String(r1.printed.name || '')]),
      texts: Object.freeze([String(r0.printed.text || ''), String(r1.printed.text || '')]),
    }));
  };

  for (const [cardId, branchIds] of Object.entries(MANUAL_BRANCH_MAP)) {
    const isGolden = cardId.includes('_G');
    const baseId = isGolden ? cardId.replace('_Gt', 't') : cardId;
    register(cardId, baseId, isGolden, branchIds);
  }

  for (const [id, rec] of Object.entries(records)) {
    if (!rec || !id.startsWith('BG') || id.endsWith('_G') || id === 'BG30_117') continue;
    const text = String(rec.printed?.text || '');
    if (!/抉择：|Choose One/i.test(text)) continue;
    const t0 = records[id + 't'], t1 = records[id + 't2'];
    if (t0?.printed?.type !== 'SPELL' || t1?.printed?.type !== 'SPELL') continue;
    register(id, id, false, [id + 't', id + 't2']);
    const goldId = id + '_G';
    if (records[goldId]) {
      const gt0 = records[id + '_Gt'], gt1 = records[id + '_Gt2'];
      const gb = gt0?.printed && gt1?.printed ? [id + '_Gt', id + '_Gt2'] : [id + 't', id + 't2'];
      register(goldId, id, true, gb);
    }
  }
  return specs;
}

const CATALOG_CHOOSE_ONE_SPECS = buildCatalogChooseOneSpecs();
const OCR_LOCATED_PLAY_CHOICES = new Set(CATALOG_CHOOSE_ONE_SPECS.keys());
const OBSERVED_UNLOCATED_PLAY_CHOICES = new Set(['BG36_341', 'BG31_320']);
// A prior match showed two live sub-options for this card.
// The card cache or entity tags may omit CHOOSE_ONE before the board is freed.

let seasonSpecs;
function getChooseOneSpec(cardId, clientBuild) {
  const season = require('./season-card-data').seasonCardData(clientBuild);
  const specs = season ? seasonSpecs ??= buildCatalogChooseOneSpecs(season.catalog.records) : CATALOG_CHOOSE_ONE_SPECS;
  return specs.get(cardId) ?? null;
}

function minionChoiceSupported(cardId, tags = {}, card = null, clientBuild = card?.clientBuild) {
  const hasChoice = OBSERVED_UNLOCATED_PLAY_CHOICES.has(cardId)
    || tags?.CHOOSE_ONE === 1 || tags?.CHOOSE_ONE === true
    || card?.mechanics?.includes('CHOOSE_ONE');
  return !hasChoice || Boolean(getChooseOneSpec(cardId, clientBuild));
}

module.exports = {
  OCR_LOCATED_PLAY_CHOICES,
  CATALOG_CHOOSE_ONE_SPECS,
  getChooseOneSpec,
  minionChoiceSupported,
};
