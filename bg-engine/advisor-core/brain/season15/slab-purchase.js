'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const { SEASON_15_BUILD } = require('../../data/season-card-data');
const { currentTag, newAttachmentInFrame } = require('../../data/current-visible-state');
const { read } = require('../../data/current-script-slots');

const forms = /^BG34_950(?:_G)?$/;
const markId = 'BG34_950pe';
const used = (node, id) => node.flags?.consumedSlabMarks?.includes(id);
const isSolo = state => state.parser?.clientBuild===SEASON_15_BUILD && state.parser?.gameType==='GT_BATTLEGROUNDS';

function recordActivation(frame, entity, game) {
  if (frame.type!=='POWER' || frame.channel!=='PowerTaskList' || frame.targetId
    || !forms.test(frame.cardId || '') || entity.tags.ZONE!=='PLAY'
    || entity.tags.CARDTYPE!=='MINION' || game?.tags.STEP!=='MAIN_ACTION'
    || !Number.isSafeInteger(game.tags.TURN)) return;
  const attackBuff=read(entity,1).value, healthBuff=read(entity,2).value;
  if (attackBuff===null || healthBuff===null) return;
  frame.slabPurchase={ turn:game.tags.TURN, attackBuff, healthBuff };
}

function active(state) {
  if (!isSolo(state) || state.phase!=='recruit') return [];
  const ledger=state.parser.lifeResourceLedger(), player=state.humanPlayer();
  if (!player || ledger.lost) return [];
  const result=[];
  for (const mark of state.entities.values()) {
    if (mark.cardId!==markId || mark.tags.ZONE!=='PLAY' || mark.tags.CARDTYPE!=='ENCHANTMENT'
      || mark.tags.ATTACHED!==player.entityId || mark.tags.CONTROLLER!==player.playerId
      || !['ATTACHED','CREATOR','CONTROLLER','ZONE'].every(tag=>currentTag(mark,tag))) continue;
    const creator=mark.tags.CREATOR, first=mark.tagSources.ATTACHED, transitions=mark.zoneTransitions || [];
    const frame=ledger.identityFrames.findLast(candidate=>candidate.completed && candidate.slabPurchase?.turn===state.turn
      && candidate.entityId===creator && candidate.owner===player.playerId
      && newAttachmentInFrame({ zone:'PLAY', id:mark.id, creator,first,transitions },candidate,[]));
    if (!frame) continue;
    const { turn,attackBuff,healthBuff }=frame.slabPurchase;
    result.push({ id:mark.id, cardId:frame.cardId, controller:player.playerId, attackBuff, healthBuff, remaining:1,
      multiplier:frame.cardId.endsWith('_G')?3:2, slab:{ turn, casterEntityId:creator, stream:ledger.streamId, epoch:ledger.epoch } });
  }
  return result;
}

function available(node, marks=[]) {
  return marks.filter(mark=>mark.slab.turn===node.turn && !used(node,mark.id));
}

function capture(state, action) {
  const selected=action.purchaseGrowthExpected?.sources??[action.purchaseGrowthExpected?.source];
  const mark=selected.find(row=>row?.slab);
  if (!mark || !isSolo(state)) return null;
  const ledger=state.parser.lifeResourceLedger(), entity=state.entities.get(mark.id);
  return { turn:state.turn, line:state.parser.lineNumber, stream:ledger.streamId, epoch:ledger.epoch,
    installed:active(state).find(row=>row.id===mark.id),
    consumed:entity?.cardId===markId && ['GRAVEYARD','REMOVEDFROMGAME','SETASIDE'].includes(entity.tags.ZONE)
      ? entity.zoneTransitions?.findLast(row=>row.channel==='PowerTaskList' && row.from==='PLAY'
        && row.to===entity.tags.ZONE && row.cardId===markId) : null,
    buys:ledger.actions.filter(row=>row.completed && row.channel==='PowerTaskList' && row.type==='PLAY'
      && row.cardId==='TB_BaconShop_DragBuy' && row.entityId===action.buyerId && row.targetId===action.entityId),
  };
}

function consumed(mark, before, after) {
  const p=before.slabPurchaseProof,q=after.slabPurchaseProof,d=q?.consumed;
  return equal(p?.installed,mark) && p.turn===mark.slab.turn && q?.turn===p.turn
    && q.stream===p.stream && q.epoch===p.epoch && d?.line>p.line
    && q.buys.some(buy=>buy.owner===mark.controller && buy.line>p.line && buy.completedAtSource.line<=q.line
      && d.line>=buy.line && d.line<=buy.completedAtSource.line && d.causes.some(cause=>cause.frameId===buy.frameId));
}

module.exports={recordActivation,active,available,used,capture,consumed,build:SEASON_15_BUILD};