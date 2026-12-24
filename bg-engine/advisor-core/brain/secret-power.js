'use strict';

// The Great Akazamzarak's power offers one of these Battlegrounds secrets.
// Only score exact, installed card IDs. Other discoveries keep their existing
// policy, and an unknown secret never inherits a generic combat estimate.
const { POWER_ID, SPLITTING_IMAGE, ICE_BLOCK, COMPETITIVE_SPIRIT, EFFIGY, EFFIGY_POOL_UNBOUND,
  REDEMPTION_IDS, ATTACK_MINION_SECRETS, MINION_RESULT_SECRETS, SECRET_SCORES, COMBAT_IDS } = require('../data/secret-constants');

function isSecretChoice(choices) {
  return Array.isArray(choices) && choices.length > 0
    && choices.every(entity => entity && Object.hasOwn(SECRET_SCORES, entity.cardId));
}

function rankSecretChoice(choices, ctx, activeSecrets = [], { state, cards, deadline } = {}) {
  if (!isSecretChoice(choices)) return null;
  const active = new Set(activeSecrets);
  const board = ctx.board || [];
  const boardFull = board.length >= 7;
  const strongest = board.reduce((max, entity) => Math.max(max,
    Number(entity.tags?.ATK) || 0, Number(entity.tags?.HEALTH) || 0), 0);
  const life = typeof ctx.health === 'number' ? ctx.health : null;
  const candidates = choices.map((entity, index) => {
    const id = entity.cardId;
    let score = SECRET_SCORES[id];
    if (id === ICE_BLOCK && life !== null && Number.isFinite(life)) {
      score += life <= 10 ? 1.0 : life <= 20 ? 0.55 : 0;
    }
    if (id === 'TB_Bacon_Secrets_13') score += Math.min(0.42, board.length * 0.06);
    if (['TB_Bacon_Secrets_04', 'TB_Bacon_Secrets_15b'].includes(id)) {
      score += Math.min(0.4, strongest * 0.015);
    }
    if (boardFull && ['TB_Bacon_Secrets_01', 'TB_Bacon_Secrets_01b',
      'TB_Bacon_Secrets_02', EFFIGY, 'TB_Bacon_Secrets_15',
      'TB_Bacon_Secrets_15b'].includes(id)) score -= 0.25;
    if (active.has(id)) score -= 1.0;
    return {index, cardId:id, score, active:active.has(id)};
  }).sort((a,b) => b.score-a.score || a.index-b.index);
  if (state && cards && candidates.every(row => COMBAT_IDS.has(row.cardId) && !row.active)) {
    const scorer = require('./combat-scorer').makeCombatScorer({ state, cards, simulations: 16,
      maxOpponents: 1, maxAgeTurns: 2, nextOpponentOnly: true, recruitContext: ctx });
    if (scorer) {
      const project = require('./planning-state').projectCombatState;
      const initial = { ...ctx, stateRevision: state.parser?.options?.seq };
      const ranked = [];
      for (const row of candidates) {
        const choice = choices[row.index];
        const combatSecrets = [...(ctx.combatSecrets || []), { entityId: choice.id ?? choice.entityId, cardId: row.cardId }];
        const comparison = scorer.scoreDetail(board, deadline, project({ ...initial, combatSecrets }, initial));
        if (!comparison || !Number.isFinite(comparison.value)) break;
        ranked.push({ ...row, score: comparison.value, heuristicScore: row.score, combat: comparison.scenarios });
      }
      if (ranked.length === candidates.length) {
        ranked.sort((a,b) => b.score-a.score || b.heuristicScore-a.heuristicScore || a.index-b.index);
        return { index: ranked[0].index, reason: '按已观察的下个对手比较可选奥秘',
          candidates: ranked, model: 'pinned-SDK-current-secret-combat' };
      }
    }
  }
  const best = candidates[0];
  return {index:best.index, reason:`奥秘战斗收益 ${best.score.toFixed(2)}（当前血量、场面与已有奥秘）`,
    candidates};
}

