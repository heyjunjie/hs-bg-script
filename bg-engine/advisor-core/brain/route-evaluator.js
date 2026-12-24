'use strict';

const _reqGrowthRate = () => require('./growth-rate');
const _reqRouteSourceZones = () => require('./route-source-zones');
const _reqRouteMatrix = () => require('./route-matrix');
const _reqTripleReward = () => require('./triple-reward');
const _reqMagneticEffects = () => require('./magnetic-effects');
const _reqDeploymentOpportunity = () => require('./deployment-opportunity');
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
const _reqChoiceCapability = () => require('../data/choice-capability');
const _reqPoolView = () => require('../data/pool-view');
const { printedTierOf } = require('../data/card-tier');

const routeTactics = require('./route-tactics');
const unifiedRecruitEngine = require('./unified-recruit-engine');

// Structured meaning for every Battlegrounds card, parsed from its printed text.
// card-semantics.json / growth-specs.json 是手写维护的静态数据，运行时直接 require 加载。
let SEMANTICS = null;
function cardSemantics(cardId) {
  if (!cardId) return null;
  if (SEMANTICS === null) {
    try { SEMANTICS = require('../data/card-semantics.json').cards || {}; }
    catch (_) { SEMANTICS = {}; }
  }
  return SEMANTICS[cardId] || SEMANTICS[`${cardId}_G`] || null;
}

// Per-route growth chain (33 box tutorials × card semantics).
let SPECS = null;
function growthSpec(routeName) {
  if (!routeName) return null;
  if (SPECS === null) {
    try { SPECS = require('../data/growth-specs.json').builds || {}; }
    catch (_) { SPECS = {}; }
  }
  return SPECS[routeName] || null;
}

// Canonical (normal) id for a card, using the explicit catalog relationship.
let _CATALOG = null;
function canonicalId(id) {
  if (!id) return id;
  if (_CATALOG === null) {
    try { _CATALOG = require('../data/card-catalog.json').records || {}; }
    catch (_) { _CATALOG = {}; }
  }
  const rec = _CATALOG[id];
  if (rec && rec.identity && rec.identity.canonicalId) return rec.identity.canonicalId;
  return id;
}

// Which ring of the chain does this card fill? Route role first, then generic semantic role.
function chainRole(cardId, spec, sem, strict = false, routeName = null) {
  if (spec) {
    const want = canonicalId(cardId);
    const hit = list => (list || []).find(e => canonicalId(e.cardId) === want);
    const inEngines = hit(spec.engines);
    if (inEngines) return inEngines.role;
    const inTrans = hit(spec.transitions);
    if (inTrans) return inTrans.role;
    const inMentions = hit(spec.mentions);
    if (inMentions) return inMentions.role;
    const inCores = hit(spec.coreCards);
    if (inCores && inCores.role && inCores.role !== 'body') return inCores.role;
  }
  if (spec && routeName && !strict) {
    try {
      const mapped = _reqRouteSourceZones().sourceRole(routeName, cardId);
      if (mapped && mapped !== 'body') return mapped;
    } catch (_) { /* source graph unavailable: keep spec/semantics */ }
  }
  if (strict) return null;
  if (!sem) return null;
  const eff = sem.effects || [];
  if (eff.includes('repeat') || eff.includes('double') || eff.includes('retain')) return 'multiplier';
  if (eff.includes('bloodGem') || eff.includes('tavernSpell')) return 'resource';
  if (eff.includes('generate') || eff.includes('discover')) return 'generator';
  if (eff.includes('scaling')) return 'scaler';
  if (sem.isGrowth && /每(回合|次)|翻倍|双倍|\d+\s*倍|等同于.{0,6}属性/.test(String(sem.textPlain || ''))) {
    return 'scaler';
  }
  return null;
}

