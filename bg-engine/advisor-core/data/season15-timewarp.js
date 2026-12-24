'use strict';

const { isSeason15Build, seasonCardData } = require('./season-card-data');
const { currentTag } = require('./current-visible-state');

const SOURCE = 'BG34_BlackMarket';
const LEAVE = 'BG34_BlackMarket_Skip';
const INVESTMENT = 'BG34_Treasure_300';
const ARMOR_STASH = 'BG34_Treasure_934';
const sequentialMinionDiscoveries = new Map([
  ['BG34_Treasure_903', { count:3, tier:'tavern' }],
  ['BG34_Treasure_919', { count:2, tier:7 }],
  ['BG34_Treasure_953', { count:2, chronumCosts:[1,2] }],
]);
const EXTRA_CHRONUM = 'BACON_BLACK_MARKET_EXTRA_CHRONUM';
const ETERNUS_POWER = 'BG37_HERO_301p';
const ETERNUS_LOCK = 'BG27_HERO_801p2e';
const HERO_VISITS = new Set(['BG34_HERO_000p', 'BG34_HERO_004p', ETERNUS_POWER]);
const EDITION_TAG = { minor: 'UNKNOWN_4466', major: 'UNKNOWN_4467' };
// These records retain client stock flags but were absent from Blizzard's 37.2 stock lists.
const CLIENT_ONLY = new Set([
  'BG34_Giant_008', 'BG34_Giant_078', 'BG34_Giant_105', 'BG34_Giant_207', 'BG34_Giant_210',
  'BG34_Giant_211', 'BG34_Giant_212', 'BG34_Giant_304', 'BG34_Giant_322', 'BG34_Giant_323',
  'BG34_Giant_325', 'BG34_Giant_330', 'BG34_Giant_361', 'BG34_Giant_601', 'BG34_Giant_674',
  'BG34_Giant_675', 'BG34_Giant_678', 'BG34_PreMadeChamp_038', 'BG34_PreMadeChamp_058',
  'BG34_PreMadeChamp_090', 'BG34_Treasure_950',
]);
const OFFICIALLY_REMOVED = new Set(['BG34_Giant_674', 'BG34_Giant_675']);
const stock = new Map();
function deliveryFor(printed) {
  if (!printed) return 'unobserved';
  if (printed.type !== 'BATTLEGROUND_SPELL' || !/购买时施放/.test(printed.templateText ?? printed.text ?? '')) return 'hand';
  return printed.rawTags?.BACON_EVOLUTION_CARD_ID ? 'second-hero-power' : 'cast-on-purchase';
}

function timewarpStock(clientBuild, edition) {
  const season = seasonCardData(clientBuild);
  const tag = EDITION_TAG[edition];
  if (!season || !tag) return null;
  if (!stock.has(edition)) {
    const rows = Object.values(season.catalog.records).filter(({ identity, printed }) =>
      ['MINION', 'BATTLEGROUND_SPELL'].includes(printed.type) && !identity.form.startsWith('golden')
      && printed.rawTags?.[tag] === 1);
    const cards = rows.map(({ identity, printed }) => Object.freeze({
      cardId: identity.cardId, type: printed.type, cost: printed.cost, races: printed.races,
      delivery: deliveryFor(printed),
      status: OFFICIALLY_REMOVED.has(identity.cardId) ? 'officially-removed'
        : CLIENT_ONLY.has(identity.cardId) ? 'client-only' : 'official-listed',
    }));
    stock.set(edition, Object.freeze(cards));
  }
  return stock.get(edition);
}

function timewarpHandAwards(clientBuild, edition, cost) {
  return timewarpStock(clientBuild, edition)?.filter(row => row.cost === cost
    && row.delivery === 'hand' && row.status === 'official-listed') ?? [];
}

const minorHandAwards = (clientBuild, cost) => timewarpHandAwards(clientBuild, 'minor', cost);

