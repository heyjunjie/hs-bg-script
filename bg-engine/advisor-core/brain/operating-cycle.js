'use strict';
const _modUtil = require('node:util');

// Compile a small operating-slot frontier from existing, effect-modeled
// primitives. It never invents a resource or grants input to a forecast play.
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
 ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value??null;
const stepKey=a=>JSON.stringify([a.kind,a.entityId,a.cardId,a.target??null,a.position??null,
 a.subOptionIndex??null,a.targetZone??null,canonical({...require('./plan-commitment').growthActionMetadata(a),
  activation:a.activation??null,activationExpected:a.activationExpected??null,
  activationGrowthExpected:a.activationGrowthExpected??null})]);
function selectedPlanLine(plan){
 return plan?.lines?.find(line=>line.steps?.length===plan.steps.length
  &&line.steps.every((a,i)=>stepKey(a)===stepKey(plan.steps[i])));
}
function temporaryOperatingSource(c){
 return !!(c.capacityBattlecry||c.gemQualityProducer||c.action.gemQualityExpected||c.growthRouteIds?.includes('observed-automatic-gem-growth')
  ||c.growthRouteIds?.includes('observed-tribal-battlecry-growth')||c.action.growthRouteIds?.includes('observed-tribal-battlecry-growth')
  ||c.quilboarCycle?.knownPrefix===true||c.saleFollowUp||c.growthFollowUp||c.operatingTemporary);
}
function boundedObservationEndpoint(plan){
 const envelope=plan?.admissibleForecast,source=envelope?.rootSource,last=plan?.steps?.at(-1),proof=plan?.foundationProof;
 return envelope?.scope==='admissible-not-probabilistic'&&envelope.completeEnumeration===true
  &&envelope.sameActionInEveryState===true&&envelope.commonResourceShape===true
  &&envelope.terminalObservation===true&&envelope.outcomes>0&&envelope.outcomes===envelope.requiredOutcomes
  &&source?.scope==='physical-card-play-native-stats'&&source.expected?.scope==='known-prefix-only'
  &&last?.kind===(source.actionKind??'play')&&last.entityId===source.sourceEntityId&&last.cardId===source.sourceCardId
  &&proof?.closed===true&&proof.steps?.at(-1)?.boardSize===proof.boardMax&&plan.resourceOutcome?.boardSize===proof.boardMax
  &&_modUtil.isDeepStrictEqual(last.playedCardStatsExpected,source.expected);
}
function operatingCycleMatches(plan){
 const keys=plan?.operatingCycle?.stepKeys;
 const first=plan?.firstAction??plan?.proposedFirstAction;
 const scope=plan?.operatingCycle?.scope,modeled=scope==='current-owned-known-primitives'
  ||scope==='current-owned-admissible-common-primitives'&&(require('./engine-transition').completeAdmissiblePrefix(plan)||boundedObservationEndpoint(plan));
 return modeled&&Array.isArray(keys)&&keys.length>0
  &&Array.isArray(plan.steps)&&keys.length===plan.steps.length&&keys.every((k,i)=>k===stepKey(plan.steps[i]))
  &&!!first&&stepKey(first)===keys[0];
}
function goldenPlayEndpoint(candidate,ctx){
 const {VERSION,BOUNDARY}=require('./triple-reward'),a=candidate.action,e=ctx.hand.find(e=>e.id===a.entityId);
 const expected=a.tripleExpected,card=e&&ctx.brain?.card(e.cardId);
 return a.kind==='play'&&candidate.addBoard?.id===e?.id&&candidate.addBoard?.cardId===e?.cardId
  &&candidate.terminal===true&&candidate.tripleModelVersion===VERSION
  &&[BOUNDARY,'golden-play-reward-requires-observation'].includes(candidate.modelBoundary)
  &&expected?.schemaVersion===VERSION&&expected.stage==='golden-play'&&expected.boundary===BOUNDARY
  &&expected.playerId===ctx.playerId&&expected.source?.id===e?.id&&expected.source?.cardId===e?.cardId
  &&e?.tags?.ZONE==='HAND'&&e.tags.CONTROLLER===ctx.playerId&&e.tags.CARDTYPE==='MINION'
  &&card?.id===e.cardId&&card.type==='Minion'&&card.set==='Battlegrounds'
  &&!['BATTLECRY','CHOOSE_ONE'].some(k=>e.tags[k]||card.mechanics?.includes(k)||card.otherTags?.includes(k))
  &&!/战吼|抉择/.test(card.text||'')&&a.target==null&&!a.subOptions?.length&&a.subOptionIndex==null;
}
function consumePlayEndpoint(candidate,ctx){
 const a=candidate.action,e=ctx.hand.find(e=>e.id===a.entityId),expected=a.targetBuffExpected;
 if(a.kind!=='play'||candidate.addBoard?.id!==e?.id||candidate.addBoard?.cardId!==e?.cardId
  ||candidate.handEntity!==e?.id||candidate.terminal!==true
  ||candidate.modelBoundary!=='consume-identity-requires-fresh-observation'
  ||expected?.scope!=='fixed-SDK-target-guaranteed-floor'||!ctx.brain?.card)return false;
 // Reuse the same current SDK floor as the candidate/preflight. This is a
 // last deployment, not permission to recycle after an unknown random meal.
 return _modUtil.isDeepStrictEqual(expected,require('./capacity-cycle').consumeLowerBound(
  ctx,e,a.target,id=>ctx.brain.card(id),ctx.brain.cards));
}
function goldenFormPlayEndpoint(candidate,ctx){
 const a=candidate.action,source=ctx.hand.find(e=>e.id===a.entityId&&e.cardId===a.cardId);
 return !!source&&candidate.handEntity===source.id&&candidate.addBoard?.id===source.id&&candidate.terminal===true
  &&candidate.modelBoundary==='golden-minion-battlecry-requires-fresh-observation'
  &&require('./golden-hammer').GOLDEN_BATTLECRIES.has(a.cardId)&&a.goldenExpected?.mode==='battlecry'
  &&a.goldenExpected.primary?.sourceEntityId===source.id;
}
function resourcePlayEndpoint(candidate,ctx){
 const a=candidate.action,source=ctx.hand.find(e=>e.id===a.entityId),expected=a.battlecryReplayExpected;
 if(a.kind!=='play'||candidate.addBoard?.id!==source?.id||candidate.addBoard?.cardId!==source?.cardId
  ||candidate.handEntity!==source?.id||candidate.terminal!==true||!ctx.brain?.card
  ||candidate.modelBoundary!=='known-spell-production-requires-source-attributed-arrival'
  ||expected?.mode!=='resource-battlecry-play')return false;
 // The existing supplier adapter owns quantity, repeat, capacity and receipt.
 // Deployment closes this slot; unknown physical births end this line rather
 // than becoming forecast entities or an invitation to recycle the supplier.
 return _modUtil.isDeepStrictEqual(expected,require('./battlecry-resource').inspectPlay(
  ctx,source.id,id=>ctx.brain.card(id)));
}
function taughtPlayEndpoint(candidate,ctx){
 const a=candidate.action,source=ctx.hand.find(e=>e.id===a.entityId),model=require('./taught-spell-battlecry');
 return a.kind==='play'&&source?.cardId===model.ID&&candidate.addBoard?.id===source.id
  &&candidate.addBoard.cardId===source.cardId&&candidate.handEntity===source.id&&candidate.terminal===true
  &&candidate.modelBoundary==='taught-spell-actual-cast-requires-observation'
  &&typeof candidate.boundedOutcomesFor==='function'&&typeof candidate.actionForState==='function'
  &&!!ctx.brain?.card&&!!model.binding(ctx,source.id,id=>ctx.brain.card(id));
}
function planOperatingCycle({ctx,candidates,legal,remainingMs,sellRank=[],runPlan,diagnosticOnly=false}){
 const boardMax=ctx.boardMax||7;
 if(ctx.board.length!==boardMax||!Number.isFinite(remainingMs)&&!diagnosticOnly)return null;
 const held=new Set(ctx.hand.map(e=>e.id));
 const goldenEndpoints=new Set(candidates.filter(c=>goldenPlayEndpoint(c,ctx)));
 const gemEndpoints=new Set(candidates.filter(c=>c.terminal&&c.action.automaticGemExpected?.status==='known'
  &&['golden-play-reward-requires-observation',require('./triple-reward').BOUNDARY].includes(c.modelBoundary)));
 const consumeEndpoints=new Set(candidates.filter(c=>consumePlayEndpoint(c,ctx)));
 const goldenFormEndpoints=new Set(candidates.filter(c=>goldenFormPlayEndpoint(c,ctx)));
 const resourceEndpoints=new Set(candidates.filter(c=>resourcePlayEndpoint(c,ctx)));
 const taughtEndpoints=new Set(candidates.filter(c=>taughtPlayEndpoint(c,ctx)));
 // A held gem's current primary is known even when the native Roogug callback
 // randomises recipients. It can close an already refilled operating line; it
 // cannot promise any sale/refill after that unknown callback.
 // Root membership is CHEAP and provisional: keep the already-bound endpoint,
 // and for a deferred gem require its existing current-input contract, a real
 // current HAND Gem source and a legal current Roogug-callback target. No
 // forecast/resolve is run here. The full native prediction is deferred to the
 // candidate's own actionForState behind a successor gate in the pool below.
 const gemCallbackIds=new Set(['BG28_583','BG28_583_G']),
  currentRoogugTarget=id=>ctx.board.some(e=>e.id===id&&gemCallbackIds.has(e.cardId)
   &&e.tags?.ZONE==='PLAY'&&e.tags?.CONTROLLER===ctx.playerId),
  potentialGemCast=c=>{
   if(!(c.action.kind==='play'&&!c.addBoard&&held.has(c.action.entityId)
    &&require('../data/blood-gem-family').isGem(c.action.cardId)&&c.terminal))return false;
   const source=ctx.hand.find(e=>e.id===c.action.entityId&&e.cardId===c.action.cardId
    &&e.tags?.ZONE==='HAND'&&e.tags?.CONTROLLER===ctx.playerId);
   if(!source)return false;
   // Already-bound endpoint from an existing native path keeps its old name.
   if(c.modelBoundary==='guide-rugugug-random-target-requires-observation'
    &&c.action.guideSpellExpected?.scope==='known-prefix-only')return true;
   return c.deferredGuideSpell&&typeof c.actionForState==='function'&&currentRoogugTarget(c.action.target);
  },
  potentialGemCandidates=new Set(candidates.filter(potentialGemCast)),
  seenGemEndpointKeys=new Set(),
  gemCastEndpoints=new Set();
 for(const c of potentialGemCandidates){
  const source=ctx.hand.find(e=>e.id===c.action.entityId&&e.cardId===c.action.cardId);
  const link=source&&require('./wandering-spell-link').link(ctx,source);
  // At most one terminal held-Gem cast can close an operating line; skip
  // indistinguishable unlinked duplicates with identical parameters/target.
  const sig=link?`linked:${c.action.entityId}:${c.action.target}`:JSON.stringify([
   c.action.cardId,c.action.target??null,c.cost??0,c.durationMs??null,
   canonical(Object.fromEntries(Object.entries(source.tags).filter(([key])=>key==='CARDTEXT'||/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(key)))),
   source.cardText??null,
   canonical(c.action.guideSpellExpected??null),
   canonical(ctx.flags?.gemQualityHandSources?.[c.action.entityId]??null)]);
  if(seenGemEndpointKeys.has(sig))continue;
  seenGemEndpointKeys.add(sig);gemCastEndpoints.add(c);
 }
 const plays=candidates.filter(c=>c.action.kind==='play'&&c.addBoard&&held.has(c.action.entityId)
  &&!c.action.magneticOnly&&(!c.terminal&&!c.modelBoundary||goldenEndpoints.has(c)||goldenFormEndpoints.has(c)||gemEndpoints.has(c)||consumeEndpoints.has(c)||resourceEndpoints.has(c)||taughtEndpoints.has(c)
    ||c.quilboarCycle?.knownPrefix===true)&&Number.isFinite(c.durationMs));
 // Selling an observed growth source can improve all six retained bodies.
 // Its own body need not rank among the two weakest disposable minions.
 // Keep these already modeled sales in the same closed-cycle comparison;
 // the common transition/value/receipt checks still decide their benefit.
 const growthSales=new Set(candidates.filter(c=>c.action.kind==='sell'
  &&(c.action.ballerSaleExpected?.scope==='observed-baller-sale'
   &&[...(c.growthRouteIds||[]),...(c.action.growthRouteIds||[])].includes('observed-baller-sale')
   ||c.action.derylHatSaleExpected?.scope==='current-owned-hat-sale'))
  .map(c=>c.action.entityId));
 // Rank is an expansion priority, never a ban on another modeled replacement.
 const opening=legal.filter(a=>a.kind==='sell'&&sellRank.includes(a.entityId))
  .sort((a,b)=>Number(growthSales.has(b.entityId))-Number(growthSales.has(a.entityId))
   ||sellRank.indexOf(a.entityId)-sellRank.indexOf(b.entityId));
 if(!opening.length)return null;
 const openingIds=new Set(opening.map(a=>a.entityId));
 // A single held temporary source may need a current shop body to close
 // its sale. Reuse only already modeled buy/play primitives for that body;
 // an unknown arrival or callback cannot promise a refill.
 const shopRefillPlays=candidates.filter(c=>c.action.kind==='play'&&c.addBoard
  &&!held.has(c.action.entityId)&&!c.action.magneticOnly&&!c.terminal&&!c.modelBoundary
  &&ctx.shop?.some(e=>e.id===c.addBoard.id&&e.cardId===c.addBoard.cardId));
 const shopRefillBuys=candidates.filter(c=>c.action.kind==='buy'&&!c.terminal&&!c.modelBoundary
  &&c.addHand&&shopRefillPlays.some(p=>p.addBoard.id===c.addHand.id&&p.addBoard.cardId===c.addHand.cardId));
 const refillIds=new Set(shopRefillBuys.map(c=>c.addHand.id));
 const availablePlays=[...plays,...shopRefillPlays.filter(c=>refillIds.has(c.addBoard.id))];
 if(!availablePlays.length)return null;
 const sourceIds=new Set(availablePlays.map(c=>c.action.entityId));
 const temporaryIds=new Set(availablePlays.filter(c=>!goldenEndpoints.has(c)&&!goldenFormEndpoints.has(c)&&!consumeEndpoints.has(c)&&!resourceEndpoints.has(c)&&!taughtEndpoints.has(c)&&temporaryOperatingSource(c))
  .map(c=>c.action.entityId));
 // A provisional held-Gem endpoint only bears the full native forecast after
 // a qualifying successor: a full board already holding this chain's actual
 // deployment (sourceIds/refillIds play), not a card still in hand or shop.
 // Otherwise return null WITHOUT calling the original resolve. On a pass the
 // SAME candidate's actionForState runs with its options.forecastBudget intact.
 const gatedGemCasts=new Map();
 for(const c of gemCastEndpoints)if(c.deferredGuideSpell&&typeof c.actionForState==='function'){
  const prior=c.actionForState;
  gatedGemCasts.set(c,(node,options)=>{
   if(node.board.length<(node.boardMax||boardMax))return null;
   const deployed=node.steps.some(a=>a.kind==='play'&&(sourceIds.has(a.entityId)||refillIds.has(a.entityId)))
    &&node.board.some(e=>sourceIds.has(e.id)||refillIds.has(e.id));
   return deployed?prior(node,options):null;
  });
 }
 const pool=[];
 for(const c of candidates){
  if(c.sharkSetup&&c.action.kind==='move'){pool.push(c);continue;}
  if(plays.includes(c)){pool.push(c);continue;}
  if(shopRefillBuys.includes(c)||shopRefillPlays.includes(c)&&refillIds.has(c.addBoard.id)){
   pool.push(c);continue;
  }
  // Spend only resources already present in this hand. The ordinary planner
  // still validates cost, target, callbacks and every projected transition.
  // Generated identities and unknown callbacks end their own branch; they
  // cannot promise the later sale/refill that makes an opening safe. A fully
  // modeled resource need not have a growth-route label: an owned coin can
  // fund the refill, and a known shop buff can precede its deployment.
  if(potentialGemCandidates.has(c)&&!gemCastEndpoints.has(c))continue;
  if(c.action.kind==='play'&&!c.addBoard&&held.has(c.action.entityId)
    &&(!c.terminal&&!c.modelBoundary||gemCastEndpoints.has(c)||c.deferredGuideSpell)&&!c.action.sacrificesFriendly
    &&Number.isFinite(c.durationMs)){
   const gate=gatedGemCasts.get(c);
   if(gate){pool.push({...c,actionForState:gate});continue;}
   if(c.deferredGuideSpell){
    const resolveKnown=(node,options)=>{
     const bound=c.candidateForState?.(node,options);
     if(!bound)return null;
     const terminal=bound.terminalForState?bound.terminalForState(node):bound.terminal;
     const boundary=bound.modelBoundaryForState?bound.modelBoundaryForState(node):bound.modelBoundary;
     return !terminal&&!boundary?bound:null;
    };
    pool.push({...c,candidateForState:resolveKnown,
     actionForState:(node,options)=>{const b=resolveKnown(node,options);return b?.actionForState?b.actionForState(node,options):b?.action??null;},
     validate:node=>{const b=resolveKnown(node);return !!b&&(!b.validate||b.validate(node));}});
    continue;
   }
   pool.push(c);continue;
  }
  // Existing board activations and hero powers use the very same modeled
  // transition as ordinary search. Excluding them merely because the source
  // was already deployed loses buff/funding steps inside an owned-card cycle.
  // Unknown arrivals remain endpoints, never a promised recycle/refill.
  if(['activate','heroPower'].includes(c.action.kind)&&!c.terminal&&!c.modelBoundary
   &&Number.isFinite(c.durationMs)){pool.push(c);continue;}
  if(c.action.kind==='activate'&&c.deferredCurrentPrimary&&c.deferredPrimaryWork==='current-targeted-stats'
      &&c.modelBoundary==='sewer-extra-keyword-requires-fresh-state'
   &&(sourceIds.has(c.action.entityId)||held.has(c.handEntity)&&ctx.board.some(e=>e.id===c.action.entityId))){pool.push(c);continue;}
  if(c.action.kind!=='sell')continue;
  const openingSale=openingIds.has(c.action.entityId),recycle=temporaryIds.has(c.action.entityId);
  if(!openingSale&&!recycle)continue;
  pool.push({...c,validate:node=>{
   if(c.validate&&!c.validate(node))return false;
   if(!node.steps.length)return openingSale;
   // Only recycle the just-used temporary source. Other current bodies and
   // newly deployed persistent engines are not a second disposable slot.
   // A known cast may happen after the battlecry/activation. Requiring the
   // immediately preceding action to be this source hid those complete
   // cycles. Persistent engines are absent from temporaryIds, and pending
   // activation obligations are still enforced by planTurn.
   return recycle&&node.steps.some(a=>a.kind==='play'&&a.entityId===c.action.entityId)
    &&node.board.some(e=>e.id===c.action.entityId)
    &&!node.steps.some(a=>a.kind==='sell'&&a.entityId===c.action.entityId);
  }});
 }
 const fastestPlay=Math.min(...availablePlays.map(c=>c.durationMs));
 const fastestSale=Math.min(...pool.filter(c=>c.action.kind==='sell').map(c=>c.durationMs));
 if(!Number.isFinite(fastestSale)||Number.isFinite(remainingMs)&&fastestSale+fastestPlay+600>remainingMs)return null;
 const resourceCount=new Set(pool.filter(c=>c.action.kind==='play'&&!c.addBoard).map(c=>c.action.entityId)).size,
  powerCount=new Set(pool.filter(c=>['activate','heroPower'].includes(c.action.kind)).map(c=>c.action.entityId)).size;
 // Each observed operating body may need a sale/play pair plus its purchase.
 // The old fixed six-step horizon stopped a third known growth realization
 // even when its money, refill and input time were already visible.
 const desiredDepth=sourceIds.size*2+refillIds.size+resourceCount+powerCount,
  timeDepth=Number.isFinite(remainingMs)?Math.floor((remainingMs-600)/Math.min(fastestSale,fastestPlay)):Infinity,
  depth=Math.min(timeDepth,Math.max(resourceCount?8:6,desiredDepth));
 const options={diagnosticOnly,legalOverride:opening,budgetCap:120,maxExpansions:240,
  maxDepthOverride:depth,widthOverride:6,skipRerank:true};
 // legalOverride is a membership check, not an expansion order. Apply the
 // already computed sale ranking to the candidate frontier itself so a
 // short window closes the weakest replacement before unrelated board IDs.
 const openingOrder=new Map(opening.map((a,i)=>[a.entityId,i]));
 const priority=c=>c.action.kind==='sell'?(openingOrder.get(c.action.entityId)??Infinity):Infinity;
 pool.sort((a,b)=>priority(a)-priority(b));
 // A quality upgrade has delayed value: a narrow beam can discard the
 // second upgrade before reaching the held multiplied payout. Preserve one
 // complete dependency frontier. The ordinary search still compares all
 // alternatives with the same terminal valuation; no utility is added here.
 const qualityIds=new Set(availablePlays.filter(c=>c.gemQualityProducer||c.action.gemQualityExpected).map(c=>c.action.entityId));
 const dependencies=[];
 if(qualityIds.size&&availablePlays.some(c=>c.growthRouteIds?.includes('observed-automatic-gem-growth')))
  dependencies.push({kind:'current-gem-quality-before-held-multiplied-payout',producers:qualityIds,
   consumer:c=>c.growthRouteIds?.includes('observed-automatic-gem-growth')&&c.action.kind==='play'});
 const tavernQualityIds=new Set(availablePlays.filter(c=>require('./tribal-battlecry').spellQualityNativeIds.has(c.addBoard?.cardId))
  .map(c=>c.action.entityId));
 const tavernPayout=c=>c.action.kind==='play'&&!c.addBoard&&held.has(c.action.entityId)
  &&require('./tavern-spell-primary').IDS.has(c.action.cardId);
 const qualityCashout=tavernQualityIds.size>0&&pool.some(tavernPayout);
 if(qualityCashout)dependencies.push({kind:'current-tavern-quality-before-owned-payout',producers:tavernQualityIds,consumer:tavernPayout});
 const cardFor=ctx.brain?.card?cid=>ctx.brain.card(cid):null;
 const interpreterIds=new Set(cardFor?availablePlays.filter(c=>{
  const owned=ctx.hand.find(e=>e.id===c.action.entityId&&e.cardId===c.action.cardId),
   offer=!owned&&refillIds.has(c.action.entityId)&&ctx.shop.find(e=>e.id===c.action.entityId&&e.cardId===c.action.cardId),
   acquired=owned||(offer?{...offer,tags:{...offer.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}}:null);
  // The same primary binding checks current parameters for a prospective
  // purchase. Only the real buy transition can actually supply this source.
  return require('./magnetic-effects').interpreter.deploymentBinding(acquired,ctx.playerId,cardFor)?.sources.length;
 }).map(c=>c.action.entityId):[]);
 if(interpreterIds.size&&pool.some(c=>c.action.magneticExpected?.combatModeled===true))
  dependencies.push({kind:'current-interpreter-before-held-magnetic-payout',producers:interpreterIds,
   consumer:c=>c.action.magneticExpected?.combatModeled===true});
 const compound=dependencies.length>0;
 const frontier=compound?pool.map(c=>{
  const producers=new Set(dependencies.filter(d=>d.consumer(c)).flatMap(d=>[...d.producers]));
  // A current shop producer is still pending before its purchase. The same
  // investment frontier must carry buy -> deploy -> recycle -> payout; the
  // unrestricted comparison remains free to skip it or use the payout first.
  return producers.size?{...c,validate:node=>(!c.validate||c.validate(node))
   &&![...node.hand,...node.shop].some(e=>producers.has(e.id))
   &&(!qualityCashout||!tavernPayout(c)||!node.board.some(e=>temporaryIds.has(e.id)
    &&node.steps.some(a=>a.kind==='play'&&a.entityId===e.id)))}:c;
 }):pool;
 // Preserve a complete quality→recycle→retained-body→cashout alternative
 // before an early payout dominates the bounded beam. This is a search
 // allocation, not an action ban or score bonus: the unrestricted frontier
 // still competes with the same evaluator and the original total budget.
 const split=compound?{...options,budgetCap:options.budgetCap/2,maxExpansions:options.maxExpansions/2}:options;
 let plan=runPlan(frontier,split);
 if(compound){
  const other=runPlan(pool,split),usable=p=>!!(p?.firstAction??p?.proposedFirstAction)&&p.completion?.closed
   &&p.resourceOutcome?.boardSize>=boardMax;
  const chosen=usable(plan)&&(!usable(other)||plan.score>other.score)?plan:other,alternate=chosen===plan?other:plan;
  if(chosen)plan={...chosen,lines:[...(chosen.lines||[]),...(alternate?.lines||[])],expanded:(chosen.expanded||0)+(alternate?.expanded||0)};
 }
 const first=diagnosticOnly?plan?.proposedFirstAction:plan?.firstAction;
 const last=plan?.steps?.at(-1),finalGolden=last?.kind==='play'&&[...goldenEndpoints].some(c=>
  c.action.entityId===last.entityId&&c.action.cardId===last.cardId
  &&JSON.stringify(canonical(c.action.tripleExpected))===JSON.stringify(canonical(last.tripleExpected)));
 const finalQuilboar=last?.kind==='play'&&last.resourceGrowthExpected?.quilboar?.scope==='known-prefix'
  &&plays.some(c=>c.quilboarCycle?.knownPrefix===true&&c.action.entityId===last.entityId&&c.action.cardId===last.cardId);
 const finalGem=last?.kind==='play'&&last.automaticGemExpected?.status==='known'
  &&[...gemEndpoints].some(c=>c.action.entityId===last.entityId&&c.action.cardId===last.cardId);
 const finalConsume=last?.kind==='play'&&last.targetBuffExpected?.scope==='fixed-SDK-target-guaranteed-floor'
  &&[...consumeEndpoints].some(c=>c.action.entityId===last.entityId&&c.action.cardId===last.cardId&&c.action.target===last.target);
 const finalResource=last?.kind==='play'&&last.battlecryReplayExpected?.mode==='resource-battlecry-play'
  &&[...resourceEndpoints].some(c=>c.action.entityId===last.entityId&&c.action.cardId===last.cardId);
 const finalTaught=last?.kind==='play'&&last.taughtSpellExpected?.schema==='taught-spell-battlecry/v1'
  &&[...taughtEndpoints].some(c=>c.action.entityId===last.entityId&&c.action.cardId===last.cardId);
 const finalGemCast=last?.kind==='play'&&last.guideSpellExpected?.scope==='known-prefix-only'
  &&[...gemCastEndpoints].some(c=>c.action.entityId===last.entityId&&c.action.cardId===last.cardId&&c.action.target===last.target);
 const finalGoldenForm=last?.kind==='play'&&last.goldenExpected?.mode==='battlecry'
  &&[...goldenFormEndpoints].some(c=>c.action.entityId===last.entityId&&c.action.cardId===last.cardId);
 const selectedLine=selectedPlanLine(plan),bounded=plan?.boundedForecast??selectedLine?.boundedForecast;
 const observationEndpoint=finalGolden||finalGoldenForm||finalQuilboar||finalGem||finalConsume||finalResource||finalTaught||finalGemCast;
 if(!first||first.kind!=='sell'||!Number.isFinite(plan.score)||!(plan.score>0)
  ||!plan.completion?.closed||plan.completion.obligations?.length||plan.resourceOutcome?.boardSize<boardMax
  ||plan.steps.length<2
  ||!plan.steps.some(a=>a.kind==='play'&&sourceIds.has(a.entityId))
  ||observationEndpoint&&(!plan.foundationProof?.closed||plan.foundationProof.steps?.length!==plan.steps.length)
  ||finalTaught&&(!bounded?.completeEnumeration||bounded.outcomes!==bounded.requiredOutcomes||!(bounded.outcomes>0))
  ||plan.foundationProof?.steps?.some((s,i)=>s.known!==true&&!(s.known==='bounded'&&require('./engine-transition').completeAdmissiblePrefix(plan))&&!(observationEndpoint&&i===plan.steps.length-1&&(s.known===false||s.known==='bounded'&&boundedObservationEndpoint(plan))))
  ||!Number.isFinite(plan.estimatedDurationMs)||Number.isFinite(remainingMs)&&plan.estimatedDurationMs+600>remainingMs)return null;
 const phases=plan.steps.map((a,i)=>a.kind==='sell'?(i===0?'open-slot':'recycle-temporary'):a.kind==='move'?'position-growth-source':
  ['activate','heroPower'].includes(a.kind)?'realize-growth':finalTaught&&i===plan.steps.length-1?'deploy-known-taught-spell-observe-cast'
   :finalResource&&i===plan.steps.length-1?'deploy-known-supplier-observe-arrival'
   :finalGoldenForm&&i===plan.steps.length-1?'deploy-golden-battlecry-observe-form'
   :finalGolden&&i===plan.steps.length-1?'deploy-golden-observe-reward'
   :finalQuilboar&&i===plan.steps.length-1?'deploy-known-growth-observe-arrival'
   :finalConsume&&i===plan.steps.length-1?'deploy-consume-observe-meal'
   :finalGemCast&&i===plan.steps.length-1?'spend-held-gem-observe-callbacks'
   :refillIds.has(a.entityId)?a.kind==='buy'?'buy-observed-refill':'deploy-observed-refill'
   :!sourceIds.has(a.entityId)?'spend-held-growth-resource'
    :temporaryIds.has(a.entityId)?'deploy-and-trigger':'deploy-retained-engine-or-refill');
 let modeledRetainedStatGain=0;
 const finalBoard=plan.board||selectedLine?.board;
 if(!Array.isArray(finalBoard))modeledRetainedStatGain=null;
 for(const before of ctx.board){
  if(modeledRetainedStatGain===null)break;
  const after=finalBoard.find(e=>e.id===before.id&&e.cardId===before.cardId);
  if(!after)continue;
  if(![before.tags?.ATK,before.tags?.HEALTH,after.tags?.ATK,after.tags?.HEALTH].every(Number.isFinite)){
   modeledRetainedStatGain=null;break;
  }
  modeledRetainedStatGain+=after.tags.ATK+after.tags.HEALTH-before.tags.ATK-before.tags.HEALTH;
 }
 const totalStats=rows=>rows?.every(e=>[e.tags?.ATK,e.tags?.HEALTH].every(Number.isFinite))
  ?rows.reduce((n,e)=>n+e.tags.ATK+e.tags.HEALTH,0):null,
  beforeStats=totalStats(ctx.board),afterStats=totalStats(finalBoard),
  modeledBoardStatGain=beforeStats!=null&&afterStats!=null?afterStats-beforeStats:null,
  qualityInvestments=plan.steps.flatMap(a=>a.gemQualityExpected
   &&(a.gemQualityExpected.after.attack>a.gemQualityExpected.before.attack
    ||a.gemQualityExpected.after.health>a.gemQualityExpected.before.health)?[a.gemQualityExpected]:[]);
 // A paid replacement can leave hand count unchanged while raising current
 // board strength or owned-gem quality. Keep that valued closed prefix on a
 // short deadline; after its actual receipts the ordinary planner continues.
 // A modeled resource trigger can replace the consumed hand card. Its
 // retained growth is real progress even when hand count stays unchanged.
 if(!(plan.resourceOutcome.handSize+(plan.resourceOutcome.protectedHandRelease?.reservedSlots??0)
  +(plan.resourceOutcome.protectedHandRelease?.concurrentReservedSlots??0)<ctx.hand.length)&&!(modeledRetainedStatGain>0)
  &&!(modeledBoardStatGain>0)&&!qualityInvestments.length)return null;
 // Selling a copy only to redeploy an identical held copy is not growth.
 // The gold/hand-space heuristic otherwise makes this look profitable and
 // can break a protected pair even without hand pressure. A real larger body,
 // added combat keyword, retained buff, longer trigger chain or full hand is
 // evaluated normally; an unused reset activation is not a realized payoff.
 if(plan.steps.length===2&&last?.kind==='play'&&first.cardId===last.cardId
   &&ctx.hand.length<(ctx.handMax||10)&&modeledRetainedStatGain===0){
  const before=ctx.board.find(e=>e.id===first.entityId),after=finalBoard?.find(e=>e.id===last.entityId);
  const keywords=['DIVINE_SHIELD','TAUNT','WINDFURY','MEGA_WINDFURY','REBORN','VENOMOUS','POISONOUS','STEALTH','CLEAVE'];
  const stats=[before?.tags?.ATK,before?.tags?.HEALTH,after?.tags?.ATK,after?.tags?.HEALTH];
  if(stats.every(Number.isFinite)&&after.tags.ATK<=before.tags.ATK
    &&after.tags.HEALTH-(after.tags.DAMAGE||0)<=before.tags.HEALTH-(before.tags.DAMAGE||0)
    &&!keywords.some(k=>Number(after.tags[k]||0)>Number(before.tags[k]||0)))return null;
 }
 const currentPowerSources=plan.steps.filter(a=>['activate','heroPower'].includes(a.kind)).flatMap(a=>{
  const source=(a.kind==='activate'?ctx.board:ctx.heroPowers||[]).find(e=>e.id===a.entityId&&e.cardId===a.cardId);
  if(!source||source.tags?.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='PLAY'
   ||source.tags.CARDTYPE!==(a.kind==='activate'?'MINION':'HERO_POWER'))return [];
  const cost=a.kind==='activate'?require('../data/activated-effects').activationRuntime(source)?.cost:source.tags.COST;
  return Number.isFinite(cost)&&cost>=0?[{kind:a.kind,entityId:source.id,cardId:source.cardId,cost}]:[];
 });
 return {...plan,...(diagnosticOnly?{diagnosticOnly:true,executable:false,firstAction:null,proposedFirstAction:first}:{}),
  operatingCycle:{scope:plan.admissibleForecast?'current-owned-admissible-common-primitives':'current-owned-known-primitives',phases,
  ...(finalGem?{observationBoundary:'known-gem-primary; golden-reward-requires-fresh-state'}:{}),
  ...(finalGoldenForm?{observationBoundary:'known permanent golden primary; new form/counters require fresh state; no earned triple reward'}:{}),
  ...(finalConsume?{observationBoundary:'known-consume-target-floor; actual meal and non-target effects require fresh state'}:{}),
  ...(finalResource?{observationBoundary:'known-spell-production; actual arrivals require fresh state'}:{}),
  ...(finalTaught?{observationBoundary:'known-taught-spell-primary; actual cast requires fresh state',boundedOutcomes:bounded}:{}),
  ...(finalGemCast?{observationBoundary:'known held-gem primary after refill; Roogug allocation and remaining repeats require fresh state'}:{}),
  ...(compound?{dependencyFrontier:dependencies[0].kind,dependencyFrontiers:dependencies.map(d=>d.kind)}:{}),
  modeledRetainedStatGain,modeledBoardStatGain,...(qualityInvestments.length?{qualityInvestments}:{}),realizedStatGain:null,
  completedTemporaryCycles:plan.steps.filter(a=>a.kind==='sell'&&temporaryIds.has(a.entityId)).length,
  stepKeys:plan.steps.map(stepKey),executable:!diagnosticOnly,
  sourceIds:[...sourceIds],temporaryIds:[...temporaryIds],currentPowerSources,observeAfterEveryStep:true},
  reason:'完整成长链：'+plan.steps.map(a=>a.kind).join('→')};
}
module.exports={planOperatingCycle,operatingCycleMatches,temporaryOperatingSource,selectedPlanLine};
