'use strict';

/**
 * 将 Hearthstone-Script 发布的不可变 GameSnapshot / BattlegroundsView / TurnActions
 * 投影为 Core v5 与 Firestone 2.1.5 模拟器所需的 state / snap / ctx / legal 对象。
 */

const { SEASON_15_BUILD, LEGACY_SEASON_15_BUILD } = require('./advisor-core/data/season-card-data');
const { CardType, Zone } = require('@firestone-hs/reference-data');
const tagNames = require('./advisor-core/game-tags.json');
const { normTribe } = require('./advisor-core/data/current-static-races');
const { observedScriptCounters } = require('./advisor-core/data/observed-counters');
const { globalInfoFor, knownGlobalInfoFields, questsOf } = require('./advisor-core/bg-extras');
const activity = require('./advisor-core/data/current-activity');
const minionObservation = require('./advisor-core/data/current-minion-observation');

function normalizeClientBuild(rawBuild) {
  const n = Number(rawBuild);
  if (n === LEGACY_SEASON_15_BUILD) return LEGACY_SEASON_15_BUILD;
  return SEASON_15_BUILD;
}

function normalizeTagValue(key, rawValue) {
  if (key === 'CARDTEXT' || key === 'CARDNAME') return rawValue;
  if (typeof rawValue === 'boolean') return Number(rawValue);
  if (typeof rawValue !== 'string') return rawValue;
  const text = rawValue.trim();
  if (text === 'true') return 1;
  if (text === 'false') return 0;
  return /^-?\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : text;
}

function normalizeTags(rawTags, fallback) {
  const tags = {};
  for (const [key, value] of Object.entries(rawTags || {})) {
    if (value != null) tags[key] = normalizeTagValue(key, value);
  }
  // 数字键也要保留，部分计数和附魔直接按编号读取。
  for (const key of Object.keys(tags)) {
    const name = tagNames[key];
    if (name) tags[name] ??= tags[key];
  }
  for (const [key, value] of Object.entries(fallback)) {
    if (value != null) tags[key] ??= normalizeTagValue(key, value);
  }
  if (typeof tags.CARDTYPE === 'number') tags.CARDTYPE = CardType[tags.CARDTYPE] ?? fallback.CARDTYPE;
  if (typeof tags.ZONE === 'number') tags.ZONE = Zone[tags.ZONE] ?? fallback.ZONE;
  return tags;
}

function keywordMapFromTags(tags) {
  return {
    TAUNT: Number(tags.TAUNT || 0) > 0,
    DIVINE_SHIELD: Number(tags.DIVINE_SHIELD || 0) > 0,
    REBORN: Number(tags.REBORN || 0) > 0,
    VENOMOUS: Number(tags.VENOMOUS || 0) > 0,
    POISONOUS: Number(tags.POISONOUS || 0) > 0,
    WINDFURY: Number(tags.WINDFURY || 0) > 0,
    MEGA_WINDFURY: Number(tags.MEGA_WINDFURY || 0) > 0,
    STEALTH: Number(tags.STEALTH || 0) > 0,
    FROZEN: Number(tags.FROZEN || 0) > 0,
    KEYWORD_RESILIENT: Number(tags.KEYWORD_RESILIENT || 0) > 0,
    CLEAVE: Number(tags.CLEAVE || 0) > 0,
  };
}

