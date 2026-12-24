'use strict';
const _reqTavernSpellPrimary = () => require('./tavern-spell-primary');
const _reqGlobalInfoState = () => require('./global-info-state');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqDataCurrentEffectiveRaces = () => require('../data/current-effective-races');
const _reqDataHistorySelfScaling = () => require('../data/history-self-scaling');
const _reqSpellTriggerSource = () => require('./spell-trigger-source');
const _reqThresholdKeywords = () => require('./threshold-keywords');
const {fullWarbandSources}=require('../data/season15-mission-rewards');
const active=require('../data/observed-values').active,raptor=id=>/^BG33_842(?:_G)?$/.test(id),
 tyrant=id=>/^BG31_361(?:_G)?$/.test(id),fallingGolem=id=>/^BG35_342(?:_G)?$/.test(id),
 extortionist=id=>/^BG36_524(?:_G)?$/.test(id),frostling=id=>/^BG26_537(?:_G)?$/.test(id);
const BEAST_TRINKET='BG35_MagicItem_871';
const historySelfScaling=_reqDataHistorySelfScaling();
const QUEST_ENTRY_AURAS={
 BG24_Reward_125:{dbf:90865,text:'你的随从拥有+4攻击力。',attack:4,health:0},
 BG24_Reward_364:{dbf:97597,text:'你的随从拥有+7/+7，在其攻击后便会死亡。死得很惨。',attack:7,health:7},
};
function questRewardEntrySources(ctx,cardFor){
 // These model rows already come from the owner's active PLAY rewards.
 // Raw source activity is captured separately by the physical-play receipt.
 return (ctx.questRewardEntities||[]).flatMap(e=>{
  const cardId=e.cardId??e.CardId,rule=QUEST_ENTRY_AURAS[cardId],entityId=e.entityId??e.id,
   c=rule&&cardFor(cardId),f=rule&&_modDataCardCatalog.records[cardId];
  return rule&&Number.isSafeInteger(entityId)&&entityId>0&&c?.id===cardId&&c.dbfId===rule.dbf
   &&f.identity.dbfId===rule.dbf&&f.printed.type==='BATTLEGROUND_QUEST_REWARD'
   &&c.type==='Battleground_quest_reward'&&c.set==='Battlegrounds'&&c.text===rule.text&&f.printed.templateText===rule.text
   &&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n)
   ?[{entityId,cardId,owner:ctx.playerId,attack:rule.attack,health:rule.health}]:[];
 });
}
function trinketEntrySources(ctx,cardFor){
 const slots=_reqDataCurrentScriptSlots(),current=_reqDataCurrentVisibleState(),
  activity=require('../data/current-activity'),f=_modDataCardCatalog.records[BEAST_TRINKET],c=cardFor(BEAST_TRINKET);
 return (ctx.trinkets||[]).filter(e=>e.cardId===BEAST_TRINKET).flatMap(e=>{
  const attack=slots.read(e,1).value,health=slots.read(e,2).value,text=f.printed.templateText,
   rendered=text.replaceAll('{0}',String(attack)).replaceAll('{1}',String(health));
  return c?.id===BEAST_TRINKET&&c.dbfId===f.identity.dbfId&&c.type==='Battleground_trinket'&&c.set==='Battlegrounds'
   &&c.text===text&&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n)
   &&current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})&&e.tags.CONTROLLER===ctx.playerId
   &&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false
   &&[attack,health].every(n=>Number.isSafeInteger(n)&&n>=0)&&slots.unused(e,3)
   &&[e.tags.CARDTEXT,e.cardText].every(t=>t==null||t===text||t===rendered)
   ?[{family:'board-entry-trinket-growth',entityId:e.id??e.entityId,cardId:e.cardId,owner:ctx.playerId,attack,health,text}]:[];
 });
}
function minionPlaySource(node,candidate){
 if(candidate.action?.kind!=='play')return null;
 const held=node.hand.find(e=>e.id===candidate.action.entityId&&e.cardId===candidate.action.cardId);
 return held?.tags?.CARDTYPE==='MINION'&&held.tags.ZONE==='HAND'&&held.tags.CONTROLLER===node.playerId?held:null;
}
function goldenPlaySource(node,candidate,cards){
 const held=minionPlaySource(node,candidate);
 return held&&require('./copy-eligibility').copyEligibility(held,cards).golden===true?held:null;
}
function retainedEntryLayer(node,held,cards){
 if(!held||!fallingGolem(held.cardId)&&held.cardId!=='BG36_524'&&!historySelfScaling.painPromoters.has(held.cardId))return null;
 const key=historySelfScaling.handCounterKey(held.cardId),count=_reqGlobalInfoState().select(node)?.[key];
 return historySelfScaling.observedAppliedLayer(held,node.playerId,count,cards);
}
function elementalPlayBinding(node,candidate,cards,cardFor=id=>cards?.getCard(id,false)){
 const source=minionPlaySource(node,candidate);if(!source)return null;
 const global=_reqGlobalInfoState().select(node),types=_reqDataCurrentEffectiveRaces().read(source,node,cardFor),
  elemental=types?.races.some(r=>r==='ELEMENTAL'||r==='ALL')===true,providers=[],unknown=[],
  candidates=[...node.board,...node.hand].filter(e=>active(e)&&frostling(e.cardId));
 if(!types){
  for(const provider of candidates)unknown.push({entityId:provider.id,cardId:provider.cardId,entryEntityId:source.id,
   reason:'elemental-play-effective-races-unobserved'});
  if(Number.isSafeInteger(global?.FrostlingBonus))unknown.push({entityId:source.id,cardId:source.cardId,
   reason:'elemental-play-effective-races-unobserved',observedPlayedCount:global.FrostlingBonus});
 }else if(elemental){
  for(const provider of candidates){
   const pair=_reqDataHistorySelfScaling().currentPair(provider,cards),
    fields={entityId:provider.id,cardId:provider.cardId,entryEntityId:source.id,currentPair:pair};
   if(!pair){unknown.push({...fields,reason:'frostling-current-pair-unobserved'});continue;}
   if(global?.ElementalAttackBuff!==0||global?.ElementalHealthBuff!==0){
    unknown.push({...fields,reason:'frostling-elemental-global-current-pair-relation-unobserved',
     elementalAttackBuff:global?.ElementalAttackBuff??null,elementalHealthBuff:global?.ElementalHealthBuff??null});continue;
   }
   if(provider.id===source.id&&global?.FrostlingBonus!==0){
    unknown.push({...fields,reason:'frostling-self-scaling-hand-history-layer-unobserved',observedPlayedCount:global?.FrostlingBonus??null});continue;
   }
   providers.push({entityId:provider.id,cardId:provider.cardId,zone:provider.tags.ZONE,attack:pair[0],health:pair[1]});
  }
 }
 return {source,elemental,typesKnown:!!types,providers,unknown,history:global?.FrostlingBonus??null};
}
// The SDK's full summon path also fires combat/quest/trinket effects already
// owned by other recruit models. Reuse its relevant entry hooks here.
function apply(node,draft,candidate,cards){
 const cardFor=id=>cards?.getCard(id,false);
 const elemental=elementalPlayBinding(node,candidate,cards,cardFor),unknown=[...(elemental?.unknown||[])],golden=goldenPlaySource(node,candidate,cards);
 if(golden){
  const providers=[],goldenHistory=_reqGlobalInfoState().select(node)?.GoldenMinionsPlayedThisGame;
  for(const provider of [...node.board,...node.hand])if(provider.id!==golden.id&&active(provider)&&extortionist(provider.cardId)){
   if(_reqDataHistorySelfScaling().currentPair(provider,cards)!==null)providers.push(provider.id);
   else unknown.push({entityId:provider.id,cardId:provider.cardId,entryEntityId:golden.id,
    reason:'golden-play-self-scaling-current-pair-unobserved'});
  }
  if(providers.length||Number.isSafeInteger(goldenHistory)&&goldenHistory>=0){
   const result=_reqSdkEndTurn().project(draft,golden,{cards,projectedOrder:true,primaryGoldenPlay:{providerIds:providers}});
   if(result.status!=='modeled')return result;
   draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.map(row=>({...row,
    sourceId:String(row.sourceEntityId),targetId:String(row.targetId),effectId:'golden-minion-physical-play',entryEntityId:golden.id,
    phase:'recruit',lifetime:row.lifetime??'while-source-active',uncertainty:'deterministic'}))];
  }
 }
 if(elemental?.elemental&&(elemental.providers.length||Number.isSafeInteger(elemental.history)&&elemental.history>=0)){
  const source=elemental.source,result=_reqSdkEndTurn().project(draft,source,{cards,projectedOrder:true,
   primaryElementalPlay:{providerIds:elemental.providers.map(e=>e.entityId)}});
  if(result.status!=='modeled')return result;
  draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.map(row=>({...row,
   sourceId:String(row.sourceEntityId),targetId:String(row.targetId),effectId:'elemental-minion-physical-play',entryEntityId:source.id,
   phase:'recruit',lifetime:row.lifetime??'while-source-active',uncertainty:'deterministic'}))];
 }
 if(!candidate.addBoard?.cardId){
  if(unknown.length)draft.flags={...draft.flags,boardEntryObservationRequired:[...(draft.flags?.boardEntryObservationRequired||[]),...unknown]};
  return true;
 }
 const source=draft.board.find(e=>e.id===candidate.addBoard.id),held=minionPlaySource(node,candidate),
  fillMissions=fullWarbandSources(node,held,cardFor),
  currentLubber=require('./season15/lubber-shop').inspect(node,held,cardFor),
  sentinel=require('./season15/sentinel-quality').inspect(node,held,cardFor),
  survivor=held?.id===source.id&&_reqThresholdKeywords().goldenEntry(held,node,cards),
  api=_reqSdkEndTurn().sdk(node),
  existing=node.board.filter(e=>e.id!==source.id&&active(e)&&typeof api.mappings[e.cardId]?.onSpawnedBoardAura==='function'),
  global=_reqGlobalInfoState().select(node),
  types=_reqDataCurrentEffectiveRaces().read(source,draft,cardFor),
  physicalBeastEntry=types?.races.some(r=>r==='BEAST'||r==='ALL')===true,
  possibleBeast=types===null||physicalBeastEntry,
  beastProviders=[...node.board,...node.hand].filter(e=>e.id!==source.id&&active(e)&&tyrant(e.cardId)),
  selfModel=_reqSpellTriggerSource(),selfScaling=active(source)&&selfModel.tavernSelfIds.has(source.cardId),
  selfPair=selfScaling?selfModel.tavernSelfCurrentPair(source,cards):null,
  selfHistory=selfScaling?global?.TavernSpellsCastThisGame:null,
  selfLatestHistory=selfScaling?_reqGlobalInfoState().select(draft)?.TavernSpellsCastThisGame:null,
  zeroHistoryUnknownSelf=selfScaling&&selfLatestHistory===0&&selfPair===null,
  knownSelfEntry=selfScaling&&selfHistory===0&&selfPair!==null,
  tyrantSelf=active(source)&&tyrant(source.cardId),golemSelf=active(source)&&fallingGolem(source.cardId),
  extortionistSelf=active(source)&&extortionist(source.cardId),
  retainedLayer=retainedEntryLayer(node,minionPlaySource(node,candidate),cards),
  golemPair=golemSelf?retainedLayer?.pair??historySelfScaling.currentPair(source,cards):null,
  golemHistory=golemSelf?_reqGlobalInfoState().select(draft)?.DeathrattlesTriggeredThisGame:null,
  zeroHistoryUnknownGolem=golemSelf&&golemHistory===0&&golemPair===null,
  extortionistPair=extortionistSelf?retainedLayer?.pair??historySelfScaling.currentPair(source,cards):null,
  extortionistLatestHistory=extortionistSelf?_reqGlobalInfoState().select(draft)?.GoldenMinionsPlayedThisGame:null,
  zeroHistoryUnknownExtortionist=extortionistSelf&&extortionistLatestHistory===0&&extortionistPair===null,
  knownTyrantEntry=tyrantSelf&&physicalBeastEntry&&global?.BeastsSummonedThisGame===0,
  knownGolemEntry=golemSelf&&golemHistory===0&&golemPair!==null,
  knownExtortionistEntry=extortionistSelf&&global?.GoldenMinionsPlayedThisGame===0&&extortionistPair!==null,
  own=fillMissions.some(row=>row.entityId===source.id)||!zeroHistoryUnknownGolem&&!zeroHistoryUnknownSelf&&!zeroHistoryUnknownExtortionist&&(active(source)&&typeof api.mappings[source.cardId]?.onDespawned==='function'||!!sentinel||!!survivor||knownSelfEntry||knownTyrantEntry||knownGolemEntry||knownExtortionistEntry),
  providers=existing.filter(e=>!raptor(e.cardId)),otherProviders=[...(physicalBeastEntry?beastProviders:[]),
   ...fillMissions.filter(row=>row.entityId!==source.id).map(row=>({id:row.entityId}))],
  jungleKings=possibleBeast?node.board.filter(e=>e.id!==source.id&&active(e)&&selfModel.jungleKingIds.has(e.cardId)):[],
  afterProviders=jungleKings.filter(e=>physicalBeastEntry&&selfModel.jungleKingPair(e,node.playerId,cardFor)),
  trinketProviders=physicalBeastEntry?trinketEntrySources(draft,cardFor):[],
  questRewardProviders=questRewardEntrySources(draft,cardFor);
 for(const e of jungleKings)if(!afterProviders.includes(e))unknown.push({entityId:e.id,cardId:e.cardId,
  entryEntityId:source.id,reason:'jungle-king-summon-current-source-unobserved'});
 for(const reward of draft.questRewardEntities||[]){
  const cardId=reward.cardId??reward.CardId,entityId=reward.entityId??reward.id;
  if(QUEST_ENTRY_AURAS[cardId]&&!questRewardProviders.some(s=>s.entityId===entityId))
   unknown.push({entityId,cardId,entryEntityId:source.id,reason:'quest-reward-entry-current-source-unbound'});
 }
 if(possibleBeast)for(const e of (draft.trinkets||[]).filter(e=>e.cardId===BEAST_TRINKET&&active(e)))
  if(!physicalBeastEntry||!trinketProviders.some(s=>s.entityId===(e.id??e.entityId)))unknown.push({entityId:e.id??e.entityId,
   cardId:e.cardId,entryEntityId:source.id,reason:physicalBeastEntry?'beast-entry-trinket-current-source-unobserved':'beast-entry-trinket-effective-races-unobserved'});
 unknown.push(...[...(own&&raptor(source.cardId)?[source]:[]),...existing.filter(e=>possibleBeast&&raptor(e.cardId))]
  .map(e=>({entityId:e.id,cardId:e.cardId,reason:'raptor-current-recruit-aura-and-combat-counter-binding-unmodeled'})));
 if(selfScaling&&!knownSelfEntry&&!zeroHistoryUnknownSelf)unknown.push({entityId:source.id,cardId:source.cardId,
  reason:selfLatestHistory===0?'tavern-self-scaling-entry-current-pair-unobserved':'tavern-self-scaling-hand-history-layer-unobserved',
  observedCastCount:Number.isSafeInteger(selfLatestHistory)&&selfLatestHistory>=0?selfLatestHistory:null,currentPair:selfPair});
 if(tyrantSelf&&!knownTyrantEntry)unknown.push({entityId:source.id,cardId:source.cardId,
  reason:types===null?'beast-entry-effective-races-unobserved':'beast-self-scaling-hand-history-layer-unobserved',
  observedSummonCount:global?.BeastsSummonedThisGame??null});
 if(golemSelf&&!knownGolemEntry&&!zeroHistoryUnknownGolem&&!retainedLayer)unknown.push({entityId:source.id,cardId:source.cardId,
  reason:golemHistory===0?'deathrattle-self-scaling-entry-current-pair-unobserved':'deathrattle-self-scaling-hand-history-layer-unobserved',
  observedTriggerCount:golemHistory??null,currentPair:golemPair});
 if(retainedLayer)source.currentHistorySelfScalingLayer=retainedLayer;
 if(extortionistSelf&&!knownExtortionistEntry&&!zeroHistoryUnknownExtortionist&&!retainedLayer)unknown.push({entityId:source.id,cardId:source.cardId,
  reason:extortionistLatestHistory===0?'golden-self-scaling-entry-current-pair-unobserved':'golden-self-scaling-hand-history-layer-unobserved',
  observedPlayedCount:extortionistLatestHistory??null,currentPair:extortionistPair});
 if(types===null){
  for(const provider of beastProviders)unknown.push({entityId:provider.id,cardId:provider.cardId,reason:'beast-entry-effective-races-unobserved',entryEntityId:source.id});
  if(Number.isSafeInteger(global?.BeastsSummonedThisGame)&&!tyrantSelf)unknown.push({entityId:source.id,cardId:source.cardId,
   reason:'beast-entry-effective-races-unobserved',observedSummonCount:global.BeastsSummonedThisGame});
 }
 const currentAttackQuest=(draft.questEntities||[]).some(q=>(q.CardId??q.cardId)==='BG27_Quest_801');
 const physicalEntry=minionPlaySource(node,candidate)?.id===source.id;
 if(own&&!raptor(source.cardId)||providers.length||otherProviders.length||afterProviders.length||trinketProviders.length||questRewardProviders.length||physicalBeastEntry&&Number.isSafeInteger(global?.BeastsSummonedThisGame)&&global.BeastsSummonedThisGame>=0||currentAttackQuest
  ||physicalEntry&&(draft.trinkets||[]).some(e=>e.cardId===SUMMON_REPLACEMENT)){
  const result=_reqSdkEndTurn().project(draft,source,{cards,projectedOrder:true,
   primaryBoardEntry:{targetId:source.id,own:own&&!raptor(source.cardId),providerIds:providers.map(e=>e.id),
    otherSpawnedProviderIds:otherProviders.map(e=>e.id),afterOtherSpawnedProviderIds:afterProviders.map(e=>e.id),
    trinketProviders,questRewardProviders,physicalBeastEntry,physicalEntry}});
  if(result.status!=='modeled')return result;
  _reqTavernSpellPrimary().projectQualityChange(draft,result.nativeGlobalGrowth?.delta??{},id=>cards.getCard(id,false));
  const paidMissions=fillMissions.filter(mission=>result.nativeBoardCounters?.some(counter=>
   counter.entityId===mission.entityId&&counter.missionCompleted));
  const entryEvent=row=>({...row,
   sourceId:String(row.sourceEntityId),targetId:String(row.targetId),effectId:'board-entry',entryEntityId:source.id,
   phase:'recruit',lifetime:row.lifetime??'while-source-active',uncertainty:'deterministic'});
  const entryEvents=result.events.flatMap(row=>{
   if(!paidMissions.length||row.zone!=='board'||!['recruit-board-entry','sdk-stat-callback'].includes(row.trigger))
    return [entryEvent(row)];
   // The SDK reports net target stats. Separate the known permanent Mission
   // grant from any aura the same entry applies to that minion.
   const paid=paidMissions.filter(mission=>mission.targetIds.includes(row.targetId));
   const attack=row.attack-paid.reduce((total,mission)=>total+mission.attack,0);
   const health=row.health-paid.reduce((total,mission)=>total+mission.health,0);
   return [...paid.map(mission=>({...entryEvent(row),sourceId:String(mission.entityId),sourceEntityId:mission.entityId,
    effectId:'full-warband-mission',lifetime:'permanent',attack:mission.attack,health:mission.health})),
   ...(attack||health?[entryEvent({...row,attack,health})]:[])];
  });
  draft.transitionEvents=[...(draft.transitionEvents||[]),...entryEvents];
 }
 if(physicalEntry){
  const grown=require('./volumizer-first-use').project(draft,node,minionPlaySource(node,candidate),cardFor);
  if(grown.length)draft.transitionEvents=[...(draft.transitionEvents||[]),...grown];
 }
 const combatParameterReason=zeroHistoryUnknownGolem?'deathrattle-self-scaling-current-pair-unobserved'
  :zeroHistoryUnknownSelf?'tavern-self-scaling-current-pair-unobserved'
  :zeroHistoryUnknownExtortionist?'golden-self-scaling-current-pair-unobserved':null;
 if(combatParameterReason)draft.flags={...draft.flags,
  combatParameterObservationRequired:[...(draft.flags?.combatParameterObservationRequired||[]),
   {entityId:source.id,cardId:source.cardId,reason:combatParameterReason}]};
 if(unknown.length)draft.flags={...draft.flags,boardEntryObservationRequired:[...(draft.flags?.boardEntryObservationRequired||[]),...unknown]};
 return true;
}
// These rows describe the native transition already owned by apply(). They
// enter the existing physical-play outcome receipt, never a second buff pass.
function nativeSources(node,candidate,cards){
 if(candidate.action?.kind!=='play'||!cards?.getCard)return [];
 const out=[],global=_reqGlobalInfoState().select(node),golden=goldenPlaySource(node,candidate,cards);
 if(golden){
  for(const provider of [...node.board,...node.hand])if(provider.id!==golden.id&&active(provider)&&extortionist(provider.cardId)){
   const pair=_reqDataHistorySelfScaling().currentPair(provider,cards);
   if(pair!==null)out.push({family:'golden-play-self-growth',entityId:provider.id,cardId:provider.cardId,zone:provider.tags.ZONE,
    attack:pair[0],health:pair[1]});
  }
  if(Number.isSafeInteger(global?.GoldenMinionsPlayedThisGame)&&global.GoldenMinionsPlayedThisGame>=0)
   out.push({family:'physical-entry-history',entityId:golden.id,cardId:golden.cardId,
    globalKey:'GoldenMinionsPlayedThisGame',before:global.GoldenMinionsPlayedThisGame,after:global.GoldenMinionsPlayedThisGame+1});
 }
 const elemental=elementalPlayBinding(node,candidate,cards);
 if(elemental?.elemental){
  out.push(...elemental.providers.map(e=>({family:'elemental-play-self-growth',...e})));
  if(Number.isSafeInteger(elemental.history)&&elemental.history>=0)
   out.push({family:'physical-entry-history',entityId:elemental.source.id,cardId:elemental.source.cardId,
    globalKey:'FrostlingBonus',before:elemental.history,after:elemental.history+1});
 }
 if(!candidate.addBoard?.cardId)return out;
 const source=node.hand.find(e=>e.id===candidate.action.entityId&&e.id===candidate.addBoard.id&&e.cardId===candidate.addBoard.cardId);
 if(!source)return out;
 out.push(...fullWarbandSources(node,source,id=>cards.getCard(id,false)));
 const survivor=_reqThresholdKeywords().goldenEntry(source,node,cards);
 if(survivor)out.push({family:'board-entry-threshold-shield',entityId:survivor.entityId,cardId:survivor.cardId});
 const retainedLayer=retainedEntryLayer(node,source,cards);
 if(retainedLayer)out.push({family:'board-entry-retained-history-layer',...retainedLayer});
 out.push(...questRewardEntrySources(node,id=>cards.getCard(id,false))
  .map(s=>({...s,family:'board-entry-quest-aura',entryEntityId:source.id})));
 for(const quest of node.questEntities||[])if((quest.CardId??quest.cardId)==='BG27_Quest_801')
  out.push({family:'board-entry-current-total-quest',entityId:source.id,cardId:source.cardId,
   questEntityId:quest.id??quest.entityId,questCardId:'BG27_Quest_801'});
 const types=_reqDataCurrentEffectiveRaces().read(source,node,id=>cards.getCard(id,false)),
  beast=types?.races.some(r=>r==='BEAST'||r==='ALL')===true;
 if(beast){
  out.push(...trinketEntrySources(node,id=>cards.getCard(id,false)).map(s=>({...s,entryEntityId:source.id})));
  const spellTriggers=_reqSpellTriggerSource();
  for(const provider of node.board)if(active(provider)&&spellTriggers.jungleKingIds.has(provider.cardId)){
   const pair=spellTriggers.jungleKingPair(provider,node.playerId,id=>cards.getCard(id,false));
   if(pair)out.push({family:'board-entry-jungle-king-growth',entityId:provider.id,cardId:provider.cardId,
    entryEntityId:source.id,...pair});
  }
  for(const provider of [...node.board,...node.hand])if(provider.id!==source.id&&active(provider)&&tyrant(provider.cardId))
   out.push({family:'board-entry-tyrant-growth',entityId:provider.id,cardId:provider.cardId,zone:provider.tags.ZONE,
    attack:provider.cardId.endsWith('_G')?8:4,health:provider.cardId.endsWith('_G')?6:3});
  if(Number.isSafeInteger(global?.BeastsSummonedThisGame)&&global.BeastsSummonedThisGame>=0)
   out.push({family:'physical-entry-history',entityId:source.id,cardId:source.cardId,
    globalKey:'BeastsSummonedThisGame',before:global.BeastsSummonedThisGame,after:global.BeastsSummonedThisGame+1});
 }
 if(active(source)){
  if(tyrant(source.cardId)&&beast&&global?.BeastsSummonedThisGame===0)
   out.push({family:'board-entry-tyrant-growth',entityId:source.id,cardId:source.cardId,zone:'HAND',
    attack:source.cardId.endsWith('_G')?8:4,health:source.cardId.endsWith('_G')?6:3});
  if(fallingGolem(source.cardId)&&global?.DeathrattlesTriggeredThisGame===0
   &&_reqDataHistorySelfScaling().currentPair(source,cards)!==null)
   out.push({family:'board-entry-self-aura',entityId:source.id,cardId:source.cardId,
    globalKey:'DeathrattlesTriggeredThisGame',historyBefore:0});
  if(extortionist(source.cardId)&&global?.GoldenMinionsPlayedThisGame===0
   &&_reqDataHistorySelfScaling().currentPair(source,cards)!==null)
   out.push({family:'board-entry-self-aura',entityId:source.id,cardId:source.cardId,
    globalKey:'GoldenMinionsPlayedThisGame',historyBefore:0});
  const self=_reqSpellTriggerSource();
  if(self.tavernSelfIds.has(source.cardId)&&global?.TavernSpellsCastThisGame===0&&self.tavernSelfCurrentPair(source,cards)!==null)
   out.push({family:'board-entry-self-aura',entityId:source.id,cardId:source.cardId,
    globalKey:'TavernSpellsCastThisGame',historyBefore:0});
 }
 return out;
}
function entrySpellQuality(entity,cardFor) {
 const amount=entity?.cardId==='BG32_341'?1:entity?.cardId==='BG32_341_G'?2:0;
 if(!amount||!cardFor)return 0;
 const card=cardFor(entity.cardId),fixed=_modDataCardCatalog.records[entity.cardId];
 if(card?.id!==entity.cardId||card.dbfId!==fixed.identity.dbfId||card.type!=='Minion'||card.set!=='Battlegrounds'
  ||card.text!==fixed.printed.templateText||[entity.tags?.CARDTEXT,entity.cardText].some(t=>t!=null&&t!==card.text))return 0;
 const active=require('../data/current-activity').read,native=_reqSdkEndTurn().sdk().mappings[entity.cardId];
 return active(entity,'SILENCED').value===false&&active(entity,'DORMANT').value===false
  &&typeof native?.onSpawned==='function'&&typeof native.onDespawned==='function'?amount:0;
}

