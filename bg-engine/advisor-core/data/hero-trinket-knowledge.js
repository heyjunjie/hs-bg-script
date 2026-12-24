'use strict';
let knowledge;
function lookup(cardId,{facts=null,catalog=null}={}){
 knowledge??=require('./hero-trinket-knowledge.json');catalog??=require('./card-catalog.json');
 const row=knowledge.rows[cardId]??knowledge.relatedCards[cardId];facts??=catalog.records[cardId];
 if(!row||catalog.rulesetId!==knowledge.rulesetId||catalog.sha256!==knowledge.catalogHash
  ||facts?.identity.cardId!==cardId||facts.identity.dbfId!==row.dbfId
  ||(facts.printed.templateText??facts.printed.text)!==row.text)return null;
 return require('../shared/canonical').deepFreeze(row);
}
function reference(cardId,options){return lookup(cardId,options)?'bg-hero-trinket-knowledge/v1#'+cardId:null;}
let guides;
function guideNotes(cardId){
 const row=lookup(cardId);if(!row)return [];
 guides??=require('./external-references/hero-guide-reference.json');
 const heroes=new Set([cardId,...(row.baseHeroes||[])]);
 return guides.heroes.filter(h=>heroes.has(h.cardId)).flatMap(h=>h.tips.map(t=>({...t,sourceUrl:guides.url,
  scope:'dated author strategy reference; not a fixed-rules fact or execution permission'})));
}
module.exports={lookup,reference,guideNotes};
