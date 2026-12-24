'use strict';
const _reqSewerActivation = () => require('./sewer-activation');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqDataCurrentActivity = () => require('../data/current-activity');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqRallyReplay = () => require('./rally-replay');
const _reqActivationModel = () => require('./activation-model');
const { activationProfile,activationRuntime } = require('../data/activated-effects');
const { stepsFor } = _reqActivationModel();
const { tyraelParameters,tyraelCardMatches } = require('./plan-commitment');
const funded=require('./funded-activation');
const gemPayout=require('./activation-gem-payout'),spellPayout=require('./activation-spell-payout');
const deferredIds=new Set([...require('./consume-activation').IDS,...require('./tavern-steal').IDS,...require('./sewer-activation').IDS,...require('./sewer-activation').TAVERN_IDS,
 ...[...gemPayout.IDS].filter(id=>!activationProfile(id)?.clientBuild),...spellPayout.IDS,...require('./activation-random-resource').IDS]);
const discardIds=new Set(['BG36_099','BG36_311','BG36_300','BG36_312','BG28_582'].flatMap(id=>[id,id+'_G']));
const nextPurchaseIds=new Set(['BG36_180','BG36_180_G']);
const incomeEmpowerIds=new Set(['BG36_509','BG36_509_G','BG36_506','BG36_506_G']);
const sacrificeIds=new Set(['BG36_511','BG36_511_G']),baitIds=new Set(['BG36_201','BG36_201_G']);

function deferredTargetedNative({brain,entity,targetId,durationMs,stateKey}){
 const profile=activationProfile(entity.cardId),parameters=profile.kind==='set-friendly-stats'?tyraelParameters:
  source=>activationRuntime(source,profile),initial=parameters(entity),cost=initial?.cost,cache=new Map(),resolve=node=>{
  const source=node.board.find(e=>e.id===entity.id&&e.cardId===entity.cardId&&e.tags.ZONE==='PLAY');
  if(!source||node.flags?.activated?.[entity.id]
   ||!node.steps?.some(a=>a.kind==='play'&&a.entityId===entity.id&&a.cardId===entity.cardId))return null;
  const key=stateKey(node);if(cache.has(key))return cache.get(key);
  const runtime=parameters(source),action={kind:'activate',entityId:entity.id,cardId:entity.cardId,
   target:targetId,targets:[targetId],targetZone:profile.targetZone,activation:{kind:profile.kind,...runtime}},
   step=stepsFor({action,entity:source,ctx:node,brain})[0],candidate=step&&step.cost===cost?{...step,
    action:{...action,reason:step.reason,...(step.sacrificeExpected?{sacrificeExpected:step.sacrificeExpected}:{}),
     ...(step.baitActivationExpected?{baitActivationExpected:step.baitActivationExpected}:{})},durationMs}:null;
  cache.set(key,candidate);return candidate;
 };
 return {action:{kind:'activate',entityId:entity.id,cardId:entity.cardId,target:targetId,targetZone:profile.targetZone,
   ...(profile.kind==='set-friendly-stats'?{activation:initial}:{})},
  cost,utility:0,durationMs,terminal:false,forecastActivation:true,deferredCurrentPrimary:true,
  candidateForState:resolve,actionForState:node=>resolve(node)?.action??null,validate:node=>!!resolve(node),
  terminalForState:node=>resolve(node)?.terminal??true,apply:()=>false};
}
const rallyIds=_reqRallyReplay().IDS;

function deferredRally({brain,ctx,entity,targetId,durationMs,stateKey}){
 const model=_reqRallyReplay(),cardFor=id=>brain.card(id),
  actor=model.actor(ctx,entity,cardFor,{zones:['HAND']});if(!actor)return null;
 const cache=new Map(),resolve=node=>{
  const source=node.board.find(e=>e.id===entity.id&&e.cardId===entity.cardId),target=node.board.find(e=>e.id===targetId);
  if(!source||!target||node.hand.some(e=>e.id===entity.id)||node.flags?.activated?.[entity.id]
   ||!node.steps?.some(a=>a.kind==='play'&&a.entityId===entity.id&&a.cardId===entity.cardId))return null;
  const key=stateKey(node);if(cache.has(key))return cache.get(key);
  const action={kind:'activate',entityId:entity.id,cardId:entity.cardId,target:targetId,targets:[targetId],targetZone:'PLAY'},
   candidate=model.buildCandidates({action,entity:source,ctx:node,brain,durationMs})[0];
  cache.set(key,candidate?.cost===actor.cost?candidate:null);return cache.get(key);
 };
 return {action:{kind:'activate',entityId:entity.id,cardId:entity.cardId,target:targetId,targetZone:'PLAY'},
  cost:actor.cost,utility:0,durationMs,terminal:false,forecastActivation:true,deferredCurrentPrimary:true,
  candidateForState:resolve,actionForState:node=>resolve(node)?.actionForState?.(node)??null,validate:node=>!!resolve(node),
  terminalForState:node=>{const c=resolve(node);return c?.terminalForState?c.terminalForState(node):c?.terminal??true;},
  boundedOutcomesFor:(node,options)=>resolve(node)?.boundedOutcomesFor?.(node,options)??null,apply:()=>false};
}
const battlecryIds=new Set(['BG36_701','BG36_701_G']);

