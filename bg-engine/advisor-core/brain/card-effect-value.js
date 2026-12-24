'use strict';

const { Trigger, Op, Scope, PlayMode, BoardLifecycle, Role } = require('../data/card-taxonomy-schema');
const { priorsOf } = require('../data/empirical-priors');
const _reqTimewarpPassives = () => require('./season15/timewarp-recruit-passives');

const TRIBE_CN = { 鱼人: 'MURLOC', 野兽: 'BEAST', 恶魔: 'DEMON', 龙: 'DRAGON', 元素: 'ELEMENTAL', 机械: 'MECH',
  纳迦: 'NAGA', 海盗: 'PIRATE', 野猪人: 'QUILBOAR', 亡灵: 'UNDEAD' };

// 条件子句只在“当前招募态已可观测”时估值：true 估值、false 无价值、null 仍属未知（保持 unpricedCondition）。
function conditionHolds(text, entity, state, onBoard) {
  if (/获胜|赢得|平局/.test(text)) return null;
  if (/生命值小于或等于/.test(text)) {
    const limit = Number((text.match(/(\d+)\s*点/) || [])[1]) || 15;
    const hp = state.rawHealth ?? state.health ?? state.ctx?.health;
    return Number.isFinite(hp) ? hp <= limit : null;
  }
  if (/输掉了上一场战斗/.test(text)) {
    if (state.previousCombat?.actual === 'lost' || state.ctx?.survivalRisk?.previousLost === true) return true;
    return state.previousCombat || state.ctx?.survivalRisk ? false : null;
  }
  const others = text.match(/控制着其他(鱼人|野兽|恶魔|龙|元素|机械|纳迦|海盗|野猪人|亡灵)/);
  if (others) return (state.board || []).some(u => u !== entity && u.tribes?.includes(TRIBE_CN[others[1]]));
  if (/本随从为金色/.test(text)) return Boolean(entity.isGolden || entity.completesTriple);
  if (/你有两个\s*相同的随从/.test(text)) {
    return state.ownedCopiesByBase ? [...state.ownedCopiesByBase.values()].some(n => n >= 2) : null;
  }
  if (/本随从在你的手牌中/.test(text)) return !onBoard;
  if (/弃掉本牌/.test(text)) {
    const sources = [...(state.board || []), ...(state.hand || []), ...(state.trinkets || []), ...(state.heroPowers || [])];
    return sources.some(u => {
      const p = u !== entity && priorsOf(u.cardId);
      return Boolean(p && (p.produces?.includes('discard') || p.consumes?.includes('discard')));
    });
  }
  return null;
}

function tribeDiscount(priors, state) {
  const required = priors?.requiredTribes;
  if (!required?.length) return 1;
  const hasOwned = [...(state.board || []), ...(state.hand || [])].some(u => u.tribes?.some(t => required.includes(t) || t === 'ALL'));
  if (state.lobbyTribes?.length && !required.some(t => state.lobbyTribes.includes(t))) return hasOwned ? 1 : 0.15;
  if (state.round >= 7 && (state.board?.length || 0) >= 5 && !hasOwned) return 0.25;
  return 1;
}

