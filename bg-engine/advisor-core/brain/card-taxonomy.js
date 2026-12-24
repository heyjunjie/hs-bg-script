'use strict';

const compiled = require('../data/card-taxonomy-compiled.json');
const scriptSlots = require('../data/current-script-slots');

const ENTRIES = compiled?.entries || Object.create(null);
const GOLDEN_TO_BASE = compiled?.goldenToBase || Object.create(null);
const GOLDEN_FORM = new Map(Object.entries(GOLDEN_TO_BASE).map(([golden, base]) => [base, golden]));

function tableFor(clientBuild) {
  return clientBuild === require('../data/season-card-data').SEASON_15_BUILD
    ? require('../data/card-taxonomy-260747.json') : compiled;
}

function baseId(cardId, clientBuild) {
  if (!cardId) return '';
  const raw = String(cardId);
  const aliases = tableFor(clientBuild).goldenToBase;
  if (aliases[raw]) return aliases[raw];
  const stripped = raw.endsWith('_G') ? raw.slice(0, -2) : raw;
  return aliases[stripped] || stripped;
}

function isGoldenCardId(cardId, clientBuild) {
  if (!cardId) return false;
  const raw = String(cardId);
  if (raw.endsWith('_G')) return true;
  const base = tableFor(clientBuild).goldenToBase[raw];
  return Boolean(base && base !== raw);
}

function lookup(cardId, clientBuild) {
  if (!cardId) return null;
  const entries = tableFor(clientBuild).entries;
  const direct = entries[cardId];
  if (direct) return direct;
  const base = baseId(cardId, clientBuild);
  return (base && entries[base]) || null;
}

function getClauses(cardId) {
  const entry = lookup(cardId);
  return entry?.clauses || [];
}

function hasOp(cardId, op) {
  return getClauses(cardId).some(c => c.op === op);
}

function hasTrigger(cardId, trigger) {
  return getClauses(cardId).some(c => c.trigger === trigger);
}

function hasRole(cardId, role) {
  const entry = lookup(cardId);
  return Array.isArray(entry?.roles) && entry.roles.includes(role);
}

function getSynergyAxes(cardId) {
  const entry = lookup(cardId);
  return entry?.synergyAxes || [];
}

function isEntityActive(entity) {
  return Boolean(
    entity
    && entity.cardId
    && !entity.tags?.SILENCED
    && !entity.tags?.DORMANT
    && !entity.silenced
    && !entity.dormant
  );
}

function resolveGoldenCount(entity, cardId = null) {
  if (entity?.tags?.PREMIUM || entity?.premium || entity?.golden) return 2;
  const cid = entity?.cardId || cardId;
  return cid && isGoldenCardId(cid) ? 2 : 1;
}

function entryForForm(cardId, entity, clientBuild) {
  const entry = lookup(cardId, clientBuild);
  if (resolveGoldenCount(entity, cardId) === 2 && entry) {
    const season = require('../data/season-card-data').seasonCardData(clientBuild);
    if (season) return lookup(season.catalog.records[entry.cardId]?.identity.goldenId, clientBuild) || entry;
    return ENTRIES[GOLDEN_FORM.get(entry.cardId)] || entry;
  }
  return entry;
}

function observedSlotValue(entity, slot) {
  if (!entity || !Number.isInteger(slot) || slot < 1 || slot > 6) return null;
  const tag = `TAG_SCRIPT_DATA_NUM_${slot}`;
  if (entity.tagSnapshot || Object.hasOwn(entity.tags || {}, tag)) {
    return scriptSlots.read(entity, slot).value;
  }
  const field = `scriptDataNum${slot}`;
  const projected = entity.schema === 'live-card-state/v1' ? entity : entity.live;
  let value;
  if (Object.hasOwn(entity, field)) value = entity[field];
  else if (projected?.current?.scriptSlots && projected.entityId === (entity.id ?? entity.entityId)
    && projected.cardId === entity.cardId) value = projected.current.scriptSlots[slot - 1];
  else if (entity.entityId != null && Array.isArray(entity.scriptSlots)) value = entity.scriptSlots[slot - 1];
  else value = entity.scriptNums?.[slot - 1];
  return Number.isFinite(value) ? value : null;
}

