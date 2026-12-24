'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modUtil = require('node:util');
const {present}=require('../data/observed-values');
const plain=s=>typeof s==='string'?s.replace(/<[^>]*>/g,'').replace(/\s/g,''):'';
const rule='战吼：选择一个友方恶魔，使其吞食酒馆中的一个随从，获得其属性值。';
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const consumeProjections=new WeakMap();

// A lower bound over the CURRENT shop, never an assumed random draw. The
// consumed identity and every following action require a new real snapshot.
function consumeLowerBound(node,source,targetId,cardFor,service=null,{forecastBudget=null}={}){
 const expired=()=>forecastBudget&&forecastBudget.now('mindmuck.consume-floor')>=forecastBudget.deadline;
 if(expired())return null;
 const held=node.hand?.find(e=>e.id===source?.id&&e.cardId===source?.cardId),card=held&&cardFor(held.cardId),owner=node.playerId,
  golden=held?.cardId==='BG23_357_G',text=golden?rule.replace('获得其属性值','获得其双倍属性值'):rule,factor=golden?2:1;
 if(!['BG23_357','BG23_357_G'].includes(held?.cardId)||card?.id!==held.cardId||card.type!=='Minion'||card.set!=='Battlegrounds'
  ||!card.mechanics?.includes('BATTLECRY')||plain(card.text)!==text
  ||held.tags?.CARDTEXT!=null&&plain(held.tags.CARDTEXT)!==text
  ||!Number.isSafeInteger(owner)||owner<=0||held.tags?.CONTROLLER!==owner||held.tags?.ZONE!=='HAND'
  ||held.tags?.CARDTYPE!=='MINION'||require('./copy-eligibility').copyEligibility(held,cardFor).golden!==golden
  ||held.tags.SILENCED||held.tags.DORMANT)return null;
 const self=targetId===held.id,target=self?held:node.board?.find(e=>e.id===targetId),tc=target&&cardFor(target.cardId),
  effective=target&&require('../data/current-effective-races').read(target,node,cardFor),races=effective?.races??tc?.races??[];
 if(!target||target.tags?.CONTROLLER!==owner||target.tags?.ZONE!==(self?'HAND':'PLAY')
  ||target.tags.CARDTYPE!=='MINION'||target.tags.DORMANT||!races.some(r=>['DEMON','ALL'].includes(r))
  ||!integer(target.tags.ATK)||!integer(target.tags.HEALTH)||target.tags.HEALTH<=0
  ||target.tags.DAMAGE!=null&&target.tags.DAMAGE!==0)return null;
 const shop=(node.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION');
 if(!shop.length||new Set(shop.map(e=>e.id)).size!==shop.length||shop.some(e=>
  !Number.isSafeInteger(e.id)||e.id<=0||e.tags.ZONE!=='PLAY'||e.tags.CONTROLLER===owner
  ||!Number.isSafeInteger(e.tags.CONTROLLER)||!integer(e.tags.ATK)||!integer(e.tags.HEALTH)||e.tags.HEALTH<=0))return null;
 let attack=factor*Math.min(...shop.map(e=>e.tags.ATK)),health=factor*Math.min(...shop.map(e=>e.tags.HEALTH));
 if(!integer(target.tags.ATK+attack)||!integer(target.tags.HEALTH+health))return null;
 const expected={kind:'consume-tavern-minion-lower-bound',sourceCardId:held.cardId,sourceEntityId:held.id,
  targetEntityId:target.id,targetCardId:target.cardId,controller:owner,duration:'permanent',attack,health,
  observedShopIds:shop.map(e=>e.id),scope:'current-visible-shop-minimum-not-random-identity'};
 const cards=service??require('./automatic-gem-battlecry').forCardFunction(cardFor),
  projected=require('./state-semantics').makeSearchState(node);
 projected.hand=projected.hand.filter(e=>e.id!==held.id);
 projected.board.push({...held,tags:{...held.tags,ZONE:'PLAY',ZONE_POSITION:projected.board.length+1}});
 const binding=require('./end-turn-shop-consume').bind(projected,projected.board.at(-1),cards,{targetId});
 if(!binding?.recipientIds.length)return expected;
 const repeat=require('./battlecry-repeat').battlecryRepeats(node,cardFor,{source:held}),count=repeat.status==='known'?repeat.count:1;
 const result=require('./sdk-end-turn').enumerate(projected,held.id,{cards,projectedOrder:true,consumeBattlecry:{targetId,count},forecastBudget});
 if(result.reason==='sdk-outcome-time-budget'||expired())return null;
 if(result.status!=='enumerated'||!result.worlds.length)return {...expected,unpriced:[result.reason||result.status]};
 const targets=result.worlds.map(w=>w.draft.board.find(e=>e.id===targetId));
 attack=Math.min(...targets.map(e=>e.tags.ATK))-target.tags.ATK;health=Math.min(...targets.map(e=>e.tags.HEALTH))-target.tags.HEALTH;
 if(![attack,health].every(integer))return expected;
 const bound={...expected,attack,health,scope:'fixed-SDK-target-guaranteed-floor',context:_reqSpellRuntimeContext().stamp(node),
  minimumMeals:Math.min(count,shop.length),...(effective?.modifier?{effectiveTargetType:effective}:{}),
  ...(repeat.status==='known'?{repeatExpected:{count:repeat.count,repeatSources:repeat.sources,consumed:repeat.consumed}}:{}),
  sdkOutcomeCount:result.worlds.length,keywords:['TAUNT','DIVINE_SHIELD','REBORN','WINDFURY','VENOMOUS','POISONOUS','STEALTH']
   .filter(k=>!present(target.tags[k])&&targets.every(e=>present(e.tags[k]))),
  modifierSources:binding.claws.map(e=>({entityId:e.id??e.entityId,cardId:e.cardId,attack:e.attack,health:e.health})),
  unpriced:[...(repeat.status==='known'?[]:[repeat.reason]),'non-target callbacks and generated resource identity require fresh observation']};
 // Reuse the complete primary worlds rather than leaving eaten food in the
 // shop for another end-turn forecast. Statue callbacks already belong to
 // this SDK; retain their known capacity, never their unobserved hand IDs.
 const retainedHand=new Set(projected.hand.map(e=>e.id)),equal=_modUtil.isDeepStrictEqual,
  generated=w=>w.draft.hand.filter(e=>!retainedHand.has(e.id)),arrivalsOf=w=>{
   const counts=new Map();for(const e of generated(w))counts.set(e.resourceSourceId,(counts.get(e.resourceSourceId)||0)+1);
   return [...counts].sort(([a],[b])=>a-b).map(([entityId,count])=>({entityId,cardId:'BG32_MagicItem_902',count}));
  },arrivals=arrivalsOf(result.worlds[0]);
 if(result.worlds.every(w=>equal(arrivalsOf(w),arrivals)&&generated(w).every(e=>e.resourceFamily==='tavern-spell'
   &&e.sdkArrivalCallbacksApplied===true&&binding.statues.some(s=>(s.id??s.entityId)===e.resourceSourceId)))){
  bound.outcomeCount=result.worlds.length;
  bound.selection=result.worlds.length>1?'admissible-not-probabilistic':'deterministic';
  if(arrivals.length)bound.arrivals=arrivals;
  consumeProjections.set(bound,result);
 }
 return bound;
}
function consumeCandidate({entity,action,ctx,brain,durationMs,forecastOnly=false,fixedTargetId=null,forecastBudget=null}){
 const cardFor=id=>brain.card(id),forecasts=new Map();
 const inspectTarget=(node,targetId,options={})=>{
  const budget=options.forecastBudget;
  if(budget&&budget.now('mindmuck.consume-binding')>=budget.deadline)return null;
  // The same bound candidate is read by the action, validation and transition
  // stages. Reuse only identical facts in this decision, never a timed-out
  // partial enumeration or a forecast for the next observed action.
  const key=targetId+'|'+require('./state-semantics').hashSearchState(node);
  if(forecasts.has(key))return forecasts.get(key);
  const expected=consumeLowerBound(node,entity,targetId,cardFor,brain.cards,options);
  if(expected){forecasts.set(key,expected);if(forecasts.size>16)forecasts.delete(forecasts.keys().next().value);}
  return expected;
 };
 const bind=(node,options={})=>{
  const targets=[...node.board,...(node.hand.some(e=>e.id===entity.id)&&(forecastOnly||(action.targets||[]).includes(entity.id))?[entity]:[])]
   .filter(e=>forecastOnly||(action.targets||[]).includes(e.id))
   .filter(e=>fixedTargetId==null||e.id===fixedTargetId)
   .map(e=>({e,expected:inspectTarget(node,e.id,options)}))
   .filter(x=>x.expected).sort((a,b)=>brain.boardKeepValue(b.e,node)-brain.boardKeepValue(a.e,node));
  const best=targets[0];return best?{...action,cardId:entity.cardId,target:best.e.id,position:node.board.length,
   targetBuffExpected:best.expected,reason:'打出心灵泥魔：比较当前食物、饰品及完整结果的保证成长，到账后重新规划'}:null;
 };
 const initial=bind(ctx,{forecastBudget});if(!initial)return null;
 const applyPrimary=(draft,node,expected,world)=>{
  for(const key of ['board','hand','shop','deity','globalInfo','trinkets','questEntities','questRewardEntities'])
   draft[key]=structuredClone(world.draft[key]);
  if(expected.arrivals?.length){
   const owned=new Set(node.hand.map(e=>e.id));draft.hand=draft.hand.filter(e=>owned.has(e.id));
   draft.flags={...draft.flags,consumePayoutObservationRequired:{expected}};
  }
  if(expected.repeatExpected?.consumed.length)draft.trinkets=(draft.trinkets||[]).map(t=>expected.repeatExpected.consumed.some(s=>s.entityId===(t.id??t.entityId))
   ?{...t,scriptDataNum1:0,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0}}:t);
  draft.transitionEvents=[...(draft.transitionEvents||[]),...world.events.map((event,i)=>({...event,
   sourceId:String(entity.id),targetId:String(event.targetId),effectId:'recruit-consume:'+i,phase:'recruit',
   lifetime:event.lifetime??'permanent',benefit:(event.attack||0)+(event.health||0),uncertainty:'deterministic'}))];
  return true;
 };
 const candidate={action:initial,cost:0,durationMs,handEntity:entity.id,addBoard:entity,terminal:true,
  modelBoundary:'consume-identity-requires-fresh-observation',capacityBattlecry:true,
  actionForState:bind,validate:node=>!!bind(node),apply:(draft,node)=>{
   const a=bind(node);if(!a)return false;const e=a.targetBuffExpected;
   const worlds=consumeProjections.get(e)?.worlds;
   if(worlds)return applyPrimary(draft,node,e,worlds[0]);
   draft.board=draft.board.map(unit=>unit.id===e.targetEntityId?{...unit,tags:{...unit.tags,
    ATK:unit.tags.ATK+e.attack,HEALTH:unit.tags.HEALTH+e.health}}:unit);
   draft.transitionEvents=[...(draft.transitionEvents||[]),{sourceId:String(entity.id),targetId:String(e.targetEntityId),
    effectId:'observed-shop-consume-lower-bound',phase:'recruit',lifetime:'permanent',
    attack:e.attack,health:e.health,benefit:null,uncertainty:'current-shop-lower-bound'}];
   if(e.keywords?.length)draft.board=draft.board.map(unit=>unit.id===e.targetEntityId?{...unit,tags:{...unit.tags,
    ...Object.fromEntries(e.keywords.map(k=>[k,1]))}}:unit);
   if(e.repeatExpected?.consumed.length)draft.trinkets=(draft.trinkets||[]).map(t=>e.repeatExpected.consumed.some(s=>s.entityId===(t.id??t.entityId))
    ?{...t,scriptDataNum1:0,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0}}:t);
   return true;
  }};
 if(consumeProjections.has(initial.targetBuffExpected))candidate.boundedOutcomesFor=(node,{transition}={})=>{
  const action=bind(node),expected=action?.targetBuffExpected,result=expected&&consumeProjections.get(expected);
  if(expected?.selection!=='admissible-not-probabilistic'||!result||!transition)return null;
  return {scope:'admissible-not-probabilistic',expectedCount:result.worlds.length,outcomeAt:i=>{
   const world=result.worlds[i];if(!world)return null;
   const next=transition({...candidate,action,consumeOutcomeBound:true,
    apply:(draft,parent)=>applyPrimary(draft,parent,expected,world)});
   return ['known','observation_boundary'].includes(next.status)?next.nextState:null;
  }};
 };
 return candidate;
}
function consumeCandidates(args){
 const ids=args.forecastOnly?[...args.ctx.board.map(e=>e.id),args.entity.id]:args.action.targets||[];
 return [...new Set(ids)].map(fixedTargetId=>consumeCandidate({...args,fixedTargetId})).filter(Boolean);
}
function capacityPairPlanAllowed(plan,{handSize,boardSize,handMax=10,boardMax=7,remainingMs,legal=[],operatingCycle=false}={}){
 const matchingCycle=operatingCycle&&require('./operating-cycle').operatingCycleMatches(plan);
 const admissible=matchingCycle&&require('./engine-transition').completeAdmissiblePrefix(plan);
 const powers=plan?.steps?.some(a=>['activate','heroPower'].includes(a.kind));
 const purchases=plan?.steps?.some(a=>a.kind==='buy');
 const positioning=plan?.steps?.some(a=>a.kind==='move');
 const proof=plan?.foundationProof;
 // Only the bound operating line can extend the old sell/play exception.
 // Known rows must pay every power and close the same observed capacities.
 // A source can be deployed by this line or already owned in its initial
 // observation; selling it cannot preserve that initial-source entitlement.
 const knownResourceCycle=(powers||purchases||positioning)&&matchingCycle&&plan.operatingCycle.executable===true
  &&proof?.closed===true&&proof.initial?.boardSize===boardSize&&proof.initial?.handSize===handSize
  &&Number.isFinite(proof.initial.gold)&&proof.initial.gold>=0&&proof.boardMax===boardMax&&proof.handMax===handMax
  &&proof.steps?.length===plan.steps.length&&proof.steps.every(row=>(row.known===true||row.known==='bounded'&&admissible)
   &&Number.isFinite(row.gainGold)&&row.gainGold>=0)
  &&plan.steps.every((step,i)=>{
   if(!['activate','heroPower'].includes(step.kind))return true;
   const previous=plan.steps.slice(0,i).findLast(a=>a.entityId===step.entityId&&['play','sell'].includes(a.kind)),
    current=!previous&&plan.operatingCycle.currentPowerSources?.find(s=>s.kind===step.kind
     &&s.entityId===step.entityId&&s.cardId===step.cardId&&s.cost===proof.steps[i].cost);
   if(step.kind==='heroPower')return !!current;
   return require('../data/activated-effects').activationProfile(step.cardId)?.kind===step.activation?.kind
    &&typeof step.activation?.kind==='string'&&Number.isFinite(step.activation.cost)&&step.activation.cost>=0
    &&proof.steps[i].cost===step.activation.cost&&(previous?.kind==='play'||!!current);
  })
  &&require('./candidate-portfolio').validateClosedPrefix(plan,{remainingMs,legal,commitmentAvailable:true}).eligible;
 return (handSize>=handMax||matchingCycle)&&boardSize===boardMax&&plan?.diagnosticOnly!==true&&plan?.firstAction?.kind==='sell'
  &&legal.some(a=>a.kind==='sell'&&a.entityId===plan.firstAction.entityId)
  &&plan.completion?.closed===true&&!plan.completion.obligations?.length
  &&Number.isFinite(plan.score)&&plan.score>0&&plan.steps?.length>=2
  &&(matchingCycle||plan.scoreBreakdown?.tempo==null||plan.scoreBreakdown.tempo>0||(plan.scoreBreakdown.growth??0)>0)
  &&plan.steps.slice(1).some(a=>a.kind==='play')&&plan.resourceOutcome?.boardSize>=boardSize
  &&plan.steps.every(a=>['sell','play'].includes(a.kind)||['buy','move','activate','heroPower'].includes(a.kind)&&knownResourceCycle)
  &&(plan.resourceOutcome?.handSize+(plan.resourceOutcome?.protectedHandRelease?.reservedSlots??0)
   +(plan.resourceOutcome?.protectedHandRelease?.concurrentReservedSlots??0)<handSize
   ||matchingCycle&&plan.operatingCycle.modeledRetainedStatGain>0)&&Number.isFinite(remainingMs)
  &&Number.isFinite(plan.estimatedDurationMs)&&plan.estimatedDurationMs+600<=remainingMs;
}
function verifyConsumeLowerBound(action,before,after){
 const e=action.targetBuffExpected,a=before?.entity,b=after?.entity,shop=before?.shopStats,ids=e?.observedShopIds;
 const enhanced=e?.scope==='fixed-SDK-target-guaranteed-floor',factor=action.cardId==='BG23_357_G'?2:1;
 if(enhanced&&(!_modUtil.isDeepStrictEqual(e,before.consumeBattlecryExpected)
  ||!_reqSpellRuntimeContext().receiptMatches(e.context,before,after,{required:true})))return false;
 if(e.repeatExpected&&!require('./battlecry-repeat').verifyRepeatSources(e.repeatExpected,
  before.consumeRepeatSources,after.consumeRepeatSources,e.controller))return false;
 if(e?.kind!=='consume-tavern-minion-lower-bound'||action.kind!=='play'||!['BG23_357','BG23_357_G'].includes(action.cardId)
  ||e.sourceCardId!==action.cardId||e.sourceEntityId!==action.entityId||a?.id!==action.entityId
  ||a.cardId!==action.cardId||a.zone!=='HAND'||a.cardType!=='MINION'||(factor===2?Number(a.premium)!==1:Number(a.premium)===1)||a.silenced
  ||!b||b.id!==a.id||b.cardId!==a.cardId||b.zone!=='PLAY'||b.cardType!=='MINION'||b.controller!==a.controller
  ||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||!shop||!after?.shopStats
  ||Object.keys(shop).length!==ids.length||ids.some(id=>!Number.isSafeInteger(id)||!Array.isArray(shop[id])
   ||shop[id].length!==2||!shop[id].every(integer)||shop[id][1]<=0)
  ||!enhanced&&(e.attack!==factor*Math.min(...ids.map(id=>shop[id][0]))||e.health!==factor*Math.min(...ids.map(id=>shop[id][1])))
  ||ids.filter(id=>!Object.hasOwn(after.shopStats,id)).length<(e.minimumMeals??1))return false;
 const p=before.consumeBattlecryObservation,q=after.consumeBattlecryObservation;
 if(p&&q){
  const capture=require('./consume-attachment'),removed=ids.filter(id=>!Object.hasOwn(after.shopStats,id)),
   casts=q.frames.filter(f=>f.line>p.line&&f.completedAtSource.line<=q.line&&f.targetId===action.target)
    .map(f=>({frameId:f.frameId,meals:capture.groupMeals(f,{owner:e.controller,shopOwner:p.shopOwner,
     recipientIds:[action.target],mealIds:f.consumeGroup.meals.map(m=>m.mealEntityId),factor})})),
   meals=casts.flatMap(c=>c.meals),unique=new Set(meals.map(m=>m.mealEntityId));
  if(casts.length&&casts.every(c=>c.meals.length)&&meals.length===removed.length&&unique.size===removed.length
   &&removed.every(id=>unique.has(id))&&(!e.modifierSources||capture.sameClaws(meals,e.modifierSources)))
   action.consumeBattlecryReceipt={sourceEntityId:action.entityId,sourceCardId:action.cardId,targetEntityId:action.target,casts};
 }
 return true;
}
function captureConsume(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),source=ctx?.hand.find(e=>e.id===action.entityId);
 return ctx&&source?consumeLowerBound(ctx,source,action.target,cardFor):null;
}
function validateConsume(state,action,cardFor){return _modUtil.isDeepStrictEqual(action.targetBuffExpected,captureConsume(state,action,cardFor));}
module.exports={consumeLowerBound,consumeCandidate,consumeCandidates,capacityPairPlanAllowed,verifyConsumeLowerBound,captureConsume,validateConsume};
