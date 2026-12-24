'use strict';

const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const implementations = new WeakMap();

function bindMrrgltonBattlecries(fileFor, wrapBattlecry = null) {
  for (const [name, exportName, axis] of [
    ['mama-mrrglton', 'MamaMrrglton', 'atk'],
    ['papa-mrrglton', 'PapaMrrglton', 'hp'],
  ]) {
    const file = fileFor(name);
    if (!file) continue;
    const hook = require(file)[exportName];
    const text = fs.readFileSync(file, 'utf8');
    const from = 'const ' + axis + ' = 3 * (1 + mrrg) * mult;';
    if (text.split(from).length !== 2) throw Error('fixed-mrrglton-current-transform-unbound');
    const compiled = new Module(file, module);
    compiled.filename = file;
    compiled.paths = Module._nodeModulePaths(path.dirname(file));
    compiled._compile(text.replace(from, 'const ' + axis + ' = minion.scriptDataNum1;'), file);
    implementations.set(hook, compiled.exports[exportName].battlecry);
    if (wrapBattlecry) hook.battlecry = wrapBattlecry(hook, hook.battlecry);
  }
}

const currentMrrgltonBattlecry = hook => implementations.get(hook);
module.exports = { bindMrrgltonBattlecries, currentMrrgltonBattlecry };
