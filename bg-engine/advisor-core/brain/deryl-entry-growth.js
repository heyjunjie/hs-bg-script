'use strict';
// A family adapter for the existing physical-card-play transition and receipt.
// Current Deryl buffs the played minion, not Bob's shop. The sibling sale
// adapter keeps recipient uncertainty in a finite admissible state envelope.
const POWER='TB_BaconShop_HP_042',DBF=59860;
const TEXT='当你使用随从牌时，使其获得一顶+1/+1的帽子。帽子会在出售随从时传递给一个友方随从。';
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function powerIn(node,cardFor){
 const powers=(node.heroPowers||[]).filter(e=>e.cardId===POWER);
 if(!powers.length)return null;
 const c=cardFor?.(POWER),p=powers[0],t=p?.tags||{};
 if(powers.length!==1||c?.id!==POWER||c.dbfId!==DBF||c.set!=='Battlegrounds'||c.type!=='Hero_power'||c.text!==TEXT
  ||t.CARDTYPE!=='HERO_POWER'||t.CONTROLLER!==node.playerId||t.ZONE!=='PLAY'
  ||!Number.isSafeInteger(p.id??p.entityId)||(p.id??p.entityId)<=0||t.SILENCED||t.DORMANT
  ||t.TAG_SCRIPT_DATA_NUM_1!==1||t.TAG_SCRIPT_DATA_NUM_2!==1
  ||t.CARDTEXT!=null&&t.CARDTEXT!==TEXT)return {status:'observation_boundary'};
 return {status:'known',entityId:p.id??p.entityId,cardId:POWER,dbfId:DBF};
}
function inspect(node,played,cardFor){
 if(played?.tags?.CARDTYPE!=='MINION')return null;
 const power=powerIn(node,cardFor),s=played.tags;
 if(!power)return null;
 if(power.status!=='known'||s.CONTROLLER!==node.playerId||s.ZONE!=='HAND'
  ||![s.ATK,s.HEALTH].every(integer)||s.HEALTH===0||s.DAMAGE!=null&&s.DAMAGE!==0)return {status:'observation_boundary'};
 return {status:'known',family:'deryl-entry',entityId:played.id??played.entityId,cardId:played.cardId,
  controller:node.playerId,attack:s.ATK,health:s.HEALTH,amount:1,healthAmount:1,
  power:{entityId:power.entityId,cardId:POWER,dbfId:DBF},unmodeledFollowUp:'hat-recipient-selection-rule'};
}
function validateAction(state,action,cardFor){
 const expected=(action.playedCardGrowthExpected?.sources||[]).filter(p=>p.family==='deryl-entry');
 return expected.every(p=>{
  const current=id=>{const raw=state.entities.get(id);return raw&&(state.currentEntity?.(raw)??raw);},
   played=current(p.entityId),power=current(p.power?.entityId);
  const actual=inspect({playerId:p.controller,heroPowers:power?[power]:[]},played,cardFor);
  return actual?.status==='known'&&require('node:util').isDeepStrictEqual(actual,
   Object.fromEntries(Object.entries(p).filter(([k])=>k!=='sourceSha256')));
 });
}
function verify(p,before,after){
 const a=before?.playedCardGrowthSources?.find(e=>e?.id===p.entityId),b=after?.playedCardGrowthSources?.find(e=>e?.id===p.entityId);
 return a&&b&&a.cardId===p.cardId&&b.cardId===p.cardId&&a.controller===p.controller&&b.controller===p.controller
  &&a.zone==='HAND'&&b.zone==='PLAY'&&a.cardType==='MINION'&&b.cardType==='MINION'
  &&a.attack===p.attack&&a.health===p.health&&b.attack>=p.attack+p.amount&&b.health>=p.health+p.healthAmount
  &&[before,after].every(s=>s.playedCardGrowthHeroPowers?.some(h=>h?.id===p.power?.entityId&&h.cardId===POWER
   &&h.controller===p.controller&&h.zone==='PLAY'&&h.cardType==='HERO_POWER'&&!h.silenced&&!h.dormant
   &&h.scriptData?.TAG_SCRIPT_DATA_NUM_1===1&&h.scriptData?.TAG_SCRIPT_DATA_NUM_2===1));
}
module.exports={inspect,powerIn,validateAction,verify};
