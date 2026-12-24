'use strict';
const _reqResourceClosure = () => require('./resource-closure');

// Tavern-tier tempo skeleton. The bounded turn planner only sees gains that
// materialise on this turn's board, so it can never justify a tier upgrade by
// itself; left alone it stays on tier 1 while losing (V2 live games reached
// round 5 on tier 1). Upgrading on the standard curve is decided here, before
// the planner spends the remaining gold.

// Round by which each tier should be reached (standard lobby curve).
const LEVEL_CURVE = [
  { round: 2, tier: 2 },
  { round: 4, tier: 3 },
  { round: 6, tier: 4 },
  { round: 8, tier: 5 },
  { round: 10, tier: 6 },
  { round: 13, tier: 7 },
];

const { tavernTierLimitForAnomaly } = require('../data/battleground-anomaly-rules');
const OMU_POWER_ID = 'TB_BaconShop_HP_082';
const upgradeRefundForPower=powerId=>powerId===OMU_POWER_ID?2:0;
function knownUpgradeRefund(heroPowers) {
  // Everbloom: the installed card text and two live upgrade receipts both
  // confirm two Gold after the Tavern upgrade resolves.
  return heroPowers?.some(power => power.cardId === OMU_POWER_ID) ? upgradeRefundForPower(OMU_POWER_ID) : 0;
}
function goldAfterUpgrade(gold, cost, refund = 0, capacity = null) {
  if (!Number.isFinite(gold) || !Number.isFinite(cost)) return null;
  // An observed balance above 10 proves at least that much capacity. Preserve
  // it, but without an explicit maximum do not credit refunds above the larger
  // of the ordinary ceiling and the observed balance.
  return Math.min(Math.max(gold, capacity??10), gold - cost + refund);
}
function goldAfterSale(gold, proceeds, capacity, soloBuild) {
  if (!Number.isFinite(gold) || !Number.isFinite(proceeds)) return null;
  // In 37.2 solo the sale pays above the recruit refill limit through TEMP_RESOURCES.
  return soloBuild === 260747 ? gold + proceeds : goldAfterUpgrade(gold, 0, proceeds, capacity);
}
function maxTavernTier(game) {
  if (Number.isInteger(game?.maxTavernTier) && game.maxTavernTier >= 1 && game.maxTavernTier <= 7) {
    return game.maxTavernTier;
  }
  return tavernTierLimitForAnomaly(game?.anomalyDbfId) ?? 6;
}

function targetTier(round, maxTier = 6) {
  let tier = 1;
  for (const step of LEVEL_CURVE) if (round >= step.round) tier = step.tier;
  return Math.min(maxTier, tier);
}

const LETHAL_HEALTH = 2;   // no next turn to invest for
const LOW_HEALTH = 12;     // reserve enough gold to improve the current board

// Strong-player board size (sum of attack+health) by round, from Firestone
// hero warbandStats: the hero's own curve when well sampled, else the
// sample-weighted mean over all heroes.
function warbandBenchmark(heroesTop, heroCardId, round) {
  const at = h => (h?.warbandStats || []).find(w => w.turn === round)?.averageStats;
  const own = (heroesTop?.heroStats || []).find(h => h.heroCardId === heroCardId);
  if (own && own.dataPoints >= 100 && at(own) > 0) return at(own);
  let num = 0, den = 0;
  for (const h of heroesTop?.heroStats || []) { const v = at(h); if (v > 0) { num += v * h.dataPoints; den += h.dataPoints; } }
  return den ? num / den : null;
}

const AHEAD_RATIO = 1.3;  // board clearly ahead of strong players: press tier
const BEHIND_RATIO = 0.5; // board far behind: stabilise before a one-tier climb
const DEFER_HEALTH = 20;  // ...but only once health can no longer absorb it
// Selling blood to level early: only for late-scaling routes, only while the
// early-round damage is still cheap, and only with enough health to eat a lost
// round. The board still has to be good enough to survive the transition.
const SELL_BLOOD_LATE_BIAS = 0.7;  // multiplier / retain / compounding builds
const SELL_BLOOD_MAX_ROUND = 7;    // after this the damage is no longer cheap
const SELL_BLOOD_MIN_HEALTH = 22;  // can absorb a lost round and still fight
const SELL_BLOOD_MIN_RATIO = 0.5;  // board at least half the strong baseline
const SELL_BLOOD_MAX_AGGRO = 0.6;  // early-board routes: no payoff in levelling
const SELL_BLOOD_MAX_RECENT_DAMAGE = 8; // someone is playing fast; do not sell blood

