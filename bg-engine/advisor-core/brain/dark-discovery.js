'use strict';
const _modUtil = require('node:util');
const PREVIOUS_SOURCE={patch:'37.0.1',url:'https://us.forums.blizzard.com/en/hearthstone/t/3701-hotfix-patch/166622',sha256:'03d0d22d7eaab9f6b2d8d3937ceac52f39f50c4c7e6eb0aa325ed809d2a3e2fc'};
const SOURCE={patch:'37.0.2',date:'2026-11-04',url:'https://hs.blizzard.cn/news/24307311/index.html#item3'};
const mechanisms=require('../data/dark-gift-mechanisms.json');
const {discoverOfferPolicy:offerRules,openingGiftPool,publishedPairExclusions}=mechanisms;
const catalogRecords=require('../data/card-catalog.json').records;
const {season15GiftSource}=require('../data/season15-dark-gift-sources');
const DOUBLE_VISION='BG36_MidGameEffect_000t11', DISCOVERY_SOURCE='BG36_MidGameEffect_010';
const BUTTON='BG36_Button_DarkGift';
const BUTTON_RULE=Object.freeze({firstRound:3,offerCount:3,rewardCount:1,maxUses:3,usesSlot:2,
 minTierSlot:3,maxTierSlot:4,readinessTag:'EXHAUSTED'});
