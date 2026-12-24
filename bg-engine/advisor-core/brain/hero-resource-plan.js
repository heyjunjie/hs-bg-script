'use strict';
const _modUtil = require('node:util');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqEconomyInvestment = () => require('./economy-investment');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqActivationRandomResource = () => require('./activation-random-resource');
const _reqDarkDiscovery = () => require('./dark-discovery');
const _reqHandKnownSpells = () => require('./hand-known-spells');
const _reqValueLedger = () => require('./value-ledger');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqTripleReward = () => require('./triple-reward');
const _reqActivationSpellPayout = () => require('./activation-spell-payout');
const _reqActions = () => require('../actions');
const powerActivity=require('../data/current-hero-power');
const {effectProfile}=require('../data/effects');
// Sorting value for unresolved automatic casts. Actual effects settle in the log.
const randomSpellCastOpportunity=amount=>Number.isFinite(amount)&&amount>=0 ? .3*amount : null;
function sourceOf(state,id){const raw=state.entities.get(id);return raw&&(state.currentEntity?.(raw)||raw);}
function projectPiratePowerDiscount(node,draft,action,cards){
 if(action.kind!=='buy')return;
 const bought=node.shop.find(e=>e.id===action.entityId);
 if(bought?.tags?.CARDTYPE!=='MINION')return;
 const powers=(node.heroPowers||[]).filter(e=>e.cardId==='TB_BaconShop_HP_072'&&e.tags?.HERO_POWER_DEACTIVATED!==1
  &&e.tags?.CONTROLLER===node.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='HERO_POWER');
 if(!powers.length)return;
 const types=require('../data/current-effective-races').read(bought,node,id=>cards.getCard(id,false));
 if(types&&!types.races.some(r=>r==='PIRATE'||r==='ALL'))return;
 draft.heroPowers=(draft.heroPowers||[]).map(power=>{
  const source=powers.find(e=>(e.id??e.entityId)===(power.id??power.entityId)&&e.cardId===power.cardId);
  if(!source)return power;
  const tags={...power.tags},cost=source.tags.COST;
  if(types&&_reqDataCurrentVisibleState().currentTag(source,'COST')&&Number.isSafeInteger(cost)&&cost>=0)
   tags.COST=Math.max(0,cost-1);
  else delete tags.COST;
  return {...power,tags};
 });
}
const spellDiscountPrior=(coin,useful)=>coin?.85:useful?.52:.08;
function spellDiscountBinding(ctx,source,cards,useful){
 const profile=source&&effectProfile(source.cardId,cards),t=source?.tags||{},cost=t.COST??profile?.resources?.gold;
 if(source?.cardId!=='BG31_HERO_006p'||profile?.executionReady===false||profile?.effect?.kind!=='discount-next-tavern-spell'
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='HERO_POWER'||t.EXHAUSTED===1||powerActivity.disabled(source)===true
  ||!Number.isSafeInteger(cost)||cost<0||!Number.isFinite(ctx.gold)||ctx.gold<cost)return null;
 const shop=(ctx.shop||[]).filter(e=>e.tags?.CARDTYPE==='BATTLEGROUND_SPELL').map(e=>({id:e.id,cardId:e.cardId,cost:e.tags.COST})).sort((a,b)=>a.id-b.id);
 const coin=shop.some(e=>e.cardId==='BG28_810'&&e.cost===1);
 return {sourceEntityId:source.id,sourceCardId:source.cardId,cost,useful:useful===true,shop,
  value:spellDiscountPrior(coin,useful===true),pendingCount:0,currentGoldGain:0,actualGainConfirmed:false};
}
function spellDiscountActionValid(state,action,cardFor){
 const me=state.humanPlayer?.(),bot=state.botPlayer?.(),expected=action.spellDiscountExpected;
 const ctx={playerId:me?.playerId,gold:state.snapshot?.()?.me?.gold,
  shop:[...state.entities.values()].filter(e=>e.tags?.ZONE==='PLAY'&&e.tags.CONTROLLER===bot?.playerId).map(e=>sourceOf(state,e.id))};
 const binding=spellDiscountBinding(ctx,sourceOf(state,action.entityId),{getCard:cardFor},expected?.useful);
 return !!expected&&!!binding&&_modUtil.isDeepStrictEqual(binding,expected);
}
function spellDiscountPendingBound(ctx,e,cards){
 const binding=spellDiscountBinding({...ctx,gold:ctx.gold+e.cost},e.source,cards,e.useful);
 return !!binding&&ctx.flags?.spellDiscountUsed?.[e.sourceEntityId]===true
  &&Object.keys(binding).every(k=>_modUtil.isDeepStrictEqual(binding[k],e[k]));
}
function randomGoldPrior(gold){return Number.isFinite(gold)?Math.max(.05,.55-.12*Math.max(0,gold-6)):null;}
function randomGoldBinding(ctx,source,cards){
 const profile=source&&effectProfile(source.cardId,cards),t=source?.tags||{},cost=t.COST??profile?.resources?.gold,
  stamp=_reqSpellRuntimeContext().stamp(ctx);
 if(!stamp||source?.cardId!=='BG28_HERO_400p'||profile?.executionReady===false||profile?.effect?.kind!=='random-gold'
  ||!(ctx.heroPowers||[]).some(e=>(e.id??e.entityId)===source.id&&e.cardId===source.cardId&&e.used!==true)
  ||profile.effect.min!==1||profile.effect.max!==6||profile.effect.cooldown!=='rolled-amount-turns'
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='HERO_POWER'||t.EXHAUSTED===1||powerActivity.disabled(source)===true
  ||!Number.isSafeInteger(cost)||cost<0||!Number.isFinite(ctx.gold)||ctx.gold<cost)return null;
 return {...stamp,sourceEntityId:source.id,sourceCardId:source.cardId,cost,goldBefore:ctx.gold,
  value:randomGoldPrior(ctx.gold),min:1,max:6,pendingCount:0,currentGoldGain:0,actualGainConfirmed:false};
}
function randomGoldActionValid(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),source=sourceOf(state,action.entityId);
 const expected=ctx&&randomGoldBinding(ctx,source,{getCard:cardFor});
 return !!expected&&_modUtil.isDeepStrictEqual(expected,action.randomGoldExpected);
}
function randomGoldPendingBound(ctx,e,cards){
 const expected=randomGoldBinding({...ctx,gold:ctx.gold+e.cost},e.source,cards);
 return !!expected&&ctx.flags?.randomGoldUsed?.[e.sourceEntityId]===true
  &&Object.keys(expected).every(k=>_modUtil.isDeepStrictEqual(expected[k],e[k]));
}
const refreshPriors=Object.freeze({'refresh-tavern-to-previous-opponent':.32,'refresh-tavern-to-spells':.32,'refresh-with-higher-tier-minions':.33});
const stockKinds=new Set(['steal-whole-tavern','steal-random-tavern-minion-double-health','take-tavern-minion-as-two-two','deferred-hand-card']);
function currentShopBinding(ctx){return ctx.shop.map(e=>({id:e.id,cardId:e.cardId,tags:Object.fromEntries([
 'CONTROLLER','ZONE','ZONE_POSITION','CARDTYPE','COST','FROZEN','TECH_LEVEL','ATK','HEALTH','PREMIUM',
 'TAUNT','DIVINE_SHIELD','REBORN','WINDFURY','VENOMOUS','POISONOUS','CARDRACE',
 ].filter(k=>e.tags[k]!=null).map(k=>[k,e.tags[k]]))})).sort((a,b)=>a.id-b.id);}
