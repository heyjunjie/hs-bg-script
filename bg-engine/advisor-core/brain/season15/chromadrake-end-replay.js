'use strict';

const { battlecryRepeats, consumeRepeatCharges } = require('../battlecry-repeat');
const { read: effectiveRaces } = require('../../data/current-effective-races');
const { tavernSpellCandidates } = require('../../data/pool-view');
const { projectKnownSpellQuality } = require('../activation-model');
const { advanceMurky } = require('./timewarp-end-growth');

function createReplay(api, draft, cards, dispatch, pickSpell) {
  const cardFor = id => cards.getCard(id, false);
  const state = { ...draft };
  const quality = { TavernSpellAttackBuff: 0, TavernSpellHealthBuff: 0 };
  let count = 0;
  const stop = reason => { throw Object.assign(new Error(reason), { sdkBoundary: true }); };

  function replay(board, hero, arrival, otherBoard, otherHero, gameState) {
    const source = { id: arrival.entityId, cardId: arrival.cardId,
      tags: { ZONE: 'HAND', CARDTYPE: 'MINION', CONTROLLER: state.playerId } };
    const repeats = battlecryRepeats(state, cardFor, { source });
    if (repeats.status !== 'known') stop(repeats.reason);
    const native = api.mappings[arrival.cardId];
    const before = Object.fromEntries(Object.keys(quality).map(key => [key, hero.globalInfo[key] ?? 0]));
    const original = api.utils.getEffectiveTribesForEntity;
    const cardsData = gameState.cardsData, originalPick = api.random.pickRandom;
    if (['BG34_636t', 'BG34_637t'].includes(arrival.cardId)) {
      const races = new Map(state.board.map(entity => [entity.id, effectiveRaces(entity, state, cardFor)]));
      if ([...races.values()].some(types => !types)) stop('chromadrake-recipient-type-unobserved');
      api.utils.getEffectiveTribesForEntity = (target, ...args) => races.get(target.entityId)?.races
        .map(race => api.utils.getRaceEnum(race)) ?? original(target, ...args);
    }
    if (arrival.cardId === 'BG34_634t') {
      const pool = tavernSpellCandidates({clientBuild:state.clientBuild,mode:state.mode,printedCost:2}).cardIds;
      if (!pool.length) stop('chromadrake-two-cost-spell-pool-unobserved');
      gameState.cardsData = Object.create(cardsData);
      gameState.cardsData.getTwoCostBattlegroundsSpellIdsImplemented = () => hero.hand.length < state.handMax ? pool : [];
      api.random.pickRandom = (choices, ...args) => choices === pool ? pickSpell(pool) : originalPick(choices, ...args);
    }
    try {
      for (let index = 0; index < repeats.count; index++) {
        native.battlecry(arrival, { board, hero, otherBoard, otherHero, gameState });
        dispatch(gameState);
      }
    } finally {
      api.utils.getEffectiveTribesForEntity = original;
      gameState.cardsData = cardsData;
      api.random.pickRandom = originalPick;
    }
    for (const key of Object.keys(quality)) quality[key] += (hero.globalInfo[key] ?? 0) - before[key];
    consumeRepeatCharges(state, repeats.consumed);
    count += repeats.count;
  }

  function publish(draft, historyBefore) {
    draft.trinkets = state.trinkets;
    if (Number.isSafeInteger(historyBefore)) draft.globalInfo = { ...draft.globalInfo, BattlecriesTriggeredThisGame: historyBefore + count };
    if (Object.values(quality).some(Boolean)) projectKnownSpellQuality(draft, quality, cardFor);
    advanceMurky(draft, count);
  }

  return { replay, publish };
}

module.exports = { createReplay };
