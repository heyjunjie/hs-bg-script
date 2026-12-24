'use strict';

// 招募决策使用的局面，以及当前游戏选项能够实际执行的动作。

const _reqTribalBattlecryReplay = () => require('../brain/tribal-battlecry-replay');

const taxonomy = require('../brain/card-taxonomy');
const { isExcludedVariant } = require('../actions');
const routeTactics = require('../brain/route-tactics');
const catalogData = require('../data/card-catalog.json');
const { seasonCardData, SEASON_15_BUILD } = require('../data/season-card-data');
const healthPurchase = require('../brain/health-purchase');
const magneticMerge = require('../brain/magnetic-merge');
const darkDiscovery = require('../brain/dark-discovery');
const spellRuntimeContext = require('../brain/spell-runtime-context');
const { normTribe } = require('../data/current-static-races');
const { chooseTarget } = require('../brain/targets');
const { minionChoiceSupported, getChooseOneSpec } = require('../data/choice-capability');
const { knownUpgradeRefund, goldAfterUpgrade, maxTavernTier } = require('../brain/tempo-plan');
const upgradeRefundTerms = require('../brain/upgrade-refund');
const { Trigger, PlayMode } = require('../data/card-taxonomy-schema');
const { lowValueDrMultiplier } = require('./unit-scorer');
const { buildSynergyGraph } = require('./synergy-graph');
const { analyzeOpponentLobby, staleSlotDrag } = require('./tactical-advisor');
const { isDisposableCycleUnit, isTrinketAnchoredMinion, isProtectedTribalCore } = require('./turn-arbitrage');
const { applyDarkGiftEnrichment, darkGiftKeepWeight } = require('./dark-gift-strategy');
const { priorsOf } = require('../data/empirical-priors');
const { recruitSurvival } = require('../brain/survival-risk');

const { printedTierOf } = require('../data/card-tier');
const CATALOG_RECORDS = catalogData?.records || Object.create(null);

function canonicalCardId(cardId) {
  if (!cardId) return '';
  const byTactic = routeTactics.baseCardId(cardId);
  return taxonomy.baseId(byTactic || cardId) || byTactic || String(cardId);
}

function extractTribes(entity, cardDef, brain, record) {
  const out = new Set();
  const cid = entity?.cardId;
  if (brain && cid && typeof brain.races === 'function') {
    for (const r of brain.races(cid) || []) {
      const n = normTribe(r);
      if (n) out.add(n);
    }
  }
  for (const r of record?.printed?.races || cardDef?.races || []) {
    const n = normTribe(r);
    if (n) out.add(n);
  }
  const t = entity?.tags || {};
  for (const raw of [t.CARDRACE, t.CARDRACE2, entity?.race]) {
    const n = normTribe(raw);
    if (n) out.add(n);
  }
  return [...out];
}