function buildNormalizedEntity(raw) {
  const id = Number(raw.id);
  const tags = normalizeTags(raw.tags, {
    ZONE: raw.zone,
    ZONE_POSITION: raw.zonePosition,
    CONTROLLER: raw.controller,
    CARDTYPE: raw.cardType,
    ATK: raw.attack,
    // EntitySnapshot.health 是剩余生命，HEALTH 标签是上限。
    HEALTH: raw.maxHealth ?? (raw.health == null ? null : Number(raw.health) + Number(raw.damage ?? 0)),
    DAMAGE: raw.damage,
    ARMOR: raw.armor,
    COST: raw.cost === 0 && raw.cardId === 'TB_BaconShop_DragBuy' ? null : raw.cost,
    TECH_LEVEL: raw.techLevel,
    PLAYER_ID: raw.playerId,
  });
  const atk = Number(tags.ATK ?? raw.attack ?? 0) || 0;
  const health = Number(tags.HEALTH ?? raw.health ?? 0) || 0;
  const damage = Number(tags.DAMAGE ?? raw.damage ?? 0) || 0;
  const armor = Number(tags.ARMOR ?? raw.armor ?? 0) || 0;
  const cost = Number.isFinite(Number(tags.COST)) ? Number(tags.COST) : undefined;
  const cardTier = Number.isFinite(Number(tags.TECH_LEVEL)) ? Number(tags.TECH_LEVEL) : undefined;
  const keywords = keywordMapFromTags(tags);
  const entity = {
    id,
    entityId: id,
    cardId: raw.cardId || '',
    name: raw.name || '',
    tags,
    enchantments: [],
    attack: atk,
    health,
    damage,
    armor,
    maxHealth: health,
    taunt: keywords.TAUNT,
    divineShield: keywords.DIVINE_SHIELD,
    reborn: keywords.REBORN,
    venomous: keywords.VENOMOUS,
    poisonous: keywords.POISONOUS,
    windfury: keywords.WINDFURY,
    stealth: keywords.STEALTH,
    frozen: keywords.FROZEN,
    position: Number(tags.ZONE_POSITION || 0) || 0,
    live: {
      current: {
        attack: atk,
        health,
        maxHealth: health,
        damage,
        cost,
        cardTier,
        keywords,
      },
    },
  };
  return entity;
}

function attachEnchantments(entities) {
  for (const entity of entities.values()) {
    if (entity.tags.CARDTYPE === 'ENCHANTMENT' && entity.tags.ZONE === 'PLAY') {
      const targetId = Number(entity.tags.ATTACHED || 0);
      if (targetId > 0 && entities.has(targetId)) {
        entities.get(targetId).enchantments.push(entity);
      }
    }
  }
}

function extractAvailableRaces(gameEntity) {
  const races = new Set();
  for (const [key, value] of Object.entries(gameEntity?.tags || {})) {
    if (!/^BACON_AVAILABLE_RACE_\d+$/.test(key)) continue;
    const race = normTribe(value);
    if (race && race !== 'ALL') races.add(race);
  }
  // 商店出现过的牌另存于 shopSeen，不能作为完整的开放种族列表。
  return [...races];
}

function toCombatMinion(entity) {
  const t = entity.tags || {};
  const maxHealth = t.HEALTH ?? entity.maxHealth ?? entity.health;
  const damage = t.DAMAGE ?? entity.damage ?? 0;
  const keywords = keywordMapFromTags(t);
  return {
    entityId: entity.id ?? entity.entityId,
    cardId: entity.cardId,
    cardType: t.CARDTYPE,
    zone: t.ZONE,
    controller: t.CONTROLLER,
    position: t.ZONE_POSITION,
    attack: t.ATK ?? entity.attack,
    health: Number.isFinite(maxHealth) ? Math.max(0, maxHealth - damage) : null,
    maxHealth,
    damage,
    taunt: keywords.TAUNT,
    divineShield: keywords.DIVINE_SHIELD,
    reborn: keywords.REBORN,
    venomous: keywords.VENOMOUS,
    poisonous: keywords.POISONOUS,
    windfury: keywords.WINDFURY,
    stealth: keywords.STEALTH,
    resilient: t.KEYWORD_RESILIENT == null ? null : keywords.KEYWORD_RESILIENT,
    silenced: activity.read(entity, 'SILENCED').value,
    dormant: activity.read(entity, 'DORMANT').value,
    currentMinionEvidence: minionObservation.project(entity),
    ...observedScriptCounters(entity),
    golden: t.PREMIUM === 1,
    tier: t.TECH_LEVEL ?? 1,
    enchantments: (entity.enchantments || []).map(enc => ({
      entityId: enc.id ?? enc.entityId,
      cardId: enc.cardId,
      originEntityId: enc.tags?.CREATOR ?? enc.originEntityId,
      tagScriptDataNum1: enc.tags?.TAG_SCRIPT_DATA_NUM_1 ?? enc.tagScriptDataNum1,
      tagScriptDataNum2: enc.tags?.TAG_SCRIPT_DATA_NUM_2 ?? enc.tagScriptDataNum2,
      tagScriptDataNum3: enc.tags?.TAG_SCRIPT_DATA_NUM_3 ?? enc.tagScriptDataNum3,
    })),
  };
}