function observePlacement(state, choice, selectedId, cardId, powerDbfId) {
  if (!isSecretChoice([{ cardId }])) return null;
  const owner = choice.playerId, preview = state.entities.get(selectedId);
  const current = require('../data/current-visible-state');
  const placed = e => e?.cardId === cardId && e.tags.CONTROLLER === owner && e.tags.SECRET === 1
    && current.visible(e, {types: ['SPELL', 'BATTLEGROUND_SPELL'], zones: ['SECRET']});
  // The menu preview can stay in SETASIDE while the power creates a new card
  // to install. Match the same source frame as the selected preview.
  const powerFrame = f => f.type === 'POWER' && f.entityId === choice.sourceEntityId
    && f.cardId === POWER_ID && f.owner === owner && Number.isSafeInteger(f.frameId);
  const origin = preview?.zoneTransitions?.find(z => z.initial && z.cardId === cardId && z.to === 'SETASIDE'
    && z.channel === 'PowerTaskList' && z.causes?.some(powerFrame));
  if (!origin) return null;
  const frameId = origin.causes.find(powerFrame).frameId;
  const arrivals = [];
  for (const e of state.entities.values()) {
    if (!placed(e) || e.id !== selectedId && (choice.entityIds.includes(e.id)
      || e.tags.CREATOR !== choice.sourceEntityId || e.tags.CREATOR_DBID !== powerDbfId)) continue;
    const arrival = e.zoneTransitions?.find(z => z.cardId === cardId && z.from === 'SETASIDE' && z.to === 'SECRET'
      && z.channel === 'PowerTaskList' && z.line > origin.line && z.causes?.some(f => powerFrame(f) && f.frameId === frameId));
    if (arrival) arrivals.push({ entityId: e.id, arrivalLine: arrival.line, sourceFrameId: frameId });
  }
  return arrivals.length === 1 ? arrivals[0] : null;
}

function minionResult(state, frame) {
  const { currentTag, visible } = require('../data/current-visible-state');
  return frame.secretMinions.flatMap(row => {
    const body = state.entities.get(row.entityId);
    if (body?.cardId !== row.cardId || body.tags.CONTROLLER !== frame.owner || !visible(body, {zones: ['PLAY']})) return [];
    const { ATK, HEALTH, DAMAGE = 0 } = body.tags;
    const stats = [ATK, HEALTH, DAMAGE].every(Number.isSafeInteger)
      && ['ATK', 'HEALTH', 'DAMAGE'].every(tag => currentTag(body, tag));
    const original = state.entities.get(body.tags.CREATOR);
    const death = REDEMPTION_IDS.has(frame.cardId) && original?.cardId === body.cardId && original.tags.CONTROLLER === frame.owner
      && original.zoneTransitions?.findLast(z => z.cardId === body.cardId && z.channel === 'PowerTaskList'
        && z.from === 'PLAY' && z.to === 'GRAVEYARD' && z.line < frame.line
        && z.causes?.some(f => f.type === 'DEATHS'));
    return [{...row, ...(stats ? { attack: ATK, maxHealth: HEALTH, health: Math.max(0, HEALTH - DAMAGE) } : {}),
      ...(death ? { revivedFromEntityId: original.id, deathLine: death.line } : {}),
      ...(currentTag(body, 'POISONOUS') ? { poisonous: body.tags.POISONOUS === 1 } : {}),
      ...(currentTag(body, 'REBORN') ? { reborn: body.tags.REBORN === 1 } : {})}];
  });
}

module.exports = { POWER_ID, SPLITTING_IMAGE, ICE_BLOCK, COMPETITIVE_SPIRIT, EFFIGY, EFFIGY_POOL_UNBOUND,
  REDEMPTION_IDS, ATTACK_MINION_SECRETS, MINION_RESULT_SECRETS, COMBAT_IDS, isSecretChoice, rankSecretChoice, observePlacement, minionResult };
