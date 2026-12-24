'use strict';
const _reqBattlecryRepeat = () => require('./battlecry-repeat');

const {isDeepStrictEqual:equal}=require('node:util'),tribal=require('./tribal-battlecry'),
 actorSource=require('./battlecry-replay-actor'),runtime=require('./spell-runtime-context'),current=require('../data/current-visible-state');
const gems=require('./automatic-gem-battlecry');
const SLEEPERS_EMBRACE='BG28_883';
const handUse=()=>require('./hand-known-spells');
const heldReplay=action=>action.kind==='play'&&action.cardId===SLEEPERS_EMBRACE;

function sourceFor(ctx,sourceId){
 return actorSource.findSource(ctx,sourceId)??ctx.hand?.find(e=>e.id===sourceId&&e.cardId===SLEEPERS_EMBRACE);
}
function sourceBinding(ctx,source,cardFor){
 if(source?.cardId!==SLEEPERS_EMBRACE)return actorSource.sourceBinding(ctx,source,cardFor);
 if((ctx.game?.clientBuild??ctx.clientBuild)!==260747||ctx.mode!=='solo'
  ||!current.visible(source,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})
  ||source.tags.CONTROLLER!==ctx.playerId||source.tags.COST!==0||!current.currentTag(source,'COST')
  ||handUse().definitionBound(source,{card:cardFor})?.kind!=='held-battlecry-replay')return null;
 return {entityId:source.id,cardId:source.cardId,dbfId:105266,owner:ctx.playerId,cost:0,replays:1};
}
const undead=require('./undead-player-bonus');
const undeadForecasts=new WeakMap();
function undeadForecast(ctx,target,cardFor,options){
 let cache=undeadForecasts.get(ctx);if(!cache)undeadForecasts.set(ctx,cache=new Map());
 const key=JSON.stringify([target.id,target.cardId,options.zone,options.replays]);
 if(!cache.has(key))cache.set(key,undead.forecastBattlecry(ctx,target,options.cards??gems.forCardFunction(cardFor),options));
 return cache.get(key);
}
const income=require('./deferred-gold-primary'),incomeIds=new Set(Object.keys(income.RULES).filter(cid=>income.RULES[cid].kind==='battlecry'));
const cardIds=new Set(['BG34_636t','BG34_636_Gt','BG34_637t','BG34_637_Gt',...tribal.nativeIds,...gems.IDS,...incomeIds,...undead.BATTLECRIES]);
const primary=(ctx,target,cardFor,options)=>{
 if(undead.BATTLECRIES.has(target?.cardId)){
  const f=undeadForecast(ctx,target,cardFor,options),fields=['status','context','sourceEntityId','sourceCardId','owner','count',
   'repeatSources','consumed','delta','recipients','beforeAura','undeadPlayerBonus'],expected=Object.fromEntries(fields.map(k=>[k,f[k]]));
  return f.status==='known'?{...expected,undeadExpected:expected}:f;
 }
 if(incomeIds.has(target?.cardId)){
  const e=income.source(ctx,{kind:'play',entityId:target.id,cardId:target.cardId},cardFor,options);
  return e.status==='bound'?{status:'known',recipients:[],count:e.repeatCount,repeatSources:e.repeatSources,consumed:e.consumed,deferredGoldSource:e}:e;
 }
 return gems.IDS.has(target?.cardId)?gems.forecast(ctx,target,options.cards??gems.forCardFunction(cardFor),options)
  :tribal.forecastTribalBattlecry(ctx,target,cardFor,options);
};
function inspect(ctx,sourceId,targetId,cardFor,cards=null){
 const context=runtime.stamp(ctx),source=sourceFor(ctx,sourceId),target=ctx.board?.find(e=>e.id===targetId),
  actor=source&&sourceBinding(ctx,source,cardFor);
 if(!context||!actor||sourceId===targetId||!cardIds.has(target?.cardId)||ctx.flags?.activated?.[sourceId]||!Number.isFinite(ctx.gold)||ctx.gold<actor.cost
  ||!current.visible(target,{zones:['PLAY']})||!gems.IDS.has(target.cardId)&&!tribal.nativeParameterSlots(target.cardId).every(n=>current.currentTag(target,'TAG_SCRIPT_DATA_NUM_'+n)))return null;
 const complete=tribal.fullWorldIds.has(target.cardId);
 let battlecry=complete?tribal.forecastTribalBattlecry(ctx,target,cardFor,{zone:'PLAY',replays:actor.replays,cards,primaryOnly:true})
  :primary(ctx,target,cardFor,{zone:'PLAY',replays:actor.replays,cards});
 if(complete||battlecry.status!=='known'&&(tribal.targetNativeIds.has(target.cardId)||tribal.literalTargetRules[target.cardId]?.replayOnly)){
  const contract=battlecry.status==='known-primary'?battlecry:tribal.forecastTribalBattlecry(ctx,target,cardFor,{zone:'PLAY',replays:actor.replays,cards,primaryOnly:true});
  if(contract.status==='known-primary')battlecry={...contract,randomNative:true,
   recipients:ctx.board.map(e=>({entityId:e.id,cardId:e.cardId,attack:0,health:0}))};
 }
 if(!['known','known-primary'].includes(battlecry.status)||!battlecry.recipients.length&&!battlecry.deferredGoldSource&&!battlecry.globalGrowth)return null;
 if(source.cardId===SLEEPERS_EMBRACE&&(battlecry.status!=='known'||battlecry.randomNative||battlecry.deferredGoldSource
  ||battlecry.undeadExpected||gems.IDS.has(target.cardId)||!battlecry.recipients.some(row=>row.attack>0||row.health>0)))return null;
 return {schemaVersion:1,context,sourceEntityId:sourceId,sourceCardId:actor.cardId,targetEntityId:targetId,targetCardId:target.cardId,
  actor,battlecry:gems.IDS.has(target.cardId)?gems.expectedOf(battlecry):{...battlecry,sourceCardId:target.cardId},scope:battlecry.randomNative
   ?'current native target primary; complete transition worlds required; probability unassigned':battlecry.deferredGoldSource
   ?'current owned delayed-income Battlecry; next-turn bank only, current payment separate'
   :'current owned complete untargeted growth Battlecry; primary and observed repeat entitlement'};
}
function buildCandidates({action,entity,ctx,brain,durationMs=1200,prospective=false}){
 const input={...action,cardId:entity?.cardId},held=heldReplay(input);
 if(held?prospective:!actorSource.matchesAction(input))return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const cardFor=id=>brain.card(id),bindings=new WeakMap(),expected=node=>{
   if(!bindings.has(node))bindings.set(node,inspect(node,entity.id,target,cardFor,brain.cards));return bindings.get(node);
  },initial=expected(ctx);
  if(!initial)return [];
  const actionFor=node=>{const e=expected(node);return e?{...action,cardId:entity.cardId,target,targetZone:'PLAY',
   ...(held?{spellSource:'tavern'}:actorSource.actionFields(e.actor,action)),tribalBattlecryReplayExpected:e,
   growthRouteIds:['observed-tribal-battlecry-growth'],reason:e.battlecry.deferredGoldSource
    ?'重触发当前金币战吼；支付当前费用，收入排在下一回合，不预支'
    :'重触发当前已建模成长战吼，比较费用、倍率和实际属性；到账后重算'}:null;};
  return [{action:actionFor(ctx),cost:initial.actor.cost,durationMs,utility:0,terminal:held,
   ...(held?{handEntity:entity.id,modelBoundary:'observed-battlecry-primary-before-fresh-options'}:{}),
   growthRouteIds:['observed-tribal-battlecry-growth'],actionForState:actionFor,validate:node=>!!expected(node),apply:(draft,node)=>{
    const e=expected(node);if(!e||e.actor.cost!==initial.actor.cost)return false;
    if(e.battlecry.randomNative)return applyNative(draft,node,e,brain.cards,null);
    if(e.battlecry.undeadExpected){
     const f=undeadForecast(node,node.board.find(r=>r.id===target),cardFor,{zone:'PLAY',replays:e.actor.replays,cards:brain.cards});
     if(f.status!=='known')return false;
     draft.board=structuredClone(f.board);draft.hand=structuredClone(f.hand);
     draft.globalInfo=structuredClone(f.globalInfo);draft.undeadPlayerBonus=structuredClone(f.undeadPlayerBonus);
     if(f.consumed.length)draft.trinkets=draft.trinkets.map(t=>f.consumed.some(s=>s.entityId===t.id)
      ?{...t,scriptDataNum1:0,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0}}:t);
     if(e.actor.cardId!==actorSource.HERO)draft.flags={...draft.flags,activated:{...draft.flags?.activated,[entity.id]:true}};
     draft.transitionEvents=[...(draft.transitionEvents||[]),...f.recipients.map(r=>({sourceId:String(entity.id),targetId:String(r.entityId),
      effectId:`undead-battlecry-replay:${entity.id}`,phase:'recruit',lifetime:'player-aura',attack:r.attack,health:r.health,
      benefit:r.attack+r.health,uncertainty:'deterministic'}))];
    }else if(e.battlecry.deferredGoldSource){
     income.applyIncome(draft,e.battlecry.deferredGoldSource);
     if(e.actor.cardId!==actorSource.HERO)draft.flags={...draft.flags,activated:{...draft.flags?.activated,[entity.id]:true}};
    }else if(gems.IDS.has(e.targetCardId)){
     const f=primary(node,node.board.find(r=>r.id===target),cardFor,{zone:'PLAY',replays:e.actor.replays,cards:brain.cards});
     if(f.status!=='known')return false;
     draft.board=f.board;
     if(f.consumed.length)draft.trinkets=draft.trinkets.map(t=>f.consumed.some(s=>s.entityId===t.id)
      ?{...t,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0},scriptDataNum1:0}:t);
     draft.transitionEvents=[...(draft.transitionEvents||[]),...f.recipients.map(r=>({sourceId:String(entity.id),targetId:String(r.entityId),
      effectId:`automatic-gem-replay:${entity.id}`,phase:'recruit',lifetime:'permanent',attack:r.attack,health:r.health,
      benefit:r.attack+r.health,uncertainty:'deterministic'}))];
    }else tribal.applyTribalBattlecry(draft,node,node.board.find(r=>r.id===target),cardFor,{zone:'PLAY',replays:e.actor.replays,cards:brain.cards});return true;
   }}];
 });
}
function validateAction(state,action,cardFor,cards=null){
 const ctx=runtime.fromState(state,cardFor),e=ctx&&inspect(ctx,action.entityId,action.target,cardFor,cards);
 return !!e&&(!e.battlecry.randomNative||!!action.activationNativeStatsExpected)
  &&(heldReplay(action)||actorSource.parametersMatch(action,e.actor))&&equal(e,action.tribalBattlecryReplayExpected);
}
function capture(state,action,cardFor,cards=null){
 const ctx=typeof cardFor==='function'?runtime.fromState(state,cardFor):null,source=ctx&&sourceFor(ctx,action.entityId),
  ids=[action.target,...(action.tribalBattlecryReplayExpected?.battlecry.recipients||[]).map(r=>r.entityId)];
 return {context:ctx&&runtime.stamp(ctx),watermark:state.parser?.lineNumber??null,
  ...(action.tribalBattlecryReplayExpected?.battlecry.randomNative?{sourceUse:actorSource.captureUse(state,action)}:{}),
  ...(action.tribalBattlecryReplayExpected?.battlecry.deferredGoldSource?{scheduledGold:require('./scheduled-trinket-income').observe(state)}:{}),
  ...(action.tribalBattlecryReplayExpected?.battlecry.undeadExpected?{undeadProof:undead.captureBattlecry(state,
   {undeadBattlecryExpected:action.tribalBattlecryReplayExpected.battlecry.undeadExpected},cardFor)}:{}),
  ...(heldReplay(action)?{
   handUse:handUse().captureHandUse(state,action,cardFor),
   growthSources:action.tribalBattlecryReplayExpected.battlecry.recipients.flatMap(row=>{
    const unit=state.entities.get(row.entityId);
    return [[row.attack,'ATK'],[row.health,'HEALTH']].flatMap(([gain,tag])=>gain>0?[unit?.tagSources?.[tag]??null]:[]);
   }),
  }:{}),
  expected:ctx?inspect(ctx,action.entityId,action.target,cardFor,cards):null,
  actor:source?(heldReplay(action)?sourceBinding(ctx,source,cardFor)
   :actorSource.sourceBinding(ctx,source,cardFor,{allowSpent:true})):null,
  recipientsCurrent:!!ctx&&ids.every(id=>{const e=[...ctx.board,...ctx.hand].find(r=>r.id===id);return current.visible(e,{zones:['PLAY','HAND']})
   &&['ATK','HEALTH',...(id===action.target&&!gems.IDS.has(e.cardId)?tribal.nativeParameterSlots(e.cardId).map(n=>'TAG_SCRIPT_DATA_NUM_'+n):[])]
    .every(k=>current.currentTag(e,k));})};
}
function verifyHeldReplay(action,expected,p,q,before,after){
 if(!handUse().verifyHandUse(action,expected,p?.handUse,q?.handUse,before,after))return false;
 const source=expected.actor,afterLine=q.handUse.line,beforeLine=p.handUse.line;
 return q.growthSources.every(change=>{
  if(change?.channel!=='PowerTaskList'||change.line<=beforeLine||change.line>afterLine)return false;
  const play=change.causes?.find(frame=>frame.type==='PLAY'&&frame.entityId===source.entityId
   &&frame.cardId===source.cardId&&frame.owner===source.owner&&frame.targetId===expected.targetEntityId
   &&frame.channel==='PowerTaskList'&&frame.line>beforeLine&&!q.handUse.openFrameIds.includes(frame.frameId));
  return play&&change.causes.some(frame=>frame.entityId===expected.targetEntityId&&frame.cardId===expected.targetCardId
   &&frame.owner===source.owner&&(frame.type==='POWER'||frame.type==='TRIGGER'&&frame.triggerKeyword==='BATTLECRY')
   &&frame.channel==='PowerTaskList'&&frame.line>play.line&&frame.line<=change.line&&!q.handUse.openFrameIds.includes(frame.frameId));
 });
}
function verify(action,before,after){
 const e=action.tribalBattlecryReplayExpected,p=before?.tribalBattlecryReplayProof,q=after?.tribalBattlecryReplayProof,
  a=before?.targetEntity,b=after?.targetEntity;
 const held=heldReplay(action);
 if(e?.schemaVersion!==1||(!held&&!actorSource.parametersMatch(action,e.actor))||e.sourceEntityId!==action.entityId
  ||e.sourceCardId!==action.cardId||e.targetEntityId!==action.target||!equal(e,p?.expected)
  ||!(held?verifyHeldReplay(action,e,p,q,before,after):equal(e.actor,q?.actor))
  ||!equal(e.context,p.context)||!equal(e.context,q.context)||!p.recipientsCurrent||!q.recipientsCurrent
  ||!Number.isSafeInteger(p.watermark)||!Number.isSafeInteger(q.watermark)||q.watermark<=p.watermark
  ||!Number.isFinite(before.gold)||after.gold!==before.gold-e.actor.cost)return false;
 if(e.battlecry.randomNative)return !!action.activationNativeStatsExpected
  &&(e.actor.cost>0||actorSource.verifyUse({sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,owner:e.context.playerId},p,q))
  &&[a,b].every(t=>t?.id===e.targetEntityId&&t.cardId===e.targetCardId&&t.controller===e.context.playerId
   &&t.zone==='PLAY'&&t.cardType==='MINION'&&!t.silenced&&!t.dormant)
  &&tribal.nativeParameterSlots(e.targetCardId).every(n=>{
   const previous=a.scriptData?.['TAG_SCRIPT_DATA_NUM_'+n],next=b.scriptData?.['TAG_SCRIPT_DATA_NUM_'+n];
   return tribal.balladistIds.has(e.targetCardId)&&e.actor.cost>0
    ?Number.isSafeInteger(previous)&&Number.isSafeInteger(next)&&next>=previous:previous===next;
  })
  &&_reqBattlecryRepeat().verifyRepeatSources(e.battlecry,before.tribalBattlecryModifiers,after.tribalBattlecryModifiers,
    e.context.playerId,{replays:e.actor.replays});
 if(e.battlecry.undeadExpected)return undead.verifyBattlecry({undeadBattlecryExpected:e.battlecry.undeadExpected},
  {undeadBattlecryProof:p.undeadProof},{undeadBattlecryProof:q.undeadProof},{zone:'PLAY',replays:e.actor.replays});
 if(e.battlecry.deferredGoldSource){
  const d=e.battlecry.deferredGoldSource,bank=p.scheduledGold,next=q.scheduledGold,integer=n=>Number.isSafeInteger(n)&&n>=0;
  if(d.kind!=='battlecry'||d.dueIn!==1||d.sourceEntityId!==e.targetEntityId||d.sourceCardId!==e.targetCardId
   ||!integer(bank?.nextTurnGold)||next?.nextTurnGold!==bank.nextTurnGold+d.amount||bank.playerEntityId!==next.playerEntityId
   ||[a,b].some(t=>!t||t.id!==e.targetEntityId||t.cardId!==e.targetCardId||t.controller!==e.context.playerId
    ||t.zone!=='PLAY'||t.cardType!=='MINION'||t.silenced||t.dormant)
   ||income.RULES[e.targetCardId].slot&&[a,b].some(t=>require('../data/current-script-slots').captured(t,1)!==d.amount/d.repeatCount)
   ||!_reqBattlecryRepeat().verifyRepeatSources(e.battlecry,before.tribalBattlecryModifiers,after.tribalBattlecryModifiers,
     e.context.playerId,{replays:e.actor.replays}))return false;
  action.replayedGoldReceipt={status:'scheduled-counter-confirmed',amount:d.amount,dueIn:1,currentGoldGain:0,futureIncomeConfirmed:false};return true;
 }
 if(gems.IDS.has(e.targetCardId))return _reqBattlecryRepeat().verifyRepeatSources(e.battlecry,
  before.tribalBattlecryModifiers,after.tribalBattlecryModifiers,e.context.playerId,{replays:e.actor.replays})
  &&gems.verifyGrowth(e.battlecry,before,after,a,b,{zone:'PLAY',replays:e.actor.replays});
 if(!tribal.nativeParameterSlots(e.targetCardId).every(n=>a?.scriptData?.['TAG_SCRIPT_DATA_NUM_'+n]===b?.scriptData?.['TAG_SCRIPT_DATA_NUM_'+n]))return false;
 return tribal.verifyTribalGrowth(e.battlecry,before,after,a,b,{zone:'PLAY',replays:e.actor.replays});
}
function applyNative(draft,node,expected,cards,random,{play=false}={}){
 const battlecry=play?expected:expected.battlecry;
 tribal.applyKeywordParameters(draft,battlecry,id=>cards.getCard(id,false));
 const source=draft.board.find(e=>e.id===(play?expected.sourceEntityId:expected.targetEntityId)),primary=battlecry.nativePrimary,
  keyword=tribal.literalTargetRules[source.cardId]?.keyword,
  withoutKeyword=keyword?new Set(draft.board.filter(e=>!e.tags[keyword]).map(e=>e.id)):null,
  result=require('./sdk-end-turn').project(draft,source,{cards,projectedOrder:true,random,
   primaryBattlecry:{count:battlecry.count,sourceZone:play?'HAND':'PLAY',
    ...(Object.hasOwn(primary,'demonBaitDuration')?{demonBaitDuration:primary.demonBaitDuration}:{}),
    ...(play?{entryType:primary.sourceType}:{}),
    ...(play&&primary.targetId!=null?{targetEntityId:primary.targetId}:{}),
    ...(primary.currentPair?{currentPair:primary.currentPair}:{}),...(primary.keywordReference?{keywordReference:primary.keywordReference}:{})}});
 if(result.status!=='modeled')return result;
 const priorEvents=draft.transitionEvents||[];
 draft.transitionEvents=[...priorEvents,...result.events.map((e,index)=>({sourceId:String(source.id),targetId:String(e.targetId),
  // Damage and rollback can cross the same health condition several times.
  // These are ordered changes, not conflicting reports of one retained buff.
  effectId:e.trigger==='owner-raw-health-threshold'?`native-battlecry-health-threshold:${priorEvents.length+index}`:'native-battlecry-primary',
  phase:'recruit',zone:e.zone,lifetime:e.lifetime??'permanent',cost:null,
  attack:e.attack??0,health:e.health??0,benefit:(e.attack??0)+(e.health??0),...(e.keyword?{keyword:e.keyword}:{}),
  uncertainty:'represented-world',implementation:result.implementation})),
  ...(withoutKeyword?draft.board.filter(e=>withoutKeyword.has(e.id)&&e.tags[keyword]).map(e=>({sourceId:String(source.id),targetId:String(e.id),
   effectId:'native-battlecry-primary',phase:'recruit',lifetime:'permanent',cost:null,attack:0,health:0,benefit:0,keyword,
   uncertainty:'represented-world',implementation:result.implementation})):[])];
 if(!play)draft.flags={...draft.flags,activated:{...draft.flags?.activated,[expected.sourceEntityId]:true}};
 if(!play&&tribal.balladistIds.has(expected.targetCardId)&&expected.actor.cost>0)
  draft.flags.nativeBattlecryObservationRequired='paid-balladist-current-primary-floor; spend-improvement-requires-observation';
 return result;
}
function completeNative(node,candidate,options,transition,spending){
 // All enumerated worlds begin with an isolated copy of this same input.
 // Bind once here; varying choices do not reread or revalidate the source.
 candidate={...candidate,action:candidate.actionForState?.(node)??candidate.action};
 const play=!!candidate.nativeTribalPrimary,expected=play?candidate.action.tribalBattlecryExpected:candidate.action.tribalBattlecryReplayExpected,
  targetId=play?candidate.action.entityId:expected.targetEntityId,targetCardId=play?candidate.action.cardId:expected.targetCardId,
  sdk=require('./sdk-end-turn'),frames=require('./played-dragon-growth'),
  orderUnknown=!!(spending.expected?.triggered&&spending.recipients.length),
  result=sdk.enumerate(node,targetId,{forecastBudget:options.forecastBudget,completeTransition:(ctx,random)=>{
   try{
   return transition(ctx,{...candidate,validate:undefined,tribalNativeBound:true,playedDragonBound:true,playedDragonRandom:random,spendNativeBound:true,spendNativeRandom:random,
    spendNativeFirst:orderUnknown?sdk.pickProjected([true,false],random,{probabilityKnown:false}):false,
    apply:(draft,parent)=>applyNative(draft,parent,expected,options.cards,random,{play})});
   }catch(error){if(!error.sdkBoundary)throw error;
    return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}
     :{status:'observation-boundary',reason:error.message};}
  }});
 if(result.status!=='enumerated')return {status:'unsupported',reasons:[result.reason??result.reasons?.[0]??'native-replay-complete-worlds-unavailable']};
 const results=result.worlds.map(w=>w.result),outcomes=results.flatMap(r=>r.admissibleOutcomes?.outcomes??[r.nextState]),
  includeShop=!!tribal.compositeTargetRules[targetCardId]||results.some(r=>!equal(r.nextState.shop,node.shop)),
  resilientEntityId=play&&expected.nativePrimary.selfKeywordBefore?targetId:null,
  knownIds=[...node.board,...node.hand,...(includeShop?node.shop:[])].map(e=>e.id).filter(Number.isSafeInteger),
  minimum=results.some(r=>r.status==='observation_boundary'),
  proof={schema:'activation-native-stats/v1',context:runtime.stamp(node),source:{entityId:candidate.action.entityId,cardId:candidate.action.cardId},
   knownIds,before:frames.frame(node,knownIds,null,{includeShop,resilientEntityId}),
   outcomes:outcomes.map(s=>frames.frame(s,knownIds,null,{includeShop,resilientEntityId})),minimum,includeShop,
   ...(resilientEntityId?{resilientEntityId}:{}),
   ...(tribal.heroDamageRules[targetCardId]?{heroResourcesBefore:{rawHealth:node.rawHealth,armor:node.armor},
    heroResourceOutcomes:outcomes.map(s=>({rawHealth:s.rawHealth,armor:s.armor}))}:{}),
   scope:minimum?'known-prefix-only':'represented-full-transition',sourceOrderObserved:false,
   sourceOrderMode:orderUnknown?'admissible-both':'shared-current-replay-chain',generatedTargetsAttributed:false,probabilityKnown:false};
 // The complete-world frame includes callback gains. A single world's
 // callback final totals must not bind every possible random recipient.
 const spendExpected=require('./spend-trinket-model').mergeNativeSpendExpected(node,results,spending.expected,
  results.every(r=>r.spendTrinketNativeApplied)?{
   schema:'spent-gold-native-stats/v1',context:proof.context,knownIds,includeShop,before:proof.before,outcomes:proof.outcomes,
   scope:'current-first-trigger-minimum',generatedTargetsAttributed:false,probabilityKnown:false}:null);
 return {...results[0],battlecryCallbacksExpected:undefined,activationNativeStatsExpected:proof,
  ...(spendExpected?{spendTrinketExpected:spendExpected}:{}),
  admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,
  terminalObservation:minimum||!!resilientEntityId||!!tribal.literalTargetRules[targetCardId]?.keyword,expectedCount:outcomes.length,outcomes,
  source:{scope:play?'current-native-battlecry-play':'current-native-battlecry-replay',entityId:candidate.action.entityId,cardId:candidate.action.cardId,
   actionKind:candidate.action.kind,battlecryEntityId:targetId,battlecryCardId:targetCardId,
   expectedDigest:require('node:crypto').createHash('sha256').update(JSON.stringify(proof)).digest('hex'),
   sourceOrderObserved:false,probabilityKnown:false,actualGainConfirmed:false}}};
}
module.exports={SLEEPERS_EMBRACE,heldReplay,cardIds,inspect,buildCandidates,validateAction,capture,verify,completeNative};
