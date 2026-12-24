'use strict';
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqTavernSpellPrimary = () => require('./tavern-spell-primary');
// Logical generated casts have an equipped origin, not an invented hand entity.
// The original callback supplies the child request; the recruit dispatcher
// then owns its normal primary, repeats and listener stages.
const ID='BG35_MagicItem_925',SPELL='BG35_951',facts=require('../data/card-catalog.json').records,
 slots=require('../data/current-script-slots'),integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
const SPELLBOOK='BG30_MagicItem_999',RING='BG28_168';
function inspectSpellbook(e,owner,cardFor){
 const c=cardFor(SPELLBOOK),f=facts[SPELLBOOK],remaining=slots.read(e,1).value,threshold=slots.read(e,3).value,
  text=f.printed.templateText,render=text.replaceAll('{0}',String(remaining)).replaceAll('{2}',String(threshold));
 if(e?.cardId!==SPELLBOOK||c?.id!==SPELLBOOK||c.dbfId!==f.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||c.text!==text||f.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??null)!==n)
  ||f.printed.rawTags.BACON_EVOLUTION_CARD_ID!==facts[RING].identity.dbfId
  ||!_reqDataCurrentVisibleState().visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||e.tags.CONTROLLER!==owner||e.tags.SILENCED||e.tags.DORMANT||!integer(remaining)||remaining<1
  ||!integer(threshold)||threshold<1||remaining>threshold
  ||[2,4,5,6].some(n=>e.tags['TAG_SCRIPT_DATA_NUM_'+n]!=null&&(e.tags['TAG_SCRIPT_DATA_NUM_'+n]!==0||slots.read(e,n).value!==0))
  ||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&t!==text&&t!==render))return null;
 return {family:'generated-cast-trinket',rule:'spent-gold-generated-spell',entityId:id(e),cardId:SPELLBOOK,owner,text,
  remainingBefore:remaining,threshold,generatedCardId:RING,castSource:'hero'};
}
function inspect(e,owner,cardFor){
 if(e?.cardId===SPELLBOOK)return inspectSpellbook(e,owner,cardFor);
 if(e?.cardId===REFLECTED_ID)return inspectReflected(e,owner,cardFor);
 const c=cardFor(ID),f=facts[ID];
 if(e?.cardId!==ID||c?.id!==ID||c.dbfId!==f.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||c.text!==f.printed.text||!_reqDataCurrentVisibleState().visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||e.tags.CONTROLLER!==owner||e.tags.SILENCED||e.tags.DORMANT||!slots.unused(e,1)
  ||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&t!==c.text))return null;
 return {family:'generated-cast-trinket',rule:'generated-spellcraft',entityId:id(e),cardId:ID,owner,text:c.text,
  generatedCardId:SPELL,castSource:'hero',callbackPhase:'onTavernSpellCast'};
}
function tavernQuality(state){
 const global=require('./global-info-state').select(state),relative=state.flags?.tavernSpellQualityRelative??{},
  floor=state.flags?.nativeBeetleGrowthFloor??{};
 return {known:['TavernSpellAttackBuff','TavernSpellHealthBuff'].every(k=>integer(global?.[k])),
  values:Object.fromEntries(['TavernSpellAttackBuff','TavernSpellHealthBuff'].map(k=>[k,integer(global?.[k])?global[k]:Math.max(relative[k]??0,floor[k]??0)]))};
}
function primary(state,origin,cardFor){
 if(origin.cardId===SPELLBOOK)return primaryReflected(state,origin,cardFor,{boardwide:true});
 if(origin.cardId===REFLECTED_ID)return primaryReflected(state,origin,cardFor);
 if(!_reqTavernSpellPrimary().primaryDefinitionMatches(SPELL,cardFor(SPELL)))
  return {status:'observation-boundary',reasons:['generated-tavern-primary-definition-unbound']};
 const quality=tavernQuality(state),known=quality.known,
  pair=_reqSdkEndTurn().sdk().utils.withTavernSpellStatBuff({globalInfo:quality.values},1,2);
 return {status:'bound',source:{...origin,family:'generated-tavern-primary',generatedCardId:SPELL,
  effectKind:'stats-four-friendly',attack:pair.attack,health:pair.health,qualityKnown:known},
  effect:{kind:'stats-four-friendly',attack:pair.attack,health:pair.health,duration:'permanent'}};
}
function project(state,source,parent,cardFor,options={}){
 if(source.cardId===REFLECTED_ID)return projectReflected(state,source,parent,cardFor,options);
 const origin=source;
 if(origin.cardId===SPELLBOOK)return projectKnown(state,origin,cardFor,options);
 const api=_reqSdkEndTurn().sdk(),hero={globalInfo:{},trinkets:[]},requests=[],
  original=api.spellDispatcher.castTavernSpell;
 try{
  api.spellDispatcher.castTavernSpell=(cardId,input)=>requests.push({cardId,heroSource:input.source===hero});
  api.mappings[ID].onTavernSpellCast({cardId:ID,entityId:origin.entityId},{hero,source:hero,spellCardId:parent.cardId,
   gameState:{allCards:{getCard:cardFor}}});
 }finally{api.spellDispatcher.castTavernSpell=original;}
 if(requests.length!==1||requests[0].cardId!==SPELL||!requests[0].heroSource)
  return {status:'observation-boundary',reasons:['generated-tavern-native-request-unobserved']};
 return projectKnown(state,origin,cardFor,options);
}
function projectKnown(state,origin,cardFor,options){
 const bound=primary(state,origin,cardFor);if(bound.status!=='bound')return bound;
 const generatedCardId=origin.generatedCardId,logical={id:origin.entityId,cardId:generatedCardId,projectionOnly:true,castOrigin:origin,
  tags:{CONTROLLER:state.playerId,CARDTYPE:'BATTLEGROUND_SPELL',ZONE:'PLAY'}};
 const result=require('./effect-transition').forecastSpellWithBoardTriggers(state,bound.effect,null,cardFor,logical,
  {...options,generatedCast:origin});
 return {...result,generatedCasts:[{origin:structuredClone(origin),cardId:generatedCardId,castSource:origin.castSource,
  castCount:result.castCount??1,primaries:result.generatedPrimaries??[],reasons:result.reasons??[],
  scope:result.status==='deterministic'?'known-cast-chain':'known-prefix-only'},
  ...(result.generatedCasts??[])]};
}
function verify(s,a,b,owner){if(s.cardId===REFLECTED_ID)return verifyReflected(s,a,b,owner);
 if(s.cardId===SPELLBOOK)return s.generatedCardId===RING&&s.owner===owner&&s.castSource==='hero'
  &&[a,b].every(e=>e?.id===s.entityId&&e.cardId===SPELLBOOK&&e.controller===owner&&e.zone==='PLAY'
   &&e.cardType==='BATTLEGROUND_TRINKET'&&!e.silenced&&!e.dormant&&slots.captured(e,3)===s.threshold
   &&integer(slots.captured(e,1))&&slots.captured(e,1)>=1&&slots.captured(e,1)<=s.threshold
   &&(e.cardText==null||[s.text,s.text.replaceAll('{0}',String(slots.captured(e,1))).replaceAll('{2}',String(s.threshold))].includes(e.cardText)));
 return s.cardId===ID&&s.generatedCardId===SPELL&&s.owner===owner&&s.castSource==='hero'
 &&[a,b].every(e=>e?.id===s.entityId&&e.cardId===ID&&e.controller===owner&&e.zone==='PLAY'
  &&e.cardType==='BATTLEGROUND_TRINKET'&&!e.silenced&&!e.dormant&&(e.cardText==null||e.cardText===s.text));}

