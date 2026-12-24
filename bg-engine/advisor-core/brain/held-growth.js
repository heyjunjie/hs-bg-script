'use strict';
const { effectProfile, withObservedBuffAmounts } = require('../data/effects');
const { chooseTarget } = require('./targets');
const { forecastSpellWithBoardTriggers, spellGrowthExpectation, shopGrowthExpectation } = require('./effect-transition');
const { spellTriggerSource, hooktailGrowth } = require('./spell-trigger-source');
const { mindflayerStats, terrorStats } = require('./deity-state');

function applyObservedSpellGrowth(draft, profile, spell, target, brain,before=draft) {
  const current=before.hand?.find(e=>e.id===spell.id&&e.cardId===spell.cardId);
  if(!current)return false;
  const result = forecastSpellWithBoardTriggers(before, profile.effect, target,
    id => brain.card(id), current, { terrorGrowth: brain.experiment?.terrorGrowth !== false, azeriteShopGrowth: brain.experiment?.azeriteShopGrowth !== false, deityGrowth: brain.experiment?.deityGrowth !== false, cards: brain.cards });
  if (result.status !== 'deterministic') return false;
  return require('./spell-forecast-state').applySpellForecast(draft,result,{sourceEntityId:spell.id});
}

function plainGrowthSpell(profile) {
  if (!profile || profile.executionReady === false || profile.random
    || profile.effect?.duration !== 'permanent') return false;
  const effect = profile.effect;
  return profile.cardId === 'BG28_168' && effect.kind === 'stats-all-friendly'
    || effect.kind === 'stats' && profile.steps?.length === 2
      && !effect.scalesWithTavernEffects && !effect.scalesWithTavernSpellBuff
      && !effect.scalesWithBloodGemBuff && !effect.transfersAdjacentBloodGems
      && !effect.conditionalNextTurn;
}

function heldEngineRoute(engine, brain) {
  if (hooktailGrowth(engine, id => brain.card(id)) != null) return 'pirate-dragon-spell-scaling';
  if (brain.experiment?.deityGrowth !== false && (mindflayerStats(engine, id => brain.card(id))
    || brain.experiment?.terrorGrowth !== false && terrorStats(engine, id => brain.card(id))))
    return 'aberration-deity-spell-scaling';
  if (brain.experiment?.azeriteShopGrowth !== false && ['BG28_707','BG28_707_G'].includes(engine.cardId)
    && require('../data/patch-history').azeriteGrowth(brain.card(engine.cardId)))
    return 'elemental-azerite-shop-scaling';
  return null;
}

