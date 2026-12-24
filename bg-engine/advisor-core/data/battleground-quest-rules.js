'use strict';

const { Race } = require('@firestone-hs/reference-data');
const plain = value => String(value ?? '').replace(/<[^>]*>|\[x\]|\s/g, '');

// The key is the complete objective after "任务：". The display's {0}
// usually renders the QUEST_PROGRESS_TOTAL tag, not script slot 1.
const OBJECTIVES = {
  '酒馆刷新{0}次。': { event: 'tavern-refreshed' },
  '召唤{0}个随从。': { event: 'friendly-minion-summoned' },
  '在{0}场战斗中输掉或平局。': { event: 'combat-end', filter: { outcomeIn: ['loss', 'tie'] } },
  '提升一个友方随从的属性值{0}次。': { event: 'friendly-minion-stats-increased', filter: { perRecipient: true } },
  '{0}个友方随从死亡。': { event: 'friendly-minion-died' },
  '在{0}场战斗中将你的随从按攻击力由低到高排列。': {
    event: 'combat-start', filter: { boardOrder: 'ascending-attack' },
    unresolved: ['attack-ties-and-minimum-roster-for-sorted-quest-unbound'],
  },
  '花掉{0}枚铸币。': { event: 'gold-spent', counterMode: 'paid-gold', filter: { currency: 'gold' } },
  '购买{0}张{2}牌或{3}牌。': {
    event: 'card-bought', filter: { boughtType: 'MINION', anyRaceSlots: [1, 2] },
  },
  '使用{0}张战吼随从牌。': { event: 'minion-played', filter: { from: 'HAND', requiredKeyword: 'BATTLECRY' } },
  '购买{0}个随从。': { event: 'minion-bought' },
  '将{0}张牌置入你的手牌。': { event: 'card-enters-owner-hand', filter: { destination: 'HAND' } },
  '使一个友方嘲讽随从被攻击{0}次。': { event: 'friendly-minion-attacked', filter: { requiredKeyword: 'TAUNT' } },
  '触发{0}次友方亡语。': { event: 'friendly-deathrattle-triggered' },
  '赢得对战。': { event: 'match-end', filter: { outcomeIn: ['win'] }, literalTotal: 1,
    unresolved: ['match-winning-quest-reward-lifecycle-unbound'] },
  '在有未花费的铸币的情况下结束回合{0}次。': {
    event: 'turn-end', filter: { currency: 'gold', minimumUnspent: 1 },
  },
  '友方随从攻击{0}次。': { event: 'friendly-minion-after-attack' },
  '出售{0}个随从。': { event: 'friendly-minion-sold' },
  '使你的战队总计达到{0}点攻击力。': { event: 'friendly-board-attack-total-changed', counterMode: 'current-board-attack-total' },
  '消灭{0}个敌方随从。': { event: 'enemy-minion-died' },
  '施放{0}个法术。': { event: 'spell-cast' },
};

function questRule(printed) {
  if (printed?.set !== 'BATTLEGROUNDS') return null;
  const text = plain(printed.templateText ?? printed.text);
  const tags = printed.rawTags ?? {};
  if (printed.type === 'SPELL') {
    if (tags.BACON_IS_BOB_QUEST === 1 && tags.SIDE_QUEST === 1
      && text === '@回合后，从三个任务中选择一个！') {
      return { kind: 'quest-selection-countdown', event: 'owner-turn-elapsed', offerCount: 3 };
    }
    if (text === 'DiscoveraQuestandRewardpair.[DNT]') {
      return { kind: 'choose-quest-reward-pair', event: 'quest-offer-opened',
        unresolved: ['pair-offer-count-and-current-pool-unbound'] };
    }
    if (tags.QUEST !== 1 && text !== '任务：赢得对战。') return null;
    const objective = text.slice(3);
    return text.startsWith('任务：') && Object.hasOwn(OBJECTIVES, objective)
      ? { kind: 'quest-objective', ...OBJECTIVES[objective] } : null;
  }
  if (printed.type !== 'BATTLEGROUND_ANOMALY') return null;
  if (tags.BACON_QUESTS_ACTIVE === 1 && text === '本局对战中有任务和奖励！') {
    return { kind: 'enable-quests', event: 'match-initialization' };
  }
  if (text === '你没有伙伴按钮。在第4回合，选择一项任务，完成任务即可获得你的金色伙伴。') {
    return { kind: 'golden-buddy-quest', event: 'owner-turn-start', firstRound: 4 };
  }
  const rewards = /^(在每个回合开始时，从(\d+)个新的任务奖励中选择一个。)（第(\d+)回合解锁。）@\1$/.exec(text);
  return rewards ? { kind: 'recurring-quest-reward-choice', event: 'owner-turn-start',
    offerCount: Number(rewards[2]), firstRound: Number(rewards[3]) } : null;
}

function bindQuestRaceSlots(slotNumbers, printed, live) {
  return slotNumbers.map(slot => {
    const raceId = live ? live.current?.scriptSlots?.[slot - 1] : null;
    const race = Number.isSafeInteger(raceId) && raceId > 0 ? Race[raceId] ?? null : null;
    return { slot, value: race, basis: 'current-script-slot',
      printedDefault: Race[printed.scriptSlots?.[slot - 1]] ?? null };
  });
}

module.exports = { questRule, bindQuestRaceSlots };
