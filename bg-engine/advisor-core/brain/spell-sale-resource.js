'use strict';
// One held spell delegates its sale to existing transitions and receipts.
// The nested action is a semantic binding, never another executable input.
const equal = require('node:util').isDeepStrictEqual;
const runtime = require('./spell-runtime-context');
const getAvalanche = () => require('./stacking-avalanche');
const getHandKnownSpells = () => require('./hand-known-spells');
function postCast(node,action){
 const out=require('./state-semantics').makeSearchState(node);
 out.hand=out.hand.filter(e=>e.id!==action.entityId).map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
 return out;
}
function saleCandidate(node,action,cards){
 const sold=node.board.find(e=>e.id===action.target),get=id=>cards.getCard(id,false),sale={kind:'sell',entityId:sold.id,cardId:sold.cardId,
  saleSpell:{entityId:action.entityId,cardId:action.cardId}};
 let candidate={action:sale,removeBoard:sold.id,gainGold:sold.tags.BACON_SELL_VALUE??1,cost:0,utility:0};
 const active=require('../data/current-activity').read(sold,'SILENCED').value!==true;
 if(active&&require('./gem-sale-resource').IDS.has(sold.cardId))candidate=require('./gem-sale-resource').candidate(sale,node,cards);
 else if(active&&require('./spell-quality-sale').IDS.has(sold.cardId))candidate={...candidate,...require('./spell-quality-sale').bindCandidate(sale,node,get)};
 else if(active&&require('./baller-sale-effect').isBallerId(sold.cardId))
  candidate=require('./baller-sale-effect').bindSaleCandidate(sale,sold,node,{cardFor:get,cardsHash:cards.cardsSource?.sha256});
 else if(active){
  const scout=require('./scout-sale-effect'),expected=scout.expected(sold,node,cards);
  if(expected)candidate={...candidate,action:{...sale,[scout.effectKey(expected)]:expected},terminal:scout.needsObservation(expected),modelBoundary:expected.modelBoundary};
  if(require('./shark-sale').IDS.has(sold.cardId))candidate.sharkSale=true;
 }
 candidate=require('./sale-reward-counter').decorate(candidate,node,cards);
 return require('./scheduled-trinket-income').decorateSale(candidate,node,cards);
}
function decorate(node,action,cards){
 const side=postCast(node,action),candidate=saleCandidate(side,action,cards);
 return {...action,spellSaleSideExpected:{action:candidate.actionForState?.(side)??candidate.action}};
}
function projectPrimary(base,stage,action,expected,cards,{recipientIndex=0}={}){
 if(stage.requestedCastCount!==1)return {forecast:{status:'observation-boundary',reasons:['avalanche-repeated-cast-sale-order-unobserved']}};
 if(base.status!=='deterministic'||!base.nextState)return {forecast:base};
 const random=expected.recipientRule==='random-remaining-friendly',current=random?getAvalanche().input(base.nextState,action.entityId,action.target,cid=>cards?.getCard?.(cid,false)):expected;
 if(!current||current.forecastBoundary)return {forecast:{status:'observation-boundary',reasons:[current?.forecastBoundary??'spell-sale-current-sold-body-unobserved']}};
 const parent=postCast(base.nextState,action),sale=saleCandidate(parent,action,cards),
  boundAction=sale.actionForState?.(parent)??sale.action,
  result=require('./effect-transition').applyCandidateTransition(parent,{...sale,action:boundAction},{cards,strict:true});
 if(!result.nextState||!['known','observation_boundary'].includes(result.status)||result.admissibleOutcomes?.outcomes.length>1)
  return {forecast:{status:'observation-boundary',reasons:['avalanche-primary-sale-outcome-requires-observation']}};
 const saleEvents=result.events,transfer=getAvalanche().projectTransfer(result.nextState,current,{cards,recipientIndex});
 if(transfer.status!=='known')return {forecast:{status:'observation-boundary',reasons:transfer.reasons}};
 const bound={...boundAction};
 for(const key of ['resourceGrowthExpected','sharkSaleExpected','derylHatSaleExpected','questSaleGrowthExpected'])if(result[key])bound[key]=result[key];
 return {forecast:{...base,status:'deterministic',nextState:result.nextState,events:[...base.events,...transfer.events]},
  sale:result,saleEvents,sideExpected:{action:bound},recipientCount:transfer.recipientCount,recipientEntityId:transfer.recipientEntityId};
}
function transition(node,candidate,options,apply){
 const preview=getAvalanche().castPreview(node,candidate.action,options.cards);
 if(preview?.worlds){
  const variants=preview.worlds.map(world=>{const prefix=apply(node,{...candidate,spellSaleDelegated:true,removeBoard:undefined,gainGold:0,terminal:false,modelBoundary:undefined,
    apply:draft=>getAvalanche().applyPreview(draft,world,candidate.action.entityId)},options);
   return {...world.primarySale,...prefix,status:'observation_boundary',spellSaleSideExpected:world.sideExpected,
    reasons:[...(world.primarySale.reasons||[]),...(prefix.reasons||[])]};});
  return {...variants[0],admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
   expectedCount:variants.length,outcomes:variants.map(v=>v.nextState),source:{scope:'delegated-spell-sale-random-recipient'}}};
 }
 if(preview?.primarySale){
  const prefix=apply(node,{...candidate,spellSaleDelegated:true,removeBoard:undefined,gainGold:0,terminal:false,modelBoundary:undefined,
   apply:draft=>getAvalanche().applyPreview(draft,preview,candidate.action.entityId)},options);
  if(!prefix.nextState||!['known','observation_boundary'].includes(prefix.status))return prefix;
  return {...preview.primarySale,...prefix,status:'observation_boundary',spellSaleSideExpected:preview.sideExpected,
   reasons:[...(preview.primarySale.reasons||[]),...(prefix.reasons||[])]};
 }
 if(candidate.action.spellSaleExpected.recipientRule==='random-remaining-friendly'){
  const prefix=apply(node,{...candidate,spellSaleDelegated:true,removeBoard:undefined,gainGold:0,terminal:false,modelBoundary:undefined,apply:draft=>getAvalanche().applyPreview(draft,preview,candidate.action.entityId)},options);
  return {...prefix,status:'observation_boundary',reasons:[candidate.action.spellSaleExpected.forecastBoundary??'spell-sale-primary-requires-observation']};
 }
 const prefix=apply(node,{...candidate,spellSaleDelegated:true,removeBoard:undefined,gainGold:0,terminal:false,modelBoundary:undefined},options);
 if(!prefix.nextState||!['known','observation_boundary'].includes(prefix.status))return prefix;
 const results=[];
 for(const parent of prefix.admissibleOutcomes?.outcomes??[prefix.nextState]){
  const sale=saleCandidate(parent,candidate.action,options.cards),action=sale.actionForState?.(parent)??sale.action,result=apply(parent,{...sale,action},options);
  if(!result.nextState||!['known','observation_boundary'].includes(result.status))return result;
  const bound={...action};
  for(const key of ['resourceGrowthExpected','sharkSaleExpected','derylHatSaleExpected','questSaleGrowthExpected'])if(result[key])bound[key]=result[key];
  for(const state of result.admissibleOutcomes?.outcomes??[result.nextState]){
   const transfer=getAvalanche().projectTransfer(state,candidate.action.spellSaleExpected,options);
   results.push({...result,nextState:state,events:state.transitionEvents,spellSaleSideExpected:{action:bound},status:'observation_boundary',
    reasons:transfer.status==='known'?result.reasons:transfer.reasons});
  }
 }
 const first=results[0];
 return {...prefix,...first,...(results.length>1?{admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,
  terminalObservation:true,expectedCount:results.length,outcomes:results.map(r=>r.nextState),source:{scope:'delegated-spell-sale'}}}:{admissibleOutcomes:undefined}),
  resourceGrowthExpected:prefix.resourceGrowthExpected};
}
function virtualState(state,action){
 const view=Object.create(state),entities=new Map([...state.entities].filter(([id])=>id!==action.entityId));
 Object.defineProperty(view,'entities',{value:entities});view.parser=Object.assign(Object.create(state.parser),{entities,
  originParser:state.parser.originParser??state.parser});return view;
}
function capture(state,action,context){
 const side=action.spellSaleSideExpected?.action;if(!side)return null;
 const node=runtime.fromState(state,context.cardFor),ledger=state.parser?.lifeResourceLedger?.(),owner=state.humanPlayer?.()?.entityId,
  projection=node&&action.spellSaleExpected.recipientRule==='random-remaining-friendly'?getAvalanche().castPreview(node,action,context.cards??{getCard:context.cardFor}):null;
 return {...(projection?.worlds?{transferWorlds:projection.worlds.map(w=>({recipientEntityId:w.recipientEntityId,
   board:w.forecast.nextState.board.map(e=>({entityId:e.id??e.entityId,cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH}))}))}:{}),
  primary:projection?.expected??(node&&getAvalanche().inspect(node,action,context.cards??{getCard:context.cardFor})),
  castUse:getHandKnownSpells().captureHandUse(state,action,context.cardFor),
  castFrames:require('../life-resource-events').captureIdentityFrames(state,[{id:action.target}]),
  castGold:structuredClone((ledger?.events||[]).filter(row=>row.entityId===owner&&['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(row.tag))),
  recipient:node?.board.find(e=>e.id===action.spellSaleExpected.recipient?.entityId)??null,
  ...(action.spellSaleExpected.recipientRule==='random-remaining-friendly'?{
   recipients:node?.board.filter(e=>e.id!==action.target)??[],
   transferLayers:(node?.board??[]).flatMap(e=>(e.enchantments??[]).map(m=>m.saleTransfer))
    .filter(m=>m?.sourceCardId===action.cardId).map(layer=>{
     const applied=state.entities.get(layer.attachmentId)?.zoneTransitions?.findLast(event=>
      event.to==='PLAY'&&event.cardId===layer.attachmentCardId&&event.channel==='PowerTaskList');
     return applied?{...layer,applied}:layer;
    }),
  }:{}),
  sale:context.captureActionState(virtualState(state,action),side,context)};
}
function validateAction(state,action,get,cards){
 const ctx=runtime.fromState(state,get);
 return !!ctx&&equal(getAvalanche().inspect(ctx,action,cards??{getCard:get}),action.spellSaleExpected)
  &&equal(decorate(ctx,action,cards??{getCard:get}).spellSaleSideExpected.action.saleRewardCounterExpected,
   action.spellSaleSideExpected?.action.saleRewardCounterExpected);
}
function ownedRefillSource(node,action,transition,cards){
 const e=action.spellSaleExpected,side=transition.spellSaleSideExpected?.action??action.spellSaleSideExpected?.action;
 if(!e||e.forecastBoundary||!side||transition.status!=='observation_boundary')return null;
 const resource=side.knownSaleResourceExpected;
 if(side.sharkSaleExpected||side.scoutSaleExpected||side.randomMinionSaleExpected||side.wanderingSaleExpected
  ||resource&&resource.generatedCardType==='MINION')return null;
 const spell=cid=>['Spell','Battleground_spell'].includes(cards?.getCard?.(cid,false)?.type);
 if(side.saleRewardCounterExpected?.sources.some(s=>s.triggered&&(!s.generatedCardId||!spell(s.generatedCardId))))return null;
 const held=node.hand.filter(e=>e.tags.CARDTYPE==='MINION'&&!e.projectionOnly),states=transition.admissibleOutcomes?.outcomes??[transition.nextState];
 if(!held.length||!states.every(s=>s&&held.every(e=>s.hand.some(h=>h.id===e.id&&h.cardId===e.cardId&&!h.projectionOnly))))return null;
 return {scope:'current-spell-sale-owned-refill',sourceEntityId:action.entityId,sourceCardId:action.cardId,
  soldEntityId:e.sold.entityId,expected:e,entityIds:held.map(e=>e.id),ownedContinuationEntityIds:held.map(e=>e.id),completeOutcomes:states.length};
}
function verify(action,before,after,options={}){
 const e=action.spellSaleExpected,p=before.spellSaleProof,q=after.spellSaleProof,side=action.spellSaleSideExpected?.action;
 if(!e||!side||!equal(p?.primary,e)||before.entity?.zone!=='HAND'||after.entity?.zone==='HAND'
  ||before.targetEntity?.id!==e.sold.entityId||before.targetEntity.zone!=='PLAY'||after.targetEntity?.zone==='PLAY'
  ||e.recipientRule!=='random-remaining-friendly'&&after.gold!==before.gold+e.sold.sellValue)return 'unobserved';
 if(e.recipientRule==='random-remaining-friendly')return verifyRandom(action,before,after,options);
 const delegated={...side},status=options.verifyActionEffect(delegated,p.sale,q.sale,options),
  recipient=q.recipient,
  transferred=!e.recipient||recipient?.cardId===e.recipient.cardId&&recipient.tags.CONTROLLER===e.context.playerId
   &&recipient.tags.ATK>=e.recipient.attack+e.sold.attack&&recipient.tags.HEALTH>=e.recipient.health+e.sold.health;
 if(e.forecastBoundary){
  const receipt={status:'unobserved',stage:'cast-and-sale',soldEntityId:e.sold.entityId,sellValue:e.sold.sellValue,
   castCost:0,castConfirmed:false,saleConfirmed:status==='confirmed',transferConfirmed:false,
   transferStatus:'unmodeled',transferReason:e.forecastBoundary,saleAction:delegated,actualGainConfirmed:false};
  action.spellSaleReceipt=receipt;
  if(status!=='confirmed'||!['avalanche-wounded-seller-transfer-health-unobserved',
   'avalanche-self-leftmost-sale-recipient-order-unobserved'].includes(e.forecastBoundary))return 'unobserved';
  const mark=p.castFrames?.watermark,closed=(q.castFrames?.frames??[]).filter(f=>f.frameId>mark?.frameSequence
   &&['PLAY','POWER'].includes(f.type)&&f.entityId===action.entityId&&f.cardId===action.cardId&&f.owner===e.context.playerId
   &&f.channel==='PowerTaskList'&&f.line>p.castUse.line&&f.completed===true
   &&f.completedAtSource?.channel==='PowerTaskList'&&f.completedAtSource.line<=q.castUse.line),
   within=(row,f)=>row.channel==='PowerTaskList'&&row.line>f.line&&row.line<=f.completedAtSource.line
    &&row.causes?.some(c=>c.frameId===f.frameId&&c.entityId===f.entityId&&c.cardId===f.cardId);
  const settled=closed.filter(f=>q.castFrames.bodies.some(b=>b.id===e.sold.entityId&&b.transitions.some(t=>t.cardId===e.sold.cardId
   &&t.from==='PLAY'&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(t.to)&&within(t,f)))
   &&q.castGold.some(r=>r.sequence>mark.sequence&&r.owner===e.context.playerId&&within(r,f)
    &&Number.isFinite(r.prev)&&Number.isFinite(r.value)&&(r.tag==='RESOURCES_USED'?r.value<r.prev:r.value>r.prev))),
   transitions=q.castUse.transitions.filter(t=>settled.some(f=>within(t,f)));
  if(!getHandKnownSpells().verifyHandUse(action,{context:e.context,sourceEntityId:action.entityId,sourceCardId:action.cardId},
   p.castUse,{...q.castUse,transitions},before,after))return 'unobserved';
  Object.assign(receipt,{status:'confirmed-input-prefix',castConfirmed:true});
  return 'confirmed';
 }
 action.spellSaleReceipt={status:status==='confirmed'&&transferred?'confirmed':'unobserved',soldEntityId:e.sold.entityId,
  sellValue:e.sold.sellValue,castCost:0,transferConfirmed:!!transferred,saleAction:delegated,actualGainConfirmed:status==='confirmed'&&transferred};
 return action.spellSaleReceipt.status;
}
function verifyRandom(action,before,after,options){
 const e=action.spellSaleExpected,p=before.spellSaleProof,q=after.spellSaleProof,side=action.spellSaleSideExpected.action,
  status=options.verifyActionEffect({...side},p.sale,q.sale,options),mark=p.castFrames?.watermark,
  within=(row,f)=>row.channel==='PowerTaskList'&&row.line>f.line&&row.line<=f.completedAtSource.line
   &&row.causes?.some(c=>c.frameId===f.frameId&&c.entityId===f.entityId&&c.cardId===f.cardId),
  closed=(q.castFrames?.frames??[]).filter(f=>f.frameId>mark?.frameSequence&&['PLAY','POWER'].includes(f.type)
   &&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===e.context.playerId
   &&f.channel==='PowerTaskList'&&f.line>p.castUse.line&&f.completed===true
   &&f.completedAtSource?.channel==='PowerTaskList'&&f.completedAtSource.line<=q.castUse.line),
  settled=closed.filter(f=>q.castFrames.bodies.some(b=>b.id===e.sold.entityId&&b.transitions.some(t=>t.cardId===e.sold.cardId
   &&t.from==='PLAY'&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(t.to)&&within(t,f)))
   &&q.castGold.some(r=>r.sequence>mark.sequence&&r.owner===e.context.playerId&&within(r,f)
    &&Number.isFinite(r.prev)&&Number.isFinite(r.value)&&(r.tag==='RESOURCES_USED'?r.value<r.prev:r.value>r.prev))),
  transitions=q.castUse.transitions.filter(t=>settled.some(f=>within(t,f))),
  castConfirmed=getHandKnownSpells().verifyHandUse(action,{context:e.context,sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId},
   p.castUse,{...q.castUse,transitions},before,after),
  afterRecipients=q.recipients??[],matching=e.forecastBoundary?[]:(p.transferWorlds??[]).filter(w=>
   w.board.length===afterRecipients.length&&w.board.every(a=>afterRecipients.some(b=>b.id===a.entityId&&b.cardId===a.cardId
    &&b.tags.CONTROLLER===e.context.playerId&&b.tags.ATK===a.attack&&b.tags.HEALTH===a.health))),
  forecastId=matching.length===1?matching[0].recipientEntityId:null,
  noRecipient=matching.length===1&&forecastId===null,
  newLayers=(q.transferLayers??[]).filter(m=>!(p.transferLayers??[]).some(old=>old.attachmentId===m.attachmentId)),
  layer=newLayers.length===1?newLayers[0]:null,
  linkedLayer=layer?.status==='bound'&&layer.sourceEntityId===e.sourceEntityId
   &&layer.line>p.castUse.line&&layer.line<=q.castUse.line,
  originalRecipient=linkedLayer&&e.recipients.find(r=>r.entityId===layer.recipientId),
  observedRecipient=originalRecipient&&afterRecipients.find(r=>r.id===layer.recipientId&&r.cardId===originalRecipient.cardId
   &&r.tags.CONTROLLER===e.context.playerId&&r.tags.ZONE==='PLAY'&&!r.tags.DORMANT),
  appliedLayerMatched=!!observedRecipient&&!!layer.applied&&settled.some(f=>within(layer.applied,f))
   &&observedRecipient.tags.ATK-originalRecipient.attack===layer.attack
   &&observedRecipient.tags.HEALTH-originalRecipient.health===layer.health,
  recipient=appliedLayerMatched?observedRecipient:afterRecipients.find(b=>b.id===forecastId),
  layerMatched=appliedLayerMatched||!!recipient&&linkedLayer&&layer.recipientId===recipient.id
   &&layer.attack===e.sold.attack&&layer.health===e.sold.health,
  statFrames=closed.filter(f=>settled.includes(f)||f.type==='POWER'&&f.targetId===recipient?.id
   &&settled.some(s=>s.completedAtSource.line<f.line)),
  statUpdatesLinked=!!recipient&&[['ATK',e.sold.attack],['HEALTH',e.sold.health]].every(([key,added])=>{
   if(added===0)return true;
   const proof=recipient.tagSources?.[key];
   return proof?.channel==='PowerTaskList'&&require('../data/current-visible-state').currentTag(recipient,key)
    &&statFrames.some(f=>proof.line>f.line&&proof.line<=f.completedAtSource.line);
  }),
  transferConfirmed=appliedLayerMatched||!e.forecastBoundary&&(newLayers.length?layerMatched:statUpdatesLinked||noRecipient),
  confirmed=status==='confirmed'&&castConfirmed&&transferConfirmed;
 action.spellSaleReceipt={status:confirmed?'confirmed':status==='confirmed'&&castConfirmed?'confirmed-input-prefix':'unobserved',
  sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,soldEntityId:e.sold.entityId,recipientEntityId:transferConfirmed?recipient?.id??null:null,
  ...(layerMatched?{transferAttachmentId:layer.attachmentId,
   transferred:{attack:layer.attack,health:layer.health}}:{}),
  ...(appliedLayerMatched?{transferEvidence:'closed-source-attachment-and-recipient',
   sourceStatsDifference:{attack:layer.attack-e.sold.attack,health:layer.health-e.sold.health}}:{}),
  sellValue:e.sold.sellValue,castCost:0,castConfirmed,saleConfirmed:status==='confirmed',transferConfirmed,
  transferStatus:noRecipient?'known-no-remaining-recipient':transferConfirmed?'confirmed':e.forecastBoundary?'unmodeled':'unobserved',
  ...(!transferConfirmed?{transferReason:e.forecastBoundary??(newLayers.length?'observed-transfer-attachment-mismatch'
   :recipient?'transfer-stat-updates-not-linked-to-source'
   :matching.length===0?'actual-transfer-outcome-not-matched':'random-recipient-not-uniquely-observed')}:{}),saleAction:{...side},actualGainConfirmed:confirmed&&!!recipient};
 return confirmed||action.spellSaleReceipt.status==='confirmed-input-prefix'?'confirmed':'unobserved';
}
module.exports={decorate,projectPrimary,transition,capture,validateAction,verify,ownedRefillSource};
