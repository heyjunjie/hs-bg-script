'use strict';

/**
 * 常驻多核战斗模拟进程池（独立子进程隔离 V8 4 GB 指针压缩笼）：
 *   - 把单次 5000~8000 局模拟拆片并发到多个子进程并精确加权合并；
 *   - 把站位搜索的多个候选阵型一次性整批派发给多个子进程并行计算；
 *   - 每个子进程只占自己独立的 V8 地址空间，彻底消除主进程/Electron OOM。
 */

const path = require('node:path');
const { fork } = require('node:child_process');
const { hardwarePerformanceProfile, nodeWorkerEnv } = require('../config/runtime-env');

function sliceRawCount(raw, key, pctKey) {
  if (Number.isFinite(raw[key])) return raw[key];
  const n = Number.isFinite(raw.simulationsRun) ? raw.simulationsRun : Number(raw.options?.numberOfSimulations) || 0;
  return Number.isFinite(raw[pctKey]) && n > 0 ? Math.round((raw[pctKey] * n) / 100) : 0;
}

/** 精确数学聚合多切片 battle simulate 结果，保留胜平负、斩杀与加权均值伤害。 */
function mergeSimulationResults(parts = []) {
  const valid = parts.filter(p => p && typeof p === 'object');
  if (!valid.length) return null;
  if (valid.length === 1) return valid[0];

  let won = 0;
  let tied = 0;
  let lost = 0;
  let wonLethal = 0;
  let lostLethal = 0;
  let dmgWonSum = 0;
  let dmgLostSum = 0;
  let totalRuns = 0;

  for (const p of valid) {
    const w = sliceRawCount(p, 'won', 'wonPercent');
    const t = sliceRawCount(p, 'tied', 'tiedPercent');
    const l = sliceRawCount(p, 'lost', 'lostPercent');
    const runs = Number.isFinite(p.simulationsRun) ? p.simulationsRun : (w + t + l);
    won += w;
    tied += t;
    lost += l;
    wonLethal += Number.isFinite(p.wonLethal) ? p.wonLethal : sliceRawCount(p, 'wonLethal', 'wonLethalPercent');
    lostLethal += Number.isFinite(p.lostLethal) ? p.lostLethal : sliceRawCount(p, 'lostLethal', 'lostLethalPercent');
    dmgWonSum += w * (Number.isFinite(p.averageDamageWon) ? p.averageDamageWon : 0);
    dmgLostSum += l * (Number.isFinite(p.averageDamageLost) ? p.averageDamageLost : 0);
    totalRuns += runs;
  }

  const total = totalRuns || (won + tied + lost);
  if (total <= 0) return null;
  const base = valid[0];
  return {
    ...base,
    won,
    tied,
    lost,
    wonLethal,
    lostLethal,
    simulationsRun: total,
    wonPercent: (100 * won) / total,
    tiedPercent: (100 * tied) / total,
    lostPercent: (100 * lost) / total,
    wonLethalPercent: (100 * wonLethal) / total,
    lostLethalPercent: (100 * lostLethal) / total,
    averageDamageWon: won > 0 ? dmgWonSum / won : 0,
    averageDamageLost: lost > 0 ? dmgLostSum / lost : 0,
    aborted: valid.some(p => p.aborted === true),
    deadlineExceeded: valid.some(p => p.deadlineExceeded === true),
  };
}

const WORKER_STARTUP_MS = 5000;
const COMBAT_POOL_STOP_MS = 600;
const DEFAULT_SIMULATION_MS = 3000;

function simulationDeadline(deadline) {
  return Number.isFinite(deadline) ? deadline : Date.now() + DEFAULT_SIMULATION_MS;
}

function completedRuns(raw) {
  return raw.simulationsRun ?? (sliceRawCount(raw, 'won', 'wonPercent')
    + sliceRawCount(raw, 'tied', 'tiedPercent') + sliceRawCount(raw, 'lost', 'lostPercent'));
}

function summarizeSlices(outcomes, inputs) {
  const parts = [];
  let requestedSimulations = 0;
  let completedSlices = 0;
  for (const [index, { raw }] of outcomes.entries()) {
    const requested = Number(inputs[index]?.options?.numberOfSimulations) || 0;
    requestedSimulations += requested;
    if (!raw || raw.aborted || completedRuns(raw) <= 0) continue;
    parts.push(raw);
    if (!raw.deadlineExceeded && !raw.stoppedEarly && completedRuns(raw) >= requested) completedSlices += 1;
  }

  const merged = mergeSimulationResults(parts);
  if (!merged) return null;
  return {
    ...merged,
    simulationsRun: completedRuns(merged),
    requestedSimulations,
    requestedSlices: inputs.length,
    completedSlices,
    complete: completedSlices === inputs.length,
    aborted: outcomes.some(({ raw }) => raw?.aborted === true),
    stoppedEarly: parts.some(raw => raw.stoppedEarly === true),
    deadlineExceeded: outcomes.some(({ raw, reason }) => raw?.deadlineExceeded || reason === 'deadline'),
  };
}

