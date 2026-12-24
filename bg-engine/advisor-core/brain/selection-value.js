'use strict';
// Selection consumes component scores and effect details; removal protection is priced by composition planning only.
const { evaluateBoardValue, cardFor, canonicalId, capabilityCoverage, finite, clamp, entityId } = require('./board-value');
const { assessCompositions } = require('./composition-planner');
const catalog = require('../data/compositions-v3.json');
const { effectProfile } = require('../data/effects');
const { heroPowerStrategy } = require('../data/hero-power-strategy');
const { copyAcquisition } = require('./copy-eligibility');
const { evaluateEntityUtility } = require('./unified-recruit-engine');

const { trinketRuleValue, isTrinketDefinition } = require('./trinket-rule-value');

const get = (table, id) => table instanceof Map ? table.get(id) : table?.[id];
const baseHero = id => String(id || '').replace(/_SKIN_[A-Z0-9]+$/i, '');
const validPlacement = n => finite(n) && n >= 1 && n <= 8;

function trinketDefinitionMatchesCatalog(id, card, choice) {
  if (!card) return true;
  const record = require('../data/card-catalog.json').records[id];
  if (!record) return true;
  const expectedEdition = record.printed?.rawTags?.SPELL_SCHOOL === 11 ? 'LESSER_TRINKET'
    : record.printed?.rawTags?.SPELL_SCHOOL === 12 ? 'GREATER_TRINKET' : null;
  if (expectedEdition && card.spellSchool !== expectedEdition) return false;
  if (card.text != null) {
    const normalize = t => String(t).replace(/<\/?(?:b|i)>/g, '').replace(/\s+/g, '');
    const cleanText = normalize(card.text);
    const allowed = new Set([record.printed?.templateText, record.printed?.text].filter(Boolean).map(normalize));
    if (record.printed?.templateText) {
      for (const variant of require('../data/guide-rule-text').exactVariants(record.printed.templateText, { ...card.tags, ...choice?.tags })) {
        allowed.add(normalize(variant));
      }
    }
    if (allowed.size && !allowed.has(cleanText)) return false;
  }
  return true;
}

function statisticsFor(kind, id, stats, context) {
  const bucket = kind === 'hero' ? 'heroes' : kind === 'trinket' ? 'trinkets' : 'cards';
  const meta = stats?.metadata?.[bucket] || {};
  const unknown = [];
  const row = get(stats?.[bucket], id) || get(stats?.[bucket], kind === 'hero' ? baseHero(id) : canonicalId(id));
  let estimate = null, sample = row?.dataPoints ?? row?.totalPlayed, uncertaintyApplied = 'none';
  let providerAssessment = null, preweighted = false;
  let impact = null;
  if (kind === 'hero') {
    const details = typeof stats?.heroDetails === 'function' ? stats.heroDetails(id) : row;
    providerAssessment = details?.assessment || null;
    sample = details?.dataPoints ?? sample;
    if (validPlacement(details?.conservativePositionEstimate)) {
      estimate = details.conservativePositionEstimate;
      uncertaintyApplied = 'provider-conservative';
    } else if (validPlacement(details?.averagePosition)) {
      estimate = details.averagePosition;
      if (finite(row?.standardDeviationOfTheMean) && row.standardDeviationOfTheMean >= 0) {
        estimate = clamp(estimate + 1.96 * row.standardDeviationOfTheMean, 1, 8);
        uncertaintyApplied = 'sample-standard-error';
      } else unknown.push('statistics.uncertainty');
    } else if (typeof stats?.heroPlacement === 'function') {
      const n = stats.heroPlacement(id);
      if (validPlacement(n)) { estimate = n; uncertaintyApplied = 'provider-estimate'; preweighted = typeof stats.assess === 'function'; }
    }
  } else if (kind === 'trinket') {
    const n = typeof stats?.trinketPlacement === 'function' ? stats.trinketPlacement(id) : row?.averagePlacement;
    if (validPlacement(n)) estimate = n;
    preweighted = typeof stats?.trinketPlacement === 'function' && typeof stats?.assess === 'function';
  } else if (typeof stats?.cardImpact === 'function') {
    const n = stats.cardImpact(id, context.round);
    if (finite(n)) impact = n;
    preweighted = typeof stats.assess === 'function';
    const turn = row?.turnStats?.find(t => t.turn === context.round);
    const reliable = s => s && finite(s.totalPlayed) && s.totalPlayed >= 300 && finite(s.totalOther) && s.totalOther >= 300
      && finite(s.averagePlacement) && finite(s.averagePlacementOther);
    const used = reliable(turn) ? turn : row;
    sample = used && finite(used.totalPlayed) && finite(used.totalOther) ? Math.min(used.totalPlayed, used.totalOther) : sample;
  }
  if (!providerAssessment && typeof stats?.assess === 'function') providerAssessment = stats.assess(bucket, sample);
  const present = estimate !== null || impact !== null;
  let status = present ? 'current' : 'unknown', weight = present ? 1 : 0;
  if (!present) unknown.push('statistics.missing');
  if (!meta.patch || !context.patch) {
    unknown.push('statistics.patch'); weight = Math.min(weight, 0.2); status = 'unknown';
  } else if (meta.patch !== context.patch) { status = 'incompatible'; weight = 0; }
  if (meta.mode && context.mode && meta.mode !== context.mode) { status = 'incompatible'; weight = 0; }
  else if (!meta.mode || !context.mode) { unknown.push('statistics.mode'); weight = Math.min(weight, 0.35); }
  const sourceDate = Date.parse(meta.providerUpdatedAt);
  const now = typeof context.now === 'number' ? context.now : Date.parse(context.now);
  if (!Number.isFinite(sourceDate)) { unknown.push('statistics.providerUpdatedAt'); weight = Math.min(weight, 0.2); }
  else if (Number.isFinite(now)) {
    if (sourceDate > now + 300000 || now - sourceDate > 48 * 3600000 || meta.stale === true) {
      if (status !== 'incompatible') status = 'stale';
      weight = Math.min(weight, 0.1);
    }
  } else { unknown.push('statistics.now'); weight = Math.min(weight, 0.35); }
  if (!finite(sample) || sample < 0) { sample = null; unknown.push('statistics.sampleSize'); weight = Math.min(weight, 0.2); }
  else weight *= clamp(sample / 1000, 0, 1);
  if (status !== 'incompatible' && providerAssessment && finite(providerAssessment.weight)) {
    weight = clamp(providerAssessment.weight, 0, 1);
    status = present ? providerAssessment.status : 'unknown';
    for (const reason of providerAssessment.reasons || []) unknown.push(`statistics.${reason}`);
  }
  // Reliability downweights the evidence; do not add another uncertainty
  // penalty to a conservative provider estimate.
  let tribeAdjustment = 0;
  if (kind === 'hero' && row?.tribeStats && Array.isArray(context.availableRaces)) {
    const adjustments = [];
    for (const t of row.tribeStats) {
      const tribe = typeof t.tribe === 'string' ? t.tribe : context.tribeNamesById?.[t.tribe];
      if (!tribe) { unknown.push('statistics.tribeIdMapping'); continue; }
      const active = context.availableRaces.includes(tribe);
      const value = active ? t.averagePosition : t.averagePositionWithoutTribe;
      const n = active ? t.dataPoints : t.dataPointsOnMissingTribe;
      if (validPlacement(value) && validPlacement(t.refAveragePosition) && finite(n) && n >= 200) {
        adjustments.push(clamp(value - t.refAveragePosition, -0.3, 0.3));
      }
    }
    if (adjustments.length) tribeAdjustment = adjustments.reduce((a, b) => a + b, 0) / adjustments.length;
    unknown.push('statistics.tribeInteractions');
  }
  const prior = present && status !== 'incompatible' ? (estimate !== null ? (4.5 - estimate) * 2 : impact * 2) * (preweighted ? 1 : weight)
    - tribeAdjustment * 2 * weight : 0;
  return { estimatedPlacement: estimate, impact, contribution: prior, weight, status,
    patch: meta.patch || null, providerUpdatedAt: meta.providerUpdatedAt || null,
    sampleSize: sample, uncertaintyApplied, tribeAdjustment, preweighted, unknown };
}

