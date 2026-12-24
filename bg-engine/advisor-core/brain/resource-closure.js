'use strict';
const _reqActions = () => require('../actions');
const _reqTurnPlanner = () => require('./turn-planner');
const _reqTurnPlanContract = () => require('./turn-plan-contract');
const _reqPurchaseTrinketResources = () => require('./purchase-trinket-resources');
const _reqObservedRefill = () => require('./observed-refill');

// Turn-level resource closure. The planner can find a locally good action and
// still leave gold unspent; this check makes that visible and, when enabled,
// asks for one more spend search. It never invents a purchase that is not legal.
function checkClosure({ gold = null, buyCost = null, reserves = 0, reserveProof=null, legal = [] } = {}) {
  if(!Number.isFinite(gold)||gold<0)return {closed:false,status:'unknown',reason:'unknown-gold',spendable:null,deficit:null,suggestions:[]};
  const proved=reserveProof?.kind==='current-purchase'&&reserveProof.valid===true&&reserveProof.entityId!=null
    &&Number.isFinite(reserveProof.cost)&&reserveProof.cost>=reserves;
  const spendable = Math.max(0, gold
    - (proved&&Number.isFinite(reserves) ? Math.max(0, reserves) : 0));
  const cost = Number.isFinite(buyCost) ? Math.max(0, buyCost) : 3;
  if (spendable <= 0) return { closed: true, reason: 'no-spendable-gold', spendable, deficit: 0, suggestions: [] };
  const canBuy = legal.some(action => action?.kind === 'buy');
  const canLevel = legal.some(action => action?.kind === 'techUp');
  const canRefresh = legal.some(action => action?.kind === 'refresh');
  const suggestions = [canBuy ? 'buy' : null, canLevel ? 'techUp' : null,
    canRefresh ? 'refresh' : null].filter(Boolean);
  if (spendable < cost) {
    return { closed: false, reason: 'below-minimum-purchase', spendable, deficit: spendable, suggestions };
  }
  if (!suggestions.length) {
    return { closed: false, reason: 'no-legal-spend', spendable, deficit: spendable, suggestions: [] };
  }
  return { closed: false, reason: 'spendable-gold-remains', spendable, deficit: spendable, suggestions };
}

const planInputs=new WeakMap();
function bindPlanInput(plan,input){planInputs.set(plan,input);return plan;}
function pruneBoundPlan(plan,{budgetMs,now}={}){
 const input=planInputs.get(plan);return !input||input.diagnosticOnly||!Number.isFinite(input.remainingMs)
  ?plan:bindPlanInput(pruneUnusedPurchases(input,plan,{reserve:Math.max(0,budgetMs??0),...(now?{now}:{})}),input);
}
function planResourceClosure({state,snapshot=state,candidates=[],budget={},...options}){
 const planner=_reqTurnPlanner();
 const input={...options,snapshot,candidates,
  ...(budget.budgetMs!=null?{budgetMs:budget.budgetMs}:{}),
  ...(budget.remainingMs!=null?{remainingMs:budget.remainingMs}:{})};
 const result=planner.planTurn(input);
 return bindPlanInput({...result,resourceClosure:checkClosure({gold:result.resourceOutcome.gold,legal:options.legal})},input);
}
function pruneUnusedPurchases(input,result,{reserve,total=reserve,now=input.now??(()=>require('node:perf_hooks').performance.now()),started=now('resource-closure.start')}={}){
 const candidates=input.candidates;
 const removed=[];let attempts=0;
 if(reserve>0)for(let pass=0;pass<(input.maxDepth??3);pass++){
  const selected=result.lines?.find(line=>sequenceIdentity(line.steps)===sequenceIdentity(result.steps));
  const held=selected?.hand??selected?.semanticState?.hand;
  if(!selected?.completion?.closed||!Array.isArray(held)||selected.steps.length<2)break;
  let improved=false;
  for(let i=0;i<selected.steps.length;i++){
   const step=selected.steps[i],candidate=candidates.find(c=>c.action.kind===step.kind&&c.action.entityId===step.entityId);
   if(step.kind!=='buy'||!(candidate?.cost>0)||!held.some(e=>e.id===step.entityId&&e.cardId===step.cardId)
    ||selected.steps.slice(i+1).some(a=>a.entityId===step.entityId||a.target===step.entityId))continue;
   const remaining=Math.min(reserve,total-(now('resource-closure.prune')-started));if(remaining<=0)break;
   attempts++;const shortened=selected.steps.filter((_,index)=>index!==i),
    line=planKnownSequence({...input,now,deadline:started+total,budgetMs:remaining},shortened,
     {terminalObservation:selected,resumePrefix:_reqTurnPlanner().prefixForLine(selected,i)});
   if(!line||!(line.score>selected.score+.00001||Math.abs(line.score-selected.score)<.00001&&line.durationMs<selected.durationMs))continue;
   const next=retainClosedIncumbent(result,[line],input.legal,{remainingMs:input.remainingMs});
   if(next===result)continue;
   removed.push({entityId:step.entityId,cardId:step.cardId,paid:candidate.cost,before:selected.score,after:line.score});
   result=next;improved=true;break;
  }
  if(!improved)break;
 }
 return attempts?{...result,unusedPurchaseComparison:{attempts,removed,policy:'replayed-whole-sequence; no name or role ban'}}:result;
}
function isPreMergeClosedMixedLine(line){
 return line?.foundationProof?.closed===false&&line.foundationProof.preMergeClosed===true
  &&!!line.tripleResourceObservationRequired
  &&Array.isArray(line.completion?.obligations)&&line.completion.obligations.length===1
  &&line.completion.obligations[0]==='observe-mixed-triple-merge-and-reward'
  &&line.resourceOutcome?.capacityDeterministic===false
  &&!(line.steps||[]).some(s=>s.kind==='sell'||s.sacrificesFriendly===true);
}
function closedLines(lines,legal,{remainingMs=null,comparisonOnly=false,snapshot=null}={}){
 return [...lines||[]].filter(line=>{
  const mixed=isPreMergeClosedMixedLine(line),
   admissible=line.completion?.closed===true&&line.foundationProof?.closed!==false&&!line.completion.obligations?.length||mixed;
  return line.score>0&&line.steps?.length&&admissible
   &&line.diagnosticOnly!==true&&line.executable!==false&&Number.isFinite(line.durationMs)&&line.durationMs>=0
   &&(Number.isFinite(remainingMs)?line.durationMs+600<=remainingMs:comparisonOnly===true
     ||!mixed&&snapshot&&_reqTurnPlanContract().isKnownOwnedShortRefill(line,{...snapshot,legal}))
   &&legal.some(a=>_reqActions().matchesLegalAction(line.steps[0],a));
 }).sort((a,b)=>b.score-a.score||a.durationMs-b.durationMs);
}
function selectClosedLine(lines,legal,options){
 return closedLines(lines,legal,options)[0]||null;
}
// Only same-decision, still-admitted lines belong here. The caller removes
// vetoed actions from every step, not just the first sale. A bounded retry
// can preserve a complete incumbent without claiming its search completed.
function retainClosedIncumbent(result,lines,legal,options={}){
 const eligible=closedLines(lines,legal,options),line=eligible[0];
 if(!line)return result;
 const promote=!result.firstAction||!(result.completion?.closed||isPreMergeClosedMixedLine(result))||result.score<line.score;
 if(!promote&&!options.keepAlternatives)return result;
 const prior=result.lines||[],identity=sequenceIdentity(line.steps),seen=new Set();
 const retained=options.keepAlternatives?[...(promote?[line]:[]),...prior,...eligible].filter(row=>{
  const key=sequenceIdentity(row.steps);if(seen.has(key))return false;seen.add(key);return true;
 }):[line,...prior.filter(other=>sequenceIdentity(other.steps)!==identity)];
 if(!promote)return {...result,lines:retained};
 return {...result,...line,firstAction:line.steps[0],estimatedDurationMs:line.durationMs,
  resourceClosure:checkClosure({gold:line.resourceOutcome?.gold,legal}),
  lines:retained,
  searchStatus:result.searchStatus,timedOut:result.timedOut,searchStopReason:result.searchStopReason,
  retainedClosedLine:{scope:options.comparisonOnly===true?'same-current-root-comparison':'same-current-decision',
   steps:line.steps.length,score:line.score,
   ...(options.comparisonOnly===true?{comparisonOnly:true,remainingTimeKnown:Number.isFinite(options.remainingMs),
    executionAuthority:'unchanged-from-original-line'}:{})}};
}
// Re-run one observed modeled sequence through the ordinary transition engine.
// This is an incumbent for a bounded comparison, not proof that no better
// sequence exists. Old expected effects are never copied into the new state.
const sequenceKey=a=>JSON.stringify([a?.kind,a?.entityId,a?.cardId??null,a?.target??null,
 a?.subOptionIndex??null,a?.position??null]);
