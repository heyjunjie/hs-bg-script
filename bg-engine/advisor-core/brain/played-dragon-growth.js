'use strict';
const _modUtil = require('node:util');
const _reqHeroDamageDiscount = () => require('./hero-damage-discount');
const deityExpectation = (...args) => require('./guide-spell-growth').deityExpectation(...args);
// A physical card play uses the current source pair and the native stat
// operation. The existing SDK enumerator covers recipients without assigning
// a probability or treating any selected world as the real result.
const IDS=new Set(['BG30_MagicItem_900','BG30_MagicItem_900t']),catalog=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),runtime=require('./spell-runtime-context'),
 id=e=>e.id??e.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
 fields=require('../data/current-bonus-keywords').fields;
function hasSource(ctx,action){
 const expected=action?.guideSpellExpected,source=action?.kind==='play'&&(ctx.hand||[]).find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  knownUntargeted=source?.tags?.ZONE==='HAND'&&source.tags.CONTROLLER===ctx.playerId
   &&['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)
   &&expected?.scope==='known-cast-chain'&&expected.sourceEntityId===action.entityId&&expected.sourceCardId===action.cardId
   &&action.target==null&&expected.targetId==null&&!expected.generatedCasts?.length;
 // Glambot requires a spell target. A completed targetless cast with no
 // generated casts cannot invoke it; other native sources remain unchanged.
 return (ctx.trinkets||[]).some(e=>IDS.has(e.cardId))
  ||require('./magnetic-effects').generatedSources(ctx).some(s=>!knownUntargeted||!['BG36_853','BG36_853_G'].includes(s.cardId))
  ||require('./generated-tavern-cast').reflected.hasSource(ctx,action);
}
function inspect(ctx,played,cards){
 const none={status:'not-applicable',sources:[]};if(!played||!['MINION','SPELL','BATTLEGROUND_SPELL'].includes(played.tags?.CARDTYPE))return none;
 const out=[];for(const e of (ctx.trinkets||[]).filter(e=>IDS.has(e.cardId))){
  const f=catalog[e.cardId],c=cards?.getCard?.(e.cardId,false),pair=[slots.read(e,1).value,slots.read(e,2).value],
   text=f.printed.templateText,rendered=text.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
  if(c?.dbfId!==f.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'||plain(c.text)!==plain(text)
   ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId||!pair.every(integer)
   ||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&![plain(text),plain(rendered)].includes(plain(t))))
   return {status:'observation_boundary',sources:[],reason:'played-dragon-current-source-unobserved'};
  out.push({family:'played-dragon-growth',entityId:id(e),cardId:e.cardId,controller:ctx.playerId,attack:pair[0],health:pair[1]});
 }return out.length?{status:'known',sources:out}:none;
}
function apply(ctx,sources,{cards,random,skip=false,selfSources=[],triggerEntityId=null}={}){
 if(!sources.length&&!selfSources.length)return {status:'modeled'};
 if(skip)return {status:'observation-boundary',reason:'played-dragon-complete-outcomes-unavailable'};
 const sdk=require('./sdk-end-turn'),remaining=[...sources,...selfSources];
 try{while(remaining.length){
  const source=sdk.pickProjected(remaining,random,{probabilityKnown:false});remaining.splice(remaining.indexOf(source),1);
  const self=source.family!=='played-dragon-growth',eligible=[];
  for(const e of ctx.board){
   if(self){if(id(e)===source.entityId)eligible.push(e);continue;}
   if(e.tags.DORMANT===1)continue;
   const types=require('../data/current-effective-races').read(e,ctx,cid=>cards.getCard(cid,false));
   if(!types)return {status:'observation-boundary',reason:'played-dragon-current-types-unobserved'};
   if(types.races.some(r=>r==='DRAGON'||r==='ALL'))eligible.push(e);
  }
  if(!eligible.length)continue;
  const target=sdk.pickProjected(eligible,random,{probabilityKnown:false}),actor=self?(source.family==='deryl-entry'?ctx.heroPowers.find(e=>id(e)===source.power.entityId):target):ctx.trinkets.find(e=>id(e)===source.entityId),
   result=sdk.project(ctx,actor,{cards,projectedOrder:true,random,primaryStats:{targetId:id(target),targetZone:'BOARD',
    attack:self?source.amount:source.attack,health:self?source.healthAmount??0:source.health}});
  if(result.status!=='modeled')return result;
  if(source.family==='deryl-entry')require('./deryl-hat-sale').addProjected(ctx,ctx.board.find(e=>id(e)===source.entityId),source.amount,source.power,source.sourceSha256);
  ctx.transitionEvents=[...ctx.transitionEvents||[],...result.events.map(e=>({sourceId:String(source.entityId),targetId:String(e.targetId),
   effectId:(self?source.family==='deryl-entry'?'deryl-entry-play:':'physical-card-play-native-growth:':'physical-card-play-dragon-growth:')+triggerEntityId,phase:'recruit',lifetime:e.lifetime??'permanent',attack:e.attack,health:e.health,
   ...(e.temporaryStatKey?{temporaryStatKey:e.temporaryStatKey}:{}),uncertainty:'deterministic'}))];
 }return {status:'modeled'};}catch(error){if(!error.sdkBoundary)throw error;
  return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}:{status:'observation-boundary',reason:error.message};}
}
function frame(ctx,knownIds,read=null,{includeShop=false,includeGems=false,gemLedgerIds=null,currentDamage=false,resilientEntityId=null}={}){
 return ['board','hand',...(includeShop?['shop']:[])].flatMap(zone=>(ctx[zone]||[]).filter(e=>knownIds.includes(id(e))).map(e=>{
  const r=read?.(id(e)),t=e.tags,threshold=require('./threshold-keywords').IDS.has(e.cardId)?r?.thresholdShield??require('./threshold-keywords').inspect(e,ctx):null;
  // A held-Gem ledger is only promised for entities that already had a known
  // Gem ledger in the BEFORE state (gemLedgerIds). An entity whose before
  // gemTotals is null stays unknown even if the SDK projects a fresh
  // enchantment in after; it is never treated as a complete total or as zero.
  // With no held-Gem ledger set the old gemTransfer/quilboar behaviour is
  // unchanged (emit gems, null included).
  const gems=includeGems?require('./gem-transfer-model').gemTotals(r??e):undefined,
   gemKnown=gemLedgerIds?gemLedgerIds.has(id(e))&&gems!=null:true;
  return {id:id(e),cardId:e.cardId,owner:t.CONTROLLER,zone:t.ZONE,type:t.CARDTYPE,
   ...(threshold?{threshold:{threshold:threshold.threshold,remaining:threshold.remaining}}:{}),
   ...(t.CARDTYPE==='MINION'?{attack:r?r.attack:t.ATK??null,health:r?r.health:t.HEALTH??null,
    damage:currentDamage?r?.damage??require('./minion-copy').currentDamage(e):r?r.damage??null:t.DAMAGE??null,
    ...(includeGems&&gemKnown?{gems}:{}),
    keywords:{...Object.fromEntries(Object.entries(fields).map(([field,tag])=>[field,r?r[field]:!!t[tag]])),
     ...(id(e)===resilientEntityId?{resilient:r?r.resilient:!!t.KEYWORD_RESILIENT}:{})}}:{})};
 })).sort((a,b)=>a.id-b.id);
}
function entryGlobals(ctx,keys){const global=require('./global-info-state').select(ctx);
 return Object.fromEntries(keys.map(key=>[key,integer(global?.[key])?global[key]:null]));}