function routeStage(brain, ctx) {
  if (brain.experiment.archetypeStrategy === false) return { stage: 'no-route', name: null, missing: 0, subs: [], hasGrowthEngine: false };
  const round = Number.isFinite(ctx?.round) ? ctx.round : 1;
  const health = Number.isFinite(ctx?.health) ? ctx.health : 30;
  let prog = null;
  try { prog = brain.routeProgress(ctx); } catch (_) { prog = null; }
  const missing = prog?.missing?.length ?? 0;
  const name = prog?.name || null;
  const key = `${ctx?.gameId || '-'}:${name || '-'}:${missing}`;
  if (brain._stageKey !== key) { brain._stageKey = key; brain._stageSinceRound = round; }
  const stalledFor = Math.max(0, round - (brain._stageSinceRound ?? round));
  const subs = [];
  try {
    const spec = name ? growthSpec(name) : null;
    if (spec && missing) {
      const push = (list, weight) => (list || []).forEach(x => {
        if (x && x.role && prog.missing.includes(x.role)) subs.push({ ...x, weight });
      });
      push(spec.engines, 1);
      push(spec.coreCards, 1);
      push(spec.transitions, 0.8);
      push(spec.mentions, 0.6);
    }
  } catch (_) { /* 无规格则没有搜索目标 */ }
  let stage;
  if (!name) stage = 'no-route';
  else if (round <= 5) stage = 'opening';
  else if (missing === 0 && round >= 6) stage = 'completed';
  else if (stalledFor >= 4) stage = 'abandoned';
  else if (round >= 9 && missing === 1 && (prog?.filled || []).some(role => ['growth', 'compounder', 'scaler'].includes(role))) stage = 'hunting';
  else stage = 'filling';
  if (brain.lastDecisionAudit) {
    brain.lastDecisionAudit.routeStage = { stage, name, missing, stalledFor,
      filled: prog?.filled || [], subs: subs.length, health,
      note: '后期缺一环且已拥有有效成长源才定向搜；四轮无进展可退出，保留实际场面' };
  }
  return { stage, name, missing, filled: prog?.filled || [], stalledFor, subs,
    hasGrowthEngine: (prog?.filled || []).some(role => ['growth', 'compounder', 'scaler'].includes(role)) };
}

function sameRoleQuality(brain, cardId, role, spec, ctx) {
  try {
    if (!spec || !role) return 1;
    const all = [...(spec.engines || []), ...(spec.coreCards || []),
      ...(spec.transitions || []), ...(spec.mentions || [])]
      .filter(x => x && x.role === role && x.cardId);
    if (all.length < 2) return 1;
    const uniq = [...new Map(all.map(x => [canonicalId(x.cardId), x])).values()];
    if (uniq.length < 2) return 1;
    const gr = _reqGrowthRate();
    const score = id => {
      const sem = cardSemantics(id);
      if (!sem) return 0;
      let v = Math.min(4, gr.growthScore(sem, ctx) / 8);
      v += 0.45 * Math.min(5, (sem.effects || []).length);
      v += 0.5 * (sem.keywords || [])
        .filter(k => ['divineShield', 'taunt', 'reborn', 'windfury', 'venomous']
          .includes(k)).length;
      return v;
    };
    const ranked = uniq.map(x => ({ id: canonicalId(x.cardId), s: score(x.cardId) }))
      .sort((a, b) => b.s - a.s);
    const idx = ranked.findIndex(x => x.id === canonicalId(cardId));
    if (idx < 0) return 1;
    const span = ranked.length - 1;
    return 1 + (span ? (span - idx) / span * 0.15 : 0);
  } catch (_) { return 1; }
}

function chainTier(cardId, spec) {
  if (!spec) return null;
  const want = canonicalId(cardId);
  const has = list => (list || []).some(e => canonicalId(e.cardId) === want);
  if (has(spec.engines) || has(spec.coreCards)) return 'core';
  if (has(spec.transitions)) return 'transition';
  if (has(spec.mentions)) return 'mention';
  return null;
}

