'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modUtil = require('node:util');
const _reqActivationSpellPayout = () => require('./activation-spell-payout');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _modDataCardCatalog = require('../data/card-catalog.json');
// A conditional opportunity only: the real reward and any callbacks must be
// observed before another action. Values reuse the existing activation prior.
const profiles=require('../data/activated-effects');
const KINDS=new Set(['generate-random-minion','discover-tavern-spell','cast-random-spells']);
const IDS=new Set(['BG36_240','BG36_507','BG36_342','BG36_508'].flatMap(id=>[id,id+'_G']));
// The clock affects valuation, while payment and arrivals bind to rule facts.
function activationFacts(entry){
 if(!entry)return null;
 const {value,...facts}=entry;
 return facts;
}
function applyActivation(draft,node,{action,cost}){
 const current=inspect(node,{kind:'activate',entityId:action.entityId,cardId:action.cardId});
 if(!current||current.cost!==cost||node.flags?.activated?.[action.entityId])return false;
 draft.flags={...draft.flags,activated:{...draft.flags?.activated,[action.entityId]:true}};
}
function buildCandidates({action,entity,ctx,brain,durationMs}){
 const current=inspect(ctx,action);if(!current)return [];
 const profile=profiles.activationProfile(entity.cardId),runtime=profiles.activationRuntime(entity,profile),
  step=require('./activation-model').stepsFor({action,entity,ctx,brain})[0];
 if(!step)return [];
 // Deployment is forecast; the bound action still needs its own live Option.
 const {forecastOnly,...plainAction}=action;
 return [decorate({...step,action:{...plainAction,target:null,reason:step.reason,activation:{kind:profile.kind,...runtime}},
  durationMs,randomActivationResource:true,
  validate:node=>!!inspect(node,action)&&!node.flags?.activated?.[action.entityId],
  apply:(draft,node)=>applyActivation(draft,node,{action,cost:current.cost})},ctx)];
}
function inspect(ctx,action){
 const source=ctx.board?.find(e=>e.id===action?.entityId&&e.cardId===action.cardId),tags=source?.tags||{};
 const profile=profiles.activationProfile(action?.cardId),r=source&&profiles.activationRuntime(source,profile);
 const max=ctx.handMax??10,hand=ctx.hand,casting=profile?.kind==='cast-random-spells';
 if(action?.kind!=='activate'||!KINDS.has(profile?.kind)||profile.executionReady===false
  ||tags.CONTROLLER!==ctx.playerId||tags.ZONE!=='PLAY'||tags.CARDTYPE!=='MINION'
  ||tags.SILENCED===1||tags.DORMANT===1||tags.EXHAUSTED===1
  ||!Array.isArray(hand)||!Number.isSafeInteger(max)||max<1||hand.length>max||!casting&&hand.length>=max
  ||!Number.isSafeInteger(r?.amount)||r.amount<1||!Number.isSafeInteger(r.cost)||r.cost<0)return null;
 if(casting||profile.kind==='discover-tavern-spell'){
  const slots=require('../data/current-script-slots'),current=_reqDataCurrentVisibleState();
  if(casting&&slots.read(source,profile.slots.amount).value!==r.amount
   ||(Object.hasOwn(tags,'INTERACTABLE_OBJECT_COST')
    ?!current.currentTag(source,'INTERACTABLE_OBJECT_COST'):slots.read(source,profile.costSlot).value!==r.cost))return null;
 }
 const pendingCount=casting?0:Math.min(r.amount,max-hand.length),
  value=casting?require('./activation-model').randomSpellCastOpportunity(r.amount):profile.kind==='generate-random-minion'
   ?require('./anonymous-minion-value').quote(ctx,[{sourceKey:String(source.id),count:pendingCount}]).total:.55*pendingCount;
 return {sourceEntityId:source.id,sourceCardId:source.cardId,kind:'activation-random-resource-option',
  resourceKind:profile.kind,cost:r.cost,requestedCount:r.amount,pendingCount,handCount:hand.length,handMax:max,
  ...(profile.kind==='generate-random-minion'?(['BG36_240','BG36_240_G'].includes(source.cardId)
   ?{poolCardIds:[...require('./sdk-end-turn').sdk(ctx).chromadrakeIds].sort(),selection:'fixed-SDK-chromadrake-pool'}:{race:r.race}):{}),
  value,currentGoldGain:0,actualGainConfirmed:false,
  conditions:casting?['observe-actual-automatic-casts-and-results','replan-after-results-without-inventing-cast-targets']
   :['observe-real-generated-or-discovered-card','replan-after-receipt']};
}
function pendingEntry(before,candidate){
 const result=inspect(before,candidate.action);
 if(!result||candidate.randomActivationResource!==true||candidate.cost!==result.cost||candidate.terminal!==true)return null;
 return result;
}
function pendingBound(ctx,e){
 if(!ctx.flags?.activated?.[e.sourceEntityId]||ctx.hand?.length!==e.handCount||ctx.handMax!==e.handMax)return false;
 const now=inspect(ctx,{kind:'activate',entityId:e.sourceEntityId,cardId:e.sourceCardId});
 return !!now&&['resourceKind','cost','requestedCount','pendingCount','handCount','handMax',...(e.resourceKind==='generate-random-minion'?[]:['value'])]
  .every(k=>now[k]===e[k]);
}
function reliefBound(ctx,e){
 const current=inspect(ctx,{kind:'activate',entityId:e.sourceEntityId,cardId:e.sourceCardId});
 return e.scope==='conditional-after-play-observation'&&e.pendingCount===0&&!ctx.flags?.activated?.[e.sourceEntityId]
  &&Number.isFinite(ctx.gold)&&current&&ctx.gold>=current.cost
  &&_modUtil.isDeepStrictEqual(current.resourceKind==='generate-random-minion'?activationFacts(current):current,
   current.resourceKind==='generate-random-minion'?activationFacts(e.expected):e.expected)
  &&e.value===Math.max(0,e.expected?.value-require('./value-ledger').goldUtility(current.cost));
}
function decorate(candidate,ctx){
 if(candidate.randomActivationResource!==true)return candidate;
 const bind=candidate.actionForState;
 const actionForState=(node,options)=>{const action=bind?bind(node,options):candidate.action,current=action&&inspect(node,action),
   context=_reqSpellRuntimeContext().stamp(node);
  return current&&current.cost===candidate.cost&&context?{...action,
   activation:{...action.activation,cost:current.cost,amount:current.requestedCount},
   randomActivationExpected:{...context,...activationFacts(current)}}:null;};
 const awaitsMinion=profiles.activationProfile(candidate.action.cardId)?.kind==='generate-random-minion';
 return {...candidate,action:actionForState(ctx)||candidate.action,actionForState,
  ...(awaitsMinion?{modelBoundary:candidate.modelBoundary??'activation-generated-minion-requires-observation'}:{}),
  utility:inspect(ctx,candidate.action)?.resourceKind==='generate-random-minion'?0:candidate.utility,
  utilityForState:node=>{const e=inspect(node,candidate.action);return e?.resourceKind==='generate-random-minion'?0:e?.value??0;}};
}
function validateAction(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),current=ctx&&inspect(ctx,action),
  context=ctx&&_reqSpellRuntimeContext().stamp(ctx);
 return !!current&&!!context&&_modUtil.isDeepStrictEqual({...context,...activationFacts(current)},activationFacts(action.randomActivationExpected));
}
function discoveryDefinition(cardId,cardFor){
 const gold=cardId==='BG36_342_G',c=cardFor(cardId);
 return ['BG36_342','BG36_342_G'].includes(cardId)&&c?.dbfId===(gold?132922:132921)
  &&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text==='<b>发动（{0}）：发现</b>'+(gold?'2张':'一张')+'酒馆法术牌。';
}
function captureDiscovery(state,action,cardFor){
 const runtime=_reqSpellRuntimeContext(),ctx=runtime.fromState(state,cardFor),current=ctx&&inspect(ctx,action),
  payout=_reqActivationSpellPayout(),chain=require('./scout-choice-chain'),owner=state.humanPlayer()?.playerId;
 return {...payout.captureArrivalInventory(state),context:runtime.observedStamp(state),
  selection:current&&{...runtime.stamp(ctx),...activationFacts(current)},definitionBound:discoveryDefinition(action.cardId,cardFor),
  paidUse:payout.capturePaidUse(state,action),
  sourceChoicePending:state.pendingChoice?.sourceEntityId===action.entityId,
  choices:[...state.choiceHistory.values()].filter(h=>h.sourceEntityId===action.entityId&&h.source===action.cardId
   &&h.gameId===state.gameId&&h.turn===state.turn&&h.playerId===owner).map(h=>{
    const s=chain.selectionStages(h,action.entityId,state.gameId,state.turn,owner),
     selected=s.offers&&s.sent&&s.authoritative&&!h.offerConflict&&h.countMin===1&&h.countMax===1
      &&s.sentIds.length===1&&s.authIds.length===1&&s.sentIds[0]===s.authIds[0],
     entityId=selected?s.authIds[0]:null,cardId=selected?h.cardIds?.[s.optionIds.indexOf(entityId)]:null,
     raw=entityId!=null?state.entities.get(entityId):null,c=cardId&&cardFor(cardId),f=cardId&&_modDataCardCatalog.records[cardId];
    return {choiceId:h.id,opened:s.offers,selected,entityId,cardId,
     tavernBound:!!f&&c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.set==='Battlegrounds'
      &&c.text===(f.printed.templateText??f.printed.text)&&['Spell','Battleground_spell'].includes(c.type)&&c.spellSchool==='TAVERN',
     entity:raw?structuredClone(raw):null,
     copies:selected?[...state.entities.values()].filter(e=>e.tags.COPIED_FROM_ENTITY_ID===entityId&&e.cardId===cardId)
      .map(e=>structuredClone(e)):[]};
   })};
}
function sourcePowerFrames(causes,expected,watermark){
 const owned=f=>f.entityId===expected.sourceEntityId&&f.cardId===expected.sourceCardId
  &&f.owner===expected.playerId&&f.channel==='PowerTaskList'&&f.line>watermark;
 const index=causes.findIndex(f=>f.type==='POWER'&&owned(f));
 if(index<0)return null;
 const parent=causes[index-1];
 return {power:causes[index],play:parent?.type==='PLAY'&&owned(parent)?parent:null};
}

