'use strict';

const { prepareCombatRecruit, summarizeGrowth, withGrowth, unknownRetainedSlots } = require('./combat-recruit-hand');
const { knownEndTurnRefill } = require('../deployment-opportunity');
const { copyEligibility, requiredCopies } = require('../copy-eligibility');
const { ForecastBudgetExceeded, checkForecastBudget } = require('../decision-budget');
const { evaluateBoardTempo } = require('../board-value');
const { cloneSharingLive } = require('../state-semantics');
const volumizer = require('../volumizer-first-use');

const id = unit => unit.id ?? unit.entityId;
const scope = 'retained battle minions, next recruit deployment over the same opening hand';

function projectArrivals(base, generated, sources, cards, budget) {
  const triple = require('../triple-reward');
  if (triple.possibleMixedAcquisition(base,generated.map(body=>({requested:1,poolCardIds:[body.cardId]})),cards))
    return { reason:'combat-produced-minion-mixed-merge-unbound' };
  let state = { ...base, hand:[...base.hand] };
  const merges = [], consumed = new Set();
  for (const [index,body] of generated.entries()) {
    checkForecastBudget(budget, 'combat-produced-minion.acquisition');
    const merge = copyEligibility(body,cards).eligible && [...state.board,...state.hand]
      .filter(copy=>copy.cardId===body.cardId&&copyEligibility(copy,cards).eligible).length>=requiredCopies(state,body,cards)-1;
    if (!merge) {
      state.hand.push(require('../elemental-turn-progress').projectAcquiredLand(body,state,{preserveCurrent:!!body.currentCopiedFormOrigin}));
      continue;
    }
    // The opening check sees every retained copy. Extra candidates can
    // change which current layers carry into the golden body.
    if (generated.slice(index+1).some(other=>other.cardId===body.cardId&&copyEligibility(other,cards).eligible))
      return { reason:'combat-produced-minion-merge-constituents-unbound' };

    const row = sources.get(body.id);
    if (body.retainedVolumizerQualityUnknown) return {reason:'combat-produced-minion-volumizer-merge-quality-unobserved'};
    const unused = body.unusedRetainedVolumizer === true && [...state.board,...state.hand]
      .filter(copy=>copy.cardId===body.cardId&&copyEligibility(copy,cards).eligible)
      .every(copy=>copy.unusedRetainedVolumizer===true||require('../../data/current-script-slots').read(copy,6).value===0);
    const draft = { ...state, ...cloneSharingLive({ board:state.board, hand:[...state.hand,body],
      trinkets:state.trinkets, questEntities:state.questEntities, questRewardEntities:state.questRewardEntities,
      globalInfo:state.globalInfo, deity:state.deity, flags:state.flags, transitionEvents:state.transitionEvents }) };
    const projected = require('../sdk-end-turn').project(draft,{ id:row.sourceEntityId,cardId:row.sourceCardId },{
      cards,primaryTriple:{ incomingId:body.id,generationScope:triple.RETAINED_COMBAT_ARRIVAL,combatArrival:row },
    });
    const result = projected.tripleProjection;
    if (projected.status!=='modeled'||!result?.golden) return { reason:'combat-produced-minion-next-recruit-merge-unbound' };
    state = draft;
    if (unused) state.hand.find(copy=>copy.id===result.golden.id).unusedRetainedVolumizer = true;
    const ownedIds = result.expected.owned.map(copy=>copy.id);
    for (const mergedId of [body.id,...ownedIds]) if (sources.has(mergedId)) consumed.add(mergedId);
    sources.set(result.golden.id,row);
    merges.push({goldenId:result.golden.id,goldenCardId:result.golden.cardId,ownedIds,
      arrivalEntityId:row.entityId,sourceEntityId:row.sourceEntityId,sourceCardId:row.sourceCardId,
      capacity:result.capacity,reward:result.reward});
  }
  return {state,merges,consumed};
}

function earnedRewards(steps, state, merges, reservedSlots) {
  const { conditionalRewardSlotCost } = require('../triple-reward');
  const slotContext = { handMax:state.handMax,round:state.round??Math.ceil(state.turn/2) };
  let reservedRewards = 0, rewardValue = 0;
  const byId = new Map(merges.map(row=>[row.goldenId,row]));
  const earned = [];
  for (const { entityId, handSizeAfter } of steps) {
    const reward = byId.get(entityId)?.reward;
    const occupied = handSizeAfter + reservedSlots + reservedRewards;
    if (!reward?.entitled||occupied+reward.handSlots>state.handMax) continue;
    reservedRewards += reward.handSlots;
    const slotCost = conditionalRewardSlotCost(occupied,reward.handSlots,slotContext);
    rewardValue += reward.optionValue-slotCost;
    earned.push({entityId,...reward,slotCost});
  }
  return {rewardValue,earned};
}

