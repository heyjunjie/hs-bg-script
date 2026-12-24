'use strict';
const _modUtil = require('node:util');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
const _reqSpellSiphon = () => require('./spell-siphon');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqDataCurrentActivity = () => require('../data/current-activity');
const _reqTribalBattlecry = () => require('./tribal-battlecry');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqGlobalInfoState = () => require('./global-info-state');
const _reqAutomaticGemBattlecry = () => require('./automatic-gem-battlecry');
const _reqSpendChest = () => require('./spend-chest');
const _reqGoldenHammer = () => require('./golden-hammer');
const _reqDeferredGoldPrimary = () => require('./deferred-gold-primary');
const _reqRandomRefreshShop = () => require('./random-refresh-shop');
// Tier-three Warped Monstrosity retains the observed history aura in board
// and hand. One complete untargeted resource Battlecry establishes a minimum
// only; repeats, generated resources and other callbacks require a new state.
const IDS=new Map([['BG36_360t6',134710],['BG36_360_Gt6',134711]]);
const RESOURCE_IDS=new Map([['BG34_683',126669],['BG34_Giant_078',126758],['BG34_682',126667]]);
const BATTLE_SCARS_MARKS=new Set(['BG36_MidGameEffect_000t28te','BG36_MidGameEffect_000t28e']);
const hasBattleScarsMark=board=>Boolean(board?.some(e=>e.enchantments?.some(m=>BATTLE_SCARS_MARKS.has(m.cardId))));
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const idOf=e=>e?.id??e?.entityId;
const plain=t=>typeof t==='string'?t.replace(/<[^>]*>/g,'').replace(/\s/g,''):'';
function inspectBattlecryHistory(node,candidate,{cards,enabled=true}={}){
 const out={status:'not-applicable',sources:[],reasons:[],expected:null};
 if(!enabled||candidate?.action?.kind!=='play')return out;
 const active=e=>IDS.has(e.cardId)&&!e.tags?.SILENCED&&!e.silenced&&!e.tags?.DORMANT&&!e.dormant;
 const sources=[...(node.board||[]),...(node.hand||[])].filter(active);
 if(!sources.length)return out;
 // Current complete bindings use the frozen SDK's shared delta hook for
 // every verified replay. Keep this older minimum-only fallback for legacy
 // or incomplete observations, never stack both on the same source.
 if(require('./sdk-end-turn').ownsBattlecryHistory(node,cards))return out;
 const played=(node.hand||[]).find(e=>idOf(e)===candidate.action.entityId),c=cards?.getCard?.(played?.cardId,false);
 if(!played||['SPELL','BATTLEGROUND_SPELL'].includes(played.tags?.CARDTYPE)||played.tags?.SILENCED||played.silenced
  ||played.tags.DORMANT||played.dormant)return out;
 if(played.tags.BATTLECRY!==1&&!c?.mechanics?.includes('BATTLECRY'))return out;
 const boundary=reason=>{out.status='observation_boundary';out.reasons.push(reason);return out;};
 if(cards?.cardsSource?.immutable!==true||!/^[a-f0-9]{64}$/i.test(cards.cardsSource.sha256||'')
  ||node.cardsHash!=null&&node.cardsHash!==cards.cardsSource.sha256)return boundary('BATTLECRY_HISTORY_CARD_BINDING_UNVERIFIED');
 const owner=node.playerId;
 if(!Number.isSafeInteger(owner)||owner<=0||!Number.isSafeInteger(idOf(played))||idOf(played)<=0
  ||played.tags.CONTROLLER!==owner||played.tags.ZONE!=='HAND'||played.tags.CARDTYPE!=='MINION')return boundary('BATTLECRY_HISTORY_PLAYED_SOURCE_UNVERIFIED');
 if(c?.id!==played.cardId||RESOURCE_IDS.get(c.id)!==c.dbfId||c.set!=='Battlegrounds'||c.type!=='Minion'
  ||!c.mechanics?.includes('BATTLECRY')||!/^战吼(?:，亡语)?：获取一张鲜血宝石弹幕。$/.test(plain(c.text))
  ||played.tags.CARDTEXT!=null&&plain(played.tags.CARDTEXT)!==plain(c.text)
  ||candidate.action.target!=null)return boundary('BATTLECRY_FIRING_OR_TARGET_UNVERIFIED');
 if(new Set(sources.map(idOf)).size!==sources.length)return boundary('BATTLECRY_HISTORY_SOURCE_ID_AMBIGUOUS');
 const expected=[];
 for(const e of sources){
  const t=e.tags||{},card=cards.getCard(e.cardId,false),a=t.TAG_SCRIPT_DATA_NUM_1,h=t.TAG_SCRIPT_DATA_NUM_2;
  if(card?.id!==e.cardId||card.dbfId!==IDS.get(e.cardId)||card.set!=='Battlegrounds'||card.type!=='Minion'
   ||plain(card.text)!=='在本局对战中，你每触发过一次战吼，便拥有+{0}/+{1}（无论本随从在哪）。'
   ||t.CARDTEXT!=null&&plain(t.CARDTEXT)!==plain(card.text))
   return boundary('COMPLETE_BATTLECRY_HISTORY_RULE_UNVERIFIED');
  const zone=(node.board||[]).includes(e)?'PLAY':'HAND';
  if(!Number.isSafeInteger(idOf(e))||idOf(e)<=0||t.CONTROLLER!==owner||t.ZONE!==zone||t.CARDTYPE!=='MINION'
   ||!integer(t.ATK)||!integer(t.HEALTH)||t.HEALTH===0||t.DAMAGE!==0||!integer(a)||a<1||!integer(h)||h<1
   ||Object.prototype.hasOwnProperty.call(e,'scriptDataNum1')&&e.scriptDataNum1!==a
   ||Object.prototype.hasOwnProperty.call(e,'scriptDataNum2')&&e.scriptDataNum2!==h
   ||!integer(t.ATK+a)||!integer(t.HEALTH+h))return boundary('LIVE_BATTLECRY_HISTORY_SOURCE_UNVERIFIED');
  expected.push({entityId:idOf(e),cardId:e.cardId,controller:owner,zone,attack:t.ATK,health:t.HEALTH,
   amountAttack:a,amountHealth:h,sourceSha256:cards.cardsSource.sha256});
 }
 out.status='observation_boundary';out.sources=expected;out.reasons=['BATTLECRY_REPEATS_AND_CALLBACKS_REQUIRE_OBSERVATION'];
 out.expected={scope:'owned-existing-battlecry-history-minimum',playedEntityId:idOf(played),playedCardId:played.cardId,
  sources:structuredClone(expected),unknown:['repeated-battlecries','generated-resources','other-callbacks','future-history']};
 return out;
}
// Read only owned, attached layers. Current ATK/HEALTH already include the
// previous match history. Only a newly fired, bound Battlecry adds a delta.
function currentBattleScarsBinding(node,cardFor){
 const context=_reqSpellRuntimeContext().stamp(node),globalBefore=_reqGlobalInfoState().select(node)?.BattlecriesTriggeredThisGame;
 if(!context||!integer(globalBefore))return null;
 const sources=node.board.map(unit=>_reqSpellSiphon().currentBattleScars(unit,node.playerId,cardFor))
  .filter(s=>s&&s.counterBefore===globalBefore);
 return sources.length?{context,globalBefore,sources}:null;
}
function upgradeDiscountFiring(node,action,source,cardFor,actor=null){
 const expected=action.upgradeDiscountExpected?.primary??action.upgradeDiscountExpected,
  equal=_modUtil.isDeepStrictEqual,t=source?.tags||{},
  firing=expected?.sources?.find(s=>s.kind==='battlecry'&&s.entityId===idOf(source)&&s.cardId===source.cardId);
 if(expected?.schema!=='current-upgrade-discount/v1'||!equal(expected.context,_reqSpellRuntimeContext().stamp(node))
  ||expected.button?.owner!==node.playerId||expected.button.tier!==node.tier||!firing
  ||!require('./upgrade-refund').isDiscountBattlecry(source,{getCard:cardFor})
  ||t.CONTROLLER!==node.playerId||t.CARDTYPE!=='MINION'||t.ZONE!==(actor?'PLAY':'HAND')
  ||!_reqDataCurrentVisibleState().visible(source,{types:['MINION'],zones:[actor?'PLAY':'HAND']})
  ||['SILENCED','DORMANT'].some(k=>_reqDataCurrentActivity().read(source,k).value!==false))return null;
 if(actor){
  const {kind,...binding}=expected.replayActor??{};
  if(kind!==action.kind||!equal(binding,actor)||idOf(source)===actor.entityId
   ||node.flags?.activated?.[actor.entityId]||node.flags?.heroReplayOptionUsed?.[actor.entityId]!=null
   ||!Number.isFinite(node.gold)||node.gold<actor.cost)return null;
 }else if(expected.replayActor)return null;
 return firing;
}
function battleScarsPhysicalBinding(node,action,cardFor,cards=_reqAutomaticGemBattlecry().forCardFunction(cardFor)){
 if(action?.kind!=='play'||action.target!=null&&!((action.tribalBattlecryExpected?.randomNative===true||action.tribalBattlecryExpected?.status==='known')
  &&_reqTribalBattlecry().targetNativeIds.has(action.cardId))
  &&!(action.goldenExpected?.mode==='battlecry'&&_reqGoldenHammer().GOLDEN_BATTLECRIES.has(action.cardId))
  &&!(action.targetBuffExpected?.kind==='consume-tavern-minion-lower-bound'&&['BG23_357','BG23_357_G'].includes(action.cardId)))return null;
 const played=node.hand?.find(e=>idOf(e)===action.entityId&&e.cardId===action.cardId);
 if(!played)return null;
 const context=_reqSpellRuntimeContext().stamp(node),globalBefore=_reqGlobalInfoState().select(node)?.BattlecriesTriggeredThisGame;
 if(!context||!integer(globalBefore))return null;
 const sources=(node.board||[]).map(unit=>_reqSpellSiphon().currentBattleScars(unit,node.playerId,cardFor))
  .filter(s=>s&&s.counterBefore===globalBefore);
 if(!sources.length)return null;
 let primary,typed,physicalFamily,firingCount,nativePrimary=false,primaryCarrierGains=null;
 if(action.battlecryReplayExpected?.mode==='resource-battlecry-play'){
  physicalFamily='resource';typed=action.battlecryReplayExpected;
  primary=require('./battlecry-resource').forecastPlay(node,action.entityId,cardFor);firingCount=primary?.count;
 }else if(action.gemQualityExpected){
  physicalFamily='quality';typed=action.gemQualityExpected;
  primary=require('./gem-quality-battlecry').inspect(node,played,cardFor);firingCount=primary?.count;
 }else if(action.bountyPayoutExpected?.mode==='play'){
  physicalFamily='bounty';typed=action.bountyPayoutExpected;
  primary=require('./bounty-supply').inspect(node,played,cardFor);firingCount=primary?.repeatCount;
 }else if(action.freeRefreshExpected?.schema==='free-refresh-battlecry/v1'){
  physicalFamily='free-refresh';typed=action.freeRefreshExpected;
  const grant=require('./refresh-quote').inspectBattlecryGrant(node,action,cards);
  primary=grant.status==='known'?grant.expected:null;firingCount=primary?.castCount;
 }else if(action.upgradeDiscountExpected&&['BGS_055','TB_BaconUps_126'].includes(played.cardId)){
  typed=upgradeDiscountFiring(node,action,played,cardFor);if(!typed)return null;
  physicalFamily='upgrade-discount';nativePrimary=true;firingCount=typed.count;
 }else if(action.deferredGoldExpected?.kind==='battlecry'){
  typed=action.deferredGoldExpected;
  const t=played.tags||{},equal=_modUtil.isDeepStrictEqual;
  if(typed.schema!=='deferred-gold-primary/v1'||typed.status!=='bound'
   ||!equal(typed.context,_reqSpellRuntimeContext().stamp(node))
   ||typed.sourceEntityId!==idOf(played)||typed.sourceCardId!==played.cardId
   ||_reqDeferredGoldPrimary().definition(played.cardId,cardFor)?.kind!=='battlecry'
   ||t.CONTROLLER!==node.playerId||t.ZONE!=='HAND'||t.CARDTYPE!=='MINION'
   ||!_reqDataCurrentVisibleState().visible(played,{types:['MINION'],zones:['HAND']})
   ||['SILENCED','DORMANT'].some(k=>_reqDataCurrentActivity().read(played,k).value!==false))return null;
  physicalFamily='scheduled-gold';nativePrimary=true;firingCount=typed.repeatCount;
 }else if(action.tribalBattlecryExpected?.randomNative===true&&_reqTribalBattlecry().fullWorldIds.has(played.cardId)){
  physicalFamily='tribal-native';typed=action.tribalBattlecryExpected;
  primary=_reqTribalBattlecry().bindNativePlay(node,played,cardFor,
   {cards,targetId:action.target??null});
  firingCount=primary?.count;
 }else if(action.tribalBattlecryExpected?.status==='known'){
  physicalFamily='tribal';typed=action.tribalBattlecryExpected;
  const f=_reqTribalBattlecry().forecastTribalBattlecry(node,played,cardFor,
   {cards,targetId:action.target??null});
  primary=f.status==='known'?{...f,sourceCardId:played.cardId}:null;firingCount=primary?.count;
 }else if(action.automaticGemExpected&&_reqAutomaticGemBattlecry().IDS.has(played.cardId)
  ||action.undeadBattlecryExpected&&require('./undead-player-bonus').BATTLECRIES.has(played.cardId)){
  typed=action.automaticGemExpected??action.undeadBattlecryExpected;
  const card=cardFor(played.cardId),facts=_modDataCardCatalog.records[played.cardId],t=played.tags||{};
  if(typed.status!=='known'||typed.sourceEntityId!==idOf(played)||typed.sourceCardId!==played.cardId||typed.owner!==node.playerId
   ||t.CONTROLLER!==node.playerId||t.ZONE!=='HAND'||t.CARDTYPE!=='MINION'
   ||!_reqDataCurrentVisibleState().visible(played,{types:['MINION'],zones:['HAND']})
   ||['SILENCED','DORMANT'].some(k=>_reqDataCurrentActivity().read(played,k).value!==false)
   ||card?.id!==played.cardId||card.dbfId!==facts?.identity.dbfId||card.type!=='Minion'||card.set!=='Battlegrounds'
   ||card.text!==facts.printed.templateText||t.CARDTEXT!=null&&plain(t.CARDTEXT)!==plain(card.text)
   ||t.BATTLECRY!==1&&!card.mechanics?.includes('BATTLECRY'))return null;
  // The primary's own preflight/receipt owns its result. Bind only the
  // actual physical firing here; the SDK dispatch below proves it fired.
  physicalFamily='native-primary';nativePrimary=true;firingCount=typed.count;
 }else if(_reqSpendChest().BATTLECRIES.has(played.cardId)){
  const chest=_reqSpendChest().inspectBattlecry(node,played,cardFor);
  if(!chest||action.spendChestExpected&&!_modUtil.isDeepStrictEqual(action.spendChestExpected.primaryBattlecry,chest))return null;
  physicalFamily='chest';nativePrimary=true;typed=chest;firingCount=chest.count;
 }else if(action.taughtSpellExpected?.schema==='taught-spell-battlecry/v1'&&played.cardId==='BG33_890t'){
  const equal=_modUtil.isDeepStrictEqual,b=require('./taught-spell-battlecry').binding(node,idOf(played),cardFor);
  typed=action.taughtSpellExpected;
  if(!b||typed.inputHash!==b.inputHash||!equal(typed.source,b.source)||!equal(typed.context,b.context)
   ||!equal(typed.context,_reqSpellRuntimeContext().stamp(node)))return null;
  physicalFamily='taught-spell';nativePrimary=true;firingCount=typed.count;
 }else if(action.goldenExpected?.mode==='battlecry'&&_reqGoldenHammer().GOLDEN_BATTLECRIES.has(played.cardId)){
  const equal=_modUtil.isDeepStrictEqual,e=action.goldenExpected,p=e.primary,
   g=_reqGoldenHammer().forecastGoldenBattlecry(node,played,action.target,cards),
   r=_reqBattlecryRepeat().battlecryRepeats(node,cardFor,{source:played});
  if(!g||r.status!=='known'||p?.schema!=='current-golden-primary/v1'||p.sourceKind!=='minion-battlecry'
   ||!equal(p.context,_reqSpellRuntimeContext().stamp(node))
   ||p.sourceEntityId!==idOf(played)||p.sourceCardId!==played.cardId||action.target!==e.targetEntityId
   ||e.targetCardId!==g.pair.normal.id||e.goldenCardId!==g.pair.golden.id
   ||!equal(p.repeatConsumed??[],g.repeatConsumed)||!equal(g.repeatConsumed,r.consumed)
   ||_reqBattlecryRepeat().battlecryRepeatRule(e.targetCardId)
   ||node.board?.some(u=>idOf(u)===action.target&&_reqSpellSiphon().currentBattleScars(u,node.playerId,cardFor)))return null;
  physicalFamily='golden-battlecry';nativePrimary=true;
  typed={repeatSources:r.sources,consumed:r.consumed};firingCount=r.count;
  primaryCarrierGains=node.board.flatMap(u=>{
   const s=_reqSpellSiphon().currentBattleScars(u,node.playerId,cardFor);if(!s)return [];
   const after=g.draft.board.find(x=>idOf(x)===idOf(u));
   const da=(after?.tags?.ATK??u.tags.ATK)-u.tags.ATK,dh=(after?.tags?.HEALTH??u.tags.HEALTH)-u.tags.HEALTH;
   return da>0||dh>0?[{entityId:idOf(u),cardId:u.cardId,attack:Math.max(0,da),health:Math.max(0,dh)}]:[];
  });
 }else if(action.targetBuffExpected?.kind==='consume-tavern-minion-lower-bound'&&['BG23_357','BG23_357_G'].includes(played.cardId)){
  const equal=_modUtil.isDeepStrictEqual,e=action.targetBuffExpected,
   fresh=require('./capacity-cycle').consumeLowerBound(node,played,action.target,cardFor,cards),
   r=_reqBattlecryRepeat().battlecryRepeats(node,cardFor,{source:played});
  if(!fresh||r.status!=='known'||action.target!==e.targetEntityId||!equal(fresh,e)
   ||e.repeatExpected&&!equal(e.repeatExpected,{count:r.count,repeatSources:r.sources,consumed:r.consumed}))return null;
  physicalFamily='consume-battlecry';nativePrimary=true;
  typed={repeatSources:r.sources,consumed:r.consumed};firingCount=r.count;
 }else{
  const card=cardFor(played.cardId),facts=_modDataCardCatalog.records[played.cardId],
   twister=_reqRandomRefreshShop().trigger(played,cardFor),
   discount=['BG31_330','BG31_330_G'].includes(played.cardId)&&card?.dbfId===facts?.identity.dbfId
    &&card.text===facts.printed.templateText&&[played.tags?.CARDTEXT,played.cardText].every(t=>t==null||t===card.text);
  if((discount||twister?.trigger==='battlecry')&&played.tags?.CONTROLLER===node.playerId&&played.tags.ZONE==='HAND'&&played.tags.CARDTYPE==='MINION'
   &&_reqDataCurrentVisibleState().visible(played,{types:['MINION'],zones:['HAND']})
   &&!['SILENCED','DORMANT'].some(k=>_reqDataCurrentActivity().read(played,k).value!==false)){
   const r=_reqBattlecryRepeat().battlecryRepeats(node,cardFor,{source:played});
   if(r.status!=='known')return null;
   physicalFamily=discount?'spell-discount':'refresh-twister';nativePrimary=true;
   typed={repeatSources:r.sources,consumed:r.consumed};firingCount=r.count;
  }
 }
 if(!nativePrimary&&(!primary||!_modUtil.isDeepStrictEqual(primary,typed)))return null;
 const repeat=_reqBattlecryRepeat().battlecryRepeats(node,cardFor,{source:played});
 if(repeat.status!=='known'||firingCount!==repeat.count)return null;
 if(nativePrimary&&(!_modUtil.isDeepStrictEqual(typed.repeatSources,repeat.sources)
  ||!_modUtil.isDeepStrictEqual(typed.consumed,repeat.consumed)))return null;
 return {context,sourceEntityId:action.entityId,sourceCardId:action.cardId,triggerMode:'physical-play',
  physicalFamily,firingCount,globalBefore,sources,...(primaryCarrierGains?.length?{primaryCarrierGains}:{})};
}
function battleScarsReplayBinding(node,action,cardFor,cards=_reqAutomaticGemBattlecry().forCardFunction(cardFor)){
 const actors=require('./battlecry-replay-actor');
 if(!actors.matchesAction(action))return null;
 const actor=actors.sourceBinding(node,actors.findSource(node,action.entityId),cardFor),
  target=node.board?.find(e=>idOf(e)===action.target);
 if(!actor||!target||!actors.parametersMatch(action,actor))return null;
 const context=_reqSpellRuntimeContext().stamp(node),globalBefore=_reqGlobalInfoState().select(node)?.BattlecriesTriggeredThisGame;
 if(!context||!integer(globalBefore))return null;
 const sources=(node.board||[]).map(unit=>_reqSpellSiphon().currentBattleScars(unit,node.playerId,cardFor))
  .filter(s=>s&&s.counterBefore===globalBefore);
 if(!sources.length)return null;
 let primary,typed,replayFamily,firingCount,nativePrimary=false,nativeRepeat;
 if(action.battlecryReplayExpected?.mode==='resource-battlecry-replay'){
  replayFamily='resource';typed=action.battlecryReplayExpected;
  primary=require('./battlecry-resource').inspect(node,action.entityId,action.target,cardFor);firingCount=primary?.count;
 }else if(action.gemQualityReplayExpected){
  replayFamily='quality';typed=action.gemQualityReplayExpected;
  primary=require('./gem-quality-replay').inspect(node,action.entityId,action.target,cardFor);firingCount=primary?.count;
 }else if(action.tribalBattlecryReplayExpected){
  replayFamily='tribal';typed=action.tribalBattlecryReplayExpected;
  const scheduledGold=_reqDeferredGoldPrimary().RULES[target.cardId]?.kind==='battlecry';
  if(_reqAutomaticGemBattlecry().IDS.has(target.cardId)||require('./undead-player-bonus').BATTLECRIES.has(target.cardId)||scheduledGold){
   const card=cardFor(target.cardId),facts=_modDataCardCatalog.records[target.cardId],t=target.tags||{},
    battlecry=typed.battlecry,d=battlecry?.deferredGoldSource,equal=_modUtil.isDeepStrictEqual;
   if(typed.schemaVersion!==1||!equal(typed.context,_reqSpellRuntimeContext().stamp(node))||!equal(typed.actor,actor)
    ||typed.sourceEntityId!==action.entityId||typed.sourceCardId!==action.cardId
    ||typed.targetEntityId!==idOf(target)||typed.targetCardId!==target.cardId||action.entityId===idOf(target)
    ||node.flags?.activated?.[action.entityId]||!Number.isFinite(node.gold)||node.gold<actor.cost
    ||battlecry?.status!=='known'||battlecry.sourceCardId!==target.cardId
    ||(scheduledGold?d?.schema!=='deferred-gold-primary/v1'||d.status!=='bound'||!equal(d.context,typed.context)
      ||d.sourceEntityId!==idOf(target)||d.sourceCardId!==target.cardId||d.kind!=='battlecry'||d.repeatCount!==battlecry.count
      ||_reqDeferredGoldPrimary().definition(target.cardId,cardFor)?.kind!=='battlecry'
      ||!_reqTribalBattlecry().nativeParameterSlots(target.cardId).every(n=>_reqDataCurrentVisibleState().currentTag(target,'TAG_SCRIPT_DATA_NUM_'+n))
     :battlecry.sourceEntityId!==idOf(target)||battlecry.owner!==node.playerId
      ||card?.id!==target.cardId||card.dbfId!==facts?.identity.dbfId||card.type!=='Minion'||card.set!=='Battlegrounds'
      ||card.text!==facts.printed.templateText||t.CARDTEXT!=null&&plain(t.CARDTEXT)!==plain(card.text)
      ||t.BATTLECRY!==1&&!card.mechanics?.includes('BATTLECRY'))
    ||t.CONTROLLER!==node.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
    ||!_reqDataCurrentVisibleState().visible(target,{types:['MINION'],zones:['PLAY']})
    ||['SILENCED','DORMANT'].some(k=>_reqDataCurrentActivity().read(target,k).value!==false))return null;
   // Reuse the typed primary's firing entitlement, not its forecast result.
   // Its original validator owns that result; the shared dispatch owns fires.
   nativePrimary=true;nativeRepeat=battlecry;firingCount=battlecry.count;
  }else{
   primary=require('./tribal-battlecry-replay').inspect(node,action.entityId,action.target,cardFor,cards);firingCount=primary?.battlecry.count;
  }
 }else if(action.bountyPayoutExpected?.mode==='replay'&&actors.matchesAction(action)){
  replayFamily='bounty';typed=action.bountyPayoutExpected;
  primary=require('./bounty-supply').inspect(node,target,cardFor,{actor:actors.findSource(node,action.entityId)});
 }else if(action.freeRefreshExpected?.schema==='free-refresh-battlecry/v1'){
  replayFamily='free-refresh';typed=action.freeRefreshExpected;
  const grant=require('./refresh-quote').inspectBattlecryGrant(node,action,cards);
  primary=grant.status==='known'?grant.expected:null;firingCount=primary?.castCount;
 }else if(action.upgradeDiscountExpected&&['BGS_055','TB_BaconUps_126'].includes(target.cardId)){
  nativeRepeat=upgradeDiscountFiring(node,action,target,cardFor,actor);if(!nativeRepeat)return null;
  replayFamily='upgrade-discount';nativePrimary=true;firingCount=nativeRepeat.count;
 }else if(action.spendChestExpected?.primaryBattlecry?.replayActor&&_reqSpendChest().BATTLECRIES.has(target.cardId)){
  nativeRepeat=_reqSpendChest().inspectBattlecry(node,target,cardFor,{actor:actors.findSource(node,action.entityId)});
  if(!nativeRepeat||!_modUtil.isDeepStrictEqual(nativeRepeat,action.spendChestExpected.primaryBattlecry))return null;
  replayFamily='chest';nativePrimary=true;firingCount=nativeRepeat.count;
 }else if(action.randomRefreshReplayExpected?.schema==='random-refresh-replay/v1'){
  replayFamily='random-refresh-shop';typed=action.randomRefreshReplayExpected;
  primary=_reqRandomRefreshShop().inspectReplay(node,action.entityId,action.target,cardFor);firingCount=primary?.count;
 }else if(action.spellDiscountReplayExpected?.schema==='spell-discount-replay/v1'){
  replayFamily='spell-discount';typed=action.spellDiscountReplayExpected;
  primary=require('./hero-damage-discount').inspectReplay(node,action.entityId,action.target,cardFor);firingCount=primary?.count;
 }else if(action.taughtSpellExpected?.schema==='taught-spell-battlecry/v1'&&action.taughtSpellExpected.replayActor&&target.cardId==='BG33_890t'){
  const equal=_modUtil.isDeepStrictEqual,b=require('./taught-spell-battlecry').binding(node,idOf(target),cardFor,{zone:'PLAY',actor});
  typed=action.taughtSpellExpected;
  if(!b||typed.inputHash!==b.inputHash||!equal(typed.source,b.source)||!equal(typed.context,b.context)||!equal(typed.replayActor,b.replayActor))return null;
  replayFamily='taught-spell';nativePrimary=true;nativeRepeat=typed;firingCount=typed.count;
 }
 if(!nativePrimary&&(!primary||!_modUtil.isDeepStrictEqual(primary,typed)))return null;
 const repeat=_reqBattlecryRepeat().battlecryRepeats(node,cardFor,{replays:actor.replays,source:target});
 if(repeat.status!=='known'||replayFamily!=='bounty'&&firingCount!==repeat.count)return null;
 if(nativePrimary&&(!_modUtil.isDeepStrictEqual(nativeRepeat.repeatSources,repeat.sources)
  ||!_modUtil.isDeepStrictEqual(nativeRepeat.consumed,repeat.consumed)))return null;
 // Bounty's count is produced cards (two for a golden supplier), not fires.
 // Its inspect owns that quantity; the original repeat dispatcher owns fires.
 firingCount=repeat.count;
 return {context,sourceEntityId:action.entityId,sourceCardId:action.cardId,triggerMode:'battlecry-replay',
  replayFamily,firingCount,replayActor:actor,targetEntityId:idOf(target),targetCardId:target.cardId,
  globalBefore,sources};
}
function battleScarsExpected(node,action,cardFor,dispatch=null,cards=undefined){
 const physical=battleScarsPhysicalBinding(node,action,cardFor,cards),d=dispatch??action?.battleScarsExpected?.dispatch;
 if(physical&&(d||!['spell-discount','refresh-twister'].includes(physical.physicalFamily))||action?.kind!=='play'){
  const binding=physical??battleScarsReplayBinding(node,action,cardFor,cards);
  if(!binding||d?.counter!=='BattlecriesTriggeredThisGame'||d.basis!=='fixed-SDK-increment-notification'
   ||d.before!==binding.globalBefore||!integer(d.after)||!integer(d.delta)||d.delta<1||d.after-d.before!==d.delta
   ||d.delta!==binding.firingCount)return null;
  return {...binding,count:d.delta,dispatch:{...d}};
 }
 if(action?.kind!=='play'||!hasBattleScarsMark(node.board))return null;
 const played=node.hand.find(e=>idOf(e)===action.entityId);
 if(!played||played.tags?.CONTROLLER!==node.playerId||played.tags.ZONE!=='HAND'||played.tags.CARDTYPE!=='MINION'
   ||played.tags.SILENCED||played.tags.DORMANT||played.silenced||played.dormant)return null;
 const card=cardFor(played.cardId);
 if(!card?.mechanics?.includes('BATTLECRY'))return null;
 const typed=action.tribalBattlecryExpected;
 // The discount Battlecry is unconditional, including when no spell is on
 // offer. Twister grants a future shop effect; its printed repetitions are
 // applications, not multiple firings of the same Battlecry.
 const twister=_reqRandomRefreshShop().trigger(played,cardFor);
 const facts=_modDataCardCatalog.records[played.cardId];
 const discount=['BG31_330','BG31_330_G'].includes(played.cardId)&&card.dbfId===facts?.identity.dbfId
   &&card.text===facts.printed.templateText&&[played.tags.CARDTEXT,played.cardText].every(t=>t==null||t===card.text);
 if(!(typed?.status==='known'&&typed.sourceEntityId===idOf(played))&&!(action.target==null&&(discount||twister?.trigger==='battlecry')))return null;
 const repeats=_reqBattlecryRepeat().battlecryRepeats(node,cardFor,{source:played});
 if(repeats.status!=='known'||typed&&typed.count!==repeats.count)return null;
 const context=_reqSpellRuntimeContext().stamp(node);
 const globalBefore=_reqGlobalInfoState().select(node)?.BattlecriesTriggeredThisGame;
 if(!context||!integer(globalBefore))return null;
 const sources=node.board.map(unit=>_reqSpellSiphon().currentBattleScars(unit,node.playerId,cardFor))
   .filter(s=>s&&s.counterBefore===globalBefore);
 return sources.length?{context,sourceEntityId:idOf(played),sourceCardId:played.cardId,count:repeats.count,globalBefore,sources}:null;
}
function projectHistoryStats(draft,expected,{kind='battle-scars-history',zones=['board']}={}){
 if(!expected)return [];
 const applied=[];
 for(const source of expected.sources){
  const zone=zones.find(zone=>draft[zone].some(e=>idOf(e)===source.carrierEntityId&&e.cardId===source.carrierCardId));
  if(!zone)continue;
  const i=draft[zone].findIndex(e=>idOf(e)===source.carrierEntityId&&e.cardId===source.carrierCardId);
  const unit=draft[zone][i],mark=unit.enchantments?.find(e=>e.cardId===source.enchantmentCardId
   &&(source.enchantmentEntityId!=null?idOf(e)===source.enchantmentEntityId:e.projectionAttachmentKey===source.attachmentProjectionKey));
  if(!mark)continue;
  const attack=(source.attackPerTrigger??source.multiplier)*expected.count,
   health=(source.healthPerTrigger??source.multiplier)*expected.count,n=source.counterBefore+expected.count;
  const template=_modDataCardCatalog.records[mark.cardId].printed.templateText;
  const advanceText=t=>t===template.replace('{1}',String(source.counterBefore))?template.replace('{1}',String(n)):t;
  draft[zone][i]={...unit,tags:{...unit.tags,ATK:unit.tags.ATK+attack,HEALTH:unit.tags.HEALTH+health},
   enchantments:unit.enchantments.map(e=>e!==mark?e:{...mark,tagScriptDataNum2:n,cardText:advanceText(mark.cardText),
    ...(mark.sourceTags?{sourceTags:{...mark.sourceTags,TAG_SCRIPT_DATA_NUM_2:n,
     ...(mark.sourceTags.CARDTEXT!=null?{CARDTEXT:advanceText(mark.sourceTags.CARDTEXT)}:{})}}:{})})};
  applied.push({source,zone,attack,health});
  draft.transitionEvents=[...(draft.transitionEvents||[]),{kind,sourceId:String(expected.sourceEntityId),
   targetId:String(source.carrierEntityId),effectId:source.enchantmentCardId,attachmentId:source.enchantmentEntityId,
   ...(source.attachmentProjectionKey?{attachmentProjectionKey:source.attachmentProjectionKey}:{}),
   phase:'recruit',lifetime:'while-attached',attack,health,receipt:'unobserved'}];
 }
 return applied;
}
function projectBattleScars(draft,expected){
 if(!expected)return;
 projectHistoryStats(draft,expected);
 // The existing native intrinsic callback may already have advanced this field.
 if(draft.globalInfo?.BattlecriesTriggeredThisGame===expected.globalBefore)
  draft.globalInfo={...draft.globalInfo,BattlecriesTriggeredThisGame:expected.globalBefore+expected.count};
}
function bindBattlecryHistoryAction(node,candidate,options){
 const r=inspectBattlecryHistory(node,candidate,options);
 const action=r.expected?{...candidate.action,battlecryHistoryExpected:structuredClone(r.expected)}:candidate.action;
 const scars=options?.enabled!==false&&battleScarsExpected(node,action,id=>options?.cards?.getCard?.(id,false),null,options?.cards);
 return scars?{...action,battleScarsExpected:scars}:action;
}
function applyBattlecryHistory(draft,result){
 if(result.status==='not-applicable')return true;
 if(result.expected){
  const matches=(e,p)=>idOf(e)===p.entityId&&e.cardId===p.cardId&&e.tags?.CONTROLLER===p.controller
   &&e.tags.ZONE===p.zone&&e.tags.CARDTYPE==='MINION'&&!e.tags.SILENCED&&!e.tags.DORMANT
   &&integer(e.tags.ATK)&&integer(e.tags.HEALTH)&&e.tags.ATK>=p.attack&&e.tags.HEALTH>=p.health&&e.tags.DAMAGE===0
   &&e.tags.TAG_SCRIPT_DATA_NUM_1===p.amountAttack&&e.tags.TAG_SCRIPT_DATA_NUM_2===p.amountHealth
   &&integer(e.tags.ATK+p.amountAttack)&&integer(e.tags.HEALTH+p.amountHealth);
  if(!result.sources.every(p=>(p.zone==='PLAY'?draft.board:draft.hand).some(e=>matches(e,p))))return false;
  const buff=e=>{const p=result.sources.find(p=>idOf(e)===p.entityId);
   return p?{...e,tags:{...e.tags,ATK:e.tags.ATK+p.amountAttack,HEALTH:e.tags.HEALTH+p.amountHealth}}:e;};
  draft.board=draft.board.map(buff);draft.hand=draft.hand.map(buff);
  draft.transitionEvents=[...(draft.transitionEvents||[]),...result.sources.map(p=>({sourceId:String(p.entityId),
   targetId:String(p.entityId),effectId:'battlecry-history:'+result.expected.playedEntityId,phase:'recruit',
   lifetime:'permanent',cost:null,benefit:null,uncertainty:'deterministic',scope:'observed-minimum-only',
   attack:p.amountAttack,health:p.amountHealth}))];
 }
 draft.flags={...draft.flags,battlecryHistoryObservationRequired:{reasons:[...result.reasons]}};return true;
}
function verifyBattlecryHistory(action,before,after){
 const e=action.battlecryHistoryExpected,sources=e?.sources,played=before?.entity;
 if(action.kind!=='play'||e?.scope!=='owned-existing-battlecry-history-minimum'||e.playedEntityId!==action.entityId
  ||e.playedCardId!==action.cardId||!played||played.id!==e.playedEntityId||played.cardId!==e.playedCardId
  ||played.cardType!=='MINION'||played.zone!=='HAND'||played.silenced||played.dormant
  ||played.cardText!=null&&!/^战吼(?:，亡语)?：获取一张鲜血宝石弹幕。$/.test(plain(played.cardText))
  ||!RESOURCE_IDS.has(e.playedCardId)||!Array.isArray(sources)||!sources.length
  ||new Set(sources.map(p=>p.entityId)).size!==sources.length)return 'unobserved';
 return sources.every(p=>{
  const a=before.battlecryHistorySources?.find(s=>s?.id===p.entityId),b=after?.battlecryHistorySources?.find(s=>s?.id===p.entityId);
  return IDS.has(p.cardId)&&Number.isSafeInteger(p.entityId)&&p.entityId>0&&Number.isSafeInteger(p.controller)&&p.controller>0
   &&played.controller===p.controller&&['PLAY','HAND'].includes(p.zone)&&integer(p.attack)&&integer(p.health)&&p.health>0
   &&integer(p.amountAttack)&&p.amountAttack>0&&integer(p.amountHealth)&&p.amountHealth>0
   &&integer(p.attack+p.amountAttack)&&integer(p.health+p.amountHealth)&&a&&b
   &&a.cardId===p.cardId&&b.cardId===a.cardId&&a.controller===p.controller&&b.controller===a.controller
   &&a.cardType==='MINION'&&b.cardType===a.cardType&&a.zone===p.zone&&b.zone===a.zone
   &&!a.silenced&&!b.silenced&&!a.dormant&&!b.dormant&&a.damage===0&&b.damage===0
   &&[a,b].every(s=>s.cardText==null||plain(s.cardText)==='在本局对战中，你每触发过一次战吼，便拥有+{0}/+{1}（无论本随从在哪）。')
   &&a.attack===p.attack&&a.health===p.health&&integer(b.attack)&&integer(b.health)
   &&b.attack>=p.attack+p.amountAttack&&b.health>=p.health+p.amountHealth
   &&a.scriptData.TAG_SCRIPT_DATA_NUM_1===p.amountAttack&&b.scriptData.TAG_SCRIPT_DATA_NUM_1===p.amountAttack
   &&a.scriptData.TAG_SCRIPT_DATA_NUM_2===p.amountHealth&&b.scriptData.TAG_SCRIPT_DATA_NUM_2===p.amountHealth;
 })?'confirmed':'unobserved';
}
module.exports={currentBattleScarsBinding,battleScarsPhysicalBinding,battleScarsReplayBinding,battleScarsExpected,hasBattleScarsMark,projectHistoryStats,projectBattleScars,inspectBattlecryHistory,bindBattlecryHistoryAction,applyBattlecryHistory,verifyBattlecryHistory};