function combatHero(heroEntity, playerEntity) {
  const t = heroEntity?.tags || {};
  const maxHealth = t.HEALTH > 0 ? t.HEALTH : null;
  return {
    entityId: heroEntity?.id ?? null,
    cardId: heroEntity?.cardId || '',
    playerId: t.PLAYER_ID ?? playerEntity?.tags.PLAYER_ID ?? null,
    health: maxHealth == null ? null : Math.max(0, maxHealth - (t.DAMAGE ?? 0)),
    healthKnown: maxHealth != null,
    maxHealth,
    armor: t.ARMOR ?? 0,
    tier: t.PLAYER_TECH_LEVEL ?? playerEntity?.tags.PLAYER_TECH_LEVEL ?? null,
  };
}

function toCombatSide(heroEntity, minions, playerEntity, hand = [], heroPowers = [], trinkets = [], questRewardEntities = [], entities = new Map(), friendly = true) {
  const playerId = playerEntity?.tags.PLAYER_ID;
  const globalInfo = globalInfoFor(entities, playerEntity, friendly, playerId);
  const effect = e => ({ entityId: e.id, cardId: e.cardId, tags: e.tags, ...observedScriptCounters(e) });
  return {
    playerId,
    hero: combatHero(heroEntity, playerEntity),
    board: minions.map(toCombatMinion),
    hand: hand.map(toCombatMinion),
    heroPowers: heroPowers.map(effect),
    trinkets: trinkets.map(effect),
    questEntities: questsOf(entities, playerId).questEntities,
    questRewards: questRewardEntities.map(e => e.cardId),
    questRewardEntities: questRewardEntities.map(effect),
    globalInfo,
    globalInfoKnown: false,
    globalInfoKnownFields: knownGlobalInfoFields(globalInfo),
    handKnown: friendly && hand.every(e => !!e.cardId),
    secrets: [],
  };
}

