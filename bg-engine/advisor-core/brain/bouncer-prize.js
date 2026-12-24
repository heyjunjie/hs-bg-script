'use strict';

const BOUNCER = 'BGS_Treasures_026';
const { evaluateBoardValue } = require('./board-value');
const { forecastTargetedSpell } = require('./effect-transition');
const EFFECT = Object.freeze({ kind: 'double-friendly-health-and-taunt', duration: 'permanent' });
// Bouncer: https://hearthstone.blizzard.com/en-us/news/24242740
// Shared double-current-health rule, unchanged damage: https://www.hearthpwn.com/news/64-hearthstone-puzzle-2-blue-posts-extravaganza
// Applied to Bouncer here; its wounded-target natural live receipt remains unconfirmed.

function projectNative(ctx,spell,targetId,cardFor,cards){
 const profile=require('../data/effects').effectProfile(BOUNCER,{getCard:cardFor}),target=ctx.board.find(e=>e.id===targetId),
  reject=reason=>({status:'observation-boundary',reasons:[reason]});
 if(profile?.executionReady!==true||!knownRecipient(target,ctx.playerId))return reject('bouncer-native-source-or-recipient-unobserved');
 const next=require('./state-semantics').makeSearchState(ctx),r=require('./sdk-end-turn').project(next,spell,
  {cards,projectedOrder:true,primaryTavernSpell:{mode:'health-double-taunt',targetId}});
 if(r.status!=='modeled')return reject(r.reason??'bouncer-native-primary-unobserved');
 return {status:'deterministic',nextState:next,implementation:r.implementation,
  events:[...r.events.map(e=>({...e,kind:e.zone==='hand'?'permanent-hand-stats':e.zone==='shop'?'permanent-shop-stats':'permanent-stats',
   trigger:'bouncer-native-primary'})),...(!target.tags.TAUNT?[{kind:'permanent-keyword',targetId,keyword:'TAUNT'}]:[])]};
}

function knownRecipient(unit, controller) {
  return Number.isInteger(controller) && Number.isInteger(unit?.id)
    && !!unit.cardId && unit.tags?.CONTROLLER === controller
    && unit.tags.CARDTYPE === 'MINION' && unit.tags.ZONE === 'PLAY'
    && Number.isInteger(unit.tags.ZONE_POSITION) && unit.tags.ZONE_POSITION > 0
    && Number.isFinite(unit.tags.ATK) && unit.tags.ATK >= 0
    && Number.isFinite(unit.tags.HEALTH) && unit.tags.HEALTH > 0
    && Number.isSafeInteger(unit.tags.DAMAGE) && unit.tags.DAMAGE >= 0 && unit.tags.DAMAGE < unit.tags.HEALTH
    && Number.isSafeInteger(unit.tags.HEALTH * 2 - unit.tags.DAMAGE);
}

function chooseBouncerTarget({ targets, ctx, brain }) {
  if (brain.experiment?.bouncerBuff === false) return {
    target: null, supported: false, reason: '已关闭护馆保镖强化策略' };
  const board = ctx.board || [], before = evaluateBoardValue(board, ctx);
  const candidates = board.flatMap(unit => {
    if (!targets.includes(unit.id) || !knownRecipient(unit, ctx.playerId)) return [];
    const forecast = forecastTargetedSpell({ board }, EFFECT, unit.id);
    if (forecast.status !== 'deterministic') return [];
    const after = evaluateBoardValue(forecast.nextState.board, ctx);
    const boardDelta = after.total - before.total;
    const retentionValue = Math.max(0, before.total
      - evaluateBoardValue(board.filter(e => e.id !== unit.id), ctx).total);
    const text = String(brain.card(unit.cardId)?.text || '').replace(/<[^>]*>/g, '');
    const continuingEngine = unit.tags.SILENCED !== 1
      && /每当|回合结束|回合开始|在.{0,12}后/.test(text)
      && /其他|你的随从|友方|酒馆|铸币|法术/.test(text);
    // Ranking heuristic, not survival odds: new Taunt exposes a continuing
    // engine. Price that risk against its CURRENT marginal board contribution.
    // It remains a legal candidate, including when it is the only recipient.
    const exposureRisk = unit.tags.TAUNT ? 0
      : retentionValue * (continuingEngine ? 0.2 : 0.03);
    const value = boardDelta - exposureRisk;
    if (![boardDelta, exposureRisk, value].every(Number.isFinite)) return [];
    return [{ entityId: unit.id, cardId: unit.cardId, attackBefore: unit.tags.ATK,
      healthBefore: unit.tags.HEALTH, damageBefore: unit.tags.DAMAGE,
      minimumHealthAfter: unit.tags.HEALTH * 2 - unit.tags.DAMAGE,
      alreadyTaunt: !!unit.tags.TAUNT, continuingEngine, retentionValue,
      boardDelta, exposureRisk, value }];
  }).sort((a, b) => b.value - a.value || a.entityId - b.entityId);
  if (!candidates.length) return { target: null, supported: false,
    reason: '护馆保镖没有属性与归属可核实的合法友方场上目标',
    audit: { cardId: BOUNCER, policy: 'friendly-health-multiplier', candidates } };
  const best = candidates[0];
  return { target: best.entityId, supported: true,
    bouncerExpected: { targetEntityId: best.entityId, targetCardId: best.cardId,
      controller: ctx.playerId, attackBefore: best.attackBefore,
      healthBefore: best.healthBefore, damageBefore: best.damageBefore, minimumHealthAfter: best.minimumHealthAfter,
      tauntBefore: best.alreadyTaunt },
    audit: { cardId: BOUNCER, policy: 'friendly-health-multiplier',
      selectedTarget: best.entityId, value: best.value, candidates,
      valueBasis: 'current-board-delta-minus-new-taunt-exposure-heuristic',
      unknown: ['嘲讽目标的真实存活概率', '未建模的施法触发'] } };
}