function routeProgress(brain, ctx) {
  if (brain.experiment.archetypeStrategy === false) return null;
  let commit = brain.routeCommitment;
  if (!commit?.name) { try { commit = brain.commitmentFor(ctx); } catch (_) { commit = null; } }
  const name = commit?.name;
  if (!name) return null;
  const spec = growthSpec(name);
  if (!spec) return null;
  const zones = _reqRouteSourceZones();
  const owned = [
    ...(ctx.board || []).filter(Boolean).map(e => ({ e, hint: 'PLAY' })),
    ...(ctx.hand || []).filter(Boolean).map(e => ({ e, hint: 'HAND' })),
  ];
  const MATRIX_ROLES = new Set(['growth', 'amplifier', 'multiplier', 'retain', 'resource',
    'generator', 'scaler', 'compounder']);
  const required = new Set();
  const requiredMembers = new Set();
  for (const e of spec.engines || []) if (e?.cardId) requiredMembers.add(canonicalId(e.cardId));
  for (const g of zones.coreGroups(name)) {
    for (const cid of g.cardIds || []) requiredMembers.add(canonicalId(cid));
  }
  for (const cid of requiredMembers) {
    let role = null;
    try { role = brain.chainRoleOf(cid, name); } catch (_) { role = null; }
    if (role && MATRIX_ROLES.has(role)) required.add(role);
  }
  const candidates = new Set();
  for (const list of [spec.engines, spec.coreCards, spec.transitions, spec.mentions]) {
    for (const x of list || []) if (x?.cardId) candidates.add(canonicalId(x.cardId));
  }
  for (const g of zones.coreGroups(name)) {
    for (const cid of g.cardIds || []) candidates.add(canonicalId(cid));
  }
  const subs = new Map([...required].map(role => [role, new Set()]));
  for (const cid of candidates) {
    let role = null;
    try { role = brain.chainRoleOf(cid, name); } catch (_) { role = null; }
    if (!role || !required.has(role)) continue;
    subs.get(role).add(cid);
  }
  const state = new Map([...subs.keys()].map(role => [role, { effective: false, held: false, unknown: false }]));
  for (const role of subs.keys()) {
    const ids = subs.get(role);
    for (const { e, hint } of owned) {
      if (!ids.has(canonicalId(e.cardId))) continue;
      const st = zones.entityState(name, e, hint).state;
      const row = state.get(role);
      if (st === 'effective') row.effective = true;
      else if (st === 'held' && !row.effective) row.held = true;
      else if (st === 'unknown') row.unknown = true;
    }
  }
  const filled = [], held = [], missing = [], unknown = [];
  for (const [role, row] of state) {
    if (row.effective) filled.push(role);
    else if (row.held) held.push(role);
    else if (row.unknown) unknown.push(role);
    else missing.push(role);
  }
  return { name, missing, filled, held, unknown,
    roles: Object.fromEntries([...state].map(([r, row]) => [r, row.effective])) };
}

function stageCached(brain, ctx) {
  if (brain.experiment.archetypeStrategy === false) return brain.routeStage(ctx);
  const ek = e => e ? [e.id ?? '', e.cardId ?? '', e.tags?.ZONE ?? e.zone ?? '',
    e.tags?.SILENCED ?? e.silenced ?? null, e.tags?.DORMANT ?? e.dormant ?? null,
    e.tags?.CONTROLLER ?? ''].join(':') : '';
  const key = [
    ctx?.round ?? '', ctx?.tier ?? '', brain.routeCommitment?.name ?? '',
    (ctx?.board || []).map(ek).join(','),
    (ctx?.hand || []).map(ek).join(','),
  ].join('|');
  if (brain._stageCacheKey === key && brain._stageCache) return brain._stageCache;
  let v = null;
  try { v = brain.routeStage(ctx); } catch (_) { v = null; }
  brain._stageCacheKey = key;
  brain._stageCache = v;
  return v;
}

function routeNeedTier(brain, ctx) {
  if (brain.experiment.archetypeStrategy === false) return null;
  let stage = null;
  try { stage = brain.routeStage(ctx); } catch (_) { return null; }
  if (!stage?.name || !stage.subs?.length || !stage.hasGrowthEngine) return null;
  const tier = Number.isFinite(ctx?.tier) ? ctx.tier : null;
  if (tier == null) return null;
  let minTier = Infinity;
  const cards = [];
  const { buildPoolView, recruitPoolContext } = _reqPoolView();
  const poolContext = recruitPoolContext(ctx);
  const tierLimit = ctx.maxTavernTier ?? ctx.game?.maxTavernTier ?? ctx.maxTier ?? 6;
  const pool = buildPoolView({ ...poolContext, tier: tierLimit });
  const poolById = new Map(pool.cards.map(c => [c.cardId, c]));
  for (const sub of stage.subs || []) {
    const id = sub && sub.cardId;
    if (!id) continue;
    const current = poolById.get(id);
    if (!current) continue;
    const t = current.tier;
    if (!Number.isFinite(t)) continue;
    if (t < minTier) { minTier = t; cards.length = 0; cards.push(id); }
    else if (t === minTier) cards.push(id);
  }
  if (!Number.isFinite(minTier)) return null;
  const currentSeason = poolContext.clientBuild === require('../data/season-card-data').SEASON_15_BUILD;
  const out = { minTier, cards, tier, affordableNow: minTier <= tier && (!currentSeason || pool.status === 'complete'),
    poolViewId: pool.id, poolStatus: pool.status };
  if (brain.lastDecisionAudit) brain.lastDecisionAudit.routeNeedTier = out;
  return out;
}

