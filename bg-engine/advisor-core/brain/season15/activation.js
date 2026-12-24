'use strict';
const _reqTemporarySpendKeywords = () => require('./temporary-spend-keywords');
const _reqEfficientEngineer = () => require('./efficient-engineer');
const _reqReverberdrake = () => require('./reverberdrake');
const _reqMinionAcquisitionNative = () => require('../minion-acquisition-native');
const _reqCryptCrawlerRecruit = () => require('./crypt-crawler-recruit');
const _reqHeroResourcePlan = () => require('../hero-resource-plan');
const _reqSdkEndTurn = () => require('../sdk-end-turn');
const _reqHeldTavernSpells = () => require('./held-tavern-spells');

const _reqTimewarpDeliverer = () => require('./timewarp-deliverer');
const _reqTempoPlan = () => require('../tempo-plan');
const _reqEconomyInvestment = () => require('../economy-investment');
const _reqHandArrivals = () => require('../activation-spell-payout');
const _reqTripleReward = () => require('../triple-reward');
const { isDeepStrictEqual: equal } = require('node:util');
const current = require('../../data/current-visible-state');
const activity = require('../../data/current-activity');
const slots = require('../../data/current-script-slots');
const races = require('../../data/current-effective-races');
const clanTrainer = require('./clan-trainer');
const graverobber = require('./timewarp-graverobber');
const willbreaker = require('./willbreaker');
const kthir = require('./timewarped-kthir');
const holmes = require('../holmes-guess');
const runtime = require('../spell-runtime-context');
const { activationProfile, SEASON15_ACTIVATION_BUILD: BUILD, season15ActivationGame } = require('../../data/activated-effects');
const { seasonCardData } = require('../../data/season-card-data');
const { ownedRecruitChoiceScope, selectionStages } = require('../../bg-choice');

const TYPES = ['MINION', 'SPELL', 'BATTLEGROUND_SPELL'];
const DISCARD_ZONES = ['GRAVEYARD', 'SETASIDE', 'REMOVEDFROMGAME'];
const sourcedDiscoveries = new Set(['discover-golden-minion', 'discover-darkmoon-prize', 'discover-minor-timewarp-minion',
  'discover-major-timewarp-card', 'discover-magnetic-minions', 'discover-matching-type-minion', 'discover-teach-tavern-spell']);
const majorityGift = 'discover-dark-gift-majority-tribe';
const deploymentEffects = new Set([...sourcedDiscoveries, majorityGift, 'increase-gold-cap',
  'guess-next-opponent-minion', willbreaker.KIND, kthir.KIND, 'generate-blood-gems',
  'consume-friendly-for-gold', 'destroy-for-temporary-copy', 'discard-for-board-blood-gems',
  'multiply-current-shop-stats', 'consume-shop-keywords', 'sell-elemental-inherit-keywords',
  'grant-friendly-stats', 'echoing-roar-two-targets', 'discard-reborn-aberrations', 'copy-random-friendly-plain',
  'cast-unholy-ritual', 'discover-copy-deathrattle', 'replay-all-end-turn', 'board-blood-gems']);
const dragonstormMark = 'BG37_311e';
const ritualMark = 'BG37_900e';
const dragonstormSpellDbf = 136015;
const tavernDiscountMark = 'BG37_231e';
const { TEMPORARY_KEYWORD_MARKS: KEYWORDS } = _reqTemporarySpendKeywords();
const integer = n => Number.isSafeInteger(n) && n >= 0;
const handPayouts = {
  'generate-known-spells': () => require('../activation-spell-payout'),
  'generate-blood-gems': () => require('../activation-gem-payout'),
};
const supported = cardId => {
  const profile = activationProfile(cardId);
  return (profile?.clientBuild === BUILD) && !Object.hasOwn(handPayouts, profile.kind);
};
const identity = e => ({ id: e.id, cardId: e.cardId, owner: e.tags.CONTROLLER, zone: e.tags.ZONE });
const observed = (e, tag) => current.currentTag(e, tag) && integer(e.tags[tag]) ? e.tags[tag] : null;
const stats = e => [observed(e, 'ATK'), observed(e, 'HEALTH')];
const stockActivation = kind => kind === 'multiply-current-shop-stats' || kind === 'consume-shop-keywords';
const visible = (e, owner, zone, types = ['MINION']) => current.visible(e, { zones: [zone], types }) && e.tags.CONTROLLER === owner;
const position = e => observed(e, 'ZONE_POSITION');
const ordered = rows => [...rows].sort((a, b) => position(a) - position(b));
const pair = entity => [slots.read(entity, 1).value, slots.read(entity, 2).value];
const parameter = (source, card, slot) => slots.read(source, slot).value
  ?? (!Object.hasOwn(source.tags, 'TAG_SCRIPT_DATA_NUM_' + slot) && card.scriptNums[slot - 1] === 0 ? 0 : null);
const activationCost = (source, card, profile) => Object.hasOwn(source.tags, 'INTERACTABLE_OBJECT_COST')
  ? observed(source, 'INTERACTABLE_OBJECT_COST') : profile.costSlot === null ? 0 : parameter(source, card, profile.costSlot);

