'use strict';

const { ownedRecruitChoiceScope, selectionStages } = require('../../bg-choice');
const { isDeepStrictEqual: equal } = require('node:util');
const { seasonCardData, isSeason15Build } = require('../../data/season-card-data');
const slots = require('../../data/current-script-slots');
const { currentTag, isHandPlayLocked } = require('../../data/current-visible-state');
const { timewarpStock, timewarpHandAwards, sequentialMinionDiscoveries } = require('../../data/season15-timewarp');
const mycologist = require('./timewarp-mycologist');
const STOCK_DISCOVERIES = new Map([
  ['BG37_Giant_899', 'minor'], ['BG37_Giant_899_G', 'minor'],
  ['BG37_Giant_893', 'major'], ['BG37_Giant_893_G', 'major'],
]);
const PRIZE_IDS = new Set(['BG37_Giant_897', 'BG37_Giant_897_G']);
const MAGNETIC_IDS = new Set(['BG37_Giant_533', 'BG37_Giant_533_G']);
const MATCHING_IDS = new Set(['BG37_Giant_911', 'BG37_Giant_911_G']);
const TEACHING_IDS = mycologist.IDS;
const extendedDiscovery = id => MAGNETIC_IDS.has(id) || MATCHING_IDS.has(id) || TEACHING_IDS.has(id);
const SECRECY = 'BG34_Treasure_625';
const SECRECY_TIER = 7;
const BEANSTALK = 'BG34_Treasure_301';
const BEANSTALK_TURNS = 1;
const REVELATION = 'BG34_Treasure_953';
const REVELATION_COSTS = sequentialMinionDiscoveries.get(REVELATION).chronumCosts;
const CORPSE = 'BG34_Treasure_937';
const CORPSE_MIN_TIER = 5;
const UPPER_TIER = 'BGS_Treasures_020';
const IDS = new Set(['BG37_Giant_232', 'BG37_Giant_232_G', SECRECY, BEANSTALK, CORPSE, UPPER_TIER,
  ...sequentialMinionDiscoveries.keys(), ...PRIZE_IDS, ...STOCK_DISCOVERIES.keys(), ...MAGNETIC_IDS, ...MATCHING_IDS, ...TEACHING_IDS]);

function gildedSource(source, owner) {
  const snapshot = source?.tagSnapshot, prior = snapshot?.changeRef;
  return source?.cardId === 'BG37_Giant_232_G' && source.tags.CARDTYPE === 'MINION'
    && source.tags.CONTROLLER === owner && source.tags.ZONE === 'PLAY'
    && snapshot?.kind === 'reveal-or-change' && snapshot.cardId === source.cardId && snapshot.complete
    && snapshot.visibility === 'public' && snapshot.channel === 'PowerTaskList'
    && prior?.cardId === 'BG37_Giant_232' && prior.controller === owner && prior.zone === 'PLAY'
    && currentTag(source, 'CARDTYPE') && source.tags.PREMIUM === 1 && currentTag(source, 'PREMIUM');
}