function bouncerTargetStillValid(board, expected) {
  const unit = (board || []).find(e => e.id === expected?.targetEntityId);
  return !!expected && knownRecipient(unit, expected.controller)
    && unit.cardId === expected.targetCardId
    && Number.isFinite(expected.healthBefore) && expected.healthBefore > 0
    && Number.isSafeInteger(expected.damageBefore) && expected.damageBefore >= 0 && expected.damageBefore < expected.healthBefore
    && expected.minimumHealthAfter === expected.healthBefore * 2 - expected.damageBefore
    && Number.isFinite(expected.attackBefore) && expected.attackBefore >= 0
    && (expected.tauntBefore !== true || !!unit.tags.TAUNT)
    && unit.tags.DAMAGE === expected.damageBefore
    && unit.tags.HEALTH >= expected.healthBefore && unit.tags.ATK >= expected.attackBefore;
}

function verifyBouncerEffect(action, before, after) {
  const source = before?.entity, current = after?.entity;
  const a = before?.targetEntity, b = after?.targetEntity, expected = action.bouncerExpected,
    castCount = action.guideSpellExpected?.castCount ?? 1,
    minimumHealthAfter = a?.damage + (a?.health - a?.damage) * 2 ** castCount;
  const recipient = e => e?.id === action.target && !!e.cardId
    && e.cardType === 'MINION' && e.zone === 'PLAY' && e.controller === source?.controller
    && Number.isFinite(e.attack) && e.attack >= 0
    && Number.isFinite(e.health) && e.health > 0
    && Number.isSafeInteger(e.damage) && e.damage >= 0 && e.damage < e.health;
  const identity = !expected || expected.targetEntityId === action.target
    && expected.targetCardId === a?.cardId && expected.controller === a?.controller
    && Number.isFinite(expected.healthBefore) && expected.healthBefore > 0
    && Number.isSafeInteger(expected.damageBefore) && expected.damageBefore >= 0 && expected.damageBefore < expected.healthBefore
    && expected.minimumHealthAfter === expected.healthBefore * 2 - expected.damageBefore
    && Number.isFinite(expected.attackBefore) && expected.attackBefore >= 0
    && a?.damage === expected.damageBefore
    && a?.health >= expected.healthBefore && a?.attack >= expected.attackBefore;
  return source?.id === action.entityId && source.cardId === BOUNCER
    && source.cardType === 'SPELL' && source.zone === 'HAND' && Number.isInteger(source.controller)
    && before.handCards?.some(e => e.id === source.id && e.cardId === BOUNCER && e.cardType === 'SPELL')
    && before.boardStats?.[action.target] && after.boardStats?.[action.target]
    && current?.zone !== 'HAND' && !after.handCards?.some(e => e.id === action.entityId)
    && recipient(a) && recipient(b) && a.cardId === b.cardId && identity
    && Number.isSafeInteger(castCount) && castCount >= 1
    && Number.isSafeInteger(minimumHealthAfter) && b.health >= minimumHealthAfter && b.damage === a.damage
    && b.attack >= a.attack && b.taunt === true
    && Number.isFinite(before.gold) && Number.isFinite(after.gold)
    && after.gold >= 0 && after.gold >= before.gold ? 'confirmed' : 'unobserved';
}

module.exports = { BOUNCER, EFFECT, knownRecipient, chooseBouncerTarget,
  bouncerTargetStillValid, verifyBouncerEffect,projectNative };
