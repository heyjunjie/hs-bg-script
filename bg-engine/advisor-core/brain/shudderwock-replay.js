'use strict';
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
// A real HERO_POWER actor over the existing complete primary contracts.
// No generic Battlecry fallback, synthetic Activate option or flat reward.
const {isDeepStrictEqual:equal}=require('node:util'),actors=require('./battlecry-replay-actor'),
 runtime=require('./spell-runtime-context'),
 quality=require('./gem-quality-replay'),resource=require('./battlecry-resource'),tribal=require('./tribal-battlecry-replay'),
 bounty=require('./bounty-supply'),chest=require('./spend-chest'),refresh=require('./refresh-quote'),
 taught=require('./taught-spell-battlecry'),randomRefresh=require('./random-refresh-shop'),spellDiscount=require('./hero-damage-discount');
const ID=actors.HERO,integer=n=>Number.isSafeInteger(n)&&n>=0,
 discountPrimary={inspect:inspectUpgradeReplay,validateAction:validateUpgradeReplay,verify:verifyUpgradeReplay},
 freeRefreshPrimary={inspect:inspectFreeRefreshReplay,validateAction:refresh.validateBattlecryGrant,
  verify:(action,before,after)=>refresh.verifyBattlecryGrant(action,before,after)==='confirmed'},
 taughtPrimary={inspect:(ctx,sid,tid,cardFor,cards)=>taught.inspectReplay(ctx,sid,tid,cards??require('./automatic-gem-battlecry').forCardFunction(cardFor))?.expected??null,
  validateAction:taught.validateAction,verify:taught.verify},
 models=[['gemQualityReplayExpected',quality],['battlecryReplayExpected',resource],['tribalBattlecryReplayExpected',tribal],
  ['bountyPayoutExpected',bounty],['spendChestExpected',chest],['upgradeDiscountExpected',discountPrimary],['freeRefreshExpected',freeRefreshPrimary],
  ['taughtSpellExpected',taughtPrimary],['randomRefreshReplayExpected',randomRefresh],['spellDiscountReplayExpected',spellDiscount]];
const upgradeReplayExpected=action=>action.upgradeDiscountExpected?.primary??action.upgradeDiscountExpected;
const primaryModel=action=>{const rows=models.filter(([key])=>key==='upgradeDiscountExpected'
 ?upgradeReplayExpected(action)?.replayActor:['freeRefreshExpected','taughtSpellExpected'].includes(key)?action[key]?.replayActor
 :key==='spendChestExpected'?action[key]?.primaryBattlecry?.replayActor:action[key]);return rows.length===1?rows[0][1]:null;};
