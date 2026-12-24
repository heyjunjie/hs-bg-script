'use strict';

// Start-of-combat passive Hero Powers and trinkets shared between combat
// board valuation, static/rule board ordering, and trinket offer selection:
// - TB_BaconShop_HP_086 (随风而行): leftmost alive minion gains WINDFURY + DIVINE_SHIELD + TAUNT
// - TB_BaconShop_HP_069 (左膀右臂): leftmost & rightmost alive minions gain +2/+1 and attack immediately
// - BG35_MagicItem_754 (戏剧鱼人标签): friendly Murlocs gain highest minion ATK in hand
// - BG35_MagicItem_711 (防护戒指): up to N (4) friendly Pirates gain DIVINE_SHIELD (conservative lower bound)
const catalog = require('../data/card-catalog.json').records;
const slots = require('../data/current-script-slots');
const heroPowerActivity = require('../data/current-hero-power');
const effectiveRaces = require('../data/current-effective-races');
const { exactVariants } = require('../data/guide-rule-text');
const { SEASON_15_BUILD, seasonCardData } = require('../data/season-card-data');
const AUTOMATON_PORTRAIT = 'BG30_MagicItem_303';
const ASTRAL_COUNT = 'AstralAutomatonsSummonedThisGame';
const currentSeason15Solo = context => (context.clientBuild ?? context.game?.clientBuild) === SEASON_15_BUILD
  && (context.mode ?? context.game?.mode) === 'solo';

const HERO_POWER_RULES = Object.freeze({
  TB_BaconShop_HP_086: Object.freeze({
    dbfId: 64402,
    kind: 'hero-power',
    mode: 'leftmost-keywords',
    keywords: Object.freeze(['WINDFURY', 'DIVINE_SHIELD', 'TAUNT']),
  }),
  TB_BaconShop_HP_069: Object.freeze({
    dbfId: 61851,
    kind: 'hero-power',
    mode: 'flanks-attack',
    attack: 2,
    health: 1,
  }),
  TB_BaconShop_HP_061: Object.freeze({
    dbfId: 61406,
    kind: 'hero-power',
    mode: 'all-friendly-attack',
    attack: 2,
  }),
  BG20_HERO_282p: Object.freeze({
    dbfId: 77911,
    kind: 'hero-power',
    mode: 'lowest-atk-deathrattle-transfer',
  }),
  TB_BaconShop_HP_037a: Object.freeze({
    dbfId: 59863,
    kind: 'hero-power',
    mode: 'menagerie-combat-start-buff',
    defaultAmount: 1,
  }),
  BG22_HERO_000p_t1: Object.freeze({
    dbfId: 77991,
    kind: 'hero-power',
    mode: 'combat-start-snipe',
    target: 'leftmost',
    defaultDamage: 3,
  }),
  BG22_HERO_000p_t2: Object.freeze({
    dbfId: 77992,
    kind: 'hero-power',
    mode: 'combat-start-snipe',
    target: 'lowest-health',
    defaultDamage: 3,
  }),
  BG22_HERO_000p_t3: Object.freeze({
    dbfId: 77993,
    kind: 'hero-power',
    mode: 'combat-start-snipe',
    target: 'highest-health',
    defaultDamage: 3,
  }),
  BG22_HERO_000p_t4: Object.freeze({
    dbfId: 77994,
    kind: 'hero-power',
    mode: 'combat-start-snipe',
    target: 'rightmost',
    defaultDamage: 3,
  }),
  BG22_HERO_305p: Object.freeze({
    dbfId: 82114,
    kind: 'hero-power',
    mode: 'avenge-whelp',
    defaultStat: 1,
  }),
  BG20_HERO_100p: Object.freeze({
    dbfId: 80229,
    kind: 'hero-power',
    mode: 'combat-kill-attack',
  }),
});

const TRINKET_RULES = Object.freeze({
  BG35_MagicItem_754: Object.freeze({
    dbfId: 131307,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'murloc-hand-attack',
  }),
  BG35_MagicItem_711: Object.freeze({
    dbfId: 130893,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'pirate-random-shields',
    defaultCount: 4,
  }),
  BG30_MagicItem_403: Object.freeze({
    dbfId: 111488,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'neutral-triple-stats',
  }),
  BG30_MagicItem_441: Object.freeze({
    dbfId: 113099,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'leftmost-hand-max-health',
  }),
  BG30_MagicItem_542: Object.freeze({
    dbfId: 112383,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'dragons-match-max-attack',
  }),
  BG30_MagicItem_970: Object.freeze({
    dbfId: 111920,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'all-friendly-stats',
    attack: 2,
    health: 2,
  }),
  BG30_MagicItem_970t: Object.freeze({
    dbfId: 115219,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'all-friendly-stats',
    attack: 6,
    health: 6,
  }),
  BG30_MagicItem_962: Object.freeze({
    dbfId: 111417,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'lowest-two-double-stats',
  }),
  BG32_MagicItem_360: Object.freeze({
    dbfId: 120137,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'flank-undead-reborn',
  }),
  BG32_MagicItem_904: Object.freeze({
    dbfId: 120156,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'all-friendly-blood-gems',
    gemCount: 3,
  }),
  BG32_MagicItem_280: Object.freeze({
    dbfId: 121127,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'menagerie-combat-start-buff',
    defaultAttack: 3,
    defaultHealth: 2,
  }),
  BG36_MagicItem_361: Object.freeze({
    dbfId: 133720,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'flank-naga-double-stats',
  }),
  BG36_MagicItem_213: Object.freeze({
    dbfId: 133401,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'rally-divine-shield',
  }),
  BG32_MagicItem_932: Object.freeze({
    dbfId: 120611,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'naga-spell-health',
    defaultHealth: 1,
  }),
  BG35_MagicItem_701: Object.freeze({
    dbfId: 130896,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'beast-combat-stats',
    defaultAttack: 1,
    defaultHealth: 1,
  }),
  BG30_MagicItem_902: Object.freeze({
    dbfId: 111401,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'flank-divine-shield',
  }),
  BG30_MagicItem_972: Object.freeze({
    dbfId: 111922,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'leftmost-copy-summon',
  }),
  BG30_MagicItem_303: Object.freeze({
    dbfId: 111403,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'summon-automaton',
    evolutionDbfId: 108432,
    summonCardId: 'BG_TTN_401',
  }),
  BG36_MagicItem_841: Object.freeze({
    dbfId: 133069,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'mech-magnetic-assembler',
    evolutionDbfId: 120025,
    magneticCardId: 'BG32_172',
  }),
  BG35_MagicItem_702: Object.freeze({
    dbfId: 130897,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'leftmost-two-beasts-shield',
  }),
  BG30_MagicItem_821t2: Object.freeze({
    dbfId: 111046,
    kind: 'trinket',
    edition: 'GREATER_TRINKET',
    mode: 'summon-golden-fish',
    evolutionDbfId: 67216,
    summonCardId: 'TB_BaconUps_307',
  }),
  BG32_MagicItem_419: Object.freeze({
    dbfId: 121040,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'highest-tier-dragon-golden',
  }),
  BG32_MagicItem_960: Object.freeze({
    dbfId: 120924,
    kind: 'trinket',
    edition: 'LESSER_TRINKET',
    mode: 'hand-highest-hp-buff-summon',
  }),
});

const ALL_RULES = Object.freeze({ ...HERO_POWER_RULES, ...TRINKET_RULES });
const POSITION_HERO_POWERS = new Set(['TB_BaconShop_HP_086', 'TB_BaconShop_HP_069']);

const integer = n => Number.isSafeInteger(n) && n >= 0;
const clean = s => String(s ?? '').replace(/<\/?(?:b|i)>/g, '').replace(/\s+/g, '');
const entityIdOf = e => e?.id ?? e?.entityId ?? null;
const lookupCard = (cardFor, id) => {
  if (!cardFor || !id) return null;
  if (typeof cardFor === 'function') return cardFor(id);
  if (cardFor instanceof Map) return cardFor.get(id) ?? null;
  if (typeof cardFor.getCard === 'function') return cardFor.getCard(id, false);
  return cardFor[id] ?? null;
};
const isAliveUnit = e => e && !e.tags?.DORMANT && !e.dormant && !(Number.isFinite(e.tags?.HEALTH) && e.tags.HEALTH <= (e.tags.DAMAGE ?? 0));

