'use strict';
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqCardTaxonomy = () => require('./card-taxonomy');

// Pure source-scoped model, called by the shared candidate transition. It
// supplies no receipts, I/O, random outcomes or score.
// Evidence: test/fixtures/year-automatic-trigger-cards.json. The frozen old
// edition and the newer offline edition have different complete effect texts.
const REVEILLE = new Set(['BG36_367', 'BG36_367_G']);
const WRECKER = new Set(['BG36_851', 'BG36_851_G']);
const TROGG = new Set(['BG35_801', 'BG35_801_G']);
const ARCHDEMON = new Set(['BG34_PreMadeChamp_011', 'BG34_PreMadeChamp_011_G']);
const RESIDENT_PURCHASE_GROWTH = new Set(['TB_BaconShop_HERO_01_Buddy', 'TB_BaconShop_HERO_01_Buddy_G',
  'BG30_120', 'BG30_120_G', 'BG34_Giant_777', 'BG34_Giant_777_G']);
const PURCHASE_SOURCES = new Set([...REVEILLE, ...TROGG, ...ARCHDEMON, ...RESIDENT_PURCHASE_GROWTH]);
const MECH = new Set(['MECH', 'MECHANICAL', 'ALL']);
const OTHER = new Set(['BEAST', 'DEMON', 'DRAGON', 'ELEMENTAL', 'MURLOC', 'NAGA',
  'PIRATE', 'QUILBOAR', 'UNDEAD', 'ABERRATION', 'INVALID']);
const idOf = e => e?.id ?? e?.entityId;
const integer = n => Number.isSafeInteger(n) && n >= 0;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
const plain = text => typeof text === 'string' ? text.replace(/<[^>]*>/g, '').replace(/\s/g, '') : '';
const getCard = (cards, id) => cards?.getCard?.(id, false) || null;