const noticed = (entity, tag) => currentTag(entity, tag) ? entity?.tags?.[tag] : undefined;
const numberTag = (entity, tag) => {
  const value = noticed(entity, tag);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
};

const marketActive = state => numberTag(state.entities.get(state.parser?.gameEntityId), 'BACON_ALT_TAVERN_IN_PROGRESS') === 1;
function observeHandLimit(state, entity, before, after) {
  if (!isSeason15Build(state.parser.clientBuild) || !Number.isSafeInteger(before)
    || before <= 0 || after <= before || !marketActive(state)
    || entity.id !== state.humanPlayer()?.entityId) return;
  const visit = numberTag(state.entities.get(state.parser.gameEntityId), 'BACON_TIMES_VISITED_ALT_TAVERN');
  if (state.timewarpRecruitHandLimit?.visit !== visit) {
    state.timewarpRecruitHandLimit = { visit, max: before };
  }
}

function readMarketCoins(state, playerEntity = state.entities.get(state.humanPlayer()?.entityId)) {
  if (!marketActive(state)) return null;
  if (!isSeason15Build(state.parser.clientBuild))
    return numberTag(playerEntity, 'BACON_ALT_TAVERN_COIN');
  // The active market temporarily owns these tags. Outside it they describe recruit gold.
  const total = numberTag(playerEntity, 'RESOURCES');
  const spent = numberTag(playerEntity, 'RESOURCES_USED');
  return total !== null && spent !== null && spent <= total ? total - spent : null;
}
function isMarketChoice(state, choice) {
  if (choice?.source === SOURCE) return true;
  return choice?.type === 'GENERAL' && marketActive(state)
    && (HERO_VISITS.has(choice.source) || choice.entityIds.some(id =>
      numberTag(state.entities.get(id), 'IS_A_SHOP_CHOICE_CARD') === 1));
}

function readMarket(state, choice = state.pendingChoice) {
  const gameEntity = state.entities.get(state.parser.gameEntityId);
  const player = state.humanPlayer();
  const playerEntity = state.entities.get(player?.entityId);
  const active = numberTag(gameEntity, 'BACON_ALT_TAVERN_IN_PROGRESS');
  const visit = numberTag(gameEntity, 'BACON_TIMES_VISITED_ALT_TAVERN');
  const enabled = numberTag(gameEntity, 'BACON_ALT_TAVERN_SYSTEM_ACTIVE');
  const marketChoice = isMarketChoice(state, choice);
  if (!marketChoice && active !== 1 && enabled !== 1) return null;
  const season = seasonCardData(state.parser.clientBuild);
  const offers = (marketChoice ? choice.entityIds : []).map((entityId, position) => {
    const entity = state.entities.get(entityId);
    const cardId = entity?.cardId ?? null;
    const printed = season?.catalog.records[cardId]?.printed;
    const isShopChoice = numberTag(entity, 'IS_A_SHOP_CHOICE_CARD') === 1;
    const show = printed?.rawTags;
    return { entityId, cardId, position, zone: noticed(entity, 'ZONE') ?? null,
      owner: noticed(entity, 'CONTROLLER') ?? null, shopChoice: isShopChoice,
      cost: isShopChoice ? numberTag(entity, 'BACON_OVERRIDE_BG_COST') : null,
      ...(cardId===ARMOR_STASH?{armorGain:require('./current-script-slots').read(entity,1).value}:{}),
      alternateCostCode: numberTag(entity, 'CARD_ALTERNATE_COST'),
      delivery: deliveryFor(printed),
      powerDbfId: show?.BACON_EVOLUTION_CARD_ID ?? null,
      edition: show?.[EDITION_TAG.minor] === 1 ? 'minor' : show?.[EDITION_TAG.major] === 1 ? 'major' : null,
    };
  });
  const editions = new Set(offers.map(offer => offer.edition).filter(Boolean));
  const handMax = numberTag(playerEntity,'MAXHANDSIZE');
  const handSize = [...state.entities.values()].filter(entity=>entity.tags?.CONTROLLER===player?.playerId
    && entity.tags.ZONE==='HAND').length;
  const handFree = handMax===null ? null : Math.max(0,handMax-handSize);
  const recruitHandBalance = state.timewarpRecruitHandLimit?.visit === visit
    ? state.timewarpRecruitHandLimit.max - handSize : null;
  const recruitHandFree = recruitHandBalance === null ? null : Math.max(0, recruitHandBalance);
  const firstEternusVisit = season && marketChoice && (choice.source === ETERNUS_POWER
    || state.turn === 1 && state.heroPowersOf(player?.playerId).some(power => power.cardId === ETERNUS_POWER));
  const nextVisitExtraCoins = season ? numberTag(playerEntity, EXTRA_CHRONUM) : null;
  return { handFree, recruitHandFree, recruitHandBalance, active: active === null ? null : active === 1, visit,
    ...(firstEternusVisit ? { handDeploymentLocked: true } : {}),
    ...(nextVisitExtraCoins === null ? {} : { nextVisitExtraCoins }),
    totalVisits: numberTag(gameEntity, 'BACON_TOTAL_TIMEWARPS_FOR_GAME'),
    turnsUntilVisit: numberTag(gameEntity, 'BACON_TURNS_UNTIL_ALT_TAVERN'),
    coins: readMarketCoins(state, playerEntity),
    edition: editions.size === 1 ? [...editions][0] : null, offers };
}

