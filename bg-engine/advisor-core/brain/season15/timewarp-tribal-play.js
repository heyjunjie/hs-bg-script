'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const slots = require('../../data/current-script-slots');
const { active } = require('../../data/observed-values');
const raceState = require('../../data/current-effective-races');
const outpourer = require('./outpourer-invocation');
const rules = {
  BG37_011: { race:'DRAGON', effect:'dragonstorm-rearm' },
  BG34_Giant_006: { race: 'ELEMENTAL', effect: 'self' },
  BG34_Giant_032: { race: 'ELEMENTAL', effect: 'shop' },
  BG34_PreMadeChamp_049: { race: 'MURLOC', effect: 'warband' },
  BG34_PreMadeChamp_065: { minTier: 4, effect: 'pirates' },
  BG34_PreMadeChamp_083: { race: 'UNDEAD', effect: 'undead' },
  BG37_Giant_815: { race: 'QUILBOAR', effect: 'blood-gems' },
  BG37_Giant_835: { race: 'ELEMENTAL', effect: outpourer.effectId },
  BG37_Giant_894: { typeless: true, effect: 'improve-deathrattle' },
};
const id = row => row.id ?? row.entityId;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const family = 'timewarp-tribal-play';
const ruleFor = cardId => rules[cardId?.replace(/_G$/, '')];
const isDeathrattleImprovement = cardId => ruleFor(cardId)?.effect === 'improve-deathrattle';
const isSovereign = cardId => ruleFor(cardId)?.effect === 'dragonstorm-rearm';
const isSource = source => source?.family === family;
const isGemReward = source => isSource(source) && source.effect === 'blood-gems';
const matchesRace = (races, race) => races.includes(race) || races.includes('ALL');
const pair = entity => [slots.read(entity, 1).value, slots.read(entity, 2).value];
const stats = entity => [entity.tags.ATK, entity.tags.HEALTH];
const boundary = reason => ({ status: 'observation_boundary', sources: [], reason });

