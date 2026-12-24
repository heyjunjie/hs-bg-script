'use strict';
const rules=require('./cast-growth-mechanisms.json').rules,literal=require('./guide-rule-text');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function definitionMatches(id,c){
 const r=rules[id];return !!r&&c?.id===id&&c.dbfId===r.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===r.sourceText&&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===r.sourceText)
  &&[...r.defaults,null,null,null,null].every((n,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===n
   &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===n));
}
function hooktailBranches(id){
 // This explicit two-branch contract belongs only to these already modeled
 // Hooktails. It grants no generic meaning to @ on any other card.
 if(id==='BG27_005')return ['每当你施放一个酒馆法术，使你的随从获得+{0}攻击力。','每当你施放一个酒馆法术，使你的随从获得+{0}/+{1}。'];
 if(id==='BG27_005_G')return ['每当你施放一个酒馆法术，使你的随从\n获得+{0}攻击力，触发两次。','每当你施放一个酒馆法术，使你的随从\n获得+{0}/+{1}，触发两次。'];
 return null;
}
function variants(id,parameters){
 const r=rules[id];if(!r)return [];
 const allowed=literal.exactVariants(r.sourceText,parameters),branches=hooktailBranches(id),a=parameters?.TAG_SCRIPT_DATA_NUM_1,h=parameters?.TAG_SCRIPT_DATA_NUM_2;
 if(branches&&branches.join('@')===r.sourceText&&[a,h].every(integer))allowed.push(branches[h===0?0:1].replaceAll('{0}',String(a)).replaceAll('{1}',String(h)));
 return allowed;
}
function currentMatches(id,text,parameters){return text==null||variants(id,parameters).includes(text);}
const scopePatterns=new Map();
function matchesTriggerText(unit,templates){
 const patternFor=template=>{
  if(!scopePatterns.has(template))scopePatterns.set(template,new RegExp('^'+template.split(/\{\d+\}/)
   .map(part=>part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\d+')+'$'));
  return scopePatterns.get(template);
 };
 return [unit.tags?.CARDTEXT,unit.cardText].every(text=>text==null
  ||templates.some(template=>text===template||patternFor(template).test(text)));
}
function isCurrentTavernOnly(unit,card){
 const id=unit.cardId;
 return definitionMatches(id,card)
  &&matchesTriggerText(unit,[rules[id].sourceText,...(hooktailBranches(id)??[])]);
}
module.exports={rules,definitionMatches,currentMatches,hooktailBranches,isCurrentTavernOnly,matchesTriggerText};
