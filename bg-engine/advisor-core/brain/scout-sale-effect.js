'use strict';
const _reqRandomMinionSale = () => require('./random-minion-sale');
const _reqWanderingSale = () => require('./wandering-sale');

// DIRECTOR-D08: the Scout (BG24_715 / BG24_715_G) sale is a two-stage effect:
// the sale removes the body and pays gold (executable now), then a DISCOVER
// opens with offers that must be observed before any card/choice/arrival can be
// claimed. This module only projects the registered mechanism; it never invents
// an offer, a pool tier, a chosen card or a hand arrival.
//
// Source of truth: src/data/minion-mechanisms.json (self-sold + discover-card),
// current-script-slots.js (slot 1 tier only when currently observed), and the
// printed count (normal 1, golden 2). No parallel table.
const RULES = require('../data/minion-mechanisms.json').rules || {};
const slots = require('../data/current-script-slots');
const current = require('../data/current-visible-state');
const activity = require('../data/current-activity');
const runtime = require('./spell-runtime-context');
const { isDeepStrictEqual: equal } = require('node:util');

const PENDING_STAGES = ['discover-offers', 'choice-sent', 'authoritative-result', 'hand-arrival'];
const SCOUT_IDS = new Set(['BG24_715', 'BG24_715_G']);
const DARK_SCOUT_IDS = new Set(['BG37_Giant_895', 'BG37_Giant_895_G']);
const { SEASON_15_BUILD, isSeason15Build, seasonCardData } = require('../data/season-card-data');
const growingScout = id => SCOUT_IDS.has(id) || DARK_SCOUT_IDS.has(id);
function discoverTierObservation(entity){
  const slot=growingScout(entity?.cardId)?slots.read(entity,1):null;
  return slot&&slot.value>=1&&slot.value<=7?slot:{value:null,basis:'unobserved'};
}
const discoverTier=entity=>discoverTierObservation(entity).value;

function mergedDiscoverTier(origins,normal,golden,maxTavernTier){
  if(normal?.id!=='BG24_715'||golden?.id!=='BG24_715_G'
   ||[normal,golden].some(card=>card.dbfId!==RULES[card.id].dbfId||card.text!==RULES[card.id].sourceText))return null;
  const tiers=origins.map(discoverTier);
  const cap=[6,7].includes(maxTavernTier)?maxTavernTier:null;
  if(cap!==null&&tiers.some(tier=>tier>cap))return null;
  // A source at the observed lobby cap settles the highest tier even if
  // another copy's slot is still unknown.
  if(tiers.every(tier=>tier!==null))return Math.max(...tiers);
  return cap!==null&&tiers.includes(cap)?cap:null;
}

function discoverRuleFor(cardId) {
  if (DARK_SCOUT_IDS.has(cardId)) {
    const { identity, printed } = seasonCardData(SEASON_15_BUILD).catalog.records[cardId];
    return { rule:{ family:'timewarp-dark-gift-sale', dbfId:identity.dbfId, sourceText:printed.templateText },
      effect:{ count:cardId.endsWith('_G')?2:1, destination:'HAND', requiresObservedOffers:true } };
  }
  const rule = RULES[cardId];
  if (!rule) return null;
  if (!(rule.triggers || []).some(t => t.event === 'self-sold')) return null;
  const effect = (rule.effects || []).find(e => e.operation === 'discover-card'
    && e.destination === 'HAND' && e.requiresObservedOffers === true);
  return effect ? { rule, effect } : null;
}

function discoveryFor(entity, cards) {
  const found = discoverRuleFor(entity?.cardId);
  if (found?.rule.condition === 'source-is-golden'
    && require('./copy-eligibility').copyEligibility(entity, cards).golden !== true) return null;
  return found;
}

function ruleFor(cardId) {
  if(_reqRandomMinionSale().IDS.has(cardId))return _reqRandomMinionSale().ruleFor(cardId);
  if(_reqWanderingSale().IDS.has(cardId))return _reqWanderingSale().ruleFor(cardId);
  return discoverRuleFor(cardId);
}
// Reuse only families with an existing sale prefix, including the explicit
// golden-only condition whose false branch is an ordinary sale.
function supportsProspectiveSale(cardId){
  return growingScout(cardId)
    ||_reqRandomMinionSale().IDS.has(cardId)
    ||ruleFor(cardId)?.rule.family==='stat-inheriting-discover-sale'
    ||ruleFor(cardId)?.rule.condition==='source-is-golden'
    ||_reqWanderingSale().IDS.has(cardId);
}