function paidActivationCost(before,after,frames,owner){
 // Native PLAY owns the input; its inner POWER owns the effect and arrivals.
 const {power,play}=frames[0],samePlay=play&&frames.every(f=>f.play?.frameId===play.frameId);
 return after.payments.filter(e=>e.sequence>before.mark.sequence&&e.sequence<=after.mark.sequence
  &&e.entityId===before.playerEntityId&&e.owner===owner&&e.channel==='PowerTaskList'
  &&(e.causes?.at(-1)?.frameId===power.frameId||samePlay&&e.causes?.at(-1)?.frameId===play.frameId)
  &&Number.isSafeInteger(e.prev)&&Number.isSafeInteger(e.value)).reduce((n,e)=>n+Math.max(0,e.value-e.prev),0);
}

function discoveryReceipt(action,before,after){
 const x=action.randomActivationExpected,p=before?.randomDiscoveryProof,q=after?.randomDiscoveryProof,
  runtime=_reqSpellRuntimeContext(),same=_modUtil.isDeepStrictEqual,
  prior=new Set((p?.choices||[]).map(c=>c.choiceId)),choices=(q?.choices||[]).filter(c=>!prior.has(c.choiceId)),
  opened=choices.filter(c=>c.opened),selected=choices.filter(c=>c.selected),
  progress={requestedCount:x?.requestedCount??null,openedCount:opened.length,selectedCount:selected.length,arrivedCount:0,burnedCount:0,unresolvedCount:x?.requestedCount??null,inputFlowComplete:false,selections:[]},
  no=reason=>({status:'unobserved',stage:progress.arrivedCount?'arrived':progress.selectedCount?'selected':progress.openedCount?'opened':'not-opened',
   ...progress,reason,actualGainConfirmed:false});
 if(action.kind!=='activate'||x?.resourceKind!=='discover-tavern-spell'||!p||!q||!p.definitionBound||!q.definitionBound
  ||!same(activationFacts(p.selection),activationFacts(x))||!same(p.context,q.context)||!runtime.receiptMatches(runtime.stamp(x),before,after,{required:true})
  ||[before.entity,after.entity].some(e=>e?.id!==x.sourceEntityId||e.cardId!==x.sourceCardId||e.controller!==x.playerId||e.zone!=='PLAY'||e.cardType!=='MINION')
  ||p.handMax!==x.handMax||q.handMax!==x.handMax)return no('discovery-source-or-context-unobserved');
 const current=_reqDataCurrentVisibleState(),settled=[];
 for(const c of selected){
  if(!c.tavernBound)continue;
  const moves=[c.entity,...c.copies].flatMap(row=>{
   const t=row?.tags,copy=row?.id!==c.entityId;
   if(row?.cardId!==c.cardId||t?.CONTROLLER!==x.playerId||!['SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE)
    ||t.CREATOR!==x.sourceEntityId||!['CONTROLLER','ZONE','CARDTYPE','CREATOR'].every(k=>current.currentTag(row,k))
    ||copy&&(p.existingIds.includes(row.id)||t.COPIED_FROM_ENTITY_ID!==c.entityId||!current.currentTag(row,'COPIED_FROM_ENTITY_ID')))return [];
   return (row.zoneTransitions||[]).filter(z=>z.cardId===c.cardId&&z.channel==='PowerTaskList'
    &&z.line>p.watermark&&z.line<=q.watermark&&z.causes?.some(f=>f.type==='POWER'&&f.entityId===x.sourceEntityId
     &&f.cardId===x.sourceCardId&&f.owner===x.playerId&&f.line>p.watermark)).flatMap(move=>{
     const arrived=move.to==='HAND',burned=copy&&move.to==='GRAVEYARD'&&t.ZONE==='GRAVEYARD'
      &&[null,'SETASIDE'].includes(move.from)&&!row.zoneTransitions.some(z=>z.to==='HAND'&&z.line<=move.line);
     if(!arrived&&!burned)return [];
     const played=arrived&&(row.zoneTransitions||[]).find(z=>z.cardId===c.cardId&&z.channel==='PowerTaskList'
      &&z.line>move.line&&z.line<=q.watermark&&['HAND','PLAY'].includes(z.from)&&['GRAVEYARD','SETASIDE'].includes(z.to)
      &&z.causes?.some(f=>f.type==='PLAY'&&f.entityId===row.id&&f.cardId===c.cardId&&f.owner===x.playerId));
     return [{choiceId:c.choiceId,selectedEntityId:c.entityId,entityId:row.id,cardId:c.cardId,
      disposition:arrived?'arrived':'burned',arrivalLine:move.line,currentZone:t.ZONE,
      availability:arrived?(t.ZONE==='HAND'?'held':played?'played':'not-in-hand'):'burned',
      ...(played?{useLine:played.line}:{}),
      frame:move.causes.find(f=>f.type==='POWER'&&f.entityId===x.sourceEntityId&&f.cardId===x.sourceCardId&&f.owner===x.playerId&&f.line>p.watermark)}];
    });
  });
  // A retired display offer is not a burn. Only a distinct observed copied
  // reward may prove overflow; the shared current hand must already be full.
  const arrivals=moves.filter(r=>r.disposition==='arrived'),burns=moves.filter(r=>r.disposition==='burned');
  if(arrivals.length===1)settled.push(arrivals[0]);
  else if(!arrivals.length&&burns.length===1){
   const burn=burns[0],owned=[...p.hand.map(r=>r.id),...settled.filter(r=>r.disposition==='arrived'&&r.arrivalLine<burn.arrivalLine).map(r=>r.entityId)];
   if(owned.length===x.handMax&&q.hand.length===x.handMax&&owned.every(id=>q.hand.some(r=>r.id===id)))settled.push(burn);
  }
 }
 progress.arrivedCount=settled.filter(r=>r.disposition==='arrived').length;
 progress.burnedCount=settled.filter(r=>r.disposition==='burned').length;
 progress.heldCount=settled.filter(r=>r.availability==='held').length;progress.usedCount=settled.filter(r=>r.availability==='played').length;
 progress.unresolvedCount=x.requestedCount-settled.length;progress.selections=settled.map(({frame,...r})=>r);
 const a=p.paidUse,b=q.paidUse,frames=selected.map(c=>(c.entity?.zoneTransitions||[])
  .filter(z=>z.line>p.watermark&&z.line<=q.watermark&&z.channel==='PowerTaskList'&&z.cardId===c.cardId)
  .map(z=>sourcePowerFrames(z.causes,x,p.watermark)).find(Boolean)),frame=frames[0]?.power;
 if(opened.length!==x.requestedCount||selected.length!==x.requestedCount||q.sourceChoicePending)
  return no('complete-discovery-authoritative-selections-unobserved');
 if(!a||!b||a.lost||b.lost||a.mark.streamId!==b.mark.streamId||a.mark.epoch!==b.mark.epoch
  ||!frame||frames.some(f=>f?.power.frameId!==frame.frameId)||settled.some(r=>r.frame.frameId!==frame.frameId)
  ||b.openFrameIds.includes(frame.frameId))return no('closed-discovery-source-frame-unobserved');
 const paid=paidActivationCost(a,b,frames,x.playerId);
 if(paid!==x.cost)return no('discovery-source-payment-unobserved');
 Object.assign(progress,{inputFlowComplete:true,paid});
 if(settled.length!==x.requestedCount||new Set(settled.map(r=>r.entityId)).size!==x.requestedCount)
  return no('complete-discovery-selected-payouts-unobserved');
 return {status:'confirmed',stage:'settled',...progress,paid,actualGainConfirmed:progress.arrivedCount>0,
  scope:'all source-bound authoritative selections and observed arrivals or copied reward overflow; later casts require new Options'};
}
function captureMinions(state,action,cardFor){
 const runtime=_reqSpellRuntimeContext(),ctx=runtime.fromState(state,cardFor),current=ctx&&inspect(ctx,action),
  payout=_reqActivationSpellPayout(),ledger=state.parser?.lifeResourceLedger?.();
 return {...payout.capture(state,action,cardFor),selection:current&&{...runtime.stamp(ctx),...activationFacts(current)},
  paidUse:payout.capturePaidUse(state,action),
  generationFrames:structuredClone((ledger?.identityFrames||[]).filter(f=>
   f.type==='POWER'&&f.entityId===action.entityId&&f.cardId===action.cardId)),
  generatedAcquisition:require('./triple-reward').captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId})};
}
function minionArrival(row,expected,p,q){
 const entry=row?.zoneTransitions?.find(z=>z.cardId===row.cardId&&z.to==='HAND'&&z.channel==='PowerTaskList'
  &&z.line>p.watermark&&z.line<=q.watermark&&sourcePowerFrames(z.causes,expected,p.watermark));
 return entry?{row,entry,frames:sourcePowerFrames(entry.causes,expected,p.watermark)}:null;
}
function minionArrivalDisposition({row,entry},watermark){
 const played=row.zoneTransitions.find(z=>z.cardId===row.cardId&&z.from==='HAND'&&z.to==='PLAY'
  &&z.channel==='PowerTaskList'&&z.line>entry.line&&z.line<=watermark
  &&z.causes?.some(f=>f.type==='PLAY'&&f.entityId===row.id&&f.cardId===row.cardId&&f.owner===row.tags.CONTROLLER));
 return {entityId:row.id,cardId:row.cardId,arrivalLine:entry.line,currentZone:row.tags.ZONE,
  availability:row.tags.ZONE==='HAND'?'held':played?'played':'not-in-hand',...(played?{useLine:played.line}:{})};
}
function historicalMinionArrivals(expected,p,q,acceptCard){
 // Only complete ordinary payouts can settle here. An observed merge still
 // needs the shared verifier to bind the consumed copies and earned golden.
 if(expected.arrivals!==expected.requested)return null;
 const roots=(q.generationFrames||[]).filter(f=>f.owner===expected.owner&&f.channel==='PowerTaskList'
  &&f.line>p.watermark&&f.completed&&f.completedAtSource?.channel==='PowerTaskList'
  &&f.completedAtSource.line<=q.watermark);
 if(roots.length!==1)return null;
 const [root]=roots,endLine=root.completedAtSource.line,old=new Set(p.existingIds),
  current=_reqDataCurrentVisibleState();
 const arrivals=q.generatedAcquisition.rows.flatMap(row=>{
  if(old.has(row.id)||row.tags.CREATOR!==expected.sourceEntityId||row.tags.CONTROLLER!==expected.owner)return [];
  const arrival=minionArrival(row,expected,p,q),snap=row.tagSnapshot;
  if(!arrival?.entry.initial||arrival.frames.power.frameId!==root.frameId||arrival.entry.line>endLine
   ||!row.definitionBound||!acceptCard({cardId:row.cardId,cardType:row.tags.CARDTYPE})
   ||snap?.complete!==true||snap.channel!=='PowerTaskList'||snap.line<root.line||snap.line>arrival.entry.line
   ||!['CONTROLLER','CARDTYPE','CREATOR'].every(k=>current.currentTag(row,k)&&row.tagSources?.[k]?.channel==='PowerTaskList'
    &&row.tagSources[k].line>=snap.line&&row.tagSources[k].line<=endLine))return [];
  return [arrival];
 });
 if(arrivals.length!==expected.arrivals||arrivals.some(arrival=>
  minionArrivalDisposition(arrival,q.watermark).availability==='not-in-hand'))return null;
 return {arrivals,root};
}
function minionsReceipt(action,before,after){
 const x=action.randomActivationExpected,p=before?.randomMinionActivationProof,q=after?.randomMinionActivationProof,
  runtime=_reqSpellRuntimeContext(),same=_modUtil.isDeepStrictEqual,
  no=reason=>({status:'unobserved',reason,actualGainConfirmed:false});
 if(action.kind!=='activate'||x?.resourceKind!=='generate-random-minion'||!p||!q||!same(activationFacts(p.selection),activationFacts(x))
  ||!runtime.receiptMatches(runtime.stamp(x),before,after,{required:true})
  ||before.entity?.id!==x.sourceEntityId||before.entity.cardId!==x.sourceCardId||before.entity.controller!==x.playerId
  ||before.entity.zone!=='PLAY'||before.entity.cardType!=='MINION'||p.handMax!==x.handMax||q.handMax!==x.handMax)
  return no('activation-source-or-context-unobserved');
 const paidBefore=p.paidUse,paidAfter=q.paidUse;
 if(!paidBefore||!paidAfter||paidBefore.lost||paidAfter.lost
  ||paidBefore.mark.streamId!==paidAfter.mark.streamId||paidBefore.mark.epoch!==paidAfter.mark.epoch)
  return no('activation-payment-window-unobserved');
 const expected={...x,context:runtime.stamp(x),owner:x.playerId,requested:x.requestedCount,arrivals:x.pendingCount,
   heroCardId:p.generatedAcquisition.heroCardId,handBefore:p.hand.map(_reqActivationSpellPayout().handRow).sort((a,b)=>a.id-b.id)},
  catalog=_modDataCardCatalog.records,acceptCard=r=>r.cardType==='MINION'
   &&(x.poolCardIds?x.poolCardIds.includes(r.cardId):catalog[r.cardId]?.printed.races.some(race=>race===x.race||race==='ALL')),
  merged=require('./triple-reward').verifyGeneratedAcquisition(expected,p,q,before,after,{creatorIds:[x.sourceEntityId],acceptCard}),
  mergeObserved=q.generatedAcquisition.rows.some(r=>r.tags.ZONE==='HAND'&&r.tags.PREMIUM===1&&!p.existingIds.includes(r.id));
 const old=new Set(expected.handBefore.map(r=>r.id)),immediateIds=merged.confirmed?merged.incomingIds:
  (after.handCards||[]).filter(r=>!old.has(r.id)).map(r=>r.id),
  immediate=merged.confirmed||!mergeObserved&&after.entity?.id===x.sourceEntityId&&after.entity.cardId===x.sourceCardId
   &&after.entity.controller===x.playerId&&after.entity.zone==='PLAY'
   &&_reqActivationSpellPayout().verifyArrivals(expected,p,q,before,after,{acceptCard}),
  historical=!immediate&&historicalMinionArrivals(expected,p,q,acceptCard);
 if(!immediate&&!historical)return no('complete-source-minion-acquisition-unobserved');
 const arrivals=immediate?immediateIds.map(id=>minionArrival(q.generatedAcquisition.rows.find(r=>r.id===id),x,p,q)):historical.arrivals,
  frames=arrivals.map(a=>a?.frames),frame=frames[0]?.power;
 if(!frame||paidAfter.openFrameIds.includes(frame.frameId)||frames.some(f=>f?.power.frameId!==frame.frameId))
  return no('closed-source-generation-frame-unobserved');
 const paymentProof=historical?{...paidAfter,payments:paidAfter.payments.filter(e=>e.line<=historical.root.completedAtSource.line)}:paidAfter,
  paid=paidActivationCost(paidBefore,paymentProof,frames,x.playerId);
 if(paid!==x.cost)return no('source-activation-payment-unobserved');
 if(merged.confirmed)action.generatedAcquisitionReceipt={...merged,status:'confirmed'};
 const dispositions=merged.confirmed?[]:arrivals.map(a=>minionArrivalDisposition(a,q.watermark)),
  incomingIds=immediate?immediateIds:dispositions.map(r=>r.entityId);
 return {status:'confirmed',scope:'complete source-created tribal minion acquisition and observed merges',
  requestedCount:x.requestedCount,initialCapacity:x.pendingCount,generatedCount:merged.confirmed?merged.generatedCount:x.pendingCount,
  burned:merged.confirmed?merged.burned:x.requestedCount-x.pendingCount,incomingIds,
  ...(merged.confirmed?{goldenIds:merged.goldenIds,consumedBoardCopies:merged.consumedBoardCopies}:{}),
  ...(!merged.confirmed?{arrivals:dispositions,heldCount:dispositions.filter(r=>r.availability==='held').length,
   usedCount:dispositions.filter(r=>r.useLine!=null).length}:{}),
  ...(historical?{sourceFrameId:frame.frameId,sourceCompletionLine:historical.root.completedAtSource.line}:{}),
  paid,actualGainConfirmed:true,outcomesPredicted:false};
}
function captureCasts(state,action,cardFor){
 const ledger=state.parser?.lifeResourceLedger?.(),catalog=_modDataCardCatalog.records;
 if(!ledger)return null;
 const records=(ledger.automaticActivations||[]).filter(r=>r.entityId===action.entityId&&r.cardId===action.cardId)
  .map(r=>({...structuredClone(r),automaticSpells:r.automaticSpells.map(s=>{
   const c=cardFor?.(s.cardId),f=catalog[s.cardId];
   return {...s,definitionBound:!!f&&c?.id===s.cardId&&c.dbfId===f.identity.dbfId&&c.set==='Battlegrounds'
    &&['Spell','Battleground_spell'].includes(c.type)&&c.spellSchool==='TAVERN'};
  })}));
 return {context:_reqSpellRuntimeContext().observedStamp(state),line:state.parser.lineNumber,
  playerEntityId:state.humanPlayer?.()?.entityId,mark:ledger.watermark(),lost:ledger.lost,
  events:structuredClone(ledger.events),records,capacity:require('./economy-investment').captureCapacity(state)};
}
function castsReceipt(action,before,after){
 const e=action.randomActivationExpected,a=before?.randomCastProof,b=after?.randomCastProof,
  same=_modUtil.isDeepStrictEqual,stamp=_reqSpellRuntimeContext().stamp,
  no=reason=>({status:'unobserved',reason,actualStatGain:null,trainingLabel:false});
 if(e?.resourceKind!=='cast-random-spells'||!a||!b||!same(a.context,stamp(e))||!same(a.context,b.context)
  ||a.lost||b.lost||a.mark?.streamId!==b.mark?.streamId||a.mark?.epoch!==b.mark?.epoch
  ||before.entity?.id!==e.sourceEntityId||before.entity.cardId!==e.sourceCardId
  ||before.entity.controller!==e.playerId||before.entity.zone!=='PLAY'||before.entity.cardType!=='MINION')return no('cast-source-or-context-unobserved');
 const roots=b.records.filter(r=>r.line>a.line&&r.line<=b.line&&r.completionLine<=b.line
  &&r.owner===e.playerId&&r.channel==='PowerTaskList'&&r.completed&&r.castAmount===e.requestedCount);
 if(roots.length!==1)return no('closed-source-activation-unobserved');
 const root=roots[0],spells=root.automaticSpells.filter(s=>s.parentFrameId===root.frameId);
 if(root.unknownReason||root.automaticSpellsTruncated||spells.length!==e.requestedCount
  ||spells.some(s=>!s.closed||!s.definitionBound||s.channel!=='PowerTaskList'||s.owner!==e.playerId
    ||s.line<=root.line||s.endLine>root.completionLine))return no('complete-direct-spell-power-blocks-unobserved');
 const events=b.events.filter(event=>event.sequence>a.mark.sequence&&event.sequence<=b.mark.sequence);
 if(b.mark.sequence>a.mark.sequence&&(b.events[0]?.sequence??Infinity)>a.mark.sequence+1)return no('cast-payment-events-overwritten');
 const play=root.paidPlay?.line>a.line?root.paidPlay:null,
  payments=events.filter(event=>event.tag==='RESOURCES_USED'&&event.line>= (play?.line??root.line)
   &&event.line<=root.completionLine),
  paid=paidActivationCost(a,{mark:b.mark,payments},[{power:root,play}],e.playerId);
 if(paid!==e.cost)return no('source-activation-payment-unobserved');
 return {status:'confirmed',scope:'source-payment-and-completed-automatic-spell-power-blocks',cost:paid,
  observedCastCount:spells.length,spells:spells.map(s=>{
   const capacity=a.capacity&&b.capacity&&require('./economy-investment').observeAutomaticCastCapacity(s,a.capacity,b.capacity);
   return {entityId:s.entityId,cardId:s.cardId,target:s.targetId,...(capacity?{capacity}:{})};
  }),
  outcomesPredicted:false,actualStatGain:null,trainingLabel:false};
}
module.exports={IDS,KINDS,applyActivation,buildCandidates,inspect,pendingEntry,pendingBound,reliefBound,decorate,validateAction,captureDiscovery,discoveryReceipt,captureMinions,minionsReceipt,captureCasts,castsReceipt};
