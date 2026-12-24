'use strict';

function magneticDefinition(card) {
  return card?.mechanics?.some(k => k === 'MODULAR' || k === 'MAGNETIC') === true;
}

module.exports = { magneticDefinition };