function readSlotValue(entity, entry, slot) {
  if (!Number.isInteger(slot) || slot < 1 || slot > 6) return null;
  const printed = entry?.scriptSlots?.[slot - 1];
  return observedSlotValue(entity, slot) ?? (Number.isFinite(printed) ? printed : null);
}

function readPlayerBloodGemBonus(ctx) {
  if (!ctx) return { atk: 0, hp: 0 };
  const atk = Number(
    ctx.bloodGemAtk
    ?? ctx.playerTags?.BACON_BLOODGEMBUFFATKVALUE
    ?? ctx.globalInfo?.BloodGemAtkBonus
    ?? 0
  );
  const hp = Number(
    ctx.bloodGemHp
    ?? ctx.playerTags?.BACON_BLOODGEMBUFFHEALTHVALUE
    ?? ctx.globalInfo?.BloodGemHpBonus
    ?? 0
  );
  return {
    atk: Number.isFinite(atk) && atk > 0 ? atk : 0,
    hp: Number.isFinite(hp) && hp > 0 ? hp : 0,
  };
}

function resolveLiveClauses(cardId, entity = null, ctx = null, clientBuild = ctx?.game?.clientBuild ?? ctx?.clientBuild) {
  const entry = entryForForm(cardId, entity, clientBuild);
  if (!entry) return [];
  const inferGolden = resolveGoldenCount(entity, cardId) === 2 && !isGoldenCardId(entry.cardId, clientBuild);
  const gemBonus = readPlayerBloodGemBonus(ctx);

  return (entry.clauses || []).map(clause => {
    const p = { ...(clause.params || {}) };
    const b = p.slotBindings;
    if (b) {
      for (const [binding, slot] of Object.entries(b)) {
        const field = binding.slice(0, -'Slot'.length);
        const current = observedSlotValue(entity, slot);
        if (current !== null) {
          p[field] = current;
        } else if (field === 'countdown' || (field === 'tier' && slot === entry.progressBinding?.currentSlot)) {
          p[field] = null;
        } else {
          const printed = entry.scriptSlots?.[slot - 1];
          if (Number.isFinite(printed)) p[field] = inferGolden && field !== 'tier' ? printed * 2 : printed;
        }
      }
    } else if (inferGolden) {
      if (Number.isFinite(p.atk)) p.atk *= 2;
      if (Number.isFinite(p.hp)) p.hp *= 2;
      if (Number.isFinite(p.amount) && clause.op === 'ECONOMY') p.amount *= 2;
    }

    if (p.source === 'blood_gem' && (gemBonus.atk > 0 || gemBonus.hp > 0)) {
      p.atk = (Number.isFinite(p.atk) ? p.atk : 1) + gemBonus.atk;
      p.hp = (Number.isFinite(p.hp) ? p.hp : 1) + gemBonus.hp;
    }
    return { ...clause, params: p };
  });
}

function getBoardLifecycle(cardId) {
  const entry = lookup(cardId);
  return entry?.boardLifecycle || 'PASSIVE_CARRIER';
}

function getProgressBinding(cardId, entity = null) {
  const entry = entryForForm(cardId, entity);
  const pb = entry?.progressBinding || null;
  if (!pb) return null;
  return {
    ...pb,
    currentVal: observedSlotValue(entity, pb.currentSlot),
    thresholdVal: observedSlotValue(entity, pb.thresholdSlot),
  };
}

/**
 * Aggregates owned heroPowers, trinkets, questRewardEntities, anomalies, and
 * board engines/multipliers into a uniform cross-system context summary.
 */