function hash(seed, id) {
  let n = 2166136261;
  for (const c of `${seed || ''}|${id}`) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return n >>> 0;
}

// Choice-time fallback when no same-board combat comparison is available.
// A deathrattle is only a bounded, uncalibrated option until the carrier dies,
// the player survives, and the free refreshes are actually observed and used.
function freeRefreshChoiceOpportunity(board,context){
  const window=finite(context.survivalTurns)?context.survivalTurns>1:finite(context.health)&&context.health>10;
  if(!window||!Number.isSafeInteger(context.playerId))return {value:0,sources:[]};
  const inspect=require('./spell-siphon').currentFreeRefreshDeathrattle,
    sources=board.map(e=>inspect(e,context.playerId,id=>cardFor(id,context))).filter(Boolean);
  return {value:sources.length*0.1,sources,actualGainConfirmed:false,
    basis:'uncalibrated-choice-prior-not-trigger-probability'};
}

function discoverValue(choice, context, {boardOpportunity=null,heldAssetFloor=0,allowDeployment=true}={}) {
  if(context.discoverDestination==='shop'){
    // Reuse the same deployment/replacement evaluator, but make acquisition a
    // paid condition. A selected shop offer never becomes an owned hand card.
    const d=discoverValue(choice,{...context,discoverDestination:'hand'},{boardOpportunity,heldAssetFloor,allowDeployment}),cost=finite(context.buyCost)&&context.buyCost>=0?context.buyCost:null,
      affordable=cost!=null&&finite(context.gold)?context.gold>=cost:null,
      capacity=Number.isSafeInteger(context.handMax)?context.hand.length<context.handMax:null,
      availableNow=affordable===true&&capacity===true,factor=availableNow?1:.25,
      expense=cost==null?0:cost*.25;
    return {...d,tempo:d.tempo*factor,growth:d.growth*factor,economy:d.economy*factor-expense,combo:d.combo*factor,risk:d.risk*factor,
      deltaTotal:d.deltaTotal*factor-expense,componentGain:d.componentGain*factor,triplePotential:d.triplePotential*factor,
      deployment:availableNow?'shop-buy-option':'shop-retain-option',resourceRealization:null,
      shopAcquisition:{destination:'shop',purchaseRequired:true,purchaseCost:cost,affordable,capacity,availableNow,
        factor,factorBasis:availableNow?'current-purchase-condition':'bounded-deferred-acquisition-prior-not-probability',
        conditionalPurchaseDelta:d.deltaTotal,conditionalResourceProjection:d.resourceRealization,
        actualGainConfirmed:false,actualGoldChange:0},
      unknown:[...d.unknown,'shop-purchase-and-owned-arrival-still-required',...(cost==null?['current-minion-buy-cost']:[]),
        ...(capacity==null?['current-hand-capacity']:[])]};
  }
  const board = context.board || [], hand = context.hand || [];
  const before = evaluateBoardValue(board, context);
  const triple=require('./triple-reward'),cards=context.cards??context.brain?.cards,
    copy=copyAcquisition(choice,context,id=>cardFor(id,context)),
    doubleVision=require('./dark-discovery').projectDoubleVision(choice,context,cards,copy.eligible),bonusCopy=doubleVision?.copy;
  if(doubleVision)choice=doubleVision.source;
  const acquiredHand=bonusCopy?[...hand,bonusCopy]:hand,
    merge=triple.forecastDiscoverTriple(choice,context,cards,copy,bonusCopy),knownMerge=merge?.status==='modeled',
    retained=doubleVision?.arrival??choice,
    heldBoard=knownMerge?merge.node.board:board,heldHand=merge?(knownMerge?merge.node.hand:hand):[...hand,retained,...(bonusCopy?[bonusCopy]:[])],
    held=merge?(knownMerge?evaluateBoardValue(heldBoard,merge.node):before)
      :evaluateBoardValue(board,{...context,hand:heldHand});
  let after = held, deployment = 'hold', replacementEntityId = null,selectedBoard=heldBoard,selectedMergeLine=null;
  const alternatives=[{value:held,board:heldBoard,hand:heldHand,deployment:'hold',removed:null,
    contribution:0,assetFloor:Math.max(0,heldAssetFloor-(held.total-before.total))}];
  // A native outcome set is one input, so compare its least complete value
  // with other inputs. Board, held resources and contribution stay together.
  const minimumWorld=(worlds,primary,extraScores=[])=>{
    const scores=worlds.map((world,i)=>world.value.total+world.contribution+world.assetFloor+(extraScores[i]??0));
    const selectedWorldIndex=scores.reduce((best,score,i)=>score<scores[best]?i:best,0),selected=worlds[selectedWorldIndex];
    return {...selected,worldAlternatives:worlds,primary:{...primary,...selected.primary,
      admissibleOutcomes:{...primary.admissibleOutcomes,selectedWorldIndex,
        scoreMin:scores[selectedWorldIndex],scoreMax:Math.max(...scores),worldScores:scores}}};
  };
  const realization=require('./selection-realization');
  const beforeResources=realization.heldResourceRealization(board,context);
  const beforeRefresh=freeRefreshChoiceOpportunity(board,context);
  let resourceContribution=0,resourceRealization={before:beforeResources,after:beforeResources,contribution:0},giftOpportunity=null,choicePrimary=null;
  const isMinion = choice.tags?.CARDTYPE === 'MINION' || cardFor(choice.cardId, context)?.type === 'Minion';
  const isSpell = ['Spell','Battleground_spell'].includes(cardFor(choice.cardId,context)?.type);
  const choiceSupported=!isMinion||require('../data/choice-capability').minionChoiceSupported(
    choice.cardId,choice.tags,cardFor(choice.cardId,context));
  const deploymentCapability={available:allowDeployment&&choiceSupported,
    reason:!choiceSupported?'played-choice-input-not-supported':!allowDeployment?'deployment-not-enabled':null};
  const observedOffer=context.discoveryHandScope?.offers.find(e=>e.id===entityId(choice)&&e.cardId===choice.cardId),
    budget=require('./decision-budget').resourcePlayBudget,choiceMs=context.brain?.actionDuration?.('choice')??1400,
    playBudget=budget(context,{priorMs:choiceMs}),burnedRewardSlot=state=>state.hand.length>=state.handMax;
  const remainingAfterChoice=observedOffer&&playBudget.known?Math.max(0,playBudget.remainingMs-choiceMs):null,
    saleMs=context.brain?.actionDuration?.('sell')??playBudget.perCardMs,
    canPlay=remainingAfterChoice===null||playBudget.physicalPlays>=1,
    canSellAndPlay=remainingAfterChoice===null||canPlay&&remainingAfterChoice>=saleMs+playBudget.perCardMs+600;
  const afterInputs=(state,n)=>remainingAfterChoice===null?state:{...state,
    conditionalRecruitRemainingMs:Math.max(0,remainingAfterChoice-(n>0?playBudget.perCardMs:0)-(n>1?saleMs:0))};
  const postChoiceContext=remainingAfterChoice===null?context:{...afterInputs(context,0),recruitRemainingMs:remainingAfterChoice};
  if(remainingAfterChoice!==null){
    const requiresSale=isMinion&&!merge&&board.length>=(context.boardMax??7);
    deploymentCapability.timeFits=requiresSale?canSellAndPlay:canPlay;
  }
  const priceWorld=(proposedBoard,proposedContext,primary,{mergeLine=null,removed=null,mode='play',priceReward=false}={})=>{
    const terminalPriced=finite(primary?.terminalDelta),canRefill=observedOffer&&isMinion&&deploymentCapability.available
      &&!primary&&proposedBoard.length<(context.boardMax??7);
    let refill=null;
    if(canRefill){
      const refillIds=proposedContext.hand.filter(e=>(!e.projectionOnly||entityId(e)===bonusCopy?.id)&&e.tags.CARDTYPE==='MINION').map(entityId);
      if(refillIds.length)refill=realization.heldResourceRealization(proposedBoard,
        {...proposedContext,resourceEntityIds:refillIds},{includeRefillState:true});
      if(refill?.conditionalPlays){
        proposedContext={...proposedContext,...refill.terminal};
        proposedBoard=proposedContext.board;
        if(Number.isFinite(proposedContext.conditionalRecruitRemainingMs))
          proposedContext={...proposedContext,conditionalRecruitRemainingMs:Math.max(0,proposedContext.conditionalRecruitRemainingMs-refill.conditionalInputMs)};
      }
    }
    const value=primary?.boardValue??evaluateBoardValue(proposedBoard,proposedContext),
      resources=primary?.heldResources??realization.heldResourceRealization(proposedBoard,proposedContext),
      claimed=new Set([...(before.heldResourceClaims||[]),...(value.heldResourceClaims||[])]),
      unclaimedGain=r=>r.sources.filter(s=>!claimed.has(s.sourceEntityId)).reduce((sum,s)=>sum+s.modeledStatGain,0),
      delta=unclaimedGain(resources)-unclaimedGain(beforeResources),
      heldContribution=terminalPriced?0:Math.sign(delta)*Math.min(2,Math.log1p(Math.abs(delta))*.18),
      refresh=freeRefreshChoiceOpportunity(proposedBoard,context),giftDelta=terminalPriced?0:refresh.value-beforeRefresh.value,
      choiceCost=require('./value-ledger').goldUtility(primary?.cost??0),
      contribution=terminalPriced?before.total+primary.terminalDelta-value.total
        :heldContribution+giftDelta-choiceCost+(primary?.resources?.value??0);
    return {value,board:proposedBoard,hand:proposedContext.hand??hand,deployment:mode,removed,
      contribution,heldContribution,assetFloor:0,resources,claimed,delta,refresh,giftDelta,primary,
      ...(mergeLine?{mergeLine:{...mergeLine,projectedBoardSize:proposedBoard.length,refillEntityIds:refill?.sources.map(r=>r.sourceEntityId)??[],
        estimatedFollowupMs:(mode==='play'?playBudget.perCardMs:0)+(refill?.conditionalInputMs??0)},
        rewardValue:priceReward?merge.reward.optionValue:0}:{})};
  };
  const lineScore=opt=>opt.value.total+opt.contribution+(opt.rewardValue??0);
  let selectedScore=lineScore(alternatives[0]);
  function consider(priced){
    alternatives.push(priced);
    if(lineScore(priced)<=selectedScore)return;
    const {value,contribution,resources,heldContribution,claimed,delta,refresh,giftDelta}=priced;
    selectedScore=lineScore(priced);after=value;deployment=priced.deployment;replacementEntityId=priced.removed;
    selectedBoard=priced.board;choicePrimary=priced.primary;selectedMergeLine=priced.mergeLine??null;
    resourceContribution=contribution+(priced.rewardValue??0);
    resourceRealization={before:beforeResources,after:resources,contribution:heldContribution,
      claimedSourceEntityIds:[...claimed],unclaimedModeledStatDelta:delta};
    giftOpportunity={before:beforeRefresh,after:refresh,contribution:giftDelta,actualGainConfirmed:false};
  }
  if(knownMerge){
    const mergeLine={status:'modeled',goldenId:merge.golden.id,goldenCardId:merge.golden.cardId,goldenStats:merge.expected.goldenStats,
      consumedEntityIds:merge.expected.owned.map(e=>e.id),boardAfterMerge:merge.capacity.boardAfterMerge,conditionalRewardKind:merge.reward.kind,
      clockObserved:playBudget.known,actualGainConfirmed:false};
    selectedMergeLine={...mergeLine,projectedBoardSize:merge.node.board.length,refillEntityIds:[],estimatedFollowupMs:0};
    alternatives[0].mergeLine=selectedMergeLine;
    consider(priceWorld(merge.node.board,afterInputs(merge.node,0),null,{mergeLine,mode:'hold'}));
    if(deploymentCapability.available&&canPlay){
      const deployed=triple.deploymentPreview(merge.node,{cards});
      if(deployed)consider(priceWorld(deployed.board,afterInputs(deployed,1),null,{mergeLine,priceReward:!burnedRewardSlot(deployed)}));
    }
  }
  if (!merge&&(isMinion||isSpell)&&deploymentCapability.available&&canPlay) {
    // The offered entity is still SETASIDE. Normalize only its hypothetical
    // deployment, leaving the original offer and current execution options
    // untouched. Otherwise zone-bound engines never participate in valuation.
    // The position of a discover offer is a menu position, not a board
    // position (and live offers often have none). Give each hypothetical
    // deployment the actual vacant slot only when the current board order is
    // observed; otherwise leave it unknown for the existing cycle boundary.
    const displayedBody=doubleVision?.arrival??choice;
    const printedTags={...cardFor(choice.cardId,context)?.tags},offeredTags={...displayedBody.tags};
    delete printedTags.ZONE_POSITION;delete offeredTags.ZONE_POSITION;
    const ordered=board.every((e,i)=>e.tags?.ZONE_POSITION===i+1);
    const deployedAt=position=>({...displayedBody,tags:{...printedTags,...offeredTags,
      CARDTYPE:'MINION',ZONE:'PLAY',CONTROLLER:context.playerId,...(ordered?{ZONE_POSITION:position}:{})}});
    const positional=[choice,...board].some(e=>e.enchantments?.some(a=>a.cardId==='BG36_MidGameEffect_000t9e2'));
    const build=(base,at)=>{
      const rows=[...base.slice(0,at),deployedAt(at+1),...base.slice(at)];
      return ordered?rows.map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}})):rows;
    };
    const possibilities = !isMinion?[{board,removed:null}]:board.length < 7
      ?(positional?Array.from({length:board.length+1},(_,i)=>({board:build(board,i),removed:null}))
        :[{board:[...board,deployedAt(board.length+1)],removed:null}])
      :board.flatMap((e,i)=>{
        if(!positional)return [{board:board.map((x,j)=>i===j?deployedAt(i+1):x),removed:entityId(e)}];
        const rest=board.filter((_,j)=>j!==i);
        return Array.from({length:rest.length+1},(_,position)=>({board:build(rest,position),removed:entityId(e)}));
      });
    for (const option of possibilities) {
      if(option.removed!=null&&!canSellAndPlay)continue;
      const primaries=isMinion?realization.choiceMinionPrimaries(choice,option.board,{...postChoiceContext,hand:acquiredHand})
        :realization.choiceSpellPrimaries(choice,option.board,context);
      if(!isMinion&&!primaries.length)continue;
      if(isMinion&&!primaries.length&&context.pendingChoice?.source===require('./tomb-turning').ID)continue;
      if(isMinion&&!primaries.length&&require('./quilboar-cycle').isQuilboarChoice(choice.cardId))continue;
      // Compare spending on an optional activation with deploying the same body and keeping the gold.
      const optional=primaries.some(primary=>['activation','activation-spell-supply'].includes(primary.kind));
      const branches=optional?[null,...primaries]:primaries.length?primaries:[null];
      for(const primary of branches){
      const pricedWorlds=(primary?.admissibleOutcomes?.outcomes??[primary]).map(world=>{
        const worldPrimary=primary?.admissibleOutcomes?{...primary,...world,admissibleOutcomes:undefined}:primary,
          proposedBoard=worldPrimary?.board||option.board,proposedContext=worldPrimary?.forecastContext
            ??afterInputs({...context,hand:acquiredHand},option.removed!=null?2:1);
        return priceWorld(proposedBoard,proposedContext,worldPrimary,{removed:option.removed});
      });
      consider(primary?.admissibleOutcomes?minimumWorld(pricedWorlds,primary):pricedWorlds[0]);
      }
    }
  }
  let combatOpportunity=null,opportunityValue=0,heldFloor=0;
  if(boardOpportunity||heldAssetFloor){
    const forecasts=boardOpportunity?alternatives.map(option=>(option.worldAlternatives??[option])
      .map(world=>boardOpportunity(world.board,world.hand))):[];
    // Compare the whole set or fall back to the original local valuation.
    // A timeout must not privilege the first deployment evaluated.
    const complete=forecasts.length>0&&forecasts.every(group=>group.every(f=>finite(f?.value)));
    const best=alternatives.reduce((best,original,i)=>{
      const option=original.worldAlternatives?minimumWorld(original.worldAlternatives,original.primary,
        complete?forecasts[i].map(f=>f.value):[]):original,
        worldIndex=option.primary?.admissibleOutcomes?.selectedWorldIndex??0,
        forecast=complete?forecasts[i][worldIndex]:null,
        score=lineScore(option)+option.assetFloor+(forecast?.value??0);
      return !best||score>best.score?{option,i,score,forecast}:best;
    },null),option=best.option;
    after=option.value;deployment=option.deployment;replacementEntityId=option.removed;
    selectedBoard=option.board;choicePrimary=option.primary||null;
    selectedMergeLine=option.mergeLine??null;
    resourceContribution=option.contribution+(option.rewardValue??0);heldFloor=option.assetFloor;
    giftOpportunity=option.refresh?{before:beforeRefresh,after:option.refresh,contribution:option.giftDelta,actualGainConfirmed:false}:null;
    opportunityValue=complete?best.forecast.value:0;
    combatOpportunity=boardOpportunity?{...(complete?best.forecast:{value:0,status:'unavailable'}),
      complete,alternatives:alternatives.length,deployment,replacementEntityId,
      actualGainConfirmed:false}:null;
    resourceRealization=option.resources?{before:beforeResources,after:option.resources,contribution:option.heldContribution,
      claimedSourceEntityIds:[...option.claimed],unclaimedModeledStatDelta:option.delta}
      :{before:beforeResources,after:beforeResources,contribution:0};
  }
  const compositions = assessCompositions(context, context.catalog || catalog);
  const acquired = merge?null:assessCompositions({ ...context, hand: [...hand, choice] }, context.catalog || catalog);
  let componentGain = 0;
  for (const route of compositions.filter(r => r.available)) {
    const next = acquired?.find(r => r.id === route.id);
    if (next?.available) {
      const existingAxes = Object.values(route.strategyScores || {}).filter(v => v === 1).length;
      const gained = Math.max(0, (next.evidenceScore || 0) - (route.evidenceScore || 0));
      const completesAxes = route.missingAxes?.length > 0 && next.missingAxes?.length === 0;
      componentGain = Math.max(componentGain, gained * (existingAxes ? 0.2 : 0.1)
        + (completesAxes ? 0.2 : 0));
    }
  }
  // A named route component alone is not a realized deployment or growth.
  // Once its primary is priced, do not award that same choice a second
  // route-completion bonus; retain the unpriced boundary for held-only cards.
  if(choicePrimary||deployment==='hold'&&after.total===before.total)componentGain=0;
  const doubleVisionTriple=!!(knownMerge&&bonusCopy&&merge.expected.owned.some(e=>e.id===bonusCopy.id));
  const triplePotential = knownMerge?0:copy.completes ? copy.requiredCopies === 2 ? 0.65 : 0.9
    : copy.eligible && copy.ownedIds.length === 1 ? 0.12 : 0;
  const selected=selectedBoard.find(e=>entityId(e)===(merge?.golden?.id??entityId(choice))),
    endGift=selected&&require('./spell-siphon').currentEndTurnStats(selected,context.playerId,id=>cardFor(id,context)),
    endTurnGiftDetail=endGift&&after.endTurnCycleDetail?.events?.some(e=>e.sourceEntityId===entityId(choice)
      &&e.attack===endGift.attack&&e.health===endGift.health)?endGift:null,
    periodicGiftDetail=(after.localPotential||[]).find(e=>e.kind==='periodic-tribe-minion-gift'&&e.sourceEntityId===entityId(choice))||null;
  return { tempo: after.tempo - before.tempo, growth: after.growth - before.growth,
    economy: after.economy - before.economy, combo: after.combo - before.combo,
    risk: after.risk - before.risk, deltaTotal: after.total - before.total+resourceContribution+opportunityValue+heldFloor,
    resourceRealization,giftOpportunity,combatOpportunity,choicePrimary:choicePrimary?{...choicePrimary,board:undefined,boardValue:undefined,forecastContext:undefined,heldResources:undefined,
      ...(choicePrimary.admissibleOutcomes?{admissibleOutcomes:{scope:choicePrimary.admissibleOutcomes.scope,
        completeTransitions:choicePrimary.admissibleOutcomes.completeTransitions,
        worldCount:choicePrimary.admissibleOutcomes.outcomes.length,
        selectedWorldIndex:choicePrimary.admissibleOutcomes.selectedWorldIndex,
        scoreMin:choicePrimary.admissibleOutcomes.scoreMin,scoreMax:choicePrimary.admissibleOutcomes.scoreMax,
        worldScores:choicePrimary.admissibleOutcomes.worldScores}}:{})}:null,
    endTurnGiftDetail,periodicGiftDetail,delayedGiftDetail:(after.delayedGiftDetail||[]).filter(e=>e.sourceEntityId===entityId(choice)),
    combatGiftDetail:(after.combatGiftDetail||[]).filter(e=>e.sourceEntityId===entityId(choice)),
    combatLeftGiftDetail:(after.combatLeftGiftDetail||[]).filter(e=>e.sourceEntityId===entityId(choice)),
    playedGiftDetail:(after.playedGiftDetail||[]).filter(e=>e.entityId===entityId(choice)),
    componentGain, triplePotential, doubleVisionTriple, deployment, deploymentCapability, replacementEntityId,
    gilded:observedOffer?.gilded===true,
    ...(doubleVision?{doubleVisionAcquisition:{
      copyModeled:!!bonusCopy,copyConsumed:doubleVisionTriple,
      handAfterAcquisition:doubleVision.reason||merge&&!knownMerge?null:heldHand.length,
      reason:doubleVision.reason??null,actualGainConfirmed:false}}:{}),
    tripleComparison:selectedMergeLine??(merge?{status:'unresolved',reasons:merge.reasons}:null),
    deploymentPosition:deployment==='play'&&selected?selectedBoard.findIndex(e=>entityId(e)===entityId(choice))+1:null,
    unknown: [...new Set([...before.unknown, ...after.unknown,
      ...(!choiceSupported?['played-choice-input-not-supported']:[]),
      ...(context.pendingChoice?.source===require('./tomb-turning').ID?['tomb-offer-arrival-play-and-death-unobserved']:[]),
      ...(choicePrimary&&choicePrimary.kind!=='tomb-turning-play-death'&&choicePrimary.kind!=='battlecry-resource-supply'
        ?[choicePrimary.kind.startsWith('activation')?'activation-primary-and-actual-deployment-unconfirmed':'choose-one-primary-and-actual-deployment-unconfirmed']:[]),
      ...(choicePrimary?.unknown||[]),
      ...(merge?.reasons||[]),
      ...(doubleVision?.reason?[doubleVision.reason]:[]),
      ...(triplePotential ? [copy.reward === 'hero-coin' ? 'hero-coin-after-merge-and-play' : 'triple-reward-outcome'] : [])])] };
}

