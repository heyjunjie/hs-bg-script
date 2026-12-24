'use strict';

/**
 * 常驻 Node.js 战棋大脑与 Firestone 2.1.5 多核战斗模拟守护进程。
 * 通过 stdin/stdout NDJSON 协议向 Kotlin 宿主 (Hearthstone-Script) 提供毫秒级决策服务。
 */

const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

// Protect stdout strictly for NDJSON RPC responses.
const writeRawLine = line => process.stdout.write(`${line}\n`);
const logStderr = (...args) => {
  try {
    process.stderr.write(`[bg-engine] ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`);
  } catch (_) {
    // ignore stderr write failures
  }
};
console.log = logStderr;
console.info = logStderr;
console.warn = logStderr;

const { season15Runtime } = require('./advisor-core/engine/season15-runtime');
const { CombatWorkerPool } = require('./advisor-core/engine/combat-worker-pool');
const { Brain } = require('./advisor-core/brain/brain');
const { loadStats } = require('./advisor-core/brain/stats');
const { nextRecruitActionV5, pickChoiceV5, pickHeroV5 } = require('./advisor-core/core-v5/engine-v5');
const { choosePlayPosition } = require('./advisor-core/core-v5/selector-and-order');
const { buildStateV5 } = require('./advisor-core/core-v5/state-model');
const { evaluateRouteLifecycle } = require('./advisor-core/core-v5/route-engine');
const { ruleOrder } = require('./advisor-core/brain/board-order');
const { analyzeAsync } = require('./advisor-core/advisor');
const { projectRequest, buildNormalizedEntity } = require('./snapshot-projector.cjs');

let runtime = null;
let combatPool = null;
const sessions = new Map();
const statsReady = loadStats(path.join(__dirname, 'advisor-core', 'data', 'external-references'), {
  cacheOnly: true, context: { mode: 'solo' },
});

function getRuntime() {
  if (!runtime) {
    runtime = season15Runtime();
  }
  return runtime;
}

function getCombatPool() {
  if (combatPool) return combatPool;
  const { cardsFile, sha256 } = getRuntime().cards.cardsSource;
  const poolSize = Math.max(2, Math.min(8, os.cpus().length - 2));
  combatPool = new CombatWorkerPool({
    size: poolSize,
    cardsFile,
    immutable: true,
    expectedSha256: sha256,
    cardCatalogFile: path.join(__dirname, 'advisor-core', 'data', 'card-catalog-37.2.2-260747.json'),
    // loadCards 校验完整文件字节，与目录内记录的逻辑 catalogHash 不同。
    expectedCatalogSha256: '3a647e72e8ebb2933940aa636da28fadf2e9fc9afad9e83261d5eb784ff44e8b',
  });
  return combatPool;
}

function sessionKey(payload) {
  return `${payload.session?.sessionId || 'hs'}:${payload.session?.epoch ?? 0}:${payload.session?.playerId ?? 1}`;
}

async function getSession(sessionKey) {
  const stats = await statsReady;
  let mem = sessions.get(sessionKey);
  if (!mem) {
    const rt = getRuntime();
    mem = {
      key: sessionKey,
      brain: new Brain({ cards: rt.cards, stats, combatRerank: true }),
      opponentsByPlayerId: new Map(),
      previousCombat: null,
      lastRecruitHealth: null,
      lastRecruitTurn: -1,
      visitedBoardOrders: new Set(),
      turnMoves: 0,
      rejectedKeys: new Set(),
      lastTouched: Date.now(),
    };
    sessions.set(sessionKey, mem);
  }
  mem.lastTouched = Date.now();
  return mem;
}

function updateTurnMemory(mem, proj) {
  if (proj.turn !== mem.lastRecruitTurn) {
    if (mem.lastRecruitHealth != null && proj.turn > mem.lastRecruitTurn && proj.state.phase === 'recruit') {
      const diff = mem.lastRecruitHealth - proj.myHealthTotal;
      mem.previousCombat = {
        actual: diff > 0 ? 'lost' : 'won',
        damageTaken: Math.max(0, diff),
        turn: mem.lastRecruitTurn,
      };
    }
    mem.lastRecruitTurn = proj.turn;
    mem.visitedBoardOrders.clear();
    mem.turnMoves = 0;
  }
  if (proj.state.phase === 'recruit') {
    mem.lastRecruitHealth = proj.myHealthTotal;
  }
}

