'use strict';
// The received SETASIDE copy is the projectile. Loading is not a forecast of
// a free board slot, a selected enemy, a shot or its eventual combat result.
const ID='BG22_HERO_000p_Alt',current=require('../data/current-visible-state'),
 slots=require('../data/current-script-slots'),runtime=require('./spell-runtime-context'),
 equal=require('node:util').isDeepStrictEqual,integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
function observe(state,power){
 if(power?.cardId!==ID)return null;
 const source=state.currentEntity?.(power)??power,armed=slots.read(source,1).value,
  context={gameId:state.gameId,turn:state.turn,phase:state.phase,playerId:source.tags.CONTROLLER},
  base={schema:'current-tavern-projectile/v1',context,sourceEntityId:source.id,sourceCardId:ID,
   armed:armed===1?true:armed===0?false:null,actualShotConfirmed:false},
  unknown=reason=>({...base,status:'unmodeled',reason});
 if(!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']}))return unknown('projectile-current-source-unobserved');
 if(armed===0)return {...base,status:'not-armed'};
 if(armed!==1)return unknown('projectile-armed-state-unobserved');
 const copyId=source.tags.TAG_SCRIPT_DATA_ENT_1,targetId=source.tags.CARD_TARGET;
 if(!integer(copyId)||!copyId||!current.currentTag(source,'TAG_SCRIPT_DATA_ENT_1'))
  return unknown('projectile-current-copy-reference-unobserved');
 base.copyEntityId=copyId;
 const raw=state.entities.get(copyId),copy=raw&&(state.currentEntity?.(raw)??raw);
 if(!copy)return unknown('projectile-loaded-entity-unobserved');
 if(!integer(targetId)||!targetId||!current.currentTag(source,'CARD_TARGET')
  ||copy.id!==copyId||copy.tags.CONTROLLER!==context.playerId||copy.tags.CREATOR!==source.id
  ||copy.tags.COPIED_FROM_ENTITY_ID!==targetId||copy.tags.CARDTYPE!=='MINION'||copy.tags.ZONE!=='SETASIDE'
  ||copy.tagSnapshot?.complete!==true||copy.tagSnapshot.cardId!==copy.cardId||copy.tagSnapshot.channel!=='PowerTaskList'
  ||Object.hasOwn(copy.tagSnapshot,'hiddenAt')
  ||!['CONTROLLER','ZONE','CARDTYPE','CREATOR','COPIED_FROM_ENTITY_ID'].every(k=>current.currentTag(copy,k)))return unknown('projectile-current-copy-link-unobserved');
 if(!['ATK','HEALTH'].every(k=>integer(copy.tags[k])&&current.currentTag(copy,k)))
  return unknown('projectile-current-copy-combat-facts-unobserved');
 // The load links this full SETASIDE packet to the visible, owned copy.
 // Use the normal complete-entity defaults here, including omitted zero damage.
 const entity=state.toBoardEntity({...copy,tagSnapshot:{...copy.tagSnapshot,visibility:'local-known'}},true);
 if(!integer(entity.attack)||!Number.isSafeInteger(entity.health)||entity.health<=0
  ||!Number.isSafeInteger(entity.maxHealth)||entity.maxHealth<=0)return unknown('projectile-current-copy-combat-facts-unobserved');
 return {...base,status:'bound',originalTargetId:targetId,copy:entity,
  scope:'observed loaded entity only; fixed SDK owns next-combat space, launch, attack and outcome'};
}
function observeShot(state,attack,combat){
 if(attack.type!=='ATTACK'||attack.observation?.channel!=='PowerTaskList'
  ||combat?.turn!==state.turn||state.phase!=='combat')return null;
 const entity=state.entities.get(attack.entityId),tags=entity?.tags;
 if(tags?.CREATOR_DBID!==123150||!current.visible(entity,{types:['MINION'],zones:['PLAY']})
  ||!['CREATOR','CREATOR_DBID','COPIED_FROM_ENTITY_ID'].every(key=>current.currentTag(entity,key)))return null;
 const side=[combat.player,combat.opponent].find(row=>row.playerId===tags.CONTROLLER),
  loaded=side?.heroPowers.find(power=>power.entityId===tags.CREATOR&&power.cardId===ID)?.tavernProjectile;
 if(!loaded?.armed||loaded.copyEntityId!==tags.COPIED_FROM_ENTITY_ID
  ||combat.tavernProjectileShots?.some(shot=>shot.sourceEntityId===loaded.sourceEntityId&&shot.copyEntityId===loaded.copyEntityId))
  return null;
 const body=state.toBoardEntity(entity,tags.CONTROLLER===combat.player.playerId);
 return {sourceEntityId:loaded.sourceEntityId,sourceCardId:ID,ownerPlayerId:tags.CONTROLLER,
  copyEntityId:loaded.copyEntityId,launchedEntityId:entity.id,cardId:entity.cardId,attackLine:attack.observation.line,
  beforeAttack:{attack:body.attack,maxHealth:body.maxHealth,health:body.health,divineShield:body.divineShield},
  actualShotConfirmed:true,scope:'observed combat arrival and attack start; loaded body and attack outcome are separate'};
}
function inspect(ctx,sourceId,targetId,cardFor){
 const context=runtime.stamp(ctx),source=ctx.heroPowers?.find(e=>id(e)===sourceId),target=ctx.shop?.find(e=>id(e)===targetId),
  definition=cardFor(ID);
 if(!context||source?.cardId!==ID||!definition||source.used===true||ctx.flags?.tavernProjectileLoadUsed?.[sourceId]
  ||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})||source.tags.CONTROLLER!==ctx.playerId
  ||source.tags.EXHAUSTED===1||require('../data/current-hero-power').disabled(source)===true
  ||!target||!current.visible(target,{types:['MINION'],zones:['PLAY']})||target.tags.CONTROLLER!==ctx.botPlayerId)return null;
 const cost=Object.hasOwn(source.tags,'COST')
  ?(current.currentTag(source,'COST')?source.tags.COST:null)
  :definition.dbfId===123150&&definition.cost===0?0:null;
 if(!integer(cost)||!integer(ctx.gold)||ctx.gold<cost)return null;
 return {schema:'current-tavern-projectile-load/v1',context,sourceEntityId:sourceId,sourceCardId:ID,
  targetId,targetCardId:target.cardId,shopOwner:ctx.botPlayerId,cost,goldBefore:ctx.gold,armedBefore:slots.read(source,1).value,
  scope:'current Tavern removal and load only; received copy and next-combat shot require observation'};
}
function buildCandidates({brain,ctx,state,action,durationMs}){
 action={...action,cardId:action.cardId||ID};
 if(action.kind!=='heroPower'||action.cardId!==ID)return [];
 const cardFor=cid=>brain.card(cid),source=ctx.heroPowers.find(e=>id(e)===action.entityId),
  ranked=require('./targets').chooseTarget({cardId:ID,sourceEntity:source,targets:action.targets||[],ctx,brain}).audit?.candidates||[],
  order=new Map(ranked.map((e,i)=>[e.entityId,i]));
 return [...new Set(action.targets||[])].sort((a,b)=>(order.get(a)??Infinity)-(order.get(b)??Infinity)).flatMap(target=>{
  const get=node=>inspect(node,action.entityId,target,cardFor),initial=get(ctx);if(!initial)return [];
  const opportunity=node=>require('./hero-power-opportunity').assessHeroPowerOpportunity({cardId:ID,
   sourceEntity:node.heroPowers.find(e=>id(e)===action.entityId),target,ctx:node,brain,cost:initial.cost,state,scope:'current-action'}),
   first=opportunity(ctx);if(!first.applicable)return [];
  const bind=node=>{const expected=get(node);return expected&&expected.cost===initial.cost?{...action,target,
   tavernProjectileExpected:expected,reason:'使用子弹上膛：移除当前酒馆目标，实际装填复制体到账后重新规划'}:null;};
  return [{action:bind(ctx),actionForState:bind,cost:initial.cost,shopEntity:target,terminal:true,durationMs,
   utility:first.utility+(first.goldPaymentValue??0),utilityForState:node=>{const x=opportunity(node);return x.applicable?x.utility+(x.goldPaymentValue??0):0;},
   modelBoundary:'actual-loaded-projectile-copy-requires-observation',validate:node=>!!bind(node),apply:(draft,node)=>{
    if(!get(node))return false;
    draft.heroPowers=draft.heroPowers.map(e=>id(e)===action.entityId?{...e,used:true,tags:{...e.tags,EXHAUSTED:1}}:e);
    draft.flags={...draft.flags,tavernProjectileLoadUsed:{...draft.flags?.tavernProjectileLoadUsed,[action.entityId]:true}};
    return true;
   }}];
 });
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),expected=ctx&&inspect(ctx,action.entityId,action.target,cardFor);
 return action.kind==='heroPower'&&action.cardId===ID&&!!expected&&equal(expected,action.tavernProjectileExpected);
}
// Reuse the existing verifier's projectile/source/target/gold capture. This is
// a load receipt even when the copy's combat attributes have not arrived yet.
function loadReceipt(action,before,after){
 const e=action.tavernProjectileExpected,p=before?.projectile,q=after?.projectile,
  old=before?.entity,source=after?.entity,x=before?.targetEntity,y=after?.targetEntity,
  receipt={status:'unobserved',actualLoadConfirmed:false,actualShotConfirmed:false,
   scope:'observed current Tavern removal and SETASIDE load; next-combat shot remains unobserved'};
 if(!e||action.kind!=='heroPower'||action.cardId!==ID||e.sourceEntityId!==action.entityId||e.sourceCardId!==ID||e.targetId!==action.target
  ||!equal(runtime.stamp(p),e.context)||!equal(runtime.stamp(q),e.context)||p.shopPlayerId!==e.shopOwner||q.shopPlayerId!==e.shopOwner
  ||old?.id!==action.entityId||source?.id!==old.id||old.cardId!==ID||source.cardId!==ID
  ||old.controller!==e.context.playerId||source.controller!==e.context.playerId||old.zone!=='PLAY'||source.zone!=='PLAY'
  ||before.gold!==e.goldBefore||after.gold!==before.gold-e.cost
  ||x?.id!==e.targetId||y?.id!==x.id||x.cardId!==e.targetCardId||y.cardId!==x.cardId||x.cardType!=='MINION'
  ||x.controller!==e.shopOwner||y.controller!==x.controller||x.zone!=='PLAY'||!['SETASIDE','REMOVEDFROMGAME'].includes(y.zone)
  ||q.target!==x.id||q.armed!==1||!integer(q.copy?.id)||q.copy.id===p.copy?.id
  ||q.copy.cardId!==x.cardId||q.copy.controller!==e.context.playerId||q.copy.zone!=='SETASIDE'
  ||q.copy.creator!==old.id||q.copy.copiedFrom!==x.id)return receipt;
 return {...receipt,status:'confirmed',actualLoadConfirmed:true,sourceEntityId:old.id,targetEntityId:x.id,copyEntityId:q.copy.id};
}
module.exports={ID,observe,observeShot,inspect,buildCandidates,validateAction,loadReceipt};