function forecastEndTier(entity, maxTavernTier, card) {
  const dark = DARK_SCOUT_IDS.has(entity.cardId);
  const rule = growingScout(entity.cardId) && discoverRuleFor(entity.cardId)?.rule;
  const growth = dark ? { amount:2, counterSlot:1 } : rule?.effects.find(effect => effect.operation === 'increase-discover-tier');
  if (!growth || card?.dbfId !== rule.dbfId || card.type !== 'Minion'
    || card.text !== rule.sourceText || entity.tags.ZONE !== 'PLAY' || entity.tags.CARDTYPE !== 'MINION') return null;
  const before = discoverTier(entity);
  if (before===null) return null;
  // A jump across tier six needs the lobby's actual limit.
  const limit = [6, 7].includes(maxTavernTier) ? maxTavernTier : null;
  if (limit == null ? before + growth.amount > 6 : before > limit) return null;
  const after = Math.min(limit ?? 6, before + growth.amount);
  return { before, after, slot: growth.counterSlot };
}

// Expected sale effect for ONE owned entity. `tier` is the CURRENT observed
// slot-1 value or null (unknown); printed slot 1 is never used as observation.
function expected(entity, ctx = {}, cards = null) {
  if(_reqRandomMinionSale().IDS.has(entity?.cardId))return _reqRandomMinionSale().expected(entity,ctx,cards);
  if(_reqWanderingSale().IDS.has(entity?.cardId))return _reqWanderingSale().expected(entity,ctx,cid=>cards?.getCard?.(cid,false));
  if (!entity?.cardId) return null;
  const found = discoveryFor(entity,cards);
  if (!found) return null;
  const dark = found.rule.family === 'timewarp-dark-gift-sale';
  if (dark && (ctx.mode !== 'solo' || !isSeason15Build(ctx.clientBuild ?? ctx.game?.clientBuild)
    || cards?.getCard(entity.cardId,false)?.text !== found.rule.sourceText || discoverTier(entity) === null)) return null;
  if (activity.read(entity,'SILENCED').value===true) return null;
  const owner = ctx.playerId ?? ctx.me?.playerId;
  if (Number.isSafeInteger(owner) && entity.tags?.CONTROLLER !== owner) return null;
  if (entity.tags?.ZONE && entity.tags.ZONE !== 'PLAY') return null;
  const fixedTier=found.effect.pool?.tier,
    tier=Number.isInteger(fixedTier)?{value:fixedTier,basis:'fixed-rule'}
      :growingScout(entity.cardId)?discoverTierObservation(entity):slots.read(entity,1);
  const inherits=found.rule.family==='stat-inheriting-discover-sale';
  return {
    scoutSaleExpected: true,
    cardId: entity.cardId,
    sourceEntityId: entity.id ?? entity.entityId ?? null,
    gameId: ctx.gameId ?? null,
    turn: ctx.turn ?? null,
    controller: Number.isSafeInteger(owner) ? owner : null,
    sellValue: Number.isFinite(entity.tags?.BACON_SELL_VALUE) ? entity.tags.BACON_SELL_VALUE : 1,
    count: found.effect.count,
    tier: tier.basis === 'unobserved' ? null : tier.value,
    tierBasis: tier.basis,
    ...(dark?{family:found.rule.family}:{}),
    ...(inherits?{family:found.rule.family,pool:found.effect.pool,tier:null,tierBasis:'observed-offers-only',
      sourceStats:{attack:entity.tags.ATK,health:entity.tags.HEALTH,damage:entity.tags.DAMAGE??0},
      statInheritance:{status:'requires-observation',pricedStatGain:0,
        scope:'record current seller; actual source aura removal, delivered stats and retention are not predicted'}}:{}),
    destination: found.effect.destination,
    requiresObservedOffers: true,
    pendingStages: [...PENDING_STAGES],
    modelBoundary: 'scout-discovery-unobserved',
  };
}