// ── Section 2: reflected-spell ──────────────────────────────────────────────
const REFLECTED_ID='BG36_MagicItem_211';

function inspectReflected(e,owner,cardFor){
 const c=cardFor(REFLECTED_ID),f=facts[REFLECTED_ID];
 if(e?.cardId!==REFLECTED_ID||c?.id!==REFLECTED_ID||c.dbfId!==f.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||c.text!==f.printed.templateText||!_reqDataCurrentVisibleState().visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||e.tags.CONTROLLER!==owner||e.tags.SILENCED||e.tags.DORMANT||!slots.unused(e,1)
  ||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&t!==c.text))return null;
 return {family:'generated-cast-trinket',rule:'reflected-friendly-spell',entityId:id(e),cardId:REFLECTED_ID,owner,text:c.text,
  castSource:'trinket',callbackPhase:'afterTavernSpellCast'};
}

function hasReflectedSource(state,action){
 return action?.kind==='play'&&(state.hand||[]).some(e=>id(e)===action.entityId
  &&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags?.CARDTYPE))&&(state.board||[]).some(e=>id(e)===action.target)
  &&(state.trinkets||[]).some(e=>e.cardId===REFLECTED_ID);
}

function primaryReflected(state,origin,cardFor,{boardwide=false}={}){
 const cid=origin.generatedCardId,c=cardFor(cid),f=facts[cid],effects=require('../data/effects'),
  reject=reason=>({status:'observation-boundary',reasons:[reason]});
 if(!f||c?.id!==cid||c.dbfId!==f.identity.dbfId||c.set!=='Battlegrounds'
  ||c.text!==(f.printed.templateText??f.printed.text))return reject('reflected-spell-definition-unbound');
 let p=effects.effectProfile(cid,{getCard:cardFor}),effect=p?.effect;
 if(require('./stat-assignment-primary').IDS.has(cid)||effect?.kind==='double-friendly-health-and-taunt'){
  if(p.executionReady===false)return reject('reflected-spell-nonadditive-definition-unbound');
  return {status:'bound',effect,source:{...origin,family:'generated-spell-primary',effectKind:effect.kind,
   ...(effect.mode?{mode:effect.mode}:{}),qualityKnown:true}};
 }
 const tavernHalf=cid==='BG35_911'&&effect?.kind==='tavern-half-stats',
  targeted=['friendly-minion','friendly-elemental','live-board-or-tavern-minion'].includes(p?.targetType)
  &&(tavernHalf||['stats','stats-and-keyword','stats-and-toggle-keyword'].includes(effect?.kind)),
  wholeBoard=boardwide&&p?.targetType==='friendly-board'
   &&['stats-all-friendly','stats-four-friendly','stats-leftmost-friendly'].includes(effect?.kind);
 if(!targeted&&!wholeBoard||effect.transfersAdjacentBloodGems||effect.scalesWithBloodGemBuff)
  return reject('reflected-spell-primary-family-unmodeled');
 let known=true;
 if(p.targetType==='friendly-elemental'){
  const target=(state.board||[]).find(e=>id(e)===origin.targetEntityId),types=target&&require('../data/current-effective-races').read(target,state,cardFor);
  if(!types?.races.some(r=>r==='ELEMENTAL'||r==='ALL'))return reject('reflected-spell-restricted-target-unobserved');
 }
 if(tavernHalf){
  if(p.executionReady===false)return reject('reflected-spell-definition-unbound');
  const selection=_reqTavernSpellPrimary().tavernHalfSelection(state);
  if(selection.status!=='bound')return selection;
  effect={...effect,kind:'stats',attack:selection.attack,health:selection.health,nativeCurrentStats:true};
  return {status:'bound',effect,source:{...origin,family:'generated-spell-primary',effectKind:effect.kind,
   attack:effect.attack,health:effect.health,duration:effect.duration,qualityKnown:true,tavernHalfSelection:selection}};
 }
 if(effect.spellcraftTierMultiplier){p=require('../data/current-spellcraft').withCurrentTier(p,state);effect=p.effect;}
 if(effect.deepBlues){
  const count=require('./spell-specialists').deepBlues.counter(state);if(count===null)return reject('reflected-deep-blues-current-counter-unobserved');
  const api=_reqSdkEndTurn().sdk(),original=api.stats.modifyStats,hero={globalInfo:{DeepBluesPlayed:count}},
   target={entityId:origin.targetEntityId},actor={entityId:origin.entityId,cardId:REFLECTED_ID};let pair;
  try{api.stats.modifyStats=(recipient,source,attack,health)=>{if(recipient===target&&source===actor)pair={attack,health};};
   api.mappings[cid].castTavernSpell(cid,{hero,target,source:actor,board:[target],gameState:{spectator:{registerPowerTarget(){}}}});
  }finally{api.stats.modifyStats=original;}
  effect={...effect,...pair,reflectedDeepBlues:true};
 }else if(c.spellSchool==='TAVERN'){
  const q=tavernQuality(state);known=q.known;
  if(effect.currentTierStats){const pair=_reqTavernSpellPrimary().currentTierPrimary(state);
   if(!pair)return reject('reflected-spell-current-tier-unobserved');effect={...effect,attack:pair.attack,health:pair.health};
  }else{
   let attack=c.scriptNums?.[0]??effect.attack,health=c.scriptNums?.[1]??effect.health;
   if(cid==='BG35_910'){const count=require('./global-info-state').select(state)?.ElementalsPlayedThisTurn;
    if(!integer(count))return reject('reflected-flame-current-elemental-counter-unobserved');attack+=count;health+=count;}
   const pair=_reqSdkEndTurn().sdk().utils.withTavernSpellStatBuff({globalInfo:q.values},attack,health,{getCard:cardFor},cid);
   effect={...effect,attack:pair.attack,health:pair.health};
  }
 }else if(effect.attackSlot){effect={...effect,attack:c.scriptNums?.[effect.attackSlot-1]};}
 if(![effect.attack,effect.health].every(integer))return reject('reflected-spell-generated-parameters-unobserved');
 effect={...effect,...(effect.kind==='stats'?{nativeCurrentStats:true}:effect.kind==='stats-and-keyword'?{nativeKeywordPrimary:true}:{})};
 return {status:'bound',effect,source:{...origin,family:'generated-spell-primary',effectKind:effect.kind,
  attack:effect.attack,health:effect.health,duration:effect.duration,qualityKnown:known}};
}

