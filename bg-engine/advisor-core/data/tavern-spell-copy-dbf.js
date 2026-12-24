'use strict';

const current = require('./current-visible-state');

const COPY_DBF_TAG = '3927';
const integer = n => Number.isSafeInteger(n) && n >= 0;

function observedCopyDbf(player) {
  const value = player?.tags?.[COPY_DBF_TAG];
  return integer(value) && player.tagSources?.[COPY_DBF_TAG]?.channel === 'PowerTaskList'
    && current.currentTag(player, COPY_DBF_TAG)
    ? value : null;
}

module.exports = { COPY_DBF_TAG, observedCopyDbf };
