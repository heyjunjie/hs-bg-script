'use strict';

const current = require('../../data/current-visible-state');
const { isDeepStrictEqual: equal } = require('node:util');

const markId = 'BG37_Giant_891e';
const validStat = value => Number.isSafeInteger(value) && value >= 0;

function plan(ctx, multiplier, creatorDbf) {
  const board = ctx.board.filter(row => current.visible(row, { types: ['MINION'], zones: ['PLAY'] })
    && row.tags.CONTROLLER === ctx.playerId);
  if (board.length !== ctx.board.length || board.length < 2 || board.some(row =>
    ['ATK', 'HEALTH'].some(key => !current.currentTag(row, key) || !validStat(row.tags[key])))) return null;
  const body = row => ({ id: row.id, cardId: row.cardId, owner: ctx.playerId, zone: 'PLAY',
    before: [row.tags.ATK, row.tags.HEALTH],
    delta: [row.tags.ATK * (multiplier - 1), row.tags.HEALTH * (multiplier - 1)] });
  const sorted = [...board].sort((a, b) => a.tags.ATK - b.tags.ATK);
  const edge = sorted[1].tags.ATK;
  const forced = sorted.filter(row => row.tags.ATK < edge).map(body);
  const tied = sorted.filter(row => row.tags.ATK === edge).map(body);
  const take = 2 - forced.length;
  return { forced, tied, take, creatorDbf };
}

function project(draft, expected, cards) {
  const { forced, tied, take } = expected.clanTrainer;
  const guaranteed = tied.length === take ? [...forced, ...tied] : forced;
  if (!guaranteed.length) return true;
  const source = draft.board.find(row => row.id === expected.source.id);
  const primaryStatSequence = guaranteed.map(({ id, delta }) =>
    ({ targetId: id, targetZone: 'BOARD', mode: 'add', attack: delta[0], health: delta[1] }));
  const result = require('../sdk-end-turn').project(draft, source,
    { cards, primaryStatSequence, projectedOrder: true, primaryEndOnly: true });
  return result.status === 'modeled';
}

function receipt(expected, marks, before, after) {
  const { forced, tied, take, creatorDbf } = expected.clanTrainer;
  const rows = new Map([...forced, ...tied].map(row => [row.id, row]));
  const sourced = marks.filter(mark => mark.cardId === markId && mark.owner === expected.context.playerId
    && mark.creator === expected.source.id && mark.creatorDbf === creatorDbf);
  const ids = new Set(sourced.map(mark => mark.attached));
  if (sourced.length !== 2 || ids.size !== 2 || !forced.every(row => ids.has(row.id))
    || tied.filter(row => ids.has(row.id)).length !== take) return null;
  const matches = (old, row) => old?.cardId === row.cardId && old.owner === row.owner && old.zone === 'PLAY';
  if (!sourced.every(mark => {
    const row = rows.get(mark.attached);
    const a = before.find(old => old.id === row.id), b = after.find(next => next.id === row.id);
    return equal(row.delta, mark.pair) && matches(a, row) && matches(b, row) && equal(a.stats, row.before)
      && equal(b.stats, row.before.map((value, index) => value + row.delta[index]));
  })) return null;
  return sourced.map(mark => ({ entityId: mark.attached, attachmentId: mark.id, delta: mark.pair }));
}

module.exports = { markId, plan, project, receipt };