function inspect(ctx, action, cardFor) {
  if (!ctx || ctx.mode !== 'solo' || ((ctx.game?.clientBuild ?? ctx.clientBuild) !== BUILD && (ctx.game?.clientBuild ?? ctx.clientBuild) !== 258741) || action.kind !== 'activate') return null;
  const context = runtime.stamp(ctx), profile = activationProfile(action.cardId);
  if (!context || profile?.clientBuild !== BUILD || profile.targetZone !== action.targetZone) return null;
  const source = ctx.board.find(e => e.id === action.entityId && e.cardId === action.cardId);
  const gildedDeliverer = profile.kind === 'discover-golden-minion'
    && _reqTimewarpDeliverer().gildedSource(source, ctx.playerId);
  if (!gildedDeliverer && !visible(source, ctx.playerId, 'PLAY') || observed(source, 'INTERACTABLE_OBJECT') !== 1
    || observed(source, 'EXHAUSTED') === 1 || ['SILENCED', 'DORMANT'].some(tag =>
      activity.read(source, tag).value !== false && !(gildedDeliverer && !Object.hasOwn(source.tags, tag)))) return null;
  const card = seasonCardData(BUILD).card(source.cardId);
  if (card?.type !== 'Minion') return null;
  const cost = activationCost(source, card, profile);
  const parameters = Object.fromEntries(Object.entries(profile.slots).map(([key, slot]) => [key, parameter(source, card, slot)]));
  if (!integer(cost) || !Number.isFinite(ctx.gold) || cost > ctx.gold || !Object.values(parameters).every(integer)) return null;
  const count = profile.golden ? 2 : 1;
  const result = { context, source: identity(source), cost, kind: profile.kind, count, parameters };
  const zone = profile.targetZone, shopTarget = zone === 'SHOP';
  const target = (shopTarget ? ctx.shop : zone === 'HAND' ? ctx.hand : ctx.board).find(e => e.id === action.target);
  if (zone === null ? action.target != null
    : !visible(target, shopTarget ? ctx.botPlayerId : ctx.playerId, shopTarget ? 'PLAY' : zone, zone === 'HAND' ? TYPES : ['MINION'])
      || source.id === target.id) return null;
  if (target) result.target = identity(target);
  const hasRace = (entity, race) => {
    const proven = races.read(entity, ctx, cardFor)?.races;
    return proven ? proven.some(value => value === race || value === 'ALL') : null;
  };

  if (stockActivation(profile.kind)) {
    const active = cardFor(source.cardId);
    if (active?.dbfId !== card.dbfId || active.text !== card.text) return null;
  }
  switch (profile.kind) {
    case willbreaker.KIND: {
      result.linkedSupply = willbreaker.quote(ctx,result,cardFor);
      if (!result.linkedSupply) return null;
      break;
    }
    case kthir.KIND: {
      result.handDiscard = kthir.quote(ctx,result,cardFor);
      if (!result.handDiscard) return null;
      break;
    }
    case 'guess-next-opponent-minion': {
      result.holmesChoice = holmes.inspectActivation(ctx, action, cardFor);
      if (!result.holmesChoice) return null;
      break;
    }
    case 'multiply-current-shop-stats': {
      const stock = ctx.shop.filter(e => e.tags.CARDTYPE === 'MINION');
      if (!stock.length || stock.some(e => !visible(e, ctx.botPlayerId, 'PLAY') || !stats(e).every(integer) || e.tags.DAMAGE > 0)) return null;
      result.multiplier = profile.golden ? 3 : 2;
      result.shop = stock.map(e => ({ ...identity(e), stats: stats(e) }));
      break;
    }
    case 'consume-shop-keywords':
    case 'sell-elemental-inherit-keywords': {
      if (profile.kind === 'sell-elemental-inherit-keywords') {
        result.saleValue = Object.hasOwn(target.tags, 'BACON_SELL_VALUE') ? observed(target, 'BACON_SELL_VALUE') : 1;
        if (!integer(result.saleValue)) return null;
      }
      const own = stats(source), meal = stats(target);
      if (![...own, ...meal].every(integer) || target.tags.DAMAGE > 0 || activity.read(target, 'DORMANT').value !== false) return null;
      const knowledge = require('../../data/current-bonus-keywords');
      const keys = knowledge.keysForBuild(BUILD);
      if ([source, target].some(unit => Object.entries(knowledge.knowledge(unit, BUILD)).some(([field, known]) =>
        keys.includes(knowledge.fields[field] ?? knowledge.RESILIENT_TAG) && !known))) return null;
      result.source.stats = own;
      result.target.stats = meal;
      result.statGain = meal.map(value => value * count);
      result.newKeywords = keys.filter(tag => Boolean(target.tags[tag]) && !source.tags[tag]);
      break;
    }
    case 'replay-target-end-turn': {
      if (target.id===source.id) return null;
      const cards=require('../../engine/season15-runtime').season15Runtime().cards;
      const replay=_reqEfficientEngineer().forecast(ctx,target,cards,count,cost,
        require('../end-turn-cycle').forecastEndTurnCycle);
      if (!replay) return null;
      Object.assign(result,replay);
      break;
    }
    case 'destroy-for-temporary-copy': {
      result.graverobber=graverobber.binding(ctx,source,target,cardFor);
      if (!result.graverobber) return null;
      break;
    }
    case 'replay-all-end-turn': {
      const active=cardFor(source.cardId);
      if (active?.dbfId!==card.dbfId || active.text!==card.text) return null;
      const cards=require('../../engine/season15-runtime').season15Runtime().cards;
      const plan=_reqEfficientEngineer().planAll(ctx,cards,count,cost);
      if (!plan) return null;
      Object.assign(result,plan);
      break;
    }
    case 'grant-friendly-stats': {
      const active=cardFor(source.cardId);
      if (active?.dbfId!==card.dbfId || active.text!==card.text || activity.read(target,'DORMANT').value!==false
        || profile.requiredRace && hasRace(target,profile.requiredRace)!==true) return null;
      const targetStats=stats(target), grant=profile.fromSource?stats(source).map(value=>integer(value)?value*count:null):[0,parameters.health];
      const known=require('../../data/current-bonus-keywords');
      if (![...targetStats,...grant].every(integer) || profile.keyword
        && !known.knowledge(target,BUILD)[known.fieldForTag(profile.keyword,BUILD)]) return null;
      result.target.stats=targetStats;
      if (profile.fromSource) result.source.stats=stats(source);
      result.statGain=grant;
      result.newKeywords=profile.keyword&&!target.tags[profile.keyword]?[profile.keyword]:[];
      break;
    }
    case 'echoing-roar-two-targets': {
      const active=cardFor(source.cardId),roar=_reqReverberdrake().roarPair(ctx,cardFor);
      if(!roar||active?.dbfId!==card.dbfId||active.text!==card.text||activity.read(target,'DORMANT').value!==false)return null;
      result.roar=roar;
      result.recipients=[identity(source),identity(target)];
      break;
    }
    case 'discover-darkmoon-prize':
    case 'discover-minor-timewarp-minion':
    case 'discover-major-timewarp-card':
    case 'discover-golden-minion': {
      const needsQuote = ['discover-darkmoon-prize', 'discover-minor-timewarp-minion'].includes(profile.kind);
      const maxTier = profile.kind === 'discover-darkmoon-prize' ? 4 : 7;
      if (needsQuote && observed(source, 'INTERACTABLE_OBJECT_COST') === null
        || !integer(ctx.handMax) || ctx.hand.length + count > ctx.handMax || observed(source, '4984') === 1
        || parameters.tier !== undefined && (parameters.tier < 1 || parameters.tier > maxTier)) return null;
      result.discoveryRoom = count;
      break;
    }
    case 'discover-copy-deathrattle':
      result.discoveryRoom = Math.min(count, Math.max(0, ctx.handMax - ctx.hand.length));
      break;
    case 'discover-magnetic-minions':
    case 'discover-matching-type-minion':
    case 'discover-teach-tavern-spell': {
      const active=cardFor(source.cardId);
      if (active?.dbfId!==card.dbfId || active.text!==card.text || !integer(ctx.handMax)
        || ctx.hand.length>=ctx.handMax || observed(source,'4984')===1) return null;
      if (profile.kind==='discover-magnetic-minions') {
        if (!parameters.amount) return null;
        result.count=parameters.amount;
      }
      if (profile.kind==='discover-matching-type-minion') {
        const targetTypes=races.read(target,ctx,cardFor)?.races;
        if (!targetTypes?.length || activity.read(target,'DORMANT').value!==false) return null;
        result.targetRaces=[...new Set(targetTypes)].sort();
      }
      result.discoveryRoom=Math.min(result.count,ctx.handMax-ctx.hand.length);
      break;
    }
    case majorityGift: {
      const active = cardFor(source.cardId);
      if (active?.dbfId !== card.dbfId || active.text !== card.text || parameters.minTier < 1 || parameters.minTier > 7
        || !integer(ctx.handMax) || ctx.hand.length + count > ctx.handMax || observed(source,'4984') === 1) return null;
      const types = _reqMinionAcquisitionNative();
      const majority = types.currentMajority(ctx,cardFor);
      if (majority.status !== 'bound') return null;
      result.giftPool = { races:types.possibleMajorityRaces(majority), minTier:parameters.minTier };
      break;
    }
    case 'increase-gold-cap':
      if (!integer(ctx.goldCap) || parameters.amount <= 0) return null;
      result.capacityBefore = ctx.goldCap;
      break;
    case 'multiply-lowest-attack': {
      const planned = clanTrainer.plan(ctx, profile.golden ? 3 : 2, card.dbfId);
      if (!planned) return null;
      result.clanTrainer = planned;
      result.recipients = [...planned.forced, ...planned.tied];
      break;
    }
    case 'schedule-next-purchase-buff':
      result.multiplier = profile.multiplier;
      break;
    case 'discount-current-tavern': {
      const shop = ctx.shop.filter(e => visible(e, ctx.botPlayerId, 'PLAY', TYPES));
      if (!shop.length) return null;
      result.shop = shop.map(e => ({ ...identity(e), cost: observed(e, 'COST') }));
      break;
    }
    case 'temporary-bonus-keywords':
      result.recipients = [identity(target)];
      break;
    case 'boost-held-tavern-spell': {
      if (!TYPES.slice(1).includes(target.tags.CARDTYPE) || !pair(target).every(integer)) return null;
      // The current server option authorizes the target. The printed spell
      // with two actual slots provides a separately verifiable stat pair.
      const spell = seasonCardData(BUILD).card(target.cardId);
      if (spell?.type !== 'Battleground_spell' || !spell.scriptNums.slice(0, 2).every(integer)) return null;
      result.target.slots = pair(target);
      break;
    }
    case 'discard-adjacent-for-gold': {
      const hand = ordered(ctx.hand);
      if (!hand.every((e, i) => visible(e, ctx.playerId, 'HAND', TYPES) && position(e) === i + 1)) return null;
      result.discards = hand.filter(e => Math.abs(position(e) - position(target)) <= 1).map(identity);
      break;
    }
    case 'discard-for-board-blood-gems':
    case 'board-blood-gems': {
      const live = cardFor(source.cardId), gem = ctx.bloodGemStats;
      const recipients = ctx.board.filter(e => profile.targetZone === 'HAND' || e.id !== source.id);
      if (live?.dbfId !== card.dbfId || live.text !== card.text || !gem
        || ![gem.attack, gem.health].every(integer) || gem.attack + gem.health === 0
        || parameters.amount === 0 || !recipients.length
        || recipients.some(e => !visible(e, ctx.playerId, 'PLAY') || !stats(e).every(integer))) return null;
      result.recipients = recipients.map(e => ({ ...identity(e), stats: stats(e) }));
      result.boardGems = { attack: gem.attack, health: gem.health };
      if (target) result.discards = [identity(target)];
      break;
    }
    case 'discard-reborn-aberrations': {
      const ranked = ordered(ctx.board).map(e => ({ e, eligible: hasRace(e, 'ABERRATION') }));
      const picked = [];
      for (const { e, eligible } of ranked) {
        if (picked.length === count) break;
        if (eligible === null || !position(e)) return null;
        if (eligible) picked.push(e);
      }
      if (!picked.length) return null;
      const alreadyReborn = picked.filter(e => observed(e, 'REBORN') === 1).map(e => e.id);
      // Existing Reborn leaves the selected discard and its callbacks intact.
      result.discards = [identity(target)];
      result.recipients = picked.map(identity);
      result.rebornMark = profile.rebornMark;
      result.temporaryReborn = profile.temporaryReborn === true;
      if (alreadyReborn.length) result.alreadyReborn = alreadyReborn;
      break;
    }
    case 'copy-random-friendly-plain': {
      const handMax = ctx.handMax ?? 10;
      const arrivals = Math.min(count, handMax - ctx.hand.length);
      if (arrivals <= 0) return null;
      const board = ctx.board.filter(e => visible(e, ctx.playerId, 'PLAY')
        && e.tags.BACON_TIMEWARPED !== 1 && cardFor(e.cardId)?.tags?.BACON_TIMEWARPED !== 1);
      const pool = require('../trinket-hand-arrival').originalBoardCopyTargets(board, cardFor, seasonCardData(BUILD).catalog.records);
      if (!pool.candidateCardIds.length) return null;
      const handBefore = ctx.hand.map(_reqHandArrivals().handRow).sort((a, b) => a.id - b.id);
      result.originalCopy = { ...pool, handMax, handBefore, arrivals };
      break;
    }
    case 'consume-friendly-for-gold': {
      const sourceStats = stats(source), targetStats = stats(target);
      const canonical = cardFor(source.cardId);
      if (canonical?.dbfId !== card.dbfId || canonical.text !== card.text || !integer(ctx.goldCap)
        || ![...sourceStats, ...targetStats].every(integer) || target.tags.DAMAGE > 0
        || activity.read(target, 'DORMANT').value !== false) return null;
      result.source.stats = sourceStats;
      result.target.stats = targetStats;
      result.statGain = targetStats.map(value => value * count);
      result.goldCap = ctx.goldCap;
      break;
    }
    case 'destroy-undead-for-gold':
    case 'cast-unholy-ritual':
      if (hasRace(target, 'UNDEAD') !== true) return null;
      result.recipients = [identity(target)];
      if (profile.kind === 'destroy-undead-for-gold') {
        const missions = _reqCryptCrawlerRecruit().sources(ctx, target, cardFor);
        if (missions.length) result.deathMissions = missions;
      }
      break;
    case 'dragonstorm': {
      const types = ctx.board.map(e => ({ e, eligible: hasRace(e, 'DRAGON') }));
      if (types.some(row => row.eligible === null)) return null;
      result.recipients = types.filter(row => row.eligible).map(row => identity(row.e));
      const active=cardFor(source.cardId),storm=cardFor('BG37_311'),fixed=seasonCardData(BUILD).card('BG37_311');
      if(!result.recipients.length||active?.dbfId!==card.dbfId||active.text!==card.text
        ||storm?.dbfId!==fixed.dbfId||storm.text!==fixed.text)return null;
      result.dragonstorm={spellDbfId:fixed.dbfId,pair:fixed.scriptNums.slice(0,2),basis:'fixed-spell-base'};
      break;
    }
  }
  return result;
}