function definitionMatches(cardId, cardFor, tags = {}) {
  const rule = ALL_RULES[cardId];
  const c = lookupCard(cardFor, cardId);
  const fact = cardId === AUTOMATON_PORTRAIT && c?.clientBuild === SEASON_15_BUILD
    ? seasonCardData(SEASON_15_BUILD).catalog.records[cardId] : catalog[cardId];
  if (!rule || !fact || fact.status !== 'resolved') return false;
  if (!c || c.id !== cardId || c.dbfId !== rule.dbfId) return false;
  const template = fact.printed.templateText ?? fact.printed.text;
  const sources = String(template || '').includes('@')
    ? [template, ...require('../data/branch-template').split(template).branches]
    : [template];
  const accepted = sources.flatMap(t => exactVariants(t, { ...c.tags, ...tags })).map(clean);
  if (rule.kind === 'hero-power') {
    if (String(c.type || '').toUpperCase() !== 'HERO_POWER' || String(c.set || '').toUpperCase() !== 'BATTLEGROUNDS') return false;
    if (!accepted.includes(clean(c.text))) return false;
    if (tags?.CARDTEXT != null && !accepted.includes(clean(tags.CARDTEXT))) return false;
    return true;
  }
  if (c.type !== 'Battleground_trinket' || c.set !== 'Battlegrounds' || c.spellSchool !== rule.edition) return false;
  if (!accepted.includes(clean(c.text))) return false;
  if (tags?.CARDTEXT != null && !accepted.includes(clean(tags.CARDTEXT))) return false;
  return true;
}

function isHeroPowerActive(entity, playerId, cardFor) {
  if (!entity || !HERO_POWER_RULES[entity.cardId]) return false;
  const t = entity.tags || {};
  if (t.CARDTYPE !== 'HERO_POWER' || t.ZONE !== 'PLAY') return false;
  if (Number.isSafeInteger(playerId) && t.CONTROLLER !== playerId) return false;
  if (t.SILENCED || t.DORMANT || entity.silenced || entity.dormant) return false;
  if (t.HERO_POWER_DISABLED === 1 || t.HERO_POWER_DEACTIVATED === 1 || t['777'] === 1) return false;
  if (heroPowerActivity.disabled(entity) === true) return false;
  if (cardFor && !definitionMatches(entity.cardId, cardFor, t)) return false;
  return true;
}

function activePositionHeroPowerIds(heroPowers = [], cardFor = null, playerId = null) {
  const ids = [];
  for (const e of Array.isArray(heroPowers) ? heroPowers : []) {
    if (!POSITION_HERO_POWERS.has(e?.cardId)) continue;
    if (isHeroPowerActive(e, playerId, cardFor)) ids.push(e.cardId);
  }
  return ids;
}

function isActiveTrinket(entity, playerId, cardFor) {
  if (!entity || !TRINKET_RULES[entity.cardId]) return false;
  const t = entity.tags || {};
  if (t.CARDTYPE !== 'BATTLEGROUND_TRINKET' || t.ZONE !== 'PLAY' || t.CONTROLLER !== playerId || t.BACON_TRINKET !== 1) return false;
  if (t.SILENCED || t.DORMANT || entity.silenced || entity.dormant) return false;
  return definitionMatches(entity.cardId, cardFor, t);
}

function readSlotValue(entity, card, slotIndex, defaultValue) {
  const fromSlot = slots.read(entity, slotIndex);
  if (integer(fromSlot.value)) return fromSlot.value;
  if (entity?.tagSources) return null;
  const key = 'TAG_SCRIPT_DATA_NUM_' + slotIndex;
  const raw = entity?.tags?.[key] ?? card?.tags?.[key] ?? defaultValue;
  return integer(raw) ? raw : null;
}

const readShieldLimit = (entity, card, defaultCount) => readSlotValue(entity, card, 1, defaultCount);

function highestHandMinionAttack(hand, cardFor) {
  let maxAtk = 0;
  for (const e of Array.isArray(hand) ? hand : []) {
    const isMinion = e?.tags?.CARDTYPE === 'MINION' || lookupCard(cardFor, e?.cardId)?.type === 'Minion';
    if (!isMinion) continue;
    const atk = e?.tags?.ATK ?? e?.attack;
    if (integer(atk) && atk > maxAtk) maxAtk = atk;
  }
  return maxAtk;
}

function highestHandMinionByHealth(hand, cardFor) {
  let best = null;
  for (const e of Array.isArray(hand) ? hand : []) {
    const isMinion = e?.tags?.CARDTYPE === 'MINION' || lookupCard(cardFor, e?.cardId)?.type === 'Minion';
    if (!isMinion) continue;
    const atk = e?.tags?.ATK ?? e?.attack;
    const hp = e?.tags?.HEALTH ?? e?.health;
    if (!integer(atk) || !integer(hp) || hp <= 0) continue;
    if (!best || hp > best.hp || (hp === best.hp && atk < best.atk)) best = { atk, hp };
  }
  return best;
}

function statDelta(prior, atkDelta, hpDelta, context, bodyValue, unknown) {
  const atk = prior?.tags?.ATK ?? prior?.attack;
  const hp = prior?.tags?.HEALTH ?? prior?.health;
  if (!integer(atk) || !integer(hp)) return null;
  const next = prior.tags
    ? { ...prior, tags: { ...prior.tags, ATK: atk + atkDelta, HEALTH: hp + hpDelta } }
    : { ...prior, attack: atk + atkDelta, health: hp + hpDelta };
  return { next, attackGain: atkDelta, healthGain: hpDelta,
    delta: Math.max(0, bodyValue(next, context, unknown).value - bodyValue(prior, context, unknown).value) };
}

function applyStatDelta({ board, ensureShadow, indices, atkDelta, hpDelta, context, bodyValue, unknown, source, extra = {}, projected }) {
  if (!indices.length || (!atkDelta && !hpDelta)) return 0;
  const shadow = ensureShadow();
  let gain = 0;
  for (const idx of indices) {
    const change = projected?.get(idx) ?? statDelta(shadow[idx], atkDelta, hpDelta, context, bodyValue, unknown);
    if (!change) continue;
    const {next, delta} = change;
    shadow[idx] = next;
    gain += delta;
    extra.stats.push({
      sourceEntityId: entityIdOf(source),
      sourceCardId: source.cardId,
      targetEntityId: entityIdOf(board[idx]),
      attackGain: change.attackGain,
      healthGain: change.healthGain,
      value: delta,
      ...(extra.immediateAttack ? { immediateAttack: true } : {}),
      ...(extra.repeatSource ? { repeatSource: extra.repeatSource } : {}),
      scope: extra.scope,
      actualGainConfirmed: false,
    });
  }
  return gain;
}

function grantDivineShield({ board, ensureShadow, indices, cyborgBonus, context, bodyValue, keyword, unknown, source, keywords, scope }) {
  if (!indices.length) return 0;
  const currentShadow = ensureShadow();
  let gain = 0;
  for (const idx of indices) {
    const prior = currentShadow[idx];
    if (keyword(prior, 'DIVINE_SHIELD', context)) continue;
    const atk = prior?.tags?.ATK ?? prior?.attack;
    const next = {
      ...prior,
      tags: {
        ...prior.tags,
        DIVINE_SHIELD: 1,
        ...(cyborgBonus && integer(atk) ? { ATK: atk + cyborgBonus } : {}),
      },
    };
    const delta = Math.max(0, bodyValue(next, context, unknown).value - bodyValue(prior, context, unknown).value);
    currentShadow[idx] = next;
    gain += delta;
    keywords.push({
      sourceEntityId: entityIdOf(source),
      sourceCardId: source.cardId,
      targetEntityId: entityIdOf(board[idx]),
      keywords: ['DIVINE_SHIELD'],
      value: delta,
      scope,
      actualGainConfirmed: false,
    });
  }
  return gain;
}

