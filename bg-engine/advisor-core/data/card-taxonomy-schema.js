'use strict';

const TAXONOMY_SCHEMA = 'bg-card-taxonomy/v3';

const TRIGGERS = Object.freeze([
  'ON_PLAY',
  'ON_SELL',
  'ON_BUY',
  'ON_REFRESH',
  'ON_DISCARD',
  'ON_ACTIVATE',
  'TURN_START',
  'TURN_END',
  'COMBAT_START',
  'DEATHRATTLE',
  'COMBAT_EVENT',
  'PASSIVE_AURA',
]);

const OPS = Object.freeze([
  'MODIFY_STATS',
  'GRANT_KEYWORD',
  'ECONOMY',
  'ACQUIRE_CARD',
  'BOARD_MUTATION',
  'AURA_SCALING',
  'TRIGGER_MULTIPLIER',
  'DISCARD_CYCLE',
  'CHOOSE_ONE',
  'SPECIAL_RULE',
]);

const SCOPES = Object.freeze([
  'SELF',
  'TARGET',
  'ADJACENT',
  'BOARD',
  'SHOP',
  'HAND_OR_PLAYER',
]);

const ROLES = Object.freeze([
  'ENGINE',
  'MULTIPLIER',
  'CARRIER',
  'FUEL',
  'ECONOMY',
  'DISRUPTION',
]);

const PLAY_MODES = Object.freeze([
  'SELF_BATTLECRY',
  'FRIENDLY_PLAY_LISTENER',
  'FRIENDLY_CAST_LISTENER',
  'HAND_PLAY_LISTENER',
  'SPELL_CAST',
  'OTHER',
]);

const BOARD_LIFECYCLES = Object.freeze([
  'SPENT_ONCE_PLAYED',
  'RESIDENT_LISTENER',
  'PROGRESS_CASHOUT',
  'CONTINUOUS_ENGINE',
  'MULTIPLIER',
  'DEATHRATTLE_SCALER',
  'PASSIVE_CARRIER',
]);

const PROGRESS_KINDS = Object.freeze([
  'scout_tier_up',
  'upbeat_turns',
  'turn_cap',
  'purchase_count_once',
  'play_count_cycle',
  'on_sell_payout',
  'deathrattle_payout',
  'none',
]);

const SYNERGY_AXES = Object.freeze([
  'tribe:BEAST',
  'tribe:DEMON',
  'tribe:DRAGON',
  'tribe:ELEMENTAL',
  'tribe:MECH',
  'tribe:MURLOC',
  'tribe:NAGA',
  'tribe:PIRATE',
  'tribe:QUILBOAR',
  'tribe:UNDEAD',
  'tribe:ALL',
  'mech:tavern_spell',
  'mech:blood_gem',
  'mech:deathrattle',
  'mech:battlecry',
  'mech:end_turn',
  'mech:shop_buff',
  'mech:discard',
  'mech:magnetic',
  'mech:self_damage',
  'mech:reborn',
  'mech:divine_shield',
  'mech:avenge',
  'mech:rally',
  'mech:menagerie',
  'mech:consume',
  'mech:spellcraft',
  'mech:choose_one',
  'mech:economy',
  'mech:discover',
  'mech:summon',
  'mech:anomaly',
  'mech:secret',
  'mech:buddy',
]);

const ENTITY_KINDS = Object.freeze([
  'playable',
  'hero_skin',
  'enchantment',
  'ui_control',
]);

const ACTIVE_FAMILIES = new Set([
  'shop-minion',
  'shop-spell',
  'hero-power',
  'trinket',
  'reward',
  'dark-gift',
]);

const VALID_FAMILIES = new Set([
  ...ACTIVE_FAMILIES,
  'related-minion',
  'related-definition',
  'hero',
  'enchantment',
  'anomaly',
  'buddy',
  'input-control',
  'quest',
  'quest-setup',
  'trinket-shop',
]);

const TRIGGER_SET = new Set(TRIGGERS);
const OP_SET = new Set(OPS);
const SCOPE_SET = new Set(SCOPES);
const ROLE_SET = new Set(ROLES);
const PLAY_MODE_SET = new Set(PLAY_MODES);
const BOARD_LIFECYCLE_SET = new Set(BOARD_LIFECYCLES);
const PROGRESS_KIND_SET = new Set(PROGRESS_KINDS);
const SYNERGY_SET = new Set(SYNERGY_AXES);
const ENTITY_KIND_SET = new Set(ENTITY_KINDS);

