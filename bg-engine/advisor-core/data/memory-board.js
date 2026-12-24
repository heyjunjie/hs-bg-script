'use strict';
/**
 * 内存局面补齐（只读消费端）。
 * 玩家全局计数复用同一帧绑定；空 cardId 的玩家实体按原始类型与玩家身份归属。
 *
 * 为什么需要
 * ----------
 * Power.log 里有些数值根本不出现：随从受伤后如果不再广播 TAG_CHANGE，日志里就没有
 * 新的 HEALTH，于是 `unknown-current-combat-input:<side>:<entityId>:health` 会让
 * 整场战斗模拟直接失败。客户端内存里这个值是实时可读的（tools/mem-probe）。
 *
 * 设计原则
 * --------
 * 1. **只补空，不覆盖**：日志给出的权威值永远优先。
 * 2. **fail-open**：文件不存在 / 过期 / JSON 坏 / 没 electron 环境，一律当作"没有"。
 * 3. **不虚构**：只返回有限数值；读不到就是 undefined。
 * 4. **按采集时刻判新鲜度**：只用生产者写出的 `capturedAt`（缺失时退回文件 mtime）判断，
 *    绝不用"本次读到的时间"。缓存命中同样要重新判 TTL——这正是一次真实事故：
 *    旧实现先把 checkedAt 设成 now，再在 same-mtime 分支用 `now - checkedAt < TTL`，
 *    结果恒为 0，源停更后缓存永久有效（实测停写 5 秒仍返回 91/44）。
 * 5. **身份必须核验**：只按 entityId 匹配会把别的对局/别的区域的同号实体补进来
 *    （实测 73 号实体把另一局 BG20_GEM/PLAY 的 44 生命补到本局 HAND 实体上）。
 *    调用方必须给出 cardId / zone 上下文；比对不通过就拒绝，比对不成就标边界。
 * 6. **不伪造同局证明**：生产者不输出 log gameId。v2的进程代次、读取器代次及客户端
 *    UUID须经消费侧Session CREATE_GAME与当前多个实体独立映射；boardIdentity不是证明。
 */
const fs = require('node:fs');
const path = require('node:path');

const FILE_NAME = 'board-mem.json';
const TTL_MS = 3000;
const FUTURE_TOLERANCE_MS = 1000;
const STAT_INTERVAL_MS = 250;

/**
 * 区域枚举适配：生产 payload 的 `zone` 是客户端整数（tools/mem-probe/bgmem.py
 * 直接读 `m_realTimeZone`），而日志侧的 `tags.ZONE` 是名字字符串（power-parser
 * 只认 'PLAY'/'HAND'…）。消费端绝不能拿 `String(1) !== 'PLAY'` 去比——那会把
 * 真实生产数据全判成错身份。
 *
 * 数值表来源：仓库内已绑定的探针枚举 tools/mem-probe/dump_board.py::ZONE_NAME
 * （0 INVALID / 1 PLAY / 2 DECK / 3 HAND / 4 GRAVEYARD / 5 REMOVED / 6 SETASIDE /
 * 7 SECRET），名字侧对齐日志标签（5 在日志里叫 REMOVEDFROMGAME）。
 * 表里没有的整数一律视为**未知**，不猜名字、不放行。
 */
const ZONE_BY_ID = Object.freeze({
  0: 'INVALID', 1: 'PLAY', 2: 'DECK', 3: 'HAND', 4: 'GRAVEYARD',
  5: 'REMOVEDFROMGAME', 6: 'SETASIDE', 7: 'SECRET',
});
const ZONE_NAMES = new Set(['INVALID', 'PLAY', 'DECK', 'HAND', 'GRAVEYARD',
  'REMOVEDFROMGAME', 'SETASIDE', 'SECRET']);
/** @returns {{name:string|null, basis:'client-enum'|'name'|null, raw:*}} */
function normalizeZone(value) {
  if (typeof value === 'number' && Number.isInteger(value)) {
    const name = ZONE_BY_ID[value];
    return { name: name || null, basis: name ? 'client-enum' : null, raw: value };
  }
  if (typeof value === 'string' && value.trim()) {
    const upper = value.trim().toUpperCase();
    const alias = upper === 'REMOVED' ? 'REMOVEDFROMGAME' : upper;
    return ZONE_NAMES.has(alias)
      ? { name: alias, basis: 'name', raw: value }
      : { name: null, basis: null, raw: value };
  }
  return { name: null, basis: null, raw: value };
}

