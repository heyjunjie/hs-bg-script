'use strict';
const _reqTripleReward = () => require('./triple-reward');
const { copyAcquisition, copyEligibility } = require('./copy-eligibility');
const LENS = 'BG35_MagicItem_817t';
const BOUNDARY = 'original-copy-arrival-requires-fresh-options';

// An original copy keeps the selected card FORM and printed rules. It does
// not copy that entity's enchantments, damage, silence or current large body.
function describeOriginal(unit, row, ctx, cards) {
  const t = unit?.tags, c = cards?.getCard?.(unit?.cardId, false);
  const owner = row === 'board' ? ctx.playerId : ctx.botPlayerId;
  if (!Number.isInteger(ctx.playerId) || !Number.isInteger(ctx.botPlayerId)
    || !Number.isInteger(unit?.id) || unit.id <= 0 || t?.CARDTYPE !== 'MINION'
    || t.ZONE !== 'PLAY' || t.CONTROLLER !== owner || !Number.isInteger(t.ZONE_POSITION) || t.ZONE_POSITION < 1
    || !Number.isInteger(t.TECH_LEVEL) || t.TECH_LEVEL < 1 || t.TECH_LEVEL > 3
    || c?.id !== unit.cardId || c.set !== 'Battlegrounds' || c.type !== 'Minion'
    || c.techLevel != null && (!Number.isInteger(c.techLevel) || c.techLevel < 1 || c.techLevel > 7)
    || !Number.isFinite(c.attack) || c.attack < 0
    || !Number.isFinite(c.health) || c.health <= 0
    || t.PREMIUM != null && Number(t.PREMIUM) !== (c.premium === true ? 1 : 0)) return null;
  return { targetEntityId: unit.id, targetCardId: unit.cardId, row, controller: owner,
    playerId: ctx.playerId, tier: t.TECH_LEVEL, copy: { cardId: c.id, attack: c.attack,
      health: c.health, tier: c.techLevel ?? null, premium: c.premium === true,
      mechanics: (c.mechanics || []).slice(), race: c.race || c.races?.[0] || null } };
}

function tripleFor(expected, ctx, cards) {
  if (expected.copy.premium) return null;
  // Price only the merge opportunity under the observed hero rule. The new
  // golden body's inherited stats and reward still need fresh observations.
  const owned = [...ctx.board, ...ctx.hand].filter(e => e.cardId === expected.copy.cardId
    && e.tags?.CARDTYPE === 'MINION' && e.tags.CONTROLLER === ctx.playerId
    && ['PLAY', 'HAND'].includes(e.tags.ZONE));
  const copy = copyAcquisition({ cardId: expected.copy.cardId }, { ...ctx, board: owned, hand: [] }, cards);
  if (!copy.completes) return null;
  const normal = cards.getCard(expected.copy.cardId, false);
  const golden = cards.getCard(normal.battlegroundsPremiumDbfId, false);
  const validGolden = golden?.set === 'Battlegrounds' && golden.type === 'Minion' && golden.premium === true
    && golden.dbfId === normal.battlegroundsPremiumDbfId && golden.battlegroundsNormalDbfId === normal.dbfId
    && Number.isFinite(golden.attack) && Number.isFinite(golden.health) && golden.health > 0;
  return { ownedIds: copy.ownedIds.sort((a, b) => a - b).slice(0, copy.requiredExisting),
    requiredExisting: copy.requiredExisting,
    goldenCardId: validGolden ? golden.id : null,
    printedGoldenStats: validGolden ? [golden.attack, golden.health] : null };
}

function originalEntity(expected, id) {
  const c = expected.copy;
  return { id, cardId: c.cardId, tags: { CARDTYPE: 'MINION', ZONE: 'HAND', CONTROLLER: expected.playerId,
    ATK: c.attack, HEALTH: c.health, DAMAGE: 0, ...(c.tier != null ? { TECH_LEVEL: c.tier } : {}), PREMIUM: c.premium ? 1 : 0,
    ...(c.race ? { CARDRACE: c.race } : {}), ...Object.fromEntries(c.mechanics.map(m => [m, 1])) } };
}

