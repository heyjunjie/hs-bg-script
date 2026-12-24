'use strict';

/**
 * Core v5 — Layer 5: Target Selector, Board Positioning & Choice/Hero Ranking
 *
 * Driven by the compiled card taxonomy, `route-tactics-compiled.json`, and
 * live entity attributes — zero hardcoded card IDs.
 */

const taxonomy = require('../brain/card-taxonomy');
const routeTactics = require('../brain/route-tactics');
const { routeOrderScore, bestAdjacentInsertion } = require('../brain/board-order');
const catalogData = require('../data/card-catalog.json');
const { seasonCardData } = require('../data/season-card-data');
const { minionChoiceSupported } = require('../data/choice-capability');
const { pickHeroV5 } = require('../brain/hero-pick');
const { enrichEntity } = require('./state-model');
const { priorsOf } = require('../data/empirical-priors');
const { marginalSynergyDelta } = require('./synergy-graph');
const { counterTechBonus, empiricalPriorAdjustment } = require('./tactical-advisor');
const { isTrinketAnchoredMinion, isProtectedTribalCore } = require('./turn-arbitrage');
const { evaluateRouteLifecycle } = require('./route-engine');
const {
  isProtectedDarkGiftUnit, darkGiftBuffTargetBonus, darkGiftDiscoverChoiceBonus, darkGiftPlayPosition,
} = require('./dark-gift-strategy');
const {
  combatBodyScore,
  taxonomyClauseUtility,
  routeCardAlignment,
  scoreMinionDeploymentValue,
} = require('./unit-scorer');
const { estimateCardEffects } = require('../brain/card-effect-value');
const bloodGems = require('../data/blood-gem-family');
const effectiveRaces = require('../data/current-effective-races');
const { fields: bonusKeywordFields } = require('../data/current-bonus-keywords');

const CATALOG_RECORDS = catalogData?.records || Object.create(null);

// 群体补盾亡语（死亡时让友军重新获得圣盾）：不应被单架嘲讽抢先白送，也不宜过早出场。
const isTeamShieldRefresher = u => Boolean(u?.isMinion && u.keywords?.deathrattle
  && /亡语.*友方.*获得.*圣盾|亡语.*使.*友方.*圣盾/.test(u.text || ''));

function hasAdjacentDragonRetainer(unit, board = []) {
  const idx = board.indexOf(unit);
  if (idx < 0 || !unit?.tribes?.includes('DRAGON')) return false;
  return priorsOf(board[idx - 1]?.cardId)?.adjacentDragonRetainer
    || priorsOf(board[idx + 1]?.cardId)?.adjacentDragonRetainer;
}

