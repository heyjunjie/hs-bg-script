'use strict';

const finite = value => Number.isFinite(value) ? value : null;
// Shared money weight; callers choose whether an input is observed balance
// or a conditional delta. This helper alone makes neither claim.
const goldUtility=amount=>Number.isFinite(amount)?Number((amount*0.1).toFixed(8)):null;

function legacyLedger(events = [], { sourceComplete = false } = {}) {
  const facts = new Map(), conflicts = [];
  for (const event of events) {
    if (!event || typeof event.effectId !== 'string' || !event.effectId
      || typeof event.sourceId !== 'string' || !event.sourceId
      || typeof event.phase !== 'string' || !event.phase) {
      conflicts.push('event-identity-incomplete');
      continue;
    }
    const key = [event.sourceId, event.targetId ?? '', event.effectId,
      event.phase, event.lifetime ?? 'unknown'].join(':');
    const fact = { key, sourceId: event.sourceId, targetId: event.targetId ?? null,
      effectId: event.effectId, phase: event.phase,
      lifetime: event.lifetime ?? 'unknown', cost: finite(event.cost),
      benefit: finite(event.benefit),
      uncertainty: event.uncertainty ?? 'unverified' };
    if (facts.has(key)) {
      if (JSON.stringify(facts.get(key)) !== JSON.stringify(fact)) conflicts.push(key);
      continue;
    }
    facts.set(key, fact);
  }
  return { facts: [...facts.values()], conflicts,
    complete: sourceComplete === true && conflicts.length === 0 && [...facts.values()].every(fact =>
      fact.uncertainty === 'confirmed' || fact.uncertainty === 'deterministic') };
}

// Terminal board stats already contain permanent buffs. The ledger describes
// why a delta happened; it must not add that same buff a second time.
function evaluatePlanDelta(before, after, ledger, context = {}) {
  const prior = finite(before?.total ?? before);
  const next = finite(after?.total ?? after);
  if (prior == null || next == null) return { status: 'unavailable',
    reason: 'terminal-valuation-missing', total: null };
  const terminalDelta = next - prior;
  const realized = (ledger?.facts || []).filter(fact => fact.lifetime === 'permanent'
    && fact.uncertainty === 'confirmed');
  const potential = (ledger?.facts || []).filter(fact => fact.phase === 'future'
    && fact.uncertainty === 'deterministic' && Number.isFinite(fact.benefit));
  const completeAxes = context.keyCardPresent === true
    && context.resourcePresent === true && context.payoffPresent === true;
  const horizon = Number.isFinite(context.horizon) ? Math.max(0,Math.min(3,context.horizon)) : 0;
  const optionCap = Number.isFinite(context.optionCap) ? Math.max(0,context.optionCap) : 0;
  const futurePotential = completeAxes ? Math.min(optionCap,
    potential.reduce((sum,fact)=>sum+Math.max(0,fact.benefit),0)*horizon) : 0;
  return { status: ledger?.conflicts?.length ? 'audit-conflict' : 'heuristic',
    terminalDelta, realizedEventCount: realized.length,
    futurePotential, total: terminalDelta + futurePotential,
    unavailable: ledger?.complete ? [] : ['ledger-incomplete'] };
}

