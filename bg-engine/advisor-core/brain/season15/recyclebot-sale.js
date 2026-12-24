'use strict';

const { SEASON_15_BUILD } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const bonus = require('../../data/current-bonus-keywords');

const { satelliteCardId, recyclebotProfiles: profiles } = require('../../data/gem-sale-profiles');
const bonusTags = bonus.keysForBuild(SEASON_15_BUILD);
const whole = value => Number.isSafeInteger(value) && value >= 0;

function inheritedBody(entity) {
  const { ATK:attack, HEALTH:health } = entity.tags;
  const observed = bonus.knowledge(entity,SEASON_15_BUILD);
  if (![attack,health].every(whole) || !health || !['ATK','HEALTH'].every(key=>current.currentTag(entity,key))
    || !bonusTags.every(tag=>observed[bonus.fieldForTag(tag,SEASON_15_BUILD)])) return null;
  return { attack, health, keywords:bonusTags.filter(tag=>entity.tags[tag]>0) };
}

function nativeSatellite(body) {
  return { cardId:satelliteCardId, attack:body.attack, maxAttack:body.attack, health:body.health, maxHealth:body.health,
    enchantments:[], pendingAttackBuffs:[], silenced:false, dormant:false,
    ...Object.fromEntries(bonusTags.map(tag=>[bonus.fieldForTag(tag,SEASON_15_BUILD),body.keywords.includes(tag)])) };
}

function matchesArrival(entity, body) {
  if (entity?.cardId!==satelliteCardId || entity.tags.MAGNETIC!==1 || !current.currentTag(entity,'MAGNETIC')) return false;
  const arrived = inheritedBody(entity);
  return arrived && arrived.attack===body.attack && arrived.health===body.health
    && arrived.keywords.length===body.keywords.length && arrived.keywords.every(tag=>body.keywords.includes(tag));
}

module.exports = { profiles, inheritedBody, nativeSatellite, matchesArrival };