function complete(node,candidate,{cards,forecastBudget,sharedLiveCache=null,preEnumerated=null},transition,knownPlayGrowth=null,extraNativeSources=[],prefixResult=null){
 const model=require('./played-card-growth-model'),projection=knownPlayGrowth??model.inspectPlayedCardGrowth(node,candidate,{cards}),
  generated=require('./magnetic-effects').generatedSources(node),reflected=require('./generated-tavern-cast').reflected,
  castSources=reflected.hasSource(node,candidate.action)?(node.trinkets||[]).filter(e=>e.cardId===reflected.ID)
   .map(e=>reflected.inspect(e,node.playerId,cid=>cards?.getCard?.(cid,false))).filter(Boolean):[],
  gemTransfer=extraNativeSources.some(s=>s.family==='gem-transfer-native-stats'),
  magnetic=!!candidate.action.magneticExpected||!!candidate.action.beastChoiceExpected||generated.length>0||castSources.length>0||gemTransfer,
  nativeSources=[...model.nativeStatSources(projection),...generated,...castSources,...extraNativeSources,
   ...(candidate.action.magneticExpected?[{family:'magnetic-native-stats',entityId:candidate.action.entityId,cardId:candidate.action.cardId}]:[]),
   ...(candidate.action.beastChoiceExpected?[{family:'beast-choice-native-stats',entityId:candidate.action.entityId,cardId:candidate.action.cardId}]:[])],
  source=(node.trinkets||[]).find(e=>IDS.has(e.cardId)),sourceId=source?id(source):nativeSources[0]?.entryEntityId??nativeSources[0]?.entityId,
  r=preEnumerated??require('./sdk-end-turn').enumerate(node,sourceId,{forecastBudget,sharedLiveCache,completeTransitionOwnsState:true,
  completeTransition:(ctx,random)=>transition({...ctx,...(magnetic?{magneticNativeRandom:random}:{})},
   {...candidate,playedDragonBound:true,playedDragonRandom:random})});
 if(r.status!=='enumerated'){
  const result=prefixResult?.nextState?{...prefixResult,reasons:[...new Set([r.reason,...(r.reasons||[]),...(prefixResult.reasons||[])].filter(Boolean))]}
   :transition({...node,...(magnetic?{magneticNativeSkip:true}:{})},{...candidate,playedDragonBound:true,playedDragonSkip:true});
  if(extraNativeSources.some(source=>source.family==='resource-battlecry-native-arrival'))
   return {...result,reasons:[...new Set([r.reason,...(r.reasons||[]),...(result.reasons||[])].filter(Boolean))]};
  return magnetic&&result.nextState?{...result,status:'observation_boundary',reasons:[r.reason??r.reasons?.[0]??'magnetic-native-outcomes-unobserved',...(result.reasons||[])]}:result;
 }
 const results=r.worlds.map(w=>w.result),outcomes=results.flatMap(r=>r.admissibleOutcomes?.outcomes??[r.nextState]),
  outcomeHashes=r.worlds.length===outcomes.length&&r.worlds.every(w=>!w.result.admissibleOutcomes&&typeof w.hash==='string')?r.worlds.map(w=>w.hash):null,
  played=node.hand.find(e=>id(e)===candidate.action.entityId),bound=inspect(node,played,cards),
  storm=extraNativeSources.some(s=>s.family==='played-storm-native-stats'),
  includeFullShop=candidate.action.beastChoiceExpected?.targetZone==='SHOP'||extraNativeSources.some(s=>s.family==='played-demon-consume')||storm||gemTransfer,
  shopRecipientIds=new Set(extraNativeSources.flatMap(s=>s.shopRecipients??[])),
  includeShop=includeFullShop||shopRecipientIds.size>0,
  shop=includeFullShop?node.shop:(node.shop||[]).filter(e=>shopRecipientIds.has(id(e))),
  heldGemNative=extraNativeSources.some(s=>s.family==='held-blood-gem-native'),
  includeGems=gemTransfer||heldGemNative||extraNativeSources.some(s=>s.family==='quilboar-generated-gems-native'),heroResources=extraNativeSources.some(s=>s.family==='played-weaver-native'),
  entryGlobalKeys=extraNativeSources.filter(s=>s.family==='physical-entry-history').map(s=>s.globalKey),
  // A history-only projection has no entity stat payout to verify. The
  // primary action still has its own receipt and the observed counter below.
  historyOnly=!bound.sources.length&&entryGlobalKeys.length>0&&entryGlobalKeys.length===nativeSources.length,
  knownIds=historyOnly?[]:[...node.board,...node.hand,...shop].map(id).filter(n=>Number.isSafeInteger(n)&&n>0),
  // Held-Gem ledger membership is fixed by the BEFORE state: only an entity
  // whose before gemTotals is expressible may carry a gem total through this
  // action. Derived before the SDK worlds, it is shared by before/outcomes and
  // stored on expected so capture uses the same set.
  heldGemLedgerIds=heldGemNative?new Set(knownIds.filter(eid=>{
   const e=[...node.board,...node.hand,...(includeShop?node.shop:[])].find(x=>id(x)===eid);
   return e&&require('./gem-transfer-model').gemTotals(e)!=null;
  })):null,
  full=results.every(r=>r.status==='known'),expected=bound.status==='known'||nativeSources.length?{schema:'physical-card-play-native-stats/v1',context:runtime.stamp(node),
   sourceEntityId:candidate.action.entityId,sourceCardId:candidate.action.cardId,sources:bound.sources,knownIds,
   nativeSources,includeShop,...(includeGems?{includeGems:true}:{}),...(heldGemLedgerIds?{gemLedgerIds:[...heldGemLedgerIds]}:{}),
   before:frame(node,knownIds,null,{includeShop,includeGems,gemLedgerIds:heldGemLedgerIds}),
   outcomes:outcomes.map(s=>frame(s,knownIds,null,{includeShop,includeGems,gemLedgerIds:heldGemLedgerIds})),
   ...(entryGlobalKeys.length?{nativeEntryGlobalsBefore:entryGlobals(node,entryGlobalKeys),
    nativeEntryGlobalsOutcomes:outcomes.map(s=>entryGlobals(s,entryGlobalKeys))}:{}),
   ...(storm?{stormSourcesBefore:currentStormSources(node,{nativeSources},cid=>cards?.getCard?.(cid,false)),
    stormSourceOutcomes:outcomes.map(s=>currentStormSources(s,{nativeSources},cid=>cards?.getCard?.(cid,false))),
    stormShopBefore:highestHealthShop(node),stormShopOutcomes:outcomes.map(highestHealthShop)}:{}),
   ...(heroResources?{heroResourcesBefore:{rawHealth:node.rawHealth,armor:node.armor},
    heroResourceOutcomes:outcomes.map(s=>({rawHealth:s.rawHealth,armor:s.armor}))}:{}),scope:full?'represented-full-transition':'known-prefix-only',
   ...(outcomes.some(s=>s.flags?.nativeNextSpellDiscount?.amount>0)?{nativeNextSpellDiscount:{
    amounts:[...new Set(outcomes.map(s=>s.flags?.nativeNextSpellDiscount?.amount||0))],
    offersBefore:_reqHeroDamageDiscount().prices(node)}}:{}),
   generatedTargetsAttributed:false,probabilityKnown:false}:null;
 if(expected){
  if(node.deity?.statsKnown){
   const deityOutcomes=outcomes.map(state=>deityExpectation(node.deity,state.deity));
   if(deityOutcomes.some(Boolean))expected.deityOutcomes=deityOutcomes;
  }
  const questChanges=outcomes.map(state=>require('./quest-growth-models').statQuestReceipt.describe(node,state,cid=>cards?.getCard?.(cid,false))),
   shared=questChanges[0];
  if(shared?.changes?.length&&questChanges.every(change=>_modUtil.isDeepStrictEqual(change,shared)))
   expected.questChanges=shared;
 }
 const growthReceipts=results.length>1?results.flatMap(result=>require('./resource-growth').growthLeaves(result.resourceGrowthExpected)):[];
 return {...results[0],...(growthReceipts.length>1?{resourceGrowthExpected:{...growthReceipts[0],outcomeReceipts:growthReceipts}}:{}),
  ...(expected?{playedCardStatsExpected:expected,...(bound.sources.length?{playedDragonGrowthExpected:expected}:{})}:{}),admissibleOutcomes:{scope:'admissible-not-probabilistic',
  // A held blood Gem with multiple unknown callback worlds ends this cast at
  // the original input-executable / result-pending-observation boundary. The
  // complete native projection is still represented in outcomes and in
  // playedCardStatsExpected; no first world is selected and no later action
  // may invest behind the unknown recipient. A deterministic single world
  // keeps the existing continue-along-chain behaviour.
  completeTransitions:true,terminalObservation:results.some(r=>r.status==='observation_boundary')||(heldGemNative&&outcomes.length>1),expectedCount:outcomes.length,outcomes,...(outcomeHashes?{outcomeHashes}:{}),
  source:{scope:'physical-card-play-native-stats',actionKind:candidate.action.kind,sourceEntityId:candidate.action.entityId,sourceCardId:candidate.action.cardId,
   expected,sources:[...bound.sources,...nativeSources],probabilityKnown:false,actualGainConfirmed:false}}};
}
function entryTrinketBindings(expected){return (expected.nativeSources||[]).filter(s=>s.family==='board-entry-trinket-growth')
 .map(({entryEntityId,...source})=>source);}