function buildCoreLegalActions(rawActions, entities, playerId) {
  const legal = [];
  const rawByKey = [];
  if (!Array.isArray(rawActions)) return { legal, rawByKey };

  // Group PlayCard / UsePower with identical source entity so Core v5 sees aggregated legal options
  const playGroups = new Map();
  const powerGroups = new Map();
  const moveSeen = new Set();

  for (const item of rawActions) {
    const entity = entities.get(Number(item.entityId));
    const cardId = entity?.cardId || item.cardId || '';
    const idx = Number(item.index);
    const entry = {
      index: idx,
      kind: item.kind,
      entityId: Number(item.entityId),
      cardId,
      targetEntityIds: Array.isArray(item.targetEntityIds) ? item.targetEntityIds.map(Number) : [],
      position: item.position == null ? null : Number(item.position),
      choiceEntityId: item.choiceEntityId == null ? null : Number(item.choiceEntityId),
      magneticTargetEntityId: item.magneticTargetEntityId == null ? null : Number(item.magneticTargetEntityId),
      abilityEntityId: item.abilityEntityId == null ? null : Number(item.abilityEntityId),
    };
    rawByKey.push(entry);

    switch (item.kind) {
      case 'BUY': {
        const isSpell = entity?.tags?.CARDTYPE === 'BATTLEGROUND_SPELL' || entity?.tags?.CARDTYPE === 'SPELL';
        const buyerCardId = isSpell ? 'TB_BaconShop_DragBuy_Spell' : 'TB_BaconShop_DragBuy';
        const buyers = [...entities.values()].filter(e => e.cardId === buyerCardId
          && e.tags.ZONE === 'PLAY' && e.tags.CONTROLLER === playerId);
        const buyer = item.buyerId != null ? buyers.find(e => e.id === Number(item.buyerId))
          : buyers.find(e => e.tags[2442] === entry.entityId) ?? buyers.find(e => !e.tags[2442]);
        entry.buyerId = buyer?.id ?? null;
        // 通用买入按钮的费用不代表每张法术的实际售价。未定向时沿用 Core 的商品报价。
        const useOfferPrice = isSpell && !buyer?.tags[2442] && Number.isFinite(entity?.tags.COST)
          && entity.tags.COST !== buyer?.tags.COST;

        legal.push({
          kind: 'buy',
          entityId: entry.entityId,
          cardId,
          optionIndex: idx,
          ...(buyer && !useOfferPrice ? { buyerId: buyer.id } : {}),
          targets: [],
        });
        break;
      }
      case 'SELL':
        legal.push({
          kind: 'sell',
          entityId: entry.entityId,
          cardId,
          optionIndex: idx,
          targets: [],
        });
        break;
      case 'REFRESH':
        legal.push({
          kind: 'refresh',
          entityId: entry.entityId,
          cardId,
          optionIndex: idx,
          targets: [],
        });
        break;
      case 'FREEZE':
        legal.push({
          kind: 'freeze',
          entityId: entry.entityId,
          cardId,
          optionIndex: idx,
          targets: [],
        });
        break;
      case 'UPGRADE_TAVERN':
        legal.push({
          kind: 'techUp',
          entityId: entry.entityId,
          cardId,
          optionIndex: idx,
          targets: [],
        });
        break;
      case 'ACTIVATE_TAVERN_BUTTON':
        legal.push({
          kind: 'darkGift',
          entityId: entry.entityId,
          cardId,
          optionIndex: idx,
          targets: [],
        });
        break;
      case 'MOVE_MINION':
        if (!moveSeen.has(entry.entityId)) {
          moveSeen.add(entry.entityId);
          legal.push({
            kind: 'move',
            entityId: entry.entityId,
            cardId,
            optionIndex: idx,
            targets: [],
          });
        }
        break;
      case 'PLAY_CARD': {
        if (entry.magneticTargetEntityId != null) {
          legal.push({
            kind: 'play',
            entityId: entry.entityId,
            cardId,
            optionIndex: idx,
            targets: [entry.magneticTargetEntityId],
            magneticOnly: true,
            isMagneticAttach: true,
          });
        } else if (entry.choiceEntityId != null) {
          if (!playGroups.has(entry.entityId)) {
            playGroups.set(entry.entityId, {
              kind: 'play',
              entityId: entry.entityId,
              cardId,
              optionIndex: idx,
              targets: [],
              rootTargets: [],
              subOptions: [],
              _seenSubs: new Map(),
            });
          }
          const grp = playGroups.get(entry.entityId);
          grp._seenSubs ??= new Map();
          grp.rootTargets ??= [...grp.targets];
          let sub = grp._seenSubs.get(entry.choiceEntityId);
          if (!sub) {
            const subEnt = entities.get(entry.choiceEntityId);
            sub = {
              index: grp.subOptions.length,
              entityId: entry.choiceEntityId,
              cardId: subEnt?.cardId || '',
              targets: [],
            };
            grp._seenSubs.set(entry.choiceEntityId, sub);
            grp.subOptions.push(sub);
          }
          for (const t of entry.targetEntityIds) {
            if (!sub.targets.includes(t)) sub.targets.push(t);
            if (!grp.targets.includes(t)) grp.targets.push(t);
          }
        } else {
          if (!playGroups.has(entry.entityId)) {
            playGroups.set(entry.entityId, {
              kind: 'play',
              entityId: entry.entityId,
              cardId,
              optionIndex: idx,
              targets: [],
              subOptions: [],
            });
          }
          const grp = playGroups.get(entry.entityId);
          for (const t of entry.targetEntityIds) {
            if (grp.rootTargets && !grp.rootTargets.includes(t)) grp.rootTargets.push(t);
            if (!grp.targets.includes(t)) grp.targets.push(t);
          }
        }
        break;
      }
      case 'USE_POWER': {
        const isMinion = entity?.tags?.CARDTYPE === 'MINION';
        const kind = isMinion ? 'activate' : 'heroPower';
        const key = `${kind}:${entry.entityId}`;
        if (!powerGroups.has(key)) {
          powerGroups.set(key, {
            kind,
            entityId: entry.entityId,
            cardId,
            optionIndex: idx,
            targets: [],
            ...(isMinion && entry.targetEntityIds.length ? { targetZone: 'PLAY' } : {}),
          });
        }
        const grp = powerGroups.get(key);
        for (const t of entry.targetEntityIds) {
          if (!grp.targets.includes(t)) grp.targets.push(t);
        }
        break;
      }
      default:
        break;
    }
  }

  for (const grp of playGroups.values()) {
    delete grp._seenSubs;
    legal.push(grp);
  }
  for (const grp of powerGroups.values()) {
    legal.push(grp);
  }
  return { legal, rawByKey };
}

