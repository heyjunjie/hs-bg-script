'use strict';

// Shared model for passive Combat "when you have space, summon ..." Hero Powers:
// - BG23_HERO_201p (触须 / Ozumat): sells grow TAG_SCRIPT_DATA_NUM_1 by TAG_SCRIPT_DATA_NUM_2,
//   and combat summons a s1/s1 TAUNT Beast token (BG23_HERO_201pt) when space opens.
// - BG22_HERO_002p (霜狼热血 / Vanndar): from round 7+, summons a copy of highest-Attack minion.
// - BG22_HERO_003p (雷矛之力 / Drek'Thar): from round 7+, summons a copy of highest-Health minion.
const catalog = require('../data/card-catalog.json').records;
const { seasonCardData } = require('../data/season-card-data');
const slots = require('../data/current-script-slots');
const heroPowerActivity = require('../data/current-hero-power');

const RULES = Object.freeze({
  BG23_HERO_201p: Object.freeze({
    dbfId: 86014,
    kind: 'sale-growth-tentacle',
    tokenId: 'BG23_HERO_201pt',
    tokenDbfId: 86227,
    defaultSize: 2,
    defaultStep: 1,
  }),
  BG22_HERO_002p: Object.freeze({
    dbfId: 80244,
    kind: 'copy-highest-attack',
    unlockRound: 7,
    defaultSlot1: 1,
  }),
  BG22_HERO_003p: Object.freeze({
    dbfId: 80248,
    kind: 'copy-highest-health',
    unlockRound: 7,
    defaultSlot1: 1,
  }),
});

const integer = n => Number.isSafeInteger(n) && n >= 0;
const plain = s => String(s ?? '').replace(/<[^>]*>|\s/g, '');
const idOf = e => e?.id ?? e?.entityId ?? null;
const cardFn = cards => (typeof cards === 'function' ? cards : id => cards?.getCard?.(id, false));

function definitionMatches(cardId, cardFor = null, clientBuild = null) {
  const rule = RULES[cardId];
  const season = seasonCardData(clientBuild);
  const fact = (season?.catalog.records ?? catalog)[cardId];
  if (!rule || !fact || fact.status !== 'resolved') return false;
  if (!cardFor) return !season;
  const lookup = cardFn(cardFor);
  const c = lookup?.(cardId);
  if (!c) return !season;
  if (c.id && c.id !== cardId) return false;
  if (c.dbfId !== rule.dbfId) return false;
  if (String(c.type || '').toUpperCase() !== 'HERO_POWER') return false;
  if (String(c.set || '').toUpperCase() !== 'BATTLEGROUNDS') return false;
  const actualText = plain(c.text);
  const expectedTemplate = plain(fact.printed.templateText);
  const expectedText = plain(fact.printed.text);
  if ((season || actualText) && actualText !== expectedTemplate && actualText !== expectedText) return false;
  return true;
}

function readSlot(entity, slot, fallbackVal = null) {
  const res = slots.read(entity, slot);
  if (integer(res.value)) return res.value;
  if (!entity?.tagSources) {
    const key = 'TAG_SCRIPT_DATA_NUM_' + slot;
    if (Object.hasOwn(entity?.tags || {}, key)) {
      return integer(entity.tags[key]) ? entity.tags[key] : null;
    }
    return fallbackVal;
  }
  return null;
}

function activePowers(ctx, cardFor = null) {
  const playerId = ctx?.playerId;
  if (!Number.isSafeInteger(playerId) || playerId <= 0) return [];
  const lookup = cardFn(cardFor ?? ctx?.cards ?? ctx?.brain?.cards);
  const powers = [];

  for (const e of ctx?.heroPowers || []) {
    const rule = RULES[e?.cardId];
    if (!rule || !definitionMatches(e.cardId, lookup, ctx.clientBuild ?? ctx.game?.clientBuild)) continue;
    const t = e.tags || {};
    if (t.CARDTYPE !== 'HERO_POWER' || t.ZONE !== 'PLAY' || t.CONTROLLER !== playerId) continue;
    if (t.SILENCED || t.DORMANT || t.EXHAUSTED === 1 || heroPowerActivity.disabled(e) === true) continue;

    const eid = idOf(e);
    if (!Number.isSafeInteger(eid) || eid <= 0) continue;

    if (rule.kind === 'sale-growth-tentacle') {
      if (t.TRIGGER_VISUAL === 0) continue;
      const size = readSlot(e, 1);
      if (!Number.isSafeInteger(size) || size < 1) continue;
      if (Object.hasOwn(e, 'scriptDataNum1') && e.scriptDataNum1 !== size) continue;
      if (Object.hasOwn(e, 'info') && e.info !== size) continue;

      const step = readSlot(e, 2, rule.defaultStep);
      if (!Number.isSafeInteger(step) || step < 1) continue;
      if (Object.hasOwn(e, 'scriptDataNum2') && e.scriptDataNum2 !== step) continue;
      if (e.tagSources && !slots.unused(e, 3)) continue;

      powers.push({ entityId: eid, cardId: e.cardId, rule, size, step });
    } else {
      const round = Number.isSafeInteger(ctx.round)
        ? ctx.round
        : Number.isSafeInteger(ctx.turn)
          ? Math.ceil(ctx.turn / 2)
          : null;
      if (!Number.isSafeInteger(round) || round < rule.unlockRound) continue;
      powers.push({ entityId: eid, cardId: e.cardId, rule, round });
    }
  }

  return powers;
}