// Online decisions and offline experiments share the same versioned pool.
// Missing copies/holdings/tribes remain unknown and cannot impose a thin-draw veto.
function tierOdds(tavernTier,context={}) {
  const {buildPoolView,drawProbability}=require('../data/pool-view');
  const view=buildPoolView({...context,tier:tavernTier,source:'shop-minion'});
  const result=drawProbability(view,{cardIds:context.cardIds||[]});
  return {...result,uniqueCards:view.uniqueCards,singleCardOdds:context.cardIds?.length===1?result.probability:null};
}
const SELL_BLOOD_ODDS_MIN_HEALTH = 26; // need this to gamble on a thin draw

// Risk appetite, chosen by the user: BG_AGGRESSION=low|medium|high.
//   low    - never sell blood, only replace on a clear upgrade
//   medium - the measured default
//   high   - gamble on level-ups, accept negative swaps, roll deeper
// It scales the gates rather than bypassing them: "high" still refuses when
// the board cannot survive, it just needs less margin.
const { aggressionFromEnv } = require('../config/runtime-env');
const AGGRESSION_SCALE = { low: 0.35, medium: 1, high: 1.6 };
function aggression() {
  const v = String(aggressionFromEnv() || 'medium').toLowerCase();
  return AGGRESSION_SCALE[v] ?? 1;
}

/**
 * @returns {{upgrade:boolean, gap:number, target:number, reason:string, deferForShop?:boolean}}
 */