function deferredBattlecry({brain,entity,targetId,durationMs,stateKey}){
 const cost=activationRuntime(entity)?.cost,cache=new Map(),resolve=node=>{
  const source=node.board.find(e=>e.id===entity.id&&e.cardId===entity.cardId&&e.tags.ZONE==='PLAY');
  if(!source||node.flags?.activated?.[entity.id]
   ||!node.steps?.some(a=>a.kind==='play'&&a.entityId===entity.id&&a.cardId===entity.cardId))return null;
  const key=stateKey(node);if(cache.has(key))return cache.get(key);
  const action={kind:'activate',entityId:entity.id,cardId:entity.cardId,target:targetId,targets:[targetId],targetZone:'PLAY'},
   candidate=require('./battlecry-resource').buildCandidates({action,entity:source,ctx:node,brain,durationMs})[0]??null;
  cache.set(key,candidate);return candidate;
 };
 return {action:{kind:'activate',entityId:entity.id,cardId:entity.cardId,target:targetId,targetZone:'PLAY'},
  cost,utility:0,durationMs,terminal:false,forecastActivation:true,deferredCurrentPrimary:true,
  candidateForState:resolve,actionForState:node=>resolve(node)?.actionForState?.(node)??resolve(node)?.action??null,
  validate:node=>!!resolve(node),terminalForState:node=>resolve(node)?.terminal??true,apply:()=>false};
}

function nextPurchaseSource(ctx,entity,brain,zone){
 const current=_reqDataCurrentVisibleState(),activity=_reqDataCurrentActivity(),
  card=brain.card(entity.cardId),facts=require('../data/card-catalog.json').records[entity.cardId],
  runtime=activationRuntime(entity),cost=Object.hasOwn(entity.tags,'INTERACTABLE_OBJECT_COST')
   ?current.currentTag(entity,'INTERACTABLE_OBJECT_COST')?entity.tags.INTERACTABLE_OBJECT_COST:null
   :_reqDataCurrentScriptSlots().read(entity,1).value;
 if(!nextPurchaseIds.has(entity.cardId)||!current.visible(entity,{zones:[zone]})||entity.tags.CONTROLLER!==ctx.playerId
  ||entity.tags.EXHAUSTED===1||entity.tags.INTERACTABLE_OBJECT!==1||!current.currentTag(entity,'INTERACTABLE_OBJECT')
  ||activity.read(entity,'SILENCED').value!==false||activity.read(entity,'DORMANT').value!==false
  ||card?.dbfId!==facts.identity.dbfId||card.type!=='Minion'||card.set!=='Battlegrounds'
  ||card.text!==(facts.printed.templateText??facts.printed.text)||!Number.isSafeInteger(cost)||cost<0
  ||runtime?.cost!==cost||runtime.amount!==(entity.cardId==='BG36_180'?1:2))return null;
 return runtime;
}

function deferredNextPurchase({brain,ctx,entity,durationMs,stateKey}){
 const runtime=nextPurchaseSource(ctx,entity,brain,'HAND');if(!runtime)return null;
 const cache=new Map(),resolve=node=>{
  const source=node.board.find(e=>e.id===entity.id&&e.cardId===entity.cardId);
  if(!source||node.hand.some(e=>e.id===entity.id)||node.flags?.activated?.[entity.id]
   ||!node.steps?.some(a=>a.kind==='play'&&a.entityId===entity.id&&a.cardId===entity.cardId))return null;
  const key=stateKey(node);if(cache.has(key))return cache.get(key);
  const current=nextPurchaseSource(node,source,brain,'PLAY'),action={kind:'activate',entityId:entity.id,cardId:entity.cardId,
   target:null,targets:[],targetZone:null,activation:{kind:'buff-next-purchase',...current}},
   step=current&&current.cost===runtime.cost&&current.amount===runtime.amount?stepsFor({action,entity:source,ctx:node,brain})[0]:null,
   candidate=step?{...step,action:{...action,reason:step.reason},utility:0,terminal:false,durationMs}:null;
  cache.set(key,candidate);return candidate;
 };
 return {action:{kind:'activate',entityId:entity.id,cardId:entity.cardId,target:null,targetZone:null,
   activation:{kind:'buff-next-purchase',...runtime}},cost:runtime.cost,utility:0,durationMs,terminal:false,
  forecastActivation:true,deferredCurrentPrimary:true,candidateForState:resolve,actionForState:node=>resolve(node)?.action??null,
  validate:node=>!!resolve(node),apply:()=>false};
}

