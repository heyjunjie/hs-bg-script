'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const { isDeepStrictEqual: equal } = require('node:util');
const ids = new Set(['BG37_Giant_896','BG37_Giant_896_G']);
const id = row => row.id ?? row.entityId;
const empty = ctx => ({ status:'deterministic', nextState:ctx, events:[] });

function project(ctx, actor, spell, targetId, cardFor, cards, { castInputEntityId } = {}) {
  if (castInputEntityId == null || targetId == null || ctx.mode !== 'solo'
    || (ctx.clientBuild ?? ctx.game?.clientBuild) !== SEASON_15_BUILD) return empty(ctx);
  const target = ctx.board.find(unit => id(unit) === targetId && unit.tags.CONTROLLER === ctx.playerId);
  if (!target || require('../spell-trigger-source').spellTriggerSource(spell, cardFor) !== 'tavern') return empty(ctx);
  const card = cardFor(actor.cardId), fixed = seasonCardData(SEASON_15_BUILD).card(actor.cardId);
  const boundary = (nextState, events, reason) => ({ status:'observation-boundary', knownPrefix:true, nextState, events, reasons:[reason] });
  if (!fixed || card?.dbfId !== fixed.dbfId || card.text !== fixed.text || actor.tags.CONTROLLER !== ctx.playerId)
    return boundary(ctx, [], 'timewarp-reflection-current-source-unbound');
  const order = require('../deity-portrait-source').boardOrder(ctx);
  if (!order) return boundary(ctx, [], 'timewarp-reflection-board-order-unobserved');
  const at = order.findIndex(row => row.entityId === targetId);
  if (at <= 0) return empty(ctx);
  const api = require('../sdk-end-turn').sdk(cards), hook = api.mappings[actor.cardId];
  if (!hook?.afterTavernSpellCast) return boundary(ctx, [], 'timewarp-reflection-native-selector-unbound');
  const board = order.map(row => {
    const unit = ctx.board.find(entity => id(entity) === row.entityId);
    return { entityId:row.entityId, cardId:unit.cardId, health:unit.tags.HEALTH-(unit.tags.DAMAGE??0),
      definitelyDead:unit.tags.DORMANT===1 };
  });
  const hero = {}, nativeActor = board.find(unit => unit.entityId === id(actor)), requests = [];
  const original = api.spellDispatcher.castTavernSpell;
  try {
    api.spellDispatcher.castTavernSpell = (cardId, cast) => requests.push({ cardId, targetId:cast.target.entityId });
    hook.afterTavernSpellCast(nativeActor, { source:hero, hero, target:board[at], board, spellCardId:spell.cardId });
  } finally {
    api.spellDispatcher.castTavernSpell = original;
  }
  if (!requests.length) return empty(ctx);
  const { reflected } = require('../generated-tavern-cast');
  const transition = require('../effect-transition');
  const generatedCasts = [], events = [];
  let state = ctx;
  for (const [index, request] of requests.entries()) {
    const origin = { family:'timewarp-reflection', entityId:id(actor), cardId:actor.cardId, owner:ctx.playerId,
      castSource:'minion', generatedCardId:request.cardId, targetEntityId:request.targetId };
    const bound = reflected.primary(state, origin, cardFor);
    if (bound.status !== 'bound') return boundary(state, events, bound.reasons[0]);
    const logical = { id:`timewarp-reflection:${id(actor)}:${castInputEntityId}:${index}`, cardId:request.cardId,
      projectionOnly:true, tags:{ CONTROLLER:ctx.playerId, CARDTYPE:'BATTLEGROUND_SPELL', ZONE:'PLAY' } };
    const result = transition.forecastTargetedSpell(state, bound.effect, request.targetId, cardFor, logical, { cards });
    if (!result.nextState || result.status !== 'deterministic' && !result.knownPrefix)
      return boundary(state, events, result.reasons?.[0] ?? 'timewarp-reflection-primary-unobserved');
    state = result.nextState;
    events.push(...result.events);
    generatedCasts.push({ origin, cardId:request.cardId, targetEntityId:request.targetId, castSource:'minion', castCount:1,
      scope:'known-prefix-only', reasons:['timewarp-reflection-generated-callbacks-unobserved'] });
    if (result.status !== 'deterministic' || !bound.source.qualityKnown)
      return { ...boundary(state,events,result.reasons?.[0] ?? 'timewarp-reflection-tavern-quality-unobserved'), generatedCasts, boardOrder:order };
  }
  return { status:'deterministic', nextState:state, events, generatedCasts, boardOrder:order };
}

const isReflection = cast => cast.origin?.family === 'timewarp-reflection';

function observeFrame(frame, spell, entities) {
  if (frame.type !== 'POWER') return;
  const actor = entities.get(spell?.tags.CREATOR);
  if (!ids.has(actor?.cardId) || actor.tags.CONTROLLER !== frame.owner || actor.tags.ZONE !== 'PLAY'
    || !current.currentTag(spell, 'CREATOR') || !current.currentTag(spell, 'CREATOR_DBID')) return;
  if (seasonCardData(SEASON_15_BUILD).card(actor.cardId).dbfId !== spell.tags.CREATOR_DBID) return;
  frame.timewarpReflectionActor = actor.id;
}

function retain(frame) {
  return frame.type === 'TRIGGER' && frame.triggerKeyword === 'TRIGGER_VISUAL' && ids.has(frame.cardId)
    || frame.timewarpReflectionActor != null;
}

function capture(state, action) {
  const ledger = state.parser.lifeResourceLedger();
  const moves = state.entities.get(action.entityId)?.zoneTransitions ?? [];
  const play = moves.findLast(move => move.channel === 'PowerTaskList' && !move.initial
    && move.cardId === action.cardId && move.from === 'HAND' && move.to !== 'HAND'
    && move.causes?.some(frame => frame.type === 'PLAY' && frame.entityId === action.entityId && frame.targetId === action.target));
  const frames = ledger.identityFrames.filter(frame => retain(frame) && frame.completed);
  const casts = !play ? [] : frames.filter(frame => frame.timewarpReflectionActor != null && frame.line > play.line
    && frames.some(trigger => trigger.type === 'TRIGGER' && trigger.entityId === frame.timewarpReflectionActor
      && trigger.owner === frame.owner && trigger.line > play.line && trigger.line < frame.line
      && ledger.taskBelongsTo(play.taskListId, trigger.taskListId) && ledger.taskBelongsTo(trigger.taskListId, frame.taskListId)));
  return { stream:ledger.streamId, epoch:ledger.epoch, lost:ledger.lost, line:state.parser.lineNumber,
    casts:casts.map(frame => ({ entityId:frame.entityId, cardId:frame.cardId, targetId:frame.targetId,
      owner:frame.owner, sourceEntityId:frame.timewarpReflectionActor, line:frame.line })) };
}

function receipt(expected, before, after) {
  if (!before || !after || before.lost || after.lost || before.stream !== after.stream || before.epoch !== after.epoch) return null;
  const observed = after.casts.filter(row => row.line > before.line);
  const key = ({ sourceEntityId,cardId,targetId,owner }) => `${sourceEntityId}:${cardId}:${targetId}:${owner}`;
  const wanted = expected.map(row => key({ sourceEntityId:row.origin.entityId, cardId:row.cardId, targetId:row.targetEntityId, owner:row.origin.owner }));
  return equal(observed.map(key).sort(), wanted.sort()) ? { status:'confirmed', casts:observed } : null;
}

module.exports = { ids, project, isReflection, observeFrame, retain, capture, receipt };