function projectMenagerie({ board, aliveIndices, ensureShadow, context, playerId, cardFor, bodyValue, unknown, atkDelta, hpDelta, repeats }) {
  const currentShadow = ensureShadow();
  const rows = [], byId = new Map(), projected = new Map(), retained = new Map();
  const retain = require('./combat-growth').recruitRetentionFor(board, cardFor);
  let typesKnown = true;
  for (const idx of aliveIndices) {
    const unit = currentShadow[idx];
    const entityId = entityIdOf(board[idx]);
    const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
    if (!info) {
      unknown.add('combat-recipient-current-type-unobserved:' + entityId);
      typesKnown = false;
      continue;
    }
    if (!info.races.length) continue;
    rows.push({ entityId, races: info.races });
    byId.set(entityId, idx);
    const multiplier = retain(board[idx], info.races.includes('DRAGON') || info.races.includes('ALL'));
    const combatMultiplier = Math.max(1, multiplier) * repeats;
    projected.set(idx, statDelta(unit, atkDelta * combatMultiplier, hpDelta * combatMultiplier, context, bodyValue, unknown));
    if (multiplier) {
      const lasting = statDelta(board[idx], atkDelta * multiplier, hpDelta * multiplier, context, bodyValue, unknown);
      if (lasting?.delta > 0) retained.set(entityId, lasting.delta);
    }
  }
  // The pinned combat engine fills the maximum distinct-type roster and
  // appends each ALL minion. Only the recipient identities vary.
  const choices = typesKnown ? require('../data/tribal-selection').representativeSets(rows) : null;
  let min = Infinity, minRetained = Infinity, minRetainedCount = Infinity, indices = [];
  const eligibleTargets = new Set();
  for (const set of choices?.sets ?? []) {
    const retainers = set.filter(id => retained.has(id));
    const retainedValue = retainers.reduce((sum, id) => sum + retained.get(id), 0);
    minRetained = Math.min(minRetained, retainedValue);
    minRetainedCount = Math.min(minRetainedCount, retainers.length);
    for (const id of retainers) eligibleTargets.add(id);
    const recipients = set.map(id => byId.get(id));
    const value = recipients.reduce((sum, idx) => sum + (projected.get(idx)?.delta ?? 0), 0);
    if (value < min) {
      min = value;
      indices = recipients.sort((a, b) => a - b);
    }
  }
  // For the lasting value, price one trigger. Repeats can choose different recipients.
  return { indices, projected, retainedValue: Number.isFinite(minRetained) ? minRetained * .5 : 0,
    eligibleTargets: [...eligibleTargets], targetCount: indices.length ? minRetainedCount : 0 };
}

function currentAutomatonProjection({ source, board, aliveIndices, ensureShadow, context, cardFor, bodyValue, unknown, stats }) {
  const rule = TRINKET_RULES[AUTOMATON_PORTRAIT], card = lookupCard(cardFor, source.cardId);
  const summon = lookupCard(cardFor, rule.summonCardId);
  if (card.clientBuild !== SEASON_15_BUILD || card.tags?.BACON_EVOLUTION_CARD_ID !== rule.evolutionDbfId
    || card.scriptNums?.[0] !== 1 || summon?.clientBuild !== SEASON_15_BUILD
    || summon.dbfId !== rule.evolutionDbfId || summon.type !== 'Minion') return 0;
  const occupiedSlots = board.length, openingSpace = occupiedSlots < 7;
  const count = require('./global-info-state').fields(context).includes(ASTRAL_COUNT) ? context.globalInfo[ASTRAL_COUNT] : null;
  const detail = { sourceEntityId:entityIdOf(source), sourceCardId:source.cardId, summonCardId:summon.id,
    occupiedSlots, copies:openingSpace ? 1 : 0, perCombat:1, priorSummonCount:count, value:0,
    scope:'conditional-combat-space-after-start-effects', actualGainConfirmed:false };
  stats.push(detail);
  unknown.add('combat-automaton-portrait-space-after-start-effects-unobserved');
  if (!openingSpace) return 0;
  if (count == null) {
    unknown.add('combat-automaton-portrait-same-game-count-unobserved');
    return 0;
  }

  // Reuse the same 782 helper invoked for an actual summon. Only the
  // Automaton's own history and its family aura belong to this projection.
  const { cards } = require('../engine/season15-runtime').season15Runtime();
  const api = require('./sdk-end-turn').sdk(cards), base = ensureShadow();
  const unit = (id, cardId, attack, health) => ({ entityId:id, cardId, attack, health,
    maxAttack:attack, maxHealth:health, friendly:true, enchantments:[] });
  const spawned = unit(-1, summon.id, summon.attack, summon.health);
  const peers = aliveIndices.flatMap(idx => {
    const row = base[idx], raw = row.tags ?? {};
    if (![summon.id, 'BG_TTN_401_G'].includes(row.cardId)
      || raw.SILENCED || row.silenced || ![raw.ATK, raw.HEALTH].every(integer)) return [];
    return [{ idx, row:unit(entityIdOf(row), row.cardId, raw.ATK, raw.HEALTH) }];
  });
  const nativeBoard = [spawned, ...peers.map(peer => peer.row)];
  const player = { friendly:true, globalInfo:{ AdditionalAttack:0, [ASTRAL_COUNT]:count }, trinkets:[], heroPowers:[], questRewards:[] };
  const opponent = { friendly:false, globalInfo:{}, trinkets:[], heroPowers:[], questRewards:[] };
  const gameState = { allCards:cards, cardsData:{ getTavernLevel:id=>cards.getCard(id,false).techLevel },
    anomalies:[], sharedState:new api.SharedState(),
    gameState:{ player:{board:nativeBoard, player}, opponent:{board:[], player:opponent} } };
  api.auraHelpers.handleAddedMinionAuraEffect(nativeBoard, player, [], opponent, spawned, gameState);

  detail.attack = spawned.attack;
  detail.health = spawned.health;
  detail.projectedSummonCount = player.globalInfo[ASTRAL_COUNT];
  detail.value = Math.max(0, bodyValue({cardId:summon.id,tags:{ATK:spawned.attack,HEALTH:spawned.health,
    CONTROLLER:context.playerId,ZONE:'PLAY',CARDTYPE:'MINION'}}, context, unknown).value);
  for (const {idx,row} of peers) {
    const prior = base[idx], next = {...prior,tags:{...prior.tags,ATK:row.attack,HEALTH:row.health}};
    const value = Math.max(0, bodyValue(next,context,unknown).value-bodyValue(prior,context,unknown).value);
    detail.value += value;
    stats.push({sourceEntityId:entityIdOf(source),sourceCardId:source.cardId,targetEntityId:row.entityId,
      attackGain:row.attack-prior.tags.ATK,healthGain:row.health-prior.tags.HEALTH,value,
      scope:detail.scope,actualGainConfirmed:false});
  }
  return detail.value;
}

const ALL_OTHER_START_DAMAGE = Object.freeze({ BG36_620: 1, BG36_620_G: 2 });

function friendlyStartDamage({ board, ensureShadow, context, cardFor, bodyValue, keyword, startRepeat }) {
  if (!currentSeason15Solo(context) || !board.some(unit => ALL_OTHER_START_DAMAGE[unit.cardId])) return null;
  const unknown = new Set();
  const recipients = [];
  const records = seasonCardData(SEASON_15_BUILD).catalog.records;
  let tempoDelta = 0;
  for (const source of board) {
    const casts = ALL_OTHER_START_DAMAGE[source.cardId];
    if (!casts || source.tags.CONTROLLER !== context.playerId || source.tags.SILENCED || !isAliveUnit(source)) continue;
    const card = cardFor(source.cardId), fact = records[source.cardId];
    const damage = slots.read(source, 1).value;
    if (card?.dbfId !== fact.identity.dbfId || card.text !== fact.printed.templateText || !integer(damage)) {
      unknown.add('friendly-start-damage-current-source-unobserved');
      continue;
    }
    if (!damage) continue;
    const shadow = ensureShadow();
    for (let index = 0; index < shadow.length; index++) {
      const before = shadow[index];
      if (entityIdOf(before) === entityIdOf(source) || !isAliveUnit(before) || before.tags.IMMUNE) continue;
      const tags = before.tags;
      const used = tags.DIVINE_SHIELD_DAMAGE ?? 0;
      const shield = keyword(before, 'DIVINE_SHIELD', context);
      const hits = shield ? Math.max(1, (tags.DIVINE_SHIELD || 1) - used) : 0;
      const dealtHits = casts * (startRepeat ? 2 : 1);
      const blocked = Math.min(hits, dealtHits);
      const damageTaken = damage * (dealtHits - blocked);
      // Stop before a death, since the resulting summons and callbacks need
      // combat order. Price only the observed friendly primary consequences.
      const totalDamage = (tags.DAMAGE ?? 0) + damageTaken;
      if (damageTaken && (!integer(tags.HEALTH) || totalDamage >= tags.HEALTH)) {
        unknown.add('friendly-start-damage-death-and-callbacks-unobserved');
        continue;
      }
      const after = { ...before, tags: { ...tags, DAMAGE: totalDamage,
        ...(blocked ? { DIVINE_SHIELD: hits > blocked ? tags.DIVINE_SHIELD : 0,
          DIVINE_SHIELD_DAMAGE: used + blocked } : {}) } };
      const value = bodyValue(after, context, unknown).value - bodyValue(before, context, unknown).value;
      shadow[index] = after;
      tempoDelta += value;
      recipients.push({ sourceEntityId: entityIdOf(source), targetEntityId: entityIdOf(before),
        shieldHitsUsed: blocked, damageTaken, value });
    }
  }
  if (recipients.length) unknown.add('start-damage-conditional-on-trigger-order-and-other-side');
  return { tempoDelta, recipients, unknown: [...unknown] };
}

