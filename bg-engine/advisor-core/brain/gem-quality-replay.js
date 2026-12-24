'use strict';
// Reuse the current quality contract and ordinary activation/search path.
// A repeated Battlecry changes a resource's quality, not gem inventory.
const {isDeepStrictEqual:equal}=require('node:util'),quality=require('./gem-quality-battlecry'),runtime=require('./spell-runtime-context'),
 actorSource=require('./battlecry-replay-actor');
const sourceBinding=actorSource.sourceBinding;
function inspect(ctx,sourceId,targetId,cardFor,options){
 const source=actorSource.findSource(ctx,sourceId),target=ctx.board?.filter(e=>e.id===targetId);
 if(!source||target?.length!==1||sourceId===targetId||ctx.flags?.activated?.[sourceId])return null;
 const actor=sourceBinding(ctx,source,cardFor,options),bound=actor&&quality.inspect(ctx,target[0],cardFor,{zone:'PLAY',replays:actor.replays});
 if(!actor||!bound)return null;
 const {count,after}=bound;
 return {schemaVersion:1,context:bound.context,sourceEntityId:sourceId,sourceCardId:actor.cardId,targetEntityId:targetId,targetCardId:target[0].cardId,
  owner:ctx.playerId,actor,battlecry:bound,before:bound.before,after,count,scope:'current recruit activated quality Battlecry only; no deathrattle/rally, generated resources or future input'};
}
function bindCandidate(candidate,ctx,brain){
 if(!actorSource.matchesAction(candidate.action))return null;
 const sourceId=candidate.action.entityId,targetId=candidate.action.target,cardFor=cid=>brain.card(cid),expected=node=>inspect(node,sourceId,targetId,cardFor),initial=expected(ctx);
 if(!initial||candidate.cost!==initial.actor.cost)return null;
 const actionFor=node=>{const e=expected(node);return e?{...candidate.action,...actorSource.actionFields(e.actor,candidate.action),gemQualityReplayExpected:e,
  reason:'比较重触发质量战吼与直接产用宝石；每次实际质量到账后重算'}:null;};
 return {...candidate,action:actionFor(ctx),actionForState:actionFor,utility:0,terminal:false,modelBoundary:null,
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!expected(node),apply:(draft,node)=>{
   const e=expected(node);if(!e||e.actor.cost!==candidate.cost)return false;
   quality.projectHandSources(draft,e.before,e.after,e.battlecry.context,cardFor);
   draft.bloodGemStats={...e.after};if(draft.globalInfo)draft.globalInfo={...draft.globalInfo,
    BloodGemAttackBonus:e.after.attack-1,BloodGemHealthBonus:e.after.health-1};
   if(e.battlecry.consumed.length)draft.trinkets=draft.trinkets.map(t=>e.battlecry.consumed.some(s=>s.entityId===(t.id??t.entityId))
    ?{...t,scriptDataNum1:0,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0}}:t);
   if(e.actor.cardId!==actorSource.HERO)draft.flags={...draft.flags,activated:{...draft.flags?.activated,[e.sourceEntityId]:true}};
   return true;
  }};
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=ctx&&inspect(ctx,action.entityId,action.target,cardFor);
 return !!e&&actorSource.parametersMatch(action,e.actor)&&equal(e,action.gemQualityReplayExpected);
}
function capture(state,action,cardFor){
 const ctx=typeof cardFor==='function'?runtime.fromState(state,cardFor):null;
 return {...quality.captureQuality(state,cardFor,ctx?.bloodGemStats??null),
  modifiers:[...(action.gemQualityReplayExpected?.battlecry.repeatSources||[]),...(action.gemQualityReplayExpected?.battlecry.consumed||[])]
   .map(e=>quality.row([...(ctx?.board||[]),...(ctx?.trinkets||[]),...(ctx?.questRewardEntities||[])].find(r=>r.id===e.entityId))),
  expected:ctx?inspect(ctx,action.entityId,action.target,cardFor):null,
  observed:ctx?inspect(ctx,action.entityId,action.target,cardFor,{allowSpent:true}):null};
}
function verify(action,before,after){
 const e=action.gemQualityReplayExpected,p=before?.gemQualityReplayProof,q=after?.gemQualityReplayProof;
 if(!actorSource.matchesAction(action)||e?.schemaVersion!==1||!actorSource.parametersMatch(action,e.actor)||e.sourceEntityId!==action.entityId
  ||e.sourceCardId!==action.cardId||e.targetEntityId!==action.target||!equal(e,p?.expected)||!q?.observed
  ||!runtime.receiptMatches(e.context,before,after,{required:true})||!equal(q.observed.actor,e.actor)
  ||q.observed.targetCardId!==e.targetCardId
  ||!equal(q.observed.battlecry.parameters,e.battlecry.parameters)
  ||q.observed.battlecry.clientBuild!==e.battlecry.clientBuild
  ||!equal(q.observed.battlecry.repeatSources,e.battlecry.repeatSources)
  ||!Number.isFinite(before.gold)||after.gold!==before.gold-e.actor.cost
  ||!require('./battlecry-repeat').verifyRepeatSources(e.battlecry,p.modifiers,q.modifiers,e.battlecry.owner,{replays:e.actor.replays}))return false;
 return quality.verifyCounterChange(e,p,q);
}
module.exports={IDS:actorSource.IDS,sourceBinding,inspect,bindCandidate,validateAction,capture,verify};