class CombatWorkerPool {
  constructor(options = {}) {
    const perf = hardwarePerformanceProfile();
    this.size = Math.max(1, Number(options.size) || perf.workerPoolSize);
    this.generation = options.generation ? new Int32Array(options.generation) : null;
    this.lastBroadcastGen = this.generation ? Atomics.load(this.generation, 0) : null;
    this.childPids = options.childPids ? new Int32Array(options.childPids) : null;
    this.workerDataBase = {
      cacheDir: options.cacheDir,
      engineDir: options.engineDir || null,
      cardsFile: options.cardsFile ?? null,
      immutable: options.immutable === true,
      expectedSha256: options.expectedSha256,
      cardCatalogFile: options.cardCatalogFile ?? null,
      expectedCatalogSha256: options.expectedCatalogSha256,
    };
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.nextId = 1;
    this.terminated = false;
    this.readyPromise = this._spawnAll();
  }

  _spawnAll() {
    const workerPath = path.join(__dirname, 'combat-pool-worker.js');
    const env = nodeWorkerEnv();
    const readyList = [];
    for (let index = 0; index < this.size; index += 1) {
      const child = fork(workerPath, [], { execArgv: [], env, silent: true, windowsHide: true });
      if (child.stdout) child.stdout.resume();
      if (child.stderr) child.stderr.resume();
      const slot = { worker: child, pid: child.pid || null, state: 'starting', exited: false, task: null };
      this.workers.push(slot);
      if (slot.pid && this.childPids) Atomics.store(this.childPids, index, slot.pid);

      readyList.push(new Promise(resolve => {
        const startupTimer = setTimeout(() => this._retire(slot, 'initialization-timeout'), WORKER_STARTUP_MS);
        slot.finishStartup = ready => {
          clearTimeout(startupTimer);
          resolve(ready);
        };
      }));
      child.on('message', msg => this._onMessage(slot, msg));
      child.on('error', () => this._retire(slot, 'worker-error'));
      child.on('disconnect', () => {
        if (!this.terminated) this._retire(slot, 'worker-disconnected');
      });
      child.once('exit', () => {
        slot.exited = true;
        if (this.childPids) Atomics.store(this.childPids, index, 0);
        this._retire(slot, 'worker-exited');
      });
      this._send(slot, { type: 'init', workerData: this.workerDataBase });
    }
    return Promise.all(readyList).then(flags => flags.filter(Boolean).length);
  }

  _send(slot, message) {
    try {
      slot.worker.send(message, error => { if (error) this._retire(slot, 'worker-send-failed'); });
    } catch (_) {
      this._retire(slot, 'worker-send-failed');
    }
  }

  _retire(slot, reason) {
    if (slot.state === 'failed') return;
    slot.state = 'failed';
    slot.finishStartup(false);
    const task = this._detach(slot);
    if (task) this._settle(task, { raw: null, reason });
    if (!slot.exited && slot.pid && !this.terminated) {
      try { slot.worker.kill('SIGKILL'); } catch (_) {}
    }
    this._drain();
  }

  _onMessage(slot, msg) {
    if (this.terminated || slot.state === 'failed') return;
    if (msg?.type === 'ready' && slot.state === 'starting') {
      slot.state = 'ready';
      slot.finishStartup(true);
    } else if (msg?.type === 'fatal') {
      this._retire(slot, 'worker-initialization-failed');
      return;
    } else if (slot.task && msg?.id === slot.task.id && (msg.type === 'done' || msg.type === 'error')) {
      const task = this._detach(slot);
      const reason = this._failureReason(task);
      this._settle(task, {
        raw: !reason && msg.type === 'done' ? msg.raw : null,
        reason: reason || (msg.type === 'error' ? 'simulation-error' : null),
        message: msg.message,
      });
    } else return;

    this.idle.push(slot);
    this._drain();
  }

  syncGeneration() {
    if (this.terminated || !this.generation) return;
    const current = Atomics.load(this.generation, 0);
    if (current === this.lastBroadcastGen) return;
    this.lastBroadcastGen = current;
    for (const task of this.queue) {
      if (this._isSuperseded(task)) this._settle(task, { raw: null, reason: 'superseded' });
    }
    for (const slot of this.workers) {
      if (slot.task && this._isSuperseded(slot.task)) {
        this._settle(slot.task, { raw: null, reason: 'superseded' });
      }
      if (slot.state !== 'failed') this._send(slot, { type: 'generation', value: current });
    }
    this._drain();
  }

  _isSuperseded(task) {
    return this.generation && task.generation != null && Atomics.load(this.generation, 0) !== task.generation;
  }

