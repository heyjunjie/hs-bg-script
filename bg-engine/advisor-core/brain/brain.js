'use strict';
const _reqHeroChoiceOpener = () => require('./hero-choice-opener');
const _reqHeroResourcePlan = () => require('./hero-resource-plan');
const _reqDataEffects = () => require('../data/effects');
const _reqDataCurrentSpellcraft = () => require('../data/current-spellcraft');
const _reqStatLifetimeReceipt = () => require('./stat-lifetime-receipt');
const _reqMinionAcquisitionNative = () => require('./minion-acquisition-native');
const _reqValueLedger = () => require('./value-ledger');
const _reqActions = () => require('../actions');
const _reqHealthCost = () => require('./health-cost');
const _reqHealthPurchase = () => require('./health-purchase');
const _reqResourceClosure = () => require('./resource-closure');
const _reqTurnPlanner = () => require('./turn-planner');
const _reqBoardValue = () => require('./board-value');
const _reqGrowthRate = () => require('./growth-rate');
const _reqDecisionBudget = () => require('./decision-budget');
const _reqCthunGrowth = () => require('./cthun-growth');
const _reqTrinketRuleValue = () => require('./trinket-rule-value');
const _reqSurvivalRisk = () => require('./survival-risk');
const _reqStrategyV4UpgradeChoice = () => require('../strategy-v4/upgrade-choice');
const _reqRouteSourceZones = () => require('./route-source-zones');
const _reqRouteMatrix = () => require('./route-matrix');
const _reqTripleReward = () => require('./triple-reward');
const _reqMagneticEffects = () => require('./magnetic-effects');
const _reqDeploymentOpportunity = () => require('./deployment-opportunity');
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
const _reqGlobalInfoState = () => require('./global-info-state');
const _reqLocalBoxKnowledge = () => require('./local-box-knowledge');
const _reqRouteCommitment = () => require('./route-commitment');
const _reqMagneticMerge = () => require('./magnetic-merge');
const _reqActionTiming = () => require('./action-timing');
const _reqEffectTransition = () => require('./effect-transition');
const _reqVisibleShopFruit = () => require('./visible-shop-fruit');
const _reqRefreshQuote = () => require('./refresh-quote');
const _reqSpendChest = () => require('./spend-chest');
const _reqTurnCashout = () => require('./turn-cashout');
const _reqOperatingCycle = () => require('./operating-cycle');
const _reqImmediatePlan = () => require('./immediate-plan');
const _reqCandidateFunnel = () => require('./candidate-funnel');

const routeEvaluator = require('./route-evaluator');
const { cardSemantics, growthSpec, canonicalId, chainRole } = routeEvaluator;
const legacyRecruitPlanner = require('./legacy-recruit-planner');
const { currentEntityLookup } = legacyRecruitPlanner;
const boardMoveAdvisor = require('./board-move-advisor');

// 决策引擎：每次只决定
// 这样发现、三连奖励、战吼效果这些意外变化都能自然处理。
//
// V2 compares bounded recruit plans using current whole-board/hand utility.
// Legacy rules retain target diagnostics, freeze intent and refresh budgets;
// their spending priority is not the final action selector.

const { baseCard } = require('./stats');
const { copyEligibility, eligibleCopies, potentialCopies, copyAcquisition } = require('./copy-eligibility');
const { shouldUpgrade } = require('./economy');
const { nextRecruitBudget } = require('./scheduled-trinket-income');
const { chooseTarget } = require('./targets');
const { handCombatBehavior, shouldPreserveInHand, tavernSpellValueBonus, targetedMinionValueBonus } = require('../data/card-behaviors');
const { aberrationPlan, aberrationStrategyBonus } = require('./tribe-strategy');
const { assessSpellPurchase } = require('./spell-purchase');
const { planTurn } = _reqTurnPlanner();
const { validatePlan,hasOwnedRefillCandidate } = require('./turn-plan-contract');
const { buildRecruitCandidates } = require('./recruit-candidates');
const { ROUTES: GROWTH_ROUTES,reconcileGrowthLoop, markGrowthLoopAction,prepareGrowthLoopAction, recordGrowthLoopReceipt } = require('./growth-loop');
const { evaluateBoardValue, marginalValue } = _reqBoardValue();
const { rankCompositions } = require('./composition-planner');
const { rankSelections } = require('./selection-value');
const { LEVEL_CURVE, targetTier, maxTavernTier, goldAfterUpgrade,
  tempoDecision, warbandBenchmark, summarizeUpgradeTradeoff, compareTurnPlans,
  aggression } = require('./tempo-plan');
const { chooseUpgrade } = _reqStrategyV4UpgradeChoice();
const { makeCombatScorer } = require('./combat-scorer');
const { rankHeroes } = require('./hero-pick');
const { buildCompGuide, selectComp, compBonus, protectedCompCards, lobbyTribes } = require('./comp-guide');
const routeTactics = require('./route-tactics');
const unifiedRecruitEngine = require('./unified-recruit-engine');
const { EFFECT_PROFILES } = _reqDataEffects();

// Structured meaning for every Battlegrounds card, parsed from its printed text.
// 注：源码注释里提到的 tools/build_card_semantics.py 与 tools/build_growth_specs.py
// 这两个精确路径在本仓库并不存在（已核 tools/ 与 src/brain：仅有读取，无重建生成器）。
// card-semantics.json / growth-specs.json 是手写维护的静态数据，运行时直接 require 加载；
// 角色投影（role projection）的修正应落在 growth-specs.json 的 build 实体上，而不是盲改
// 这张 JSON 再被旧生成器覆盖（本仓库当前没有这样的生成器）。
const BOARD_BASELINE = { 5: 42, 6: 60, 7: 84, 8: 124, 9: 190, 10: 244, 11: 330, 12: 630, 13: 779 };

const { heroPowerStrategy, baseHero } = require('../data/hero-power-strategy');
const { activationRuntime } = require('../data/activated-effects');
const { minionChoiceSupported } = require('../data/choice-capability');
const { rankSecretChoice } = require('./secret-power');

const BOARD_MAX = 7;
const HAND_MAX = 10;
// How much present-value deficit a growth engine may carry and still take a
// board slot. Measured: the multiplier routes run ~2x the all-game baseline by
// round 13 while linear bodies sit at 1.00x, so a small engine is worth more
// than the body it displaces even before it has produced anything. Scaled to
// the body it replaces rather than fixed: a flat bonus either fails against a
// fat late board or over-swaps an early one.
const GROWTH_SWAP_MIN_DEFICIT = 3;
const GROWTH_SWAP_DEFICIT_RATIO = 0.7;
// Option value of open hand slots from round 5: a slot is what lets a later
// buy, triple or roll land. Without it the planner filled the hand with
// generated and stolen cards and stopped rolling (live 2026-09-24).
const HAND_SLOT_VALUE = 0.15;
const handSlotValue = (handSize, round, handMax=HAND_MAX) => (round >= 5 ? HAND_SLOT_VALUE * Math.min(3, Math.max(0, handMax - handSize)) : 0);
const MAX_REFRESH_PER_TURN = 8;
const MAX_LOW_HEALTH_REFRESH_PER_TURN = 11;
const MAX_OPPORTUNITY_REFRESH_PER_TURN = 3;
const MAX_UNSUPPORTED_SCOUTS_PER_TURN = 2;
// Targeted core search: after committing, rolling is how you actually find the
// core. Bounded so a dry shop does not eat the whole turn's gold.
const MAX_CORE_SEARCH_ROLLS = 3;
const SALE_MIN_GAIN = 0.3;
// Engines whose value is not in their body; the board heuristic prices them
// as vanilla stats (live replay sold a 2/4 Brann for a 9/8).
const ENGINE_KEEP = new Set(['BG_LOE_077', 'LOE_077', 'BG25_354']); // Brann Bronzebeard, Titus Rivendare
// A complete current-end forecast against the last round's next-opponent
// board replaces the heuristic combat term. Older scenarios remain auxiliary.
const SIM_WEIGHT = 1.5;
const SIM_BUDGET_MS = 350;
const SIM_MAX_BUDGET_MS = 1500;
const num = v => (typeof v === 'number' ? v : 0);
function observedGrowthWindow(health, previousCombat) {
  const damage=previousCombat?.actual==='lost' ? Number(previousCombat.damageTaken) : NaN;
  if(!Number.isFinite(health)||!Number.isFinite(damage)||damage<=0)return null;
  // A single fight cannot predict survival. This is a bounded investment
  // window for ranking known growth, with its uncertainty kept in the audit.
  return Math.max(1,Math.min(3,Math.floor((health-1)/Math.max(5,damage))));
}

const { entityTierOf } = require('../data/card-tier');
const { buyCost: computeShopBuyCost } = require('./shop-pricing');

class Brain {
  constructor({ stats = null, cards = null, combatRerank = false, upstream = null, foundationUpgrade = {}, experiment = null } = {}) {
    this.foundationUpgrade=require('./foundation-config').foundationConfig(foundationUpgrade);
    this.stats = stats;
    this.experiment = experiment || require('../strategy-v4/experiment-profile').experimentProfile();
    this.upstream = upstream; // src/upstream/sources.js loadUpstream() result
    this.combatRerank = combatRerank;
    this.simCache = { turn: -1, map: new Map() };
    this.cards = cards; // AllCardsService，用来查种族、等级、卡牌类型
    this.turnMemo = { turn: -1, refreshes: 0, froze: false, moves: 0 };
    this.freezePlan = null;
    this.activationAttempts = new Map();
    this.activationBlocked = new Set();
    this.activationStates = new Set();
    this.actionTimings = new Map();
    this.actionTimingsGameId = null;
    this.growthLoopObservations=[];
    this.compositions = [];
    this.evidenceContext = {};
    this.cycledIds = new Set(); // dead hand cards played only to be sold
  }

  card(id) {
    const season = this.evidenceContext.mode === 'duos' ? null
      : require('../data/season-card-data').seasonCardData(this.evidenceContext.patchEvidence?.clientBuild);
    const current = season?.card(id);
    if (season) return current;
    const c = this.cards ? this.cards.getCard(id, false) : null;
    if (!c || !c.id) return null;
    if(typeof this.cards?.resolveCardFacts==='function')return c;
    // 身材兜底（2026-10-20）：卡库 local-box-cards.json **不带 attack/health**
    // （4368 条只有 printedCost），语义库现在从 Firestone dump 全量灌了
    // printed 身材（池内 2052/2165，剩 113 张是法术/宝藏）。
    // 在这里补一次，所有 this.card() 的调用方（复制门槛、引擎判定、目标选择、
    // 手牌估值）自动拿到真实身材，不用每个消费点各写一遍兜底。
    // 用 Map 缓存合并结果：getCard 的对象是共享的，直接改会污染全局。
    if (c.attack == null || c.health == null) {
      const sem = cardSemantics(id)
        || cardSemantics(String(id || '').replace(/_G$/, ''));
      if (sem && (Number.isFinite(sem.attack) || Number.isFinite(sem.health))) {
        this._cardMergeCache = this._cardMergeCache || new Map();
        const hit = this._cardMergeCache.get(id);
        if (hit) return hit;
        const merged = { ...c };
        if (c.attack == null && Number.isFinite(sem.attack)) merged.attack = sem.attack;
        if (c.health == null && Number.isFinite(sem.health)) merged.health = sem.health;
        this._cardMergeCache.set(id, merged);
        return merged;
      }
    }
    return c;
  }

  races(id) {
    const c = this.card(id);
    return (c && c.races) || [];
  }

  // 卡牌本数（酒馆等级）的唯一取值口径。
  //
  // 之前 6 处写 `Number(entity?.tags?.TECH_LEVEL ?? this.card(cardId)?.techLevel ?? 0)`，
  // 两个来源在**快照实体**上都是空的：
  //   · 快照由 bg-state.toBoardEntity 生成，只带 `tier` 字段，没有 `tags`；
  //   · local-box-cards.json 根本没有 techLevel 字段（4368 条只有 printedCost）。
  // 结果 tier 恒为 0 → expiredSlot 两条分支（<=3 的低本垃圾、>=4 的高本白板）
  // 全部不成立 → "低本淘汰"整段是死代码。实测 2026-10-20：第 9 回合还在用
  // 1 本 3/3 的可疑的监狱守卫，玩家直接指出"现在什么回合了，还在玩"。
  cardTier(entity) {
    return entityTierOf(entity, {
      cards: this.cards,
      cardFor: id => this.card(id),
      semanticsFor: cardSemantics,
    });
  }

  // 判断一张手牌/商店牌是不是随从
  isMinionCard(entity) {
    return entity && entity.tags.CARDTYPE === 'MINION';
  }

  /** 牌的价值，越大越想要 */
  cardValue(entity, ctx) {
    const id = entity.cardId;
    const t = entity.tags;
    let v = 0;
    const impact = this.stats ? this.stats.cardImpact(id, ctx.round) : null;
    if (impact != null) v += impact * 2; // 统计名次提升，典型范围 -0.3 ~ +0.6
    // 身材兜底：没有统计的新卡也能比较
    const tier = this.cardTier(entity) || 1;
    v += 0.05 * ((num(t.ATK) + num(t.HEALTH)) / (2 * tier + 2) - 1);
    v += 0.04 * tier;
    const copy = copyAcquisition(entity, ctx, this.cards);
    if (copy.golden === true) v += 0.6;
    // 三连：已经有两张同名普通版
    if (copy.completes) v += copy.requiredCopies === 2 ? 0.65 : 1.2;
    else if (copy.eligible && copy.ownedIds.length === 1) v += 0.15;
    const handCombat = handCombatBehavior(id);
    if (handCombat && t.ZONE !== 'PLAY' && shouldPreserveInHand(id, ctx.board, id => this.card(id))) v += handCombat.valueBonus;
    v += tavernSpellValueBonus(id, ctx, cardId => this.races(cardId));
    v += targetedMinionValueBonus(id, ctx, cardId => this.races(cardId));
    // Card-specific effects and complete composition evidence supply tribal
    // value; sharing a race alone does not create a triggered bonus.
    v += aberrationStrategyBonus(entity, ctx, id => this.races(id), undefined, id => this.cards.getCard(id));
    return v;
  }

  boardInvestment(entity) {
    if (!entity) return { addedStats: 0, bodyBonus: 0, known: false, currentAttack: null, currentHealth: null };
    const t = entity.tags || {};
    const printed = this.card(entity.cardId);
    // Brain contexts normally carry raw parser entities (tags.ATK/HEALTH),
    // while snapshots and replay fixtures carry normalized attack/maxHealth.
    // Missing tags on a snapshot must never make a buffed body look untouched.
    const currentAttack = Number.isFinite(t.ATK) ? t.ATK : entity.attack;
    const currentHealth = Number.isFinite(t.HEALTH) ? t.HEALTH : entity.maxHealth ?? entity.health;
    const printedAttack = printed && typeof printed.attack === 'number' ? printed.attack
      : (Number.isFinite(cardSemantics(entity.cardId)?.attack) ? cardSemantics(entity.cardId).attack : null);
    const printedHealth = printed && typeof printed.health === 'number' ? printed.health
      : (Number.isFinite(cardSemantics(entity.cardId)?.health) ? cardSemantics(entity.cardId).health : null);
    const known = Number.isFinite(currentAttack) && Number.isFinite(currentHealth)
      && Number.isFinite(printedAttack) && Number.isFinite(printedHealth);
    if (!known) return { addedStats: Infinity, bodyBonus: Infinity, known: false,
      currentAttack: Number.isFinite(currentAttack) ? currentAttack : null,
      currentHealth: Number.isFinite(currentHealth) ? currentHealth : null };
    const addedStats = Math.max(0, currentAttack - printedAttack) + Math.max(0, currentHealth - printedHealth);
    return { addedStats, bodyBonus: Math.min(2.25, 0.42 * Math.log1p(addedStats)), known,
      currentAttack, currentHealth };
  }

  // A board minion can be far stronger than its printed-card rating after
  // repeated shop buffs. Protect that invested body when choosing a sale.
  // Structured meaning for a card, exposed for target selection.
  semanticsOf(cardId) {
    return cardSemantics(cardId);
  }

  // Which ring of the committed route's growth chain does this card fill.
  chainRoleOf(cardId, routeName) {
    // 非 strict：名单内的卡用名单 role，名单外的真引擎（scaling/multiplier）
    // 也认 —— 33 流派平均只有 6.5 张卡、占池 0.32%，只认名单等于自断补给。
    // 白板不再被误判，是因为语义层已经把 "isGrowth → scaler" 收紧成真复利效果。
    return chainRole(cardId, routeName ? growthSpec(routeName) : null, cardSemantics(cardId), false, routeName);
  }

  // 采购时给"已承诺流派"的链路卡加权。
  // 注意：这个分数必须进入搜索的 utility 才算数 —— 之前只加在
  // purchaseAssessment.value 上，那只影响"要不要把它列为候选"和界面显示，
  // 真正的选择来自 `score = boardDelta + utility`，所以流派从来没有真正
  // 影响过买牌。后期是翻倍式成长：multiplier/retain 乘在整条链上，
  // 第二张比第一张更值钱，所以按已有同角色数量叠层。
  // 流派获取是分阶段的（用户 2026-10-20 02:13 的定调）：
  //   前期有一两条成长链站住 → 中期补上关键环 → 后期升到足够本数后用余钱搜索拿全
  //   → 拿全之后才是复利。而且**不是每局都 ALL IN 一个流派**：
  //   连续几轮补不上环、血量又撑不住时，要主动放弃流派、转保排名。
  // 这四个阶段对应四套不同的资金用法，不是一个加权能表达的。
  routeStage(ctx) {
    return routeEvaluator.routeStage(this, ctx);
  }

  sameRoleQuality(cardId, role, spec, ctx) {
    return routeEvaluator.sameRoleQuality(this, cardId, role, spec, ctx);
  }

  chainTier(cardId, spec) {
    return routeEvaluator.chainTier(cardId, spec);
  }

  routeProgress(ctx) {
    return routeEvaluator.routeProgress(this, ctx);
  }

  stageCached(ctx) {
    return routeEvaluator.stageCached(this, ctx);
  }

  routeNeedTier(ctx) {
    return routeEvaluator.routeNeedTier(this, ctx);
  }

  dominantRace(ctx) {
    return routeEvaluator.dominantRace(this, ctx);
  }

  routePurchaseBonus(entity, ctx) {
    return routeEvaluator.routePurchaseBonus(this, entity, ctx);
  }

  routePurchaseBonusReadOnly(entity, ctx, anchor) {
    return routeEvaluator.routePurchaseBonusReadOnly(this, entity, ctx, anchor);
  }

  routePotential(ctx, anchor = null) {
    return routeEvaluator.routePotential(this, ctx, anchor);
  }

  // Φ(child) - Φ(parent) on the two REAL projected contexts.
  // and stage are cloned, so planner siblings cannot pollute each other or the
  // real brain. A missing/identical state returns exactly 0.
  routePotentialDelta(parentCtx, childCtx, anchor = null) {
    const before = this.routePotential(parentCtx, anchor);
    const after = this.routePotential(childCtx, anchor);
    return { delta: after.total - before.total, before, after };
  }

  // What the equipped hero power actually converts into. A spell-axis hero gets
  // nothing from a raw body and a generation-axis hero wants producers, so the
  // power decides which cards are worth gold this game.
  heroAxes(ctx) {
    try {
      const heroId = ctx?.heroCardId || ctx?.me?.hero?.cardId
        || (ctx?.me?.heroPowers || [])[0]?.cardId || null;
      if (!heroId) return [];
      const s = heroPowerStrategy(heroId, null, this.cards);
      return (s && s.axes) || [];
    } catch (_) { return []; }
  }

  // Is this a card whose value is mostly *future* stats -- a multiplier, a
  // retainer, a scaling engine? Those are deliberately small bodies, so any
  // comparison made on present stats alone will always reject them.
  // round 传进来时按"晚期只认复利"判定。为什么不传就保持宽松：早期一张
  // 有触发效果的 2/2 确实值得留；但到第 7 轮以后，+3/+3 这种每回合加固定量的
  // 发动牌不可能追上翻倍，把它当引擎会让助手"舍不得卖"（用户 2026-10-19：
  // "这个可疑的监狱守卫和皇帝一样在场上助手舍不得卖"）。
  isGrowthEngine(cardId, round = null) {
    const sem = cardSemantics(cardId);
    if (!sem) return false;
    const effects = sem.effects || [], triggers = sem.triggers || [];
    // copyStats = 属性来自对手/被消灭随从的身材，没有上限（潮汐先知摩戈尔、
    // 玛诺洛斯这类烈毒/剧毒杀手）。它只有 gainStats 一个数值标签时会被当成
    // "固定 +3/+3 的小成长"，第 7 回合起判成非引擎 → 当作高本白板卖掉。
    const compounding = ['retain', 'repeat', 'globalBuff', 'scaling', 'golden',
      'tavernSpell', 'keywordGrant', 'bloodGem', 'discover', 'double', 'multiplier',
      'copyStats']
      .some(e => effects.includes(e));
    if (Number.isFinite(round) && round >= 7) {
      if (compounding) return true;
      // 靠触发但效果本身是 scaling 的（复仇/回合结束/战斗开始）仍然算。
      return effects.includes('scaling')
        && ['avenge', 'endOfTurn', 'startOfCombat'].some(t => triggers.includes(t));
    }
    return !!sem.isGrowth || !!sem.isGenerator || compounding
      || ['magnetic'].some(e => effects.includes(e))
      || ['activate', 'avenge', 'endOfTurn', 'startOfCombat', 'rally', 'forge']
        .some(t => triggers.includes(t));
  }

  // How badly do we need to gamble? 0 = comfortable, 1 = must swing now.
  // Three independent signals, because any one alone misleads:
  //   - health: low health means the safe line has already lost
  //   - round:  after 10 the remaining turns cannot fix a slow board
  //   - gap:    own board total vs the measured median for this round. A board
  //             at half the baseline is losing even at 30 health, and the
  //             incremental line loses from there.
  // Without this the engine plays the same safe line whether it is winning or
  // being run over, which is exactly the "不敢冒险、不敢赌" failure.
  pressureOf(ctx) {
    let pressure = 0;
    const health = Number.isFinite(ctx.health) ? ctx.health : null;
    if (health != null) {
      if (health <= 10) pressure += 0.45;
      else if (health <= 18) pressure += 0.25;
      else if (health <= 25) pressure += 0.1;
    }
    const round = Number.isFinite(ctx.round) ? ctx.round
      : Number.isFinite(ctx.turn) ? Math.ceil(ctx.turn / 2) : null;
    if (round != null) {
      if (round >= 12) pressure += 0.3;
      else if (round >= 10) pressure += 0.2;
      else if (round >= 8) pressure += 0.1;
    }
    const baseline = round != null ? (BOARD_BASELINE[round] || null) : null;
    if (baseline) {
      let total = 0;
      for (const e of ctx.board || []) {
        total += (e.attack ?? e.tags?.ATK ?? 0) + (e.health ?? e.tags?.HEALTH ?? 0);
      }
      if (total > 0) {
        const ratio = total / baseline;
        if (ratio < 0.6) pressure += 0.35;
        else if (ratio < 0.85) pressure += 0.2;
        else if (ratio < 1.0) pressure += 0.08;
      }
    }
    return Math.max(0, Math.min(1, pressure));
  }

  // A board slot is the scarce resource late, not gold. A minion whose body has
  // fallen far behind the warband's main threat is not "small but free" — it is
  // blocking the slot where a minion that can actually trade would stand. The
  // marginal value alone never sees this, which is why early minions with a
  // little growth survived every replacement check into round 13 while 10 gold
  // expired unspent (live 2026-10-19: seven 4/4s held through rounds 9-10).
  // Only charged when slots are actually contested and the game is late enough
  // that bodies matter; growth engines keep their own credit via marginalValue.
  slotOpportunityCost(entity, ctx) {
    const board = ctx.board || [];
    const sem = cardSemantics(entity.cardId);
    // A small body is not the same as a useless body. Cards whose *text* is the
    // point — engines that grow, generate or retain — sit at 8/8 while being the
    // reason the warband functions. Teredoss (BG21_015) is the clearest case:
    // it permanently retains keywords and stats gained in combat, the box's own
    // tactic lines revolve around it, and it only ever looks like a small body
    // to a stat-only comparison. Charge them a quarter of the slot cost.
    const effects = (sem && sem.effects) || [];
    const triggers = (sem && sem.triggers) || [];
    // `repeat` is the multiplier mechanic the whole late game is built on —
    // Balinda (spells cast twice), Drek'Thar / Kalecgos-shells, Da Undatakah
    // (end-of-turn effects trigger twice), the Privatier (bounties cast twice).
    // They are small bodies by design, so a stat-only comparison sells the
    // engine that makes the warband work.
    // 磁力牌从来不占格子——它本来就该吸到已有身体上。但语义库里没有任何一张
    // 牌的 effects 带 'magnetic'（110 张文本提到磁力，0 张有这个 effect），
    // 而 keywords 又把"获取磁力机械/磁力卫星"这类误标成磁力，所以下面那个
    // 'magnetic' 一直是死代码。真正的判据是实时 tag。
    const magneticPiece = entity?.tags?.MAGNETIC === 1 || entity?.tags?.MODULAR === 1;
    // 过期随从：第 8 轮起，1-3 本且身材不到场面最强的 40%。这种牌每多留一回合，
    // 就少打一个真正的随从。实测 2026-10-19 局 ee16adec：12/5 的一本和 11/5 的
    // 二本从第 8 轮留到第 11 轮（同轮最强 71/28），最后带着它们进场。
    // 2.5 倍格子成本让"换掉它"在搜索里成为明确正收益，而不是五五开。
    let rawCost;
    if (this.expiredSlot(entity, ctx)) rawCost = this._slotCost(entity, ctx, board) * 2.5;
    else {
      // 用统一的引擎判定，并把轮次传进去：晚期只有复利牌才算引擎。
      // 这里原来自己维护了一份更宽的列表（含 isGrowth），于是 1 本的固定数值
      // 成长牌在末期仍然只收 25% 格子成本 —— 等于系统主动鼓励留着它。
      const engine = magneticPiece || this.isGrowthEngine(entity?.cardId, ctx.round);
      if (board.length < 5 && !engine) rawCost = 0;
      else if (engine) rawCost = this._slotCost(entity, ctx, board) * 0.25;
      else rawCost = this._slotCost(entity, ctx, board);
    }
    if (board.length === 7 && this.experiment.archetypeStrategy !== false) {
      const tactic = routeTactics.forBrain(this, ctx);
      if (tactic) {
        if (routeTactics.isProtectedCore(entity, tactic)
          || routeTactics.wouldBreakMinTribeFloor(entity, board, tactic, this)) {
          return Math.max(0, rawCost - 1.2);
        }
        if (tactic.cyclePolicy?.needsSwingSlot && routeTactics.hasActiveEngine(ctx, tactic)
          && !routeTactics.matchesCardId(entity, tactic.targetPolicy?.preferredCarriers)) {
          const statsOf = e => (Number(e?.tags?.ATK ?? e?.attack) || 0)
            + (Number(e?.tags?.HEALTH ?? e?.maxHealth ?? e?.health) || 0);
          let sumStats = 0;
          for (const u of board) sumStats += statsOf(u);
          const avgStats = board.length ? sumStats / board.length : 0;
          if (statsOf(entity) < Math.max(24, avgStats * 0.75)) {
            return rawCost + 0.85;
          }
        }
      }
    }
    return rawCost;
  }

  // 判断一个随从是不是"过期"：本数低、身材被场面甩开。
  expiredSlot(entity, ctx) {
    const round = Number.isFinite(ctx?.round) ? ctx.round : null;
    if (round == null || round < 7) return false;
    const board = Array.isArray(ctx.board) ? ctx.board : [];
    if (board.length < 6) return false;
    const statsOf = e => (Number(e?.tags?.ATK ?? e?.attack) || 0)
      + (Number(e?.tags?.HEALTH ?? e?.maxHealth ?? e?.health) || 0);
    const peak = board.reduce((m, e) => Math.max(m, statsOf(e)), 0);
    if (peak <= 0) return false;
    const tier = this.cardTier(entity);
    if (!Number.isFinite(tier) || tier < 0) return false;
    // 流派核心卡的保护：身材低不等于没用。
    // 旧判据只看身材和本数，一张 4 本 3/3 的 compounder 会被当成垃圾卖掉，
    // 而它可能正是这条链唯一的放大器。核心卡把门槛从"低于峰值 40%"抬到
    // "低于 25%"：真的被甩开两档以上才判过期，否则先留着。
    let chainTierOf = null;
    try {
      const commit = this.experiment.archetypeStrategy===false?null:this.routeCommitment;
      const spec = commit?.name ? growthSpec(commit.name) : null;
      if (spec) chainTierOf = this.chainTier(entity?.cardId, spec);
    } catch (_) { chainTierOf = null; }
    const isChainCore = chainTierOf === 'core' && tier >= 3;
    const tactic = this.experiment.archetypeStrategy !== false ? routeTactics.forBrain(this, ctx) : null;
    if (tactic && (routeTactics.isProtectedCore(entity, tactic)
      || routeTactics.wouldBreakMinTribeFloor(entity, board, tactic, this))) {
      return false;
    }
    const floor = isChainCore ? 0.25 : 0.4;
    if (!(statsOf(entity) < peak * floor)) return false;
    // 低本垃圾（1-3 本）过期 —— 但真复利牌除外。语义库里 3 本及以下带
    // scaling/multiplier/repeat/double/retain 的牌才是需要留的引擎
    // （沙丘土著、机械侏儒解译者、冲浪的希尔梵……）。
    // 注意不能把 globalBuff 算进来：浅鳍秘法师 4/4 就带 globalBuff，第 8 轮
    // 被豁免后一直赖在场上（2026-10-20 01:05 实测），一个 4/4 占着格子才是真亏。
    if (tier > 0 && tier <= 3) {
      const sem = cardSemantics(entity?.cardId) || {};
      const eff = sem.effects || [];
      const realEngine = ['scaling', 'multiplier', 'repeat', 'double', 'retain']
        .some(e => eff.includes(e));
      if (realEngine) return false;
      // 效果标签之外的第二个判据：**成长速率**。
      // 有些低本牌的 effects 里没有那五个标签，但实测每回合能长 10+ 属性
      // （复合触发、条件累积类），按标签判就会把它们当垃圾卖掉。
      // 阈值取 8/回合：池内 p50 是 5、p90 是 44，8 大概在"中上"位置 ——
      // 刚好高于"每回合 +1/+1"（约 2-4），低于真正的引擎。
      let perTurn = 0;
      try { perTurn = _reqGrowthRate().growthPerTurn({...sem,cardId:entity.cardId},
        {...ctx,cards:this.cards,liveEntity:entity}); } catch (_) { perTurn = 0; }
      if (perTurn >= 8) return false;
      return true;
    }
    // 高本但身材被甩开的白板同样过期——末期的垃圾不只来自低本。
    // 实测 2026-10-19 23:10 第 11 轮：场上 致命的孢子 11/7（5 本）、蓝色雏龙 3/9，
    // 因为"本数 > 3"永远不算过期，于是 10 金全刷在酒馆上，场面一动不动。
    // 引擎牌例外：2/2 的铜须看着小，但它是乘数，不能当垃圾卖掉。
    if (tier >= 4 && !this.isGrowthEngine(entity?.cardId, round)) return true;
    return false;
  }

  _slotCost(entity, ctx, board) {    if (board.length < 5) return 0;
    const round = Number.isFinite(ctx.round) ? ctx.round
      : Number.isFinite(ctx.turn) ? Math.ceil(ctx.turn / 2) : null;
    if (round == null || round < 7) return 0;
    let peak = 0;
    for (const e of board) {
      const a = e.attack ?? e.tags?.ATK ?? 0, h = e.health ?? e.tags?.HEALTH ?? 0;
      if (a + h > peak) peak = a + h;
    }
    if (peak <= 0) return 0;
    const mine = (entity.attack ?? entity.tags?.ATK ?? 0) + (entity.health ?? entity.tags?.HEALTH ?? 0);
    const floor = peak * 0.3;
    if (mine >= floor) return 0;
    // Kept below the body itself: the point is to make a clearly obsolete
    // minion the *preferred* replacement, not to make selling unconditional.
    return (floor - mine) * 0.22;
  }

  // Structured card meaning, parsed from card text. Before this existed the
  // engine only "knew" the ~50 cards hand-written into effects.js /
  // activated-effects.js / board-value.js: 214 distinct cards appeared in four
  // recent log shards and only 29 had a model (14%, 26% weighted by
  // appearance). Teredoss alone showed up 7435 times with no model at all.
  cardSemantics(cardId) {
    return cardSemantics(cardId);
  }

  boardKeepValue(entity, ctx, shared = null) {
    if (!entity) return -Infinity;
    const value = marginalValue(entity, ctx.board, shared?.context??this.evaluationContext(ctx), shared?.current).total;
    if (!Number.isFinite(value)) return value;
    let keep = value - this.slotOpportunityCost(entity, ctx);
    if (this.experiment.archetypeStrategy !== false) {
      const tactic = routeTactics.forBrain(this, ctx);
      if (tactic && routeTactics.wouldBreakMinTribeFloor(entity, ctx.board, tactic, this)) {
        keep += 8;
      }
    }
    return keep;
  }

  boardKeepRows(ctx, decisionValuation = null) {
    // One immutable evaluation scope, no memo across actions or changed state.
    // All removals use the same current board and the original marginal rule.
    const context=this.evaluationContext(ctx),current=evaluateBoardValue(ctx.board,context,decisionValuation?{
      onKnownEndTurn:endTurnState=>{decisionValuation.endTurnState=endTurnState;},
    }:undefined);
    const rows=ctx.board.map(entity=>({entity,keep:this.boardKeepValue(entity,ctx,{context,current})}));
    if(decisionValuation)Object.assign(decisionValuation,{rows,current});
    return rows;
  }

  purchaseValueScope(ctx, rows = null, decisionValuation = null) {
    const brain=this,assessments=new WeakMap();let baseline;
    return {
      get boardKeepRows(){return rows??=(brain.boardKeepRows(ctx,decisionValuation));},
      get boardPlanBaseline(){return baseline??=(brain.boardPlanValue(ctx.board,ctx));},
      assess(entity,cost,evaluate){
        let costs=assessments.get(entity);if(!costs){costs=new Map();assessments.set(entity,costs);}
        if(!costs.has(cost))costs.set(cost,evaluate());return costs.get(cost);
      },
    };
  }

  breaksProtectedPair(target, ctx) {
    // The same observed-state predicate gates search entry and final sale.
    // Keep the existing survival-health, low-tier and golden exceptions.
    const targetTier=this.cardTier(target);
    const pairExpendable=ctx.health<=12||(Number.isFinite(targetTier)&&targetTier<=ctx.tier-3);
    if(!target||pairExpendable)return false;
    const form=copyEligibility(target,this.cards),rows=[...(ctx.board||[]),...(ctx.hand||[])];
    // Legacy sale prechecks may supply only the copy-count accessor. It can
    // conservatively protect a pair, never fund a merge or reward valuation.
    if(!Array.isArray(ctx.board)||!Array.isArray(ctx.hand))
      return form.golden!==true&&typeof ctx.copies==='function'&&ctx.copies(baseCard(target.cardId))>=2;
    // Unknown form cannot fund a merge/reward, but uncertainty must not make
    // a possible invested pair safe to sell. Known golden bodies are excluded.
    const copies=potentialCopies(rows,target.cardId,this.cards).length;
    return form.golden!==true&&copies>=2;
  }

  evaluationContext(ctx = {}) {
    return { ...this.evidenceContext, ...ctx, brain: this, now: this.decisionNow ?? Date.now(),
      capabilities: { activate: true, 'choose-hand': true, 'verify-effect': true,
        'cast-friendly': true, buy: true, play: true, sell: true, discover: true,
        heroPower:true, 'friendly-reborn':true, 'tavern-lock':true,
        ...(this.evidenceContext.capabilities || {}) } };
  }

  poolObservationForState(state) {
    return require('../data/hdt-pool').observationForState(state);
  }

  context(snap, state) {
    this.keywordInferenceState=state;
    const me = state.humanPlayer();
    if (!me) return this.evaluationContext({board:[],hand:[],shop:[],trinkets:[],
      round:snap.round,gold:snap.me?.gold,health:null,tier:null,copies:()=>0,shopCopies:()=>0});
    const observedPool=this.poolObservationForState(state);
    const availableRaces = this.lobbyOverride?.gameId === state.gameId && this.lobbyOverride?.tribes?.length
      ? this.lobbyOverride.tribes
      : observedPool?.activeMinionTypes ?? (Array.isArray(snap.availableRaces) && snap.availableRaces.length ? snap.availableRaces
        : snap.game?.availableRaces ?? this.inferredRaces(state));
    const mine = [...state.entities.values()].filter(e =>
      e.tags.CONTROLLER === (me && me.playerId) && (e.tags.ZONE === 'PLAY' || e.tags.ZONE === 'HAND') && e.tags.CARDTYPE === 'MINION');
    const board = state.minionsOf(me.playerId, 'PLAY');
    const hand = [...state.entities.values()]
      .filter(e => e.tags.CONTROLLER === me.playerId && e.tags.ZONE === 'HAND')
      .sort((a, b) => num(a.tags.ZONE_POSITION) - num(b.tags.ZONE_POSITION));
    const shop = snap.shop.map(m => state.entities.get(m.entityId)).filter(Boolean);
    const rawRefresh=require('./refresh-quote').observedButton(state,me.playerId);
    const rawUpgrade=[...state.entities.values()].find(e=>/TechUp\d*_Button/.test(e.cardId||'')&&e.tags?.CONTROLLER===me.playerId&&e.tags.ZONE==='PLAY');
    const bloodGemEnchantments=new Map([...board,...hand,...shop].map(e=>[e.id,
      typeof state.enchantmentsOn==='function'?state.enchantmentsOn(e.id):null]));
    // Keep these observations on the actual planning rows too. A side map
    // alone would leave semantic search/commitment hashes blind to a change
    // in gem versus non-gem investment when the visible stats stay the same.
    const liveRows=new Map([...snap.me.board||[],...snap.me.hand||[],...snap.shop||[]].map(e=>[e.entityId??e.id,e.live]));
    const observedRows=rows=>rows.map(raw=>{const e=state.currentEntity?.(raw,{live:liveRows.get(raw.id)})??raw,
      inferred=_reqDataCurrentSpellcraft().keywordInferencesFor(state,e),stats=_reqStatLifetimeReceipt().forEntity(state,e);
      return require('./copied-timed-effects').view(state,{...require('./tribal-battlecry').observeKeywordSource(e,state,id=>this.card(id)),enchantments:structuredClone(bloodGemEnchantments.get(e.id)),
        ...(inferred.length?{ruleDerivedKeywordLifetimes:inferred}:{}),...(stats.length?{ruleDerivedStatLifetimes:stats}:{})},id=>this.card(id));});
    const observedContainers=rows=>(rows||[]).map(observation=>{
      const entity=state.entities.get(observation.entityId??observation.id);
      if(entity?.cardId!==observation.cardId)return structuredClone(observation);
      const current=state.currentEntity?.(entity)??entity;
      return require('../data/current-script-slots').withMemory({...structuredClone(current),...structuredClone(observation),tags:structuredClone(current.tags)},observation.memoryScriptSlots);
    });
    const alive = new Set((snap.opponents || []).filter(o => !o.dead).map(o => o.playerId));
    const observedThreats = [...(state.opponentBoards || new Map())]
      .filter(([pid, record]) => alive.has(pid) && Array.isArray(record.board)
        && Number.isFinite(record.turn) && state.turn >= record.turn
        && state.turn - record.turn <= 6)
      .map(([pid, record]) => {
        const maxStat = record.board.reduce((best, unit) => Math.max(best,
          num(unit.attack), num(unit.health)), 0);
        // A 200+ body can already dominate a midgame board. Keep its shield
        // information when assessing a poisonous or venomous counter.
        const giants = record.board.filter(unit => Math.max(num(unit.attack), num(unit.health)) >= 200);
        const observedHealth=record.board.map(unit=>unit.maxHealth??unit.health);
        const maxHealth=observedHealth.every(value=>Number.isFinite(value)&&value>0)?Math.max(0,...observedHealth):null;
        return { playerId: pid, seenTurn: record.turn,
          ageRounds: Math.ceil((state.turn - record.turn) / 2),maxHealth,
          isNext: pid === state.nextOpponentId, maxStat,
          giantCount: giants.length,
          shieldedGiantCount: giants.filter(unit => unit.divineShield).length };
      }).filter(threat => threat.maxStat >= 200)
      .sort((a, b) => Number(b.isNext) - Number(a.isNext)
        || b.maxStat - a.maxStat || a.ageRounds - b.ageRounds);
    const openingSpells=require('./season15/opening-spell-returns').observe(state,snap.me.hand);
    const season15Pricing=require('./season15/future-fighter-price').pricingSources(state,board,me);
    return this.evaluationContext({
       gameId:state.gameId??null,turn:state.turn??snap.turn??null,phase:state.phase??null,observedPool,
       clientBuild:state.parser?.clientBuild??snap.game?.clientBuild??null,
       mode:/BATTLEGROUNDS/.test(state.parser?.gameType||'')?(/DUO/.test(state.parser.gameType)?'duos':'solo'):null,
       round: snap.round,
       playerId: me?.playerId ?? null,
       botPlayerId: state.botPlayer?.()?.playerId ?? null,
       heroCardId: baseHero(snap.me?.hero?.cardId) || null,
       heroPowerStrategies: (snap.me?.heroPowers || []).map(power =>
         heroPowerStrategy(snap.me?.hero?.cardId,power.cardId,this.cards)),
       gold: snap.me.gold,
       observedRecruitBaseGold:snap.timewarpMarket?.active||snap.me.recruitGoldRestoring ? null : (snap.me.resourceState
        ?snap.me.resourceState.current.resources.RESOURCES
        :state.entities.get(me.entityId)?.tags.RESOURCES??null),
       recruitRemainingMs: snap.recruitRemainingMs,
       recruitTimeAssumed: snap.recruitTimeAssumed===true,
       unavailableRecruitPlays: snap.unavailableRecruitPlays,
       tier: snap.me.hero ? snap.me.hero.tier : 1,
       // Remaining gold expires. A known current button is useful information,
       // never a reservation based on a printed or historical upgrade table.
       techGap:0,
       upgradeEntity:rawUpgrade?structuredClone(state.currentEntity?.(rawUpgrade)??rawUpgrade):null,
       techReady:[...state.entities.values()].some(e=>/TechUp\d*_Button/.test(e.cardId||'')
         &&e.tags?.CONTROLLER===me.playerId&&Number.isFinite(e.tags?.COST)
         &&e.tags.COST>=0&&Number.isFinite(snap.me.gold)&&snap.me.gold>=e.tags.COST),
       game:snap.game,boardMax:snap.capacityRules?.boardMax??BOARD_MAX,
       rulesVersion:snap.capacityRules?.rulesVersion??snap.rulesVersion??null,
      health: snap.me.hero ? snap.me.hero.health + snap.me.hero.armor : 40,
      rawHealth: Number.isFinite(snap.me.hero?.health) ? snap.me.hero.health : null,
      heroMaxHealth: Number.isFinite(snap.me.hero?.maxHealth) ? snap.me.hero.maxHealth : null,
      armor: Number.isFinite(snap.me.hero?.armor) ? snap.me.hero.armor : null,
      board:observedRows(board),scheduledStartGrowth:require('./scheduled-start-growth').current(this,state,id=>this.card(id),snap.me.scheduledStartSecrets),
      openingSpellReturns:openingSpells.sources,heldOpeningSpellReturns:openingSpells.heldArrivals,
      confirmedCthunGrowth:_reqCthunGrowth().current(this,state,id=>this.card(id)),
      deity: require('./deity-state').observedDeity(state),
      combatSecrets:structuredClone(snap.me.combatSecrets||[]),combatSecretsUnknown:structuredClone(snap.me.combatSecretsUnknown||[]),
      auras:snap.me.auras||[],
      ballerSaleCounter:require('./baller-sale-effect').observedBallerCounter(state),
      playDeathObligations:require('./tomb-turning').observe(state,id=>this.card(id)),
      wanderingSpellGroups:require('./wandering-spell-link').observe(state,id=>this.card(id)),
      lastTavernSpell:require('./nobundo-spell-copy').lastSpellFromState(state,this.lastConfirmedTavernSpell),
      fruitReceipt:this.fruitReceipt && this.fruitReceipt.gameId===state.gameId && this.fruitReceipt.turn===state.turn ? this.fruitReceipt : null,
      // Read the aggregate gem enchantment, not total buffed minion stats.
      bloodGemEnchantments,
      bloodGemStats:require('./gem-transfer-model').observedBloodGemStats(state,this.cards),
      undeadPlayerBonus:require('./undead-player-bonus').observe(state,id=>this.card(id)),
      scheduledGold:require('./scheduled-trinket-income').observe(state),
      goldCap:require('./economy-investment').observedGoldCap(state),
      shopRaceBuffs:require('./shop-race-buff-ledger').observe(state),
      tavernSpellDiscounts:require('./hero-damage-discount').observe(state),
      freePurchaseAura:require('./free-purchase-aura').observe(state,{buyCost:(s,b)=>this.buyCost(s,b),cardFor:id=>this.card(id)}),
      nextPurchaseGolden:require('./next-purchase-golden').observe(state,this.cards),
      demonBaitInventory:require('./demon-bait-growth').observe(state,{allowChoicePhase:true}),
      typeModifiers:require('../data/current-effective-races').fromState(state),
      freeRefreshCount:_reqHealthCost().observedFreeRefreshCount(state,rawRefresh?.id),
      refreshEntity:rawRefresh?(state.currentEntity?.(rawRefresh)??rawRefresh):null,
      refreshPriceInventory:_reqHealthCost().observedRefreshPriceInventory(state,snap),
      purchaseResources:{..._reqHealthPurchase().observe(state,snap),...(season15Pricing?{season15Pricing}:{})},
      ...(snap.me.globalInfo&&typeof snap.me.globalInfo==='object'?{globalInfo:structuredClone(snap.me.globalInfo),globalInfoKnown:snap.me.globalInfoKnown===true,
        globalInfoKnownFields:_reqGlobalInfoState().fields(snap.me)}:{}),
      handMax:snap.capacityRules?.handMax??snap.me.handMax??HAND_MAX,
      hand:observedRows(hand),
       shop:observedRows(shop),
       shopSeen: state.shopSeen ? [...state.shopSeen] : [],
       opponentThreat: observedThreats[0] || null,
      protectedHandSpawns:require('./trinket-hand-arrival').pendingProtected(state,this.cards),
       slabPurchaseMarks:require('./season15/slab-purchase').active(state),
      trinkets:observedContainers(snap.me.trinkets),heroPowers:observedContainers(snap.me.heroPowers),
      questEntities:observedContainers(snap.me.questEntities),questRewardEntities:observedContainers(snap.me.questRewardEntities),
      turnBattlecryPrizes:require('./season15/brann-prize').observe(state),
      buyCost: this.buyCost(state),
      copies: base => eligibleCopies(mine, base, this.cards).length,
      shopCopies: base => eligibleCopies(shop, base, this.cards).length,
      availableRaces,
    });
  }

  /**
   * 选英雄：统计里保守估计名次最好的
   * @param choices [{ cardId }]
   */
  pickHero(choices, seed = '', context = {}) {
    const evidence=this.evaluationContext(context);
    const confirmed=evidence.patchEvidence;
    const patchDate=confirmed?.verified===true && confirmed.source && confirmed.patch===evidence.patch
      ? require('../data/patch-history.json').changes.filter(r=>r.patch===evidence.patch
        && r.assertion_status==='official_source_fact'
        && !['announced_future','pre_release_specification_superseded'].includes(r.temporal_status))
        .map(r=>r.date).sort().at(-1) : null;
    const mode=evidence.mode==='battlegrounds'?'solo':evidence.mode==='duos'?'duos':null;
    const patchContext=patchDate && mode ? {date:patchDate,mode} : undefined;
    if (this.upstream?.heroesTop || this.upstream?.heroesTopWeek) {
      const ranked = rankHeroes(choices, { ...this.upstream, cards: this.cards, seed, patchContext,boxReferenceContext:evidence,
        hasPolicy: id => require('./hero-pick').productionPowerPolicy(id,this.cards) });
      return { index: ranked[0].index, reason: ranked[0].reasons.join('；'),
        candidates: ranked.map(c => ({ ...c, score: -c.expected, hasStats: c.samples.patch + c.samples.week > 0 })) };
    }
    const ranked = rankSelections({kind:'hero', choices, stats:this.stats,
      context:this.evaluationContext({...context,seed})}).map(row=>{
       const boxPrior=_reqLocalBoxKnowledge().statisticPrior('hero',choices[row.index]?.cardId,evidence);
       return {...row,boxPrior,total:row.total-boxPrior.adjustment,reasons:[...row.reasons,
        ...(boxPrior.status==='historical-prior'?[`离线历史参考 ${boxPrior.band}/${boxPrior.window}，${boxPrior.sampleSize}样本（补丁未核实）`]:[])]};
      }).sort((a,b)=>(!b.eligible?0:b.affordable===null?1:2)-(!a.eligible?0:a.affordable===null?1:2)
        ||b.total-a.total||a.rank-b.rank).map((row,i)=>({...row,rank:i+1}));
    if (ranked.length) return {index:ranked[0].index,
      reason:ranked[0].reasons.join('；'), candidates:ranked.map(c=>({...c,score:c.total,hasStats:c.statistics.weight>0,
        ...(patchContext ? {patchKnowledge:require('../data/hero-patch-knowledge').heroPatchKnowledge(
          choices[c.index]?.name || this.cards?.getCard?.(choices[c.index]?.cardId,false)?.name,patchContext)} : {})}))};
    return {index:0,reason:'候选尚未完整',candidates:[]};
  }

  emergencyReplacementAllowed(candidate, current, ctx) {
    if (!candidate || !current || ctx.health > 10 || ctx.round < 6) return true;
    const candidateStats = num(candidate.tags && candidate.tags.ATK) + num(candidate.tags && candidate.tags.HEALTH);
    const currentStats = num(current.tags && current.tags.ATK) + num(current.tags && current.tags.HEALTH);
    const scoreGain = this.boardPlanValue(ctx.board.map(e=>e.id===current.id?candidate:e),ctx)
      - this.boardPlanValue(ctx.board,ctx);
    // Near elimination, do not trade away a materially stronger body for a
    // small rating gain. Allow a clearly exceptional engine upgrade through.
    const allowed = candidateStats >= currentStats || scoreGain >= 1.0;
    if (!allowed && this.lastDecisionAudit) {
      this.lastDecisionAudit.emergencyReplacementBlocked = {
        candidate: candidate.cardId,
        current: current.cardId,
        candidateStats,
        currentStats,
        scoreGain: Number(scoreGain.toFixed(2)),
      };
    }
    return allowed;
  }

  // The SAME willingness rule governs buying now and freezing for next turn.
  // Spells add effects to the board; they do not replace its weakest minion.
  // Soft route commitment, recomputed once per turn. Without this the engine
  // only ever scored routes by the cores it already had, so no action could be
  // attributed to a route (571/571 recorded actions had routeId null) and the
  // 37 playable routes never influenced a purchase.
  commitmentFor(ctx) {
    if(this.experiment?.coreV5===true)return this.routeCommitment??null;
    if(this.experiment.archetypeStrategy===false){this.routeCommitment=null;return null;}
    // ctx.turn is frequently undefined in the evaluation context, so the old
    // key collapsed to "gameId:undefined" and cached the round-1 answer (which
    // is always null, because committing needs round >= 2) for the rest of the
    // game. Every action then recorded routeId null and no archetype could
    // steer a purchase. Key on round as well, and fall back to turn.
    const phaseKey = ctx.round ?? ctx.turn ?? '';
    const key = JSON.stringify([ctx.gameId||'',phaseKey,ctx.tier,ctx.availableRaces,ctx.observedPool?.id,
      ...['board','hand','shop'].map(k=>(ctx[k]||[]).map(e=>[e.id??e.entityId,e.cardId,
        e.tags?.SILENCED,e.tags?.DORMANT,e.silenced,e.dormant]))]);
    if (this.routeCommitment && this.routeCommitment.key === key) return this.routeCommitment;
    const previous = this.routeCommitment?.gameId===ctx.gameId?this.routeCommitment:null;
    const root = this._commitmentRoot || this;
    const memoScope = `${ctx.gameId||''}:${phaseKey}`;
    const memoKey = `${key}|${previous?.routeId||''}|${previous?.committedAtRound??''}|${previous?.lastProgressRound??''}|${previous?.bestOwnedCoreCount??''}|${previous?.score??''}`;
    if (root._commitmentMemoScope !== memoScope || !root._commitmentMemo || root._commitmentMemo.size >= 64) {
      root._commitmentMemo = new Map();
      root._commitmentMemoScope = memoScope;
    }
    if (root._commitmentMemo.has(memoKey)) {
      this.routeCommitment = root._commitmentMemo.get(memoKey);
      return this.routeCommitment;
    }
    let pick = null;
    try {
      const knowledge = _reqLocalBoxKnowledge();
      // Commit to the tutorial's actual engine and its existing growth chain.
      // Independent combinations still compete in the main turn planner.
      const routes = knowledge.activeGuideRoutes();
      const hasActiveModifiers = Boolean(
        ctx?.trinkets?.length || ctx?.heroPowers?.length
        || ctx?.questRewardEntities?.length || ctx?.anomalies?.length
      );
      pick = _reqRouteCommitment().chooseRouteCommitment({
        clientBuild: ctx.game?.clientBuild ?? ctx.clientBuild, routes,
        availableRaces: ctx.availableRaces,
        observedPool: ctx.observedPool,
        board: ctx.board || [],
        hand: ctx.hand || [],
        shop: ctx.shop || [],
        round: Number.isFinite(ctx.round) ? ctx.round : Math.ceil((ctx.turn || 1) / 2),
        tier: ctx.tier,
        priorOf: name => knowledge.statisticPrior('route', name, ctx),
        racePriorOf: group => knowledge.statisticPrior('race', group, ctx),
        modifierSynergyOf: hasActiveModifiers
          ? (routeId => unifiedRecruitEngine.computeRouteModifierSynergy(routeId, ctx))
          : null,
      });
    } catch (_) { pick = null; }
    // Stickiness: a route you keep re-picking every turn is not a plan. Keep the
    // current one unless the challenger is clearly better, so the warband can
    // actually be built around it.
    const roundNow = Number.isFinite(ctx.round) ? ctx.round : Math.ceil((ctx.turn || 1) / 2);
    if (previous?.routeId && pick && pick.routeId !== previous.routeId) {
      // Mid-game route switch. Owning a core earns a route stickiness, which is
      // right while the shop keeps feeding it -- and wrong once it stops: the
      // bonus then keeps buying into a build we can never assemble. If we have
      // held this route for several rounds and still own almost none of its
      // cores, the lobby never offered it. Release the stickiness so a route
      // that fits what we can actually buy takes over.
      const ownedIds = new Set([...(ctx.board || []), ...(ctx.hand || [])]
        .map(e => (e && e.cardId) || e).filter(Boolean));
      const prevOwn = (previous.coreIds || []).filter(id => ownedIds.has(id)).length;
      const advanced=_reqRouteCommitment().advanceRouteCommitment(previous,previous,
        {round:roundNow,gameId:ctx.gameId,owned:[...ctx.board||[],...ctx.hand||[]]});
      const heldFor = roundNow-advanced.committedAtRound;
      const stalled = advanced.stalled;
      // 场面证据逃逸：承诺的流派和你真正在攒的种族不一致时，必须允许换。
      // 实测 2026-10-19 23:35：承诺是「法术机」，场上却是 獠牙露营者/惊异长牙猪
      // 一路野猪人，所有链路加权全打在机械/法术上，野猪人一张也拿不到分，
      // 粘性（1.2 分门槛）又把换流派锁死 → 整局困在错的方向。
      let boardMismatch = false;
      try {
        const counts = new Map();
        for (const e of (ctx.board || [])) {
          for (const r of this.races(e.cardId) || []) {
            if (r === 'ALL') continue;
            counts.set(r, (counts.get(r) || 0) + 1);
          }
        }
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
        const prevSpec = growthSpec(previous.name);
        const prevRaces = (prevSpec && prevSpec.races) || [];
        boardMismatch = !!(top && top[1] >= 3 && prevRaces.length && !prevRaces.includes(top[0]));
      } catch (_) { boardMismatch = false; }
      // 中后期换流派要付很高代价：流派的价值全在"整条链拼齐"，每两周换一次
      // 等于三套拼到一半。实测 2026-10-19 批次：同一局里元素法诺→进击龙→
      // 电表扩音来回换，任何一套都没成型。轮 6 起要求挑战者高 1.2 分才换。
      const margin = (stalled || boardMismatch) ? 0 : (roundNow >= 6 ? 0.6 : 0.25);
      const currentPreviousScore=pick.currentScores?.find(r=>r.routeId===previous.routeId)?.score??previous.score??0;
      const previousStillAvailable=!ctx.observedPool||pick.currentScores?.some(r=>r.routeId===previous.routeId);
      if (previousStillAvailable && pick.score - currentPreviousScore < margin) {
        this.routeCommitment = { ...advanced, key,score:currentPreviousScore };
        root._commitmentMemo.set(memoKey, this.routeCommitment);
        return this.routeCommitment;
      }
      if (stalled) {
        // Brain has no trace channel of its own; only cloned branches install a
        // no-op (see the branch.trace assignments). Calling it unguarded threw
        // "this.trace is not a function" on every held-route switch and cost the
        // whole tick (78 occurrences in the 2026-10-22 live run).
        this.trace?.('routeCommitment.switch', { boardMismatch, stalled, from: previous.name, to: pick.name,
          heldFor, prevOwn, reason: 'held route stalled, switching to what the lobby offers' });
      }
    }
    this.routeCommitment = pick ? {..._reqRouteCommitment().advanceRouteCommitment(previous,pick,
      {round:roundNow,gameId:ctx.gameId,owned:[...ctx.board||[],...ctx.hand||[]]}),key}
      : { key, routeId: null, round: roundNow };
    root._commitmentMemo.set(memoKey, this.routeCommitment);
    try {
      const now = Date.now();
      if (this._commitTrace && (!this._lastCommitTrace || now - this._lastCommitTrace > 3000)) {
        this._lastCommitTrace = now;
        this._commitTrace({ routeId: this.routeCommitment.routeId,
          name: this.routeCommitment.name || null,
          round: Number.isFinite(ctx.round) ? ctx.round : Math.ceil((ctx.turn || 1) / 2),
          tier: ctx.tier ?? null, races: (ctx.availableRaces || []).length,
          score: this.routeCommitment.score ?? null });
      }
    } catch (_) { /* tracing must never break a decision */ }
    return this.routeCommitment;
  }

  // Tutorial picks explain a possible route. They have no current-state
  // payoff and cannot overwrite the mechanism/cost comparison above.
  applyBoxTrinketPrior(rows, choices, ctx) {
    if(this.experiment.archetypeStrategy===false)return rows;
    if (!Array.isArray(rows) || !rows.length) return rows;
    let commit = this.routeCommitment;
    if (!commit || !commit.routeId) {
      try { commit = this.commitmentFor(ctx); } catch (_) { commit = null; }
    }
    const picked = (commit && Array.isArray(commit.trinkets)) ? commit.trinkets : [];
    if (!picked.length) return rows;
    for (const row of rows) {
      const idx = picked.findIndex(t => t.cardId && t.cardId === row.cardId);
      if (idx >= 0) {
        row.boxPrior = { rank: idx + 1, name: picked[idx].name, cost: picked[idx].cost, route: commit.name,
          policy: 'reference-only', adjustment: 0 };
        row.reasons.push(`教程饰品参考：${commit.name} 第${idx + 1}选；按本局费用和实际收益比较`);
      }
    }
    return rows;
  }

  // Current alternate-resource flags and bound buyer/spell COST establish
  // health prices. Isolated assessments include that cost exactly once.
  purchaseAssessment(entity, ctx, cost, shared = null) {
    const evaluate=()=>{
    const base = this._purchaseAssessment(entity, ctx, cost, shared);
    if(base?.purchaseScope==='current-owned-board-only')
      return _reqHealthCost().applyPurchaseHealthCost(base,entity,ctx,id=>this.card(id));
    // completed 阶段（环都拿全了）的强化溢价。放在包装层而不是 _purchaseAssessment
    // 内部，是因为那里有六七个 return 分支，逐个加会漏。
    let out = base;
    try {
      const cb = this.completedBoost(entity, ctx);
      if (cb.bonus > 0 && out && typeof out === 'object') {
        out = { ...out, value: (Number(out.value) || 0) + cb.bonus,
          reason: `${out.reason || ''}${out.reason ? '；' : ''}已拿全，强化：${cb.why}` };
      }
    } catch (_) { /* 保持原评估 */ }
    return _reqHealthCost().applyPurchaseHealthCost(out,entity,ctx,id=>this.card(id));
    };
    return shared?.assess?shared.assess(entity,cost,evaluate):evaluate();
  }

  // ── completed 阶段：环都齐了，钱该花在「强化」上 ──
  // 用户 2026-10-20 02:13："拿全之后复利式成长"。这个阶段没有缺环可找，
  // 还能继续提升的只有四件事，按收益大小排：
  //   1. 三连（金色 = 效果翻倍 + 发现高本牌）—— 最大的单次提升，+2.0
  //   2. buff 法术（直接给场上加属性）—— 越到后期场上身材基数越大越值，+0.6
  //   3. 关键词（圣盾/嘲讽/复生 = 交换优势）—— +0.4
  //   4. 用更强的同角色卡替掉更弱的那张 —— 由 sameRoleQuality + growthGain 处理
  // 只加 value 不动 worth：身材明显不够的牌不会因为这个溢价突然变得值得买。
  completedBoost(entity, ctx) {
    const round = Number.isFinite(ctx?.round) ? ctx.round : 0;
    if (round < 6) return { bonus: 0, why: '' };
    const st = this.stageCached(ctx);
    if (!st || st.stage !== 'completed') return { bonus: 0, why: '' };
    let bonus = 0;
    const why = [];
    // 1. 三连
    try {
      if (copyAcquisition(entity, ctx, this.cards)?.completes) {
        bonus += 2.0; why.push('三连');
      }
    } catch (_) { /* 无复制信息 */ }
    // 2. buff / 强化类法术：用 statPerProc × 目标数直接算，不再依赖硬编码表。
    // tavernSpellValueBonus 只有一张 TAVERN_SPELL_VALUE_PROFILES 白名单，
    // 池内 214 张酒馆法术里只有个位数在表里 —— 用它等于"几乎从不加分"。
    // statPerProc/statTargets 是 Step 36 建的全量数值模型（99 张 buff 法术有值）。
    try {
      const type = entity?.tags?.CARDTYPE;
      const isSpell = type === 'BATTLEGROUND_SPELL' || type === 'SPELL';
      if (isSpell) {
        const sem = cardSemantics(entity.cardId) || {};
        const per = Number(sem.statPerProc) || 0;
        const target = sem.statTargets;
        const own = this.races(entity.cardId) || [];
        const board = Array.isArray(ctx?.board) ? ctx.board : [];
        let n = 0;
        if (target === 'single') n = 1;
        else if (target === 'pair' || target === 'adjacent') n = 2;
        else if (target === 'others') n = Math.max(1, board.length - 1);
        else if (target === 'tavern') n = Math.max(1, board.length);
        else if (target === 'tribe') {
          n = board.filter(e => (this.races(e.cardId) || []).some(r => own.includes(r))).length;
        }
        // 只要"能给场上的东西加身材"的，self 类（自己长）不算强化
        if (per > 0 && n > 0) {
          bonus += Math.min(1.6, per * n * 0.04);
          why.push(`强化场上 +${per * n}`);
        }
      }
    } catch (_) { /* 无语义数据 */ }
    // 3. 关键词授予（给场上补圣盾/嘲讽/复生）
    try {
      const eff = cardSemantics(entity?.cardId)?.effects || [];
      if (eff.includes('keywordGrant')) { bonus += 0.4; why.push('补关键词'); }
    } catch (_) { /* 无语义 */ }
    return { bonus, why: why.join('+') };
  }

  _purchaseAssessment(entity, ctx, cost, shared = null) {
    if (entity.tags.CARDTYPE === 'BATTLEGROUND_SPELL' || entity.tags.CARDTYPE === 'SPELL') {
      const keepValue = shared && (target => shared.boardKeepRows.find(row => row.entity === target)?.keep);
      const base = assessSpellPurchase(entity, ctx, this, cost, { keepValue });
      if(base?.purchaseScope==='current-owned-board-only')return base;
      // 越晚打出越值钱的牌（附魔链索 / 发现等级X / 获取等级X）：
      // 现在打出去只能拿到当前本数的东西，留到 5-6 本再打回报高得多。
      // 早期打折买进来本身就是赚的，所以给一笔"期权溢价"。
      try {
        const dv = require('./economy-investment');
        const kind = dv.deferredKind(entity.cardId, this.card(entity.cardId));
        const bonus = dv.deferredPurchaseBonus({ kind, tier: ctx.tier, round: ctx.round });
        if (bonus > 0 && base) {
          return { ...base, worth: true, value: (Number(base.value) || 0) + bonus,
            reason: `${base.reason || ''}${base.reason ? '；' : ''}留到高本再打（+${bonus.toFixed(2)}）` };
        }
      } catch (_) { /* 保持原判断 */ }
      // Buff spells are the cheapest way to grow an owned core; the plain spell
      // model judges them on the current board value and passes on them.
      try {
        const commit = this.commitmentFor(ctx);
        const coreOnBoard = commit?.routeId && (commit.coreIds || []).some(id =>
          (ctx.board || []).some(e => e.cardId === id));
        const text = this.card(entity.cardId)?.text || '';
        if (coreOnBoard && base && !base.worth && /获得\s*\+|永久获得|属性值/.test(text)) {
          return { ...base, worth: true, value: (base.value || 0) + 0.3,
            reason: `养核心：${commit.name} 的成长法术` };
        }
      } catch (_) { /* fall through to the plain spell model */ }
      return base;
    }
    if (entity.tags.CARDTYPE === 'MINION'
      && !minionChoiceSupported(entity.cardId, entity.tags, this.card(entity.cardId))) {
      return { worth: false, value: 0, reason: '抉择界面尚无可靠视觉定位，暂不购买' };
    }
    const effect = EFFECT_PROFILES[entity.cardId];
    // An unverified Activate is independent of buying and playing the minion.
    // Keep the Activate disabled, but assess the ordinary board body against
    // the actual replacement it would make. Historical idle traces refused
    // BG36_099 even when its own minion play required no effect target.
    if (effect?.executionReady === false
      && !(entity.tags.CARDTYPE === 'MINION' && effect.activationOnly)) {
      return { worth: false, value: 0, reason: '定向效果执行尚未验证，暂不购买' };
    }
    if (!this.isMinionCard(entity)) return { worth: false, value: 0, reason: '不是可评估的商店牌' };
    const friendlyCopy=effect?.effect?.kind==='copy-friendly-current';
    // 尚未使用完整友方复制模型的复制类仍保留原有购买边界。
    // 复制类：按卡面文本统一识别（无面操纵者「成为它的复制」、无面酒客
    // 「变形成为它的原始版/金色复制」……），不按卡号。目标池同时包含
    // 场上和商店——无面酒客复制的就是酒馆里的随从。
    // 门槛与操纵者一致：目标总属性必须比自己的身材至少高 6。
    if(!friendlyCopy){
      const copyText = String(this.card(entity.cardId)?.text || '').replace(/<[^>]*>/g, '');
      if (/变形成为.{0,12}复制|成为它的(金色)?复制/.test(copyText)) {
        const statOf = e => (Number(e?.tags?.ATK ?? e?.attack) || 0)
          + (Number(e?.tags?.HEALTH ?? e?.maxHealth ?? e?.health) || 0);
        const printed = this.card(entity.cardId) || {};
        const own = (Number(printed.attack) || 0) + (Number(printed.health) || 0);
        const pool = [...(ctx.board || []), ...(ctx.shop || [])]
          .filter(e => e && e.id !== entity.id && e.tags?.CARDTYPE === 'MINION');
        const bestTarget = pool.reduce((m, e) => Math.max(m, statOf(e)), 0);
        if (!(bestTarget >= own + 6)) {
          return { worth: false, value: 0,
            reason: `复制类：没有值得复制的目标（最强 ${bestTarget}，本牌 ${own}+6）` };
        }
      }
    }
    const before = shared?.boardPlanBaseline??this.boardPlanValue(ctx.board, ctx);
    // A sort comparator reevaluated both complete marginal boards on every
    // comparison, then growth pricing sorted the same board a second time.
    // Only a full board needs a replacement, with one value per current row.
    const weakest = ctx.board.length>=BOARD_MAX?(shared?.boardKeepRows??this.boardKeepRows(ctx))
      .slice().sort((a,b)=>a.keep-b.keep)[0]?.entity:null;
    const observedOffer=ctx.shop?.some(e=>e.id===entity.id&&e.cardId===entity.cardId);
    const slot=weakest?ctx.board.findIndex(e=>e.id===weakest.id):ctx.board.length;
    // This preview values the bought body in one zone. Keeping Bob's copy in
    // the shop would let end-turn consumers still eat the very same entity.
    const deployed=observedOffer?{...entity,tags:{...entity.tags,CONTROLLER:ctx.playerId,ZONE:'PLAY',ZONE_POSITION:slot+1}}:entity;
    let replaced=weakest?ctx.board.map(e=>e.id===weakest.id?deployed:e):[...ctx.board,deployed];
    const preview={...ctx,hand:ctx.hand.filter(e=>e.id!==entity.id)};
    if(observedOffer)Object.assign(preview,{board:replaced,boardSize:replaced.length,shop:ctx.shop.filter(e=>e.id!==entity.id)});
    if(friendlyCopy){
      // Purchase is a forecast of the same supported friendly-copy play.
      // The replacement has already left: neither it nor Bob is a target.
      const retained=replaced.filter(e=>e.id!==entity.id&&e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'),
        held={...entity,projectionOnly:true,tags:{...entity.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}},
        sel=chooseTarget({cardId:entity.cardId,sourceEntity:held,targets:retained.map(e=>e.id),
          ctx:{...preview,board:retained,boardSize:retained.length},brain:this});
      if(!sel.supported)return {worth:false,value:0,reason:`复制类：${sel.reason}`};
      const draft={...preview,board:replaced};
      if(!require('./minion-copy').applyFriendlyCopy(draft,held,sel.target,this.cards))
        return {worth:false,value:0,reason:'复制类：当前友方复制投影尚未完成'};
      replaced=draft.board;Object.assign(preview,draft,{boardSize:replaced.length});
    }
    const acquiredBody=friendlyCopy?replaced.find(e=>e.id===entity.id):entity;
    const acquiredSemantics=cardSemantics(acquiredBody.cardId),acquiredDefinition=this.card(acquiredBody.cardId),
      copiedEntryEffect=friendlyCopy&&['BATTLECRY','CHOOSE_ONE'].some(k=>
        acquiredBody.tags[k]===1||acquiredDefinition?.mechanics?.includes(k)),
      acquiredActivity=require('../data/current-activity'),
      passiveForm=!friendlyCopy||acquiredActivity.read(acquiredBody,'SILENCED').value===false
        &&acquiredActivity.read(acquiredBody,'DORMANT').value===false;
    const handMurlocGrowth=handCombatBehavior(acquiredBody.cardId)?.kind==='grow-in-hand-for-murloc-payoff';
    const routeInputReady=!handMurlocGrowth||(!friendlyCopy
      &&shouldPreserveInHand(acquiredBody.cardId,ctx.board,id=>this.card(id))
      &&ctx.opportunities?.playSources?.playMurloc?.some(source=>ctx.hand.some(card=>card.id===source.entityId&&card.cardId===source.cardId)));
    let value=this.boardPlanValue(replaced,preview)-before;
    if(copyAcquisition(entity,ctx,this.cards).completes)return {worth:true,value,
      reason:ctx.heroCardId==='BG34_HERO_002'?'两张合金色；打出后的酒馆币需新状态确认':'补齐已有三连；合成与奖励需新状态确认'};
    // 这张牌能和现有盘面接成几条新的成长线（跨流派也算）。这是"花样组合"的定价：
    // 一张 1/1 的产宝石牌接上"使用鲜血宝石"的载体，比一只 5/5 白板更值钱。
    let comboGain = 0, comboText = '';
    try {
      const gc = require('./growth-combo');
      const poolContext=friendlyCopy?preview:ctx,
        pool = [...(poolContext.board || []), ...(poolContext.hand || [])].filter(e => e && e.id !== entity.id);
      // Keep the copied form's remaining IR triggers without replaying entry.
      const mc = passiveForm&&routeInputReady?gc.marginal(pool, acquiredBody, id => cardSemantics(id),
        friendlyCopy&&copiedEntryEffect?{spentEntryEntity:acquiredBody}:undefined):{gain:0};
      if (mc.gain > 0) { comboGain = mc.gain; comboText = gc.describe({ lines: mc.added }); }
    } catch (_) { /* 组合层失败不影响基础估值 */ }
    if (comboGain > 0) value += comboGain;

    // 成长速度：这张牌**每回合**能给盘面带来多少属性（对比它要替换掉的那张）。
    // 之前 value 里只有"现在的身材差 + 组合线"，没有"它以后会长多快"，
    // 于是 +1/+1 的 T1 和 +20/+20 的 T7 在采购排序里几乎同分 ——
    // 所有"该买哪张成长牌"的规则都缺这个数。
    // 量纲转换：evaluateBoard 的分是 (a+h+2√ah)/16，一只 10/10 ≈ 2.5 分。
    // growthScore 是"每回合属性点 × 折现"，直接加会爆（石器时代顽石 88）。
    // 用 sqrt 压缩 + 封顶 3.0：好成长牌 ≈ 1-3 分，相当于 0.4-1.2 只 T3 身材。
    let growthGain = 0, growthText = '',conditionedGrowth=null;
    try {
      const gr = _reqGrowthRate();
      // An acquired activation cannot spend the gold used to buy its source.
      const growthCtx={...(friendlyCopy?preview:ctx),cards:this.cards,purchaseSourceCost:cost};
      for(const key of ['gold','growthGoldBudget'])if(Number.isFinite(growthCtx[key])&&Number.isFinite(cost))
        growthCtx[key]=Math.max(0,growthCtx[key]-cost);
      const incomingCard={...acquiredSemantics,cardId:acquiredBody.cardId},incomingCtx={...growthCtx,liveEntity:acquiredBody};
      conditionedGrowth=gr.assessConditionedGrowth(incomingCard,incomingCtx);
      const incoming = gr.growthScore(incomingCard,incomingCtx);
      // 满场时要比"换掉的那张"多长多少；补空位时直接算增量
      let outgoing = 0;
      if ((ctx.board || []).length >= BOARD_MAX) {
        if (weakest) outgoing = gr.growthScore({...cardSemantics(weakest.cardId),cardId:weakest.cardId},
          {...(friendlyCopy?{...ctx,cards:this.cards,purchaseSourceCost:cost,gold:growthCtx.gold,growthGoldBudget:growthCtx.growthGoldBudget}:growthCtx),liveEntity:weakest});
      }
      const delta = incoming - outgoing;
      if (delta > 0.2) {
        growthGain = Math.max(0,Math.min(3.0,0.55*Math.sqrt(delta))-(conditionedGrowth?.currentRisk||0));
        value += growthGain;
        growthText = conditionedGrowth?gr.describe(incomingCard,incomingCtx):`${delta.toFixed(1)}/回合`;
      }
    } catch (e) {
      // 不静默：成长层失败会让"该买哪张"退回只看当前身材，必须能看见
      if (this.lastDecisionAudit) this.lastDecisionAudit.growthError = String(e && e.message || e);
    }
    if (this.lastDecisionAudit) {
      this.lastDecisionAudit.growth = { gain: Number(growthGain.toFixed(2)), detail: growthText,
        ...(conditionedGrowth?{conditioned:conditionedGrowth}:{}) };
    }
    // 磁力牌：能吸到机械身上时，它不占格子、属性永久留在载体上，
    // 比同身材白板更值；载体本身是成长引擎时再高一点。（SPEC Step 6）
    if (entity.tags?.MAGNETIC === 1 || entity.tags?.MODULAR === 1) {
      const hosts = _reqMagneticMerge().observedMagneticHosts(ctx.board,ctx.playerId).filter(e=>e.id!==entity.id);
      if (hosts.length) {
        value += Math.min(0.5, 0.2 + 0.1 * Math.min(3, hosts.length));
        if (hosts.some(h => this.isGrowthEngine(h.cardId, ctx.round))) value += 0.2;
      }
    }
    // Growth-engine priority, measured not guessed. The recruit simulator
    // (simulate_recruit.py, calibrated so the retain model
    // reproduces the real round-13 median 795 vs 779) shows all three engine
    // types are near-identical through round 10 — 204 / 188 / 208 at round 9 —
    // and only split afterwards: at round 13 retain is 1.49x the linear engine
    // and the multiplier is 2.01x. So the weight must ramp in, not apply early:
    // before round 6 a 3/3 engine is still just a 3/3, and paying a body for it
    // loses the early fights that decide whether there is a late game at all.
    const sem0 = acquiredSemantics;
    // Chain-gap buying: the committed route tells us which ring is missing, and
    // that ring is worth more than any raw body. Measured ordering (simulate_recruit.py,
    // round 13): multiplier 2.01x > retain 1.49x > linear 1.00x the baseline.
    // A route with resources but no multiplier is the classic stalled board:
    // it produces blood gems all game and nobody doubles them.
    const commit = this.commitmentFor(ctx);
    const spec = commit?.routeId ? growthSpec(commit.name) : null;
    const role = spec && chainRole(acquiredBody.cardId, spec, sem0);
    const awaitsSummonSource = role === 'multiplier' && commit.guide?.resource === 'summon-beast'
      && commit.guide.missingAxes.includes('resourceSources');
    {
      if (role&&!awaitsSummonSource&&passiveForm&&!copiedEntryEffect&&routeInputReady) {
        const poolContext=friendlyCopy?preview:ctx,
          partners=[...(poolContext.board || []), ...(poolContext.hand || [])].filter(e=>!friendlyCopy||e.id!==entity.id),
          owned = new Set(partners.map(e => e.cardId));
        const has = r => (spec.engines || []).some(e => e.role === r && owned.has(e.cardId));
        // 名单外的真引擎同样吃这份加成（否则永远凑不齐），
        // 但 reason 会写明"通用引擎"，不会假装成某篇攻略的流派环。
        const tierOf = typeof this.chainTier === 'function' ? this.chainTier(acquiredBody.cardId, spec) : null;
        const inSpecNaming = tierOf === 'core';
        // 过渡卡 0.85、提到的卡 0.65：它们是替补，不该跟核心卡同价。
        let tierFactor = tierOf === 'core' ? 1 : tierOf === 'transition' ? 0.85
          : tierOf === 'mention' ? 0.65 : 0.7;
        // 同上：弃流派阶段不再为凑环付全价。
        try {
          const st = this.routeStage(ctx).stage;
          if (st === 'abandoned') tierFactor *= 0.3;
          else if (st === 'opening') tierFactor *= 0.7;
        } catch (_) { /* 保持原值 */ }
        const roundNow0 = Number.isFinite(ctx.round) ? ctx.round
          : Number.isFinite(ctx.turn) ? Math.ceil(ctx.turn / 2) : 0;
        if (tierOf && roundNow0 >= 5) {
          // 后期是翻倍式成长，不是每回合 +3。multiplier / retain 乘在整条链上，
          // 所以**第二张比第一张更值钱**；旧实现只在"一张都没有"时给分，
          // 有了第一张就再也不给，等于永远堆不起两层乘数。
          const ownedSame = partners
            .filter(e => this.chainTier(e.cardId,spec)
              && chainRole(e.cardId, spec, cardSemantics(e.cardId)) === role).length;
          const base = { multiplier: 1.6, retain: 1.4, resource: 1.2, scaler: 1.0, compounder: 0.9 }[role] || 0;
          if (base > 0) {
            const stack = Math.min(2.6, base + 0.45 * ownedSame);
            const gap = stack + (has(role) ? 0 : 0.4);
            return { worth: true, value: value + gap * tierFactor, valueBeforeRoute: value,
              reason: inSpecNaming
                ? `补齐${commit.name}成长链路：${role}（${spec.growthType}）${ownedSame ? `第${ownedSame + 1}张，乘数叠层` : '缺这一环，整条链是空的'}`
                : `${commit.name}的${tierOf==='transition'?'过渡':'辅助'}环：${role}，第${ownedSame + 1}张` };
          }
        }
      }
    }
    const sem = sem0;
    if (sem) {
      const eff = sem.effects || [];
      // 变形类（无面信徒「战吼：将一个随从变形成为高2级的随从」等，共 18 张）：
      // 它的价值不在自己身上，而是"把场上最弱的一个换成高两级的牌"。
      // 场上有明显弱者（不到峰值一半）时才值钱；场面已经整齐时它只是一张白板。
      if (!friendlyCopy&&eff.includes('transform')) {
        const statOf = e => (Number(e?.tags?.ATK ?? e?.attack) || 0)
          + (Number(e?.tags?.HEALTH ?? e?.health) || 0);
        const arr = ctx.board || [];
        const peak = arr.reduce((m, e) => Math.max(m, statOf(e)), 0);
        const weak = arr.length ? arr.reduce((m, e) => Math.min(m, statOf(e)), Infinity) : 0;
        if (arr.length && peak > 0 && weak < peak * 0.5) {
          const roundNow = Number.isFinite(ctx.round) ? ctx.round : 1;
          const gain = 0.55 + Math.min(0.9, (peak - weak) / 40) + (roundNow >= 8 ? 0.3 : 0);
          return { worth: true, value: value + gain,
            reason: `变形类：场上最弱 ${weak}（峰值 ${peak}），换成高两级的牌` };
        }
      }
      const roundNow = Number.isFinite(ctx.round) ? ctx.round
        : Number.isFinite(ctx.turn) ? Math.ceil(ctx.turn / 2) : null;
      if (roundNow != null && roundNow >= 6 && (growthGain > 0 || comboGain > 0)) {
        const connected = eff.filter(e => ['repeat','double','retain','globalBuff','scaling','tavernSpell'].includes(e));
        if (connected.length) {
          // The current-context growth and connected resource payoff are
          // already in value. A verb alone is not another reward: Scout's
          // increasing sale-discovery tier, for example, is a delayed asset,
          // not compounding board stats or a reason to pay twice for growth.
          return { worth: true, value,
            reason: require('./scout-sale-effect').ruleFor(acquiredBody.cardId)
              ? '延迟发现投资：在场等待提升卖出时的发现等级，需承担占位与存活成本'
              : `接入当前成长或资源链（${connected.join('/')}）${growthText ? `，估计成长 ${growthText}` : ''}` };
        }
      }
      // A catalog axis is a description, not a current conversion payoff.
      // Actual hero/card interactions enter the shared effect forecast. A.F.Kay's
      // one-off discoveries, for example, cannot keep subsidizing generators.
      // A fixed-size additive buff is the one engine type the simulation shows
      // cannot keep up: the Jailor's real curve sits at 1.00x the all-game
      // baseline, i.e. it buys exactly average. Never let it outrank the above.
    }
    // A card that advances the committed route is worth buying even when the
    // raw body is a lateral move: that is the whole point of committing.
    if (routeInputReady && !awaitsSummonSource && commit?.routeId && (commit.coreIds || []).includes(entity.cardId)) {
      return { worth: true, value: value + 0.6, valueBeforeRoute: value,
        reason: `推进已承诺流派：${commit.name}` };
    }
    // A growth verb does not connect a card to the committed route. Its
    // actual body, conditional growth and cross-card links are already priced
    // above; only explicit route membership receives the route bonus.
    // 空位不等于值得买。第 7 轮以后，一张比场上最弱者还小的白牌站上去，
    // 只是把空位换成一个更差的身体 —— 用户 2026-10-19 的现场就是
    // "都快死了，6 本了场上还留着一堆 1-3 费的垃圾牌"。
    // 早期（<=6 轮）身体就是战力，空位必须填，这条不动。
    if (ctx.board.length < BOARD_MAX) {
      const roundNow = Number.isFinite(ctx.round) ? ctx.round : 1;
      if (roundNow <= 6) {
        return { worth: true, value,
          reason: growthGain > 0.3 ? `补充场上空位，成长 ${growthText}` : '补充场上空位' };
      }
      const statOf = e => (Number(e?.tags?.ATK ?? e?.attack) || 0)
        + (Number(e?.tags?.HEALTH ?? e?.maxHealth ?? e?.health) || 0);
      const boardArr = ctx.board || [];
      const boardMin = boardArr.length
        ? boardArr.reduce((m, e) => Math.min(m, statOf(e)), Infinity) : 0;
      const own = statOf(acquiredBody);
      const tierNow = this.cardTier(acquiredBody);
      // 复利牌和高本牌照旧可以占位：它们现在小是把价值放在后面。
      if (this.isGrowthEngine(acquiredBody.cardId, roundNow) || tierNow >= 4 || own >= boardMin
        || comboGain > 0) {
        const gNote = growthGain > 0.3 ? `，成长 ${growthText}` : '';
        return { worth: true, value,
          reason: comboGain > 0 ? `补充场上空位（接上成长线：${comboText}${gNote}）`
            : `补充场上空位${gNote}` };
      }
      return { worth: false, value,
        reason: `第${roundNow}轮不拿 ${own} 身材的 ${tierNow} 本牌填空位（场上最弱 ${boardMin}）` };
    }
    // Under pressure accept a slightly negative swap. Losing the fight for a
    // body is already the outcome if we keep playing the safe incremental line,
    // so the threshold for "worth replacing" has to move, not just the ranking.
    const pressure = this.pressureOf(ctx);
    // Risk appetite scales how far the threshold may move, it does not remove
    // the gate: even at "high" a swap that clearly loses the board is refused.
    const swapThreshold = 0.1 - pressure * 0.35 * aggression();
    const worth = value > swapThreshold
      && this.emergencyReplacementAllowed(acquiredBody, weakest, ctx);
    // Gold expires with the phase. Rolling a full shop away twice while holding
    // ten gold converts money into nothing; buying into the hand at least keeps
    // the body for the next sell/play. Only spend like this when the remainder
    // is large enough that it would otherwise be wasted.
    const spareGold = Number.isFinite(ctx.gold) && ctx.gold >= 4;
    if (!worth && spareGold && ctx.hand.length < (ctx.handMax ?? HAND_MAX)
      && value > -0.3) {
      return { worth: false, value, comparisonOnly:true,
        reason:'单独买入并未改善场面；保留完整腾场部署方案比较' };
    }
    const growthNote = growthGain > 0.3 ? `，成长 ${growthText}` : '';
    return { worth, value,
      reason: worth
        ? (comboGain > 0 ? `可改善当前场面（接上成长线：${comboText}${growthNote}）`
          : `可改善当前场面${growthNote}`)
        : '不足以替换现有随从' };
  }

  recruitActionFailed(action, { retryable = false, ctx = null } = {}) {
    if (action.kind === 'freeze') {
      this.turnMemo.froze = false;
      this.turnMemo.unfroze = false;
      this.freezePlan = null;
    }
    // Focus failure happens before any input reaches the game. Let the same
    // activation be reconsidered once the game window is foreground again.
    if (retryable && action?.kind === 'activate' && ctx) {
      this.activationStates.delete(this.activationFingerprint(action, ctx));
      const key = `${this.turnMemo.turn}:${action.entityId}`;
      const attempts = this.activationAttempts.get(key) || 0;
      if (attempts <= 1) this.activationAttempts.delete(key);
      else this.activationAttempts.set(key, attempts - 1);
    }
  }

  resetActionTimings(gameId = null) {
    this.actionTimings.clear();
    this.actionTimingsGameId = gameId ?? null;
  }

  actionDuration(kind) {
    return _reqActionTiming().estimate(this.actionTimings,kind,.95);
  }

  bestEffortActionDuration(kind) {
    return _reqActionTiming().estimate(this.actionTimings,kind,.75);
  }

  shortRefillWindow(remainingMs,timeAssumed=false) {
    return timeAssumed!==true&&Number.isFinite(remainingMs)
      &&remainingMs>=this.bestEffortActionDuration('play')+600
      &&remainingMs<this.actionDuration('play')+600;
  }

  activationFingerprint(action, ctx) {
    const source=ctx.board.find(e=>e.id===action.entityId);
    const qualityProgress=require('./gem-quality-replay').IDS.has(source?.cardId)
      ? [ctx.bloodGemStats??null] : [];
    return JSON.stringify([action.entityId,ctx.gold,ctx.hand.map(e=>[e.id,e.cardId,e.tags]),
      ctx.board.map(e=>[e.id,e.cardId,e.tags]),...qualityProgress]);
  }

  clearGrowthActionObservation(actionAttemptId) {
    if(actionAttemptId&&![this.pendingSpellObservation,this.pendingResourceObservation,this.growthLoopIntent?.pendingAction]
      .some(p=>p?.actionAttemptId===actionAttemptId))return;
    this.pendingSpellObservation=null;this.pendingResourceObservation=null;
    if(this.growthLoopIntent)this.growthLoopIntent={...this.growthLoopIntent,pendingAction:null,pendingObservation:null};
  }

  prepareGrowthAction(action,snapshot,actionAttemptId) {
    this.clearGrowthActionObservation();
    const playedSource=action.kind==='play'?snapshot.hand?.find(e=>e.id===action.entityId&&e.cardId===action.cardId):null;
    const directTavernCast=this.card(action.cardId)?.spellSchool==='TAVERN'
      ||require('../data/blood-gem-family').bloodbinderGem(playedSource,snapshot.clientBuild??snapshot.game?.clientBuild);
    const keywordProjection=_reqDataCurrentSpellcraft().prepareKeywordInference(snapshot,action,id=>this.card(id),this.cards,this.keywordInferenceState);
    const statProjection=_reqStatLifetimeReceipt().prepare(snapshot,action,{cardFor:id=>this.card(id),cards:this.cards,state:this.keywordInferenceState,keywordProjection});
    this.pendingSpellObservation=action.kind==='play'||keywordProjection||statProjection?{actionAttemptId,gameId:snapshot.gameId,contextVersion:snapshot.contextVersion,
      turn:snapshot.turn,round:snapshot.round,rulesVersion:snapshot.rulesVersion,playerId:snapshot.playerId,
      sourceEntityId:playedSource?.id??null,sourceCardType:playedSource?.tags?.CARDTYPE??null,
      sourceZone:playedSource?.tags?.ZONE??null,sourcePlayerId:playedSource?.tags?.CONTROLLER??null,
      castCount:action.guideSpellExpected?.scope==='known-cast-chain'?action.guideSpellExpected.castCount:1,
      generatedCasts:action.guideSpellExpected?.scope==='known-cast-chain'?(action.guideSpellExpected.generatedCasts??[]).filter(c=>c.castSource==='hero'):[],
      heroTavernCastCount:action.guideSpellExpected?.heroTavernCastCount??null,
      directTavernCast,
      affectsLastTavernSpell:directTavernCast
        ||this.card(action.cardId)?.spellSchool==='SPELLCRAFT'&&(snapshot.trinkets||[]).some(e=>e.cardId==='BG35_MagicItem_925'&&!e.tags?.SILENCED&&!e.tags?.DORMANT),
      keywordProjection,statProjection,
      tavernSpellsCastThisGameBefore:_reqGlobalInfoState().fields(snapshot).includes('TavernSpellsCastThisGame')
        ?snapshot.globalInfo.TavernSpellsCastThisGame:null,
      action:structuredClone(action)}:null;
    this.pendingResourceObservation=null;
    const heroChoice=action.kind==='heroPower'&&action.heroChoiceExpected,
      heroMinionArrival=heroChoice?.policy==='arrival'&&!heroChoice.target
        &&_reqHeroChoiceOpener().ARRIVAL_RULES[heroChoice.kind]?.type==='MINION';
    if((action.resourceGrowthExpected||heroMinionArrival)&&snapshot.phase==='recruit'&&snapshot.gameId&&actionAttemptId){
      const e=action.resourceGrowthExpected,source=(action.kind==='heroPower'?snapshot.heroPowers??[]:[...snapshot.board,...snapshot.hand,...snapshot.shop])
        .find(s=>s.id===action.entityId&&s.cardId===action.cardId&&(action.kind!=='heroPower'||s.tags.CONTROLLER===snapshot.playerId));
      const payment=action.spendChestExpected??action.spendBountyExpected,ownedPayment=['techUp','refresh'].includes(action.kind)
        &&payment?.owner===snapshot.playerId&&payment.context?.gameId===snapshot.gameId&&payment.context?.turn===snapshot.turn
        &&payment.action?.kind===action.kind&&payment.action.entityId===action.entityId&&payment.action.cardId===action.cardId;
      if((source||ownedPayment)&&(e?.playerId??heroChoice?.owner)===snapshot.playerId)this.pendingResourceObservation={actionAttemptId,entityId:action.entityId,
        cardId:action.cardId,actionIdentity:Object.fromEntries(['kind','entityId','cardId','target','position'].map(k=>[k,action[k]??null])),
        expected:structuredClone(e),snapshot:structuredClone(snapshot)};
    }
    if(!this.experiment.growthLoops)return;
    const observedSpellEffect=source=>{
      const effects=_reqDataEffects(),profile=effects.withObservedBuffAmounts(effects.effectProfile(source.cardId,this.cards),source);
      return profile?.executionReady===false?null:profile?.effect;
    };
    const source=(action.kind==='heroPower'?snapshot.heroPowers:action.kind==='activate'?snapshot.board:snapshot.hand)?.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
    if(!source||source.tags?.CONTROLLER!==snapshot.playerId)return;
    let recipients=null,payoffZone='board',routeIds=action.growthRouteIds||[],scope='deterministic-current-state-forecast',retention=null,deity=null;
    const callbackGrowth=action.battlecryCallbacksExpected
      ?require('./battlecry-callback-receipt').growthEvidence(action,snapshot,id=>this.card(id)):null;
    if(action.kind==='heroPower'&&action.heroStatsExpected){
      recipients=require('./hero-current-stats').growthRecipients(action);routeIds=['observed-hero-current-stat-growth'];
    }else if(action.magneticExpected){
      recipients=_reqMagneticMerge().observedBaseGrowth(action,snapshot,{cardFor:id=>this.card(id)});scope='magnetic-base-prefix';
      routeIds=['observed-magnetic-base-growth'];
    }else if(callbackGrowth){
      recipients=callbackGrowth.recipients;routeIds=[callbackGrowth.routeId];
      payoffZone=callbackGrowth.payoffZone;scope=callbackGrowth.scope;
    }else if(action.kind==='play'&&action.automaticGemExpected?.status==='known'
      &&action.automaticGemExpected.sourceEntityId===source.id&&action.automaticGemExpected.sourceCardId===source.cardId){
      recipients=action.automaticGemExpected.recipients;routeIds=['observed-automatic-gem-growth'];
    }else if(action.kind==='play'&&action.tribalBattlecryExpected?.status==='known'
      &&action.tribalBattlecryExpected.sourceEntityId===source.id&&action.tribalBattlecryExpected.sourceCardId===source.cardId){
      recipients=action.tribalBattlecryExpected.recipients;routeIds=['observed-tribal-battlecry-growth'];
    }else if(action.kind==='activate'&&action.activationGrowthExpected?.sourceEntityId===source.id
      &&action.activationGrowthExpected.sourceCardId===source.cardId){
      recipients=action.activationGrowthExpected.recipients;routeIds=['observed-activate-stat-growth'];
    }else if(action.kind==='play'&&action.guideSpellExpected?.sourceEntityId===source.id
      &&action.guideSpellExpected.sourceCardId===source.cardId){
      const effect=observedSpellEffect(source);
      const forecast=effect&&_reqEffectTransition().forecastSpellWithBoardTriggers(snapshot,effect,action.target,
        id=>this.card(id),source,{cards:this.cards,deityGrowth:this.experiment.deityGrowth!==false,
         azeriteShopGrowth:this.experiment.azeriteShopGrowth!==false,terrorGrowth:this.experiment.terrorGrowth!==false});
      if(!forecast?.nextState)return;
      const expected=require('./guide-spell-growth').spellExpectation(forecast,snapshot,source,action.target);
      recipients=expected.recipients;deity=expected.deity;
      const zones=new Set(recipients.map(r=>r.zone));if(deity)zones.add('deity');
      payoffZone=zones.size>1?'mixed':[...zones][0];
      scope=expected.scope;retention=expected.retention;routeIds=['observed-guide-spell-growth'];
    }else if(action.kind==='play'&&['SPELL','BATTLEGROUND_SPELL'].includes(source.tags?.CARDTYPE)){
      const effect=observedSpellEffect(source);
      if(!effect)return;
      const forecast=require('./growth-macros').describeSpellGrowth({...snapshot,cards:this.cards,spell:source,targetId:action.target,
        effect,cardFor:id=>this.card(id),deityGrowth:this.experiment.deityGrowth!==false,
        azeriteShopGrowth:this.experiment.azeriteShopGrowth!==false,terrorGrowth:this.experiment.terrorGrowth!==false});
      if(forecast.status!=='deterministic')return;
      deity=forecast.deityExpected;
      routeIds=forecast.routes.map(r=>r.routeId).filter(id=>GROWTH_ROUTES[id]);
      if(!routeIds.length)routeIds=['observed-permanent-stat-growth'];
      if(routeIds.includes(this.growthLoopIntent?.routeId))routeIds=[this.growthLoopIntent.routeId,...routeIds];
      payoffZone=GROWTH_ROUTES[routeIds[0]]?.payoffZone||'board';
      const rows=payoffZone==='shop'?forecast.nextShop:forecast.nextBoard;
      recipients=(snapshot[payoffZone]||[]).flatMap(e=>{
        const next=rows?.find(n=>n.id===e.id&&n.cardId===e.cardId);
        if(!next)return [];
        const attack=Math.max(0,next.tags.ATK-e.tags.ATK),health=Math.max(0,next.tags.HEALTH-e.tags.HEALTH);
        return attack+health>0?[{entityId:e.id,cardId:e.cardId,attack,health}]:[];
      });
    }
    const routeId=routeIds.find(id=>GROWTH_ROUTES[id]);
    if(!routeId||!recipients?.length)return;
    this.growthLoopIntent=prepareGrowthLoopAction(this.growthLoopIntent,action,snapshot,actionAttemptId,
      {routeId,recipients,payoffZone,scope,retention,deity});
  }

  observeLateActionEffect(action,receipt) {
    if(receipt.result!=='ok'||receipt.effectStatus!=='confirmed'||receipt.receiptLevel!=='sendOption'
      ||!([this.growthLoopIntent?.pendingAction,this.pendingSpellObservation,this.pendingResourceObservation]
        .some(p=>p?.awaitingLateEffect&&p.actionAttemptId===receipt.actionAttemptId)
        ||action.cthunGrowthReceipt?.currentUseConfirmed===true))return;
    return this.recordActionOutcome(action,{...receipt,lateEffectObservation:true});
  }

  recordActionOutcome(action, { result, effectStatus, ms, turn, receiptLevel, actionAttemptId,growthSnapshot,lateEffectObservation=false }) {
    if(action.cardId==='BG28_966'&&action.kind==='play'&&result==='ok'&&receiptLevel==='sendOption'&&effectStatus==='confirmed')
      this.fruitReceipt=_reqVisibleShopFruit().receipt(action,growthSnapshot);
    require('./scheduled-start-growth').observe(this,action,{result,effectStatus,receiptLevel,actionAttemptId,growthSnapshot});
    _reqCthunGrowth().observe(this,action,{result,effectStatus,receiptLevel,actionAttemptId,growthSnapshot});
    let keywordInference=null,statInference=null;
    const pendingSpell=this.pendingSpellObservation;
    if(pendingSpell&&pendingSpell.actionAttemptId===actionAttemptId){
      this.pendingSpellObservation=null;
      const sameContext=growthSnapshot&&['gameId','contextVersion','turn','round','rulesVersion'].every(k=>growthSnapshot[k]===pendingSpell[k]);
      const sameAction=['kind','entityId','cardId','target','additionalTarget','position'].every(k=>(pendingSpell.action[k]??null)===(action[k]??null));
      if(sameContext&&sameAction){const receipt={result,effectStatus,receiptLevel,actionAttemptId,growthSnapshot};
        keywordInference=_reqDataCurrentSpellcraft().recordKeywordInference(this.keywordInferenceState,pendingSpell,action,receipt);
        statInference=_reqStatLifetimeReceipt().record(this.keywordInferenceState,pendingSpell,action,receipt);}
      const tavern=action.kind==='play'&&pendingSpell.directTavernCast,
        generated=pendingSpell.generatedCasts?.at(-1),
        sent=action.kind==='play'&&pendingSpell.affectsLastTavernSpell&&result==='ok'&&receiptLevel==='sendOption',
        currentCounter=_reqGlobalInfoState().fields(growthSnapshot||{}).includes('TavernSpellsCastThisGame')
          ?growthSnapshot.globalInfo.TavernSpellsCastThisGame:null,
        observedCast=sent&&sameContext&&sameAction&&growthSnapshot.phase==='recruit'
          &&pendingSpell.sourceEntityId===action.entityId&&pendingSpell.sourceZone==='HAND'
          &&['SPELL','BATTLEGROUND_SPELL'].includes(pendingSpell.sourceCardType)
          &&pendingSpell.sourcePlayerId===pendingSpell.playerId&&Number.isSafeInteger(pendingSpell.playerId)
          &&Array.isArray(growthSnapshot.hand)&&!growthSnapshot.hand.some(e=>e.id===pendingSpell.sourceEntityId)
          &&Number.isSafeInteger(pendingSpell.tavernSpellsCastThisGameBefore)
          &&currentCounter===pendingSpell.tavernSpellsCastThisGameBefore+(pendingSpell.heroTavernCastCount??pendingSpell.castCount);
      if(!lateEffectObservation&&sameContext&&sameAction&&result==='ok'&&receiptLevel==='sendOption'&&effectStatus!=='confirmed')
        this.pendingSpellObservation={...pendingSpell,awaitingLateEffect:true};
      // The identity of the last cast is separate from the spell's effect.
      // If a submitted cast might have changed it, an older identity is no
      // longer safe to use; an independently observed cast can replace it.
      if(sent)this.lastConfirmedTavernSpell=null;
      if(sent&&sameContext&&sameAction&&(generated?observedCast:tavern&&(effectStatus==='confirmed'||observedCast)))this.lastConfirmedTavernSpell={gameId:pendingSpell.gameId,
         cardId:generated?.cardId??action.cardId,basis:'confirmed-local-cast',actionAttemptId,turn:pendingSpell.turn,
         playerId:pendingSpell.sourcePlayerId===pendingSpell.playerId?pendingSpell.playerId:null,
         sourceEntityId:generated?.origin.entityId??pendingSpell.sourceEntityId,
         sourceCardType:generated?'BATTLEGROUND_TRINKET':pendingSpell.sourceCardType,sourceZone:generated?'PLAY':pendingSpell.sourceZone,
         ...(generated?{castOrigin:'trinket-generated',sourceCardId:generated.origin.cardId,nativeRequest:generated,
          triggerInput:{entityId:pendingSpell.sourceEntityId,cardId:action.cardId,cardType:pendingSpell.sourceCardType,
           zone:pendingSpell.sourceZone,controller:pendingSpell.sourcePlayerId}}:{}),
         tavernSpellsCastThisGameBefore:pendingSpell.tavernSpellsCastThisGameBefore,
         castCount:pendingSpell.heroTavernCastCount??pendingSpell.castCount,
         effectStatus,
         // This snapshot was captured after effect settlement. Never infer a
         // last-cast counter by adding a modeled count to the observation.
         tavernSpellsCastThisGame:currentCounter};
    }
    const oldObservation=this.growthLoopIntent?.lastObservation;
    if (this.experiment.growthLoops) this.growthLoopIntent = recordGrowthLoopReceipt(
      this.growthLoopIntent, action, { result, effectStatus, receiptLevel, actionAttemptId,growthSnapshot });
    const observation=this.growthLoopIntent?.lastObservation;
    const resourceObservation=require('./resource-growth').observeResourceReceipt(this.pendingResourceObservation,action,
      {result,effectStatus,receiptLevel,actionAttemptId,growthSnapshot});
    if(resourceObservation){
      const pending=this.pendingResourceObservation;
      const retain=!lateEffectObservation&&result==='ok'&&receiptLevel==='sendOption'&&effectStatus!=='confirmed'
        &&growthSnapshot?.phase==='recruit'&&['gameId','turn','round','contextVersion','rulesVersion','playerId'].every(k=>pending.snapshot[k]===growthSnapshot[k]);
      this.pendingResourceObservation=retain?{...pending,awaitingLateEffect:true}:null;
      if(lateEffectObservation){resourceObservation.supersedesStatus=this.lastResourceObservation?.status;resourceObservation.originalReceiptPreserved=true;}
      this.lastResourceObservation=resourceObservation;
    }
    const growthObservation=resourceObservation||(observation?.actionAttemptId===actionAttemptId&&oldObservation!==observation?observation:null);
    if(growthObservation)this.growthLoopObservations=[...this.growthLoopObservations,{
      ...growthObservation,gameId:growthObservation.gameId??growthSnapshot?.gameId,playerId:growthSnapshot?.playerId,
      guideRouteIds:action.guideRouteIds,
    }].slice(-128);
    // Late observations add evidence, not another action or timing sample.
    if(lateEffectObservation)return growthObservation||keywordInference||statInference?{...(growthObservation?{growthObservation}:{}),...(keywordInference?{keywordInference}:{}),...(statInference?{statInference}:{})}:undefined;
    if (result === 'ok' && Number.isFinite(ms) && ms > 0) {
      const timingGameId = growthSnapshot?.gameId ?? null;
      if (timingGameId) {
        if (this.actionTimingsGameId && this.actionTimingsGameId !== timingGameId) {
          this.actionTimings.clear();
        }
        this.actionTimingsGameId = timingGameId;
      }
      _reqActionTiming().record(this.actionTimings,action,ms);
    }
    if (action.kind === 'activate' && (result !== 'ok' || effectStatus !== 'confirmed')) {
      this.activationBlocked.add(`${turn}:${action.entityId}`);
    }
    // A next-purchase buff is invisible in the game state until the buy.
    // Remember it for this turn so replanning still spends it.
    if (action.kind === 'activate' && result === 'ok' && action.activation?.kind === 'buff-next-purchase') {
      this.pendingPurchaseBuff = require('./activation-model').appendNextPurchase(this.pendingPurchaseBuff?.turn===turn?this.pendingPurchaseBuff:null,
        { turn, source: action.entityId, sourceCardId: action.cardId, multiplier: action.activation.amount || 1 });
    }
    if (action.kind === 'buy' && result === 'ok' && this.card(action.cardId)?.type === 'Minion') this.pendingPurchaseBuff = null;
    return growthObservation||keywordInference||statInference?{...(growthObservation?{growthObservation}:{}),...(keywordInference?{keywordInference}:{}),...(statInference?{statInference}:{})}:undefined;
  }

  inferredRaces(state) {
    const lobby = lobbyTribes(state?.shopSeen ? [...state.shopSeen] : [], this.cards);
    return lobby.complete ? [...lobby.tribes] : undefined;
  }

  // Rolling is a bet on the next shop. Its expected payoff comes from this
  // game's own shops: the best purchase gain each distinct shop offered at the
  // current tier (last 6). Live 2026-09-25 5e35c53e never rolled once and fell
  // behind from round 8, because rolling was only a no-positive-line fallback.
  bestOfferValue(ctx, state, shared = this.purchaseValueScope(ctx)) {
    let best = 0;
    for (const e of ctx.shop) {
      const cost = this.buyCost(state, { entityId: e.id });
      if (!Number.isFinite(cost)) continue;
      const v = this.purchaseAssessment(e, ctx, cost, shared).value;
      if (Number.isFinite(v)) best = Math.max(best, v);
    }
    return best;
  }

  observeShop(ctx, state, shared = this.purchaseValueScope(ctx)) {
    if (!ctx.shop.length) return;
    const game = state.gameId ?? 'unknown';
    if (!this.shopLog || this.shopLog.game !== game) this.shopLog = { game, seen: new Set(), byTier: {} };
    const refreshQuote=_reqRefreshQuote(),previousPool=this.shopLog.refreshPool;
    this.shopLog.refreshPool=refreshQuote.pool(ctx,id=>this.card(id));
    // Buying removes an entity from the same shop. Only newly observed offers
    // represent another shop sample for a refresh expectation.
    if (!ctx.shop.some(e => !this.shopLog.seen.has(e.id))) return;
    // A frozen offer can come back through a new client entity. This shop
    // still participates in purchases, but its best offer is not a new roll sample.
    if (ctx.shop.some(e => refreshQuote.frozenShopOrigin(e, state.entities, ctx.botPlayerId))) {
      for (const e of ctx.shop) this.shopLog.seen.add(e.id);
      return;
    }
    const cardFor=id=>this.card(id);
    const stockKey=require('./season15/tribal-shop-offers').comparisonKey(refreshQuote.observedShopKey(ctx,cardFor,previousPool),ctx,cardFor,state);
    const key=require('./season15/timewarped-elise').comparisonKey(stockKey,ctx,cardFor,state);
    if(key==null)return;
    for (const e of ctx.shop) this.shopLog.seen.add(e.id);
    (this.shopLog.byTier[key] ||= []).push({ round: ctx.round,
      value: this.bestOfferValue(ctx, state, shared) });
  }

  rollExpectation(ctx) {
    const log = this.shopLog;
    if (!log) return null;
    // Older tiers and older boards do not estimate a useful offer now.
    const cardFor=id=>this.card(id);
    const stockKey=require('./season15/tribal-shop-offers').comparisonKey(_reqRefreshQuote().pool(ctx,cardFor).key,ctx,cardFor);
    const key=require('./season15/timewarped-elise').comparisonKey(stockKey,ctx,cardFor);
    if(key==null)return null;
    const recent = (log.byTier[key] || [])
      .filter(row => ctx.round - row.round <= 2).slice(-6);
    return recent.length >= 3
      ? recent.reduce((total, row) => total + row.value, 0) / recent.length : null;
  }

  rollCandidate(ctx, state, legal, shared = this.purchaseValueScope(ctx), heroUtility = 0) {
    const refresh = legal.find(a => a.kind === 'refresh');
    if (!refresh || ctx.round < 3) return null;
    const healthRoll=_reqHealthCost().refreshResourceCheck({brain:this,ctx,state,action:refresh});
    if(!healthRoll.allowed)return null;
    const cost = healthRoll.goldCost;
    if(!Number.isSafeInteger(cost)||cost<0)return null;
    const buyCost = this.buyCost(state);
    if (!Number.isFinite(buyCost) || ctx.gold - cost < buyCost) return null;
    if (ctx.hand.length >= (ctx.handMax??HAND_MAX) || this.turnMemo.froze
      || this.turnMemo.refreshes >= MAX_OPPORTUNITY_REFRESH_PER_TURN) return null;
    const expected = this.rollExpectation(ctx);
    if (expected == null) return null;
    const bestNow = this.bestOfferValue(ctx, state, shared);
    // A paid roll is a chance to see another offer, not a board upgrade.
    // Charge its gold and diminishing information value before ranking it.
    const utility = expected - bestNow + heroUtility - 0.15 * cost - (healthRoll.paid?healthRoll.cost:0)
      - 0.12 * this.turnMemo.refreshes;
    if (utility <= 0) return null;
    return { cost, utility, expected, bestNow,requiresCurrentHealthObservation:healthRoll.paid===true,
      action: { ...refresh, ...(healthRoll.paid&&healthRoll.quote?.status==='bound'?{healthRefreshExpected:healthRoll}:{}),
        rollBet: true, reason: `刷新：本局同等级商店平均最好提升${expected.toFixed(2)}，当前只有${bestNow.toFixed(2)}` } };
  }

  // Hand minions that will never make the board: far below the board's median
  // body (a played dead card must not lower the bar), no replacement gain,
  // not a triple piece, not held for an effect.
  deadHandCards(ctx) {
    if (!ctx.board.length) return [];
    const stats = e => num(e.tags?.ATK ?? e.attack) + num(e.tags?.HEALTH ?? e.health);
    const sorted = ctx.board.map(stats).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    return ctx.hand.filter(e => this.isMinionCard(e) && copyEligibility(e,this.cards).eligible
      && ctx.copies(baseCard(e.cardId)) < 2 && !shouldPreserveInHand(e.cardId, ctx.board, id => this.card(id))
      && stats(e) < median * 0.3 && !(this.purchaseAssessment(e, ctx, 0).value > 0))
      .sort((a, b) => stats(a) - stats(b));
  }

  // A hand stuck at 9-10 cards blocks every buy and roll. Late in the game,
  // turn dead hand cards into gold and slots: open one board slot (only if
  // the weakest body is far below the rest), play a dead card, sell it.
  // Live 2026-09-24 rounds 12-16 ended with 10 unspent gold each.
  handCycleAction(ctx, legal) {
    if (ctx.round < 6 || ctx.hand.length < 9) return null;
    const dead = this.deadHandCards(ctx);
    const cycled = ctx.board.find(e => this.cycledIds.has(e.id));
    const sell = id => legal.find(a => a.kind === 'sell' && a.entityId === id);
    if (cycled && sell(cycled.id)) return { ...sell(cycled.id), reason: '满手清理：卖掉刚打出的废牌换金币' };
    if (!dead.length) return this.handUnlockAction(ctx, legal);
    if (ctx.board.length < BOARD_MAX) {
      const play = dead.map(e => legal.find(a => a.kind === 'play' && a.entityId === e.id)).find(Boolean);
      if (!play) return null;
      this.cycledIds.add(play.entityId);
      return { ...play, position: ctx.board.length, reason: '满手清理：打出用不上的手牌，下一步卖掉' };
    }
    const stats = e => num(e.tags?.ATK ?? e.attack) + num(e.tags?.HEALTH ?? e.health);
    const sorted = ctx.board.slice().sort((a, b) => stats(a) - stats(b));
    const median = stats(sorted[Math.floor(sorted.length / 2)]);
    const weakest = sorted[0];
    // Several dead cards are worth several gold of rolls: then a modest body
    // may go too (live 2026-09-25 3997a8c7: final round, 8 dead cards, 13
    // gold, weakest 12/13 vs median 46, the round passed idle and lost 2nd).
    const limit = dead.length >= 3 ? 0.6 : 0.4;
    // Too few dead cards to justify the sale: still unlock a full hand rather
    // than idle (live 2026-09-25 08f25085 final round: 1 dead card, 8 gold).
    if (stats(weakest) > median * limit || !sell(weakest.id)) return this.handUnlockAction(ctx, legal);
    return { ...sell(weakest.id), reason: '满手清理：卖掉远弱于其它随从的一个，腾位处理废牌' };
  }

  // A hand at 10 with no dead card (often pairs waiting for a third copy)
  // can never buy that copy. With gold idle, move the best hand minion onto
  // the board: pairs count across board and hand, so no triple is lost.
  // Live 2026-09-25 08941b34 rounds 10-14 passed with 10-11 unspent gold.
  handUnlockAction(ctx, legal) {
    if (ctx.hand.length < (ctx.handMax??HAND_MAX) || ctx.gold < 4) return null;
    const stats = e => num(e.tags?.ATK ?? e.attack) + num(e.tags?.HEALTH ?? e.health);
    const minions = ctx.hand.filter(e => this.isMinionCard(e)).sort((a, b) => stats(b) - stats(a));
    if (!minions.length) return null;
    if (ctx.board.length < BOARD_MAX) {
      const play = minions.map(e => legal.find(a => a.kind === 'play' && a.entityId === e.id)).find(Boolean);
      return play ? { ...play, position: ctx.board.length, reason: '满手解锁：打出手牌腾出位置买牌' } : null;
    }
    // Idle gold with a locked hand is worse than any 7th body: open the slot
    // from the lowest keep-value non-golden minion and let the planner pick
    // what to play. Live 2026-09-25 dc079991 rounds 14-15: five goldens in
    // hand, 10 gold idle, because a stats-ratio check (20 vs 26) refused.
    const weakest = ctx.board.filter(e => copyEligibility(e,this.cards).golden!==true)
      .sort((a, b) => this.boardKeepValue(a, ctx) - this.boardKeepValue(b, ctx))[0];
    const sell = legal.find(a => a.kind === 'sell' && a.entityId === weakest?.id);
    if (!sell) return null;
    return { ...sell, reason: '满手解锁：卖掉最弱随从，换上手牌、腾出买牌位' };
  }

  boardPlanValue(board, ctx) {
    // Only the total is consumed here. evaluateBoard also prices removal of
    // every board/hand card for diagnostics; purchase comparisons need none
    // of those extra complete end-turn simulations.
    const base = evaluateBoardValue(board, this.evaluationContext(this.projectOpportunities(ctx))).total
      + compBonus(this.compSelection, [...board, ...(ctx.hand || [])], ctx.round);
    // 成长组合：不要求同一流派，只要"产出 X 的东西"和"消费 X 的东西"同时在场上
    // 就是一条能自己转的线（用户 2026-10-20："能满足一个成长都是可以拿的一套组合"）。
    // 这一项加在 base 上再乘复利系数：组合本身就是复利的载体。
    const combo = this.comboValue(board);
    if (this.lastDecisionAudit) this.lastDecisionAudit.combo = combo;
    // evaluateBoard already prices typed growth and combo opportunities.
    // Keep structural matches for explanation; do not multiply those credits
    // again by another whole-board growth prior.
    return base;
  }

  // 场上的成长线（闭环/放大/保留）。纯计算，带一行的结果缓存。
  comboValue(board) {
    try {
      const list = Array.isArray(board) ? board : [];
      if (list.length < 2) return { lines: [], value: 0, byKind: {} };
      const key = list.map(e => (e && (e.cardId || e.id)) || '').join(',');
      if (this._comboKey === key && this._comboCache) return this._comboCache;
      const res = require('./growth-combo').analyze(list, id => cardSemantics(id));
      this._comboKey = key;
      this._comboCache = res;
      return res;
    } catch (_) { return { lines: [], value: 0, byKind: {} }; }
  }

  // 复利折现：这是整套系统一直缺的一项。
  // 用户对局的真实差距：对手野猪人终盘 300-500（甚至 1000），我们最高几十。
  // 原因不是"买的牌小"，而是**价值函数只算当前身材**：一副每回合翻倍的牌和
  // 一副不会再长的牌，只要当前属性相同就同分。于是引擎永远买不过一个大白板。
  // 这里把"还能长多少回合 × 每回合长多快"折成一个系数（保守、封顶），
  // 让"现在小但会长"的盘面在搜索里真正压过"现在大但不长"的盘面。
  growthFactor(board, ctx) {
    const round = Number.isFinite(ctx?.round) ? ctx.round
      : Number.isFinite(ctx?.turn) ? Math.ceil(ctx.turn / 2) : 0;
    // 折现从第 6 轮开始。试过提前到第 3 轮（早期只给 45% 力度），离线回放显示
    // 副作用更大：boardPlanValue 变大后，"发动监狱守卫 +3/+3"的收益也被同比例
    // 放大，于是 r4/r5 从"买弹幕猪 scaler"退回发动。折现是用来区分
    // 中后期复利与白板的，早期身体就是战力，不该动。
    if (!round || round < 6) return 1;
    const roundsLeft = Math.max(0, 13 - round);
    if (!roundsLeft) return 1;
    const list = Array.isArray(board) ? board : [];
    if (!list.length) return 1;

    let gr = null;
    try { gr = _reqGrowthRate(); } catch (_) { return 1; }
    if (!gr) return 1;

    // ── 只用一套模型：成长速率 ──
    //
    // 改之前这里叠了**三套**，互相独立且都往同一个封顶值上加：
    //   1. engines：数"有几张带 scaling/retain 的牌"
    //   2. multipliers：数"有几张带 repeat/double 的牌"
    //   3. tribe-growth.perTurn：正则判的跨种族转换器/乘数/生产者
    // 三套一起加，任何像样的盘面都会撞到 `min(1.0, ...)` 的封顶 ——
    // 实测"3 张成长 90-106/回合的引擎"和"3 张成长 8/回合的弱引擎"
    // 算出来完全一样（都是 ×2.00），等于没有区分度。
    //
    // 现在只保留一个物理量：**每回合增长率 = 每回合长多少属性 ÷ 当前盘面身材**。
    // 一个 280 点身材的盘面每回合长 284 点 → 增长率 100%（封顶 50%）；
    // 长 24 点 → 8.6%。这才有区分度，也才解释得了"复利"。
    //
    // 乘数不再单独加速度，而是**放大别人的成长**（×1.25/张）—— 这才是乘数的语义：
    // 它本身不产生成长，只是把已经存在的成长复制几份。
    const statOf = e => {
      const a = Number(e?.tags?.ATK ?? e?.attack);
      const h = Number(e?.tags?.HEALTH ?? e?.health);
      return (Number.isFinite(a) ? a : 0) + (Number.isFinite(h) ? h : 0);
    };
    let boardStat = 0;
    for (const e of list) {
      let s = statOf(e);
      if (!s) {
        const c = cardSemantics(e?.cardId) || {};
        s = (Number(c.attack) || 0) + (Number(c.health) || 0);
      }
      boardStat += s;
    }
    if (boardStat <= 0) return 1;
    const boardMean = boardStat / list.length / 2;   // a+h 的一半 ≈ 平均单边身材
    const context = { ...ctx,cards:this.cards,board:list,hand:ctx.hand, boardMean, boardSize: list.length };

    const estimate=gr.evaluateGrowth({board:list,hand:ctx.hand,state:context,resources:{gold:ctx.gold},
      horizon:1,semOf:id=>cardSemantics(id)});
    const totalGrowth=estimate.perTurn||0,mult=1;
    // 跨种族分类器只作为"放大器"参与，不再单独贡献速度：
    // 它判的是转换器/乘数/生产者，语义上就是放大已有成长。
    let growth = { multipliers: 0, producers: 0, converters: 0 };
    try {
      growth = require('./tribe-growth').analyze(list, id => cardSemantics(id));
    } catch (_) { /* 分类器不可用时只用效果标签 */ }
    if (totalGrowth <= 0) return 1;

    const conditionalCurrent=Math.max(0,estimate.conditionedCurrentGain||0),
      recurringGrowth=Math.max(0,totalGrowth-conditionalCurrent),rate=recurringGrowth/boardStat,
      projectedGrowth=recurringGrowth*roundsLeft+conditionalCurrent;
    if (this.lastDecisionAudit) {
      this.lastDecisionAudit.growthCurve = {
        boardStat, totalGrowth: Math.round(totalGrowth), mult: Number(mult.toFixed(2)),
        ratePerTurn: Number(rate.toFixed(3)), roundsLeft,conditionalCurrent,projectedGrowth,estimate,
      };
      this.lastDecisionAudit.tribeGrowth = growth;
    }
    return 1 + Math.log1p(projectedGrowth/boardStat);
  }


  projectOpportunities(ctx) {
    // The bounded search reuses the live context while hand, shop and gold
    // change at each forecast step. A spell already cast cannot remain a
    // future resource simply because it was legal in the original snapshot.
    if (!ctx.opportunities) return ctx;
    const handIds = new Set((ctx.hand || []).map(card => card.id ?? card.entityId));
    const shopIds = new Set((ctx.shop || []).map(card => card.id ?? card.entityId));
    const opportunities = { ...ctx.opportunities };
    if(opportunities.activationSources){
      const activationSources={};
      for(const [kind,sources]of Object.entries(opportunities.activationSources)){
        activationSources[kind]=sources.filter(source=>{
          const e=(ctx.board||[]).find(e=>(e.id??e.entityId)===source.entityId&&e.cardId===source.cardId
            &&e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY');
          return e&&!ctx.flags?.activated?.[source.entityId]&&e.tags.EXHAUSTED!==1&&!e.tags.SILENCED&&!e.tags.DORMANT
            &&(!kind.startsWith('discard')||source.handTargets.some(id=>handIds.has(id)));
        });
        opportunities[kind]=activationSources[kind].length;
      }
      opportunities.activationSources=activationSources;
    }
    if(opportunities.playSources){
      const playSources={};
      for(const [kind,sources]of Object.entries(opportunities.playSources)){
        playSources[kind]=sources.filter(source=>(ctx.hand||[]).some(e=>(e.id??e.entityId)===source.entityId
          &&e.cardId===source.cardId&&e.tags?.CONTROLLER===ctx.playerId&&e.tags.ZONE==='HAND'));
        const blockedByBoard=['playElemental','dragonBattlecry'].includes(kind)&&ctx.board.length>=(ctx.boardMax??BOARD_MAX);
        opportunities[kind]=blockedByBoard?0:playSources[kind].length;
      }
      opportunities.playSources=playSources;
    }
    if (Array.isArray(opportunities.castableTavernSpellIds)) {
      opportunities.castableTavernSpellIds = opportunities.castableTavernSpellIds
        .filter(id => handIds.has(id));
    }
    if (Array.isArray(opportunities.buyableTavernSpells)) {
      opportunities.buyableTavernSpells = opportunities.buyableTavernSpells
        .filter(source => shopIds.has(source.entityId)
          && Number.isFinite(source.cost) && source.cost <= ctx.gold);
    }
    return { ...ctx, opportunities };
  }

  boardPlanDetail(board, ctx) {
    const useTerminalLedger = ctx.useTerminalLedger === true;
    const physicalHand=ctx.hand,physicalHandMax=ctx.handMax,linkedView=require('./wandering-spell-link').deploymentValueView(ctx);
    ctx=linkedView.context;
    const evaluationContext=this.evaluationContext(this.projectOpportunities(ctx));
    let value = _reqBoardValue().evaluateBoardValue(board,evaluationContext);
    const retainedHand=_reqDeploymentOpportunity().retainedHandValue(board,evaluationContext,value);
    const acquisition=_reqMinionAcquisitionNative().potential(ctx);
    const conditionedRaw=_reqHeroResourcePlan().conditionedOpportunityPotential(ctx,this.cards),resourceValues=require('./resource-valuation'),
      anonymousSources=[...(acquisition.anonymousSources||[]),...conditionedRaw.entries.filter(e=>e.kind==='activation-random-resource-option'
       &&e.resourceKind==='generate-random-minion').map(e=>({sourceKey:String(e.sourceEntityId),count:e.pendingCount,owner:'conditioned',
        ...(e.poolCardIds?.length?{refillAfterObservation:true}:{})}))],
      {gemPayout,heldGems,knownSpellPayout,bountyCast,bountyPrimary,heldAbsorption,heroResources,anonymousMinions,allocation:resourceUseAllocation}=resourceValues.priceCurrentResources(evaluationContext,value,{heroResources:conditionedRaw.entries,anonymousMinions:anonymousSources}),
      resourceEntries=conditionedRaw.entries.map(e=>{
       if(e.kind==='activation-random-resource-option'&&e.resourceKind==='generate-random-minion')return {...e,
        value:anonymousMinions.bySource[String(e.sourceEntityId)]?.total??0,sharedResourceUse:anonymousMinions};
       const q=heroResources[resourceValues.heroKey(e)];
        return q?{...e,value:e.value-e.generationUse.value+q.total,sharedResourceUse:q}:e;}),
      conditionedBase={...conditionedRaw,entries:resourceEntries,total:resourceEntries.reduce((n,e)=>n+e.value,0)};
    acquisition.total=Object.values(anonymousMinions.bySource).filter(e=>e.owner==='acquisition').reduce((n,e)=>n+e.total,0);
    acquisition.anonymousQuote=anonymousMinions;
    const paidCoin=ctx.flags?.conditionalCoinUse;
    if(paidCoin&&ctx.flags.healthPurchaseObservationRequired&&ctx.hand.some(e=>e.id===paidCoin.sourceEntityId&&e.cardId==='BG28_571')){
      conditionedBase.entries.push(paidCoin);conditionedBase.total+=paidCoin.value;
    }
    const independentAbsorption=value.localPotential.find(e=>e.kind==='held-absorption-use')?.value??0,
      absorptionAdjustment=heldAbsorption.total-independentAbsorption;
    value={...value,total:value.total+absorptionAdjustment,combo:value.combo+absorptionAdjustment,
      localPotential:[...value.localPotential.filter(e=>e.kind!=='held-absorption-use'),
        ...(heldAbsorption.total>0?[{component:'combo',value:heldAbsorption.total,kind:'held-absorption-use',...heldAbsorption,
          certainty:'conditional-opportunity',actualGainConfirmed:false}]:[])]};
    const combatQuality=require('./gem-quality-combat').potential({...evaluationContext,board},value,{heldGems});
    const refreshOpportunities=Number.isSafeInteger(ctx.freeRefreshCount)&&ctx.freeRefreshCount>=0
      ?ctx.freeRefreshCount:ctx.flags?.pendingFreeRefreshGrant??0;
    const freeRefresh=_reqValueLedger().goldUtility(refreshOpportunities)??0;
    const aberrationPayout=require('./aberration-payout').potential({...evaluationContext,pendingAberrationPayout:ctx.pendingAberrationPayout});
    const bountyPayout=require('./bounty-supply').pending({...evaluationContext,pendingBountyPayout:ctx.pendingBountyPayout});
    const bountyReservedSlots=bountyPayout.count-(bountyPayout.materializedCount??0);
    const chestResource=_reqSpendChest().potential({...evaluationContext,pendingChestPayout:ctx.pendingChestPayout});
    const chestReservedSlots=(chestResource.pendingCount||0)-(chestResource.materializedCount??0);
    const spellReservedSlots=knownSpellPayout.count-(knownSpellPayout.materializedCount??0);
    const shopRaceBuff=require('./shop-race-buff-ledger').potential(ctx.shopRaceBuffs,ctx);
    const visibleFruit=_reqVisibleShopFruit().option(ctx);
    if(visibleFruit>0){shopRaceBuff.total+=visibleFruit;shopRaceBuff.visibleFruit=visibleFruit;}
    const turnStartResources=_reqTrinketRuleValue().turnStartCapacityPotential(evaluationContext,{reservedArrivals:
      acquisition.count+gemPayout.count+spellReservedSlots+aberrationPayout.count+bountyReservedSlots+chestReservedSlots+conditionedBase.pendingCount});
    const nativeSpellDiscount=require('./hero-damage-discount').potential({...ctx,board},this);
    const freePurchaseFloor=require('./free-purchase-aura').potential({...ctx,board});
    const gildedPurchaseFloor=require('./next-purchase-golden').potential({...ctx,board},this.cards);
    const confirmedCthunGrowth=_reqCthunGrowth().potential(evaluationContext);
    const conditionedOpportunity={...conditionedBase,pendingCount:(conditionedBase.pendingCount||0)+(turnStartResources.protectedSpawnCount||0),total:conditionedBase.total+turnStartResources.total+nativeSpellDiscount.total+freePurchaseFloor.total+gildedPurchaseFloor.total+confirmedCthunGrowth.total,
      entries:[...conditionedBase.entries,...turnStartResources.entries,...nativeSpellDiscount.entries,...freePurchaseFloor.entries,...gildedPurchaseFloor.entries,...confirmedCthunGrowth.entries],turnStartResources,nativeSpellDiscount,freePurchaseFloor,gildedPurchaseFloor,confirmedCthunGrowth};
    // Legacy hero candidates still own their existing utility priors. These
    // local resources have no candidate utility owner and enter the terminal
    // value once in both scoring modes.
    const saleConditionedOpportunity=conditionedOpportunity.entries.filter(e=>
      ['hero-choice-open-option','hero-pot-owned-progress','hero-pot-progress-option','scout-discover-option','wandering-sale-spell-option','sale-reward-counter-option','purchase-trinket-resource-option','purchase-trinket-growth-option','purchase-trinket-coin-option','nobundo-spell-copy-option','turn-start-trinket-option','turn-start-hero-power-option','turn-start-spell-return-option','protected-hand-spawn-option','native-next-spell-discount','free-purchase-hand-floor','gilded-purchase-hand-floor'].includes(e.kind)
      ||['gold-cap-investment','discard-resource-option','held-coin-funded-deployment','locked-discovery-option','random-shop-buff-option','cthun-confirmed-end-turn-option','zerg-unlock-option','ordinary-minion-discover-option','random-shop-steal-option','spell-shop-refresh-option'].includes(e.kind)
      ||e.kind==='activation-random-resource-option'&&e.resourceKind==='generate-random-minion').reduce((n,e)=>n+e.value,0);
    const composition=compBonus(this.compSelection,[...board,...(ctx.hand||[])],ctx.round);
    const handSlots=handSlotValue((physicalHand||[]).length+acquisition.count+gemPayout.count+spellReservedSlots+aberrationPayout.count+bountyReservedSlots+chestReservedSlots+conditionedOpportunity.pendingCount,ctx.round,physicalHandMax);
    // Placement is a first-class objective: effective health, board power
    // against the observed/benchmark lobby, tavern tier and route commitment.
    const placement=this.experiment.placementObjective
      ?require('./placement-value').estimatePlacement({health:ctx.health,board,tier:ctx.tier,
        round:ctx.round,opponentPower:ctx.opponentPower,route:this.experiment.archetypeStrategy===false?null:this.winCondition})
      :null;
    const routeBonus=this.experiment.archetypeStrategy!==false&&this.experiment.placementObjective
      ?require('./win-condition').planRouteBonus(board,ctx,this.winCondition):0;
    const valuationUnknown=[...new Set([...(linkedView.detail?['linked-merged-deployment-outcome-unpriced']:[]),...(value.unknown||[]),...(chestResource.unpriced||[]),...turnStartResources.unknown,...(bountyPayout.count?['random-bounty-current-use-value-unmodeled']:[])])];
    const valued=placement||routeBonus?{...value,unknown:valuationUnknown,
      total:value.total+(placement?placement.value:0)+routeBonus,
      components:{...(value.components||{}),...(placement?{placement:placement.value}:{}),
        ...(routeBonus?{winCondition:routeBonus}:{})}}:{...value,unknown:valuationUnknown};
    const valuedGold=ctx.noFurtherRecruitInput&&Number.isFinite(ctx.gold)?0:ctx.gold;
    const foundationValue=useTerminalLedger||this.foundationUpgrade.valueLedger!=='off'?_reqValueLedger().terminalValuation(valued,{gold:valuedGold,freeRefresh,composition,handSlots,retainedHand:retainedHand.total,acquisition:acquisition.total,gemPayout:gemPayout.total,heldGems:heldGems.total,combatQuality:combatQuality.total,knownSpellPayout:knownSpellPayout.total,aberrationPayout:aberrationPayout.total,bountyCast:bountyCast.total,bountyPrimary:bountyPrimary.total,chestResource:chestResource.total,shopRaceBuff:shopRaceBuff.total,conditionedOpportunity:conditionedOpportunity.total,
      prioritizeCurrentCombat:ctx.prioritizeCurrentCombat,
      ...(placement?{placement:placement.value}:{}),
      ...(this.experiment.placementObjective?{winCondition:routeBonus}:{})}):null;
    // Actual spendable money has the same owner in both scoring modes.
    // Candidate priors describe effects; the successor's balance prices fees,
    // refunds, sales and casts, including any observed cap or callback.
    const gold=_reqValueLedger().goldUtility(valuedGold);
    return {...(foundationValue?{foundationValuation:foundationValue}:{}),total:useTerminalLedger?foundationValue.total
      :valued.total+composition+handSlots+retainedHand.total+acquisition.total+gemPayout.total+heldGems.total+combatQuality.total+knownSpellPayout.total+aberrationPayout.total+bountyCast.total+bountyPrimary.total+chestResource.total+shopRaceBuff.total+saleConditionedOpportunity+freeRefresh+(gold??0),
      components:{...(linkedView.detail?{linkedDeploymentPrefix:linkedView.detail}:{}),tempo:value.tempo,growth:value.growth*value.growthHorizon,
        deityAsset:value.deityAsset,
        nextEndTurn:value.nextEndTurn,nextEndTurnDetail:value.nextEndTurnDetail,
        futureEndTurn:value.futureEndTurn,futureEndTurnDetail:value.futureEndTurnDetail,
        futureTurnStart:value.futureTurnStart,scheduledStartDetail:value.scheduledStartDetail,
        delayedGiftDetail:value.delayedGiftDetail,combatGiftDetail:value.combatGiftDetail,combatLeftGiftDetail:value.combatLeftGiftDetail,combatTimepieceDetail:value.combatTimepieceDetail,playedGiftDetail:value.playedGiftDetail,
        ...(value.combatSummonHeroPowers?.length?{combatSummonHeroPowers:value.combatSummonHeroPowers}:{}),
        endTurnResources:value.endTurnResources,endTurnCycleDetail:value.endTurnCycleDetail,
        economy:value.economy,gold,freeRefresh,combo:value.combo,risk:value.risk,localPotential:value.localPotential,
        conditionedOpportunity:conditionedOpportunity.total,conditionedOpportunityDetail:conditionedOpportunity,
        knownSpellPayout:knownSpellPayout.total,knownSpellPayoutDetail:knownSpellPayout,resourceUseAllocation,
        aberrationPayout:aberrationPayout.total,aberrationPayoutDetail:aberrationPayout,
        bountyPayoutDetail:bountyPayout,
        bountyCast:bountyCast.total,bountyCastDetail:bountyCast,
        bountyPrimary:bountyPrimary.total,bountyPrimaryDetail:bountyPrimary,
        chestResource:chestResource.total,chestResourceDetail:chestResource,
        heldGems:heldGems.total,heldGemsDetail:heldGems,
        combatQuality:combatQuality.total,combatQualityDetail:combatQuality,
        composition,handSlots,retainedHand:retainedHand.total,retainedHandDetail:retainedHand,acquisition:acquisition.total,acquisitionDetail:acquisition,gemPayout:gemPayout.total,gemPayoutDetail:gemPayout,shopRaceBuff:shopRaceBuff.total,shopRaceBuffDetail:shopRaceBuff,growthHorizon:value.growthHorizon,
        growthHorizonSource:value.growthHorizonSource,unknown:valuationUnknown,
        ...(placement?{placement:placement.value,placementExpected:placement.expectedPlacement,
          placementTop4:placement.top4Probability}:{}),
        ...(routeBonus?{winCondition:routeBonus}:{}),
        ...(value.endgameMechanisms?{endgameMechanisms:value.endgameMechanisms}:{})}};
  }

  // Comp guide is rebuilt when the upstream data object is replaced (hourly).
  compGuide() {
    if (!this.upstream || !this.cards) return null;
    if (this.compGuideSource !== this.upstream) {
      this.compGuideSource = this.upstream;
      try { this.compGuideCache = buildCompGuide(this.upstream, this.cards); } catch { this.compGuideCache = null; }
    }
    return this.compGuideCache;
  }

  // Discover: add the comp value a choice brings. Before a comp is committed
  // to, a card that points toward a strong comp gets a smaller nudge.
  applyCompToDiscover(ranked, choices, ctx) {
    // The choice evaluator already owns stats, mechanics and resource value.
    // Guide membership alone must not inflate a weak or unusable choice.
    return ranked;
  }

  updateCompSelection(ctx, state) {
    if(this.experiment.archetypeStrategy===false){
      this.compSelection={target:null,second:null,ranked:[]};this.compSelectionGame=state.gameId??null;return this.compSelection;
    }
    const gameId = state.gameId ?? null;
    const previous = this.compSelection && this.compSelectionGame === gameId ? this.compSelection.target?.comp.id : null;
    const commitEvidence = new Map((this.compositions || []).filter(c => c.legacyCompId)
      .map(c => [c.legacyCompId, c]));
    this.compSelection = selectComp(this.compGuide(), { board: ctx.board, hand: ctx.hand, shop: ctx.shop,
      shopSeen: state.shopSeen ? [...state.shopSeen] : [], availableRaces:ctx.availableRaces,
      cards: this.cards, previous, commitEvidence });
    this.compSelectionGame = gameId;
    return this.compSelection;
  }

  /**
   * 发现/饰品/任务等选择：随从按牌价值，饰品按平均名次，其它有统计用统计
   * @param choices [entity]
   */
  timewarpPowerValues(offers, snapshot, state) {
    const linked = offers.flatMap(offer => {
      const definition = this.card(offer.powerDbfId);
      return definition?.dbfId === offer.powerDbfId && definition.type === 'Hero_power'
        ? [{id:offer.entityId,cardId:definition.id}] : [];
    });
    if (!linked.length) return [];
    const ctx = this.context(snapshot,state);
    const comparison = require('./hero-power-selection').pickHeroPowerChoice(linked,ctx,this,
      { timewarpFutureFunding: snapshot.timewarpMarket?.active === true });
    return comparison?.candidates ?? [];
  }

  pickChoice(choices, snap, state, { specialHeroOffer = null } = {}) {
    const ctx = this.context(snap, state);
    const zerus=require('./season15/timewarped-zerus').rank(state,ctx,this,choices);
    if(zerus)return zerus;
    const mutation=_reqHeroChoiceOpener().rankZergMutation(choices,ctx,this,state,specialHeroOffer);
    if(mutation)return mutation;
    const darkDiscovery=require('./dark-discovery');
    const choiceScope=darkDiscovery.isGiftChoice(state.pendingChoice?.source)
      ?darkDiscovery.giftChoiceScope(state,state.pendingChoice):null;
    ctx.darkGiftOfferOrigin=darkDiscovery.offerOrigin(state,choiceScope);
    const giftSettlement=choiceScope&&require('./dark-gift-settlement');
    if(giftSettlement)giftSettlement.captureFixedStatGiftOffers(state,state.pendingChoice);
    // The input path supplies raw offered entities. Carry their actually
    // observed attachments just as context() does for owned board/hand rows;
    // an unknown future gift still supplies no attachment or extra payoff.
    choices=choices.map(e=>{
      if(!e||state.entities?.get(e.id)!==e||typeof state.enchantmentsOn!=='function')return e;
      const enchantments=state.enchantmentsOn(e.id);
      const offeredGift=darkDiscovery.offeredGiftCardId(state,e,choiceScope);
      return {...require('./tribal-battlecry').observeKeywordSource(e,state,id=>this.card(id)),enchantments,
        darkGift:darkDiscovery.observedGift(e,enchantments),
        ...(offeredGift?{darkGiftCardId:offeredGift}:{}),
        ...(giftSettlement&&giftSettlement.fixedStatGiftId(offeredGift)?{fixedStatGift:true,
          fixedStatGiftPreview:giftSettlement.fixedStatGiftPreview(state,{...e,darkGiftCardId:offeredGift})}:{})};
    });
    ctx.discoveryChooseBoth=require('./activation-spell-payout').choiceBothGrant(state,id=>this.card(id));
    ctx.discoveryHandScope=require('./triple-discovery-receipt').handMinionChoiceScope(state,id=>this.card(id));
    ctx.discoveryLifeOffers=require('./demon-play-growth').discoveryLifeOffers(ctx,state.pendingChoice,choices,this);
    const discoverGrowth=require('./hookfang-discovery').forChoice(state,state.pendingChoice,this.cards);
    if(discoverGrowth.status==='known'){
      ctx.discoveryGrowthProjection={board:discoverGrowth.nextState.board,hand:discoverGrowth.nextState.hand,expected:discoverGrowth.expected};
    }
    if(_reqHeroChoiceOpener().specFor(state.pendingChoice?.source,this.cards)?.policy==='shop')
      ctx.discoverDestination='shop';
    const flightIds = new Set(['BG20_HERO_283p_t1', 'BG20_HERO_283p_t2', 'BG20_HERO_283p_t3']);
    if (choices.length >= 2 && choices.every(choice => choice && flightIds.has(choice.cardId))) {
      // These are the observed Dungar flight choices. Compare only the
      // offered routes; the spell/minion identity is unknown until rewarded.
      const scores = choices.map(choice => {
        if (choice.cardId === 'BG20_HERO_283p_t1') return 0.7 + (ctx.health <= 15 ? 0.35 : 0);
        if (choice.cardId === 'BG20_HERO_283p_t2') return 0.65 + (ctx.gold <= 4 ? 0.15 : 0);
        return 0.5 + (ctx.tier >= 4 && ctx.health > 20 ? 0.4 : 0);
      });
      const index = scores.indexOf(Math.max(...scores));
      return {index, reason: '比较航线等待回合、当前血量与酒馆等级；奖励到账后重算'};
    }
    const construction=require('./putricide-construction').rankChoices(choices,ctx,this,state);
    if(construction)return construction;
    const invocation=require('./invocation-choice').rankInvocationChoices(choices,ctx,this,state);
    if(invocation)return invocation;
    const opponentGuess=require('./holmes-guess').rank(choices,state,id=>this.card(id));
    if(opponentGuess)return opponentGuess;
    const me = state.humanPlayer();
    const activeSecrets = me ? [...state.entities.values()]
      .filter(e => e.tags.CONTROLLER === me.playerId && e.tags.ZONE === 'SECRET')
      .map(e => e.cardId) : [];
    const secretChoice = rankSecretChoice(choices, ctx, activeSecrets,
      {state,cards:this.cards,deadline:Date.now()+SIM_BUDGET_MS});
    if (secretChoice) return secretChoice;
    const powerChoice=require('./hero-power-selection').pickHeroPowerChoice(choices,
      {...ctx,observationWatermark:state.parser?.lineNumber},this,{pendingChoice:state.pendingChoice});
    if(powerChoice)return powerChoice;
    if(this.experiment?.coreV5===true&&!choices.some(e=>e&&['BG31_880t','BG31_880t2'].includes(e.cardId))){
      return require('../core-v5/selector-and-order').pickChoiceV5(this,choices,snap,state,ctx);
    }
    let selectionFallbackCandidates=null;
    // Banner split choices have their own verified option semantics below.
    if (!choices.some(e => e && ['BG31_880t','BG31_880t2'].includes(e.cardId))) {
      const kind = choices.some(e=>e?.tags?.BACON_TRINKET
        ||_reqTrinketRuleValue().isTrinketDefinition(this.card(e?.cardId))) ? 'trinket' : 'discover';
      // A full trinket comparison can contain hold plus seven replacements.
      // These twice-per-game choices get one bounded second, independently of
      // the much more frequent 350ms recruit reranking budget.
      const choiceDeadline=Date.now()+(kind==='trinket'?1000:SIM_BUDGET_MS);
      const ranked = rankSelections({kind,choices,context:{...ctx,pendingChoice:state.pendingChoice,
        ...(kind==='discover'?{choiceSpellBudget:{deadline:choiceDeadline,now:Date.now}}:{}),
        ...(kind==='trinket'?{combatChoiceOpportunity:choice=>require('./combat-scorer').makeTrinketChoiceOpportunity({
          state,cards:this.cards,context:ctx,choice,deadline:choiceDeadline})}:{}),
        observationWatermark:state.parser?.lineNumber},stats:this.stats});
      if (kind==='trinket') this.applyBoxTrinketPrior(ranked, choices, ctx);
      if (kind==='discover') this.applyCompToDiscover(ranked, choices, ctx);
      const tiedWithoutEvidence = kind==='discover'&&ranked.length>1
        &&ranked.every(candidate=>Math.abs(candidate.total-ranked[0].total)<1e-6)
        &&ranked.every(candidate=>candidate.estimatedPlacement==null&&candidate.componentGain===0
          &&candidate.triplePotential===0&&(ctx.discoverDestination==='shop'
            ?candidate.shopAcquisition?.conditionalPurchaseDelta===0:candidate.deltaTotal===0));
      if (ranked.length&&!tiedWithoutEvidence)
        return {index:ranked[0].index,reason:ranked[0].reasons.join('；'),candidates:ranked};
      // Unknown discover options can collapse V2's full-board marginal score
      // to zero for every card. In that exact no-evidence tie, retain V1's
      // printed-stat/card-impact comparison instead of choosing by hash.
      if (tiedWithoutEvidence) selectionFallbackCandidates=ranked.map(candidate=>{
        const entity=choices[candidate.index];
        return {...candidate,score:this.isMinionCard(entity)&&candidate.deploymentCapability?.available!==false?this.cardValue(entity,ctx):candidate.total,
          reasons:[...candidate.reasons,'V2评分无区分度，使用V1卡牌评分作兜底']};
      });
    }
    let best = 0;
    let bestScore = -Infinity;
    let bestReason = null;
    choices.forEach((e, i) => {
      if (!e) return;
      let score = 0;
      let reason = null;
      const trinket = this.stats ? this.stats.trinketPlacement(e.cardId) : null;
      if (e.tags.BACON_TRINKET || trinket != null) score = trinket != null ? (4.5 - trinket) * 2 : 0;
      else if (this.isMinionCard(e)) score = selectionFallbackCandidates?.find(c=>c.index===i)?.score??this.cardValue(e, ctx);
      else if (e.cardId === 'BG31_880t' || e.cardId === 'BG31_880t2') {
        const card = this.card(e.cardId);
        const tags = card && card.tags || {};
        const attack = Number(tags.TAG_SCRIPT_DATA_NUM_1 || tags.TAG_SCRIPT_DATA_NUM_3 || 0);
        const health = Number(tags.TAG_SCRIPT_DATA_NUM_2 || tags.TAG_SCRIPT_DATA_NUM_4 || 0);
        // The banner offers the same four total stats split as +3/+1 or +1/+3.
        // Favor extra health in later rounds and when the player is under pressure.
        const healthWeight = ctx.health <= 20 ? 1.45 : (ctx.round >= 7 ? 1.25 : 0.95);
        score = attack + health * healthWeight;
        reason = `旗帜强化 +${attack}/+${health}`;
      }
      else {
        const impact = this.stats ? this.stats.cardImpact(e.cardId, ctx.round) : null;
        score = impact != null ? impact * 2 : 0;
      }
      if (score > bestScore) {
        bestScore = score;
        best = i;
        bestReason = reason;
      }
    });
    const fallbackChoice=selectionFallbackCandidates?.find(c=>c.index===best);
    if(fallbackChoice?.deploymentCapability?.timeFits===false)
      bestReason='剩余时间不足以上场，本次按入手保留比较';
    return { index: best, reason: bestReason || `评分 ${bestScore.toFixed(2)}`,
      ...(selectionFallbackCandidates?{candidates:selectionFallbackCandidates}: {}) };
  }

  /**
   * 招募阶段下一步
   * @param legal legalActions() 的结果
   * @param positioning 可选，站位优化给出的目标顺序（entityId 数组）
   * @returns 动作或 null（本回合没事可做了）
   */
  nextRecruitAction(snap, state, legal, positioning = null, previousCombat = null) {
    return require('../data/memory-game-binding').withReadScope(state,
      ()=>this._nextRecruitAction(snap,state,legal,positioning,previousCombat));
  }

  _nextRecruitAction(snap, state, legal, positioning = null, previousCombat = null) {
    this.foundationPrimitiveEvidence=null;
    this.endTurnForecastScope=_reqBoardValue().beginEndTurnForecastScope(this,{
      gameId:state.gameId,turn:snap.turn,cards:this.cards});
    const sharedObsDigests=new WeakMap();
    if(this.endTurnForecastScope)this.endTurnForecastScope.obsDigests??=sharedObsDigests;
    if (this.turnMemo.turn !== snap.turn) {
      this.activationAttempts.clear(); this.activationBlocked.clear();
      this.activationStates.clear();
    }
    const foundation=require('./foundation-config').foundationConfig(this.foundationUpgrade);
    const foundationClock=this.plannerClock||(()=>require('perf_hooks').performance.now()),
      foundationBudgeted=this.experiment.engineLifecycle===true||Object.entries(foundation).some(([k,v])=>k!=='trace'&&v!=='off'),
      generationBudget=foundationBudgeted?_reqDecisionBudget().preparationBudget({
        remainingMs:snap.recruitRemainingMs,timeAssumed:snap.recruitTimeAssumed===true,now:foundationClock}):null;
    if(foundation.stateSemantics==='on'&&(!Number.isInteger(snap.capacityRules?.boardMax)||!Number.isInteger(snap.capacityRules?.handMax)||!snap.capacityRules?.rulesVersion)){
      this.lastDecisionAudit={foundationBlocked:['MISSING_FACT'],missingFields:['verified-capacity-rules']};return null;
    }
    const ctx = this.context(snap,state);
    // Reuse this decision's observed rows; buttons outside those rosters are
    // projected once through the same current entity reader.
    const currentEntity=currentEntityLookup(state,ctx);
    const executionObligation=snap.executionObligation;
    const knownContinuation=snap.knownContinuation&&snap.knownContinuation.gameId===state.gameId
      &&snap.knownContinuation.turn===snap.turn&&snap.knownContinuation.ownerPlayerId===ctx.playerId
      ?{sourceActionAttemptId:snap.knownContinuation.sourceActionAttemptId,
        steps:snap.knownContinuation.steps.map(step=>Object.fromEntries(
          ['kind','entityId','cardId','buyerId','target','position','subOptionIndex','subOptionCardId'].filter(key=>Object.hasOwn(step,key)).map(key=>[key,step[key]])))}:null;
    if(executionObligation&&executionObligation.gameId===state.gameId&&executionObligation.turn===snap.turn
      &&executionObligation.ownerPlayerId===ctx.playerId
      &&Number.isSafeInteger(executionObligation.minimumBoardSize)
      &&executionObligation.minimumBoardSize>ctx.board.length
      &&executionObligation.minimumBoardSize<=(snap.capacityRules?.boardMax||BOARD_MAX))
      ctx.requiredBoardSize=executionObligation.minimumBoardSize;
    ctx.observedPurchaseLegalCount=legal.filter(a=>a.kind==='buy').length;
    const purchaseGuard=_reqHealthPurchase().guard({brain:this,ctx,state,legal});
    legal=purchaseGuard.actions;ctx.purchaseResourceChecks=purchaseGuard.checks;
    ctx.observedRefreshLegalCount=legal.filter(a=>a.kind==='refresh').length;
    const refreshHealthGuard=_reqHealthCost().guardRefreshActions({brain:this,ctx,state,legal});
    legal=refreshHealthGuard.actions;
    ctx.refreshHealthChecks=refreshHealthGuard.checks;
    ctx.legal=legal;
    const observedWindow=observedGrowthWindow(ctx.health,previousCombat);
    if(observedWindow!=null){
      ctx.survivalTurns=observedWindow;
      ctx.growthWindowSource='recent-damage-estimate';
    }
    if(this.experiment.sevenPillars){
      ctx.counterThreats=this.experiment.opponentCounters!==false?require('./opponent-counter').observeThreats(snap):null;
      ctx.sevenPillars=true;this.sevenAdmissions=[];
    }
    if(this.experiment?.coreV5===true){
      return require('../core-v5/engine-v5').nextRecruitActionV5(this,snap,state,legal,ctx,previousCombat,generationBudget,knownContinuation);
    }
    const remainingForInput=snap.recruitRemainingMs;
    const shortestRecruitInput=Number.isFinite(remainingForInput)&&snap.recruitTimeAssumed!==true?
      Math.min(...['play','buy','sell','activate','heroPower','techUp','darkGift','refresh','move','freeze']
        .map(kind=>this.actionDuration(kind)),...legal.map(a=>this.actionDuration(a))):Infinity;
    // One physical input fits and nothing can be bought now. Price current
    // hand uses before sampling the shop or computing replacement marginals.
    const singleHeldInput=foundationBudgeted&&snap.recruitTimeAssumed!==true
      &&remainingForInput>=this.actionDuration('play')+600
      &&remainingForInput<2*shortestRecruitInput+600&&ctx.board.length===ctx.boardMax
      &&ctx.requiredBoardSize==null
      &&!legal.some(a=>['buy','techUp','activate','heroPower','darkGift'].includes(a.kind))
      &&legal.some(a=>a.kind==='play'&&ctx.hand.some(e=>e.id===a.entityId&&e.tags.COST===0
        &&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)));
    if(this.experiment.engineLifecycle){ctx.remainingMs=snap.recruitRemainingMs;ctx.engineLifecycle=true;}
    if(ctx.sevenPillars){
      ctx.fundingPotential=this.experiment.financedCore!==false?ctx.board.filter(e=>legal.some(a=>a.kind==='sell'&&a.entityId===e.id))
        .reduce((n,e)=>n+Math.max(0,Number.isFinite(e.tags?.BACON_SELL_VALUE)?e.tags.BACON_SELL_VALUE:1),0):0;
      ctx.knownHeroIncome=this.experiment.heroPlanning!==false
        ?_reqHeroResourcePlan().knownHeroIncome({ctx,state,legal,cards:this.cards}):null;
      ctx.fundingPotential+=ctx.knownHeroIncome?.gain||0;
    }
    const upgradeIncome=require('./upgrade-refund'),upgradeTerms=upgradeIncome.terms(ctx,state);
    const paymentPrefixes=new Map(),spendTrinket=require('./spend-trinket-model'),
      spendTrinketOptions={cards:this.cards,enabled:this.experiment.yearSpendTrinketModel!==false};
    const projectLiveSpendPayment=(action,cost,{forComparison=false}={})=>{
      if(!action||!['techUp','refresh'].includes(action.kind)||!Number.isSafeInteger(cost)||cost<=0)return null;
      const payment={action,cost},cardFor=id=>this.card(id);
      if(require('./spend-bounty').inspect(ctx,cost,cardFor).status==='none'
        &&_reqSpendChest().inspect(ctx,cost,cardFor).status==='none'){
        if(!spendTrinketOptions.enabled||action.spendTrinketExpected?.nativeStats&&!forComparison)return null;
        if(spendTrinket.inspectSpendTrinket(ctx,payment,spendTrinketOptions).status==='not-applicable'
          &&spendTrinket.inspectSpellbook(ctx,payment,spendTrinketOptions).status==='none'
          &&spendTrinket.inspectReplacement(ctx,payment,spendTrinketOptions).status==='none')return null;
      }
      const key=JSON.stringify(require('./spend-bounty').actionIdentity(action));
      if(!paymentPrefixes.has(key)){
        const afterGold=action.kind==='techUp'
          ?goldAfterUpgrade(ctx.gold,cost,upgradeTerms.refund,upgradeTerms.capacity):ctx.gold-cost;
        const candidate=action.kind==='refresh'
          ?{...payment,terminal:true,modelBoundary:'new-shop-unknown',apply:draft=>{draft.shop=[];}}
          :{...payment,gainGold:Math.max(0,afterGold-(ctx.gold-cost)),apply:draft=>{draft.tier=ctx.tier+1;}};
        paymentPrefixes.set(key,_reqEffectTransition().applyCandidateTransition(ctx,candidate,{
          strict:true,cards:this.cards,
          yearAutomaticTriggerBoundaries:this.experiment.yearAutomaticTriggerBoundaries!==false,
          yearAutomaticCounterModel:this.experiment.yearAutomaticCounterModel!==false,
          yearSpendTrinketModel:this.experiment.yearSpendTrinketModel!==false,
          yearPlayedCardGrowthModel:this.experiment.yearPlayedCardGrowthModel!==false,
          yearBattlecryHistoryModel:this.experiment.yearBattlecryHistoryModel!==false}));
      }
      return paymentPrefixes.get(key);
    };
    const bindLiveSpendAction=action=>{
      if(action?.kind==='play')action=require('./weaver-play-growth').bind(ctx,action,this.cards);
      if(action?.kind==='play')action=require('./played-card-growth-model').bindPlayedCardGrowthAction(ctx,{action},
        {cards:this.cards,enabled:this.experiment.yearPlayedCardGrowthModel!==false});
      if(action?.kind==='play')action=require('./battlecry-history-model').bindBattlecryHistoryAction(ctx,{action},
        {cards:this.cards,enabled:this.experiment.yearBattlecryHistoryModel!==false});
      if(!action)return action;
      if(action.kind==='play'){
        const quality=require('./board-entry').qualityAuraEntryExpected(ctx,action,id=>this.card(id));
        if(quality)action={...action,qualityAuraEntryExpected:quality};
      }
      if(!action.battlecryCallbacksExpected&&['play','activate'].includes(action.kind)
        &&[...ctx.board,...ctx.hand,...(ctx.trinkets||[])].some(e=>require('./sdk-end-turn').callbackIds.has(e.cardId))){
        const event=(action.kind==='play'?ctx.hand:ctx.board).find(e=>e.id===(action.kind==='play'?action.entityId:action.target));
        if(this.card(event?.cardId)?.mechanics?.includes('BATTLECRY')){
          const selected=candidates.find(c=>c.action.kind===action.kind&&c.action.entityId===action.entityId
            &&(c.action.target??null)===(action.target??null));
          if(selected){const prefix=_reqEffectTransition().applyCandidateTransition(ctx,selected,{strict:true,cards:this.cards});
            if(prefix.battlecryCallbacksExpected)action={...action,battlecryCallbacksExpected:prefix.battlecryCallbacksExpected};}
        }
      }
      const entity=currentEntity(action.entityId);
      const cost=action.kind==='buy'
        ?this.buyCost(state,action)
        :action.kind==='activate'?activationRuntime(entity)?.cost
          :action.healthRefreshExpected?.paid?0:entity?.tags?.COST;
      if(action.kind==='techUp'){
        const quote=upgradeIncome.buttonExpectation(ctx,action);
        if(quote)action={...action,upgradeButtonExpected:quote};
        if(Number.isSafeInteger(cost)&&upgradeTerms.refund)
          action={...action,upgradeRefundExpected:upgradeIncome.expectation(ctx,action,cost,upgradeTerms)};
      }
      if(!Number.isSafeInteger(cost)||cost<=0)return action;
      if(spendTrinketOptions.enabled)
        action=spendTrinket.bindSpendTrinketAction(ctx,{action,cost},spendTrinketOptions);
      const prefix=projectLiveSpendPayment(action,cost);
      return prefix?.spendBountyExpected||prefix?.spendChestExpected||prefix?.spendTrinketExpected?{...action,
        ...(prefix.spendTrinketExpected?{spendTrinketExpected:prefix.spendTrinketExpected}:{}),
        ...(prefix.spendBountyExpected?{spendBountyExpected:structuredClone(prefix.spendBountyExpected)}:{}),
        ...(prefix.spendChestExpected?{spendChestExpected:structuredClone(prefix.spendChestExpected)}:{}),
        ...(prefix.consumeOutcomeReceipts?{consumeOutcomeReceipts:structuredClone(prefix.consumeOutcomeReceipts)}:{}),
        ...(prefix.resourceGrowthExpected?{resourceGrowthExpected:structuredClone(prefix.resourceGrowthExpected)}:{})}:action;
    };
    const recruitGrowth={gameId:state.gameId,round:snap.round,turn:snap.turn,playerId:ctx.playerId,
      board:ctx.board,trinkets:ctx.trinkets,bloodGemStats:ctx.bloodGemStats,clientBuild:ctx.clientBuild,mode:ctx.mode};
    if(this.lastRecruitGrowthState?.round!==snap.round){
      const observation=require('./combat-growth').observeRetainedGrowth(this.lastRecruitGrowthState,recruitGrowth,state.lastCombat);
      if(observation)this.lastRetainedGrowthObservation=observation;
    }
    this.lastRecruitGrowthState=structuredClone(recruitGrowth);
    const playSources={},countCurrentPlays=(kind,predicate)=>{
      const actions=legal.filter(a=>a.kind==='play'&&predicate(a));
      playSources[kind]=actions.flatMap(a=>{const e=ctx.hand.find(e=>e.id===a.entityId);
        return e?[{entityId:e.id,cardId:e.cardId}]:[];});
      return playSources[kind].length;
    };
    const activationSources={},countCurrentActivations=(kind,predicate)=>{
      const sources=new Map();
      for(const action of legal.filter(a=>a.kind==='activate'&&predicate(a))){
        const e=ctx.board.find(e=>e.id===action.entityId);if(!e)continue;
        const old=sources.get(e.id);
        sources.set(e.id,{entityId:e.id,cardId:e.cardId,handTargets:[...new Set([...(old?.handTargets||[]),
          ...(action.targets||[]).filter(id=>ctx.hand.some(e=>e.id===id))])]});
      }
      activationSources[kind]=[...sources.values()];return sources.size;
    };
    const archetypes=this.experiment.archetypeStrategy!==false;
    const spellInvestmentRelevant=archetypes||[ctx.board,ctx.hand,ctx.shop]
      .some(row=>row.some(entity=>baseCard(entity.cardId)==='BG28_707'));
    const isTavernSpell=entity=>require('./spell-trigger-source').spellTriggerSource(entity,id=>this.card(id))==='tavern';
    ctx.opportunities = {
      playSources,activationSources,
      discard: countCurrentActivations('discard',a=>(a.targets||[]).some(id=>ctx.hand.some(e=>e.id===id))),
      discardSource: countCurrentActivations('discardSource',a=>baseCard(state.entities.get(a.entityId)?.cardId)==='BG36_311'
        &&(a.targets||[]).some(id=>ctx.hand.some(e=>e.id===id))),
      playDemon: countCurrentPlays('playDemon',a=>this.races(state.entities.get(a.entityId)?.cardId).includes('DEMON')),
      consume: countCurrentActivations('consume',a=>baseCard(state.entities.get(a.entityId)?.cardId)==='BG36_503'),
      shopGrowth: legal.filter(a=>a.kind==='play' && ctx.hand.some(e=>e.id===a.entityId
        && ['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE))
        && (a.targets||[]).some(id=>ctx.board.some(e=>e.id===id && baseCard(e.cardId)==='BG36_762'))).length,
      playMurloc: countCurrentPlays('playMurloc',a=>baseCard(state.entities.get(a.entityId)?.cardId)!=='BG26_137'
        && this.races(state.entities.get(a.entityId)?.cardId).includes('MURLOC')),
      playElemental: countCurrentPlays('playElemental',a=>{
        if(ctx.board.length>=BOARD_MAX)return false;
        const e=ctx.hand.find(card=>card.id===a.entityId);
        return e?.tags.CARDTYPE==='MINION' && baseCard(e.cardId)!=='BG32_846'
          && this.races(e.cardId).some(race=>race==='ELEMENTAL'||race==='ALL')
          && EFFECT_PROFILES[e.cardId]?.executionReady!==false
          && chooseTarget({cardId:e.cardId,sourceEntity:e,targets:a.targets,ctx,brain:this}).supported;
      }),
      playMech: countCurrentPlays('playMech',a=>{
        const e=ctx.hand.find(card=>card.id===a.entityId);
        if(e?.tags.CARDTYPE!=='MINION'||baseCard(e.cardId)==='BG31_177'
          ||!this.races(e.cardId).some(race=>race==='MECH'||race==='ALL')
          ||EFFECT_PROFILES[e.cardId]?.executionReady===false)return false;
        const magnetic=_reqMagneticEffects().magneticDefinition(this.card(e.cardId));
        if(ctx.board.length>=BOARD_MAX&&!magnetic)return false;
        return chooseTarget({cardId:e.cardId,sourceEntity:e,targets:a.targets,ctx,brain:this}).supported;
      }),
      magneticHost: legal.filter(a=>{
        if(a.kind!=='play')return false;
        const e=ctx.hand.find(card=>card.id===a.entityId);
        return e?.tags.CARDTYPE==='MINION'
          && _reqMagneticEffects().magneticDefinition(this.card(e.cardId))
          && !(a.targets||[]).length&&_reqMagneticMerge().observedMagneticHosts(ctx.board,ctx.playerId,
            {ctx,cardFor:id=>this.card(id)}).length>0
          && EFFECT_PROFILES[e.cardId]?.executionReady!==false
          && chooseTarget({cardId:e.cardId,sourceEntity:e,targets:a.targets,ctx,brain:this}).supported;
      }).length,
      dragonBattlecry: countCurrentPlays('dragonBattlecry',a=>{
        if(ctx.board.length>=BOARD_MAX)return false;
        const e=ctx.hand.find(card=>card.id===a.entityId);
        return e?.tags.CARDTYPE==='MINION'
          && (e.tags.BATTLECRY===1||this.card(e.cardId)?.mechanics?.includes('BATTLECRY'))
          && EFFECT_PROFILES[e.cardId]?.executionReady!==false
          && chooseTarget({cardId:e.cardId,sourceEntity:e,targets:a.targets,ctx,brain:this}).supported;
      }),
      dragonWhelpSource: legal.filter(a=>{
        if(a.kind!=='activate'||ctx.hand.length>=(ctx.handMax??HAND_MAX))return false;
        const e=ctx.board.find(card=>card.id===a.entityId);
        if(baseCard(e?.cardId)!=='BG36_240')return false;
        const cost=activationRuntime(e)?.cost;
        return Number.isFinite(cost)&&cost<=ctx.gold;
      }).length,
      castMurloc: legal.filter(a=>a.kind==='play' && ctx.hand.some(e=>e.id===a.entityId
        && ['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE))
        && (a.targets||[]).some(id=>ctx.board.some(e=>e.id===id && this.races(e.cardId).includes('MURLOC')))).length,
      chooseOne: legal.filter(a=>a.kind==='play' && ctx.hand.some(e=>e.id===a.entityId
        && (this.card(e.cardId)?.mechanics||[]).includes('CHOOSE_ONE'))).length,
      butcher: countCurrentPlays('butcher',a=>state.entities.get(a.entityId)?.cardId==='BG28_604'),
      // A tavern spell only powers a shop-scaling engine when it is actually
      // castable now or a legal, affordable purchase with a modeled payoff.
      castableTavernSpellIds: legal.filter(a=>a.kind==='play').filter(a=>{
        const e=ctx.hand.find(card=>card.id===a.entityId);
        return isTavernSpell(e)
          && chooseTarget({cardId:e.cardId,sourceEntity:e,targets:a.targets,ctx,brain:this}).supported;
      }).map(a=>a.entityId),
      buyableTavernSpells: spellInvestmentRelevant?legal.filter(a=>a.kind==='buy').flatMap(a=>{
        const e=ctx.shop.find(card=>card.id===a.entityId);
        if(!isTavernSpell(e))return [];
        const cost=this.buyCost(state,a);
        return Number.isFinite(cost)&&cost<=ctx.gold
          &&assessSpellPurchase(e,ctx,this,cost).worth?[{entityId:e.id,cost}]:[];
      }):[],
      minionBuyCost: this.buyCost(state),
    };
    const previousComposition=archetypes?this.compositions[0]:null;
    let preferredRouteId=null;
    const engineSnapshot={gameId:state.gameId,rulesVersion:require('./growth-loop').growthRulesIdentity(snap,ctx),round:snap.round,
      health:ctx.health,gold:ctx.gold,board:ctx.board,hand:ctx.hand,shop:ctx.shop};
    if(!archetypes){
      this.compositions=[];this.routeCommitment=null;this.pendingRouteProposal=null;
      this.sevenRouteProposal={accepted:false,reason:'archetype-strategy-disabled',offers:[],rulesVersion:engineSnapshot.rulesVersion};
    }else if(this.experiment.sevenPillars){
      const routes=rankCompositions({...ctx,previousComposition,routeLimit:40});
      const module=require('../strategy-v4/seven-route-proposal');
      const proposalsEnabled=require('../strategy-v4/release-profile').runtimeRouteProposals(this.experiment, undefined,
        {llmEnabled:this.llmEnabled===true,shadow:this.llmShadow===true});
      const consumed=proposalsEnabled?module.consumeProposal(this.pendingRouteProposal,
        {...engineSnapshot,revision:state.parser.options.seq},[...ctx.board,...ctx.hand,...ctx.shop]):{accepted:false,reason:'disabled'};
      this.pendingRouteProposal=null;
      preferredRouteId=consumed.accepted?consumed.routeId:null;
      this.compositions=module.selectRoutePortfolio(routes,{preferredRoute:consumed.accepted?consumed.routeId:null,limit:5});
      this.sevenRouteProposal={...consumed,offers:proposalsEnabled?module.proposalOffers(routes,[...ctx.hand,...ctx.shop]):[],rulesVersion:engineSnapshot.rulesVersion};
    }else this.compositions=rankCompositions({...ctx,previousComposition});
    let engineUpdate=this.experiment.engineLifecycle
      ?require('./engine-lifecycle').advanceEngineIntent(this.engineIntent,engineSnapshot,this.compositions):null;
    if(engineUpdate)this.engineIntent=engineUpdate.intent;
    const comp = this.updateCompSelection(ctx, state);
    // A bounded critique from the previous decision applies to at most the
    // current and next turn. It never adds actions; it only reweights families.
    const critiquePrior=this.critiquePrior&&this.critiquePrior.gameId===state.gameId
      &&Number.isInteger(this.critiquePrior.turn)&&snap.turn-this.critiquePrior.turn<=1
      ?this.critiquePrior:null;
    this.currentCritiquePrior=critiquePrior;
    if(critiquePrior)ctx.critiqueWeights=critiquePrior.weights;
    // Route-first: derive the committed win condition before candidates are
    // generated, then let the planner and the candidate builder advance it.
    if(archetypes&&(this.experiment.placementObjective||this.experiment.routeFirst||this.llmEnabled===true)){
      this.winCondition=require('./win-condition').deriveWinCondition(this.compositions,preferredRouteId);
      if(this.winCondition)ctx.winCondition=this.winCondition;
    }else this.winCondition=null;
    if(this.experiment.placementObjective)ctx.opponentPower=(snap.opponents||[]).filter(o=>!o.dead)
      .reduce((max,o)=>Math.max(max,Number(o.maxStat)||0),0);
    const decisionValuation={};
    decisionValuation.purchaseValueScope=this.purchaseValueScope(ctx,null,decisionValuation);
    if(!singleHeldInput)this.observeShop(ctx,state,decisionValuation.purchaseValueScope);
    const memoBefore = { ...this.turnMemo }, freezeBefore = this.freezePlan;
    // Keep proven target handling / freeze accounting as fallback while all
    // spending actions now compete in a single bounded turn search.
    const reliableCombat = previousCombat && (foundation.valueLedger==='on'?require('./combat-quality').currentAbsoluteOdds(previousCombat.odds,{gameId:state.gameId,turn:snap.turn}):previousCombat.odds?.quality?.usable === true)
      ? previousCombat : previousCombat ? { ...previousCombat, odds: null } : null;
    let fallback=null;
    if(singleHeldInput){
      if(this.turnMemo.turn!==snap.turn)this.turnMemo={turn:snap.turn,refreshes:0,froze:false,moves:0};
      ctx.survivalRisk=_reqSurvivalRisk().survivalRisk({health:ctx.rawHealth??ctx.health,
        armor:ctx.rawHealth==null?0:ctx.armor,previousCombat:reliableCombat,round:snap.round,gameId:state.gameId});
      this.lastDecisionAudit={round:ctx.round,tier:ctx.tier,gold:ctx.gold,boardSize:ctx.board.length,handSize:ctx.hand.length,
        legalCounts:Object.fromEntries(['buy','sell','play','techUp','heroPower','darkGift','refresh']
          .map(kind=>[kind,legal.filter(a=>a.kind===kind).length])),
        closingPreparation:{scope:'one-observed-input',shopSamplingDeferred:true}};
    }else fallback=this.legacyRecruitAction(snap,state,legal,positioning,reliableCombat,ctx,decisionValuation,currentEntity,generationBudget);
    // The upgrade branch can return before the ordinary planner finishes.
    // Give both branches the same current composition and board evidence so
    // the online choice never sees an empty route list solely due to timing.
    if (this.lastDecisionAudit) {
      const forecastScope=this.endTurnForecastScope;
      this.lastDecisionAudit.nativeForecastReuse={scope:'same-turn-identical-fixed-native-input',maxEntries:512,
        reusedTurnCache:forecastScope.reusedTurnCache,
        get hits(){return forecastScope.hits;},get misses(){return forecastScope.misses;}};
      this.lastDecisionAudit.compositions=this.compositions;
      this.lastDecisionAudit.compTarget=comp.target?{id:comp.target.comp.id,progress:Number(comp.target.progress.toFixed(2)),
        strength:Number(comp.target.comp.strength.toFixed(2)),second:comp.second?.comp.id??null}:null;
      // This diagnostic consumes the current value, not a removal valuation
      // for every board and hand entity. Route/search comparisons own those.
      if(!singleHeldInput)this.lastDecisionAudit.boardValue=decisionValuation.current??evaluateBoardValue(ctx.board,ctx);
      if(engineUpdate)this.lastDecisionAudit.engineLifecycle=engineUpdate;
      if(this.experiment.sevenPillars){this.lastDecisionAudit.sevenPillars={enabled:true,proposal:this.sevenRouteProposal};
        this.lastDecisionAudit.counterThreats=ctx.counterThreats;}
    }
    const memoAfter = { ...this.turnMemo }, freezeAfter = this.freezePlan;
    let candidates = buildRecruitCandidates({brain:this,ctx,state,legal,fallback,previousCombat:reliableCombat,forecastBudget:generationBudget,boardKeepRows:decisionValuation.rows,purchaseValueScope:decisionValuation.purchaseValueScope,skipBlockedPurchases:singleHeldInput});
    const candidatePreparation=generationBudget?.finish()??null;
    if(this.lastDecisionAudit&&candidatePreparation)this.lastDecisionAudit.candidateGeneration={...candidatePreparation,
      candidates:candidates.length,scope:'current native generation; same elapsed decision window as search'};
    const candidateGenerationDiagnostics=candidates.generationDiagnostics||[];
    if(archetypes&&this.experiment.localGuideStrategies!==false){
      candidates=require('./guide-strategy').annotateGuideCandidates(candidates,ctx);
      if(this.lastDecisionAudit)this.lastDecisionAudit.localGuides={source:'offline-versioned-guides',
        routes:this.compositions.filter(r=>r.source==='local-guide'),
        admitted:candidates.filter(c=>c.action.guideRouteIds?.length).map(c=>({action:c.action,
          routes:c.action.guideRouteIds,verifiedGrowth:0}))};
      if(this.lastDecisionAudit){
       const knowledge=_reqLocalBoxKnowledge();
       this.lastDecisionAudit.localKnowledge={get summary(){return knowledge.knowledgeSummary();},
        lobby:ctx.observedPool?.sameGameBound===true&&ctx.observedPool.binding?.gameId===state.gameId
         ?{status:'confirmed',gameId:state.gameId,present:ctx.observedPool.activeMinionTypes.filter(r=>r!=='ALL'),
          absent:[],source:'same-game-hdt-pool',poolObservationId:ctx.observedPool.id}:null,
        routes:this.compositions.filter(r=>r.source==='local-guide').map(r=>({id:r.id,name:r.name,phase:r.phase,
         statisticPrior:r.statisticPrior,racePrior:r.racePrior,coverage:r.coverage,
         available:r.available,score:r.evidenceScore,ownedCore:r.ownedCore,missingCore:r.missingCore,
         missingAxes:r.missingAxes,strategyScores:r.strategyScores,resources:r.resources,reasons:r.reasons,exitReasons:r.exitReasons})),
        relations:knowledge.visibleRelations(ctx),coreMarkers:knowledge.coarseCoreEvidence(ctx),
        retainedGrowth:this.lastRetainedGrowthObservation&&this.lastRetainedGrowthObservation.gameId===state.gameId&&this.lastRetainedGrowthObservation.round===snap.round?this.lastRetainedGrowthObservation:null,
        resourceGrowth:this.lastResourceObservation&&this.lastResourceObservation.gameId===state.gameId&&this.lastResourceObservation.round===snap.round?this.lastResourceObservation:null,
        observedGrowth:this.growthLoopIntent?.gameId===state.gameId&&this.growthLoopIntent?.lastObservation?.round===snap.round
         ?{...this.growthLoopIntent.lastObservation,gameId:state.gameId}:null};
      }
    }
    const currentRandomRecipients=c=>c.action.guideSpellExpected?.tribalRecipients?.selectionMode==='unobserved-subset';
    const stockSpellCasts=ctx.board.length===ctx.boardMax
      ?[..._reqTurnPlanner().currentShopCasts(candidates,ctx,this.cards)]:[];
    const knownBoardCasts=new Map();
    for(const {cast,gain} of stockSpellCasts)if(gain>0)
      knownBoardCasts.set(cast.handEntity,Math.min(knownBoardCasts.get(cast.handEntity)??Infinity,cast.durationMs));
    const cashoutBaseline=decisionValuation.current??this.lastDecisionAudit?.boardValue;
    const cashout=this.experiment.sevenPillars===true&&!singleHeldInput
      ?_reqTurnCashout().cashoutBudget({ctx:{...ctx,...snap.capacityRules},candidates,legal,cards:this.cards,
        forecastBudget:generationBudget,
        baseline:cashoutBaseline?.tempo,endTurnCycle:cashoutBaseline?.endTurnCycleDetail,
        evaluate:(board,context)=>_reqBoardValue().evaluateBoardTempo(board,this.evaluationContext(context)),
        durationFor:kind=>this.actionDuration(kind),now:this.plannerClock}) : {active:false};
    if(cashout.active){
      // A reserved held spell must compete with a payable shop cast that
      // fits on its own. The planner prices the whole buy/cast transition.
      const alternativeBuys=candidates.filter(c=>c.action.kind==='buy'&&Number.isFinite(c.cost)&&c.cost<=ctx.gold
        &&c.durationMs+knownBoardCasts.get(c.addHand?.id)+600<=ctx.recruitRemainingMs
        &&legal.some(a=>_reqActions().matchesLegalAction(c.action,a))).map(c=>c.action);
      cashout.comparisonActions.push(...alternativeBuys);
      cashout.firstActions.push(...alternativeBuys);
      candidates=candidates.filter(candidate=>candidate.action.kind!=='refresh');
    }
    if(this.lastDecisionAudit){
      this.lastDecisionAudit.turnCashout=cashout;
      this.lastDecisionAudit.economyInvestments=candidates.filter(c=>c.investment)
        .map(c=>({kind:c.action.kind,entityId:c.action.entityId,target:c.action.target??null,...c.investment}));
    }
    if(this.experiment.sevenPillars&&this.experiment.heroPlanning!==false&&this.lastDecisionAudit)
      this.lastDecisionAudit.heroResourcePlan=_reqHeroResourcePlan().heroResourceAudit({powers:ctx.heroPowers,
        legal,candidates,gold:ctx.gold,cards:this.cards,ctx});
    if(this.foundationUpgrade.trace)this.foundationPrimitiveEvidence=candidates.map(c=>({action:{...c.action},cost:c.cost,terminal:!!c.terminal,modelBoundary:c.modelBoundary??null}));
    const reserved = this.lastDecisionAudit?.frozenPurchaseIntent;
    // A pair is an asset at risk, not a reason to hide a sale from search.
    // Compare the complete replacement, then apply the final sale guard.
    const pairSalePrechecks=legal.filter(action=>action.kind==='sell'
      &&this.breaksProtectedPair(ctx.board.find(e=>e.id===action.entityId),ctx))
      .map(action=>({entityId:action.entityId,cardId:ctx.board.find(e=>e.id===action.entityId).cardId,
        reason:'pair-at-risk-compare-complete-plan'}));
    // These are invariant parts of the final sale guard, known before search.
    // Exclude only current FIRST sales: later projected recycling still uses
    // every original candidate and is revalidated on the next observed state.
    let rankedSales=null;
    const rankedFirstSales=()=>rankedSales??=(legal.some(action=>action.kind==='sell')
      ?(decisionValuation.rows??this.boardKeepRows(ctx,decisionValuation)).map(row=>({...row,
        investment:this.boardInvestment(row.entity)})).sort((a,b)=>a.keep-b.keep):[]);
    const saleGrowth=require('./baller-sale-effect'),
      saleContext={state,entities:state.entities,playerId:ctx.playerId,gold:ctx.gold,cardFor:id=>this.card(id)};
    const observedGrowthSaleIds=new Set(candidates.filter(c=>c.action.kind==='sell'
      &&(c.action.ballerSaleExpected&&saleGrowth.validateBallerSaleAction(c.action,saleContext).ok
        ||c.action.derylHatSaleExpected&&require('./deryl-hat-sale').validateAction(state,c.action,id=>this.card(id))))
      .map(c=>c.action.entityId));
    const firstSaleFloorPrechecks=legal.filter(action=>action.kind==='sell').flatMap(action=>{
      const entity=ctx.board.find(e=>e.id===action.entityId),investment=entity&&this.boardInvestment(entity),reasons=[];
      // Body rank orders the search; a complete replacement may sell any
      // known current body. The final comparison still requires its proof.
      if(!entity)reasons.push('current-sale-entity-missing');
      if(!investment?.known)reasons.push('unknown-current-investment');
      return reasons.length?[{entityId:action.entityId,cardId:entity?.cardId??null,rank:null,reasons}]:[];
    });
    const blockedFirstSales=new Set(firstSaleFloorPrechecks.map(row=>row.entityId));
    const firstSaleFloorAllows=action=>action.kind!=='sell'||!blockedFirstSales.has(action.entityId);
    // A live option is a source/branch group; a reserved first step already
    // binds its target. Group admission and concrete execution are different.
    const cashoutLegalAllows=group=>!cashout.active||cashout.firstActions?.some(a=>_reqActions().matchesLegalAction(a,group));
    const cashoutAllows=action=>!cashout.active||cashout.firstActions?.some(a=>
      _reqActions().samePlannedAction(action,a)
      &&(!a.cardId||!action.cardId||a.cardId===action.cardId)
      &&(a.optionIndex==null||a.optionIndex===action.optionIndex));
    const priorRefreshes=memoBefore.turn===snap.turn?memoBefore.refreshes:0;
    const fullCapacity=ctx.hand.length>=(ctx.handMax??HAND_MAX)&&ctx.board.length===BOARD_MAX;
    const modeledGrowthRolls=new Set(candidates.filter(c=>c.action.kind==='refresh'
      &&(c.modelBoundary==='known-payment-growth-new-shop-unobserved'||c.action.demonBaitExpected))
      .map(c=>c.action.entityId));
    const capacityRollAllows=(action,selectedPlan=null)=>action.kind!=='refresh'||!fullCapacity||priorRefreshes<1
      ||currentEntity(action.entityId)?.tags?.COST===0
      // The one-probe limit bounds information-only rolls. Let observed
      // growth enter search; execution still needs its positive closed line.
      ||modeledGrowthRolls.has(action.entityId)&&(!selectedPlan||selectedPlan.score>0
        &&selectedPlan.completion?.closed===true&&!selectedPlan.completion.obligations?.length
        &&selectedPlan.steps?.[0]?.kind==='refresh'&&selectedPlan.steps[0].entityId===action.entityId);
    let plannerLegal=legal.filter(action=>firstSaleFloorAllows(action)&&cashoutLegalAllows(action)&&capacityRollAllows(action));
    const capacityPairIds=new Set();
    if(this.lastDecisionAudit)this.lastDecisionAudit.pairSalePrechecks=pairSalePrechecks;
    if(this.lastDecisionAudit)this.lastDecisionAudit.firstSaleFloorPrechecks=firstSaleFloorPrechecks;
    let planCandidates = candidates;
    if (reserved) {
      const usesOffer = c => c.action.kind === 'buy' && c.action.entityId === reserved.entityId
        || c.action.kind === 'play' && c.handEntity === reserved.entityId;
      // Give the observed third copy first consideration without hiding cards
      // or powers that can earn value alongside it. In the same search, an
      // unbought triple still reserves its price against a tier or reroll.
      const alternatives = candidates.filter(c => !usesOffer(c)).map(c => {
        if (!reserved.triple || !['techUp', 'refresh'].includes(c.action.kind)) return c;
        return {...c, validate: node => (!c.validate || c.validate(node))
          && (!node.shop.some(e => e.id === reserved.entityId)
            || c.action.kind === 'techUp' && node.gold - c.cost >= reserved.cost)};
      });
      planCandidates = [...candidates.filter(usesOffer), ...alternatives];
    }
    // Capacity relief often scores below an immediate buy until its follow-up
    // play completes. Preserve one such branch only when there is time to
    // finish and re-observe it; executable steps still use the normal guards.
    const capacityPressure = _reqDecisionBudget().needsCapacitySearch({
      boardSize:ctx.board.length,boardMax:BOARD_MAX,handSize:ctx.hand.length,handMax:ctx.handMax??HAND_MAX,
      remainingMs:snap.recruitRemainingMs,timeAssumed:snap.recruitTimeAssumed,
      // A full board can need sell/buy/play with an almost empty hand too.
      // Reuse actual modeled deployments, not an imaginary future shop.
      hasReplacement:planCandidates.some(c=>c.action.kind==='play'&&c.addBoard
        &&(ctx.hand.some(e=>e.id===c.addBoard.id&&e.cardId===c.addBoard.cardId)
          ||ctx.shop.some(e=>e.id===c.addBoard.id&&e.cardId===c.addBoard.cardId)
          &&planCandidates.some(b=>b.action.kind==='buy'&&b.addHand?.id===c.addBoard.id)))
        ||planCandidates.some(c=>c.observedRefillCandidates&&c.action.knownSaleResourceExpected?.arrivals>0)
    });
    // After a confirmed sale, an open board slot is already a real cost. If
    // only a short window remains, try a current legal one-body refill using
    // observed typical play latency rather than waiting for the full p95
    // settlement window. This is best effort, never a promise of a receipt.
    const quickRefillMs=this.bestEffortActionDuration('play'),remaining=snap.recruitRemainingMs,
      urgentRefill=ctx.requiredBoardSize!=null&&(executionObligation.refillUrgency==='best-effort'
        ||this.shortRefillWindow(remaining,snap.recruitTimeAssumed));
    // Use observed time consistently for executable sales, including sales behind a purchase.
    const observedRecruitMs=Number.isFinite(remaining)&&snap.recruitTimeAssumed!==true?remaining:null;
    const owedOwnedRefill=ctx.requiredBoardSize!=null&&planCandidates.some(candidate=>
      plannerLegal.some(group=>_reqActions().matchesLegalAction(candidate.action,group))
      &&hasOwnedRefillCandidate(ctx,[candidate]));
    const currentRefills=planCandidates.filter(c=>ctx.board.length<ctx.boardMax&&c.action.kind==='play'&&c.addBoard
      &&!c.terminal&&!c.modelBoundary&&!c.action.sacrificesFriendly&&!c.action.magneticOnly
      &&Number.isFinite(c.durationMs)&&c.durationMs>0
      &&plannerLegal.some(a=>_reqActions().matchesLegalAction(c.action,a))
      &&ctx.hand.some(e=>e.id===c.action.entityId&&e.cardId===c.action.cardId));
    const saleMs=ctx.board.length===ctx.boardMax?Math.min(...planCandidates.filter(c=>c.action.kind==='sell'
      &&!c.terminal&&!c.modelBoundary&&plannerLegal.some(a=>_reqActions().matchesLegalAction(c.action,a)))
      .map(c=>c.durationMs)):Infinity;
    const ownedPayoutRefillMs=Number.isFinite(saleMs)?saleMs+Math.min(...planCandidates.filter(c=>
      (c.action.battlecryReplayExpected?.arrivals>0||c.action.battlecryDiscoveryExpected?.arrivals>0)
      &&hasOwnedRefillCandidate(ctx,[c],this.cards)).map(c=>c.durationMs)):Infinity;
    const closingOwnedRefillMs=!capacityPressure&&observedRecruitMs!=null&&Number.isFinite(saleMs)
      ?saleMs+Math.min(...planCandidates.filter(c=>hasOwnedRefillCandidate(ctx,[c],this.cards)).map(c=>c.durationMs)):Infinity;
    const closingInputs=[
      ...(cashout.casts||[]).map(c=>c.durationMs),
      ...planCandidates.flatMap(c=>c.action.kind==='play'&&c.cost===0
        &&(c.knownClosingBoardGain||c.currentPrimaryOrderHint)
        &&ctx.hand.some(e=>e.id===c.action.entityId&&e.cardId===c.action.cardId)
        &&plannerLegal.some(a=>_reqActions().matchesLegalAction(c.action,a))?[c.durationMs]:[]),
      ...currentRefills.map(c=>c.durationMs),
      ...(Number.isFinite(ownedPayoutRefillMs)?[ownedPayoutRefillMs]:[]),
      ...(Number.isFinite(closingOwnedRefillMs)&&closingOwnedRefillMs+600<observedRecruitMs?[closingOwnedRefillMs]:[])
    ];
    const currentCashoutDurationMs=closingInputs.length?Math.min(...closingInputs):null;
    const deferredGold=require('./deferred-gold-primary');
    const boundedPayoffCasts=new Map(knownBoardCasts);
    for(const {cast} of stockSpellCasts)if(deferredGold.profile(cast.action.cardId,this.cards)?.executionReady===true)
      boundedPayoffCasts.set(cast.handEntity,cast.durationMs);
    // An already full board can use its held payoff in one input. It has
    // no refill candidate to add to the native recipient comparison.
    const heldRefillMs=ctx.board.length===ctx.boardMax?0:
      ctx.board.length>=4?Math.min(...currentRefills.map(c=>c.durationMs)):Infinity;
    const boundedPayoffDurationMs=planCandidates.reduce((ms,c)=>{
      if(c.action.kind==='play'&&c.cost===0&&(c.currentPrimaryOrderHint?.area==='four-friendly'||currentRandomRecipients(c))
        &&ctx.hand.some(e=>e.id===c.handEntity&&e.cardId===c.action.cardId)
        &&plannerLegal.some(a=>_reqActions().matchesLegalAction(c.action,a)))
        return Math.min(ms,(currentRandomRecipients(c)?0:heldRefillMs)+c.durationMs);
      const duration=c.durationMs+boundedPayoffCasts.get(c.addHand?.id);
      if(c.action.kind!=='buy'||!Number.isFinite(duration)||!Number.isFinite(c.cost)||c.cost>ctx.gold)return ms;
      if(plannerLegal.some(a=>_reqActions().matchesLegalAction(c.action,a)))return Math.min(ms,duration);
      return c.action.purchaseRequiresHandSpace&&currentCashoutDurationMs!=null
        ?Math.min(ms,currentCashoutDurationMs+duration):ms;
    },Infinity);
    const sharedBudget=foundationBudgeted?_reqDecisionBudget().decisionBudget({
      // Candidate generation was followed by current-payoff probes and
      // admission work. Include that elapsed preparation before assigning
      // the still-bounded executable share; its old timestamp can expire a
      // short search before the first currently useful action is evaluated.
      preparation:generationBudget?.finish()??candidatePreparation,
      upgradeAvailable:legal.some(a=>{const price=a.kind==='techUp'?currentEntity(a.entityId)?.tags?.COST:null;
        return Number.isFinite(price)&&price>=0&&price<=ctx.gold;}),
      remainingMs:snap.recruitRemainingMs,capacityPressure,singleInputOnly:singleHeldInput,heldResources:ctx.hand.filter(e=>e.tags?.CARDTYPE!=='MINION').length,
      timeAssumed:snap.recruitTimeAssumed===true,...(urgentRefill||owedOwnedRefill?{urgentRefillDurationMs:quickRefillMs}:{}),
      currentCashoutDurationMs,boundedPayoffDurationMs,
      currentActionBudgetMs:capacityPressure&&planCandidates.some(c=>c.deferredCurrentPrimary)?3000:
       planCandidates.some(c=>c.action.consumeActivationExpected?.selection==='admissible-not-probabilistic'
        ||c.action.paymentJoinExpected?.scope==='stock-primary'
        &&c.action.paymentJoinExpected.stockPaymentSpellIds.length>=2)?1600:0,
      now:()=>foundationClock('brain.shared-budget')}):null;
    let foundationDeadline=sharedBudget?.deadline??null;
    const foundationRemaining=()=>sharedBudget?sharedBudget.currentRemaining():null;
    if(this.lastDecisionAudit&&sharedBudget)this.lastDecisionAudit.searchBudget=sharedBudget.view();
    const foundationState={...require('./planning-state').projectPlayerObservations(snap.me),
      ...(ctx.requiredBoardSize!=null?{requiredBoardSize:ctx.requiredBoardSize}:{}),
      gameId:ctx.gameId,phase:ctx.phase,turn:ctx.turn,mode:ctx.mode,clientBuild:ctx.clientBuild,rulesVersion:ctx.rulesVersion,heroCardId:ctx.heroCardId,wanderingSpellGroups:ctx.wanderingSpellGroups,
      availableRaces:ctx.availableRaces,shopObservedTribes:ctx.game?.availableRaces,poolObservationId:ctx.observedPool?.id??null,
      boardMax:ctx.boardMax,handMax:ctx.handMax,tier:ctx.tier,maxTavernTier:ctx.game?.maxTavernTier??null,
      opponentThreat:ctx.opponentThreat,boardSize:ctx.boardSize??ctx.board.length,
      heroPowers:ctx.heroPowers,trinkets:ctx.trinkets,questEntities:ctx.questEntities,questRewardEntities:ctx.questRewardEntities,
      turnBattlecryPrizes:ctx.turnBattlecryPrizes,
      scheduledStartGrowth:ctx.scheduledStartGrowth,openingSpellReturns:ctx.openingSpellReturns,
      ballerSaleCounter:ctx.ballerSaleCounter,
      bloodGemStats:ctx.bloodGemStats,undeadPlayerBonus:ctx.undeadPlayerBonus,playerId:ctx.playerId,botPlayerId:ctx.botPlayerId,lastTavernSpell:ctx.lastTavernSpell,
      scheduledGold:ctx.scheduledGold,goldCap:ctx.goldCap,playDeathObligations:ctx.playDeathObligations,shopRaceBuffs:ctx.shopRaceBuffs,tavernSpellDiscounts:ctx.tavernSpellDiscounts,freePurchaseAura:ctx.freePurchaseAura,nextPurchaseGolden:ctx.nextPurchaseGolden,
      observedRecruitBaseGold:ctx.observedRecruitBaseGold,
      demonBaitInventory:ctx.demonBaitInventory,protectedHandSpawns:ctx.protectedHandSpawns,
      typeModifiers:ctx.typeModifiers,
      freeRefreshCount:ctx.freeRefreshCount,health:ctx.health,rawHealth:ctx.rawHealth,heroMaxHealth:ctx.heroMaxHealth,armor:ctx.armor,
      refreshPriceInventory:ctx.refreshPriceInventory,
      refreshEntity:ctx.refreshEntity,upgradeEntity:ctx.upgradeEntity,
      purchaseResources:ctx.purchaseResources,
      ...(foundationBudgeted?{...snap.capacityRules,turn:snap.turn,tier:ctx.tier}:{})};
    // Every search below calls the same evaluator with the projected tier and
    // overrides. Reuse identical evaluations within THIS decision, including
    // the stay/upgrade comparison. Paths, obligations and receipts are not
    // merged; an observed snapshot always starts a fresh memo.
    const evaluationMemo=new Map();
    const evaluationKey='board-context';
    // Near combat, finish pricing the observed discard and the current
    // executable cast on both sides before simulating a later turn.
    const currentEndTurnOnly=singleHeldInput||cashout.active&&(cashout.comparisonActions?.length??0)>0
      &&observedRecruitMs<=cashout.explorationMs;
    const shortestInputMs=planCandidates.reduce((ms,c)=>Number.isFinite(c.durationMs)&&c.durationMs>0?Math.min(ms,c.durationMs):ms,Infinity);
    const plainEvaluateNode=(node,{forecastBudget}={})=>this.boardPlanDetail(node.board,{...ctx,...node,forecastBudget,currentEndTurnOnly,ownedHandBaseline:ctx.hand,tier:node.tier??ctx.tier,gold:node.gold,board:node.board,hand:node.hand,shop:node.shop,deity:node.deity,
      flags:node.flags,
      noFurtherRecruitInput:observedRecruitMs!=null&&Number.isFinite(shortestInputMs)
        &&observedRecruitMs-(node.forecastElapsedMs??0)<shortestInputMs+600,
      scheduledGold:node.scheduledGold,heroPowers:node.heroPowers,trinkets:node.trinkets,questEntities:node.questEntities,questRewardEntities:node.questRewardEntities,
      conditionalRecruitRemainingMs:Number.isFinite(ctx.recruitRemainingMs)?Math.max(0,ctx.recruitRemainingMs-(node.forecastElapsedMs??0)):null,
      retainedHandGrowth:node.flags?.retainedHandGrowth,
      gemQualityHandSources:node.flags?.gemQualityHandSources,
      temporaryHeroKeywords:node.flags?.temporaryHeroKeywords,
      pendingMinionAcquisitions:node.flags?.pendingMinionAcquisitions,
      pendingGemPayout:node.flags?.gemPayoutObservationRequired,
      pendingKnownSpellPayout:node.flags?.knownSpellPayoutObservationRequired,
      pendingAberrationPayout:node.flags?.aberrationPayoutObservationRequired,
      pendingBountyPayout:node.flags?.bountyPayoutObservationRequired,
      pendingChestPayout:node.flags?.chestPayoutObservationRequired,
      bloodGemStats:node.bloodGemStats,
      pendingConditionedOpportunity:node.flags?.conditionedOpportunityObservationRequired,
      shopRaceBuffs:node.shopRaceBuffs,tavernSpellDiscounts:node.tavernSpellDiscounts,freePurchaseAura:node.freePurchaseAura,nextPurchaseGolden:node.nextPurchaseGolden,
      demonBaitInventory:node.demonBaitInventory,
      globalInfo:node.globalInfo,globalInfoKnown:node.globalInfoKnown,globalInfoKnownFields:node.globalInfoKnownFields,undeadPlayerBonus:node.undeadPlayerBonus,lastTavernSpell:node.lastTavernSpell,
      forecastRecipients:_reqTripleReward().deploymentBinding(node),
      excludeActivationPotential:true});
    const heldDeployments=planCandidates.filter(c=>c.action.kind==='play'&&c.addBoard&&c.handEntity!=null),
      goldenDurationMs=this.bestEffortActionDuration('play');
    const evaluateNode=(node,options)=>{
      const value=_reqTripleReward().evaluateTripleState(node,
        projected=>plainEvaluateNode(projected,options),{cards:this.cards,brain:this,heldDeployments,goldenDurationMs,
          remainingMs:snap.recruitTimeAssumed?null:snap.recruitRemainingMs,forecastBudget:options?.forecastBudget});
      if(singleHeldInput&&!node.forecastElapsedMs&&!this.lastDecisionAudit.boardValue)
        this.lastDecisionAudit.boardValue=value.components;
      return value;
    };
    // Keep later buy/cast/deploy steps available. Only a search root is bound
    // to the current closing reserve, including its exact target and branch.
    const cashoutCandidates=rows=>!cashout.active?rows:rows.map(candidate=>({...candidate,
      validate:node=>(node.steps?.length>0||node.heldGemRandom!=null||cashoutAllows(candidate.actionForState
        ?candidate.actionForState(node):candidate.action))&&(!candidate.validate||candidate.validate(node))}));
    // Step 43：满场时分支爆炸是搜索超时（12.1%，目标 ≤5%）的主因。
    // 满场意味着每个 buy 都要先配一个 sell，组合数按 候选数² 增长。
    // 这里只砍"同一 kind 里评估最差的候选"——它们几乎不可能出现在最优方案里，
    // 但会占掉大量展开预算。没满场时不剪，避免损失真正的组合收益。
    const pruneForFullBoard = (list) => {
      const boardNow = ctx.board || [];
      if (!Array.isArray(list) || boardNow.length < 7) return list;
      const LIMIT = Infinity; // Dependencies may have low standalone utility;
      // the shared deadline and semantic beam bound work after closure scoring.
      const groups = new Map();
      for (const c of list) {
        const k = (c && c.action && c.action.kind) || 'other';
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(c);
      }
      const out = [];
      for (const [k, arr] of groups) {
        // The same rank already orders the held operating cycle. Apply it
        // to buy->sell->deploy closures too; otherwise a short search spends
        // its entire budget replacing the first (often strongest) board ID.
        // Every sale remains available and final valuation owns its loss.
        if(k==='sell'&&!singleHeldInput){
          const rank=new Map(rankedFirstSales().map((row,index)=>[row.entity.id,index]));
          arr.sort((a,b)=>Number(observedGrowthSaleIds.has(b.action.entityId))-Number(observedGrowthSaleIds.has(a.action.entityId))
            ||(rank.get(a.action.entityId)??Infinity)-(rank.get(b.action.entityId)??Infinity));
        }
        if (!['buy', 'play', 'sell'].includes(k) || arr.length <= LIMIT) { out.push(...arr); continue; }
        arr.sort((x, y) => (Number(y && y.utility) || 0) - (Number(x && x.utility) || 0));
        out.push(...arr.slice(0, LIMIT));
      }
      return out;
    };
    const debtResourcePrefixes=[];
    const decisionSearchReports=[];
    let knownContinuationTried=false;
    if(knownContinuation&&this.lastDecisionAudit)this.lastDecisionAudit.knownContinuationRebound={
      sourceActionAttemptId:knownContinuation.sourceActionAttemptId,requestedSteps:knownContinuation.steps.length,
      attemptedSteps:0,steps:0,formedIncumbent:false};
    const aggregateSearchState=plan=>{
      const execReport=[...decisionSearchReports].reverse().find(r=>r.stage==='executable');
      const superseded=r=>r.stage==='operating'&&!operatingWitness&&execReport&&!execReport.timedOut
        &&['complete','no_feasible_candidate'].includes(execReport.searchStatus)
        &&execReport.maxDepth>=r.maxDepth&&execReport.width>=r.width;
      const reports=[...decisionSearchReports.filter(r=>!superseded(r)),plan],
        exhausted=reports.find(report=>report.timedOut===true||report.searchStatus==='budget_exhausted');
      const incomplete=exhausted||reports.find(report=>report.searchStatus
        &&!['complete','no_feasible_candidate'].includes(report.searchStatus));
      return {searchStatus:exhausted?'budget_exhausted':incomplete?.searchStatus??plan.searchStatus,
        timedOut:!!exhausted,...(incomplete?.searchStopReason?{searchStopReason:incomplete.searchStopReason}:{})};
    };
    const runPlan = (candidatesToPlan,{diagnosticOnly=false,budgetCap=Infinity,legalOverride=plannerLegal,maxExpansions=768,skipRerank=false,maxDepthOverride=null,widthOverride=12,incumbentLines=[],seedReplacements=false,compareReservedPayoff=false}={}) => {
      const searchStarted=foundationClock('brain.stage.begin');
      // Opening-slot proofs share the decision deadline. Their local 120ms
      // ceiling must not consume the main search's reserved share on a short turn.
      const operatingBudget=sharedBudget&&!diagnosticOnly&&legalOverride!==plannerLegal
        ?sharedBudget.cap('operating'):Infinity;
      const stageBudget=Math.min(budgetCap,operatingBudget,diagnosticOnly?Math.min(80,foundationBudgeted?foundationRemaining():80)
        :foundationBudgeted?foundationRemaining()
          :capacityPressure?(ctx.round>=8?1600:1000):(ctx.round>=8?800:500));
      const ownedRefillAvailable=observedRecruitMs===null&&hasOwnedRefillCandidate(ctx,candidatesToPlan);
      const input={
      diagnosticOnly,
      evaluationMemo,evaluationKey,obsDigests:sharedObsDigests,
      now:this.plannerClock,
      deadline:foundationDeadline,
      foundationUpgrade:foundation,cards:this.cards,
      engineLifecycle:this.experiment.engineLifecycle===true,
      sevenPillars:this.experiment.sevenPillars===true&&this.experiment.growthEconomy!==false,
      yearAutomaticTriggerBoundaries:this.experiment.yearAutomaticTriggerBoundaries!==false,
      yearAutomaticCounterModel:this.experiment.yearAutomaticCounterModel!==false,
      yearSpendTrinketModel:this.experiment.yearSpendTrinketModel!==false,
      yearPlayedCardGrowthModel:this.experiment.yearPlayedCardGrowthModel!==false,
      yearBattlecryHistoryModel:this.experiment.yearBattlecryHistoryModel!==false,
      semanticBeam:this.experiment.semanticBeam || capacityPressure,
      replayContext: { gameId:state.gameId ?? null,turn:snap.turn,round:snap.round,
        optionsSeq:state.parser.options.seq,hero:snap.me?.hero?.cardId ?? null },
      snapshot:{...foundationState,gameId:state.gameId,gold:ctx.gold,board:ctx.board,hand:ctx.hand,shop:ctx.shop,deity:ctx.deity,stateRevision:state.parser.options.seq,
        flags:this.pendingPurchaseBuff?.turn===state.turn?{nextPurchaseStats:this.pendingPurchaseBuff}:{}},
      // On a full board a shop buff pays off only as activate→sell→buy→play.
      maxDepth:Math.max(maxDepthOverride??_reqDecisionBudget().operatingDepth({candidates:candidatesToPlan,
        remainingMs:snap.recruitRemainingMs,timeAssumed:snap.recruitTimeAssumed===true,
        defaultDepth:capacityPressure||candidatesToPlan.some(c=>c.action.kind==='activate'&&!c.terminal
        ||c.action.coinCastExpected?.amount>0&&c.cost===0&&!c.terminal
        ||this.experiment.engineLifecycle&&c.growthRouteIds?.length&&!c.terminal)?6:4}),
        ctx.requiredBoardSize!=null&&!urgentRefill?executionObligation.steps?.length||0:0),width:widthOverride,
      // Unlocking ten hand cards can need five deterministic steps before
      // any complete gain is visible. Allow a bounded extra search window
      // only with confirmed time remaining; keep the short deadline near
      // combat and when the recruit timer is unknown.
      // 预算随轮次上调：第 8 轮后满场搜索的分支数暴涨（实测单次展开 247 个、
      // 24% 决策超时），1000ms 不够用，超时就会退化成"只卖不买"。
      budgetMs:stageBudget,
      // Unknown time still permits exploring an already-owned short refill.
      // Its completed two-step proof is checked before the sale is executable.
      legal:legalOverride.filter(a=>firstSaleFloorAllows(a)
        &&(a.kind!=='sell'||diagnosticOnly||!this.experiment.engineLifecycle
          ||observedRecruitMs!==null||ownedRefillAvailable)),maxExpansions,
      // The observed upgrade can precede owned tier-dependent effects as
      // well as follow them. Its candidate already owns price, tier binding
      // and payment callbacks; do not remove the root order from comparison.
      candidates:pruneForFullBoard((compareReservedPayoff?rows=>rows:cashoutCandidates)(candidatesToPlan)),
      evaluate:evaluateNode,
      remainingMs:observedRecruitMs,
      };
      // Rebuild the held continuation using CURRENT candidates first. The old
      // sequence contributes physical action identities, never predicted stats.
      const closureApi=_reqResourceClosure();
      // The existing semantic memo contains only finished full valuations.
      // Reuse its exact current root through the planner's baseline interface;
      // seed helpers with a different snapshot still own their own baseline.
      const rootKey=_reqTurnPlanner().evaluationIdentity(input.snapshot,{evaluationKey:input.evaluationKey,obsDigests:sharedObsDigests}),
        readCompletedRoot=()=>{const v=evaluationMemo.get(rootKey);return Number.isFinite(v?.total)?v:undefined;};
      let seeds=null,seedSpent=0;
      if(seedReplacements&&!diagnosticOnly){
        const seedStarted=foundationClock('brain.replacement-seeds.begin'),
          seedRoot=readCompletedRoot();
        seeds=closureApi.seedCurrentReplacements(
          seedRoot!==undefined?{...input,baselineValue:seedRoot}:input,
          {budgetMs:Math.min(120,stageBudget*.3),now:this.plannerClock});
        seedSpent=foundationClock('brain.replacement-seeds.end')-seedStarted;
      }
      if(seedReplacements&&!diagnosticOnly&&this.experiment.engineLifecycle){
        const shopConsume=closureApi.shopConsumeOpening(input);
        input.orderedOpenings=planInput=>shopConsume.length?[shopConsume]:closureApi.spellSetupOpenings(planInput,{
          sellRank:()=>rankedFirstSales().map(row=>row.entity.id),
          chooseCastTarget:(source,targets)=>require('./targets').chooseTarget({
            cardId:source.cardId,sourceEntity:source,targets,ctx,brain:this,
            keepValue:entity=>rankedFirstSales().find(row=>row.entity.id===entity.id)?.keep
          }).target
        });
      }
      let incumbent=ctx.requiredBoardSize!=null&&!diagnosticOnly&&legalOverride===plannerLegal
        ?closureApi.planKnownSequence({...input,budgetMs:Math.min(120,Math.max(0,stageBudget-seedSpent)*.3)},executionObligation.steps):null;
      let continuationSpent=false;
      if(ctx.requiredBoardSize==null&&!diagnosticOnly&&legalOverride===plannerLegal&&!knownContinuationTried
        &&knownContinuation?.steps.length&&input.candidates.some(candidate=>candidate.action.kind===knownContinuation.steps[0].kind
          &&candidate.action.entityId===knownContinuation.steps[0].entityId&&candidate.action.cardId===knownContinuation.steps[0].cardId)){
        knownContinuationTried=true;continuationSpent=true;
        const started=foundationClock('brain.known-continuation.begin'),
          budgetMs=Math.max(0,Math.min(stageBudget*.3,stageBudget-(started-searchStarted))),steps=knownContinuation.steps;
        let attemptedSteps=0,prefixSteps=0,resumedPrefix=false,prefixAttempted=false;
        if(budgetMs>0&&steps[0].kind==='play'
          &&ctx.hand.some(e=>e.id===steps[0].entityId&&e.cardId===steps[0].cardId
            &&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE))){
          prefixAttempted=true;attemptedSteps=1;
          const prefix=closureApi.planKnownSequence({...input,budgetMs},steps.slice(0,1));
          if(prefix?.score>0&&!prefix.steps[0].sacrificesFriendly
            &&ctx.board.every(e=>prefix.board.some(unit=>unit.id===e.id&&unit.cardId===e.cardId))){
            incumbent=prefix;prefixSteps=1;
          }
        }
        const remaining=Math.max(0,budgetMs-(foundationClock('brain.known-continuation.suffix')-started));
        if(remaining>0&&steps.length<=input.maxDepth&&!(prefixAttempted&&steps.length===1)){
          const resumePrefix=incumbent?_reqTurnPlanner().prefixForLine(incumbent,1):null;
          resumedPrefix=!!resumePrefix;attemptedSteps=steps.length;
          const full=closureApi.planKnownSequence({...input,budgetMs:remaining},steps,{resumePrefix,allowOwnedDeployment:true});
          if(full?.score>0&&(!incumbent||full.score>incumbent.score))incumbent=full;
        }
        if(!(incumbent?.score>0))incumbent=null;
        const released=incumbent&&prefixSteps>0?sharedBudget?.releaseContinuationSlack():null;
        if(released){foundationDeadline=released.deadline;input.deadline=foundationDeadline;}
        if(this.lastDecisionAudit)this.lastDecisionAudit.knownContinuationRebound={
          sourceActionAttemptId:knownContinuation.sourceActionAttemptId,requestedSteps:steps.length,
          attemptedSteps,prefixSteps,resumedPrefix,steps:incumbent?.steps.length??0,formedIncumbent:!!incumbent,
          ...(released?{releasedCpuMs:released.releasedMs,comparisonMs:released.comparisonMs}:{})};
      }
      const spent=ctx.requiredBoardSize!=null||continuationSpent?foundationClock('brain.continuation.incumbent')-searchStarted:seedSpent;
      const completedRoot=readCompletedRoot();
      let result=closureApi.planResourceClosure({...input,budgetMs:Math.max(0,Math.min(stageBudget-spent,sharedBudget?.currentRemaining()??Infinity)),
        ...(completedRoot!==undefined?{baselineValue:completedRoot}:{})});
      if(!diagnosticOnly)decisionSearchReports.push({stage:legalOverride!==plannerLegal?'operating':'executable',
        maxDepth:input.maxDepth,width:input.width,searchStatus:result.searchStatus,timedOut:result.timedOut,
        searchStopReason:result.searchStopReason});
      if(!diagnosticOnly){
        const pending=input.candidates.filter(c=>(c.observedRefillCache?.()??c.sharkTransitionCache?.())?.refillWork?.done===false),
          deadline=Math.min(searchStarted+stageBudget,foundationDeadline??Infinity);
        if(pending.length&&foundationClock('brain.observed-refill.resume')<deadline){
          const lines=[];
          for(const sale of pending){
            if(foundationClock('brain.observed-refill.next')>=deadline)break;
            const line=require('./observed-refill').plan(input,sale,{now:foundationClock,deadline});
            if(line?.score>0)lines.push(line);
          }
          seeds={...seeds,lines:[...(seeds?.lines||[]),...lines],resumedObservedRefills:pending.length,
            completed:(seeds?.completed||0)+lines.length,scope:'current-replacements-and-resumed-observed-refills'};
        }
      }
      if(seeds){
        result=closureApi.retainClosedIncumbent(result,seeds.lines,input.legal,{remainingMs:observedRecruitMs,keepAlternatives:true,
          snapshot:{...input.snapshot,cards:this.cards,commitmentAvailable:foundation.planContinuity==='on'||this.experiment.engineLifecycle===true}});
        const {lines,...report}=seeds;result.currentReplacementSeeds={...report,positive:lines.length};
      }
      if(!diagnosticOnly&&incumbentLines.length)result=closureApi.retainClosedIncumbent(result,incumbentLines,input.legal,
        {remainingMs:observedRecruitMs,keepAlternatives:true,
          snapshot:{...input.snapshot,cards:this.cards,commitmentAvailable:foundation.planContinuity==='on'||this.experiment.engineLifecycle===true}});
      if(!diagnosticOnly&&ctx.requiredBoardSize!=null&&result.resourcePrefix)
        debtResourcePrefixes.push(result.resourcePrefix);
      if(incumbent){
        result.lines=[incumbent,...result.lines];
        if(!(result.completion?.closed||closureApi.isPreMergeClosedMixedLine(result))||!result.steps?.length||incumbent.score>result.score){
          const {scope,searchStatus,...line}=incumbent;
          Object.assign(result,line);
        }
        result.revalidatedKnownSequence={scope:incumbent.scope,steps:incumbent.steps.length,score:incumbent.score};
      }
      if(sharedBudget){sharedBudget.record(diagnosticOnly?'diagnostic':legalOverride!==plannerLegal?'operating':'executable',searchStarted,result,stageBudget);
        if(this.lastDecisionAudit)this.lastDecisionAudit.searchBudget=sharedBudget.view();}
      closureApi.bindPlanInput(result,input);
      return diagnosticOnly||skipRerank?result:this.rerankByCombat(result,ctx,state,snap);
    };
    sharedBudget?.beginExecutableSearch();
    // Preserve the non-sale alternative from the same executable frontier,
    // rather than pricing every owned spell in a separate one-step search.
    const needsNonSaleComparison=ctx.board.length===BOARD_MAX&&(!Number.isFinite(snap.recruitRemainingMs)
      ||snap.recruitTimeAssumed===true||ctx.hand.length>=(ctx.handMax??HAND_MAX)
      ||planCandidates.some(c=>c.action.kind==='play'&&c.cost===0&&((c.growthRouteIds||c.action.growthRouteIds)?.length||c.deferredGuideSpell)
        &&ctx.hand.some(e=>e.id===c.action.entityId&&e.cardId===c.action.cardId&&e.tags.CARDTYPE!=='MINION')));
    // A full hand can spend the weakest pair only through a current, closed,
    // profitable replacement. The ordinary pair predicate stays unchanged.
    // Give these narrow sell/play branches a bounded share before broad search.
    let capacityPlan=null,operatingWitness=null;
    const capacityPairCheck=plan=>require('./capacity-cycle').capacityPairPlanAllowed(plan,{
      handSize:ctx.hand.length,handMax:ctx.handMax??HAND_MAX,boardSize:ctx.board.length,
      remainingMs:snap.recruitRemainingMs,legal,operatingCycle:!!plan?.operatingCycle});
    // A timer reservation and actual sale share the same non-time floor.
    // Diagnostic evidence never turns an unknown investment/core into a
    // disposable body merely because its projected replacement scores well.
    const saleTactic = archetypes ? routeTactics.forBrain(this, ctx) : null;
    const assessSale=(plan,action,{capacityPairException=false,reservationOnly=false}={})=>{
      const saleMeta=entity=>{
        const r=ranked.findIndex(x=>x.entity.id===entity?.id),
          core=!!entity&&(coreIds.has(entity.cardId)||coreIds.has(entity.id)),
          tacticCore=!!(saleTactic&&entity&&routeTactics.isProtectedCore(entity,saleTactic)),
          tribeFloor=!!(saleTactic&&entity&&routeTactics.wouldBreakMinTribeFloor(entity,ctx.board||[],saleTactic,this)),
          named=archetypes&&ENGINE_KEEP.has(baseCard(entity?.cardId)),
          eng=!!entity&&(named||tacticCore||tribeFloor||protectedCompCards(comp).has(String(entity.cardId).replace(/_G$/,''))),
          inv=entity?this.boardInvestment(entity):{};
        return {rank:r,isCore:core||tacticCore,namedEngine:named,engine:eng,investment:inv};
      };
      const target=ctx.board.find(e=>e.id===action?.entityId);
      const ranked=rankedFirstSales();
      const coreIds=new Set((this.compositions||[]).filter(c=>c.phase==='committed').flatMap(c=>(c.ownedCore||[]).flatMap(x=>
        typeof x==='string'?[x]:[x.id,x.cardId,...(x.cardIds||[]),...(x.entityIds||[]),...(x.ids||[])])));
      const {rank,isCore,namedEngine,engine,investment}=saleMeta(target);
      const engineExpendable=engine&&!namedEngine&&require('./engine-transition').engineTransitionAllowed({
        rank,score:plan.score,completion:plan.completion,steps:plan.steps,targetId:target?.id,
        heldIds:ctx.hand.filter(e=>this.isMinionCard(e)).map(e=>e.id)});
      const pairBroken=this.breaksProtectedPair(target,ctx);
      const targetIndex=Number.isInteger(action?.targetIndex)?action.targetIndex:
        Number.isFinite(Number(target?.tags?.ZONE_POSITION))?Number(target.tags.ZONE_POSITION)-1:null;
      const hasReplacement=plan.steps.slice(1).some(step=>['buy','play'].includes(step.kind))
        ||require('./zerek-copy').saleRefill({brain:this,ctx,state,legal,plan});
      const hasCashout=require('./funded-activation').coversSale(plan,target?.id);
      const hasScoutPrefix=require('./scout-sale-effect').coversSale(plan,{...ctx,
        remainingMs:snap.recruitTimeAssumed?null:snap.recruitRemainingMs,recruitTimeAssumed:snap.recruitTimeAssumed},legal,this.cards);
      const observedGrowthSale=observedGrowthSaleIds.has(action?.entityId)&&!!action.ballerSaleExpected
        &&saleGrowth.validateBallerSaleAction(action,saleContext).ok;
      const closedReplacement=(!reservationOnly||ctx.board.every(e=>Number.isFinite(e.tags?.ATK)&&Number.isFinite(e.tags?.HEALTH)))
        &&require('./engine-transition').closedReplacementAllowed(plan,{targetId:target?.id,
        boardSize:ctx.board.length,handSize:ctx.hand.length,gold:ctx.gold,
        remainingMs:snap.recruitTimeAssumed?null:snap.recruitRemainingMs,
        snapshot:{...ctx,legal,commitmentAvailable:foundation.planContinuity==='on'||this.experiment.engineLifecycle===true},
        reservationOnly,
        shopMinions:ctx.shop.filter(e=>this.isMinionCard(e)),
        heldIds:ctx.hand.filter(e=>this.isMinionCard(e)).map(e=>e.id)});
      const laterBoardTargets=[];
      for(const step of plan.steps.slice(1)){
        if(step.kind!=='sell'||step.entityId===target?.id)continue;
        const extra=ctx.board.find(e=>e.id===step.entityId);
        if(extra&&!laterBoardTargets.includes(extra))laterBoardTargets.push(extra);
      }
      const laterBoardSalesSafe=laterBoardTargets.every(extra=>{
        const m=saleMeta(extra);
        if(!m.investment?.known)return false;
        return closedReplacement||m.rank>=0&&m.rank<=1&&!this.breaksProtectedPair(extra,ctx)&&!m.engine;
      });
      const safe=!!target&&Number.isInteger(targetIndex)&&rank>=0&&(rank<=1||observedGrowthSale||closedReplacement)&&(!pairBroken||capacityPairException||closedReplacement)
        &&(!engine||engineExpendable||closedReplacement)&&investment.known&&laterBoardSalesSafe
        &&(hasReplacement||hasCashout||hasScoutPrefix)&&(closedReplacement?plan.score>0:plan.score>=SALE_MIN_GAIN);
      return {safe,evidence:{target:target?.id??null,cardId:target?.cardId??null,
        keepScore:rank===0?Number(ranked[rank].keep.toFixed(3)):null,addedStats:investment.addedStats??null,
        investmentKnown:!!investment.known,currentAttack:investment.currentAttack??null,currentHealth:investment.currentHealth??null,
        protectedCore:isCore,targetIndex,pairBroken,capacityPairException,engine,hasReplacement,hasCashout,hasScoutPrefix,
        planScore:Number(plan.score.toFixed(3)),engineExpendable:!!engineExpendable,observedGrowthSale,closedReplacement,
        gainBasis:closedReplacement?'positive-priced-current-replacement':'conservative-incomplete-prefix-floor'}};
    };
    const diagnosticOperating=snap.recruitTimeAssumed===true||!Number.isFinite(snap.recruitRemainingMs);
    const compareOperatingCycle=()=>{
    if(!singleHeldInput&&this.experiment.engineLifecycle&&ctx.board.length===BOARD_MAX
      &&(ctx.hand.length||planCandidates.some(c=>c.action.kind==='play'&&c.addBoard
        &&_reqOperatingCycle().temporaryOperatingSource(c)&&ctx.shop.some(e=>e.id===c.action.entityId)))&&rankedFirstSales().length){
      // This same observed board was ranked above. Recomputing complete
      // end-turn forecasts inside a sort comparator can consume the shared
      // search window before any executable candidate is evaluated.
      const sellRank=rankedFirstSales().map(row=>row.entity.id);
      let cycle=_reqOperatingCycle().planOperatingCycle({ctx:{...ctx,boardMax:BOARD_MAX},candidates:planCandidates,
        legal,remainingMs:snap.recruitRemainingMs,sellRank,runPlan:(pool,options)=>runPlan(pool,{...options,compareReservedPayoff:true}),
        diagnosticOnly:snap.recruitTimeAssumed===true||!Number.isFinite(snap.recruitRemainingMs)});
      const cyclePairAllowed=cycle&&!cycle.diagnosticOnly&&capacityPairCheck(cycle);
      if(cycle&&!cycle.diagnosticOnly&&this.experiment.sevenPillars===true){
        Object.assign(cashout,_reqTurnCashout().extendCompletedPayoff(cashout,{ctx,plan:cycle,legal,
          baseline:(decisionValuation.current??this.lastDecisionAudit?.boardValue)?.tempo,
          evaluate:(board,context)=>_reqBoardValue().evaluateBoardTempo(board,this.evaluationContext(context)),
          durationFor:kind=>this.actionDuration(kind)}));
      }
      if(cycle&&!cycle.diagnosticOnly&&cashout.active&&!cashoutAllows(cycle.firstAction))cycle=null;
      if(cycle){
        if(cycle.diagnosticOnly){
          const pairProof=_reqOperatingCycle().operatingCycleMatches(cycle);
          if(assessSale(cycle,cycle.proposedFirstAction,{capacityPairException:pairProof,reservationOnly:true}).safe)operatingWitness=cycle;
        }else capacityPlan=cycle;
        if(cyclePairAllowed)capacityPairIds.add(cycle.firstAction.entityId);
        plannerLegal=legal.filter(a=>firstSaleFloorAllows(a)&&cashoutLegalAllows(a)&&capacityRollAllows(a));
      }
      if(this.lastDecisionAudit)this.lastDecisionAudit.operatingCycle=cycle?{available:true,...cycle.operatingCycle,
        reservationEligible:!cycle.diagnosticOnly||!!operatingWitness,
        score:cycle.score,steps:cycle.steps,completion:cycle.completion,resourceOutcome:cycle.resourceOutcome,
        estimatedDurationMs:cycle.estimatedDurationMs,searchStatus:cycle.searchStatus}:{available:false};
    }
    };
    // A positive one-input payoff already competes for the observed closing
    // clock. Price its executable line before another sell/refill search.
    const cashoutFirst=currentCashoutDurationMs!=null
      &&(cashout.active||sharedBudget&&sharedBudget.currentRemaining()<=sharedBudget.cashoutWork);
    if(!diagnosticOperating&&!cashoutFirst)compareOperatingCycle();
    // The executable search below already seeds current replacements using
    // the full observed roster. Do not spend a second search on two weak
    // bodies before those shared, fully priced replacements can run.
    const sharedCapacityRelief=!capacityPlan&&capacityPressure&&fullCapacity;
    // Search the actual executable branch before diagnostic/counterfactual
    // work. The shared deadline stays unchanged; reserve its remainder for
    // upgrade comparison instead of running the main search at zero budget.
    let executableCandidates=planCandidates.filter(c=>!operatingWitness||c.action.kind!=='refresh'||c.cost===0);
    let urgentRefillDepth=1;
    if(urgentRefill){
      const priorId=executionObligation.steps?.find(s=>s.kind==='play')?.entityId;
      const heldRefills=executableCandidates.filter(c=>c.action.kind==='play'&&c.addBoard
        &&!c.action.sacrificesFriendly
        &&ctx.hand.some(e=>e.id===c.action.entityId&&e.cardId===c.action.cardId&&e.tags?.CARDTYPE==='MINION')
        &&legal.some(a=>_reqActions().matchesLegalAction(c.action,a)));
      // Compare the quick held incumbent with affordable observed shop
      // replacements. Known owned income may fund a currently blocked buy;
      // their existing transition and actual next Options still own payment.
      const incomeOptions=_reqHeroResourcePlan().currentFundingOptions(executableCandidates,ctx,legal),income=[...incomeOptions.keys()],
        incomeGold=[...incomeOptions.values()].reduce((n,gain)=>n+gain,0),
        plays=executableCandidates.filter(c=>c.action.kind==='play'&&c.addBoard&&!c.action.sacrificesFriendly
          &&!c.terminal&&!c.modelBoundary&&ctx.shop.some(e=>e.id===c.action.entityId&&e.cardId===c.action.cardId)),
        buys=executableCandidates.filter(c=>c.action.kind==='buy'&&c.addHand&&!c.terminal&&!c.modelBoundary
          &&plays.some(p=>p.action.entityId===c.addHand.id)
          &&(legal.some(a=>_reqActions().matchesLegalAction(c.action,a))
            ||incomeGold>0&&Number.isFinite(c.cost)&&c.cost<=ctx.gold+incomeGold)),
        boughtIds=new Set(buys.map(c=>c.addHand.id)),heldIds=new Set(heldRefills.map(c=>c.action.entityId)),
        refills=[...heldRefills,...(buys.length?income:[]),...buys,...plays.filter(c=>boughtIds.has(c.action.entityId))];
      urgentRefillDepth=buys.length?2+income.length:1;
      executableCandidates=refills.map(c=>{
        const kind=c.action.kind,duration=(ms,a=c.action)=>this.bestEffortActionDuration(a)+Math.max(0,ms-this.actionDuration(a));
        return {...c,durationMs:duration(c.durationMs),
          ...(c.durationForAction?{durationForAction:a=>duration(c.durationForAction(a),a)}:{}),
          ...(c.addBoard?{}:{validate:node=>node.board.length<ctx.requiredBoardSize&&(!c.validate||c.validate(node))}),
          action:{...c.action,reason:c.addBoard?'已确认腾出场位，按当前合法目标与剩余时间补场；到账后重算'
            :kind==='heroPower'?'使用当前已知技能收入支付补场购买；到账后重算'
              :kind==='buy'?c.action.reason:'使用已持有法术获得补场购买所需金币，到账后按新选项重算'}};})
       .sort((a,b)=>Number(heldIds.has(b.action.entityId))-Number(heldIds.has(a.action.entityId))
         ||Number(b.action.entityId===priorId)-Number(a.action.entityId===priorId));
    }
    const shortOwnedReplacement=observedRecruitMs===null&&ctx.board.length===BOARD_MAX
      &&hasOwnedRefillCandidate(ctx,executableCandidates);
    const boundedSacrificeRefill=Number.isFinite(observedRecruitMs)&&ctx.board.length===BOARD_MAX
      &&executableCandidates.some(c=>c.action.butcheringExpected?.pair[0]>0&&c.cost===0)
      &&hasOwnedRefillCandidate(ctx,executableCandidates);
    const closingOwnedReplacement=!capacityPressure&&observedRecruitMs!=null
      &&Number.isFinite(closingOwnedRefillMs)&&closingOwnedRefillMs+600<observedRecruitMs;
    const executablePlan=runPlan(executableCandidates,{skipRerank:true,seedReplacements:!singleHeldInput&&(capacityPressure||shortOwnedReplacement||boundedSacrificeRefill||closingOwnedReplacement),
      budgetCap:sharedBudget?sharedBudget.cap('executable'):160,...(urgentRefill?{maxDepthOverride:urgentRefillDepth}: {})});
    const shopCast=(line,entityId)=>line.steps?.[0]?.kind==='buy'&&line.steps[0].entityId===entityId
      &&line.steps[1]?.kind==='play'&&line.steps[1].entityId===entityId;
    // The main search already compared current alternatives. When it found
    // a complete buy/cast in the closing window, leave its time for input.
    const executableFirst=executablePlan.firstAction;
    const closingShopCast=observedRecruitMs!=null&&executablePlan.completion?.closed
      &&boundedPayoffCasts.has(executableFirst?.entityId)&&shopCast(executablePlan,executableFirst.entityId)
      &&(executablePlan.estimatedDurationMs??executablePlan.durationMs)+this.actionDuration('play')+600>observedRecruitMs;
    if(!diagnosticOperating&&cashoutFirst&&!closingShopCast&&(!sharedBudget||sharedBudget.currentRemaining()>0))compareOperatingCycle();
    const nonSaleLines=needsNonSaleComparison?(executablePlan.lines||[]).filter(line=>line.steps?.length
      &&line.completion?.closed===true&&!line.completion.obligations?.length
      &&line.steps.every(a=>!['sell','refresh','techUp'].includes(a.kind)&&!a.sacrificesFriendly))
      .sort((a,b)=>b.score-a.score||a.durationMs-b.durationMs):[];
    const nonSalePlan=nonSaleLines.length?{...executablePlan,...nonSaleLines[0],
      firstAction:nonSaleLines[0].steps[0],estimatedDurationMs:nonSaleLines[0].durationMs,lines:nonSaleLines}:null;
    if(nonSalePlan&&this.lastDecisionAudit)this.lastDecisionAudit.nonSaleGrowthSearch={
      source:'shared-executable-frontier',score:nonSalePlan.score,steps:nonSalePlan.steps,
      searchStatus:nonSalePlan.searchStatus,rejections:nonSalePlan.rejections,retainedLines:nonSaleLines.length,
      bestLines:nonSaleLines.slice(0,2).map(line=>({score:line.score,
        steps:line.steps.map(a=>({kind:a.kind,entityId:a.entityId,subOptionIndex:a.subOptionIndex})),
        scoreBreakdown:line.scoreBreakdown}))};
    if(sharedCapacityRelief){
      const available=capacityPairCheck(executablePlan);
      if(available)capacityPairIds.add(executablePlan.firstAction.entityId);
      if(this.lastDecisionAudit)this.lastDecisionAudit.capacityRelief={available,
        firstAction:executablePlan.firstAction,score:executablePlan.score,steps:executablePlan.steps,
        completion:executablePlan.completion,resourceOutcome:executablePlan.resourceOutcome,
        estimatedDurationMs:executablePlan.estimatedDurationMs,searchStatus:executablePlan.searchStatus,
        pairedFirstSaleIds:[...capacityPairIds],scope:'shared-executable-replacement'};
    }
    if(this.lastDecisionAudit)this.lastDecisionAudit.executableSearchBudget={
      order:'before-upgrade-comparison',...executablePlan.searchReport,
      expanded:executablePlan.expanded,timedOut:executablePlan.timedOut,
      evaluationCache:executablePlan.evaluationCache,
      ...(executablePlan.currentReplacementSeeds?{currentReplacementSeeds:executablePlan.currentReplacementSeeds}:{})};
    // An unknown clock removes typed held follow-through from executable
    // search. Diagnose only its known sell/play/activate chain within the
    // same deadline; this evidence has no executable first action.
    // Compare the observed-shop branches, then price the higher tier's option
    // value explicitly. The short planner cannot see cards in a future shop.
    const techAction=bindLiveSpendAction(legal.find(a=>a.kind==='techUp'));
    const techCost=techAction?currentEntity(techAction.entityId)?.tags?.COST:null;
    const {refund:upgradeRefund,capacity:upgradeCapacity}=upgradeTerms;
    const upgradeGoldAfter=goldAfterUpgrade(ctx.gold,techCost,upgradeRefund,upgradeCapacity);
    const shopOpportunity=Number.isFinite(techCost) && techCost<=ctx.gold
      ? legal.filter(a=>a.kind==='buy').map(a=>{
        const entity=ctx.shop.find(e=>e.id===a.entityId);
        if (!entity || !this.isMinionCard(entity)) return null;
        const cost=this.buyCost(state,a);
        if (!Number.isFinite(cost) || cost>ctx.gold || cost<=upgradeGoldAfter) return null;
        const cardTier=this.cardTier(entity);
        const triple=copyAcquisition(entity,ctx,this.cards).completes
          && !(Number.isFinite(cardTier) && cardTier<=ctx.tier-3);
        const assessment=this.purchaseAssessment(entity,ctx,cost,decisionValuation.purchaseValueScope);
        const survival=ctx.board.length<BOARD_MAX && assessment.worth
          && Number.isFinite(assessment.value) && assessment.value>=2;
        if (!triple && !survival) return null;
        return {kind:triple?'triple':'survival',entityId:entity.id,cardId:entity.cardId,cost,
          value:Number.isFinite(assessment.value)?assessment.value:null};
      }).filter(Boolean).sort((a,b)=>(b.kind==='triple')-(a.kind==='triple')
        || (b.value??0)-(a.value??0))[0]||null : null;
    const maxTier=maxTavernTier(snap.game);
    const refreshPool=_reqRefreshQuote().pool(ctx,id=>this.card(id));
    // How late-scaling is the committed route? Drives the "sell blood, level
    // early" opening: a multiplier/retain build needs its high-tier engine a
    // cycle sooner, a murloc board does not.
    const lateCommitName = this.commitmentFor(ctx)?.name;
    const lateSpec = lateCommitName ? growthSpec(lateCommitName) : null;
    const tempo=tempoDecision({round:ctx.round,tier:ctx.tier,gold:ctx.gold,upgradeCost:Number.isFinite(techCost)?techCost:null,
      poolContext:require('../data/pool-view').recruitPoolContext(ctx),
      upgradeRefund,upgradeCapacity,
      maxTier,
      lateBias: lateSpec?.lateBias ?? 0,
      aggroBias: lateSpec?.aggroBias ?? 0,
      // How hard did the last combat actually hit us? Someone playing a fast
      // board makes early damage expensive, and selling blood against it loses
      // on the spot.
      recentDamage: this.lastDecisionAudit?.previousCombat?.actual === 'lost'
        ? Number(this.lastDecisionAudit.previousCombat.damageTaken) : 0,
      health:ctx.health,buyCost:this.buyCost(state),
      boardStats:ctx.board.reduce((n,e)=>n+num(e.tags?.ATK)+num(e.tags?.HEALTH),0),
      benchmark:this.upstream?.heroesTop?warbandBenchmark(this.upstream.heroesTop,snap.me?.hero?.cardId,ctx.round):null,
      shopOpportunity});
    let stayShadowPlan = null, upgradeShadowPlan = null;
    if (this.lastDecisionAudit) {
      this.lastDecisionAudit.tempo=tempo;
      this.lastDecisionAudit.tempoShopOpportunity=shopOpportunity;
      if (techAction && Number.isFinite(techCost) && techCost>=0 && techCost<=ctx.gold) {
        const time=observedRecruitMs;
        // Compare the full observed shop. A saved freeze is a preference,
        // not evidence that all other legal buys have zero value. When time
        // is unknown, the destructive first step cannot pass its live guard.
        const shadowCandidates=Number.isFinite(time)?candidates
          :candidates.filter(c=>c.action.kind!=='sell');
        const fullStayCandidates=shadowCandidates.filter(c=>c.action.kind!=='techUp');
        const executableStayCandidates=executableCandidates.filter(c=>c.action.kind!=='techUp');
        const stayLines=(executablePlan.lines||[]).filter(line=>!(line.steps||[]).some(a=>a.kind==='techUp'));
        const stayLegal=legal.filter(a=>firstSaleFloorAllows(a));
        const stayIncumbent=_reqResourceClosure().selectClosedLine(stayLines,stayLegal,
          {remainingMs:time,comparisonOnly:true});
        const sameStay=!!stayIncumbent||fullStayCandidates.length===executableStayCandidates.length
          &&fullStayCandidates.every(c=>executableStayCandidates.includes(c))
          &&!(executablePlan.steps||[]).some(a=>a.kind==='techUp');
        let shadowSearchesRemaining=sameStay?1:2;
        const shadowPlan=(gold,remainingMs,observations={},resumePrefix=null)=>{
          const searchStarted=foundationClock('brain.comparison.begin');
          // Reused stay evidence needs no second search. Share the available
          // time among searches still required, giving the last branch the
          // remainder instead of halving an already halved budget again.
          const comparisonBudget=foundationBudgeted?foundationRemaining()/shadowSearchesRemaining:120;
          shadowSearchesRemaining=Math.max(1,shadowSearchesRemaining-1);
          const ownedRefillAvailable=!Number.isFinite(remainingMs)&&hasOwnedRefillCandidate(ctx,shadowCandidates);
          const input={
          evaluationMemo,evaluationKey,obsDigests:sharedObsDigests,
          foundationUpgrade:foundation,cards:this.cards,
          engineLifecycle:this.experiment.engineLifecycle===true,
      sevenPillars:this.experiment.sevenPillars===true&&this.experiment.growthEconomy!==false,
          yearAutomaticTriggerBoundaries:this.experiment.yearAutomaticTriggerBoundaries!==false,
          yearAutomaticCounterModel:this.experiment.yearAutomaticCounterModel!==false,
          yearSpendTrinketModel:this.experiment.yearSpendTrinketModel!==false,
          yearPlayedCardGrowthModel:this.experiment.yearPlayedCardGrowthModel!==false,
          yearBattlecryHistoryModel:this.experiment.yearBattlecryHistoryModel!==false,
          now:this.plannerClock,
          deadline:foundationDeadline,
          semanticBeam:this.experiment.semanticBeam || capacityPressure,
          snapshot:resumePrefix?.snapshot??{...foundationState,tier:ctx.tier,gold,board:ctx.board,hand:ctx.hand,shop:ctx.shop,deity:ctx.deity,
            flags:this.pendingPurchaseBuff?.turn===state.turn?{nextPurchaseStats:this.pendingPurchaseBuff}:{},...observations},
          ...(resumePrefix?{resumePrefix,baselineValue:resumePrefix.baseline}:{}),
          maxDepth:_reqDecisionBudget().operatingDepth({candidates:shadowCandidates,remainingMs,
            timeAssumed:snap.recruitTimeAssumed===true,
            defaultDepth:capacityPressure||shadowCandidates.some(c=>c.action.kind==='activate'&&!c.terminal
            ||c.action.coinCastExpected?.amount>0&&c.cost===0&&!c.terminal
            ||this.experiment.engineLifecycle&&c.growthRouteIds?.length&&!c.terminal)?6:4})+(resumePrefix?.node.steps.length??0),
          // Use a stable expansion limit for the upgrade comparison. A tiny
          // wall-clock budget caused the same recorded position to alternate
          // between buying and upgrading under different CPU load.
          legal:legal.filter(a=>firstSaleFloorAllows(a)&&(a.kind!=='sell'||!this.experiment.engineLifecycle
            ||Number.isFinite(remainingMs)||ownedRefillAvailable)),
          candidates:cashoutCandidates(shadowCandidates.filter(c=>c.action.kind!=='techUp')),
          maxExpansions:144,budgetMs:comparisonBudget,
          evaluate:evaluateNode,
          remainingMs,
          };
          const knownStay=observations.tier===ctx.tier+1&&(stayShadowPlan?.lines||[])
            .filter(line=>_reqImmediatePlan().immediateCombat(line).status==='known'
              &&line.steps?.length)
            .sort((a,b)=>b.score-a.score)[0],
            knownSteps=knownStay?[...(resumePrefix?.node.steps||[]),...knownStay.steps]:null;
          const incumbent=knownSteps?_reqResourceClosure().planKnownSequence(
            // A known sequence is a narrow rebind, not another wide search.
            // Longer operating cycles must not vanish at the shadow beam's
            // ordinary depth cap; tier, money, callbacks and time are rerun.
            {...input,maxDepth:Math.max(input.maxDepth,knownSteps.length),
              budgetMs:comparisonBudget*(knownSteps.length>input.maxDepth?1:.4)},knownSteps,{resumePrefix}):null;
          const spent=foundationClock('brain.comparison.incumbent')-searchStarted;
          let result=planTurn({...input,budgetMs:Math.max(0,comparisonBudget-spent)});
          decisionSearchReports.push({searchStatus:result.searchStatus,timedOut:result.timedOut,
            searchStopReason:result.searchStopReason});
          if(gold===ctx.gold&&observations.tier!==ctx.tier+1){
            // This is still the identical current root. A wider stay search
            // may add alternatives, but cannot erase an already closed stay
            // line when its own budget expires. Upgrade branches rebind below.
            result=_reqResourceClosure().retainClosedIncumbent(result,
              (executablePlan.lines||[]).filter(line=>!(line.steps||[]).some(a=>a.kind==='techUp')),
              input.legal,{remainingMs,comparisonOnly:true});
          }
          if(incumbent){
            result.lines=[incumbent,...result.lines];
            if(incumbent.score>result.score){
              const {scope,searchStatus,...line}=incumbent;
              Object.assign(result,line);
            }
            result.revalidatedKnownSequence={scope:incumbent.scope,steps:incumbent.steps.length,
              score:incumbent.score};
          }
          if(!resumePrefix&&observations.tier===ctx.tier+1){
            // These continuations start AFTER payment and tier/effect changes.
            // Compare their terminal values to the same current root as stay,
            // using the already completed valuations, without another SDK run.
            const value=p=>foundation.valueLedger==='on'?p.initialValue.ledgerTotal:p.initialValue.total,
              afterValue=value(result),currentValue=value(executablePlan);
            if(Number.isFinite(afterValue)&&Number.isFinite(currentValue)){
              const prefixValueDelta=afterValue-currentValue;
              result.score+=prefixValueDelta;
              result.prefixValueDelta=prefixValueDelta;
              result.lines=result.lines.map(line=>({...line,score:line.score+prefixValueDelta,
                scoreBreakdown:{...line.scoreBreakdown,prefixValueDelta}}));
              result.alternatives=result.alternatives.map(line=>({...line,score:line.score+prefixValueDelta}));
            }else result.score=null; // Unstarted comparison is not a zero-valued upgrade.
          }
          if(sharedBudget){sharedBudget.record(gold===ctx.gold&&observations.tier!==ctx.tier+1?'stay-comparison':'upgrade-comparison',searchStarted,result,comparisonBudget);
            this.lastDecisionAudit.searchBudget=sharedBudget.view();}
          return result;
        };
        const duration=this.actionDuration('techUp');
        // A closed, still-admitted stay line already has the same root value.
        // Keep the main frontier's incomplete status when reusing that line.
        stayShadowPlan=sameStay?{..._reqResourceClosure().retainClosedIncumbent(
          {...executablePlan,...(stayIncumbent?{firstAction:null,steps:[],score:0}:{})},
          stayLines,stayLegal,{remainingMs:time,comparisonOnly:true}),
          lines:stayLines,reusedCurrentFrontier:true}:shadowPlan(ctx.gold,time);
        if(capacityPlan&&capacityPlan.score>stayShadowPlan.score)stayShadowPlan=capacityPlan;
        // Keep the dedicated upgrade reserve through any separate stay
        // search. Releasing it before that search let the first branch spend
        // the last milliseconds and left the actual tier comparison at zero.
        sharedBudget?.beginUpgradeComparison();
        const spendModel=require('./spend-trinket-model');
        const spendPrefix=spendModel.inspectSpendTrinket(ctx,{action:techAction,cost:techCost},
          {cards:this.cards,enabled:this.experiment.yearSpendTrinketModel!==false});
        const rootUpgradeLine=executablePlan.rootUpgrade&&(executablePlan.lines||[]).find(line=>line.steps?.length===1
          &&_reqActions().matchesLegalAction(line.steps[0],techAction)
          &&line.searchStatus==='complete'&&line.completion?.closed===true&&!line.completion.obligations?.length);
        const upgradePrefix=rootUpgradeLine?_reqTurnPlanner().prefixForLine(rootUpgradeLine,1):null;
        let paymentPrefix=null;
        if(rootUpgradeLine&&!upgradePrefix?.node.terminal&&(upgradePrefix||foundationBudgeted&&foundationRemaining()<=0)){
          const reused={...executablePlan,...rootUpgradeLine,firstAction:rootUpgradeLine.steps[0],
            estimatedDurationMs:rootUpgradeLine.durationMs,lines:[rootUpgradeLine],alternatives:[],
            searchStatus:executablePlan.searchStatus,timedOut:executablePlan.timedOut,
            reusedRootUpgrade:true,prefixValueDelta:rootUpgradeLine.score};
          upgradeShadowPlan=reused;
          if(upgradePrefix&&(!foundationBudgeted||foundationRemaining()>0)){
            // Resume the actual paid/tier-changed node with its original full
            // baseline. Scores already compare to the current root once.
            const continued=shadowPlan(ctx.gold,time,{tier:ctx.tier+1},upgradePrefix);
            upgradeShadowPlan=continued.steps?.length>1&&continued.completion?.closed
              &&continued.score>reused.score?{...continued,reusedRootUpgrade:true,prefixValueDelta:rootUpgradeLine.score}
                :{...continued,...reused,searchStatus:continued.searchStatus,timedOut:continued.timedOut,
                  searchStopReason:continued.searchStopReason,lines:[rootUpgradeLine,...continued.lines]};
          }
          for(const [name,expected]of [['spendChestPrefix',rootUpgradeLine.steps[0].spendChestExpected],
            ['spendBountyPrefix',rootUpgradeLine.steps[0].spendBountyExpected]])
            if(expected)upgradeShadowPlan[name]={status:'known',expected,reasons:[]};
        }else{
        paymentPrefix=projectLiveSpendPayment(techAction,techCost,{forComparison:true});
        if(paymentPrefix?.admissibleOutcomes){
          const initialPrefix=paymentPrefix,bound=require('./bounded-transition').advance(ctx,{action:techAction},{},{
            apply:()=>initialPrefix,evaluate:state=>plainEvaluateNode({...state,forecastElapsedMs:(ctx.forecastElapsedMs??0)+duration}),valueOf:r=>r.total,tempoOf:r=>r.components?.tempo,
            now:()=>foundationClock('brain.upgrade.payment-outcomes'),deadline:foundationDeadline??Infinity});
          paymentPrefix=bound.states?{...bound.transition,paymentOutcomeForecast:bound.evidence}
            :{...initialPrefix,paymentOutcomeComparisonIncomplete:true};
        }
        if(paymentPrefix){
          const chestPrefix=_reqSpendChest().inspect(ctx,techCost,id=>this.card(id)).status!=='none';
          const after=!paymentPrefix.paymentOutcomeComparisonIncomplete&&paymentPrefix.nextState&&{...paymentPrefix.nextState,
            forecastElapsedMs:(ctx.forecastElapsedMs??0)+duration};
          if(after&&paymentPrefix.status==='known'){
            upgradeShadowPlan=shadowPlan(upgradeGoldAfter,Number.isFinite(time)?Math.max(0,time-duration):null,after);
          }else{
            const gain=after?plainEvaluateNode(after).total-plainEvaluateNode({...ctx,flags:{}}).total:0;
            const valuedChest=after?.flags?.chestPayoutObservationRequired?.expected??paymentPrefix.spendChestExpected,
              valuedBounty=after?.flags?.bountyPayoutObservationRequired?.expected??paymentPrefix.spendBountyExpected;
            const handSize=after?after.hand.length+(valuedChest?.finalCount??0)
              +(valuedBounty?.arrivals??0):ctx.hand.length;
            upgradeShadowPlan={firstAction:techAction,steps:[techAction],score:Number.isFinite(gain)?gain:0,
              searchStatus:'model_boundary',timedOut:false,estimatedDurationMs:duration,
              completion:{closed:false,obligations:[
                ...(paymentPrefix.spendBountyExpected?.paymentJoin?.allocations?['observe-payment-capacity-allocation']:[]),
                ...(paymentPrefix.spendChestExpected?.arrivals?['observe-spend-chest']:[]),
                ...(paymentPrefix.spendBountyExpected?.arrivals?['observe-gold-spent-bounty']:[]),
                ...(after?.flags?.spendTrinketObservationRequired?['observe-spend-trinket']:[]),
                ...(!paymentPrefix.spendChestExpected&&!paymentPrefix.spendBountyExpected&&!after?.flags?.spendTrinketObservationRequired?[chestPrefix?'observe-spend-chest':'observe-gold-spent-bounty']:[])]},
              resourceOutcome:{gold:upgradeGoldAfter,boardSize:ctx.board.length,handSize,
                shopSize:ctx.shop.length,boardSlots:BOARD_MAX-ctx.board.length,handSlots:(ctx.handMax??HAND_MAX)-handSize}};
            if(paymentPrefix.paymentOutcomeForecast)upgradeShadowPlan.admissibleForecast=paymentPrefix.paymentOutcomeForecast;
            if(paymentPrefix.paymentOutcomeComparisonIncomplete)upgradeShadowPlan.paymentOutcomeComparisonIncomplete=true;
          }
          for(const [name,expected]of [['spendChestPrefix',paymentPrefix.spendChestExpected],['spendBountyPrefix',paymentPrefix.spendBountyExpected]])
            if(expected)upgradeShadowPlan[name]={status:paymentPrefix.status,expected,reasons:paymentPrefix.reasons||[]};
          if(!paymentPrefix.spendChestExpected&&!paymentPrefix.spendBountyExpected&&!after?.flags?.spendTrinketObservationRequired)
            upgradeShadowPlan[chestPrefix?'spendChestPrefix':'spendBountyPrefix']={status:paymentPrefix.status,expected:null,reasons:paymentPrefix.reasons||[]};
        }else if(spendPrefix.status==='not-applicable'){
          upgradeShadowPlan=shadowPlan(upgradeGoldAfter,Number.isFinite(time)?Math.max(0,time-duration):null,{tier:ctx.tier+1});
        }else{
          const after={...foundationState,gold:upgradeGoldAfter,tier:ctx.tier+1,
            board:structuredClone(ctx.board),hand:structuredClone(ctx.hand),shop:ctx.shop,deity:ctx.deity,
            flags:this.pendingPurchaseBuff?.turn===state.turn?{nextPurchaseStats:this.pendingPurchaseBuff}:{}};
          const projected=spendModel.applySpendTrinketProjection(ctx,after,spendPrefix,{cards:this.cards});
          if(projected&&spendPrefix.status==='known'){
            upgradeShadowPlan=shadowPlan(upgradeGoldAfter,Number.isFinite(time)?Math.max(0,time-duration):null,after);
          }else{
            // A reset, improvement or uncertain recipient prevents searching
            // purchases behind the upgrade. Credit only the currently bound
            // first buff; a fresh snapshot must supply the next cycle.
            const gain=projected?this.boardPlanDetail(after.board,{...ctx,...after,
              excludeActivationPotential:true}).total-this.boardPlanDetail(ctx.board,{...ctx,
              excludeActivationPotential:true}).total:0;
            upgradeShadowPlan={firstAction:techAction,steps:[techAction],score:Number.isFinite(gain)?gain:0,
              searchStatus:'model_boundary',timedOut:false,estimatedDurationMs:duration,
              completion:{closed:false,obligations:['observe-spend-trinket']},
              resourceOutcome:{gold:upgradeGoldAfter,boardSize:ctx.board.length,handSize:ctx.hand.length,
                shopSize:ctx.shop.length,boardSlots:BOARD_MAX-ctx.board.length,handSlots:(ctx.handMax??HAND_MAX)-ctx.hand.length}};
          }
        }
        }
        upgradeShadowPlan.spendTrinketPrefix=structuredClone(spendPrefix);
        if(!paymentPrefix&&spendPrefix.status==='not-applicable'
          &&!upgradeShadowPlan.spendChestPrefix&&!upgradeShadowPlan.spendBountyPrefix){
          // Payment resources precede the optional same-shop continuation.
          // A useful continuation must not make paying the current upgrade
          // look as if it also spent that continuation's Gold or hand slots.
          upgradeShadowPlan.paymentResources={kind:'upgrade-payment-only',goldBefore:ctx.gold,
            goldAfter:upgradeShadowPlan.reusedRootUpgrade?rootUpgradeLine.resourceOutcome.gold:upgradeGoldAfter,
            boardSize:ctx.board.length,handSize:ctx.hand.length,
            handKnown:snap.me.handKnown===true,
            scope:'current payment; effects and next shop await fresh observation'};
        }
        this.lastDecisionAudit.tempoTradeoff=summarizeUpgradeTradeoff({
          gold:ctx.gold,upgradeCost:techCost,upgradeRefund,upgradeCapacity,buyCost:this.buyCost(state),health:ctx.health,
          boardStats:ctx.board.reduce((n,e)=>n+num(e.tags?.ATK)+num(e.tags?.HEALTH),0),
          benchmark:this.upstream?.heroesTop?warbandBenchmark(this.upstream.heroesTop,snap.me?.hero?.cardId,ctx.round):null,
          remainingMs:time,techDurationMs:duration,selected:tempo.upgrade?'upgrade':'stay',reason:tempo.reason,
          stayPlan:stayShadowPlan,
          upgradePlan:upgradeShadowPlan,
        });
      }
    }
    // Unknown-clock investigations cannot consume the executable/upgrade reserve.
    // Their indivisible native work may overrun a nominal diagnostic slice.
    if(diagnosticOperating)compareOperatingCycle();
    const heldDeploymentWitness=operatingWitness||((snap.recruitTimeAssumed===true||!Number.isFinite(snap.recruitRemainingMs))
      &&ctx.board.length===BOARD_MAX&&candidates.some(c=>c.forecastActivation)
      ?runPlan(candidates.filter(c=>c.action.kind==='sell'||c.forecastActivation
        ||c.addBoard&&ctx.hand.some(e=>e.id===c.addBoard.id&&['BG36_356','BG36_356_G'].includes(e.cardId))),
        {diagnosticOnly:true}):null);
    // A priced owned deployment can wait for the clock while a separate
    // purchase or cast proceeds. Keep its evidence even when it is not the
    // executable pick; the next observation rebuilds the entire reservation.
    if(!operatingWitness&&heldDeploymentWitness?.diagnosticOnly&&heldDeploymentWitness.score>0
      &&heldDeploymentWitness.proposedFirstAction?.kind==='sell'&&heldDeploymentWitness.completion?.closed
      &&!heldDeploymentWitness.completion.obligations?.length
      &&assessSale(heldDeploymentWitness,heldDeploymentWitness.proposedFirstAction,{reservationOnly:true}).safe)
      operatingWitness=heldDeploymentWitness;
    if(heldDeploymentWitness&&this.lastDecisionAudit)this.lastDecisionAudit.heldDeploymentDiagnostic={
      executable:false,score:heldDeploymentWitness.score,steps:heldDeploymentWitness.steps,
      completion:heldDeploymentWitness.completion,proposedFirstAction:heldDeploymentWitness.proposedFirstAction,
      searchStatus:heldDeploymentWitness.searchStatus,estimatedDurationMs:heldDeploymentWitness.estimatedDurationMs};
    // Finish both resource branches before combat simulation spends wall
    // time from its independent budget and starves the upgrade comparison.
    const rankedExecutablePlan=this.rerankByCombat(executablePlan,ctx,state,snap);
    if(rankedExecutablePlan.combatRerank?.survivalRisk){
      ctx.survivalRisk=rankedExecutablePlan.combatRerank.survivalRisk;
      if(this.lastDecisionAudit)this.lastDecisionAudit.survivalRisk=ctx.survivalRisk;
    }
    const attachTrainingAudit=()=>{
      if(!this.lastDecisionAudit)return;
      // Shadow work belongs after the executable choice. A planner deadline
      // must not shrink because diagnostic scoring ran before the search.
      if(this.experiment?.routeShadow!==false&&snap.me?.board?.length===7
        &&snap.me?.hand?.some(e=>e.cardId==='BG32_111')){
        const {buildClosedCashout}=require('./closed-cashout');
        this.lastDecisionAudit.closedCashoutShadow=legal.filter(a=>a.kind==='sell').map(a=>{
          const saleEntity=state.entities.get(a.entityId);
          return buildClosedCashout({snapshot:snap,legal,saleEntityId:a.entityId,
            saleValue:Number.isFinite(saleEntity?.tags?.BACON_SELL_VALUE)
              ?saleEntity.tags.BACON_SELL_VALUE:1,cardFor:id=>this.card(id)});
        }).filter(route=>route.status==='shadow-observation-boundary')
          .sort((a,b)=>a.resourceLedger.lostBoardStats-b.resourceLedger.lostBoardStats)
          .slice(0,3);
      }
      if(stayShadowPlan&&upgradeShadowPlan){
        const branch=(id,kind,plan)=>({planId:id,branch:kind,score:plan.score,
          searchStatus:plan.searchStatus,completion:plan.completion,
          resourceOutcome:plan.resourceOutcome});
        const comparison=compareTurnPlans({health:ctx.health,gold:ctx.gold},[
          branch('stay','stay',stayShadowPlan),branch('upgrade','upgrade',upgradeShadowPlan)]);
        this.lastDecisionAudit.turnPlanComparison={
          searchStatus:comparison.searchStatus,selected:comparison.selected,
          missingFacts:comparison.missingFacts,
          ranked:comparison.ranked.map(plan=>({planId:plan.planId,score:plan.score}))};
      }
    };
    const tempoTimeOk=!Number.isFinite(snap.recruitRemainingMs)||snap.recruitRemainingMs>=this.actionDuration('techUp')+600;
    // Only a frozen triple piece outranks a one-tier-behind upgrade; any other
    // frozen buy waits (live log: turn-1 freeze delayed tier 2 to turn 4).
    const frozenFirst=!!reserved?.triple&&tempo.gap<2;
    // The legacy evaluator already found a worthwhile board purchase that an
    // upgrade would crowd out. Respect it after a real recent loss while our
    // board is still thin; the tier option prior is not present combat power.
    const boardTempoRisk=!!this.lastDecisionAudit?.upgradeDeferredForBoardTempo
      && ctx.health<=25 && this.lastDecisionAudit?.previousCombat?.damageTaken>=5
      && ctx.board.length<5;
    // 后期"缺的环在本数就买得到"时不升本，钱留给定向搜索。
    // 这是用户 2026-10-20 02:13 那句"升到足够的本之后还有多余资金去搜索"的落地。
    const routeSaturated=(()=>{try{const n=this.routeNeedTier(ctx);
      return !!(n&&n.affordableNow);}catch(_){return false;}})();
    let upgradeChoice=chooseUpgrade({tempo,tradeoff:this.lastDecisionAudit?.tempoTradeoff,
      currentSearch:{plan:executablePlan,legal,candidates,previousResult:this.lastDecisionAudit?.previousCombat?.actual},
      upgradeEvidence:this.experiment.upgradeEvidence!==false,
      routeSaturated,refreshPool,
      health:ctx.health,round:ctx.round,tier:ctx.tier,timeOk:tempoTimeOk,frozenFirst,
      combatRisk:!!this.lastDecisionAudit?.upgradeDeferredForCombatRisk,boardTempoRisk,
      boardSize:ctx.board.length,
      handSize:ctx.hand.length,
      capacityPressure:ctx.hand.length>=(ctx.handMax??HAND_MAX)&&ctx.board.length>=BOARD_MAX,
      survivalRisk:ctx.survivalRisk,
      combatPresence:_reqDeploymentOpportunity().combatPresence(ctx.board,ctx.hand),
      recentDamageTaken:this.lastDecisionAudit?.previousCombat?.actual==='lost'
        ?this.lastDecisionAudit.previousCombat.damageTaken:0});
    if(this.experiment.sevenPillars&&this.experiment.heroPlanning!==false){
      const comparison=_reqHeroResourcePlan().compareHeroUpgrade(upgradeChoice,stayShadowPlan);
      upgradeChoice=comparison.choice;
      if(this.lastDecisionAudit)this.lastDecisionAudit.heroUpgradeComparison=comparison;
    }
    if(ctx.survivalRisk?.emergencySurvival&&!upgradeChoice.scores.freeUpgradeKnown){
      upgradeChoice={...upgradeChoice,selected:'stay',eligible:false,
        reason:'当前生命承受不起最近一次实见伤害，先比较本场可兑现战力'};
    }
    if(cashout.active){
      upgradeChoice={...upgradeChoice,selected:'stay',eligible:false,
        reason:'招募时间接近收尾，先完成当前可支付的正收益兑现链'};
    }
    if(operatingWitness){
      upgradeChoice={...upgradeChoice,selected:'stay',eligible:false,
        reason:'已观察到正收益腾格成长链，先确认计时并部署，再比较升本'};
    }
    if(foundation.valueLedger!=='off') {
      // A completed search with no profitable action has an observed zero
      // outcome. Preserve it here, just as the ordinary upgrade comparison
      // does; an interrupted or resource-incomplete search remains unknown.
      const completedZeroStay=stayShadowPlan?.searchStatus==='no_feasible_candidate'
        &&stayShadowPlan.timedOut!==true&&stayShadowPlan.score===0&&!stayShadowPlan.steps?.length
        &&stayShadowPlan.completion?.closed===true
        &&Array.isArray(stayShadowPlan.completion.obligations)&&!stayShadowPlan.completion.obligations.length
        &&['gold','boardSize','handSize'].every(key=>Number.isFinite(stayShadowPlan.resourceOutcome?.[key])
          &&stayShadowPlan.resourceOutcome[key]>=0);
      let comparison=_reqStrategyV4UpgradeChoice().compareUpgradeAndStay({upgradePlan:{score:upgradeChoice.scores.upgrade},stayResult:{status:stayShadowPlan?.timedOut?'budget_exhausted':stayShadowPlan?.searchStatus==='complete'||completedZeroStay?'complete':'unsupported',bestFeasiblePlan:stayShadowPlan?.steps?.length||completedZeroStay?stayShadowPlan:null},riskEvidence:{blocked:!upgradeChoice.eligible},deadline:foundationDeadline,now:foundationClock});
      // chooseUpgrade separately proves the current zero price, retained
      // resources and a recruit window covering the known remaining gain.
      // That proof survives a wider search deadline; neither search becomes
      // complete, and all current-option/input guards still apply.
      if(upgradeChoice.scores.freeUpgradeKnown&&upgradeChoice.eligible&&upgradeChoice.selected==='upgrade')
        comparison={...comparison,choice:'upgrade',basis:'observed-free-upgrade'};
      if(upgradeChoice.scores.cheapUpgradeKnown&&upgradeChoice.eligible&&upgradeChoice.selected==='upgrade')
        comparison={...comparison,choice:'upgrade',basis:'observed-one-gold-upgrade-preserves-known-prefix'};
      if(upgradeChoice.scores.retainedGainUpgradeKnown&&upgradeChoice.eligible&&upgradeChoice.selected==='upgrade')
        comparison={...comparison,choice:'upgrade',basis:'same-known-sequence-revalidated-after-paid-upgrade'};
      if(upgradeChoice.scores.catchupBudgetKnown&&upgradeChoice.eligible&&upgradeChoice.selected==='upgrade')
        comparison={...comparison,choice:'upgrade',basis:'observed-low-tier-catchup-retains-current-resources'};
      if(upgradeChoice.scores.bountyPaymentPrefixKnown&&upgradeChoice.eligible&&upgradeChoice.selected==='upgrade')
        comparison={...comparison,choice:'upgrade',basis:'observed-bounty-payment-prefix'};
      if(upgradeChoice.scores.chestPaymentPrefixKnown&&upgradeChoice.eligible&&upgradeChoice.selected==='upgrade')
        comparison={...comparison,choice:'upgrade',basis:'observed-chest-payment-prefix'};
      if(this.lastDecisionAudit)this.lastDecisionAudit.foundationUpgradeComparison=comparison;
      if(foundation.valueLedger==='on'&&comparison.choice!=='upgrade'){upgradeChoice.selected='stay';upgradeChoice.eligible=false;}
    }
    if(this.lastDecisionAudit)this.lastDecisionAudit.upgradeDeferredForBoardLoss=boardTempoRisk;
    if(this.lastDecisionAudit)this.lastDecisionAudit.v4UpgradeChoice=upgradeChoice;
    if(this.lastDecisionAudit?.tempoTradeoff){
      const tradeoff=this.lastDecisionAudit.tempoTradeoff;
      tradeoff.tempoProposal={selected:tradeoff.selected,reason:tradeoff.reason};
      tradeoff.selected=upgradeChoice.selected;
      tradeoff.reason=upgradeChoice.reason;
    }
    const tempoUpgrade=()=>{
      this.turnMemo = memoBefore.turn===snap.turn ? {...memoBefore} : {turn:snap.turn,refreshes:0,froze:false,moves:0};
      this.freezePlan = freezeBefore;
      const action={...techAction,reason:`升本（${ctx.tier}→${ctx.tier+1}）：${upgradeChoice.reason}`};
      if (this.lastDecisionAudit) this.lastDecisionAudit.turnPlan={...aggregateSearchState(upgradeShadowPlan??rankedExecutablePlan),firstAction:action,steps:[action],
        score:upgradeChoice.scores.upgrade??0,guardrail:'v4-upgrade-comparison',
        lines:[{steps:[action],score:upgradeChoice.scores.upgrade??0,durationMs:this.actionDuration('techUp'),
          strategic:{branch:'upgrade',sameShopAfterUpgrade:this.lastDecisionAudit.tempoTradeoff?.upgrade?.sameTurnPlanScore??null,
            futureTierOption:upgradeChoice.scores.futureTierOption,
            healthRisk:upgradeChoice.scores.healthRisk,earlyCost:upgradeChoice.scores.earlyCost,
            evidence:'tier-option-prior-not-observed-next-shop'},
          resourceOutcome:{gold:upgradeGoldAfter,boardSize:ctx.board.length,handSize:ctx.hand.length,
            boardSlots:BOARD_MAX-ctx.board.length,handSlots:(ctx.handMax??HAND_MAX)-ctx.hand.length}},
          ...(stayShadowPlan?.lines||[]).filter(line=>line.steps?.length&&Number.isFinite(line.score)&&line.score>0)
            .map(line=>({...line,strategic:{branch:'stay',sameShopScore:line.score,
              evidence:'observed-shop-bounded-plan'}}))],
        resourceOutcome:{gold:upgradeGoldAfter,boardSize:ctx.board.length,handSize:ctx.hand.length,
          boardSlots:BOARD_MAX-ctx.board.length,handSlots:(ctx.handMax??HAND_MAX)-ctx.hand.length}};
      attachTrainingAudit();
      if(this.experiment.sevenPillars&&this.experiment.decisionFunnel!==false&&this.lastDecisionAudit)
        this.lastDecisionAudit.candidateFunnel=_reqCandidateFunnel().candidateFunnel({legal,candidates,cashout,generationDiagnostics:candidateGenerationDiagnostics,
          plan:this.lastDecisionAudit.turnPlan,selected:action,admissions:this.sevenAdmissions||[],prechecks:firstSaleFloorPrechecks});
      if(this.experiment.sevenPillars)this.horizonIntent=null;
      return {...action,basedOnRevision:state.parser.options.seq};
    };
    if (ctx.requiredBoardSize==null&&upgradeChoice.selected==='upgrade' && techAction
      &&rankedExecutablePlan.firstAction?.kind!=='techUp') return tempoUpgrade();
    let plan=rankedExecutablePlan;
    if(capacityPlan){
      const fundedOrdinaryFirst=_reqHeroResourcePlan().fundingActionGain(plan.firstAction)>0
        &&plan.completion?.closed===true&&capacityPlan.firstAction?.kind==='sell';
      const ordinary=plan,preferred=(!plan.firstAction||plan.firstAction.kind==='refresh'||(fundedOrdinaryFirst?capacityPlan.score>plan.score+1e-9:capacityPlan.score>=plan.score))?capacityPlan:ordinary,
        other=preferred===capacityPlan?ordinary:capacityPlan,seen=new Set();
      // Keep the ordinary frontier when a dedicated slot-opening search wins.
      // Survival and later strategy comparisons still need the alternative
      // that spends current resources without first dismantling the board.
      const mergedLines=[...(preferred.lines||[]),...(other.lines||[])].filter(line=>{
        const key=JSON.stringify(line.steps);if(seen.has(key))return false;seen.add(key);return true;
      });
      let mergedPortfolio=preferred.foundationPortfolio;
      if(preferred.foundationPortfolio&&other?.foundationPortfolio){
        const pSeen=new Set(),pool=[...(preferred.foundationPortfolio.plans||[]),...(other.foundationPortfolio.plans||[]),...mergedLines]
          .filter(line=>{const k=JSON.stringify(line.steps);if(pSeen.has(k))return false;pSeen.add(k);return true;})
          .map((line,i)=>({...line,planId:'merged-'+i,firstAction:line.steps?.[0]||line.firstAction}));
        const rebuilt=require('./candidate-portfolio').buildCandidatePortfolio({
          plans:pool,
          snapshot:{...ctx,cards:this.cards,legal,remainingMs:!snap.recruitTimeAssumed&&Number.isFinite(snap.recruitRemainingMs)?snap.recruitRemainingMs:null,
            commitmentAvailable:foundation.planContinuity!=='off'||this.experiment.engineLifecycle===true},
          localPlanId:'merged-0',limit:8});
        mergedPortfolio={...rebuilt,mode:preferred.foundationPortfolio.mode};
      }
      plan={...preferred,lines:mergedLines,...(mergedPortfolio?{foundationPortfolio:mergedPortfolio}:{})};
    }
    if(plan.steps?.length>=3&&plan.lines?.length>1)plan=_reqTurnPlanner().compareClosedHandSales(plan,ctx,legal);
    if(foundation.strategicMemory!=='off') {
      const memory=require('./strategic-memory');
      const freezeIntent=reserved?{reservations:[{obligationId:'buy:'+reserved.entityId,gold:reserved.cost,handSlots:1}]}:null;
      const update=memory.reconcileStrategicPlan(this.foundationStrategicIntent,{...foundationState,gameId:state.gameId,round:snap.round,gold:ctx.gold,board:ctx.board,hand:ctx.hand,shop:ctx.shop},plan.lines||[],freezeIntent);
      this.foundationStrategicIntent=update.intent;
      if(this.lastDecisionAudit)this.lastDecisionAudit.foundationStrategicMemory={intent:update.intent,reasons:update.reasons,reservations:update.reservations,status:foundation.strategicMemory};
      if(foundation.strategicMemory==='on'&&update.preferredPlan&&update.preferredPlan.score>=plan.score){const preferred=update.preferredPlan;plan={...plan,...preferred,firstAction:preferred.steps[0],estimatedDurationMs:preferred.estimatedDurationMs||preferred.durationMs};}
    }
    const survivalPressure=ctx.health<=12||Number.isFinite(ctx.survivalTurns)&&ctx.survivalTurns<2
      ||ctx.survivalRisk?.emergencySurvival||ctx.survivalRisk?.modeledLethalProbability>=.25;
    const survivalChoice=_reqImmediatePlan().selectImmediateSurvival(plan,{
      board:ctx.board,remainingMs:snap.recruitRemainingMs,pressured:survivalPressure});
    plan=survivalChoice.plan;
    if(this.lastDecisionAudit)this.lastDecisionAudit.immediateSurvival={
      status:survivalChoice.status,comparison:survivalChoice.comparison||null};
    let growthLoopResult = null;
    if (this.experiment.growthLoops && this.experiment.growthRoutes) {
      growthLoopResult = reconcileGrowthLoop(this.growthLoopIntent, {
        engineLifecycle:this.experiment.engineLifecycle===true,rulesVersion:engineSnapshot.rulesVersion,gold:ctx.gold,
        handMax:ctx.handMax,
        gameId:state.gameId,round:snap.round,health:ctx.health,playerId:ctx.playerId,
        survivalTurns:ctx.survivalTurns,board:ctx.board,hand:ctx.hand,shop:ctx.shop,
        deity:ctx.deity,heroPowers:ctx.heroPowers,trinkets:ctx.trinkets,typeModifiers:ctx.typeModifiers,botPlayerId:ctx.botPlayerId,
        legal,remainingMs:snap.recruitRemainingMs,
      },plan,{cardFor:id=>this.card(id)});
      this.growthLoopIntent = growthLoopResult.intent;
      if (growthLoopResult.preferredPlan) {
        const preferred = growthLoopResult.preferredPlan;
        plan = {...plan, ...preferred, firstAction:preferred.steps[0],
          completion:{closed:true,obligations:[]},
          estimatedDurationMs:preferred.estimatedDurationMs??preferred.durationMs,
          stateRevision:state.parser.options.seq};
      }
      if (this.lastDecisionAudit) this.lastDecisionAudit.growthLoop = {
        intent:growthLoopResult.intent,reasons:growthLoopResult.reasons,
        alternatives:growthLoopResult.alternatives||[],
        selected:!!growthLoopResult.preferredPlan,
      };
    }
    let horizonComparison=null;
    if(this.experiment.sevenPillars&&this.experiment.horizonPlanning!==false){
      const horizon=require('./horizon-planner');
      const lines=(plan.lines||[]).map((line,index)=>plan.combatRerank&&!plan.combatRerank.skipped
        &&Number.isFinite(plan.combatRerank.lines?.[index]?.total)?{...line,score:plan.combatRerank.lines[index].total}:line);
      const snapshot={...ctx,...engineSnapshot,cards:this.cards,remainingMs:snap.recruitRemainingMs};
      const comparison=horizon.compareHorizons({snapshot,lines,previous:this.horizonIntent,cardFor:id=>this.card(id)});
      if(!survivalPressure&&comparison.selected&&comparison.selected.horizon.score>0&&comparison.selected.horizon.score>=plan.score){
        const chosen=comparison.selected,
          rankedSteps=new Set(comparison.ranked.map(line=>line.steps)),
          // An observed action can be valid for this turn while the horizon
          // stops at its unknown result. Keep the already priced prefix.
          currentOnly=(plan.lines||[]).filter(line=>!rankedSteps.has(line.steps));
        plan={...plan,...chosen,lines:[...comparison.ranked,...currentOnly],firstAction:chosen.steps[0],score:chosen.horizon.score};
      }
      horizonComparison=comparison;
    }
    let action=plan.firstAction;
    let planGuardrail=null, saleGuard=null, pendingDeployment=operatingWitness?{
      score:operatingWitness.score,requiredGold:operatingWitness.requiredGold,
      steps:structuredClone(operatingWitness.steps),resourceOutcome:structuredClone(operatingWitness.resourceOutcome),
      gameId:state.gameId,turn:snap.turn,stateRevision:state.parser.options.seq,
      requiresTimerConfirmation:true,executable:false,blockedReasons:snap.recruitTimeAssumed===true||!Number.isFinite(snap.recruitRemainingMs)?['unknown-timer','insufficient-confirmed-time']:['insufficient-confirmed-time'],
      reason:'已有正收益腾格成长链，等待新鲜计时；继续比较可立即执行的非出售动作'}:null;
    if(!action&&plan.timedOut&&cashout.active){
      const payable=_reqTurnCashout().retainedPayoff(cashout,{
        ...ctx,cards:this.cards,stateRevision:state.parser.options.seq,remainingMs:observedRecruitMs,
        commitmentAvailable:foundation.planContinuity==='on'||this.experiment.engineLifecycle===true
      },plannerLegal);
      if(payable){
        plan={...plan,...payable,lines:[payable,...(plan.lines||[])]};
        action=payable.firstAction;
        planGuardrail='保留已完成估值的收尾战力方案，收到回执后重新规划';
      }
    }
    const frozenBuyFallback = fallback?.kind==='buy' && /^购买上轮冻结目标/.test(fallback.reason);
    const v2ConfirmsFrozenBuy = !frozenBuyFallback || (plan.firstAction?.kind==='buy'
      && plan.firstAction.entityId===fallback.entityId && plan.score>0);
    // The planner may price the only first-turn body below its gold cost.
    // Leaving an empty board with three gold is worse than buying a legal,
    // positively assessed minion that can still be played before combat.
    const openingBodyBuy = !action && fallback?.kind==='buy' && ctx.round===1
      && ctx.board.length===0 && ctx.hand.length===0
      && (this.lastDecisionAudit?.purchaseCandidates||[]).some(o=>o.entityId===fallback.entityId
        && o.cardType==='MINION' && o.legal && o.worthwhile && o.value>0
        && Number.isFinite(o.cost) && o.cost<=ctx.gold)
      && (()=>{const e=ctx.shop.find(x=>x.id===fallback.entityId);
        return e&&this.isMinionCard(e)&&num(e.tags?.ATK)+num(e.tags?.HEALTH)>0;})()
      && (!Number.isFinite(snap.recruitRemainingMs)
        || snap.recruitRemainingMs>=this.actionDuration('buy')+this.actionDuration('play')+600);
    // V1 remains a conservative tempo fallback for an ordinary hand minion
    // play into an open slot. It must not spend gold, refresh, upgrade, or
    // sell when V2 found no positive complete line: those legacy choices can
    // contradict V2's current-state purchase and investment valuation.
    const safeLegacyTempoPlay = fallback?.kind==='play'&&ctx.board.length<BOARD_MAX
      &&!fallback.target&&!(fallback.targets||[]).length&&!(fallback.subOptions||[]).length
      &&(()=>{const entity=ctx.hand.find(e=>e.id===fallback.entityId);
        return this.isMinionCard(entity)
          &&minionChoiceSupported(entity.cardId,entity.tags,this.card(entity.cardId))
          &&!shouldPreserveInHand(entity.cardId, ctx.board, id => this.card(id));})();
    if (openingBodyBuy) {
      action=fallback;
      planGuardrail='首回合空场，购买已评为值得买的合法随从';
    } else if (!action && fallback && v2ConfirmsFrozenBuy && safeLegacyTempoPlay) {
      // The legacy proposal names the immediate body. Keep the present
      // candidate's receipts (including the triple prize) when time is short.
      const deployment=executableCandidates.find(c=>c.action.kind==='play'&&c.addBoard
        &&c.action.entityId===fallback.entityId&&c.action.cardId===fallback.cardId
        &&c.action.target==null&&!c.action.magneticOnly&&!c.action.sacrificesFriendly);
      action=deployment?.action??fallback;
      planGuardrail='本次搜索未选出首步，按当前合法手牌补场并核对出场效果';
    } else if (!action && fallback && !safeLegacyTempoPlay) {
      const preservedHandPlay = fallback.kind === 'play' && ctx.hand.some(e =>
        e.id === fallback.entityId && shouldPreserveInHand(e.cardId, ctx.board, id => this.card(id)));
      planGuardrail = preservedHandPlay
        ? '手牌随从适合留在手牌触发战斗效果，不打出到场面并正常停手'
        : fallback.kind==='sell'&&!plan.timedOut&&(plan.lines||[]).some(l=>l.steps?.[0]?.kind==='sell'&&l.completion?.closed!==false)
          ?'已完成满场换位比较，全部替换方案均为负收益，拦截亏损出售并保留当前阵容'
          :`V2无正收益完整方案，已拦截V1 ${fallback.kind} 回退`;
    } else if (!action && frozenBuyFallback && !v2ConfirmsFrozenBuy) {
      planGuardrail='上轮冻结目标未获V2本轮正收益确认，取消强制购买';
    }
    // Every sale needs the current ownership/investment/closure checks,
    // including V1 fallbacks. A fully priced replacement owns its loss and
    // needs positive net/current combat gain; incomplete prefixes retain
    // their conservative floor. A V1 agreement supplies neither proof.
    if(!operatingWitness&&heldDeploymentWitness?.proposedFirstAction?.kind==='sell'&&heldDeploymentWitness.score>0
      &&(!action||action.kind==='sell'&&heldDeploymentWitness.score>=plan.score
        ||action.kind==='refresh'&&currentEntity(action.entityId)?.tags?.COST>0)) {
      // Run the ordinary investment/core/closure guards on the witness after
      // freeze revalidation. Diagnostic authority still prevents all input.
      plan={...heldDeploymentWitness,firstAction:heldDeploymentWitness.proposedFirstAction};
      action=plan.firstAction;
    }
    const rejectedSales=[];
    for (let retry=0; action?.kind==='sell' && retry<ctx.board.length; retry++) {
      const target=ctx.board.find(e=>e.id===action.entityId);
      const capacityPairException=this.breaksProtectedPair(target,ctx)&&capacityPairIds.has(target?.id)&&capacityPairCheck(plan);
      const assessment=assessSale(plan,action,{capacityPairException});
      saleGuard=assessment.evidence;
      const safeSale=assessment.safe;
      if (safeSale) {
        planGuardrail=rejectedSales.length
          ? '已排除不安全出售，重排后出售通过保护线'
          : '出售通过保护线：整队方案净收益足够';
        break;
      }
      // The continuation can make this line unsuitable while a fully priced
      // replacement with the very same sale is still executable.
      const replacements=(plan.lines||[]).filter(line=>line.steps!==plan.steps
        &&line.steps?.[0]?.kind==='sell'&&line.steps[0].entityId===action.entityId
        &&line.steps.every(step=>step.kind!=='sell'||!rejectedSales.includes(step.entityId)))
        .sort((a,b)=>b.score-a.score||a.durationMs-b.durationMs);
      let replacementAccepted=false;
      for(const line of replacements){
        const firstAction=line.steps[0],alternative={...plan,...line,firstAction,estimatedDurationMs:line.durationMs,
          searchStatus:plan.searchStatus};
        const check=assessSale(alternative,firstAction,{capacityPairException:capacityPairIds.has(target?.id)&&capacityPairCheck(alternative)});
        if(!check.safe)continue;
        plan=alternative;action=firstAction;saleGuard=check.evidence;
        replacementAccepted=true;
        planGuardrail='保留同一次出售后可完成的补场方案，先按真实回执执行';
        break;
      }
      if(replacementAccepted)break;
      rejectedSales.push(action.entityId);
      // A vetoed highest-scoring line must not suppress every other action.
      // Search again without that sale, then apply the same guard to the next
      // line. The live round-8/9 failure stranded seven gold twice here.
      const excluded=new Set(rejectedSales);
      const incumbentLines=(plan.lines||[]).filter(line=>line.steps?.every(step=>step.kind!=='sell'||!excluded.has(step.entityId)));
      if(sharedBudget&&sharedBudget.currentRemaining()<=0){
        const bestIncumbent=incumbentLines.filter(line=>line.completion?.closed!==false&&!(line.completion?.obligations?.length)&&line.steps?.length&&line.score>0)
          .sort((a,b)=>b.score-a.score||a.durationMs-b.durationMs)[0];
        plan=bestIncumbent?{...plan,...bestIncumbent,firstAction:bestIncumbent.steps[0],estimatedDurationMs:bestIncumbent.durationMs,lines:incumbentLines}
          :{...plan,firstAction:null,steps:[],score:0,lines:incumbentLines};
        action=plan.firstAction;
        planGuardrail=action?'已排除未通过保护线的出售并选用已完成的次优路线':'已排除未通过保护线的出售；剩余候选已用尽搜索预算';
      }else{
        plan=runPlan(executableCandidates.filter(c=>c.action.kind!=='sell'||!excluded.has(c.action.entityId)),{incumbentLines});
        action=plan.firstAction;
        planGuardrail='已排除未通过保护线的出售并重排剩余动作';
      }
    }
    // A saved freeze is only a hint. Revalidation by the legacy heuristic is
    // not enough: buy it only when V2 still ranks that exact purchase as a
    // positive first action in the current board state.
    if (frozenBuyFallback && v2ConfirmsFrozenBuy && action?.kind==='buy' && action.entityId===fallback.entityId)
      action={...action,reason:fallback.reason};
    // A last-turn freeze may go first on a one-tier gap; if it is not bought
    // now, the upgrade still happens this turn.
    if (ctx.requiredBoardSize==null&&!pendingDeployment && !cashout.active && !ctx.survivalRisk?.emergencySurvival && (foundation.valueLedger!=='on'||upgradeChoice.eligible) && frozenFirst && techAction && !(action && (plan.steps||[]).some(step=>step.kind==='buy'&&step.entityId===reserved.entityId))
      && chooseUpgrade({tempo,tradeoff:this.lastDecisionAudit?.tempoTradeoff,refreshPool,
        routeSaturated:(()=>{try{const n=this.routeNeedTier(ctx);
          return !!(n&&n.affordableNow);}catch(_){return false;}})(),
        health:ctx.health,round:ctx.round,tier:ctx.tier,timeOk:tempoTimeOk,frozenFirst:false,
        combatRisk:!!this.lastDecisionAudit?.upgradeDeferredForCombatRisk,boardTempoRisk,
        boardSize:ctx.board.length,
        capacityPressure:ctx.hand.length>=(ctx.handMax??HAND_MAX)&&ctx.board.length>=BOARD_MAX,survivalRisk:ctx.survivalRisk,
        recentDamageTaken:this.lastDecisionAudit?.previousCombat?.actual==='lost'
          ?this.lastDecisionAudit.previousCombat.damageTaken:0}).selected==='upgrade') return tempoUpgrade();
    const same = action && fallback && action.kind===fallback.kind && action.entityId===fallback.entityId && action.target===fallback.target;
    this.turnMemo = same || !fallback ? memoAfter : (memoBefore.turn===snap.turn ? {...memoBefore} : {turn:snap.turn,refreshes:0,froze:false,moves:0});
    this.freezePlan = same || !fallback ? freezeAfter : freezeBefore;
    // V1 can nominate a shop buy that V2 rejects. Since V1 returned before
    // reaching its refresh branch, V2 then has no way to search a new shop.
    // Clearing a dead card first also funds the roll the planner fell back to.
    // The former handCycleAction could sell a board minion without a
    // replacement. A sale now requires a complete positive planner line.
    if (action?.kind==='sell') {
      const check=validatePlan({plan:{...plan,firstAction:action},
        // Engine lifecycle uses the persisted legacy commitment when the
        // foundation continuity feature is off (Autopilot.startCommitment).
        snapshot:{...ctx,cards:this.cards,stateRevision:state.parser.options.seq,commitmentAvailable:foundation.planContinuity==='on'||this.experiment.engineLifecycle===true},legal,
        remainingMs:!snap.recruitTimeAssumed&&Number.isFinite(snap.recruitRemainingMs)?snap.recruitRemainingMs:null,
        riskPolicy:this.experiment.riskTiering?require('./risk-policy').policyFor({health:ctx.health,round:ctx.round,routePhase:this.winCondition?.phase}):undefined});
      if(capacityPlan&&this.lastDecisionAudit?.capacityRelief)this.lastDecisionAudit.capacityRelief.validation=check;
      if(check.ok&&check.penalty>0){
        plan={...plan,rawScore:plan.score,score:check.adjustedScore,riskPenalty:check.penalty,riskPenalties:check.penalties};
        if(nonSalePlan?.firstAction&&nonSalePlan.score>plan.score){plan=this.rerankByCombat(nonSalePlan,ctx,state,snap);action=plan.firstAction;}
      }
      if (!check.ok) {
        // A legal, safe and fully modeled held deployment blocked only by
        // the clock is evidence to reserve resources, never input authority.
        // Rebuild this evidence from the current snapshot on every decision.
        const timeReasons=new Set(['unknown-timer','insufficient-confirmed-time','TIME_INSUFFICIENT','diagnostic-only-plan']);
        if(check.reasons.length&&check.reasons.every(reason=>timeReasons.has(reason))
          &&Number.isFinite(plan.estimatedDurationMs)&&plan.score>0
          &&plan.completion?.closed&&!(plan.completion.obligations||[]).length
          &&plan.steps?.some(step=>step.kind==='play'
            &&ctx.hand.some(entity=>entity.id===step.entityId&&this.isMinionCard(entity)))) {
          pendingDeployment={...pendingDeployment,score:plan.score,requiredGold:plan.lines?.find(line=>line.steps===plan.steps)?.requiredGold,
            steps:structuredClone(plan.steps),
            resourceOutcome:structuredClone(plan.resourceOutcome),
            gameId:state.gameId,turn:snap.turn,requiresTimerConfirmation:snap.recruitTimeAssumed===true||!Number.isFinite(snap.recruitRemainingMs),
            stateRevision:state.parser.options.seq,blockedReasons:[...new Set(check.reasons)],
            executable:false,reason:'已有正收益手牌部署路线，保留金币并等待计时确认'};
        }
        // A rejected destructive line must not hide a separate legal buy or
        // spell in the same observed shop. Re-plan without sales; the sale
        // still requires its original confirmed-time and completion checks.
        plan=nonSalePlan?this.rerankByCombat(nonSalePlan,ctx,state,snap):runPlan(candidates.filter(candidate=>candidate.action.kind!=='sell'
          &&candidate.action.kind!=='techUp'
          // Modeled opportunity rolls and ordinary fallback scouts must obey
          // the same reservation. A positive roll utility is not growth.
          &&(!pendingDeployment||candidate.action.kind!=='refresh'||candidate.cost===0)));
        action=plan.firstAction;
        planGuardrail=`出售未执行：${check.reasons.join(',')}；已重新比较非出售方案`;
      }
    }
    if((!action||action.kind==='refresh')&&nonSalePlan?.firstAction&&nonSalePlan.score>0){
      plan=this.rerankByCombat(nonSalePlan,ctx,state,snap);action=plan.firstAction;
      planGuardrail='已在共享预算内比较可执行的非出售增益，按回执继续重算';
    }
    if(!action){
      const progress=_reqImmediatePlan().selectFreeQualityProgress(nonSalePlan,ctx,snap.recruitRemainingMs);
      if(progress){plan=progress;action=plan.firstAction;
        planGuardrail='零费用且无其他资源损失的永久质量增益优于停手；评分未加虚构收益';}
    }
    // Full historical journals show a distinct no-plan case: a full board,
    // seven cards in hand, unknown recruit clock, and an observed tier-4 body
    // that clearly beats the weakest body. The short planner correctly cannot
    // promise buy -> sell -> play without a clock, but rejecting the harmless
    // buy also discards the next turn's replacement option. Reserve at most
    // one well-evidenced body into hand; the sale and play need fresh options
    // and their ordinary safety checks on the next observation.
    if (!action && !reserved && foundation.candidatePortfolio!=='on'
      && ctx.round>=8 && ctx.board.length===BOARD_MAX && ctx.hand.length<=7
      // 原来还要求 ctx.health>=12：血量低就放弃"满场先买进手牌、下回合换位"。
      // 这个动作不消耗当前战力（买的是手牌位），纯发育，血量低时反而更该做。
      // 用户 2026-10-20："所有血量影响的操作都应该降权"。
      && !Number.isFinite(snap.recruitRemainingMs)
      && !this.turnMemo.fullBoardReserveUsed) {
      const weakest=ctx.board.slice().sort((a,b)=>this.boardKeepValue(a,ctx)-this.boardKeepValue(b,ctx))[0];
      const weakestInvestment=this.boardInvestment(weakest);
      const weakestProtected=archetypes&&(ENGINE_KEEP.has(baseCard(weakest?.cardId))
        ||!!(saleTactic&&(routeTactics.isProtectedCore(weakest,saleTactic)||routeTactics.wouldBreakMinTribeFloor(weakest,ctx.board||[],saleTactic,this))))
        ||protectedCompCards(comp).has(String(weakest?.cardId).replace(/_G$/,''))
        ||this.breaksProtectedPair(weakest,ctx);
      if (weakestInvestment.known && !weakestProtected
        && legal.some(a=>a.kind==='sell'&&a.entityId===weakest.id)) {
        const weakestStats=weakestInvestment.currentAttack+weakestInvestment.currentHealth;
        const reserveBuy=(this.lastDecisionAudit?.purchaseCandidates||[])
          .filter(o=>o.cardType==='MINION'&&o.legal&&o.worthwhile
            &&Number.isFinite(o.value)&&o.value>=2.5
            &&Number.isFinite(o.cost)&&o.cost<=ctx.gold)
          .map(o=>({assessment:o,entity:ctx.shop.find(e=>e.id===o.entityId),
            legalBuy:legal.find(a=>a.kind==='buy'&&a.entityId===o.entityId)}))
          .filter(({entity,legalBuy})=>{
            if (!entity || !legalBuy || !this.isMinionCard(entity)) return false;
            const card=this.card(entity.cardId);
            const mechanics=card?.mechanics||[];
            const tier=this.cardTier(entity);
            const attack=Number(entity.tags?.ATK),health=Number(entity.tags?.HEALTH);
            return tier>=4 && Number.isFinite(attack)&&Number.isFinite(health)
              &&attack+health>=1.5*weakestStats
              &&!entity.tags?.BATTLECRY &&!mechanics.includes('BATTLECRY')
              &&!mechanics.includes('CHOOSE_ONE')
              &&minionChoiceSupported(entity.cardId,entity.tags,card)
              &&EFFECT_PROFILES[entity.cardId]?.executionReady!==false;
          }).sort((a,b)=>b.assessment.value-a.assessment.value)[0];
        if (reserveBuy) {
          action={...reserveBuy.legalBuy,
            reason:`先买入留手，待新局面再比较换位：${reserveBuy.entity.cardId}`};
          this.turnMemo.fullBoardReserveUsed=true;
          planGuardrail='满场高价值随从先买入留手；出售及打出仍需新选项和独立安全验证';
          if (this.lastDecisionAudit) this.lastDecisionAudit.fullBoardReservation={
            cardId:reserveBuy.entity.cardId,entityId:reserveBuy.entity.id,
            assessmentValue:reserveBuy.assessment.value,cost:reserveBuy.assessment.cost,
            weakestCardId:weakest.cardId,weakestStats,
            candidateStats:Number(reserveBuy.entity.tags.ATK)+Number(reserveBuy.entity.tags.HEALTH),
            remainingMs:null,followUp:'reobserve-before-sale-or-play'};
        }
      }
    }
    const scoutRemaining=()=>observedRecruitMs!=null&&sharedBudget
      ?Math.max(0,observedRecruitMs-sharedBudget.view().elapsedMs):snap.recruitRemainingMs;
    const buffedShopGuard=archetypes?routeTactics.shouldPreserveBuffedShop(ctx,saleTactic,id=>this.card(id)):null;
    // A refresh is an information action: its unknown next shop cannot be
    // valued by the deterministic board planner. With no positive line, it
    // can seek either a purchase this turn or a strong freeze for next turn.
    if (!action && !reserved?.triple && !singleHeldInput) {
      const refresh=legal.find(a=>a.kind==='refresh');
      const healthRoll=_reqHealthCost().refreshResourceCheck({brain:this,ctx,state,action:refresh});
      const refreshCost=healthRoll.goldCost;
      const beforeScout=techAction&&_reqStrategyV4UpgradeChoice().upgradeBeforeScout({
        tempo,tradeoff:this.lastDecisionAudit?.tempoTradeoff,tier:ctx.tier,round:ctx.round,health:ctx.health,
        boardSize:ctx.board.length,handSize:ctx.hand.length,boardMax:ctx.boardMax,handMax:ctx.handMax,
        refreshCost,timeOk:tempoTimeOk,maxTier,refreshPool,pendingDeployment:!!pendingDeployment,
        frozenFirst:!!reserved?.triple,combatRisk:!!this.lastDecisionAudit?.upgradeDeferredForCombatRisk,
        boardTempoRisk,routeSaturated,cashout:cashout.active,survivalRisk:ctx.survivalRisk});
      if(this.lastDecisionAudit)this.lastDecisionAudit.beforeScoutUpgrade=beforeScout||null;
      if(ctx.requiredBoardSize==null&&beforeScout?.selected==='upgrade'){
        upgradeChoice={...upgradeChoice,selected:'upgrade',eligible:true,reason:beforeScout.reason,beforeScout};
        if(this.lastDecisionAudit)this.lastDecisionAudit.v4UpgradeChoice=upgradeChoice;
        return tempoUpgrade();
      }
      const buyCost=this.buyCost(state);
      const reserve=Number.isFinite(buyCost)?buyCost:null;
      const limit=ctx.health>2&&ctx.health<=20?MAX_LOW_HEALTH_REFRESH_PER_TURN
        :MAX_REFRESH_PER_TURN;
      // The current quote separates the life price from gold expenditure.
      const healthPaidRoll=healthRoll.paid===true;
      const healthRollBlocked=healthPaidRoll&&!healthRoll.allowed;
      const paidLimit=refreshCost===0&&!healthPaidRoll?limit:Math.min(limit,MAX_OPPORTUNITY_REFRESH_PER_TURN);
      const nextBudget=ctx.nextRecruitBudget??=nextRecruitBudget(ctx,{cardFor:id=>this.card(id),endTurnState:decisionValuation.endTurnState}),
        nextGold=nextBudget.conditionalGold??nextBudget.gold;
      const canBuyAfter=Number.isFinite(buyCost)&&Number.isFinite(refreshCost)&&ctx.gold-refreshCost>=reserve;
      // 「刷新找下轮值得冻结的目标」只在第 6 轮之后允许。
      // 实测 2026-10-20 04:19 这局：r2 金1 刷、r3 金2 刷、r4 金2 连刷两次，
      // 理由全是这一条。前期每次刷新花 1 金，看到好牌冻到下回合还要再花 3 金买
      // —— 等于用 4 金买一张 3 金的牌，而那 1 金本来该攒着升本。
      // 前期的正确动作是"有什么买什么 + 攒钱跳本"，不是花信息费。
      const canScoutFreeze=ctx.health>6&&(ctx.round||0)>=3&&Number.isFinite(buyCost)&&legal.some(a=>a.kind==='freeze')
        &&ctx.gold>=refreshCost&&!canBuyAfter
        &&nextGold!=null&&nextGold>=reserve&&!this.lastDecisionAudit?.freezeTarget
        &&(ctx.nextRecruitHandCapacity??=_reqTrinketRuleValue().nextRecruitHandCapacity(ctx,decisionValuation.endTurnState)).available>0;
      // At lethal pressure a full hand may still be convertible through a
      // sell→play→buy line. One information-only roll can look for a better
      // target, but it never commits to the sale or assumes the new shop.
      const fullHandUnlockLine=ctx.hand.length>=(ctx.handMax??HAND_MAX) && ctx.board.length>=BOARD_MAX
        &&(plan.lines||[]).some(line=>Number.isFinite(line.score)&&line.score>=-1.5
          &&line.steps?.[0]?.kind==='sell'
          &&line.steps.some(step=>step.kind==='play'
            &&ctx.hand.some(card=>card.id===step.entityId))
          &&line.steps.some(step=>step.kind==='buy'));
      const fullHandScoutTime=this.actionDuration('refresh')+this.actionDuration('sell')
        +this.actionDuration('play')+this.actionDuration('buy')+2500;
      const scoutRemainingMs=scoutRemaining();
      const canScoutFullHand=ctx.health<=10&&fullHandUnlockLine
        &&(this.turnMemo.fullHandScouts||0)<1
        &&Number.isFinite(refreshCost)&&refreshCost>=0
        &&ctx.gold-refreshCost>=reserve
        &&Number.isFinite(scoutRemainingMs)&&scoutRemainingMs>=fullHandScoutTime;
      const timeNeeded=this.actionDuration('refresh')
        +this.actionDuration(canBuyAfter||canScoutFullHand?'buy':'freeze')+1200;
      const timeOk=!Number.isFinite(scoutRemainingMs)||scoutRemainingMs>=timeNeeded;
      const extraRollTimeOk=this.turnMemo.refreshes<MAX_REFRESH_PER_TURN
        ||Number.isFinite(scoutRemainingMs)&&scoutRemainingMs>=timeNeeded;
      // Committed to a route but its core is nowhere in sight: rolling for it is
      // the only way to convert gold into the archetype, instead of buying yet
      // another body that never grows.
      // 搜索目标从"核心卡"扩到"当前缺的那几环的所有可填卡"（含过渡/替补），
      // 次数按阶段给：前期 1 次（先站住）、补环 3 次、拿全阶段 6 次
      // （用户 2026-10-20："后期升到足够的本之后还有多余资金去搜索"）。
      const stageInfo = (() => { try { return this.routeStage(ctx); }
        catch (_) { return { stage: 'no-route', subs: [] }; } })();
      const searchIds = [...new Set((stageInfo.subs || []).map(x => x.cardId))];
      // 后期极限搜索：缺 1 环要搜，缺 3 环更要搜 —— 那时换整套已经来不及，
      // 唯一的路是把缺的环一张张摸出来。前期只给 1 次（先站住）。
      // 刷新次数改由 route-matrix 的 STAGE_BUDGET 单点定义，避免"阶段改了、
      // 次数忘了改"这种两处不同步。abandoned 仍然是 0（已放弃流派，不再定向搜）。
      const searchLimit = stageInfo.stage === 'abandoned' ? 0
        : (() => {
          try { return _reqRouteMatrix().budgetFor(stageInfo.stage).refreshLimit; }
          catch (_) { return MAX_CORE_SEARCH_ROLLS; }
        })();
      const ownedNow=new Set([...(ctx.board||[]),...(ctx.hand||[])].map(e=>e.cardId));
      const coreOwned=searchIds.some(id=>ownedNow.has(id));
      const coreInShop=searchIds.some(id=>(ctx.shop||[]).some(e=>e.cardId===id));
      const coreSearchEnabled=stageInfo.stage!=='abandoned'&&stageInfo.stage!=='no-route'
        &&stageInfo.hasGrowthEngine===true
        &&searchIds.length>0&&!coreOwned&&!coreInShop
        &&(ctx.round||0)>=3&&(this.turnMemo.coreSearches||0)<searchLimit
        &&Number.isFinite(reserve)&&Number.isFinite(refreshCost)&&ctx.gold-refreshCost>=reserve;
      // Nothing on this shop beats what is already on the board, so the only
      // way to convert a big pile of gold is to look at another shop. Without
      // this the turn ended with 9-10 gold while chain-activating for one gold.
      // 满场 + 场上有过期随从 = 刷新买不进任何东西（REQ_MINION_CAP），
      // 只会把钱烧光。用户 01:12 现场："中期不换随从在这里疯狂刷新等死"，
      // 数据核对：这局 refresh=8、换血=0、第 10 轮场面 184（目标 244）。
      const boardFullForRefresh=(ctx.board||[]).length>=BOARD_MAX;
      const hasExpiredNow=(ctx.board||[]).some(e=>this.expiredSlot(e,ctx));
      const richSurplus=Number.isFinite(ctx.gold)&&ctx.gold>=5&&!this.turnMemo.froze
        &&Number.isFinite(refreshCost)&&ctx.gold-refreshCost>=0
        &&!(boardFullForRefresh&&hasExpiredNow);
      // 满场 + 有过期随从 + 还有钱：这时候刷酒馆是纯烧钱（买不进任何东西）。
      // 实测 2026-10-19 23:35 第 10 轮：10 金连刷 6 次，场上 7 个里有 5 个是
      // 3 本以下的垃圾，一张没换。必须先让 4c 的换血动作拿到机会。
      // 注意：这里必须和 4c 换血的触发条件一致（换血次数、剩余时间）。
      // 否则会出现"刷新被禁、换血又不触发"的死锁 —— 满场 10 金一个动作都不做。
      // 2026-10-20 00:34 实盘崩了 40 次：这里引用了 legacyRecruitAction 里的
      // 局部变量 left，在 nextRecruitAction 作用域根本不存在 —— 每次进到
      // 刷新分支就抛 ReferenceError，上层 catch 后返回 null，表现就是「停手」。
      const swapLeft=Number.isFinite(snap.recruitRemainingMs)?snap.recruitRemainingMs:null;
      const swapClockConfirmed=!this.experiment?.engineLifecycle
        ||(Number.isFinite(snap.recruitRemainingMs)&&snap.recruitTimeAssumed!==true);
      // 卖一张牌只要 2-3 秒。原来要求剩余 >10 秒，而中期每回合动作多，
      // 剩余时间几乎总是低于 10 秒 —— 于是 canSwapNow 恒为假、换血永不触发，
      // 刷新却照刷（richSurplus 不看这个），就是"疯狂刷新等死"。
      const sellWindowMs=(()=>{try{return this.actionDuration('sell')+1800;}catch(_){return 3200;}})();
      const canSwapNow=swapClockConfirmed&&(this.turnMemo.swaps||0)<3&&(swapLeft==null||swapLeft>sellWindowMs);
      // 刷新门禁和 4c 换血必须用同一个"这店里有没有值得买的牌"判定。
      // 只对齐时间窗不够：门禁原来只查"商店非空"，4c 却要求确有值得买的牌。
      // 于是"商店有牌但都不值得买"时，刷新被禁、换血不触发 —— 就是注释里写的
      // "满场 10 金一个动作都不做"死锁（2026-10-22 17:50 实盘复现）。
      const swapUpgrade=(ctx.shop||[]).some(e=>{if(!this.isMinionCard(e))return false;
        try{return this.purchaseAssessment(e,ctx,3,decisionValuation.purchaseValueScope).worth===true;}catch(_){return false;}});
      this.turnMemo.swapUpgrade=swapUpgrade;
      // 卖牌不花钱，gold>=1 就够（原来要 >=4，穷的时候正好不换血）。
      const mustSwapFirst=canSwapNow&&(ctx.board||[]).length>=BOARD_MAX&&ctx.gold>=1
        &&(ctx.board||[]).some(e=>this.expiredSlot(e,ctx))
        &&(ctx.shop||[]).length>0&&swapUpgrade;
      const allowed=!mustSwapFirst&&!cashout.active&&!pendingDeployment&&!!refresh&&Number.isFinite(refreshCost)&&refreshCost>=0
        &&!(buffedShopGuard?.preserve&&refreshCost>0&&!canScoutFullHand)
        &&!healthRollBlocked
        &&(ctx.hand.length<(ctx.handMax??HAND_MAX)||canScoutFullHand)&&!this.turnMemo.froze
        &&(this.turnMemo.noPlanScouts||0)<MAX_UNSUPPORTED_SCOUTS_PER_TURN
        &&this.turnMemo.refreshes<paidLimit&&(canBuyAfter||canScoutFreeze||canScoutFullHand||coreSearchEnabled||richSurplus)
        &&timeOk&&extraRollTimeOk;
      if (this.lastDecisionAudit) this.lastDecisionAudit.refreshBudget={
        cost:refreshCost,reserve,attempts:this.turnMemo.refreshes,limit:paidLimit,
        healthPaid:healthPaidRoll,healthPrice:healthPaidRoll?healthRoll.price:0,
        healthCost:healthPaidRoll?Number(healthRoll.cost.toFixed(2)):0,
        ...(buffedShopGuard?.preserve?{buffedShopGuard}:{}),
        remainingMs:scoutRemainingMs,allowed,source:'v2-no-positive-line',
        purpose:canScoutFullHand?'full-hand-scout':canBuyAfter?'current-buy'
          :canScoutFreeze?'next-turn-freeze':coreSearchEnabled?'core-search':richSurplus?'surplus-roll':null,nextGold,nextBudget,
        reason:mustSwapFirst?'满场且场上有过期随从：先换血再考虑刷新'
          :buffedShopGuard?.preserve&&refreshCost>0&&!canScoutFullHand?buffedShopGuard.reason
          :healthRollBlocked?'当前生命资源不足或付血刷新报价待确认，本轮不刷'
          :cashout.active?'保留时间兑现已观察到的正收益手牌法术':!refresh?'当前没有合法刷新':!Number.isFinite(refreshCost)?'当前刷新费用未知'
          :pendingDeployment&&refreshCost>0?pendingDeployment.reason
          :ctx.hand.length>=(ctx.handMax??HAND_MAX)&&!canScoutFullHand?'手牌已满且没有可留预算的安全换位路径'
            :this.turnMemo.froze?'本轮已冻结商店'
            :(this.turnMemo.noPlanScouts||0)>=MAX_UNSUPPORTED_SCOUTS_PER_TURN?'没有正收益路线，试探刷新次数已用完'
            :this.turnMemo.refreshes>=paidLimit?'达到本轮刷新上限'
              :!extraRollTimeOk?'追加刷新所需时间不足或计时未知'
              :!canBuyAfter&&!canScoutFreeze&&!canScoutFullHand&&!richSurplus?'刷新后买不起目标且下轮冻结购买条件不足'
                :!timeOk?'招募剩余时间不足以刷新并确认目标'
                  :canScoutFullHand?'满手但有可比较的腾位路线，可侦察一次新商店'
                    :canScoutFreeze?'可刷新寻找下轮冻结目标':richSurplus?'金币富余，滚动找牌':'仍有购买预算',
      };
      if (allowed) {
        this.turnMemo.refreshes++;
        this.turnMemo.noPlanScouts=(this.turnMemo.noPlanScouts||0)+1;
        if(coreSearchEnabled)this.turnMemo.coreSearches=(this.turnMemo.coreSearches||0)+1;
        if(canScoutFullHand)this.turnMemo.fullHandScouts=(this.turnMemo.fullHandScouts||0)+1;
        this.freezePlan=null;
        action={...refresh,reason:canScoutFullHand?'满手且有腾位候选，侦察一次可替换的新牌'
          :coreSearchEnabled?`定向寻找${stageInfo.name||'已承诺流派'}缺的环（${stageInfo.stage}，还需 ${stageInfo.missing} 环${stageInfo.stage==='hunting'?'，后期极限搜牌':''}）`
          :richSurplus?'金币富余且商店无更好目标，滚动找牌':canScoutFreeze?'刷新寻找下轮值得冻结的随从'
          :`V2无正收益方案，刷新寻找替换牌（预留${reserve}金）`};
        const refreshPrefix=require('./spare-gold-refresh').refreshPrefixPlan({action,
          gold:ctx.gold,boardSize:ctx.board.length,handSize:ctx.hand.length,handMax:ctx.handMax,
          cost:refreshCost,durationMs:this.actionDuration('refresh'),freeRefreshCount:ctx.freeRefreshCount,
          ctx,cardFor:id=>this.card(id)});
        action=refreshPrefix.firstAction;
        plan={...plan,...refreshPrefix,lines:[...(plan.lines||[]),refreshPrefix]};
        planGuardrail=canScoutFullHand?'仅侦察新商店；实际出售、打出、购买仍重新验证完整正收益路线'
          :canScoutFreeze?'当前无正收益方案，按下轮冻结目标预算和时间约束刷新'
          :'V2无正收益完整方案，按购买预算和时间约束刷新';
      }
    }
    const ownedRefreshScout=(!action||action.kind==='refresh')
      ?require('./targeted-shop-refresh').selectScout(candidates,ctx,legal,id=>this.card(id)):null;
    if ((!action||action.kind==='refresh'&&ownedRefreshScout) && !reserved?.triple && this.experiment.spareGoldSearch !== false) {
      const scout = require('./spare-gold-refresh').spareGoldRefresh({
        gold:ctx.gold,boardSize:ctx.board.length,handSize:ctx.hand.length,handMax:ctx.handMax,
        legal,entities:state.entities,currentEntity:e=>currentEntity(e?.id??e?.entityId),remainingMs:scoutRemaining(),
        followUpDurationMs:Math.min(this.actionDuration('buy'),legal.some(a=>a.kind==='freeze')?this.actionDuration('freeze'):Infinity),
        durationMs:this.actionDuration('refresh'),refreshes:this.turnMemo.refreshes,freeRefreshCount:ctx.freeRefreshCount,directedRefresh:ownedRefreshScout,
        comparison:plan,upgradeCost:techCost,ctx,cardFor:id=>this.card(id),
        retainedFruit:_reqVisibleShopFruit().retention(ctx),
        buffedShopGuard,
        frozenTarget:!!this.lastDecisionAudit?.freezeTarget || !!this.turnMemo.froze,
        pendingDeployment,
        cashout,
        // Low health or a late round is exactly when a safe, incremental line
        // loses anyway. Spend the extra roll looking for the swing card.
        pressure: (Number.isFinite(ctx.health) && ctx.health <= 15)
          || (Number.isFinite(ctx.round) && ctx.round >= 10),
      });
      // Keep the old blocker when this policy also cannot act; an allowed
      // scout must have its own complete resource prefix for the new path.
      if(!scout.action&&(scout.audit.retainedFruit||scout.audit.followUpTimeInsufficient)&&this.lastDecisionAudit)
        this.lastDecisionAudit.refreshBudget=scout.audit;
      if (scout.action) {
        const replacingRefresh=action?.kind==='refresh';
        action=scout.action;
        plan={...plan,...scout.plan,lines:[...(plan.lines||[]),scout.plan]};
        if(!replacingRefresh&&!action.randomShopGoldenExpected)this.turnMemo.refreshes++;
        this.freezePlan=null;
        planGuardrail=action.randomShopGoldenExpected?'使用手中点金之触，实见变金报价后再购买':action.targetedRefreshExpected?'使用已持有的法杖定向找牌；新商店出现后重新判断':'剩余金币侦察；不预估新牌收益，每次回执后用新商店重算';
        if(this.lastDecisionAudit)this.lastDecisionAudit.refreshBudget=scout.audit;
      }
    }
    if(pendingDeployment?.requiresTimerConfirmation&&action
      &&(action.kind==='techUp'||action.kind==='refresh'&&currentEntity(action.entityId)?.tags?.COST!==0)){
      action=null;this.turnMemo.refreshes=priorRefreshes;
      plan={...plan,firstAction:null,steps:[],score:0,estimatedDurationMs:0};
      planGuardrail='先确认已观察到的腾格成长链计时，再比较升本或付费刷新';
    }
    // A legacy fallback must obey the same closing budget as modeled rolls.
    // This is a decision deferral, never an Auto toggle or a safety-lock edit.
    if(cashout.active&&action&&!cashoutAllows(action)){
      action=null;
      plan={...plan,firstAction:null,steps:[],score:0,estimatedDurationMs:0};
      planGuardrail='保留收尾时间，重新比较可支付、可完成的正收益兑现链';
    }
    if(fullCapacity&&action?.kind==='refresh'&&currentEntity(action.entityId)?.tags?.COST>0){
      if(!capacityRollAllows(action,plan)){
        action=null;this.turnMemo.refreshes=priorRefreshes;
        plan={...plan,firstAction:null,steps:[],score:0,estimatedDurationMs:0};
        planGuardrail='满手满场的付费信息刷新已用完，等待可验证的腾格或资源变化';
      }
    }
    const currentShopChoice=observedRecruitMs!=null&&candidatePreparation&&action?.kind==='buy'
      &&boundedPayoffCasts.has(action.entityId)&&shopCast(plan,action.entityId);
    if(action&&(currentShopChoice||foundation.candidatePortfolio==='on')){
      const portfolio=require('./candidate-portfolio'),snapshot={...ctx,cards:this.cards,legal,
        remainingMs:observedRecruitMs,recruitTimeAssumed:snap.recruitTimeAssumed,commitmentAvailable:foundation.planContinuity==='on'};
      if(currentShopChoice){
        snapshot.remainingMs=Math.max(0,observedRecruitMs-(foundationClock('brain.closing-shop-choice')-candidatePreparation.startedAt));
        if((plan.estimatedDurationMs??plan.durationMs)+600>snapshot.remainingMs){
          const shorter=(plan.lines||[]).filter(line=>{
            const first=line.steps?.[0];
            return line.score>0&&first&&cashoutAllows(first)
              &&(shopCast(line,action.entityId)||first.kind==='play'&&ctx.hand.some(e=>e.id===first.entityId&&e.cardId===first.cardId))
              &&portfolio.validateClosedPrefix(line,snapshot).eligible;
          }).sort((a,b)=>b.score-a.score||a.durationMs-b.durationMs)[0];
          action=shorter?.steps[0]??null;
          if(shorter)plan={...plan,...shorter,estimatedDurationMs:shorter.durationMs};
          planGuardrail='扣除规划用时后，原买入并施放方案已来不及完成';
        }
      }
      if(action&&foundation.candidatePortfolio==='on'){
        const checked=portfolio.validateFoundationAction(action,plan.lines,snapshot);
        if(!checked.ok){if(this.lastDecisionAudit)this.lastDecisionAudit.foundationBlocked=checked.reasons;action=null;planGuardrail='新策略未找到通过完整前缀验证的对应路线';}
      }
    }
    if(ctx.requiredBoardSize!=null){
      const debtSnapshot={...ctx,cards:this.cards,legal,remainingMs:snap.recruitRemainingMs,
        stateRevision:state.parser.options.seq,recruitTimeAssumed:snap.recruitTimeAssumed,
        entities:state.entities,commitmentAvailable:foundation.planContinuity==='on'};
      const eligible=[plan,...(plan.lines||[])].filter(line=>line?.completion?.closed
        &&!line.completion.obligations?.length&&line.requiredBoardSize===ctx.requiredBoardSize
        &&line.resourceOutcome?.boardSize>=ctx.requiredBoardSize&&line.steps?.length
        &&require('./turn-plan-contract').validatePlan({plan:{...line,firstAction:line.steps[0],
          stateRevision:state.parser.options.seq},snapshot:debtSnapshot,legal,
          remainingMs:snap.recruitRemainingMs}).ok
        &&(line.steps[0].kind!=='sell'||assessSale(line,line.steps[0],{capacityPairException:
          capacityPairIds.has(line.steps[0].entityId)&&capacityPairCheck(line)}).safe))
        .sort((a,b)=>b.score-a.score);
      const selected=eligible[0];
      if(selected){plan={...selected,stateRevision:state.parser.options.seq,lines:eligible};action=selected.steps[0];}
      else{
        const prefix=debtResourcePrefixes.filter(p=>_reqResourceClosure().validateResourcePrefix(p,debtSnapshot))
          .sort((a,b)=>b.score-a.score||a.durationMs-b.durationMs)[0];
        if(prefix){plan={...prefix,lines:[],remainingMs:snap.recruitRemainingMs};action=prefix.steps[0];
          planGuardrail='先兑现独立已知资源，原补场义务继续保留';}
        else action=null;
      }
      if(this.lastDecisionAudit)this.lastDecisionAudit.executionObligation={...executionObligation,
        status:selected?'closed-refill-selected':action?'known-resource-prefix':'refill-unresolved'};
    }
    action=bindLiveSpendAction(action);
    if(horizonComparison){
      const key=_reqCandidateFunnel().actionKey;
      // Final guardrails may have replaced the proposed action. Persist only
      // the actually selected complete line, never an earlier ranking winner.
      const selected=action?horizonComparison.ranked.find(l=>l.steps===plan.steps
        &&key(l.steps[0])===key(action)):null;
      const coreByRoute=Object.fromEntries(this.compositions.map(route=>[route.id,ctx.board.filter(e=>
        (route.ownedCore||[]).some(g=>(g.cardId===e.cardId)||(g.cardIds||[]).includes(e.cardId))).map(e=>e.id)]));
      const update=require('./horizon-planner').reconcileHorizon(this.horizonIntent,
        {...engineSnapshot,coreByRoute},{...horizonComparison,selected});
      this.horizonIntent=update.intent;
      if(this.lastDecisionAudit)this.lastDecisionAudit.horizonPlanning={...update,
        alternatives:horizonComparison.ranked.map(l=>({steps:l.steps,horizon:l.horizon})),rejected:horizonComparison.rejected};
    }
    // Rejected proposals did not select any refresh. Keep their speculative
    // budget counters from exhausting later observations of the same turn.
    if(action?.kind!=='refresh')for(const key of ['refreshes','noPlanScouts','coreSearches','fullHandScouts']){
      if(memoBefore.turn===snap.turn&&Object.hasOwn(memoBefore,key))this.turnMemo[key]=memoBefore[key];
      else if(key==='refreshes')this.turnMemo[key]=0;
      else delete this.turnMemo[key];
    }
    if (action?.rollBet && !same) this.turnMemo.refreshes++; // V1 already counted its own refresh
    if(fullCapacity&&action?.kind==='refresh'&&currentEntity(action.entityId)?.tags?.COST>0)
      this.turnMemo.refreshes=priorRefreshes+1;
    if (action?.kind==='activate') {
      this.activationStates.add(this.activationFingerprint(action,ctx));
      const key=`${snap.turn}:${action.entityId}`;
      this.activationAttempts.set(key,(this.activationAttempts.get(key)||0)+1);
    }
    if(!action&&!planGuardrail&&!plan.timedOut){
      planGuardrail=(plan.lines||[]).some(l=>l.steps?.[0]?.kind==='sell'&&l.completion?.closed!==false)
        ?'已完成满场换位比较，全部替换方案均为负收益，保留当前阵容停手'
        :ctx.gold===0?'当前0铸币且无正收益可执行手牌或技能操作，正常停手'
        :'当前局面无正收益且可完成的后续操作，正常停手';
    }
    if (this.lastDecisionAudit) {
      this.lastDecisionAudit.pendingDeployment=pendingDeployment;
      if(pendingDeployment&&!this.lastDecisionAudit.refreshBudget)this.lastDecisionAudit.refreshBudget={
        allowed:false,reserve:Math.max(0,pendingDeployment.requiredGold||0),
        reason:pendingDeployment.reason,basis:'current-owned-held-deployment-reservation',
        timerKnown:Number.isFinite(snap.recruitRemainingMs)};
      this.lastDecisionAudit.turnPlan={...plan,...aggregateSearchState(plan),firstAction:action,score:Number(plan.score.toFixed(3)),remainingMs:plan.remainingMs,
        lines:[...(plan.lines||[]).map(line=>({...line,strategic:{branch:'stay',sameShopScore:line.score,
          evidence:'observed-shop-bounded-plan'}})),
          ...(upgradeChoice.eligible&&techAction&&Number.isFinite(upgradeChoice.scores.upgrade)
            ?[{steps:[techAction],score:upgradeChoice.scores.upgrade,durationMs:this.actionDuration('techUp'),
              strategic:{branch:'upgrade',sameShopAfterUpgrade:this.lastDecisionAudit.tempoTradeoff?.upgrade?.sameTurnPlanScore??null,
                futureTierOption:upgradeChoice.scores.futureTierOption,
                healthRisk:upgradeChoice.scores.healthRisk,earlyCost:upgradeChoice.scores.earlyCost,
                evidence:'tier-option-prior-not-observed-next-shop'},
              resourceOutcome:{gold:upgradeGoldAfter,boardSize:ctx.board.length,handSize:ctx.hand.length,
                boardSlots:BOARD_MAX-ctx.board.length,handSlots:(ctx.handMax??HAND_MAX)-ctx.hand.length}}]:[])],
        guardrail:planGuardrail,saleGuard};
      this.lastDecisionAudit.legalCounts.activate=legal.filter(a=>a.kind==='activate').length;
      this.lastDecisionAudit.predictionUsed=foundation.valueLedger==='on'?!!reliableCombat?.odds:previousCombat?.odds?.quality?.usable===true;
    }
    if(this.experiment.engineLifecycle&&action){
      const chosen=(plan.lines||[]).find(line=>line.steps?.[0]?.kind===action.kind
        &&line.steps[0].entityId===action.entityId&&line.steps[0].target===action.target);
      const opportunity=candidates.find(c=>c.engineDeployment&&!c.engineDeployment.counter&&chosen?.engineRouteIds?.includes(c.engineDeployment.routeId)
        &&chosen.steps.some(s=>s.kind==='buy'&&s.entityId===c.engineDeployment.entityId))?.engineDeployment;
      if(!this.engineIntent&&opportunity&&!engineUpdate?.reasons?.some(r=>['identity-changed','expired-without-progress','core-lost'].includes(r))){
        engineUpdate=require('./engine-lifecycle').advanceEngineIntent(null,engineSnapshot,this.compositions,{opportunity});
        this.engineIntent=engineUpdate.intent;
      }
      if(this.lastDecisionAudit)this.lastDecisionAudit.engineLifecycle={...engineUpdate,
        candidateOpportunities:candidates.filter(c=>c.engineDeployment).map(c=>c.engineDeployment),
        selectedRouteIds:chosen?.engineRouteIds||[],evidence:'planned-until-observed'};
    }
    const growthTrackingPlan=growthLoopResult?.trackingPlan??growthLoopResult?.preferredPlan;
    if (growthTrackingPlan && action) {
      this.growthLoopIntent = markGrowthLoopAction(this.growthLoopIntent,action,
        growthTrackingPlan,ctx.board,snap.round,ctx.shop);
      if (this.lastDecisionAudit?.growthLoop) this.lastDecisionAudit.growthLoop.executedFirstAction =
        !!this.growthLoopIntent?.pendingAction;
    }
    if(this.experiment.sevenPillars&&this.experiment.decisionFunnel!==false&&this.lastDecisionAudit)
      this.lastDecisionAudit.candidateFunnel=_reqCandidateFunnel().candidateFunnel({legal,candidates,cashout,plan,selected:action,admissions:this.sevenAdmissions||[],prechecks:firstSaleFloorPrechecks,generationDiagnostics:candidateGenerationDiagnostics});
    _reqHealthCost().recordRefreshAudit(this.lastDecisionAudit,ctx.refreshHealthChecks,ctx.observedRefreshLegalCount,{idle:!action});
    _reqHealthPurchase().recordAudit(this.lastDecisionAudit,ctx.purchaseResourceChecks,ctx.observedPurchaseLegalCount,{idle:!action});
    attachTrainingAudit();
    const resourceBound=_reqHealthPurchase().bindAction(action,{ctx,brain:this,state});
    if (!resourceBound) return null;
    const finalized = resourceBound.kind==='buy' && plan?.steps?.length>=2
      && typeof resourceBound.reason==='string' && resourceBound.reason.startsWith('购买：法术收益不足以抵消费用')
      ? { ...resourceBound, reason: '购买：组合方案先购入法术以接续本回合后续动作' }
      : resourceBound;
    return {...finalized,basedOnRevision:state.parser.options.seq};
  }

  // Re-rank the planner's complete lines by simulated combat against the
  // lobby's last seen boards. The heuristic keeps growth/economy/composition
  // terms; the simulator replaces its guess at present fighting strength.
  rerankByCombat(plan, ctx, state, snap, createScorer = makeCombatScorer) {
    return boardMoveAdvisor.rerankByCombat(this, plan, ctx, state, snap, createScorer);
  }

  legacyRecruitAction(snap, state, legal, positioning = null, previousCombat = null, existingContext = null, decisionValuation = null, currentLookup = null, forecastBudget = null) {
    return legacyRecruitPlanner.legacyRecruitAction(this, snap, state, legal, positioning, previousCombat, existingContext, decisionValuation, currentLookup, forecastBudget);
  }

  _legacyRecruitAction(snap, state, legal, positioning = null, previousCombat = null, existingContext = null, decisionValuation = null, currentLookup = null, forecastBudget = null) {
    return legacyRecruitPlanner._legacyRecruitAction(this, snap, state, legal, positioning, previousCombat, existingContext, decisionValuation, currentLookup, forecastBudget);
  }

  upgradeCostOf(techEntity) {
    return techEntity ? num(techEntity.tags.COST) : null;
  }

  // Use the current buyer's actual cost first; unknown cost cannot buy or roll.
  buyCost(state, buy) {
    return computeShopBuyCost(state, buy, { cardFor: id => this.card(id) });
  }

  nextMove(positioning, ctx, moves, memo, opts) {
    return boardMoveAdvisor.nextMove(this, positioning, ctx, moves, memo, opts);
  }

  explainNoAction(snap, state, legalActionsNow, rawActions = legalActionsNow) {
    return boardMoveAdvisor.explainNoAction(this, snap, state, legalActionsNow, rawActions);
  }

}

module.exports = { Brain, targetTier, LEVEL_CURVE };