function inspect(ctx, played, cards, { magnetic = false } = {}) {
  const none = { status: 'not-applicable', sources: [] };
  if (ctx.mode !== 'solo' || (ctx.clientBuild ?? ctx.game?.clientBuild) !== SEASON_15_BUILD || !played) return none;
  const owner = ctx.playerId;
  const season = seasonCardData(SEASON_15_BUILD);
  const cardFor = cardId => cards.getCard(cardId, false);
  const minion = played.tags.CARDTYPE === 'MINION';
  const listeners = ctx.board.filter(row => ruleFor(row.cardId) && active(row) && row.tags.CONTROLLER === owner);
  if (!listeners.length) return none;
  const sources = [];
  let playedRaces;
  for (const source of listeners) {
    const rule = ruleFor(source.cardId);
    if(rule.effect==='dragonstorm-rearm'&&source.tags.EXHAUSTED!==1)continue;
    if (rule.race || rule.typeless) {
      if (!minion) continue;
      playedRaces ??= raceState.read(played, ctx, cardFor)?.races;
      if (!playedRaces) return boundary('timewarp-play-type-unobserved');
      if (rule.typeless ? playedRaces.length !== 0 : !matchesRace(playedRaces, rule.race)) continue;
    } else {
      const card = cardFor(played.cardId), fixed = season.card(played.cardId);
      const tier = current.currentTag(played, 'TECH_LEVEL') && integer(played.tags.TECH_LEVEL)
        ? played.tags.TECH_LEVEL : fixed?.dbfId === card?.dbfId ? fixed?.techLevel : null;
      // Unranked cards do not satisfy a minimum Tavern tier.
      if (!(tier >= rule.minTier)) continue;
    }
    const card = cardFor(source.cardId), fixed = season.card(source.cardId);
    if (outpourer.isSource(rule)) {
      if (magnetic) continue;
      if (!current.visible(source, { types:['MINION'], zones:['PLAY'] }) || !fixed || card?.dbfId !== fixed.dbfId
        || card.text !== fixed.text) return boundary('timewarp-play-source-unobserved');
      sources.push({ family, effect:rule.effect, entityId:id(source), cardId:source.cardId, owner,
        repeats:source.cardId.endsWith('_G') ? 2 : 1,
        targets:[{ entityId:id(played), cardId:played.cardId, owner, zone:'BOARD' }] });
      continue;
    }
    const [attack, rawHealth] = pair(source), health = ['undead','dragonstorm-rearm'].includes(rule.effect) ? 0 : rawHealth;
    if (!current.visible(source, { types: ['MINION'], zones: ['PLAY'] }) || !fixed || card?.dbfId !== fixed.dbfId
      || card.text !== fixed.text || ![attack, health].every(integer)) return boundary('timewarp-play-source-unobserved');
    if (rule.effect === 'blood-gems' && (![ctx.bloodGemStats?.attack, ctx.bloodGemStats?.health, ctx.handMax].every(integer)
      || cardFor('BG20_GEM')?.dbfId !== 70136)) return boundary('timewarp-prophet-gem-strength-or-capacity-unobserved');

    const entering = minion && !magnetic ? [played] : [];
    let rows = [];
    if (rule.effect === 'self') rows = [source];
    if (rule.effect === 'shop') rows = ctx.shop.filter(row => row.tags.CARDTYPE === 'MINION');
    if (rule.effect === 'warband') rows = [...ctx.board, ...entering,
      ...ctx.hand.filter(row => id(row) !== id(played) && row.tags.CARDTYPE === 'MINION')];
    if (rule.effect === 'pirates') {
      const roster = [...ctx.board, ...entering].filter(row => !row.tags.DORMANT);
      const typed = roster.map(row => raceState.read(row, ctx, cardFor));
      if (typed.some(row => !row)) return boundary('timewarp-play-recipient-type-unobserved');
      rows = roster.filter((_, index) => matchesRace(typed[index].races, 'PIRATE'));
    }
    const targets = rows.filter(row => !row.tags.DORMANT).map(row => ({
      entityId: id(row), cardId: row.cardId, owner: row.tags.CONTROLLER,
      zone: rule.effect === 'shop' ? 'SHOP' : id(row) !== id(played) && row.tags.ZONE === 'HAND' ? 'HAND' : 'BOARD',
    }));
    sources.push({ family, effect: rule.effect, entityId: id(source), cardId: source.cardId, owner, attack, health, targets,
      repeats: rule.effect === 'pirates' && source.cardId.endsWith('_G') ? 2 : 1,
      ...(rule.effect === 'self' ? { step: fixed.scriptNums.slice(0, 2) } : {}),
      ...(rule.effect === 'blood-gems' ? { rewardCount: source.cardId.endsWith('_G') ? 2 : 1, rewardKind:'blood-gem',
        generatedCardId:'BG20_GEM', gemStats:ctx.bloodGemStats, handMax:ctx.handMax } : {}),
      ...(rule.typeless ? { step: source.timewarpDeathrattleStep ?? null } : {}) });
  }
  return sources.length ? { status: 'known', sources } : none;
}