function boardSignature(board) {
  return board.map(e => e.id).join(',');
}

/**
 * Given current board IDs and target board IDs, return a single MOVE_MINION step
 * that strictly increases the longest increasing subsequence of target positions.
 */
function nextMoveTowards(currentBoard, targetIds, rawByKey) {
  const targetPos = new Map(targetIds.map((id, idx) => [Number(id), idx]));
  const currentIds = currentBoard.map(e => e.id);
  if (currentIds.length !== targetIds.length) return null;
  if (currentIds.every((id, i) => id === Number(targetIds[i]))) return null;

  const moveCandidates = rawByKey.filter(a => a.kind === 'MOVE_MINION' && a.position != null);
  if (!moveCandidates.length) return null;

  const lisLength = arr => {
    const dp = [];
    for (const x of arr) {
      let lo = 0;
      let hi = dp.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (dp[mid] < x) lo = mid + 1;
        else hi = mid;
      }
      dp[lo] = x;
    }
    return dp.length;
  };

  const baseOrder = currentIds.map(id => targetPos.get(id)).filter(v => v !== undefined);
  if (baseOrder.length !== currentIds.length) return null;
  const baseLis = lisLength(baseOrder);

  for (const cand of moveCandidates) {
    const from = currentIds.indexOf(cand.entityId);
    const to = cand.position;
    if (from < 0 || to < 0 || to >= currentIds.length || from === to) continue;
    const nextIds = currentIds.slice();
    const [moved] = nextIds.splice(from, 1);
    nextIds.splice(to, 0, moved);
    const nextOrder = nextIds.map(id => targetPos.get(id));
    if (lisLength(nextOrder) > baseLis) {
      return { action: cand, nextSignature: nextIds.join(',') };
    }
  }
  return null;
}

function matchPlannedActionToHost(planned, proj) {
  if (!planned) return null;
  const { rawByKey, ctx, board, state } = proj;
  const kindMap = {
    buy: 'BUY',
    sell: 'SELL',
    refresh: 'REFRESH',
    freeze: 'FREEZE',
    techUp: 'UPGRADE_TAVERN',
    darkGift: 'ACTIVATE_TAVERN_BUTTON',
    play: 'PLAY_CARD',
    heroPower: 'USE_POWER',
    activate: 'USE_POWER',
    move: 'MOVE_MINION',
  };
  const hostKind = kindMap[planned.kind];
  if (!hostKind) return null;

  const matches = rawByKey.filter(a => a.kind === hostKind && a.entityId === Number(planned.entityId));
  if (!matches.length) return null;

  if (planned.kind === 'freeze') {
    const anyFrozen = (proj.shop || []).some(s => Boolean(s.frozen));
    if (planned.desiredFrozen === true && anyFrozen) return null;
    if (planned.desiredFrozen === false && !anyFrozen) return null;
    return matches[0];
  }

  if (planned.kind === 'move') {
    const targetPos = planned.position;
    return matches.find(a => a.position === targetPos) || null;
  }

  if (planned.kind === 'buy' || planned.kind === 'sell' || planned.kind === 'refresh' || planned.kind === 'techUp' || planned.kind === 'darkGift') {
    return matches[0];
  }

  const targets = [planned.target, planned.additionalTarget].filter(t => t != null).map(Number);
  const exactTargets = a => a.targetEntityIds.length === targets.length
    && targets.every((id, i) => a.targetEntityIds[i] === id);
  if (planned.kind === 'heroPower' || planned.kind === 'activate') {
    return matches.find(a => exactTargets(a)
      && (planned.abilityEntityId == null || a.abilityEntityId === planned.abilityEntityId)) || null;
  }

  if (planned.kind === 'play') {
    if (planned.magneticExpected || planned.magneticOnly || planned.isMagneticAttach) {
      const host = planned.magneticExpected?.host?.id ?? planned.target ?? planned.targets?.[0];
      return matches.find(a => a.magneticTargetEntityId === Number(host)) || null;
    }
    const branch = planned.subOptionIndex == null ? null : proj.legal
      .find(g => g.kind === 'play' && g.entityId === planned.entityId && g.subOptions?.length)
      ?.subOptions.find(b => b.index === planned.subOptionIndex);
    if (planned.subOptionIndex != null && !branch) return null;
    const choice = planned.subOptionEntityId ?? branch?.entityId;
    const candidates = matches.filter(a => {
      if (a.magneticTargetEntityId != null || !exactTargets(a)) return false;
      if (choice != null) return a.choiceEntityId === Number(choice);
      if (planned.subOptionCardId) return state.entities.get(a.choiceEntityId)?.cardId === planned.subOptionCardId;
      return a.choiceEntityId == null;
    });
    if (Number.isInteger(planned.position)) {
      return candidates.find(a => a.position === planned.position) || candidates.find(a => a.position == null) || null;
    }
    if (candidates.length > 1 && candidates.some(a => a.position != null)) {
      const model = buildStateV5({ brain: ctx.brain, snap: proj.snap, state, ctx, legal: proj.legal });
      const unit = model.hand.find(card => card.id === planned.entityId);
      if (unit?.isMinion) {
        const route = evaluateRouteLifecycle(model, ctx.brain.routeCommitment);
        const preferred = choosePlayPosition(unit, model, route);
        const distance = a => Math.abs((a.position ?? board.length) - preferred);
        candidates.sort((a, b) => distance(a) - distance(b));
      }
    }
    return candidates[0] || null;
  }
  return null;
}