const quotesReady = offers => offers.length > 0 && offers.every(offer => offer.cardId
  && (offer.cardId === LEAVE || offer.shopChoice && offer.cost !== null));

function canBuy(offer, market, playerId) {
  return market.active === true && offer?.shopChoice && offer.cardId !== LEAVE
    && offer.zone === 'SETASIDE' && offer.owner === playerId
    && offer.cost > 0 && market.coins !== null && offer.cost <= market.coins
    && (offer.delivery==='hand' ? market.handFree>0 : offer.delivery==='cast-on-purchase' || offer.delivery==='second-hero-power');
}

function marketSlot(state, choice, entityId) {
  const opening = [...state.parser.choiceAnnouncements.values()].find(row =>
    row.sourceEntityId === choice.sourceEntityId && row.player === choice.player
    && choice.entityIds.every(id => row.entities.some(entity => entity.id === id)));
  // Subsequent choice packets list only affordable cards. Unbought cards
  // above the remaining balance still occupy positions in the shop. The first
  // packet may precede the local recruit phase and only survive in the parser.
  const entityIds = opening?.entities.map(entity => entity.id) ?? choice.entityIds;
  const visible = entityIds.filter(id => {
    const entity = state.entities.get(id);
    return numberTag(entity, 'IS_A_SHOP_CHOICE_CARD') === 1 && noticed(entity, 'ZONE') === 'SETASIDE';
  });
  const index = visible.indexOf(entityId);
  return index < 0 ? null : { index, count: visible.length };
}