function buildValueLedger(start, transition = {}, plan = {}, context = {}) {
  if (Array.isArray(start) || start === undefined) return legacyLedger(start, transition);
  const entries = new Map(), conflicts = [];
  for (const e of transition.events || []) {
    if (!e || !['eventId','component','timing','actualOrPotential','source','evidence'].every(k => typeof e[k] === 'string' && e[k])) { conflicts.push('incomplete-event'); continue; }
    const key = JSON.stringify([e.eventId,e.component,e.timing,e.actualOrPotential]);
    const fact = {...e, weightVersion: context.weightVersion || null};
    if (entries.has(key) && JSON.stringify(entries.get(key)) !== JSON.stringify(fact)) conflicts.push(key);
    else entries.set(key, fact);
  }
  return {entries:[...entries.values()], conflicts, before:finite(start?.total), after:finite(transition.nextState?.total), weightVersion:context.weightVersion || null, estimatedDurationMs:finite(plan.estimatedDurationMs)};
}
function evaluatePlanFromLedger(ledger, config = {}) {
  if (ledger.conflicts.length || ledger.before === null || ledger.after === null) return {status:'unavailable',total:null};
  const terminalDelta = ledger.after - ledger.before;
  // Terminal valuation already owns realized resources; entries explain, never re-add them.
  const timeCost = Number.isFinite(config.timeWeight) && config.timeWeight >= 0 && ledger.estimatedDurationMs !== null ? config.timeWeight * ledger.estimatedDurationMs : 0;
  const shopOptionValue=ledger.shopOption?.value??0;
  return {status:'heuristic',terminalDelta,timeCost,total:terminalDelta-timeCost+shopOptionValue,weightVersion:ledger.weightVersion,
    ...(ledger.shopOption?{shopOptionValue}:{})};
}
module.exports = { buildValueLedger, evaluatePlanDelta, evaluatePlanFromLedger };

// Each terminal feature has one owner. These are utility estimates, not combat odds.
function terminalValuation(value,context={}) {
 const version='foundation-terminal/v19';const components=[];
 const add=(component,n,source,actualOrPotential,timing)=>{
  const deferred=context.prioritizeCurrentCombat&&(timing==='future'||timing==='next-own-turn-start');
  components.push({component,value:deferred?0:Number.isFinite(n)?n:null,source,weightVersion:version,actualOrPotential,timing,
   evidence:deferred?'deferred-for-current-combat':'observed-state-with-heuristic-weight'});
 };
 add('tempo',value.tempo,'board-value:body-and-combat-effects','actual','combat');
 // A validated current-amount end trigger prices this next combat only. It
 // neither requires future route assembly nor inherits the growth horizon.
 add('nextEndTurn',value.nextEndTurn??0,'board-value:current-amount-next-end-only','potential','next-end-of-turn');
 add('futureEndTurn',value.futureEndTurn??0,'board-value:conditional-later-turn-growth','potential','future');
 add('futureTurnStart',value.futureTurnStart??0,'board-value:scheduled-primary-on-retained-roster','potential','next-own-turn-start');
 add('endTurnResources',value.endTurnResources??0,'end-turn-cycle:current-input-conditional-assets-and-opportunity-cost','potential','next-end-of-turn');
 add('deityAsset',value.deityAsset??0,'owned-deity:current-stored-asset-conditional-on-awakening','potential','future');
 const capped=n=>context.completeAxes?n:Math.max(-0.5,Math.min(0.5,n));
 const future=(component,horizon=1)=>{
   const entries=(value.localPotential||[]).filter(e=>e.component===component
     &&e.certainty==='conditional-opportunity'&&e.actualGainConfirmed===false
     &&Number.isFinite(e.value)&&e.value>0&&e.basis);
   const attributed=entries.reduce((sum,e)=>sum+e.value,0),raw=value[component];
   // The entry is a share of this feature, not a second source of value.
   // Unattributed estimates retain their old bound; route-name readiness
   // cannot certify other components or freeze a child node's local loop.
   const bound=Number.isFinite(raw)?Math.min(Math.max(0,raw),attributed):0;
   const local=bound*horizon,remainder=capped((raw-bound)*horizon);
   add(component,local+remainder,'board-value:component-local-conditional-potential','potential','future');
   components[components.length-1].attribution={local,remainder,entries};
 };
 future('growth',Math.max(0,Math.min(3,value.growthHorizon||0)));
 future('economy');future('combo');
 add('risk',-value.risk,'board-value:risk','potential','combat');
 add('composition',capped(context.composition),'comp-guide:assembly-option','potential','future');
 add('handSlots',context.handSlots,'hand-slot-value:capacity-option','potential','recruit');
 add('retainedHand',context.retainedHand??0,'deployment-opportunity:current-owned-retained-increments','potential','future');
 add('acquisition',context.acquisition??0,'minion-acquisition:unnamed-card-conditional-asset','potential','future');
 add('gemPayout',context.gemPayout??0,'gem-payout:current-primary-use-conditional-asset','potential','future');
 add('heldGems',context.heldGems??0,'owned-current-gem-inventory:conditional-primary-use','potential','future');
 add('combatQuality',context.combatQuality??0,'current-combat-quality:incremental-held-gem-use-after-one-conditional-trigger','potential','next-combat');
 add('knownSpellPayout',context.knownSpellPayout??0,'known-spell-production:conditional-printed-primary-use','potential','future');
 add('freeRefresh',context.freeRefresh??0,'observed-free-refresh:conditional-roll-opportunity','potential','recruit');
 add('aberrationPayout',context.aberrationPayout??0,'aberration-payout:unnamed-current-arrival-asset','potential','future');
 add('bountyCast',context.bountyCast??0,'bounty-production:current-common-cast-conditional-growth','potential','recruit');
 add('bountyPrimary',context.bountyPrimary??0,'bounty-production:quantity-asset-or-bounded-first-primary-use','potential','recruit');
 add('chestResource',context.chestResource??0,'current-chest:timed-unnamed-golden-resource-asset','potential','future');
 add('shopRaceBuff',context.shopRaceBuff??0,'eonar:witnessed-permanent-shop-increment','potential','future');
 add('conditionedOpportunity',context.conditionedOpportunity??0,'conditioned-recruit-opportunity:bound-policy-asset','potential','future');
 // Placement is a first-class terminal objective; only present when the
 // placement experiment is enabled, so the default ledger is unchanged.
 if(Number.isFinite(context.placement)) add('placement',context.placement,'placement-value:expected-placement','potential','future');
 if(Number.isFinite(context.winCondition)) add('winCondition',context.winCondition,'win-condition:route-alignment','potential','future');
 add('gold',goldUtility(context.gold),'observed-gold:legacy-0.1-cost-weight','actual','recruit');
 return {components,weightVersion:version,complete:components.every(e=>e.value!==null),total:components.some(e=>e.value===null)?null:components.reduce((n,e)=>n+e.value,0),unknown:value.unknown||[],quality:'heuristic-not-calibrated'};
}
module.exports.terminalValuation=terminalValuation;
module.exports.goldUtility=goldUtility;