function rankTargets(sourceEntity, legalTargets, stateV5, actionKind = 'play') {
  if (legalTargets.length < 2) return legalTargets;

  const routeLifecycle = stateV5.routeLifecycle || null;
  const tactic = routeLifecycle?.active?.route?.tactic || null;
  const tp = tactic?.targetPolicy || {};
  const boardMap = new Map(stateV5.board.map(u => [u.id, u]));
  const handMap = new Map(stateV5.hand.map(h => [h.id, h]));
  const shopMap = new Map(stateV5.shop.map(s => [s.id, s]));

  const consumesForPot = actionKind === 'heroPower' && sourceEntity?.cardId === require('../brain/cookie-pot').ID;
  const srcText = String(sourceEntity?.text || '');
  const srcPriors = priorsOf(sourceEntity?.cardId);
  const grantsTaunt = /嘲讽/.test(srcText) && !/移除.*嘲讽|失去.*嘲讽/.test(srcText);
  const shieldedCount = stateV5.board.filter(u => u.keywords?.divineShield).length;
  const isDiscardEffect = /弃掉|弃置|丢弃/.test(srcText);
  const isStatSetEffect = Boolean(srcPriors?.activateStatSet || /属性值变为\s*\d+\/\d+/.test(srcText));
  const isMakeGoldenEffect = Boolean(srcPriors?.makeGoldenTargeter);
  const isBattlecryTriggerEffect = Boolean(srcPriors?.activateBattlecryTrigger || /触发一个友方随从的战吼/.test(srcText));
  const isUndeadRebornDestroy = Boolean(srcPriors?.activateUndeadRebornDestroy);
  const isSpellcraftCast = Boolean(srcPriors?.isSpellcraftSpell || (sourceEntity?.isSpell && /直到下个?回合/.test(srcText)));
  const isDestroyOrSacrifice = consumesForPot || !isUndeadRebornDestroy && /消灭|吞食.*友方|牺牲|移除.*友方/.test(srcText)
    && !/酒馆/.test(srcText);
  const grantsReborn = !isUndeadRebornDestroy && /复生/.test(srcText) && !isDestroyOrSacrifice;
  const isMagneticMinion = Boolean(sourceEntity?.isMinion && sourceEntity?.keywords?.magnetic && actionKind === 'play');
  const keywordRule = actionKind === 'heroPower' && require('../brain/hero-current-stats').KEYWORDS[sourceEntity?.cardId];
  const combatKeyword = keywordRule?.duration === 'until-next-turn' ? keywordRule.keyword : null;
  const receivesCombatKeyword = id => {
    const unit = boardMap.get(id);
    return Boolean(unit && !unit.raw.tags[combatKeyword] && !unit.raw.tags.DORMANT);
  };

  const scores = new Map();

  for (const tid of legalTargets) {
    const bUnit = boardMap.get(tid);
    const hUnit = handMap.get(tid);
    const sUnit = shopMap.get(tid);

    if (hUnit) {
      let val = 0;
      if (isDiscardEffect) {
        // Lower retention value = better discard fodder; cards with explicit discard-payoff (e.g. +max gold) jump to top!
        const priorsH = priorsOf(hUnit.cardId);
        if (priorsH?.discardPayoff) {
          val = 55 + (priorsH.discardGoldCap || 1) * 5;
        } else {
          const ret = routeTactics.discardRetentionAdjustment(hUnit.raw, stateV5.ctx, tactic, id => stateV5.brain?.card?.(id));
          if (ret.protected || routeLifecycle?.isTrueCore?.(hUnit.cardId)) {
            val = -50;
          } else {
            const depVal = hUnit.isMinion ? scoreMinionDeploymentValue(hUnit, stateV5, routeLifecycle).total : 0.4;
            val = 10 - depVal - ret.delta;
          }
        }
      } else {
        // Hand buff: prefer hand_grow / hand_combat_summon carriers or largest scaling minion
        const handModel = priorsOf(hUnit.cardId)?.dynamicModel;
        val = (hUnit.isMinion ? combatBodyScore(hUnit, stateV5) : 0)
          + ((handModel === 'hand_grow' || handModel === 'hand_combat_summon') ? 5.0 : 0)
          + (tactic && routeTactics.matchesCardId(hUnit.raw, tp.preferredCarriers) ? 3.5 : 0);
      }
      scores.set(tid, val);
      continue;
    }

    if (sUnit) {
      // Shop target (consume, steal, copy, freeze): prefer cores/triples or largest stats
      let val = sUnit.statSum * 0.15 + sUnit.tier * 0.4;
      if (sUnit.completesTriple) val += 8.0;
      if (routeLifecycle?.isTrueCore?.(sUnit.cardId)) val += 6.5;
      else if (routeLifecycle?.isSupportCard?.(sUnit.cardId)) val += 2.5;
      scores.set(tid, consumesForPot ? -val : val);
      continue;
    }

    if (bUnit) {
      let val = 0;
      const unitPriors = priorsOf(bUnit.cardId);
      if (isStatSetEffect) {
        const targetSum = srcPriors?.statSetTargetSum || 100;
        if (bUnit.statSum >= targetSum - 10) {
          val = -80; // 绝不把大身材大哥缩小成设定身材
        } else {
          const kwBoost = (bUnit.keywords.divineShield || bUnit.keywords.cleave || bUnit.keywords.reborn || bUnit.keywords.windfury) ? 8 : 0;
          const coreBoost = routeLifecycle?.isTrueCore?.(bUnit.cardId) || bUnit.roles?.includes('ENGINE') ? 4 : 0;
          val = (targetSum - bUnit.statSum) * 0.25 + kwBoost + coreBoost;
        }
      } else if (isMakeGoldenEffect) {
        if (bUnit.isGolden || (srcPriors?.makeGoldenMaxTier && (bUnit.tier || 1) > srcPriors.makeGoldenMaxTier)) {
          val = -100;
        } else {
          const engineBoost = (bUnit.roles?.includes('ENGINE') || bUnit.roles?.includes('MULTIPLIER') || unitPriors?.amplifies?.length) ? 14 : 0;
          const coreBoost = routeLifecycle?.isTrueCore?.(bUnit.cardId) ? 12 : 0;
          const hostBoost = (unitPriors?.damageRewinder || unitPriors?.spellTriggerHost || unitPriors?.spellStatScaler) ? 8 : 0;
          val = engineBoost + coreBoost + hostBoost + bUnit.tier * 2.2 + combatBodyScore(bUnit, stateV5) * 0.2;
        }
      } else if (isBattlecryTriggerEffect) {
        if (!bUnit.keywords.battlecry) {
          val = -50;
        } else {
          const eff = estimateCardEffects(bUnit, stateV5, { onBoard: false });
          val = (eff.economy + eff.growth + eff.tempo + eff.synergy) * 10 + bUnit.tier * 1.5;
        }
      } else if (isUndeadRebornDestroy) {
        if (bUnit.roles?.includes('MULTIPLIER')) val = -40;
        else val = (!bUnit.keywords.reborn ? 12 : 2) + (bUnit.keywords.deathrattle ? 4 : 0) - bUnit.statSum * 0.05;
      } else if (grantsTaunt && isTeamShieldRefresher(bUnit) && shieldedCount >= 2) {
        val = -35;
      } else if (isMagneticMinion) {
        if (unitPriors?.activateMagnetizeDoubler) val += 6.5;
        if (tactic && routeTactics.matchesCardId(bUnit.raw, tp.magneticHosts)) val += 4.5;
        if (tp.magneticSpread && !bUnit.raw?.enchantments?.length) val += 1.5;
        if (bUnit.keywords.divineShield || bUnit.keywords.cleave) val += 1.8;
        val += combatBodyScore(bUnit, stateV5) * 0.35 + darkGiftBuffTargetBonus(bUnit, true);
      } else if (isDestroyOrSacrifice) {
        if (
          (tactic && routeTactics.matchesCardId(bUnit.raw, tp.neverSacrifice))
          || (tactic && routeTactics.isProtectedCore(bUnit.raw, tactic))
          || routeLifecycle?.isTrueCore?.(bUnit.cardId)
          || stateV5.synergyGraph?.isEmergentCore(bUnit)
          || isProtectedDarkGiftUnit(bUnit, stateV5)
        ) {
          val = -45;
        } else {
          if (tactic && routeTactics.matchesCardId(bUnit.raw, tp.sacrificeFodder)) val += 6.0;
          if (!consumesForPot && bUnit.keywords.deathrattle) val += 3.2;
          if (!consumesForPot && bUnit.keywords.reborn) val += 2.5;
          val -= combatBodyScore(bUnit, stateV5) * 0.4;
        }
      } else if (grantsReborn) {
        if (bUnit.keywords.reborn) val = -20;
        else {
          if (tactic && routeTactics.matchesCardId(bUnit.raw, tp.rebornTargets)) val += 5.0;
          if (bUnit.keywords.venomous || bUnit.keywords.poisonous || bUnit.keywords.deathrattle) val += 3.0;
          val += bUnit.tier * 0.4;
        }
      } else {
        // Friendly buff / Spellcraft / Gem target
        if (unitPriors?.spellTriggerHost) val += bUnit.isGolden ? 10.0 : 7.5;
        if (isSpellcraftCast && (unitPriors?.spellcraftPermHost || unitPriors?.spellcraftCopyHost)) val += 6.0;
        if (unitPriors?.combatBuffRetainer || hasAdjacentDragonRetainer(bUnit, stateV5.board)) val += 2.8;
        if (tactic && routeTactics.matchesCardId(bUnit.raw, tp.spellTriggerTargets)) val += 5.5;
        if (Array.isArray(tp.spellTargetTribes) && tp.spellTargetTribes.some(tr => bUnit.tribes.includes(tr))) val += 2.2;
        if (tactic && routeTactics.matchesCardId(bUnit.raw, tp.preferredCarriers)) val += 3.5;
        if (bUnit.keywords.cleave || bUnit.keywords.divineShield || bUnit.keywords.windfury) val += 1.6;
        const activePrimary = routeLifecycle?.active?.route?.primaryTribe;
        if (activePrimary && bUnit.tribes?.includes(activePrimary) && (bUnit.tier || 1) >= 3) val += 1.4;
        if (routeLifecycle?.isTrueCore?.(bUnit.cardId)) val += 1.2;
        if ((bUnit.tier || 1) >= 4 && (bUnit.roles?.includes('ENGINE') || bUnit.roles?.includes('MULTIPLIER'))) val += 1.6;
        if (stateV5.round >= 6 && (bUnit.tier || 1) <= 2 && !bUnit.keywords.divineShield && !bUnit.keywords.cleave
          && !routeLifecycle?.isTrueCore?.(bUnit.cardId)
          && !bUnit.roles?.includes('ENGINE') && !bUnit.roles?.includes('MULTIPLIER')
          && !unitPriors?.spellTriggerHost && !unitPriors?.combatBuffRetainer
          && !isProtectedDarkGiftUnit(bUnit, stateV5) && !isTrinketAnchoredMinion(bUnit, stateV5)) {
          if ((bUnit.statSum || 0) < stateV5.round * 5.0) val -= 3.5;
          else if (legalTargets.some(otherId => {
            const other = boardMap.get(otherId);
            return other && other !== bUnit && ((other.tier || 1) >= 3 || routeLifecycle?.isTrueCore?.(other.cardId));
          })) val -= 2.6;
        }
        val += combatBodyScore(bUnit, stateV5) * 0.35 + darkGiftBuffTargetBonus(bUnit, false);
      }
      scores.set(tid, val);
    }
  }

  const invocationTargets = actionKind === 'play' && sourceEntity?.isSpell && stateV5.foundationBuild === 260747
    ? new Set(require('../brain/guide-strategy').preferredInvocationTargets(stateV5.ctx, sourceEntity.raw, legalTargets,
      id => stateV5.brain?.card(id))) : null;
  const ranked = [...legalTargets].sort((left, right) =>
    (consumesForPot ? Number(shopMap.has(right)) - Number(shopMap.has(left)) : 0)
    || (invocationTargets?.size ? Number(invocationTargets.has(right)) - Number(invocationTargets.has(left)) : 0)
    || (combatKeyword ? Number(receivesCombatKeyword(right)) - Number(receivesCombatKeyword(left)) : 0)
    || Number(scores.has(right)) - Number(scores.has(left)) || (scores.get(right) ?? 0) - (scores.get(left) ?? 0));
  const gem = actionKind === 'play' && bloodGems.spec(sourceEntity?.cardId);
  if (!gem?.keyword) return ranked;

  // Keep one recipient that can gain the gem's keyword in the comparison,
  // alongside the best existing stat carrier. The spell forecast values both.
  const field = Object.keys(bonusKeywordFields).find(key => bonusKeywordFields[key] === gem.keyword);
  const freshRecipient = ranked.find(id => {
    const unit = boardMap.get(id);
    if (!unit || unit.keywords[field] || unit.raw.tags.DORMANT) return false;
    const races = effectiveRaces.read(unit.raw, stateV5.ctx, cid => stateV5.brain.card(cid))?.races;
    return races?.includes('QUILBOAR') || races?.includes('ALL');
  });
  return freshRecipient == null ? ranked : [freshRecipient, ...ranked.filter(id => id !== freshRecipient)];
}