const sequenceIdentity=steps=>JSON.stringify((steps||[]).map(sequenceKey));
function matchesKnownStep(action,expected){
 return !!action&&!!expected&&action.kind===expected.kind&&action.entityId===expected.entityId
  &&(action.cardId??null)===(expected.cardId??null)&&(action.target??null)===(expected.target??null)
  &&(expected.buyerId==null||action.buyerId===expected.buyerId)
  &&(expected.position==null||action.position===expected.position)
  &&(expected.subOptionCardId!=null?action.subOptionCardId===expected.subOptionCardId
   :(action.subOptionIndex??null)===(expected.subOptionIndex??null));
}
function goldenClosedDeployment(line,{snapshot,cards}){
 const action=line.steps?.at(-1),state=line.semanticState,
  held=snapshot.hand?.find(e=>e.id===action?.entityId&&e.cardId===action?.cardId
   &&e.projectionOnly!==true&&e.generated!==true
   &&e.tags?.CONTROLLER===snapshot.playerId&&e.tags?.ZONE==='HAND'&&e.tags?.CARDTYPE==='MINION');
 if(line.searchStatus!=='model_boundary'
  ||![require('./triple-reward').BOUNDARY,'golden-play-reward-requires-observation'].includes(line.boundaryReason)
  ||action?.kind!=='play'||action.sacrificesFriendly||action.magneticOnly||!held
  ||require('./copy-eligibility').goldenPlayReward(held,snapshot,cards)==='none'
  ||(line.resourceOutcome?.boardSize??0)<snapshot.board.length
  ||!(line.board||state?.board||[]).some(e=>e.id===action.entityId&&e.cardId===action.cardId)
  ||(line.hand||state?.hand||[]).some(e=>e.id===action.entityId))return false;
 return !state||!Object.entries(state.flags||{}).some(([k,v])=>v&&k.endsWith('ObservationRequired')&&k!=='tripleObservationRequired');
}
function closesDeployment(line,{snapshot,cards},{ownedOnly=false}={}){
 const action=line.steps?.at(-1),row=line.foundationProof?.steps?.at(-1);
 if(ownedOnly&&!snapshot.hand?.some(e=>e.id===action?.entityId&&e.cardId===action.cardId))return false;
 return require('./battlecry-resource').closedDeployment(line,snapshot)
  ||!ownedOnly&&_reqPurchaseTrinketResources().hasClosedDeploymentProof(action,{...snapshot,cards},row,line)
  ||line.searchStatus==='model_boundary'&&require('./quilboar-cycle').hasClosedDeploymentProof(action,{...snapshot,cards},row,line)
  ||goldenClosedDeployment(line,{snapshot,cards});
}
function planKnownSequence(input,steps,{terminalObservation=null,resumePrefix=null,allowOwnedDeployment=false}={}){
 if(!Array.isArray(steps)||!steps.length||steps.length>(input.maxDepth??3))return null;
 // A capacity-blocked root play can have no position yet; after the real
 // opening sale, its current candidate supplies one. Re-evaluate that
 // placement. A known choice keeps its card identity across option revisions.
 const identities=new Set(steps.map(a=>JSON.stringify([a.kind,a.entityId])));
 const candidates=input.candidates.filter(c=>identities.has(JSON.stringify([c.action.kind,c.action.entityId]))).map(candidate=>({...candidate,validate:node=>{
  const expected=steps[node.steps.length];
  if(!expected||!node.steps.every((a,i)=>matchesKnownStep(a,steps[i])))return false;
  let action=candidate.action;
  // The transition already binds this parent's effects. Most sequence steps
  // have a fixed physical identity; do not rebuild their native forecast just
  // to compare it again. Dynamic identities/positions still use the binder,
  // and every resulting step is matched below before accepting the line.
  if(!matchesKnownStep(action,expected)){
   action=candidate.actionForState?candidate.actionForState(node):action;
   if(action&&candidate.positionForState)action={...action,position:candidate.positionForState(node)};
  }
  return matchesKnownStep(action,expected)&&(!candidate.validate||candidate.validate(node));
 },...(candidate.actionForState?{actionForState:(node,options)=>{
  const action=candidate.actionForState(node,options),expected=steps[node.steps.length];
  return expected?.subOptionCardId!=null&&action?.subOptionCardId!==expected.subOptionCardId?null:action;
 }}:{})}));
 const prefix=resumePrefix?.snapshot===input.snapshot?resumePrefix:null;
 const ordered=steps.slice(prefix?.node.steps.length??0).map(step=>candidates.find(c=>matchesKnownStep({...c.action,position:step.position},step)));
 const result=_reqTurnPlanner().planTurn({...input,candidates,width:1,maxLines:1,maxDepth:steps.length,
  completeSequenceDepth:steps.length,...(prefix?{resumePrefix:prefix,baselineValue:prefix.baseline}:{}),
  ...(ordered.every(Boolean)?{orderedOpening:ordered}:{})});
 // An unused-purchase comparison may retain the selected line's same final
 // observation boundary. Recompute its known prefix, never continue beyond
 // the unknown effect or turn it into a fully modeled sequence.
 const sameTerminalObservation=line=>terminalObservation?.searchStatus==='model_boundary'
  &&line.searchStatus==='model_boundary'
  &&sequenceKey(line.steps.at(-1))===sequenceKey(terminalObservation.steps?.at(-1))
  &&line.foundationProof?.steps?.at(-1)?.known!=null
  &&line.foundationProof.steps.at(-1).known===terminalObservation.foundationProof?.steps?.at(-1)?.known;
 const line=result.lines.find(line=>{
  const last=line.foundationProof?.steps?.at(-1),purchase=!!last?.ownedPurchaseDeployment
   &&_reqPurchaseTrinketResources().hasClosedDeploymentProof(
    line.steps.at(-1),{...input.snapshot,cards:input.cards},last,line),
   owned=allowOwnedDeployment&&closesDeployment(line,input,{ownedOnly:true});
  return line.steps?.length===steps.length&&line.steps.every((a,i)=>matchesKnownStep(a,steps[i]))
   &&line.completion?.closed===true&&!line.completion.obligations?.length
   &&line.foundationProof?.closed!==false&&!line.foundationProof?.steps?.some((s,index)=>s.known!==true
    &&!(s.known==='bounded'&&require('./engine-transition').completeAdmissiblePrefix(line))
    &&!(purchase&&(index===steps.length-2&&s.known==='bounded'||index===steps.length-1))
    &&!(index===steps.length-1&&(owned||sameTerminalObservation(line))))
   &&(line.searchStatus==='complete'||purchase||owned||sameTerminalObservation(line));
 });
 return line?{...line,firstAction:line.steps[0],estimatedDurationMs:line.estimatedDurationMs??line.durationMs,
  combatPresence:require('./deployment-opportunity').combatPresence(line.board,line.hand??line.semanticState?.hand??[]),
  scope:line.searchStatus==='model_boundary'
   ?allowOwnedDeployment?'revalidated-current-observation-ending':'revalidated-same-observation-ending':'revalidated-known-sequence'}:null;
}
// Bind a short CURRENT candidate dependency through the same planner/T. The
// wide beam can discard its temporarily weaker sale/buy prefixes before the
// replacement is deployed. This supplies a closed incumbent, not a new engine
// or a stored forecast whose old effects could authorize input.
function planCandidateSequence(input,ordered){
 if(!Array.isArray(ordered)||!ordered.length||ordered.length>(input.maxDepth??3))return null;
 const candidates=ordered.map((candidate,index)=>({...candidate,validate:node=>node.steps.length===index
  &&(!candidate.validate||candidate.validate(node))}));
 const result=_reqTurnPlanner().planTurn({...input,candidates,width:1,maxLines:1,maxDepth:ordered.length,
  completeSequenceDepth:ordered.length});
 const closedDeployment=line=>closesDeployment(line,input);
 const line=result.lines.find(line=>line.steps?.length===ordered.length
  &&line.completion?.closed===true&&!line.completion.obligations?.length&&line.foundationProof?.closed!==false
  &&!line.foundationProof?.steps?.some((step,index)=>step.known!==true
    &&!(index===0&&step.known==='bounded'&&input.initialNativeBranch?.ownedRefillPrefix
      &&_reqObservedRefill().matchesOwnedSpellPrefix(input.initialNativeBranch.ownedRefillPrefix,
       line.steps[0],input.initialNativeBranch.transition)&&sequenceKey(line.steps[0])===sequenceKey(input.initialNativeBranch.action)
      &&line.steps.slice(1).every(a=>a.kind==='play'
       &&input.initialNativeBranch.ownedRefillPrefix.ownedContinuationEntityIds.includes(a.entityId)))
    &&!(step.known==='bounded'&&require('./engine-transition').completeAdmissiblePrefix(line))
    &&!(index===ordered.length-2&&step.known==='bounded'&&_reqPurchaseTrinketResources().hasClosedDeploymentProof(
      line.steps.at(-1),{...input.snapshot,cards:input.cards},line.foundationProof.steps.at(-1),line))
    &&!(index===ordered.length-1&&closedDeployment(line)))
  &&(line.searchStatus==='complete'||closedDeployment(line)));
 return line?{...line,firstAction:line.steps[0],estimatedDurationMs:line.estimatedDurationMs??line.durationMs,
  scope:line.searchStatus==='model_boundary'?'current-owned-deployment-closed-resource-arrival-unobserved':'current-candidate-closed-sequence'}:null;
}
function* spellSetupOpenings(input,{sellRank,chooseCastTarget}={}) {
 const {snapshot,candidates,legal,remainingMs,cards}=input;
 if(input.diagnosticOnly||!Number.isFinite(remainingMs)||remainingMs<=0
  ||snapshot.board.length!==(snapshot.boardMax??7))return;
 const held=new Map(snapshot.hand.map(e=>[e.id,e])),shop=new Map(snapshot.shop.map(e=>[e.id,e]));
 const cardFor=id=>cards?.getCard?.(id,false),quality=require('./board-entry').entrySpellQuality;
 const {inspectGuideSpellSource,primaryCastCount}=require('./guide-spell-source');
 const {hooktailGrowth,spellTriggerSource}=require('./spell-trigger-source');
 const castGrowth=e=>{
  const growth=e&&!e.tags.SILENCED&&!e.tags.DORMANT&&hooktailGrowth(e,cardFor);
  return growth?growth.attack+growth.health:0;
 };
 const repeatSource=e=>primaryCastCount([e],{targeted:true})>1
  ?inspectGuideSpellSource(e,cardFor,snapshot.playerId):null;
 const repeatSources=snapshot.board.map(repeatSource).filter(Boolean);
 const currentCasts=primaryCastCount(repeatSources,{targeted:true}),entryIds=new Map();
 for(const e of [...held.values(),...shop.values()]){
  const owned=held.has(e.id);
  if(e.tags.CONTROLLER!==(owned?snapshot.playerId:snapshot.botPlayerId)||e.tags.ZONE!==(owned?'HAND':'PLAY'))continue;
  const gain=quality(e,cardFor);
  const repeat=repeatSource({...e,tags:{...e.tags,CONTROLLER:snapshot.playerId,ZONE:'PLAY'}});
  const growth=castGrowth(e);
  if(gain||repeat||growth)entryIds.set(e.id,{gain,repeat,growth});
 }
 if(!entryIds.size)return;
 const buys=new Map(candidates.filter(c=>c.action.kind==='buy'&&c.addHand?.id===c.shopEntity)
  .map(c=>[c.shopEntity,c]));
 const deployments=candidates.filter(c=>c.action.kind==='play'&&c.addBoard&&entryIds.has(c.addBoard.id)
  &&!c.action.magneticOnly&&(held.has(c.addBoard.id)||buys.has(c.addBoard.id)));
 const friendlyTargets=new Set(snapshot.board.map(e=>e.id)),castEffects=new Map();
 for(const c of candidates){
  const spell=held.get(c.handEntity)??shop.get(c.handEntity);
  if(c.action.kind!=='play'||!spell||c.action.entityId!==spell.id||c.action.cardId!==spell.cardId
   ||!held.has(spell.id)&&!buys.has(spell.id))continue;
  const expected=c.action.guideSpellExpected;
  const qualityCast=expected?.sources?.some(s=>s.family==='tavern-spell-primary'&&s.entityId===spell.id
   &&s.cardId===spell.cardId&&Number.isFinite(s.attack)&&Number.isFinite(s.health));
  const repeatCast=friendlyTargets.has(c.action.target)&&(c.deferredGuideSpell||expected);
  const tavernCast=spellTriggerSource(spell,cardFor)==='tavern'&&(qualityCast||c.currentPrimaryOrderHint);
  if(qualityCast||repeatCast||tavernCast)castEffects.set(c,{qualityCast,repeatCast,tavernCast});
 }
 if(!deployments.length||!castEffects.size)return;
 const castsBySource=new Map();
 for(const cast of castEffects.keys()){
  if(!castsBySource.has(cast.handEntity))castsBySource.set(cast.handEntity,[]);
  castsBySource.get(cast.handEntity).push(cast);
 }
 const sales=new Map(candidates.filter(c=>c.removeBoard!=null&&c.action.kind==='sell'&&!c.terminal
  &&legal.some(a=>_reqActions().matchesLegalAction(c.action,a))).map(c=>[c.removeBoard,c]));
 const rank=typeof sellRank==='function'?sellRank():sellRank;
 let qualityOffered=false,growthOffered=false;
 for(const id of rank??[]){
  const sale=sales.get(id);if(!sale)continue;
  const sold=snapshot.board.find(e=>e.id===id),lost=quality(sold,cardFor),lostGrowth=castGrowth(sold);
  for(const play of deployments){
   const {gain,repeat,growth}=entryIds.get(play.addBoard.id);
   const qualityImproves=!qualityOffered&&gain>lost,repeatsImprove=repeat&&primaryCastCount(
    [...repeatSources.filter(s=>s.entityId!==id),repeat],{targeted:true})>currentCasts,
    growthImproves=!growthOffered&&growth>lostGrowth;
   if(!qualityImproves&&!repeatsImprove&&!growthImproves)continue;
   const bodyBuy=shop.has(play.addBoard.id)?buys.get(play.addBoard.id):null;
   if(bodyBuy&&held.size>=(snapshot.handMax??10))continue;
   for(const [spellId,variants] of castsBySource){
    const spellBuy=shop.has(spellId)?buys.get(spellId):null;
    const prefix=[sale,bodyBuy,play,spellBuy].filter(Boolean);
    if(prefix.length+1>(input.maxDepth??3))continue;
    const alternatives=variants.filter(c=>{
     const {qualityCast,repeatCast,tavernCast}=castEffects.get(c);
     return (qualityImproves&&qualityCast||repeatsImprove&&repeatCast||growthImproves&&tavernCast)
      &&c.action.target!==id&&(!c.action.target||friendlyTargets.has(c.action.target));
    });
    if(!alternatives.length)continue;
    const usable=alternatives.filter(c=>{
     const order=[...prefix,c];
     return order.every(step=>Number.isFinite(step.cost)&&Number.isFinite(step.durationMs))
      &&order.reduce((n,step)=>n+step.cost,0)<=snapshot.gold+(sale.gainGold??0)
      &&order.reduce((n,step)=>n+step.durationMs,600)<=remainingMs;
    });
    if(!usable.length)continue;
    // The same recipient must be priced in both orders. When several are
    // bound use the ordinary target policy, not the first board position.
    const targets=[...new Set(usable.map(c=>c.action.target??null))];
    const target=targets.length===1?targets[0]:chooseCastTarget?.(held.get(spellId)??shop.get(spellId),targets);
    const selected=usable.find(c=>(c.action.target??null)===target);
    if(!selected)continue;
    const order=[...prefix,selected];
    if(repeatsImprove&&castEffects.get(selected).repeatCast){
     // Refill once for all currently held copies with the same legal target.
     // The planner rebinds each copy after the preceding spell's own effects.
     for(const [nextId,nextVariants] of castsBySource){
      if(nextId===spellId||!held.has(nextId)||order.length===(input.maxDepth??3))continue;
      const next=nextVariants.find(c=>c.action.target===target&&castEffects.get(c).repeatCast);
      if(next&&order.reduce((n,c)=>n+c.cost,next.cost)<=snapshot.gold+(sale.gainGold??0)
       &&order.reduce((n,c)=>n+c.durationMs,next.durationMs+600)<=remainingMs)order.push(next);
     }
    }
    if(qualityImproves&&castEffects.get(selected).qualityCast)qualityOffered=true;
    if(growthImproves&&castEffects.get(selected).tavernCast)growthOffered=true;
    yield order;
    break;
   }
  }
 }
}
function shopConsumeOpening({snapshot,candidates,legal,remainingMs,maxDepth}){
 if(!Number.isFinite(remainingMs))return [];
 const {matchesLegalAction}=_reqActions(),legalNow=c=>legal.some(a=>matchesLegalAction(c.action,a)),
  buys=new Map(candidates.filter(c=>c.action.kind==='buy'&&!c.terminal&&legalNow(c)).map(c=>[c.action.entityId,c])),
  foodUses=candidates.filter(c=>c.currentPrimaryOrderHint&&c.action.consumeSpellExpected?.guaranteedStats&&legalNow(c));
 if(!foodUses.length)return [];
 let best=[],bestHint=0,bestSameTarget=false;
 for(const cast of candidates){
  if(!cast.action.eonarExpected?.rows.length||cast.terminal)continue;
  const buy=cast.forecastOnly?buys.get(cast.action.entityId):null;
  if(cast.forecastOnly?!buy:!legalNow(cast))continue;
  const prefix=buy?[buy,cast]:[cast];
  if(prefix.length+1>(maxDepth??3)||prefix.reduce((sum,c)=>sum+c.cost,0)>snapshot.gold)continue;
  const duration=prefix.reduce((sum,c)=>sum+c.durationMs,600),rows=cast.action.eonarExpected.rows,
   gain=rows.reduce((sum,row)=>sum+row.attack+row.health,0);
  for(const use of foodUses){
   if(duration+use.durationMs>remainingMs)continue;
   const hint=use.currentPrimaryOrderHint,
    // Rank the work to compare. The shared transitions re-read the updated
    // meals and price the actual retained lower bound before selecting a line.
    value=hint.attack+hint.health+gain,sameTarget=cast.action.target===use.action.target;
   if(value>bestHint||value===bestHint&&sameTarget&&!bestSameTarget){
    bestHint=value;bestSameTarget=sameTarget;best=[...prefix,use];
   }
  }
 }
 return best;
}
function seedCurrentReplacements(input,{budgetMs=80,now=input.now??(()=>require('node:perf_hooks').performance.now())}={}){
 const snapshot=input.snapshot,started=now('replacement-seeds.start'),deadline=started+Math.max(0,budgetMs),lines=[];
 let attempted=0,completed=0;
 const timeKnown=Number.isFinite(input.remainingMs),contract=_reqTurnPlanContract();
 if(input.diagnosticOnly||!snapshot?.board?.length
  ||!timeKnown&&!contract.hasOwnedRefillCandidate(snapshot,input.candidates||[])
  ||snapshot.board.length!==(snapshot.boardMax??7)||!(budgetMs>0))return {lines,attempted,completed};
 const owned=new Set(snapshot.board.map(e=>e.id??e.entityId)),held=new Set((snapshot.hand||[]).map(e=>e.id??e.entityId)),
  shop=new Set((snapshot.shop||[]).map(e=>e.id??e.entityId)),candidates=input.candidates||[],
  sales=candidates.filter(c=>(c.action.kind==='sell'&&owned.has(c.action.entityId)
   ||timeKnown&&c.action.kind==='play'&&c.action.spellSaleSideExpected&&owned.has(c.action.spellSaleExpected?.sold.entityId))
   &&input.legal?.some(a=>_reqActions().matchesLegalAction(c.action,a))),
  recipeRank=play=>held.has(play.action.entityId)?0:play.terminal?2:1,
  plays=candidates.filter(c=>c.action.kind==='play'&&c.addBoard&&!c.action.magneticOnly
   &&(held.has(c.action.entityId)||timeKnown&&shop.has(c.action.entityId)))
   .sort((a,b)=>recipeRank(a)-recipeRank(b)),
  recipes=plays.flatMap(play=>held.has(play.action.entityId)?[[play]]:
   candidates.filter(c=>c.action.kind==='buy'&&c.addHand?.id===play.action.entityId).map(buy=>[buy,play]));
 // The net attack only orders native work in the shared deadline. Exact
 // transitions decide the value after a real held body refills the slot.
 const refillingSpells=timeKnown?candidates.filter(c=>c.action.butcheringExpected?.pair[0]>0&&c.cost===0
  &&input.legal.some(a=>_reqActions().matchesLegalAction(c.action,a))):[];
 if(refillingSpells.length&&plays.some(play=>held.has(play.action.entityId))){
  const race=require('../data/current-effective-races'),cardFor=id=>input.cards?.getCard?.(id,false),
   undead=snapshot.board.filter(e=>race.read(e,snapshot,cardFor)?.races.some(r=>r==='UNDEAD'||r==='ALL')).length-1,
   attackNet=c=>{
    const e=c.action.butcheringExpected,target=snapshot.board.find(row=>row.id===e.targetEntityId);
    return undead*(e.pair[0]+(e.victimDeathrattleAttack??0))-(target?.tags.ATK??0)-(target?.tags.HEALTH??0);
   },
   bySource=new Set();
  refillingSpells.sort((a,b)=>attackNet(b)-attackNet(a));
  for(const spell of refillingSpells){
   if(bySource.has(spell.action.entityId))continue;
   if(now('replacement-seeds.spell-refill')>=deadline)break;
   bySource.add(spell.action.entityId);attempted++;
   const line=_reqObservedRefill().plan(input,spell,{now,deadline});
   if(line){completed++;if(line.score>0)lines.push(line);}
  }
 }
 const incomeOptions=require('./hero-resource-plan').currentFundingOptions(candidates,snapshot,input.legal),income=[...incomeOptions.keys()],
  incomeIds=new Set(income.map(c=>c.action.entityId)),
  release=snapshot.hand.length>=(snapshot.handMax??10)?require('./hand-known-spells')
   .ownedHandReleaseCandidates(candidates,snapshot.hand,input.legal,snapshot).filter(c=>!incomeIds.has(c.action.entityId)):[],
  prefixResources=[...income,...release];
 const incomeAmount=c=>incomeOptions.get(c)??0;
 function* fundedSequences(sale,recipe){
  const buy=recipe[0],isPurchase=buy.action.kind==='buy',roomNeeded=snapshot.hand.length>=(snapshot.handMax??10)?1:0;
  const saleGain=Number.isFinite(sale.gainGold)?sale.gainGold:0,
   saleCost=Number.isFinite(sale.cost)?sale.cost:0,
   saleFreesHand=sale.handEntity!=null?1:0,
   shortfall=isPurchase?(buy.cost-(snapshot.gold+saleGain-saleCost)):0,
   saleMayYieldExtraGold=!!(sale.action.knownSaleResourceExpected||sale.action.wanderingSaleExpected
     ||sale.action.spellSaleExpected||sale.action.questSaleGrowthExpected||sale.sharkSale),
   buyUsesHealth=!!(buy.action.healthPurchase||buy.action.healthPayment),
   hasFreeAura=!!(snapshot.freePurchaseAura?.auras?.some(a=>a.remaining>0)),
   directSalePurchaseFeasible=!isPurchase||buyUsesHealth||hasFreeAura||saleMayYieldExtraGold
     ||(Number.isFinite(buy.cost)&&shortfall<=0&&roomNeeded<=saleFreesHand);
  // Ownership can change before capacity is opened. Preserve a current buy
  // trigger on the body about to be replaced; its actual full transition,
  // payment, live option and hand capacity still decide feasibility.
  if(isPurchase&&!roomNeeded&&snapshot.gold>=buy.cost
    &&input.legal?.some(a=>_reqActions().matchesLegalAction(buy.action,a)))
   yield [buy,sale,...recipe.slice(1)];
  if(directSalePurchaseFeasible)yield [sale,...recipe];
  // A current leftmost Beast may fail to kill golden Fishbait. Compare the
  // ordinary move/sale/owned-refill sequence before a wide frontier loses
  // its zero-value setup. The sale itself clears unknown refreshed offers.
  if(require('./shark-sale').IDS.has(sale.action.cardId)&&recipe[0].action.kind==='play'
   &&recipe.length+2<=(input.maxDepth??3)){
   for(const move of candidates.filter(c=>c.sharkSetup&&input.legal?.some(a=>_reqActions().matchesLegalAction(c.action,a))))
    yield [move,sale,...recipe];
   for(const buff of require('./shark-sale').setupBuffs({ctx:snapshot,sourceId:sale.action.entityId,candidates,
    legal:input.legal,cards:input.cards}))yield [buff,sale,...recipe];
  }
  // Use current income and owned hand release for THIS observed purchase. All
  // payments/callbacks still run through the same planner/T; generated cards
  // and a later unknown reward cannot fund a replacement seed.
  const slots=(input.maxDepth??3)-recipe.length-1;
  if(!isPurchase||!(shortfall>0||roomNeeded)||slots<1)return;
  function* prefixes(start,remaining,needed,space,prefix){
   if(needed<=0&&space<=0){yield prefix;return;}
   if(!remaining)return;
   for(let i=start;i<prefixResources.length;i++){
    const c=prefixResources[i],amount=incomeAmount(c),released=c.handEntity!=null?1:0;
    if(!(needed>0&&amount>0)&&!(space>0&&released))continue;
    if(prefix.some(p=>p.action.entityId===c.action.entityId))continue;
    yield* prefixes(i+1,remaining-1,needed-amount,space-released,[...prefix,c]);
   }
  }
  for(const prefix of prefixes(0,slots,shortfall,roomNeeded,[])){
   if(snapshot.gold+prefix.reduce((n,c)=>n+incomeAmount(c),0)>=buy.cost)
    yield [...prefix,buy,sale,...recipe.slice(1)];
   yield [...prefix,sale,...recipe];
  }
 }
 let stopped=false;
 const seedRootKey=input.baselineValue===undefined&&input.evaluationMemo
  ?_reqTurnPlanner().evaluationIdentity(input.snapshot,{evaluationKey:input.evaluationKey,obsDigests:input.obsDigests}):null;
 const trySequences=(sale,recipe)=>{
  for(const sequence of fundedSequences(sale,recipe)){
   const remaining=deadline-now('replacement-seeds.next');
   if(remaining<=0||lines.length>=8){stopped=true;return false;}
   if(!timeKnown&&(sequence.length!==2||sequence[0].action.kind!=='sell'
    ||!contract.hasOwnedRefillCandidate(snapshot,[sequence[1]])))continue;
   const duration=sequence.reduce((n,c)=>n+c.durationMs,0);
   if(sequence.some(c=>!Number.isFinite(c.durationMs))
    ||(timeKnown?duration+600>input.remainingMs:duration>contract.UNKNOWN_RECRUIT_ACTION_LIMIT_MS))continue;
   attempted++;
   const memoRoot=input.baselineValue!==undefined?input.baselineValue:(seedRootKey?input.evaluationMemo.get(seedRootKey):undefined);
   const seedBaseline=Number.isFinite(memoRoot)||Number.isFinite(memoRoot?.total)?memoRoot:undefined;
   const line=planCandidateSequence({...input,budgetMs:remaining,now,...(seedBaseline!==undefined?{baselineValue:seedBaseline}:{})},sequence);
   if(!line)continue;completed++;
   if(line.score>0&&line.resourceOutcome?.boardSize>=snapshot.board.length
    &&(timeKnown||contract.isKnownOwnedShortRefill(line,{...snapshot,cards:input.cards,legal:input.legal,
     commitmentAvailable:input.engineLifecycle===true||input.foundationUpgrade?.planContinuity==='on'})))lines.push(line);
  }
  return true;
 };
 const tryObservedRefill=sale=>{
  if(!(timeKnown&&(sale.sharkSale||sale.observedRefillCandidates||sale.action.spellSaleSideExpected))
   ||now('replacement-seeds.observed-refill')>=deadline||lines.length>=8)return;
  attempted++;const line=_reqObservedRefill().plan(input,sale,{now,deadline});
  if(line){completed++;if(line.score>0)lines.push(line);}
 };
 const sharkSales=sales.filter(s=>s.sharkSale),plainSales=sales.filter(s=>!s.sharkSale);
 for(const sale of sharkSales){
  for(const recipe of recipes)if(!trySequences(sale,recipe))break;
  if(stopped)break;
  tryObservedRefill(sale);
 }
 if(!stopped){
  const pairs=[];
  for(let saleIdx=0;saleIdx<plainSales.length;saleIdx++){
   const sale=plainSales[saleIdx];
   for(let recipeIdx=0;recipeIdx<recipes.length;recipeIdx++){
    const recipe=recipes[recipeIdx],tier=recipeRank(recipe.at(-1))<2?0:1;
    pairs.push({sale,recipe,saleIdx,recipeIdx,tier});
   }
  }
  pairs.sort((a,b)=>(a.tier-b.tier)||((a.saleIdx+a.recipeIdx)-(b.saleIdx+b.recipeIdx))||(a.saleIdx-b.saleIdx)||(a.recipeIdx-b.recipeIdx));
  for(const {sale,recipe}of pairs)if(!trySequences(sale,recipe))break;
 }
 if(!stopped){
  for(const sale of plainSales){
   if(now('replacement-seeds.observed-refill')>=deadline||lines.length>=8)break;
   tryObservedRefill(sale);
  }
 }
 return {lines,attempted,completed,elapsedMs:Math.max(0,now('replacement-seeds.end')-started),
  scope:timeKnown?'current-owned-or-shop-deployments; exact planner transitions; no unknown continuation'
   :'current-owned-two-step-refill; time unknown; exact planner transitions'};
}
// A known resource action can settle locally while an earlier sale still owes
// a body. Keep both facts explicit; this never authorizes another naked sale.
const keywordFields={DIVINE_SHIELD:'divineShield',POISONOUS:'poisonous',VENOMOUS:'venomous',
 REBORN:'reborn',WINDFURY:'windfury',TAUNT:'taunt',STEALTH:'stealth'};