function enrichEntity(raw, ctx, brain, zone, season = ctx?.mode === 'duos' ? null : seasonCardData(ctx?.clientBuild ?? ctx?.state?.parser?.clientBuild)) {
  if (!raw) return null;
  const id = raw.id ?? raw.entityId ?? null;
  const cardId = raw.cardId || '';
  const tags = raw.tags || {};
  const records = season?.catalog.records ?? CATALOG_RECORDS;
  const baseId = season?.catalog.records[cardId]?.identity.normalId || canonicalCardId(cardId);
  const rec = records[cardId] || records[baseId];
  const cardDef = season ? season.card(cardId) : cardId && brain?.card ? brain.card(cardId) : null;
  const cardType = tags.CARDTYPE || raw.cardType || rec?.printed?.type || cardDef?.type || 'MINION';
  const isMinion = cardType === 'MINION' || cardType === 'Minion';
  const isSpell = cardType === 'BATTLEGROUND_SPELL' || cardType === 'SPELL'
    || cardType === 'Battleground_Spell' || cardType === 'Spell';

  const cur = raw.live?.current;
  const atk = Number(cur?.attack ?? raw.attack ?? tags.ATK ?? rec?.printed?.attack ?? cardDef?.attack ?? 0) || 0;
  const maxHp = Number(cur?.health ?? raw.health ?? tags.HEALTH ?? rec?.printed?.health ?? cardDef?.health ?? 0) || 0;
  const damage = Number(cur?.damage ?? raw.damage ?? tags.DAMAGE ?? 0) || 0;
  const effectiveHp = Math.max(0, maxHp - Math.max(0, damage));
  const tier = Number(cur?.cardTier ?? raw.tier ?? tags.TECH_LEVEL
    ?? (season ? rec?.printed.tier : printedTierOf(cardId, cardDef))) || 1;
  const cost = isMinion
    ? (Number.isFinite(ctx?.buyCost) ? ctx.buyCost : 3)
    : (Number.isFinite(cur?.cost) ? cur.cost
      : Number.isFinite(tags.COST) ? tags.COST
      : Number.isFinite(raw.cost) ? raw.cost
      : Number.isFinite(rec?.printed?.cost) ? rec.printed.cost
      : 2);

  const mechanics = Array.isArray(cardDef?.mechanics) ? cardDef.mechanics : [];
  const text = String(tags.CARDTEXT || rec?.printed?.text || cardDef?.text || '');
  const taxEntry = taxonomy.lookup(cardId, season?.clientBuild);
  let clauses = taxonomy.resolveLiveClauses(cardId, raw, ctx, season?.clientBuild);
  if (zone === 'choice' && !clauses.length && taxEntry?.clauses?.length) clauses = taxEntry.clauses;
  const synergyAxes = taxEntry?.synergyAxes || [], roles = taxEntry?.roles || [];
  const isGolden = Boolean(tags.PREMIUM || raw.golden || taxonomy.isGoldenCardId(cardId, season?.clientBuild));

  const hasKeyword = (tag, observed) => Boolean(cur?.keywords?.[tag] ?? tags[tag] ?? observed ?? mechanics.includes(tag));
  const keywords = {
    taunt: hasKeyword('TAUNT',raw.taunt),
    divineShield: hasKeyword('DIVINE_SHIELD',raw.divineShield),
    reborn: hasKeyword('REBORN',raw.reborn),
    venomous: hasKeyword('VENOMOUS',raw.venomous),
    poisonous: hasKeyword('POISONOUS',raw.poisonous),
    windfury: hasKeyword('WINDFURY',raw.windfury),
    stealth: hasKeyword('STEALTH',raw.stealth),
    ...season?.keywordFlags(rec, tags, cur?.keywords),
    magnetic: Boolean(tags.MAGNETIC || tags.MODULAR || mechanics.includes('MAGNETIC') || mechanics.includes('MODULAR')),
    battlecry: Boolean(tags.BATTLECRY || mechanics.includes('BATTLECRY')
      || clauses.some(c => c.playMode === PlayMode.SELF_BATTLECRY)),
    deathrattle: Boolean(tags.DEATHRATTLE || raw.deathrattle || mechanics.includes('DEATHRATTLE')
      || clauses.some(c => c.trigger === Trigger.DEATHRATTLE)),
    chooseOne: Boolean(tags.CHOOSE_ONE || mechanics.includes('CHOOSE_ONE') || /抉择/.test(text)),
    spellcraft: Boolean(tags.SPELLCRAFT || mechanics.includes('SPELLCRAFT') || /塑造法术/.test(text)),
    cleave: /相邻的随从造成伤害|同时对其相邻/.test(text),
    frozen: Boolean(cur?.keywords?.FROZEN || tags.FROZEN || raw.frozen),
  };

  const printedAtk = Number(rec?.printed?.attack ?? cardDef?.attack ?? 0) || 0;
  const printedHp = Number(rec?.printed?.health ?? cardDef?.health ?? 0) || 0;
  const shopBuffTotal = isMinion ? Math.max(0, (atk - printedAtk) + (maxHp - printedHp)) : 0;

  return applyDarkGiftEnrichment({
    id, entityId: id, cardId, baseId, zone, cardType, isMinion, isSpell, isGolden,
    atk, hp: maxHp, effectiveHp, damage, statSum: atk + effectiveHp, printedStatSum: printedAtk + printedHp,
    shopBuffTotal, tier, cost, sellValue: Number.isFinite(tags.BACON_SELL_VALUE) ? tags.BACON_SELL_VALUE : 1,
    position: Number.isFinite(tags.ZONE_POSITION) ? tags.ZONE_POSITION : (raw.position ?? 0),
    tribes: extractTribes(raw, cardDef, season ? null : brain, rec), keywords, clauses, boardLifecycle: taxEntry?.boardLifecycle,
    roles, synergyAxes, text, raw, cardDef,
  }, ctx?.state || null);
}

