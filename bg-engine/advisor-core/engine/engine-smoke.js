'use strict';

// 新下载的模拟引擎试跑：加载、读卡牌数据、模拟一场小战斗，结果合理才算可用。

const { parentPort, workerData } = require('worker_threads');
const sim = require('../simulator');

(async () => {
  try {
    const engine = sim.useEngine(workerData.dir);
    const cards = await sim.loadCards(workerData.cacheDir);
    const m = (entityId, cardId, attack, health, friendly, extra = {}) =>
      ({ entityId, cardId, attack, health, maxHealth: health, friendly, ...extra });
    const side = (board, friendly) => ({ hero: { cardId: 'TB_BaconShop_HERO_16', health: 30, armor: 0, tier: 2 }, board, heroPowers: [] });
    // 2/3 嘲讽 + 1/1 对 三个 1/1：我方应当基本必胜
    const input = sim.buildBattleInput(
      side([m(1, 'BGS_039', 2, 3, true, { taunt: true }), m(2, 'BG_CFM_315', 1, 1, true)], true),
      side([m(11, 'BG_CFM_315', 1, 1, false), m(12, 'BG_CFM_315', 1, 1, false), m(13, 'BG_CFM_315', 1, 1, false)], false),
      { turn: 3, simulations: 300, cards },
    );
    const r = sim.simulateSync(input, cards);
    const total = r.wonPercent + r.tiedPercent + r.lostPercent;
    if (!(Math.abs(total - 100) < 0.5) || r.wonPercent < 80) {
      throw new Error(`试跑结果异常：胜 ${r.wonPercent}% 平 ${r.tiedPercent}% 负 ${r.lostPercent}%`);
    }
    parentPort.postMessage({ ok: true, version: engine.version, refVersion: engine.refVersion });
  } catch (e) {
    parentPort.postMessage({ ok: false, error: e.message });
  }
})();