// Only already-held, currently castable resources may justify setting up an
// exact modeled engine. No future shop, generated spell or target is credited.
function heldGrowthCandidates({ brain, ctx, state, legal, candidates, durationMs }) {
  if (brain.experiment?.heldGrowth === false || brain.experiment?.growthRoutes === false) return [];
  const out = [], owner = state.humanPlayer()?.playerId;
  for (const engine of ctx.hand) {
    const routeId = heldEngineRoute(engine, brain);
    if (!routeId || engine.tags?.SILENCED === 1
      || engine.tags?.ZONE !== 'HAND' || engine.tags.CARDTYPE !== 'MINION'
      || engine.tags.CONTROLLER !== owner || engine.tags.BATTLECRY || engine.tags.LITERALLY_UNPLAYABLE) continue;
    const raw = state.parser.options.list.find(row => row.entityId === engine.id
      && row.cardId === engine.cardId && ['NONE', 'REQ_MINION_CAP'].includes(row.error)
      && !row.subOptions?.length);
    const plays = candidates.filter(c => c.addBoard?.id === engine.id && !c.terminal);
    if (!raw || !plays.length) continue;
    const resources = [];
    for (const spell of ctx.hand) {
      if (spell.tags?.CONTROLLER !== owner || spell.tags.ZONE !== 'HAND'
        || spellTriggerSource(spell, id => brain.card(id)) !== 'tavern') continue;
      const play = legal.find(a => a.kind === 'play' && a.entityId === spell.id);
      const profile = withObservedBuffAmounts(effectProfile(spell.cardId, brain.cards),spell);
      if (!play || !plainGrowthSpell(profile)) continue;
      // Live script values, when present, must agree with the exact profile.
      if (!profile.effect.parameterSlots && (spell.tags.TAG_SCRIPT_DATA_NUM_1 != null && spell.tags.TAG_SCRIPT_DATA_NUM_1 !== profile.effect.attack
        || spell.tags.TAG_SCRIPT_DATA_NUM_2 != null && spell.tags.TAG_SCRIPT_DATA_NUM_2 !== profile.effect.health)) continue;
      const selected = chooseTarget({ cardId: spell.cardId, sourceEntity:spell, targets: play.targets, ctx, brain });
      if (!selected.supported || selected.target != null && !ctx.board.some(e => e.id === selected.target)) continue;
      const target = selected.target ?? null;
      const forecast = node => forecastSpellWithBoardTriggers(node,
        profile.effect, target, id => brain.card(id), spell,
        { terrorGrowth: brain.experiment?.terrorGrowth !== false, azeriteShopGrowth: brain.experiment?.azeriteShopGrowth !== false, deityGrowth: brain.experiment?.deityGrowth !== false, cards: brain.cards });
      // This preview establishes model support only. Search applies capacity
      // and the real sale before scoring any board or binding its receipt.
      const preview = forecast({ ...ctx,board: [...ctx.board, {...engine,tags:{...engine.tags,ZONE:'PLAY'}}], shop: ctx.shop,
        hand: ctx.hand.filter(e => e.id !== engine.id), deity: ctx.deity });
      if (preview.status !== 'deterministic') continue;
      resources.push(spell.id);
      const action = { ...play, cardId: spell.cardId, target, spellSource: 'tavern',
        ...(selected.targetBuffExpected?{targetBuffExpected:structuredClone(selected.targetBuffExpected)}:{}),
        growthRouteIds: [routeId],
        reason: `先打出${brain.card(engine.cardId).name || engine.cardId}，再施放${brain.card(spell.cardId)?.name || spell.cardId}兑现已建模成长` };
      out.push({ action,
        handEntity: spell.id, cost: 0, utility: 0, durationMs, terminal: false,
        forecastGrowthCast: true, forecastGrowthSource: engine.id,
        validate: node => node.board.some(e => e.id === engine.id && e.cardId === engine.cardId
          && e.tags?.ZONE === 'PLAY') && (target == null || node.board.some(e => e.id === target)),
        // A sold engine must not remain in the expected effect, and a newly
        // played engine must be included. Bind against the pre-cast node.
        actionForState: node => {
          const result = forecast(node);
          if (result.status !== 'deterministic') return null;
          const expected = spellGrowthExpectation(result);
          const shopExpected = shopGrowthExpectation(result);
          return { ...action, ...(expected ? { spellGrowthExpected: expected } : {}),
            ...(result.primarySpellSource||result.spellSiphonSources?.length||result.hooktailSources?.length||result.azeriteSources?.length?{guideSpellExpected:require('./guide-spell-growth').spellExpectation(result,node,spell,target)}:{}),
            ...(shopExpected ? {shopGrowthExpected:shopExpected} : {}) };
        },
        apply: (draft,node) => applyObservedSpellGrowth(draft, profile, spell, target, brain,node),
      });
    }
    if (resources.length) for (const play of plays) {
      const followUp = { kind: 'play', entityIds: resources, sourceEntityId: engine.id, model: 'held-spell-engine-cast' };
      if (raw.error === 'REQ_MINION_CAP') play.saleFollowUp = followUp;
      else {
        // Keep an independent one-action play for a short clock. The closed
        // setup alternative must use the typed cast; the ordinary play ends
        // at observation so it cannot claim an unaudited subsequent trigger.
        out.push({ ...play, growthFollowUp: followUp });
        play.terminal = true;
        play.modelBoundary = 'growth-engine-play-requires-fresh-options';
      }
    }
  }
  return out;
}

module.exports = { heldGrowthCandidates, plainGrowthSpell, applyObservedSpellGrowth };