function deferredIncomeEmpower({brain,ctx,entity,durationMs,stateKey}){
 const current=_reqDataCurrentVisibleState(),slots=_reqDataCurrentScriptSlots(),
  activity=_reqDataCurrentActivity(),profile=activationProfile(entity.cardId),
  initial=activationRuntime(entity,profile),observedCost=Object.hasOwn(entity.tags,'INTERACTABLE_OBJECT_COST')
   ?current.currentTag(entity,'INTERACTABLE_OBJECT_COST')?entity.tags.INTERACTABLE_OBJECT_COST:null:slots.read(entity,1).value,
  income=profile.kind==='coins-next-turn',model=require('./deferred-gold-primary');
 if(!current.visible(entity,{types:['MINION'],zones:['HAND']})||entity.tags.CONTROLLER!==ctx.playerId
  ||activity.read(entity,'SILENCED').value!==false||activity.read(entity,'DORMANT').value!==false
  ||entity.tags.EXHAUSTED===1||!Number.isSafeInteger(observedCost)||observedCost<0||initial?.cost!==observedCost
  ||slots.read(entity,1).value==null||income&&(!model.definition(entity.cardId,id=>brain.card(id))
   ||slots.read(entity,2).value!==initial.amount))return null;
 const cache=new Map(),resolve=node=>{
  const source=node.board.find(e=>e.id===entity.id&&e.cardId===entity.cardId&&e.tags.ZONE==='PLAY');
  if(!source||node.hand.some(e=>e.id===entity.id)||node.flags?.activated?.[entity.id]
   ||!node.steps?.some(a=>a.kind==='play'&&a.entityId===entity.id&&a.cardId===entity.cardId))return null;
  const key=stateKey(node);if(cache.has(key))return cache.get(key);
  const runtime=activationRuntime(source,profile),action={kind:'activate',entityId:entity.id,cardId:entity.cardId,
   target:null,targets:[],targetZone:null,activation:{kind:profile.kind,...runtime}},
   step=runtime?.cost===observedCost&&(!income||runtime.amount===initial.amount)
    ?stepsFor({action,entity:source,ctx:node,brain})[0]:null;
  let candidate=step?{...step,action:{...action,reason:step.reason,
   ...(!income?{magneticEmpowerExpected:{sourceEntityId:entity.id,cardId:entity.cardId,repeats:entity.cardId.endsWith('_G')?3:2}}:{})},
   utility:0,terminal:false,durationMs}:null;
  if(candidate&&income){candidate=model.decorate(candidate,node,brain.cards);if(!candidate.validate(node))candidate=null;}
  cache.set(key,candidate);return candidate;
 };
 return {action:{kind:'activate',entityId:entity.id,cardId:entity.cardId,target:null,targetZone:null,
  activation:{kind:profile.kind,...initial}},cost:observedCost,utility:0,durationMs,terminal:false,
  forecastActivation:true,deferredCurrentPrimary:true,candidateForState:resolve,
  actionForState:node=>resolve(node)?.actionForState?.(node)??resolve(node)?.action??null,
  validate:node=>!!resolve(node),apply:()=>false};
}

function deferredDiscard({brain,ctx,state,entity,targetId,durationMs,stateKey,purchaseTarget=null}){
 const aberration=require('./aberration-payout'),hero=entity.cardId===aberration.HERO,sourceId=entity.id??entity.entityId,
  profile=hero?{kind:'generate-aberration',targetZone:'HAND'}:activationProfile(entity.cardId),
  cost=hero?(_reqDataCurrentVisibleState().currentTag(entity,'COST')?entity.tags.COST:null):activationRuntime(entity,profile)?.cost,
  cache=new Map(),boardSource=(hero?ctx.heroPowers||[]:ctx.board).some(e=>(e.id??e.entityId)===sourceId&&e.cardId===entity.cardId),
  kind=hero?'heroPower':'activate';
 const resolve=node=>{
  const source=(hero?node.heroPowers||[]:node.board).find(e=>(e.id??e.entityId)===sourceId&&e.cardId===entity.cardId&&e.tags.ZONE==='PLAY'),
   target=node.hand.find(e=>e.id===targetId);
  if(!source||!target||node.flags?.activated?.[sourceId]
   ||!boardSource&&!node.steps?.some(a=>a.kind==='play'&&a.entityId===sourceId&&a.cardId===entity.cardId)
   ||purchaseTarget&&(target.cardId!==purchaseTarget.cardId||target.tags.ZONE!=='HAND'||target.tags.CONTROLLER!==ctx.playerId
    ||!node.steps?.some(a=>a.kind==='buy'&&a.entityId===purchaseTarget.id)))return null;
  const key=stateKey(node);if(cache.has(key))return cache.get(key);
  const runtime=hero?null:activationRuntime(source,profile),action={kind,entityId:sourceId,cardId:entity.cardId,
   target:targetId,targets:[targetId],targetZone:profile.targetZone,...(!hero?{activation:{kind:profile.kind,...runtime}}:{})};
  if(profile.kind==='generate-aberration'){
   const bound=aberration.buildCandidates({action,entity:source,ctx:node,brain,durationMs})[0]??null;
   cache.set(key,bound);return bound;
  }
  const base=stepsFor({action,entity:source,ctx:node,brain,discardTargets:(p,r)=>
   require('./recruit-candidates').rankDiscardTargets(action,node,brain,r)}).find(s=>s.target===targetId);
  const step=base&&adaptDiscardStep({step:base,action,profile,runtime,brain,ctx:node,state});
  let bound=step&&step.cost===cost?{...step,action:{...action,reason:step.reason,
    ...(step.discardRewardExpected?{discardRewardExpected:step.discardRewardExpected}:{}),
    ...(step.investment?{discardCapacityExpected:{context:require('./spell-runtime-context').stamp(node),
     sourceEntityId:entity.id,sourceCardId:entity.cardId,targetEntityId:targetId,targetCardId:'BG36_303',
     capacityIncrease:step.investment.capacityIncrease,currentGoldGain:0}}:{})},durationMs,
   validate:current=>current.board.some(e=>e.id===entity.id&&e.cardId===entity.cardId)
    &&(!step.discardDependencies?.length||step.discardDependencies.some(s=>{
     const e=current.board.find(e=>e.id===s.entityId&&e.cardId===s.cardId),r=require('./sdk-discard-growth').inspect(current,e,brain.cards);
     return r&&r.attack+r.health>0;
    }))}:null;
  if(bound&&profile.kind==='grow-tavern-spells')bound=_reqActivationModel().bindSpellQualityCandidate(bound,node,id=>brain.card(id));
  cache.set(key,bound);return bound;
 };
 return {action:{kind,entityId:sourceId,cardId:entity.cardId,target:targetId,targetZone:profile.targetZone},
  cost,utility:0,durationMs,terminal:false,forecastActivation:true,deferredCurrentPrimary:true,
  candidateForState:resolve,actionForState:node=>resolve(node)?.action??null,validate:node=>!!resolve(node),
  terminalForState:node=>resolve(node)?.terminal??true,apply:()=>false};
}