function buildCandidates({ action, ctx, brain, durationMs, discardOptions = null, afterDeployment = false, forecastBudget = null }) {
  if (action.forecastOnly && !afterDeployment) return [];
  const handModel = handPayouts[activationProfile(action.cardId)?.kind];
  if (handModel) return handModel().buildCandidates({ action, ctx, brain, durationMs });
  const cardFor = id => brain.card(id);
  const targets = discardOptions ? [...discardOptions.keys()]
    : action.targetZone === null ? [null] : [...new Set(action.targets)];
  return targets.flatMap(target => {
    const input = { ...action, target }, expected = inspect(ctx, input, cardFor);
    if (!expected) return [];
    const reason = seasonCardData(BUILD).card(action.cardId).name;
    const growth = expected.boardGems && { sourceEntityId: expected.source.id, sourceCardId: expected.source.cardId,
      recipients: expected.recipients.map(row => ({ entityId: row.id, cardId: row.cardId,
        attack: expected.boardGems.attack * expected.parameters.amount,
        health: expected.boardGems.health * expected.parameters.amount })) };
    const bind = node => (afterDeployment || !node.steps?.length) && equal(inspect(node, input, cardFor), expected)
      ? { ...input, activation: { kind: expected.kind, cost: expected.cost, ...expected.parameters },
        ...(growth ? { activationGrowthExpected: growth, growthRouteIds: ['observed-activate-stat-growth'] } : {}),
        seasonActivationExpected: expected, reason: '发动' + reason + '，根据实际效果重算' } : null;
    const nominalGold = expected.saleValue ?? (expected.kind === 'discard-adjacent-for-gold' ? expected.discards.length * expected.count
      : ['destroy-undead-for-gold', 'consume-friendly-for-gold'].includes(expected.kind) ? expected.parameters.amount : null);
    const gainGold = nominalGold !== null && integer(ctx.goldCap)
      ? _reqTempoPlan().goldAfterUpgrade(ctx.gold, expected.cost, nominalGold, ctx.goldCap) - (ctx.gold - expected.cost) : null;
    const discarded = expected.discards && new Set(expected.discards.map(row => row.id));
    const shopPrices = expected.kind === 'discount-current-tavern' && expected.shop.every(row => integer(row.cost))
      ? new Map(expected.shop.map(row => [row.id, Math.max(0, row.cost - expected.parameters.amount)])) : null;
    const raisesCapacity = expected.kind === 'increase-gold-cap';
    const investment = raisesCapacity && _reqEconomyInvestment().capacityInvestment(ctx,
      { amount: expected.parameters.amount, cost: expected.cost });
    const heldBoost = expected.kind === 'boost-held-tavern-spell';
    const ends=expected.replayStats;
    const discard = discardOptions?.get(target);
    const gift=expected.kind==='grant-friendly-stats',allEnds=expected.kind==='replay-all-end-turn';
    const ritual = expected.kind === 'cast-unholy-ritual';
    const knownPrimary = Boolean(shopPrices) || heldBoost || (!!ends&&!expected.replayBoundary) || gift || ritual
      || expected.kind === 'multiply-current-shop-stats';
    const discoveryValue = expected.kind === 'discover-golden-minion'
      ? 2 * expected.count * _reqHeroResourcePlan().discoverPrior('discover-current-tier-minion', expected.parameters.tier)
      : expected.kind === 'discover-darkmoon-prize'
        ? _reqHeroResourcePlan().generatedResourceValue('generate-random-tavern-spell', ctx, expected.count).quantityValue
        : expected.giftPool ? expected.count * _reqHeroResourcePlan().discoverPrior('discover-current-tier-minion', expected.giftPool.minTier)
          : expected.discoveryRoom ? _reqMinionAcquisitionNative().unnamedAssetValue(expected.discoveryRoom) : null;
    return [{ action: bind(ctx), actionForState: bind, validate: node => !!bind(node),
      cost: expected.cost, durationMs, terminal: !knownPrimary,
      ...(discoveryValue !== null ? { apply(draft) {
        draft.flags.recruitOptionValue = (draft.flags.recruitOptionValue || 0) + discoveryValue;
      } } : {}),
      ...(expected.graverobber ? { apply(draft) { return graverobber.project(draft,expected,brain.cards); } } : {}),
      ...(expected.linkedSupply ? {modelBoundary:'linked-spell-supply-awaits-real-hand',apply(draft) {
        const count=Math.min(expected.linkedSupply.arrivals,expected.linkedSupply.usableCount);
        const value=_reqHeroResourcePlan().generatedResourceValue('generate-random-tavern-spell',ctx,count).quantityValue;
        draft.flags={...draft.flags,recruitOptionValue:(draft.flags.recruitOptionValue||0)+value};
      }} : {}),
      ...(expected.holmesChoice ? { utility: _reqMinionAcquisitionNative()
        .unnamedAssetValue(Math.min(expected.count,ctx.handMax-ctx.hand.length)) * 0.5 } : {}),
      ...(expected.originalCopy ? { utility: _reqMinionAcquisitionNative().unnamedAssetValue(expected.originalCopy.arrivals) } : {}),
      ...(expected.kind === 'destroy-undead-for-gold' && !expected.deathMissions || expected.saleValue != null ? { removeBoard: target } : {}),
      ...(discard || expected.kind === 'discard-reborn-aberrations' ? { handEntity: target } : {}),
      ...(discard ? { utility: -discard.discardRetentionValue, discardRetentionValue: discard.discardRetentionValue,
        discardRetentionForState: discard.discardRetentionForState } : {}),
      ...(expected.rebornMark && !expected.temporaryReborn ? { apply(draft) {
        for (const row of expected.recipients) {
          if (expected.alreadyReborn?.includes(row.id)) continue;
          const recipient = draft.board.find(e => e.id === row.id);
          const result = _reqSdkEndTurn().project(draft, recipient, { cards: brain.cards, projectedOrder: true,
            primaryEndOnly: true, primaryKeyword: { targetId: row.id, targetZone: 'BOARD', keyword: 'REBORN' } });
          if (result.status !== 'modeled' || result.unpriced?.length) return false;
        }
      } } : {}),
      ...(expected.boardGems ? { modelBoundary: 'season15-board-gems-require-observation', apply(draft) {
        const actor = draft.board.find(e => e.id === expected.source.id);
        const result = _reqSdkEndTurn().project(draft, actor, { cards: brain.cards, projectedOrder: true,
          primaryGeneratedGems: { targetIds: expected.recipients.map(row => row.id), count: expected.parameters.amount,
            gemStats: expected.boardGems, knownPrefixOnly: true } });
        if (result.status !== 'modeled' && !result.knownPrefix) return result;
      } } : expected.dragonstorm ? { modelBoundary:'dragonstorm-cast-awaits-current-observation', apply(draft) {
        if(!_reqHeldTavernSpells().projectSpellMarks(draft,{...expected.dragonstorm,sourceId:expected.source.id,
          marker:dragonstormMark,recipients:expected.recipients,count:expected.count}))return false;
        const source=draft.board.find(row=>row.id===expected.source.id);
        source.tags={...source.tags,EXHAUSTED:1};
        const sovereignRearms={...draft.flags?.sovereignRearms};
        delete sovereignRearms[source.id];
        draft.flags={...draft.flags,activated:{...draft.flags?.activated,[source.id]:true},sovereignRearms};
        return true;
      } } : expected.roar ? { modelBoundary:'echoing-roar-attachments-await-observation', apply(draft) {
        return _reqHeldTavernSpells().projectSpellMarks(draft,{...expected.roar,sourceId:expected.source.id,
          marker:_reqReverberdrake().marker,recipients:expected.recipients,count:expected.count});
      } } : gainGold !== null ? { gainGold, modelBoundary: 'season15-activation-outcome-observation' }
        : ritual ? { combatKnownBeforeReceipt: true, apply(draft) {
          return _reqHeldTavernSpells().projectSpellMarks(draft, {
            sourceId: expected.source.id, spellDbfId: seasonCardData(BUILD).card(expected.source.cardId).dbfId,
            marker: ritualMark, recipients: expected.recipients, copies: expected.count,
          });
        } }
        : gift||allEnds&&knownPrimary ? {}
        : expected.replayBoundary ? { modelBoundary:expected.replayBoundary }
        : expected.graverobber ? { modelBoundary:'fading-image-installation-awaits-observation' }
        : expected.holmesChoice ? { modelBoundary:'opponent-guess-awaits-choice' }
        : { modelBoundary: 'ability-result-unobserved' }),
      ...(expected.kind === 'discard-adjacent-for-gold' ? { apply(draft) {
        draft.hand = draft.hand.filter(row => !discarded.has(row.id));
      } } : {}),
      ...(expected.handDiscard ? { modelBoundary:'kthir-discard-actual-hand-receipt', apply(draft,node) {
        return kthir.project(draft,node,expected,brain.cards,forecastBudget);
      } } : {}),
      ...(expected.deathMissions ? { apply(draft,node) {
        const actor = draft.board.find(row => row.id === expected.source.id);
        const result = _reqSdkEndTurn().project(draft, actor, { cards: brain.cards, forecastBudget,
          projectedOrder: true, random: node.activationNativeRandom, primaryRecruitDeath: { targetId: target } });
        if (result.status !== 'modeled') return result;
        draft.transitionEvents.push(...result.events);
      } } : {}),
      ...(shopPrices ? { apply(draft) {
        for (const offer of draft.shop) if (shopPrices.has(offer.id)) offer.tags.COST = shopPrices.get(offer.id);
      } } : {}),
      ...(stockActivation(expected.kind) || expected.saleValue != null || gift
        ? { apply(draft) { return projectStatsAndKeywords(draft, expected, brain.cards); } } : {}),
      ...(ends ? { apply(draft) {
        for(const row of ends){const unit=draft.board.find(e=>e.id===row.id);[unit.tags.ATK,unit.tags.HEALTH]=row.after;}
        if(expected.replayArrivals?.length)draft.hand.push(...expected.replayArrivals.map(arrival=>structuredClone(arrival.row)));
      } } : {}),
      ...(raisesCapacity ? { investment, apply(draft, before) {
        _reqEconomyInvestment().projectGoldCap(before, draft, expected.parameters.amount, { raisesRecruitBase: true });
      } } : {}),
      ...(expected.kind === 'consume-friendly-for-gold' ? { apply(draft) {
        const sdk = _reqSdkEndTurn();
        const working = require('../state-semantics').cloneSharingLive(draft);
        const options = { cards: brain.cards, projectedOrder: true };
        const donor = working.board.find(unit => unit.id === expected.target.id);
        const removal = sdk.project(working, donor, { ...options, primaryRemoval: { targetId: donor.id } });
        if (removal.status !== 'modeled') return false;
        const recipient = working.board.find(unit => unit.id === expected.source.id);
        const [attack, health] = expected.statGain;
        const stats = sdk.project(working, recipient, { ...options,
          primaryStats: { targetId: recipient.id, targetZone: 'BOARD', attack, health } });
        if (stats.status !== 'modeled') return false;
        Object.assign(draft, working);
        return true;
      } } : {}),
      ...(expected.clanTrainer ? { apply(draft) { return clanTrainer.project(draft, expected, brain.cards); } } : {}),
      ...(heldBoost ? { apply(draft) {
        const spell = draft.hand.find(row => row.id === expected.target.id);
        spell.tags.TAG_SCRIPT_DATA_NUM_1 = expected.target.slots[0] + expected.parameters.attack;
        spell.tags.TAG_SCRIPT_DATA_NUM_2 = expected.target.slots[1] + expected.parameters.health;
      } } : {}),
    }];
  });
}

