'use strict';

const { records, sources } = require('./card-catalog-37.2.2-260747.json');
const SEASON_15_BUILD = sources['hsjson-260747'].build;

const darkmoonPrizeSpell = 'BG35_MagicItem_812t';
const darkmoonPrizeSpellTier = 3;
const prizes = ['TB_BaconShop_HP_106', 'BG34_Treasure_606', 'BG37_Giant_897', 'BG37_Giant_897_G', darkmoonPrizeSpell];
const buddyPower = 'BG25_HERO_105p';
const zergPowers = ['BG31_HERO_811p', 'BG31_HERO_811p2', 'BG31_HERO_811p3'];
const battlecruiserPower = 'BG31_HERO_801p';
const openingMinionTiers = { BG22_HERO_201p: [6,4,2], TB_BaconShop_HP_044: [3,4] };
const convictionChoices = {
  BG21_HERO_000_Buddyt: [1,1], BG21_HERO_000_Buddyt2: [2,1],
  BG21_HERO_000_Buddyt3: [1,2], BG21_HERO_000_Buddyt4: [2,2],
  BG21_HERO_000_Buddy_Gt: [1,4], BG21_HERO_000_Buddyt_Gt2: [2,4],
  BG21_HERO_000p_t1: [3,1],
};
const zergForm = /^BG31_HERO_811t(?:10|[2-9])?(?:_G)?$/;
const battlecruiserPart = /^BG31_HERO_801pt[a-z][2-7]?$/;

const darkmoonTier = row => row?.printed.rawTags?.BATTLEGROUNDS_DARKMOON_PRIZE_TURN ?? null;
const isBuddy = row => row?.printed.type === 'MINION' && row.printed.rawTags?.BACON_BUDDY === 1;
const isZerg = row => row?.printed.type === 'MINION' && row.printed.rawTags?.ZERG === 1
  && zergForm.test(row.identity.cardId);
const isUpgrade = row => row?.printed.type === 'BATTLEGROUND_SPELL' && row.printed.rawTags?.SPELL_SCHOOL === 13
  && battlecruiserPart.test(row.identity.cardId);
const solo = row => row && !row.availability.channels.duosExclusive;

function zergMutationResult(sourceId, offerId) {
  const source = records[sourceId], offer = records[offerId];
  if (!isZerg(source) || !isZerg(offer)) return null;
  const normalId = offer.identity.normalId ?? offerId;
  if (normalId === 'BG31_HERO_811t') return null;
  return source.identity.normalId ? records[normalId].identity.goldenId : normalId;
}

function indexTiers(rows, readTier = row => row.printed.tier) {
  const index = {};
  for (const row of rows) (index[readTier(row)] ??= []).push(row.identity.cardId);
  return index;
}