// A snapshot may carry both representations. Neither wins a disagreement,
// and null/missing/string values are never coerced into a real counter.
function slot(entity, n) {
  const tag = `TAG_SCRIPT_DATA_NUM_${n}`, field = `scriptDataNum${n}`;
  const raw = entity?.tags?.[tag], flat = entity?.[field];
  if (own(entity?.tags, tag) && own(entity, field) && raw !== flat) return null;
  const value = own(entity?.tags, tag) ? raw : flat;
  return integer(value) ? value : null;
}
function enabled(e) {
  const t = e.tags || {};
  return !t.SILENCED && !e.silenced && !t.DORMANT && !e.dormant
    && (t.ZONE == null || t.ZONE === 'PLAY') && (e.zone == null || e.zone === 'PLAY')
    && (t.CARDTYPE == null || t.CARDTYPE === 'MINION')
    && !(Number.isFinite(t.HEALTH) && t.HEALTH - (t.DAMAGE || 0) <= 0)
    && !(Number.isFinite(e.health) && e.health <= 0);
}
function frozen(cards) {
  return cards?.cardsSource?.immutable === true
    && /^[a-f0-9]{64}$/i.test(cards.cardsSource.sha256 || '');
}
function ruleFor(card, id) {
  if (card?.id !== id || card.set !== 'Battlegrounds' || card.type !== 'Minion') return null;
  const text = plain(card.text);
  if (REVEILLE.has(id)) {
    const golden = id.endsWith('_G'), generatedCards = golden ? 2 : 1;
    const old = `在你购买{2}张牌后，随机获取${golden ? '2张' : '一张'}磁力扩音机。（还剩{0}张！）`;
    const current = `在你购买{2}张牌后，随机为本随从磁力吸附一个扩音机，并获取${golden ? '两张' : '一张'}该扩音机的复制。（还剩{0}张！）`;
    if (text !== old && text !== current) return null;
    const threshold = card.tags?.TAG_SCRIPT_DATA_NUM_3, initial = card.tags?.TAG_SCRIPT_DATA_NUM_1;
    if (!integer(threshold) || threshold < 1 || !integer(initial) || initial < 1 || initial > threshold) return null;
    return { kind: 'reveille', threshold, generatedCards, randomMagnetic: text === current };
  }
  if (TROGG.has(id)) {
    const facts = _modDataCardCatalog.records[id];
    const progress = _reqCardTaxonomy().getProgressBinding(id);
    return card.dbfId === facts.identity.dbfId && text === plain(facts.printed.templateText)
      && progress?.kind === 'purchase_count_once' ? { ...progress, kind: 'one-time-purchase-growth' } : null;
  }
  if (ARCHDEMON.has(id)) {
    const facts = _modDataCardCatalog.records[id];
    const clause = _reqCardTaxonomy().lookup(id)?.clauses.find(c =>
      c.trigger === 'ON_BUY' && c.op === 'MODIFY_STATS' && c.scope === 'BOARD' && c.params.race === 'DEMON');
    if (card.dbfId !== facts.identity.dbfId || text !== plain(facts.printed.templateText) || !clause) return null;
    const { atkSlot, hpSlot } = clause.params.slotBindings;
    return { kind: 'purchase-demon-growth', attackSlot: atkSlot, healthSlot: hpSlot };
  }
  if (RESIDENT_PURCHASE_GROWTH.has(id)) {
    const facts = _modDataCardCatalog.records[id];
    const clause = _reqCardTaxonomy().lookup(id)?.clauses.find(c =>
      c.trigger === 'ON_BUY' && c.op === 'MODIFY_STATS' && c.scope === 'SELF' && c.params.purchaseInput);
    if (card.dbfId !== facts.identity.dbfId || text !== plain(facts.printed.templateText) || !clause) return null;
    const { purchaseInput, atk, hp } = clause.params;
    return { kind: 'purchase-resident-growth', input: purchaseInput, attack: atk, health: hp };
  }
  const old = '每当你使用一张机械牌，对其磁力吸附一个{1}/{1}的卫星并提升此效果。';
  const current = '每当你使用一张机械牌，对其磁力吸附一个{1}/{2}的卫星并提升此效果。';
  if (!WRECKER.has(id) || text !== old && text !== current) return null;
  const healthSlot = text === old ? 2 : 3;
  if (!integer(card.tags?.TAG_SCRIPT_DATA_NUM_2)
    || !integer(card.tags?.[`TAG_SCRIPT_DATA_NUM_${healthSlot}`])) return null;
  return { kind: 'spark-wrecker', healthSlot };
}
function playedMech(entity, cards) {
  if (!entity) return null;
  const t = entity.tags || {}, normalize=require('../data/current-static-races').normalize,
    live=['CARDRACE','CARDRACE2'].filter(k=>t[k]!=null).map(k=>normalize(t[k]));
  const spell = ['SPELL', 'BATTLEGROUND_SPELL'].includes(t.CARDTYPE);
  const affirmative = t.BACON_SUBSET_MECH === 1 || live.some(r=>MECH.has(r));
  if (spell) return affirmative ? null : false;
  if (live.some(r=>!MECH.has(r)&&!OTHER.has(r))) return null;
  const card = getCard(cards, entity.cardId);
  const complete = card?.id === entity.cardId && card.set === 'Battlegrounds' && card.type === 'Minion';
  const rawRaces = complete ? (Array.isArray(card.races) ? card.races : card.race ? [card.race] : null) : null,
    races=rawRaces?.map(normalize);
  if (races && races.some(r => !MECH.has(r) && !OTHER.has(r))) return null;
  if (races && live.some(r=>!races.includes(r)&&!(r==='INVALID'&&!races.length))) return null;
  const printed = races ? races.some(r => MECH.has(r)) : null;
  if (t.BACON_SUBSET_MECH===1&&live.length&&!live.some(r=>MECH.has(r))&&printed!==true) return null;
  if (affirmative&&printed===false) return null;
  // A compatible primary BEAST does not negate a complete BEAST/MECH card.
  // Either observed slot can supply the Mech identity when the catalog is absent.
  if (printed!=null) return printed;
  const observed = affirmative ? true : live.length ? false : null;
  return observed ?? printed;
}

/** 'Known' cannot authorize an action
 * or erase any other handler's unknown effect. Sources are from the BEFORE
 * board. New-source/self-trigger ordering is deliberately unresolved. */
