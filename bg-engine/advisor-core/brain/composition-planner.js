'use strict';
const defaultCatalog = require('../data/compositions-v3.json');
const { temporaryAbsentTribes } = require('../data/pool-rotation');
const { evaluateBoard, cardFor, canonicalId, entityId, racesOf, capabilityCoverage, profileIssue, finite, clamp,
  verifiedRoaringBuff, verifiedPoetMultiplier } = require('./board-value');

function normalize(snapshot = {}) {
  const hero = snapshot.me?.hero;
  return { ...snapshot, board: snapshot.board || snapshot.me?.board || [],
    hand: snapshot.hand || snapshot.me?.hand || [], trinkets: snapshot.trinkets || snapshot.me?.trinkets || [],
    gold: snapshot.gold ?? snapshot.me?.gold,
    health: snapshot.health ?? (finite(hero?.health) && finite(hero?.armor) ? hero.health + hero.armor : undefined) };
}

function resourcesFor(route, ctx, catalog, discardValue) {
  const ids = ctx.board.map(e => canonicalId(e.cardId, catalog));
  const hand = ctx.hand.map(e => canonicalId(e.cardId, catalog));
  const unknown = [];
  if (route.entryConditions.resource === 'discard-fodder') {
    const all = [...ctx.board, ...ctx.hand];
    // A fodder card enables the discard chain, so its *discard* marginal value
    // must not itself prohibit discarding it. Protect independent hand payoffs.
    const independent = discardValue();
    const usable = ctx.hand.filter(e => {
      const base = canonicalId(e.cardId, catalog);
      const protection = independent.protection.find(p => p.zone === 'HAND' && p.entityId === entityId(e));
      const pair = base === e.cardId && all.filter(x => x.cardId === base).length >= 2;
      return !pair && !(ctx.plannedCoreIds || []).some(id => id === e.cardId || id === entityId(e))
        && !(protection?.value > 1) && !(base === 'BG32_330' && ctx.board.length < 7);
    });
    const actions = ctx.opportunities?.discardSource;
    if (!finite(actions)) unknown.push('opportunities.discardSource');
    return { ready: usable.length > 0 && finite(actions) && actions > 0,
      amount: usable.length, unknown };
  }
  if (route.entryConditions.resource === 'shop-conversion') {
    const boardIds = ctx.board.map(e => canonicalId(e.cardId, catalog));
    const jailer = boardIds.includes('BG36_503') && finite(ctx.opportunities?.consume)
      && ctx.opportunities.consume > 0;
    const uzul = boardIds.includes('BG21_004') && finite(ctx.opportunities?.playDemon)
      && ctx.opportunities.playDemon > 0;
    const felboars = ctx.board.filter(e => canonicalId(e.cardId, catalog) === 'BG28_633');
    const printedFelboar = cardFor('BG28_633', ctx);
    const castable = ctx.opportunities?.castableTavernSpellIds;
    const availableCasts = Array.isArray(castable)?castable.filter(id => ctx.hand.some(e => entityId(e) === id)).length:0;
    const readyFelboars = felboars.filter(felboar => {
      const goldenCard = felboar.cardId === 'BG28_633_G' ? cardFor('BG28_633_G', ctx) : null;
      const goldenVerified = felboar.cardId !== 'BG28_633_G' || (
        goldenCard?.text === printedFelboar?.text?.replace('获得其属性值', '获得其双倍属性值')
        && goldenCard?.tags?.TAG_SCRIPT_DATA_NUM_2 === 3);
      const counter = require('./felboar-spell-counter').countdown(felboar, {advisory:true});
      if (!counter) unknown.push('felboar-spell-counter');
      return printedFelboar?.text === '在你施放{1}个法术后，吞食酒馆中的一个随从，获得其属性值。<i>（还剩{0}个！）</i>'
        && printedFelboar.tags?.TAG_SCRIPT_DATA_NUM_2 === 3 && goldenVerified
        && counter && availableCasts >= counter.remaining;
    });
    const felboarReady = readyFelboars.length > 0;
    const n = Math.max(jailer ? ctx.opportunities.consume : 0,
      uzul ? ctx.opportunities.playDemon : 0, felboarReady ? 1 : 0);
    if (!finite(ctx.opportunities?.consume) || !finite(ctx.opportunities?.playDemon)) {
      unknown.push('opportunities.shop-conversion');
    }
    const hasShop = (ctx.shop || []).some(e => e.tags?.CARDTYPE === 'MINION' || cardFor(e.cardId, ctx)?.type === 'Minion');
    const shopBuffed = (ctx.shop || []).some(e => {
      const card = cardFor(e.cardId, ctx);
      return card && ((finite(e.tags?.ATK) && finite(card.attack) && e.tags.ATK > card.attack)
        || (finite(e.tags?.HEALTH) && finite(card.health) && e.tags.HEALTH > card.health));
    });
    const growthAction = ctx.opportunities?.shopGrowth;
    if (!finite(growthAction) && !shopBuffed) unknown.push('opportunities.shopGrowth');
    return { ready: hasShop && n > 0 && (shopBuffed || (finite(growthAction) && growthAction > 0)),
      amount: n, shopBuffed, unknown };
  }
  if (route.entryConditions.resource === 'sacrifice') {
    const target = ids.some(id => ['BG25_001', 'BG25_010', 'BG25_022'].includes(id));
    const n = ctx.opportunities?.butcher;
    if (!finite(n)) unknown.push('opportunities.butcher');
    return { ready: target && hand.includes('BG28_604') && finite(n) && n > 0,
      amount: finite(n) ? n : null, unknown };
  }
  if (route.entryConditions.resource === 'hand-murloc') {
    const held = ctx.hand.filter(e => (cardFor(e.cardId, ctx)?.races || []).includes('MURLOC'));
    const bream = hand.includes('BG26_137') && finite(ctx.opportunities?.playMurloc)
      && ctx.opportunities.playMurloc > 0;
    const tidecaller = ids.includes('BG36_704') && finite(ctx.opportunities?.castMurloc)
      && ctx.opportunities.castMurloc > 0;
    if (!finite(ctx.opportunities?.playMurloc)) unknown.push('opportunities.playMurloc');
    if (!finite(ctx.opportunities?.castMurloc)) unknown.push('opportunities.castMurloc');
    return { ready: held.length > 0 && (bream || tidecaller), amount: held.length, unknown };
  }
  if (route.entryConditions.resource === 'choose-one') {
    const n = ctx.opportunities?.chooseOne;
    if (!finite(n)) unknown.push('opportunities.chooseOne');
    return { ready: finite(n) && n > 0, amount: finite(n) ? n : null, unknown };
  }
  if (route.entryConditions.resource === 'dragon-battlecry') {
    const plays = ctx.opportunities?.dragonBattlecry;
    const generators = ctx.opportunities?.dragonWhelpSource;
    if (!finite(plays)) unknown.push('opportunities.dragonBattlecry');
    if (!finite(generators)) unknown.push('opportunities.dragonWhelpSource');
    const ready = (finite(plays) && plays > 0) || (finite(generators) && generators > 0);
    return { ready, amount: finite(plays) && finite(generators) ? plays + generators : null,
      knownPlay: finite(plays) && plays > 0, generatedCardUnknown: finite(generators) && generators > 0,
      unknown };
  }
  if (route.entryConditions.resource === 'dragon-combat-buff') {
    const sources = ctx.board.filter(e => verifiedRoaringBuff(e, ctx));
    const recipients = ctx.board.filter(target => racesOf(target, ctx)
      .some(race => race === 'DRAGON' || race === 'ALL')
      && sources.some(source => entityId(source) !== entityId(target)));
    return { ready: sources.length > 0 && recipients.length > 0,
      amount: sources.length, recipients: recipients.length,
      unknown: sources.length && recipients.length ? ['combat-attack-order'] : [] };
  }
  if (route.entryConditions.resource === 'play-elemental') {
    const n = ctx.opportunities?.playElemental;
    if (!finite(n)) unknown.push('opportunities.playElemental');
    return { ready: finite(n) && n > 0, amount: finite(n) ? n : null, unknown };
  }
  if (route.entryConditions.resource === 'play-mech') {
    const n = ctx.opportunities?.playMech;
    if (!finite(n)) unknown.push('opportunities.playMech');
    return { ready: finite(n) && n > 0, amount: finite(n) ? n : null, unknown };
  }
  if (route.entryConditions.resource === 'tavern-spell') {
    const castable = ctx.opportunities?.castableTavernSpellIds;
    const buyable = ctx.opportunities?.buyableTavernSpells;
    if (!Array.isArray(castable)) unknown.push('opportunities.castableTavernSpellIds');
    if (!Array.isArray(buyable)) unknown.push('opportunities.buyableTavernSpells');
    // A spell in the shop is only an option to acquire a resource. It is not
    // credited as a trigger before purchase and a fresh legal cast option.
    if (Array.isArray(buyable) && buyable.length && !castable?.length) unknown.push('shop-spell-not-yet-castable');
    return { ready: Array.isArray(castable) && castable.length > 0,
      amount: Array.isArray(castable) ? castable.length : null,
      castableEntityIds: Array.isArray(castable) ? [...new Set(castable)].slice(0, 10) : [],
      buyable: Array.isArray(buyable) ? buyable.length : null, unknown };
  }
  if (route.entryConditions.resource === 'arcane-absorption') {
    const card = cardFor('BG35_911', ctx);
    const spellCurrent = card?.text === '使一个友方元素获得酒馆中生命值最高的随从的一半\n属性值。';
    const castable = ctx.opportunities?.castableTavernSpellIds;
    if (!Array.isArray(castable)) unknown.push('opportunities.castableTavernSpellIds');
    if (!spellCurrent) unknown.push('effect-unverified:BG35_911');
    const held = spellCurrent && Array.isArray(castable) ? ctx.hand.filter(e =>
      canonicalId(e.cardId, catalog) === 'BG35_911' && castable.includes(entityId(e))) : [];
    const shop = (ctx.shop || []).filter(e => e.tags?.CARDTYPE === 'MINION'
      || cardFor(e.cardId, ctx)?.type === 'Minion');
    const shopKnown = shop.length > 0 && shop.every(e => finite(e.tags?.ATK) && finite(e.tags?.HEALTH));
    if (!shopKnown) unknown.push('absorption-shop-stats');
    const recipient = ctx.board.some(e => racesOf(e, ctx).some(r => r === 'ELEMENTAL' || r === 'ALL'));
    return { ready: held.length > 0 && shopKnown && recipient, amount: held.length,
      castableEntityIds: held.map(entityId), unknown };
  }
  if (route.entryConditions.resource === 'pirate-spend-reward') {
    const sources = ctx.board.filter(e => ['BG36_523', 'BG33_823'].includes(canonicalId(e.cardId, catalog)));
    const remaining = sources.map(e => e.tags?.TAG_SCRIPT_DATA_NUM_1)
      .filter(n => finite(n) && n > 0 && n <= 9);
    if (!finite(ctx.gold)) unknown.push('gold');
    if (sources.length && !remaining.length) unknown.push('pirate-spend-counter');
    // Spending can create a chest or bounty. Whether that reward yields a
    // Discover or golden card is hidden until it resolves, so this is an
    // assembly signal, never proof that Hookfang will fire this turn.
    if (sources.length) unknown.push('future-discover-or-golden-outcome');
    return { ready: remaining.length > 0 && finite(ctx.gold) && ctx.gold >= Math.min(...remaining),
      amount: finite(ctx.gold) ? ctx.gold : null, unknown };
  }
  if (route.entryConditions.resource === 'core-ownership') {
    // Archetypes ported from the tutorial layer have no bespoke resource model.
    // Treat the core cards themselves as the resource: owning one proves the
    // engine is online, seeing one in the shop makes it a live candidate.
    const owned = route.coreGroups.filter(g => g.cardIds.some(id => ids.includes(id) || hand.includes(id)));
    const visible = route.coreGroups.filter(g => (ctx.shop || []).some(e =>
      g.cardIds.includes(canonicalId(e.cardId, catalog))));
    if (!Array.isArray(ctx.shop)) unknown.push('shop');
    return { ready: owned.length > 0, amount: owned.length * 2 + visible.length, unknown };
  }
  const amount = ids.filter(id => ['BG31_803', 'BG31_801', 'BG31_809', 'BG36_209'].includes(id)).length;
  return { ready: amount > 0, amount, unknown };
}

