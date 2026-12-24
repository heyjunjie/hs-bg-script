'use strict';

// Hero choice from strong-player statistics. Expected placement per hero:
// current-patch average, shrunk toward the 7-day average (itself shrunk toward
// the lobby mean) so a thin early-patch sample cannot dominate, plus a penalty
// when the hero power needs a target the assistant has no policy for (an
// unusable power is a lost resource every turn).

const MEAN = 4.5;
const PATCH_PRIOR_GAMES = 150; // weight of the 7-day estimate
const WEEK_PRIOR_GAMES = 60;   // weight of the lobby mean
// The public placement statistic assumes the hero power is used. In the live
// lobby Jeffreys beat a usable hero by just 0.02 after the old 0.35 penalty,
// despite this assistant having no way to spend his targeted power.
const UNSUPPORTED_TARGET_PENALTY = 0.75;
const UNKNOWN_POWER_PENALTY = 0.1;
const { heroPowerStrategy } = require('../data/hero-power-strategy');
const { heroPatchKnowledge } = require('../data/hero-patch-knowledge');
// New heroes can appear before the upstream hero-power mapping refreshes.
// The installed card snapshot and live options identify this discard-targeted
// power, which the assistant currently cannot execute.
const LOCAL_POWER_IDS = Object.freeze({ BG36_HERO_000: 'BG36_HERO_000p',
  BG36_HERO_002: 'BG36_HERO_002p' });

const baseHero = id => require('../data/hero-parent').baseHeroId(id);
const shrink = (avg, n, prior, k) => (Number.isFinite(avg) && n > 0 ? (n * avg + k * prior) / (n + k) : prior);

// Recruit candidate builders include both static profiles and shared,
// dynamically bound hero contracts. Looking only in EFFECT_PROFILES wrongly
// treated the latter as unusable during the opening hero comparison. A rule
// profile alone is not enough: it must also have a production candidate path.
function productionPowerPolicy(powerId,cards) {
  const effects=require('../data/effects'),profile=effects.effectProfile(powerId,cards);
  if(!profile||profile.executionReady===false)return false;
  if(effects.EFFECT_PROFILES[powerId])return true;
  if(require('./hero-current-stats').IDS.has(powerId))return true;
  if(powerId===require('./hero-random-exchange').POWER)return true;
  if(powerId==='BG21_HERO_020p'||powerId===require('./aberration-payout').HERO)return true;
  return !!require('./hero-choice-opener').specFor(powerId,cards);
}

function indexStats(stats) {
  const m = new Map();
  for (const h of stats?.heroStats || []) m.set(h.heroCardId, h);
  return m;
}

function powerUsability(heroId, { heroPowers, cards, hasPolicy = () => false } = {}) {
  heroId = baseHero(heroId);
  const entry = heroPowers?.[heroId];
  const powerId = entry?.powerId || LOCAL_POWER_IDS[heroId] || heroPowerStrategy(heroId, null, cards).powerId;
  if (!powerId) return { penalty: UNKNOWN_POWER_PENALTY, note: '技能未知' };
  const strategy = heroPowerStrategy(heroId, powerId, cards);
  // A registered alternate must qualify through its own exact model and policy.
  // Check before variant uncertainty; never reuse the base power's policy.
  if (hasPolicy(powerId) && strategy.executable) return { penalty: 0, powerId,
    note: '主动技能已有目标和效果模型' };
  if (strategy.variant || strategy.mode === 'unknown') return { penalty: UNKNOWN_POWER_PENALTY, powerId, note: '技能变体或模式未确认，不能沿用基础技能收益' };
  if (strategy.mode === 'triggered') return { penalty: 0, powerId,
    note: '自动触发技能：实局属性与费用计入局面，未来收益按已知效果比较' };
  if (strategy.mode === 'choice') return { penalty: UNKNOWN_POWER_PENALTY, powerId,
    note: '选择类技能：须按实际出现的选项决定' };
  return { penalty: UNSUPPORTED_TARGET_PENALTY, powerId,
    note: '主动技能尚缺可靠效果或目标模型' };
}

