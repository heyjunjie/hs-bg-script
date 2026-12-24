'use strict';

const {isDeepStrictEqual:equal}=require('node:util'),runtime=require('./spell-runtime-context'),
 current=require('../data/current-visible-state'),activity=require('../data/current-activity'),repeat=require('./battlecry-repeat'),
 refresh=require('./refresh-quote'),upgrade=require('./upgrade-refund'),discount=require('./hero-damage-discount'),
 twister=require('./random-refresh-shop'),quality=require('./gem-quality-battlecry'),
 bounty=require('./bounty-supply'),payout=require('./activation-spell-payout'),
 resource=require('./battlecry-resource'),triple=require('./triple-reward'),chest=require('./spend-chest');
const {RESOURCE_SUPPLIER_IDS}=require('./end-turn-strategy');
const {isGem,copyRequests,arrivalSource}=require('../data/blood-gem-family');
const catalog=require('../data/card-catalog.json').records;
const {cloneSharingLive}=require('./state-semantics');
const spellResourceApplies=cardId=>RESOURCE_SUPPLIER_IDS.has(cardId)&&cardId!=='BG34_633'&&cardId!=='BG34_633_G';
const spellType=type=>type==='SPELL'||type==='BATTLEGROUND_SPELL';
function srDefinitionBound(cardId,card){
 const printed=catalog[cardId];
 return !!printed&&spellType(printed.printed.type)&&card?.id===cardId&&card.dbfId===printed.identity.dbfId
  &&card.set==='Battlegrounds'&&card.text===(printed.printed.templateText??printed.printed.text);
}
const spellResourceModel={
 applies:spellResourceApplies,
 inspect:(ctx,target,cardFor,{count,sourceEntityId})=>{
  const hand=ctx.hand||[],handMax=ctx.handMax,res=resource.supplier(ctx,target,cardFor),context=runtime.stamp(ctx);
  const random=res?.resourceType==='TAVERN_SPELL',fixed=res?.cardId&&srDefinitionBound(res.cardId,cardFor(res.cardId));
  if(!context||(!random&&!fixed)||!res.count||!Number.isSafeInteger(count)||count<1
   ||!Number.isSafeInteger(handMax)||hand.length>handMax||!hand.some(row=>row.id===sourceEntityId))return null;
  const primaryRequested=res.count*count,gem=isGem(res.cardId),
   bloodGemCopies=gem?copyRequests(ctx,cardFor,primaryRequested):null;
  if(gem&&!bloodGemCopies)return null;
  const requested=primaryRequested+(bloodGemCopies?.additionalRequested??0),arrivals=Math.min(requested,handMax-hand.length+1);
  return {context,mode:random?'surging-scales-tavern-spell':'surging-scales-fixed-spell',
   sourceEntityId,targetEntityId:target.id,targetCardId:target.cardId,
   generationSourceEntityId:target.id,owner:ctx.playerId,handMax,handBefore:hand.map(payout.handRow).sort((a,b)=>a.id-b.id),
   ...(random?{resourceType:res.resourceType,poolCardIds:res.poolCardIds,selection:res.selection}
    :{resourceType:'KNOWN_SPELL',generatedCardId:res.cardId}),
   ...(bloodGemCopies?{bloodGemCopies}:{}),arrivals,requested};
 },
 capture:(state,cardFor)=>{
  const inventory=payout.captureArrivalInventory(state);
  return {...inventory,hand:inventory.hand.map(row=>{
   const card=cardFor(row.cardId);
   return {...row,definitionBound:srDefinitionBound(row.cardId,card),tavernDefinition:card?.spellSchool==='TAVERN'};
  })};
 },
 verify:(expected,before,after,{root,matchEffectCause})=>{
  if(!before||!after||before.handMax!==expected.handMax||after.handMax!==expected.handMax
   ||root.entityId!==expected.sourceEntityId)return false;
  const handCards=inventory=>inventory.hand.map(e=>({...payout.handRow(e),creator:e.tags.CREATOR})),counts=new Map(),
   copy=expected.bloodGemCopies,limits=copy&&new Map([[expected.generationSourceEntityId,copy.primaryRequested],
    ...copy.sources.map(source=>[source.entityId,copy.primaryRequested*source.additionalPerGem])]);
  const acceptCard=(row,entity)=>{
   if(entity?.definitionBound!==true||!spellType(row.cardType)||!(expected.generatedCardId
    ?row.cardId===expected.generatedCardId:entity.tavernDefinition&&expected.poolCardIds.includes(row.cardId)))return false;
   for(const event of entity.zoneTransitions||[]){
    if(event.to!=='HAND'||event.cardId!==row.cardId)continue;
    const cause=matchEffectCause(event),source=cause&&arrivalSource(expected,event,row.creator,cause);
    if(!source)continue;
    const next=(counts.get(source)||0)+1;
    if(limits&&next>limits.get(source))continue;
    counts.set(source,next);
    return true;
   }
   return false;
  };
  return payout.verifyArrivals(expected,before,after,{handCards:handCards(before)},{handCards:handCards(after)},{
   removedEntityId:root.entityId,
   acceptCard,creatorIds:copy?[...limits.keys()]:undefined,
  });
 },
 pending:(ctx,expected,cardFor)=>{
  if(!equal(expected.context,runtime.stamp(ctx))||ctx.handMax!==expected.handMax)return 0;
  const family=expected.generatedCardId?'fixed-battlecry-spell':'tavern-spell';
  const materialized=(ctx.hand||[]).filter(row=>(row.cardId??null)===(expected.generatedCardId??null)
   &&row.generated===true&&row.projectionOnly===true
   &&row.resourceFamily===family&&row.resourceSourceId===expected.generationSourceEntityId
   &&row.sdkArrivalCallbacksApplied===true&&row.tags.CONTROLLER===expected.owner
   &&row.tags.ZONE==='HAND'&&spellType(row.tags.CARDTYPE));
  const retained=(ctx.hand||[]).filter(row=>!materialized.includes(row)).map(payout.handRow).sort((a,b)=>a.id-b.id);
  if(materialized.length!==expected.arrivals||!equal(retained,expected.handBefore.filter(row=>row.id!==expected.sourceEntityId)))return 0;
  const target=ctx.board?.find(row=>row.id===expected.targetEntityId&&row.cardId===expected.targetCardId),
   res=resource.supplier(ctx,target,cardFor);
  const sameResource=expected.generatedCardId
   ?res?.cardId===expected.generatedCardId&&srDefinitionBound(res.cardId,cardFor(res.cardId))
   :res?.resourceType==='TAVERN_SPELL'&&equal(res.poolCardIds,expected.poolCardIds)&&equal(res.selection,expected.selection);
  const copy=expected.bloodGemCopies;
  return sameResource&&(!copy||equal(copyRequests(ctx,cardFor,copy.primaryRequested),copy))?materialized.length:0;
 },
};

