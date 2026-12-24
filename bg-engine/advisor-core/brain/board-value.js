'use strict';
const { graphKey } = require('../shared/canonical');
const _reqHeroCurrentStats = () => require('./hero-current-stats');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqDataCurrentActivity = () => require('../data/current-activity');
const _reqSdkHandCombat = () => require('./sdk-hand-combat');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqDeityState = () => require('./deity-state');
const _reqGoldenHammer = () => require('./golden-hammer');
const _reqSpellSiphon = () => require('./spell-siphon');
const _reqEndTurnCycle = () => require('./end-turn-cycle');
const _reqPassivePowerChoice = () => require('./passive-power-choice');

// Utility points, not damage or win probabilities. Every replacement must use
// the SAME context on both boards; no historical gold/investment term exists.
const defaultCatalog = require('../data/compositions-v3.json');
const { activationProfile, activationRuntime } = require('../data/activated-effects');
const {checkForecastBudget}=require('./decision-budget');
const timepiece=require('./trinket-specialists').combatTimepiece;
let _bvHandCombat,_bvGlobalInfo,_bvVisible,_bvSpellSiphon,_bvCombatGrowth,_etcApi;
const bvHandCombat=()=>_bvHandCombat??(_bvHandCombat=_reqSdkHandCombat());
const bvGlobalInfo=()=>_bvGlobalInfo??(_bvGlobalInfo=require('./global-info-state'));
const bvVisible=()=>_bvVisible??(_bvVisible=_reqDataCurrentVisibleState());
const bvSpellSiphon=()=>_bvSpellSiphon??(_bvSpellSiphon=_reqSpellSiphon());
const bvCombatGrowth=()=>_bvCombatGrowth??(_bvCombatGrowth=require('./combat-growth'));
const etcMod=()=>_etcApi??(_etcApi=_reqEndTurnCycle());
const finite = x => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const entityId = e => e && (e.entityId ?? e.id);
// Only effects that depend on unspent gold put the recruit balance into the
// end-turn input. Equivalent fixed inputs can share a forecast this turn.
const turnForecastCaches=new WeakMap();
function beginEndTurnForecastScope(brain,{gameId,turn,cards}){
  const reusable=typeof gameId==='string'&&gameId.length>0&&Number.isInteger(turn)
    &&cards?.cardsSource?.immutable===true&&typeof cards.cardsSource.sha256==='string';
  const prior=reusable?turnForecastCaches.get(brain):null;
  const cache=prior&&prior.gameId===gameId&&prior.turn===turn&&prior.cards===cards
    ?prior.cache:new Map();
  if(reusable)turnForecastCaches.set(brain,{gameId,turn,cards,cache});
  else turnForecastCaches.delete(brain);
  const canonicalKeys=new Set(),serializedKeys=new Map();
  for(const [key,entry] of cache){
    if(entry.inputs&&key!==entry.inputs)canonicalKeys.add(key);
    if(entry.fastKey)serializedKeys.set(entry.fastKey,key);
  }
  return {cache,fixedCards:cards,localCache:new Map(),canonicalKeys,serializedKeys,hits:0,misses:0,reusedTurnCache:cache.size>0};
}
// Recording retains only the native INPUTS, never card-service callbacks or
// old forecast values. Strict replay warms them before replaying clock reads;
// a new-policy comparison deliberately starts cold and computes its own model.
const FORECAST_OBS_KEYS=new Set(['live','tagSources','tagSnapshot','duelTagSnapshot','zoneTransitions','couponAmountChanges']);
const SLIM_ENCHANTMENT_TAG_SOURCE_KEYS=new Set(['CONTROLLER','ZONE','ATTACHED','CREATOR','CARDTYPE','ATK','HEALTH','DAMAGE',
  'TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2','TAG_SCRIPT_DATA_NUM_3','TAG_SCRIPT_DATA_NUM_4','TAG_SCRIPT_DATA_NUM_5','TAG_SCRIPT_DATA_NUM_6']);
const SLIM_LIVE_CURRENT_FIELDS=['cost','activationCost','heroPowerActivations','additionalHeroPowerIndex','heroPowerDisabled',
  'questProgress','questProgressTotal','questRewardDbfId','silenced','dormantState','exhaustedState','taunt',
  'divineShield','reborn','windfury','megaWindfury','stealth','venomous','poisonous',
  'attack','maxHealth','damage','armor','scriptSlots','keywords'];