function rearmedSovereignCandidates({ctx,brain,durationMs}){
  if(ctx.mode!=='solo'||((ctx.game?.clientBuild??ctx.clientBuild)!==BUILD&&(ctx.game?.clientBuild??ctx.clientBuild)!==258741))return [];
  const { isSovereign }=require('./timewarp-tribal-play');
  const exhausted=ctx.board.filter(source=>isSovereign(source.cardId)&&source.tags.EXHAUSTED===1);
  if(!exhausted.length||![...ctx.hand,...ctx.shop].some(unit=>unit.tags.CARDTYPE==='MINION'
    &&races.read(unit,ctx,id=>brain.card(id))?.races.some(race=>race==='DRAGON'||race==='ALL')))return [];
  return exhausted.flatMap(source=>{
    const profile=activationProfile(source.cardId),card=seasonCardData(BUILD).card(source.cardId);
    const cost=activationCost(source,card,profile);
    if(!integer(cost))return [];
    const action={kind:'activate',entityId:source.id,cardId:source.cardId,target:null,targetZone:null,targets:[],forecastOnly:true};
    const resolve=node=>node.flags?.sovereignRearms?.[source.id]!=null
      ?buildCandidates({action,ctx:node,brain,durationMs,afterDeployment:true})[0]??null:null;
    return [{action,cost,durationMs,forecastOnly:true,terminal:true,candidateForState:resolve,
      actionForState:node=>resolve(node)?.action??null,validate:node=>!!resolve(node)}];
  });
}

function deploymentCandidates({ ctx, candidates, brain, durationMs }) {
  if (ctx.mode !== 'solo' || ((ctx.game?.clientBuild ?? ctx.clientBuild) !== BUILD && (ctx.game?.clientBuild ?? ctx.clientBuild) !== 258741)) return [];
  const planning = require('../planning-state');
  const rows = [];
  const deployments = planning.observedDeployments(ctx, candidates);
  for (const held of deployments.values()) {
    const profile = activationProfile(held.cardId);
    if (profile?.clientBuild !== BUILD || !deploymentEffects.has(profile.kind) || observed(held, 'INTERACTABLE_OBJECT') !== 1) continue;
    const card = seasonCardData(BUILD).card(held.cardId);
    const cost = activationCost(held, card, profile);
    if (!integer(cost)) continue;
    const targets = profile.targetZone === 'PLAY' ? [...ctx.board, ...deployments.values()].map(row => row.id)
      : profile.targetZone === 'SHOP' ? ctx.shop.map(row => row.id)
      : profile.targetZone === 'HAND' ? ctx.hand.map(row => row.id) : [null];
    const discard = profile.kind === 'discard-for-board-blood-gems';
    for (const target of new Set(targets)) {
      if (target === held.id) continue;
      const action = { kind: 'activate', entityId: held.id, cardId: held.cardId, target,
        targets: target == null ? [] : [target], targetZone: profile.targetZone, forecastOnly: true };
      const continuation = planning.afterDeploymentCandidate({ ctx, target: held, action, cost, durationMs,
        build: node => {
          const discardOptions = discard ? new Map(require('../recruit-candidates').rankDiscardTargets(
            action, node, brain, { amount: slots.read(node.board.find(row => row.id === held.id), profile.slots.amount).value })
            .map(row => [row.target, row])) : null;
          return buildCandidates({ action, ctx: node, brain, durationMs, afterDeployment: true, discardOptions })[0];
        } });
      rows.push({ ...continuation, forecastActivation: true });
    }
  }
  return rows;
}