const couponModel={
 applies:cardId=>discount.doomsayerCards.has(cardId),
 capture:discount.captureCoupon,
 inspect:(ctx,target,cardFor,{replays})=>discount.battlecryDiscount(ctx,{kind:'play',entityId:target.id,cardId:target.cardId},cardFor,{zone:'PLAY',replays}),
 verify:(expected,before,after,{matchEffectCause,context})=>{
  const effect={...expected,context,targetEntityId:expected.entityId};
  if(!equal(before?.context,context)||!equal(after?.context,context))return discount.couponReceipt(effect);
  return discount.couponReceipt(effect,before,after,matchEffectCause,{amountFrame:'targetFrameId'});
 },
};

const twisterModel={
 applies:cardId=>twister.BATTLECRY_IDS.has(cardId),
 capture:twister.captureInstallation,
 inspect:(_ctx,target,cardFor,{count})=>{
  const primary=twister.trigger(target,cardFor);
  return primary&&{targetEntityId:primary.sourceEntityId,targetCardId:primary.cardId,primary,futureApplications:primary.repeats*count};
 },
 verify:(expected,before,after,{matchEffectCause,context})=>{
  const matchingContext=equal(before?.context,context)&&equal(after?.context,context);
  return twister.installationReceipt(expected,before,after,matchingContext?matchEffectCause:null);
 },
};

const gemQualityModel={
 applies:cardId=>quality.IDS.has(cardId),
 inspect:(ctx,target,cardFor,{replays})=>quality.inspect(ctx,target,cardFor,{zone:'PLAY',replays}),
 capture:(state,cardFor)=>quality.captureQuality(state,cardFor),
 verify:(expected,before,after,{root,targetFrames,ownerEntityId})=>{
  if(!quality.verifyCounterChange(expected,before,after))return false;
  const targets=new Set(targetFrames.map(frame=>frame.frameId));
  const changes=root.surgingScalesChanges.filter(row=>row.kind==='gem-quality'&&row.entityId===ownerEntityId
   &&row.line>root.line&&row.line<=root.completedAtSource.line
   &&(row.leafFrameId===root.frameId||targets.has(row.targetFrameId)));
  for(const axis of ['attack','health']){
   let bonus=expected.before[axis]-1;
   for(const row of changes.filter(change=>change.axis===axis)){
    if(row.prev!==bonus||!Number.isSafeInteger(row.value)||row.value<bonus)return false;
    bonus=row.value;
   }
   if(bonus!==expected.after[axis]-1)return false;
  }
  return true;
 },
};

