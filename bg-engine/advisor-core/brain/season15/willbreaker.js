'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const payout = require('../../data/activation-arrival-capture');
const IDS = new Set(['BG37_Giant_522','BG37_Giant_522_G']);
const KIND = 'linked-tavern-spell-supply';
const MARK = 'BG36_307e';
const id = row => row.id??row.entityId;

function rule(cardId, cardFor) {
  if (!IDS.has(cardId)) return null;
  const fixed=seasonCardData(SEASON_15_BUILD).card(cardId), card=cardFor(cardId);
  if (card?.dbfId!==fixed.dbfId || card.text!==fixed.text || card.type!=='Minion') return null;
  return {dbfId:fixed.dbfId,requested:fixed.scriptNums[1],usableCount:cardId.endsWith('_G')?2:1};
}

function quote(ctx, expected, cardFor) {
  const binding=rule(expected.source.cardId,cardFor), maximum=ctx.handMax;
  if (!binding || expected.parameters.amount!==binding.requested || !Number.isSafeInteger(maximum)
    || maximum<=ctx.hand.length) return null;
  const arrivals=Math.min(maximum-ctx.hand.length,binding.requested);
  return {...binding,arrivals,handMax:maximum,handBefore:ctx.hand.map(payout.handRow)};
}

function isMarked(row, card, frame, source) {
  return row.cardId===MARK && row.tags.ATTACHED===id(card) && row.tags.CONTROLLER===source.owner
    &&row.tags.CREATOR===source.id&&row.tags.CREATOR_DBID===source.dbfId
    &&['ATTACHED','CONTROLLER','CREATOR','CREATOR_DBID'].every(key=>current.currentTag(row,key))
    &&row.tagSnapshot?.channel==='PowerTaskList'&&row.tagSnapshot.complete===true
    &&row.zoneTransitions?.some(move=>move.cardId===MARK&&move.to==='PLAY'&&move.channel==='PowerTaskList'
      &&move.causes?.some(cause=>cause.frameId===frame.frameId));
}

function capture(state, action) {
  const inventory=payout.captureArrivalInventory(state);
  return {...inventory,payment:payout.capturePaidUse(state,action),
    marks:structuredClone([...state.entities.values()].filter(row=>row.cardId===MARK))};
}

function verify(expected, a, b, root, before, after) {
  const binding=expected.linkedSupply, p=a.linkedSupply, q=b.linkedSupply, old=new Set(binding.handBefore.map(id));
  if (after.gold!==before.gold-expected.cost || p.handMax!==binding.handMax || q.handMax!==binding.handMax
    || p.hand.length!==old.size || p.hand.some(row=>!old.has(id(row)))
    || q.hand.length!==old.size+binding.arrivals || q.hand.filter(row=>old.has(id(row))).length!==old.size) return null;
  const spent=q.payment.payments.filter(event=>event.entityId===p.payment.playerEntityId&&event.owner===expected.source.owner
    &&event.channel==='PowerTaskList'&&event.line>=root.line&&event.line<=root.completedAtSource.line
    &&event.causes.some(cause=>cause.frameId===root.frameId));
  if (spent.some(event=>![event.prev,event.value].every(Number.isSafeInteger))
    ||spent.reduce((sum,event)=>sum+event.value-event.prev,0)!==expected.cost) return null;
  const source={...expected.source,dbfId:binding.dbfId};
  const arrivals=q.hand.filter(row=>!old.has(id(row)));
  if (arrivals.some(row=>p.existingIds.includes(id(row))||row.tags.CARDTYPE!=='BATTLEGROUND_SPELL'
    ||row.tags.CREATOR!==source.id||row.tags.CREATOR_DBID!==source.dbfId
    ||!current.visible(row,{types:['BATTLEGROUND_SPELL'],zones:['HAND']})
    ||!row.zoneTransitions?.some(move=>move.cardId===row.cardId&&move.to==='HAND'&&move.channel==='PowerTaskList'
       &&move.line>=root.line&&move.line<=root.completedAtSource.line&&move.causes?.some(cause=>cause.frameId===root.frameId))
    ||!q.marks.some(mark=>isMarked(mark,row,root,source)))) return null;
  return {requested:binding.requested,goldPaid:expected.cost,arrivals:arrivals.map(row=>({entityId:id(row),cardId:row.cardId})),
    observedUses:0,usableCount:binding.usableCount,actualGainConfirmed:true};
}

module.exports = { IDS, KIND, rule, quote, isMarked, capture, verify };