const isGiftChoice=source=>source===DISCOVERY_SOURCE;
let _vis,_src;
const visMod=()=>_vis??(_vis=require('../data/current-visible-state'));
const srcMod=()=>_src??(_src=require('./spell-runtime-context'));
function giftOfferPolicy(ctx){
 const rule=offerRules,
  round=Number.isSafeInteger(ctx?.turn)&&ctx.turn>0?Math.ceil(ctx.turn/2):ctx?.round;
 const currentRound=Number.isSafeInteger(round)?round:null;
 const earlier=currentRound===rule.earlierRound.round?rule.earlierRound:null;
 const minimum=currentRound>=rule.fromRound?rule.minimumMajorityTypeChoices:earlier?.minimum??null;
 return {round:currentRound,fromRound:rule.fromRound,minimumMajorityTypeChoices:minimum,
  publishedTiers:rule.publishedMinions.tiersByRound[currentRound]??null,
  rewardCount:rule.rewardCount,scope:rule.scope,source:earlier?.source??SOURCE};
}
function runtime(button,{gold,handSize,tier,handMax=10}){
 const t=button?.tags||{},cost=t.COST,lo=t.TAG_SCRIPT_DATA_NUM_3,hi=t.TAG_SCRIPT_DATA_NUM_4,uses=t.TAG_SCRIPT_DATA_NUM_2;
 if(t[BUTTON_RULE.readinessTag]===1&&visMod().currentTag(button,BUTTON_RULE.readinessTag))return null;
 if(![cost,lo,hi].every(Number.isSafeInteger)||cost<0||lo<1||hi<lo||hi>7
  ||!Number.isSafeInteger(gold)||gold<cost||!Number.isSafeInteger(handSize)||handSize<0
  ||!Number.isSafeInteger(handMax)||handMax<=0||handSize>=handMax
  ||!Number.isSafeInteger(tier)||tier<1||tier>7||uses!=null&&(!Number.isSafeInteger(uses)||uses<=0))return null;
 return {cost,lo,hi,usesRemaining:uses??null,forecastStatus:'live-tier-range-unknown-reward',
  utility:Math.max(0.1,0.55+0.25*((lo+hi)/2-tier)),unknown:['discovered-card','dark-gift','complete-payoff']};
}
function binding(ctx,button,cardFor){
 const context=srcMod().stamp(ctx);
 if(!context||button?.cardId!==BUTTON||button.tags?.CONTROLLER!==context.playerId
  ||button.tags.ZONE!=='PLAY'||button.tags.CARDTYPE!=='GAME_MODE_BUTTON')return null;
 const offerPolicy=giftOfferPolicy(ctx),c=typeof cardFor==='function'?cardFor(BUTTON):null,
  r=runtime(button,{gold:ctx.gold,handSize:ctx.hand?.length,tier:ctx.tier,handMax:ctx.handMax});
 if(offerPolicy.round<BUTTON_RULE.firstRound||!Number.isSafeInteger(button.id)||button.id<=0
  ||c?.id!==button.cardId||c.dbfId!==132531||c.type!=='Game_mode_button'||c.set!=='Battlegrounds'
  ||c.text!==catalogRecords[button.cardId].printed.templateText||!r)return null;
 return {schema:'current-dark-discovery/v1',context,sourceEntityId:button.id,sourceCardId:button.cardId,
  sourceController:button.tags.CONTROLLER??null,sourceZone:button.tags.ZONE??null,
  cost:r.cost,lo:r.lo,hi:r.hi,usesRemaining:r.usesRemaining,tier:ctx.tier,handCount:ctx.hand.length,handMax:ctx.handMax,
  pendingCount:BUTTON_RULE.rewardCount,value:r.utility,currentGoldGain:0,actualGainConfirmed:false,offerPolicy};
}
function validateAction(state,action,cardFor){
 const ctx=srcMod().fromState(state,cardFor),raw=state.entities.get(action.entityId),
  source=raw&&(state.currentEntity?.(raw)??raw),x=ctx&&binding(ctx,source,cardFor);
 return action.kind==='darkGift'&&!!x&&_modUtil.isDeepStrictEqual(x,action.darkDiscoveryExpected)
  &&require('../actions').legalActions(state,state.parser?.options).some(a=>a.kind==='darkGift'&&a.entityId===action.entityId);
}
function pendingEntry(before,candidate,cards){
 if(candidate.action.kind!=='darkGift'||!candidate.terminal)return null;
 const x=binding(before,candidate.darkDiscoverySource,id=>cards?.getCard?.(id,false)),
  action=candidate.actionForState?candidate.actionForState(before):candidate.action;
 if(!x||candidate.cost!==x.cost||!_modUtil.isDeepStrictEqual(x,action?.darkDiscoveryExpected))return null;
 return {...x.context,kind:'dark-discover-option',sourceEntityId:x.sourceEntityId,sourceCardId:x.sourceCardId,
  expected:x,pendingCount:1,value:x.value,currentGoldGain:0,
  conditions:['observe-actual-source-bound-choice','observe-selected-owned-card','observe-actual-dark-gift-application']};
}
function pendingBound(ctx,e){
 const x=e.expected,r=x&&runtime({tags:{COST:x.cost,TAG_SCRIPT_DATA_NUM_3:x.lo,TAG_SCRIPT_DATA_NUM_4:x.hi,
  ...(x.usesRemaining==null?{}:{TAG_SCRIPT_DATA_NUM_2:x.usesRemaining})}},
  {gold:x.cost,handSize:x.handCount,tier:x.tier,handMax:x.handMax});
 return x?.schema==='current-dark-discovery/v1'&&!!r&&e.sourceCardId===BUTTON
  &&e.sourceEntityId===x.sourceEntityId&&e.sourceCardId===x.sourceCardId&&e.pendingCount===1&&e.value===r.utility
  &&ctx.flags?.darkDiscoveryUsed?.[x.sourceEntityId]===true&&ctx.hand.length===x.handCount&&ctx.handMax===x.handMax&&ctx.tier===x.tier
  &&_modUtil.isDeepStrictEqual(srcMod().stamp(ctx),x.context);
}
function giftEligibility(minion,giftId,{round=null,originCardId=null}={}){
 const id=minion?.cardId||minion?.id,tier=minion?.tags?.TECH_LEVEL??minion?.tier;
 const gift=String(giftId||'').replace(/e$/,'');
 const opening=originCardId===openingGiftPool.powerCardId;
 const standard=offerRules.publishedMinions.tierAppliesTo.includes(originCardId);
 const pair=standard||opening?publishedPairExclusions[catalogRecords[id]?.identity.canonicalId??id]:null;
 if(pair&&(pair.giftCardIds==='all'||pair.giftCardIds.includes(gift)))
  return {eligible:false,status:'excluded-by-published-offer-rules',source:{url:pair.source}};
 const previousExcluded=id==='BG23_318'&&gift==='BG36_MidGameEffect_000t16'
  ||/^BG36_360(?:_G)?(?:t\d+)?$/.test(id||'')&&tier===4&&gift==='BG36_MidGameEffect_000t15'
  ||['BG36_849','BG36_849_G'].includes(id)&&gift==='BG36_MidGameEffect_000t60';
 const patchExcluded=['BG34_405','BG34_405_G'].includes(id)&&gift==='BG36_MidGameEffect_000t79',
  window=mechanisms.rules[gift]?.offerRounds,
  outsideWindow=(standard||originCardId===null)&&window&&Number.isSafeInteger(round)
   &&(round<window.first||window.last!=null&&round>window.last),
  excluded=previousExcluded||patchExcluded;
 if(opening&&!excluded){
  const knownGift=openingGiftPool.giftCardIds.includes(gift);
  const knownFamily=openingGiftPool.familiesWithUnspecifiedVariant.some(family=>family.includes(gift));
  const eligible=(tier==null||tier===openingGiftPool.tier)&&(knownGift||knownFamily);
  return {eligible,status:!eligible?'outside-void-power-pool':knownFamily?'void-power-gift-variant-unpublished':'in-void-power-pool',
   sources:openingGiftPool.sources};
 }
 return {eligible:!excluded&&!outsideWindow,status:excluded?'excluded-by-current-hotfix'
   :outsideWindow?'outside-current-gift-offer-rounds':'no-known-hotfix-exclusion',
  source:previousExcluded?PREVIOUS_SOURCE:SOURCE,...(window?{offerRounds:window}:{}),
  ...(Number.isSafeInteger(round)?{round}:{} )};
}
const giftAttachments=new Map();
for(const r of Object.values(catalogRecords)){
 if(r.printed.type!=='ENCHANTMENT'||r.printed.rawTags?.IS_NIGHTMARE_BONUS!==1)continue;
 const root=Object.keys(mechanisms.rules)
  .find(id=>new RegExp('^'+id+'e[0-9]*$').test(r.identity.cardId));
 if(root)giftAttachments.set(r.identity.cardId,root);
}
// Candidate detection is not payoff authority. The effect-specific binders
// still check edition, slots, ownership, visibility and the current attachment.
const intrinsicNonCastForms=new Set(['BG36_360t4','BG36_360_Gt4','BG36_360t5','BG36_360_Gt5',
 'BG36_360t6','BG36_360_Gt6','BG36_360t9','BG36_360_Gt9']);