// Offline ablation of this SAME terminal evaluator. Current board, the next
// end-turn trigger, money and capacity remain; remote/route potentials do not.
// This is a comparison arm, never an independently calibrated player.
function ablateTerminalValuation(detail,mode='full'){
 if(mode==='full')return detail;
 if(mode!=='immediate')throw Error('unknown-valuation-ablation:'+mode);
 if(!detail?.components)throw Error('ablation-requires-terminal-components');
 // Legacy captures have valueLedger off. Reuse their actual scalar features;
 // their candidate utilities already own money, so do not add gold again.
 const basis=detail.foundationValuation||{components:Object.entries(detail.components)
  .filter(([,value])=>Number.isFinite(value)||value===null)
  .map(([component,value])=>({component,value:component==='risk'&&value!==null?-value:value})),
  unknown:detail.components.unknown||[]};
 const kept=new Set(['tempo','nextEndTurn','risk','gold','handSlots']);
 const components=basis.components.map(row=>({...row,
  ...(kept.has(row.component)?{}:{value:0,ablationExcluded:true})}));
 const complete=components.every(row=>Number.isFinite(row.value));
 const total=complete?components.reduce((sum,row)=>sum+row.value,0):null;
 const raw={...detail.components};
 for(const row of components)if(row.ablationExcluded&&Object.hasOwn(raw,row.component))raw[row.component]=0;
 return {...detail,total,components:raw,foundationValuation:{...basis,components,complete,total,
  ablation:{mode,scope:'offline-current-combat-next-end-money-capacity'},quality:'offline-ablation-not-calibrated'}};
}
module.exports.ablateTerminalValuation=ablateTerminalValuation;
