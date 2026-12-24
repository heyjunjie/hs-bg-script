'use strict';

const { INVOCATIONS, invocationCard, primaryDefinitionMatches } = require('../tavern-spell-primary');
const pool = Object.keys(INVOCATIONS);
const effectId = 'random-elemental-invocation';
const isSource = source => source?.effect === effectId;

function project(draft, row, { cards, random, triggerEntityId }) {
  const target = draft.board.find(unit => (unit.id ?? unit.entityId) === triggerEntityId
    && unit.cardId === row.targets[0].cardId && unit.tags.CONTROLLER === row.owner && unit.tags.ZONE === 'PLAY');
  if (!target) return 'timewarp-invocation-original-recipient-unobserved';
  const cardFor = cardId => cards.getCard(cardId, false);
  const effects = require('../../data/effects');
  const transition = require('../effect-transition');
  const sdk = require('../sdk-end-turn');
  for (let index = 0; index < row.repeats; index++) {
    let choice;
    if (random) {
      if (random.choices?.length === random.offset) return { status:'random-branch', choiceCount:pool.length, probabilityKnown:false };
      choice = sdk.pickProjected(pool, random, { probabilityKnown:false });
    } else {
      choice = 'BG37_891'; // All four branches give at least Earth's printed stats.
    }
    const profile = effects.effectProfile(choice, cards);
    if (!profile?.executionReady || !primaryDefinitionMatches(choice, invocationCard(draft, choice)))
      return 'timewarp-invocation-definition-unbound';
    const { values } = require('../generated-tavern-cast').tavernQuality(draft);
    const attack = profile.effect.attack + values.TavernSpellAttackBuff;
    const health = profile.effect.health + values.TavernSpellHealthBuff;
    const spell = { id:`${effectId}:${row.entityId}:${triggerEntityId}:${index}`, cardId:choice, projectionOnly:true,
      tags:{ CONTROLLER:row.owner, CARDTYPE:'BATTLEGROUND_SPELL', ZONE:'PLAY' } };
    const effect = { ...profile.effect, attack, health, ...(random ? {} : { conditionalKeyword:undefined }) };
    const result = transition.forecastTargetedSpell(draft, effect, triggerEntityId, cardFor, spell, { cards });
    if (!result.nextState || result.status !== 'deterministic' && !result.knownPrefix)
      return result.reasons?.[0] ?? 'timewarp-invocation-primary-unobserved';
    Object.assign(draft, result.nextState, { transitionEvents:[...(draft.transitionEvents ?? []), ...result.events.map(event => ({
      ...event, sourceId:String(row.entityId), targetId:String(event.targetId), phase:'recruit',
      effectId:`${effectId}:${triggerEntityId}`, lifetime:event.lifetime ?? 'permanent',
      uncertainty:'conditional', ...(random ? { castCardId:choice } : { lowerBound:true,
        ...(event.primarySpellEffect ? { sourceCardId:row.cardId, sourceEntityId:row.entityId } : {}) }),
    }))] });
  }
  // Generated spell-cast listeners and the actual random spell require a new observation.
  return 'timewarp-invocation-generated-cast-observation-required';
}

function observed(row, trigger, play, frames, closed) {
  const casts = frames.filter(frame => frame.type === 'POWER' && closed(frame) && pool.includes(frame.cardId)
    && frame.targetId === play.entityId && frame.owner === row.owner
    && frame.parents.some(parent => parent.frameId === trigger.frameId));
  return casts.length === row.repeats ? casts.map(frame => ({ cardId:frame.cardId, entityId:frame.entityId })) : null;
}

module.exports = { effectId, isSource, project, observed, isInvocation:cardId => pool.includes(cardId) };
