'use strict';

const keywords = new Map([
  ['嘲讽', 'TAUNT'], ['圣盾', 'DIVINE_SHIELD'], ['剧毒', 'POISONOUS'],
  ['烈毒', 'VENOMOUS'], ['复生', 'REBORN'], ['风怒', 'WINDFURY'],
  ['超级风怒', 'MEGA_WINDFURY'], ['潜行', 'STEALTH'],
]);
const number = '\\{[0-5]\\}|\\d+';
const axis = '(' + number + ')';
const pair = new RegExp('^\\+' + axis + '/\\+' + axis + '$');
const typedPair = new RegExp('^属性值(?:变为|转换为)' + axis + '/' + axis + '$');
const single = new RegExp('^\\+' + axis + '(攻击力|生命值)$');
const typedSingle = new RegExp('^(攻击力|生命值)变为' + axis + '$');
const mark = n => n.startsWith('{')
  ? { slot: Number(n[1]) + 1, value: null, basis: 'current-script-slot' }
  : { slot: null, value: Number(n), basis: 'printed-literal' };
const durationPrefix = [
  [/^直到(?:你的)?下个?回合[，,]?/, 'until-next-owner-turn'],
  [/^(?:仅在)?本场战斗中?[，,]?/, 'combat'],
  [/^(?:直到本回合结束|在本回合中)[，,]?/, 'current-turn'],
];
const deathrattleGems = new RegExp('^亡语：获取(一|两|' + number + ')张鲜血宝石[。.]?$');
const endTurnPrefix = '在你的回合结束时，获得';

function statAndKeywordOperations(text) {
  const pieces = text.replace(/[。.]$/, '').split(/[，、和]/).map(piece => piece.replace(/^获得/, ''));
  const effects = [];
  for (const piece of pieces) {
    let match;
    if ((match = pair.exec(piece))) {
      effects.push({ operation: 'add-stats', attack: mark(match[1]), health: mark(match[2]) });
    } else if ((match = typedPair.exec(piece))) {
      effects.push({ operation: 'set-stats', attack: mark(match[1]), health: mark(match[2]) });
    } else if ((match = single.exec(piece))) {
      effects.push({ operation: 'add-stat', stat: match[2] === '攻击力' ? 'attack' : 'health', amount: mark(match[1]) });
    } else if ((match = typedSingle.exec(piece))) {
      effects.push({ operation: 'set-stat', stat: match[1] === '攻击力' ? 'attack' : 'health', amount: mark(match[2]) });
    } else if (keywords.has(piece)) {
      effects.push({ operation: 'grant-keyword', keyword: keywords.get(piece) });
    } else {
      return null;
    }
  }
  return effects;
}

function attachmentStatRule(text, printed) {
  if (printed.type !== 'ENCHANTMENT' || !text) return null;
  const gems = deathrattleGems.exec(text);
  if (gems) {
    const trigger = 'attached-minion-deathrattle';
    const amount = mark({ 一: '1', 两: '2' }[gems[1]] ?? gems[1]);
    return {
      triggers: [{ event: trigger, owner: 'attached-minion-controller' }],
      effects: [{ operation: 'generate-card', cardId: 'BG20_GEM', trigger, count: amount, destination: 'HAND',
        capacity: 'current-hand-limit', sequence: 0 }],
      duration: 'while-attached',
      executionStatus: 'passive-attached-effect',
      observationRequired: ['active-attached-deathrattle', 'actual-source-linked-hand-arrivals'],
    };
  }
  const rallyAtk = /^进击：使你的其他随从获得\+(\{\d+\}|\d+)攻击力[。.]?$/.exec(text);
  if (rallyAtk) {
    const trigger = 'attached-minion-rally';
    const targets = { owner: 'self', zone: 'BOARD', cardType: 'MINION', count: 'all', exclude: 'source' };
    return {
      triggers: [{ event: trigger, owner: 'self' }],
      effects: [{ operation: 'add-stat', stat: 'attack', amount: mark(rallyAtk[1]), trigger, targets,
        duration: 'permanent', sequence: 0 }],
      targets, duration: 'while-attached',
      executionStatus: 'passive-attached-effect',
      observationRequired: ['current-attachment-and-host', 'current-attachment-stat-layer-if-parameterized'],
    };
  }
  const dmgTaken = /^(嘲讽且)?受到的伤害(翻倍|变为三倍)[。.]?$/.exec(text);
  if (dmgTaken) {
    const trigger = 'attachment-applied';
    const targets = { selector: 'attached-entity', count: 1 };
    const effects = [];
    if (dmgTaken[1]) effects.push({ operation: 'grant-keyword', keyword: 'TAUNT', duration: 'while-attached', targets, trigger, sequence: 0 });
    effects.push({ operation: 'set-damage-taken-multiplier', multiplier: dmgTaken[2] === '变为三倍' ? 3 : 2,
      duration: 'while-attached', targets, trigger, sequence: effects.length });
    return {
      triggers: [{ event: trigger }],
      effects, targets, duration: 'while-attached',
      executionStatus: 'passive-attached-effect',
      observationRequired: ['current-attachment-and-host'],
    };
  }
  const namedLayer = /^([^，。.使]+?)使其属性值提高[。.]?$/.exec(text);
  if (namedLayer && !namedLayer[1].includes('属性值')) {
    const sources = Object.values(require('./card-catalog.json').records).filter(record => record.printed.set === 'BATTLEGROUNDS' && record.printed.type !== 'ENCHANTMENT' &&
      record.identity.form !== 'golden' && String(record.printed.name).replace(/<[^>]*>|\s/g, '') === namedLayer[1]);
    if (sources.length === 1) {
      const trigger = 'attachment-applied', targets = { selector: 'attached-entity', count: 1 };
      return { triggers: [{ event: trigger }], effects: [{ operation: 'bind-named-source-stat-layer', sourceCardId: sources[0].identity.cardId, sourceCardName: namedLayer[1],
        amountsFrom: 'source-linked-attachment-slots', targets, trigger, sequence: 0 }],
      targets, duration: 'while-attached', executionStatus: 'observed-layer-only', observationRequired: ['current-attachment-and-host', 'source-linked-attachment-stat-layer'] };
    }
  }
  const tempAttack = /^直到下个回合，\+@攻击力[。.]?$/.test(text);
  if (tempAttack) {
    const trigger = 'attachment-applied', targets = { selector: 'attached-entity', count: 1 };
    return { triggers: [{ event: trigger }], effects: [{ operation: 'add-stat', stat: 'attack', amount: mark('{0}'), duration: 'until-next-owner-turn', targets, trigger, sequence: 0 }],
      targets, duration: 'until-next-owner-turn', executionStatus: 'passive-attached-effect', observationRequired: ['current-attachment-and-host', 'current-attachment-stat-layer-if-parameterized'] };
  }
  const rallyBeasts = new RegExp('^进击：使你的其他野兽获得\\+(' + number + ')攻击力和此进击效果[。.]?$').exec(text);
  if (rallyBeasts) {
    const trigger = 'attached-minion-rally';
    const targets = { owner: 'self', zone: 'BOARD', race: 'BEAST', count: 'all', exclude: 'source' };
    return { triggers: [{ event: trigger, owner: 'self' }], effects: [{ operation: 'add-stat', stat: 'attack', amount: mark(rallyBeasts[1]), trigger, targets, duration: 'permanent', sequence: 0 },
      { operation: 'grant-source-ability-copy', ability: 'rally', trigger, targets, sequence: 1 }],
    targets, duration: 'while-attached', executionStatus: 'passive-attached-effect', observationRequired: ['current-attachment-and-host', 'current-attachment-stat-layer-if-parameterized'] };
  }
  const extraKeyword = new RegExp('^\\+(' + number + ')/\\+(' + number + ')和一项额外关键词[。.]?$').exec(text);
  if (extraKeyword) {
    const trigger = 'attachment-applied', targets = { selector: 'attached-entity', count: 1 };
    return { triggers: [{ event: trigger }], effects: [{ operation: 'add-stats', attack: mark(extraKeyword[1]), health: mark(extraKeyword[2]), duration: 'while-attached', targets, trigger, sequence: 0 },
      { operation: 'grant-extra-keyword', keywordFrom: 'source-linked-choice', duration: 'while-attached', targets, trigger, sequence: 1 }],
    targets, duration: 'while-attached', executionStatus: 'passive-attached-effect', observationRequired: ['current-attachment-and-host', 'source-linked-granted-keyword'] };
  }
  if (/^获得等同于其对面的随从的属性值[。.]?$/.test(text)) {
    const trigger = 'combat-start', targets = { selector: 'attached-entity', count: 1 };
    return { triggers: [{ event: trigger }], effects: [{ operation: 'copy-stats-from-opposing-minion', duration: 'combat', targets, trigger, sequence: 0 }],
      targets, duration: 'combat', executionStatus: 'passive-attached-effect', observationRequired: ['current-attachment-and-host', 'actual-opposing-minion-at-combat-start'] };
  }
  const prefix = durationPrefix.find(([pattern]) => pattern.test(text));
  const endTurn = text.startsWith(endTurnPrefix);
  const ownedStat = !prefix && !endTurn && text.startsWith('拥有');
  const duration = endTurn ? 'permanent' : prefix?.[1] ?? 'while-attached';
  const effects = statAndKeywordOperations(endTurn ? text.slice(endTurnPrefix.length)
    : prefix ? text.replace(prefix[0], '') : ownedStat ? text.slice(2) : text);
  if (!effects) return null;
  const trigger = endTurn ? 'attached-minion-owner-turn-end' : 'attachment-applied';
  const targets = { selector: 'attached-entity', count: 1 };
  return {
    triggers: [{ event: trigger }],
    effects: effects.map((effect, sequence) => ({ ...effect, duration, targets, trigger, sequence })),
    targets, duration,
    executionStatus: 'passive-attached-effect',
    observationRequired: ['current-attachment-and-host', 'current-attachment-stat-layer-if-parameterized'],
  };
}

