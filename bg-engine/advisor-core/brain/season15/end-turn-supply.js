'use strict';

const { seasonCardData, SEASON_15_BUILD } = require('../../data/season-card-data');
const current = require('../../data/current-visible-state');
const activity = require('../../data/current-activity');
const battlecruiser = require('./battlecruiser-offers');
const { hostCardIds: battlecruiserHosts, byTier: battlecruiserTiers } = require('../../data/season15-hero-sources')
  .heroSourceDefinitions(SEASON_15_BUILD)['battlecruiser-upgrades'];
const bunkerCards = new Set(Object.values(battlecruiserTiers).flat().filter(id => /^BG31_HERO_801pth[2-7]?$/.test(id)));

const chromadrakes = new Set(['BG37_012', 'BG37_012_G', 'BG37_Giant_307', 'BG37_Giant_307_G']);
const invocations = new Set(['BG37_015', 'BG37_015_G']);
const sellemental = /^BG34_Giant_067(?:_G)?$/;
const botani = /^BG34_Giant_594(?:_G)?$/;
const sellementalCard = 'BGS_115';

function isSellemental(context, cardId) {
  return context?.mode === 'solo' && context.clientBuild === SEASON_15_BUILD && sellemental.test(cardId || '');
}

function sellementalRequest(requested, sourceCardId) {
  const count = sourceCardId.endsWith('_G') ? 2 : 1;
  return requested.length === count && requested.every(id => id === 'BGS_115t') ? Array(count).fill(sellementalCard) : null;
}

const invocationCards = ['BG37_890', 'BG37_891', 'BG37_892', 'BG37_893'];

function bunkerRule(state, block, source, owner) {
  const fromAttachment = source.cardId === battlecruiser.bunker;
  if (!fromAttachment && !battlecruiserHosts.includes(source.cardId)) return null;
  const { catalog } = seasonCardData(SEASON_15_BUILD);
  const marks = fromAttachment ? [source] : state.enchantmentsOn(source.id)
    .filter(mark => mark.cardId === battlecruiser.bunker).map(mark => state.entities.get(mark.entityId));
  const installed = marks.filter(mark => battlecruiser.activeAttachment(state, mark, owner));
  if (!installed.length) return null;
  const markerDbfId = catalog.records[battlecruiser.bunker].identity.dbfId;
  const explicit = fromAttachment || block.effectCardId === battlecruiser.bunker || bunkerCards.has(block.effectCardId);
  if (catalog.records[block.effectCardId] && !explicit || block.triggerKeyword !== 'END_OF_TURN_TRIGGER'
    && !(explicit && block.triggerKeyword === 'TRIGGER_VISUAL')) return null;
  const installedDbfIds = new Set(installed.map(mark => mark.tags.CREATOR_DBID));
  const sourceDbfIds = [...bunkerCards].map(id => catalog.records[id].identity.dbfId).filter(id => installedDbfIds.has(id));
  return { dbfId: catalog.records[source.cardId].identity.dbfId, count: 1,
    seasonSupply: { type: 'MINION', bunker: { explicit, attachmentIds: installed.map(mark => mark.id),
      dbfIds: [markerDbfId, ...sourceDbfIds] } } };
}

function sourceRule(state, block, source, player, step) {
  if (state.parser.clientBuild !== SEASON_15_BUILD || state.parser.gameType !== 'GT_BATTLEGROUNDS'
    || state.phase !== 'recruit' || step !== 'MAIN_END' || source.tags.CONTROLLER !== player?.playerId) return null;
  const bunker = bunkerRule(state, block, source, player.playerId);
  if (bunker) return bunker;
  const fixed = sellemental.test(source.cardId);
  const currentTier = botani.test(source.cardId) ? state.heroInfo(state.myHero())?.tier : null;
  if (botani.test(source.cardId) && (!Number.isSafeInteger(currentTier) || currentTier < 1 || currentTier > 7)) return null;
  const isMinionReward = fixed || currentTier !== null || chromadrakes.has(source.cardId);
  if (!isMinionReward && !invocations.has(source.cardId)) return null;
  if (block.triggerKeyword !== 'END_OF_TURN_TRIGGER' || block.effectIndex === 2
    || !current.visible(source, { types: ['MINION'], zones: ['PLAY'] })
    || activity.read(source, 'SILENCED').value !== false || activity.read(source, 'DORMANT').value !== false) return null;
  const card = seasonCardData(SEASON_15_BUILD).card(source.cardId);
  return { dbfId: card.dbfId, count: source.cardId.endsWith('_G') ? 2 : 1,
    seasonSupply: {
      type: isMinionReward ? 'MINION' : 'BATTLEGROUND_SPELL',
      ...(currentTier !== null ? { requiredTier:currentTier } : { cardIds: fixed ? [sellementalCard]
        : isMinionReward ? [...require('../sdk-end-turn').sdk({ clientBuild: SEASON_15_BUILD, mode: 'solo' }).chromadrakeIds] : invocationCards }),
    } };
}

function isPoolCard(entity, supply) {
  if (supply.requiredTier !== undefined) {
    const card = seasonCardData(SEASON_15_BUILD).card(entity.cardId);
    return entity.tags.CARDTYPE === 'MINION' && card?.type === 'Minion' && card.techLevel === supply.requiredTier;
  }
  if (supply.bunker) {
    const card = seasonCardData(SEASON_15_BUILD).card(entity.cardId);
    return entity.tags.CARDTYPE === 'MINION' && card?.type === 'Minion' && card.races?.includes('MECH')
      && require('../../data/magnetic-definition').magneticDefinition(card);
  }
  if (!supply.cardIds.includes(entity.cardId)) return false;
  return supply.type === 'MINION' ? entity.tags.CARDTYPE === 'MINION'
    : ['SPELL', 'BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE)
      && seasonCardData(SEASON_15_BUILD).card(entity.cardId)?.spellSchool === 'TAVERN';
}

module.exports = { sourceRule, isPoolCard, isSellemental, sellementalRequest, sellementalCard };
