'use strict';
const {murkeyeRule}=require('../data/current-patch-rules');
const {getProgressBinding}=require('./card-taxonomy');
const clean=card=>String(card?.text||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const id=e=>e.id??e.entityId;
function periodicHandRule(source){
 const progress=getProgressBinding(source?.cardId,source);
 return progress?.payout?.phase==='turn-end'&&progress.payout.kind==='random-hand-card'?progress:null;
}
function periodicHandCountdown(source,rule,playerId){
 if(source.tags?.CONTROLLER!==playerId||!require('../data/current-visible-state').visible(source,{types:['MINION'],zones:['PLAY']}))return null;
 const remaining=rule.currentVal;
 return Number.isSafeInteger(remaining)&&remaining>=0&&remaining<=rule.cadenceTurns?remaining:null;
}
const oneCostSpellIds=new Set(['BG36_764','BG36_764_G']);
function oneCostSpellSource(source,cardFor,playerId){
 const tags=source?.tags;
 if(!oneCostSpellIds.has(source?.cardId)||tags?.ZONE!=='PLAY'||tags.CARDTYPE!=='MINION'
   ||tags.CONTROLLER!==playerId||tags.SILENCED||tags.DORMANT)return null;
 const card=cardFor(source.cardId),golden=source.cardId.endsWith('_G'),dbfId=golden?133284:133283,
  rule=`在你的回合结束时，获取${golden?'四':'两'}张消耗为（1）的酒馆法术牌。`;
 return card?.dbfId===dbfId&&card.set==='Battlegrounds'&&card.type==='Minion'&&clean(card)===rule
   &&[tags.CARDTEXT,source.cardText].every(text=>text==null||clean({text})===rule)
   ?{dbfId,count:golden?4:2,printedCost:1}:null;
}
const LITERAL_BATTLECRY_RESOURCES={
 BG32_111:{resource:'乱放的茶具',cardId:'BG28_888'},
 BG32_820:{resource:'闪亮的戒指',cardId:'BG28_168'},
 BG36_103:{resource:'供能腔',cardId:'BG36_371'},
 BG36_112:{resource:'腐泥侵蚀',cardId:'BG36_301t'},
};
const RESOURCE_SUPPLIER_IDS=new Set(['BG27_000','BG32_336','BG34_682','BG34_683','BG34_Giant_078',
 'BG20_100','BG20_105','BG33_888','BG35_882','BG35_881','BG23_002',...Object.keys(LITERAL_BATTLECRY_RESOURCES)].flatMap(id=>[id,id+'_G']));
function knownBattlecryResource(unit,cardFor){
 if(unit?.tags?.SILENCED||unit?.tags?.DORMANT)return null;
 const card=cardFor(unit.cardId);
 if(card?.set!=='Battlegrounds'||card.type!=='Minion'||!card.mechanics?.includes('BATTLECRY'))return null;
 const golden=unit.cardId.endsWith('_G');
 const base=unit.cardId.replace(/_G$/,'');
 if(base==='BG23_002'&&clean(card)===`战吼：获取${golden?'2张':'一张'}酒馆币。`)
  return {count:golden?2:1,resource:'酒馆币',cardId:'BG28_810'};
 const literal=LITERAL_BATTLECRY_RESOURCES[base];
 if(literal&&clean(card)===`${base==='BG36_112'?'战吼':'战吼，亡语'}：获取${golden?'2张':'一张'}${literal.resource}。`)
  return {count:golden?2:1,...literal};
 if(base==='BG27_000'&&clean(card)==='战吼：获取{0}张强固。'){
  const amount=require('../data/current-script-slots').read(unit,1).value;
  return amount===(golden?4:2)?{count:amount,resource:'强固',cardId:'BG28_503',countSlot:1}:null;
 }
 if(base==='BG35_881'&&clean(card)===`战吼，亡语：获取${golden?'2张':'一张'}奥术吸收。`)
  return {count:golden?2:1,resource:'奥术吸收',cardId:'BG35_911'};
 if(base==='BG35_882'&&clean(card)===`战吼：获取${golden?'2张':'一张'}燃焰。`)
  return {count:golden?2:1,resource:'燃焰',cardId:'BG35_910'};
 if(base==='BG20_100'&&clean(card)===`战吼：获取${golden?4:2}张鲜血宝石。`)
  return {count:golden?4:2,resource:'鲜血宝石',cardId:'BG20_GEM'};
 if(base==='BG20_105'&&clean(card)===`战吼，亡语：获取${golden?'2张':'一张'}鲜血宝石。`)
  return {count:golden?2:1,resource:'鲜血宝石',cardId:'BG20_GEM'};
 if(base==='BG33_888'&&clean(card)===`战吼：获取${golden?'2张':'一张'}鲜血宝石。该宝石还能使野猪人获得圣盾。`)
  return {count:golden?2:1,resource:'圣盾鲜血宝石',cardId:'BG20_GEM_DivineShield'};
 if(['BG34_682','BG34_683','BG34_Giant_078'].includes(unit.cardId.replace(/_G$/,''))
   && new RegExp('^战吼(?:，亡语)?：获取'+(golden?'2张':'一张')+'鲜血宝石弹幕。$').test(clean(card)))
   return {count:golden?2:1,resource:'鲜血宝石弹幕',cardId:'BG34_689'};
 if(unit.cardId.replace(/_G$/,'')==='BG32_336'
   &&clean(card)===`嘲讽。战吼，亡语：获取${golden?'2张':'一张'}海鲜乱炖。`)
   return {count:golden?2:1,resource:'海鲜乱炖',cardId:'BG32_337'};
 return null;
}
function repeatCount(board,cardFor,type){
 const ids=type==='battlecry'?['BG_LOE_077','TB_BaconUps_045']:['BG26_ICC_901','BG26_ICC_901_G'];
 const text=type==='battlecry'?'你的战吼会触发':'你的回合结束效果会触发';
 return board.reduce((n,e)=>{
  if(e.tags?.SILENCED||e.tags?.DORMANT||!ids.includes(e.cardId))return n;
  const c=cardFor(e.cardId),t=clean(c);
  if(c?.set!=='Battlegrounds'||c.type!=='Minion')return n;
  return Math.max(n,t===text+'两次。'?2:t===text+'三次。'?3:1);
 },1);
}
function endTurnOpportunities(board,{cardFor=()=>null,hand=[],handMax=10,tier=null,trinkets=[],cards=null,playerId=null,projectedOrder=false,...context}={}){
 const events=[],unknown=[];let slots=Math.max(0,handMax-hand.length),generatedCards=0;
 const sdkEndTurn=require('./sdk-end-turn'),cardService=cards||require('./automatic-gem-battlecry').forCardFunction(cardFor),
  recruit={...context,board,hand,handMax,tier,trinkets,playerId},handledOneCostIds=new Set();
 const repeats=repeatCount(board,cardFor,'battlecry')*repeatCount(board,cardFor,'end');
 for(let i=0;i<board.length;i++){
  const source=board[i];if(source.tags?.SILENCED||source.tags?.DORMANT)continue;
  const card=cardFor(source.cardId);
  const periodic=periodicHandRule(source);
  if(periodic){
   const remaining=periodicHandCountdown(source,periodic,playerId);
   if(remaining===null)unknown.push('periodic-hand-countdown-unobserved:'+id(source));
   else if(remaining<=1){
    const accepted=Math.min(slots,periodic.payout.count);slots-=accepted;generatedCards+=accepted;
    if(accepted)events.push({sourceEntityId:id(source),cardId:source.cardId,resource:periodic.payout.resource,
     phase:'end-of-turn',scope:'periodic-random-hand-quantity',observedCountdown:remaining,
     generatedCards:accepted,requested:periodic.payout.count,quantityOnly:true,actualGainConfirmed:false});
   }
   continue;
  }
  const skipCardOnlyOneCost=oneCostSpellIds.has(source.cardId)&&!Number.isSafeInteger(playerId)&&source.tags?.ZONE==null&&card?.dbfId==null;
  const quantity=skipCardOnlyOneCost?{status:'not-applicable'}:sdkEndTurn.endTurnResourceQuantity(recruit,source,cardService);
  if(quantity.status!=='not-applicable'){
   if(oneCostSpellIds.has(source.cardId))handledOneCostIds.add(source);
   if(quantity.status!=='bound'){unknown.push(quantity.reason);continue;}
   const accepted=Math.min(slots,quantity.available);slots-=accepted;generatedCards+=accepted;
   if(accepted)events.push({sourceEntityId:id(source),cardId:source.cardId,generatedCards:accepted,requested:quantity.requested,
    resource:'原生回合末产牌数量机会',phase:'end-of-turn',scope:quantity.scope,actualGainConfirmed:false,
    quantityOnly:true,unmodeledOtherTriggers:true,unknown:quantity.unknown,
    ...(quantity.possibleCardIds?{possibleCardIds:quantity.possibleCardIds}:{})});
   continue;
  }
  if(source.cardId==='BG36_115'&&card?.set==='Battlegrounds'&&card.type==='Minion'
    &&clean(card)==='在你的回合结束时，获取一张腐泥侵蚀。'){
   const accepted=Math.min(slots,repeatCount(board,cardFor,'end'));slots-=accepted;generatedCards+=accepted;
   if(accepted)events.push({sourceEntityId:id(source),cardId:source.cardId,generatedCards:accepted,
    resource:'腐泥侵蚀',phase:'end-of-turn',lifetime:'hand',scope:'known-end-turn-resource-only',unmodeledOtherTriggers:true});
   continue;
  }
  const rule=murkeyeRule(cardFor(source.cardId));if(!rule)continue;
  const adjacent=[board[i-1],board[i+1]].filter(Boolean).filter(e=>
    !e.tags?.SILENCED&&!e.tags?.DORMANT&&(e.tags?.BATTLECRY||cardFor(e.cardId)?.mechanics?.includes('BATTLECRY')));
  const rewards=adjacent.map(e=>{
   const reward=sdkEndTurn.replayResource(recruit,e,cardService);
   if(reward?.resourceType!=='MINION'||!slots)return reward;
   const copies=require('./copy-eligibility'),
    draws=Math.min(slots,reward.count*repeats*(rule.replays||1));
   // Without full worlds, do not price draws that may remove a combat body.
   if(reward.poolCardIds.some(cardId=>{
    const onBoard=copies.potentialCopies(board,cardId,cardService);
    return onBoard.length&&onBoard.length+copies.potentialCopies(hand.filter(Boolean),cardId,cardService).length+draws
     >=(context.heroCardId?copies.requiredCopies(recruit,{cardId},cardService):2);
   })){
    unknown.push(`adjacent-battlecry-board-merge-requires-outcomes:${id(e)}`);
    return null;
   }
   return reward;
  });
  if(rewards.some(r=>!r))unknown.push(`adjacent-battlecry-unmodeled:${id(source)}`);
  // The old text does not identify which adjacent Battlecry is chosen.
  // Only the minimum known outcome can be treated as guaranteed resources.
  const count=rule.maxAdjacent===1?(rewards.length?Math.min(...rewards.map(r=>r?.count||0)):0)
    :rewards.reduce((n,r)=>n+(r?.count||0),0);
  const accepted=Math.min(slots,count*repeats*(rule.replays||1));slots-=accepted;generatedCards+=accepted;
  const resources=[...new Set(rewards.filter(Boolean).map(r=>r.resource))];
  if(accepted)events.push({sourceEntityId:id(source),cardId:source.cardId,adjacentEntityIds:adjacent.map(id),
    generatedCards:accepted,resource:resources.length===1?resources[0]:'已知战吼资源',
    ...(resources.length>1?{resources}:{}),phase:'end-of-turn',lifetime:'hand',
    scope:'known-battlecry-resource-only',unmodeledOtherTriggers:true});
 }
 const additional=additionalEndTurnOpportunity(board,{cardFor,hand:Array(handMax-slots).fill(null),handMax,cards,playerId,projectedOrder,handledOneCostIds});
 generatedCards+=additional.generatedCards;events.push(...additional.events);unknown.push(...additional.unknown);
 const economy=require('./economy-investment');
 const economic=require('./season15/end-turn-economy').forecastSeason15EndTurnEconomy(recruit,{
  repeatsFor:state=>require('./end-turn-trinket').endTurnRepeats(state,cardFor),
  projectGoldCap:economy.projectGoldCap,nextRecruitBaseGold:economy.nextRecruitBaseGold,
 });
 if(economic){events.push(...economic.events);unknown.push(...economic.unknown);}
 return {generatedCards,events,unknown,scope:'known-opportunity-not-recruit-state',
  ...(economic?{season15Economy:economic}:{}),
  value:Math.min(2,generatedCards*0.25)};
}
function suggestEndTurnOrder(board,context={}){
 if(board.length<3||board.length>7)return null;
 const evaluateOrder=typeof context.evaluateOrder==='function'?context.evaluateOrder:
  next=>endTurnOpportunities(next,context).generatedCards;
 const budget=context.forecastBudget,{ForecastBudgetExceeded}=require('./decision-budget');
 let interrupted=false;
 const evaluate=next=>{
  if(budget&&budget.now('end-turn-order')>=budget.deadline){interrupted=true;return null;}
  try{return evaluateOrder(next);}
  catch(error){if(!(error instanceof ForecastBudgetExceeded))throw error;interrupted=true;return null;}
 };
 const initial=evaluate(board);
 if(!Number.isFinite(initial))return null;
 let best=board.slice(),value=initial,singleMove=null;
 const evaluated=context.singleMove?new Set():null;
 // Bounded pair swaps preserve the combat order unless they improve an
 // observed resource chain. No factorial search or random Battlecry value.
 for(let pass=0;pass<(context.singleMove?1:2);pass++){
  let changed=false;
  for(let i=0;i<best.length&&!interrupted;i++)for(let j=context.singleMove?0:i+1;j<best.length&&!interrupted;j++){
   if(i===j||context.singleMove&&context.movableEntityIds&&!context.movableEntityIds.has(id(board[i])))continue;
   const next=(context.singleMove?board:best).slice();
   if(context.singleMove){const [moved]=next.splice(i,1);next.splice(j,0,moved);}
   else [next[i],next[j]]=[next[j],next[i]];
   if(evaluated){
    // Moving one neighbor right and the other left can produce the same board.
    const order=next.map(id).join(',');
    if(evaluated.has(order))continue;
    evaluated.add(order);
   }
   const score=evaluate(next);
   if(Number.isFinite(score)&&score>value+1e-8){best=next;value=score;changed=true;
    if(context.singleMove)singleMove={entityId:id(board[i]),position:j,fromPosition:i};}
  }
  if(!changed)break;
 }
 return value>initial?{order:best.map(id),gain:value-initial,...(singleMove?{singleMove}:{}),
  reason:'调整站位：提高回合结束资源与成长的整队收益'}:null;
}
function selectLeftmostTavernSpells(hand,count,cardFor){
 if(!count)return {spells:[]};
 const positions=hand.map(e=>e.tags?.ZONE_POSITION);
 if(positions.some(p=>!Number.isInteger(p)||p<1)||new Set(positions).size!==positions.length){
  return {reason:'discard-hand-order-unobserved'};
 }
 const classify=require('./spell-trigger-source').spellTriggerSource,spells=[];
 for(const e of hand.slice().sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION)){
  if(e.tags.CARDTYPE==='MINION')continue;
  const kind=classify(e,cardFor);
  if(kind==='unknown')return {reason:'discard-spell-type-unobserved'};
  if(kind==='tavern')spells.push(e);
  if(spells.length===count)break;
 }
 return {spells};
}
function discardGrowthOpportunity(board,{hand=[],cardFor=()=>null}={}){
 const events=[],unknown=[],sources=board.filter(e=>e.cardId==='BG36_320'&&!e.tags?.SILENCED);
 const result={events,unknown,value:0,phase:'end-of-turn',recruitStateChanged:false};
 if(!sources.length)return result;
 let available=hand;
 if(sources.length>1)unknown.push('multiple-end-turn-trigger-order');
 sources:for(const source of sources){
  const card=cardFor(source.cardId),a=card?.tags?.TAG_SCRIPT_DATA_NUM_1,h=card?.tags?.TAG_SCRIPT_DATA_NUM_2;
  if(card?.set!=='Battlegrounds'||card.type!=='Minion'
    ||clean(card)!=='在你的回合结束时，弃掉你最左边的{2}张酒馆法术牌。每弃掉一张，便获得+{0}/+{1}。'
    ||![7,8].includes(a)||h!==a||card.tags.TAG_SCRIPT_DATA_NUM_3!==3
    ||[1,2,3].some(slot=>source.tags?.['TAG_SCRIPT_DATA_NUM_'+slot]!=null
      &&source.tags['TAG_SCRIPT_DATA_NUM_'+slot]!==card.tags['TAG_SCRIPT_DATA_NUM_'+slot])){
   unknown.push('discard-effect-version-unverified');continue;
  }
  for(let trigger=0;trigger<repeatCount(board,cardFor,'end');trigger++){
   const {spells,reason}=selectLeftmostTavernSpells(available,3,cardFor);
   if(reason){unknown.push(reason);break sources;}
   if(!spells.length)break;
   const discardedEntityIds=spells.map(id);
   available=available.filter(e=>!discardedEntityIds.includes(id(e)));
   events.push({sourceEntityId:id(source),discardedEntityIds,
    attack:a*spells.length,health:h*spells.length,phase:'end-of-turn',
    resourceCost:{handCards:spells.length},unmodeledDiscardPayoffs:true});
  }
 }
 if(events.length){
  unknown.push('discard-alternative-cast-value-heuristic','other-discard-triggers-unmodeled');
  if(sources.length===1)result.value=Math.max(0,Math.min(2,events.reduce((n,e)=>
   n+(e.attack+e.health)*0.06-e.resourceCost.handCards*0.25,0)));
 }
 return result;
}
module.exports={endTurnOpportunities,suggestEndTurnOrder,knownBattlecryResource,RESOURCE_SUPPLIER_IDS,discardGrowthOpportunity,selectLeftmostTavernSpells,additionalEndTurnOpportunity,
 oneCostSpellIds,oneCostSpellSource,periodicHandRule,periodicHandCountdown};