const shopRaceBuffLayers = new Map([
  ['BG_ShopBuff_Beast', { dbfId: 127903, attachmentDbfId: 127894, race: 'BEAST' }],
  ['BG_ShopBuff_Demon', { dbfId: 127905, attachmentDbfId: 127896, race: 'DEMON' }],
  ['BG_ShopBuff_Dragon', { dbfId: 127904, attachmentDbfId: 127895, race: 'DRAGON' }],
  ['BG_ShopBuff_Elemental', { dbfId: 125850, attachmentDbfId: 125852, race: 'ELEMENTAL' }],
  ['BG_ShopBuff_Mech', { dbfId: 127906, attachmentDbfId: 127897, race: 'MECH' }],
  ['BG_ShopBuff_Murloc', { dbfId: 127907, attachmentDbfId: 127898, race: 'MURLOC' }],
  ['BG_ShopBuff_Naga', { dbfId: 127910, attachmentDbfId: 127901, race: 'NAGA' }],
  ['BG_ShopBuff_Pirate', { dbfId: 127911, attachmentDbfId: 127902, race: 'PIRATE' }],
  ['BG_ShopBuff_Quilboar', { dbfId: 127908, attachmentDbfId: 127899, race: 'QUILBOAR' }],
  ['BG_ShopBuff_Undead', { dbfId: 127909, attachmentDbfId: 127900, race: 'UNDEAD' }],
]);

function shopAttachmentRule(cardId, dbfId, text, printed) {
  if (printed.type !== 'ENCHANTMENT' || printed.set !== 'BATTLEGROUNDS') return null;
  const trigger = 'tavern-stat-layer-read';
  const common = { triggers: [{ event: trigger }], duration: 'match', executionStatus: 'observed-layer-only' };
  if (cardId === 'BG_ShopBuff' && dbfId === 125664 && text === '酒馆中的随从拥有的属性值提高。') {
    return { ...common, effects: [{ operation: 'bind-current-shop-stat-layer', trigger, sequence: 0,
      totalAttack: mark('{0}'), totalHealth: mark('{1}'), targets: { zone: 'SHOP', cardType: 'MINION', count: 'all' } }],
      observationRequired: ['current-player-attachment-slots', 'existing-layer-and-base-stats-kept-separate'] };
  }
  const raceLayer = shopRaceBuffLayers.get(cardId);
  if (raceLayer && dbfId === raceLayer.dbfId && text === '酒馆中的元素拥有的属性值提高。') {
    const targets = { zone: 'SHOP', cardType: 'MINION', race: raceLayer.race, includeAllRaces: true, count: 'all' };
    return { ...common, targets, effects: [{ operation: 'bind-current-shop-stat-layer', trigger, sequence: 0,
      race: raceLayer.race, amountsFrom: 'source-linked-shop-layer', targets }],
      observationRequired: ['source-linked-race-shop-layer', 'existing-layer-and-base-stats-kept-separate'] };
  }
  if (cardId.endsWith('_Ench') && text === '属性值提高。') {
    const parent = cardId.slice(0, -'_Ench'.length);
    const layer = shopRaceBuffLayers.get(parent);
    if (layer && layer.attachmentDbfId === dbfId) {
      const targets = { selector: 'attached-entity', cardType: 'MINION', count: 1 };
      return { ...common, targets, duration: 'while-attached', effects: [{ operation: 'bind-current-shop-stat-layer',
        trigger, sequence: 0, parent, race: layer.race, scope: 'already-applied-attached-layer', targets }],
        observationRequired: ['current-attachment-and-host', 'current-host-stats-already-include-layer'] };
    }
  }
  if (cardId === 'BG_ShopBuff_MultiRace_Ench' && dbfId === 130596 && text === '属性值提高。') {
    return { ...common, effects: [{ operation: 'bind-current-shop-stat-layer', trigger, sequence: 0,
      scope: 'source-linked-race-and-totals', parent: 'BG_ShopBuff_MultiRace' }],
      semanticUnresolved: ['current-mark-does-not-encode-race-or-stat-amounts'],
      observationRequired: ['typed-source-cast-and-attached-shop-chain'] };
  }
  return null;
}

