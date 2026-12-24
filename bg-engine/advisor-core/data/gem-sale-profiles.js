'use strict';

const satelliteCardId = 'BG31_171t';
const recyclebotProfiles = {
  BG37_Giant_170: { count: 1, dbfId: 136276, generatedCardId: satelliteCardId, cardType: 'MINION', satellite: true },
  BG37_Giant_170_G: { count: 2, dbfId: 136277, generatedCardId: satelliteCardId, cardType: 'MINION', satellite: true },
};

const profiles = {
  BG34_230: { count: 1, dbfId: 126800, generatedCardId: 'BG28_810', cardType: 'BATTLEGROUND_SPELL' },
  BG34_230_G: { count: 2, dbfId: 126801, generatedCardId: 'BG28_810', cardType: 'BATTLEGROUND_SPELL' },
  BG36_098: { count: 1, dbfId: 131694, generatedCardId: 'BGFYM_002t', cardType: 'MINION' },
  BG36_098_G: { count: 2, dbfId: 131695, generatedCardId: 'BGFYM_002t', cardType: 'MINION' },
  BG37_013: { count: 1, dbfId: 134537, generatedCardId: 'BG37_894', cardType: 'BATTLEGROUND_SPELL' },
  BG37_013_G: { count: 2, dbfId: 134538, generatedCardId: 'BG37_894', cardType: 'BATTLEGROUND_SPELL' },
  BG20_301: { count: 2, dbfId: 70147, generatedCardId: 'BG20_GEM', cardType: 'SPELL' },
  BG20_301_G: { count: 4, dbfId: 70148, generatedCardId: 'BG20_GEM', cardType: 'SPELL' },
  BGS_115: { count: 1, dbfId: 64038, generatedCardId: 'BGS_115t', cardType: 'MINION' },
  TB_BaconUps_156: { count: 2, dbfId: 64041, generatedCardId: 'BGS_115t', cardType: 'MINION' },
  ...recyclebotProfiles,
};

const IDS = new Set(Object.keys(profiles));
const saleDefinition = cardId => profiles[cardId] && { ...profiles[cardId] };

module.exports = { satelliteCardId, recyclebotProfiles, profiles, IDS, saleDefinition };
