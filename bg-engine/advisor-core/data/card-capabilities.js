'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const {fingerprint,isHash}=require('../shared/canonical');
const {createMechanismAcceptanceVerifier}=require('./mechanism-acceptance');
const {resolveFoundationTaskScope,defaultAcceptance}=require('./foundation-task-scope');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function verifiedFile(e){try{return !!e?.path&&/^[a-f0-9]{64}$/.test(e.sha256||'')&&hash(fs.readFileSync(e.path))===e.sha256;}catch{return false;}}
function verifiedCases(item,cardId,effectId){return item?.cardId===cardId&&item.effectId===effectId&&item.status==='verified'&&verifiedFile(item.source)
 &&item.tests?.positive?.length>0&&item.tests?.negative?.length>0&&[...item.tests.positive,...item.tests.negative].every(verifiedFile);}
function family({printed,availability,identity}){
 const {type,rawTags:tags={},text=''}=printed,{channels}=availability;
 if(channels.darkGift===true)return 'dark-gift';
 if(type==='HERO_POWER')return 'hero-power';
 if(type==='HERO')return 'hero';
 if(type==='BATTLEGROUND_TRINKET')return tags.BACON_IS_POTENTIAL_TRINKET===1?'trinket-shop':'trinket';
 if(type==='BATTLEGROUND_QUEST_REWARD')return 'reward';
 if(type==='BATTLEGROUND_ANOMALY')return 'anomaly';
 if(type==='ENCHANTMENT')return 'enchantment';
 if(type==='GAME_MODE_BUTTON'||type==='MOVE_MINION_HOVER_TARGET')return 'input-control';
 if(type==='SPELL'&&(tags.BACON_IS_BOB_QUEST===1||identity.cardId==='BG24_QuestsPlayerEnch_t'))return 'quest-setup';
 if(type==='SPELL'&&(tags.QUEST===1||tags.SIDE_QUEST===1||/^<b>任务：<\/b>/.test(text)))return 'quest';
 if(channels.minion===true)return 'shop-minion';
 if(channels.spell===true)return 'shop-spell';
 if(channels.buddy===true||type==='BATTLEGROUND_HERO_BUDDY')return 'buddy';
 if(type==='MINION')return 'related-minion';
 return 'related-definition';
}

const directActionKinds=new Map([
 ['activate','activate'],['hero-power-used','heroPower'],['battlecry','play'],
 ['spell-cast','play'],['cast-spell','play'],['tavern-spell-cast','play'],
]);
// These transitions have effect verifiers for the entire direct control action.
// A generic play, sale or purchase receipt need not establish a card's own effect.
const directControlOperations=new Map([
 ['refresh','refresh-tavern'],['freeze','set-tavern-freeze'],['techUp','increase-tavern-tier'],
]);
function resolveObservedEffect(r,facts,models,{catalog,effectsArtifactHash,versionSetHash}){
 const binding=r.fixedAttribution;
 if(!binding||!isHash(versionSetHash)||binding.versionSetHash!==versionSetHash||!isHash(effectsArtifactHash)
  ||binding.cards.catalogHash!==catalog.sha256||binding.cards.rulesetId!==catalog.rulesetId
  ||binding.cards.artifacts?.effects?.sha256!==effectsArtifactHash||facts.identity.cardId!==r.cardId)return null;
 const matches=models.filter(ir=>{
  if(ir.cardId!==r.cardId||ir.rulesetId!==catalog.rulesetId||ir.semanticStatus!=='resolved'||!isHash(ir.effectId)
   ||ir.triggers?.length!==1||!ir.effects?.length)return false;
  const [trigger]=ir.triggers;
  if(r.effectId!=null)return r.effectId===ir.effectId&&(
   trigger.event==='recruit-control-used'?trigger.actionKind:directActionKinds.get(trigger.event))===r.kind;
  return trigger.event==='recruit-control-used'&&trigger.actionKind===r.kind&&ir.effects.length===1
   &&ir.effects[0].operation===directControlOperations.get(r.kind);
 });
 return matches.length===1&&models.filter(ir=>ir.effectId===matches[0].effectId).length===1?matches[0].effectId:null;
}

