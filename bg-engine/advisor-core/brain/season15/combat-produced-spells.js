'use strict';

const { copiedHandDeathrattle, fixedDeathrattleReward, season15FixedRallySpells,
  season15InvocationSources, season15InvocationSpells, season15SampledTavernSources } = require('../../engine/combat-resources');
const { SEASON_15_BUILD } = require('../../data/season-card-data');
const nextRecruit = require('../end-turn-known-spell-use');
const primary = require('./combat-produced-spell-primary');
const command = require('./command-elements-retained');
const { sameHand, unknownRetainedSlots } = require('./combat-recruit-hand');

const id = unit => unit.id ?? unit.entityId;
const integer = number => Number.isSafeInteger(number) && number >= 0;
const scope = 'retained combat spells, one projected recruit and one modeled end turn';
const targeted = cardId => season15InvocationSpells.has(cardId) || cardId === 'BG28_897';
const resource = cardId => nextRecruit.isCoin(cardId) || cardId===command.CARD_ID;
const usable = cardId => targeted(cardId) || resource(cardId) || !!primary.profile(cardId);

function supports(input) {
  const { clientBuild, battlegroundMode } = input.gameState;
  return clientBuild === SEASON_15_BUILD && battlegroundMode === 'solo'
    && input.playerBoard.board.some(({cardId,enchantments}) => season15InvocationSources.has(cardId)||season15SampledTavernSources.has(cardId)
      || usable(fixedDeathrattleReward(cardId, clientBuild)) || usable(season15FixedRallySpells.get(cardId.replace(/_G$/, '')))
      || enchantments?.some(copiedHandDeathrattle));
}

function sourceFor(row, recruit, quality) {
  const definition = row.printedSpell;
  if (!definition || !integer(definition.tavernBuyCost)) return null;
  const fixedSource = resource(row.cardId);
  if (!fixedSource && (definition.slots.length !== 2 || !definition.slots.every(integer))) return null;
  const [attack, health] = definition.slots;
  const { TavernSpellAttackBuff, TavernSpellHealthBuff } = quality.values;
  return { id:`combat-spell:${row.entityId}`, cardId:row.cardId, generated:true, projectionOnly:true,
    tags:{ CONTROLLER:recruit.playerId, ZONE:'HAND', CARDTYPE:'BATTLEGROUND_SPELL',
      COST:fixedSource?0:definition.tavernBuyCost,
      ...(!fixedSource?{TAG_SCRIPT_DATA_NUM_1:attack + TavernSpellAttackBuff,
        TAG_SCRIPT_DATA_NUM_2:health + TavernSpellHealthBuff}:{}) } };
}

