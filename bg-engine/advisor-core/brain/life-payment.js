'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _modUtil = require('node:util');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function acquiredFormParameters(binding,cardId){
 if(binding?.schema!=='hand-acquisition-health/v1'||binding.cardId!==cardId)return null;
 return binding.currentParameters??(cardId.endsWith('_G')?binding.goldenParameters:binding.normalParameters);
}
function heroResources(hero,owner){
 if(!hero||hero.tags?.CARDTYPE!=='HERO'||hero.tags.ZONE!=='PLAY'||hero.tags.CONTROLLER!==owner)return null;
 // Reuse the public complete-entity zero convention. Partial captures and
 // explicit invalid values never establish zero DAMAGE or ARMOR.
 const live=require('../data/live-card-state').projectCardState(hero,{catalog:{resolveCardFacts:()=>({printed:{},status:'unknown'})}}),c=live.current;
 if(![c.maxHealth,c.damage,c.armor].every(integer)||c.damage>c.maxHealth||!integer(c.health+c.armor))return null;
 return {rawHealth:c.health,armor:c.armor,maxHealth:c.maxHealth,damage:c.damage,provenance:{damage:live.provenance['current.damage'],armor:live.provenance['current.armor'],maxHealth:live.provenance['current.maxHealth']}};
}
function plan({rawHealth,armor,price}){
 if(![rawHealth,armor,price,rawHealth+armor].every(integer))return null;
 const armorPaid=Math.min(armor,price),healthPaid=price-armorPaid,afterRawHealth=rawHealth-healthPaid,afterArmor=armor-armorPaid;
 return {basis:'armor-first-damage-substitution',price,armorPaid,healthPaid,afterRawHealth,afterArmor,
  beforeEffectiveHealth:rawHealth+armor,afterEffectiveHealth:afterRawHealth+afterArmor,allowed:rawHealth>0&&afterRawHealth>0};
}
// A form change preserves enchantments but replaces this intrinsic health
// condition. The native gilding implementation only adds the printed body.
function gildingHealthStats(entity,ctx,normal,golden,reverting=false){
 if(normal?.id!=='BG36_372'||golden?.id!=='BG36_372_G'||entity?.tags?.CONTROLLER!==ctx.playerId
  ||!integer(ctx.rawHealth))return null;
 const records=_modDataCardCatalog.records;
 if([normal,golden].some(c=>c.dbfId!==records[c.id].identity.dbfId||c.text!==records[c.id].printed.templateText))return null;
 const normalParameters=normal.scriptNums.slice(0,3),goldenParameters=golden.scriptNums.slice(0,3),
  printed=reverting?goldenParameters:normalParameters,
  observed=[1,2,3].map(n=>_reqDataCurrentScriptSlots().read(entity,n).value),
  model=entity.goldenFormProjection?.healthConditional,
  projected=entity.projectionOnly===true&&entity.goldenFormProjection?.kind==='conditional-golden-form'
   &&entity.goldenFormProjection.toCardId===entity.cardId&&model?.owner===ctx.playerId&&model.gameId===ctx.gameId
   &&_modUtil.isDeepStrictEqual(model.normalParameters,normalParameters)
   &&_modUtil.isDeepStrictEqual(model.goldenParameters,goldenParameters),
  silenced=require('../data/current-activity').read(entity,'SILENCED').value;
 if(!normalParameters.every(integer)||!goldenParameters.every(integer)
  ||!_modUtil.isDeepStrictEqual(observed,printed)&&!projected||silenced===null)return null;
 const layer=p=>silenced===false&&ctx.rawHealth<=p[2]?{attack:p[0],health:p[1]}:{attack:0,health:0},
  before=layer(printed),after=layer(reverting?normalParameters:goldenParameters);
 return {attack:after.attack-before.attack,health:after.health-before.health,
  binding:{owner:ctx.playerId,gameId:ctx.gameId,normalParameters,goldenParameters,
   basis:'observed-printed-conditional-layer; owner-raw-health; no permanent stat callback'}};
}
// This intrinsic layer follows the owner's raw life, not effective life or a
// permanent buff. Same-form changes use the observed current parameters.
function healthThresholdDelta(entity,ctx,beforeRawHealth,afterRawHealth){
 if(!['BG36_372','BG36_372_G'].includes(entity?.cardId)||entity.tags?.CONTROLLER!==ctx.playerId
  ||!integer(beforeRawHealth)||!integer(afterRawHealth))return null;
 let parameters=[1,2,3].map(n=>_reqDataCurrentScriptSlots().read(entity,n).value);
 if(!parameters.every(integer)){
  const form=entity.goldenFormProjection,binding=entity.handAcquisitionHealthConditional??entity.tripleHealthConditional??form?.healthConditional;
  if(!entity.projectionOnly||!entity.handAcquisitionHealthConditional&&!entity.tripleHealthConditional&&(form?.kind!=='conditional-golden-form'||form.toCardId!==entity.cardId)
   ||binding?.owner!==ctx.playerId||binding.gameId!==ctx.gameId)return null;
  parameters=binding.schema==='hand-acquisition-health/v1'?acquiredFormParameters(binding,entity.cardId)
   :entity.cardId==='BG36_372_G'?binding.goldenParameters:binding.normalParameters;
 }
 if(!Array.isArray(parameters)||parameters.length!==3||!parameters.every(integer))return null;
 const silenced=require('../data/current-activity').read(entity,'SILENCED').value;
 if(silenced===null)return null;
 const change=Number(!silenced&&afterRawHealth<=parameters[2])-Number(!silenced&&beforeRawHealth<=parameters[2]);
 return {attack:change*parameters[0],health:change*parameters[1]};
}
// A triple keeps permanent gains from each ordinary copy, but replaces its
// intrinsic life condition with ONE golden condition. Native fresh arrivals
// have no Vanguard handler in this fixed SDK; their supplied body is unlayered.
function mergingHealthStats(copies,ctx,normal,golden){
 if(normal.id!=='BG36_372'||golden.id!=='BG36_372_G')return {status:'not-applicable',attack:0,health:0};
 const layers=copies.map(e=>({form:gildingHealthStats(e,ctx,normal,golden),
  current:healthThresholdDelta(e,ctx,Number.MAX_SAFE_INTEGER,ctx.rawHealth)}));
 if(!layers.length||layers.some(r=>!r.form||!r.current))return {status:'unknown',reason:'TRIPLE_HEALTH_CONDITION_UNOBSERVED'};
 const binding=layers[0].form.binding,p=binding.goldenParameters,active=ctx.rawHealth<=p[2];
 return {status:'modeled',attack:(active?p[0]:0)-layers.reduce((n,r)=>n+r.current.attack,0),
  health:(active?p[1]:0)-layers.reduce((n,r)=>n+r.current.health,0),binding};
}
function applyHealthThreshold(ctx,before){
 const owned=new Map([...before.board,...before.hand].map(e=>[e.id,e]));
 for(const zone of ['board','hand'])ctx[zone]=ctx[zone].map(entity=>{
  const prior=owned.get(entity.id);
  if(prior?.cardId!==entity.cardId)return entity;
  const delta=healthThresholdDelta(prior,before,before.rawHealth,ctx.rawHealth);
  if(!delta||!delta.attack&&!delta.health)return entity;
  const attack=entity.tags.ATK,health=entity.tags.HEALTH;
  if(![attack,health].every(integer))return entity;
  const tags={...entity.tags,ATK:attack+delta.attack,HEALTH:health+delta.health};
  if(delta.health<0&&integer(tags.DAMAGE))tags.DAMAGE=Math.min(tags.DAMAGE,Math.max(0,tags.HEALTH-1));
  ctx.transitionEvents=[...(ctx.transitionEvents||[]),{kind:'stats',sourceId:String(entity.id),targetId:String(entity.id),
   sourceCardId:entity.cardId,zone,effectId:'owner-raw-health-threshold',phase:'recruit',
   lifetime:'while-owner-health-threshold',...delta,uncertainty:'deterministic-current-layer'}];
  return {...entity,tags,...(entity.statBounds?{statBounds:Object.fromEntries(Object.entries(entity.statBounds).map(([axis,bound])=>
   [axis,{...bound,min:axis==='attack'?tags.ATK:tags.HEALTH}]))}:{} )};
 });
}
// Buying changes the owner whose raw health controls this intrinsic layer.
// Keep every unrelated shop enchantment; replace only the observed self layer.
function acquisitionHealthStats(source,ctx,cardFor,afterRawHealth=ctx.rawHealth){
 if(!['BG36_372','BG36_372_G'].includes(source?.cardId))return {status:'not-applicable'};
 const card=cardFor?.(source.cardId),fact=_modDataCardCatalog.records[source.cardId],unknown={status:'observation-boundary',reason:'VANGUARD_SHOP_CONDITION_UNOBSERVED'};
 if(card?.dbfId!==fact.identity.dbfId||card.text!==fact.printed.templateText
  ||source.tags?.CONTROLLER!==ctx.botPlayerId||source.tags.ZONE!=='PLAY'||!Array.isArray(source.enchantments))return unknown;
 const owned={...source,tags:{...source.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}},
  after=healthThresholdDelta(owned,ctx,Number.MAX_SAFE_INTEGER,afterRawHealth);
 if(!after)return unknown;
 const marks=source.enchantments.filter(e=>e.cardId==='BG36_372e'&&(e.sourceTags??e.tags)?.ZONE==='PLAY');
 let previous={attack:0,health:0};
 for(const mark of marks){
  const tags=mark.sourceTags??mark.tags,observed={id:mark.entityId??mark.id,cardId:mark.cardId,tags,tagSnapshot:mark.tagSnapshot,tagSources:mark.tagSources},
   attack=_reqDataCurrentScriptSlots().read(observed,1).value,health=_reqDataCurrentScriptSlots().read(observed,2).value;
  if(tags.ATTACHED!==source.id||tags.CREATOR!==source.id||tags.CONTROLLER!==ctx.botPlayerId
   ||![attack,health].every(integer))return unknown;
  previous.attack+=attack;previous.health+=health;
 }
 return {status:'modeled',attack:after.attack-previous.attack,health:after.health-previous.health,
  previous,active:after,sourceEntityId:source.id,sourceCardId:source.cardId,rawHealth:afterRawHealth};
}
function applyPurchaseHealthThreshold(before,draft,candidate,cardFor,afterRawHealth=before.rawHealth){
 if(candidate.action?.kind!=='buy')return {status:'not-applicable'};
 const source=before.shop.find(e=>e.id===candidate.shopEntity),acquired=draft.hand.find(e=>e.id===source?.id);
 // Merged purchases already replace normal layers through triple-reward.
 if(!acquired)return {status:'not-applicable'};
 return applyAcquisitionHealthThreshold(source,acquired,before,draft,cardFor,afterRawHealth);
}
function applyAcquisitionHealthThreshold(source,acquired,before,draft,cardFor,afterRawHealth=before.rawHealth){
 const change=acquisitionHealthStats(source,before,cardFor,afterRawHealth);
 if(change.status!=='modeled')return change;
 acquired.tags={...acquired.tags,ATK:acquired.tags.ATK+change.attack,HEALTH:acquired.tags.HEALTH+change.health};
 if(change.health<0&&integer(acquired.tags.DAMAGE))acquired.tags.DAMAGE=Math.min(acquired.tags.DAMAGE,Math.max(0,acquired.tags.HEALTH-1));
 if(change.attack||change.health)draft.transitionEvents=[...(draft.transitionEvents||[]),{
  kind:'stats',sourceId:String(source.id),sourceCardId:source.cardId,targetId:String(source.id),zone:'hand',
  effectId:'owner-raw-health-acquisition',phase:'recruit',lifetime:'while-owner-health-threshold',
  attack:change.attack,health:change.health,uncertainty:'deterministic-current-layer'}];
 return change;
}
// Known native creations arrive with printed stats; object copies already
// contain their source's permanent gains and possibly its intrinsic life layer.
function applyNativeHandAcquisition(entity,origin,ctx,cardFor,rawHealth=ctx.rawHealth){
 if(!['BG36_372','BG36_372_G'].includes(entity?.cardId))return {status:'not-applicable'};
 const records=_modDataCardCatalog.records,normal=cardFor('BG36_372'),golden=cardFor('BG36_372_G'),
  unknown={status:'observation-boundary',reason:'VANGUARD_HAND_CONDITION_UNOBSERVED'};
 if(!integer(rawHealth)||[normal,golden].some(c=>!c||c.dbfId!==records[c.id]?.identity.dbfId||c.text!==records[c.id]?.printed.templateText))return unknown;
 const normalParameters=normal.scriptNums.slice(0,3),goldenParameters=golden.scriptNums.slice(0,3);
 let parameters=entity.cardId.endsWith('_G')?goldenParameters:normalParameters,previous={attack:0,health:0},originKind='printed-create';
 if(typeof origin!=='string'){
  const observed=[...ctx.board,...ctx.hand,...(ctx.shop||[])].find(e=>e.id===origin?.entityId&&e.cardId===entity.cardId),
   binding=origin?.handAcquisitionHealthConditional;
  if(binding?.schema==='hand-acquisition-health/v1'&&binding.owner===ctx.playerId&&binding.gameId===ctx.gameId&&binding.cardId===entity.cardId){
   parameters=acquiredFormParameters(binding,entity.cardId);
   previous=origin.silenced!==true&&rawHealth<=parameters[2]?{attack:parameters[0],health:parameters[1]}:{attack:0,health:0};originKind='owned-copy';
  }else if(observed?.tags.CONTROLLER===ctx.playerId){
   parameters=[1,2,3].map(n=>_reqDataCurrentScriptSlots().read(observed,n).value);
   previous=healthThresholdDelta(observed,ctx,Number.MAX_SAFE_INTEGER,rawHealth);originKind='owned-copy';
  }else if(observed?.tags.CONTROLLER===ctx.botPlayerId){
   const change=acquisitionHealthStats(observed,ctx,cardFor,rawHealth);
   if(change.status!=='modeled')return unknown;
   parameters=[1,2,3].map(n=>_reqDataCurrentScriptSlots().read(observed,n).value);
   previous=change.previous;originKind='shop-copy';
  }else return unknown;
 }
 if(!previous||!parameters.every(integer)||![entity.attack,entity.health,entity.maxAttack,entity.maxHealth].every(integer))return unknown;
 const active=entity.silenced!==true&&rawHealth<=parameters[2]?{attack:parameters[0],health:parameters[1]}:{attack:0,health:0},
  attack=active.attack-previous.attack,health=active.health-previous.health;
 entity.attack+=attack;entity.maxAttack+=attack;entity.health+=health;entity.maxHealth+=health;
 if(health<0)entity.health=Math.max(1,entity.health);
 for(let i=0;i<3;i++)entity['scriptDataNum'+(i+1)]=parameters[i];
 entity.handAcquisitionHealthConditional={schema:'hand-acquisition-health/v1',owner:ctx.playerId,gameId:ctx.gameId,
  cardId:entity.cardId,currentParameters:parameters.slice(),normalParameters,goldenParameters,active,rawHealth,origin:originKind};
 return {status:'modeled',attack,health,previous,active};
}
function incomingHealthLayer(entity,ctx){
 const b=entity?.handAcquisitionHealthConditional;
 if(entity?.projectionOnly!==true||b?.schema!=='hand-acquisition-health/v1'||b.owner!==ctx.playerId
  ||b.gameId!==ctx.gameId||b.cardId!==entity.cardId)return null;
 return healthThresholdDelta(entity,ctx,Number.MAX_SAFE_INTEGER,ctx.rawHealth);
}
module.exports={heroResources,plan,gildingHealthStats,healthThresholdDelta,mergingHealthStats,applyHealthThreshold,acquisitionHealthStats,applyAcquisitionHealthThreshold,applyPurchaseHealthThreshold,applyNativeHandAcquisition,incomingHealthLayer};