function chooseLensTarget({ targets, ctx, brain }) {
  const fail = reason => ({ target: null, supported: false, reason });
  if (brain.experiment?.originalMinionCopy === false) return fail('已关闭复映透镜复制策略');
  if (!Array.isArray(ctx.hand) || ctx.hand.length > 10) return fail('手牌数量或容量规则未知');
  if (!ctx.hand.some(e => e.cardId === LENS && e.tags?.CARDTYPE === 'SPELL'
    && e.tags.ZONE === 'HAND' && e.tags.CONTROLLER === ctx.playerId
    && (e.tags.COST == null || e.tags.COST === 0))) return fail('没有己方可确认的复映透镜手牌');
  const candidates = [];
  for (const row of ['board', 'shop']) for (const unit of ctx[row] || []) {
    if (!targets.includes(unit.id)) continue;
    const expected = describeOriginal(unit, row, ctx, brain.cards);
    if (!expected) continue;
    expected.triple = tripleFor(expected, ctx, brain.cards);
    if (!expected.triple && !expected.copy.premium) {
      const mixed = _reqTripleReward().mixedElementalAcquisition(originalEntity(expected, -unit.id), ctx, brain.cards);
      if (mixed) expected.mixedTriple = {
        eligibleIds: [...mixed.eligibleIds],
        requiredCopies: mixed.requiredCopies,
        reason: mixed.reason
      };
    }
    const original = originalEntity(expected, -unit.id);
    const printedValue = brain.cardValue({ ...original, tags: { ...original.tags,
      TECH_LEVEL: expected.copy.tier ?? expected.tier } }, ctx);
    if (!Number.isFinite(printedValue)) continue;
    // A guaranteed hand resource plus bounded printed/composition utility.
    // Triple opportunity is conditional, NOT discovered-card or combat value.
    const value = 0.18 + Math.min(0.8, Math.max(0, printedValue) * 0.4)
      + (expected.triple || expected.mixedTriple ? 1.3 : 0);
    candidates.push({ entityId: unit.id, cardId: unit.cardId, row,
      printedAttack: expected.copy.attack, printedHealth: expected.copy.health,
      printedValue, valuationTierBasis: expected.copy.tier == null ? 'observed-target-not-promised-copy-tier' : 'printed', value, expected });
  }
  candidates.sort((a, b) => b.value - a.value || a.entityId - b.entityId);
  if (!candidates.length) return fail('没有当前规则已知的合法等级3或以下复制目标');
  return { target: candidates[0].entityId, supported: true,
    originalCopyExpected: candidates[0].expected,
    audit: { cardId: LENS, policy: 'live-minion-original-copy', value: candidates[0].value,
      selectedTarget: candidates[0].entityId, candidates, boundary: BOUNDARY,
      uncertainty: 'heuristic-resource-ranking; original-arrival-and-triple-require-fresh-state' } };
}

function lensTargetStillValid(rows, expected) {
  const unit = rows.find(e => e.id === expected?.targetEntityId), t = unit?.tags;
  return !!expected && unit?.cardId === expected.targetCardId && t?.CARDTYPE === 'MINION'
    && t.ZONE === 'PLAY' && t.CONTROLLER === expected.controller && t.TECH_LEVEL === expected.tier
    && Number(t.PREMIUM || 0) === (expected.copy.premium ? 1 : 0)
    && Number.isInteger(t.ZONE_POSITION) && t.ZONE_POSITION > 0;
}

function lensCandidateValid(node, action, cards) {
  const expected = action.originalCopyExpected, source = node.hand.find(e => e.id === action.entityId);
  return node.hand.length <= 10 && source?.cardId === LENS && source.tags?.ZONE === 'HAND'
    && source.tags.CARDTYPE === 'SPELL' && source.tags.CONTROLLER === expected?.playerId
    && (source.tags.COST == null || source.tags.COST === 0)
    && lensTargetStillValid(expected.row === 'board' ? node.board : node.shop, expected)
    && (!expected.mixedTriple || !!_reqTripleReward().mixedElementalAcquisition(originalEntity(expected, -expected.targetEntityId), node, cards))
    && (!expected.triple || expected.triple.ownedIds.every(id => [...node.board, ...node.hand]
      .some(e => e.id === id && e.cardId === expected.targetCardId && e.tags.CONTROLLER === expected.playerId
        && e.tags.CARDTYPE === 'MINION' && ['PLAY', 'HAND'].includes(e.tags.ZONE)
        && copyEligibility(e,cards).eligible)));
}

function capture(state,action,cardFor){
  if(!(action.originalCopyExpected?.triple||action.originalCopyExpected?.mixedTriple)||typeof cardFor!=='function')return null;
  return {...require('./activation-spell-payout').captureArrivalInventory(state),
    generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor),
    identity:require('../life-resource-events').captureIdentityFrames(state,[])};
}