function evaluateCombatStart({ board = [], shadow = null, ensureShadow, context = {}, cardFor, bodyValue, keyword, cyborgBonus = 0, startRepeat = false } = {}) {
  const keywords = [];
  const stats = [], retainedGrowth = [];
  const unknown = new Set();
  let tempoDelta = 0;

  if (!Array.isArray(board) || !board.length) {
    return { tempoDelta: 0, keywords, stats, retainedGrowth, unknown: [] };
  }

  const playerId = context.playerId;
  const aliveIndices = [];
  for (let i = 0; i < board.length; i++) {
    if (isAliveUnit(board[i])) aliveIndices.push(i);
  }

  function applyMenagerie(source, atkDelta, hpDelta, repeats = 1) {
    const { indices, projected, retainedValue, eligibleTargets, targetCount } = projectMenagerie({
      board, aliveIndices, ensureShadow, context, playerId, cardFor, bodyValue, unknown, atkDelta, hpDelta, repeats,
    });
    if (!indices.length) return;
    tempoDelta += applyStatDelta({
      board, ensureShadow, indices, projected, atkDelta, hpDelta, context, bodyValue, unknown, source,
      extra: { stats, scope: 'conditional-combat-start-menagerie-buff',
        ...(repeats > 1 ? { repeatSource: 'BG32_MagicItem_365' } : {}) },
    });
    if (retainedValue > 0) retainedGrowth.push({
      sourceEntityId: entityIdOf(source), sourceCardId: source.cardId,
      retainedValue, eligibleTargets, targetCount,
    });
    unknown.add('combat-start-menagerie-targets-lower-bound');
  }

  if (Number.isSafeInteger(playerId)) {
    for (const source of context.heroPowers || []) {
      if (!isHeroPowerActive(source, playerId, cardFor) || !aliveIndices.length) continue;
      if (source.cardId === 'TB_BaconShop_HP_086') {
        const targetIdx = aliveIndices[0];
        const currentShadow = ensureShadow();
        const prior = currentShadow[targetIdx];
        const granted = HERO_POWER_RULES.TB_BaconShop_HP_086.keywords.filter(key => !keyword(prior, key, context));
        if (granted.length) {
          const atk = prior.tags?.ATK ?? prior.attack;
          const next = {
            ...prior,
            tags: {
              ...prior.tags,
              ...Object.fromEntries(granted.map(k => [k, 1])),
              ...(cyborgBonus && granted.includes('DIVINE_SHIELD') && integer(atk) ? { ATK: atk + cyborgBonus } : {}),
            },
          };
          const delta = Math.max(0, bodyValue(next, context, unknown).value - bodyValue(prior, context, unknown).value);
          currentShadow[targetIdx] = next;
          tempoDelta += delta;
          keywords.push({
            sourceEntityId: entityIdOf(source),
            sourceCardId: source.cardId,
            targetEntityId: entityIdOf(board[targetIdx]),
            keywords: granted,
            value: delta,
            scope: 'conditional-combat-start-keywords',
            actualGainConfirmed: false,
          });
          unknown.add('combat-start-keywords-conditional-on-trigger-order');
        }
      } else if (source.cardId === 'TB_BaconShop_HP_069') {
        const rule = HERO_POWER_RULES.TB_BaconShop_HP_069;
        const targets = aliveIndices.length === 1 ? [aliveIndices[0]] : [aliveIndices[0], aliveIndices[aliveIndices.length - 1]];
        tempoDelta += applyStatDelta({
          board,
          ensureShadow,
          indices: targets,
          atkDelta: rule.attack,
          hpDelta: rule.health,
          context,
          bodyValue,
          unknown,
          source,
          extra: { stats, immediateAttack: true, scope: 'conditional-combat-start-immediate-attack' },
        });
        unknown.add('combat-start-immediate-attack-outcome-unobserved');
      } else if (source.cardId === 'TB_BaconShop_HP_061') {
        tempoDelta += applyStatDelta({
          board,
          ensureShadow,
          indices: aliveIndices,
          atkDelta: HERO_POWER_RULES.TB_BaconShop_HP_061.attack,
          hpDelta: 0,
          context,
          bodyValue,
          unknown,
          source,
          extra: { stats, scope: 'conditional-combat-start-symmetric-attack' },
        });
        unknown.add('combat-start-symmetric-opponent-attack-buff-unobserved');
      } else if (source.cardId === 'BG20_HERO_282p' && aliveIndices.length >= 2) {
        const currentShadow = ensureShadow();
        const carriers = aliveIndices
          .map(idx => {
            const unit = currentShadow[idx];
            const cAtk = unit?.tags?.ATK ?? unit?.attack;
            const cHp = unit?.tags?.HEALTH ?? unit?.health;
            return integer(cAtk) && integer(cHp) ? { idx, cAtk, cHp } : null;
          })
          .filter(Boolean);
        if (carriers.length) {
          const minAtk = Math.min(...carriers.map(c => c.cAtk));
          const tied = carriers.filter(c => c.cAtk === minAtk);
          let best = null;
          for (const carrier of tied) {
            let sum = 0;
            for (const oIdx of aliveIndices) {
              if (oIdx === carrier.idx) continue;
              const other = currentShadow[oIdx];
              const oAtk = other?.tags?.ATK ?? other?.attack;
              const oHp = other?.tags?.HEALTH ?? other?.health;
              if (!integer(oAtk) || !integer(oHp)) continue;
              const buffed = other.tags
                ? { ...other, tags: { ...other.tags, ATK: oAtk + carrier.cAtk, HEALTH: oHp + carrier.cHp } }
                : { ...other, attack: oAtk + carrier.cAtk, health: oHp + carrier.cHp };
              sum += Math.max(0, bodyValue(buffed, context, unknown).value - bodyValue(other, context, unknown).value);
            }
            const value = sum * 0.5;
            if (!best || value < best.value) {
              best = { ...carrier, value };
            }
          }
          if (best && best.value > 0) {
            tempoDelta += best.value;
            stats.push({
              sourceEntityId: entityIdOf(source),
              sourceCardId: source.cardId,
              targetEntityId: entityIdOf(board[best.idx]),
              eligibleCarriers: tied.map(c => entityIdOf(board[c.idx])),
              attackTransfer: best.cAtk,
              healthTransfer: best.cHp,
              recipientCount: aliveIndices.length - 1,
              value: best.value,
              scope: 'conditional-combat-start-deathrattle-transfer-lower-bound',
              actualGainConfirmed: false,
            });
            unknown.add('combat-start-deathrattle-transfer-order-unobserved');
          }
        }
      } else if (source.cardId === 'TB_BaconShop_HP_037a') {
        const card = lookupCard(cardFor, source.cardId);
        const val = source.waxWarbandSpend?.amount ?? readSlotValue(source, card, 3, HERO_POWER_RULES.TB_BaconShop_HP_037a.defaultAmount);
        if (!integer(val) || val === 0) continue;
        applyMenagerie(source, val, val);
      } else if (HERO_POWER_RULES[source.cardId]?.mode === 'combat-start-snipe') {
        const rule = HERO_POWER_RULES[source.cardId];
        const card = lookupCard(cardFor, source.cardId);
        const dmg = readSlotValue(source, card, 2, rule.defaultDamage);
        if (!integer(dmg) || dmg === 0) continue;
        const val = Number((Math.min(20, dmg) * 0.04).toFixed(8));
        tempoDelta += val;
        stats.push({
          sourceEntityId: entityIdOf(source),
          sourceCardId: source.cardId,
          snipeTarget: rule.target,
          damage: dmg,
          value: val,
          scope: 'conditional-combat-start-snipe',
          actualGainConfirmed: false,
        });
        unknown.add('combat-start-snipe-enemy-board-unobserved');
      } else if (source.cardId === 'BG22_HERO_305p') {
        const card = lookupCard(cardFor, source.cardId);
        const statVal = readSlotValue(source, card, 1, HERO_POWER_RULES.BG22_HERO_305p.defaultStat);
        if (!integer(statVal) || statVal <= 0) continue;
        const avengePool = aliveIndices.length + aliveIndices.filter(i => {
          const u = (shadow ?? board)[i];
          const m = lookupCard(cardFor, u?.cardId)?.mechanics || [];
          return m.includes('DEATHRATTLE') || m.includes('REBORN') || u?.tags?.REBORN === 1;
        }).length;
        if (avengePool >= 4) {
          const val = Number((0.25 + Math.min(20, statVal) * 0.04).toFixed(8));
          tempoDelta += val;
          stats.push({
            sourceEntityId: entityIdOf(source),
            sourceCardId: source.cardId,
            whelpStats: statVal,
            avengePool,
            value: val,
            scope: 'conditional-combat-avenge-whelp',
            actualGainConfirmed: false,
          });
          unknown.add('combat-avenge-whelp-timing-unobserved');
        }
      } else if (source.cardId === 'BG20_HERO_100p') {
        const val = Number((Math.min(4, aliveIndices.length) * 0.06).toFixed(8));
        tempoDelta += val;
        stats.push({
          sourceEntityId: entityIdOf(source),
          sourceCardId: source.cardId,
          carriers: aliveIndices.length,
          value: val,
          scope: 'conditional-combat-kill-attack',
          actualGainConfirmed: false,
        });
        unknown.add('combat-kill-attack-scaling-unobserved');
      }
    }

    for (const source of context.trinkets || []) {
      if (!isActiveTrinket(source, playerId, cardFor)) continue;
      if (source.cardId === 'BG35_MagicItem_754') {
        const highestAtk = highestHandMinionAttack(context.hand, cardFor);
        if (highestAtk > 0) {
          const murlocIndices = [];
          for (const idx of aliveIndices) {
            const unit = (shadow ?? board)[idx];
            const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
            if (!info) {
              unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
              continue;
            }
            if (info.races.some(r => r === 'MURLOC' || r === 'ALL')) murlocIndices.push(idx);
          }
          if (murlocIndices.length) {
            const gain = highestAtk * (startRepeat ? 2 : 1);
            tempoDelta += applyStatDelta({
              board,
              ensureShadow,
              indices: murlocIndices,
              atkDelta: gain,
              hpDelta: 0,
              context,
              bodyValue,
              unknown,
              source,
              extra: {
                stats,
                repeatSource: startRepeat ? 'BG32_MagicItem_365' : null,
                scope: 'conditional-combat-start-hand-murloc-attack',
              },
            });
            unknown.add('combat-start-hand-attack-conditional-on-retained-hand');
          }
        }
      } else if (source.cardId === 'BG35_MagicItem_711') {
        const card = lookupCard(cardFor, source.cardId);
        const limit = readShieldLimit(source, card, TRINKET_RULES.BG35_MagicItem_711.defaultCount);
        if (!integer(limit) || limit === 0) continue;
        const currentShadow = ensureShadow();
        const options = [];
        for (const idx of aliveIndices) {
          const unit = currentShadow[idx];
          if (unit.tags?.CONTROLLER !== playerId) continue;
          const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
          if (!info) {
            unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
            continue;
          }
          if (!info.races.some(r => r === 'PIRATE' || r === 'ALL')) continue;
          if (keyword(unit, 'DIVINE_SHIELD', context)) continue;
          const atk = unit.tags?.ATK ?? unit.attack;
          if (!integer(atk)) continue;
          const next = {
            ...unit,
            tags: {
              ...unit.tags,
              DIVINE_SHIELD: 1,
              ...(cyborgBonus ? { ATK: atk + cyborgBonus } : {}),
            },
          };
          const delta = Math.max(0, bodyValue(next, context, unknown).value - bodyValue(unit, context, unknown).value);
          options.push({ idx, next, delta });
        }
        const count = Math.min(limit * (startRepeat ? 2 : 1), options.length);
        if (count > 0) {
          const picked = options.toSorted((a, b) => a.delta - b.delta).slice(0, count);
          for (const row of picked) {
            currentShadow[row.idx] = row.next;
            tempoDelta += row.delta;
          }
          keywords.push({
            sourceEntityId: entityIdOf(source),
            sourceCardId: source.cardId,
            eligibleTargets: options.map(o => entityIdOf(board[o.idx])),
            targetCount: count,
            keywords: ['DIVINE_SHIELD'],
            value: picked.reduce((s, o) => s + o.delta, 0),
            ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
            scope: 'one-combat-start-trigger; conservative lower bound across unshielded pirates',
            actualGainConfirmed: false,
          });
          unknown.add('combat-start-random-shield-targets-lower-bound');
        }
      } else if (source.cardId === 'BG30_MagicItem_403') {
        const neutralIndices = [];
        for (const idx of aliveIndices) {
          const unit = (shadow ?? board)[idx];
          const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
          if (!info) {
            unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
            continue;
          }
          if (info.races.length === 0) neutralIndices.push(idx);
        }
        if (neutralIndices.length) {
          const repeats = startRepeat ? 2 : 1;
          for (let pass = 0; pass < repeats; pass++) {
            const currentShadow = ensureShadow();
            for (const idx of neutralIndices) {
              const unit = currentShadow[idx];
              const atk = unit?.tags?.ATK ?? unit?.attack;
              const hp = unit?.tags?.HEALTH ?? unit?.health;
              if (!integer(atk) || !integer(hp)) continue;
              tempoDelta += applyStatDelta({
                board,
                ensureShadow,
                indices: [idx],
                atkDelta: atk * 2,
                hpDelta: hp * 2,
                context,
                bodyValue,
                unknown,
                source,
                extra: {
                  stats,
                  ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
                  scope: 'conditional-combat-start-neutral-triple-stats',
                },
              });
            }
          }
          unknown.add('combat-start-neutral-triple-conditional');
        }
      } else if (source.cardId === 'BG30_MagicItem_441') {
        const bestHand = highestHandMinionByHealth(context.hand, cardFor);
        if (bestHand && aliveIndices.length) {
          const mult = startRepeat ? 2 : 1;
          tempoDelta += applyStatDelta({
            board,
            ensureShadow,
            indices: [aliveIndices[0]],
            atkDelta: bestHand.atk * mult,
            hpDelta: bestHand.hp * mult,
            context,
            bodyValue,
            unknown,
            source,
            extra: {
              stats,
              ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
              scope: 'conditional-combat-start-leftmost-hand-stats',
            },
          });
          unknown.add('combat-start-hand-stats-conditional-on-retained-hand');
        }
      } else if (source.cardId === 'BG30_MagicItem_542') {
        const currentShadow = ensureShadow();
        const maxAtk = Math.max(0, ...aliveIndices.map(i => {
          const a = currentShadow[i]?.tags?.ATK ?? currentShadow[i]?.attack;
          return integer(a) ? a : 0;
        }));
        if (maxAtk > 0) {
          let changed = false;
          for (const idx of aliveIndices) {
            const unit = currentShadow[idx];
            const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
            if (!info) {
              unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
              continue;
            }
            if (!info.races.some(r => r === 'DRAGON' || r === 'ALL')) continue;
            const unitAtk = unit?.tags?.ATK ?? unit?.attack;
            if (!integer(unitAtk) || unitAtk >= maxAtk) continue;
            tempoDelta += applyStatDelta({
              board,
              ensureShadow,
              indices: [idx],
              atkDelta: maxAtk - unitAtk,
              hpDelta: 0,
              context,
              bodyValue,
              unknown,
              source,
              extra: { stats, scope: 'conditional-combat-start-dragon-max-attack' },
            });
            changed = true;
          }
          if (changed) unknown.add('combat-start-dragon-max-attack-conditional');
        }
      } else if (source.cardId === 'BG30_MagicItem_970' || source.cardId === 'BG30_MagicItem_970t') {
        const rule = TRINKET_RULES[source.cardId];
        const mult = startRepeat ? 2 : 1;
        tempoDelta += applyStatDelta({
          board,
          ensureShadow,
          indices: aliveIndices,
          atkDelta: rule.attack * mult,
          hpDelta: rule.health * mult,
          context,
          bodyValue,
          unknown,
          source,
          extra: {
            stats,
            ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
            scope: 'conditional-combat-start-all-friendly-stats',
          },
        });
        unknown.add('combat-start-all-friendly-stats-conditional');
      } else if (source.cardId === 'BG30_MagicItem_962') {
        const currentShadow = ensureShadow();
        const candidates = aliveIndices
          .map(idx => {
            const u = currentShadow[idx];
            const atk = u?.tags?.ATK ?? u?.attack;
            const hp = u?.tags?.HEALTH ?? u?.health;
            return integer(atk) && integer(hp) ? { idx, atk, hp } : null;
          })
          .filter(Boolean)
          .sort((a, b) => a.atk - b.atk || (a.atk + a.hp) - (b.atk + b.hp));
        const picked = candidates.slice(0, Math.min(2, candidates.length)).map(c => c.idx);
        if (picked.length) {
          const repeats = startRepeat ? 2 : 1;
          for (let pass = 0; pass < repeats; pass++) {
            const sNow = ensureShadow();
            for (const idx of picked) {
              const u = sNow[idx];
              const atk = u?.tags?.ATK ?? u?.attack;
              const hp = u?.tags?.HEALTH ?? u?.health;
              if (!integer(atk) || !integer(hp)) continue;
              tempoDelta += applyStatDelta({
                board,
                ensureShadow,
                indices: [idx],
                atkDelta: atk,
                hpDelta: hp,
                context,
                bodyValue,
                unknown,
                source,
                extra: {
                  stats,
                  ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
                  scope: 'conditional-combat-start-lowest-two-double',
                },
              });
            }
          }
          unknown.add('combat-start-lowest-two-double-lower-bound');
        }
      } else if (source.cardId === 'BG32_MagicItem_360') {
        const undeadIndices = [];
        for (const idx of aliveIndices) {
          const unit = (shadow ?? board)[idx];
          const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
          if (!info) {
            unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
            continue;
          }
          if (info.races.some(r => r === 'UNDEAD' || r === 'ALL')) undeadIndices.push(idx);
        }
        const targetIndices = undeadIndices.length <= 1
          ? undeadIndices
          : [undeadIndices[0], undeadIndices[undeadIndices.length - 1]];
        const currentShadow = ensureShadow();
        for (const idx of targetIndices) {
          const prior = currentShadow[idx];
          if (keyword(prior, 'REBORN', context)) continue;
          const next = prior.tags
            ? { ...prior, tags: { ...prior.tags, REBORN: 1 } }
            : { ...prior, reborn: true };
          const delta = Math.max(0, bodyValue(next, context, unknown).value - bodyValue(prior, context, unknown).value);
          currentShadow[idx] = next;
          tempoDelta += delta;
          keywords.push({
            sourceEntityId: entityIdOf(source),
            sourceCardId: source.cardId,
            targetEntityId: entityIdOf(board[idx]),
            keywords: ['REBORN'],
            value: delta,
            scope: 'conditional-combat-start-flank-undead-reborn',
            actualGainConfirmed: false,
          });
          unknown.add('combat-start-flank-reborn-conditional');
        }
      } else if (source.cardId === 'BG32_MagicItem_904') {
        const bg = context.bloodGemStats;
        const gemKnown = bg && integer(bg.attack) && integer(bg.health) && bg.attack >= 0 && bg.health >= 0;
        const gemA = gemKnown ? bg.attack : 1;
        const gemH = gemKnown ? bg.health : 1;
        if (!gemKnown) unknown.add('blood-gem-base-strength-unobserved');
        const mult = TRINKET_RULES.BG32_MagicItem_904.gemCount * (startRepeat ? 2 : 1);
        tempoDelta += applyStatDelta({
          board,
          ensureShadow,
          indices: aliveIndices,
          atkDelta: gemA * mult,
          hpDelta: gemH * mult,
          context,
          bodyValue,
          unknown,
          source,
          extra: {
            stats,
            ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
            scope: 'conditional-combat-start-blood-gems',
          },
        });
        unknown.add('combat-start-blood-gems-conditional');
      } else if (source.cardId === 'BG32_MagicItem_280') {
        const card = lookupCard(cardFor, source.cardId);
        const addA = readSlotValue(source, card, 1, TRINKET_RULES.BG32_MagicItem_280.defaultAttack);
        const addH = readSlotValue(source, card, 2, TRINKET_RULES.BG32_MagicItem_280.defaultHealth);
        if (!integer(addA) || !integer(addH) || (addA === 0 && addH === 0)) continue;
        applyMenagerie(source, addA, addH, startRepeat ? 2 : 1);
      } else if (source.cardId === 'BG36_MagicItem_361') {
        const nagaIndices = [];
        for (const idx of aliveIndices) {
          const unit = (shadow ?? board)[idx];
          const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
          if (!info) {
            unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
            continue;
          }
          if (info.races.some(r => r === 'NAGA' || r === 'ALL')) nagaIndices.push(idx);
        }
        const flankNagas = nagaIndices.length <= 1 ? nagaIndices : [nagaIndices[0], nagaIndices[nagaIndices.length - 1]];
        if (flankNagas.length) {
          const repeats = startRepeat ? 2 : 1;
          for (let pass = 0; pass < repeats; pass++) {
            const sNow = ensureShadow();
            for (const idx of flankNagas) {
              const u = sNow[idx];
              const atk = u?.tags?.ATK ?? u?.attack;
              const hp = u?.tags?.HEALTH ?? u?.health;
              if (!integer(atk) || !integer(hp)) continue;
              tempoDelta += applyStatDelta({
                board,
                ensureShadow,
                indices: [idx],
                atkDelta: atk,
                hpDelta: hp,
                context,
                bodyValue,
                unknown,
                source,
                extra: {
                  stats,
                  ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
                  scope: 'conditional-combat-start-flank-naga-double',
                },
              });
            }
          }
          unknown.add('combat-start-flank-naga-double-conditional');
        }
      } else if (source.cardId === 'BG36_MagicItem_213') {
        const currentShadow = ensureShadow();
        for (const idx of aliveIndices) {
          const prior = currentShadow[idx];
          const c = lookupCard(cardFor, prior?.cardId);
          const isRally = prior?.tags?.BACON_RALLY === 1 || (c?.mechanics || []).includes('BACON_RALLY') || /进击：/.test(clean(c?.text));
          if (!isRally || keyword(prior, 'DIVINE_SHIELD', context)) continue;
          const atk = prior?.tags?.ATK ?? prior?.attack;
          const next = {
            ...prior,
            tags: {
              ...prior.tags,
              DIVINE_SHIELD: 1,
              ...(cyborgBonus && integer(atk) ? { ATK: atk + cyborgBonus } : {}),
            },
          };
          const delta = Math.max(0, bodyValue(next, context, unknown).value - bodyValue(prior, context, unknown).value);
          currentShadow[idx] = next;
          tempoDelta += delta;
          keywords.push({
            sourceEntityId: entityIdOf(source),
            sourceCardId: source.cardId,
            targetEntityId: entityIdOf(board[idx]),
            keywords: ['DIVINE_SHIELD'],
            value: delta,
            scope: 'conditional-combat-start-rally-shield',
            actualGainConfirmed: false,
          });
          unknown.add('combat-start-rally-shield-conditional');
        }
      } else if (source.cardId === 'BG32_MagicItem_932') {
        const card = lookupCard(cardFor, source.cardId);
        const addH = readSlotValue(source, card, 2, TRINKET_RULES.BG32_MagicItem_932.defaultHealth);
        if (!integer(addH) || addH === 0) continue;
        const nagaIndices = [];
        for (const idx of aliveIndices) {
          const unit = (shadow ?? board)[idx];
          const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
          if (!info) {
            unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
            continue;
          }
          if (info.races.some(r => r === 'NAGA' || r === 'ALL')) nagaIndices.push(idx);
        }
        if (nagaIndices.length) {
          const mult = startRepeat ? 2 : 1;
          tempoDelta += applyStatDelta({
            board,
            ensureShadow,
            indices: nagaIndices,
            atkDelta: 0,
            hpDelta: addH * mult,
            context,
            bodyValue,
            unknown,
            source,
            extra: {
              stats,
              ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
              scope: 'conditional-combat-start-naga-spell-health',
            },
          });
          unknown.add('combat-start-naga-health-conditional');
        }
      } else if (source.cardId === 'BG35_MagicItem_701') {
        const card = lookupCard(cardFor, source.cardId);
        const addA = readSlotValue(source, card, 1, TRINKET_RULES.BG35_MagicItem_701.defaultAttack);
        const addH = readSlotValue(source, card, 2, TRINKET_RULES.BG35_MagicItem_701.defaultHealth);
        if (!integer(addA) || !integer(addH) || (addA === 0 && addH === 0)) continue;
        const beastIndices = [];
        for (const idx of aliveIndices) {
          const unit = (shadow ?? board)[idx];
          const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
          if (!info) {
            unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
            continue;
          }
          if (info.races.some(r => r === 'BEAST' || r === 'ALL')) beastIndices.push(idx);
        }
        if (beastIndices.length) {
          const mult = startRepeat ? 2 : 1;
          tempoDelta += applyStatDelta({
            board,
            ensureShadow,
            indices: beastIndices,
            atkDelta: addA * mult,
            hpDelta: addH * mult,
            context,
            bodyValue,
            unknown,
            source,
            extra: {
              stats,
              ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
              scope: 'conditional-combat-start-beast-stats',
            },
          });
          unknown.add('combat-start-beast-stats-conditional');
        }
      } else if (source.cardId === 'BG30_MagicItem_902') {
        const flanks = aliveIndices.length <= 1 ? aliveIndices : [aliveIndices[0], aliveIndices[aliveIndices.length - 1]];
        const gain = grantDivineShield({
          board, ensureShadow, indices: flanks, cyborgBonus, context, bodyValue, keyword, unknown, source, keywords,
          scope: 'conditional-combat-start-flank-divine-shield',
        });
        tempoDelta += gain;
        if (gain > 0 || flanks.length) unknown.add('combat-start-flank-shield-conditional');
      } else if (source.cardId === 'BG30_MagicItem_972') {
        const freeBoard = Math.max(0, 7 - aliveIndices.length);
        const copies = Math.min(startRepeat ? 2 : 1, freeBoard);
        if (copies > 0 && aliveIndices.length > 0) {
          const left = (shadow ?? board)[aliveIndices[0]];
          const unitVal = Math.max(0, bodyValue(left, context, unknown).value);
          const total = unitVal * copies;
          tempoDelta += total;
          stats.push({
            sourceEntityId: entityIdOf(source),
            sourceCardId: source.cardId,
            summonedCopyOf: entityIdOf(board[aliveIndices[0]]),
            copies,
            value: total,
            ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
            scope: 'conditional-combat-start-leftmost-copy',
            actualGainConfirmed: false,
          });
          unknown.add('combat-start-summon-space-conditional');
        }
      } else if (source.cardId === AUTOMATON_PORTRAIT) {
        if (currentSeason15Solo(context)) {
          tempoDelta += currentAutomatonProjection({ source, board, aliveIndices, ensureShadow, context, cardFor, bodyValue, unknown, stats });
          continue;
        }
        const rule = TRINKET_RULES[AUTOMATON_PORTRAIT];
        const card = lookupCard(cardFor, source.cardId);
        const rel = lookupCard(cardFor, rule.summonCardId);
        if (card?.tags?.BACON_EVOLUTION_CARD_ID !== rule.evolutionDbfId || !rel || rel.dbfId !== rule.evolutionDbfId || rel.type !== 'Minion') continue;
        const freeBoard = Math.max(0, 7 - aliveIndices.length);
        const copies = Math.min(startRepeat ? 2 : 1, freeBoard);
        if (copies > 0) {
          const token = {
            cardId: rule.summonCardId,
            tags: { ATK: rel.attack ?? 3, HEALTH: rel.health ?? 4, CONTROLLER: playerId, ZONE: 'PLAY', CARDTYPE: 'MINION' },
          };
          const unitVal = Math.max(0, bodyValue(token, context, unknown).value);
          const total = unitVal * copies;
          tempoDelta += total;
          stats.push({
            sourceEntityId: entityIdOf(source),
            sourceCardId: source.cardId,
            summonCardId: rule.summonCardId,
            copies,
            value: total,
            ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
            scope: 'conditional-combat-start-summon-automaton',
            actualGainConfirmed: false,
          });
          unknown.add('combat-start-summon-automaton-scaling-unobserved');
        }
      } else if (source.cardId === 'BG36_MagicItem_841') {
        const rule = TRINKET_RULES.BG36_MagicItem_841;
        const card = lookupCard(cardFor, source.cardId);
        const rel = lookupCard(cardFor, rule.magneticCardId);
        if (card?.tags?.BACON_EVOLUTION_CARD_ID !== rule.evolutionDbfId || !rel || rel.dbfId !== rule.evolutionDbfId || rel.type !== 'Minion') continue;
        const mechIndices = [];
        for (const idx of aliveIndices) {
          const unit = (shadow ?? board)[idx];
          const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
          if (!info) {
            unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
            continue;
          }
          if (info.races.some(r => r === 'MECH' || r === 'MECHANICAL' || r === 'ALL')) mechIndices.push(idx);
        }
        if (mechIndices.length) {
          const mult = startRepeat ? 2 : 1;
          tempoDelta += applyStatDelta({
            board,
            ensureShadow,
            indices: mechIndices,
            atkDelta: (rel.attack ?? 2) * mult,
            hpDelta: (rel.health ?? 2) * mult,
            context,
            bodyValue,
            unknown,
            source,
            extra: {
              stats,
              ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
              scope: 'conditional-combat-start-mech-magnetic-assembler',
            },
          });
          unknown.add('combat-start-mech-magnetic-deathrattle-unobserved');
        }
      } else if (source.cardId === 'BG35_MagicItem_702') {
        const beastIndices = [];
        for (const idx of aliveIndices) {
          const unit = (shadow ?? board)[idx];
          const info = effectiveRaces.read(unit, { ...context, board, playerId }, cardFor);
          if (!info) {
            unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
            continue;
          }
          if (info.races.some(r => r === 'BEAST' || r === 'ALL')) beastIndices.push(idx);
        }
        const targets = beastIndices.slice(0, 2);
        const gain = grantDivineShield({
          board, ensureShadow, indices: targets, cyborgBonus, context, bodyValue, keyword, unknown, source, keywords,
          scope: 'conditional-combat-start-leftmost-two-beasts-shield',
        });
        tempoDelta += gain;
        if (gain > 0 || targets.length) unknown.add('combat-start-leftmost-beasts-shield-conditional');
      } else if (source.cardId === 'BG30_MagicItem_821t2') {
        const rule = TRINKET_RULES.BG30_MagicItem_821t2;
        const card = lookupCard(cardFor, source.cardId);
        const rel = lookupCard(cardFor, rule.summonCardId);
        if (card?.tags?.BACON_EVOLUTION_CARD_ID !== rule.evolutionDbfId || !rel || rel.dbfId !== rule.evolutionDbfId || rel.type !== 'Minion') continue;
        const freeBoard = Math.max(0, 7 - aliveIndices.length);
        const copies = Math.min(startRepeat ? 2 : 1, freeBoard);
        if (copies > 0) {
          const token = {
            cardId: rule.summonCardId,
            tags: { ATK: rel.attack ?? 4, HEALTH: rel.health ?? 4, PREMIUM: 1, CONTROLLER: playerId, ZONE: 'PLAY', CARDTYPE: 'MINION' },
          };
          const drCount = aliveIndices.filter(idx => {
            const u = (shadow ?? board)[idx];
            return (lookupCard(cardFor, u?.cardId)?.mechanics || []).includes('DEATHRATTLE') || u?.tags?.DEATHRATTLE === 1;
          }).length;
          const unitVal = Math.max(0, bodyValue(token, context, unknown).value);
          const total = (unitVal + drCount * 0.25) * copies;
          tempoDelta += total;
          stats.push({
            sourceEntityId: entityIdOf(source),
            sourceCardId: source.cardId,
            summonCardId: rule.summonCardId,
            copies,
            deathrattleSynergyCount: drCount,
            value: total,
            ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
            scope: 'conditional-combat-start-summon-golden-fish',
            actualGainConfirmed: false,
          });
          unknown.add('combat-start-fish-deathrattle-copy-order-unobserved');
        }
      } else if (source.cardId === 'BG32_MagicItem_419') {
        const currentShadow = ensureShadow();
        const dragons = [];
        for (const idx of aliveIndices) {
          const u = currentShadow[idx];
          if (u?.tags?.PREMIUM === 1 || String(u?.cardId || '').endsWith('_G')) continue;
          const info = effectiveRaces.read(u, { ...context, board, playerId }, cardFor);
          if (!info) {
            unknown.add('combat-recipient-current-type-unobserved:' + entityIdOf(board[idx]));
            continue;
          }
          if (!info.races.some(r => r === 'DRAGON' || r === 'ALL')) continue;
          const atk = u?.tags?.ATK ?? u?.attack;
          const hp = u?.tags?.HEALTH ?? u?.health;
          if (!integer(atk) || !integer(hp)) continue;
          const tier = lookupCard(cardFor, u.cardId)?.techLevel ?? u?.tags?.TECH_LEVEL ?? 0;
          dragons.push({ idx, tier, atk, hp });
        }
        if (dragons.length) {
          const maxTier = Math.max(...dragons.map(d => d.tier));
          const best = dragons
            .filter(d => d.tier === maxTier)
            .sort((a, b) => (a.atk + a.hp) - (b.atk + b.hp))[0];
          tempoDelta += applyStatDelta({
            board,
            ensureShadow,
            indices: [best.idx],
            atkDelta: best.atk,
            hpDelta: best.hp,
            context,
            bodyValue,
            unknown,
            source,
            extra: {
              stats,
              golden: true,
              tier: best.tier,
              scope: 'conditional-combat-start-highest-tier-dragon-golden',
            },
          });
          unknown.add('combat-start-golden-dragon-ability-unobserved');
        }
      } else if (source.cardId === 'BG32_MagicItem_960') {
        const bestHand = highestHandMinionByHealth(context.hand, cardFor);
        if (bestHand) {
          const freeBoard = Math.max(0, 7 - aliveIndices.length);
          const mult = startRepeat ? 2 : 1;
          if (freeBoard > 0) {
            const copies = Math.min(mult, freeBoard);
            const token = {
              cardId: 'BG_TOKEN_HAND_SUMMON',
              tags: { ATK: bestHand.atk + 4 * mult, HEALTH: bestHand.hp + 4 * mult, CONTROLLER: playerId, ZONE: 'PLAY', CARDTYPE: 'MINION' },
            };
            const unitVal = Math.max(0, bodyValue(token, context, unknown).value);
            const total = unitVal * copies;
            tempoDelta += total;
            stats.push({
              sourceEntityId: entityIdOf(source),
              sourceCardId: source.cardId,
              copies,
              buffedAttack: bestHand.atk + 4 * mult,
              buffedHealth: bestHand.hp + 4 * mult,
              value: total,
              ...(startRepeat ? { repeatSource: 'BG32_MagicItem_365' } : {}),
              scope: 'conditional-combat-start-hand-highest-hp-summon',
              actualGainConfirmed: false,
            });
          } else {
            tempoDelta += 0.15 * mult;
            stats.push({
              sourceEntityId: entityIdOf(source),
              sourceCardId: source.cardId,
              copies: 0,
              value: 0.15 * mult,
              scope: 'conditional-combat-start-hand-buff-board-full',
              actualGainConfirmed: false,
            });
            unknown.add('combat-start-hand-buff-board-full-not-summoned');
          }
          unknown.add('combat-start-hand-summon-conditional-on-retained-hand');
        }
      }
    }
  }

  return { tempoDelta, keywords, stats, retainedGrowth, unknown: [...unknown] };
}

