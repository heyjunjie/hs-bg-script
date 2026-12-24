'use strict';

const { seasonCardData } = require('../../data/season-card-data');
const { timewarpStock } = require('../../data/season15-timewarp');

// Group identities and the original tutorial remain in the archived guide.
// These are the roles and trigger changes for the pinned 37.2 solo pool.
const migrations = {
  'guide-quilboar-choose-one': {
    groups: { growth: ['BG28_583'], supply: ['BG30_123'] },
  },
  'guide-quilboar-spells': {
    groups: { growth: ['BG37_037'], multiplier: ['BG35_883'] },
    loop: { trigger: 'targeted-spell-mission', repeatable: false },
  },
  'guide-quilboar-barrage': {
    groups: { growth: ['BG37_Giant_810'], supply: ['BG35_433','BG28_582'] },
    loop: { resource: 'gold-spent', trigger: 'spend-gold-gem-payout', payoff: 'quilboar-board' },
  },
  'guide-quilboar-hand-gems': {
    groups: { supply: ['BG35_433','BG28_582'] },
  },
  'guide-mech-purchase': {
    groups: { supply: ['BG37_180','BG26_148'], growth: ['BG37_019'] },
    loop: { resource: 'magnetic', trigger: 'magnetize-then-shield-break' },
  },
  'guide-mech-end-turn': {
    groups: { supply: ['BG26_148'], payoff: ['BG34_175'] },
    loop: { resource: 'magnetic', trigger: 'deathrattle-then-magnetize' },
  },
  'guide-mech-spark': {
    groups: { growth: ['BG31_177'], supply: ['BG29_503'], payoff: ['BG34_175'] },
    loop: { resource: 'mech-play', trigger: 'play-or-magnetize-mech' },
  },
  'guide-mech-spells': {
    groups: { growth: ['BG35_341'], payoff: ['BG37_019','BG34_Giant_209'] },
    loop: { trigger: 'buff-mech-then-magnetize' },
  },
  'guide-murloc-keywords': {
    groups: { growth: ['BG31_148'], supply: ['BG32_332','BG31_149'] },
    loop: { resource: 'battlecry', trigger: 'keyword-variety-battlecry' },
  },
  'guide-undead-sacrifice': {
    successors: ['season15-undead-overflow-rally','season15-undead-overflow-battlecry'],
  },
  'guide-demon-damage-consume': {
    groups: { supply: ['BG36_731'] },
    loop: { resource: 'targeted-spell-or-self-damage' },
  },
  'guide-dragon-shield-retain': {
    groups: { payoff: ['BG24_500','BG36_245'] },
  },
  'guide-dragon-rally': {
    groups: { growth: ['BG37_304','BG37_Giant_400'], payoff: ['BG24_500'] },
  },
  'guide-pirate-chest': {
    groups: { supply: ['BG36_520','BG36_521','BG36_523','BG37_Giant_230'] },
    loop: { resource: 'chest-or-discover' },
  },
  'guide-beast-lobster': {
    groups: { growth: ['BG34_Giant_609','BG34_Giant_202'] },
  },
  'guide-beast-beetles': {
    conditionalTrinkets: ['BG32_MagicItem_860','BG32_MagicItem_860t'],
    groups: { growth: ['BG26_802'] },
    loop: { trigger: 'avenge-beetle-summon' },
  },
  'guide-elemental-ultraviolet': {
    groups: { growth: ['BG37_883'] },
    transitionCardIds: ['BG37_015','BG37_016','BG37_887','BG37_888'],
    loop: { resource: 'elemental-invocation', trigger: 'keyword-variety-end-turn', payoff: 'elemental-board' },
  },
  'guide-aberration-deathrattle': {
    groups: { growth: ['BG36_113','BG37_Giant_528'] },
    loop: { resource: 'rally-or-deathrattle', trigger: 'deity-deathrattle' },
  },
  'guide-aberration-tea': {
    groups: { payoff: ['BG37_050','BG36_113'] },
  },
  'guide-aberration-venom': {
    groups: { payoff: ['TB_BaconShop_HP_033t','BG37_Giant_900'] },
    loop: { resource: 'reborn-or-venom', trigger: 'death-order' },
  },
  'guide-aberration-end-discard': {
    groups: { supply: ['BG36_100','BG37_Giant_522'], discard: ['BG36_311'] },
    transitionCardIds: ['BG37_Giant_529'],
    loop: { resource: 'discard-fodder', trigger: 'cast-linked-spell-or-activate-discard',
      linkedDiscardSources: ['BG36_100','BG37_Giant_522'] },
  },
};

const projectedGuides = new WeakMap();
function currentGuides(guides, clientBuild) {
  if (!seasonCardData(clientBuild)) return guides;
  if (projectedGuides.has(guides)) return projectedGuides.get(guides);
  const result=guides.map(guide=>{
    const migration=migrations[guide.id];
    return {...guide, clientBuild,
      ...(migration?{migration}:{}),
      transitionCardIds:[...new Set([...(guide.transitionCardIds??[]),...(migration?.transitionCardIds??[])])],
      coreGroups:guide.coreGroups.map(group=>({...group,
        cardIds:migration?.groups?.[group.id]??group.cardIds})),
      loop:{...guide.loop,...migration?.loop},
    };
  });
  projectedGuides.set(guides,result);
  return result;
}

const beastSpellGuide = {
  id: 'season15-beast-spell-layer', race: 'BEAST', learningRank: 34, clientBuild: 260747,
  name: "枭兽野兽成长", group: "野兽流",
  description: "有年迈的枭兽、其他在场野兽和可对枭兽施放的法术时，比较本轮永久成长。",
  coreGroups: [{ id: 'growth', role: 'growth', zone: 'PLAY', minCopies: 1, cardIds: ['BG37_328'] }],
  transitionCardIds: [],
  loop: { resource: 'targeted-spell', trigger: 'beast-layer-on-self-cast', payoff: 'multiple-beasts' },
  conditions: ['current-targeted-cast-and-live-beasts'],
  boundaries: ['future-spell-supply-and-beast-arrivals-unobserved'],
};

function planningGuides(guides, clientBuild) {
  const archived = currentGuides(guides, clientBuild);
  return clientBuild === beastSpellGuide.clientBuild ? [...archived, beastSpellGuide] : archived;
}

let timewarpMinions;
function guideSource(clientBuild, cardId) {
  const season=seasonCardData(clientBuild);
  const record=season?.catalog.records[cardId];
  if(!record)return null;
  if(record.availability.channels.minion===true)return 'ordinary-tavern';
  timewarpMinions??=new Set(['minor','major'].flatMap(edition=>timewarpStock(clientBuild,edition)
    .filter(row=>row.status==='official-listed'&&row.type==='MINION').map(row=>row.cardId)));
  return timewarpMinions.has(cardId)?'timewarp':'conditional';
}

module.exports = { currentGuides, planningGuides, guideSource };
