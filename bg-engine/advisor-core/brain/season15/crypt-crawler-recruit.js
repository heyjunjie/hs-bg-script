'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const activity = require('../../data/current-activity');
const slots = require('../../data/current-script-slots');
const { missionProgress } = require('../../data/season15-mission-rewards');
const aura = require('../../data/undead-bonus-observe');
const IDS = new Set(['BG37_042', 'BG37_042_G']);
const COUNT = 'TAG_SCRIPT_DATA_NUM_1';
const id = row => row?.id ?? row?.entityId;

function binding(ctx, entity, cardFor) {
  if (ctx.mode !== 'solo' || (ctx.clientBuild ?? ctx.game?.clientBuild) !== SEASON_15_BUILD
    || !IDS.has(entity?.cardId) || !current.visible(entity, { types: ['MINION'], zones: ['PLAY'] })
    || entity.tags.CONTROLLER !== ctx.playerId || ['SILENCED', 'DORMANT'].some(key => activity.read(entity, key).value !== false)) return null;
  const fixed = seasonCardData(SEASON_15_BUILD).card(entity.cardId), card = cardFor(entity.cardId);
  const progress = missionProgress(entity, ctx.playerId);
  const [attack, cap] = [2, 3].map(index => slots.read(entity, index).value);
  if (card?.dbfId !== fixed.dbfId || card.text !== fixed.text || !progress
    || attack !== fixed.scriptNums[1] || cap !== fixed.scriptNums[2]) return null;
  const remaining = progress.completed ? 0 : progress.remaining;
  if (remaining === null || remaining > cap) return null;
  return { entityId: id(entity), cardId: entity.cardId, owner: ctx.playerId, remaining, attack };
}

function sources(ctx, victim, cardFor) {
  return ctx.board.filter(row => row !== victim && IDS.has(row.cardId)).map(row => binding(ctx, row, cardFor))
    .filter(source => source?.remaining > 0);
}

function capture(state, expected, cardFor) {
  const rows = expected.map(source => {
    const entity = state.entities.get(source.entityId);
    return entity && { entityId: id(entity), cardId: entity.cardId, owner: entity.tags.CONTROLLER, zone: entity.tags.ZONE,
      remaining: slots.read(entity, 1).value, write: entity.tagSources?.[COUNT] };
  });
  const bonus = aura.observe(state, cardFor), enchantment = bonus && state.entities.get(bonus.auraEntityId);
  const installation = enchantment && { creator: enchantment.tags.CREATOR,
    dbfId: enchantment.tags.CREATOR_DBID, zoneWrite: enchantment.tagSources?.ZONE };
  return { rows, bonus, bonusWrite: enchantment?.tagSources?.[COUNT], installation };
}

function receipt(expected, before, after, root) {
  const inAction = write => write?.channel === 'PowerTaskList' && write.line >= root.line
    && write.line <= root.completedAtSource.line;
  const records = expected.map((source, index) => {
    const a = before.rows[index], b = after.rows[index];
    const counterObserved = [a, b].every(row => row?.entityId === source.entityId && row.cardId === source.cardId
      && row.owner === source.owner && row.zone === 'PLAY') && a.remaining === source.remaining && b.remaining === source.remaining - 1
      && inAction(b.write);
    return { entityId: source.entityId, cardId: source.cardId, remainingBefore: source.remaining,
      ...(counterObserved ? { remainingAfter: b.remaining } : {}), counterObserved };
  });
  const completed = expected.filter((source, index) => source.remaining === 1 && records[index].counterObserved);
  const attack = completed.reduce((value, source) => value + source.attack, 0);
  const a = before.bonus, b = after.bonus;
  const origin = after.installation;
  const installed = !a && origin && inAction(origin.zoneWrite) && completed.some(source =>
    source.entityId === origin.creator && seasonCardData(SEASON_15_BUILD).card(source.cardId).dbfId === origin.dbfId);
  const baseline = a && a.auraEntityId === b?.auraEntityId ? a.attack : installed ? 0 : null;
  const rewardObserved = attack > 0 && baseline !== null && b?.attack - baseline === attack && inAction(after.bonusWrite);
  return { records, ...(rewardObserved ? { observedUndeadAttackGain: attack } : {}), rewardObserved, trainingLabel: false };
}

module.exports = { IDS, COUNT, binding, sources, capture, receipt };