function projectRequest(payload, sessionMemory) {
  const sess = payload.session || {};
  const view = payload.view || {};
  const rawEntities = Array.isArray(payload.entities) ? payload.entities : [];
  const entities = new Map();
  let gameEntity = null;
  let mePlayerEntity = null;
  let botPlayerEntity = null;
  const playerId = Number(sess.playerId || 1);

  for (const raw of rawEntities) {
    const ent = buildNormalizedEntity(raw);
    entities.set(ent.id, ent);
    if (ent.tags.CARDTYPE === 'GAME' || raw.name === 'GameEntity') {
      gameEntity = ent;
    } else if (ent.tags.CARDTYPE === 'PLAYER') {
      if (Number(ent.tags.BACON_DUMMY_PLAYER || 0) === 1) {
        botPlayerEntity = ent;
      } else if (Number(ent.tags.PLAYER_ID || 0) === playerId) {
        mePlayerEntity = ent;
      }
    }
  }
  attachEnchantments(entities);

  const botControllerId = Number(botPlayerEntity?.tags?.PLAYER_ID || 0) || null;
  const byPos = (a, b) => (a.position || 0) - (b.position || 0) || a.id - b.id;

  const board = [];
  const hand = [];
  const shop = [];
  const heroPowers = [];
  const trinkets = [];
  const questRewardEntities = [];
  let myHero = null;
  let upgradeEntity = null;
  let refreshEntity = null;
  let freezeEntity = null;
  const phase = { RECRUIT: 'recruit', COMBAT: 'combat', HERO_SELECTION: 'heroSelect', FINISHED: 'over' }[view.phase] ?? 'unknown';
  const inCombat = phase === 'combat';
  const currentOpponentId = botPlayerEntity?.tags.BACON_CURRENT_COMBAT_PLAYER_ID;
  const nextOppId = Number(view.opponentPlayerId || (inCombat ? currentOpponentId : mePlayerEntity?.tags.NEXT_OPPONENT_PLAYER_ID)) || null;
  const leaderboard = new Map();
  const enemyHeroes = [];
  const combatEnemyBoard = [];
  const enemyPowers = [];
  const enemyTrinkets = [];
  const enemyRewards = [];

  for (const ent of entities.values()) {
    const t = ent.tags;
    const ctrl = Number(t.CONTROLLER || 0);
    const zone = t.ZONE;
    const ctype = t.CARDTYPE;

    if (zone === 'SETASIDE' && ctype === 'HERO' && t.PLAYER_ID > 0 && t.PLAYER_ID !== playerId
      && ent.cardId && !ent.cardId.startsWith('TB_BaconShopBob')) {
      leaderboard.set(t.PLAYER_ID, ent);
    }
    if (ctrl === playerId) {
      if (zone === 'PLAY' && ctype === 'MINION') board.push(ent);
      else if (zone === 'HAND' && (ctype === 'MINION' || ctype === 'SPELL' || ctype === 'BATTLEGROUND_SPELL')) hand.push(ent);
      else if (zone === 'PLAY' && ctype === 'HERO') myHero = ent;
      else if (zone === 'PLAY' && (ctype === 'BATTLEGROUND_TRINKET' || t.BACON_TRINKET)) trinkets.push(ent);
      else if (zone === 'PLAY' && ctype === 'HERO_POWER') heroPowers.push(ent);
      else if (zone === 'PLAY' && (ctype === 'BATTLEGROUND_QUEST_REWARD' || t.BACON_QUEST_REWARD)) questRewardEntities.push(ent);
      else if (zone === 'PLAY' && /TechUp\d*_Button/.test(ent.cardId)) upgradeEntity = ent;
      else if (zone === 'PLAY' && /Reroll_Button/.test(ent.cardId)) refreshEntity = ent;
      else if (zone === 'PLAY' && /LockAll_Button/.test(ent.cardId)) freezeEntity = ent;
    } else if (botControllerId != null && ctrl === botControllerId && zone === 'PLAY') {
      if (!inCombat) {
        if (phase === 'recruit' && (ctype === 'MINION' || ctype === 'BATTLEGROUND_SPELL')) shop.push(ent);
      } else if (ctype === 'MINION') combatEnemyBoard.push(ent);
      else if (ctype === 'HERO' && ent.cardId && !ent.cardId.startsWith('TB_BaconShopBob')
        && (view.opponentHeroId == null || ent.id === Number(view.opponentHeroId))
        && (t.PLAYER_ID === nextOppId || !t.PLAYER_ID && ent.id === Number(view.opponentHeroId))) enemyHeroes.push(ent);
      else if (ctype === 'BATTLEGROUND_TRINKET' || t.BACON_TRINKET) enemyTrinkets.push(ent);
      else if (ctype === 'HERO_POWER') enemyPowers.push(ent);
      else if (ctype === 'BATTLEGROUND_QUEST_REWARD' || t.BACON_QUEST_REWARD) enemyRewards.push(ent);
    }
  }

  board.sort(byPos);
  hand.sort(byPos);
  shop.sort(byPos);
  combatEnemyBoard.sort(byPos);

  const rawClientBuild = sess.clientBuild ?? null;
  const clientBuild = normalizeClientBuild(rawClientBuild);
  const gameId = `${sess.sessionId || 'hs'}:${sess.epoch ?? 0}`;
  const turn = Number(sess.turn || view.recruitTurn || 1) || 1;
  const round = Math.max(1, Number(view.recruitTurn || Math.ceil(turn / 2)) || 1);
  const tier = Number(view.tavernTier ?? mePlayerEntity?.tags?.PLAYER_TECH_LEVEL ?? 1) || 1;
  const gold = Number(view.gold ?? Math.max(0, (Number(mePlayerEntity?.tags?.RESOURCES || 0) - Number(mePlayerEntity?.tags?.RESOURCES_USED || 0) + Number(mePlayerEntity?.tags?.TEMP_RESOURCES || 0)))) || 0;
  const heroMaxHp = Number(myHero?.tags?.HEALTH ?? 30) || 30;
  const heroDamage = Number(myHero?.tags?.DAMAGE ?? 0) || 0;
  const rawHealth = Math.max(0, heroMaxHp - heroDamage);
  const armor = Number(myHero?.tags?.ARMOR ?? 0) || 0;
  const availableRaces = extractAvailableRaces(gameEntity);
  const shopSeen = sessionMemory ? (sessionMemory.shopSeen ??= new Set()) : new Set();
  for (const offer of shop) if (offer.cardId) shopSeen.add(offer.cardId);
  const damageCap = gameEntity?.tags.BACON_COMBAT_DAMAGE_CAP_ENABLED === 0 ? 0
    : gameEntity?.tags.BACON_COMBAT_DAMAGE_CAP ?? gameEntity?.tags.BACON_DAMAGE_CAP ?? null;
  const anomalyDbfId = Number(gameEntity?.tags?.BACON_GLOBAL_ANOMALY_DBID || 0) || 0;
  const remainingSec = sess.remainingTurnTimeSec == null ? null : Number(sess.remainingTurnTimeSec);
  const hasRemaining = Number.isFinite(remainingSec) && remainingSec >= 0 && remainingSec < 600;
  const remainingMs = hasRemaining ? Math.round(remainingSec * 1000) : null;

  const opponentBoards = new Map();
  const opponents = [];
  const history = sessionMemory?.opponentsByPlayerId ?? new Map();
  for (const pid of new Set([...leaderboard.keys(), ...history.keys()])) {
    if (pid === playerId || pid <= 0) continue;
    const observed = history.get(pid);
    const hero = leaderboard.get(pid);
    const info = hero ? combatHero(hero) : observed?.hero;
    const dead = ['LOST', 'CONCEDED'].includes(hero?.tags.PLAYSTATE) || info?.health === 0;
    if (observed?.board?.length && observed.hero?.cardId && observed.turn > 0 && observed.turn <= turn) {
      opponentBoards.set(pid, {
        ...observed,
        heroCardId: observed.hero.cardId,
        tier: observed.hero.tier,
        observedAfterElimination: observed.hero.health === 0,
      });
    }
    const lastBoard = opponentBoards.get(pid) ?? null;
    opponents.push({ ...info, playerId: pid, dead, isNext: pid === nextOppId, lastBoard, board: lastBoard?.board });
  }
  const nextOpponent = opponents.find(o => o.isNext);
  const previous = nextOpponent?.lastBoard;
  const nextOppCombat = previous && (!nextOpponent.dead || previous.observedAfterElimination)
    ? { ...previous, hero: { ...previous.hero, health: nextOpponent.health ?? previous.hero.health,
      armor: nextOpponent.armor ?? previous.hero.armor, tier: nextOpponent.tier ?? previous.hero.tier } }
    : null;

  const state = {
    entities,
    gameId,
    turn,
    phase,
    isBattlegrounds: true,
    parser: {
      clientBuild,
      rawClientBuild,
      gameType: sess.gameType || 'GT_BATTLEGROUNDS',
      gameEntityId: gameEntity?.id ?? null,
      options: {
        seq: Number(sess.revision ?? 0),
        sent: false,
        list: [],
      },
      optionsCaughtUp: () => false,
    },
    humanPlayer: () => ({ playerId, entityId: mePlayerEntity?.id ?? null, tags: mePlayerEntity?.tags || {} }),
    botPlayer: () => (botControllerId != null ? { playerId: botControllerId, entityId: botPlayerEntity?.id ?? null, tags: botPlayerEntity?.tags || {} } : null),
    currentEntity: raw => (raw && raw.id != null ? entities.get(Number(raw.id)) || raw : raw),
    myHero: () => myHero,
    game: () => game,
    snapshot: () => snap,
    shopSeen,
    enchantmentsOn: id => entities.get(id)?.enchantments ?? [],
    opponents: () => opponents,
    opponentBoards,
    nextOpponentId: nextOppId,
    buildSide: controller => controller === playerId ? meCombat : null,
    toBoardEntity: toCombatMinion,
    globalInfoFor: () => meCombat.globalInfo,
  };

  const game = {
    mode: 'solo',
    clientBuild,
    availableRaces,
    damageCap,
    anomalyDbfId,
    maxTavernTier: myHero?.tags.BACON_MAX_PLAYER_TECH_LEVEL ?? null,
    numberOfPlayersAlive: leaderboard.size === 7 && myHero && opponents.every(o => o.healthKnown)
      ? Number(rawHealth > 0) + opponents.filter(o => !o.dead && leaderboard.has(o.playerId)).length
      : Math.max(1, Math.min(8, Number(sess.playersAlive || 8))),
    shopSeen: [...shopSeen],
  };

  const meCombat = toCombatSide(myHero, board, mePlayerEntity, hand, heroPowers, trinkets, questRewardEntities, entities);
  meCombat.hero.tier = tier;
  meCombat.handMax = mePlayerEntity?.tags.MAXHANDSIZE || 10;
  const globalInfo = meCombat.globalInfo;

  const snap = {
    gameId,
    turn,
    round,
    phase: state.phase,
    recruitRemainingMs: remainingMs,
    recruitTimeAssumed: !hasRemaining,
    game,
    shop: shop.map(toCombatMinion),
    me: {
      ...meCombat,
      hero: {
        ...meCombat.hero,
        cardId: myHero?.cardId || '',
        health: rawHealth,
        armor,
        tier,
      },
      health: rawHealth + armor,
      armor,
      tier,
      gold,
      bloodGemStats: {
        attack: 1 + (globalInfo.BloodGemAttackBonus ?? 0),
        health: 1 + (globalInfo.BloodGemHealthBonus ?? 0),
      },
    },
    opponents,
    nextOpponentId: nextOppId,
    nextOpponentCombat: nextOppCombat,
    recentDefeat: sessionMemory?.previousCombat?.actual === 'lost' ? sessionMemory.previousCombat : null,
    timewarpMarket: { active: Boolean(view.isTimewarpInProgress) },
  };

  const dragBuyEntity = [...entities.values()].find(e => e.cardId === 'TB_BaconShop_DragBuy'
    && e.tags.CONTROLLER === playerId && e.tags.ZONE === 'PLAY' && !e.tags[2442]);
  const buyCost = dragBuyEntity?.tags.COST ?? 3;
  const resolvedBuyCost = Number.isFinite(buyCost) && buyCost >= 0 ? buyCost : 3;
  state.observedBuyCost = resolvedBuyCost;
  const ctx = {
    mode: 'solo',
    clientBuild,
    gameId,
    playerId,
    botPlayerId: botControllerId,
    phase: state.phase,
    heroCardId: myHero?.cardId ?? null,
    turn,
    round,
    tier,
    gold,
    buyCost: resolvedBuyCost,
    goldCap: Number(mePlayerEntity?.tags?.MAXRESOURCES || 10) || 10,
    rawHealth,
    heroMaxHealth: heroMaxHp,
    health: rawHealth + armor,
    armor,
    recruitRemainingMs: remainingMs,
    recruitTimeAssumed: !hasRemaining,
    shopSeen: game.shopSeen,
    availableRaces,
    board,
    hand,
    shop,
    boardMax: 7,
    handMax: meCombat.handMax,
    upgradeEntity,
    refreshEntity,
    freezeEntity,
    heroPowers,
    trinkets,
    questRewardEntities,
    questEntities: meCombat.questEntities,
    globalInfo,
    bloodGemStats: snap.me.bloodGemStats,
    globalInfoKnown: meCombat.globalInfoKnown,
    globalInfoKnownFields: meCombat.globalInfoKnownFields,
    freeRefreshCount: refreshEntity?.tags.BACON_FREE_REFRESH_COUNT ?? mePlayerEntity?.tags.BACON_FREE_REFRESH_COUNT ?? 0,
    game,
    state,
    survivalRisk: null,
  };

  const { legal, rawByKey } = buildCoreLegalActions(payload.legalActions, entities, playerId);

  let combatObservation = null;
  if (inCombat && nextOppId > 0 && nextOppId !== playerId && nextOppId !== botControllerId && enemyHeroes.length === 1
    && (!currentOpponentId || currentOpponentId === nextOppId) && combatEnemyBoard.length
    && combatEnemyBoard.every(e => e.cardId && e.health > e.damage)) {
    const side = toCombatSide(enemyHeroes[0], combatEnemyBoard, botPlayerEntity, [], enemyPowers,
      enemyTrinkets, enemyRewards, entities, false);
    side.playerId = nextOppId;
    side.hero.playerId = nextOppId;
    combatObservation = { opponentPlayerId: nextOppId, side };
  }

  return {
    state,
    snap,
    ctx,
    legal,
    rawByKey,
    meCombat,
    combatObservation,
    board,
    hand,
    shop,
    myHealthTotal: rawHealth + armor,
    nextOppId,
    clientBuild,
    round,
    turn,
    gameId,
  };
}

module.exports = {
  normalizeClientBuild,
  buildNormalizedEntity,
  projectRequest,
  toCombatSide,
};
