'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { timewarpStock } = require('../../data/season15-timewarp');
const current = require('../../data/current-visible-state');
const slots = require('../../data/current-script-slots');
const choices = require('../../bg-choice');

const forms = new Map([['BG34_Giant_671', 128917], ['BG34_Giant_671_G', 128918]]);
const helperId = 'BG34_Giant_671t';
const helperDbf = 128924;
const statMark = 'BG34_Giant_671e2';
const windows = new WeakMap();
const pair = entity => ['ATK', 'HEALTH'].map(tag => current.currentTag(entity, tag) ? entity.tags[tag] : null);
const samePair = (left, right) => left[0] === right[0] && left[1] === right[1];
const knownPair = values => values.every(value => Number.isSafeInteger(value) && value >= 0);
const installed = (entity, owner, zone, type) => entity?.tags.CONTROLLER === owner
  && current.visible(entity, { types: [type], zones: [zone] });

function sourceForm(state, unit, helper, owner) {
  const dbfId = forms.get(unit.cardId);
  if (dbfId && dbfId === helper.tags.CREATOR_DBID && helper.tags.CREATOR === unit.id) return unit.cardId;
  const mark = [...state.entities.values()].find(entity => entity.cardId === statMark
    && entity.tags.ATTACHED === unit.id && installed(entity, owner, 'PLAY', 'ENCHANTMENT')
    && entity.tags.CREATOR_DBID === helperDbf && state.entities.get(entity.tags.CREATOR)?.cardId === helperId);
  if (!mark || helper.tags.CREATOR !== unit.id) return null;
  const origin = state.entities.get(mark.tags.CREATOR)?.tags.CREATOR_DBID;
  return [...forms.keys()].find(id => forms.get(id) === origin) ?? null;
}

function start(state, block) {
  if (block.type !== 'POWER' || block.observation?.channel !== 'PowerTaskList'
    || state.parser.clientBuild !== SEASON_15_BUILD || state.parser.gameType !== 'GT_BATTLEGROUNDS') return;
  const helper = state.entities.get(block.entityId);
  if (helper?.cardId !== helperId) return;
  const owner = state.humanPlayer()?.playerId;
  const unit = state.entities.get(block.targetId);
  if (!installed(helper, owner, 'PLAY', 'SPELL') || !installed(unit, owner, 'PLAY', 'MINION')
    || helper.tags.CARD_TARGET !== unit.id) return;
  const form = sourceForm(state, unit, helper, owner);
  const stats = pair(unit), position = unit.tags.ZONE_POSITION;
  if (!form || !knownPair(stats) || !current.currentTag(unit, 'ZONE_POSITION')) return;
  let history = windows.get(state);
  if (!history || history.gameId !== state.gameId) {
    history = { gameId: state.gameId, pending: new Map(), receipts: new Map() };
    windows.set(state, history);
  }
  const frames = state.parser.lifeResourceLedger().frames;
  const frame = frames.at(-1);
  const deployment = frames.find(row => row.type === 'PLAY' && row.owner === owner
    && row.entityId === unit.id && row.cardId === form);
  history.pending.set(block.frameId, { gameId: state.gameId, turn: state.turn, owner,
    unitId: unit.id, beforeCardId: unit.cardId, form, stats, position, helperEntityId: helper.id,
    deploymentLine: deployment?.line ?? null,
    frameId: block.frameId, taskListId: frame.taskListId, startLine: block.observation.line });
}

function offersFor(state, choice, prior) {
  if (choice?.source !== helperId || choice.sourceEntityId !== prior.helperEntityId
    || choice.taskList !== prior.taskListId || choice.turn !== prior.turn || choice.gameId !== prior.gameId
    || choice.countMin !== 1 || choice.countMax !== 1 || choice.entityIds?.length !== 2
    || !choices.ownedRecruitChoiceScope(state, choice)) return null;
  const season = seasonCardData(SEASON_15_BUILD);
  const pool = timewarpStock(SEASON_15_BUILD, 'minor');
  const golden = forms.get(prior.form) === 128918;
  const offers = choices.captureChoiceOffer(state, null, choice).entities;
  return offers.every(offer => {
    const identity = season.catalog.records[offer.cardId]?.identity;
    const row = state.entities.get(offer.id);
    return identity && identity.form === (golden ? 'golden' : 'normal')
      && pool.some(card => card.cardId === identity.canonicalId && card.type === 'MINION' && card.status === 'official-listed')
      && row?.tags.CREATOR === prior.helperEntityId && row.tags.CREATOR_DBID === helperDbf;
  }) ? offers : null;
}

function rank(state, ctx, brain, entities) {
  const choice = state.pendingChoice;
  if (choice?.source !== helperId) return null;
  const prior = [...(windows.get(state)?.pending.values() ?? [])].find(row => row.helperEntityId === choice.sourceEntityId);
  const offers = prior && offersFor(state, choice, prior);
  if (!offers || entities.length !== offers.length
    || !entities.every(entity => offers.some(row => row.id === entity?.id && row.cardId === entity.cardId))
    || !ctx.board.some(row => row.id === prior.unitId)) return null;
  const baseline = brain.boardPlanValue(ctx.board, ctx);
  const candidates = entities.map((entity, index) => {
    const offer = offers.find(row => row.id === entity?.id);
    const projected = { ...entity, id: prior.unitId, tags: { ...entity.tags, ZONE: 'PLAY',
      ZONE_POSITION: prior.position, ATK: prior.stats[0], HEALTH: prior.stats[1], DAMAGE: 0 } };
    const board = ctx.board.map(row => row.id === prior.unitId ? projected : row);
    const score = brain.boardPlanValue(board, { ...ctx, board }) - baseline;
    return { index, cardId: offer.cardId, score, preservedStats: prior.stats };
  }).sort((a, b) => b.score - a.score);
  return { index: candidates[0].index, reason: '按泽鲁斯保留的身材比较变形后的战力和成长', candidates };
}