const repeatedHandReturns = new Map([
  ['BG34_Treasure_608pe', 'BG28_168'],
  ['BG34_Treasure_609pe', 'BG28_512'],
  ['BG34_Treasure_900e', 'BGS_Treasures_006'],
]);
const shopLayers = new Map([
  ['BG28_886e2', { sourceCardId: 'BG28_886', playerLayer: true }],
  ['BG28_886e3', { sourceCardId: 'BG28_886', linkedPlayerLayerCardIds: ['BG28_886e2', 'BG_ShopBuff'] }],
  ['BG_ShopBuff_Ench', { parentCardId: 'BG_ShopBuff' }],
  ['BG_ShopBuff_MultiRace', { sourceCardId: 'BG35_912', playerLayer: true, raceFrom: 'source-bound-target-type' }],
  ['BG21_020pe', { race: 'ELEMENTAL', playerLayer: true }],
  ['BG25_041e', { playerLayer: true }],
  ['BG26_162pe', { race: 'ELEMENTAL', playerLayer: true }],
  ['BG34_855pe', { race: 'ELEMENTAL', playerLayer: true }],
  ['BGS_104pe', { race: 'ELEMENTAL', playerLayer: true }],
  ['BG20_HERO_280_Buddye', { sourceCardId: 'BG20_HERO_280_Buddy', playerLayer: true }],
  ['BG24_Reward_308e', { sourceCardId: 'BG24_Reward_308', playerLayer: true }],
  ['BG30_MagicItem_544pe', { sourceCardId: 'BG30_MagicItem_544', race: 'ELEMENTAL', playerLayer: true }],
  ['BG31_815pe', { race: 'ELEMENTAL', playerLayer: true }],
  ['BG32_814pe', { sourceCardId: 'BG32_814', race: 'ELEMENTAL', playerLayer: true }],
  ['BG32_843pe', { race: 'ELEMENTAL', playerLayer: true }],
  ['BG33_311pe', { playerLayer: true }],
  ['BG28_707e', { race: 'ELEMENTAL', playerLayer: true }],
]);
const spellPurchaseCoupons = new Map([
  ['BG30_MagicItem_979e', ['BG30_MagicItem_979']],
  ['BG31_330e', ['BG31_330', 'BG31_330_G']],
  ['BG31_873pe', ['BG31_873', 'BG31_873_G']],
  ['BG31_HERO_006pe', ['BG31_HERO_006p']],
]);
const heroPowerPriceLayers = new Map([
  ['TB_BaconShop_HERO_42_Buddy_e', 2],
  ['TB_BaconShop_HERO_42_Buddy_G_e', 4],
]);
const combatAttachmentRules = new Map([
  ['BG36_MidGameEffect_000t7e2', { operation: 'set-stat-multiple', stat: 'health', multiplier: 2,
    basis: 'current-combat-health', attachedBonus: { stat: 'health', amount: 15 } }],
  ['BG36_MidGameEffect_000t71e', { operation: 'set-stat-multiple', stat: 'attack', multiplier: 2,
    basis: 'current-combat-attack', attachedBonus: { stat: 'attack', amount: 15 } }],
  ['BG36_MidGameEffect_000t81e', { operation: 'add-stat-multiple', stats: ['attack', 'health'], multiplier: 2,
    basis: 'maximum-combat-stats-or-current-if-unset' }],
  ['BG36_MidGameEffect_000t9e2', { operation: 'add-stat', stat: 'attack',
    amountFrom: 'immediate-left-friendly-minion-current-attack', requiresLeftNeighbor: true }],
  ['BG36_MidGameEffect_000t89e', { operation: 'add-stats-from-deity', stats: ['attack', 'health'],
    sourcePriority: ['own-board-deity-current-stats', 'own-deity-secret-stored-stats'],
    requiresDeity: true }],
  ['BG36_MidGameEffect_000t16e', { operation: 'trigger-deathrattle', timing: 'after-host',
    requiresValidDeathrattle: true, hostDies: false }],
  ['BG36_MidGameEffect_000t90e', { operation: 'summon-attached-minion-copy', count: 1,
    capacity: 'combat-board-space', removeCopiedAuras: true }],
]);
const deathrattleSpawns = new Map([
  ['BG_BOT_312e', ['BG_BOT_312t', 3]],
  ['TB_BaconUps_032e', ['TB_BaconUps_032t', 3]],
  ['BG22_HERO_001p_t1e', ['BG22_HERO_001p_t1et', 1]],
  ['BG28_603e', ['BG28_603t', 1]],
  ['BG29_875e', ['BG29_875t', 1]],
  ['BG29_875_Ge', ['BG29_875_Gt', 1]],
  ['BG30_MagicItem_952e', ['BG26_537', 1]],
  ['BG30_119e', ['BGS_061', 1]],
  ['BG30_119_Ge', ['TB_BaconUps_141', 1]],
  ['BG32_172e', ['BG_TTN_401', 1]],
  ['BG32_172_Ge', ['BG_TTN_401_G', 1]],
  ['BG27_004e', ['BG27_004t2', 1]],
  ['BG27_004_Ge', ['BG27_004_Gt2', 1]],
  ['TB_BaconShop_HP_017e', ['EX1_506a', 1]],
  ['BG36_MidGameEffect_000t61e', ['BG29_864t', 1]],
]);
const deathrattleSacrifices = new Map([
  ['BG36_MidGameEffect_000te2', { attackFrom: 'host-maximum-attack-or-current-if-unset' }],
  ['BG36_MidGameEffect_000t2e2', { healthFrom: 'host-maximum-health' }],
  ['BG20_HERO_282e2', { attackFrom: 'host-maximum-attack', healthFrom: 'host-maximum-health' }],
]);
const deathrattleHandRewards = new Map([
  ['BG30_MagicItem_411e', { cardId: 'BG20_GEM', count: 2 }],
  ['BG36_MidGameEffect_000t5e2', { cardId: null, cardFamily: 'tavern-spell', count: 1, random: true }],
  ['BG30_MagicItem_917e', { cardId: null, cardFamily: 'spellcraft', count: 1, random: true }],
]);
const combatAuras = new Map([
  ['BG26_805pe', { source: 'BG26_805', event: 'combat-start', race: 'BEAST',
    attackField: 'GoldrinnBuffAtk', sourceAttack: 1 }],
  ['BG31_821e', { source: 'BG31_821', event: 'deathrattle', race: 'PIRATE',
    attackField: 'PirateAttackBonus', sourceAttack: 5 }],
  ['BG31_852e', { source: 'BG31_852', event: 'deathrattle', tierParity: 'odd',
    attackField: 'MutatedLasherAttackBuff', healthField: 'MutatedLasherHealthBuff', sourceAttack: 3, sourceHealth: 3 }],
  ['BG33_805pe', { source: 'BG33_805', event: 'friendly-divine-shield-lost',
    attackField: 'AdditionalAttack', sourceAttack: 3 }],
  ['BG34_Giant_362pe', { source: 'BG34_Giant_362', event: 'deathrattle', race: 'BEAST',
    attackField: 'GoldrinnBuffAtk', healthField: 'GoldrinnBuffHealth', sourceAttack: 4, sourceHealth: 4 }],
  ['BG35_890pe', { source: 'BG35_890', event: 'deathrattle', race: 'MECH',
    attackField: 'MechAttackBonus', sourceAttack: 2, multiplyByOnePlusCounter: 'MagnetizedThisGame' }],
  ['BG35_MagicItem_701pe', { source: 'BG35_MagicItem_701', event: 'combat-start', race: 'BEAST',
    attackField: 'GoldrinnBuffAtk', healthField: 'GoldrinnBuffHealth',
    amountFromSource: { basis: 'source-trinket-current-script-slot', slot: 1, value: null }, noGoldenForm: true }],
]);
const playerHistoryLayers = new Map([
  ['BG25_008pe', { event: 'friendly-minion-died', cardIds: ['BG25_008', 'BG25_008_G'],
    field: 'EternalKnightsDeadThisGame' }],
  ['BGDUO31_208pe', { event: 'friendly-minion-died', cardIds: ['BGDUO31_208', 'BGDUO31_208_G'],
    field: 'SanlaynScribesDeadThisGame' }],
  ['BG_TTN_401pe', { event: 'friendly-minion-summoned', cardIds: ['BG_TTN_401', 'BG_TTN_401_G'],
    field: 'AstralAutomatonsSummonedThisGame' }],
  ['BG34_Giant_201pe', { event: 'friendly-minion-died', cardIds: ['BG34_Giant_201', 'BG34_Giant_201_G'],
    payout: { every: 3, randomRace: 'BEAST', requestedForm: 'golden', maximumTier: 'current-owner-tier',
      handCapacity: 'current-hand-limit', countBySource: { BG34_Giant_201: 1, BG34_Giant_201_G: 2 } } }],
]);
const combatKeywordLossLayers = new Map([
  ['BG24_005e2', { keyword: 'REBORN', event: 'reborn-loss-observed', sourceCardIds: ['BG24_005', 'BG24_005_G'] }],
  ['BG25_016e', { keyword: 'REBORN', event: 'opposing-minion-rally',
    sourceCardIds: ['BG25_016', 'BG25_016_G'] }],
  ['BG25_016e2', { keyword: 'TAUNT', event: 'opposing-minion-rally',
    sourceCardIds: ['BG25_016', 'BG25_016_G'] }],
]);
const linkedDiscardLayers = new Map([
  ['BG36_307e', { cardType: 'BATTLEGROUND_SPELL',
    countBySource: { BG36_MagicItem_852: 2, BG36_100: 2, BG36_100_G: 4 },
    trinketSourceBinding: { cardId: 'BG36_MagicItem_852', groupId: mark('{0}'), sourceEntityId: mark('{1}') } }],
  ['BG36_308e', { cardType: 'MINION',
    countBySource: { BG36_HERO_002p: 2, BG36_308: 2, BG36_308_G: 4 } }],
]);
const returningHandForms = new Map([
  ['BG31_Anomaly_102te', { sourceCardIds: ['BG31_Anomaly_102', 'BG31_Anomaly_102t'],
    cardType: 'BATTLEGROUND_SPELL', tierStep: 1,
    unknowns: ['random-tavern-spell-pool-and-upper-tier-rollover-unobserved'] }],
  ['BGS_029e', { sourceCardIds: ['BGS_029'], cardType: 'MINION', retainAttachedEffects: true,
    unknowns: ['old-marker-dragon-text-conflicts-with-current-parent-and-observed-form-binding'] }],
  ['TB_BaconUps_095e', { sourceCardIds: ['TB_BaconUps_095'], cardType: 'MINION', goldenOnly: true, retainAttachedEffects: true }],
]);
const repeatedCarrierEffects = new Map([
  ['BG36_MidGameEffect_000t10e2', { event: 'attached-minion-owner-turn-end', family: 'battlecry',
    replays: 1, usesCurrentBattlecryRepeatRules: true, sourceCardId: 'BG36_MidGameEffect_000t10' }],
  ['BG36_MidGameEffect_000t21e', { event: 'attached-minion-owner-turn-start', family: 'end-turn',
    addedTriggers: 1, preservesNormalEndTurn: true, sourceCardId: 'BG36_MidGameEffect_000t21',
    unknowns: ['combined-start-trigger-order-and-unsupported-carrier-effects-unobserved'] }],
  ['BG36_MidGameEffect_000t78e', { event: 'attached-minion-activated', family: 'activate',
    totalTriggers: 2, separateActivationCommands: false, sourceCardId: 'BG36_MidGameEffect_000t78' }],
]);
const attachedHistoryGrowth = new Map([
  ['BG36_MidGameEffect_000t29e', { event: 'friendly-deathrattle-triggered', amount: 2, field: 'DeathrattlesTriggeredThisGame' }],
  ['BG36_MidGameEffect_000t29te', { event: 'friendly-deathrattle-triggered', amount: 1, field: 'DeathrattlesTriggeredThisGame' }],
  ['BG36_MidGameEffect_000t28e', { event: 'friendly-battlecry-triggered', amount: 3, field: 'BattlecriesTriggeredThisGame' }],
  ['BG36_MidGameEffect_000t28te', { event: 'friendly-battlecry-triggered', amount: 2, field: 'BattlecriesTriggeredThisGame' }],
]);
const selectedDarkGiftAttachments = new Map([
  ['BG36_MidGameEffect_000t14e', { parent: 'BG36_MidGameEffect_000t14', event: 'selected-dark-gift-applied',
    details: { requiresActualGoldenForm: true, countsAsNaturalTriple: false } }],
  ['BG36_MidGameEffect_000t15e', { parent: 'BG36_MidGameEffect_000t15', event: 'attached-minion-divine-shield-applied',
    details: { initialShieldGranted: true, readRemainingHitsFromCurrentShield: true } }],
  ['BG36_MidGameEffect_000t22e', { parent: 'BG36_MidGameEffect_000t22', event: 'current-attached-minion-type-read',
    details: { effectiveRace: 'ALL', changesPrintedRaces: false } }],
  ['BG36_MidGameEffect_000t60e', { parent: 'BG36_MidGameEffect_000t60', event: 'attached-minion-attacking',
    duration: 'while-attacking', details: { appliesWhen: 'carrier-is-attacker' } }],
  ['BG36_MidGameEffect_000t64e', { parent: 'BG36_MidGameEffect_000t64', event: 'owner-physical-card-played' }],
  ['BG36_MidGameEffect_000t64te', { parent: 'BG36_MidGameEffect_000t64t', event: 'owner-physical-card-played' }],
  ['BG36_MidGameEffect_000t74e', { parent: 'BG36_MidGameEffect_000t74', event: 'owner-physical-card-played' }],
  ['BG36_MidGameEffect_000t75e', { parent: 'BG36_MidGameEffect_000t75', event: 'owner-physical-card-played' }],
  ['BG36_MidGameEffect_000t66e', { parent: 'BG36_MidGameEffect_000t66', event: 'attached-minion-rally',
    playerTarget: true, details: { stockField: 'fodderRefreshes', consumeOn: 'owner-tavern-refreshed',
      stockSurvivesTriggerCarrier: true, immediateShopCard: false } }],
  ['BG36_MidGameEffect_000t80e', { parent: 'BG36_MidGameEffect_000t80', event: 'attached-minion-rally',
    playerTarget: true, details: { destination: 'HAND', capacity: 'current-hand-limit' } }],
  ['BG36_MidGameEffect_000t88e', { parent: 'BG36_MidGameEffect_000t88', event: 'owner-card-discarded',
    details: { count: mark('{1}'), historyField: 'CardsDiscardedThisGame',
      eligibleHostZones: ['HAND', 'PLAY'], growsOnEachActualDiscard: true, preservesCurrentCountAcrossValidCopy: true } }],
]);
const invocationMemoryLayers = new Map([
  ['BG22_HERO_001_Buddy_e1', 'earth'],
  ['BG22_HERO_001_Buddy_e2', 'fire'],
  ['BG22_HERO_001_Buddy_e3', 'water'],
  ['BG22_HERO_001_Buddy_e4', 'lightning'],
]);
const saleTransferLayers = require('./sale-transfer-layer').rules;
const turnLayerIds = new Set([
  ...saleTransferLayers.keys(),
  'BG33_112','BG33_112pe','BG35_MagicItem_150e','BG35_MagicItem_150pe',
  'BG24_Reward_719te','BG25_044e2','BG34_888e','BG20_HERO_201p2e2',
  'BG28_843e','BG28_955e','BG34_Treasure_907e','BGS_Treasures_030e','BGS_Treasures_104pe','TB_BaconShop_HP_022e',
  'BG26_135e','BG26_147e','BG28_884e','BG31_825e2','BG31_816pe',
  'BG32_171e2','BG32_171_Ge2', ...repeatedHandReturns.keys(), ...shopLayers.keys(),
  'BG25_011pe','BG26_159pe','BG26_502pe','BG26_149e','BG29_503e','BG28_520e3',
  ...invocationMemoryLayers.keys(),
  'BG28_513e','Bacon_Free_Refresh_Player_Ench','BG32_893e','BGS_Treasures_014e',
  'BG36_MidGameEffect_000t4e','BG36_MidGameEffect_000t4e2',
  ...spellPurchaseCoupons.keys(), ...heroPowerPriceLayers.keys(),
  ...combatAttachmentRules.keys(), 'BG29_813e', 'BG36_MidGameEffect_000t50e', 'BG36_MidGameEffect_000t62e',
  ...deathrattleSpawns.keys(), ...deathrattleSacrifices.keys(), ...deathrattleHandRewards.keys(),
  'BG21_HERO_030pe','BG21_000e','BG21_000_Ge','BG35_MagicItem_740e2',
  'BG36_MidGameEffect_000t52e',
  ...combatAuras.keys(), ...playerHistoryLayers.keys(),
  'BG27_556pe','BG31_835e','BG22_HERO_305tpe','BG36_MagicItem_216pe','BG36_883e',
  ...combatKeywordLossLayers.keys(), 'BG36_MidGameEffect_000t12e','BG31_HERO_801ptje',
  'BG25_HERO_103pe','BG20_HERO_282pe2','BG24_Reward_364e','BG21_HERO_030_Buddy_e',
  ...linkedDiscardLayers.keys(), ...returningHandForms.keys(),
  'BG23_Spellcraft_e','BG31_830pe','BG32_861pe','BG33_870pe','BG35_341e',
  'BG34_Treasure_620e','BG34_854pe','BG31_HERO_801pthe',
  'BG36_MidGameEffect_000t3e2','BG36_MidGameEffect_000t65e','BG36_MidGameEffect_000t82e',
  ...repeatedCarrierEffects.keys(), ...attachedHistoryGrowth.keys(),
  'BG36_MidGameEffect_000t11e','BG36_MidGameEffect_000t11e2','BG36_MidGameEffect_000t18e',
  'BG30_MagicItem_703e','BG27_Anomaly_803e','BG31_850e','BG31_881te2',
  ...selectedDarkGiftAttachments.keys(),
]);
function turnLayerRule(cardId, identity, printed, live) {
  if (!turnLayerIds.has(cardId)) return null;
  const fixed = require('./card-catalog.json').records[cardId];
  if (identity?.cardId !== cardId || identity.dbfId !== fixed.identity.dbfId ||
      printed.type !== fixed.printed.type || printed.set !== 'BATTLEGROUNDS' ||
      printed.templateText !== fixed.printed.templateText ||
      !fixed.printed.scriptSlots.every((n, i) => printed.scriptSlots?.[i] === n)) return null;
  const text = String(printed.templateText).replace(/<[^>]*>|\s/g, '');
  const player = { owner: 'self', zone: 'PLAYER' };
  const attachment = { selector: 'attached-entity', count: 1 };
  const all = { owner: 'self', zone: 'BOARD', cardType: 'MINION', count: 'all' };
  const untilNext = 'until-next-owner-turn', thisTurn = 'current-turn';
  const describe = (event, effect, duration, targets = player, semanticUnresolved = []) => ({
    triggers: [{ event, owner: 'self' }], targets, duration, semanticUnresolved,
    effects: [{ ...effect, targets, trigger: event, sequence: 0, duration }],
    executionStatus: printed.type === 'ENCHANTMENT' ? 'passive-attached-effect' : 'current-legal-cast-required',
    observationRequired: ['same-source-and-host', 'current-effect-timing-and-expiry'],
  });
  const transferLayer = saleTransferLayers.get(cardId);
  if (transferLayer) {
    const { sourceCardId, sourceDbfId } = transferLayer;
    const rule = describe('current-sale-transfer-attachment-read', { operation: 'bind-applied-stat-delta',
      attack: mark('{0}'), health: mark('{1}'), sourceCardId, sourceDbfId, alreadyApplied: true }, 'permanent', attachment);
    rule.observationRequired.push('current-source-creator-and-both-transfer-slots');
    return rule;
  }
  const selectedGift = selectedDarkGiftAttachments.get(cardId);
  if (selectedGift) {
    const { parent, event, duration = 'while-attached', playerTarget, details } = selectedGift;
    const { target, ...parentEffect } = require('./dark-gift-mechanisms.json').rules[parent].effects[0];
    const played = event === 'owner-physical-card-played';
    const rule = describe(event, { ...parentEffect, ...details, sourceCardId: parent,
      ...(played ? { requiresActiveBoardHost: true, repeatOfOneCastIsNotAnotherPlay: true,
        statGainDuration: 'permanent' } : {}) },
    duration, playerTarget ? player : attachment);
    rule.observationRequired.push('same-owner-selected-or-validly-inherited-gift-attachment', 'actual-post-trigger-effect');
    return rule;
  }
  const repeat = repeatedCarrierEffects.get(cardId);
  if (repeat) {
    const { event, unknowns, ...replay } = repeat;
    const rule = describe(event, { operation: 'repeat-carrier-effect', ...replay }, 'while-attached', attachment, unknowns);
    rule.observationRequired.push('current-carrier-effect-and-real-trigger-receipts');
    return rule;
  }
  if (cardId === 'BG36_MidGameEffect_000t11e2') {
    const rule = describe('selected-dark-gift-minion-arrived-in-hand', { operation: 'add-selected-minion-copy',
      sourceCardId: 'BG36_MidGameEffect_000t11', count: 1, destination: 'HAND', capacity: 'current-hand-limit',
      usesNativeTripleCheck: true, consumesTriggerAfterAttempt: true }, 'until-one-shot-trigger', player);
    rule.observationRequired.push('selected-original-arrival-before-copy', 'same-trigger-hand-arrival-or-triple-receipt');
    return rule;
  }
  if (cardId === 'BG36_MidGameEffect_000t11e') {
    return describe('current-attachment-read', { operation: 'bind-copy-gift-marker',
      sourceCardId: 'BG36_MidGameEffect_000t11', observedTriggerCardId: 'BG36_MidGameEffect_000t11e2',
      markerAloneProvesCopyArrival: false }, 'while-attached', attachment, ['independent-copy-trigger-on-this-primary-marker-unobserved']);
  }
  if (cardId === 'BG36_MidGameEffect_000t18e') {
    const rule = describe('attached-minion-owner-turn-end', { operation: 'add-original-minion-copy',
      sourceCardId: 'BG36_MidGameEffect_000t18', period: 2, remaining: mark('{0}'), paysWhenRemainingBeforeTrigger: 1,
      count: 1, destination: 'HAND', capacity: 'current-hand-limit', copyBasis: 'carrier-original-definition',
      goldenCopyBasis: 'catalog-linked-normal-definition' },
    'while-attached', player, ['changed-carrier-copy-identity-and-mixed-trigger-order-require-observation']);
    rule.observationRequired.push('actual-countdown-and-source-linked-copy-arrival');
    return rule;
  }
  if (cardId === 'BG30_MagicItem_703e') {
    const rule = describe('owner-turn-start', { operation: 'offer-trinket-replacement-choice',
      sourceCardId: 'BG30_MagicItem_703', choiceSourceCardId: 'BG30_MagicItem_703t',
      offered: 2, choose: 1, category: 'LESSER_TRINKET', goldCost: 0,
      replacesSameEquippedEntity: true, requiresCurrentLegalChoice: true }, 'while-attached', player);
    rule.observationRequired.push('actual-two-cube-options-and-selected-equipped-entity');
    return rule;
  }
  if (cardId === 'BG27_Anomaly_803e') {
    return describe('owner-turn-start', { operation: 'offer-quest-reward-replacement-choice',
      sourceCardId: 'BG27_Anomaly_803', choiceSourceCardId: 'BG27_Anomaly_803t',
      unlockRecruitRound: 4, offered: 2, choose: 1, requiresCurrentLegalChoice: true },
    'match', player, ['existing-reward-removal-and-new-effect-settlement-order-unbound']);
  }
  if (cardId === 'BG31_850e') {
    const rule = describe('attached-choose-one-minion-played', { operation: 'apply-both-choose-one-branches',
      branchIndices: [0, 1], requiresSeparateBranchChoice: false,
      markAloneConsumesExternalChooseBothCharge: false }, 'while-attached', { ...attachment, cardType: 'MINION' });
    rule.observationRequired.push('bound-carrier-branches-and-separate-effect-receipts');
    return rule;
  }
  if (cardId === 'BG31_881te2') {
    const rule = describe('next-owner-turn-start', { operation: 'add-stats', sourceCardId: 'BG31_881',
      branchCardId: 'BG31_881t2', resultAttachmentCardId: 'BG31_881te3', repetitions: 2,
      attack: { basis: 'source-branch-current-script-slot', slot: 1, value: null },
      health: { basis: 'source-branch-current-script-slot', slot: 2, value: null }, consumeSchedule: true },
    'until-next-owner-turn', all);
    rule.observationRequired.push('actually-installed-source-branch-parameters-and-each-recipient-receipt');
    return rule;
  }
  const handForm = returningHandForms.get(cardId);
  if (handForm) {
    const { unknowns, ...form } = handForm;
    const rule = describe('owner-turn-start', { operation: 'transform-attached-card-in-hand',
      ...form, random: true, replacesSameHandEntity: true, consumesHandSpace: false },
    'while-attached', { ...attachment, zone: 'HAND' }, unknowns);
    rule.observationRequired.push('current-host-in-hand-and-actual-next-form');
    return rule;
  }
  const discardLink = linkedDiscardLayers.get(cardId);
  if (discardLink) {
    const { cardType, ...link } = discardLink;
    const rule = describe('linked-hand-member-used', { operation: 'discard-remaining-linked-hand-cards',
      ...link, useQuota: 'half-the-original-generated-count', transferInDuosTriggers: true,
      bindBy: 'same-source-creation-frame-and-current-member-identity' },
    'until-group-use-quota-met', { ...attachment, zone: 'HAND', cardType });
    rule.observationRequired.push('actual-linked-member-use-and-partner-discard');
    return rule;
  }
  if (cardId === 'BG23_Spellcraft_e') {
    return describe('owner-turn-end', { operation: 'expire-attached-hand-spellcraft', removeFromHand: true },
      'until-owner-turn-end', { ...attachment, zone: 'HAND', cardType: 'SPELL' },
    ['client-expiry-zone-and-ordinary-discard-listeners-unbound']);
  }
  if (cardId === 'BG31_830pe' || cardId === 'BG32_861pe') {
    const temporary = cardId === 'BG32_861pe';
    return describe('current-player-aura-read', { operation: 'bind-tavern-spell-strength',
      attackField: 'TavernSpellAttackBuff', healthField: 'TavernSpellHealthBuff', splitTemporaryLayer: temporary,
      replayObservedAura: false }, 'while-attached', player,
    ['marker-current-slots-unbound-to-player-quality', ...(temporary ? ['temporary-strength-expiry-and-overlap-unbound'] : [])]);
  }
  if (cardId === 'BG33_870pe') {
    return describe('tavern-spell-purchase-price-read', { operation: 'bind-spell-purchase-discount',
      sourceCardIds: ['BG33_870', 'BG33_870_G'], reduction: 2, currency: 'gold', minimumCost: 0,
      initialUsesBySource: { BG33_870: 1, BG33_870_G: 2 }, currentUses: null, consumeOn: 'tavern-spell-bought' },
    'until-next-eligible-purchases', player, ['active-marker-stacking-and-remaining-uses-unbound']);
  }
  if (cardId === 'BG35_341e') {
    const rule = describe('tavern-spell-minion-stat-effect', { operation: 'increase-tavern-spell-stat-gain',
      sourceCardIds: ['BG35_341', 'BG35_341_G'], attack: mark('{0}'), health: mark('{1}'),
      appliesTo: 'spell-originated-minion-stat-increase', ownerLayerRequiresAttachedSource: true },
    'while-attached', { selector: 'actual-spell-stat-recipients', cardType: 'MINION' });
    rule.observationRequired.push('current-magnetic-attachment-pair-and-owner-spell-origin');
    return rule;
  }
  if (cardId === 'BG34_Treasure_620e') {
    const rule = describe('owner-tavern-refreshed', { operation: 'cast-fixed-tavern-spell',
      sourceCardId: 'BG34_Treasure_620', cardId: 'BG28_966', linkedDbfId: 105903,
      target: 'current-refreshed-shop-minions', paysPrintedSpellCost: false }, 'match');
    rule.observationRequired.push('actual-fresh-shop-and-linked-spell-cast-result');
    return rule;
  }
  if (cardId === 'BG34_854pe') {
    const rule = describe('owner-tavern-refreshed', { operation: 'add-stats-to-random-shop-minion',
      sourceCardIds: ['BG34_856','BG34_856_G','BG34_865','BG34_865_G','BG34_444'],
      resultLayerCardId: 'BG34_854e', amountFrom: 'observed-source-or-applied-shop-layer', random: true },
    'match', { owner: 'tavern', zone: 'SHOP', cardType: 'MINION', count: 1 });
    rule.observationRequired.push('same-source-refresh-event-and-actual-shop-recipient');
    return rule;
  }
  if (cardId === 'BG31_HERO_801pthe') {
    const rule = describe('attached-minion-owner-turn-end', { operation: 'add-random-minion-to-hand',
      sourceCardId: 'BG31_HERO_801pth', race: 'MECH', requiresMagnetic: true, count: 1,
      destination: 'HAND', capacity: 'current-hand-limit' }, 'while-attached', player);
    rule.observationRequired.push('actual-magnetic-mech-arrival-and-current-capacity');
    return rule;
  }
  if (cardId === 'BG36_MidGameEffect_000t3e2' || cardId === 'BG36_MidGameEffect_000t82e') {
    const periodic = cardId === 'BG36_MidGameEffect_000t82e';
    const rule = describe(periodic ? 'attached-minion-owner-turn-end' : 'attached-minion-rally',
      { operation: 'add-random-minion-to-hand', count: 1,
        raceFrom: periodic ? 'current-host-effective-race' : 'current-owner-majority-race',
        ...(periodic ? { period: 2, remaining: mark('{0}'), paysWhenRemainingBeforeTrigger: 1 }
          : { maximumTier: 'current-owner-tier' }),
        destination: 'HAND', capacity: 'current-hand-limit' }, 'while-attached', player,
    [periodic ? 'periodic-multiple-or-all-races-resolution-unobserved' : 'majority-tie-selection-and-next-recruit-retention-unobserved']);
    rule.observationRequired.push('actual-trigger-and-source-linked-card-arrival');
    return rule;
  }
  if (cardId === 'BG36_MidGameEffect_000t65e') {
    return describe('attached-minion-owner-turn-end', { operation: 'magnetize-random-minion-to-host',
      race: 'MECH', count: 1, createsHandCard: false }, 'while-attached', attachment,
    ['random-mech-pool-and-candidate-weighting-unobserved']);
  }
  const combatSummons = { ...all, selector: 'friendly-combat-board-space' };
  const lostKeyword = combatKeywordLossLayers.get(cardId);
  if (lostKeyword) {
    const { event, ...loss } = lostKeyword;
    return describe('current-combat-attachment-read', { operation: 'bind-keyword-loss',
      ...loss, removedBy: event, replayRemoval: false }, 'current-combat', attachment,
    cardId === 'BG24_005e2' ? ['reborn-loss-marker-does-not-identify-charge-spend-versus-keyword-removal'] : []);
  }
  if (cardId === 'BG36_MidGameEffect_000t12e' || cardId === 'BG31_HERO_801ptje') {
    const keepsEnchantments = cardId === 'BG31_HERO_801ptje';
    const rule = describe('attached-minion-reborn', { operation: 'restore-stats-on-reborn',
      requiresRebornCharge: true, consumesRebornCharge: true, healthFrom: 'host-maximum-health',
      attackFrom: 'host-attack-with-before-aura-removal-priority', keepExtraKeywords: true,
      keepEnchantmentRecords: keepsEnchantments, keepAttackImmunityCharges: keepsEnchantments }, 'current-combat', attachment);
    if (!keepsEnchantments) {
      rule.triggers.unshift({ event: 'attach', owner: 'self' });
      rule.effects[0].sequence = 1;
      rule.effects.unshift({ operation: 'grant-keyword', keyword: 'REBORN',
        targets: attachment, trigger: 'attach', sequence: 0, duration: 'while-attached' });
      rule.duration = 'per-trigger';
    }
    return rule;
  }
  if (cardId === 'BG25_HERO_103pe') {
    const rule = describe('pre-combat', { operation: 'destroy-and-queue-attached-copy',
      sourceCardId: 'BG25_HERO_103p', requiresHeroPowerUsed: true, consumesMarker: true,
      copyBasis: 'same-minion-parameters-with-board-auras-removed-before-copy-enters',
      preservesDeathTriggers: true }, 'current-combat', attachment);
    const spawn = 'friendly-combat-board-space-available';
    rule.triggers.push({ event: spawn, owner: 'self' });
    rule.effects.push({ operation: 'summon-queued-attached-copy', trigger: spawn, sequence: 1,
      position: 'original-position-from-right', capacity: 'combat-board-space', targets: combatSummons, duration: 'current-combat' });
    return rule;
  }
  if (cardId === 'BG24_Reward_364e') {
    const rule = describe('attached-minion-attack-completed', { operation: 'destroy-attached-minion',
      sourceCardId: 'BG24_Reward_364', preservesDeathTriggers: true }, 'while-aura-active', attachment);
    const apply = 'quest-aura-applied-to-minion';
    rule.triggers.unshift({ event: apply, owner: 'self' });
    rule.effects[0].sequence = 1;
    rule.effects.unshift({ operation: 'add-stats', attack: 7, health: 7, sourceCardId: 'BG24_Reward_364',
      targets: attachment, trigger: apply, sequence: 0, duration: 'while-aura-active' });
    return rule;
  }
  if (cardId === 'BG28_843e') {
    return describe('friendly-deathrattle-trigger-count-read', { operation: 'bind-base-deathrattle-multiplier',
      sourceCardId: 'BG28_843', multiplier: 2, combineWithOtherSources: 'highest-base-before-other-repeat-rules',
      replayObservedAura: false }, 'until-next-owner-turn', player,
    ['fixed-sdk-matches-source-id-on-secret-or-minion-not-client-player-attachment-id']);
  }
  if (cardId === 'BG21_HERO_030_Buddy_e') {
    return describe('current-combat-attachment-read', { operation: 'bind-copied-deathrattle',
      sourceCardIds: ['BG21_HERO_030_Buddy', 'BG21_HERO_030_Buddy_G'],
      copiedAt: 'combat-start', sourceSelection: 'leftmost-two-friendly-deathrattle-minions-excluding-whirl-o-trons',
      copiesPerSource: { BG21_HERO_030_Buddy: 1, BG21_HERO_030_Buddy_G: 2 },
      payloadFrom: 'remembered-deathrattles-on-attached-minion' }, 'current-combat', attachment,
    ['client-marker-source-slot-and-exact-copied-payload-unbound']);
  }
  if (cardId === 'BG20_HERO_282pe2') {
    return describe('current-combat-attachment-read', { operation: 'bind-sacrifice-marker',
      sourceCardId: 'BG20_HERO_282p', relatedDeathrattleCardId: 'BG20_HERO_282e2',
      replayDeathFromMarker: false }, 'current-combat', attachment,
    ['marker-imminent-destruction-timing-not-supported-by-current-hero-power-or-fixed-sdk']);
  }
  const combatAura = combatAuras.get(cardId);
  if (combatAura) {
    const { source, event, race, tierParity, noGoldenForm, ...stats } = combatAura;
    const rule = describe('current-combat-player-aura-read', { operation: 'bind-combat-stat-aura',
      sourceCardIds: noGoldenForm ? [source] : [source, source + '_G'], appliesAfter: event,
      ...(noGoldenForm ? {} : { goldenSourceMultiplier: 2 }), ...stats,
      appliesToLaterCombatSummons: true, replayObservedAura: false }, 'current-combat',
    { ...all, ...(race ? { race } : {}), ...(tierParity ? { tierParity } : {}) });
    rule.observationRequired.push('current-combat-aura-value-and-source');
    return rule;
  }
  const history = playerHistoryLayers.get(cardId);
  if (history) {
    const { event, ...binding } = history;
    const rule = describe('current-player-aura-read', { operation: 'bind-owner-history-count',
      count: mark('{0}'), incrementsOn: event, ...binding }, 'match');
    rule.observationRequired.push('current-owner-counter-slot-one');
    return rule;
  }
  if (cardId === 'BG27_556pe') {
    return describe('friendly-combat-board-space-available', { operation: 'summon-queued-hand-minion-copy',
      sourceCardIds: ['BG27_556', 'BG27_556_G'], queueFrom: 'DiremuckPendingSummons',
      queuedCountBySource: { BG27_556: 1, BG27_556_G: 2 }, sourceZone: 'HAND', sourceRace: 'MURLOC',
      sourcePriority: 'highest-current-attack-eligible', excludePreviouslyUsedHandEntity: true,
      consumesHandCard: false }, 'current-combat', combatSummons);
  }
  if (cardId === 'BG31_835e') {
    const rule = describe('creating-minion-deathrattle-triggered', { operation: 'summon-linked-hand-minion-copy',
      sourceCardIds: ['BG31_835', 'BG31_835_G'], linkedBy: 'exact-creating-entity',
      prerequisite: { event: 'avenge', requiredFriendlyDeaths: 4, generatedRace: 'UNDEAD' },
      oncePerHandEntity: true, consumesHandCard: false }, 'current-combat', combatSummons);
    rule.observationRequired.push('source-linked-hand-identity-and-current-space');
    return rule;
  }
  if (cardId === 'BG22_HERO_305tpe') {
    return describe('current-player-aura-read', { operation: 'bind-owner-history-count',
      sourceCardId: 'BG22_HERO_305p', cardIds: ['BG22_HERO_305t'], count: null,
      summonEvent: 'avenge', requiredFriendlyDeaths: 4 }, 'match', player,
    ['whelp-marker-slot-unbound', 'fixed-sdk-hero-power-progress-is-not-observed-successful-summon-count']);
  }
  if (cardId === 'BG36_MagicItem_216pe') {
    const rule = describe('current-player-aura-read', { operation: 'bind-eternal-portrait-growth',
      sourceCardId: 'BG36_MagicItem_216', sourceTrigger: 'friendly-undead-died',
      attackPerTrigger: 4, healthPerTrigger: 2, count: mark('{0}'),
      independentFrom: 'EternalKnightsDeadThisGame', doublesForGolden: false }, 'match',
    { selector: 'own-eternal-knights', cardIds: ['BG25_008', 'BG25_008_G'] });
    rule.observationRequired.push('current-owner-counter-slot-one');
    return rule;
  }
  if (cardId === 'BG36_883e') {
    const rule = describe('next-owner-turn-start', { operation: 'add-stats-after-winning-combat',
      sourceCardId: 'BG36_883', combat: 'next-after-installation', condition: 'won',
      attack: mark('{0}'), health: mark('{1}'), consumeAfterResult: true }, 'until-next-combat-result', attachment);
    rule.observationRequired.push('actual-next-combat-result-and-bound-stat-payout');
    return rule;
  }
  const deathrattle = 'attached-deathrattle-triggered';
  const survivors = { ...all, selector: 'alive-friendly-combat-minions' };
  const combatSpawn = deathrattleSpawns.get(cardId);
  if (combatSpawn) {
    const [summonCardId, count] = combatSpawn;
    const statsFromHost = cardId === 'BG36_MidGameEffect_000t61e'
      ? { attackFrom: 'host-maximum-attack-or-current-if-unset', healthFrom: 'host-maximum-health' } : {};
    return describe(deathrattle, { operation: 'summon-minion', cardId: summonCardId, count,
      capacity: 'combat-board-space', ...statsFromHost }, 'current-combat', combatSummons);
  }
  if (cardId === 'BG21_HERO_030pe') {
    return describe(deathrattle, { operation: 'summon-random-minion', count: 1,
      tierFrom: 'attached-host-current-tier-or-card-tier', tierOffset: -1, minimumTier: 1,
      capacity: 'combat-board-space' }, 'current-combat', combatSummons);
  }
  const statTransfer = deathrattleSacrifices.get(cardId);
  if (statTransfer) {
    const single = cardId !== 'BG20_HERO_282e2';
    return describe(deathrattle, { operation: 'add-stats', ...statTransfer }, 'current-combat',
      { ...survivors, count: single ? 1 : 'all', excludeAttachedHost: true, random: single });
  }
  if (cardId === 'BG21_000e' || cardId === 'BG21_000_Ge') {
    const base = cardId === 'BG21_000_Ge' ? 2 : 1;
    return describe(deathrattle, { operation: 'pass-buff-and-deathrattle', attackPerStoredRepeat: base,
      healthPerStoredRepeat: base, attachmentCardId: cardId, carryStoredRepeats: true },
    'current-combat', { ...survivors, race: 'BEAST', count: 1, excludeAttachedHost: true, random: true });
  }
  if (cardId === 'BG35_MagicItem_740e2') {
    const rule = describe(deathrattle, { operation: 'add-stats', attack: 3, health: 3,
      retentionRecipient: 'same-original-recruit-minion' }, 'permanent', survivors);
    rule.observationRequired.push('actual-trigger-recipient-and-combat-to-recruit-correspondence');
    return rule;
  }
  const historyGrowth = attachedHistoryGrowth.get(cardId);
  if (historyGrowth) {
    const { event, amount, field } = historyGrowth;
    const rule = describe(event, { operation: 'scale-stats-with-counter',
      attackPerTrigger: amount, healthPerTrigger: amount, count: mark('{1}'),
      countFrom: field, initializeFromPlayerHistory: true,
      growsOnEachResolvedTrigger: true,
      ...(field === 'DeathrattlesTriggeredThisGame' ? { removeCountedStatsWhenRemovingAura: true } : {}) },
    'while-attached', attachment);
    rule.observationRequired.push('current-attachment-slot-two-or-owner-trigger-history');
    return rule;
  }
  const reward = deathrattleHandRewards.get(cardId);
  if (reward) {
    return describe(deathrattle, { operation: 'add-to-hand', ...reward, destination: 'HAND',
      capacity: 'current-hand-limit' }, 'actual-hand-arrival', player,
    cardId === 'BG30_MagicItem_917e' ? ['fixed-simulator-does-not-bind-generated-spellcraft-identity'] : []);
  }
  if (cardId === 'BG36_MidGameEffect_000t52e') {
    const rule = describe(deathrattle, { operation: 'grant-free-refreshes', amount: 2,
      bankTag: 'BACON_FREE_REFRESH_COUNT' }, 'until-spent');
    rule.observationRequired.push('actual-deathrattle-payout-and-player-refresh-bank');
    return rule;
  }
  const combatEffect = combatAttachmentRules.get(cardId);
  if (combatEffect) {
    const { attachedBonus, ...effect } = combatEffect;
    const rule = describe('combat-start', effect, 'current-combat', attachment);
    rule.observationRequired.push('current-combat-host-and-board-before-trigger');
    if (attachedBonus) {
      rule.triggers.unshift({ event: 'attach', owner: 'self' });
      rule.effects[0].sequence = 1;
      rule.effects.unshift({ operation: 'add-stat', ...attachedBonus, targets: attachment,
        trigger: 'attach', sequence: 0, duration: 'while-attached' });
      rule.duration = 'per-trigger';
    }
    return rule;
  }
  if (cardId === 'BG29_813e') {
    const rule = describe('combat-enchantment-gained', { operation: 'retain-combat-enchantment',
      sourceCardIds: ['BG29_813', 'BG29_813_G'], requiresActiveAdjacentSource: true,
      statMultiplierBySource: { BG29_813: 1, BG29_813_G: 2 } }, 'permanent',
    { owner: 'self', zone: 'BOARD', cardType: 'MINION', race: 'DRAGON', selector: 'adjacent-to-active-source' },
    ['player-marker-alone-does-not-bind-current-poet-or-recipient', 'multiple-retention-providers-use-shared-combat-resolution']);
    rule.observationRequired.push('actual-combat-enchantment-delta-and-recruit-recipient');
    return rule;
  }
  if (cardId === 'BG36_MidGameEffect_000t50e') {
    const rule = describe('combat-enchantment-gained', { operation: 'retain-combat-gains',
      amountFrom: 'eligible-combat-stat-delta', statMultiplier: 2, retainExtraKeywords: true }, 'permanent', attachment);
    rule.observationRequired.push('actual-combat-gain-and-same-recruit-recipient', 'current-combat-retention-providers');
    return rule;
  }
  if (cardId === 'BG36_MidGameEffect_000t62e') {
    const rule = describe('spellcraft-effect-applied', { operation: 'retain-generated-spellcraft-effect',
      spellSource: 'attached-minion', requiresMatchingCreator: true }, 'permanent',
    { selector: 'actual-spellcraft-target' });
    rule.observationRequired.push('current-spellcraft-creator-and-provider-attachment', 'actual-spellcraft-target-and-result');
    return rule;
  }
  if (cardId === 'BG26_135e') {
    return describe('next-owner-turn-start', { operation: 'gain-gold', amount: 1, consumeAttachment: true }, untilNext);
  }
  if (cardId === 'BG26_147e') {
    const rule = describe('attached-minion-owner-turn-start', { operation: 'gain-gold', amount: mark('{0}'),
      requiresActiveHost: true }, 'while-attached');
    rule.observationRequired.push('current-host-scheduled-income-receipt', 'current-attachment-slot-one');
    return rule;
  }
  if (cardId === 'BG28_884e') {
    const rule = describe('next-owner-turn-start', { operation: 'gain-gold-by-combat-result',
      combat: 'next-after-installation', amounts: { won: 3, tied: 1, lost: 0 }, consumeAttachment: true }, untilNext);
    rule.observationRequired.push('actual-next-combat-result', 'same-source-marker-consumption-and-payment');
    return rule;
  }
  if (cardId === 'BG31_825e2') {
    return describe('current-player-aura-read', { operation: 'bind-delayed-gold-entitlement',
      delayOwnerTurns: 2, printedScheduleSlot: 2, amount: null,
      branchCardIds: ['BG31_825t2', 'BG31_825_Gt2'] }, 'until-scheduled-payment', player,
    ['delayed-branch-current-amount-and-countdown-slot-unobserved']);
  }
  if (cardId === 'BG28_513e') {
    const rule = describe('next-owner-turn-start', { operation: 'lose-gold', amount: mark('{0}'),
      sourceCardId: 'BG28_513', bankTag: 'BACON_PLAYER_OVERDRAWN_GOLD_NEXT_TURN',
      consumeEntitlement: true }, untilNext);
    rule.observationRequired.push('current-debt-amount', 'same-player-bank-and-actual-deduction');
    return rule;
  }
  if (cardId === 'Bacon_Free_Refresh_Player_Ench') {
    const rule = describe('current-player-aura-read', { operation: 'bind-free-refresh-count',
      countFrom: 'BACON_FREE_REFRESH_COUNT', consumeOn: 'free-refresh-used' }, 'while-attached');
    rule.observationRequired.push('current-owned-refresh-bank-or-mirror', 'actual-refresh-and-counter-change');
    return rule;
  }
  const sources = spellPurchaseCoupons.get(cardId);
  if (sources) {
    const event = 'tavern-spell-bought';
    const rule = describe(event, { operation: 'reduce-purchase-cost', amount: mark('{0}'),
      currency: 'gold', appliesTo: 'tavern-spell', minimumCost: 0, sourceCardIds: sources,
      consumeOn: event }, 'until-next-eligible-purchase');
    rule.observationRequired.push('current-coupon-value', 'actual-shop-cost-and-source-consumption');
    return rule;
  }
  if (cardId === 'BG32_893e') {
    const rule = describe('tavern-spell-purchase-price-read', { operation: 'set-purchase-currency',
      currency: 'health', amountFrom: 'current-cost-tag', currencyTag: 'BACON_COSTS_HEALTH_TO_BUY',
      sourceCardIds: ['BG32_893', 'BG32_893_G'] }, 'while-attached', { ...attachment, zone: 'SHOP', cardType: 'BATTLEGROUND_SPELL' });
    rule.observationRequired.push('current-health-priced-offer', 'current-legal-price-and-actual-payment');
    return rule;
  }
  const powerDiscount = heroPowerPriceLayers.get(cardId);
  if (powerDiscount) {
    return describe('hero-power-price-read', { operation: 'reduce-cost', amount: powerDiscount, currency: 'gold' },
      'while-attached', { ...attachment, zone: 'PLAY', cardType: 'HERO_POWER', cardId: 'TB_BaconShop_HP_047' });
  }
  if (cardId === 'BGS_Treasures_014e') {
    return describe('owner-turn-end', { operation: 'return-linked-card-to-hand', cardId: 'BGS_Treasures_014',
      destination: 'HAND', capacity: 'current-hand-limit' }, 'until-owner-turn-end', player,
    ['full-hand-return-and-instance-continuity-unobserved']);
  }
  if (cardId === 'BG36_MidGameEffect_000t4e') {
    const rule = describe('attached-minion-owner-turn-start', { operation: 'countdown-then-multiply-stats',
      remaining: mark('{0}'), initialOwnerTurns: 2, attackMultiplier: 2, healthMultiplier: 2,
      times: 1, resultLayerCardId: 'BG36_MidGameEffect_000t4e3' }, 'until-payout', attachment);
    rule.observationRequired.push('live-countdown-and-current-host-stats', 'same-host-result-layer');
    return rule;
  }
  if (cardId === 'BG36_MidGameEffect_000t4e2') {
    return describe('current-attachment-display-read', { operation: 'bind-countdown-display',
      remaining: mark('{0}'), activeLayerCardId: 'BG36_MidGameEffect_000t4e',
      resultLayerCardId: 'BG36_MidGameEffect_000t4e3' }, 'while-attached', attachment);
  }
  if (cardId === 'BG31_816pe') {
    const rule = describe('current-player-aura-read', { operation: 'bind-current-family-sale-count',
      family: 'baller', count: mark('{0}') }, 'match');
    rule.observationRequired.push('same-player-sale-counter', 'current-attachment-slot-one');
    return rule;
  }
  if (cardId === 'BG32_171e2' || cardId === 'BG32_171_Ge2') {
    const rule = describe('attached-minion-owner-turn-end', { operation: 'add-stat', stat: 'attack',
      amount: cardId === 'BG32_171_Ge2' ? 2 : 1 }, 'permanent',
    { ...all, race: 'MECH', excludeAttachedHost: true });
    rule.observationRequired.push('current-recipient-effective-races');
    return rule;
  }
  const returnedCard = repeatedHandReturns.get(cardId);
  if (returnedCard) {
    return describe('owner-turn-start', { operation: 'return-linked-card-to-hand', cardId: returnedCard,
      destination: 'HAND', capacity: 'current-hand-limit' }, 'while-attached', player,
    ['full-hand-return-and-instance-continuity-unobserved']);
  }
  const shopLayer = shopLayers.get(cardId);
  if (shopLayer) {
    const { playerLayer, ...source } = shopLayer;
    const recipients = playerLayer ? { owner: 'tavern', zone: 'SHOP', cardType: 'MINION', count: 'all' } : attachment;
    const rule = describe('tavern-stat-layer-read', { operation: 'bind-current-shop-stat-layer',
      ...source, amountsFrom: 'source-linked-shop-layer' }, 'match', recipients);
    rule.observationRequired.push('separate-base-and-existing-layer', 'source-linked-attachment-or-recipient');
    return rule;
  }
  if (cardId === 'BG33_112' || cardId === 'BG33_112pe') {
    const event = cardId === 'BG33_112' ? 'tavern-spell-cast' : 'current-player-aura-read';
    const rule = describe(event, { operation: 'grant-temporary-board-aura',
      attack: mark('{0}'), health: mark('{1}'), applyToLaterBoardEntrants: true,
      auraCardId: 'BG33_112pe', recipientLayerCardId: 'BG33_112e',
      expires: 'before-next-owner-turn-stat-effects' }, untilNext, all);
    if (cardId === 'BG33_112') rule.cost = { type: 'current-action-payment',
      printedDefault: printed.cost, value: live?.current?.cost ?? null };
    return rule;
  }
  if (cardId === 'BG35_MagicItem_150e' || cardId === 'BG35_MagicItem_150pe') {
    return describe('tavern-refreshed', { operation: 'bind-current-turn-tavern-layer',
      sourceCardId: 'BG35_MagicItem_150', retainsOnPurchase: 'unobserved' }, thisTurn,
    cardId.endsWith('pe') ? player : attachment, ['observed-marker-axes-and-purchase-retention-unbound']);
  }
  if (cardId === 'BG24_Reward_719te' || cardId === 'BG25_044e2') {
    return describe('start-next-owner-turn', { operation: 'restore-normal-minion-form', identityFrom: 'bound-current-golden-form',
      removesTemporaryFormOnly: true, grantsTripleReward: false }, untilNext, attachment);
  }
  if (cardId === 'BG34_888e') {
    return describe('attached-minion-played', { operation: 'destroy-entity', afterDeployment: true,
      requiresSameTurnDiscoveredCard: true, sourceCardId: 'BG34_888' }, thisTurn, attachment);
  }
  if (cardId === 'BG20_HERO_201p2e2') {
    const rule = describe('attachment-applied', { operation: 'add-stat', stat: 'attack',
      amountFrom: 'stage-two-source-bound-script-slot',
      attackSlot: 1, sourceCardId: 'BG20_HERO_201p2', sourceDbfId: 71644 }, untilNext, attachment);
    rule.observationRequired.push('current-stage-two-creator-and-attack-slot-or-confirmed-pair-receipt');
    return rule;
  }
  if (cardId === 'BGS_Treasures_104pe') {
    return describe('tavern-spell-paid', { operation: 'reduce-cost', amount: 1, appliesTo: 'tavern-spell' }, thisTurn);
  }
  if (cardId === 'TB_BaconShop_HP_022e') {
    return describe('next-friendly-battlecry', { operation: 'set-trigger-multiplier', count: 2,
      family: 'battlecry', consumeOnFirstEligibleTrigger: true }, thisTurn, player, ['concurrent-repeat-stacking-unverified']);
  }
  if (cardId === 'BG25_011pe') {
    return describe('current-player-aura-read', { operation: 'bind-player-race-attack-layer', race: 'UNDEAD', amount: mark('{0}') }, 'match');
  }
  if (cardId === 'BG26_159pe' || cardId === 'BG26_502pe') {
    return describe('current-player-aura-read', { operation: 'bind-player-cast-quality',
      quality: cardId === 'BG26_159pe' ? 'blood-gem' : 'deep-blues', attack: mark('{0}'), health: mark('{1}') }, 'match');
  }
  if (cardId === 'BG26_149e') {
    return describe('owner-minion-magnetized', { operation: 'extra-magnetic-copy', race: 'MECH', extraCopies: 1 }, 'while-attached', attachment);
  }
  if (cardId === 'BG29_503e') {
    return describe('attachment-applied', { operation: 'bind-magnetic-attachment', targetRace: 'MECH' }, 'while-attached', attachment);
  }
  if (cardId === 'BG28_520e3') {
    return describe('attachment-applied', { operation: 'remove-keyword', keyword: 'TAUNT' }, 'while-attached', attachment);
  }
  const invMemory = invocationMemoryLayers.get(cardId);
  if (invMemory) {
    return describe('source-deathrattle-triggered', { operation: 'remember-elemental-invocation', element: invMemory }, 'while-attached', attachment);
  }
  const match = /(亡语|战吼|回合结束效果)(?:会触发|额外触发)(一|两)次。$/.exec(text);
  if (!match) return null;
  const family = { 亡语: 'deathrattle', 战吼: 'battlecry', 回合结束效果: 'turn-end' }[match[1]];
  return describe('friendly-' + family + '-triggered', {
    operation: text.includes('额外触发') ? 'add-trigger-repeats' : 'set-trigger-multiplier',
    family, count: match[2] === '两' ? 2 : 1,
  }, text.startsWith('直到') ? untilNext : thisTurn, player, ['concurrent-repeat-stacking-unverified']);
}

module.exports = { attachmentStatRule, shopAttachmentRule, statAndKeywordOperations, turnLayerRule };
