'use strict';
// Rule-derived copied abilities live only in the planning view. Raw entities,
// attachment IDs and legal input objects remain the client's observations.
const current=require('../data/current-visible-state'),facts=require('../data/card-catalog.json').records,
 id=e=>e?.id??e?.entityId;
function collect(source,ctx,cards){
 if(!source||source.tags?.SILENCED)return [];
 const inherited=require('./inherited-magnetic-end-turn'),out=[];
 const uncertain=(phase,reason)=>{if(!out.some(r=>r.unpriced&&r.phase===phase&&r.reason===reason))
  out.push({phase,reason,unpriced:true,fromEntityId:id(source),key:`unknown:${phase}:${id(source)}:${reason}`});};
 for(const gift of require('./card-played-gift').copyableGifts(source,ctx,cards)){
  out.push({phase:'gift',family:gift.family,cardId:gift.attachment.cardId,fromEntityId:id(source),giftBinding:gift,
   key:`gift:${id(source)}:${gift.attachment.entityId??gift.attachment.projectionAttachmentKey}`});
 }
 for(const row of source.copiedTimedEffectsUnknown||[])uncertain(row.phase,row.reason);
 for(const [phase,bound]of [['end',inherited.inspect(source,ctx,cards,{zone:source.tags.ZONE})],
  ['start',inherited.inspectStart(source,ctx,cards,{zone:source.tags.ZONE})]]){
  if(bound?.status!=='bound'){if(bound?.reason)uncertain(phase,bound.reason);continue;}
  for(const [i,step]of bound.steps.entries()){
   if(step.kind==='natural')continue;
   const mark=(source.enchantments||[]).find(m=>step.enchantmentEntityId!=null&&m.entityId===step.enchantmentEntityId
    ||step.projectionAttachmentKey!=null&&m.projectionAttachmentKey===step.projectionAttachmentKey),
    raw=mark&&{id:mark.entityId,cardId:mark.cardId,tags:mark.sourceTags,tagSnapshot:mark.tagSnapshot,tagSources:mark.tagSources,memoryScriptSlots:mark.memoryScriptSlots,live:mark.live},
    creator=raw?.tags?.CREATOR!=null&&current.currentTag(raw,'CREATOR')?raw.tags.CREATOR:step.sourceEntityId??mark?.copiedEffectSourceCreator,
    cardId=phase==='end'?inherited.endAttachmentId(step.sourceCardId):'BG26_147e',
    amount=phase==='end'?step[inherited.endField(cardId)]:step.gold;
   out.push({phase,amount,cardId,fromEntityId:id(source),sourceCreator:Number.isSafeInteger(creator)&&creator>0?creator:null,
    key:`${phase}:${id(source)}:${step.enchantmentEntityId??step.projectionAttachmentKey??i}`});
  }
 }
 return out;
}
function record(state,proof,links,receipt){
 if(!proof.effectLayers?.length)return [];
 const added=links.flatMap(link=>proof.effectLayers.filter(effect=>effect.phase!=='gift'
  ||['confirmed-minion-copy','source-linked-minion-copy'].includes(proof.identityChange)).map((effect,i)=>({
  ...effect,gameId:proof.gameId,turn:proof.turn,owner:proof.owner,targetId:link.entityId,targetCardId:link.cardId,
  sourceEntityId:proof.sourceEntityId,sourceCardId:proof.sourceCardId,originalTargetId:proof.targetId,
  inputPtlLine:proof.inputPtlLine??null,actionAttemptId:receipt.actionAttemptId,key:`${receipt.actionAttemptId}:${link.entityId}:${i}`,
  controlEpoch:state.keywordInferenceControlEpoch??0,basis:'confirmed-input-rule-inference',lifecycleObserved:false,
  scope:'source-bound copied timed effect; no raw attachment or input identity fabricated'})));
 state.ruleDerivedCopiedEffects=[...(state.ruleDerivedCopiedEffects||[]).filter(r=>r.gameId===state.gameId
  &&!added.some(n=>n.targetId===r.targetId&&n.actionAttemptId===r.actionAttemptId)),...added];
 return added;
}
function related(a,b){return a===b||facts[a]?.identity.goldenId===b||facts[b]?.identity.goldenId===a;}
function copiedAttachment(state,step,r){
 const raw=state.entities.get(step.enchantmentEntityId);if(!raw)return false;
 if(r.sourceCreator!=null&&raw.tags.CREATOR===r.sourceCreator&&current.currentTag(raw,'CREATOR'))return true;
 return raw.zoneTransitions?.some(t=>{
  const leaf=t.causes?.at(-1),fromSource=leaf?.entityId===r.sourceEntityId&&leaf.cardId===r.sourceCardId
   ||raw.tags.CREATOR===r.sourceEntityId&&current.currentTag(raw,'CREATOR');
  return fromSource&&t.initial&&t.to==='PLAY'&&t.channel==='PowerTaskList'&&t.causes?.some(f=>
   ['POWER','PLAY','TRIGGER'].includes(f.type)&&f.entityId===r.sourceEntityId&&f.cardId===r.sourceCardId
    &&[r.originalTargetId,0].includes(f.targetId)&&f.channel==='PowerTaskList'&&f.line>=(r.inputPtlLine??0));
 })??false;
}
function independentAttachment(state,step,r){return state.entities.get(step.enchantmentEntityId)?.zoneTransitions?.some(t=>
 t.initial&&t.to==='PLAY'&&t.channel==='PowerTaskList'&&t.causes?.some(f=>['POWER','PLAY'].includes(f.type)
  &&f.entityId!==r.sourceEntityId&&f.channel==='PowerTaskList'&&f.line>(r.inputPtlLine??0)))??false;}
