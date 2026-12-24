'use strict';

// Firestone 公开的酒馆统计（每小时更新）：英雄平均名次、卡牌各回合打出后的名次、饰品平均名次。
// Explicit maintenance can refresh the cache. Runtime reads user/bundled
// snapshots without requesting the provider, including on a new profile.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const https = require('https');
const { assessData, assessCardPool, hashFile } = require('../data/strategy-manifest');

const BASE = 'https://static.zerotoheroes.com/api/bgs';
const SOURCES = {
  heroes: `${BASE}/hero-stats/mmr-100/last-patch/overview-from-hourly.gz.json`,
  cards: `${BASE}/card-stats/mmr-100/last-patch/overview-from-hourly.gz.json`,
  trinkets: `${BASE}/trinket-stats/last-patch/overview-from-hourly.gz.json`,
};
const MAX_AGE_MS = 12 * 3600 * 1000;

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'accept-encoding': 'gzip' }, timeout: 30000 }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try {
          let buf = Buffer.concat(chunks);
          if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
          resolve(JSON.parse(buf.toString('utf8')));
        } catch (e) { reject(e); }
      });
    }).on('error', reject).on('timeout', function () { this.destroy(new Error('超时')); });
  });
}

function validStats(name, data) {
  const key = { heroes: 'heroStats', cards: 'cardStats', trinkets: 'trinketStats' }[name];
  const id = { heroes: 'heroCardId', cards: 'cardId', trinkets: 'trinketCardId' }[name];
  return !!data && Array.isArray(data[key]) && data[key].every(row => row && typeof row[id] === 'string' && row[id].length > 0);
}

async function cached(name, cacheDir, options = {}) {
  const file = path.join(cacheDir, `stats-${name}.json`);
  const now = options.now ?? Date.now();
  let stale = null, fetchedAt = null, cachedAt = null, cacheSource = null;
  for (const root of [cacheDir, options.fallbackCacheDir].filter(Boolean)) {
    const candidate = path.join(root, `stats-${name}.json`);
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (!validStats(name, parsed)) continue;
      stale = parsed; cachedAt = fs.statSync(candidate).mtime.toISOString();
      cacheSource = root === cacheDir ? 'user-cache' : 'bundled';
      try {
        const receipt = JSON.parse(fs.readFileSync(`${candidate}.receipt.json`, 'utf8'));
        if (receipt.sha256 === hashFile(candidate)) {
          fetchedAt = receipt.fetchedAt || null;
          cachedAt = receipt.cachedAt || cachedAt;
        }
      } catch (_) { /* legacy mtime is not fetch evidence */ }
      break;
    } catch (_) { /* try the shipped snapshot */ }
  }
  if (options.cacheOnly) return { data: stale, fetchedAt, cachedAt, cacheSource,
    fetchError: stale ? null : 'local-reference-cache-unavailable' };
  const age = Number(now) - Date.parse(fetchedAt || cachedAt);
  if (stale && !options.forceRefresh && age >= 0 && age < MAX_AGE_MS) return { data: stale, fetchedAt, cachedAt };
  try {
    const data = await (options.fetchJson || fetchJson)(SOURCES[name]);
    if (!validStats(name, data)) throw new Error(`Invalid stats schema: ${name}`);
    fs.mkdirSync(cacheDir, { recursive: true });
    const temp = `${file}.candidate-${process.pid}`;
    try { fs.writeFileSync(temp, JSON.stringify(data)); fs.renameSync(temp, file); }
    finally { fs.rmSync(temp, { force: true }); }
    fetchedAt = new Date(now).toISOString();
    const receipt = `${file}.receipt.json`, receiptTemp = `${receipt}.tmp-${process.pid}`;
    try {
      fs.writeFileSync(receiptTemp, JSON.stringify({ fetchedAt, sha256: hashFile(file) })); fs.renameSync(receiptTemp, receipt);
    } finally { fs.rmSync(receiptTemp, { force: true }); }
    return { data, fetchedAt, cachedAt: fs.statSync(file).mtime.toISOString() };
  } catch (e) {
    return { data: stale, fetchedAt, cachedAt, fetchError: e.message };
  }
}

// 皮肤英雄和原英雄共用统计：TB_BaconShop_HERO_49_SKIN_A -> TB_BaconShop_HERO_49
const baseHero = id => String(id || '').replace(/_SKIN_[A-Z0-9]+$/i, '');
// 金色随从：BG21_010_G / TB_BaconUps_xxx 用普通版的统计（金色版单独的样本很少）
const baseCard = id => String(id || '').replace(/_G$/, '');