// 全卡池动态模型：由编译期文本识别的 dynamicModel 标记驱动，运行时不判断任何卡号。
function dynamicValue(priors, entity, state, { onBoard, activateOnly, divisor }) {
  const out = { tempo: 0, growth: 0 };
  const kind = priors?.dynamicModel;
  if (!kind) return out;
  const activates = (entity.clauses || []).some(c => c.trigger === Trigger.ON_ACTIVATE);
  if (activateOnly && !(kind === 'tier_stat_grant' && activates)) return out;
  const shopBodies = (state.shop || []).map(shopBodyValue).filter(Number.isFinite);
  const avgShop = shopBodies.length ? shopBodies.reduce((a, b) => a + b, 0) / shopBodies.length : 0;
  const tierGrowth = entity.tier >= 4 ? 2.2 : 1.4;
  switch (kind) {
    case 'hand_stat_absorb': {
      const held = (state.hand || []).filter(u => u.isMinion && u !== entity).reduce((s, u) => s + (u.statSum || 0), 0);
      out.growth += held > 0 ? Math.min(4, held / divisor) : 0.45;
      break;
    }
    case 'hand_grow': {
      if (onBoard) break;
      const density = [...(state.board || []), ...(state.hand || [])]
        .filter(u => u !== entity && u.tribes?.some(t => entity.tribes?.includes(t))).length;
      out.growth += Math.min(2.2, 0.35 * density);
      break;
    }
    case 'spell_consume_shop':
      out.growth += avgShop / divisor * 0.6 * Math.min(1, 0.4 + (state.synergyGraph?.supply?.spell_cast || 0));
      break;
    case 'target_friendly_consume_shop':
      out.tempo += avgShop * (priors.consumeCount || 3) / divisor;
      break;
    case 'tier_stat_grant':
      if (activates || !onBoard) out.tempo += (state.tier || 1) * 1.5 / divisor;
      break;
    case 'missing_hp_scale':
      out.growth += Math.max(0, 30 - (state.rawHealth ?? 30)) / divisor * 0.6;
      break;
    case 'enemy_hp_set_one':
      out.tempo += (state.maxObservedEnemyStat || 0) >= 80 ? Math.min(3, state.maxObservedEnemyStat / 150) : 0.2;
      break;
    case 'keyword_count_scale': {
      const kinds = new Set();
      for (const u of state.board || []) for (const [k, v] of Object.entries(u.keywords || {})) if (v) kinds.add(k);
      out.growth += Math.min(2, kinds.size * 0.4);
      break;
    }
    case 'adjacent_bc_trigger': {
      const bc = (state.board || []).filter(u => u !== entity && u.keywords?.battlecry).length;
      out.growth += tierGrowth * Math.min(1, 0.35 + 0.3 * bc);
      break;
    }
    case 'make_friendly_golden':
    case 'magnetic_copy_self':
    case 'left_consume_resummon':
      out.growth += tierGrowth;
      break;
    case 'summon_from_hand': {
      const bestHand = Math.max(0, ...(state.hand || []).filter(u => u.isMinion && u !== entity).map(u => u.statSum || 0));
      if (bestHand > 0) out.tempo += Math.min(4.8, bestHand / divisor * 0.9);
      if (bestHand > 0 || (state.synergyGraph?.supply?.hand_buff || 0) > 0) out.growth += 1.35;
      break;
    }
    case 'venom_spread': {
      const req = priors.requiredTribes;
      const allies = (state.board || []).filter(u => u !== entity && !(u.keywords?.venomous || u.keywords?.poisonous)
        && (!req?.length || u.tribes?.some(t => req.includes(t) || t === 'ALL'))).length;
      out.tempo += Math.min(2.6, 0.9 * allies);
      out.growth += allies >= 2 ? 1.8 : 0.6;
      break;
    }
    case 'slayer_scam':
      if (state.round >= 9 || state.acuteLethal || state.giantEnemyThreat) {
        out.tempo += (state.acuteLethal || state.giantEnemyThreat) ? 2.8 : 1.4;
      }
      break;
    case 'all_tribe_triple':
      out.growth += 0.4;
      break;
    default:
      break;
  }
  return out;
}

function roundStatDivisor(round) {
  return 5.5 + Math.max(0, round - 2) * 2.35;
}

function growthHorizon(state, round) {
  if (state.acuteLethal || state.survivalRisk?.emergencySurvival) return 0.6;
  if (state.lowHpNoClimb) return 1.4;
  if (round <= 5) return 3.2;
  if (round <= 9) return 2.8;
  return 2.2;
}

function shopBodyValue(offer) {
  const isMinion = offer.isMinion ?? (String(offer.tags?.CARDTYPE ?? offer.cardType).toUpperCase() === 'MINION');
  if (!isMinion) return null;
  if (Number.isFinite(offer.statSum)) return offer.statSum;
  const current = offer.live?.current;
  const attack = current?.attack ?? offer.attack ?? offer.tags?.ATK;
  const health = current?.health ?? offer.health ?? offer.tags?.HEALTH;
  if (!Number.isFinite(attack) || !Number.isFinite(health)) return null;
  return attack + Math.max(0, health - (current?.damage ?? offer.damage ?? offer.tags?.DAMAGE ?? 0));
}