function routeTierAccess(state,{route,stage,routeReady,guideState,missingCores,ordinaryPool}) {
  const {tier,maxTier=6,prioritizeCurrentCombat}=state;
  const guideTiers=guideState?.ordinaryAssemblyTiers;
  const tiers=guideTiers??missingCores.map(id=>ordinaryPool?ordinaryPool.tiers.get(id):printedTierOf(id))
    .filter(value=>value>=(ordinaryPool?1:2));
  const missingCoreMinTier=tiers.length?Math.min(...tiers):guideTiers||ordinaryPool?tier:route.peakCoreTier;
  const preferCurrentShop=stage!=='scout'&&guideState?.allowAssembly===true
    &&guideState.canSearchAtCurrentTier&&guideState.ownedCore.some(group=>group.role==='growth');
  const allMissingInPool=!ordinaryPool||ordinaryPool.view.status==='complete'&&tiers.length===missingCores.length;
  const allAtThisTier=tiers.every(value=>value<=tier);
  const routeSaturated=stage==='committed'&&(guideTiers?allAtThisTier
    :tier>=5&&(missingCores.length===0||allMissingInPool&&allAtThisTier));
  let targetTier;
  if(prioritizeCurrentCombat&&(route.entry&&!routeReady||guideState&&!guideState.allowAssembly))targetTier=tier;
  else if(stage==='scout')targetTier=3;
  // Each missing role can use its cheapest alternative. Completing the guide
  // needs the highest access tier among those required roles.
  else if(guideTiers)targetTier=Math.min(maxTier,Math.max(tier,...guideTiers));
  else if(ordinaryPool)targetTier=Math.max(tier,missingCoreMinTier);
  else if(stage==='direction')targetTier=Math.max(4,Math.min(6,missingCoreMinTier));
  else targetTier=routeSaturated?tier:Math.max(tier,Math.min(6,route.peakCoreTier));
  return {targetTier,missingCoreMinTier,routeSaturated,preferCurrentShop};
}