function apply(draft, sources, { cards, random, triggerEntityId }) {
  const sdk = require('../sdk-end-turn');
  const shopLedger = require('../shop-race-buff-ledger');
  let reason = null;
  for (const row of sources) {
    const source = draft.board.find(entity => id(entity) === row.entityId && entity.cardId === row.cardId);
    if (!source) return 'timewarp-play-source-left-board';
    if (outpourer.isSource(row)) {
      const result = outpourer.project(draft, row, { cards, random, triggerEntityId });
      if (result?.status === 'random-branch') return result;
      reason ??= result;
      continue;
    }
    if (row.effect === 'dragonstorm-rearm') {
      source.tags={...source.tags,EXHAUSTED:0};
      const activated={...draft.flags?.activated};
      delete activated[row.entityId];
      draft.flags={...draft.flags,activated,sovereignRearms:{...draft.flags?.sovereignRearms,[row.entityId]:triggerEntityId}};
      continue;
    }
    const zones = { BOARD: draft.board, HAND: draft.hand, SHOP: draft.shop };
    const sequence = row.targets.map(target => ({ targetId: target.entityId, targetZone: target.zone, attack: row.attack, health: row.health }));
    if (row.targets.some(target => !zones[target.zone].some(entity => id(entity) === target.entityId
      && entity.cardId === target.cardId && entity.tags.CONTROLLER === target.owner))) return 'timewarp-play-recipient-changed';
    for (let repeat = 0; repeat < row.repeats; repeat++) {
      if (!sequence.length && row.effect !== 'undead' && !isGemReward(row)) continue;
      const result = sdk.project(draft, source, { cards, projectedOrder: true, random, primaryEndOnly: true,
        ...(row.effect === 'undead' ? { primaryUndeadAttack: { amount: row.attack, count: 1 } }
          : isGemReward(row) ? { primaryGeneratedGems: { targetId:row.entityId, count:row.rewardCount, gemStats:row.gemStats } }
          : { primaryStatSequence: sequence }) });
      if (result.status === 'random-branch') return result;
      if (result.status !== 'modeled' || result.unpriced?.length) return result.reason ?? result.unpriced?.[0] ?? 'timewarp-play-native-unobserved';
      draft.transitionEvents = [...(draft.transitionEvents ?? []), ...result.events.map(event => ({ ...event,
        sourceId: String(row.entityId), targetId: String(event.targetId), phase: 'recruit', lifetime: 'permanent',
        effectId: `${family}:${row.effect}:${triggerEntityId}`, benefit: event.attack + event.health,
        uncertainty: 'deterministic',
      }))];
    }
    if (row.effect === 'improve-deathrattle' && !row.step) {
      reason = 'timewarp-phalanx-growth-amount-unobserved';
    } else if (row.effect === 'self' || row.effect === 'improve-deathrattle') {
      const entity = draft.board.find(card => id(card) === row.entityId);
      const [attack, health] = [row.attack + row.step[0], row.health + row.step[1]];
      entity.tags = { ...entity.tags, TAG_SCRIPT_DATA_NUM_1: attack, TAG_SCRIPT_DATA_NUM_2: health };
      entity.scriptDataNum1 = attack;
      entity.scriptDataNum2 = health;
    }
    if (row.effect === 'shop') draft.shopRaceBuffs = shopLedger.plannedAllShop(draft.shopRaceBuffs, draft, row.entityId, row, row.cardId);
  }
  return reason;
}

const counterKeys = ['TAG_SCRIPT_DATA_NUM_1', 'TAG_SCRIPT_DATA_NUM_2'];
const observedSteps = new WeakMap();
function recordSovereignRearm(frames,entity,tag,prev,value,source){
  if(tag!=='EXHAUSTED'||prev!==1||value!==0||source?.channel!=='PowerTaskList'||entity.tags.ZONE!=='PLAY')return;
  const play=frames.findLast(frame=>frame.type==='PLAY'&&frame.channel==='PowerTaskList'&&frame.owner===entity.tags.CONTROLLER);
  if(!play)return;
  play.timewarpTribalPlay=true;
  (play.sovereignRearms??=[]).push({entityId:entity.id,cardId:entity.cardId,line:source.line});
}
function recordDeathrattleImprovement(frames, entity, tag, prev, value, source) {
  if (!counterKeys.includes(tag) || !integer(prev) || !integer(value) || value <= prev
    || source?.channel !== 'PowerTaskList' || entity.tags.ZONE !== 'PLAY') return;
  const play = frames.findLast(frame => frame.timewarpTribalPlay && frame.owner === entity.tags.CONTROLLER);
  if (play) (play.timewarpDeathrattleCounters ??= []).push({ entityId:entity.id, cardId:entity.cardId, tag, prev, value, line:source.line });
}

function improvementFromPlay(frames, play, source) {
  const trigger = frames.find(frame => frame.timewarpTribalTrigger && frame.completed && frame.entityId === source.entityId
    && frame.cardId === source.cardId && frame.owner === source.owner && frame.parents.some(parent => parent.frameId === play.frameId));
  if (!trigger) return null;
  const changes = play.timewarpDeathrattleCounters?.filter(row => row.entityId === source.entityId && row.cardId === source.cardId
    && row.line > trigger.line && row.line <= play.completedAtSource.line);
  const axisChanges = changes && counterKeys.map(key => changes.filter(row => row.tag === key));
  if (!axisChanges?.every(rows => rows.length && rows.every((row, index) => !index || row.prev === rows[index - 1].value))) return null;
  const before = axisChanges.map(rows => rows[0].prev), after = axisChanges.map(rows => rows.at(-1).value);
  return { before, after, step:after.map((value, axis) => value - before[axis]) };
}