function readOffer(state, choice) {
  if (!IDS.has(choice?.source) || !isSeason15Build(state.parser.clientBuild)
    || state.parser.gameType !== 'GT_BATTLEGROUNDS') return null;
  const source = state.entities.get(choice.sourceEntityId);
  const extended = extendedDiscovery(choice.source), magnetic = MAGNETIC_IDS.has(choice.source);
  const matching = MATCHING_IDS.has(choice.source), teaching = TEACHING_IDS.has(choice.source);
  const limit = magnetic ? slots.read(source, 2).value : extended && choice.source.endsWith('_G') ? 2 : 1;
  const scope = ownedRecruitChoiceScope(state, choice, { maxSelections:limit });
  const secrecy = choice.source === SECRECY;
  const beanstalk = choice.source === BEANSTALK;
  const revelation = choice.source === REVELATION;
  const repeated = !revelation && sequentialMinionDiscoveries.get(choice.source);
  const corpse = choice.source === CORPSE;
  const upperTier = choice.source === UPPER_TIER;
  const sourceZones = secrecy || beanstalk || revelation || repeated || corpse || upperTier ? ['PLAY','GRAVEYARD','REMOVEDFROMGAME'] : ['PLAY'];
  if (!scope || source?.cardId !== choice.source || source.tags.CONTROLLER !== scope.playerId
    || !sourceZones.includes(source.tags.ZONE) || (extended || repeated || revelation ? choice.entityIds.length > 3 : choice.entityIds.length !== 3)
    || choice.countMax > choice.entityIds.length) return null;
  const edition = STOCK_DISCOVERIES.get(source.cardId);
  const build = state.parser.clientBuild;
  const season = seasonCardData(build), { records } = season.catalog;
  const tier = repeated ? (repeated.tier === 'tavern' ? state.snapshot().me?.hero?.tier : repeated.tier)
    : edition || beanstalk || revelation || corpse || extended ? null : secrecy ? SECRECY_TIER
    : upperTier ? records[choice.cardIds[0]]?.printed.tier : slots.read(source, 2).value;
  const creatorDbf = records[source.cardId].identity.dbfId;
  let chronumCost = null;
  let stockCards = beanstalk ? timewarpStock(build, 'major').filter(row => row.cost === 1 && row.status === 'official-listed')
    : edition ? timewarpHandAwards(build, edition, 2).filter(row => edition === 'major' || row.type === 'MINION') : null;
  if (revelation) {
    for (const cost of REVELATION_COSTS) {
      const pool = timewarpHandAwards(build, 'minor', cost).filter(row => row.type === 'MINION');
      if (!choice.cardIds.every(id => pool.some(row => row.cardId === id))) continue;
      chronumCost = cost;
      stockCards = pool;
      break;
    }
    if (chronumCost === null) return null;
  }
  const normalMinion = card => card?.printed.type === 'MINION' && card.identity.form === 'normal' && card.printed.tier > 0;
  const accepts = matching ? normalMinion
    : magnetic ? card => normalMinion(card) && card.printed.mechanics?.includes('MAGNETIC') && card.printed.races?.some(race => ['MECHANICAL','ALL'].includes(race))
    : teaching ? mycologist.acceptsSpellRecord
    : stockCards ? card => stockCards.some(row => row.cardId === card?.identity.cardId)
    : repeated ? card => normalMinion(card) && card.printed.tier === tier
      && card.availability.channels.minion && !card.availability.channels.duosExclusive
    : PRIZE_IDS.has(source.cardId) ? card => card?.printed.rawTags?.BATTLEGROUNDS_DARKMOON_PRIZE_TURN === tier
    : corpse ? card => card?.printed.type === 'MINION' && card.identity.form === 'normal'
      && card.printed.tier >= CORPSE_MIN_TIER && card.printed.mechanics?.includes('DEATHRATTLE')
    : upperTier ? card => card?.printed.type === 'MINION' && card.identity.form === 'normal'
      && Number.isInteger(tier) && tier >= 2 && tier <= 7 && card.printed.tier === tier
    : card => card?.printed.type === 'MINION' && card.identity.form === 'golden' && card.printed.tier === tier;
  const belongs = frame => frame.entityId === source.id && frame.cardId === source.cardId && frame.owner === scope.playerId;
  const offered = choice.entityIds.map((id, index) => {
    const cardId = choice.cardIds[index], card = records[cardId], entity = state.entities.get(id);
    if (!accepts(card)
      || entity?.cardId !== cardId || entity.tags.CONTROLLER !== scope.playerId || entity.tags.CREATOR !== source.id
      || entity.tags.CREATOR_DBID !== creatorDbf) return null;
    const birth = entity.zoneTransitions?.find(move => move.initial && move.channel === 'PowerTaskList' && move.to === 'SETASIDE'
      && move.cardId === cardId);
    const play = birth?.causes?.find(frame => frame.type === 'PLAY' && belongs(frame));
    const power = birth?.causes?.find(frame => frame.type === 'POWER' && belongs(frame));
    if (!play || !power || !state.parser.completedTaskLists.has(birth.taskListId)) return null;
    return { id, cardId, entity, play, power };
  });
  if (offered.some(row => !row)) return null;
  const { play, power } = offered[0];
  if (!offered.every(row => row.play.frameId === play.frameId && row.power.frameId === power.frameId)) return null;
  let target;
  if (matching) {
    const targetId=play.targetId||power.targetId;
    if (!targetId || play.targetId&&power.targetId&&play.targetId!==power.targetId) return null;
    const cardFor=id=>season.card(id), ctx=require('../spell-runtime-context').fromState(state,cardFor);
    const donor=ctx?.board.find(row=>row.id===targetId&&row.id!==source.id&&row.tags.CONTROLLER===scope.playerId);
    const races=donor&&require('../../data/current-effective-races').read(donor,ctx,cardFor)?.races;
    if (!races?.length || !offered.every(row=>{
      const offeredRaces=cardFor(row.cardId)?.races;
      return offeredRaces?.some(race=>race==='ALL'||races.includes('ALL')||races.includes(race));
    })) return null;
    target={targetId,targetCardId:donor.cardId,targetRaces:[...new Set(races)].sort()};
  }
  return { scope, tier, offered, play, power, ...(revelation ? { chronumCost } : {}), ...target };
}