function tempoDecision({ round, tier, gold, upgradeCost, upgradeRefund = 0, upgradeCapacity = null, health, buyCost, maxTier = 6,
  boardStats = null, benchmark = null, shopOpportunity = null, lateBias = 0,
  aggroBias = 0, recentDamage = null, poolContext = {} }) {
  const target = targetTier(round, maxTier);
  const gap = target - tier;
  const no = reason => ({ upgrade: false, gap, target, reason });
  if (!Number.isFinite(upgradeCost) || tier >= maxTier) return no('当前不能升本');
  if (upgradeCost > gold) return no(`升本需${upgradeCost}金，当前${gold}金`);
  // A catch-up upgrade that costs no Gold preserves the current purchase and
  // board budget. The caller still compares timing and any frozen triple.
  if (upgradeCost===0 && gap>0) return {upgrade:true,gap,target,reason:'免费补回落后的酒馆等级，保留当前金币与场面'};
  if (health <= LETHAL_HEALTH) return no('濒死回合优先当前战力');
  const leftover = goldAfterUpgrade(gold, upgradeCost, upgradeRefund, upgradeCapacity);
  const purchaseLeft = Number.isFinite(buyCost) && leftover >= buyCost;
  // At survival health, a two-tier gap is still not a reason to spend this
  // turn's entire recruit budget on a benefit that arrives next turn.
  if (health <= LOW_HEALTH && !purchaseLeft) {
    return no(`血量${health}，升本后买不起随从，本轮先补战力`);
  }
  // A visible, legal purchase can disappear next turn. When one upgrade would
  // consume its entire purchase budget, take a concrete triple or a large
  // survival body first; the next snapshot will reconsider the upgrade.
  // Do not delay the opening tier-2 upgrade or a two-tier catch-up for this.
  if (gap === 1 && round >= 4 && shopOpportunity
    && Number.isFinite(shopOpportunity.cost) && shopOpportunity.cost <= gold
    && leftover < shopOpportunity.cost
    && (shopOpportunity.kind === 'triple'
      || (shopOpportunity.kind === 'survival' && health <= DEFER_HEALTH))) {
    return { ...no(shopOpportunity.kind === 'triple'
      ? '当前商店可完成已有三连，保留买牌预算并在购买后重评升本'
      : '当前商店有明显战力补充，保留买牌预算并在购买后重评升本'), deferForShop: true };
  }
  if (upgradeCost <= 1 && round >= 2) return { upgrade: true, gap, target, reason: `升本费用只剩${upgradeCost}金` };
  // Sell blood to level early — the standard high-level opening for a
  // late-scaling build. Early rounds deal small damage, so health is a
  // resource you can spend: jumping a tier now reaches the high-tier engines
  // (Balinda, Brann, Teredoss, Kalecgos) a whole cycle sooner, and those are
  // the only reason the late game exists for these routes. Guarded by three
  // things so it never becomes a free way to throw a game away:
  //   - the route must actually be late-scaling (lateBias, from the 33 box
  //     tutorials: multiplier/retain builds, not murlocs)
  //   - early enough that the damage is still cheap
  //   - health high enough to absorb a lost round, and the board good enough
  //     to survive the transition rather than bleeding out at tier+1
  // Two hard stops on top of the health/board gates:
  //   - an early-game route (murlocs, low-tier cores) gets nothing from a level:
  //     there is no high-tier payoff to reach, and levelling spends exactly the
  //     board presence that IS its plan.
  //   - a board that already hit us hard last combat means someone is playing
  //     fast. Early damage is cheap in general, but not against a fast board,
  //     and that is precisely when selling blood loses the game outright.
  const risk = aggression();
  // These gates govern the optional early gamble. Returning here used to
  // veto ordinary catch-up too: an aggressive build could keep eight Gold
  // on tier two in round six even after all current gains were exhausted.
  const canSellBlood = aggroBias < SELL_BLOOD_MAX_AGGRO && risk >= 0.5
    && !(Number.isFinite(recentDamage) && recentDamage >= SELL_BLOOD_MAX_RECENT_DAMAGE);
  if (canSellBlood && lateBias >= SELL_BLOOD_LATE_BIAS && round <= SELL_BLOOD_MAX_ROUND
      && health >= SELL_BLOOD_MIN_HEALTH / risk && gap >= 1) {
    const ratio0 = Number.isFinite(boardStats) && benchmark > 0 ? boardStats / benchmark : null;
    const canTransition = ratio0 === null || ratio0 >= SELL_BLOOD_MIN_RATIO;
    // Levelling opens a pool; it does not hand you a card. Do not stake health
    // on it unless the health total can absorb several whiffs.
    const odds = tierOdds(tier + 1,poolContext);
    const thinDraw = odds.status==='exact-conditional' && odds.singleCardOdds!=null && odds.singleCardOdds < 0.001;
    if (canTransition && (!thinDraw || health >= SELL_BLOOD_ODDS_MIN_HEALTH / risk)) {
      return { upgrade: true, gap, target, ratio: ratio0,
        sellBlood: true, lateBias,
        reason: `后期发育流派（倾向${lateBias}），前期卖血赌提前升本：血量${health}可承受，`
          + `过渡场面${ratio0 === null ? '未知' : `为高手基准的${ratio0.toFixed(1)}倍`}` };
    }
  }
  const ratio = Number.isFinite(boardStats) && benchmark > 0 ? boardStats / benchmark : null;
  if (gap === 0 && ratio !== null && ratio >= AHEAD_RATIO && health > LOW_HEALTH && round >= 3) {
    return { upgrade: true, gap, target, ratio,
      reason: `场面是高手同回合的${ratio.toFixed(1)}倍，领先时提前升本（费用${upgradeCost}）` };
  }
  if (gap <= 0) return no(`已在升本曲线上（${tier}本，第${round}轮目标${target}本）`);
  // A high health total can hide a board that is already far behind. Once
  // the opening tier-2 turn has passed, delay a one-tier climb if it spends
  // the entire recruit budget while our present board is below half the
  // strong-player baseline. A two-tier gap still takes the catch-up path.
  // Only when health cannot absorb a weak round: the benchmark (high-MMR
  // warband averages) runs well above real lobbies, and at full health this
  // deferral cost the tier-5 turn in 5 of 11 live games (all 4th or worse).
  if (gap === 1 && round >= 4 && ratio !== null && ratio < BEHIND_RATIO && health <= DEFER_HEALTH
    && Number.isFinite(buyCost) && !purchaseLeft) {
    return no(`场面只有高手同回合的${Math.round(ratio * 100)}%，升本后买不起随从，本轮先补战力`);
  }
  return { upgrade: true, gap, target,
    reason: `按升本曲线：第${round}轮应到${target}本，当前${tier}本（费用${upgradeCost}）` };
}

