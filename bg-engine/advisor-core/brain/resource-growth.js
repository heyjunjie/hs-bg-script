'use strict';
const _reqSeason15TimewarpedDiscard = () => require('./season15/timewarped-discard');
const _reqDataCurrentActivity = () => require('../data/current-activity');
const _modUtil = require('node:util');
const _reqDemonBaitGrowth = () => require('./demon-bait-growth');
const _reqSdkDiscardGrowth = () => require('./sdk-discard-growth');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqCurrentFleshlingSource = () => require('./current-fleshling-source');
const _reqFelboarSpellCounter = () => require('./felboar-spell-counter');
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
const _reqSpendChest = () => require('./spend-chest');
const _reqWanderingSpellLink = () => require('./wandering-spell-link');
const _reqGlobalInfoState = () => require('./global-info-state');
const _reqHammerAuraGrowth = () => require('./hammer-aura-growth');
const _reqPlayedResourceGrowth = () => require('./played-resource-growth');
const _reqGrowingOoze = () => require('./season15/growing-ooze');
// Shared, source-bound resource callbacks. Generated identities remain planning
// placeholders; this module grants neither legal options nor input authority.
const {deityReady}=require('./deity-state');
const plain=s=>String(s||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const id=e=>e?.id??e?.entityId;
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const discardSelfCastKinds={BG36_301t:'stats-all-friendly',BG36_371:'stats-deity'};
const discardKinds=new Set(['generate-tavern-spell','generate-aberration','grow-tavern-spells','discard-for-blood-gems',
 'discard-for-deity','discard-reborn-aberrations','discard-for-board-blood-gems']);
const isDiscardKind=kind=>discardKinds.has(kind);
const DISCARD_SHRINE='BG36_MagicItem_406';
function discardShrinePayout(ctx,discarded,cards){
 if(!['SPELL','BATTLEGROUND_SPELL'].includes(discarded?.tags?.CARDTYPE))return [];
 const rows=(ctx.trinkets||[]).filter(e=>e.cardId===DISCARD_SHRINE&&!e.tags.SILENCED&&!e.tags.DORMANT);
 if(!rows.length)return [];
 const card=cards?.getCard?.(DISCARD_SHRINE,false),current=_reqDataCurrentVisibleState(),
  text='在你弃掉一张法术牌后，随机获取一张畸变怪。';
 if(card?.id!==DISCARD_SHRINE||card.dbfId!==134319||card.type!=='Battleground_trinket'
  ||card.set!=='Battlegrounds'||card.spellSchool!=='GREATER_TRINKET'||plain(card.text)!==text
  ||rows.some(e=>e.tags.CONTROLLER!==ctx.playerId||e.tags.BACON_TRINKET!==1
   ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
   ||e.tags.CARDTEXT!=null&&plain(e.tags.CARDTEXT)!==text))return null;
 return rows;
}
function discardShrineCapacity(ctx,discarded,quantity,cards){
 const shrines=discardShrinePayout(ctx,discarded,cards),room=ctx.handMax-ctx.hand.length+1;
 if(!shrines?.length||!integer(room)||room>=quantity+shrines.length)return null;
 return {..._reqResourcePaymentJoin().sharedSlotAllocations(quantity,shrines.length,room),
  sourceEntityIds:shrines.map(id),sourceOrderKnown:false};
}
function discardSelfCastPrimary(spell,cardFor){
 const kind=discardSelfCastKinds[spell?.cardId];
 if(!kind||!require('./tavern-spell-primary').primaryDefinitionMatches(spell.cardId,cardFor(spell.cardId)))return null;
 const {TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health}=spell.tags;
 return [attack,health].every(integer)?{kind,duration:'permanent',attack,health}:null;
}
const active=(e,p)=>e.tags?.CONTROLLER===p&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
 &&!e.tags.SILENCED&&!e.tags.DORMANT;
const RULES={
 BG36_109:'每当一张牌被置入你的手牌，使你的神明获得+{0}/+{1}。',
 BGFYM_005:'每当你弃掉一张牌，使你的神明获得+{0}/+{1}并提升此效果。',
 BG36_114:'在你的回合结束时，使你最左边的随从获得+{0}/+{1}。（在本局对战中你每弃掉一张牌都会提升！）',
 BG31_843:'在你出售一个元素后，获得+{0}/+{1}。'
};
const COLOSSUS = { BG31_360: 1, BG31_360_G: 2 };
function soldStats(entity){
 const current=_reqDataCurrentVisibleState(),{ATK:attack,HEALTH:health,DAMAGE:damage=0}=entity.tags;
 return [attack,health,damage].every(integer)&&health>damage&&['ATK','HEALTH'].every(key=>current.currentTag(entity,key))
  ?{entityId:id(entity),cardId:entity.cardId,attack,health,damage}:null;
}
function colossusSource(entity,cards,owner,sold){
 const card=cards?.getCard?.(entity.cardId,false),fixed=_modDataCardCatalog.records[entity.cardId],multiple=COLOSSUS[entity.cardId];
 if(!sold||sold.damage||card?.dbfId!==fixed.identity.dbfId||card.type!=='Minion'||card.set!=='Battlegrounds'
  ||card.text!==fixed.printed.templateText||[entity.tags.CARDTEXT,entity.cardText].some(text=>text!=null&&plain(text)!==plain(card.text))
  ||!(_reqDataCurrentVisibleState().visible(entity,{types:['MINION'],zones:['PLAY']})
   ||require('./planning-state').isGeneratedProjection(entity))
  ||!['SILENCED','DORMANT'].every(key=>_reqDataCurrentActivity().read(entity,key).value===false))return null;
 const attack=sold.attack*multiple,health=sold.health*multiple;
 return [attack,health].every(integer)?{base:'BG31_360',family:'sold-elemental-copied-stats',entityId:id(entity),cardId:entity.cardId,
  owner,attack,health,repeats:1,ruleText:card.text}:null;
}
function saleGrowthDefinition(cardId,cards){
 if(!/^BG31_843(?:_G)?$/.test(cardId))return null;
 const c=cards?.getCard?.(cardId,false),f=_modDataCardCatalog.records[cardId],
  text='在你出售一个元素后，获得+{0}/+{1}'+(cardId.endsWith('_G')?'，触发两次':'')+'。';
 return c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===f.printed.templateText&&plain(c.text)===text
  &&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n)?c:null;
}
function originalParameters(cardId,cards){
 if(cards?.cardsSource?.immutable!==true||cards.cardsSource.sha256!=='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299'
  ||!saleGrowthDefinition(cardId,cards))return null;
 return Array.from({length:6},(_,i)=>_modDataCardCatalog.records[cardId].printed.scriptSlots[i]??null);
}
function originalSourceDefinition(cardId,cards){
 const growth=originalParameters(cardId,cards);
 if(growth)return {schema:'current-sale-growth-parameters/v1',family:'sold-elemental-self-growth',parameters:growth};
 const model=_reqDemonBaitGrowth(),bait=model.originalParameters(cardId,cards);
 if(bait)return {schema:'current-sale-growth-parameters/v1',family:'sold-minion-bait-stock',parameters:bait};
 const battlecry=model.originalBattlecryParameters(cardId,cards);
 return battlecry?{schema:'current-battlecry-stock-parameters/v1',family:'demon-bait-battlecry-stock',parameters:battlecry}:null;
}
function sourceRule(e,cards,p,board,projectedOrder=false){
 if(!active(e,p))return null;
 if(/^BG31_843(?:_G)?$/.test(e.cardId)){
  const current=_reqDataCurrentVisibleState(),activity=_reqDataCurrentActivity(),slots=require('../data/current-script-slots'),
   c=saleGrowthDefinition(e.cardId,cards),copy=require('./minion-copy'),
   pair=[slots.read(e,1).value,slots.read(e,2).value],golden=e.cardId.endsWith('_G');
  if(!c||!(current.visible(e,{types:['MINION'],zones:['PLAY']})
    ||copy.originalParameterSource(e,p,cards)||copy.historyCopySource(e,p)||require('./triple-reward').mergedFormSource(e,p))
   ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
   ||!pair.every(integer)||!slots.unused(e,3)
   ||[e.tags.CARDTEXT,e.cardText].some(value=>value!=null
    &&![plain(c.text),plain(c.text.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1])))].includes(plain(value))))return null;
  return {base:'BG31_843',family:'sold-elemental-self-growth',entityId:id(e),cardId:e.cardId,owner:p,
   attack:pair[0],health:pair[1],repeats:golden?2:1,ruleText:c.text};
 }
 const current=_reqCurrentFleshlingSource();
 if(current.applicable(e,cards)){
  const rule=current.inspect(e,{cards,board,playerId:p,projectedOrder});return rule?{...rule,base:'BG36_114',currentFleshling:true}:null;
 }
 const base=e.cardId.replace(/_G$/,''),text=RULES[base];if(!text)return null;
 const c=cards?.getCard?.(e.cardId,false),a=e.tags.TAG_SCRIPT_DATA_NUM_1,h=e.tags.TAG_SCRIPT_DATA_NUM_2;
 if(c?.id!==e.cardId||c.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!==text
  ||e.tags.CARDTEXT!=null&&![text,text.replaceAll('{0}',String(a)).replaceAll('{1}',String(h))].includes(plain(e.tags.CARDTEXT))||![a,h].every(integer))return null;
 const golden=e.cardId.endsWith('_G'),step=golden?2:1;
 const incrementAttack=base==='BGFYM_005'?c.tags?.TAG_SCRIPT_DATA_NUM_1:1,
  incrementHealth=base==='BGFYM_005'?c.tags?.TAG_SCRIPT_DATA_NUM_2:1;
 if(base==='BGFYM_005'&&(![step,2*step].includes(incrementAttack)||incrementHealth!==step))return null;
 return {base,attack:a,health:h,entityId:id(e),cardId:e.cardId,incrementAttack,incrementHealth};
}
function arrivalOrders(entityIds,spellIds){
 const out=[];
 function visit(at,spells,prefix){
  if(out.length>2048)return;
  if(at===entityIds.length&&!spells.length){out.push(prefix);return;}
  if(at<entityIds.length){const e=entityIds[at];visit(at+1,spells,[...prefix,e===null?{unknownMinion:true}:typeof e==='object'?e:{entityId:e}]);}
  const seen=new Set();for(let i=0;i<spells.length;i++){const cid=spells[i];if(seen.has(cid))continue;seen.add(cid);
   visit(at,spells.filter((_,j)=>j!==i),[...prefix,{spellCardId:cid}]);}
 }
 visit(0,spellIds,[]);return out.length<=2048?out:null;
}
function growthLeaves(expected){return !expected?[]:expected.outcomeReceipts?expected.outcomeReceipts.flatMap(growthLeaves):[expected];}
function heroMinionMergePossible(ctx,entry,cards,race){
 const {copyEligibility,potentialCopies,requiredCopies}=require('./copy-eligibility'),
  {requestedCount}=entry.expected,held=[...ctx.board,...ctx.hand].filter(e=>e.tags?.CARDTYPE==='MINION'
   &&copyEligibility(e,cards).golden!==true),wild=held.filter(e=>e.cardId==='BG26_175').length;
 // Two unobserved draws can also complete an intrinsic two-copy minion.
 if(requestedCount>=2||wild||ctx.heroCardId==='BG34_HERO_002')return true;
 return held.some(e=>{
  const races=cards.getCard(e.cardId,false)?.races;
  return (!race||!races||races.includes(race)||races.includes('ALL'))
   &&potentialCopies(held,e.cardId,cards).length+requestedCount>=requiredCopies(ctx,e,cards);
 });
}
function applyResourceGrowth(before,draft,candidate,{cards,projectedOrder=false,captureBaseRecipients=false,enumerateArrivals=false,random=null,forecastBudget=null,randomRefreshBattlecry}={}){
 const action=candidate.action||{},p=before.playerId,events=[],sources=[],reasons=[],castSources=new Map();
 const collectCast=(source,casts)=>{
  const key=[source.family||'guide',source.entityId,source.attachmentId??''].join(':'),old=castSources.get(key);
  if(old){
   if(source.family==='spell-siphon'&&source.counterBefore!==old.source.counterBefore+old.casts)reasons.push('discard-cast-source-counter-chain-unbound');
   if(source.family==='felboar-countdown')old.source=_reqFelboarSpellCounter().merge(old.source,source);
   if(source.family==='tavern-cast-parameters')old.source=require('./tavern-cast-parameters').merge(old.source,source);
   old.casts+=casts;
  }else castSources.set(key,{source:structuredClone(source),casts});
 };
 if(!Number.isSafeInteger(p)||p<=0)return {events,sources,reasons};
 const discardGemModel=require('./trinket-specialists').discardGemTrinket;
 if(discardGemModel.present(before)&&discardGemModel.typedInput(before,candidate)
  &&enumerateArrivals&&!random&&!candidate.resourceArrivalChoices){
  // Expand this one resource stage with a single native random stream: any
  // arrival, discard listener and gem callback belongs to the same world.
  const source=(before.trinkets||[]).find(e=>e.cardId===discardGemModel.ID),
   all=_reqSdkEndTurn().enumerate(draft,id(source),{cards,forecastBudget,
    completeTransition:(working,branchRandom)=>{
     const resource=applyResourceGrowth(before,working,candidate,{cards,projectedOrder,captureBaseRecipients,
      enumerateArrivals:false,random:branchRandom,forecastBudget,randomRefreshBattlecry});
     if(resource.status)return resource;
     return {status:'modeled',nextState:working,events:resource.events,resource};
    }});
  if(all.status==='enumerated'){
   if(all.worlds.length>1)return {status:'terminal_outcomes',choices:all.worlds.map(w=>w.choices)};
   Object.assign(draft,all.worlds[0].draft);return all.worlds[0].result.resource;
  }
  return {events,sources,reasons:[all.reason??'discard-gem-complete-native-worlds-unobserved']};
 }
 random??=candidate.resourceArrivalChoices?{choices:candidate.resourceArrivalChoices,offset:0}:null;
 const sharedPrimary=draft.flags?.discardPrimarySharesSlots;
 if(sharedPrimary)delete draft.flags.discardPrimarySharesSlots;
 const additions=draft.hand.filter(e=>!before.hand.some(old=>id(old)===id(e)));
 const stockProjection=candidate.stockAcquisitionProjection;
 if(stockProjection){events.push(...stockProjection.events);sources.push(...stockProjection.sources);}
 const choice=action.heroChoiceExpected;
 const arrivalRule=choice?.policy==='arrival'?require('./hero-choice-opener').ARRIVAL_RULES[choice.kind]:null,
  heroArrival=arrivalRule&&draft.flags?.conditionedOpportunityObservationRequired?.entries
   .find(e=>e.kind==='hero-choice-open-option'&&e.sourceEntityId===action.entityId&&e.sourceCardId===action.cardId),
  heroSpells=arrivalRule?.type==='SPELL'&&(arrivalRule.cardId||arrivalRule.tavern)&&heroArrival,
  heroMinionCount=arrivalRule?.type==='MINION'&&!choice.target?heroArrival?.pendingCount??0:0,
  heroMinionMerge=heroMinionCount>0&&heroMinionMergePossible(before,heroArrival,cards,arrivalRule.race);
 const production=[require('./activation-spell-payout').arrival(before,draft,candidate,cards),
  require('./activation-gem-payout').arrival(before,draft,candidate,cards),
  heroSpells?{count:heroSpells.pendingCount,cardId:arrivalRule.cardId??null}:null].filter(e=>e?.count>0);
 if(production.length&&draft.flags?.automaticTriggerObservationRequired){
  reasons.push('known-primary-payout-with-unresolved-payment-output');production.length=0;
 }
 const castResources=action.guideSpellExpected?.generatedResources??[],
  producedSpells=production.flatMap(e=>Array(e.count).fill(e.cardId)).concat(
   castResources.filter(r=>r.resourceType==='TAVERN_SPELL').flatMap(r=>Array(r.arrivals).fill(r.generatedCardId??null)));
 const saleCounter=require('./sale-reward-counter'),salePayout=saleCounter.pendingEntry(before,candidate,cards),
  saleInspection=salePayout?.expected??(action.kind==='sell'?saleCounter.inspect(before,action,cards):null),
  joinedSale=_reqResourcePaymentJoin().joinedSaleCapacity(saleInspection),
  saleCount=salePayout?.pendingCount??joinedSale?.totalArrivals??0,
  randomSaleCount=joinedSale?0:action.randomMinionSaleExpected?.arrivals??0,
  saleDue=salePayout?.expected.sources.filter(s=>s.triggered)??[],
  fixedSaleSpells=saleDue.filter(s=>s.generatedCardId&&['Spell','Battleground_spell'].includes(cards?.getCard?.(s.generatedCardId,false)?.type)),
  allSaleSpells=fixedSaleSpells.length===saleDue.length&&new Set(fixedSaleSpells.map(s=>s.generatedCardId)).size===1,
  fullSaleCapacity=!!salePayout&&saleCount>0&&saleCount===salePayout.expected.requested,
  saleSpells=fullSaleCapacity?fixedSaleSpells.flatMap(s=>Array(s.quantity).fill(s.generatedCardId))
   :saleCount>0&&allSaleSpells?Array(saleCount).fill(fixedSaleSpells[0].generatedCardId):[];
 if(saleCount>0&&!fullSaleCapacity&&fixedSaleSpells.length&&!allSaleSpells)
  reasons.push('sale-reward-arrival-types-capacity-dependent');
 const wanderingCount=require('./wandering-sale').arrivalCount(before,draft,candidate,cards),
  wanderingMinions=require('./wandering-sale').arrivalCount(before,draft,candidate,cards,'MINION'),
  aberrationCount=require('./aberration-payout').arrivalCount(before,draft,candidate,cards),
  bountyCount=require('./bounty-supply').arrivalCount(before,draft,candidate,cards),
  chestCount=_reqSpendChest().arrivalCount(before,draft,candidate,cards),
  commonAdjustment=_reqResourcePaymentJoin().commonArrivalAdjustment(before,draft,candidate,id=>cards?.getCard?.(id,false));
 let acquiredCount=additions.length+producedSpells.length+saleCount+randomSaleCount+wanderingCount+wanderingMinions+aberrationCount+bountyCount+chestCount+commonAdjustment+(sharedPrimary?.totalArrivals??0);
 acquiredCount+=castResources.filter(r=>r.resourceType!=='TAVERN_SPELL').reduce((n,r)=>n+r.arrivals,0);
 if(stockProjection)acquiredCount+=stockProjection.arrivalCount-additions.length;
 const tripleArrivals=candidate.findThirdChoice&&draft.flags?.tripleRewardProjection?.arrivals;
 if(tripleArrivals?.count===2){
  acquiredCount++;
  events.push(...tripleArrivals.events);sources.push(...tripleArrivals.sources);
 }
 const heldSpell=action.seasonHeldSpellExpected;
 const tierSpell=heldSpell?.tierArrival&&candidate.actionForState
  ?candidate.actionForState(before)?.seasonHeldSpellExpected?.tierArrival:heldSpell?.tierArrival;
 const tierSpellArrivals=tierSpell&&!tierSpell.targetRaces?tierSpell.arrivals:0;
 const typedAcquiredCount=require('./minion-acquisition-native').arrivalCount(before,draft,candidate,cards)
  +heroMinionCount+tierSpellArrivals;
 const sdkPaymentArrivals=_reqResourcePaymentJoin().sdkArrivalCount(candidate);
 const pendingArrivals=heroMinionMerge?0:acquiredCount+typedAcquiredCount-(stockProjection?stockProjection.arrivalCount+(stockProjection.paymentCount||0):additions.filter(e=>e.sdkArrivalCallbacksApplied===true).length)-sdkPaymentArrivals
  -(tripleArrivals?.count===2?1:0);
 const arrivalListeners=before.board.filter(e=>/^(?:BG36_109|BG25_045|BG31_332|BG34_Giant_327|BG25_032|BG25_922|BG32_234)(?:_G)?$/.test(e.cardId)&&active(e,p)
  &&draft.board.some(n=>id(n)===id(e)&&n.cardId===e.cardId&&active(n,p))).concat((before.trinkets||[]).filter(e=>
   e.cardId==='BG35_MagicItem_713'&&e.tags?.CONTROLLER===p&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='BATTLEGROUND_TRINKET'
   &&(draft.trinkets||[]).some(n=>id(n)===id(e)&&n.cardId===e.cardId&&n.tags?.CONTROLLER===p&&n.tags.ZONE==='PLAY')));
 let sdkExtraArrivals=0;
 const arrivalActivityKnown=arrivalListeners.every(e=>e.tags.CARDTYPE==='BATTLEGROUND_TRINKET'||[e,draft.board.find(n=>id(n)===id(e))].every(n=>
  ['SILENCED','DORMANT'].every(k=>_reqDataCurrentActivity().read(n,k).value===false)));
 const heroArrivalAllocation=arrivalRule?.type==='MINION'&&heroArrival?.paymentJoin?.variablePrimaryCount
  &&heroArrival.expected.requestedCount===1&&arrivalListeners.length?{heroMinionArrivals:heroMinionCount}:null;
 if(heroMinionMerge&&arrivalListeners.length)reasons.push('hero-minion-merge-arrival-order-unobserved');
 const projectArrivals=(count,identities)=>{
  const sdk=_reqSdkEndTurn(),options={cards,projectedOrder:true,primaryArrivals:{count,...identities},forecastBudget},
   randomSource=arrivalListeners.some(e=>/^BG25_032(?:_G)?$/.test(e.cardId));
  let projected=require('./state-semantics').cloneSharingLive(draft),r;
  if(randomSource&&enumerateArrivals&&!random&&!candidate.resourceArrivalChoices){
   const all=sdk.enumerate(projected,arrivalListeners[0].id,options);
   if(all.status==='enumerated'){
    if(all.worlds.length>1)return {status:'terminal_outcomes',choices:all.worlds.map(w=>w.choices)};
    projected=all.worlds[0].draft;r=all.worlds[0].result;
   }else r=all;
  }else r=sdk.project(projected,arrivalListeners[0],{...options,
   random:random??(candidate.resourceArrivalChoices?{choices:candidate.resourceArrivalChoices,offset:0}:null)});
  if(r.status==='random-branch')return {status:'random-branch',choiceCount:r.choiceCount,events:[],sources:[],reasons:[]};
  if(r.status==='modeled'){
   for(const field of ['board','hand','deity','questEntities','questRewardEntities'])draft[field]=projected[field];
   sdkExtraArrivals+=count;events.push(...r.events);
   const unknown=r.unpriced?.filter(reason=>reason.startsWith('sdk-current-arrival-card-identity-unobserved:'))??[];
   reasons.push(...unknown);
   sources.push(...arrivalListeners.filter(e=>!unknown.includes('sdk-current-arrival-card-identity-unobserved:'+e.cardId+':'+id(e)))
    .map(e=>({family:'sdk-hand-arrival',entityId:id(e),cardId:e.cardId})));
  }else reasons.push(r.reason||'current-hand-arrival-callback-unmodeled');
  return null;
 };
 if(pendingArrivals>0&&arrivalListeners.length&&!arrivalActivityKnown)reasons.push('current-arrival-listener-activity-unobserved');
 if(pendingArrivals>0&&arrivalListeners.length&&arrivalActivityKnown){
  // A single known acquisition has an unambiguous identity and hand position.
  // Mixed primary/payout arrivals keep identity unknown until their order is
  // modeled; a typed quantity must never become an invented pirate or copy.
  const ordered=candidate.resourceArrivalEntityIds,
   completeOrder=Array.isArray(ordered)&&ordered.length===pendingArrivals&&new Set(ordered).size===ordered.length
    &&pendingArrivals===additions.length&&acquiredCount===additions.length&&!typedAcquiredCount&&!sdkPaymentArrivals
    &&additions.every(e=>ordered.includes(id(e))&&e.cardId&&!e.projectionOnly&&!e.sdkArrivalCallbacksApplied
      &&e.tags?.CONTROLLER===p&&e.tags.ZONE==='HAND');
  const entityIds=completeOrder?ordered:pendingArrivals===1&&additions.length===1&&acquiredCount===1&&typedAcquiredCount===0
   &&Number.isSafeInteger(id(additions[0]))&&id(additions[0])>0&&additions[0].cardId&&!additions[0].projectionOnly?[id(additions[0])]:null;
  const pendingAdditions=additions.filter(e=>!e.sdkArrivalCallbacksApplied),chest=draft.flags?.chestPayoutObservationRequired?.expected,
   chestSpells=chestCount>0&&!chest.oldOpened&&chest.sequence?.events.every(e=>e.kind!=='open')
    &&chest.finalCount===chestCount&&chest.finalResources.every(e=>e.kind==='chest');
  // Null identities here still have a bound non-minion type (Bounty or a
  // generated tavern spell). A Chest opening yields an unknown MINION and
  // cannot use this channel. No descriptor creates an inventory entity.
  const spellCardIds=producedSpells.concat(saleSpells,pendingAdditions.map(e=>e.cardId==='GENERATED_UNKNOWN'?null:e.cardId),Array(wanderingCount+bountyCount).fill(null),
   chestSpells?Array(chestCount).fill(_reqSpendChest().CHEST):[]);
  const knownSpells=!commonAdjustment&&!typedAcquiredCount&&!sdkPaymentArrivals
   &&pendingAdditions.every(e=>['SPELL','BATTLEGROUND_SPELL'].includes(e.tags?.CARDTYPE)
    &&(e.cardId!=null||e.playedMinionResource===true||e.resourceFamily==='bounty'&&e.tags.BACON_BOUNTY===1
     ||e.resourceFamily==='tavern-spell'&&e.tags.CARDTYPE==='BATTLEGROUND_SPELL'))
   &&spellCardIds.length===pendingArrivals&&spellCardIds.every(cid=>{
    if(cid===null)return true;
    const c=cards?.getCard?.(cid,false);return c?.id===cid&&c.set==='Battlegrounds'&&['Spell','Battleground_spell'].includes(c.type);
   });
  const extraSpells=producedSpells.concat(Array(wanderingCount+bountyCount).fill(null),chestSpells?Array(chestCount).fill(_reqSpendChest().CHEST):[]),
   typedSaleMixed=fullSaleCapacity&&saleSpells.length>0&&saleSpells.length<saleCount&&pendingArrivals===saleCount
    &&!pendingAdditions.length&&!typedAcquiredCount&&!sdkPaymentArrivals&&!commonAdjustment,
   mixed=action.kind==='activate'&&action.tavernStealExpected&&!action.tavernStealExpected.mayMerge&&!stockProjection
    &&Array.isArray(ordered)&&ordered.length===pendingAdditions.length&&new Set(ordered).size===ordered.length
    &&pendingAdditions.every(e=>ordered.includes(id(e))&&e.cardId&&!e.projectionOnly&&e.tags.CONTROLLER===p&&e.tags.ZONE==='HAND')
    &&extraSpells.length>0&&!typedAcquiredCount&&!sdkPaymentArrivals&&!commonAdjustment
    &&ordered.length+extraSpells.length===pendingArrivals&&before.hand.length+pendingArrivals<=before.handMax;
  let entries=null;
  if(typedSaleMixed){
   if(!candidate.resourceArrivalOrder){const orders=arrivalOrders(Array(saleCount-saleSpells.length).fill(null),saleSpells);
    if(orders?.length)return {status:'arrival_order_outcomes',orders};
    reasons.push('mixed-arrival-complete-order-budget-exceeded');return {events,sources,reasons};}
   entries=candidate.resourceArrivalOrder;
   const equal=_modUtil.isDeepStrictEqual;
   if(!Array.isArray(entries)||entries.length!==saleCount
    ||entries.filter(e=>e.unknownMinion===true).length!==saleCount-saleSpells.length
    ||!equal(entries.filter(e=>Object.hasOwn(e,'spellCardId')).map(e=>e.spellCardId).sort(),saleSpells.slice().sort())){
    reasons.push('mixed-arrival-order-contract-unbound');return {events,sources,reasons};}
  }else if(mixed){
   if(!candidate.resourceArrivalOrder){const orders=arrivalOrders(ordered,extraSpells);
    if(orders?.length)return {status:'arrival_order_outcomes',orders};
    reasons.push('mixed-arrival-complete-order-budget-exceeded');return {events,sources,reasons};}
   entries=candidate.resourceArrivalOrder;
   const equal=_modUtil.isDeepStrictEqual;
   if(!Array.isArray(entries)||!equal(entries.filter(e=>e.entityId!=null).map(e=>e.entityId),ordered)
    ||!equal(entries.filter(e=>Object.hasOwn(e,'spellCardId')).map(e=>e.spellCardId).sort(),extraSpells.slice().sort())){
    reasons.push('mixed-arrival-order-contract-unbound');return {events,sources,reasons};}
  }
  const typedHeroMinions=heroMinionCount>0&&pendingAdditions.length===0&&pendingArrivals===heroMinionCount+bountyCount;
  let heroEntries=null;
  if(typedHeroMinions){
   const minions=Array.from({length:heroMinionCount},()=>({minionRace:arrivalRule.race??null}));
   if(bountyCount>0&&!candidate.resourceArrivalOrder)
    return {status:'arrival_order_outcomes',orders:arrivalOrders(minions,Array(bountyCount).fill(null))};
   heroEntries=candidate.resourceArrivalOrder??minions;
  }
  const branch=projectArrivals(pendingArrivals,entries?{entries}:heroEntries?{entries:heroEntries,partialMinionIdentity:true}:entityIds?{entityIds}:knownSpells?{spellCardIds}:{});
  if(branch)return branch;
 }
 const linkedProof=action.kind==='play'?draft.flags?.linkedDiscardResolution:
  candidate.simulationOnly===true&&action.kind==='linkedDiscard'?candidate.linkedDiscardProof:null;
 const bindingContext=candidate.simulationOnly===true&&action.kind==='linkedDiscard'?candidate.linkedDiscardBindingContext??before:before,
  linked=linkedProof&&_modUtil.isDeepStrictEqual(linkedProof,
  _reqWanderingSpellLink().link(bindingContext,bindingContext.hand.find(e=>id(e)===linkedProof.castEntityId))),
  members=linked?_reqWanderingSpellLink().discardMembers(linkedProof):[],
  victims=candidate.simulationOnly===true&&action.kind==='linkedDiscard'?members.filter(v=>v.entityId===candidate.linkedDiscardEntityId||candidate.linkedDiscardEntityId==null&&v.entityId===action.target):members;
 const linkedMinion=linked&&action.kind==='play'&&cards?.getCard?.(action.cardId,false)?.type==='Minion';
 let alreadyRecordedEvents=0,physicalDiscardCount=0;const linkedDiscardGemEvents=[],physicalDiscardCards=[],timewarpedDiscards=[];
 if(linked){
  draft.flags={...draft.flags};delete draft.flags.linkedDiscardResolution;
  if(victims.length>1||linkedMinion&&victims.length){
   for(const victim of victims){
    const current=require('./state-semantics').makeSearchState(draft,{shareLiveObservations:true}),r=applyResourceGrowth(current,draft,
     {simulationOnly:true,linkedDiscardProof:linkedProof,linkedDiscardBindingContext:bindingContext,linkedDiscardEntityId:victim.entityId,
      action:{kind:'linkedDiscard',entityId:linkedProof.castEntityId,cardId:linkedProof.castCardId,target:victim.entityId},handEntity:victim.entityId},
     {cards,projectedOrder,captureBaseRecipients:false,random,forecastBudget});
    if(r.status==='random-branch')return r;
    events.push(...r.events);sources.push(...r.sources);reasons.push(...r.reasons);alreadyRecordedEvents+=r.events.length;
    physicalDiscardCount+=r.expected?.discardCounter?.delta??0;
    physicalDiscardCards.push(...r.expected?.discardCounter?.discardedCards||[]);
    timewarpedDiscards.push(...r.expected?.timewarpedDiscards||[]);
    if(r.expected?.discardGems)linkedDiscardGemEvents.push(r.expected.discardGems);
    for(const entry of r.expected?.castSources||[])collectCast(entry.source,entry.casts);
   }
  }else if(victims.length){
   if(!draft.hand.some(e=>id(e)===victims[0].entityId))reasons.push('linked-discard-current-partner-unavailable');
   draft.hand=draft.hand.filter(e=>id(e)!==victims[0].entityId);
  }
 }
 // Removal of a hand card by play is not discard. A typed Activate must
 // identify the exact discarded card; selling/copying never enters this path.
 const endSource=before.board.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),endRule=cards?.getCard?.(endSource?.cardId,false);
 const endDiscard=candidate.simulationOnly===true&&action.kind==='endTurnDiscard'
  &&['BG36_320','BG36_320_G'].includes(endSource?.cardId)&&active(endSource,p)
  &&plain(endRule?.text)==='在你的回合结束时，弃掉你最左边的{2}张酒馆法术牌。每弃掉一张，便获得+{0}/+{1}。';
 const openingDiscard=candidate.simulationOnly===true&&action.kind==='startTurnDiscard'
  &&require('./opening-discard-income').boundSource(endSource,before,cards)!=null;
 const handSweep=candidate.simulationOnly===true&&action.kind==='timewarpedKthirDiscard'
  &&require('./season15/timewarped-kthir').stepIsBound(before,action,endSource,cards);
 const discardInput=linked?(victims.length===1&&!linkedMinion?before.hand.find(e=>id(e)===victims[0].entityId):null):((action.kind==='activate'
  ||action.kind==='heroPower'&&action.cardId===require('./aberration-payout').HERO&&action.aberrationPayoutExpected)&&isDiscardKind(action.activation?.kind)||endDiscard||openingDiscard||handSweep)
  &&candidate.handEntity===action.target?before.hand.find(e=>id(e)===candidate.handEntity):null;
 const discarded=discardInput?.tags?.CONTROLLER===p&&discardInput.tags.ZONE==='HAND'
  &&!draft.hand.some(e=>id(e)===id(discardInput))?discardInput:null;
 // The quality change reaches the selected spell while it is still held.
 // Preserve its enhanced parameters for callbacks without keeping it as inventory.
 const strengthenedDiscard=discarded&&action.spellQualityActivationExpected
  ?require('./activation-model').projectSpellQuality(before,draft,
   candidate.actionForState?candidate.actionForState(before):action,id=>cards?.getCard?.(id,false))
  :null;
 if(discarded){
  physicalDiscardCount++;
  physicalDiscardCards.push({entityId:id(discarded),cardId:discarded.cardId});
  // Pinned discardCard advances physical history after HAND removal and
  // before its own, BOARD and trinket callbacks. Default/absent zero is not
  // observed history, so only advance the selected known field.
  const count=_reqGlobalInfoState().select(draft)?.CardsDiscardedThisGame;
  if(integer(count))draft.globalInfo={...draft.globalInfo,CardsDiscardedThisGame:count+1};
  const siphon=require('./spell-siphon'),historySources=[];
  for(const unit of [...before.board,...before.hand]){
   if(!require('./card-played-gift').familyGiftRows(unit,'non-cast-gift')
    .some(mark=>siphon.existingNonCastRule(mark.cardId)?.trigger==='owner-card-discard')
    ||![...draft.board,...draft.hand].some(e=>id(e)===id(unit)&&e.cardId===unit.cardId))continue;
   const source=siphon.currentDiscardHistory(unit,p,cid=>cards?.getCard?.(cid,false));
   if(!source||integer(count)&&source.counterBefore!==count){
    reasons.push('discard-history-current-source-unbound:'+unit.cardId+':'+id(unit));continue;
   }
   historySources.push(source);
  }
  // A history gift changes its attached layer; it does not emit another
  // ordinary stat-buff callback. Reuse the existing Battle Scars projection.
  const history=require('./battlecry-history-model').projectHistoryStats(draft,
   {sourceEntityId:action.entityId,count:1,sources:historySources},{kind:'discard-history',zones:['board','hand']});
  sources.push(...history.map(({source})=>({family:'discard-history-gift',entityId:source.carrierEntityId,
   cardId:source.carrierCardId,...source})));
  draft.hand=draft.hand.map(e=>_reqCurrentFleshlingSource().advanceHand(e,{cards,playerId:p})??e);
 }
 const deityBuff=(rule,count,trigger)=>{
  if(!count)return;
  if(!deityReady(draft.deity)||draft.deity.playerId!==p){reasons.push('resource-deity-identity-unobserved');return;}
  const attack=rule.attack*count,health=rule.health*count;
  if(![attack,health,draft.deity.attack+attack,draft.deity.health+health].every(integer)){reasons.push('resource-deity-overflow');return;}
  draft.deity={...draft.deity,attack:draft.deity.attack+attack,health:draft.deity.health+health};
  events.push({kind:'permanent-deity-stats',targetId:`player:${draft.deity.playerEntityId}:deity`,
   sourceEntityId:rule.entityId,sourceCardId:rule.cardId,attack,health,trigger});
 };
 const growingOoze=discarded?.cardId===_reqGrowingOoze().CARD_ID;
 if(growingOoze){
  const growth=_reqGrowingOoze().project(before,draft,discarded,{cards,random,forecastBudget});
  if(growth.status==='random-branch')return growth;
  events.push(...growth.events);reasons.push(...growth.reasons);
  if(growth.source){sources.push(growth.source);deityBuff(growth.source,1,growth.source.family);}
 }
 const sold=action.kind==='sell'?before.board.find(e=>id(e)===action.entityId&&e.cardId===action.cardId
  &&e.tags.CONTROLLER===p&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'):null,
  soldTypes=sold&&!draft.board.some(e=>id(e)===id(sold)&&e.cardId===sold.cardId)
   ?require('../data/current-effective-races').read(sold,before,cid=>cards?.getCard?.(cid,false)):undefined;
 const baitSale=_reqDemonBaitGrowth().projectSale(before,draft,candidate,cards);
 const colossusSources=[],sellerStats=sold&&soldStats(sold);
 sources.push(...baitSale.sources);reasons.push(...baitSale.reasons);
 const seasonDiscard=_reqSeason15TimewarpedDiscard(),shrines=discardShrinePayout(before,discarded,cards);
 const priests=discarded?before.board.filter(e=>seasonDiscard.kindFor(e.cardId)==='voidpriest'&&active(e,p)
  &&_reqSdkDiscardGrowth().inspect(before,e,cards)?.remaining!==0):[];
 const copyCapacityBound=!priests.length||shrines!==null
  &&draft.handMax-draft.hand.length>=priests.length+shrines.length;
 for(const e of before.board){
  const copiesSoldStats=Boolean(COLOSSUS[e.cardId]);
  if(copiesSoldStats||/^BG31_843(?:_G)?$/.test(e.cardId)){
   if(!sold||id(e)===id(sold)||!active(e,p)||!draft.board.some(n=>id(n)===id(e)&&n.cardId===e.cardId&&active(n,p)))continue;
   if(soldTypes===undefined)continue;
   if(!soldTypes){reasons.push('elemental-sale-sold-type-unobserved:'+sold.cardId+':'+id(sold));continue;}
   if(!soldTypes.races.some(race=>race==='ELEMENTAL'||race==='ALL'))continue;
   const rule=copiesSoldStats?colossusSource(e,cards,p,sellerStats):sourceRule(e,cards,p,before.board,projectedOrder);
   if(!rule){reasons.push(copiesSoldStats&&sellerStats?.damage?'colossus-wounded-seller-stats-unobserved'
    :'elemental-sale-current-source-unbound:'+e.cardId+':'+id(e));continue;}
   sources.push(rule);
   for(let triggerIndex=1;triggerIndex<=rule.repeats;triggerIndex++){
    const live=draft.board.find(n=>id(n)===id(e)&&n.cardId===e.cardId&&active(n,p));
    if(!live)break;
    const currentRule=copiesSoldStats?rule:sourceRule(live,cards,p,draft.board,true);
    if(!currentRule){reasons.push('elemental-sale-current-source-unbound:'+e.cardId+':'+id(e));break;}
    const result=_reqSdkEndTurn().project(draft,live,{cards,random,projectedOrder:true,
     primaryStats:{targetId:id(live),targetZone:'BOARD',attack:currentRule.attack,health:currentRule.health}});
    if(result.status==='random-branch')return result;
    if(result.status!=='modeled'){reasons.push(result.reason??'elemental-sale-native-stats-unobserved:'+e.cardId+':'+id(e));break;}
    events.push(...result.events.map(event=>({...event,sourceEntityId:event.sourceEntityId??id(e),
     sourceCardId:event.sourceCardId??e.cardId,trigger:'elemental-sale',triggerIndex})));
    if(copiesSoldStats)colossusSources.push(currentRule);
    reasons.push(...(result.unpriced||[]));
   }
   continue;
  }
  if(discarded&&_reqSdkDiscardGrowth().IDS.has(e.cardId)&&active(e,p)
   &&draft.board.some(n=>id(n)===id(e)&&n.cardId===e.cardId&&active(n,p))){
   const growth=_reqSdkDiscardGrowth().apply(before,draft,e,strengthenedDiscard??discarded,cards,{copyCapacityBound});
   events.push(...growth.events);sources.push(...growth.sources);reasons.push(...growth.reasons);
   if(growth.timewarped)timewarpedDiscards.push(growth.timewarped);
   acquiredCount+=growth.arrivals??0;
   continue;
  }
  const base=e.cardId?.replace(/_G$/,'');if(!RULES[base]||!active(e,p))continue;
  if(base==='BG36_109'?!(pendingArrivals||sdkPaymentArrivals||sdkExtraArrivals):!discarded)continue;
  if(!draft.board.some(n=>id(n)===id(e)&&n.cardId===e.cardId&&active(n,p)))continue;
  const rule=sourceRule(e,cards,p,before.board,projectedOrder);
  if(!rule){reasons.push('resource-source-rule-unverified:'+e.cardId);continue;}
  if(base==='BG36_109'){
   // The shared consume bridge invokes actual SDK arrival callbacks before
   // returning these typed cards. Other simultaneous arrivals still use this
   // resource path; do not apply the same arrival twice.
   const pending=pendingArrivals-sdkExtraArrivals;
   if(pending){deityBuff(rule,pending,'hand-arrival');sources.push(rule);}
   else if(sdkPaymentArrivals||sdkExtraArrivals)sources.push(rule);
  }
  if(discarded&&['BGFYM_005','BG36_114'].includes(base)){
   sources.push(rule);if(base==='BGFYM_005')deityBuff(rule,1,'discard');
   if(rule.currentFleshling&&![rule.attack+rule.incrementAttack,rule.health+rule.incrementHealth].every(integer)){
    reasons.push('resource-source-growth-overflow');continue;
   }
   draft.board=draft.board.map(x=>id(x)!==id(e)?x:rule.currentFleshling
    ?_reqCurrentFleshlingSource().advanceDiscard(x):{...x,tags:{...x.tags,
     TAG_SCRIPT_DATA_NUM_1:rule.attack+rule.incrementAttack,TAG_SCRIPT_DATA_NUM_2:rule.health+rule.incrementHealth},
     scriptDataNum1:rule.attack+rule.incrementAttack,scriptDataNum2:rule.health+rule.incrementHealth});
  }
 }
 const hammer=_reqHammerAuraGrowth().apply(before,draft,candidate,discarded,cards);
 events.push(...hammer.events);reasons.push(...hammer.reasons);
 const played=_reqPlayedResourceGrowth().applyPlayedResources(before,draft,candidate,{cards,random,nativeStats:!candidate.playedDragonSkip});
 if(played.status==='random-branch'||played.status==='observation-boundary')return played;
 events.push(...played.events);sources.push(...played.sources);reasons.push(...played.reasons);
 const huhuran=action.kind==='play'&&require('./season15/timewarped-huhuran').project(before,draft,candidate,{cards,random,forecastBudget});
 if(huhuran?.status==='random-branch')return huhuran;
 if(huhuran){events.push(...huhuran.events);reasons.push(...huhuran.reasons);}
 const quilboar=require('./quilboar-cycle').applyQuilboarGrowth(before,draft,candidate,{cards,forecastBudget,random});
 if(quilboar.status==='random-branch')return quilboar;
 if(quilboar.reasons?.includes('admissible-time-budget'))
  return {status:'observation-boundary',reason:'admissible-time-budget',reasons:['admissible-time-budget']};
 events.push(...quilboar.events);sources.push(...quilboar.sources);reasons.push(...quilboar.reasons);
 // Choose-one generation runs after its primary quality/rider prefix. Keep
 // that order, but dispatch the successful arrivals through the same SDK
 // callbacks as purchases and activations. Discovery choices are not arrivals.
 const choiceSpells=(quilboar.expected?.generated||[]).filter(g=>['blood-gem','gem-training'].includes(g.kind))
  .flatMap(g=>Array(g.count).fill(g.kind==='blood-gem'?'BG20_GEM':'BG31_893'));
 if(choiceSpells.length){
  acquiredCount+=choiceSpells.length;
  if(arrivalListeners.length){
   if(!arrivalActivityKnown)reasons.push('current-arrival-listener-activity-unobserved');
   else if(pendingArrivals>0)reasons.push('choose-one-mixed-arrival-order-unmodeled');
   else {const branch=projectArrivals(choiceSpells.length,{spellCardIds:choiceSpells});if(branch)return branch;}
  }
  if(sdkExtraArrivals<pendingArrivals+choiceSpells.length)for(const source of before.board){
   if(source.cardId?.replace(/_G$/,'')!=='BG36_109'||!active(source,p)
    ||!draft.board.some(e=>id(e)===id(source)&&e.cardId===source.cardId&&active(e,p)))continue;
   const rule=sourceRule(source,cards,p,before.board,projectedOrder);
   if(rule){deityBuff(rule,choiceSpells.length,'hand-arrival');sources.push(rule);}
   else reasons.push('resource-source-rule-unverified:'+source.cardId);
  }
 }
 if(discardSelfCastKinds[discarded?.cardId]){
  // Pinned SDK onThisDiscarded explicitly uses source: input.hero for both
  // casts, so these enter the same player-cast growth path as a held spell.
  const cardFor=id=>cards?.getCard?.(id,false),castSource=strengthenedDiscard??discarded,
   primary=discardSelfCastPrimary(castSource,cardFor),felboar=_reqFelboarSpellCounter(),
   preserveCopy=require('./tavern-spell-turn-progress').preservesCopyOnDiscard(discarded.cardId);
  if(primary){
   for(let i=0;i<2;i++){
    const r=require('./effect-transition').forecastSpellWithBoardTriggers({...draft,playerId:p},
     primary,null,cardFor,castSource,{cards,discardSelfCast:true,deferFelboarMeal:primary.kind==='stats-all-friendly'});
    if(!r.nextState){reasons.push(...r.reasons||['discard-self-cast-unmodeled']);break;}
    const copy=preserveCopy&&(draft.lastTavernSpell?.basis==='projected-known-cast'
     ?draft.lastTavernSpell:require('./nobundo-spell-copy').lastSpell(draft,cardFor));
    require('./spell-forecast-state').projectSpellForecastState(draft,r.nextState);
    if(preserveCopy)draft.lastTavernSpell=copy?{cardId:copy.cardId,basis:'projected-known-cast'}:null;
    events.push(...r.events.map(e=>({...e,parentTrigger:'discard-self-cast',castSourceEntityId:id(discarded),
     sourceEntityId:e.sourceEntityId??id(discarded)})));
    for(const source of [...(r.guideSources||[]),...(r.spellSiphonSources||[]),...(r.hooktailSources||[]),...(r.azeriteSources||[]),
      ...(r.deitySpellSources||[]),...(r.deityPortraitSources||[]),...(r.felboarSources||[]),
      ...(r.spellParameterSources||[]),...(r.primarySpellSource?[r.primarySpellSource]:[])]){
     const sourceCasts=['spell-siphon','felboar-countdown','tavern-cast-parameters'].includes(source.family)?source.casts:null;
     collectCast(source,sourceCasts??r.castCount??1);
    }
    if(r.status!=='deterministic'){
     reasons.push(...r.reasons||['discard-self-cast-observe']);
     const localSelfPrefix=r.status==='observation-boundary'&&r.knownPrefix===true
      &&r.tavernSelfUnpricedSources?.length>0&&r.reasons?.length>0
      &&r.tavernSelfUnpricedSources.every(s=>/^BG34_110(?:_G)?$/.test(s.cardId)&&['PLAY','HAND'].includes(s.zone)
       &&s.reason==='tavern-self-scaling-current-source-unbound:'+s.cardId+':'+s.entityId)
      &&r.reasons.every(reason=>r.tavernSelfUnpricedSources.some(s=>s.reason===reason));
     const deferredMealOnly=r.knownPrefix===true&&r.reasons?.every(reason=>reason===felboar.MEAL_BOUNDARY);
     if(!localSelfPrefix&&!deferredMealOnly)break;
    }
   }
  }else reasons.push('discard-self-cast-parameters-unobserved');
 }else if(discarded&&!growingOoze){
  const capacity=require('./economy-investment').projectDiscardCapacity(before,draft,discarded,id=>cards?.getCard?.(id,false));
  if(capacity)events.push(capacity);
  else if(/弃掉(?:本牌|这张牌)|(?:本牌|这张牌)被弃掉/.test(plain(cards?.getCard?.(discarded.cardId,false)?.text))
   ||typeof _reqSdkEndTurn().sdk().mappings[discarded.cardId]?.onThisDiscarded==='function')
   reasons.push('discard-card-callback-unmodeled:'+discarded.cardId);
 }
 const discardGems=discardGemModel.apply(before,draft,candidate,discarded,{cards,random});
 if(discardGems.status==='random-branch')return discardGems;
 events.push(...discardGems.events);sources.push(...discardGems.sources);reasons.push(...discardGems.reasons);
 const jointDiscard=sharedPrimary??action.aberrationPayoutExpected?.jointDiscardCapacity,
  sharedShrineRequests=jointDiscard&&discarded&&(sharedPrimary||aberrationCount===jointDiscard.totalArrivals)
   ?jointDiscard.sourceEntityIds.map(sourceEntityId=>({sourceEntityId,discardedEntityId:id(discarded)})):null;
 if(shrines===null)reasons.push('discard-shrine-current-source-unbound');
 else if(sharedShrineRequests){
  // The initial Aberration arrival count already includes the shared slots.
  // A specific shrine owns an arrival only after the client reports it.
  sources.push(...shrines.map(e=>({family:'discard-shrine',entityId:id(e),cardId:e.cardId})));
  reasons.push('discard-shrine-actual-minion-and-merge-unobserved');
 }
 else if(shrines.length){
  const free=draft.handMax-draft.hand.length,otherPending=Math.max(0,acquiredCount+typedAcquiredCount-additions.length),
   simultaneous=shrines.length+otherPending;
  if(!integer(free)||free>0&&free<simultaneous&&simultaneous>1)
   reasons.push('discard-shrine-shared-capacity-unobserved');
  else{
   const count=Math.min(free,shrines.length);
   if(count){
    if(arrivalListeners.length){
     if(arrivalActivityKnown){
      const branch=projectArrivals(count,{entries:Array.from({length:count},()=>({minionRace:null})),partialMinionIdentity:true});
      if(branch)return branch;
     }else reasons.push('current-arrival-listener-activity-unobserved');
    }
    acquiredCount+=count;
    for(const source of shrines.slice(0,count))events.push({sourceEntityId:id(source),sourceCardId:source.cardId,
     discardedEntityId:id(discarded),generatedCards:1,resourceFamily:'aberration-minion',trigger:'discard-shrine-minion-opportunity'});
    reasons.push('discard-shrine-actual-minion-and-merge-unobserved');
   }
  }
 }
 const discardGemEvents=[...linkedDiscardGemEvents,...(discardGems.expected?[discardGems.expected]:[])];
 if(discardGemEvents.length>1&&(!require('./discard-gem-receipt').supportsEvents(discardGemEvents)
  ||discardGemEvents.some(event=>event.status!=='known'||!event.bloodGemStats
   ||![event.bloodGemStats.attack,event.bloodGemStats.health].every(integer))))
  reasons.push('linked-discard-gem-multiple-events-require-observation');
 const baitBattlecry=_reqDemonBaitGrowth().collectBattlecries(before,draft);
 for(const source of baitBattlecry.sources)if(!sources.some(old=>old.family===source.family
  &&old.entityId===source.entityId&&old.cardId===source.cardId))sources.push(source);
 reasons.push(...baitBattlecry.reasons);
 const acquiredTotal=acquiredCount+typedAcquiredCount+(action.consumeActivationExpected?.arrivals.reduce((n,s)=>n+s.count,0)||0),
  recruitMissions=require('./season15/recruit-counter-missions').apply(before,draft,action,acquiredTotal,id=>cards.getCard(id,false));
 if(recruitMissions)reasons.push(...recruitMissions.reasons);
 draft.transitionEvents=[...(draft.transitionEvents||[]),...events.slice(alreadyRecordedEvents).map((e,i)=>({sourceId:String(e.sourceEntityId),
  targetId:String(e.targetId??'board'),effectId:`resource:${action.kind}:${action.entityId}:${id(discarded)??additions.map(id).join(',')}:${i}`,
  phase:'recruit',lifetime:e.lifetime??'permanent',attack:e.attack??0,health:e.health??0,
  benefit:(e.attack??0)+(e.health??0),uncertainty:'deterministic'}))];
 const recipients=[];
 for(const zone of ['board','hand','shop'])for(const e of before[zone]||[]){const afterZone=(zone==='shop'?['shop']:['board','hand']).find(z=>(draft[z]||[]).some(n=>id(n)===id(e)&&n.cardId===e.cardId)),next=afterZone&&draft[afterZone].find(n=>id(n)===id(e));
  if(e.tags?.CARDTYPE!=='MINION')continue;
  if(next&&[e.tags?.ATK,e.tags?.HEALTH,next.tags?.ATK,next.tags?.HEALTH].every(integer)){
   const attack=next.tags.ATK-e.tags.ATK,health=next.tags.HEALTH-e.tags.HEALTH;
   if(attack>0||health>0)recipients.push({entityId:id(e),cardId:e.cardId,zone,controller:e.tags.CONTROLLER,
    ...(zone!==afterZone?{afterZone}:{}),before:{attack:e.tags.ATK,health:e.tags.HEALTH},attack,health});
  }
 }
 const deity=deityReady(before.deity)&&deityReady(draft.deity)&&
  (before.deity.attack!==draft.deity.attack||before.deity.health!==draft.deity.health)
  ?{before:structuredClone(before.deity),after:structuredClone(draft.deity)}:null;
 // Several secondary discards share one physical input snapshot. Intermediate
 // callback bodies are projected states, not additional pre-input bodies.
 const boundSources=sources.map(s=>_reqSdkDiscardGrowth().FAMILIES.has(s.family)
  ?_reqSdkDiscardGrowth().inspect(before,before.board.find(e=>id(e)===s.entityId),cards)??s:s);
 const callbackIds=new Set(sources.map(e=>e.entityId).concat(events.filter(e=>e.kind!=='stored-cast-parameters').map(e=>e.sourceEntityId)));
 const boundSparkSteps=new Set(sources.filter(s=>s.family==='spark-satellite-step').map(s=>s.entityId));
 const unknownQuilboarCounters=new Set((quilboar.expected?.unknownCounterConsumption||[]).map(e=>e.entityId));
 const callbackSources=[...before.board,...(before.trinkets||[]),...before.hand.filter(e=>draft.hand.some(n=>id(n)===id(e)&&n.cardId===e.cardId))].filter(e=>callbackIds.has(id(e))
  &&(active(e,p)||e.tags?.ZONE==='HAND'&&e.tags.CONTROLLER===p&&e.tags.CARDTYPE==='MINION'
    &&!e.tags.SILENCED&&!e.tags.DORMANT||e.tags?.CARDTYPE==='BATTLEGROUND_TRINKET'&&e.tags.CONTROLLER===p&&e.tags.ZONE==='PLAY')).map(e=>{
  const zone=e.tags.ZONE==='HAND'?'hand':e.tags.CARDTYPE==='BATTLEGROUND_TRINKET'?'trinkets':'board',next=draft[zone]?.find(n=>id(n)===id(e)&&n.cardId===e.cardId);
  return {entityId:id(e),cardId:e.cardId,zone:e.tags.ZONE,...(zone==='trinkets'?{cardType:'BATTLEGROUND_TRINKET'}:{}),text:plain(cards.getCard(e.cardId,false)?.text),
   before:Object.fromEntries(Object.entries(e.tags).filter(([k])=>/^TAG_SCRIPT_DATA_NUM_/.test(k))),
   after:next?Object.fromEntries(Object.entries(next.tags).filter(([k])=>/^TAG_SCRIPT_DATA_NUM_/.test(k)
     &&!(unknownQuilboarCounters.has(id(e))&&k==='TAG_SCRIPT_DATA_NUM_1')
     &&!(['BG36_851','BG36_851_G'].includes(e.cardId)&&/^TAG_SCRIPT_DATA_NUM_[1-4]$/.test(k)
      &&!(boundSparkSteps.has(id(e))&&/^TAG_SCRIPT_DATA_NUM_[23]$/.test(k)))
     &&!(['BGFYM_005','BGFYM_005_G'].includes(e.cardId)&&['TAG_SCRIPT_DATA_NUM_3','TAG_SCRIPT_DATA_NUM_4'].includes(k)&&!Number.isSafeInteger(e.tags[k])))):null};
 });
 const primary=action.guideSpellExpected,mergedCastSources=[...castSources.values()].map(entry=>{
  const root=primary?.sources?.find(s=>s.family===entry.source.family&&s.entityId===entry.source.entityId&&s.attachmentId===entry.source.attachmentId);
  if(!root)return entry;
  if(root.family==='tavern-cast-parameters'){
   const source=require('./tavern-cast-parameters').merge(root,entry.source);
   return {source,casts:source.casts};
  }
  return {source:structuredClone(root),casts:(root.family==='spell-siphon'?root.casts??primary.castCount:primary.castCount)+entry.casts};
 });
 const hammerExpected=_reqHammerAuraGrowth().expected(before,draft,events,cards);
 if(hammer.events.length&&!hammerExpected)reasons.push('hammer-current-result-attachments-unbound');
 const discardedSludge=!linked&&discarded?.cardId==='BG36_301t'&&mergedCastSources.some(entry=>
  entry.source.entityId===id(discarded)&&entry.source.family==='tavern-spell-primary'&&entry.casts===2);
 const discardStatAttachments=discardedSludge?{entityId:id(discarded),
  marks:require('./stat-attachment-receipt').fromEvents(events.filter(event=>event.parentTrigger==='discard-self-cast'),discarded)}:null;
 const discardCounterBefore=_reqGlobalInfoState().select(before)?.CardsDiscardedThisGame,
  discardCounterAfter=_reqGlobalInfoState().select(draft)?.CardsDiscardedThisGame,
  discardCapacity=events.find(e=>e.kind==='gold-cap-increase'),
  discardShrineArrivals=sharedShrineRequests??events.filter(e=>e.trigger==='discard-shrine-minion-opportunity').map(e=>({
   sourceEntityId:e.sourceEntityId,discardedEntityId:e.discardedEntityId}));
 const physicalCoupon=(before.clientBuild??before.game?.clientBuild)===260747&&before.mode==='solo'
  ?require('./hero-damage-discount').physicalCoupon(before,action,id=>cards.getCard(id,false)):null;
 const expected=physicalCoupon||events.length||sources.length||physicalDiscardCount||discarded&&deity||quilboar.expected||linked||discardGems.expected||heroArrivalAllocation||recruitMissions?.expected||huhuran?.expected||randomRefreshBattlecry||captureBaseRecipients&&recipients.length?{schemaVersion:1,playerId:p,sourceEntityId:action.entityId,sourceCardId:action.cardId,
  ...heroArrivalAllocation,
  ...(randomRefreshBattlecry?{randomRefreshBattlecry}:{}),
  ...(physicalCoupon?{physicalCoupon}:{}),
  ...(recruitMissions?.expected?{recruitMissions:recruitMissions.expected}:{}),
  ...(huhuran?.expected?{huhuranReplay:huhuran.expected}:{}),
  ...(timewarpedDiscards.length?{timewarpedDiscards}:{}),
  discardedEntityId:!linked&&discarded?id(discarded):null,...(linked?{linkedDiscardExpected:linkedProof}:{}),
  ...(discardStatAttachments?{discardStatAttachments}:{}),
  ...(discardCapacity?{discardCapacity}:{}),
  ...(discardShrineArrivals.length?{discardShrineArrivals}:{}),
  ...(sharedPrimary?{jointDiscardCapacity:sharedPrimary}:{}),
  ...(physicalDiscardCount?{discardCounter:{field:'CardsDiscardedThisGame',tag:4768,
   context:_reqSpellRuntimeContext().stamp(before),owner:p,actorEntityId:action.entityId,actorCardId:action.cardId,
   discardedCards:physicalDiscardCards,
   before:integer(discardCounterBefore)?discardCounterBefore:null,after:integer(discardCounterAfter)?discardCounterAfter:null,
   delta:physicalDiscardCount,status:integer(discardCounterBefore)&&integer(discardCounterAfter)?'known':'relative-only'}}:{}),
  acquiredCount:acquiredTotal,
  ...(action.consumeActivationExpected?{sdkHandledAcquiredCount:action.consumeActivationExpected.arrivals.reduce((n,s)=>n+s.count,0)+sdkPaymentArrivals}:{}),sources:boundSources,callbackSources,recipients,deity,
  ...(castSources.size?{castSources:mergedCastSources}:{}),
  ...(castSources.size?{castContext:_reqSpellRuntimeContext().stamp(before),castRoster:_reqSpellRuntimeContext().roster(before)}:{}),
  ...(quilboar.expected?{quilboar:quilboar.expected}:{}),...(hammerExpected?{hammer:hammerExpected}:{}),
  ...(baitSale.expected?{demonBaitSale:baitSale.expected}:{}),
  ...(colossusSources.length?{colossusSale:{context:_reqSpellRuntimeContext().stamp(before),sold:sellerStats,
   sources:colossusSources,...(action.saleSpell?{spell:action.saleSpell}:{})}}:{}),
  ...(baitBattlecry.expected?{demonBaitBattlecry:baitBattlecry.expected}:{}),
  ...(discardGemEvents.length===1?{discardGems:discardGemEvents[0]}:{}),
  ...(discardGemEvents.length>1?{discardGemEvents}:{}),
  ...(played.playedType?{playedType:played.playedType}:{}),
  ...((draft.transitionEvents||[]).slice((before.transitionEvents||[]).length).some(e=>e.lifetime==='while-attached')?{retention:'mixed-primary-and-bound-aura'}:{}),
  scope:reasons.length?'known-prefix':'known-resource-callbacks'}:null;
 return {events,sources:boundSources,reasons,expected};
}