function quote(recruit, arrivals, quality, assetUnit, cards, forecastBudget, retainedHand, endingHand) {
  const unpriced = new Set();
  const byId = new Map();
  const sources = arrivals.flatMap(row => {
    const source = sourceFor(row, recruit, quality);
    if (!source) {
      unpriced.add('combat-produced-spell-printed-parameters-unbound');
      return [];
    }
    byId.set(source.id, row);
    return [source];
  });
  if (!quality.known && sources.some(source=>!resource(source.cardId)))
    unpriced.add('combat-produced-spell-uses-known-quality-floor');
  // COST is the Tavern purchase price. Playing these owned spells spends zero gold.
  const kept = retainedHand?recruit.hand.filter(row=>retainedHand.originalEntityIds.includes(id(row))):recruit.hand;
  const opening = { ...recruit, hand:[...kept, ...sources] };
  const retainedSlots = retainedHand ? unknownRetainedSlots(endingHand,retainedHand,kept,sources.length) : null;
  const openingArrivals = retainedSlots!=null && retainedSlots>=0 && sources.some(source=>source.cardId===command.CARD_ID)
    ? require('../trinket-rule-value').openingHandCapacity(opening,{reservedArrivals:retainedSlots}) : null;
  const reservedSlots = retainedSlots == null ? null : retainedSlots+(openingArrivals?.reserved??0);
  const repeats = require('../end-turn-cycle').endTurnRepeatInfo(opening, cards).count;
  const cardFor = cardId => cards.getCard(cardId, false);
  const marks = require('../spell-runtime-context').season15HeldSpells();
  const valueBoard = board => {
    const projectedBoard = board.map(unit => {
      const projected = marks.endTurnMarks(unit).filter(mark => byId.has(mark.sourceTags?.CREATOR));
      if (!projected.length) return unit;
      const changes = marks.endTurnChanges(unit, projected, cardFor);
      if (!changes) return unit;
      const attack = changes.reduce((sum, event) => sum + event.attack, 0);
      const health = changes.reduce((sum, event) => sum + event.health, 0);
      return { ...unit, tags:{ ...unit.tags, ATK:unit.tags.ATK + repeats * attack, HEALTH:unit.tags.HEALTH + repeats * health } };
    });
    return require('../board-value').evaluateBoardTempo(projectedBoard, { ...opening, cards, projectEndTurn:false });
  };
  const readProfile = spell => {
    if (nextRecruit.isCoin(spell.cardId)) return {targetType:'none',effect:{kind:'gain-gold'}};
    if (spell.cardId===command.CARD_ID) return {targetType:'friendly-board',effect:{kind:'generate-elemental-invocations'}};
    if (targeted(spell.cardId)) return require('../guide-spell-growth').currentGuideProfile(spell, opening, { cards });
    const profile = primary.profile(spell.cardId);
    return profile ? { targetType:profile.targeted?'friendly-minion':'friendly-board', effect:{kind:profile.effect} } : null;
  };
  const projectUse = ({ state, spellId, targetId }) => {
    const source = state.hand.find(card => id(card) === spellId);
    const row = byId.get(source.id);
    if (nextRecruit.isCoin(source.cardId)) {
      const result = nextRecruit.projectUse({state,spellId,targetId},{cards,forecastBudget});
      return result.conditionalSource ? { ...result, conditionalSource:{...result.conditionalSource,
        producerEntityId:row.sourceEntityId,producerCardId:row.sourceCardId,castGoldCost:0,
        tavernBuyCost:row.printedSpell.tavernBuyCost} } : result;
    }
    if (source.cardId===command.CARD_ID) {
      if (reservedSlots==null||reservedSlots<0)
        return {status:'observation-boundary',reasons:['command-elements-retained-hand-unobserved']};
      const projected=command.project(state,source,cards,{reservedSlots});
      if (projected.status!=='modeled')return {status:'observation-boundary',reasons:[projected.reason]};
      if (projected.burned)return {status:'observation-boundary',reasons:projected.boundaries};
      const generated=projected.generated.map(child=>{
        const source=sourceFor({...child,entityId:child.id},state,quality);
        byId.set(child.id,{...row,printedSpell:child.printedSpell});
        return {...child,tags:{...child.tags,...source.tags,COST:0}};
      });
      let after={...projected.nextState,hand:projected.nextState.hand.map(card=>
        generated.find(child=>child.id===card.id)??card)};
      const result=nextRecruit.conditionalUse(after,generated,{
        cards,forecastBudget,valueBoard,projectUse,readProfile,recruit:after,arrivalTrigger:'command-elements-retained',
        onSettled:state=>{after=state;},
      },generated.map(child=>({trigger:'command-elements-retained',targetId:child.id,generatedCards:true})));
      return {status:'deterministic',nextState:after,conditionalSource:{
        producerEntityId:row.sourceEntityId,producerCardId:row.sourceCardId,castGoldCost:0,
        tavernBuyCost:row.printedSpell.tavernBuyCost,arrivals:projected.arrivals,
        invocations:result.uses,reservedOpeningSlots:openingArrivals?.reserved??0,
        unpriced:[...projected.boundaries,...result.unpriced],
      }};
    }
    const parameters = { producerEntityId:row.sourceEntityId, producerCardId:row.sourceCardId,
      castGoldCost:0, tavernBuyCost:row.printedSpell.tavernBuyCost, qualityKnown:quality.known,
      attack:source.tags.TAG_SCRIPT_DATA_NUM_1, health:source.tags.TAG_SCRIPT_DATA_NUM_2 };
    if (targeted(source.cardId)) {
      const profile = require('../guide-spell-growth').currentGuideProfile(source, state, { cards });
      if (!profile || profile.executionReady === false) return { status:'observation-boundary', reasons:['combat-produced-spell-current-primary-unbound'] };
      const result = require('../effect-transition').forecastTargetedSpell(state, profile.effect, targetId, cardFor, source, { cards });
      if (result.status !== 'deterministic' && !result.knownPrefix) return result;
      return { status:'deterministic', nextState:result.nextState, conditionalSource:{ ...parameters,
        keywords:result.events.filter(event => event.targetId === targetId && event.keyword).map(event => event.keyword),
        unpriced:['combat-produced-spell-cast-callbacks-unpriced',...(result.reasons??[])] } };
    }
    const projected = primary.project(state, source, targetId, cards);
    if (projected.status !== 'modeled') return { status:'observation-boundary', reasons:[projected.reason] };
    const delayed = projected.events.filter(event => event.timing === 'next-end-turn');
    if (delayed.length && !integer(repeats))
      return { status:'observation-boundary', reasons:['combat-produced-spell-end-turn-repeat-unbound'] };
    return { status:'deterministic', nextState:projected.nextState,
      conditionalSource:{ ...parameters, delayedRecipients:delayed.map(event => event.targetId),
        unpriced:['combat-produced-spell-cast-callbacks-unpriced',...(projected.boundaries??[])] } };
  };
  const use = nextRecruit.conditionalUse(opening, sources, {
    cards, forecastBudget, valueBoard, projectUse, readProfile,
    minimumUseValue:source=>nextRecruit.isCoin(source.cardId)?0:assetUnit*2,
    recruit:opening, arrivalTrigger:'combat-retained',
  }, sources.map(source => ({ trigger:'combat-retained', targetId:source.id, generatedCards:true })));
  return { ...use, value:use.value - assetUnit * use.uses.length,
    unpriced:[...unpriced,...use.unpriced], qualityKnown:quality.known };
}