function projectStatsAndKeywords(draft, expected, cards) {
  const sdk = _reqSdkEndTurn();
  const working = require('../state-semantics').cloneSharingLive(draft);
  const source = working.board.find(unit => unit.id === expected.source.id);
  const basis = { cards, projectedOrder: true, primaryEndOnly: true };
  const shop = expected.kind === 'multiply-current-shop-stats';
  const receiver=expected.kind==='grant-friendly-stats'?expected.target.id:source.id;
  const changes = shop ? expected.shop.map(({ id, stats: [attack, health] }) => ({
    targetId: id, targetZone: 'SHOP', attack: attack * (expected.multiplier - 1), health: health * (expected.multiplier - 1),
  })) : [{ targetId: receiver, targetZone: 'BOARD', attack: expected.statGain[0], health: expected.statGain[1] }];
  const applied = sdk.project(working, source, { ...basis, primaryStatSequence: changes });
  if (applied.status !== 'modeled' || applied.unpriced?.length) return false;
  if (!shop) {
    if (expected.kind === 'consume-shop-keywords') working.shop = working.shop.filter(offer => offer.id !== expected.target.id);
    for (const keyword of expected.newKeywords) {
      const recipient = working.board.find(unit => unit.id === receiver);
      const result = sdk.project(working, recipient, { ...basis, primaryKeyword: { targetId: receiver, targetZone: 'BOARD', keyword } });
      if (result.status !== 'modeled' || result.unpriced?.length) return false;
    }
  }
  Object.assign(draft, working);
  return true;
}

function validateAction(state, action, cardFor) {
  return !!action.seasonActivationExpected && season15ActivationGame(state)
    && equal(inspect(runtime.fromState(state, cardFor), action, cardFor), action.seasonActivationExpected);
}

function capture(state, action, cardFor) {
  const expected = action.seasonActivationExpected;
  const rebornMarks = expected.temporaryReborn ? _reqTemporarySpendKeywords().NECROMANCER_MARKS : new Set([expected.rebornMark]);
  const ledger = state.parser?.lifeResourceLedger?.();
  const consume = expected.kind === 'consume-friendly-for-gold' || expected.kind === 'consume-shop-keywords';
  const ids = new Set([consume || expected.saleValue != null ? expected.source : null, expected.target, ...(expected.discards ?? []), ...(expected.recipients ?? []), ...(expected.shop ?? []), ...(expected.replayStats ?? [])]
    .filter(Boolean).map(row => row.id));
  const rows = [...ids].map(id => state.entities.get(id)).filter(Boolean).map(raw => {
    const e = state.currentEntity?.(raw) ?? raw;
    const keys = expected.newKeywords ?? [];
    const sources = ['COST', 'TAG_SCRIPT_DATA_NUM_1', 'TAG_SCRIPT_DATA_NUM_2', 'ATK', 'HEALTH', ...keys].map(tag => [tag, e.tagSources?.[tag]]);
    return { ...identity(e), cost: observed(e, 'COST'), slots: pair(e), stats: stats(e),
      ...(keys.length ? { keywords: Object.fromEntries(keys.map(tag => [tag, observed(e, tag)])) } : {}),
      tagSources: structuredClone(Object.fromEntries(sources)),
      transitions: structuredClone(raw.zoneTransitions || []) };
  });
  const owner = state.humanPlayer();
  const slabHost = expected.kind === 'schedule-next-purchase-buff' ? owner?.entityId : null;
  const marks = [...state.entities.values()].filter(e => slabHost != null && e.cardId === 'BG34_950pe'
    && e.tags.CARDTYPE === 'ENCHANTMENT' && e.tags.ATTACHED === slabHost
    || (e.cardId in KEYWORDS || rebornMarks.has(e.cardId) ||
    [tavernDiscountMark, 'BG37_311e', ritualMark, clanTrainer.markId].includes(e.cardId)) && ids.has(e.tags.ATTACHED))
    .map(e => ({ id: e.id, cardId: e.cardId, attached: e.tags.ATTACHED, owner: e.tags.CONTROLLER, zone: e.tags.ZONE,
      creator: observed(e, 'CREATOR'), first: e.tagSources?.ATTACHED ?? null,
      transitions: structuredClone(e.zoneTransitions || []),
      ...([dragonstormMark, clanTrainer.markId, tavernDiscountMark].includes(e.cardId) ? { creatorDbf: observed(e, 'CREATOR_DBID'), pair: pair(e),
        pairSources: [1, 2].map(n => e.tagSources?.['TAG_SCRIPT_DATA_NUM_' + n]) } : {}) }));
  const goldChange = consume || expected.saleValue != null || stockActivation(expected.kind)
    || expected.kind === 'discard-adjacent-for-gold' || expected.kind === 'destroy-undead-for-gold';
  const goldEvents = goldChange ? (ledger?.events ?? []).filter(e => e.entityId === state.humanPlayer()?.entityId
    && ['RESOURCES', 'TEMP_RESOURCES', 'RESOURCES_USED'].includes(e.tag)
    && e.causes?.some(frame => frame.entityId === action.entityId && frame.cardId === action.cardId && frame.type === 'POWER')) : [];
  const capacity = expected.kind === 'increase-gold-cap' ? _reqEconomyInvestment().captureCapacity(state) : null;
  return { context: runtime.observedStamp(state), build: state.parser.clientBuild, line: state.parser.lineNumber,
    ...(expected.linkedSupply?{linkedSupply:willbreaker.capture(state,action)}:{}),
    ...(expected.handDiscard?{handDiscard:kthir.capture(state,action)}:{}),
    ...(expected.replayArrivals?.length?{replayHand:_reqHandArrivals().captureArrivalInventory(state)}:{}),
    ...(expected.deathMissions?{deathMissions:_reqCryptCrawlerRecruit().capture(state,expected.deathMissions,cardFor)}:{}),
    ...(expected.holmesChoice?{holmesChoice:holmes.captureActivation(state,action)}:{}),
    ...(expected.graverobber?{fadingImages:graverobber.markerProof(state,expected)}:{}),
    ...(slabHost != null ? { slabHost } : {}),
    ...(capacity ? { capacity } : {}),
    stream: ledger?.streamId, epoch: ledger?.epoch, lost: ledger?.lost,
    goldCap: _reqEconomyInvestment().observedGoldCap(state),
    expected: inspect(runtime.fromState(state, cardFor), action, cardFor), rows, marks,
    ...(expected.roar?{roar:{marks:_reqReverberdrake().captureMarks(state,expected.recipients,expected.roar.spellDbfId),
      frames:ledger?.identityFrames.filter(frame=>frame.cardId===_reqReverberdrake().spell)??[]}}:{}),
    ...(expected.originalCopy ? { originalCopy: { ..._reqHandArrivals().captureArrivalInventory(state),
      generatedAcquisition: _reqTripleReward().captureGeneratedAcquisition(state, cardFor),
      tripleCheckerFrames: (ledger?.identityFrames || []).filter(f => f.cardId === 'TB_BaconShop_CheckTriples'
        && f.type === 'POWER' && f.owner === expected.context.playerId && f.channel === 'PowerTaskList'
        && f.completed && f.completedAtSource?.channel === 'PowerTaskList') } } : {}),
    choice: require('../../bg-choice').ownedRecruitChoiceScope(state, state.pendingChoice, { maxSelections: expected.count }),
    frames: (ledger?.identityFrames || []).filter(f => f.type === 'POWER' && f.entityId === action.entityId
      && f.cardId === action.cardId && f.owner === expected.context.playerId && f.channel === 'PowerTaskList'
      && (f.targetId || null) === (action.target ?? null)),
    goldEvents,
    ...(sourcedDiscoveries.has(expected.kind) ? { delivery: _reqTimewarpDeliverer().capture(state, expected) } : {}),
    ...(expected.giftPool ? { giftDelivery:captureGiftActivation(state, action, expected.giftPool) } : {}),
  };
}

function captureGiftActivation(state, action, pool) {
  const settlement = require('../dark-gift-settlement');
  const source = state.entities.get(action.entityId);
  const facts = seasonCardData(BUILD).catalog.records;
  const choices = source ? settlement.sourceGiftChoices(state,source).map(({choice,receipt}) =>
    ({...receipt,matchesPool:settlement.matchesGiftPool(choice,facts,pool)})) : [];
  const payment = require('../receipts/gold-payment').captureGoldPayment(state,action);
  payment.events = payment.events.filter(event=>state.parser.completedTaskLists.has(event.taskListId));
  return { choices, payment };
}