const SLIM_ENTITY_CACHE=new WeakMap();
function slimTagSources(ts,isEnchantment,scope){
  if(!ts||typeof ts!=='object')return ts;
  // Search branches have private projected tags but retain their immutable
  // log provenance. Reduce each shared proof once per decision and role.
  const proofs=scope.slimTagSources??=new WeakMap();
  let byRole=proofs.get(ts);
  const role=isEnchantment?1:0;
  if(byRole&&Object.hasOwn(byRole,role))return byRole[role];
  const out={};let changed=false;
  for(const k of Object.keys(ts)){
    const v=ts[k];
    if(/^\d+$/.test(k)||(isEnchantment&&!SLIM_ENCHANTMENT_TAG_SOURCE_KEYS.has(k))){changed=true;continue;}
    if(!v||typeof v!=='object'){out[k]=v;continue;}
    const slim={cardId:v.cardId,channel:v.channel,line:v.line,...(v.identityContinuity?{identityContinuity:v.identityContinuity}:{})};
    if(Object.keys(v).length!==Object.keys(slim).length)changed=true;
    out[k]=slim;
  }
  if(!byRole){byRole=[];proofs.set(ts,byRole);}
  return byRole[role]=changed?out:ts;
}
function slimEndTurnLive(e,isEnchantment,scope){
  const live=e?.live;
  if(!live||typeof live!=='object')return {hasLive:false,value:undefined};
  if(isEnchantment){
    const view=bvVisible().memoryNumberView(e);
    return {hasLive:true,value:view||undefined};
  }
  const views=scope.slimLiveViews??=new WeakMap();
  let byRole=views.get(live);
  const keepsDamage=['MINION','HERO'].includes(e.tags?.CARDTYPE);
  const role=keepsDamage?1:0;
  if(byRole&&Object.hasOwn(byRole,role))return byRole[role];
  if(!byRole){byRole=[];views.set(live,byRole);}
  const prov={};
  if(live.provenance&&typeof live.provenance==='object'){
    for(const [k,v] of Object.entries(live.provenance)){
      if((k==='current.damage'&&keepsDamage)
        ||(typeof v?.basis==='string'&&(v.basis.startsWith('memory-read-')||v.basis.startsWith('complete-sale-'))))
        prov[k]=v;
    }
  }
  if(!Object.keys(prov).length)return byRole[role]={hasLive:true,value:undefined};
  const current={};
  if(live.current&&typeof live.current==='object'){
    for(const f of SLIM_LIVE_CURRENT_FIELDS)if(live.current[f]!==undefined)current[f]=live.current[f];
  }
  return byRole[role]={hasLive:true,value:{entityId:live.entityId,cardId:live.cardId,controller:live.controller,zone:live.zone,
    ...(live.current?{current}:{}),provenance:prov}};
}
function slimEndTurnEntity(e,isEnchantment,scope){
  if(!e||typeof e!=='object')return e;
  let byRole=SLIM_ENTITY_CACHE.get(e);
  if(byRole&&Object.hasOwn(byRole,isEnchantment?1:0))return byRole[isEnchantment?1:0];
  let changed=false;
  const out={};
  for(const k of Object.keys(e)){
    if(k==='duelTagSnapshot'||k==='zoneTransitions'||k==='couponAmountChanges'){changed=true;continue;}
    if(k==='live'){
      const slimmed=slimEndTurnLive(e,isEnchantment,scope);
      if(slimmed.value!==e.live)changed=true;
      if(slimmed.value!==undefined)out.live=slimmed.value;
      continue;
    }
    if(k==='tagSources'){
      const ts=slimTagSources(e.tagSources,isEnchantment,scope);
      if(ts!==e.tagSources)changed=true;
      out.tagSources=ts;
      continue;
    }
    if(k==='enchantments'&&Array.isArray(e.enchantments)){
      let arrChanged=false;
      const arr=e.enchantments.map(m=>{const sm=slimEndTurnEntity(m,true,scope);if(sm!==m)arrChanged=true;return sm;});
      if(arrChanged){changed=true;out.enchantments=arr;}
      else out.enchantments=e.enchantments;
      continue;
    }
    out[k]=e[k];
  }
  const res=changed?out:e;
  if(!byRole){byRole={};SLIM_ENTITY_CACHE.set(e,byRole);}
  byRole[isEnchantment?1:0]=res;
  return res;
}
function slimEndTurnList(list,scope){
  if(!Array.isArray(list))return list;
  let changed=false;
  const out=list.map(e=>{const se=slimEndTurnEntity(e,false,scope);if(se!==e)changed=true;return se;});
  return changed?out:list;
}
function slimEndTurnSnapshot(snapshot,scope){
  if(!snapshot||typeof snapshot!=='object')return snapshot;
  let changed=false;
  const out={...snapshot};
  for(const k of ['board','hand','shop','trinkets','questEntities','questRewardEntities','heroPowers']){
    if(Object.hasOwn(snapshot,k)){
      const s=slimEndTurnList(snapshot[k],scope);
      if(s!==snapshot[k]){out[k]=s;changed=true;}
    }
  }
  if(Object.hasOwn(snapshot,'upgradeEntity')){
    const s=slimEndTurnEntity(snapshot.upgradeEntity,false,scope);
    if(s!==snapshot.upgradeEntity){out.upgradeEntity=s;changed=true;}
  }
  if(Object.hasOwn(snapshot,'next')){
    const s=slimEndTurnSnapshot(snapshot.next,scope);
    if(s!==snapshot.next){out.next=s;changed=true;}
  }
  if(Object.hasOwn(snapshot,'generated')){
    const s=slimEndTurnList(snapshot.generated,scope);
    if(s!==snapshot.generated){out.generated=s;changed=true;}
  }
  return changed?out:snapshot;
}
function forecastObsDigest(obj,cache){
  let hex=cache.get(obj);
  if(!hex){hex=require('node:crypto').createHash('sha256').update(JSON.stringify(obj)).digest('hex');cache.set(obj,hex);}
  return hex;
}
function slimForecastValue(v,cache){
  if(v===null||typeof v!=='object')return v;
  if(Array.isArray(v))return v.map(x=>slimForecastValue(x,cache));
  if(v instanceof Set)return {$set:[...v].map(x=>slimForecastValue(x,cache))};
  if(v instanceof Map)return {$map:[...v].map(([k,val])=>[slimForecastValue(k,cache),slimForecastValue(val,cache)])};
  const out={};
  for(const k of Object.keys(v)){
    const val=v[k];
    if(val===undefined)continue;
    if(FORECAST_OBS_KEYS.has(k)&&val&&typeof val==='object')out[k]='#dig:'+forecastObsDigest(val,cache);
    else if(val&&typeof val==='object')out[k]=slimForecastValue(val,cache);
    else out[k]=val;
  }
  return out;
}
function forecastInputKey(method,snapshot,rules,obsDigests){
  return JSON.stringify([method,slimForecastValue(snapshot,obsDigests),slimForecastValue(rules,obsDigests)]);
}
function captureEndTurnForecastInputs(brain,{gameId,turn,cards}){
  const prior=turnForecastCaches.get(brain);
  if(!prior||prior.gameId!==gameId||prior.turn!==turn||prior.cards!==cards)return null;
  // Store live rawInput tuples directly inside keys so V8 pack() deduplicates
  // shared entity/enchantment object graphs while preserving keys.length parity.
  const keys=[];
  for(const [key,entry]of prior.cache){
    if(entry.cards!==cards)continue;
    keys.push(entry.rawInput??entry.inputs??key);
  }
  return {schema:'fixed-native-turn-inputs/v1',gameId,turn,keys};
}
function calculateEndTurnForecast(method,snapshot,options){
  if(method==='forecastBallerSupplyUse')
    return require('./end-turn-baller-supply').projectUse(snapshot.next,snapshot.generated,options,snapshot.events);
  if(method==='forecastKnownSpellUse')
    return require('./end-turn-known-spell-use').projectUse(snapshot,options);
  return etcMod()[method](snapshot,options);
}
const ALLOWED_NATIVE_FORECAST_METHODS=new Set(['forecastEndTurnCycle','forecastEndTurnDistribution','forecastBallerSupplyUse','forecastKnownSpellUse']);
function restoreEndTurnForecastInputs(brain,record,cards){
  if(!record)return;
  if(record.schema!=='fixed-native-turn-inputs/v1'||!Array.isArray(record.keys)
    ||(record.rawInputs!=null&&!Array.isArray(record.rawInputs))
    ||record.keys.length+(record.rawInputs?.length||0)>512)
    throw Error('INVALID_NATIVE_FORECAST_INPUTS');
  const scope=beginEndTurnForecastScope(brain,{...record,cards});
  const obsDigests=new WeakMap();
  for(const item of [...record.keys,...(record.rawInputs||[])]){
    let tuple,isRaw=false;
    if(typeof item==='string'){
      tuple=require('node:v8').deserialize(Buffer.from(item,'base64'));
    }else if(Array.isArray(item)&&item.length>=3){
      tuple=item;isRaw=true;
    }else throw Error('INVALID_NATIVE_FORECAST_INPUTS');
    const [method,snapshot,rules]=tuple;
    if(!ALLOWED_NATIVE_FORECAST_METHODS.has(method))throw Error('INVALID_NATIVE_FORECAST_METHOD');
    const value=calculateEndTurnForecast(method,snapshot,{...rules,cards});
    const fastKey=forecastInputKey(method,snapshot,rules,obsDigests);
    scope.cache.set(graphKey([method,snapshot,rules]),
      {cards,value,fastKey,...(isRaw?{rawInput:item,inputs:'restored-raw-input'}:{inputs:item})});
  }
}
function endTurnForecast(context,method,snapshot,options){
  const scope=context.brain?.endTurnForecastScope;
  if(!scope)return calculateEndTurnForecast(method,snapshot,options);
  snapshot=slimEndTurnSnapshot(snapshot,scope);
  const {cards,forecastBudget,...rules}=options;
  checkForecastBudget(forecastBudget,'board-value.forecast-cache');
  const cycleApi=method==='forecastEndTurnCycle'?etcMod():null,
    additive=cycleApi?.additiveDiscardInputs(snapshot,cards),
    additiveKey=additive?require('node:v8').serialize([additive,rules]).toString('base64'):null,
    additiveCycles=additiveKey?(scope.additiveDiscardCycles??=new Map()):null,
    sameCycle=additiveCycles?.get(additiveKey);
  // Sibling stat outcomes already share a completed cycle. Their absolute
  // board values are priced independently after rebasing; recording every
  // sibling as a separate native input only repeats the full serialization.
  if(sameCycle&&sameCycle.cards===cards){
    const value=cycleApi.rebaseAdditiveDiscardCycle(sameCycle.value,sameCycle.board,snapshot.board);
    checkForecastBudget(forecastBudget,'board-value.forecast-cache-complete');
    scope.hits++;
    return value;
  }
  const cache=scope.fixedCards&&cards!==scope.fixedCards?scope.localCache:scope.cache;
  const obsDigests=scope.obsDigests??=new WeakMap();
  if((method==='forecastEndTurnCycle'||method==='forecastEndTurnDistribution')&&!scope.canonicalKeys?.size){
    const etcApi=etcMod(),indInputsCache=scope.independentShopConsumeInputs??=new WeakMap(),
      cachedInd=indInputsCache.get(snapshot);
    let independent;
    if(cachedInd&&cachedInd.cards===cards)independent=cachedInd.value;
    else{independent=etcApi.independentShopConsumeInputs(snapshot,cards);indInputsCache.set(snapshot,{cards,value:independent});}
    if(independent){
      const indKey=JSON.stringify([method,
        independent.board.map(e=>[e.id,e.cardId,e.tags?.CONTROLLER??null,e.tags?.SILENCED??0,e.tags?.DORMANT??0]),
        (independent.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION').map(e=>[e.id,e.cardId,e.tags?.ATK??null,e.tags?.HEALTH??null,e.tags?.DAMAGE??0,e.tags?.DORMANT??0]),
        (independent.trinkets||[]).map(e=>e.cardId),
        independent.playerId??null,independent.boardMax??null,independent.handMax??null,independent.mode??null,
        etcApi.endTurnInputs(independent),independent.flags?.nativeBeetleGrowthFloor,
        slimForecastValue(rules,obsDigests)]),
        indCache=scope.independentShopConsume??=new Map(),
        sameInd=indCache.get(indKey);
      if(sameInd&&sameInd.cards===cards){
        checkForecastBudget(forecastBudget,'board-value.forecast-cache-complete');
        scope.hits++;
        return etcApi.rebaseIndependentShopConsume(sameInd.value,snapshot.board,snapshot.hand,{projectedOrder:rules.projectedOrder!==false});
      }
      const indValue=calculateEndTurnForecast(method,independent,{...rules,cards,forecastBudget});
      const isTimeBoundary=v=>[v?.reason,...(v?.reasons||[]),...(v?.unknown||[])].some(r=>typeof r==='string'&&/time-budget/.test(r));
      const canCache=!isTimeBoundary(indValue)&&(indValue?.status==='branch-required'
        ||['modeled','observation-boundary'].includes(indValue?.status)&&indValue.nextState?.board?.length===independent.board.length&&indValue.nextState?.hand?.length===0
        ||['enumerated','sampled','admissible'].includes(indValue?.status)
          &&indValue.outcomes?.every(o=>!isTimeBoundary(o.cycle)&&o.cycle?.nextState?.board?.length===independent.board.length&&o.cycle?.nextState?.hand?.length===0));
      if(canCache){
        if(indCache.size>=128)indCache.delete(indCache.keys().next().value);
        indCache.set(indKey,{cards,value:indValue});
      }
      checkForecastBudget(forecastBudget,'board-value.forecast-cache-complete');
      scope.misses++;
      return etcApi.rebaseIndependentShopConsume(indValue,snapshot.board,snapshot.hand,{projectedOrder:rules.projectedOrder!==false});
    }
  }
  // Live forecasts use WeakMap-digested lookup keys to avoid 300KB v8.serialize
  // churn per node; restored recordings still match via canonical replay keys.
  const input=[method,snapshot,rules],fastKey=forecastInputKey(...input,obsDigests);
  let key=fastKey;
  if(scope.canonicalKeys?.size){
    const serializedKeys=scope.serializedKeys??=new Map();
    key=serializedKeys.get(fastKey);
    if(key===undefined){
      const restored=graphKey(input);
      key=cache.has(restored)?restored:fastKey;
      if(serializedKeys.size>=1024)serializedKeys.delete(serializedKeys.keys().next().value);
      serializedKeys.set(fastKey,key);
    }
  }
  const prior=cache.get(key),exact=prior?.cards===cards&&prior,
    value=exact?prior.value:calculateEndTurnForecast(method,snapshot,options);
  if(additiveCycles&&value.status==='modeled'
    &&value.nextState.board.length===snapshot.board.length
    &&value.nextState.board.every((e,i)=>e.id===snapshot.board[i].id&&e.cardId===snapshot.board[i].cardId)){
    if(additiveCycles.size>=12)additiveCycles.delete(additiveCycles.keys().next().value);
    additiveCycles.set(additiveKey,{cards,board:snapshot.board,value});
  }
  if(exact){scope.hits++;cache.delete(key);cache.set(key,prior);return value;}
  checkForecastBudget(forecastBudget,'board-value.forecast-cache-complete');
  scope.misses++;
  if(cache.size>=512)cache.delete(cache.keys().next().value);
  cache.set(key,{cards,value,rawInput:input});return value;
}
// The bundled catalog is static. Resolve its golden aliases once instead of
// scanning every profile for every unit in every projected board evaluation.
// Custom catalogs still use a fresh scan, including their first-match order.
const defaultGoldenIds=new Map();
for(const [id,profile]of Object.entries(defaultCatalog.cards||{}))
  if(!defaultGoldenIds.has(profile.goldenId))defaultGoldenIds.set(profile.goldenId,id);

// 语义库里的效果标签（懒加载，避免每个 board 评估都读一次 JSON）。
let SEMANTICS = null;
function semanticsOf(cardId) {
  if (SEMANTICS === null) {
    try { SEMANTICS = require('../data/card-semantics.json').cards || {}; }
    catch (_) { SEMANTICS = {}; }
  }
  const base = String(cardId || '').replace(/_G$/, '');
  return SEMANTICS[cardId] || SEMANTICS[base] || null;
}

function cardFor(id, context = {}) {
  if (!id) return null;
  const cards = context.cards || (context.brain && context.brain.cards);
  if (typeof cards === 'function') return cards(id) || null;
  if (cards && typeof cards.getCard === 'function') return cards.getCard(id, false) || null;
  if (cards instanceof Map) return cards.get(id) || null;
  if (Array.isArray(cards)) return cards.find(c => c.id === id) || null;
  if (cards && cards[id]) return cards[id];
  return context.brain && typeof context.brain.card === 'function' ? context.brain.card(id) : null;
}

function canonicalId(id, catalog = defaultCatalog) {
  if(catalog===defaultCatalog)return defaultGoldenIds.has(id)?defaultGoldenIds.get(id):String(id||'').replace(/_G$/,'');
  for (const [base, profile] of Object.entries(catalog.cards || {})) {
    if (profile.goldenId === id) return base;
  }
  return String(id || '').replace(/_G$/, '');
}

function racesOf(e, context) {
  if (typeof context.racesFor === 'function') return context.racesFor(e.cardId) || [];
  if (context.brain && typeof context.brain.races === 'function') return context.brain.races(e.cardId) || [];
  const c = cardFor(e.cardId, context);
  return c ? c.races || (c.race ? [c.race] : []) : [];
}

function capabilityCoverage(required, capabilities = {}) {
  const supported = [], unsupported = [], unknown = [];
  for (const name of required) {
    const value = capabilities instanceof Map ? capabilities.get(name) : capabilities[name];
    if (value === true || value?.status === 'supported' || value?.coverage === 'verified') supported.push(name);
    else if (value === false || value?.status === 'unsupported') unsupported.push(name);
    else unknown.push(name);
  }
  return { supported, unsupported, unknown,
    ratio: required.length ? supported.length / required.length : 1,
    complete: unsupported.length === 0 && unknown.length === 0 };
}

function effectVerified(id, context) {
  const evidence = context.effectEvidence?.[id];
  return !!(context.patch && evidence?.status === 'verified' && evidence.patch === context.patch && evidence.source);
}

function profileIssue(id, context, catalog = defaultCatalog) {
  if (effectVerified(id, context)) return null;
  const profile = catalog.cards?.[id], card = cardFor(id, context);
  if (!profile || !card) return null;
  if (typeof card.text === 'string' && card.text !== profile.localText) return `effect-text-changed:${id}`;
  if (card.tags && Object.keys(profile.localTags || {}).some(key => card.tags[key] !== profile.localTags[key])) {
    return `effect-tags-changed:${id}`;
  }
  return profile.conflict ? `effect-conflict:${id}` : null;
}

function keyword(e, key, context) {
  if (e.tags && Object.prototype.hasOwnProperty.call(e.tags, key)) return !!e.tags[key];
  if (Object.prototype.hasOwnProperty.call(e, key)) return !!e[key];
  return (cardFor(e.cardId, context)?.mechanics || []).includes(key);
}

function verifiedRoaringBuff(entity, context) {
  return require('./combat-growth').roaringBuff(entity,{cardFor:id=>cardFor(id,context),playerId:context.playerId});
}

function verifiedPoetMultiplier(entity, context) {
  if(entity?.tags?.SILENCED||entity?.tags?.DORMANT)return 0;
  if (canonicalId(entity?.cardId, context.catalog || defaultCatalog) !== 'BG29_813') return 0;
  const printed = cardFor(entity.cardId, context);
  const normal = '<b>圣盾</b>。相邻的龙可永久保留战斗阶段获得的<b><b>额外关键词</b></b>和属性值。';
  const golden = '<b>圣盾</b>。相邻的龙可永久保留战斗阶段获得的<b><b>额外关键词</b></b>和双倍属性值。';
  return entity.cardId === 'BG29_813' && printed?.text === normal ? 1
    : entity.cardId === 'BG29_813_G' && printed?.text === golden ? 2 : 0;
}

function body(e, context, unknown) {
  // Current entity values are authoritative. Printed stats are an explicit
  // lower-information fallback, never proof that the unit has no buffs.
  const c = cardFor(e.cardId, context);
  // 三级兜底：运行时实体 tag → 卡库 printed → 语义库 printed。
  // 第三级是 2026-10-20 新加的：local-box-cards.json 里一个 attack/health
  // 都没有，语义库现在从 Firestone dump 灌了全量（池内 2052/2165 张，
  // 剩下 113 张是法术/宝藏，本来就没有身材）。没有这一级时，
  // 任何"实体身材还没读到"的瞬间（买牌预览、手牌、商店卡）都会被算成 0/0，
  // 一张 6/7 的六本核心在估值里等于白板 —— 这是"中期啥都不干"的一个来源。
  const fallback = (field) => {
    if (finite(c?.[field])) return c[field];
    const sem = semanticsOf(e.cardId);
    return sem && finite(sem[field]) ? sem[field] : 0;
  };
  let attack = e.tags?.ATK ?? e.attack;
  let health = e.tags?.HEALTH ?? e.health;
  if (!finite(attack)) { unknown.add(`attack:${entityId(e) ?? e.cardId}`); attack = fallback('attack'); }
  if (!finite(health)) { unknown.add(`health:${entityId(e) ?? e.cardId}`); health = fallback('health'); }
  const damage = e.tags?.DAMAGE ?? e.damage ?? 0;
  const a = Math.max(0, attack), h = Math.max(0, health - (finite(damage) ? damage : 0));
  let value = (a + h + 2 * Math.sqrt(a * h)) / 16;
  if (keyword(e, 'DIVINE_SHIELD', context)) {
    const shieldValue=0.12*a+0.2;
    value += shieldValue;
    // Live DIVINE_SHIELD is the hit capacity, not always a Boolean. Extra
    // combat hits have uncertain delivery: use a bounded, explicitly
    // uncalibrated prior, not guaranteed attack or permanent growth.
    const hits=e.tags?.DIVINE_SHIELD,used=Object.hasOwn(e.tags||{},'DIVINE_SHIELD_DAMAGE')?e.tags.DIVINE_SHIELD_DAMAGE:0;
    if(context.phase==='recruit'&&Number.isSafeInteger(hits)&&hits>1
      &&Number.isSafeInteger(used)&&used>=0&&used<hits
      &&_reqDataCurrentVisibleState().currentTag(e,'DIVINE_SHIELD')
      &&(!Object.hasOwn(e.tags,'DIVINE_SHIELD_DAMAGE')||_reqDataCurrentVisibleState().currentTag(e,'DIVINE_SHIELD_DAMAGE'))){
      const extra=Math.min(2,Math.max(0,hits-used-1));
      if(extra){value+=shieldValue*.25*extra;unknown.add('multiple-shield-combat-utility-uncalibrated');}
    }
  }
  if (keyword(e, 'WINDFURY', context)) value += 0.07 * a;
  if (keyword(e, 'REBORN', context)) value += (a + 1) / 20;
  // 嘲讽：保护后排的实际价值，一直没进估值（2026-10-20 补）。
  // 它不产生伤害，作用是"让对方的攻击打在它身上"，所以按生命计价而不是攻击；
  // 场面越靠后（后排越值钱）系数越高，但没有对手信息时只给保守值。
  if (keyword(e, 'TAUNT', context)) {
    const backline = Math.min(3, (context?.boardSize ?? 7) - 1);
    value += 0.06 * h + 0.03 * backline;
  }
  // 硬解（消灭/摧毁）：伤害会被圣盾、护甲、复生吃掉，硬解不会。
  // 它的价值完全取决于"对方有多大" —— 对手全场最大身材越高，这张牌越值。
  // 没有对手信息时给一个保守底值，不至于让带硬解的牌跟白板同分。
  const sem = semanticsOf(e.cardId);
  if (sem && Array.isArray(sem.effects) && sem.effects.includes('destroy')) {
    const threat = context.opponentThreat;
    const maxStat = Number.isFinite(threat?.maxStat) ? threat.maxStat : 0;
    value += 0.5 + Math.min(2.5, maxStat / 200);
    if (threat && threat.ageRounds <= 3) unknown.add('opponent-board-historical');
  }
  if (keyword(e, 'VENOMOUS', context) || keyword(e, 'POISONOUS', context)) {
    value += 0.65 + Math.min(1.5, h / 30); // survivability controls delivery
    const threat = context.opponentThreat;
    if (threat && threat.maxStat >= 200 && threat.ageRounds <= 3) {
      // One lethal hit can answer a giant body, but a shielded giant first
      // needs a separate hit. Older sightings and non-next opponents matter less.
      const shieldedOnly = threat.giantCount > 0
        && threat.shieldedGiantCount >= threat.giantCount;
      const freshness = Math.max(0.4, 1 - 0.2 * threat.ageRounds);
      value += Math.min(10, 2.5 * Math.log2(threat.maxStat / 150))
        * (shieldedOnly ? 0.45 : 1) * (threat.isNext ? 1 : 0.5) * freshness;
      unknown.add('opponent-board-historical');
    }
    unknown.add('opponent-targets');
  }
  return { value, attack: a, health: h };
}

function currentIdentity(e,context,unknown,catalog=context.catalog||defaultCatalog){
    const id = canonicalId(e.cardId, catalog), c = cardFor(id, context);
    if (catalog.cards?.[id] && c?.isBaconPool !== true) unknown.add(`pool:${id}`);
    const issue = profileIssue(id, context, catalog);
    if (issue) unknown.add(issue);
    if (issue && !issue.startsWith('effect-conflict:')) return null;
    // This entity is already in our live board or hand. Older installed cards
    // can lack isBaconPool even when the game has dealt them. Keep that pool
    // uncertainty, but do not erase an observed engine from board valuation.
    return c?.isBaconPool !== false && c?.type === 'Minion' ? id : null;
  
}

const amberIds = new Set(['BG24_500', 'BG24_500_G']);
const amberEffects = new Map();
function currentCyborgShieldAttack(board,context){
  const activity=_reqDataCurrentActivity(),facts=_modDataCardCatalog.records;
  const providers=board.filter(unit=>{
    if(!['BG25_043','BG25_043_G'].includes(unit.cardId)||unit.tags?.CONTROLLER!==context.playerId
      ||!(unit.tags.HEALTH>(unit.tags.DAMAGE??0)))return false;
    const fact=facts[unit.cardId],card=cardFor(unit.cardId,context);
    return card?.dbfId===fact.identity.dbfId&&card.text===fact.printed.text
      &&activity.read(unit,'SILENCED').value===false&&activity.read(unit,'DORMANT').value===false;
  });
  return require('../engine/adapters/engine-recruit-keyword-adapter').cyborgAttackBonus(providers);
}
function amberStartValue(board, context, unknown, cyborgBonus) {
  const guardians = board.filter(unit => amberIds.has(unit.cardId));
  if (!guardians.length) return null;
  const get = id => cardFor(id, context), types = require('../data/current-effective-races'),
    activity = _reqDataCurrentActivity(), facts = _modDataCardCatalog.records;
  const roster = board.filter(unit => unit.tags?.CONTROLLER === context.playerId
    && !unit.tags.DORMANT && unit.tags.HEALTH > (unit.tags.DAMAGE ?? 0));
  const typed = roster.map(unit => ({unit, races: types.read(unit, context, get)?.races}));
  if (typed.some(row => !row.races)) return null;
  const dragons = typed.filter(row => row.races.some(type => type === 'DRAGON' || type === 'ALL'));
  const retain = bvCombatGrowth().recruitRetentionFor(board, get);
  let strongest = null;
  for (const source of guardians) {
    const cid = source.cardId, card = get(cid), template = facts[cid].printed.templateText;
    if (!roster.includes(source) || card?.dbfId !== facts[cid].identity.dbfId || card.text !== template
      || activity.read(source, 'SILENCED').value !== false
      || activity.read(source, 'DORMANT').value !== false) continue;
    if (!amberEffects.has(cid)) {
      const ir = require('../data/effect-semantics').compileEffect(cid);
      amberEffects.set(cid, ir.semanticStatus === 'resolved' ? ir.effects.find(effect => effect.operation === 'add-stats') : null);
    }
    const effect = amberEffects.get(cid);
    if (!effect) continue;
    const attack = effect.attack.value, health = effect.health.value;
    const rendered = template.replace('{0}', String(attack)).replace('{1}', String(health));
    if ([source.tags.CARDTEXT, source.cardText].some(text => text != null && text !== template && text !== rendered)) continue;
    const targets = dragons.filter(row => row.unit !== source);
    if (targets.some(({unit}) => !Number.isFinite(unit.tags.ATK))) continue;
    const options = targets.map(({unit}) => {
      const shielded = keyword(unit, 'DIVINE_SHIELD', context);
      const multiplier = retain(unit, true), combatMultiplier = Math.max(1, multiplier);
      const base = body(unit, context, unknown).value;
      const next = {...unit, tags: {...unit.tags, ATK: unit.tags.ATK + attack * combatMultiplier + (shielded?0:cyborgBonus),
        HEALTH: unit.tags.HEALTH + health * combatMultiplier,
        DIVINE_SHIELD: shielded ? unit.tags.DIVINE_SHIELD ?? 1 : 1}};
      const lasting = multiplier ? {...unit, tags: {...unit.tags,
        ATK: unit.tags.ATK + attack * multiplier, HEALTH: unit.tags.HEALTH + health * multiplier,
        ...(shielded ? {} : {DIVINE_SHIELD: 1})}} : unit;
      return {entityId: entityId(unit), shielded, value: body(next, context, unknown).value - base,
        retainedValue: multiplier ? body(lasting, context, unknown).value - base : 0};
    });
    const count = Math.min(effect.targets.count, options.length);
    if (!count) continue;
    // Price one trigger using the known target priority. The simulator owns the
    // later random picks and overlapping effects from separate sources.
    const minimum = field => options.toSorted((a,b) => Number(a.shielded) - Number(b.shielded) || a[field] - b[field])
      .slice(0, count).reduce((sum, row) => sum + row[field], 0);
    const value = minimum('value'), retainedValue = minimum('retainedValue') * .5;
    if (!strongest || value + retainedValue > strongest.value + strongest.retainedValue) strongest = {
      sourceEntityId: entityId(source), sourceCardId: cid, eligibleTargets: options.map(row => row.entityId),
      targetCount: count, keywords: ['DIVINE_SHIELD'], attack, health, value, retainedValue,
      scope: 'one-combat-start-trigger; lower bound across current target choices', actualGainConfirmed: false,
    };
  }
  return strongest;
}

const deathrattleShieldIds = new Set(['BGS_040', 'TB_BaconUps_154']);
const deathrattleShieldRules = new Map();
function deathrattleShieldValue(board, context, unknown, amber, cyborgBonus) {
  const sources = board.filter(unit => deathrattleShieldIds.has(unit.cardId));
  if (!sources.length) return null;
  const get = id => cardFor(id, context), types = require('../data/current-effective-races'),
    activity = _reqDataCurrentActivity(), facts = _modDataCardCatalog.records;
  const roster = board.filter(unit => unit.tags?.CONTROLLER === context.playerId
    && !unit.tags.DORMANT && unit.tags.HEALTH > (unit.tags.DAMAGE ?? 0));
  const typed = roster.map(unit => ({unit, races: types.read(unit, context, get)?.races}));
  const unshielded = typed.filter(({unit, races}) => races?.some(type => type === 'DRAGON' || type === 'ALL')
    && !keyword(unit, 'DIVINE_SHIELD', context) && Number.isFinite(unit.tags.ATK));
  const aliveRepeats=roster.filter(unit=>['SILENCED','DORMANT'].every(tag=>activity.read(unit,tag).value===false)),
    native=require('./sdk-end-turn').sdk(context).deathrattleEffects,
    repeats=native.computeDeathrattleMultiplier(aliveRepeats,{trinkets:[]},{},{anomalies:[]});
  const amberTargets = new Set(amber?.eligibleTargets ?? []);
  let strongest = null;
  for (const source of sources) {
    const cid = source.cardId, card = get(cid), template = facts[cid].printed.templateText;
    if (!roster.includes(source) || card?.dbfId !== facts[cid].identity.dbfId || card.text !== template
      || activity.read(source, 'SILENCED').value !== false || activity.read(source, 'DORMANT').value !== false
      || [source.tags.CARDTEXT, source.cardText].some(text => text != null && text !== template)) continue;
    if (!deathrattleShieldRules.has(cid)) {
      const ir = require('../data/effect-semantics').compileEffect(cid);
      deathrattleShieldRules.set(cid, ir.semanticStatus === 'resolved'
        ? ir.effects.find(effect => effect.operation === 'grant-keyword' && effect.trigger === 'deathrattle') : null);
    }
    const effect = deathrattleShieldRules.get(cid);
    if (!effect) continue;
    const targets = unshielded.filter(row => row.unit !== source);
    // An earlier random shield may cover any of these Dragons. Subtract
    // the maximum overlap before pricing new shields for one deathrattle.
    const overlap = Math.min(amber?.targetCount ?? 0, targets.filter(({unit}) => amberTargets.has(entityId(unit))).length);
    const targetCount = Math.min(effect.targets.count * repeats, targets.length - overlap);
    if (!targetCount) continue;
    const premiums = targets.map(({unit}) => body({...unit,tags:{...unit.tags,DIVINE_SHIELD:1,ATK:unit.tags.ATK+cyborgBonus}},context,unknown).value
      - body(unit,context,unknown).value);
    const value = premiums.sort((a,b) => a-b).slice(0,targetCount).reduce((a,b) => a+b,0);
    if (!strongest || value > strongest.value) strongest = {
      sourceEntityId:entityId(source),sourceCardId:cid,eligibleTargets:targets.map(({unit})=>entityId(unit)),
      targetCount,deathrattleRepeats:repeats,keywords:[effect.keyword],value,
      scope:'deathrattle-if-current-repeat-sources-and-unshielded-dragons-survive',actualGainConfirmed:false,
    };
  }
  return strongest;
}

// One current-combat calculation serves full valuation and resource-use
// comparisons. The latter does not need route, economy or future-cycle scores.
function currentCombatValue(board,context,unknown,ids){
  const result={tempo:board.reduce((sum,e)=>sum+body(e,context,unknown).value,0)};
  const handCombat=bvHandCombat().project(board,context);
  if(handCombat.status==='modeled'){
    const initial=handCombat.board.reduce((n,e)=>n+body(e,context,unknown).value,0),
      rally=handCombat.rallyBoard.reduce((n,e)=>n+body(e,context,unknown).value,0);
    result.tempo+=initial-result.tempo+Math.max(0,rally-initial)*.5;
    result.handCombatDetail=handCombat;
    for(const reason of handCombat.unknown)unknown.add(reason);
    unknown.add('hand-payoff-other-combat-effects');
  }else if(handCombat.status==='observation-boundary')unknown.add(handCombat.reason);
  const summons=ids.filter(id=>['BG31_803','BG31_801','BG31_809','BG36_209'].includes(id)).length;
  let summonEvents=0;
  if(summons){
    const observed=bvGlobalInfo().select(context);
    let attack = observed?.BeetleAttackBuff??context.counters?.beetleAttack, health = observed?.BeetleHealthBuff??context.counters?.beetleHealth;
    if (!finite(attack)) { unknown.add('counters.beetleAttack'); attack = Math.max(0,context.flags?.nativeBeetleGrowthFloor?.BeetleAttackBuff||0); }
    if (!finite(health)) { unknown.add('counters.beetleHealth'); health = Math.max(0,context.flags?.nativeBeetleGrowthFloor?.BeetleHealthBuff||0); }
    // Missing global bonuses contribute no bonus, but retain known base bodies
    // and an unknown marker. This is a lower bound, not an asserted zero count.
    summonEvents = summons + ids.filter((id, i) => ['BG31_803', 'BG31_801', 'BG31_809', 'BG36_209'].includes(id)
      && keyword(board[i], 'REBORN', context)).length;
    result.tempo += summonEvents * (4 + Math.max(0, attack) + Math.max(0, health)) / 10;
  }
  const combatGiftDetail=[];
  let combatGiftSlots=Math.max(0,Math.min(7,Number.isSafeInteger(context.boardMax)?context.boardMax:7)-board.length);
  const startRepeat=combatStartRepeat(context);
  let combatShadow=null;
  const ensureShadow=()=>combatShadow??(combatShadow=board.map(e=>({...e,tags:{...e.tags}})));
  const combatTimepieceDetail=[];
  const timepieces=context.excludeCombatTimepiece?[]:(context.trinkets||[]).filter(e=>{
    if(e.cardId!=='BG30_MagicItem_995'||e.tags?.CONTROLLER!==context.playerId||e.tags?.BACON_TRINKET!==1
      ||!bvVisible().visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return false;
    const c=cardFor(e.cardId,context);
    return timepiece.definition(c);
  });
  for(const source of timepieces){
    const shadow=ensureShadow();
    for(let i=0;i<shadow.length;i++){
      const prior=shadow[i],attack=prior.tags?.ATK,health=prior.tags?.HEALTH;
      if(!Number.isSafeInteger(attack)||attack<0||!Number.isSafeInteger(health)||health<0)continue;
      const healthGain=timepiece.healthForAttack(attack)*(startRepeat?2:1);
      if(!Number.isSafeInteger(health+healthGain)||!healthGain)continue;
      const next={...prior,tags:{...prior.tags,HEALTH:health+healthGain}},
        value=Math.max(0,body(next,context,unknown).value-body(prior,context,unknown).value);
      shadow[i]=next;result.tempo+=value;
      combatTimepieceDetail.push({sourceEntityId:entityId(source),recipientEntityId:entityId(board[i]),healthGain,value,
        repeatSource:startRepeat?'BG32_MagicItem_365':null,scope:'conditional-combat-health',actualGainConfirmed:false});
      unknown.add('combat-timepiece-conditional-on-other-triggers-and-order');
    }
  }
  const combatStartKeywords=[];
  const cyborgBonus=currentCyborgShieldAttack(board,context);
  const water=(context.heroPowers?.length||context.auras?.length||context.invocationPreview)
    &&require('./invocation-choice').waterTarget(board,context,id=>cardFor(id,context));
  if(water){
    const {source,targetIndex}=water,shadow=ensureShadow(),prior=shadow[targetIndex];
    const granted=['DIVINE_SHIELD','TAUNT'].filter(key=>!keyword(prior,key,context));
    if(granted.length){
      const attack=prior.tags?.ATK??prior.attack;
      const next={...prior,tags:{...prior.tags,...Object.fromEntries(granted.map(key=>[key,1])),
        ...(cyborgBonus&&granted.includes('DIVINE_SHIELD')&&finite(attack)?{ATK:attack+cyborgBonus}:{})}};
      const value=body(next,context,unknown).value-body(prior,context,unknown).value;
      shadow[targetIndex]=next;result.tempo+=value;
      combatStartKeywords.push({sourceEntityId:entityId(source)??null,sourceCardId:source.cardId,
        targetEntityId:entityId(prior),keywords:granted,value,scope:'conditional-combat-start-keywords',actualGainConfirmed:false});
      unknown.add('combat-start-keywords-conditional-on-trigger-order');
    }
  }
  const amber = amberStartValue(combatShadow ?? board, context, unknown, cyborgBonus);
  if (amber) {
    result.tempo += amber.value;
    combatStartKeywords.push(amber);
  }
  const combatStartStatsDetail=[], combatStartRetention=[];
  if(context.heroPowers?.length||context.trinkets?.length){
    const combatStartExtras=require('./combat-start-effects').evaluateCombatStart({
      board,shadow:combatShadow,ensureShadow,context,
      cardFor:id=>cardFor(id,context),
      bodyValue:(unit,ctx,unk)=>body(unit,ctx,unk),
      keyword:(unit,key,ctx)=>keyword(unit,key,ctx),
      cyborgBonus,startRepeat,
    });
    result.tempo+=combatStartExtras.tempoDelta;
    combatStartKeywords.push(...combatStartExtras.keywords);
    combatStartStatsDetail.push(...combatStartExtras.stats);
    combatStartRetention.push(...combatStartExtras.retainedGrowth);
    combatStartExtras.unknown.forEach(reason=>unknown.add(reason));
  }
  if(combatGiftSlots&&Number.isSafeInteger(context.playerId))for(let i=0;i<board.length;i++){
    const unit=board[i];
    if(!combatGiftSlots)break;
    if(!unit.enchantments?.some(e=>e.cardId==='BG36_MidGameEffect_000t90e'))continue;
    const source=bvSpellSiphon().currentCombatCopy(unit,context.playerId,id=>cardFor(id,context));
    if(!source)continue;
    const shadow=ensureShadow();
    const value=body(shadow[i],context,unknown).value;
    if(!finite(value)||value<=0)continue;
    const copies=Math.min(combatGiftSlots,startRepeat?2:1);
    for(let i=0;i<copies;i++)combatGiftDetail.push({...source,value,triggerIndex:i+1,
      repeatSource:i?'BG32_MagicItem_365':null,unpriced:'combat-start-order-aura-removal-and-other-summons'});
    result.tempo+=value*copies;combatGiftSlots-=copies;
    unknown.add('combat-copy-conditional-on-open-slot-and-trigger-order');
  }
  const combatSummonHeroPowers=context.heroPowers?.length
    ?require('./combat-summon-hero-power').evaluateCombat(combatShadow??board,context,{
      cardFor:id=>cardFor(id,context),
      bodyValue:(unit,boardSize)=>body(unit,{...context,boardSize},unknown).value,
      openSlots:combatGiftSlots})
    :null;
  if(combatSummonHeroPowers?.entries?.length){
    result.tempo+=combatSummonHeroPowers.total;
    combatGiftSlots=Math.max(0,combatGiftSlots-combatSummonHeroPowers.slotsConsumed);
    combatSummonHeroPowers.unknown.forEach(reason=>unknown.add(reason));
  }
  const combatLeftGiftDetail=[];
  if(Number.isSafeInteger(context.playerId))for(let i=1;i<board.length;i++){
    const unit=board[i];
    if(!unit.enchantments?.some(e=>e.cardId==='BG36_MidGameEffect_000t9e2'))continue;
    const shadow=ensureShadow(),left=shadow[i-1];
    const source=bvSpellSiphon().currentCombatLeftAttack(unit,context.playerId,id=>cardFor(id,context));
    const attack=left.tags?.ATK,own=shadow[i].tags?.ATK;
    if(!source||!Number.isSafeInteger(attack)||attack<0||!Number.isSafeInteger(own)||own<0
      ||!bvVisible().currentTag(board[i-1],'ATK'))continue;
    const attackGain=attack*(startRepeat?2:1);
    if(!Number.isSafeInteger(attackGain)||!Number.isSafeInteger(own+attackGain)||!attackGain)continue;
    const prior=shadow[i],next={...prior,tags:{...prior.tags,ATK:own+attackGain}},
      value=Math.max(0,body(next,context,unknown).value-body(prior,context,unknown).value);
    shadow[i]=next;result.tempo+=value;
    combatLeftGiftDetail.push({...source,leftEntityId:entityId(board[i-1]),attackGain,value,
      repeatSource:startRepeat?'BG32_MagicItem_365':null,unpriced:'other-combat-start-effects-and-opponent-order'});
    unknown.add('combat-left-attack-conditional-on-trigger-order-and-survival');
  }
  const cgMod=bvCombatGrowth();
  const attackPreparations=(context.heroPowers?.length||context.auras?.length||context.combatSecrets?.length
    ||context.invocationPreview||board.some(e=>e.enchantments?.some(m=>m.cardId==='BG36_MidGameEffect_000t71e')))
    ?cgMod.attackPreparations(board,context,id=>cardFor(id,context)).map(prepared=>{
      const e=board.find(e=>entityId(e)===prepared.targetEntityId),
        value=prepared.usefulBefore===prepared.usefulAfter?0
          :body({...e,tags:{...e.tags,ATK:prepared.usefulAfter}},context,unknown).value
           -body({...e,tags:{...e.tags,ATK:prepared.usefulBefore}},context,unknown).value;
      result.tempo+=value;
      return {...prepared,value};
    }):[];
  if(attackPreparations.length)unknown.add('combat-attack-delivery-and-opponent-growth-unobserved');
  const combatGrowth=board.some(e=>cgMod.IDS.has(e.cardId))
    ?cgMod.combatGrowthOpportunity(board,{...context,cardFor:id=>cardFor(id,context),playerId:context.playerId})
    :{events:[],unknown:[],scope:'conditional-combat-growth'};
  const startSources=new Map();
  for(const event of combatGrowth.events)if(event.phase==='start-of-combat'){
    if(!startSources.has(event.sourceEntityId))startSources.set(event.sourceEntityId,[]);
    startSources.get(event.sourceEntityId).push(event);
  }
  if(startSources.size){
    const shadow=ensureShadow();
    for(const sourceEvents of startSources.values())for(let repeat=0;repeat<(startRepeat?2:1);repeat++)for(const event of sourceEvents){
      const index=board.findIndex(e=>entityId(e)===event.targetEntityId),prior=shadow[index],
        next={...prior,tags:{...prior.tags,ATK:prior.tags.ATK+event.combatAttack,HEALTH:prior.tags.HEALTH+event.combatHealth}},
        value=body(next,context,unknown).value-body(prior,context,unknown).value;
      shadow[index]=next;result.tempo+=value;
      combatStartStatsDetail.push({...event,pair:[event.attack,event.health],attackGain:event.combatAttack,healthGain:event.combatHealth,value,
        triggerIndex:repeat+1,repeatSource:repeat?'BG32_MagicItem_365':null,
        scope:'conditional-combat-start-stats',actualGainConfirmed:false});
    }
  }
  combatGrowth.unknown.forEach(reason=>unknown.add(reason));
  if(combatStartStatsDetail.length)unknown.add('combat-start-stats-conditional-on-other-triggers-and-order');
  const combatStartDamage = require('./combat-start-effects').friendlyStartDamage({
    board, ensureShadow, context, cardFor: id => cardFor(id, context), bodyValue: body, keyword, startRepeat,
  });
  if (combatStartDamage) {
    result.tempo += combatStartDamage.tempoDelta;
    combatStartDamage.unknown.forEach(reason => unknown.add(reason));
  }
  const combatDeathrattleKeywords=deathrattleShieldValue(combatShadow ?? board,context,unknown,amber,cyborgBonus);
  if(combatDeathrattleKeywords){
    result.tempo+=combatDeathrattleKeywords.value;
    unknown.add('combat-deathrattle-keywords-dependent-on-death-and-target-survival');
  }
  return {...result,summonEvents,combatGiftDetail,combatLeftGiftDetail,combatTimepieceDetail,combatStartStatsDetail,combatStartKeywords,combatStartRetention,combatDeathrattleKeywords,attackPreparations,combatGrowth,
    ...(combatSummonHeroPowers?.entries?.length?{combatSummonHeroPowers:combatSummonHeroPowers.entries}:{}),
    ...(combatStartDamage ? { combatStartDamage } : {}), combatStartStatRepeats:startRepeat?2:1};
}

function evaluateCurrentCombat(board=[],context={}){
  checkForecastBudget(context.forecastBudget,'board-value.current-combat');
  const unknown=new Set(),ids=board.map(e=>currentIdentity(e,context,unknown));
  return currentCombatValue(board,context,unknown,ids);
}
function evaluateBoardTempo(board,context){return evaluateCurrentCombat(board,context).tempo;}

function deityAssetWeight(units,context){
  if(units.some(e=>cardFor(e.cardId,context)?.mechanics?.includes('BACON_OLD_GOD')))return 0;
  const count=units.filter(e=>e.tags?.CONTROLLER===context.playerId&&racesOf(e,context).some(r=>r==='ABERRATION'||r==='ALL')).length;
  return .025*Math.min(1,count/4);
}
function deityAssetValue(units,context,deity=context.deity){
  if(!_reqDeityState().deityReady(deity)||deity.playerId!==context.playerId)return 0;
  return Math.sqrt(deity.attack*deity.health)*deityAssetWeight(units,context);
}

function scoreBoard(board, context, {onKnownEndTurn} = {}) {
  checkForecastBudget(context.forecastBudget,'board-value.begin');
  const catalog = context.catalog || defaultCatalog;
  const unknown = new Set();
  const heldResourceClaims=new Set();
  if (!context.patch || !context.cardsPatch) unknown.add('patch');
  const hand = context.hand || [];
  const active=e=>currentIdentity(e,context,unknown,catalog);
  const ids = board.map(active), handIds = hand.map(active);
  const count = id => ids.filter(x => x === id).length;
  const has = id => ids.includes(id);
  const opportunity = key => {
    const n = context.opportunities?.[key];
    if (!finite(n) || n < 0) { unknown.add(`opportunities.${key}`); return 0; }
    return clamp(n, 0, 30);
  };
  const coefficient = id => catalog.cards?.[id]?.conflict && !effectVerified(id, context) ? 0.25 : 1;
  const result = { tempo: 0, growth: 0, economy: 0, combo: 0, risk: 0, nextEndTurn: 0, futureEndTurn: 0, futureTurnStart: 0, endTurnResources: 0, deityAsset: 0 };
  const horizon = finite(context.survivalTurns) ? clamp(context.survivalTurns, 0, 6)
    : finite(context.health) && context.health <= 10 ? 1 : 2;
  const growthHorizon=Math.min(3,horizon);
  const scheduledIncomeDetail=require('./scheduled-trinket-income').forecast({...context,board},
    {cardFor:id=>cardFor(id,context),horizon:growthHorizon});
  const storedDeityValue=(units,deity)=>deityAssetValue(units,context,deity);
  const handStatGain=(before,after)=>before.reduce((gain,old)=>{
    const next=after.find(e=>entityId(e)===entityId(old));
    return gain+(next&&cardFor(old.cardId,context)?.type==='Minion'
      ?Math.max(0,body(next,context,unknown).value-body(old,context,unknown).value):0);
  },0);
  const generatedEndTurnCards=cycle=>{
    const ids=new Set(cycle.events.filter(e=>['sdk-end-turn','end-turn-copy'].includes(e.trigger)&&e.generatedCards)
      .map(e=>e.targetId));
    return cycle.nextState.hand.filter(e=>ids.has(entityId(e)));
  };
  const generatedUseOptions=()=>({
    cards:typeof context.cards?.getCard==='function'?context.cards:context.brain?.cards,
    forecastBudget:context.forecastBudget,valueBoard:units=>units.reduce((n,e)=>n+body(e,{...context,boardSize:units.length},unknown).value,0)
  });
  const generatedKnownUses=(cycle,generated,options,quantityCount=generated.length)=>{
    const price=({spells,minions})=>{
      const valuedMinionIds=new Set(minions.deployments.map(row=>row.entityId)),
        quantityValue=(quantityCount-spells.uses.filter(use=>use.replacesQuantityPrior).length-valuedMinionIds.size)*.25,
        trinketBonus=require('./end-turn-trinket-resources').generatedBonusValue(cycle,id=>cardFor(id,context),valuedMinionIds);
      return {quantityValue,trinketBonus,value:quantityValue+trinketBonus+spells.value+minions.value};
    };
    const known=require('./end-turn-known-spell-use').compareWithRefill(cycle.nextState,generated,{
      ...options,projectUse:input=>endTurnForecast(context,'forecastKnownSpellUse',input,
        {cards:options.cards,forecastBudget:context.forecastBudget}),
    },cycle.events,proposal=>price(proposal).value);
    for(const reason of known.spells.unpriced)unknown.add(reason);
    return {...known,...price(known)};
  };
  const knownUseDetail=({spells,minions,order,quantityValue,trinketBonus})=>({
    generatedQuantityValue:quantityValue,generatedTrinketBonusValue:trinketBonus,
    generatedKnownMinionUseValue:minions.value,generatedKnownSpellUseValue:spells.value,
    generatedKnownMinionUse:minions.deployments.length?minions:undefined,
    generatedKnownSpellUse:spells.uses.length||spells.unpriced.length||spells.comparisonComplete===false?spells:undefined,
    generatedRecruitOrder:order,
  });
  const generatedResourceValue=cycle=>{
    const generated=generatedEndTurnCards(cycle),options=generatedUseOptions(),{cards}=options,
      magnetic=require('./magnetic-effects').conditionalResourceUse(cycle.nextState,generated,options),
      gems=require('./activation-gem-payout').generatedPotential(cycle.nextState,generated,options),
      baller=require('./end-turn-baller-supply'),
      ballers=generated.some(e=>e.cardId===baller.spellId&&e.tags?.ZONE==='HAND')
        ?baller.valueUse(endTurnForecast(context,'forecastBallerSupplyUse',
          {next:cycle.nextState,generated,events:cycle.events},{cards,forecastBudget:context.forecastBudget}),options)
        :baller.conditionalUse(cycle.nextState,generated,options,cycle.events),
      transfers=_reqEndTurnCycle().gemTransfer.conditionalUse(cycle.nextState,generated,options),
      known=generatedKnownUses(cycle,generated,options);
    return {value:known.value+magnetic.value+gems.value+ballers.value+transfers.value,magnetic,gems,ballers,transfers,known};
  };
  const ownedHandConsumed=(before,after)=>before.filter(old=>!after.some(e=>entityId(e)===entityId(old))).length;
  // These entries ATTRIBUTE existing terms; they never add another reward.
  // A locally bound source/trigger/recipient need not wait for a whole guide.
  // Payment, combat survival and next-round resources remain conditional.
  const localPotential=[];
  const addLocalPotential=(component,value,detail)=>{
    result[component]+=value;
    if(value>0&&detail.parametersCurrent!==false)localPotential.push({component,value,...detail,
      certainty:'conditional-opportunity',actualGainConfirmed:false});
  };
  let nextEndTurnDetail = null;
  let endTurnCycleDetail = null;
  let futureEndTurnDetail = null;
  let futureTrinketDetail = null;
  let season15EndTurnEconomy = null;
  if (context.brain?.experiment?.endTurnStrategy !== false && context.projectEndTurn !== false) {
    if (context.heroPowers?.some(power => power.cardId === require('./cthun-growth').POWER)) {
      const { passiveEndTurn } = require('./cthun-growth');
      for (const growth of passiveEndTurn({ ...context, board }, id => cardFor(id, context))) {
        addLocalPotential('nextEndTurn', growth.value, growth);
      }
    }
    // Count one reward opportunity per bound gift, including dual types.
    // An existing protected arrival has priority over a new random reward.
    if(Number.isSafeInteger(context.round)&&context.round>0&&Number.isSafeInteger(context.playerId)
      &&Number.isSafeInteger(context.handMax)&&Array.isArray(hand)&&hand.length<context.handMax){
      const policy=_reqPassivePowerChoice(),window=policy.opportunityWindow(context),
        {PERIODIC_TRIBE_MINION,currentPeriodicTribeGift}=_reqSpellSiphon(),
        gifts=board.filter(unit=>unit.enchantments?.some(mark=>mark.cardId===PERIODIC_TRIBE_MINION))
          .map(unit=>currentPeriodicTribeGift(unit,context.playerId,id=>cardFor(id,context),context))
          .filter(gift=>gift?.races?.length&&window.futureTurns>=gift.observedCountdown)
          .sort((a,b)=>a.observedCountdown-b.observedCountdown);
      if(gifts.length){
        const {freeSlots,pendingCount}=require('./trinket-rule-value').protectedSpawnCapacity({...context,hand});
        for(const gift of gifts.slice(0,freeSlots-pendingCount)){
          const value=require('./minion-acquisition-native').unnamedAssetValue(1)
            *policy.delayDiscount(context.round,gift.observedCountdown);
          if(!(value>0))continue;
          addLocalPotential('economy',value,{kind:'periodic-tribe-minion-gift',...gift,
            conditions:['retain-carrier-and-gift','survive-to-observed-countdown','future-hand-capacity','observe-random-minion'],
            basis:'one discounted unnamed-minion opportunity; no future identity, arrival or current combat stats'});
          unknown.add('periodic-tribe-gift-future-countdown-and-arrival-unobserved');
        }
      }
    }
    const trinket = require('./end-turn-trinket').forecastEndTurnTrinket({
      ...context,board, trinkets: context.trinkets, playerId: context.playerId,
      heroCardId: context.heroCardId, hand, shop: context.shop,
      heroPowers: context.heroPowers, questEntities: context.questEntities,
      questRewardEntities: context.questRewardEntities,
    }, { cards:context.cards||context.brain?.cards,cardFor: id => cardFor(id, context), forecastRecipients: context.forecastRecipients,
      forecastBudget:context.forecastBudget, onKnownEndTurn });
    checkForecastBudget(context.forecastBudget,'board-value.trinket-complete');
    const nextTurnWeight=.8*Math.min(1,growthHorizon);
    const {goldUtility}=require('./value-ledger');
    const scoutTierValue=(before,after,events)=>require('./scout-sale-effect')
      .retainedTierOpportunity(before,after,events)*nextTurnWeight;
    const priceRecruitBaseIncrease=cycle=>{
      const capacityRefillGold=require('./economy-investment').nextRecruitBaseIncrease(context,cycle,context.observedRecruitBaseGold);
      return {capacityRefillGold,capacityRefillValue:goldUtility(capacityRefillGold)*nextTurnWeight};
    };
    if (trinket.status !== 'not-applicable') {
      nextEndTurnDetail = trinket;
      if(trinket.includesBoardCycle){
        const refill=priceRecruitBaseIncrease({nextState:{goldCap:trinket.projectedGoldCap},events:trinket.callbackEvents});
        const maturity=trinket.projectedBoard?scoutTierValue({...context,board},
          {board:trinket.projectedBoard,hand:trinket.projectedHand??hand,handMax:context.handMax},trinket.callbackEvents):0;
        result.endTurnResources+=refill.capacityRefillValue+maturity;
        nextEndTurnDetail={...trinket,...refill,scoutTierValue:maturity};
      }
      trinket.unknown.forEach(reason => unknown.add(reason));
      if (trinket.projectedBoard) {
        for (let i = 0; i < board.length; i++) {
          result.nextEndTurn += Math.max(0, body(trinket.projectedBoard[i], context, unknown).value
            - body(board[i], context, unknown).value);
        }
        unknown.add('end-turn-trinket-growth-not-yet-observed');
        if(trinket.projectedHand)result.endTurnResources+=handStatGain(hand,trinket.projectedHand);
        // Current combat owns the first payout. Later retained-roster deltas
        // keep each source's rule: only Gauntlet doubles, other current
        // retained amounts stay constant without unseen casts/plays/history
        // growth; turn-local amounts require the next actual counter.
        // A typed triple preview is conditional, not an unknown recipient.
        // Its already-bound, non-interacting stat cohort can retain the same
        // payout on later survived turns. Do not erase all future growth only
        // because the new golden's real entity ID awaits acquisition.
        const conditionalTripleRoster=trinket.status==='partial'&&trinket.unknown.length===1
          &&trinket.unknown[0]==='triple-forecast-recipient-not-yet-observed'
          &&!trinket.futureCallbacksReprojectionRequired&&!trinket.omittedCallbacks.length
          &&!_reqGoldenHammer().temporaryForms({...context,board}).length;
        if((trinket.status==='modeled'||conditionalTripleRoster)&&growthHorizon>1){
          let previous=trinket.projectedBoard,previousForecast=trinket;
          const cycles=[],futureSources=trinket.sources.filter(s=>s.amountDuration!=='current-turn'),
            futureEvents=trinket.events.filter(e=>e.amountDuration!=='current-turn'),
            boundaries=trinket.sources.filter(s=>s.amountDuration==='current-turn')
              .map(s=>'next-turn-trinket-amount-unobserved:'+s.cardId);
          boundaries.forEach(reason=>unknown.add(reason));
          for(let turn=2;turn<=Math.ceil(growthHorizon);turn++){
            checkForecastBudget(context.forecastBudget,'board-value.future-trinket');
            const multiplier=futureSources.length&&futureSources.every(s=>s.futureMultiplier===2)?2**(turn-1):1,
              weight=Math.min(1,growthHorizon-turn+1),recipients=new Map();
            for(const event of futureEvents){
              const row=recipients.get(event.targetEntityId)||{attack:0,health:0},factor=(event.futureMultiplier||1)**(turn-1);
              row.attack+=event.attack*factor;row.health+=event.health*factor;recipients.set(event.targetEntityId,row);
            }
            let next,heldGrowth=0,valuationBaseline=previous;
            if(trinket.futureCallbacksReprojectionRequired||_reqGoldenHammer().temporaryForms({...context,board}).length
              ||_reqHeroCurrentStats().temporaryStatMarks({...context,board}).length
              ||_reqHeroCurrentStats().temporaryKeywordMarks({...context,board}).length){
              const advanced=require('./end-turn-trinket').forecastRetainedTrinket({...context,board,hand},previousForecast,
                {cards:context.cards||context.brain?.cards||{getCard:id=>cardFor(id,context)},forecastBudget:context.forecastBudget});
              if(advanced.status!=='modeled'){boundaries.push(advanced.reason);break;}
              next=advanced.projectedBoard;valuationBaseline=advanced.baselineBoard??previous;
              heldGrowth=handStatGain(previousForecast.projectedHand??hand,advanced.projectedHand);
              previousForecast=advanced;
            }else next=previous.map(e=>{const r=recipients.get(entityId(e));return !r?e:{...e,
                tags:{...e.tags,ATK:e.tags.ATK+r.attack,HEALTH:e.tags.HEALTH+r.health}};});
            if(next.some(e=>![e.tags.ATK,e.tags.HEALTH].every(n=>Number.isSafeInteger(n)&&n>=0))){
              boundaries.push('future-trinket-stat-overflow');break;
            }
            const boardGain=next.reduce((gain,e,i)=>gain+Math.max(0,
              body(e,context,unknown).value-body(valuationBaseline[i],context,unknown).value),0),value=(boardGain+heldGrowth)*weight;
            result.futureEndTurn+=value;cycles.push({turn,weight,multiplier,boardGain,value,
              ...(trinket.futureCallbacksReprojectionRequired?{handStatGain:heldGrowth,callbackImplementation:trinket.callbackImplementation}:{}),
              recipientIds:[...recipients.keys()],actualGainConfirmed:false});previous=next;
          }
          futureTrinketDetail={status:'conditional-known-trinket-prefix',scope:'retained-current-trinket-roster',
            ...(conditionalTripleRoster?{conditionalTripleDeployment:true,executionAuthority:false}:{}),
            horizon:growthHorizon,cycles,boundaries,sources:futureSources,repeatCount:trinket.repeatCount,
            assumptions:['source-and-carriers-retained','survive-to-later-turn-start-and-end','no-unobserved-recruit-input'],
            futureDoublingProjected:futureSources.some(s=>s.futureMultiplier===2),actualGainConfirmed:false};
          if(cycles.length)unknown.add('future-trinket-growth-conditional-on-survival-and-retention');
        }else if(growthHorizon>1)
          unknown.add(trinket.futureCallbacksReprojectionRequired?'future-trinket-stat-callback-reprojection-required':'future-trinket-interacting-callbacks-unmodeled');
      }
    }
    const endCards=typeof context.cards?.getCard==='function'?context.cards:typeof context.brain?.cards?.getCard==='function'?context.brain.cards:{getCard:id=>cardFor(id,context)};
    const ending = require('./end-turn-strategy').endTurnOpportunities(board, {
      hand,handMax:context.handMax,tier:context.tier,trinkets:context.trinkets,
      cardFor: id => cardFor(id, context),cards:endCards,playerId:context.playerId,
      heroCardId:context.heroCardId,mode:context.mode,projectedOrder:true,
      clientBuild:context.clientBuild ?? context.game?.clientBuild,goldCap:context.goldCap,
      observedRecruitBaseGold:context.observedRecruitBaseGold,projectedRecruitBaseGold:context.projectedRecruitBaseGold,
      questRewardEntities:context.questRewardEntities,
    });
    if (ending.season15Economy) {
      const economic = ending.season15Economy;
      const nominalDiscount = economic.events.filter(event => event.kind==='battlecry-purchase-discount')
        .reduce((amount,event) => amount+event.reductionPerUse*event.uses,0);
      const discountValue = nominalDiscount*require('./hero-resource-plan').spellDiscountPrior(false,false)*nextTurnWeight;
      const recruitRefillValue = goldUtility(economic.nextRecruitGoldIncrease??0)*nextTurnWeight;
      result.economy += discountValue;
      season15EndTurnEconomy = {...economic,discountValue,recruitRefillValue};
    }
    const hasHeroDamageDiscountSource=board.some(e=>['BG31_873','BG31_873_G','BG34_Giant_596','BG34_Giant_596_G'].includes(e.cardId))
      ||(board.some(e=>['BG22_403','BG22_403_G'].includes(e.cardId))&&board.some(e=>['BG31_330','BG31_330_G'].includes(e.cardId)));
    const endSnapshot={board,hand,shop:context.shop||[],deity:context.deity,goldCap:context.goldCap,scheduledGold:context.scheduledGold,
      ...etcMod().endTurnInputs(context),
      undeadPlayerBonus:context.undeadPlayerBonus,
      ...(board.some(entity=>etcMod().usesUnspentGold(entity,context))?{gold:context.gold}:{}),
      observedRecruitBaseGold:context.observedRecruitBaseGold,projectedRecruitBaseGold:context.projectedRecruitBaseGold,
      freeRefreshCount:context.freeRefreshCount,upgradeEntity:context.upgradeEntity,
      shopRaceBuffs:context.shopRaceBuffs,tavernSpellDiscounts:context.tavernSpellDiscounts,
      flags:{...(hasHeroDamageDiscountSource?{nativeNextSpellDiscount:context.flags?.nativeNextSpellDiscount}:{}),spellcraftRetentionRemaining:context.flags?.spellcraftRetentionRemaining,
       spellcraftRetentionInputs:context.flags?.spellcraftRetentionInputs,
       ...(context.flags?.nativeBeetleGrowthFloor?{nativeBeetleGrowthFloor:context.flags.nativeBeetleGrowthFloor}:{}),
       temporaryHeroKeywords:_reqHeroCurrentStats().temporaryKeywordMarks({...context,board}),
       temporaryStats:_reqHeroCurrentStats().temporaryStatMarks({...context,board}),
       temporaryGoldenForms:_reqGoldenHammer().temporaryForms({...context,board}),
       temporaryGoldenParameterGaps:context.flags?.temporaryGoldenParameterGaps||[]},
      playerId:context.playerId,botPlayerId:context.botPlayerId,boardMax:context.boardMax,handMax:context.handMax,globalInfo:context.globalInfo,globalInfoKnown:context.globalInfoKnown,
      globalInfoKnownFields:context.globalInfoKnownFields,lastTavernSpell:context.lastTavernSpell,
      gameId:context.gameId,turn:context.turn,phase:context.phase,mode:context.mode,bloodGemStats:context.bloodGemStats,
      clientBuild:context.clientBuild??context.game?.clientBuild,
      maxTavernTier:context.maxTavernTier??context.game?.maxTavernTier,
      typeModifiers:context.typeModifiers,
      trinkets:context.trinkets,questEntities:context.questEntities,questRewardEntities:context.questRewardEntities,
      heroPowers:context.heroPowers,heroCardId:context.heroCardId,tier:context.tier,health:context.health,
      rawHealth:context.rawHealth,heroMaxHealth:context.heroMaxHealth,armor:context.armor};
    const cycle=!trinket.includesBoardCycle&&[...board,...(context.trinkets||[]),...(context.questRewardEntities||[])].some(e=>_reqEndTurnCycle().supportsEndTurnSource(e,endCards))
      &&Number.isSafeInteger(context.playerId)&&Number.isInteger(context.handMax)
      ?endTurnForecast(context,'forecastEndTurnCycle',endSnapshot,{cards:endCards,projectedOrder:true,forecastBudget:context.forecastBudget}):null;
    if(cycle?.status==='modeled'&&!cycle.unpriced?.length)onKnownEndTurn?.(cycle.nextState);
    const distribution=cycle?.status==='branch-required'||cycle?.unknown?.some(r=>['sdk-end-turn-random-branch-unexpanded','sdk-end-turn-admissible-branch-unexpanded'].includes(r))
      ?endTurnForecast(context,'forecastEndTurnDistribution',endSnapshot,{cards:endCards,projectedOrder:true,forecastBudget:context.forecastBudget}):null;
    const outcomes=cycle?.status==='modeled'?[{probability:1,cycle}]:['enumerated','sampled','admissible'].includes(distribution?.status)?distribution.outcomes:[];
    if(!outcomes.length&&!trinket.includesBoardCycle&&season15EndTurnEconomy)
      result.endTurnResources+=season15EndTurnEconomy.recruitRefillValue;
    if(distribution?.status==='admissible')for(const reason of distribution.unknown)unknown.add(reason);
    if(distribution?.status==='sampled')for(const reason of distribution.unknown)unknown.add(reason);
    const modeledSources=new Set([...outcomes.flatMap(o=>o.cycle.events.map(e=>e.sourceEntityId)),
      ...(trinket.includesBoardCycle?(trinket.callbackEvents||[]).map(e=>e.sourceEntityId):[])]);
    // A fully completed cycle also owns a later generator that received no
    // hand slot. No event for a burned reward is not a second opportunity.
    if(outcomes.length)for(const event of ending.events)if(event.quantityOnly)modeledSources.add(event.sourceEntityId);
    // Resource-only opportunities are a fallback. A completed shared cycle
    // already owns its generated cards; do not also price them as economy.
    result.economy+=modeledSources.size?Math.min(2,ending.events.reduce((n,e)=>
      n+(!modeledSources.has(e.sourceEntityId)?e.generatedCards||0:0),0)*.25):ending.value;
    let projectedGrowth=0;
    for(const event of ending.events){
      if(modeledSources.has(event.sourceEntityId)||event.scope!=='observed-growth-only'||!finite(event.attack)||!finite(event.health))continue;
      const target=board.find(e=>entityId(e)===event.targetEntityId);
      if(!target||!finite(target.tags?.ATK)||!finite(target.tags?.HEALTH))continue;
      const projected={...target,tags:{...target.tags,ATK:target.tags.ATK+event.attack,HEALTH:target.tags.HEALTH+event.health}};
      projectedGrowth+=Math.max(0,body(projected,context,unknown).value-body(target,context,unknown).value);
      unknown.add('end-turn-stat-growth-not-yet-observed');
    }
    // A loose individual opportunity can lack owner/capacity/order facts.
    // Only the fully bound cycle below owns a current next-combat forecast.
    result.growth+=Math.min(2,projectedGrowth);
    ending.unknown.forEach(item => {
      if(item!=='random-magnetic-stats-unmodeled'||!outcomes.length)unknown.add(item);
    });
    if(cycle&&!outcomes.length)for(const reason of distribution?.unknown||cycle.unknown||[])unknown.add(reason);
    if (ending.generatedCards) unknown.add('end-turn-resource-opportunity-not-yet-received');
    const discard = require('./end-turn-strategy').discardGrowthOpportunity(board, {
      hand, cardFor: id => cardFor(id, context),
    });
    const qualityAssetGain=(before,after)=>{
      const a=before.bloodGemStats,b=after.bloodGemStats;
      if(growthHorizon<=1||!a||!b||a.attack===b.attack&&a.health===b.health||!hand.some(e=>require('../data/blood-gem-family').isGem(e.cardId)))return 0;
      const api=require('./activation-gem-payout'),ctx={...context,board:after.board,projectEndTurn:false},
        baseline=scoreBoard(after.board,ctx),owned=api.heldPotential({...ctx,hand,bloodGemStats:context.bloodGemStats},baseline),
        retained=owned.entityIds?.filter(id=>before.hand.some(e=>entityId(e)===id)&&after.hand.some(e=>entityId(e)===id))||[];
      // Current owned inventory has one base-use owner in Brain. Price only
      // the incremental quality on those SAME retained gems, conditional on
      // surviving to a later recruit. No generated gems or current board buff.
      return Math.max(0,api.primaryUseValue(ctx,retained.length,b,baseline,{gem:true,currentRecruit:false})-api.primaryUseValue(ctx,retained.length,a,baseline,{gem:true,currentRecruit:false}))*.5;
    };
    const priceCycle=(before,current)=>{
      let gain=0,deityAssetGain=0;
      const merges=[...current.nextState.flags?.resourceBattlecryGeneratedMerges||[],
        ...current.nextState.flags?.nativeGeneratedTripleProjections||[],
        ...current.events.flatMap(event=>event.tripleMerge?[event.tripleMerge]:[])];
      for(const old of before.board){const next=current.nextState.board.find(e=>entityId(e)===entityId(old));
        if(next)gain+=Math.max(0,body(next,context,unknown).value-body(old,context,unknown).value);
        else if(merges.some(merge=>merge.owned.some(copy=>copy.zone==='PLAY'&&copy.id===entityId(old)
          &&copy.cardId===old.cardId)))gain-=body(old,context,unknown).value;
      }
      if(_reqDeityState().deityReady(before.deity)&&_reqDeityState().deityReady(current.nextState.deity)){
        deityAssetGain=Math.max(0,storedDeityValue(current.nextState.board,current.nextState.deity)-storedDeityValue(before.board,before.deity));
      }
      const consumed=ownedHandConsumed(before.hand,current.nextState.hand),
        discarded=current.events.filter(e=>e.trigger==='end-turn-discard').length,
        heldGrowth=handStatGain(before.hand,current.nextState.hand),generatedValue=generatedResourceValue(current),
        gemQualityAssetGain=qualityAssetGain(before,current.nextState);
      return {
        boardGain:gain,deityAssetGain,handStatGain:heldGrowth,gemQualityAssetGain,generatedResourceValue:generatedValue.value,
        scoutTierValue:scoutTierValue(before,current.nextState,current.events),
        ...knownUseDetail(generatedValue.known),generatedMagneticUseValue:generatedValue.magnetic.value,
        generatedGemTransferUseValue:generatedValue.transfers.value,
        ...(generatedValue.transfers.count?{generatedGemTransferUse:generatedValue.transfers}:{}),generatedGemUseValue:generatedValue.gems.value,generatedBallerSupplyUseValue:generatedValue.ballers.value,
        ...(generatedValue.ballers.count?{generatedBallerSupply:generatedValue.ballers}:{}),...(generatedValue.gems.count?{generatedGemUse:generatedValue.gems}:{}),
        ...(generatedValue.magnetic.steps.length?{generatedMagneticUse:generatedValue.magnetic}:{}),handConsumed:discarded,
        netHandConsumed:Math.max(0,before.hand.length-current.nextState.hand.length),ownedHandConsumed:consumed,
        handGenerated:Math.max(0,current.nextState.hand.length-before.hand.length+discarded),handOpportunityCost:consumed*.25,
        handBefore:before.hand.length,handAfter:current.nextState.hand.length,
        discardedHandIds:(current.resourceGrowthPhases||[]).filter(p=>p.phase==='end-turn-discard')
          .map(p=>p.selectedVictims[p.discardIndex].entityId),
        ...(current.events.some(e=>e.bloodGemQuality)?{bloodGemQuality:{before:before.bloodGemStats,after:current.nextState.bloodGemStats}}:{}),
        events:current.events,unpriced:[...new Set([...(current.unpriced||[]),...generatedValue.known.spells.unpriced])],actualGainConfirmed:false};
    };
    const expectedDetail=branches=>{
      const expected={};
      for(const {probability,detail}of branches)for(const [key,value]of Object.entries(detail))
        if(typeof value==='number')expected[key]=(expected[key]||0)+value*probability;
      const quality=branches[0]?.detail.bloodGemQuality,sharedQuality=quality&&branches.every(b=>
        require('node:util').isDeepStrictEqual(b.detail.bloodGemQuality,quality));
      return branches.length===1?branches[0].detail:{...expected,branches,...(sharedQuality?{bloodGemQuality:quality}:{}),
        events:branches.flatMap(b=>b.detail.events.map(e=>({...e,probability:b.probability}))),
        unpriced:[...new Set(branches.flatMap(b=>b.detail.unpriced))],actualGainConfirmed:false};
    };
    if(outcomes.length){
      const randomResource=resource=>resource&&({...resource,
          entries:(resource.entries||[]).filter(e=>e.effectKind==='random-refresh-shop-stats')}),
        shopResourceValue=resource=>require('./shop-race-buff-ledger').potential(randomResource(resource),context).total,
        // Offers after combat have not been observed. Reuse the existing
        // one-purchase coupon prior, without quoting this turn's shop as if
        // those offers were a known next-turn shop.
        futureCouponValue=flags=>require('./hero-damage-discount').potential({...context,board,shop:[],flags},context.brain).total,
        ownedRandomResource=shopResourceValue(context.shopRaceBuffs),ownedFutureCoupon=futureCouponValue(endSnapshot.flags),
        nativeStartMarks=unit=>(unit.enchantments||[]).filter(mark=>mark.projectionKind==='native-magnetic'&&mark.inheritedStartBinding),
        existingStartMarks=new Set(board.flatMap(unit=>nativeStartMarks(unit).map(mark=>mark.projectionAttachmentKey))),
        rosterDependentIncome=scheduledIncomeDetail.sources.some(s=>['magnetic-start-income','types','golden'].includes(s.kind));
      const pricedCurrent=outcomes.map(o=>{
        const nextState=o.cycle.nextState,nextBoard=nextState.board,
          rosterChanged=rosterDependentIncome&&(nextBoard.length!==board.length||nextBoard.some((unit,index)=>
            entityId(unit)!==entityId(board[index])||unit.cardId!==board[index].cardId)),
          addedStartIncome=nextBoard.some(unit=>nativeStartMarks(unit).some(mark=>!existingStartMarks.has(mark.projectionAttachmentKey))),
          incomeProjected=rosterChanged||addedStartIncome||o.cycle.events.some(e=>e.deferredGold),
          afterIncome=incomeProjected
          ?require('./scheduled-trinket-income').forecast({...context,...nextState},
            {cardFor:id=>cardFor(id,context),horizon:growthHorizon}):scheduledIncomeDetail;
        const beforeCredits=endSnapshot.freeRefreshCount,afterCredits=o.cycle.nextState.freeRefreshCount,
          newCredits=Number.isSafeInteger(beforeCredits)&&beforeCredits>=0&&Number.isSafeInteger(afterCredits)&&afterCredits>=beforeCredits
            ?afterCredits-beforeCredits:0;
        // Owned credits are already valued by Brain. Only the new end-turn
        // dividend belongs here, in that same goldUtility unit and using the
        // scheduled-income model's next-turn discount and survival horizon.
        const freeRefreshValue=goldUtility(newCredits)*nextTurnWeight,
          randomRefreshResourceValue=(shopResourceValue(o.cycle.nextState.shopRaceBuffs)-ownedRandomResource)*nextTurnWeight,
          nextSpellDiscountValue=(futureCouponValue(o.cycle.nextState.flags)-ownedFutureCoupon)*nextTurnWeight;
        return {...(o.probability!=null?{probability:o.probability}:{}),incomeProjected,detail:{...priceCycle(endSnapshot,o.cycle),
          scheduledIncomeValue:afterIncome.value-scheduledIncomeDetail.value,
          scheduledIncomeGold:afterIncome.weightedGold-scheduledIncomeDetail.weightedGold,
          ...priceRecruitBaseIncrease(o.cycle),freeRefreshValue,freeRefreshCredits:newCredits,randomRefreshResourceValue,nextSpellDiscountValue}};
      }),
        primaryValue=d=>d.boardGain+d.deityAssetGain+d.handStatGain+d.gemQualityAssetGain+d.scoutTierValue+d.generatedResourceValue
          +d.scheduledIncomeValue+d.capacityRefillValue+d.freeRefreshValue+d.randomRefreshResourceValue+d.nextSpellDiscountValue-d.handOpportunityCost,
        detail=distribution?.status==='admissible'?{...pricedCurrent.reduce((a,b)=>primaryValue(a.detail)<=primaryValue(b.detail)?a:b).detail,
          branches:pricedCurrent,selection:'minimum-complete-admissible-outcome',probabilitiesKnown:false}:expectedDetail(pricedCurrent);
      result.nextEndTurn+=detail.boardGain;
      result.economy+=detail.freeRefreshValue+detail.randomRefreshResourceValue+detail.nextSpellDiscountValue;
      result.endTurnResources+=detail.deityAssetGain+detail.handStatGain+detail.gemQualityAssetGain+detail.scoutTierValue+detail.generatedResourceValue
        +detail.capacityRefillValue-detail.handOpportunityCost;
      endTurnCycleDetail={...detail,status:distribution?.status==='admissible'?'admissible-lower-bound':distribution?.status==='sampled'?'sampled-expectation':outcomes.length===1?'modeled':'enumerated-expectation',scope:'one-current-end-turn',
        ...(distribution?.status==='sampled'?{sampleCount:outcomes.length,uncertainty:distribution.unknown}: {})};
      if(pricedCurrent.some(o=>o.incomeProjected))scheduledIncomeDetail.endTurn={
        value:detail.scheduledIncomeValue,weightedGold:detail.scheduledIncomeGold,status:endTurnCycleDetail.status,
        ...(detail.selection?{selection:detail.selection,probabilitiesKnown:false}:{}),
        branches:pricedCurrent.map(o=>({...('probability' in o?{probability:o.probability}:{}),
          value:o.detail.scheduledIncomeValue,weightedGold:o.detail.scheduledIncomeGold,
          sources:o.detail.events.filter(e=>e.deferredGold)})),
        scope:'scheduled income change after one current end turn',currentGoldGain:0,actualGainConfirmed:false};
      unknown.add('end-turn-cycle-not-yet-observed');
      // The first payout belongs to next combat above. Retaining its engine
      // can also produce later: carry the SAME finite resources forward,
      // never refill the hand, buy unseen cards or reset dynamic parameters.
      // These later deltas are conditional assets, not immediate combat stats.
      const equivalentAdmissible=distribution?.status==='admissible'&&distribution.completeEquivalentState===true;
      if(context.currentEndTurnOnly&&growthHorizon>1)futureEndTurnDetail={status:'current-cycle-only',cycles:[],actualGainConfirmed:false};
      else if(growthHorizon>1&&distribution?.status==='admissible'&&!equivalentAdmissible)futureEndTurnDetail={status:'observation-boundary',cycles:[],
        boundaries:['future-admissible-selection-correlation-unobserved'],actualGainConfirmed:false};
      else if(growthHorizon>1&&(distribution?.status!=='admissible'||equivalentAdmissible)){
        let previous=equivalentAdmissible?[{probability:1,cycle:outcomes[0].cycle}]:outcomes;
        const cycles=[],boundaries=[],exactSequence=cycle?.status==='modeled'&&outcomes.length===1
          ?[{cycle:outcomes[0].cycle,detail:endTurnCycleDetail}]:[];
        for(let turn=2;turn<=Math.ceil(growthHorizon);turn++){
          checkForecastBudget(context.forecastBudget,'board-value.future-cycle');
          const nextOutcomes=[],priced=[];
          for(const [parentIndex,parent]of previous.entries()){
            if(parent.cycle.unpriced?.length){boundaries.push(...parent.cycle.unpriced);break;}
            const capacity=27-nextOutcomes.length-(previous.length-parentIndex-1);
            if(capacity<1){boundaries.push('future-end-turn-branch-budget');break;}
            const expired=_reqHeroCurrentStats().expireTurnEffects(parent.cycle.nextState,{cards:endCards});
            if(expired.status!=='modeled'){boundaries.push(...expired.unknown);break;}
            const before=require('./battlecry-repeat').prepareNextRecruit(expired.nextState,id=>cardFor(id,context)),
              snapshot={...before,shop:[],gold:undefined};
            const next=endTurnForecast(context,'forecastEndTurnCycle',snapshot,{cards:endCards,projectedOrder:true,forecastBudget:context.forecastBudget});
            let expanded=next.status==='modeled'?{status:'enumerated',outcomes:[{probability:1,cycle:next}]}:
              next.status==='branch-required'||next.unknown?.some(r=>['sdk-end-turn-random-branch-unexpanded','sdk-end-turn-admissible-branch-unexpanded'].includes(r))
                ?endTurnForecast(context,'forecastEndTurnDistribution',snapshot,{cards:endCards,projectedOrder:true,maxBranches:Math.min(12,capacity),forecastBudget:context.forecastBudget}):next;
            if(expanded.status==='admissible'&&expanded.completeEquivalentState===true)
              expanded={status:'enumerated',outcomes:[{probability:1,cycle:expanded.outcomes[0].cycle}],basis:'complete-equivalent-semantic-state'};
            if(expanded.status!=='enumerated'){
              boundaries.push(...expanded.unknown.map(r=>r==='end-turn-branch-budget'?'future-end-turn-branch-budget':r));break;
            }
            if(nextOutcomes.length+expanded.outcomes.length>27){boundaries.push('future-end-turn-branch-budget');break;}
            for(const branch of expanded.outcomes){
              const probability=parent.probability*branch.probability;
              nextOutcomes.push({probability,cycle:branch.cycle});priced.push({probability,detail:priceCycle(before,branch.cycle)});
            }
          }
          if(boundaries.length)break;
          const weight=Math.min(1,growthHorizon-turn+1);
          const detail=expectedDetail(priced),value=(detail.boardGain+detail.deityAssetGain+detail.handStatGain+detail.gemQualityAssetGain
            +detail.scoutTierValue+detail.generatedResourceValue-detail.handOpportunityCost)*weight;
          result.futureEndTurn+=value;
          const entry={...detail,turn,weight,value,handConsumed:detail.ownedHandConsumed};
          cycles.push(entry);
          if(exactSequence.length===turn-1&&nextOutcomes.length===1&&priced.length===1)
            exactSequence.push({cycle:nextOutcomes[0].cycle,detail:entry});
          previous=nextOutcomes;
        }
        // The continued cycle keeps a generated spell for its eventual discard.
        // Quote immediate use only for the other spells in that same outcome.
        const claimed=new Set();
        for(const entry of exactSequence.reverse()){
          const {cycle,detail}=entry;
          if(detail.generatedKnownSpellUse?.uses.some(use=>claimed.has(use.sourceEntityId))){
            const generated=generatedEndTurnCards(cycle),remaining=generated.filter(e=>!claimed.has(entityId(e))),
              quote=generatedKnownUses(cycle,remaining,generatedUseOptions(),generated.length),
              delta=quote.value-detail.generatedKnownSpellUseValue-detail.generatedKnownMinionUseValue
                -detail.generatedQuantityValue-detail.generatedTrinketBonusValue;
            Object.assign(detail,knownUseDetail(quote),{unpriced:[...new Set([...(cycle.unpriced||[]),...quote.spells.unpriced])]});
            detail.generatedResourceValue+=delta;
            if(detail.turn){
              detail.value+=delta*detail.weight;
              result.futureEndTurn+=delta*detail.weight;
            }else result.endTurnResources+=delta;
          }
          for(const id of detail.discardedHandIds||[])claimed.add(id);
        }
        futureEndTurnDetail={status:'conditional-known-resource-prefix',horizon:growthHorizon,cycles,boundaries,
          assumptions:['source-and-carriers-retained','survive-to-later-end-turn','no-unobserved-recruit-input'],actualGainConfirmed:false};
        if(cycles.length)unknown.add('future-end-turn-conditional-on-retained-board');
      }
    }else result.growth += discard.value;
    discard.unknown.forEach(item => unknown.add(item));
  }
  if(futureTrinketDetail)futureEndTurnDetail=futureEndTurnDetail?{...futureEndTurnDetail,
    trinket:futureTrinketDetail,cycles:[...futureEndTurnDetail.cycles,...futureTrinketDetail.cycles]}:futureTrinketDetail;
  // Current stats/keywords keep the same combat scale at every round. A
  // missing semantic label is not evidence that a body loses half its power
  // or consumes an extra board slot. Concrete replacement gains, retained
  // engines and combat matchups are valued by their own existing components.
  const currentCombat=currentCombatValue(board,context,unknown,ids);
  result.tempo=currentCombat.tempo;
  if(currentCombat.handCombatDetail)result.handCombatDetail=currentCombat.handCombatDetail;
  if(currentCombat.combatSummonHeroPowers?.length)result.combatSummonHeroPowers=currentCombat.combatSummonHeroPowers;
  const amberRetention=currentCombat.combatStartKeywords.find(row=>row.retainedValue>0);
  if(amberRetention)addLocalPotential('growth',amberRetention.retainedValue,{
    kind:'combat-retained-growth',sourceEntityId:amberRetention.sourceEntityId,sourceCardId:amberRetention.sourceCardId,
    eligibleTargets:amberRetention.eligibleTargets,targetCount:amberRetention.targetCount,
    conditions:['source-triggers-in-combat','recipient-retains-growth'],
    basis:'combat-growth:current-target-priority-and-retention'});
  for(const row of currentCombat.combatStartRetention)addLocalPotential('growth',row.retainedValue,{
    kind:'combat-retained-growth',sourceEntityId:row.sourceEntityId,sourceCardId:row.sourceCardId,
    eligibleTargets:row.eligibleTargets,targetCount:row.targetCount,
    conditions:['source-triggers-in-combat','recipient-retains-growth'],
    basis:'combat-growth:current-menagerie-representatives-and-retention'});
  // Copying stats is an operation, not a recurring trigger. Actual battlecry,
  // Activate, sale and end-turn gains belong to their existing transitions
  // and phase projections. The old generic copyStats floor retained spent
  // Mind Mucks and counted temporary combat gains as permanent growth.
  // Keep Morgl's existing conditional hand-growth prior only for the actual
  // frozen attack/kill -> held MINION rule; its poison combat body is separate.
  for(const source of board){
    if(!['BG27_513','BG27_513_G'].includes(source.cardId))continue;
    const c=cardFor(source.cardId,context),f=_modDataCardCatalog.records[source.cardId],t=source.tags||{},
      activity=_reqDataCurrentActivity(),plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
      text=f?.printed.templateText??f?.printed.text;
    if(c?.id!==source.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
      ||plain(c.text)!==plain(text)||t.CARDTEXT!=null&&plain(t.CARDTEXT)!==plain(text)||source.cardText!=null&&plain(source.cardText)!==plain(text)
      ||t.CARDTYPE!=='MINION'||t.ZONE!=='PLAY'||t.CONTROLLER!==context.playerId
      ||!finite(t.ATK)||t.ATK<=0||!finite(t.HEALTH)||t.HEALTH-(t.DAMAGE??0)<=0
      ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false)continue;
    const recipients=hand.filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.ZONE==='HAND'&&e.tags.CONTROLLER===context.playerId
      &&cardFor(e.cardId,context)?.type==='Minion');
    if(!recipients.length)continue;
    const threat=context.opponentThreat,observed=finite(threat?.maxStat)&&threat.maxStat>0?threat.maxStat:0,
      prior=observed?Math.min(10,1.5+observed/24):2;
    addLocalPotential('growth',prior,{kind:'combat-kill-hand-stats',sourceEntityId:entityId(source),sourceCardId:source.cardId,
      recipientIds:recipients.map(entityId),conditions:['source-attacks-and-kills','eligible-held-minion-retained','survive-to-next-recruit'],
      basis:'frozen-Morgl-kill-hand-rule; uncalibrated conditional utility, no guaranteed trigger or selected victim'});
    unknown.add('morgl-kill-hand-growth-conditional');
  }
  const combatGrowth=currentCombat.combatGrowth;
  for(const event of combatGrowth.events){
    if(!event.retainedAttack&&!event.retainedHealth)continue;
    const target=board.find(e=>entityId(e)===event.targetEntityId);
    if(!target||![target.tags?.ATK,target.tags?.HEALTH].every(finite))continue;
    const repeats=event.phase==='start-of-combat'?currentCombat.combatStartStatRepeats:1,
      attack=event.retainedAttack*repeats,health=event.retainedHealth*repeats,
      projected={...target,tags:{...target.tags,ATK:target.tags.ATK+attack,HEALTH:target.tags.HEALTH+health}};
    addLocalPotential('growth',Math.max(0,body(projected,context,unknown).value-body(target,context,unknown).value)*.5,
      {kind:'combat-retained-growth',sourceEntityId:event.sourceEntityId,sourceCardId:event.sourceCardId,
        targetEntityId:event.targetEntityId,targetCardId:event.targetCardId,
        attack,health,
        conditions:['source-triggers-in-combat','recipient-retains-growth',...(event.phase==='on-other-dragon-attack'?['recipient-attacks-once']:[])],
        basis:'combat-growth:exact-current-rule-and-retention'});
    unknown.add('combat-growth-conditional-on-source-trigger');
  }
  combatGrowth.unknown.forEach(r=>unknown.add(r));
  // Stored Deity growth is a conditional asset, not an eighth board body.
  // The combat scorer supplies actual awakening/death-order comparisons.
  if(_reqDeityState().deityReady(context.deity)
    &&!board.some(e=>cardFor(e.cardId,context)?.mechanics?.includes('BACON_OLD_GOD'))){
    result.deityAsset=storedDeityValue(board,context.deity);
    unknown.add('deity-growth-conditional-on-awakening');
  }
  for(const source of board){
    const prior=require('./purchase-growth').retentionPrior(source,{playerId:context.playerId,
      health:context.health,survivalTurns:context.survivalTurns,cardFor:id=>cardFor(id,context),
      enabled:context.brain?.experiment?.purchaseGrowth!==false});
    if(prior){result.growth+=prior;unknown.add(`future-purchase-opportunity:${source.cardId}`);}
  }
  // Count repeatable, locally executable Activate sources as board assets.
  // In a previous match, a 4/4 Jailor had already supplied +3/+3
  // repeatedly, yet the replacement planner priced it only as a 4/4 body.
  // These bounded values require current installed card text and live tags;
  // they are an option over the next turns, not guaranteed future triggers.
  for (const source of board) {
    if(source.tags?.SILENCED||source.tags?.DORMANT)continue;
    const profile = activationProfile(source.cardId);
    if (!profile?.executionReady) continue;
    const runtime = activationRuntime(source, profile);
    const printed = cardFor(source.cardId, context);
    if (!printed || !finite(runtime?.cost) || runtime.cost > 2) continue;
    // The horizon includes this recruit. A planner terminal already contains
    // every paid activation in its action chain; do not award that same turn
    // another conditional use. Spent sources likewise resume only next turn.
    const laterUses=Math.max(0,growthHorizon-1),currentUse=context.excludeActivationPotential!==true
      &&source.tags?.EXHAUSTED!==1&&!context.flags?.activated?.[entityId(source)]
      &&finite(context.gold)&&context.gold>=runtime.cost?Math.min(1,growthHorizon):0,
      activationUses=laterUses+currentUse,
      activationGrowthScale=growthHorizon>0?activationUses/growthHorizon:0;
    const parametersCurrent=Object.values(profile.slots).every(slot=>finite(source.tags?.['TAG_SCRIPT_DATA_NUM_'+slot]))
      &&(finite(source.tags?.INTERACTABLE_OBJECT_COST)||finite(source.tags?.['TAG_SCRIPT_DATA_NUM_'+profile.costSlot]));
    // Reuse the source/recipient contract already used by the current action.
    // A spent Sewer retains its next-turn stat option, but its unobserved
    // random keyword never becomes another retained stat or keyword reward.
    const sewerTargets=profile.randomExtraKeyword===true?board.filter(other=>entityId(other)!==entityId(source)
      &&require('./sewer-activation').inspect({...context,board},
        {kind:'activate',entityId:entityId(source),cardId:source.cardId,target:entityId(other)},
        id=>cardFor(id,context),{allowSpent:true})):[];
    const ordinaryBuff=profile.kind === 'buff-friendly-minion'
      && /^BG36_345(?:_G)?$/.test(source.cardId)
      && printed.text === '<b>发动（{2}）：</b>使另一个随从获得+{0}/+{1}。'
      && board.some(other => entityId(other) !== entityId(source))
      && finite(runtime.attack) && finite(runtime.health)
      && runtime.attack > 0 && runtime.health > 0
      && runtime.attack <= 6 && runtime.health <= 6;
    if (ordinaryBuff || sewerTargets.length) {
      // This growth is later multiplied by growthHorizon (up to 3), so a Jailor
      // that never actually gets activated still scored up to 1.8 — enough to
      // survive every replacement check. Live evidence: the winning game
      // (df87cf0c, 1st) activated it 23 times and rode it to 264/262, which is
      // exactly the case this bonus is for; the 7th-place game (6ee5c297) held
      // the same card at 3/6 for three rounds and got nothing from it. Scale the
      // credit by how much longer the engine can still pay for its board slot.
      const slotScale = linearBuffDiscount(context);
      addLocalPotential('growth',Math.min(1.1, (runtime.attack + runtime.health) / 10)
        * (runtime.cost <= 1 ? 1 : 0.6) * slotScale * activationGrowthScale,
        {kind:'repeatable-activation',parametersCurrent,sourceEntityId:entityId(source),sourceCardId:source.cardId,
          targetEntityIds:(sewerTargets.length?sewerTargets:board.filter(other=>entityId(other)!==entityId(source))).map(entityId),
          ...(sewerTargets.length?{primaryOnly:true,randomKeywordPriced:false}:{}),
          attack:runtime.attack,health:runtime.health,cost:runtime.cost,currentUseIncluded:currentUse,
          laterConditionalUses:laterUses,
          conditions:['pay-activation-cost',sewerTargets.length?'retain-another-observed-murloc':'another-friendly-recipient','retain-board-slot'],
          basis:'activation:exact-installed-rule-and-current-runtime'});
      unknown.add('future-activate-gold:'+source.cardId);
      if(sewerTargets.length)unknown.add('future-sewer-extra-keyword-unobserved');
      if (slotScale < 1) unknown.add(`late-slot-discount:${source.cardId}:${slotScale.toFixed(2)}`);
    } else if (profile.kind === 'generate-known-spells'
      && /^BG36_346(?:_G)?$/.test(source.cardId)
      && printed.text === '<b>发动（{0}）：</b>获取{1}张香蕉果盘。'
      && finite(runtime.amount) && runtime.amount >= 1 && runtime.amount <= 4) {
      addLocalPotential('economy',Math.min(0.8, 0.3 * runtime.amount)
        * (runtime.cost <= 1 ? 1 : 0.6) * Math.min(1,activationUses),
        {kind:'repeatable-spell-production',parametersCurrent,sourceEntityId:entityId(source),sourceCardId:source.cardId,
          amount:runtime.amount,generatedCardId:runtime.spellCardId,cost:runtime.cost,
          conditions:['pay-activation-cost','hand-capacity','use-produced-spell'],
          basis:'activation:exact-installed-rule-and-current-runtime'});
      unknown.add('future-activate-gold:BG36_346');
    }
  }
  const handBodies = hand.map(e => body(e, context, unknown));



  // Roaring Recruiter buffs other Dragons only when they attack in combat.
  // Price one possible trigger per other Dragon as immediate combat synergy,
  // never as permanent growth. Actual attack order and survival remain unknown.
  for (const source of board.filter(e => canonicalId(e.cardId, catalog) === 'BG29_816')) {
    const buff = verifiedRoaringBuff(source, context);
    if (!buff) {
      unknown.add('effect-unverified:BG29_816');
      continue;
    }
    const otherDragons = board.filter(e => entityId(e) !== entityId(source)
      && racesOf(e, context).some(race => race === 'DRAGON' || race === 'ALL')).length;
    if (otherDragons) {
      result.combo += Math.min(4, otherDragons) * (buff.attack + buff.health) / 32;
      unknown.add('combat-order:BG29_816');
    }
  }
  // The shared combat-growth events above own retained attack increments.
  // Do not add a second flat/capped Poet reward for the same future buff.

  const normalCopies = new Map();
  for (const e of [...board, ...hand]) {
    const base = canonicalId(e.cardId, catalog);
    if (base === e.cardId && !/^TB_BaconUps_/.test(base)) normalCopies.set(base, (normalCopies.get(base) || 0) + 1);
  }
  const protectedIds = new Set(context.plannedCoreIds || []);
  for (const composition of (context.compositions || []).filter(c => c.phase === 'committed'))
    for (const core of composition.ownedCore || []) {
      for (const id of core.cardIds || []) protectedIds.add(id);
    }
  const fodder = hand.filter((e, i) => {
    const id = canonicalId(e.cardId, catalog);
    return !(id === 'BG32_330' && board.length < 7)
      && !protectedIds.has(e.cardId) && !protectedIds.has(entityId(e))
      && (normalCopies.get(id) || 0) < 2
      && !(board.some(s=>_reqSdkHandCombat().choralIds.has(s.cardId)&&_reqSdkHandCombat().active(s)
        &&_reqSdkHandCombat().sourceBound(s,context.cards??context.brain?.cards)) && handBodies[i].value > 2);
  }).length;
  if (!context.excludeActivationPotential && (has('BG36_311') || has('BG36_300'))) {
    unknown.add('deity'); // never silently chooses a deity-specific death order
    const discard = Math.min(fodder, opportunity('discard'));
    const coverage = capabilityCoverage(['activate', 'choose-hand', 'verify-effect'], context.capabilities);
    const factor = coverage.ratio;
    if (!coverage.complete) unknown.add('capabilities.discard');
    if (has('BG36_311')) result.economy += discard * 0.65 * factor;
    if (has('BG36_300')) result.growth += discard * Math.min(7, board.length) * 0.15 * factor;
    if (has('BG36_311') && has('BG36_300') && fodder) result.combo += 1.6 * factor;
  }

  const shopGrowth = has('BG36_762') || has('BG32_873');
  const felboars = board.filter(e => canonicalId(e.cardId, catalog) === 'BG28_633');
  const felboarCard = felboars.length && cardFor('BG28_633', context);
  const felboarVerified = felboarCard?.text === '在你施放{1}个法术后，吞食酒馆中的一个随从，获得其属性值。<i>（还剩{0}个！）</i>'
    && felboarCard.tags?.TAG_SCRIPT_DATA_NUM_2 === 3;
  const felboarSpells = (context.opportunities?.castableTavernSpellIds || [])
    .filter(id => hand.some(e => entityId(e) === id)).length;
  const readyFelboars = felboars.filter(felboar => {
    const goldenCard = felboar.cardId === 'BG28_633_G' ? cardFor('BG28_633_G', context) : null;
    const goldenVerified = felboar.cardId !== 'BG28_633_G' || (
      goldenCard?.text === felboarCard?.text?.replace('获得其属性值', '获得其双倍属性值')
      && goldenCard?.tags?.TAG_SCRIPT_DATA_NUM_2 === 3);
    const counter = require('./felboar-spell-counter').countdown(felboar, {advisory:true});
    if (!felboarVerified || !goldenVerified) unknown.add(`effect-unverified:${felboar.cardId}`);
    if (felboarVerified && !counter) unknown.add('felboar-spell-counter');
    return felboarVerified && goldenVerified && counter && felboarSpells >= counter.remaining;
  });
  const felboarTrigger = readyFelboars.length > 0;
  const consume = has('BG21_004') || has('BG36_503') || felboarTrigger;
  if (shopGrowth && consume) {
    result.combo += 1.5;
    const n = Math.max(has('BG21_004') ? opportunity('playDemon') : 0,
      has('BG36_503') ? opportunity('consume') : 0,
      // Use the best observable payoff, without stacking random consumes.
      ...readyFelboars.map(felboar => felboar.cardId === 'BG28_633_G' ? 2 : 1), 0);
    const factor = has('BG36_762') ? coefficient('BG36_762') : 1;
    result.growth += Math.min(4, n) * 0.8 * factor;
  }
  // Live opponents have converted a buffed Elemental shop into a very large
  // Arcane Absorption target. Credit only a spell in hand that the game says
  // can be cast, a visible shop source, and a deployed Elemental recipient.
  // The spell grant from Wraith's deathrattle is only future potential.
  const azeriteDeployed = board.some(e => canonicalId(e.cardId, catalog) === 'BG28_707');
  const azeriteCard = cardFor('BG28_707', context);
  const azeriteVerified = !!require('../data/patch-history').azeriteGrowth(azeriteCard);
  const absorptionCard = cardFor('BG35_911', context);
  const absorptionVerified = absorptionCard?.text === '使一个友方元素获得酒馆中生命值最高的随从的一半\n属性值。';
  const wraith = board.some(e => canonicalId(e.cardId, catalog) === 'BG35_881')
    && cardFor('BG35_881', context)?.text === '<b>战吼，亡语：</b>获取一张奥术吸收。';
  const recipient = board.some(e => racesOf(e, context).some(r => r === 'ELEMENTAL' || r === 'ALL'));
  if (azeriteDeployed && !azeriteVerified) unknown.add('effect-unverified:BG28_707');
  if (wraith && !absorptionVerified) unknown.add('effect-unverified:BG35_911');
  if (azeriteDeployed && azeriteVerified && wraith && absorptionVerified && recipient) {
    result.combo += 0.8;
    unknown.add('wraith-next-spell-unknown');
  }
  if (absorptionVerified && recipient) {
    const spellIds = new Set(context.opportunities?.castableTavernSpellIds || []);
    const spells = hand.filter(e => canonicalId(e.cardId, catalog) === 'BG35_911' && spellIds.has(entityId(e)));
    if(spells.length){
      // A finite owned spell is a current-use option, not a recurring rate.
      // Reuse the existing cast chain (including repeats/shop callbacks) and
      // the current combat scale rather than multiplying a log-stat prior by
      // survival turns. Real casting still owns the full resulting stats.
      const use=require('./selection-realization').heldAbsorptionPotential(board,{...context,cardFor:id=>cardFor(id,context)});
      addLocalPotential('combo',use.total,{kind:'held-absorption-use',...use});
      for(const sourceId of use.sourceEntityIds||[])heldResourceClaims.add(sourceId);
      (use.resourceRealization?.unknown||[]).forEach(reason=>unknown.add(reason));
      unknown.add('absorption-target-and-effect-receipt');
    }
  }
  // Owned discoveries use the current stat callback and conditioned ledger.
  // Gold or a named Pirate alone does not establish a Discover or its reward.
  if(board.some(e=>canonicalId(e.cardId,catalog)==='BG36_344'))unknown.add('hookfang-uncommitted-discovery-or-golden-improvement');
  if (has('BGS_004')) {
    const n = opportunity('playDemon');
    if (has('BG26_174') || has('BG32_873')) result.combo += n * 0.6;
    else result.risk += n * (finite(context.health) && context.health <= 10 ? 1.5 : 0.4);
  }

  const reborn = board.filter(e => keyword(e, 'REBORN', context)).length;
  const summons = ids.filter(id => ['BG31_803', 'BG31_801', 'BG31_809', 'BG36_209'].includes(id)).length;
  if (summons) {
    const summonEvents=currentCombat.summonEvents;
    if (has('BG36_209') || has('BG31_809')) {
      result.combo += Math.min(7, summonEvents) * 0.55;
      result.growth += opportunity('attacks') * Math.min(7, summonEvents) * 0.12
        * (has('BG36_209') ? coefficient('BG36_209') : 1);
    }
  }
  if (has('BG32_324')) {
    result.combo += Math.min(7, reborn + ids.filter(x => x === 'BG25_010').length) * 0.6;
  }

  // These are bounded, currently executable combo opportunities. They do not
  // project future shop contents or multiply one known card by survival turns.
  // Patch metadata is unavailable for many installs, so the exact effect
  // amount remains uncertain until the action/effect receipt is observed.
  // Current Elemental-play growth belongs to the shared resource transition,
  // including its real recipients. Do not add a second held-play prior here.
  if (has('BG31_177')) {
    const plays = opportunity('playMech');
    const host = finite(context.opportunities?.magneticHost)
      && context.opportunities.magneticHost > 0;
    if (plays && (board.length < 7 || host)) {
      result.combo += Math.min(2, plays) * 0.16;
      unknown.add('effect-observation:BG31_177');
    }
  }
  const hooktails=board.filter(e=>['BG27_005','BG27_005_G'].includes(e.cardId));
  if (hooktails.length) {
    const spells = context.opportunities?.castableTavernSpellIds;
    if (!Array.isArray(spells)) unknown.add('opportunities.castableTavernSpellIds');
    const available = Array.isArray(spells)
      ? [...new Set(spells)].filter(id => !heldResourceClaims.has(id) && hand.some(e => entityId(e) === id)) : [];
    if (available.length) {
      const activity=_reqDataCurrentActivity();
      const sources=hooktails.filter(e=>e.tags?.ZONE==='PLAY'&&e.tags.CONTROLLER===context.playerId
        &&activity.read(e,'DORMANT').value!==true&&activity.read(e,'SILENCED').value!==true);
      const growth=sources.map(e=>require('./spell-trigger-source').hooktailGrowth(e,id=>cardFor(id,context)));
      if(growth.some(effect=>!effect?.source))unknown.add('effect-observation:BG27_005');
      const bound=growth.filter(effect=>effect?.source);
      const spellIds=available.slice(0,2);
      const attack=bound.reduce((sum,e)=>sum+e.attack,0)*spellIds.length;
      const health=bound.reduce((sum,e)=>sum+e.health,0)*spellIds.length;
      const recipients=board.filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.ZONE==='PLAY'&&e.tags.CONTROLLER===context.playerId
        &&finite(e.tags.ATK)&&finite(e.tags.HEALTH));
      const value=recipients.reduce((sum,e)=>{
        const improved={...e,tags:{...e.tags,ATK:e.tags.ATK+attack,HEALTH:e.tags.HEALTH+health}};
        return sum+body(improved,context,unknown).value-body(e,context,unknown).value;
      },0);
      // The actual cast will replace this discounted option with board stats.
      addLocalPotential('combo',value*.5,{kind:'held-tavern-cast-growth',spellIds,
        sourceEntityIds:bound.map(e=>e.source.entityId),recipientIds:recipients.map(entityId),attack,health});
    }
  }
  if (handIds.includes('BG28_604')) {
    const undead = board.filter(e => racesOf(e, context).some(r => r === 'UNDEAD' || r === 'ALL')).length;
    const usable = opportunity('butcher');
    // Same additive-growth decay as BG36_345: a fixed per-sacrifice bonus is
    // swallowed by late-game stat inflation, so it must not anchor a spent
    // Undead engine to a board slot in rounds 10+.
    if (undead > 1) result.growth += usable * (undead - 1) * 0.3 * coefficient('BG28_604')
      * linearBuffDiscount(context);
  }

  // Living Azerite only has growth value when all three parts are observable:
  // the deployed engine, a castable/affordable tavern spell, and an Elemental
  // in this shop that can be bought after the spell. This is a bounded option
  // value, not a promise about the next shop or a commitment to Elementals.
  const azerite = cardFor('BG28_707', context);
  const azeriteCurrent = !!require('../data/patch-history').azeriteGrowth(azerite);
  const azeriteCount = board.filter(e => canonicalId(e.cardId, catalog) === 'BG28_707').length;
  if (azeriteCount && !azeriteCurrent) unknown.add('effect-text-changed:BG28_707');
  if (azeriteCount && azeriteCurrent) {
    const opportunities = context.opportunities || {};
    const handSpell = hand.some(e => (opportunities.castableTavernSpellIds || []).includes(entityId(e))
      || (opportunities.buyableTavernSpells || []).some(source => source.entityId === entityId(e)));
    const shopSpell = (opportunities.buyableTavernSpells || []).find(source =>
      (context.shop || []).some(e => entityId(e) === source.entityId));
    const sourceCost = handSpell ? 0 : shopSpell?.cost;
    const elementalShop = (context.shop || []).some(e =>
      racesOf(e, context).some(race => race === 'ELEMENTAL' || race === 'ALL'));
    if (elementalShop && finite(sourceCost) && finite(opportunities.minionBuyCost)
      && finite(context.gold) && context.gold >= sourceCost + opportunities.minionBuyCost) {
      result.growth += Math.min(2, azeriteCount) * 0.55;
      unknown.add('azerite-future-spell-and-elemental-conversion');
    }
  }

  // The value of opening a cycle slot is conditional on an actual affordable
  // known battlecry opportunity, not a perpetual reward for an empty board.
  if (board.length < 7 && finite(context.cycleOpportunity?.value) && finite(context.cycleOpportunity?.cost)
      && finite(context.gold) && context.cycleOpportunity.cost >= 0 && context.gold >= context.cycleOpportunity.cost) {
    result.economy += Math.max(0, context.cycleOpportunity.value);
  }
  scheduledIncomeDetail.totalValue=scheduledIncomeDetail.value+(scheduledIncomeDetail.endTurn?.value||0);
  result.economy+=scheduledIncomeDetail.totalValue;
  scheduledIncomeDetail.unknown.forEach(reason=>unknown.add(reason));
  if(scheduledIncomeDetail.sources.length||scheduledIncomeDetail.endTurn)unknown.add('scheduled-income-survival-and-retention-conditional');
  if (!finite(context.survivalTurns)) unknown.add('survivalTurns');
  if(context.growthWindowSource==='recent-damage-estimate')unknown.add('survival-window-estimate');
  // Current trinket payout remains a single next-combat delta. Later known
  // doublings belong only to the separate conditional futureEndTurn term.
  const endgameMechanisms=context.sevenPillars&&context.counterThreats?.status==='observed'
    ?require('./opponent-counter').endgameGuidance(board,context.counterThreats):null;
  if(endgameMechanisms)result.risk-=endgameMechanisms.concentrationPenalty;
  let growthFormDetail=null;
  if(growthHorizon>1&&(_reqGoldenHammer().temporaryForms({...context,board}).length
    ||_reqHeroCurrentStats().temporaryStatMarks({...context,board}).length)){
    const cards=context.cards||context.brain?.cards||{getCard:id=>cardFor(id,context)},
      expired=_reqHeroCurrentStats().expireTurnEffects({...context,board,hand},{cards}),currentGrowth=result.growth;
    let laterGrowth=0;
    if(expired.status==='modeled'){
      laterGrowth=scoreBoard(expired.nextState.board,{...context,...expired.nextState,survivalTurns:1,projectEndTurn:false}).growth;
      if(expired.parameterGaps.length)unknown.add('temporary-golden-normal-parameters-partly-unpriced');
    }else expired.unknown.forEach(reason=>unknown.add(reason));
    result.growth=(currentGrowth+laterGrowth*(growthHorizon-1))/growthHorizon;
    growthFormDetail={currentGrowth,laterGrowth,weighted:result.growth*growthHorizon,status:expired.status,
      scope:'current-turn-effects; later-turns-after-known-stat-and-form-expiry',actualGainConfirmed:false};
  }
  // A pending incubating gift doubles the retained body's current stats once
  // on a later own-turn start. Value the conditional dividend separately
  // from current combat; do not write predicted stats into the observed board.
  const {combatGiftDetail,combatLeftGiftDetail,combatTimepieceDetail,combatStartStatsDetail,combatStartKeywords,combatDeathrattleKeywords,attackPreparations}=currentCombat;
  const delayedGiftDetail=[];
  if(growthHorizon>1&&Number.isSafeInteger(context.playerId))for(const unit of board){
    if(!unit.enchantments?.some(e=>e.cardId==='BG36_MidGameEffect_000t4e2'))continue;
    const source=_reqSpellSiphon().currentDelayedDoubling(unit,context.playerId,id=>cardFor(id,context));
    if(!source)continue;
    let weight=Math.max(0,Math.min(1,growthHorizon-source.turnsUntilStart)),weightBasis='observed-or-health-window';
    if(!weight&&!finite(context.survivalTurns)&&Number.isSafeInteger(context.round)&&context.round>0){
      const prior=_reqPassivePowerChoice(),window=prior.opportunityWindow(context);
      if(window.futureTurns>=source.turnsUntilStart){
        weight=prior.delayDiscount(context.round,source.turnsUntilStart);
        weightBasis='finite-career-delayed-option-prior';
      }
    }
    if(!weight||![source.attack*2,source.health*2].every(Number.isSafeInteger))continue;
    const projected={...unit,tags:{...unit.tags,ATK:source.attack*2,HEALTH:source.health*2}},
      gain=Math.max(0,body(projected,context,unknown).value-body(unit,context,unknown).value),value=gain*weight;
    result.futureEndTurn+=value;
    delayedGiftDetail.push({...source,weight,weightBasis,value,unpriced:'interaction-with-other-future-growth'});
  }
  if(delayedGiftDetail.length)unknown.add('dark-gift-doubling-conditional-on-survival-and-retention');
  // After the current recruit, a retained play-trigger gift remains an
  // opportunity over later turns. Reuse the existing event-rate and delay
  // prior; do not add imagined cards or grant current-turn stats.
  const playedGiftDetail=[];
  if(growthHorizon>1&&Number.isSafeInteger(context.playerId)&&Number.isSafeInteger(context.round)&&context.round>0){
    const events=(growthHorizon-1)*require('./growth-rate').FREQ_PER_TURN.perEvent,
      weight=_reqPassivePowerChoice().delayDiscount(context.round,1);
    if(events>0&&weight>0)for(const unit of board){
      if(!unit.enchantments?.some(e=>e.sourceTags?.IS_NIGHTMARE_BONUS===1||e.copiedGiftBinding))continue;
      const source=require('./card-played-gift').inspect(unit,context.playerId,id=>cardFor(id,context));
      if(!source)continue;
      const projected={...unit,tags:{...unit.tags,ATK:source.attack+source.amount*events,
        HEALTH:source.health+source.healthAmount*events}},
        gain=Math.max(0,body(projected,context,unknown).value-body(unit,context,unknown).value),value=gain*weight;
      result.futureEndTurn+=value;
      playedGiftDetail.push({...source,expectedEvents:events,weight,value,
        basis:'existing-per-event-and-delay-prior',actualGainConfirmed:false});
    }
  }
  if(playedGiftDetail.length)unknown.add('future-card-plays-and-gift-retention-unobserved');
  const scheduledStartDetail=require('./scheduled-start-growth').potential(context,board,growthHorizon,(unit,attack,health)=>
    Math.max(0,body({...unit,tags:{...unit.tags,ATK:unit.tags.ATK+attack,HEALTH:unit.tags.HEALTH+health}},context,new Set()).value
      -body(unit,context,new Set()).value));
  result.futureTurnStart=scheduledStartDetail.total;
  if(scheduledStartDetail.entries.length)unknown.add('scheduled-turn-start-growth-conditional-on-survival-and-retention');
  result.total = result.tempo + result.nextEndTurn + result.futureEndTurn + result.futureTurnStart + result.endTurnResources + result.deityAsset + result.growth * growthHorizon + result.economy + result.combo - result.risk;
  checkForecastBudget(context.forecastBudget,'board-value.complete');
  return { ...result, ...(endgameMechanisms?{endgameMechanisms}:{}), localPotential, nextEndTurnDetail, endTurnCycleDetail, futureEndTurnDetail, delayedGiftDetail, combatGiftDetail, combatLeftGiftDetail, combatTimepieceDetail, combatStartStatsDetail, combatStartKeywords, combatDeathrattleKeywords, attackPreparations, playedGiftDetail, scheduledIncomeDetail,growthHorizon,
    ...(season15EndTurnEconomy?{season15EndTurnEconomy}:{}),
    ...(growthFormDetail?{growthFormDetail}:{}),growthHorizonSource:finite(context.survivalTurns)?context.growthWindowSource||'explicit':'fallback-health',
    scheduledStartDetail,heldResourceClaims:[...heldResourceClaims],unknown: [...unknown].sort(), model: 'heuristic-utility-v2' };
}

