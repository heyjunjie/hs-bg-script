'use strict';

// The Great Akazamzarak's power offers one of these Battlegrounds secrets.
const POWER_ID = 'TB_BaconShop_HP_020';
const SPLITTING_IMAGE = 'TB_Bacon_Secrets_04';
const ICE_BLOCK = 'TB_Bacon_Secrets_12';
const COMPETITIVE_SPIRIT = 'TB_Bacon_Secrets_13';
const EFFIGY = 'TB_Bacon_Secrets_05';
const EFFIGY_POOL_UNBOUND = 'combat-secret-effigy-mana-cost-pool-unbound';
const REDEMPTION_IDS = new Set(['TB_Bacon_Secrets_10', 'TB_Bacon_Secrets_10b']);
const ATTACK_MINION_SECRETS = new Set(['TB_Bacon_Secrets_01', 'TB_Bacon_Secrets_01b', 'TB_Bacon_Secrets_02',
  SPLITTING_IMAGE, 'TB_Bacon_Secrets_15', 'TB_Bacon_Secrets_15b']);
const MINION_RESULT_SECRETS = new Set([...ATTACK_MINION_SECRETS, ...REDEMPTION_IDS, 'TB_Bacon_Secrets_11']);
const SECRET_SCORES = Object.freeze({
  TB_Bacon_Secrets_01: 1.05,
  TB_Bacon_Secrets_01b: 1.25,
  TB_Bacon_Secrets_02: 0.48,
  TB_Bacon_Secrets_04: 1.0,
  [EFFIGY]: 0.54,
  TB_Bacon_Secrets_07: 0.95,
  TB_Bacon_Secrets_07b: 1.15,
  TB_Bacon_Secrets_08: 0.56,
  TB_Bacon_Secrets_10: 0.98,
  TB_Bacon_Secrets_10b: 1.24,
  TB_Bacon_Secrets_11: 0.86,
  TB_Bacon_Secrets_12: 0.58,
  TB_Bacon_Secrets_13: 0.52,
  TB_Bacon_Secrets_14: 1.12,
  TB_Bacon_Secrets_15: 0.77,
  TB_Bacon_Secrets_15b: 1.12,
});
const COMBAT_IDS = new Set([
  'TB_Bacon_Secrets_01', 'TB_Bacon_Secrets_01b', 'TB_Bacon_Secrets_02',
  SPLITTING_IMAGE, 'TB_Bacon_Secrets_07', 'TB_Bacon_Secrets_07b', 'TB_Bacon_Secrets_08',
  ...REDEMPTION_IDS, 'TB_Bacon_Secrets_11', ICE_BLOCK, 'TB_Bacon_Secrets_14',
  'TB_Bacon_Secrets_15', 'TB_Bacon_Secrets_15b',
]);

module.exports = {
  POWER_ID, SPLITTING_IMAGE, ICE_BLOCK, COMPETITIVE_SPIRIT, EFFIGY, EFFIGY_POOL_UNBOUND,
  REDEMPTION_IDS, ATTACK_MINION_SECRETS, MINION_RESULT_SECRETS, SECRET_SCORES, COMBAT_IDS,
};