function receipt(action, baseStatus, chain) {
  if (!action?.scoutSaleExpected) return null;
  const saleConfirmed=baseStatus==='confirmed',discoveryConfirmed=saleConfirmed&&chain?.status==='confirmed';
  const selections=discoveryConfirmed?chain.selections:[];
  return {
    status:discoveryConfirmed?'confirmed':saleConfirmed?'sale-confirmed-discovery-pending':'unobserved',
    saleConfirmed,
    discoveryConfirmed,
    chosenCardId:selections.length===1?selections[0].cardId:null,
    deliveredToHand:selections.some(row=>row.destination==='hand'),
    pendingStages:discoveryConfirmed?[]:[...(action.scoutSaleExpected.pendingStages||PENDING_STAGES)],
    ...(discoveryConfirmed?{selections}:{}),
  };
}

const handRows = hand => hand.map(e => ({ entityId:e.id??e.entityId, cardId:e.cardId,
  owner:e.tags?.CONTROLLER, zone:e.tags?.ZONE })).sort((a,b)=>a.entityId-b.entityId);
// Reuse the same current sale-prefix/capacity/legal/time contract for another
// observed resource seller. Legacy scoutPrefixClosures is a stored field name;
// family, effect contract, stages and receipt stay source-specific.
const wandering=x=>x?.family==='wandering-spell-sale';
const randomMinion=x=>x?.family==='random-minion-sale';
const inherited=x=>x?.family==='stat-inheriting-discover-sale';
const effectKey=x=>randomMinion(x)?'randomMinionSaleExpected':wandering(x)?'wanderingSaleExpected':'scoutSaleExpected';
const boundary=x=>wandering(x)||randomMinion(x)?x.modelBoundary:'scout-discovery-unobserved';
const needsObservation=x=>!!x&&(!(wandering(x)||randomMinion(x))||x.arrivals>0);
const stages=x=>randomMinion(x)?_reqRandomMinionSale().STAGES:wandering(x)?x.pendingStages:PENDING_STAGES;
const optionValue=(x,count)=>wandering(x)?_reqWanderingSale().prior(count,x.sourceCardId)
  :randomMinion(x)?require('./minion-acquisition-native').unnamedAssetValue(count)
  :inherited(x)?require('./hero-resource-plan').discoverPrior('discover-current-tribe-minion')*count
  :require('./hero-resource-plan').discoverPrior('discover-current-tier-minion',x.tier)*count;

function retainedTierOpportunity(before, after, events) {
  const room = after.handMax - after.hand.length;
  if (!(room > 0)) return 0;
  const growth = new Map();
  for (const event of events) {
    if (event.trigger !== 'end-turn-scout-discover-tier') continue;
    const first = growth.get(event.sourceEntityId);
    growth.set(event.sourceEntityId,{...event,counterBefore:first?.counterBefore??event.counterBefore});
  }
  const options = [];
  for (const [id, event] of growth) {
    const matches = entity => (entity.id??entity.entityId)===id && entity.cardId===event.sourceCardId;
    const source=before.board.find(matches), retained=after.board.find(matches);
    if (!source || !retained || retained.tags.CONTROLLER!==before.playerId || retained.tags.ZONE!=='PLAY'
      || discoverTier(source)!==event.counterBefore || discoverTier(retained)!==event.counterAfter) continue;
    const count=discoverRuleFor(retained.cardId).effect.count;
    const value=optionValue({tier:event.counterAfter},1)-optionValue({tier:event.counterBefore},1);
    if (value>0) for (let i=0;i<count;i++) options.push(value);
  }
  return options.sort((a,b)=>b-a).slice(0,room).reduce((sum,value)=>sum+value,0);
}