function observedDeathrattleStep(state, entity) {
  const owner = state.humanPlayer()?.playerId;
  if (state.parser?.clientBuild !== SEASON_15_BUILD || state.parser.gameType !== 'GT_BATTLEGROUNDS'
    || entity.tags.CONTROLLER !== owner || entity.tags.ZONE !== 'PLAY') return null;
  const ledger = state.parser.lifeResourceLedger();
  if (ledger.lost) return null;
  let observations = observedSteps.get(ledger);
  if (!observations || observations.epoch !== ledger.epoch) {
    observations = { epoch:ledger.epoch, steps:new Map() };
    observedSteps.set(ledger, observations);
  }
  const source = { entityId:id(entity), cardId:entity.cardId, owner };
  const key = `${source.owner}:${source.entityId}:${source.cardId}`;
  const { identityFrames } = ledger;
  for (let index = identityFrames.length - 1; index >= 0; index--) {
    const play = identityFrames[index];
    if (!play.completed || play.owner !== owner || !play.timewarpDeathrattleCounters) continue;
    const proof = improvementFromPlay(identityFrames, play, source);
    if (proof) {
      observations.steps.set(key, proof.step);
      return proof.step;
    }
  }
  return observations.steps.get(key) ?? null;
}

function capture(state, action, cardFor) {
  const sources = action.playedCardGrowthExpected.sources.filter(isSource);
  const ids = new Set(sources.flatMap(row => [row.entityId, ...row.targets.map(target => target.entityId)]));
  const ledger = state.parser.lifeResourceLedger();
  const bodies = [...ids].map(entityId => state.entities.get(entityId)).filter(Boolean).map(entity => ({
    entityId: id(entity), cardId: entity.cardId, zone: entity.tags.ZONE, owner: entity.tags.CONTROLLER,
    stats: stats(entity), pair: pair(entity), exhausted:current.currentTag(entity,'EXHAUSTED')?entity.tags.EXHAUSTED:null,
  }));
  const owner = state.humanPlayer()?.playerId;
  const shop = !sources.some(row => row.effect === 'shop') ? [] : [...state.entities.values()].filter(entity => entity.cardId === 'BG_ShopBuff'
    && entity.tags.CONTROLLER === owner && entity.tags.ATTACHED === state.humanPlayer()?.entityId
    && current.visible(entity, { types: ['ENCHANTMENT'], zones: ['PLAY'] }))
    .map(entity => ({ entityId: id(entity), pair: pair(entity) }));
  const undead = sources.some(row => row.effect === 'undead') ? require('../undead-player-bonus').observe(state, cardFor) : null;
  const prophets = new Set(sources.filter(isGemReward).map(source=>source.entityId));
  const gems = !prophets.size ? [] : [...state.entities.values()].filter(entity=>prophets.has(entity.tags.CREATOR)
    &&['BG20_GEM','BG20_GEM_No_Impact'].includes(entity.cardId)&&current.currentTag(entity,'CREATOR')
    &&entity.tagSnapshot?.complete&&entity.tagSnapshot.channel==='PowerTaskList').map(entity=>({
      entityId:id(entity), cardId:entity.cardId, owner:entity.tags.CONTROLLER, creator:entity.tags.CREATOR, pair:pair(entity),
      line:entity.tagSnapshot.line, moves:structuredClone(entity.zoneTransitions??[]),
    }));
  const invocation = sources.some(outpourer.isSource);
  return { context: require('../spell-runtime-context').observedStamp(state), stream: ledger.streamId, epoch: ledger.epoch,
    lost: ledger.lost, line: state.parser.lineNumber, bodies, shop, undead, gems,
    frames: ledger.identityFrames.filter(frame => frame.timewarpTribalPlay || frame.timewarpTribalTrigger
      || frame.type==='POWER' && (prophets.size && frame.cardId==='BG20_GEM_No_Impact' || invocation && outpourer.isInvocation(frame.cardId))) };
}

