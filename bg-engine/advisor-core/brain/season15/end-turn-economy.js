'use strict';

const { SEASON_15_BUILD, seasonCardData } = require('../../data/season-card-data');
const { revisedEffect } = require('../../data/season15-revised-effects');
const current = require('../../data/current-visible-state');
const activity = require('../../data/current-activity');
const slots = require('../../data/current-script-slots');

const DISCOUNTS = new Set(['BG37_009', 'BG37_009_G']);
const CAP_MISSIONS = new Set(['BG37_314', 'BG37_314_G']);
const sourceId = source => source.id ?? source.entityId;
const validAmount = value => Number.isSafeInteger(value) && value > 0;

function currentMission(source) {
  const tags = source.tags;
  if (!current.currentTag(source,'BACON_MISSION') || tags.BACON_MISSION !== 1) return null;
  const alternate = 'USE_ALTERNATE_CARD_TEXT';
  if (!Object.hasOwn(tags,alternate) && !source.tagSources?.[alternate]) return 'pending';
  if (!current.currentTag(source,alternate)) return null;
  return tags[alternate] === 1 ? 'completed' : tags[alternate] === 0 ? 'pending' : null;
}

const isCapMission = source => CAP_MISSIONS.has(source?.cardId);

function capMission(source, rule) {
  const state = currentMission(source);
  if (state === 'completed') return { status: 'skipped' };
  const threshold = slots.read(source,rule.counter.threshold.slot).value;
  const amount = slots.read(source,rule.effects[0].amount.slot).value;
  const attack = source.tags.ATK;
  if (state !== 'pending' || !validAmount(threshold) || !validAmount(amount)
    || !Number.isSafeInteger(attack) || !current.currentTag(source,'ATK')) return { status: 'unobserved' };
  return attack >= threshold ? { status: 'ready', attack, threshold, amount } : { status: 'skipped' };
}

function inspectCapMission(source) {
  const rule = revisedEffect(seasonCardData(SEASON_15_BUILD).catalog.records[source.cardId]);
  return capMission(source, rule);
}

function projectCapMission(draft, source, projectGoldCap) {
  const mission = inspectCapMission(source);
  if (mission.status !== 'ready') return mission;
  source.tags = { ...source.tags, USE_ALTERNATE_CARD_TEXT: 1 };
  return { status: 'completed', event: { kind: 'gold-cap-increase',
    sourceEntityId: source.id, sourceCardId: source.cardId, phase: 'end-turn', lifetime: 'permanent',
    ...projectGoldCap(draft,draft,mission.amount), actualGainConfirmed: false } };
}

function forecastSeason15EndTurnEconomy(context, {repeatsFor,projectGoldCap,nextRecruitBaseGold}) {
  const { board, playerId, mode } = context;
  const build = context.game?.clientBuild ?? context.clientBuild;
  const sources = board.filter(source => DISCOUNTS.has(source.cardId) || CAP_MISSIONS.has(source.cardId));
  if (build !== SEASON_15_BUILD || mode !== 'solo' || !sources.length) return null;

  const events = [], unknown = [];
  const draft = {goldCap:context.goldCap ?? null};
  const season = seasonCardData(build);
  let repeats;
  for (const source of sources) {
    const tag = source.tags;
    const id = sourceId(source);
    if (tag?.CONTROLLER !== playerId || !current.visible(source,{zones:['PLAY']})) {
      unknown.push('season15-end-turn-economic-source-unbound:'+id);
      continue;
    }
    const activityState = [activity.read(source,'SILENCED').value,activity.read(source,'DORMANT').value];
    if (activityState.includes(true)) continue;
    if (activityState.includes(null)) {
      unknown.push('season15-end-turn-economic-source-activity-unobserved:'+id);
      continue;
    }
    const common = { sourceEntityId:id, sourceCardId:source.cardId, cardId:source.cardId,
      phase:'end-of-turn', currentGoldGain:0, actualGainConfirmed:false };
    const rule = revisedEffect(season.catalog.records[source.cardId]);
    const [effect] = rule.effects;
    if (DISCOUNTS.has(source.cardId)) {
      const reduction = slots.read(source,effect.amount.slot).value;
      repeats ??= repeatsFor(context);
      if (!validAmount(reduction) || repeats.unknown.length) {
        unknown.push('battlecry-purchase-discount-parameters-unobserved:'+id,...repeats.unknown);
        continue;
      }
      events.push({...common,kind:'battlecry-purchase-discount',resource:'战吼随从购买减费',
        reductionPerUse:reduction,uses:effect.uses*repeats.count,filter:effect.filter,
        scope:'conditional-future-purchase-price',observedGoldSaved:null,currentPrice:null});
      unknown.push('battlecry-purchase-discount-installation-redemption-and-price-unobserved:'+id);
      continue;
    }
    const mission = capMission(source, rule);
    if (mission.status === 'unobserved') unknown.push('end-turn-gold-cap-mission-progress-unobserved:'+id);
    if (mission.status !== 'ready') continue;
    const { attack, threshold, amount } = mission;
    const cap = projectGoldCap(draft,draft,amount);
    events.push({...common,...cap,kind:'gold-cap-increase',resource:'使命提高金币上限',
      scope:'conditional-end-turn-threshold',attack,threshold});
    unknown.push('end-turn-mission-gold-cap-completion-and-payment-unobserved:'+id);
  }
  const capacityBefore = context.goldCap ?? null, projectedGoldCap = draft.goldCap;
  const capacityIncrease = events.filter(event => event.kind === 'gold-cap-increase')
    .reduce((sum,event) => sum+event.capacityIncrease,0);
  const base = {observedRecruitBaseGold:context.observedRecruitBaseGold,
    projectedRecruitBaseGold:context.projectedRecruitBaseGold};
  let nextRecruitGoldIncrease = 0;
  if (capacityIncrease) {
    const previous = nextRecruitBaseGold({...base,goldCap:capacityBefore});
    const projected = nextRecruitBaseGold({...base,goldCap:projectedGoldCap});
    nextRecruitGoldIncrease = projectedGoldCap === null || previous === null ? null : projected-previous;
  }
  return {events,unknown,capacityBefore,capacityIncrease,projectedGoldCap,nextRecruitGoldIncrease,currentGoldGain:0};
}

module.exports = { forecastSeason15EndTurnEconomy, isCapMission, inspectCapMission, projectCapMission };