function currentEntryTrinkets(ctx,expected,cardFor){
 const sources=entryTrinketBindings(expected),ids=new Set(sources.map(s=>s.entityId));
 return (require('./board-entry').trinketEntrySources(ctx,cardFor)||[]).filter(s=>ids.has(s.entityId));
}
function entryQuestRewardBindings(expected){return (expected.nativeSources||[]).filter(s=>s.family==='board-entry-quest-aura')
 .map(({family,entryEntityId,...source})=>source);}
function currentEntryQuestRewards(state,ctx,expected,cardFor){
 const ids=new Set(entryQuestRewardBindings(expected).map(s=>s.entityId)),activity=require('../data/current-activity'),
  rewards=(ctx.questRewardEntities||[]).filter(row=>{
   const entityId=row.entityId??row.id,raw=ids.has(entityId)&&state.entities.get(entityId),e=raw&&(state.currentEntity?.(raw)??raw);
   return e?.cardId===(row.cardId??row.CardId)&&e.tags.CONTROLLER===ctx.playerId
    &&['BATTLEGROUND_QUEST_REWARD',40].includes(e.tags.CARDTYPE)
    &&current.visible(e,{types:[e.tags.CARDTYPE],zones:['PLAY']})
    &&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false
    &&[e.tags.CARDTEXT,e.cardText].every(text=>text==null||text===cardFor(e.cardId)?.text);
  });
 return require('./board-entry').questRewardEntrySources({...ctx,questRewardEntities:rewards},cardFor);
}
function currentStormSources(ctx,expected,cardFor){
 const sources=[];
 for(const source of (expected.nativeSources||[]).filter(s=>s.family==='played-storm-native-stats')){
  const entity=(ctx.board||[]).find(e=>id(e)===source.entityId&&e.cardId===source.cardId),
   binding=require('./played-resource-growth').stormSource(ctx,entity,cardFor);
  if(!binding)return null;
  sources.push({family:source.family,entityId:id(entity),cardId:entity.cardId,owner:ctx.playerId,...binding});
 }
 return sources;
}
function highestHealthShop(ctx){
 const minions=(ctx.shop||[]).filter(e=>e.tags.CARDTYPE==='MINION');
 if(minions.some(e=>!integer(e.tags.ATK)||!integer(e.tags.HEALTH)))return null;
 const health=Math.max(...minions.map(e=>e.tags.HEALTH));
 return minions.filter(e=>e.tags.HEALTH===health).map(e=>({entityId:id(e),cardId:e.cardId,owner:e.tags.CONTROLLER,
  attack:e.tags.ATK,health:e.tags.HEALTH})).sort((a,b)=>a.entityId-b.entityId);
}
const fullWarbandMissions=expected=>expected.nativeSources?.filter(s=>s.family==='board-entry-full-warband-mission')??[];
function captureFullWarband(state,sources){
 const progress=sources.map(({entityId})=>{
  const row=state.entities.get(entityId);
  return {entityId,cardId:row?.cardId,remaining:slots.read(row,1).value,
   completed:row?.tags.USE_ALTERNATE_CARD_TEXT===1&&current.currentTag(row,'USE_ALTERNATE_CARD_TEXT')};
 });
 return {progress,marks:require('./season15/attributed-stat-marks').capture(state,['BG37_400e'],current)};
}
function capture(state,expected,cardFor,read){const ctx=runtime.fromState(state,cardFor),missions=fullWarbandMissions(expected);return ctx?{context:runtime.stamp(ctx),frame:frame(ctx,expected.knownIds,read,{includeShop:expected.includeShop,includeGems:expected.includeGems,gemLedgerIds:expected.gemLedgerIds?new Set(expected.gemLedgerIds):null,currentDamage:true,resilientEntityId:expected.resilientEntityId}),
 ...(missions.length?{fullWarband:captureFullWarband(state,missions)}:{}),
 ...(entryTrinketBindings(expected).length?{entryTrinkets:currentEntryTrinkets(ctx,expected,cardFor)}:{}),
 ...(entryQuestRewardBindings(expected).length?{entryQuestRewards:currentEntryQuestRewards(state,ctx,expected,cardFor)}:{}),
 ...(expected.stormSourcesBefore?{stormSources:currentStormSources(ctx,expected,cardFor),stormShop:highestHealthShop(ctx)}:{}),
 ...(expected.nativeEntryGlobalsBefore?{nativeEntryGlobals:entryGlobals(ctx,Object.keys(expected.nativeEntryGlobalsBefore))}:{}),
 ...(expected.heroResourcesBefore?{heroResources:{rawHealth:ctx.rawHealth,armor:ctx.armor}}:{}),
 ...(expected.deityOutcomes?{deity:ctx.deity}:{}),
 ...(expected.nativeNextSpellDiscount?{tavernSpellPrices:_reqHeroDamageDiscount().prices(ctx)}:{}),
 ...(expected.boardSizes?{boardSize:ctx.board.length}:{})}:null;}