let cache = { checkedAt: 0, file: null, mtimeMs: -1, capturedAt: null, basis: null, map: null, payload: null, reason: 'empty' };
let configuredFile = null;

// 实战局面由 Hearthstone-Script 提供。只有显式指定文件的离线调用才读取补充快照。
function configureMemoryBoardFile({userData,override}={}) {
  const file=override||path.join(userData,FILE_NAME);
  if(!path.isAbsolute(file))throw new Error('memory-board-path-must-be-absolute');
  configuredFile = path.resolve(file);
  resetCache();
  return configuredFile;
}

function pickFile() {
  if (!configuredFile) return null;
  try {
    const stat = fs.statSync(configuredFile);
    return stat.isFile() ? { file: configuredFile, stat } : null;
  } catch (_) {
    return null;
  }
}

/** 采集时刻（毫秒）。优先 payload.capturedAt（生产者写出的读取时刻，秒），
 *  其次 payload.at（旧格式兼容），最后退回文件 mtime。 */
function resolveCapturedAt(payload, mtimeMs) {
  const candidates = [
    ['payload-captured-at', Number(payload?.capturedAt) * 1000],
    ['payload-at', Number(payload?.at) * 1000],
    ['file-mtime', mtimeMs],
  ];
  for (const [basis, value] of candidates) {
    if (Number.isFinite(value) && value > 0) return { capturedAt: value, basis };
  }
  return { capturedAt: null, basis: 'unknown' };
}

/** 返回 {fresh, reason}。future 时间戳一律不可信。 */
function evaluateFreshness(capturedAt, now) {
  if (!Number.isFinite(capturedAt)) return { fresh: false, reason: 'no-captured-at' };
  if (capturedAt - now > FUTURE_TOLERANCE_MS) return { fresh: false, reason: 'future-timestamp' };
  if (now - capturedAt > TTL_MS) return { fresh: false, reason: 'expired' };
  return { fresh: true, reason: 'fresh' };
}

function readPayload(file, stat) {
  try {
    const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!payload || !Array.isArray(payload.entities)) return { ok: false, reason: 'bad-payload' };
    const { capturedAt, basis } = resolveCapturedAt(payload, stat.mtimeMs);
    const map = new Map();
    for (const row of payload.entities) {
      if (Number.isInteger(row.entityId)) map.set(row.entityId, row);
    }
    return { ok: true, payload, capturedAt, basis, map };
  } catch (_) {
    return { ok: false, reason: 'unreadable-or-invalid-json' };
  }
}

function loadMap() {
  const now = Date.now();
  const throttled = now - cache.checkedAt < STAT_INTERVAL_MS;
  if (throttled) {
    // 缓存命中也要重新判 TTL：不能因为"刚检查过"就把过期观测当新鲜。
    const { fresh, reason } = evaluateFreshness(cache.capturedAt, now);
    return fresh ? cache.map : null;
  }
  cache.checkedAt = now;

  const picked = pickFile();
  if (!picked) {
    cache = { checkedAt: now, file: null, mtimeMs: -1, capturedAt: null, basis: null, map: null, payload: null, reason: 'missing' };
    return null;
  }
  const same = picked.file === cache.file && picked.stat.mtimeMs === cache.mtimeMs;
  if (!same) {
    const read = readPayload(picked.file, picked.stat);
    cache = read.ok
      ? { checkedAt: now, file: picked.file, mtimeMs: picked.stat.mtimeMs, capturedAt: read.capturedAt, basis: read.basis, map: read.map, payload: read.payload, reason: 'loaded' }
      : { checkedAt: now, file: picked.file, mtimeMs: picked.stat.mtimeMs, capturedAt: read.capturedAt ?? null, basis: null, map: null, payload: null, reason: read.reason };
  }
  const { fresh, reason } = evaluateFreshness(cache.capturedAt, now);
  if (!fresh) { cache.reason = reason; return null; }
  return cache.map;
}

