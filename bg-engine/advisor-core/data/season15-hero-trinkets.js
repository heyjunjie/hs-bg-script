'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('./season-card-data');

const OFFICIAL_SOURCE = 'https://hs.blizzard.cn/news/24316976/index.html';
const HERO_SOURCES = Object.freeze({
  BG30_HERO_304p: Object.freeze({ heroId:'BG30_HERO_304', round:5, school:11, edition:'lesser' }),
  BG32_HERO_002p: Object.freeze({ heroId:'BG32_HERO_002', round:8, school:12, edition:'greater' }),
});
const REMOVED = Object.freeze({
  lesser:Object.freeze(['BG36_MagicItem_423','BG32_MagicItem_170','BG36_MagicItem_402','BG36_MagicItem_201',
    'BG36_MagicItem_303','BG30_MagicItem_301','BG32_MagicItem_860']),
  greater:Object.freeze(['BG32_MagicItem_860t','BG30_MagicItem_406','BG36_MagicItem_600','BG32_MagicItem_283',
    'BG36_MagicItem_363','BG36_MagicItem_216','BG36_MagicItem_303t','BG35_MagicItem_740','BG36_MagicItem_450',
    'BG30_MagicItem_943','BG36_MagicItem_308','BG36_MagicItem_423t','BG36_MagicItem_430']),
});
const RETURNED = Object.freeze({lesser:Object.freeze(['BG32_MagicItem_803']),greater:Object.freeze([])});
const OBSERVED = Object.freeze({
  BG30_HERO_304p:Object.freeze({capture:'2026_12_02_09_57_41',offerLines:[97720,97721,97722,97723,97724],
    cardIds:['BG32_MagicItem_428','BG35_MagicItem_931','BG30_MagicItem_430','BG30_MagicItem_994'],
    equippedCardId:'BG32_MagicItem_428',equippedLine:100745}),
});
const TIMING_UPDATE = Object.freeze(['BG30_MagicItem_303','BG30_MagicItem_440']);

function heroTrinketSource(clientBuild, gameType, cardId) {
  return clientBuild === SEASON_15_BUILD && gameType === 'GT_BATTLEGROUNDS'
    ? HERO_SOURCES[cardId] ?? null : null;
}

function heroTrinketDefinition(sourceCardId, cardId) {
  const source = HERO_SOURCES[sourceCardId];
  const printed = seasonCardData(SEASON_15_BUILD).catalog.records[cardId]?.printed;
  return source && printed?.type === 'BATTLEGROUND_TRINKET' && printed.set === 'BATTLEGROUNDS'
    && printed.rawTags.SPELL_SCHOOL === source.school ? printed : null;
}

function heroTrinketOffer(state, choice, entities) {
  const source = heroTrinketSource(state.parser.clientBuild,state.parser.gameType,choice.source);
  if (!source || choice.type !== 'GENERAL' || !entities.length
    || !entities.every(entity => heroTrinketDefinition(choice.source,entity.cardId))) return null;
  return {
    sourceCardId:choice.source, edition:source.edition, round:source.round,
    source:'actual-server-offer', cardIds:entities.map(entity => entity.cardId),
    conflictsWithOfficialRemoval:entities.filter(entity => REMOVED[source.edition].includes(entity.cardId))
      .map(entity => entity.cardId),
  };
}

function conditionalHeroDefinitions() {
  const rows=Object.values(seasonCardData(SEASON_15_BUILD).catalog.records)
    .filter(row=>!row.availability.channels.duosExclusive && row.printed.set==='BATTLEGROUNDS');
  const ids=rows=>rows.map(row=>row.identity.cardId);
  const quests=rows.filter(({printed})=>printed.type==='SPELL' && printed.rawTags?.QUEST===1);
  const rewards=rows.filter(({printed})=>printed.type==='BATTLEGROUND_QUEST_REWARD');
  const definitions={
    'hero-quest-definitions':{sourceCardIds:['BG24_HERO_100p'],cardIds:ids(quests),
      serverMembership:'choice-requires-observed-opening-menu'},
    'hero-quest-reward-definitions':{sourceCardIds:['BG24_HERO_100p'],cardIds:ids(rewards),
      serverMembership:'pairing-requires-chosen-quest-reward-dbf'},
  };
  for (const [sourceCardId,{school,edition}] of Object.entries(HERO_SOURCES)) {
    const trinkets=rows.filter(({printed})=>printed.type==='BATTLEGROUND_TRINKET' && printed.rawTags?.SPELL_SCHOOL===school);
    definitions['hero-'+edition+'-trinket-definitions']={sourceCardIds:[sourceCardId],cardIds:ids(trinkets),
      markedInClient:ids(trinkets.filter(({printed})=>printed.rawTags.BACON_TRINKET===1)),
      officialRemovals:REMOVED[edition],officialReturns:RETURNED[edition],
      serverMembership:'definition-and-edition-only-unless-observed-or-officially-returned'};
  }
  return definitions;
}

function heroTrinketScope() {
  return {
    source:OFFICIAL_SOURCE, standardOffers:'rotated-out', heroSources:HERO_SOURCES,
    removed:REMOVED, returned:RETURNED, observed:OBSERVED,
    timingUpdatedDefinitions:TIMING_UPDATE, serverPoolsComplete:false,
  };
}

module.exports = { conditionalHeroDefinitions, heroTrinketSource, heroTrinketDefinition, heroTrinketOffer, heroTrinketScope };