function resourceFacts(state){
 const finite=x=>Number.isFinite(x)?x:null;
 const tagged=(e,tag,fallback)=>Object.hasOwn(e.tags||{},tag)?e.tags[tag]:fallback;
 return {gameId:state.gameId??null,turn:state.turn??null,playerId:state.playerId??null,
   gold:finite(state.gold),rawHealth:finite(state.rawHealth),armor:finite(state.armor),
   board:(state.board||[]).map(e=>{const knowledge=e.tags?require('../data/current-bonus-keywords').knowledge(e):e.bonusKeywordKnowledge;
     return {id:e.id??e.entityId,cardId:e.cardId,
     attack:finite(tagged(e,'ATK',e.attack)),health:finite(tagged(e,'HEALTH',e.maxHealth??e.health)),
     damage:finite(tagged(e,'DAMAGE',e.damage??(Number.isFinite(e.maxHealth)&&Number.isFinite(e.health)?e.maxHealth-e.health:null))),
     keywords:Object.fromEntries(Object.entries(keywordFields).map(([tag,flat])=>{
       const value=knowledge?.[flat]===false?null:e.tags?tagged(e,tag,knowledge?.[flat]===true?0:null):e[flat];
       return [tag,value===true||value===1?1:value===false||value===0?0:null];
     }))};}).sort((a,b)=>a.id-b.id)};
}
function resourceGain(before,after){
 let gain=0;
 const increase=(a,b)=>{if(a===b)return true;if(!Number.isFinite(a)||!Number.isFinite(b)||b<a)return false;gain+=b-a;return true;};
 if(!Number.isFinite(before.gold)||!increase(before.gold,after.gold)
   ||!increase(before.rawHealth,after.rawHealth)||!increase(before.armor,after.armor))return false;
 for(const prior of before.board){
   const next=after.board.find(e=>e.id===prior.id&&e.cardId===prior.cardId);
   if(!next||!increase(prior.attack,next.attack)||!increase(prior.health,next.health)
     ||!increase(next.damage,prior.damage)
     ||Object.keys(prior.keywords).some(k=>!increase(prior.keywords[k],next.keywords[k])))return false;
 }
 for(const next of after.board.filter(e=>!before.board.some(b=>b.id===e.id))){
   if(!Number.isFinite(next.attack)||next.attack<0||!Number.isFinite(next.health)||next.health<=0)return false;
   gain+=next.attack+next.health;
 }
 return gain>0;
}
function makeResourcePrefix(initial,node,{requiredBoardSize,stateRevision,boardMax=7,handMax=10}={}){
 const action=node.steps?.[0];
 if(!Number.isSafeInteger(requiredBoardSize)||requiredBoardSize<=initial.board.length
   ||node.steps?.length!==1||!['play','activate','heroPower'].includes(action?.kind)
   ||action.sacrificesFriendly||node.prefixChecks?.[0]?.known!==true||node.boundaryReason
   ||node.admissibleForecast||node.pendingFollowUp||node.pendingEngineDeployments?.length
   ||node.flags?.nextPurchaseStats&&JSON.stringify(node.flags.nextPurchaseStats)!==JSON.stringify(initial.flags?.nextPurchaseStats)
   ||!(node.score>0)||!resourceGain(resourceFacts(initial),resourceFacts(node)))return null;
 return {scope:'known-resource-under-refill-debt',firstAction:action,steps:node.steps,score:node.score,
   stateRevision,requiredBoardSize,board:node.board,hand:node.hand,
   initialResourceFacts:resourceFacts(initial),projectedResourceFacts:resourceFacts(node),
   localCompletion:{closed:true,scope:'one-known-action'},
   completion:{closed:false,obligations:['replace-sold-board-slot']},
   foundationProof:{initial:{gold:initial.gold,boardSize:initial.board.length,handSize:initial.hand.length},
     steps:node.prefixChecks,boardMax,handMax,requiredBoardSize,closed:false},
   resourceOutcome:{gold:node.gold,boardSize:node.board.length,handSize:node.hand.length},
   estimatedDurationMs:node.durationMs,durationMs:node.durationMs,searchStatus:'known-prefix-awaiting-refill'};
}
function validateResourcePrefix(plan,snapshot){
 const action=plan?.steps?.[0],before=resourceFacts(snapshot),proof=plan?.foundationProof;
 const source=snapshot.entities?.get(action?.entityId);
 if(plan?.scope!=='known-resource-under-refill-debt'||plan.steps?.length!==1
   ||plan.localCompletion?.closed!==true||plan.completion?.closed!==false
   ||JSON.stringify(plan.completion.obligations)!==JSON.stringify(['replace-sold-board-slot'])
   ||plan.requiredBoardSize!==snapshot.requiredBoardSize||plan.requiredBoardSize<=before.board.length
   ||!['play','activate','heroPower'].includes(action?.kind)||action.sacrificesFriendly
   ||proof?.steps?.length!==1||proof.steps[0].known!==true||proof.closed!==false
   ||proof.requiredBoardSize!==plan.requiredBoardSize||!(plan.score>0)
   ||plan.resourceOutcome?.boardSize!==plan.board?.length||plan.resourceOutcome?.handSize!==plan.hand?.length
   ||!source||source.cardId!==action.cardId||source.tags?.CONTROLLER!==snapshot.playerId
   ||source.tags.ZONE!==(action.kind==='play'?'HAND':'PLAY')
   ||!['MINION','SPELL','HERO_POWER'].includes(source.tags.CARDTYPE)
   ||JSON.stringify(plan.initialResourceFacts)!==JSON.stringify(before)
   ||!resourceGain(before,plan.projectedResourceFacts))return false;
 const projected=resourceFacts({...snapshot,gold:plan.resourceOutcome.gold,board:plan.board,
   rawHealth:plan.projectedResourceFacts.rawHealth,armor:plan.projectedResourceFacts.armor});
 if(JSON.stringify(projected)!==JSON.stringify(plan.projectedResourceFacts))return false;
 // Validate the already-known single transition with the common numeric,
 // legal/revision/time contract. This local view never leaves the validator;
 // the returned production plan remains globally unfinished above.
 const local={...plan,completion:{closed:true,obligations:[]},
   foundationProof:{...proof,closed:true}};
 return _reqTurnPlanContract().validatePlan({plan:local,
   snapshot:{...snapshot,requiredBoardSize:undefined},legal:snapshot.legal,
   remainingMs:snapshot.remainingMs}).ok;
}
module.exports = { checkClosure,planResourceClosure,bindPlanInput,pruneBoundPlan,pruneUnusedPurchases,isPreMergeClosedMixedLine,selectClosedLine,retainClosedIncumbent,planKnownSequence,planCandidateSequence,spellSetupOpenings,shopConsumeOpening,seedCurrentReplacements,sequenceIdentity,matchesKnownStep,
 resourceFacts,resourceGain,makeResourcePrefix,validateResourcePrefix };
