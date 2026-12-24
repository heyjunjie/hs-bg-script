'use strict';
const {deepFreeze,fingerprint}=require('../shared/canonical');

// Acceptance responsibility only. Catalog/IR facts and capability layers remain intact.
// G73 Task2 audited these exact definitions; no prefix or set grants an exclusion.
const reason='LETTUCE skill rank techLevel admitted by broad JSON root; no Bacon definition, explicit DBF inbound or selected-SDK/local ID/enum reference';
const policy=deepFreeze({schema:'foundation-task-scope/v1',
 catalogHash:'1cf9bd581f45c4825d140fd6b2674af20f7600dc39984455fef7c572c1a7aab5',
 previousCatalogHash:'14f02551c4da6b8cb7af46f8bc18cf02ca579a204e31d89e7388d58f9039cde5',
 maintenanceSource:'manual-37.0.2-256589; same three archive definitions, ruleset identity only',
 evidence:'G73-task2-summary.json: exact source/root/reference audit; R28 Battlegrounds scope lock',
 archivalDefinitions:[
  {cardId:'LT23_823P1_01',dbfId:89506,type:'LETTUCE_ABILITY',set:'LETTUCE',definitionHash:'0674f6ac93bc4c2438eb3234f81dec5a1e671cf32ebd22fc6958f16588c875a4'},
  {cardId:'LT23_823P1_02',dbfId:89550,type:'LETTUCE_ABILITY',set:'LETTUCE',definitionHash:'04bff3bfb1859a9f14a778c22493b35ec8608f461897af5ea2a4094fd47f5a05'},
  {cardId:'LT23_823P1_03',dbfId:89809,type:'LETTUCE_ABILITY',set:'LETTUCE',definitionHash:'e23cb3527e9f5a1430163eac5ad430bb81ebea86bca66e32f7a78af54c6ef423'}
 ],requiredForAcceptance:false,acceptanceScope:'archive-other-mode',acceptanceReason:reason});
const defaultAcceptance=deepFreeze({requiredForAcceptance:true,acceptanceScope:'required-pending-classification',
 acceptanceReason:'Retained acceptance obligation: Battlegrounds/common dependency or pending classification; no audited archive exception'});

function resolveFoundationTaskScope(catalog){
 const definitions=Object.create(null),hasCandidate=policy.archivalDefinitions.some(p=>Object.hasOwn(catalog.records,p.cardId));
 const metadata={schema:policy.schema,policyHash:fingerprint(policy),catalogHash:policy.catalogHash,
  evidence:policy.evidence,binding:hasCandidate?'verified':'not-applicable'};
 // Small unrelated catalogs remain compatible. A candidate ID always requires the full audit binding.
 if(!hasCandidate&&catalog.sha256!==policy.catalogHash)return {metadata,definitions};
 if(catalog.sha256!==policy.catalogHash)throw Error('foundation-task-scope-catalog-binding-mismatch');
 for(const p of policy.archivalDefinitions){const facts=catalog.records[p.cardId];
  if(!facts||facts.identity.cardId!==p.cardId||facts.identity.dbfId!==p.dbfId||facts.printed.type!==p.type
   ||facts.printed.set!==p.set||fingerprint(facts)!==p.definitionHash)throw Error('foundation-task-scope-definition-binding-mismatch:'+p.cardId);
  definitions[p.cardId]={requiredForAcceptance:false,acceptanceScope:policy.acceptanceScope,acceptanceReason:policy.acceptanceReason};
 }
 const {createdAt,sha256,...content}=catalog;
 if(fingerprint(content)!==policy.catalogHash)throw Error('foundation-task-scope-catalog-content-mismatch');
 metadata.binding='verified';return {metadata,definitions};
}
module.exports={resolveFoundationTaskScope,defaultAcceptance};