function assessCompositions(snapshot = {}, catalog = defaultCatalog, previous = snapshot.previousComposition) {
  const ctx = normalize(snapshot);
  const seenRaces = new Set(ctx.availableRaces || []);
  for (const e of [...ctx.board, ...ctx.hand, ...(ctx.shop || [])])
    for (const race of cardFor(e.cardId, ctx)?.races || []) seenRaces.add(race);
  for (const id of ctx.shopSeen || [])
    for (const race of cardFor(id, ctx)?.races || []) seenRaces.add(race);
  const rotationAbsent = temporaryAbsentTribes({ seenRaces });
  // Each scope retains its own full root and computes only the removal rows
  // actually used by discard, switching, or a ready route's core protection.
  const protectionScope = board => {
    const context = { ...ctx, catalog }, entries = [
      ...board.map((e, index) => ({ entityId: entityId(e), cardId: e.cardId, zone: 'PLAY', index })),
      ...ctx.hand.map((e, index) => ({ entityId: entityId(e), cardId: e.cardId, zone: 'HAND', index })) ];
    let baseValue;
    return filter => {
      const requested = entries.filter(filter), missing = requested.filter(row => !row.protection);
      if (missing.length) {
        const value = evaluateBoard(board, context, { baseValue,
          protectionFilter: (row, index) => missing.some(entry => entry.zone === row.zone && entry.index === index) });
        missing.forEach((entry, i) => { entry.protection = value.protection[i]; });
        baseValue = value;
      }
      return requested.map(row => row.protection);
    };
  };
  const boardProtection = protectionScope(ctx.board);
  // Discard payoffs use the independently stripped board, not the original
  // scope, unless removing discard engines leaves that board unchanged.
  let independentDiscardValue;
  const discardValue=()=>{
    if(independentDiscardValue)return independentDiscardValue;
    const independentBoard=ctx.board.filter(e=>!['BG36_311','BG36_300'].includes(canonicalId(e.cardId,catalog)));
    const protection = independentBoard.length===ctx.board.length ? boardProtection : protectionScope(independentBoard);
    return independentDiscardValue = { protection: protection(row => row.zone === 'HAND') };
  };
  const owned = [...ctx.board, ...ctx.hand, ...ctx.trinkets.map(t => typeof t === 'string' ? { cardId: t } : t)];
  const previousRoute = catalog.routes.find(r => r.id === previous?.id);
  return catalog.routes.map(route => {
    const unknown = new Set(), gates = [], reasons = [];
    const pool = id => {
      const c = cardFor(id, ctx);
      if (c?.races?.some(race => rotationAbsent.has(race))) return false;
      if (c?.isBaconPool === true) return true;
      // Current ownership or a visible shop entity proves this card exists in
      // this game, even if the installed catalog has no pool flag for it.
      const observed = [...ctx.board, ...ctx.hand, ...(ctx.shop || [])].some(e =>
        canonicalId(e.cardId, catalog) === id);
      if (observed && c?.isBaconPool !== false && c?.type === 'Minion') {
        unknown.add(`pool-metadata:${id}`);
        return true;
      }
      if (c?.isBaconPool !== false) unknown.add(`pool:${id}`);
      return false;
    };
    const groups = route.coreGroups.map(group => {
      const availableIds = group.cardIds.filter(pool);
      const matches = owned.filter(e => availableIds.includes(canonicalId(e.cardId, catalog)));
      if (!availableIds.length) gates.push(`核心组不可用：${group.id}`);
      return { ...group, availableIds, owned: matches.map(e => ({ cardId: e.cardId, entityId: entityId(e) ?? null })) };
    });
    if (Array.isArray(ctx.availableRaces)) {
      const requiredRaces = route.racesAny || [route.race];
      if (!requiredRaces.some(race => ctx.availableRaces.includes(race)))
        gates.push(`本局未开放种族：${requiredRaces.join('／')}`);
    } else unknown.add('availableRaces');
    if ((route.racesAny || [route.race]).every(race => rotationAbsent.has(race)))
      gates.push('当前赛季暂时移出：纳迦');
    const patch = !ctx.patch || !ctx.cardsPatch ? 'unknown'
      : ctx.patch === route.patch && ctx.cardsPatch === ctx.patch ? 'current' : 'incompatible';
    if (patch === 'unknown') unknown.add('patch');
    if (patch === 'incompatible') gates.push('补丁不匹配');
    const required = [...route.requiredCapabilities];
    if (owned.some(e => canonicalId(e.cardId, catalog) === 'BG36_503') && route.id === 'shopbuff-demon') {
      required.push('activate', 'verify-effect');
    }
    const capabilities = capabilityCoverage([...new Set(required)], ctx.capabilities);
    capabilities.unknown.forEach(c => unknown.add(`capability:${c}`));
    const conflicts = [];
    for (const group of groups) {
      // A clean owned alternative can satisfy a group without requiring the
      // conflicted alternative. With no owned alternative, disclose conflicts.
      const relevant = group.owned.length ? group.owned.map(e => canonicalId(e.cardId, catalog)) : group.availableIds;
      if (relevant.some(id => !profileIssue(id, ctx, catalog))) continue;
      for (const id of relevant) if (profileIssue(id, ctx, catalog)) {
        conflicts.push(id); unknown.add(profileIssue(id, ctx, catalog));
      }
    }
    // Always disclose observed hotfix conflicts, even when another branch exists.
    for (const group of groups) for (const id of group.availableIds) {
      const issue = profileIssue(id, ctx, catalog);
      if (issue) unknown.add(issue);
    }
    const axes = route.strategyAxes || {};
    const axisFor = id => (axes.keyGroupIds || []).includes(id) ? 'keyCards'
      : (axes.resourceGroupIds || []).includes(id) ? 'resourceSources'
        : (axes.payoffGroupIds || []).includes(id) ? 'payoff' : null;
    const ownedCore = groups.filter(g => g.owned.length).map(g => ({ id: g.id, role: g.role,
      cardIds: g.owned.map(e => e.cardId), entityIds: g.owned.map(e => e.entityId) }));
    const missingCore = groups.filter(g => !g.owned.length).map(g => ({ id: g.id, role: g.role,
      axis: axisFor(g.id),
      cardIds: g.availableIds, available: g.availableIds.length > 0 }));
    const resources = resourcesFor(route, ctx, catalog, discardValue);
    resources.unknown.forEach(x => unknown.add(x));
    const axisGroups = ids => (ids || []).map(id => groups.find(g => g.id === id)).filter(Boolean);
    const ownedRatio = ids => {
      const selected = axisGroups(ids);
      return selected.length === (ids || []).length && selected.length
        ? selected.filter(g => g.owned.length).length / selected.length : 0;
    };
    const keyCards = ownedRatio(axes.keyGroupIds);
    const resourceGroups = axes.resourceGroupIds || [];
    const resourceSources = resources.ready && (!resourceGroups.length || ownedRatio(resourceGroups) === 1) ? 1 : 0;
    let payoff = ownedRatio(axes.payoffGroupIds);
    if (axes.payoffCondition === 'other-tribe-body') {
      const keys = new Set(axisGroups(axes.keyGroupIds).flatMap(g => g.cardIds));
      const tribeBodies = ctx.board.filter(e => racesOf(e, ctx)
        .some(r => r === route.race || r === 'ALL'));
      payoff = tribeBodies.length > (tribeBodies.some(e => keys.has(canonicalId(e.cardId, catalog))) ? 1 : 0) ? 1 : 0;
    }
    if (axes.payoffCondition === 'mech-play-slot') {
      // A normal Mech needs an empty slot; on a full board, only a currently
      // legal Magnetic host can provide the conversion path.
      payoff = ctx.board.length < 7 || (finite(ctx.opportunities?.magneticHost)
        && ctx.opportunities.magneticHost > 0) ? 1 : 0;
    }
    if (axes.payoffCondition === 'other-board-body') {
      const keys = new Set(axisGroups(axes.keyGroupIds).flatMap(g => g.cardIds));
      payoff = ctx.board.some(e => !keys.has(canonicalId(e.cardId, catalog))) ? 1 : 0;
    }
    if (axes.payoffCondition === 'other-pirate-body') {
      const keys = new Set(axisGroups(axes.keyGroupIds).flatMap(g => g.cardIds));
      payoff = ctx.board.some(e => !keys.has(canonicalId(e.cardId, catalog))
        && racesOf(e, ctx).some(r => r === 'PIRATE' || r === 'ALL')) ? 1 : 0;
    }
    if (axes.payoffCondition === 'adjacent-buffed-dragon') {
      const sources = ctx.board.filter(e => verifiedRoaringBuff(e, ctx));
      payoff = ctx.board.some((target, index) =>
        racesOf(target, ctx).some(race => race === 'DRAGON' || race === 'ALL')
        && (verifiedPoetMultiplier(ctx.board[index - 1], ctx)
          || verifiedPoetMultiplier(ctx.board[index + 1], ctx))
        && sources.some(source => entityId(source) !== entityId(target))) ? 1 : 0;
      if (payoff) unknown.add('combat-attack-and-poet-survival');
    }
    if (route.id === 'murloc-handbuff' && payoff) {
      const boardIds = ctx.board.map(e => canonicalId(e.cardId, catalog));
      if (!boardIds.includes('BG26_354') && boardIds.includes('BG27_556') && ctx.board.length >= 7) payoff = 0;
    }
    const strategyScores = { keyCards, resourceSources, payoff };
    // Independent resource and payoff signals without a key card must not
    // crowd out a route with an owned engine. All three axes still contribute.
    const evidenceScore = 2 * keyCards + resourceSources + payoff
      + 2 * Math.min(keyCards, resourceSources, payoff);
    const missingAxes = Object.entries(strategyScores).filter(([, value]) => value < 1).map(([name]) => name);
    const available = gates.length === 0;
    const complete = missingCore.length === 0;
    const boardIds = ctx.board.map(e => canonicalId(e.cardId, catalog));
    const unsafeSelfDamage = route.id === 'shopbuff-demon' && boardIds.includes('BGS_004')
      && !boardIds.some(id => id === 'BG26_174' || id === 'BG32_873');
    const deployed = groups.every(g => g.owned.some(e => {
      const base = canonicalId(e.cardId, catalog);
      const c = cardFor(base, ctx);
      const zone = g.deploymentByCardId?.[base] || (c?.type === 'Minion' ? 'PLAY' : 'OWNED');
      if (zone === 'HAND') return ctx.hand.some(h => entityId(h) === e.entityId && h.cardId === e.cardId);
      if (zone === 'PLAY') return ctx.board.some(b => entityId(b) === e.entityId && b.cardId === e.cardId);
      return true;
    }));
    if (complete && !deployed) unknown.add('core-deployment');
    const ready = available && complete && deployed && !missingAxes.length && !unsafeSelfDamage
      && capabilities.complete && patch === 'current'
      && conflicts.length === 0 && !unknown.has('availableRaces')
      && !unknown.has('future-discover-or-golden-outcome');
    let phase = ready ? 'committed' : ownedCore.length ? 'assembling' : 'open';
    const exits = [];
    if (unsafeSelfDamage) exits.push('unsafe-self-damage');
    if (previous?.id === route.id && previous.phase === 'committed') {
      if (!complete) exits.push('core-lost');
      if (!resources.ready) exits.push('resource-unavailable');
      if (!capabilities.complete || !available) exits.push('coverage-lost');
      if (exits.length) phase = 'pivot';
    }
    if (finite(ctx.health) && ctx.health <= 10) { phase = 'survival'; exits.push('survival-pressure'); }
    // A lone engine card is still an assembling signal, never commitment.
    const commitment = ready ? 1 : clamp(Math.min(keyCards, resourceSources, payoff) * 0.5, 0, 0.5);
    const visibleEntry = axisGroups(axes.keyGroupIds).some(group =>
      group.availableIds.some(id => (ctx.shop || []).some(e => canonicalId(e.cardId, catalog) === id)))
      && finite(ctx.gold) && finite(ctx.buyCost) && ctx.gold + (ctx.sevenPillars?ctx.fundingPotential||0:0) >= ctx.buyCost
      && ctx.hand.length < (ctx.handMax??10);
    let switchCost = 0;
    if (previousRoute && previous.phase === 'committed' && previous.id !== route.id) {
      const oldIds = new Set(previousRoute.coreGroups.flatMap(g => g.cardIds));
      const newIds = new Set(route.coreGroups.flatMap(g => g.cardIds));
      switchCost = boardProtection(p => p.zone === 'PLAY' && oldIds.has(canonicalId(p.cardId, catalog))
        && !newIds.has(canonicalId(p.cardId, catalog))).reduce((s, p) => s + Math.max(0, p.value), 0) * 0.35;
      if (finite(ctx.buyCost) && ctx.buyCost >= 0) switchCost += missingCore.length * ctx.buyCost * 0.15;
      else unknown.add('buyCost');
    }
    const score = evidenceScore + (ready ? 2 : 0) + (visibleEntry ? 0.5 : 0) - switchCost
      - capabilities.unsupported.length * 0.5;
    reasons.push(`${route.name}：已有${ownedCore.length}/${groups.length}组核心`);
    reasons.push(`关键卡${keyCards.toFixed(2)}、资源来源${resourceSources.toFixed(2)}、兑现手段${payoff.toFixed(2)}`);
    if (missingCore.length) reasons.push(`缺少：${missingCore.map(g => g.id).join('、')}`);
    if (missingAxes.length) reasons.push(`尚不能锁定阵容：${missingAxes.join('、')}`);
    if (!resources.ready) reasons.push('本轮资源尚不能兑现');
    if (patch !== 'current') reasons.push(`补丁证据：${patch}`);
    if (!capabilities.complete) reasons.push('执行能力未完整覆盖');
    reasons.push(...gates);
    return { id: route.id, name: route.name, phase, available, ownedCore, missingCore, visibleEntry, strategyScores,
      evidenceScore, missingAxes, commitment, switchCost, score, resources, exitReasons: exits,
      legacyCompId: route.legacyCompId || null, coverage: { patch, ...capabilities, effectConflicts: conflicts,
        status: ready ? 'ready' : available ? 'partial' : 'unavailable' },
      protection: ready ? boardProtection(p => route.coreGroups.some(g => g.cardIds.includes(canonicalId(p.cardId, catalog)))) : [],
      reasons, unknown: [...unknown].sort(), sourceUrl: route.sourceUrl, reviewedAt: route.reviewedAt };
  });
}

