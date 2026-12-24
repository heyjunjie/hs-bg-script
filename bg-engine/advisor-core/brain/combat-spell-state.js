'use strict';

// Actual pending combat spells only. Cast history and related enchantment
// definitions do not establish that a combat effect is currently installed.
const IDS=new Set(['BG28_573','BG28_603','BG31_889','BG34_889']);
const BEETLES='BG28_603',current=require('../data/current-visible-state'),slots=require('../data/current-script-slots');
const {COMBAT_IDS,COMPETITIVE_SPIRIT,MINION_RESULT_SECRETS,EFFIGY,EFFIGY_POOL_UNBOUND}=require('../data/secret-constants');
const installed=e=>e.tags?.ZONE==='SECRET'&&(e.tags.SECRET===1||IDS.has(e.cardId));

// The forecast keeps the real held source identity. This is a planned pending
// effect, never evidence that the client has installed a SECRET.
function pending(source){
 const entityId=source.id??source.entityId,cardId=source.cardId,secret={entityId,cardId};
 for(const n of [1,2,3,6]){
  const value=slots.read(source,n).value;
  if(value!==null)secret['scriptDataNum'+n]=value;
 }
 const reason=cardId===BEETLES?(secret.scriptDataNum3===undefined?'combat-spell-beetles-trigger-count-unobserved':
  secret.scriptDataNum1!==2||secret.scriptDataNum2!==2?'combat-spell-beetles-token-pair-unmodeled':null):null;
 return {secret:reason?null:secret,unknown:reason?{entityId,cardId,reason}:null};
}
function project(draft,expected){
 const {secret,unknown,castCount,sourceEntityId:entityId,sourceCardId:cardId}=expected;
 draft.combatSecrets=[...(draft.combatSecrets||[])];
 draft.combatSecretsUnknown=[...(draft.combatSecretsUnknown||[])];
 if(secret)draft.combatSecrets.push({...secret});
 if(unknown)draft.combatSecretsUnknown.push({...unknown});
 if(castCount!==1)draft.combatSecretsUnknown.push({entityId,cardId,reason:'combat-spell-repeat-installations-unobserved',castCount});
}

function minionSecretSettled(state,source){
 const ledger=state.parser?.lifeResourceLedger?.();
 if(!ledger||ledger.lost)return false;
 const zoneLine=source.tagSources?.ZONE?.line;
 // The client moves the Secret to the graveyard in a later task. Suppress
 // the already spent installation as soon as its own minion effect settles.
 return ledger.identityFrames.some(f=>f.completed&&f.secretMinions?.length&&f.secretTurn===state.turn
  &&f.entityId===source.id&&f.cardId===source.cardId&&f.owner===source.tags.CONTROLLER&&f.line>zoneLine);
}

function observe(state,controller){
 const opponentCombat=state.phase==='combat'&&state.botPlayer?.()?.playerId===controller;
 const turnStart=opponentCombat&&state.entities.get(state.parser?.gameEntityId)?.tagSources?.TURN;
 const rows=[...state.entities.values()].filter(e=>installed(e)&&e.tags.CONTROLLER===controller)
  .map(raw=>state.currentEntity?.(raw)??raw)
  .sort((a,b)=>(a.tagSources?.ZONE?.line??0)-(b.tagSources?.ZONE?.line??0)||(a.id??a.entityId)-(b.id??b.entityId)),
  secrets=[],unknown=[],startGrowth=[];
 for(const e of rows){
  const entityId=e.id??e.entityId,cardId=e.cardId,
   reject=reason=>unknown.push({entityId,cardId,reason});
  if(e.tags.SECRET===1&&(!cardId||e.tagSnapshot?.hiddenAt)){
   // The client can prove occupancy after hiding the identity. Retain the
   // installed slot without passing the hidden card ID to the simulator.
   if(['CONTROLLER','ZONE','SECRET'].every(key=>current.currentTag(e,key)))
    unknown.push({entityId,reason:'combat-secret-identity-hidden'});
   continue;
  }
  if(!current.visible(e,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['SECRET'],
   allowRevealedObjective:turnStart?.channel==='PowerTaskList'&&e.tagSnapshot?.line>turnStart.line&&IDS.has(cardId)})){
   if(cardId!==COMPETITIVE_SPIRIT)reject('combat-spell-current-identity-unobserved');
   continue;
  }
  const secret={entityId,cardId};
  if(cardId===COMPETITIVE_SPIRIT){startGrowth.push(secret);continue;}
  if(COMBAT_IDS.has(cardId)){
   if(!MINION_RESULT_SECRETS.has(cardId)||!minionSecretSettled(state,e))secrets.push(secret);
   continue;
  }
  if(!IDS.has(cardId)){reject(cardId===EFFIGY?EFFIGY_POOL_UNBOUND:'combat-secret-effect-unmodeled');continue;}
  // These are the BoardSecret slots consumed by the fixed native SDK. An
  // absent or stale value stays absent; no printed/default value is supplied.
  for(const n of [1,2,3,6]){
   const value=slots.read(e,n).value;
   if(value!==null)secret['scriptDataNum'+n]=value;
  }
  if(cardId===BEETLES){
   if(secret.scriptDataNum3===undefined){reject('combat-spell-beetles-trigger-count-unobserved');continue;}
   if(secret.scriptDataNum1!==2||secret.scriptDataNum2!==2){
    reject('combat-spell-beetles-token-pair-unmodeled');continue;
   }
   // The native start-of-combat hook initializes triggersLeft. Setting it
   // here would summon before that hook and then reset the same charges.
  }
  secrets.push(secret);
 }
 return {secrets,unknown,startGrowth};
}

module.exports={IDS,observe,pending,project};