function end(state, block) {
  const history = windows.get(state);
  const prior = history?.pending.get(block.frameId);
  if (!prior) return null;
  history.pending.delete(block.frameId);
  if (!block.completed || block.lost || block.cardId !== helperId || prior.gameId !== state.gameId) return null;
  const menu = [...state.choiceHistory.values()].find(choice => choice.sourceEntityId === prior.helperEntityId
    && choice.taskList === prior.taskListId && choice.gameId === prior.gameId);
  const offers = offersFor(state, menu, prior);
  if (!offers) return null;
  const selection = choices.selectionStages(menu, prior.helperEntityId, prior.gameId, prior.turn, prior.owner);
  const chosen = selection.authoritative && selection.authIds.length === 1
    && offers.find(offer => offer.id === selection.authIds[0]);
  const unit = state.entities.get(prior.unitId), change = unit?.tagSnapshot;
  const endLine = block.completedAtSource.line;
  const applied = row => row?.channel === 'PowerTaskList' && row.line > prior.startLine && row.line <= endLine;
  if (!chosen || !installed(unit, prior.owner, 'PLAY', 'MINION') || unit.cardId !== chosen.cardId
    || unit.tags.CREATOR !== prior.helperEntityId || unit.tags.CREATOR_DBID !== helperDbf
    || !change?.complete || !applied(change) || change.changeRef?.cardId !== prior.beforeCardId
    || change.changeRef.zone !== 'PLAY' || change.changeRef.position !== prior.position
    || change.changeRef.controller !== prior.owner || !samePair(pair(unit), prior.stats)) return null;
  const mark = [...state.entities.values()].find(entity => entity.cardId === statMark
    && installed(entity, prior.owner, 'PLAY', 'ENCHANTMENT') && entity.tags.ATTACHED === unit.id
    && entity.tags.CREATOR === prior.helperEntityId && entity.tags.CREATOR_DBID === helperDbf
    && applied(entity.tagSnapshot) && samePair([slots.read(entity, 1).value, slots.read(entity, 2).value], prior.stats));
  if (!mark) return null;
  const receipt = { type: 'timewarpedZerusTransform', status: 'confirmed', ...prior, choiceId: menu.id,
    selectedEntityId: chosen.id, afterCardId: chosen.cardId, markEntityId: mark.id, endLine, trainingLabel: false };
  history.receipts.set(prior.unitId, receipt);
  return receipt;
}

function playBinding(ctx, entity, cardFor) {
  if (ctx.mode !== 'solo' || (ctx.game?.clientBuild ?? ctx.clientBuild) !== SEASON_15_BUILD
    || !forms.has(entity?.cardId) || !installed(entity, ctx.playerId, 'HAND', 'MINION')
    || !ctx.hand.some(unit => unit.id === entity.id && unit.cardId === entity.cardId) || ctx.board.length >= 7) return null;
  const report = seasonCardData(SEASON_15_BUILD).catalog.records[entity.cardId];
  const card = cardFor(entity.cardId), stats = pair(entity);
  return card?.dbfId === report.identity.dbfId && card.text === report.printed.templateText && knownPair(stats)
    ? { entityId: entity.id, cardId: entity.cardId, stats } : null;
}

function capturePlay(state, action) {
  const history = windows.get(state);
  const context = { line: state.parser.lineNumber, gameId: state.gameId, turn: state.turn };
  if (!history || history.gameId !== state.gameId) return context;
  const choice = state.pendingChoice;
  const pending = [...history.pending.values()].find(row => row.unitId === action.entityId
    && row.deploymentLine != null && offersFor(state, choice, row));
  return { ...context, receipt: history.receipts.get(action.entityId), pending: pending && { ...pending, choiceId: choice.id } };
}

function verifyPlay(action, before, after) {
  const from = before.zerusPlayProof, to = after.zerusPlayProof;
  delete action.zerusPlayReceipt;
  if (!from || !to || from.gameId !== to.gameId || from.turn !== to.turn
    || before.entity?.id !== action.entityId || before.entity.cardId !== action.cardId || before.entity.zone !== 'HAND'
    || after.entity?.id !== action.entityId || after.entity.zone !== 'PLAY'
    || after.entity.controller !== before.entity.controller) return 'unobserved';
  const inAction = row => row?.deploymentLine > from.line && row.form === action.cardId
    && row.gameId === to.gameId && row.turn === to.turn && row.owner === before.entity.controller;
  if (inAction(to.receipt) && to.receipt.afterCardId === after.entity.cardId) {
    action.zerusPlayReceipt = to.receipt;
    return 'confirmed';
  }
  if (inAction(to.pending)) action.zerusPlayReceipt = { ...to.pending, status: 'choice-open', choiceAwaitingSelection: true };
  return 'unobserved';
}

module.exports = { helperId, start, end, rank, playBinding, capturePlay, verifyPlay };