function conditionalUse(context, cards, samples, qualityTrace, assetUnit, forecastBudget, retainedHands=[]) {
  const result = { value:0, opportunities:[], unpriced:[], scope, actualGainConfirmed:false, executionAuthority:false };
  const worlds = new Map();
  let unsupported = false;
  for (const [index, rows] of samples.entries()) {
    if (!rows?.length) continue;
    const spellRows = rows.filter(row => usable(row.cardId));
    unsupported ||= spellRows.length !== rows.length;
    if (!spellRows.length) continue;
    const gain = qualityTrace?.outcomes?.[index] ?? { attack:0, health:0 };
    const retainedHand=retainedHands[index];
    const key = JSON.stringify([gain.attack, gain.health,
      spellRows.map(({cardId,sourceEntityId,sourceCardId,printedSpell}) => [cardId,sourceEntityId,sourceCardId,printedSpell]),retainedHand]);
    const world = worlds.get(key) ?? { spellRows, gain, retainedHand, count:0 };
    world.count++;
    worlds.set(key, world);
  }
  if (unsupported) result.unpriced.push('combat-produced-spell-primary-unmodeled');
  if (!worlds.size) return result;
  if (!context || context.board.some(unit => !unit.tags))
    return { ...result, unpriced:[...result.unpriced,'combat-produced-spell-recruit-context-unbound'] };
  if (require('../quest-start-growth').readsOpeningHand(context))
    return { ...result, unpriced:[...result.unpriced,'combat-produced-spell-opening-hand-effects-unbound'] };
  const opening = nextRecruit.prepareRecruit(context, { cards, settleEconomy:false });
  if (opening.status !== 'modeled'||!sameHand(context,opening))
    return { ...result, unpriced:[...result.unpriced,'combat-produced-spell-recruit-effects-unbound'] };
  const baseQuality = require('../generated-tavern-cast').tavernQuality(opening.nextState);
  const needsGold=[...worlds.values()].some(({spellRows})=>spellRows.some(row=>nextRecruit.isCoin(row.cardId)));
  const recruitWithGold=needsGold?require('../scheduled-trinket-income').projectNextRecruitEconomy(opening.nextState,
    {cardFor:id=>cards.getCard(id,false)}):null;
  for (const { spellRows, gain, retainedHand, count } of worlds.values()) {
    const recruit=spellRows.some(row=>nextRecruit.isCoin(row.cardId))?recruitWithGold:opening.nextState;
    const quality = { known:baseQuality.known&&qualityTrace?.status!=='unmodeled', values:{
      TavernSpellAttackBuff:baseQuality.values.TavernSpellAttackBuff + gain.attack,
      TavernSpellHealthBuff:baseQuality.values.TavernSpellHealthBuff + gain.health } };
    const use = quote(recruit, spellRows, quality, assetUnit, cards, forecastBudget, retainedHand, context.hand);
    result.unpriced.push(...use.unpriced);
    if (!use.uses.length) continue;
    const probability = count / samples.length;
    result.value += probability * use.value;
    result.opportunities.push({ ...use, probability });
  }
  result.unpriced = [...new Set(result.unpriced)];
  return result;
}

module.exports = { supports, conditionalUse };