function prophetReceipt(row,trigger,play,old,next,after){
  const had=new Set(old.gems.map(gem=>gem.entityId));
  const within=next.gems.filter(gem=>!had.has(gem.entityId)&&gem.owner===row.owner&&gem.creator===row.entityId
    &&gem.line>trigger.line&&gem.line<=trigger.completedAtSource.line);
  const arrivals=within.flatMap(gem=>{
    if(gem.cardId!=='BG20_GEM')return [];
    const move=gem.moves.find(move=>move.to==='HAND'&&move.channel==='PowerTaskList'
      &&move.causes?.some(cause=>cause.frameId===trigger.frameId));
    return move?[{entityId:gem.entityId,cardId:gem.cardId,arrivalLine:move.line}]:[];
  });
  const uses=within.filter(gem=>gem.cardId==='BG20_GEM_No_Impact'
    &&equal(gem.pair,[row.gemStats.attack,row.gemStats.health])&&next.frames.some(frame=>frame.completed
      &&frame.type==='POWER'&&frame.entityId===gem.entityId&&frame.cardId===gem.cardId&&frame.targetId===row.entityId
      &&frame.owner===row.owner&&frame.line>gem.line&&frame.completedAtSource?.line<=play.completedAtSource.line
      &&frame.parents.some(parent=>parent.frameId===trigger.frameId)));
  if(uses.length!==row.rewardCount||arrivals.length>row.rewardCount
    ||arrivals.length<row.rewardCount&&(after.handCards?.length??0)<row.handMax)return null;
  return { status:'confirmed-source-linked-gem-disposition-and-self-cast', sourceEntityId:row.entityId, sourceCardId:row.cardId, rewardObserved:arrivals.length>0,
    rewardIdentityKnown:arrivals.length>0, rewardDispositionKnown:true, generatedCardId:row.generatedCardId,
    arrivals,
    appliedGemEntityIds:uses.map(gem=>gem.entityId), context:next.context, trainingLabel:false };
}