// Audit both branches against the same observed shop. The planner's scores
// describe this turn only; the future value of a higher tier is represented
// by tempoDecision, not invented as an immediate board gain.
function summarizeUpgradeTradeoff({gold,upgradeCost,upgradeRefund=0,upgradeCapacity=null,buyCost,health,boardStats,benchmark,
  remainingMs=null,techDurationMs=0,stayPlan=null,upgradePlan=null,selected,reason}) {
  const goldAfter=goldAfterUpgrade(gold,upgradeCost,upgradeRefund,upgradeCapacity);
  const score=plan=>Number.isFinite(plan?.score)?Number(plan.score.toFixed(3)):null;
  const steps=plan=>(plan?.steps||[]).map(action=>action.kind);
  const resources=plan=>plan?.resourceOutcome?{...plan.resourceOutcome}:null;
  const immediate=plan=>require('./immediate-plan').immediateCombat(
    plan?.lines?.find(line=>line.steps===plan.steps)||plan);
  const evidence=plan=>({searchStatus:plan?.searchStatus??null,immediateCombat:immediate(plan),
    ...(plan?.retainedClosedLine?{retainedClosedLine:plan.retainedClosedLine}:{}),
    completion:plan?.completion?{closed:plan.completion.closed,
      obligations:[...(plan.completion.obligations||[])]}:null});
  const knownImmediatePlan=(plan,initialGold)=>{
    const rows=(plan?.lines?.length?plan.lines:[plan]).filter(Boolean).map(line=>({line,
      gain:require('./immediate-plan').immediateCombat(line)})).filter(({line,gain})=>
      gain.status==='known'&&gain.value>0&&gain.riskIncrease===0&&line.steps?.length
      &&!line.foundationProof?.steps?.some(step=>step.known!==true)
      &&Number.isFinite(line.estimatedDurationMs??line.durationMs));
    rows.sort((a,b)=>b.gain.value-a.gain.value);
    const row=rows[0];
    let goldFloor=null;
    const proof=row?.line.foundationProof;
    if(proof?.closed===true&&proof.initial?.gold===initialGold&&proof.steps?.length===row.line.steps.length){
      let current=initialGold,floor=initialGold;
      for(const step of proof.steps){
        if(step.known!==true||![step.cost,step.gainGold,step.gold].every(Number.isFinite)
          ||step.cost<0||Math.abs(current-step.cost+step.gainGold-step.gold)>1e-6){floor=null;break;}
        floor=Math.min(floor,current-step.cost,step.gold);current=step.gold;
      }
      goldFloor=floor;
    }
    return row?{...row.gain,steps:steps(row.line),goldFloor,
      sequenceIdentity:_reqResourceClosure().sequenceIdentity(row.line.steps),
      coversSelectedPlan:_reqResourceClosure().sequenceIdentity(row.line.steps)
        ===_reqResourceClosure().sequenceIdentity(plan.steps||[]),
      revalidatedSequence:row.line.scope==='revalidated-known-sequence',
      estimatedDurationMs:row.line.estimatedDurationMs??row.line.durationMs,
      resourceOutcome:resources(row.line)}:null;
  };
  const stayScore=score(stayPlan),upgradeScore=score(upgradePlan);
  return {
    source:'shadow-same-shop',selected,reason,gold,upgradeCost,upgradeRefund,upgradeCapacity,buyCost,health,remainingMs,
    boardToBenchmarkRatio:Number.isFinite(boardStats)&&benchmark>0
      ?Number((boardStats/benchmark).toFixed(3)):null,
    stay:{...evidence(stayPlan),knownImmediatePlan:knownImmediatePlan(stayPlan,gold),goldAfter:gold,sameTurnPlanScore:stayScore,steps:steps(stayPlan),
      ...(stayPlan?.combatPresence?{combatPresence:{...stayPlan.combatPresence}}:{}),
      resourceOutcome:resources(stayPlan),
      estimatedDurationMs:stayPlan?.estimatedDurationMs??null,timedOut:stayPlan?.timedOut??null},
    upgrade:{...evidence(upgradePlan),knownImmediatePlan:knownImmediatePlan(upgradePlan,
      upgradePlan?.steps?.[0]?.kind==='techUp'?gold:goldAfter),goldAfter,canAffordOneBuy:Number.isFinite(buyCost)&&goldAfter>=buyCost,
      ...(Number.isFinite(upgradePlan?.prefixValueDelta)?{prefixValueDelta:upgradePlan.prefixValueDelta}:{}),
      ...(upgradePlan?.paymentResources?{paymentResources:structuredClone(upgradePlan.paymentResources)}:{}),
      ...(upgradePlan?.combatPresence?{combatPresence:{...upgradePlan.combatPresence}}:{}),
      ...(upgradePlan?.spendTrinketPrefix?{spendTrinketPrefix:structuredClone(upgradePlan.spendTrinketPrefix)}:{}),
      ...(upgradePlan?.spendBountyPrefix?{spendBountyPrefix:structuredClone(upgradePlan.spendBountyPrefix)}:{}),
      ...(upgradePlan?.spendChestPrefix?{spendChestPrefix:structuredClone(upgradePlan.spendChestPrefix)}:{}),
      ...(upgradePlan?.admissibleForecast?{admissibleForecast:structuredClone(upgradePlan.admissibleForecast)}:{}),
      ...(upgradePlan?.paymentOutcomeComparisonIncomplete?{paymentOutcomeComparisonIncomplete:true}:{}),
      remainingMsAfter:Number.isFinite(remainingMs)?Math.max(0,remainingMs-techDurationMs):null,
      sameTurnPlanScore:upgradeScore,steps:steps(upgradePlan),
      resourceOutcome:resources(upgradePlan),
      estimatedDurationMs:upgradePlan?.estimatedDurationMs??null,timedOut:upgradePlan?.timedOut??null},
    immediateBoardScoreGap:stayScore===null||upgradeScore===null?null
      :Number((upgradeScore-stayScore).toFixed(3)),
    futureTierValue:'not-scored',
  };
}

