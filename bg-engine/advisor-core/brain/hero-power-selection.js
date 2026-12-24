'use strict';

const {heroPowerStrategy}=require('../data/hero-power-strategy');
const {heroPowerOf}=require('../data/hero-parent');
const {assessHeroPowerOpportunity}=require('./hero-power-opportunity');
const {assessPassivePowerChoice}=require('./passive-power-choice');
const {isHeroPowerDiscoverySpell}=require('./hero-choice-opener');

function choiceLifetime(ctx,brain,pendingChoice=null){
 if(isHeroPowerDiscoverySpell(pendingChoice?.source))
  return {turns:null,basis:'spell-discovered-power-lifetime-unobserved'};
 if(Number.isSafeInteger(ctx.choiceLifetimeTurns)&&ctx.choiceLifetimeTurns>=0)
  return {turns:ctx.choiceLifetimeTurns,basis:'provided-choice-lifetime'};
 // Nguyen borrows only this turn. Bind this to the actual hero relationship,
 // rather than inferring a duration from the offered power's own text.
 const declaredSource=pendingChoice&&(ctx.heroPowers||[]).find(e=>(e.id??e.entityId)===pendingChoice.sourceEntityId
  &&e.cardId===pendingChoice.source),localSource=pendingChoice?.gameId===ctx.gameId
  &&pendingChoice?.turn===ctx.turn&&pendingChoice?.playerId===ctx.playerId&&pendingChoice?.choicesComplete===true
  &&declaredSource?.tags?.CONTROLLER===ctx.playerId
  &&require('../data/current-visible-state').visible(declaredSource,{types:['HERO_POWER'],zones:['PLAY']});
 const owner=localSource?declaredSource.cardId:heroPowerOf(ctx.heroCardId),card=brain.card?.(owner);
 if(owner==='BG20_HERO_202p'&&String(card?.text||'').replace(/<[^>]*>/g,'')
  ==='在每个回合开始时，从2个新英雄技能中选择一个。')
  return {turns:1,basis:localSource?'observed-source-turnly-power-choice':'frozen-current-hero-turnly-power-choice'};
 return {turns:null,basis:'retain-selected-power-condition-no-finite-lifetime-observed'};
}

function isHeroPowerChoice(choices,cardFor){
 return !!choices?.length&&choices.every(choice=>{
  const definition=cardFor?.(choice?.cardId);
  return choice&&String(definition?.type).toUpperCase()==='HERO_POWER'
   &&String(definition?.set).toUpperCase()==='BATTLEGROUNDS';
 });
}
function pickHeroPowerChoice(choices,ctx,brain,{pendingChoice=null,timewarpFutureFunding=false}={}){
 if(!isHeroPowerChoice(choices,cid=>brain.card?.(cid)))return null;
 const lifetime=choiceLifetime(ctx,brain,pendingChoice),context={...ctx,
  ...(lifetime.turns==null?{}:{choiceLifetimeTurns:lifetime.turns})};
 if(isHeroPowerDiscoverySpell(pendingChoice?.source)&&lifetime.turns==null)delete context.choiceLifetimeTurns;
 const candidates=choices.map((choice,index)=>{
  const definition=brain.card(choice.cardId),strategy=heroPowerStrategy(null,choice.cardId,brain.cards);
  const offerState=require('./offered-power-state').inspect(choice,context,pendingChoice),
   futureUseGold=timewarpFutureFunding&&strategy.mode==='activated'
    &&Number.isSafeInteger(definition.cost)&&definition.cost>=0?definition.cost:null,
   // A market reward is priced conditional on paying its later recruit cost.
   // The observed token balance cannot fund that activation.
   offeredContext={...context,...(pendingChoice?{choiceOfferState:offerState}:{}),
    ...(timewarpFutureFunding?{timewarpFutureFunding:true}:{}),
    ...(futureUseGold===null?{}:{gold:futureUseGold})};
  let result;
  if(strategy.modeSource!=='own')result={known:false,value:null,reason:'power-own-mode-unregistered'};
  else if(strategy.mode==='activated'||choice.cardId==='BG20_HERO_283p'){
   const source=(ctx.heroPowers||[]).find(power=>power.cardId===choice.cardId
     &&(power.id??power.entityId)===(choice.id??choice.entityId));
   result=assessHeroPowerOpportunity({cardId:choice.cardId,sourceEntity:source,
    ctx:offeredContext,brain,scope:'offered-choice'});
  }else result=assessPassivePowerChoice({choice,ctx:offeredContext,brain,strategy,definition});
  const known=result.known===true&&Number.isFinite(result.value),value=known?result.value:null;
  const offeredCost=offerState.status==='bound'&&offerState.cost.present?offerState.cost:null;
  const unknown=[...new Set([...(result.unknown||[]),...offerState.unknown,...(!known?[result.reason||'choice-value-unpriced']:[]),
   ...(strategy.mode==='activated'&&lifetime.turns!==1?['future-active-uses-unpriced']:[]),
   ...(futureUseGold===null?[]:['actual-recruit-gold-after-timewarp-unobserved'])])];
  return {index,cardId:choice.cardId,entityId:choice.entityId??choice.id??null,kind:'hero-power',
   mode:strategy.mode,modeSource:strategy.modeSource,known,value,total:value,score:value,
   pricing:known?(result.pricing||'conditional-current-opportunity'):'unpriced',
   comparisonScope:futureUseGold!==null?'conditional-recruit-use-after-timewarp'
    :strategy.mode==='activated'?'current-use-opportunity':'conditional-power-lifetime',
   // This is the later use cost, never a price for adopting the skill.
   powerUseCost:offeredCost?offeredCost.value:Number.isFinite(result.cost)?result.cost:Number.isFinite(definition.cost)?definition.cost:null,
   powerUseCostBasis:offeredCost?offeredCost.basis:result.costBasis||'printed-use-cost-not-selection-price',
   missingFields:result.missingFields||[],
   lifetime,conditions:[...(result.conditions||[]),'observe-selected-power-before-use',
    ...(futureUseGold===null?[]:['sufficient-recruit-gold-after-timewarp'])],unknown,
   offeredParameters:offerState,
   ...(result.timing?{timing:result.timing}:{}),components:result.components||[],
   reasons:[result.reason||'power-opportunity-unpriced',known?`技能条件机会 ${value.toFixed(2)}`:'技能收益尚未定价']};
 });
 const priced=candidates.filter(row=>row.known).sort((a,b)=>b.value-a.value||a.index-b.index);
 // Unknown never silently becomes zero. A positive modeled option may be
 // preferred, while explicitly retaining the incomplete comparison boundary.
 const chosen=priced[0]?.value>0?priced[0]:candidates.find(row=>!row.known)||priced[0]||candidates[0];
 const incomplete=candidates.some(row=>!row.known||row.unknown.length);
 const ranked=[chosen,...candidates.filter(row=>row!==chosen).sort((a,b)=>
  Number(b.known)-Number(a.known)||(b.value??0)-(a.value??0)||a.index-b.index)];
 return {index:chosen.index,reason:[...chosen.reasons,
  ...(incomplete?['按已建模的条件机会选择；未定价收益保留，完整优劣尚未证明']:[])].join('；'),
  candidates:ranked,comparisonComplete:!incomplete,model:'typed-hero-power-choice/v1'};
}

module.exports={pickHeroPowerChoice,choiceLifetime,isHeroPowerChoice};
