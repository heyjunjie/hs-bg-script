'use strict';
/**
 * 满手/满场的**诊断**模块（不产出动作、不拼计划、不造 proof）。
 *
 * 背景
 * ----
 * 一次对局的第 17/19 回合：场面 7 满、手牌 10 满、金币 9/10，
 * 助手输出「手牌已满，暂不买入新牌」空过。历史实现为了"能动"另写了一套
 * 法术→升本→卖过期的兜底，还自己拼 foundationProof 声称闭合——监督复核否决：
 *  - `validateClosedPrefix` 只校验传入数字自洽，假数据过了校验也不会变真；
 *  - 卖场上随从并不减手牌，法术的生成/退款/随机结果也没建模；
 *  - audit 转录里丢掉了 foundationProof，拿它拼可执行动作等于绕过主规划器的拒绝。
 *
 * 现在的职责只有一个：**说清楚为什么这一帧没动作**。
 * 满手满场的真正解法在主规划器里（候选生成 + transition + planTurn + 承诺门禁）：
 * 真实 r164 capture 已经能在满场时给出"卖 4344 → 上 5154"的闭合前缀，
 * 这里的诊断只负责把主规划器自己的证据（capacityRelief / operatingCycle /
 * pairSalePrechecks / foundationBlocked）翻译成人能读的原因，绝不产出可执行动作。
 */

const HAND_MAX = 10;
const BOARD_MAX = 7;

function handIsFull(snap) {
  const hand = snap?.me?.hand || [];
  return hand.length >= (snap?.capacityRules?.handMax??snap?.me?.handMax??HAND_MAX);
}

/**
 * @param {{snap:object, legal:object[], audit:object}} input
 * @returns {{declined:string[], capacity:object|null, cycle:object|null}|null}
 *   手牌没满时返回 null（这条诊断只对满手局面有意义）。
 */
function reliefDiagnosis({ snap, legal, audit } = {}) {
  if (!snap || !handIsFull(snap)) return null;
  const declined = [];
  const capacity = audit?.capacityRelief || null;
  const cycle = audit?.operatingCycle || null;
  const timerKnown = Number.isFinite(snap.recruitRemainingMs) && snap.recruitTimeAssumed !== true;

  if (!capacity && !cycle) declined.push('capacity-chain-no-evidence');
  for (const [source, record] of [['capacity-relief', capacity], ['operating-cycle', cycle]]) {
    if (!record) { declined.push(`${source}:absent`); continue; }
    if (record.available === false) declined.push(`${source}:no-closed-prefix`);
    if (record.searchStatus) declined.push(`${source}:${record.searchStatus}`);
    if (record.completion && record.completion.closed !== true) declined.push(`${source}:prefix-not-closed`);
    if (record.completion?.obligations?.length) declined.push(`${source}:obligations-open`);
  }
  for (const row of audit?.pairSalePrechecks || []) {
    // Older captures may contain a real root rejection. New pair-risk rows
    // are informational and must not be presented as a blocked action.
    if (row.reason === 'protected-pair') declined.push(`protected-pair:${row.cardId || row.entityId}`);
  }
  for (const reason of audit?.foundationBlocked || []) declined.push(`foundation:${reason}`);
  if (!timerKnown) declined.push('timer-unknown');
  const plays = (legal || []).filter(a => a?.kind === 'play');
  const sells = (legal || []).filter(a => a?.kind === 'sell');
  if (!plays.length && !sells.length) declined.push('no-play-or-sell-option');
  if ((snap.me?.board || []).length >= BOARD_MAX && handIsFull(snap)
    && !plays.length) declined.push('hand-full-board-full-no-playable-slot');
  if (plays.length && capacity?.available !== true && cycle?.available !== true) {
    // 有合法 play 但容量链没有正收益闭合前缀：这正是 V1/V2 门禁拦截的地方。
    declined.push('planner-blocked-v1-play-without-positive-v2-plan');
  }
  return { declined: [...new Set(declined)], capacity, cycle };
}

module.exports = { reliefDiagnosis, handIsFull, HAND_MAX, BOARD_MAX };
