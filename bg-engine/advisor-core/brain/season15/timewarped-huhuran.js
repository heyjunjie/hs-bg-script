'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { currentTag } = require('../../data/current-visible-state');
const { active } = require('../../data/observed-values');
const { read } = require('../../data/current-script-slots');
const { cloneSharingLive } = require('../state-semantics');
const { isDeepStrictEqual: equal } = require('node:util');

const forms = new Map([['BG37_Giant_500', 1], ['BG37_Giant_500_G', 2]]);
const keywords = new Set(['DEATHRATTLE', 'RALLY', 'BACON_RALLY']);
const spellQualityKeys = ['TavernSpellAttackBuff', 'TavernSpellHealthBuff'];
const id = row => row.id ?? row.entityId;
const currentSolo = ctx => ctx.mode === 'solo'
  && (ctx.clientBuild ?? ctx.game?.clientBuild) === SEASON_15_BUILD;

function sourceBound(ctx, source, cardFor) {
  const fixed = seasonCardData(SEASON_15_BUILD).card(source.cardId), card = cardFor(source.cardId);
  return currentSolo(ctx) && forms.has(source.cardId) && source.tags.CONTROLLER === ctx.playerId
    && source.tags.ZONE === 'PLAY' && source.tags.CARDTYPE === 'MINION' && active(source)
    && card?.dbfId === fixed.dbfId && card.text === fixed.text;
}

function inspect(before, draft, candidate, cardFor) {
  const action = candidate.action;
  if (!currentSolo(before) || action?.kind !== 'play' || candidate.addBoard?.id !== action.entityId) return null;
  const held = before.hand.find(row => id(row) === action.entityId && row.cardId === action.cardId);
  if (held?.tags.ZONE !== 'HAND' || held.tags.CARDTYPE !== 'MINION' || held.tags.CONTROLLER !== before.playerId) return null;
  const target = draft.board.find(row => id(row) === id(held) && row.cardId === held.cardId);
  if (!target || !active(target)) return null;
  const sources = before.board.flatMap(source => {
    if (!forms.has(source.cardId) || !sourceBound(before, source, cardFor)
      || !draft.board.some(row => id(row) === id(source) && row.cardId === source.cardId && active(row))) return [];
    return [{ entityId: id(source), cardId: source.cardId, count: forms.get(source.cardId) }];
  });
  if (!sources.length) return null;
  const card = cardFor(target.cardId), seen = key => target.tags[key] === 1 && currentTag(target, key);
  const deathrattle = seen('DEATHRATTLE') || card?.mechanics?.includes('DEATHRATTLE') === true;
  const rally = seen('BACON_RALLY') || card?.mechanics?.includes('BACON_RALLY') === true;
  if (!deathrattle && !rally) return null;
  return { sources, target, deathrattle, rally };
}

