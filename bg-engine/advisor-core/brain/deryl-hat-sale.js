'use strict';
const _modUtil = require('node:util');
// The current attached hat's counters give its retained stat total. Allocation
// is unobserved: enumerate a superset of whole-hat and per-hat allocations,
// with no invented probabilities. Only the existing transition/search consumes
// these states, and only the first action can become a real input.
const HAT='TB_BaconShop_HP_042e',integer=n=>Number.isSafeInteger(n)&&n>=0;
const id=e=>e?.id??e?.entityId;
function inspect(node,sourceId,cards){
 const power=require('./deryl-entry-growth').powerIn(node,cid=>cards?.getCard?.(cid,false));
 if(!power)return null;
 const source=node.board?.find(e=>id(e)===sourceId),t=source?.tags;
 if(!source||t?.ZONE!=='PLAY'||t.CONTROLLER!==node.playerId||t.CARDTYPE!=='MINION')return null;
 const hats=(source.enchantments||[]).filter(e=>e.cardId===HAT),projected=node.flags?.derylProjectedHats?.[sourceId];
 if(!hats.length&&!projected)return null;
 const boundary=reason=>({status:'observation_boundary',reason});
 if(power.status!=='known'||cards?.cardsSource?.immutable!==true||!/^[a-f0-9]{64}$/i.test(cards.cardsSource.sha256||'')
  ||node.cardsHash!=null&&node.cardsHash!==cards.cardsSource.sha256)return boundary('DERYL_HAT_RULE_BINDING_UNVERIFIED');
 const rule=cards.getCard(HAT,false),activity=require('../data/current-activity');
 if(rule?.id!==HAT||rule.dbfId!==59861||rule.type!=='Enchantment'||rule.text!=='+{0}/+{1}。'
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||![t.ATK,t.HEALTH].every(integer)||!t.HEALTH)return boundary('DERYL_HAT_SOURCE_UNVERIFIED');
 let amount=0;const observed=[];
 for(const hat of hats){const raw=hat.sourceTags||{};
  const observedEntity={id:hat.entityId,cardId:hat.cardId,tags:raw,tagSnapshot:hat.tagSnapshot,tagSources:hat.tagSources,memoryScriptSlots:hat.memoryScriptSlots,live:hat.live};
  if(!Number.isSafeInteger(hat.entityId)||hat.entityId<=0||hat.attachedEntityId!==sourceId
   ||raw.ATTACHED!==sourceId||raw.CONTROLLER!==node.playerId||raw.ZONE!=='PLAY'||raw.CARDTYPE!=='ENCHANTMENT'
   ||raw.CREATOR!==power.entityId||raw.CREATOR_DBID!==power.dbfId
   ||!integer(raw.TAG_SCRIPT_DATA_NUM_1)||raw.TAG_SCRIPT_DATA_NUM_1<=0||raw.TAG_SCRIPT_DATA_NUM_1!==raw.TAG_SCRIPT_DATA_NUM_2
   ||hat.tagScriptDataNum1!=null&&hat.tagScriptDataNum1!==raw.TAG_SCRIPT_DATA_NUM_1
   ||hat.tagScriptDataNum2!=null&&hat.tagScriptDataNum2!==raw.TAG_SCRIPT_DATA_NUM_2
   ||['CONTROLLER','ZONE','CARDTYPE','ATTACHED','CREATOR','CREATOR_DBID','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].some(k=>!require('../data/current-visible-state').currentTag(observedEntity,k)))return boundary('DERYL_HAT_ATTACHMENT_UNVERIFIED');
  amount+=raw.TAG_SCRIPT_DATA_NUM_1;observed.push({entityId:hat.entityId,amount:raw.TAG_SCRIPT_DATA_NUM_1});
 }
 if(projected){if(projected.cardId!==source.cardId||projected.playerId!==node.playerId||projected.powerEntityId!==power.entityId
  ||projected.cardsHash!==cards.cardsSource.sha256||!integer(projected.amount))return boundary('DERYL_PROJECTED_HAT_BINDING_UNVERIFIED');amount+=projected.amount;}
 const recipients=node.board.filter(e=>id(e)!==sourceId);
 if(!integer(amount)||amount<=0||new Set(observed.map(h=>h.entityId)).size!==hats.length
  ||recipients.some(e=>e.tags?.CONTROLLER!==node.playerId||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION'
   ||activity.read(e,'DORMANT').value!==false||![e.tags.ATK,e.tags.HEALTH].every(integer)))return boundary('DERYL_HAT_RECIPIENTS_UNVERIFIED');
 return {status:'known',scope:'current-owned-hat-sale',sourceEntityId:sourceId,sourceCardId:source.cardId,
  playerId:node.playerId,cardsHash:cards.cardsSource.sha256,goldBefore:node.gold,sourceAttack:t.ATK,sourceHealth:t.HEALTH,
  power:{entityId:power.entityId,cardId:power.cardId,dbfId:power.dbfId},
  amount,observed,projectedAmount:projected?.amount??0,recipientIds:recipients.map(id),
  actualRecipientKnown:recipients.length===1,allocationRule:'admissible-superset-not-probabilistic'};
}
function addProjected(draft,entity,amount,power,cardsHash){
 const map={...(draft.flags?.derylProjectedHats||{})},old=map[id(entity)];
 map[id(entity)]={cardId:entity.cardId,playerId:entity.tags.CONTROLLER,powerEntityId:power.entityId,cardsHash,
  amount:(old?.amount||0)+amount};draft.flags={...draft.flags,derylProjectedHats:map};
}
function project(node,draft,candidate,cards,{limit=64}={}){
 if(candidate.action?.kind!=='sell')return null;
 const expected=inspect(node,candidate.action.entityId,cards);if(!expected)return null;
 if(expected.status!=='known')return expected;
 const recipients=draft.board;
 if(recipients.length!==expected.recipientIds.length||recipients.some((e,i)=>id(e)!==expected.recipientIds[i]))
  return {status:'observation_boundary',reason:'DERYL_HAT_RETAINED_ROSTER_CHANGED'};
 if(!recipients.length)return {status:'known',expected};
 // Count before constructing states. A capped/unfinished enumeration grants
 // no lower-bound bonus and no closed replacement authority.
 let count=1;for(let i=1;i<recipients.length;i++){count=count*(expected.amount+i)/i;if(count>limit)break;}
 if(!Number.isSafeInteger(Math.round(count))||count>limit)return {status:'observation_boundary',reason:'DERYL_HAT_OUTCOME_CAP',expected};
 const allocations=[];
 function enumerate(left,at,values){if(at===recipients.length-1){allocations.push([...values,left]);return;}
  for(let n=0;n<=left;n++)enumerate(left-n,at+1,[...values,n]);}
 enumerate(expected.amount,0,[]);
 const outcomes=allocations.map(allocation=>{
  const map={...draft.flags?.derylProjectedHats};delete map[expected.sourceEntityId];
  const next={...draft,board:[...draft.board],flags:{...draft.flags,derylProjectedHats:map},
   transitionEvents:[...draft.transitionEvents||[]]};
  for(let i=0;i<allocation.length;i++){const amount=allocation[i],e=draft.board[i];if(!amount)continue;
   const recipient={...e,tags:{...e.tags,ATK:e.tags.ATK+amount,HEALTH:e.tags.HEALTH+amount}};
   next.board[i]=recipient;
   addProjected(next,recipient,amount,expected.power,expected.cardsHash);
   next.transitionEvents.push({sourceId:String(expected.sourceEntityId),targetId:String(id(e)),
    effectId:'deryl-hat-sale',phase:'recruit',lifetime:'permanent',cost:null,benefit:null,
    attack:amount,health:amount,uncertainty:'admissible-unobserved-recipient'});
  }
  return next;
 });
 if(outcomes.length===1){Object.assign(draft,outcomes[0]);return {status:'known',expected};}
 return {status:'observation_boundary',reason:'DERYL_HAT_RECIPIENT_UNOBSERVED',expected,
  outcomes:{scope:'admissible-not-probabilistic',expectedCount:outcomes.length,completeTransitions:true,outcomes,source:expected}};
}
function observedNode(state,expected,cardFor){
 const playerId=state.humanPlayer()?.playerId;
 const observed=e=>state.currentEntity?.(e)??e;
 return {playerId,gold:state.snapshot().me.gold,board:state.minionsOf(playerId,'PLAY').map(observed).map(e=>({...e,enchantments:state.enchantmentsOn(e.id)})),
  heroPowers:state.heroPowersOf(playerId).map(observed),flags:{},cardsHash:expected.cardsHash};
}
function capture(state,action,cardFor){
 const expected=action.derylHatSaleExpected;if(!expected||typeof cardFor!=='function')return null;
 const node=observedNode(state,expected,cardFor),cards={getCard:cardFor,cardsSource:{immutable:true,sha256:expected.cardsHash}};
 return {expected:inspect(node,action.entityId,cards),power:require('./deryl-entry-growth').powerIn(node,cardFor),
  board:node.board.map(e=>{const r=inspect(node,e.id,cards);return {entityId:e.id,cardId:e.cardId,
   attack:e.tags.ATK,health:e.tags.HEALTH,hatAmount:r?.status==='known'?r.amount:r?null:0};})};
}
function validateAction(state,action,cardFor){
 const expected=action.derylHatSaleExpected;
 return !expected||expected.projectedAmount===0&&_modUtil.isDeepStrictEqual(capture(state,action,cardFor)?.expected,expected);
}
function rebindProjected(state,action,cardFor){
 const expected=action.derylHatSaleExpected;if(!(expected?.projectedAmount>0))return null;
 const fresh=capture(state,action,cardFor)?.expected;if(fresh?.status!=='known'||fresh.projectedAmount!==0)return null;
 const semantic=({observed,projectedAmount,...rest})=>rest;
 // Convert a forecast hat to its actual current attachment only. Amount,
 // source stats, gold, owner, power and retained roster must all still match.
 return _modUtil.isDeepStrictEqual(semantic(expected),semantic(fresh))?fresh:null;
}
function verify(action,before,after){
 const e=action.derylHatSaleExpected,b=before?.derylHatSaleProof,a=after?.derylHatSaleProof;
 const failed={status:'unobserved',sourceEntityId:e?.sourceEntityId};
 if(!e||e.projectedAmount!==0||!b||!a||!_modUtil.isDeepStrictEqual(b.expected,e)
  ||!['entityId','cardId','dbfId','status'].every(k=>a.power?.[k]===b.power?.[k])||a.power?.status!=='known'
  ||before.gold!==e.goldBefore||after.gold<before.gold+1||b.board.length!==a.board.length+1
  ||a.board.some(r=>r.entityId===e.sourceEntityId)||a.board.length!==e.recipientIds.length)return failed;
 let total=0;const recipients=[];
 for(const row of a.board){const old=b.board.find(r=>r.entityId===row.entityId&&r.cardId===row.cardId);
  if(!old||!e.recipientIds.includes(row.entityId)||!integer(row.hatAmount)||!integer(old.hatAmount))return failed;
  const gain=row.hatAmount-old.hatAmount;
  if(!integer(gain)||row.attack<old.attack+gain||row.health<old.health+gain)return failed;
  total+=gain;recipients.push({entityId:row.entityId,attackGain:gain,healthGain:gain});
 }
 return total===e.amount?{status:'confirmed',scope:e.scope,sourceEntityId:e.sourceEntityId,amount:total,recipients}:failed;
}
module.exports={inspect,project,addProjected,capture,validateAction,rebindProjected,verify};