function verifyGiftActivation(expected, before, after, receipt) {
  const choices = after.giftDelivery.choices.filter(choice=>choice.activation?.line > before.line);
  if (!choices.length || choices.some(choice=>!choice.matchesPool
    || choice.activation.frameId !== choices[0].activation.frameId)) return 'unobserved';
  const frameId = choices[0].activation.frameId;
  const payment = require('../receipts/gold-payment').observedGoldPayment(before.giftDelivery.payment,after.giftDelivery.payment,expected);
  if (!payment || payment.paid > 0 && payment.frameId !== frameId) return 'unobserved';
  Object.assign(receipt,{status:'choice-open',inputConfirmed:true,frameId,goldPaid:payment.paid,choices});
  const choicesMade = choices.flatMap(choice=>choice.selectedEntityIds??[]);
  const arrivals = choices.flatMap(choice=>choice.actualGainConfirmed?choice.arrivals:[]);
  if (choicesMade.length !== expected.count || arrivals.length !== expected.count
    || new Set(arrivals.map(row=>row.arrivalEntityId)).size !== expected.count) return 'unobserved';
  Object.assign(receipt,{status:'primary-confirmed',primaryEffectConfirmed:true,arrivals});
  return 'confirmed';
}

const {newAttachmentInFrame:attached} = current;

function accumulatedDragonstorm(expected, before, after, root) {
  const basePair = expected.dragonstorm.pair;
  const inFrame = source => source?.channel === 'PowerTaskList' && source.line > root.line
    && source.line <= root.completedAtSource.line;
  const grants=[];
  for(const recipient of expected.recipients){
    const matches = mark => mark.cardId === dragonstormMark && mark.creatorDbf === dragonstormSpellDbf
      && mark.owner === recipient.owner && mark.attached === recipient.id && mark.zone === 'PLAY';
    const prior = new Map(before.filter(matches).map(mark => [mark.id, mark]));
    const current = after.filter(matches);
    const totals = [0, 0];
    for (const mark of current) {
      const previous = prior.get(mark.id);
      if (!previous && !attached(mark, root, before)) continue;
      if (!mark.pair.every(integer) || previous && !previous.pair.every(integer)) return null;
      for (const [axis, value] of mark.pair.entries()) {
        const delta = value - (previous?.pair[axis] ?? 0);
        if (delta < 0 || delta > 0 && !inFrame(mark.pairSources[axis])) return null;
        totals[axis] += delta;
      }
      prior.delete(mark.id);
    }
    if(prior.size||totals.some((total,axis)=>total<basePair[axis]*expected.count)
      ||grants.length&&!equal(grants[0].pair,totals))return null;
    grants.push({entityId:recipient.id,cardId:recipient.cardId,pair:totals});
  }
  return grants;
}