/**
 * @param choices [{cardId}] (index = position in choices)
 * @returns ranked [{index, cardId, expected, reasons}] best (lowest) first
 */
function rankHeroes(choices, { heroesTop, heroesTopWeek, heroPowers, cards, hasPolicy = () => false, seed = '', patchContext,boxReferenceContext=null } = {}) {
  const patch = indexStats(heroesTop), week = indexStats(heroesTopWeek);
  const ranked = choices.map((choice, index) => {
    const id = baseHero(choice.cardId);
    const p = patch.get(id), w = week.get(id);
    const weekEst = shrink(w?.averagePosition, w?.dataPoints || 0, MEAN, WEEK_PRIOR_GAMES);
    const statEst = shrink(p?.averagePosition, p?.dataPoints || 0, weekEst, PATCH_PRIOR_GAMES);
    const power = powerUsability(id, { heroPowers, cards, hasPolicy });
    const boxPrior=boxReferenceContext?require('./local-box-knowledge').statisticPrior('hero',id,boxReferenceContext):null;
    const expected = statEst + power.penalty+(boxPrior?.adjustment||0);
    const heroName = choice.name || cards?.getCard?.(id, false)?.name;
    const patchKnowledge = patchContext && heroName ? heroPatchKnowledge(heroName, patchContext) : null;
    const reasons = [`高分段预期名次 ${statEst.toFixed(2)}（本补丁${p?.dataPoints || 0}局，七天${w?.dataPoints || 0}局）`, power.note];
    if(boxPrior?.status==='historical-prior')reasons.push(`离线历史参考 ${boxPrior.band}/${boxPrior.window}，${boxPrior.sampleSize}样本，小幅修正${boxPrior.adjustment.toFixed(2)}（补丁未核实）`);
    if (power.penalty) reasons.push(`技能惩罚 +${power.penalty}`);
    return { index, cardId: choice.cardId, expected, statEstimate: statEst, powerPenalty: power.penalty,...(boxPrior?{boxPrior}:{}),
      powerId: power.powerId || null, ...(patchKnowledge ? { patchKnowledge } : {}), samples: { patch: p?.dataPoints || 0, week: w?.dataPoints || 0 }, reasons };
  });
  const tie = id => { let n = 2166136261; for (const c of `${seed}|${id}`) n = Math.imul(n ^ c.charCodeAt(0), 16777619); return n >>> 0; };
  return ranked.sort((a, b) => a.expected - b.expected || tie(a.cardId) - tie(b.cardId));
}

function pickHeroV5(brain, choices, seed = '', context = {}) {
  const baseRanked = rankHeroes(choices, brain.stats, seed, { ...context, cards: brain.cards });
  if (!Array.isArray(baseRanked) || !baseRanked.length) return baseRanked;
  const { Op } = require('../data/card-taxonomy-schema');
  const taxonomy = require('./card-taxonomy');
  const clientBuild = context?.patchEvidence?.clientBuild ?? brain.evidenceContext?.patchEvidence?.clientBuild;
  return baseRanked.map(item => {
    const hpId = require('../data/hero-parent').heroPowerOf(item.cardId, clientBuild)
      || item.powerId || brain.stats?.heroPowerOf?.(item.cardId) || null;
    const clauses = hpId ? taxonomy.resolveLiveClauses(hpId, null, context, clientBuild) : [];
    let taxBonus = 0;
    for (const c of clauses) {
      if (c.op === Op.ECONOMY || c.op === Op.ACQUIRE_CARD) taxBonus += 0.08;
      if (c.op === Op.AURA_SCALING || c.op === Op.TRIGGER_MULTIPLIER) taxBonus += 0.07;
    }
    return {
      ...item,
      v5Score: (Number.isFinite(item.conservativePlacement) ? (5.0 - item.conservativePlacement) : 0.5) + taxBonus,
    };
  }).sort((a, b) => b.v5Score - a.v5Score);
}

module.exports = { rankHeroes, pickHeroV5, powerUsability, productionPowerPolicy };