let definitions;
function heroSourceDefinitions(clientBuild, mode = 'solo') {
  if (clientBuild !== SEASON_15_BUILD || mode !== 'solo') return null;
  if (definitions) return definitions;
  const rows = Object.values(records).filter(solo);
  const darkmoon = rows.filter(row => Number.isInteger(darkmoonTier(row)));
  const buddies = rows.filter(isBuddy);
  const zerg = rows.filter(isZerg);
  const upgrades = rows.filter(isUpgrade);
  const cardIds = rows => rows.map(row => row.identity.cardId);
  const normal = rows => rows.filter(row => !row.identity.normalId);
  const related = idPattern => cardIds(rows.filter(row =>
    row.printed.type === 'ENCHANTMENT' && idPattern.test(row.identity.cardId)));
  const buddyLinks = rows.filter(row => row.printed.type === 'HERO'
    && row.printed.rawTags?.BACON_HERO_CAN_BE_DRAFTED === 1
    && !row.printed.rawTags?.BACON_SKIN_PARENT_ID).flatMap(row => row.identity.relations
      .filter(link => link.kind === 'BACON_COMPANION_ID' && link.status === 'linked' && solo(records[link.cardId])
        && isBuddy(records[link.cardId]))
      .map(link => ({ heroCardId: row.identity.cardId, buddyCardId: link.cardId, dbfId: link.dbfId, source: link.sourceId })));
  definitions = {
    'darkmoon-prizes': {
      sourceCardIds: prizes, cardIds: cardIds(darkmoon),
      byTier: indexTiers(darkmoon, darkmoonTier), serverMembership: 'source-specific-membership-and-sampling-unobserved',
    },
    buddies: {
      sourceCardIds: [buddyPower], cardIds: cardIds(buddies),
      byTier: indexTiers(normal(buddies)), heroLinks: buddyLinks,
      serverMembership: 'discover-eligibility-and-sampling-unobserved',
    },
    'zerg-mutations': {
      sourceCardIds: zergPowers, cardIds: [...cardIds(zerg), ...related(/^BG31_HERO_811t(?:10|[2-9])?e$/)],
      openingCardId: 'BG31_HERO_811t', byTier: indexTiers(normal(zerg).filter(row => row.identity.cardId !== 'BG31_HERO_811t')),
      serverMembership: 'offer-eligibility-at-each-stage-and-sampling-unobserved',
    },
    'battlecruiser-upgrades': {
      sourceCardIds: [battlecruiserPower],
      cardIds: ['BG31_HERO_801pt', 'BG31_HERO_801pt_G', ...cardIds(upgrades), ...related(/^BG31_HERO_801pt[a-z]e2?$/)],
      hostCardIds: ['BG31_HERO_801pt', 'BG31_HERO_801pt_G'], byTier: indexTiers(upgrades),
      serverMembership: 'shop-eligibility-at-each-tier-and-sampling-unobserved',
    },
  };
  return definitions;
}

function currentOfferFamily(clientBuild, mode, sourceId, cardIds) {
  if (clientBuild !== SEASON_15_BUILD || mode !== 'solo' || !cardIds.length) return null;
  const offer = cardIds.map(cardId => records[cardId]);
  if (!offer.every(solo)) return null;
  const source = records[sourceId];
  if (prizes.includes(sourceId) && offer.every(row => sourceId === darkmoonPrizeSpell
    ? darkmoonTier(row) === darkmoonPrizeSpellTier : Number.isInteger(darkmoonTier(row)))) {
    return 'darkmoon-prizes';
  }
  if (sourceId === buddyPower && offer.every(isBuddy)) return 'buddies';
  if (isZerg(source) && cardIds.every(id => zergMutationResult(sourceId, id))) return 'zerg-mutations';
  if (openingMinionTiers[sourceId] && offer.every(row =>
    row.printed.type === 'MINION' && openingMinionTiers[sourceId].includes(row.printed.tier))) return 'opening-minion-discovery';
  if (sourceId === 'BG31_HERO_802p' && offer.every(row => row.printed.type === 'MINION' && row.printed.rawTags?.PROTOSS === 1)) {
    return 'opening-protoss-choice';
  }
  if (sourceId === 'TB_BaconShop_HP_080' && offer.every(row => row.printed.type === 'MINION')) return 'eliminated-warband-discovery';
  if (sourceId === 'BG21_HERO_000p' && cardIds.every(id => Object.hasOwn(convictionChoices,id))) return 'conviction-upgrade';
  if (sourceId === 'BG24_HERO_100p' && offer.every(row => row.printed.type === 'SPELL' && row.printed.rawTags?.QUEST === 1)) {
    return 'opening-quest-choice';
  }
  return null;
}

const isBattlecruiserUpgrade = cardId => isUpgrade(records[cardId]);

module.exports = { SEASON_15_BUILD, darkmoonPrizeSpell, darkmoonPrizeSpellTier, heroSourceDefinitions, currentOfferFamily, convictionChoices, zergMutationResult, battlecruiserPower, isBattlecruiserUpgrade };
