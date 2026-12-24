'use strict';
const _modUtil = require('node:util');

const {goldAfterUpgrade}=require('../brain/tempo-plan');

// Compare the two observed-shop branches in the same heuristic units. The
// tier bonus is an explicit option-value prior, not a probability or a claim
// about unseen cards. Tempo gates remain hard constraints at survival health.
// The current search can settle a single tier payment even if its two deeper
// searches expire. Retain only what that search actually compared.
function currentCatchupPrefix(search,tradeoff,tier,boardSize,handSize,survivalRisk){
  if(!search?.plan?.rootUpgrade||!tradeoff?.upgrade||boardSize!==7||survivalRisk?.riskBand!=='safe'||!Number.isFinite(survivalRisk.effectiveHealth)
    ||!['won','tied'].includes(search.previousResult))return null;
  const root=search.plan?.rootUpgrade,lines=search.plan?.lines??[];
  const upgrade=lines.find(l=>l.steps?.length===1&&l.steps[0].kind==='techUp'&&l.steps[0].entityId===root?.action.entityId);
  if(!upgrade||upgrade.searchStatus!=='complete'||upgrade.completion?.closed!==true
    ||root.tier!==tier+1||root.cost!==tradeoff.upgradeCost||root.resourceOutcome.gold!==tradeoff.upgrade.goldAfter
    ||root.resourceOutcome.boardSize!==boardSize||root.resourceOutcome.handSize!==handSize
    ||upgrade.scoreBreakdown?.tempo!==0||upgrade.scoreBreakdown.risk!==0||upgrade.scoreBreakdown.nextEndTurn!==0)return null;
  const stay=lines.filter(l=>l.completion?.closed&&l.steps?.length&&l.steps.every(a=>a.kind!=='techUp'));
  if(!stay.length||stay.some(l=>l.score>0))return null;
  const firstActions=stay.map(l=>l.steps[0]);
  for(const action of search.legal){
    if(['play','activate','heroPower','darkGift'].includes(action.kind)
      &&!firstActions.some(a=>a.kind===action.kind&&a.entityId===action.entityId))return null;
    if(action.kind!=='buy')continue;
    const offer=search.candidates.find(c=>c.shopEntity===action.entityId&&c.action.kind==='buy');
    if(!offer||!Number.isFinite(offer.cost)||offer.cost>root.resourceOutcome.gold||offer.satisfiesSale)return null;
    if(offer.addHand?.tags?.CARDTYPE!=='MINION'&&!stay.some(l=>l.steps[0].entityId===action.entityId
      &&l.steps.some(a=>a.kind==='play'&&a.entityId===action.entityId)))return null;
  }
  return {scope:'observed-current-prefix-and-retained-stay-lines',score:root.score,tier:root.tier,
    goldAfter:root.resourceOutcome.gold,strongestObservedStay:Math.max(...stay.map(l=>l.score)),
    pricedStayActions:firstActions.map(a=>({kind:a.kind,entityId:a.entityId})),futureCombatKnown:false};
}
function chooseUpgrade({ tempo, tradeoff, health, round, tier, timeOk, frozenFirst,
  combatRisk = false, boardTempoRisk = false, boardSize = 7, handSize = null, recentDamageTaken = 0,
  upgradeEvidence = true, combatPresence = null, survivalRisk = null, capacityPressure = false,
  routeSaturated = false, refreshPool = null, currentSearch = null }) {
  const search=currentSearch?.plan,rootUpgrade=search?.rootUpgrade,
    currentLine=search?.lines?.find(l=>l.steps===search.steps
      ||l.steps?.length===search.steps?.length&&l.steps.every((a,i)=>a.kind===search.steps[i].kind
        &&a.entityId===search.steps[i].entityId&&a.target===search.steps[i].target)),
    currentPrefixComparison=rootUpgrade&&currentLine?.completion?.closed
      &&currentLine.steps?.length&&currentLine.steps.every(a=>a.kind!=='techUp')
      &&currentLine.score>rootUpgrade.score&&currentLine.resourceOutcome?.boardSize===boardSize
      ?{scope:'same-search-current-prefix; wider alternatives incomplete',firstAction:{kind:currentLine.steps[0].kind,entityId:currentLine.steps[0].entityId,cardId:currentLine.steps[0].cardId,target:currentLine.steps[0].target??null},
        stayScore:currentLine.score,stayGold:currentLine.resourceOutcome.gold,
        upgradeScore:rootUpgrade.score,upgradeCost:rootUpgrade.cost,upgradeGold:rootUpgrade.resourceOutcome.gold,
        effectStatus:currentLine.searchStatus}:null;
  const stay = tradeoff?.stay?.sameTurnPlanScore;
  const after = tradeoff?.upgrade?.sameTurnPlanScore;
  const gap = Math.max(0, tempo?.gap || 0);
  const optionValue = tempo?.upgrade ? (gap >= 2 ? 3.2 : gap === 1 ? 2.1 : 0.9) : 0;
  const currentTierAccess=require('../brain/refresh-quote').coversNextTier(refreshPool,tier);
  // Curve debt is computed up front: several survival guards below must be able
  // to see it. Being behind the curve is exactly when low health argues FOR the
  // climb -- a thin-tier board kept at low health dies slowly anyway, and the
  // next shop is the only way back. Only acute lethal risk keeps the guards on.
  const curveTargetEarly = tempo?.target ?? require('../brain/tempo-plan').targetTier(round);
  const tierDebtEarly = !currentTierAccess && Number.isFinite(tier) && tier < curveTargetEarly
    ? curveTargetEarly - tier : 0;
  // Acute danger = this combat can end the run. Below that, health is a resource
  // to spend on catching up, not a reason to stand still.
  const acuteLethal = survivalRisk?.emergencySurvival===true || survivalRisk?.actualLethalRisk===true;
  // An affordable missing route component can also justify using the current
  // pool. Neither this gate nor limited six-only access fixes the tavern tier.
  const routeSaturatedHold = routeSaturated && round >= 9
    && Number.isFinite(tier) && tier >= 5;
  // A low remaining balance is an opportunity cost, not proof that held
  // resources cannot improve this combat. Resolve it against the existing
  // closed current-payoff evidence below, rather than requiring another buy.
  const lateClimbCashShort = round >= 9 && (tradeoff?.upgrade?.goldAfter ?? 0) < 3
    && !(acuteLethal || (Number.isFinite(health) && health <= 6));
  // A late all-in upgrade cannot fill a vacant board slot before combat. The
  // next-shop option value is delayed while this turn's combat risk is real.
  const allInBoardRisk = tier >= 4 && round >= 7 && health <= 30 && boardSize < 7
    && tradeoff?.upgrade?.canAffordOneBuy === false ? 0.75 : 0;
  // A round-four tier-3 climb may cost the whole shop budget. When the board
  // is already well below the sampled warband baseline and a visible purchase
  // can add a body this turn, the future-tier prior must pay for the immediate
  // tempo it gives up. Do not apply this to healthy curves or an empty shop.
  const thinOpeningRisk = tier === 2 && round === 4 && boardSize <= 3
    && tradeoff?.boardToBenchmarkRatio != null
    && tradeoff.boardToBenchmarkRatio < 0.45
    && tradeoff?.upgrade?.goldAfter === 0
    && tradeoff?.stay?.resourceOutcome?.boardSize > boardSize ? 1.35 : 0;
  // A one-Gold remainder is still an all-in climb if it cannot buy a body.
  // After an observed loss, a two-minion board can take a visible third body
  // before pursuing the next-tier shop. This uses the same-shop comparison;
  // it does not treat the unseen shop or an unusable combat simulation as fact.
  const thinOpeningAfterLoss = tier === 2 && round === 4 && boardSize <= 2
    && recentDamageTaken >= 4
    && tradeoff?.boardToBenchmarkRatio != null
    && tradeoff.boardToBenchmarkRatio < 0.7
    && tradeoff?.upgrade?.canAffordOneBuy === false
    && tradeoff?.stay?.resourceOutcome?.boardSize > boardSize
    && Number.isFinite(stay) && stay > 0
    && Number.isFinite(after) && after <= stay + 0.1;
  // A weak three-unit board still needs a fourth unit before a climb that
  // leaves no buying budget. Take the observed positive shop line first and
  // re-evaluate the tier after it; an unseen next shop is not current tempo.
  const thinMidgameBoard = round >= 5 && round <= 8 && boardSize <= 3
    && tradeoff?.boardToBenchmarkRatio != null
    && tradeoff.boardToBenchmarkRatio < 0.5
    && tradeoff?.upgrade?.canAffordOneBuy === false
    && tradeoff?.stay?.resourceOutcome?.boardSize > boardSize
    && Number.isFinite(stay) && stay > 0
    && Number.isFinite(after) && after <= stay + 0.1;
  // A full board can still be far behind the observed warband benchmark.
  // Spending the whole turn's gold for an unseen higher-tier shop does not
  // improve this combat; first take a positive, currently executable line and
  // reconsider after its receipt and any new choice. The stay score may include
  // an unknown discover, so this is a timing gate, not a promised combat gain.
  // Late on, a full board that is far behind cannot be repaired by tier-N
  // purchases: the pool it needs only exists one tier up. Standing still here
  // is the certain loss, so curve debt overrides the all-in guard from round 9.
  const weakFullBoardAllIn = round >= 8 && tier >= 4 && health <= 30
    && !(tierDebtEarly > 0 && round >= 9)
    && boardSize >= 7 && tradeoff?.boardToBenchmarkRatio != null
    && tradeoff.boardToBenchmarkRatio < 0.25
    && tradeoff?.upgrade?.canAffordOneBuy === false
    && Number.isFinite(stay) && stay > 0
    && Number.isFinite(after) && after <= stay + 0.1
    && (tradeoff?.stay?.steps || []).length > 0;
  // Low health used to always raise the cost of climbing. That inverted the
  // real incentive: behind the curve, standing still is the slow loss, and the
  // next shop is the only way back into the game. Charge the health penalty
  // only when we are ON curve (then the climb is optional) or truly about to
  // die (then this combat, not the next shop, decides the run).
  const riskCost = (tierDebtEarly > 0 && !acuteLethal ? 0
    : acuteLethal ? 1.2 : health <= 12 ? 0.75 : health <= 20 ? 0.35 : 0)
    + allInBoardRisk + thinOpeningRisk;
  // A timed-out search may return its current best line, but it has not
  // finished comparing the visible stay options. Treat it as unknown at
  // survival health even when that partial line has steps.
  const evidence=upgradeComparisonEvidence(tradeoff);
  const currentCatchup=!Number.isFinite(tradeoff?.remainingMs)&&upgradeEvidence&&evidence.comparisonStatus==='unknown'&&round>=6&&tier<4&&health>20
    ?currentCatchupPrefix(currentSearch,tradeoff,tier,boardSize,handSize,survivalRisk):null;
  const unresolvedStayAtSurvival = tradeoff?.stay?.timedOut === true
    && (health <= 20 || !currentCatchup&&!(tradeoff.stay.steps || []).length);
  // A short stay search can undervalue a visible buy/play chain. Keep the
  // search-incomplete flag so a narrow upgrade margin cannot use a partial
  // stay score as if it were the best possible line.
  const incompleteStayWithSpendableAction = tradeoff?.stay?.timedOut === true
    && (tradeoff.stay.steps || []).length > 0 && Number.isFinite(stay) && stay > 0;
  // R104 round 8: both same-shop searches timed out after a seven-health
  // loss, yet the fixed future-tier prior overrode the better visible stay
  // line and spent nine of ten Gold. At this risk level the partial scores
  // are evidence of a usable action, not proof that upgrading is better.
  const highRiskIncompleteStay = health <= 25 && recentDamageTaken >= 5
    && round >= 7 && tier >= 4
    && tradeoff?.boardToBenchmarkRatio != null
    && tradeoff.boardToBenchmarkRatio < 0.5
    && tradeoff?.upgrade?.canAffordOneBuy === false
    && tradeoff?.stay?.timedOut === true
    && tradeoff?.upgrade?.timedOut === true
    && (tradeoff?.stay?.steps || []).length > 0
    && Number.isFinite(stay) && Number.isFinite(after)
    && stay > 0 && after <= stay + 0.1;
  // Curve debt overrides the survival-first order: a board stuck a tier behind
  // cannot win the attrition race on tier-N purchases, so "take the visible
  // gain now" defers the climb forever. Acute lethal risk still comes first.
  const visibleSurvivalOpportunity = health <= 12 && tierDebtEarly === 0 && !acuteLethal
    && Number.isFinite(stay) && Number.isFinite(after)
    && stay > 0 && stay > after + 0.1;
  // At survival health a board far behind the observed warband benchmark
  // cannot pay for a future shop with the tier prior alone. The comparison
  // still admits an upgrade if its same-turn branch has a visible gain.
  const thinSurvivalBoard = health <= 12 && tierDebtEarly === 0 && !acuteLethal
    && tradeoff?.boardToBenchmarkRatio != null
    && tradeoff.boardToBenchmarkRatio < 0.25
    && Number.isFinite(stay) && Number.isFinite(after)
    && after <= Math.max(0, stay) + 0.1;
  // On a full late-game board at low health, do the known profitable actions
  // before spending almost all gold on a future shop. Re-evaluate afterwards;
  // when nothing remains, upgrading may still be the best use of the coins.
  const survivalUpgradeSpendLock = health <= 15 && tierDebtEarly === 0 && !acuteLethal
    && round >= 7 && tier >= 4
    && boardSize >= 7 && tradeoff?.upgrade?.canAffordOneBuy === false
    && Number.isFinite(stay) && Number.isFinite(after)
    && stay > 0 && (tradeoff?.stay?.steps||[]).length > 0
    && after <= stay + 0.1;
  const earlyCost = round <= 3 && tier >= 2 ? 0.35 : 0;
  const upgradeScore = Number.isFinite(after) ? after + optionValue - riskCost - earlyCost : null;
  const stayScore = Number.isFinite(stay) ? stay : null;
  // An empty, completed stay search has no observed gain to displace. A
  // source-bound paid production prefix may end at a random identity without
  // making the upgrade itself unknown. Execute that one prefix, then observe;
  // do not call the wider random-output branch a completed comparison.
  const u=tradeoff?.upgrade,s=tradeoff?.stay,cp=u?.spendChestPrefix,bp=u?.spendBountyPrefix,
    chestPrefix=cp?.expected?.arrivals===0&&bp?.expected?.arrivals>0?null:cp,
    payoutPrefix=chestPrefix||bp,payout=payoutPrefix?.expected,
    joined=!!cp&&!!bp,jointBound=!joined||!!cp.expected?.paymentJoin?.enabled
      &&_modUtil.isDeepStrictEqual(cp.expected.paymentJoin,bp.expected?.paymentJoin)
      &&cp.expected.spent===bp.expected.spent&&cp.expected.goldAfter===bp.expected.goldAfter
      &&_modUtil.isDeepStrictEqual(cp.expected.handAfterBase,bp.expected.handAfterBase)
      &&cp.status===bp.status&&!cp.reasons?.length&&!bp.reasons?.length,
    obligations=[...(cp?.expected?.arrivals?['observe-spend-chest']:[]),...(bp?.expected?.arrivals?['observe-gold-spent-bounty']:[])],
    finalHandCount=Array.isArray(payout?.handAfterBase)?payout.handAfterBase.length
      -(cp?.expected?.oldOpened?1:0)+(cp?.expected?.finalCount??0)+(bp?.expected?.arrivals??0):null;
  const productionPaymentPrefixKnown=health>20&&u?.canAffordOneBuy===true&&u?.timedOut===false
    &&u.searchStatus==='model_boundary'&&u.steps?.length===1&&u.steps[0]==='techUp'
    &&jointBound&&u.completion?.closed===false&&obligations.length>0
    &&_modUtil.isDeepStrictEqual(u.completion.obligations,obligations)
    &&payoutPrefix?.status==='observation_boundary'&&!payoutPrefix.reasons?.length
    &&payout?.schemaVersion===1&&(chestPrefix?['create','open','sequence'].includes(payout.operation):payout.mode==='gold-spent')&&payout.action?.kind==='techUp'
    &&payout.spent===tradeoff.upgradeCost&&payout.spent>0&&payout.goldBefore===tradeoff.gold
    &&payout.goldAfter===u.goldAfter&&payout.arrivals>0
    &&Number.isFinite(u.estimatedDurationMs)&&u.estimatedDurationMs>0
    &&Number.isFinite(tradeoff.remainingMs)&&u.estimatedDurationMs+600<=tradeoff.remainingMs
    &&s?.timedOut===false&&s.searchStatus==='no_feasible_candidate'&&s.sameTurnPlanScore===0
    &&!s.steps?.length&&s.completion?.closed===true&&s.completion.obligations?.length===0
    &&s.resourceOutcome?.gold===tradeoff.gold&&u.resourceOutcome?.gold===u.goldAfter
    &&Number.isSafeInteger(s.resourceOutcome?.boardSize)&&s.resourceOutcome.boardSize>=0&&u.resourceOutcome?.boardSize===s.resourceOutcome.boardSize
    &&Number.isSafeInteger(s.resourceOutcome?.handSize)&&s.resourceOutcome.handSize>=0
    &&payout.handAfterBase?.length===s.resourceOutcome.handSize&&Number.isSafeInteger(finalHandCount)&&finalHandCount>=0
    &&finalHandCount<=payout.handMax&&u.resourceOutcome?.handSize===finalHandCount;
  const bountyPaymentPrefixKnown=productionPaymentPrefixKnown&&!chestPrefix,chestPaymentPrefixKnown=productionPaymentPrefixKnown&&!!chestPrefix;
  // An unresolved comparison cannot spend an observed gain on a tier prior.
  // Execute the short, closed prefix, then compare again on fresh receipts.
  // Free/cheap tiers, a remaining buying budget, and an at-least-as-good
  // known after-upgrade gain keep their ordinary comparison.
  const knownStay=tradeoff?.stay?.knownImmediatePlan,knownAfter=tradeoff?.upgrade?.knownImmediatePlan;
  const currentPayoffAfterUpgrade=evidence.comparisonStatus==='compared'
    &&knownStay?.status==='known'&&knownAfter?.status==='known'
    &&knownAfter.unit===knownStay.unit&&knownAfter.value>0&&knownAfter.value>=knownStay.value
    &&knownAfter.riskIncrease<=knownStay.riskIncrease
    &&Number.isFinite(knownAfter.goldFloor)&&knownAfter.goldFloor>=0
    &&knownAfter.resourceOutcome?.boardSize>=Math.max(boardSize,knownStay.resourceOutcome?.boardSize)
    &&knownAfter.resourceOutcome?.handSize<=knownStay.resourceOutcome?.handSize
    &&Number.isFinite(knownAfter.estimatedDurationMs)&&knownAfter.estimatedDurationMs>0
    &&Number.isFinite(u.remainingMsAfter)&&u.remainingMsAfter>knownAfter.estimatedDurationMs+600;
  const lateClimbBroke=lateClimbCashShort&&!currentPayoffAfterUpgrade;
  const knownGainFits=knownStay?.estimatedDurationMs>0&&(Number.isFinite(tradeoff?.remainingMs)
    ?knownStay.estimatedDurationMs+600<=tradeoff.remainingMs
    :knownStay.estimatedDurationMs<=10000&&!(knownStay.steps||[]).includes('sell'));
  const knownGainBeforeUnresolvedInvestment=upgradeEvidence&&evidence.comparisonStatus==='unknown'
    &&tradeoff?.upgradeCost>1&&tradeoff?.upgrade?.canAffordOneBuy===false&&knownGainFits
    &&knownStay.status==='known'&&knownStay.value>0&&knownStay.riskIncrease===0
    &&(knownAfter?.status!=='known'||knownAfter.unit!==knownStay.unit||knownAfter.value+0.1<knownStay.value);
  // A curve is future option value. Do not give up a completed, visible
  // deployment on an underfilled, behind-benchmark board for that prior.
  // Full/unknown branches, free tiers and stronger after-upgrade lines do not
  // trigger this comparison; known hand summons count as present bodies.
  const visibleDeploymentBeforeCurve=upgradeEvidence&&round>=4&&round<=8
    &&evidence.comparisonStatus==='compared'&&tradeoff?.upgradeCost>1
    &&(combatPresence?.status==='known'?combatPresence.count:boardSize)<7
    &&Number.isFinite(tradeoff?.boardToBenchmarkRatio)&&tradeoff.boardToBenchmarkRatio<0.7
    &&tradeoff.upgrade.canAffordOneBuy===false
    &&tradeoff.stay.resourceOutcome.boardSize>tradeoff.upgrade.resourceOutcome.boardSize
    &&stay>0&&stay>after+0.1
    &&Number.isFinite(tradeoff.remainingMs)&&tradeoff.stay.estimatedDurationMs>0
    &&tradeoff.stay.estimatedDurationMs+600<=tradeoff.remainingMs;
  // A feasible line survives an interrupted wider search. Its known current
  // tempo is still evidence; the incomplete search is not evidence that
  // paying for a tier beats it. Unknown clock permits only the existing
  // short non-sale execution window, never a destructive forecast.
  const currentStay=tradeoff?.stay?.immediateCombat,currentUpgrade=tradeoff?.upgrade?.immediateCombat;
  const shortStay=Number.isFinite(tradeoff?.remainingMs)
    ?tradeoff.stay.estimatedDurationMs+600<=tradeoff.remainingMs
    :tradeoff?.stay?.estimatedDurationMs>0&&tradeoff.stay.estimatedDurationMs<=10000
      &&!(tradeoff.stay.steps||[]).includes('sell');
  const visibleTempoBeforeCurve=upgradeEvidence&&round>=4&&round<=8&&shortStay
    &&tradeoff?.upgradeCost>1&&tradeoff?.upgrade?.canAffordOneBuy===false
    &&(combatPresence?.status==='known'?combatPresence.count:boardSize)<7
    &&Number.isFinite(tradeoff.boardToBenchmarkRatio)&&tradeoff.boardToBenchmarkRatio<0.7
    &&currentStay?.status==='known'&&currentUpgrade?.status==='known'
    &&currentStay.unit===currentUpgrade.unit&&currentStay.riskIncrease<=currentUpgrade.riskIncrease
    &&currentStay.value>0&&currentStay.value>currentUpgrade.value+0.1;
  const pressured=health<=25||['dangerous','critical'].includes(survivalRisk?.riskBand);
  const capacityInvestmentUnresolved=capacityPressure&&pressured
    &&tradeoff?.upgrade?.canAffordOneBuy===false
    &&(evidence.comparisonStatus==='unknown'||!Number.isFinite(tradeoff?.remainingMs));
  const knownTempoBeforeInvestment=pressured&&round>=7&&tier>=4&&tradeoff?.upgrade?.canAffordOneBuy===false
    &&Number.isFinite(stay)&&stay>0&&Number.isFinite(after)&&after<stay
    &&tradeoff?.stay?.completion?.closed===true&&!tradeoff.stay.completion.obligations?.length
    &&(tradeoff.stay.steps||[]).length>0;
  // A future-tier prior supplies no unit to this combat. Compare a complete,
  // time-feasible deployment when upgrading consumes its purchase budget.
  // Current presence includes known hand summons; recruit board size alone
  // would incorrectly reject the Scout's normal tier-2 turn.
  const emptyCombatDeployment=upgradeEvidence&&evidence.comparisonStatus==='compared'
    &&combatPresence?.status==='known'&&combatPresence.count===0
    &&tradeoff?.stay?.combatPresence?.status==='known'&&tradeoff.stay.combatPresence.count>0
    &&tradeoff?.upgrade?.combatPresence?.status==='known'&&tradeoff.upgrade.combatPresence.count===0
    &&Number.isFinite(tradeoff.upgradeCost)&&tradeoff.upgradeCost>0
    &&tradeoff.upgrade.canAffordOneBuy===false
    &&Number.isFinite(stay)&&stay>0&&Number.isFinite(after)&&after<=stay+0.1
    &&Number.isFinite(tradeoff.remainingMs)&&Number.isFinite(tradeoff.stay.estimatedDurationMs)
    &&tradeoff.stay.estimatedDurationMs>0&&tradeoff.stay.estimatedDurationMs+600<=tradeoff.remainingMs;
  // A non-timeout result can still stop at an unmodeled effect or carry an
  // unclosed replacement. Neither is a completed comparison at low health.
  // A completed search with no positive line is a valid observed zero; it
  // must not permanently prevent spending otherwise idle coins on a tier.
  // Behind the curve, waiting for a complete search means never climbing:
  // the search stays unresolved while the shop stays thin. Curve debt is the
  // signal that the climb is mandatory, so it overrides the evidence gate.
  const incompleteUpgradeEvidence=upgradeEvidence&&evidence.comparisonStatus==='unknown'&&!productionPaymentPrefixKnown;
  // The five-health historical position paid seven Gold before executing
  // the same known gain available without that investment. Re-observe the
  // gain first, then compare the remaining resources and tier again. This
  // changes order, not the future-tier prior or the set of playable cards.
  const deferKnownGainBeforeUpgrade=upgradeEvidence
    && evidence.comparisonStatus==='compared'
    && Number.isFinite(tradeoff?.upgradeCost)&&tradeoff.upgradeCost>0
    &&tradeoff?.stay?.resourceOutcome?.gold>=tradeoff.upgradeCost
    && Number.isFinite(stay)&&stay>0&&(tradeoff?.stay?.steps||[]).length>0
    && Number.isFinite(after)&&after<=stay+0.1;
  const narrowUpgradeOnPartialStay = incompleteStayWithSpendableAction
    && tradeoff?.upgrade?.canAffordOneBuy === false
    && Number.isFinite(upgradeScore) && Number.isFinite(stayScore)
    && upgradeScore <= stayScore + 1;
  // At acute lethal health this combat decides the run, so no future-shop
  // argument may spend the gold: buy the body that might survive it.
  const lethalHold = acuteLethal && !(tierDebtEarly >= 2 && (tradeoff?.upgrade?.goldAfter ?? -1) >= 0);
  const eligible = !lethalHold && !routeSaturatedHold && !lateClimbBroke && !!tempo?.upgrade
    && !!timeOk && !frozenFirst && !combatRisk && !boardTempoRisk
    && !thinOpeningRisk && !thinOpeningAfterLoss && !thinMidgameBoard
    && !weakFullBoardAllIn
    && !unresolvedStayAtSurvival && !narrowUpgradeOnPartialStay
    && !highRiskIncompleteStay
    && !visibleSurvivalOpportunity
    && !thinSurvivalBoard && !survivalUpgradeSpendLock
    && !incompleteUpgradeEvidence && !deferKnownGainBeforeUpgrade && !emptyCombatDeployment
    && !capacityInvestmentUnresolved && !knownTempoBeforeInvestment && !visibleDeploymentBeforeCurve && !visibleTempoBeforeCurve
    && !knownGainBeforeUnresolvedInvestment
    && Number.isFinite(upgradeScore) && Number.isFinite(stayScore)
    && tradeoff?.upgrade?.goldAfter >= 0;
  // Observed leak: sessions end with 2-3 tier-ups, i.e. a full tier behind the
  // normal curve, and a weak tier-N board then trips the stay-first guards that
  // keep it weak. Repay that curve debt explicitly: when the tier is behind the
  // round and the player is not in acute danger, an otherwise eligible upgrade
  // needs a smaller margin over staying.
  // Use the same current-lobby target as the primary tempo decision. A separate
  // curve used to declare debt one round early and bypass survival spending.
  const curveTarget = curveTargetEarly;
  const tierDebt = Number.isFinite(tier) && tier < curveTarget ? curveTarget - tier : 0;
  // Measured: the engine sat on tier 3 from round 4 to round 8 and lost the
  // middle game. Past round six, a healthy player that is still below tier 4
  // must climb — the tempo given up is smaller than four rounds of a thin shop.
  // The old thresholds (`health > 25` / `health > 18`) removed the bonus exactly
  // when it mattered: a player behind the curve is usually the one who has been
  // losing, i.e. low health. Health gates belong on optional climbs, not on
  // repaying curve debt. Only acute lethal risk suspends it.
  const hardDebt = Number.isFinite(round) && round >= 6 && Number.isFinite(tier)
    && tier < 4 && !acuteLethal;
  // Limited six-only access already supplies this turn's high-tier scouting.
  // Keep the permanent upgrade option and actual branch scores; remove only
  // the generic catch-up bonus which assumes the current pool is too low.
  const curveDebtBonus = currentTierAccess ? 0 : hardDebt ? 2
    : tierDebt > 0 && !acuteLethal && !thinSurvivalBoard
      && (tradeoff?.upgrade?.goldAfter ?? -1) >= 0
        ? Math.min(1.8, 0.6 * tierDebt) : 0;
  // A currently observed free tier-up does not consume the gold or board
  // whose opportunity cost the incomplete branch searches were comparing.
  // Retain their unknown status and require a separate, time-feasible proof.
  const reserveMs=Number.isFinite(knownStay?.estimatedDurationMs)?knownStay.estimatedDurationMs+600:0;
  const freeUpgradeKnown=tradeoff?.upgradeCost===0&&Number.isFinite(tradeoff.gold)&&tradeoff.gold>=0
    &&tradeoff.upgrade?.goldAfter===tradeoff.gold&&Number.isFinite(tradeoff.remainingMs)
    &&Number.isFinite(tradeoff.upgrade.remainingMsAfter)&&tradeoff.upgrade.remainingMsAfter>reserveMs
    &&tradeoff.upgrade.remainingMsAfter<tradeoff.remainingMs
    &&(!tradeoff.upgrade.spendTrinketPrefix||tradeoff.upgrade.spendTrinketPrefix.status==='not-applicable');
  const freeUpgradeEligible=freeUpgradeKnown&&!!tempo?.upgrade&&!!timeOk&&!frozenFirst;
  // A one-Gold catch-up can coexist with the complete observed short line.
  // Its prefix cash floor proves that no purchase must be sacrificed, even
  // when the wider branch search ran out of time. Rebind after the tier receipt.
  const cheapUpgradeKnown=tradeoff?.upgradeCost===1&&tier<4&&!acuteLethal
    &&knownStay?.value>0&&Number.isFinite(knownStay.goldFloor)&&knownStay.goldFloor>=1
    &&tradeoff.upgrade?.goldAfter===tradeoff.gold-1
    &&Number.isFinite(tradeoff.upgrade?.remainingMsAfter)&&tradeoff.upgrade.remainingMsAfter>reserveMs
    &&(!tradeoff.upgrade.spendTrinketPrefix||tradeoff.upgrade.spendTrinketPrefix.status==='not-applicable');
  const cheapUpgradeEligible=cheapUpgradeKnown&&!!tempo?.upgrade&&!!timeOk&&!frozenFirst;
  // Compare the same known current sequence under the actually paid tier.
  // A revalidated line proves its own costs/effects/time; the wider search
  // remains unknown. This avoids postponing every paid climb simply because
  // the upgrade's broad search did not reach the stay line's final deployment.
  const retainedGainUpgradeKnown=evidence.comparisonStatus==='unknown'
    &&Number.isFinite(tradeoff?.upgradeCost)&&tradeoff.upgradeCost>0
    &&!acuteLethal&&!routeSaturatedHold&&knownStay?.status==='known'&&knownStay.value>0
    // Revalidating a weaker alternative is not proof that the currently
    // selected growth chain survives payment. Execute that incumbent first.
    &&knownStay.coversSelectedPlan!==false
    &&knownAfter?.status==='known'&&knownAfter.revalidatedSequence===true
    &&typeof knownStay.sequenceIdentity==='string'&&knownAfter.sequenceIdentity===knownStay.sequenceIdentity
    &&knownAfter.unit===knownStay.unit&&knownAfter.value+1e-6>=knownStay.value
    &&knownAfter.riskIncrease<=knownStay.riskIncrease
    &&Number.isFinite(knownAfter.goldFloor)&&knownAfter.goldFloor>=0
    &&knownAfter.resourceOutcome?.boardSize>=knownStay.resourceOutcome?.boardSize
    &&knownAfter.resourceOutcome?.handSize<=knownStay.resourceOutcome?.handSize
    &&tradeoff.upgrade.goldAfter===goldAfterUpgrade(tradeoff.gold,tradeoff.upgradeCost,tradeoff.upgradeRefund,tradeoff.upgradeCapacity)
    &&Number.isFinite(knownAfter.estimatedDurationMs)&&knownAfter.estimatedDurationMs>0
    &&Number.isFinite(tradeoff.remainingMs)&&Number.isFinite(tradeoff.upgrade.remainingMsAfter)
    &&tradeoff.upgrade.remainingMsAfter<tradeoff.remainingMs
    &&tradeoff.upgrade.remainingMsAfter>knownAfter.estimatedDurationMs+600
    &&tradeoff.upgrade.spendTrinketPrefix?.status==='not-applicable';
  const retainedGainUpgradeEligible=retainedGainUpgradeKnown&&!!tempo?.upgrade&&!!timeOk
    &&!frozenFirst&&!combatRisk&&!boardTempoRisk
    &&Number.isFinite(upgradeScore)&&Number.isFinite(stayScore)&&upgradeScore+curveDebtBonus>stayScore+.15;
  // v43 live round 8: tier 3, ten Gold, a five-Gold upgrade, seven units.
  // Every broad search timed out and vetoed the curve, even while a tiny
  // purchase followed by paid rolls consumed the upgrade budget. Compare the
  // bounded payment prefix separately: retain the current units/hand, a buy's
  // worth of Gold, and any known short line. This is a catch-up policy with
  // an explicit tier prior, not a completed search or an unseen-shop promise.
  const paymentResources=u?.paymentResources;
  const paymentRetainsResources=paymentResources?.kind==='upgrade-payment-only'
    &&paymentResources.goldBefore===tradeoff?.gold&&paymentResources.goldAfter===u?.goldAfter
    &&paymentResources.boardSize===boardSize&&paymentResources.handSize===handSize
    &&paymentResources.handKnown===true;
  const emptyAfterRetainsResources=u?.resourceOutcome?.gold===u?.goldAfter
    &&u?.resourceOutcome?.boardSize===boardSize&&u?.resourceOutcome?.handSize===handSize
    &&u?.completion?.closed===true&&u?.completion?.obligations?.length===0
    &&Array.isArray(u?.steps)&&u.steps.length===0;
  const catchupBudgetKnown=upgradeEvidence&&evidence.comparisonStatus==='unknown'
    &&((round>=6&&tier>=1&&tier<4)||(round>=9&&tier>=4&&tier<6&&tierDebt>=1))
    &&health>20&&!acuteLethal&&boardSize>=5
    &&combatPresence?.status==='known'&&combatPresence.count>=boardSize
    &&Number.isSafeInteger(handSize)&&handSize>=0
    &&Number.isSafeInteger(tradeoff?.gold)&&Number.isSafeInteger(tradeoff.upgradeCost)&&tradeoff.upgradeCost>1
    &&Number.isSafeInteger(tradeoff.buyCost)&&tradeoff.buyCost>0
    &&u?.goldAfter===goldAfterUpgrade(tradeoff.gold,tradeoff.upgradeCost,tradeoff.upgradeRefund,tradeoff.upgradeCapacity)
    &&u.goldAfter>=tradeoff.buyCost&&u.canAffordOneBuy===true
    &&(paymentRetainsResources||emptyAfterRetainsResources)
    &&u.spendTrinketPrefix?.status==='not-applicable'
    &&!u.spendChestPrefix&&!u.spendBountyPrefix
    &&(currentCatchup||Number.isFinite(tradeoff.remainingMs)&&Number.isFinite(u.remainingMsAfter)
      &&u.remainingMsAfter<tradeoff.remainingMs&&u.remainingMsAfter>=Math.max(2000,reserveMs))
    &&(!knownStay||knownStay.status==='known'&&Number.isFinite(knownStay.goldFloor)
      &&knownStay.goldFloor>=tradeoff.upgradeCost);
  const catchupUpgradeScore=currentCatchup?currentCatchup.score+optionValue-riskCost-earlyCost
    :catchupBudgetKnown&&upgradeScore===null?optionValue-riskCost-earlyCost:upgradeScore;
  const catchupStayScore=currentCatchup?Math.max(0,currentCatchup.strongestObservedStay):stayScore;
  const catchupBudgetEligible=catchupBudgetKnown&&!!tempo?.upgrade&&tempo.gap>=1&&!!timeOk
    &&!frozenFirst&&!combatRisk&&!boardTempoRisk&&!routeSaturatedHold
    &&Number.isFinite(catchupUpgradeScore)&&Number.isFinite(catchupStayScore)&&catchupUpgradeScore+curveDebtBonus>catchupStayScore+.15;
  return { eligible:eligible||freeUpgradeEligible||cheapUpgradeEligible||retainedGainUpgradeEligible||catchupBudgetEligible, selected:freeUpgradeEligible||cheapUpgradeEligible||retainedGainUpgradeEligible||catchupBudgetEligible||eligible && upgradeScore + curveDebtBonus > stayScore + 0.15 ? 'upgrade' : 'stay',
    evidence:{enabled:upgradeEvidence,...evidence,...(currentCatchup?{currentCatchup}: {}),...(currentPrefixComparison?{currentPrefixComparison}: {})},
    scores: { upgrade:catchupBudgetEligible?catchupUpgradeScore:upgradeScore,
       stay:catchupBudgetEligible&&currentCatchup?catchupStayScore:stayScore, futureTierOption: optionValue,
       curveTarget, tierDebt, curveDebtBonus,currentTierAccess,refreshPool,
       healthRisk: riskCost, allInBoardRisk, thinOpeningRisk, thinOpeningAfterLoss, thinMidgameBoard,
       weakFullBoardAllIn,
       capacityInvestmentUnresolved,knownTempoBeforeInvestment,visibleDeploymentBeforeCurve,visibleTempoBeforeCurve,
       knownGainBeforeUnresolvedInvestment,
       unresolvedStayAtSurvival, incompleteStayWithSpendableAction,narrowUpgradeOnPartialStay,
       highRiskIncompleteStay,
       visibleSurvivalOpportunity, thinSurvivalBoard,
       survivalUpgradeSpendLock, incompleteUpgradeEvidence, deferKnownGainBeforeUpgrade, emptyCombatDeployment, earlyCost,
       lateClimbBroke,currentPayoffAfterUpgrade, routeSaturatedHold,bountyPaymentPrefixKnown,chestPaymentPrefixKnown,freeUpgradeKnown:freeUpgradeEligible,cheapUpgradeKnown:cheapUpgradeEligible,retainedGainUpgradeKnown:retainedGainUpgradeEligible,catchupBudgetKnown:catchupBudgetEligible },
    reason: freeUpgradeEligible ? '当前升本费用已实见为0，金币与场面保留且剩余时间覆盖已知兑现链；升本后按新选项重算'
      : cheapUpgradeEligible ? '升本只需1金，当前已知短链的逐步资金余量足够保留全部操作；先升本再按新选项兑现'
      : retainedGainUpgradeEligible ? '升本后同一完整操作链已重新核算，金币、时间与当前战力收益均能保留；先升本再按真实回执重算'
      : catchupBudgetEligible&&currentCatchup ? `当前酒馆落后${tempo.gap}级，已比较的留本动作没有正收益；升本保留七人场面和${currentCatchup.goldAfter}金，按新选项重算`
      : catchupBudgetEligible ? (tier>=4
        ? '当前高本进度落后，升本保留场面、手牌及买牌预算；先追本，按新选项重算，局部搜索未完成不再反复挤掉升本资金'
        : '当前低本已落后，升本保留场面、手牌及买牌预算；先追本，按新选项重算，局部搜索未完成不再反复挤掉升本资金')
      : !tempo?.upgrade ? tempo?.reason || '升本条件未满足'
      : knownGainBeforeUnresolvedInvestment ? '升本比较尚未完成且将挤占已知即时收益；先执行闭合短链，回执后按剩余预算重算'
      : visibleDeploymentBeforeCurve ? '升本挤占可见补场链且当前战力落后；先部署，回执后按新场面与剩余金币重算'
      : visibleTempoBeforeCurve ? '当前场面落后，完整短链能立即增强战力；先兑现，再比较剩余金币与升本'
      : capacityInvestmentUnresolved ? '满手满场且承压，腾格与留本方案尚未完成比较；先观察并兑现可用资源'
      : knownTempoBeforeInvestment ? '升本挤占已知即时收益，先补当前战力或腾格，再按剩余预算比较升本'
      : !timeOk ? '升本操作时间不足'
        : frozenFirst ? '先购买已冻结的三连牌'
          : combatRisk ? '上一战严重失血，本轮先补战力'
            : incompleteUpgradeEvidence&&currentPrefixComparison ? '本次已比较当前补强前缀与升本支付，先兑现当前较高收益并保留金币；后续效果和更深分支按回执重算'
            : incompleteUpgradeEvidence ? '升本比较缺少完整搜索、闭合效果或资源证据；先执行可见收益并重算'
            : deferKnownGainBeforeUpgrade ? '升本没有增加本轮方案收益；先执行已知收益，回执后重算升本'
            : emptyCombatDeployment ? '当前缺少已知战斗单位，升本后仍无法补场；先兑现完整部署方案，回执后重算升本'
          : boardTempoRisk ? '近期失血且场面偏空，当前商店有可买的补场随从'
            : thinOpeningRisk ? '场面明显偏弱，升本将花光金币；先执行可见的补场方案'
              : thinOpeningAfterLoss ? '上一战失血且场上仅两名随从；升本后买不起牌，先补可见的场上战力'
                 : thinMidgameBoard ? '当前只有少量随从且明显落后；升本后买不起牌，先补可见的场上战力'
                 : weakFullBoardAllIn ? '满场但战力明显落后；升本花光金币且本轮无收益，先执行当前可用方案再重算'
                   : unresolvedStayAtSurvival ? '留本方案搜索未完成；本轮先执行可见收益并重算'
                   : narrowUpgradeOnPartialStay ? '留本搜索未完成且升本优势较小；先执行可见收益并重算'
                   : visibleSurvivalOpportunity ? '低血量时可见留本方案本轮收益更高，先兑现战力或资源'
                     : thinSurvivalBoard ? '低血量且场面落后，本轮升本缺少可证实的即时收益'
                        : survivalUpgradeSpendLock ? '低血满场且升本后买不起随从；先执行已知的正收益动作，再比较剩余金币与升本'
          : highRiskIncompleteStay ? '近期失血较多且同店搜索未完成；先执行可见收益并重算'
          : lateClimbBroke ? '升本会把金币花光、本轮买不起牌；先在当前档位换掉过期随从'
          : !eligible ? '缺少可比的同商店方案'
            : `本轮购买方案${stayScore.toFixed(2)}；升本后方案${after.toFixed(2)}+等级选择权${optionValue.toFixed(2)}-风险${(riskCost + earlyCost).toFixed(2)}` };
}

