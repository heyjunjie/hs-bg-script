'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { sha256Hex } = require('../shared/hash');

const CURRENT_CARDS_SHA256 = '7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299';
const SUPPORTED_DUAL_ENGINES = Object.freeze(['1.1.755/3.0.211', '1.1.773/3.0.218']);
const SUPPORTED_CURRENT_ENGINE = Object.freeze(['1.1.773/3.0.218']);

function isImmutableBoundCards(cards, expectedSha256 = CURRENT_CARDS_SHA256) {
  return cards?.cardsSource?.immutable === true && cards.cardsSource.sha256 === expectedSha256;
}

function verifyEngineHookFile({
  id,
  simDir,
  relFile,
  version,
  refVersion,
  supportedEngines = SUPPORTED_DUAL_ENGINES,
  expectedHookSha256,
  sourceSha256 = CURRENT_CARDS_SHA256,
}) {
  const metadata = { id, engine: version, reference: refVersion, sourceSha256 };
  const file = path.join(simDir, relFile);
  if (!supportedEngines.includes(`${version}/${refVersion}`) || !fs.existsSync(file)) {
    return { ok: false, metadata, file, reason: 'different-engine-version' };
  }
  const bytes = fs.readFileSync(file);
  const sha256 = sha256Hex(bytes);
  if (sha256 !== expectedHookSha256) {
    return { ok: false, metadata, file, sha256, reason: 'different-engine-hook' };
  }
  return { ok: true, metadata, file, bytes, sha256 };
}

function compilePatchedModule(file, source, parentModule) {
  const compiled = new Module(file, parentModule);
  compiled.filename = file;
  compiled.paths = Module._nodeModulePaths(path.dirname(file));
  compiled._compile(source, file);
  return compiled.exports;
}

module.exports = {
  CURRENT_CARDS_SHA256,
  SUPPORTED_DUAL_ENGINES,
  SUPPORTED_CURRENT_ENGINE,
  isImmutableBoundCards,
  verifyEngineHookFile,
  compilePatchedModule,
};