class Stats {
  constructor({ heroes = null, cards = null, trinkets = null, metadata = {}, context = {} } = {}) {
    this.metadata = metadata;
    this.context = { ...context };
    this.heroes = new Map();
    for (const h of (heroes && heroes.heroStats) || []) this.heroes.set(h.heroCardId, h);
    this.cards = new Map();
    for (const c of (cards && cards.cardStats) || []) this.cards.set(c.cardId, c);
    this.trinkets = new Map();
    for (const t of (trinkets && trinkets.trinketStats) || []) this.trinkets.set(t.trinketCardId, t);
  }

  get loaded() { return this.cards.size > 0; }

  assess(kind, sampleSize, context = {}) {
    return assessData({ ...this.metadata[kind], sampleSize }, { ...this.context, ...context });
  }

  setContext(context) { this.context = { ...context }; }

  // 英雄：保守估计名次（均值 + 不确定度），越小越好
  heroPlacement(heroCardId) {
    const h = this.heroes.get(heroCardId) || this.heroes.get(baseHero(heroCardId));
    if (!h) return null;
    const raw = h.conservativePositionEstimate ?? h.averagePosition;
    const assessment = this.assess('heroes', h.dataPoints);
    return Number.isFinite(raw) && assessment.weight > 0 ? 4.5 + (raw - 4.5) * assessment.weight : null;
  }

  heroDetails(heroCardId) {
    const h = this.heroes.get(heroCardId) || this.heroes.get(baseHero(heroCardId));
    return h ? {
      averagePosition: Number.isFinite(h.averagePosition) ? h.averagePosition : null,
      conservativePositionEstimate: Number.isFinite(h.conservativePositionEstimate) ? h.conservativePositionEstimate : null,
      dataPoints: Number.isFinite(h.dataPoints) ? h.dataPoints : null,
      assessment: this.assess('heroes', h.dataPoints),
      metadata: this.metadata.heroes || null,
    } : null;
  }

  // 卡牌：这一回合打出这张牌的人，平均名次比没打出的人好多少（正数 = 好）
  cardImpact(cardId, round) {
    const c = this.cards.get(cardId) || this.cards.get(baseCard(cardId));
    if (!c) return null;
    if (assessCardPool(cardId, this.context).status === 'incompatible') return null;
    const t = (c.turnStats || []).find(x => x.turn === round);
    const reliableImpact = sample => {
      if (!sample || !Number.isFinite(sample.totalPlayed) || sample.totalPlayed < 300
        || !Number.isFinite(sample.averagePlacement)
        || !Number.isFinite(sample.averagePlacementOther)) return null;
      // A turn-specific comparison group can be tiny even when many players
      // played the card. Avoid turning missing/weak comparison data into a
      // large negative impact; fall back to the all-turn aggregate instead.
      if (!Number.isFinite(sample.totalOther) || sample.totalOther < 300) return null;
      const quality = this.assess('cards', Math.min(sample.totalPlayed, sample.totalOther));
      return quality.weight > 0 ? (sample.averagePlacementOther - sample.averagePlacement) * quality.weight : null;
    };
    return reliableImpact(t) ?? reliableImpact(c);
  }

  trinketPlacement(cardId) {
    const t = this.trinkets.get(cardId);
    if (!t || !Number.isFinite(t.dataPoints) || t.dataPoints < 200 || !Number.isFinite(t.averagePlacement)) return null;
    const quality = this.assess('trinkets', t.dataPoints);
    return quality.weight > 0 ? 4.5 + (t.averagePlacement - 4.5) * quality.weight : null;
  }
}

async function loadStats(cacheDir, options = {}) {
  const names = Object.keys(SOURCES);
  const caches = await Promise.all(names.map(n => cached(n, cacheDir, options)));
  const datasets = Object.fromEntries(names.map((name, i) => [name, caches[i].data]));
  const metadata = {};
  for (const [i, name] of names.entries()) {
    const data = datasets[name];
    const { cachedAt, fetchedAt, fetchError, cacheSource } = caches[i];
    metadata[name] = {
      provider: 'Firestone via Zero to Heroes',
      source: SOURCES[name],
      cachedAt,
      fetchedAt,
      fetchError: fetchError || null,
      ...(options.cacheOnly ? { cacheOnly: true, cacheSource } : {}),
      providerUpdatedAt: data && data.lastUpdateDate || null,
      sampleSize: data && Number.isFinite(data.dataPoints) ? data.dataPoints : null,
      timePeriod: data && data.timePeriod || null,
      // Legacy transport freshness field; semantic trust is assessment below.
      stale: !cachedAt || (options.now ?? Date.now()) - Date.parse(cachedAt) > MAX_AGE_MS,
      patch: data && typeof data.patch === 'string' ? data.patch : null,
      mode: data && typeof data.mode === 'string' ? data.mode : null,
    };
    metadata[name].assessment = assessData(metadata[name], { ...options.context, now: options.now ?? options.context?.now });
  }
  return new Stats({ ...datasets, metadata, context: { ...options.context, now: options.now ?? options.context?.now } });
}

module.exports = { loadStats, Stats, baseHero, baseCard, assessData, assessCardPool };
