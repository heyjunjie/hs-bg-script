'use strict';

// DIRECTOR-D06: the frozen catalog already has an explicit hero-skin parent
// (printed.rawTags.BACON_SKIN_PARENT_ID -> a unique dbfId) and a bound hero
// power (identity.relations heroPowerDbfId). Use those instead of string
// suffix stripping, which turned stage/variant heroes into their base hero.
// The input cardId is kept by callers for entity/choice identity.
const catalog = require('./card-catalog.json');
const byCatalog = new WeakMap();
const catalogFor = build => require('./season-card-data').seasonCardData(build)?.catalog ?? catalog;

function parentOf(cardId, clientBuild) {
  const source = catalogFor(clientBuild);
  const record = source.records?.[cardId];
  const dbf = record?.printed?.rawTags?.BACON_SKIN_PARENT_ID;
  if (!Number.isSafeInteger(dbf)) return null;
  let index = byCatalog.get(source);
  if (!index) {
    index = new Map();
    byCatalog.set(source, index);
    for (const [id, row] of Object.entries(source.records || {})) {
      const n = row?.identity?.dbfId;
      if (Number.isSafeInteger(n)) index.set(n, id);
    }
  }
  return index.get(dbf) || null;
}

function heroPowerOf(cardId, clientBuild) {
  const relations = catalogFor(clientBuild).records?.[cardId]?.identity?.relations || [];
  const hit = relations.find(r => r.kind === 'heroPowerDbfId' && r.status !== 'missing');
  return hit?.cardId || null;
}

const BOB = 'TB_BaconShopBob';
// Exact explicit parent; Bob tavern-keeper appearances stay on their existing
// non-skill identity (the parent is not a playable hero skill).
function baseHeroId(cardId, clientBuild) {
  const parent = parentOf(cardId, clientBuild);
  if (parent && parent !== BOB) return parent;
  return String(cardId || '').replace(/_SKIN_[A-Z0-9]+$/i, '');
}

module.exports = { parentOf, heroPowerOf, baseHeroId };