function verifyLensEffect(action, before, after) {
  const expected = action.originalCopyExpected, source = before?.entity, current = after?.entity;
  const a = before?.targetEntity, b = after?.targetEntity;
  if (!expected || action.target !== expected.targetEntityId || expected.tier < 1 || expected.tier > 3
    || source?.id !== action.entityId || source.cardId !== LENS || source.cardType !== 'SPELL'
    || source.zone !== 'HAND' || source.controller !== expected.playerId
    || !before.handCards?.some(e => e.id === source.id && e.cardId === LENS)
    || current?.zone === 'HAND' || after.handCards?.some(e => e.id === action.entityId)
    || a?.id !== action.target || a.cardId !== expected.targetCardId || a.cardType !== 'MINION'
    || a.controller !== expected.controller || a.zone !== 'PLAY' || a.tier !== expected.tier
    || Number(a.premium || 0) !== (expected.copy.premium ? 1 : 0)
    || !Number.isFinite(before.gold) || !Number.isFinite(after.gold) || after.gold < before.gold) return 'unobserved';
  const beforeIds = new Set((before.originalCopyRows || []).map(e => e.id));
  const arrived = (after.originalCopyRows || []).filter(e => !beforeIds.has(e.id) && e.zone === 'HAND'
    && e.controller === expected.playerId && e.cardType === 'MINION'
    && Number.isFinite(e.attack) && Number.isFinite(e.health));
  const unchanged = b?.id === a.id && b.cardId === a.cardId && b.controller === a.controller
    && b.zone === 'PLAY' && b.cardType === 'MINION';
  if (!expected.triple && !expected.mixedTriple && unchanged && arrived.some(e => e.cardId === expected.copy.cardId
    && Number(e.premium || 0) === (expected.copy.premium ? 1 : 0)
    && e.attack >= expected.copy.attack && e.health >= expected.copy.health)) return 'confirmed';
  const triple = expected.triple, mixed = expected.mixedTriple;
  if (triple) {
    if (!triple.goldenCardId || triple.ownedIds.length !== triple.requiredExisting
      || !triple.ownedIds.every(id => before.originalCopyRows?.some(e => e.id === id
        && e.cardId === expected.copy.cardId && e.controller === expected.playerId && Number(e.premium || 0) !== 1)
        && !after.originalCopyRows?.some(e => e.id === id))) return 'unobserved';
  } else if (!mixed || !Array.isArray(mixed.eligibleIds) || mixed.eligibleIds.filter(id => before.originalCopyRows?.some(e => e.id === id
    && e.controller === expected.playerId && Number(e.premium || 0) !== 1) && !after.originalCopyRows?.some(e => e.id === id)).length !== mixed.requiredCopies - 1) return 'unobserved';
  const p=before.originalCopyProof,q=after.originalCopyProof,identity=p?.identity,next=q?.identity;
  if(!p||!q||!identity||!next||identity.lost||next.lost
    ||identity.watermark.streamId!==next.watermark.streamId||identity.watermark.epoch!==next.watermark.epoch
    ||!require('node:util').isDeepStrictEqual(identity.context,next.context))return 'unobserved';
  const frame=f=>f.channel==='PowerTaskList'&&['PLAY','POWER'].includes(f.type)&&f.entityId===action.entityId
    &&f.cardId===LENS&&f.owner===expected.playerId&&f.frameId>identity.watermark.frameSequence;
  if(next.open.some(frame)||!next.frames.some(f=>frame(f)&&f.completed))return 'unobserved';
  const e={owner:expected.playerId,sourceEntityId:action.entityId,sourceCardId:LENS,
    heroCardId:p.generatedAcquisition?.heroCardId,requested:1,arrivals:1,handMax:p.handMax,
    handBefore:p.hand.map(e=>({id:e.id,cardId:e.cardId,cardType:e.tags.CARDTYPE,controller:e.tags.CONTROLLER,zone:e.tags.ZONE})).sort((a,b)=>a.id-b.id)},
    result=_reqTripleReward().verifyGeneratedAcquisition(e,p,q,before,after,{
      creatorIds:[action.entityId],acceptCard:row=>row.cardId===expected.copy.cardId,
      removedEntityId:action.entityId,receiptAction:action});
  return result.confirmed?'confirmed':'unobserved';
}

module.exports = { LENS, BOUNDARY, describeOriginal, originalEntity, chooseLensTarget,
  lensTargetStillValid, lensCandidateValid, verifyLensEffect,capture };
