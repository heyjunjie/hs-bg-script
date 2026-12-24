'use strict';

// 决策建议：战斗胜率 + 站位优化（在排列上做爬山搜索，每个候选用少量模拟评估，最后大样本复核）。

const { buildBattleInput, simulateSync } = require('./simulator');
const { combatAssociation, assessCombatQuality, validOdds } = require('./brain/combat-quality');
const { hardwarePerformanceProfile } = require('./config/runtime-env');
const { score } = require('./data/combat-score');

function summarize(r) {
  // Report the calibrated number: the raw simulation under-reads the middle
  // band, and this value is what the advisor shows and reasons about.
  const calibrated = require('./brain/combat-calibration')
    .calibrateWinPercent(r.wonPercent, r.tiedPercent);
  return {
    won: calibrated.won,
    tied: calibrated.tied,
    lost: Number.isFinite(calibrated.lost) ? calibrated.lost : r.lostPercent,
    rawWon: r.wonPercent,
    calibrationAdjustment: calibrated.adjustment || 0,
    wonLethal: r.wonLethalPercent,
    lostLethal: r.lostLethalPercent,
    avgDamageWon: r.averageDamageWon || 0,
    avgDamageLost: r.averageDamageLost || 0,
  };
}

// score moved to src/data/combat-score.js

function moveOps(n) {
  const ops = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) ops.push([i, j]);
  return ops;
}

function applyMove(board, [from, to]) {
  const b = board.slice();
  const [m] = b.splice(from, 1);
  b.splice(to, 0, m);
  return b;
}

const key = board => board.map(m => m.entityId).join(',');

/**
 * @param job { player, opponent, turn, optimize }
 * @param shouldAbort () => boolean，有新局面时返回 true
 */
function analyze(job, cards, shouldAbort = () => false, {
  budgetMs = 5000, probeSims = 400, finalSims = 5000, baselineSims = finalSims, now = Date.now, simulate = simulateSync,
} = {}) {
  const { player, opponent, turn, game } = job;
  const start = now();
  if (shouldAbort() || !Number.isFinite(budgetMs) || budgetMs <= 0) return null;
  const deadline = Math.min(start + budgetMs, Number.isFinite(job.deadline) ? job.deadline : Infinity);
  const association = combatAssociation(job);
  const evalBoard = (board, simulations, until) => {
    if (shouldAbort() || now() >= until) return null;
    const candidate = { ...job, player: { ...player, board } };
    const input = buildBattleInput(candidate.player, opponent, { turn, simulations, maxMs: Math.max(1, until - now()), game, cards });
    const raw = simulate(input, cards, { deadline: until, shouldAbort, now });
    if (!raw || shouldAbort() || raw.aborted) return null;
    const odds = summarize(raw);
    if (!validOdds(odds)) return null;
    return { ...odds, quality: assessCombatQuality(candidate, raw), association: combatAssociation(candidate) };
  };
  const optimizing = !!job.optimize && player.board.length >= 2 && opponent.board.length > 0;
  const initialDeadline = optimizing ? Math.min(deadline, start + budgetMs * 0.4) : deadline;
  const current = evalBoard(player.board, baselineSims, initialDeadline);
  if (shouldAbort() || !current) return null;
  const result = { current, recommended: null, searched: 0, elapsedMs: 0, association, stateRevision: job.stateRevision ?? null, generation: job.generation ?? null, deadlineExceeded: false };
  const finish = () => {
    if (shouldAbort()) return null;
    result.elapsedMs = now() - start;
    result.deadlineExceeded = now() >= deadline;
    return result;
  };
  const n = player.board.length;
  if (!optimizing || !current.quality.rankable) return finish();

  const searchDeadline = Math.min(deadline, start + budgetMs * 0.75);
  const seen = new Map([[key(player.board), score(current)]]);
  const probe = board => {
    const k = key(board);
    if (!seen.has(k)) {
      const odds = evalBoard(board, probeSims, searchDeadline);
      if (!odds || !odds.quality.rankable) return -Infinity;
      seen.set(k, score(odds));
      result.searched++;
    }
    return seen.get(k);
  };

  let best = player.board;
  let bestScore = probe(best);
  let improved = true;
  while (improved && now() < searchDeadline) {
    improved = false;
    for (const op of moveOps(n)) {
      if (shouldAbort()) return null;
      if (now() >= searchDeadline) break;
      const cand = applyMove(best, op);
      const s = probe(cand);
      if (s > bestScore + 0.02) {
        best = cand;
        bestScore = s;
        improved = true;
      }
    }
  }

  if (shouldAbort()) return null;
  if (key(best) !== key(player.board) && now() < deadline) {
    const confirmed = evalBoard(best, finalSims, deadline);
    if (shouldAbort()) return null;
    // 大样本复核后仍明显更好才推荐，避免噪声导致的"假建议"
    // Independent samples: require both a material delta and a conservative
    // finite-sample margin, including at reported 0%/100% endpoints.
    const margin = confirmed ? 200 * Math.sqrt(Math.log(40) / 2 * (1 / current.quality.iterations + 1 / confirmed.quality.iterations)) : Infinity;
    const probabilityDelta = confirmed ? (confirmed.won - confirmed.lost) - (current.won - current.lost) : 0;
    if (confirmed?.quality.rankable && now() <= deadline && score(confirmed) - score(current) >= 0.04 && probabilityDelta >= Math.max(4, margin)) {
      result.recommended = { board: best.map(m => m.entityId), odds: confirmed };
    }
  }
  return finish();
}