function view(state,entity,cardFor){
 const all=state.ruleDerivedCopiedEffects;if(!all?.length||state.phase!=='recruit')return entity;
 const rows=all.filter(r=>r.gameId===state.gameId&&r.targetId===id(entity)&&r.owner===entity.tags.CONTROLLER
  &&related(r.targetCardId,entity.cardId)&&r.controlEpoch===(state.keywordInferenceControlEpoch??0));
 if(!rows.length||!['PLAY','HAND'].includes(entity.tags.ZONE))return entity;
 if(entity.tags.SILENCED===1||entity.zoneTransitions?.some(t=>t.from==='PLAY'&&t.to==='HAND'
  &&rows.some(r=>t.line>(r.inputPtlLine??0)))){
  state.ruleDerivedCopiedEffects=all.filter(r=>r.targetId!==id(entity));return entity;
 }
 const inherited=require('./inherited-magnetic-end-turn'),cards={getCard:cardFor},ctx={playerId:entity.tags.CONTROLLER},
  projected=[],unknown=[];
 for(const r of rows.filter(r=>r.phase==='gift'&&r.targetCardId===entity.cardId)){
  const actual=(entity.enchantments||[]).find(m=>!m.projectionOnly
   &&(m.sourceTags?.IS_NIGHTMARE_BONUS===1||cardFor(m.cardId)?.tags?.IS_NIGHTMARE_BONUS===1));
  if(actual){r.actualAttachmentId=actual.entityId;continue;}
  if(r.actualAttachmentId)continue;
  projected.push({cardId:r.cardId,attachedEntityId:id(entity),projectionOnly:true,projectionKind:'copied-gift',
   projectionAttachmentKey:'copied-gift:'+r.key,copiedGiftBinding:structuredClone(r.giftBinding),
   copiedGiftInference:{targetId:r.targetId,targetCardId:r.targetCardId,owner:r.owner,originalTargetId:r.originalTargetId},
   inferenceBasis:r.basis,sourceReceipt:r.actionAttemptId});
 }
 for(const phase of ['end','start']){
  unknown.push(...rows.filter(r=>r.phase===phase&&r.unpriced).map(r=>({phase,reason:r.reason})));
  const held=rows.filter(r=>r.phase===phase&&!r.unpriced),bound=phase==='end'?inherited.inspect(entity,ctx,cards,{zone:entity.tags.ZONE})
   :inherited.inspectStart(entity,ctx,cards,{zone:entity.tags.ZONE});
  if(bound?.status==='observation-boundary')continue;
  const actual=(bound?.steps||[]).filter(s=>s.kind==='observed-attachment'),used=new Set();
  for(const step of actual){
   const amount=phase==='end'?step[inherited.endField(step.sourceCardId)]:step.gold,candidates=held.filter(r=>!r.actualAttachmentId
    &&r.cardId===step.sourceCardId&&copiedAttachment(state,step,r));
   const exact=candidates.filter(r=>r.amount===amount);
   if(exact.length){exact[0].actualAttachmentId=step.enchantmentEntityId;used.add(exact[0].key);}
   else if(candidates.length&&candidates.reduce((n,r)=>n+r.amount,0)===amount)
    for(const r of candidates){r.actualAttachmentId=step.enchantmentEntityId;used.add(r.key);}
   else if(candidates.length===1){candidates[0].actualAttachmentId=step.enchantmentEntityId;used.add(candidates[0].key);}
   else if(candidates.length){
    for(const r of candidates){r.unresolvedActual=true;used.add(r.key);}
    unknown.push({phase,reason:'copied-timed-effect-aggregate-layers-unresolved'});
   }
   const ambiguous=held.filter(r=>!r.actualAttachmentId&&!used.has(r.key)&&r.cardId===step.sourceCardId
    &&!copiedAttachment(state,step,r)&&!independentAttachment(state,step,r));
   for(const r of ambiguous){r.unresolvedActual=true;used.add(r.key);}
   if(ambiguous.length)unknown.push({phase,reason:'copied-timed-effect-attachment-origin-unresolved'});
  }
  for(const r of held){
   if(r.actualAttachmentId||used.has(r.key))continue;
   if(r.unresolvedActual){unknown.push({phase,reason:'copied-timed-effect-aggregate-layers-unresolved'});continue;}
   projected.push({cardId:r.cardId,attachedEntityId:id(entity),projectionOnly:true,projectionKind:'copied-form',
    projectionAttachmentKey:'copied-timed:'+r.key,copiedEffectSourceCreator:r.sourceCreator,
    ...(phase==='end'?{inheritedEndBinding:{sourceCardId:r.cardId,[inherited.endField(r.cardId)]:r.amount}}
     :{inheritedStartBinding:{sourceCardId:r.cardId,gold:r.amount},tagScriptDataNum1:r.amount}),
    inferenceBasis:r.basis,sourceReceipt:r.actionAttemptId});
  }
 }
 return projected.length||unknown.length?{...entity,enchantments:[...(entity.enchantments||[]),...projected],
  ...(unknown.length?{copiedTimedEffectsUnknown:unknown}:{})}:entity;
}
module.exports={collect,record,view};