  _failureReason(task) {
    if (this.terminated) return 'closed';
    if (this._isSuperseded(task)) return 'superseded';
    return Date.now() >= task.deadline ? 'deadline' : null;
  }

  _settle(task, outcome) {
    if (task.settled) return;
    task.settled = true;
    if (!task.slot) clearTimeout(task.timer);
    task.resolve(outcome);
  }

  _detach(slot) {
    const task = slot.task;
    if (task) {
      clearTimeout(task.timer);
      clearTimeout(task.killTimer);
      task.slot = null;
      slot.task = null;
    }
    return task;
  }

  _drain() {
    if (!this.queue.length) return;
    const unavailable = this.terminated || this.workers.every(slot => slot.state === 'failed');
    while (this.queue.length) {
      const task = this.queue[0];
      const reason = this._failureReason(task) || (unavailable ? 'no-workers' : null);
      if (task.settled || reason) {
        this.queue.shift();
        this._settle(task, { raw: null, reason });
        continue;
      }
      let slot = this.idle.pop();
      while (slot && slot.state !== 'ready') slot = this.idle.pop();
      if (!slot) return;
      this.queue.shift();
      slot.task = task;
      task.slot = slot;
      this._send(slot, {
        type: 'sim',
        id: task.id,
        input: task.input,
        retentionTrace: task.retentionTrace,
        resourceTrace: task.resourceTrace,
        generation: task.generation,
        deadline: task.deadline,
      });
    }
  }

  _submit(input, { generation = null, deadline, retentionTrace = false, resourceTrace = false } = {}) {
    this.syncGeneration();
    return new Promise(resolve => {
      const task = {
        id: this.nextId++, input, generation, deadline: simulationDeadline(deadline),
        retentionTrace, resourceTrace, resolve,
      };
      task.timer = setTimeout(() => {
        this._settle(task, { raw: null, reason: this._failureReason(task) || 'deadline' });
        if (task.slot) {
          // A synchronous child may not handle IPC until its current combat returns.
          const slot = task.slot;
          task.killTimer = setTimeout(() => this._retire(slot, 'worker-deadline'), COMBAT_POOL_STOP_MS);
        } else {
          const index = this.queue.indexOf(task);
          if (index >= 0) this.queue.splice(index, 1);
        }
      }, Math.max(0, task.deadline - Date.now()));
      this.queue.push(task);
      this._drain();
    });
  }

  async simulateOne(input, opts = {}) {
    const outcome = await this._submit(input, opts);
    return this.terminated || this._isSuperseded(opts) ? null : summarizeSlices([outcome], [input]);
  }

  simulateBatch(inputs = [], opts = {}) {
    const deadline = simulationDeadline(opts.deadline);
    return Promise.all(inputs.map(input => this.simulateOne(input, { ...opts, deadline })));
  }

  async simulateChunked(input, opts = {}) {
    const total = Number(input?.options?.numberOfSimulations) || 0;
    const capacity = this.workers.filter(worker => worker.state !== 'failed').length;
    const sliceCount = Math.max(1, Math.min(opts.chunks || capacity, Math.floor(total / 60)));
    const perSlice = Math.floor(total / sliceCount);
    const rem = total - perSlice * sliceCount;
    const inputs = sliceCount === 1 ? [input] : Array.from({ length: sliceCount }, (_, idx) => ({
      ...input,
      options: { ...input.options, numberOfSimulations: perSlice + (idx < rem ? 1 : 0) },
    }));
    const deadline = simulationDeadline(opts.deadline);
    const outcomes = await Promise.all(inputs.map(slice => this._submit(slice, { ...opts, deadline })));
    if (this.terminated || this._isSuperseded(opts)) return null;
    const result = summarizeSlices(outcomes, inputs);
    if (!result) {
      const unknownInput = outcomes.find(outcome => outcome.message?.startsWith('unknown-current-combat-input:'));
      if (unknownInput) throw new Error(unknownInput.message);
    }
    return result;
  }

  terminate() {
    if (this.stopPromise) return this.stopPromise;
    this.terminated = true;
    this._drain();
    this.idle.length = 0;
    this.stopPromise = Promise.all(this.workers.map(slot => {
      this._retire(slot, 'closed');
      if (slot.exited || !slot.pid) return;
      return new Promise(resolve => {
        const onExit = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          slot.worker.off('exit', onExit);
          try { slot.worker.kill('SIGKILL'); } catch (_) {}
          resolve();
        }, COMBAT_POOL_STOP_MS);
        slot.worker.once('exit', onExit);
        if (slot.worker.connected) this._send(slot, { type: 'shutdown' });
      });
    }));
    return this.stopPromise;
  }
}

module.exports = { CombatWorkerPool, mergeSimulationResults, COMBAT_POOL_STOP_MS };
