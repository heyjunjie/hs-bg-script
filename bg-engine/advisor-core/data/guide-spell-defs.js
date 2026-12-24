'use strict';

const literal = require('./guide-rule-text');
const { SEASON_15_BUILD, seasonCardData } = require('./season-card-data');
const slots = require('./current-script-slots');
const catalog = require('./card-catalog.json').records;

const CAPTAINS = new Set(['BG33_826', 'BG33_826_G']);
const INQUISITORS = new Set(['BG32_892', 'BG32_892_G']);
const DREADGUARDS = new Set(['BG31_871', 'BG31_871_G']);
const currentCastEngine = cardId => CAPTAINS.has(cardId) || INQUISITORS.has(cardId) || DREADGUARDS.has(cardId);
const PRINTED = {
  BG32_892: [1, 1], BG32_892_G: [1, 1], BG31_871: [], BG31_871_G: [], BG33_826: [3, 2], BG33_826_G: [3, 2],
  BG35_883: [], BG35_883_G: [], BG30_121: [], BG30_121_G: [], BG36_510: [], BG36_510_G: [],
  BG36_853: catalog.BG36_853.printed.scriptSlots.slice(0, 2),
  BG36_853_G: catalog.BG36_853_G.printed.scriptSlots.slice(0, 2),
  BG36_762: [1, 2], BG36_762_G: [2, 4], BG34_692: [3], BG34_692_G: [6], BG36_640: [], BG36_640_G: [],
};

function currentParameters(cardId, tags) {
  const printed = PRINTED[cardId];
  if (!printed) return null;
  const values = Array.from({ length: 6 }, (_, index) => tags?.['TAG_SCRIPT_DATA_NUM_' + (index + 1)]);
  const parameters = slots.boundParameters(values, printed.length, { allowUnusedZero: true });
  return parameters && slots.parameterTags(parameters);
}

function textMatches(text, ruleText, parameters) {
  return text == null || literal.exactVariants(ruleText, parameters).includes(text);
}

function guideRule(cardId, clientBuild) {
  if (!currentCastEngine(cardId)) return literal.binding(cardId);
  const record = seasonCardData(clientBuild)?.catalog.records[cardId];
  return record && { dbfId: record.identity.dbfId, templateText: record.printed.templateText };
}

function guideDefinitionMatches(cardId, card, clientBuild) {
  const pinned = PRINTED[cardId];
  const seasonDemon = clientBuild === SEASON_15_BUILD && (cardId === 'BG36_762' || cardId === 'BG36_762_G');
  const printed = seasonDemon ? seasonCardData(clientBuild).catalog.records[cardId].printed.scriptSlots.slice(0, pinned.length) : pinned;
  const current = guideRule(cardId, clientBuild);
  const matches = currentCastEngine(cardId)
    ? current && card?.id === cardId && card.dbfId === current.dbfId
      && card.type === 'Minion' && card.set === 'Battlegrounds' && card.text === current.templateText
    : literal.definitionMatches(cardId, card);
  if (!printed || !matches) return false;
  return Array.from({ length: 6 }, (_, i) => i + 1).every(n => {
    const k = 'TAG_SCRIPT_DATA_NUM_' + n, expected = printed[n - 1] ?? null;
    return (card.scriptNums?.[n - 1] ?? card.tags?.[k] ?? null) === expected && (card.tags?.[k] == null || card.tags[k] === expected);
  });
}

module.exports = { CAPTAINS, INQUISITORS, DREADGUARDS, currentCastEngine, PRINTED, currentParameters, textMatches, guideRule, guideDefinitionMatches };