function tempoFor(owner, cards) {
  return board => {
    const fielded = new Set(board.map(id));
    const hand = owner.hand.filter(unit=>!fielded.has(id(unit)));
    return evaluateBoardTempo(board,{...owner,board,hand,cards});
  };
}

function quoteMerged(base, state, merges, reservedSlots, options) {
  const beforeTempo = tempoFor(base,options.cards), afterTempo = tempoFor(state,options.cards);
  const before = knownEndTurnRefill(base,base.hand,{...options,valueBoard:beforeTempo,recruit:base});
  let rewards = {earned:[],rewardValue:0};
  const after = knownEndTurnRefill(state,state.hand,{...options,valueBoard:afterTempo,recruit:state,onSettled:(_node,steps)=>{
    rewards = earnedRewards(steps.map(({body,nextState})=>({entityId:body.id,handSizeAfter:nextState.hand.length})),state,merges,reservedSlots);
  }});
  const mergeBoardValue = .5*(afterTempo(state.board)-beforeTempo(base.board));
  return {...after,...rewards,mergeBoardValue,value:mergeBoardValue+after.value-before.value+rewards.rewardValue};
}

function conditionalUse(context, cards, samples, assetUnit, forecastBudget) {
  const report = { value:0, opportunities:[], unpriced:[], scope, actualGainConfirmed:false, executionAuthority:false };
  if (!samples.some(sample => sample?.arrivals.length)) return report;
  const { state:recruit, reason } = prepareCombatRecruit(context, cards);
  if (!recruit) return { ...report, unpriced:[`combat-produced-minion-${reason}`] };
  const groups = new Map(), unpriced = new Set();
  for (const sample of samples) {
    if (!sample?.arrivals.length) continue;
    const { arrivals, retainedHand } = sample;
    if (!retainedHand || !Number.isInteger(recruit.handMax) || retainedHand.size > recruit.handMax) {
      unpriced.add('combat-produced-minion-retained-hand-unbound');
      continue;
    }
    const growth = summarizeGrowth(sample.growth ?? []);
    const key = JSON.stringify([arrivals,retainedHand,growth]);
    const group = groups.get(key) ?? { arrivals, retainedHand, growth, count:0 };
    group.count++;
    groups.set(key, group);
  }
  try {
    for (const { arrivals, retainedHand, growth, count } of groups.values()) {
      checkForecastBudget(forecastBudget, 'combat-produced-minion.deployments');
      const byId = new Map(growth.map(row => [row.entityId,row]));
      const original = new Set(retainedHand.originalEntityIds);
      const hand = recruit.hand.filter(unit => original.has(id(unit))).map(unit => {
        const gain = byId.get(id(unit));
        return gain?.cardId === unit.cardId ? withGrowth(unit, gain) : unit;
      });
      const base = { ...recruit, hand };
      const order = new Map((retainedHand.entityOrder??[]).map((entityId,index)=>[entityId,index]));
      const ordered = [...arrivals].sort((a,b)=>(order.get(a.entityId)??0)-(order.get(b.entityId)??0));
      const generated = ordered.flatMap(row => {
        const printed = cards.getCard(row.cardId, false);
        if (!Array.isArray(row.minionKeywords) || row.additionalCards?.length
          || printed?.type !== 'Minion' || !Number.isSafeInteger(row.attack)
          || row.attack < 0 || !Number.isSafeInteger(row.maxHealth) || row.maxHealth <= 0) return [];
        const body = { id:`combat-minion:${row.entityId}`, cardId:row.cardId, generated:true, projectionOnly:true,combatRetainedEntityId:row.entityId,
          tags:{ CONTROLLER:base.playerId, CARDTYPE:'MINION', ZONE:'HAND', ATK:row.attack, HEALTH:row.maxHealth,
            DAMAGE:0, PREMIUM:printed.premium?1:0, TECH_LEVEL:printed.techLevel,
            ...Object.fromEntries(row.minionKeywords.map(keyword => [keyword,1])) } };
        if (row.battlecryParameters) {
          const observation = row.battlecryParameters;
          body.nativeBattlecryObservation = {...observation,sourceEntityId:body.id,
            context:require('../spell-runtime-context').stamp(base)};
          body.tags.SILENCED = 0;
          body.tags.DORMANT = 0;
          for (const [index, value] of observation.parameters.entries())
            if (value != null) body.tags['TAG_SCRIPT_DATA_NUM_'+(index+1)] = value;
        }
        if (volumizer.IDs.has(row.cardId)) {
          const quality = volumizer.retainedQuality(row,cards);
          if (quality) volumizer.setQualityMark(body,quality);
          else {
            body.retainedVolumizerQualityUnknown = true;
            unpriced.add('volumizer-current-global-quality-unobserved');
          }
          if (row.kind==='magnetic-volumizer') body.unusedRetainedVolumizer = true;
        }
        return [body];
      });
      if (generated.length !== arrivals.length) unpriced.add('combat-produced-minion-special-use-unbound');
      if (!generated.length) continue;
      const sources = new Map(arrivals.map(row => [`combat-minion:${row.entityId}`,row]));
      const { state, merges, consumed, reason } = projectArrivals(base,generated,sources,cards,forecastBudget);
      if (reason) { unpriced.add(reason); continue; }
      const valueBoard = board => evaluateBoardTempo(board, { ...base, board, cards });
      const options = { cards,valueBoard,forecastBudget,recruit:state };
      const unknownSlots = Math.max(0,unknownRetainedSlots(context.hand,retainedHand,hand,generated.length));
      const openingArrivals = merges.length
        ? require('../trinket-rule-value').openingHandCapacity(state,{reservedArrivals:unknownSlots}) : null;
      const reservedSlots = unknownSlots + (openingArrivals?.reserved??0);
      const deployment = merges.length ? quoteMerged(base,state,merges,reservedSlots,options)
        : knownEndTurnRefill(state,generated,options);
      const deployed = deployment.deployments.filter(unit=>sources.has(unit.entityId));
      const priced = new Set([...consumed,...deployed.filter(unit=>unit.entityId.startsWith('combat-minion:')).map(unit=>unit.entityId)]);
      let quote = {...deployment,value:deployment.value-assetUnit*priced.size,deployments:deployed};
      const magnetic = require('../magnetic-effects');
      if (state.hand.some(body=>sources.has(body.id)&&magnetic.knownAttachment(cards.getCard(body.cardId,false)))) {
        const attached = magnetic.conditionalResourceUse(state,state.hand,{...options,valueBoard:tempoFor(state,cards)});
        const donated = attached.steps.filter(step=>sources.has(step.sourceEntityId));
        for (const why of attached.unpriced) unpriced.add(why);
        if (donated.length) {
          const baseline = magnetic.conditionalResourceUse(base,base.hand,{...options,recruit:base,valueBoard:tempoFor(base,cards)});
          const rewards = earnedRewards(attached.steps.map(step=>({entityId:step.sourceEntityId,handSizeAfter:step.handSizeAfter})),
            state,merges,reservedSlots);
          const attachedIds = donated.map(step=>step.sourceEntityId).filter(donorId=>donorId.startsWith('combat-minion:'));
          const accounted = new Set([...consumed,...attachedIds]);
          const value = (deployment.mergeBoardValue??0)+attached.value-baseline.value+rewards.rewardValue-assetUnit*accounted.size;
          if (value > quote.value) quote = {value,...rewards,deployments:[],magneticAttachments:donated};
        }
      }
      const value = merges.length ? quote.value : Math.max(0,quote.value);
      if (!value) continue;
      const probability = count / samples.length;
      report.value += value * probability;
      report.opportunities.push({ probability, value, ...(quote.soldEntityId==null?{}:{soldEntityId:quote.soldEntityId}),
        ...(merges.length?{merges,rewardValue:quote.rewardValue,earned:quote.earned,reservedOpeningSlots:openingArrivals.reserved}:{}),
        ...(quote.magneticAttachments?{magneticAttachments:quote.magneticAttachments.map(step=>{
          const row=sources.get(step.sourceEntityId);
          return {...step,sourceEntityId:row.entityId,producerEntityId:row.sourceEntityId,producerCardId:row.sourceCardId};
        })}:{}),
        deployments:quote.deployments.map(unit=>{
          const row=sources.get(unit.entityId);
          return {...unit,entityId:row.entityId,sourceEntityId:row.sourceEntityId,sourceCardId:row.sourceCardId};
        }) });
    }
  } catch (error) {
    if (!(error instanceof ForecastBudgetExceeded)) throw error;
    unpriced.add('combat-produced-minion-deployment-budget');
  }
  return {...report,unpriced:[...unpriced]};
}

module.exports = { conditionalUse };