// This reader grants no printed-stat fallback to a retained-hand increment.
// It reuses the board body's scale so deployment transfers value ownership.
function observedBodyValue(entity,context={}){
 const t=entity?.tags,c=cardFor(entity?.cardId,context),current=_reqDataCurrentVisibleState();
 if(c?.type!=='Minion'||t?.CARDTYPE!=='MINION'||!Number.isSafeInteger(entityId(entity))||entityId(entity)<=0
  ||![t.ATK,t.HEALTH].every(n=>Number.isSafeInteger(n)&&n>=0)||t.HEALTH===0||t.DAMAGE!=null&&t.DAMAGE!==0
  ||['CONTROLLER','ZONE','CARDTYPE','ATK','HEALTH'].some(k=>!current.currentTag(entity,k)))return null;
 return body(entity,context,new Set()).value;
}

// The simulator's conditional next-recruit dividend uses the same body scale
// as current recruit valuation. Never call it an observed permanent change.
function projectedBodyIncrement(entity,attack,health,context={}){
 if(!entity||![entity.attack,entity.maxHealth??entity.health,attack,health].every(n=>finite(n)&&n>=0))return null;
 const base={...entity,tags:{ATK:entity.attack,HEALTH:entity.maxHealth??entity.health,DAMAGE:0,
  ...Object.fromEntries(['DIVINE_SHIELD','WINDFURY','REBORN','TAUNT','VENOMOUS','POISONOUS'].map(k=>
   [k,entity[{DIVINE_SHIELD:'divineShield',WINDFURY:'windfury',REBORN:'reborn',TAUNT:'taunt',VENOMOUS:'venomous',POISONOUS:'poisonous'}[k]]?1:0]))}},
  after={...base,tags:{...base.tags,ATK:base.tags.ATK+attack,HEALTH:base.tags.HEALTH+health}};
 return Math.max(0,body(after,context,new Set()).value-body(base,context,new Set()).value);
}

