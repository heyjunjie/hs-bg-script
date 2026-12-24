'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const { read: slot } = require('../../data/current-script-slots');
const { present } = require('../../data/observed-values');
const bonus = require('../../data/current-bonus-keywords');

const { forms, marks, isMark } = require('../../data/graverobber-marks');
const id = entity => entity.id ?? entity.entityId;

function binding(ctx, source, target, cardFor) {
  const rule=forms.get(source.cardId), card=cardFor(source.cardId), fixed=seasonCardData(SEASON_15_BUILD).card(source.cardId);
  if (!rule || require('../../data/current-activity').read(target,'DORMANT').value!==false
    || card?.dbfId!==rule.creatorDbf || card.text!==fixed.text) return null;
  return { ...rule, portraitSources:require('../undead-sacrifice-models').plaguewalker.inspect(ctx,target,cardFor) };
}

function project(draft, expected, cards) {
  const model=expected.graverobber, actor=draft.board.find(unit=>id(unit)===expected.source.id);
  let body;
  const result=require('../sdk-end-turn').project(draft,actor,{ cards, projectedOrder:true,
    primaryRecruitDeath:{ targetId:expected.target.id, portraitSources:model.portraitSources,
      captureSummonCopy:donor=>{body=donor;} } });
  if (result.status!=='modeled') return result;
  const carrier=draft.board.find(unit=>id(unit)===expected.source.id&&unit.cardId===expected.source.cardId);
  if (carrier && body) carrier.enchantments=[...(carrier.enchantments??[]),{
    cardId:model.marker, attachedEntityId:id(carrier), originEntityId:id(carrier),
    projectionOnly:true, projectionAttachmentKey:`fading-image:${id(carrier)}:${expected.target.id}`,
    duration:'until-next-turn', durationStatus:'bound-card-rule', graverobberCopy:body,
  }];
  return result;
}

function markerProof(state, expected) {
  const source=expected.source.id,target=expected.target.id;
  return [...state.entities.values()].flatMap(entity=>{
    if (entity.cardId!==expected.graverobber.marker || entity.tags.ATTACHED!==source
      || entity.tags.CONTROLLER!==expected.source.owner || entity.tags.ZONE!=='PLAY'
      || entity.tags.CREATOR!==source || entity.tags.CREATOR_DBID!==expected.graverobber.creatorDbf) return [];
    const reference=slot(entity,1).value, template=state.entities.get(reference);
    if (reference!==target && !(template?.cardId===expected.target.cardId && template.tags.COPIED_FROM_ENTITY_ID===target
      && current.currentTag(template,'COPIED_FROM_ENTITY_ID'))) return [];
    return [{ id:entity.id, cardId:entity.cardId, reference, zone:entity.tags.ZONE,
      creator:entity.tags.CREATOR, first:entity.tagSources?.ATTACHED,
      transitions:structuredClone(entity.zoneTransitions??[]) }];
  });
}

function observedCopy(state, marker) {
  const rule=marks.get(marker.cardId);
  if (!rule || marker.tags.CREATOR_DBID!==rule.creatorDbf) return null;
  const template=state.entities.get(slot(marker,1).value);
  if (!template || template.tags.CONTROLLER!==marker.tags.CONTROLLER
    || !current.visible(template,{types:['MINION'],zones:['SETASIDE','GRAVEYARD']})
    || ['ATK','HEALTH'].some(key=>!current.currentTag(template,key)||!Number.isSafeInteger(template.tags[key]))) return null;
  const { ATK:attack, HEALTH:health }=template.tags;
  const knowledge=bonus.knowledge(template,SEASON_15_BUILD);
  if (health<=0 || bonus.keysForBuild(SEASON_15_BUILD).some(tag=>!knowledge[bonus.fieldForTag(tag,SEASON_15_BUILD)])) return null;
  const markLine=marker.tagSources?.TAG_SCRIPT_DATA_NUM_1?.line;
  const laterWrite=Object.entries(template.tagSources??{}).some(([tag,source])=>source?.line>markLine
    && (['ATK','HEALTH','DORMANT','SILENCED',...bonus.keysForBuild(SEASON_15_BUILD)].includes(tag)||/^TAG_SCRIPT_DATA_NUM_/.test(tag)));
  const hasUnresolvedAttachments=[...state.entities.values()].some(entity=>entity.tags.ATTACHED===template.id
    && entity.tags.CARDTYPE==='ENCHANTMENT' && entity.tags.ZONE==='PLAY');
  if (laterWrite || hasUnresolvedAttachments) return null;
  return { cardId:template.cardId, attack, maxAttack:attack, health, maxHealth:health, enchantments:[], pendingAttackBuffs:[],
    silenced:present(template.tags.SILENCED), dormant:present(template.tags.DORMANT),
    ...Object.fromEntries(bonus.entriesForBuild(SEASON_15_BUILD).map(([field,tag])=>[field,present(template.tags[tag])])),
    ...Object.fromEntries(Array.from({length:6},(_,i)=>['scriptDataNum'+(i+1),slot(template,i+1).value])) };
}

module.exports={marks,isMark,binding,project,markerProof,observedCopy};