/**
 * 多核并行胜率评估与站位搜寻：主盘面切片并行到线程池，候选摆法整批并发比较。
 */
async function analyzeAsync(job, cards, shouldAbort = () => false, options = {}) {
  const perf = hardwarePerformanceProfile();
  const {
    budgetMs = 5000,
    probeSims = perf.advisorProbeSims,
    finalSims = perf.advisorFinalSims,
    baselineSims = finalSims,
    now = Date.now,
    pool = null,
    simulate = simulateSync,
    onBaseline = null,
  } = options;
  if (!pool) return analyze(job, cards, shouldAbort, { budgetMs, probeSims, finalSims, baselineSims, now, simulate });

  const { player, opponent, turn, game } = job;
  const start = now();
  if (shouldAbort() || !Number.isFinite(budgetMs) || budgetMs <= 0) return null;
  const deadline = Math.min(start + budgetMs, Number.isFinite(job.deadline) ? job.deadline : Infinity);
  const association = combatAssociation(job);

  const buildCandidate = (board, simulations, until) => {
    const candidate = { ...job, player: { ...player, board } };
    const input = buildBattleInput(candidate.player, opponent, {
      turn, simulations, maxMs: Math.max(1, until - now()), game, cards,
    });
    return { candidate, input };
  };
  const toEvalResult = (candidate, raw) => {
    if (!raw || shouldAbort() || raw.aborted) return null;
    const odds = summarize(raw);
    if (!validOdds(odds)) return null;
    return { ...odds, quality: assessCombatQuality(candidate, raw), association: combatAssociation(candidate) };
  };

  const optimizing = !!job.optimize && player.board.length >= 2 && opponent.board.length > 0;
  const boundedBaseline = optimizing || baselineSims < finalSims;
  const initialDeadline = boundedBaseline ? Math.min(deadline, start + budgetMs * 0.4) : deadline;
  const { candidate: initCand, input: initInput } = buildCandidate(player.board, baselineSims, initialDeadline);
  const initRaw = await pool.simulateChunked(initInput, { generation: job.generation, deadline: initialDeadline });
  if (shouldAbort()) return null;
  // 进程池预热或切片未完成时，在原截止时间内用同一模拟器重新比较站位。
  if (!initRaw || initRaw.complete === false) return analyze(job, cards, shouldAbort, {
    budgetMs: deadline - now(), probeSims, finalSims, baselineSims, now, simulate,
  });
  const current = toEvalResult(initCand, initRaw);
  if (!current) return null;

  const result = {
    current, recommended: null, searched: 0, elapsedMs: 0, association,
    stateRevision: job.stateRevision ?? null, generation: job.generation ?? null, deadlineExceeded: false,
  };
  const finish = () => {
    if (shouldAbort()) return null;
    result.elapsedMs = now() - start;
    result.deadlineExceeded = now() >= deadline;
    return result;
  };
  const n = player.board.length;
  if (!optimizing || !current.quality.rankable) return finish();
  onBaseline?.(result);

  const searchDeadline = Math.min(deadline, start + budgetMs * 0.75);
  const seen = new Map([[key(player.board), score(current)]]);
  let best = player.board;
  let bestScore = score(current);
  let improved = true;

  while (improved && now() < searchDeadline) {
    improved = false;
    const unseen = [];
    for (const op of moveOps(n)) {
      const cand = applyMove(best, op);
      const k = key(cand);
      if (seen.has(k) || unseen.some(x => x.k === k)) continue;
      const { candidate, input } = buildCandidate(cand, probeSims, searchDeadline);
      unseen.push({ k, cand, candidate, input });
    }
    if (!unseen.length || shouldAbort() || now() >= searchDeadline) break;
    const raws = await pool.simulateBatch(unseen.map(x => x.input), {
      generation: job.generation,
      deadline: searchDeadline,
    });
    if (shouldAbort()) return null;
    for (let i = 0; i < unseen.length; i += 1) {
      const odds = toEvalResult(unseen[i].candidate, raws[i]);
      if (!odds || !odds.quality.rankable) continue;
      const s = score(odds);
      seen.set(unseen[i].k, s);
      result.searched += 1;
      if (s > bestScore + 0.02) {
        best = unseen[i].cand;
        bestScore = s;
        improved = true;
      }
    }
  }

  if (shouldAbort()) return null;
  if (key(best) !== key(player.board) && now() < deadline) {
    const { candidate: bestCand, input: bestInput } = buildCandidate(best, finalSims, deadline);
    const bestRaw = await pool.simulateChunked(bestInput, { generation: job.generation, deadline });
    const confirmed = toEvalResult(bestCand, bestRaw);
    if (shouldAbort()) return null;
    const margin = confirmed ? 200 * Math.sqrt(Math.log(40) / 2 * (1 / current.quality.iterations + 1 / confirmed.quality.iterations)) : Infinity;
    const probabilityDelta = confirmed ? (confirmed.won - confirmed.lost) - (current.won - current.lost) : 0;
    if (confirmed?.quality.rankable && now() <= deadline && score(confirmed) - score(current) >= 0.04 && probabilityDelta >= Math.max(4, margin)) {
      result.recommended = { board: best.map(m => m.entityId), odds: confirmed };
    }
  }
  return finish();
}

module.exports = { analyze, analyzeAsync, score };