const bountyModel={
 applies:cardId=>bounty.IDS.has(cardId),
 inspect:(ctx,target,cardFor,{count})=>{
  const handMax=ctx.handMax,hand=ctx.hand||[],golden=target.cardId==='BG33_821_G';
  if(!bounty.definitionBound(target.cardId,cardFor)||!require('../data/current-script-slots').unused(target,1)
   ||[target.tags.CARDTEXT,target.cardText].some(text=>text!=null&&text!==cardFor(target.cardId).text)
   ||!Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(handMax)||handMax<1
   ||!hand.length||hand.length>handMax)return null;
  const requested=(golden?2:1)*count,arrivals=Math.min(requested,handMax-hand.length+1);
  return {sourceEntityId:target.id,sourceCardId:target.cardId,owner:ctx.playerId,requested,arrivals,burned:requested-arrivals,
   handMax,handBefore:hand.map(payout.handRow).sort((a,b)=>a.id-b.id)};
 },
 capture:(state,_action,cardFor)=>{
  const inventory=payout.captureArrivalInventory(state);
  return {...inventory,hand:inventory.hand.map(e=>({...e,bountyBound:bounty.bountyBound(e,cardFor)}))};
 },
 verify:(expected,before,after,{root,matchEffectCause})=>{
  if(!before||!after||before.handMax!==expected.handMax||after.handMax!==expected.handMax)return false;
  const handCards=inventory=>inventory.hand.map(e=>({...payout.handRow(e),creator:e.tags.CREATOR}));
  return payout.verifyArrivals(expected,before,after,{handCards:handCards(before)},{handCards:handCards(after)},{
   removedEntityId:root.entityId,
   acceptCard:(row,entity)=>{
    const tag=entity?.tagSources?.BACON_BOUNTY;
    return entity?.bountyBound&&['SPELL','BATTLEGROUND_SPELL'].includes(row.cardType)
     &&current.currentTag(entity,'BACON_BOUNTY')&&tag?.channel==='PowerTaskList'&&tag.line>before.watermark&&tag.line<=after.watermark
     &&entity.zoneTransitions?.some(event=>event.to==='HAND'&&event.cardId===row.cardId&&matchEffectCause(event));
   },
  });
 },
};

const minionResourceModel={
 inspect:(ctx,target,cardFor,{count,sourceEntityId})=>{
  const binding=resource.nativeEndTurnBinding(ctx,target.id,cardFor),hand=ctx.hand||[],handMax=ctx.handMax;
  if(!binding||!hand.some(row=>row.id===sourceEntityId)||!Number.isSafeInteger(handMax)||hand.length>handMax)return null;
  const requested=binding.requestedPerTrigger*count,arrivals=Math.min(requested,handMax-hand.length+1);
  return {context:binding.context,owner:binding.owner,sourceEntityId:binding.sourceEntityId,sourceCardId:binding.sourceCardId,
   heroCardId:binding.heroCardId,poolCardIds:binding.poolCardIds,handMax,handBefore:hand.map(payout.handRow).sort((a,b)=>a.id-b.id),
   requested,arrivals};
 },
 capture:(state,cardFor)=>{
  const inventory=payout.captureArrivalInventory(state),generatedAcquisition=triple.captureGeneratedAcquisition(state,cardFor),
   definitions=new Set(generatedAcquisition.rows.filter(row=>row.definitionBound).map(row=>row.id));
  return {...inventory,context:runtime.observedStamp(state),generatedAcquisition,
   hand:inventory.hand.map(row=>({...row,definitionBound:definitions.has(row.id)}))};
 },
 verify:(expected,before,after,{root,matchEffectCause,action})=>{
  if(!equal(before?.context,expected.context)||!equal(after?.context,expected.context)
   ||before.handMax!==expected.handMax||after.handMax!==expected.handMax)return null;
  const captureView=inventory=>({handCards:inventory.hand.map(row=>({...payout.handRow(row),creator:row.tags.CREATOR}))}),
   capturedBefore=captureView(before),capturedAfter=captureView(after),old=new Set(before.existingIds),
   acceptCard=(row,raw)=>raw?.definitionBound===true&&row.cardType==='MINION'&&expected.poolCardIds.includes(row.cardId),
   acceptance={removedEntityId:root.entityId,creatorIds:[expected.sourceEntityId]};
  if(payout.verifyArrivals(expected,before,after,capturedBefore,capturedAfter,{...acceptance,
   acceptCard:(row,raw)=>acceptCard(row,raw)&&raw.zoneTransitions?.some(event=>
    event.cardId===row.cardId&&event.to==='HAND'&&matchEffectCause(event))})){
   const incomingIds=capturedAfter.handCards.filter(row=>!old.has(row.id)).map(row=>row.id);
   return {status:'confirmed',generatedCount:incomingIds.length,incomingIds};
  }
  const merge=triple.verifyGeneratedAcquisition(expected,before,after,capturedBefore,capturedAfter,{...acceptance,
   acceptCard,receiptAction:action,matchEffectCause:event=>matchEffectCause(event)?root:null});
  if(!merge.confirmed)return null;
  const {generatedCount,incomingIds,goldenIds,consumedIds}=merge;
  return {status:'confirmed',generatedCount,incomingIds,goldenIds,consumedIds};
 },
};