function rankCompositions(snapshot = {}, catalog = defaultCatalog, previous = snapshot.previousComposition) {
  const guideRoutes = snapshot.localGuideStrategies===false?[]:require('./guide-strategy').assessGuideRoutes(snapshot);
  // 只推荐"手上/场上已经有这个流派的核心卡"的路线。
  //
  // 以前还允许 `visibleEntry`（商店里出现过一张核心卡）进推荐，后果就是
  // 玩家截图看到的：场上只有 海盗/野兽/鱼人，面板却推荐「畸变怪下毒」
  // 「进击龙」—— 因为商店里偶然刷到过它们的一张核心卡。
  // 那不是"参考"，那是误导：一张卡离成型差 4-5 张，按它打就是放弃排名。
  // 而且它挤掉了真正该看的"我手上这几张能往哪走"。
  //
  // visibleEntry 仍写进审计（还留在 r.visibleEntry 里），只是不再进推荐列表。
  const all = [...assessCompositions(snapshot, catalog, previous),...guideRoutes].filter(r => r.available
    && (r.ownedCore.length > 0 || (snapshot.sevenPillars===true||snapshot.engineLifecycle===true)&&r.visibleEntry===true
      || (r.id === previous?.id && previous.phase === 'committed')));
  all.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const incumbent = all.find(r => r.id === previous?.id);
  // Hysteresis uses current retained value. No sunk purchase cost is counted.
  if (incumbent && previous?.phase === 'committed' && !incumbent.exitReasons.length
      && all[0]?.id !== incumbent.id && all[0].score <= incumbent.score + 1.25) {
    all.splice(all.indexOf(incumbent), 1); all.unshift(incumbent);
  } else if (all[0] && incumbent && all[0].id !== incumbent.id && previous?.phase === 'committed'
      && all[0].phase === 'committed') {
    all[0] = { ...all[0], phase: 'pivot', reasons: [...all[0].reasons, '可兑现收益超过当前路线保留价值与转型成本'] };
  }
  return all.slice(0, Number.isInteger(snapshot.routeLimit)?Math.max(1,Math.min(32,snapshot.routeLimit)):3);
}

module.exports = { rankCompositions, assessCompositions };
