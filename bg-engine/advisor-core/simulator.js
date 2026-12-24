'use strict';

// 封装 Firestone 的酒馆战斗模拟器（@firestone-hs/simulate-bgs-battle，MIT）。
// 卡牌数据首次从 Firestone CDN 下载，之后读本地缓存，离线也能用。

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const https = require('https');
const { sha256Hex } = require('./shared/hash');
const { loadEngine } = require('./engine');
const observedCounters = () => require('./data/observed-counters');
const { isSeason15Solo, season15Runtime } = require('./engine/season15-runtime');
const { SEASON_15_BUILD } = require('./data/season-card-data');
const { statSources: beastAttackStatSources } = require('./engine/adapters/engine-beast-attack-adapter');
const { murculesIds } = require('./engine/adapters/engine-native-death-hand-activity');
const combatGrowthSlots = new Map([
  ...['BG33_924','BG33_924_G','BG36_113','BG36_113_G'].map(id => [id, 2]),
  ...[...murculesIds].map(id => [id, 2]),
  ...[...beastAttackStatSources].map(id => [id, id.startsWith('BG36_209') ? 4 : 2]),
]);

// 当前使用的模拟引擎；默认内置版本，工作线程启动时可切换到自动更新下载的版本
let engine = null;
function useEngine(baseDir = null) {
  engine = loadEngine(baseDir);
  cardsPromise = null;
  slimCardsPromise = null;
  return engine;
}
function getEngine() {
  return engine || useEngine(null);
}

const CARDS_FILE = 'cards_zhCN.gz.json';
const MIRRORS = ['https://static.zerotoheroes.com/data/cards', 'https://static.firestoneapp.com/data/cards'];
const MAX_CACHE_AGE_MS = 12 * 3600 * 1000;

let cardsPromise = null;
let slimCardsPromise = null;

const NON_COMBAT_CARD_FIELDS = Object.freeze([
  'audio2', 'audio', 'flavor', 'artist', 'howToEarn', 'howToEarnGolden', 'collectionText',
]);

function slimCardsForCombat(data) {
  return data.map(card => {
    const next = { ...card };
    for (const key of NON_COMBAT_CARD_FIELDS) delete next[key];
    return next;
  });
}

