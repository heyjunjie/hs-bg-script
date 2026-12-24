'use strict';

// Literal assignment from the fixed card rule. Spell repeats, cast callbacks,
// payment, and execution remain with the existing shared pipeline.
const ID='BG28_500',ARMOR=5,integer=n=>Number.isSafeInteger(n)&&n>=0,
 id=e=>e?.id??e?.entityId,runtime=require('./spell-runtime-context');
function definition(card){
 const spec=require('../data/effects').HAND_KNOWN_SPELL_BINDINGS[ID];
 return card?.id===ID&&card.dbfId===spec.dbfId&&card.type===spec.type&&card.set===spec.set
  &&card.cost===spec.cost&&card.text===spec.text;
}
function owned(node,source,cardFor){
 const current=require('../data/current-visible-state');
 return source?.cardId===ID&&definition(cardFor(ID))&&source.tags?.CONTROLLER===node.playerId
  &&source.tags.ZONE==='HAND'&&['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)
  &&['CONTROLLER','ZONE','CARDTYPE'].every(key=>current.currentTag(source,key))
  &&node.hand.some(e=>id(e)===id(source)&&e.cardId===source.cardId);
}
function project(node,effect,source,cardFor){
 if(effect?.kind!=='set-armor'||effect.armor!==ARMOR||!owned(node,source,cardFor))
  return {status:'observation-boundary',reasons:['armor-set-current-source-or-rule-unbound']};
 const beforeArmor=integer(node.armor)?node.armor:null,
  delta=beforeArmor===null?null:ARMOR-beforeArmor,
  round=Number.isFinite(node.round)?node.round:Number.isFinite(node.turn)?Math.ceil(node.turn/2):undefined,
  price=Number.isFinite(node.health)&&Number.isFinite(round)
   ?require('./health-cost').lifeValue({health:node.health,round}):null,
  lifeResourceCost=delta===0?0:delta===null||price===null?null:-delta*price,
  nextState={...node,armor:ARMOR,health:integer(node.rawHealth)?node.rawHealth+ARMOR:null};
 return {status:'deterministic',nextState,events:[{kind:'hero-armor-set',sourceEntityId:id(source),sourceCardId:ID,
  owner:node.playerId,beforeArmor,afterArmor:ARMOR,armorDelta:delta,lifeResourceCost,cost:lifeResourceCost,
  lifetime:'current-hero-armor',implementation:'fixed-card-rule/literal-assignment',actualGainConfirmed:false}],
  implementation:'fixed-card-rule/literal-assignment'};
}
function buildCandidates({action,entity,ctx,brain,durationMs=1200}){
 if(action?.kind!=='play'||action.entityId!==id(entity)||entity?.cardId!==ID
  ||action.target!=null||(action.targets||[]).length)return [];
 const cardFor=cid=>brain.card(cid),shared=require('./effect-transition'),guide=require('./guide-spell-growth'),
  cache=new WeakMap(),forecast=(node,{forecastBudget=null}={})=>{
   if(cache.has(node))return cache.get(node);
   const source=node.hand.find(e=>id(e)===id(entity)&&e.cardId===ID);
   if(!source||!owned(node,source,cardFor))return null;
   const result=shared.forecastSpellWithBoardTriggers(node,{kind:'set-armor',armor:ARMOR},null,cardFor,source,
    {cards:brain.cards,forecastBudget});
   if(!result.nextState||result.status!=='deterministic'&&result.knownPrefix!==true)return null;
   cache.set(node,result);return result;
  },bind=(node,options)=>{
   const result=forecast(node,options),source=node.hand.find(e=>id(e)===id(entity)&&e.cardId===ID),context=runtime.stamp(node);
   if(!result||!source||!context)return null;
   const castCount=result.castCount??1;
   if(!Number.isSafeInteger(castCount)||castCount<1)return null;
   const expected={schema:'armor-set/v1',context,sourceEntityId:id(source),sourceCardId:ID,owner:node.playerId,
    beforeArmor:integer(node.armor)?node.armor:null,afterArmor:ARMOR,castCount},
    spellGrowthExpected=shared.spellGrowthExpectation(result),shopGrowthExpected=shared.shopGrowthExpectation(result),
    guideSpellExpected=guide.spellExpectation(result,node,source,null);
   return {...action,cardId:ID,target:null,armorSetExpected:expected,
    ...(guideSpellExpected?{guideSpellExpected}:{}),...(spellGrowthExpected?{spellGrowthExpected}:{}),
    ...(shopGrowthExpected?{shopGrowthExpected}:{}),reason:'将当前护甲赋值为5，比较实际护甲差额与完整施法回调；回执后重算'};
  },initial=forecast(ctx),bound=initial&&bind(ctx);
 if(!bound)return [];
 return [{action:bound,handEntity:id(entity),cost:0,utility:0,
  utilityForState:node=>-(forecast(node)?.events||[]).filter(e=>e.kind==='hero-armor-set'&&Number.isFinite(e.lifeResourceCost))
   .reduce((sum,e)=>sum+e.lifeResourceCost,0),
  durationMs:require('./bounty-repeat').physicalPlayMs(initial.castCount??1,durationMs),terminal:initial.status!=='deterministic',
  ...(initial.status!=='deterministic'?{modelBoundary:initial.reasons?.[0]||'armor-set-cast-requires-observation'}:{}),
  terminalForState:node=>forecast(node)?.status!=='deterministic',
  modelBoundaryForState:node=>{const r=forecast(node);return r?.status==='deterministic'?null:r?.reasons?.[0]||'armor-set-cast-requires-observation';},
  actionForState:bind,validate:node=>!!bind(node),apply:(draft,node)=>{
   const result=forecast(node);if(!result)return false;
   if(!require('./spell-forecast-state').applySpellForecast(draft,result,{sourceEntityId:id(entity),allowKnownPrefix:true,prefix:'armor-set'}))return false;
   if(result.status!=='deterministic')draft.flags={...draft.flags,guideSpellObservationRequired:{reasons:result.reasons||['armor-set-cast-requires-observation']}};
   return true;
  }}];
}
function observed(action,before,after){
 const e=action?.armorSetExpected,source=before?.entity,next=after?.entity,a=before?.armorSetHero,b=after?.armorSetHero;
 if(action?.kind!=='play'||action.cardId!==ID||e?.schema!=='armor-set/v1'||e.sourceEntityId!==action.entityId
  ||e.sourceCardId!==ID||e.owner!==e.context?.playerId||e.afterArmor!==ARMOR
  ||!Number.isSafeInteger(e.castCount)||e.castCount<1||action.target!=null)
  return {confirmed:false,reason:'armor-set-current-contract-unbound'};
 if(!runtime.receiptMatches(e.context,before,after,{required:true}))
  return {confirmed:false,reason:'armor-set-observation-context-unbound'};
 if(source?.id!==action.entityId||source.cardId!==ID||source.controller!==e.owner||source.zone!=='HAND'
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(source.cardType)||next?.id!==source.id||next.cardId!==source.cardId
  ||next.controller!==source.controller||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(next.zone))
  return {confirmed:false,reason:'armor-set-source-consumption-unobserved'};
 if(!a||!b||a.cardType!=='HERO'||b.cardType!=='HERO'||a.id!==b.id||a.cardId!==b.cardId
  ||a.controller!==e.owner||b.controller!==e.owner||a.zone!=='PLAY'||b.zone!=='PLAY'
  ||b.armor!==ARMOR||e.beforeArmor!==null&&a.armor!==e.beforeArmor)
  return {confirmed:false,reason:'armor-set-owned-hero-armor-unobserved'};
 return {confirmed:true,beforeArmor:integer(a.armor)?a.armor:null,afterArmor:b.armor,heroEntityId:a.id};
}
function verify(action,before,after){return observed(action,before,after).confirmed;}
function receipt(action,before,after,{parentConfirmed=true}={}){
 const result=observed(action,before,after),confirmed=result.confirmed&&parentConfirmed;
 return {schema:'armor-set-receipt/v1',status:confirmed?'confirmed':'unobserved',actualGainConfirmed:confirmed,
  sourceEntityId:action?.entityId,sourceCardId:ID,owner:action?.armorSetExpected?.owner,
  ...(result.confirmed?{heroEntityId:result.heroEntityId,beforeArmor:result.beforeArmor,afterArmor:result.afterArmor,
   armorDelta:result.beforeArmor===null?null:result.afterArmor-result.beforeArmor}:{}),
  ...(!confirmed?{reason:!parentConfirmed?'armor-set-parent-action-unconfirmed':result.reason}:{}),
  observedStatus:result.confirmed?'confirmed':'unobserved',scope:'observed source consumption and exact owned hero armor assignment'};
}

module.exports={project,buildCandidates,verify,receipt};
