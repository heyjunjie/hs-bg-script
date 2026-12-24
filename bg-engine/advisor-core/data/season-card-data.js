'use strict';

const { toSdkCard } = require('./card-record');
const { isDeepStrictEqual } = require('node:util');

const SEASON_15_BUILD = 260747;
const LEGACY_SEASON_15_BUILD = 258741;
const isSeason15Build = clientBuild => clientBuild === SEASON_15_BUILD || clientBuild === LEGACY_SEASON_15_BUILD;
const resolveSeason15Build = clientBuild => {
  if (clientBuild === false) return null;
  if (clientBuild === LEGACY_SEASON_15_BUILD) return LEGACY_SEASON_15_BUILD;
  return SEASON_15_BUILD;
};
const seasonCache = new Map();

function seasonCardData(clientBuild) {
  const resolvedBuild = resolveSeason15Build(clientBuild);
  if (resolvedBuild == null) return null;
  if (seasonCache.has(resolvedBuild)) return seasonCache.get(resolvedBuild);

  const catalog = resolvedBuild === SEASON_15_BUILD
    ? require('./card-catalog-37.2.2-260747.json')
    : require('./card-catalog-37.2.0-258741.json');
  const ruleset = resolvedBuild === SEASON_15_BUILD
    ? require('./bg-ruleset-37.2.2-260747.json')
    : require('./bg-ruleset-37.2.0-258741.json');
  const rawList = resolvedBuild === SEASON_15_BUILD
    ? require('./sources/cards-260747-zhCN.json')
    : require('./sources/cards-258741-zhCN.json');
  const rawCards = new Map(rawList.map(card => [card.id, card]));
  const rawByDbf = new Map(rawList.filter(card => Number.isSafeInteger(card?.dbfId)).map(card => [card.dbfId, card]));
  const sharedCards = require('./season15-putricide.json').sharedCards;
  const cards = new Map();
  const legacyCompatibility = new Map();
  const entry = {
    clientBuild, sharedCards,
    catalog,
    ruleset,
    card(idOrDbf) {
      const resolvedId = Number.isSafeInteger(idOrDbf) ? rawByDbf.get(idOrDbf)?.id : idOrDbf;
      if (!resolvedId) return null;
      if (cards.has(resolvedId)) return cards.get(resolvedId);
      const raw = rawCards.get(resolvedId);
      const record = catalog.records[resolvedId];
      if (!raw || !record && !sharedCards.includes(resolvedId)) return null;
      const card = toSdkCard(raw, catalog);
      card.clientBuild = clientBuild;
      cards.set(resolvedId, card);
      return card;
    },
    legacyEffectCompatible(cardId) {
      if (legacyCompatibility.has(cardId)) return legacyCompatibility.get(cardId);
      const previous = require('./card-catalog.json').records[cardId];
      const current = catalog.records[cardId];
      const compatible = Boolean(previous && current && previous.identity.dbfId === current.identity.dbfId
        && (previous.printed.templateText ?? previous.printed.text) === (current.printed.templateText ?? current.printed.text)
        && isDeepStrictEqual(previous.printed.scriptSlots, current.printed.scriptSlots)
        && isDeepStrictEqual(previous.printed.mechanics, current.printed.mechanics));
      legacyCompatibility.set(cardId, compatible);
      return compatible;
    },
    keywordFlags(record, tags, currentKeywords) {
      return {
        resilient: Boolean(currentKeywords?.KEYWORD_RESILIENT ?? tags.KEYWORD_RESILIENT ?? record?.printed.rawTags?.KEYWORD_RESILIENT),
        mission: Boolean(tags.BACON_MISSION ?? record?.printed.rawTags?.BACON_MISSION),
      };
    },
  };
  seasonCache.set(clientBuild, entry);
  return entry;
}

module.exports = { SEASON_15_BUILD, LEGACY_SEASON_15_BUILD, isSeason15Build, seasonCardData };
