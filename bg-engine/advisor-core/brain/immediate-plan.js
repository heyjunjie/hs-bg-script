'use strict';

// Current, modeled combat gain only. Purchase/refresh utility and future growth
// are deliberately absent. This is a comparison, never execution permission.
function immediateCombat(plan, before = null) {
 const unknown=reason=>({status:'unknown',reason});
 if(!plan)return unknown('plan-missing');
 if(plan.immediateCombat?.status==='known'){
  const e=plan.immediateCombat;
  return ['tempo-heuristic','board-stats'].includes(e.unit)&&Number.isFinite(e.value)
   &&Number.isFinite(e.riskIncrease)?{...e}:unknown('invalid-current-evidence');
 }
 const steps=plan.steps||[];
 // A refresh ends at an observation boundary; the new shop is not a gain.
 if(steps.length===1&&steps[0].kind==='refresh')
  return {status:'known',unit:'tempo-heuristic',value:0,riskIncrease:0,source:'refresh-observation-boundary'};
 if(plan.completion?.closed!==true||plan.completion.obligations?.length
   ||plan.foundationProof?.closed===false||!['complete','no_feasible_candidate'].includes(plan.searchStatus))
  return unknown('current-effects-not-closed');
 if(!steps.length&&plan.searchStatus==='no_feasible_candidate'&&plan.score===0)
  return {status:'known',unit:'tempo-heuristic',value:0,riskIncrease:0,source:'completed-zero'};
 if(plan.admissibleForecast){const e=plan.admissibleForecast;
  return require('../data/admissible-prefix').completeAdmissiblePrefix(plan)&&Number.isFinite(e.minimumImmediateDelta)&&Number.isFinite(e.maximumRiskIncrease)
   ?{status:'known',unit:'tempo-heuristic',value:e.minimumImmediateDelta,riskIncrease:e.maximumRiskIncrease,
    source:'admissible-immediate-lower-bound',actualGainConfirmed:false}:unknown('admissible-current-bound-incomplete');
 }
 const b=plan.scoreBreakdown;
 if(Number.isFinite(b?.tempo)&&!(b.unknown||[]).some(x=>/^(effect-|activation-|pool-)/.test(x)))
  return {status:'known',unit:'tempo-heuristic',value:b.tempo+(Number.isFinite(b.nextEndTurn)?b.nextEndTurn:0),
   nextEndTurn:b.nextEndTurn??0,riskIncrease:Math.max(0,b.risk||0),source:'attributed-terminal-tempo'};
 return immediateBoardStats(plan,before);
}
function immediateBoardStats(plan,before){
 const unknown=reason=>({status:'unknown',reason});
 if(plan?.completion?.closed!==true||plan.completion.obligations?.length||plan.foundationProof?.closed===false
  ||!['complete','no_feasible_candidate'].includes(plan.searchStatus))return unknown('current-effects-not-closed');
 if(!Array.isArray(before)||!Array.isArray(plan.board))return unknown('current-attribution-missing');
 const stats=board=>board.reduce((sum,e)=>{
  const a=e.tags?.ATK??e.attack,h=e.tags?.HEALTH??e.health;
  return Number.isFinite(a)&&Number.isFinite(h)?sum+a+h:NaN;
 },0);
 const value=stats(plan.board)-stats(before);
 // Plain stat units cannot price losing a shield, venom or other keywords.
 const lostKeyword=before.some(e=>['DIVINE_SHIELD','POISONOUS','VENOMOUS','REBORN','WINDFURY','TAUNT']
  .some(k=>e.tags?.[k]&&!plan.board.some(n=>(n.id??n.entityId)===(e.id??e.entityId)&&n.tags?.[k])));
 if(!Number.isFinite(value)||lostKeyword)return unknown('stats-or-keywords-not-comparable');
 if(plan.admissibleForecast){const e=plan.admissibleForecast;
  return require('../data/admissible-prefix').completeAdmissiblePrefix(plan)&&Number.isFinite(e.minimumStatDelta)&&e.maximumRiskIncrease===0
   ?{status:'known',unit:'board-stats',value:e.minimumStatDelta,riskIncrease:0,source:'admissible-stat-lower-bound',actualGainConfirmed:false}
   :unknown('admissible-stat-bound-incomplete');
 }
 return {status:'known',unit:'board-stats',value,riskIncrease:0,source:'modeled-board-stat-delta'};
}

