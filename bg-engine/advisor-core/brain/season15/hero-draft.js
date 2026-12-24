'use strict';

const { selectionStages } = require('../../bg-choice');
const { heroIdentityRule } = require('../../data/battleground-hero-identity');
const { seasonCardData, SEASON_15_BUILD, isSeason15Build } = require('../../data/season-card-data');
const { currentTag, visible } = require('../../data/current-visible-state');
const powerSlots = require('../../data/hero-power-slots');

function observe(state, heroView) {
  const { parser, gameId, turn, phase } = state;
  if (!isSeason15Build(parser.clientBuild) || parser.gameType !== 'GT_BATTLEGROUNDS' || !gameId
    || turn > 1 || (phase !== 'heroSelect' && phase !== 'recruit')) return null;
  const me = state.humanPlayer();
  if (!me) return null;

  const choice = Array.from(state.choiceHistory.values()).find(row =>
    row.type === 'MULLIGAN' && row.gameId === gameId && row.turn <= turn && row.playerId === me.playerId);
  if (!choice || !choice.countsObserved || choice.countMin !== 1 || choice.countMax !== 1 || choice.offerConflict) return null;
  const stages = selectionStages(choice, choice.sourceEntityId, gameId, choice.turn, me.playerId);
  if (!stages.offers || !stages.authoritative || choice.clientConflict || stages.authIds.length !== 1) return null;

  const heroEntityId = stages.authIds[0];
  const offered = choice.entityRefs[stages.optionIds.indexOf(heroEntityId)];
  const { catalog } = seasonCardData(SEASON_15_BUILD);
  const facts = catalog.records[offered?.cardId];
  const definition = facts && heroIdentityRule(facts, catalog)?.effects.find(effect =>
    effect.operation === 'bind-hero-and-default-power');
  if (!definition || offered.playerId !== me.playerId
    || !(choice.authoritativeResultLine > choice.offerLine)) return null;
  const selection = {
    choiceId: choice.id, heroEntityId, heroCardId: offered.cardId,
    baseHeroCardId: definition.baseHeroCardId, defaultPowerCardId: definition.powerCardId,
    clientSelectionObserved: stages.sent, status: 'selection-confirmed',
  };

  const player = state.entities.get(me.entityId);
  const hero = state.entities.get(heroEntityId);
  const heroLink = player?.tagSources?.HERO_ENTITY;
  if (player?.tags.HERO_ENTITY !== heroEntityId || heroLink?.channel !== 'PowerTaskList'
    || heroLink.line <= choice.authoritativeResultLine || !currentTag(player, 'HERO_ENTITY')
    || hero?.cardId !== offered.cardId || hero.tags.CONTROLLER !== me.playerId
    || !visible(hero, { types: ['HERO'], zones: ['PLAY'] })) return selection;

  const primary = powerSlots.roster(state).find(row => row.cardId === definition.powerCardId ||
    (definition.powerCardId === 'TB_BaconShop_HP_041' && require('../../data/effects').ratKingRace(row.cardId)));
  if (!primary) return selection;
  const slot = powerSlots.resolve(state, primary.entityId);
  const power = state.entities.get(primary.entityId);
  const installed = power.tagSources?.ZONE;
  const declaredPower = hero.tags.HERO_POWER_ENTITY;
  if (slot.status !== 'bound' || slot.index !== 0 || !visible(power, { types: ['HERO_POWER'], zones: ['PLAY'] })
    || installed?.channel !== 'PowerTaskList' || installed.line <= choice.authoritativeResultLine
    || (declaredPower > 0 && declaredPower !== power.id)) return selection;

  return {
    ...selection, ...(primary.cardId !== definition.powerCardId ? {installedPowerCardId:primary.cardId} : {}), status: 'default-power-installed', powerEntityId: power.id,
    powerSlot: slot.index, health: heroView?.health ?? null, armor: heroView?.armor ?? null,
  };
}

module.exports = { observe };
