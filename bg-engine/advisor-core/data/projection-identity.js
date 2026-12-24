'use strict';

const { records } = require('./card-catalog.json');

function isGeneratedProjection(entity) {
  const id = entity?.id ?? entity?.entityId;
  return typeof id === 'string' && id.length > 0 && typeof entity?.cardId === 'string' && entity.cardId.length > 0
    && entity.generated === true && entity.projectionOnly === true && !entity.tagSnapshot && !entity.tagSources;
}

function isCopiedProjection(e) {
  return e?.projectionOnly === true && e.projectionFromEntityId != null && !e.tagSnapshot && !e.tagSources;
}

function mergedFormSource(entity, owner) {
  const origin = entity?.currentMergedFormOrigin;
  const normal = records[origin?.normalCardId]?.identity, golden = records[origin?.goldenCardId]?.identity;
  if (!isGeneratedProjection(entity) || origin?.schema !== 'bound-current-merged-form/v1'
    || origin.entityId !== entity.id || origin.goldenCardId !== entity.cardId || origin.owner !== owner
    || entity.tags?.CARDTYPE !== 'MINION' || entity.tags.CONTROLLER !== owner || !['PLAY', 'HAND'].includes(entity.tags.ZONE)
    || normal?.goldenId !== entity.cardId || golden?.normalId !== origin.normalCardId
    || normal.dbfId !== origin.normalDbfId || golden.dbfId !== origin.goldenDbfId
    || !Array.isArray(origin.origins) || ![2, 3].includes(origin.origins.length)
    || new Set(origin.origins.map(e => e.id)).size !== origin.origins.length
    || origin.origins.some(e => e.id == null || e.cardId !== origin.normalCardId || !['PLAY', 'HAND'].includes(e.zone))) return null;
  return origin;
}

function projectedSource(e, a, owner, family) {
  const p = a?.copiedGiftBinding, i = a?.copiedGiftInference, merged = mergedFormSource(e, owner),
    mergedBound = !!merged && a?.projectionKind === 'copied-form' && merged.origins.some(origin =>
      origin.id === p?.entityId && origin.cardId === p?.cardId && origin.controller === p?.controller);
  const sourceBound = isCopiedProjection(e) && a?.projectionKind === 'copied-form' && p?.entityId === e.projectionFromEntityId
    || mergedBound
    || a?.projectionKind === 'copied-gift' && a.inferenceBasis === 'confirmed-input-rule-inference' && !!a.sourceReceipt
      && i?.targetId === e.id && i.targetCardId === e.cardId && i.owner === owner && i.originalTargetId === p?.entityId;
  return a?.projectionOnly && sourceBound && a.attachedEntityId === e.id && !!a.projectionAttachmentKey
    && (p?.cardId === e.cardId || mergedBound) && p.controller === owner && p.family === family && p.attachment.cardId === a.cardId ? p : null;
}

module.exports = { isGeneratedProjection, isCopiedProjection, mergedFormSource, projectedSource };