// Only a narrow, locally mapped trinket effect is supplied. Hero execution
// mastery is never inferred from hero identity, placement, or ability text.
function builtInHeroProfile(id, context) {
  // Narrow identity map checked against local hero/power IDs and registered
  // live-target-verified policies. It asserts policy coverage, not hero mastery.
  const powerId = { TB_BaconShop_HERO_22: 'TB_BaconShop_HP_024', TB_BaconShop_HERO_62: 'TB_BaconShop_HP_068' }[baseHero(id)];
  if (!powerId) return null;
  const effect = effectProfile(powerId);
  if (!effect || !['friendly-reborn', 'tavern-lock'].includes(effect.targetPolicy)) return null;
  const targets = context.heroPowerTargets?.[powerId];
  const legal = Array.isArray(targets) ? new Set(targets) : new Set();
  const powerCost = context.powerCosts?.[powerId] ?? context.powerCosts?.[baseHero(id)] ?? null;
  const profile = { requiredCapabilities: ['heroPower', effect.targetPolicy], powerId, powerCost,
    source: `src/data/effects.js:${powerId}`, coverage: effect.coverage,
    generality: 0.2, availableNow: false, immediate: {}, unknown: [] };
  if (!Array.isArray(targets)) profile.unknown.push('heroPowerTargets');
  if (effect.targetPolicy === 'friendly-reborn') {
    const board = context.board || [], before = evaluateBoardValue(board, context).tempo;
    let best = 0;
    for (const [i, e] of board.entries()) {
      const hasReborn = e.tags && Object.prototype.hasOwnProperty.call(e.tags, 'REBORN')
        ? !!e.tags.REBORN : (cardFor(e.cardId, context)?.mechanics || []).includes('REBORN');
      if (!legal.has(entityId(e)) || hasReborn) continue;
      const after = board.map((x, j) => i === j ? { ...x, tags: { ...x.tags, REBORN: 1 } } : x);
      best = Math.max(best, evaluateBoardValue(after, context).tempo - before);
    }
    profile.availableNow = best > 0;
    profile.immediate.tempo = best;
  } else {
    profile.availableNow = (context.shop || []).some(e => legal.has(entityId(e))) && (context.hand || []).length < 10;
    if (!finite(context.survivalTurns)) profile.unknown.push('deferred-payoff-horizon');
    if (finite(context.survivalTurns) && context.survivalTurns > effect.effect.unlockAfterTurns
        && finite(context.buyCost) && finite(powerCost)) {
      profile.immediate.economy = Math.max(0, context.buyCost - powerCost) * 0.25;
    }
  }
  return profile;
}