function inspectAutomaticTriggers(node, candidate, { cards } = {}) {
  const result = { status: 'known', counterUpdates: [], statGrants: [], events: [], sources: [],
    missingFacts: [], obligations: [], scope: 'automatic-triggers-only' };
  const missing = reason => result.missingFacts.push(reason);
  if (!Array.isArray(node?.board) || !candidate?.action?.kind
    || candidate.action.kind === 'play' && !Array.isArray(node.hand)) {
    missing('TRIGGER_OBSERVATIONS_MISSING'); result.status = 'unknown'; return result;
  }
  if (node?.flags?.automaticTriggerObservationRequired || node?.pendingChoice) {
    missing('FRESH_STATE_REQUIRED'); result.status = 'unknown'; return result;
  }
  const kind = candidate?.action?.kind;
  const played = kind === 'play' ? (node.hand || []).find(e => idOf(e) === candidate.action.entityId) : null;
  if (played && WRECKER.has(played.cardId)) missing('NEW_WRECKER_ENTRY_ORDER_UNVERIFIED');
  const ids = kind === 'buy' ? PURCHASE_SOURCES : kind === 'play' ? WRECKER : new Set();
  const sources = (node?.board || []).filter(e => ids.has(e.cardId) && enabled(e));
  const seen = new Set();
  const sourceBound = !sources.length || frozen(cards);
  const selected = node.cardsHash == null || node.cardsHash === cards?.cardsSource?.sha256;
  if (!sourceBound) missing('FROZEN_CARDS_BINDING_MISSING');
  if (sources.length && !selected)
    missing('SELECTED_CARDS_HASH_CONFLICT');
  const archdemons = kind === 'buy' ? observeArchdemonGrowth(node, id => getCard(cards, id)) : null;
  if (archdemons) result.missingFacts.push(...archdemons.unknown);
  const residents = kind === 'buy' && sources.some(e => RESIDENT_PURCHASE_GROWTH.has(e.cardId))
    ? observeResidentPurchaseGrowth(node, candidate.action, id => getCard(cards, id)) : null;
  if (residents) result.missingFacts.push(...residents.unknown);
  for (const entity of sources) {
    const entityId = idOf(entity), card = getCard(cards, entity.cardId), rule = ruleFor(card, entity.cardId);
    if (entityId == null || seen.has(entityId)) { missing('SOURCE_ID_UNKNOWN_OR_DUPLICATE'); continue; }
    seen.add(entityId);
    if (!rule) { missing(`COMPLETE_CARD_RULE_UNVERIFIED:${entity.cardId}`); continue; }
    const source = { entityId, cardId: entity.cardId, rule: rule.kind,
      evidence: { text: card.text, sourceSha256: cards?.cardsSource?.sha256 ?? null } };
    if (rule.kind === 'reveille') {
      const remaining = slot(entity, 1), threshold = slot(entity, 3);
      if (threshold !== rule.threshold || remaining == null || remaining < 1 || remaining > threshold) {
        missing(`LIVE_PURCHASE_COUNTER_UNKNOWN:${entityId}`); continue;
      }
      Object.assign(source, { remaining, threshold, generatedCards: rule.generatedCards,
        randomMagnetic: rule.randomMagnetic, observedSlots: { 1: remaining, 3: threshold } });
      result.sources.push(source);
      if (remaining === 1) {
        result.obligations.push({ kind: 'observe-automatic-trigger', entityId, cardId: entity.cardId,
          unknown: ['random-card-identity', 'generated-hand-state', 'counter-reset',
            ...(rule.randomMagnetic ? ['magnetic-stats-and-keywords'] : [])] });
      } else {
        result.counterUpdates.push({ entityId, cardId: entity.cardId, slot: 1, before: remaining, after: remaining - 1 });
      }
    } else if (rule.kind === 'one-time-purchase-growth') {
      const slot = rule.currentSlot;
      const remaining = currentPurchaseSlot(entity, slot);
      if (entity.tags.CONTROLLER !== node.playerId || entity.tags.CARDTYPE !== 'MINION'
        || entity.tags.ZONE !== 'PLAY' || remaining === null || remaining > rule.threshold) {
        missing(`LIVE_PURCHASE_COUNTER_UNKNOWN:${entityId}`); continue;
      }
      if (remaining === 0) continue;
      const gain = remaining === 1 ? currentGrowthPair(entity, rule.payout) : null;
      if (remaining === 1 && !gain) {
        missing(`LIVE_PURCHASE_GROWTH_UNKNOWN:${entityId}`); continue;
      }
      result.sources.push({ ...source, remaining, threshold: rule.threshold, observedSlots: { [slot]: remaining } });
      result.counterUpdates.push({ entityId, cardId: entity.cardId, slot, before: remaining, after: remaining - 1,
        ...(gain ? { gain } : {}) });
    } else if (rule.kind === 'purchase-demon-growth') {
      const gain = archdemons?.sources.find(s => s.entityId === entityId);
      if (!gain) continue;
      result.sources.push({ ...source, observedSlots: { [rule.attackSlot]: gain.attack, [rule.healthSlot]: gain.health } });
      if (gain.attack || gain.health)
        result.statGrants.push({ entityId, cardId: entity.cardId, attack: gain.attack, health: gain.health,
          targets: archdemons.targets });
    } else if (rule.kind === 'purchase-resident-growth') {
      const gain = residents?.sources.find(s => s.entityId === entityId);
      if (!gain) continue;
      result.sources.push({ ...source, observedSlots: {} });
      result.statGrants.push({ ...gain, effectId: rule.kind, targets: [gain] });
    } else {
      const mech = playedMech(played, cards);
      if (mech === false) continue;
      if (mech == null) { missing('PLAYED_TRIBE_UNKNOWN_OR_CONFLICT'); continue; }
      const attack = slot(entity, 2), health = slot(entity, rule.healthSlot);
      if (attack == null || health == null) { missing(`LIVE_SATELLITE_PARAMETERS_UNKNOWN:${entityId}`); continue; }
      Object.assign(source, { satellite: { attack, health }, nextSatellite: null,
        observedSlots: { 2: attack, [rule.healthSlot]: health } });
      result.sources.push(source);
      result.obligations.push({ kind: 'observe-automatic-trigger', entityId, cardId: entity.cardId,
        targetEntityId: idOf(played), unknown: ['magnetic-outcome', 'effect-improvement-increment'] });
      // The text does not reference slot 1 or state a growth increment. Neither
      // a printed zero nor a live slot 1 proves a countdown or future satellite.
    }
  }
  if (result.missingFacts.length) result.status = 'unknown';
  else if (result.obligations.length) result.status = 'observation_boundary';
  if (!sourceBound || !selected) {
    result.counterUpdates = [];
    result.statGrants = [];
  } else if (result.status !== 'known') {
    // The repeatable random engine keeps its atomic reset. A separate, bound
    // purchase effect still owns its counter or stats in the known prefix.
    result.counterUpdates = result.counterUpdates.filter(u => TROGG.has(u.cardId));
  }
  result.events = result.counterUpdates.map(u => ({ kind: 'automatic-counter', ...u,
    certainty: 'conditional-on-successful-action', scope: 'planning-only' }));
  return result;
}

