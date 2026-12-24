'use strict';

const { SEASON_15_BUILD } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const slots = require('../../data/current-script-slots');
const bonus = require('../../data/current-bonus-keywords');
const runtime = require('../../data/runtime-stamp');
const equal = require('node:util').isDeepStrictEqual;
const id = row => row.id??row.entityId;
const whole = value => Number.isSafeInteger(value)&&value>=0;
const TUMOR = 'BG37_Giant_525';
const PRIEST = 'BG37_Giant_529';
const kinds = { [TUMOR]:'tumor', [PRIEST]:'voidpriest' };
const kindFor = cardId => kinds[cardId?.replace(/_G$/,'')];
const tags = bonus.keysForBuild(SEASON_15_BUILD);
const copyTags = bonus.entriesForBuild(SEASON_15_BUILD).map(([,tag])=>tag);
const field = tag => bonus.fieldForTag(tag,SEASON_15_BUILD);

function inspect(ctx, source, definition) {
  const kind = kindFor(source.cardId);
  if (!kind || ctx.mode!=='solo' || (ctx.clientBuild??ctx.game?.clientBuild)!==SEASON_15_BUILD
    || !current.visible(source,{types:['MINION'],zones:['PLAY']}) || source.tags.CONTROLLER!==ctx.playerId
    || ['SILENCED','DORMANT'].some(key=>require('../../data/current-activity').read(source,key).value!==false)) return null;
  const base = source.cardId.replace(/_G$/,'');
  const result = {family:`sdk-timewarped-${kind}-discard`,base,entityId:id(source),cardId:source.cardId,
    owner:ctx.playerId,dbfId:definition.dbfId};
  if (kind==='tumor') return result;
  const max = definition.scriptNums[1], remaining = slots.read(source,1).value, observedMax=slots.read(source,2).value;
  return whole(remaining)&&remaining<=max&&(observedMax===null||observedMax===max) ? {...result,remaining,max} : null;
}