function heroStockPrior(kind,count,targetValue,{round=null}={}){
 if(kind==='deferred-hand-card')return Number.isFinite(targetValue)&&Number.isFinite(round)
  ?Math.max(0,Math.min(1.2,.35+.16*targetValue))*require('./passive-power-choice').delayDiscount(round,2):null;
 return kind==='steal-whole-tavern'?Math.min(2,.35*count):kind==='steal-random-tavern-minion-double-health'?.55
  :kind==='take-tavern-minion-as-two-two'&&Number.isFinite(targetValue)?Math.max(0,Math.min(1.2,.2+.16*targetValue)):null;
}
function heroStockBinding(ctx,source,cards,target=null,targetValue=null){
 const profile=source&&effectProfile(source.cardId,cards),t=source?.tags||{},cost=t.COST??profile?.resources?.gold,
  context=_reqSpellRuntimeContext().stamp(ctx),kind=profile?.effect?.kind;
 if(!context||!stockKinds.has(kind)||profile?.executionReady===false
  ||!(ctx.heroPowers||[]).some(e=>(e.id??e.entityId)===source.id&&e.cardId===source.cardId&&e.used!==true)
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='HERO_POWER'||t.EXHAUSTED===1||powerActivity.disabled(source)===true
  ||!Number.isSafeInteger(cost)||cost<0||!Number.isFinite(ctx.gold)||ctx.gold<cost
  ||!Number.isSafeInteger(ctx.handMax)||ctx.handMax<1||!Array.isArray(ctx.hand)||!Array.isArray(ctx.shop))return null;
 const deferred=kind==='deferred-hand-card',definition=deferred&&cards.getCard(source.cardId,false);
 if(deferred&&(source.cardId!=='TB_BaconShop_HP_068'||definition?.dbfId!==61919||definition.type!=='Hero_power'
  ||definition.set!=='Battlegrounds'||definition.text!=='选择酒馆中的一张牌锁入你的手牌，2回合后解锁。'
  ||profile.effect.unlockAfterTurns!==2||t.CARDTEXT!=null&&t.CARDTEXT!==definition.text))return null;
 const chosen=ctx.shop.find(e=>e.id===target&&(deferred?['MINION','SPELL','BATTLEGROUND_SPELL'].includes(e.tags?.CARDTYPE):e.tags?.CARDTYPE==='MINION')),
  targeted=deferred||kind==='take-tavern-minion-as-two-two',count=kind==='steal-whole-tavern'?ctx.shop.length:1,
  initialCapacityCount=Math.min(count,Math.max(0,ctx.handMax-ctx.hand.length)),capacityLimited=kind==='steal-whole-tavern'&&initialCapacityCount<count;
 if(!count||!initialCapacityCount
  ||targeted&&!chosen
  ||!targeted&&target!=null
  ||kind==='steal-random-tavern-minion-double-health'&&!ctx.shop.some(e=>e.tags?.CARDTYPE==='MINION'))return null;
 const value=heroStockPrior(kind,initialCapacityCount,targetValue,{round:ctx.round??Math.ceil(ctx.turn/2)});if(value==null)return null;
 return {...context,sourceEntityId:source.id,sourceCardId:source.cardId,cost,goldBefore:ctx.gold,resourceKind:kind,
  target,targetValue:targeted?targetValue:null,shop:currentShopBinding(ctx),
  ...(deferred?{unlockAfterTurns:2,scope:'locked-stock-transfer-only; unlock requires observed fresh options'}:{}),
  heroCardId:ctx.heroCardId??null,
  handBefore:ctx.hand.map(e=>({id:e.id,cardId:e.cardId,cardType:e.tags.CARDTYPE,controller:e.tags.CONTROLLER,zone:e.tags.ZONE})).sort((a,b)=>a.id-b.id),
  handCount:ctx.hand.length,handMax:ctx.handMax,value,pendingCount:count,
  ...(capacityLimited?{requestedCount:count,initialCapacityCount,capacityLimited:true,
   scope:'partial capacity; actual transfer order, merges and overflow require observation'}:{}),
  currentGoldGain:0,actualGainConfirmed:false};
}
function heroStockActionValid(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),e=action.heroStockExpected,
  expected=ctx&&heroStockBinding(ctx,sourceOf(state,action.entityId),{getCard:cardFor},action.target,e?.targetValue);
 return !!expected&&_modUtil.isDeepStrictEqual(expected,e);
}
function heroStockPendingBound(ctx,e,cards){
 const expected=heroStockBinding({...ctx,gold:ctx.gold+e.cost},e.source,cards,e.target,e.targetValue);
 return !!expected&&ctx.flags?.heroStockUsed?.[e.sourceEntityId]===true
  &&Object.keys(expected).every(k=>_modUtil.isDeepStrictEqual(expected[k],e[k]));
}
function captureHeroStock(state,action,cardFor){
 const source=sourceOf(state,action.entityId),deferred=action.heroStockExpected?.resourceKind==='deferred-hand-card';
 return {context:_reqSpellRuntimeContext().observedStamp(state),watermark:state.parser?.lineNumber,
  existingIds:[...state.entities.keys()],generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor),
  ...(deferred?{lockUse:{paidUse:_reqActivationSpellPayout().capturePaidUse(state,action),
   attachments:state.enchantmentsOn(action.target).filter(mark=>mark.cardId==='TB_BaconShop_HP_068e3')}}:{}),
  ...(action.heroStockExpected?.capacityLimited?{stockUse:_reqActivationSpellPayout().capturePaidUse(state,action),
   stockRows:action.heroStockExpected.shop.map(row=>state.entities.get(row.id)).filter(Boolean)
    .map(row=>({id:row.id,cardId:row.cardId,tags:structuredClone(row.tags),zoneTransitions:structuredClone(row.zoneTransitions||[])}))}:{}),
  uses:source?.tags.HEROPOWER_ACTIVATIONS_THIS_TURN,
  exhausted:source?.tags.EXHAUSTED};
}
function observedStockLock(expected,before,after){
 const a=before?.lockUse?.paidUse,b=after?.lockUse?.paidUse;
 if(!a||!b||a.lost||b.lost||a.mark.streamId!==b.mark.streamId||a.mark.epoch!==b.mark.epoch
  ||a.playerEntityId!==b.playerEntityId)return null;
 const payments=b.payments.filter(event=>event.sequence>a.mark.sequence&&event.entityId===a.playerEntityId
  &&event.owner===expected.playerId&&event.channel==='PowerTaskList'&&event.taskBound&&event.primary
  &&event.line>before.watermark&&Number.isSafeInteger(event.prev)&&event.value-event.prev===expected.cost);
 if(payments.length!==1)return null;
 const {sourceWindow,causes}=payments[0],frame=causes.at(-1);
 if(!frame||!['PLAY','POWER'].includes(frame.type)||frame.entityId!==expected.sourceEntityId
  ||frame.cardId!==expected.sourceCardId||!sourceWindow?.completed||sourceWindow.frameId!==frame.frameId
  ||sourceWindow.endLine>after.watermark)return null;
 const marks=after.lockUse.attachments.filter(mark=>!before.existingIds.includes(mark.entityId)
  &&mark.sourceTags?.CONTROLLER===expected.playerId&&mark.sourceTags.ZONE==='PLAY'
  &&mark.sourceTags.ATTACHED===expected.target&&mark.sourceTags.CREATOR===expected.sourceEntityId
  &&mark.sourceTags.CREATOR_DBID===61919&&mark.sourceTags.TAG_SCRIPT_DATA_NUM_1===expected.unlockAfterTurns
  &&['ATTACHED','CREATOR','TAG_SCRIPT_DATA_NUM_1'].every(key=>{
   const tag=mark.tagSources?.[key];return tag?.channel==='PowerTaskList'&&tag.line>frame.line&&tag.line<=sourceWindow.endLine;
  }));
 return marks.length===1?{markerEntityId:marks[0].entityId,frameId:frame.frameId,turns:expected.unlockAfterTurns}:null;
}
function verifyHeroStock(action,before,after){
 const e=action.heroStockExpected,a=before?.heroStockProof,b=after?.heroStockProof,
  same=_modUtil.isDeepStrictEqual,stamp=_reqSpellRuntimeContext().stamp,
  deferred=e?.resourceKind==='deferred-hand-card'&&e.cost>0,lock=deferred?observedStockLock(e,a,b):null,
  acknowledged=deferred?!!lock:Number.isSafeInteger(a?.uses)&&a.uses>=0&&b?.uses===a.uses+1||a?.exhausted===0&&b?.exhausted===1;
 if(!e||!a?.context||!same(stamp(e),a.context)||!same(a.context,b?.context)
  ||[before?.entity,after?.entity].some(row=>!row||row.id!==e.sourceEntityId||row.cardId!==e.sourceCardId
    ||row.controller!==e.playerId||row.zone!=='PLAY'||row.cardType!=='HERO_POWER')
  ||before.entity.cost!==e.cost||before.gold!==e.goldBefore||after.gold!==before.gold-e.cost||!acknowledged)return 'unobserved';
 const oldIds=new Set((before.handCards||[]).map(row=>row.id)),
  arrivals=(after.handCards||[]).filter(row=>!oldIds.has(row.id)),whole=e.resourceKind==='steal-whole-tavern',
  eligible=e.shop.filter(row=>whole||(e.resourceKind==='deferred-hand-card'||row.tags.CARDTYPE==='MINION')&&(e.target==null||row.id===e.target)),
  received=eligible.filter(row=>arrivals.some(next=>next.id===row.id&&next.cardId===row.cardId));
 if(whole&&e.capacityLimited)return verifyPartialHeroStock(action,before,after,eligible,received);
 if(received.length!==e.pendingCount){
  if(e.resourceKind==='deferred-hand-card')return 'unobserved';
  // Reuse causal ordinary -> consumed copies -> earned golden receipts.
  // Spells taken alongside them use the existing direct transfer contract.
  const spells=eligible.filter(row=>row.tags.CARDTYPE!=='MINION'),minions=eligible.filter(row=>row.tags.CARDTYPE==='MINION');
  if(spells.length&&_reqHandKnownSpells().verifyShopTransfer({owner:e.playerId,shopOwner:spells[0].tags.CONTROLLER,
    rows:spells.map(row=>({entityId:row.id,cardId:row.cardId}))},before,after)!=='confirmed')return 'unobserved';
  const mergeAfter=spells.length?{...after,handCards:after.handCards.filter(row=>!spells.some(s=>s.id===row.id))}:after,
   count=whole?minions.length:e.pendingCount,
   merge=_reqTripleReward().verifyGeneratedAcquisition({...e,owner:e.playerId,requested:count,arrivals:count},a,b,before,mergeAfter,
   {creatorIds:[e.sourceEntityId],receiptAction:action,stockSources:minions,acceptCard:row=>minions.some(s=>s.id===row.id&&s.cardId===row.cardId)});
  if(!merge.confirmed)return 'unobserved';
  if(!whole){const row=eligible.find(row=>merge.incomingIds.includes(row.id)),next=b.generatedAcquisition.rows.find(next=>next.id===row?.id);
   if(!row||e.resourceKind==='take-tavern-minion-as-two-two'&&(next?.tags.ATK!==2||next?.tags.HEALTH!==2)
     ||e.resourceKind==='steal-random-tavern-minion-double-health'&&next?.tags.HEALTH!==row.tags.HEALTH*2)return 'unobserved';
  }
  return 'confirmed';
 }
 const transfer={owner:e.playerId,shopOwner:eligible[0]?.tags.CONTROLLER,rows:received.map(row=>({entityId:row.id,cardId:row.cardId}))};
 if(_reqHandKnownSpells().verifyShopTransfer(transfer,before,after,{whole})!=='confirmed')return 'unobserved';
 if(lock)action.heroStockReceipt={status:'confirmed',scope:'locked-stock-transfer',entityId:e.target,...lock,unlockObserved:false};
 if(!whole){const row=received[0],next=arrivals.find(next=>next.id===row.id);
  if(e.resourceKind!=='deferred-hand-card'&&next.cardType!=='MINION'||e.resourceKind==='take-tavern-minion-as-two-two'&&(next.attack!==2||next.health!==2)
    ||e.resourceKind==='steal-random-tavern-minion-double-health'&&(!Number.isSafeInteger(row.tags.HEALTH)||next.health!==row.tags.HEALTH*2))return 'unobserved';
 }
 return 'confirmed';
}
// Limited room is an opportunity, not a predicted transfer order. A source
// receipt closes only after every original shop entity has an observed fate.
function verifyPartialHeroStock(action,before,after,eligible,received){
 const e=action.heroStockExpected,p=before.heroStockProof,q=after.heroStockProof,a=p.stockUse,b=q.stockUse;
 if(!a||!b||a.lost||b.lost||a.mark.streamId!==b.mark.streamId||a.mark.epoch!==b.mark.epoch
  ||q.watermark<=p.watermark)return 'unobserved';
 const rows=new Map(q.stockRows.map(r=>[r.id,r])),cause=(row,zone)=>(row?.zoneTransitions||[]).find(z=>z.cardId===row.cardId
  &&z.to===zone&&z.channel==='PowerTaskList'&&z.line>p.watermark&&z.line<=q.watermark
  &&z.causes?.some(f=>f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===e.playerId
   &&['POWER','TRIGGER'].includes(f.type)&&f.channel==='PowerTaskList'&&f.line>p.watermark&&f.line<=z.line
   &&Number.isSafeInteger(f.frameId)&&!b.openFrameIds.includes(f.frameId))),
  transfer=_reqHandKnownSpells().verifyShopTransfer,
  direct=received.filter(r=>cause(rows.get(r.id),'HAND')&&transfer({owner:e.playerId,shopOwner:r.tags.CONTROLLER,
   rows:[{entityId:r.id,cardId:r.cardId}]},before,after)==='confirmed'),
  spells=direct.filter(r=>r.tags.CARDTYPE!=='MINION'),minions=eligible.filter(r=>r.tags.CARDTYPE==='MINION'),
  merged=minions.length?_reqTripleReward().verifyGeneratedAcquisition({...e,owner:e.playerId,
   requested:minions.length,arrivals:0},p,q,before,{...after,handCards:after.handCards.filter(r=>!spells.some(s=>s.id===r.id))},
   {creatorIds:[e.sourceEntityId],stockSources:minions,acceptCard:r=>minions.some(s=>s.id===r.id&&s.cardId===r.cardId)}):null,
  incoming=new Set([...direct.map(r=>r.id),...(merged?.confirmed?merged.incomingIds.filter(id=>cause(rows.get(id),'HAND')):[])]),
  burned=eligible.filter(r=>{const now=rows.get(r.id);return !incoming.has(r.id)&&now?.cardId===r.cardId
   &&['GRAVEYARD','REMOVEDFROMGAME'].includes(now.tags.ZONE)&&cause(now,now.tags.ZONE);}),
  unresolved=eligible.filter(r=>!incoming.has(r.id)&&!burned.some(s=>s.id===r.id)),
  complete=unresolved.length===0;
 action.heroStockReceipt={status:complete?'confirmed':'partial',sourceEntityId:e.sourceEntityId,
  requestedCount:e.requestedCount,initialCapacityCount:e.initialCapacityCount,
  receivedEntityIds:[...incoming],receivedCount:incoming.size,burnedEntityIds:burned.map(r=>r.id),
  burned:complete?burned.length:null,unresolvedEntityIds:unresolved.map(r=>r.id),
  actualGainConfirmed:incoming.size>0,settlementConfirmed:complete,
  ...(merged?.confirmed?{goldenIds:merged.goldenIds,consumedIds:merged.consumedIds}:{}),
  scope:'observed original shop transfers, causal merges and source-bound overflow; no presumed order'};
 if(complete&&merged?.confirmed)action.generatedAcquisitionReceipt={...merged,status:'confirmed',
  burned:burned.filter(r=>r.tags.CARDTYPE==='MINION').length};
 return complete?'confirmed':'unobserved';
}
// The option ends at the observed next power. Mutation outcomes remain fresh decisions.
const zergUnlockStages=Object.freeze({
 BG31_HERO_811p:Object.freeze({dbfId:120362,fromTier:1,tier:2,next:'BG31_HERO_811p2',nextDbfId:120363}),
 BG31_HERO_811p2:Object.freeze({dbfId:120363,fromTier:2,tier:3,next:'BG31_HERO_811p3',nextDbfId:120364}),
});
function zergUnlockPrior(cost){return Math.max(.1,.85-.12*cost);}
function zergUnlockBinding(ctx,source,cards){
 const stage=zergUnlockStages[source?.cardId],context=_reqSpellRuntimeContext().stamp(ctx),
  profile=source&&effectProfile(source.cardId,cards),t=source?.tags||{},cost=t.COST,
  records=_modDataCardCatalog.records,definition=source&&cards.getCard(source.cardId,false),
  next=stage&&cards.getCard(stage.next,false),fixed=records[source?.cardId],nextFixed=stage&&records[stage.next],id=source?.id??source?.entityId;
 if(!stage||!context||profile?.executionReady===false||profile?.effect?.kind!=='unlock-zerg-tier'||profile.effect.tier!==stage.tier
  ||definition?.dbfId!==stage.dbfId||definition.type!=='Hero_power'||definition.set!=='Battlegrounds'
  ||definition.text!==fixed.printed.templateText||next?.dbfId!==stage.nextDbfId||next.type!=='Hero_power'
  ||next.text!==nextFixed.printed.templateText
  ||!(ctx.heroPowers||[]).some(e=>(e.id??e.entityId)===id&&e.cardId===source.cardId&&e.used!==true)
  ||source.used===true||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='HERO_POWER'
  ||t.EXHAUSTED===1||powerActivity.disabled(source)===true
  ||!_reqDataCurrentVisibleState().currentTag(source,'COST')
  ||!Number.isSafeInteger(cost)||cost<0||!Number.isFinite(ctx.gold)||ctx.gold<cost)return null;
 return {...context,sourceEntityId:id,sourceCardId:source.cardId,sourceDbfId:stage.dbfId,cost,goldBefore:ctx.gold,
  fromTier:stage.fromTier,unlockedTier:stage.tier,nextPowerCardId:stage.next,nextPowerDbfId:stage.nextDbfId,
  value:zergUnlockPrior(cost),pendingCount:0,currentGoldGain:0,actualGainConfirmed:false,scope:'zerg-tier-unlock-only'};
}
function zergUnlockActionValid(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),binding=ctx&&zergUnlockBinding(ctx,sourceOf(state,action.entityId),{getCard:cardFor});
 return action.kind==='heroPower'&&action.target==null&&!(action.targets||[]).length
  &&!!binding&&_modUtil.isDeepStrictEqual(binding,action.zergUnlockExpected);
}
function captureZergUnlock(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),source=sourceOf(state,action.entityId),
  rows=[...state.entities.values()].map(e=>sourceOf(state,e.id)).filter(e=>e.id===action.entityId
   ||e.tags?.CONTROLLER===ctx?.playerId&&e.tags.CARDTYPE==='HERO_POWER');
 return {context:_reqSpellRuntimeContext().observedStamp(state),watermark:state.parser?.lineNumber,
  binding:ctx&&zergUnlockBinding(ctx,source,{getCard:cardFor}),
  identity:require('../life-resource-events').captureIdentityFrames(state,rows.map(e=>({id:e.id,cardId:e.cardId,
   tags:structuredClone(e.tags),ownershipCurrent:['CONTROLLER','ZONE','CARDTYPE'].every(k=>_reqDataCurrentVisibleState().currentTag(e,k)),
   zergUnlockChanges:structuredClone(e.zergUnlockChanges||[])}))),
  paidUse:_reqActivationSpellPayout().capturePaidUse(state,action)};
}
function verifyZergUnlock(action,before,after){
 const e=action.zergUnlockExpected,p=before?.zergUnlockProof,q=after?.zergUnlockProof,
  same=_modUtil.isDeepStrictEqual,stamp=_reqSpellRuntimeContext().stamp,
  a=p?.identity,b=q?.identity,stage=zergUnlockStages[action.cardId];
 if(!e||!stage||action.kind!=='heroPower'||action.target!=null||(action.targets||[]).length
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||e.unlockedTier!==stage.tier||e.nextPowerCardId!==stage.next||!same(e,p?.binding)
  ||!same(stamp(e),p.context)||!same(p.context,q?.context)||!a||!b||a.lost||b.lost
  ||a.watermark.streamId!==b.watermark.streamId||a.watermark.epoch!==b.watermark.epoch
  ||before.gold!==e.goldBefore||after.gold!==before.gold-e.cost)return false;
 const roots=b.frames.filter(f=>f.frameId>a.watermark.frameSequence&&f.entityId===e.sourceEntityId
  &&f.cardId===e.sourceCardId&&f.owner===e.playerId&&['POWER','PLAY'].includes(f.type)
  &&f.channel==='PowerTaskList'&&f.completed&&f.line>p.watermark&&f.completedAtSource?.line<=q.watermark);
 for(const root of roots){
  const end=root.completedAtSource.line,owned=b.bodies.filter(r=>r.cardId===e.nextPowerCardId
    &&r.ownershipCurrent&&r.tags.CONTROLLER===e.playerId&&r.tags.ZONE==='PLAY'&&r.tags.CARDTYPE==='HERO_POWER'),
   next=owned.find(r=>r.id===e.sourceEntityId&&r.zergUnlockChanges.some(c=>c.frameId===root.frameId
     &&c.sourceEntityId===e.sourceEntityId&&c.sourceCardId===e.sourceCardId&&c.owner===e.playerId
     &&c.from===e.sourceCardId&&c.to===e.nextPowerCardId&&c.line>root.line&&c.line<end)
    ||!a.entityIds.includes(r.id)&&r.creationIdentity.creator===e.sourceEntityId&&r.creationIdentity.creatorCurrent
     &&r.created?.channel==='PowerTaskList'&&r.created.line>root.line&&r.created.line<end
     &&r.transitions.some(z=>z.to==='PLAY'&&z.channel==='PowerTaskList'&&z.line>root.line&&z.line<end
      &&z.causes?.some(f=>f.frameId===root.frameId&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId)));
  if(!next)continue;
  if(e.cost>0&&(!_reqActivationSpellPayout().verifyPaidUse({...e,owner:e.playerId},p,q)
   ||!q.paidUse.payments.some(r=>r.sequence>p.paidUse.mark.sequence&&r.causes?.at(-1)?.frameId===root.frameId)))continue;
  action.zergUnlockReceipt={status:'confirmed',scope:'zerg-tier-unlock-only',sourceEntityId:e.sourceEntityId,
   sourceCardId:e.sourceCardId,nextPowerEntityId:next.id,nextPowerCardId:next.cardId,
   fromTier:e.fromTier,unlockedTier:e.unlockedTier,cost:e.cost,sourceFrameId:root.frameId,
   currentGoldGain:0,actualGainConfirmed:false};
  return true;
 }
 return false;
}
function zergUnlockPendingBound(ctx,e,cards){
 const expected=e.expected,binding=expected&&zergUnlockBinding({...ctx,gold:ctx.gold+expected.cost},e.source,cards);
 return !!binding&&_modUtil.isDeepStrictEqual(binding,expected)
  &&e.value===zergUnlockPrior(expected.cost)&&e.pendingCount===0&&e.scope==='zerg-tier-unlock-only';
}
function heroRefreshCost(source,cards,profile=source&&effectProfile(source.cardId,cards)){
 const cost=source?.tags?.COST??profile?.resources?.gold;
 if(cost!=null)return cost;
 const card=cards?.getCard?.(source?.cardId,false);
 return source?.cardId==='BG34_HERO_001p'&&card?.dbfId===126538&&card.cost===0
  &&source.tagSnapshot?.complete===true&&source.tagSnapshot.channel==='PowerTaskList'
  &&_reqDataCurrentVisibleState().visible(source,{types:['HERO_POWER'],zones:['PLAY']})?0:null;
}
function heroRefreshBinding(ctx,source,cards){
 const profile=source&&effectProfile(source.cardId,cards),t=source?.tags||{},cost=heroRefreshCost(source,cards,profile),
  stamp=_reqSpellRuntimeContext().stamp(ctx),kind=profile?.effect?.kind,value=refreshPriors[kind];
 if(!stamp||value==null||profile?.executionReady===false||profile?.targetType!=='none'
  ||!(ctx.heroPowers||[]).some(e=>(e.id??e.entityId)===source.id&&e.cardId===source.cardId&&e.used!==true)
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='HERO_POWER'||t.EXHAUSTED===1||powerActivity.disabled(source)===true
  ||!Number.isSafeInteger(cost)||cost<0||!Number.isFinite(ctx.gold)||ctx.gold<cost||!Array.isArray(ctx.shop))return null;
 return {...stamp,sourceEntityId:source.id,sourceCardId:source.cardId,cost,goldBefore:ctx.gold,refreshKind:kind,value,
  shop:currentShopBinding(ctx),
  pendingCount:0,currentGoldGain:0,actualGainConfirmed:false};
}
function heroRefreshActionValid(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),source=sourceOf(state,action.entityId);
 const expected=ctx&&heroRefreshBinding(ctx,source,{getCard:cardFor});
 return !!expected&&_modUtil.isDeepStrictEqual(expected,action.heroRefreshExpected);
}
function heroRefreshPendingBound(ctx,e,cards){
 const expected=heroRefreshBinding({...ctx,gold:ctx.gold+e.cost},e.source,cards);
 return !!expected&&ctx.flags?.heroRefreshUsed?.[e.sourceEntityId]===true
  &&Object.keys(expected).every(k=>_modUtil.isDeepStrictEqual(expected[k],e[k]));
}
function discoverPrior(kind,tier){
 if(kind==='discover-current-tier-minion')return Number.isInteger(tier)&&tier>=1&&tier<=7 ? .4+.18*tier : null;
 return {'discover-buddy':.7,'discover-magnetic-mech':.5,'discover-dragon':.5,
  'discover-opponent-original':.65,'discover-last-combat-death':.65,
  'discover-current-tribe-minion':.65,'remove-for-lower-tier-discover':.62}[kind]??null;
}
function lockedDiscoveryPrior(ctx,tier){
 const round=Number.isInteger(ctx?.round)?ctx.round:Math.ceil(ctx?.turn/2);
 return _reqEconomyInvestment().investmentWindow({...ctx,round})>0
  ?discoverPrior('discover-current-tier-minion',tier)/2:0;
}
function randomShopBuffPrior(ctx,attack,health){
 if(![attack,health].every(n=>Number.isSafeInteger(n)&&n>=0)||attack+health<=0
  ||!Number.isFinite(ctx?.health)||ctx.health<=0)return 0;
 const survivalWeight=ctx.health<=10?.2:ctx.health<=20?.5:1;
 return Math.min(.8,(attack+health)*.015)*survivalWeight;
}
function randomShopBuffIncrement(ctx,attack,health,count=1){
 const current=(ctx.shopRaceBuffs?.entries||[]).filter(e=>e.effectKind==='random-refresh-shop-stats'
  &&e.status==='observed-effect'&&e.gameId===ctx.gameId&&e.playerId===ctx.playerId);
 if(current.length!==1)return count*randomShopBuffPrior(ctx,attack,health);
 const mark=current[0];
 return randomShopBuffPrior(ctx,mark.attack+attack*count,mark.health+health*count)
  -randomShopBuffPrior(ctx,mark.attack,mark.health);
}
const handResourceOptions={
 'generate-lantern-light':{value:.38,count:1},
 'generate-random-tavern-spell':{value:.38,count:1},
 'generate-pirate':{value:.42,count:1},
 'generate-coupled-random-minions':{value:.5,count:2},
 'generate-blood-gems':{value:.48,count:2},
 'find-third-copy':{value:1.1,count:1},
 'destroy-undead-for-undead':{value:.52,count:1},
};
function generatedResourcePolicy(kind){return handResourceOptions[kind]||null;}
function generatedResourceQuantity(kind,ctx,cardFor){
 const policy=generatedResourcePolicy(kind);
 if(!policy)return null;
 if(kind!=='generate-blood-gems')return {requestedCount:policy.count};
 const bloodGemCopies=require('../data/blood-gem-family').copyRequests(ctx,cardFor,policy.count);
 if(!bloodGemCopies)return null;
 return {requestedCount:policy.count+bloodGemCopies.additionalRequested,
  ...(bloodGemCopies.sources.length?{bloodGemCopies}:{})};
}
function generatedResourceValue(kind,ctx,count,{contract=false}={}){
 const policy=generatedResourcePolicy(kind);if(!policy||!Number.isSafeInteger(count)||count<0)return null;
 const quantityValue=policy.value*count/policy.count,out={value:quantityValue,quantityValue,knownUseValue:0};
 if(count===0)return out;
 const lantern=kind==='generate-lantern-light',strength=lantern?require('./tavern-spell-primary').currentTierPrimary(ctx):ctx.bloodGemStats;
 if(!['generate-blood-gems','generate-lantern-light'].includes(kind)||!strength
  ||lantern&&(!Number.isSafeInteger(ctx.tier)||ctx.tier<1||ctx.tier>7)
  ||![strength.attack,strength.health].every(n=>Number.isSafeInteger(n)&&n>=0))return out;
 const facts={[lantern?'currentTierStats':'bloodGemStats']:{attack:strength.attack,health:strength.health},...(lantern?{currentTierQuality:strength.quality}:{})};
 if(contract)return {...out,...facts,scope:'bound resource quantity and current strength; strategy use is priced after the action'};
 const context={...ctx,projectEndTurn:false},baseline=require('./board-value').evaluateBoardValue(ctx.board,context),
  knownUseValue=require('./activation-gem-payout').primaryUseValue(context,count,strength,baseline,{gem:!lantern});
 return {...out,value:Math.max(quantityValue,knownUseValue),knownUseValue,...facts,
  scope:'same existing discounted primary-use comparison; no generated card or current buff created'};
}
function thirdCopyPairs(ctx,cards){
 if(!Number.isSafeInteger(ctx.playerId)||ctx.playerId<1)return [];
 const owned=[...ctx.board||[],...ctx.hand||[]].filter(e=>e.tags?.CONTROLLER===ctx.playerId
  &&['PLAY','HAND'].includes(e.tags.ZONE)&&Number.isSafeInteger(e.id));
 const pairs=[];
 for(const cardId of new Set(owned.map(e=>e.cardId))){
  const copies=require('./copy-eligibility').eligibleCopies(owned,cardId,cards);
  if(copies.length===2)pairs.push({cardId,entityIds:copies.map(e=>e.id).sort((a,b)=>a-b)});
 }
 return pairs.sort((a,b)=>a.cardId.localeCompare(b.cardId));
}
function randomTavernSpellPrior(count){return Number.isSafeInteger(count)&&count>=0?handResourceOptions['generate-random-tavern-spell'].value*count:0;}
function magneticBattlecryOption(source,ctx,cards){
 if(!['BG34_170','BG34_170_G'].includes(source?.cardId)||typeof cards?.getCard!=='function'
  ||source.tags?.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='HAND'||source.tags.CARDTYPE!=='MINION'
  ||!_reqDataCurrentVisibleState().visible(source,{zones:['HAND']})
  ||!Number.isInteger(ctx.tier)||ctx.tier<1||ctx.tier>7
  ||!Number.isSafeInteger(ctx.handMax)||ctx.handMax<1||!Array.isArray(ctx.hand)||ctx.hand.length>ctx.handMax
  ||ctx.hand.filter(e=>e.id===source.id&&e.cardId===source.cardId).length!==1)return null;
 const cardFor=id=>cards.getCard(id,false),resource=require('./battlecry-resource').supplier(ctx,source,cardFor,{zone:'HAND'});
 if(!resource)return null;
 const repeat=require('./battlecry-repeat').battlecryRepeats(ctx,cardFor,{source});
 if(repeat.status!=='known')return null;
 const requested=resource.count*repeat.count,pendingCount=Math.min(requested,ctx.handMax-ctx.hand.length+1);
 return {kind:'played-magnetic-resource-option',pendingCount,requested,burned:requested-pendingCount,
  handMax:ctx.handMax,handBeforeCount:ctx.hand.length,
  poolIds:resource.poolCardIds,value:Math.min(.8,.7*discoverPrior('discover-magnetic-mech',ctx.tier)*pendingCount),
  currentGoldGain:0,basis:'bound primary quantity and eligibility; magnetic-option prior discounted for random generation',
  conditions:['observe-actual-generated-hand','replan-magnetic-target-and-growth-after-fresh-options'],
  scope:'conditional hand resource only; no assigned identity, stats, gold or modeled arrival callbacks'};
}
function randomBoardBuffOption(source,ctx,cards,{allowEmpty=false}={}){
 const profile=source&&effectProfile(source.cardId,cards),t=source?.tags||{};
 if(profile?.executionReady===false||profile?.effect?.kind!=='random-friendly-stat-buff'
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='HERO_POWER'||!allowEmpty&&!ctx.board?.length)return null;
 const slots=[1,2,3].map(n=>_reqDataCurrentScriptSlots().read(source,n).value);
 if(!slots.every(Number.isSafeInteger)||slots[0]<0||slots[1]<0||slots[0]+slots[1]<=0||slots[2]<=0)return null;
 const [attack,health,count]=slots,recipientCount=Math.min(count,ctx.board.filter(e=>!e.tags?.DORMANT&&!e.dormant).length);
 if(!recipientCount&&!allowEmpty)return null;
 return {attack,health,count,recipientCount,value:Math.min(.8,.15*(attack+health)*recipientCount)};
}
function currentHeroIncome(ctx,entity,cards,{allowCapped=false}={}){
 const profile=entity&&effectProfile(entity.cardId,cards),t=entity?.tags||{},amount=t.TAG_SCRIPT_DATA_NUM_1,
  cost=Object.hasOwn(t,'COST')?t.COST:profile?.resources?.gold;
 if(entity?.cardId!=='TB_BaconShop_HP_076'||profile?.executionReady===false||profile?.effect?.kind!=='gain-gold'
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='HERO_POWER'||cost!==0
  ||t.EXHAUSTED===1||powerActivity.disabled(entity)===true||ctx.flags?.heroIncomeUsed?.[entity.id]||!Number.isSafeInteger(amount)||amount<=0
  ||!Number.isSafeInteger(ctx.gold)||ctx.gold<0)return null;
 const goldCap=Number.isSafeInteger(ctx.goldCap)?ctx.goldCap:null,
  gain=Math.min(amount,Math.max(0,(goldCap??10)-ctx.gold));if(!gain&&!allowCapped)return null;
 return {schemaVersion:1,entityId:entity.id,cardId:entity.cardId,owner:ctx.playerId,amount,gain,goldBefore:ctx.gold,goldCap,
  context:_reqSpellRuntimeContext().stamp(ctx)};
}
function knownHeroIncome({ctx,state,legal,cards,minimumRemainingMs=6000,allowUnknownTime=false,allowCapped=false}){
 const action=legal.find(a=>a.kind==='heroPower'&&(a.cardId||state.entities.get(a.entityId)?.cardId)==='TB_BaconShop_HP_076');
 const expected=action&&currentHeroIncome(ctx,sourceOf(state,action.entityId),cards,{allowCapped}),time=ctx.remainingMs??ctx.recruitRemainingMs;
 if(!expected||(Number.isFinite(time)?time<minimumRemainingMs:!allowUnknownTime))return null;
 return {entityId:expected.entityId,gain:expected.gain,amount:expected.amount,expected,basis:'known-live-power-counter'};
}
function fundingActionGain(action){
 const expected=action?.guideSpellExpected,payout=expected?.targetedGold;
 return action?.coinCastExpected?.amount??action?.heroIncomeExpected?.gain
  ??(expected?.scope==='known-cast-chain'&&payout?.exact===true&&Number.isSafeInteger(payout.gain)
   &&payout.gain>0&&payout.after-payout.before===payout.gain? payout.gain:0);
}
function targetedFundingQuote(candidate,ctx){
 if(candidate.addBoard||candidate.cost!==0)return null;
 const bound=candidate.candidateForState?candidate.candidateForState(ctx):candidate,
  action=bound?.action,expected=action?.guideSpellExpected;
 if(!bound||bound.terminal||bound.modelBoundary||!expected?.targetedGold||expected.targetedGold.before!==ctx.gold)return null;
 const gain=fundingActionGain(action),sourceIds=expected.sources
  .filter(s=>s.family==='trinket-targeted-gold'&&s.goldGain>0).map(s=>s.entityId);
 return gain&&sourceIds.length?{candidate,gain,sourceIds}:null;
}
function currentFundingOptions(candidates,ctx,legal){
 const coins=_reqHandKnownSpells().ownedCoinCandidates(candidates,ctx.hand,legal),seen=new Set(coins.map(c=>c.action.entityId)),
  heroes=candidates.filter(c=>{
   const a=c.action,e=a.heroIncomeExpected;
   if(a.kind!=='heroPower'||c.cost!==0||c.terminal||c.modelBoundary||!Number.isFinite(c.durationMs)
    ||!Number.isSafeInteger(e?.gain)||e.gain<=0||e.entityId!==a.entityId||e.cardId!==a.cardId||seen.has(a.entityId)
    ||!ctx.heroPowers?.some(p=>(p.id??p.entityId)===a.entityId&&p.cardId===a.cardId)
    ||!legal.some(row=>_reqActions().matchesLegalAction(a,row)))return false;
   seen.add(a.entityId);return true;
  });
 const options=new Map([...coins,...heroes].map(c=>[c,fundingActionGain(c.action)]));
 if(!ctx.trinkets?.some(e=>e.cardId==='BG36_MagicItem_307'))return options;
 const spells=candidates.flatMap(c=>{
   const a=c.action;
   if(a.kind!=='play'||a.target==null||c.forecastOnly||!Number.isFinite(c.durationMs)||seen.has(a.entityId)
    ||!ctx.hand.some(e=>(e.id??e.entityId)===a.entityId&&e.cardId===a.cardId)
    ||!legal.some(row=>_reqActions().matchesLegalAction(a,row)))return [];
   const quote=targetedFundingQuote(c,ctx);
   if(!quote)return [];
   seen.add(a.entityId);return [quote];
  }).sort((a,b)=>b.gain-a.gain||a.candidate.durationMs-b.candidate.durationMs);
 // The first funding cast changes the shared trinket countdown. A second
 // quote from the original snapshot cannot promise the same due payout.
 const quotedSources=new Set();
 for(const {candidate,gain,sourceIds} of spells){
  if(sourceIds.some(id=>quotedSources.has(id)))continue;
  options.set(candidate,gain);
  for(const id of sourceIds)quotedSources.add(id);
 }
 return options;
}
const currentFundingCandidates=(candidates,ctx,legal)=>[...currentFundingOptions(candidates,ctx,legal).keys()];
function captureHeroIncome(state,action,cardFor){
 const source=sourceOf(state,action.entityId),snap=state.snapshot?.(),owner=state.humanPlayer?.()?.playerId;
 return {expected:typeof cardFor==='function'?currentHeroIncome({gold:snap?.me?.gold,playerId:owner,
   goldCap:_reqEconomyInvestment().observedGoldCap(state),
   gameId:state.gameId,turn:state.turn,phase:state.phase},source,{getCard:cardFor}):null,
  source:source?{entityId:source.id,cardId:source.cardId,owner:source.tags.CONTROLLER,
   exhausted:source.tags.EXHAUSTED===1,deactivated:powerActivity.disabled(source)}:null,
  revision:state.parser?.options?.seq??null,
  legal:_reqActions().legalActions(state,state.parser?.options).some(a=>a.kind==='heroPower'&&a.entityId===action.entityId)};
}
function validateHeroIncome(state,action,cardFor){
 const p=captureHeroIncome(state,action,cardFor);
 return p.legal&&_modUtil.isDeepStrictEqual(p.expected,action.heroIncomeExpected);
}
function verifyHeroIncome(action,before,after){
 const e=action.heroIncomeExpected,p=before.heroIncomeProof,q=after.heroIncomeProof;
 if(!e||!p?.legal||!_modUtil.isDeepStrictEqual(e,p.expected)||!q
  ||!_reqSpellRuntimeContext().receiptMatches(e.context,before,after)
  ||before.gold!==e.goldBefore||!Number.isSafeInteger(after.gold)
  ||after.gold<before.gold+e.gain||after.gold>before.gold+e.amount)return false;
 return !!(q.source?.entityId===e.entityId&&q.source.cardId===e.cardId&&q.source.owner===e.owner
  &&(q.source.exhausted||q.source.deactivated)||Number.isSafeInteger(p.revision)&&q.revision>p.revision&&!q.legal);
}
function heroResourceAudit({powers=[],legal=[],candidates=[],gold,cards,ctx=null}){
 const rows=powers.map(power=>{
  const id=power.id??power.entityId;
  if(power.cardId==='TB_BaconShop_HP_008'){
   const bank=require('./scheduled-trinket-income').currentSaleBank({...ctx,heroPowers:powers},cid=>cards?.getCard?.(cid,false));
   return {entityId:id,cardId:power.cardId,cost:0,legalNow:false,modeledChoices:0,effectKind:'stored-sale-coins',
    spendableGoldGain:0,conditionalNextTurnGold:bank.status==='bound'?bank.stored:null,
    needsObservation:bank.status!=='bound',affordable:null,status:bank.status==='bound'?'passive-scheduled-income':'passive-income-current-counter-unobserved',
    reason:'被动出售收益，无需点击；下回合存款不计入当前可用金币'};
  }
  const choices=candidates.filter(c=>c.action.kind==='heroPower'&&c.action.entityId===id);
  const profile=effectProfile(power.cardId,cards);
  const cost=power.tags?.COST??power.cost??profile?.resources?.gold;
  const legalNow=legal.some(a=>a.kind==='heroPower'&&a.entityId===id);
  return {entityId:id,cardId:power.cardId,cost:Number.isFinite(cost)?cost:null,legalNow,
   modeledChoices:choices.length,effectKind:profile?.effect?.kind||null,
   spendableGoldGain:choices.length?Math.max(...choices.map(c=>Number.isFinite(c.gainGold)?c.gainGold:0)):null,
   needsObservation:choices.some(c=>c.terminal),affordable:Number.isFinite(gold)&&Number.isFinite(cost)?gold>=cost:null,
   status:!legalNow?'not-currently-legal':!choices.length?'legal-but-no-modeled-candidate':'candidate-generated',
   reason:choices.some(c=>c.terminal)?'observe-new-prices-targets-or-generated-card-before-continuing':null};
 });
 return {powers:rows,missingModels:rows.filter(r=>r.legalNow&&!r.modeledChoices).map(r=>r.cardId),
  scope:'observed-power-costs-and-existing-effect-models'};
}
function compareHeroUpgrade(choice,stay){
 const result={choice:{...choice,scores:{...choice.scores}},reason:'no-comparable-hero-line',heroOpportunityCost:null};
 if(stay?.timedOut||stay?.searchStatus==='budget_exhausted')return {...result,reason:'stay-search-incomplete'};
 if(stay?.searchStatus!=='complete'||!stay.steps?.some(a=>a.kind==='heroPower')
  ||stay.completion?.closed===false||!Number.isFinite(stay.score)||!Number.isFinite(choice?.scores?.upgrade))return result;
 result.heroOpportunityCost=stay.score;
 if(choice.selected==='upgrade'&&stay.score>=choice.scores.upgrade){
  result.choice.selected='stay';result.choice.eligible=false;
  result.choice.reason='留本完整英雄技能路线收益超过升本估值';
  result.reason='complete-hero-line-better';
 }else result.reason='upgrade-compared-with-complete-hero-line';
 return result;
}
const FLIGHT_STAGES=Object.freeze({
 BG20_HERO_283p_t1:Object.freeze({stage:1,dbfId:75704,printedCountdownTurns:1,rewardKind:'random-one-cost-tavern-spell',requestedCount:1,spellCost:1}),
 BG20_HERO_283p_t2:Object.freeze({stage:2,dbfId:75705,printedCountdownTurns:2,rewardKind:'gold',nominalGold:2}),
 BG20_HERO_283p_t3:Object.freeze({stage:3,dbfId:75706,printedCountdownTurns:3,rewardKind:'discover-current-tier-minion',requestedCount:1}),
});
function flightStagePolicy(cardId,cards){
 const stage=FLIGHT_STAGES[cardId],c=stage&&cards?.getCard?.(cardId,false),
  fixed=stage&&_modDataCardCatalog.records[cardId],plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
 if(!stage||c?.id!==cardId||c.dbfId!==stage.dbfId||fixed?.identity.dbfId!==stage.dbfId
  ||c.type!=='Hero_power'||c.set!=='Battlegrounds'||c.cost!==0||fixed.printed.cost!==0
  ||plain(c.text)!==plain(fixed.printed.templateText)||fixed.printed.scriptSlots[0]!==stage.printedCountdownTurns
  ||(c.scriptNums?.[0]??c.tags?.TAG_SCRIPT_DATA_NUM_1)!==stage.printedCountdownTurns)return null;
 return {schema:'flight-stage-policy/v1',cardId,...stage,sourceType:'HERO_POWER',countdownSlot:1,
  ruleText:fixed.printed.templateText,scope:'fixed delayed flight reward; no predicted identity, current income or countdown completion'};
}
function flightStageBinding(ctx,source,cards){
 const policy=flightStagePolicy(source?.cardId,cards),current=_reqDataCurrentVisibleState(),
  countdown=source&&_reqDataCurrentScriptSlots().read(source,1);
 if(!policy||source.tags?.CONTROLLER!==ctx.playerId||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']}))return null;
 const plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),text=source.tags.CARDTEXT,
  rendered=countdown.value===null?null:policy.ruleText.replaceAll('@',String(countdown.value));
 if(text!=null&&(!current.currentTag(source,'CARDTEXT')||![policy.ruleText,rendered].some(t=>t!==null&&plain(text)===plain(t))))return null;
 return {...policy,sourceEntityId:source.id??source.entityId,sourceCardId:source.cardId,owner:ctx.playerId,
  remainingTurns:countdown.value,countdownBasis:countdown.basis,actualGainConfirmed:false};
}
function flightRouteOption(candidate,node,cards){
 const a=candidate.action,source=(node.heroPowers||[]).find(e=>(e.id??e.entityId)===a.entityId&&e.cardId===a.cardId);
 const proof=candidate.flightRouteSource;
 if(a.kind!=='heroPower'||a.cardId!=='BG20_HERO_283p'||candidate.cost!==0||candidate.terminal!==true
  ||a.target!=null||(a.targets||[]).length||!source||source.used===true
  ||proof?.entityId!==a.entityId||proof.cardId!==a.cardId||proof.controller!==node.playerId
  ||proof.zone!=='PLAY'||proof.cardType!=='HERO_POWER')return null;
 const profile=effectProfile(a.cardId,cards);
 if(!profile||profile.executionReady===false||profile.effect?.kind!=='choose-flight-route')return null;
 return {value:.45,kind:'flight-route-policy-option',basis:'existing-flight-policy-prior; route and reward require fresh observation',realizedReward:false};
}
function heroSchedulePendingBound(ctx,entry,cards){
 const expected=entry.expected,source=expected?.source,stamp=_reqSpellRuntimeContext().stamp(ctx),
  power=(ctx.heroPowers||[]).find(e=>(e.id??e.entityId)===entry.sourceEntityId&&e.cardId===entry.sourceCardId);
 return expected?.schema==='current-hero-power-schedule/v1'
  &&_modUtil.isDeepStrictEqual(expected.context,stamp)
  &&source?.entityId===entry.sourceEntityId&&source.cardId===entry.sourceCardId&&source.owner===ctx.playerId
  &&expected.cost===entry.cost&&entry.pendingCount===0&&power?.used===true
  &&power.tags?.CONTROLLER===ctx.playerId&&power.tags.ZONE==='PLAY'&&power.tags.CARDTYPE==='HERO_POWER'
  &&ctx.flags?.heroPowerScheduleUsed?.[entry.sourceEntityId]===true
  &&require('./deferred-hero-power-settlement').cardMatches(cards?.getCard?.(entry.sourceCardId,false));
}
function priceHeroScheduleCapacity(ctx,entry){
 const capacity=(rows,limit)=>{
  const known=Array.isArray(rows)&&Number.isSafeInteger(limit)&&limit>0,
   freeSlots=known?Math.max(0,limit-rows.length):null;
  return {count:Array.isArray(rows)?rows.length:null,limit:known?limit:null,freeSlots,
   status:known?(freeSlots>0?'available':'full'):'unknown'};
 },hand=capacity(ctx.hand,ctx.handMax),board=capacity(ctx.board,ctx.boardMax),firstKill=entry.sourceCardId==='TB_BaconShop_HP_053';
 const outputConditions=[{destination:'hand',currentCapacity:hand,
  condition:'observe-hand-space-and-source-attributed-arrival-at-reward',actualGainConfirmed:false}];
 if(!firstKill)outputConditions.push({destination:'board',currentCapacity:board,
  condition:'require-space-at-combat-start',actualGainConfirmed:false});
 // Keep the paid option's prior intact. Each terminal state prices its own
 // hand space, so a later play can restore the first-kill hand opportunity.
 const available=hand.status==='available'||!firstKill&&board.status==='available';
 return {...entry,pricedValue:available?entry.value:0,outputConditions};
}
// Forecast state owns these options. They are not received cards, spendable
// income or another candidate.utility reward. A real receipt starts a new
// state; this pending observation is never carried over as an extra asset.
function opportunityNeedsObservation(entry){
 return entry.kind!=='hero-power-schedule-option'
  &&!(entry.kind==='gold-cap-investment'&&entry.currentPrimaryModeled===true);
}
function projectConditionedOpportunity(before,draft,candidate,cards,{triggerBoundary=false}={}){
 const context=_reqSpellRuntimeContext().stamp(before);
 if(!context)return;
 // A prior play/income may have made this candidate available or changed its
 // target. Price the same current binding used by the planner, not its root
 // placeholder (which may deliberately have no executable expectation).
 if(candidate.actionForState){const action=candidate.actionForState(before);if(!action)return;
  candidate={...candidate,action};}
 const a=candidate.action,flight=flightRouteOption(candidate,before,cards);
 let entry=require('./triple-discovery-receipt').battlecryDiscoveryOption(before,a,cards)
  ??_reqHandKnownSpells().ordinaryDiscoveryOption(before,a,cards)
  ??_reqHandKnownSpells().randomStealOption(before,a,cards);const jointEntries=[];
 // The paid schedule survives later recruit investments. A new real snapshot
 // has no projected entry; neither its unknown reward nor this prior is cash.
 jointEntries.push(...(before.flags?.conditionedOpportunityObservationRequired?.entries||[])
  .filter(e=>e.kind==='hero-power-schedule-option'&&heroSchedulePendingBound(draft,e,cards)
    ||e.kind==='gold-cap-investment'&&e.currentPrimaryModeled===true));
 if(a.kind==='heroPower'&&a.heroPowerScheduleExpected){
  const model=require('./deferred-hero-power-settlement'),expected=model.bindSchedule(before,a,cards),
   source=(before.heroPowers||[]).find(e=>(e.id??e.entityId)===a.entityId&&e.cardId===a.cardId);
  if(expected&&candidate.cost===expected.cost&&_modUtil.isDeepStrictEqual(expected,a.heroPowerScheduleExpected)){
   const opportunity=require('./hero-power-opportunity').assessHeroPowerOpportunity({cardId:a.cardId,sourceEntity:source,
    ctx:before,brain:{cards,card:id=>cards?.getCard?.(id,false),experiment:{}},cost:expected.cost,scope:'current-action'});
   if(opportunity.applicable&&Number.isFinite(opportunity.utility))entry={...context,
    kind:'hero-power-schedule-option',sourceEntityId:a.entityId,sourceCardId:a.cardId,cost:expected.cost,
    expected:structuredClone(expected),trigger:expected.trigger,output:structuredClone(expected.output),
    value:opportunity.utility,pendingCount:0,currentGoldGain:0,actualGainConfirmed:false,
    basis:'existing-hero-power-opportunity-prior; paid schedule, future reward unobserved',
    conditions:['observe-current-payment-and-activation','observe-next-combat-trigger','observe-source-attributed-reward']};
  }
 }
 if(a.spellShopRefreshExpected&&candidate.terminal===true){
  const model=require('./targeted-shop-refresh'),source=before.hand.find(e=>(e.id??e.entityId)===a.entityId),
   expected=source&&model.spellBinding(before,a.entityId,id=>cards?.getCard?.(id,false)),
   option=expected&&model.spellOpportunity(before,expected);
  if(option?.value>0&&_modUtil.isDeepStrictEqual(expected,a.spellShopRefreshExpected))
   entry={...context,kind:'spell-shop-refresh-option',sourceEntityId:a.entityId,sourceCardId:a.cardId,
    expected,source:structuredClone(source),...option,pendingCount:0,currentGoldGain:0,actualGainConfirmed:false};
 }
 if(a.kind==='heroPower'&&a.zergUnlockExpected&&candidate.terminal===true){
  const source=(before.heroPowers||[]).find(e=>(e.id??e.entityId)===a.entityId),expected=zergUnlockBinding(before,source,cards);
  if(expected&&candidate.cost===expected.cost&&_modUtil.isDeepStrictEqual(expected,a.zergUnlockExpected))
   entry={...expected,kind:'zerg-unlock-option',expected,source:structuredClone(source),
    conditions:['observe-paid-source-activation','observe-owned-next-power','replan-fresh-options']};
 }
 const digEntry=require('./eudora-dig-progress').pendingEntry(before,candidate,cards);
 if(digEntry)entry=digEntry;
 const potEntry=require('./cookie-pot').pendingEntry(before,candidate,cards);
 if(potEntry)entry=potEntry;
 const heroChoiceEntry=require('./hero-choice-opener').pendingEntry(before,candidate,cards,{after:draft});
 if(heroChoiceEntry)entry=heroChoiceEntry;
 const darkEntry=_reqDarkDiscovery().pendingEntry(before,candidate,cards);
 if(darkEntry)entry=darkEntry;
 const cthunEntry=require('./cthun-growth').pendingEntry(before,candidate,cards);
 if(cthunEntry)entry=cthunEntry;
 if(candidate.randomGoldSource&&a.kind==='heroPower'&&candidate.terminal===true){
  const expected=randomGoldBinding(before,candidate.randomGoldSource,cards);
  if(expected&&candidate.cost===expected.cost&&_modUtil.isDeepStrictEqual(expected,a.randomGoldExpected))
   entry={...expected,kind:'hero-random-gold-option',source:structuredClone(candidate.randomGoldSource),
    basis:'existing-random-gold-policy-prior; not expected or spendable income; cooldown opportunity cost uncalibrated',
    conditions:['observe-actual-rolled-income','observe-current-cooldown','replan-with-received-gold']};
 }
 if(candidate.heroRefreshSource&&a.kind==='heroPower'&&candidate.terminal===true){
  const expected=heroRefreshBinding(before,candidate.heroRefreshSource,cards);
  if(expected&&candidate.cost===expected.cost&&_modUtil.isDeepStrictEqual(expected,a.heroRefreshExpected))
   entry={...expected,kind:'hero-refresh-option',source:structuredClone(candidate.heroRefreshSource),
    basis:'existing-special-refresh-policy-prior; no invented shop or purchase value',
    conditions:['observe-actual-new-shop','replan-actual-offers-and-prices']};
 }
 if(candidate.heroStockSource&&a.kind==='heroPower'&&candidate.terminal===true){
  const expected=heroStockBinding(before,candidate.heroStockSource,cards,a.target,a.heroStockExpected?.targetValue);
  if(expected&&candidate.cost===expected.cost&&_modUtil.isDeepStrictEqual(expected,a.heroStockExpected))
   entry={...expected,kind:'hero-stock-resource-option',source:structuredClone(candidate.heroStockSource),
    basis:'existing-stock-acquisition-policy-prior; actual order, merge, callbacks and transformed stats require observation',
    conditions:expected.resourceKind==='deferred-hand-card'
     ?['observe-actual-stock-transfer','locked-card-is-not-current-playable-resource','observe-client-unlock-and-fresh-play-options']
     :['observe-actual-stock-transfer','observe-actual-merge-and-callbacks','replan-received-cards-before-use']};
 }
 if(candidate.spellDiscountSource&&a.kind==='heroPower'&&candidate.terminal===true){
  const expected=spellDiscountBinding(before,candidate.spellDiscountSource,cards,candidate.spellDiscountExpected?.useful);
  if(expected&&candidate.cost===expected.cost&&_modUtil.isDeepStrictEqual(expected,candidate.spellDiscountExpected)
    &&_modUtil.isDeepStrictEqual(expected,a.spellDiscountExpected))
   entry={...context,...expected,kind:'next-spell-discount-option',source:structuredClone(candidate.spellDiscountSource),
    conditions:['observe-actual-shop-discount','recheck-purchase-price-and-legality','observe-actual-purchase']};
 }
 const goldenEntry=require('./golden-hammer').pendingEntry(before,candidate,cards);
 if(goldenEntry)entry=goldenEntry;
 const baitEntry=require('./demon-bait-growth').pendingEntry(before,candidate,cards);
 if(baitEntry)entry=baitEntry;
 const saleEntry=require('./sale-reward-counter').pendingEntry(before,candidate,cards);
 if(saleEntry)entry=saleEntry;
 const purchaseTrinketEntry=require('./purchase-trinket-resources').pendingEntry(before,candidate,cards);
 if(purchaseTrinketEntry)entry=purchaseTrinketEntry;
 const scoutEntry=require('./scout-sale-effect').pendingEntry(before,candidate,cards);
 if(scoutEntry){
  if(saleEntry&&scoutEntry.proof?.jointSaleCounter){saleEntry.actualGainConfirmed=false;jointEntries.push(saleEntry);}
  entry=scoutEntry;
 }
 const copiedSpellEntry=require('./nobundo-spell-copy').pendingEntry(before,candidate,cards);
 if(copiedSpellEntry)entry=copiedSpellEntry;
 const randomActivationEntry=_reqActivationRandomResource().pendingEntry(before,candidate);
 if(randomActivationEntry)entry={...context,...randomActivationEntry};
 const arcaneEntry=require('./arcane-alteration').pendingEntry(before,candidate,cards);
 if(arcaneEntry)entry={...context,...arcaneEntry};
 if(flight)entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,
  kind:flight.kind,value:flight.value,currentGoldGain:0,basis:flight.basis,
  conditions:['observe-actual-route-choices','complete-chosen-flight','observe-actual-reward']};
 if(a.kind==='play'&&candidate.terminal===true&&candidate.cost===0&&candidate.addBoard
  &&candidate.handEntity===a.entityId&&!a.tripleExpected){
  const source=before.hand.find(e=>e.id===a.entityId&&e.cardId===a.cardId),option=magneticBattlecryOption(source,before,cards);
  if(option)entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,...option};
 }
 if(a.kind==='heroPower'&&candidate.randomStatBuffOptionSource&&candidate.terminal===true){
  const raw=candidate.randomStatBuffOptionSource,
   source=(before.heroPowers||[]).find(e=>(e.id??e.entityId)===a.entityId&&e.cardId===a.cardId),
   option=randomBoardBuffOption(raw,before,cards),profile=effectProfile(a.cardId,cards),cost=raw.tags?.COST??profile?.resources?.gold;
  if(option&&source&&source.used!==true&&raw.id===a.entityId&&raw.cardId===a.cardId&&cost===candidate.cost)
   entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,...option,
    kind:'hero-random-stat-buff-option',currentGoldGain:0,
    basis:'live-script-parameters; conditional-value-not-realized-stats',
    conditions:['observe-actual-buff-recipients','observe-actual-stat-deltas']};
 }
 if(a.kind==='heroPower'&&candidate.discoverOptionSource&&candidate.terminal===true){
  const raw=candidate.discoverOptionSource,
   source=(before.heroPowers||[]).find(e=>(e.id??e.entityId)===a.entityId&&e.cardId===a.cardId),
   profile=effectProfile(a.cardId,cards),kind=profile?.effect?.kind,
   value=discoverPrior(kind,before.tier),cost=raw.tags?.COST??profile?.resources?.gold;
  if(source&&source.used!==true&&raw.id===a.entityId&&raw.cardId===a.cardId
   &&raw.tags.CONTROLLER===before.playerId&&raw.tags.ZONE==='PLAY'&&raw.tags.CARDTYPE==='HERO_POWER'
   &&profile?.executionReady!==false&&value!=null&&cost===candidate.cost){
   entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,
    kind:'hero-minion-discover-option',discoveryKind:kind,tier:before.tier,
    value,currentGoldGain:0,pendingCount:1,
    basis:'existing-discover-option-prior; current-gold-owned-by-terminal-ledger',
    conditions:['observe-actual-discover-choices','choose-from-observed-offer','observe-received-card']};
  }
 }
 if(a.kind==='heroPower'&&candidate.handResourceOptionSource&&candidate.terminal===true){
  const raw=candidate.handResourceOptionSource,
   source=(before.heroPowers||[]).find(e=>(e.id??e.entityId)===a.entityId&&e.cardId===a.cardId),
   profile=effectProfile(a.cardId,cards),kind=profile?.effect?.kind,option=handResourceOptions[kind],
   quantity=generatedResourceQuantity(kind,before,id=>cards.getCard(id,false)),
   cost=raw.tags?.COST??profile?.resources?.gold,
   freeSlots=Math.max(0,(before.handMax??10)-before.hand.length),
   partial=['generate-blood-gems','generate-coupled-random-minions'].includes(kind),
   pendingCount=quantity?(partial?Math.min(quantity.requestedCount,freeSlots):quantity.requestedCount):0,
   generated=pendingCount?generatedResourceValue(kind,{...before,cards},pendingCount,{contract:true}):null,
   pairs=kind==='find-third-copy'?thirdCopyPairs(before,cards):null,
   wishes=kind==='find-third-copy'?_reqDataCurrentScriptSlots().read(raw,1).value:null;
  if(option&&source&&source.used!==true&&raw.id===a.entityId&&raw.cardId===a.cardId
   &&raw.tags.CONTROLLER===before.playerId&&raw.tags.ZONE==='PLAY'&&raw.tags.CARDTYPE==='HERO_POWER'
   &&profile?.executionReady!==false&&cost===candidate.cost&&pendingCount>0&&pendingCount<=freeSlots
   &&(kind!=='find-third-copy'||pairs.length>0&&Number.isSafeInteger(wishes)&&wishes>0&&wishes<=3)){
   entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,
    kind:'hero-hand-resource-option',resourceKind:kind,value:generated?.value??option.value,pendingCount,currentGoldGain:0,
    ...(partial?{...quantity,burnedCount:quantity.requestedCount-pendingCount}:{}),
    ...(pairs?{eligiblePairs:pairs,wishesRemaining:wishes}:{}),
    basis:kind==='find-third-copy'?'existing-third-copy-option-prior; current ordinary pairs; actual acquisition/merge/reward require observation'
     :'existing-generated-resource-prior; actual-card-cost-and-use-require-observation',
    conditions:['observe-received-card','replan-actual-card-and-cost-before-use']};
  }
 }
 // A free, held triple reward unlocks a current-tier discovery even when the
 // board is full. The terminal ledger ignores legacy candidate.utility, so
 // carry that existing option prior as a conditional asset, not a fake card.
 if(a.kind==='play'&&a.cardId==='TB_BaconShop_Triples_01'&&candidate.cost===0
  &&candidate.handEntity===a.entityId&&candidate.terminal===true){
  const spells=_reqHandKnownSpells(),source=(before.hand||[]).find(e=>e.id===a.entityId&&e.cardId===a.cardId),
   spec=source&&spells.definitionBound(source,{card:id=>cards?.getCard?.(id,false)}),
   tier=source&&_reqDataCurrentScriptSlots().read(source,1).value,
   castCount=a.guideSpellExpected?.castCount??null,
   pendingCount=spells.retainedDiscoveryCount(castCount,draft.hand.length,draft.handMax);
  if(spec?.kind==='discover-tier'&&source.tags.CONTROLLER===before.playerId
   &&Number.isInteger(tier)&&tier>=1&&tier<=7&&a.discoverExpected?.tier===tier&&pendingCount>0){
   entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,
    kind:'triple-discover-option',tier,castCount,value:(.4+.18*tier)*pendingCount,currentGoldGain:0,pendingCount,
    basis:'existing-tier-discover-option-prior; heuristic-not-measured-gain',
    conditions:['observe-actual-discover-choices','choose-from-observed-offer','observe-received-card']};
  }
 }
 if(a.kind==='play'&&a.cardId==='BG34_330'&&candidate.handEntity===a.entityId
  &&candidate.cost===0&&candidate.terminal===true){
  const spells=_reqHandKnownSpells(),source=(before.hand||[]).find(e=>e.id===a.entityId&&e.cardId===a.cardId),
   spec=source&&spells.definitionBound(source,{card:id=>cards?.getCard?.(id,false)}),
   tier=before.tier,expected=a.lockedDiscoveryExpected,castCount=expected?.castCount??null,
   pendingCount=spells.retainedDiscoveryCount(castCount,draft.hand.length,draft.handMax);
  if(spec?.kind==='locked-current-tier-discovery'&&source.tags.CONTROLLER===before.playerId
   &&Number.isInteger(tier)&&tier>=1&&tier<=7&&expected?.sourceEntityId===a.entityId
   &&expected.sourceCardId===a.cardId&&expected.tier===tier&&expected.lockedTurns===1
   &&pendingCount>0){
   entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,
    kind:'locked-discovery-option',tier,castCount,value:pendingCount*lockedDiscoveryPrior(before,tier),
    pendingCount,currentGoldGain:0,
    basis:'existing tier-discovery prior discounted for one locked turn; heuristic not measured gain',
    conditions:['observe-actual-discover-choices','observe-locked-arrival','survive-and-observe-unlock']};
  }
 }
 if(a.kind==='play'&&a.cardId==='BG34_444'&&candidate.handEntity===a.entityId
  &&candidate.cost===0&&candidate.terminal===true){
  const source=(before.hand||[]).find(e=>e.id===a.entityId&&e.cardId===a.cardId),
   spec=source&&_reqHandKnownSpells().definitionBound(source,{card:id=>cards?.getCard?.(id,false)}),
   slots=_reqDataCurrentScriptSlots(),attack=source&&slots.read(source,1).value,
   health=source&&slots.read(source,2).value,expected=a.randomShopBuffExpected,
   castCount=expected?.castCount===undefined?1:expected.castCount;
  if(spec?.kind==='persistent-random-shop-buff'&&source.tags.CONTROLLER===before.playerId
   &&expected?.sourceEntityId===a.entityId&&expected.sourceCardId===a.cardId
   &&expected.attack===attack&&expected.health===health&&[attack,health].every(Number.isSafeInteger)
   &&Number.isSafeInteger(castCount)&&castCount>0){
   entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,kind:'random-shop-buff-option',
    attack,health,castCount,value:randomShopBuffIncrement(before,attack,health,castCount),pendingCount:0,currentGoldGain:0,
    basis:'discounted uncalibrated future-random-shop option; no current stats or target',
    conditions:['observe-persistent-effect-installation','survive-and-refresh','observe-buffed-shop-recipient','use-or-acquire-recipient']};
  }
 }
 if(candidate.investment?.kind==='gold-cap-investment'&&a.kind==='play'&&a.cardId==='BG28_805'
  &&candidate.handEntity===a.entityId&&candidate.cost===0&&candidate.terminal===true){
  const source=(before.hand||[]).find(e=>e.id===a.entityId&&e.cardId===a.cardId),
   spec=source&&_reqHandKnownSpells().definitionBound(source,{card:id=>cards?.getCard?.(id,false)});
  if(spec?.kind==='gold-cap'&&source.tags.CONTROLLER===before.playerId
   &&a.goldCapCastExpected?.sourceEntityId===a.entityId&&a.goldCapCastExpected.singleCastAmount===spec.amount
   &&Number.isSafeInteger(a.goldCapCastExpected.castCount)&&a.goldCapCastExpected.castCount>0
   &&a.goldCapCastExpected.castCount===(a.guideSpellExpected?.castCount??1)
   &&a.goldCapCastExpected.capacityIncrease===spec.amount*a.goldCapCastExpected.castCount){
   const policy=_reqEconomyInvestment().capacityInvestment(
    {...before,round:Number.isInteger(before.round)?before.round:Math.ceil(before.turn/2)}, {amount:a.goldCapCastExpected.capacityIncrease,cost:0});
   if(policy)entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,...policy,
    value:policy.utility,basis:'existing-bounded-capacity-policy; actual cap and future income require observation'};
  }
 }
 if(a.kind==='play'&&['BG36_332','BG36_332_G'].includes(a.cardId)&&a.quilboarGoldCapExpected){
  const source=(before.hand||[]).find(e=>e.id===a.entityId&&e.cardId===a.cardId),cap=a.quilboarGoldCapExpected,
   cardFor=id=>cards?.getCard?.(id,false),owner=require('./quilboar-cycle'),
   mode=source&&owner.chooseMode(before,source,a,cardFor,{forecast:!!a.deferredSubOptionCardId});
  if(source?.tags?.CONTROLLER===before.playerId&&source.tags.ZONE==='HAND'
   &&source.tags.CARDTYPE==='MINION'&&candidate.cost===0&&owner.rule(source,cardFor)&&mode?.branches.includes(1)
   &&cap.sourceEntityId===a.entityId&&cap.sourceCardId===a.cardId&&cap.owner===before.playerId
   &&_modUtil.isDeepStrictEqual(cap.context,context)&&cap.currentGoldGain===0
   &&cap.capacityIncrease===source.tags.TAG_SCRIPT_DATA_NUM_1){
   const policy=_reqEconomyInvestment().capacityInvestment(
    {...before,round:Number.isInteger(before.round)?before.round:Math.ceil(before.turn/2)},
    {amount:cap.capacityIncrease,cost:0});
   if(policy)entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,...policy,currentPrimaryModeled:true,
    value:policy.utility,basis:'existing-bounded-capacity-policy; selected-minion-choice; future-income-not-current-gold'};
  }
 }
 if(candidate.investment?.kind==='gold-cap-investment'&&a.kind==='heroPower'&&a.cardId==='BG32_HERO_001p'){
  const source=(before.heroPowers||[]).find(e=>(e.id??e.entityId)===a.entityId&&e.cardId===a.cardId);
  const raw=candidate.capacityInvestmentSource;
  // The live snapshot uses compact power rows. Preserve the source proven
  // during candidate generation, rather than treating absent owner as ours.
  if(source&&source.used!==true&&raw?.id===a.entityId&&raw.cardId===a.cardId&&raw.tags?.CONTROLLER===before.playerId
   &&raw.tags.ZONE==='PLAY'&&raw.tags.CARDTYPE==='HERO_POWER'&&raw.tags.COST===candidate.cost){
   const policy=_reqEconomyInvestment().cenariusInvestment({entity:raw,
    ctx:{...before,round:Number.isInteger(before.round)?before.round:Math.ceil(before.turn/2)},cardFor:id=>cards?.getCard?.(id,false)});
   if(policy&&policy.cost===candidate.cost){
    // Gold already pays candidate.cost in the terminal ledger. Do not also
    // charge the legacy prior's fee or credit conditional future Gold now.
    entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,
     ...policy,value:Math.min(.8,.15*policy.conditionalGoldRange[1]),
     basis:'existing-bounded-capacity-policy; current-gold-owned-by-terminal-ledger'};
   }
  }
 }
 if(a.kind==='activate'&&candidate.handEntity===a.target
  &&(candidate.investment?.kind==='gold-cap-investment'||candidate.discardResourcePrimary)){
  const source=(before.board||[]).find(e=>e.id===a.entityId&&e.cardId===a.cardId),
   consumed=(before.hand||[]).find(e=>e.id===a.target),
   {activationProfile,activationRuntime}=require('../data/activated-effects'),profile=activationProfile(a.cardId),
   runtime=source&&activationRuntime(source,profile),definition=source&&cards?.getCard?.(source.cardId,false),
   bound=_modDataCardCatalog.records[a.cardId];
  if(source?.tags?.CONTROLLER===before.playerId&&source.tags.ZONE==='PLAY'&&source.tags.CARDTYPE==='MINION'
   &&!source.tags.SILENCED&&!source.tags.DORMANT&&source.tags.EXHAUSTED!==1
   &&profile?.executionReady&&profile.targetZone==='HAND'
   &&['generate-tavern-spell','generate-aberration','grow-tavern-spells','discard-for-blood-gems','discard-for-deity'].includes(profile.kind)
   &&a.activation?.kind===profile.kind&&runtime?.cost===candidate.cost&&a.activation.cost===candidate.cost
   &&definition?.id===source.cardId&&definition.dbfId===bound?.identity?.dbfId
   &&definition.text===bound?.printed?.templateText){
   if(candidate.discardResourcePrimary==='generate-tavern-spell'&&profile.kind==='generate-tavern-spell'
    &&consumed?.tags.CONTROLLER===before.playerId&&consumed.tags.ZONE==='HAND'){
    const requested=runtime.amount??profile.amount,count=Math.min(requested,(before.handMax??10)-before.hand.length+1);
    jointEntries.push({...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,kind:'discard-resource-option',
     resourceKind:profile.kind,consumedEntityId:consumed.id,consumedCardId:consumed.cardId,
     requestedCount:requested,projectedCount:count,pendingCount:0,value:.65*count,currentGoldGain:0,actualGainConfirmed:false,
     representedBy:'existing-generated-hand-placeholders',
     basis:'existing-discard-primary-prior; actual reward and callbacks require observation'});
   }
   const policy=candidate.investment?.kind==='gold-cap-investment'?_reqEconomyInvestment().corruptedCoinInvestment({entity:consumed,
    ctx:{...before,round:Number.isInteger(before.round)?before.round:Math.ceil(before.turn/2)},cardFor:id=>cards?.getCard?.(id,false)}):null;
   if(policy)entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,
    consumedEntityId:consumed.id,consumedCardId:consumed.cardId,...policy,
    value:Math.min(.8,.15*policy.conditionalGoldRange[1]),
    basis:'existing-bounded-discard-capacity-policy; alternative-cast-compared-as-own-branch'};
  }
 }
 if(a.kind==='heroPower'&&a.cardId===require('./aberration-payout').HERO&&candidate.handEntity===a.target
  &&candidate.investment?.kind==='gold-cap-investment'){
  const ab=require('./aberration-payout'),consumed=(before.hand||[]).find(e=>e.id===a.target),
   inspected=ab.inspect(before,(before.heroPowers||[]).find(e=>(e.id??e.entityId)===a.entityId&&e.cardId===a.cardId),
    a.target,id=>cards?.getCard?.(id,false));
  const policy=inspected.status==='known'&&inspected.expected.cost===candidate.cost
   ?_reqEconomyInvestment().corruptedCoinInvestment({entity:consumed,
    ctx:{...before,round:Number.isInteger(before.round)?before.round:Math.ceil(before.turn/2)},cardFor:id=>cards?.getCard?.(id,false)}):null;
  if(policy)entry={...context,sourceEntityId:a.entityId,sourceCardId:a.cardId,
   consumedEntityId:consumed.id,consumedCardId:consumed.cardId,...policy,
   value:Math.min(.8,.15*policy.conditionalGoldRange[1]),
   basis:'existing-bounded-discard-capacity-policy; alternative-cast-compared-as-own-branch'};
 }
 const purchaseOutcomes=require('./purchase-trinket-outcomes').pendingEntries(before,candidate,cards);
 // A terminal play may have an unknown Battlecry but still frees a hand slot.
 // Price only the option to reconsider the currently blocked power after the
 // client reports the play; do not forecast that power or its reward as used.
 if(a.kind==='play'&&(candidate.terminal||triggerBoundary)&&Array.isArray(candidate.heroHandReliefOptions)
  &&draft.hand.length<(draft.handMax??10)){
  const choices=candidate.heroHandReliefOptions.flatMap(o=>{
   const source=(draft.heroPowers||[]).find(p=>(p.id??p.entityId)===o.entityId&&p.cardId===o.cardId),
    pirate=o.cardId==='TB_BaconShop_HP_072',cost=pirate?source?.tags?.COST:o.cost,
    profile=effectProfile(o.cardId,cards),free=Math.max(0,(draft.handMax??10)-draft.hand.length),
    option=generatedResourcePolicy(o.kind),count=option?Math.min(option.count,free):0,
    stock=o.stock?heroStockBinding(draft,o.source,cards,o.target,o.targetValue):null,
    value=o.stock?stock?.value:o.discover?discoverPrior(o.kind,draft.tier):o.opponentGuess?require('./holmes-guess').value()
     :generatedResourceValue(o.kind,{...draft,cards},count)?.value;
   if(!source||source.used===true||o.source?.tags?.CONTROLLER!==draft.playerId||profile?.effect?.kind!==o.kind
    ||pirate&&(source.tags?.CONTROLLER!==draft.playerId||source.tags.ZONE!=='PLAY'||source.tags.CARDTYPE!=='HERO_POWER'
      ||source.tags.EXHAUSTED===1||powerActivity.disabled(source)===true
      ||!_reqDataCurrentVisibleState().currentTag(source,'COST')||!Number.isSafeInteger(cost)||cost<0)
    ||!Number.isFinite(draft.gold)||draft.gold<cost||!Number.isFinite(value))return [];
   return [{...context,kind:'hero-hand-relief-option',sourceEntityId:o.entityId,sourceCardId:o.cardId,
    resourceKind:o.kind,cost,value:Math.max(0,value-_reqValueLedger().goldUtility(cost)),
    ...(stock?{stockExpected:stock,source:structuredClone(o.source)}:{}),
    pendingCount:0,currentGoldGain:0,actualGainConfirmed:false,scope:'conditional-after-play-observation',
    conditions:['observe-play-and-battlecry-result','recheck-hand-gold-and-power-option','observe-power-reward']}];
  });
  if(choices.length)jointEntries.push(choices.sort((x,y)=>y.value-x.value)[0]);
 }
 if(a.kind==='play'&&(candidate.terminal||triggerBoundary)&&candidate.darkHandReliefSource){
  const source=candidate.darkHandReliefSource,model=_reqDarkDiscovery(),
   binding=model.binding(draft,source,id=>cards?.getCard?.(id,false));
  if(binding){
   const dark={...context,kind:'dark-hand-relief-option',sourceEntityId:source.id,sourceCardId:source.cardId,
    cost:binding.cost,value:Math.max(0,binding.value-_reqValueLedger().goldUtility(binding.cost)),
    expected:binding,pendingCount:0,currentGoldGain:0,actualGainConfirmed:false,scope:'conditional-after-play-observation',
    conditions:['observe-play-and-battlecry-result','recheck-dark-discovery-option','observe-discovery-and-gift']};
   const hero=jointEntries.findIndex(e=>e.kind==='hero-hand-relief-option');
   // One freed hand slot cannot be spent on both uncertain rewards.
   if(hero<0)jointEntries.push(dark);else if(dark.value>jointEntries[hero].value)jointEntries[hero]=dark;
  }
 }
 if(a.kind==='play'&&(candidate.terminal||triggerBoundary)&&Array.isArray(candidate.activationHandReliefSources)){
  const api=_reqActivationRandomResource(),alternatives=candidate.activationHandReliefSources.flatMap(s=>{
   const option=api.inspect(draft,{kind:'activate',entityId:s.entityId,cardId:s.cardId});
   if(!option||!Number.isFinite(draft.gold)||draft.gold<option.cost||draft.flags?.activated?.[s.entityId])return [];
   return [{...context,kind:'activation-hand-relief-option',sourceEntityId:s.entityId,sourceCardId:s.cardId,
    expected:option,value:Math.max(0,option.value-_reqValueLedger().goldUtility(option.cost)),
    pendingCount:0,currentGoldGain:0,actualGainConfirmed:false,scope:'conditional-after-play-observation',
    conditions:['observe-play-and-callbacks','recheck-activation-and-hand-space','observe-actual-reward']}];
  });
  if(alternatives.length){
   const best=alternatives.sort((x,y)=>y.value-x.value)[0];
   const index=jointEntries.findIndex(e=>['hero-hand-relief-option','dark-hand-relief-option'].includes(e.kind));
   if(index<0)jointEntries.push(best);else if(best.value>jointEntries[index].value)jointEntries[index]=best;
  }
 }
 if(!entry&&!jointEntries.length&&!purchaseOutcomes.length)return;
 if(entry)entry.actualGainConfirmed=false;
 draft.flags={...draft.flags,conditionedOpportunityObservationRequired:{schema:'conditioned-recruit-opportunity/v1',
  entries:[...(entry?[entry]:[]),...jointEntries,...purchaseOutcomes]}};
}
function magneticQualityOpportunity(ctx,cards,count){
 const quality=require('./global-info-state').select(ctx),attack=quality?.VolumizerAttackBuff,health=quality?.VolumizerHealthBuff;
 if(!cards||![attack,health,attack*count,health*count].every(n=>Number.isSafeInteger(n)&&n>=0))
  return {value:0,status:'unknown',unpriced:['volumizer-current-global-quality-unobserved']};
 const hosts=require('./magnetic-merge').observedMagneticHosts(ctx.board,ctx.playerId),
  opportunity=require('./combat-scorer').conditionalVolumizerQualityUse(ctx.board,hosts,attack*count,health*count,{cards,turn:ctx.turn,round:ctx.round});
 return {...opportunity,status:'bound',attack,health,count,
  unpriced:hosts.length?[]:['volumizer-next-use-host-unbound']};
}
function conditionedOpportunityPotential(ctx,cards){
 const pending=ctx.pendingConditionedOpportunity??ctx.flags?.conditionedOpportunityObservationRequired,stamp=_reqSpellRuntimeContext().stamp(ctx);
 const entries=[];
 if(pending?.schema==='conditioned-recruit-opportunity/v1'&&stamp){
  const seen=new Set(),discoveryReceipt=require('./triple-discovery-receipt');
  for(const e of pending.entries||[]){
   const key=[e.kind,e.sourceEntityId].join(':');
   if(discoveryReceipt.isBattlecryDiscoverOption(e.kind)){
    if(!seen.has(key)&&Object.entries(stamp).every(([k,v])=>e[k]===v)
     &&discoveryReceipt.battlecryDiscoveryPending(ctx,e,cards)){
     seen.add(key);entries.push(e);
    }
    continue;
   }
   const randomSteal=e.kind==='random-shop-steal-option',spellRefresh=e.kind==='spell-shop-refresh-option',ordinary=e.kind==='ordinary-minion-discover-option',triple=e.kind==='triple-discover-option',discovery=e.kind==='hero-minion-discover-option',locked=e.kind==='locked-discovery-option',randomShop=e.kind==='random-shop-buff-option',
    resource=e.kind==='hero-hand-resource-option',randomBuff=e.kind==='hero-random-stat-buff-option',magnetic=e.kind==='played-magnetic-resource-option',sale=e.kind==='sale-reward-counter-option',purchase=e.kind==='purchase-trinket-resource-option',purchaseOutcome=['purchase-trinket-growth-option','purchase-trinket-coin-option'].includes(e.kind),scout=['scout-discover-option','wandering-sale-spell-option','sale-random-minion-option'].includes(e.kind),copiedSpell=e.kind==='nobundo-spell-copy-option';
   const option=resource?generatedResourcePolicy(e.resourceKind):null,
    quantity=resource?generatedResourceQuantity(e.resourceKind,ctx,id=>cards.getCard(id,false)):null,
    heldDiscoveryCount=triple||locked
     ?_reqHandKnownSpells().retainedDiscoveryCount(e.castCount,ctx.hand.length,ctx.handMax):null;
   if(seen.has(key)||!['hero-power-schedule-option','random-shop-steal-option','spell-shop-refresh-option','ordinary-minion-discover-option','zerg-unlock-option','hero-stock-resource-option','hero-refresh-option','hero-random-gold-option','golden-current-cast-option','dark-discover-option','dark-hand-relief-option','hero-choice-open-option','hero-pot-progress-option','arcane-replacement-option','demon-bait-feed-option','hero-dig-progress-option','gold-cap-investment','discard-resource-option','flight-route-policy-option','triple-discover-option','locked-discovery-option','random-shop-buff-option','hero-minion-discover-option','hero-hand-resource-option','hero-hand-relief-option','hero-random-stat-buff-option','played-magnetic-resource-option','sale-reward-counter-option','purchase-trinket-resource-option','purchase-trinket-growth-option','purchase-trinket-coin-option','scout-discover-option','wandering-sale-spell-option','sale-random-minion-option','nobundo-spell-copy-option','activation-random-resource-option','activation-hand-relief-option','cthun-end-turn-option','next-spell-discount-option'].includes(e.kind)
    ||!Object.entries(stamp).every(([k,v])=>e[k]===v)||e.actualGainConfirmed!==false||e.currentGoldGain!==0
    ||!Number.isFinite(e.value)||e.value<0||e.value>(ordinary||randomSteal?Number.MAX_VALUE:['hero-power-schedule-option','zerg-unlock-option'].includes(e.kind)?.85:e.kind==='discard-resource-option'?.65*e.projectedCount:e.kind==='activation-random-resource-option'&&e.resourceKind==='cast-random-spells'?Number.MAX_VALUE:e.kind==='hero-stock-resource-option'?2:e.kind==='hero-refresh-option'?.33:e.kind==='hero-random-gold-option'?.55:e.kind==='next-spell-discount-option'?.85:e.kind==='cthun-end-turn-option'?4:e.kind==='golden-current-cast-option'||copiedSpell||e.kind==='hero-hand-relief-option'?Number.MAX_VALUE:['dark-discover-option','dark-hand-relief-option'].includes(e.kind)?2.05:e.kind==='hero-choice-open-option'&&['generate-blood-gems','generate-lantern-light'].includes(e.expected?.kind)||resource&&['generate-blood-gems','generate-lantern-light'].includes(e.resourceKind)?Number.MAX_VALUE:['hero-choice-open-option','demon-bait-feed-option','activation-random-resource-option','activation-hand-relief-option'].includes(e.kind)?2:randomShop ? .8*(e.castCount===undefined?1:e.castCount) :scout ? 2*(.4+.18*7) : triple||locked ? heldDiscoveryCount*(.4+.18*7) : discovery ? .4+.18*7 : resource?option?.value??.8:.8)
    ||e.kind==='hero-power-schedule-option'&&!heroSchedulePendingBound(ctx,e,cards)
    ||e.kind==='hero-hand-relief-option'&&(e.pendingCount!==0||e.scope!=='conditional-after-play-observation'
      ||!(ctx.heroPowers||[]).some(p=>(p.id??p.entityId)===e.sourceEntityId&&p.cardId===e.sourceCardId&&p.used!==true))
    ||e.kind==='hero-hand-relief-option'&&e.stockExpected&&(!_modUtil.isDeepStrictEqual(e.stockExpected,
      heroStockBinding(ctx,e.source,cards,e.stockExpected.target,e.stockExpected.targetValue))
      ||e.value!==Math.max(0,e.stockExpected.value-_reqValueLedger().goldUtility(e.cost)))
    ||e.kind==='dark-hand-relief-option'&&(e.pendingCount!==0||e.scope!=='conditional-after-play-observation'
      ||e.sourceCardId!=='BG36_Button_DarkGift'||e.expected?.sourceEntityId!==e.sourceEntityId
      ||e.expected?.sourceCardId!==e.sourceCardId||e.expected?.handCount!==ctx.hand.length||e.expected?.cost!==e.cost
      ||e.value!==Math.max(0,e.expected.value-_reqValueLedger().goldUtility(e.cost)))
    ||(triple||locked)&&(!Number.isInteger(e.tier)||e.tier<1||e.tier>7
      ||!Number.isSafeInteger(heldDiscoveryCount)||heldDiscoveryCount<1||e.pendingCount!==heldDiscoveryCount
      ||e.value!==heldDiscoveryCount*(triple ? .4+.18*e.tier : lockedDiscoveryPrior(ctx,e.tier)))
    ||randomShop&&(e.sourceCardId!=='BG34_444'||![e.attack,e.health].every(Number.isSafeInteger)
      ||e.attack<0||e.health<0||e.attack+e.health<=0
      ||!Number.isSafeInteger(e.castCount===undefined?1:e.castCount)||(e.castCount===undefined?1:e.castCount)<1
      ||e.value!==randomShopBuffIncrement(ctx,e.attack,e.health,e.castCount??1)||e.pendingCount!==0)
    ||discovery&&(e.value!==discoverPrior(e.discoveryKind,e.tier)||e.pendingCount!==1)
    ||resource&&(!quantity||!Number.isSafeInteger(e.pendingCount)||e.pendingCount<1||e.pendingCount>quantity.requestedCount
      ||e.pendingCount!==quantity.requestedCount&&!['generate-blood-gems','generate-coupled-random-minions'].includes(e.resourceKind)
      ||e.requestedCount!=null&&(e.requestedCount!==quantity.requestedCount||e.burnedCount!==quantity.requestedCount-e.pendingCount)
      ||!_modUtil.isDeepStrictEqual(e.bloodGemCopies,quantity.bloodGemCopies)
      ||e.value!==generatedResourceValue(e.resourceKind,{...ctx,cards},e.pendingCount,{contract:true})?.value)
    ||resource&&e.resourceKind==='find-third-copy'&&(!Number.isSafeInteger(e.wishesRemaining)||e.wishesRemaining<1||e.wishesRemaining>3
      ||!e.eligiblePairs?.length||!_modUtil.isDeepStrictEqual(e.eligiblePairs,thirdCopyPairs(ctx,cards)))
    ||randomSteal&&!_reqHandKnownSpells().randomStealPendingBound(ctx,e)
    ||spellRefresh&&!require('./targeted-shop-refresh').pendingBound(ctx,e,cards)
    ||ordinary&&!_reqHandKnownSpells().ordinaryDiscoveryPendingBound(ctx,e)
    ||e.kind==='zerg-unlock-option'&&!zergUnlockPendingBound(ctx,e,cards)
    ||e.kind==='hero-dig-progress-option'&&!require('./eudora-dig-progress').pendingBound(ctx,e,cards)
    ||e.kind==='hero-pot-progress-option'&&!require('./cookie-pot').pendingBound(ctx,e,cards)
    ||e.kind==='hero-choice-open-option'&&!require('./hero-choice-opener').pendingBound(ctx,e,cards)
    ||e.kind==='dark-discover-option'&&!_reqDarkDiscovery().pendingBound(ctx,e)
    ||e.kind==='golden-current-cast-option'&&!require('./golden-hammer').pendingBound(ctx,e,cards)
    ||e.kind==='demon-bait-feed-option'&&!require('./demon-bait-growth').pendingBound(ctx,e,cards)
    ||sale&&!require('./sale-reward-counter').pendingBound(ctx,e,cards)
    ||purchase&&!require('./purchase-trinket-resources').pendingBound(ctx,e,cards)
    ||purchaseOutcome&&!require('./purchase-trinket-outcomes').pendingBound(ctx,e,cards)
    ||scout&&!require('./scout-sale-effect').pendingBound(ctx,e,cards)
    ||copiedSpell&&!require('./nobundo-spell-copy').pendingBound(ctx,e,cards)
    ||e.kind==='activation-random-resource-option'&&!_reqActivationRandomResource().pendingBound(ctx,e)
    ||e.kind==='cthun-end-turn-option'&&!require('./cthun-growth').pendingBound(ctx,e,cards)
    ||e.kind==='next-spell-discount-option'&&!spellDiscountPendingBound(ctx,e,cards)
    ||e.kind==='hero-random-gold-option'&&!randomGoldPendingBound(ctx,e,cards)
    ||e.kind==='hero-refresh-option'&&!heroRefreshPendingBound(ctx,e,cards)
    ||e.kind==='hero-stock-resource-option'&&!heroStockPendingBound(ctx,e,cards)
    ||e.kind==='activation-hand-relief-option'&&!_reqActivationRandomResource().reliefBound(ctx,e)
    ||e.kind==='arcane-replacement-option'&&!require('./arcane-alteration').pendingBound(ctx,e,cards)
    ||magnetic&&(!Number.isSafeInteger(e.pendingCount)||e.pendingCount<1||!Number.isSafeInteger(e.requested)||e.requested<e.pendingCount
      ||!Number.isSafeInteger(e.handMax)||e.handMax<1||ctx.handMax!==e.handMax
      ||!Number.isSafeInteger(e.handBeforeCount)||e.handBeforeCount<1||e.handBeforeCount>e.handMax
      ||ctx.hand.length!==e.handBeforeCount-1||e.pendingCount!==Math.min(e.requested,e.handMax-e.handBeforeCount+1)
      ||e.burned!==e.requested-e.pendingCount||!Array.isArray(e.poolIds)||!e.poolIds.length
      ||!['BG34_170','BG34_170_G'].includes(e.sourceCardId)
      ||!ctx.ownedHandBaseline?.some(s=>s.id===e.sourceEntityId&&s.cardId===e.sourceCardId&&s.tags?.ZONE==='HAND'&&s.tags.CONTROLLER===ctx.playerId)
      ||!(ctx.board||[]).some(s=>s.id===e.sourceEntityId&&s.cardId===e.sourceCardId)
      ||e.value!==Math.min(.8,.35*e.pendingCount))
    ||randomBuff&&(![e.attack,e.health,e.count,e.recipientCount].every(Number.isSafeInteger)
      ||e.attack<0||e.health<0||e.attack+e.health<=0||e.count<=0||e.recipientCount<=0||e.recipientCount>e.count
      ||e.value!==Math.min(.8,.15*(e.attack+e.health)*e.recipientCount)))continue;
   seen.add(key);
   if(e.kind==='hero-power-schedule-option'){
    entries.push(priceHeroScheduleCapacity(ctx,e));
   }else if(magnetic){
    // Quantity keeps its existing random-card prior. Only observed global
    // quality adds a separate, discounted next-use opportunity; neither
    // amount creates an owned card, a buff, or a first-use growth event.
    const quality=magneticQualityOpportunity(ctx,cards,e.pendingCount);
    entries.push({...e,value:e.value+quality.value,quantityValue:e.value,qualityValue:quality.value,quality});
   }else {
    const randomMinionActivation=e.kind==='activation-random-resource-option'&&e.resourceKind==='generate-random-minion'
     ||e.kind==='activation-hand-relief-option'&&e.expected?.resourceKind==='generate-random-minion'
     ?_reqActivationRandomResource().inspect(ctx,{kind:'activate',entityId:e.sourceEntityId,cardId:e.sourceCardId}):null,
     randomMinionValue=randomMinionActivation?(e.kind==='activation-hand-relief-option'
      ?Math.max(0,randomMinionActivation.value-_reqValueLedger().goldUtility(randomMinionActivation.cost))
      :randomMinionActivation.value):null,
     generatedKind=resource?e.resourceKind:e.kind==='hero-choice-open-option'&&e.expected?.policy==='arrival'?e.expected.kind:null,
     generationUse=['generate-blood-gems','generate-lantern-light'].includes(generatedKind)
      ?generatedResourceValue(generatedKind,{...ctx,cards},e.pendingCount):null,
     priced=generationUse?{...e,value:generationUse.value,boundValue:e.value,generationUse}
      :randomMinionValue!==null?{...e,value:randomMinionValue,...(randomMinionValue!==e.value?{boundValue:e.value}:{})}:e;
    const discoverGrowth=['triple-discover-option','hero-minion-discover-option','hero-choice-open-option','scout-discover-option','dark-discover-option','arcane-replacement-option'].includes(e.kind)
      ?require('./hookfang-discovery').conditionalValue(ctx,e,cards):null;
    entries.push(discoverGrowth?{...priced,value:priced.value+discoverGrowth.value,discoveryGrowth:discoverGrowth}:priced);
   }
  }
 }
 entries.push(...require('./cookie-pot').ownedEntries(ctx,cards,entries.filter(e=>e.kind==='hero-pot-progress-option').map(e=>e.sourceEntityId)));
 return {total:entries.reduce((n,e)=>n+(e.pricedValue??e.value),0),pendingCount:entries.reduce((n,e)=>n+(e.pendingCount||0),0),entries,
  scope:'conditioned-policy-assets-not-received-resources',actualGainConfirmed:false};
}
module.exports={projectPiratePowerDiscount,zergUnlockPrior,zergUnlockBinding,zergUnlockActionValid,captureZergUnlock,verifyZergUnlock,captureHeroStock,verifyHeroStock,stockKinds,heroStockPrior,heroStockBinding,heroStockActionValid,refreshPriors,heroRefreshCost,heroRefreshBinding,heroRefreshActionValid,randomGoldPrior,randomGoldBinding,randomGoldActionValid,spellDiscountActionValid,spellDiscountPrior,spellDiscountBinding,generatedResourceValue,generatedResourcePolicy,generatedResourceQuantity,randomTavernSpellPrior,randomShopBuffPrior,randomShopBuffIncrement,heroResourceAudit,compareHeroUpgrade,knownHeroIncome,currentHeroIncome,currentFundingCandidates,currentFundingOptions,fundingActionGain,captureHeroIncome,validateHeroIncome,verifyHeroIncome,flightStagePolicy,flightStageBinding,flightRouteOption,projectConditionedOpportunity,conditionedOpportunityPotential,randomBoardBuffOption,magneticBattlecryOption,discoverPrior,lockedDiscoveryPrior,thirdCopyPairs,opportunityNeedsObservation};
module.exports.randomSpellCastOpportunity=randomSpellCastOpportunity;