function subtract(before, after) {
  return Object.fromEntries(['tempo', 'growth', 'economy', 'combo', 'risk', 'nextEndTurn', 'futureEndTurn', 'futureTurnStart', 'endTurnResources', 'total'].map(k => [k, before ? before[k] - after[k] : 0]));
}

function marginalValue(entity, board, context = {}, current) {
  const index = board.findIndex(e => e === entity || (entityId(entity) != null && entityId(e) === entityId(entity)));
  // A shop target has no occupied board slot to remove. Its zero marginal
  // value needs no native end-turn simulation of an identical board.
  if (index < 0) return { ...subtract(), unknown: ['entity-not-on-board'] };
  current ??= scoreBoard(board, context);
  const after = scoreBoard(board.filter((_, i) => i !== index), context);
  return { ...subtract(current, after), unknown: [...new Set([...current.unknown, ...after.unknown])].sort() };
}

// Battlegrounds stats grow EXPONENTIALLY late (doubling, rally multipliers,
// compounding engines), so any ADDITIVE buff of a fixed size is worth less and
// less as the game goes on: +3/+3 (golden +6/+6) is a huge swing on a 10/10 and
// pure noise on a 100/100. Measured across 18 journals, the Jailor
// (BG36_345) ended at a median of only 6/8 — a single game that found a
// doubling shell rode it to 3591/3589 and won, every other game held a dead
// 6/8 body. Without this discount the flat growth credit lets a spent engine
// outscore real late-game minions and keep its board slot forever.
// Multiplicative engines (poets, rally, replay-battlecry) must NOT use this:
// those scale with the board instead of being swallowed by it.
function linearBuffDiscount(context) {
  const round = Number.isFinite(context?.round) ? context.round
    : Number.isFinite(context?.turn) ? Math.ceil(context.turn / 2) : null;
  if (round == null) return 1;
  return Math.max(0.15, Math.min(1, 1 - (round - 4) * 0.13));
}

