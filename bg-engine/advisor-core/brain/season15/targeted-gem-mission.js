'use strict';

const catalog = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const slots = require('../../data/current-script-slots');
const activity = require('../../data/current-activity');
const IDS = new Set(['BG37_037','BG37_037_G']);
const RULE = 'targeted-gem-mission';
const id = entity => entity?.id ?? entity?.entityId;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const qualityKnown = quality => [quality?.attack,quality?.health].every(value => integer(value) && value >= 1);

function definitionMatches(cardId,cardFor) {
  const fact = IDS.has(cardId) && catalog.seasonCardData(260747).catalog.records[cardId];
  const card = fact && cardFor(cardId);
  return !!fact && card?.id === cardId && card.dbfId === fact.identity.dbfId
    && card.type === 'Minion' && card.set === 'Battlegrounds'
    && card.text === (fact.printed.templateText ?? fact.printed.text);
}

function capture(entity) {
  if (!current.currentTag(entity,'BACON_MISSION') || entity.tags.BACON_MISSION !== 1) return null;
  const [remaining,quota,attack,health] = [1,2,3,4].map(index => slots.read(entity,index).value);
  if (![remaining,quota,attack,health].every(integer) || remaining > quota) return null;
  const alternate = 'USE_ALTERNATE_CARD_TEXT';
  const hasAlternate = Object.hasOwn(entity.tags,alternate);
  if (hasAlternate && (!current.currentTag(entity,alternate) || ![0,1].includes(entity.tags[alternate]))) return null;
  const completed = hasAlternate && entity.tags[alternate] === 1;
  return completed || remaining > 0 ? {remaining:completed ? 0 : remaining,quota,attack,health} : null;
}

function inspect(ctx,entity,cardFor,stamp) {
  if ((ctx.clientBuild ?? ctx.game?.clientBuild) !== 260747 || ctx.mode !== 'solo'
    || !stamp || !definitionMatches(entity.cardId,cardFor) || entity.tags.CONTROLLER !== stamp.playerId
    || !current.visible(entity,{types:['MINION'],zones:['PLAY']})
    || ['SILENCED','DORMANT'].some(tag=>activity.read(entity,tag).value !== false)) return null;
  const mission = capture(entity);
  if (!mission) return null;
  return {family:'native-recruit-cast',rule:RULE,entityId:id(entity),cardId:entity.cardId,owner:stamp.playerId,
    remainingBefore:mission.remaining,parameters:{quota:mission.quota,attack:mission.attack,health:mission.health},
    ...(qualityKnown(ctx.bloodGemStats)?{qualityBefore:ctx.bloodGemStats}:{})};
}

function verify(source,before,after,owner) {
  if (!IDS.has(source.cardId) || source.owner !== owner) return false;
  return [before,after].every((row,index)=>row?.id===source.entityId && row.cardId===source.cardId
    && row.controller===owner && row.zone==='PLAY' && row.cardType==='MINION' && !row.silenced && !row.dormant
    && row.targetedGemMission?.remaining===(index?source.remainingAfter:source.remainingBefore)
    && ['quota','attack','health'].every(key=>row.targetedGemMission[key]===source.parameters[key]));
}

module.exports = {IDS,RULE,definitionMatches,capture,inspect,qualityKnown,verify};