function victimBody(victim, source, cards) {
  const t = victim.tags, type=t.CARDTYPE, defined=cards.getCard(victim.cardId,false);
  if (!defined || !current.visible(victim,{types:['MINION','SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})
    ||t.CONTROLLER!==source.owner) return null;
  const minion=type==='MINION';
  const body={entityId:id(victim),cardId:victim.cardId,enchantments:[],pendingAttackBuffs:[],premium:t.PREMIUM===1};
  if (minion) {
    const observed=bonus.knowledge(victim,SEASON_15_BUILD), inherited=source.base===PRIEST?copyTags:tags;
    if (![t.ATK,t.HEALTH].every(whole) || !t.HEALTH || !['ATK','HEALTH'].every(key=>current.currentTag(victim,key))
      || !inherited.every(tag=>observed[field(tag)])) return null;
    Object.assign(body,{attack:t.ATK,maxAttack:t.ATK,health:t.HEALTH,maxHealth:t.HEALTH},
      Object.fromEntries(inherited.map(tag=>[field(tag),t[tag]>0])));
  }
  if (source.base===PRIEST) {
    // Attached effects can carry their own live identities, charges and timing.
    // The plain body can go through the original copy callback exactly.
    if (victim.enchantments?.length) return null;
    for (let n=1;n<=6;n++) {
      const value=slots.read(victim,n).value;
      if (value!==null)body[`scriptDataNum${n}`]=value;
      else if (defined.scriptNums?.[n-1]!=null)return null;
    }
  }
  return body;
}

function outcome(source, body, copyCount) {
  if (source.base===PRIEST) return {kind:'discard-voidpriest-copy',source,discardedEntityId:body.entityId,
    cardId:body.cardId,copyCount,attack:body.attack??null,health:body.health??null,
    keywords:copyTags.filter(tag=>body[field(tag)]),slots:Object.fromEntries(Array.from({length:6},(_,i)=>i+1)
      .filter(n=>body[`scriptDataNum${n}`]!=null).map(n=>[`TAG_SCRIPT_DATA_NUM_${n}`,body[`scriptDataNum${n}`]]))};
  return {kind:'discard-tumor-inheritance',source,discardedEntityId:body.entityId,cardId:body.cardId,
    keywords:tags.filter(tag=>body[field(tag)])};
}

function capture(state, expected) {
  const copies = expected.filter(result=>result.kind==='discard-voidpriest-copy');
  const cardIds=new Set(copies.map(result=>result.cardId)), victims=new Set(expected.map(result=>result.discardedEntityId));
  const owner=state.humanPlayer()?.playerId;
  const ledger=state.parser.lifeResourceLedger(),rows=[...state.entities.values()];
  return {context:runtime.observedStamp(state),line:state.parser.lineNumber,streamId:ledger.streamId,epoch:ledger.epoch,
    existing:rows.map(id),victims:structuredClone(rows.filter(row=>victims.has(id(row))&&row.tags.CONTROLLER===owner)),
    hand:structuredClone(rows.filter(row=>row.tags.CONTROLLER===owner
      &&row.tags.ZONE==='HAND'&&cardIds.has(row.cardId)))};
}

function verify(rows, action, before, after) {
  const p=before.timewarpedDiscardProof,q=after?.timewarpedDiscardProof,used=new Set(),receipts=[];
  if (!p?.context || !q || !equal(p.context,q.context) || p.streamId!==q.streamId || p.epoch!==q.epoch) return false;
  for (const expected of rows) {
    const {source,kind}=expected;
    const actor=frame=>frame.entityId===action.entityId&&frame.cardId===action.cardId&&frame.owner===source.owner;
    const victim=q.victims.find(row=>id(row)===expected.discardedEntityId);
    if (!p.victims.some(row=>id(row)===expected.discardedEntityId&&row.cardId===expected.cardId&&row.tags.ZONE==='HAND')
      || !victim?.zoneTransitions?.some(zone=>zone.cardId===expected.cardId&&zone.from==='HAND'
      &&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(zone.to)&&zone.channel==='PowerTaskList'
      &&zone.line>p.line&&zone.line<=q.line&&zone.causes?.some(actor))) return false;
    if (kind==='discard-tumor-inheritance') {
      const recipient=after.resourceGrowthRows?.find(row=>row.id===source.entityId&&row.cardId===source.cardId);
      if (!recipient || !expected.keywords.every(tag=>recipient[field(tag)]===true)) return false;
      continue;
    }
    const delivered=q.hand.filter(card=>card.cardId===expected.cardId&&!p.existing.includes(id(card))&&!used.has(id(card))
      &&card.tags.CREATOR===source.entityId&&card.tags.CREATOR_DBID===source.dbfId
      &&current.visible(card,{zones:['HAND']})&&['CREATOR','CREATOR_DBID'].every(key=>current.currentTag(card,key))
      &&card.zoneTransitions?.some(zone=>zone.to==='HAND'&&zone.channel==='PowerTaskList'&&zone.line>p.line&&zone.line<=q.line
        &&zone.causes?.some(frame=>frame.type==='TRIGGER'&&frame.entityId===source.entityId&&frame.cardId===source.cardId
          && frame.owner===source.owner)
        &&zone.causes.some(actor))
      &&(card.tags.COPIED_FROM_ENTITY_ID==null||card.tags.COPIED_FROM_ENTITY_ID===expected.discardedEntityId)
      &&(expected.attack===null ||card.tags.ATK===expected.attack&&card.tags.HEALTH===expected.health)
      &&expected.keywords.every(tag=>card.tags[tag]>0)
      &&Object.entries(expected.slots).every(([key,value])=>card.tags[key]===value));
    if (delivered.length!==expected.copyCount)return false;
    for (const card of delivered) {
      used.add(id(card));
      receipts.push({sourceEntityId:source.entityId,discardedEntityId:expected.discardedEntityId,entityId:id(card),cardId:card.cardId});
    }
  }
  if (rows.some(row=>row.kind==='discard-voidpriest-copy'))action.timewarpedDiscardReceipt={status:'confirmed',arrivals:receipts};
  return true;
}

function textMatches(text, template, scriptData) {
  return template.split('@').some(variant=>variant===text||variant.replace(/\{(\d+)\}/g,
    (_,index)=>String(scriptData?.[`TAG_SCRIPT_DATA_NUM_${Number(index)+1}`]))===text);
}

module.exports = { TUMOR, PRIEST, kindFor, inspect, victimBody, outcome, capture, verify, textMatches };
