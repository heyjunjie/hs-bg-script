'use strict';
const fs=require('node:fs'),path=require('node:path');
const {deepFreeze,fingerprint}=require('../shared/canonical');
const equalKey=(field,value)=>JSON.stringify(/Text$|\.text$/.test(field)&&typeof value==='string'?value.replace(/\[x\]|\s/g,''):Array.isArray(value)?[...value].sort():value);
function put(root,key,value){const parts=key.split('.');let p=root;for(const k of parts.slice(0,-1))p=p[k]??={};p[parts.at(-1)]=value;}
function emptyRecord(cardId,rulesetId){return {identity:{cardId,dbfId:null,canonicalId:cardId,normalId:null,goldenId:null,form:'unknown',relatedIds:[]},printed:{name:null,type:null,set:null,races:null,tier:null,attack:null,health:null,armor:null,cost:null,text:null,templateText:null,mechanics:null,referencedTags:null,keywords:null,scriptSlots:Array(6).fill(null),rawTags:null},availability:{rulesetId,mode:'battlegrounds',status:'unknown',channels:{}},provenance:{},conflicts:[],missingFields:[],historicalSources:[],status:'unknown'};}
function buildCatalog({rulesetId,mode='battlegrounds',sources=[]}={}){
 if(!rulesetId||mode!=='battlegrounds')throw Error('explicit-battlegrounds-ruleset-required');
 const grouped=new Map(),meta={},records=Object.create(null);
 for(const source of sources){
  if(!source.id||meta[source.id]||!source.path||!/^[a-f0-9]{64}$/.test(source.sha256)||!source.capturedAt||!Array.isArray(source.cards))throw Error('invalid-card-source');
  const {cards,...info}=source;meta[source.id]=info;
  const seen=new Set();for(const card of cards){if(!card?.cardId||seen.has(card.cardId))throw Error('duplicate-or-invalid-card-identity:'+card?.cardId);seen.add(card.cardId);const rows=grouped.get(card.cardId)||[];rows.push({source,card});grouped.set(card.cardId,rows);}
 }
 for(const [cardId,rows] of grouped){const rec=emptyRecord(cardId,rulesetId),fields=new Map();
  for(const {source,card} of rows){if(source.rulesetId!==rulesetId){rec.historicalSources.push(source.id);continue;}
   for(const [field,value] of Object.entries({'identity.cardId':cardId,...card.fields})){if(value==null)continue;const variants=fields.get(field)||new Map(),key=equalKey(field,value),v=variants.get(key)||{value,references:[]};v.references.push({sourceId:source.id,selector:card.selectors?.[field]||cardId+':'+field,valueHash:fingerprint(value)});variants.set(key,v);fields.set(field,variants);}
  }
  for(const [field,variants] of fields){const values=[...variants.values()];rec.provenance[field]=values.flatMap(v=>v.references);if(values.length>1){rec.conflicts.push({field,values});continue;}put(rec,field,values[0].value);}
  records[cardId]=rec;
 }
 const byDbf=new Map();for(const r of Object.values(records)){if(r.identity.dbfId!=null){const list=byDbf.get(r.identity.dbfId)||[];list.push(r);byDbf.set(r.identity.dbfId,list);}}
 for(const [cardId,rec] of Object.entries(records)){
  const active=(grouped.get(cardId)||[]).filter(x=>x.source.rulesetId===rulesetId);
  const relations=(field)=>{const values=[...new Set(active.map(x=>x.card.relations?.[field]).filter(Number.isSafeInteger))];if(values.length>1){rec.conflicts.push({field:'identity.'+field,values});return null;}return values[0]??null;};
  const normal=relations('normalDbfId'),golden=relations('goldenDbfId');
  // A declared but currently unavailable target is still useful evidence.
  // Keep the numeric pointer independently from its unresolved card ID.
  rec.identity.normalDbfId=normal;rec.identity.goldenDbfId=golden;
  for(const field of ['normalDbfId','goldenDbfId']){
   const refs=active.filter(({card})=>Number.isSafeInteger(card.relations?.[field])).map(({source,card})=>({
    sourceId:source.id,selector:cardId+':relations.'+field,valueHash:fingerprint(card.relations[field])}));
   if(refs.length)rec.provenance['identity.'+field]=refs;
  }
  if(normal!=null){const linked=byDbf.get(normal);if(linked?.length===1){rec.identity.normalId=linked[0].identity.cardId;rec.identity.canonicalId=rec.identity.normalId;}else rec.missingFields.push('identity.normalId');rec.identity.form='golden';}
  else if(golden!=null){const linked=byDbf.get(golden);rec.identity.form='normal';if(linked?.length===1)rec.identity.goldenId=linked[0].identity.cardId;else rec.missingFields.push('identity.goldenId');}
  else if(rec.printed.type==='MINION'&&/_G$|^TB_BaconUps_/.test(cardId)){rec.identity.form='golden-unlinked';rec.missingFields.push('identity.normalId');}
  const relationRefs=active.flatMap(({source,card})=>Object.entries(card.relations||{}).filter(([,v])=>v!=null).map(([key,value])=>({sourceId:source.id,selector:cardId+':relations.'+key,valueHash:fingerprint(value)})));
  if(relationRefs.length)for(const field of ['identity.form','identity.canonicalId','identity.normalId','identity.goldenId'])if(field.split('.').reduce((v,k)=>v?.[k],rec)!=null)rec.provenance[field]=relationRefs;
  rec.identity.relations=active.flatMap(({source,card})=>Object.entries(card.relations?.relatedDbfIds||{}).map(([kind,dbfId])=>{
    const target=byDbf.get(dbfId);return {kind,dbfId,cardId:target?.length===1?target[0].identity.cardId:null,sourceId:source.id,status:target?.length===1?'linked':'unresolved'};
  }));
  rec.identity.relatedIds=[...new Set(rec.identity.relations.map(r=>r.cardId).filter(Boolean))];
  for(const r of rec.identity.relations){const refs=rec.provenance['identity.relatedIds']??=[];refs.push({sourceId:r.sourceId,selector:cardId+':relations.relatedDbfIds.'+r.kind,valueHash:fingerprint(r.dbfId)});}
  const needed=['identity.dbfId','printed.type','printed.name','printed.text'];if(rec.printed.type==='MINION')needed.push('printed.attack','printed.health','printed.tier','printed.races');
  for(const field of needed){const value=field.split('.').reduce((o,k)=>o?.[k],rec),state=rec.printed.fieldStates?.tier;
   const knownAbsentTier=field==='printed.tier'&&state?.status==='absent'&&state.basis==='complete-client-definition'
    &&state.tag==='TECH_LEVEL'&&state.scope==='static-definition-only'&&rec.provenance['printed.fieldStates.tier']?.length
    &&rec.printed.rawTags&&!Object.hasOwn(rec.printed.rawTags,'TECH_LEVEL')&&rec.availability.channels.minion!==true;
   if(value==null&&!knownAbsentTier)rec.missingFields.push(field);
  }
  for(const m of String(rec.printed.templateText||'').matchAll(/\{(\d+)\}/g))if(rec.printed.scriptSlots[Number(m[1])]==null)rec.missingFields.push('printed.scriptSlots.'+m[1]);
  rec.missingFields=[...new Set(rec.missingFields)];rec.status=rec.conflicts.length?'conflict':Object.keys(rec.provenance).length?rec.missingFields.length?'partial':'resolved':'unknown';
 }
 const content={schema:'bg-card-catalog/v1',rulesetId,mode,sources:meta,records};return {...content,createdAt:new Date().toISOString(),sha256:fingerprint(content)};
}
let defaultCatalog;
function resolveCardFacts(cardId,{catalog=null,rulesetId=null,mode='battlegrounds'}={}){
 if(!catalog){defaultCatalog??=deepFreeze(require('./card-catalog.json'));catalog=defaultCatalog;}
 rulesetId??=catalog.rulesetId;
 if(mode!=='battlegrounds'||catalog.rulesetId!==rulesetId||!Object.hasOwn(catalog.records,cardId))return deepFreeze({...emptyRecord(cardId,rulesetId),reason:'identity-ruleset-or-mode-unresolved'});
 return deepFreeze(catalog.records[cardId]);
}
function bindCardFacts(service,catalog,{cardsSha256=null}={}){
 if(cardsSha256&&!Object.values(catalog.sources).some(s=>s.sha256===cardsSha256))throw Error('card-catalog-source-mismatch');
 if(service.cardCatalogIdentity){if(service.cardCatalogIdentity.sha256!==catalog.sha256)throw Error('card-catalog-already-bound');return service;}
 Object.defineProperty(service,'resolveCardFacts',{value:(id,options={})=>resolveCardFacts(id,{catalog,...options}),enumerable:false});
 Object.defineProperty(service,'resolveFunctionKnowledge',{value:(id)=>require('./hero-trinket-knowledge').lookup(id,{catalog}),enumerable:false});
 Object.defineProperty(service,'cardCatalogIdentity',{value:deepFreeze({rulesetId:catalog.rulesetId,sha256:catalog.sha256}),enumerable:true});return service;
}
function toSdkCard(raw,catalog){
 const facts=catalog.records[raw.id],printed=facts?.printed;
 const c={...raw,type:typeof raw.type==='string'?raw.type[0].toUpperCase()+raw.type.slice(1).toLowerCase():raw.type,
  set:raw.set==='BATTLEGROUNDS'?'Battlegrounds':raw.set,
  races:raw.races?.map(r=>r==='MECHANICAL'?'MECH':r==='QUILLBOAR'?'QUILBOAR':r)};
 if(printed){for(const key of ['attack','health','cost','text'])if(facts.provenance[key==='text'?'printed.text':'printed.'+key])c[key]=printed[key];
  c.text=printed.templateText??printed.text??c.text;c.techLevel=printed.tier;c.tags={...(printed.rawTags||{})};c.scriptNums=[...printed.scriptSlots||[]];
  if(printed.rawTags?.SPELL_SCHOOL!=null&&facts.provenance['printed.rawTags']?.length){
   const school=printed.rawTags.SPELL_SCHOOL===11?'LESSER_TRINKET':printed.rawTags.SPELL_SCHOOL===12?'GREATER_TRINKET':require('@firestone-hs/reference-data').SpellSchool?.[printed.rawTags.SPELL_SCHOOL];
   if(school)c.spellSchool=school;
  }
  // Static SDK form comes from the bound definition, never an ID suffix or
  // a guessed live tag. Preserve unknown when the source has no PREMIUM.
  if(printed.rawTags?.PREMIUM===1)c.premium=true;
  else if(printed.rawTags?.PREMIUM===0)c.premium=false;
  if(facts.provenance['printed.races']&&Array.isArray(printed.races))
    c.races=printed.races.map(r=>r==='MECHANICAL'?'MECH':r==='QUILLBOAR'?'QUILBOAR':r);
  if(facts.provenance['printed.mechanics']&&Array.isArray(printed.mechanics))c.mechanics=[...printed.mechanics];
  // The client stores this identity as an integer tag. The selected engine's
  // effective-tribe helper reads the corresponding mechanic marker instead.
  if(printed.rawTags?.BACON_BUDDY===1&&facts.provenance['printed.rawTags']?.length)
    c.mechanics=[...new Set([...(c.mechanics||[]),'BACON_BUDDY'])];
  if(printed.rawTags?.BACON_OLD_GOD===1&&facts.provenance['printed.rawTags']?.length)
    c.mechanics=[...new Set([...(c.mechanics||[]),'BACON_OLD_GOD'])];
 }
 c.isBaconPool=printed&&['MINION','BATTLEGROUND_SPELL'].includes(printed.type)
  ?facts.availability.channels[printed.type==='MINION'?'minion':'spell']===true
  :raw.isBattlegroundsPoolMinion===true||raw.isBattlegroundsPoolSpell===true;
 c.otherTags=[...raw.otherTags||[]];
 // 目标箭头文本里出现"随从"就说明箭头能指向随从。
 // 但客户端给的 targetingArrowText 有时不含"随从"二字——例如 BG28_825 的箭头文本是
 // 「获得+{0}/+{1}和嘲讽。」，正文才是「使一个随从获得…」。这种情况下按箭头判定会漏标
 // TARGETS_MINION，进而让绑定检查判 executionReady=false，助手直接不打这张牌
 // （实测 4 张：BG28_825 / EBG_Spell_014 / BG32_337 / BG30_804）。
 // 只在正文明确写"对**一个**随从/选择一个随从"时才补——
 // 「使你的随从获得…」是全场增益，不是目标，绝不能算进来。
 const arrowText=String(raw.targetingArrowText||'');
 const printedText=String(raw.text||'');
 const singleMinionTarget=/(?:使|对)(?:一个|1个)(?:友方)?随从|选择(?:一个|1个)[^。，]{0,10}随从|移除(?:一个|1个)[^。，]{0,10}随从/;
 if((/随从/.test(arrowText)||(!/随从/.test(arrowText)&&singleMinionTarget.test(printedText.replace(/<[^>]*>/g,''))))
   &&!c.otherTags.includes('TARGETS_MINION'))c.otherTags.push('TARGETS_MINION');
 // 绑定检查里还有一处要求 TARGETS_FRIENDLY_MINION（如 BG24_Reward_719t），
 // 而这里以前只推导 TARGETS_MINION，导致那张卡永远绑不上、整局不执行。
 // 只在正文明确写「对/使一个友方随从」时才补——「使你的随从」是全场增益，不算目标。
 if(/(?:使|对)(?:一个|1个)友方随从/.test(printedText.replace(/<[^>]*>/g,''))
   &&!c.otherTags.includes('TARGETS_FRIENDLY_MINION'))c.otherTags.push('TARGETS_FRIENDLY_MINION');
 if(raw.id==='BG28_810'&&String(raw.text||'').replace(/<[^>]*>|\s/g,'')==='获得1枚铸币。')c.isCoin=true;
 return c;
}
module.exports={buildCatalog,resolveCardFacts,bindCardFacts,toSdkCard};
