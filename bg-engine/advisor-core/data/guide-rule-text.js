'use strict';
// Generated only by an explicit pinned-source maintenance operation. Runtime
// compares full strings; the historical tutorial's normalized text is not an
// executable definition, rendering contract, or accepted spelling variant.
const bindings=require('./guide-rule-texts.json');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function binding(cardId){const r=bindings.rules[cardId];return r?.compatibility==='retained-guide-binding'?r:null;}
function variants(cardId,parameters={}){
 const r=binding(cardId);if(!r)return [];
 const texts=[r.templateText];
 if(r.renderSlots.length&&r.renderSlots.every(n=>integer(parameters['TAG_SCRIPT_DATA_NUM_'+n]))){
  const rendered=r.templateText.replace(/\{(\d+)\}/g,(_,n)=>String(parameters['TAG_SCRIPT_DATA_NUM_'+(+n+1)]));
  if(rendered!==r.templateText)texts.push(rendered);
 }
 return texts;
}
function definitionMatches(cardId,card){
 const r=binding(cardId);return !!r&&card?.id===cardId&&card.dbfId===r.dbfId&&card.type===r.type&&card.set===r.set
  &&card.text===r.templateText&&(card.tags?.CARDTEXT==null||card.tags.CARDTEXT===r.templateText);
}
function currentMatches(cardId,text,parameters){return text==null||variants(cardId,parameters).includes(text);}
function exactVariants(template,parameters={}){
 const slots=[...template.matchAll(/\{(\d+)\}/g)].map(m=>+m[1]+1),texts=[template];
 if(slots.length&&slots.every(n=>integer(parameters['TAG_SCRIPT_DATA_NUM_'+n])))
  texts.push(template.replace(/\{(\d+)\}/g,(_,n)=>String(parameters['TAG_SCRIPT_DATA_NUM_'+(+n+1)])));
 return texts;
}
module.exports={binding,variants,definitionMatches,currentMatches,exactVariants};