// Compare only completed, resource-accounted plans. A timed-out branch is
// missing evidence, never a zero-value route. Future-tier option value is
// still accounted for separately by chooseUpgrade.
function compareTurnPlans(snapshot,plans=[]) {
 const missingFacts=[],ranked=[];
 for(const plan of plans){
  const id=plan?.planId||plan?.branch||'unknown';
  if(plan?.searchStatus!=='complete'){
   missingFacts.push(id+':search-incomplete');
   continue;
  }
  if(plan.completion?.closed!==true||plan.completion.obligations?.length){
   missingFacts.push(id+':open-obligation');
   continue;
  }
  if(!Number.isFinite(plan.score)||!['gold','boardSize','handSize']
    .every(k=>Number.isFinite(plan.resourceOutcome?.[k]))){
   missingFacts.push(id+':resource-or-score-missing');
   continue;
  }
  ranked.push(plan);
 }
 ranked.sort((a,b)=>b.score-a.score);
 const stayUnknown=plans.some(p=>p?.branch==='stay'
   &&!ranked.some(r=>r.planId===p.planId));
 return {ranked,missingFacts,
  searchStatus:missingFacts.length?'incomplete':'complete',
  selected:stayUnknown?null:ranked[0]?.planId??null,
  health:snapshot?.health??null};
}

module.exports = { LEVEL_CURVE, targetTier, maxTavernTier, knownUpgradeRefund, goldAfterUpgrade, goldAfterSale, upgradeRefundForPower,
  tempoDecision, warbandBenchmark, summarizeUpgradeTradeoff, compareTurnPlans, aggression, tierOdds };