const chestModel={
 applies:cardId=>chest.BATTLECRIES.has(cardId),
 inspect:(ctx,target,cardFor,{replays,sourceEntityId})=>{
  const primaryBattlecry=chest.inspectBattlecry(ctx,target,cardFor,{zone:'PLAY',replays});
  if(!primaryBattlecry||!ctx.hand.some(card=>card.id===sourceEntityId))return null;
  const owned=ctx.hand.filter(card=>card.cardId===chest.CHEST),
   chestBefore=owned.length?chest.currentChest(owned[0],ctx,cardFor):null;
  if(owned.length>1||owned.length&&!chestBefore)return null;
  const handBefore=ctx.hand.map(payout.handRow).sort((a,b)=>a.id-b.id),
   handAfterBase=handBefore.filter(row=>row.id!==sourceEntityId),
   sequence=require('./chest-sequence').run({initialChest:chestBefore,handSize:handAfterBase.length,handMax:ctx.handMax,
    triggers:primaryBattlecry.count,advance:primaryBattlecry.advance});
  if(sequence.status!=='bound')return null;
  const {operation,arrivals,oldOpened,chestAfter,newChestRemaining,finalCount,finalResources}=sequence;
  return {context:runtime.stamp(ctx),owner:ctx.playerId,sourceEntityId:target.id,sourceCardId:target.cardId,handMax:ctx.handMax,
   handBefore,handAfterBase,chestBefore,primaryBattlecry,sources:[],sequence,operation,arrivals,oldOpened,chestAfter,
   newChestRemaining,finalCount,finalResources};
 },
 capture:(state,cardFor)=>chest.captureSequence(state,cardFor),
 verify:(expected,before,after,{root,targetIds,matchEffectCause})=>{
  if(!equal(before?.context,expected.context)||!equal(after?.context,expected.context))return false;
  const transition=(row,accept)=>{
   for(const event of row.zoneTransitions||[]){
    if(event.cardId!==row.cardId||!accept(event))continue;
    const found=matchEffectCause(event);
    if(found)return {...found,line:event.line};
   }
   return null;
  };
  const attribution={
   arrival:row=>transition(row,event=>event.to==='HAND'),
   departure:row=>transition(row,event=>event.from==='HAND'&&event.to!=='HAND'),
   countdown:(row,prior,remaining)=>{
    for(const event of root.surgingScalesChanges){
     if(event.kind!=='chest-countdown'||event.entityId!==row.id||event.line<=root.line||event.line>root.completedAtSource.line
      ||!targetIds.has(event.targetFrameId))continue;
     if(event.prev!==prior||!Number.isSafeInteger(event.value)||event.value>=prior||event.value<1)return false;
     prior=event.value;
    }
    return prior===remaining;
   },
  };
  return chest.verifySequence(expected,before,after,{attribution});
 },
};

const schema='surging-scales/v1',integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
const spendZones=new Set(['GRAVEYARD','REMOVEDFROMGAME','SETASIDE']);
const scalesRule=cid=>{
 const rule=require('../data/effects').HAND_KNOWN_SPELL_BINDINGS[cid];
 return rule?.kind==='surging-scales'?rule:null;
};

function upgradeQuote(ctx){
 const cost=ctx&&upgrade.quoteCost(ctx),button=ctx?.upgradeEntity;
 return integer(cost)?{entityId:id(button),cardId:button.cardId,owner:ctx.playerId,tier:ctx.tier,cost}:null;
}

