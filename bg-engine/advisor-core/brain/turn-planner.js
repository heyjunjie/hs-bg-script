'use strict';
const _reqEconomyInvestment = () => require('./economy-investment');
const _reqBoardValue = () => require('./board-value');
const _reqQuilboarCycle = () => require('./quilboar-cycle');
const _reqResourceGrowth = () => require('./resource-growth');
const _modUtil = require('node:util');
const _reqScoutSaleEffect = () => require('./scout-sale-effect');
const _reqDeferredGoldPrimary = () => require('./deferred-gold-primary');
const _reqPlanCommitment = () => require('./plan-commitment');

const { performance } = require('perf_hooks');
// Reuse an unchanged prefix only while its original in-memory plan is alive.
// The suffix still runs through T with the original baseline and obligations.
const linePrefixes=new WeakMap();
function prefixForLine(line,count){
 const record=linePrefixes.get(line?.steps);if(!record)return null;
 let node=record.node;while(node&&node.steps.length>count)node=record.parentOf(node);
 return node?.steps.length===count?{...record,node}:null;
}
const {foundationConfig}=require('./foundation-config');
const {makeSearchState,hashSearchState}=require('./state-semantics');
const {applyCandidateTransition,physicalPrefixFits}=require('./effect-transition');
const undead=require('./undead-player-bonus');
const {projectPlayerObservations,projectCombatState}=require('./planning-state');
const {buildCandidatePortfolio}=require('./candidate-portfolio');
const { buildValueLedger, evaluatePlanDelta, evaluatePlanFromLedger } = require('./value-ledger');
const {combatPresence,priceDeploymentOpportunity}=require('./deployment-opportunity');
const {ForecastBudgetExceeded,checkForecastBudget}=require('./decision-budget');
const {hasOwnedRefillCandidate,isKnownOwnedShortRefill,UNKNOWN_RECRUIT_ACTION_LIMIT_MS}=require('./turn-plan-contract');
const replay=require('./recruit-deathrattle-replay');
const key = a => [a.kind,a.entityId,a.target??'',a.optionIndex??''].join(':')
  +(a.additionalTarget==null?'':`:additional-target:${a.additionalTarget}`);
const firstKey = a => [key(a), a.buyerId, a.subOptionIndex, a.subOptionCardId, a.position,
  a.magneticExpected?.host?.id, a.desiredFrozen].map(x => x ?? '').join(':');
const valueOf = result => typeof result === 'number' ? result : result?.total;
const scoreTolerance=0.00001;
const boardStats=board=>board.reduce((n,e)=>n+(e.tags?.ATK??NaN)+(e.tags?.HEALTH??NaN),0);
const gemFamily=require('../data/blood-gem-family');
const heldGem=c=>c.deferredGuideSpell&&gemFamily.isGem(c.action.cardId);
function makeCurrentBoardGain(cards){
 const heldGemOrder=new WeakMap();
 return function currentBoardGain(candidate,boardCards,node,includeShop=false){
  const action=candidate.action,merge=action.magneticExpected;
  const heldSource=action.kind==='play'&&node.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId
   &&e.tags?.CONTROLLER===node.playerId&&e.tags.ZONE==='HAND');
  if(heldSource&&heldGem(candidate)&&cards&&boardCards.has(action.target)){
   let order=heldGemOrder.get(node);
   const cardFor=id=>cards.getCard(id,false),guide=require('./guide-spell-growth'),base=node.bloodGemStats;
   if(!order){
    order={quality:require('./hand-gem-strength').inspect(node,cardFor),sources:new Map(),copies:new Map()};
    heldGemOrder.set(node,order);
   }
   const {quality,sources,copies}=order;
   if(quality.status!=='known')return 0;
   if(!sources.has(heldSource.id))sources.set(heldSource.id,require('./guide-spell-source').inspectBloodGemSource(heldSource,cardFor,
    node.playerId,base,quality,{context:node,projection:node.flags?.gemQualityHandSources?.[heldSource.id]}));
   if(!sources.get(heldSource.id))return 0;
   if(!copies.has(action.target))copies.set(action.target,guide.roogugCopyCount(node.board.find(e=>e.id===action.target),
    {board:node.board,owner:node.playerId,cardFor}));
   // Only order the next real cast. The shared transition prices the observed
   // primary and explores any random receivers within the existing budget.
   return quality.strength.attack+quality.strength.health+copies.get(action.target)*(base.attack+base.health);
  }
  const transfer=action.gemTransferExpected;
  if(heldSource&&transfer?.scope==='board'&&transfer.sourceId===action.entityId&&transfer.sourceCardId===action.cardId
   &&transfer.targetId===action.target&&transfer.participants?.[0]?.entityId===action.target
   &&boardCards.get(action.target)===transfer.participants[0].cardId
   &&node.board.some(e=>e.id===action.target&&e.tags?.CONTROLLER===node.playerId)){
   const strength=node.bloodGemStats;
   return Number.isSafeInteger(transfer.count)&&transfer.count>0
    &&['attack','health'].every(k=>Number.isSafeInteger(strength?.[k])&&strength[k]>=0)
     ?transfer.count*(strength.attack+strength.health):(transfer.fresh?.attack??0)+(transfer.fresh?.health??0);
  }
  if(action.kind==='play'&&['BG31_881','BG31_886'].includes(action.cardId)){
   const source=heldSource||(includeShop&&node.shop.find(e=>e.id===action.entityId&&e.cardId===action.cardId));
   if(source)return _reqQuilboarCycle().statChoiceOrderGain(node,source,action,cid=>cards?.getCard?.(cid,false));
  }
  const seasonPrimary=action.seasonHeldSpellExpected;
  if(heldSource&&candidate.ownedSpellAssessment&&seasonPrimary?.source.id===heldSource.id
   &&seasonPrimary.source.cardId===heldSource.cardId&&seasonPrimary.pair){
   const count=seasonPrimary.recipients.filter(row=>row.owner===node.playerId&&boardCards.get(row.id)===row.cardId).length;
   return count*(seasonPrimary.pair[0]+seasonPrimary.pair[1]);
  }
  const hint=candidate.currentPrimaryOrderHint;
  if(hint&&hint.sourceEntityId===action.entityId&&hint.sourceCardId===action.cardId
    &&(node.hand.some(e=>e.id===hint.sourceEntityId&&e.cardId===hint.sourceCardId)
     ||includeShop&&node.shop.some(e=>e.id===hint.sourceEntityId&&e.cardId===hint.sourceCardId))){
   const amount=hint.attack+hint.health;
   if(['board','four-friendly'].includes(hint.area)&&action.target==null){
    const recipients=node.board.filter(e=>e.tags?.CONTROLLER===node.playerId&&e.tags.ZONE==='PLAY'
     &&e.tags.CARDTYPE==='MINION'&&!e.tags.DORMANT).length;
    return amount*(hint.area==='four-friendly'?Math.min(4,recipients):recipients);
   }
   if(hint.area==='deity'&&action.target==null&&node.deity?.playerId===node.playerId
    &&require('./deity-state').deityReady(node.deity))return amount;
   if(hint.targetEntityId!=null&&hint.targetEntityId===action.target
    &&boardCards.get(hint.targetEntityId)===hint.targetCardId){
    if(hint.toggleTaunt){
     const source=heldSource||(includeShop&&node.shop.find(e=>e.id===action.entityId&&e.cardId===action.cardId)),
      target=node.board.find(e=>e.id===action.target),
      gain=source&&require('./guide-spell-growth').currentTauntToggleGain(node,source,target,cards);
     // Compare an improving target first. Still retain every legal toggle
     // for the common search and the actual opponent-based comparison.
     if(gain!=null)return gain>0?Math.max(1,amount):0;
    }
    return amount;
   }
  }
  if(merge&&boardCards.get(merge.host.id)===merge.host.cardId){
   const interpreter=merge.interpreters;
   return (merge.repeats??1)*(merge.source.attack+merge.source.health+(interpreter?.attack??0)+(interpreter?.health??0));
  }
  const primary=action.terminalCastExpected,delta=primary?.profile?.effect;
  if(candidate.ownedSpellAssessment&&primary?.source?.entityId===action.entityId
   &&primary.source.cardId===action.cardId&&delta?.duration==='permanent'
   &&(['stats','stats-and-toggle-keyword'].includes(delta.kind)
    ||delta.kind==='stats-and-keyword'&&delta.nativeKeywordPrimary
     &&require('./tavern-spell-primary').IDS.has(action.cardId))
   &&boardCards.get(primary.target?.entityId)===primary.target?.cardId)
   return (delta.attack??0)+(delta.health??0);
  // A set replaces both current stats. Its visible increment can be much
  // larger than a cheap group buff, and casting that buff first overwrites
  // its gain on this recipient. Only order work here; T owns the outcome.
  if(action.kind==='activate'&&action.activation?.kind==='set-friendly-stats'){
   const source=node.board.find(e=>e.id===action.entityId&&e.cardId===action.cardId),
    target=node.board.find(e=>e.id===action.target),contract=require('./plan-commitment'),
    set=source&&contract.tyraelParameters(source);
   if(source&&target&&source.id!==target.id&&set&&set.cost===candidate.cost&&set.attack===action.activation.attack&&set.health===action.activation.health
    &&contract.tyraelTargetEligible(target,set))
    return set.attack-target.tags.ATK+set.health-target.tags.HEALTH;
  }
  // The random extra keyword is unknown; the bound attack/health is guaranteed.
  const source=action.sewerActivationExpected;
  if(source&&boardCards.get(source.target.entityId)===source.target.cardId)
   return source.source.attack+source.source.health;
  const tribal=action.guideSpellExpected?.tribalRecipients;
  if(tribal?.selectionMode==='unobserved-subset'&&tribal.sourceEntityId===action.entityId
   &&(heldSource||includeShop&&node.shop.some(e=>e.id===action.entityId&&e.cardId===action.cardId))
   &&tribal.roster.length===boardCards.size&&tribal.roster.every(r=>boardCards.get(r.entityId)===r.cardId)){
   // Every legal subset pays its printed growth. Count the smallest set
   // for ordering only; the shared transition still prices complete outcomes.
   const count=Math.min(...tribal.recipientSets.map(set=>set.length));
   return (tribal.attack+tribal.health)*count*tribal.castCount;
  }
  const recipients=action.activationGrowthExpected?.recipients??action.guideSpellExpected?.recipients;
  return recipients?.reduce((sum,r)=>(r.zone==null||r.zone==='board')&&boardCards.get(r.entityId)===r.cardId
   ?sum+(r.attack??0)+(r.health??0):sum,0)??0;
 };
}

// These are offer-bound inputs. The estimated gain only orders the full purchase and cast.
function* currentShopCasts(candidates,node,cards,estimate=makeCurrentBoardGain(cards),boardMax=node.boardMax??7){
 const full=node.board.length===boardMax,boardCards=new Map(node.board.map(e=>[e.id,e.cardId]));
 for(const cast of candidates){
  if(cast.action.kind!=='play'||cast.cost!==0||!node.shop.some(e=>e.id===cast.handEntity&&e.cardId===cast.action.cardId))continue;
  yield {cast,gain:full?estimate(cast,boardCards,node,true):0};
 }
}

function deityResourceOutcome(state, initial) {
 const current=state.deity,previous=initial.deity;
 // Observed counters belong to state identity. Only an actual modeled gain
 // is a resource outcome; unchanged telemetry must not change old plans.
 if(!current||!previous||current.playerEntityId!==previous.playerEntityId
   ||current.cardId!==previous.cardId
   ||current.attack===previous.attack&&current.health===previous.health)return {};
 return {deity:current};
}
// An unobserved mixed-elemental triple: the legal buy completed but the
// golden body, its stats and the reward were not read. The retained old board
// is a reference to the current input, never a post-buy combat result.
function mixedTripleUnobserved(node){
 const check=s=>{const t=s?.flags?.tripleObservationRequired;
  return t?.status==='UNKNOWN'&&(t.reasons||[]).includes('MIXED_ELEMENTAL_TRIPLE_STATS_REQUIRES_OBSERVATION')?t:null;};
 return check(node)??(node?.admissibleStates||[]).map(check).find(Boolean)??null;
}
// The single resource projection shared by every line and the top-level
// selected result. For mixed, only known input resources survive (gold and
// the post-buy shop); board/hand capacity is unknown and the old quantities
// appear only as explicitly-labelled beforeMerge, never as a resource terminal.
function projectedResourceOutcome(node,start,{boardMax=7,handMax=10}={}){
 const mixed=mixedTripleUnobserved(node),release=node.flags?.protectedHandSpawnObservationRequired,
  handSlots=handMax-node.hand.length,reservedSlots=(release?.reservedSlots??0)+(release?.concurrentReservedSlots??0);
 return {gold:node.gold,...deityResourceOutcome(node,start),
  boardSize:mixed?null:node.board.length,handSize:mixed?null:node.hand.length,
  shopSize:node.shop.length,
  boardSlots:mixed?null:boardMax-node.board.length,
  handSlots:mixed?null:Math.max(0,handSlots-reservedSlots),
  ...(reservedSlots?{protectedHandRelease:{...release,beforeReleaseHandSize:node.hand.length,
   beforeReleaseHandSlots:handSlots}}:{}),
  ...(mixed?{capacityDeterministic:false,forecastBasis:'post-merge-golden-and-reward-not-observed',
   beforeMerge:{boardSize:node.board.length,handSize:node.hand.length,
    boardSlots:boardMax-node.board.length,handSlots:handMax-node.hand.length}}:{})};
}
function currentEndTurnEvidence(components){
 const cycle=components?.endTurnCycleDetail,trinket=components?.nextEndTurnDetail,
  ordinaryPending=new Set(['end-turn-cycle-not-yet-observed','end-turn-trinket-growth-not-yet-observed',
   'end-turn-resource-opportunity-not-yet-received']),
  // A produced spell's usability belongs to the next recruit. Its open
  // valuation cannot erase an already modeled stat gain for this combat.
  futureHandUse=reason=>reason.startsWith('next-recruit-known-spell:');
 return {value:components?.nextEndTurn??null,cycleStatus:cycle?.status??null,
  ...(cycle?.status==='modeled'&&cycle.discardedHandIds?.length?{discardedHandIds:cycle.discardedHandIds}:{}),
  cycleUnpriced:(cycle?.unpriced??[]).filter(reason=>!futureHandUse(reason)),
  trinketStatus:trinket?.status??null,trinketUnknown:trinket?.unknown??[],
  unresolved:(components?.unknown||[]).filter(reason=>typeof reason==='string'
   &&/^(?:sdk-|end-turn-)/.test(reason)&&!ordinaryPending.has(reason))};
}
function componentDelta(current, baseline) {
 const next=current?.components,prior=baseline?.components;
 if(!next||!prior)return null;
 const fields=['tempo','nextEndTurn','futureEndTurn','futureTurnStart','endTurnResources','deityAsset','conditionedOpportunity','knownSpellPayout','aberrationPayout','bountyCast','bountyPrimary','chestResource','tripleOption','growth','economy','combo','risk','composition','handSlots','retainedHand','acquisition','gemPayout','heldGems','combatQuality','shopRaceBuff'];
 const delta=Object.fromEntries(fields.map(field=>[field,(next[field]||0)-(prior[field]||0)]));
 delta.unknown=[...new Set([...(prior.unknown||[]),...(next.unknown||[])])].sort();
 if(next.nextEndTurn||prior.nextEndTurn)delta.nextCombatEndTurn={
  before:currentEndTurnEvidence(prior),after:currentEndTurnEvidence(next)};
 if(Number.isFinite(next.growthHorizon))delta.growthHorizon=next.growthHorizon;
 if(next.growthHorizonSource)delta.growthHorizonSource=next.growthHorizonSource;
 if(next.futureEndTurnDetail?.cycles?.length)delta.futureResourceValueOwner='terminal-valuation';
 return delta;
}

const READONLY_OBS_KEYS=['live','tagSources','tagSnapshot','duelTagSnapshot','zoneTransitions','couponAmountChanges','sourceTags'];
function obsDigest(obj,obsDigests){
 if(obj==null||typeof obj!=='object')return obj;
 let hex=obsDigests.get(obj);
 if(!hex){hex=require('crypto').createHash('sha256').update(JSON.stringify(obj)).digest('hex');obsDigests.set(obj,hex);}
 return hex;
}
function slimEntity(e,obsDigests){
 if(!e||typeof e!=='object')return e;
 let out=null;
 for(const k of READONLY_OBS_KEYS){
  if(Object.hasOwn(e,k)&&e[k]&&typeof e[k]==='object'){
   if(!out)out={...e};
   out[k]=obsDigest(e[k],obsDigests);
  }
 }
 if(Array.isArray(e.enchantments)&&e.enchantments.length){
  if(!out)out={...e};
  out.enchantments=e.enchantments.map(x=>slimEntity(x,obsDigests));
 }
 return out||e;
}
function slim(rows,obsDigests){return (rows||[]).map(e=>slimEntity(e,obsDigests));}
function evaluationIdentity(state,{evaluationKey=null,obsDigests=new WeakMap()}={}){
 if(evaluationKey==='board-context'){
  // Share the existing semantic projection, without copying entity graphs.
  // Only path bookkeeping is excluded; life, capacities and all effect flags
  // can change terminal value even when the visible bodies are identical.
  const input=makeSearchState(state,{copyValues:false});
  delete input.used;delete input.obligations;delete input.missingFields;
  input.board=slim(input.board,obsDigests);input.hand=slim(input.hand,obsDigests);input.shop=slim(input.shop,obsDigests);
  input.trinkets=slim(input.trinkets,obsDigests);input.heroPowers=slim(input.heroPowers,obsDigests);
  input.questEntities=slim(input.questEntities,obsDigests);input.questRewardEntities=slim(input.questRewardEntities,obsDigests);
  if(input.refreshEntity&&typeof input.refreshEntity==='object')input.refreshEntity=slimEntity(input.refreshEntity,obsDigests);
  if(input.upgradeEntity&&typeof input.upgradeEntity==='object')input.upgradeEntity=slimEntity(input.upgradeEntity,obsDigests);
  return JSON.stringify([input,state.forecastElapsedMs??null]);
 }
 const slimState={...state,
  ...(Array.isArray(state.board)?{board:slim(state.board,obsDigests)}:{}),
  ...(Array.isArray(state.hand)?{hand:slim(state.hand,obsDigests)}:{}),
  ...(Array.isArray(state.shop)?{shop:slim(state.shop,obsDigests)}:{}),
  ...(Array.isArray(state.trinkets)?{trinkets:slim(state.trinkets,obsDigests)}:{}),
  ...(Array.isArray(state.heroPowers)?{heroPowers:slim(state.heroPowers,obsDigests)}:{}),
  ...(Array.isArray(state.questEntities)?{questEntities:slim(state.questEntities,obsDigests)}:{}),
  ...(Array.isArray(state.questRewardEntities)?{questRewardEntities:slim(state.questRewardEntities,obsDigests)}:{}),
  ...(state.refreshEntity&&typeof state.refreshEntity==='object'?{refreshEntity:slimEntity(state.refreshEntity,obsDigests)}:{}),
  ...(state.upgradeEntity&&typeof state.upgradeEntity==='object'?{upgradeEntity:slimEntity(state.upgradeEntity,obsDigests)}:{})};
 return JSON.stringify(slimState);
}