function projectSale(before, draft, candidate, cards = null) {
  if (candidate?.action?.kind !== 'sell') return { status: 'none' };
  const powers = activePowers(before, cards).filter(p => p.rule.kind === 'sale-growth-tentacle');
  if (!powers.length) return { status: 'none' };

  const soldId = candidate.action.entityId;
  const beforeBoardUnit = (before.board || []).find(e => idOf(e) === soldId);
  if (
    candidate.removeBoard !== soldId ||
    (draft.board || []).some(e => idOf(e) === soldId) ||
    !beforeBoardUnit ||
    beforeBoardUnit.tags?.CONTROLLER !== before.playerId
  ) {
    return { status: 'unsupported', reason: 'combat-summon-sale-prefix-contradiction' };
  }

  const byId = new Map(powers.map(p => [p.entityId, p]));
  const updates = [];
  draft.heroPowers = (draft.heroPowers || []).map(hp => {
    const match = byId.get(idOf(hp));
    if (!match) return hp;
    const afterSize = match.size + match.step;
    updates.push({
      entityId: match.entityId,
      cardId: match.cardId,
      beforeSize: match.size,
      afterSize,
      step: match.step,
    });
    return {
      ...hp,
      scriptDataNum1: afterSize,
      ...(Object.hasOwn(hp, 'info') ? { info: afterSize } : {}),
      tags: { ...hp.tags, TAG_SCRIPT_DATA_NUM_1: afterSize },
    };
  });

  return { status: 'known', updates };
}

function evaluateCombat(board = [], ctx = {}, { cardFor = null, bodyValue = null, openSlots = null } = {}) {
  const powers = activePowers(ctx, cardFor);
  if (!powers.length || typeof bodyValue !== 'function') {
    return { total: 0, entries: [], slotsConsumed: 0, unknown: [] };
  }

  const boardMax = Number.isSafeInteger(ctx?.boardMax) ? Math.min(7, ctx.boardMax) : 7;
  let remainingSlots = Math.max(0, Number.isSafeInteger(openSlots) ? openSlots : boardMax - board.length);
  let total = 0;
  let slotsConsumed = 0;
  const entries = [];
  const unknown = new Set();

  for (const p of powers) {
    if (p.rule.kind === 'sale-growth-tentacle') {
      const token = {
        id: null,
        cardId: p.rule.tokenId,
        tags: {
          CARDTYPE: 'MINION',
          ZONE: 'PLAY',
          CONTROLLER: ctx.playerId,
          ATK: p.size,
          HEALTH: p.size,
          TAUNT: 1,
          CARDRACE: 'BEAST',
        },
      };
      const fullValue = bodyValue(token, Math.min(boardMax, board.length + 1));
      if (!Number.isFinite(fullValue) || fullValue <= 0) continue;

      const immediate = remainingSlots > 0;
      const weight = immediate ? 1 : 0.75;
      const value = fullValue * weight;
      if (immediate) {
        remainingSlots--;
        slotsConsumed++;
        unknown.add('combat-summon-hero-power-conditional-on-trigger-order');
      } else {
        unknown.add('combat-summon-hero-power-delayed-until-board-space');
      }
      total += value;
      entries.push({
        sourceEntityId: p.entityId,
        sourceCardId: p.cardId,
        kind: p.rule.kind,
        tokenCardId: p.rule.tokenId,
        attack: p.size,
        health: p.size,
        step: p.step,
        immediate,
        weight,
        fullValue,
        value,
        scope: immediate ? 'open-slot-combat-summon' : 'full-board-delayed-combat-summon',
        actualGainConfirmed: false,
      });
    } else if (p.rule.kind === 'copy-highest-attack' || p.rule.kind === 'copy-highest-health') {
      const stat = (u, key, fallbackKey) => u?.tags?.[key] ?? u?.[fallbackKey];
      const eligible = board.filter(u => {
        if (u?.tags?.DORMANT) return false;
        const atk = stat(u, 'ATK', 'attack');
        const hp = stat(u, 'HEALTH', 'health');
        const dmg = stat(u, 'DAMAGE', 'damage') ?? 0;
        return Number.isFinite(atk) && atk >= 0 && Number.isFinite(hp) && hp - dmg > 0;
      });
      if (!eligible.length) continue;

      const metric = u =>
        p.rule.kind === 'copy-highest-attack'
          ? stat(u, 'ATK', 'attack')
          : stat(u, 'HEALTH', 'health');
      const bestMetric = Math.max(...eligible.map(metric));
      const tied = eligible.filter(u => metric(u) === bestMetric);
      const copyBoardSize = Math.min(boardMax, board.length + 1);
      const copyValues = tied
        .map(u => bodyValue(u, copyBoardSize))
        .filter(v => Number.isFinite(v) && v >= 0);
      if (!copyValues.length) continue;

      const copyValue = Math.min(...copyValues);
      const immediate = remainingSlots > 0;
      const weight = immediate ? 1 : 0.5;
      const value = copyValue * weight;
      if (immediate) {
        remainingSlots--;
        slotsConsumed++;
        unknown.add('combat-summon-hero-power-conditional-on-trigger-order');
      } else {
        unknown.add('combat-summon-hero-power-delayed-until-board-space');
      }
      total += value;
      entries.push({
        sourceEntityId: p.entityId,
        sourceCardId: p.cardId,
        kind: p.rule.kind,
        targetEntityIds: tied.map(idOf),
        round: p.round,
        immediate,
        weight,
        fullValue: copyValue,
        value,
        scope: immediate ? 'open-slot-combat-copy-summon' : 'full-board-delayed-combat-copy-summon',
        actualGainConfirmed: false,
      });
    }
  }

  return { total, entries, slotsConsumed, unknown: [...unknown] };
}

module.exports = {
  RULES,
  definitionMatches,
  activePowers,
  projectSale,
  evaluateCombat,
};