function validate(state,action,cardFor){
 const e=action.playedCardStatsExpected??action.playedDragonGrowthExpected;if(!e)return true;
 const ctx=runtime.fromState(state,cardFor),played=ctx?.hand.find(p=>id(p)===action.entityId&&p.cardId===action.cardId),
  actual=ctx&&inspect(ctx,played,{getCard:cardFor});
 return _modUtil.isDeepStrictEqual(e.context,ctx&&runtime.stamp(ctx))
  &&(!e.heroResourcesBefore||_modUtil.isDeepStrictEqual(e.heroResourcesBefore,{rawHealth:ctx?.rawHealth,armor:ctx?.armor}))
  &&(!e.sources.length||actual?.status==='known'&&_modUtil.isDeepStrictEqual(actual.sources,e.sources))
  &&(!entryTrinketBindings(e).length||_modUtil.isDeepStrictEqual(entryTrinketBindings(e),currentEntryTrinkets(ctx,e,cardFor)))
  &&(!entryQuestRewardBindings(e).length||_modUtil.isDeepStrictEqual(entryQuestRewardBindings(e),currentEntryQuestRewards(state,ctx,e,cardFor)))
  &&(!e.stormSourcesBefore||_modUtil.isDeepStrictEqual(e.stormSourcesBefore,currentStormSources(ctx,e,cardFor))
   &&_modUtil.isDeepStrictEqual(e.stormShopBefore,highestHealthShop(ctx)))
  &&require('./demon-play-growth').validateNative(state,action,cardFor);
}
function matches(expected,actual,{minimum=false}={}){return expected.length===actual?.length&&expected.every((e,i)=>{
 const a=actual[i],axis=k=>e[k]===null||(minimum?a[k]>=e[k]:a[k]===e[k]),
  threshold=!e.threshold||(minimum?e.threshold.threshold===a?.threshold?.threshold&&a.threshold.remaining<=e.threshold.remaining
   :_modUtil.isDeepStrictEqual(e.threshold,a?.threshold));
 return ['id','cardId','owner','zone','type'].every(k=>e[k]===a?.[k])&&threshold&&(e.type!=='MINION'||
  axis('attack')&&axis('health')&&(minimum||e.damage==null||a.damage===e.damage)
  &&(!Object.hasOwn(e,'gems')||e.gems!==null&&a.gems!=null&&(minimum
   ?a.gems.attack>=e.gems.attack&&a.gems.health>=e.gems.health:_modUtil.isDeepStrictEqual(e.gems,a.gems)))
  &&Object.entries(e.keywords).every(([k,v])=>minimum?!v||a.keywords[k]===true:a.keywords[k]===v));});}
