'use strict';
const os = require('node:os');

function envOf(env) {
  return env || process.env;
}

function cloneProcessEnv(env) {
  return { ...envOf(env) };
}

function nodeWorkerEnv(env) {
  return { ...cloneProcessEnv(env), ELECTRON_RUN_AS_NODE: '1' };
}

function hdtPoolPath(env) {
  return envOf(env).BG_HDT_POOL || '';
}

function setHdtPoolPath(absPath, env) {
  const target = envOf(env);
  target.BG_HDT_POOL = absPath;
  return absPath;
}

function strategyExperimentFromEnv(env) {
  return envOf(env).BG_STRATEGY_EXPERIMENT || '';
}

function aggressionFromEnv(env) {
  return envOf(env).BG_AGGRESSION || '';
}

function hardwarePerformanceProfile(env = process.env) {
  const cpus = Math.max(1, os.cpus().length);
  const high = cpus >= 16;
  const med = cpus >= 8;
  const rawWorkers = Number(envOf(env).BG_COMBAT_WORKERS);
  const workerPoolSize = Number.isInteger(rawWorkers) && rawWorkers >= 1
    ? Math.min(cpus, rawWorkers)
    : Math.min(12, Math.max(2, Math.floor(cpus / 2)));
  return {
    cpus,
    high,
    workerPoolSize,
    beamBudgetMaxMs: high ? 720 : med ? 520 : 380,
    beamUntimedMs: high ? 450 : med ? 340 : 260,
    beamWidth: high ? 16 : med ? 12 : 10,
    beamMaxLines: high ? 32 : med ? 28 : 24,
    combatRerankMaxMs: high ? 2000 : 1500,
    combatRerankDefaultMs: high ? 500 : 350,
    advisorFinalSims: high ? 8000 : 5000,
    advisorProbeSims: high ? 600 : 400,
    orderParallelSims: high ? 400 : 240,
    manualObserverBudgetMs: high ? 260 : 120,
  };
}

module.exports = { cloneProcessEnv, nodeWorkerEnv, hdtPoolPath, setHdtPoolPath, strategyExperimentFromEnv, aggressionFromEnv, hardwarePerformanceProfile };