function rankSelections({ kind, choices = [], context = {}, stats = null, capabilities = context.capabilities || {} } = {}) {
  if (!['hero', 'trinket', 'discover'].includes(kind)) throw new TypeError('kind must be hero, trinket, or discover');
  const ctx = { ...context, capabilities, board: context.board || [], hand: context.hand || [] };
  const baseContext=ctx;
  const rows = choices.filter(Boolean).map(choice => {
    const discoverProjection=baseContext.discoveryGrowthProjection,sourceRemoved=discoverProjection&&require('./hookfang-discovery').rewardMayRemoveSource(choice,baseContext,baseContext.brain?.cards),
      ctx=discoverProjection&&!sourceRemoved?{...baseContext,board:discoverProjection.board,hand:discoverProjection.hand}:baseContext;
    const index = choices.indexOf(choice), id = choice.cardId || (typeof choice.id === 'string' ? choice.id : '');
    const reasons = [], unknown = new Set();
    if(sourceRemoved)unknown.add('hookfang-discovery-copy-trigger-order-unobserved');
    if (!id) unknown.add('cardId');
    const name = choice.name || cardFor(id, ctx)?.name || null;
    const statistics = statisticsFor(kind, id, stats, ctx);
    statistics.unknown.forEach(x => unknown.add(x));
    let profile = get(ctx.selectionProfiles, id) || (kind === 'hero' ? builtInHeroProfile(id, ctx) : trinketRuleValue(id, ctx, choice));
    if (kind !== 'hero' && cardFor(id, ctx)?.isBaconPool === false
      && !(kind === 'trinket' && isTrinketDefinition(cardFor(id, ctx)))) {
      profile = null; unknown.add('profile-unavailable');
    }
    let tempo = 0, growth = 0, economy = 0, combo = 0, executionPenalty = 0, risk = 0, profileFactor = 0;
    let componentGain = 0, triplePotential = 0, deployment = null, deploymentCapability=null, replacementEntityId = null, deploymentPosition=null, deltaTotal = 0, resourceRealization=null,shopAcquisition=null,choicePrimary=null,tripleComparison=null,doubleVisionAcquisition=null,combatGiftDetail=[],combatLeftGiftDetail=[];
    const required = profile?.requiredCapabilities;
    const coverage = capabilityCoverage(required || [], capabilities);
    if (kind === 'hero' && !Array.isArray(required)) {
      const power = heroPowerStrategy(id, null, ctx.brain?.cards);
      unknown.add('ability-profile');
      executionPenalty = power.mode === 'triggered' ? 0
        : power.mode === 'choice' ? 0.1
          : power.executable ? 0.1 : 0.8;
      reasons.push(power.mode === 'triggered' ? '英雄技能自动触发，收益依实时局面兑现'
        : power.mode === 'choice' ? '英雄技能按实际选择项决定'
          : power.executable ? '英雄技能已有安全执行模型'
            : '英雄技能尚缺可靠执行模型');
    } else if (kind !== 'discover' && !Array.isArray(required)) {
      unknown.add('ability-profile'); executionPenalty = 0.8;
    } else {
      executionPenalty = coverage.unsupported.length * 1.25 + coverage.unknown.length * 0.5;
      coverage.unknown.forEach(k => unknown.add(`capability:${k}`));
    }
    const quote=kind==='trinket'?require('./offered-power-state').trinketCost(choice,ctx,cardFor(id,ctx)):null;
    let cost = kind !== 'trinket' ? 0 : Object.hasOwn(choice.tags||{},'COST') ? choice.tags.COST
      : Object.hasOwn(choice,'cost') ? choice.cost : Object.hasOwn(ctx.costs||{},id) ? ctx.costs[id] : quote?.value??null;
    const costBasis=quote?.value===cost?quote.basis:cost!=null?'explicit-choice-cost':'unobserved';
    if (!finite(cost) || cost < 0) { cost = null; unknown.add('cost'); }
    const gold = finite(ctx.gold) && ctx.gold >= 0 ? ctx.gold : null;
    const affordable = cost === 0 ? true : cost !== null && gold !== null ? gold >= cost : null;
    if (kind === 'trinket' && gold === null) unknown.add('gold');
    const remainingGold = cost !== null && gold !== null ? gold - cost : null;
    const purchasesRemaining = remainingGold !== null && finite(ctx.buyCost) && ctx.buyCost > 0
      ? Math.floor(Math.max(0, remainingGold) / ctx.buyCost) : null;
    if (kind === 'trinket') {
      if (!finite(ctx.buyCost) || ctx.buyCost <= 0) unknown.add('buyCost');
      if (cost !== null) economy -= cost * 0.25;
      if (purchasesRemaining !== null) {
        const lostBuys = Math.floor(gold / ctx.buyCost) - purchasesRemaining;
        economy -= lostBuys * (finite(ctx.health) && ctx.health <= 10 ? 0.8 : 0.35);
      }
    }
    const survivalTurns = finite(ctx.survivalTurns) ? clamp(ctx.survivalTurns, 0, 6)
      : finite(ctx.health) && ctx.health <= 10 ? 1 : 2;
    if (!finite(ctx.survivalTurns)) unknown.add('survivalTurns');
    if (kind === 'discover') {
      const d = discoverValue(choice, ctx);
      ({ tempo, growth, economy, combo, risk, componentGain, triplePotential, deployment, deploymentCapability, replacementEntityId, deploymentPosition, deltaTotal,resourceRealization,shopAcquisition,tripleComparison } = d);
      if(deploymentCapability?.reason==='played-choice-input-not-supported')
        reasons.push('当前抉择出牌链尚未接通，不计立即上场和附带成长；保留实际入手及合成机会');
      if(deployment==='hold'&&deploymentCapability?.timeFits===false)
        reasons.push('当前剩余时间不足以完成选牌后的上场步骤，按入手保留比较');
      choicePrimary=d.choicePrimary;
      doubleVisionAcquisition=d.doubleVisionAcquisition;
      if(d.gilded)reasons.push('按已见金色身材和技能比较镀金赐福，三连奖励为零');
      combatGiftDetail=d.combatGiftDetail;
      if(combatGiftDetail.length)reasons.push('已观察的复制赐福按上场后战斗空位比较，实际触发顺序待确认');
      combatLeftGiftDetail=d.combatLeftGiftDetail;
      if(combatLeftGiftDetail.length)reasons.push('已观察的左邻攻击赐福按上场位置和当前邻居比较，实际触发顺序待确认');
      if(d.delayedGiftDetail.length)reasons.push('已观察的延迟翻倍按留场和存活条件计入未来收益，当前属性不提前翻倍');
      if(d.playedGiftDetail.length)reasons.push('出牌成长按留场、存活和未来可出牌的条件估值');
      if(d.endTurnGiftDetail)reasons.push(`已观察的赐福按回合结束 +${d.endTurnGiftDetail.attack}/+${d.endTurnGiftDetail.health} 比较，实际成长待确认`);
      if(d.periodicGiftDetail)reasons.push('已观察的赐福按留场、存活及手牌空间比较延迟随机随从机会，实际到账后重算');
      if(choicePrimary?.kind==='quilboar-gems')reasons.push(`按当前鲜血宝石强度比较上场后的已知全队成长 ${choicePrimary.modeledStatGain} 属性；实际抉择和效果待确认`);
      if(choicePrimary?.kind==='quilboar-choice')reasons.push(choicePrimary.chooseBothGrant
        ?'本次范达尔佑护保证选中牌拥有双效果，比较提质与产物用途；实际到手和出牌后重算'
        :'按当前抉择效果比较宝石提质、产牌用途和免费刷新；双效果使用本张牌或当前先行者的已知状态，实际部署和到账后重算');
      if(choicePrimary?.kind==='quilboar-spell-choice')reasons.push(choicePrimary.chooseBothGrant
        ?'本次范达尔佑护保证选中法术拥有双效果，按现有施放链比较当前成长和条件资源；到账后重新选目标与分支'
        :'按现有抉择法术施放链比较分支、当前目标和条件资源；延迟收益与未知发现不计入当前场面');
      if(choicePrimary?.kind==='activation-spell-supply')reasons.push(`上场后可支付${choicePrimary.cost}金，预计能拿到${choicePrimary.arrivals}张香蕉果盘；实际属性和合法目标到手后重算`);
      if(choicePrimary?.kind==='battlecry-resource-supply'){
        const kind=choicePrimary.selection?.kind==='golden-tier'?`${choicePrimary.selection.tier}星金色随从`:'战吼产物';
        reasons.push(`按剩余手牌空间比较上场后可获得的${choicePrimary.arrivals}张${kind}，到账后按实见牌重算`);
      }
      if(choicePrimary?.kind==='activation')reasons.push(`比较上场后发动消耗 ${choicePrimary.cost} 金及 ${choicePrimary.modeledStatGain} 属性增量；实际目标和效果待确认`);
      if(choicePrimary?.kind==='native-battlecry')reasons.push(`按腾位后打出的已知战吼比较整队收益，预计留场随从获得 ${choicePrimary.modeledStatGain} 点属性`);
      if(choicePrimary?.kind==='tavern-spell-cast')reasons.push('按本回合打出后的场面、资源与可用时间比较，入手后重新绑定合法目标');
      if(d.giftOpportunity?.contribution>0){
        reasons.push('已观察的亡语免费刷新按战斗触发与下回合存活条件估值，实际到账后重算');
        unknown.add('free-refresh-deathrattle-trigger-and-use-unobserved');
      }
      if(resourceRealization?.contribution>0)reasons.push(`已持有资源在部署后的已知成长增量 ${resourceRealization.unclaimedModeledStatDelta} 属性（模型；待实际兑现）`);
      d.unknown.forEach(x => unknown.add(x));
      if (componentGain > 0) reasons.push('补齐当前阵容缺失组件');
      if(tripleComparison?.status==='modeled')reasons.push(`同名牌合成后余${tripleComparison.boardAfterMerge}个随从，按金色形态及手中补位比较至${tripleComparison.projectedBoardSize}个随从，合成到账后重算`);
      if(doubleVisionAcquisition?.copyModeled)reasons.push(d.doubleVisionTriple
        ?'双重幻象副本按已见同名牌参与本次合成，到账后重算'
        :'双重幻象预计额外获得一张同名随从，实际入手后重算');
      if(doubleVisionAcquisition?.reason==='double-vision-second-arrival-capacity-unobserved')
        reasons.push('当前手牌空间不足两格，额外副本的到账等待游戏确认');
      else if (triplePotential > 0) reasons.push(ctx.heroCardId === 'BG34_HERO_002'
        ? '保留普通牌两张合金色机会；打出后的酒馆币待观察'
        : '保留普通牌三连潜力；发现结果未知');
      if(tripleComparison?.status!=='modeled')reasons.push(ctx.discoverDestination==='shop'?'替换进入酒馆后仍需购买，按条件购买价值比较，未计为免费入手'
        :deployment === 'hold' ? '当前整队价值支持先留手' : '按整队替换增量评估入场');
    }
    if (profile) {
      const priorComponents = tempo + growth + economy + combo;
      if (profile.reason) reasons.push(profile.reason);
      if(profile.combatRepeat?.value>0)reasons.push('已观察的战斗开始效果可额外触发；购买和战斗结果待确认');
      for (const item of profile.unknown || []) unknown.add(item);
      const components = new Set([...ctx.board, ...ctx.hand].map(e => canonicalId(e.cardId, ctx.catalog)));
      const needs = profile.requiredComponents || [];
      const matches = needs.filter(id => components.has(id));
      const componentReady = !needs.length || (profile.componentMode === 'any' ? matches.length > 0 : matches.length === needs.length);
      let factor = componentReady ? 1 : 0;
      if (profile.availableNow === false) factor = 0;
      if (kind === 'hero' && Object.prototype.hasOwnProperty.call(profile, 'powerCost')) {
        if (!finite(profile.powerCost) || profile.powerCost < 0) { unknown.add('powerCost'); factor = 0; }
        else if (gold === null || profile.powerCost > gold) factor = 0;
      }
      if (!componentReady) reasons.push(`尚缺效果组件：${needs.filter(id => !components.has(id)).join('、')}`);
      if (profile.counter) {
        const n = ctx.counters?.[profile.counter];
        if (!finite(n)) { unknown.add(`counters.${profile.counter}`); factor = 0; }
        else factor *= clamp(n / (finite(profile.counterScale) && profile.counterScale > 0 ? profile.counterScale : 1), 0, 5);
      }
      if (Object.prototype.hasOwnProperty.call(profile, 'payoffCost')) {
        if (!finite(profile.payoffCost) || profile.payoffCost < 0) { unknown.add('payoffCost'); factor = 0; }
        else if (remainingGold === null || remainingGold < profile.payoffCost) { factor = 0; reasons.push('购买后不足以兑现效果'); }
      }
      const abilityFactor = Array.isArray(required) ? coverage.ratio : 0;
      factor *= abilityFactor;
      profileFactor = factor;
      const immediate = profile.immediate || {};
      tempo += (finite(immediate.tempo) ? immediate.tempo : 0) * factor;
      growth += (finite(immediate.growth) ? immediate.growth : 0) * factor;
      economy += (finite(immediate.economy) ? immediate.economy : 0) * factor;
      const turns = Math.max(0, survivalTurns - (finite(profile.delayTurns) ? Math.max(0, profile.delayTurns) : 0));
      growth += (finite(profile.growthPerTurn) ? Math.max(0, profile.growthPerTurn) : 0) * turns * factor;
      if (kind === 'hero' && finite(profile.generality)) combo += clamp(profile.generality, 0, 1) * abilityFactor;
      if (kind === 'discover') deltaTotal += tempo + growth + economy + combo - priorComponents;
      reasons.push(`组件与能力兑现系数 ${factor.toFixed(2)}，预计兑现窗口 ${survivalTurns} 回合（启发式）`);
    } else if ((kind === 'trinket' || kind === 'hero') && ctx.experiment?.taxonomyFallback !== false && ctx.brain?.experiment?.taxonomyFallback !== false
      && (kind !== 'trinket' || trinketDefinitionMatchesCatalog(id, cardFor(id, ctx), choice))) {
      const effect = evaluateEntityUtility(id, ctx, choice);
      if (effect.pendingChoice) reasons.push('抉择收益等实际选项出现后计算');
      if (effect.unpricedCondition) reasons.push(`条件尚待确认，${effect.unpricedCondition}`);
      if (effect.score !== 0) {
        const scale = 0.35;
        tempo += effect.breakdown.tempo * scale;
        growth += effect.breakdown.growth * scale;
        economy += effect.breakdown.economy * scale;
        combo += effect.breakdown.synergy * scale;
        reasons.push(`按当前局面的卡牌效果估算收益 ${(effect.score * scale).toFixed(2)}`);
      }
    }
    if (kind === 'hero' && profile?.powerCost !== undefined) {
      if (!finite(profile.powerCost) || profile.powerCost < 0) unknown.add('powerCost');
      else if (gold === null) unknown.add('gold');
      else if (profile.powerCost > gold) { executionPenalty += 0.5; reasons.push('当前金币不足以使用技能'); }
      else if (profile.availableNow !== false) economy -= profile.powerCost * 0.15;
    }
    if (executionPenalty) reasons.push(`能力覆盖惩罚 ${executionPenalty.toFixed(2)}`);
    if (statistics.estimatedPlacement !== null) reasons.push(`统计名次 ${statistics.estimatedPlacement.toFixed(2)}，证据权重 ${statistics.weight.toFixed(2)}`);
    else reasons.push('没有可用名次估计，按已知局面和能力评分');
    if (kind === 'trinket') reasons.push(cost === null ? '费用未知' : `花费${cost}金；购买后可买${purchasesRemaining ?? '未知'}张随从`);
    let acquisitionValue=0,acquisitionProjection=null,combatChoiceValue=0,combatChoiceProjection=null;
    const combatOpportunity=kind==='trinket'&&profile?.combatRuleSource&&typeof ctx.combatChoiceOpportunity==='function'
      ?ctx.combatChoiceOpportunity(choice):null;
    if(kind==='trinket'&&profile?.knownAcquisition?.count===1){
      const grant=profile.knownAcquisition,c=cardFor(grant.previewEntity?.cardId??grant.cardId,ctx);
      if(c?.type==='Minion'&&finite(c.attack)&&finite(c.health)&&(!grant.requiresPreview||grant.previewEntity)){
        const used=new Set([...ctx.board,...ctx.hand,...(ctx.trinkets||[])].map(entityId));
        let rewardId=2000000000;while(used.has(rewardId))rewardId--;
        const reward=grant.previewEntity?{...structuredClone(grant.previewEntity),id:rewardId,projectionOnly:true,
          tags:{...grant.previewEntity.tags,ZONE_POSITION:ctx.hand.length+1}}:
          {id:rewardId,cardId:c.id,projectionOnly:true,
           tags:{...c.tags,CARDTYPE:'MINION',ZONE:'HAND',CONTROLLER:ctx.playerId,
            ATK:c.attack,HEALTH:c.health,DAMAGE:0,SILENCED:0,DORMANT:0,ZONE_POSITION:ctx.hand.length+1}};
        const native=grant.previewState,assetFloor=grant.mergeProjections?.length?0:grant.baseResourceValue||0,
          withoutReward=native?{...ctx,...native,
          trinkets:ctx.trinkets,hand:native.hand.filter(e=>entityId(e)!==entityId(grant.previewEntity))}:ctx,
          preludeDelta=native?evaluateBoardValue(withoutReward.board,withoutReward).total-evaluateBoardValue(ctx.board,ctx).total:0,
          postCost={...withoutReward,gold:remainingGold??ctx.gold},
          d=discoverValue(reward,postCost,{boardOpportunity:combatOpportunity,
            heldAssetFloor:assetFloor,allowDeployment:ctx.capabilities.play===true});
        acquisitionValue=Math.max(assetFloor,d?preludeDelta+d.deltaTotal+d.componentGain+d.triplePotential:0)*profileFactor;
        acquisitionProjection={cardId:grant.cardId,resultCardId:c.id,scope:'hypothetical-known-reward-no-input-authority',
          ...(native?{nativeAcquisitionDelta:preludeDelta,mergeProjections:grant.mergeProjections??[],
            nativeHandAfter:native.hand.map(e=>({entityId:entityId(e),cardId:e.cardId})),nativeBoardAfter:native.board.map(e=>({entityId:entityId(e),cardId:e.cardId}))}:{}),
          deployment:d?.deployment??'hold',replacementEntityId:d?.replacementEntityId??null,
          deploymentValue:d?.deltaTotal??null,heldAssetFloor:assetFloor,total:acquisitionValue,
          combatOpportunity:d?.combatOpportunity??null,
          ...(grant.previewEntity?{rewardStats:{attack:reward.tags.ATK,health:reward.tags.HEALTH},
            statBounds:structuredClone(reward.statBounds??null),amountBasis:grant.previewUnknown?.length?'native-known-counter-lower-bound':'native-shared-hand-factory'}:{}),
          actualGainConfirmed:false,unknown:[...(d?.unknown||['reward-deployment-not-evaluated']),...(grant.previewUnknown||[])]};
        reasons.push('按已知奖励的整队替换与留手资源价值比较，奖励到账后重新观测');
        if(d?.combatOpportunity?.complete){unknown.delete('combat-deathrattle-outcome-not-projected');
          unknown.add('combat-growth-conditional-on-observed-opponent');
          reasons.push('同一部署终态比较饰品战斗与永久成长增量，未将预测属性写回当前场面');}
      }
      else if(grant.requiresPreview){
        acquisitionValue=(grant.baseResourceValue||0)*profileFactor;
        acquisitionProjection={cardId:grant.cardId,scope:'known-identity-hand-asset; native-stats-unobserved',
          total:acquisitionValue,actualGainConfirmed:false,unknown:grant.previewUnknown||['reward-native-preview-unavailable']};
      }
    }
    const initialGrant=profile?.knownAcquisition;
    if(combatOpportunity&&(initialGrant?.count===0||initialGrant?.requiresPreview&&!initialGrant.previewEntity)){
      const forecast=combatOpportunity(ctx.board,ctx.hand);
      if(finite(forecast?.value)){
        combatChoiceValue=forecast.value*profileFactor;
        const deployment=initialGrant.count===0&&!unknown.has('current-hand-capacity-unobserved')?'no-reward':'reward-unobserved';
        combatChoiceProjection={...forecast,complete:true,deployment,actualGainConfirmed:false};
        unknown.delete('combat-deathrattle-outcome-not-projected');
        unknown.add('combat-growth-conditional-on-observed-opponent');
        reasons.push('基于当前场面比较饰品的战斗被动，初始奖励以实际到账为准');
      }
    }
    const discoveryLife=kind==='discover'?ctx.discoveryLifeOffers?.get(entityId(choice)):null;
    if(discoveryLife){
      risk+=discoveryLife.cost;
      deltaTotal-=discoveryLife.cost;
      reasons.push(discoveryLife.netDamage===null
        ?`按该随从等级计 ${discoveryLife.amount} 点伤害；实际回溯待观察`
        :`该随从触发 ${discoveryLife.amount} 点伤害，按现有回溯与护甲推演净损失 ${discoveryLife.netDamage}`);
    }
    const total = (kind === 'discover' ? deltaTotal : tempo + growth + economy + combo - risk)
      + acquisitionValue+combatChoiceValue
      + componentGain + triplePotential + statistics.contribution - executionPenalty;
    const gift=choice.darkGiftCardId||ctx.darkGiftCardId;
    const giftRule=gift?require('./dark-discovery').giftEligibility(choice,gift,{
      round:ctx.darkGiftOfferOrigin?ctx.round:null,originCardId:ctx.darkGiftOfferOrigin}):null;
    const gifts=choice.darkGift?.eligibility||[];
    const giftConflict=giftRule?.eligible===false||gifts.some(r=>r.eligible===false);
    if(giftConflict)reasons.push('当前规则排除此随从与黑暗之赐组合');
    const eligible = !giftConflict && choice.locked !== true && choice.legal !== false && affordable !== false&&discoveryLife?.allowed!==false;
    if (choice.locked === true || choice.legal === false) reasons.push('当前候选被锁定或不合法');
    return { id, cardId: id, name, entityId: entityId(choice) ?? null, index, total, tempo, growth, economy, combo, risk,
      executionPenalty, componentGain, triplePotential, deltaTotal, deployment, deploymentCapability, replacementEntityId,deploymentPosition,resourceRealization,shopAcquisition,choicePrimary,
      ...(tripleComparison?{tripleComparison}:{}),...(doubleVisionAcquisition?{doubleVisionAcquisition}:{}),combatGiftDetail,combatLeftGiftDetail,
      acquisitionValue,acquisitionProjection,combatChoiceValue,combatChoiceProjection,...(discoveryLife?{discoveryLife}:{}),
      ...(profile?.combatRepeat?{combatRepeat:profile.combatRepeat}:{}),
      cost, costBasis, affordable, eligible, remainingGold, purchasesRemaining, estimatedPlacement: statistics.estimatedPlacement,
      statistics, evidenceQuality: { statistics: statistics.status,
        abilities: !Array.isArray(required) ? 'unknown' : coverage.complete ? 'supported' : 'partial',
        abilitySource: profile?.source || null, powerId: profile?.powerId || null,
        model: 'heuristic-utility-v2' }, reasons, unknown: [...unknown].sort() };
  });
  const eligibility = row => !row.eligible ? 0 : row.affordable === null ? 1 : 2;
  rows.sort((a, b) => eligibility(b) - eligibility(a) || b.total - a.total
    || hash(ctx.seed, a.id || a.name) - hash(ctx.seed, b.id || b.name) || a.id.localeCompare(b.id)
    || String(a.entityId).localeCompare(String(b.entityId)));
  return rows.map((row, i) => ({ ...row, rank: i + 1 }));
}

module.exports = { rankSelections };