function summarizeActiveModifiers(ctx = {}) {
  const axisWeights = new Map();
  const activeAuras = new Set();
  const activeCardIds = new Set();
  const multipliers = {
    battlecry: 1,
    deathrattle: 1,
    turn_end: 1,
    combat_start: 1,
    spell: 1,
    rally: 1,
    avenge: 1,
  };
  const extraRepeats = new Map();

  const sources = [
    { list: ctx.trinkets || [], weight: 1.0, kind: 'trinket' },
    { list: ctx.heroPowers || [], weight: 0.9, kind: 'heroPower' },
    { list: ctx.questRewardEntities || [], weight: 1.0, kind: 'reward' },
    { list: ctx.anomalies || [], weight: 1.0, kind: 'anomaly' },
    { list: ctx.board || [], weight: 0.55, kind: 'board' },
  ];

  const addAxis = (axis, delta) => {
    if (!axis || !Number.isFinite(delta) || delta <= 0) return;
    axisWeights.set(axis, (axisWeights.get(axis) || 0) + delta);
  };

  for (const src of sources) {
    for (const ent of src.list) {
      if (!isEntityActive(ent)) continue;
      const entry = lookup(ent.cardId, ctx.clientBuild);
      if (!entry) continue;
      const base = entry.cardId;
      activeCardIds.add(base);
      const multScale = src.kind === 'board' ? resolveGoldenCount(ent) : 1;

      for (const axis of entry.synergyAxes || []) {
        addAxis(axis, src.weight);
      }

      for (const c of entry.clauses || []) {
        if (c.choiceBranch != null || c.conditionText) continue;
        if (c.op === 'AURA_SCALING' && c.params?.auraKind) {
          activeAuras.add(c.params.auraKind);
          if (c.params.auraKind === 'tavern_spell') addAxis('mech:tavern_spell', src.weight * 0.8);
          if (c.params.auraKind === 'blood_gem') addAxis('mech:blood_gem', src.weight * 0.8);
          if (c.params.auraKind === 'shop_buff') addAxis('mech:shop_buff', src.weight * 0.8);
          if (c.params.auraKind === 'undead_attack') addAxis('tribe:UNDEAD', src.weight * 0.8);
        }
        if (c.op === 'TRIGGER_MULTIPLIER' && c.params?.multiplierTarget) {
          const t = c.params.multiplierTarget;
          if (c.params.stacking === 'add') {
            extraRepeats.set(t, (extraRepeats.get(t) || 0) + c.params.repeats);
          } else if (c.params.stacking === 'max') {
            multipliers[t] = Math.max(multipliers[t], c.params.repeats);
          } else if (c.trigger === 'PASSIVE_AURA' && Object.hasOwn(multipliers, t)) {
            multipliers[t] = Math.min(4, multipliers[t] + multScale);
          }
          const axisMap = {
            battlecry: 'mech:battlecry',
            deathrattle: 'mech:deathrattle',
            turn_end: 'mech:end_turn',
            spell: 'mech:tavern_spell',
            rally: 'mech:rally',
          };
          if (axisMap[t]) addAxis(axisMap[t], src.weight * 0.7);
        }
      }
    }
  }
  for (const [trigger, count] of extraRepeats) multipliers[trigger] += count;

  return {
    axisWeights,
    multipliers,
    activeAuras,
    activeCardIds,
  };
}

function stats() {
  return compiled?.stats || null;
}

function familyStats() {
  return compiled?.familyStats || null;
}

function rawData() {
  return compiled;
}

module.exports = {
  baseId,
  isGoldenCardId,
  lookup,
  getClauses,
  resolveLiveClauses,
  getBoardLifecycle,
  getProgressBinding,
  readSlotValue,
  hasOp,
  hasTrigger,
  hasRole,
  getSynergyAxes,
  summarizeActiveModifiers,
  stats,
  familyStats,
  rawData,
};