// The same native candidate is built only after a real projected deployment.
// Do not fabricate an eighth body to price its activation at the root, and do
// not clone the consume / acquisition implementation into a hand heuristic.
function deferredCandidate({brain,ctx,entity,durationMs,targetId=null,stateKey}){
 const current=_reqDataCurrentVisibleState(),activity=_reqDataCurrentActivity(),
  slots=_reqDataCurrentScriptSlots(),consume=require('./consume-activation'),steal=require('./tavern-steal'),
  model=require('./activation-random-resource').IDS.has(entity.cardId)?require('./activation-random-resource')
   :consume.IDS.has(entity.cardId)?consume:steal.IDS.has(entity.cardId)?steal:gemPayout.IDS.has(entity.cardId)?gemPayout
   :spellPayout.IDS.has(entity.cardId)?spellPayout:_reqSewerActivation(),cardFor=cid=>brain.card(cid),
  card=cardFor(entity.cardId),facts=require('../data/card-catalog.json').records[entity.cardId],
  cost=Object.hasOwn(entity.tags,'INTERACTABLE_OBJECT_COST')
   ?current.currentTag(entity,'INTERACTABLE_OBJECT_COST')?entity.tags.INTERACTABLE_OBJECT_COST:null:slots.read(entity,_reqSewerActivation().IDS.has(entity.cardId)?3:1).value;
 if(!current.visible(entity,{zones:['HAND']})||entity.tags.CONTROLLER!==ctx.playerId
  ||entity.tags.CARDTYPE!=='MINION'||entity.tags.EXHAUSTED===1
  ||activity.read(entity,'SILENCED').value!==false||activity.read(entity,'DORMANT').value!==false
  ||!Number.isSafeInteger(cost)||cost<0||!facts||card?.dbfId!==facts.identity.dbfId
  ||card.id!==entity.cardId||card.type!=='Minion'||card.set!=='Battlegrounds'
  ||card.text!==(facts.printed.templateText??facts.printed.text))return null;
 const cache=new Map(),resolve=(node,{forecastBudget=null}={})=>{
  const source=node.board?.find(e=>e.id===entity.id&&e.cardId===entity.cardId&&e.tags.ZONE==='PLAY'
   &&e.tags.CONTROLLER===ctx.playerId);
  if(!source||node.hand?.some(e=>e.id===entity.id)||node.flags?.activated?.[entity.id]
   ||!node.steps?.some(a=>a.kind==='play'&&a.entityId===entity.id&&a.cardId===entity.cardId))return null;
  const key=stateKey(node);
  if(!cache.has(key)){
   const action={kind:'activate',entityId:entity.id,cardId:entity.cardId,target:targetId,targets:targetId==null?[]:[targetId],forecastOnly:true};
   let candidate;
   if(_reqSewerActivation().TAVERN_IDS.has(entity.cardId)){
    const profile=activationProfile(entity.cardId),runtime=activationRuntime(source,profile),
     step=stepsFor({action,entity:source,ctx:node,brain})[0];
    candidate=step&&model.bindTavernCandidate({...step,action:{...action,target:null,reason:step.reason,
     activation:{kind:profile.kind,...runtime}},utility:0,terminal:false,durationMs},node,brain);
   }else candidate=model.buildCandidates({action,entity:source,ctx:node,brain,durationMs,forecastDeployment:true,forecastBudget})[0];
   if(!candidate&&forecastBudget&&forecastBudget.now('held-activation.resolve-budget')>=forecastBudget.deadline)return null;
   cache.set(key,candidate?.cost===cost?candidate:null);
  }
  return cache.get(key);
 };
 return {action:{kind:'activate',entityId:entity.id,cardId:entity.cardId,target:targetId,targets:targetId==null?[]:[targetId],forecastOnly:true,
   reason:'比较已持有随从部署后的当前发动；部署回执和新选项后重新绑定'},
  cost,utility:0,durationMs,terminal:false,forecastActivation:true,deferredCurrentPrimary:true,
  ...(_reqSewerActivation().IDS.has(entity.cardId)?{modelBoundary:'sewer-extra-keyword-requires-fresh-state',deferredPrimaryWork:'current-targeted-stats'}:{}),
  candidateForState:resolve,actionForState:(node,options)=>{const c=resolve(node,options);return c?.actionForState?c.actionForState(node,options):c?.action??null;},
  validate:node=>!!resolve(node),terminalForState:node=>{const c=resolve(node);return c?.terminalForState?c.terminalForState(node):c?.terminal??true;},
  boundedOutcomesFor:(node,options)=>resolve(node)?.boundedOutcomesFor?.(node,options)??null,
  apply:()=>false};
}