function intrinsicNonCastGift(e,cardFor){
 const c=typeof cardFor==='function'&&cardFor(e?.cardId),f=catalogRecords[e?.cardId];
 return intrinsicNonCastForms.has(e?.cardId)&&c?.id===e.cardId&&c.dbfId===f?.identity.dbfId
  &&c.type==='Minion'&&c.set==='Battlegrounds'&&c.tags?.HAS_DARK_GIFT===1&&f.printed.rawTags.HAS_DARK_GIFT===1
  &&c.text===(f.printed.templateText??f.printed.text);
}
function spentDoubleVision(e,entities){
 const t=e?.tags,gift=entities.get(t?.DARK_GIFT_ENTITY),g=gift?.tags,current=visMod().currentTag;
 if(gift?.cardId!==DOUBLE_VISION||g.CARDTYPE!=='SPELL'||g.IS_NIGHTMARE_BONUS!==1
  ||!['GRAVEYARD','REMOVEDFROMGAME'].includes(g.ZONE)||g.CONTROLLER!==t.CONTROLLER
  ||g.CREATOR!==t.CREATOR||entities.get(g.CREATOR)?.cardId!==DISCOVERY_SOURCE
  ||!current(e,'DARK_GIFT_ENTITY')||!current(gift,'ZONE'))return null;
 // The gift's application frame ended before cleanup cleared its target slot.
 const settled=gift.zoneTransitions?.some(move=>move.cardId===DOUBLE_VISION&&move.channel==='PowerTaskList'
  &&move.from==='PLAY'&&move.to==='GRAVEYARD'&&move.causes.some(c=>c.type==='POWER'&&c.cardId===DISCOVERY_SOURCE
   &&c.entityId===g.CREATOR&&c.owner===t.CONTROLLER));
 return settled?{entityId:gift.id,carrierId:e.id,cardId:e.cardId,controller:t.CONTROLLER}:null;
}
function giftCandidate(e,cardFor){
 const attachment=e?.enchantments?.some(a=>a.sourceTags?.IS_NIGHTMARE_BONUS===1
  ||typeof cardFor==='function'&&cardFor(a.cardId)?.tags?.IS_NIGHTMARE_BONUS===1);
 if(attachment)return true;
 if(Number.isSafeInteger(e?.tags?.DARK_GIFT_ENTITY)&&e.tags.DARK_GIFT_ENTITY>0){
  const spent=e.spentDoubleVision;
  return !(spent?.entityId===e.tags.DARK_GIFT_ENTITY&&spent.carrierId===(e.id??e.entityId)
   &&spent.cardId===e.cardId&&spent.controller===e.tags.CONTROLLER);
 }
 // These native nightmare forms carry HAS_DARK_GIFT in their own frozen
 // definition. Their shield/Rally/Battlecry-history/deathrattle effects do
 // not imply an extra cast attachment. Physical-play forms keep their own
 // existing trigger/boundary path; actual external gifts still bind above.
 if(intrinsicNonCastGift(e,cardFor))return false;
 return e?.tags?.HAS_DARK_GIFT===1||typeof cardFor==='function'&&cardFor(e?.cardId)?.tags?.HAS_DARK_GIFT===1;
}
function giftFlagsValid(e,{aura=false}={}){
 const t=e?.tags||{},current=visMod();
 return ['HAS_DARK_GIFT',...(aura?['AURA']:[])].every(k=>!Object.hasOwn(t,k)||t[k]===1&&current.currentTag(e,k));
}
function giftLink(e,a){
 const t=e?.tags||{},raw=a?.sourceTags||{},id=e?.id??e?.entityId,positive=n=>Number.isSafeInteger(n)&&n>0;
 if(!giftFlagsValid(e)||!positive(raw.CREATOR)||[id,a?.entityId].includes(raw.CREATOR))return null;
 const current=visMod(),mark={id:a.entityId,cardId:a.cardId,tags:raw,
  tagSnapshot:a.tagSnapshot,tagSources:a.tagSources};
 if(!Object.hasOwn(t,'HAS_DARK_GIFT')&&(!current.visible(e)||!current.visible(mark,{types:['ENCHANTMENT'],zones:['PLAY']})))return null;
 if(Object.hasOwn(t,'DARK_GIFT_ENTITY'))return positive(t.DARK_GIFT_ENTITY)&&t.DARK_GIFT_ENTITY===raw.CREATOR?'direct-current-tag':null;
 if(positive(t.COPIED_FROM_ENTITY_ID)&&t.COPIED_FROM_ENTITY_ID!==id
  &&positive(raw.COPIED_FROM_ENTITY_ID)&&raw.COPIED_FROM_ENTITY_ID!==a.entityId)return 'copied-current-attachment';
 if(Object.hasOwn(t,'COPIED_FROM_ENTITY_ID')||Object.hasOwn(raw,'COPIED_FROM_ENTITY_ID'))return null;
 return current.visible(e)&&current.visible(mark,{types:['ENCHANTMENT'],zones:['PLAY']})
  &&raw.IS_NIGHTMARE_BONUS===1&&raw.ATTACHED===id&&raw.CONTROLLER===t.CONTROLLER?'current-attached-source':null;
}
function observedGift(entity,enchantments=[]){
 const gifts=[...new Set(enchantments.map(e=>giftAttachments.get(e.cardId)).filter(Boolean))];
 return {cardIds:gifts,status:gifts.length?'observed':'unknown',eligibility:gifts.map(g=>giftEligibility(entity,g))};
}
function currentGiftRecords(state) {
 const parser=state.parser;
 if(parser?.gameType!=='GT_BATTLEGROUNDS')return null;
 return require('../data/season-card-data').seasonCardData(parser.clientBuild)?.catalog.records??null;
}
function currentGiftSource(state,choice) {
 const facts=currentGiftRecords(state);
 if(!facts||choice?.source!==DISCOVERY_SOURCE)return null;
 const source=state.entities.get(choice.sourceEntityId),creator=state.entities.get(source?.tags.CREATOR);
 const profile=season15GiftSource(creator?.cardId),owner=state.humanPlayer?.()?.playerId;
 if(!profile||source.cardId!==DISCOVERY_SOURCE||source.tags.CARDTYPE!=='SPELL'
  ||source.tags.CONTROLLER!==owner||creator.tags.CONTROLLER!==owner
  ||source.tags.CREATOR_DBID!==facts[creator.cardId]?.identity.dbfId
  ||source.tags.DISPLAYED_CREATOR!==creator.id||!profile.from.includes(creator.tags.ZONE))return null;
 if(creator.cardId==='BG37_Giant_885'&&(source.tags['1715']!==creator.id
  ||choice.countMin!==1||choice.countMax!==1||choice.cardIds?.length!==3
  ||!choice.cardIds.every(id=>facts[id]?.printed.type==='MINION'&&facts[id].printed.tier===6)))return null;
 return {profile,source,creator,facts};
}
function giftChoiceScope(state,choice) {
 const current=currentGiftSource(state,choice);
 if(currentGiftRecords(state)&&!current)return null;
 const options=current?{
  maxSelections:current.profile.maxSelections,allowOpening:current.profile.family==='hero-opening',
 }:undefined;
 return require('../bg-choice').ownedRecruitChoiceScope(state,choice,options);
}
function offerOrigin(state,scope){
 if(scope?.sourceCardId!==DISCOVERY_SOURCE)return null;
 if(currentGiftRecords(state))return currentGiftSource(state,state.pendingChoice)?.creator.cardId??null;
 const source=state.entities.get(scope.sourceEntityId);
 if(source?.cardId!==DISCOVERY_SOURCE||source.tags.CONTROLLER!==scope.playerId)return null;
 const creator=state.entities.get(source.tags.CREATOR);
 if(creator?.tags.CONTROLLER!==scope.playerId||catalogRecords[creator.cardId]?.identity.dbfId!==source.tags.CREATOR_DBID)
  return null;
 return creator.cardId;
}
function offeredGiftCardId(state,entity,scope){
 if(scope?.sourceCardId!==DISCOVERY_SOURCE||!state.pendingChoice.entityIds.includes(entity.id))return null;
 const t=entity.tags,gift=state.entities.get(t.DARK_GIFT_ENTITY),facts=currentGiftRecords(state);
 return t.ZONE==='SETASIDE'&&t.CONTROLLER===scope.playerId&&t.CREATOR===scope.sourceEntityId
  &&visMod().currentTag(entity,'DARK_GIFT_ENTITY')&&gift&&Object.hasOwn(mechanisms.rules,gift.cardId)
  &&(!facts||facts[gift.cardId]?.availability.channels.darkGift===true&&!facts[gift.cardId].availability.channels.duosExclusive)
  &&gift.tags.CONTROLLER===scope.playerId&&gift.tags.CREATOR===scope.sourceEntityId?gift.cardId:null;
}
function projectDoubleVision(offer,ctx,cards,ordinaryForm){
 const scope=ctx.discoveryHandScope;
 if(offer.darkGiftCardId!==DOUBLE_VISION||scope?.sourceCardId!==DISCOVERY_SOURCE
  ||!scope.offers.some(e=>e.id===offer.id&&e.cardId===offer.cardId))return null;
 const source={...offer,tags:{...offer.tags},enchantments:(offer.enchantments||[])
  .filter(a=>a.cardId!==DOUBLE_VISION+'e2')};
 delete source.tags.DARK_GIFT_ENTITY;
 delete source.tags.HAS_DARK_GIFT;
 const freeSlots=ctx.handMax-ctx.hand.length;
 if(!(freeSlots>=1))return {source,copy:null,reason:'double-vision-second-arrival-capacity-unobserved'};
 if(!ordinaryForm||!['ATK','HEALTH'].every(k=>visMod().currentTag(offer,k)&&Number.isSafeInteger(offer.tags[k]))
  ||offer.tags.HEALTH<=0)return {source,copy:null,reason:'double-vision-offer-form-unobserved'};
 const undead=require('./undead-player-bonus'),cardFor=id=>cards?.getCard?.(id,false),
  layer=undead.layerFor(source,ctx,cardFor),included=undead.observedDiscoverLayer(source,ctx,layer,cardFor);
 if(layer.status!=='known'||!undead.knownHealth(layer))
  return {source,copy:null,reason:layer.reason};
 // Both hand arrivals receive the owner aura. Keep the menu's body intact
 // so the merge can strip and reapply that shared layer only once.
 const marker={schemaVersion:1,status:'bound',attack:layer.attack,health:layer.health,scope:'current-own-player-aura'},
  arrival={...source,currentUndeadPlayerBonus:marker,tags:{...source.tags,ZONE:'HAND',
   ATK:source.tags.ATK+layer.attack-(included?.attack??0),HEALTH:source.tags.HEALTH+layer.health-(included?.health??0)}};
 if(freeSlots<2)return {source,arrival,copy:null,reason:'double-vision-second-arrival-capacity-unobserved'};
 const model=require('./minion-copy'),copy=model.projectCopiedForm(arrival,{
   entityId:'double-vision:'+offer.id,controller:ctx.playerId,position:0});
 model.projectCopiedAbilities(arrival,copy,ctx,cards);
 copy.tags.ZONE='HAND';
 copy.currentUndeadPlayerBonus=marker;
 return {source,arrival,copy};
}
module.exports={runtime,binding,validateAction,pendingEntry,pendingBound,giftEligibility,giftOfferPolicy,offerOrigin,observedGift,offeredGiftCardId,projectDoubleVision,giftCandidate,giftFlagsValid,giftLink,intrinsicNonCastGift,spentDoubleVision,isGiftChoice,currentGiftRecords,currentGiftSource,giftChoiceScope,SOURCE,BUTTON,BUTTON_RULE,DISCOVERY_SOURCE};