const enumValues = values => Object.freeze(Object.fromEntries(values.map(value => [value, value])));
const Trigger = enumValues(TRIGGERS);
const Op = enumValues(OPS);
const Scope = enumValues(SCOPES);
const Role = enumValues(ROLES);
const PlayMode = enumValues(PLAY_MODES);
const BoardLifecycle = enumValues(BOARD_LIFECYCLES);

function validateSlotBindings(slotBindings, cardId, idx, errors) {
  if (slotBindings == null) return;
  if (typeof slotBindings !== 'object') {
    errors.push(`invalid slotBindings in ${cardId}[${idx}]`);
    return;
  }
  for (const [k, slot] of Object.entries(slotBindings)) {
    if (!Number.isInteger(slot) || slot < 1 || slot > 6) {
      errors.push(`invalid slot index ${k}=${slot} in ${cardId}[${idx}] (must be 1..6)`);
    }
  }
}

function validateTaxonomyEntry(entry) {
  const errors = [];
  if (!entry || typeof entry !== 'object') {
    return ['entry must be an object'];
  }
  if (!entry.cardId || typeof entry.cardId !== 'string') {
    errors.push('missing cardId');
  }
  if (!VALID_FAMILIES.has(entry.family)) {
    errors.push(`invalid family for ${entry.cardId}: ${entry.family}`);
  }
  if (!entry.cardType || typeof entry.cardType !== 'string') {
    errors.push(`missing cardType for ${entry.cardId}`);
  }
  if (!ENTITY_KIND_SET.has(entry.entityKind)) {
    errors.push(`invalid entityKind for ${entry.cardId}: ${entry.entityKind}`);
  }
  if (typeof entry.playable !== 'boolean') {
    errors.push(`playable must be boolean for ${entry.cardId}`);
  }
  if (!Array.isArray(entry.clauses)) {
    errors.push(`clauses must be an array for ${entry.cardId}`);
  } else {
    for (let i = 0; i < entry.clauses.length; i += 1) {
      const c = entry.clauses[i];
      if (!c || typeof c !== 'object') {
        errors.push(`clause[${i}] not object for ${entry.cardId}`);
        continue;
      }
      if (!TRIGGER_SET.has(c.trigger)) {
        errors.push(`invalid trigger ${c.trigger} in ${entry.cardId}[${i}]`);
      }
      if (!OP_SET.has(c.op)) {
        errors.push(`invalid op ${c.op} in ${entry.cardId}[${i}]`);
      }
      if (!SCOPE_SET.has(c.scope)) {
        errors.push(`invalid scope ${c.scope} in ${entry.cardId}[${i}]`);
      }
      if (c.params?.slotBindings) {
        validateSlotBindings(c.params.slotBindings, entry.cardId, i, errors);
      }
      if (c.playMode != null && !PLAY_MODE_SET.has(c.playMode)) {
        errors.push(`invalid playMode ${c.playMode} in ${entry.cardId}[${i}]`);
      }
    }
  }
  if (entry.boardLifecycle != null && !BOARD_LIFECYCLE_SET.has(entry.boardLifecycle)) {
    errors.push(`invalid boardLifecycle ${entry.boardLifecycle} for ${entry.cardId}`);
  }
  if (entry.progressBinding != null && !PROGRESS_KIND_SET.has(entry.progressBinding.kind)) {
    errors.push(`invalid progressBinding.kind ${entry.progressBinding.kind} for ${entry.cardId}`);
  }
  if (!Array.isArray(entry.roles)) {
    errors.push(`roles must be array for ${entry.cardId}`);
  } else {
    for (const r of entry.roles) {
      if (!ROLE_SET.has(r)) errors.push(`invalid role ${r} for ${entry.cardId}`);
    }
  }
  if (!Array.isArray(entry.synergyAxes)) {
    errors.push(`synergyAxes must be array for ${entry.cardId}`);
  } else {
    for (const a of entry.synergyAxes) {
      if (!SYNERGY_SET.has(a)) errors.push(`invalid synergyAxis ${a} for ${entry.cardId}`);
    }
  }
  return errors;
}