const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * 核验 payload 行与调用方上下文是否指向同一个实体。
 *
 * 严格口径（监督复核后收紧）：
 *  - `cardId` 与 `zone` **必须都存在且相等**；只比成一个不算核验通过。
 *  - 若 payload 实际带 `controller`，调用方必须给出且相等，否则拒绝。
 *  - v2的局面级字段必须走独立epoch映射；未映射仍记unverified。同 id/card/zone
 *    不能单独证明同局，调用方必须原样传播边界。
 *  - 绝不把日志 gameId 回填进 payload 冒充同局证明。
 */
function verifyIdentity(row, ctx, payload) {
  const verified = [];
  const unverified = [];
  const mismatched = [];
  const compare = (field, fromPayload, fromCtx, { requireBoth = false } = {}) => {
    const payloadHas = fromPayload != null;
    const ctxHas = fromCtx != null;
    if (!payloadHas && !ctxHas) { unverified.push(`${field}-absent-both-sides`); return; }
    if (!payloadHas || !ctxHas) {
      if (requireBoth) { unverified.push(`${field}-unverified`); return; }
      unverified.push(`${field}-unverified`);
      return;
    }
    if (String(fromPayload) !== String(fromCtx)) mismatched.push(field);
    else verified.push(field);
  };
  compare('cardId', row.cardId == null || String(row.cardId).trim() === '' ? null : row.cardId,
    ctx.cardId, { requireBoth: true });
  // zone 必须先做枚举适配再比：生产侧整数 1/3，日志侧名字 PLAY/HAND。
  const rowZone = normalizeZone(row.zone);
  const ctxZone = normalizeZone(ctx.zone);
  if (rowZone.raw == null && ctxZone.raw == null) unverified.push('zone-absent-both-sides');
  else if (rowZone.name == null || ctxZone.name == null) mismatched.push('zone-unrecognized');
  else if (rowZone.name !== ctxZone.name) mismatched.push('zone');
  else verified.push('zone');
  if (row.controller != null) {
    // payload 带出 controller 而调用方没给 → 无法核验，必须拒绝（不能只是记 boundary 就放行）。
    if (ctx.controller == null) mismatched.push('controller-missing-in-context');
    else compare('controller', row.controller, ctx.controller, { requireBoth: true });
  } else unverified.push('controller-not-in-memory-payload');
  let mapped=null;
  if(payload.schemaVersion===2){
    mapped=require('./memory-game-binding').resolveBinding(payload,ctx.memoryContext);
    for(const field of ['gameId','turn','phase','localPlayerId']){
      if(mapped.complete&&ctx[field]===ctx.memoryContext?.[field])verified.push(field);
      else unverified.push(field+'-unverified');
    }
  } else {
    // Legacy explicit fields are retained for historical synthetic interfaces.
    // Real schema2 data always uses independent mapping, even if someone adds
    // copied log fields to the JSON; those cannot bypass its proof boundary.
    compare('gameId', payload?.gameId, ctx.gameId);
    compare('turn', payload?.turn, ctx.turn);
    compare('phase', payload?.phase, ctx.phase);
    if (ctx.localPlayerId != null || payload?.localPlayerId != null) {
      compare('localPlayerId', payload?.localPlayerId, ctx.localPlayerId);
    } else unverified.push('localPlayerId-absent-both-sides');
  }
  const ok = mismatched.length === 0
    && verified.includes('cardId') && verified.includes('zone');
  // binding.complete 不能忽略尚未核验的 controller/localPlayer：
  // 两者任一未核验都不是"完整局面绑定"。
  const bindingFields = ['gameId', 'turn', 'phase', 'controller', 'localPlayerId'];
  const bindingUnverified = bindingFields.filter(f => !verified.includes(f));
  return {
    ok,
    verified,
    unverified,
    mismatched,
    // 审计用：payload 的区域值是客户端整数还是名字，以及原始值。
    zoneBasis: rowZone.basis,
    zoneRaw: rowZone.raw ?? null,
    zone: rowZone.name,
    binding: {
      ...(mapped||{}),
      complete: bindingUnverified.length === 0,
      verified: bindingFields.filter(f => verified.includes(f)),
      unverified: bindingUnverified.map(f => `${f}-unverified`),
      note: mapped?'独立客户端epoch经真实Session CREATE_GAME及当前多实体映射；回执还需完整动作后采样窗':'旧格式缺局面级字段时不得声称同局',
    },
  };
}