// Compares uses of an effect. Client state changes are owned by the rule transition and receipt.
function estimateCardEffects(entity, state, { onBoard = false, activateOnly = false, choiceBranch = entity?.choiceBranch } = {}) {
  const round = state.round ?? 4;
  const divisor = roundStatDivisor(round);
  const boardSize = state.board?.length ?? 0;
  const handSize = state.hand?.length ?? 0;
  const boardLimit = state.boardMax ?? 7;
  const enteringMinion = !onBoard && entity?.isMinion && entity.zone !== 'board' && entity.zone !== 'play';
  const boardRecipients = Math.min(boardLimit, boardSize + Number(Boolean(enteringMinion)));
  const mults = state.activeModifiers?.multipliers || {};
  const priors = priorsOf(entity?.cardId);
  const gemAtk = state.bloodGemStats?.attack ?? 1;
  const gemHp = state.bloodGemStats?.health ?? 1;
  const gemStatSum = Math.max(2, gemAtk + gemHp);
  const boardGemMult = 1 + 0.55 * Math.min(2, (state.board || []).filter(u => u !== entity && priorsOf(u.cardId)?.gemMultiplier).length);
  const singleGemValue = Math.max(0.68, (gemStatSum * boardGemMult) / divisor + 0.25 + Math.max(0, gemStatSum - 2) * 0.04);
  let magneticGate = 1;
  if (priors?.requiresMagnetic && !activateOnly) {
    const hasHandMag = (state.hand || []).some(h => h.keywords?.magnetic);
    const hasMagSupply = (state.synergyGraph?.supply?.magnetic || 0) > 0;
    const mechCount = (state.board || []).filter(u => u !== entity && (u.tribes?.includes('MECH') || u.tribes?.includes('ALL'))).length;
    magneticGate = (hasHandMag || hasMagSupply) ? 1 : (mechCount > 0 ? 0.28 : 0.12);
  }
  let tempo = 0;
  let growth = 0;
  let economy = 0;
  let synergy = 0;
  let pendingChoice = false;
  let unpricedCondition = null;

  for (const c of entity?.clauses || []) {
    let clauseHeld = false;
    if (activateOnly && c.trigger !== Trigger.ON_ACTIVATE) continue;
    if (c.choiceBranch != null && c.choiceBranch !== choiceBranch) {
      if (choiceBranch == null) pendingChoice = true;
      continue;
    }
    if (c.conditionText) {
      // 竞猜类奖励（猜中后获得牌）按保守胜率折算期望经济收益，而不是直接归零。
      if (c.trigger === Trigger.ON_ACTIVATE && c.op === Op.ACQUIRE_CARD && /猜中/.test(c.conditionText)) {
        economy += (c.params?.count ?? 1) * 0.35;
        continue;
      }
      const holds = conditionHolds(c.conditionText, entity, state, onBoard);
      if (holds === false) continue;
      if (holds === null) {
        unpricedCondition ??= c.conditionText;
        continue;
      }
      clauseHeld = true;
    }
    const p = c.params || {};
    const battlecry = c.playMode === PlayMode.SELF_BATTLECRY;
    const listener = c.playMode === PlayMode.FRIENDLY_PLAY_LISTENER || c.playMode === PlayMode.FRIENDLY_CAST_LISTENER;
    if (c.playMode === PlayMode.HAND_PLAY_LISTENER || (onBoard && (battlecry || c.trigger === Trigger.ON_SELL))) continue;
    const repeat = battlecry ? (mults.battlecry || 1)
      : c.trigger === Trigger.DEATHRATTLE ? (mults.deathrattle || 1)
      : c.trigger === Trigger.TURN_END ? (mults.turn_end || 1)
      : 1;
    const recipients = c.scope === Scope.BOARD ? boardRecipients : c.scope === Scope.ADJACENT ? Math.min(2, boardSize) : 1;
    const combat = c.trigger === Trigger.DEATHRATTLE || c.trigger === Trigger.COMBAT_START || c.trigger === Trigger.COMBAT_EVENT;
    const recurring = listener || combat || c.trigger === Trigger.PASSIVE_AURA || c.trigger === Trigger.TURN_END || c.trigger === Trigger.TURN_START
      || c.trigger === Trigger.ON_BUY || c.trigger === Trigger.ON_REFRESH || c.trigger === Trigger.ON_DISCARD;
    const count = (p.count ?? 1) * repeat;
    let value = 0;

    switch (c.op) {
      case Op.ECONOMY: {
        const quantity = p.economyKind === 'free_refresh' ? p.amount ?? p.count : p.amount ?? 1;
        if (!Number.isFinite(quantity)) break;
        if (p.economyKind === 'gold_cap' && c.trigger === Trigger.PASSIVE_AURA && p.amount == null
          && (entity.clauses || []).some(other => other !== c && other.op === Op.ECONOMY && other.params?.economyKind === 'gold_cap')) {
          break;
        }
        if (p.economyKind === 'gold_cap') {
          const capHorizon = state.acuteLethal ? 1.0 : state.lowHpNoClimb ? 1.8 : Math.max(1.8, Math.min(5.6, 12.0 - round));
          value = quantity * repeat * 0.52 * capHorizon;
        } else if (p.economyKind === 'deferred_gold') {
          value = quantity * repeat * (state.acuteLethal ? 0.25 : 0.76);
        } else {
          value = quantity * repeat * 0.65;
        }
        switch (p.economyKind) {
          case 'deferred_gold_cost': growth -= value; break;
          case 'deferred_gold': growth += value; break;
          case 'gold_cap':
            if (c.trigger === Trigger.ON_DISCARD) {
              const hasDiscardSource = (state.board || []).some(u => u !== entity && priorsOf(u.cardId)?.discardActivator);
              if (hasDiscardSource) growth += value;
            } else if (recurring) growth += value;
            else economy += value;
            break;
          case 'instant_gold':
          case 'discount':
          case 'free_refresh':
            if (recurring) growth += value;
            else economy += value;
            break;
          case 'armor':
            tempo += quantity * repeat * (state.cautionHealth || state.lowHpNoClimb ? 0.22 : 0.12);
            break;
        }
        break;
      }
      case Op.ACQUIRE_CARD: {
        const spaces = Math.max(0, (state.handMax ?? 10) - handSize + Number(!onBoard && entity.zone === 'hand'));
        const usable = recurring || c.scope === Scope.SHOP ? count : Math.min(count, spaces);
        const isBloodGemGain = p.acquireKind === 'blood_gem' || p.pool === '鲜血宝石'
          || (priors?.consumes?.includes('blood_gem') && /鲜血宝石/.test(entity?.text || '') && p.acquireKind !== 'discover');
        let perCard = p.acquireKind === 'discover' ? (state.tier >= 4 ? 1.55 : 1.05) : 0.7;
        if (isBloodGemGain) perCard = singleGemValue;
        else if (priors?.whelpGenerator) {
          const dragonPayoff = Math.min(1.5, (state.board || []).filter(u => u !== entity && u.tribes?.includes('DRAGON')).length * 0.28);
          perCard = 1.25 + 0.45 * Math.max(0, (mults.battlecry || 1) - 1) + dragonPayoff;
        }
        value = usable * perCard;
        if (recurring) growth += value;
        else economy += value;
        break;
      }
      case Op.MODIFY_STATS:
        value = ((p.atk ?? 0) + (p.hp ?? 0)) * recipients * repeat / divisor;
        if (recurring && !(clauseHeld && c.trigger === Trigger.PASSIVE_AURA && c.scope === Scope.SELF)) growth += value;
        else tempo += value;
        break;
      case Op.BOARD_MUTATION:
        if (p.mutationKind === 'summon') {
          const spaces = Math.max(0, boardLimit - boardRecipients + Number(c.trigger === Trigger.DEATHRATTLE));
          value = Math.min(count, spaces) * 0.55;
        } else if (p.mutationKind === 'consume' && c.scope === Scope.SHOP) {
          const offers = (state.shop || []).map(shopBodyValue).filter(Number.isFinite);
          if (offers.length) value = offers.reduce((sum, body) => sum + body, 0) * count / (offers.length * divisor);
        } else if (p.mutationKind === 'make_golden') {
          value = (boardSize > 0 ? 2.4 : 1.5) * count;
        } else if (p.operation === 'choose-dark-gift') {
          value = 1.65 * count;
        } else if (p.operation === 'modify-refresh') {
          value = 1.45 * count;
        }
        if (recurring) growth += value;
        else tempo += value;
        break;
      case Op.AURA_SCALING:
      case Op.TRIGGER_MULTIPLIER:
        if (activateOnly && c.trigger === Trigger.ON_ACTIVATE) {
          growth += (entity.tier >= 4 ? 2.4 : 1.35) * (entity.isGolden ? 1.6 : 1);
        } else if (p.auraKind !== 'self_discover_tier' && (!onBoard || c.trigger !== Trigger.ON_SELL)) {
          growth += (entity.tier >= 4 ? 2.4 : 1.35) * (entity.isGolden ? 1.6 : 1) * magneticGate;
        }
        break;
      case Op.GRANT_KEYWORD:
        // A minion's printed keyword has already been counted in its combat body.
        if (c.trigger === Trigger.PASSIVE_AURA && c.scope === Scope.SELF && entity.isMinion && c.choiceBranch == null) break;
        if (!recipients) break;
        if (recurring) growth += 0.9 * repeat;
        else tempo += 0.9 * repeat;
        break;
      case Op.DISCARD_CYCLE:
        if (c.trigger === Trigger.ON_DISCARD && p.reward === 'blood_gem') growth += singleGemValue * count;
        break;
      case Op.CHOOSE_ONE:
        if (choiceBranch == null) pendingChoice = true;
        break;
      case Op.SPECIAL_RULE: {
        const t = entity?.text || '';
        if (/下一次.*时空扭曲.*额外获得/.test(t)) growth += 1.85;
        else if (/每个回合都会随机变成一张/.test(t)) growth += 1.15;
        break;
      }
    }
  }

  const dyn = dynamicValue(priors, entity, state, { onBoard, activateOnly, divisor });
  tempo += dyn.tempo;
  growth += dyn.growth;
  if (priors?.gemQualityScaler && choiceBranch === 0 && !state.acuteLethal && round <= 9 && gemStatSum <= 8) {
    growth += 1.65;
  }
  if (priors?.gemMultiplier && !activateOnly) {
    growth += Math.min(2.4, (state.synergyGraph?.supply?.blood_gem || 0) * 0.45 + Math.max(0, gemStatSum - 2) * 0.18);
  }
  if (priors?.gemConsolidator && !activateOnly) {
    tempo += Math.min(2.8, (state.synergyGraph?.supply?.blood_gem || 0) * 0.35 + gemStatSum * 0.25);
  }
  if (priors?.sellScaler && !onBoard) {
    economy += 0.45;
  }
  const shopMinions = (state.shop || []).filter(s => s.isMinion);
  if (priors?.activateStealHighestAtk && (activateOnly || !onBoard)) {
    if (shopMinions.length) {
      const maxShopBody = Math.max(...shopMinions.map(s => s.statSum || 0));
      economy += 1.05 + maxShopBody / divisor;
    } else if (activateOnly) {
      tempo = 0; growth = 0; economy = 0;
    }
  }
  if (priors?.activateStatSet && (activateOnly || !onBoard)) {
    const targetSum = priors.statSetTargetSum || 100;
    const otherStats = (state.board || []).filter(u => u !== entity).map(u => u.statSum || 0);
    const minStat = otherStats.length ? Math.min(...otherStats) : 10;
    if (minStat < targetSum - 10) tempo += (targetSum - minStat) / divisor;
    else if (activateOnly) { tempo = 0; growth = 0; economy = 0; }
  }
  if (priors?.activateNextBuyAbsorb && (activateOnly || !onBoard)) {
    const buyFloor = (state.buyCost ?? 3) + (activateOnly ? 1 : 0);
    const maxShopBody = shopMinions.length ? Math.max(...shopMinions.map(s => s.statSum || 0)) : 0;
    if ((state.gold ?? 10) >= buyFloor && maxShopBody > 0) {
      tempo += maxShopBody / divisor + 0.55;
    } else if (activateOnly) {
      tempo = 0; growth = 0; economy = 0;
    }
  }
  if (priors?.activateShopBuff && (activateOnly || !onBoard)) {
    const hasConsumer = (state.board || []).some(u => u !== entity && priorsOf(u.cardId)?.shopConsumer)
      || (state.hand || []).some(h => priorsOf(h.cardId)?.shopConsumer);
    if (shopMinions.length > 0 && ((state.gold ?? 10) >= 4 || hasConsumer)) {
      tempo += Math.min(4.2, shopMinions.length * (hasConsumer ? 1.15 : 0.75));
    } else if (activateOnly && !shopMinions.length) {
      tempo = 0; growth = 0; economy = 0;
    }
  }
  if (priors?.activateTargetedSpellGen && (activateOnly || !onBoard)) {
    const hostCount = (state.board || []).filter(u => u !== entity && priorsOf(u.cardId)?.spellTriggerHost).length;
    synergy += Math.min(1.6, hostCount * 0.7 + (state.synergyGraph?.payoff?.spell_cast || 0) * 0.4);
  }
  if (priors?.produces?.includes('self_damage') && !activateOnly) {
    const hasRewind = (state.board || []).some(u => u !== entity && priorsOf(u.cardId)?.damageRewinder);
    if (hasRewind) synergy += 1.05;
    else if ((state.rawHealth ?? state.health ?? 30) <= 15) tempo -= 1.8;
  }
  const spent = onBoard && entity?.boardLifecycle === BoardLifecycle.SPENT_ONCE_PLAYED;
  const twPassive = !spent ? _reqTimewarpPassives().profileFor(entity?.cardId) : null;
  if (twPassive && (tempo + growth + economy) < (twPassive.golden ? 1.8 : 0.9)) {
    const slotBoost = Object.values(twPassive.amountDefaults || {}).reduce((s, v) => s + (Number.isFinite(v) ? v * 0.12 : 0), 0);
    const floor = (twPassive.golden ? 2.1 : 1.15) + Math.min(1.4, slotBoost);
    if (['turn-start', 'refresh', 'hand-passive'].includes(twPassive.trigger)) growth += floor;
    else if (['sell', 'buy'].includes(twPassive.trigger)) economy += floor * 0.85;
    else synergy += floor * 0.75;
  }
  if (growth > 0 && !spent) {
    if (entity.roles?.includes(Role.ENGINE) || entity.roles?.includes(Role.MULTIPLIER)) {
      growth += (entity.tier >= 5 ? 1.8 : entity.tier >= 4 ? 1.2 : 0.6) * magneticGate;
    }
    const axisWeights = state.activeModifiers?.axisWeights;
    if (axisWeights?.size) {
      for (const axis of entity.synergyAxes || []) synergy += Math.min(0.4, (axisWeights.get(axis) || 0) * 0.16);
      synergy = Math.min(1.1, synergy);
    }
  }

  const horizon = growthHorizon(state, round) / 2.6;
  const discount = tribeDiscount(priors, state);
  const duoScale = priors?.duoOnly && state.ctx?.mode !== 'duos' ? 0.2 : 1;
  return {
    tempo, growth: growth * horizon * discount * duoScale, economy: economy * duoScale,
    synergy: synergy * horizon * discount, pendingChoice, unpricedCondition,
  };
}

module.exports = { estimateCardEffects, roundStatDivisor };