// A bounded search over known, deterministic transitions. Generated cards,
// discoveries, refreshes and unknown Battlecries terminate the search branch.
// Only firstAction is executable; the next real snapshot replaces all forecasts.
function planTurn({snapshot,legal=[],candidates=[],evaluate=()=>0,evaluationKey=null,evaluationMemo=null,obsDigests=null,budgetMs=250,deadline:sharedDeadline=null,semanticBeam=false,engineLifecycle=false,sevenPillars=false,diagnosticOnly=false,
  foundationUpgrade={},cards=null,yearAutomaticTriggerBoundaries=true,yearAutomaticCounterModel=true,yearSpendTrinketModel=true,yearPlayedCardGrowthModel=true,yearBattlecryHistoryModel=true,maxDepth=3,width=12,maxLines=8,maxExpansions=2048,completeSequenceDepth=null,orderedOpening=null,orderedOpenings=null,initialNativeBranch=null,resumePrefix=null,baselineValue=undefined,remainingMs=null,closeHeldRefill=false,oneLinePerInput=false,scoreChurn=null,now=()=>performance.now()}) {
 const foundation=foundationConfig(foundationUpgrade),strict=foundation.stateSemantics==='on',sharedLiveCache=null;
 const fixedSequence=Number.isSafeInteger(completeSequenceDepth)&&completeSequenceDepth===maxDepth
  &&completeSequenceDepth>1&&width===1&&maxLines===1;
 // The production ledger owns current bodies, resource uses and bounded
 // growth opportunities. A tutorial ring is candidate guidance, not another
 // payoff paid on top of those same terminal assets. Retain the older Phi
 // calculation for explicit legacy/shadow comparisons only.
 const scoreGuideOpportunity=foundation.valueLedger!=='on';
 const unknownRefillSearch=!Number.isFinite(remainingMs)&&!diagnosticOnly&&hasOwnedRefillCandidate(snapshot,candidates,cards),
  ownedResourceDeployment=candidates.some(candidate=>require('./battlecry-resource').spellDeploymentCandidate(candidate,snapshot,cards)
    ||_reqQuilboarCycle().resourceDeploymentCandidate(candidate,snapshot,cards)),
  portfolioMode=foundation.candidatePortfolio,withProof=portfolioMode!=='off'||Number.isSafeInteger(snapshot.requiredBoardSize)||unknownRefillSearch||ownedResourceDeployment
   ||candidates.some(c=>c.action.purchaseTrinketExpected?.sources?.some(s=>
     s.kind==='purchased-stats-satellite'||s.kind==='random-tavern-spell'&&s.cardId==='BG36_MagicItem_840'));
 _reqPlanCommitment();_reqDeferredGoldPrimary();
 const rejected=new Map();
 const reject=(action,reason,node)=>{if(!sevenPillars)return;const searchDepth=node.steps.length,
  scope=searchDepth?'search-branch':'current-state',k=firstKey(action)+':'+reason+':'+searchDepth;
  const r=rejected.get(k)||{action,reason,scope,searchDepth,count:0};r.count++;rejected.set(k,r);};
 const startedAt=now('turn-plan.begin');
 // Candidate preparation belongs to the same decision. A child may use its
 // allocated share, but cannot restart time already spent by the caller.
 budgetMs=Math.min(Math.max(0,budgetMs),Number.isFinite(sharedDeadline)?Math.max(0,sharedDeadline-startedAt):Infinity);
 const deadline=startedAt+budgetMs;
 const initiallyLegal=action=>legal.some(a=>require('../actions').matchesLegalAction(action,a));
 const growthSourceKey=a=>`${a.kind}:${a.entityId}`;
 function* sourceRounds(groups){
  for(let i=0;groups.some(group=>i<group.length);i++)for(const group of groups)if(group[i])yield group[i];
 }
 const pricedPurchase=(node,c)=>{
  let bound=c.action.kind==='buy'?require('./season15/future-fighter-price').bindPurchase(node,c):c;
  if(bound?.action?.kind==='buy')bound=require('./hero-damage-discount').bindPurchase(node,bound);
  if(bound?.action?.kind==='buy')bound=require('./free-purchase-aura').bindPurchase(node,bound);
  if(!bound?.costForState)return bound;
  const cost=bound.costForState(node);
  return cost==null?null:{...bound,cost};
 };
 const affordable=(node,c)=>{const bound=pricedPurchase(node,c);return bound!=null&&Number.isFinite(bound.cost)&&bound.cost<=node.gold;};
 const resourcesAvailable=(node,c)=>!(Number.isFinite(c.cost)&&c.cost>node.gold)
  &&(c.handEntity==null||node.hand?.some(e=>e.id===c.handEntity))
  &&(c.shopEntity==null||node.shop?.some(e=>e.id===c.shopEntity))
  &&(c.removeBoard==null||node.board?.some(e=>e.id===c.removeBoard));
 const growthSources=new Map([['play',snapshot.hand],['activate',snapshot.board],['heroPower',snapshot.heroPowers]]
  .flatMap(([kind,rows])=>(rows||[]).map(e=>[`${kind}:${e.id??e.entityId}`,e])));
 // Explore current, owned, typed growth before broad shop/utility branches.
 // This changes search order only: score, transitions and final comparisons
 // remain shared, and an expired budget still performs no expansion.
 const isCurrentGrowth=c=>{
  const a=c.action,routes=c.growthRouteIds||a.growthRouteIds;
  if(!(routes?.length||c.deferredGuideSpell)||!initiallyLegal(a)||a.sacrificesFriendly||c.removeBoard!=null
    ||!Number.isFinite(c.cost)||c.cost<0||c.cost>snapshot.gold)return false;
  const source=growthSources.get(growthSourceKey(a));
  return !!source&&Number.isSafeInteger(snapshot.playerId)&&snapshot.playerId>0
   &&source.cardId===a.cardId&&source.tags?.CONTROLLER===snapshot.playerId;
 };
 const isCurrentDiscovery=c=>{
  if(c.action.kind!=='darkGift'||!c.action.darkDiscoveryExpected||!initiallyLegal(c.action)||!cards)return false;
  const expected=require('./dark-discovery').binding(snapshot,c.darkDiscoverySource,id=>cards.getCard(id,false));
  return !!expected&&c.cost===expected.cost&&expected.sourceController===snapshot.playerId
   &&_modUtil.isDeepStrictEqual(expected,c.action.darkDiscoveryExpected);
 };
 const currentBoardGain=makeCurrentBoardGain(cards);
 // A current producer can have a known output before new hand entities exist.
 // Use the bound quantity/primary only to schedule its observation boundary;
 // the terminal ledger owns the conditional value, and a receipt owns arrivals.
 function discardPayment(c,node=snapshot){
  const a=c.action;
  if(c.handEntity===a.target&&(a.aberrationPayoutExpected
    ||a.kind==='activate'&&_reqResourceGrowth().isDiscardKind(a.activation?.kind)))
   return node.hand.find(e=>e.id===a.target&&e.tags?.CONTROLLER===node.playerId&&e.tags.ZONE==='HAND');
  return null;
 }
 function productionPriority(c,node,{shopOffer=false}={}){
  const a=c.action,choice=a.heroChoiceExpected,spell=a.knownSpellPayoutExpected;
  if(a.kind==='play'&&spell?.mode==='hand-spell-resource'&&spell.sourceEntityId===a.entityId
   &&spell.sourceCardId===a.cardId&&c.cost===0&&(shopOffer?node.shop:node.hand)
    .some(e=>e.id===a.entityId&&e.cardId===a.cardId)){
   const space=(node.handMax??10)-node.hand.length+(shopOffer?0:1);
   // Keep partial casts in the normal search so owned plays can first
   // release enough slots for the full payout.
   return spell.requested<=space?spell.requested*(spell.primaryPrinted.attack+spell.primaryPrinted.health):0;
  }
  // A free secret menu spends neither gold nor a board or hand slot. Compare
  // its existing conditional value before spending the window on target variants.
  if(a.kind==='heroPower'&&choice?.policy==='secret'&&c.cost===0&&choice.cost===0
    &&node.heroPowers?.some(e=>e.id===a.entityId&&e.cardId===a.cardId&&!e.used))return choice.value;
  if(a.kind!=='activate'||c.cost>node.gold||node.flags?.activated?.[a.entityId]
    ||!node.board?.some(e=>e.id===a.entityId&&e.cardId===a.cardId))return 0;
  const held=discardPayment(c,node);
  if(held){
   // Only order a current typed discard that can already pay out. The shared
   // transition prices both casts, the lost hand card and the unknown arrival.
   const primary=_reqResourceGrowth().discardSelfCastPrimary(held,id=>cards?.getCard?.(id,false));
   if(!primary)return 0;
   const recipients=primary.kind==='stats-deity'
    ?Number(require('./deity-state').deityReady(node.deity)&&node.deity.playerId===node.playerId)
    :node.board.filter(e=>!e.tags?.DORMANT).length;
   return 2*(primary.attack+primary.health)*recipients/Math.max(1,c.cost);
  }
  const gem=a.bloodGemPayoutExpected,p=spell??gem;
  if(!p||!spell?.generatedCardId&&!gem||p.sourceEntityId!==a.entityId||p.sourceCardId!==a.cardId||p.cost!==c.cost)return 0;
  const arrivals=Math.min(p.arrivals,(node.handMax??10)-node.hand.length),overflow=gem?.overflowTarget
   &&node.board.some(e=>e.id===gem.overflowTarget.entityId)?gem.overflow:0;
  const primary=spell?.primaryPrinted??gem?.bloodGemStats;
  // With unknown gem quality only the retained resource count orders work.
  return (arrivals+overflow)*(primary?primary.attack+primary.health:1)/Math.max(1,p.cost);
 }
 // With an open physical slot, a direct deployment remains executable even
 // if a different held minion needs a choice panel or an explicit target.
 const currentDeployments=engineLifecycle&&(snapshot.board?.length??0)<(snapshot.boardMax||7)
  &&Number.isSafeInteger(snapshot.playerId)&&snapshot.playerId>0?candidates.filter(c=>c.action.kind==='play'
   &&c.addBoard&&!c.action.magneticOnly&&c.cost===0&&initiallyLegal(c.action)&&snapshot.hand?.some(e=>
    e.id===(c.handEntity??c.action.entityId)&&e.cardId===c.addBoard.cardId&&e.tags?.CONTROLLER===snapshot.playerId)):[];
 const needsSelection=c=>c.action.subOptionIndex!=null||c.action.target!=null;
 const directDeployment=currentDeployments.some(needsSelection)?currentDeployments.find(c=>!needsSelection(c)):null;
 let rankedCurrentDeployments;
 function rankCurrentDeployments(){
  if(rankedCurrentDeployments)return rankedCurrentDeployments;
  const strength=_reqBoardValue().observedBodyValue,seen=new Set();
  const ranked=[];
  for(const c of currentDeployments){
   const source=c.handEntity??c.action.entityId;
   if(c.action.sacrificesFriendly||c.removeBoard!=null||seen.has(source))continue;
   seen.add(source);
   const body=strength(c.addBoard,{cards,playerId:snapshot.playerId,boardSize:snapshot.board.length});
   if(!Number.isFinite(body))continue;
   const presence=combatPresence([...snapshot.board,c.addBoard],snapshot.hand.filter(e=>e.id!==source)).count;
   ranked.push({c,deployPriority:c.routeDeployPriority||0,presence,body});
  }
  return rankedCurrentDeployments=ranked.sort((a,b)=>b.deployPriority-a.deployPriority||b.presence-a.presence||b.body-a.body).map(row=>row.c);
 }
 const goldenRefill=rankCurrentDeployments().find(c=>
  c.action.tripleExpected?.stage==='golden-play'&&c.action.target==null);
 const currentBoardCards=new Map(snapshot.board.map(e=>[e.id,e.cardId]));
 const qualityReplayCandidates=Number.isFinite(remainingMs)&&snapshot.recruitTimeAssumed!==true&&maxDepth>1&&cards?.getCard
   &&snapshot.hand.some(e=>e.cardId===replay.CANDLE)?candidates.filter(c=>c.action.deathrattleReplayExpected?.spellQuality?.amount>0
    &&initiallyLegal(c.action)):[],
  possibleQualityUses=qualityReplayCandidates.length?candidates.filter(c=>c.deferredGuideSpell&&c.cost===0&&initiallyLegal(c.action)
   &&(c.action.target==null||currentBoardCards.has(c.action.target))&&snapshot.hand.some(e=>e.id===c.handEntity
    &&require('./tavern-spell-primary').IDS.has(e.cardId))):[],
  replayQualityOpening=possibleQualityUses.length?qualityReplayCandidates.sort((a,b)=>
   b.action.deathrattleReplayExpected.spellQuality.amount-a.action.deathrattleReplayExpected.spellQuality.amount)[0]:null;
 // A bound shop spell or attachment can pay without opening a board slot.
 // Its visible primary orders work; only the normal transitions price it.
 const shopPayoffs=new WeakMap(),deferredGold=_reqDeferredGoldPrimary();
 function currentShopPayoffs(node){
  if(shopPayoffs.has(node))return shopPayoffs.get(node);
  let board=null,income=null,supply=null;
  const shopConsumeBuffs=[];
  const hasShopConsumer=(node.board||[]).some(e=>/^(?:BG34_500|BG29_140|BG21_007|BG28_633|BG36_733|BG36_352)(?:_G)?$/.test(e.cardId)&&!e.tags?.SILENCED&&!e.tags?.DORMANT);
  if(node.hand.length<(snapshot.handMax??10)){
   const casts=new Map(),incomeCasts=new Map(),suppliers=new Map(),shopConsumeGroups=new Map();
   const shopEntities=hasShopConsumer?new Map(node.shop.map(e=>[e.id,e])):null;
   for(const {cast:c,gain} of currentShopCasts(candidates,node,cards,currentBoardGain,snapshot.boardMax??7)){
    const old=casts.get(c.handEntity);
    if(gain>0&&(!old||gain>old.gain))casts.set(c.handEntity,{cast:c,gain});
    const production=productionPriority(c,node,{shopOffer:true});
    if(production>0)suppliers.set(c.handEntity,{cast:c,production});
    if(deferredGold.RULES[c.action.cardId]?.kind==='spell'){
     const profile=deferredGold.profile(c.action.cardId,cards);
     if(profile.executionReady&&profile.effect.amount>0)incomeCasts.set(c.handEntity,{cast:c,
      amount:profile.effect.amount,dueIn:profile.effect.dueIn});
    }
    if(hasShopConsumer){
     const rows=c.action.eonarExpected?.rows??c.action.staffOfEnrichmentExpected?.rows;
     if(rows?.length){
      let shopGain=0,maxPostHp=0,affectedCount=0;
      for(const r of rows){
       const shopEntity=shopEntities.get(r.entityId);
       if(!shopEntity||shopEntity.cardId!==r.cardId)continue;
       const dAtk=r.attack??0,dHp=r.health??0;
       if(dAtk+dHp<=0)continue;
       affectedCount++;
       shopGain+=dAtk+dHp;
       const preHp=r.before?.health??shopEntity.tags?.HEALTH??0;
       maxPostHp=Math.max(maxPostHp,preHp+dHp);
      }
      if(affectedCount>0){
       const raceKey=c.action.eonarExpected?.race??'ALL';
       let byRace=shopConsumeGroups.get(c.handEntity);
       if(!byRace){byRace=new Map();shopConsumeGroups.set(c.handEntity,byRace);}
       const prev=byRace.get(raceKey);
       if(!prev||maxPostHp>prev.maxPostHp||maxPostHp===prev.maxPostHp&&shopGain>prev.shopGain)
        byRace.set(raceKey,{cast:c,shopGain,maxPostHp});
      }
     }
    }
   }
   for(const buy of candidates){
    if(buy.action.kind!=='buy'||buy.addHand?.id!==buy.shopEntity)continue;
    const row=casts.get(buy.shopEntity),scheduled=incomeCasts.get(buy.shopEntity),producer=suppliers.get(buy.shopEntity),
     consumeEntry=hasShopConsumer?shopConsumeGroups.get(buy.shopEntity):null;
    // A buy blocked by gold or space can enter this comparison once a prior
    // input actually supplies it in this projection. The first input stays legal.
    const afterResourceInput=node.steps.length>0&&(buy.action.purchaseRequiresHandSpace||buy.action.purchaseRequiresGold);
    if(!row&&!scheduled&&!producer&&!consumeEntry||!initiallyLegal(buy.action)&&!afterResourceInput)continue;
    const quote=pricedPurchase(node,buy);
    if(!quote||!Number.isFinite(quote.cost)||quote.cost>node.gold||buy.validate&&!buy.validate(node))continue;
    if(row&&row.gain>=(board?.gain??0)){
     const inventory=row.cast.action.staffOfEnrichmentExpected?.rows.reduce((total,r)=>node.shop.some(e=>
      e.id===r.entityId&&e.cardId===r.cardId)?total+r.attack+r.health:total,0)??0;
     if(!board||row.gain>board.gain||inventory>board.inventory)board={...row,buy,inventory};
    }
    if(scheduled){
     // The quoted cost and the future amount only order one economic
     // comparison. Scheduled coins remain unavailable to all actions here.
     const rank=scheduled.amount/scheduled.dueIn-quote.cost;
     if(!income||rank>income.rank)income={...scheduled,buy,rank};
    }
    if(producer){
     const rank=producer.production/Math.max(1,quote.cost);
     if(!supply||rank>supply.rank)supply={...producer,buy,rank};
    }
    if(consumeEntry){
     const ranked=[...consumeEntry.values()].sort((a,b)=>b.maxPostHp-a.maxPostHp||b.shopGain-a.shopGain).slice(0,4);
     const bestConsume=ranked[0];
     shopConsumeBuffs.push({buy,casts:ranked.map(x=>x.cast),maxPostHp:bestConsume.maxPostHp,shopGain:bestConsume.shopGain,cost:quote.cost});
    }
   }
   shopConsumeBuffs.sort((a,b)=>b.maxPostHp-a.maxPostHp||b.shopGain-a.shopGain||a.cost-b.cost);
   if(shopConsumeBuffs.length>2)shopConsumeBuffs.splice(2);
  }
  const payoffs={board,income,supply,shopConsumeBuffs};
  shopPayoffs.set(node,payoffs);return payoffs;
 }
 // Yield each new source immediately; do not first classify the entire list.
 // Classification gets at most 64 candidates and 20% of this search window,
 // measured without charging time spent evaluating a yielded candidate.
 function* growthFirst(){
  const groups=new Map(),ordinary=[];let scanned=0,classified=0,preparationMs=0;
  // A vacant slot is a current use of an owned body, not a future purchase.
  // Compare one legal deployment before target variants consume the window;
  // its actual transition/value still decides whether it is worth playing.
  const firstDeployment=currentDeployments.length>1
   ?rankCurrentDeployments()[0]??currentDeployments[0]:currentDeployments[0];
  // Use the current valuation's complete end-turn forecast to compare a
  // spell that can add another trigger before a copy already set to self-cast.
  // Both remain candidates and the terminal valuation still owns their gains.
  const producers=candidates.map(c=>({c,priority:productionPriority(c,snapshot),
    alreadyCasts:endCastIds.has(discardPayment(c)?.id)}))
   .filter(row=>row.priority>0&&initiallyLegal(row.c.action))
   .sort((a,b)=>Number(a.alreadyCasts)-Number(b.alreadyCasts)||b.priority-a.priority),
   producedSources=new Set(producers.map(row=>row.c));
  // Putting a hand-summoned body on an empty slot need not add a combatant.
  // Compare available production before extending that same-presence prefix.
  const samePresence=firstDeployment&&producers.length&&combatPresence(snapshot.board,snapshot.hand).count===
   combatPresence([...snapshot.board,firstDeployment.addBoard],snapshot.hand.filter(e=>e.id!==(firstDeployment.handEntity??firstDeployment.action.entityId))).count;
  if(ownedUse){groups.set(growthSourceKey(ownedUse.action),[]);yield ownedUse;}
  if(replayQualityOpening&&replayQualityOpening!==ownedUse)yield replayQualityOpening;
  if(firstDeployment&&!samePresence)yield firstDeployment;
  const {board:shopBoard,income:shopIncome}=currentShopPayoffs(root),shopBuy=shopBoard?.buy??shopIncome?.buy;
  if(shopBuy){pricedRootBuys.add(shopBuy);yield shopBuy;}
  const discardPayoffs=new Set();
  for(const c of producedSources){
   const source=growthSourceKey(c.action);
   const discard=discardPayment(c);
   if(discard){
    // Copies compete later, while distinct spells can pay into different
    // resources and deserve their own first comparison.
    const payoff=source+':'+discard.cardId;
    if(discardPayoffs.has(payoff)){groups.get(source).push(c);continue;}
    discardPayoffs.add(payoff);
    if(!groups.has(source))groups.set(source,[]);
   }else groups.set(source,[]);
   yield c;
  }
  if(firstDeployment&&samePresence)yield firstDeployment;
  for(const c of orderedCandidates){
   if(c===firstDeployment||c===shopBuy||c===ownedUse||c===replayQualityOpening||producedSources.has(c)){scanned++;continue;}
   const scanStarted=now('turn-plan.frontier.begin');
   if(scanStarted>=deadline)break;
   const k=growthSourceKey(c.action);
   // Target variants of one source are not 64 different resources. Group
   // them cheaply after its first admitted variant; non-growth/future-source
   // rows cannot exhaust classification before a later owned hero power.
   if(groups.has(k)){groups.get(k).push(c);scanned++;continue;}
   const discovery=c.action.kind==='darkGift'&&!!c.action.darkDiscoveryExpected;
   if(!discovery&&(!((c.growthRouteIds||c.action.growthRouteIds)?.length||c.deferredGuideSpell)||!growthSources.has(k))){
    ordinary.push(c);scanned++;continue;
   }
   if(classified>=64||preparationMs>=Math.max(0,budgetMs)*.2)break;
   const preferred=isCurrentGrowth(c)||isCurrentDiscovery(c);preparationMs+=Math.max(0,now('turn-plan.frontier.end')-scanStarted);scanned++;classified++;
   if(!preferred){ordinary.push(c);continue;}
   if(!groups.has(k)){groups.set(k,[]);yield c;}else groups.get(k).push(c);
  }
  const remaining=[...ordinary,...orderedCandidates.slice(scanned)];
  // At full capacity, evaluate an owned refill closure before accumulating
  // another purchase. Interleave openings with the ordinary frontier so shop
  // alternatives remain comparable; neither a sale nor a held card earns a
  // score bonus. The existing urgent search must actually close the slot.
  const heldRefill=snapshot.board?.length>=snapshot.boardMax&&remaining.some(c=>
   c.action.kind==='play'&&c.addBoard&&!c.action.magneticOnly
   &&snapshot.hand?.some(e=>e.id===(c.handEntity??c.action.entityId)&&e.cardId===c.addBoard.cardId));
  function* ordinaryFrontier(){
   // A future hand use has no current root turn to trade against a second
   // target. Keep it for followUps after acquisition, where it becomes legal.
   const available=remaining.filter(c=>{const bound=pricedPurchase(snapshot,c);return bound&&initiallyLegal(c.action)&&resourcesAvailable(snapshot,bound);});
   if(!heldRefill){yield* available;return;}
   const sales=[],other=[];
   for(const c of available)(c.action.kind==='sell'&&c.removeBoard!=null?sales:other).push(c);
   if(sales.length>1){
    const saleContext={cards,playerId:snapshot.playerId,opponentThreat:snapshot.opponentThreat,boardSize:snapshot.board?.length||0};
    sales.sort((a,b)=>{
     if(Number.isFinite(a.sellPriorityOrder)&&Number.isFinite(b.sellPriorityOrder)&&a.sellPriorityOrder!==b.sellPriorityOrder)
      return a.sellPriorityOrder-b.sellPriorityOrder;
     const ea=snapshot.board?.find(e=>e.id===a.action.entityId);
     const eb=snapshot.board?.find(e=>e.id===b.action.entityId);
     const va=ea?_reqBoardValue().observedBodyValue(ea,saleContext):Infinity;
     const vb=eb?_reqBoardValue().observedBodyValue(eb,saleContext):Infinity;
     return (va??Infinity)-(vb??Infinity);
    });
   }
   for(let i=0;i<Math.max(sales.length,other.length);i++){
    if(sales[i])yield sales[i];
    if(other[i])yield other[i];
   }
  }
  function* targetVariants(){
   yield* sourceRounds([...groups.values()]);
  }
  // One candidate of each owned growth source has already been offered.
  // Alternate further targets with economic/deployment alternatives so six
  // targets of one +3/+3 cannot exhaust the stay comparison before a buy/play.
  const ordinaryRows=ordinaryFrontier(),variants=targetVariants();
  let ordinaryRow=ordinaryRows.next(),variant=variants.next();
  while(!ordinaryRow.done||!variant.done){
   if(!ordinaryRow.done){yield ordinaryRow.value;ordinaryRow=ordinaryRows.next();}
   if(!variant.done){yield variant.value;variant=variants.next();}
  }
 }
 function* discoveryFirst(frontier){
  const offered=new Set();
  for(const c of candidates)if(c.action.darkDiscoveryExpected){
   if(now('turn-plan.discovery-frontier')>=deadline)break;
   if(isCurrentDiscovery(c)){offered.add(c);yield c;}
  }
  for(const c of frontier)if(!offered.has(c))yield c;
 }
 const pricedRootBuys=new Set();
 const orderedCandidates=candidates.some(c=>c.routeDeployPriority||c.routeCastPriority)
  ?candidates.slice().sort((a,b)=>((b.routeDeployPriority||0)+(b.routeCastPriority||0))-((a.routeDeployPriority||0)+(a.routeCastPriority||0)))
  :candidates;
 const frontier=engineLifecycle?growthFirst():orderedCandidates;
 const firstCandidates=(engineLifecycle||portfolioMode==='on')&&candidates.some(c=>c.action.darkDiscoveryExpected)
  ?discoveryFirst(frontier):frontier;
 // Cheap hints only diversify the beam. They are not completed route proof.
 const routeHints=c=>{const def=_reqEconomyInvestment().ROUTES.find(r=>r.cardId===c.action.cardId);
  return def?[def.routeId]:[];};
 const start={...(strict?makeSearchState(snapshot,{shareLiveObservations:true}):{}),...projectPlayerObservations(snapshot),gold:snapshot.gold,board:[...(snapshot.board||[])],hand:[...(snapshot.hand||[])],shop:[...(snapshot.shop||[])],deity:snapshot.deity??null,flags:{...(snapshot.flags||{})}};
 // A confirmed sale can precede this search. Its refill obligation belongs
 // to the original board, rather than this already depleted snapshot.
 const requiredBoardSize=Number.isSafeInteger(snapshot.requiredBoardSize)
   &&snapshot.requiredBoardSize>=0&&snapshot.requiredBoardSize<=(snapshot.boardMax||7)
   ?snapshot.requiredBoardSize:null;
 const trackRefill=requiredBoardSize!=null||engineLifecycle||portfolioMode==='on';
 const refillBoardSize=(node,mergedSlots=node.mergedBoardSlots||0)=>{
  const initialFloor=requiredBoardSize??start.board.length-(node.growthClosedSlots||0)-mergedSlots;
  if(!trackRefill)return initialFloor;
  // A newly deployed body raises the floor; modeled merges release their slots.
  const currentFloor=node.board.length+(node.saleDebt||0)-(mergedSlots-(node.mergedBoardSlots||0));
  return Math.max(initialFloor,currentFloor);
 };
 const fulfillsBoard=node=>requiredBoardSize==null||node.board.length>=requiredBoardSize;
 const destructiveMixed=node=>!!mixedTripleUnobserved(node)
   &&(node.steps||[]).some(s=>s.kind==='sell'||s.sacrificesFriendly===true);
 const closed=node=>fulfillsBoard(node)&&!destructiveMixed(node)&&!node.pendingEngineDeployments?.length
   &&!node.pendingSale&&!node.pendingFollowUp&&!node.flags?.nextPurchaseStats
   &&(!node.undeadPurchaseFloor||node.steps.at(-1)?.kind==='play');
 const isPreMergeClosedMixed=b=>!!mixedTripleUnobserved(b)&&!destructiveMixed(b)&&requiredBoardSize==null&&!(b.saleDebt>0)
   &&!b.pendingSale&&!b.pendingFollowUp&&!b.pendingEngineDeployments?.length&&!b.flags?.nextPurchaseStats;
 const better=(branch,incumbent)=>closed(branch)&&(!closed(incumbent)
  ||branch.score>incumbent.score+scoreTolerance
  ||branch.score>0&&Math.abs(branch.score-incumbent.score)<scoreTolerance&&branch.durationMs<incumbent.durationMs);
 // mixedTripleUnobserved / projectedResourceOutcome are module-level: one
 // projection serves every line and the top-level selected result. Leave
 // closed() above untouched so a legal mixed buy stays a selectable action.
 const projectedOutcome=node=>projectedResourceOutcome(node,start,
  {boardMax:snapshot.boardMax||7,handMax:snapshot.handMax||10});
 const mixedObligation=node=>mixedTripleUnobserved(node)?['observe-mixed-triple-merge-and-reward']:[];
 const inherited=resumePrefix?.snapshot===snapshot?resumePrefix:null;
 const root=inherited?{...inherited.node,used:new Set(inherited.node.used),steps:[...inherited.node.steps]}
  :{...start,score:0,utility:0,used:new Set(),steps:[],durationMs:0,transitionEvents:[]};
 const parents=new WeakMap(),parentOf=node=>parents.get(node)??inherited?.parentOf(node);
 if(inherited)parents.set(root,inherited.parentOf(inherited.node));
 if(!fulfillsBoard(root)){root.pendingSale=true;root.saleDebt=requiredBoardSize-root.board.length;}
 // Late retry/comparison stages must not start an unbounded root valuation
 // after the shared window is spent. No search means no evaluated baseline;
 // callers may still retain a closed line found earlier in this decision.
 const beforeBaselineNow=now('turn-plan.before-baseline');
 if(beforeBaselineNow>=deadline){
  const elapsedMs=Object.entries(foundation).some(([k,v])=>k!=='trace'&&v!=='off')?beforeBaselineNow-startedAt:null;
  const closureReserveMs=budgetMs>=50?Math.min(40,budgetMs*.2):0;
  return {
  ...(diagnosticOnly?{diagnosticOnly:true,executable:false,proposedFirstAction:null}:{}),
  ...(requiredBoardSize!=null?{requiredBoardSize}:{}),
  ...(elapsedMs!=null?{searchReport:{budgetMs,elapsedMs,overrunMs:Math.max(0,elapsedMs-budgetMs),maxMeasuredUnitMs:0,closureReserveMs}}:{}),
  firstAction:null,steps:[],score:0,alternatives:[],lines:[],
  initialValue:{total:null,ledgerTotal:null},growthCashoutClosures:[],
  combatPresence:combatPresence(root.board,root.hand),requiredGold:0,
  resourceOutcome:{gold:root.gold,boardSize:root.board.length,handSize:root.hand.length,
   shopSize:root.shop.length,boardSlots:(snapshot.boardMax||7)-root.board.length,
   handSlots:(snapshot.handMax||10)-root.hand.length},
  completion:{closed:closed(root),obligations:[
   ...(root.pendingSale?['replace-sold-board-slot']:[]),
   ...(root.pendingFollowUp?['activate-planned-refill']:[]),
   ...(root.flags?.nextPurchaseStats?['buy-minion-to-consume-activation']:[])]},
  estimatedDurationMs:0,stateRevision:snapshot.stateRevision??null,
  searchStatus:'budget_exhausted',timedOut:true,expanded:0,
  searchStopReason:'time-budget-before-search',remainingMs,
  reason:'共享决策预算已用完，尚未开始搜索后续操作',
  evaluationCache:{entries:evaluationMemo?.size??0,hits:0}
 };}
 // Cache only identical inputs to the same evaluator. Distinct action
 // paths, receipts, obligations and transition ledgers remain separate.
 const evaluations=evaluationMemo||new Map();let evaluationHits=0,completedValuationAfterDeadline=false,comparableEvaluation=v=>v;
 const digests=obsDigests||new WeakMap();
// Φ depends only on the committed graph + that state's board/hand/round/tier,
// so memoising per search is exact (same inputs, same value) and keeps the
// per-transition evaluation bounded instead of rescanning the source graph.
const potentialMemo=new Map(),phiNodeMemo=new WeakMap(),phiEntityKeyCache=new WeakMap(),phiObsIds=new WeakMap(),phiFnIds=new WeakMap();
let phiObsSeq=1,phiFnSeq=1;
const PHI_OBS_KEYS=new Set(['live','tagSources','tagSnapshot','duelTagSnapshot','zoneTransitions','couponAmountChanges','sourceTags']);
const phiSerialize=v=>v==null?'null':JSON.stringify(v,(k,val)=>{
 if(val&&typeof val==='object'&&PHI_OBS_KEYS.has(k)){
  let id=phiObsIds.get(val);
  if(!id){id='#obs'+(phiObsSeq++);phiObsIds.set(val,id);}
  return id;
 }
 return val;
});
const phiEntityKey=e=>{
 if(e==null)return 'null';
 if(typeof e!=='object')return String(e);
 let k=phiEntityKeyCache.get(e);
 if(k===undefined){k=phiSerialize(e);phiEntityKeyCache.set(e,k);}
 return k;
};
 const evaluateOnce=(state,{unbounded=false}={})=>{
  const identity=evaluationIdentity(state,{evaluationKey,obsDigests:digests});
  if(evaluations.has(identity)){evaluationHits++;return comparableEvaluation(evaluations.get(identity),state);}
  const options=unbounded?{}:{forecastBudget:{now,deadline:deadline-closureReserve}};
  const value=evaluate(state,options);
  // Internal budget failures still throw. A normally returned full value is
  // usable; finish this branch, then stop expanding if its work crossed time.
  evaluations.set(identity,value);
  if(!unbounded&&now('turn-plan.valuation-complete')>=deadline-closureReserve)
   completedValuationAfterDeadline=true;
  return comparableEvaluation(value,state);
 };
 // Obtain one comparable root value. Subsequent native valuations cooperate
 // with this search's existing deadline; an interrupted value is never cached
 // or substituted with a cheaper, incomparable score.
 const baseline=baselineValue===undefined?evaluateOnce(start,{unbounded:true}):baselineValue,base=valueOf(baseline),
  baselineEndTurnCycleUnobserved=baseline?.components?.endTurnCycleDetail==null
   &&baseline?.components?.unknown?.includes('sdk-end-turn-current-stats-unobserved'),
  initialBoardIds=new Set((start.board||[]).map(e=>e.id)),
  initialHandIds=new Set((start.hand||[]).map(e=>e.id)),
  endCycle=baseline?.components?.endTurnCycleDetail;
 if(baselineEndTurnCycleUnobserved){
  const endTurnCycleMod=require('./end-turn-cycle');
  comparableEvaluation=(evaluation,state)=>{
   const c=evaluation?.components,d=c?.endTurnCycleDetail;
   if(!d||!state||state===start)return evaluation;
   if((state.board||[]).some(e=>!initialBoardIds.has(e.id)&&endTurnCycleMod.supportsEndTurnSource(e)))return evaluation;
   if((state.hand||[]).some(e=>!initialHandIds.has(e.id)&&(endTurnCycleMod.supportsEndTurnSource(e)
    ||/回合结束/.test(String(cards?.getCard?.(e.cardId,false)?.text||'')))))return evaluation;
   const nextGain=Number.isFinite(d.boardGain)?d.boardGain:0,
    econGain=(d.freeRefreshValue||0)+(d.randomRefreshResourceValue||0)+(d.nextSpellDiscountValue||0),
    resGain=(d.deityAssetGain||0)+(d.handStatGain||0)+(d.gemQualityAssetGain||0)+(d.generatedResourceValue||0)+(d.capacityRefillValue||0)-(d.handOpportunityCost||0),
    futureDetail=c.futureEndTurnDetail,
    futureGain=futureDetail?.trinket
     ?futureDetail.cycles.slice(0,Math.max(0,(futureDetail.cycles?.length||0)-(futureDetail.trinket.cycles?.length||0))).reduce((sum,x)=>sum+(x?.value||0),0)
     :(c.futureEndTurn||0),
    net=nextGain+econGain+resGain+futureGain;
   if(!Number.isFinite(net))return evaluation;
   const nextComponents={...c,endTurnCycleDetail:null,nextEndTurn:(c.nextEndTurn||0)-nextGain,
    economy:(c.economy||0)-econGain,endTurnResources:(c.endTurnResources||0)-resGain,
    futureEndTurn:(c.futureEndTurn||0)-futureGain,
    ...(!futureDetail?.trinket?{futureEndTurnDetail:null}:{futureEndTurnDetail:{...futureDetail.trinket}})},
    fv=evaluation.foundationValuation;
   return {...evaluation,total:evaluation.total-net,components:nextComponents,
    ...(fv?{foundationValuation:{...fv,total:fv.total-net}}: {})};
  };
 }
 const endCastIds=new Set(endCycle?.status==='modeled'?endCycle.events
   .filter(e=>e.parentTrigger==='discard-self-cast').map(e=>e.castSourceEntityId):[]);
 // Current discard payments still compete in the ordinary search. Give its
 // first evaluation to an independent use, preferring one that also leaves
 // the projected later discard supply intact.
 const endDiscardIds=new Set(endCycle?.status==='modeled'?endCycle.discardedHandIds:undefined);
 const laterDiscardIds=new Set(baseline?.components?.futureEndTurnDetail?.cycles
  ?.flatMap(cycle=>cycle.discardedHandIds||[]));
 let ownedUse=null,ownedGain=0,spendsLaterDiscard=false,expandsRecipients=false;
 for(const c of candidates){
  const cast=c.action.kind==='play'&&c.cost===0&&c.handEntity!=null
    &&(c.action.guideSpellExpected||c.currentPrimaryOrderHint||heldGem(c)||c.action.magneticExpected||c.ownedSpellAssessment&&c.action.terminalCastExpected),
   activate=c.action.kind==='activate'&&c.cost<=snapshot.gold&&currentBoardCards.get(c.action.entityId)===c.action.cardId;
  if(!cast&&!activate)continue;
  const paid=cast?c.handEntity:discardPayment(c)?.id;
  if(endDiscardIds.has(paid)||endCastIds.has(paid))continue;
  const gain=currentBoardGain(c,currentBoardCards,snapshot),usesLaterDiscard=laterDiscardIds.has(paid);
  // Seed the same frontier with a complete line before a wide recipient
  // choice can spend the budget. The larger cast still competes normally.
  const expands=c.currentPrimaryOrderHint?.area==='four-friendly'&&snapshot.board.length>4;
  const preferred=!ownedUse||spendsLaterDiscard&&!usesLaterDiscard||usesLaterDiscard===spendsLaterDiscard
   &&(expandsRecipients&&!expands||expands===expandsRecipients&&gain>ownedGain);
  if(gain>0&&preferred
   &&initiallyLegal(c.action)&&(activate||snapshot.hand.some(e=>e.id===c.handEntity
    &&e.cardId===c.action.cardId&&e.tags?.CONTROLLER===snapshot.playerId))){
   ownedGain=gain;ownedUse=c;spendsLaterDiscard=usesLaterDiscard;expandsRecipients=expands;
  }
 }
 let beam=[root],best=root,expanded=0,timedOut=false,searchStopReason='bounded-frontier-complete',maxUnitMs=0,debtPrefix=null,
  forecastWork=null,forecastInterruption=null,firstUsablePlanMs=null;let endings=[];
 const candidateUnitMs=new WeakMap();let deferredForTime=false;
 // Reserve closure time. A measured expansion estimates only the same
 // candidate; a costly play must not end the search for other actions.
 const closureReserve=budgetMs>=50?Math.min(40,budgetMs*.2):0;
 // Diagnostic evidence is bounded by search depth/deadline, not a fabricated
 // recruit clock. It never returns an executable first action.
 const maxActionMs=diagnosticOnly?Infinity:Number.isFinite(remainingMs)?Math.max(0,remainingMs-600):UNKNOWN_RECRUIT_ACTION_LIMIT_MS;
 let discardFundingOpening=null;
 if(engineLifecycle&&!diagnosticOnly&&!inherited&&Number.isFinite(remainingMs)&&maxDepth>=2
   &&ownedUse?.action.kind==='play'&&endDiscardIds.size>0&&cards){
  const coin=require('./hand-known-spells').ownedCoinCandidates(candidates,snapshot.hand,legal).find(c=>
   endDiscardIds.has(c.handEntity)&&!endCastIds.has(c.handEntity)
   &&c.durationMs+ownedUse.durationMs<=maxActionMs);
  if(coin){
   const cardFor=id=>cards.getCard(id,false),spellKind=require('./spell-trigger-source').spellTriggerSource,
    next=snapshot.hand.filter(e=>!endDiscardIds.has(e.id)&&e.id!==ownedUse.handEntity&&spellKind(e,cardFor)==='tavern')
      .sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION)[0];
   if(_reqResourceGrowth().discardSelfCastPrimary(next,cardFor))discardFundingOpening=[coin,ownedUse];
  }
 }
 let spellQualityOpening=null;
 if(engineLifecycle&&!fixedSequence&&!diagnosticOnly&&!inherited&&endCycle?.status==='modeled'
   &&Number.isFinite(remainingMs)&&maxDepth>=2&&cards){
  const activations=[],payments=new Set(),sources=new Set(),bindings=[];
  for(const c of candidates){
   const quality=c.action.spellQualityActivationExpected;
   if(!quality||quality.attack+quality.health<=0||endDiscardIds.has(c.handEntity)||!initiallyLegal(c.action))continue;
   const priority=productionPriority(c,snapshot);
   if(priority>0)bindings.push({candidate:c,priority});
  }
  if(bindings.length){
   const held=new Map(snapshot.hand.map(e=>[e.id,e])),cardFor=id=>cards.getCard(id,false),
    primary=_reqResourceGrowth().discardSelfCastPrimary;
   const isBoardCast=c=>c?.action.kind==='play'&&c.cost===0&&c.currentPrimaryOrderHint?.area==='board'
    &&primary(held.get(c.handEntity),cardFor)?.kind==='stats-all-friendly'&&initiallyLegal(c.action);
   const cast=isBoardCast(ownedUse)?ownedUse:candidates.find(isBoardCast);
   if(cast){
    let gold=snapshot.gold,elapsed=0;
    for(const {candidate:c} of bindings.sort((a,b)=>b.priority-a.priority)){
     if(activations.length===maxDepth)break;
     const source=c.action.entityId,payment=c.handEntity;
     if(payment===cast.handEntity||sources.has(source)||payments.has(payment)
       ||c.cost>gold||elapsed+c.durationMs>maxActionMs)continue;
     sources.add(source);payments.add(payment);
     gold-=c.cost;elapsed+=c.durationMs;activations.push(c);
    }
    if(activations.length&&activations.length<maxDepth&&elapsed+cast.durationMs<=maxActionMs)
     spellQualityOpening=[...activations,cast];
    else if(activations.length>1)spellQualityOpening=activations;
   }
  }
 }
 // A bought card is still capital in hand. Explore its available plays before
 // unrelated investments so a bounded branch can price the completed purchase.
 // All alternatives remain in the frontier and use the same transitions/value.
 function* observedSaleRefills(node){
  if(fixedSequence)return;
  for(const sale of candidates){
   if(typeof sale.observedRefillCandidates!=='function')continue;
   const completed=node.steps.find(a=>a.kind==='sell'&&a.entityId===sale.action.entityId&&a.cardId===sale.action.cardId);
   if(!completed)continue;
   const arrivals=node.hand.filter(e=>require('./planning-state').isGeneratedProjection(e)
    &&e.resourceFamily==='sale-minion'&&e.resourceSourceId===completed.entityId);
   if(!arrivals.length)continue;
   const cache=sale.observedRefillCache?.();
   if(cache&&!cache.plannerCandidates)cache.plannerCandidates=new WeakMap();
   let rows=cache?.plannerCandidates?.get(node);
   if(!rows){
    checkForecastBudget({now,deadline:deadline-closureReserve},'turn-plan.observed-sale-refill');
    rows=(sale.observedRefillCandidates(node)||[]).filter(c=>c.action.kind==='play'
     &&arrivals.some(e=>e.id===(c.handEntity??c.action.entityId)&&e.cardId===c.action.cardId)).map(c=>{
      const template={sourceEntityId:completed.entityId,sourceCardId:completed.cardId,cardId:c.action.cardId},bind=c.actionForState;
      return {...c,action:{...c.action,observedRefillTemplate:template},actionForState:(parent,options)=>{
       const action=bind?bind(parent,options):c.action;
       return action?{...action,observedRefillTemplate:template}:null;
      }};
     });
    cache?.plannerCandidates?.set(node,rows);
   }
   yield* rows;
  }
 }
 function* followUps(node){
  yield* observedSaleRefills(node);
  const acquired=node.steps.findLast(a=>a.kind==='buy'&&node.hand.some(e=>e.id===a.entityId));
  const deploy=c=>acquired?.kind==='buy'&&c.action.kind==='play'&&c.handEntity===acquired.entityId;
  if(node.pendingSale){
   const cheapSources=new Set(candidates.filter(c=>c.cost<=node.gold&&(c.deferredCurrentPrimary&&c.deferredPrimaryWork==='current-targeted-stats'
    ||c.forecastActivation&&c.action.activation?.kind==='set-friendly-stats')).map(c=>c.action.entityId));
   const refill=c=>c.action.kind==='play'&&c.addBoard&&!c.action.magneticOnly
    &&node.hand.some(e=>e.id===(c.handEntity??c.action.entityId));
   for(const c of candidates)if(deploy(c))yield c;
   for(const c of candidates)if(refill(c)&&!deploy(c)&&cheapSources.has(c.action.entityId))yield c;
   const refills=candidates.filter(c=>refill(c)&&!deploy(c)&&!cheapSources.has(c.action.entityId));
   if(refills.length>1){
    const bodyValue=new Map(),context={cards,playerId:node.playerId,opponentThreat:node.opponentThreat,boardSize:node.board.length+1};
    for(const c of refills)if(!bodyValue.has(c.handEntity)){
     const held=node.hand.find(e=>e.id===c.handEntity);
     bodyValue.set(c.handEntity,_reqBoardValue().observedBodyValue(held,context));
    }
    refills.sort((a,b)=>(bodyValue.get(b.handEntity)??0)-(bodyValue.get(a.handEntity)??0));
   }
   yield* refills;
   for(const c of candidates)if(!refill(c)&&!deploy(c))yield c;
   return;
  }
  if(acquired?.kind!=='buy'||!node.hand.some(e=>e.id===acquired.entityId)){
   yield* candidates;return;
  }
  for(const c of candidates)if(deploy(c))yield c;
  for(const c of candidates)if(!deploy(c))yield c;
 }
 // A breadth of opening sales has no executable result until a held refill
 // is evaluated. Visit its closure before the next opening, using this same
 // transition/valuation loop and deadline. Once closed, resume comparison;
 // no sale earns a bonus or permission merely by entering this frontier.
 const urgent=[],visited=new WeakMap(),continued=new WeakSet(),urgentByRoot=new Map(),purchasePlayIds=new Set(candidates
  .filter(c=>c.action.kind==='play'&&c.handEntity!=null).map(c=>c.handEntity));
 const purchaseToDeploy=node=>node.steps.at(-1)?.kind==='buy'
  &&purchasePlayIds.has(node.steps.at(-1).entityId)&&node.hand.some(e=>e.id===node.steps.at(-1).entityId);
 const deployedPrimary=node=>{
  const last=node.steps.at(-1);
  // The body has already closed the vacancy. Explore its affordable activation
  // as a separate continuation while retaining the option of keeping the gold.
  return last?.kind==='play'?candidates.filter(c=>(c.deferredCurrentPrimary||c.forecastActivation)&&c.action.entityId===last.entityId
   &&c.action.cardId===last.cardId&&c.cost<=node.gold&&!node.flags?.activated?.[last.entityId]):[];
 };
 const gemShopPayoff=node=>{
  const target=node.flags?.gemShopAcquisition;
  if(!target||!node.shop.some(e=>e.id===target.entityId&&e.cardId===target.cardId))return null;
  const matches=c=>c.action.kind==='buy'&&c.action.entityId===target.entityId&&c.action.cardId===target.cardId&&c.shopEntity===target.entityId;
  return candidates.find(c=>matches(c)&&c.modelBoundary==='gem-shop-recipient-arrival-requires-fresh-options')
   ??candidates.find(matches)??null;
 };
 function* closureCandidates(node){
  if(node.replayQualityPrefix){yield* possibleQualityUses;return;}
  if(node.undeadPurchaseFloor){
   for(const c of candidates)if(undead.floorDeploymentCandidate(node.undeadPurchaseFloor,c))yield c;
   return;
  }
  const gemBuy=gemShopPayoff(node);
  if(gemBuy){yield gemBuy;yield* continuationCandidates(node);return;}
  yield* observedSaleRefills(node);
  const primary=deployedPrimary(node);
  if(primary.length){yield* primary;return;}
  if(node.flags?.nextPurchaseStats&&!node.pendingFollowUp){
   // Price one complete purchase first, then compare other currently owned
   // copy activations sharing that purchase. Pending setup is an obligation,
   // so it must reach payoff before scalar beam pruning, under this budget.
   for(const c of candidates)if(c.action.kind==='buy'&&c.addHand&&node.shop.some(e=>e.id===c.shopEntity))yield c;
   for(const c of candidates)if(c.action.kind==='activate'&&c.action.activation?.kind==='buff-next-purchase'
     &&!node.flags?.activated?.[c.action.entityId])yield c;
   for(const c of candidates)if(c.action.kind==='play'&&c.handEntity!=null&&node.hand.some(e=>e.id===c.handEntity))yield c;
   // Prioritize one capacity/funding opening. Wider multiple-sale financing
   // remains in the ordinary frontier; recursively opening more empty slots
   // here crowds out this obligation's already affordable purchase.
   if(!node.pendingSale)for(const c of candidates)
    if(c.action.kind==='sell'&&c.removeBoard!=null&&node.board.some(e=>e.id===c.removeBoard))yield c;
   return;
  }
  if(!node.pendingFollowUp&&!node.pendingSale&&purchaseToDeploy(node)){
   const id=node.steps.at(-1).entityId;
   for(const c of candidates)if(c.action.kind==='play'&&c.handEntity===id)yield c;
   if(node.board.length>=(snapshot.boardMax||7))for(const c of candidates)
    if(c.action.kind==='sell'&&c.removeBoard!=null&&node.board.some(e=>e.id===c.removeBoard))yield c;
   return;
  }
  for(const c of followUps(node))if(node.pendingFollowUp?matchesFollowUp(node.pendingFollowUp,c)
   :c.action.kind==='play'&&c.addBoard&&!c.action.magneticOnly
    &&node.hand.some(e=>e.id===(c.handEntity??c.action.entityId)))yield c;
  // A known temporary source can be recycled with no held body left. Its
  // closure is buy->play from this observed shop, not another random roll.
  // Explore that prefix using the same transitions and deadline as held
  // refills; ownership, payment, callbacks and capacity are checked below.
  if(node.pendingSale&&!node.pendingFollowUp)for(const c of candidates)
   if(c.sharkSetup&&c.action.kind==='move'
    ||c.action.kind==='buy'&&c.addHand&&purchasePlayIds.has(c.addHand.id)
    &&node.shop.some(e=>e.id===c.shopEntity&&e.cardId===c.addHand.cardId))yield c;
 }
 function* continuationCandidates(node){
  // One successful extension of a valued, closed prefix gets a rolling
  // lookahead before all sibling first actions. Its required deployment is
  // still closed by the same urgent work, with the same depth/time limits.
  yield* observedSaleRefills(node);
  const held=c=>c.action.kind==='play'&&c.handEntity!=null
   &&node.hand.some(e=>e.id===c.handEntity);
  const deployment=c=>held(c)&&c.addBoard&&!c.action.magneticOnly
   &&node.board.length<(snapshot.boardMax||7);
  const purchase=c=>c.action.kind==='buy'&&c.addHand&&purchasePlayIds.has(c.addHand.id)
   &&node.shop.some(e=>e.id===c.shopEntity);
  for(const c of candidates)if(deployment(c))yield c;
  // Compare an already observed three-copy purchase after the first closed,
  // free action as well as from the root. The merge still ends the line for
  // observation; its real options and actual golden authorize the refill.
  if(node.steps.length===root.steps.length+1&&node.gold>=root.gold)
   for(const c of observedTriples)if(resourcesAvailable(node,c)&&affordable(node,c))yield c;
  // Try already bound stat gains on current bodies; rebind effects in each successor.
  const boardCards=new Map(node.board.map(e=>[e.id,e.cardId]));
  const direct=candidates.flatMap(c=>{
   const readyActivation=c.action.kind==='activate'&&c.cost<=node.gold&&!node.flags?.activated?.[c.action.entityId]
    &&boardCards.get(c.action.entityId)===c.action.cardId;
   if(!readyActivation&&(!held(c)||c.addBoard||c.cost!==0))return [];
   const gain=currentBoardGain(c,boardCards,node);
   return gain>0?[{candidate:c,gain}]:[];
  }).sort((a,b)=>b.gain-a.gain);
  const directRows=new Set(direct.map(row=>row.candidate)),directGroups=new Map();
  for(const c of directRows){const key=growthSourceKey(c.action);
   if(!directGroups.has(key))directGroups.set(key,[]);directGroups.get(key).push(c);
  }
  yield* sourceRounds([...directGroups.values()]);
  for(const c of candidates)if(!directRows.has(c)&&productionPriority(c,node)>0)yield c;
  const needsSpace=c=>held(c)&&c.addBoard&&!c.action.magneticOnly&&c.removeBoard==null&&!c.action.sacrificesFriendly
   &&node.board.length>=(snapshot.boardMax||7);
  for(const c of candidates)if(held(c)&&!deployment(c)&&!directRows.has(c)&&!needsSpace(c))yield c;
  const buys=[...candidates.filter(c=>!held(c)&&purchase(c)),...candidates.filter(c=>c.action.kind==='buy'&&!purchase(c)
   &&node.shop.some(e=>e.id===c.shopEntity&&e.id===c.action.entityId&&e.cardId===c.action.cardId))],
   heldRefill=candidates.some(needsSpace);
  if(heldRefill){
   // The same owned-refill opening used by the ordinary frontier must remain
   // reachable after a valued prefix, before every purchase's urgent subtree.
   const context={cards,playerId:node.playerId,opponentThreat:node.opponentThreat,boardSize:node.board.length},
    sales=candidates.filter(c=>!held(c)&&!purchase(c)&&!directRows.has(c)&&c.action.kind==='sell').map(candidate=>{
     const entity=node.board.find(e=>e.id===candidate.action.entityId);
     return {candidate,order:candidate.sellPriorityOrder,value:entity?_reqBoardValue().observedBodyValue(entity,context):null};
    }).sort((a,b)=>(Number.isFinite(a.order)&&Number.isFinite(b.order)&&a.order!==b.order
     ?a.order-b.order:(a.value??Infinity)-(b.value??Infinity)));
   for(let i=0;i<Math.max(sales.length,buys.length);i++){
    if(sales[i])yield sales[i].candidate;
    if(buys[i])yield buys[i];
   }
  }else yield* buys;
  const tailContext={cards,playerId:node.playerId,opponentThreat:node.opponentThreat,boardSize:node.board.length},
   tailBodyValue=new Map(),tailPriority=c=>{
    const targetId=c.action.target;
    if(targetId==null)return null;
    if(!tailBodyValue.has(targetId)){
     const target=node.board.find(e=>e.id===targetId);
     tailBodyValue.set(targetId,target?_reqBoardValue().observedBodyValue(target,tailContext):null);
    }
    const body=tailBodyValue.get(targetId);
    if(!Number.isFinite(body))return null;
    return c.action.activation?.kind==='set-friendly-stats'?-body:body;
   },tailGroups=new Map(),tailSales=[];
  for(const c of candidates){
   if(held(c)||purchase(c)||directRows.has(c))continue;
   if(['activate','heroPower','darkGift'].includes(c.action.kind)){
    const k=growthSourceKey(c.action);
    if(!tailGroups.has(k))tailGroups.set(k,[]);
    tailGroups.get(k).push({c,priority:tailPriority(c)});
   }else if(!heldRefill&&c.action.kind==='sell')tailSales.push(c);
  }
  for(const rows of tailGroups.values())if(rows.length>1)rows.sort((a,b)=>{
   if(a.priority===b.priority)return 0;
   if(a.priority===null)return 1;
   if(b.priority===null)return -1;
   return b.priority-a.priority;
  });
  yield* sourceRounds([...tailGroups.values()].map(rows=>rows.map(r=>r.c)));
  if(tailSales.length>1){
   tailSales.sort((a,b)=>{
    if(Number.isFinite(a.sellPriorityOrder)&&Number.isFinite(b.sellPriorityOrder)&&a.sellPriorityOrder!==b.sellPriorityOrder)
     return a.sellPriorityOrder-b.sellPriorityOrder;
    const ea=node.board.find(e=>e.id===a.action.entityId);
    const eb=node.board.find(e=>e.id===b.action.entityId);
    const va=ea?_reqBoardValue().observedBodyValue(ea,tailContext):Infinity;
    const vb=eb?_reqBoardValue().observedBodyValue(eb,tailContext):Infinity;
    return (va??Infinity)-(vb??Infinity);
   });
  }
  yield* tailSales;
  // An observed upgrade needs no board slot. Compare it before binding held
  // deployments which still need space; the ordinary transition owns legality.
  for(const c of candidates)if(c.action.kind==='techUp')yield c;
  // A full-board deployment, including special replacements, stays available
  // for the normal transition to decide after candidates using existing space.
  for(const c of candidates)if(needsSpace(c))yield c;
  for(const c of candidates)if(c.endTurnOrdering)yield c;
  // A paid information roll stays last; its unseen next shop is not predicted.
  for(const c of candidates)if(c.action.kind==='refresh')yield c;
 }
 // A full board can spend on its known tier button without opening a slot.
 // Price that root before another economic investment consumes the frontier;
 // the current shop's already bound buy/cast and its mandatory closure go first.
 const fullBoard=root.board.length>=(snapshot.boardMax||7);
 const rootUpgradeCandidate=engineLifecycle&&!diagnosticOnly&&closed(root)
  ?candidates.find(c=>c.action.kind==='techUp'&&Number.isSafeInteger(c.cost)&&c.cost>=0&&c.cost<=root.gold&&initiallyLegal(c.action)):null;
 const unfundedUpgrade=engineLifecycle&&!diagnosticOnly&&!inherited&&maxDepth>1&&closed(root)&&!rootUpgradeCandidate
  ?candidates.find(c=>c.action.kind==='techUp'&&c.costForState?.(root)>root.gold):null;
 const funding=require('./hero-resource-plan');
 const deferredShopNeedsFunding=maxDepth>=3&&candidates.some(c=>c.action.kind==='buy'
  &&c.action.purchaseRequiresGold&&deferredGold.RULES[c.action.cardId]?.kind==='spell');
 const fundingOptions=unfundedUpgrade||engineLifecycle&&!diagnosticOnly&&!inherited&&(fullBoard||deferredShopNeedsFunding)&&maxDepth>=3
  ?funding.currentFundingOptions(candidates,root,legal):new Map(),
  fundingCandidates=[...fundingOptions.keys()].sort((a,b)=>fundingOptions.get(b)-fundingOptions.get(a)||a.durationMs-b.durationMs);
 let fundedUpgradeOpening=null;
 if(unfundedUpgrade){
  const funding=[];
  const quote=unfundedUpgrade.costForState(root);
  let available=root.gold;
  for(const source of fundingCandidates.slice(0,maxDepth-1)){
   funding.push(source);available+=fundingOptions.get(source);
   if(available>=quote){
    fundedUpgradeOpening=[...funding,unfundedUpgrade];break;
   }
  }
 }
 // Compare affordable, already bound triples as root investments before
 // another speculative sale or roll. The actual merge/preview decides value.
 const isMixedTripleCandidate=c=>c.tripleModelStatus==='UNKNOWN'
  &&(c.tripleUnknownReasons||[]).includes('MIXED_ELEMENTAL_TRIPLE_STATS_REQUIRES_OBSERVATION');
 const observedTriples=engineLifecycle&&!diagnosticOnly?candidates.filter(c=>(c.action.kind==='buy'||c.action.tavernStealExpected)
  &&(c.action.tripleExpected?.stage==='acquisition'||isMixedTripleCandidate(c))
  &&initiallyLegal(c.action)&&affordable(root,c)):[];
 const currentInvestments=rootUpgradeCandidate?[...observedTriples,rootUpgradeCandidate]:observedTriples;
 // On a full board a purchase ordered after the owned play chain can be
 // crowded out of the shared budget by a deep growth chain. On a full board
 // only, compare already-bindable purchases (buy+use/cast, including spells)
 // at the root investment site that already runs AFTER a positive closed
 // prefix (as upgrade/triples do). No score, time or fixed upgrade is granted;
 // slot clearing and spell/deployment use stay with the ordinary transition
 // and closure guards.
 const fundingForShop=deferredShopNeedsFunding?fundingCandidates[0]
  :fullBoard&&maxDepth>=3&&!fundedUpgradeOpening?fundingCandidates.find(c=>c.action.kind==='play'):null;
 // A held reward opens a choice and uses no board slot. Actual deployment
 // of the chosen minion still needs a fresh legal state.
 const heldDiscovery=engineLifecycle&&!diagnosticOnly&&!inherited
  ?candidates.filter(c=>c.observedDiscovery?.changesWithTavernTier===false&&c.cost===0&&initiallyLegal(c.action))
   .sort((a,b)=>b.observedDiscovery.tier-a.observedDiscovery.tier)[0]:null;
 const rootRefillBuys=engineLifecycle&&!diagnosticOnly&&(fullBoard||!inherited&&maxDepth>=2)
  ?candidates.filter(c=>c.action.kind==='buy'&&c.addHand&&purchasePlayIds.has(c.addHand.id)
    &&initiallyLegal(c.action)&&affordable(root,c)):[];
 const refillInvestments=fullBoard?rootRefillBuys:[];
 const magneticShopPlays=candidates.filter(c=>c.forecastOnly&&c.action.magneticExpected?.combatModeled);
 const magneticPurchaseIds=new Set(magneticShopPlays.map(c=>c.handEntity));
 const magneticOpening=fullBoard&&maxDepth>=2?rootRefillBuys.filter(c=>magneticPurchaseIds.has(c.addHand.id))
  .sort((a,b)=>(b.addHand.tags.ATK+b.addHand.tags.HEALTH)-(a.addHand.tags.ATK+a.addHand.tags.HEALTH))[0]:null;
 const bodyContext={cards,playerId:snapshot.playerId,boardSize:root.board.length,opponentThreat:snapshot.opponentThreat};
 const heldPayoutRefill=engineLifecycle&&!diagnosticOnly&&!inherited&&fullBoard&&maxDepth>=2
  ?candidates.filter(c=>(c.action.battlecryReplayExpected?.arrivals>0||c.action.battlecryDiscoveryExpected?.arrivals>0)
    &&hasOwnedRefillCandidate(snapshot,[c],cards)).map(candidate=>({
    candidate,value:_reqBoardValue().observedBodyValue(candidate.addBoard,bodyContext)
   })).sort((a,b)=>(b.value??0)-(a.value??0))[0]?.candidate:null;
 const heldPayoutSale=heldPayoutRefill?candidates.flatMap(c=>{
  if(c.action.kind!=='sell'||c.terminal||c.modelBoundary||!initiallyLegal(c.action))return [];
  const body=root.board.find(e=>e.id===c.removeBoard),
   loss=body&&_reqBoardValue().observedBodyValue(body,bodyContext);
  return Number.isFinite(loss)?[{c,loss}]:[];
 }).sort((a,b)=>a.loss-b.loss)[0]?.c:null;
 const quotedRefillOpenings=buys=>buys.flatMap(buy=>{
  const play=candidates.find(c=>c.action.kind==='play'&&c.handEntity===buy.addHand.id
   &&c.addBoard&&!c.action.magneticExpected&&!c.action.magneticOnly&&!needsSelection(c));
  if(!play)return [];
  const stock=root.shop.find(e=>e.id===buy.shopEntity),body=_reqBoardValue().observedBodyValue(buy.addHand,bodyContext);
  return [{order:[buy,play],stock,body:body??0}];
 }).sort((a,b)=>b.body-a.body);
 const refillOpenings=quotedRefillOpenings(rootRefillBuys);
 // Reserve one early full-board replacement for the live comparison. A
 // single sale or purchase cannot show its value before the slot is filled.
 let currentReplacement=null;
 if(oneLinePerInput&&fullBoard&&!inherited&&!diagnosticOnly&&maxDepth>=2&&Number.isFinite(remainingMs)){
  const sale=candidates.flatMap(candidate=>{
   if(candidate.action.kind!=='sell'||candidate.terminal||candidate.modelBoundary||!initiallyLegal(candidate.action))return [];
   const source=root.board.find(e=>e.id===candidate.removeBoard),
    body=source&&_reqBoardValue().observedBodyValue(source,bodyContext);
   return Number.isFinite(body)?[{candidate,body}]:[];
  }).sort((a,b)=>a.body-b.body)[0];
  if(sale){
   const fits=recipe=>recipe.length+1<=maxDepth
    &&recipe.reduce((ms,c)=>ms+c.durationMs,sale.candidate.durationMs)<=maxActionMs;
   const heldPool=rankCurrentDeployments().length?rankCurrentDeployments():candidates.filter(play=>
    play.action.kind==='play'&&play.addBoard&&play.removeBoard==null&&!play.terminal
    &&!play.modelBoundary&&!play.action.magneticExpected&&!play.action.magneticOnly
    &&root.hand.some(e=>e.id===(play.handEntity??play.action.entityId)&&e.cardId===play.addBoard.cardId));
   const source=root.board.find(e=>e.id===sale.candidate.removeBoard);
   const isScamUpgrade=play=>Boolean((play.addBoard?.tags?.VENOMOUS||play.addBoard?.tags?.POISONOUS)
    &&!(source?.tags?.VENOMOUS||source?.tags?.POISONOUS||source?.tags?.DIVINE_SHIELD));
   const held=heldPool.find(play=>fits([play])
    &&(_reqBoardValue().observedBodyValue(play.addBoard,bodyContext)>sale.body||isScamUpgrade(play)));
   const isTierTransition=stock=>(Number(source?.tags?.TECH_LEVEL)||1)<=2
    &&((Number(source?.tags?.ATK)||0)+(Number(source?.tags?.HEALTH)||0))<45
    &&(Number(stock?.tags?.TECH_LEVEL)||1)>=4;
   const offer=refillOpenings.find(({order,stock,body})=>(body>sale.body||isTierTransition(stock))&&fits(order));
   if(held)currentReplacement=[sale.candidate,held];
   else if(offer){
    const [buy,play]=offer.order;
    currentReplacement=[buy,sale.candidate,play];
   }else if(maxDepth>=3&&sale.candidate.gainGold>0&&root.hand.length<(snapshot.handMax||10)){
    // A current quote can become usable after this specific sale. Do not
    // count other potential income or treat the deferred quote as legal input.
    const gold=require('./tempo-plan').goldAfterSale(root.gold-sale.candidate.cost,sale.candidate.gainGold,
      root.goldCap,root.mode==='solo'?root.clientBuild:null);
    const funded={...root,gold};
    const afterSale=quotedRefillOpenings(candidates.filter(buy=>buy.action.kind==='buy'&&buy.addHand
     &&buy.cost>root.gold&&affordable(funded,buy))).find(({order,body})=>body>sale.body&&fits(order));
    if(afterSale)currentReplacement=[sale.candidate,...afterSale.order];
   }
  }
 }
 const vacantRefillOpenings=fullBoard?[]:refillOpenings.slice(0,currentDeployments.length?1:Infinity).map(row=>row.order);
 let productionRefillOpening=null,productionDeployment=null;
 if(engineLifecycle&&!diagnosticOnly&&!inherited&&!fixedSequence&&endCycle?.status==='modeled'
   &&Number.isFinite(remainingMs)&&maxDepth>=2&&cards&&root.board.length>=(snapshot.boardMax||7)-1){
  const {supportsEndTurnSource}=require('./end-turn-cycle'),{endTurnOpportunities}=require('./end-turn-strategy'),
   saleResource=require('./gem-sale-resource'),cardFor=id=>cards.getCard(id,false);
  const producesAtEnd=source=>{
   if(!supportsEndTurnSource(source))return false;
   const body={...source,tags:{...source.tags,CONTROLLER:root.playerId,ZONE:'PLAY',ZONE_POSITION:root.board.length+1}};
   return endTurnOpportunities([body],{...root,hand:root.hand.filter(e=>e.id!==body.id),cardFor,cards,projectedOrder:true}).generatedCards>0;
  };
  if(!fullBoard)productionDeployment=rankCurrentDeployments().find(c=>!c.terminal&&!c.modelBoundary&&producesAtEnd(c.addBoard));
  const refill=refillOpenings.find(({order:[buy]})=>producesAtEnd(buy.addHand))?.order;
  if(refill){
   const sales=new Map(candidates.filter(c=>c.action.kind==='sell').map(c=>[c.action.entityId,c]));
   const maker=fullBoard?root.board.find(e=>{
    const sale=sales.get(e.id);
    return sale&&initiallyLegal(sale.action)&&(sale.action.knownSaleResourceExpected?.generatedCardType==='MINION'
     &&sale.action.knownSaleResourceExpected.arrivals>0||saleResource.observedSaleToken(e,root.playerId));
   }):null;
   const held=!fullBoard&&rankCurrentDeployments().find(c=>!c.terminal&&!c.modelBoundary&&sales.has(c.handEntity)
    &&(c.saleFollowUp?.model==='known-sale-resource'&&saleResource.IDS.has(c.action.cardId)
     ||saleResource.observedSaleToken(c.addBoard,root.playerId)));
   const recycler=maker?[sales.get(maker.id)]:held?[held,sales.get(held.handEntity)]:[];
   const fits=steps=>steps.length<=maxDepth&&steps.reduce((ms,c)=>ms+c.durationMs,0)<=maxActionMs;
   const recycleOrder=[...recycler,...refill];
   const order=(!fullBoard||maker)&&fits(recycleOrder)?recycleOrder:!fullBoard&&fits(refill)?refill:null;
   if(order){
    const withOwnedUse=fullBoard&&ownedUse?.action.kind==='play'&&!ownedUse.addBoard
     ?[...order,ownedUse]:null;
    productionRefillOpening={order:withOwnedUse&&fits(withOwnedUse)?withOwnedUse:order,
     valueFrom:order.length,purchase:refill[0]};
   }
  }
 }
 // Give an observed three-step replacement the same early comparison as an
 // open-slot purchase. The ordinary frontier still compares the other sales.
 const replacement=cards?.getCard&&fullBoard&&maxDepth>=3&&Number.isFinite(remainingMs)&&refillOpenings.find(({stock})=>
  stock&&['UNDEAD_PLAYER_BONUS_UNOBSERVED','UNDEAD_PLAYER_HEALTH_BONUS_UNOBSERVED'].includes(
   undead.layerFor(stock,root,id=>cards.getCard(id,false)).reason));
 const replacementSale=replacement&&candidates.flatMap(candidate=>{
  if(candidate.action.kind!=='sell'||!initiallyLegal(candidate.action))return [];
  const sold=root.board.find(e=>e.id===candidate.removeBoard),body=sold&&_reqBoardValue().observedBodyValue(sold,bodyContext);
  return Number.isFinite(body)&&body<replacement.body?[{candidate,body}]:[];
 }).sort((a,b)=>a.body-b.body)[0]?.candidate;
 let rootUpgradeBranch=null,fundedUpgradeBranch=null,fundedShopBranch=null,openingSuccessor=null,openingBranch=null,immediateBranch=null,directDeploymentBranch=null,goldenRefillBranch=null,jointGoldenRefillBranch=null;
 const fundingPrefixes=new Map();
 const heldResourceBranches=[];
 const validOpening=order=>order.length>0&&order.length<=maxDepth
  &&order.every(c=>candidates.includes(c))&&(root.steps.length>0||initiallyLegal(order[0].action))
  &&(!order.some(c=>c.action.kind==='sell')||Number.isFinite(remainingMs)
    ||order.length===2&&order[0].action.kind==='sell'&&hasOwnedRefillCandidate(snapshot,[order[1]],cards));
 const openings=(orderedOpening?[orderedOpening]:
  orderedOpenings?.({snapshot,candidates,legal,remainingMs,maxDepth,cards,diagnosticOnly})??[])[Symbol.iterator]();
 function immediateSpellOrder(order){
  const cast=order.at(-1),purchase=order.at(-2);
  if(cast.action.kind!=='play')return null;
  if(initiallyLegal(cast.action))return [cast];
  if(purchase?.action.kind==='buy'&&purchase.action.entityId===cast.action.entityId
   &&initiallyLegal(purchase.action)&&affordable(root,purchase))return [purchase,cast];
  return null;
 }
 function* priceOpening(order,{start=root,valueFrom=1}={}){
  let parent=start;
  for(const [index,candidate] of order.entries()){
   if(parent.terminal)break;
   let tried=visited.get(parent);if(!tried){tried=new Set();visited.set(parent,tried);}
   tried.add(candidate);openingSuccessor=null;
   yield {node:parent,candidate,openingStep:true,deferOpeningValue:index+1<valueFrom};
   if(!openingSuccessor)break;
   parent=openingSuccessor;
  }
  return parent.steps.length===start.steps.length+order.length&&endings.includes(parent)&&closed(parent)?parent:null;
 }
 function shieldBeforeDragonBreath(node){
  if(node.steps.length+2>maxDepth)return null;
  const cast=candidates.find(c=>c.action.kind==='play'&&c.action.cardId==='BG36_246'&&c.currentPrimaryOrderHint?.area==='board'
   &&node.hand.some(e=>e.id===c.handEntity&&e.cardId===c.action.cardId));
  if(!cast)return null;
  const shields=candidates.flatMap(c=>{
   const a=c.action;
   if(a.kind!=='heroPower'||a.cardId!=='TB_BaconShop_HP_010'||node.flags?.heroStatsUsed?.[a.entityId]
    ||c.cost+cast.cost>node.gold||node.durationMs+c.durationMs+cast.durationMs>maxActionMs
    ||node===root&&!initiallyLegal(a))return [];
   const target=node.board.find(e=>e.id===a.target);
   if(!target||target.tags.DORMANT||target.tags.DIVINE_SHIELD)return [];
   return [{candidate:c,priority:_reqBoardValue().observedBodyValue(target,{cards,playerId:node.playerId})??0}];
  }).sort((a,b)=>b.priority-a.priority);
  return shields.length?[shields[0].candidate,cast]:null;
 }
 function* priceShieldBeforeDragonBreath(start){
  const order=shieldBeforeDragonBreath(start);
  if(!order)return;
  const payoff=yield* priceOpening(order,{start,valueFrom:2});
  if(!payoff||payoff.steps.length>=maxDepth)return;
  // Compare the paid setup through the same remaining held cast as an
  // immediate Breath line. A shorter prefix alone can lose on total stats.
  for(const c of continuationCandidates(payoff))if(c.action.kind==='play'&&!c.addBoard&&c.cost===0
   &&payoff.hand.some(e=>e.id===c.handEntity)&&payoff.durationMs+c.durationMs<=maxActionMs){
   yield* priceOpening([c],{start:payoff});break;
  }
 }
 function* searchWork(nodes){
  const frames=[];
  // Compare one executable opening per action family before extending a
  // sale/reinvestment chain. Every opening uses the normal transition.
  if(oneLinePerInput && nodes.includes(root) && !inherited){
   const families=new Set();
   if(orderedOpening){
    const {value:order}=openings.next();
    if(order&&validOpening(order)){
     const rebound=yield* priceOpening(order);
     if(rebound)families.add(order[0].action.kind);
    }
   }
   if(currentReplacement){
    const replacement=yield* priceOpening(currentReplacement,{valueFrom:currentReplacement.length});
    if(replacement)families.add(currentReplacement[0].action.kind);
   }
   for(const candidate of orderedCandidates){
    const {action}=candidate;
    if(families.has(action.kind)||visited.get(root)?.has(candidate)||candidate.forecastOnly||action.forecastOnly
      ||!initiallyLegal(action)||!resourcesAvailable(root,candidate))continue;
    families.add(action.kind);
    yield* priceOpening([candidate]);
   }
  }
  const queueUrgent=()=>{
   while(urgent.length){const {node:child,continuation}=urgent.pop();
    frames.push({node:child,continuation,rows:continuation?continuationCandidates(child):closureCandidates(child)});}
  };
  // When a slot is open, value a known held deployment before an
  // observation-boundary play can spend the window enumerating its rewards.
  // Order work by observed bodies; the ordinary transitions still price
  // every deployment and retain each completed prefix if time runs out.
  const vacantSlots=(snapshot.boardMax||7)-root.board.length;
  if(!inherited&&!diagnosticOnly&&vacantSlots>0&&nodes.includes(root)){
   const timeKnown=Number.isFinite(remainingMs);
   if(goldenRefill&&!timeKnown)goldenRefillBranch=yield* priceOpening([goldenRefill]);
   const refill=rankCurrentDeployments().filter(c=>!c.terminal&&!c.modelBoundary)
    .slice(0,Math.min(vacantSlots,maxDepth));
   const deployed=refill.length?yield* priceOpening(refill):null;
   // An earned golden competes for the same slot before extending the
   // ordinary refill. Its actual discovery still ends this prediction.
   if(goldenRefill&&timeKnown)goldenRefillBranch=yield* priceOpening([goldenRefill]);
   // Compare a free held payoff followed by the earned refill before spending
   // on another body. The refill still ends at the unknown reward.
   if(goldenRefillBranch&&ownedUse?.action.kind==='play'&&ownedUse.cost===0&&!ownedUse.addBoard&&maxDepth>=2
    &&ownedUse.durationMs+goldenRefill.durationMs<=maxActionMs){
    yield* priceOpening([ownedUse,goldenRefill]);
   }
   // With more than one vacancy, a known deployment and the owned golden
   // can both contribute before the golden's as-yet unseen reward.
   if(goldenRefill&&timeKnown&&deployed&&deployed.board.length<(snapshot.boardMax||7)
    &&deployed.steps.length<maxDepth&&deployed.durationMs+goldenRefill.durationMs<=maxActionMs)
    jointGoldenRefillBranch=yield* priceOpening([goldenRefill],{start:deployed});
   if(deployed){
    // Compare the filled board before cashing out a known held buff.
    // Keep each completed deployment eligible if the cast does not fit.
    let refillTypes=null;
    const directBuff=ownedUse?.action.kind==='play'&&ownedUse.cost===0&&!ownedUse.addBoard
     &&ownedUse.currentPrimaryOrderHint?.targetEntityId!=null?ownedUse:null;
    const heldCast=refill.length<maxDepth&&timeKnown?(candidates.find(c=>{
     if(c.action.kind!=='play'||c.cost!==0||!initiallyLegal(c.action))return false;
     if(closeHeldRefill&&c.currentPrimaryOrderHint?.area==='board'&&c.action.target==null)return true;
     if(c.currentPrimaryOrderHint?.area==='four-friendly'&&deployed.board.length>4)return true;
     const types=c.action.guideSpellExpected?.natureRecipients?.selectedRaces;
     if(!types?.length)return false;
     refillTypes??=refill.flatMap(c=>require('../data/current-effective-races')
      .read(c.addBoard,root,id=>cards?.getCard?.(id,false))?.races??[]);
     return refillTypes.some(type=>type==='ALL'||types.includes('ALL')||types.includes(type));
    })??directBuff):null;
    const castFits=heldCast&&deployed.durationMs+heldCast.durationMs<=maxActionMs;
    yield* priceShieldBeforeDragonBreath(deployed);
    const filled=(castFits?yield* priceOpening([heldCast],{start:deployed}):null)??deployed;
    if(filled&&Number.isFinite(remainingMs)&&filled.steps.length<maxDepth){
     const coin=require('./hand-known-spells').ownedCoinCandidates(candidates,snapshot.hand,legal)
      .find(c=>filled.durationMs+c.durationMs<=maxActionMs);
     // Keep a complete body-and-cash line before pricing a spell's random
     // recipients. Neither the held coin nor the refill claims shop results.
     const funded=coin?yield* priceOpening([coin],{start:filled}):null;
     if(funded&&ownedUse?.action.kind==='play'&&ownedUse!==coin&&ownedUse!==heldCast&&funded.steps.length<maxDepth
       &&funded.durationMs+ownedUse.durationMs<=maxActionMs)
      yield* priceOpening([ownedUse],{start:funded});
    }
   }
   if(productionDeployment&&!visited.get(root)?.has(productionDeployment))yield* priceOpening([productionDeployment]);
   // The owned body fills the slot before its reward needs new options.
   // Compare deployments that open a menu and those that issue a payout.
   if(engineLifecycle){
    const deployments=rankCurrentDeployments(),discovery=deployments.find(c=>c.action.battlecryDiscoveryExpected),
     payout=deployments.find(c=>c.action.battlecryReplayExpected?.arrivals>0||c.action.bountyPayoutExpected?.arrivals>0);
    for(const opening of [discovery,payout]){
     if(opening&&!visited.get(root)?.has(opening))heldResourceBranches.push(yield* priceOpening([opening]));
    }
   }
  }
  // Price the observed economic refill before extending ordinary buffs.
  // A temporary deployment and sale only compete through their closed board.
  if(productionRefillOpening&&nodes.includes(root)
    &&!visited.get(root)?.has(productionRefillOpening.purchase))
   yield* priceOpening(productionRefillOpening.order,{valueFrom:productionRefillOpening.valueFrom});
  // The previous refill is an incumbent. First compare current playable
  // held bodies for the open slot, including resources that just arrived.
  if(requiredBoardSize===root.board.length+1&&nodes.includes(root)){
   for(const candidate of rankCurrentDeployments()){
    if(visited.get(root)?.has(candidate))continue;
    yield* priceOpening([candidate]);
   }
  }
  // Compare spending after resolving an owned gold spell against spending now.
  // Rebind the paid payoff to the actual successor; its delayed gold stays banked.
  if(fundingForShop&&nodes.includes(root)&&!fundedShopBranch
   &&(deferredShopNeedsFunding||currentShopPayoffs(root).income)){
   const funded=fundingPrefixes.get(fundingForShop)
    ??(!visited.get(root)?.has(fundingForShop)?yield* priceOpening([fundingForShop]):null);
   // Compare both uses of the same gold from one completed funding prefix.
   // Price the shorter upgrade before continuing through buy + cast.
   if(funded&&!fundedUpgradeBranch&&fundedUpgradeOpening?.[0]===fundingForShop)
    fundedUpgradeBranch=yield* priceOpening(fundedUpgradeOpening.slice(1),{start:funded});
   const payoff=funded&&currentShopPayoffs(funded).income;
   if(payoff&&funded.durationMs+payoff.buy.durationMs+payoff.cast.durationMs<=maxActionMs)
    fundedShopBranch=yield* priceOpening([payoff.buy,payoff.cast],{start:funded,valueFrom:2});
  }
  if(engineLifecycle&&!diagnosticOnly&&!inherited&&nodes.includes(root)){
   // Complete the known acquisition and cast before replacement branches
   // consume the window. The actual arrivals still terminate the plan.
   const heldSupply=candidates.flatMap(c=>{
    const a=c.action;
    if(a.kind!=='play'||c.cost!==0||!initiallyLegal(a))return [];
    const acquisition=a.minionAcquisitionExpected;
    const value=a.knownSpellPayoutExpected?.mode==='hand-spell-resource'?productionPriority(c,root)
     :acquisition&&!acquisition.inputOnly?require('./anonymous-minion-value').quantity(acquisition.arrivals):0;
    return value>0?[{c,value}]:[];
   }).sort((a,b)=>b.value-a.value)[0]?.c;
   if(heldSupply&&!visited.get(root)?.has(heldSupply)){
    const branch=yield* priceOpening([heldSupply]);
    if(heldSupply.action.minionAcquisitionExpected)heldResourceBranches.push(branch);
   }
   // A current activation can turn gold into inventory. Its full price
   // competes now, while the actual minion must arrive before reinvestment.
   const minionActivation=candidates.find(c=>c.action.randomActivationExpected?.resourceKind==='generate-random-minion'
    &&c.action.randomActivationExpected.pendingCount>0&&initiallyLegal(c.action)&&affordable(root,c));
   if(minionActivation&&!visited.get(root)?.has(minionActivation))
    heldResourceBranches.push(yield* priceOpening([minionActivation]));
  }
  // Spending a currently scheduled coin can promote a retained self-cast
  // spell into the discard batch. Price that transition and the separate
  // known play in the same frontier; only the terminal valuation prices it.
  if(discardFundingOpening&&nodes.includes(root)&&!visited.get(root)?.has(discardFundingOpening[0]))
   yield* priceOpening(discardFundingOpening,{valueFrom:discardFundingOpening.length});
  // Stack known quality sources before spending the retained spell. Value
  // completed activation pairs too, so a later cast cannot erase that work.
  if(spellQualityOpening&&nodes.includes(root)&&!visited.get(root)?.has(spellQualityOpening[0]))
   yield* priceOpening(spellQualityOpening,{valueFrom:2});
  if(fullBoard&&!diagnosticOnly&&!inherited&&nodes.includes(root))yield* priceShieldBeforeDragonBreath(root);
  let ownedPrefix=null,preferredContinuation=null;
  if(ownedUse&&nodes.includes(root)&&!visited.get(root)?.has(ownedUse)){
   let tried=visited.get(root);if(!tried){tried=new Set();visited.set(root,tried);}
   tried.add(ownedUse);yield {node:root,candidate:ownedUse};
   ownedPrefix=urgent.find(({node,continuation})=>continuation&&parentOf(node)===root&&closed(node)&&node.score>0)?.node;
   // Direct casting and discarding the same spell are mutually exclusive.
   // Compare both current payoffs before extending the direct cast's line.
   if(ownedUse.action.kind==='play'){
    let alternative=null,priority=0;
    for(const c of candidates){
     if(c.action.kind!=='activate'||c.handEntity!==ownedUse.handEntity||tried.has(c)||!initiallyLegal(c.action))continue;
     const value=productionPriority(c,root);
     if(value>priority){priority=value;alternative=c;}
    }
    if(alternative){
     const discard=yield* priceOpening([alternative]);
     if(discard&&!discard.terminal&&ownedPrefix){
      let directValue=ownedPrefix,discardValue=discard;
      const changed=discard.flags?.tavernSpellQualityProjections;
      const payoff=changed&&maxDepth>=2&&candidates.find(c=>c.action.kind==='play'&&!c.addBoard&&c.cost===0
       &&initiallyLegal(c.action)&&changed[c.handEntity]&&ownedPrefix.hand.some(e=>e.id===c.handEntity)
       &&discard.hand.some(e=>e.id===c.handEntity)
       &&Math.max(ownedPrefix.durationMs,discard.durationMs)+c.durationMs<=maxActionMs);
      if(payoff){
       // Price the same real held spell after each alternative, rebinding
       // its parameters in the shared transition. Extended lines still
       // compete normally under the original deadline.
       const discardThenCast=yield* priceOpening([payoff],{start:discard});
       const directThenCast=yield* priceOpening([payoff],{start:ownedPrefix});
       if(discardThenCast&&directThenCast){discardValue=discardThenCast;directValue=directThenCast;}
      }
      if(better(discardValue,directValue))preferredContinuation=discardValue.terminal?discard:discardValue;
     }
    }
   }
  }
  // Price an observed shop spell through its use before an unrelated
  // replacement can spend the search window. A buy alone may displace an
  // automatic discard without delivering the spell's benefit.
  if(engineLifecycle&&!diagnosticOnly&&!inherited&&nodes.includes(root)&&maxDepth>=2){
   const {board,income,supply,shopConsumeBuffs}=currentShopPayoffs(root);
   for(const payoff of [board,income,supply]){
    if(!payoff||visited.get(root)?.has(payoff.buy)||payoff.buy.durationMs+payoff.cast.durationMs>maxActionMs)continue;
    pricedRootBuys.add(payoff.buy);
    yield* priceOpening([payoff.buy,payoff.cast],{valueFrom:2});
   }
   for(const group of shopConsumeBuffs||[]){
    const usableCasts=group.casts.filter(c=>group.buy.durationMs+c.durationMs<=maxActionMs);
    if(!usableCasts.length||visited.get(root)?.has(group.buy))continue;
    pricedRootBuys.add(group.buy);
    let tried=visited.get(root);if(!tried){tried=new Set();visited.set(root,tried);}
    tried.add(group.buy);openingSuccessor=null;
    yield {node:root,candidate:group.buy,openingStep:true,deferOpeningValue:true};
    const bought=openingSuccessor;
    if(bought&&!bought.terminal){
     for(const cast of usableCasts){
      if(visited.get(bought)?.has(cast))continue;
      yield* priceOpening([cast],{start:bought});
     }
    }
   }
  }
  // Make the funded level-up compete with the first known use of the gold.
  // The same transition checks every funding step and the actual tier quote.
  if(fundedUpgradeOpening&&!fundedUpgradeBranch&&nodes.includes(root)){
   const source=fundedUpgradeOpening[0],funded=fundingPrefixes.get(source);
   if(funded&&!visited.get(funded)?.has(fundedUpgradeOpening[1]))
    fundedUpgradeBranch=yield* priceOpening(fundedUpgradeOpening.slice(1),{start:funded});
   else if(!visited.get(root)?.has(source))fundedUpgradeBranch=yield* priceOpening(fundedUpgradeOpening);
  }
  // Price the already held reward before extending the known growth line.
  // Its actual offer and resulting deployment still require a fresh receipt.
  if(heldDiscovery&&nodes.includes(root)&&!visited.get(root)?.has(heldDiscovery))
   heldResourceBranches.push(yield* priceOpening([heldDiscovery]));
  if(magneticOpening&&nodes.includes(root)&&!visited.get(root)?.has(magneticOpening)){
   const attach=magneticShopPlays.filter(c=>c.handEntity===magneticOpening.addHand.id)
    .sort((a,b)=>b.utility-a.utility)[0];
   yield* priceOpening([magneticOpening,attach]);
  }
  if(replacementSale&&nodes.includes(root)&&!visited.get(root)?.has(replacementSale))
   yield* priceOpening([replacementSale,...replacement.order]);
  // Compare the known two-step refill on a full board. The sale never earns
  // a standalone result, and the new reward remains beyond the boundary.
  if(heldPayoutSale&&nodes.includes(root))
   heldResourceBranches.push(yield* priceOpening([heldPayoutSale,heldPayoutRefill],{valueFrom:2}));
  // Keep a directly affordable upgrade in the same comparison as immediate
  // owned uses. Do not rely on reaching a later sale or paid refresh.
  if(rootUpgradeCandidate&&nodes.includes(root)&&!visited.get(root)?.has(rootUpgradeCandidate))
   yield* priceOpening([rootUpgradeCandidate]);
  // Compare the first complete refill and its known held follow-up before
  // spending this window on other shop bodies. Retain the closed refill
  // even if the cast exceeds the same shared deadline or is worth less.
  if(nodes.includes(root)&&vacantRefillOpenings.length){
   const minStepMs=c=>c.minimumDurationMs??(c.durationForAction?0:c.durationMs||1200);
   let comparedTripleOpenings=false,rolling=null;
   for(const order of vacantRefillOpenings){
    if(rolling&&!rolling.terminal&&rolling.board.length<(snapshot.boardMax||7)
      &&rolling.steps.length+order.length<=maxDepth&&affordable(rolling,order[0])
      &&rolling.shop.some(e=>e.id===order[0].shopEntity)
      &&rolling.durationMs+order.reduce((ms,c)=>ms+minStepMs(c),0)<=maxActionMs){
     rolling=(yield* priceOpening(order,{start:rolling}))??rolling;
     continue;
    }
    if(visited.get(root)?.has(order[0]))continue;
    const refill=yield* priceOpening(order);
    rolling??=refill;
    if(refill&&!comparedTripleOpenings){
     comparedTripleOpenings=true;
     if(ownedUse?.action.kind==='play'&&!ownedUse.addBoard&&refill.steps.length<maxDepth
      &&refill.durationMs+minStepMs(ownedUse)<=maxActionMs)
      rolling=(yield* priceOpening([ownedUse],{start:refill}))??rolling;
     for(const triple of observedTriples)if(!visited.get(root).has(triple)){
      visited.get(root).add(triple);yield {node:root,candidate:triple};
     }
    }
   }
  }
  if(engineLifecycle&&nodes.includes(root)){
   // Close the setup and its casts before a deeper branch consumes the budget.
   const immediateBranches=new Map(ownedPrefix?[[ownedUse,ownedPrefix]]:[]);
   let row=openings.next();
   while(!row.done){
    const order=row.value;
    if(validOpening(order)){
     const immediate=immediateSpellOrder(order);
     const cast=immediate?.at(-1);
     if(cast&&immediate[0]!==order[0]&&!immediateBranches.has(cast))
      immediateBranches.set(cast,yield* priceOpening(immediate));
     const branch=yield* priceOpening(order);
     if(branch){
      if(!openingBranch||branch.score>openingBranch.score){openingBranch=branch;immediateBranch=immediateBranches.get(cast);}
      if(ownedUse?.action.kind==='play'&&!ownedUse.addBoard&&!order.some(c=>c.handEntity===ownedUse.handEntity)
       &&branch.steps.length<maxDepth&&branch.durationMs+ownedUse.durationMs<=maxActionMs)
       yield* priceOpening([ownedUse],{start:branch});
     }
    }
    row=openings.next();
   }
  }
  const continuation=preferredContinuation??ownedPrefix;
  if(continuation){
   // Compare one usable shop investment beside the completed owned input
   // before continuing the long owned line on this same shared deadline.
   if(!continuation.admissibleStates&&continuation.steps.length+2<=maxDepth){
    const {board,income,supply}=currentShopPayoffs(continuation);
    for(const payoff of [income,board,supply]){
     if(!payoff||visited.get(continuation)?.has(payoff.buy)
      ||continuation.durationMs+payoff.buy.durationMs+payoff.cast.durationMs>maxActionMs)continue;
     yield* priceOpening([payoff.buy,payoff.cast],{start:continuation,valueFrom:2});
    }
   }
   if(preferredContinuation){
    const position=urgent.findIndex(entry=>entry.node===preferredContinuation);
    if(position>0)urgent.unshift(urgent.splice(position,1)[0]);
   }
   queueUrgent();yield* advanceFrames();
  }
  if(directDeployment&&nodes.includes(root)&&!visited.get(root)?.has(directDeployment)){
   let tried=visited.get(root);if(!tried){tried=new Set();visited.set(root,tried);}
   tried.add(directDeployment);yield {node:root,candidate:directDeployment};
  }
  frames.push(...nodes.slice().reverse().map(node=>{
   if(inherited&&node===root){
    const needsClosure=node.pendingSale||node.pendingFollowUp||node.flags?.nextPurchaseStats||purchaseToDeploy(node)||deployedPrimary(node).length||gemShopPayoff(node),
     continuation=closed(node)&&!needsClosure;
    return {node,continuation,rows:(continuation?continuationCandidates(node):closureCandidates(node))[Symbol.iterator]()};
   }
   return {node,rows:(node.steps.length?followUps(node):firstCandidates)[Symbol.iterator]()};
  }));
  yield* advanceFrames();
  function* advanceFrames(){
  while(frames.length){
   const frame=frames.at(-1),node=frame.node;
   if(frame.continuation&&continued.has(node)){frames.pop();continue;}
   if(node.terminal||node.steps.length>=maxDepth){frames.pop();continue;}
   const row=frame.rows.next();if(row.done){frames.pop();continue;}
   let tried=visited.get(node);if(!tried){tried=new Set();visited.set(node,tried);}
   if((['buy','sell','refresh','techUp'].includes(row.value.action.kind)
     ||row.value.terminal&&row.value.action.terminalCastExpected)
     &&!(node===root&&pricedRootBuys.has(row.value))
     &&(node===root||!node.pendingSale&&!node.pendingFollowUp&&!node.flags?.nextPurchaseStats&&!purchaseToDeploy(node))){
    for(const candidate of currentInvestments)if(!visited.get(root).has(candidate)
      &&!(candidate===rootUpgradeCandidate&&row.value===rootUpgradeCandidate&&node!==root&&closed(node))){
     visited.get(root).add(candidate);yield {node:root,candidate};
    }
   }
   if(tried.has(row.value))continue;tried.add(row.value);
   yield {node,candidate:row.value};
   // A filled root can compare investments after a useful closed free action.
   // Keep an open-slot deployment's existing closure order intact.
   if(best.score>0&&(best.terminal||fullBoard&&best!==root&&closed(best)))
    for(const candidate of [...currentInvestments,...refillInvestments])if(!visited.get(root).has(candidate)){
    visited.get(root).add(candidate);yield {node:root,candidate};
   }
   queueUrgent();
  }
  }
 }
 const isBloodGem=require('../data/blood-gem-family').isGem;
 const nonCanonicalHeldSpell=(node,action)=>{
  if(action.kind!=='play'||action.forecastOnly||endDiscardIds.has(action.entityId)||endCastIds.has(action.entityId)||laterDiscardIds.has(action.entityId))return false;
  const self=(node.hand||[]).find(e=>e.id===action.entityId&&e.cardId===action.cardId);
  if(!self||self.generated||self.projectionOnly||(self.enchantments?.length??0)>0||self.tags?.ZONE!=='HAND')return false;
  const spellType=isBloodGem(action.cardId)||['SPELL','BATTLEGROUND_SPELL'].includes(self.tags?.CARDTYPE);
  if(!spellType)return false;
  const sourceKey=id=>JSON.stringify(node.flags?.gemQualityHandSources?.[id]??null),selfKey=sourceKey(self.id);
  const sameScriptSlots=(a,b)=>[1,2,3,4,5,6].every(n=>(a.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===(b.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null));
  return (node.hand||[]).some(other=>other.id<self.id&&other.cardId===self.cardId&&!other.generated&&!other.projectionOnly&&(other.enchantments?.length??0)===0
   &&!endDiscardIds.has(other.id)&&!endCastIds.has(other.id)&&!laterDiscardIds.has(other.id)
   &&other.tags?.CONTROLLER===self.tags?.CONTROLLER&&other.tags?.ZONE==='HAND'
   &&other.tags?.COST===self.tags?.COST&&sameScriptSlots(other,self)
   &&sourceKey(other.id)===selfKey&&candidates.some(c=>c.action.kind==='play'&&!c.action.forecastOnly
    &&c.action.entityId===other.id&&c.action.cardId===other.cardId&&(c.action.target??null)===(action.target??null)
    &&(!node.steps.length?initiallyLegal(c.action):true)));
 };
 const handPlayMap=new Map();
 for(const c of candidates){
  if(c.action?.kind!=='play'||!c.addBoard||c.action.magneticOnly||c.action.sacrificesFriendly)continue;
  const hid=c.handEntity??c.action.entityId;
  if(hid==null)continue;
  let info=handPlayMap.get(hid);
  if(!info){info={hasNonTerminal:false,hasTerminal:false};handPlayMap.set(hid,info);}
  if(c.terminal)info.hasTerminal=true;else info.hasNonTerminal=true;
 }
 try{
 for(let depth=0;depth<maxDepth;depth++){
  const next=[];
  for(const {node,candidate:rawCandidate,openingStep,deferOpeningValue} of searchWork(beam)){
    if(expanded>=maxExpansions){timedOut=true;searchStopReason='node-limit';break;}
    const unitStarted=now('turn-plan.expand');
    if(unitStarted+closureReserve>=deadline){timedOut=true;searchStopReason='time-budget';break;}
    let candidate=pricedPurchase(node,rawCandidate);
    if(!candidate)continue;
    if(node.replayQualityPrefix){
     if(!possibleQualityUses.includes(candidate)||!replay.ownedQualityUse(node,candidate,snapshot))continue;
     candidate=replay.bindQualityUse(node,candidate,cards);
     if(!candidate)continue;
    }
    const action=candidate.action,k=key(action);
    const floorDeployment=node.undeadPurchaseFloor
     &&(!node.pendingSale||!action.magneticExpected)&&undead.floorDeploymentCandidate(node.undeadPurchaseFloor,candidate);
    if(node.undeadPurchaseFloor&&!floorDeployment)continue;
    if(node.ownedRefillPrefix&&node.steps.length
      &&(action.kind!=='play'||!candidate.addBoard||!node.ownedRefillPrefix.ownedContinuationEntityIds.includes(action.entityId)
       ||!start.hand.some(e=>e.id===action.entityId&&e.cardId===candidate.addBoard.cardId)))continue;
    if(node.used.has(k)&&!candidate.repeatableForState?.(node))continue;
    if(!node.steps.length&&(candidate.forecastOnly||action.forecastOnly||!initiallyLegal(action)))continue;
    if(nonCanonicalHeldSpell(node,action))continue;
    if(!resourcesAvailable(node,candidate))continue;
    // Do not bind and simulate a continuation whose known minimum input time
    // already exceeds this same plan's existing action-time allowance.
    const singleRootPlayUnderUnknownClock=!Number.isFinite(remainingMs)&&!diagnosticOnly
      &&node.steps.length===0&&action.kind==='play'&&!action.sacrificesFriendly;
    const minimumDurationMs=candidate.minimumDurationMs??(candidate.durationForAction?null:candidate.durationMs||1200);
    if(Number.isFinite(minimumDurationMs)&&node.durationMs+minimumDurationMs>maxActionMs
      &&!(singleRootPlayUnderUnknownClock&&minimumDurationMs<=15000)){reject(action,'time-budget',node);continue;}
    forecastWork={node,action};
    if(node.pendingFollowUp && !matchesFollowUp(node.pendingFollowUp,candidate))continue;
    const unknownClock=!Number.isFinite(remainingMs)&&!diagnosticOnly,
      ownedRefillSecond=unknownClock&&node.steps.length===1&&node.steps[0].kind==='sell'
        &&hasOwnedRefillCandidate(snapshot,[candidate],cards);
    if(unknownClock&&node.steps[0]?.kind==='sell'&&!ownedRefillSecond)continue;
    if(node.pendingSale && candidate.saleFollowUp && candidate.saleFollowUp.optional!==true && unknownClock&&!ownedRefillSecond)continue;
    // A sale behind an earlier purchase is not executable when the recruit
    // clock is unknown: the sale guard requires observed time on replan.
    // Diagnostics may inspect the complete chain without granting input.
    if(action.kind==='sell'&&unknownClock&&(node.steps.length||!unknownRefillSearch))continue;
    const isOrdinarySell=action.kind==='sell'&&!(candidate.gainGold>1)
      &&!action.ballerSaleExpected&&!action.derylHatSaleExpected&&!action.wanderingSaleExpected
      &&!action.knownGemSaleExpected&&!action.knownSaleResourceExpected&&!action.randomMinionSaleExpected
      &&!action.spellSaleExpected&&!candidate.saleFollowUp;
    if(isOrdinarySell&&node.steps.some(s=>s.kind==='sell')){
     const lastStep=node.steps[node.steps.length-1];
     const lastOrdinarySell=lastStep?.kind==='sell'
       &&!lastStep.ballerSaleExpected&&!lastStep.derylHatSaleExpected&&!lastStep.wanderingSaleExpected
       &&!lastStep.knownGemSaleExpected&&!lastStep.knownSaleResourceExpected&&!lastStep.randomMinionSaleExpected
       &&!lastStep.spellSaleExpected&&!lastStep.questSaleGrowthExpected&&!lastStep.bountyShopSaleExpected
       &&!lastStep.sharkSaleExpected&&!(lastStep.gainGold>1)
       &&!candidates.some(c=>c.action?.kind==='sell'&&c.action.entityId===lastStep.entityId&&(c.gainGold>1||c.saleFollowUp));
     if(lastOrdinarySell&&Number.isSafeInteger(action.entityId)&&Number.isSafeInteger(lastStep.entityId)
       &&action.entityId<lastStep.entityId
       &&beam.some(p=>p.steps.length===node.steps.length
        &&p.steps.slice(0,-1).every((s,idx)=>s.kind===node.steps[idx].kind&&s.entityId===node.steps[idx].entityId)
        &&p.steps.at(-1)?.kind==='sell'&&p.steps.at(-1).entityId===action.entityId))continue;
     const targetBoard=trackRefill?(openingStep&&requiredBoardSize==null&&node.steps.at(-1)?.kind==='play'&&node.steps.at(-1).entityId===action.entityId
      ?start.board.length-(node.growthClosedSlots||0)-(node.mergedBoardSlots||0):refillBoardSize(node)):0;
     const afterGold=node.gold+(candidate.gainGold??1);
     const shopMinions=(node.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION');
     const defaultBuy=Number.isFinite(snapshot.buyCost)&&snapshot.buyCost>=0?snapshot.buyCost:3;
     const bodyOfferCosts=[];
     for(const e of shopMinions){
      const q=pricedPurchase(node,{action:{kind:'buy',entityId:e.id,cardId:e.cardId},cost:Number.isFinite(e.tags?.COST)?e.tags.COST:defaultBuy});
      const c=q&&Number.isFinite(q.cost)&&q.cost>=0?q.cost:Infinity;
      if(Number.isFinite(c))bodyOfferCosts.push(c);
     }
     let hasMultiBodySpell=false;
     for(const e of (node.shop||[])){
      if(!['BATTLEGROUND_SPELL','SPELL'].includes(e.tags?.CARDTYPE)||e.cardId==='BG34_330')continue;
      const rawText=String(cards?.getCard?.(e.cardId,false)?.text||'').replace(/<[^>]*>/g,'');
      if(/会死亡|锁入你的手牌|在你的回合结束时/.test(rawText))continue;
      if(!/(?:发现|获取|召唤|偷取)[^。]*(?:随从|亡灵|野兽|机械|鱼人|恶魔|龙|海盗|元素|野猪人|纳迦)|召唤[^。]*复制/.test(rawText))continue;
      const q=pricedPurchase(node,{action:{kind:'buy',entityId:e.id,cardId:e.cardId},cost:Number.isFinite(e.tags?.COST)?e.tags.COST:Infinity});
      const c=q&&Number.isFinite(q.cost)&&q.cost>=0?q.cost:Infinity;
      if(!Number.isFinite(c)||c>afterGold)continue;
      if(/两张|两个|3个|三个|所有|各一张|填满/.test(rawText))hasMultiBodySpell=true;
      else bodyOfferCosts.push(c);
     }
     bodyOfferCosts.sort((a,b)=>a-b);
     let remGold=afterGold,maxShopBodies=0;
     for(const c of bodyOfferCosts){
      if(c>remGold)break;
      remGold-=c;maxShopBodies++;
     }
     maxShopBodies+=Math.floor(remGold/Math.max(1,defaultBuy));
     let nonTerminalHandBodies=0,terminalOnlyHandBodies=0;
     for(const e of (node.hand||[])){
      if(e.tags?.CARDTYPE!=='MINION')continue;
      const info=handPlayMap.get(e.id);
      if(info&&!info.hasNonTerminal&&info.hasTerminal)terminalOnlyHandBodies++;
      else nonTerminalHandBodies++;
     }
     const handBodySlots=nonTerminalHandBodies+Math.min(1,terminalOnlyHandBodies);
     const hasHandResourceSpell=(node.hand||[]).some(e=>{
      if(e.tags?.CARDTYPE==='MINION')return false;
      if(e.cardId==='BG34_330')return false;
      const rawText=String(cards?.getCard?.(e.cardId,false)?.text||'').replace(/<[^>]*>/g,'').trim();
      if(!rawText)return true;
      if(/会死亡|锁入你的手牌|在你的回合结束时/.test(rawText))return false;
      const text=rawText.replace(/下回合[^。]*/g,'').replace(/铸币上限/g,'').replace(/免费[^。]*刷新/g,'');
      return /召唤|获取|发现|偷取|复制|铸币|升级|三连|金色|置入你的手牌/.test(text);
     });
     const isRefillText=cardId=>{
      const rawText=String(cards?.getCard?.(cardId,false)?.text||'').replace(/<[^>]*>/g,'');
      if(/会死亡|锁入你的手牌|在你的回合结束时/.test(rawText))return false;
      const text=rawText.replace(/下回合[^。]*/g,'').replace(/铸币上限/g,'').replace(/免费[^。]*刷新/g,'');
      return /召唤|获取|发现|偷取|复制|铸币|置入你的手牌|变形成为/.test(text);
     };
     const hasRefillBoardEngine=(node.board||[]).some(e=>e.id!==action.entityId&&e.tags?.INTERACTABLE_OBJECT===1
       &&e.tags?.EXHAUSTED!==1&&(e.tags?.INTERACTABLE_OBJECT_COST??99)<=afterGold&&isRefillText(e.cardId))
      ||(node.heroPowers||[]).some(p=>p.tags?.EXHAUSTED!==1&&(p.tags?.COST??99)<=afterGold
       &&!node.steps.some(s=>s.kind==='heroPower'&&s.entityId===p.id)&&isRefillText(p.cardId));
     if(targetBoard>0&&!hasHandResourceSpell&&!hasRefillBoardEngine&&!hasMultiBodySpell
      &&node.board.length-1+handBodySlots+maxShopBodies<targetBoard)continue;
    }
    // Ordinary resolved fields already determine this input's occupancy.
    // Delegated effects may rewrite the prefix and must resolve in T first.
    if(strict&&Number.isInteger(node.boardMax)&&Number.isInteger(node.handMax)){
     const rewritesPrefix=candidate.candidateForState
       ||action.spellSaleExpected&&!candidate.spellSaleDelegated
       ||candidate.recruitDeathSpellNative&&!candidate.recruitDeathSpellApplied
       ||candidate.heroDestroyNative&&!candidate._heroDestroyNativeApplied
       ||action.kind==='play'&&!candidate.tombDeathBound
         &&require('./tomb-turning').binding(node,action.entityId);
     if(!rewritesPrefix&&!physicalPrefixFits(node,candidate)){
      reject(action,'CAPACITY_PREFIX',node);continue;
     }
    }
    if(unitStarted+(candidateUnitMs.get(rawCandidate)??0)+closureReserve>=deadline){
     deferredForTime=true;continue;
    }
    const bindings=new WeakMap();
    const bindingFor=parent=>{
     if(bindings.has(parent))return bindings.get(parent);
    let boundAction=candidate.actionForState?candidate.actionForState(parent,{forecastBudget:{now,deadline:deadline-closureReserve}}):action;
    const raw=boundAction;
    if(boundAction){
    if(candidate.positionForState)boundAction={...boundAction,position:candidate.positionForState(parent)};
    boundAction=_reqPlanCommitment().bindRecruitActionReceipts(parent,candidate,boundAction,{
      cards,spendTrinket:yearSpendTrinketModel,playedCardGrowth:yearPlayedCardGrowthModel,
      battlecryHistory:yearBattlecryHistoryModel,
    });
    }
    // Raw and typed actions belong to this expansion of one actual parent.
    const binding={raw,typed:boundAction};bindings.set(parent,binding);return binding;
    };
    const bindFor=parent=>bindingFor(parent).typed;
    let boundAction=node.admissibleStates?null:bindFor(node);
    if(!node.admissibleStates&&!boundAction)continue;
    if(boundAction)forecastWork.action=boundAction;
    const transitionOptions={strict,boardMax:snapshot.boardMax||7,handMax:snapshot.handMax||10,cards,forecastBudget:{now,deadline:deadline-closureReserve},sharedLiveCache,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel};
    const transitionCandidate=candidate.positionForState?{...candidate,action:boundAction??action,actionForState:bindFor}
     :candidate.actionForState?{...candidate,actionForState:parent=>bindingFor(parent).raw}:candidate;
    const elapsedAfter=(parent,action)=>{
     const baseMs=candidate.durationForAction?candidate.durationForAction(action):(candidate.durationMs||1200);
     return node.durationMs+require('./bounty-repeat').actionDurationMs(parent,action,baseMs,cards);
    };
    const valuedState=(draft,forecastElapsedMs)=>({
     ...(strict?makeSearchState(draft,{copyValues:false}):projectPlayerObservations(draft)),
     gold:draft.gold,board:draft.board,hand:draft.hand,shop:draft.shop,deity:draft.deity,flags:draft.flags,forecastElapsedMs});
    const floorComparison=node=>{
     if(!floorDeployment||!undead.nativePurchaseFloorOnly(node.flags?.goldSpendObservationRequired,action.cardId))return node;
     // This detached endpoint compares the purchased body's observed stats.
     // The live next action always rebinds after the real purchase.
     const flags={...node.flags};
     delete flags.goldSpendObservationRequired;
     return {...node,flags};
    };
    const fixedSequencePrefix=fixedSequence&&node.steps.length+1<completeSequenceDepth;
    const advanced=require('./bounded-transition').advance(node,transitionCandidate,transitionOptions,
      {resolveAction:bindFor,initialAction:boundAction,apply:(parent,c,options)=>initialNativeBranch&&!parent.steps.length
        &&c.action.kind===initialNativeBranch.action.kind&&c.action.entityId===initialNativeBranch.action.entityId
        &&c.action.cardId===initialNativeBranch.action.cardId
        ?structuredClone(initialNativeBranch.transition):applyCandidateTransition(floorComparison(parent),c,options),
       // Each admissible outcome consumes this action's time. Its worst outcome
       // and the selected transition below then reuse the same semantic valuation.
       // An intermediate fixed-sequence branch has no executable ending.
       // Keep every outcome for the same closure and price that endpoint.
       deferValuation:fixedSequencePrefix,
       evaluate:(draft,parent,action)=>evaluateOnce(valuedState(draft,elapsedAfter(parent,action))),
       valueOf:result=>foundation.valueLedger==='on'?result?.foundationValuation?.total:valueOf(result),
       tempoOf:result=>componentDelta(result,baseline)?.tempo,riskOf:result=>componentDelta(result,baseline)?.risk,
       immediateOf:result=>{const d=componentDelta(result,baseline);return d?d.tempo+d.nextEndTurn:NaN;},
       statOf:state=>boardStats(state.board)-boardStats(start.board),now,deadline:deadline-closureReserve});
    const transition=advanced.transition;
    boundAction=advanced.sourceAction??boundAction??action;
    if(transition.demonBaitCastExpected)boundAction={...boundAction,demonBaitCastExpected:transition.demonBaitCastExpected};
    if(Object.hasOwn(transition,'upgradeDiscountExpected'))boundAction={...boundAction,upgradeDiscountExpected:transition.upgradeDiscountExpected??undefined};
    if(transition.reasons?.includes('admissible-time-budget')){
     timedOut=true;searchStopReason='time-budget-admissible';
     forecastInterruption={stage:'admissible-transition-or-evaluation',searchDepth:node.steps.length,
      action:Object.fromEntries(['kind','entityId','cardId','target','subOptionCardId']
       .filter(k=>boundAction[k]!=null).map(k=>[k,boundAction[k]])),
      scope:'unfinished-forecast; completed-incumbent-retained'};
     break;
    }
    if(transition.playedDragonGrowthExpected)boundAction={...boundAction,playedDragonGrowthExpected:transition.playedDragonGrowthExpected};
    if(transition.playedCardStatsExpected)boundAction={...boundAction,playedCardStatsExpected:transition.playedCardStatsExpected};
    if(transition.statQuestExpected)boundAction={...boundAction,statQuestExpected:transition.statQuestExpected};
    if(transition.spendTrinketExpected)boundAction={...boundAction,spendTrinketExpected:transition.spendTrinketExpected};
    if(transition.summonTrinketExpected)boundAction={...boundAction,summonTrinketExpected:transition.summonTrinketExpected};
    if(transition.activationNativeStatsExpected)boundAction={...boundAction,activationNativeStatsExpected:transition.activationNativeStatsExpected};
    if(transition.derylHatSaleExpected)boundAction={...boundAction,derylHatSaleExpected:transition.derylHatSaleExpected};
    if(transition.questSaleGrowthExpected)boundAction={...boundAction,questSaleGrowthExpected:transition.questSaleGrowthExpected};
    if(transition.questPurchaseGrowthExpected)boundAction={...boundAction,questPurchaseGrowthExpected:transition.questPurchaseGrowthExpected};
    if(transition.cheapPurchaseGrowthExpected)boundAction={...boundAction,cheapPurchaseGrowthExpected:transition.cheapPurchaseGrowthExpected};
    if(transition.sharkSaleExpected)boundAction={...boundAction,sharkSaleExpected:transition.sharkSaleExpected};
    if(transition.heroShopPurchaseExpected)boundAction={...boundAction,heroShopPurchaseExpected:transition.heroShopPurchaseExpected};
    if(transition.battlecryCallbacksExpected){
      const expected=transition.battlecryCallbacksExpected,
        growth=require('./battlecry-callback-receipt').growthRecipients(expected);
      boundAction={...boundAction,battlecryCallbacksExpected:expected,
        ...(growth.length?{growthRouteIds:[...new Set([...(boundAction.growthRouteIds||[]),'observed-battlecry-callback-growth'])]}:{})};
    }
    if(transition.spendBountyExpected)boundAction={...boundAction,spendBountyExpected:{...transition.spendBountyExpected,
      action:require('./spend-bounty').actionIdentity(boundAction)}};
      if(transition.spendChestExpected)boundAction={...boundAction,spendChestExpected:{...transition.spendChestExpected,
        action:require('./spend-bounty').actionIdentity(boundAction)}};
    if(transition.battleScarsExpected)boundAction={...boundAction,battleScarsExpected:transition.battleScarsExpected};
    if(transition.spellSaleSideExpected)boundAction={...boundAction,spellSaleSideExpected:transition.spellSaleSideExpected};
    if(transition.resourceGrowthExpected)boundAction={...boundAction,resourceGrowthExpected:transition.resourceGrowthExpected,
      growthRouteIds:[...new Set([...(boundAction.growthRouteIds||[]),'observed-resource-growth'])]};
    if(transition.consumeOutcomeReceipts)boundAction={...boundAction,consumeOutcomeReceipts:transition.consumeOutcomeReceipts};
    if(transition.tavernStealOutcomeReceipts)boundAction={...boundAction,tavernStealOutcomeReceipts:transition.tavernStealOutcomeReceipts};
    if(!['known','observation_boundary'].includes(transition.status)){reject(boundAction,(transition.reasons||[])[0]||transition.status,node);continue;}
    if(floorDeployment&&transition.status!=='known')continue;
    const boundedRefillPrefix=!node.steps.length&&initialNativeBranch?.ownedRefillPrefix
      &&require('./observed-refill').matchesOwnedSpellPrefix(initialNativeBranch.ownedRefillPrefix,boundAction,initialNativeBranch.transition);
    // This internal comparison can deploy only retained observed hand bodies.
    // The original T and executable first-action policy keep their observation boundary.
    const salePurchase=node.steps.length===1&&node.steps[0].kind==='sell'&&node.pendingSale
     &&node.prefixChecks?.[0]?.known===true&&node.board.length===root.board.length-1;
    const knownOpenPrefix=(!node.steps.length||node.prefixChecks?.length===node.steps.length&&node.prefixChecks.every(p=>p?.known===true)&&!node.pendingSale)
     &&(node.board.length<(snapshot.boardMax||7)||magneticPurchaseIds.has(boundAction.entityId));
    const undeadPurchaseFloor=(salePurchase||knownOpenPrefix)&&transition.undeadPurchaseFloor
     &&(transition.reasons?.length===1&&['UNDEAD_PLAYER_BONUS_UNOBSERVED','UNDEAD_PLAYER_HEALTH_BONUS_UNOBSERVED'].includes(transition.reasons[0])
      ||undead.nativePurchaseFloorOnly(transition.reasons,boundAction.cardId))
     &&!(advanced.states?.length>1)&&purchasePlayIds.has(boundAction.entityId)?transition.undeadPurchaseFloor:null;
    const boundedPurchasePrefix=boundAction.kind==='buy'&&purchasePlayIds.has(boundAction.entityId)
      &&(undeadPurchaseFloor||require('./purchase-trinket-resources').purchasedBodyPrefix(transition.nextState,cards));
    const boundedQualityPrefix=!node.steps.length&&transition.status==='observation_boundary'
     &&transition.reasons?.length===1&&transition.reasons[0]===replay.BOUNDARY
     &&boundAction.deathrattleReplayExpected?.spellQuality?.amount>0&&possibleQualityUses.some(c=>
      replay.ownedQualityUse(transition.nextState,c,snapshot));
    const terminal=!!floorDeployment||!!node.replayQualityPrefix||transition.status==='observation_boundary'
     &&!boundedRefillPrefix&&!boundedPurchasePrefix&&!boundedQualityPrefix;
    if(advanced.sourceNode&&advanced.sourceNode!==node&&action.kind==='buy')candidate=pricedPurchase(advanced.sourceNode,rawCandidate);
    const draft=transition.nextState,{board,hand}=draft;
    if(transition.findThirdProjection)boundAction={...boundAction,
      findThirdMergeProjection:structuredClone(draft.flags.tripleRewardProjection.expected)};
    const durationMs=elapsedAfter(advanced.sourceNode??node,boundAction);
    const singleBoundRootPlayUnderUnknownClock=!Number.isFinite(remainingMs)&&!diagnosticOnly
      &&node.steps.length===0&&boundAction.kind==='play'&&!boundAction.sacrificesFriendly;
    if(durationMs>maxActionMs&&!(singleBoundRootPlayUnderUnknownClock&&durationMs<=15000)){reject(boundAction,'time-budget',node);continue;}
    // applyCandidateTransition already isolated a strict successor. Keep its
    // owned values for evaluation; no subsequent branch mutates this node.
    const state=valuedState(draft,durationMs);
    // DIRECTOR-D11: route opportunity is the single state potential Φ. It is
    // evaluated on the ACTUAL parent node and the child state produced by
    // applyCandidateTransition, so plays, consumption, summons and transforms
    // are priced by the same function — not guessed from buy/sell ids. Per-step
    // deltas telescope to Φ(end)-Φ(start): sell -> buy-back is exactly zero.
    const stateUtility=typeof candidate.utilityForState==='function'?candidate.utilityForState(node):candidate.utility;
    let candidateUtility=transition.findThirdProjection?0:Number.isFinite(stateUtility)?stateUtility:0;
    let routeDelta=0;
    if(scoreGuideOpportunity&&typeof candidate.routePotentialAt==='function'){
      const fn=candidate.routePotentialAt;
      let fnId=phiFnIds.get(fn);
      if(!fnId){fnId=phiFnSeq++;phiFnIds.set(fn,fnId);}
      const pickkeys=['round','tier','playerId','gold','growthGoldBudget','activationCost','boardMax',
        'remainingUses','boardMean','retentionProven','opponentThreat','boardSize'];
      const listKey=v=>Array.isArray(v)?v.map(phiEntityKey).join(';'):String(v??null);
      const phi=ctx=>{
        // Key the COMPLETE dependency of Φ, derived from what the potential
        // actually reads (not a narrow field-of-the-day whitelist):
        //  · sameRoleQuality -> growth-rate.growthScore reads round,
        //    retentionProven, growthGoldBudget/gold, activationCost,
        //    remainingUses, liveEntity, boardMean, and entity tags
        //    INTERACTABLE_OBJECT_COST / EXHAUSTED;
        //  · role/zone/activity/amplifier strength read every owned entity and
        //    the verified Battlecry-repeat sources (board/trinkets/quest
        //    rewards/hero powers);
        //  · dynamic ctx fields are merged as-is, missing stays null (unknown is
        //    not false and is never coerced to 0).
        const k=fnId+'|'+pickkeys.map(x=>String(ctx[x]??null)).join(',')+'|'
          +phiEntityKey(ctx.liveEntity)+'|'
          +(ctx.board||[]).map(phiEntityKey).join(';')+'|'
          +(ctx.hand||[]).map(phiEntityKey).join(';')+'|'
          +(ctx.shop||[]).map(phiEntityKey).join(';')+'|'
          +listKey(ctx.trinkets)+'|'+listKey(ctx.questRewardEntities)+'|'
          +listKey(ctx.heroPowers)+'|'+phiSerialize(ctx.flags?.tripleRewardProjection);
        if(potentialMemo.has(k))return potentialMemo.get(k);
        let v=0;try{const p=fn(ctx);v=Number.isFinite(p?.total)?p.total:0;}catch(_){v=0;}
        potentialMemo.set(k,v);return v;
      };
      const parentCtx={...snapshot};
      for(const k of Object.keys(node)){if(node[k]!==undefined)parentCtx[k]=node[k];}
      let nodeMap=phiNodeMemo.get(node),parentPhi=nodeMap?.get(fn);
      if(parentPhi===undefined){
        parentPhi=phi(parentCtx);
        if(!nodeMap){nodeMap=new Map();phiNodeMemo.set(node,nodeMap);}
        nodeMap.set(fn,parentPhi);
      }
      const childCtx={...parentCtx};
      // Merge EVERY defined field of the real successor (the same complete
      // parent/child merge D09 uses). A whitelist drops fields the transition
      // actually updates (trinkets/quest rewards/hero powers/…), which Φ reads
      // through the verified Battlecry-repeat source.
      for(const k of Object.keys(state)){if(state[k]!==undefined)childCtx[k]=state[k];}
      const nodeDelta=phi(childCtx)-parentPhi;
      if(Number.isFinite(nodeDelta))routeDelta=nodeDelta;
    }
    let utility=node.utility+candidateUtility;
    // Cumulative Φ path sum for this branch. Legacy scoring adds it beside
    // boardDelta+utility; the value-ledger path ignores utility and adds this
    // same sum once. Both modes therefore have one explicit owner and no
    // double-counting.
    const routeOpportunity=advanced.states?0:(node.routeOpportunity||0)+routeDelta;
     // A known opening sale with an owned or observed-shop refill is not an executable end
     // state. Spend native valuation time on its closure, not this temporary
     // six-body board. Transitions/resources still run normally, and this
     // unvalued prefix can never enter the scored endings or be executed.
     const openCapacityPrefix=engineLifecycle&&!terminal&&(action.kind==='sell'||action.kind==='buy'&&node.pendingSale)
      &&board.length<refillBoardSize(node);
     const valuationDeferred=!terminal&&(deferOpeningValue||fixedSequencePrefix)
      ||openCapacityPrefix&&(candidates.some(c=>c.action.kind==='play'&&c.addBoard&&!c.action.magneticOnly
       &&hand.some(e=>e.id===(c.handEntity??c.action.entityId)&&e.cardId===c.addBoard.cardId))
       ||candidates.some(c=>c.action.kind==='buy'&&c.addHand&&purchasePlayIds.has(c.addHand.id)
        &&affordable(draft,c)&&draft.shop.some(e=>e.id===c.shopEntity&&e.cardId===c.addHand.cardId)));
     const evaluation=valuationDeferred?baseline:evaluateOnce(state);
     let chanceForecast=null,chanceAdjustment=0;
     let boundedForecast=null,boundedAdjustment=0;
     if(terminal&&!advanced.states&&typeof candidate.boundedOutcomesFor==='function'&&now('turn-plan.bounds-start')+closureReserve<deadline){
      const set=candidate.boundedOutcomesFor(node,{forecastBudget:transitionOptions.forecastBudget,
       transition:variant=>applyCandidateTransition(node,variant,transitionOptions)}),values=[];let interrupted=false;
      if(set?.scope==='admissible-not-probabilistic'&&Number.isSafeInteger(set.expectedCount)
       &&set.expectedCount>0&&(Array.isArray(set.outcomes)&&set.outcomes.length===set.expectedCount||typeof set.outcomeAt==='function')){
       try{
       if(set.expectedCount>2048){interrupted=true;}else for(let i=0;i<set.expectedCount;i++){
        if(now('turn-plan.bounds')+closureReserve>=deadline){interrupted=true;break;}
        const outcome=typeof set.outcomeAt==='function'?set.outcomeAt(i):set.outcomes[i];
        if(!outcome){interrupted=true;break;}
        const value=valueOf(evaluateOnce(outcome));if(!Number.isFinite(value)){interrupted=true;break;}
        if(now('turn-plan.bounds-complete')+closureReserve>=deadline){interrupted=true;break;}
        values.push(value-valueOf(evaluation));
       }
       }catch(error){
        if(!(error instanceof ForecastBudgetExceeded))throw error;
        // The primary valuation above is already complete. An unfinished
        // optional refinement receives no credit, but cannot erase it.
        interrupted=true;timedOut=true;searchStopReason='valuation-time-budget';
       }
       const complete=!interrupted&&values.length===set.expectedCount;
       if(complete)boundedAdjustment=Math.min(...values);
       boundedForecast={scope:set.scope,outcomes:values.length,requiredOutcomes:set.expectedCount,completeEnumeration:complete,
        ...(set.expectedCount>2048?{reason:'bounded-outcome-cap'}:{}),
        ...(complete?{lowerDelta:Math.min(...values),upperDelta:Math.max(...values)}:{}),
        appliedDelta:boundedAdjustment,selectionRuleKnown:false,actualGainConfirmed:false};
      }
     }
     if(terminal&&(typeof candidate.chanceOutcomeFor==='function'||typeof candidate.chanceOutcomesFor==='function')&&now('turn-plan.chance-start')+closureReserve<deadline){
      const values=[],chanceUnknown=new Set(),visibleOutcomes=typeof candidate.chanceOutcomeFor!=='function'
        ?candidate.chanceOutcomesFor(node):null,
        sampleCount=Array.isArray(visibleOutcomes)?visibleOutcomes.length:8;
      let interrupted=sampleCount<1||sampleCount>2048;
      function* outcomes(){
       if(interrupted)return;
       if(typeof candidate.chanceOutcomeFor==='function')for(let i=0;i<8;i++){
        if(now('turn-plan.chance-generate')+closureReserve>=deadline){interrupted=true;return;}
        const r=candidate.chanceOutcomeFor(node,i);if(r)yield r;
       }else yield* visibleOutcomes;
      }
      try{
      for(const outcome of outcomes()){
       if(values.length>=sampleCount)break;
       if(now('turn-plan.chance')>=deadline){interrupted=true;break;}
       if(outcome.scope!=='sampled-not-observed')continue;
       for(const reason of outcome.unknown||[])chanceUnknown.add(reason);
       const v=valueOf(evaluateOnce(outcome.state));if(Number.isFinite(v))values.push(v-valueOf(evaluation));
      }
      }catch(error){
       if(!(error instanceof ForecastBudgetExceeded))throw error;
       interrupted=true;timedOut=true;searchStopReason='valuation-time-budget';
      }
      if(!interrupted&&values.length===sampleCount){
       const mean=values.reduce((n,v)=>n+v,0)/values.length,low=Math.min(...values),high=Math.max(...values);
       // A known random downside is part of the comparison too. Clipping at
       // zero kept the positive prefix while silently discarding sampled
       // losses. The executable board remains the observed/known prefix.
       chanceAdjustment=mean-.25*(high-low);
       chanceForecast={scope:'sampled-not-observed',samples:sampleCount,expectedDelta:mean,minDelta:low,maxDelta:high,
        riskAdjustedDelta:chanceAdjustment,completeEnumeration:false,actualGainConfirmed:false,
        ...(Array.isArray(visibleOutcomes)?{completeVisiblePrimaryEnumeration:true,selectionRuleKnown:false}:{}),
        ...(chanceUnknown.size?{unknown:[...chanceUnknown]}:{})};
      }
     }
     // Two paths to an identical board share native valuation. Only the path
     // that paid for a redundant purchase or sale should carry its penalty.
     const churn=scoreChurn?.([...node.steps,boundAction])??0;
     const valuation=evaluation?.foundationValuation;
     const priced=churn?{...evaluation,total:valueOf(evaluation)+churn,components:{...evaluation?.components,churn},
      ...(valuation?{foundationValuation:{...valuation,total:valuation.total+churn,
       components:[...valuation.components,{component:'churn',value:churn,actualOrPotential:'potential',source:'recruit-sequence'}]}}:{})}:evaluation;
     const ledger=buildValueLedger(draft.transitionEvents);
     // A conflicting identity means the modeled route cannot be scored as a
     // single known effect. Do not let a partially described buff win search.
     if(ledger.conflicts.length)continue;
     const ledgerDelta=ledger.facts.length
       ?evaluatePlanDelta({total:base},{total:valueOf(priced)},ledger):null;
     const boardDelta=ledgerDelta?.status!=='unavailable'&&ledgerDelta
       ?ledgerDelta.terminalDelta:valueOf(priced)-base;
     const scoreSource=ledgerDelta?.status!=='unavailable'&&ledgerDelta
       ?'terminal-ledger':'legacy-terminal';
    const shopOption=candidate.shopOption;
    const foundationValue=foundation.valueLedger!=='off'?buildValueLedger({total:(baseline?.foundationValuation ? baseline.foundationValuation.total : base)},{nextState:{total:(priced?.foundationValuation ? priced.foundationValuation.total : valueOf(priced))},events:ledger.facts.map(f=>({eventId:f.key,component:f.effectId,timing:f.phase,actualOrPotential:f.phase==='future'?'potential':'actual',source:f.sourceId,evidence:f.uncertainty,value:f.benefit}))},{estimatedDurationMs:durationMs},{weightVersion:priced?.foundationValuation?.weightVersion||'terminal-delta/v1'}):null;
    if(foundationValue)foundationValue.terminalComponents={before:baseline?.foundationValuation?.components||null,after:priced?.foundationValuation?.components||null};
    if(foundationValue&&shopOption)foundationValue.shopOption=shopOption;
    const ledgerScore=foundationValue?evaluatePlanFromLedger(foundationValue):null;
    // Board terminal valuation owns gold and stats. Candidate utility owns
    // signed life costs in legacy scoring; the ledger uses the same payments
    // and known armor credits once. Unknown armor benefit remains unpriced.
    const lifePaymentCost=ledger.facts.filter(f=>['current-health-purchase','current-health-refresh'].includes(f.effectId)
      ||f.effectId==='current-armor-set'&&Number.isFinite(f.cost))
      .reduce((n,f)=>n+(Number.isFinite(f.cost)?f.cost:NaN),0);
    if(foundationValue)foundationValue.lifePaymentCost=lifePaymentCost;
    // The terminal score keeps one owner per feature. Legacy scoring carries the
    // route opportunity inside `utility` (per-step Φ deltas); the value-ledger
    // path ignores utility, so it adds the SAME route delta once, from the same
    // potential — never a second route term derived from terminal stats.
    const flightOption=terminal?require('./hero-resource-plan').flightRouteOption(candidate,node,cards):null;
    if(foundationValue&&flightOption)foundationValue.flightRouteOption=flightOption;
    const weaverGrowthRisk=(node.weaverGrowthRisk||0)+(transition.weaverGrowthDamage||0)
      *require('./health-cost').lifeValue({round:node.round??snapshot.round
        ??(Number.isFinite(snapshot.turn)?Math.ceil(snapshot.turn/2):undefined),health:node.health??snapshot.health});
    let discardCost=0,discardCostDetail=null;
    const liveRetention=typeof candidate.discardRetentionForState==='function'
      ?candidate.discardRetentionForState(node):null;
    const retention=Number.isFinite(liveRetention)?liveRetention:candidate.discardRetentionValue;
    if(Number.isFinite(retention)
      &&retention>0&&candidate.handEntity!=null){
     // The candidate's old retention charge becomes one shared terminal
     // opportunity cost, including values already owned by either evaluator.
     if(Number.isFinite(candidate.discardRetentionValue))utility+=candidate.discardRetentionValue;
     const without={...node,hand:node.hand.filter(e=>e.id!==candidate.handEntity)};
     const before=evaluateOnce(node),removed=evaluateOnce(without),
      beforeValue=foundation.valueLedger==='on'?before?.foundationValuation?.total:valueOf(before),
      withoutValue=foundation.valueLedger==='on'?removed?.foundationValuation?.total:valueOf(removed);
     {
      const comparable=Number.isFinite(beforeValue)&&Number.isFinite(withoutValue);
      const already=comparable?Math.max(0,beforeValue-withoutValue):0;
      discardCost=Math.max(0,retention-already);
      discardCostDetail={entityId:candidate.handEntity,retention,
       alreadyInTerminal:comparable?already:null,additionalCost:discardCost,basis:'existing-bounded-hand-retention-heuristic'};
     }
    }
    const discardOpportunityCost=(node.discardOpportunityCost||0)+discardCost;
    const totalScore=(foundation.valueLedger==='on'
      ?ledgerScore.total-lifePaymentCost+routeOpportunity-discardOpportunityCost
      :boardDelta+utility+(shopOption?.value??0)+routeOpportunity-discardOpportunityCost)+chanceAdjustment+boundedAdjustment
      -weaverGrowthRisk;
    // Apply the search's comparison precision before the portfolio or growth
    // ranker can promote a floating-point remainder over the idle root.
    const score=Math.abs(totalScore)<scoreTolerance?0:totalScore;
    if(!Number.isFinite(score))continue;
    // An automatic triple consumes owned copies; those departures are not
    // sales that need a replacement purchase before the first action is safe.
    const nativeMerges=(state.flags?.nativeGeneratedTripleProjections||[]).slice(node.flags?.nativeGeneratedTripleProjections?.length||0),
      nativeMergedSlots=new Set(nativeMerges.flatMap(p=>(p.owned||[]).filter(e=>e.zone==='PLAY').map(e=>e.id))).size;
    const mergedBoardSlots=(node.mergedBoardSlots||0)+(boundAction.tripleExpected?.stage==='acquisition'||transition.findThirdProjection
      ?state.flags?.tripleRewardProjection?.capacity?.boardSlotsReleased||0:0)+nativeMergedSlots;
    const rawSaleDebt=Math.max(0,refillBoardSize(node,mergedBoardSlots)-board.length);
    const cashout=requiredBoardSize==null&&rawSaleDebt===1?require('./funded-activation').cashoutProof({node,draft,action:boundAction,cost:candidate.cost,baseline,evaluation,cards,known:!terminal&&!boundedRefillPrefix,
      evaluateLowerBound:evaluateOnce,withinBudget:()=>now('turn-plan.cashout-bound')+closureReserve<deadline}):null;
    // A currently observed Scout pays out a discovery rather than refilling
    // the board immediately. Only this exact owned/legal sale may end here;
    // it remains an incomplete effect and cannot fund a fictional next step.
    const scoutPrefix=requiredBoardSize==null&&!node.steps.length&&terminal&&rawSaleDebt===1&&initiallyLegal(boundAction)
      ?_reqScoutSaleEffect().prefixProof(node,{...candidate,action:boundAction},cards):null;
    const priorStep=node.steps.at(-1);
    const prospectiveScoutSale=terminal&&rawSaleDebt===1&&!node.saleDebt
      &&board.length>=(requiredBoardSize??start.board.length)
      &&priorStep?.kind==='play'&&priorStep.entityId===boundAction.entityId
      &&draft.flags?.conditionedOpportunityObservationRequired?.entries.some(entry=>
        entry.sourceEntityId===boundAction.entityId&&entry.proof?.forecastOnly===true);
    const selfDeployedOpening=openingStep&&rawSaleDebt===1&&!node.saleDebt
      &&board.length>=(requiredBoardSize??start.board.length)
      &&priorStep?.kind==='play'&&priorStep.entityId===boundAction.entityId;
    const growthClosedSlots=(node.growthClosedSlots||0)+(cashout?rawSaleDebt:0);
    const saleDebt=cashout||scoutPrefix||prospectiveScoutSale||selfDeployedOpening?0:rawSaleDebt;
    const pendingSale=scoutPrefix?false:trackRefill?saleDebt>0:candidate.removeBoard!=null?true:(candidate.addBoard?false:!!node.pendingSale);
    const pendingFollowUp=!terminal
      ?candidate.growthFollowUp||(candidate.addBoard&&node.pendingSale&&!candidate.saleFollowUp?.optional?candidate.saleFollowUp:null)||null:null;
    // The candidate was created against the initial board. A rightmost play
    // after a sale must use the projected board size, not the stale slot.
    const step=boundAction.kind==='play'&&candidate.addBoard&&!candidate.positionForState
      &&Number.isInteger(boundAction.position)&&boundAction.position===start.board.length
      ?{...boundAction,position:node.board.length}:boundAction;
    const unitMs=now('turn-plan.unit-complete')-unitStarted;
    candidateUnitMs.set(rawCandidate,unitMs);maxUnitMs=Math.max(maxUnitMs,unitMs);
    const settledPurchaseGrowth=candidate.requiredDeployment&&draft.transitionEvents
      .slice(node.transitionEvents?.length??0).some(event=>event.purchaseBoardGrowth===true);
    const deployments=[...(node.pendingEngineDeployments||[]),
      ...(engineLifecycle&&candidate.engineDeployment?[candidate.engineDeployment]:[]),
      ...(candidate.requiredDeployment&&!settledPurchaseGrowth?[candidate.requiredDeployment]:[])].filter(required=>
        !board.some(e=>e.id===required.entityId&&e.cardId===required.cardId));
     const branch={...state,utility,boardDelta,scoreSource:valuationDeferred?'deferred-open-prefix':scoreSource,weaverGrowthRisk,discardOpportunityCost,
       ...(evaluation?.components?.knownSpellPayoutDetail?.trainingUse?.usedTrainingCount>0
         &&evaluation.components.knownSpellPayoutDetail.trainingUse.value>0
         ?{activeTrainingUse:evaluation.components.knownSpellPayoutDetail.trainingUse}:{}),
       ...(shopOption?{shopOption}:{}),
       discardCostDetails:[...(node.discardCostDetails||[]),...(discardCostDetail?[discardCostDetail]:[])],valueLedger:ledger,...(chanceForecast?{chanceForecast}:{}),...(boundedForecast?{boundedForecast}:{}),
       ...(advanced.states?{admissibleStates:advanced.states,admissibleForecast:advanced.evidence,
        flags:{...state.flags,admissibleStateKeys:advanced.keys}}:{}),
       growthClosedSlots,mergedBoardSlots,growthCashoutClosures:[...(node.growthCashoutClosures||[]),...(cashout?[cashout]:[])],
       ...(scoutPrefix?{scoutPrefixClosures:[scoutPrefix]}:{}),
       routeOpportunity,routeOpportunityStep:routeDelta,
       conditionalEconomy:[...(node.conditionalEconomy||[]),...(candidate.investment?
         [{kind:step.kind,entityId:step.entityId,target:step.target??null,...candidate.investment}]:[])],
       ...(!node.steps.length&&candidate.unknownResourcePrior?{unknownResourcePrior:candidate.unknownResourcePrior}:{}),
       hasUnknownResourcePrior:!!node.hasUnknownResourcePrior||!!candidate.unknownResourcePrior,
       requiredGold:Math.max(node.requiredGold||0,root.gold-node.gold+candidate.cost),
       pendingEngineDeployments:deployments,
       ...(engineLifecycle?{engineRouteIds:[...new Set([
         ...(node.engineRouteIds||[]),...(candidate.engineDeployment?[candidate.engineDeployment.routeId]:[])])]}:{}),
       growthRouteIds:[...new Set([...(node.growthRouteIds||[]),...(candidate.growthRouteIds||action.growthRouteIds||[]),...(boundAction.growthRouteIds||[])])],
       ...(foundation.resourceRoutes!=='off'?{routeCandidateChain:[...(node.routeCandidateChain||[]),rawCandidate],
         resourceRouteHints:[...new Set([...(node.resourceRouteHints||[]),...routeHints(candidate)])]}:{}),...(foundationValue?{foundationValue,ledgerScore}:{}),
       featureDelta:componentDelta(priced,baseline),
       transitionEvents:draft.transitionEvents,
       score,steps:[...node.steps,step],used:new Set([...node.used,k]),durationMs,
       // A completed known follow-up closes its obligation. The operating
       // search can then reinvest; only the legacy route ends at that step.
       terminal:terminal||!!(!engineLifecycle&&node.pendingFollowUp&&!pendingSale)
         ||!!(!engineLifecycle&&node.pendingSale&&candidate.addBoard&&!pendingFollowUp),
       ...(boundedRefillPrefix?{ownedRefillPrefix:initialNativeBranch.ownedRefillPrefix}:node.ownedRefillPrefix?{ownedRefillPrefix:node.ownedRefillPrefix}:{}),
       ...(boundedQualityPrefix?{replayQualityPrefix:true}:{}),
       ...(undeadPurchaseFloor||node.undeadPurchaseFloor?{undeadPurchaseFloor:undeadPurchaseFloor||node.undeadPurchaseFloor}:{}),
       combatKnownBeforeReceipt:transition.combatKnownBeforeReceipt===true&&!node.replayQualityPrefix
        &&!advanced.states&&!boundedRefillPrefix&&!boundedPurchasePrefix&&!boundedQualityPrefix
        &&(transition.reasons??[]).every(reason=>reason===candidate.modelBoundary),
       combatObservationBoundary:terminal||!!advanced.states||!!boundedRefillPrefix||!!boundedPurchasePrefix||boundedQualityPrefix,
       boundaryReason:(floorDeployment?'purchased-body-owner-stats-require-fresh-state':null)
        ||(candidate.modelBoundaryForState?candidate.modelBoundaryForState(node):candidate.modelBoundary)||transition.reasons?.[0]
        ||(terminal&&action.kind==='refresh'&&action.rollBet?'next-shop-requires-observation':null),pendingSale,pendingFollowUp,
       ...(withProof||engineLifecycle||scoutPrefix?{saleDebt,prefixChecks:[...(node.prefixChecks||[]),{cost:candidate.cost??0,gainGold:draft.gold-node.gold+(candidate.cost??0),gold:draft.gold,boardSize:board.length,handSize:hand.length,known:floorDeployment?false:advanced.states||boundedRefillPrefix||boundedPurchasePrefix||boundedQualityPrefix?'bounded':!terminal,
         ...(mergedBoardSlots>(node.mergedBoardSlots||0)?{mergedBoardSlots:mergedBoardSlots-(node.mergedBoardSlots||0),
           ...(nativeMergedSlots?{nativeGeneratedTripleProjections:nativeMerges}:{})}:{})}]}:{})};
    parents.set(branch,node);
    if(openingStep)openingSuccessor=branch;
    expanded++;next.push(branch);if(!valuationDeferred)endings.push(branch);
    if(node===root&&(rawCandidate===fundingForShop||rawCandidate===fundedUpgradeOpening?.[0])&&closed(branch))
     fundingPrefixes.set(rawCandidate,branch);
    if(!valuationDeferred&&requiredBoardSize!=null&&!fulfillsBoard(root)&&!node.steps.length&&!fulfillsBoard(branch)){
      const prefix=require('./resource-closure').makeResourcePrefix(root,branch,{
        requiredBoardSize,stateRevision:snapshot.stateRevision,boardMax:snapshot.boardMax||7,handMax:snapshot.handMax||10});
      if(prefix&&(!debtPrefix||prefix.score>debtPrefix.score))debtPrefix=prefix;
    }
    if(!valuationDeferred&&better(branch,best)){
     if(oneLinePerInput&&firstUsablePlanMs===null)firstUsablePlanMs=Math.max(0,unitStarted+unitMs-startedAt);
     best=branch;continued.add(node);
    }
    if(!valuationDeferred&&node===root&&rawCandidate===rootUpgradeCandidate&&closed(branch))rootUpgradeBranch=branch;
    if(!valuationDeferred&&node===root&&rawCandidate===directDeployment&&closed(branch)&&board.length>root.board.length)directDeploymentBranch=branch;
    if(completedValuationAfterDeadline||advanced.completedAfterDeadline===true){
      timedOut=true;searchStopReason='time-budget-after-completed-valuation';break;
    }
    if(engineLifecycle&&!branch.terminal&&branch.steps.length<maxDepth){
      const needsClosure=branch.replayQualityPrefix||branch.pendingSale||branch.pendingFollowUp||branch.flags?.nextPurchaseStats||purchaseToDeploy(branch)||deployedPrimary(branch).length||gemShopPayoff(branch);
      // Setup costs are paid before their return: a shop buff, quality
      // increase or capacity operation can have no immediate positive delta.
      // Give its actual remaining resources the same bounded continuation;
      // only the complete valued result can replace the incumbent above.
      // The one-step upgrade is comparable now. Its later spending stays in
      // the normal beam so it cannot monopolize the current-shop comparison.
      const rootKey=branch.steps[0]?firstKey(branch.steps[0]):null,usedUrgent=rootKey?urgentByRoot.get(rootKey)||0:0;
      if(needsClosure||closed(branch)&&branch!==rootUpgradeBranch&&branch!==directDeploymentBranch&&usedUrgent<32){
        if(!needsClosure&&rootKey)urgentByRoot.set(rootKey,usedUrgent+1);
        urgent.push({node:branch,continuation:!needsClosure});
      }
    }
  }
  if(timedOut||depth+1>=maxDepth)break;
  beam=selectBeam(next,width,semanticBeam||engineLifecycle,strict,foundation.resourceRoutes==='on',sharedLiveCache);
  if(!beam.length)break;
 }
 }catch(error){
  if(!(error instanceof ForecastBudgetExceeded))throw error;
  timedOut=true;searchStopReason='valuation-time-budget';
  const action=forecastWork?.action;
  forecastInterruption={stage:error.stage,searchDepth:forecastWork?.node.steps.length??null,
   ...(action?{action:Object.fromEntries(['kind','entityId','cardId','target','subOptionCardId']
    .filter(k=>action[k]!=null).map(k=>[k,action[k]]))}:{}),
   scope:'unfinished-forecast; completed-incumbent-retained'};
 }
 if(deferredForTime&&!timedOut){timedOut=true;searchStopReason='time-budget-candidate';}
 const deploymentRepriced=foundation.valueLedger!=='on'&&priceDeploymentOpportunity(root,endings,{timedOut}),
  saleRepriced=priceUninvestedHandSale(root,endings,closed);
 if(deploymentRepriced||saleRepriced.size){
  best=root;
  for(const branch of endings)if(better(branch,best))best=branch;
 }
 // With no clock, compare a stronger known deployment of the same golden
 // body before other free hand plays. Replan from the actual board and reward.
 if(goldenRefillBranch&&!Number.isFinite(remainingMs)){
  const golden=goldenRefillBranch.steps[0].tripleExpected.source,
   tempo=goldenRefillBranch.featureDelta?.tempo,
   ownedHand=new Set(root.hand.filter(e=>!e.projectionOnly).map(e=>e.id)),
   delaysGolden=branch=>{
    const delayed=branch.steps.at(-1)?.tripleExpected;
    if(branch.steps.length<=1||delayed?.stage!=='golden-play'||delayed.source.id!==golden.id)return false;
    const prefix=parentOf(branch);
    return prefix.gold===root.gold&&prefix.steps.every(step=>step.kind==='play'
     &&ownedHand.has(step.entityId)&&!step.sacrificesFriendly)
     &&tempo>Math.max(0,prefix.featureDelta?.tempo??0)
     &&_modUtil.isDeepStrictEqual(delayed.source,golden);
   };
  endings=endings.filter(branch=>!delaysGolden(branch));
  if(delaysGolden(best)){
   best=root;
   for(const branch of endings)if(better(branch,best))best=branch;
  }
 }
 const trainingBranches=endings.filter(b=>b.steps.length===1&&b.steps[0].kind==='play'&&closed(b)&&b.score>0
  &&b.activeTrainingUse?.usedTrainingCount>0&&b.activeTrainingUse.value>0
  &&b.flags?.knownSpellPayoutObservationRequired?.expected?.schema==='quilboar-training-prefix/v1'
  &&(b.flags.knownSpellPayoutObservationRequired.expected.resources||[]).every(r=>r.count===r.requestedCount));
 if(trainingBranches.length){
  const ownedGemIds=new Set(root.hand.filter(e=>!e.generated&&!e.projectionOnly&&isBloodGem(e.cardId)
    &&!endDiscardIds.has(e.id)&&!endCastIds.has(e.id)&&!laterDiscardIds.has(e.id)).map(e=>e.id)),
   boardIds=new Set(root.board.map(e=>e.id)),
   trainingEntityIds=new Set(trainingBranches.map(b=>b.steps[0].entityId)),
   ownsGem=s=>s.kind==='play'&&!s.forecastOnly&&ownedGemIds.has(s.entityId)&&boardIds.has(s.target),
   spendsOwnedGemBeforeTraining=branch=>{
    if(branch.steps.length<1||branch.steps.length===1&&trainingEntityIds.has(branch.steps[0].entityId))return false;
    const last=branch.steps.at(-1),endsWithTrainer=trainingEntityIds.has(last?.entityId),
     prefix=endsWithTrainer?branch.steps.slice(0,-1):branch.steps;
    return prefix.length>0&&prefix.every(ownsGem)&&trainingBranches.some(t=>
     (!endsWithTrainer||last.entityId===t.steps[0].entityId)
     &&(t.activeTrainingUse.heldGemCount??0)>0&&branch.gold===root.gold);
   };
  endings=endings.filter(branch=>!spendsOwnedGemBeforeTraining(branch));
  if(spendsOwnedGemBeforeTraining(best)){
   best=root;
   for(const branch of endings)if(better(branch,best))best=branch;
  }
 }
 // Optional compilation/diagnostics consume only the remaining search time.
 // Never label a lone purchase as a complete buy/cast route by membership.
 let compiledRoutes=null,resourceRouteReports=null;
 if(foundation.resourceRoutes!=='off'){
  const routeApi=_reqEconomyInvestment(),budget={deadline,now,remainingMs};
  compiledRoutes=now('turn-plan.route-compile')<deadline?routeApi.compileCandidateRoutes({snapshot,candidates,legal,budget})
   :{plans:[],missingFacts:['SEARCH_BUDGET_EXHAUSTED']};
  resourceRouteReports=now('turn-plan.route-report')<deadline?routeApi.inspectResourceRoutes({candidates,snapshot,cards,budget})
   :[{plans:[],coverage:'partial_support',missingFacts:['SEARCH_BUDGET_EXHAUSTED']}];
  for(const branch of endings)branch.resourceRouteIds=compiledRoutes.plans.filter(p=>
   p.candidateChain.every((c,i)=>branch.routeCandidateChain?.[i]===c)
   &&p.steps.every((a,i)=>['kind','entityId','target','position','subOptionIndex'].every(k=>(a[k]??null)===(branch.steps[i]?.[k]??null))))
   .map(p=>p.routeId);
 }
 const closedByScore=endings.filter(b=>closed(b)||isPreMergeClosedMixed(b)).sort((a,b)=>b.score-a.score);
 const alternatives=[];const seen=new Set();
 for(const branch of closedByScore){
  const k=firstKey(branch.steps[0]);if(seen.has(k))continue;seen.add(k);
  alternatives.push({action:branch.steps[0],score:Number(branch.score.toFixed(3)),steps:branch.steps.map(a=>a.kind)});if(alternatives.length===5)break;
 }
  // Keep the best closed line per first action, then reserve one meaningful
  // representative for each action family before filling the remaining slots.
  // Otherwise many near-identical buys hide a legal refresh or hero power.
  const distinct=[],seenFirst=new Set();
  for(const branch of [best,...closedByScore]){
  if(!branch.steps.length)continue;
  const opening=firstKey(branch.steps[0]);
  const k=oneLinePerInput?opening:withProof?JSON.stringify([branch.steps,branch.gold,branch.board.map(x=>x.id),branch.hand.map(x=>x.id)]):engineLifecycle?JSON.stringify([opening,branch.growthRouteIds,branch.engineRouteIds,branch.board.map(e=>[e.id,e.tags?.ATK,e.tags?.HEALTH]),branch.gold]):opening;
  if(seenFirst.has(k))continue;
  seenFirst.add(k);
   distinct.push(branch);
  }
  const legacyFirst=new Set();
 const selectionPool=portfolioMode==='shadow'?distinct.filter(branch=>{const k=firstKey(branch.steps[0]);if(legacyFirst.has(k))return false;legacyFirst.add(k);return true;}):distinct;
  const picked=[],kinds=new Set();
  if(selectionPool[0]){picked.push(selectionPool[0]);kinds.add(selectionPool[0].steps[0].kind);}
  // A current owned gain is the alternative to an unexecuted sale or roll.
  // Retain its own closed state from this search instead of requiring a
  // second one-step planner run. Zero-score quality casts keep their tie
  // evidence; this reservation adds no utility or execution permission.
  const nonSale=selectionPool.find(branch=>branch.steps.every(a=>!['sell','refresh','techUp'].includes(a.kind)
    &&!a.sacrificesFriendly));
  if(nonSale&&!picked.includes(nonSale)&&picked.length<maxLines){picked.push(nonSale);kinds.add(nonSale.steps[0].kind);}
  // A paid scheduled attack has no recruit stat gain. Preserve its closed
  // line for the existing same-opponent combat comparison rather than
  // requiring a positive recruit-only score before it can reach that layer.
  for(const branch of selectionPool){
   const expected=branch.steps[0]?.heroStatsExpected;
   if(picked.length>=maxLines)break;
   if(!(expected?.combatDamage||expected?.marker)||picked.includes(branch))continue;
   picked.push(branch);kinds.add(branch.steps[0].kind);
  }
  // Keep a closed representative of each observed growth cycle visible to
  // the loop planner and online ranker, even when several start with play.
  // A boundary extension may score higher than its already closed prefix.
  // Preserve the prefix's OWN board, ledger, time and resource proof; slicing
  // the extension would incorrectly borrow its unobserved effects or utility.
  const knownGrowth=branch=>branch.score>0&&branch.growthRouteIds?.length
    &&!branch.boundaryReason&&!branch.pendingSale&&!branch.pendingFollowUp
    &&!branch.pendingEngineDeployments?.length&&!branch.flags?.nextPurchaseStats
    &&(!branch.prefixChecks||branch.prefixChecks.every(step=>step.known));
  const bestKnownPrefix=best.boundaryReason&&selectionPool.find(branch=>knownGrowth(branch)
    &&branch.steps.length<best.steps.length&&branch.steps.every((step,i)=>step===best.steps[i]));
  if(bestKnownPrefix&&!picked.includes(bestKnownPrefix)&&picked.length<maxLines){
    picked.push(bestKnownPrefix);kinds.add(bestKnownPrefix.steps[0].kind);
  }
  const directTriples=distinct.filter(b=>b.steps.length===1&&(b.steps[0].tripleExpected?.stage==='acquisition'||isPreMergeClosedMixed(b))),
   seenMixedPrefix=new Set(directTriples.map(b=>`${firstKey(b.steps[0])}:${mixedTripleUnobserved(b)?.sourceId??''}`)),
   prefixMixedTriples=distinct.filter(b=>{
    if(b.steps.length<=1||!isPreMergeClosedMixed(b))return false;
    const k=`${firstKey(b.steps[0])}:${mixedTripleUnobserved(b)?.sourceId??''}`;
    if(seenMixedPrefix.has(k))return false;
    seenMixedPrefix.add(k);return true;
   }),
   pricedTriples=[...directTriples,...prefixMixedTriples];
  for(const branch of [openingBranch,immediateBranch,goldenRefillBranch,jointGoldenRefillBranch,directDeploymentBranch,...heldResourceBranches,fundedUpgradeBranch,fundedShopBranch,...pricedTriples])if(branch&&picked.length<maxLines&&!picked.includes(branch)){
   picked.push(branch);kinds.add(branch.steps[0].kind);
  }
  const growthSeen=new Set();
  for(const branch of [...selectionPool.filter(knownGrowth),...selectionPool]){
   if(picked.length===maxLines)break;
   if(branch.score<=0||!branch.growthRouteIds?.length)continue;
   const route=branch.growthRouteIds.find(id=>!growthSeen.has(id));
   if(!route)continue;
   growthSeen.add(route);
   if(!picked.includes(branch)){picked.push(branch);kinds.add(branch.steps[0].kind);}
  }
  if(rootUpgradeBranch&&picked.length<maxLines&&!picked.includes(rootUpgradeBranch)){
   picked.push(rootUpgradeBranch);kinds.add('techUp');
  }
  for(const branch of selectionPool){
   const kind=branch.steps[0].kind;
   if(picked.length<maxLines&&branch.score>0&&!kinds.has(kind)){
    picked.push(branch);kinds.add(kind);
   }
   if(picked.length===maxLines)break;
  }
  for(const branch of selectionPool){
   if(picked.length===maxLines)break;
   if(!picked.includes(branch))picked.push(branch);
  }
  // The live Core already selected one line per physical input. When the
  // separate portfolio is off, only those lines need executable proof and a
  // detached combat state. The other endings still participate in scoring.
  const buildPortfolio=withProof&&(!oneLinePerInput||portfolioMode!=='off');
  const lines=[];
  for(const branch of (buildPortfolio?[...new Set([...picked,...distinct])].slice(0,64):picked)){
   const mixed=mixedTripleUnobserved(branch),
    preMergeClosed=isPreMergeClosedMixed(branch),
    lifecycleProof=engineLifecycle?{engineRouteIds:branch.engineRouteIds||[],hand:branch.hand,
     foundationProof:{initial:{gold:start.gold,boardSize:start.board.length,handSize:start.hand.length},
       boardMax:snapshot.boardMax||7,handMax:snapshot.handMax||10,steps:branch.prefixChecks,closed:!mixed&&!branch.pendingSale&&!branch.pendingFollowUp&&!branch.pendingEngineDeployments?.length&&!branch.flags?.nextPurchaseStats,
       ...(preMergeClosed?{preMergeClosed:true}:{})},
     completion:{closed:!mixed&&!branch.pendingEngineDeployments?.length,
       obligations:[...(branch.pendingEngineDeployments||[]),...(mixed?['observe-mixed-triple-merge-and-reward']:[])]}}:{};
   lines.push({...(withProof||branch.scoutPrefixClosures?.length?{foundationProof:{initial:{gold:start.gold,boardSize:start.board.length,handSize:start.hand.length},boardMax:snapshot.boardMax??null,handMax:snapshot.handMax??null,steps:branch.prefixChecks,closed:!mixed&&!(branch.saleDebt>0)&&!branch.flags?.nextPurchaseStats,...(preMergeClosed?{preMergeClosed:true}:{})},completion:{closed:!mixed&&!branch.pendingSale&&!branch.flags?.nextPurchaseStats,obligations:[...(branch.pendingSale?['replace-sold-board-slot']:[]),...(mixed?['observe-mixed-triple-merge-and-reward']:[])]},estimatedDurationMs:branch.durationMs}:{}),steps:branch.steps,score:branch.score,board:branch.board,shop:branch.shop,durationMs:branch.durationMs,
     ...lifecycleProof,
     ...(branch.undeadPurchaseFloor?{undeadPurchaseFloor:branch.undeadPurchaseFloor,combatObservationBoundary:true,
       forecastBasis:'known-shop-body; unknown-owned-aura-excluded'}:{}),
     ...(mixed?{combatObservationBoundary:true,forecastBasis:'post-merge-golden-and-reward-not-observed',
       tripleResourceObservationRequired:{sourceId:mixed.sourceId,status:mixed.status,reasons:mixed.reasons}}:{}),
     growthCashoutClosures:branch.growthCashoutClosures||[],combatProjection:mixed?null:projectCombatState(branch,snapshot),growthRouteIds:branch.growthRouteIds||[],
     ...(branch.scoutPrefixClosures?.length?{scoutPrefixClosures:branch.scoutPrefixClosures,completion:_reqScoutSaleEffect().completion(branch.scoutPrefixClosures[0])}:{}),
     ...(knownGrowth(branch)?{knownGrowthPrefix:true}:{}),
     ...(strict?{semanticState:makeSearchState(branch,{shareLiveObservations:true}),semanticHash:hashSearchState(branch,{sharedLiveCache})}:{}),
     valueLedger:branch.valueLedger,...(branch.chanceForecast?{chanceForecast:branch.chanceForecast}:{}),
     ...(branch.flags?.consumeFloorObservationRequired?{consumeFloorProof:branch.flags.consumeFloorObservationRequired,
      forecastBasis:'complete-native-component-floor-not-observed-result'}:{}),
     ...(branch.boundedForecast?{boundedForecast:branch.boundedForecast}:{}),
     ...(branch.admissibleForecast?{admissibleForecast:branch.admissibleForecast,...(mixed?{}:{forecastBasis:'worst-admissible-state-not-observed-board'})}:{}),
     ...(branch.conditionalEconomy?.length?{conditionalEconomy:branch.conditionalEconomy}:{}),
     ...(branch.resourceRouteIds?{resourceRouteIds:branch.resourceRouteIds}:{}),
     ...(branch.foundationValue?{foundationValue:branch.foundationValue,ledgerScore:branch.ledgerScore}:{}),
     searchStatus:branch.boundaryReason?'model_boundary':'complete',
     ...(branch.boundaryReason?{boundaryReason:branch.boundaryReason}:{}),
     scoreBreakdown:{boardDelta:branch.boardDelta,candidateUtility:branch.utility,
       ...(branch.shopOption?{shopOption:branch.shopOption}:{}),
       ...(branch.uninvestedHandSale?{uninvestedHandSale:branch.uninvestedHandSale}:{}),
       discardOpportunityCost:branch.discardOpportunityCost||0,discardCostDetails:branch.discardCostDetails||[],
       weaverGrowthRisk:branch.weaverGrowthRisk||0,
       routeOpportunity:branch.routeOpportunity,routeOpportunityStep:branch.routeOpportunityStep,
       guideContributionPolicy:scoreGuideOpportunity?'legacy-state-potential':'candidate-guidance-only',
       ...(branch.boundedForecast?{boundedAdjustment:branch.boundedForecast.appliedDelta}:{}),
       scoreSource:branch.scoreSource,
       ...(branch.deploymentOpportunity?{deploymentOpportunity:branch.deploymentOpportunity}:{}),
       ...(branch.featureDelta||{})},
    requiredGold:branch.requiredGold||0,
    resourceOutcome:projectedOutcome(branch)});
   const line=lines.at(-1),resource=require('./battlecry-resource'),refill=branch.steps.find(a=>a.observedRefillTemplate);
   if(refill){
    const template=refill.observedRefillTemplate,sale=branch.steps.find(a=>a.kind==='sell'
     &&a.entityId===template.sourceEntityId&&a.cardId===template.sourceCardId);
    line.combatObservationBoundary=true;
    line.observedRefillPolicy={scope:'observe-native-arrival-then-refill',execute:'first-action-only; observe and use rolling replan',
     sourceScope:'known-sale-native-arrival',expected:sale?.knownSaleResourceExpected??branch.flags?.saleResourceSources?.[template.sourceEntityId],
     branches:[{world:0,steps:branch.steps,score:branch.score,completion:line.completion,foundationProof:line.foundationProof,
      resourceOutcome:line.resourceOutcome,durationMs:branch.durationMs}],maximumSteps:branch.steps.length,minimumBoardSize:snapshot.board.length};
   }
   if(line.foundationProof&&(resource.ownedSpellDeployment(line.steps.at(-1),snapshot)
    ||resource.shopSpellDeployment(line.steps.at(-1),snapshot,cards))){
    const deployment=resource.closedDeploymentProof({...line,semanticState:line.semanticState??branch},snapshot);
    if(deployment)line.foundationProof={...line.foundationProof,
     steps:line.foundationProof.steps.map((row,index)=>index===line.steps.length-1?{...row,ownedSpellDeployment:deployment}:row)};
   }
   const deploymentRoot={...snapshot,cards};
   if(line.foundationProof&&_reqQuilboarCycle().ownedResourceDeployment(line.steps.at(-1),deploymentRoot)){
    const deployment=_reqQuilboarCycle().closedDeploymentProof({...line,semanticState:line.semanticState??branch},deploymentRoot);
    if(deployment)line.foundationProof={...line.foundationProof,
     steps:line.foundationProof.steps.map((row,index)=>index===line.steps.length-1?{...row,ownedQuilboarDeployment:deployment}:row)};
   }
   if(line.foundationProof){
    const deployment=require('./purchase-trinket-resources').closedDeploymentProof({...line,semanticState:line.semanticState??branch},deploymentRoot);
    if(deployment)line.foundationProof={...line.foundationProof,
     steps:line.foundationProof.steps.map((row,index)=>index===line.steps.length-1?{...row,ownedPurchaseDeployment:deployment}:row)};
   }
 }
 if(requiredBoardSize!=null)for(const line of lines){
   line.requiredBoardSize=requiredBoardSize;
   if(line.foundationProof)line.foundationProof={...line.foundationProof,requiredBoardSize};
 }
 const proofSnapshot={...snapshot,remainingMs,commitmentAvailable:foundation.planContinuity!=='off'||engineLifecycle,legal,cards};
 if(!Number.isFinite(remainingMs)&&!diagnosticOnly){
  for(let index=lines.length-1;index>=0;index--)
   if(lines[index].steps[0]?.kind==='sell'&&!isKnownOwnedShortRefill(lines[index],proofSnapshot))lines.splice(index,1);
  if(best.steps[0]?.kind==='sell'&&!lines.some(line=>line.steps===best.steps)){
   best=root;
   for(const branch of endings)if(lines.some(line=>line.steps===branch.steps)&&better(branch,best))best=branch;
   if(best.steps.length&&!picked.includes(best))picked.unshift(best);
  }
 }
 const portfolio=buildPortfolio?buildCandidatePortfolio({plans:lines.map((line,i)=>({...line,planId:'search-'+i,firstAction:line.steps[0]})),snapshot:proofSnapshot,localPlanId:'search-0',limit:maxLines,deadline,now}):null;
 let outputLines=portfolioMode==='on'?portfolio.plans:buildPortfolio?lines.filter(line=>picked.some(b=>b.steps===line.steps)):lines;
 if(portfolioMode==='on')best=endings.find(branch=>(branch.score>0||!fulfillsBoard(root))&&closed(branch)&&branch.steps===outputLines[0]?.steps)||root;
 if(sevenPillars){
  outputLines=_reqEconomyInvestment().rankGrowthPlans(outputLines,{...snapshot,remainingMs});
  const chosen=outputLines[0],branch=endings.find(b=>b.steps===chosen?.steps);
  if(branch&&closed(branch)&&(chosen.score>0||!fulfillsBoard(root)))best={...branch,score:chosen.score};
 }
 const activationOrder=preferSetBeforeBuff(best,outputLines,endings,root);
 if(activationOrder){
  best=activationOrder.branch;
  outputLines=[activationOrder.line,...outputLines.filter(l=>l!==activationOrder.line)];
 }
 for(const line of outputLines){
  const node=endings.find(branch=>branch.steps===line.steps);
  if(node)linePrefixes.set(line.steps,{node,parentOf,baseline,snapshot});
 }
 const elapsedMs=Object.entries(foundation).some(([k,v])=>k!=='trace'&&v!=='off')?now('turn-plan.end')-startedAt:null;
 const acceptedLine=outputLines.find(line=>line.steps===best.steps),acceptedProof=acceptedLine?.foundationProof;
 const bestClosed=!best.steps.length&&!timedOut?outputLines.filter(l=>l.completion?.closed!==false&&l.steps?.length).sort((a,b)=>b.score-a.score)[0]:null;
 return {...(sevenPillars?{rejections:[...rejected.values()],growthEconomy:outputLines.find(l=>l.steps===best.steps)?.growthEconomy||null}:{}),...(compiledRoutes?{compiledRouteCoverage:{generated:compiledRoutes.plans.length,missingFacts:compiledRoutes.missingFacts}}:{}),...(resourceRouteReports?{resourceRouteReports}:{}),...(acceptedProof?{foundationProof:acceptedProof}:{}),
 ...(acceptedLine?.observedRefillPolicy?{observedRefillPolicy:acceptedLine.observedRefillPolicy,combatObservationBoundary:true}:{}),
 ...(activationOrder?{activationOrder:activationOrder.reason}:{}),
 ...(openingBranch?{orderedOpening:{steps:openingBranch.steps,score:openingBranch.score,scope:'same-search-closed-sequence',
   completion:{closed:!mixedTripleUnobserved(openingBranch),obligations:mixedObligation(openingBranch)},
   resourceOutcome:projectedOutcome(openingBranch),
   ...(mixedTripleUnobserved(openingBranch)?{combatObservationBoundary:true}:{}),
   immediateAlternative:immediateBranch?{steps:immediateBranch.steps,score:immediateBranch.score,
    resourceOutcome:projectedOutcome(immediateBranch)}:null}}:{}),
 ...(rootUpgradeBranch?{rootUpgrade:{action:rootUpgradeBranch.steps[0],cost:rootUpgradeCandidate.cost,tier:rootUpgradeBranch.tier,
   score:rootUpgradeBranch.score,scope:'current-root-upgrade-only',completion:{closed:true},
   resourceOutcome:{gold:rootUpgradeBranch.gold,boardSize:rootUpgradeBranch.board.length,handSize:rootUpgradeBranch.hand.length}}}:{}),
 ...(diagnosticOnly?{diagnosticOnly:true,executable:false,proposedFirstAction:best.steps[0]||null}:{}),
 ...(requiredBoardSize!=null?{requiredBoardSize}:{}),
 ...(debtPrefix&&!diagnosticOnly?{resourcePrefix:debtPrefix}:{}),
 firstAction:diagnosticOnly?null:best.steps[0]||null,steps:best.steps,score:best.score,alternatives,
 initialValue:{total:base,ledgerTotal:baseline?.foundationValuation?.total??null},
 guideContributionPolicy:scoreGuideOpportunity?'legacy-state-potential':'candidate-guidance-only',
 ...(best.admissibleForecast?{admissibleForecast:best.admissibleForecast,forecastBasis:'worst-admissible-state-not-observed-board'}:{}),
 ...(best.undeadPurchaseFloor?{undeadPurchaseFloor:best.undeadPurchaseFloor,board:best.board,combatObservationBoundary:true,
   forecastBasis:'known-shop-body; unknown-owned-aura-excluded'}:{}),
 ...(best.flags?.consumeFloorObservationRequired?{consumeFloorProof:best.flags.consumeFloorObservationRequired,
  forecastBasis:'complete-native-component-floor-not-observed-result'}:{}),
 growthCashoutClosures:best.growthCashoutClosures||[],
 ...(best.scoutPrefixClosures?.length?{scoutPrefixClosures:best.scoutPrefixClosures}:{}),
 combatPresence:mixedTripleUnobserved(best)?{status:'unknown',count:null}:combatPresence(best.board,best.hand),
 lines:diagnosticOnly?outputLines.map(line=>({...line,diagnosticOnly:true,executable:false})):outputLines,
 ...(portfolio?{foundationPortfolio:{...portfolio,mode:portfolioMode}}:{}),
 ...(elapsedMs!=null?{searchReport:{budgetMs,elapsedMs,overrunMs:Math.max(0,elapsedMs-budgetMs),maxMeasuredUnitMs:maxUnitMs,closureReserveMs:closureReserve,
  ...(oneLinePerInput?{firstUsablePlanMs}:{})}}:{}),
  searchStatus:timedOut?'budget_exhausted':!best.steps.length?'no_feasible_candidate'
    :best.boundaryReason?'model_boundary':'complete',
  ...(best.boundaryReason?{boundaryReason:best.boundaryReason}:{}),
  requiredGold:best.requiredGold||0,
  resourceOutcome:projectedOutcome(best),
  ...(mixedTripleUnobserved(best)?{combatObservationBoundary:true,
    tripleResourceObservationRequired:{sourceId:mixedTripleUnobserved(best).sourceId,
      status:mixedTripleUnobserved(best).status,reasons:mixedTripleUnobserved(best).reasons}}:{}),
  completion:{closed:closed(best)&&!mixedTripleUnobserved(best),
    obligations:[...(best.pendingSale?['replace-sold-board-slot']:[]),
      ...(best.pendingFollowUp?['activate-planned-refill']:[]),
      ...(best.flags?.nextPurchaseStats?['buy-minion-to-consume-activation']:[]),
      ...mixedObligation(best)]},
  ...(best.scoutPrefixClosures?.length?{completion:_reqScoutSaleEffect().completion(best.scoutPrefixClosures[0])}:{}),
  estimatedDurationMs:best.durationMs,stateRevision:snapshot.stateRevision??null,
  reason:best.steps.length?`比较${expanded}个可执行短方案：${best.steps.map(a=>a.kind).join('→')}${best.boundaryReason==='golden-play-reward-requires-observation'?'；金色随从打出后需读取奖励，再重新决策':''}`
   :timedOut?`本次${searchStopReason==='node-limit'?'搜索达到展开上限':'计算达到时限'}，尚未得到可完成的后续操作`
   :bestClosed?.steps?.[0]?.kind==='sell'?`比较${outputLines.length}条完整换位方案均为负收益（最优${Number(bestClosed.score.toFixed(2))}），保留当前场面停手`
   :bestClosed?`比较${outputLines.length}条完整方案均无正收益（最优${Number(bestClosed.score.toFixed(2))}），当前停手`
   :'没有正收益且可完成的方案',
  ...(forecastInterruption?{forecastInterruption}:{}),
  expanded,timedOut,searchStopReason,remainingMs,evaluationCache:{entries:evaluations.size,hits:evaluationHits}};
}
const { maybeCapturePlanner } = require('../config/planner-hooks');
function selectBeam(nodes,width,semantic,stateSemantics=false,resourceRoutes=false,sharedLiveCache=null){
 const sorted=[...nodes].sort((a,b)=>b.score-a.score||a.durationMs-b.durationMs);
 // Sorting scalar scores is cheap. Canonicalizing every discarded board was
 // unbounded work after expiry and could keep an inferior duplicate path.
 let canonicalized=0;const canonicalLimit=Math.max(32,width*8);
 const kept=[],seen=new Set(),attempted=new Set(), add=n=>{
  if(!n||attempted.has(n)||kept.length>=width)return;
  attempted.add(n);
  if(stateSemantics&&n.rulesVersion){if(canonicalized>=canonicalLimit)return;canonicalized++;const k=hashSearchState({...n,obligations:[...(n.pendingSale?['replace-sold-board-slot']:[]),
   ...(n.pendingFollowUp?[JSON.stringify(n.pendingFollowUp)]:[]),...(n.pendingEngineDeployments||[]).map(x=>JSON.stringify(x))]},{sharedLiveCache});
   if(seen.has(k))return;seen.add(k);
  }
  kept.push(n);
 };
 if(!semantic&&!resourceRoutes){for(const n of sorted){add(n);if(kept.length>=width)break;}return kept;}
 if(resourceRoutes){const routes=new Set();for(const n of sorted)for(const id of n.resourceRouteHints||[])if(!routes.has(id)){add(n);routes.add(id);}}
 add(sorted[0]);
 // Preserve strategic consequences BEFORE pruning, not merely first-action
 // types after search. No bonus is added and final selection still uses score.
  for(const predicate of [
    n=>n.pendingEngineDeployments?.length,
    n=>n.flags?.nextPurchaseStats,
    n=>n.featureDelta?.retainedHand>0,
    n=>n.featureDelta?.handSlots>0,
   n=>n.featureDelta?.growth>0,
   n=>n.featureDelta?.economy>0,
   n=>n.featureDelta?.tempo>0,
   n=>n.pendingSale,
 ]) add(sorted.find(predicate));
 for(const node of sorted){add(node);if(kept.length>=width)break;}
 return kept;
}
module.exports={planTurn: input => maybeCapturePlanner(planTurn, input), planTurnCore: planTurn,selectBeam,prefixForLine,mixedTripleUnobserved,projectedResourceOutcome,compareClosedHandSales,currentShopCasts,evaluationIdentity};

// Keep the hand body when deploying and liquidating it changes only the
// unspent gold balance of an otherwise identical closed continuation.
function priceUninvestedHandSale(root,branches,closed,stateOf=branch=>branch){
 const heldBodies=new Set(root.hand.filter(e=>e.tags?.CARDTYPE==='MINION').map(e=>e.id)),
  sequenceKey=steps=>steps.map(a=>firstKey(a)+':'+(a.position??'')).join('|'),
  alternatives=new Map(),replacements=new Map();
 if(!heldBodies.size)return replacements;
 for(const branch of branches){
  if(!closed(branch))continue;
  const k=sequenceKey(branch.steps),prior=alternatives.get(k);
  if(!prior||branch.score>prior.score)alternatives.set(k,branch);
 }
 const equal=_modUtil.isDeepStrictEqual,coin=require('./value-ledger').goldUtility(1);
 const projection=(state,spent,gold)=>{
  const {admissibleStateKeys,tripleRewardProjection:reward,...flags}=state.flags;
  const admissibleCount=admissibleStateKeys?.length??0;
  if(admissibleCount>1)return null;
  // Single-world hashes and the pre-play hand count include the spare
  // body. Compare the remaining resources and reward contract directly.
  const normalizedReward=reward?.stage==='golden-play'&&spent!=null
   ?{...reward,capacity:{...reward.capacity,handBeforePlay:reward.capacity.handBeforePlay-1}}
   :reward;
  const hand=state.hand.filter(e=>e.id!==spent).map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
  return makeSearchState({...state,gold,used:[],hand,
   flags:{...flags,admissibleCount,...(normalizedReward?{tripleRewardProjection:normalizedReward}:{})}},{copyValues:false});
 };
 for(const branch of branches){
  if(branch.steps.length<3||!closed(branch))continue;
  const i=branch.steps.findIndex((play,index)=>{
   const sell=branch.steps[index+1];
   return play.kind==='play'&&sell?.kind==='sell'&&play.entityId===sell.entityId&&heldBodies.has(play.entityId);
  });
  if(i<0)continue;
  const alternative=alternatives.get(sequenceKey([...branch.steps.slice(0,i),...branch.steps.slice(i+2)])),
   spent=branch.steps[i].entityId,next=stateOf(branch),prior=alternative&&stateOf(alternative);
  if(!prior||!next||branch.durationMs<=alternative.durationMs||next.gold!==prior.gold+1
   ||Math.abs(branch.score-alternative.score-coin)>=scoreTolerance)continue;
  const before=projection(prior,spent,prior.gold),after=projection(next,null,prior.gold);
  if(!before||!after||!equal(before,after))continue;
  branch.uninvestedHandSale={entityId:spent,unspentGold:1,
   extraMs:branch.durationMs-alternative.durationMs,scoreAdjustment:alternative.score-branch.score};
  branch.score=alternative.score;
  replacements.set(branch,alternative);
 }
 return replacements;
}

function compareClosedHandSales(plan,root,legal){
 const lines=plan.lines.map(line=>({...line})),
  selected=lines.find(line=>line.steps===plan.steps),
  comparisons=priceUninvestedHandSale(root,lines,
   line=>line.completion?.closed&&line.foundationProof?.closed!==false&&!line.completion.obligations?.length,
   line=>prefixForLine(line,line.steps.length)?.node);
 if(!comparisons.size)return plan;
 const compared=lines.map(line=>{
  const {uninvestedHandSale,...row}=line;
  return uninvestedHandSale?{...row,scoreBreakdown:{...row.scoreBreakdown,uninvestedHandSale}}:row;
 });
 const preferred=comparisons.get(selected);
 if(!preferred)return {...plan,lines:compared};
 const {operatingCycle,...rest}=plan;
 return {...rest,...preferred,firstAction:preferred.steps[0],estimatedDurationMs:preferred.durationMs,
  resourceClosure:require('./resource-closure').checkClosure({gold:preferred.resourceOutcome.gold,legal}),
  lines:[preferred,...compared.filter(line=>line.steps!==preferred.steps)]};
}

// When two chosen actions spend the same resources, a fixed set overwrites
// the additive spell on its target. Prefer the already-priced legal set
// first. Its observation boundary stands; replan the spell on the receipt.
function preferSetBeforeBuff(best,lines,endings,root){
 if(best.steps.length!==2)return null;
 const [spell,set]=best.steps,guide=spell.guideSpellExpected,values=set.activation;
 if(spell.kind!=='play'||guide?.scope!=='known-cast-chain'||set.kind!=='activate'
   ||values?.kind!=='set-friendly-stats')return null;
 const cast=lines.find(l=>l.steps.length===1&&l.steps[0].entityId===spell.entityId&&l.steps[0].kind==='play'),
  line=lines.find(l=>l.steps.length===1&&l.steps[0].kind==='activate'
   &&l.steps[0].entityId===set.entityId&&l.steps[0].target===set.target);
 if(!cast||!line||cast.searchStatus!=='complete'||cast.resourceOutcome.gold!==root.gold
   ||line.resourceOutcome.gold!==best.gold||!line.completion?.closed)return null;
 const facts=cast.valueLedger?.facts??[],recipients=guide.recipients??[],
  affected=recipients.find(r=>r.entityId===set.target);
 if(!affected||affected.attack<0||affected.health<0||affected.attack+affected.health<=0
   ||facts.length!==recipients.length||!facts.every(f=>f.sourceId===String(spell.entityId)
     &&f.lifetime==='permanent'&&f.uncertainty==='deterministic'&&/^guide-spell:\d+:permanent-stats$/.test(f.effectId)))return null;
 const fixed=line.board.find(e=>e.id===set.target),last=best.board.find(e=>e.id===set.target);
 if(!fixed||!last||fixed.tags.ATK!==values.attack||fixed.tags.HEALTH!==values.health
    ||last.tags.ATK!==fixed.tags.ATK||last.tags.HEALTH!==fixed.tags.HEALTH)return null;
 const branch=endings.find(b=>b.steps===line.steps);
 return branch&&{line,branch:{...branch,score:line.score},reason:{scope:'current-primary-order; replan after set receipt',
   setEntityId:set.entityId,targetEntityId:set.target,heldSpellEntityId:spell.entityId,
   overwrittenAttack:affected.attack,overwrittenHealth:affected.health}};
}

function matchesFollowUp(followUp,candidate){
 const action=candidate.action;
 if(action.kind!==followUp.kind)return false;
 if(followUp.model==='gem-overflow')return followUp.entityIds.includes(action.entityId)
  &&candidate.action.bloodGemPayoutExpected?.overflow>0;
 if(followUp.model==='shark-sale-native')return action.entityId===followUp.entityId
  &&candidate.removeBoard===followUp.entityId&&candidate.sharkSale===true;
 if(followUp.model==='observed-baller-sale')return action.entityId===followUp.entityId
  &&candidate.removeBoard===followUp.entityId&&typeof candidate.actionForState==='function'
  &&[...(candidate.growthRouteIds||[]),...(action.growthRouteIds||[])].includes('observed-baller-sale');
 if(['held-hooktail-cast','held-spell-engine-cast'].includes(followUp.model))return candidate.forecastGrowthCast===true
   &&candidate.forecastGrowthSource===followUp.sourceEntityId
   &&followUp.entityIds.includes(action.entityId);
 return candidate.forecastActivation===true&&action.entityId===followUp.entityId;
}