function qualityAuraEntryExpected(node,action,cardFor){
 if(action?.kind!=='play'||!['BG32_341','BG32_341_G','BG34_Giant_066','BG34_Giant_066_G','BG35_341','BG35_341_G'].includes(action.cardId))return null;
 const source=node.hand?.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
 if(!source||source.tags?.ZONE!=='HAND'||source.tags.CONTROLLER!==node.playerId||source.tags.CARDTYPE!=='MINION')return null;
 const stock=require('./season15/lubber-shop').inspect(node,source,cardFor);
 const aura=require('./season15/sentinel-quality');
 const sentinel=action.magneticExpected?action.magneticExpected.sentinelQuality:aura.inspect(node,source,cardFor);
 const attack=sentinel?.attack??stock?.quality??entrySpellQuality(source,cardFor),health=sentinel?.health??stock?.quality??2*attack;
 const context=_reqSpellRuntimeContext().stamp(node);
 if((!attack&&!health)||!context)return null;
 const draft={...node,hand:node.hand||[],shop:node.shop||[]};
 _reqTavernSpellPrimary().projectQualityChange(draft,{TavernSpellAttackBuff:attack,TavernSpellHealthBuff:health},cardFor);
 const global=_reqGlobalInfoState().select(node),globalBefore=[global?.TavernSpellAttackBuff??null,global?.TavernSpellHealthBuff??null];
 const spells=[];
 for(const spell of [...node.hand||[],...node.shop||[]]){
  const id=spell.id??spell.entityId,r=draft.flags?.tavernSpellQualityProjections?.[id];
  if(!r||r===node.flags?.tavernSpellQualityProjections?.[id]||r.branchRequiresObservation)continue;
  if(!r.before&&!globalBefore.every(Number.isSafeInteger))continue;
  spells.push({entityId:id,cardId:spell.cardId,owner:spell.tags.CONTROLLER,zone:spell.tags.ZONE,before:r.before??null,after:r.after??null});
 }
 return spells.length||globalBefore.every(Number.isSafeInteger)?{schema:'tavern-quality-aura-entry/v1',context,sourceEntityId:source.id,sourceCardId:source.cardId,
  attack,health,globalBefore,spells,...(stock?{shopSupply:stock}: {}),...(sentinel?{sentinel}: {})}:null;
}
const SUMMON_REPLACEMENT='BG36_MagicItem_410',entryId=e=>e?.id??e?.entityId,
 summonInteger=n=>Number.isSafeInteger(n)&&n>=0;
