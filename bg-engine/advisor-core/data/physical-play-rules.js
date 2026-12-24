'use strict';

const clean = text => String(text ?? '').replace(/<[^>]*>|\[x\]|\s/g, '');
const number = token => token === '一' ? 1 : token === '两' ? 2 : Number(token);
const acquire = (kind, count, fields = {}) => ({ op: 'ACQUIRE_CARD', kind, count, ...fields });
const economy = (kind, amount, fields = {}) => ({ op: 'ECONOMY', kind, amount, ...fields });
const cycle = (threshold, currentSlot, thresholdSlot = null) => ({ kind: 'play_count_cycle', threshold, currentSlot, thresholdSlot });
const TRIBES = { 纳迦: 'NAGA', 鱼人: 'MURLOC' };

// Display alternates are accepted only when both complete clauses fit the rule.
// Thresholds come from precisely the printed slots named by the card text.
function physicalPlayRule(printed) {
  if (printed?.set !== 'BATTLEGROUNDS') return null;
  const sourceType = printed.type;
  const text = clean(printed.templateText ?? printed.text);
  const slots = printed.scriptSlots ?? [];
  const bind = (payout, fields = {}) => ({ sourceType, payout, ...fields });
  if (sourceType === 'MINION') {
    const prophet = /^嘲讽。在你使用一张野猪人后，获取(一|2)张鲜血宝石。$/.exec(text);
    if (prophet) return bind(acquire('blood-gem', number(prophet[1]), { generatedDbfId: 70136 }), { race: 'QUILBOAR' });
    const wraith = /^在你使用一张元素牌后，你下(一|两)次刷新酒馆的消耗减少（(\d+)）枚铸币。$/.exec(text);
    if (wraith) return bind(economy('refresh-discount', number(wraith[2]), { uses: number(wraith[1]) }), { race: 'ELEMENTAL' });
    return null;
  }
  if (sourceType !== 'BATTLEGROUND_TRINKET') return null;

  const jar = /^在你使用一张元素牌后，你购买下一张酒馆法术牌的消耗减少（(\d+)）枚铸币。$/.exec(text);
  if (jar) return bind(economy('spell-purchase-discount', number(jar[1])), { race: 'ELEMENTAL', counter: cycle(1, null) });
  const refresh = /^在你使用一张元素牌后，获得(一|两|\d+)次免费的刷新。$/.exec(text);
  if (refresh) return bind(economy('free-refresh', number(refresh[1])), { race: 'ELEMENTAL' });
  const handbook = /^在你使用一张随从牌后，使你手牌中最左边的随从牌获得\+(\d+)\/\+(\d+)。$/.exec(text);
  if (handbook) return bind({ op: 'MODIFY_STATS', kind: 'leftmost-hand-minion', attack: number(handbook[1]), health: number(handbook[2]) });

  const waterWheel = /^(在你使用一张元素牌后，随机获取一张酒馆法术牌。)（每回合(一|两|\d+)次。）@\1（还剩\{([0-5])\}次！）$/.exec(text);
  if (waterWheel && slots[Number(waterWheel[3])] === number(waterWheel[2])) {
    return bind(acquire('tavern-spell', 1), { race: 'ELEMENTAL', counter: {
      ...cycle(number(waterWheel[2]), Number(waterWheel[3]) + 1), kind: 'turn_cap', cadenceTurns: 1,
    } });
  }
  const repeat = /^(获取一张寒热骤变|随机获取\d+张多彩幼龙)。在你使用\{([0-5])\}张(元素牌|战吼随从牌)后，重复此效果。（还剩\{([0-5])\}张！）$/.exec(text);
  if (repeat) {
    const [, reward, thresholdIndex, source, remainingIndex] = repeat;
    const threshold = slots[Number(thresholdIndex)];
    if (Number.isSafeInteger(threshold) && threshold > 0 && slots[Number(remainingIndex)] === threshold) {
      const counter = cycle(threshold, Number(remainingIndex) + 1, Number(thresholdIndex) + 1);
      if (reward === '获取一张寒热骤变' && source === '元素牌' && printed.rawTags?.BACON_EVOLUTION_CARD_ID === 117670) {
        return bind(acquire('tavern-spell', 1, { generatedDbfId: printed.rawTags.BACON_EVOLUTION_CARD_ID }), { race: 'ELEMENTAL', counter, onAcquire: true });
      }
      const drakes = /^随机获取(\d+)张多彩幼龙$/.exec(reward);
      if (drakes && source === '战吼随从牌') {
        return bind(acquire('chromadrake-minion', number(drakes[1])), { keyword: 'BATTLECRY', counter, onAcquire: true });
      }
    }
  }
  const tribal = /^在你使用(\d+)张(纳迦|鱼人)牌后，随机获取(一|两|\d+)张(塑造法术的法术牌|酒馆法术牌)。（还剩\{([0-5])\}张！?）$/.exec(text);
  if (tribal && slots[Number(tribal[5])] === number(tribal[1])) {
    return bind(acquire(tribal[4] === '酒馆法术牌' ? 'tavern-spell' : 'spellcraft', number(tribal[3])),
      { race: TRIBES[tribal[2]], counter: cycle(number(tribal[1]), Number(tribal[5]) + 1) });
  }
  const signet = /^在你使用(\d+)张随从牌后，随机获取一张等级\{([0-5])\}的酒馆法术牌并提升此效果。（还剩\{([0-5])\}张！）@在你使用\1张随从牌后，随机获取一张等级\{\2\}的酒馆法术牌。$/.exec(text);
  if (signet && slots[Number(signet[3])] === number(signet[1])) {
    return bind(acquire('tavern-spell', 1), { counter: cycle(number(signet[1]), Number(signet[3]) + 1),
      rewardTierSlot: Number(signet[2]) + 1, unresolved: ['reward-tier-increment-ceiling-and-display-condition'] });
  }
  return null;
}

function progressBinding(rule) {
  if (!rule?.counter || rule.unresolved) return null;
  const { op, ...payout } = rule.payout;
  return { ...rule.counter, payoutOp: op, payout: { phase: 'minion-play',
    ...(rule.race ? { race: rule.race } : {}), ...(rule.keyword ? { keyword: rule.keyword } : {}), ...payout } };
}

module.exports = { physicalPlayRule, progressBinding };