function choosePlayPosition(minionEntity, stateV5, routeLifecycle) {
  const preferred=preferredPlayPosition(minionEntity,stateV5,routeLifecycle);
  const board=(stateV5.board ?? []).map(unit=>unit.raw ?? unit);
  return bestAdjacentInsertion(minionEntity.raw ?? minionEntity,board,preferred,stateV5.ctx,stateV5.brain?.cards);
}

function preferredPlayPosition(minionEntity, stateV5, routeLifecycle) {
  const board = stateV5.board || [];
  const n = board.length;
  if (n === 0) return 0;

  const dgPos = darkGiftPlayPosition(minionEntity, board);
  if (Number.isInteger(dgPos) && dgPos >= 0 && dgPos <= n) return dgPos;

  const tactic = routeLifecycle?.active?.route?.tactic || null;
  const pc = tactic?.positioningConstraints || {};

  if (tactic && routeTactics.matchesCardId(minionEntity.raw, pc.leftmost)) return 0;
  if (minionEntity.keywords.cleave) return 0;
  const shieldFront = board.filter(u => u.keywords?.divineShield).length;
  if (isTeamShieldRefresher(minionEntity) && !minionEntity.keywords.taunt && shieldFront >= 2) {
    return Math.min(n, Math.min(3, shieldFront));
  }
  if (tactic && routeTactics.matchesCardId(minionEntity.raw, pc.leftmostDeathrattle)) {
    return Math.min(1, n);
  }
  let preferred = Math.max(0, n - 1);
  if (
    (tactic && routeTactics.matchesCardId(minionEntity.raw, pc.backlineEngines))
    || (tactic && routeTactics.matchesCardId(minionEntity.raw, pc.rightmost))
    || minionEntity.roles?.includes('ENGINE')
    || minionEntity.roles?.includes('MULTIPLIER')
  ) {
    preferred = n;
  } else if (minionEntity.keywords.deathrattle && !minionEntity.keywords.taunt) {
    preferred = Math.min(1, n);
  }
  const entPriors = priorsOf(minionEntity.cardId);
  const bestAdjPos = scoreFn => {
    let bestP = 0, bestS = -Infinity;
    for (let p = 0; p <= n; p += 1) {
      const s = scoreFn(board[p - 1], board[p], p);
      if (s > bestS) { bestS = s; bestP = p; }
    }
    return bestS > 0 ? bestP : -1;
  };
  const adjShareTrinkets = (stateV5.trinkets || []).filter(tr => priorsOf(tr?.cardId)?.grantsAdjacentStatShare);
  const isSharerUnit = u => Boolean(u && adjShareTrinkets.some(tr => priorsOf(tr?.cardId)?.anchoredMinions?.includes(u.baseId)));
  if (adjShareTrinkets.length && isSharerUnit(minionEntity)) {
    const flankVal = u => (!u ? 0 : 8 + (u.tier || 1) * 2 + (routeLifecycle?.isTrueCore?.(u.cardId) ? 10 : 0)
      + (u.roles?.includes('ENGINE') ? 6 : 0));
    const p = bestAdjPos((l, r) => (l && r ? 12 : 0) + flankVal(l) + flankVal(r));
    if (p >= 0) return p;
  } else if (adjShareTrinkets.length && board.some(isSharerUnit)
    && ((minionEntity.tier || 1) >= 4 || routeLifecycle?.isTrueCore?.(minionEntity.cardId))) {
    const p = bestAdjPos((l, r) => (isSharerUnit(l) ? 14 : 0) + (isSharerUnit(r) ? 14 : 0));
    if (p >= 0) return p;
  }
  if (entPriors?.adjacentDragonRetainer) {
    const dragonScore = u => (u?.tribes?.includes('DRAGON') ? 10 + (u.tier || 1) + (u.keywords?.divineShield ? 2 : 0) : 0);
    const p = bestAdjPos((l, r) => dragonScore(l) + dragonScore(r));
    if (p >= 0) return p;
  }
  if (minionEntity.tribes?.includes('DRAGON')) {
    const p = bestAdjPos((l, r) => (priorsOf(l?.cardId)?.adjacentDragonRetainer ? 12 : 0)
      + (priorsOf(r?.cardId)?.adjacentDragonRetainer ? 12 : 0));
    if (p >= 0) return p;
  }
  if (entPriors?.endTurnAdjacentBattlecry || entPriors?.dynamicModel === 'adjacent_bc_trigger') {
    const bcScore = u => (u?.keywords?.battlecry ? 10 + (u.tier || 1) : 0);
    const p = bestAdjPos((l, r) => bcScore(l) + bcScore(r));
    if (p >= 0) return p;
  }
  if (entPriors?.leftNeighborCopy || entPriors?.leftNeighborSacrifice) {
    const p = bestAdjPos(l => {
      if (!l) return 0;
      if (entPriors.leftNeighborSacrifice) return l.keywords?.deathrattle ? 12 + l.statSum * 0.05 : 2;
      return (routeLifecycle?.isTrueCore?.(l.cardId) ? 14 : 0) + (l.roles?.includes('ENGINE') ? 10 : 0) + l.tier;
    });
    if (p >= 0) return p;
  }
  if (!pc.adjacentPairs?.length) return preferred;
  const entities = board.map(unit => unit.raw);
  const cards = stateV5.brain?.cards;
  const observations = { ctx: stateV5.ctx, cardFor: id => stateV5.brain?.card(id) };
  const scoreAt = pos => routeOrderScore(
    [...entities.slice(0, pos), minionEntity.raw, ...entities.slice(pos)],
    cards, tactic, observations,
  );
  let best = preferred;
  let bestScore = scoreAt(best);
  for (let pos = 0; pos <= n; pos += 1) {
    const score = scoreAt(pos);
    if (score > bestScore) {
      best = pos;
      bestScore = score;
    }
  }
  return best;
}