// Held and observed buy/deploy continuations share the existing primaries.
// Future Activate targets are planning only; real options authorize execution.
function heldActivationCandidates({ brain, ctx, state, durationMs, prospective=[] }) {
  if (brain.experiment?.heldActivations === false) return [];
  const out = [],keys=new WeakMap(),stateKey=node=>{
   // A planning node is immutable. Reuse its completed semantic key across
   // source/target bindings without caching a later client observation.
   if(!keys.has(node))keys.set(node,require('./state-semantics').hashSearchState(node));
   return keys.get(node);
  };
  const purchasedIds=new Set(prospective.map(e=>e.id));
  for (const observed of [...ctx.hand,...prospective]) {
    const purchased=purchasedIds.has(observed.id),entity=purchased
      ?{...observed,tags:{...observed.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}}:observed;
    if(sacrificeIds.has(entity.cardId)||baitIds.has(entity.cardId)){
      const play=purchased||state.parser.options.list.find(row=>row.entityId===entity.id&&row.cardId===entity.cardId
        &&['NONE','REQ_MINION_CAP'].includes(row.error)&&!row.subOptions?.length),
       targets=baitIds.has(entity.cardId)?ctx.shop.filter(e=>['MINION','SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE))
        :[...ctx.board,...ctx.hand,...ctx.shop].filter(e=>e.tags.CARDTYPE==='MINION'&&e.id!==entity.id);
      if(play)for(const targetId of new Set(targets.map(e=>e.id)))
       out.push(deferredTargetedNative({brain,entity,targetId,durationMs,stateKey}));
      continue;
    }
    if(rallyIds.has(entity.cardId)){
      const model=_reqRallyReplay(),resources=require('./rally-minion-resource'),
       play=purchased||state.parser.options.list.find(row=>row.entityId===entity.id&&row.cardId===entity.cardId
        &&['NONE','REQ_MINION_CAP'].includes(row.error)&&!row.subOptions?.length),
       targets=new Map([...ctx.board,...ctx.hand,...prospective].filter(e=>e.id!==entity.id
        &&(model.TARGETS.has(e.cardId)||resources.supports(e))).map(e=>[e.id,e]));
      if(play)for(const targetId of targets.keys()){
       const candidate=deferredRally({brain,ctx,entity,targetId,durationMs,stateKey});if(candidate)out.push(candidate);
      }
      continue;
    }
    if(battlecryIds.has(entity.cardId)){
      const play=purchased||state.parser.options.list.find(row=>row.entityId===entity.id&&row.cardId===entity.cardId
        &&['NONE','REQ_MINION_CAP'].includes(row.error)&&!row.subOptions?.length);
      if(play)for(const targetId of new Set([...ctx.board,...ctx.hand,...ctx.shop]
       .filter(e=>e.id!==entity.id&&e.tags.CARDTYPE==='MINION').map(e=>e.id)))
        out.push(deferredBattlecry({brain,entity,targetId,durationMs,stateKey}));
      continue;
    }
    if(nextPurchaseIds.has(entity.cardId)){
      const play=purchased||state.parser.options.list.find(row=>row.entityId===entity.id&&row.cardId===entity.cardId
        &&['NONE','REQ_MINION_CAP'].includes(row.error)&&!row.subOptions?.length);
      const candidate=play&&deferredNextPurchase({brain,ctx,entity,durationMs,stateKey});
      if(candidate)out.push(candidate);
      continue;
    }
    if(incomeEmpowerIds.has(entity.cardId)){
      const play=purchased||state.parser.options.list.find(row=>row.entityId===entity.id&&row.cardId===entity.cardId
        &&['NONE','REQ_MINION_CAP'].includes(row.error)&&!row.subOptions?.length),
       candidate=play&&deferredIncomeEmpower({brain,ctx,entity,durationMs,stateKey});
      if(candidate){
       out.push(candidate);
       if(entity.cardId.startsWith('BG36_506'))out.push(...require('./magnetic-merge').deploymentHostCandidates({
        brain,ctx,state,hostEntity:entity,durationMs,stateKey}));
      }
      continue;
    }
    if(discardIds.has(entity.cardId)){
      const play=purchased||state.parser.options.list.find(row=>row.entityId===entity.id&&row.cardId===entity.cardId
        &&['NONE','REQ_MINION_CAP'].includes(row.error)&&!row.subOptions?.length);
      if(play)for(const target of ctx.hand.filter(e=>e.id!==entity.id))
       out.push(deferredDiscard({brain,ctx,state,entity,targetId:target.id,durationMs,stateKey}));
      continue;
    }
    if(deferredIds.has(entity.cardId)){
      const play=purchased||state.parser.options.list.find(row=>row.entityId===entity.id&&row.cardId===entity.cardId
        &&['NONE','REQ_MINION_CAP'].includes(row.error)&&!row.subOptions?.length);
      const targets=_reqSewerActivation().IDS.has(entity.cardId)
        ?ctx.board.filter(e=>require('../data/current-static-races').read(e,ctx.playerId,ctx)?.some(r=>r==='MURLOC'||r==='ALL')).map(e=>e.id):[null];
      for(const targetId of targets){const candidate=play&&deferredCandidate({brain,ctx,entity,durationMs,targetId,stateKey});
       if(candidate)out.push(candidate);}
      continue;
    }
    const tyrael=['BG36_356', 'BG36_356_G'].includes(entity.cardId);
    if (!tyrael&&!funded.IDS.has(entity.cardId)) continue;
    const card = brain.card(entity.cardId), profile = activationProfile(entity.cardId);
    if (tyrael&&!tyraelCardMatches(card,entity.cardId)
      || entity.tags?.CARDTYPE !== 'MINION' || entity.tags.ZONE !== 'HAND'
      || entity.tags.CONTROLLER !== state.humanPlayer()?.playerId
      || entity.tags.BATTLECRY || entity.tags.LITERALLY_UNPLAYABLE) continue;
    const play = purchased || state.parser.options.list.find(row => row.entityId === entity.id
      && row.cardId === entity.cardId && ['NONE', 'REQ_MINION_CAP'].includes(row.error)
      && !row.subOptions?.length);
    if (!play) continue;
    const targets = ctx.board.filter(target => target.tags?.ZONE === 'PLAY'
      && target.tags.CONTROLLER === entity.tags.CONTROLLER && target.tags.CARDTYPE === 'MINION'
      && Number.isFinite(target.tags.ATK) && Number.isFinite(target.tags.HEALTH)
      && target.tags.HEALTH > 0).map(target => target.id);
    const action = { kind: 'activate', entityId: entity.id, cardId: entity.cardId, targets };
    const runtime = tyrael?tyraelParameters(entity):funded.inspect(ctx,entity,id=>brain.card(id),{forecastDeployment:true});
    if (!runtime) continue;
    const steps = stepsFor({ action, entity, ctx, brain, discardTargets: () => [] });
    for (const step of steps){
     if(!tyrael){
      const expected=node=>{const proof=funded.expected({...ctx,...node},{...action,target:step.target},id=>brain.card(id),{forecastDeployment:true});
       return proof&&proof.cost===runtime.cost&&proof.attack===runtime.attack&&proof.health===runtime.health?proof:null;},
       bind=node=>{const proof=expected(node);return proof?{...action,target:step.target,targetZone:'PLAY',reason:step.reason,
        activation:{kind:profile.kind,...runtime},fundedActivationExpected:proof,
        growthRouteIds:['observed-activate-stat-growth'],activationGrowthExpected:{sourceEntityId:entity.id,sourceCardId:entity.cardId,
         recipients:[{entityId:proof.targetEntityId,cardId:proof.targetCardId,attack:runtime.attack,health:runtime.health}]}}:null;};
      out.push({action:{...action,target:step.target,targetZone:'PLAY',reason:step.reason,activation:{kind:profile.kind,...runtime}},
       cost:runtime.cost,utility:0,terminal:false,durationMs,forecastActivation:true,actionForState:bind,
       validate:node=>!!expected(node),apply:(draft,node)=>{
        const proof=expected(node);if(!proof)return false;
        const result=step.apply(draft,node);if(result===false||result?.status&&result.status!=='modeled')return result;
        draft.transitionEvents=[...(draft.transitionEvents||[]),{sourceId:String(entity.id),targetId:String(step.target),
         effectId:'observed-activate-stat-growth',phase:'recruit',lifetime:'permanent',cost:runtime.cost,
         benefit:runtime.attack+runtime.health,uncertainty:'deterministic'}];return true;
       }});continue;
     }
     out.push(deferredTargetedNative({brain,entity,targetId:step.target,durationMs,stateKey}));
    }
  }
  return out;
}

function purchasedTargetCandidates({brain,ctx,state,candidates,durationMs,heroDurationMs=durationMs}){
 const targets=new Map(),existing=new Set(),out=[],activity=_reqDataCurrentActivity(),
  aberration=require('./aberration-payout'),current=_reqDataCurrentVisibleState(),
  deployments=require('./planning-state').observedDeployments(ctx,candidates),
  futureSources=[...ctx.hand,...ctx.shop].filter(e=>discardIds.has(e.cardId)&&deployments.get(e.id)?.cardId===e.cardId);
 for(const candidate of candidates){
  const a=candidate.action;
  if(['activate','heroPower'].includes(a.kind))for(const target of a.target!=null?[a.target]:a.targets||[])
   existing.add(a.entityId+':'+target);
  if(a.kind!=='buy'||candidate.terminal||!candidate.addHand)continue;
  const target=ctx.shop.find(e=>e.id===a.entityId&&e.id===candidate.addHand.id&&e.cardId===candidate.addHand.cardId);
  if(target)targets.set(target.id,target);
 }
 for(const entity of [...ctx.board,...futureSources,...(ctx.heroPowers||[]).filter(e=>e.cardId===aberration.HERO)]){
  const profile=activationProfile(entity.cardId),hero=entity.cardId===aberration.HERO,sourceId=entity.id??entity.entityId,
   futureSource=futureSources.includes(entity);
  if(!hero&&(!discardIds.has(entity.cardId)||profile?.targetZone!=='HAND'||!profile.executionReady)
   ||!futureSource&&(entity.tags.ZONE!=='PLAY'||entity.tags.CONTROLLER!==ctx.playerId||!hero&&entity.tags.INTERACTABLE_OBJECT!==1
    ||hero&&(!current.currentTag(entity,'COST')||!Number.isSafeInteger(entity.tags.COST)||entity.tags.COST<0)
    ||entity.tags.EXHAUSTED===1||ctx.flags?.activated?.[sourceId]
    ||activity.read(entity,'SILENCED').value!==false||activity.read(entity,'DORMANT').value!==false))continue;
  if(futureSource){
   const cost=Object.hasOwn(entity.tags,'INTERACTABLE_OBJECT_COST')
    ?current.currentTag(entity,'INTERACTABLE_OBJECT_COST')?entity.tags.INTERACTABLE_OBJECT_COST:null
    :_reqDataCurrentScriptSlots().read(entity,profile.costSlot).value;
   if(!Number.isSafeInteger(cost)||cost<0)continue;
  }
  for(const target of targets.values()){
   const key=sourceId+':'+target.id;if(sourceId===target.id||existing.has(key))continue;
   out.push(deferredDiscard({brain,ctx,state,entity,targetId:target.id,purchaseTarget:target,
    durationMs:hero?heroDurationMs:durationMs,stateKey:node=>node}));existing.add(key);
  }
 }
 return out;
}

// Existing board activators may wait for an observed body's deployment.
// Guard and Tyrael may also follow their own observed deployment first.
// Keep target binding and the primary with their production candidate models.
function deploymentTargetCandidates({brain,ctx,candidates,durationMs,forecastBudget}){
 const shared=require('./planning-state'),current=_reqDataCurrentVisibleState(),
  activity=_reqDataCurrentActivity(),slots=_reqDataCurrentScriptSlots(),
  rally=_reqRallyReplay(),battlecry=require('./battlecry-resource'),sewer=_reqSewerActivation(),
  targets=shared.observedDeployments(ctx,candidates),out=[],existing=new Set(),
  futureSources=[...ctx.hand,...ctx.shop].filter(e=>targets.get(e.id)?.cardId===e.cardId
   &&(funded.IDS.has(e.cardId)||sewer.IDS.has(e.cardId)||activationProfile(e.cardId)?.kind==='set-friendly-stats'));
 for(const candidate of candidates){
  const a=candidate.action;if(a.kind!=='activate')continue;
  for(const target of a.target!=null?[a.target]:a.targets||[])existing.add(a.entityId+':'+target);
 }
 for(const entity of [...ctx.board,...futureSources]){
  const profile=activationProfile(entity.cardId),tyrael=profile?.kind==='set-friendly-stats',
   sacrifice=profile?.kind==='sacrifice-undead',futureSource=futureSources.includes(entity);
  if(profile?.targetZone!=='PLAY'||!profile.executionReady
   ||!(rally.IDS.has(entity.cardId)||battlecryIds.has(entity.cardId)||sewer.IDS.has(entity.cardId)
    ||funded.IDS.has(entity.cardId)||tyrael||sacrifice)
   ||!futureSource&&(!current.visible(entity,{zones:['PLAY']})||entity.tags.CONTROLLER!==ctx.playerId
    ||entity.tags.INTERACTABLE_OBJECT!==1||entity.tags.EXHAUSTED===1||ctx.flags?.activated?.[entity.id]
    ||activity.read(entity,'SILENCED').value!==false||activity.read(entity,'DORMANT').value!==false))continue;
  const cost=Object.hasOwn(entity.tags,'INTERACTABLE_OBJECT_COST')
   ?current.currentTag(entity,'INTERACTABLE_OBJECT_COST')?entity.tags.INTERACTABLE_OBJECT_COST:null
   :slots.read(entity,profile.costSlot).value;
  if(!Number.isSafeInteger(cost)||cost<0)continue;
  for(const target of targets.values()){
   const key=entity.id+':'+target.id;if(target.id===entity.id||existing.has(key))continue;
   const action={kind:'activate',entityId:entity.id,cardId:entity.cardId,target:target.id,
    targets:[target.id],targetZone:'PLAY',forecastOnly:true},
    build=(node,options={})=>{
     const source=node.board.find(e=>e.id===entity.id&&e.cardId===entity.cardId
      &&e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY');
     if(!source||node.flags?.activated?.[entity.id]
      ||futureSource&&!node.steps?.some(a=>a.kind==='play'&&a.entityId===entity.id))return null;
     const args={brain,ctx:node,entity:source,action,durationMs,forecastDeployment:futureSource,
      forecastBudget:options.forecastBudget??forecastBudget};
     if(funded.IDS.has(source.cardId))return funded.buildCandidatesForSource({brain,ctx:node,source,
      targetIds:[target.id],durationMs,forecastDeployment:futureSource}).find(c=>c.action?.target===target.id)??null;
     const model=rally.IDS.has(source.cardId)?rally:battlecryIds.has(source.cardId)?battlecry:sewer.IDS.has(source.cardId)?sewer:null;
     if(model)return model.buildCandidates(args).find(c=>c.action?.target===target.id)??null;
     if(tyrael&&!tyraelCardMatches(brain.card(source.cardId),source.cardId))return null;
     const runtime=tyrael?tyraelParameters(source):activationRuntime(source,profile),
      step=runtime&&stepsFor(args).find(s=>s.target===target.id);
     if(!step)return null;
     return {...step,action:{...action,reason:step.reason,activation:{kind:profile.kind,...runtime},
       ...(step.sacrificeExpected?{sacrificeExpected:step.sacrificeExpected}:{})},
      utility:step.utility??0,terminal:step.terminal??false,durationMs,validate:n=>!n.flags?.activated?.[entity.id]
       &&n.board.some(e=>e.id===entity.id&&e.cardId===entity.cardId&&e.tags.ZONE==='PLAY')
       &&!!shared.deployedEntity(n,target,ctx.playerId),
      ...(step.sacrificeExpected?{actionForState:n=>{
       const a={...action,reason:step.reason,activation:{kind:profile.kind,...runtime}},
        expected=_reqActivationModel().sacrificeBinding(n,a,id=>brain.card(id));
       return expected&&require('node:util').isDeepStrictEqual(expected.source,step.sacrificeExpected.source)
        ?{...a,sacrificeExpected:expected}:null;
      }}:{})};
    };
   out.push(shared.afterDeploymentCandidate({ctx,target,action,cost,durationMs,build}));existing.add(key);
  }
 }
 return out;
}

function resolveForecast(action,state,live){
 const payout=action.bloodGemPayoutExpected?gemPayout:action.knownSpellPayoutExpected?spellPayout:null,
  model=action.consumeActivationExpected?require('./consume-activation'):
  action.tavernStealExpected?require('./tavern-steal'):action.sewerActivationExpected||action.tavernActivationExpected?_reqSewerActivation():null,
  prior=action.consumeActivationExpected??action.tavernStealExpected??action.sewerActivationExpected??action.tavernActivationExpected??action.bloodGemPayoutExpected??action.knownSpellPayoutExpected,
  ctx=state.recruitContextForActivation?.();
 if(!(model||payout)||!deferredIds.has(action.cardId)||!ctx||ctx.gameId!==state.gameId||ctx.turn!==state.turn
  ||ctx.playerId!==state.playerId||ctx.phase!=='recruit'||typeof state.cardFor!=='function')return null;
 const observed=payout&&payout.inspect(ctx,ctx.board.find(e=>e.id===action.entityId),state.cardFor),
  current=payout?observed.status==='known'?observed.expected:null:action.tavernActivationExpected?model.inspectTavern(ctx,action,state.cardFor)
   :model.inspect(ctx,action.sewerActivationExpected?action:action.entityId,state.cardFor);
 if(!current||ctx.gold<(current.source?.cost??current.cost)||!require('node:util').isDeepStrictEqual(current,prior))return null;
 return {...action,...live,...require('./plan-commitment').growthActionMetadata(action),
  ...(action.consumeActivationExpected?{consumeActivationExpected:current}:action.tavernStealExpected?{tavernStealExpected:current}
   :action.bloodGemPayoutExpected?{bloodGemPayoutExpected:current}:action.knownSpellPayoutExpected?{knownSpellPayoutExpected:current}
    :action.tavernActivationExpected?{tavernActivationExpected:current}:{sewerActivationExpected:current}),
  forecastOnly:false,optionIndex:live.optionIndex,basedOnRevision:state.stateRevision??state.optionsSeq,
  reason:'部署已确认；按新选项、当前来源与目标重新绑定发动'};
}
const { adaptDiscardStep } = (() => {
const {forecastDiscardTrinketReward}=require('./discard-trinket-model');
function adaptDiscardStep({step,action,profile,runtime,brain,ctx,state}){
 if(brain.experiment?.discardTrinketReward===false||profile.kind!=='discard-for-blood-gems'
  ||!(ctx.trinkets||[]).some(e=>e.cardId==='BG36_MagicItem_430'))return step;
 const target=ctx.hand.find(e=>e.id===step.handEntity);
 const eventId=`activate:${state.turn}:${action.entityId}:${step.handEntity}`;
 const entities=new Map([...state.entities].map(([id,e])=>[id,state.currentEntity?.(e)??e]));
 const unresolvedEffects=[...(ctx.questEntities||[]),...(ctx.questRewardEntities||[])].map(e=>`quest-effect:${e.cardId}`);
 for(const e of entities.values())if(e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'
  &&e.tags.CARDTYPE==='ENCHANTMENT')unresolvedEffects.push(`enchantment-effect:${e.cardId}`);
 const context=node=>({board:node.board,hand:node.hand,shop:node.shop,gold:node.gold,goldCap:node.goldCap??null,
  observedRecruitBaseGold:node.observedRecruitBaseGold,projectedRecruitBaseGold:node.projectedRecruitBaseGold,
  gameId:node.gameId??ctx.gameId,turn:node.turn??ctx.turn,phase:node.phase??ctx.phase,
  flags:node.flags||{},pendingChoice:node.pendingChoice??null,hero:structuredClone(entities.get(state.myHero?.()?.id)??state.myHero?.()??null),
  cardsHash:brain.cards?.cardsSource?.sha256??null,handMax:node.handMax??ctx.handMax??null,
  playerId:node.playerId??ctx.playerId,
  trinkets:node.trinkets??ctx.trinkets,heroPowers:node.heroPowers??ctx.heroPowers});
 const reward=(before,after)=>{
  const a=context(before),discardCapacity=require('./economy-investment').projectDiscardCapacity(a,after,target,id=>brain.card(id)),
   b=context(after);
  // These known base generated gems inherit the owning activation source.
  // Their IDs are planning placeholders, never executable game options.
  b.hand=b.hand.map(e=>e.generated?{...e,tags:{...e.tags,CONTROLLER:a.playerId}}:e);
  return forecastDiscardTrinketReward(a,b,{kind:'discard',eventId,phase:'recruit',
   sourceEntityId:action.entityId,discardedEntityId:step.handEntity,discardedCardId:target?.cardId,
   baseResolution:{status:'known',generatedCount:runtime.amount,...(discardCapacity?{discardCapacity}:{})},unresolvedEffects},
   {cards:brain.cards,entities});
 };
 const previewBefore=context({...ctx,flags:{}}),previewAfter=structuredClone(previewBefore);
 previewAfter.hand=previewAfter.hand.filter(e=>e.id!==step.handEntity);
 let preview=null;
 if(step.apply?.(previewAfter,previewBefore)!==false)preview=reward(previewBefore,previewAfter);
 return {...step,terminal:true,modelBoundary:'discard-trinket-hand-arrival-requires-fresh-state',
  ...(preview?.rewardStatus==='known'&&preview.rewards.length?{discardRewardExpected:{
   cardId:'BG36_301t',count:1,source:preview.source,discardedEntityId:step.handEntity,
   discardedCardId:target.cardId}}:{}),
  apply:(draft,node)=>{
   if(step.apply?.(draft,node)===false)return false;
   const r=reward(node,draft);
   draft.flags={...draft.flags,discardTrinketObservationRequired:{
    rewardStatus:r.rewardStatus,reasons:r.reasons,source:r.source,obligations:r.obligations}};
   if(r.rewardStatus==='known'&&r.nextState){
    draft.hand=r.nextState.hand;draft.flags={...draft.flags,...r.nextState.flags};
   }
  }};
}
return { adaptDiscardStep };
})();
module.exports = { heldActivationCandidates,purchasedTargetCandidates,deploymentTargetCandidates,resolveForecast,adaptDiscardStep };