function verify(action, before, after) {
  const e = action.seasonActivationExpected, a = before?.seasonActivationProof, b = after?.seasonActivationProof;
  const result = { status: 'unobserved', inputConfirmed: false, primaryEffectConfirmed: false, trainingLabel: false };
  action.seasonActivationReceipt = result;
  const capturedQuote = e.kind === 'discount-current-tavern' && a?.expected?.kind === e.kind
    ? { ...a.expected, shop: a.expected.shop.map((row, index) => ({ ...row, cost: row.cost ?? e.shop[index]?.cost })) }
    : a?.expected;
  if (!a || !b || (a.build !== BUILD && a.build !== 258741) || (b.build !== BUILD && b.build !== 258741) || !equal(e, capturedQuote) || !equal(a.context, b.context)
    || a.lost || b.lost || !a.stream || a.stream !== b.stream || a.epoch !== b.epoch || !(b.line > a.line)) return 'unobserved';
  if (sourcedDiscoveries.has(e.kind)) return _reqTimewarpDeliverer().verify(e, a, b, result);
  if (e.giftPool) return verifyGiftActivation(e, a, b, result);
  if (e.holmesChoice) {
    const receipt = holmes.verifyActivation(e.holmesChoice, a.holmesChoice, b.holmesChoice);
    if (!receipt || before.gold !== after.gold) return 'unobserved';
    Object.assign(result, receipt, { status:'choice-open', inputConfirmed:true });
    return 'confirmed';
  }
  const found = b.frames.filter(f => f.line > a.line && f.completed && f.completedAtSource?.channel === 'PowerTaskList'
    && f.completedAtSource.line <= b.line);
  const choice = b.choice;
  if (e.kind === 'discover-copy-deathrattle' && choice?.sourceEntityId === e.source.id && choice.sourceCardId === e.source.cardId
    && a.choice?.choiceId !== choice.choiceId && after.gold === before.gold - e.cost) {
    Object.assign(result, { status: 'choice-open', inputConfirmed: true, choiceId: choice.choiceId });
    return 'confirmed';
  }
  if (found.length !== 1) return 'unobserved';
  const root = found[0], end = root.completedAtSource.line;
  Object.assign(result, { status: 'input-confirmed', inputConfirmed: true, frameId: root.frameId });
  const same = (old, row) => old.id === row?.id && old.cardId === row.cardId && old.owner === row.owner;
  const rowAfter = old => b.rows.find(row => same(old, row));
  const tagInFrame = (row, tag) => row?.tagSources?.[tag]?.channel === 'PowerTaskList'
    && row.tagSources[tag].line >= root.line && row.tagSources[tag].line <= end;
  const departed = (old, zones) => {
    const row = rowAfter(old);
    return row && zones.includes(row.zone) && row.transitions.some(z => !z.initial && z.cardId === old.cardId
      && z.from === old.zone && z.to === row.zone && z.channel === 'PowerTaskList' && z.causes?.some(c => c.frameId === root.frameId));
  };
  const marks = b.marks.filter(m => attached(m, root, a.marks));
  const hasMarks = (recipients, cardId, minimum) => recipients.every(row => marks.filter(m => m.cardId === cardId
    && m.attached === row.id && m.owner === row.owner).length >= minimum);
  const netGold = after.gold - before.gold + e.cost;
  const paid = netGold === 0;
  const stockDebits = stockActivation(e.kind) ? b.goldEvents.filter(event => event.line >= root.line && event.line <= end
    && event.channel === 'PowerTaskList' && event.causes.at(-1)?.frameId === root.frameId) : [];
  const stockPaid = paid && stockDebits.every(event => integer(event.prev) && integer(event.value))
    && stockDebits.reduce((total, event) => total + Math.max(0, event.tag === 'RESOURCES_USED'
      ? event.value - event.prev : event.prev - event.value), 0) === e.cost;
  const statDelta = (old, delta) => {
    const next = rowAfter(old);
    return next?.zone === 'PLAY' && delta.every((n, i) => next.stats[i] === old.stats[i] + n
      && (!n || tagInFrame(next, ['ATK', 'HEALTH'][i])));
  };
  const income = nominal => {
    const amount = integer(a.goldCap) && a.goldCap === b.goldCap
      ? _reqTempoPlan().goldAfterUpgrade(before.gold, e.cost, nominal, a.goldCap) - (before.gold - e.cost) : nominal;
    if (netGold !== amount || amount > 0 && !b.goldEvents.some(event => event.line >= root.line
      && event.line <= end && event.causes.some(c => c.frameId === root.frameId))) return false;
    result.observedGoldGain = amount;
    return true;
  };
  let confirmed = false;
  switch (e.kind) {
    case willbreaker.KIND: {
      const receipt=willbreaker.verify(e,a,b,root,before,after);
      confirmed=!!receipt;
      if (receipt) Object.assign(result,receipt);
      break;
    }
    case kthir.KIND: {
      const receipt=kthir.verify(e,a,b,root);
      confirmed=!!receipt;
      if (receipt) Object.assign(result,receipt);
      break;
    }
    case 'multiply-current-shop-stats':
      confirmed = stockPaid && e.shop.every(row => statDelta(row, row.stats.map(n => n * (e.multiplier - 1))));
      if (confirmed) Object.assign(result, { goldPaid: e.cost, multiplier: e.multiplier, updatedOfferIds: e.shop.map(row => row.id) });
      break;
    case 'consume-shop-keywords':
    case 'sell-elemental-inherit-keywords': {
      const actor = rowAfter(e.source);
      const sale = e.saleValue != null;
      confirmed = statDelta(e.source, e.statGain) && departed(e.target, DISCARD_ZONES)
        && e.newKeywords.every(tag => actor?.keywords[tag] > 0 && tagInFrame(actor, tag))
        && (sale ? income(e.saleValue) : stockPaid);
      if (confirmed) Object.assign(result, { goldPaid: e.cost, statGain: e.statGain, gainedKeywords: e.newKeywords,
        ...(sale ? { soldEntityId: e.target.id } : { consumedEntityId: e.target.id }) });
      break;
    }
    case 'destroy-for-temporary-copy': {
      const images=b.fadingImages.filter(mark=>attached(mark,root,a.fadingImages));
      confirmed=paid&&departed(e.target,DISCARD_ZONES)&&images.length===1;
      if (confirmed) Object.assign(result,{destroyedEntityId:e.target.id,installedFadingImage:images[0].id,
        summonReferenceId:images[0].reference,copyCount:e.graverobber.count,futureSummonConfirmed:false});
      break;
    }
    case 'replay-target-end-turn':
    case 'replay-all-end-turn': {
      const triggers=root.targetEndTurns??[];
      const triggered=source=>triggers.filter(row=>row.entityId===source.id&&row.cardId===source.cardId).length;
      const repeatConfirmed=e.target ? triggered(e.target)===e.count&&triggers.length===e.count
        : e.replaySources.every(source=>triggered(source)>=e.count);
      const arrivals=_reqEfficientEngineer().verifyArrivals(e.replayArrivals??[],a.replayHand,b.replayHand,triggers);
      confirmed=paid&&arrivals!==null&&repeatConfirmed&&e.replayStats.every(row=>{
        const old=a.rows.find(candidate=>same(row,candidate)),next=rowAfter(row);
        return old?.zone==='PLAY'&&next?.zone==='PLAY'&&equal(old.stats,row.before)&&equal(next.stats,row.after)
          &&['ATK','HEALTH'].every((tag,index)=>row.before[index]===row.after[index]||tagInFrame(next,tag));
      });
      if (confirmed) Object.assign(result,{replayedEndTurns:triggers,projectedStatsConfirmed:e.replayStats.length>0,
        ...(arrivals.length?{arrivals}: {})});
      break;
    }
    case 'grant-friendly-stats': {
      const recipient=rowAfter(e.target);
      confirmed=paid&&statDelta(e.target,e.statGain)
        &&e.newKeywords.every(keyword=>recipient?.keywords[keyword]>0&&tagInFrame(recipient,keyword));
      if (confirmed) Object.assign(result,{targetEntityId:e.target.id,statGain:e.statGain,gainedKeywords:e.newKeywords});
      break;
    }
    case 'echoing-roar-two-targets': {
      const closed=frame=>frame.completed&&frame.line>root.line&&frame.completedAtSource?.line<=end;
      const attached=_reqReverberdrake().settledMarks(root,closed,b.roar.frames,a.roar.marks,b.roar.marks,e.recipients,e.count);
      confirmed=paid&&!!attached&&e.recipients.every(recipient=>rowAfter(recipient)?.zone==='PLAY');
      if(confirmed)Object.assign(result,{installedRoars:attached,futureGrowthConfirmed:false});
      break;
    }
    case 'schedule-next-purchase-buff': {
      const installed = marks.find(mark => mark.cardId === 'BG34_950pe' && mark.attached === a.slabHost
        && a.slabHost === b.slabHost && mark.owner === e.context.playerId && mark.creator === e.source.id);
      if (paid && installed) {
        Object.assign(result, { installationConfirmed: true, markEntityId: installed.id, purchaseGainConfirmed: false });
        confirmed = true;
      }
      break;
    }
    case 'discount-current-tavern': {
      const changed = e.shop.filter(row => {
        const prior = a.rows.find(item => same(row, item)), next = rowAfter(row);
        return integer(prior?.cost) && prior.cost > 0 && next?.zone === 'PLAY' && integer(next.cost)
          && prior.cost - next.cost === Math.min(prior.cost, e.parameters.amount) && tagInFrame(next, 'COST');
      });
      const creatorDbf = seasonCardData(BUILD).card(e.source.cardId).dbfId;
      const applied = e.shop.map(row => marks.find(mark => mark.cardId === tavernDiscountMark
        && mark.attached === row.id && mark.owner === e.context.playerId && mark.creator === e.source.id
        && mark.creatorDbf === creatorDbf && mark.pair[0] === e.parameters.amount
        && mark.pairSources[0]?.channel === 'PowerTaskList'
        && mark.pairSources[0].line >= root.line && mark.pairSources[0].line <= end));
      result.observedOfferIds = changed.map(row => row.id);
      if (applied.every(Boolean)) result.discountAttachmentIds = applied.map(mark => mark.id);
      confirmed = paid && (applied.every(Boolean) || changed.length > 0
        && e.shop.every(row => row.cost === 0 || changed.includes(row)));
      break;
    }
    case 'temporary-bonus-keywords': {
      const effects = marks.filter(m => m.attached === e.target.id && m.owner === e.target.owner && m.cardId in KEYWORDS);
      result.observedKeywords = effects.map(m => KEYWORDS[m.cardId]);
      result.temporaryKeywordMarkIds = effects.map(m => m.id);
      result.expiryObserved = false;
      confirmed = paid && effects.length === e.parameters.amount;
      break;
    }
    case 'increase-gold-cap': {
      const amount = e.parameters.amount;
      const applied = paid && a.capacity.capacity === e.capacityBefore
        && _reqEconomyInvestment().capacityApplication(action, a.capacity, b.capacity, amount, { castFrame: root.frameId });
      if (applied?.currentGoldGain === 0) {
        Object.assign(result, { capacityIncrease: amount, capacityBefore: e.capacityBefore,
          capacityAfter: b.capacity.capacity, currentGoldGain: 0, capacityApplication: applied });
        confirmed = true;
      }
      break;
    }
    case 'multiply-lowest-attack': {
      const recipients = paid && clanTrainer.receipt(e, marks, a.rows, b.rows);
      if (recipients) result.observedRecipients = recipients;
      confirmed = Boolean(recipients);
      break;
    }
    case 'boost-held-tavern-spell': {
      const target = rowAfter(e.target);
      confirmed = paid && target?.zone === 'HAND' && [e.parameters.attack, e.parameters.health].every((delta, i) =>
        target.slots[i] === e.target.slots[i] + delta && (!delta || tagInFrame(target, 'TAG_SCRIPT_DATA_NUM_' + (i + 1))));
      break;
    }
    case 'discard-adjacent-for-gold':
      confirmed = e.discards.every(row => departed(row, DISCARD_ZONES)) && income(e.discards.length * e.count);
      break;
    case 'discard-for-board-blood-gems':
    case 'board-blood-gems': {
      const gain = [e.boardGems.attack, e.boardGems.health].map(n => n * e.parameters.amount);
      const applied = e.recipients.filter(row => statDelta(row, gain));
      result.observedRecipients = applied.map(row => ({ entityId: row.id, cardId: row.cardId, statGain: gain }));
      confirmed = paid && applied.length === e.recipients.length
        && (e.kind === 'board-blood-gems' || departed(e.target, DISCARD_ZONES));
      if (confirmed && e.target) result.discardedEntityId = e.target.id;
      break;
    }
    case 'discard-reborn-aberrations': {
      const rebornMarks = e.temporaryReborn ? _reqTemporarySpendKeywords().NECROMANCER_MARKS : new Set([e.rebornMark]);
      const applied = marks.filter(m => rebornMarks.has(m.cardId) && m.owner === e.context.playerId
        && m.creator === e.source.id && e.recipients.some(target => target.id === m.attached));
      const markIds = applied.map(m => m.id);
      if (e.temporaryReborn) Object.assign(result, { temporaryKeywordMarkIds: markIds, expiryObserved: false });
      else result.rebornMarkIds = markIds;
      confirmed = paid && e.discards.every(row => departed(row, DISCARD_ZONES))
        && e.recipients.every(row => e.alreadyReborn?.includes(row.id) || applied.some(mark => mark.attached === row.id));
      break;
    }
    case 'copy-random-friendly-plain': {
      const p = a.originalCopy, q = b.originalCopy;
      const expected = { ...e.originalCopy, owner: e.context.playerId, sourceEntityId: e.source.id,
        sourceCardId: e.source.cardId, heroCardId: p.generatedAcquisition.heroCardId, requested: e.count };
      const ownsArrival = (row, raw) => {
        const copiedFrom = observed(raw, 'COPIED_FROM_ENTITY_ID');
        return row.cardType === 'MINION' && expected.targets.some(t =>
          (t.cardId === row.cardId || t.originalCardId === row.cardId)
          && (copiedFrom == null || copiedFrom === t.entityId));
      };
      const arrivalFrame = zone => zone.channel === 'PowerTaskList' && zone.to === 'HAND'
        && zone.line <= end && zone.causes?.some(f => f.frameId === root.frameId);
      if (!paid || p.handMax !== expected.handMax || q.handMax !== expected.handMax) break;
      const handCards = snapshot => ({ handCards: snapshot.hand.map(row => ({ ..._reqHandArrivals().handRow(row), creator: row.tags.CREATOR })) });
      const beforeHand = handCards(p), afterHand = handCards(q);
      const ownedHandArrival = (row, raw) => ownsArrival(row, raw) && raw.zoneTransitions?.some(arrivalFrame);
      const direct = _reqHandArrivals().verifyArrivals(expected, p, q, beforeHand, afterHand, {
        acceptCard: ownedHandArrival,
      });
      // The copy POWER and the triple checker can be siblings within the same activation PLAY.
      const play = root.parents?.findLast(frame => frame.type === 'PLAY' && frame.entityId === e.source.id
        && frame.cardId === e.source.cardId && frame.owner === e.context.playerId
        && frame.channel === 'PowerTaskList' && frame.line > a.line);
      const mergeRoot = play ?? root;
      const merged = !direct && _reqTripleReward().verifyGeneratedAcquisition(expected, p, q, beforeHand, afterHand, {
        creatorIds: [e.source.id], acceptCard: ownedHandArrival, acceptDirectCard: ownsArrival,
        matchEffectCause: (zone, frame) => frame.frameId === mergeRoot.frameId && (play || zone.line <= end) ? frame : null,
        tripleCheckerFrames: play ? q.tripleCheckerFrames : null,
        directMergeFromSetaside: true,
      });
      const ids = direct ? afterHand.handCards.filter(row => !p.existingIds.includes(row.id)).map(row => row.id) : merged.incomingIds ?? [];
      const arrivals = ids.map(id => q.generatedAcquisition.rows.find(row => row.id === id));
      confirmed = (direct || merged.confirmed) && new Set(arrivals.map(row => row.cardId)).size === 1;
      if (confirmed) {
        result.arrivals = arrivals.map(row => ({ entityId: row.id, cardId: row.cardId }));
        if (merged.confirmed) action.generatedAcquisitionReceipt = { ...merged, status: 'confirmed' };
      }
      break;
    }
    case 'consume-friendly-for-gold': {
      const actor = rowAfter(e.source);
      const statGain = e.statGain.every((delta, i) => actor?.stats[i] === e.source.stats[i] + delta
        && (!delta || tagInFrame(actor, ['ATK', 'HEALTH'][i])));
      const changes = b.goldEvents.filter(event => event.line >= root.line && event.line <= end
        && event.channel === 'PowerTaskList' && event.causes.at(-1)?.frameId === root.frameId);
      const amounts = changes.map(({ tag, prev, value }) => integer(prev) && integer(value)
        ? (value - prev) * (tag === 'RESOURCES_USED' ? -1 : 1) : NaN);
      const debit = amounts.filter(n => n < 0).reduce((sum, n) => sum - n, 0);
      const credit = amounts.filter(n => n > 0).reduce((sum, n) => sum + n, 0);
      const capped = _reqTempoPlan().goldAfterUpgrade(before.gold, e.cost, e.parameters.amount, e.goldCap);
      confirmed = actor?.zone === 'PLAY' && statGain && departed(e.target, ['GRAVEYARD', 'REMOVEDFROMGAME'])
        && a.goldCap === e.goldCap && b.goldCap === e.goldCap && amounts.every(Number.isFinite)
        && debit === e.cost && credit === netGold && after.gold === capped;
      if (confirmed) Object.assign(result, { consumedEntityId: e.target.id, statGain: e.statGain,
        goldPaid: debit, nominalGoldGain: e.parameters.amount, observedGoldGain: credit, futureIncomeConfirmed: false });
      break;
    }
    case 'destroy-undead-for-gold':
      confirmed = departed(e.target, ['GRAVEYARD']) && income(e.parameters.amount);
      if (confirmed && e.deathMissions)
        result.deathMissions = _reqCryptCrawlerRecruit().receipt(e.deathMissions,a.deathMissions,b.deathMissions,root);
      break;
    case 'cast-unholy-ritual':
      confirmed = paid && hasMarks(e.recipients, ritualMark, e.count);
      break;
    case 'dragonstorm': {
      result.rearmObserved=false;
      const grants=paid&&accumulatedDragonstorm(e,a.marks,b.marks,root);
      confirmed=!!grants;
      if(confirmed)Object.assign(result,{enchantmentGrants:grants,futureGrowthConfirmed:false});
      break;
    }
  }
  if (!confirmed) return 'unobserved';
  Object.assign(result, { status: 'primary-confirmed', primaryEffectConfirmed: true });
  return 'confirmed';
}