function projectReflected(state,source,parent,cardFor,options={}){
 const targetId=options.reflectedTargetId,board=(state.board||[]).map(e=>({entityId:id(e),cardId:e.cardId,
  health:e.tags.HEALTH-(e.tags.DAMAGE??0),definitelyDead:e.tags.HEALTH<=(e.tags.DAMAGE??0)})),
  target=board.find(e=>e.entityId===targetId),api=_reqSdkEndTurn().sdk(),hero={},
  actor={cardId:REFLECTED_ID,entityId:source.entityId},requests=[],oldCast=api.spellDispatcher.castTavernSpell,oldPick=api.random.pickRandom,
  boundary=reason=>({status:'observation-boundary',knownPrefix:true,nextState:state,events:[],reasons:[reason]});
 if(!target)return {status:'deterministic',nextState:state,events:[]};
 try{
  api.random.pickRandom=pool=>{
   if(pool.length>1&&!options.magneticRandom)throw Object.assign(new Error('reflected-spell-target-unobserved'),{sdkBoundary:true});
   return _reqSdkEndTurn().pickProjected(pool,options.magneticRandom,{probabilityKnown:false});};
  api.spellDispatcher.castTavernSpell=(cardId,input)=>requests.push({cardId,targetId:input.target?.entityId,trinketSource:input.source===actor});
  api.mappings[REFLECTED_ID].afterTavernSpellCast(actor,{hero,source:hero,target,board,spellCardId:parent.cardId});
 }catch(error){if(!error.sdkBoundary)throw error;
  return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}:boundary(error.message);
 }finally{api.spellDispatcher.castTavernSpell=oldCast;api.random.pickRandom=oldPick;}
 if(!requests.length)return {status:'deterministic',nextState:state,events:[]};
 const request=requests[0];
 if(!request.trinketSource||request.cardId!==parent.cardId)return boundary('reflected-spell-native-request-unbound');
 const origin={...source,generatedCardId:request.cardId,targetEntityId:request.targetId},
  binding=primaryReflected(state,origin,cardFor);
 if(binding.status!=='bound')return boundary(binding.reasons[0]);
 const logical={id:source.entityId,cardId:request.cardId,projectionOnly:true,castOrigin:origin,
  tags:{CONTROLLER:state.playerId,CARDTYPE:cardFor(request.cardId).type==='Spell'?'SPELL':'BATTLEGROUND_SPELL',ZONE:'PLAY'}},
  result=require('./effect-transition').forecastSpellWithBoardTriggers(state,binding.effect,request.targetId,cardFor,logical,
   {...options,generatedCast:origin,primaryOnly:true});
 return {...result,generatedCasts:[{origin:source,cardId:request.cardId,castSource:'trinket',targetEntityId:request.targetId,castCount:1,
  primaries:[{source:result.primarySpellSource,...(result.statAssignmentSource?{assignment:result.statAssignmentSource}:{})}],
  reasons:result.reasons??[],scope:result.status==='deterministic'?'known-cast-chain':'known-prefix-only'}]};
}

function verifyReflected(s,a,b,owner){
 return s.cardId===REFLECTED_ID&&s.castSource==='trinket'&&s.owner===owner
  &&[a,b].every(e=>e?.id===s.entityId&&e.cardId===REFLECTED_ID&&e.controller===owner&&e.zone==='PLAY'
   &&e.cardType==='BATTLEGROUND_TRINKET'&&!e.silenced&&!e.dormant&&(e.cardText==null||e.cardText===s.text));
}

const reflected={ID:REFLECTED_ID,inspect:inspectReflected,primary:primaryReflected,project:projectReflected,verify:verifyReflected,hasSource:hasReflectedSource};

module.exports={ID,SPELL,SPELLBOOK,RING,inspect,inspectSpellbook,primary,project,verify,tavernQuality,reflected};