async function handleSelectHero(payload) {
  const mem = await getSession(sessionKey(payload));
  if (payload.lastCombat) rememberCombat(mem, payload);
  const proj = projectRequest(payload, mem);
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  if (!candidates.length) return { wait: true, reason: '没有可选英雄' };
  const ranked = pickHeroV5(mem.brain, candidates.map(c => ({ cardId: c.cardId || '' })), proj.gameId, {
    availableRaces: proj.ctx.availableRaces,
    patchEvidence: { clientBuild: proj.clientBuild },
  });
  const best = ranked?.[0];
  const chosen = best ? (candidates[best.index] || candidates[0]) : candidates[0];
  return {
    actionIndex: chosen.actionIndex ?? 0,
    entityId: Number(chosen.entityId),
    cardId: chosen.cardId || '',
    reason: best?.reasons?.join('；') || 'Core v5 英雄评分最高',
  };
}

async function handleSelectChoice(payload) {
  const mem = await getSession(sessionKey(payload));
  if (payload.lastCombat) rememberCombat(mem, payload);
  const proj = projectRequest(payload, mem);
  const rawCandidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  if (!rawCandidates.length) return { wait: true, reason: '没有候选实体' };

  const isTimewarp = Boolean(payload.isTimewarp);
  const chronum = payload.chronum == null ? null : Number(payload.chronum);
  const minChoices = Math.max(0, Number(payload.minChoices ?? 1));
  const maxChoices = Math.max(minChoices, Number(payload.maxChoices ?? 1));

  const normalized = rawCandidates.map(c => {
    const ent = buildNormalizedEntity(c);
    ent.timewarpPrice = c.timewarpPrice == null ? null : Number(c.timewarpPrice);
    ent.actionIndex = c.actionIndex;
    return ent;
  });

  if (isTimewarp) {
    const skip = normalized.find(c => c.cardId === 'BG34_BlackMarket_Skip');
    const offers = normalized.filter(c => c !== skip);
    if (offers.some(c => !Number.isInteger(c.timewarpPrice) || c.timewarpPrice < 0)
      || (!Number.isInteger(chronum) && offers.some(c => c.timewarpPrice > 0))) {
      return { wait: true, reason: '等待时空扭曲商品价格和时光标记余额' };
    }
    // 未单列已消费标记时，累计标记可跨两次时空酒馆，当前资源只够支付本次余额。
    const player = proj.state.humanPlayer().tags;
    const balance = payload.view?.isTimewarpInProgress && player.RESOURCES != null && player.RESOURCES_USED != null
      && Number.isInteger(payload.view.gold) && player.BACON_ALT_TAVERN_COIN_USED == null && player[4444] == null
      ? Math.min(chronum ?? 0, payload.view.gold) : (chronum ?? 0);
    const affordable = offers.filter(c => c.timewarpPrice <= balance);
    if (!affordable.length) {
      if (skip) return { entityIds: [skip.id], reason: '当前时光标记不足，选择离开' };
      return { wait: true, reason: '等待可购买的时空扭曲选项' };
    }
    const picked = pickChoiceV5(mem.brain, affordable, proj.snap, proj.state, proj.ctx);
    const ranked = picked?.candidates || [];
    const best = ranked[0];
    if (best && (best.score > 0 || !skip)) {
      const target = affordable[best.index] || affordable[0];
      return { entityIds: [target.id], reason: best.reasons?.join('；') || '时空扭曲推荐购买' };
    }
    if (skip) return { entityIds: [skip.id], reason: '候选收益不足，保留时光标记离开' };
    return { entityIds: [affordable[0].id], reason: '选择首个可购买的时空扭曲选项' };
  }

  const picked = pickChoiceV5(mem.brain, normalized, proj.snap, proj.state, proj.ctx);
  const ranked = Array.isArray(picked?.candidates) ? picked.candidates : [];
  const chosenIds = [];
  for (const cand of ranked) {
    if (chosenIds.length >= maxChoices) break;
    const target = normalized[cand.index];
    if (!target || chosenIds.includes(target.id)) continue;
    if (minChoices === 0 && cand.score <= 0 && chosenIds.length === 0) break;
    chosenIds.push(target.id);
  }
  while (chosenIds.length < minChoices) {
    const next = normalized.find(c => !chosenIds.includes(c.id));
    if (!next) break;
    chosenIds.push(next.id);
  }
  return {
    entityIds: chosenIds,
    reason: picked?.reason || 'Core v5 选择评分最高',
  };
}