function currentPurchaseSlot(entity, n) {
  const value = require('../data/current-script-slots').read(entity, n).value;
  return value !== null && (!own(entity, `scriptDataNum${n}`) || entity[`scriptDataNum${n}`] === value) ? value : null;
}

function currentGrowthPair(entity, payout) {
  const attack = currentPurchaseSlot(entity, payout.attackSlot), health = currentPurchaseSlot(entity, payout.healthSlot);
  return attack === null || health === null ? null : { attack, health };
}

function observeArchdemonGrowth(node, cardFor) {
  const active = (node.board || []).filter(e => ARCHDEMON.has(e.cardId) && enabled(e));
  if (!active.length) return null;
  const sources = [], targets = [], unknown = [];
  const current = require('../data/current-visible-state');
  for (const unit of active) {
    const entityId = idOf(unit), card = cardFor(unit.cardId), rule = ruleFor(card, unit.cardId);
    const pair = rule && currentGrowthPair(unit, rule);
    if (unit.tags?.CONTROLLER !== node.playerId || unit.tags?.ZONE !== 'PLAY' || unit.tags?.CARDTYPE !== 'MINION' || !pair) {
      unknown.push(`LIVE_DEMON_PURCHASE_SOURCE_UNKNOWN:${entityId}`);
      continue;
    }
    sources.push({ entityId, cardId: unit.cardId, ...pair });
  }
  if (!sources.length) return { sources, targets, unknown };
  const attackGain = sources.reduce((sum, s) => sum + s.attack, 0);
  const healthGain = sources.reduce((sum, s) => sum + s.health, 0);
  if (!attackGain && !healthGain) return { sources, targets, unknown };
  const { read } = require('../data/current-effective-races');
  for (const unit of node.board) {
    const tags = unit.tags, entityId = idOf(unit);
    if (tags?.CONTROLLER !== node.playerId || tags?.ZONE !== 'PLAY' || tags?.CARDTYPE !== 'MINION'
      || tags.DORMANT || unit.dormant || Number.isFinite(tags.HEALTH) && tags.HEALTH <= (tags.DAMAGE || 0)) continue;
    const effective = read(unit, node, cardFor);
    if (!effective) {
      unknown.push(`LIVE_DEMON_PURCHASE_TARGET_TYPE_UNKNOWN:${entityId}`);
      continue;
    }
    if (!effective.races.some(race => race === 'DEMON' || race === 'ALL')) continue;
    if (![tags.ATK, tags.HEALTH].every(integer) || !['ATK','HEALTH'].every(k => current.currentTag(unit, k))) {
      unknown.push(`LIVE_DEMON_PURCHASE_TARGET_STATS_UNKNOWN:${entityId}`);
      continue;
    }
    targets.push({ entityId, cardId: unit.cardId, attack: tags.ATK, health: tags.HEALTH, attackGain, healthGain });
  }
  return { sources, targets, unknown };
}

