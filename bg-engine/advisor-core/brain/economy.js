'use strict';

function shouldUpgrade({ cost, gold, health, behindSchedule, boardSize = 0, round = Infinity }) {
  if (!Number.isFinite(cost) || cost > gold) return false;
  if (cost <= 1) return health > 8;
  if (health <= 12) return false;
  return !!behindSchedule;
}

module.exports = { shouldUpgrade };