function rememberCombat(mem, payload) {
  const previous = payload.lastCombat ?? payload;
  const session = previous.session;
  if (previous.view?.phase !== 'COMBAT' || !session || session.sessionId !== payload.session?.sessionId
    || session.epoch !== payload.session.epoch || session.playerId !== payload.session.playerId
    || !(session.turn > 0 && session.turn <= payload.session.turn)) return null;
  const known = mem.opponentsByPlayerId.get(previous.view.opponentPlayerId);
  if (known && known.turn >= session.turn) return null;
  const observation = projectRequest(previous, mem).combatObservation;
  if (!observation) return null;
  const { opponentPlayerId, side } = observation;
  mem.opponentsByPlayerId.set(opponentPlayerId, { ...side, turn: session.turn });
  getCombatPool();
  return opponentPlayerId;
}

async function handleDecideTurn(payload) {
  const start = Date.now();
  const mem = await getSession(sessionKey(payload));
  if (payload.lastCombat) rememberCombat(mem, payload);
  const proj = projectRequest(payload, mem);
  if (proj.state.phase !== 'recruit') {
    return { wait: true, recruitComplete: false, reason: '等待酒馆招募阶段' };
  }
  updateTurnMemory(mem, proj);
  const audit = {
    engine: 'core-v5', clientBuild: proj.clientBuild,
    knownOpponents: mem.opponentsByPlayerId.size,
  };
  if (!proj.rawByKey.length) {
    return { wait: true, recruitComplete: true, reason: '当前没有可执行动作', audit };
  }

  proj.ctx.brain = mem.brain;
  // 招募模拟器首次装载不占用 Core 的候选搜索时间。
  require('./advisor-core/brain/sdk-end-turn').sdk(proj.ctx);
  const search = snap => nextRecruitActionV5(mem.brain, snap, proj.state, proj.legal, proj.ctx, mem.previousCombat);
  let planned = search(proj.snap);
  let plan = mem.brain.lastDecisionAudit?.turnPlan;
  if (!planned && plan?.timedOut) {
    // 搜索中断并不表示招募完成。只有尚未发出动作且本次请求还有预算时，才可继续计算一次。
    const elapsed = Date.now() - start;
    const remaining = proj.snap.recruitTimeAssumed ? Infinity : proj.snap.recruitRemainingMs - elapsed;
    const available = Math.min((payload.session?.budgetMs ?? 1200) - elapsed, remaining - 450);
    audit.searchStop = plan.searchStopReason;
    const searchBudget = plan.searchReport?.budgetMs;
    if (searchBudget > 0 && available >= searchBudget) {
      const snap = proj.snap.recruitTimeAssumed ? proj.snap : { ...proj.snap, recruitRemainingMs: remaining };
      planned = search(snap);
      plan = mem.brain.lastDecisionAudit?.turnPlan;
      audit.replanned = true;
    }
    if (!planned && plan?.timedOut) {
      return { wait: true, recruitComplete: false, reason: '招募计算超时，等待局面更新', audit };
    }
  }
  audit.route = mem.brain.routeCommitment?.name || null;
  if (plan?.combatRerank) {
    const ranking = plan.combatRerank;
    audit.rerank = ranking.skipped ?? ranking.comparisonStatus ?? 'evaluated';
    audit.evaluatedLines = ranking.evaluatedLines ?? ranking.lines?.length ?? 0;
  }
  const late = () => !proj.snap.recruitTimeAssumed && proj.snap.recruitRemainingMs - (Date.now() - start) < 450;
  const waitForTurn = () => ({ wait: true, recruitComplete: false, reason: '剩余时间不足以发起操作', audit });
  if (late()) return waitForTurn();

  const matched = matchPlannedActionToHost(planned, proj);
  if (planned?.kind === 'play' && planned.target != null) {
    const targetEntityIds = [planned.target, planned.additionalTarget].filter(id => id != null).map(Number);
    if (!planned.magneticExpected && !planned.magneticOnly && !planned.isMagneticAttach) {
      audit.play = {
        entityId: Number(planned.entityId), cardId: proj.state.entities.get(Number(planned.entityId))?.cardId,
        targetEntityIds, bound: !!matched,
      };
      if (!matched) {
        // 指向已失效时，不能让基础策略把同一张牌改投另一个目标。
        return { wait: true, recruitComplete: false, reason: '等待更新可用法术或战吼目标', audit };
      }
    }
  }
  if (planned && !matched) throw new Error('计划动作无法绑定当前宿主选项：' + planned.kind);
  if (matched && matched.kind !== 'MOVE_MINION') {
    return { actionIndex: matched.index, kind: matched.kind,
      reason: plan?.steps?.[0]?.reason || 'Core v5 决策: ' + planned.kind, audit };
  }

  if (proj.board.length >= 2 && mem.turnMoves < 6 && proj.rawByKey.some(a => a.kind === 'MOVE_MINION')) {
    const currentSig = boardSignature(proj.board);
    mem.visitedBoardOrders.add(currentSig);
    const currentIds = proj.board.map(e => e.id);
    const opponent = proj.snap.nextOpponentCombat;
    const elapsed = Date.now() - start;
    const budgetMs = Math.min(1500, (payload.session?.budgetMs ?? 1200) - elapsed - 150,
      proj.snap.recruitTimeAssumed ? Infinity : proj.snap.recruitRemainingMs - elapsed - 500);
    let step = null;
    let compared = false;
    let reason;
    if (opponent?.board?.length && budgetMs >= 400) {
      try {
        const pool = getCombatPool();
        const job = {
          gameId: proj.gameId, turn: proj.turn, opponentId: proj.nextOppId,
          opponentInfo: { seenTurn: opponent.turn },
          player: proj.meCombat, opponent, game: proj.snap.game, optimize: true,
          deadline: Date.now() + budgetMs,
        };
        const analysis = await analyzeAsync(job, getRuntime().cards, () => false, {
          pool, budgetMs, probeSims: 250, finalSims: 1200, baselineSims: 1200,
        });
        if (analysis?.current) {
          const quality = analysis.current.quality;
          audit.combat = { opponentId: proj.nextOppId, seenTurn: opponent.turn,
            iterations: quality.iterations, searched: analysis.searched, rankable: quality.rankable };
          compared = quality.rankable && analysis.searched > 0;
          const target = analysis.recommended?.board;
          if (compared && target && !mem.visitedBoardOrders.has(target.join(','))) {
            step = nextMoveTowards(proj.board, target, proj.rawByKey);
            audit.engine = 'firestone-positioning';
            reason = '按已观测对手阵容模拟比较站位';
          }
        }
      } catch (err) {
        logStderr('战斗模拟未完成：', err?.message || err);
      }
    }
    if (late()) return waitForTurn();
    if (!compared && matched) {
      const next = currentIds.slice();
      const [moved] = next.splice(next.indexOf(matched.entityId), 1);
      next.splice(matched.position, 0, moved);
      step = { action: matched, nextSignature: next.join(',') };
      reason = plan?.steps?.[0]?.reason || 'Core v5 站位';
    } else if (!compared) {
      const ordered = ruleOrder({
        board: proj.board, cards: getRuntime().cards, ctx: proj.ctx,
        route: mem.brain.routeCommitment?.routeId || null,
      });
      if (ordered?.length === proj.board.length && !mem.visitedBoardOrders.has(boardSignature(ordered))) {
        step = nextMoveTowards(proj.board, ordered.map(e => e.id), proj.rawByKey);
        audit.engine = 'rule-order';
        reason = '按体系顺序优化站位';
      }
    }
    if (step && !mem.visitedBoardOrders.has(step.nextSignature)) {
      mem.turnMoves++;
      return { actionIndex: step.action.index, kind: step.action.kind, reason, audit };
    }
  }
  return { wait: true, recruitComplete: true, reason: '本回合招募与站位已完成', audit };
}

