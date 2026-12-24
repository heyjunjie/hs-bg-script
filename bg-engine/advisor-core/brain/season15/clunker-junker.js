'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const activity = require('../../data/current-activity');

const IDS = new Set(['BG29_503', 'BG29_503_G']);
const supported = (ctx, id) => ctx?.mode === 'solo' && (ctx.clientBuild ?? ctx.game?.clientBuild) === SEASON_15_BUILD && IDS.has(id);
const currentDefinition = (id, cardFor) => {
  const card = cardFor(id), exact = seasonCardData(SEASON_15_BUILD).card(id);
  return exact && card?.id === id && card.dbfId === exact.dbfId && card.text === exact.text ? exact : null;
};
const hasMagnetic = tags => tags.MAGNETIC === 1 || tags.MODULAR === 1;
function recordResolutionTag(frame, entity, tag, prev, value, line) {
  const { tags } = entity;
  if (!hasMagnetic(tags) || tags.CONTROLLER !== frame.owner) return;
  if (tags.CARDTYPE === 'MINION' && tags.ZONE === 'SETASIDE' && tags.CREATOR === frame.entityId
    && tag === 'TAG_SCRIPT_DATA_NUM_1' && value === frame.targetId) {
    (frame.clunkerDonors ??= []).push({ entityId: entity.id, cardId: entity.cardId, creatorDbfId: tags.CREATOR_DBID, line });
  }
  if (tags.CARDTYPE === 'ENCHANTMENT' && tags.ZONE === 'PLAY' && tags.ATTACHED === frame.targetId
    && (tag === 'ZONE' && prev === 'SETASIDE' || ['TAG_SCRIPT_DATA_NUM_1', 'TAG_SCRIPT_DATA_NUM_2'].includes(tag))) {
    (frame.clunkerMarks ??= []).push({ entityId: entity.id, cardId: entity.cardId, creator: tags.CREATOR,
      creatorDbfId: tags.CREATOR_DBID, tag, prev, value, line });
  }
}

function magneticPayout(state, history, bound, selected, cardFor) {
  const selectedCard = currentDefinition(selected.cardId, cardFor), source = currentDefinition(bound.sourceCardId, cardFor);
  const markDbf = selectedCard?.enchantmentDbfId ?? selectedCard?.tags.UNKNOWN_2787;
  const mark = seasonCardData(SEASON_15_BUILD).card(markDbf);
  if (!mark || !source || mark.type !== 'Enchantment') return null;
  const match = frame => frame.type === 'POWER' && frame.cardId === bound.sourceCardId
    && frame.entityId === bound.sourceEntityId && frame.owner === bound.playerId && frame.targetId === bound.targetId;
  const resolution = state.entities.get(selected.id)?.zoneTransitions?.find(row => row.cardId === selected.cardId
    && row.channel === 'PowerTaskList' && row.from === 'SETASIDE' && row.to === 'REMOVEDFROMGAME'
    && row.line > history.authoritativeResultLine && row.causes?.some(match));
  if (!resolution) return null;
  const ledger = state.parser.lifeResourceLedger(), resolvedFrame = resolution.causes.findLast(match);
  const frame = [...ledger.frames, ...ledger.identityFrames].find(row => row.frameId === resolvedFrame.frameId);
  const inChoice = row => row.line > history.authoritativeResultLine && row.line < resolution.line;
  const donors = frame?.clunkerDonors?.filter(row => inChoice(row)
    && row.cardId === selected.cardId && row.creatorDbfId === source.dbfId) ?? [];
  if (donors.length !== 1) return null;
  const [donor] = donors;
  const marks = frame.clunkerMarks?.filter(row => inChoice(row) && row.line > donor.line && row.cardId === mark.id
    && row.creatorDbfId === selectedCard.dbfId) ?? [];
  const attachments = [...new Set(marks.map(row => row.entityId))].flatMap(entityId => {
    const rows = marks.filter(row => row.entityId === entityId), birth = rows.find(row => row.tag === 'ZONE');
    const slotChanges = rows.filter(row => row.tag !== 'ZONE');
    // Some donors stack into their existing enchantment. Its slots can carry
    // ability counters as well as stats, so keep the observed writes by slot.
    const applied = birth ? birth.creator === donor.entityId
      : slotChanges.some(row => Number.isSafeInteger(row.prev) && Number.isSafeInteger(row.value) && row.value > row.prev);
    return applied ? [{ entityId, cardId: mark.id, reused: !birth, slotChanges }] : [];
  });
  return attachments.length ? { donorEntityId: donor.entityId, frameId: frame.frameId, attachments } : null;
}

