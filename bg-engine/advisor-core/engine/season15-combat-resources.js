'use strict';

const path = require('node:path');
const { COMBAT_DEATHRATTLE_IDS } = require('../data/deferred-gold-definitions');
const { tavernSpellQuality: tavernQualityHooks } = require('../data/season15-combat-spell-quality');
const combatHistory = require('./season15-combat-history');

function printedTavernSpell(cards, cardId) {
  if (cards.cardCatalogIdentity?.rulesetId !== 'hsdata-260747-37.2.2') return null;
  const fact = cards.resolveCardFacts(cardId);
  if (fact?.status !== 'resolved' || fact.printed.type !== 'BATTLEGROUND_SPELL' || fact.printed.cost == null) return null;
  return {
    basis: 'pinned-260747-definition',
    dbfId: fact.identity.dbfId,
    tavernBuyCost: fact.printed.cost,
    slots: fact.printed.scriptSlots.slice(0, 2),
  };
}

function install(simDir, {
  resourceScope, hasDemonBaitStock, hasFreeRefreshGift, hasScheduledDeathrattle, hasHandProducer,
  SHOP_IDS, PARROT_KIND, FIXED_SPELL_KIND, FIXED_RALLY_SPELL_KIND, FIXED_RALLY_MINION_KIND, INVOCATION_HAND_KIND, SAMPLED_TAVERN_SPELL_KIND, season15FixedRallySpells, season15FixedRallyMinions, TRIPLE_REWARD, BOUNTY_KIND, TIMEWARP_GEM_KIND, TIMEWARP_KEYWORD_GEM_KIND, hasLockboxDeathrattle,
  storedDeity, hasHandStatGrowth, matchesHandProducer, fixedDeathrattleReward, copiedHandDeathrattle, season15FixedDeathrattleSources, season15RandomHandProducers, season15MissionHandRewards, season15RecyclerIds, season15CapDeathrattleIds, season15TimewarpedPiperIds,
  SECOND_KILL_BUDDY, SECOND_KILL_KIND, STITCHED_FESTERGUT, STITCHED_KIND, MISSION_PRIZE_KIND,
}) {
  const { roadboarIds, blueWhelpIds } = require('./adapters/engine-season15-carried-minions');
  const roadboarKind = 'roadboar-blood-gem';
  const { isGem } = require('../data/blood-gem-family');
  const { cardMappings } = require(path.join(simDir, 'dist/cards/impl/_card-mappings.js'));
  const { Simulator } = require(path.join(simDir, 'dist/simulation/simulator.js'));
  const inventory = require(path.join(simDir, 'dist/simulation/cards-in-hand.js'));
  const attack = require(path.join(simDir, 'dist/simulation/attack.js'));
  const demonHunterTraining = require('../data/season15-demon-hunter-training');
  const bloodfury = require('../data/season15-bloodfury');
  const { Spectator } = require(path.join(simDir, 'dist/simulation/spectator/spectator.js'));
  const activeFixedPayout = new WeakMap();
  const lockboxFrames = new WeakMap();
  const retainedGrowthFrames = new WeakMap();
  const recyclerSourceFrames = new WeakMap();
  const record = (hero, key, source, payload) => {
    (hero[key] ??= []).push({ sourceEntityId: source.entityId, sourceCardId: source.cardId, ...payload });
  };
  const qualityRules = [
    ...tavernQualityHooks.map(({ cardId, event, owner, trigger, health }) =>
      [cardId, event, owner, 'season15TavernSpellQualityIncreases',
        'TavernSpellAttackBuff', health ? 'TavernSpellHealthBuff' : null, trigger]),
    ['BG34_Giant_644', 'onDivineShieldUpdated', 'hero', 'season15GemsplitterQualityIncreases',
      'BloodGemAttackBonus', null, 'friendly-divine-shield-loss'],
  ];
  for (const [id, event, owner, trace, attackField, healthField, trigger] of qualityRules) {
    const mapping = cardMappings[id];
    const original = mapping[event];
    mapping[event] = function (source, input) {
      if (source.silenced || source.dormant) {
        return event === 'rally' ? { dmgDoneByAttacker: 0, dmgDoneByDefender: 0 } : undefined;
      }
      const hero = input[owner];
      const { globalInfo } = hero;
      const oldAttack = globalInfo[attackField] ?? 0;
      const oldHealth = healthField ? globalInfo[healthField] ?? 0 : 0;
      const result = original.apply(this, arguments);
      const attack = (globalInfo[attackField] ?? 0) - oldAttack;
      const health = healthField ? (globalInfo[healthField] ?? 0) - oldHealth : 0;
      if (input.gameState.phase !== 'recruit' && (attack > 0 || health > 0)) {
        record(hero, trace, source, { attack, health, trigger });
      }
      return result;
    };
  }
  const goldrinnBlessingSources = new Set([
    ...cardMappings.BG34_Giant_362.cardIds, ...cardMappings.BG37_Giant_303.cardIds,
  ]);
  const blessing = cardMappings.BG37_320;
  const castBlessing = blessing.castTavernSpell;
  blessing.castTavernSpell = function (spellCardId, input) {
    const { hero, source, gameState } = input;
    if (spellCardId !== 'BG37_320' || !goldrinnBlessingSources.has(source.cardId) || gameState.phase === 'recruit')
      return castBlessing.apply(this, arguments);
    const oldAttack = hero.globalInfo.GoldrinnBuffAtk ?? 0;
    const oldHealth = hero.globalInfo.GoldrinnBuffHealth ?? 0;
    const result = castBlessing.apply(this, arguments);
    record(hero, 'season15GoldrinnBlessingCasts', source, { spellCardId,
      attack: hero.globalInfo.GoldrinnBuffAtk - oldAttack, health: hero.globalInfo.GoldrinnBuffHealth - oldHealth,
    });
    return result;
  };
  const tavernSpellQualitySources = new Set([
    ...qualityRules.filter(([, , , field]) => field === 'season15TavernSpellQualityIncreases')
      .flatMap(([id]) => cardMappings[id].cardIds),
  ]);
  const gemsplitterSources = new Set(cardMappings.BG34_Giant_644.cardIds);
  const hook = (cardId, event, callback) => {
    cardMappings[cardId] ??= { cardIds: [cardId] };
    cardMappings[cardId][event] = (source, input) => {
      if (source.silenced || source.dormant) return;
      callback(source, input);
      if (event === 'rally') return { dmgDoneByAttacker: 0, dmgDoneByDefender: 0 };
    };
  };
  for (const cardId of SHOP_IDS) {
    hook(cardId, 'deathrattleEffect', (source, input) => {
      const printed = input.gameState.allCards.getCard(cardId).scriptNums;
      const pair = cardId.startsWith('BG27_016') ? printed : source.shopDeathrattleObservedPair ?? [];
      const [attack, health] = pair;
      const observed = Number.isInteger(attack) && Number.isInteger(health);
      record(input.boardWithDeadEntityHero, 'currentCombatShopIncrements', source, {
        effectKind: 'permanent-all-shop-stats',
        ...(observed ? { attack, health } : { status: 'unmodeled', reason: 'current-shop-deathrattle-parameters-unobserved' }),
      });
    });
  }
  for (const cardId of COMBAT_DEATHRATTLE_IDS) {
    hook(cardId, 'deathrattleEffect', (source, input) => {
      const observed = source.silenced === false && source.dormant === false ? source.scriptDataNum1 : null;
      const amount = Number.isSafeInteger(observed) && observed >= 0 ? observed : null;
      record(input.boardWithDeadEntityHero, 'season15ScheduledGold', source, { amount, dueIn: 1 });
    });
  }
  for (const cardId of season15CapDeathrattleIds) {
    hook(cardId, 'deathrattleEffect', (source, input) => {
      if (input.gameState.phase === 'recruit') return;
      const [amount] = input.gameState.allCards.getCard(cardId).scriptNums;
      record(input.boardWithDeadEntityHero, 'season15DeferredRecruitEffects', source, {
        kind:'gold-cap-increase', trigger:'deathrattle', amount,
      });
    });
  }
  for (const cardId of ['BG34_856', 'BG34_856_G']) {
    hook(cardId, 'deathrattleEffect', (source, input) => {
      if (input.gameState.phase === 'recruit') return;
      const [attack, health] = source.shopDeathrattleObservedPair ?? [];
      const known = [attack,health].every(value => Number.isSafeInteger(value) && value>=0);
      record(input.boardWithDeadEntityHero, 'season15DeferredRecruitEffects', source, {
        kind:'refresh-random-shop-stats', repeats:cardId.endsWith('_G')?2:1,
        ...(known ? { attack,health } : { attack:null,health:null,
          status:'unmodeled',reason:'current-shop-deathrattle-parameters-unobserved' }),
      });
    });
  }
  for (const cardId of ['BG36_730', 'BG36_730_G']) {
    hook(cardId, 'deathrattleEffect', (source, input) => {
      if (input.gameState.phase === 'recruit') return;
      const [refreshes] = input.gameState.allCards.getCard(cardId).scriptNums;
      record(input.boardWithDeadEntityHero, 'season15DeferredRecruitEffects', source, {
        kind: 'refresh-demon-fodder', cardId: 'BG35_150t', refreshes, perRefresh: cardId.endsWith('_G') ? 2 : 1,
      });
    });
  }
  const recycler = cardMappings.BG34_Giant_082;
  const nativeRecyclerAvenge = recycler.avenge;
  recycler.avenge = function(source, input) {
    if (source.silenced || source.dormant) return;
    const { hero } = input, providers = recyclerSourceFrames.get(hero);
    if (!providers) return nativeRecyclerAvenge.apply(this, arguments);
    const bound = providers.get(source.entityId), before = hero.globalInfo?.maxGoldBonus ?? 0;
    const result = nativeRecyclerAvenge.apply(this, arguments);
    const gain = hero.globalInfo.maxGoldBonus - before;
    const observed = bound?.cardId === source.cardId && Number.isSafeInteger(bound.scriptDataNum2)
      && bound.scriptDataNum2 === gain;
    record(hero, 'season15DeferredRecruitEffects', source, {
      kind:'gold-cap-increase', trigger:'avenge', amount:observed ? gain : null,
    });
    return result;
  };
  cardMappings.BG34_Giant_305.avenge = (source, input) => {
    const { hero, board, gameState } = input;
    const amount = source.cardId.endsWith('_G') ? 4 : 2;
    inventory.addCardsInHand(hero, board, Array(amount).fill('BG20_GEM'), gameState);
    hero.globalInfo.BloodGemAttackBonus += amount;
    hero.globalInfo.BloodGemHealthBonus += amount;
    record(hero, 'season15GemQualityIncreases', source, { attack:amount, health:amount });
  };
  const piper = cardMappings.BG34_Giant_069, nativePiper = piper.onDamaged;
  piper.onDamaged = function(source, input) {
    const { hero } = input, before = hero.globalInfo.BloodGemAttackBonus, chargesBefore = source.abiityChargesLeft;
    const result = nativePiper.apply(this, arguments);
    const attack = hero.globalInfo.BloodGemAttackBonus - before;
    if (attack > 0 && input.gameState.phase !== 'recruit') {
      record(hero, 'season15PiperQualityIncreases', source, { attack, health: 0, chargesBefore, chargesAfter: source.abiityChargesLeft });
    }
    return result;
  };
  cardMappings.BG30_103.onMissionComplete = (source, { hero, board, gameState }) =>
    inventory.addCardsInHand(hero, board, Array(source.cardId.endsWith('_G') ? 2 : 1).fill(TRIPLE_REWARD), gameState);
  const fixedRallyPayouts = [
    ...Array.from(season15FixedRallySpells, ([cardId,reward]) => ({ cardId, reward, kind: FIXED_RALLY_SPELL_KIND })),
    ...Array.from(season15FixedRallyMinions, ([cardId,reward]) => ({ cardId, reward, kind: FIXED_RALLY_MINION_KIND })),
  ];
  const tracedPayoutSources = new Set([
    ...season15FixedDeathrattleSources.flatMap(id => [id, id + '_G']),
    ...fixedRallyPayouts.flatMap(({cardId}) => [cardId,cardId+'_G']),
    ...season15RandomHandProducers.flatMap(rule => rule.ids),
    ...season15MissionHandRewards.flatMap(({id}) => [id,id+'_G']),
  ]);
  const addCards = inventory.addCardsInHand;
  inventory.addCardsInHand = function(hero, board, cards, gameState) {
    const payout = activeFixedPayout.get(gameState);
    if (payout?.hero !== hero) return addCards.apply(this, arguments);
    const { source, reward, kind, pool, accept, trigger, maxTier } = payout;
    const accepts = accept ?? (pool ? id=>pool.includes(id) : id=>id===reward);
    if (!cards.length || (pool||accept ? !cards.every(accepts) : !accepts(cards[0]))) return addCards.apply(this,arguments);
    const handBefore = hero.hand.length;
    activeFixedPayout.delete(gameState);
    try {
      const built = addCards.apply(this, arguments);
      const arrivals = built.filter(card => cards.includes(card.cardId) && accepts(card.cardId) && hero.hand.includes(card));
      (hero.season15HandRequests ??= []).push({
        source: { entityId: source.entityId, cardId: source.cardId },
        kind, ...(trigger?{trigger}:{}), requested: cards.length, handBefore, handAfter: hero.hand.length,
        arrivals: arrivals.map(({ entityId, cardId }) => ({ entityId, cardId })),
      });
      for (const card of arrivals) record(hero, 'season15HandArrivals', source, {
        card, kind, fromNativePayout: true, ...(trigger?{trigger}:{}), ...(maxTier!=null?{maxTier}:{}),
      });
      return built;
    } finally {
      activeFixedPayout.set(gameState, payout);
    }
  };
  for (const { cardId, method, actingHero, reward, kind, pool, typedSelection, trigger } of [
    ...season15FixedDeathrattleSources.map(cardId => ({ cardId, method: 'deathrattleSpawn', actingHero: 'boardWithDeadEntityHero',
      reward: fixedDeathrattleReward(cardId,260747), kind: FIXED_SPELL_KIND })),
    ...fixedRallyPayouts.map(payout => ({ ...payout, method: 'rally', actingHero: 'attackingHero', trigger: 'rally' })),
    { cardId: 'BG20_101', method: 'rally', actingHero: 'attackingHero', reward: 'BG20_GEM', kind: roadboarKind },
    ...season15RandomHandProducers.map(({ids,method,kind,pool,trigger,actingHero='boardWithDeadEntityHero'})=>({
      cardId:ids[0],method,actingHero,kind,pool,trigger,typedSelection:!pool,
    })),
    ...season15MissionHandRewards.map(({id,kind,trigger})=>({cardId:id,method:'onMissionComplete',actingHero:'hero',kind,trigger,typedSelection:true})),
  ]) {
    const mapping = cardMappings[cardId];
    const original = mapping[method];
    mapping[method] = function(source, input) {
      const { [actingHero]: hero, gameState } = input;
      if (gameState.phase === 'recruit') return original.apply(this, arguments);
      if ((method === 'avenge'||kind===SAMPLED_TAVERN_SPELL_KIND) && (source.silenced || source.dormant)) return;
      const previous = activeFixedPayout.get(gameState);
      const maxTier = kind===SAMPLED_TAVERN_SPELL_KIND ? hero.tavernTier??6 : null;
      const accept = typedSelection ? cardId => matchesHandProducer({kind,sourceCardId:source.cardId,cardId,maxTier},260747) : null;
      activeFixedPayout.set(gameState, { hero, source, reward, kind, accept, trigger, maxTier, ...(pool?{pool:gameState.cardsData[pool]}:{}) });
      try { return original.apply(this, arguments); }
      finally {
        if (previous) activeFixedPayout.set(gameState, previous);
        else activeFixedPayout.delete(gameState);
      }
    };
  }
  const blueWhelp = cardMappings.BG33_924, blueRally = blueWhelp.rally;
  const cryptCrawler = cardMappings.BG37_042, cryptComplete = cryptCrawler.onMissionComplete;
  cryptCrawler.onMissionComplete = function(source, input) {
    const {hero,board,gameState}=input;
    const before=hero.globalInfo.UndeadAttackBonus ?? 0;
    const statRows=entities=>entities.map(e=>({entityId:e.entityId,cardId:e.cardId,attack:e.attack,health:e.health}));
    const priorBoard=statRows(board),priorHand=statRows(hero.hand);
    const result=cryptComplete.apply(this,arguments);
    if(gameState.phase!=='recruit'&&hero.globalInfo.UndeadAttackBonus!==before){
      const increments=(prior,entities)=>statRows(entities).flatMap(now=>{
        const old=prior.find(row=>row.entityId===now.entityId&&row.cardId===now.cardId);
        return old&&(now.attack!==old.attack||now.health!==old.health)
          ?[{entityId:now.entityId,cardId:now.cardId,attack:now.attack-old.attack,health:now.health-old.health}]:[];
      });
      record(hero,'season15UndeadMissionGrowth',source,{attack:hero.globalInfo.UndeadAttackBonus-before,
        board:increments(priorBoard,board),hand:increments(priorHand,hero.hand)});
    }
    return result;
  };
  blueWhelp.rally = function(source, input) {
    const { attackingHero: hero } = input;
    const before = hero.globalInfo.TavernSpellHealthBuff ?? 0;
    const result = blueRally.apply(this, arguments);
    const after = hero.globalInfo.TavernSpellHealthBuff ?? 0;
    if (input.gameState.phase !== 'recruit' && before !== after) {
      record(hero, 'season15TavernSpellHealthGrowth', source, { before, after, health: after - before });
    }
    return result;
  };
  const chestId = 'BG36_520t';
  function heldChest(hand) {
    const boxes = hand.filter(card => card.cardId === chestId);
    if (!boxes.length) return { remaining: null };
    const [box] = boxes;
    if (boxes.length === 1 && Number.isSafeInteger(box.scriptDataNum1) && box.scriptDataNum1 > 0)
      return { entityId: box.entityId, remaining: box.scriptDataNum1 };
    return null;
  }
  const mutineer = cardMappings.BG36_521, nativeLockbox = mutineer.deathrattleEffect;
  mutineer.deathrattleEffect = function(source, input) {
    const { boardWithDeadEntityHero: hero, gameState } = input;
    const frame = lockboxFrames.get(hero);
    if (!frame) return nativeLockbox.apply(this, arguments);
    const before = heldChest(hero.hand), had = new Set(hero.hand);
    const result = nativeLockbox.apply(this, arguments);
    const after = heldChest(hero.hand), arrivals = hero.hand.filter(card => !had.has(card));
    let operation = 'unbound';
    if (before && after) {
      if (before.remaining === null) {
        if (after.remaining === 5) operation = 'create';
        else if (after.remaining === null && !arrivals.length) operation = 'burn';
      } else if (after.entityId === before.entityId && after.remaining < before.remaining) {
        operation = 'advance';
      } else if (after.remaining === null && arrivals.length === 1 && gameState.allCards.getCard(arrivals[0].cardId)?.premium) {
        operation = 'open';
        frame.goldens.add(arrivals[0]);
      }
    }
    frame.events.push({ sourceEntityId: source.entityId, sourceCardId: source.cardId, before, after, operation });
    return result;
  };
  const { installMorglHandGrowth, installMurculesHandGrowth } = require('./adapters/engine-native-death-hand-activity');
  const ruleset = 'hsdata-260747-37.2.2';
  installMorglHandGrowth(simDir, ruleset);
  installMurculesHandGrowth(simDir,
    cards => cards.cardsSource?.immutable === true && cards.cardCatalogIdentity?.rulesetId === ruleset,
    (source, cards) => {
      if (source.silenced || source.dormant) return null;
      const seen = source.currentCombatGrowthObservation;
      if (seen?.entityId === source.entityId && seen.cardId === source.cardId
        && seen.slots.every(value => Number.isSafeInteger(value) && value >= 0)) return seen.slots;
      return cards.getCard(source.cardId, false).scriptNums.slice(0, 2);
    });
  const winterfinner = cardMappings.BG29_300;
  const winterfinnerDamaged = winterfinner.onDamaged;
  winterfinner.onDamaged = function(source, input) {
    const frame = retainedGrowthFrames.get(input.hero);
    if (!frame) return winterfinnerDamaged.apply(this, arguments);
    const before = input.hero.hand.filter(card => frame.original.get(card) === card.cardId)
      .map(card => ({ card, attack:card.attack, health:card.health }));
    const result = winterfinnerDamaged.apply(this, arguments);
    for (const row of before) {
      const { card } = row, attack = card.attack-row.attack, health = card.health-row.health;
      if (attack>0 || health>0) frame.growth.push({
        target:card, cardId:frame.original.get(card), sourceEntityId:source.entityId,
        sourceCardId:source.cardId, attack, health,
      });
    }
    return result;
  };
  const handProducers = [
    ['BG36_763', 'onMissionComplete', 'hero', PARROT_KIND],
    [SECOND_KILL_BUDDY,'onMinionKilled','attackingHero',SECOND_KILL_KIND],
    [STITCHED_FESTERGUT,'deathrattleSpawn','boardWithDeadEntityHero',STITCHED_KIND],
    ['BG34_171', 'deathrattleSpawn', 'boardWithDeadEntityHero', 'magnetic-volumizer'],
    ['BG36_204', 'rally', 'attackingHero', 'beast'],
    ['BG33_821', 'deathrattleSpawn', 'boardWithDeadEntityHero', BOUNTY_KIND],
    ['BG33_822', 'rally', 'attackingHero', BOUNTY_KIND],
    ['BG34_633', 'deathrattleSpawn', 'boardWithDeadEntityHero', 'keeper-chromadrake'],
  ];
  const tracedHandSources = new Set([...tracedPayoutSources, ...roadboarIds, ...handProducers.flatMap(([cardId]) => [cardId, cardId + '_G'])]);
  for (const [cardId, method, owner, kind] of handProducers) {
    const mapping = cardMappings[cardId];
    const original = mapping[method];
    mapping[method] = function(source, input) {
      const hero = input[owner];
      const before = new Set(hero.hand ?? []);
      const result = original.apply(this, arguments);
      for (const card of hero.hand ?? []) {
        if (before.has(card)) continue;
        if (kind===SECOND_KILL_KIND && card.cardId!==input.minionKilled.cardId) continue;
        if (kind===STITCHED_KIND && !card.additionalCards?.length) continue;
        if (kind==='magnetic-volumizer' && card.cardId == null) continue;
        const typedBounty = kind === BOUNTY_KIND && card.cardId == null;
        record(hero, 'season15HandArrivals', source, { card, kind,
          ...(kind===SECOND_KILL_KIND ? { copiedCardId: input.minionKilled.cardId } : {}),
          ...(typedBounty ? { resourceFamily: 'bounty' } : {}) });
      }
      return result;
    };
  }

  return {
    run(input, cards, simulate) {
      const { board, player, secrets } = input.playerBoard;
      const { hand, questRewards } = player;
      const observedDeity = storedDeity(secrets);
      const shop = board.some(entity => SHOP_IDS.has(entity.cardId));
      const scheduled = hasScheduledDeathrattle(board, hand);
      const scheduledSlots = new Map([...board, ...hand].filter(entity => COMBAT_DEATHRATTLE_IDS.has(entity.cardId))
        .map(entity => [entity.entityId, entity]));
      const bait = hasDemonBaitStock(board);
      const freeRefresh = hasFreeRefreshGift(board, questRewards);
      const recyclers = new Map(board.filter(entity=>season15RecyclerIds.has(entity.cardId))
        .map(entity=>[entity.entityId,entity]));
      const geomancer = board.some(row => row.cardId === 'BG34_Giant_305' || row.cardId === 'BG34_Giant_305_G');
      const gemsplitter = board.some(row => gemsplitterSources.has(row.cardId));
      const tavernSpellQuality = board.some(row => tavernSpellQualitySources.has(row.cardId));
      const goldrinnBlessings = board.some(row => goldrinnBlessingSources.has(row.cardId));
      const piperQuality = board.some(row => season15TimewarpedPiperIds.has(row.cardId));
      const gemRequests = geomancer || board.some(row => roadboarIds.has(row.cardId)
        || row.cardId === 'BG37_Giant_816' || row.cardId === 'BG37_Giant_816_G');
      const payoutRequests = gemRequests || board.some(row => tracedPayoutSources.has(row.cardId)
        || row.enchantments?.some(copiedHandDeathrattle));
      const spellHealth = board.some(row => blueWhelpIds.has(row.cardId));
      const initialHand = new Map(hand.map(entity => [entity.entityId, entity.cardId]));
      const trackRetainedGrowth = player.handKnown === true && hasHandStatGrowth(board, hand, 260747);
      const retainedHistory = trackRetainedGrowth ? combatHistory.bind(hand, player.handSelfCounterKnowledge, cards) : [];
      const trackLockbox = player.handKnown === true && hasLockboxDeathrattle(board, hand);
      const otherHandProducer = hasHandProducer(board.map(row => ({
        cardId: tracedHandSources.has(row.cardId) ? null : row.cardId,
        enchantments: row.enchantments?.filter(mark => !copiedHandDeathrattle(mark)),
      })), player.trinkets, 260747);
      const handObserved = player.handKnown === true;
      const training = demonHunterTraining.bind(player, cards);
      const portal = bloodfury.bind(player, cards);
      let trainingFrame = null, portalFrame = null;
      const originalDamage = Spectator.prototype.registerDamageDealt;
      if (portal) Spectator.prototype.registerDamageDealt = function (attacker, target, amount) {
        bloodfury.observeDamage(portalFrame, attacker, target, amount, cards);
        return originalDamage.apply(this, arguments);
      };
      const originalAttack = attack.doFullAttack;
      if (training) attack.doFullAttack = function (minion, board, hero) {
        if (trainingFrame?.hero === hero) trainingFrame.attacks++;
        return originalAttack.apply(this, arguments);
      };
      const samples = [];
      const original = Simulator.prototype.simulateSingleBattle;
      Simulator.prototype.simulateSingleBattle = function(playerState) {
        if (scheduledSlots.size) {
          // The SDK sanitizes initial board slots to a printed default.
          // Restore the observed instance before the first combat callback.
          for (const entity of [...playerState.board, ...playerState.player.hand]) {
            const source = scheduledSlots.get(entity.entityId);
            if (source?.cardId === entity.cardId) entity.scriptDataNum1 = source.scriptDataNum1;
          }
        }
        const hero = playerState.player;
        if (training) trainingFrame = { hero, attacks:0 };
        if (portal) portalFrame = { lower:0, upper:0 };
        const chestFrame = trackLockbox ? { initial: heldChest(hero.hand), events: [], goldens: new Set() } : null;
        const growthFrame = trackRetainedGrowth
          ? { original:new Map(hero.hand.map(card=>[card,card.cardId])), growth:[] } : null;
        if (recyclers.size) recyclerSourceFrames.set(hero,recyclers);
        if (chestFrame) lockboxFrames.set(hero, chestFrame);
        const previousHandGrowth = this.gameState.recordCombatHandGrowth;
        if (growthFrame) {
          retainedGrowthFrames.set(hero, growthFrame);
          this.gameState.recordCombatHandGrowth = ({ source, target, hero: recipient, attack, health }) => {
            if (recipient !== hero || growthFrame.original.get(target) !== target.cardId
              || ![attack, health].every(n => Number.isSafeInteger(n) && n >= 0) || !(attack || health)) return;
            growthFrame.growth.push({ target, cardId:target.cardId, sourceEntityId:source.entityId,
              sourceCardId:source.cardId, attack, health });
          };
        }
        let result;
        try { result = original.apply(this, arguments); }
        finally {
          if (recyclers.size) recyclerSourceFrames.delete(hero);
          if (chestFrame) lockboxFrames.delete(hero);
          if (growthFrame) {
            retainedGrowthFrames.delete(hero);
            this.gameState.recordCombatHandGrowth = previousHandGrowth;
          }
        }
        const deity = observedDeity && storedDeity(hero.secrets);
        const resources = (hero.season15HandArrivals ?? []).flatMap(({ card, fromNativePayout, ...context }) => {
          if (otherHandProducer && !fromNativePayout) return [];
          if (!hero.hand.includes(card)) return [];
          const { entityId, cardId, attack, health, maxAttack, maxHealth } = card;
          const quality = card.currentVolumizerQuality;
          const printedSpell = fromNativePayout && [FIXED_SPELL_KIND,FIXED_RALLY_SPELL_KIND,INVOCATION_HAND_KIND,SAMPLED_TAVERN_SPELL_KIND].includes(context.kind)
            ? printedTavernSpell(cards, cardId) : null;
          const row = { ...context, entityId, cardId: cardId ?? null, attack, health, maxAttack, maxHealth,
            ...(quality ? { volumizerQuality: quality } : {}), ...(printedSpell ? { printedSpell } : {}) };
          const parameters = card.nativeBattlecryObservation;
          if (fromNativePayout && parameters?.schema === 'current-battlecry-stock-parameters/v1')
            row.battlecryParameters = parameters;
          if (cardId === 'BG36_305') row.discardPair = [card.scriptDataNum1, card.scriptDataNum2];
          if (row.kind===STITCHED_KIND) row.additionalCards = [...card.additionalCards];
          if (cardId && cards.getCard(cardId,false)?.type === 'Minion') row.minionKeywords = [
            ['TAUNT',card.taunt],['DIVINE_SHIELD',card.divineShield],['REBORN',card.reborn],
            ['VENOMOUS',card.venomous],['WINDFURY',card.windfury],['STEALTH',card.stealth],['KEYWORD_RESILIENT',card.resilient],
          ].filter(([,active])=>active===true).map(([keyword])=>keyword);
          if (row.kind===roadboarKind) return [row];
          return matchesHandProducer(row,260747) ? [row] : [];
        });
        const finalChest = chestFrame && heldChest(hero.hand);
        const history = growthFrame && combatHistory.observe(retainedHistory.filter(({entityId,cardId}) =>
          hero.hand.some(unit => unit.entityId === entityId && unit.cardId === cardId
            && growthFrame.original.get(unit) === cardId)), hero.globalInfo);
        samples.push({
          nextRecruitPossible: hero.hpLeft > 0 && (result.result !== 'lost' || result.damageDealt < hero.hpLeft),
          ...(training ? { demonHunterTraining:{ ...training, attacks:trainingFrame.attacks,
            remainingAfter:Math.max(0,training.remainingBefore-trainingFrame.attacks) } } : {}),
          ...(portal ? { bloodfury:{ ...portal, damageLower:portalFrame.lower, damageUpper:portalFrame.upper } } : {}),
          resources: handObserved ? resources : null,
          arrivals: handObserved ? resources.length : null,
          ...(handObserved&&resources.length?{retainedHand:{
            size:hero.hand.length,
            originalEntityIds:hero.hand.filter(card=>initialHand.get(card.entityId)===card.cardId).map(card=>card.entityId),
            entityOrder:hero.hand.map(card=>card.entityId),
          }}:{}),
          ...(handObserved && otherHandProducer ? { resourceCoverage: 'attributed-subset' } : {}),
          ...(payoutRequests || hero.season15HandRequests?.length
            ? { events: handObserved ? hero.season15HandRequests ?? [] : null } : {}),
          ...((gemRequests || gemsplitter || piperQuality || hero.season15GemsplitterQualityIncreases
            || hero.season15PiperQualityIncreases || hero.season15GemQualityIncreases) && handObserved
            ? { retainedGemHand: { size: hero.hand.length,
            handMax: player.handMax, ...(otherHandProducer ? { coverage: 'attributed-subset' } : {}),
            otherGems: hero.hand.filter(card => isGem(card.cardId)
              && (!otherHandProducer || initialHand.get(card.entityId) === card.cardId)
              && !resources.some(row => [roadboarKind,TIMEWARP_GEM_KIND,TIMEWARP_KEYWORD_GEM_KIND].includes(row.kind) && row.entityId === card.entityId)).length } } : {}),
          ...(geomancer || hero.season15GemQualityIncreases ? { gemQualityIncreases: hero.season15GemQualityIncreases ?? [] } : {}),
          ...(gemsplitter || hero.season15GemsplitterQualityIncreases
            ? { gemsplitterQualityIncreases: hero.season15GemsplitterQualityIncreases ?? [] } : {}),
          ...(tavernSpellQuality || spellHealth || hero.season15TavernSpellQualityIncreases || hero.season15TavernSpellHealthGrowth
            ? { ...(tavernSpellQuality || hero.season15TavernSpellQualityIncreases
                ? { tavernSpellQualityIncreases: hero.season15TavernSpellQualityIncreases ?? [] } : {}),
              retainedTavernSpells: player.handKnown === true ? hero.hand.flatMap(({ entityId, cardId }) =>
                initialHand.get(entityId) === cardId && cards.getCard(cardId, false)?.type === 'Battleground_spell' &&
                !isGem(cardId) ? [{ entityId, cardId }] : []) : null,
            } : {}),
          ...(goldrinnBlessings || hero.season15GoldrinnBlessingCasts
            ? { goldrinnBlessingCasts: hero.season15GoldrinnBlessingCasts ?? [] } : {}),
          ...(piperQuality || hero.season15PiperQualityIncreases ? { piperQualityIncreases: hero.season15PiperQualityIncreases ?? [] } : {}),
          ...(growthFrame ? { retainedHandGrowth: [...history.gains, ...growthFrame.growth.flatMap(({target,cardId,...event}) =>
            hero.hand.includes(target) && target.cardId === cardId
              ? [{entityId:target.entityId,cardId,...event}] : [])],
            ...(history.unpriced.length ? { retainedHandGrowthUnpriced: history.unpriced } : {}) } : {}),
          ...(spellHealth || hero.season15TavernSpellHealthGrowth ? { tavernSpellHealthGrowth: hero.season15TavernSpellHealthGrowth ?? [] } : {}),
          ...(hero.season15UndeadMissionGrowth ? { undeadMissionGrowth:hero.season15UndeadMissionGrowth } : {}),
          ...(chestFrame ? { lockbox: { initial: chestFrame.initial, final: finalChest, events: chestFrame.events,
            retainedGolden: hero.hand.filter(card => chestFrame.goldens.has(card)).length,
            known: !!chestFrame.initial && !!finalChest && chestFrame.events.every(event => event.operation !== 'unbound'),
          } } : {}),
          ...(shop ? { shopIncrements: hero.currentCombatShopIncrements ?? [] } : {}),
          ...(scheduled ? { scheduledDeathrattles: hero.season15ScheduledGold ?? [] } : {}),
          ...(bait && hero.currentCombatDemonBaitIncrements ? { baitStockIncrements: hero.currentCombatDemonBaitIncrements } : {}),
          ...(freeRefresh ? { freeRefreshes: hero.globalInfo.FreeRefreshesGainedThisCombat } : {}),
          ...(deity ? { deityIncrease: { attack: deity.attack - observedDeity.attack, health: deity.health - observedDeity.health } } : {}),
          ...(hero.season15DeferredRecruitEffects ? { deferredRecruitEffects: hero.season15DeferredRecruitEffects } : {}),
        });
        return result;
      };
      try {
        const result = simulate();
        const simulationSamples = samples.slice(0, result?.simulationsRun);
        return result && { ...result, combatResources: { schemaVersion: 1, scope: resourceScope(board, hand, questRewards, 260747),
          handKnown: player.handKnown === true, sourceSha256: cards.cardsSource.sha256, iterations: simulationSamples.length,
          samples: simulationSamples, firstBattle: simulationSamples[0] ?? null, actualGainConfirmed: false } };
      } finally {
        Simulator.prototype.simulateSingleBattle = original;
        if (training) attack.doFullAttack = originalAttack;
        if (portal) Spectator.prototype.registerDamageDealt = originalDamage;
      }
    },
  };
}

module.exports = { install };
