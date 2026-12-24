'use strict';
const { isDeepStrictEqual: equal } = require('node:util');
const handUse = require('./hand-known-spells');
const runtime = require('./spell-runtime-context');
const shopLedger = require('./shop-race-buff-ledger');
const current = require('../data/current-visible-state');

function capture(state, action, cardFor, cards = null) {
  const input = runtime.fromState(state, cardFor);
  const binding = input && require('./spell-specialists').staffOfEnrichment.inspect(input, action, cardFor, cards);
  const expected = action.staffOfEnrichmentExpected;
  const use = handUse.captureHandUse(state, action, cardFor);
  // Only the Staff binding can vouch for this held source. The shared hand
  // proof still owns the real departure and closed source frame.
  use.handBound = !!binding;
  return { binding, use, ...captureCurrentEffect(state, expected, cardFor, input), optionsSeq: state.parser.options?.seq ?? null };
}

function captureCurrentEffect(state, expected, cardFor, input = runtime.fromState(state, cardFor)) {
  const shop = (input?.shop || []).flatMap(entity => {
    if (!expected.rows.some(row => row.entityId === entity.id && row.cardId === entity.cardId)
      || entity.tags.CONTROLLER !== input.botPlayerId || entity.tags.ZONE !== 'PLAY' || entity.tags.CARDTYPE !== 'MINION') return [];
    return [{
      entityId: entity.id,
      cardId: entity.cardId,
      owner: entity.tags.CONTROLLER,
      attack: current.currentTag(entity, 'ATK') ? entity.tags.ATK : null,
      health: current.currentTag(entity, 'HEALTH') ? entity.tags.HEALTH : null,
    }];
  });
  const installs = shopLedger.staffInstallations(state, expected.sourceEntityId, expected.owner, expected.context.turn);
  const closedFrames = state.parser.lifeResourceLedger().identityFrames;
  const installationFrames = installs.map(row => {
    const mark = state.entities.get(row.enchantmentEntityId);
    const move = mark?.zoneTransitions?.find(t => t.cardId === mark.cardId && t.channel === 'PowerTaskList' && t.to === 'PLAY'
      && t.line >= row.startLine && t.line <= row.endLine);
    const power = closedFrames.find(frame => frame.type === 'POWER' && frame.completed
      && frame.channel === 'PowerTaskList' && frame.frameId === row.sourceFrameId && frame.line === row.startLine
      && frame.completedAtSource?.channel === 'PowerTaskList' && frame.completedAtSource.line <= row.endLine);
    const causes = power ? [...power.parents, power] : move?.causes || [];
    return {
      markId: row.enchantmentEntityId,
      startLine: row.startLine,
      endLine: row.endLine,
      frames: causes.filter(f => f.entityId === expected.sourceEntityId && f.cardId === (expected.casterCardId ?? expected.sourceCardId) && f.owner === expected.owner),
    };
  });
  return { shop, installs: structuredClone(installs), installationFrames, watermark: state.parser.lineNumber };
}

function verify(action, before, after) {
  const expected = action.staffOfEnrichmentExpected;
  const prior = before.staffOfEnrichmentProof, next = after.staffOfEnrichmentProof;
  if (!expected || !equal(expected, prior?.binding) || !next) return false;
  let closedEffect = null;
  const closedPrimary = play => {
    if (!Number.isSafeInteger(prior.optionsSeq) || !(next.optionsSeq > prior.optionsSeq)) return false;
    for (const mark of next.installationFrames || []) {
      const power = mark.frames.find(f => f.type === 'POWER' && f.line === mark.startLine && f.line > play.line);
      if (!power || next.use.openFrameIds?.includes(power.frameId) || mark.endLine > next.use.line
        || !mark.frames.some(f => f.type === 'PLAY' && f.frameId === play.frameId && f.line === play.line)) continue;
      closedEffect = { playFrameId: play.frameId, powerFrameId: power.frameId, enchantmentEntityId: mark.markId, endLine: mark.endLine };
      return true;
    }
    return false;
  };
  if (!handUse.verifyHandUse(action, expected, prior.use, next.use, before, after, closedPrimary)) return false;
  action.staffOfEnrichmentReceipt = {
    ...currentEffectReceipt(expected, { ...prior, watermark: prior.use.line }, { ...next, watermark: next.use.line }),
    currentUseConfirmed: true,
    ...(closedEffect ? { closedEffect, optionsSeq: next.optionsSeq } : {}),
  };
  return action.staffOfEnrichmentReceipt.status === 'confirmed';
}

function currentEffectReceipt(expected, prior, next) {
  const recipients = expected.rows.map(row => {
    const observed = next.shop.find(e => e.entityId === row.entityId && e.cardId === row.cardId && e.owner === row.owner);
    const landed = Number.isSafeInteger(observed?.attack) && Number.isSafeInteger(observed?.health)
      && observed.attack >= row.before.attack + row.attack && observed.health >= row.before.health + row.health;
    return {
      entityId: row.entityId,
      cardId: row.cardId,
      before: row.before,
      expectedGain: { attack: row.attack, health: row.health },
      after: observed ? { attack: observed.attack, health: observed.health } : null,
      status: landed ? 'observed' : 'unobserved',
    };
  });
  const complete = recipients.every(row => row.status === 'observed');
  const marks = next.installs.filter(row => row.startLine > prior.watermark && row.endLine <= next.watermark
    && (row.installationContribution ?? row).attack === expected.attack
    && (row.installationContribution ?? row).health === expected.health && row.enchantmentEntityId != null);
  const enchantmentEntityIds = [...new Set(marks.flatMap(row => row.enchantmentEntityIds ?? [row.enchantmentEntityId]))];
  const completedCasts = new Set(marks.map(row => row.sourceFrameId ?? row.enchantmentEntityId)).size;
  const installationStatus = completedCasts >= expected.castCount ? 'observed' : completedCasts ? 'partial-observed' : 'unobserved';
  return {
    status: complete ? 'confirmed' : 'unobserved',
    sourceEntityId: expected.sourceEntityId,
    sourceCardId: expected.sourceCardId,
    ...(expected.casterCardId ? { casterCardId: expected.casterCardId } : {}),
    recipients,
    currentShopStatus: recipients.length ? (complete ? 'observed' : 'unobserved') : 'no-current-minions',
    installationStatus,
    observedCastCount: completedCasts,
    persistentEffectConfirmed: installationStatus === 'observed',
    enchantmentEntityIds,
    futureShopGainConfirmed: false,
  };
}

module.exports = { capture, verify, captureCurrentEffect, currentEffectReceipt };