function project(before, draft, candidate, { cards, random, forecastBudget }) {
  const cardFor = cardId => cards.getCard(cardId, false), binding = inspect(before, draft, candidate, cardFor);
  if (!binding) return null;
  const { target, sources, deathrattle, rally } = binding;
  const expected = { playerId: before.playerId, targetId: id(target), targetCardId: target.cardId, sources,
    triggers: [...(deathrattle ? ['DEATHRATTLE'] : []), ...(rally ? ['RALLY'] : [])] };
  const events = [], reasons = [];
  if (deathrattle && rally) return { expected, events, reasons: ['huhuran-deathrattle-rally-order-unobserved'] };

  const sdk = require('../sdk-end-turn'), replay = require('../rally-replay');
  const deathrattleQuality = require('../tavern-cast-parameters').deathrattleQuality;
  const payout = require('../activation-spell-payout');
  const quality = deathrattle && deathrattleQuality.binding(target, before.playerId, cardFor);
  const deity = deathrattle && /^BG36_318(?:_G)?$/.test(target.cardId)
    && require('../tavern-cast-parameters').inspect(target, before.playerId, cardFor)
    && require('../deity-state').deityReady(before.deity);
  const essence = deathrattle && payout.mysticEssenceBinding(target, before.playerId, cardFor);
  const tavernSpell = deathrattle && require('../../engine/adapters/engine-hand-arrival-adapter')
    .handlesRandomHandSpell(target.cardId, 'deathrattleSpawn');
  const blueWhelp = rally && /^BG33_924(?:_G)?$/.test(target.cardId);
  const spellHealth = blueWhelp ? read(target, 1).value : null;
  const currentQuality = blueWhelp && require('../global-info-state').select(draft);
  const spellQualityRally = blueWhelp && spellHealth !== null
    && spellQualityKeys.every(key => Number.isSafeInteger(currentQuality?.[key]));
  const bonker = rally && /^BG20_104(?:_G)?$/.test(target.cardId)
    && ['attack', 'health'].every(key => Number.isSafeInteger(draft.bloodGemStats?.[key]));
  const repeats = rally && replay.repeats(draft, cardFor);
  if (deathrattle && !quality && !deity && !essence && !tavernSpell
    || rally && (!(spellQualityRally || bonker) || !repeats))
    return { expected, events, reasons: ['huhuran-current-trigger-payload-unobserved'] };

  const working = cloneSharingLive(draft);
  for (const source of sources) {
    const provider = working.board.find(row => id(row) === source.entityId);
    const actor = working.board.find(row => id(row) === id(target));
    const options = deathrattle
      ? { primaryTavernSpell: { mode: 'recruit-deathrattle-replay', targetId: id(target), huhuranCount: source.count } }
      : { primaryRally: { count: source.count * repeats.count, spellHealth,
        globalKeys: spellQualityRally ? spellQualityKeys : [] } };
    const result = sdk.project(working, deathrattle ? provider : actor, { cards, random, forecastBudget,
      projectedOrder: true, ...options });
    if (result.status === 'random-branch') return result;
    if (result.status !== 'modeled') return { expected, events: [], reasons: [result.reason ?? 'huhuran-replay-unobserved'] };
    events.push(...result.events.map(event => ({ ...event, sourceEntityId: source.entityId, sourceCardId: source.cardId,
      trigger: deathrattle ? 'huhuran-deathrattle' : 'huhuran-rally' })));
    reasons.push(...(result.unpriced ?? []));
  }
  Object.assign(draft, working);
  return { expected, events, reasons };
}

function retain(frame, parents) {
  const played = parents.findLast(parent => parent.handMinionPlay && parent.type === 'PLAY' && parent.channel === 'PowerTaskList');
  if (!played || frame.owner !== played.owner || frame.type !== 'TRIGGER') return false;
  if (forms.has(frame.cardId)) return true;
  return frame.entityId === played.entityId && keywords.has(frame.triggerKeyword)
    && parents.some(parent => parent.type === 'TRIGGER' && forms.has(parent.cardId) && parent.owner === played.owner);
}

function capture(state, expected) {
  const ledger = state.parser.lifeResourceLedger();
  return { stamp: ledger.watermark(), line: state.parser.lineNumber,
    openFrameIds: ledger.frames.map(frame => frame.frameId), lost: ledger.lost,
    frames: structuredClone(ledger.identityFrames.filter(frame => frame.owner === expected.playerId
      && (forms.has(frame.cardId) || frame.entityId === expected.targetId))) };
}

function observe(expected, before, after) {
  if (!before || !after || after.lost || !equal([before.stamp.streamId, before.stamp.epoch], [after.stamp.streamId, after.stamp.epoch]))
    return null;
  const frames = after.frames.filter(frame => frame.completed && frame.line > before.line
    && frame.completedAtSource.line <= after.line && frame.channel === 'PowerTaskList');
  const roots = frames.filter(frame => frame.type === 'TRIGGER' && expected.sources.some(source =>
    source.entityId === frame.entityId && source.cardId === frame.cardId)
    && frame.parents.some(parent => parent.type === 'PLAY' && parent.entityId === expected.targetId
      && parent.cardId === expected.targetCardId && parent.owner === expected.playerId
      && parent.line > before.line && !after.openFrameIds.includes(parent.frameId)));
  const firings = frames.flatMap(frame => {
    if (frame.type !== 'TRIGGER' || frame.entityId !== expected.targetId || frame.cardId !== expected.targetCardId) return [];
    const root = roots.find(row => frame.parents.some(parent => parent.frameId === row.frameId));
    const trigger = frame.triggerKeyword === 'BACON_RALLY' ? 'RALLY' : frame.triggerKeyword;
    return root && expected.triggers.includes(trigger)
      ? [{ sourceEntityId: root.entityId, sourceCardId: root.cardId, trigger, frameId: frame.frameId }] : [];
  });
  return firings.length ? { status: 'confirmed-trigger-frames', targetId: expected.targetId, firings } : null;
}

module.exports = { forms, sourceBound, project, retain, capture, observe };
