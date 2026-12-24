'use strict';

const catalog = require('./card-catalog.json');
const compiledTaxonomy = require('./card-taxonomy-compiled.json');
const compiledTactics = require('./route-tactics-compiled.json');
const guides = require('./local-battleground-guides.json');

const CATALOG_RECORDS = catalog?.records || Object.create(null);
const TAXONOMY_ENTRIES = compiledTaxonomy?.entries || Object.create(null);
const GOLDEN_TO_BASE = compiledTaxonomy?.goldenToBase || Object.create(null);
const GOLDEN_ALIASES = Object.assign(
  Object.create(null),
  guides?.aliases || {},
  compiledTactics?.goldenAliases || {},
);

function resolveCanonicalCardId(cardId) {
  if (!cardId) return '';
  const raw = String(cardId);
  const noGold = raw.endsWith('_G') ? raw.slice(0, -2) : raw;
  const byTactic = GOLDEN_ALIASES[raw] || GOLDEN_ALIASES[noGold] || noGold;
  if (GOLDEN_TO_BASE[byTactic]) return GOLDEN_TO_BASE[byTactic];
  const stripped = byTactic.endsWith('_G') ? byTactic.slice(0, -2) : byTactic;
  return GOLDEN_TO_BASE[stripped] || stripped || raw;
}

function printedTierOf(cardId, cardDef = null) {
  if (!cardId) return 1;
  const base = resolveCanonicalCardId(cardId);
  const rec = CATALOG_RECORDS[cardId] || CATALOG_RECORDS[base];
  if (Number.isFinite(rec?.printed?.tier)) return rec.printed.tier;
  if (Number.isFinite(cardDef?.techLevel)) return cardDef.techLevel;
  if (Number.isFinite(cardDef?.tier)) return cardDef.tier;
  const tax = TAXONOMY_ENTRIES[cardId] || (base && TAXONOMY_ENTRIES[base]);
  if (Number.isFinite(tax?.tier)) return tax.tier;
  return 1;
}

function entityTierOf(entity, { cards = null, cardFor = null, semanticsFor = null } = {}) {
  if (!entity) return null;
  const direct = Number(entity.tier);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const tag = Number(entity.tags?.TECH_LEVEL);
  if (Number.isFinite(tag) && tag > 0) return tag;
  const id = entity.cardId;
  if (!id) return null;
  if (typeof cards?.resolveCardFacts === 'function') {
    return cards.resolveCardFacts(id)?.printed?.tier ?? null;
  }
  if (typeof semanticsFor === 'function') {
    const sem = semanticsFor(id) || semanticsFor(String(id).replace(/_G$/, ''));
    if (sem && Number.isFinite(sem.tier) && sem.tier > 0) return sem.tier;
  }
  const c = typeof cardFor === 'function' ? cardFor(id) : cards?.getCard?.(id);
  if (c && Number.isFinite(c.techLevel) && c.techLevel > 0 && c.techLevel < 8) return c.techLevel;
  return null;
}

module.exports = { resolveCanonicalCardId, printedTierOf, entityTierOf };
