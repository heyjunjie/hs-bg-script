'use strict';
const _reqThresholdKeywords = () => require('./threshold-keywords');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const IDS=new Set(['BG_EX1_564','BG_EX1_564_G']);
const NO_TARGET_EFFECTS=Object.freeze({BG_EX1_564:'copy-friendly-current',BG_EX1_564_G:'copy-friendly-current',
 BG28_303:'destroy-and-copy-original',BG28_303_G:'destroy-and-copy-original',BG23_357:'consume-tavern-minion',BG23_357_G:'consume-tavern-minion'});
const NO_TARGET_IDS=new Set(Object.keys(NO_TARGET_EFFECTS));
const equal=require('node:util').isDeepStrictEqual,
 keywordTags={taunt:'TAUNT',divineShield:'DIVINE_SHIELD',reborn:'REBORN',windfury:'WINDFURY',
  venomous:'VENOMOUS',poisonous:'POISONOUS',stealth:'STEALTH'},
 integer=n=>Number.isSafeInteger(n)&&n>=0;
function currentDamage(entity){
 if(!entity?.tags)return null;
 const tags=entity?.tags||{},current=_reqDataCurrentVisibleState();
 if(Object.hasOwn(tags,'DAMAGE'))return integer(tags.DAMAGE)&&current.currentTag(entity,'DAMAGE')?tags.DAMAGE:null;
 const readLive=live=>{
  const proof=live?.provenance?.['current.damage'],value=live?.current?.damage;
  if(live?.entityId!==(entity?.id??entity?.entityId)||live?.cardId!==entity?.cardId
   ||live?.controller!==tags.CONTROLLER||live?.zone!==tags.ZONE||!integer(value))return null;
  return proof?.basis==='complete-visible-entity-zero-default'&&value===0
   ||proof?.basis==='memory-read-entity-damage'&&proof.binding?.complete===true?value:null;
 };
 const fromExisting=entity?.live?readLive(entity.live):null;
 if(fromExisting!==null)return fromExisting;
 return readLive(require('../data/live-card-state').projectCardState(entity.live?{...entity,live:null}:entity));
}
const identity=entity=>({id:entity.id,cardId:entity.cardId,cardType:entity.tags.CARDTYPE,
 controller:entity.tags.CONTROLLER,zone:entity.tags.ZONE});
