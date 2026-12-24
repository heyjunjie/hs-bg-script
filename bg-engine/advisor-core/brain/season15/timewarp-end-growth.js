'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { read } = require('../../data/current-script-slots');
const { active } = require('../../data/observed-values');

const isNalaa = id => /^BG34_Giant_205(?:_G)?$/.test(id);
const isMurky = id => /^BG34_Giant_206(?:_G)?$/.test(id);

const current = draft => draft.mode === 'solo' && (draft.clientBuild ?? draft.game?.clientBuild) === SEASON_15_BUILD;

function updatePairs(draft, matches, nextValue) {
  if (!current(draft)) return false;
  let changed = false;
  for (const zone of ['board', 'hand']) {
    let updated;
    for (const [position, source] of draft[zone].entries()) {
      if (!matches(source.cardId) || source.tags.CONTROLLER !== draft.playerId || !active(source)) continue;
      const pair = [1, 2].map(slot => read(source, slot).value);
      const steps = seasonCardData(SEASON_15_BUILD).card(source.cardId).scriptNums;
      const values = pair.map((value, index) => nextValue(value, steps[index]));
      if (values.every((value, index) => value === pair[index])) continue;
      const next = { ...source, tags: { ...source.tags } };
      for (const [index, value] of values.entries()) {
        const slot = index + 1, tag = 'TAG_SCRIPT_DATA_NUM_' + slot;
        if (value === null) {
          delete next.tags[tag];
          delete next['scriptDataNum' + slot];
        } else {
          next.tags[tag] = value;
          next['scriptDataNum' + slot] = value;
        }
      }
      changed = true;
      updated ??= draft[zone].slice();
      updated[position] = next;
    }
    if (updated) draft[zone] = updated;
  }
  return changed;
}

const advance = (draft, matches, count) => count !== 0 && updatePairs(draft, matches,
  (value, step) => count === null || value === null ? null : value + count * step);
const advanceNalaa = (draft, casts) => advance(draft, isNalaa, casts);
const advanceMurky = (draft, battlecries) => advance(draft, isMurky, battlecries);
const resetNalaa = draft => updatePairs(draft, isNalaa, (_value, step) => step);

module.exports = { isNalaa, advanceNalaa, advanceMurky, resetNalaa };