function verify(sources, action, before, after) {
  if (!sources.length) return true;
  const old = before?.timewarpTribalPlay, next = after?.timewarpTribalPlay;
  if (!old || !next || old.lost || next.lost || old.stream !== next.stream || old.epoch !== next.epoch
    || !old.context || !equal(old.context, next.context)) return false;
  const closed = frame => frame.completed && frame.line > old.line && frame.completedAtSource?.line <= next.line;
  const play = next.frames.find(frame => frame.timewarpTribalPlay && closed(frame) && frame.entityId === action.entityId
    && frame.cardId === action.cardId && frame.owner === old.context.playerId);
  if (!play) return false;
  const gains = new Map();
  const shopGain = [0, 0];
  let undeadGain = 0;
  const deathrattle = [], prophetRecords = [], rearmed = [], invocations = [];
  for (const row of sources) {
    const own = proof => proof.bodies.find(body => body.entityId === row.entityId && body.cardId === row.cardId
      && body.owner === row.owner && body.zone === 'PLAY');
    const sourceBefore = own(old), sourceAfter = own(next);
    const trigger = next.frames.find(frame => frame.timewarpTribalTrigger && closed(frame) && frame.entityId === row.entityId
      && frame.cardId === row.cardId && frame.owner === row.owner && frame.parents.some(parent => parent.frameId === play.frameId));
    if(row.effect==='dragonstorm-rearm'){
      if(sourceBefore?.exhausted!==1||sourceAfter?.exhausted!==0||row.owner!==play.owner
        ||!play.sovereignRearms?.some(rearm=>rearm.entityId===row.entityId&&rearm.cardId===row.cardId))return false;
      rearmed.push({entityId:row.entityId,cardId:row.cardId});
      continue;
    }
    if (outpourer.isSource(row)) {
      const receipt = sourceBefore && sourceAfter && trigger && row.owner === play.owner
        && outpourer.observed(row, trigger, play, next.frames, closed);
      if (!receipt) return false;
      invocations.push({ entityId:row.entityId, cardId:row.cardId, targetId:play.entityId, casts:receipt });
      continue;
    }
    if (!sourceBefore || !sourceAfter || row.owner !== play.owner || sourceBefore.pair[0] !== row.attack
      || row.effect !== 'undead' && sourceBefore.pair[1] !== row.health || !trigger) return false;
    if (isGemReward(row)) {
      const receipt=prophetReceipt(row,trigger,play,old,next,after);
      if(!receipt)return false;
      prophetRecords.push({...receipt,action:{kind:action.kind,entityId:action.entityId,cardId:action.cardId}});
    }
    if (row.effect === 'self' && !equal(sourceAfter.pair, [row.attack + row.step[0], row.health + row.step[1]])) return false;
    if (row.effect === 'improve-deathrattle') {
      const improvement = improvementFromPlay(next.frames, play, row);
      if (!improvement || !equal(improvement.before, sourceBefore.pair) || !equal(improvement.after, sourceAfter.pair)
        || row.step && !equal(row.step, improvement.step)) return false;
      deathrattle.push({ entityId:row.entityId, cardId:row.cardId, ...improvement });
    }
    if (row.effect === 'shop') {
      shopGain[0] += row.attack;
      shopGain[1] += row.health;
    }
    if (row.effect === 'undead') undeadGain += row.attack;
    for (const target of row.targets) {
      const known = gains.get(target.entityId) ?? { ...target, delta: [0, 0] };
      known.delta[0] += row.repeats * row.attack;
      known.delta[1] += row.repeats * row.health;
      gains.set(target.entityId, known);
    }
  }
  if (shopGain.some(Boolean) && (old.shop.length > 1 || next.shop.length !== 1
    || old.shop[0] && old.shop[0].entityId !== next.shop[0].entityId
    || !shopGain.every((amount, axis) => integer(next.shop[0].pair[axis])
      && next.shop[0].pair[axis] === (old.shop.length ? old.shop[0].pair[axis] : 0) + amount))) return false;
  if (undeadGain && (!next.undead || old.undead && old.undead.auraEntityId !== next.undead.auraEntityId
    || next.undead.attack !== (old.undead?.attack ?? 0) + undeadGain)) return false;
  const settled = [...gains.values()].every(target => {
    const body = proof => proof.bodies.find(row => row.entityId === target.entityId && row.cardId === target.cardId && row.owner === target.owner);
    const prior = body(old), later = body(next);
    return prior && later && later.zone === (target.zone === 'HAND' ? 'HAND' : 'PLAY')
      && target.delta.every((amount, axis) => integer(prior.stats[axis]) && integer(later.stats[axis]) && later.stats[axis] >= prior.stats[axis] + amount);
  });
  if (settled && deathrattle.length) action.timewarpDeathrattleGrowthReceipt = { status:'confirmed', sources:deathrattle };
  if (settled && rearmed.length) action.sovereignRearmReceipt = { status:'confirmed', sources:rearmed };
  if (settled && invocations.length) action.timewarpInvocationReceipt = { status:'confirmed', sources:invocations };
  if (settled && prophetRecords.length) action.playedMinionResourceReceipt = { ...prophetRecords.at(-1), records:[
    ...(action.playedMinionResourceReceipt?.records??[]).filter(record=>!prophetRecords.some(row=>row.sourceEntityId===record.sourceEntityId)),
    ...prophetRecords] };
  return settled;
}

function validate(state, action, cardFor) {
  const ctx = require('../spell-runtime-context').fromState(state, cardFor);
  if (!ctx) return false;
  const played = ctx.hand.find(row => id(row) === action.entityId && row.cardId === action.cardId);
  return equal(inspect(ctx, played, { getCard: cardFor }, { magnetic: !!action.magneticExpected }).sources,
    action.playedCardGrowthExpected.sources.filter(isSource));
}

module.exports = { ruleFor, isSource, inspect, apply, capture, verify, validate,
  isGemReward, isDeathrattleImprovement, recordDeathrattleImprovement, observedDeathrattleStep, isSovereign, recordSovereignRearm };
