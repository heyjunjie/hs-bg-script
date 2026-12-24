'use strict';
// Exact static-type models must not silently ignore effective-type modifiers
// implemented by the selected engine (utils.getEffectiveTribesForEntity).
const records = require('./card-catalog.json').records;
const current = require('./current-visible-state');
const portraits = {
  BG21_013: 'BG30_MagicItem_825', BG21_013_G: 'BG30_MagicItem_825',
  BGS_009: 'BG30_MagicItem_971', TB_BaconUps_082: 'BG30_MagicItem_971',
  BG_LOE_077: 'BG30_MagicItem_418', TB_BaconUps_045: 'BG30_MagicItem_418',
  BG26_ICC_901: 'BG32_MagicItem_179', BG26_ICC_901_G: 'BG32_MagicItem_179',
};
const integer = n => Number.isSafeInteger(n) && n >= 0;
const entityIdOf = e => e.id ?? e.entityId;

function proof(e, keys) {
  if (!e?.tagSnapshot || !integer(entityIdOf(e)) || entityIdOf(e) <= 0 || e.tagSnapshot.cardId !== e.cardId
    || e.tagSnapshot.channel !== 'PowerTaskList' || !integer(e.tagSnapshot.line) || e.tagSnapshot.line <= 0 || Object.hasOwn(e.tagSnapshot, 'hiddenAt')) return null;
  if (keys.some(k => !current.currentTag(e, k) || !e.tagSources?.[k] && current.memoryScriptSlot(e, k) === null)) return null;
  return {
    entityId: entityIdOf(e),
    cardId: e.cardId,
    tags: Object.fromEntries(keys.map(k => [k, e.tags[k]])),
    snapshot: structuredClone(e.tagSnapshot),
    sources: Object.fromEntries(keys.map(k => [k, current.memoryScriptSlot(e, k) !== null
      ? {
          basis: 'bound-memory-script-slot', value: e.tags[k], epochId: e.memoryScriptSlots.binding.epochId,
          proofId: e.memoryScriptSlots.binding.proofId, gameId: e.memoryScriptSlots.binding.gameId,
        }
      : structuredClone(e.tagSources[k])])),
  };
}

function fromState(state) {
  const e = state.entities.get(state.parser?.gameEntityId), value = e?.tags?.BACON_GLOBAL_ANOMALY_DBID;
  const source = integer(value) && e.tags.CARDTYPE === 'GAME' ? proof(e, ['CARDTYPE', 'ZONE', 'BACON_GLOBAL_ANOMALY_DBID']) : null;
  // A closed GameEntity initial packet omits zero tags. Older captures without
  // that packet's completeness remain unknown; never repair a removed/stale tag.
  const s = e?.tagSnapshot;
  if (!Object.hasOwn(e?.tags || {}, 'BACON_GLOBAL_ANOMALY_DBID') && !e?.tagSources?.BACON_GLOBAL_ANOMALY_DBID
    && s?.kind === 'game' && s.complete === true && e.tags.CARDTYPE === 'GAME' && e.tags.ZONE === 'PLAY') {
    const packet = proof(e, ['CARDTYPE', 'ZONE']);
    if (packet) return { anomalyDbfId: 0, source: packet, basis: 'complete-game-zero-default' };
  }
  return { anomalyDbfId: source ? value : null, source };
}

function permits(entity, ctx = {}) {
  if (entity?.enchantments?.some(e => e.cardId === 'BG36_MidGameEffect_000t22e')) return false;
  if (portraits[entity?.cardId] && (ctx.trinkets || []).some(e => e.cardId === portraits[entity.cardId])) return false;
  const record = (require('./season-card-data').seasonCardData(ctx.game?.clientBuild??ctx.clientBuild)?.catalog.records??records)[entity?.cardId], facts = record?.printed, anomaly = ctx.typeModifiers?.anomalyDbfId ?? ctx.game?.anomalyDbfId;
  const typeless = !facts?.races?.length, buddy = record?.availability.channels.buddy === true || facts?.rawTags?.BACON_BUDDY === 1 || facts?.mechanics?.includes('BACON_BUDDY');
  if (typeless || buddy) {
    if (!Number.isSafeInteger(anomaly) || anomaly < 0) return false;
    if (typeless && anomaly === records.BG31_Anomaly_112?.identity.dbfId || buddy && anomaly === records.BG33_Anomaly_005?.identity.dbfId) return false;
  }
  return true;
}

module.exports = { permits, fromState, proof, portraits };