function trinketSelectionValue(id, card, context, choice = {}) {
  const rule = TRINKET_RULES[id];
  if (!rule) return undefined;
  const cardFor = cid => (cid === id && card ? card : lookupCard(context.cards ?? context.brain?.cards, cid));
  if (!definitionMatches(id, cardFor, choice.tags || {})) return null;

  const owned = (context.trinkets || []).filter(t => t.cardId === id);
  if (owned.length > 1) return null;
  if (owned.length) {
    return {
      requiredCapabilities: [],
      immediate: { tempo: 0 },
      source: 'installed-card-rule:' + id,
      unknown: ['equipped-combat-start-trinket-already-in-board-value'],
    };
  }

  const board = context.board || [];
  if (!Number.isSafeInteger(context.playerId)) {
    return {
      requiredCapabilities: [],
      immediate: { tempo: 0 },
      source: 'installed-card-rule:' + id,
      unknown: ['combat-owner-unobserved'],
    };
  }

  const { evaluateBoardValue } = require('./board-value');
  const scoring = { ...context, projectEndTurn: false };
  const baseTempo = evaluateBoardValue(board, scoring).tempo;
  const eid = entityIdOf(choice);
  const hypothetical = {
    ...choice,
    id: Number.isSafeInteger(eid) && eid > 0 ? eid : 900001,
    cardId: id,
    hypotheticalAcquisition: true,
    tags: {
      ...choice.tags,
      CARDTYPE: 'BATTLEGROUND_TRINKET',
      ZONE: 'PLAY',
      CONTROLLER: context.playerId,
      BACON_TRINKET: 1,
    },
  };
  const nextTempo = evaluateBoardValue(board, {
    ...scoring,
    trinkets: [...(context.trinkets || []), hypothetical],
  }).tempo;
  const tempo = Math.max(0, nextTempo - baseTempo);
  const extraUnknownMap = {
    BG35_MagicItem_754: ['combat-start-hand-attack-conditional-on-retained-hand', 'future-murlocs-and-hand-upgrades-unobserved'],
    BG30_MagicItem_403: ['combat-start-neutral-triple-conditional', 'future-neutral-minions-unobserved'],
    BG30_MagicItem_441: ['combat-start-hand-stats-conditional-on-retained-hand', 'future-hand-health-upgrades-unobserved'],
    BG30_MagicItem_542: ['combat-start-dragon-max-attack-conditional', 'future-dragons-unobserved'],
    BG30_MagicItem_970: ['combat-start-all-friendly-stats-conditional'],
    BG30_MagicItem_970t: ['combat-start-all-friendly-stats-conditional'],
    BG30_MagicItem_962: ['combat-start-lowest-two-double-lower-bound'],
    BG32_MagicItem_360: ['combat-start-flank-reborn-conditional'],
    BG32_MagicItem_904: ['combat-start-blood-gems-conditional'],
    BG32_MagicItem_280: ['combat-start-menagerie-targets-lower-bound'],
    BG36_MagicItem_361: ['combat-start-flank-naga-double-conditional'],
    BG36_MagicItem_213: ['combat-start-rally-shield-conditional'],
    BG32_MagicItem_932: ['combat-start-naga-health-conditional'],
    BG35_MagicItem_701: ['combat-start-beast-stats-conditional'],
    BG30_MagicItem_902: ['combat-start-flank-shield-conditional'],
    BG30_MagicItem_972: ['combat-start-summon-space-conditional'],
    BG30_MagicItem_303: currentSeason15Solo(context) ? ['combat-automaton-portrait-space-after-start-effects-unobserved']
      : ['combat-start-summon-automaton-scaling-unobserved'],
    BG36_MagicItem_841: ['combat-start-mech-magnetic-deathrattle-unobserved'],
    BG35_MagicItem_702: ['combat-start-leftmost-beasts-shield-conditional', 'reward-identity'],
    BG30_MagicItem_821t2: ['combat-start-fish-deathrattle-copy-order-unobserved'],
    BG32_MagicItem_419: ['combat-start-golden-dragon-ability-unobserved'],
    BG32_MagicItem_960: ['combat-start-hand-summon-conditional-on-retained-hand'],
  };
  const extraUnknown = [...(extraUnknownMap[id] || ['combat-start-random-shield-targets-lower-bound', 'future-pirates-unobserved'])];
  let economy = null;
  if (id === 'BG35_MagicItem_702') {
    const handKnown = Number.isSafeInteger(context.handMax) && context.handMax > 0 && Array.isArray(context.hand);
    const freeSlots = handKnown ? Math.max(0, context.handMax - context.hand.length) : 0;
    economy = handKnown && freeSlots > 0 ? 0.55 : 0;
    if (!handKnown) extraUnknown.push('current-hand-capacity-unobserved');
  }

  return {
    requiredCapabilities: [],
    immediate: { tempo, ...(economy !== null ? { economy } : {}) },
    source: 'installed-card-rule:' + id,
    reason: '按当前场面、手牌与已观测种族计算战斗开始增益增量',
    unknown: ['heuristic-utility-not-execution-proof', ...extraUnknown],
  };
}

module.exports = {
  HERO_POWER_RULES,
  TRINKET_RULES,
  POSITION_HERO_POWERS,
  definitionMatches,
  activePositionHeroPowerIds,
  evaluateCombatStart,
  friendlyStartDamage,
  trinketSelectionValue,
};