function binding(played,target){
 if(played?.tags?.ZONE!=='HAND')return null;
 const copied=forecastFriendlyCopy(played,target);if(!copied)return null;
 const threshold=_reqThresholdKeywords(),state=threshold.knownState(threshold.inspect(target));
 return {schema:'copied-form/v1',source:identity(played),target:{...identity(target),
  attack:target.tags.ATK,health:target.tags.HEALTH,damage:copied.tags.DAMAGE,
  ...(state?{thresholdShield:state}:{}),
  keywords:Object.fromEntries(Object.entries(keywordTags).map(([key,tag])=>[key,!!target.tags[tag]]))},
  scope:'current-owned-friendly-full-copy; fresh-options-required'};
}
function noTargetBinding(ctx,action,cards){
 const runtime=_reqSpellRuntimeContext(),current=_reqDataCurrentVisibleState(),
  context=runtime.stamp(ctx),source=(ctx?.hand||[]).find(e=>(e.id??e.entityId)===action?.entityId&&e.cardId===action?.cardId),
  card=cards?.getCard?.(action?.cardId,false),fixed=require('../data/card-catalog.json').records[action?.cardId],
  profile=card&&require('../data/effects').effectProfile(action.cardId,cards),plain=t=>String(t??'').replace(/<[^>]*>|\s/g,'');
 if(!context||action?.kind!=='play'||!NO_TARGET_IDS.has(action.cardId)||!source
  ||card?.id!==action.cardId||card.type!=='Minion'||card.set!=='Battlegrounds'
  ||!fixed||card.dbfId!==fixed.identity.dbfId||plain(card.text)!==plain(fixed.printed.templateText??fixed.printed.text)
  ||!profile||profile.executionReady===false||profile.effect?.kind!==NO_TARGET_EFFECTS[action.cardId]
  ||!current.visible(source,{types:['MINION'],zones:['HAND']})||source.tags.CONTROLLER!==ctx.playerId
  ||action.target!=null||!Array.isArray(action.targets)||action.targets.length
  ||action.subOptionIndex!=null||action.subOptionCardId!=null||action.subOption!=null&&action.subOption!==-1
  ||action.subOptionEntityId!=null&&action.subOptionEntityId!==0||action.subOptions?.length)return null;
 const boardRoster=(ctx.board||[]).filter(e=>e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'
  &&e.tags.CARDTYPE==='MINION').map(e=>({...identity({...e,id:e.id??e.entityId}),tags:structuredClone(e.tags)}))
  .sort((a,b)=>a.id-b.id);
 if(action.noTargetCopyExpected&&!equal(action.noTargetCopyExpected.boardRoster,boardRoster))return null;
 return {schema:'no-target-minion-play/v1',context,source:identity({...source,id:source.id??source.entityId}),boardRoster};
}
function validateNoTarget(state,action,cardFor){
 if(action?.noTargetCopyExpected?.schema!=='no-target-minion-play/v1'||typeof cardFor!=='function')return false;
 const live=require('../actions').legalActions(state,state.parser.options).find(a=>a.kind==='play'
  &&a.entityId===action.entityId&&a.cardId===action.cardId&&a.target==null&&Array.isArray(a.targets)&&a.targets.length===0);
 if(!live)return false;
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
 return !!ctx&&equal(noTargetBinding(ctx,action,{getCard:cardFor}),action.noTargetCopyExpected);
}
function captureNoTarget(state,action,cardFor){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw);
 return {context:_reqSpellRuntimeContext().observedStamp(state),source:source?identity(source):null,
  currentSource:!!source&&_reqDataCurrentVisibleState().visible(source,{types:['MINION'],zones:['HAND','PLAY']})};
}
function verifyNoTarget(action,before,after){
 const expected=action?.noTargetCopyExpected,p=before?.noTargetCopyProof,q=after?.noTargetCopyProof,
  source=p?.source,played=q?.source;
 return expected?.schema==='no-target-minion-play/v1'&&action.kind==='play'&&NO_TARGET_IDS.has(action.cardId)
  &&action.target==null&&Array.isArray(action.targets)&&action.targets.length===0
  &&p?.currentSource===true&&q?.currentSource===true&&equal(p.context,expected.context)&&equal(q.context,expected.context)
  &&!!source&&!!played&&equal(source,expected.source)&&source.id===action.entityId&&source.cardId===action.cardId
  &&source.cardType==='MINION'&&source.zone==='HAND'&&source.controller===expected.context.playerId
  &&played.id===source.id&&played.cardId===source.cardId&&played.cardType==='MINION'
  &&played.zone==='PLAY'&&played.controller===source.controller;
}
function validate(state,action,cardFor){
 if(action.kind!=='play'||!IDS.has(action.cardId)||action.copiedFormExpected?.schema!=='copied-form/v1')return false;
 if(typeof cardFor==='function'&&!require('../data/effects').effectProfile(action.cardId,{getCard:cardFor})?.executionReady)return false;
 const observe=id=>{const raw=state.entities.get(id),e=raw&&(state.currentEntity?.(raw)??raw);
  return e&&_reqThresholdKeywords().IDS.has(e.cardId)?{...e,enchantments:state.enchantmentsOn?.(id)??e.enchantments}:e;},
  source=observe(action.entityId),target=observe(action.target);
 return !!source&&!!target&&equal(binding(source,target),action.copiedFormExpected);
}
function resolveForecast(action,state,live){
 if(!action.forecastOnly||action.kind!=='play'||!IDS.has(action.cardId)
  ||action.copiedFormExpected?.source.id!==action.entityId||action.copiedFormExpected.source.cardId!==action.cardId
  ||action.copiedFormExpected.target.id!==action.target
  ||!require('../actions').matchesLegalAction({...action,optionIndex:null,subOptionPosition:null,subOptionCount:null},live)
  ||!validate(state,action,state.cardFor))return null;
 return {...live,...action,optionIndex:live.optionIndex,forecastOnly:false,
  basedOnRevision:state.stateRevision??state.optionsSeq??state.parser?.options?.seq??live.basedOnRevision};
}
function verify(action,before,after){
 const source=before?.entity,target=before?.targetEntity,copied=after?.entity,expected=action.copiedFormExpected;
 if(!source||!target||!copied||action.kind!=='play'||!IDS.has(action.cardId)
  ||source.id!==action.entityId||source.cardId!==action.cardId||source.zone!=='HAND'
  ||copied.zone!=='PLAY'||copied.id!==source.id||source.id===target.id||target.id!==action.target
  ||target.zone!=='PLAY'||target.controller!==source.controller||copied.controller!==source.controller
  ||copied.cardId!==target.cardId||!Number.isFinite(target.attack)||!Number.isFinite(target.health)
  ||target.health<=0||!integer(target.damage)||target.damage>=target.health
  ||!Number.isFinite(copied.attack)||!Number.isFinite(copied.health)||copied.attack<target.attack
  ||copied.health<target.health||copied.damage!==target.damage)return false;
 if(expected){
  const state=_reqThresholdKeywords().knownState(target.thresholdShield);
  const capturedIdentity=e=>({id:e.id,cardId:e.cardId,cardType:e.cardType,controller:e.controller,zone:e.zone}),
   capturedTarget={...capturedIdentity(target),attack:target.attack,health:target.health,damage:target.damage,
    ...(state?{thresholdShield:state}:{}),
    keywords:Object.fromEntries(Object.keys(keywordTags).map(key=>[key,target[key]===true]))};
  if(expected.schema!=='copied-form/v1'||!equal(expected.source,capturedIdentity(source))
   ||!equal(expected.target,capturedTarget))return false;
 }
 const threshold=_reqThresholdKeywords(),state=threshold.knownState(target.thresholdShield);
 if(state&&!equal(state,threshold.knownState(copied.thresholdShield)))return false;
 return Object.keys(keywordTags).every(key=>target[key]!==true||copied[key]===true);
}