function additionalEndTurnOpportunity(board,{cardFor=()=>null,hand=[],handMax=10,cards=null,playerId=null,projectedOrder=false,handledOneCostIds=null}={}){
 const events=[],unknown=[];let slots=Math.max(0,handMax-hand.length),generatedCards=0;
 const repeats=repeatCount(board,cardFor,'end');
 const texts={
  BG36_114:'在你的回合结束时，使你最左边的随从获得+{0}/+{1}。（在本局对战中你每弃掉一张牌都会提升！）',
  BG36_764:'在你的回合结束时，获取两张消耗为（1）的酒馆法术牌。',
  BG36_366:'在你的回合结束时，随机为本随从磁力吸附一个扩音机，并获取一张该扩音机的复制。'
 };
 for(const source of board){
  if(handledOneCostIds?.has(source))continue;
  if(['TB_BaconShop_HERO_75_Buddy','TB_BaconShop_HERO_75_Buddy_G'].includes(source.cardId)){
   if(source.tags?.SILENCED||source.tags?.DORMANT)continue;
   const card=cardFor(source.cardId),gold=source.cardId.endsWith('_G'),amount=source.tags?.TAG_SCRIPT_DATA_NUM_1,
    visible=require('../data/current-visible-state');
   if(card?.id!==source.cardId||card.dbfId!==(gold?77824:77823)||card.set!=='Battlegrounds'||card.type!=='Minion'
    ||clean(card)!=='在你的回合结束时，随机获取{0}张能使随从获得属性值的酒馆法术牌。'
    ||card.tags?.TAG_SCRIPT_DATA_NUM_1!==(gold?4:2)
    ||source.tags?.CARDTYPE!=='MINION'||source.tags?.ZONE!=='PLAY'
    ||Number.isSafeInteger(playerId)&&source.tags.CONTROLLER!==playerId
    ||!Number.isSafeInteger(amount)||amount<0||!visible.currentTag(source,'TAG_SCRIPT_DATA_NUM_1')){
    unknown.push(`end-turn-buff-spell-source-unobserved:${id(source)}`);continue;
   }
   const requested=amount*repeats,accepted=Math.min(slots,requested);
   slots-=accepted;generatedCards+=accepted;
   if(accepted)events.push({sourceEntityId:id(source),cardId:source.cardId,generatedCards:accepted,
    requested,burned:requested-accepted,phase:'end-of-turn',resource:'随机属性酒馆法术',
    scope:'known-count-only; spell identity and actual arrival require observation',actualGainConfirmed:false});
   continue;
  }
  const current=require('./current-fleshling-source');
  if(current.applicable(source,cards)){
   const binding=current.inspect(source,{cards,board,playerId,projectedOrder});
   if(!binding){unknown.push('current-fleshling-source-unobserved');continue;}
   if(board.some(e=>['BG36_320','BG36_320_G'].includes(e.cardId)&&!e.tags?.SILENCED)){
    unknown.push('discard-and-growth-trigger-order-unobserved');continue;
   }
   const currentRepeats=current.repeatCount({cards,board,playerId});
   if(currentRepeats===null){unknown.push('current-end-repeat-unobserved');continue;}
   const attack=binding.attack*currentRepeats,health=binding.health*currentRepeats;
   if(!Number.isSafeInteger(attack)||!Number.isSafeInteger(health)){unknown.push('current-fleshling-growth-overflow');continue;}
   events.push({sourceEntityId:id(source),targetEntityId:binding.targetId,attack,health,phase:'end-of-turn',scope:'observed-growth-only'});continue;
  }
  if(source.tags?.SILENCED||!texts[source.cardId])continue;
  const card=cardFor(source.cardId);
  if(card?.id!==source.cardId||card.set!=='Battlegrounds'||card.type!=='Minion'
   ||clean(card)!==texts[source.cardId]||!card.mechanics?.includes('END_OF_TURN')){
   unknown.push(`additional-end-turn-version-unverified:${id(source)}`);continue;
  }
  if(source.cardId==='BG36_114'){
   const a=source.tags?.TAG_SCRIPT_DATA_NUM_1,h=source.tags?.TAG_SCRIPT_DATA_NUM_2;
   if(![a,h].every(n=>Number.isSafeInteger(n)&&n>=0)){
    unknown.push(`end-turn-growth-live-amount-unobserved:${id(source)}`);continue;
   }
   if(board.some(e=>e.cardId==='BG36_320'&&!e.tags?.SILENCED)){
    unknown.push('discard-and-growth-trigger-order-unobserved');continue;
   }
   events.push({sourceEntityId:id(source),targetEntityId:id(board[0]),attack:a*repeats,health:h*repeats,
    phase:'end-of-turn',scope:'observed-growth-only'});
  }else{
   const count=source.cardId==='BG36_764'?2:1,accepted=Math.min(slots,count*repeats);
   slots-=accepted;generatedCards+=accepted;
   if(source.cardId==='BG36_366')unknown.push('random-magnetic-stats-unmodeled');
   if(accepted)events.push({sourceEntityId:id(source),generatedCards:accepted,phase:'end-of-turn',
    resource:source.cardId==='BG36_764'?'1费酒馆法术':'扩音机复制',scope:'known-resource-count-only'});
  }
 }
 return {events,unknown,generatedCards,recruitStateChanged:false,phase:'end-of-turn'};
}