function observeResidentPurchaseGrowth(node, action, cardFor) {
  if (action?.kind !== 'buy') return null;
  const active = (node.board || []).filter(e => RESIDENT_PURCHASE_GROWTH.has(e.cardId) && enabled(e));
  if (!active.length) return null;
  const bought = node.shop?.find(e => idOf(e) === action.entityId && e.cardId === action.cardId);
  const current = require('../data/current-visible-state');
  const facts = _modDataCardCatalog.records;
  const definition = bought && cardFor(bought.cardId);
  const tags = bought?.tags;
  const fromShop = node.botPlayerId != null && tags?.CONTROLLER === node.botPlayerId
    && current.visible(bought, { types: ['MINION', 'SPELL', 'BATTLEGROUND_SPELL'], zones: ['PLAY'] })
    && definition?.id === bought.cardId && definition.dbfId === facts[bought.cardId]?.identity.dbfId;
  const minion = fromShop && tags.CARDTYPE === 'MINION' && definition.type === 'Minion';
  const spell = fromShop && require('./spell-trigger-source').spellTriggerSource(bought, cardFor) === 'tavern';
  const sources = [], targets = [], unknown = [];
  let elemental, orderUnknown;
  for (const source of active) {
    const entityId = idOf(source), cardId = source.cardId, rule = ruleFor(cardFor(cardId), cardId);
    const t = source.tags;
    if (!rule || !current.visible(source, { zones: ['PLAY'] }) || t.CONTROLLER !== node.playerId) {
      unknown.push(`LIVE_PURCHASE_RESIDENT_SOURCE_UNKNOWN:${entityId}`);
      continue;
    }
    if (!minion && !spell) {
      unknown.push(`LIVE_PURCHASE_RESIDENT_INPUT_UNKNOWN:${entityId}`);
      continue;
    }
    const { type, value, multiplier, race } = rule.input;
    if (type === 'minion' && !minion) continue;
    let attack = rule.attack, health = rule.health;
    if (value === 'tier') {
      const printedTier = facts[bought.cardId].printed.tier;
      const tier = own(tags, 'TECH_LEVEL')
        ? (current.currentTag(bought, 'TECH_LEVEL') ? tags.TECH_LEVEL : null)
        : !bought.tagSources?.TECH_LEVEL && integer(printedTier) && printedTier === definition.techLevel
          ? require('../data/card-tier').printedTierOf(bought.cardId, definition) : null;
      if (!integer(tier) || tier < 1 || tier > 7) {
        unknown.push(`LIVE_PURCHASE_RESIDENT_TIER_UNKNOWN:${entityId}`);
        continue;
      }
      attack = health = tier * multiplier;
    } else if (value === 'stats') {
      if (elemental === undefined) {
        const effective = require('../data/current-effective-races').read(bought, node, cardFor);
        elemental = effective ? effective.races.some(r => r === race || r === 'ALL') : null;
      }
      if (elemental === false) continue;
      if (elemental === null) {
        unknown.push(`LIVE_PURCHASE_RESIDENT_RACE_UNKNOWN:${entityId}`);
        continue;
      }
      if (orderUnknown === undefined) {
        const probe = { flags: {} };
        require('./purchase-growth').markUnmodeledPurchase(probe, node);
        orderUnknown = !!(probe.flags.purchaseGrowthObservationRequired || action.purchaseGrowthExpected
          || action.gildedPurchaseExpected
          || require('./next-purchase-golden').matchesPurchase(node, bought, cardFor)
          || require('./copy-eligibility').copyAcquisition(bought, node, { getCard: cardFor }).completes);
      }
      if (orderUnknown) {
        unknown.push(`LIVE_PURCHASE_RESIDENT_STAT_READ_ORDER_UNKNOWN:${entityId}`);
        continue;
      }
      if (![tags.ATK, tags.HEALTH].every(integer) || tags.HEALTH < 1
        || !['ATK','HEALTH'].every(k => current.currentTag(bought, k))
        || require('./minion-copy').currentDamage(bought) !== 0) {
        unknown.push(`LIVE_PURCHASE_RESIDENT_INPUT_STATS_UNKNOWN:${entityId}`);
        continue;
      }
      attack = tags.ATK * multiplier;
      health = tags.HEALTH * multiplier;
    }
    if (![attack, health, t.ATK, t.HEALTH].every(integer)
      || !['ATK','HEALTH'].every(k => current.currentTag(source, k))) {
      unknown.push(`LIVE_PURCHASE_RESIDENT_PAYOUT_UNKNOWN:${entityId}`);
      continue;
    }
    if (!attack && !health) continue;
    sources.push({ entityId, cardId, attack, health,
      ...(value === 'stats' ? { purchaseRead: { entityId: idOf(bought), cardId: bought.cardId,
        attack: tags.ATK, health: tags.HEALTH } } : {}) });
    targets.push({ entityId, cardId, attack: t.ATK, health: t.HEALTH, attackGain: attack, healthGain: health });
  }
  return { sources, targets, unknown };
}