function offer(state, choice) {
  const menu = readOffer(state, choice);
  const sequence = sequentialMinionDiscoveries.get(choice?.source);
  if (!menu || !sequence) return menu;
  const earlier = [...state.choiceHistory.values()].filter(previous => previous.sourceEntityId === choice.sourceEntityId
    && previous.offerLine < choice.offerLine).flatMap(previous => {
    const opening = readOffer(state, previous);
    return opening?.play.frameId === menu.play.frameId ? [{ previous, opening }] : [];
  });
  if (earlier.length >= sequence.count || sequence.chronumCosts && menu.chronumCost !== sequence.chronumCosts[earlier.length]) return null;
  const inOrder = earlier.every(({previous, opening}, index) => {
    const selected = selectionStages(previous, menu.scope.sourceEntityId, state.gameId, state.turn, menu.scope.playerId);
    return selected.sent && selected.authoritative && (!sequence.chronumCosts || opening.chronumCost === sequence.chronumCosts[index]);
  });
  return inOrder ? menu : null;
}

function beanstalkCopy(state, picked, choice, scope, power, directArrival) {
  if (directArrival) return { entity:picked.entity, arrival:directArrival };
  const applied = row => row.cardId === picked.cardId && row.channel === 'PowerTaskList'
    && row.from === 'SETASIDE' && row.causes?.some(frame => frame.frameId === power.frameId)
    && state.parser.completedTaskLists.has(row.taskListId);
  const retired = picked.entity.zoneTransitions?.find(row => applied(row) && row.to === 'GRAVEYARD');
  if (!retired) return null;
  const copies = [...state.entities.values()].flatMap(entity => {
    if (entity.cardId !== picked.cardId || entity.tags.CONTROLLER !== scope.playerId
      || entity.tags.CREATOR !== scope.sourceEntityId || entity.tags.CREATOR_DBID !== picked.entity.tags.CREATOR_DBID
      || entity.tags.COPIED_FROM_ENTITY_ID !== picked.id || !currentTag(entity, 'COPIED_FROM_ENTITY_ID')) return [];
    const copy = entity.tagSources?.COPIED_FROM_ENTITY_ID;
    const arrival = entity.zoneTransitions?.find(row => applied(row) && row.to === 'HAND' && row.line > retired.line);
    return arrival && copy?.channel === 'PowerTaskList' && copy.line > choice.offerLine && copy.line <= arrival.line
      ? [{ entity, arrival }] : [];
  });
  return copies.length === 1 ? copies[0] : null;
}