// This proves only the current sale prefix. The source, slot and free hand
// capacity all come from this recruit snapshot; nothing here prices a future
// tier or asserts a discovered identity/arrival. Input authority additionally
// requires coversSale() against the current legal options and confirmed clock.
function saleProof(ctx, candidate, cards, forecastOnly=false) {
  const a=candidate?.action,context=runtime.stamp(ctx),
    source=(ctx.board||[]).filter(e=>(e.id??e.entityId)===a?.entityId&&e.cardId===a.cardId);
  if(!context||a?.kind!=='sell'||source.length!==1||candidate.cost!==0
    ||candidate.removeBoard!==a.entityId||candidate.terminal!==true
    ||!['scout-discovery-unobserved','wandering-spell-arrival-unobserved','random-minion-sale-arrival-unobserved'].includes(candidate.modelBoundary)
    ||(!forecastOnly&&(!Number.isSafeInteger(a.optionIndex)||a.optionIndex<0))
    ||forecastOnly&&(a.optionIndex!=null||!supportsProspectiveSale(a.cardId))
    ||a.target!=null||a.subOptionIndex!=null)return null;
  if(!Number.isFinite(ctx.gold)||ctx.gold<0||!Number.isSafeInteger(ctx.boardMax)||ctx.boardMax<1
    ||ctx.board.length>ctx.boardMax||ctx.board.filter(e=>(e.id??e.entityId)===a.entityId).length!==1)return null;
  const e=source[0],x=expected(e,ctx,cards),found=ruleFor(e.cardId),c=cards?.getCard?.(e.cardId,false);
  if(!x||!found||!current.visible(e,{zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
    ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
    ||!wandering(x)&&!randomMinion(x)&&!inherited(x)&&(!Number.isInteger(x.tier)||x.tier<1||x.tier>7
      ||!['observed-tag','observed-memory'].includes(x.tierBasis)&&!(x.tierBasis==='fixed-rule'&&found.effect.pool?.tier===x.tier))
    ||!Number.isSafeInteger(x.sellValue)||x.sellValue<0||candidate.gainGold!==x.sellValue
    ||candidate.modelBoundary!==boundary(x)||!equal(a[effectKey(x)],x)||!equal(candidate[effectKey(x)],x)
    ||cards&&(c?.id!==e.cardId||c.dbfId!==found.rule.dbfId||c.type!=='Minion'
      ||c.set!=='Battlegrounds'||!wandering(x)&&c.text!==found.rule.sourceText))return null;
  if(!Number.isSafeInteger(ctx.handMax)||ctx.handMax<1||!Array.isArray(ctx.hand)||ctx.hand.length>ctx.handMax
    ||new Set(ctx.hand.map(e=>e.id??e.entityId)).size!==ctx.hand.length
    ||ctx.hand.some(e=>!Number.isSafeInteger(e.id??e.entityId)||(e.id??e.entityId)<=0||!e.cardId
      ||(e.id??e.entityId)===a.entityId||e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND'
      ||!current.visible(e,{types:['MINION','SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})))return null;
  // Discover choices keep their own capacity proof. Two automatic sale
  // payouts can share one bound on arrivals until the sale settles.
  const counters=require('./sale-reward-counter').inspect(ctx,a,cards);
  if(counters.status!=='none'&&counters.status!=='bound')return null;
  const joint=counters.status==='bound'&&counters.requested>0;
  const shared=randomMinion(x)?counters.jointSaleCapacity:null;
  if(joint&&!shared&&ctx.handMax-ctx.hand.length<counters.requested+x.count)return null;
  const pendingCount=shared?.totalArrivals??Math.min(x.count,ctx.handMax-ctx.hand.length);
  if(!pendingCount)return null;
  return {schema:'scout-sale-prefix/v1',context,sourceEntityId:a.entityId,sourceCardId:a.cardId,
    source:structuredClone(e),expected:x,optionIndex:a.optionIndex??null,targetIndex:a.targetIndex??null,
    ...(forecastOnly?{forecastOnly:true,executionAuthority:false}:{}),
    handMax:ctx.handMax,handBefore:handRows(ctx.hand),goldBefore:ctx.gold,sellValue:x.sellValue,
    ...(counters.status==='bound'?{saleCounterBefore:{heroPowers:structuredClone(ctx.heroPowers||[]),trinkets:structuredClone(ctx.trinkets||[])}}:{}),
    ...(joint?{jointSaleCounter:{requested:counters.requested}}:{}),
    // Discovery choices can resolve in stages. Limited current space bounds
    // the priced opportunity; it does not prove what happens to later offers.
    pendingCount,requested:x.count+(shared?counters.requested:0),
    burned:!shared&&(wandering(x)&&x.resourceType!=='MINION'||pendingCount===x.count)?x.count-pendingCount:null,
    pendingStages:[...stages(x)],actualGainConfirmed:false};
}
function prefixProof(ctx,candidate,cards){return saleProof(ctx,candidate,cards);}
function pendingEntry(before,candidate,cards) {
  const action=candidate.actionForState?candidate.actionForState(before):candidate.action,
    x=action?.randomMinionSaleExpected??action?.wanderingSaleExpected??action?.scoutSaleExpected;
  if(candidate.actionForState&&(!action||!x&&supportsProspectiveSale(action.cardId)))return null;
  const
    bound=x?{...candidate,action,[effectKey(x)]:x,terminal:needsObservation(x),modelBoundary:boundary(x)}:candidate,
    forecastOnly=!!x&&action.optionIndex==null&&supportsProspectiveSale(action.cardId),
    proof=saleProof(before,bound,cards,forecastOnly);if(!proof)return null;
  return {...proof.context,kind:randomMinion(proof.expected)||wandering(proof.expected)&&proof.expected.resourceType==='MINION'?'sale-random-minion-option':wandering(proof.expected)?'wandering-sale-spell-option':'scout-discover-option',sourceEntityId:proof.sourceEntityId,
    sourceCardId:proof.sourceCardId,tier:proof.expected.tier,pendingCount:proof.pendingCount,
    value:optionValue(proof.expected,proof.pendingCount),
    currentGoldGain:0,proof,...(forecastOnly?{forecastOnly:true,executionAuthority:false}:{}),basis:wandering(proof.expected)&&proof.expected.resourceType==='MINION'?'existing unnamed minion prior capped at normal one/golden two uses; all actual arrivals occupy capacity; identities and uses await observation':randomMinion(proof.expected)?'existing unnamed minion resource prior; current capacity lower bound, no discovery or assigned identity':wandering(proof.expected)?'existing random Tavern spell prior; normal one/golden two uses, capped by actual arrival capacity; not one cast per generated card':inherited(proof.expected)?'existing tribe discover prior and current hand capacity only; inherited seller stats have no forecast value':'existing current-tier discover option prior; current observed scout slot and hand capacity',
    conditions:[...stages(proof.expected)]};
}
function candidateFrom(proof,action) {
  return {action,cost:0,removeBoard:proof.sourceEntityId,gainGold:proof.sellValue,
    terminal:true,modelBoundary:boundary(proof.expected),[effectKey(proof.expected)]:action?.[effectKey(proof.expected)]};
}
function pendingBound(ctx,entry,cards) {
  const p=entry.proof;if(p?.schema!=='scout-sale-prefix/v1'||!equal(p.context,runtime.stamp(ctx))
    ||(ctx.board||[]).some(e=>(e.id??e.entityId)===p.sourceEntityId)
    ||!equal(handRows(ctx.hand||[]),p.handBefore))return false;
  const action={kind:'sell',entityId:p.sourceEntityId,cardId:p.sourceCardId,optionIndex:p.optionIndex,
    ...(p.targetIndex!=null?{targetIndex:p.targetIndex}:{}),[effectKey(p.expected)]:p.expected},
    before={...ctx,...p.saleCounterBefore,gold:p.goldBefore,board:[...ctx.board,p.source]},
    rebound=saleProof(before,candidateFrom(p,action),cards,p.forecastOnly===true);
  if(p.saleCounterBefore){
    const after={...before,board:ctx.board};
    if(require('./sale-reward-counter').project(before,after,candidateFrom(p,action),cards).status!==(p.jointSaleCounter?'observation_boundary':'known')
      ||!equal(after.heroPowers,ctx.heroPowers)||!equal(after.trinkets,ctx.trinkets))return false;
  }
  return !!rebound&&equal(rebound,p)&&entry.sourceEntityId===p.sourceEntityId&&entry.sourceCardId===p.sourceCardId
    &&entry.pendingCount===p.pendingCount&&entry.tier===p.expected.tier
    &&entry.value===optionValue(p.expected,p.pendingCount);
}
function completion(proof) {
  return {closed:false,prefixClosed:true,effectClosed:false,obligations:[...stages(proof?.expected),
    ...(proof?.jointSaleCounter?['sale-counter-reward-arrival']:[])],
    scope:randomMinion(proof?.expected)?'current-sale-prefix-only; random minion identities, acquisition merges and refill unobserved':wandering(proof?.expected)?'current-sale-prefix-only; random hand arrival, linked usage and board refill unobserved':'current-sale-prefix-only; discovery-and-hand-arrival-unobserved'};
}
// Use the existing choice history for the unresolved transfer sequence: the
// sale snapshot, source at input, visible offers and delivered hand stats can
// then be compared without another collection subsystem or a guessed rule.
function captureChoice(state,choice){
  if(!state?.entities||!choice)return null;
  const source=state.entities.get(choice.sourceEntityId);
  if(ruleFor(source?.cardId)?.rule.family!=='stat-inheriting-discover-sale')return null;
  const row=e=>e?{entityId:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,zone:e.tags.ZONE,
    stats:{attack:e.tags.ATK,health:e.tags.HEALTH,damage:e.tags.DAMAGE??0},
    statLines:Object.fromEntries(['ATK','HEALTH','DAMAGE','ZONE'].map(k=>[k,e.tagSources?.[k]?.line??null]))}:null;
  return {schema:'sale-discover-stat-input/v1',context:runtime.observedStamp(state),choiceId:choice.id,
    watermark:state.parser?.lineNumber??null,source:row(source),offers:(choice.entityIds||[]).map(id=>row(state.entities.get(id))),
    scope:'observed input-boundary state; no inferred transfer formula'};
}
function coversSale(plan,ctx,legal,cards) {
  const steps=plan?.steps,p=plan?.scoutPrefixClosures?.[0],a=steps?.[0],row=plan?.foundationProof?.steps?.[0];
  if(plan?.diagnosticOnly===true||plan?.searchStatus!=='model_boundary'||steps?.length!==1
    ||plan.scoutPrefixClosures?.length!==1||!p||!ctx||!Array.isArray(legal)
    ||!legal.some(l=>require('../actions').matchesLegalAction(a,l))
    ||!Number.isFinite(plan.estimatedDurationMs)||plan.estimatedDurationMs<=0
    ||!Number.isFinite(plan.score)||plan.score<=0
    ||!Number.isFinite(ctx.remainingMs)||ctx.recruitTimeAssumed===true||plan.estimatedDurationMs+600>ctx.remainingMs
    ||plan.completion?.closed!==false||plan.completion?.prefixClosed!==true||plan.completion?.effectClosed!==false
    ||!equal(plan.completion.obligations,completion(p).obligations))return false;
  const rebound=prefixProof(ctx,candidateFrom(p,a),cards);
  return !!rebound&&equal(rebound,p)&&row?.cost===0&&row.gainGold===p.sellValue
    &&row.gold===ctx.gold+p.sellValue&&row.boardSize===ctx.board.length-1&&row.handSize===ctx.hand.length&&row.known===false
    &&plan.foundationProof.initial.gold===ctx.gold&&plan.foundationProof.initial.boardSize===ctx.board.length
    &&plan.foundationProof.initial.handSize===ctx.hand.length&&plan.foundationProof.boardMax===ctx.boardMax
    &&plan.foundationProof.handMax===ctx.handMax&&plan.foundationProof.closed===true
    &&plan.resourceOutcome?.gold===row.gold&&plan.resourceOutcome.boardSize===row.boardSize
    &&plan.resourceOutcome.handSize===row.handSize;
}

module.exports = { ruleFor, discoverRuleFor, discoveryFor, SCOUT_IDS, growingScout, discoverTier, mergedDiscoverTier, forecastEndTier, retainedTierOpportunity, supportsProspectiveSale, effectKey, needsObservation, expected, receipt, PENDING_STAGES, prefixProof, pendingEntry, pendingBound, completion, coversSale,captureChoice };