function buildCapabilityMatrix({catalog,pool={cards:[]},effects={cards:{}},effectsArtifactHash=null,flows={},receipts=[],versionSetHash=null}={}){
 const acceptance=resolveFoundationTaskScope(catalog);
 const verifyMechanismAcceptance=createMechanismAcceptanceVerifier();
 const members=new Set((pool.cards||[]).map(c=>c.cardId)),byCard=new Map();
 for(const r of receipts){if(!r.cardId)continue;const rows=byCard.get(r.cardId)||[];rows.push(r);byCard.set(r.cardId,rows);}
 const rows=[];
 for(const [cardId,facts] of Object.entries(catalog.records)){
  const models=effects.cards?.[cardId],list=Array.isArray(models)?models:[models||{effectId:fingerprint({cardId,missing:true}),semanticStatus:'unknown',forecastStatus:'unknown',unknown:['effect-model-missing']}];
  const obs=byCard.get(cardId)||[],fixed=new Map();
  for(const r of obs){
   const id=resolveObservedEffect(r,facts,list,{catalog,effectsArtifactHash,versionSetHash});
   if(id){const receipts=fixed.get(id)||[];receipts.push(r);fixed.set(id,receipts);}
  }
  for(const ir of list){const effectId=ir.effectId||fingerprint({cardId,ir}),flow=flows[effectId]||flows[cardId],native=effects.models?.[effectId]||effects.models?.[cardId],auto=fixed.get(effectId)||[];
   const flowOk=verifiedCases(flow,cardId,effectId),modelProof=native?verifyMechanismAcceptance(native,{cardId,effectId,
    definitionHash:fingerprint(facts),effectHash:fingerprint(ir)}):null;
   const modelOk=modelProof?.verified===true,layers={facts:facts.status,semantics:ir.semanticStatus||'unknown',forecast:modelOk?'verified':ir.forecastStatus||'unknown',inputFlow:flowOk?'verified':'unverified',receipt:auto.length?'observed-current-model':obs.some(r=>r.effectStatus==='confirmed')?'historical-observation':'unobserved',autoLive:auto.length?'observed-fixed-version':'unobserved'};
   const missing=[];if(facts.status!=='resolved')missing.push('card-fields-incomplete');if(layers.semantics!=='resolved'&&!modelOk)missing.push('effect-semantics-unfinished');if(!modelOk)missing.push('per-card-forecast-positive-negative-cases-missing');if(!flowOk)missing.push('per-card-input-positive-negative-cases-missing');if(!auto.length)missing.push('current-model-auto-live-effect-unobserved');
   const unresolved=(ir.unknown||[]).filter(reason=>!modelOk||!native.resolvedBoundaries?.includes(reason));missing.push(...unresolved);
   const offlineComplete=modelProof?.offlineFlowVerified===true&&facts.status==='resolved'
    &&layers.semantics==='resolved'&&!unresolved.length;
   layers.offlineFlow=offlineComplete?'verified':'unverified';
   rows.push({rulesetId:catalog.rulesetId,cardId,effectId,family:family(facts),form:facts.identity.form,scope:members.has(cardId)?'selected-pool':'related-definition-availability-separate',...(acceptance.definitions[cardId]||defaultAcceptance),layers,declaredImplementations:effects.declarations?.[cardId]||[],
    mechanisms:[...new Set([...(ir.triggers||[]).map(t=>t.event),...(ir.effects||[]).map(e=>e.operation)])],sourceFields:Object.keys(facts.provenance||{}),
    observations:{total:obs.length,manual:obs.filter(r=>r.actor==='manual'||r.manualIntervention===true).length,unknownActor:obs.filter(r=>r.actor!=='manual'&&r.manualIntervention!==true&&r.actorConfidence!=='verified-bot').length,currentAutomaticConfirmed:auto.length,sources:obs.slice(0,8).map(r=>r.source).filter(Boolean)},
    missing:[...new Set(missing)],complete:missing.length===0,offlineComplete,evidence:{flow:flowOk?flow:null,model:modelOk?native:null,
     ...(modelProof&&!modelOk?{modelRejected:modelProof.errors}:{}),live:auto.map(r=>r.source),
     ...(auto.length?{liveAttribution:auto.map(r=>r.fixedAttribution.source)}:{})}});
  }
 }
 return rows;
}
function summarizeCapabilities(rows){const families={};for(const r of rows){const f=families[r.family]??={rows:0,definitions:new Set(),complete:0,selectedPool:0,semantics:{}};f.rows++;f.definitions.add(r.cardId);if(r.complete)f.complete++;if(r.scope==='selected-pool')f.selectedPool++;
 const status=r.layers.semantics;f.semantics[status]=(f.semantics[status]??0)+1;
 }for(const f of Object.values(families))f.definitions=f.definitions.size;
 const counts=rs=>({definitions:new Set(rs.map(r=>r.cardId)).size,effectRows:rs.length,complete:rs.filter(r=>r.complete).length,unfinished:rs.filter(r=>!r.complete).length});
 const completeOffline=rows.filter(r=>r.offlineComplete),unfinishedOffline=new Set(rows.filter(r=>!r.offlineComplete).map(r=>r.cardId));
 const offline={completeDefinitions:new Set(completeOffline.filter(r=>!unfinishedOffline.has(r.cardId)).map(r=>r.cardId)).size,
  completeEffectRows:completeOffline.length};
 return {...counts(rows),offline,families,acceptance:{required:counts(rows.filter(r=>r.requiredForAcceptance!==false)),archival:counts(rows.filter(r=>r.requiredForAcceptance===false)),basis:'acceptance responsibility partition only; archival rows retain their original unfinished capability layers'},basis:'separate fact/semantic/forecast/input/receipt/live obligations; coverage labels alone grant no acceptance'};
}
module.exports={buildCapabilityMatrix,summarizeCapabilities,family};