/**
 * 取某个实体的内存观测（带上下文核验）。
 * @param {{entityId:number, cardId?:string, zone?:string, controller?:number}} ctx
 * @returns {{stats:object, capturedAt:number, basis:string, identity:object, fingerprint:string|null}|null}
 */
function observation(ctx) {
  const entityId = ctx?.entityId;
  if (!Number.isInteger(entityId)) return null;
  const map = loadMap();
  const row = map && map.get(entityId);
  if (!row) return null;
  const identity = verifyIdentity(row, ctx || {}, cache.payload || {});
  if (!identity.ok) return null;
  const stats = {};
  const attack = finite(row.atk);
  const health = finite(row.health);
  const damage = finite(row.damage);
  const armor = finite(row.armor);
  if (attack != null) stats.attack = attack;
  if (health != null) stats.health = health;
  if (damage != null) stats.damage = damage;
  if (armor != null) stats.armor = armor;
  if (typeof row.dormant === 'boolean') stats.dormant = row.dormant;
  if(typeof row.dormant==='boolean')stats.dormantState=row.dormant?1:0;
  if(typeof row.poisonous==='boolean')stats.poisonous=row.poisonous?1:0;
  if(typeof row.venomous==='boolean')stats.venomous=row.venomous?1:0;
  if(Number.isSafeInteger(row.cost)&&row.cost>=0)stats.cost=row.cost;
  for(const [key,field]of Object.entries(require('./current-visible-state').MEMORY_NUMBER_FIELDS)){
    if(key==='COST')continue;
    const value=row.entityCounters?.[require('@firestone-hs/reference-data').GameTag[key]];
    if(Number.isSafeInteger(value)&&value>=0)stats[field]=value;
  }
  if(Array.isArray(row.scriptSlots)&&row.scriptSlots.length===6)
    stats.scriptSlots=row.scriptSlots.map(v=>Number.isSafeInteger(v)&&v>=0?v:null);
  if (!Object.keys(stats).length) return null;
  return {
    stats,
    schemaVersion:cache.payload?.schemaVersion??null,
    capturedAt: cache.capturedAt,
    basis: cache.basis,
    fingerprint: cache.payload?.fingerprint ?? null,
    boardIdentity: cache.payload?.identity ?? null,
    // 健康轴语义已确认（离线静态 IL：Entity::OnRealTimeTagChanged tag45→SetRealTimeHealth，
    // GetRealTimeRemainingHP = m_realTimeHealth + m_realTimeArmor - m_realTimeDamage）：
    // payload.health 是 **HEALTH（最大生命）**，damage 单独给出，当前生命 = health - damage。
    // 语义已确认不等于身份已绑定：只有独立映射通过，调用方才可补可执行字段。
    healthSemantics: 'max-health',
    // 完整身份结论（含未核验字段与 binding.complete），调用方必须原样传播。
    identity,
  };
}

/**
 * 数值补齐接口。
 *
 * 只有**完整局面绑定**（`binding.complete === true`）才返回数值：语义正确不等于身份正确，
 * 未经Session独立映射的payload可能来自"另一局的同号同卡"。
 * 这里统一口径，不让DORMANT之类的旁路拿到未绑定数值；
 * 诊断用途请直接用 `observation()`（它会把 identity/binding 一起带出来）。
 */
function supplement(entityId, ctx) {
  if (!ctx) return null;
  const observed = observation({ ...ctx, entityId });
  if (!observed || observed.identity?.binding?.complete !== true) return null;
  return observed.stats;
}

/** 当前是否有一份新鲜的内存局面（供诊断/状态栏使用）。 */
function freshness() {
  const map = loadMap();
  return {
    available: !!map,
    entities: map ? map.size : 0,
    capturedAt: cache.capturedAt,
    basis: cache.basis,
    reason: map ? 'fresh' : cache.reason,
    fingerprint: cache.payload?.fingerprint ?? null,
  };
}

function resetCache() {
  cache = { checkedAt: 0, file: null, mtimeMs: -1, capturedAt: null, basis: null, map: null, payload: null, reason: 'empty' };
}

// Other HearthMirror observations share the existing Session/epoch authority;
// they do not establish their own log-to-client identity mapper.
function boundFrame(memoryContext) {
  if (!memoryContext || !loadMap() || cache.payload?.schemaVersion !== 2) return null;
  const binding = require('./memory-game-binding').resolveBinding(cache.payload, memoryContext);
  return binding.complete ? {source:cache.payload.source,binding,
    proofObservedAt:memoryContext.proof.observedAt} : null;
}

