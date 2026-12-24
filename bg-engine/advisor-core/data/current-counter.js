'use strict';

const { GameTag } = require('@firestone-hs/reference-data');
const { currentTag } = require('./current-visible-state');
const parserGameTags = require('../game-tags.json');

const counterAliases = tag => {
  const id = /^\d+$/.test(tag) ? Number(tag) : GameTag[tag];
  return [...new Set([tag, GameTag[id], Number.isSafeInteger(id) ? String(id) : null, parserGameTags[id]].filter(Boolean))];
};

function currentCounter(entity, tag) {
  const aliases = counterAliases(tag),
    present = aliases.filter(key => Object.hasOwn(entity?.tags || {}, key));
  if (!present.length || present.some(key => !currentTag(entity, key) || !Number.isSafeInteger(entity.tags[key]) || entity.tags[key] < 0)) return undefined;
  const values = new Set(present.map(key => entity.tags[key]));
  return values.size === 1 ? [...values][0] : undefined;
}

module.exports = { counterAliases, currentCounter };
