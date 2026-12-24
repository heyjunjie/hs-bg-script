'use strict';
const _reqClientCardTextContracts = () => require('./client-card-text-contracts.json');

// Structural reader for frozen card text that contains '@'.
//
// Unbound templates remain structural only. resolveEntity below accepts only
// the listed definitions bound to static client DBF and IL evidence; it does
// not assign that selector to arbitrary templates. In particular the
// exported rendering that concatenates the variants with a slot value between
// them is an exporter artifact and is NOT proof that a single variant applies.
//
// What the module does provide, and what callers may rely on:
//   · `branches` — the literal variants split on '@' (no semantics attached);
//   · `contains(live)` — whether an OBSERVED live text equals one variant. This
//     is only used to accept a text the client has already resolved to a single
//     branch; it never selects a branch by itself.
//
// slotValue/resolveRendering require real slot tags. resolveEntity additionally
// uses the existing audited complete-current-entity reader, never printed 0.

const clean = t => String(t == null ? '' : t).replace(/<[^>]*>/g, '').replace(/\s+/g, '');

function split(templateText) {
  const raw = String(templateText == null ? '' : templateText);
  if (!raw.includes('@')) return { hasSeparator: false, branches: [clean(raw)] };
  const branches = raw.split('@').map(clean).filter(Boolean);
  return { hasSeparator: true, branches };
}

// True only when an observed live text is exactly one of the printed variants.
// `observed` must come from a live entity/card text, not from an export.
function contains(templateText, observed) {
  const live = clean(observed);
  if (!live) return false;
  const { branches } = split(templateText);
  return branches.length > 0 && branches.includes(live);
}

function slotValue(tags, slot) {
  if (!Number.isSafeInteger(slot) || slot < 0) return null;
  const raw = tags && tags[`TAG_SCRIPT_DATA_NUM_${slot + 1}`];
  return Number.isSafeInteger(raw) ? raw : null;
}

// True when an observed live text equals ONE printed variant rendered with the
// observed slot values. This only validates a rendering the client already
// produced; it never chooses a variant and never fills a missing slot.
function resolveRendering(templateText, observed, tags) {
  const live = clean(observed);
  if (!live || String(observed).includes('@')) return null;
  for (const branch of split(templateText).branches) {
    const slots = [...new Set([...branch.matchAll(/\{([0-9])\}/g)].map(m => Number(m[1])))].sort((a, b) => a - b);
    if (!slots.length) { if (branch === live) return { branch, hasHealthAxis: false }; continue; }
    if (slots.some(i => slotValue(tags, i) == null)) continue;
    const rendered = branch.replace(/\{([0-9])\}/g, (_, i) => String(slotValue(tags, Number(i))));
    // A branch that prints two stats ("+{0}/+{1}") changes a health axis too.
    if (rendered === live) return { branch, hasHealthAxis: /\/\+\{[0-9]\}/.test(branch) };
  }
  return null;
}
function matchesResolved(templateText, observed, tags) {
  return resolveRendering(templateText, observed, tags) != null;
}

// Listed frozen BG definitions are bound to the actual client DBF and
// instance IL. Types28/40 use GetAltTextIndex(Entity), not the EntityDef overload
// which can consult game-state tags. No other '@' template inherits this rule.
function resolveEntity(card, entity, owner) {
  const record=_reqClientCardTextContracts().records.find(r=>r.cardId===entity?.cardId);
  const t=entity?.tags||{},current=require('./current-visible-state');
  if(!record||![28,40].includes(record.builderType)||card?.id!==record.cardId||card.dbfId!==record.dbfId
    ||card.text!==record.template||t.CONTROLLER!==owner||!current.visible(entity,
      {types:['MINION','SPELL','BATTLEGROUND_SPELL'],zones:['PLAY','HAND','GRAVEYARD','SETASIDE','REMOVEDFROMGAME']})
    ||Object.hasOwn(t,'OVERRIDECARDTEXTBUILDER')
      &&(t.OVERRIDECARDTEXTBUILDER!==record.builderType||!current.currentTag(entity,'OVERRIDECARDTEXTBUILDER')))return null;
  const key='USE_ALTERNATE_CARD_TEXT',explicit=Object.hasOwn(t,key);
  if(explicit&&(!Number.isSafeInteger(t[key])||!current.currentTag(entity,key)))return null;
  const raw=explicit?t[key]:0,branches=String(record.template).split('@');
  const index=Math.max(0,Math.min(raw,branches.length-1)),branch=clean(branches[index]);
  const slots=[...new Set([...branch.matchAll(/\{([0-9])\}/g)].map(m=>Number(m[1])))];
  const values=slots.map(i=>require('./current-script-slots').read(entity,i+1));
  if(values.some(r=>r.value==null))return null;
  const rendered=branch.replace(/\{([0-9])\}/g,(_,i)=>String(values[slots.indexOf(Number(i))].value));
  if(t.CARDTEXT!=null&&t.CARDTEXT!==record.template&&clean(t.CARDTEXT)!==rendered)return null;
  return {branch,rendered,hasHealthAxis:/\/\+\{[0-9]\}/.test(branch),index,
    selectorBasis:explicit?'observed-tag':'complete-current-zero-default',builderType:record.builderType};
}
function capture(entity){
 if(!_reqClientCardTextContracts().records.some(r=>r.cardId===entity?.cardId))return null;
 const keys=['CONTROLLER','ZONE','CARDTYPE','CARDTEXT','USE_ALTERNATE_CARD_TEXT','OVERRIDECARDTEXTBUILDER',
  ...Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1))];
 return {id:entity.id??entity.entityId,cardId:entity.cardId,
  tags:Object.fromEntries(keys.filter(k=>Object.hasOwn(entity.tags||{},k)).map(k=>[k,entity.tags[k]])),
  tagSnapshot:structuredClone(entity.tagSnapshot),tagSources:Object.fromEntries(keys.filter(k=>entity.tagSources?.[k])
   .map(k=>[k,structuredClone(entity.tagSources[k])]))};
}
function captured(row,owner){
 const e=row?.clientTextBranchObservation,r=_reqClientCardTextContracts().records.find(r=>r.cardId===row?.cardId);
 if(!e||!r||e.id!==row.id||e.cardId!==row.cardId||e.tags.CONTROLLER!==row.controller||e.tags.ZONE!==row.zone||e.tags.CARDTYPE!==row.cardType)return null;
 return resolveEntity({id:r.cardId,dbfId:r.dbfId,text:r.template},e,owner);
}

module.exports = { split, contains, matchesResolved, resolveRendering, resolveEntity, capture, captured, slotValue, clean };
