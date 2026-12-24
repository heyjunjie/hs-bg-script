'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../data/season-card-data');

const poolCards = new WeakMap();
const normalVolumizers = ['BG34_170t', 'BG34_170t2', 'BG34_170t3'];

function prepareSeason15Pools(cards, { buildPoolView }) {
  if (!poolCards.has(cards)) {
    const catalog = seasonCardData(SEASON_15_BUILD).catalog.records;
    const view = source => buildPoolView({ clientBuild: SEASON_15_BUILD, mode: 'solo', source, tier: 7 }).cards;
    const minions = new Set(view('shop-minion').flatMap(({ cardId }) => [cardId, catalog[cardId].identity.goldenId].filter(Boolean)));
    const spells = new Set(view('shop-spell').map(row => row.cardId));
    const list = cards.getCards().filter(card => !catalog[card.id]?.availability.channels.duosExclusive
      && (card.type !== 'Minion' || !card.isBaconPool || minions.has(card.id)));
    const scopedCards = Object.create(cards);
    scopedCards.getCards = () => list;
    poolCards.set(cards, { scopedCards, spells });
  }
  return poolCards.get(cards);
}

function season15CardsData(engine, cards, { validTribes, anomalies = [] }) {
  const { scopedCards, spells } = prepareSeason15Pools(cards, engine.season15Pools);
  const data = new engine.CardsData(scopedCards, false);
  const isGolden = data.isGolden;
  data.isGolden = card => card.id !== 'BG32_236' && isGolden.call(data, card);
  data.inititialize(validTribes, anomalies);
  // The SDK defaults both Lantern editions to one combat copy. The upgraded
  // definition supplies two when the input has no current counter.
  const nativeDefault = data.defaultScriptDataNum;
  data.defaultScriptDataNum = id => id === 'BG30_MagicItem_822t2'
    ? seasonCardData(SEASON_15_BUILD).catalog.records[id].printed.scriptSlots[1]
    : nativeDefault.call(data,id);
  data.isGolden = isGolden;
  // Creation ingredients and normal tavern offers have independent membership.
  const ingredients = Object.entries(require('../data/season15-putricide.json').components);
  const pool = n => ingredients.filter(([,row]) => row.pool === n);
  data.putricidePool1 = pool(1).map(([id]) => id);
  data.putricidePool2 = pool(2).map(([id]) => id);
  data.putridicePool2ForEternalSummoner = pool(2).filter(([,row]) => !row.excludeForEternalSummoner).map(([id]) => id);
  data.magneticMinions = data.pool.filter(engine.season15Pools.magneticDefinition);
  data.scrapScraperSpawns = data.magneticMinions.map(card => card.id);
  // The fixed SDK's picker reads the old MODULAR mechanic name. Keep the
  // current definitions intact and expose the alias only to this selector.
  const selectMagneticMech = data.getRandomMechToMagnetize;
  const magneticMechScope = Object.create(data);
  magneticMechScope.pool = data.magneticMinions.map(card => ({
    ...card, mechanics: [...(card.mechanics ?? []), 'MODULAR'],
  }));
  data.getRandomMechToMagnetize = maxTier => selectMagneticMech.call(magneticMechScope, maxTier);
  data.bountyTavernSpellIds = cards.getCards().filter(card => card.tags?.BACON_BOUNTY === 1 && !card.premium).map(card => card.id);
  data.tavernSpellPool = data.tavernSpellPool.filter(card => spells.has(card.id));

  const selectVolumizer = data.getRandomMagneticVolumizer;
  const volumizerScope = Object.create(data);
  volumizerScope.magneticMinions = normalVolumizers.map(id => cards.getCard(id));
  data.getRandomMagneticVolumizer = (...args) => selectVolumizer.apply(volumizerScope, args);

  const selectChoice = data.getRandomChooseOneCard;
  const choiceScope = Object.create(data);
  choiceScope.pool = [...data.pool, ...data.tavernSpellPool.filter(card => card.mechanics?.includes('CHOOSE_ONE'))];
  data.getRandomChooseOneCard = () => selectChoice.call(choiceScope);
  const { minorHandAwards } = require('../data/season15-timewarp');
  const { pickRandom } = require('@firestone-hs/simulate-bgs-battle-season15/dist/services/utils');
  data.getRandomMinorTimewarpCard = (cost = 1) => pickRandom(minorHandAwards(SEASON_15_BUILD, cost))?.cardId;
  return data;
}

module.exports = { prepareSeason15Pools, season15CardsData };
