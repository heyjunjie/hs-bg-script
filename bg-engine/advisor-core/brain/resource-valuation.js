'use strict';
// Share current physical input capacity across the existing resource owners.
// No forecast card/target receives input authority from this allocation.
const gems=require('./activation-gem-payout'),spells=require('./activation-spell-payout'),bounty=require('./bounty-supply'),
 {resourcePlayBudget,allocateResourcePlays,checkForecastBudget}=require('./decision-budget'),
 prior=require('./minion-acquisition-native').unnamedAssetValue;
const heroKey=e=>e.kind+':'+e.sourceEntityId;
function includeCounterRewards(result,ctx){
 const rewards=require('./played-minion-resource').projectedRewardValue(ctx),
  castMinionCount=ctx.flags?.projectedCastMinions??0,castCount=ctx.flags?.projectedCastTavernSpells??0,
  copies=ctx.flags?.projectedCastSpellCopies??[];
 if(!rewards.count&&!castMinionCount&&!castCount&&!copies.length)return result;
 const castValue=castCount?require('./hero-resource-plan').randomTavernSpellPrior(castCount):0;
 const castMinionValue=castMinionCount?prior(rewards.count+castMinionCount)-rewards.total:0;
 const quote=result.knownSpellPayout,copyCount=copies.reduce((n,e)=>n+e.count,0),
  copyValue=copies.reduce((n,e)=>n+e.count*require('./nobundo-spell-copy').conditionalOpportunity(e,ctx,ctx.cards??ctx.brain?.cards).value,0);
 return {...result,knownSpellPayout:{...quote,count:quote.count+castMinionCount+castCount+copyCount,
  total:quote.total+rewards.total+castMinionValue+castValue+copyValue,
  ...(rewards.count?{projectedPlayCounterRewards:rewards}:{}),
  ...(castMinionCount?{projectedCastMinions:{count:castMinionCount,total:castMinionValue}}:{}),
  ...(copyCount?{projectedCastSpellCopies:{count:copyCount,total:copyValue}}:{}),
  ...(castCount?{projectedCastCounterRewards:{count:castCount,total:castValue}}:{})}};
}
function priceCurrentResources(context,baseline,{heroResources=[],anonymousMinions=[]}={}){
 const ctx={...context,pendingGemPayout:context.pendingGemPayout??context.flags?.gemPayoutObservationRequired,
  pendingKnownSpellPayout:context.pendingKnownSpellPayout??context.flags?.knownSpellPayoutObservationRequired,
  pendingBountyPayout:context.pendingBountyPayout??context.flags?.bountyPayoutObservationRequired},
  gemPayout=gems.potential(ctx,baseline),heldGems=gems.heldPotential(ctx,baseline),
  knownSpellPayout=spells.potential(ctx,baseline,{gemResources:{held:heldGems,generated:gemPayout}}),
  bountyCast=bounty.potential(ctx,baseline),bountyPrimary=bountyCast.primary??{total:0,status:'unmodeled'},
  heldAbsorption=baseline.localPotential?.find(e=>e.kind==='held-absorption-use')
   ??require('./selection-realization').heldAbsorptionPotential(ctx.board,ctx),
  anonymousQuote=require('./anonymous-minion-value').quote(ctx,anonymousMinions),
  raw={heldGems,gemPayout,knownSpellPayout,bountyCast,bountyPrimary,heldAbsorption,anonymousMinions:anonymousQuote},budget=resourcePlayBudget(ctx,{inputAction:{kind:'play',target:1}}),
  training=ctx.pendingKnownSpellPayout?.expected?.schema==='quilboar-training-prefix/v1'&&knownSpellPayout.count>0,
  counts={heldGems:heldGems.use?.requestedCount??0,gemPayout:gemPayout.count,
   knownSpellPayout:training||knownSpellPayout.materializedCount?0:knownSpellPayout.count,
   bountyResources:bountyCast.count,heldAbsorption:heldAbsorption.count,
   anonymousMinions:anonymousQuote.deployableCount},
  independentTotals=Object.fromEntries(Object.entries(raw).map(([id,q])=>[id,q.total])),
  report={scope:'conditional current resource counts and input allocation; actual arrivals/targets still required',budget,independentTotals,
   actualGainConfirmed:false,executionAuthority:false};
 const heroSpecs=heroResources.flatMap(e=>{
  const kind=e.resourceKind??e.expected?.kind;
  if(!e.generationUse||!['generate-blood-gems','generate-lantern-light'].includes(kind)||!(e.pendingCount>0))return [];
  return [{id:'hero:'+heroKey(e),key:heroKey(e),entry:e,gem:kind==='generate-blood-gems',strength:e.generationUse.bloodGemStats??e.generationUse.currentTierStats}];
 }),heroQuotes={};
 const priceHero=(spec,scoped)=>{
  const use=spec.strength?gems.primaryUseEstimate(scoped,spec.entry.pendingCount,spec.strength,baseline,{gem:spec.gem}):null;
  return {count:spec.entry.pendingCount,total:Math.max(spec.entry.generationUse.quantityValue,use?.value??0),
   quantityValue:spec.entry.generationUse.quantityValue,use,sourceEntityId:spec.entry.sourceEntityId,actualGainConfirmed:false};
 };
 for(const spec of heroSpecs){counts[spec.id]=spec.entry.pendingCount;heroQuotes[spec.key]=priceHero(spec,ctx);independentTotals[spec.id]=heroQuotes[spec.key].total;}
 const heroGem=heroSpecs.length===1&&heroSpecs[0].gem&&counts.gemPayout===0?heroSpecs[0]:null;
 const pendingStrength=ctx.pendingGemPayout?.expected?.bloodGemStats,
  mergeHero=counts.heldGems>0&&heroGem?.strength&&heldGems.strength
   &&['attack','health'].every(k=>heldGems.strength[k]===heroGem.strength[k]),
  mergeGems=!!mergeHero||counts.heldGems>0&&counts.gemPayout>0&&heldGems.strength&&pendingStrength
   &&['attack','health'].every(k=>heldGems.strength[k]===pendingStrength[k]),
  heldCount=counts.heldGems,pendingCount=mergeHero?heroGem.entry.pendingCount:counts.gemPayout;
 if(mergeGems){counts.gemInventory=heldCount+pendingCount;counts.heldGems=counts.gemPayout=0;if(mergeHero)counts[heroGem.id]=0;}
 const targetedMs=resourcePlayBudget(ctx,{inputAction:{kind:'play',target:1}}).perCardMs,
  trainingMs=resourcePlayBudget(ctx,{inputAction:{kind:'play',subOptionCount:2}}).perCardMs,
  inputCostsMs=Object.fromEntries(Object.keys(counts).map(id=>[id,id==='anonymousMinions'?anonymousQuote.budget.perCardMs:id==='bountyResources'?(bountyCast.perCardMs??budget.perCardMs):targetedMs])),
  totalCost=Object.entries(counts).reduce((n,[id,count])=>n+count*inputCostsMs[id],0)+(training?knownSpellPayout.count*trainingMs:0),
  available=budget.known?Math.max(0,budget.remainingMs-600):totalCost,
  jointBounty=counts.bountyResources>0&&(training||Object.entries(counts).some(([id,n])=>id!=='bountyResources'&&n>0));
 if(!mergeGems&&(!budget.known||!jointBounty&&(totalCost<=available||!training&&Object.values(counts).filter(n=>n>0).length<2)))
  return includeCounterRewards({...raw,heroResources:heroQuotes,
   allocation:{...report,status:budget.known?'independent-inputs-fit':'time-unknown',heldOpportunityCost:0}},ctx);
 const memo=new Map();
 for(const [id,count]of Object.entries(counts))if(count>0&&raw[id])memo.set(JSON.stringify([id,Math.min(count,Math.floor(available/inputCostsMs[id])),null]),raw[id]);
 for(const spec of heroSpecs)if(counts[spec.id]>0)memo.set(JSON.stringify([spec.id,Math.min(counts[spec.id],Math.floor(available/inputCostsMs[spec.id])),null]),heroQuotes[spec.key]);
 const quote=(id,limit,adjustment)=>{
  const key=JSON.stringify([id,limit,adjustment]);if(memo.has(key))return memo.get(key);
  const scoped={...ctx,resourcePlayLimit:limit,resourceGemQualityAdjustment:adjustment};let q;
  if(id==='gemInventory'){
   const joint=gems.primaryUseEstimate(scoped,heldCount+pendingCount,heldGems.strength,baseline,{gem:true}),
    held=gems.heldPotential(scoped,baseline),total=Math.max(mergeHero?heroGem.entry.generationUse.quantityValue:0,joint.value-held.total),
    used=Math.max(0,joint.usableCount-held.use.usableCount),current=Math.max(0,joint.currentUseValue-held.use.currentUseValue);
   q={total:held.total+total,held,generated:{...(mergeHero?heroQuotes[heroGem.key]:gemPayout),total,use:{...(mergeHero?heroQuotes[heroGem.key].use:gemPayout.use),usableCount:used,carriedCount:pendingCount-used,
    currentUseValue:current,carryValue:Math.max(0,total-current),value:total,useBudget:joint.useBudget,
    scope:'marginal of one same-strength gem inventory after owned gems; no second baseline or carry floor'}},use:joint};
  }else if(id==='anonymousMinions')q=require('./anonymous-minion-value').quote(ctx,anonymousMinions,{playLimit:limit});
  else if(id.startsWith('hero:'))q=priceHero(heroSpecs.find(s=>s.id===id),scoped);
  else if(id==='bountyResources'){
   // Common callbacks and the first unknown primary share these casts.
   // An unresolved wealth reward cannot borrow another pool's time for its
   // optional later reinvestment; real arrival will replan that branch.
   const priced=bounty.potential({...scoped,...(budget.known?{conditionalRecruitRemainingMs:600+limit*inputCostsMs[id]}:{})},baseline);
   q={...priced,callbackTotal:priced.total,total:priced.total+(priced.primary?.total??0)};
  }else q=id==='heldGems'?gems.heldPotential(scoped,baseline):id==='gemPayout'?gems.potential(scoped,baseline)
   :id==='heldAbsorption'?require('./selection-realization').heldAbsorptionPotential(scoped.board,scoped):spells.potential(scoped,baseline);
  memo.set(key,q);return q;
 };
 const allocate=(available,adjustment=null)=>{
  const pools=Object.entries(counts).filter(([,count])=>count>0).map(([id,count])=>({id,count,costPerPlay:inputCostsMs[id],quote:limit=>quote(id,limit,adjustment)}));
  if(pools.reduce((n,p)=>n+p.count*p.costPerPlay,0)<=available){
   const priced=pools.map(p=>{
    checkForecastBudget(ctx.forecastBudget,'resource-allocation.fit');const q=p.quote(p.count);
    // Inventory exists without casting. Reuse the allocator's equal-value,
    // lower-time choice even when the full requested window would fit.
    const zero=p.id==='bountyResources'?p.quote(0):null,
     keep=zero&&Math.abs(q.total-zero.total)<=1e-9?{count:0,quote:zero}:{count:p.count,quote:q};
    checkForecastBudget(ctx.forecastBudget,'resource-allocation.fitted');return {...p,...keep};
   }),quotes=Object.fromEntries(priced.map(p=>[p.id,p.quote]));
   return {quotes,total:Object.values(quotes).reduce((n,q)=>n+q.total,0),used:priced.reduce((n,p)=>n+p.count,0),cost:priced.reduce((n,p)=>n+p.count*p.costPerPlay,0),
    allocations:Object.fromEntries(priced.map(p=>[p.id,p.count]))};
  }
  return allocateResourcePlays(pools,available,{forecastBudget:ctx.forecastBudget});
 };
 const base=allocate(available),result={...raw,...base.quotes,heroResources:{...heroQuotes}};
 for(const spec of heroSpecs)if(base.quotes[spec.id]){result.heroResources[spec.key]=base.quotes[spec.id];delete result[spec.id];}
 if(mergeGems){result.heldGems=base.quotes.gemInventory.held;
  if(mergeHero)result.heroResources[heroGem.key]=base.quotes.gemInventory.generated;else result.gemPayout=base.quotes.gemInventory.generated;
  delete result.gemInventory;}
 if(base.quotes.bountyResources){const q=base.quotes.bountyResources;result.bountyCast={...q,total:q.callbackTotal};
  result.bountyPrimary=q.primary??{total:0,status:'unmodeled'};delete result.bountyResources;}
 let selected=base,usedTraining=0,qualityAdjustment=null;
 if(training){
  // Training and the gems it improves consume the SAME window. Attribute
  // only the change from the unmodified optimum to the modifier owner.
  let best=base.total+knownSpellPayout.quantityValue;
  for(let used=1;used<=Math.min(knownSpellPayout.count,Math.floor(available/trainingMs));used++)for(let attack=0;attack<=used;attack++){
   const delta={attack,health:used-attack},variant=allocate(available-used*trainingMs,delta),
    total=variant.total+prior(knownSpellPayout.count-used);
   if(total>best+1e-9){best=total;selected=variant;usedTraining=used;qualityAdjustment=delta;}
  }
  const increment=usedTraining?Math.max(0,best-base.total):0;
  result.knownSpellPayout={...knownSpellPayout,total:Math.max(knownSpellPayout.quantityValue,increment),trainingUse:{...knownSpellPayout.trainingUse,
   value:increment,beforeUse:base.total,afterUse:base.total+increment,usedTrainingCount:usedTraining,
   ...(qualityAdjustment?{after:{attack:ctx.bloodGemStats.attack+qualityAdjustment.attack,health:ctx.bloodGemStats.health+qualityAdjustment.health}}:{}),
   scope:'shared physical window: modifier gain over the unmodified resource allocation, including its input opportunity cost'}};
 }
 if(anonymousMinions.length)result.anonymousMinions=selected.quotes.anonymousMinions??anonymousQuote;
 return includeCounterRewards({...result,allocation:{...report,status:budget.known?'allocated':'allocated-time-unknown',physicalPlays:budget.known?selected.used+usedTraining:null,
  conditionalPlays:selected.used+usedTraining,
  elapsedMs:budget.known?selected.cost+usedTraining*trainingMs:null,availableMs:budget.known?available:null,inputCostsMs,trainingMs,
  allocations:selected.allocations,usedTraining,qualityAdjustment,baseAllocations:base.allocations,mergedGemInventory:!!mergeGems,
  heldOpportunityCost:Math.max(0,heldGems.total-result.heldGems.total),quotes:memo.size}},ctx);
}
module.exports={priceCurrentResources,heroKey};