function buildStateV5({ brain, snap, state, ctx, legal = [], previousCombat = null }) {
  const clientBuild = state?.parser?.clientBuild ?? snap?.game?.clientBuild ?? ctx?.game?.clientBuild;
  const duo = ctx?.mode === 'duos' || /DUO/.test(state?.parser?.gameType || '');
  const season = duo ? null : seasonCardData(clientBuild);
  const round = Number.isFinite(ctx?.round) ? ctx.round
    : Number.isFinite(snap?.round) ? snap.round
    : Math.max(1, Math.ceil((state?.turn || 1) / 2));
  const turn = state?.turn ?? snap?.turn ?? ctx?.turn ?? 1;
  const tier = Number(snap?.me?.hero?.tier ?? snap?.me?.tier ?? ctx?.tier ?? 1) || 1;
  const maxTier = maxTavernTier(ctx?.game || snap?.game);
  const gold = Number(ctx?.gold ?? snap?.me?.gold ?? 0) || 0;
  const buyCost = Number.isFinite(ctx?.buyCost) ? ctx.buyCost : 3;

  const rawHealth = Number.isFinite(ctx?.rawHealth) ? ctx.rawHealth
    : Number.isFinite(snap?.me?.hero?.health) ? snap.me.hero.health
    : Number.isFinite(snap?.me?.health) ? snap.me.health : 30;
  const armor = Number.isFinite(ctx?.armor) ? ctx.armor
    : Number.isFinite(snap?.me?.hero?.armor) ? snap.me.hero.armor
    : Number.isFinite(snap?.me?.armor) ? snap.me.armor : 0;
  const gameId = state?.gameId ?? ctx?.gameId ?? null;
  const survivalRisk = recruitSurvival({ health: rawHealth, armor, snapshotHealth: snap?.me?.health,
    previousCombat, recentDefeat: snap?.recentDefeat, nextOpponentCombat: snap?.nextOpponentCombat, nextOpponentId: snap?.nextOpponentId,
    game: snap?.game, round, gameId, turn, priorRisk: ctx?.survivalRisk, clientBuild: season?.clientBuild });
  const {effectiveHealth,recentDamage,emergencySurvival:acuteLethal,lowHpNoClimb,cautionHealth,prioritizeCurrentCombat}=survivalRisk;

  const lobbyTribes = [...new Set((ctx?.availableRaces || []).map(normTribe).filter(Boolean))];
  const board = (ctx?.board || []).map(e => enrichEntity(e, ctx, brain, 'board', season)).filter(Boolean);
  const hand = (ctx?.hand || []).map(e => enrichEntity(e, ctx, brain, 'hand', season)).filter(Boolean);
  const shop = (ctx?.shop || []).map(e => enrichEntity(e, ctx, brain, 'shop', season)).filter(Boolean);

  const ownedCopiesByBase = new Map();
  for (const unit of [...board, ...hand]) {
    if (!unit.isMinion || unit.isGolden || !unit.baseId) continue;
    ownedCopiesByBase.set(unit.baseId, (ownedCopiesByBase.get(unit.baseId) || 0) + 1);
  }
  const shopCopiesByBase = new Map();
  for (const offer of shop) {
    if (!offer.isMinion || offer.isGolden || !offer.baseId) continue;
    shopCopiesByBase.set(offer.baseId, (shopCopiesByBase.get(offer.baseId) || 0) + 1);
  }
  for (const offer of shop) {
    const ownedCount = ownedCopiesByBase.get(offer.baseId) || 0;
    offer.ownedCopies = ownedCount;
    offer.shopCopies = shopCopiesByBase.get(offer.baseId) || 0;
    offer.completesTriple = offer.isMinion && !offer.isGolden && ownedCount >= 2;
    offer.createsPair = offer.isMinion && !offer.isGolden && ownedCount === 1;
  }

  const techLegal = legal.find(a => a.kind === 'techUp') || null;
  const rawUpgCost = ctx?.upgradeEntity?.tags?.COST
    ?? (techLegal ? state?.entities?.get(techLegal.entityId)?.tags?.COST : null);
  const upgradeCost = Number.isFinite(rawUpgCost) ? rawUpgCost : null;
  const refundInfo = state && ctx ? upgradeRefundTerms.terms(ctx, state) : null;
  const upgradeRefund = refundInfo ? refundInfo.refund : knownUpgradeRefund(ctx?.heroPowers);
  const upgradeGoldAfter = Number.isFinite(upgradeCost)
    ? goldAfterUpgrade(gold, upgradeCost, upgradeRefund, refundInfo?.capacity ?? ctx?.goldCap) : null;

  const anomalies = [];
  const anomalyDbf = snap?.game?.anomalyDbfId ?? ctx?.game?.anomalyDbfId;
  if (Number.isFinite(anomalyDbf) && anomalyDbf > 0) {
    const anomRec = Object.values(season?.catalog.records ?? CATALOG_RECORDS).find(r => r?.identity?.dbfId === anomalyDbf);
    if (anomRec?.identity?.cardId) anomalies.push({ id: 0, cardId: anomRec.identity.cardId });
  }

  const activeModifiers = taxonomy.summarizeActiveModifiers({
    clientBuild,
    trinkets: ctx?.trinkets || [],
    heroPowers: ctx?.heroPowers || [],
    questRewardEntities: ctx?.questRewardEntities || [],
    anomalies,
    board: ctx?.board || [],
  });

  const boardMax = Number.isInteger(ctx?.boardMax) ? ctx.boardMax : 7;
  const handMax = Number.isInteger(ctx?.handMax) ? ctx.handMax : 10;
  const remainingMs = Number.isFinite(snap?.recruitRemainingMs) ? snap.recruitRemainingMs : null;
  const timeAssumed = snap?.recruitTimeAssumed === true || !Number.isFinite(remainingMs);
  const allShopFrozen = shop.length > 0 && shop.every(s => s.keywords.frozen);
  const boardStatSum = board.reduce((s, u) => s + u.statSum, 0);

  // 已观测的最大对手单体身材 vs 己方最大单体身材：决定是否进入“巨型对手”针对模式。
  const unitMax = e => Math.max(Number(e?.attack ?? e?.atk) || 0, Number(e?.health) || 0);
  let maxObservedEnemyStat = Number(ctx?.opponentThreat?.maxStat) || 0;
  for (const opp of snap?.opponents || []) {
    for (const m of opp?.lastBoard?.board || opp?.board || []) maxObservedEnemyStat = Math.max(maxObservedEnemyStat, unitMax(m));
  }
  for (const m of previousCombat?.opponentBoard || previousCombat?.opponent?.board || []) {
    maxObservedEnemyStat = Math.max(maxObservedEnemyStat, unitMax(m));
  }
  const myMaxUnitStat = board.reduce((m, u) => Math.max(m, u.atk, u.effectiveHp), 0);
  const giantEnemyThreat = round >= 9 && maxObservedEnemyStat >= 220
    && maxObservedEnemyStat >= Math.max(300, myMaxUnitStat * 1.6);

  const stateV5 = {
    gameId, revision: state?.parser?.options?.seq ?? null, clientBuild, foundationBuild:season?.clientBuild,
    round, turn, tier, maxTier, gold, buyCost, upgradeCost, upgradeRefund, upgradeGoldAfter, techLegal,
    rawHealth, armor, effectiveHealth, recentDamage, acuteLethal, cautionHealth, lowHpNoClimb, prioritizeCurrentCombat, survivalRisk,
    lobbyTribes, board, hand, shop, boardMax, handMax, requiredBoardSize: ctx?.requiredBoardSize ?? null,
    remainingMs, timeAssumed, allShopFrozen, boardStatSum, ownedCopiesByBase, shopCopiesByBase, activeModifiers,
    freeRefreshCount: Number(ctx?.freeRefreshCount || 0), freePurchaseAura: ctx?.freePurchaseAura || null,
    bloodGemStats: ctx?.bloodGemStats || snap?.me?.bloodGemStats || { attack: 1, health: 1 }, trinkets: ctx?.trinkets || [],
    heroPowers: ctx?.heroPowers || [], questRewardEntities: ctx?.questRewardEntities || [],
    anomalies, ctx, snap, bgState: state, brain, legal, previousCombat,
    maxObservedEnemyStat, myMaxUnitStat, giantEnemyThreat,
  };
  stateV5.synergyGraph = buildSynergyGraph(stateV5);
  stateV5.opponentProfile = analyzeOpponentLobby(stateV5);
  return stateV5;
}

