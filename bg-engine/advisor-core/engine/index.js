'use strict';

// 模拟引擎 = Firestone 的战斗模拟器 + 它依赖的卡牌规则库。可以用打包时内置的版本，
// Runtime uses the bundled fixed version. Explicit future maintenance can
// validate another isolated directory without changing the running bundle.

const path = require('path');
const { sha256Hex } = require('../shared/hash');

const SIM_PKG = '@firestone-hs/simulate-bgs-battle';
const SEASON_15_SIM_PKG = '@firestone-hs/simulate-bgs-battle-season15';
const REF_PKG = '@firestone-hs/reference-data';

function loadEngine(baseDir = null, packageName = SIM_PKG) {
  const opts = baseDir ? { paths: [path.join(baseDir, 'node_modules')] } : undefined;
  const simDir = path.dirname(require.resolve(`${packageName}/package.json`, opts));
  // 规则库按模拟器自己的位置解析，保证和模拟器内部用的是同一份
  const refOpts = { paths: [simDir] };
  const sim = require(simDir);
  const ref = require(require.resolve(REF_PKG, refOpts));
  const { CardsData } = require(path.join(simDir, 'dist', 'cards', 'cards-data'));
  const version=require(path.join(simDir,'package.json')).version,refVersion=require(require.resolve(`${REF_PKG}/package.json`,refOpts)).version;
  const utilsFile=path.join(simDir,'dist/utils.js'),utilsHash=sha256Hex(require('node:fs').readFileSync(utilsFile));
  const combatResources=require('./combat-resources');
  if (packageName === SEASON_15_SIM_PKG) {
    if (version !== '2.1.5' || refVersion !== '3.0.223') throw Error('season-15-engine-version-mismatch');
    const attack = require('./adapters/engine-season15-attack-adapter').install({ simDir, version, refVersion });
    if (!attack.installed) throw Error('season-15-engine-attack-hook-unavailable:' + attack.reason);
    const { magneticDefinition } = require('../brain/magnetic-effects');
    const secretRules = require('../brain/secret-power');
    const combat = require('./adapters/engine-season15-combat-adapter').install({
      simDir, Race: ref.Race, GameTag: ref.GameTag, magneticDefinition, secretRules,
    });
    const retentionStats = require('./adapters/engine-retention-stats-adapter').install({ simDir, version, refVersion });
    const volumizerHand = require('./adapters/engine-volumizer-adapter').install({ simDir, version, refVersion });
    const fallingSkyGolem = require('./adapters/engine-current-combat-primary-adapter').installSeason15FallingSkyGolem({ simDir, version, refVersion });
    const resourceObserver = require('./season15-combat-resources').install(simDir, combatResources);
    const season15Pools = { buildPoolView: require('../data/pool-view').buildPoolView, magneticDefinition };
    const effectiveTribes = {
      bound: utilsHash === '116a4dcf59cdf0a1f8d13a02bd529a9bad5d26d413229c53d96e1e7710316237',
      sha256: utilsHash, read: require(utilsFile).getEffectiveTribesForEntity,
    };
    const retentionObserver = require('./combat-retention').createObserver({ simDir, version, refVersion, Race: ref.Race, effectiveTribes });
    return {
      simulateBattle: sim.simulateBattle, CardsData, AllCardsService: ref.AllCardsService,
      Race: ref.Race, version, refVersion, baseDir, adapters: [attack, combat, retentionStats, volumizerHand, fallingSkyGolem],
      resourceObserver, retentionObserver, effectiveTribes, season15Pools, withObservedDamageCap: combat.withObservedDamageCap,
    };
  }
  const effectiveTribes={bound:version==='1.1.773'&&refVersion==='3.0.218'&&utilsHash==='6672ac50916300d70dbe471f79a893ab8d0dd53fa6a6c54914f65af84aeb951f',
    sha256:utilsHash,read:require(utilsFile).getEffectiveTribesForEntity};
  const treasureParrot=combatResources.installCurrentParrot({simDir,version,refVersion});
  const adapters=[require('./adapters/engine-upstream-balance-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-season15-attack-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-spell-siphon-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-glambot-adapter').install({simDir,version,refVersion,Race:ref.Race}),
    require('./adapters/engine-combat-growth-adapter').install({simDir,version,refVersion,Race:ref.Race}),
    require('./adapters/engine-last-standing-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-hackerfin-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-current-deity-adapter').install({simDir,version,refVersion,GameTag:ref.GameTag}),
    require('./adapters/engine-current-combat-primary-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-current-balladist-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-current-orc-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-gem-quality-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-retention-stats-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-volumizer-adapter').install({simDir,version,refVersion}),
    require('./adapters/engine-hero-secret-adapter').install({simDir,version,refVersion}),treasureParrot];
  return {
    simulateBattle: sim.simulateBattle,
    CardsData,
    AllCardsService: ref.AllCardsService,
    Race: ref.Race,
    version,refVersion,adapters,effectiveTribes,
    upstreamMaintenance:require('../upstream-rules/37.0.2/manifest.json'),
    baseDir,retentionObserver:require('./combat-retention').createObserver({simDir,version,refVersion,Race:ref.Race,effectiveTribes}),
    resourceObserver:combatResources.createObserver({simDir,version,refVersion,treasureParrot}),
  };
}

function loadSeason15Engine() {
  return loadEngine(null, SEASON_15_SIM_PKG);
}

module.exports = { loadEngine, loadSeason15Engine, SIM_PKG, REF_PKG };
