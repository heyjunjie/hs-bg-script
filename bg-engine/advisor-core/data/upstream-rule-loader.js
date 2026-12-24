'use strict';
// Manually selected upstream rules use the bundled engine's existing helpers.
// No network access or runtime package selection occurs here.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const modules = new Map();

function load(simDir, relativeDistPath) {
  const key = path.join(simDir, relativeDistPath);
  if (modules.has(key)) return modules.get(key);
  const file = path.join(__dirname, '..', 'upstream-rules', '37.0.2', relativeDistPath);
  const selected = new Module(key, module);
  selected.filename = key;
  selected.paths = Module._nodeModulePaths(path.dirname(key));
  selected._compile(fs.readFileSync(file, 'utf8'), key);
  modules.set(key, selected.exports);
  return selected.exports;
}

module.exports = { load };