function resolveBuyGoldCost(legalItem, shopEntity, stateV5) {
  const raw = stateV5.bgState?.entities?.get(legalItem.entityId) || shopEntity?.raw;
  if (healthPurchase.currency(raw) !== 'gold') {
    const q = healthPurchase.check(raw, stateV5.ctx, {
      cardFor: id => stateV5.brain?.card?.(id),
      action: legalItem,
    });
    if (!q.allowed) return { allowed: false, goldCost: q.goldCost, healthQuote: q, reason: q.reason };
    return { allowed: true, goldCost: 0, healthCost: q.price || 0, healthQuote: q };
  }
  const buyerRaw = legalItem.buyerId != null ? stateV5.bgState?.entities?.get(legalItem.buyerId) : null;
  const goldCost = stateV5.bgState && stateV5.brain?.buyCost
    ? stateV5.brain.buyCost(stateV5.bgState, legalItem)
    : buyerRaw?.tags?.COST ?? (shopEntity.isMinion ? stateV5.buyCost : shopEntity.cost);
  return { allowed: Number.isFinite(goldCost) && goldCost <= stateV5.gold, goldCost, healthCost: 0 };
}

function collectPurchases(groups, state, out) {
  for (const [entityId, options] of groups) {
    let selectable = options;
    if (options.length > 1) {
      const priceOf = row => row.healthQuote ? row.healthCost : row.goldCost;
      const prices = new Set(options.map(priceOf));
      if (prices.size > 1) {
        const bound = options.filter(row => {
          const raw = state.bgState?.entities?.get(row.buyerId);
          const targetId = (state.bgState?.currentEntity?.(raw) ?? raw)?.tags?.[2442];
          return targetId == null || targetId === 0 || targetId === entityId;
        });
        // The client exposes one physical shop-to-hand drag for this offer.
        // A live offer price may resolve which of several buyer addresses it uses.
        const offerPrice = state.freePurchaseAura?.offers?.find(o => o.entityId === entityId)?.observedCost
          ?? (!options[0].healthQuote && state.bgState && state.brain?.buyCost
            ? state.brain.buyCost(state.bgState, { entityId }) : null);
        selectable = new Set(bound.map(priceOf)).size <= 1 ? bound
          : bound.filter(row => Number.isFinite(offerPrice) && priceOf(row) === offerPrice);
        for (const row of options) {
          if (!selectable.includes(row)) out.unavailable.push({ ...row, reason: '当前商店格的同一拖动无法确认使用此购买价格' });
        }
      }
    }
    const equivalentBuyers = selectable.length > 1 && selectable.every(row => !row.healthQuote)
      ? selectable.map(({ buyerId, optionIndex, goldCost }) => ({ buyerId, optionIndex, goldCost })) : null;
    for (const row of selectable) {
      if (row.goldCost <= state.gold) out.buys.push(equivalentBuyers
        ? { ...row, equivalentBuyers, basedOnRevision: state.bgState?.parser?.options?.seq } : row);
    }
  }
}