function upgradeComparisonEvidence(tradeoff){
  const missingFacts=[];
  for(const name of ['stay','upgrade']){
    const branch=tradeoff?.[name];
    // The upgrade already spent its gold. An exhausted list of follow-ups
    // can therefore have a nonzero net score for the entire branch.
    const prefixScore = name === 'upgrade' && Number.isFinite(branch?.prefixValueDelta)
      ? Number(branch.prefixValueDelta.toFixed(3)) : 0;
    const completedZero=branch?.searchStatus==='no_feasible_candidate'
      && branch.sameTurnPlanScore===prefixScore&&!(branch.steps||[]).length;
    if(branch?.timedOut===true||!(branch?.searchStatus==='complete'||completedZero))
      missingFacts.push(name+':search-incomplete');
    if(branch?.completion?.closed!==true||!Array.isArray(branch.completion.obligations)
      ||branch.completion.obligations.length)missingFacts.push(name+':open-or-missing-obligation');
    if(!Number.isFinite(branch?.sameTurnPlanScore)||!['gold','boardSize','handSize']
      .every(key=>Number.isFinite(branch?.resourceOutcome?.[key])&&branch.resourceOutcome[key]>=0))
      missingFacts.push(name+':resource-or-score-missing');
  }
  return {comparisonStatus:missingFacts.length?'unknown':'compared',missingFacts,
    stayStatus:tradeoff?.stay?.searchStatus??null,
    upgradeStatus:tradeoff?.upgrade?.searchStatus??null};
}