// Player entities have no card ID. Reuse the complete frame/Session binding,
// then bind their actual raw type and player identity instead of a card row.
function playerCounters({entityId,playerId,memoryContext}={}){
 const frame=boundFrame(memoryContext);if(!frame)return null;
 const row=cache.map.get(entityId),global=row?.playerGlobal,owner=global?.playerId??row?.controller;
 if(global?.cardType!==3||owner!==playerId||row.controller!=null&&row.controller!==playerId)return null;
 return {tags:global.tags??{},capturedAt:cache.capturedAt,source:frame.source,binding:frame.binding,
  basis:'current-player-tags-from-bound-memory-frame'};
}

/**
 * 读取经 Session 独立绑定验证的客户端 TurnTimer 剩余时间（无截图 / 无 OCR）。
 * 同局同回合且在招募阶段有效，过期或跨局/跨回合一律返回 null。
 */
let lastActiveRopeTurn = null;
const ropeTurnKey = ctx => (ctx?.gameId && Number.isInteger(ctx?.turn)) ? `${ctx.gameId}:${ctx.turn}` : null;
function resetTurnTimerState() { lastActiveRopeTurn = null; }
// 实时内存已绑定、但本回合尚未出现过 15 秒烧绳：上一回合残留的 TIMEOUT 状态不代表本回合耗尽。
function isRopePendingInMemory(memoryContext, { now = Date.now() } = {}) {
  if (!memoryContext || memoryContext.phase !== 'recruit') return false;
  if (!boundFrame(memoryContext) || !cache.payload) return false;
  if (!evaluateFreshness(cache.capturedAt, now).fresh) return false;
  const tt = cache.payload.turnTimer;
  if (!tt || typeof tt !== 'object' || tt.waitingForTurnStart === true || tt.state === 2) return false;
  const key = ropeTurnKey(memoryContext);
  return !(key && lastActiveRopeTurn === key);
}
function readTurnTimer(memoryContext, { now = Date.now(), safetyMarginMs = 2500 } = {}) {
  if (!memoryContext || memoryContext.phase !== 'recruit') return null;
  const frame = boundFrame(memoryContext);
  if (!frame || !cache.payload) return null;
  const fresh = evaluateFreshness(cache.capturedAt, now);
  if (!fresh.fresh) return null;
  const tt = cache.payload.turnTimer;
  if (!tt || typeof tt !== 'object' || tt.friendlySide !== true || tt.waitingForTurnStart === true) return null;
  const turnKey = ropeTurnKey(memoryContext);
  if (tt.state === 3) {
    if (!(turnKey && lastActiveRopeTurn === turnKey)) return null;
    return {
      remainingMs: 0,
      seconds: 0,
      at: cache.capturedAt,
      source: 'memory-turn-timer',
      confidence: 'memory',
      exhausted: true,
    };
  }
  if (tt.state === 2) {
    const sec = tt.lastTickSeconds;
    if (!Number.isInteger(sec) || sec < 0 || sec > 180) return null;
    if (typeof tt.countdownText === 'string' && tt.countdownText.trim()) {
      const m = tt.countdownText.trim().match(/^(\d+)\s*秒?$/);
      if (m && Math.abs(Number(m[1]) - sec) > 1) return null;
    }
    if (sec >= 1 && turnKey) lastActiveRopeTurn = turnKey;
    if (sec === 0 && !(turnKey && lastActiveRopeTurn === turnKey)) return null;
    const ageMs = Math.max(0, now - cache.capturedAt);
    const remainingMs = sec === 0 ? 0 : Math.max(0, sec * 1000 - safetyMarginMs - ageMs);
    return {
      remainingMs,
      seconds: sec,
      at: cache.capturedAt,
      source: 'memory-turn-timer',
      confidence: 'memory',
      ...(remainingMs === 0 ? { exhausted: true } : {}),
    };
  }
  return null;
}

module.exports = { observation, supplement, freshness, resetCache, configureMemoryBoardFile, boundFrame, playerCounters, readTurnTimer, isRopePendingInMemory, resetTurnTimerState, TTL_MS, FUTURE_TOLERANCE_MS };