function choiceVariants(legalItem, entity, stateV5) {
  const subs = legalItem.subOptions || [];
  if (!subs.length) return [{ entity, targets: legalItem.targets || [] }];
  const spec = getChooseOneSpec(entity.cardId,stateV5.foundationBuild);
  if (subs.length === 2 && !spec) return [];

  const hasBranches = entity.clauses.some(c => c.choiceBranch != null);
  return subs.flatMap((sub, position) => {
    const targetsKnown = Array.isArray(legalItem.rootTargets) && Array.isArray(sub.targets);
    if (!targetsKnown && legalItem.targets?.length) return [];
    const targets = targetsKnown ? [...new Set([...legalItem.rootTargets, ...sub.targets])] : [];
    const branch = spec?.branchIds.indexOf(sub.cardId) ?? -1;
    return [{
      entity: {
        ...entity, text: spec?.texts[branch] ?? (seasonCardData(stateV5.foundationBuild)?.catalog.records ?? CATALOG_RECORDS)[sub.cardId]?.printed?.text ?? entity.text,
        ...(hasBranches && branch >= 0 ? { choiceBranch: branch }
          : { clauses: taxonomy.resolveLiveClauses(sub.cardId, entity.raw, stateV5.ctx, stateV5.foundationBuild) }),
      },
      subOptionIndex: sub.index, subOptionCardId: sub.cardId,
      subOptionPosition: position, subOptionCount: subs.length, targets,
    }];
  });
}