function marketAttachmentHosts(unit, ctx, brain) {
  if (!unit.keywords.magnetic || unit.raw.tags?.SILENCED || unit.raw.tags?.DORMANT) return [];
  return require('../brain/magnetic-merge').observedMagneticHosts(ctx.board,ctx.playerId,
    { ctx, cardFor:id=>brain.card(id), sourceCardId:unit.cardId }).map(host=>host.id);
}

function marketDeploymentSlots(state, route) {
  const play = state.brain.actionDuration('play');
  const sell = state.brain.actionDuration('sell');
  const open = Array.from({ length: Math.max(0, state.boardMax - state.board.length) },
    () => ({ body: 0, durationMs: play }));
  const replacements = state.board.filter(unit => !route.isTrueCore?.(unit.cardId, 'board')
    && !isTrinketAnchoredMinion(unit, state) && !isProtectedTribalCore(unit, state)
    && !isProtectedDarkGiftUnit(unit, state))
    .map(unit => ({ entityId: unit.id, body: combatBodyScore(unit, state), durationMs: sell + play }))
    .sort((a,b)=>a.body-b.body);
  const held = state.hand.filter(unit => unit.isMinion && unit.raw.tags?.ZONE === 'HAND'
    && unit.raw.tags?.CONTROLLER === state.ctx.playerId && !unit.raw.tags.LITERALLY_UNPLAYABLE
    && (!unit.raw.timewarpPurchaseLock || unit.raw.timewarpPurchaseLock.playLocked === false)
    && minionChoiceSupported(unit.cardId, unit.raw.tags, unit.cardDef))
    .map(unit => ({ entityId:unit.id, body:combatBodyScore(unit,state),
      attachmentHosts:marketAttachmentHosts(unit,state.ctx,state.brain) }));
  return { slots: [...open, ...replacements], held, attachmentMs: play,
    remainingMs: state.timeAssumed || !Number.isFinite(state.remainingMs) ? null : state.remainingMs };
}

