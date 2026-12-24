'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const slots = require('../../data/current-script-slots');
const { isGem } = require('../../data/blood-gem-family');
const { present } = require('../../data/observed-values');

const IDS = new Set(['BG37_Giant_811', 'BG37_Giant_811_G']);
const RULE = 'timewarp-endurer';
const KEYWORD = 'KEYWORD_RESILIENT';
const SLOT = 'TAG_SCRIPT_DATA_NUM_1';
const id = row => row?.id ?? row?.entityId;
const inSeason = ctx => ctx.mode === 'solo' && (ctx.clientBuild ?? ctx.game?.clientBuild) === SEASON_15_BUILD;

function inspect(ctx, entity, cardFor) {
  if (!inSeason(ctx) || !IDS.has(entity?.cardId)) return null;
  const { cardId } = entity, card = cardFor(cardId), fixed = seasonCardData(SEASON_15_BUILD).card(cardId);
  const remainingBefore = slots.read(entity, 1).value, limit = slots.read(entity, 2).value;
  if (card?.dbfId !== fixed.dbfId || card.text !== fixed.text || limit !== fixed.scriptNums[1]
    || remainingBefore === null || remainingBefore > limit || entity.tags.CONTROLLER !== ctx.playerId
    || entity.tags.SILENCED || entity.tags.DORMANT || !current.visible(entity, { types: ['MINION'], zones: ['PLAY'] })) return null;
  return { family: 'native-recruit-cast', rule: RULE, entityId: id(entity), cardId, owner: ctx.playerId, remainingBefore, limit };
}

function setRemaining(entity, remaining) {
  const template = seasonCardData(SEASON_15_BUILD).card(entity.cardId).text;
  return { ...entity, scriptDataNum1: remaining, tags: { ...entity.tags, [SLOT]: remaining,
    ...(entity.tags.CARDTEXT == null ? {} : { CARDTEXT: template }) },
    ...(entity.cardText == null ? {} : { cardText: template }) };
}

function project(ctx, entity, spell, targetId, cardFor, { cards, castInputEntityId, castIndex }) {
  const empty = { status: 'deterministic', nextState: ctx, events: [] };
  const target = ctx.board.find(row => id(row) === targetId && row.tags.CONTROLLER === ctx.playerId);
  // The rule listens to a physical Gem play. Repeating that cast does not play another card.
  if (!target || castIndex > 0 || !isGem(spell?.cardId) || spell?.projectionOnly || id(spell) !== castInputEntityId
    || spell.tags?.CONTROLLER !== ctx.playerId || spell.tags.ZONE !== 'HAND'
    || !ctx.hand.some(row => id(row) === id(spell) && row.cardId === spell.cardId)) return empty;
  const source = inspect(ctx, entity, cardFor);
  if (!source) return { ...empty, status: 'observation-boundary', knownPrefix: true, reasons: ['endurer-current-charges-unobserved'] };
  if (source.remainingBefore === 0) return empty;
  const remainingAfter = source.remainingBefore - 1;
  const next = require('../state-semantics').makeSearchState(ctx);
  const grant = !present(target.tags[KEYWORD]);
  if (grant) {
    const native = require('../sdk-end-turn').project(next, target, {
      cards: cards ?? require('../automatic-gem-battlecry').forCardFunction(cardFor), projectedOrder: true,
      primaryKeyword: { targetId, targetZone: 'BOARD', keyword: KEYWORD },
    });
    if (native.status !== 'modeled') return { ...empty, status: 'observation-boundary', knownPrefix: true,
      reasons: [native.reason ?? 'endurer-resilient-target-unobserved'] };
    const marks = require('../hero-current-stats').temporaryKeywordMarks(next);
    next.flags = { ...next.flags, temporaryHeroKeywords: [...marks, { id: targetId, cardId: target.cardId,
      zone: 'board', keyword: KEYWORD, duration: 'until-next-turn', beforeKeyword: false }] };
  }
  next.board = next.board.map(row => id(row) === source.entityId ? setRemaining(row, remainingAfter) : row);
  return { ...empty, nextState: next, nativeCastSources: [{ ...source, remainingAfter, casts: 1 }],
    events: grant ? [{ kind: 'temporary-keyword', keyword: KEYWORD, zone: 'board', targetId,
      sourceEntityId: source.entityId, sourceCardId: source.cardId, lifetime: 'until-next-turn' }] : [] };
}

function verify(source, a, b, owner) {
  return source.owner === owner && [a, b].every(row => row?.id === source.entityId && row.cardId === source.cardId
    && row.controller === owner && row.zone === 'PLAY' && row.cardType === 'MINION' && !row.silenced && !row.dormant
    && slots.captured(row, 2) === source.limit)
    && slots.captured(a, 1) === source.remainingBefore && slots.captured(b, 1) === source.remainingAfter;
}

function prepareNextRecruit(ctx, cardFor) {
  if (!inSeason(ctx) || !ctx.board.some(row => IDS.has(row.cardId))) return ctx;
  return { ...ctx, board: ctx.board.map(row => {
    const source = inspect(ctx, row, cardFor);
    return source && source.remainingBefore !== source.limit ? setRemaining(row, source.limit) : row;
  }) };
}

function prepareLifetime(ctx, action, cardFor, keywordValue) {
  const grant = action.guideSpellExpected?.endurerKeyword;
  if (!grant || !inSeason(ctx) || ctx.phase !== 'recruit' || action.kind !== 'play' || action.target !== grant.targetId
    || !isGem(action.cardId)) return null;
  const target = ctx.board.find(row => id(row) === grant.targetId);
  if (!target || keywordValue(target, KEYWORD) !== false) return null;
  const actor = ctx.board.find(row => id(row) === grant.sourceEntityId && row.cardId === grant.sourceCardId);
  const bound = inspect(ctx, actor, cardFor);
  if (!bound?.remainingBefore || !ctx.hand.some(row => id(row) === action.entityId && row.cardId === action.cardId
    && row.tags.CONTROLLER === ctx.playerId)) return null;
  return { gameId: ctx.gameId, turn: ctx.turn, owner: ctx.playerId, targetId: id(target), targetCardId: target.cardId,
    targetOwner: ctx.playerId, targetZone: 'board', keyword: KEYWORD, duration: 'until-next-turn', keywordBefore: false,
    sourceEntityId: action.entityId, sourceCardId: action.cardId, effectEntityId: grant.sourceEntityId, effectCardId: grant.sourceCardId };
}

module.exports = { IDS, RULE, KEYWORD, inspect, project, verify, prepareNextRecruit, prepareLifetime };