function targetVariants(action, state, pickTarget) {
  const { entity, targets } = action;
  const replay = _reqTribalBattlecryReplay();
  const heldReplay = replay.heldReplay({ kind: action.kind, cardId: entity.cardId });
  if (!targets?.length) return heldReplay || isExcludedVariant(action, action) ? [] : [action];
  let ordered = [...new Set(targets)];
  if (heldReplay) {
    ordered = ordered.filter(target => !!replay.inspect(state.ctx, entity.id, target, id => state.brain.card(id), state.brain.cards));
  }
  const currentSeasonSpell = action.kind === 'play' && entity.isSpell && state.foundationBuild === SEASON_15_BUILD
    && state.ctx.mode === 'solo' && require('../brain/spell-runtime-context').season15HeldSpells().supported(entity.cardId);
  if (action.kind === 'play' && !currentSeasonSpell && !CATALOG_RECORDS[entity.cardId] && !CATALOG_RECORDS[entity.baseId]) {
    let missing;
    ordered = ordered.filter(id => {
      const result = chooseTarget({ cardId: entity.cardId, sourceEntity: entity.raw,
        targets: [id], ctx: state.ctx, brain: state.brain });
      if (!result.supported) missing = result.reason;
      return result.supported && result.target === id;
    });
    if (!ordered.length && missing && state.brain) state.brain.targetPolicyBlocked = missing;
  }
  if (action.kind === 'play' && entity?.isSpell && ordered.length > 1 && !/酒馆中/.test(entity.text || '')
    && !(state.board || []).some(u => priorsOf(u.cardId)?.shopConsumer)) {
    const boardTargets = ordered.filter(id => !(state.shop || []).some(s => s.id === id));
    if (boardTargets.length) ordered = boardTargets;
  }
  if (pickTarget && ordered.length) {
    const preferred = pickTarget(entity, ordered, state, action.kind);
    if (preferred == null) return [];
    const ranked = Array.isArray(preferred) ? preferred : [preferred];
    ordered = [...new Set([...ranked.filter(id => ordered.includes(id)), ...ordered])];
  }
  return ordered.map((target, targetRank) => ({ ...action, target, targetRank }))
    .filter(row => !isExcludedVariant(row, action)).slice(0, 3);
}

function durationOf(brain, kind) {
  if (brain && typeof brain.actionDuration === 'function') {
    const d = brain.actionDuration(kind);
    if (Number.isFinite(d) && d > 0) return d;
  }
  const defaults = { techUp: 900, buy: 950, play: 1050, sell: 1150, refresh: 750, freeze: 550, activate: 850, heroPower: 850, darkGift: 950 };
  return defaults[kind] || 900;
}

function bindDarkGiftCandidate(raw, entity, state, durationMs) {
  if (!raw || !state.bgState) return null;
  const cardFor = id => state.brain?.card?.(id);
  const ctx = spellRuntimeContext.fromState(state.bgState, cardFor);
  const button = state.bgState.currentEntity?.(raw) ?? raw;
  const expected = ctx && darkDiscovery.binding(ctx, button, cardFor);
  return expected ? { entity, darkDiscoveryExpected: expected, goldCost: expected.cost, durationMs } : null;
}