function download(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'accept-encoding': 'gzip' } }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} ${url}`));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
        resolve(buf.toString('utf8'));
      });
      res.on('error', reject);
    }).on('error', reject);
  });
}

async function fetchCardsJson(cacheFile) {
  let stale = null;
  try {
    const st = fs.statSync(cacheFile);
    stale = fs.readFileSync(cacheFile, 'utf8');
    if (Date.now() - st.mtimeMs < MAX_CACHE_AGE_MS) return stale;
  } catch (_) { /* 没有缓存 */ }
  for (const base of MIRRORS) {
    try {
      const text = await download(`${base}/${CARDS_FILE}`);
      JSON.parse(text);
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, text);
      return text;
    } catch (_) { /* 换下一个镜像 */ }
  }
  if (stale) return stale; // 网络不通时用旧缓存
  throw new Error('无法下载卡牌数据，且没有本地缓存');
}

// Immutable means this loader never refreshes/writes the selected file, not that
// other processes cannot change it. Read again on every call and optionally pin
// the updater manifest's SHA-256; do not reuse the mutable cache's promise.
async function loadImmutableCards({ cardsFile, immutable, expectedSha256, cardCatalog = null, slim = false }) {
  if (immutable !== true) throw new TypeError('Explicit cardsFile requires immutable: true');
  if (typeof cardsFile !== 'string' || !cardsFile.trim()) throw new TypeError('immutable loading requires an explicit cardsFile');
  if (expectedSha256 !== undefined && (typeof expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedSha256))) {
    throw new TypeError('expectedSha256 must be a 64-character SHA-256 hex string');
  }
  const file = path.resolve(cardsFile);
  const selectedEngine = getEngine();
  const bytes = await fs.promises.readFile(file); // ENOENT etc. propagate; no fallback.
  const sha256 = sha256Hex(bytes);
  if (expectedSha256 !== undefined && sha256 !== expectedSha256.toLowerCase()) {
    throw new Error(`Frozen cards SHA-256 mismatch: ${file} (expected ${expectedSha256.toLowerCase()}, got ${sha256})`);
  }
  for(const adapter of selectedEngine.adapters||[])if(adapter.sourceSha256===sha256&&adapter.installed!==true)
    throw Error('frozen-engine-adapter-unavailable:'+adapter.id+':'+adapter.reason);
  const rawData = JSON.parse(bytes.toString('utf8'));
  if (!Array.isArray(rawData) || !rawData.length || rawData.some(c => !c || typeof c.id !== 'string' || !c.id.trim())) {
    throw new Error(`Invalid frozen cards schema: expected a nonempty card array with IDs (${file})`);
  }
  const data = slim ? slimCardsForCombat(rawData) : rawData;
  const cards = new selectedEngine.AllCardsService();
  if(cardCatalog&&!Object.values(cardCatalog.sources).some(s=>s.sha256===sha256))throw Error('card-catalog-source-mismatch');
  cards.initializeCardsDbFromCards(cardCatalog?data.map(c=>require('./data/card-record').toSdkCard(c,cardCatalog)):data);
  Object.defineProperty(cards, 'cardsSource', {
    value: Object.freeze({ cardsFile: file, immutable: true, sha256 }),
    enumerable: true, writable: false, configurable: false,
  });
  return cardCatalog?require('./data/card-record').bindCardFacts(cards,cardCatalog,{cardsSha256:sha256}):cards;
}

/**
 * Legacy: loadCards(cacheDir) retains its mutable cache/download behavior.
 * Frozen: loadCards(cacheDir, { cardsFile: immutableCardsFile, immutable: true,
 *   expectedSha256?: manifest.versionSet.cards.sha256 }) -> Promise<AllCardsService>.
 * cacheDir is ignored in frozen mode. cards.cardsSource is read-only metadata:
 * { cardsFile: absolutePath, immutable: true, sha256: exactSourceBytesSHA256 }.
 * Missing/invalid/hash-mismatched files reject; no age check, write or download.
 */
function loadCards(cacheDir = path.join(os.homedir(), '.bg-advisor'), { cardsFile, immutable = false, expectedSha256, cardCatalogFile, expectedCatalogSha256, slim = false } = {}) {
  if(cardCatalogFile)return (async()=>{
    if(!immutable)throw Error('card-catalog-binding-requires-frozen-source');
    const bytes=await fs.promises.readFile(cardCatalogFile),sha256=sha256Hex(bytes);
    if(expectedCatalogSha256&&sha256!==expectedCatalogSha256)throw Error('card-catalog-file-hash-mismatch');
    const cardCatalog=JSON.parse(bytes);if(cardCatalog.schema!=='bg-card-catalog/v1'||!cardCatalog.rulesetId||!cardCatalog.records||!cardCatalog.sources)throw Error('invalid-card-catalog');
    return loadImmutableCards({cardsFile,immutable,expectedSha256,cardCatalog,slim});
  })();
  if (cardsFile !== undefined || immutable) return loadImmutableCards({ cardsFile, immutable, expectedSha256, slim });
  const pending = slim ? slimCardsPromise : cardsPromise;
  if (!pending) {
    const nextPromise = fetchCardsJson(path.join(cacheDir, CARDS_FILE)).then(text => {
      const parsed = JSON.parse(text);
      const list = slim ? slimCardsForCombat(parsed) : parsed;
      const cards = new (getEngine().AllCardsService)();
      cards.initializeCardsDbFromCards(list);
      Object.defineProperty(cards,'cardsSource',{value:Object.freeze({cardsFile:path.join(cacheDir,CARDS_FILE),immutable:false,sha256:sha256Hex(text)}),enumerable:true});
      return cards;
    }).catch(e => {
      if (slim) slimCardsPromise = null;
      else cardsPromise = null;
      throw e;
    });
    if (slim) slimCardsPromise = nextPromise;
    else cardsPromise = nextPromise;
    return nextPromise;
  }
  return pending;
}

const passiveCombatPowers = new Set([
  'TB_BaconShop_HP_086', 'TB_BaconShop_HP_069', 'TB_BaconShop_HP_061',
  'BG20_HERO_100p', 'TB_BaconShop_HP_107', 'BG20_HERO_282p',
]);

function combatHeroPowers(side, game){
  const ids=require('./brain/invocation-choice').IDS,{readCombatInvocationArmed}=require('./bg-extras');
  const { disabled } = require('./data/current-hero-power');
  // These SDK callbacks fire on presence alone. A paid power can already be
  // armed for combat even when the current recruit button is disabled.
  const progressPowers=game?.mode==='solo'&&game?.clientBuild===260747
    ?[require('./data/season15-demon-hunter-training').ID,require('./data/season15-bloodfury').ID]:[];
  const active=(side.heroPowers||[]).filter(hp=>!(passiveCombatPowers.has(hp.cardId)||progressPowers.includes(hp.cardId))
    || (hp.deactivated ?? disabled(hp)) !== true);
  const powers=active.map(hp=>{
    const counters=observedCounters().observedScriptCounters(hp);
    const projectile=hp.cardId==='BG22_HERO_000p_Alt'?hp.tavernProjectile:null;
    if(projectile?.armed===true&&projectile.status!=='bound'){
      throw Error(`unknown-current-combat-input:tavern-projectile:${hp.entityId??hp.id}:${projectile.reason}`);
    }
    // The SDK uses its used flag to decide whether a chosen invocation starts combat.
    const armed=ids.includes(hp.cardId)?hp.combatInvocationArmed??readCombatInvocationArmed(hp):null;
    return {cardId:hp.cardId,entityId:hp.entityId??hp.id,
      used:armed??!!(hp.used??(hp.tags?.EXHAUSTED===1)),
      ...Object.fromEntries(Array.from({length:6},(_,i)=>{
        const key=i===0?'info':'info'+(i+1),value=Object.hasOwn(hp,key)?hp[key]:counters['scriptDataNum'+(i+1)];
        return [key,i===0&&projectile?.status==='bound'?toBoard([projectile.copy],true)[0]:Number.isFinite(value)?value:null];
      }))};
  });
  // Legacy SETASIDE selections are carried by BgState.sideAuras. Prefer
  // the installed PLAY power or the explicit selection under comparison.
  const chosen=powers.filter(p=>ids.includes(p.cardId)&&p.used),
    observed=(side.auras||[]).filter(a=>ids.includes(a.cardId)&&Number.isSafeInteger(a.entityId)&&a.entityId>0
      &&['single-observed-aura','authoritative-choice'].includes(a.source));
  if(chosen.length===1)return [...powers.filter(p=>!ids.includes(p.cardId)),chosen[0]];
  if(!chosen.length&&observed.length===1)return [...powers.filter(p=>!ids.includes(p.cardId)),
    {cardId:observed[0].cardId,entityId:observed[0].entityId,used:true,
      info:null,info2:null,info3:null,info4:null,info5:null,info6:null}];
  return powers;
}
function toPlayerEntity(side, friendly, game) {
  const hero = side.hero || {};
  const rawHealth=Object.hasOwn(side,'handAcquisitionRawHealth')?side.handAcquisitionRawHealth:hero.health;
  const heroPowers=combatHeroPowers(side, game);
  const knownGlobals=require('./brain/global-info-state').select({...side,globalInfoKnown:side.globalInfoKnown===true})||{};
  const {DEATHLY_PHYLACTERY,deathlyPhylacteryReady}=require('./bg-extras');
  const {TRIGGER_VISUAL}=require('@firestone-hs/reference-data').GameTag;
  return {
    cardId: hero.cardId || 'TB_BaconShop_HERO_KelThuzad',
    // The pinned battle engine uses zero to identify a ghost opponent.
    hpLeft: !friendly && Number.isFinite(hero.health) && hero.health <= 0
      ? 0 : Math.max(1, (hero.health || 0) + (hero.armor || 0)),
    tavernTier: hero.tier || 1,
    heroPowers,
    heroPowerId: heroPowers[0]?.cardId??null,
    questEntities: side.questEntities || [],
    questRewards: side.questRewards || [],
    // The SDK sanitizes reward input using these capitalized names, then
    // creates its lowercase runtime entities. Keep observed counters intact
    // for both current-board and projected comparisons.
    ...(side.questRewardEntities == null ? {} : {
      questRewardEntities: observedCounters().questRewardInput(side.questRewardEntities),
    }),
    trinkets: (side.trinkets || []).map(trinket=>{
      // The projected roster carries current named script tags. Hand the SDK
      // the same remaining charges as the compact combat snapshot.
      if (game?.clientBuild===260747 && game.mode==='solo'
          && ['BG30_MagicItem_822','BG30_MagicItem_822t2'].includes(trinket.cardId)) {
        const slots=observedCounters().observedScriptCounters(trinket);
        return {...trinket,entityId:trinket.entityId??trinket.id,scriptDataNum1:slots.scriptDataNum1??slots.scriptDataNum2};
      }
      if(['BG32_MagicItem_363','BG32_MagicItem_862t','BG35_MagicItem_431t','BG35_MagicItem_922','BG30_MagicItem_989t'].includes(trinket?.cardId))
        return {...trinket,entityId:trinket.entityId??trinket.id,
          ...observedCounters().observedScriptCounters(trinket)};
      if(trinket?.cardId!==DEATHLY_PHYLACTERY)return trinket;
      // Recruit projections carry named tags, combat snapshots numeric tags.
      const ready=deathlyPhylacteryReady(trinket),tags={...trinket.tags};
      if(ready===undefined)delete tags[TRIGGER_VISUAL];
      else tags[TRIGGER_VISUAL]=ready;
      return {...trinket,tags};
    }),
    hand: toBoard(side.hand, friendly, true, game),
    handKnown: typeof side.handKnown === 'boolean' ? side.handKnown : null,
    ...(Number.isSafeInteger(side.handMax)&&side.handMax>0?{handMax:side.handMax}:{}),
    demonBaitInventory: structuredClone(side.demonBaitInventory??null),
    friendly,
    // These aggregates substitute for a hidden hand only. A known empty hand
    // or a literal zero axis is already a complete observation.
    globalInfo: { ...(side.globalInfo || {}),
      ...(side.handKnown === true ? { ChoralAttackBuff: 0, ChoralHealthBuff: 0 } : {}) },
    handAcquisitionHealthContext:{playerId:side.playerId??null,gameId:side.gameId??null,
      rawHealth:Number.isSafeInteger(rawHealth)&&rawHealth>=0?rawHealth:null},
    handSelfCounterOwner:side.playerId??null,
    handSelfCounterKnowledge:{
      ...Object.fromEntries(['BloodGemAttackBonus','BloodGemHealthBonus','EternalKnightsDeadThisGame','EternalKnightAttackBuff','EternalKnightHealthBuff','CardsDiscardedThisGame','GrowingOozesDiscardedThisGame',
        'DeathrattlesTriggeredThisGame','AstralAutomatonsSummonedThisGame','GoldenMinionsPlayedThisGame','GoldSpentThisGame','TavernSpellsCastThisGame','BattlecriesTriggeredThisGame','FrostlingBonus','ElementalAttackBuff','ElementalHealthBuff','FriendlyMinionsDeadLastCombat','MrrgltonsPlayedThisGame','HeroDamageTakenThisGame']
        .map(key=>[key,Number.isSafeInteger(knownGlobals[key])&&knownGlobals[key]>=0?knownGlobals[key]:null])),
      TastyLobstersBuff:require('./engine/adapters/engine-combat-growth-adapter').currentLobsterHistory(side.board,knownGlobals.TastyLobstersBuff),
    },
    battleScarsObservedGlobalBefore:require('./brain/global-info-state').select(side)?.BattlecriesTriggeredThisGame??null,
    // Keep per-field knowledge before the SDK supplies its zero defaults.
    // A partial global snapshot may still prove these two current counters.
    volumizerQualityKnown: ['VolumizerAttackBuff','VolumizerHealthBuff']
      .every(key => Number.isSafeInteger(side.globalInfo?.[key]) && side.globalInfo[key] >= 0),
  };
}

// 本局种族：酒馆每局只开放 5 个种族。商店里见过的种族正好 5 个时才传给模拟器，
// 否则不限制（模拟器按全部种族处理"随机召唤某类随从"之类的效果）
function inferTribes(shopSeen, cards) {
  if (!cards || !shopSeen || !shopSeen.length) return undefined;
  const tribes = new Set();
  for (const id of shopSeen) {
    const card = cards.getCard(id, false);
    for (const r of (card && card.races) || []) {
      const Race = getEngine().Race;
      if (r !== 'ALL' && Race[r] != null) tribes.add(Race[r]);
    }
  }
  return tribes.size === 5 ? [...tribes] : undefined;
}

function anomalyIds(game, cards) {
  if (!game || !game.anomalyDbfId || !cards) return [];
  const card = cards.getCard(game.anomalyDbfId, false);
  return card && card.id ? [card.id] : [];
}

function attackOrHealthIncludesAuras(entity,field,value){
  return Number.isFinite(value)&&(entity.recruitBoardStatsAreTotals===true
    ||entity.live?.current?.[field]===value&&entity.live.provenance?.['current.'+field]!=null);
}
function toBoard(board, friendly, hand = false, game = null) {
  return (board || []).map(m => ({
    entityId: m.entityId,
    cardId: m.cardId,
    cardText: m.cardText ?? null,
    silenced: typeof m.silenced==='boolean'?m.silenced:null,
    dormant: typeof m.dormant==='boolean'?m.dormant:null,
    attack: m.attack,
    health: m.health,
    maxHealth: m.maxHealth,
    ...(m.yamatoCannon!=null?{tags:{4036:m.yamatoCannon}}:{}),
    ...(!hand&&attackOrHealthIncludesAuras(m,'attack',m.attack)?{attackIncludesBoardAuras:true}:{}),
    ...(!hand&&attackOrHealthIncludesAuras(m,'maxHealth',m.maxHealth??m.health)?{healthIncludesBoardAuras:true}:{}),
    taunt: m.taunt,
    divineShield: m.divineShield,
    // The SDK initializes `divineShield || hadDivineShield`. Carry this fresh
    // input's explicit boolean so a known false does not become undefined.
    ...(typeof m.divineShield==='boolean'?{hadDivineShield:m.divineShield}:{}),
    poisonous: m.poisonous,
    venomous: m.venomous,
    reborn: m.reborn,
    windfury: m.windfury,
    stealth: m.stealth,
    ...(typeof m.resilient === 'boolean' ? { resilient: m.resilient, seasonResilienceObserved: true } : {}),
    ...(m.bonusKeywordKnowledge!=null?{bonusKeywordKnowledge:structuredClone(m.bonusKeywordKnowledge)}:{}),
    ...(hand&&require('./brain/undead-player-bonus').boundHandLayer(m)?{currentUndeadPlayerBonus:structuredClone(m.currentUndeadPlayerBonus)}:{}),
    ...(require('./data/history-self-scaling').boundLayer(m)?{
      currentHistorySelfScalingLayer:{...structuredClone(m.currentHistorySelfScalingLayer),entityId:m.entityId},
      ...(m.currentHistorySelfScalingCreationParameters?{currentHistorySelfScalingCreationParameters:structuredClone(m.currentHistorySelfScalingCreationParameters)}:{})}:{}),
    ...(m.battleScarsObservation?{battleScarsObservation:structuredClone(m.battleScarsObservation)}:{}),
    ...(m.currentCombatBattleScarsBinding?{currentCombatBattleScarsBinding:structuredClone(m.currentCombatBattleScarsBinding),
      controller:m.controller}:{}),
    ...(['BG31_148','BG31_148_G'].includes(m.cardId)?{hackerfinObservedBasePair:[m.scriptDataNum1??null,m.scriptDataNum2??null]}:{}),
    ...(['BGFYM_005','BGFYM_005_G','BG36_318','BG36_318_G'].includes(m.cardId)?{deityEventObservedPair:[m.scriptDataNum1??null,m.scriptDataNum2??null]}:{}),
    ...(combatGrowthSlots.has(m.cardId)&&m.currentMinionEvidence!=null?{
      currentCombatGrowthObservation:{entityId:m.entityId,cardId:m.cardId,
        slots:Array.from({length:combatGrowthSlots.get(m.cardId)},(_,i)=>m['scriptDataNum'+(i+1)]??null)}}:{}),
    ...(['BG36_362','BG36_362_G'].includes(m.cardId)
      || game?.clientBuild===260747 && ['BG34_856','BG34_856_G'].includes(m.cardId) && m.silenced===false && m.dormant===false
      ?{shopDeathrattleObservedPair:[m.scriptDataNum1??null,m.scriptDataNum2??null]}:{}),
    ...(require('./brain/demon-bait-growth').BATTLECRY_IDS.has(m.cardId)?{
      currentDemonBaitBattlecryDuration:m.cardId==='BG35_150_G'?3:
        Object.hasOwn(m,'currentDemonBaitBattlecryDuration')?m.currentDemonBaitBattlecryDuration:m.scriptDataNum1??null}:{}),
    ...(['BG26_814','BG26_814_G'].includes(m.cardId)&&m.currentMinionEvidence!=null?{balladistCurrentObservation:{
      entityId:m.entityId,cardId:m.cardId,pair:[m.scriptDataNum1??null,m.scriptDataNum2??null]}}:{}),
    ...(['BGDUO_119','BGDUO_119_G'].includes(m.cardId)&&m.currentMinionEvidence!=null?{orcCurrentObservation:{
      entityId:m.entityId,cardId:m.cardId,pair:[m.scriptDataNum1??null,m.scriptDataNum2??null]}}:{}),
    ...(!hand&&['BG36_202','BG36_202_G'].includes(m.cardId)?{initialLobsterBoardSource:true}:{}),
    friendly,
    enchantments: m.enchantments || [],
    ...Object.fromEntries(Array.from({length:6},(_,i)=>['scriptDataNum'+(i+1),m['scriptDataNum'+(i+1)]??null])),
    // The observed final text closes countdown missions even if the client retained the previous displayed count.
    ...(game?.mode==='solo' && game.clientBuild===260747 && m.mission?.state==='completed'
      && Object.hasOwn(m.mission,'remaining') ? {scriptDataNum1:0} : {}),
  }));
}

function prepareBattleScars(input,cards){
  if(cards?.cardsSource?.immutable!==true||cards.cardsSource.sha256!=='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299')return;
  const adapter=require('./engine/adapters/engine-current-combat-primary-adapter');
  for(const key of ['playerBoard','opponentBoard'])adapter.prepareBattleScarsSide(input[key],cards,key);
}
function combatSecrets(side, sideName) {
  const unknown = side.combatSecretsUnknown || [];
  if (unknown.length) {
    const effect = unknown[0];
    throw new Error(`unknown-current-combat-input:${sideName}:${effect.entityId ?? 'player'}:combatSecrets:${effect.reason}`);
  }
  const iceBlock=side.combatSecrets?.find(s=>s.cardId===require('./brain/secret-power').ICE_BLOCK&&!s.triggered);
  if(iceBlock&&(side.hero?.healthKnown===false||![side.hero?.health,side.hero?.armor].every(Number.isFinite)))
    throw new Error(`unknown-current-combat-input:${sideName}:${iceBlock.entityId}:ice-block-effective-health`);
  return [...structuredClone(side.combatSecrets || []), ...require('./brain/deity-state').deitySecrets(side.deity)];
}
function buildBattleInput(player, opponent, { turn = 1, simulations = 2000, maxMs = 3000, game = null, cards = null, availableRaces = game?.availableRaces } = {}) {
  const anomalies = anomalyIds(game, cards);
  const observedTribes=availableRaces?.map(race=>getEngine().Race[race]);
  const validTribes=observedTribes?.length&&observedTribes.every(Number.isInteger)
    ?observedTribes:game?.clientBuild===260747&&game?.mode==='solo'?undefined:inferTribes(game?.shopSeen,cards);
  const input = {
    playerBoard: { player: toPlayerEntity(player, true, game), board: toBoard(player.board, true, false, game), secrets: combatSecrets(player, 'playerBoard') },
    opponentBoard: { player: toPlayerEntity(opponent, false, game), board: toBoard(opponent.board, false, false, game), secrets: combatSecrets(opponent, 'opponentBoard') },
    options: {
      numberOfSimulations: simulations,
      maxAcceptableDuration: maxMs,
      // In the bundled engine this flag also controls enforcement of maxMs.
      hideMaxSimulationDurationWarning: false,
      skipInfoLogs: true,
      includeOutcomeSamples: false,
      intermediateResults: 1,
      validTribes,
      applyDamageCap: !!(game && game.damageCap),
    },
    gameState: {
      // Power.log alternates recruit/combat TURN values; the engine uses rounds.
      currentTurn: Math.ceil(turn / 2),
      anomalies,
      validTribes,
      battlegroundMode: ['solo','duos'].includes(game?.mode) ? game.mode : null,
      ...(Number.isInteger(game?.clientBuild) ? { clientBuild: game.clientBuild } : {}),
      ...(game?.clientBuild === SEASON_15_BUILD && game.mode === 'solo' && Number.isSafeInteger(game.damageCap) && game.damageCap > 0
        ? { observedDamageCap: game.damageCap } : {}),
      numberOfPlayersAlive: game && Number.isInteger(game.numberOfPlayersAlive)
        && game.numberOfPlayersAlive >= 1 && game.numberOfPlayersAlive <= 8
        ? game.numberOfPlayersAlive
        : undefined,
    },
  };
  const { ICE_BLOCK } = require('./brain/secret-power');
  if ([input.playerBoard, input.opponentBoard].some(side => side.secrets.some(s => s.cardId === ICE_BLOCK && !s.triggered)))
    input.options.applyIceBlock = true;
  // Without a cards context this constructor cannot establish frozen scope;
  // simulateSync performs the same check once the actual cards are available.
  if (cards && !isSeason15Solo(input.gameState)) {
    prepareBattleScars(input,cards);
    require('./data/current-combat-input').assertCurrentCombatInput(input, cards, getEngine());
  }
  return input;
}

const cardsDataCache = new WeakMap();

function getCardsData(engine, cards, input) {
  const createFresh = () => {
    const season = isSeason15Solo(input.gameState) && engine.version === '2.1.5';
    const cd = season ? require('./engine/season15-pools').season15CardsData(engine, cards, input.gameState)
      : new engine.CardsData(cards, false);
    if (!season) cd.inititialize(input.gameState.validTribes, input.gameState.anomalies || []);
    cd.currentBattlegroundMode = input.gameState.battlegroundMode;
    cd.currentClientBuild = input.gameState.clientBuild ?? null;
    if(!season && cd.currentBattlegroundMode==='solo')require('./data/pool-view').bindSoloTypedMinionPool(cd);
    require('./data/current-bounty-pool').bindCurrentBountyPool(cd, cards, engine);
    require('./engine/adapters/engine-volumizer-adapter').bindPools(cd, cards, engine);
    require('./engine/combat-resources').bindChoicePool(cd, cards, engine);
    return cd;
  };
  if (cards?.cardsSource?.immutable !== true) return createFresh();
  let byCards = cardsDataCache.get(engine);
  if (!byCards) {
    byCards = new WeakMap();
    cardsDataCache.set(engine, byCards);
  }
  let byKey = byCards.get(cards);
  if (!byKey) {
    byKey = new Map();
    byCards.set(cards, byKey);
  }
  const key = `${(input.gameState.validTribes || []).join(',')}|${(input.gameState.anomalies || []).join(',')}|${input.gameState.battlegroundMode || ''}|${input.gameState.clientBuild ?? ''}|${cards.cardsSource.sha256 || ''}`;
  let cached = byKey.get(key);
  if (!cached) {
    cached = createFresh();
    if (byKey.size > 16) byKey.clear();
    byKey.set(key, cached);
  }
  return cached;
}

function simulateSync(input, cards, { deadline = Date.now() + (input.options.maxAcceptableDuration || 3000), shouldAbort = () => false, now = Date.now, battleEngine = null, retentionTrace = false, resourceTrace = false } = {}) {
  if (shouldAbort() || now() >= deadline) return null;
  const season = !battleEngine && isSeason15Solo(input.gameState) ? season15Runtime() : null;
  const engine = battleEngine || season?.engine || getEngine();
  cards = season?.cards ?? cards;
  const cap = input.options.applyDamageCap && Number.isSafeInteger(input.gameState.observedDamageCap)
    && input.gameState.observedDamageCap > 0 && isSeason15Solo(input.gameState) && engine.withObservedDamageCap
    ? input.gameState.observedDamageCap : null;
  const resultWithRuntime = result => result && (season || cap != null)
    ? { ...result, ...(season ? { battleRuntime: season.identity } : {}), ...(cap != null ? { observedDamageCap: cap } : {}) }
    : result;
  prepareBattleScars(input,cards);
  require('./data/current-combat-input').assertCurrentCombatInput(input, cards, engine);
  if(retentionTrace&&engine.retentionObserver)return resultWithRuntime(engine.retentionObserver.run(input,cards,()=>
    simulateSync(input,cards,{deadline,shouldAbort,now,battleEngine:engine,retentionTrace:false,resourceTrace})));
  if(resourceTrace&&engine.resourceObserver)return resultWithRuntime(engine.resourceObserver.run(input,cards,()=>
    simulateSync(input,cards,{deadline,shouldAbort,now,battleEngine:engine,retentionTrace:false,resourceTrace:false})));
  const { simulateBattle } = engine;
  const cardsData = getCardsData(engine, cards, input);
  if (shouldAbort() || now() >= deadline) return null;
  const run = () => {
    const simInput = engine.version === '2.1.5' && input.options?.engine !== 'typescript'
      ? { ...input, options: { ...input.options, engine: 'typescript' } }
      : input;
    const it = simulateBattle(simInput, cards, cardsData);
    let last = null;
    try {
      while (true) {
        const aborted = shouldAbort(), deadlineExceeded = now() >= deadline;
        if (aborted || deadlineExceeded) return last ? resultWithRuntime({ ...last, aborted, deadlineExceeded }) : null;
        const r = it.next();
        if (r.value) last = r.value;
        if (r.done) return last ? resultWithRuntime({ ...last, aborted: shouldAbort(), deadlineExceeded: now() >= deadline }) : null;
      }
    } finally {
      if (it.return) it.return();
    }
  };
  return cap == null ? run() : engine.withObservedDamageCap(cap, run);
}

async function simulate(input, cards) {
  return simulateSync(input, cards || await loadCards());
}

module.exports = { loadCards, buildBattleInput, simulate, simulateSync, inferTribes, anomalyIds, useEngine, getEngine };
