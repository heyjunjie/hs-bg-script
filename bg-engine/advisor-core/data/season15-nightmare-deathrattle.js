'use strict';

const observedMarks = new Set(['BG26_055e', 'BG26_055_Ge']);
const nativeMarks = new Map([[136022, 'BG37_Giant_822e'], [136023, 'BG37_Giant_822_Ge']]);

function nativeMark(target, mark) {
  if (!observedMarks.has(mark.cardId)) return mark;
  const tags = mark.sourceTags, nativeId = nativeMarks.get(tags?.CREATOR_DBID);
  if (!nativeId || tags.ATTACHED !== target.entityId || mark.attachedEntityId !== target.entityId
    || !Number.isSafeInteger(tags.CREATOR) || tags.CREATOR <= 0 || tags.CREATOR !== mark.originEntityId) return mark;
  return { ...mark, cardId: nativeId };
}

const isNativeGrant = mark => mark.cardId === 'BG37_Giant_822e' || mark.cardId === 'BG37_Giant_822_Ge';
module.exports = { nativeMark, isNativeGrant };
