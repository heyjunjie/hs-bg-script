'use strict';

const fs = require('fs');
const path = require('path');
const { sha256Hex, sha256FileOrNull } = require('../shared/hash');

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
function digest(value) { return sha256Hex(value); }
function hashFile(file) { return sha256FileOrNull(file); }
function hashPaths(root, paths) {
  const entries = [];
  function walk(file) {
    if (!fs.existsSync(file)) return;
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error(`Cannot fingerprint symlink: ${file}`);
    if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) walk(path.join(file, name));
    else entries.push([path.relative(root, file).replace(/\\/g, '/'), hashFile(file)]);
  }
  for (const relative of paths) walk(path.resolve(root, relative));
  const files = Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
  return { sha256: entries.length ? digest(JSON.stringify(files)) : null, files };
}
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
}
function freezeVersionSet(value) { return deepFreeze(JSON.parse(JSON.stringify(value || {}))); }
function compactVersionSet(value) {
  const compact = JSON.parse(JSON.stringify(value || {}));
  for (const key of ['package', 'strategy', 'effects', 'cards', 'simulator', 'calibration']) if (compact[key]) delete compact[key].files;
  return compact;
}
function versionSetHash(value) { return digest(JSON.stringify(canonical(compactVersionSet(value)))); }

function createVersionSet({ root, strategyVersion = null, effectsVersion = null, cardsFile = null,
  cardsMetadata = {}, calibrationFile = null, calibrationProfileId = null, engine = null, simulatorDir = null } = {}) {
  root = path.resolve(root || path.join(__dirname, '../..'));
  let simDir = simulatorDir || (engine && engine.baseDir && path.join(engine.baseDir, 'node_modules'));
  if (!simDir && engine) {
    try { simDir = path.dirname(require.resolve('@firestone-hs/simulate-bgs-battle/package.json', { paths: [root] })); } catch (_) { /* unavailable */ }
  }
  const simulator = simDir ? hashPaths(simDir, ['.']) : { sha256: null, files: {} };
  // Rules belong to the simulator combination, including bundled sibling dependencies.
  if (simDir && !simulatorDir && !(engine && engine.baseDir)) {
    try {
      const refDir = path.dirname(require.resolve('@firestone-hs/reference-data/package.json', { paths: [simDir] }));
      const ref = hashPaths(refDir, ['.']);
      simulator.refSha256 = ref.sha256;
      simulator.sha256 = versionSetHash({ simulator: simulator.sha256, reference: ref.sha256 });
    } catch (_) { simulator.refSha256 = null; }
  }
  return {
    schemaVersion: 2,
    experiment: require('../config/experiment-profile').experimentProfile(),
    package: hashPaths(root, ['src', 'renderer', 'package.json']),
    strategy: { version: strategyVersion, ...hashPaths(root, ['src/brain', 'src/auto', 'src/core-v5', 'src/config', 'src/strategy-v4',
      'src/diagnostics','src/actions.js','src/session.js','src/hs-logs.js','src/bg-state.js','src/power-parser.js']) },
    effects: { version: effectsVersion || strategyVersion, ...hashPaths(root, ['src/data']) },
    cards: { patch: cardsMetadata.patch || null, sha256: hashFile(cardsFile), providerUpdatedAt: cardsMetadata.providerUpdatedAt || null },
    simulator: { version: engine && engine.version || null, refVersion: engine && engine.refVersion || null, ...simulator },
    calibration: { profileId: calibrationProfileId, sha256: hashFile(calibrationFile) },
  };
}

function assessData(meta = {}, context = {}) {
  const reasons = []; let weight = 1; let unknown = false; let stale = false; let incompatible = false;
  const now = context.now == null ? Date.now() : new Date(context.now).getTime();
  for (const field of ['patch', 'mode']) {
    if (!meta[field] || !context[field]) { unknown = true; weight = Math.min(weight, 0.25); reasons.push(`${field}-unknown`); }
    else if (meta[field] !== context[field]) { incompatible = true; reasons.push(`${field}-mismatch`); }
  }
  const updated = meta.providerUpdatedAt == null ? NaN : new Date(meta.providerUpdatedAt).getTime();
  if (!Number.isFinite(updated) || !Number.isFinite(now)) { unknown = true; weight = Math.min(weight, 0.25); reasons.push('provider-time-unknown'); }
  else if (updated > now + 300000) { incompatible = true; reasons.push('provider-time-future'); }
  else if (now - updated > (context.maxAgeMs ?? 12 * 3600 * 1000)) { stale = true; weight = Math.min(weight, 0.1); reasons.push('provider-time-stale'); }
  const sample = meta.sampleSize;
  if (!Number.isFinite(sample) || sample < 0) { unknown = true; weight = Math.min(weight, 0.25); reasons.push('sample-size-unknown'); }
  else { weight *= Math.min(1, sample / (context.minSamples || 1000)); if (sample < (context.minSamples || 1000)) reasons.push('small-sample'); }
  return { status: incompatible ? 'incompatible' : stale ? 'stale' : unknown ? 'unknown' : 'current', weight: incompatible ? 0 : weight, reasons };
}

function assessCardPool(cardId, context = {}) {
  const contains = (values, id) => values instanceof Set ? values.has(id) : Array.isArray(values) && values.includes(id);
  if (contains(context.removedCardIds, cardId)) return { status: 'incompatible', weight: 0, reasons: ['card-removed'] };
  if (contains(context.activeCardIds, cardId)) return { status: 'current', weight: 1, reasons: [] };
  if (context.poolComplete === true && context.activeCardIds) return { status: 'incompatible', weight: 0, reasons: ['outside-current-pool'] };
  return { status: 'unknown', weight: 0.25, reasons: ['card-pool-unknown'] };
}

module.exports = { createVersionSet, freezeVersionSet, compactVersionSet, versionSetHash, hashPaths, hashFile, deepFreeze, assessData, assessCardPool };