function verify(action,before,after){
 const e=action.playedCardStatsExpected??action.playedDragonGrowthExpected;if(!e){action.playedDragonGrowthReceipt={status:'primary-input-only; dragon-growth-unattributed',trainingLabel:false};return true;}
 const a=before.playedCardStats??before.playedDragonGrowth,b=after.playedCardStats??after.playedDragonGrowth,equal=_modUtil.isDeepStrictEqual;
 if(!a||!b||!equal(a.context,e.context)||!equal(b.context,e.context)||!matches(e.before,a.frame)
  ||e.heroResourcesBefore&&!equal(e.heroResourcesBefore,a.heroResources))return false;
 const entryTrinkets=entryTrinketBindings(e);
 if(entryTrinkets.length&&(!equal(entryTrinkets,a.entryTrinkets)||!equal(entryTrinkets,b.entryTrinkets)))return false;
 const entryQuestRewards=entryQuestRewardBindings(e);
 if(entryQuestRewards.length&&(!equal(entryQuestRewards,a.entryQuestRewards)||!equal(entryQuestRewards,b.entryQuestRewards)))return false;
 const missions=fullWarbandMissions(e);
 if(missions.length&&(!a.fullWarband||!b.fullWarband||!require('./season15/attributed-stat-marks')
  .verifyFullWarband(missions,action,a.fullWarband,b.fullWarband,e.context.playerId)))return false;
 if(e.stormSourcesBefore&&(!equal(e.stormSourcesBefore,a.stormSources)||!equal(e.stormShopBefore,a.stormShop)))return false;
 // Reconcile only board identities whose departure the current acquisition
 // receipt proved. The remaining bodies still owe their exact stat results.
 const acquisition=action.generatedAcquisitionReceipt,
  consumed=new Set(acquisition?.status==='confirmed'?acquisition.consumedBoardCopies.map(row=>row.id):[]),
  entityMatches=(f,i)=>matches(consumed.size?f.filter(row=>!consumed.has(row.id)):f,b.frame,{minimum:e.scope==='known-prefix-only'})
   &&(!e.heroResourceOutcomes||equal(e.heroResourceOutcomes[i],b.heroResources))
   &&(!e.stormSourceOutcomes||e.stormSourceOutcomes[i]!==null&&e.stormShopOutcomes[i]!==null
    &&equal(e.stormSourceOutcomes[i],b.stormSources)&&equal(e.stormShopOutcomes[i],b.stormShop)),
  globalBeforeConfirmed=!e.nativeEntryGlobalsBefore||equal(e.nativeEntryGlobalsBefore,a.nativeEntryGlobals),
  matchesOutcome=(f,i)=>globalBeforeConfirmed&&entityMatches(f,i)
   &&(!e.nativeEntryGlobalsOutcomes||equal(e.nativeEntryGlobalsOutcomes[i],b.nativeEntryGlobals)),
  outcomeConfirmed=e.outcomes.some(matchesOutcome),
  globalReceipt=e.nativeEntryGlobalsBefore?{status:globalBeforeConfirmed&&e.nativeEntryGlobalsOutcomes.some(row=>equal(row,b.nativeEntryGlobals))?'confirmed':'unobserved',
   before:structuredClone(a.nativeEntryGlobals),after:structuredClone(b.nativeEntryGlobals)}:null;
 if(!outcomeConfirmed){
  if(globalReceipt)action.playedCardStatsReceipt={status:'unobserved',
   knownEntityOutcome:e.outcomes.some(entityMatches)?'confirmed':'unobserved',nativeEntryGlobals:globalReceipt,
   generatedTargetsAttributed:false,probabilityKnown:false,trainingLabel:false};
  return false;
 }
 const receipt={status:globalReceipt&&!e.knownIds.length?'confirmed-entry-history'
   :e.scope==='represented-full-transition'?'confirmed-known-entity-outcome':'confirmed-known-prefix',
  generatedTargetsAttributed:false,probabilityKnown:false,trainingLabel:false,
  ...(globalReceipt?{nativeEntryGlobals:globalReceipt,...(e.knownIds.length?{knownEntityOutcome:'confirmed'}:{})}:{})};
 if(e.deityOutcomes){
  const observed=deityExpectation(a.deity,b.deity),
   supported=observed&&e.deityOutcomes.some((deity,i)=>deity&&matchesOutcome(e.outcomes[i],i)
    &&equal(deity.before,a.deity)&&['attack','health'].every(axis=>deity[axis]===observed[axis]));
  receipt.deityGrowth=supported?{status:'confirmed',...observed}:{status:'unobserved'};
 }
 if(e.nativeNextSpellDiscount)receipt.nextSpellDiscount=_reqHeroDamageDiscount().receipt(
  e.nativeNextSpellDiscount,a.tavernSpellPrices,b.tavernSpellPrices);
 action.playedCardStatsReceipt=receipt;if(e.sources.length)action.playedDragonGrowthReceipt=receipt;return true;
}
module.exports={IDS,hasSource,inspect,apply,complete,capture,validate,verify,frame,matches,entryGlobals};
