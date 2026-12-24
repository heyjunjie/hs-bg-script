'use strict';

// 期望值：主看胜负差，其次看伤害（打出伤害/承受伤害），被斩杀额外惩罚
function score(s) {
  return (s.won - s.lost) / 100
    + 0.01 * ((s.won * s.avgDamageWon - s.lost * s.avgDamageLost) / 100)
    - 0.5 * (s.lostLethal || 0) / 100;
}

module.exports = { score };