function planMarketPurchase(pilot, market, choice, remainingMs = null) {
  const knownVisits = Number.isInteger(market.visit) && market.totalVisits > 0;
  const entries = market.offers.filter(offer => canBuy(offer, market, choice.playerId)
    && !(offer.cardId === INVESTMENT && knownVisits && market.visit >= market.totalVisits));
  if (!entries.length) return null;
  const state = pilot.state, snapshot = state.snapshot();
  if (Number.isFinite(remainingMs)) snapshot.recruitRemainingMs = remainingMs;
  const powerOffers = entries.filter(offer=>offer.delivery==='second-hero-power');
  const hero=snapshot.me?.hero;
  const armorOffers=entries.filter(offer=>offer.armorGain>0&&Number.isFinite(hero?.health)&&Number.isFinite(hero.armor));
  const investment = knownVisits && entries.find(offer=>offer.cardId===INVESTMENT);
  const ordinary = entries.filter(offer=>(!investment || offer.cardId!==INVESTMENT) && !powerOffers.includes(offer)&&!armorOffers.includes(offer));
  const rank = ordinary.length ? pilot.brain.pickChoice(ordinary.map(offer => state.entities.get(offer.entityId)),snapshot,state) : null;
  const powerValues = pilot.brain.timewarpPowerValues?.(powerOffers,snapshot,state);
  const ranked = (rank?.candidates ?? []).map(candidate=>({candidate,offer:ordinary[candidate.index]}));
  ranked.push(...(powerValues ?? []).map(candidate=>({candidate,offer:powerOffers.find(offer=>offer.entityId===candidate.entityId)})));
  for (const offer of armorOffers) {
    const {lifeValue}=require('./life-value');
    const effectiveHealth=hero.health+hero.armor;
    let total=0;
    for(let point=1;point<=offer.armorGain;point++)
      total+=lifeValue({round:snapshot.round,health:effectiveHealth+point});
    ranked.push({offer,candidate:{total,reasons:['获得'+offer.armorGain+'点护甲，有效生命从'+effectiveHealth+'提高至'+(effectiveHealth+offer.armorGain)]}});
  }
  const scored = ranked.filter(({candidate,offer})=>offer && candidate.supported!==false && candidate.total>0)
    .map(({candidate,offer})=>({...offer,score:candidate.total,deployBody:candidate.deployBody,
      attachmentHosts:candidate.attachmentHosts,
      reason:candidate.reasons?.join('；')??rank?.reason}))
    .sort((a,b)=>a.position-b.position);
  const deployment = market.handDeploymentLocked ? null : rank?.marketDeployment;
  const handBalance = market.recruitHandBalance ?? market.recruitHandFree;
  const standingValue = valueMarketBundle([], deployment, handBalance).score;
  let best = { score: 0, cost: 0, offers: [], deployed: new Set(), attached: new Set() };
  const visit = (from, remaining, handFree, offers) => {
    if (offers.length) {
      const { score: gross, deployed, attached } = valueMarketBundle(offers, deployment, handBalance);
      const score = gross - standingValue;
      const cost = market.coins - remaining;
      if (score > best.score || score > 0 && score === best.score && cost < best.cost) {
        best = { score, cost, offers, deployed, attached };
      }
    }
    for (let i = from; i < scored.length; i++) {
      const item = scored[i], handNeeded = item.delivery==='hand' ? 1 : 0;
      if (item.cost<=remaining && handNeeded<=handFree)
        visit(i + 1, remaining - item.cost, handFree-handNeeded, [...offers, item]);
    }
  };
  visit(0, market.coins, market.handFree??0, []);
  if (!best.offers.length) {
    if (investment) return {...investment, reason:'把本次闲置的1枚时光标记存到下一次时空扭曲'};
    const fallback = ranked.filter(({candidate,offer})=>offer && candidate.supported!==false)
      .sort((a,b)=>b.candidate.total-a.candidate.total||a.offer.position-b.offer.position)[0];
    return fallback ? { ...fallback.offer, reason: '暂存后观察实际到账与普通酒馆空间' } : null;
  }
  const first = best.offers[0];
  if (best.attached.has(first.entityId)) {
    return { ...first, reason: [first.reason, '现有宿主可磁力吸附，回普通酒馆后重读'].filter(Boolean).join('；') };
  }
  return best.deployed.has(first.entityId)
    ? { ...first, reason: [first.reason, '按当前可腾场位估算入场，回普通酒馆后重算'].filter(Boolean).join('；') }
    : first;
}