module.exports = { chooseUpgrade };

function compareUpgradeAndStay({upgradePlan,stayResult,riskEvidence,deadline,now=()=>require('perf_hooks').performance.now()}) {
 const stayScore=Number.isFinite(stayResult?.bestFeasiblePlan?.score)?stayResult.bestFeasiblePlan.score:null;
 const upgradeScore=Number.isFinite(upgradePlan?.score)?upgradePlan.score:null;
 const reasons=[];
 if(stayResult?.status!=='complete')reasons.push('stay-search-unknown');
 if(stayScore===null||upgradeScore===null)reasons.push('score-missing');
 // The deadline bounds expansion; later combat reranking cannot erase an
 // already completed resource comparison. Interrupted searches stay unknown.
 if(stayResult?.status!=='complete'&&(!Number.isFinite(deadline)||now()>=deadline))reasons.push('deadline');
 if(riskEvidence?.blocked)reasons.push('risk-blocked');
 return {choice:reasons.length?'stay':upgradeScore>stayScore?'upgrade':'stay',status:reasons.length?'unknown':'compared',reasons,evidence:{stayScore,upgradeScore,stayStatus:stayResult?.status||'unsupported'}};
}
module.exports.compareUpgradeAndStay=compareUpgradeAndStay;

// A global search timeout is not a reason to spend the last upgrade budget
// on an unknown shop. This bounded ordering policy runs only before a paid
// no-plan scout. It neither completes those searches nor claims optimality.
function upgradeBeforeScout({tempo,tradeoff,tier,round,health,boardSize,handSize=null,boardMax=null,handMax=null,refreshCost,timeOk,maxTier=6,
 pendingDeployment=false,frozenFirst=false,combatRisk=false,boardTempoRisk=false,
 routeSaturated=false,cashout=false,survivalRisk=null,refreshPool=null}){
 const no=reason=>({selected:'stay',basis:'before-paid-no-plan-scout',reason});
 if(require('../brain/refresh-quote').coversNextTier(refreshPool,tier))return no('current-limited-refresh-already-accesses-next-tier');
 const damage=survivalRisk?.recentDamageTaken;
 // A past loss alone must not funnel a healthy, full low-tier board into
 // repeated paid refreshes after every positive current line was exhausted.
 const lossCatchup=combatRisk&&Number.isFinite(damage)&&damage>0&&health>2*damage
  &&tradeoff?.upgrade?.canAffordOneBuy===true&&survivalRisk?.riskBand==='safe';
 // Match the main comparison's route gate: a missing low-tier component
 // cannot lock a tier-four board into paid scouting forever.
 const routeHold=routeSaturated&&tier>=5&&round>=9;
 if(!(refreshCost>0)||!timeOk||pendingDeployment||frozenFirst||(combatRisk&&!lossCatchup)||boardTempoRisk||routeHold||cashout
  ||survivalRisk?.emergencySurvival||survivalRisk?.actualLethal||!Number.isFinite(health)||health<=20
  ||!Number.isInteger(boardSize)||boardSize<5)return no('preserve-current-tempo-or-survival');
 if((!tempo?.upgrade&&!lossCatchup)||!(tempo.gap>=1)||!Number.isFinite(round)||round<4||!Number.isInteger(tier)||tier<1||tier>=maxTier)
  return no('no-observed-low-tier-catch-up');
 const t=tradeoff,u=t?.upgrade;
 if(!Number.isFinite(t?.gold)||!Number.isFinite(t.upgradeCost)||t.upgradeCost<0||t.upgradeCost>t.gold
  ||u?.goldAfter!==goldAfterUpgrade(t.gold,t.upgradeCost,t.upgradeRefund,t.upgradeCapacity)||u?.spendTrinketPrefix?.status!=='not-applicable'
  ||!Number.isFinite(t.remainingMs)||!Number.isFinite(u.remainingMsAfter)
  ||u.remainingMsAfter<2000||u.remainingMsAfter>=t.remainingMs)
  return no('current-price-time-or-spend-model-unverified');
 // Higher-tier catch-up must retain a current purchase budget and exact
 // observed assets. This proves the payment prefix, not the unseen shop or
 // the completeness of either search. Prefer an actual known gain first.
 if(tier>=4){
  const p=u.paymentResources;
  // With both board and hand full, the current purchase budget cannot be
  // used until a separate capacity plan succeeds. Once no positive plan was
  // selected, compare the known tier payment before wasting gold on a scout.
  const fullCapacity=Number.isSafeInteger(boardMax)&&boardMax>0&&boardSize>=boardMax
   &&Number.isSafeInteger(handMax)&&handMax>0&&handSize>=handMax;
  // 第 11 轮起若仍安全（safe 且 >=25 血）满场停在 4 本且本轮留本零正收益、刷新即花掉升本资金，
  // 允许在验证支付前缀后先升 5 本再看新商店，避免永困 4 本刷掉升本钱。
  const severeLateTierDebt=round>=11&&tier===4&&tempo.gap>=2
   &&survivalRisk?.riskBand==='safe'&&health>=25&&boardSize>=7
   &&t.stay?.sameTurnPlanScore===0&&!(t.stay?.steps?.length)
   &&t.gold-refreshCost<=t.upgradeCost;
  if((u.canAffordOneBuy!==true&&!fullCapacity&&!severeLateTierDebt)||p?.kind!=='upgrade-payment-only'||p.goldBefore!==t.gold||p.goldAfter!==u.goldAfter
   ||p.boardSize!==boardSize||p.handSize!==handSize||p.handKnown!==true)
   return no('upgrade-would-consume-unverified-current-resources');
 }
 return {selected:'upgrade',basis:'before-paid-no-plan-scout',searchComplete:false,
  reason:'当前酒馆等级落后且没有已选正收益动作；先用可支付预算升本，再观察新选项，避免刷新花掉升本资金'};
}
module.exports.upgradeBeforeScout=upgradeBeforeScout;