function inspect(ctx,action,cardFor){
 const context=runtime.stamp(ctx),rule=scalesRule(action.cardId);
 if(!context||!rule||action.kind!=='play')return null;
 const spell=ctx.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),definition=cardFor(action.cardId),
  target=ctx.board.find(e=>id(e)===action.target),targetCard=target&&cardFor(target.cardId);
 if(!current.visible(spell,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})||spell.tags.CONTROLLER!==ctx.playerId
  ||spell.tags.COST!==rule.cost||!current.currentTag(spell,'COST')||definition?.id!==spell.cardId
  ||definition.dbfId!==rule.dbfId||definition.set!==rule.set||definition.type!==rule.type||definition.cost!==rule.cost
  ||definition.spellSchool!=='SPELLCRAFT'||definition.text!==rule.text
  ||[spell.tags.CARDTEXT,spell.cardText].some(text=>text!=null&&text!==rule.text)
  ||!current.visible(target,{zones:['PLAY']})||target.tags.CONTROLLER!==ctx.playerId
  ||activity.read(target,'SILENCED').value!==false||activity.read(target,'DORMANT').value!==false
  ||!targetCard?.mechanics?.includes('BATTLECRY'))return null;
 const replays=rule.replays,binding=repeat.battlecryRepeats(ctx,cardFor,{replays,source:target});
 if(binding.status!=='known')return null;
 const historyBefore=require('./global-info-state').select(ctx)?.BattlecriesTriggeredThisGame??null,
  scars=require('./battlecry-history-model').currentBattleScarsBinding(ctx,cardFor)?.sources??[],
  income=require('./deferred-gold-primary'),targetAction={kind:'play',entityId:id(target),cardId:target.cardId},
  scheduled=income.RULES[target.cardId]?.kind==='battlecry'&&income.source(ctx,targetAction,cardFor,{zone:'PLAY',replays}),
  cards={getCard:cardFor},free=Object.hasOwn(refresh.FREE_REFRESH_BATTLECRIES,target.cardId)
   &&refresh.inspectBattlecryGrant(ctx,targetAction,cards,{zone:'PLAY',requireCounter:false}),
  cut=Object.hasOwn(upgrade.DISCOUNTS,target.cardId)&&upgrade.inspectBattlecryDiscount(ctx,target,cards,{zone:'PLAY',replays}),
  gemTarget=gemQualityModel.applies(target.cardId),
  gemQuality=gemTarget?gemQualityModel.inspect(ctx,target,cardFor,{replays}):null,
  couponTarget=couponModel.applies(target.cardId),coupon=couponTarget?couponModel.inspect(ctx,target,cardFor,{replays}):null,
  bountyTarget=bountyModel.applies(target.cardId),bountyRes=bountyTarget?bountyModel.inspect(ctx,target,cardFor,{count:binding.count}):null,
  chestTarget=chestModel.applies(target.cardId),
  chestRes=chestTarget?chestModel.inspect(ctx,target,cardFor,{replays,sourceEntityId:id(spell)}):null,
  twisterTarget=twisterModel.applies(target.cardId),
  twisterRes=twisterTarget?twisterModel.inspect(ctx,target,cardFor,{count:binding.count}):null,
  minionTarget=['BG34_633','BG34_633_G'].includes(target.cardId),
  spellTarget=spellResourceModel.applies(target.cardId),
  resourceInput={count:binding.count,sourceEntityId:id(spell)},
  minionResource=minionTarget?minionResourceModel.inspect(ctx,target,cardFor,resourceInput):null,
  spellResource=spellTarget?spellResourceModel.inspect(ctx,target,cardFor,resourceInput):null;
 if(free&&free.status!=='known'||cut&&cut.status!=='known'||gemTarget&&!gemQuality||couponTarget&&!coupon
  ||bountyTarget&&!bountyRes||chestTarget&&!chestRes||twisterTarget&&!twisterRes
  ||minionTarget&&!minionResource||spellTarget&&!spellResource)return null;
 return {schema,context,sourceEntityId:id(spell),sourceCardId:spell.cardId,targetEntityId:id(target),targetCardId:target.cardId,
  replays,count:binding.count,repeatSources:binding.sources,consumed:binding.consumed,historyBefore,scars,
  ...(free?{freeRefresh:{before:free.expected.before,gain:free.expected.amount*binding.count}}:{}),
  ...(cut?{upgradeDiscount:{quote:upgradeQuote(ctx),reduction:cut.source.amount*cut.source.count}}:{}),
  ...(gemQuality?{gemQuality}:{}),
  ...(coupon?{coupon}:{}),
  ...(bountyRes?{bounty:bountyRes}:{}),
  ...(chestRes?{chest:chestRes}:{}),
  ...(twisterRes?{twister:twisterRes}:{}),
  ...(minionResource?{minionResource}:{}),
  ...(spellResource?{spellResource}:{}),
  ...(scheduled?.status==='bound'?{scheduledIncome:{amount:scheduled.amount,bankBefore:scheduled.bankBefore?.nextTurnGold??null}}:{})};
}

function validateAction(state,action,cardFor){
 const e=action.surgingScalesExpected,ctx=runtime.fromState(state,cardFor);
 return e?.schema===schema&&!!ctx&&equal(e,inspect(ctx,action,cardFor));
}

function capture(state,action,cardFor,entity){
 const e=action.surgingScalesExpected,ctx=runtime.fromState(state,cardFor),context=runtime.observedStamp(state),
  ledger=state.parser.lifeResourceLedger(),source=state.entities.get(e.sourceEntityId),owner=state.humanPlayer?.(),
  scars=e.scars.map(s=>{
   const unit=ctx?.board.find(u=>id(u)===s.carrierEntityId),raw=state.entities.get(s.carrierEntityId);
   return {binding:unit&&require('./spell-siphon').currentBattleScars(unit,context?.playerId,cardFor),
    statLines:['ATK','HEALTH'].map(tag=>raw?.tagSources?.[tag]?.channel==='PowerTaskList'?raw.tagSources[tag].line:null)};
  });
 return {context,line:state.parser.lineNumber,streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
  frameSequence:ledger.frameSequence,sourceZone:source?.tags?.ZONE,expected:ctx&&source?.tags.ZONE==='HAND'?inspect(ctx,action,cardFor):null,
  ownerEntityId:owner?.entityId,history:ctx&&require('./global-info-state').select(ctx)?.BattlecriesTriggeredThisGame,
  departures:structuredClone(source?.zoneTransitions??[]),frames:structuredClone(ledger.identityFrames.filter(f=>
   f.surgingScalesChanges&&f.entityId===e.sourceEntityId||f.surgingScalesPlayFrameId&&f.entityId===e.targetEntityId)),
  modifiers:[...e.repeatSources,...e.consumed].map(s=>{
   const row=entity(s.entityId),raw=state.entities.get(s.entityId);
   return row&&{...row,dormant:!!raw?.tags.DORMANT,cardText:raw?.tags.CARDTEXT??null};
  }),scars,
  ...(e.freeRefresh?{freeRefresh:require('./health-cost').observeFreeRefreshCounter(state)}:{}),
  ...(e.upgradeDiscount?{upgradeQuote:upgradeQuote(ctx)}:{}),
  ...(e.gemQuality?{gemQuality:gemQualityModel.capture(state,cardFor)}:{}),
  ...(e.coupon?{coupon:couponModel.capture(state)}:{}),
  ...(e.bounty?{bounty:bountyModel.capture(state,action,cardFor)}:{}),
  ...(e.chest?{chest:chestModel.capture(state,cardFor)}:{}),
  ...(e.twister?{twister:twisterModel.capture(state)}:{}),
  ...(e.minionResource?{minionResource:minionResourceModel.capture(state,cardFor)}:{}),
  ...(e.spellResource?{spellResource:spellResourceModel.capture(state,cardFor)}:{}),
  ...(e.scheduledIncome?{bank:ctx?.scheduledGold?.nextTurnGold,
   incomeEvents:structuredClone(ledger.events.filter(r=>r.entityId===owner?.entityId&&r.tag==='BACON_PLAYER_EXTRA_GOLD_NEXT_TURN'))}:{})};
}

