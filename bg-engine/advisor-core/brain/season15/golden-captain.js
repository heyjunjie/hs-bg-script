'use strict';

const { ownedRecruitChoiceScope,selectionStages } = require('../../bg-choice');
const { visible } = require('../../data/current-visible-state');
const { read } = require('../../data/current-activity');
const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const runtime = require('../spell-runtime-context');
const { goldenPair, projectGoldenForm } = require('../golden-hammer');
const { makeSearchState } = require('../state-semantics');

const cardId = 'BG25_034_G';
const idOf = entity => entity.id ?? entity.entityId;

function isCurrentChoice(state, choice) {
  return state.parser?.clientBuild === SEASON_15_BUILD &&
    state.parser.gameType === 'GT_BATTLEGROUNDS' && choice.source === cardId;
}

function forecastPair(ctx, sourceId, targetIds, cards, valueBoard) {
  if (!runtime.stamp(ctx) || (ctx.game?.clientBuild ?? ctx.clientBuild) !== SEASON_15_BUILD || ctx.mode !== 'solo'
    || targetIds.length !== 2 || new Set(targetIds).size !== 2 || targetIds.includes(sourceId)) return null;
  const source = ctx.board.find(row => idOf(row) === sourceId);
  const fact = seasonCardData(SEASON_15_BUILD).catalog.records[cardId];
  const card = cards.getCard(cardId, false);
  if (source?.cardId !== cardId || source.tags.CONTROLLER !== ctx.playerId
    || !visible(source, { types: ['MINION'], zones: ['PLAY'] })
    || ['SILENCED', 'DORMANT'].some(tag => read(source, tag).value !== false)
    || card?.clientBuild !== SEASON_15_BUILD || card.dbfId !== fact.identity.dbfId
    || card.text !== fact.printed.templateText) return null;

  const targets = targetIds.map(id => ctx.board.find(row => idOf(row) === id));
  if (targets.some(row => !row || row.tags.CONTROLLER !== ctx.playerId
    || !visible(row, { types: ['MINION'], zones: ['PLAY'] })
    || !Number.isInteger(row.tags.TECH_LEVEL) || row.tags.TECH_LEVEL < 1 || row.tags.TECH_LEVEL > 6
    || !goldenPair(row, cards))) return null;

  const draft = makeSearchState(ctx);
  const unpriced = [];
  for (const targetId of targetIds) {
    const projected = projectGoldenForm(draft, source, targetId, cards);
    if (projected.status !== 'modeled') return null;
    unpriced.push(...(projected.unpriced ?? []));
  }
  const recipients = targets.map(before => {
    const entityId = idOf(before);
    const after = draft.board.find(row => idOf(row) === entityId);
    return { entityId, normalCardId: before.cardId, goldenCardId: after.cardId,
      attackBefore: before.tags.ATK, healthBefore: before.tags.HEALTH,
      attackAfter: after.tags.ATK, healthAfter: after.tags.HEALTH };
  });
  return { sourceEntityId: sourceId, sourceCardId: cardId, recipients, applications: 1,
    duration: 'permanent', earnedTripleReward: false, actualGainConfirmed: false,
    inputFlowVerified: false, unpriced: [...new Set(unpriced)],
    ...(valueBoard?{boardValue:valueBoard(draft.board)}:{}) };
}

function previewObservedChoice(state, choice, cards) {
  if (!isCurrentChoice(state, choice) || state.pendingChoice !== choice
    || choice.countMin !== 2 || choice.countMax !== 2) return null;
  const scope = ownedRecruitChoiceScope(state, choice, { maxSelections: 2 });
  if (!scope || new Set(choice.entityIds).size !== choice.entityIds.length) return null;
  const ctx = runtime.fromState(state, id => cards.getCard(id, false));
  if (choice.entityIds.length === 2) {
    const forecast = forecastPair(ctx, scope.sourceEntityId, choice.entityIds, cards);
    return forecast ? {...forecast,choiceId:choice.id,context:runtime.stamp(ctx),basis:'observed-current-locked-target-pair'} : null;
  }
  const { chooseSubsets } = require('../planning-state');
  const { evaluateBoardTempo } = require('../board-value');
  const valueBoard = board => evaluateBoardTempo(board,{...ctx,board,cards});
  let best = null;
  const alternatives=[];
  for (const pair of chooseSubsets(choice.entityIds,2)) {
    const forecast = forecastPair(ctx,scope.sourceEntityId,pair,cards,valueBoard);
    if(forecast)alternatives.push(forecast.recipients);
    if (forecast && (!best || forecast.boardValue > best.boardValue)) best = forecast;
  }
  return best ? {...best,alternatives,context:runtime.stamp(ctx),choiceId:choice.id,basis:'observed-current-target-pair-comparison'} : null;
}

function observedPairReceipt(state, expected){
  const {context,choiceId,sourceEntityId}=expected;
  const history=state.choiceHistory?.get(choiceId);
  if(!context||!history||!isCurrentChoice(state,history)||state.gameId!==context.gameId||state.turn!==context.turn)return false;
  const owner=state.humanPlayer()?.playerId;
  if(owner!==context.playerId)return false;
  const stages=selectionStages(history,sourceEntityId,context.gameId,context.turn,owner);
  if(!stages.offers||!stages.sent||!stages.authoritative||stages.sentIds.length!==2||stages.authIds.length!==2)return false;
  const recipients=(expected.alternatives??[expected.recipients]).find(pair=>pair.every(r=>stages.authIds.includes(r.entityId)));
  if(!recipients?.every(r=>{
      const entity=state.entities.get(r.entityId),tags=entity?.tags;
      return stages.authIds.includes(r.entityId)&&entity?.cardId===r.goldenCardId
        &&tags.CONTROLLER===owner&&tags.ZONE==='PLAY'&&tags.PREMIUM===1
        &&tags.ATK===r.attackAfter&&tags.HEALTH===r.healthAfter;
    }))return false;
  return {choiceId,sourceEntityId,recipients,actualGainConfirmed:true};
}

const verifyObservedPair=(state,expected)=>!!observedPairReceipt(state,expected);
module.exports = { isCurrentChoice, previewObservedChoice,verifyObservedPair,observedPairReceipt };
