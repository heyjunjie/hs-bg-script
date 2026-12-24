'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');

const CARD_ID = 'BGS_Treasures_030';
const MARKER = 'BGS_Treasures_030e';
const EFFECT = 'current-turn-extra-battlecry';
const DBF_ID = 66458;

function observe(state) {
  if (state.parser?.clientBuild !== SEASON_15_BUILD
    || !/^GT_BATTLEGROUNDS(?:_FRIENDLY)?$/.test(state.parser.gameType)) return [];
  const player = state.humanPlayer();
  if (!player) return [];
  const hosts = [player.entityId, state.entities.get(player.entityId)?.tags.HERO_ENTITY];
  return [...state.entities.values()].flatMap(row => {
    const tags = row.tags;
    if (row.cardId !== MARKER || tags.CONTROLLER !== player.playerId || tags.ATTACHED == null || !hosts.includes(tags.ATTACHED)
      || tags.CREATOR_DBID !== DBF_ID || !current.visible(row, { types:['ENCHANTMENT'], zones:['PLAY'] })) return [];
    return [{ entityId:row.id, cardId:MARKER, kind:EFFECT, extra:1 }];
  });
}

function install(draft, sourceId) {
  const entityId = require('../planning-state').projectedEntityId(draft, 'brann-prize:' + sourceId);
  draft.turnBattlecryPrizes = [...(draft.turnBattlecryPrizes ?? []), {
    entityId, cardId:MARKER, kind:EFFECT, extra:1,
  }];
}

function validRepeatSource(row, owner) {
  if (!row || row.cardId !== MARKER || row.controller !== owner || row.zone !== 'PLAY'
    || row.cardType !== 'ENCHANTMENT') return false;
  const text = seasonCardData(SEASON_15_BUILD).card(MARKER).text;
  return row.cardText == null || row.cardText === text;
}

function retainedUse(context, cards, samples, assetUnit, forecastBudget) {
  const result = { value:0, pricedCount:0, opportunities:[], actualGainConfirmed:false };
  const { MISSION_PRIZE_KIND } = require('../../engine/combat-resources');
  const { prepareCombatRecruit, summarizeGrowth, withGrowth } = require('./combat-recruit-hand');
  const groups = new Map();
  for (const sample of samples) {
    if (!sample.nextRecruitPossible || !sample.retainedHand) continue;
    const prizes = sample.resources?.filter(row=>row.kind===MISSION_PRIZE_KIND&&row.cardId===CARD_ID);
    if (!prizes?.length) continue;
    const growth = summarizeGrowth(sample.retainedHandGrowth??[]);
    const ids = sample.retainedHand.originalEntityIds;
    const key = JSON.stringify([ids,growth,prizes.length]);
    const group = groups.get(key) ?? {ids,growth,prizes,count:0};
    group.count++;
    groups.set(key,group);
  }
  if (!groups.size) return result;
  const { state:recruit } = prepareCombatRecruit(context,cards);
  if (!recruit) return result;
  const { knownEndTurnRefill } = require('../deployment-opportunity');
  const { evaluateBoardTempo } = require('../board-value');
  const { ForecastBudgetExceeded } = require('../decision-budget');
  try {
    for (const {ids,growth,prizes,count} of groups.values()) {
      const growthById = new Map(growth.map(row=>[row.entityId,row]));
      const hand = recruit.hand.filter(row=>ids.includes(row.id)).map(row=>{
        const gain = growthById.get(row.id);
        return gain?.cardId===row.cardId ? withGrowth(row,gain) : row;
      });
      if (!hand.some(row=>cards.getCard(row.cardId,false)?.mechanics?.includes('BATTLECRY'))) continue;
      const state = {...recruit,hand};
      const valueBoard = board=>evaluateBoardTempo(board,{...state,board,cards});
      const quote = node=>knownEndTurnRefill(node,hand,{cards,valueBoard,forecastBudget,recruit:node});
      const baseline = quote(state).value;
      const withPrize = {...state};
      let best = null;
      for (const prize of prizes) {
        install(withPrize,prize.entityId);
        const projected = quote(withPrize);
        const castCount = withPrize.turnBattlecryPrizes.length;
        const value = projected.value-baseline-assetUnit*castCount;
        if (value>(best?.value??0)) best = { castCount,value,deployments:projected.deployments };
      }
      if (best) {
        const probability = count/samples.length;
        result.value += best.value*probability;
        result.pricedCount += best.castCount*count;
        result.opportunities.push({...best,probability});
      }
    }
  } catch (error) {
    if (!(error instanceof ForecastBudgetExceeded)) throw error;
  }
  return result;
}

module.exports = { CARD_ID, MARKER, EFFECT, observe, install, validRepeatSource, retainedUse };