function choiceReceipt(state, choice, outcome) {
  const menu = offer(state, choice);
  if (!menu) return null;
  const { scope, play, power, offered, tier, chronumCost } = menu;
  const stages = selectionStages(choice, scope.sourceEntityId, state.gameId, state.turn, scope.playerId);
  if (extendedDiscovery(scope.sourceCardId)) {
    const selection=stages.sent && stages.authoritative ? stages.authIds : [];
    const teaching=TEACHING_IDS.has(scope.sourceCardId);
    const arrivals=selection.flatMap(id=>{
      const picked=offered.find(row=>row.id===id);
      const arrival=picked?.entity.zoneTransitions?.find(move=>move.cardId===picked.cardId && move.from==='SETASIDE'
        && move.to==='HAND' && move.channel==='PowerTaskList' && move.causes?.some(frame=>frame.frameId===power.frameId)
        && state.parser.completedTaskLists.has(move.taskListId));
      const award=teaching && picked ? mycologist.award(state,{scope,play,power,choice,picked})
        : arrival ? { entity:picked.entity, arrival } : null;
      return award ? [{ entityId:award.entity.id, cardId:award.entity.cardId, arrivalLine:award.arrival.line,
        ...(teaching ? { spellCardId:award.spellCardId, learnedSpellDbfId:award.learnedSpellDbfId } : {}) }] : [];
    });
    return { choiceId:choice.id, sourceEntityId:scope.sourceEntityId, sourceCardId:scope.sourceCardId, tier,
      frameId:play.frameId, playLine:play.line, selectionConfirmed:selection.length>0, selectedIds:selection,
      actualGainConfirmed:arrivals.length>0, arrivals, actorConfidence:outcome?.actorConfidence??'unknown',
      ...(arrivals.length===1 ? arrivals[0] : {}),
      ...(menu.targetId ? { targetId:menu.targetId, targetCardId:menu.targetCardId, targetRaces:menu.targetRaces } : {}) };
  }
  const picked = stages.sent && stages.authoritative && stages.authIds.length === 1
    ? offered.find(row => row.id === stages.authIds[0]) : null;
  const arrival = picked?.entity.zoneTransitions?.find(move => move.cardId === picked.cardId && move.from === 'SETASIDE'
    && move.to === 'HAND' && move.channel === 'PowerTaskList' && move.causes?.some(frame => frame.frameId === power.frameId)
    && state.parser.completedTaskLists.has(move.taskListId));
  const beanstalk = scope.sourceCardId === BEANSTALK;
  const payout = beanstalk && picked ? beanstalkCopy(state, picked, choice, scope, power, arrival)
    : arrival ? { entity:picked.entity, arrival } : null;
  const lock = beanstalk ? payout?.entity.tagSources?.LITERALLY_UNPLAYABLE : null;
  const lockConfirmed = lock?.channel === 'PowerTaskList' && lock.line > power.line && isHandPlayLocked(payout.entity);
  const corpse = scope.sourceCardId === CORPSE;
  const reborn = corpse ? payout?.entity.tagSources?.REBORN : null;
  const rebornConfirmed = reborn?.channel === 'PowerTaskList' && reborn.line > power.line
    && payout.entity.tags.REBORN === 1 && currentTag(payout.entity, 'REBORN');
  return { choiceId: choice.id, sourceEntityId: scope.sourceEntityId, sourceCardId: scope.sourceCardId, tier,
    frameId: play.frameId, playLine: play.line, selectionConfirmed: !!picked,
    actualGainConfirmed: !!payout && (!beanstalk || lockConfirmed) && (!corpse || rebornConfirmed),
    actorConfidence: outcome?.actorConfidence ?? 'unknown',
    ...(chronumCost === undefined ? {} : { chronumCost }),
    ...(payout ? { entityId: payout.entity.id, cardId: picked.cardId, arrivalLine: payout.arrival.line } : {}),
    ...(corpse ? { rebornConfirmed: !!rebornConfirmed, ...(rebornConfirmed ? { rebornLine: reborn.line } : {}) } : {}),
    ...(beanstalk ? { lockConfirmed, printedLockTurns: BEANSTALK_TURNS,
      ...(lockConfirmed ? { lockLine:lock.line, availableForDeployment:false } : {}) } : {}) };
}