function materializeLegalActions(stateV5, pickTargetFn) {
  const out = {
    techUp: null,
    buys: [],
    plays: [],
    sells: [],
    activates: [],
    heroPowers: [],
    darkGifts: [],
    moves: [],
    unavailable: [],
    refresh: null,
    freeze: null,
  };
  const shopMap = new Map(stateV5.shop.map(s => [s.id, s]));
  const handMap = new Map(stateV5.hand.map(h => [h.id, h]));
  const boardMap = new Map(stateV5.board.map(b => [b.id, b]));
  const purchaseOptions = new Map();

  for (const item of stateV5.legal) {
    if (!item || !item.kind) continue;
    if (item.kind === 'techUp') {
      if (Number.isFinite(stateV5.upgradeCost) && stateV5.gold >= stateV5.upgradeCost) {
        out.techUp = { ...item, goldCost: stateV5.upgradeCost, durationMs: durationOf(stateV5.brain, 'techUp') };
      }
      continue;
    }
    if (item.kind === 'buy') {
      let entity = shopMap.get(item.entityId);
      if (!entity) {
        const rawFallback = stateV5.bgState?.entities?.get(item.entityId);
        if (rawFallback) entity = enrichEntity(rawFallback, stateV5.ctx, stateV5.brain, 'shop', seasonCardData(stateV5.foundationBuild));
      }
      if (!entity) continue;
      if (stateV5.hand.length >= stateV5.handMax && !entity.completesTriple) continue;
      const quote = resolveBuyGoldCost(item, entity, stateV5);
      if (!quote.allowed && (!Number.isFinite(quote.goldCost) || quote.healthQuote)) {
        out.unavailable.push({ ...item, reason: quote.reason || '当前购买价格未知' });
        continue;
      }
      if (!purchaseOptions.has(entity.id)) purchaseOptions.set(entity.id, []);
      purchaseOptions.get(entity.id).push({
        ...item,
        entity,
        goldCost: quote.goldCost,
        healthCost: quote.healthCost || 0,
        healthQuote: quote.healthQuote || null,
        durationMs: durationOf(stateV5.brain, 'buy'),
      });
      continue;
    }
    if (item.kind === 'sell') {
      const entity = boardMap.get(item.entityId);
      if (!entity) continue;
      out.sells.push({
        ...item,
        entity,
        goldCost: 0,
        goldGain: entity.sellValue,
        durationMs: durationOf(stateV5.brain, 'sell'),
      });
      continue;
    }
    if (item.kind === 'play') {
      const entity = handMap.get(item.entityId);
      if (!entity) continue;
      if (entity.isMinion && !minionChoiceSupported(entity.cardId, entity.raw?.tags, entity.cardDef)) continue;
      const durationMs = durationOf(stateV5.brain, 'play');
      if (entity.keywords.magnetic && stateV5.board.length && stateV5.bgState && stateV5.brain) {
        const attachments = magneticMerge.buildMagneticCandidates({
          brain: stateV5.brain, ctx: stateV5.ctx, state: stateV5.bgState,
          legal: [item], durationMs,
        }).sort((a, b) => (b.utility || 0) - (a.utility || 0));
        for (const [targetRank, candidate] of attachments.entries()) {
          if (!isExcludedVariant(candidate.action, item)) out.plays.push({ ...candidate.action,
            entity, goldCost: 0, isMagneticAttach: true, targetRank, durationMs });
        }
      }
      if (item.magneticOnly || (entity.isMinion && stateV5.board.length >= stateV5.boardMax)) continue;

      for (const variant of choiceVariants(item, entity, stateV5)) {
        if (!variant.targets.length && variant.subOptionIndex == null && entity.isSpell
          && /选择一个|使一个/.test(entity.text) && !/随机/.test(entity.text)) continue;
        const action = { ...item, ...variant, goldCost: 0, durationMs,
          ...(entity.keywords.magnetic ? { position: stateV5.board.length } : {}) };
        out.plays.push(...targetVariants(action, stateV5, pickTargetFn));
      }
      continue;
    }
    if (item.kind === 'activate' || item.kind === 'heroPower' || item.kind === 'darkGift') {
      const raw = stateV5.bgState?.entities?.get(item.entityId);
      const activationCost = item.kind === 'activate'
        ? require('../data/activated-effects').activationRuntime(stateV5.bgState?.currentEntity?.(raw) ?? raw)?.cost : null;
      const cost = Math.max(0, Number(activationCost ?? raw?.tags?.COST ?? 0) || 0);
      if (stateV5.gold < cost) continue;
      const sourceEnt = boardMap.get(item.entityId)
        || enrichEntity(raw, stateV5.ctx, stateV5.brain, 'play', seasonCardData(stateV5.foundationBuild));
      if (item.kind === 'activate' && item.targetZone && !item.targets?.length) continue;
      if (item.kind === 'darkGift') {
        const dg = bindDarkGiftCandidate(raw, sourceEnt, stateV5, durationOf(stateV5.brain, 'darkGift'));
        if (!dg) continue;
        out.darkGifts.push({ ...item, ...dg });
        continue;
      }
      const enriched = { ...item, entity: sourceEnt, goldCost: cost, durationMs: durationOf(stateV5.brain, item.kind) };
      const list = item.kind === 'activate' ? out.activates : out.heroPowers;
      list.push(...targetVariants(enriched, stateV5, pickTargetFn));
      continue;
    }
    if (item.kind === 'move') {
      const entity = boardMap.get(item.entityId);
      if (!entity) continue;
      const durationMs = durationOf(stateV5.brain, 'move');
      for (let position = 0; position < stateV5.board.length; position++) {
        if (stateV5.board[position] === entity) continue;
        const action = { ...item, entity, position, goldCost: 0, durationMs };
        if (!isExcludedVariant(action, item)) out.moves.push(action);
      }
      continue;
    }
    if (item.kind === 'refresh') {
      const raw = stateV5.bgState?.entities?.get(item.entityId);
      const rawCost = Number(raw?.tags?.COST ?? 1);
      const cost = item.healthRefreshExpected
        ? Math.max(0, Number(item.healthRefreshExpected.goldCost ?? 0))
        : (stateV5.freeRefreshCount > 0 ? 0 : (Number.isFinite(rawCost) ? Math.max(0, rawCost) : 1));
      if (stateV5.gold >= cost) {
        out.refresh = { ...item, goldCost: cost, durationMs: durationOf(stateV5.brain, 'refresh') };
      }
      continue;
    }
    if (item.kind === 'freeze') {
      out.freeze = { ...item, goldCost: 0, durationMs: durationOf(stateV5.brain, 'freeze') };
    }
  }
  collectPurchases(purchaseOptions, stateV5, out);
  if (out.sells.length > 1) {
    const keepWeight = item => {
      const e = item.entity;
      if (!e) return Infinity;
      const kw = e.keywords || {};
      const routeKeep = lowValueDrMultiplier(e, stateV5, stateV5.routeLifecycle) ? 0
        : stateV5.routeLifecycle?.isTrueCore?.(e.cardId, 'board') ? 1000
        : stateV5.routeLifecycle?.isSupportCard?.(e.cardId) ? 200 : 0;
      const hasHandPuller = stateV5.board.some(u => /召唤.*手牌/.test(String(u.text || '')));
      const handBuffOnly = /手牌/.test(String(e.text || '')) && !hasHandPuller && stateV5.acuteLethal && stateV5.round >= 10;
      const emergent = !handBuffOnly && stateV5.synergyGraph?.isEmergentCore(e) ? 600 : 0;
      const staleDrag = staleSlotDrag(e, stateV5, routeKeep >= 1000 || emergent > 0 || (routeKeep >= 200 && (e.tier || 1) >= 3));
      const stale = staleDrag * 28 + (stateV5.round >= 7 && (e.tier || 1) <= 2 && staleDrag > 0 ? 45 : 0);
      const tierKeep = (e.tier || 1) >= 4
        ? ((e.tier || 1) - 2) * 16 + ((e.roles?.includes('ENGINE') || e.roles?.includes('MULTIPLIER')) ? 135 : 0)
        : (e.tier || 1) * 3;
      const disposablePenalty = isDisposableCycleUnit(e, stateV5) ? 350 : 0;
      const floorKeep = routeTactics.wouldBreakMinTribeFloor(e.raw, stateV5.board.map(u => u.raw), stateV5.routeLifecycle?.active?.route?.tactic, stateV5.brain) ? 800 : 0;
      const trinketKeep = isTrinketAnchoredMinion(e, stateV5) ? 950 : 0;
      const coreTribeKeep = isProtectedTribalCore(e, stateV5) ? 700 : 0;
      const giftKeep = darkGiftKeepWeight(e, stateV5);
      return e.statSum + (kw.divineShield ? 12 : 0) + ((kw.venomous || kw.poisonous) ? 16 : 0)
        + (kw.reborn ? 6 : 0) + tierKeep + routeKeep + emergent + floorKeep + trinketKeep + coreTribeKeep + giftKeep - stale - disposablePenalty;
    };
    out.sells.sort((a, b) => keepWeight(a) - keepWeight(b));
  }
  return out;
}

module.exports = {
  normTribe, canonicalCardId, printedTierOf, enrichEntity, buildStateV5,
  bindDarkGiftCandidate, materializeLegalActions, durationOf,
};