const chameleonMarkId = 'BG37_321e';
const chameleon = cardId => activationProfile(cardId)?.kind === 'discover-copy-deathrattle';
const chameleonMarks = (state, sourceEntityId) => [...state.entities.values()]
  .filter(e => e.cardId === chameleonMarkId && e.tags.ATTACHED === sourceEntityId);

function captureChameleonChoice(state, choice) {
  if (!chameleon(choice?.source) || !season15ActivationGame(state)) return null;
  const maxSelections = activationProfile(choice.source).golden ? 2 : 1;
  const scope = ownedRecruitChoiceScope(state, choice, { maxSelections });
  if (!scope) return null;
  const source = state.entities.get(scope.sourceEntityId);
  if (source?.cardId !== scope.sourceCardId || !visible(source, scope.playerId, 'PLAY')) return null;
  const ledger = state.parser.lifeResourceLedger();
  return { scope, maxSelections, line: state.parser.lineNumber, stream: ledger.streamId, epoch: ledger.epoch,
    existingIds: chameleonMarks(state, source.id).map(e => e.id) };
}

function chameleonChoiceReceipt(state, choice, boundary) {
  if (!boundary || !season15ActivationGame(state)) return null;
  const scope = boundary.scope, source = state.entities.get(scope.sourceEntityId);
  const result = { status: 'selection-unobserved', choiceId: scope.choiceId, sourceEntityId: scope.sourceEntityId,
    sourceCardId: scope.sourceCardId, inputConfirmed: true, primaryEffectConfirmed: false, expiryObserved: false,
    supersedesStatus: 'choice-open', trainingLabel: false };
  if (scope.gameId !== state.gameId || scope.turn !== state.turn || state.phase !== 'recruit'
    || scope.playerId !== state.humanPlayer()?.playerId || !visible(source, scope.playerId, 'PLAY')
    || source.cardId !== scope.sourceCardId) return result;
  const history = state.choiceHistory.get(scope.choiceId) ?? choice;
  const stages = selectionStages(history, scope.sourceEntityId, scope.gameId, scope.turn, scope.playerId);
  if (!stages.offers || !stages.authoritative || history.offerConflict || history.clientConflict
    || stages.authIds.length > boundary.maxSelections) return result;
  const selected = stages.authIds;
  const season = seasonCardData(BUILD), selections = selected.map(entityId => {
    const cardId = history.cardIds?.[history.entityIds.indexOf(entityId)], definition = season.card(cardId);
    return definition?.mechanics?.includes('DEATHRATTLE') ? { entityId, cardId, dbfId: definition.dbfId } : null;
  });
  if (selections.some(row => !row)) return result;
  Object.assign(result, { status: 'selection-observed', selections });
  const ledger = state.parser.lifeResourceLedger();
  if (ledger.lost || ledger.streamId !== boundary.stream || ledger.epoch !== boundary.epoch) return result;
  const marks = chameleonMarks(state, scope.sourceEntityId).filter(e => !boundary.existingIds.includes(e.id)
    && visible(e, scope.playerId, 'PLAY', ['ENCHANTMENT']) && observed(e, 'CREATOR') === source.id
    && current.currentTag(e, 'ATTACHED') && [2, ...(Object.hasOwn(e.tags, 'TAG_SCRIPT_DATA_NUM_1') ? [1] : [])].every(slot => {
      const proof = e.tagSources?.[`TAG_SCRIPT_DATA_NUM_${slot}`];
      return proof?.channel === 'PowerTaskList' && proof.line > boundary.line;
    }));
  result.arrivals = selections.flatMap(({entityId,cardId}) => {
    const entity = state.entities.get(entityId);
    if (entity?.tags.CONTROLLER !== scope.playerId) return [];
    const arrival = entity.zoneTransitions?.find(move => move.from === 'SETASIDE' && move.to === 'HAND'
      && move.cardId === cardId && move.channel === 'PowerTaskList'
      && move.line > boundary.line);
    return arrival ? [{entityId,cardId,arrivalLine:arrival.line}] : [];
  });
  result.actualGainConfirmed = result.arrivals.length === selections.length;
  result.copiedDeathrattles = selections.flatMap(selected => {
    const i = marks.findIndex(mark => (!Object.hasOwn(mark.tags, 'TAG_SCRIPT_DATA_NUM_1') || slots.read(mark, 1).value === selected.entityId)
      && slots.read(mark, 2).value === selected.dbfId);
    if (i < 0) return [];
    const [mark] = marks.splice(i, 1);
    return [{ ...selected, enchantmentId: mark.id, appliedLine: mark.tagSources.TAG_SCRIPT_DATA_NUM_2.line }];
  });
  if (result.copiedDeathrattles.length === selections.length) {
    Object.assign(result, { status: 'copied-deathrattle-observed', primaryEffectConfirmed: true });
  }
  return result;
}

module.exports = { supported, inspect, buildCandidates, deploymentCandidates, rearmedSovereignCandidates,
  validateAction, capture, verify, captureChameleonChoice, chameleonChoiceReceipt };