function capture(state, expected) {
  const { parser } = state;
  const receipts = [...state.choiceHistory.values()].filter(choice => choice.sourceEntityId === expected.source.id
    && choice.source === expected.source.cardId).map(choice => choiceReceipt(state, choice)).filter(Boolean);
  const payment = require('../receipts/gold-payment').captureGoldPayment(state, { kind: 'activate', entityId: expected.source.id });
  payment.events = payment.events.filter(event => parser.completedTaskLists.has(event.taskListId));
  return { receipts, payment, ...(expected.capacity ? {handCount:state.handOf(expected.source.owner).length,
    pendingSource:state.pendingChoice?.sourceEntityId ?? null} : {}) };
}

function verify(expected, before, after, result) {
  const { receipts } = after.delivery;
  const opened = receipts.filter(receipt => receipt.playLine > before.line && receipt.tier === (expected.parameters.tier ?? null));
  if (!opened.length || !opened.every(row => row.frameId === opened[0].frameId)) return 'unobserved';
  const { frameId } = opened[0];
  const payment = require('../receipts/gold-payment').observedGoldPayment(before.delivery.payment, after.delivery.payment, expected);
  if (!payment || payment.paid > 0 && payment.frameId !== frameId) return 'unobserved';
  if (expected.targetRaces && opened.some(row=>row.targetId!==expected.target.id || row.targetCardId!==expected.target.cardId
    || !equal(row.targetRaces,expected.targetRaces))) return 'unobserved';
  Object.assign(result, { status: 'choice-open', inputConfirmed: true, frameId, goldPaid: payment.paid, choices: opened });
  if (extendedDiscovery(expected.source.cardId)) {
    const selections=opened.flatMap(row=>row.selectedIds), arrivals=opened.flatMap(row=>row.arrivals);
    result.arrivals=arrivals;
    if (new Set(selections).size!==expected.count || new Set(arrivals.map(row=>row.entityId)).size!==expected.count)
      return 'unobserved';
    Object.assign(result,{status:'primary-confirmed',primaryEffectConfirmed:true});
    return 'confirmed';
  }
  const rewards = opened.filter(receipt => receipt.actualGainConfirmed);
  const received = new Set(rewards.map(row => row.entityId)).size;
  if (opened.length !== expected.count || received !== expected.count) {
    if (!expected.capacity || received < expected.capacity.receivable || received >= expected.count ||
        after.delivery.handCount !== expected.capacity.handMax || after.delivery.pendingSource === expected.source.id ||
        opened.length > expected.count || !opened.every(row => row.selectionConfirmed) ||
        !after.frames.some(frame => frame.frameId === frameId && frame.completed && frame.completedAtSource?.channel === 'PowerTaskList')) {
      return 'unobserved';
    }
    Object.assign(result,{actualArrivals:received, unreceived:expected.count-received});
  }
  Object.assign(result, { status: 'primary-confirmed', primaryEffectConfirmed: true });
  return 'confirmed';
}

module.exports = { IDS, SECRECY, SECRECY_TIER, BEANSTALK, BEANSTALK_TURNS, REVELATION, REVELATION_COSTS, sequentialMinionDiscoveries, CORPSE, CORPSE_MIN_TIER, UPPER_TIER,
  gildedSource, offer, choiceReceipt, capture, verify };
