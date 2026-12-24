'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const { SEASON_15_BUILD, isSeason15Build, seasonCardData } = require('../../data/season-card-data');
const { normalizeRace, matchesSelectedType } = require('../../data/race-alias');
const { turnLayerRule } = require('../../data/attachment-stat-rules');
const battlecruiser = require('./battlecruiser-offers');
const brannPrize = require('./brann-prize');
const chefTiers = [4, 5, 6];
const chefEffect = 'targeted-tier-hand-arrivals';
const recruitEffect = 'low-tier-hand-arrivals';
const nightmareEffect = 'sequential-tier-six-dark-gift-discovery';
const telescopeEffect = 'majority-dark-gift-discovery';
const evolutionEffect = 'chosen-tier-six-minion-evolution';
const conjurerEffect = 'same-tier-race-shop-transformation';
const rewardGoldEffect = 'current-recruit-gold';
const darkmoonPrizeEffect = 'darkmoon-prize-discovery';
const secrecyEffect = 'golden-tier-seven-discovery';
const beanstalkEffect = 'locked-major-timewarp-discovery';
const revelationEffect = 'sequential-minor-timewarp-discovery';
const multiTierEffect = 'sequential-tier-minion-discovery';
const corpseEffect = 'reborn-deathrattle-discovery';
const upperTierEffect = 'higher-tavern-tier-discovery';
const scheduledReturnEffect = 'scheduled-spell-return';
const scheduledReturnMarkers = new Map([
  ['BG34_Treasure_608', 'BG34_Treasure_608pe'],
  ['BG34_Treasure_609', 'BG34_Treasure_609pe'],
  ['BG34_Treasure_900', 'BG34_Treasure_900e'],
]);
const shopEvolutionEffect = 'higher-tier-shop-transformation';
const randomCastEffect = 'random-tavern-cast-observation';
const evolvingTavernCard = 'BGS_Treasures_006';
const sourcedDiscoveries = new Set([secrecyEffect, beanstalkEffect, revelationEffect, multiTierEffect, corpseEffect, upperTierEffect]);
const newRecruitEffect = 'permanent-all-shop-stats-and-stock-policy';
const statEffects = new Set(['shielded-minion-stats','targeted-and-murloc-stats',newRecruitEffect]);
const attachmentEffects = new Set(['dragon-end-turn-attachment','undead-deathrattle-attachment','targeted-end-turn-attachment']);
const endTurnSpellMarks = { BG37_311e: 'BG37_311', BG28_814e: 'BG28_814' };
const isEndTurnStatSpell = id => Object.values(endTurnSpellMarks).includes(id);
function projectSpellMarks(draft, { sourceId, spellDbfId, marker, recipients, pair, count = 1, copies = 1 }) {
  const units=recipients.map(recipient=>draft.board.find(unit=>unit.id===recipient.id&&unit.cardId===recipient.cardId
    &&unit.tags.CONTROLLER===recipient.owner));
  if(units.some(unit=>!unit))return false;
  for(const unit of units){
    const marks=Array.from({length:copies},(_,index)=>{
      const entityId=require('../planning-state').projectedEntityId(draft,`spell-attachment:${sourceId}:${unit.id}:${marker}:${index}`);
      return {entityId,cardId:marker,attachedEntityId:unit.id,originEntityId:sourceId,projectionOnly:true,
        sourceTags:{CARDTYPE:'ENCHANTMENT',ZONE:'PLAY',ATTACHED:unit.id,CONTROLLER:unit.tags.CONTROLLER,
          CREATOR:sourceId,CREATOR_DBID:spellDbfId,
          ...(pair?{TAG_SCRIPT_DATA_NUM_1:pair[0]*count,TAG_SCRIPT_DATA_NUM_2:pair[1]*count}:{})}};
    });
    unit.enchantments=[...(unit.enchantments??[]),...marks];
  }
  return true;
}
function createHeldTavernSpells({current,slots,races,runtime,projectStats,handPayout,resourcePlan,shopLedger,sourcedDiscover,heldGiftCast,evolution,economy,goldAfterUpgrade,darkmoonPrize}) {
  const { newRecruitStock } = shopLedger();
  const { SECRECY, SECRECY_TIER, BEANSTALK, BEANSTALK_TURNS, sequentialMinionDiscoveries, CORPSE, CORPSE_MIN_TIER, UPPER_TIER } = sourcedDiscover();
  const { cardId: darkmoonPrizeSpell, tier: darkmoonPrizeSpellTier } = darkmoonPrize;
  const rules = {
    [newRecruitStock.cardId]: { effect: newRecruitEffect, marker: newRecruitStock.markerId },
    BG37_311: { effect: 'dragon-end-turn-attachment', marker: 'BG37_311e', race: 'DRAGON' },
    BG28_814: { effect: 'targeted-end-turn-attachment', marker: 'BG28_814e' },
    BG33_817: { effect: 'shielded-minion-stats', statMarker: 'BG33_817e' },
    BG35_149: { effect: 'targeted-and-murloc-stats', qualityPair: true },
    BG37_320: { effect: 'player-beast-stat-aura', marker: 'BG34_Giant_362pe' },
    BG37_900: { effect: 'undead-deathrattle-attachment', marker: 'BG37_900e', race: 'UNDEAD' },
    BG37_901: { effect: randomCastEffect },
    BG34_Treasure_607: { effect: recruitEffect },
    BG34_Treasure_940: { effect: chefEffect },
    BG37_Giant_885: { effect: nightmareEffect },
    BG37_Giant_882: { effect: telescopeEffect },
    [brannPrize.CARD_ID]: { effect: brannPrize.EFFECT, marker: brannPrize.MARKER },
    BG34_Treasure_933: { effect: evolutionEffect },
    BG34_Giant_324t: { effect: conjurerEffect, producer: 'BG34_Giant_324' },
    BG34_Giant_324_Gt: { effect: conjurerEffect, producer: 'BG34_Giant_324_G' },
    BG37_Giant_880: { effect: rewardGoldEffect },
    BG34_Treasure_932: { effect: rewardGoldEffect, raisesCapacity: true },
    ...Object.fromEntries([...scheduledReturnMarkers].map(([cardId, marker]) => [cardId, { effect: scheduledReturnEffect, marker }])),
    [evolvingTavernCard]: { effect: shopEvolutionEffect },
    [darkmoonPrizeSpell]: { effect: darkmoonPrizeEffect },
    [SECRECY]: { effect: secrecyEffect },
    [BEANSTALK]: { effect: beanstalkEffect },
    ...Object.fromEntries([...sequentialMinionDiscoveries].map(([id, rule]) => [id, { effect:rule.chronumCosts ? revelationEffect : multiTierEffect, ...rule }])),
    [CORPSE]: { effect: corpseEffect },
    [UPPER_TIER]: { effect: upperTierEffect },
  };
  const supported = cardId => Object.hasOwn(rules, cardId) || battlecruiser.isBattlecruiserUpgrade(cardId);
  const integer = n => Number.isSafeInteger(n) && n >= 0;
  const spellType = kind => ['SPELL', 'BATTLEGROUND_SPELL'].includes(kind);
  const amountPair = e => [slots.read(e, 1).value, slots.read(e, 2).value];
  const identity = e => ({ id: e.id, cardId: e.cardId, owner: e.tags.CONTROLLER });

  function qualityRule(ctx, spell, cardFor) {
    const build = ctx.clientBuild ?? ctx.game?.clientBuild;
    if (ctx.mode !== 'solo' || !isSeason15Build(build) || !rules[spell.cardId]?.qualityPair) return null;
    const card = seasonCardData(build).card(spell.cardId), observed = cardFor(spell.cardId);
    const owner = spell.tags.ZONE === 'HAND' ? ctx.playerId : ctx.botPlayerId;
    return observed?.dbfId === card.dbfId && observed.text === card.text && spell.tags.CONTROLLER === owner
      && current.visible(spell, { types: ['BATTLEGROUND_SPELL'], zones: ['HAND','PLAY'] })
      ? { sourceText: card.text } : null;
  }

  function conjurerInput(ctx, spell, card, producer, target, cardFor) {
    const { CREATOR, CREATOR_DBID, COST } = spell.tags;
    if (spell.tags.CARDTYPE !== 'SPELL' || card.spellSchool !== 'SPELLCRAFT' || card.cost !== 0
      || COST != null && (COST !== 0 || !current.currentTag(spell, 'COST'))
      || !integer(CREATOR) || CREATOR === 0 || CREATOR_DBID !== producer.dbfId
      || producer.tags.BACON_SPELLCRAFT_ID !== card.dbfId
      || !['CREATOR', 'CREATOR_DBID'].every(tag => current.currentTag(spell, tag))) return null;
    const occupied = ctx.board.find(unit => unit.id === CREATOR);
    if (occupied && occupied.cardId !== producer.id) return null;
    const effective = races.read(target, ctx, cardFor);
    const race = effective?.races.length === 1 && normalizeRace(effective.races[0]);
    if (!race || race === 'ALL') return null;
    const shop = ctx.shop.filter(unit => unit.tags.CARDTYPE === 'MINION').map(unit => {
      const { ZONE_POSITION:position, TECH_LEVEL:tier } = unit.tags;
      if (unit.tags.CONTROLLER !== ctx.botPlayerId || !current.visible(unit, { types:['MINION'], zones:['PLAY'] })
        || !['ZONE_POSITION', 'TECH_LEVEL'].every(tag => current.currentTag(unit, tag))
        || !integer(position) || position === 0 || !integer(tier) || tier === 0) return null;
      return { ...identity(unit), position, tier };
    });
    return shop.length && shop.every(Boolean) ? { race, producerEntityId:CREATOR, producerCardId:producer.id, shop } : null;
  }

  function conjurerChanges(state, ctx, expected, cardFor) {
    return expected.conjurer.shop.flatMap(before => {
      const unit = ctx.shop.find(row => row.tags.ZONE_POSITION === before.position
        && row.tags.CARDTYPE === 'MINION' && row.tags.CONTROLLER === before.owner);
      const snapshot = unit?.tagSnapshot;
      if (!snapshot?.complete || snapshot.channel !== 'PowerTaskList' || snapshot.cardId !== unit.cardId
        || !current.visible(unit, { types:['MINION'], zones:['PLAY'] }) || unit.tags.TECH_LEVEL !== before.tier
        || !['ZONE_POSITION', 'TECH_LEVEL'].every(tag => current.currentTag(unit, tag))) return [];
      const printed = seasonCardData(SEASON_15_BUILD).catalog.records[unit.cardId]?.printed;
      const effective = races.read(unit, ctx, cardFor)?.races;
      if (printed?.type !== 'MINION' || printed.tier !== before.tier || !effective
        || !matchesSelectedType([expected.conjurer.race], effective)) return [];
      const result = { entityId:unit.id, beforeCardId:before.cardId, afterCardId:unit.cardId,
        position:before.position, tier:before.tier, line:snapshot.line };
      if (unit.id === before.id) {
        const prior = snapshot.changeRef;
        return prior?.cardId === before.cardId && prior.zone === 'PLAY'
          && prior.position === before.position && prior.controller === before.owner ? [result] : [];
      }

      // The live spell can replace the entity even when the resulting card ID is identical.
      const old = state.entities.get(before.id), replacement = state.entities.get(unit.id);
      if (old?.tags.ZONE !== 'REMOVEDFROMGAME' || replacement?.tags.CREATOR !== expected.source.id
        || !current.currentTag(replacement, 'CREATOR')) return [];
      const removed = old.zoneTransitions?.findLast(move => move.from === 'PLAY' && move.to === 'REMOVEDFROMGAME'
        && move.cardId === before.cardId && move.channel === 'PowerTaskList');
      const arrived = replacement.zoneTransitions?.findLast(move => move.from === 'SETASIDE' && move.to === 'PLAY'
        && move.cardId === unit.cardId && move.channel === 'PowerTaskList' && move.line >= snapshot.line);
      if (!removed || !arrived) return [];
      const frame = arrived.causes?.find(cause => cause.type === 'POWER' && cause.entityId === expected.source.id
        && removed.causes?.some(prior => prior.frameId === cause.frameId));
      return frame ? [{ ...result, beforeEntityId:before.id, replacementFrameId:frame.frameId }] : [];
    });
  }

  function binding(action, ctx, cardFor) {
    const isUpgrade = battlecruiser.isBattlecruiserUpgrade(action.cardId);
    const rule = isUpgrade ? { effect: battlecruiser.upgradeEffect } : rules[action.cardId], stamp = runtime.stamp(ctx);
    const build = ctx?.game?.clientBuild ?? ctx?.clientBuild;
    if (!rule || action.kind !== 'play' || !stamp || !isSeason15Build(build) || ctx.mode !== 'solo') return null;
    const season = seasonCardData(build), card = season.card(action.cardId), currentCard = cardFor(action.cardId);
    const spell = ctx.hand.find(e => e.id === action.entityId && e.cardId === action.cardId);
    if (currentCard?.dbfId !== card.dbfId || currentCard.text !== card.text || !spell
      || spell.tags.CONTROLLER !== ctx.playerId || !spellType(spell.tags.CARDTYPE)
      || !current.visible(spell, { zones: ['HAND'], types: ['SPELL', 'BATTLEGROUND_SPELL'] })) return null;
    if (isUpgrade) {
      const upgrade = battlecruiser.installation(ctx, spell, action.target);
      if (!upgrade) return null;
      const target = upgrade.hosts.find(host => host.id === action.target) ?? null;
      return { schemaVersion: 1, scope: 'season15-held-spell-primary; actual applied callback required',
        castContext: stamp, build, source: identity(spell), sourceDbfId: card.dbfId, target,
        effect: rule.effect, marker: upgrade.marker, recipients: upgrade.hosts, pair: upgrade.pair, upgrade };
    }
    if (rule.effect===brannPrize.EFFECT && (card.cost!==0 || spell.tags.CARDTYPE!=='SPELL'
      || spell.tags.COST!=null&&(spell.tags.COST!==0||!current.currentTag(spell,'COST')))) return null;

    const chef = rule.effect === chefEffect, recruit = rule.effect === recruitEffect;
    const nightmare = rule.effect === nightmareEffect, telescope = rule.effect === telescopeEffect;
    const evolve = rule.effect === evolutionEffect;
    const rewardGold = rule.effect === rewardGoldEffect, prize = rule.effect === darkmoonPrizeEffect;
    if (prize && (spell.tags.CARDTYPE !== 'SPELL' || currentCard.type !== card.type
      || card.cost !== 0 || card.scriptNums[0] !== darkmoonPrizeSpellTier
      || (spell.tags.COST != null && (spell.tags.COST !== 0 || !current.currentTag(spell, 'COST')))
      || (spell.tags.TAG_SCRIPT_DATA_NUM_1 != null && slots.read(spell, 1).value !== darkmoonPrizeSpellTier))) return null;
    const secrecy = rule.effect === secrecyEffect, beanstalk = rule.effect === beanstalkEffect;
    const upperTier = rule.effect === upperTierEffect;
    if (upperTier && (spell.tags.CARDTYPE !== 'SPELL' || card.cost !== 0
      || !Number.isInteger(ctx.tier) || ctx.tier < 1 || ctx.tier > 7
      || spell.tags.COST != null && (spell.tags.COST !== 0 || !current.currentTag(spell, 'COST')))) return null;
    const sourced = sourcedDiscoveries.has(rule.effect);
    const installsReturn = rule.effect === scheduledReturnEffect;
    const evolvesShop = rule.effect === shopEvolutionEffect;
    const repeated = rule.effect === multiTierEffect;
    const draws = rule.count ?? 1;
    const tier = repeated && rule.tier === 'tavern' ? ctx.tier : rule.tier;
    if (repeated && (!Number.isInteger(tier) || tier < 1 || tier > 7)) return null;
    // The end-turn arrival records its marker instead of emitting a COST=0 tag.
    const linkedFreeEvolution = evolvesShop && card.cost === 0 && !Object.hasOwn(spell.tags, 'COST')
      && spell.tagSnapshot?.complete === true && spell.tagSnapshot.channel === 'PowerTaskList'
      && spell.tags.CREATOR > 0 && current.currentTag(spell, 'CREATOR')
      && spell.tags.CREATOR_DBID === season.card(scheduledReturnMarkers.get('BG34_Treasure_900')).dbfId
      && current.currentTag(spell, 'CREATOR_DBID');
    if ((chef || recruit || nightmare || telescope || evolve || rewardGold || sourced && !upperTier || installsReturn || evolvesShop || rule.effect === newRecruitEffect)
      && !linkedFreeEvolution && (spell.tags.COST !== 0 || !current.currentTag(spell, 'COST'))) return null;
    const shopEvolution = evolvesShop ? evolutionOffers(ctx) : null;
    if (evolvesShop && !shopEvolution.some(offer => !offer.frozen)) return null;
    let scheduledArrival = null;
    if (installsReturn) {
      const marker = season.catalog.records[rule.marker];
      const returned = turnLayerRule(rule.marker, marker.identity, marker.printed)?.effects
        .find(effect => effect.operation === 'return-linked-card-to-hand');
      if (!returned) return null;
      scheduledArrival = {
        owner: ctx.playerId, sourceEntityId: spell.id, generatedCardId: returned.cardId, arrivals: 1,
        handBefore: ctx.hand.map(handPayout().handRow).sort((a, b) => a.id - b.id),
      };
    }
    const giftCount = nightmare ? 2 : telescope ? 1 : 0;
    const receivable = Math.min(draws, ctx.handMax - ctx.hand.length + 1);
    if (giftCount && (!integer(ctx.handMax) || ctx.hand.length - 1 + giftCount > ctx.handMax)
      || sourced && (!integer(ctx.handMax) || receivable < 1)) return null;
    const types = require('../minion-acquisition-native');
    const majority = telescope ? types.currentMajority(ctx,cardFor) : null;
    if (telescope && majority.status !== 'bound') return null;
    if (beanstalk && (card.scriptNums[0] !== BEANSTALK_TURNS
      || spell.tags.TAG_SCRIPT_DATA_NUM_1 != null && slots.read(spell, 1).value !== BEANSTALK_TURNS)) return null;
    const conjurer = rule.effect === conjurerEffect;
    const targeted = chef || evolve || conjurer || ['BG37_900', 'BG37_901', 'BG28_814','BG35_149'].includes(action.cardId);
    const target = targeted ? [...ctx.board, ...ctx.shop].find(e => e.id === action.target) : null;
    if (targeted !== (action.target != null) || targeted && (!target
      || !current.visible(target, { zones: ['PLAY'], types: ['MINION'] }) || target.tags.DORMANT === 1)) return null;
    const evolutionInput = evolve ? evolution().timewarpTarget(target, ctx) : null;
    if (evolve && !evolutionInput) return null;
    const conjurerProof = conjurer ? conjurerInput(ctx, spell, card, season.card(rule.producer), target, cardFor) : null;
    if (conjurer && !conjurerProof) return null;
    let resource;
    if (rewardGold) {
      const amount = slots.read(spell, 1).value;
      if (!integer(amount) || amount === 0 || !integer(ctx.goldCap) || !integer(ctx.gold)) return null;
      const capacityIncrease = rule.raisesCapacity ? amount : 0;
      const goldGain = goldAfterUpgrade(ctx.gold, 0, amount, ctx.goldCap + capacityIncrease) - ctx.gold;
      if (goldGain === 0 && capacityIncrease === 0) return null;
      resource = { amount, capacityIncrease, capacityBefore: ctx.goldCap, goldBefore: ctx.gold, goldGain };
    }
    let tierArrival;
    if (chef || recruit) {
      const tiers = chef ? chefTiers : [1, 2, 3];
      const effective = chef ? races.read(target, ctx, cardFor) : null;
      const space = ctx.handMax - ctx.hand.length + 1;
      if (!integer(ctx.handMax) || space < 1 || chef && !effective) return null;
      const exactType = !chef || effective.races.length === 1 && effective.races[0] !== 'ALL';
      const { handRow } = handPayout();
      tierArrival = { tiers, arrivals:Math.min(space, tiers.length),
        race: chef && exactType ? normalizeRace(effective.races[0]) : null,
        ...(!exactType ? { targetRaces:effective.races.map(normalizeRace) } : {}),
        handBefore: ctx.hand.map(handRow).sort((a, b) => a.id - b.id) };
    }
    const candidates = action.cardId === 'BG37_311' ? ctx.board : target && rule.race ? [target] : [];
    const recipients = [];
    for (const unit of candidates) {
      const types = races.read(unit, ctx, cardFor);
      if (!types) return null;
      if (types.races.includes(rule.race) || types.races.includes('ALL')) recipients.push(identity(unit));
    }
    if (rule.race && !recipients.length) return null;
    if (action.cardId==='BG28_814') {
      if(target.tags.CONTROLLER!==ctx.playerId) return null;
      recipients.push(identity(target));
    }
    if (action.cardId==='BG33_817') {
      for (const unit of ctx.board) {
        const value=unit.tags.DIVINE_SHIELD;
        if (value!=null && !current.currentTag(unit,'DIVINE_SHIELD')) return null;
        if ((value===true || integer(value)&&value>0) && unit.tags.DORMANT!==1) recipients.push(identity(unit));
      }
    }
    if (action.cardId==='BG35_149') {
      recipients.push(identity(target));
      for (const unit of ctx.board) {
        if (unit.tags.DORMANT===1) continue;
        const types=races.read(unit,ctx,cardFor);
        if(!types) return null;
        if(types.races.includes('MURLOC')||types.races.includes('ALL')) recipients.push(identity(unit));
      }
    }
    if (action.cardId==='BG33_817' && !recipients.length) return null;
    if (rule.effect === newRecruitEffect) {
      const shopMinions = ctx.shop.filter(unit => unit.tags.CARDTYPE === 'MINION');
      if (shopMinions.some(unit => unit.tags.CONTROLLER !== ctx.botPlayerId
        || !current.visible(unit, { types:['MINION'], zones:['PLAY'] })
        || !['ATK','HEALTH'].every(tag => current.currentTag(unit,tag) && integer(unit.tags[tag])))) return null;
      recipients.push(...shopMinions.map(identity));
    }
    const paired = rule.effect === newRecruitEffect || ['BG37_311', 'BG37_320','BG28_814','BG33_817','BG35_149'].includes(action.cardId);
    const pair = paired ? amountPair(spell) : null;
    const count = sourced ? draws : action.cardId === 'BG37_901' ? slots.read(spell, 1).value : null;
    if (pair && !pair.every(integer) || count !== null && (!integer(count) || count === 0)
      || action.cardId === 'BG37_901' && count === null) return null;
    const text = card.text.replace(/\{(\d+)\}/g, (placeholder, index) => (pair ?? [resource?.amount ?? count])[index] ?? placeholder);
    if ([spell.cardText, spell.tags.CARDTEXT].some(observed => observed != null && observed !== card.text && observed !== text)) return null;
    return { schemaVersion: 1, scope: 'season15-held-spell-primary; actual applied callback required', castContext: stamp,
      build, source: identity(spell), sourceDbfId: card.dbfId, target: target ? identity(target) : null,
      effect: rule.effect, marker: rule.marker ?? null, recipients, pair, count,
      ...(giftCount ? { giftDiscovery:{count:giftCount,...(majority?{races:types.possibleMajorityRaces(majority)}: {})} } : {}),
      ...(draws > 1 ? {capacity:{handMax:ctx.handMax,receivable}} : {}),
      ...(sourced ? { parameters:repeated ? { tier } : secrecy ? { tier:SECRECY_TIER } : beanstalk ? { lockTurns:BEANSTALK_TURNS }
        : rule.effect === corpseEffect ? { minTier:CORPSE_MIN_TIER }
        : upperTier ? { tier: Math.min(7, ctx.tier + 1) } : {}, cost:0 } : {}),
      ...(installsReturn ? { scheduledArrival } : {}),
      ...(evolvesShop ? { shopEvolution } : {}),
      ...(tierArrival ? { tierArrival } : {}), ...(evolutionInput ? { evolution: evolutionInput } : {}),
      ...(conjurerProof ? { conjurer:conjurerProof } : {}), ...(resource ? { resource } : {}) };
  }

  function evolutionOffers(ctx) {
    // Remember frozen slots for the receipt without forecasting what they become.
    return ctx.shop.filter(unit => unit.tags.CONTROLLER === ctx.botPlayerId
      && current.visible(unit, { zones: ['PLAY'], types: ['MINION', 'BATTLEGROUND_SPELL'] })
      && ['ZONE_POSITION', 'TECH_LEVEL'].every(key => current.currentTag(unit, key) && integer(unit.tags[key]))
      && unit.tags.ZONE_POSITION > 0 && unit.tags.TECH_LEVEL > 0 && unit.tags.TECH_LEVEL < 6)
      .map(unit => ({ ...identity(unit), slot: unit.tags.ZONE_POSITION, tier: unit.tags.TECH_LEVEL,
        type: unit.tags.CARDTYPE, frozen: unit.tags.FROZEN === 1 }));
  }

  function evolvedOffers(ctx, expected) {
    return ctx.shop.flatMap(unit => {
      const before = expected.find(row => row.slot === unit.tags.ZONE_POSITION
        && row.owner === unit.tags.CONTROLLER && row.type === unit.tags.CARDTYPE);
      const snapshot = unit.tagSnapshot;
      if (!before || unit.cardId === before.cardId || unit.tags.TECH_LEVEL !== before.tier + 1
        || !current.visible(unit, { zones: ['PLAY'], types: [before.type] })
        || !['ZONE_POSITION', 'TECH_LEVEL'].every(key => current.currentTag(unit, key))
        || !snapshot?.complete || snapshot.channel !== 'PowerTaskList' || snapshot.cardId !== unit.cardId) return [];
      const original = unit.id === before.id ? snapshot.changeRef?.cardId === before.cardId
        : !ctx.shop.some(row => row.id === before.id);
      return original ? [{ before, after: identity(unit), tier: unit.tags.TECH_LEVEL, line: snapshot.line }] : [];
    });
  }

  function buildCandidates({ brain, ctx, action, entity, durationMs }) {
    if (entity.cardId === evolvingTavernCard && ctx.retainedShopOffer) return [];
    const targets = action.targets?.length ? [...new Set(action.targets)] : [null];
    return targets.flatMap(target => {
      const input = { ...action, cardId: entity.cardId, target,
        spellSource: [darkmoonPrizeSpell, evolvingTavernCard, UPPER_TIER, brannPrize.CARD_ID].includes(entity.cardId)
          || rules[entity.cardId]?.producer || battlecruiser.isBattlecruiserUpgrade(entity.cardId) ? 'ordinary' : 'tavern' };
      const resolve = node => {
        const bound = binding(input, node, id => brain.card(id));
        return bound ? { ...input, terminalCastExpected: bound, seasonHeldSpellExpected: bound,
          ...(bound.effect === randomCastEffect ? { reason: `随机施放${bound.count}个酒馆法术，实际到账后重算` } : {}),
          ...(bound.effect === upperTierEffect ? { reason: `发现${bound.parameters.tier}本随从，看到实际选项后重算` } : {}),
          ...(bound.effect === brannPrize.EFFECT ? { reason: '施放布莱恩的好戏，比较本回合能兑现的额外战吼' } : {}),
        } : null;
      };
      const bound = resolve(ctx);
      const proof = bound?.seasonHeldSpellExpected;
      const effect = proof?.effect;
      if (effect===brannPrize.EFFECT) return [{
        action:bound,
        actionForState:resolve,validate:node=>!!resolve(node),handEntity:entity.id,cost:0,durationMs,terminal:false,
        apply(draft){brannPrize.install(draft,entity.id);},
      }];
      const reward = proof?.resource;
      const tierArrival = proof?.tierArrival;
      const scheduledArrival = proof?.scheduledArrival;
      const projects = statEffects.has(effect) || proof?.upgrade?.pair != null;
      const endTurnBuff = proof && Object.hasOwn(endTurnSpellMarks, proof.marker);
      const ritual = effect === 'undead-deathrattle-attachment';
      const combatKnownBeforeReceipt = endTurnBuff || ritual || statEffects.has(effect) && effect !== newRecruitEffect;
      const boardBuff = projects && proof.recipients.some(row => row.owner === ctx.playerId);
      const spellOption = effect === shopEvolutionEffect || scheduledArrival?.generatedCardId === evolvingTavernCard
        ? resourcePlan().refreshPriors['refresh-with-higher-tier-minions']
        : scheduledArrival ? resourcePlan().generatedResourceValue('generate-random-tavern-spell', ctx, 1).quantityValue
          : effect === randomCastEffect && proof.target.owner === ctx.playerId
            ? resourcePlan().randomSpellCastOpportunity(proof.count) : 0;
      const variableTier = effect === upperTierEffect || effect === multiTierEffect && sequentialMinionDiscoveries.get(entity.cardId).tier === 'tavern';
      const discoveryTier = effect === nightmareEffect ? 6 : effect === secrecyEffect ? SECRECY_TIER
        : effect === corpseEffect ? CORPSE_MIN_TIER : variableTier || effect === multiTierEffect ? proof.parameters.tier : null;
      const discoveryUtility = tier => 2 * resourcePlan().discoverPrior('discover-current-tier-minion', tier);
      const sequentialValue = (value, node) => value.parameters.tier
        ? value.capacity.receivable * resourcePlan().discoverPrior('discover-current-tier-minion', value.parameters.tier)
        : resourcePlan().generatedResourceValue('generate-coupled-random-minions',node,value.capacity.receivable).quantityValue;
      const utility = proof?.capacity ? sequentialValue(proof,ctx) : discoveryTier !== null ? discoveryUtility(discoveryTier)
        : effect === telescopeEffect ? resourcePlan().discoverPrior('discover-current-tribe-minion')
        : tierArrival && !tierArrival.targetRaces
          ? resourcePlan().generatedResourceValue('generate-coupled-random-minions', ctx, tierArrival.arrivals).quantityValue : 0;
      return bound ? [{ action: bound, actionForState: resolve, validate: node => !!resolve(node),
        ...(combatKnownBeforeReceipt ? { combatKnownBeforeReceipt: true } : {}),
        ...(boardBuff ? { ownedSpellAssessment: true } : {}),
        ...(proof?.upgrade ? { informationSearch: true } : {}),
        ...(projects || endTurnBuff || ritual ? {apply(draft,node){
          const proof=resolve(node)?.seasonHeldSpellExpected;
          if(!proof)return false;
          if (endTurnBuff || ritual) {
            return projectSpellMarks(draft,{sourceId:proof.source.id,spellDbfId:proof.sourceDbfId,
              marker:proof.marker,recipients:proof.recipients,pair:proof.pair});
          }
          const [attack,health]=proof.pair;
          const source=node.hand.find(row=>row.id===entity.id);
          const steps=proof.recipients.map(row=>({targetId:row.id,targetZone:row.owner===node.playerId?'BOARD':'SHOP',attack,health}));
          if (steps.length && !projectStats(draft,source,steps,brain.cards)) return false;
          if (effect === newRecruitEffect) {
            const shop = shopLedger().plannedAllShop(draft.shopRaceBuffs,draft,source.id,{ attack, health },source.cardId);
            draft.shopRaceBuffs = { ...shop, stockPolicy: shop.stockPolicy ?? { status:'planned-installation',
              count:newRecruitStock.count, sources:[{ sourceEntityId:source.id }] } };
          }
          return true;
        }} : {}),
        ...(spellOption ? { apply(draft) {
          draft.flags.recruitOptionValue = (draft.flags.recruitOptionValue || 0) + spellOption;
        } } : {}),
        ...(reward ? { gainGold: reward.goldGain } : {}),
        ...(reward?.capacityIncrease ? { investment: economy().capacityInvestment(ctx,
          { amount: reward.capacityIncrease }), apply(draft, node) {
          economy().projectGoldCap(node, draft, reward.capacityIncrease, { raisesRecruitBase: true });
        } } : {}),
        handEntity: entity.id, cost: 0, utility, durationMs, terminal: true,
        ...(tierArrival ? { utilityForState: node => {
          const arrival=resolve(node)?.seasonHeldSpellExpected.tierArrival;
          return arrival && !arrival.targetRaces
            ? resourcePlan().generatedResourceValue('generate-coupled-random-minions',node,arrival.arrivals).quantityValue : 0;
        } } : {}),
        ...(discoveryTier !== null ? { observedDiscovery: { tier:discoveryTier,
          tierSource: variableTier ? 'current-tavern-tier' : 'fixed-rule', changesWithTavernTier: variableTier } } : {}),
        ...(proof?.capacity ? {utilityForState:node => {
          const next=resolve(node)?.seasonHeldSpellExpected;
          return next ? sequentialValue(next,node) : 0;
        }} : variableTier ? { utilityForState: node => discoveryUtility(Math.min(7, node.tier + 1)) } : {}),
        ...(sourcedDiscoveries.has(effect) || [evolutionEffect, conjurerEffect, darkmoonPrizeEffect, telescopeEffect].includes(effect) ? { informationSearch: true } : {}),
        modelBoundary: 'season15-current-spell-effect-receipt-required' }] : [];
    });
  }

  function appliedPowers(expected, frames, afterLine, beforeLine = 0) {
    return frames.filter(f => f.type === 'POWER' && f.entityId === expected.source.id
      && f.cardId === expected.source.cardId && f.owner === expected.source.owner && (f.targetId || null) === (expected.target?.id ?? null)
      && f.channel === 'PowerTaskList' && f.completed && f.line > beforeLine
      && f.completedAtSource?.channel === 'PowerTaskList' && f.completedAtSource.line <= afterLine);
  }

  function sourcePlayParent(expected, power, beforeLine = 0) {
    return power.parents.find(f => f.type === 'PLAY' && f.channel === 'PowerTaskList'
      && f.entityId === expected.source.id && f.cardId === expected.source.cardId
      && f.owner === expected.source.owner && (f.targetId || null) === (expected.target?.id ?? null) && f.line > beforeLine);
  }

  function newRecruitOffers(ctx) {
    return ctx.shop.flatMap(offer => {
      const { ZONE_POSITION: position, CARDTYPE: type, ATK: attack, HEALTH: health } = offer.tags;
      if (!current.visible(offer, {types:['MINION','SPELL','BATTLEGROUND_SPELL'], zones:['PLAY']})
        || !current.currentTag(offer,'ZONE_POSITION') || !integer(position) || position===0) return [];
      const entry = offer.zoneTransitions?.findLast(move => move.to==='PLAY' && move.cardId===offer.cardId
        && move.channel==='PowerTaskList');
      return [{...identity(offer),position,type,attack:current.currentTag(offer,'ATK')?attack??null:null,
        health:current.currentTag(offer,'HEALTH')?health??null:null,entry}];
    });
  }

  function newRecruitRefill(before, after, root, mark) {
    const priorIds = new Set(before.stockOffers.map(offer => offer.id));
    const arrivals = after.stockOffers.flatMap(({entry, ...offer}) => {
      if (priorIds.has(offer.id) || !entry || entry.line <= mark.first.line || entry.line > root.completedAtSource.line
        || !entry.causes?.some(frame => frame.frameId===root.frameId)
        || !entry.causes?.some(frame => frame.type==='TRIGGER' && frame.entityId===mark.id
          && frame.cardId===newRecruitStock.markerId && frame.owner===mark.owner)) return [];
      return [{...offer,arrivalLine:entry.line}];
    });
    const positions = new Set(after.stockOffers.map(offer => offer.position));
    const count = newRecruitStock.count;
    return {beforeCount:before.stockOffers.length,afterCount:after.stockOffers.length,arrivals,
      sevenSlotsObserved:after.stockOffers.length===count && positions.size===count
        && [...positions].every(position=>position>=1&&position<=count)};
  }

  function capture(state, action, cardFor) {
    const expected = action.seasonHeldSpellExpected, ledger = state.parser.lifeResourceLedger();
    const player = state.humanPlayer()?.entityId;
    const marker = expected.marker ?? rules[expected.source.cardId]?.statMarker;
    const marks = marker ? [...state.entities.values()]
      .filter(e => e.cardId === marker && current.visible(e, { types: ['ENCHANTMENT'], zones: ['PLAY'] }))
      .map(e => ({ ...identity(e), target: e.tags.ATTACHED, creator: e.tags.CREATOR, creatorDbfId: e.tags.CREATOR_DBID,
        zone: e.tags.ZONE, first: e.tagSources?.ATTACHED ?? null, pair: amountPair(e), sources: structuredClone(e.tagSources ?? {}),
        transitions: structuredClone(e.zoneTransitions ?? []) })) : [];
    const raw = state.entities.get(action.entityId);
    const frames = ledger.identityFrames.filter(f => f.entityId === action.entityId
      || f.parents?.some(p => p.entityId === action.entityId && p.type === 'PLAY'));
    const activePlay = (expected.resource || statEffects.has(expected.effect) || attachmentEffects.has(expected.effect) || expected.effect===brannPrize.EFFECT
      || expected.effect === 'player-beast-stat-aura') && ledger.frames.find(f => f.type === 'PLAY'
      && f.channel === 'PowerTaskList' && f.entityId === action.entityId && f.cardId === expected.source.cardId
      && f.owner === expected.source.owner);
    const line = state.parser.lineNumber, ctx = runtime.fromState(state, cardFor);
    const activePowers = expected.effect === evolutionEffect ? appliedPowers(expected, frames, line) : [];
    const source = activePowers.length === 1 && sourcePlayParent(expected, activePowers[0]);
    const chosenEvolution = source ? evolution().observedTimewarp(state, expected, source, activePowers[0], cardFor) : null;
    const choice = expected.effect === darkmoonPrizeEffect ? state.pendingChoice : null;
    const prizeOffer = choice && darkmoonPrize.offer(state, choice,
      choice.entityIds.map(entityId => state.entities.get(entityId)));
    return { context: runtime.observedStamp(state), build: state.parser.clientBuild, line,
      stream: ledger.streamId, epoch: ledger.epoch, lost: ledger.lost, mode: state.parser.gameType, player,
      ...(expected.effect===brannPrize.EFFECT?{hero:state.entities.get(player)?.tags.HERO_ENTITY}:{}),
      expected: binding(action, ctx, cardFor),
      marks, frames: structuredClone(frames), zone: raw?.tags.ZONE, moves: structuredClone(raw?.zoneTransitions ?? []),
      ...(activePlay ? { activePlay: structuredClone(activePlay) } : {}),
      ...(expected.effect===newRecruitEffect ? { stockOffers:newRecruitOffers(ctx) } : {}),
      ...(expected.upgrade ? { upgradeHosts: [...ctx.board, ...ctx.hand].map(e => ({...identity(e), zone:e.tags.ZONE})) } : {}),
      ...(chosenEvolution ? { chosenEvolution } : {}),
      ...(expected.conjurer ? { conjurerChanges:conjurerChanges(state, ctx, expected, cardFor) } : {}),
      ...(expected.shopEvolution ? { evolvedOffers:evolvedOffers(ctx, expected.shopEvolution) } : {}),
      ...(sourcedDiscoveries.has(expected.effect) ? { delivery:sourcedDiscover().capture(state, expected) } : {}),
      ...(expected.effect === darkmoonPrizeEffect ? { prizeOffer, choiceIds: [...state.choiceHistory.keys()] } : {}),
      ...(expected.resource ? { capacity: economy().captureCapacity(state) } : {}),
      randomDefinitions: frames.filter(frame => currentTavernSpell(frame.cardId, cardFor)).map(frame => frame.frameId),
      ...(expected.tierArrival || expected.scheduledArrival ? { inventory: handPayout().captureArrivalInventory(state) } : {}),
      ...(expected.giftDiscovery && raw?.tags.ZONE !== 'HAND'
        ? { giftDiscovery: heldGiftCast(state, raw, expected.giftDiscovery) } : {}) };
  }

  function currentTavernSpell(id, cardFor) {
    const record = seasonCardData(SEASON_15_BUILD).catalog.records[id], c = cardFor(id);
    return id !== 'BG37_901' && record?.printed.type === 'BATTLEGROUND_SPELL'
      && record?.printed.rawTags?.IS_BACON_POOL_SPELL === 1 && c?.dbfId === record.identity.dbfId;
  }

  function verify(action, before, after) {
    const e = action.seasonHeldSpellExpected, a = before?.seasonHeldSpellProof, b = after?.seasonHeldSpellProof;
    const receipt = { status: 'unobserved', inputConfirmed: false, primaryEffectConfirmed: false, trainingLabel: false };
    action.seasonHeldSpellReceipt = receipt;
    if (!a || !b || !isSeason15Build(a.build) || !isSeason15Build(b.build) || !equal(a.expected, e)
      || !equal(a.context, b.context) || a.lost || b.lost || a.stream !== b.stream || a.epoch !== b.epoch || b.line <= a.line) return 'unobserved';
    if (sourcedDiscoveries.has(e.effect)) {
      if (a.zone !== 'HAND' || b.zone === 'HAND' || before.gold !== after.gold) return 'unobserved';
      const move = b.moves.find(z => z.from === 'HAND' && !z.initial && z.cardId === e.source.cardId
        && z.channel === 'PowerTaskList' && z.line > a.line && z.line <= b.line);
      const play = move?.causes?.find(f => f.type === 'PLAY' && f.entityId === e.source.id
        && f.cardId === e.source.cardId && f.owner === e.source.owner && f.channel === 'PowerTaskList');
      if (!play) return 'unobserved';
      const delivery = { ...b.delivery, receipts:b.delivery.receipts.filter(row => row.frameId === play.frameId) };
      return sourcedDiscover().verify(e, a, { ...b, delivery }, receipt);
    }
    if (e.effect === darkmoonPrizeEffect) {
      const scope = b.prizeOffer?.scope;
      const opening = scope && b.prizeOffer.family === 'darkmoon-prizes' && !a.choiceIds.includes(scope.choiceId)
        && scope.sourceEntityId === e.source.id && scope.sourceCardId === e.source.cardId;
      if (!opening || a.zone !== 'HAND' || b.zone === 'HAND') return 'unobserved';
      const move = b.moves.find(z => z.from === 'HAND' && !z.initial && z.cardId === e.source.cardId
        && z.channel === 'PowerTaskList' && z.line > a.line && z.line <= b.line
        && z.causes?.some(f => ['PLAY', 'POWER'].includes(f.type) && f.entityId === e.source.id
          && f.cardId === e.source.cardId && f.owner === e.source.owner
          && f.channel === 'PowerTaskList' && f.line > a.line && f.line <= z.line));
      if (!move) return 'unobserved';
      Object.assign(receipt, { status: 'choice-opening-observed', inputConfirmed: true, primaryEffectConfirmed: true,
        choiceId: scope.choiceId, actualGainConfirmed: false });
      return 'confirmed';
    }
    if (e.giftDiscovery) {
      const discovery = b.giftDiscovery;
      if (a.zone !== 'HAND' || !discovery || discovery.moveLine <= a.line) return 'unobserved';
      Object.assign(receipt, { status: 'input-confirmed', inputConfirmed: true, frameId: discovery.frameId,
        choices: discovery.choices });
      if (!discovery.completed) return 'unobserved';
      Object.assign(receipt, { status: 'primary-observed', primaryEffectConfirmed: true });
      return 'confirmed';
    }
    const closed = f => f.channel === 'PowerTaskList' && f.completed && f.line > a.line
      && f.completedAtSource?.channel === 'PowerTaskList' && f.completedAtSource.line <= b.line;
    const matchesSource = f => f.entityId === e.source.id && f.cardId === e.source.cardId
      && f.owner === e.source.owner && (f.targetId || null) === (e.target?.id ?? null);
    const stagedEffect = e.tierArrival || [evolutionEffect, newRecruitEffect].includes(e.effect);
    const powers = stagedEffect || b.activePlay ? appliedPowers(e, b.frames, b.line, a.line) : [];
    // The applied task list can close the effect before it retires the enclosing PLAY frame.
    const played = powers.length === 1 && sourcePlayParent(e, powers[0], a.line);
    const activeRoot = b.activePlay && played?.frameId === b.activePlay.frameId ? b.activePlay : null;
    const completedRoots = b.frames.filter(f => closed(f) && f.type === 'PLAY' && matchesSource(f));
    let roots = completedRoots;
    if (stagedEffect) roots = played ? [played] : [];
    else if (!roots.length && activeRoot) roots = [activeRoot];
    if (roots.length !== 1 || a.zone !== 'HAND' || !['GRAVEYARD', 'SETASIDE', 'REMOVEDFROMGAME'].includes(b.zone)) return 'unobserved';
    const root = roots[0], attributed = p => p.frameId === root.frameId;
    const move = (z, from, to) => z.channel === 'PowerTaskList' && z.cardId === e.source.cardId && z.from === from && to.includes(z.to)
      && z.causes?.some(attributed);
    if (!b.moves.some(z => move(z, 'HAND', ['PLAY'])) || !b.moves.some(z => move(z, 'PLAY', [b.zone]))) return 'unobserved';
    Object.assign(receipt, { status: 'input-confirmed', inputConfirmed: true, frameId: root.frameId });
    const primaryFrame = root === activeRoot ? powers[0] : root;
    const inFrame = source => source?.channel === 'PowerTaskList'
      && source.line > primaryFrame.line && source.line <= primaryFrame.completedAtSource.line;

    if (e.effect === rewardGoldEffect) {
      const { amount, capacityIncrease, capacityBefore, goldBefore } = e.resource;
      const payments = b.frames.filter(f => closed(f) && matchesSource(f) && f.type === 'POWER'
        && f.parents.some(parent => parent.frameId === root.frameId));
      const castCount = payments.length || 1;
      const expectedCapacity = capacityBefore + castCount * capacityIncrease;
      const observedGold = goldAfterUpgrade(goldBefore, 0, castCount * amount, expectedCapacity) - goldBefore;
      if (before.gold !== goldBefore || after.gold - before.gold !== observedGold
        || a.capacity.capacity !== capacityBefore || b.capacity.capacity !== expectedCapacity) return 'unobserved';
      const frameIds = new Set([root.frameId, ...payments.map(frame => frame.frameId)]);
      const balance = b.capacity.capEvidence.changes.filter(row => ['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(row.tag)
        && inFrame(row) && frameIds.has(row.causes.at(-1)?.frameId));
      if (balance.some(row => !integer(row.prev) || !integer(row.value))
        || balance.reduce((sum, row) => sum + (row.tag === 'RESOURCES_USED'
          ? row.prev - row.value : row.value - row.prev), 0) !== observedGold) return 'unobserved';
      if (capacityIncrease && !economy().capacityApplication(action, a.capacity, b.capacity, castCount * capacityIncrease))
        return 'unobserved';
      Object.assign(receipt, { observedGoldGain: observedGold, castCount, capacityBefore, capacityAfter: expectedCapacity });
    } else if (e.effect===brannPrize.EFFECT) {
      const installs=b.marks.filter(mark=>mark.owner===e.source.owner&&[b.player,b.hero].includes(mark.target)
        &&mark.creator===e.source.id&&mark.creatorDbfId===e.sourceDbfId
        &&current.newAttachmentInFrame(mark,primaryFrame,a.marks));
      if(installs.length!==1||before.gold!==after.gold)return 'unobserved';
      receipt.attachmentIds=[installs[0].id];
    } else if (e.upgrade) {
      const powers = appliedPowers(e, b.frames, b.line, a.line).filter(frame =>
        frame.parents.some(parent => parent.frameId === root.frameId));
      const marks = battlecruiser.installed(e, a, b, powers.length === 1 ? powers[0] : root);
      if (!marks || before.gold !== after.gold) return 'unobserved';
      receipt.attachmentIds = marks.map(mark => mark.entityId);
      receipt.upgrades = marks;
    } else if (attachmentEffects.has(e.effect)) {
      const marks = b.marks.filter(m => current.newAttachmentInFrame(m, primaryFrame, a.marks)
        && m.creator === e.source.id && m.creatorDbfId === e.sourceDbfId && inFrame(m.sources.CREATOR)
        && (!e.pair || equal(m.pair, e.pair) && [1, 2].every(n => inFrame(m.sources[`TAG_SCRIPT_DATA_NUM_${n}`]))));
      if (Object.hasOwn(endTurnSpellMarks,e.marker)) {
        // An existing end-turn enchantment keeps its original creator when a later cast adds to it.
        for (const mark of b.marks) {
          const prior = a.marks.find(row => row.id === mark.id && row.target === mark.target
            && row.owner === mark.owner && row.creator === mark.creator && row.creatorDbfId === e.sourceDbfId);
          if (prior && e.pair.every((gain, i) => integer(prior.pair[i])
            && mark.pair[i] === prior.pair[i] + gain
            && (gain === 0 || inFrame(mark.sources[`TAG_SCRIPT_DATA_NUM_${i + 1}`])))) marks.push(mark);
        }
      }
      if (!e.recipients.every(target => marks.some(m => m.target === target.id && m.owner === target.owner))) return 'unobserved';
      receipt.attachmentIds = marks.filter(m => e.recipients.some(target => m.target === target.id && m.owner === target.owner)).map(m => m.id);
    } else if (e.effect === 'player-beast-stat-aura') {
      const matching = rows => rows.filter(m => m.target === b.player && m.owner === e.source.owner);
      const previous = matching(a.marks), installed = matching(b.marks);
      if (previous.length > 1 || installed.length !== 1 || !e.pair.every((gain, index) => integer(installed[0].pair[index])
        && (previous.length === 0 || previous[0].id === installed[0].id && integer(previous[0].pair[index]))
        && installed[0].pair[index] === (previous[0]?.pair[index] ?? 0) + gain
        && (gain === 0 || inFrame(installed[0].sources[`TAG_SCRIPT_DATA_NUM_${index + 1}`])))) return 'unobserved';
      if (!previous.length && !(inFrame(installed[0].sources.ATTACHED) && installed[0].creator === e.source.id
        && installed[0].creatorDbfId === e.sourceDbfId)) return 'unobserved';
      receipt.aura = { entityId: installed[0].id, pair: installed[0].pair };
    } else if (e.effect === scheduledReturnEffect) {
      const mark = b.marks.find(row => current.newAttachmentInFrame(row, root, a.marks)
        && row.owner === e.source.owner && row.target === b.player && row.creator === e.source.id
        && row.creatorDbfId === e.sourceDbfId);
      if (!mark || before.gold !== after.gold
        || !handPayout().verifyArrivals(e.scheduledArrival, a.inventory, b.inventory, before, after,
          { removedEntityId: e.source.id })) return 'unobserved';
      receipt.attachmentIds = [mark.id];
      receipt.arrivals = b.inventory.hand.filter(row => row.cardId === e.scheduledArrival.generatedCardId
        && !a.inventory.existingIds.includes(row.id)).map(identity);
    } else if (e.effect === shopEvolutionEffect) {
      const results = b.evolvedOffers.filter(offer => offer.line > root.line && offer.line <= root.completedAtSource.line);
      if (before.gold !== after.gold || results.length === 0) return 'unobserved';
      receipt.shopTransformation = { observedTierIncreases: results };
    } else if (statEffects.has(e.effect)) {
      const statFrames=b.frames.filter(f=>closed(f) && f.cardId===e.source.cardId && f.entityId===e.source.id
        && (f.frameId===root.frameId || f.type==='POWER' && f.parents?.at(-1)?.frameId===root.frameId));
      if (root === activeRoot) statFrames.push(root);
      const targetedPowers=e.effect==='targeted-and-murloc-stats'
        ? appliedPowers(e,statFrames,b.line,a.line) : [];
      const targetedPower=targetedPowers.length===1 ? targetedPowers[0] : null;
      // After the targeted gain, the cast publishes its own Murloc buffs.
      // Earlier PLAY-level deltas include the Tavern spell's triggered buffs.
      const applications=statFrames.flatMap(f=>(f.heldSeasonSpellStats ?? []).filter(row=>
        f.frameId!==root.frameId || !targetedPower || row.line>targetedPower.completedAtSource.line));
      const tags=['ATK','HEALTH'];
      const expected=new Map();
      for (const target of e.recipients) for(const [i,tag] of tags.entries()) {
        if(!e.pair[i]) continue;
        const key=[target.id,target.cardId,target.owner,tag].join(':');
        expected.set(key,(expected.get(key)??0)+e.pair[i]);
      }
      const actual=new Map();
      for (const {entityId,cardId,owner,tag,prev,value} of applications) {
        const key=[entityId,cardId,owner,tag].join(':');
        if(!integer(prev)||!integer(value)||value<=prev) return 'unobserved';
        actual.set(key,(actual.get(key)??0)+value-prev);
      }
      if (e.effect !== newRecruitEffect && !expected.size) return 'unobserved';
      if (!equal(expected, actual)) {
        // A task list may publish the spell and separate listener deltas together.
        // Attribute the primary through the spell's own applied attachments.
        if (!rules[e.source.cardId]?.statMarker
          || ![...expected].every(([key, gain]) => actual.get(key) >= gain)) return 'unobserved';
        const priorMarks = new Map(a.marks.map(mark => [mark.id, mark]));
        const marks = b.marks.filter(mark => {
          if (mark.creatorDbfId !== e.sourceDbfId || !e.pair.every((gain, i) => !gain
            || inFrame(mark.sources[`TAG_SCRIPT_DATA_NUM_${i + 1}`]))) return false;
          const prior = priorMarks.get(mark.id);
          if (!prior) return mark.creator === e.source.id && inFrame(mark.sources.CREATOR)
            && current.newAttachmentInFrame(mark, primaryFrame, a.marks) && equal(mark.pair, e.pair);
          // After combat, a live copy can carry the enchantment's original creator.
          return mark.target === prior.target && mark.owner === prior.owner && mark.creator === prior.creator
            && prior.creatorDbfId === e.sourceDbfId
            && e.pair.every((gain, i) => integer(prior.pair[i]) && mark.pair[i] === prior.pair[i] + gain);
        });
        if (marks.length !== e.recipients.length
          || !e.recipients.every(target => marks.some(m => m.target === target.id && m.owner === target.owner))) return 'unobserved';
        receipt.attachmentIds = marks.map(m => m.id);
      }
      if(e.effect===newRecruitEffect){
        const power=powers[0];
        const mark=b.marks.find(row=>current.newAttachmentInFrame(row,power,a.marks)
          && row.target===b.player && row.owner===e.source.owner
          && row.creator===e.source.id && row.creatorDbfId===e.sourceDbfId);
        if(!mark || before.gold!==after.gold) return 'unobserved';
        receipt.stockPolicy={ count:newRecruitStock.count, sourceEntityId:e.source.id, markerEntityId:mark.id };
        const closedPlay=completedRoots.find(frame=>frame.frameId===root.frameId);
        if (closedPlay) receipt.stockRefill = newRecruitRefill(a,b,closedPlay,mark);
      }
      receipt.statRecipients=[...new Set(e.recipients.map(target=>target.id))];
    } else if (e.effect === conjurerEffect) {
      const callbacks = b.frames.filter(f => closed(f) && f.type === 'POWER' && f.entityId === e.source.id
        && f.cardId === e.source.cardId && f.owner === e.source.owner && f.parents.some(attributed));
      const results = b.conjurerChanges;
      if (before.gold !== after.gold || results.length !== e.conjurer.shop.length
        || !results.every(row => callbacks.some(f => row.line > f.line && row.line <= f.completedAtSource.line
          && (row.replacementFrameId == null || row.replacementFrameId === f.frameId))))
        return 'unobserved';
      receipt.shopTransformation = { ...e.conjurer, results };
    } else if (e.effect === evolutionEffect) {
      if (!b.chosenEvolution || b.chosenEvolution.frameId !== powers[0].frameId) return 'unobserved';
      receipt.evolution = b.chosenEvolution;
    } else if (e.tierArrival) {
      const { tiers, race, targetRaces, handBefore } = e.tierArrival;
      const power = powers[0];
      const inPower = source => source?.channel === 'PowerTaskList' && source.line > power.line
        && source.line <= power.completedAtSource.line;
      const { verifyArrivals } = handPayout();
      const catalog = seasonCardData(SEASON_15_BUILD).catalog.records;
      const selected = targetRaces ?? (race ? [race] : null);
      const { normalize: raceFromTag } = require('../../data/current-static-races');
      const observed = new Map(b.inventory.hand.flatMap(raw => {
        const printed = catalog[raw.cardId]?.printed;
        const tier = printed?.tier;
        const types = ['CARDRACE','CARDRACE2'].flatMap(key => {
          const type = raceFromTag(raw.tags[key]);
          return type && !['INVALID','NONE'].includes(type) && inPower(raw.tagSources[key]) ? [type] : [];
        });
        if (printed?.type !== 'MINION' || !tiers.includes(tier) || raw.tags.TECH_LEVEL !== tier || !inPower(raw.tagSources.TECH_LEVEL)
          || selected && (!matchesSelectedType(selected, printed.races) || !matchesSelectedType(selected, types))
          || raw.tags.CREATOR !== e.source.id || raw.tags.CREATOR_DBID !== e.sourceDbfId || !inPower(raw.tagSources.CREATOR_DBID)
          || !raw.zoneTransitions.some(z => z.to === 'HAND' && z.cardId === raw.cardId && inPower(z)
            && z.causes?.some(f => f.frameId === power.frameId))) return [];
        return [[raw.id, { entityId:raw.id, cardId:raw.cardId, tier }]];
      }));
      const arrivals = [...observed.values()];
      const oldIds = new Set(handBefore.map(row=>row.id));
      const attributedAfter = {...after,handCards:after.handCards.filter(row=>oldIds.has(row.id)||observed.has(row.id))};
      const arrivalCount = targetRaces ? arrivals.length : e.tierArrival.arrivals;
      const verified = verifyArrivals({
        owner: e.source.owner, sourceEntityId: e.source.id, handBefore, arrivals:arrivalCount,
      }, a.inventory, b.inventory, before, attributedAfter, { removedEntityId: e.source.id,
        acceptCard:row=>row.cardType==='MINION'&&observed.get(row.id)?.cardId===row.cardId,
      });
      if (!verified || before.gold !== after.gold || new Set(arrivals.map(row => row.tier)).size !== arrivalCount) return 'unobserved';
      receipt.arrivals = arrivals.sort((x, y) => x.tier - y.tier);
      if (targetRaces) {
        receipt.targetRaces = targetRaces;
        receipt.actualGainConfirmed = arrivals.length > 0;
        if (!arrivals.length) return 'confirmed';
      }
    } else {
      const families = b.frames.filter(f => closed(f) && f.type === 'POWER' && f.entityId === e.source.id
        && f.cardId === e.source.cardId && f.owner === e.source.owner && f.parents?.at(-1)?.frameId === root.frameId);
      const observed = b.frames.filter(f => closed(f) && f.type === 'POWER' && b.randomDefinitions.includes(f.frameId)
        && f.owner === e.source.owner && families.some(parent => f.parents?.at(-1)?.frameId === parent.frameId));
      receipt.observedCasts = observed.map(f => ({ entityId: f.entityId, cardId: f.cardId, targetId: f.targetId || null }));
      if (!families.length || !families.every(parent => observed.filter(f => f.parents.at(-1).frameId === parent.frameId).length === e.count)) return 'unobserved';
    }
    Object.assign(receipt, { status: 'primary-observed', primaryEffectConfirmed: true });
    return 'confirmed';
  }

  const endTurnMarks = source => (source?.enchantments ?? []).filter(mark => Object.hasOwn(endTurnSpellMarks,mark.cardId));

  function endTurnChanges(source, marks, cardFor) {
    const targetId = source.id ?? source.entityId;
    const changes = [];
    for (const mark of marks) {
      const spell = cardFor(endTurnSpellMarks[mark.cardId]);
      const tags = mark.sourceTags, entity = {id:mark.entityId, cardId:mark.cardId, tags, tagSnapshot:mark.tagSnapshot,
        tagSources:mark.tagSources, live:mark.live, memoryScriptSlots:mark.memoryScriptSlots};
      const [attack,health] = amountPair(entity);
      if (!spell || !mark.projectionOnly && !current.visible(entity,{types:['ENCHANTMENT'],zones:['PLAY']})
        || tags.ATTACHED!==targetId || tags.CONTROLLER!==source.tags.CONTROLLER || tags.CREATOR_DBID!==spell.dbfId
        || ![attack,health].every(integer)) return null;
      changes.push({targetId,targetZone:'BOARD',attack,health,originAttachmentId:mark.entityId});
    }
    return changes;
  }

  return { supported, binding, qualityRule, buildCandidates, capture, verify, isEndTurnStatSpell, endTurnSpellMarks, endTurnMarks, endTurnChanges };
}

module.exports = {createHeldTavernSpells, scheduledReturnMarkers, projectSpellMarks};