function valueMarketBundle(offers, deployment, recruitHandFree) {
  const slots = deployment?.slots ?? [];
  const masks = new Map(slots.flatMap((slot,index) => slot.entityId == null ? [] : [[slot.entityId, 1 << index]]));
  const held = (deployment?.held ?? []).map(unit => ({
    entityId:unit.entityId, deployBody:unit.body, score:unit.body, attachmentHosts:unit.attachmentHosts, held:true,
  }));
  const hand = [...held, ...offers.filter(offer => offer.delivery === 'hand')];
  const automatic = offers.filter(offer => offer.delivery !== 'hand').reduce((sum, offer) => sum + offer.score, 0);
  const memo = new Map();
  const empty = { score: 0, deployed: [], attached: [] };
  function assign(index, remainingMs, carrySlots, occupied, protectedSlots) {
    if (index === hand.length) return empty;
    const key = `${index}:${remainingMs}:${carrySlots}:${occupied}:${protectedSlots}`;
    if (memo.has(key)) return memo.get(key);
    const offer = hand[index];
    const body = offer.deployBody ?? 0;
    let best = assign(index + 1, remainingMs, carrySlots, occupied, protectedSlots);
    const carry = offer.score - body;
    if (carrySlots > 0 && carry > 0) {
      const rest = assign(index + 1, remainingMs, carrySlots - 1, occupied, protectedSlots);
      if (carry + rest.score > best.score) best = { ...rest, score: carry + rest.score };
    }
    if (deployment?.attachmentMs <= remainingMs) {
      const hosts = new Set((offer.attachmentHosts ?? []).map(id => masks.get(id) ?? 0));
      for (const host of hosts) {
        if (host & occupied) continue;
        const rest = assign(index + 1, remainingMs - deployment.attachmentMs, carrySlots + Number(offer.held === true), occupied, protectedSlots | host);
        if (offer.score + rest.score > best.score) best = {
          score: offer.score + rest.score, deployed: rest.deployed, attached: [offer.entityId, ...rest.attached],
        };
      }
    }
    for (const [slotIndex, slot] of slots.entries()) {
      const slotMask = 1 << slotIndex;
      if ((occupied | protectedSlots) & slotMask || body <= slot.body || slot.durationMs > remainingMs) continue;
      const rest = assign(index + 1, remainingMs - slot.durationMs, carrySlots + Number(offer.held === true), occupied | slotMask, protectedSlots);
      const score = offer.score - slot.body + rest.score;
      if (score > best.score) best = {
        score, deployed: offer.held ? rest.deployed : [offer.entityId, ...rest.deployed], attached: rest.attached,
      };
    }
    memo.set(key, best);
    return best;
  }
  const result = assign(0, deployment?.remainingMs ?? Infinity, recruitHandFree ?? hand.length, 0, 0);
  return { score: automatic + result.score, deployed: new Set(result.deployed), attached: new Set(result.attached) };
}

function planMarketAction(pilot, market, choice) {
  const buy = planMarketPurchase(pilot, market, choice);
  if (buy) return buy;
  return market.offers.find(offer => offer?.cardId === LEAVE && offer.zone === 'SETASIDE' && offer.owner === choice.playerId) ?? null;
}

function eternusLock(state, card, enchantments) {
  if (card.tags.ZONE !== 'HAND') return null;
  const entity = enchantments.filter(attachment => attachment.cardId === ETERNUS_LOCK)
    .map(attachment => state.entities.get(attachment.entityId))
    .find(attachment => numberTag(attachment, 'CREATOR_DBID') === 136237 && numberTag(attachment, 'ATTACHED') === card.id);
  if (!entity) return null;
  const playLock = numberTag(card, 'LITERALLY_UNPLAYABLE');
  return { sourceCardId: ETERNUS_POWER, attachmentEntityId: entity.id,
    remainingGold: numberTag(entity, 'TAG_SCRIPT_DATA_NUM_1'),
    playLocked: playLock === null ? null : playLock === 1 };
}

module.exports = { ETERNUS_POWER, SOURCE, INVESTMENT, ARMOR_STASH, EXTRA_CHRONUM, canBuy, eternusLock, isMarketChoice, marketActive, marketSlot, observeHandLimit, planMarketAction, planMarketPurchase, quotesReady, readMarket, readMarketCoins, timewarpStock, minorHandAwards, timewarpHandAwards, sequentialMinionDiscoveries };