function dominantRace(brain, ctx) {
  const counts = new Map();
  for (const e of (ctx?.board || [])) {
    for (const r of brain.races(e.cardId) || []) {
      if (r === 'ALL') continue;
      counts.set(r, (counts.get(r) || 0) + 1);
    }
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? { race: top[0], count: top[1] } : null;
}

function routePurchaseBonus(brain, entity, ctx) {
  if (brain.experiment.archetypeStrategy === false) return 0;
  if (!entity?.cardId) return 0;
  const round = Number.isFinite(ctx?.round) ? ctx.round : 0;
  if (round < 5) return 0;
  let stageInfo = null;
  let stageFactor = 1;
  try {
    stageInfo = brain.routeStage(ctx);
    stageFactor = stageInfo.stage === 'abandoned' ? 0.3
      : stageInfo.stage === 'opening' ? 0.7
        : stageInfo.stage === 'completed' ? 0.85 : 1;
  } catch (_) { stageInfo = null; stageFactor = 1; }
  let commit = brain.routeCommitment;
  if (!commit?.name) {
    try { commit = brain.commitmentFor(ctx); } catch (_) { commit = null; }
  }
  const name = commit?.name;
  if (!name) return 0;
  const spec = growthSpec(name);
  const tierOf = brain.chainTier(entity.cardId, spec);
  const inSpec = !!tierOf;
  const tierFactor = tierOf === 'core' ? 1 : tierOf === 'transition' ? 0.8 : tierOf === 'mention' ? 0.6 : 0;
  const role = brain.chainRoleOf(entity.cardId, name);
  try {
    const dom = brain.dominantRace(ctx);
    const specRaces = (spec && spec.races) || [];
    if (dom && dom.count >= 3 && specRaces.length && !specRaces.includes(dom.race)) {
      const cardRaces = brain.races(entity.cardId) || [];
      if (cardRaces.includes(dom.race)) return 1.4;
    }
  } catch (_) { /* 保持原逻辑 */ }
  let modifierSynergy = 0;
  try {
    if (stageInfo?.stage !== 'abandoned'
      && (ctx?.trinkets?.length || ctx?.heroPowers?.length || ctx?.questRewardEntities?.length)) {
      modifierSynergy = unifiedRecruitEngine.scoreCandidateWithActiveModifiers(entity, ctx) * stageFactor;
    }
  } catch (_) { modifierSynergy = 0; }
  if (!role || !inSpec) {
    const tactic = routeTactics.resolveRouteTactics(commit);
    if (round >= 6 && stageInfo?.stage !== 'abandoned' && tactic?.cyclePolicy?.fuelKind
      && routeTactics.hasActiveEngine(ctx, tactic)
      && routeTactics.matchesFuelKind(entity, brain.card(entity.cardId), brain, tactic.cyclePolicy.fuelKind)) {
      return Math.min(1.15, 0.85 * stageFactor + modifierSynergy);
    }
    return 0;
  }
  let progress = null;
  try { progress = brain.routeProgress(ctx); } catch (_) { progress = null; }
  const isMissingRing = !!(progress && progress.missing.includes(role));
  const owned = [...(ctx.board || []), ...(ctx.hand || [])];
  const same = owned.filter(e => brain.chainRoleOf(e.cardId, name) === role).length;
  const ownedRoleSet = new Set();
  for (const e of owned) {
    const r = brain.chainRoleOf(e.cardId, name);
    if (r) ownedRoleSet.add(r);
  }
  let weight;
  try {
    const rm = _reqRouteMatrix();
    weight = rm.roleWeight({
      growthType: spec.growthType || 'multiplier',
      role,
      stage: stageInfo?.stage || 'filling',
      owned: ownedRoleSet,
      missing: (progress && progress.missing) || [],
      sameCount: same,
    });
  } catch (_) {
    weight = { multiplier: 1.6, retain: 1.4, resource: 1.2, scaler: 1.0, compounder: 0.9 }[role] || 0;
  }
  if (!weight) return 0;
  const qualityFactor = brain.sameRoleQuality(entity.cardId, role, spec, ctx);
  let stack = Math.min(2.6, weight * qualityFactor * (isMissingRing ? 1.5 : 1) * tierFactor);
  if (role === 'multiplier' && progress) {
    stack += Math.min(1.0, 0.35 * (progress.filled || []).length);
  }
  return (stack + (same ? 0 : 0.4) + (isMissingRing ? 0.3 : 0)) * stageFactor + modifierSynergy;
}

function routePurchaseBonusReadOnly(brain, entity, ctx, anchor) {
  if (brain.experiment.archetypeStrategy === false) return 0;
  const branch = Object.create(brain);
  if (anchor) {
    branch.routeCommitment = anchor.routeCommitment
      ? JSON.parse(JSON.stringify(anchor.routeCommitment)) : null;
    branch._stageKey = anchor.stageKey;
    branch._stageSinceRound = anchor.stageSinceRound;
  } else {
    branch.routeCommitment = brain.routeCommitment
      ? JSON.parse(JSON.stringify(brain.routeCommitment)) : null;
    branch._stageKey = brain._stageKey;
    branch._stageSinceRound = brain._stageSinceRound;
  }
  branch.trace = () => {};
  branch._commitTrace = null;
  return branch.routePurchaseBonus(entity, ctx);
}

function routePotential(brain, ctx, anchor = null) {
  if (brain.experiment.archetypeStrategy === false) return { total: 0, roles: {}, stage: null, missing: [], raceFallback: 0 };
  ctx = _reqTripleReward().deploymentPreview(ctx, { cards: brain.cards }) || ctx;
  const board = ctx?.board || [], rawHand = ctx?.hand || [],
    blockedHeld = rawHand.filter(e => (e.tags?.CARDTYPE === 'MINION' || brain.card(e.cardId)?.type === 'Minion')
      && !_reqChoiceCapability().minionChoiceSupported(e.cardId, e.tags, brain.card(e.cardId))),
    hand = blockedHeld.length ? rawHand.filter(e => !blockedHeld.includes(e)) : rawHand;
  if (blockedHeld.length) ctx = { ...ctx, hand };
  const branch = Object.create(brain);
  branch._commitmentRoot = brain._commitmentRoot || brain;
  branch.trace = () => {};
  branch._commitTrace = null;
  branch.lastDecisionAudit = null;
  if (anchor) {
    branch.routeCommitment = anchor.routeCommitment ? { ...anchor.routeCommitment } : null;
    branch._stageKey = anchor.stageKey;
    branch._stageSinceRound = anchor.stageSinceRound;
  } else {
    branch.routeCommitment = brain.routeCommitment ? { ...brain.routeCommitment } : null;
    branch._stageKey = brain._stageKey;
    branch._stageSinceRound = brain._stageSinceRound;
  }
  let commit = branch.routeCommitment;
  if (!commit?.name) { try { commit = branch.commitmentFor(ctx); } catch (_) { commit = null; } }
  const name = commit?.name;
  if (!name) return { total: 0, roles: {}, stage: null, missing: [], raceFallback: 0 };
  const spec = growthSpec(name);
  if (!spec) return { total: 0, roles: {}, stage: null, missing: [], raceFallback: 0 };
  const progress = branch.routeProgress(ctx);
  const missing = progress?.missing || [];
  let stageInfo = null;
  try { stageInfo = branch.routeStage(ctx); } catch (_) { stageInfo = null; }
  const stage = stageInfo?.stage || 'filling';
  const stageFactor = stage === 'abandoned' ? 0.3
    : stage === 'opening' ? 0.7 : stage === 'completed' ? 0.85 : 1;
  const zones = _reqRouteSourceZones();
  const HELD_OPPORTUNITY = 0.5;
  const owned = [
    ...(board || []).filter(Boolean).map(e => ({ e, hint: 'PLAY' })),
    ...(hand || []).filter(Boolean).map(e => ({ e, hint: 'HAND' })),
  ];
  const effectiveByRole = new Map(), heldByRole = new Map(), unknownRoles = new Set(), consumableResources = [];
  for (const { e, hint } of owned) {
    if (!e.cardId) continue;
    const st = zones.entityState(name, e, hint);
    let role = null;
    try { role = branch.chainRoleOf(e.cardId, name); } catch (_) { role = null; }
    if (!role) continue;
    const kind = branch.card(e.cardId)?.type;
    if (st.zone === 'HAND' && (['SPELL', 'BATTLEGROUND_SPELL'].includes(e.tags?.CARDTYPE)
      || ['Spell', 'Battleground_spell'].includes(kind))) {
      consumableResources.push({ entityId: e.id ?? e.entityId, cardId: e.cardId, zone: 'HAND', role, value: 0,
        basis: 'one-shot-inventory-priced-by-terminal-ledger' });
      continue;
    }
    if (_reqGrowthRate().entryOnly(cardSemantics(e.cardId))) {
      consumableResources.push({ entityId: e.id ?? e.entityId, cardId: e.cardId, zone: st.zone, role, value: 0,
        basis: 'entry-effect-priced-by-transition-and-terminal-ledger' });
      continue;
    }
    const entry = { entityId: e.id ?? e.entityId, cardId: e.cardId, tier: branch.chainTier(e.cardId, spec),
      units: _reqMagneticEffects().interpreter.routeUnits(e, ctx.playerId, id => branch.card(id)) };
    if (st.state === 'effective') {
      if (!effectiveByRole.has(role)) effectiveByRole.set(role, []);
      effectiveByRole.get(role).push(entry);
    } else if (st.state === 'held') {
      if (!heldByRole.has(role)) heldByRole.set(role, []);
      heldByRole.get(role).push(entry);
    } else if (st.state === 'unknown') unknownRoles.add(role);
  }
  const ownedRoles = new Set(effectiveByRole.keys());
  const deployment = _reqDeploymentOpportunity();
  const sellableIds = anchor?.sellableIds ?? deployment.timedSaleIds(ctx, ctx.legal, kind => brain.actionDuration(kind));
  const deploymentCosts = deployment.heldDeploymentCosts({ board, hand, sellableIds,
    boardMax: ctx.boardMax ?? 7, playerId: ctx.playerId, cards: branch.cards,
    opponentThreat: ctx.opponentThreat, boardSize: ctx.boardSize ?? board.length });
  const rm = _reqRouteMatrix();
  const tierFactor = t => t === 'core' ? 1 : t === 'transition' ? 0.8 : t === 'mention' ? 0.6 : 0.6;
  const roleValue = (role, list, alreadyEffective = []) => {
    if (!list.length) return { value: 0, groups: [] };
    if (role === 'payoff') return { value: 0, groups: [], unmodeled: true };
    if (role === 'trigger') return { value: 0, groups: [], unmodeled: true };
    const cardValue = (x, sameCount) => rm.roleWeight({
      growthType: spec.growthType || 'multiplier', role, stage,
      owned: ownedRoles, missing, sameCount,
    }) * tierFactor(x.tier) * branch.sameRoleQuality(x.cardId, role, spec, ctx);
    if (role !== 'amplifier') {
      const stackValue = entries => {
        if (!entries.length) return 0;
        const units = entries.flatMap(x => Array.from({ length: x.units ?? 1 }, () => x));
        const values = units.map(x => cardValue(x, units.length)).sort((a, b) => b - a);
        return (1.5 * values[0] + values.slice(1).reduce((n, v) => n + v, 0) + 0.7) * stageFactor;
      };
      return { value: Math.max(0, stackValue([...alreadyEffective, ...list]) - stackValue(alreadyEffective)), groups: [] };
    }
    const semOf = id => cardSemantics(id) || {};
    const groups = new Map();
    for (const x of list) {
      const cid = canonicalId(x.cardId);
      const global = typeof _reqBattlecryRepeat().battlecryRepeatRule === 'function'
        && _reqBattlecryRepeat().battlecryRepeatRule(x.cardId);
      const key = global ? `global:${cid}` : `source:${cid}`;
      if (!groups.has(key)) groups.set(key, { kind: global ? 'global' : 'source', cards: [] });
      groups.get(key).cards.push(x);
    }
    let verifiedStrength = null;
    try {
      const repeats = _reqBattlecryRepeat().battlecryRepeats(
        { board, playerId: ctx?.playerId, trinkets: ctx?.trinkets,
          questRewardEntities: ctx?.questRewardEntities, heroPowers: ctx?.heroPowers },
        id => branch.card(id), { globalOnly: true });
      if (repeats?.status === 'known' && Number.isFinite(repeats.count)
        && repeats.count > 1 && (repeats.sources || []).length) verifiedStrength = repeats.count;
    } catch (_) { verifiedStrength = null; }
    let stacked = 0, groupsOut = [], strengthUnknown = false;
    for (const [key, group] of groups) {
      if (group.kind === 'global'
        && alreadyEffective.some(x => canonicalId(x.cardId) === canonicalId(group.cards[0].cardId))) {
        groupsOut.push({ key, kind: 'global', count: group.cards.length, value: 0, condition: 'capability-already-effective' });
        continue;
      }
      let copies = group.cards.length;
      let condition = null;
      if (group.kind === 'source') {
        const sem = semOf(group.cards[0].cardId);
        const needsNeighbour = (sem.mechanics || []).includes('DEATHRATTLE')
          && (sem.referencedTags || []).includes('BATTLECRY');
        if (needsNeighbour) {
          const want = canonicalId(group.cards[0].cardId);
          copies = board.filter((e, at) => e && canonicalId(e.cardId) === want
            && [board[at - 1], board[at + 1]].some(n => n && (
              (semOf(n.cardId).mechanics || []).includes('BATTLECRY')
              || (branch.card(n.cardId)?.mechanics || []).includes('BATTLECRY')))).length;
          if (!copies) condition = 'adjacent-battlecry-missing';
        }
      }
      if (condition) {
        groupsOut.push({ key, kind: 'source', count: group.cards.length, value: 0, condition });
        continue;
      }
      const same = group.kind === 'global' ? 1 : copies;
      const values = Array.from({ length: copies }, () => cardValue(group.cards[0], same)).sort((a, b) => b - a);
      const gs = group.kind === 'global'
        ? 1.5 * values[0]
        : 1.5 * values[0] + values.slice(1).reduce((n, v) => n + v, 0);
      let gstr = 1;
      if (group.kind === 'global') {
        if (verifiedStrength) gstr = verifiedStrength / 2;
        else strengthUnknown = true;
      }
      stacked += gs * gstr;
      groupsOut.push({ key, kind: group.kind, count: group.cards.length, value: gs * gstr * stageFactor,
        ...(group.kind === 'global' ? { strength: verifiedStrength, strengthUnknown } : {}) });
    }
    return { value: (stacked + (stacked > 0 ? 0.7 : 0)) * stageFactor, groups: groupsOut,
      ...(verifiedStrength != null ? { strength: verifiedStrength } : { strengthUnknown: true }) };
  };
  const roles = {};
  let total = 0;
  const roleNames = new Set([...effectiveByRole.keys(), ...heldByRole.keys(), ...unknownRoles]);
  for (const role of roleNames) {
    const eff = effectiveByRole.get(role) || [];
    const held = heldByRole.get(role) || [];
    let value = 0, info = { groups: [] }, heldValue = 0, heldDeploymentCost = 0;
    if (eff.length) { info = roleValue(role, eff); value = info.value; }
    if (held.length) {
      const pricedHeld = held.filter(x => Number.isFinite(deploymentCosts.get(x.entityId))
        && roleValue(role, [x], eff).value * HELD_OPPORTUNITY > deploymentCosts.get(x.entityId));
      const h = roleValue(role, pricedHeld, eff);
      const losses = pricedHeld.map(x => deploymentCosts.get(x.entityId));
      heldDeploymentCost = losses.length ? losses.reduce((sum, n) => sum + n, 0)
        : held.some(x => Number.isFinite(deploymentCosts.get(x.entityId)))
          ? Math.min(...held.map(x => deploymentCosts.get(x.entityId)).filter(Number.isFinite)) : null;
      heldValue = heldDeploymentCost == null ? 0 : Math.max(0, h.value * HELD_OPPORTUNITY - heldDeploymentCost);
    }
    roles[role] = { ...info, count: eff.length + held.length, effective: eff.length, held: held.length,
      value: value + heldValue,
      ...(!eff.length && !held.length && unknownRoles.has(role) ? { unknown: true } : {}),
      ...(eff.length ? {} : { heldOnly: true }),
      ...(heldValue ? { heldOpportunity: heldValue, heldFactor: HELD_OPPORTUNITY } : {}),
      ...(held.length ? { heldDeploymentCost, heldDeploymentBasis: 'observed-body-replacement-loss; full-loop-comparison-still-required' } : {}) };
    total += value + heldValue;
  }
  let raceFallback = 0;
  try {
    const dom = branch.dominantRace(ctx);
    const specRaces = spec.races || [];
    if (dom && dom.count >= 3 && specRaces.length && !specRaces.includes(dom.race)
      && [...board, ...hand].some(e => (branch.races(e.cardId) || []).includes(dom.race))) {
      raceFallback = 1.4 * stageFactor;
    }
  } catch (_) { /* no observed race evidence */ }
  return { total: total + raceFallback, roles, stage, missing, raceFallback, consumableResources,
    blockedHeld: blockedHeld.map(e => ({ entityId: e.id ?? e.entityId, cardId: e.cardId, reason: 'choose-one-execution-unavailable' })),
    routeName: name };
}

module.exports = {
  cardSemantics,
  growthSpec,
  canonicalId,
  chainRole,
  routeStage,
  sameRoleQuality,
  chainTier,
  routeProgress,
  stageCached,
  routeNeedTier,
  routeTierAccess,
  dominantRace,
  routePurchaseBonus,
  routePurchaseBonusReadOnly,
  routePotential,
};