function observedChange(rows,before,after,amount){
 let value=before??rows[0]?.prev;
 if(!rows.length||!integer(value)||!integer(after))return false;
 for(const row of rows){
  if(row.prev!==value||!integer(row.value)||(amount<0?row.value>value:row.value<value))return false;
  value=row.value;
 }
 return value===after&&value===(before??rows[0].prev)+amount;
}

function replayEffectMatcher(root,targetFrames,expected){
 const targets=new Map(targetFrames.map(frame=>[frame.frameId,frame]));
 return event=>{
  if(event.channel!=='PowerTaskList'||!(event.line>root.line&&event.line<=root.completedAtSource.line)
   ||!event.causes?.some(frame=>frame.frameId===root.frameId&&frame.channel==='PowerTaskList'))return null;
  const target=event.causes.findLast(frame=>{
   const closed=targets.get(frame.frameId);
   return closed&&frame.channel==='PowerTaskList'&&frame.entityId===expected.targetEntityId
    &&frame.cardId===expected.targetCardId&&frame.owner===expected.context.playerId
    &&frame.line<=event.line&&event.line<=closed.completedAtSource.line;
  });
  return target?{actorFrameId:root.frameId,targetFrameId:target.frameId}:null;
 };
}

function verify(action,before,after){
 const e=action.surgingScalesExpected,p=before?.surgingScalesProof,q=after?.surgingScalesProof;
 if(e?.schema!==schema||action.kind!=='play'||action.entityId!==e.sourceEntityId||action.cardId!==e.sourceCardId
  ||action.target!==e.targetEntityId||!equal(p?.expected,e)||!equal(p.context,e.context)||!equal(q?.context,e.context)
  ||p.lost||q.lost||p.streamId!==q.streamId||p.epoch!==q.epoch||q.line<=p.line
  ||p.ownerEntityId!==q.ownerEntityId||p.sourceZone!=='HAND'||!spendZones.has(q.sourceZone))return false;
 const frameClosed=f=>f.frameId>p.frameSequence&&f.channel==='PowerTaskList'&&f.completed===true
  &&f.line>p.line&&f.completedAtSource?.line<=q.line&&f.owner===e.context.playerId;
 const root=q.frames.find(f=>frameClosed(f)&&f.type==='PLAY'&&f.entityId===e.sourceEntityId
  &&f.cardId===e.sourceCardId&&f.targetId===e.targetEntityId);
 if(!root||!q.departures.some(z=>z.cardId===e.sourceCardId&&z.from==='HAND'&&z.channel==='PowerTaskList'
  &&z.causes?.some(f=>f.frameId===root.frameId)&&z.line>root.line&&z.line<=root.completedAtSource.line))return false;
 const targetFrames=q.frames.filter(f=>f.surgingScalesPlayFrameId===root.frameId&&frameClosed(f)
  &&f.entityId===e.targetEntityId&&f.cardId===e.targetCardId&&['POWER','TRIGGER'].includes(f.type)
  &&[null,'BATTLECRY'].includes(f.triggerKeyword));
 if(!targetFrames.length||!repeat.verifyRepeatSources(e,p.modifiers,q.modifiers,e.context.playerId,{replays:e.replays}))return false;
 const withinRoot=line=>line>root.line&&line<=root.completedAtSource.line,
  targetIds=new Set(targetFrames.map(f=>f.frameId)),
  matchEffectCause=replayEffectMatcher(root,targetFrames,e),
  fromReplay=r=>withinRoot(r.line)&&(r.leafFrameId===root.frameId||targetIds.has(r.targetFrameId)),
  counterRows=root.surgingScalesChanges.filter(r=>r.kind==='history'&&r.entityId===p.ownerEntityId&&fromReplay(r)),
  historyConfirmed=observedChange(counterRows,e.historyBefore,q.history,e.count);
 if(!historyConfirmed&&(counterRows.length||e.scars.length||targetFrames.filter(f=>f.triggerKeyword==='BATTLECRY').length!==e.count))return false;
 const scars=[];
 for(const [i,mark] of e.scars.entries()){
  const a=p.scars[i],b=q.scars[i],now=b?.binding,gain=mark.multiplier*e.count,
   markRows=root.surgingScalesChanges.filter(r=>r.kind==='scars'&&r.entityId===mark.enchantmentEntityId
    &&r.cardId===mark.enchantmentCardId&&withinRoot(r.line));
  if(!equal(a?.binding,mark)||!now||['enchantmentEntityId','enchantmentCardId','carrierEntityId','carrierCardId','zone','multiplier']
   .some(k=>now[k]!==mark[k])||!observedChange(markRows,mark.counterBefore,now.counterBefore,e.count)
   ||!b.statLines.every(withinRoot)||now.attackBefore-mark.attackBefore<gain||now.healthBefore-mark.healthBefore<gain)return false;
  scars.push({enchantmentEntityId:mark.enchantmentEntityId,carrierEntityId:mark.carrierEntityId,counterBefore:mark.counterBefore,
   counterAfter:now.counterBefore,giftAttack:gain,giftHealth:gain});
 }
 const scheduled=e.scheduledIncome;
 if(scheduled){
  const income=q.incomeEvents.filter(r=>withinRoot(r.line)&&r.channel==='PowerTaskList'
   &&r.causes?.some(f=>f.frameId===root.frameId));
  if(!observedChange(income,scheduled.bankBefore,q.bank,scheduled.amount))return false;
 }
 let freeRefresh,upgradeDiscount;
 if(e.freeRefresh){
  const a=p.freeRefresh,b=q.freeRefresh,free=e.freeRefresh,
   legacyDefault=a?.basis==='player-default'&&a.entityId===p.ownerEntityId&&a.count===0;
  if(!a||!b||a.owner!==e.context.playerId||b.owner!==a.owner||b.entityId!==a.entityId||a.count!==free.before
   ||(legacyDefault?b.basis!=='player-tag':a.basis!==b.basis))return false;
  const rows=root.surgingScalesChanges.filter(r=>r.kind==='free-refresh'&&r.entityId===a.entityId&&fromReplay(r));
  if((legacyDefault||a.defaultZero===true&&a.count===0)&&rows[0]?.prev===null)rows[0]={...rows[0],prev:0};
  if(!observedChange(rows,a.count,b.count,free.gain))return false;
  freeRefresh={entityId:a.entityId,basis:b.basis,before:a.count,after:b.count,gained:free.gain};
 }
 if(e.upgradeDiscount){
  const {quote,reduction}=e.upgradeDiscount,next=q.upgradeQuote;
  if(!quote||!next||!equal(p.upgradeQuote,quote)||['entityId','cardId','owner','tier'].some(k=>next[k]!==quote[k]))return false;
  const applied=Math.min(quote.cost,reduction),rows=root.surgingScalesChanges.filter(r=>r.kind==='upgrade-cost'
   &&r.entityId===quote.entityId&&r.cardId===quote.cardId&&fromReplay(r));
  if(applied||rows.length){if(!observedChange(rows,quote.cost,next.cost,-applied))return false;}
  else if(next.cost!==quote.cost)return false;
  upgradeDiscount={entityId:quote.entityId,tier:quote.tier,before:quote.cost,after:next.cost,reduction:applied};
 }
 if(e.gemQuality&&!gemQualityModel.verify(e.gemQuality,p.gemQuality,q.gemQuality,
  {root,targetFrames,ownerEntityId:p.ownerEntityId}))return false;
 if(e.bounty&&!bountyModel.verify(e.bounty,p.bounty,q.bounty,{root,matchEffectCause}))return false;
 if(e.chest&&!chestModel.verify(e.chest,p.chest,q.chest,{root,targetIds,matchEffectCause}))return false;
 const minionResource=e.minionResource?minionResourceModel.verify(
  e.minionResource,p.minionResource,q.minionResource,{root,matchEffectCause,action}):null;
 if(e.minionResource&&!minionResource||e.spellResource&&!spellResourceModel.verify(
  e.spellResource,p.spellResource,q.spellResource,{root,matchEffectCause}))return false;
 const coupon=e.coupon?couponModel.verify(e.coupon,p.coupon,q.coupon,{matchEffectCause,context:e.context}):null;
 const twisterRes=e.twister?twisterModel.verify(e.twister,p.twister,q.twister,
  {matchEffectCause,context:e.context}):null;
 const settled=(!e.coupon||coupon?.fullEffectConfirmed===true)&&(!e.twister||twisterRes?.currentPrefixConfirmed===true);
 action.surgingScalesReceipt={status:twisterRes?.status??(settled?'confirmed':coupon?.status??'unobserved'),
  sourceEntityId:e.sourceEntityId,targetEntityId:e.targetEntityId,
  playFrameId:root.frameId,targetFrameIds:[...targetIds],observedTriggers:e.count,
  ...(historyConfirmed?{historyAfter:q.history}:{}),scars,
  ...(freeRefresh?{freeRefresh}:{}),...(upgradeDiscount?{upgradeDiscount}:{}),
  ...(e.gemQuality?{gemQuality:{before:e.gemQuality.before,after:e.gemQuality.after}}:{}),
  ...(coupon?{coupon}:{}),
  ...(twisterRes?{twister:twisterRes}:{}),
  ...(minionResource?{minionResource}:{}),
  ...(e.spellResource?{spellResource:{requested:e.spellResource.requested,arrivals:e.spellResource.arrivals,
   ...(e.spellResource.generatedCardId?{generatedCardId:e.spellResource.generatedCardId}:{})}}:{}),
  ...(e.bounty?{bounty:{requested:e.bounty.requested,arrivals:e.bounty.arrivals,capacityLimited:e.bounty.burned}}:{}),
  ...(e.chest?{chest:{opened:e.chest.sequence.events.filter(row=>row.kind==='open').length,
   remaining:e.chest.chestAfter??e.chest.newChestRemaining,knownArrivals:e.chest.finalCount}}:{}),
  ...(scheduled?{nextTurnGoldScheduled:scheduled.amount,futureIncomeConfirmed:false}:{}),trainingLabel:false};
 return settled;
}