function compareImmediatePlans(chosen,local,before=null){
 let next=immediateCombat(chosen,before),prior=immediateCombat(local,before);
 // Zero current gain from refresh is the same zero in either scale.
 if(prior.source==='refresh-observation-boundary'&&next.status==='known')prior.unit=next.unit;
 if(next.status==='known'&&prior.status==='known'&&next.unit!==prior.unit){
  // Dedicated and ordinary searches can expose different score components.
  // Compare their actual closed boards in one unit, never scalar heuristics
  // against raw attributes. Unpriced keyword losses keep the comparison open.
  const a=immediateBoardStats(chosen,before),b=immediateBoardStats(local,before);
  if(a.status==='known'&&b.status==='known'){next=a;prior=b;}
 }
 const known=next.status==='known'&&prior.status==='known'&&next.unit===prior.unit;
 const nonRegret=known&&next.riskIncrease<=prior.riskIncrease&&next.value+1e-6>=prior.value;
 return {status:known?'compared':'unknown',nonRegret,preferred:nonRegret&&next.value>0,
  basis:'current-combat-only',chosen:next,local:prior};
}
function selectImmediateSurvival(plan,{board,remainingMs,pressured}){
 if(!pressured)return {plan,status:'not-pressured'};
 if(plan.combatRerank&&!plan.combatRerank.skipped)return {plan,status:'retain-complete-combat-comparison'};
 const same=(a,b)=>JSON.stringify(a||[])===JSON.stringify(b||[]);
 const local=plan.lines?.find(l=>same(l.steps,plan.steps))||plan;
 const ranked=(plan.lines||[]).map(line=>({line,comparison:compareImmediatePlans(line,local,board)}))
  .filter(({line,comparison})=>comparison.preferred&&Number.isFinite(remainingMs)
    &&Number.isFinite(line.estimatedDurationMs??line.durationMs)
    &&(line.estimatedDurationMs??line.durationMs)+600<=remainingMs)
  ;
 // Each candidate was compared with the original plan. Compare finalists
 // with each other as well: their original comparisons may use different
 // units, so sorting those scalar values would undo the normalization.
 let chosen=null;
 for(const candidate of ranked){
  if(!chosen){chosen=candidate;continue;}
  const pair=compareImmediatePlans(candidate.line,chosen.line,board);
  if(pair.preferred&&(pair.chosen.value>pair.local.value+1e-6
    ||candidate.line.score>chosen.line.score))chosen=candidate;
 }
 if(!chosen||same(chosen.line.steps,plan.steps))return {plan,status:'retain-current-plan'};
 return {status:'current-combat-before-future-value',comparison:chosen.comparison,
  plan:{...plan,...chosen.line,firstAction:chosen.line.steps[0],
    estimatedDurationMs:chosen.line.estimatedDurationMs??chosen.line.durationMs}};
}
// A known free quality increase can tie waiting when no gems are held and
// survival gives future uses zero weight. Compare completed current lines;
// never fabricate positive score or consume a scarce Choose One charge.
function selectFreeQualityProgress(plan,ctx,remainingMs){
 const equal=require('node:util').isDeepStrictEqual;
 if(!Number.isFinite(remainingMs)||remainingMs<=0||!ctx.bloodGemStats)return null;
 for(const line of plan?.lines||[]){
  const action=line.steps?.[0],proof=line.foundationProof,state=line.semanticState,
   expected=action?.resourceGrowthExpected?.quilboar;
  if(line.steps?.length!==1||line.score!==0||line.completion?.closed!==true
    ||line.completion.obligations?.length||line.diagnosticOnly||line.executable===false
    ||action?.kind!=='play'||action.target!=null||action.sacrificesFriendly
    ||!proof?.closed||proof.steps?.length!==1||proof.steps[0].known!==true||proof.steps[0].cost!==0
    ||!Number.isFinite(line.durationMs)||line.durationMs>6000||line.durationMs+600>remainingMs
    ||!state||state.gold!==ctx.gold||state.rawHealth!==ctx.rawHealth||state.armor!==ctx.armor
    ||!equal(state.board,ctx.board)||!equal(state.trinkets,ctx.trinkets)
    ||!equal(state.heroPowers,ctx.heroPowers)||!equal(state.shop,ctx.shop)
    ||!equal(state.questEntities??[],ctx.questEntities??[])||!equal(state.questRewardEntities??[],ctx.questRewardEntities??[])
    ||!equal(state.deity??null,ctx.deity??null))continue;
  const source=ctx.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
  if(!source||source.tags?.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='HAND'
    ||!['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)
    ||!equal(state.hand,ctx.hand.filter(e=>e.id!==source.id)))continue;
  if(expected?.scope!=='known-choose-one-growth'||expected.playerId!==ctx.playerId
    ||expected.sourceEntityId!==source.id||expected.sourceCardId!==source.cardId
    ||expected.counterUpdates?.length!==0||expected.unknownCounterConsumption?.length!==0
    ||expected.generated?.length!==0||expected.sources?.length!==0||expected.recipients?.length!==0
    ||!equal(expected.gemStrength?.before,ctx.bloodGemStats)
    ||!equal(expected.gemStrength?.after,state.bloodGemStats))continue;
  const before=ctx.bloodGemStats,after=state.bloodGemStats;
  if(![before.attack,before.health,after.attack,after.health].every(n=>Number.isSafeInteger(n)&&n>=0)
    ||after.attack<before.attack||after.health<before.health
    ||after.attack===before.attack&&after.health===before.health)continue;
  return {...plan,...line,firstAction:action,estimatedDurationMs:line.durationMs,
    searchStatus:plan.timedOut?plan.searchStatus:'complete',
    resourceProgress:{scope:'zero-score-tie-only; current-free-quality-without-other-resource-loss',
      before:{...before},after:{...after},scoreUnchanged:true}};
 }
 return null;
}
module.exports={immediateCombat,compareImmediatePlans,selectImmediateSurvival,selectFreeQualityProgress};
