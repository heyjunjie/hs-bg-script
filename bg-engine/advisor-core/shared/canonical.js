'use strict';

const { sha256Hex } = require('./hash');

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonicalize(value[k])]));
  }
  return value;
}

function fingerprint(value) {
  return sha256Hex(JSON.stringify(canonicalize(value)));
}

function isHash(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function graphKey(args) {
  const seen = new Map();
  const visit = v => {
    if (v === null) return ['null'];
    if (typeof v !== 'object') return [typeof v, String(v)];
    if (seen.has(v)) return ['ref', seen.get(v)];
    const id = seen.size;
    seen.set(v, id);
    if (v instanceof Map) return ['map', id, [...v].map(([k, x]) => [visit(k), visit(x)])];
    if (v instanceof Set) return ['set', id, [...v].map(visit)];
    if (v instanceof Date) return ['date', id, v.toISOString()];
    return [
      Array.isArray(v) ? 'array' : 'object',
      id,
      ...(Array.isArray(v) ? [v.length] : []),
      Object.keys(v).sort().map(k => [k, visit(v[k])]),
    ];
  };
  return sha256Hex(JSON.stringify(visit(args)));
}

module.exports = { canonicalize, fingerprint, isHash, deepFreeze, graphKey };
