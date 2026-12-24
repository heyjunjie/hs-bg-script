'use strict';
const _reqHandKnownSpells = () => require('./hand-known-spells');
const CARD='BG36_880',runtime=require('./spell-runtime-context'),equal=require('node:util').isDeepStrictEqual;
const SPELLS={
 BG36_880:{dbfId:132903,count:2,copyMealKeywords:true,schema:'current-shop-double-consume/v1',
  text:'选择一个友方恶魔，使其吞食酒馆中的2个随机随从并获得其属性值和额外关键词。',
  reason:'理性癫狂吞食当前酒馆两张牌；实际食物及额外关键词到账后重新经营'},
 BG28_607:{dbfId:110407,count:3,copyMealKeywords:false,schema:'current-shop-triple-consume/v1',
  text:'选择一个友方恶魔，使其吞食酒馆中的3个随机随从，获得其属性值。',
  reason:'腐化糕点吞食当前酒馆三张牌；实际食物及属性值到账后重新经营'}
};
const cardId=e=>e.id??e.entityId;
const mealCounts=(shopSize,casts,mealsPerCast)=>Array.from({length:casts},(_,i)=>
 Math.max(0,Math.min(mealsPerCast,shopSize-i*mealsPerCast)));
const keys=require('../data/current-bonus-keywords').KEYS;
function row(e){
 return {entityId:cardId(e),cardId:e.cardId,owner:e.tags.CONTROLLER,attack:e.tags.ATK,health:e.tags.HEALTH,
  keywords:Object.fromEntries(keys.map(k=>[k,e.tags[k]??0]))};
}
function input(ctx,sourceId,targetId,cardFor){
 const source=ctx.hand.find(e=>e.id===sourceId&&Object.hasOwn(SPELLS,e.cardId)),target=ctx.board.find(e=>e.id===targetId);
 if(!source||!target||source.tags.CONTROLLER!==ctx.playerId||target.tags.CONTROLLER!==ctx.playerId
   ||!_reqHandKnownSpells().definitionBound(source,{card:cardFor}))return null;
 const races=require('../data/current-effective-races').read(target,ctx,cardFor)?.races;
 if(!races?.some(r=>['DEMON','ALL'].includes(r)))return null;
 const meals=ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION');
 if(!meals.length||meals.some(e=>e.tags.CONTROLLER!==ctx.botPlayerId||e.tags.ZONE!=='PLAY'
   ||![e.tags.ATK,e.tags.HEALTH].every(Number.isSafeInteger)||e.tags.HEALTH<=0))return null;
 const spell=SPELLS[source.cardId];
 return {schema:spell.schema,context:runtime.stamp(ctx),sourceEntityId:sourceId,sourceCardId:source.cardId,
  targetEntityId:targetId,targetCardId:target.cardId,shopOwner:ctx.botPlayerId,target:row(target),meals:meals.map(row),
  count:Math.min(spell.count,meals.length)};
}
// Compare the proven retained axes before resolving a randomly selected meal.
// Each axis is bounded independently, even when its minima come from different
// meals. No particular offer, keyword, or generated card is credited.
function guaranteedPrimary(base,source,expected,brain,castStates){
 const target=base.board.find(e=>e.id===expected.targetEntityId);
 if(!target||![target.tags.ATK,target.tags.HEALTH].every(Number.isSafeInteger))return null;
 const before=new Map(expected.meals.map(e=>[e.entityId,e])),stages=[];
 let remaining=before.size;
 for(const state of castStates){
  const count=Math.min(SPELLS[source.cardId].count,remaining);
  if(!count){stages.push({count:0,attack:0,health:0});continue;}
  const bound=require('./end-turn-shop-consume').bind(state,source,brain.cards,
   {activation:{spell:true},targetId:expected.targetEntityId});
  if(!bound?.recipientIds?.length)return null;
  const meals=state.shop.filter(e=>e.tags.CARDTYPE==='MINION').map(row);
  if(meals.length!==before.size||meals.some(m=>m.cardId!==before.get(m.entityId)?.cardId))return null;
  const shift=key=>Math.min(...meals.map(m=>m[key]-before.get(m.entityId)[key]))*bound.factor
   +bound.claws.reduce((sum,claw)=>sum+claw[key],0);
  stages.push({count,attack:shift('attack'),health:shift('health')});
  remaining-=count;
 }
 const count=before.size-remaining;
 if(!count)return null;
 const axis=key=>expected.meals.map(e=>e[key]).sort((a,b)=>a-b).slice(0,count).reduce((sum,n)=>sum+n,0)
  +stages.reduce((sum,s)=>sum+s[key]*s.count,0);
 const attack=axis('attack'),health=axis('health'),
  floor={targetId:target.id,attack:target.tags.ATK+attack,health:target.tags.HEALTH+health};
 return {floor,attack,health,draft:{...base,
  board:base.board.map(e=>e.id!==target.id?e:{...e,tags:{...e.tags,ATK:floor.attack,HEALTH:floor.health}}),
  shop:base.shop.filter(e=>e.tags.CARDTYPE!=='MINION')}};
}
function preview(node,source,targetId,brain,forecastBudget){
 const expected=input(node,source.id,targetId,id=>brain.card(id));if(!expected)return null;
 const stages=[];
 const callbacks=require('./effect-transition').forecastSpellWithBoardTriggers(node,{kind:'cast-callbacks-only'},targetId,
  id=>brain.card(id),source,{cards:brain.cards,forecastBudget,afterGuideCast:state=>{stages.push(state);return {nextState:state};}});
 const castCount=callbacks.requestedCastCount??callbacks.castCount??1,
  repeats=castCount>1?{castCount,countsByCast:mealCounts(expected.meals.length,castCount,SPELLS[source.cardId].count)}:{};
 if(callbacks.status!=='deterministic')return {expected:{...expected,...repeats,primaryOrderUnknown:true},
  worlds:null,reason:'consume-cast-callback-order-requires-observation'};
 const native=require('./sdk-end-turn'),base=callbacks.nextState;
 const guide=require('./guide-spell-growth').spellExpectation(callbacks,node,source,targetId),
  guideFields=(guide.sources.length||guide.recipients.length)&&!guide.recipients.some(e=>e.zone==='shop')?{guide}:{},
  guaranteed=stages.length===castCount?guaranteedPrimary(base,source,expected,brain,stages):null;
 if(castCount>1){
  return {expected:{...expected,...repeats,...(guaranteed?{guaranteedStats:guaranteed.floor}:{primaryOrderUnknown:true})},
   guaranteed,reason:guaranteed?'consume-current-stat-floor-awaits-actual-meals':'consume-cast-callback-order-requires-observation'};
 }
 if(forecastBudget&&guaranteed&&expected.meals.length>expected.count){
  return {expected:{...expected,guaranteedStats:guaranteed.floor},guaranteed,...guideFields,
   reason:'consume-current-stat-floor-awaits-actual-meals'};
 }
 const worlds=native.enumerate(base,source.id,{cards:brain.cards,forecastBudget,completeTransition:(draft,random)=>{
  const result=native.project(draft,draft.hand.find(e=>e.id===source.id),{cards:brain.cards,projectedOrder:true,random,
   primaryConsume:{spell:true,targetId}});
  return {...result,nextState:draft};
 }});
 if(worlds.status!=='enumerated'&&guaranteed)return {expected:{...expected,guaranteedStats:guaranteed.floor},
  guaranteed,...guideFields,reason:'consume-current-stat-floor-awaits-actual-meals'};
 if(worlds.status!=='enumerated')return {expected:{...expected,primaryOrderUnknown:true},worlds:null,reason:worlds.reason||worlds.status};
 expected.outcomes=worlds.worlds.map(w=>{
  const removed=expected.meals.filter(e=>!w.draft.shop.some(s=>s.id===e.entityId)).map(e=>e.entityId);
  return {removed,target:row(w.draft.board.find(e=>e.id===targetId))};
 });
 return {expected,worlds:worlds.worlds,guaranteed,...guideFields,reason:'consumed-identities-and-result-require-observation'};
}
function buildCandidates({ctx,brain,action,entity,durationMs=900,forecastBudget,prospective=false}){
 const cardFor=id=>brain.card(id);
 return [...new Set(action.targets||[])].flatMap(targetId=>{
  const cache=new WeakMap(),at=node=>{
   if(cache.has(node))return cache.get(node);
   const source=node.hand.find(e=>e.id===entity.id),r=source&&preview(node,source,targetId,brain,forecastBudget);
   cache.set(node,r);return r;
  },bind=node=>{
   const r=at(node);if(!r)return null;
   const a={...action,cardId:r.expected.sourceCardId,target:targetId,consumeSpellExpected:r.expected,
    ...(r.guide?{guideSpellExpected:r.guide}:{}),spellSource:'tavern',
    reason:SPELLS[r.expected.sourceCardId].reason},
    live=require('./spell-action-preflight').terminalBinding(a,node,cardFor,{cards:brain.cards});
   return live?{...a,terminalCastExpected:live}:null;
  },initial=bind(ctx);if(!initial)return [];
  const applyWorld=(draft,node,world)=>{
   const owned=new Set(node.hand.map(e=>e.id));
   for(const name of ['board','shop','globalInfo','globalInfoKnownFields','deity','trinkets','questEntities','questRewardEntities'])
    if(world.draft[name]!==undefined)draft[name]=structuredClone(world.draft[name]);
   draft.hand=world.draft.hand.filter(e=>e.id!==entity.id&&owned.has(e.id)).map(e=>structuredClone(e));
   draft.flags={...draft.flags,consumeSpellObservationRequired:true};
   return true;
  };
  const root=at(ctx),floor=root.guaranteed,
   durationForAction=a=>a.consumeSpellExpected.castCount>1
    ?require('./bounty-repeat').physicalPlayMs(a.consumeSpellExpected.castCount,durationMs):durationMs;
  const c={action:initial,actionForState:bind,handEntity:entity.id,cost:0,utility:0,
   durationMs:durationForAction(initial),durationForAction,minimumDurationMs:durationMs,forecastOnly:prospective,terminal:true,
   ...(floor?{knownClosingBoardGain:true,currentPrimaryOrderHint:{sourceEntityId:entity.id,sourceCardId:entity.cardId,
    targetEntityId:targetId,targetCardId:root.expected.targetCardId,attack:floor.attack,health:floor.health}}:{}),
   validate:node=>!!bind(node),modelBoundary:root.reason,
   apply:(draft,node)=>{
    const r=at(node);if(!r)return false;
    if(r.worlds?.length===1)return applyWorld(draft,node,r.worlds[0]);
    return !r.guaranteed||applyWorld(draft,node,r.guaranteed);
   }};
  if(at(ctx).worlds)c.boundedOutcomesFor=(node,{transition}={})=>{
   const r=at(node),a=bind(node);if(!r?.worlds||!a||!transition)return null;
   return {scope:'admissible-not-probabilistic',expectedCount:r.worlds.length,outcomeAt:i=>{
    const world=r.worlds[i];if(!world)return null;
    const next=transition({...c,action:a,consumeOutcomeBound:true,apply:(draft,parent)=>applyWorld(draft,parent,world)});
    return ['known','observation_boundary'].includes(next.status)?next.nextState:null;
   }};
  };
  return [c];
 });
}
function validate(state,action,cardFor,cards=null){
 const ctx=runtime.fromState(state,cardFor),e=action.consumeSpellExpected;
 if(!ctx||!e)return false;
 const {outcomes,primaryOrderUnknown,guaranteedStats,castCount,countsByCast,...binding}=e;
 if(!equal(input(ctx,action.entityId,action.target,cardFor),binding))return false;
 if(castCount==null)return true;
 const spell=ctx.hand.find(row=>row.id===action.entityId),forecast=preview(ctx,spell,action.target,
  {card:cardFor,cards:cards??{getCard:cardFor}},{now:()=>0,deadline:1});
 return forecast?.expected.castCount===castCount&&equal(forecast.expected.countsByCast,countsByCast)
  &&(!guaranteedStats||equal(forecast.expected.guaranteedStats,guaranteedStats));
}
function capture(state,action,cardFor,rows){
 const e=action.consumeSpellExpected;
 return {use:_reqHandKnownSpells().captureHandUse(state,action,cardFor),
  shop:rows.filter(({tags:t})=>t.CONTROLLER===e.shopOwner&&t.ZONE==='PLAY'&&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE))
   .map(({id,cardId,tags})=>({entityId:id,cardId,position:tags.ZONE_POSITION})).sort((a,b)=>a.position-b.position),
  frames:structuredClone(state.parser.lifeResourceLedger().identityFrames.filter(
   f=>f.type==='POWER'&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId)),
  meals:e.meals.map(m=>({entityId:m.entityId,zone:state.entities.get(m.entityId)?.tags.ZONE,
   transitions:structuredClone(state.entities.get(m.entityId)?.zoneTransitions||[])}))};
}
function verify(action,before,after){
 if(action.consumeSpellReceipt)delete action.consumeSpellReceipt;
 const e=action.consumeSpellExpected,p=before.consumeSpellProof,q=after.consumeSpellProof;
 if(!e||!p||!q||!_reqHandKnownSpells().verifyHandUse(action,e,p.use,q.use,before,after))return false;
 const sourceFrame=f=>f.type==='POWER'&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId
  &&f.owner===e.context.playerId&&f.targetId===e.targetEntityId&&f.channel==='PowerTaskList'&&f.line>p.use.line
  &&!q.use.openFrameIds.includes(f.frameId);
 const arrivals=q.meals.flatMap(m=>m.transitions.filter(t=>t.from==='PLAY'&&t.to==='REMOVEDFROMGAME'
  &&t.channel==='PowerTaskList'&&t.line>p.use.line&&t.line<=q.use.line).flatMap(t=>{
   const frame=t.causes?.findLast(sourceFrame);return frame?[{entityId:m.entityId,frameId:frame.frameId,line:t.line}]:[];
  }));
 const counts=e.countsByCast??[e.count];
 if(arrivals.length!==counts.reduce((sum,n)=>sum+n,0)||new Set(arrivals.map(r=>r.entityId)).size!==arrivals.length)return false;
 const frames=(q.frames||[]).filter(f=>sourceFrame(f)&&f.completed&&f.completedAtSource?.channel==='PowerTaskList'
  &&f.completedAtSource.line<=q.use.line).sort((a,b)=>a.line-b.line);
 const appliedCasts=frames.map(f=>({frameId:f.frameId,removed:arrivals.filter(r=>r.frameId===f.frameId)
  .sort((a,b)=>a.line-b.line).map(r=>r.entityId)}));
 if(appliedCasts.length!==counts.length||appliedCasts.some((f,i)=>f.removed.length!==counts[i]))return false;
 const proof=require('./consume-attachment'),appliedMeals=frames.map((frame,i)=>proof.spellAppliedMeals(frame,appliedCasts[i].removed,
  e.shopOwner,SPELLS[e.sourceCardId].copyMealKeywords));
 if(appliedMeals.some(m=>!m))return false;
 const consumed=e.meals.filter(m=>arrivals.some(r=>r.entityId===m.entityId));
 const target=after.targetEntity;
 if(target?.id!==e.targetEntityId||target.cardId!==e.targetCardId||target.controller!==e.context.playerId||target.zone!=='PLAY')return false;
 const keywordFields={TAUNT:'taunt',DIVINE_SHIELD:'divineShield',REBORN:'reborn',WINDFURY:'windfury',VENOMOUS:'venomous',STEALTH:'stealth'};
 if(['attack','health'].some(axis=>!Number.isSafeInteger(target[axis])||target[axis]<e.target[axis]+appliedMeals.reduce((sum,m)=>sum+m[axis],0))
  ||appliedMeals.some(cast=>cast.keywords.some(k=>!target[keywordFields[k]])))return false;
 const removedIds=consumed.map(m=>m.entityId).sort((a,b)=>a-b);
 const match=e.outcomes?.find(o=>equal(o.removed.slice().sort((a,b)=>a-b),removedIds)
  &&target.attack>=o.target.attack&&target.health>=o.target.health
  &&keys.every(k=>!o.target.keywords[k]||target[keywordFields[k]]));
 if(e.outcomes&&!match)return false;
 if(e.guaranteedStats&&(!(target.attack>=e.guaranteedStats.attack)||!(target.health>=e.guaranteedStats.health)))return false;
 if(action.guideSpellExpected&&!require('./guide-spell-growth').verifyGuideSpell(action,before,after))return false;
 // Claws can advance the same cumulative mark inside a nested trigger. The
 // per-meal receipt keeps both contributions without treating the delta as one source.
 const attachmentGains=appliedMeals.some(cast=>cast.meals.some(meal=>meal.claws?.length))
  ?[]:proof.spellAttachmentGains(frames,appliedCasts);
 action.consumeSpellReceipt={sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,targetEntityId:e.targetEntityId,
  consumed:consumed.map(m=>e.meals.find(e=>e.entityId===m.entityId)),
  ...(e.castCount?{casts:appliedCasts}:{}),appliedMeals,
  retainedMealIds:q.meals.filter(m=>m.zone==='PLAY').map(m=>m.entityId),
  retainedShop:q.shop.filter(row=>p.shop.some(prior=>prior.entityId===row.entityId&&prior.cardId===row.cardId)),
  ...(attachmentGains.length?{attachmentGains}:{}),
  targetAfter:{attack:target.attack,health:target.health},
  ...(match?{projectedObservedOutcome:match}:{}),replacementShop:'none-predicted; refresh requires its own observation',
  scope:'source-bound food removal and current recipient; callback gains tracked separately'};
 return true;
}
module.exports={CARD,SPELLS,input,preview,buildCandidates,validate,capture,verify};

