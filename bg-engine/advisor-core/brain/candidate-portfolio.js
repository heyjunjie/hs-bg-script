'use strict';
const {createHash}=require('crypto');
const score=p=>typeof p.score==='number'?p.score:p.score?.total;
function validateClosedPrefix(plan,snapshot={},limits={}){
 const reasons=[],steps=plan.steps||plan.primitiveSteps||[],proof=plan.foundationProof;
 // Production search already owns depth and time. Applying another fixed
 // six-step limit here discarded paid, closed operating plans found at depth eight.
 if(!steps.length||limits.maxSteps!=null&&steps.length>limits.maxSteps)reasons.push('PRIMITIVE_STEP_LIMIT');
 const unknownTime=!Number.isFinite(snapshot.remainingMs)||snapshot.recruitTimeAssumed===true,
  destructive=steps[0]?.kind==='sell'||steps[0]?.sacrificesFriendly===true,
  contract=require('./turn-plan-contract'),
  unknownTimeAllowed=unknownTime&&(!destructive||contract.isKnownOwnedShortRefill(plan,snapshot)),
  duration=plan.estimatedDurationMs??plan.durationMs;
 if(!Number.isFinite(duration)||(unknownTime?!unknownTimeAllowed||duration>contract.UNKNOWN_RECRUIT_ACTION_LIMIT_MS
  :duration+600>snapshot.remainingMs))reasons.push('TIME_INSUFFICIENT');
 if(!proof||proof.steps?.length!==steps.length)return {eligible:false,reasons:[...reasons,'MISSING_FACT']};
 const requiredBoardSize=snapshot.requiredBoardSize??null;
 if(requiredBoardSize!=null&&(!Number.isSafeInteger(requiredBoardSize)||requiredBoardSize<0
   ||requiredBoardSize>proof.boardMax||proof.requiredBoardSize!==requiredBoardSize
   ||plan.requiredBoardSize!==requiredBoardSize||plan.resourceOutcome?.boardSize<requiredBoardSize))reasons.push('UNSETTLED_OBLIGATION');
 const scoutPrefix=require('./scout-sale-effect').coversSale(plan,snapshot,snapshot.legal,snapshot.cards);
 const admissible=require('./engine-transition').completeAdmissiblePrefix(plan);
 const purchaseDeployment=require('./purchase-trinket-resources').hasClosedDeploymentProof(
  steps.at(-1),snapshot,proof.steps.at(-1),plan);
 const undeadPurchaseFloor=plan.undeadPurchaseFloor&&require('./undead-player-bonus').hasClosedPurchaseFloor(plan,snapshot);
 if(plan.undeadPurchaseFloor&&!undeadPurchaseFloor)reasons.push('UNSETTLED_OBLIGATION');
 if(!Number.isInteger(proof.boardMax)||!Number.isInteger(proof.handMax))reasons.push('MISSING_FACT');
 let gold=proof.initial?.gold,board=proof.initial?.boardSize,hand=proof.initial?.handSize,debt=0,settledSlots=0;
 if(![gold,board,hand].every(Number.isFinite))reasons.push('MISSING_FACT');
 for(let i=0;i<steps.length;i++){
  const step=steps[i],row=proof.steps[i];
  if(!Number.isFinite(row.cost)||!Number.isFinite(row.gainGold)||row.cost<0||row.cost>gold)reasons.push('INSUFFICIENT_GOLD_PREFIX');
  if(row.gold!==gold-row.cost+row.gainGold)reasons.push('RESOURCE_MISMATCH');
  if(!Number.isInteger(row.boardSize)||!Number.isInteger(row.handSize)||row.boardSize<0||row.handSize<0||row.boardSize>proof.boardMax||row.handSize>proof.handMax)reasons.push('CAPACITY_PREFIX');
  if(row.mergedBoardSlots){
   const merge=step.tripleExpected||require('./find-third-copy').mergeProjection(step),
    direct=merge?.stage==='acquisition'&&['buy','heroPower'].includes(step.kind)?[merge]:[],
    native=(row.nativeGeneratedTripleProjections||[]).filter(p=>p.stage==='acquisition'&&p.generation),
    owned=[...direct,...native].flatMap(p=>(p.owned||[]).filter(e=>e.zone==='PLAY'));
   if(Number.isInteger(row.mergedBoardSlots)&&row.mergedBoardSlots>0
    &&row.mergedBoardSlots===new Set(owned.map(e=>e.id)).size)
    settledSlots+=row.mergedBoardSlots;
   else reasons.push('RESOURCE_MISMATCH');
  }
  debt=Math.max(0,proof.initial.boardSize-row.boardSize-settledSlots);
  if(debt===1&&(plan.growthCashoutClosures||[]).some(p=>require('./funded-activation').validClosure(p,steps,proof.steps,i))){settledSlots++;debt=0;}
  if(debt===1&&i===0&&scoutPrefix){settledSlots++;debt=0;}
  if(row.known!==true&&!(row.known==='bounded'&&admissible)
   &&!((purchaseDeployment||undeadPurchaseFloor)&&i===steps.length-2&&row.known==='bounded')
   &&(i<steps.length-1||debt>0))reasons.push('UNMODELED_EFFECT');
  gold=row.gold;board=row.boardSize;hand=row.handSize;
 }
 const mixedTerminal=!debt&&requiredBoardSize==null&&proof.closed===false&&proof.preMergeClosed===true
  &&!!plan.tripleResourceObservationRequired
  &&Array.isArray(plan.completion?.obligations)&&plan.completion.obligations.length===1
  &&plan.completion.obligations[0]==='observe-mixed-triple-merge-and-reward'
  &&plan.resourceOutcome?.capacityDeterministic===false
  &&plan.resourceOutcome?.gold===gold&&plan.resourceOutcome?.boardSize===null&&plan.resourceOutcome?.handSize===null
  &&plan.resourceOutcome?.beforeMerge?.boardSize===board&&plan.resourceOutcome?.beforeMerge?.handSize===hand;
 if(debt||!mixedTerminal&&(proof.closed!==true||plan.completion?.obligations?.length&&!scoutPrefix))reasons.push('UNSETTLED_OBLIGATION');
 if(!mixedTerminal&&['gold','boardSize','handSize'].some((k,i)=>plan.resourceOutcome?.[k]!==[gold,board,hand][i]))reasons.push('RESOURCE_MISMATCH');
 if(steps[0]?.kind==='sell'&&!snapshot.commitmentAvailable)reasons.push('COMMITMENT_UNAVAILABLE');
 if(snapshot.legal&&!snapshot.legal.some(a=>require('../actions').matchesLegalAction(steps[0],a)))reasons.push('NO_LEGAL_TARGET');
 return {eligible:!reasons.length,reasons:[...new Set(reasons)]};
}
function planFamily(plan){
 if(plan.steps?.[0]?.kind==='techUp')return 'tier_up';
 if(plan.steps?.some(s=>s.kind==='sell'))return 'slot_cycle';
 // Typed owned resource payouts can have zero economy component while their
 // value belongs to acquisition/triple/conditional ledgers. Keep one such
 // alternative rather than filling every slot with near-identical buys.
 if(plan.tripleResourceObservationRequired||plan.steps?.some(s=>s.darkDiscoveryExpected||s.findThirdExpected||s.heroIncomeExpected||s.digProgressExpected
   ||s.minionAcquisitionExpected||s.rallyResourceExpected||s.knownSpellPayoutExpected||s.bloodGemPayoutExpected))return 'resource_setup';
 if(plan.scoreBreakdown?.growth>0||plan.score?.scaling>0)return 'growth_cashout';
 if(plan.scoreBreakdown?.economy>0||plan.score?.economy>0)return 'resource_setup';
 if(plan.steps?.some(s=>s.kind==='refresh'))return 'bounded_roll';
 return 'tempo';
}
function semanticKey(plan){return JSON.stringify({steps:(plan.steps||[]).map(s=>({kind:s.kind,entityId:s.entityId,target:s.target??null,position:s.position??null,subOptionIndex:s.subOptionIndex??null})),resources:plan.resourceOutcome});}
function buildCandidatePortfolio({plans=[],snapshot={},limit=8,deadline=Infinity,now=()=>require('perf_hooks').performance.now(),localPlanId=null}={}){
 limit=Math.min(8,Math.max(0,limit));const eligible=[],rejected=[],seen=new Set();
 const reject=(p,reasons)=>{
  const a=p.steps?.[0]||p.firstAction;
  rejected.push({planId:p.planId,reasons,...(a?{firstAction:{kind:a.kind,entityId:a.entityId,
   target:a.target??null,subOptionIndex:a.subOptionIndex??null,
   ...(Number.isInteger(a.position)?{position:a.position}:{}),
   ...((a.magneticExpected?.host?.id??a.magneticHostId)!=null
    ?{magneticHostId:a.magneticExpected?.host?.id??a.magneticHostId}:{})}}:{})});
 };
 // The producer deadline limits new exploration, not the validity of an
 // already computed alternative. This bounded pure pass still checks every
 // current input/resource/time proof; it never runs a provider or transition.
 const bounded=plans.slice(0,64),local=plans.find(p=>p.planId===localPlanId);
 if(local&&!bounded.includes(local))bounded[63]=local;
 for(const p of plans)if(!bounded.includes(p))reject(p,['PORTFOLIO_EVALUATION_LIMIT']);
 for(const p of bounded){const check=validateClosedPrefix(p,snapshot);if(!check.eligible){reject(p,check.reasons);continue;}const key=semanticKey(p);if(seen.has(key)){reject(p,['DUPLICATE_SEMANTICS']);continue;}seen.add(key);eligible.push({...p,planFamily:planFamily(p)});}
 eligible.sort((a,b)=>(score(b)??-Infinity)-(score(a)??-Infinity));const chosen=[],families=new Set();const add=p=>{if(p&&!chosen.includes(p)&&chosen.length<limit){chosen.push(p);families.add(p.planFamily);}};
 add(eligible.find(p=>p.planId===localPlanId));for(const p of eligible)if(!families.has(p.planFamily))add(p);for(const p of eligible)add(p);
 for(const p of eligible)if(!chosen.includes(p))reject(p,['PORTFOLIO_LIMIT']);
 return {plans:chosen,rejected,coverage:{generated:plans.length,eligible:eligible.length,retained:chosen.length,families:[...families]},candidateSetHash:createHash('sha256').update(JSON.stringify(chosen.map(semanticKey))).digest('hex')};
}
function validateFoundationAction(action,plans,snapshot){
 const matching=(plans||[]).filter(p=>{const first=p.steps?.[0]||p.firstAction;return first&&['kind','entityId','target','position','subOptionIndex'].every(k=>(first[k]??null)===(action?.[k]??null));});
 for(const plan of matching){const check=validateClosedPrefix(plan,snapshot);if(check.eligible)return {ok:true,plan,reasons:[]};}
 return {ok:false,plan:null,reasons:matching.length?[...new Set(matching.flatMap(p=>validateClosedPrefix(p,snapshot).reasons))]:['MISSING_FACT']};
}
module.exports={validateFoundationAction,buildCandidatePortfolio,validateClosedPrefix,planFamily,semanticKey};