function bind(runtime,observedMagneticHosts,choices,selectionStages) {
  const hostFor = (ctx, target, cardFor) => observedMagneticHosts(ctx.board, ctx.playerId, { ctx, cardFor })
    .find(row => row.id === target);

  function inspect(ctx, action, cardFor) {
    if (action.kind !== 'play' || !supported(ctx, action.cardId)) return null;
    const context = runtime.stamp(ctx), source = ctx.hand.find(e => e.id === action.entityId && e.cardId === action.cardId);
    const host = hostFor(ctx, action.target, cardFor), card = source && currentDefinition(source.cardId, cardFor);
    if (!context || !source || !host || card?.type !== 'Minion' || !card.mechanics?.includes('BATTLECRY')
      || source.tags.CONTROLLER !== ctx.playerId || !current.visible(source, { zones: ['HAND'] })
      || activity.read(source, 'SILENCED').value !== false || activity.read(source, 'DORMANT').value !== false) return null;
    return { context, sourceId: source.id, targetId: host.id, targetCardId: host.cardId,
      choicesPerBattlecry: source.cardId === 'BG29_503_G' ? 2 : 1 };
  }

  function candidates({ brain, ctx, action, entity, durationMs }) {
    const cardFor = id => brain.card(id);
    return [...new Set(action.targets)].flatMap(target => {
      const bind = node => {
        const input = { ...action, cardId: entity.cardId, target, position: node.board.length };
        const expected = inspect(node, input, cardFor);
        return expected ? { ...input, clunkerJunkerExpected: expected, reason: '选择友方机械，按实际磁力发现结果继续' } : null;
      };
      const initial = bind(ctx);
      return initial ? [{ action: initial, actionForState: bind, validate: node => !!bind(node),
        addBoard: entity, handEntity: entity.id, cost: 0, durationMs, terminal: true,
        modelBoundary: 'clunker-junker-observed-magnetic-discover-required' }] : [];
    });
  }

  function validate(state, action, cardFor) {
    return !!action.clunkerJunkerExpected && equal(action.clunkerJunkerExpected, inspect(runtime.fromState(state, cardFor), action, cardFor));
  }

  function offer(state, choice, cardFor) {
    if (state.parser?.clientBuild !== SEASON_15_BUILD || state.parser.gameType !== 'GT_BATTLEGROUNDS'
      || !IDS.has(choice?.source) || choice.countMin !== 1 || choice.countMax !== 1) return null;
    const scope = choices.ownedRecruitChoiceScope(state, choice), source = state.entities.get(choice.sourceEntityId);
    if (!scope || source?.cardId !== choice.source || source.tags.CONTROLLER !== scope.playerId
      || !current.visible(source, { zones: ['PLAY'] }) || !currentDefinition(source.cardId, cardFor)) return null;
    const played = source.zoneTransitions?.findLast(row => row.cardId === source.cardId && row.from === 'HAND'
      && row.to === 'PLAY' && !row.initial && row.channel === 'PowerTaskList');
    const play = played?.causes.findLast(frame => frame.type === 'PLAY' && frame.cardId === source.cardId
      && frame.entityId === source.id && frame.owner === scope.playerId && frame.targetId != null);
    const ctx = play && runtime.fromState(state, cardFor), target = ctx && hostFor(ctx, play.targetId, cardFor);
    if (!target) return null;
    const { entities } = choices.captureChoiceOffer(state, cardFor, choice);
    if (new Set(entities.map(row => row.id)).size !== entities.length || !entities.every(row => {
      const card = currentDefinition(row.cardId, cardFor);
      return card?.type === 'Minion' && card.races?.some(race => ['MECH', 'ALL'].includes(race))
        && (card.mechanics?.includes('MAGNETIC') || hasMagnetic(state.entities.get(row.id)?.tags ?? {}));
    })) return null;
    return { ...scope, targetId: target.id, targetCardId: target.cardId, playLine: played.line,
      offers: entities.map(({ id, cardId }) => ({ id, cardId })) };
  }

  function selection(state, choice, cardFor) {
    const bound = offer(state, choice, cardFor);
    if (!bound) return null;
    const history = state.choiceHistory.get(choice.id) ?? choice;
    const stages = selectionStages(history, bound.sourceEntityId, bound.gameId, bound.turn, bound.playerId);
    const id = stages.authIds[0], selected = bound.offers.find(row => row.id === id);
    if (!selected || !stages.sent || !stages.authoritative || stages.sentIds.length !== 1 || stages.authIds.length !== 1
      || stages.sentIds[0] !== id) return { ...bound, status: 'choice-opened', selectionConfirmed: false, actualGainConfirmed: false };
    const magnetic = magneticPayout(state, history, bound, selected, cardFor);
    return { ...bound, status: magnetic ? 'attachment-observed' : 'selection-observed',
      selectionConfirmed: true, actualGainConfirmed: !!magnetic, selected, ...(magnetic ? { magnetic } : {}) };
  }
  return { IDS, supported, candidates, validate, offer, selection };
}

module.exports = { bind, IDS, recordResolutionTag };