function applyAutomaticCounterUpdates(draft, automatic, { cards, forecastBudget, random } = {}) {
  let unknown = null;
  const updates = new Map();
  for (const update of automatic.counterUpdates) {
    const source = draft.board.find(e => idOf(e) === update.entityId);
    if (!source || source.cardId !== update.cardId || slot(source, update.slot) !== update.before) {
      if (!TROGG.has(update.cardId)) return { status: 'unsupported', reason: 'AUTOMATIC_COUNTER_CONTRADICTION' };
      unknown = 'purchase-counter-source-changed';
      continue;
    }
    updates.set(update.entityId, update);
  }
  if (updates.size) draft.board = draft.board.map(e => {
    const update = updates.get(idOf(e));
    return update ? { ...e, [`scriptDataNum${update.slot}`]: update.after,
      tags: { ...e.tags, [`TAG_SCRIPT_DATA_NUM_${update.slot}`]: update.after } } : e;
  });
  const grants = [...updates.values()].filter(u => u.gain).map(u => ({
    entityId: u.entityId, cardId: u.cardId, ...u.gain, targets: [u], effectId: 'one-time-purchase-growth',
  })).concat(automatic.statGrants.map(g => ({ effectId: 'purchase-demon-growth', ...g })));
  for (const grant of grants) {
    const read = grant.purchaseRead;
    if (read && !draft.hand.some(e => idOf(e) === read.entityId && e.cardId === read.cardId
      && e.tags?.ATK === read.attack && e.tags?.HEALTH === read.health)) {
      unknown = 'purchase-resident-stat-read-order-unobserved';
      continue;
    }
    const source = draft.board.find(e => idOf(e) === grant.entityId && e.cardId === grant.cardId);
    const targets = grant.targets.filter(t => draft.board.some(e => idOf(e) === t.entityId && e.cardId === t.cardId));
    if (!source || targets.length !== grant.targets.length) unknown = 'purchase-growth-roster-changed';
    if (!source || !targets.length) continue;
    require('./decision-budget').checkForecastBudget(forecastBudget, 'automatic-purchase-payout');
    const result = require('./sdk-end-turn').project(draft, source, { cards, random, projectedOrder: true,
      primaryStatSequence: targets.map(t => ({
        targetId: t.entityId, targetZone: 'BOARD', attack: grant.attack, health: grant.health,
      })) });
    if (result.status !== 'modeled') {
      unknown = result.reason ?? 'purchase-growth-native-callback-unobserved';
      continue;
    }
    if (result.unpriced?.length) unknown = result.unpriced[0];
    draft.transitionEvents = [...(draft.transitionEvents || []), ...result.events.map(event => ({
      ...event, sourceId: String(event.sourceEntityId), targetId: String(event.targetId),
      effectId: grant.effectId, phase: 'recruit',
      lifetime: event.lifetime ?? 'permanent', uncertainty: 'deterministic',
      ...(event.zone === 'board' && targets.some(t => t.entityId === event.targetId)
        && event.attack >= grant.attack && event.health >= grant.health && event.attack + event.health > 0
        ? { purchaseBoardGrowth: true } : {}),
    }))];
  }
  return unknown ? { status: 'observation_boundary', reason: unknown } : { status: 'known' };
}

function observeTrogg(entity, owner, cardFor) {
  if (!TROGG.has(entity?.cardId) || entity.tags?.CONTROLLER !== owner || entity.tags.ZONE !== 'PLAY'
    || entity.tags.CARDTYPE !== 'MINION' || !enabled(entity)) return null;
  const rule = ruleFor(cardFor?.(entity.cardId), entity.cardId);
  if (!rule) return null;
  const remaining = currentPurchaseSlot(entity, rule.currentSlot);
  return { entityId: idOf(entity), cardId: entity.cardId, owner, remaining, growth: currentGrowthPair(entity, rule.payout) };
}

function troggReceipts(before, after) {
  const rows = [];
  for (const source of before || []) {
    if (!(source.remaining > 0)) continue;
    const current = after?.find(e => e.entityId === source.entityId && e.cardId === source.cardId && e.owner === source.owner);
    const counterStatus = current?.remaining === source.remaining - 1 ? 'observed' : 'unobserved';
    const payoutDue = source.remaining === 1, gain = source.growth;
    const growthObserved = payoutDue && counterStatus === 'observed' && gain
      && Number.isFinite(source.attack) && Number.isFinite(source.health)
      && current.attack === source.attack + gain.attack && current.health === source.health + gain.health;
    rows.push({ entityId: source.entityId, cardId: source.cardId, before: source.remaining, after: current?.remaining ?? null,
      counterStatus, payout: payoutDue ? (growthObserved ? 'consistent-not-attributed' : 'unobserved') : 'not-due',
      ...(growthObserved ? { observedGrowth: gain } : {}) });
  }
  return rows;
}

