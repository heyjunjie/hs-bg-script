'use strict';
const literal=require('../data/guide-rule-text');
const {SEASON_15_BUILD,seasonCardData}=require('../data/season-card-data');
const slots=require('../data/current-script-slots');
const gemFamily=require('../data/blood-gem-family');
const {isDeepStrictEqual:equal}=require('node:util');
let _hgs,_src;
const hgsMod=()=>_hgs??(_hgs=require('./hand-gem-strength'));
const srcMod=()=>_src??(_src=require('./spell-runtime-context'));
// Printed slots are frozen definition identity. Live slots are independently
// observed current values; the former must never fill gaps in the latter.
const { CAPTAINS, INQUISITORS, DREADGUARDS, currentCastEngine, PRINTED, currentParameters, textMatches, guideRule, guideDefinitionMatches } = require('../data/guide-spell-defs');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function inspectGuideSpellSource(unit,cardFor,owner,clientBuild){
 const rule=guideRule(unit?.cardId,clientBuild),card=cardFor(unit?.cardId),tags=unit?.tags||{};
 if(!guideDefinitionMatches(unit?.cardId,card,clientBuild)||!integer(owner)||owner<=0
  ||tags.CONTROLLER!==owner||tags.ZONE!=='PLAY'||tags.CARDTYPE!=='MINION'
  ||!require('../data/observed-values').active(unit))return null;
 const parameters=currentParameters(unit.cardId,tags);
 if(!parameters||!slots.unused(unit,PRINTED[unit.cardId].length+1)||!textMatches(tags.CARDTEXT,rule.templateText,parameters)||!textMatches(unit.cardText,rule.templateText,parameters))return null;
 return {family:'guide-spell-engine',entityId:unit.id??unit.entityId,cardId:unit.cardId,dbfId:rule.dbfId,
  owner,ruleText:rule.templateText,parameters,...(currentCastEngine(unit.cardId)?{clientBuild}:{} )};
}
// Callers supply source bindings from inspectGuideSpellSource. This is the
// shared primary frequency rule, separate from optional callback payoffs.
function primaryCastCount(sources,{casts=1,targeted=false,gem=false}={}){
 if(targeted)for(const source of sources)if(['BG35_883','BG35_883_G'].includes(source.cardId))
  casts=Math.max(casts,source.cardId.endsWith('_G')?3:2);
 if(gem)for(const source of sources)if(['BG30_121','BG30_121_G'].includes(source.cardId))
  casts+=source.cardId.endsWith('_G')?2:1;
 return casts;
}
function verifyGuideSpellSource(source,before,after,owner){
 const rule=guideRule(source?.cardId,source?.clientBuild);
 if(source.family!=='guide-spell-engine'||!PRINTED[source.cardId]||!rule||source.dbfId!==rule.dbfId
  ||source.ruleText!==rule.templateText||source.owner!==owner)return false;
 for(const row of [before,after]){
  if(!row||row.id!==source.entityId||row.cardId!==source.cardId||row.controller!==owner
   ||row.zone!=='PLAY'||row.cardType!=='MINION'||row.silenced||row.dormant)return false;
  const parameters=currentParameters(source.cardId,row.scriptData);
  if(!parameters||!slots.unusedCaptured(row,PRINTED[source.cardId].length+1)||!textMatches(row.cardText,rule.templateText,parameters))return false;
  for(let n=1;n<=6;n++){const k='TAG_SCRIPT_DATA_NUM_'+n;
   if(parameters[k]!==source.parameters?.[k])return false;
  }
 }
 return true;
}
function gemParameters(tags,strength,handStrength){
 const {TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h,TAG_SCRIPT_DATA_NUM_3:bonusAttack,
  TAG_SCRIPT_DATA_NUM_4:bonusHealth}=tags||{};
 if(bonusAttack||bonusHealth){
  if(!handStrength||!integer(bonusAttack)||!integer(bonusHealth)||a!==handStrength.attack||h!==handStrength.health
   ||bonusAttack!==a-strength.attack||bonusHealth!==h-strength.health)return null;
  return {TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h,TAG_SCRIPT_DATA_NUM_3:bonusAttack,TAG_SCRIPT_DATA_NUM_4:bonusHealth};
 }
 if(a==null&&h==null)return {};
 if(![a,h].every(integer)||!(a===1&&h===1||a===strength.attack&&h===strength.health))return null;
 return {TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h};
}
function gemTextParameters(strength,parameters){
 return parameters?.TAG_SCRIPT_DATA_NUM_3!==undefined?parameters:
  {TAG_SCRIPT_DATA_NUM_1:strength.attack,TAG_SCRIPT_DATA_NUM_2:strength.health};
}
function inspectBloodGemSource(spell,cardFor,owner,strength,handBinding=null,{context=null,projection=null}={}){
 const family=gemFamily,spec=family.spec(spell?.cardId),ruleText=spec?.text,card=cardFor(spell?.cardId),tags=spell?.tags||{};
 if(!spec||!family.definitionBound(card)
  ||card.set!=='Battlegrounds'||card.text!==ruleText||card.tags?.CARDTEXT!=null&&card.tags.CARDTEXT!==ruleText
  ||!integer(owner)||owner<=0||tags.CONTROLLER!==owner
  ||tags.ZONE!=='HAND'||tags.CARDTYPE!=='SPELL'||!strength||![strength.attack,strength.health].every(integer))return null;
 for(let n=1;n<=6;n++){const k='TAG_SCRIPT_DATA_NUM_'+n,expected=n<=2?1:null;
  if((card.scriptNums?.[n-1]??card.tags?.[k]??null)!==expected
   ||card.tags?.[k]!=null&&card.tags[k]!==expected)return null;
 }
 const applied=handBinding&&hgsMod().combine(strength,handBinding.sources);
 if(handBinding&&(handBinding.status!=='known'||!applied||applied.attack!==handBinding.strength?.attack||applied.health!==handBinding.strength?.health))return null;
 const build=context?.clientBuild??context?.game?.clientBuild??card.clientBuild;
 const tavernGem=build===SEASON_15_BUILD
  &&require('./spell-trigger-source').spellTriggerSource(spell,cardFor,build)==='tavern';
 if(tavernGem){
  const globals=require('./global-info-state').select(context??{});
  const attack=globals?.TavernSpellAttackBuff,health=globals?.TavernSpellHealthBuff;
  if(![attack,health].every(integer))return null;
  strength={attack:strength.attack+attack,health:strength.health+health};
 }
 const handStrength=tavernGem&&handBinding?hgsMod().combine(strength,handBinding.sources):applied;
 // The client writes the Portrait bonus to slots 3/4 while the Gem is in hand.
 // It writes the effective total to slots 1/2 and removes the bonus on exit.
 const rendered=!!(tags.TAG_SCRIPT_DATA_NUM_3||tags.TAG_SCRIPT_DATA_NUM_4);
 if(rendered?(!slots.unused(spell,5)||[1,2,3,4].some(n=>slots.read(spell,n).value===null)):!slots.unused(spell,3))return null;
 const observed=gemParameters(tags,strength,handStrength);
 const projected=projection?.schema==='gem-quality-hand-source/v1'
  &&projection.entityId===(spell.id??spell.entityId)&&projection.cardId===spell.cardId
  &&equal(projection.context,srcMod().stamp(context))&&projection.context?.playerId===owner
  &&equal(projection.to,strength)&&[projection.from?.attack,projection.from?.health].every(integer)
  &&equal(gemParameters(tags,projection.from,handBinding&&hgsMod().combine(projection.from,handBinding.sources)),projection.parameters),
  parameters=observed??(projected?projection.parameters:null),
  current=gemTextParameters(strength,observed),
  needsProjection=!observed||![tags.CARDTEXT,spell.cardText].every(t=>textMatches(t,ruleText,current)),
  previous=projected?gemTextParameters(projection.from,projection.parameters):null,
  matches=t=>textMatches(t,ruleText,current)||previous&&textMatches(t,ruleText,previous);
 if(!parameters||!matches(tags.CARDTEXT)||!matches(spell.cardText))return null;
 return {family:'blood-gem-primary',entityId:spell.id??spell.entityId,cardId:spell.cardId,dbfId:spec.dbfId,owner,
  ruleText:ruleText,parameters,strength:{attack:strength.attack,health:strength.health},
  ...(tavernGem?{tavernGem:true}:{}),
  ...(projected&&needsProjection?{qualityProjection:structuredClone(projection)}:{}),
  ...(handBinding?.sources.length?{handStrength,handStrengthSourceIds:handBinding.sources.map(s=>s.entityId)}:{})};
}
function captureBloodGemUse(state,action){
 const ledger=state.parser?.lifeResourceLedger?.();
 if(!ledger)return null;
 return {appliedTasks:ledger.hasTaskMetadata,streamId:ledger.streamId,epoch:ledger.epoch,
  line:state.parser.lineNumber,context:srcMod().observedStamp(state),
  transitions:state.entities.get(action.entityId)?.zoneTransitions??[]};
}
function verifyBloodGemUse(action,before,after){
 const p=before?.bloodGemUse,q=after?.bloodGemUse;
 if(!p?.appliedTasks&&!q?.appliedTasks)return true;
 if(!p||!q||p.streamId!==q.streamId||p.epoch!==q.epoch||!p.context||!equal(p.context,q.context))return false;
 // The applied hand exit carries the actual target even when the later
 // animation task records the consumed spell and target stats separately.
 return q.transitions.some(t=>t.cardId===action.cardId&&t.from==='HAND'&&!t.initial
  &&t.channel==='PowerTaskList'&&t.line>p.line&&t.line<=q.line
  &&t.causes?.some(f=>f.type==='PLAY'&&f.entityId===action.entityId&&f.cardId===action.cardId
   &&f.owner===p.context.playerId&&f.targetId===action.target&&f.channel==='PowerTaskList'&&f.line>p.line));
}
function verifyBloodGemSource(source,before,after,owner,handSources=[]){
 if(source.qualityProjection)return false; // A forecast signature is not current live evidence.
 const strength=source.strength,spec=gemFamily.spec(source.cardId),ruleText=spec?.text;
 if(source.family!=='blood-gem-primary'||!spec||source.dbfId!==spec.dbfId||source.ruleText!==ruleText
  ||source.owner!==owner||!strength||![strength.attack,strength.health].every(integer)
  ||!before||!after||before.id!==source.entityId||after.id!==before.id||before.cardId!==source.cardId||after.cardId!==source.cardId
  ||before.controller!==owner||after.controller!==owner||before.cardType!=='SPELL'||after.cardType!=='SPELL'
  ||before.zone!=='HAND'||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(after.zone))return false;
 let applied;
 if(handSources.length||source.handStrength||source.handStrengthSourceIds){
  applied=hgsMod().combine(strength,handSources);
  const ids=handSources.map(s=>s.entityId);
  if(!handSources.length||!applied||!equal(applied,source.handStrength)
   ||new Set(ids).size!==ids.length||!equal(ids,source.handStrengthSourceIds))return false;
 }
 const parameters=gemParameters(before.scriptData,strength,applied);
 return equal(parameters,source.parameters)&&[before,after].every(row=>{
  const observed=gemParameters(row.scriptData,strength,applied);
  if(!observed)return false;
  const rendered=observed.TAG_SCRIPT_DATA_NUM_3!==undefined;
  return slots.unusedCaptured(row,rendered?5:3)
   &&(!rendered||[1,2,3,4].every(n=>slots.captured(row,n)===observed['TAG_SCRIPT_DATA_NUM_'+n]))
   &&textMatches(row.cardText,ruleText,gemTextParameters(strength,observed));
 });
}
module.exports={CAPTAINS,INQUISITORS,DREADGUARDS,currentCastEngine,guideDefinitionMatches,currentParameters,textMatches,inspectGuideSpellSource,verifyGuideSpellSource,
 inspectBloodGemSource,verifyBloodGemSource,captureBloodGemUse,verifyBloodGemUse,primaryCastCount};
