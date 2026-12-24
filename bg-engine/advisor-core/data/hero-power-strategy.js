'use strict';

// The installed card snapshot and live tags own the rules. This catalog
// accounts for every hero in the cached pool, including passive and scheduled
// effects, without treating a text description as permission to click a power.
const catalog = require('./hero-power-catalog.json');
const gaps = require('./hero-power-gaps.json');
const { effectProfile } = require('./effects');
const byHero = new Map(catalog.entries.map(entry => [entry.heroId, entry]));
const byPower = new Map(catalog.entries.map(entry => [entry.powerId, entry]));
const gapByPower = new Map(gaps.entries.map(entry => [entry.powerId, entry]));
const { baseHeroId, heroPowerOf } = require('./hero-parent');
const baseHero = id => baseHeroId(id);

// DIRECTOR-D06: stage/upgraded powers (e.g. BG22_HERO_007p2 "纳迦远征",
// TB_BaconShop_HP_065t2 "幽灵视觉") are real entities in the frozen card source
// but have no hero-power-catalog entry. Their PRINTED text is a real source and
// may be shown; their MODE is still a separate fact and is not inferred from the
// text. Read the frozen source lazily so the hot path stays cheap.
let _frozenCards = null;
function frozenPowerCard(id) {
  if (!id) return null;
  if (_frozenCards === null) {
    try {
      _frozenCards = new Map(require('./sources/cards-255130-zhCN.json').map(c => [c.id, c]));
    } catch (_) { _frozenCards = new Map(); }
  }
  return _frozenCards.get(id) || null;
}

function heroPowerStrategy(heroId, powerId, cards = null) {
  // A hero's power may switch card IDs as it upgrades or changes phase.
  // Keep the hero's strategic axes, but never borrow execution permission or
  // stale printed text from its base power for an unknown live variant.
  const base = baseHero(heroId);
  // An explicit live powerId always wins. Otherwise the current card's own
  // bound hero power (skin relation, then its exact parent) is authoritative;
  // never borrow a base hero's power for a stage/variant appearance.
  const boundPower = powerId ? null : (heroPowerOf(heroId) || heroPowerOf(base));
  const record = byPower.get(powerId) || (boundPower ? byPower.get(boundPower) : null)
    || byHero.get(base) || byPower.get(boundPower);
  const exact = record?.powerId === powerId || !powerId;
  // Existing behaviour: an upgraded variant keeps the hero's mode/axes for
  // comparison. `modeSource` now says whether the mode belongs to THIS power or
  // was inherited, and an unregistered stage power is flagged in `blockedBy`, so
  // an inherited mode is never presented as verified for the stage entity.
  const actualId = powerId || boundPower || record?.powerId || null;
  const modeRecord = record;
  const modeSource = !record ? null
    : record.powerId === actualId ? 'own'
      : 'inherited-base';
  const card = actualId && cards?.getCard?.(actualId, false);
  const frozen = typeof card?.text === 'string' ? null : frozenPowerCard(actualId);
  const text = typeof card?.text === 'string' ? card.text
    : frozen?.text || (exact ? record?.text || '' : '');
  const textSource = typeof card?.text === 'string' ? 'live-card'
    : frozen?.text ? 'cards-255130' : exact && record?.text ? 'hero-power-catalog' : null;
  const profile = actualId && effectProfile(actualId, cards);
  const modeled = !!profile && profile.executionReady !== false;
  return {
    heroId: baseHero(heroId) || record?.heroId || null,
    powerId: actualId,
    knowledgeRef:require('./hero-trinket-knowledge').reference(actualId),
    variant: !exact,
    mode: modeled&&profile.mode?profile.mode:modeRecord?.mode || 'unknown',
    modeSource:modeled&&profile.mode?'own':modeSource,
    axes: record?.axes || [],
    text: String(text).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 320),
    textSource,
    execution: modeled ? 'modeled' : !exact ? 'unmodeled' : modeRecord?.mode === 'triggered' ? 'automatic-observed'
      : modeRecord?.mode === 'choice' ? 'choice-observed' : 'unmodeled',
    // No textual or online estimate bypasses the target and action verifier.
    executable: modeled && ((profile.mode||modeRecord?.mode) === 'activated'
      || (actualId === 'BG20_HERO_283p' && modeRecord?.mode === 'choice')),
    // A missing catalog entry is NOT a missing card: name the actual gap, so a
    // known printed text is never reported as "no source" and an unregistered
    // mode is never silently treated as modeled.
    blockedBy: modeled ? null : gapByPower.get(actualId)?.blocker
      || (modeSource === 'inherited-base' ? 'stage-power-mode-unregistered'
        : modeRecord ? null : 'stage-power-mode-unregistered'),
    scope: gapByPower.get(actualId)?.scope || 'solo',
  };
}

function catalogCoverage(heroPowers, cards = null) {
  const entries = Object.entries(heroPowers || {}).map(([heroId, value]) =>
    heroPowerStrategy(heroId, value?.powerId, cards));
  return { total: entries.length,
    unknown: entries.filter(entry => entry.mode === 'unknown'),
    unmodeledActive: entries.filter(entry => entry.mode === 'activated' && !entry.executable),
    entries };
}

module.exports = { heroPowerStrategy, catalogCoverage, baseHero };