function legalFirst(action, legal) {
  return legal.some(a => a.kind === action.kind && a.entityId === action.entityId
    && a.optionIndex === action.optionIndex && a.subOptionIndex === action.subOptionIndex
    && (a.target === action.target || action.target != null && a.targets?.includes(action.target)));
}

/** Proposed SAME-TURN prefix, not an execution plan. Parent must supply a
 * verified base adapter for costs/movements/other triggers, excluding just
 * these effects. The model never disables a runtime feature itself.
 * Future option availability and unresolved trigger outcomes remain obligations.
 */
function planAutomaticTriggerPrefix({ snapshot, candidates = [], legal = [], cards, applyBaseTransition } = {}) {
  let node = snapshot ? structuredClone(snapshot) : null;
  const steps = [], prefixChecks = [], events = [], missingFacts = [];
  const obligations = structuredClone(snapshot?.obligations || []);
  const finish = (status, reason) => {
    if (reason) missingFacts.push(reason);
    if (status === 'observation_boundary' && node && !node.flags?.automaticTriggerObservationRequired) {
      node.flags = { ...node.flags, automaticTriggerObservationRequired: {
        reason: 'base-transition-requires-fresh-state', sources: [] } };
    }
    return { status, scope: 'automatic-triggers-only', steps, prefixChecks, events,
      missingFacts, nextState: node,
      resourceOutcome: node ? { gold: node.gold, boardSize: node.board?.length,
        handSize: node.hand?.length, shopSize: node.shop?.length } : null,
      completion: { closed: status === 'known' && !obligations.length, obligations } };
  };
  if (!node || !integer(node.gold) || !integer(node.turn) || node.turn < 1
    || typeof node.rulesVersion !== 'string' || !node.rulesVersion
    || !integer(node.boardMax) || node.boardMax < 1 || !integer(node.handMax) || node.handMax < 1
    || !['board', 'hand', 'shop'].every(k => Array.isArray(node[k]))) return finish('unknown', 'RESOURCE_TURN_RULE_UNKNOWN');
  if (node.board.length > node.boardMax || node.hand.length > node.handMax) return finish('illegal', 'INITIAL_CAPACITY_INVALID');
  if (node.flags?.automaticTriggerObservationRequired || node.pendingChoice) return finish('unknown', 'FRESH_STATE_REQUIRED');
  if (typeof applyBaseTransition !== 'function') return finish('unknown', 'BASE_TRANSITION_REQUIRED');
  if (!candidates.length) return finish('unknown', 'PREFIX_EMPTY');
  for (const [stepIndex, candidate] of candidates.entries()) {
    const action = candidate?.action;
    if (!action || !['buy', 'play', 'sell', 'techUp', 'refresh'].includes(action.kind)) return finish('unknown', 'ACTION_UNMODELED');
    if (stepIndex === 0 && !legalFirst(action, legal)) return finish('illegal', 'FIRST_ACTION_NOT_LEGAL');
    if (action.kind === 'buy' && (candidate.shopEntity !== action.entityId
      || !node.shop.some(e => idOf(e) === action.entityId)
      || !candidate.addHand || Array.isArray(candidate.addHand)
      || idOf(candidate.addHand) !== action.entityId)
      || action.kind === 'play' && (candidate.handEntity !== action.entityId
        || !node.hand.some(e => idOf(e) === action.entityId))
      || action.kind === 'sell' && (candidate.removeBoard !== action.entityId
        || !node.board.some(e => idOf(e) === action.entityId))) return finish('illegal', 'ACTION_ENTITY_CONFLICT');
    if (!integer(candidate.cost) || candidate.gainGold != null && !integer(candidate.gainGold)) return finish('unknown', 'COST_OR_REFUND_UNKNOWN');
    if (candidate.cost > node.gold) return finish('illegal', 'INSUFFICIENT_UPFRONT_GOLD');
    if (action.kind === 'buy' && node.hand.length >= node.handMax) return finish('illegal', 'HAND_FULL_BEFORE_PURCHASE');
    const automatic = inspectAutomaticTriggers(node, candidate, { cards });
    if (automatic.status === 'unknown') { missingFacts.push(...automatic.missingFacts); return finish('unknown'); }
    const base = applyBaseTransition(structuredClone(node), candidate, { cards });
    if (base?.status !== 'known' || !base.nextState) {
      obligations.push({ kind: 'observe-base-transition', stepIndex, reasons: base?.reasons || [] });
      return finish(base?.status === 'observation_boundary' ? 'observation_boundary'
        : base?.status === 'illegal' ? 'illegal' : 'unknown', 'BASE_TRANSITION_NOT_KNOWN');
    }
    const next = structuredClone(base.nextState), gainGold = candidate.gainGold ?? 0;
    if (['turn', 'rulesVersion', 'boardMax', 'handMax'].some(k => next[k] !== snapshot[k]))
      return finish('unknown', 'BASE_SAME_TURN_RULE_CONFLICT');
    if (next.gold !== node.gold - candidate.cost + gainGold
      || !['board', 'hand', 'shop'].every(k => Array.isArray(next[k]))) return finish('unknown', 'BASE_RESOURCE_CONTRADICTION');
    if (next.board.length > node.boardMax || next.hand.length > node.handMax || next.gold < 0) return finish('illegal', 'CAPACITY_PREFIX');
    for (const source of automatic.sources) {
      const e = next.board.find(e => idOf(e) === source.entityId);
      if (!e || e.cardId !== source.cardId || Object.entries(source.observedSlots)
        .some(([n, value]) => slot(e, Number(n)) !== value)) return finish('unknown', 'BASE_AUTOMATIC_COUNTER_CHANGED');
    }
    if (automatic.counterUpdates.length || automatic.statGrants.length) {
      const update = applyAutomaticCounterUpdates(next, automatic, { cards });
      if (update.status !== 'known') return finish(update.status, update.reason);
    }
    if (stepIndex > 0) obligations.push({ kind: 'fresh-legal-options', stepIndex, action: structuredClone(action), turn: snapshot.turn });
    steps.push(structuredClone(action));
    prefixChecks.push({ stepIndex, goldBefore: node.gold, cost: candidate.cost, gainGold,
      gold: next.gold, boardSize: next.board.length, handSize: next.hand.length, known: true });
    events.push(...structuredClone(base.events || []), ...automatic.events);
    node = next;
    if (automatic.status === 'observation_boundary') {
      obligations.push(...automatic.obligations);
      node.flags = { ...node.flags, automaticTriggerObservationRequired: {
        reason: 'automatic-trigger-model-requires-fresh-state', sources: automatic.sources } };
      return finish('observation_boundary');
    }
  }
  return finish('known');
}
const { candidateObservationBoundary } = (() => {
// These are observation guards, not effect simulators. In particular, no
// purchase counter, satellite size, magnetic keyword or generated copy is
// inferred from the printed card or from a partial forecast.
const REVEILLE=new Set(['BG36_367','BG36_367_G']);
const WRECKER=new Set(['BG36_851','BG36_851_G']);
const PURCHASE_GROWTH=new Set([...TROGG,...ARCHDEMON,...RESIDENT_PURCHASE_GROWTH]);

 function potentialSources(board,ids){
 return (board||[]).filter(e=>{
  const t=e.tags||{};
  return ids.has(e.cardId)&&!t.SILENCED&&!e.silenced&&!t.DORMANT&&!e.dormant
   &&(t.ZONE==null||t.ZONE==='PLAY')&&(e.zone==null||e.zone==='PLAY')
   &&(t.CARDTYPE==null||t.CARDTYPE==='MINION')
   &&!(Number.isFinite(t.HEALTH)&&t.HEALTH-(t.DAMAGE||0)<=0)
   &&!(Number.isFinite(e.health)&&e.health<=0);
 }).map(e=>({entityId:e.id??e.entityId??null,cardId:e.cardId}));
}
function candidateObservationBoundary(node,candidate,{enabled=true,cards=null}={}){
 if(!enabled)return null;
 const kind=candidate.action?.kind;
 if(kind==='buy'){
  const sources=potentialSources(node.board,REVEILLE);
  const growth=potentialSources(node.board,PURCHASE_GROWTH);
  if(sources.length)return {reason:'reveille-purchase-requires-fresh-state',sources:[...sources,...growth],
   unmodeled:['purchase-counter','random-magnetic','generated-copy',...(growth.length?['purchase-growth']:[])]};
  return growth.length?{reason:'purchase-growth-requires-fresh-state',sources:growth,unmodeled:['purchase-counter','purchase-growth']}:null;
 }
 if(kind==='play'){
  const sources=potentialSources(node.board,WRECKER);
  if(!sources.length)return null;
  const played=(node.hand||[]).find(e=>e.id===(candidate.handEntity??candidate.action.entityId))
   ||candidate.addBoard;
  const mech=playedMech(played,cards);
  return mech===false?null:{reason:'spark-wrecker-play-requires-fresh-state',sources,
   unmodeled:['played-mech-magnetic','growth-counter',...(mech==null?['played-tribe-unverified']:[])]};
 }
 return null;
}
return { candidateObservationBoundary };
})();
module.exports = { inspectAutomaticTriggers, planAutomaticTriggerPrefix, playedMech, TROGG, ARCHDEMON, RESIDENT_PURCHASE_GROWTH,
  applyAutomaticCounterUpdates, observeTrogg, troggReceipts, observeArchdemonGrowth, observeResidentPurchaseGrowth, candidateObservationBoundary };