function summonReplacementSource(e,owner,cards){
 const facts=_modDataCardCatalog.records[SUMMON_REPLACEMENT],c=cards?.getCard?.(e?.cardId,false),
  slots=_reqDataCurrentScriptSlots(),remaining=slots.read(e,1).value,threshold=slots.read(e,2).value,
  text=facts.printed.templateText,rendered=text.replaceAll('{0}',String(remaining)).replaceAll('{1}',String(threshold));
 return e?.cardId===SUMMON_REPLACEMENT&&c?.id===e.cardId&&c.dbfId===facts.identity.dbfId&&c.type==='Battleground_trinket'
  &&c.set==='Battlegrounds'&&c.text===text&&facts.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n)
  &&_reqDataCurrentVisibleState().visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  &&e.tags.CONTROLLER===owner&&!e.tags.SILENCED&&!e.tags.DORMANT&&summonInteger(remaining)&&remaining>=1
  &&threshold===25&&remaining<=threshold&&require('../data/current-trinket-script-metadata').inspect(e)
  &&[e.tags.CARDTEXT,e.cardText].every(t=>t==null||t===text||t===rendered)
  ?{entityId:entryId(e),cardId:e.cardId,owner,remainingBefore:remaining,threshold,text}:null;
}
function projectSummonReplacement(draft,trace,cards,{complete=true}={}){
 const count=trace.filter(e=>e.kind==='recruit-minion-summoned'&&e.owner===draft.playerId).reduce((n,e)=>n+e.summonCount,0);
 if(!count&&complete)return;
 const pending=draft.flags?.summonTrinketObservationRequired,
  unknown=[...(pending?.sources||[])];
 draft.trinkets=(draft.trinkets||[]).map(e=>{
  if(e.cardId!==SUMMON_REPLACEMENT||e.tags?.SILENCED||e.tags?.DORMANT)return e;
  if(unknown.some(s=>s.entityId===entryId(e)))return e;
  const source=summonReplacementSource(e,draft.playerId,cards);
  if(!source){unknown.push({entityId:entryId(e),cardId:e.cardId,reason:'summon-trinket-current-counter-unobserved'});return e;}
  const triggered=count>=source.remainingBefore,remainingAfter=triggered||!complete?null:source.remainingBefore-count,
   text=remainingAfter==null?source.text:source.text.replaceAll('{0}',String(remainingAfter)).replaceAll('{1}',String(source.threshold));
  if(triggered||!complete)unknown.push({...source,triggered,reason:triggered?'summon-trinket-random-replacement-requires-observation'
   :'summon-trinket-native-suffix-unobserved'});
  return {...e,scriptDataNum1:remainingAfter,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:remainingAfter,
   ...(e.tags.CARDTEXT!=null?{CARDTEXT:text}:{})},...(e.cardText!=null?{cardText:text}:{})};
 });
 if(unknown.length)draft.flags={...draft.flags,summonTrinketObservationRequired:{sources:unknown}};
}
function summonReplacementExpected(before,draft,candidate,cards){
 const slots=_reqDataCurrentScriptSlots(),sources=[];
 for(const e of before.trinkets||[]){
  if(e.cardId!==SUMMON_REPLACEMENT)continue;
  const source=summonReplacementSource(e,before.playerId,cards);if(!source)continue;
  const after=draft.trinkets.find(e=>entryId(e)===source.entityId),remainingAfter=after&&slots.read(after,1).value,
   triggered=draft.flags?.summonTrinketObservationRequired?.sources.some(s=>s.entityId===source.entityId&&s.triggered===true)===true;
  if(!triggered&&(!summonInteger(remainingAfter)||remainingAfter>=source.remainingBefore))continue;
  sources.push({...source,remainingAfter:triggered?null:remainingAfter,triggered,
   count:triggered?null:source.remainingBefore-remainingAfter,minimumSummons:triggered?source.remainingBefore:source.remainingBefore-remainingAfter});
 }
 return sources.length?{schema:'recruit-summon-trinket/v1',context:_reqSpellRuntimeContext().stamp(before),
  action:require('./spend-bounty').actionIdentity(candidate.action),sources}:null;
}
function validateSummonReplacement(state,action,cardFor){
 const expected=action.summonTrinketExpected,ctx=_reqSpellRuntimeContext().fromState(state,cardFor),
  equal=require('node:util').isDeepStrictEqual;
 return !!ctx&&expected?.schema==='recruit-summon-trinket/v1'&&equal(expected.context,_reqSpellRuntimeContext().stamp(ctx))
  &&equal(expected.action,require('./spend-bounty').actionIdentity(action))&&expected.sources.every(source=>{
   const actual=summonReplacementSource(ctx.trinkets.find(e=>entryId(e)===source.entityId),ctx.playerId,{getCard:cardFor});
   return actual&&['cardId','owner','remainingBefore','threshold'].every(k=>actual[k]===source[k]);
  });
}
function verifySummonReplacement(action,before,after){
 const expected=action.summonTrinketExpected,p=before.summonTrinketProof,q=after.summonTrinketProof,
  runtime=_reqSpellRuntimeContext(),slots=_reqDataCurrentScriptSlots(),current=_reqDataCurrentVisibleState();
 if(!p||!q||!runtime.receiptMatches(expected.context,{castContext:p.context},{castContext:q.context},{required:true}))return false;
 const records=[];
 for(const source of expected.sources){
  const a=p.trinkets.find(e=>entryId(e)===source.entityId),b=q.trinkets.find(e=>entryId(e)===source.entityId);
  if(!a||a.cardId!==SUMMON_REPLACEMENT||source.cardId!==a.cardId||source.owner!==expected.context.playerId
   ||a.tags.CONTROLLER!==source.owner||!current.visible(a,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
   ||slots.read(a,1).value!==source.remainingBefore||slots.read(a,2).value!==source.threshold||source.threshold!==25)return false;
  if(source.triggered){
   const replacement=current.observedTrinketReplacement(source,p,q);
   records.push({sourceEntityId:source.entityId,replacementObserved:!!replacement,
    ...(replacement?{entityId:entryId(replacement),cardId:replacement.cardId}:{}),actualGainConfirmed:false});
   if(!replacement){action.summonTrinketReceipt={status:'confirmed-primary-prefix',records};return false;}
  }else{
   if(!b||b.cardId!==source.cardId||b.tags.CONTROLLER!==source.owner||!current.visible(b,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
    ||slots.read(b,1).value!==source.remainingAfter||slots.read(b,2).value!==source.threshold
    ||!summonInteger(source.count)||source.count<=0||source.count>=source.remainingBefore
    ||source.remainingAfter!==source.remainingBefore-source.count)return false;
   records.push({sourceEntityId:source.entityId,counterObserved:true});
  }
 }
 action.summonTrinketReceipt={status:'confirmed',records};return true;
}
const boardDeparture = (() => {
// One primary departure for ordinary sales and explicit remove-for-choice
// actions. Sale rewards and destructive/death effects retain their own owners.
function prepare(node,draft,candidate){
 const entityId=candidate.removeBoard,source=node.board.find(e=>e.id===entityId);
 if(!source?.cardId)return null;
 const sourceActive=require('../data/observed-values').active(source),
  currentAttackQuest=(draft.questEntities||[]).some(q=>(q.CardId??q.cardId)==='BG27_Quest_801');
 const api=require('./sdk-end-turn').sdk(draft),ids=[source.cardId,...source.additionalCards||[],
  ...(source.magneticAttachments||[]).map(e=>typeof e==='string'?e:e.cardId)],
  natural=sourceActive&&ids.some(id=>typeof api.mappings[id]?.onDespawned==='function');
 // The pinned enchantment despawn hooks only strip their departing host.
 // That body is not retained, so those histories must not gate its sale.
 if(!natural&&!currentAttackQuest)return null;
 // The common capacity prefix has already removed this body. Keep it on
 // the detached native board until the primary, so pre-primary spend hooks
 // see the departing provider and all of its original recipients.
 draft.board.splice(node.board.findIndex(e=>e.id===entityId),0,structuredClone(source));
 draft.board=draft.board.map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
 return {entityId};
}
function apply(draft,candidate,binding,cards){
 if(!binding)return true;
 const source=draft.board.find(e=>e.id===binding.entityId),result=require('./sdk-end-turn').project(draft,source,{
  cards,projectedOrder:true,random:candidate.removalRandom??null,primaryRemoval:{targetId:binding.entityId}});
 if(result.status!=='modeled')return result;
 _reqTavernSpellPrimary().projectQualityChange(draft,result.nativeGlobalGrowth?.delta??{},id=>cards.getCard(id,false));
 draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.map(row=>({...row,
  sourceId:String(candidate.action.entityId),targetId:String(row.targetId),effectId:'board-departure',
  departureEntityId:binding.entityId,phase:'recruit',lifetime:row.lifetime??'while-source-active',uncertainty:'deterministic'}))];
 return true;
}
return { prepare, apply };
})();
module.exports={apply,nativeSources,trinketEntrySources,questRewardEntrySources,entrySpellQuality,qualityAuraEntryExpected,elementalPlayBinding,projectSummonReplacement,
 summonReplacementExpected,validateSummonReplacement,verifySummonReplacement,boardDeparture};
