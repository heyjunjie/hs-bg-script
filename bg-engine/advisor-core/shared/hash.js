'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function sha256Json(value) {
  return sha256Hex(JSON.stringify(value));
}

function sha256FileOrNull(file) {
  if (!file || !fs.existsSync(file)) return null;
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let read;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

module.exports = { sha256Hex, sha256Json, sha256FileOrNull };