async function handleRequest(req) {
  const method = req.method;
  switch (method) {
    case 'ping': {
      const rt = getRuntime();
      // 首次加载招募模拟器和本地统计不应占用第一步决策的请求时间。
      const { sdk } = require('./advisor-core/brain/sdk-end-turn');
      sdk(rt.identity);
      sdk();
      await statsReady;
      return {
        ok: true,
        engineVersion: rt.engine.version,
        refVersion: rt.engine.refVersion,
        clientBuild: rt.identity.clientBuild,
        workers: combatPool ? combatPool.size : 0,
      };
    }
    case 'observe_combat': {
      const opponentPlayerId = rememberCombat(await getSession(sessionKey(req)), req);
      return { ok: true, recorded: opponentPlayerId != null, opponentPlayerId };
    }
    case 'select_hero':
      return handleSelectHero(req);
    case 'select_choice':
      return handleSelectChoice(req);
    case 'decide_turn':
      return handleDecideTurn(req);
    case 'feedback': {
      const mem = sessions.get(sessionKey(req));
      if (mem && req.status && req.status !== 'CONFIRMED') {
        mem.rejectedKeys.add(JSON.stringify(req.action || {}));
      }
      return { ok: true };
    }
    case 'end_session': {
      sessions.delete(sessionKey(req));
      return { ok: true };
    }
    case 'shutdown':
      setImmediate(shutdown);
      return { ok: true };
    default:
      throw new Error(`Unknown method: ${method}`);
  }
}

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (combatPool) await combatPool.terminate();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch (err) {
    writeRawLine(JSON.stringify({ id: null, ok: false, error: `Invalid JSON: ${err.message}` }));
    return;
  }
  try {
    const result = await handleRequest(req);
    writeRawLine(JSON.stringify({ id: req.id ?? null, ok: true, result }));
  } catch (err) {
    logStderr(`RPC ${req.method} failed:`, err?.stack || err?.message || err);
    writeRawLine(JSON.stringify({ id: req.id ?? null, ok: false, error: err?.message || String(err) }));
  }
});
rl.on('close', shutdown);