// Only the observed friendly form is forecast. New activation options,
// enchantment entities and other Battlecry triggers require a fresh snapshot.
function projectCopiedForm(target,{entityId,controller,position}){
 const tags=structuredClone(target.tags);
 // The copy has no client's snapshot of its own. Materialize only values
 // already known on the selected source, including its proved zero defaults.
 const slots=_reqDataCurrentScriptSlots(),activity=require('../data/current-activity');
 for(let n=1;n<=6;n++){
  const key='TAG_SCRIPT_DATA_NUM_'+n,value=slots.read(target,n).value;
  if(value!==null)tags[key]=value;else delete tags[key];
 }
 for(const key of ['SILENCED','DORMANT']){
  const value=activity.read(target,key).value;
  if(value!==null)tags[key]=value?1:0;else delete tags[key];
 }
 const bonus=require('../data/current-bonus-keywords'),known=bonus.knowledge(target);
 for(const [field,tag]of Object.entries(bonus.fields)){
  if(known[field])tags[tag]=target.tags[tag]??0;else delete tags[tag];
 }
 for(const key of ['CREATOR','CREATOR_DBID','COPIED_FROM_ENTITY_ID','DARK_GIFT_ENTITY','ATTACHED'])delete tags[key];
 Object.assign(tags,{ENTITY_ID:entityId,CONTROLLER:controller,ZONE:'PLAY',ZONE_POSITION:position});
 const copied={id:entityId,cardId:target.cardId,projectionOnly:true,projectionFromEntityId:target.id,tags,
  ...(target.statBounds?{statBounds:structuredClone(target.statBounds)}:{}),
  ...(target.magneticAttachments?.length?{magneticAttachments:structuredClone(target.magneticAttachments)}:{}),
  enchantments:(target.enchantments||[]).map((m,i)=>({cardId:m.cardId,attachedEntityId:entityId,
   projectionAttachmentKey:m.projectionAttachmentKey??`copy:${target.id}:${m.entityId??i}`,
   ...(m.copiedGiftBinding?{copiedGiftBinding:structuredClone(m.copiedGiftBinding)}:{}),
   ...(m.timing!=null?{timing:m.timing}:{}),
   ...(m.inheritedEndBinding?{inheritedEndBinding:structuredClone(m.inheritedEndBinding)}:{}),
   ...(m.inheritedStartBinding?{inheritedStartBinding:structuredClone(m.inheritedStartBinding)}:{}),
   ...(m.copiedEffectSourceCreator!=null?{copiedEffectSourceCreator:m.copiedEffectSourceCreator}:{}),
   projectionOnly:true,projectionKind:'copied-form',...Object.fromEntries(Array.from({length:6},(_,i)=>'tagScriptDataNum'+(i+1))
    .filter(k=>Object.hasOwn(m,k)).map(k=>[k,m[k]]))}))};
 _reqThresholdKeywords().projectCopy(target,copied);
 return copied;
}
function projectSummonedCopy(target,{source,entityId,controller,position}){
 const copied=projectCopiedForm(target,{entityId,controller,position}),p=source?.tags,t=target?.tags;
 if(source?.cardId==='BG31_HERO_005p'&&p?.CARDTYPE==='HERO_POWER'&&p.ZONE==='PLAY'&&p.CONTROLLER===controller
  &&t?.CARDTYPE==='MINION'&&t.ZONE==='PLAY'&&t.CONTROLLER===controller){
  copied.currentCopiedFormOrigin={schema:'bound-current-copied-form/v1',resultEntityId:copied.id,
   expected:{schema:'zerek-copied-form/v1',source:identity(source),target:{...identity(target),
    attack:t.ATK,health:t.HEALTH,damage:currentDamage(target)},
    scope:'current-owned-friendly-summoned-full-copy; fresh-state-required'},
   parameters:Array.from({length:6},(_,i)=>_reqDataCurrentScriptSlots().read(target,i+1).value),
   scope:'bound-summoned-full-copy-origin; current model identity and parameters, no client visibility'};
 }
 return copied;
}
const { isCopiedProjection } = require('../data/projection-identity');
function projectCopiedBattlecryParameters(source,projected,ctx){
 const observation=source.nativeBattlecryObservation,context=_reqSpellRuntimeContext().stamp(ctx);
 if(['current-battlecry-keywords/v1','current-mrrglton-parameters/v1'].includes(observation?.schema)
  &&observation.sourceEntityId===source.id&&observation.cardId===source.cardId&&equal(observation.context,context)){
  projected.nativeBattlecryObservation={...structuredClone(observation),sourceEntityId:projected.id??projected.entityId,
   basis:'owned-current-parameter-copy',copiedFromEntityId:source.id,
   ...(observation.schema==='current-mrrglton-parameters/v1'&&ctx.flags?.mrrgltonParametersRequireObservation?.includes(source.id)
    ?{parameterCurrent:false}:{})};
  delete projected.nativeBattlecryObservation.creation;
 }
}
function bindNativeHandParameterCopy(entity,origin,ctx,cards){
 if(!entity||typeof origin!=='object'||!origin||origin.cardId!==entity.cardId)return null;
 const source=[...ctx.board,...ctx.hand].find(e=>e.id===origin.entityId&&e.cardId===entity.cardId),t=source?.tags,
  current=_reqDataCurrentVisibleState(),slots=_reqDataCurrentScriptSlots(),
  observation=source?.nativeBattlecryObservation,
  generatedOriginal=require('./planning-state').isGeneratedProjection(source)
   &&observation?.basis==='new-original-hand-native-parameters'&&observation.creation?.kind==='original-string'
   &&observation.creation.sourceSha256===cards.cardsSource.sha256&&observation.sourceEntityId===source.id
   &&observation.cardId===source.cardId&&equal(observation.context,_reqSpellRuntimeContext().stamp(ctx))
   &&(!['current-sale-growth-parameters/v1','current-battlecry-stock-parameters/v1'].includes(observation.schema)
    ||originalParameterSource(source,ctx.playerId,cards));
 if(!t||t.CONTROLLER!==ctx.playerId||t.CARDTYPE!=='MINION'||!['PLAY','HAND'].includes(t.ZONE)
  ||!(current.visible(source,{zones:[t.ZONE]})||historyCopySource(source,ctx.playerId)||generatedOriginal
   ||require('./resource-growth').originalSourceDefinition(source.cardId,cards)&&require('./triple-reward').mergedFormSource(source,ctx.playerId)
   ||require('../data/history-self-scaling').generatedSource(source,ctx.playerId,cards)
   ||require('./current-fleshling-source').knownCreationParameters(source,t.ZONE)))return null;
 const parameters=Array.from({length:6},(_,i)=>slots.read(source,i+1).value);
 if(!parameters.every((value,i)=>value===null||integer(value)&&origin['scriptDataNum'+(i+1)]===value
  &&entity['scriptDataNum'+(i+1)]===value))return null;
 const marker={schema:'bound-current-copied-form/v1',resultEntityId:entity.entityId,
  expected:{schema:'native-owned-hand-parameter-copy/v1',source:identity(source),target:identity(source),
   scope:'native owned object acquisition; current form and parameter provenance only'},parameters,
  scope:'bound-native-owned-hand-parameter-copy; no body history, aura layer or client input authority'};
 entity.currentCopiedFormOrigin=marker;entity.projectionFromEntityId=source.id;
 for(let i=0;i<6;i++)entity['scriptDataNum'+(i+1)]=parameters[i];
 projectCopiedBattlecryParameters(source,entity,ctx);
 const history=require('../data/history-self-scaling'),globalKey=history.handCounterKey(source.cardId),
  counters=require('./global-info-state').select(ctx),count=counters?.[globalKey],pair=history.currentPair(source,cards),
  previous=history.boundLayer(source),activity=require('../data/current-activity'),
  onBoard=t.ZONE==='PLAY'&&activity.read(source,'SILENCED').value===false&&activity.read(source,'DORMANT').value===false,
  heldLayer=previous&&previous.owner===ctx.playerId&&previous.count===count&&!previous.strippedAxes?.length
   &&pair?.every((value,i)=>value===previous.pair[i]);
 if(globalKey&&integer(count)&&pair&&(onBoard||heldLayer)
  &&(globalKey!=='FrostlingBonus'||counters.ElementalAttackBuff===0&&counters.ElementalHealthBuff===0))
  entity.currentHistorySelfScalingLayer={schema:'current-history-self-scaling-layer/v1',status:'bound',applied:true,
   entityId:entity.entityId,cardId:entity.cardId,owner:ctx.playerId,globalKey,count,pair:[...pair],
   attack:pair[0]*history.historySteps(source.cardId,count),health:pair[1]*history.historySteps(source.cardId,count),
   scope:'native-owned-object-copy-retained-history-self-layer'};
 delete entity.currentFleshlingCreationParameters;
 return marker;
}
function historyCopySource(entity,owner){
 const origin=entity?.currentCopiedFormOrigin,expected=origin?.expected,t=entity?.tags;
 if(!isCopiedProjection(entity)||origin?.schema!=='bound-current-copied-form/v1'||!expected)return null;
 const face=expected.schema==='copied-form/v1'&&IDS.has(expected.source.cardId)
   &&expected.source.zone==='HAND'&&expected.source.cardType==='MINION'&&expected.source.id===entity.id,
  summoned=expected.schema==='zerek-copied-form/v1'&&expected.source.cardId==='BG31_HERO_005p'
   &&expected.source.zone==='PLAY'&&expected.source.cardType==='HERO_POWER'&&origin.resultEntityId===entity.id
   &&expected.source.id!==entity.id,
  nativeHand=expected.schema==='native-owned-hand-parameter-copy/v1'&&origin.resultEntityId===entity.id
   &&expected.source.id===expected.target.id&&expected.source.cardId===expected.target.cardId
   &&expected.source.cardType==='MINION'&&expected.source.zone===expected.target.zone&&expected.source.id!==entity.id;
 if(!face&&!summoned&&!nativeHand||expected.source.controller!==owner||expected.target.id!==entity.projectionFromEntityId
  ||expected.target.cardId!==entity.cardId||!(nativeHand?['HAND','PLAY'].includes(expected.target.zone):expected.target.zone==='PLAY')
  ||expected.target.cardType!=='MINION'||expected.target.controller!==owner||t.CARDTYPE!=='MINION'
  ||!(nativeHand?['HAND','PLAY'].includes(t.ZONE):t.ZONE==='PLAY')||t.CONTROLLER!==owner
  ||!Array.isArray(origin.parameters)||origin.parameters.length!==6)return null;
 const slots=_reqDataCurrentScriptSlots();
 return origin.parameters.every((value,i)=>slots.read(entity,i+1).value===value)?origin:null;
}
function originalParameterSource(entity,owner,cards){
 const observation=entity?.nativeBattlecryObservation,t=entity?.tags;
 if(!require('./planning-state').isGeneratedProjection(entity)||t?.CARDTYPE!=='MINION'
  ||t.CONTROLLER!==owner||!['HAND','PLAY'].includes(t.ZONE)
  ||!['current-discard-growth-parameters/v1','current-tavern-cast-parameters/v1','current-combat-growth-parameters/v1','current-cast-target-parameters/v1','current-sale-growth-parameters/v1','current-battlecry-stock-parameters/v1'].includes(observation?.schema)
  ||observation.basis!=='new-original-hand-native-parameters'||observation.creation?.kind!=='original-string'
  ||cards?.cardsSource?.immutable!==true||observation.creation.sourceSha256!==cards.cardsSource.sha256
  ||observation.sourceEntityId!==entity.id||observation.cardId!==entity.cardId||observation.parameterCurrent!==true
  ||!Array.isArray(observation.parameters)||observation.parameters.length!==6)return null;
 if(['current-sale-growth-parameters/v1','current-battlecry-stock-parameters/v1'].includes(observation.schema)){
  const definition=require('./resource-growth').originalSourceDefinition(entity.cardId,cards);
  if(!definition||observation.schema!==definition.schema||observation.family!==definition.family||observation.context?.playerId!==owner
   ||!equal(observation.context,_reqSpellRuntimeContext().stamp(observation.context)))return null;
 }
 const slots=_reqDataCurrentScriptSlots();
 return observation.parameters.every((value,i)=>value===slots.read(entity,i+1).value)?observation:null;
}
function advanceOriginalParameters(source,projected,changes,event,cards){
 const observation=originalParameterSource(source,source.tags?.CONTROLLER,cards);
 if(!observation)return projected;
 const parameters=observation.parameters.slice();
 for(const [slot,value]of Object.entries(changes))parameters[Number(slot)-1]=value;
 projected.nativeBattlecryObservation={...structuredClone(observation),parameters,lastParameterEvent:structuredClone(event)};
 return projected;
}
function advanceCopiedParameters(source,projected,changes,event){
 const origin=historyCopySource(source,source.tags?.CONTROLLER);
 if(!origin)return projected;
 const parameters=origin.parameters.slice();
 for(const [slot,value]of Object.entries(changes))parameters[Number(slot)-1]=value;
 projected.currentCopiedFormOrigin={...structuredClone(origin),parameters,lastParameterEvent:structuredClone(event)};
 return projected;
}
function projectCopiedAbilities(source,projected,ctx,cards){
 projectCopiedBattlecryParameters(source,projected,ctx);
 require('./inherited-magnetic-end-turn').projectCopyBindings(source,projected,ctx,cards);
 require('./card-played-gift').projectCopyBindings(source,projected,ctx,cards);
}
function projectNativeCopiedAbilities(source,held,native,ctx,cards){
 const carrierId=held.id??held.entityId,
  projected=projectCopiedForm(source,{entityId:carrierId,controller:ctx.playerId,position:held.tags?.ZONE_POSITION??0});
 projectCopiedAbilities(source,projected,ctx,cards);
 const same=(mark,original)=>{
  if(mark.cardId!==original.cardId||mark.originEntityId!==original.originEntityId
   ||mark.attachedEntityId!==original.attachedEntityId||mark.timing!==original.timing)return false;
  if(original.entityId!=null?mark.entityId!==original.entityId
   :!original.projectionAttachmentKey||mark.projectionAttachmentKey!==original.projectionAttachmentKey)return false;
  return Array.from({length:6},(_,i)=>i+1).every(n=>
   (mark['tagScriptDataNum'+n]??mark.sourceTags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)
    ===(original['tagScriptDataNum'+n]??original.sourceTags?.['TAG_SCRIPT_DATA_NUM_'+n]??null));
 };
 held.enchantments=(native.enchantments||[]).map(mark=>{
  const index=(source.enchantments||[]).findIndex(original=>same(mark,original)),bound=projected.enchantments[index];
  if(!bound||!(bound.copiedGiftBinding||bound.inheritedEndBinding||bound.inheritedStartBinding))return structuredClone(mark);
  const retained=structuredClone(bound);
  if(held===native&&retained.copiedGiftBinding)
   retained.projectionAttachmentKey=`native-copy:${carrierId}:${retained.projectionAttachmentKey}`;
  return retained;
 });
 const threshold=_reqThresholdKeywords(),binding=threshold.projectCopy(source,held,ctx);
 if(binding)threshold.bindNative(held,binding);
 return held;
}
function applyCopiedLayers(draft,copied,targetId,previous){
 const life=require('./hero-current-stats');
 // A transformed carrier loses its old form's layers. The copied current
 // effects enter the existing ledger without their original entity IDs.
 draft.flags={...draft.flags,temporaryStats:previous.stats.filter(m=>m.id!==copied.id),
  temporaryHeroKeywords:previous.keywords.filter(m=>m.id!==copied.id)};
 life.carryRetainedLayers(draft,copied,targetId,previous,'copy');
}
function forecastFriendlyCopy(played,target){
 const p=played?.tags,t=target?.tags,damage=currentDamage(target);
 if(!IDS.has(played?.cardId)||!target?.cardId||target.cardId==='GENERATED_UNKNOWN'
   ||played.id===target.id||p?.CARDTYPE!=='MINION'||t?.CARDTYPE!=='MINION'
   ||!Number.isInteger(p.CONTROLLER)||p.CONTROLLER!==t.CONTROLLER||t.ZONE!=='PLAY'
   ||!Number.isFinite(t.ATK)||t.ATK<0||!Number.isFinite(t.HEALTH)||t.HEALTH<=0
   ||damage===null||damage>=t.HEALTH||t.CANT_BE_TARGETED_BY_BATTLECRIES)return null;
 const copied=projectCopiedForm(target,{entityId:played.id,controller:p.CONTROLLER,position:p.ZONE_POSITION});
 copied.tags.DAMAGE=damage;return copied;
}