const scalesProjectedFields=[
 'board','hand','shop','trinkets','globalInfo','globalInfoKnownFields','deity','undeadPlayerBonus','bloodGemStats',
 'shopRaceBuffs','questEntities','questRewardEntities','demonBaitInventory','scheduledGold',
 'freeRefreshCount','upgradeEntity','gold','health','rawHealth','armor','flags','transitionEvents',
];

function buildCandidates({action,entity,ctx,brain,durationMs,prospective,forecastBudget,diagnose}){
 if(prospective)return [];
 const sdk=require('./sdk-end-turn'),cardFor=id=>brain.card(id),candidates=[];
 for(const target of action.target==null?action.targets||[]:[action.target]){
  const input={...action,cardId:entity.cardId,target,spellSource:'ordinary',
   reason:'触发当前友方随从的战吼，结算后按实际到账继续'};
  const cache=new WeakMap();
  const at=node=>{
   if(cache.has(node))return cache.get(node);
   const expected=inspect(node,input,cardFor);
   if(!expected)return null;
   const parent=node.hand.find(e=>e.id===entity.id);
   const result=sdk.enumerate(node,entity.id,{forecastBudget,completeTransitionOwnsState:true,completeTransition:(draft,random)=>{
    draft.hand=draft.hand.filter(e=>e.id!==entity.id);
    return sdk.projectSurgingScales(draft,parent,{cards:brain.cards,targetId:target,random});
   }});
   if(result.status!=='enumerated'){
    if(node===ctx)diagnose(result.reason||'surging-scales-replay-unmodeled');
    return null;
   }
   const bound={action:{...input,surgingScalesExpected:expected},worlds:result.worlds};
   cache.set(node,bound);
   return bound;
  };
  const initial=at(ctx);
  if(!initial)continue;
  const applyWorld=(draft,world,expected)=>{
   for(const field of scalesProjectedFields){
    if(Object.hasOwn(world.draft,field))draft[field]=cloneSharingLive(world.draft[field]);
   }
   draft.transitionEvents=[...(draft.transitionEvents||[]),...(world.events||[]).map((event,index)=>({
    ...event,sourceId:String(entity.id),targetId:String(event.targetId??target),
    effectId:`surging-scales:${index}:${event.kind??event.trigger??'battlecry'}`,phase:'recruit',
    lifetime:event.lifetime??'permanent',uncertainty:'represented-world',
    benefit:(event.attack??0)+(event.health??0),
   }))];
   const bounty=expected.bounty;
   if(bounty?.arrivals>0)draft.flags={...draft.flags,bountyPayoutObservationRequired:{expected:{
    ...bounty,context:expected.context,mode:'native-replay-arrivals',
    handAfterBase:bounty.handBefore.filter(e=>e.id!==entity.id),
   }}};
   if(expected.chest)draft.flags={...draft.flags,chestPayoutObservationRequired:{expected:{
    ...expected.chest,context:expected.context,mode:'native-replay-arrivals',
   }}};
   if(expected.spellResource)draft.flags={...draft.flags,
    knownSpellPayoutObservationRequired:{expected:expected.spellResource}};
   return true;
  };
  const candidate={action:initial.action,handEntity:entity.id,cost:0,durationMs,utility:0,terminal:true,
   modelBoundary:'surging-scales-replayed-effects-require-observation',
   actionForState:node=>at(node)?.action,validate:node=>!!at(node),
   apply:(draft,node)=>{
    const bound=at(node);
    return !!bound&&(bound.worlds.length!==1||applyWorld(draft,bound.worlds[0],bound.action.surgingScalesExpected));
   },
   boundedOutcomesFor:(node,{transition})=>{
    const bound=at(node);
    if(!bound||bound.worlds.length<2)return null;
    return {scope:'admissible-not-probabilistic',expectedCount:bound.worlds.length,
     outcomeAt:i=>transition({...candidate,action:bound.action,
      apply:draft=>applyWorld(draft,bound.worlds[i],bound.action.surgingScalesExpected)}).nextState};
   }};
  candidates.push(candidate);
 }
 return candidates;
}

module.exports={isCard:cid=>!!scalesRule(cid),inspect,validateAction,capture,verify,buildCandidates,spellResource:spellResourceModel};