function inspectFreeRefreshReplay(ctx,sourceId,targetId,cardFor,cards=null){
 const actor=actors.sourceBinding(ctx,actors.findSource(ctx,sourceId),cardFor);
 if(!actor)return null;
 const action={kind:actors.actionKind(actor.cardId),entityId:sourceId,cardId:actor.cardId,target:targetId,
  ...actors.actionFields(actor)},result=refresh.inspectBattlecryGrant(ctx,action,cards??{getCard:cardFor});
 return result.status==='known'&&result.expected.replayActor?result.expected:null;
}
function bindFreeRefreshCandidate(candidate,ctx,brain){
 if(!actors.matchesAction(candidate.action))return null;
 const cache=new WeakMap(),cardFor=id=>brain.card(id),expected=node=>{
  if(!cache.has(node))cache.set(node,inspectFreeRefreshReplay(node,candidate.action.entityId,candidate.action.target,cardFor,brain.cards));
  return cache.get(node);
 },initial=expected(ctx);
 if(!initial||initial.replayActor.cost!==candidate.cost)return null;
 const bind=node=>{const e=expected(node);return e&&e.replayActor.cost===candidate.cost
  ?{...candidate.action,...actors.actionFields(e.replayActor,candidate.action),freeRefreshExpected:e,
   reason:'重触发当前刷新畸体战吼，结算已知免费刷新次数；新按钮报价到账后继续经营'}:null;};
 return {...candidate,action:bind(ctx),actionForState:bind,utility:0,terminal:false,modelBoundary:null,
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!bind(node),apply:(draft,node)=>{
   const e=expected(node);if(!e||e.replayActor.cost!==candidate.cost)return false;
   if(e.replayActor.kind==='activate')draft.flags={...draft.flags,activated:{...draft.flags?.activated,[candidate.action.entityId]:true}};
   return true;
  }};
}
function buildFreeRefreshBattlecryReplayCandidates({action,entity,ctx,brain,state=null,durationMs=1200}){
 const actor=actors.sourceBinding(ctx,entity,id=>brain.card(id));
 if(!actor||!actors.matchesAction({...action,cardId:actor.cardId}))return [];
 if(actor.cardId===ID)return state?buildCandidates({brain,ctx,state,action:{...action,cardId:ID},durationMs})
  .filter(c=>c.action.freeRefreshExpected?.schema==='free-refresh-battlecry/v1'&&c.action.freeRefreshExpected.replayActor):[];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const candidate=bindFreeRefreshCandidate({action:{...action,cardId:actor.cardId,target,targetZone:'PLAY',
   ...actors.actionFields(actor,action)},cost:actor.cost,durationMs,utility:0},ctx,brain);
  return candidate?[candidate]:[];
 });
}
function inspectUpgradeReplay(ctx,sourceId,targetId,cardFor,cards=null){
 const actor=actors.sourceBinding(ctx,actors.findSource(ctx,sourceId),cardFor);
 if(!actor||sourceId===targetId||!integer(ctx.gold)||ctx.gold<actor.cost||ctx.flags?.activated?.[sourceId]
  ||ctx.flags?.heroReplayOptionUsed?.[sourceId]!=null)return null;
 const action={kind:actors.actionKind(actor.cardId),entityId:sourceId,cardId:actor.cardId,target:targetId,
  ...actors.actionFields(actor)},draft={...ctx,upgradeEntity:ctx.upgradeEntity},
  result=require('./upgrade-refund').applyDiscount(ctx,draft,{action},cards??{getCard:cardFor});
 return result.status==='known'&&result.expected.replayActor?result.expected:null;
}
function bindUpgradeCandidate(candidate,ctx,brain){
 if(!actors.matchesAction(candidate.action))return null;
 const cache=new WeakMap(),cardFor=id=>brain.card(id),expected=node=>{
  if(!cache.has(node))cache.set(node,inspectUpgradeReplay(node,candidate.action.entityId,candidate.action.target,cardFor,brain.cards));
  return cache.get(node);
 },initial=expected(ctx);
 if(!initial||initial.replayActor.cost!==candidate.cost)return null;
 const bind=node=>{const e=expected(node);return e?{...candidate.action,...actors.actionFields(e.replayActor,candidate.action),
  upgradeDiscountExpected:e,reason:'重触发当前甲板杂兵战吼，按实际升本报价比较支付与减费；到账后重算'}:null;};
 return {...candidate,action:bind(ctx),actionForState:bind,utility:0,terminal:false,modelBoundary:null,
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!expected(node),apply:(draft,node)=>{
   const e=expected(node);if(!e||e.replayActor.cost!==candidate.cost)return false;
   if(e.replayActor.kind==='activate')draft.flags={...draft.flags,activated:{...draft.flags?.activated,[candidate.action.entityId]:true}};
   return true;
  }};
}
function buildUpgradeDiscountCandidates({action,entity,ctx,brain,durationMs}){
 const actor=actors.sourceBinding(ctx,entity,id=>brain.card(id));
 if(!actor||!actors.matchesAction({...action,cardId:actor.cardId}))return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const candidate=bindUpgradeCandidate({action:{...action,cardId:actor.cardId,target,targetZone:'PLAY',
   ...actors.actionFields(actor,action)},cost:actor.cost,durationMs,utility:0},ctx,brain);
  return candidate?[candidate]:[];
 });
}
function upgradeReplayContext(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=action.upgradeDiscountExpected,
  raw=e&&state.entities.get(e.button.entityId);
 return ctx?{...ctx,upgradeEntity:raw&&(state.currentEntity?.(raw)??raw)}:null;
}
function validateUpgradeReplay(state,action,cardFor){
 const ctx=upgradeReplayContext(state,action,cardFor),e=ctx&&inspectUpgradeReplay(ctx,action.entityId,action.target,cardFor);
 return !!e&&actors.parametersMatch(action,e.replayActor)&&equal(e,upgradeReplayExpected(action));
}
function captureUpgradeReplay(state,action,cardFor){
 const ctx=typeof cardFor==='function'?upgradeReplayContext(state,action,cardFor):null,
  e=upgradeReplayExpected(action),source=ctx&&actors.findSource(ctx,action.entityId),
  row=require('./gem-quality-battlecry').row,
  modifierIds=new Set((e?.sources||[]).flatMap(s=>[...(s.repeatSources||[]),...(s.consumed||[])]).map(s=>s.entityId));
 return {context:runtime.observedStamp(state),sourceUse:actors.captureUse(state,action),
  expected:ctx&&inspectUpgradeReplay(ctx,action.entityId,action.target,cardFor),
  actor:ctx&&actors.sourceBinding(ctx,source,cardFor,{allowSpent:true}),
  target:row(ctx?.board.find(e=>e.id===action.target)),
  modifiers:[...(ctx?.board||[]),...(ctx?.trinkets||[]),...(ctx?.questRewardEntities||[])].filter(e=>modifierIds.has(e.id??e.entityId)).map(row)};
}
function verifyUpgradeReplay(action,before,after){
 const e=upgradeReplayExpected(action),p=before?.upgradeReplayProof,q=after?.upgradeReplayProof,a=e?.replayActor;
 if(!actors.matchesAction(action)||e?.schema!=='current-upgrade-discount/v1'||a?.kind!==action.kind
  ||!equal(e,p?.expected)||!equal(e.context,p?.context)||!equal(e.context,q?.context)
  ||!actors.parametersMatch(action,a)||!Number.isFinite(before.gold)||after.gold!==before.gold-a.cost)return false;
 const {kind,...actor}=a;
 if(!equal(actor,p.actor)||!equal(actor,q.actor)||!actors.verifyUse({sourceEntityId:action.entityId,
  sourceCardId:action.cardId,owner:actor.owner},p,q))return false;
 const target=e.sources.find(s=>s.kind==='battlecry'&&s.entityId===action.target);
 return !!target&&[p.target,q.target].every(t=>t?.id===target.entityId&&t.cardId===target.cardId
  &&t.controller===actor.owner&&t.zone==='PLAY'&&t.cardType==='MINION'&&t.silenced===false&&t.dormant===false)
  &&_reqBattlecryRepeat().verifyRepeatSources(target,p.modifiers,q.modifiers,actor.owner,{replays:actor.replays});
}
function supportedTargets(ctx,source,targets,cardFor){
 const actor=actors.sourceBinding(ctx,source,cardFor);
 if(!actor||!integer(ctx.gold)||actor.cost>ctx.gold)return [];
 return [...new Set(targets||[])].filter(target=>[quality.inspect(ctx,actor.entityId,target,cardFor),
  resource.inspect(ctx,actor.entityId,target,cardFor),tribal.inspect(ctx,actor.entityId,target,cardFor),
  bounty.inspect(ctx,ctx.board?.find(e=>e.id===target),cardFor,{actor:source}),
  chest.inspectReplay(ctx,actor.entityId,target,cardFor),
  inspectUpgradeReplay(ctx,actor.entityId,target,cardFor),inspectFreeRefreshReplay(ctx,actor.entityId,target,cardFor),
  randomRefresh.inspectReplay(ctx,actor.entityId,target,cardFor),
  spellDiscount.inspectReplay(ctx,actor.entityId,target,cardFor),
  taught.binding(ctx,target,cardFor,{zone:'PLAY',actor})
   &&_reqBattlecryRepeat().battlecryRepeats(ctx,cardFor,{replays:actor.replays,source:ctx.board.find(e=>e.id===target)})?.status==='known'].filter(Boolean).length===1);
}
function actorExpectation(ctx,action,cardFor){
 const context=runtime.stamp(ctx),actor=actors.sourceBinding(ctx,actors.findSource(ctx,action.entityId),cardFor),
  target=ctx.board?.find(e=>e.id===action.target);
 if(!context||!actor||actor.cardId!==ID||!target||target.tags?.CONTROLLER!==ctx.playerId||target.tags.CARDTYPE!=='MINION'
  ||!integer(ctx.gold)||ctx.gold<actor.cost||ctx.flags?.heroReplayOptionUsed?.[action.entityId]!=null)return null;
 return {schemaVersion:1,context,actor,
  targetEntityId:action.target,targetCardId:target.cardId};
}
function optionBound(state,action,{blockedResource=false}={}){
 const options=state.parser?.options;
 if(!(blockedResource?actors.matchesAction(action):action.kind==='heroPower'&&action.cardId===ID)||state.phase!=='recruit'||state.pendingChoice||!options||options.sent
  ||!integer(options.seq)||action.basedOnRevision!==options.seq||!integer(action.optionIndex)
  ||action.subOptionIndex!=null||(action.subOptions||[]).length
  ||typeof state.parser.optionsCaughtUp==='function'&&!state.parser.optionsCaughtUp())return false;
 if(blockedResource){
  const option=options.list.find(o=>o.index===action.optionIndex&&o.entityId===action.entityId&&o.cardId===action.cardId);
  return option?.type==='POWER'&&['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA','REQ_HAND_NOT_FULL'].includes(option.error)
   &&!(option.subOptions||[]).length&&(!(option.targets||[]).length
    ||option.targets.some(t=>t.entityId===action.target&&t.error==='NONE'));
 }
 return require('../actions').legalActions(state,options).some(a=>a.kind==='heroPower'&&a.cardId===ID&&a.entityId===action.entityId
  &&a.optionIndex===action.optionIndex&&(a.targets||[]).includes(action.target)&&require('../actions').matchesLegalAction(action,a));
}
function primaryCandidates(base,ctx,brain,source,durationMs){
 return [quality.bindCandidate(base,ctx,brain),resource.bindCandidate(base,ctx,brain),
  bounty.bindReplayCandidate(base,ctx,brain),chest.bindReplayCandidate(base,ctx,brain),
  taught.bindReplayCandidate(base,ctx,brain),randomRefresh.bindReplayCandidate(base,ctx,brain),spellDiscount.bindReplayCandidate(base,ctx,brain),
  bindUpgradeCandidate(base,ctx,brain),bindFreeRefreshCandidate(base,ctx,brain),
  ...tribal.buildCandidates({action:{...base.action,targets:[base.action.target]},entity:source,ctx,brain,durationMs})].filter(Boolean);
}
function compileCandidate({brain,ctx,input,source,actor,durationMs}){
  const cardFor=cid=>brain.card(cid);
  const base={action:input,cost:actor.cost,durationMs,utility:0},supported=primaryCandidates(base,ctx,brain,source,durationMs);
  if(supported.length!==1)return [];
  const candidate=supported[0],expected=node=>actorExpectation(node,input,cardFor),initial=expected(ctx);
  if(!initial)return [];
  const actionFor=node=>{const a=candidate.actionForState?candidate.actionForState(node):candidate.action,e=expected(node);
   return a&&e?{...a,shudderActorExpected:e}:null;};
  const wrapApply=fn=>(draft,node)=>{
   if(!expected(node))return false;
   const applied=fn?.(draft,node);
   if(applied===false)return false;
   if(applied?.status&&applied.status!=='modeled')return applied;
   // This observed Option can fund one forecast invocation. Fresh real game
   // options, rather than an inferred per-turn limit, decide later uses.
   draft.flags={...draft.flags,heroReplayOptionUsed:{...draft.flags?.heroReplayOptionUsed,[input.entityId]:input.basedOnRevision}};return true;
  };
  return [{...candidate,action:actionFor(ctx),actionForState:actionFor,
   validate:node=>(!candidate.validate||candidate.validate(node))&&!!expected(node),
   apply:wrapApply(candidate.apply),
   ...(candidate.boundedOutcomesFor?{boundedOutcomesFor:(node,opts={})=>candidate.boundedOutcomesFor(node,{...opts,
    transition:variant=>opts.transition({...variant,action:actionFor(node),actionForState:actionFor,apply:wrapApply(variant.apply)})})}:{})}];
}
function buildCandidates({brain,ctx,state,action,durationMs=1400,blockedResource=false}){
 const source=actors.findSource(ctx,action.entityId),cardFor=cid=>brain.card(cid),actor=actors.sourceBinding(ctx,source,cardFor);
 if(!actor||action.kind!=='heroPower'||source.cardId!==ID||actor.cost>ctx.gold)return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const input={...action,cardId:ID,target,targetZone:'PLAY',basedOnRevision:state.parser.options.seq,...actors.actionFields(actor)};
  return optionBound(state,input,{blockedResource})?compileCandidate({brain,ctx,input,source,actor,durationMs}):[];
 });
}
function deploymentTargetCandidates({brain,ctx,state,candidates,durationMs=1400}){
 const shared=require('./planning-state'),targets=shared.observedDeployments(ctx,candidates),out=[],existing=new Set(),
  cardFor=cid=>brain.card(cid),options=state.parser?.options;
 if(!options||!integer(options.seq))return out;
 for(const candidate of candidates){
  const a=candidate.action;if(a.kind!=='heroPower'||a.cardId!==ID)continue;
  for(const target of a.target!=null?[a.target]:a.targets||[])existing.add(a.entityId+':'+target);
 }
 for(const source of ctx.heroPowers||[]){
  const actor=actors.sourceBinding(ctx,source,cardFor);if(!actor||actor.cardId!==ID)continue;
  const option=options.list.find(o=>o.type==='POWER'&&o.entityId===actor.entityId&&o.cardId===ID
   &&integer(o.index)&&!(o.subOptions||[]).length);
  if(!option)continue;
  for(const target of targets.values()){
   const key=actor.entityId+':'+target.id;if(existing.has(key))continue;
   const action={kind:'heroPower',entityId:actor.entityId,cardId:ID,target:target.id,targets:[target.id],targetZone:'PLAY',
    optionIndex:option.index,basedOnRevision:options.seq,subOptions:[],forecastOnly:true,...actors.actionFields(actor),
    reason:'部署已观察到的随从后，比较当前英雄战吼重放；真实出手等待新合法选项'};
   out.push(shared.afterDeploymentCandidate({ctx,target,action,cost:actor.cost,durationMs,build:node=>{
    const currentSource=node.heroPowers?.find(e=>(e.id??e.entityId)===actor.entityId&&e.cardId===ID),
     currentActor=actors.sourceBinding(node,currentSource,cardFor);
    if(!currentActor)return null;
    const input={...action,...actors.actionFields(currentActor)};
    return compileCandidate({brain,ctx:node,input,source:currentSource,actor:currentActor,durationMs})[0]??null;
   }}));existing.add(key);
  }
 }
 return out;
}
// Preserve a currently observed targeted option behind a real resource prefix.
// The funded context only compiles existing models. Their dynamic binders and
// the common payment transition still require each later node to pay; actual
// preflight uses optionBound's ordinary legal branch after fresh observations.
function buildResourceBlockedCandidates({brain,ctx,state,durations}){
 const cardFor=cid=>brain.card(cid),out=[];
 for(const option of state.parser?.options?.list||[]){
  if(!['REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA','REQ_HAND_NOT_FULL'].includes(option.error))continue;
  const source=actors.findSource(ctx,option.entityId),actor=actors.sourceBinding(ctx,source,cardFor),kind=actors.actionKind(source?.cardId);
  const handBlocked=option.error==='REQ_HAND_NOT_FULL';
  if(!actor||!kind||!integer(ctx.gold)||(handBlocked?ctx.hand.length<ctx.handMax:actor.cost<=ctx.gold))continue;
  const future={...ctx,gold:Math.max(ctx.gold,actor.cost)},durationMs=durations[kind];
  // A resource error can omit targets entirely. The fixed, bound actor only
  // replays an owned friendly Battlecry, and the primary compilers below
  // retain only complete modeled current targets. Explicit target errors
  // still exclude their rows; actual execution always needs a fresh list.
  const targets=option.targets?.length?option.targets.filter(t=>t.error==='NONE').map(t=>t.entityId)
   :ctx.board.map(e=>e.id);
  for(const target of new Set(targets)){
   const action={kind,entityId:actor.entityId,cardId:actor.cardId,target,targetZone:'PLAY',targets:[target],subOptions:[],
    optionIndex:option.index,basedOnRevision:state.parser.options.seq,...actors.actionFields(actor)};
   if(!optionBound(state,action,{blockedResource:true}))continue;
   const rows=kind==='heroPower'?buildCandidates({brain,ctx:future,state,action,durationMs,blockedResource:true})
    :primaryCandidates({action,cost:actor.cost,durationMs,utility:0},future,brain,source,durationMs);
   if(rows.length===1){const c=rows[0];out.push({...c,forecastOnly:true,
    validate:node=>(!handBlocked||node.hand.length<node.handMax)&&(!c.validate||c.validate(node))});}
  }
 }
 return out;
}
function validateAction(state,action,cardFor,cards=null){
 if(!optionBound(state,action)||!primaryModel(action))return false;
 const ctx=runtime.fromState(state,cardFor),e=ctx&&actorExpectation(ctx,action,cardFor);
 return !!e&&equal(e,action.shudderActorExpected)&&actors.parametersMatch(action,e.actor)
  &&primaryModel(action).validateAction(state,action,cardFor,cards);
}
function capture(state,action,cardFor){
 const ctx=typeof cardFor==='function'?runtime.fromState(state,cardFor):null,source=ctx&&actors.findSource(ctx,action.entityId);
 return {context:runtime.observedStamp(state),watermark:state.parser?.lineNumber??null,source:source?structuredClone(source):null,
  expected:ctx&&actorExpectation(ctx,action,cardFor),optionBound:optionBound(state,action),
  actor:ctx&&actors.sourceBinding(ctx,source,cardFor,{allowSpent:true}),
  ...(ctx&&captureElementalShopReplay(state,action,ctx,source,cardFor))};
}
function captureElementalShopReplay(state,action,ctx,source,cardFor){
 const e=action.tribalBattlecryReplayExpected, rule=require('./tribal-battlecry').shopBuffRules[e?.targetCardId];
 if(rule?.race!=='ELEMENTAL'||e.actor.cost!==0||state.parser.clientBuild!==260747)return null;
 const current=require('../data/current-visible-state'),ledger=state.parser.lifeResourceLedger(),
  total=ctx.shopRaceBuffs?.entries.find(row=>row.installationCardId==='BG_ShopBuff_Elemental'),
  mark=total&&state.entities.get(total.enchantmentEntityId);
 const sourceBound=source?.id===action.entityId&&source.tags.CONTROLLER===ctx.playerId
  &&current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})&&actors.heroDefinitionMatches(cardFor(source.cardId))
  &&(source.tags.COST==null||source.tags.COST===0&&current.currentTag(source,'COST'));
 return {elementalShopReplay:{sourceBound,streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
  mark:mark&&{id:mark.id,amounts:[total.attack,total.health],
   changes:[1,2].map(n=>mark.tagSources?.[`TAG_SCRIPT_DATA_NUM_${n}`])},
  frames:ledger.identityFrames.filter(f=>f.entityId===e.targetEntityId&&f.cardId===e.targetCardId)}};
}
function verifyElementalShopReplay(action,before,after,p,q){
 const e=action.tribalBattlecryReplayExpected,a=p?.elementalShopReplay,b=q?.elementalShopReplay;
 if(!a||!b||a.lost||b.lost||a.streamId!==b.streamId||a.epoch!==b.epoch||!a.sourceBound||!b.sourceBound
  ||!a.mark||a.mark.id!==b.mark?.id||!equal(e.context,p.context)||!equal(e.context,q.context)
  ||!action.activationNativeStatsExpected)return false;
 const owner=e.context.playerId,source=frame=>frame.type==='POWER'&&frame.channel==='PowerTaskList'
  &&frame.entityId===action.entityId&&frame.cardId===ID&&frame.owner===owner
  &&frame.targetId===action.target&&frame.line>p.watermark;
 const frames=b.frames.filter(frame=>frame.completed&&frame.type==='POWER'&&frame.channel==='PowerTaskList'
  &&frame.line>p.watermark&&frame.owner===owner&&frame.completedAtSource.line<=q.watermark&&frame.parents.some(source));
 const origins=frames.map(frame=>frame.parents.find(source));
 const play=origins.length&&frames[0].parents.find(frame=>frame.type==='PLAY'&&frame.channel==='PowerTaskList'
  &&frame.entityId===action.entityId&&frame.cardId===ID&&frame.owner===owner&&frame.targetId===action.target
  &&frame.line>p.watermark&&frame.line<origins[0].line);
 if(!play||!origins.every(frame=>frame.frameId===origins[0].frameId))return false;
 const freshUse=key=>q.source?.tagSources?.[key]?.causes?.some(frame=>frame.frameId===play.frameId);
 if((p.source.tags.EXHAUSTED??0)!==0||q.source.tags.EXHAUSTED!==1||!freshUse('EXHAUSTED')
  ||q.source.tags.HEROPOWER_ACTIVATIONS_THIS_TURN!==(p.source.tags.HEROPOWER_ACTIVATIONS_THIS_TURN??0)+1
  ||!freshUse('HEROPOWER_ACTIVATIONS_THIS_TURN'))return false;
 const count=e.battlecry.count,rule=require('./tribal-battlecry').shopBuffRules[e.targetCardId],
  delta=e.battlecry.nativePrimary.currentPair.map(n=>n*count*rule.loops);
 if(!delta.every((value,i)=>integer(a.mark.amounts[i])&&b.mark.amounts[i]===a.mark.amounts[i]+value
  &&b.mark.changes[i]?.channel==='PowerTaskList'
  &&frames.some(f=>b.mark.changes[i].line>f.line&&b.mark.changes[i].line<=f.completedAtSource.line))
  ||!_reqBattlecryRepeat().verifyRepeatSources(e.battlecry,before.tribalBattlecryModifiers,after.tribalBattlecryModifiers,
   owner,{replays:e.actor.replays}))return false;
 action.elementalShopReplayReceipt={status:'confirmed',markerEntityId:b.mark.id,attack:delta[0],health:delta[1]};
 return true;
}
function verify(action,before,after){
 const e=action.shudderActorExpected,p=before?.shudderActorProof,q=after?.shudderActorProof,model=primaryModel(action);
 if(model===tribal&&p?.optionBound&&e?.schemaVersion===1&&actors.parametersMatch(action,e.actor)
  &&e.targetEntityId===action.target&&e.actor.cost===0&&Number.isFinite(before.gold)&&before.gold===after.gold
  &&verifyElementalShopReplay(action,before,after,p,q))return 'confirmed';
 if(action.kind!=='heroPower'||action.cardId!==ID||!model||e?.schemaVersion!==1||!equal(e,p?.expected)||!p.optionBound
  ||!equal(e.actor,p.actor)||!equal(e.actor,q?.actor)||!equal(e.context,p.context)||!equal(e.context,q.context)
  ||!actors.parametersMatch(action,e.actor)||e.targetEntityId!==action.target
  ||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark
  ||!Number.isFinite(before.gold)||after.gold!==before.gold-e.actor.cost+
    (model===taughtPrimary?(action.taughtSpellExpected.goldGain??0):0))return 'unobserved';
 const fresh=key=>require('../data/current-script-slots').currentUpdate(q.source,key,p.watermark,q.watermark),
  exhausted=p.source?.tags.EXHAUSTED===0&&q.source?.tags.EXHAUSTED===1&&fresh('EXHAUSTED'),
  oldUses=p.source?.tags.HEROPOWER_ACTIVATIONS_THIS_TURN,newUses=q.source?.tags.HEROPOWER_ACTIVATIONS_THIS_TURN,
  used=integer(oldUses)&&newUses===oldUses+1&&fresh('HEROPOWER_ACTIVATIONS_THIS_TURN');
 if(!exhausted&&!used||!model.verify(action,before,after))return 'unobserved';
 if(action.battlecryCallbacksExpected&&!require('./battlecry-callback-receipt').verify(action,before,after))return 'unobserved';
 return 'confirmed';
}
module.exports={ID,supportedTargets,buildCandidates,deploymentTargetCandidates,buildResourceBlockedCandidates,validateAction,capture,verify,
 buildUpgradeDiscountCandidates,validateUpgradeReplay,captureUpgradeReplay,verifyUpgradeReplay,
 buildFreeRefreshBattlecryReplayCandidates,inspectFreeRefreshReplay};
