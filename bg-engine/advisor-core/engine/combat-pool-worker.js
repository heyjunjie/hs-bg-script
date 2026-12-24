'use strict';

/**
 * 并行战斗模拟工作进程（支持 child_process.fork IPC 与 worker_threads 双模式）：
 *   - 独立进程拥有各自 4 GB V8 地址笼，避免触碰 Electron 共享指针压缩上限；
 *   - 使用 slim 卡牌库并缓存 immutable CardsData；
 *   - 父进程断开或收到 shutdown 时立即退出，杜绝孤儿进程。
 */

const { parentPort, workerData: threadWorkerData } = require('node:worker_threads');
const { season15Runtime } = require('./season15-runtime');

function startWorkerRuntime(transport, initialData = null) {
  const { loadCards, useEngine, simulateSync } = require('../simulator');
  let generation = null;
  let latestGeneration = null;
  let cards = null;
  let initializing = false;
  const pendingSims = [];

  const handleSim = msg => {
    const myGen = msg.generation;
    const shouldAbort = () => {
      if (generation != null && myGen != null && Atomics.load(generation, 0) !== myGen) return true;
      if (latestGeneration != null && myGen != null && latestGeneration !== myGen) return true;
      return false;
    };
    if (shouldAbort() || (Number.isFinite(msg.deadline) && Date.now() >= msg.deadline)) {
      transport.send({ type: 'done', id: msg.id, raw: null });
      return;
    }
    try {
      const raw = simulateSync(msg.input, cards, {
        deadline: Number.isFinite(msg.deadline) ? msg.deadline : Date.now() + 3000,
        shouldAbort,
        retentionTrace: !!msg.retentionTrace,
        resourceTrace: !!msg.resourceTrace,
      });
      transport.send({ type: 'done', id: msg.id, raw });
    } catch (error) {
      transport.send({ type: 'error', id: msg.id, message: error.message });
    }
  };

  const initWorker = data => {
    if (initializing) return;
    initializing = true;
    generation = data.generation ? new Int32Array(data.generation) : null;
    try {
      useEngine(data.engineDir || null);
    } catch (_) {
      useEngine(null);
    }
    const cardsOptions = data.cardsFile != null || data.immutable === true
      ? {
          cardsFile: data.cardsFile,
          immutable: data.immutable === true,
          expectedSha256: data.expectedSha256,
          cardCatalogFile: data.cardCatalogFile,
          expectedCatalogSha256: data.expectedCatalogSha256,
          slim: true,
        }
      : { slim: true };

    loadCards(data.cacheDir, cardsOptions).then(loaded => {
      season15Runtime();
      cards = loaded;
      transport.send({ type: 'ready', pid: process.pid });
      while (pendingSims.length) handleSim(pendingSims.shift());
    }).catch(err => {
      transport.send({ type: 'fatal', message: err.message });
    });
  };

  transport.onMessage(msg => {
    if (!msg) return;
    if (msg.type === 'shutdown') {
      transport.exit(0);
      return;
    }
    if (msg.type === 'generation') {
      if (Number.isFinite(msg.value)) latestGeneration = msg.value;
      return;
    }
    if (msg.type === 'init' && msg.workerData) {
      initWorker(msg.workerData);
      return;
    }
    if (msg.type === 'sim') {
      if (!cards) {
        pendingSims.push(msg);
        return;
      }
      handleSim(msg);
    }
  });

  if (initialData) initWorker(initialData);
}

if (parentPort && threadWorkerData) {
  startWorkerRuntime({
    send: msg => parentPort.postMessage(msg),
    onMessage: fn => parentPort.on('message', fn),
    exit: code => process.exit(code),
  }, threadWorkerData);
} else if (require.main === module && typeof process.send === 'function') {
  process.on('disconnect', () => process.exit(0));
  startWorkerRuntime({
    send: msg => {
      if (process.connected) process.send(msg, error => { if (error) process.exit(0); });
    },
    onMessage: fn => process.on('message', fn),
    exit: code => process.exit(code),
  }, null);
}