function evaluateBoard(board = [], context = {}, { baseValue, protectionFilter = () => true } = {}) {
  const value = baseValue ?? scoreBoard(board, context), protection = [];
  for (const [i, e] of board.entries()) {
    const row = { entityId: entityId(e), cardId: e.cardId, zone: 'PLAY' };
    if (!protectionFilter(row, i)) continue;
    protection.push({ ...row,
      value: value.total - scoreBoard(board.filter((_, j) => j !== i), context).total,
      reasons: (context.catalog || defaultCatalog).cards[canonicalId(e.cardId, context.catalog)]?.roles || ['current-body'] });
  }
  for (const [i, e] of (context.hand || []).entries()) {
    const row = { entityId: entityId(e), cardId: e.cardId, zone: 'HAND' };
    if (!protectionFilter(row, i)) continue;
    const after = scoreBoard(board, { ...context, hand: context.hand.filter((_, j) => i !== j) });
    protection.push({ ...row, value: value.total - after.total,
      reasons: ['留手、资源与场上受益单位的整队边际贡献'] });
  }
  return { ...value, protection };
}

function combatStartRepeat(context){
 return (context.trinkets||[]).some(e=>{
  if(e.cardId!=='BG32_MagicItem_365'||e.tags?.CONTROLLER!==context.playerId||e.tags?.BACON_TRINKET!==1
   ||!_reqDataCurrentVisibleState().visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return false;
  const c=cardFor(e.cardId,context);
  return c?.id===e.cardId&&c.dbfId===120967&&c.type==='Battleground_trinket'&&c.set==='Battlegrounds'
   &&c.text==='你的<b>战斗开始时</b>效果额外触发一次。';
 });
}
module.exports = { evaluateBoardValue: scoreBoard, deityAssetValue, deityAssetWeight, evaluateCurrentCombat, evaluateBoardTempo, evaluateBoard, marginalValue, cardFor, canonicalId, racesOf, capabilityCoverage,combatStartRepeat,beginEndTurnForecastScope,captureEndTurnForecastInputs,restoreEndTurnForecastInputs,slimEndTurnSnapshot,
  effectVerified, profileIssue, entityId, finite, clamp, verifiedRoaringBuff, verifiedPoetMultiplier,observedBodyValue,projectedBodyIncrement };