function validateTaxonomyTable(table, {
  expectedTotalEntries = 5918,
  maxActiveSpecialRuleRatio = 0.005,
  maxAllPlayableSpecialRuleRatio = 0.02,
} = {}) {
  const errors = [];
  if (!table || typeof table !== 'object') {
    return { ok: false, errors: ['table must be object'], stats: null };
  }
  if (table.schema !== TAXONOMY_SCHEMA) {
    errors.push(`unexpected schema: ${table.schema}`);
  }
  if (TRIGGERS.length !== 12 || OPS.length !== 10 || SCOPES.length !== 6 || ROLES.length !== 6) {
    errors.push('taxonomy closed vocabulary size mismatch');
  }
  const entries = table.entries && typeof table.entries === 'object' ? Object.values(table.entries) : [];
  if (entries.length !== expectedTotalEntries) {
    errors.push(`expected ${expectedTotalEntries} entries (100% catalog), found ${entries.length}`);
  }

  let playableCount = 0;
  let playableNonBlankCount = 0;
  let structuredCount = 0;
  let specialRuleOnlyCount = 0;
  let activePlayableNonBlank = 0;
  let activeStructured = 0;
  let activeSpecialOnly = 0;
  let slotBoundClauses = 0;
  const entityKindCounts = {};

  for (const e of entries) {
    const entryErrors = validateTaxonomyEntry(e);
    for (const err of entryErrors) {
      if (errors.length < 60) errors.push(err);
    }
    entityKindCounts[e.entityKind] = (entityKindCounts[e.entityKind] || 0) + 1;
    for (const c of e.clauses || []) {
      if (c.params?.slotBindings && Object.keys(c.params.slotBindings).length > 0) {
        slotBoundClauses += 1;
      }
    }
    if (e.playable) {
      playableCount += 1;
      const isDnt = /\[DNT\]/.test(e.name || '') || e.entityKind === 'ui_control';
      const nonBlank = e.hasText !== false && !isDnt;
      if (nonBlank) {
        playableNonBlankCount += 1;
        const ops = (e.clauses || []).map(c => c.op);
        const onlySpecial = ops.length > 0 && ops.every(o => o === 'SPECIAL_RULE');
        const uncaptured = onlySpecial || (ops.length === 0 && !(e.keywords || []).length && !e.vanilla);
        if (uncaptured) specialRuleOnlyCount += 1;
        else structuredCount += 1;

        if (ACTIVE_FAMILIES.has(e.family)) {
          activePlayableNonBlank += 1;
          if (uncaptured) activeSpecialOnly += 1;
          else activeStructured += 1;
        }
      }
    }
  }

  const activeSpecialRuleRatio = activePlayableNonBlank > 0 ? activeSpecialOnly / activePlayableNonBlank : 0;
  const allPlayableSpecialRuleRatio = playableNonBlankCount > 0 ? specialRuleOnlyCount / playableNonBlankCount : 0;

  if (activeSpecialRuleRatio > maxActiveSpecialRuleRatio) {
    errors.push(`Active 6-family SPECIAL_RULE ratio ${(activeSpecialRuleRatio * 100).toFixed(2)}% exceeds max ${(maxActiveSpecialRuleRatio * 100).toFixed(2)}% (${activeSpecialOnly}/${activePlayableNonBlank})`);
  }
  if (allPlayableSpecialRuleRatio > maxAllPlayableSpecialRuleRatio) {
    errors.push(`All-playable SPECIAL_RULE ratio ${(allPlayableSpecialRuleRatio * 100).toFixed(2)}% exceeds max ${(maxAllPlayableSpecialRuleRatio * 100).toFixed(2)}% (${specialRuleOnlyCount}/${playableNonBlankCount})`);
  }

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      totalEntries: entries.length,
      entityKindCounts,
      playableCount,
      playableNonBlankCount,
      structuredCount,
      specialRuleOnlyCount,
      specialRuleRatio: Number(allPlayableSpecialRuleRatio.toFixed(4)),
      activePlayableNonBlank,
      activeStructured,
      activeSpecialOnly,
      activeSpecialRuleRatio: Number(activeSpecialRuleRatio.toFixed(4)),
      slotBoundClauses,
    },
  };
}

module.exports = {
  TAXONOMY_SCHEMA,
  Trigger,
  Op,
  Scope,
  Role,
  PlayMode,
  BoardLifecycle,
  TRIGGERS,
  OPS,
  SCOPES,
  ROLES,
  PLAY_MODES,
  BOARD_LIFECYCLES,
  PROGRESS_KINDS,
  SYNERGY_AXES,
  ENTITY_KINDS,
  ACTIVE_FAMILIES,
  VALID_FAMILIES,
  TRIGGER_SET,
  OP_SET,
  SCOPE_SET,
  ROLE_SET,
  PLAY_MODE_SET,
  BOARD_LIFECYCLE_SET,
  PROGRESS_KIND_SET,
  SYNERGY_SET,
  ENTITY_KIND_SET,
  validateTaxonomyEntry,
  validateTaxonomyTable,
};
