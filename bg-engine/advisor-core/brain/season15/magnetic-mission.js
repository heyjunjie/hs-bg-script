'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { currentMissionReward, missionProgress } = require('../../data/season15-mission-rewards');
const { active } = require('../../data/observed-values');
const { read } = require('../../data/current-effective-races');
const currentSolo = ctx => ctx.mode === 'solo' && (ctx.clientBuild ?? ctx.game?.clientBuild) === SEASON_15_BUILD;

function donorMultiplier(ctx, cardId, cardFor) {
  if (!currentSolo(ctx) || !/^BG34_Giant_677(?:_G)?$/.test(cardId)) return null;
  const fixed = seasonCardData(SEASON_15_BUILD).card(cardId), card = cardFor(cardId);
  return card?.dbfId === fixed.dbfId && card.text === fixed.text ? (cardId.endsWith('_G') ? 3 : 2) : null;
}

function inspect(ctx, host, donorCardId, cardFor, donor = null) {
  if (!currentSolo(ctx)
    || !/^BG37_170(?:_G)?$/.test(host.cardId) || !active(host)) return null;
  const current = missionProgress(host, ctx.playerId);
  if (current?.completed) return null;
  const season = seasonCardData(SEASON_15_BUILD);
  const races = donor ? read(donor, ctx, cardFor)?.races : season.card(donorCardId)?.races;
  if (!races) return undefined;
  if (!races.some(race => race === 'MECH' || race === 'ALL')) return null;
  const fixed = season.card(host.cardId), card = cardFor(host.cardId);
  if (!current?.remaining || current.remaining > fixed.scriptNums[0]
    || card?.dbfId !== fixed.dbfId || card.text !== fixed.text || require('../magnetic-merge').hostDamage(host) === null) return undefined;
  const reward = currentMissionReward(host.cardId, {}).effects[0];
  return { remainingBefore: current.remaining, multiplier: reward.multiplier };
}

function advance(host, remaining) {
  host.tags = { ...host.tags, TAG_SCRIPT_DATA_NUM_1: remaining, USE_ALTERNATE_CARD_TEXT: Number(remaining === 0) };
  host.scriptDataNum1 = remaining;
}

function verify(expected, before, after, repeats, donorAttack, donorHealth) {
  const mission = expected.mission;
  if (mission) {
    const old = before.magneticMission, next = after.magneticMission;
    const remaining = Math.max(0, mission.remainingBefore - repeats);
    if (old?.remaining !== mission.remainingBefore || old.completed || next?.cardId !== before.cardId
      || next.completed !== (remaining === 0) || remaining && next.remaining !== remaining) return false;
  }
  let attack = before.attack, health = before.health - before.damage;
  for (let i = 1; i <= repeats; i++) {
    const multiplier = (expected.donorMultiplier ?? 1) * (i === mission?.remainingBefore ? mission.multiplier : 1);
    attack = (attack + donorAttack) * multiplier;
    health = (health + donorHealth) * multiplier;
  }
  return after.attack >= attack && after.health - after.damage >= health;
}

module.exports = { inspect, advance, donorMultiplier, verify };