function applyFriendlyCopy(draft,played,targetId,cards){
 const target=draft.board.find(e=>e.id===targetId);
 const index=draft.board.findIndex(e=>e.id===played.id);
 const copied=forecastFriendlyCopy(played,target);
 if(!copied||index<0)return false;
 copied.currentCopiedFormOrigin={schema:'bound-current-copied-form/v1',expected:binding(played,target),
  parameters:Array.from({length:6},(_,i)=>_reqDataCurrentScriptSlots().read(target,i+1).value),
  scope:'bound-full-copy-origin; current model identity and parameters, no client visibility'};
 if(cards)projectCopiedAbilities(target,copied,draft,cards);
 const life=require('./hero-current-stats'),previous={stats:life.temporaryStatMarks(draft),keywords:life.temporaryKeywordMarks(draft)};
 copied.tags.ZONE_POSITION=index+1;
 draft.board=draft.board.map(e=>e.id===played.id?copied:e);
 applyCopiedLayers(draft,copied,targetId,previous);
 if((draft.questEntities||[]).some(e=>(e.cardId??e.CardId)==='BG27_Quest_801')){
  const source=draft.board.find(e=>e.id===copied.id),result=require('./sdk-end-turn').project(draft,source,
   {cards,projectedOrder:true,primaryWarbandChange:true});
  if(result.events?.length)draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.map(row=>({...row,
   sourceId:String(source.id),targetId:String(row.targetId),effectId:'copy-current-total-quest',
   phase:'recruit',lifetime:row.lifetime??'permanent',uncertainty:'deterministic'}))];
  if(result.status!=='modeled'||result.unpriced?.length)draft.flags={...draft.flags,nativeStatQuestObservationRequired:{
   ...draft.flags?.nativeStatQuestObservationRequired,sourceEntityId:source.id,sourceCardId:source.cardId,
   status:result.status,...(result.reason?{reason:result.reason}:{}),...(result.unpriced?.length?{unpriced:result.unpriced}:{})}};
 }
 return true;
}
module.exports={IDS,NO_TARGET_IDS,forecastFriendlyCopy,applyFriendlyCopy,projectCopiedForm,projectSummonedCopy,applyCopiedLayers,isCopiedProjection,projectCopiedAbilities,
 currentDamage,binding,validate,resolveForecast,verify,noTargetBinding,validateNoTarget,captureNoTarget,verifyNoTarget,
 historyCopySource,originalParameterSource,advanceOriginalParameters,advanceCopiedParameters,bindNativeHandParameterCopy,projectNativeCopiedAbilities};