function pickChoiceV5(brain, choices, snap, state, ctx) {
  if (!Array.isArray(choices) || !choices.length) return { index: 0, reason: '默认首项' };

  const stateV5 = { ...require('./state-model').buildStateV5({ brain, snap, state, ctx, legal: [] }) };
  const routeLifecycle = evaluateRouteLifecycle(stateV5, brain.routeCommitment);
  stateV5.routeLifecycle = routeLifecycle;
  brain.routeCommitment = routeLifecycle.commitment;

  const routeAxes = new Set(routeLifecycle.active?.route?.synergyAxes || []);
  const routeTrinkets = routeLifecycle.active?.route?.trinketNames || new Set();
  const routeName = routeLifecycle.active?.route?.name || null;
  const season = seasonCardData(stateV5.clientBuild);
  const marketDeployment = snap.timewarpMarket?.active ? marketDeploymentSlots(stateV5, routeLifecycle) : null;

  const candidates = choices.map((raw, index) => {
    if (!raw) return { index, total: -999, score: -999, reasons: ['空选项'] };
    const ent = enrichEntity(raw, ctx, brain, 'choice', season);
    const isTrinket = Boolean(raw.tags?.BACON_TRINKET || ent.cardType === 'BATTLEGROUND_TRINKET');
    const reasons = [];
    let score = 0;
    let deployBody;
    let attachmentHosts;

    if (isTrinket) {
      const name = String(ent.cardDef?.name || '').trim();
      if (name && routeTrinkets.has(name)) {
        score += 3.6;
        reasons.push(`「${routeName}」推荐核心饰品`);
      }
      let axisHits = 0;
      for (const ax of ent.synergyAxes || []) {
        if (routeAxes.has(ax)) axisHits += 1;
        score += Math.min(0.45, (stateV5.activeModifiers?.axisWeights?.get(ax) || 0) * 0.2);
      }
      if (axisHits > 0) { score += Math.min(2.0, axisHits * 0.85); reasons.push(`契合当前阵容协同轴(×${axisHits})`); }
      const anchored = priorsOf(ent.cardId)?.anchoredMinions;
      if (anchored?.length && anchored.some(id => priorsOf(id)?.dynamicModel === 'keyword_count_scale')) {
        const kwTypes = new Set();
        for (const u of stateV5.board || []) {
          const kw = u.keywords || {};
          if (kw.divineShield) kwTypes.add('DS'); if (kw.reborn) kwTypes.add('RE');
          if (kw.venomous || kw.poisonous) kwTypes.add('VE'); if (kw.windfury) kwTypes.add('WF');
          if (kw.taunt) kwTypes.add('TA'); if (kw.stealth) kwTypes.add('ST');
        }
        if (kwTypes.size < 3) { score -= 1.8; reasons.push(`当前额外关键词仅${kwTypes.size}种，延展收益不足`); }
      }
      const util = taxonomyClauseUtility(ent, stateV5, routeLifecycle);
      score += util.economy * 1.2 + util.scaling * 1.15 + util.immediate * 0.65;
      const synergy = marginalSynergyDelta(ent, stateV5, stateV5.synergyGraph);
      if (synergy > 0) { score += synergy * 0.8; reasons.push(`与当前体系协同+${synergy.toFixed(1)}`); }
      const costRate = stateV5.gold < ent.cost ? 0.55
        : stateV5.lowHpNoClimb ? 0.48
        : stateV5.cautionHealth ? 0.34 : 0.18;
      let costPenalty = Math.max(0, ent.cost) * costRate;
      if ((stateV5.cautionHealth || stateV5.lowHpNoClimb) && ent.cost >= 5 && (stateV5.gold - ent.cost) <= 4) {
        costPenalty += 1.35;
        reasons.push('中低血量高费饰品会抽干当回合操作金币');
      }
      score -= costPenalty;
      const statPlace = brain.stats?.trinketPlacement?.(ent.cardId);
      if (Number.isFinite(statPlace)) {
        score += (4.5 - statPlace) * 0.75;
        reasons.push(`统计均次${statPlace.toFixed(2)}`);
      }
    } else if (ent.isMinion) {
      const choiceOk = minionChoiceSupported(ent.cardId, raw.tags, ent.cardDef);
      const owned = stateV5.ownedCopiesByBase.get(ent.baseId) || 0;
      ent.completesTriple = !ent.isGolden && owned >= 2;
      ent.createsPair = !ent.isGolden && owned === 1;
      if (!choiceOk) {
        score -= 25;
        reasons.push('抉择输入暂不支持部署');
      } else {
        const dep = scoreMinionDeploymentValue(ent, stateV5, routeLifecycle);
        score += dep.total;
        if (dep.alignTag) reasons.push(dep.alignTag);
      }
      const wildTribe = priorsOf(ent.cardId)?.wildTripleTribe;
      if (!ent.completesTriple && wildTribe && !ent.isGolden) {
        const allOwned = [...(stateV5.board || []), ...(stateV5.hand || [])];
        const counts = new Map();
        let wildOwned = 0;
        for (const u of allOwned) {
          if (u.isGolden) continue;
          if (priorsOf(u.cardId)?.wildTripleTribe === wildTribe) { wildOwned += 1; continue; }
          if (u.tribes?.includes(wildTribe) || u.tribes?.includes('ALL')) counts.set(u.baseId, (counts.get(u.baseId) || 0) + 1);
        }
        const completesWild = [...counts.values()].some(cnt => cnt + wildOwned + 1 >= 3);
        const pairsHighCore = [...counts.keys()].some(bid => {
          const u = allOwned.find(x => x.baseId === bid);
          return u && ((u.tier || 1) >= 5 || routeLifecycle?.isTrueCore?.(u.cardId));
        });
        if (completesWild) { ent.completesTriple = true; reasons.push('万能三连合成金色核心'); }
        else if (pairsHighCore) { score += 2.2; reasons.push('搭配高本元素/全族蓄力万能三连'); }
      }
      if (ent.completesTriple) {
        score += 3.2;
        reasons.push('直接合成三连');
      }
      if (marketDeployment && choiceOk && !ent.completesTriple && raw.tags?.IS_A_SHOP_CHOICE_CARD === 1) {
        deployBody = combatBodyScore(ent, stateV5);
        attachmentHosts = marketAttachmentHosts(ent,ctx,brain);
      }
      // Dark gift bonus if offered with attached gift
      const dgChoice = darkGiftDiscoverChoiceBonus(ent, raw, stateV5, combatBodyScore);
      if (dgChoice.bonus > 0) {
        score += dgChoice.bonus;
        if (dgChoice.reason) reasons.push(dgChoice.reason);
      } else if (raw.darkGiftCardId && !dgChoice.fixedStats) {
        const giftUtil = taxonomyClauseUtility(enrichEntity({ cardId: raw.darkGiftCardId }, ctx, brain, 'choice', season), stateV5, routeLifecycle);
        score += giftUtil.immediate + giftUtil.scaling * 0.8;
      }
      const impact = brain.stats?.cardImpact?.(ent.cardId, stateV5.round);
      if (Number.isFinite(impact)) score += impact * 0.45;
    } else {
      // Tavern spell / Quest / Secret / Banner split discover
      const util = taxonomyClauseUtility(ent, stateV5, routeLifecycle);
      const align = routeCardAlignment(ent, stateV5, routeLifecycle);
      score += util.immediate + util.scaling + util.economy * 1.3 + align.bonus;
      score += marginalSynergyDelta(ent, stateV5, stateV5.synergyGraph) * 0.8
        + counterTechBonus(ent, stateV5, stateV5.opponentProfile)
        + empiricalPriorAdjustment(ent, stateV5, { firestone: false });
      if (align.tag) reasons.push(align.tag);
      const impact = brain.stats?.cardImpact?.(ent.cardId, stateV5.round);
      if (Number.isFinite(impact)) score += impact * 0.45;
    }

    if (!reasons.length) reasons.push(`Core v5 综合估值 ${score.toFixed(2)}`);
    const uncatalogued = !CATALOG_RECORDS[ent.cardId] && !CATALOG_RECORDS[ent.baseId];
    return {
      index,
      raw,
      cardId: ent.cardId,
      uncatalogued,
      supported: !ent.isMinion || minionChoiceSupported(ent.cardId, raw.tags, ent.cardDef),
      total: Number(score.toFixed(4)),
      score: Number(score.toFixed(4)),
      ...(deployBody === undefined ? {} : { deployBody }),
      ...(attachmentHosts?.length ? { attachmentHosts } : {}),
      reasons,
    };
  });

  const supportedUncat = candidates.filter(c => c.supported && c.uncatalogued);
  if (
    supportedUncat.length >= 2
    && supportedUncat.every(c => c.total === supportedUncat[0].total)
    && typeof brain?.cardValue === 'function'
  ) {
    for (const c of candidates) {
      if (!c.supported) continue;
      const v1 = Number(brain.cardValue(c.raw, ctx)) || 0;
      c.total = Number((c.total + v1 * 0.01).toFixed(4));
      c.score = c.total;
      c.reasons.push('V2评分无区分度，使用V1卡牌评分作兜底');
    }
  }

  candidates.sort((a, b) => b.total - a.total || a.index - b.index);
  const best = candidates[0];
  return {
    index: best.index,
    reason: best.reasons.join('；'),
    candidates,
    ...(marketDeployment ? { marketDeployment } : {}),
  };
}

module.exports = {
  pickBestTarget: (source,targets,state,kind) => rankTargets(source,targets || [],state,kind)[0] ?? null,
  rankTargets, choosePlayPosition, pickChoiceV5, pickHeroV5,
};