function captureColossusSale(state,action){
 const {sold}=action.resourceGrowthExpected.colossusSale,raw=state.entities.get(sold.entityId),
  entity=raw&&(state.currentEntity?.(raw)??raw),
  observed=require('../life-resource-events').captureIdentityFrames(state,[{id:sold.entityId}]);
 return {...observed,line:state.parser.lineNumber,context:_reqSpellRuntimeContext().observedStamp(state),
  sold:entity?.tags.ZONE==='PLAY'&&entity.tags.CARDTYPE==='MINION'
   &&entity.tags.CONTROLLER===observed.context.playerId?soldStats(entity):null};
}

function verifyColossusSale(expected,before,after){
 const equal=_modUtil.isDeepStrictEqual,owner=expected.context?.playerId;
 if(!before||!after||after.lost||!equal(before.sold,expected.sold)
  ||![before,after].every(row=>equal(row.context,expected.context))
  ||!['streamId','epoch'].every(key=>before.watermark[key]===after.watermark[key]))return false;
 const frames=after.frames.filter(f=>f.frameId>before.watermark.frameSequence&&f.owner===owner&&f.completed
  &&f.channel==='PowerTaskList'&&f.line>before.line&&f.completedAtSource?.line<=after.line),
  roots=frames.filter(f=>f.targetId===expected.sold.entityId&&(expected.spell
   ?['PLAY','POWER'].includes(f.type)&&f.entityId===expected.spell.entityId&&f.cardId===expected.spell.cardId
   :['PLAY','POWER'].includes(f.type)&&f.cardId==='TB_BaconShop_DragSell')),
  departure=after.bodies[0]?.transitions.find(move=>move.cardId===expected.sold.cardId&&move.channel==='PowerTaskList'
   &&move.from==='PLAY'&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(move.to)&&move.line>before.line
   &&move.causes?.some(cause=>roots.some(root=>root.frameId===cause.frameId)));
 if(!departure)return false;
 const saleRoots=roots.filter(root=>departure.causes.some(cause=>cause.frameId===root.frameId));
 return expected.sources.every(source=>{
  const triggers=frames.filter(f=>f.type==='TRIGGER'&&f.entityId===source.entityId&&f.cardId===source.cardId
   &&f.triggerKeyword==='TRIGGER_VISUAL'&&f.line>=departure.line
   &&f.parents?.some(parent=>saleRoots.some(root=>root.frameId===parent.frameId)));
  if(!triggers.length)return false;
  const stats=triggers.flatMap(frame=>frame.statChanges);
  return [['ATK',source.attack],['HEALTH',source.health]].every(([tag,amount])=>{
   const changes=stats.filter(row=>row.tag===tag);
   return changes.every(row=>[row.prev,row.value].every(integer)&&row.value>=row.prev)
    &&changes.reduce((sum,row)=>sum+row.value-row.prev,0)===amount;
  });
 });
}
function captureDiscardShrine(state,action,cardFor){
 const ledger=state.parser.lifeResourceLedger(),owner=state.humanPlayer()?.playerId,
  sources=new Set(action.resourceGrowthExpected.discardShrineArrivals.map(e=>e.sourceEntityId)),
  victims=new Set(action.resourceGrowthExpected.discardShrineArrivals.map(e=>e.discardedEntityId)),
  records=_modDataCardCatalog.records,rows=[...state.entities.values()];
 return {line:state.parser.lineNumber,context:_reqSpellRuntimeContext().observedStamp(state),
  streamId:ledger.streamId,epoch:ledger.epoch,existingIds:rows.map(id),
  frames:structuredClone(ledger.identityFrames.filter(f=>sources.has(f.entityId)&&f.cardId===DISCARD_SHRINE
   &&f.type==='TRIGGER'&&f.triggerKeyword==='TRIGGER_VISUAL'&&f.owner===owner&&f.completed)),
  victims:structuredClone(rows.filter(e=>victims.has(e.id)&&e.tags.CONTROLLER===owner)),
  arrivals:structuredClone(rows.filter(e=>{
   if(e.tags.CONTROLLER!==owner||e.tags.CARDTYPE!=='MINION'||!sources.has(e.tags.CREATOR)||e.tags.CREATOR_DBID!==134319)return false;
   const c=cardFor(e.cardId),r=records[e.cardId];
   return c?.type==='Minion'&&c.set==='Battlegrounds'&&c.dbfId===r?.identity.dbfId
    &&r.printed.races?.some(race=>race==='ABERRATION'||race==='ALL');
  }))};
}
function discardShrineReceipt(action,before,after){
 const expected=action.resourceGrowthExpected.discardShrineArrivals,p=before.discardShrineProof,q=after.discardShrineProof,
  joint=action.resourceGrowthExpected.jointDiscardCapacity??action.aberrationPayoutExpected?.jointDiscardCapacity,
  owner=action.resourceGrowthExpected.playerId,equal=_modUtil.isDeepStrictEqual;
 if(!p?.context||!q||!equal(p.context,q.context)||p.context.playerId!==owner||p.streamId!==q.streamId||p.epoch!==q.epoch)return null;
 const prior=new Set(p.existingIds),current=_reqDataCurrentVisibleState(),used=new Set(),arrivals=[];
 for(const sourceEntityId of new Set(expected.map(e=>e.sourceEntityId))){
  const victims=expected.filter(e=>e.sourceEntityId===sourceEntityId).map(e=>e.discardedEntityId),
   frames=q.frames.filter(f=>f.entityId===sourceEntityId&&f.line>p.line&&f.completedAtSource.line<=q.line);
  for(const frame of frames){
   const parent=frame.parents.findLast(f=>f.entityId===action.entityId&&f.cardId===action.cardId
    &&f.owner===owner&&['POWER','PLAY','TRIGGER'].includes(f.type)&&f.line>p.line);
   if(!parent||!victims.some(id=>q.victims.some(e=>e.id===id&&e.zoneTransitions?.some(z=>z.from==='HAND'
    &&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(z.to)&&z.channel==='PowerTaskList'&&z.line<frame.line
    &&z.causes?.some(f=>f.frameId===parent.frameId)))))continue;
   const fresh=q.arrivals.filter(e=>e.tags.CREATOR===sourceEntityId&&e.tags.ZONE==='HAND'&&!prior.has(e.id)&&!used.has(e.id)
    &&current.visible(e,{types:['MINION'],zones:['HAND']})&&['CREATOR','CREATOR_DBID'].every(k=>current.currentTag(e,k)
     &&e.tagSources?.[k]?.channel==='PowerTaskList'&&e.tagSources[k].line>frame.line&&e.tagSources[k].line<=frame.completedAtSource.line)
    &&e.zoneTransitions?.some(z=>z.to==='HAND'&&z.line>frame.line&&z.line<=frame.completedAtSource.line
     &&z.causes?.some(f=>f.frameId===frame.frameId)));
   if(fresh.length!==1)continue;
   const e=fresh[0];used.add(e.id);arrivals.push({entityId:e.id,cardId:e.cardId,sourceEntityId,frameId:frame.frameId});
  }
  const delivered=arrivals.filter(r=>r.sourceEntityId===sourceEntityId).length;
  if(joint?delivered>victims.length:delivered!==victims.length)return null;
 }
 if(joint&&!joint.allocations.some(r=>r.secondaryArrivals===arrivals.length))return null;
 return {status:'confirmed',arrivals};
}
function primaryDiscardArrivalCount(action,before,after,unshared){
 const joint=action.resourceGrowthExpected?.jointDiscardCapacity;
 if(!joint)return unshared;
 const shrine=discardShrineReceipt(action,before,after);
 return shrine?joint.allocations.find(row=>row.secondaryArrivals===shrine.arrivals.length)?.primaryArrivals??null:null;
}
function matchesHeroArrivalOutcome(e,action){
 const receipt=action.heroChoiceReceipt;
 return e?.heroMinionArrivals==null||e.heroMinionArrivals===(receipt?.generatedCount??receipt?.arrivalEntityIds?.length);
}
function verifyResourceGrowth(action,before,after){
 const e=action.resourceGrowthExpected;
 if(e?.outcomeReceipts)return Array.isArray(e.outcomeReceipts)&&e.outcomeReceipts.length>0
  &&e.outcomeReceipts.some(variant=>variant&&!variant.outcomeReceipts
   &&verifyResourceGrowth({...action,resourceGrowthExpected:variant},before,after));
 if(!matchesHeroArrivalOutcome(e,action))return false;
 if(e?.recruitMissions){
  const receipt=require('./season15/recruit-counter-missions').receipt(e.recruitMissions,before?.recruitMissionProof,after?.recruitMissionProof,action);
  if(!Object.isFrozen(action))action.recruitMissionReceipt=receipt;
  if(!receipt?.effectConfirmed)return false;
 }
 const shrine=e?.discardShrineArrivals?.length?discardShrineReceipt(action,before,after):null;
 if(e?.discardShrineArrivals?.length&&!shrine)return false;
 if(e?.playedType&&(!_modUtil.isDeepStrictEqual(e.playedType,before?.playedTypeProof)
  ||!_modUtil.isDeepStrictEqual(e.playedType,after?.playedTypeProof)))return false;
 if(e?.hammer&&!_reqHammerAuraGrowth().verify(e.hammer,before,after))return false;
 if(e?.colossusSale&&!verifyColossusSale(e.colossusSale,before?.colossusSaleProof,after?.colossusSaleProof))return false;
 if(e?.physicalCoupon){
  const receipt=require('./hero-damage-discount').physicalCouponReceipt(e.physicalCoupon,before?.physicalCoupon,after?.physicalCoupon);
  if(!Object.isFrozen(action))action.physicalCouponReceipt=receipt;
  if(!receipt.fullEffectConfirmed)return false;
 }
 if(e?.demonBaitSale&&!_reqDemonBaitGrowth().verifySale(e.demonBaitSale,before?.demonBaitSale,after?.demonBaitSale))return false;
 if(e?.demonBaitBattlecry&&!_reqDemonBaitGrowth().verifyBattlecry(e.demonBaitBattlecry,before?.demonBaitBattlecry,after?.demonBaitBattlecry))return false;
 if(e?.randomRefreshBattlecry&&!require('./random-refresh-shop').verifyBattlecry(e.randomRefreshBattlecry,
  before?.randomRefreshInstallation,after?.randomRefreshInstallation))return false;
 if(e?.linkedDiscardExpected&&!_reqWanderingSpellLink().verifyReceipt(e.linkedDiscardExpected,before,after))return false;
 const currentCast=e?.castSources?.some(s=>['spell-siphon','tavern-self-scaling'].includes(s.source?.family)),equal=_modUtil.isDeepStrictEqual;
 if(!_reqSpellRuntimeContext().receiptMatches(e?.castContext,before,after,{required:currentCast}))return false;
 const consumedMeals=new Set();
 for(const {source} of e?.castSources||[]){
  if(source?.family!=='felboar-countdown'||!source.deferredMeals?.length)continue;
  const meals=_reqFelboarSpellCounter().observedMeals(source,action,before,after);
  if(!meals)return false;
  for(const id of meals)consumedMeals.add(id);
 }
 if(currentCast||e?.castRoster){
  if(!Array.isArray(e?.castRoster)||!equal(e.castRoster,before?.castRoster)||!Array.isArray(after?.castRoster))return false;
  for(const r of e.castRoster){const a=after.castRoster.filter(n=>n.entityId===r.entityId);
   if(!a.length&&r.zone==='shop'&&consumedMeals.has(r.entityId))continue;
   if(a.length!==1||['cardId','zone','controller','silenced','dormant'].some(k=>a[0][k]!==r[k]))return false;
  }
 }
 if(e?.schemaVersion!==1||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||before?.entity?.id!==action.entityId||before.entity.cardId!==action.cardId||!Array.isArray(e.recipients)
  ||new Set(e.recipients.map(r=>r?.entityId)).size!==e.recipients.length
  ||e.recipients.some(r=>!r?.before||!['board','hand','shop'].includes(r.zone||'board')||!['board','hand','shop'].includes(r.afterZone||r.zone||'board'))
  ||e.discardedEntityId!=null&&action.target!==e.discardedEntityId)return false;
 if(action.kind==='buy'){
  const triple=action.tripleAcquisitionReceipt?.status==='confirmed';
  if(before.entity.controller===e.playerId||before.entity.zone!=='PLAY'||!triple&&(after?.entity?.controller!==e.playerId
    ||after.entity.id!==action.entityId||after.entity.cardId!==action.cardId||after.entity.zone!=='HAND'))return false;
 }else if(before.entity.controller!==e.playerId)return false;
 if(e.quilboar&&!require('./quilboar-cycle').verifyQuilboarExpected(e.quilboar,action,before,after))return false;
 for(const entry of e.castSources||[]){
  const source=entry?.source;
  if(!source||!Number.isSafeInteger(entry.casts)||entry.casts<1)return false;
  const oldSource=before.resourceCastSources?.find(r=>r?.id===source.entityId),
   newSource=after?.resourceCastSources?.find(r=>r?.id===source.entityId);
  const confirmed=action.spellQualityActivationExpected&&source.family==='tavern-spell-primary'&&source.entityId===action.target
   ?require('./activation-model').verifyDiscardedSpellQuality(action,source,before,after,oldSource,newSource)
   :require('./guide-spell-growth').verifyGuideSource(source,oldSource,newSource,
    e.playerId,entry.casts,[],{before:before.spellTrinketReplacement,after:after.spellTrinketReplacement});
  if(!confirmed)return false;
 }
 for(const s of e.callbackSources||[])for(const [snapshot,key]of [[before,'before'],[after,'after']]){
  const row=snapshot?.resourceGrowthRows?.find(r=>r.id===s.entityId);
  const textMatches=row?.cardText==null||plain(row.cardText)===s.text
   ||_reqSeason15TimewarpedDiscard().kindFor(s.cardId)==='voidpriest'
    &&_reqSeason15TimewarpedDiscard().textMatches(plain(row.cardText),s.text,row.scriptData)
   ||(_reqSdkDiscardGrowth().IDS.has(s.cardId)||/^BG36_109(?:_G)?$/.test(s.cardId)||/^BG31_843(?:_G)?$/.test(s.cardId)||/^BG35_150(?:_G)?$/.test(s.cardId))
    &&plain(row.cardText)===s.text.replace(/\{(\d+)\}/g,(_,i)=>String(row.scriptData?.['TAG_SCRIPT_DATA_NUM_'+(Number(i)+1)]))
   ||/^BG34_110(?:_G)?$/.test(s.cardId)&&s.text===plain(_modDataCardCatalog.records[s.cardId].printed.templateText)
    &&require('../data/history-self-scaling').parameters(s.cardId,Array.from({length:6},(_,i)=>row.scriptData?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]),row.cardText)!==null
   ||_reqPlayedResourceGrowth().nagaIds.has(s.cardId)&&_reqPlayedResourceGrowth().nagaTextMatches(s.cardId,row.cardText,row.scriptData)
   ||/^BG31_332(?:_G)?$/.test(s.cardId)&&plain(row.cardText)===s.text.replaceAll('@',String(row.scriptData?.TAG_SCRIPT_DATA_NUM_1))
   ||/^(?:BG34_Giant_327|BG25_032|BG32_234|BG35_MagicItem_713|BG36_352|BG26_137|BG36_851)(?:_G)?$/.test(s.cardId)&&plain(row.cardText)===Array.from({length:4},(_,i)=>i)
    .reduce((text,i)=>text.replaceAll('{'+i+'}',String(row.scriptData?.['TAG_SCRIPT_DATA_NUM_'+(i+1)])),s.text);
  if(!row||row.cardId!==s.cardId||row.controller!==e.playerId||row.zone!==(s.zone??'PLAY')||row.cardType!==(s.cardType??'MINION')
   ||row.silenced||row.dormant||!textMatches||!s[key]
   ||Object.entries(s[key]).some(([k,v])=>row.scriptData?.[k]!==v))return false;
 }
 if(e.deity){const a=before.deity,b=after?.deity;
  if(!deityReady(a)||!deityReady(b)||a.playerId!==e.playerId||b.playerId!==e.playerId
   ||a.cardId!==e.deity.before.cardId||b.cardId!==a.cardId||a.playerEntityId!==e.deity.before.playerEntityId
   ||b.playerEntityId!==a.playerEntityId||a.attack!==e.deity.before.attack||a.health!==e.deity.before.health
   ||b.attack<e.deity.after.attack||b.health<e.deity.after.health)return false;
 }
 for(const r of e.recipients||[]){const a=before.resourceGrowthRows?.find(x=>x.id===r.entityId),b=after?.resourceGrowthRows?.find(x=>x.id===r.entityId),owner=r.controller??e.playerId;
  if(!a||!b||a.cardId!==r.cardId||b.cardId!==r.cardId||a.controller!==owner||b.controller!==owner
   ||(r.zone==='shop'?owner===e.playerId||!Number.isSafeInteger(owner):owner!==e.playerId)
   ||a.zone!==(r.zone==='hand'?'HAND':'PLAY')||b.zone!==((r.afterZone||r.zone)==='hand'?'HAND':'PLAY')||a.attack!==r.before.attack||a.health!==r.before.health
   ||(r.attack<0?b.attack>r.before.attack+r.attack:b.attack<r.before.attack+r.attack)
   ||(r.health<0?b.health>r.before.health+r.health:b.health<r.before.health+r.health))return false;
 }
 if(e.discardStatAttachments&&!require('./stat-attachment-receipt').verifyDiscard(action,before,after))return false;
 if(e.timewarpedDiscards&&!_reqSeason15TimewarpedDiscard().verify(e.timewarpedDiscards,action,before,after))return false;
 if(shrine)action.discardShrineReceipt=shrine;
 if(e.huhuranReplay)action.timewarpedHuhuranReceipt=require('./season15/timewarped-huhuran')
  .observe(e.huhuranReplay,before.huhuranReplayProof,after?.huhuranReplayProof);
 return true;
}
function observeResourceReceipt(pending,action,receipt){
 if(!pending||pending.actionAttemptId!==receipt.actionAttemptId||pending.entityId!==action.entityId||pending.cardId!==action.cardId)return null;
 if(pending.actionIdentity&&['kind','entityId','cardId','target','position'].some(k=>(pending.actionIdentity[k]??null)!==(action[k]??null)))return null;
 const out={actionAttemptId:receipt.actionAttemptId,kind:action.kind,sourceEntityId:action.entityId,cardId:action.cardId,
  gameId:pending.snapshot.gameId,round:pending.snapshot.round,routeId:'observed-resource-growth',
  actorConfidence:'unknown',status:'effect-unconfirmed',observedStatGain:null,scope:pending.expected?.scope||'known-resource-callbacks',
  ...(pending.expected?.retention?{retention:pending.expected.retention}:{})};
 if(receipt.result!=='ok'||receipt.receiptLevel!=='sendOption')return out;
 const effectConfirmed=receipt.effectStatus==='confirmed';
 const selected=action.chestOutcomeReceipt,variant=selected?.status==='resource-outcome-observed'
  &&Number.isSafeInteger(selected.index)?action.spendChestExpected?.outcomeReceipts?.[selected.index]:null;
 const selectedConsume=action.consumeOutcomeReceipt,consumeVariant=selectedConsume?.status==='resource-outcome-observed'
  &&Number.isSafeInteger(selectedConsume.index)?action.consumeOutcomeReceipts?.[selectedConsume.index]:null;
 const selectedSteal=action.tavernStealOutcomeReceipt,stealVariant=selectedSteal?.status==='resource-outcome-observed'
  &&Number.isSafeInteger(selectedSteal.index)?action.tavernStealOutcomeReceipts?.[selectedSteal.index]:null;
 const before=pending.snapshot,after=receipt.growthSnapshot,baseExpected=stealVariant
  ?stealVariant.resourceGrowthExpected??pending.expected:consumeVariant&&consumeVariant.totalArrivals===selectedConsume.arrivals
  ?consumeVariant.resourceGrowthExpected??pending.expected:variant&&variant.sequence.arrivals===selected?.arrivals
   ?variant.resourceGrowthExpected??pending.expected:pending.expected;
 if(!after||after.phase!=='recruit'||['gameId','turn','round','contextVersion','rulesVersion','playerId'].some(k=>before[k]!==after[k]))return {...out,status:effectConfirmed?'observation-context-changed':out.status};
 const observedArrivalGrowth=effectConfirmed&&action.heroChoiceReceipt?.arrivalGrowth;
 if(observedArrivalGrowth?.length)out.causalArrivalGrowth=structuredClone(observedArrivalGrowth);
 // Input submission is known. Growth snapshots contain
 // raw zone entities, not action-verifier rows; identify its actual stat
 // branch here before attributing bounded gains from those same entities.
 const matchesOutcome=(variant,exact)=>
  matchesHeroArrivalOutcome(variant,action)&&variant.recipients?.every(r=>{
   const zone=r.zone||'board',a=before[zone]?.find(e=>id(e)===r.entityId&&e.cardId===r.cardId),
    b=after[r.afterZone||zone]?.find(e=>id(e)===r.entityId&&e.cardId===r.cardId),owner=r.controller??variant.playerId;
   return a&&b&&a.tags.CONTROLLER===owner&&b.tags.CONTROLLER===owner
    &&a.tags.ATK===r.before.attack&&a.tags.HEALTH===r.before.health
    &&(exact?b.tags.ATK===r.before.attack+r.attack&&b.tags.HEALTH===r.before.health+r.health
     :(r.attack<0?b.tags.ATK<=r.before.attack+r.attack:b.tags.ATK>=r.before.attack+r.attack)
      &&(r.health<0?b.tags.HEALTH<=r.before.health+r.health:b.tags.HEALTH>=r.before.health+r.health));
  })&&(!variant.deity||(exact?after.deity?.attack===variant.deity.after.attack&&after.deity?.health===variant.deity.after.health
   :after.deity?.attack>=variant.deity.after.attack&&after.deity?.health>=variant.deity.after.health));
 const variants=baseExpected?.outcomeReceipts;
 const e=variants?variants.find(v=>matchesOutcome(v,true))??variants.find(v=>matchesOutcome(v,false)):baseExpected;
 if(e?.schemaVersion!==1||!Array.isArray(e.recipients)||new Set(e.recipients.map(r=>r?.entityId)).size!==e.recipients.length
  ||e.recipients.some(r=>!r||!['board','hand','shop'].includes(r.zone||'board')||!['board','hand','shop'].includes(r.afterZone||r.zone||'board'))
  ||e.deity&&(!e.deity.before||!e.deity.after))return {...out,status:out.causalArrivalGrowth?'observed-arrival-callbacks':effectConfirmed?'expectation-unavailable':out.status};
 let gain=0,deityGain=null,known=0,complete=true;const zones={},recipients=[];
 const bounded=(limit,delta)=>limit>=0?Math.min(limit,Math.max(0,delta)):Math.max(limit,Math.min(0,delta));
 const add=(zone,entityId,predicted,value,valid,axes)=>{
  const z=zones[zone]??={predictedStatGain:0,observedStatGain:null,expectedRecipients:0,observedRecipients:0,coverage:'partial'};
  z.predictedStatGain+=predicted;z.expectedRecipients++;
  if(valid){gain+=value;known++;z.observedRecipients++;z.observedStatGain=(z.observedStatGain??0)+value;}else complete=false;
  const observed=valid?{attack:axes.after.attack-axes.before.attack,health:axes.after.health-axes.before.health}:null;
  recipients.push({zone,entityId,predictedStatGain:predicted,observedStatGain:valid?value:null,observed:valid,
   stateDelta:valid?{...axes,observed,residual:{attack:observed.attack-axes.predicted.attack,health:observed.health-axes.predicted.health}}:null});
 };
 for(const r of e.recipients||[]){const zone=r.zone||'board',afterZone=r.afterZone||zone,
  a=(before[zone]||[]).find(x=>id(x)===r.entityId&&x.cardId===r.cardId),b=(after[afterZone]||[]).find(x=>id(x)===r.entityId&&x.cardId===r.cardId),owner=r.controller??e.playerId;
  const valid=!!a&&!!b&&a.tags?.CONTROLLER===owner&&b.tags?.CONTROLLER===owner
   &&(zone==='shop'?Number.isSafeInteger(owner)&&owner!==e.playerId&&afterZone==='shop':owner===e.playerId)
   &&a.tags.ZONE===(zone==='hand'?'HAND':'PLAY')&&b.tags.ZONE===(afterZone==='hand'?'HAND':'PLAY')
   &&a.tags.CARDTYPE==='MINION'&&b.tags.CARDTYPE==='MINION'
   &&[a.tags.ATK,a.tags.HEALTH,b.tags.ATK,b.tags.HEALTH].every(integer)&&[r.attack,r.health].every(Number.isSafeInteger)
   &&(!r.before||a.tags.ATK===r.before.attack&&a.tags.HEALTH===r.before.health);
  const value=valid?bounded(r.attack,b.tags.ATK-a.tags.ATK)+bounded(r.health,b.tags.HEALTH-a.tags.HEALTH):0;
  add(afterZone,r.entityId,r.attack+r.health,value,valid,valid?{before:{attack:a.tags.ATK,health:a.tags.HEALTH},
   after:{attack:b.tags.ATK,health:b.tags.HEALTH},predicted:{attack:r.attack,health:r.health}}:null);
 }
 if(e.deity){const a=before.deity,b=after.deity,d=e.deity,
  valid=deityReady(a)&&deityReady(b)&&['playerEntityId','playerId','cardId','dbfId','attack','health'].every(k=>a[k]===d.before[k])
   &&['playerEntityId','playerId','cardId','dbfId'].every(k=>a[k]===b[k])&&a.playerId===e.playerId;
  deityGain=valid?bounded(d.after.attack-d.before.attack,b.attack-a.attack)+bounded(d.after.health-d.before.health,b.health-a.health):null;
  add('deity',d.before.playerEntityId,d.after.attack+d.after.health-d.before.attack-d.before.health,deityGain||0,valid,
   valid?{before:{attack:a.attack,health:a.health},after:{attack:b.attack,health:b.health},
    predicted:{attack:d.after.attack-d.before.attack,health:d.after.health-d.before.health}}:null);
 }
 const deltas=recipients.flatMap(r=>r.stateDelta?[r.stateDelta]:[]),sum=key=>deltas.reduce((out,d)=>
  ({attack:out.attack+d[key].attack,health:out.health+d[key].health}),{attack:0,health:0}),
  stateComparison={schema:'resource-current-state-comparison/v1',
   status:!known?'unavailable':!complete?'partial-observation':deltas.some(d=>d.residual.attack||d.residual.health)?'unattributed-residual':'predicted-axes-matched',
   effectSettlement:effectConfirmed?'confirmed':'unconfirmed',coverage:complete?'complete':'partial',
   expectedRecipients:recipients.length,observedRecipients:known,predicted:known?sum('predicted'):null,
   observed:known?sum('observed'):null,residual:known?sum('residual'):null,
   basis:'paired-current-stats; observed subset only; no action-source attribution',trainingLabel:false};
 if(!effectConfirmed)return {...out,stateComparison,
  recipients:recipients.map(({zone,entityId,stateDelta})=>({zone,entityId,stateDelta}))};
 for(const z of Object.values(zones))z.coverage=z.observedRecipients===z.expectedRecipients?'complete':'partial';
 return {...out,status:!complete&&known?'partially-observed':known&&gain!==0?'observed':!known?'stat-observation-unavailable':'no-attributable-gain',
  observedStatGain:known?gain:null,deityStatGain:deityGain,coverage:complete?'complete':'partial',zoneBreakdown:zones,recipients,stateComparison,
  statChangeBasis:'bounded-signed-current-state-delta',predictedStatGain:recipients.reduce((n,r)=>n+r.predictedStatGain,0)};
}
module.exports={applyResourceGrowth,verifyResourceGrowth,captureColossusSale,discardShrinePayout,discardShrineCapacity,captureDiscardShrine,discardShrineReceipt,primaryDiscardArrivalCount,sourceRule,originalParameters,originalSourceDefinition,observeResourceReceipt,growthLeaves,arrivalOrders,discardSelfCastPrimary,isDiscardKind};
