'use strict';

// 全卡池语义通道与实机先验的只读访问层（数据由 scripts/build-empirical-card-priors.cjs 编译）。
const table = require('./empirical-card-priors.json');
const compiled = require('./card-taxonomy-compiled.json');

const CARDS = table.cards || Object.create(null);
const DARK_GIFTS = table.darkGifts || Object.create(null);
const GOLDEN_TO_BASE = compiled.goldenToBase || Object.create(null);

function baseOf(cardId) {
  if (!cardId) return '';
  const raw = String(cardId);
  const stripped = GOLDEN_TO_BASE[raw] || (raw.endsWith('_G') ? raw.slice(0, -2) : raw);
  return GOLDEN_TO_BASE[stripped] || stripped;
}

function priorsOf(cardId) {
  return CARDS[baseOf(cardId)] || null;
}

function darkGiftOf(cardId) {
  return cardId ? DARK_GIFTS[String(cardId)] || null : null;
}

module.exports = {
  priorsOf,
  darkGiftOf,
  channels: table.channels || [],
  size: () => Object.keys(CARDS).length,
  observed: table.observed || null,
};
