'use strict';
const _reqDataPoolView = () => require('../data/pool-view');
const _reqTaughtSpellBattlecry = () => require('./taught-spell-battlecry');
const _reqTripleReward = () => require('./triple-reward');
const _reqEngineCurrentCombatPrimaryAdapter = () => require('../engine/adapters/engine-current-combat-primary-adapter');
const _reqMinionCopy = () => require('./minion-copy');
const _reqUndeadPlayerBonus = () => require('./undead-player-bonus');
const _reqHeroCurrentStats = () => require('./hero-current-stats');
const _reqDataCurrentActivity = () => require('../data/current-activity');
const _reqPlanningState = () => require('./planning-state');
const _reqGemQualityBattlecry = () => require('./gem-quality-battlecry');
const _reqSpellSiphon = () => require('./spell-siphon');
const _reqDataObservedCounters = () => require('../data/observed-counters');
const _reqShopRaceBuffLedger = () => require('./shop-race-buff-ledger');
const _reqLifePayment = () => require('./life-payment');
const _reqCardPlayedGift = () => require('./card-played-gift');
const _reqBattlecryResource = () => require('./battlecry-resource');
const _reqDataHistorySelfScaling = () => require('../data/history-self-scaling');
const _reqEngineCurrentDeityAdapter = () => require('../engine/adapters/engine-current-deity-adapter');
const _reqMagneticEffects = () => require('./magnetic-effects');
const _reqNatureBlessing = () => require('./nature-blessing');
const _reqDataGuideRuleText = () => require('../data/guide-rule-text');
const _reqThresholdKeywords = () => require('./threshold-keywords');
const _reqSpendChest = () => require('./spend-chest');
const _reqHeroDamageDiscount = () => require('./hero-damage-discount');
const _reqDataSeasonCardData = () => require('../data/season-card-data');
const _reqTavernCastParameters = () => require('./tavern-cast-parameters');

// Recruit projection over the already pinned Firestone implementation. Card
// effects, generated card definitions and stat-change callbacks belong to SDK.
const path=require('node:path'),dataByCards=new WeakMap();
const catalogRecords=require('../data/card-catalog.json').records;
const currentSeasonRuntime=()=>require('../engine/season15-runtime').season15Runtime();
const slotsMod=require('../data/current-script-slots');
const bonusKeywordsMod=require('../data/current-bonus-keywords');
const inheritedMagnetic=require('./inherited-magnetic-end-turn');
const magneticCountGrowth=require('./magnetic-count-growth');
const {projectAcquiredLand}=require('./elemental-turn-progress');
const {oneCostSpellIds,oneCostSpellSource}=require('./end-turn-strategy');
const {applyQuestAttackDeathAura,ATTACK_DEATH_QUEST_REWARD,ATTACK_DEATH_QUEST_AURA}=require('../engine/adapters/engine-upstream-balance-adapter');
const {DEATHLY_PHYLACTERY}=require('../bg-extras');
let _sim,_ss,_tb,_gi,_cer,_src;
const simMod=()=>_sim??(_sim=require('../simulator'));
const ssMod=()=>_ss??(_ss=require('./state-semantics'));
const tbMod=()=>_tb??(_tb=require('./tribal-battlecry'));
const giMod=()=>_gi??(_gi=require('./global-info-state'));
const cerMod=()=>_cer??(_cer=require('../data/current-effective-races'));
const srcMod=()=>_src??(_src=require('./spell-runtime-context'));
const {active,present,observedValue}=require('../data/observed-values');
const bases=['BG35_123','BG34_145','BG32_235','BG31_326','BG32_837',
 'BG33_337','BG33_827','BG32_171','BG26_969','BG28_592','BG32_844',
 'BG34_Giant_067','BG34_Giant_209','BG34_Giant_310','BG34_Giant_065',
 'BG34_PreMadeChamp_032','BG34_PreMadeChamp_038','BG34_Giant_021','BG34_PreMadeChamp_047',
 'BG27_028','BG36_115','BG24_003','BG35_334','BG22_HERO_002_Buddy','BG22_HERO_003_Buddy','BG36_366','BG22_403','BG20_303',
 'BG35_431','BG20_201','BG28_595','BG31_178','BG29_029','BG35_142','BG31_171','BG26_531','BG32_332','BG32_331','BG35_433','BG32_173','BG34_Giant_603'];
const migratedBases=new Set(['BG26_152','BG32_821']);
const typeEndSources=new Set(['BGS_009','TB_BaconUps_082','BGS_202','TB_BaconUps_258']);
const ids=new Set([...bases.concat([...migratedBases]).flatMap(id=>[id,id+'_G']),'BGS_066','TB_BaconUps_130','BGS_036','TB_BaconUps_106',...typeEndSources]);
const generators=new Set(['BG37_012','BG37_Giant_307','BG37_015','BG34_Giant_594','BG35_123','BG31_326','BG33_337','BG28_592','BG34_Giant_067','BG34_PreMadeChamp_032',
 'BG34_PreMadeChamp_038','BG34_PreMadeChamp_047','BG27_028','BG36_115','BG36_366',
 'BG28_595','BG31_178','BG29_029','BG35_142','BG31_171','BG26_531','BG35_433','BG32_173','BG34_Giant_603']);
const nativeMagneticEnds=new Set(['BG36_366','BG32_173']);
const seasonSupply=new Set(['BG37_012','BG37_Giant_307','BG37_015','BG34_Giant_594']);
const tichondriusIds=new Set(['BG26_523','BG26_523_G']);
const timewarpedRewinderIds=new Set(['BG34_Giant_300','BG34_Giant_300_G']);
const seasonGrowth=new Set(['BG28_590','BG37_318','BG37_883','BG26_523','BG34_Giant_205','BG34_Giant_206','BG34_Giant_319']);
const seasonEndTurnSpells={
 BG34_Giant_209:'BG36_624',
 BG34_PreMadeChamp_022:'BG28_169',
 BG37_Giant_171:'BG33_817',
 BG34_Giant_360:'BG28_886',
};
const seasonEndTurnSpell=entity=>seasonEndTurnSpells[entity?.cardId?.replace(/_G$/,'')];
const isRoach=entity=>/^BG31_HERO_811t3(?:_G)?$/.test(entity?.cardId);
const isSeasonEndSource=entity=>{
 const base=entity?.cardId?.replace(/_G$/,'');
 return seasonSupply.has(base)||seasonGrowth.has(base)||['BG34_Giant_009','BG34_Giant_318'].includes(base)||!!seasonEndTurnSpell(entity)||isRoach(entity);
};
const bloodfinScholar=require('./season15/bloodfin-scholar');
const endSupply=require('./season15/end-turn-supply');
const timewarpGrowth=require('./season15/timewarp-end-growth');
const nativeEndResources=new Set([...seasonSupply,'BG35_123','BG28_595','BG31_178','BG29_029','BG35_142','BG31_171','BG35_433','BG34_Giant_603']);
const statSpellEndCount=entity=>require('../data/current-script-slots').read(entity,1).value;
const shopConsume=require('./end-turn-shop-consume');
const supports=(e,cards)=>bloodfinScholar.supports(e,cards)||(isSeasonEndSource(e)&&cards?.cardCatalogIdentity?.rulesetId==='hsdata-260747-37.2.2'||ids.has(e?.cardId)||oneCostSpellIds.has(e?.cardId)||shopConsume.supports(e)||_reqCardPlayedGift().endTurnCandidate(e)||_reqSpellSiphon().endTurnStatsCandidate(e))&&(!migratedBases.has(e.cardId.replace(/_G$/,''))
 ||require('../engine/adapters/engine-retention-stats-adapter').supportsRecruit(sdk(cards).engine,cards));
const isNativeEndResource=(source,ctx)=>nativeEndResources.has(source?.cardId?.replace(/_G$/,''))||endSupply.isSellemental(ctx,source?.cardId);
function endResourceSource(source,ctx,cards){
 const c=cards?.getCard?.(source?.cardId,false),records=_reqDataSeasonCardData().seasonCardData(c?.clientBuild)?.catalog.records??catalogRecords;
 const f=records[source?.cardId];
 return isNativeEndResource(source,ctx)&&c?.dbfId===f?.identity.dbfId
  &&c?.type==='Minion'&&c.set==='Battlegrounds'&&c.text===(f?.printed.templateText??f?.printed.text)
  &&source.tags?.CONTROLLER===ctx.playerId&&source.tags.ZONE==='PLAY'&&source.tags.CARDTYPE==='MINION';
}
function moonsteelSource(source,ctx,cards){
 if(!endResourceSource(source,ctx,cards))return null;
 const quality=slotsMod.read(source,2).value,
  template='在你的回合结束时，获取两张{1}/{1}的<b>磁力</b>卫星并提升此效果。',
  card=cards.getCard(source.cardId,false),token=cards.getCard('BG31_171t',false),
  frozen=catalogRecords.BG31_171t;
 if(quality==null||card.text!==template||source.tags.CARDTEXT!=null
  &&![template,template.replaceAll('{1}',String(quality))].includes(source.tags.CARDTEXT)
  ||token?.dbfId!==frozen.identity.dbfId||token.type!=='Minion'||token.text!=='<b>磁力</b>')return null;
 return {quality,cardId:'BG31_171t',count:2};
}
function lastEndTurnSpell(ctx,cards){
 return endTurnSpellTarget(ctx,cards).cardId??null;
}
const endTurnSpellTarget=(ctx,cards)=>require('./nobundo-spell-copy').copyTarget(ctx,id=>cards.getCard(id,false));
function replayResource(ctx,source,cards){
 const literal=require('./end-turn-strategy').knownBattlecryResource(source,id=>cards.getCard(id,false));
 if(literal)return literal;
 if(!['BG34_633','BG34_633_G','BG34_634t','BG34_634_Gt'].includes(source.cardId))return null;
 return _reqBattlecryResource().supplier(ctx,source,id=>cards.getCard(id,false));
}
function invokeResourceBattlecry(api,impl,entity,args,ctx,cards,{count,requested,choose=null,skipFullDraws=false,fixedSpellCardId=null}){
 const oldAdd=api.handInventory.addCardsInHand,oldPick=api.random.pickRandom,owner=_reqBattlecryResource();
 let depth=0,requestsSeen=0,arrivals=0,knownBurned=0;
 const stop=reason=>{const error=Error(reason);error.sdkBoundary=true;throw error;};
 if(typeof impl?.battlecry!=='function')stop('resource-battlecry-native-primary-unavailable');
 api.handInventory.addCardsInHand=(hero,board,requests,gs,...rest)=>{
  if(depth){
   if(!fixedSpellCardId&&requests.some(row=>cards.getCard(typeof row==='string'?row:row.cardId,false)?.type==='Minion'))
    stop('resource-battlecry-secondary-minion-source-unbound');
   return oldAdd(hero,board,requests,gs,...rest);
  }
  if(fixedSpellCardId){
   if(hero!==args.hero||requests.some(row=>(typeof row==='string'?row:row.cardId)!==fixedSpellCardId))
    stop('resource-battlecry-fixed-spell-request-unbound');
   requestsSeen+=requests.length;depth++;
   try{
    const added=oldAdd(hero,board,requests,gs,...rest);
    for(const row of added)if(hero.hand.includes(row)){
     Object.assign(row,{resourceFamily:'fixed-battlecry-spell',resourceSourceId:entity.entityId});
     arrivals++;
    }
    return added;
   }finally{depth--;}
  }
  const batch=[];depth++;
  try{for(const request of requests){
   const cardId=typeof request==='string'?request:request.cardId;
   if(!owner.nativeArrivalBound(ctx,{scope:'native-resource-battlecry-arrival',sourceEntityId:entity.entityId,
    sourceCardId:entity.cardId,owner:ctx.playerId},cardId,cards))stop('resource-battlecry-native-arrival-unbound');
   requestsSeen++;const added=oldAdd(hero,board,[request],gs,...rest);batch.push(...added);
   for(const arrived of added)if(hero.hand.includes(arrived)){
    arrivals++;
    const merged=_reqTripleReward().projectNativeHeldMerge(arrived,{board,hero,gameState:gs,source:entity,
     generationScope:'native-resource-battlecry-arrival'},ctx,cards,api);
    if(!['modeled','not-triple'].includes(merged.status))stop(merged.reasons?.[0]??'resource-battlecry-native-merge-unmodeled');
   }
  }}finally{depth--;}
  return batch;
 };
 if(choose)api.random.pickRandom=(pool,...rest)=>{
  if(depth)return oldPick(pool,...rest);
  if(skipFullDraws&&args.hero.hand.length>=ctx.handMax){knownBurned++;return null;}
  return choose(pool);
 };
 try{
  for(let i=0;i<count;i++)impl.battlecry(entity,args);
  if(requestsSeen+knownBurned!==requested)stop('resource-battlecry-native-request-count-changed');
  return {requested,arrivals};
 }finally{api.handInventory.addCardsInHand=oldAdd;api.random.pickRandom=oldPick;}
}
// Like the existing Rally resource probe, invoke only the original primary
// and intercept its requests. Representative pool entries never become hand
// cards, identities, stats, gold or predictions of arrival callbacks.
function endTurnResourceQuantity(ctx,source,cards){
 const base=source?.cardId?.replace(/_G$/,'');
 if(oneCostSpellIds.has(source?.cardId)){
  const binding=oneCostSpellSource(source,id=>cards.getCard(id,false),ctx.playerId),
   repeats=require('./end-turn-trinket').endTurnRepeats(ctx,id=>cards.getCard(id,false));
  if(!binding||repeats.unknown.length||!Number.isSafeInteger(ctx.handMax)||!Array.isArray(ctx.hand))
   return {status:'observation-boundary',reason:'end-turn-one-cost-spell-source-or-capacity-unbound'};
  const requested=binding.count*repeats.count;
  return {status:'bound',requested,available:Math.min(requested,Math.max(0,ctx.handMax-ctx.hand.length)),
   scope:'current-one-cost-spell-quantity-only',unknown:['generated-identity-current-cost-and-use-unobserved']};
 }
 const fixedSellemental=endSupply.isSellemental(ctx,source?.cardId);
 if(!isNativeEndResource(source,ctx))return {status:'not-applicable'};
 if(seasonSupply.has(base)){
  if(ctx.mode==='duos'||(ctx.clientBuild??cards?.getCard?.(source.cardId,false)?.clientBuild)!==260747)return {status:'not-applicable'};
  cards=currentSeasonRuntime().cards;
 }
 const fail=reason=>({status:'observation-boundary',reason});
 if(!endResourceSource(source,ctx,cards)||!Number.isSafeInteger(ctx.handMax)||ctx.handMax<1||!Array.isArray(ctx.hand))
  return fail('end-turn-resource-quantity-current-source-unbound');
 if(source.tags.SILENCED||source.tags.DORMANT)return {status:'bound',requested:0,available:0};
 if(['BG29_029','BG34_Giant_594'].includes(base)&&(!Number.isSafeInteger(ctx.tier)||ctx.tier<1||ctx.tier>7))
  return fail('end-turn-resource-quantity-tier-unobserved');
 const target=base==='BG35_123'?endTurnSpellTarget(ctx,cards):null,copiedSpell=target?.cardId??null;
 if(base==='BG35_123'&&!copiedSpell){
  if(target.status==='none')return {status:'bound',requested:0,available:0};
  return fail('last-tavern-spell-unobserved');
 }
 const api=sdk(cards),repeats=require('./end-turn-trinket').endTurnRepeats(ctx,id=>cards.getCard(id,false));
 if(!api.pinned||repeats.unknown.length)
  return fail('end-turn-resource-quantity-repeat-or-engine-unbound');
 const hook=api.mappings[source.cardId],requests=[],pools=[],oldAdd=api.handInventory.addCardsInHand,oldPick=api.random.pickRandom;
 try{
  api.handInventory.addCardsInHand=(_hero,_board,ids)=>{requests.push(...ids);return [];};
  api.random.pickRandom=pool=>{pools.push(pool.length);return pool[0];};
  hook.endOfTurn({cardId:source.cardId,entityId:source.id??source.entityId},{board:[],hero:{tavernTier:ctx.tier,hand:[],globalInfo:{...(copiedSpell?{LastTavernSpellCardId:copiedSpell}:{})}},
   gameState:{cardsData:projectionData(cards,ctx.mode,_reqDataPoolView().recruitPoolContext(ctx).lobbyTribes)}});
 }finally{api.handInventory.addCardsInHand=oldAdd;api.random.pickRandom=oldPick;}
 const moonsteel=base==='BG31_171';
 if(moonsteel&&(cards.getCard(source.cardId,false)?.text!=='在你的回合结束时，获取两张{1}/{1}的<b>磁力</b>卫星并提升此效果。'
  ||!requests.length||requests.some(id=>id!=='BG31_171t')))
  return fail('end-turn-moonsteel-native-primary-unbound');
 if(fixedSellemental&&!endSupply.sellementalRequest(requests,source.cardId))
  return fail('end-turn-sellemental-native-request-unbound');
 // The Traverser stops at a refused arrival. The quantity probe must not fire its child Battlecry.
 const quantity=base==='BG34_Giant_603'?statSpellEndCount(source):moonsteel?2
  :base==='BG37_Giant_307'&&requests.length===1?(source.cardId.endsWith('_G')?2:1):requests.length;
 if(quantity===null)return fail('end-turn-stat-spell-quantity-unobserved');
 if(quantity===0)return {status:'bound',requested:0,available:0};
 const requested=quantity*repeats.count;
 if(!Number.isSafeInteger(requested)||requested<1||requested>64||pools.some(n=>n===0))
  return fail('end-turn-resource-quantity-native-request-unbound');
 return {status:'bound',sourceEntityId:source.id??source.entityId,sourceCardId:source.cardId,
  requested,available:Math.min(requested,Math.max(0,ctx.handMax-ctx.hand.length)),repeatCount:repeats.count,
  scope:'fixed-SDK-primary-quantity-only',actualGainConfirmed:false,executionAuthority:false,
  ...(copiedSpell||fixedSellemental?{generatedCardId:copiedSpell??endSupply.sellementalCard}:{}),
  ...(['BG37_012','BG37_Giant_307'].includes(base)?{possibleCardIds:[...api.chromadrakeIds]}:base==='BG37_015'?{possibleCardIds:['BG37_890','BG37_891','BG37_892','BG37_893']}
   :base==='BG34_Giant_594'?{requiredTier:ctx.tier}:{}),
  unknown:[copiedSpell?'copied-spell-current-price-strength-and-lifetime':moonsteel?'satellite-quality-after-improvement':fixedSellemental?'product-current-stats':'generated-identity','arrival-callbacks-and-automatic-triples','actual-arrival-and-later-use']};
}
const recruitRuntimes=new WeakMap();
function sdk(source){
 const season=source?.cardCatalogIdentity?.rulesetId==='hsdata-260747-37.2.2' ||
  source?.mode!=='duos' && source?.clientBuild===260747;
 const engine=season?currentSeasonRuntime().engine:simMod().getEngine();
 const cached=recruitRuntimes.get(engine);
 if(cached)return cached;
 const packageName=season?'@firestone-hs/simulate-bgs-battle-season15':'@firestone-hs/simulate-bgs-battle';
 const dir=path.dirname(require.resolve(packageName+'/package.json',
  engine.baseDir?{paths:[path.join(engine.baseDir,'node_modules')]}:undefined));
 const runtime={engine,dir,pinned:(engine.version==='1.1.773'&&engine.refVersion==='3.0.218') ||
  (engine.version==='2.1.5'&&engine.refVersion==='3.0.223'),
  handArrival:require('../engine/adapters/engine-hand-arrival-adapter').load(dir),
  spellRepeat:require(path.join(dir,'dist/mechanics/tavern-spell-repeat')),
  spellDispatcher:require(path.join(dir,'dist/mechanics/cast-tavern-spell')),
  handInventory:require(path.join(dir,'dist/simulation/cards-in-hand')),
  auraHelpers:require(path.join(dir,'dist/simulation/add-minion-to-board')),
  auraRemoval:require(path.join(dir,'dist/simulation/remove-minion-from-board')),
  globalInfoHelpers:require(path.join(dir,'dist/simulation/global-info-helpers')),
  quest:require(path.join(dir,'dist/simulation/quest')),
  chromadrakeIds:require(path.join(dir,'dist/cards/impl/minion/chromadrake-pool')).chromadrakeCardIds,
  mappings:require(path.join(dir,'dist/cards/impl/_card-mappings')).cardMappings,
  sefin:require(path.join(dir,'dist/cards/impl/minion/apprentice-of-sefin')),
  bonusData:require(path.join(dir,'dist/cards/cards-data')),
  nativeDivineShield:require(path.join(dir,'dist/keywords/divine-shield')),
  deathrattleEffects:require(path.join(dir,'dist/simulation/deathrattle-effects')),
  buildFinalInput:require(path.join(dir,'dist/input-sanitation')).buildFinalInput,
  random:require(path.join(dir,'dist/services/utils')),
  utils:require(path.join(dir,'dist/utils')),
  magnetize:require(path.join(dir,'dist/simulation/magnetize')),
  globals:require(path.join(dir,'dist/mechanics/player-global-effects')),
  deity:require(path.join(dir,'dist/simulation/deity')),
  stats:require(path.join(dir,'dist/simulation/stats')),
  heroDamage:require(path.join(dir,'dist/simulation/damage-to-hero')),
  deaths:require(path.join(dir,'dist/simulation/attack')),
  reborn:require(path.join(dir,'dist/simulation/reborn')),
  blanchy:require(path.join(dir,'dist/cards/impl/minion/sinrunner-blanchy')),
  golden:require(path.join(dir,'dist/simulation/utils/golden')),
  recruitKeywords:require('../engine/adapters/engine-recruit-keyword-adapter').load(dir),
  recruitMagnetize:require('../engine/adapters/engine-recruit-magnetize-adapter').load(dir),
  recruitDiscard:require('../engine/adapters/engine-recruit-discard-adapter').load(dir),
  recruitBait:require('../engine/adapters/engine-current-bait-adapter').load(dir),
  gems:require(path.join(dir,'dist/simulation/blood-gems')),
  battlecries:require(path.join(dir,'dist/simulation/battlecries')),
  SharedState:require(path.join(dir,'dist/simulation/shared-state')).SharedState,
  spectator:require(path.join(dir,'dist/simulation/spectator/spectator')).noopSpectator};
 recruitRuntimes.set(engine,runtime);
 return runtime;
}
function projectionData(cards,mode=null,lobbyTribes=null){
 const api=sdk(cards);let cached=dataByCards.get(cards);
 if(api.engine.version==='2.1.5'){
  if(cached?.engine!==api.engine){
   cached={engine:api.engine};dataByCards.set(cards,cached);
  }
  const normalize=require('../data/race-alias').normalizeRace;
  const observedTribes=lobbyTribes?.map(race=>api.engine.Race[normalize(race)]);
  const validTribes=observedTribes?.every(Number.isInteger)?observedTribes.sort((a,b)=>a-b):undefined;
  const key=validTribes?.join(',')||'';
  if(!key&&cached.data)return cached.data;
  if(key&&cached.lobby?.key===key)return cached.lobby.data;
  const data=require('../engine/season15-pools').season15CardsData(api.engine,cards,{validTribes});
  data.currentClientBuild=260747;data.currentBattlegroundMode='solo';
  if(key)cached.lobby={key,data};else cached.data=data;
  return data;
 }
 if(cached?.engine!==api.engine){
  const service=typeof cards.getCards==='function'?cards:{getCard:cards.getCard.bind(cards),getCards:()=>
   Object.keys(catalogRecords).map(id=>cards.getCard(id,false)).filter(Boolean)};
  const data=new api.engine.CardsData(service,false);
  data.inititialize(undefined,[]);
  require('../engine/adapters/engine-volumizer-adapter').bindPools(data,cards,api.engine);
  cached={engine:api.engine,data};dataByCards.set(cards,cached);
 }
 if(mode!=='solo')return cached.data;
 if(!cached.solo){
  cached.solo=Object.create(cached.data);
  _reqDataPoolView().bindSoloTypedMinionPool(cached.solo);
 }
 return cached.solo;
}
function pickProjected(pool,random,{probabilityKnown=true}={}){
 if(pool.length>1){
  if(typeof random?.pick==='function'){
   const index=random.pick(pool.length,random.offset++);
   if(Number.isInteger(index)&&index>=0&&index<pool.length)return pool[index];
  }
  if(random?.choices&&random.offset<random.choices.length){
   const index=random.choices[random.offset++];if(Number.isInteger(index)&&index>=0&&index<pool.length)return pool[index];
  }
  const error=new Error(probabilityKnown?'sdk-end-turn-random-branch-unexpanded':'sdk-end-turn-admissible-branch-unexpanded');
  error.sdkBoundary=true;if(!probabilityKnown)error.probabilityKnown=false;
  if(random)error.choiceCount=pool.length;throw error;
 }
 return pool[0]??null;
}
function withCurrentAuraAmounts(api,source,hero,method,invoke){
 const base=source.cardId.replace(/_G$/,'');
 if(api.engine.version==='2.1.5'&&base==='BG35_341'&&method==='onSpawned'){
  const sentinel=require('./season15/sentinel-quality'),pair=sentinel.pair(source);
  if(pair.every(Number.isSafeInteger))return sentinel.currentAura(hero,pair,invoke);
 }
 if(!['BG34_Giant_686','BG34_502'].includes(base))return invoke();
 const pair=[1,2].map(n=>slotsMod.read(source,n).value);
 if(!pair.every(n=>Number.isSafeInteger(n)&&n>=0))
  throw Object.assign(new Error('native-board-aura-current-pair-unobserved'),{sdkBoundary:true});
 const sign=method==='onDespawned'?-1:1,old=api.globalInfoHelpers.updateElementalStatsBuff,
  pirateBefore=[hero.globalInfo.PirateAttackBuff,hero.globalInfo.PirateHealthBuff];
 api.globalInfoHelpers.updateElementalStatsBuff=(origin,board,owner,a,h,state)=>old(origin,board,owner,
  ...(origin.entityId===source.id?[sign*pair[0],sign*pair[1]]:[a,h]),state);
 try{
  const result=invoke();
  // Shore Marauder's Pirate axis is a direct global assignment in the SDK;
  // retain that operation and bind its two literals to the same current pair.
  if(base==='BG34_502')for(const [i,key]of ['PirateAttackBuff','PirateHealthBuff'].entries())
   hero.globalInfo[key]=pirateBefore[i]+sign*pair[i];
  return result;
 }finally{api.globalInfoHelpers.updateElementalStatsBuff=old;}
}
function pureCombatTriggerText(text){
 const body=String(text??'').replace(/<[^>]*>|\s/g,'');
 return /^(?:圣盾[。.]?)?在(?:战斗中|战斗阶段(?:中)?)[，,]/.test(body);
}
function withActiveCallbacks(api,board,invoke,cards){
 const restored=[],seen=new Set(),combatOnly=new Set(board.filter(e=>pureCombatTriggerText(cards.getCard(e.cardId,false)?.text)).map(e=>e.cardId));
 // Keep every body in its original position. Only its disabled trigger is
 // skipped; active copies of the same card still use the SDK implementation.
 for(const e of board)if(e.silenced===true||e.dormant===true||combatOnly.has(e.cardId)||/^(?:BG31_147|TB_BaconShop_HERO_52_Buddy)(?:_G)?$/.test(e.cardId)){
  const impl=api.mappings[e.cardId];if(!impl||seen.has(impl))continue;seen.add(impl);
  for(const hook of new Set(['onDespawned','onDespawnedEnchantment','onStatsChanged','onCardAddedToHand','playedBloodGemsOnMe','playedBloodGemsOnAny','onBeforeMagnetize','onAfterMagnetize','onDivineShieldUpdated','onRebornUpdated',
   'onTauntUpdated','onVenomousUpdated','onWindfuryUpdated','onStealthUpdated',...(combatOnly.has(e.cardId)?Object.keys(impl):[])])){
   const original=impl[hook];if(typeof original!=='function')continue;
   restored.push({impl,hook,original});
   impl[hook]=function(entity,...args){
    // These fixed keyword/stat listener texts explicitly limit gains to combat.
    // Only this recruit invocation is narrowed; native combat stays intact.
    if(entity.silenced===true||entity.dormant===true||combatOnly.has(entity.cardId)||/^(?:BG31_147|TB_BaconShop_HERO_52_Buddy)(?:_G)?$/.test(entity.cardId))return;
    return original.call(this,entity,...args);
   };
  }
 }
 try{return invoke();}finally{for(const {impl,hook,original}of restored)impl[hook]=original;}
}
// A recruit death shares native deathrattles, Reborn and aura removal, but
// Bob's offers are never an enemy board. Narrow only this detached invocation;
// the fixed combat processor and the existing sacrifice contract stay intact.
function invokeRecruitDeath(api,side,shop,gameState,cards,unpriced,draft,source,{portraitSources=[],portraitBeforeDeathrattle=false,originalHandCopies=null,replay=null}={}){
 const crawler=require('./season15/crypt-crawler-recruit'),crawlerBindings=new Map();
 for(const actor of side.board)if(crawler.IDS.has(actor.cardId)){
  const raw=draft.board.find(row=>row.id===actor.entityId&&row.cardId===actor.cardId),bound=crawler.binding(draft,raw,id=>cards.getCard(id,false));
  if(bound){actor.scriptDataNum1=bound.remaining;crawlerBindings.set(actor,bound);}
 }
 const load=name=>require(path.join(api.dir,'dist/simulation',name)),restores=[],
  replace=(owner,key,value)=>{const old=owner[key];owner[key]=value;restores.push(()=>{owner[key]=old;});},
  avenge=load('avenge'),minionDeath=load('minion-death'),summons=load('summon-when-space'),
  opponent={board:[],player:{...shop.player,hand:[],trinkets:[],heroPowers:[],questEntities:[],questRewardEntities:[],questRewards:[],secrets:[],globalInfo:{}}},
  oldOpponent=gameState.gameState.opponent,oldOpponentInitial=gameState.gameState.opponentInitial,
  report=(entity,hook)=>unpriced.add('recruit-death-phase-listener-unmodeled:'+entity.cardId+':'+hook),
  combatOnly=id=>{const text=String(cards.getCard(id,false)?.text??'').replace(/<[^>]*>/g,'');
   return pureCombatTriggerText(text)||/在战斗中|战斗期间|本场战斗|每场战斗|[Dd]uring combat|[Ii]n combat/.test(text);};
 const runic=require(path.join(api.dir,'dist/cards/impl/hero-power/runic-empowerment')),runicPowers=new Set(),mechgyverPowers=new Set();
 for(const hp of side.player.heroPowers||[])if(hp.cardId==='TB_BaconShop_HP_702'){
  const counters=_reqDataObservedCounters().observedScriptCounters(hp),
   remaining=counters.scriptDataNum1,buff=counters.scriptDataNum2;
  // Native info is deaths remaining, info2 the shared current buff. Bind both
  // observed slots so the SDK never supplies its missing-value 5/1 defaults.
  if(Number.isSafeInteger(remaining)&&remaining>0&&Number.isSafeInteger(buff)&&buff>0){
   hp.info=remaining;hp.info2=buff;runicPowers.add(hp);
  }
 }
 for(const hp of side.player.heroPowers||[])if(hp.cardId==='BG22_HERO_200p'){
  const remaining=_reqDataObservedCounters().observedScriptCounters(hp).scriptDataNum1;
  if(Number.isSafeInteger(remaining)&&remaining>=1&&remaining<=9){hp.info=remaining;mechgyverPowers.add(hp);}
  else unpriced.add('recruit-death-mechgyver-counter-unobserved:BG22_HERO_200p');
 }
 const hogCounters=new Set();
 for(const entity of side.board)if(/^BG31_332(?:_G)?$/.test(entity.cardId)){
  const raw=draft.board.find(e=>e.id===entity.entityId&&e.cardId===entity.cardId),
   remaining=_reqDataObservedCounters().observedScriptCounters(raw).scriptDataNum1;
  if(Number.isSafeInteger(remaining)&&remaining>=1&&remaining<=3){entity.abiityChargesLeft=remaining;hogCounters.add(entity);}
 }
 // Avenge belongs to combat, including its counter decrement. No recruit
 // death may unlock a future combat trigger by running the SDK counter here.
 replace(avenge,'updateAvengeCounters',()=>{});
 replace(avenge,'applyAvengeEffects',()=>[]);
 replace(summons,'handleSummonsWhenSpace',()=>false);
 const applySelf=api.auraHelpers.applyAurasToSelf,removeSelf=api.auraHelpers.removeAurasFromSelf,
  gnoll=e=>e.cardId==='BG25_013'||e.cardId==='BG25_013_G';
 replace(api.auraHelpers,'applyAurasToSelf',(entity,board,hero,state,attackAuras=true,...rest)=>{
  if(!gnoll(entity)||!attackAuras)return applySelf(entity,board,hero,state,attackAuras,...rest);
  const modify=api.stats.modifyStats,
   amount=(entity.cardId==='BG25_013_G'?2:1)*state.sharedState.deaths.filter(e=>e.friendly===entity.friendly).length;
  api.stats.modifyStats=(target,origin,attack,health,targetBoard,targetHero,nativeState,...tail)=>{
   if(target===entity&&origin===null&&attack===amount&&health===0&&targetBoard===board
    &&targetHero===hero&&nativeState===state&&tail[0]===false)return;
   return modify(target,origin,attack,health,targetBoard,targetHero,nativeState,...tail);
  };
  try{return applySelf(entity,board,hero,state,attackAuras,...rest);}finally{api.stats.modifyStats=modify;}
 });
 replace(api.auraHelpers,'removeAurasFromSelf',(entity,board,hero,state,attackAuras=true,...rest)=>{
  if(!gnoll(entity)||!attackAuras)return removeSelf(entity,board,hero,state,attackAuras,...rest);
  // Fixed removeSelf ends with two direct Gnoll subtractions, not modifyStats.
  // Keep each last pre-write value: adding the count back after Math.max would
  // lose the actual permanent amount when that subtraction clamps to zero.
  const fields=['attack','maxAttack'],saved=fields.map(key=>Object.getOwnPropertyDescriptor(entity,key)),
   values=Object.fromEntries(fields.map(key=>[key,entity[key]])),beforeFinal={...values};
  for(const [i,key]of fields.entries())Object.defineProperty(entity,key,{configurable:true,enumerable:saved[i].enumerable,
   get:()=>values[key],set:value=>{beforeFinal[key]=values[key];values[key]=value;}});
  try{return removeSelf(entity,board,hero,state,attackAuras,...rest);}
  finally{for(const [i,key]of fields.entries())Object.defineProperty(entity,key,{...saved[i],value:beforeFinal[key]});}
 });
 // Fixed orchestration hardcodes Gnoll's combat-only attack outside the card
 // mapping. Scope the stat interception to that dispatcher alone; Scarlet
 // Skull's real Deathrattle and every other native callback keep their gains.
 const deathEffects=load('deathrattle-effects'),whenever=deathEffects.applyWheneverMinionDiesEffect;
 replace(deathEffects,'applyWheneverMinionDiesEffect',(...args)=>{
  const board=args[2],hero=args[3],modify=api.stats.modifyStats,
   extraNormal=new Set(board.filter(e=>e.cardId==='BG25_013'&&e.additionalCards?.includes('BG26_tt_004')));
  api.stats.modifyStats=(target,origin,attack,health,targetBoard,targetHero,...rest)=>{
   if(origin===null&&health===0&&targetBoard===board&&targetHero===hero
    &&(target.cardId==='BG25_013'&&attack===1||target.cardId==='BG25_013_G'&&attack===2)){
    // The same dispatcher first grants an attached BG26_tt_004 its legal
    // +1 attack. For normal Gnoll that call has the same native signature.
    if(extraNormal.has(target))extraNormal.delete(target);else return;
   }
   return modify(target,origin,attack,health,targetBoard,targetHero,...rest);
  };
  try{return whenever(...args);}finally{api.stats.modifyStats=modify;}
 });
 // SDK hero-power/quest death dispatch includes combat-only hardcoded paths.
 // Their recruit semantics need a bound primary; preserve the death prefix.
 for(const key of ['onMinionDeadHeroPower','onMinionDeadQuest'])replace(minionDeath,key,(...args)=>{
  const hero=key==='onMinionDeadHeroPower'?args[1]:args[3];
  for(const entity of key==='onMinionDeadHeroPower'?hero.heroPowers||[]:[...(hero.questEntities||[]),...(hero.trinkets||[])]){
   const id=entity.cardId??entity.CardId;
   if(key==='onMinionDeadHeroPower'&&runicPowers.has(entity)){
    runic.applyRunicEmpowermentOnFriendlyDeath(entity,hero,args[2]);continue;
   }
   if(!combatOnly(id)&&(key==='onMinionDeadHeroPower'?['TB_BaconShop_HP_053','TB_BaconShop_HP_702'].includes(id)
    :['BG24_Quest_124','BG27_Quest_802','BG30_MagicItem_433','BG30_MagicItem_433t','BG30_MagicItem_981'].includes(id)))report({cardId:id},key);
  }
 });
 // A summoned attacker cannot launch a combat/Rally sequence in the tavern.
 replace(api.deaths,'simulateAttack',()=>null);
 replace(api.deity,'onFriendlyAberrationDied',()=>[]);
 const permanentAfterDeath=require('./recruit-death-growth'),spellQuality=_reqTavernCastParameters().deathrattleQuality;
 let nativeCallback=null,portraitGranted=false;
 function grantPortraitCards(){
  if(portraitGranted)return;
  portraitGranted=true;
  for(const portrait of portraitSources){
   const entity=side.player.trinkets.find(row=>row.entityId===portrait.entityId&&row.cardId===portrait.cardId);
   if(!entity)continue;
   const previous=nativeCallback;nativeCallback={entity,hook:'onAfterDeath'};
   try{api.handInventory.addCardsInHand(side.player,side.board,[portrait.productCardId],gameState);}
   finally{nativeCallback=previous;}
  }
 }
 if(portraitBeforeDeathrattle&&portraitSources.length){
  const traced=deathEffects.applyWheneverMinionDiesEffect;
  replace(deathEffects,'applyWheneverMinionDiesEffect',(...args)=>{
   if(args[0]===source&&args[3]===side.player)grantPortraitCards();
   return traced(...args);
  });
 }
 const seen=new Set();
 for(const impl of Object.values(api.mappings)){
  if(!impl||seen.has(impl))continue;seen.add(impl);
  for(const hook of ['onDeath','onAfterDeath','onAfterFriendlyMinionDeath','beforeReborn','rebornEffect','rebornSelfEffect',
   'beforeRebornSelfEffect','afterReborn','onOtherSpawned','onSpawned','onFriendlyMinionSummoned','onFriendlyMinionSummonedTrinket',
   'deathrattleEffect','deathrattleSpawn','onCardAddedToHand','onGlobalInfoUpdated']){
   if(hook==='onCardAddedToHand'&&!['BG31_332','BG31_332_G','BG36_109','BG36_109_G'].some(cid=>api.mappings[cid]===impl))continue;
   if(hook==='onGlobalInfoUpdated'&&!['BG35_342','BG35_342_G'].some(cid=>api.mappings[cid]===impl))continue;
   const original=impl[hook];if(typeof original!=='function')continue;
   replace(impl,hook,function(entity,...args){
    const previousCallback=nativeCallback;nativeCallback={entity,hook};
    try{
    if(entity.silenced===true||entity.dormant===true||combatOnly(entity.cardId))return hook==='deathrattleSpawn'?[]:undefined;
    if(hook==='onGlobalInfoUpdated'&&args[0].values.some(value=>value.type==='DeathrattlesTriggeredThisGame')
     &&!_reqDataHistorySelfScaling().currentPair(entity,cards)){
     unpriced.add('recruit-death-golem-current-pair-unobserved:'+entity.cardId+':'+entity.entityId);return;
    }
    if(hook==='onCardAddedToHand'&&/^BG31_332(?:_G)?$/.test(entity.cardId)&&!hogCounters.has(entity)){
     unpriced.add('recruit-death-hand-arrival-hog-counter-unobserved:'+entity.cardId);return;
    }
    if(hook==='onCardAddedToHand'&&/^BG36_109(?:_G)?$/.test(entity.cardId)){
     const input=args[0],raw=draft.board.find(e=>e.id===entity.entityId&&e.cardId===entity.cardId),
      pair=raw&&require('./resource-growth').sourceRule(raw,cards,draft.playerId,draft.board,true);
     if(!pair){unpriced.add('recruit-death-hand-arrival-deity-current-pair-unobserved:'+entity.cardId);return;}
     if(!require('./deity-state').deityReady(draft.deity)||draft.deity.playerId!==draft.playerId
      ||!api.deity.getDeitySecret(input.hero)){
      unpriced.add('recruit-death-hand-arrival-deity-unobserved:'+entity.cardId);return;
     }
     const buff=api.deity.buffYourDeity,lookup=api.deity.getOnBoardDeity;
     api.deity.buffYourDeity=(hero,board,origin,attack,health,...rest)=>buff(hero,board,origin,
      origin===entity?pair.attack:attack,origin===entity?pair.health:health,...rest);
     api.deity.getOnBoardDeity=(board,catalog)=>_reqEngineCurrentDeityAdapter().findCurrentOnBoardDeity(board,catalog,api.deity);
     try{return original.call(this,entity,...args);}finally{api.deity.buffYourDeity=buff;api.deity.getOnBoardDeity=lookup;}
    }
    if(hook==='onAfterFriendlyMinionDeath'&&entity.cardId==='BG22_HERO_200p'){
     if(!mechgyverPowers.has(entity))return;
     if(!(Number.isSafeInteger(draft.tier)&&draft.tier>=1)&&entity.info===1){
      const input=args[0],data=input.gameState.cardsData,pick=data.getRandomMinionForTribe;
      data.getRandomMinionForTribe=()=>{unpriced.add('recruit-death-mechgyver-tier-unobserved:BG22_HERO_200p');return null;};
      try{return original.call(this,entity,...args);}finally{data.getRandomMinionForTribe=pick;}
     }
    }
    if(hook==='afterReborn'&&['BG35_MagicItem_731','BG36_MagicItem_217'].includes(entity.cardId)){
     const raw=(draft.trinkets||[]).find(e=>(e.id??e.entityId)===entity.entityId&&e.cardId===entity.cardId);
     if(!(Number.isSafeInteger(raw?.tags?.TAG_SCRIPT_DATA_NUM_1)&&raw.tags.TAG_SCRIPT_DATA_NUM_1>=0)){
      unpriced.add('recruit-death-after-reborn-counter-unobserved:'+entity.cardId);return;
     }
     entity.scriptDataNum1=raw.tags.TAG_SCRIPT_DATA_NUM_1;
    }
    if(hook==='afterReborn'&&/^BG36_514(?:_G)?$/.test(entity.cardId)){
     const raw=draft.board.find(e=>e.id===entity.entityId&&e.cardId===entity.cardId),
      pair=raw?[1,2].map(n=>slotsMod.read(raw,n).value):[null,null];
     if(pair.every(n=>Number.isSafeInteger(n)&&n>=0)){
      const modify=api.stats.modifyStats;
      api.stats.modifyStats=(target,origin,attack,health,...tail)=>modify(target,origin,
       ...(target===entity&&origin===entity?pair:[attack,health]),...tail);
      try{return original.call(this,entity,...args);}finally{api.stats.modifyStats=modify;}
     }
    }
    if(hook==='onAfterDeath'&&permanentAfterDeath.IDS.has(entity.cardId)){
     const input=args[0],raw=draft.board.find(e=>e.id===entity.entityId&&e.cardId===entity.cardId),
      bound=permanentAfterDeath.binding(raw,draft,id=>cards.getCard(id,false));
     if(input.hero!==side.player||input.board!==side.board||!input.board.includes(entity)||!bound
      ||bound.owner!==draft.playerId){
      report(entity,hook);return;
     }
     // Keep native same-side deaths/BEAST (including ALL) filtering and call
     // count. Only replace its hardcoded pair with this source's current slots.
     const modify=api.stats.modifyStats;
     api.stats.modifyStats=(target,origin,attack,health,...tail)=>modify(target,origin,
      ...(target===entity&&origin===entity?bound.pair:[attack,health]),...tail);
     try{return original.call(this,entity,...args);}finally{api.stats.modifyStats=modify;}
    }
    if(hook==='onAfterDeath'&&crawler.IDS.has(entity.cardId)){
     const input=args[0];
     if(input.hero!==side.player||input.board!==side.board||!input.board.includes(entity))return;
     if(!crawlerBindings.has(entity)){report(entity,hook);return;}
     return original.call(this,entity,...args);
    }
    if(hook==='deathrattleEffect'&&spellQuality.IDS.has(entity.cardId)){
     const raw=draft.board.find(e=>e.id===entity.entityId&&e.cardId===entity.cardId),
      bound=spellQuality.binding(raw,draft.playerId,id=>cards.getCard(id,false));
     if(!bound){report(entity,hook);return;}
     // The SDK's combat fallback uses the printed amount when current slots
     // are absent or zero. Recruit comparison uses the actual observed slot.
     if(bound.amount===0)return;
     const previous=entity.scriptDataNum1;entity.scriptDataNum1=bound.amount;
     try{return original.call(this,entity,...args);}finally{entity.scriptDataNum1=previous;}
    }
    if(hook==='deathrattleSpawn'&&/^BG34_690(?:_G)?$/.test(entity.cardId)){
     const raw=draft.board.find(row=>row.id===entity.entityId&&row.cardId===entity.cardId),
      amount=raw&&permanentAfterDeath.plaguewalkerDeathAttack(raw,id=>cards.getCard(id,false));
     if(amount==null){
      unpriced.add('recruit-death-plaguewalker-current-amount-unobserved');return [];
     }
     // The pinned native hook uses the combat amount. Its own global aura
     // dispatcher still owns the affected board, held minions and new arrivals.
     const increase=api.globalInfoHelpers.increaseUndeadAttackBonus;
     api.globalInfoHelpers.increaseUndeadAttackBonus=(origin,board,hero,bonus,...rest)=>
      increase(origin,board,hero,origin===entity?amount:bonus,...rest);
     try{return original.call(this,entity,...args);}finally{api.globalInfoHelpers.increaseUndeadAttackBonus=increase;}
    }
    // After-death callbacks have no native recruit phase contract. Do not
    // publish a guessed effect; ordinary printed DR/Reborn still resolve.
    if(hook==='onDeath'||hook==='onAfterDeath'){report(entity,hook);return;}
    // Festergut's SDK creation is a base minion plus stitched additionalCards,
    // not an ordinary copy of that base. The fixed local cards do not carry
    // its construction pools. Keep the paid death prefix, then replan from
    // the actual separate summoned/held creations instead of inventing either.
    if(hook==='deathrattleSpawn'&&['BG25_HERO_100_Buddy','BG25_HERO_100_Buddy_G'].includes(entity.cardId)){
     unpriced.add('recruit-death-creation-components-and-arrival-unobserved:'+entity.cardId);
     return [];
    }
    return original.call(this,entity,...args);
    }catch(error){
     if(error.radioStarOriginalCopyCardId){
      unpriced.add('recruit-death-original-copy-definition-unobserved:'+error.radioStarOriginalCopyCardId);return [];
     }
     throw error;
    }finally{nativeCallback=previousCallback;}
   });
  }
 }
 // Feathermane's hand summon is combat-only and hardcoded in orchestration.
 const locked=[];for(const entity of side.player.hand)if(['BG27_014','BG27_014_G'].includes(entity.cardId)){
  locked.push([entity,entity.locked]);entity.locked=true;
 }
 // Native generators keep existing recruit arrival/automatic-triple handling.
 const add=api.handInventory.addCardsInHand;let depth=0;
 replace(api.handInventory,'addCardsInHand',(hero,board,requested,gs,...rest)=>{
  if(hero!==side.player)return add(hero,board,requested,gs,...rest);
  const generator=nativeCallback?.entity??source,
   generatorSource={entityId:generator.entityId??generator.id,cardId:generator.cardId};
  const arrive=requests=>{
   const batch=add(hero,board,requests,gs,...rest);
   for(const arrived of batch)arrived.recruitDeathGenerationSource={...generatorSource};
   return batch;
  };
  if(depth)return arrive(requested);
  const result=[];depth++;
  try{for(const request of requested){const batch=arrive([request]);result.push(...batch);
   for(const arrived of batch)if(hero.hand.some(e=>e.entityId===arrived.entityId)&&cards.getCard(arrived.cardId,false)?.type==='Minion'){
    const merged=_reqTripleReward().projectNativeHeldMerge(arrived,{board,hero,gameState:gs,
     source:generator,generationScope:'native-recruit-death-arrival'},draft,cards,api);
    if(!['modeled','not-triple'].includes(merged.status))unpriced.add('recruit-death-generated-merge-unmodeled:'+(merged.reasons?.[0]??merged.reason??arrived.cardId));
   }
  }}finally{depth--;}
  return result;
 });
 gameState.gameState.opponent=opponent;gameState.gameState.opponentInitial=structuredClone(opponent);
 try{withActiveCallbacks(api,side.board,()=>replay?replay(opponent)
  :api.deaths.processMinionDeath(side.board,side.player,opponent.board,opponent.player,gameState),cards);
  if(!portraitBeforeDeathrattle)grantPortraitCards();
  if(originalHandCopies?.count>0){
   const gen=side.board.find(e=>e.entityId===originalHandCopies.generatorEntityId&&e.cardId===originalHandCopies.generatorCardId)
    ??{entityId:originalHandCopies.generatorEntityId,cardId:originalHandCopies.generatorCardId};
   const previous=nativeCallback;nativeCallback={entity:gen,hook:'battlecry'};
   try{
    const batch=add(side.player,side.board,Array(originalHandCopies.count).fill(originalHandCopies.cardId),gameState);
    for(const arrived of batch)arrived.recruitDeathGenerationSource={entityId:gen.entityId,cardId:gen.cardId};
    for(const arrived of batch)if(side.player.hand.some(e=>e.entityId===arrived.entityId)&&cards.getCard(arrived.cardId,false)?.type==='Minion'){
     const merged=_reqTripleReward().projectNativeHeldMerge(arrived,{board:side.board,hero:side.player,gameState,
      source:gen,generationScope:'native-recruit-death-arrival'},draft,cards,api);
     if(!['modeled','not-triple'].includes(merged.status))
      unpriced.add('recruit-death-generated-merge-unmodeled:'+(merged.reasons?.[0]??merged.reason??arrived.cardId));
    }
   }finally{nativeCallback=previous;}
  }
  draft.heroPowers=(draft.heroPowers||[]).map(e=>{
   const hp=[...runicPowers].find(p=>(p.entityId??p.id)===(e.entityId??e.id));
   if(hp)return {...e,info:hp.info,info2:hp.info2,scriptDataNum1:hp.info,scriptDataNum2:hp.info2,
    tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:hp.info,TAG_SCRIPT_DATA_NUM_2:hp.info2}};
   const mechgyver=[...mechgyverPowers].find(p=>(p.entityId??p.id)===(e.entityId??e.id));
   return mechgyver?{...e,info:mechgyver.info,scriptDataNum1:mechgyver.info,
    tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:mechgyver.info}}:e;
  });
  if(opponent.board.length)unpriced.add('recruit-death-enemy-summons-excluded');
 }
 finally{
  gameState.gameState.opponent=oldOpponent;gameState.gameState.opponentInitial=oldOpponentInitial;
  for(const [entity,value]of locked)if(value===undefined)delete entity.locked;else entity.locked=value;
  for(const restore of restores.reverse())restore();
 }
}
function bindPeggyArrival(draft,entity,board,cards){
 const fail=reason=>{throw Object.assign(new Error(reason),{sdkBoundary:true});},
  raw=draft.board.find(e=>e.id===entity.entityId&&e.cardId===entity.cardId),c=cards.getCard(entity.cardId,false),
  frozen=catalogRecords[entity.cardId],plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
  pair=[1,2].map(n=>slotsMod.read(raw,n).value),
  rendered=c?.text?.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
 if(!raw||raw.tags.CONTROLLER!==draft.playerId||raw.tags.ZONE!=='PLAY'||raw.tags.CARDTYPE!=='MINION'
  ||c?.dbfId!==frozen?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||plain(c.text)!==plain(frozen.printed.templateText??frozen.printed.text)
  ||raw.tags.CARDTEXT!=null&&![c.text,rendered].some(t=>plain(raw.tags.CARDTEXT)===plain(t)))
  fail('sdk-current-peggy-arrival-source-unbound');
 if(!pair.every(n=>Number.isSafeInteger(n)&&n>=0))fail('sdk-current-peggy-arrival-amount-unobserved');
 const pirates=new Set();
 for(const target of board){
  const observed=draft.board.find(e=>e.id===target.entityId&&e.cardId===target.cardId),
   types=observed&&cerMod().read(observed,draft,id=>cards.getCard(id,false));
  if(!types)fail('sdk-current-arrival-recipient-types-unobserved');
  if(types.races.includes('PIRATE')||types.races.includes('ALL'))pirates.add(target.entityId);
 }
 return {cardId:entity.cardId,pair,repeats:entity.cardId.endsWith('_G')?2:1,pirates};
}
function recruitArrivalCallbacks(ctx){
 const api=sdk(ctx),rows=[...(ctx.board||[]),...(ctx.trinkets||[])].filter(e=>active(e)
  &&(typeof api.mappings[e.cardId]?.onCardAddedToHand==='function'||/^BG25_045(?:_G)?$/.test(e.cardId)));
 return {rows,identity:rows.some(e=>/^BG25_922(?:_G)?$/.test(e.cardId)),
  pirate:rows.some(e=>/^(?:BG32_234|BG35_MagicItem_713)(?:_G)?$/.test(e.cardId)),
  quest:(ctx.questEntities||[]).some(e=>(e.cardId??e.CardId)==='BG24_Quest_314')};
}
function bindIdentityArrival(draft,entity,input,cards){
 const fail=reason=>{throw Object.assign(new Error(reason),{sdkBoundary:true});},
  base=entity.cardId.replace(/_G$/,''),trinket=base==='BG35_MagicItem_713',
  raw=[...draft.board,...(draft.trinkets||[])].find(e=>e.id===entity.entityId&&e.cardId===entity.cardId),
  c=cards.getCard(entity.cardId,false),f=catalogRecords[entity.cardId],
  plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),count=base==='BG32_234'?4:trinket?2:0,
  amounts=Array.from({length:count},(_,i)=>slotsMod.read(raw,i+1).value),
  rendered=amounts.reduce((text,n,i)=>text?.replaceAll('{'+i+'}',String(n)),c?.text);
 if(!raw||raw.tags.CONTROLLER!==draft.playerId||raw.tags.ZONE!=='PLAY'
  ||raw.tags.CARDTYPE!==(trinket?'BATTLEGROUND_TRINKET':'MINION')||c?.dbfId!==f?.identity.dbfId
  ||c.type?.toUpperCase()!==f.printed.type||c.set!=='Battlegrounds'
  ||plain(c.text)!==plain(f.printed.templateText??f.printed.text)
  ||raw.tags.CARDTEXT!=null&&![c.text,rendered].some(t=>plain(t)===plain(raw.tags.CARDTEXT)))
  fail('sdk-current-identity-arrival-source-unbound');
 if(!trinket&&['SILENCED','DORMANT'].some(k=>_reqDataCurrentActivity().read(raw,k).value!==false))
  fail('sdk-current-identity-arrival-activity-unobserved');
 if(!amounts.every(n=>Number.isSafeInteger(n)&&n>=0))fail('sdk-current-identity-arrival-amount-unobserved');
 const added=input.addedCard;
 if(!added?.cardId&&added?.recruitSpellOnly!==true&&!added?.recruitMinionRace)fail('sdk-current-arrival-card-identity-unobserved');
 const addedCard=added.cardId?cards.getCard(added.cardId,false):null;
 if(added.cardId&&!addedCard)fail('sdk-current-arrival-card-definition-unbound');
 let addedIsPirate=added.recruitMinionRace==='PIRATE';
 if(base!=='BG25_922'&&addedCard?.type==='Minion'){
  const observed=draft.hand.find(e=>e.id===added.entityId&&e.cardId===added.cardId)??{
   id:added.entityId,cardId:added.cardId,enchantments:added.enchantments||[],
   tags:{CONTROLLER:draft.playerId,CARDTYPE:'MINION',ZONE:'HAND'}},
   types=cerMod().read(observed,draft,id=>cards.getCard(id,false));
  if(!types)fail('sdk-current-arrival-card-types-unobserved');
  addedIsPirate=types.races.includes('PIRATE')||types.races.includes('ALL');
 }
 const targets=new Map();
 for(const target of input.board){
  const observed=draft.board.find(e=>e.id===target.entityId&&e.cardId===target.cardId);
  if(!observed)fail('sdk-current-identity-arrival-recipient-unbound');
  if(base==='BG32_234'){
   const gold=require('./copy-eligibility').copyEligibility(observed,cards).golden;
   if(gold==null)fail('sdk-current-identity-arrival-recipient-form-unobserved');
   targets.set(target.entityId,amounts.slice(gold?2:0,gold?4:2));
  }else targets.set(target.entityId,trinket?amounts:entity.cardId.endsWith('_G')?[4,4]:[2,2]);
 }
 return {cardId:entity.cardId,addedIsPirate,targets};
}
function invokeTypedBattlecry(api,impl,unit,input,{ctx,cards,random,entryType=null}){
 if(require('./demon-bait-growth').BATTLECRY_IDS.has(unit.cardId))return impl.battlecry(unit,input);
 if(tbMod().shopBuffRules[unit.cardId]){
  if(!tbMod().shopBuffRules[unit.cardId].race)return impl.battlecry(unit,input);
  const rows=(ctx.shop||[]).filter(e=>cards.getCard(e.cardId,false)?.type==='Minion').map(e=>({entityId:e.id,
   types:cerMod().read(e,ctx,id=>cards.getCard(id,false))}));
  if(rows.some(r=>!r.types))throw Object.assign(new Error('sdk-tribal-shop-current-types-unbound'),{sdkBoundary:true});
  const oldTypes=api.utils.getEffectiveTribesForEntity;
  api.utils.getEffectiveTribesForEntity=(e,...args)=>{const row=rows.find(r=>r.entityId===e.entityId);
   return row?row.types.races.map(r=>api.utils.getRaceEnum(r)):oldTypes(e,...args);};
  try{return impl.battlecry(unit,input);}finally{api.utils.getEffectiveTribesForEntity=oldTypes;}
 }
 if(tbMod().splitTargetRules[unit.cardId]||tbMod().compositeTargetRules[unit.cardId])return impl.battlecry(unit,input);
 const observed=entryType?{...ctx,board:ctx.board.filter(e=>e.id!==unit.entityId)}:ctx,
  rule=tbMod().multiTypeRules[unit.cardId]??tbMod().boardTargetRules[unit.cardId]??tbMod().damagingNativeRules[unit.cardId]??tbMod().heroDamageRules[unit.cardId]??tbMod().purchaseRepeatRules[unit.cardId],cardFor=id=>cards.getCard(id,false),
  boundTypes=rule.races||rule.race||rule.keyword?observed.board.map(e=>require('./played-resource-growth').typeBinding(observed,e,cardFor)):null,
  rows=rule.races||rule.race||rule.keyword?boundTypes.some(t=>!t)?null:boundTypes:require('./tribal-primary-spells').recipients(observed,cardFor);
 if(rows&&entryType)rows.push({entityId:unit.entityId,cardId:unit.cardId,controller:ctx.playerId,zone:'board',
  races:entryType.races,modifier:entryType.modifier,before:{attack:unit.attack,health:unit.health},dormant:unit.dormant,silenced:unit.silenced});
 if((rule.races||rule.race||rule.keyword)&&rows){
  const oldTypes=api.utils.getEffectiveTribesForEntity;
  api.utils.getEffectiveTribesForEntity=(e,...args)=>{
   const row=rows.find(r=>r.entityId===e.entityId);return row?row.races.map(r=>api.utils.getRaceEnum(r)):oldTypes(e,...args);
  };
  try{return impl.battlecry(unit,input);}finally{api.utils.getEffectiveTribesForEntity=oldTypes;}
 }
 const choice=rows&&require('../data/tribal-selection').representativeSets(rows,{limit:rule.limit});
 if(!choice){const error=new Error('sdk-multitype-battlecry-current-roster-unbound');error.sdkBoundary=true;throw error;}
 return invokeEndTurn(api,{endOfTurn:(entity,args)=>impl.battlecry(entity,args)},unit,input,
  {cards,random,typeSelection:{...choice,rows}});
}
// The pinned SDK applies Sylvar's stats to each neighbor; the client also
// keeps one cumulative Surging enchantment on each actual recipient.
function applySylvarMark(target,source,attack,health){
 if(!attack&&!health)return;
 const marks=target.enchantments??[],previous=marks.find(m=>m.cardId==='BG32_235e');
 const mark=previous??{cardId:'BG32_235e',originEntityId:source.entityId,attachedEntityId:target.entityId,tagScriptDataNum1:0,tagScriptDataNum2:0};
 if(!previous)marks.push(mark);
 for(const [slot,gain] of [[1,attack],[2,health]]){
  if(!gain)continue;
  const field='tagScriptDataNum'+slot,key='TAG_SCRIPT_DATA_NUM_'+slot;
  const prior=mark[field]??mark.sourceTags?.[key];
  if(!Number.isFinite(prior))continue;
  mark[field]=prior+gain;
  mark.sourceTags={...mark.sourceTags,[key]:mark[field]};
 }
 mark.projectionOnly=true;
 target.enchantments=marks;
}

function invokeEndTurn(api,impl,unit,input,{nature=false,natureTypes=null,cards=null,primaryPair=null,excludeSelf=false,magnetic=false,magneticPairs=null,replayBattlecry=null,projectedMagnetizations=null,resourceFirstGems=false,typeSelection=null,random=null,sefinKeywords=0,coalesceNetherStats=false,mechNeighbours=null}={}){
 const blessing=api.mappings.BG28_845,oldCast=blessing.castTavernSpell,oldStats=api.stats.modifyStats;
 const oldMagnetize=api.magnetize.magnetizeToTarget,oldQuality=api.globals.updateVolumizerBuffs;
 const oldReplay=api.battlecries.triggerBattlecry;
 const oldMagnetizations=api.magnetize.getMagnetizations;
 const magneticRestores=[];let currentMagneticStats=null;
 if(projectedMagnetizations)api.magnetize.getMagnetizations=(entity,gs)=>oldMagnetizations(entity,gs)
  +(projectedMagnetizations.get(entity.entityId)||0);
 if(replayBattlecry)api.battlecries.triggerBattlecry=replayBattlecry;
 if(magnetic){
  const seen=new Set();
  for(const binding of magneticPairs?.values()||[]){
   const listener=api.mappings[binding.cardId],hook=binding.hook,key=listener;
   if(seen.has(key))continue;seen.add(key);
   const original=listener[hook];magneticRestores.push(()=>{listener[hook]=original;});
   listener[hook]=function(entity,context){
    const current=magneticPairs.get(entity.entityId);
    if(!current)return original.call(this,entity,context);
    if(current.kind==='donor'||current.kind==='coil'){
     if(current.kind==='coil'&&current.used){
      const error=new Error('sdk-magnetic-coil-next-improvement-unobserved:'+current.cardId);error.sdkBoundary=true;throw error;
     }
     const donor=context.magnetizedCard,attack=donor.attack,health=donor.health,result=original.call(this,entity,context);
     donor.attack+=current.attack-(donor.attack-attack);donor.health+=current.health-(donor.health-health);
     if(current.kind==='coil'){current.used=true;entity.scriptDataNum1=null;entity.scriptDataNum2=null;}
     return result;
    }
    const previous=currentMagneticStats,oldTribe=api.utils.hasCorrectTribe;currentMagneticStats={...current,entity};
    if(current.recipientIds)api.utils.hasCorrectTribe=(target,hero,tribe,...rest)=>
     hero===context.hero&&tribe===api.engine.Race.MECH?current.recipientIds.includes(target.entityId):oldTribe(target,hero,tribe,...rest);
    try{return original.call(this,entity,context);}finally{currentMagneticStats=previous;api.utils.hasCorrectTribe=oldTribe;}
   };
  }
  const magnetize=api.recruitMagnetize.magnetizeToTarget;
  // Reuse the client's already-bound enchantment relation; SDK 773 only
  // reads enchantmentDbfId while this frozen catalog carries tag 2787.
  api.magnetize.magnetizeToTarget=(targets,origin,donors,board,hero,otherBoard,otherHero,gs,...rest)=>{
   const originalCards=gs.allCards,adapted=Object.create(originalCards);
   if(donors.some(d=>!d||!(typeof d==='string'?originalCards.getCard(d,false):d)?.id)){
    const error=new Error('sdk-end-turn-magnetic-pool-unresolved');error.sdkBoundary=true;throw error;
   }
   // Preserve string donor IDs: the upstream count-scaling primary checks
   // their identity before applying its current global counter.
   adapted.getCard=(...args)=>{const c=originalCards.getCard(...args),mark=c?.enchantmentDbfId??c?.tags?.UNKNOWN_2787;
    return mark&&_reqMagneticEffects().magneticDefinition(c)?{...c,enchantmentDbfId:mark}:c;};
   const attachmentCounts=targets.map(target=>target.enchantments.length);
   gs.allCards=adapted;
   try{
    const result=magnetize(targets,origin,donors,board,hero,otherBoard,otherHero,gs,...rest);
    for(const [i,target]of targets.entries())for(let n=attachmentCounts[i];n<target.enchantments.length;n++)
     inheritedMagnetic.bindNativeTimedAttachment(target.enchantments[n],target.entityId,n,cards);
    return result;
   }
   finally{gs.allCards=originalCards;}
  };
  // SDK's combat helper only grows board Volumizers. The recruit text says
  // "wherever they are", including the already owned hand, before the copy.
  api.globals.updateVolumizerBuffs=(hero,board,attack,health,gs)=>{
   const heldBefore=hero.hand.slice();
   oldQuality(hero,board,attack,health,gs);
   for(const held of heldBefore)if(/^BG34_170t(?:2|3)?(?:_G)?$/.test(held.cardId))
    api.stats.modifyStats(held,hero,attack,health,board,hero,gs);
  };
 }
 const shop=new Set(input.otherBoard);
 // SDK 773's primary ignores input.target and calls pickRandom once. Fix the
 // target only during that primary, restoring randomness before its callbacks.
 if(nature)blessing.castTavernSpell=(cardId,cast)=>{
  const oldPick=api.random.pickRandom;
  api.random.pickRandom=(...args)=>{api.random.pickRandom=oldPick;return cast.target||oldPick(...args);};
  try{return natureTypes?_reqNatureBlessing().castWithCurrentTypes(cardId,cast,natureTypes,id=>cards.getCard(id,false))
   :oldCast(cardId,cast);}finally{api.random.pickRandom=oldPick;}
 };
 api.stats.modifyStats=(entity,source,attack,health,board,hero,...rest)=>{
  if(currentMagneticStats?.entity===source){attack=currentMagneticStats.attack;health=currentMagneticStats.health;}
  // Springy Spriggan's SDK helper includes itself despite "other Mechs".
  if(excludeSelf&&entity===unit&&source===unit)return;
  // Current client parameters can use another script slot. Keep the SDK's
  // recipient selection and secondary callbacks, including a literal zero.
  if(primaryPair&&source===unit){
   const count=projectedMagnetizations?api.magnetize.getMagnetizations(entity,input.gameState):1;
   [attack,health]=primaryPair.map(n=>n*count);
  }
  const result=shop.has(entity)?oldStats(entity,source,attack,health,[],input.otherHero,...rest)
   :oldStats(entity,source,attack,health,board,hero,...rest);
  if(source===unit&&(unit.cardId==='BG32_235'||unit.cardId==='BG32_235_G'))applySylvarMark(entity,unit,attack,health);
  return result;
 };
 const oldEndArrival=api.handInventory.addCardsInHand,oldEndGems=api.gems.playBloodGemsOn,oldSelect=api.utils.getMinionsOfDifferentTypes;
 const oldBonus=api.bonusData.validBonusKeywords,oldGrant=api.sefin.grantRandomBonusKeywords,
  oldShield=api.nativeDivineShield.updateDivineShield;
 if(sefinKeywords){
  const build=api.recruitKeywords.updateResilient?bonusKeywordsMod.SEASON15_BUILD:null,
   {GameTag}=require(require.resolve('@firestone-hs/reference-data',{paths:[api.dir]})),
   allowed=bonusKeywordsMod.keysForBuild(build).map(k=>k===bonusKeywordsMod.RESILIENT_TAG?api.bonusData.RESILIENT_KEYWORD:GameTag[k]);
  api.bonusData.validBonusKeywords=oldBonus.filter(k=>allowed.includes(k));
  api.nativeDivineShield.updateDivineShield=api.recruitKeywords.divineShield.updateDivineShield;
  let primaryCalls=0;
  const grant=(target,mult,...args)=>{
   if(target!==unit)return oldGrant(target,mult,...args);
   if(primaryCalls++)return;
   // Golden 773 calls this twice with mult=2. Its current client text grants
   // TWO total keywords. Nested callbacks retain their own native grants.
   api.sefin.grantRandomBonusKeywords=oldGrant;
   try{return oldGrant(target,sefinKeywords,...args);}finally{api.sefin.grantRandomBonusKeywords=grant;}
  };
  api.sefin.grantRandomBonusKeywords=grant;
 }
 if(typeSelection)api.utils.getMinionsOfDifferentTypes=(pool,...args)=>{
  const tea=typeSelection.currentTargetedTea;
  if(tea&&args[4]!==unit)return oldSelect(pool,...args);
  if(!tea)api.utils.getMinionsOfDifferentTypes=oldSelect;
  let index=0;
  if(tea){
   // Each native Tea selection consumes its choice only when that loop is
   // reached, after earlier primary effects and stat callbacks have run.
   if(tea.scenarioPicker)index=tea.scenarioPicker(typeSelection.sets.length);
  }else if(!typeSelection.countOnly&&typeSelection.sets.length>1){
   if(random?.choices&&random.offset<random.choices.length)index=random.choices[random.offset++];
   else{
    const error=new Error('sdk-end-turn-admissible-branch-unexpanded');error.sdkBoundary=true;error.probabilityKnown=false;
    if(random)error.choiceCount=typeSelection.sets.length;throw error;
   }
  }
  const chosen=tea?.selectionUnknown?typeSelection.sets[0].filter(id=>typeSelection.sets.every(set=>set.includes(id))):typeSelection.sets[index];
  if(!Number.isInteger(index)||!chosen){const error=new Error('sdk-end-turn-type-scenario-invalid');error.sdkBoundary=true;throw error;}
  const pick=api.random.pickRandom,shuffle=api.random.shuffleArray,types=api.utils.getEffectiveTribesForEntity;
  try{
   api.random.pickRandom=rows=>rows[0];api.random.shuffleArray=rows=>rows.slice();
   api.utils.getEffectiveTribesForEntity=e=>typeSelection.rows.find(row=>row.entityId===e.entityId)?.races.map(r=>api.utils.getRaceEnum(r));
   const result=oldSelect(pool.filter(e=>chosen.includes(e.entityId)),...args);
   const selected=result.map(e=>e.entityId);
   // Planned births use private string IDs alongside observed numeric IDs.
   // Numeric sorting cannot compare that mixed set; require exact membership
   // and multiplicity without changing the native recipient order.
   if(selected.length!==chosen.length||new Set(selected).size!==selected.length||selected.some(id=>!chosen.includes(id))){
    const error=new Error('sdk-end-turn-current-type-matching-mismatch');error.sdkBoundary=true;throw error;
   }
   if(tea)tea.calls++;
   return result;
  }finally{api.random.pickRandom=pick;api.random.shuffleArray=shuffle;api.utils.getEffectiveTribesForEntity=types;}
 };
 let deferredGems=null,primaryArrival=false;
 if(resourceFirstGems){
  api.gems.playBloodGemsOn=(...args)=>{
   if(!deferredGems&&!primaryArrival&&args[0]===unit){deferredGems=args;return;}
   return oldEndGems(...args);
  };
  api.handInventory.addCardsInHand=(...args)=>{
   if(!deferredGems||primaryArrival)return oldEndArrival(...args);
   // The frozen client says acquire, THEN play on self. SDK773 reverses
   // those two operations. Keep both native operations and their callbacks.
   primaryArrival=true;const result=oldEndArrival(...args),gems=deferredGems;deferredGems=null;
   oldEndGems(...gems);return result;
  };
 }
 const smugglerHooks=coalesceNetherStats?[...new Set(['BG34_Giant_064','BG34_Giant_064_G'].map(id=>api.mappings[id]))]
  .map(listener=>[listener,listener.onStatsChanged]):[];
 const originalTribe=api.utils.hasCorrectTribe;
 if(mechNeighbours)api.utils.hasCorrectTribe=(target,hero,race,...rest)=>
  hero===input.hero&&race===api.engine.Race.MECH&&mechNeighbours.has(target.entityId)
   ?mechNeighbours.get(target.entityId):originalTribe(target,hero,race,...rest);
 // Consecutive Nether Drake applications update the same attachment. The
 // client dispatches this listener once when it publishes their combined ATK.
 for(const [listener]of smugglerHooks)listener.onStatsChanged=()=>{};
 try{
  const result=impl.endOfTurn(unit,input);
  if(deferredGems){const error=new Error('sdk-bongo-primary-arrival-order-unbound');error.sdkBoundary=true;throw error;}
  return result;
 }finally{
  if(mechNeighbours)api.utils.hasCorrectTribe=originalTribe;
  for(const [listener,handler]of smugglerHooks)listener.onStatsChanged=handler;
  api.bonusData.validBonusKeywords=oldBonus;api.sefin.grantRandomBonusKeywords=oldGrant;
  api.nativeDivineShield.updateDivineShield=oldShield;
  api.utils.getMinionsOfDifferentTypes=oldSelect;
  api.handInventory.addCardsInHand=oldEndArrival;api.gems.playBloodGemsOn=oldEndGems;
  blessing.castTavernSpell=oldCast;api.stats.modifyStats=oldStats;
  api.magnetize.magnetizeToTarget=oldMagnetize;api.globals.updateVolumizerBuffs=oldQuality;
  api.battlecries.triggerBattlecry=oldReplay;
  api.magnetize.getMagnetizations=oldMagnetizations;
  for(const restore of magneticRestores.reverse())restore();
 }
}
function bindBattlecryCallbacks(draft,cards){
 const sources=[...draft.board,...draft.hand.filter(heldBattlecryCallback),...(draft.trinkets||[])]
  .filter(e=>callbackIds.has(e.cardId)&&active(e)),bound=[],unknownSources=[];
 for(const s of sources){
  const c=cards.getCard(s.cardId,false),f=catalogRecords[s.cardId],history=historyCallbackIds.has(s.cardId),
   unknown=reason=>unknownSources.push({entityId:s.id,cardId:s.cardId,reason:reason+':'+s.cardId+':'+s.id});
  if(c?.id!==s.cardId||c.dbfId!==f?.identity.dbfId||c.set!=='Battlegrounds'||c.text!==(f.printed.templateText??f.printed.text)){
   if(history){unknown('sdk-battlecry-definition-unbound');continue;}
   return {status:'observation-boundary',reason:'sdk-battlecry-definition-unbound'};
  }
  if(history){
   if(!srcMod().stamp(draft)
    ||(!require('../data/current-visible-state').visible(s,{zones:['PLAY','HAND']})
      &&!_reqMinionCopy().historyCopySource(s,draft.playerId)
      &&!_reqDataHistorySelfScaling().generatedSource(s,draft.playerId,cards))||s.tags.CONTROLLER!==draft.playerId){
    unknown('sdk-battlecry-history-current-source-unbound');continue;
   }
   if(['SILENCED','DORMANT'].some(k=>_reqDataCurrentActivity().read(s,k).value!==false)){
    unknown('sdk-battlecry-history-current-activity-unobserved');continue;
   }
   const pair=_reqDataHistorySelfScaling().currentPair(s,cards);
   if(pair===null){unknown('sdk-battlecry-history-current-pair-unobserved');continue;}
   bound.push({...s,pair});continue;
  }
  const pair=['BGS_041','TB_BaconUps_109','BG36_MagicItem_203'].includes(s.cardId)
   ?[s.tags.TAG_SCRIPT_DATA_NUM_1,s.tags.TAG_SCRIPT_DATA_NUM_2]:null;
  if(pair&&!pair.every(n=>Number.isSafeInteger(n)&&n>=0))
   return {status:'observation-boundary',reason:'sdk-battlecry-current-pair-unobserved'};
  bound.push({...s,pair});
 }
 return {status:'modeled',sources:bound,unknownSources};
}
function invokeBattlecryCallbacks(api,input,gameState,bound,count,historyDispatch=null){
 const side=input.playerBoard,callbacks=bound.map(s=>({source:s,entity:[...side.board,...side.player.hand,...side.player.trinkets]
  .find(e=>e.entityId===s.id&&e.cardId===s.cardId)}));
 if(callbacks.some(c=>!c.entity)){const error=new Error('sdk-battlecry-source-missing');error.sdkBoundary=true;throw error;}
 const oldStats=api.stats.modifyStats,historyBefore=historyDispatch?side.player.globalInfo.BattlecriesTriggeredThisGame:null;
 try{for(let i=0;i<count;i++){for(const {source:s,entity:e}of callbacks){
  const oldCount=side.player.globalInfo.BattlecriesTriggeredThisGame;
  if(historyCallbackIds.has(s.cardId)){
   // This SDK hook consumes a delta, so no unseen historical total or old
   // aura is needed. Keep the current body and publish no invented counter.
   const before={attack:e.attack,health:e.health,maxHealth:e.maxHealth},old=Number.isSafeInteger(oldCount)?oldCount:0;
   api.mappings[s.cardId].onGlobalInfoUpdated(e,{board:side.board,hero:side.player,
    values:[{type:'BattlecriesTriggeredThisGame',oldValue:old,newValue:old+1}],gameState});
   // Client-bound per-trigger amounts, including zero, outrank SDK constants.
   if(e.attack-before.attack!==s.pair[0])e.attack=before.attack+s.pair[0];
   if(e.health-before.health!==s.pair[1])e.health=before.health+s.pair[1];
   e.maxAttack=e.attack;e.maxHealth=before.maxHealth+s.pair[1];continue;
  }
  api.stats.modifyStats=(target,origin,a,h,...rest)=>target.dormant?undefined:
   oldStats(target,origin,...(origin===e&&s.pair?s.pair:[a,h]),...rest);
  // The frozen current adapter owns Cliffdiver's event delta. Bare/older
  // callers retain the previous one-notification compensation.
  const selected=gameState.allCards?.cardsSource,
   currentCliff=selected?.immutable===true&&selected.sha256==='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299';
  if(/^BG31_142(?:_G)?$/.test(s.cardId)&&!currentCliff)side.player.globalInfo.BattlecriesTriggeredThisGame=1;
  try{api.mappings[s.cardId].onBattlecryTriggered(e,{board:side.board,hero:side.player,
   otherBoard:input.opponentBoard.board,otherHero:input.opponentBoard.player,gameState});}
  finally{side.player.globalInfo.BattlecriesTriggeredThisGame=oldCount;}
 }
  if(historyDispatch){
   // Current intrinsic history sources already received their bound delta
   // above (including held copies). Keep that owner while the original SDK
   // notification advances the observed global counter exactly once.
   const originals=new Map();
   for(const entity of [...side.board,...side.player.hand])if(historyCallbackIds.has(entity.cardId)&&!originals.has(entity.cardId)){
    originals.set(entity.cardId,api.mappings[entity.cardId]);
    api.mappings[entity.cardId]={...api.mappings[entity.cardId],onGlobalInfoUpdated:()=>{}};
   }
   api.stats.modifyStats=oldStats;
   try{api.globals.incrementBattlecriesTriggeredThisGame(side.player,side.board,gameState);}
   finally{for(const [cardId,impl]of originals)api.mappings[cardId]=impl;}
  }
 }
 if(historyDispatch)Object.assign(historyDispatch,{counter:'BattlecriesTriggeredThisGame',before:historyBefore,
  after:side.player.globalInfo.BattlecriesTriggeredThisGame,
  delta:side.player.globalInfo.BattlecriesTriggeredThisGame-historyBefore,basis:'fixed-SDK-increment-notification'});
 }finally{api.stats.modifyStats=oldStats;}
}
function projectSurgingScales(draft,spell,{cards,targetId,random=null}={}){
 const sourceId=spell?.id??spell?.entityId,sourceCardId=spell?.cardId,
  spec=require('../data/effects').HAND_KNOWN_SPELL_BINDINGS[sourceCardId],castReplays=spec?.kind==='surging-scales'?spec.replays:null,
  definition=cards?.getCard?.(sourceCardId,false),fixed=catalogRecords[sourceCardId],
  target=draft.board.find(entity=>entity.id===targetId),targetCard=target&&cards?.getCard?.(target.cardId,false),
  current=require('../data/current-visible-state'),activity=_reqDataCurrentActivity();
 if(!castReplays||!srcMod().stamp(draft)||cards?.cardsSource?.immutable!==true
  ||definition?.id!==sourceCardId||definition.dbfId!==fixed.identity.dbfId||definition.type!=='Spell'
  ||definition.set!=='Battlegrounds'||definition.cost!==0||definition.spellSchool!=='SPELLCRAFT'
  ||definition.text!==fixed.printed.templateText||[spell.cardText,spell.tags?.CARDTEXT].some(text=>text!=null&&text!==definition.text)
  ||!current.visible(spell,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})
  ||spell.tags.CONTROLLER!==draft.playerId||spell.tags.COST!==0||!current.currentTag(spell,'COST')
  ||draft.hand.some(entity=>entity.id===sourceId)||!target||!current.visible(target,{zones:['PLAY']})
  ||target.tags.CONTROLLER!==draft.playerId||activity.read(target,'SILENCED').value!==false
  ||activity.read(target,'DORMANT').value!==false||!targetCard?.mechanics?.includes('BATTLECRY'))
  return {status:'observation-boundary',reason:'surging-scales-current-source-or-target-unbound'};
 const working={...draft,...ssMod().makeSearchState(draft,{shareLiveObservations:true}),
   transitionEvents:(draft.transitionEvents||[]).slice()},boundSpell=spell.id===sourceId?spell:{...spell,id:sourceId},
  projected=project(working,boundSpell,{cards,projectedOrder:true,random,endBattlecryTargets:[targetId],surgingScalesTarget:targetId});
 if(projected.status!=='modeled')return projected;
 const firings=projected.events.filter(e=>e.trigger==='sdk-end-turn-battlecry'&&e.sourceEntityId===sourceId
  &&e.battlecryEntityId===targetId&&e.battlecryCardId===target.cardId);
 if(firings.length!==castReplays)return {status:'observation-boundary',reason:'surging-scales-nested-firing-count-unbound'};
 Object.assign(draft,working);
 return {...projected,nextState:draft,implementation:'fixed-firestone-sdk/SurgingScales.castTavernSpell+shared-battlecry-replay',
  surgingScales:{sourceEntityId:sourceId,sourceCardId,targetEntityId:targetId,
  targetCardId:target.cardId,castReplays,counts:firings.map(e=>e.count),consumed:firings.flatMap(e=>e.consumed),
  firingCount:firings.reduce((n,e)=>n+e.count,0),actualGainConfirmed:false}};
}
function project(draft,source,{cards,projectedOrder=false,random=null,battlecry=null,primaryBattlecry=null,primaryResourceBattlecry=null,primaryRally=null,primaryBait=null,primarySacrifice=null,primaryRecruitDeath=null,primaryHeroDamage=null,primaryStats=null,primaryStatSequence=null,primaryGem=null,primaryGeneratedGems=null,primaryUndeadAttack=null,primaryTavernSpell=null,primaryKeyword=null,primaryGolden=null,primaryTriple=null,primaryRemoval=null,primaryBoardEntry=null,primaryWarbandChange=false,primaryGoldenPlay=null,primaryGoldSpend=null,primaryElementalPlay=null,primaryDiscard=null,primaryAura=null,primaryDeity=null,primaryConsume=false,primaryArrivals=null,consumeBattlecry=null,consumePayment=null,consumePayments=null,consumeStatueOrder=null,endBattlecryTargets=null,surgingScalesTarget=null,primaryHandCards=null,primaryHandCardsGenerationScope='native-recruit-end-arrival',observedHandArrival=null,spellCast=null,primaryEndOnly=false,startReplay=false,coalesceNetherStats=false}={}){
 // Some recruit callers pass only a getCard function wrapped as a service.
 // Use the full local service for the observed solo game, including its pools.
 if(draft.mode==='solo' && (draft.clientBuild??draft.game?.clientBuild)===260747 && !cards?.cardCatalogIdentity){
  cards=currentSeasonRuntime().cards;
 }
 if(!cards||typeof cards.getCard!=='function')return {status:'observation-boundary',reason:'sdk-cards-service-unbound'};
 const endTrinketResources=primaryHandCards&&require('./end-turn-trinket-resources'),
  cycloneScope=primaryHandCards&&primaryHandCardsGenerationScope===endTrinketResources.CYCLONE_END_ARRIVAL,
  cyclone=cycloneScope&&endTrinketResources.bindCycloneArrival(
   (draft.trinkets||[]).find(e=>e.id===source.id&&e.cardId===source.cardId),draft.playerId,id=>cards.getCard(id,false));
 if(cycloneScope&&(!cyclone||primaryHandCards.length!==1||primaryHandCards[0]!==cyclone.cardId))
  return {status:'observation-boundary',reason:'sdk-cyclone-portrait-current-arrival-unbound'};
 if(primaryStatSequence){
  if(primaryStats||primaryKeyword||!Array.isArray(primaryStatSequence)||!primaryStatSequence.length||primaryStatSequence.length>128
   ||primaryStatSequence.some(e=>!e||!['BOARD','SHOP','HAND'].includes(e.targetZone)||e.mode!=null&&e.mode!=='add'
    ||![e.attack,e.health].every(n=>Number.isSafeInteger(n)&&n>=0)))
   return {status:'observation-boundary',reason:'sdk-current-stat-sequence-unbound'};
  primaryStats=primaryStatSequence[0];
 }
 let undeadAttackDelta=0,primaryGemPrimary=null,primaryGemRootApplied=false,primaryGemBoundary=null;
 const generatedGemPrefixOmissions=[],generatedGemPrefixReason='generated-blood-gem-random-target-unobserved';
 const hasPrimary=[battlecry,primaryBattlecry,primaryResourceBattlecry,primaryRally,primaryBait,primarySacrifice,primaryRecruitDeath,primaryHeroDamage,primaryStats,primaryGem,primaryGeneratedGems,primaryUndeadAttack,primaryTavernSpell,primaryKeyword,primaryGolden,primaryTriple,primaryRemoval,primaryBoardEntry,primaryWarbandChange,primaryGoldenPlay,primaryGoldSpend,primaryElementalPlay,primaryDiscard,primaryAura,primaryDeity,primaryConsume,primaryArrivals,consumeBattlecry,endBattlecryTargets,primaryHandCards,spellCast].some(Boolean),
  giftSelf=!hasPrimary&&_reqCardPlayedGift().endTurnCandidate(source),replayEnd=giftSelf||endBattlecryTargets!==null,
  replayDeathrattle=primaryTavernSpell?.mode==='recruit-deathrattle-replay',
  recruitDeathEffects=primaryBait||primarySacrifice||primaryRecruitDeath||replayDeathrattle;
 if(!hasPrimary&&!supports(source,cards))return {status:'not-applicable'};
 const oneCostSpellEnd=!hasPrimary&&oneCostSpellIds.has(source.cardId),
  oneCostSpells=oneCostSpellEnd&&oneCostSpellSource(source,id=>cards.getCard(id,false),draft.playerId);
 if(oneCostSpellEnd&&!oneCostSpells)
  return {status:'observation-boundary',reason:'end-turn-one-cost-spell-source-unbound'};
 const giftBinding=giftSelf&&_reqCardPlayedGift().inspect(source,draft.playerId,id=>cards.getCard(id,false),{family:'end-turn-battlecry-gift'});
 if(giftSelf&&!giftBinding)return {status:'observation-boundary',reason:'end-turn-battlecry-gift-current-attachment-unbound'};
 if(!hasPrimary&&_reqSpellSiphon().endTurnStatsCandidate(source)){
  const gift=_reqSpellSiphon().currentEndTurnStats(source,draft.playerId,id=>cards.getCard(id,false));
  if(!gift)return {status:'observation-boundary',reason:'end-turn-stat-gift-current-attachment-unbound'};
  if(typeof sdk(cards).mappings[source.cardId]?.endOfTurn==='function')
   return {status:'observation-boundary',reason:'end-turn-natural-and-gift-order-unobserved'};
  const r=project(draft,source,{cards,projectedOrder,random,primaryStats:{mode:'add',targetZone:'BOARD',targetId:source.id,
   attack:gift.attack,health:gift.health}});
  return {...r,...(r.status==='modeled'?{giftProof:gift}: {})};
 }
 const api=sdk(cards),keywordBuild=api.recruitKeywords.updateResilient?bonusKeywordsMod.SEASON15_BUILD:null;
 const fixedEndSpell=!hasPrimary&&keywordBuild===260747&&draft.mode==='solo'?seasonEndTurnSpell(source):null;
 const endStaff=fixedEndSpell==='BG28_886';
 const timewarpedAlleycat=!hasPrimary&&keywordBuild===260747&&/^BG34_Giant_009(?:_G)?$/.test(source.cardId);
 const battlecryBoardProduct=primaryBattlecry&&keywordBuild===260747&&draft.mode==='solo'
  ?tbMod().alleycatTokens[source.cardId]:null;
 let mechNeighbours=null,sanctifyPair=null;
 if(fixedEndSpell==='BG36_624'){
  const board=projectedOrder?draft.board:draft.board.slice().sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
  const i=board.findIndex(e=>e.id===source.id);
  mechNeighbours=new Map();
  for(const neighbour of [board[i-1],board[i+1]].filter(Boolean)){
   const types=cerMod().read(neighbour,draft,id=>cards.getCard(id,false));
   if(!types)return {status:'observation-boundary',reason:'end-turn-repair-job-adjacent-type-unobserved'};
   mechNeighbours.set(neighbour.id,types.races.some(race=>race==='MECH'||race==='ALL'));
  }
 }
 if(fixedEndSpell==='BG33_817'||spellCast && ['BG37_173','BG37_173_G'].includes(source.cardId)){
  if(draft.board.some(e=>!bonusKeywordsMod.knowledge(e,keywordBuild).divineShield))
   return {status:'observation-boundary',reason:'end-turn-sanctify-current-shield-unobserved'};
  const printed=cards.getCard('BG33_817',false).scriptNums;
  const globals=giMod().select(draft)??{};
  sanctifyPair=[printed[0]+(globals.TavernSpellAttackBuff??0),printed[1]+(globals.TavernSpellHealthBuff??0)];
 }
 if(!hasPrimary&&isRoach(source)&&(draft.mode!=='solo'||api.engine.version!=='2.1.5'||!active(source)
  ||source.tags?.CONTROLLER!==draft.playerId||source.tags.ZONE!=='PLAY'||source.tags.CARDTYPE!=='MINION'
  ||!Number.isSafeInteger(draft.tier)||draft.tier<1||draft.tier>7))
  return {status:'observation-boundary',reason:'roach-current-source-or-tavern-tier-unobserved'};
 const bloodfin=!hasPrimary&&bloodfinScholar.supports(source,cards)?bloodfinScholar.bind(draft,source,cards,api.mappings,
  target=>cerMod().read(target,{...draft,clientBuild:cards.getCard(source.cardId,false).clientBuild},id=>cards.getCard(id,false))?.races):null;
 if(bloodfin&&bloodfin.status!=='bound')return bloodfin;
 const gemShopTarget=primaryGem?.targetZone==='SHOP';
 if(primaryGem&&(!require('../data/blood-gem-family').definitionBound(cards.getCard(source.cardId,false))
  ||source.tags?.CONTROLLER!==draft.playerId||source.tags.ZONE!=='HAND'||!['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)
  ||primaryGem.currentTribes!==null&&!Array.isArray(primaryGem.currentTribes)
  ||!['attack','health'].every(k=>Number.isSafeInteger(primaryGem.handPair?.[k])&&primaryGem.handPair[k]>=0)
  ||!(gemShopTarget?draft.shop:draft.board).some(e=>e.id===primaryGem.targetId)))
  return {status:'observation-boundary',reason:'sdk-held-blood-gem-current-primary-unbound'};
 const gemTargets=primaryGeneratedGems?.targetIds??(primaryGeneratedGems?[primaryGeneratedGems.targetId]:[]);
 if(primaryGeneratedGems&&(source.tags?.CONTROLLER!==draft.playerId
  ||!(source.tags.ZONE==='PLAY'&&source.tags.CARDTYPE==='MINION'&&draft.board.some(e=>e.id===source.id&&e.cardId===source.cardId)
   ||source.tags.ZONE==='HAND'&&['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)&&Number.isSafeInteger(source.id)&&source.id>0)
  ||!Number.isSafeInteger(primaryGeneratedGems.count)||primaryGeneratedGems.count<=0
  ||!['attack','health'].every(k=>Number.isSafeInteger(primaryGeneratedGems.gemStats?.[k])&&primaryGeneratedGems.gemStats[k]>=0
   &&primaryGeneratedGems.gemStats[k]===draft.bloodGemStats?.[k])
  ||!gemTargets.length||!gemTargets.every(id=>draft.board.some(e=>e.id===id&&e.tags?.CONTROLLER===draft.playerId
   &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'))))
  return {status:'observation-boundary',reason:'sdk-generated-blood-gems-current-primary-unbound'};
 const splitStats=!hasPrimary&&/^BG32_331(?:_G)?$/.test(source.cardId);
 if(splitStats){
  const c=cards.getCard(source.cardId,false),f=catalogRecords[source.cardId];
  if(c?.dbfId!==f?.identity.dbfId||c.text!==f?.printed.templateText
   ||[source.tags?.CARDTEXT,source.cardText].some(text=>text!=null&&text!==c.text))
   return {status:'observation-boundary',reason:'sdk-end-turn-board-hand-source-unbound'};
 }
 const sefin=!hasPrimary&&/^BG32_332(?:_G)?$/.test(source.cardId),
  sefinPair=sefin?[1,2].map(n=>slotsMod.read(source,n).value):null;
 if(sefin){
  const c=cards.getCard(source.cardId,false),f=(_reqDataSeasonCardData().seasonCardData(c?.clientBuild)?.catalog.records??catalogRecords)[source.cardId],
   knowledge=bonusKeywordsMod.knowledge(source,keywordBuild),
   countable=Object.keys(knowledge).filter(k=>k!=='poisonous'&&(!keywordBuild||k!=='stealth'));
  if(c?.dbfId!==f?.identity.dbfId||c.text!==(f?.printed.templateText??f?.printed.text)
   ||!sefinPair.every(n=>Number.isSafeInteger(n)&&n>=0)||countable.some(k=>!knowledge[k])
   ||source.tags?.CARDTEXT!=null&&![c.text,c.text.replaceAll('{0}',String(sefinPair[0])).replaceAll('{1}',String(sefinPair[1]))].includes(source.tags.CARDTEXT)
   ||api.recruitKeywords.status!=='bound')return {status:'observation-boundary',reason:'sdk-sefin-current-stats-or-keywords-unobserved'};
 }
 const seasonalGrowth=!hasPrimary&&api.engine.version==='2.1.5'&&seasonGrowth.has(source.cardId.replace(/_G$/,''));
 const musician=seasonalGrowth&&source.cardId.startsWith('BG37_318');
 const nalaa=seasonalGrowth&&timewarpGrowth.isNalaa(source.cardId);
 const seasonalPair=seasonalGrowth?[1,2].map(n=>slotsMod.read(source,n).value):null;
 const tichondrius=seasonalGrowth&&tichondriusIds.has(source.cardId);
 if(seasonalGrowth&&(!seasonalPair.every(n=>Number.isSafeInteger(n)&&n>=0)
  ||tichondrius&&(seasonalPair[0]===0||seasonalPair[0]!==seasonalPair[1])))
  return {status:'observation-boundary',reason:'season15-end-turn-source-pair-unobserved'};
 let typeSelection=null;
 if(musician||nalaa||!hasPrimary&&typeEndSources.has(source.cardId)||spellCast?.currentEachType||spellCast?.currentTargetedTea){
  const c=cards.getCard(source.cardId,false),f=(_reqDataSeasonCardData().seasonCardData(c?.clientBuild)?.catalog.records??catalogRecords)[source.cardId],
   rows=require('./tribal-primary-spells').recipients(draft,cid=>cards.getCard(cid,false));
  if(c?.dbfId!==f?.identity.dbfId||c.text!==(f?.printed.templateText??f?.printed.text)||!rows
   ||(spellCast?.currentEachType?!require('./each-type-spell-growth').inspect(draft,source,id=>cards.getCard(id,false))
    :spellCast?.currentTargetedTea?!['BG36_640','BG36_640_G'].includes(source.cardId)
      ||!require('./guide-spell-source').inspectGuideSpellSource(source,id=>cards.getCard(id,false),draft.playerId)
    :[source.tags?.CARDTEXT,source.cardText].some(text=>text!=null&&!_reqDataGuideRuleText().exactVariants(c.text,source.tags).includes(text))))
   return {status:'observation-boundary',reason:'sdk-end-turn-current-type-source-or-roster-unbound'};
  const choice=require('../data/tribal-selection').representativeSets(rows),countOnly=['BGS_202','TB_BaconUps_258'].includes(source.cardId);
  if(!choice?.sets.length)return {status:'observation-boundary',reason:'sdk-end-turn-current-type-matching-unbound'};
  if(countOnly){const count=require('./scheduled-trinket-income').typeCount(draft,cid=>cards.getCard(cid,false));
   if(!count?.exact||count.value!==choice.count)return {status:'observation-boundary',reason:'sdk-end-turn-current-type-count-unbound'};
  }
  typeSelection={...choice,rows,countOnly,
   ...(spellCast?.currentTargetedTea?{currentTargetedTea:spellCast.currentTargetedTea}:{})};
  if(spellCast?.currentEachType){
   const index=spellCast.typeSelectionIndex,selected=index==null?choice.sets[0].filter(id=>choice.sets.every(s=>s.includes(id))):choice.sets[index];
   if(!selected)return {status:'observation-boundary',reason:'sdk-cast-type-selection-invalid'};
   typeSelection={...typeSelection,sets:[selected]};
  }
 }
 let nativeGlobalGrowth=null,tripleProjection=null;const nativeBoardCounters=[],recruitDeathUnpriced=new Set(),goldSpendUnpriced=[],elementalPlayUnpriced=[],
  battlecryUnknownSources=[...(battlecry?.unknownSources||[])],nativeBoardOrigins=new Map(),retainedRebornOrigins=new Set(),
  previousRebornLayers=primarySacrifice||primaryRecruitDeath?{stats:_reqHeroCurrentStats().temporaryStatMarks(draft),keywords:_reqHeroCurrentStats().temporaryKeywordMarks(draft)}:null,
  compoundIds=tbMod().compoundNativeIds,
  beetleKeys=['BeetleAttackBuff','BeetleHealthBuff'],knownGlobals=giMod().select(draft)||{},
  beetleBounds={scope:'guaranteed-lower-bound; absolute-aura-unobserved',unknownFields:beetleKeys.filter(k=>!Number.isSafeInteger(knownGlobals[k])||knownGlobals[k]<0)};
 const invokeCompound=(hook,method,entity,args)=>{
  const board=method==='rally'?args.attackingBoard:args.board,previous=new Set(board.map(e=>e.entityId)),
   result=_reqEngineCurrentCombatPrimaryAdapter().compoundBeetlePrimary(hook,method,entity,args);
  for(const next of board)if(!previous.has(next.entityId))nativeBoardOrigins.set(next.entityId,entity.entityId);
  return result;
 };
 if(!api.pinned)return {status:'observation-boundary',reason:'sdk-end-turn-version-unbound'};
 const typeAnomalies=cerMod().knownTypeAnomalies(draft,id=>cards.getCard(id,false));
 if(!typeAnomalies)return {status:'observation-boundary',reason:'sdk-current-type-anomaly-source-unbound'};
 const arrivalPeggies=new Map(),identityArrivals=new Map(),natureTypes=new Map(),partialArrivalSources=new Set();
 if(primaryArrivals){
  if(!Number.isSafeInteger(primaryArrivals.count)||primaryArrivals.count<1||primaryArrivals.count>64)
   return {status:'observation-boundary',reason:'sdk-current-arrival-count-unbound'};
  if(primaryArrivals.entries!=null){
   const entries=primaryArrivals.entries,ids=Array.isArray(entries)?entries.filter(e=>e?.entityId!=null||e?.projectedEntityId!=null).map(e=>e.entityId??e.projectedEntityId):[];
   if(primaryArrivals.entityIds!=null||primaryArrivals.projectedEntityIds!=null||primaryArrivals.spellCardIds!=null
    ||!Array.isArray(entries)||entries.length!==primaryArrivals.count||new Set(ids).size!==ids.length
    ||entries.some(e=>!e||Object.keys(e).length!==1||(e.entityId!=null
     ?!Number.isSafeInteger(e.entityId)||!draft.hand.some(r=>r.id===e.entityId&&r.cardId&&r.tags.CONTROLLER===draft.playerId&&r.tags.ZONE==='HAND')
     :e.projectedEntityId!=null?typeof e.projectedEntityId!=='string'||!draft.hand.some(r=>r.id===e.projectedEntityId&&r.projectionOnly===true
       &&r.cardId&&r.tags.CONTROLLER===draft.playerId&&r.tags.ZONE==='HAND')
     :e.unknownMinion===true||e.minionRace==='PIRATE'||e.minionRace===null?false:!Object.hasOwn(e,'spellCardId')||(e.spellCardId!==null&&(()=>{const c=cards.getCard(e.spellCardId,false),f=catalogRecords[e.spellCardId];
       return c?.id!==e.spellCardId||c.dbfId!==f?.identity.dbfId||c.set!=='Battlegrounds'||!['Spell','Battleground_spell'].includes(c.type);})()))))
    return {status:'observation-boundary',reason:'sdk-current-mixed-arrival-identities-unbound'};
  }
  if(primaryArrivals.entityIds!=null&&(!Array.isArray(primaryArrivals.entityIds)
    ||primaryArrivals.entityIds.length!==primaryArrivals.count||new Set(primaryArrivals.entityIds).size!==primaryArrivals.count
    ||primaryArrivals.entityIds.some(id=>!Number.isSafeInteger(id)||!draft.hand.some(e=>e.id===id&&e.cardId
     &&e.tags?.CONTROLLER===draft.playerId&&e.tags.ZONE==='HAND'))))
   return {status:'observation-boundary',reason:'sdk-current-arrival-owned-card-unobserved'};
  if(primaryArrivals.projectedEntityIds!=null&&(primaryArrivals.entityIds!=null||primaryArrivals.spellCardIds!=null
    ||!Array.isArray(primaryArrivals.projectedEntityIds)||primaryArrivals.projectedEntityIds.length!==primaryArrivals.count
    ||new Set(primaryArrivals.projectedEntityIds).size!==primaryArrivals.count
    ||primaryArrivals.projectedEntityIds.some(id=>typeof id!=='string'||!draft.hand.some(e=>e.id===id
      &&e.projectionOnly===true&&e.cardId&&e.tags?.CONTROLLER===draft.playerId&&e.tags.ZONE==='HAND'))))
   return {status:'observation-boundary',reason:'sdk-current-arrival-projected-card-unbound'};
  if(primaryArrivals.spellCardIds!=null&&(primaryArrivals.entityIds!=null||!Array.isArray(primaryArrivals.spellCardIds)
    ||primaryArrivals.spellCardIds.length!==primaryArrivals.count||primaryArrivals.spellCardIds.some(cid=>{
     if(cid===null)return false;
     const c=cards.getCard(cid,false),f=catalogRecords[cid];
     return c?.id!==cid||c.dbfId!==f?.identity.dbfId||c.set!=='Battlegrounds'||!['Spell','Battleground_spell'].includes(c.type);
    })))return {status:'observation-boundary',reason:'sdk-current-arrival-spell-identity-unbound'};
 }
 const nativeCharismaArrival=primaryHandCardsGenerationScope==='native-recruit-charisma-arrival'&&!!primaryHandCards;
 const managedRecruitArrival=cardId=>require('./season15/recruit-counter-missions').handlesArrival(draft,cardId);
 if(primaryArrivals||nativeCharismaArrival){
  const side=[...draft.board,...(draft.trinkets||[])],plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
  for(const e of side)if(active(e)){
   if(api.mappings[e.cardId]?.onCardAddedToHand&&!managedRecruitArrival(e.cardId)
     &&!/^(?:BG36_109|BG31_332|BG34_Giant_327|BG25_032|BG25_922|BG32_234|BG35_MagicItem_713)(?:_G)?$/.test(e.cardId))
    return {status:'observation-boundary',reason:'sdk-current-arrival-listener-order-unmodeled'};
   if(/^(?:BG25_045|BG31_332)(?:_G)?$/.test(e.cardId)){
    const c=cards.getCard(e.cardId,false),f=catalogRecords[e.cardId];
    const pair=[1,2].map(n=>slotsMod.read(e,n).value),
     rendered=c?.text?.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
    if(c?.dbfId!==f.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
      ||plain(c.text)!==plain(f.printed.templateText??f.printed.text)
      ||e.tags.CARDTEXT!=null&&![c.text,rendered,c.text.replaceAll('@',String(e.tags.TAG_SCRIPT_DATA_NUM_1))]
       .some(t=>plain(e.tags.CARDTEXT)===plain(t)))
     return {status:'observation-boundary',reason:'sdk-current-arrival-listener-rule-unbound'};
   }
  }
  if((draft.questEntities||[]).some(e=>(e.cardId??e.CardId)==='BG24_Quest_314'))
   return {status:'observation-boundary',reason:'sdk-current-arrival-quest-order-unmodeled'};
 }
 if(primaryKeyword&&api.recruitKeywords.status!=='bound')return {status:'observation-boundary',reason:api.recruitKeywords.reason};
 if(primaryDiscard&&api.recruitDiscard.status!=='bound')return {status:'observation-boundary',reason:api.recruitDiscard.reason};
 const capacityIndependentPrimary=!!(primaryHeroDamage||primaryBoardEntry||primaryWarbandChange||primaryGoldenPlay||primaryGoldSpend||primaryElementalPlay||primaryRemoval||primaryStats||primaryGem||primaryGeneratedGems||primaryUndeadAttack||primaryKeyword||primaryTavernSpell?.mode==='keyword-source'||source.cardId==='BG35_MagicItem_710'&&primaryTavernSpell?.mode==='trinket-after-spell'||primaryGolden||primaryDiscard||primaryAura||primaryDeity
  ||spellCast&&['BG27_005','BG27_005_G'].includes(source.cardId)
  ||primaryRally&&['BG33_701','BG33_701_G'].includes(source.cardId)&&primaryRally.currentPair);
 // With a smaller hand, a stat-only primary can reuse the fixed SDK if it
 // neither attempts generation nor changes inventory. Larger-than-ten hands
 // still need an adapted native arrival contract, including early cap checks.
 const keywordRewardCapacity=primaryKeyword&&require('./season15/elemental-keyword-recruit').rewardPossible(draft,primaryKeyword);
 const smallerCapacity=!keywordRewardCapacity&&Number.isSafeInteger(draft.handMax)&&draft.handMax>0&&draft.handMax<10
  &&Array.isArray(draft.hand)&&draft.hand.length<=draft.handMax&&capacityIndependentPrimary;
 // These original Rally primaries request identities without reading hand
 // capacity. Their existing quantity probe intercepts every add and leaves
 // inventory untouched; the caller applies observed capacity to that count.
 const quantityProbe=Array.isArray(primaryRally?.resourceRequests)
  &&(primaryRally.gift?.cardId==='BG36_MidGameEffect_000t3e2'
   ||['BG36_242','BG36_242_G','BG36_204','BG36_204_G','BG36_360t5','BG36_360_Gt5'].includes(source.cardId)),
  probeCapacity=quantityProbe&&Number.isSafeInteger(draft.handMax)&&draft.handMax>0
   &&Array.isArray(draft.hand)&&draft.hand.length<=draft.handMax;
 const capacityUnknown=(draft.handMax==null&&capacityIndependentPrimary)||smallerCapacity||probeCapacity,
  nativeResourceCapacity=(oneCostSpells||!hasPrimary&&(isNativeEndResource(source,draft)||/^BG26_531(?:_G)?$/.test(source.cardId)||typeEndSources.has(source.cardId)||sefin||splitStats||nativeMagneticEnds.has(source.cardId.replace(/_G$/,''))||source.cardId.replace(/_G$/,'')==='BG22_403'||replayEnd)||!!endBattlecryTargets||!!primaryHandCards||!!primaryResourceBattlecry||!!primaryRecruitDeath||replayDeathrattle
   ||primaryEndOnly&&!!primaryStatSequence||keywordRewardCapacity)
   &&Number.isSafeInteger(draft.handMax)&&draft.handMax>0&&Array.isArray(draft.hand)&&draft.hand.length<=draft.handMax,
  consumeCapacity=!!(primaryConsume||consumeBattlecry||shopConsume.supports(source))&&Number.isSafeInteger(draft.handMax)&&draft.handMax>0
   &&Array.isArray(draft.hand)&&draft.hand.length<=draft.handMax,
  // The caller has already bounded these arrivals by observed capacity;
  // reuse the existing recruitHandMax adapter for their native callbacks.
  arrivalCapacity=!!(primaryArrivals||primaryTriple)&&Number.isSafeInteger(draft.handMax)&&draft.handMax>0
   &&Array.isArray(draft.hand)&&draft.hand.length<=draft.handMax;
 const nativeDamage=!!primaryBattlecry&&!!tbMod().damagingNativeRules[source.cardId]
  ||!!endBattlecryTargets?.some(id=>tbMod().damagingNativeRules[draft.board.find(e=>e.id===id)?.cardId]);
 const shopPrimary=id=>!!(tbMod().compositeTargetRules[id]||tbMod().shopBuffRules[id]);
 const nativeRecruitShop=primaryRally?.currentShopDeathrattle===true||!!primaryRecruitDeath;
 const nativeShopTarget=nativeRecruitShop||!!primaryBattlecry&&shopPrimary(source.cardId)
  ||!!endBattlecryTargets?.some(id=>shopPrimary(draft.board.find(e=>e.id===id)?.cardId));
 // Recruit Deathrattles can damage the rest of the owned board. As in the
 // existing damaging primaries, SDK health is remaining health while raw
 // HEALTH/maxHealth and DAMAGE remain separate observed coordinates.
 const assignment=!!primaryGolden||!!primaryGoldenPlay||!!primaryGoldSpend||!!primaryElementalPlay||primaryStats&&['set','add-then-double'].includes(primaryStats.mode)||nativeDamage||!!primaryRecruitDeath;
 if(draft.handMax!==10&&!capacityUnknown&&!consumeCapacity&&!nativeResourceCapacity&&!arrivalCapacity)return {status:'observation-boundary',reason:'sdk-end-turn-nonstandard-hand-capacity'};
 // These multipliers in SDK modifyStats are combat effects. Applying that
 // combat helper to a recruit snapshot must not silently double recruit gains.
 const taughtSpell=primaryBattlecry?.taughtSpellCardId;
 if(taughtSpell&&(source.cardId!=='BG33_890t'||!_reqTaughtSpellBattlecry().supportsSpell(draft,taughtSpell)
  ||source.tags.TAG_SCRIPT_DATA_NUM_1!==cards.getCard(taughtSpell,false)?.dbfId))
  return {status:'observation-boundary',reason:'sdk-taught-spell-source-unbound'};
 if(taughtSpell){
  const floor=primaryBattlecry.spellBonusFloor;
  if(!floor||!['TavernSpellAttackBuff','TavernSpellHealthBuff'].every(k=>Number.isSafeInteger(floor[k])&&floor[k]>=0
    &&floor[k]===(knownGlobals[k]??0)))
   return {status:'observation-boundary',reason:'sdk-taught-spell-current-bonus-floor-unbound'};
  draft.globalInfo={...draft.globalInfo,...floor};
 }
 const base=source.cardId.replace(/_G$/,''),timewarpedMurkeye=!hasPrimary&&keywordBuild===260747&&base==='BG34_Giant_318',
  murkeye=base==='BG22_403'||timewarpedMurkeye,
  replayOrderEarly=murkeye?(projectedOrder?draft.board.slice():draft.board.slice().sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION)):[],
  replayIdxEarly=replayOrderEarly.findIndex(e=>e.id===source.id),
  replayTargetsEarly=(murkeye||replayEnd)?(endBattlecryTargets?draft.board.filter(e=>endBattlecryTargets.includes(e.id))
   :giftSelf?[source]:timewarpedMurkeye?replayOrderEarly:[replayOrderEarly[replayIdxEarly-1],replayOrderEarly[replayIdxEarly+1]].filter(Boolean)):[];
 if(taughtSpell||replayTargetsEarly.some(e=>e.cardId==='BG33_890t'))cards=_reqTaughtSpellBattlecry().service(cards);
 const replayTaughtSpells=new Set(replayTargetsEarly.filter(e=>e.cardId==='BG33_890t'&&!e.tags?.SILENCED&&!e.tags?.DORMANT)
   .map(e=>cards.getCard(slotsMod.read(e,1).value,false)?.id)
   .filter(id=>_reqTaughtSpellBattlecry().supportsSpell(draft,id))),
  replayTaughtNature=replayTaughtSpells.has('BG28_845'),replayTaughtStaff=replayTaughtSpells.has('BG28_886');
 const nativeMagneticTurn=!hasPrimary&&nativeMagneticEnds.has(base),nature=base==='BG32_837'||taughtSpell==='BG28_845'||replayTaughtNature,swallow=shopConsume.supports(source)||primaryConsume||!!consumeBattlecry,
  shop=primaryBait?.targetId!=null||nativeShopTarget||nature||bloodfin?.spellCardId==='BG28_845'||taughtSpell==='BG28_886'||replayTaughtStaff||endStaff||swallow||spellCast?.targetZone==='SHOP'||gemShopTarget||spellCast?.raceReinforcement?.shopIds.length||primaryStats?.targetZone==='SHOP'||primaryGolden?.targetZone==='SHOP'||primaryStatSequence?.some(e=>e.targetZone==='SHOP')||primaryKeyword?.targetZone==='SHOP'||primaryTavernSpell?.targetZone==='SHOP'?(draft.shop||[]).filter(e=>cards.getCard(e.cardId,false)?.type==='Minion'):[];
 const swallowBinding=swallow?shopConsume.bind(draft,source,cards,{activation:primaryConsume,targetId:consumeBattlecry?.targetId??primaryConsume?.targetId,projectedOrder}):null;
 if(swallowBinding?.status==='observation-boundary')return swallowBinding;
 if(swallow&&!swallowBinding)return {status:'observation-boundary',reason:'end-turn-consume-current-source-or-shop-unobserved'};
 if(consumeBattlecry){
  const count=consumeBattlecry.count??1;
  if(![1,2,3].includes(count))return {status:'observation-boundary',reason:'consume-battlecry-repeat-count-unbound'};
  swallowBinding.recipientIds=Array.from({length:count},()=>swallowBinding.recipientIds).flat();
 }
 if(consumeStatueOrder){
  const ids=swallowBinding?.statues.map(s=>s.id??s.entityId);
  if(!primaryConsume||!Array.isArray(consumeStatueOrder)||!ids||consumeStatueOrder.length!==ids.length
   ||new Set(consumeStatueOrder).size!==ids.length||consumeStatueOrder.some(id=>!ids.includes(id)))
   return {status:'observation-boundary',reason:'consume-statue-order-unbound'};
  swallowBinding.statues.sort((a,b)=>consumeStatueOrder.indexOf(a.id??a.entityId)-consumeStatueOrder.indexOf(b.id??b.entityId));
 }
 if(consumePayment){
  if(!primaryConsume||!swallowBinding||!Number.isSafeInteger(consumePayment.at)||consumePayment.at<0
   ||!Number.isSafeInteger(consumePayment.entityId)||consumePayment.entityId<=0||!['bounty','chest'].includes(consumePayment.family))
   return {status:'observation-boundary',reason:'consume-payment-SDK-injection-unbound'};
  swallowBinding.paymentArrival={...consumePayment};
 }
 if(consumePayments!=null){
  if(consumePayment||!primaryConsume||!swallowBinding||!Array.isArray(consumePayments)
   ||consumePayments.some(p=>!Number.isSafeInteger(p.atBoundary)||p.atBoundary<0
    ||!Number.isSafeInteger(p.entityId)||p.entityId<=0||!['bounty','chest','chest-open','chest-advance','chest-trigger'].includes(p.family)
    ||p.family==='chest-trigger'&&(!Number.isSafeInteger(p.triggerIndex)||p.triggerIndex<0||!Number.isSafeInteger(p.advance)||p.advance<=0)
    ||['chest-open','chest-advance'].includes(p.family)&&(!Number.isSafeInteger(p.chestEntityId)||p.chestEntityId<=0
      ||!Number.isSafeInteger(p.advance)||p.advance<=0)))
   return {status:'observation-boundary',reason:'consume-payment-SDK-schedule-unbound'};
  swallowBinding.paymentArrivals=consumePayments.map(p=>({...p,done:false}));
 }
 if(swallow&&!shop.length)return {status:'modeled',events:[]};
 let copiedEndTurnSpell=null,statSpellCount=null;
 const chromadrakeReplay=!hasPrimary&&keywordBuild===260747&&base==='BG37_Giant_307';
 if(isNativeEndResource(source,draft)&&!hasPrimary){
  if(!endResourceSource(source,draft,cards))
   return {status:'observation-boundary',reason:'sdk-end-turn-resource-current-source-unbound'};
  if(base==='BG34_Giant_594'&&(!Number.isSafeInteger(draft.tier)||draft.tier<1||draft.tier>7))
   return {status:'observation-boundary',reason:'end-turn-resource-quantity-tier-unobserved'};
  if(chromadrakeReplay&&draft.hand.length>=draft.handMax)return {status:'modeled',events:[]};
  if(base==='BG35_123'){
   const target=endTurnSpellTarget(draft,cards);
   copiedEndTurnSpell=target.cardId;
   if(!copiedEndTurnSpell)return target.status==='none'?{status:'modeled',events:[]}
    :{status:'observation-boundary',reason:'last-tavern-spell-unobserved'};
  }
  if(base==='BG34_Giant_603'){
   statSpellCount=statSpellEndCount(source);
   if(statSpellCount===null)return {status:'observation-boundary',reason:'end-turn-stat-spell-quantity-unobserved'};
  }
 }
 if(nativeMagneticTurn&&!hasPrimary){
  const c=cards.getCard(source.cardId,false),f=catalogRecords[source.cardId];
  if(c?.dbfId!==f?.identity.dbfId||c?.type!=='Minion'||c.text!==(f?.printed.templateText??f?.printed.text)
   ||source.tags.CONTROLLER!==draft.playerId||source.tags.ZONE!=='PLAY'||source.tags.CARDTYPE!=='MINION'
   ||[source.tags.CARDTEXT,source.cardText].some(t=>t!=null&&t!==c.text))
   return {status:'observation-boundary',reason:'sdk-end-turn-magnetic-current-source-unbound'};
 }
 const moonsteel=!hasPrimary&&base==='BG31_171'?moonsteelSource(source,draft,cards):null;
 if(!hasPrimary&&base==='BG31_171'&&!moonsteel)
  return {status:'observation-boundary',reason:'sdk-moonsteel-current-satellite-quality-unobserved'};
 const addedEndGems=!hasPrimary&&['BG35_431','BG20_201','BG26_531'].includes(base),
  automaticGems=!!primaryGem||!!primaryGeneratedGems||addedEndGems||!hasPrimary&&base==='BG20_303'||(base==='BG25_155'||base==='BG37_Giant_812')&&primaryBattlecry||base==='BG20_104'&&primaryRally
   ||primaryTavernSpell?.mode==='trinket-gem-countdown'&&primaryTavernSpell.remaining===1;
 if(addedEndGems){
  const c=cards.getCard(source.cardId,false),f=(_reqDataSeasonCardData().seasonCardData(c?.clientBuild)?.catalog.records??catalogRecords)[source.cardId],
   clean=t=>String(t??'').replace(/<[^>]*>|\s/g,'');
  if(c?.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
   ||clean(c.text)!==clean(f?.printed.templateText??f?.printed.text)
   ||source.tags?.CONTROLLER!==draft.playerId||source.tags.ZONE!=='PLAY'
   ||source.tags.CARDTYPE!=='MINION'||source.tags.CARDTEXT!=null&&clean(source.tags.CARDTEXT)!==clean(c.text))
   return {status:'observation-boundary',reason:'sdk-end-turn-auto-gem-current-source-unbound'};
  // Earthsong counts the source's current bonus keywords, including its
  // Windfury. Do not silently turn an unobserved current keyword into false.
  const known=bonusKeywordsMod.knowledge(source,keywordBuild),keywords=bonusKeywordsMod.keysForBuild(keywordBuild);
  if(base==='BG35_431'&&Object.entries({...bonusKeywordsMod.fields,resilient:bonusKeywordsMod.RESILIENT_TAG})
   .some(([field,tag])=>keywords.includes(tag)&&!known[field]))
   return {status:'observation-boundary',reason:'sdk-earthsong-current-keywords-unobserved'};
 }
 if(base==='BG20_303'){
  const c=cards.getCard(source.cardId,false),q=source.cardId.endsWith('_G')?4:2;
  if(c?.text!==`在你的回合结束时，本随从对你的所有其他随从各使用${q}张<b>鲜血宝石</b>。`
   ||source.tags.CARDTEXT!=null&&source.tags.CARDTEXT!==c.text)
   return {status:'observation-boundary',reason:'sdk-charlga-current-rule-unbound'};
 }
 if(automaticGems&&(!draft.bloodGemStats||!['attack','health'].every(k=>Number.isSafeInteger(draft.bloodGemStats[k])&&draft.bloodGemStats[k]>=(primaryGem||primaryGeneratedGems?0:1))))
  return {status:'observation-boundary',reason:'sdk-current-blood-gem-strength-unobserved'};
 const migrated=!hasPrimary&&migratedBases.has(base),currentPair=migrated?[source.tags.TAG_SCRIPT_DATA_NUM_1,source.tags.TAG_SCRIPT_DATA_NUM_2]:null;
 if(migrated){
  const c=cards.getCard(source.cardId,false),text=String(c?.text||'').replace(/<[^>]*>|\s/g,''),
   expected=base==='BG26_152'?'在你的回合结束时，你的随从每拥有一个磁力效果，使其获得+{0}/+{1}。'
    :'在你的回合结束时，你的酒馆法术在本局对战中使随从额外获得+{0}/+{1}。';
  if(c?.id!==source.cardId||text!==expected||!currentPair.every(n=>Number.isSafeInteger(n)&&n>=0))
   return {status:'observation-boundary',reason:'sdk-end-turn-current-source-pair-unbound'};
  if(base==='BG26_152'&&draft.board.some(e=>!Array.isArray(e.enchantments)
   ||e.enchantments.some(mark=>!cards.getCard(mark.cardId,false))
   ||(e.magneticAttachments||[]).some(mark=>mark.projectionOnly&&!_reqMagneticEffects().magneticDefinition(cards.getCard(mark.sourceCardId,false)))))
   return {status:'observation-boundary',reason:'magnetization-ledger-unobserved'};
 }
 if(timewarpedMurkeye){
  if(!require('../data/current-patch-rules').timewarpedMurkeyeRule(cards.getCard(source.cardId,false),keywordBuild))
   return {status:'observation-boundary',reason:'timewarped-murk-eye-current-rule-unbound'};
 }else if(murkeye){
  const c=cards.getCard(source.cardId,false),f=(_reqDataSeasonCardData().seasonCardData(c?.clientBuild)?.catalog.records??catalogRecords)[source.cardId],
   clean=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,''),rule=require('../data/current-patch-rules').murkeyeRule(c);
  if(c?.dbfId!==f?.identity.dbfId||c?.text!==(f?.printed.templateText??f?.printed.text)||rule?.maxAdjacent!==2
   ||(rule.replays||1)!==(source.cardId.endsWith('_G')?2:1)
   ||source.tags.CARDTEXT!=null&&clean(source.tags.CARDTEXT)!==clean(c.text))
   return {status:'observation-boundary',reason:'sdk-end-turn-murkeye-rule-unbound'};
 }
 if(nativeMagneticTurn&&(!Number.isInteger(draft.tier)||draft.tier<1||draft.tier>7
  ||!['VolumizerAttackBuff','VolumizerHealthBuff','MagnetizedThisGame'].every(k=>Number.isSafeInteger(draft.globalInfo?.[k])&&draft.globalInfo[k]>=0)))
  return {status:'observation-boundary',reason:'sdk-end-turn-magnetic-globals-unobserved'};
 if(nativeMagneticTurn&&(api.recruitMagnetize.status!=='bound'
  ||!require('./magnetic-multiplier').inspect(draft,cid=>cards.getCard(cid,false))))
  return {status:'observation-boundary',reason:'sdk-end-turn-magnetic-current-helper-unbound'};
 if(nativeMagneticTurn&&draft.board.some(e=>['BG26_149','BG26_149_G'].includes(e.cardId)&&!e.tags?.SILENCED&&!e.tags?.DORMANT))
  return {status:'observation-boundary',reason:'sdk-end-turn-magnetic-copy-body-unbound'};
 const magneticPairs=new Map(),hammerPairs=nativeMagneticTurn
  ?new Map(magneticCountGrowth.hammerParameters(draft,id=>cards.getCard(id,false)).map(pair=>[pair.entityId,pair])):null;
 if(nativeMagneticTurn){
  for(const e of draft.board){
   const family=e.cardId.replace(/_G$/,''),kind=family==='BG31_177'?'donor':['BG34_Giant_120','BG34_175'].includes(family)?'board':null;
   if(!kind||!active(e))continue;
   const c=cards.getCard(e.cardId,false),f=catalogRecords[e.cardId],
    pair=[1,2].map(n=>slotsMod.read(e,n).value);
   if(c?.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
    ||c.text!==(f.printed.templateText??f.printed.text)||pair.some(n=>n===null)
    ||e.tags.CARDTEXT!=null&&!_reqDataGuideRuleText().exactVariants(c.text,e.tags).includes(e.tags.CARDTEXT))
    return {status:'observation-boundary',reason:'sdk-magnetic-current-listener-pair-unbound:'+e.cardId};
   let recipientIds;
   if(family==='BG34_Giant_120'){
    const rows=draft.board.map(target=>({id:target.id,types:cerMod().read(target,draft,id=>cards.getCard(id,false))}));
    if(rows.some(row=>!row.types))return {status:'observation-boundary',reason:'sdk-magnetic-current-recipient-types-unbound'};
    recipientIds=rows.filter(row=>row.types.races.some(r=>r==='ALL'||api.utils.getRaceEnum(r)===api.engine.Race.MECH)).map(row=>row.id);
   }
   magneticPairs.set(e.id,{cardId:e.cardId,kind,hook:family==='BG34_175'?'onAfterMagnetize':'onBeforeMagnetize',attack:pair[0],health:pair[1],recipientIds});
  }
  for(const e of draft.trinkets||[])if(['BG30_MagicItem_709','BG30_MagicItem_709t','BG35_MagicItem_300','BG35_MagicItem_300t'].includes(e.cardId)){
   const c=cards.getCard(e.cardId,false),f=catalogRecords[e.cardId];
   if(c?.dbfId!==f?.identity.dbfId||c.text!==(f.printed.templateText??f.printed.text))
    return {status:'observation-boundary',reason:'sdk-magnetic-device-current-rule-unbound'};
   if(e.cardId.startsWith('BG35_MagicItem_300')){
    const pair=[1,2].map(n=>slotsMod.read(e,n).value);
    if(e.tags?.CONTROLLER!==draft.playerId||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='BATTLEGROUND_TRINKET'
     ||e.tags.BACON_TRINKET!==1||pair.some(n=>n===null)||!require('../data/current-trinket-script-metadata').inspect(e)
     ||e.tags.CARDTEXT!=null&&!_reqDataGuideRuleText().exactVariants(c.text,e.tags).includes(e.tags.CARDTEXT))
     return {status:'observation-boundary',reason:'sdk-magnetic-coil-current-pair-unbound:'+e.cardId};
    magneticPairs.set(e.id??e.entityId,{cardId:e.cardId,hook:'onBeforeMagnetize',kind:'coil',attack:pair[0],health:pair[1],used:false});
   }
  }
 }
 const retention=require('../engine/adapters/engine-retention-stats-adapter');
 const charismaArrivalStats=nativeCharismaArrival&&recruitArrivalCallbacks(draft).rows.length>0;
 const bubbleBattlecry=!!primaryBattlecry&&bonusKeywordsMod.BUBBLE_GUNNER_IDS.has(source.cardId);
 const currentStatOperations=fixedEndSpell||bloodfin||nativeRecruitShop||automaticGems||replayTaughtSpells.size>0||!!tbMod().heroDamageRules[source.cardId]||!!tbMod().purchaseRepeatRules[source.cardId]||spellCast||primaryHeroDamage||primaryStats||primaryStatSequence||primaryGem||primaryTavernSpell||primaryUndeadAttack||primaryDeity||primaryArrivals||charismaArrivalStats||primaryDiscard||primarySacrifice||primaryRecruitDeath||primaryRemoval||primaryBoardEntry||primaryWarbandChange||primaryGoldenPlay||primaryGoldSpend||primaryElementalPlay;
 if(currentStatOperations&&!retention.supportsRecruit(api.engine,cards))
  return {status:'observation-boundary',reason:'sdk-stat-sequence-current-source-adapter-unbound'};
 if(currentStatOperations&&draft.board.some(e=>['BG21_036','BG21_036_G'].includes(e.cardId)&&active(e)
  &&[1,2].some(n=>slotsMod.read(e,n).value===null)))
  return {status:'observation-boundary',reason:'sdk-stat-listener-current-pair-unobserved'};
 if(retention.needsRecruitPhase([...draft.board,...draft.hand,...shop])&&!retention.supportsRecruit(api.engine,cards))
  return {status:'observation-boundary',reason:'sdk-end-turn-recruit-phase-adapter-unbound'};
 const thresholdRules=_reqThresholdKeywords(),thresholdBindings=new Map([...draft.board,...draft.hand,...shop]
  .filter(e=>thresholdRules.IDS.has(e.cardId)).map(e=>[e.id,thresholdRules.inspect(e,draft)]));
 let gildingThresholdSource=null;
 let sylvarPair=null;
 if(base==='BG32_235'){
  const read=slotsMod.read,has=n=>Object.hasOwn(source.tags||{},'TAG_SCRIPT_DATA_NUM_'+n);
  sylvarPair=[has(1)?read(source,1).value:(source.cardId.endsWith('_G')?2:1),has(2)?read(source,2).value:0];
  if(!sylvarPair.every(n=>Number.isSafeInteger(n)&&n>=0))
   return {status:'observation-boundary',reason:'sdk-end-turn-current-sylvar-parameters-differ'};
 }
 if(nature){
  if((base==='BG32_837'||taughtSpell==='BG28_845')
   &&!['TavernSpellAttackBuff','TavernSpellHealthBuff'].every(k=>Number.isSafeInteger(draft.globalInfo?.[k])&&draft.globalInfo[k]>=0))
   return {status:'observation-boundary',reason:'sdk-nature-global-pair-unobserved'};
  if([...draft.board,...shop,...((draft.trinkets||[]).some(e=>e.cardId==='BG32_MagicItem_894')?draft.hand:[])].some(e=>{
   if(cards.getCard(e.cardId,false)?.type!=='Minion')return false;
   const effective=cerMod().read(e,draft,id=>cards.getCard(id,false));
   if(!effective)return true;natureTypes.set(e.id,effective.races);
   return _reqNatureBlessing().sharesTypes(e,e,id=>cards.getCard(id,false),effective.races,effective.races)===null;
  }))return {status:'observation-boundary',reason:'sdk-nature-current-type-source-unbound'};
 }
 const all=[...draft.board,...draft.hand,...shop],projected=_reqPlanningState().projectPlanningCounters(all,{includeEnchantments:false});
 if(primaryGolden&&primaryGolden.mode!=='expire'){
  const target=(primaryGolden.targetZone==='SHOP'?draft.shop:draft.board).find(e=>e.id===primaryGolden.targetId);
  if(['BG31_925','BG31_925_G'].includes(target?.cardId)&&[2,4].some(n=>slotsMod.read(target,n).value===null))
   return {status:'observation-boundary',reason:'golden-current-cyclist-parameters-unobserved'};
 }
 const currentSource=projected[all.findIndex(e=>e.id===source.id)],dynamic=!hasPrimary&&['BG24_003','BG35_334'].includes(base),amount=currentSource?.scriptDataNum2,
  currentNether=dynamic&&base==='BG24_003'&&keywordBuild===260747;
 if(dynamic&&(!Number.isSafeInteger(amount)||amount<0))
  return {status:'observation-boundary',reason:'sdk-end-turn-current-growth-unobserved'};
 const replayGenerates=replayTargetsEarly
   .some(e=>replayResource(draft,e,cards)
    ||_reqSpendChest().BATTLECRIES.has(e.cardId)||require('./bounty-supply').IDS.has(e.cardId));
 const addsHand=!!primaryArrivals||!!primaryGolden||(oneCostSpells||primaryBait||primaryResourceBattlecry||generators.has(base)||replayGenerates||primaryHandCards?.length||swallow&&(swallowBinding.statues.length||swallowBinding.paymentArrival||swallowBinding.paymentArrivals?.length))&&draft.hand.length<draft.handMax;
 const hogs=addsHand||primaryRecruitDeath?draft.board.filter(e=>/^BG31_332(?:_G)?$/.test(e.cardId)):[],
  counters=primaryRecruitDeath?hogs.filter(e=>{const n=projected[all.indexOf(e)].scriptDataNum1;return Number.isInteger(n)&&n>=1&&n<=3;}):hogs;
 if(!primaryRecruitDeath&&counters.some(e=>{const n=projected[all.indexOf(e)].scriptDataNum1;return !Number.isInteger(n)||n<1||n>3;}))
  return {status:'observation-boundary',reason:'sdk-hand-arrival-count-unobserved'};
 const deityState=require('./deity-state'),secrets=deityState.deitySecrets(draft.deity),arrivalDeityPairs=new Map();
 if(addsHand&&draft.board.some(e=>/^BG36_109(?:_G)?$/.test(e.cardId)&&active(e))){
  if(!secrets.length||draft.deity.playerId!==draft.playerId)
   return {status:'observation-boundary',reason:'sdk-hand-arrival-deity-unobserved'};
  for(const e of draft.board.filter(e=>/^BG36_109(?:_G)?$/.test(e.cardId)&&active(e))){
   const rule=require('./resource-growth').sourceRule(e,cards,draft.playerId,draft.board,projectedOrder);
   if(!rule)return {status:'observation-boundary',reason:'sdk-hand-arrival-deity-current-pair-unobserved'};
   arrivalDeityPairs.set(e.id,rule);
  }
 }
 const typedHandSet=new Set(draft.hand.filter(e=>e.cardId==null||e.cardId==='GENERATED_UNKNOWN'||e.cardId===''&&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags?.CARDTYPE)));
 const missingCard=all.find(e=>!typedHandSet.has(e)&&!cards.getCard(e.cardId,false)?.id);
 if(missingCard)return {status:'observation-boundary',reason:'sdk-card-definition-unbound:'+missingCard.cardId};
 for(let i=0;i<all.length;i++)if(cards.getCard(all[i].cardId,false)?.type==='Minion'
  &&(!Number.isFinite(projected[i].attack)||!Number.isFinite(projected[i].health)))
  return {status:'observation-boundary',reason:'sdk-end-turn-current-stats-unobserved'};
 const bonusKeywords=bonusKeywordsMod,{cloneSharingLive}=ssMod();
 const resilientTag=keywordBuild?bonusKeywords.RESILIENT_TAG:null,
  keywordFields=resilientTag?{...bonusKeywords.fields,resilient:resilientTag}:bonusKeywords.fields;
 const convert=(e,i)=>{const knowledge=bonusKeywords.knowledge(e,keywordBuild),keywords=Object.fromEntries(Object.entries(keywordFields)
   .filter(([field])=>knowledge[field]===true).map(([field,tag])=>[field,present(observedValue(e,field,tag))]));
  const health=assignment&&Number.isSafeInteger(projected[i].damage)&&projected[i].damage>=0
    ?projected[i].health-projected[i].damage:projected[i].health;
  return {...projected[i],...keywords,health,bonusKeywordKnowledge:knowledge,maxHealth:projected[i].health,maxAttack:projected[i].attack,
   ...(e.currentUndeadPlayerBonus?{currentUndeadPlayerBonus:structuredClone(e.currentUndeadPlayerBonus)}:{}),
   ...(e.currentEternalKnightPlayerBonus?{currentEternalKnightPlayerBonus:structuredClone(e.currentEternalKnightPlayerBonus)}:{}),
   ...(e.currentFleshlingCreationParameters?{currentFleshlingCreationParameters:structuredClone(e.currentFleshlingCreationParameters)}:{}),
   ...(e.currentCopiedFormOrigin?{currentCopiedFormOrigin:structuredClone(e.currentCopiedFormOrigin),
    projectionFromEntityId:e.projectionFromEntityId}:{}),
   ...(e.currentHistorySelfScalingCreationParameters?{currentHistorySelfScalingCreationParameters:structuredClone(e.currentHistorySelfScalingCreationParameters)}:{}),
   ...(e.currentHistorySelfScalingLayer?{currentHistorySelfScalingLayer:structuredClone(e.currentHistorySelfScalingLayer)}:{}),
   ...(e.handAcquisitionHealthConditional?{handAcquisitionHealthConditional:structuredClone(e.handAcquisitionHealthConditional)}:{}),
   ...(typeof keywords.divineShield==='boolean'?{hadDivineShield:keywords.divineShield}:{}),
   ...(typeof keywords.resilient==='boolean'?{seasonResilienceObserved:true}:{}),
   ...(['BG36_362','BG36_362_G'].includes(e.cardId)?{shopDeathrattleObservedPair:[projected[i].scriptDataNum1,projected[i].scriptDataNum2]}:{}),
   ...(['BG26_814','BG26_814_G'].includes(e.cardId)&&projected[i].currentMinionEvidence?{cardText:e.tags.CARDTEXT??e.cardText??null,balladistCurrentObservation:{
    entityId:e.id,cardId:e.cardId,pair:[projected[i].scriptDataNum1,projected[i].scriptDataNum2]}}:{}),
   ...(currentStatOperations&&['BG21_036','BG21_036_G'].includes(e.cardId)?{recruitStatCallbackPair:{
    attack:slotsMod.read(e,1).value,health:slotsMod.read(e,2).value}}:{}),
   silenced:projected[i].silenced==null?null:projected[i].silenced===1,dormant:projected[i].dormant==null?null:projected[i].dormant===1,
   friendly:true,enchantments:cloneSharingLive(e.enchantments||[])};};
 const handPairs=draft.hand.map((e,i)=>[convert(e,draft.board.length+i),typedHandSet.has(e)]).sort((a,b)=>a[0].position-b[0].position);
 const board=draft.board.map(convert),hand=handPairs.map(([row])=>row);
 const shopBoard=shop.map((e,i)=>({...convert(e,draft.board.length+draft.hand.length+i),friendly:false}));
 let nativeBaitId=null;
 if(primaryBait){
  const golden=primaryBait.golden===true,id=Math.max(0,...all.map(e=>Number(e.id)||0))+1,
   target=primaryBait.targetId==null?null:draft.shop.find(e=>e.id===primaryBait.targetId);
  if(primaryBait.targetId!=null&&!target)return {status:'observation-boundary',reason:'native-bait-shop-target-unobserved'};
  const bait={entityId:id,cardId:golden?'BG36_205_G':'BG36_205',attack:0,health:golden?2:1,
   maxAttack:0,maxHealth:golden?2:1,position:target?.tags.ZONE_POSITION??1,friendly:false};
  nativeBaitId=id;
  // Shark sale refreshes the whole tavern. Lionfish replaces only its chosen
  // offer; all other observed minions remain part of the same native world.
  if(target){const index=shopBoard.findIndex(e=>e.entityId===target.id);
   if(index>=0)shopBoard.splice(index,1,bait);else shopBoard.push(bait);
  }else shopBoard.splice(0,shopBoard.length,bait);
 }

 if(!projectedOrder)board.sort((a,b)=>a.position-b.position);
 // SDK uses array order for the leftmost hand minion.
 const typedHand=handPairs.filter(([,typed])=>typed).map(([row])=>row),knownHand=handPairs.filter(([,typed])=>!typed).map(([row])=>row);
 let heroResources=null,goldenHealthLayer=null;const heroDiscountSources=[],healthThresholdEvents=[];
 const undeadBonus=_reqUndeadPlayerBonus().ready(draft.undeadPlayerBonus)?structuredClone(draft.undeadPlayerBonus):null;
 // The fixed SDK's deathrattle multiplier has no recruit/combat phase gate.
 const recruitTrinkets=(draft.trinkets||[]).filter(e=>e.cardId!==DEATHLY_PHYLACTERY);
 const hero={cardId:draft.heroCardId||'TB_BaconShop_HERO_KelThuzad',hpLeft:draft.health||30,
  tavernTier:draft.tier||1,hand:knownHand,friendly:true,globalInfo:{...draft.globalInfo,...(undeadBonus?{UndeadAttackBonus:undeadBonus.attack}:{}),...(_reqUndeadPlayerBonus().knownHealth(undeadBonus)?{UndeadHealthBonus:undeadBonus.health}:{})},
  undeadPlayerBonus:undeadBonus,
  bloodGemStatsKnown:['attack','health'].every(axis=>Number.isSafeInteger(draft.bloodGemStats?.[axis])&&draft.bloodGemStats[axis]>=0),
  handSelfCounterOwner:draft.playerId,
  handSelfCounterKnowledge:Object.fromEntries(['EternalKnightsDeadThisGame','EternalKnightAttackBuff','EternalKnightHealthBuff','CardsDiscardedThisGame','GrowingOozesDiscardedThisGame',
   'DeathrattlesTriggeredThisGame','GoldenMinionsPlayedThisGame','GoldSpentThisGame','TavernSpellsCastThisGame','TavernSpellsCastThisTurn','BattlecriesTriggeredThisGame','FrostlingBonus','ElementalAttackBuff','ElementalHealthBuff','FriendlyMinionsDeadLastCombat','MrrgltonsPlayedThisGame','HeroDamageTakenThisGame']
   .map(key=>[key,Number.isSafeInteger(knownGlobals[key])&&knownGlobals[key]>=0?knownGlobals[key]:null])),
  trinkets:battlecry||murkeye||primaryKeyword||primaryAura||primaryBait||primarySacrifice||primaryRecruitDeath||addsHand?_reqPlanningState().projectPlanningCounters(recruitTrinkets):cloneSharingLive(recruitTrinkets),questEntities:structuredClone(draft.questEntities||[]),
  questRewards:(draft.questRewardEntities||[]).map(e=>e.cardId??e.CardId),
  questRewardEntities:_reqDataObservedCounters().questRewardInput(structuredClone(draft.questRewardEntities||[])),
  // SDK773's hardcoded HP107 summon aura has no phase gate. Exclude only
  // this combat passive from the detached recruit view, before native setup.
  heroPowers:cloneSharingLive((draft.heroPowers||[]).filter(e=>e.cardId!=='TB_BaconShop_HP_107')),
  volumizerQualityKnown:['VolumizerAttackBuff','VolumizerHealthBuff'].every(k=>Number.isFinite(draft.globalInfo?.[k]))};
 const other={cardId:'TB_BaconShop_HERO_KelThuzad',hpLeft:30,tavernTier:1,hand:[],globalInfo:{},heroPowers:[]};
 // SDK needs arithmetic inputs, but these detached values are explicit
 // nonnegative floors, not observations or published absolute player stats.
 for(const key of beetleBounds.unknownFields){const floor=draft.flags?.nativeBeetleGrowthFloor?.[key];
  hero.globalInfo[key]=Number.isSafeInteger(floor)&&floor>=0?floor:0;
 }
 for(const [axis,key]of [['attack','BloodGemAttackBonus'],['health','BloodGemHealthBonus']])
  if(Number.isSafeInteger(draft.bloodGemStats?.[axis])&&draft.bloodGemStats[axis]>=0)hero.globalInfo[key]=draft.bloodGemStats[axis]-1;
 const poolApi=_reqDataPoolView(),poolContext=poolApi.recruitPoolContext(draft);
 let cardsData=projectionData(cards,draft.mode,poolContext.lobbyTribes);
 if(!hasPrimary&&base==='BG34_Giant_594'){
  const tier=draft.tier;
  const pool=poolApi.buildPoolView({...poolContext,clientBuild:260747,mode:'solo',tier});
  const candidates=pool.cards.filter(row=>row.tier===tier).map(row=>row.cardId);
  if(!candidates.length||pool.status!=='complete'){
   if(draft.hand.length>=draft.handMax)return {status:'modeled',events:[]};
   return {status:'observation-boundary',reason:'end-turn-botani-current-tier-pool-unobserved'};
  }
  cardsData=Object.create(cardsData);
  cardsData.getRandomMinionForTavernTier=()=>api.random.pickRandom(candidates);
 }
 if(base==='BG32_173'){
  const pool=_reqDataPoolView().buildPoolView({clientBuild:draft.game?.clientBuild??draft.clientBuild,mode:draft.mode,tier:draft.tier,lobbyTribes:['MECH']}),
   allowed=new Set(pool.cards.map(c=>c.cardId)),originalData=cardsData;
  if(!['solo','duos'].includes(draft.mode)||pool.status!=='complete')
   return {status:'observation-boundary',reason:'sdk-end-turn-magnetic-mode-pool-unbound'};
  cardsData=Object.create(originalData);
  cardsData.pool=originalData.pool.filter(c=>allowed.has(c.id)).map(c=>_reqMagneticEffects().magneticDefinition(c)
   &&!c.mechanics.includes('MODULAR')?{...c,mechanics:[...c.mechanics,'MODULAR']}:c);
   // This current Duos donor scales with both partners' passes. SDK773 has
   // no corresponding global/primary, so printed 3/3 is not a valid draw.
   // Keep it in the pool and report the missing semantic, never renormalize
   // the other donors or substitute an invented zero team-pass counter.
   if(cardsData.pool.some(c=>c.id==='BGDUO31_211'))
    return {status:'observation-boundary',reason:'sdk-end-turn-magnetic-team-pass-growth-unmodeled:BGDUO31_211'};
 }
 // Generated pools are the existing frozen SDK subsets. Random picks are
 // expanded explicitly by the caller; preserve the installed local repairs.
 const input=api.buildFinalInput({playerBoard:{board,player:hero,secrets},opponentBoard:{board:shopBoard,player:other},
  gameState:{anomalies:typeAnomalies,currentTurn:1},options:{}},cards,cardsData);
 // Recruitment already has actual reward entities. SDK sanitation creates
 // combat-only IDs and drops their other counters/proof; keep the current
 // owned rows here so callbacks mutate the same detached planning objects.
 input.playerBoard.player.questRewardEntities=cloneSharingLive(draft.questRewardEntities||[]);
 // Sanitation can fill a missing first slot from the printed default. This
 // source's shared native hook must instead receive both current recruit axes.
 const entryTrinkets=require('./board-entry').trinketEntrySources(draft,id=>cards.getCard(id,false));
 for(const trinket of input.playerBoard.player.trinkets||[])if(trinket.cardId==='BG35_MagicItem_871'){
  const bound=entryTrinkets.find(e=>e.entityId===trinket.entityId);
  trinket.scriptDataNum1=bound?.attack??null;trinket.scriptDataNum2=bound?.health??null;
 }
 // Use the known caller history in this detached native invocation. The
 // hook's no-history random fallback is not a known recruit reward.
 if(copiedEndTurnSpell)input.playerBoard.player.globalInfo.LastTavernSpellCardId=copiedEndTurnSpell;
 // These are current recruit totals, already including live auras. Combat
 // input sanitation fills missing aura stats; doing that again here invents
 // growth on every projection, including the second cast of one spell.
 for(const [output,observed]of [[input.playerBoard.board,board],[input.playerBoard.player.hand,hand],
  [input.opponentBoard.board,shopBoard]])for(const entity of output){
  const current=observed.find(e=>e.entityId===entity.entityId);
  if(current&&Number.isFinite(current.attack)&&Number.isFinite(current.health))
   Object.assign(entity,{attack:current.attack,health:current.health,maxAttack:current.maxAttack,maxHealth:current.maxHealth});
 }
 // SDK sanitation expects real card IDs. Quantity-only forecast resources
 // still occupy hand slots, but must not be reinterpreted as entity0 cards.
 input.playerBoard.player.hand.push(...typedHand);
 const sharedState=new api.SharedState();
 sharedState.anomalies=typeAnomalies.slice();
 sharedState.currentEntityId=Math.max(0,...all.map(e=>Number(e.id)||0))+1+(primaryBait?1:0);
 const gameState={allCards:cards,cardsData,spectator:api.spectator,sharedState,currentTurn:1,anomalies:typeAnomalies.slice(),phase:'recruit',
  ...(recruitDeathEffects?{recruitMysticEssenceSources:new Set(draft.board.filter(e=>
   require('./activation-spell-payout').mysticEssenceBinding(e,draft.playerId,id=>cards.getCard(id,false))).map(e=>e.id))}:{}),
  recruitStatQuestAttackTotal:input.playerBoard.player.questEntities?.some(q=>(q.CardId??q.cardId)==='BG27_Quest_801')===true,
  recruitCurrentDeitySources:draft.board.filter(e=>['BGFYM_005','BG36_318'].includes(e.cardId.replace(/_G$/,''))
   &&(_reqMinionCopy().historyCopySource(e,draft.playerId)
    ||_reqMinionCopy().originalParameterSource(e,draft.playerId,cards)
    ||require('./sdk-discard-growth').mergedAphlassSource(e,draft.playerId,cards)
    ||api.engine.version==='2.1.5'&&_reqTavernCastParameters().originalHistoryRequired(e.cardId)
      &&_reqTavernCastParameters().inspect(e,draft.playerId,id=>cards.getCard(id,false)))),
  ...(consumeCapacity||nativeResourceCapacity||arrivalCapacity?{recruitHandMax:draft.handMax}:{}),
  gameState:{player:input.playerBoard,opponent:input.opponentBoard,
   playerInitial:cloneSharingLive(input.playerBoard),opponentInitial:cloneSharingLive(input.opponentBoard)}};
 const demonBaitBattlecryTrace=[],demonBaitBattlecryUnpriced=[],baitHero=input.playerBoard.player;
 baitHero.demonBaitInventory=draft.demonBaitInventory?structuredClone(draft.demonBaitInventory):null;
 baitHero.demonBaitOwner=draft.playerId;
 baitHero.demonBaitContext=srcMod().stamp(draft);
 gameState.recruitDemonBaitBattlecry=(unit,primaryInput)=>{
  const result=require('./demon-bait-growth').applyBattlecry(unit,primaryInput);
  demonBaitBattlecryTrace.push(structuredClone(result));
  if(result.status!=='known'){primaryInput.hero.demonBaitInventory=null;demonBaitBattlecryUnpriced.push(result.reason);}
  if(repeatContext)repeatContext.demonBaitInventory=primaryInput.hero.demonBaitInventory;
  return true;
 };
 const currentShopDeathrattleEvents=[],currentShopDeathrattleSelections=[];
 if(nativeRecruitShop){
  const spectator=gameState.spectator;gameState.spectator=Object.create(spectator);
  gameState.spectator.registerPowerTarget=(origin,target,...args)=>{
   if(origin?.entityId===source.id&&origin.cardId===source.cardId&&['BGS_078','TB_BaconUps_135'].includes(origin.cardId))
    currentShopDeathrattleSelections.push({macawEntityId:origin.entityId,sourceEntityId:target.entityId,sourceCardId:target.cardId});
   return spectator.registerPowerTarget(origin,target,...args);
  };
  gameState.recruitShopDeathrattle={ownerHero:input.playerBoard.player,
  board:input.opponentBoard.board,hero:input.opponentBoard.player,recordTribalShopBuff:(actor,pair)=>{
   draft.shopRaceBuffs=_reqShopRaceBuffLedger().plannedTribalShop(draft.shopRaceBuffs,draft,
    {id:actor.entityId,cardId:actor.cardId},pair,{sourceKind:'deathrattle'});
   currentShopDeathrattleEvents.push({sourceEntityId:actor.entityId,sourceCardId:actor.cardId,
    attack:pair.attack,health:pair.health,effectKind:'permanent-all-shop-stats',sourceKind:'deathrattle'});
  }};
 }
 gameState.recruitHandAcquisition=(entity,origin)=>{
  const bound=_reqMinionCopy().bindNativeHandParameterCopy(entity,origin,draft,cards);
  if(bound){
   const original=[...draft.board,...draft.hand].find(e=>e.id===bound.expected.target.id&&e.cardId===entity.cardId);
   if(original)_reqMinionCopy().projectNativeCopiedAbilities(original,entity,entity,draft,cards);
  }
  const result=_reqLifePayment().applyNativeHandAcquisition(entity,origin,draft,id=>cards.getCard(id,false),heroResources?.rawHealth??draft.rawHealth);
  if(result.status==='observation-boundary'){const error=Error(result.reason);error.sdkBoundary=true;throw error;}
 };
 const nativeHandCopy=card=>{
  if(card==null||typeof card!=='object')return card;
  const copied={...card};
  for(const key of ['silenced','dormant'])if(card[key]===0||card[key]===1)copied[key]=card[key]===1;
  // Planning DTOs carry maximum HEALTH and a separate observed DAMAGE.
  // Native objects already carry remaining health and must not lose it twice.
  if(card.friendly==null&&card.currentMinionEvidence?.schema==='current-minion-observation/v1'){
   const observed=[...draft.board,...draft.hand].find(e=>e.id===card.entityId&&e.cardId===card.cardId
    &&e.tags.CONTROLLER===draft.playerId&&e.tags.CONTROLLER===card.controller&&e.tags.ZONE===card.zone);
   if(observed){
    const damage=_reqMinionCopy().currentDamage(observed),activity=_reqDataCurrentActivity();
    copied.maxHealth=card.health;
    copied.health=damage===null||!Number.isFinite(card.health)?null:card.health-damage;
    copied.maxAttack=card.maxAttack??card.attack;
    copied.silenced=activity.read(observed,'SILENCED').value;
    copied.dormant=activity.read(observed,'DORMANT').value;
    const threshold=_reqThresholdKeywords(),binding=threshold.inspect(observed,draft);
    if(binding){
     if(binding.remaining===0||binding.remaining===1)threshold.bindNative(copied,binding,draft);
     else delete copied.abiityChargesLeft;
     threshold.projectCopy(observed,copied,draft);
    }
   }
  }
  return copied;
 };
 const castOrigin=source.projectionOnly&&source.castOrigin?.castSource==='trinket'?source.castOrigin:null,
  unit=(primaryDiscard&&source.cardId==='BG30_MagicItem_402')||primaryConsume?.playedDemonSticker
    ||primaryTavernSpell?.mode==='trinket-repair-job'
   ?input.playerBoard.player.trinkets.find(e=>(e.entityId??e.id)===source.id&&e.cardId===source.cardId)
   :castOrigin?input.playerBoard.player.trinkets.find(e=>e.entityId===castOrigin.entityId&&e.cardId===castOrigin.cardId)
   :input.playerBoard.board.find(e=>e.entityId===source.id)||(surgingScalesTarget!=null||primaryConsume?.spell||primaryHeroDamage||primaryStats||primaryGem||primaryGeneratedGems||primaryUndeadAttack||primaryTavernSpell||primaryKeyword||primaryGolden||primaryTriple||primaryGoldenPlay||primaryGoldSpend||primaryElementalPlay
    ||primaryHandCards&&(primaryHandCardsGenerationScope==='native-recruit-sale-arrival'||cyclone
      ||(draft.heroPowers||[]).some(e=>e.id===source.id&&e.cardId===source.cardId))
    ||(swallow||endBattlecryTargets||primaryHandCards)&&source.tags?.CARDTYPE==='BATTLEGROUND_QUEST_REWARD'?{entityId:source.id,cardId:source.cardId}:null),original=tbMod().nativeHook(source.cardId,api,{physical:primaryBattlecry?.targetEntityId!=null}),
  impl=oneCostSpells?{endOfTurn:(entity,args)=>
    api.handArrival.addTypedSpellsInHand(args.hero,args.board,oneCostSpells.count,entity.entityId,args.gameState)}
   :spellCast?{endOfTurn:(entity,cast)=>{
   const oldTribe=api.utils.hasCorrectTribe;
   if(spellCast.currentTribes)api.utils.hasCorrectTribe=(target,hero,race,...rest)=>{
    const row=spellCast.currentTribes.find(r=>r.entityId===target.entityId),name=api.engine.Race[race];
    return row?row.races.includes(name)||row.races.includes('ALL'):oldTribe(target,hero,race,...rest);
   };
   const reinforcement=spellCast.raceReinforcement,globals=cast.hero.globalInfo,
    globalStart=reinforcement?.globalKeys.map(key=>globals[key]??0);
   try{const result=['BG36_111','BG36_111_G'].includes(entity.cardId)
    ?_reqEngineCurrentDeityAdapter().applyCurrentTerror(entity,{...cast,source:cast.hero},api)
    :original[spellCast.callbackPhase==='afterTavernSpellCast'?'afterTavernSpellCast':'onTavernSpellCast'](entity,{...cast,source:cast.hero,
     ...(spellCast.spellCardId!=null?{spellCardId:spellCast.spellCardId}:{}),
     target:(spellCast.targetZone==='SHOP'?cast.otherBoard:cast.board).find(e=>e.entityId===spellCast.targetId)});
    if(reinforcement){
     const {globalKeys,shopIds}=reinforcement,
      additions=globalKeys.map((key,index)=>globals[key]-globalStart[index]);
     if(additions.some((amount,index)=>amount!==spellCast.pair[index]))
      throw Object.assign(new Error('native-cast-race-reinforcement-amount-unbound'),{sdkBoundary:true});
     const [attack,health]=additions;
     // Recruit offers inherit the owner's Beast layer as observed in Power.log.
     for(const target of cast.otherBoard.filter(e=>shopIds.includes(e.entityId)))
      api.stats.modifyStats(target,entity,attack,health,[],cast.otherHero,cast.gameState);
     const before=Object.fromEntries(globalKeys.map(key=>[key,knownGlobals[key]??null])),
      delta=Object.fromEntries(globalKeys.map((key,index)=>[key,additions[index]])),
      after=Object.fromEntries(globalKeys.map(key=>[key,before[key]==null?null:before[key]+delta[key]]));
     for(const key of globalKeys)if(after[key]!=null)draft.globalInfo={...draft.globalInfo,[key]:after[key]};
     nativeGlobalGrowth={before,after,delta,scope:'permanent-native-race-layer'};
    }
    return result;
   }finally{api.utils.hasCorrectTribe=oldTribe;}
  }}:swallow?shopConsume.implementation(swallowBinding,api,pool=>pickProjected(pool,random,{probabilityKnown:swallowBinding.probabilityKnown}),
   pool=>pickProjected(pool,random,{probabilityKnown:false})):primaryResourceBattlecry?
   {endOfTurn:(entity,args)=>invokeResourceBattlecry(api,original,entity,args,draft,cards,primaryResourceBattlecry)}:primaryHandCards?
   {endOfTurn:(entity,args)=>{
   for(const cardId of primaryHandCards){
    const before=new Set(args.hero.hand.map(e=>e.entityId));
    const incoming=cyclone?{...api.utils.buildSingleBoardEntity(cardId,args.hero,args.board,cards,true,
     args.gameState.sharedState.currentEntityId++,false,args.gameState.cardsData,args.gameState.sharedState),
     attack:cyclone.attack,maxAttack:cyclone.attack,health:cyclone.health,maxHealth:cyclone.health}:nativeHandCopy(cardId);
    api.handInventory.addCardsInHand(args.hero,args.board,[incoming],args.gameState);
    for(const arrived of args.hero.hand.filter(e=>!before.has(e.entityId)&&cards.getCard(e.cardId,false)?.type==='Minion')){
     if(!args.hero.hand.includes(arrived))continue;
     if(observedHandArrival)arrived.recruitReceiptEntityId=observedHandArrival.id;
     const merged=_reqTripleReward().projectNativeHeldMerge(arrived,{...args,source:entity,generationScope:primaryHandCardsGenerationScope,
      observedArrival:observedHandArrival},draft,cards,api);
     if(!['modeled','not-triple'].includes(merged.status)){
      const error=Error(merged.reasons?.[0]??'end-turn-generated-merge-unmodeled');error.sdkBoundary=true;throw error;
     }
    }
   }
   }}:surgingScalesTarget!=null?{endOfTurn:(entity,args)=>{
    const target=args.board.find(e=>e.entityId===surgingScalesTarget);
    if(!target)throw Object.assign(new Error('surging-scales-native-target-unbound'),{sdkBoundary:true});
    return api.mappings[entity.cardId].castTavernSpell(entity.cardId,{...args,target});
   }}:replayEnd?
   {endOfTurn:(entity,args)=>{for(const id of endBattlecryTargets??[entity.entityId]){
    const target=args.board.find(e=>e.entityId===id);if(target)api.battlecries.triggerBattlecry(args.board,args.hero,target,args.otherBoard,args.otherHero,args.gameState);
   }}}:bloodfin?bloodfinScholar.implementation(original,bloodfin,api.spellDispatcher,api.random):original;
 if(giftSelf&&typeof original?.endOfTurn==='function')return {status:'observation-boundary',reason:'end-turn-natural-and-gift-order-unobserved'};
 const nativeBeetleStart=Object.fromEntries(beetleKeys.map(k=>[k,input.playerBoard.player.globalInfo[k]])),
  replayEvents=[],replayGlobalKeys=new Set(),replayTaughtMissingAxes=new Set(),replayTaughtGained={attack:new Set(),health:new Set()},endTurnBattleScarsTrace=[],endTurnBattleScarsGains=[],endTurnBattleScarsMarks=new Map(),
  repeatContext=murkeye||replayEnd?{...draft,demonBaitInventory:baitHero.demonBaitInventory,trinkets:structuredClone(draft.trinkets||[])}:null;
 let replayCount=0,replayBattlecry=null,gemReplayed=false,replayKeywordPrimary=false,replayHistoryTracked=false,replayScarsCounterUnobserved=false,replayChestTriggerIndex=0,replayChestOpened=false,replayBountyGenerated=false,nativeResourceReplayApplied=false;
 let chromadrakes=null;
 if(chromadrakeReplay){
  const bindings=bindBattlecryCallbacks(draft,cards);
  if(bindings.status!=='modeled')return bindings;
  if(bindings.unknownSources.length||[...draft.board,...(draft.trinkets||[])].some(e=>active(e)
    &&api.mappings[e.cardId]?.onBattlecryTriggered&&!callbackIds.has(e.cardId))
   ||draft.board.some(e=>_reqSpellSiphon().currentBattleScars(e,draft.playerId,id=>cards.getCard(id,false))))
   return {status:'observation-boundary',reason:'chromadrake-additional-battlecry-callback-unbound'};
  const history=knownGlobals.BattlecriesTriggeredThisGame;
  chromadrakes=require('./season15/chromadrake-end-replay').createReplay(api,draft,cards,
   gs=>invokeBattlecryCallbacks(api,input,gs,bindings.sources,1,Number.isSafeInteger(history)?{}:null),
   pool=>pickProjected(pool,random,{probabilityKnown:false}));
  replayBattlecry=chromadrakes.replay;
 }
const replayOpenedChests=new Set();
 if(murkeye||replayEnd){
  const bindings=bindBattlecryCallbacks(draft,cards);if(bindings.status!=='modeled')return bindings;
  battlecryUnknownSources.push(...bindings.unknownSources);
  const scarsModel=require('./battlecry-history-model');
  replayHistoryTracked=!!scarsModel.currentBattleScarsBinding(repeatContext,id=>cards.getCard(id,false));
  if(replayHistoryTracked)repeatContext.board=structuredClone(repeatContext.board);
  const observedHistory=giMod().select(repeatContext)?.BattlecriesTriggeredThisGame;
  replayScarsCounterUnobserved=repeatContext.board.some(unit=>{
   const scars=_reqSpellSiphon().currentBattleScars(unit,draft.playerId,id=>cards.getCard(id,false));
   return scars&&scars.counterBefore!==observedHistory;
  });
  const stop=reason=>{const error=new Error(reason);error.sdkBoundary=true;throw error;};
  replayBattlecry=(board,hero,entity,otherBoard,otherHero,gs)=>{
   if(surgingScalesTarget!=null&&(entity.entityId!==surgingScalesTarget||!board.includes(entity)))
    stop('surging-scales-current-nested-target-unbound');
   // Earlier native births occupy real slots in this detached SDK world.
   // Reuse their final stats and existing-counter updates for the next
   // adjacent Battlecry instead of forecasting again from the original board.
   if(nativeBoardOrigins.size||nativeResourceReplayApplied)repeatContext.board=board.map((e,i)=>{
    const old=repeatContext.board.find(r=>r.id===e.entityId)||draft.board.find(r=>r.id===e.entityId);
    if(!old)return projectedBeetle(e,`spawn:sdk:${source.id}:${i}:${e.entityId}`,nativeBoardOrigins.get(e.entityId),draft.playerId,i+1,beetleBounds.unknownFields);
    const tags={...old.tags,ATK:e.attack,HEALTH:e.health,ZONE_POSITION:i+1};
    for(let n=1;n<=6;n++)if(Number.isSafeInteger(tags['TAG_SCRIPT_DATA_NUM_'+n])&&Number.isSafeInteger(e['scriptDataNum'+n]))tags['TAG_SCRIPT_DATA_NUM_'+n]=e['scriptDataNum'+n];
    return {...old,tags};
   });
   const raw=draft.board.find(e=>e.id===entity.entityId),card=raw&&cards.getCard(raw.cardId,false),
    frozen=raw&&catalogRecords[raw.cardId],
    taughtModel=_reqTaughtSpellBattlecry(),isTaught=raw?.cardId===taughtModel.ID,
    chestModel=_reqSpendChest(),isChest=chestModel.BATTLECRIES.has(raw?.cardId),
    bountyModel=require('./bounty-supply'),isBounty=bountyModel.IDS.has(raw?.cardId),
    incomeModel=require('./deferred-gold-primary'),isIncome=incomeModel.RULES[raw?.cardId]?.kind==='battlecry',
    refreshModel=require('./refresh-quote'),isFreeRefresh=!!refreshModel.FREE_REFRESH_BATTLECRIES[raw?.cardId],
    upgradeModel=require('./upgrade-refund'),isUpgradeDiscount=!!upgradeModel.DISCOUNTS[raw?.cardId],
    spellDiscountModel=_reqHeroDamageDiscount(),isSpellDiscount=spellDiscountModel.doomsayerCards.has(raw?.cardId),
    randomRefreshModel=require('./random-refresh-shop'),isRandomRefresh=randomRefreshModel.BATTLECRY_IDS.has(raw?.cardId),
    resource=raw&&replayResource(repeatContext,raw,cards);
   if(raw?.tags.SILENCED||raw?.tags.DORMANT)return;
   let taughtBinding=null,chestBinding=null,incomeBinding=null,refreshBinding=null,upgradeBinding=null,upgradeResult=null,upgradeProjected=false,
    spellDiscountBinding=null,randomRefreshBinding=null,anonymousSpellArrivals=0,nativeMinionArrivals=0;
   if(isTaught){
    if(cards?.cardsSource?.immutable!==true||typeof cards.cardsSource.sha256!=='string')
     stop('sdk-end-turn-battlecry-source-unbound');
    taughtBinding=taughtModel.binding(repeatContext,raw.id,id=>cards.getCard(id,false),{zone:'PLAY',requireStamp:false});
    if(!taughtBinding)stop('sdk-end-turn-taught-spell-source-unbound');
   }else if(isChest){
    if(cards?.cardsSource?.immutable!==true||typeof cards.cardsSource.sha256!=='string')
     stop('sdk-end-turn-battlecry-source-unbound');
    chestBinding=chestModel.inspectBattlecry(repeatContext,raw,id=>cards.getCard(id,false),{zone:'PLAY',requireStamp:false});
    if(!chestBinding)stop('sdk-end-turn-chest-battlecry-source-unbound');
   }else if(isBounty){
    if(cards?.cardsSource?.immutable!==true||typeof cards.cardsSource.sha256!=='string'
     ||!bountyModel.definitionBound(raw.cardId,id=>cards.getCard(id,false))
     ||!slotsMod.unused(raw,1))
     stop('sdk-end-turn-bounty-battlecry-source-unbound');
   }else if(isIncome){
    incomeBinding=incomeModel.source(repeatContext,{kind:'play',entityId:raw.id,cardId:raw.cardId},
     id=>cards.getCard(id,false),{zone:'PLAY'});
    if(incomeBinding.status!=='bound')stop(incomeBinding.reason);
   }else if(isFreeRefresh){
    const bound=refreshModel.inspectBattlecryGrant(repeatContext,{kind:'play',entityId:raw.id,cardId:raw.cardId},
     cards,{zone:'PLAY',requireCounter:false});
    if(bound.status!=='known')stop(bound.reason);
    refreshBinding=bound.expected;
    if(!refreshBinding.counterObserved)battlecryUnknownSources.push({sourceEntityId:raw.id,reason:'free-refresh-current-counter-unobserved'});
   }else if(isUpgradeDiscount){
    const bound=upgradeModel.inspectBattlecryDiscount(repeatContext,raw,cards,{zone:'PLAY'});
    if(bound.status!=='known')stop(bound.reason);
    upgradeBinding=bound.source;
   }else if(isSpellDiscount){
    spellDiscountBinding=spellDiscountModel.battlecryDiscount(repeatContext,
     {kind:'play',entityId:raw.id,cardId:raw.cardId},id=>cards.getCard(id,false),{zone:'PLAY'});
    if(!spellDiscountBinding)stop('sdk-end-turn-spell-discount-source-unbound');
   }else if(isRandomRefresh){
    randomRefreshBinding=randomRefreshModel.trigger(raw,id=>cards.getCard(id,false));
    if(!randomRefreshBinding)stop('sdk-end-turn-random-refresh-current-source-or-parameters-unbound');
   }
   if(!raw||raw.tags.CONTROLLER!==draft.playerId||raw.tags.ZONE!=='PLAY'||card?.id!==raw.cardId
    ||card.dbfId!==frozen?.identity.dbfId||card.text!==(frozen?.printed.templateText??frozen?.printed.text)
    ||!taughtBinding&&!chestBinding&&!incomeBinding&&!randomRefreshBinding&&raw.tags.CARDTEXT!=null&&!(tbMod().nativeIds.has(raw.cardId)
     ?tbMod().globalStatNativeIds.has(raw.cardId)?tbMod().globalTextMatches(card.text,raw.tags.CARDTEXT,raw.tags)
      :tbMod().nativeTextVariants(raw.cardId,card.text,raw.tags).includes(raw.tags.CARDTEXT)
     :(resource?.countSlot||resource?.selection?.kind==='tavern-spell-cost'?_reqDataGuideRuleText().exactVariants(card.text,
       {['TAG_SCRIPT_DATA_NUM_'+(resource.countSlot??1)]:resource.countSlot?resource.count:resource.selection.cost}):[card.text])
      .some(text=>raw.tags.CARDTEXT.replace(/<[^>]*>/g,'')===text.replace(/<[^>]*>/g,''))))
    stop('sdk-end-turn-battlecry-source-unbound');
   const tribal=tbMod().forecastTribalBattlecry(repeatContext,raw,id=>cards.getCard(id,false),
     {zone:'PLAY',primaryOnly:tbMod().targetNativeIds.has(raw.cardId)||tbMod().literalTargetRules[raw.cardId]?.replayOnly===true||tbMod().fullWorldIds.has(raw.cardId)}),
    primaryKnown=['known','known-primary'].includes(tribal.status),
    quality=_reqGemQualityBattlecry().IDS.has(raw.cardId)
     ?_reqGemQualityBattlecry().inspect(repeatContext,raw,id=>cards.getCard(id,false),{zone:'PLAY',allowConsumed:true}):null,
    gemPrimary=require('./automatic-gem-battlecry').IDS.has(raw.cardId),
    undeadModel=_reqUndeadPlayerBonus(),
    undeadPrimary=undeadModel.BATTLECRIES.has(raw.cardId),
    repeats=primaryKnown?{...tribal,status:'known'}:quality?{...quality,status:'known'}
     :chestBinding?{count:chestBinding.count,consumed:chestBinding.consumed,status:'known'}
     :incomeBinding?{count:incomeBinding.repeatCount,consumed:incomeBinding.consumed,status:'known'}
     :refreshBinding?{count:refreshBinding.castCount,consumed:refreshBinding.consumed,status:'known'}
     :upgradeBinding?{count:upgradeBinding.count,consumed:upgradeBinding.consumed,status:'known'}
     :spellDiscountBinding?{count:spellDiscountBinding.count,consumed:spellDiscountBinding.consumed,status:'known'}
     :taughtBinding||resource||gemPrimary||undeadPrimary||isBounty||randomRefreshBinding?require('./battlecry-repeat').battlecryRepeats(repeatContext,id=>cards.getCard(id,false),{source:raw}):null;
   if(gemPrimary){
    if(!repeatContext.bloodGemStats||!['attack','health'].every(k=>Number.isSafeInteger(repeatContext.bloodGemStats[k])&&repeatContext.bloodGemStats[k]>=1))
     stop('sdk-end-turn-current-blood-gem-strength-unobserved');
    gemReplayed=true;
   }
   let undeadTribes=null;
   if(undeadPrimary){
    if(!undeadModel.battlecryDefinition(card,raw.cardId)
     ||cards?.cardsSource?.immutable!==true||typeof cards.cardsSource.sha256!=='string')
     stop('sdk-end-turn-battlecry-source-unbound');
    if(!undeadModel.ready(repeatContext.undeadPlayerBonus)
     ||['gameId','turn','phase','playerId'].some(k=>repeatContext[k]!=null&&repeatContext.undeadPlayerBonus[k]!==repeatContext[k]))
     stop('sdk-end-turn-undead-player-bonus-unobserved');
    undeadTribes=new Map();
    for(const m of [...repeatContext.board,...repeatContext.hand]){
     if(cards.getCard(m.cardId,false)?.type!=='Minion')continue;
     const eff=cerMod().read(m,repeatContext,id=>cards.getCard(id,false));
     if(!eff)stop('sdk-end-turn-undead-effective-type-unobserved');
     undeadTribes.set(m.id,eff.races);
    }
   }
   // source() already includes all repeats in amount. The shared loop owns
   // each firing and charge consumption; this primary only schedules its share.
   const replayHook=resource?.resourceType==='MINION'?{battlecry:()=>{
    if(hero.hand.length>=draft.handMax)return;
    const owner=_reqBattlecryResource(),binding=owner.nativeEndTurnBinding(repeatContext,raw.id,id=>cards.getCard(id,false));
    if(!binding)stop('sdk-end-turn-minion-resource-source-unbound');
    repeatContext.flags={...repeatContext.flags,nativeEndTurnResourceBattlecryExpected:binding};
    nativeMinionArrivals+=invokeResourceBattlecry(api,api.mappings[raw.cardId],entity,
     {board,hero,otherBoard,otherHero,gameState:gs},repeatContext,cards,
     {count:1,requested:resource.count,skipFullDraws:true,choose:pool=>pickProjected(pool,random,{probabilityKnown:false})}).arrivals;
    nativeResourceReplayApplied=true;
    const survivors=new Set(board.map(e=>e.entityId));
    for(const id of endTurnBattleScarsMarks.keys())if(!survivors.has(id))endTurnBattleScarsMarks.delete(id);
    const sync=(rows,previous,zone)=>rows.map((unit,index)=>{
     const old=previous.find(e=>e.id===unit.entityId&&e.cardId===unit.cardId),definition=cards.getCard(unit.cardId,false),
      row=old??projectedBeetle(unit,unit.entityId,raw.id,draft.playerId,index+1,[],true),
      tags={...row.tags,ZONE:zone,ZONE_POSITION:index+1,
       CARDTYPE:definition?.type==='Minion'?'MINION':definition?.type==='Battleground_spell'||unit.resourceFamily==='tavern-spell'?'BATTLEGROUND_SPELL':'SPELL',
       ...(Number.isSafeInteger(unit.attack)?{ATK:unit.attack}:{}),
       ...(Number.isSafeInteger(unit.maxHealth)?{HEALTH:unit.maxHealth,DAMAGE:unit.maxHealth-unit.health}:{})};
     for(let n=1;n<=6;n++)if(Number.isSafeInteger(unit['scriptDataNum'+n]))tags['TAG_SCRIPT_DATA_NUM_'+n]=unit['scriptDataNum'+n];
     return {...row,tags,enchantments:structuredClone(unit.enchantments||[]),
      ...(unit.currentMergedFormOrigin?{currentMergedFormOrigin:structuredClone(unit.currentMergedFormOrigin)}:{})};
    });
    repeatContext.board=sync(board,repeatContext.board,'PLAY');
    repeatContext.hand=sync(hero.hand,repeatContext.hand,'HAND');
   }}:resource?.resourceType==='TAVERN_SPELL'?{battlecry:()=>{
    anonymousSpellArrivals+=api.handArrival.addTypedSpellsInHand(hero,board,resource.count,raw.id,gs).length;
   }}:surgingScalesTarget!==null&&resource?.cardId?{battlecry:()=>{
    invokeResourceBattlecry(api,tbMod().nativeHook(raw.cardId,api),entity,{board,hero,otherBoard,otherHero,gameState:gs},
     repeatContext,cards,{count:1,requested:resource.count,fixedSpellCardId:resource.cardId});
   }}:spellDiscountBinding?{battlecry:()=>spellDiscountModel.add(repeatContext,
    [{...spellDiscountBinding,amount:spellDiscountBinding.amount/spellDiscountBinding.count,count:1,consumed:[]}])}
    :randomRefreshBinding?{battlecry:()=>randomRefreshModel.projectBoundBattlecry(repeatContext,repeatContext,randomRefreshBinding,1)}
    :refreshBinding?{battlecry:()=>{if(refreshBinding.counterObserved)refreshModel.grantFree(repeatContext,refreshBinding.amount);}}
    :upgradeBinding?{battlecry:()=>{
     // The resource model's reduction already includes every firing. Apply
     // it once; the common loop still dispatches each callback and Scars delta.
     if(upgradeProjected)return;
     upgradeProjected=true;
     const projected={...repeatContext};
     upgradeResult=upgradeModel.applyDiscount(repeatContext,projected,
      {action:{kind:'play',entityId:raw.id,cardId:raw.cardId}},cards,{zone:'PLAY'});
     if(upgradeResult.status==='known')repeatContext.upgradeEntity=projected.upgradeEntity;
     else battlecryUnknownSources.push({sourceEntityId:raw.id,reason:upgradeResult.reason});
    }}:incomeBinding?{battlecry:()=>incomeModel.schedule(repeatContext,
    incomeBinding.amount/incomeBinding.repeatCount,incomeBinding.dueIn,incomeBinding)}
    :(taughtBinding||chestBinding||isBounty)?api.mappings[raw.cardId]:tbMod().nativeHook(raw.cardId,api);
   if(taughtBinding&&!taughtBinding.coinAmount)for(const k of taughtBinding.missing)replayTaughtMissingAxes.add(k);
   if(tbMod().literalTargetRules[raw.cardId]?.keyword||tbMod().compositeTargetRules[raw.cardId])replayKeywordPrimary=true;
   if(!repeats||repeats.status!=='known'||!replayHook?.battlecry)
    stop(_reqGemQualityBattlecry().IDS.has(raw.cardId)?'sdk-end-turn-gem-quality-current-source-or-counters-unbound'
     :tribal.reason&&tribal.reason!=='battlecry-rule-unmodeled'?tribal.reason:'sdk-end-turn-primary-battlecry-unmodeled:'+raw.cardId);
   if([...draft.board,...(draft.trinkets||[])].some(e=>!e.tags.SILENCED&&!e.tags.DORMANT
    &&api.mappings[e.cardId]?.onBattlecryTriggered&&!callbackIds.has(e.cardId)))stop('sdk-end-turn-other-battlecry-callback');
   const oldStats=api.stats.modifyStats,oldUndeadTribe=undeadTribes?api.utils.hasCorrectTribe:null,
    pair=primaryKnown?(tribal.nativePrimary?tribal.nativePrimary.currentPair??null:[raw.tags.TAG_SCRIPT_DATA_NUM_1,raw.tags.TAG_SCRIPT_DATA_NUM_2]):null,
    keywordReference=tribal.nativePrimary?.keywordReference,roster=()=>tbMod().bonusKeywordRoster(board,{sdk:true,clientBuild:draft.mode==='solo'?draft.clientBuild:null});let statDepth=0;
   if(keywordReference&&JSON.stringify(roster())!==JSON.stringify(keywordReference))stop('sdk-current-battlecry-keywords-require-observation');
   if(quality){hero.globalInfo.BloodGemAttackBonus=quality.before.attack-1;hero.globalInfo.BloodGemHealthBonus=quality.before.health-1;}
   if(undeadTribes)api.utils.hasCorrectTribe=(target,targetHero,race,...rest)=>targetHero===hero
    &&race===api.engine.Race.UNDEAD&&undeadTribes.has(target.entityId)
    ?undeadTribes.get(target.entityId).some(r=>r==='UNDEAD'||r==='ALL'):oldUndeadTribe(target,targetHero,race,...rest);
   api.stats.modifyStats=(target,origin,a,h,...rest)=>{
    if(target.dormant)return;const direct=origin===entity&&pair&&(!tribal.nativePrimary||statDepth===0);statDepth++;
    try{return oldStats(target,origin,...(direct?pair:[a,h]),...rest);}finally{statDepth--;}
   };
   const globalStart=tribal.globalGrowth?Object.fromEntries(Object.keys(tribal.globalGrowth.delta).map(k=>[k,hero.globalInfo[k]])):null;
   try{for(let i=0;i<repeats.count;i++){
    const primaryInput={board,hero,otherBoard,otherHero,gameState:gs,piratesBoughtThisTurn:knownGlobals.PiratesBoughtThisTurn,
     recruitDemonBaitDuration:tribal.nativePrimary?.demonBaitDuration??null,
     currentShopBattlecryPair:pair,recordTribalShopBuff:(actor,gain)=>{draft.shopRaceBuffs=_reqShopRaceBuffLedger().plannedTribalShop(draft.shopRaceBuffs,draft,{id:actor.entityId,cardId:actor.cardId},gain);},
     recruitHeroDamage:(actor,hero,board,damage)=>applyRecruitHeroDamage({player:hero,board},actor,damage)};
    if(tbMod().keywordNativeIds.has(raw.cardId)&&!tbMod().keywordTargetIds.has(raw.cardId))require('../engine/adapters/engine-hackerfin-adapter').recruitBattlecry(api.mappings[raw.cardId],entity,primaryInput,{currentPair:pair,keywordReference});
    else if(['BG31_853','BG31_853_G'].includes(raw.cardId))_reqEngineCurrentCombatPrimaryAdapter().recruitEvenTierBattlecry(api.mappings[raw.cardId],entity,primaryInput);
    else if(tbMod().mrrgltonIds.has(raw.cardId))_reqEngineCurrentCombatPrimaryAdapter().recruitMrrgltonBattlecry(api.mappings[raw.cardId],entity,primaryInput);
    else if(compoundIds.has(raw.cardId))invokeCompound(api.mappings[raw.cardId],'battlecry',entity,primaryInput);
    else if(tbMod().nativeGlobalFields(raw.cardId).some(([, ,literal])=>literal!=null))replayHook.battlecry(entity,primaryInput);
    else if(tbMod().globalStatNativeIds.has(raw.cardId)){
     if(api.engine.version==='2.1.5')replayHook.battlecry(entity,primaryInput);
     else _reqEngineCurrentCombatPrimaryAdapter().recruitBeetleBattlecry(api.mappings[raw.cardId],entity,primaryInput);
    }
    else if(tbMod().fullWorldIds.has(raw.cardId))invokeTypedBattlecry(api,replayHook,entity,primaryInput,{ctx:repeatContext,cards,random});
    else if(taughtBinding?.coinAmount){
     // The shopping window has closed. Record the cast below and keep the
     // ordinary Battlecry callbacks, without scheduling next-turn income.
    }else if(taughtBinding){
     const gi=hero.globalInfo,hadA=Object.hasOwn(gi,'TavernSpellAttackBuff'),hadH=Object.hasOwn(gi,'TavernSpellHealthBuff'),
      prevA=gi.TavernSpellAttackBuff,prevH=gi.TavernSpellHealthBuff,
      tracked=taughtBinding.missing.length?[...board,...hero.hand,...otherBoard]:null,
      beforeStats=tracked&&new Map(tracked.map(u=>[u.entityId,{attack:u.attack,health:u.maxHealth??u.health}]));
     gi.TavernSpellAttackBuff=taughtBinding.known.TavernSpellAttackBuff??0;
     gi.TavernSpellHealthBuff=taughtBinding.known.TavernSpellHealthBuff??0;
     try{replayHook.battlecry(entity,primaryInput);}
     finally{
      if(hadA)gi.TavernSpellAttackBuff=prevA;else delete gi.TavernSpellAttackBuff;
      if(hadH)gi.TavernSpellHealthBuff=prevH;else delete gi.TavernSpellHealthBuff;
     }
     if(beforeStats)for(const u of tracked){
      const b=beforeStats.get(u.entityId);if(!b)continue;
      if(taughtBinding.missing.includes('TavernSpellAttackBuff')&&u.attack>b.attack)replayTaughtGained.attack.add(u.entityId);
      if(taughtBinding.missing.includes('TavernSpellHealthBuff')&&(u.maxHealth??u.health)>b.health)replayTaughtGained.health.add(u.entityId);
     }
    }else if(chestBinding){
     if(!Number.isSafeInteger(draft.handMax)||draft.handMax<=0||!Array.isArray(draft.hand)||draft.hand.length>draft.handMax)
      stop('sdk-end-turn-chest-hand-capacity-unobserved');
     if((repeatContext.hand||[]).some(h=>h.cardId==='BG36_520t'&&!h.generated&&!chestModel.currentChest(h,repeatContext,id=>cards.getCard(id,false))))
      stop('sdk-end-turn-chest-current-countdown-unobserved');
     const res=require('../engine/adapters/engine-lockbox-order-adapter').triggerProjected(hero,board,chestBinding.advance,gs,
      {sourceEntityId:raw.id,triggerIndex:++replayChestTriggerIndex});
     if(!res)stop('sdk-end-turn-chest-battlecry-sequence-unbound');
     if(res.kind==='advance'){
      repeatContext.hand=(repeatContext.hand||[]).map(h=>h.id===res.box.entityId?chestModel.updateChest(h,res.box.scriptDataNum1):h);
     }else if(res.kind==='open'){
      if(draft.hand.some(h=>h.id===res.box.entityId))replayOpenedChests.add(res.box.entityId);
      repeatContext.hand=(repeatContext.hand||[]).filter(h=>h.id!==res.box.entityId);
      const token={entityId:gs.sharedState.currentEntityId++,cardId:null,resourceFamily:'chest',
       resourceSourceId:res.box.resourceSourceId??res.box.entityId,resourceTokenKey:'gold:'+replayChestTriggerIndex,
       resourceParentKey:res.box.resourceTokenKey??'observed:'+res.box.entityId,friendly:true,enchantments:[]};
      hero.hand.push(token);api.handArrival(hero,token,board,gs);
      replayChestOpened=true;
     }
    }else if(isBounty){
     if(!Number.isSafeInteger(draft.handMax)||draft.handMax<=0||!Array.isArray(draft.hand)||draft.hand.length>draft.handMax)
      stop('sdk-end-turn-bounty-hand-capacity-unobserved');
     const mult=raw.cardId==='BG33_821_G'?2:1;
     for(let m=0;m<mult;m++){
      if(hero.hand.length<draft.handMax){
       const token={entityId:gs.sharedState.currentEntityId++,cardId:null,resourceFamily:'bounty',
        resourceSourceId:raw.id,friendly:true,enchantments:[]};
       hero.hand.push(token);api.handArrival(hero,token,board,gs);
      }
     }
     replayBountyGenerated=true;
    }else replayHook.battlecry(entity,primaryInput);
    if(undeadPrimary&&undeadModel.ready(hero.undeadPlayerBonus)){
     repeatContext.undeadPlayerBonus=structuredClone(hero.undeadPlayerBonus);
     repeatContext.globalInfo={...repeatContext.globalInfo,UndeadAttackBonus:hero.undeadPlayerBonus.attack};
     replayGlobalKeys.add('UndeadAttackBonus');
    }
    const scars=replayHistoryTracked&&scarsModel.currentBattleScarsBinding(repeatContext,id=>cards.getCard(id,false)),
     dispatch=replayHistoryTracked?{}:null;
    invokeBattlecryCallbacks(api,input,gs,bindings.sources,1,dispatch);
    if(scars){
     const expected={...scars,sourceEntityId:raw.id,sourceCardId:raw.cardId,count:dispatch.delta},
      eventStart=repeatContext.transitionEvents?.length??0;
     scarsModel.projectBattleScars(repeatContext,expected);
     const gains=repeatContext.transitionEvents.slice(eventStart),sources=[];
     for(const bound of scars.sources){
      const gain=gains.find(e=>e.targetId===String(bound.carrierEntityId)),target=board.find(e=>e.entityId===bound.carrierEntityId),
       updated=repeatContext.board.find(e=>e.id===bound.carrierEntityId),
       mark=updated.enchantments.find(e=>e.cardId===bound.enchantmentCardId&&(bound.enchantmentEntityId!=null
        ?(e.entityId??e.id)===bound.enchantmentEntityId:e.projectionAttachmentKey===bound.attachmentProjectionKey));
      // This is an intrinsic attached layer, not another permanent buff or
      // stats-change callback. The shared pure projector owns the amounts.
      target.attack+=gain.attack;target.maxAttack+=gain.attack;target.health+=gain.health;target.maxHealth+=gain.health;
      endTurnBattleScarsMarks.set(bound.carrierEntityId,{bound,mark});
      const layer={sourceEntityId:raw.id,targetId:bound.carrierEntityId,zone:'board',attack:gain.attack,health:gain.health,
       kind:'battle-scars-history',lifetime:'while-attached',trigger:'sdk-end-turn-battle-scars',attachmentId:bound.enchantmentEntityId,
       ...(bound.attachmentProjectionKey?{attachmentProjectionKey:bound.attachmentProjectionKey}:{})};
      endTurnBattleScarsGains.push(layer);
      sources.push({...bound,counterAfter:mark.tagScriptDataNum2,attack:gain.attack,health:gain.health});
     }
     endTurnBattleScarsTrace.push({triggerSourceEntityId:source.id,triggerSourceCardId:source.cardId,
      battlecryEntityId:raw.id,battlecryCardId:raw.cardId,dispatch:{...dispatch},sources,
      scope:'conditional-end-turn-current-attached-history-delta',actualGainConfirmed:false});
    }
    if(dispatch)repeatContext.globalInfo={...repeatContext.globalInfo,BattlecriesTriggeredThisGame:dispatch.after};
    if(keywordReference&&JSON.stringify(roster())!==JSON.stringify(keywordReference))stop('sdk-current-battlecry-keywords-require-observation');
   }}finally{api.stats.modifyStats=oldStats;if(oldUndeadTribe)api.utils.hasCorrectTribe=oldUndeadTribe;}
   if(globalStart)for(const [key,delta]of Object.entries(tribal.globalGrowth.delta)){
    if(hero.globalInfo[key]-globalStart[key]!==delta)stop('sdk-beetle-global-repeat-delta-unbound');
    if(tribal.globalGrowth.before[key]!=null){repeatContext.globalInfo={...repeatContext.globalInfo,[key]:hero.globalInfo[key]};replayGlobalKeys.add(key);}
    else repeatContext.flags={...repeatContext.flags,nativeBeetleGrowthFloor:{...repeatContext.flags?.nativeBeetleGrowthFloor,[key]:hero.globalInfo[key]}};
   }
   if(quality){
    // Keep the SDK primary/callback dispatch; the existing bound quality
    // model owns current client amounts, including zero, over SDK constants.
    repeatContext.bloodGemStats={...quality.after};
    hero.globalInfo.BloodGemAttackBonus=quality.after.attack-1;hero.globalInfo.BloodGemHealthBonus=quality.after.health-1;
    repeatContext.globalInfo={...repeatContext.globalInfo,
     BloodGemAttackBonus:hero.globalInfo.BloodGemAttackBonus,BloodGemHealthBonus:hero.globalInfo.BloodGemHealthBonus};
   }
   for(const spent of repeats.consumed||[]){
    const rawTrinket=repeatContext.trinkets.find(e=>e.id===spent.entityId),sdkTrinket=hero.trinkets.find(e=>e.entityId===spent.entityId);
    rawTrinket.tags.TAG_SCRIPT_DATA_NUM_1=0;rawTrinket.scriptDataNum1=0;sdkTrinket.scriptDataNum1=0;
   }
   replayCount+=repeats.count;
   replayEvents.push({sourceEntityId:source.id,battlecryEntityId:raw.id,battlecryCardId:raw.cardId,
    count:repeats.count,trigger:'sdk-end-turn-battlecry',consumed:repeats.consumed||[],
    ...(taughtBinding?.coinAmount?{closingCoins:{spellCardId:taughtBinding.source.spellCardId,
     amount:taughtBinding.coinAmount*repeats.count,spendableGold:0}}:{}),
    ...(incomeBinding?{deferredGold:{amount:incomeBinding.amount,dueIn:incomeBinding.dueIn,currentGoldGain:0,
     futureIncomeConfirmed:false}}:{}),
    ...(refreshBinding?{freeRefresh:{amount:refreshBinding.amount,castCount:refreshBinding.castCount,
     before:refreshBinding.before,after:refreshBinding.after,grantCount:refreshBinding.amount*refreshBinding.castCount,
     counterObserved:refreshBinding.counterObserved,currentGoldGain:0,actualGainConfirmed:false}}:{}),
    ...(upgradeBinding?{upgradeDiscount:{nominalReduction:upgradeBinding.amount*upgradeBinding.count,
     reference:upgradeResult.status==='known'?upgradeResult.expected:null,quoteStatus:upgradeResult.status,
     scope:'conditional-end-turn-current-quote-reference; next-turn-client-quote-unobserved',
     currentGoldGain:0,actualGainConfirmed:false}}:{}),
    ...(spellDiscountBinding?{spellDiscount:{amount:spellDiscountBinding.amount,count:spellDiscountBinding.count,
     scope:'one-next-gold-tavern-spell; next-turn-client-quote-unobserved',currentGoldGain:0,actualGainConfirmed:false}}:{}),
    ...(randomRefreshBinding?{randomRefreshShop:{attack:randomRefreshBinding.attack,health:randomRefreshBinding.health,
     futureApplications:randomRefreshBinding.repeats*repeats.count,currentOwnedStatGain:0,actualGainConfirmed:false}}:{}),
    ...(resource?.resourceType==='TAVERN_SPELL'?{tavernSpellResource:{requested:resource.count*repeats.count,
     arrivals:anonymousSpellArrivals,burned:resource.count*repeats.count-anonymousSpellArrivals,selection:resource.selection,
     scope:'typed-quantity-not-observed-identity',actualGainConfirmed:false}}:{}),
    ...(resource?.resourceType==='MINION'?{minionResource:{requested:resource.count*repeats.count,arrivals:nativeMinionArrivals,
     burned:resource.count*repeats.count-nativeMinionArrivals,
     selection:resource.selection,scope:'conditional-native-arrival-and-merge-world; actual identity requires observation',actualGainConfirmed:false}}:{}),
    ...(quality?{bloodGemQuality:{before:quality.before,after:quality.after}}:{})});
  };
 }
 if(dynamic)unit.scriptDataNum1=amount;
 if(base==='BG35_334')unit.scriptDataNum2=amount;
 // A single random sample is not a deterministic planner transition. Run the
 // SDK on its detached input and publish only when every invoked pick is fixed.
  function syncHealthThreshold(beforeRawHealth,afterRawHealth){
   for(const zone of ['board','hand'])for(const entity of draft[zone]){
    const delta=_reqLifePayment().healthThresholdDelta(entity,draft,beforeRawHealth,afterRawHealth);
    if(!delta||!delta.attack&&!delta.health)continue;
    const target=(zone==='board'?input.playerBoard.board:input.playerBoard.player.hand).find(e=>e.entityId===entity.id);
    if(!target)continue;
    target.attack+=delta.attack;target.maxAttack=target.attack;
    target.health+=delta.health;target.maxHealth+=delta.health;
    if(delta.health<0&&Number.isSafeInteger(entity.tags.DAMAGE))
     entity.tags={...entity.tags,DAMAGE:Math.min(entity.tags.DAMAGE,Math.max(0,target.health-1))};
    healthThresholdEvents.push({sourceEntityId:entity.id,sourceCardId:entity.cardId,targetId:entity.id,zone,
     ...delta,lifetime:'while-owner-health-threshold',trigger:'owner-raw-health-threshold'});
   }
  }
 function applyRecruitHeroDamage(side,damageSource,damage,{rewindAtZero=false}={}){
   // The battle SDK dispatches callbacks only. Recruit payment owns the
   // physical raw-health/armor debit before those native callbacks run.
   const before=heroResources??{rawHealth:draft.rawHealth,armor:draft.armor},
    payment=_reqLifePayment().plan({...before,price:damage});
   const provisionalZero=rewindAtZero&&payment?.afterRawHealth===0&&before.rawHealth>0
    &&draft.board.some(e=>require('./weaver-play-growth').ashenRewindSource(e,id=>cards.getCard(id,false),draft.playerId));
   if(!payment?.allowed&&!provisionalZero){const e=new Error('native-hero-damage-payment-unbound');e.sdkBoundary=true;throw e;}
   side.player.hpLeft=payment.afterEffectiveHealth;
   let thresholdRawHealth=payment.afterRawHealth;
   syncHealthThreshold(before.rawHealth,thresholdRawHealth);
   const originals=new Map();let rollbackApplied=false;
   for(const e of [...side.board,...side.player.trinkets||[]]){
    const impl=api.mappings[e.cardId];if(!impl||originals.has(e.cardId))continue;
    originals.set(e.cardId,impl);
    const reverts=/回溯该伤害|撤消这些伤害/.test(cards.getCard(e.cardId,false)?.text||'');
    api.mappings[e.cardId]={...impl,...Object.fromEntries(['afterHeroDamaged','afterDealDamage']
     .filter(k=>typeof impl[k]==='function').map(k=>[k,(source,input)=>{
      if(source.silenced||source.dormant)return;
      if(k==='afterHeroDamaged'&&api.engine.version==='2.1.5'&&tichondriusIds.has(source.cardId)){
       const observed=draft.board.find(e=>e.id===source.entityId),attack=slotsMod.read(observed,1).value,
        health=slotsMod.read(observed,2).value;
       if(!Number.isSafeInteger(attack)||attack<=0||attack!==health)stop('season15-tichondrius-damage-pair-unobserved');
       source.scriptDataNum1=attack;
      }
      if(k!=='afterHeroDamaged'||!reverts)return impl[k](source,input);
      // SDK rollback callbacks each add the original damage. Recruit damage
      // can be undone only once, while every source keeps its native rider.
      // Limit that first restoration write; nested stat callbacks retain
      // their ordinary hero-health semantics.
      let hp=input.hero.hpLeft,first=true;const ceiling=Math.max(hp,payment.beforeEffectiveHealth);
      Object.defineProperty(input.hero,'hpLeft',{configurable:true,enumerable:true,get:()=>hp,
       set:n=>{if(first)rollbackApplied=true;hp=first?Math.min(n,ceiling):n;first=false;
        const rawHealth=before.rawHealth+hp-payment.beforeEffectiveHealth;
        syncHealthThreshold(thresholdRawHealth,rawHealth);thresholdRawHealth=rawHealth;}});
      const addStatsToBoard=api.utils.addStatsToBoard;
      const currentRewinder=api.engine.version==='2.1.5'&&draft.mode==='solo'&&draft.clientBuild===260747
       &&timewarpedRewinderIds.has(source.cardId);
      try{
       if(currentRewinder){
        // The pinned callback still uses the previous +1/+2. Keep its rollback,
        // Demon targeting and stat propagation with the carried +2/+4.
        const card=cards.getCard(source.cardId,false),fact=_reqDataSeasonCardData().seasonCardData(card?.clientBuild)?.catalog.records[source.cardId];
        if(card?.dbfId!==fact?.identity.dbfId||card?.text!==fact?.printed.templateText)stop('season15-timewarped-rewinder-source-unobserved');
        const healthGain=fact.printed.scriptSlots[2];
        api.utils.addStatsToBoard=(origin,board,hero,attack,health,...rest)=>
         addStatsToBoard(origin,board,hero,attack,origin===source?healthGain:health,...rest);
       }
       const result=impl[k](source,input),discount=_reqHeroDamageDiscount().amount(source,cards);
       if(discount)heroDiscountSources.push({entityId:source.entityId,cardId:source.cardId,amount:discount,damageSourceId:damageSource.entityId});
       return result;
      }finally{
       if(currentRewinder)api.utils.addStatsToBoard=addStatsToBoard;
       Object.defineProperty(input.hero,'hpLeft',{configurable:true,enumerable:true,writable:true,value:hp});
      }
     }]))};
   }
   try{api.heroDamage.dealDamageToHero(damageSource,side.player,side.board,damage,gameState);}
   finally{for(const [id,impl]of originals)api.mappings[id]=impl;}
   const restored=side.player.hpLeft-payment.afterEffectiveHealth;
   if(provisionalZero&&!rollbackApplied){const e=new Error('native-hero-zero-life-rewind-unsettled');e.sdkBoundary=true;throw e;}
   if(rollbackApplied){
    // Roll back the recorded payment, including armor. hpLeft is only the
    // SDK's effective total; any separate healing beyond the undo is life.
    if(restored<payment.price){const e=new Error('native-hero-damage-restoration-unsettled');e.sdkBoundary=true;throw e;}
    heroResources={rawHealth:before.rawHealth+restored-payment.price,armor:before.armor};
   }else heroResources={rawHealth:payment.afterRawHealth+restored,armor:payment.afterArmor};
   syncHealthThreshold(thresholdRawHealth,heroResources.rawHealth);
 }
 const oldPick=api.random.pickRandom,oldPickAlive=api.random.pickRandomAlive,
  oldMultiPick=api.random.pickMultipleRandomAlive;
 const activeTaughtNature=taughtSpell==='BG28_845'||replayTaughtNature,activeTaughtStaff=taughtSpell==='BG28_886'||replayTaughtStaff||endStaff;
 const activeTaughtSanctify=taughtSpell==='BG33_817'||replayTaughtSpells.has('BG33_817');
 const originalTaughtSanctify=activeTaughtSanctify?api.mappings.BG33_817.castTavernSpell:null;
 if(originalTaughtSanctify){
  const printed=cards.getCard('BG33_817',false).scriptNums;
  api.mappings.BG33_817.castTavernSpell=(cardId,cast)=>cast.source?.cardId==='BG33_890t'
   ?require('./season15/timewarp-mycologist').castLearnedSanctify(api,originalTaughtSanctify,cardId,cast,printed)
   :originalTaughtSanctify(cardId,cast);
 }
 const originalTaughtNature=activeTaughtNature?api.mappings.BG28_845.castTavernSpell:null;
 if(originalTaughtNature)api.mappings.BG28_845.castTavernSpell=(cardId,cast)=>
  _reqNatureBlessing().castWithCurrentTypes(cardId,cast,natureTypes,id=>cards.getCard(id,false));
 const originalTaughtStaff=api.mappings.BG28_886;
 if(activeTaughtStaff)api.mappings.BG28_886={castTavernSpell:(cardId,cast)=>{
  const staff=require('./spell-specialists').staffOfEnrichment,printed=catalogRecords.BG28_886.printed.scriptSlots;
  if(!staff.definitionMatches(cards.getCard(cardId,false))){const error=new Error('sdk-taught-staff-definition-unbound');error.sdkBoundary=true;throw error;}
  const pair={attack:printed[0]+cast.hero.globalInfo.TavernSpellAttackBuff,health:printed[1]+cast.hero.globalInfo.TavernSpellHealthBuff},
   currentShop=draft.shop.map(e=>{const actual=cast.otherBoard.find(m=>m.entityId===e.id);
    return actual?{...e,tags:{...e.tags,ATK:actual.attack,HEALTH:actual.health}}:e;}),
   rows=staff.currentShopRows({...draft,shop:currentShop});
  if(!rows){const error=new Error('staff-current-shop-unobserved');error.sdkBoundary=true;throw error;}
  // Already inside the native cast: use its current source and Bob's side,
  // retaining intrinsic recipient callbacks without dispatching our board.
  for(const entity of rows){const actual=cast.otherBoard.find(m=>m.entityId===entity.id);
   api.stats.modifyStats(actual,cast.source,pair.attack,pair.health,[],cast.otherHero,cast.gameState);}
  draft.shopRaceBuffs=_reqShopRaceBuffLedger().plannedAllShop(draft.shopRaceBuffs,draft,endStaff?source.id:cast.source?.entityId??source.id,pair);
 }};
 const oldGem=api.gems.playBloodGemsOn,keywordGemRecipients=new Set();
 const oldArrival=api.handInventory.addCardsInHand,temporaryArrivalGains=new Map();let capacityTouched=false;
 // Both typed arrivals and native SDK generators use the same original
 // dispatcher. Keep its listener/quest order; observe only Captain's own hook.
 api.handInventory.addCardsInHand=require('../engine/adapters/engine-volumizer-adapter').adaptHandGenerator(api.handInventory,api.handArrival.addCardsInHand);
 if(!hasPrimary&&isNativeEndResource(source,draft)){
  const currentRandomTavern=api.engine.version==='2.1.5'&&base==='BG28_595';
  if(currentRandomTavern){
   gameState.cardsData=Object.create(cardsData);
   gameState.cardsData.getRandomTavernSpell=()=>null;
  }
  const originalArrival=api.handInventory.addCardsInHand;let primaryBatch=false;
  api.handInventory.addCardsInHand=(hero,board,requested,gs,...rest)=>{
   let satelliteBatch=false;
   if(!primaryBatch&&Array.isArray(requested)){
    primaryBatch=true;
    if(base==='BG35_433'){
     const count=source.cardId.endsWith('_G')?2:1;
     // SDK773 compares its minion ID to the spell ID and requests booleans.
     // Bind the frozen token, preserving its original arrival dispatcher.
     if(requested.length!==count||requested.some(cid=>cid!==false&&cid!=='BG20_GEM_Reborn')
      ||!require('../data/blood-gem-family').definitionBound(cards.getCard('BG20_GEM_Reborn',false))){
      const error=new Error('sdk-reborn-gem-native-primary-unbound');error.sdkBoundary=true;throw error;
     }
     requested=Array(count).fill('BG20_GEM_Reborn');
    }
    if(endSupply.isSellemental(draft,source.cardId)){
     requested=endSupply.sellementalRequest(requested,source.cardId);
     if(!requested){const error=new Error('sdk-end-turn-sellemental-native-request-unbound');error.sdkBoundary=true;throw error;}
    }
    if(base==='BG34_Giant_603'&&requested.every(id=>id==null))
     return api.handArrival.addTypedSpellsInHand(hero,board,statSpellCount,source.id,gs,{minionStats:true});
    if(['BG28_595','BG31_178'].includes(base)&&requested.every(id=>id==null)){
     if(currentRandomTavern)gs.cardsData=cardsData;
     return api.handArrival.addTypedSpellsInHand(hero,board,requested.length,source.id,gs);
    }
    if(moonsteel){
     if(!requested.length||requested.some(id=>id!==moonsteel.cardId)){
      const error=new Error('sdk-moonsteel-primary-request-unbound');error.sdkBoundary=true;throw error;
     }
     // Keep the original hook and insertion callbacks, adapting only its
     // outdated count and printed satellite stats to this frozen client text.
     requested=Array(moonsteel.count).fill(moonsteel.cardId);satelliteBatch=true;
    }
    // A selected detached world is still not an observed generated minion.
    // Its automatic triple/arrival order cannot use this SDK combat helper's
    // ordinary hand insertion as a complete recruit acquisition transition.
    const copies=require('./copy-eligibility'),incoming=new Map();
    for(const cid of requested.slice(0,Math.max(0,draft.handMax-draft.hand.length))){
     if(!copies.copyEligibility({cardId:cid,tags:{CARDTYPE:'MINION'}},cards).eligible)continue;
     incoming.set(cid,(incoming.get(cid)||0)+1);
     if(copies.eligibleCopies([...draft.board,...draft.hand],cid,cards).length+incoming.get(cid)>=copies.requiredCopies(draft,{cardId:cid},cards)){
      const error=new Error('sdk-end-turn-generated-minion-triple-order-unobserved');error.sdkBoundary=true;throw error;
     }
    }
   }
   if(satelliteBatch)requested=requested.map(cid=>({...api.utils.buildSingleBoardEntity(cid,hero,board,
    gs.allCards,true,gs.sharedState.currentEntityId++,false,gs.cardsData,gs.sharedState,null),
    attack:moonsteel.quality,health:moonsteel.quality,maxAttack:moonsteel.quality,maxHealth:moonsteel.quality}));
   return originalArrival(hero,board,requested,gs,...rest);
  };
 }
 if(smallerCapacity){
  const originalArrival=api.handInventory.addCardsInHand;
  api.handInventory.addCardsInHand=(...args)=>{capacityTouched=true;return originalArrival(...args);};
 }
 gameState.recruitCaptainArrival=(captain,apply)=>{
  if(captain.silenced===true||captain.dormant===true)return;
  const before=captain.health,result=apply(),health=captain.health-before;
  temporaryArrivalGains.set(captain.entityId,(temporaryArrivalGains.get(captain.entityId)||0)+health);
  return result;
 };
 const oldArrivalStats=api.stats.modifyStats,arrivalRestores=[];
 if(primaryArrivals||nativeCharismaArrival){
  // The recruit transaction advances this counter once using all delivered cards.
  for(const cardId of new Set(draft.board.map(e=>e.cardId).filter(managedRecruitArrival))){
   const impl=api.mappings[cardId],original=impl?.onCardAddedToHand;
   if(!original||arrivalRestores.some(entry=>entry.impl===impl))continue;
   arrivalRestores.push({impl,original});
   impl.onCardAddedToHand=()=>{};
  }
 }
 {
  // SDK773 uses an all-board helper and a doubled golden amount. Keep its
  // original callback, adapting current pirate recipients, source amounts,
  // and two whole golden passes before stat-change callbacks run.
  api.stats.modifyStats=(target,origin,attack,health,...rest)=>{
   const identity=identityArrivals.get(origin?.entityId);
   if(identity&&identity.cardId===origin?.cardId){
    const pair=identity.targets.get(target.entityId);
    return pair?oldArrivalStats(target,origin,...pair,...rest):undefined;
   }
   const bound=arrivalPeggies.get(origin?.entityId);
   if(!bound||bound.cardId!==origin.cardId)return oldArrivalStats(target,origin,attack,health,...rest);
   if(!bound.pirates.has(target.entityId))return;
   return oldArrivalStats(target,origin,...bound.pair,...rest);
  };
  const seenArrivalImplementations=new Set();
  for(const cardId of ['BG34_Giant_327','BG34_Giant_327_G','BG25_032','BG25_032_G']){
   const impl=api.mappings[cardId],original=impl.onCardAddedToHand;
   if(seenArrivalImplementations.has(impl))continue;seenArrivalImplementations.add(impl);
   arrivalRestores.push({impl,original});
   impl.onCardAddedToHand=(entity,input)=>{
    // Validate only when an arrival actually fires. A full hand with no
    // acquisition must not block an unrelated primary over unknown amounts.
    const bound=bindPeggyArrival(draft,entity,input.board,cards);arrivalPeggies.set(entity.entityId,bound);
    const oldRandomTarget=api.utils.getRandomAliveMinion;
    // The original Peggy callback chooses a living other minion. Adapt only
    // its tribe view to the bound current recipients, keeping native random
    // dispatch and a separate choice for each golden pass.
    if(/^BG25_032(?:_G)?$/.test(entity.cardId))api.utils.getRandomAliveMinion=(board,hero,_race,gs,origin)=>
     oldRandomTarget(board.filter(e=>bound.pirates.has(e.entityId)),hero,undefined,gs,origin);
    try{for(let i=0;i<bound.repeats;i++)original(entity,input);}
    finally{api.utils.getRandomAliveMinion=oldRandomTarget;}
   };
  }
  for(const cardId of ['BG25_922','BG25_922_G','BG32_234','BG32_234_G','BG35_MagicItem_713']){
   const impl=api.mappings[cardId],original=impl.onCardAddedToHand;
   if(seenArrivalImplementations.has(impl))continue;seenArrivalImplementations.add(impl);
   arrivalRestores.push({impl,original});
   impl.onCardAddedToHand=(entity,input)=>{
    if(primaryArrivals?.partialMinionIdentity&&input.addedCard?.recruitAnonymousMinion===true
     &&(entity.cardId.replace(/_G$/,'')==='BG25_922'||!input.addedCard.recruitMinionRace)){
     partialArrivalSources.add(entity.cardId+':'+entity.entityId);return;
    }
    const bound=bindIdentityArrival(draft,entity,input,cards);identityArrivals.set(entity.entityId,bound);
    const oldTribe=api.utils.hasCorrectTribe;
    api.utils.hasCorrectTribe=(target,hero,race,...rest)=>target===input.addedCard&&race===api.engine.Race.PIRATE
     ?bound.addedIsPirate:oldTribe(target,hero,race,...rest);
    try{return original(entity,input);}finally{api.utils.hasCorrectTribe=oldTribe;}
   };
  }
 }
 const oldOnBoardDeity=api.deity.getOnBoardDeity,oldBuffDeity=api.deity.buffYourDeity;
 if(arrivalDeityPairs.size)api.deity.buffYourDeity=(hero,board,origin,attack,health,...rest)=>{
  const pair=arrivalDeityPairs.get(origin?.entityId);
  return oldBuffDeity(hero,board,origin,pair?.attack??attack,pair?.health??health,...rest);
 };
 // Recruit callbacks may receive a narrow card-function service rather than
 // the full combat catalog. Reuse the existing current lookup repair only
 // during these already source-bound deity projections, then restore it.
 if(primaryDeity||primaryArrivals||nativeCharismaArrival||primaryDiscard||spellCast&&['BG36_108','BG36_108_G','BG36_111','BG36_111_G'].includes(source.cardId))
  api.deity.getOnBoardDeity=(board,cards)=>_reqEngineCurrentDeityAdapter().findCurrentOnBoardDeity(board,cards,api.deity);
 // Quantity probe invokes the original primary without creating a chosen
 // reward or running its identity-dependent arrival callbacks. Real arrivals
 // remain an observation boundary and use the existing receipt machinery.
 if(primaryRally?.resourceRequests)api.handInventory.addCardsInHand=(_hero,_board,ids)=>{
  primaryRally.resourceRequests.push(...ids);
 };
 // SDK773 Charlga still says one/two gems; the frozen current card says
 // two/four. Keep the upstream effect and callbacks, adapt its source amount.
 if(base==='BG20_303'||api.engine.version==='2.1.5')api.gems.playBloodGemsOn=(origin,target,quantity,board,owner,...rest)=>{
  const keywordGem=origin?.cardId==='BG37_034'||origin?.cardId==='BG37_034_G';
  if(keywordGem&&!owner.bloodGemStatsKnown)
   throw Object.assign(Error('sdk-current-blood-gem-strength-unobserved'),{sdkBoundary:true});
  const count=base==='BG20_303'&&origin?.entityId===source.id?(source.cardId.endsWith('_G')?4:2):quantity;
  const result=oldGem(origin,target,count,board,owner,...rest);
  if(keywordGem)keywordGemRecipients.add(target.entityId);
  return result;
 };
 api.random.pickRandom=pool=>chromadrakeReplay&&pool===api.chromadrakeIds&&input.playerBoard.player.hand.length>=draft.handMax
  ?null:pickProjected(pool,random);
 // SDK pickRandomAlive closes over its local picker. Route its unchanged
 // alive pool through the same explicit-target/random-world binding.
 api.random.pickRandomAlive=(pool,origin)=>api.random.pickRandom(pool.filter(e=>e.health>0&&!e.definitelyDead),origin);
 if(recruitDeathEffects)api.random.pickMultipleRandomAlive=(pool,quantity)=>{
  const available=pool.filter(e=>e.health>0&&!e.definitelyDead),chosen=[];
  for(let i=0;i<quantity&&available.length;i++){
   const target=pickProjected(available,random,{probabilityKnown:false});
   chosen.push(target);available.splice(available.indexOf(target),1);
  }
  return chosen;
 };
 const thresholdRestores=[],thresholdDeferred=new Set(),temporaryGemVenomous=new Set();let deepBluesProjection=null;
 if(automaticGems){
  const seen=new Set();for(const cid of ['BG25_039','BG25_039_G']){
   const impl=api.mappings[cid];if(!impl||seen.has(impl))continue;seen.add(impl);
   const hook='playedBloodGemsOnMe',original=impl[hook];thresholdRestores.push({shield:impl,hook,original});
   impl[hook]=function(entity,...args){const before=entity.venomous,result=original.call(this,entity,...args);
    if(!before&&entity.venomous)temporaryGemVenomous.add(entity.entityId);return result;};
  }
 }
 for(const entity of [...input.playerBoard.board,...input.opponentBoard.board,...input.playerBoard.player.hand])
  if(thresholdRules.IDS.has(entity.cardId))thresholdRules.bindNative(entity,thresholdBindings.get(entity.entityId),draft);
 {
  const seen=new Set();
  for(const id of ['BG35_814','BG35_814_G']){
   const shield=api.mappings[id];if(!shield||seen.has(shield))continue;seen.add(shield);
   for(const hook of ['onStatsChanged','onSpawned']){
    const original=shield[hook];if(typeof original!=='function')continue;
    thresholdRestores.push({shield,hook,original});
    shield[hook]=function(entity,input,...rest){
     if(hook==='onSpawned'||input?.target?.entityId===entity.entityId){
      const binding=entity===gildingThresholdSource?.entity?gildingThresholdSource.binding
       :thresholdBindings.get(entity.entityId);
      if(binding?.remaining===0||binding?.remaining===1&&binding.threshold===6){
       if(binding.remaining===0)entity.abiityChargesLeft=0;return original.call(this,entity,input,...rest);
      }
      if(binding?.threshold===6&&entity.attack<6)return;
      thresholdDeferred.add(entity.entityId);return;
     }
     return original.call(this,entity,input,...rest);
    };
   }
  }
 }
 const auraGlobalBefore=primaryBoardEntry||primaryGoldenPlay||primaryGoldSpend||primaryElementalPlay||primaryRemoval||primaryRecruitDeath||replayDeathrattle?{...input.playerBoard.player.globalInfo}:null;
 const applyRecruitDeath=(afterDeath=null)=>{
  const side=input.playerBoard,other=input.opponentBoard,target=side.board.find(e=>e.entityId===(primarySacrifice??primaryRecruitDeath).targetId),
   previous=new Set(side.board.map(e=>e.entityId)),attackBefore=currentAttackBoard(side);
  if(!target){const error=Error("recruit-death-owned-target-unobserved");error.sdkBoundary=true;throw error;}
  if(primaryRecruitDeath?.captureSummonCopy){
   const copy=api.utils.copyEntity(target);
   api.auraHelpers.removeAurasFromSelf(copy,side.board,side.player,gameState,true,true,false);
   copy.health=copy.maxHealth;
   copy.pendingAttackBuffs=[];
   primaryRecruitDeath.captureSummonCopy(copy);
  }
  if(primarySacrifice)api.recruitKeywords.reborn.updateReborn(target,true,side.board,side.player,other.player,gameState);
  target.definitelyDead=true;
  const originalReborn=api.reborn.handleRebornForEntity,originalRetained=api.blanchy.buildSinrunnerBlanchyRebornEntity;
  api.blanchy.buildSinrunnerBlanchyRebornEntity=(dead,...args)=>{
   retainedRebornOrigins.add(dead.entityId);return originalRetained(dead,...args);
  };
  api.reborn.handleRebornForEntity=(...args)=>{
   const dead=args[2],originalBlanchy=api.blanchy.isSinrunnerBlanchy;
   api.blanchy.isSinrunnerBlanchy=cardId=>!(dead.silenced===true&&cardId===dead.cardId)&&originalBlanchy(cardId);
   try{return originalReborn(...args);}finally{api.blanchy.isSinrunnerBlanchy=originalBlanchy;}
  };
  const portraitSources=(primaryRecruitDeath??primarySacrifice)?.portraitSources;
  try{if(primaryRecruitDeath||portraitSources?.length)invokeRecruitDeath(api,side,other,gameState,cards,recruitDeathUnpriced,draft,target,{
   portraitSources,portraitBeforeDeathrattle:!!primarySacrifice||primaryRecruitDeath?.portraitBeforeDeathrattle===true||primaryTavernSpell?.mode==='butchering',
   originalHandCopies:primaryRecruitDeath?.originalHandCopies??null});
   else api.deaths.processMinionDeath(side.board,side.player,other.board,other.player,gameState);}
  finally{api.reborn.handleRebornForEntity=originalReborn;api.blanchy.buildSinrunnerBlanchyRebornEntity=originalRetained;}
  if(primarySacrifice&&side.board.includes(unit))api.stats.modifyStats(unit,unit,primarySacrifice.attack,primarySacrifice.health,side.board,side.player,gameState);
  for(const next of side.board)if(!previous.has(next.entityId))nativeBoardOrigins.set(next.entityId,target.entityId);
  syncCurrentAttackQuest(side,attackBefore);
  afterDeath?.();
  // Recruit deathrattle births can triple after their stat callbacks settle.
  const triples=_reqTripleReward(),summonedTripleCard=primaryRecruitDeath&&triples.recruitDeathTripleCard(target.cardId);
  if(summonedTripleCard)mergeRecruitSummons(side,target,previous,summonedTripleCard,'native-recruit-death-board-arrival',merged=>{
    if(merged.status==='observation-boundary')recruitDeathUnpriced.add('recruit-death-summon-merge-stats-unobserved:'+merged.reasons[0]);
    if(merged.status==='unsupported')recruitDeathUnpriced.add('recruit-death-summon-merge-unmodeled:'+merged.reasons[0]);
  });
 };

 function mergeRecruitSummons(side,actor,previous,product,generationScope,onResult){
  const beforeMerge=currentAttackBoard(side),born=side.board.filter(e=>!previous.has(e.entityId)&&e.cardId===product);
  for(const arrived of born){
   if(!side.board.includes(arrived))continue;
   const merged=_reqTripleReward().projectNativeHeldMerge(arrived,{
    board:side.board,hero:side.player,gameState,source:actor,arrivalZone:'PLAY',generationScope,
    copyPicker:choices=>pickProjected(choices,random,{probabilityKnown:false})
   },draft,cards,api);
   onResult(merged);
  }
  syncCurrentAttackQuest(side,beforeMerge);
 }

 const nativeStatQuestUnknown=new Map(),nativeAttackQuestTotals=new Map(),oldQuestProgress=api.quest.onQuestProgressUpdated,
  questAttackKnown=draft.board.every(e=>Number.isSafeInteger(e.tags?.ATK)&&e.tags.ATK>=0);
 // The fixed stat callbacks use ++ on quest progress. Missing current fields
 // are unknown, not zero; isolate only an actual call for these two quests.
 api.quest.onQuestProgressUpdated=function(hero,quest,...args){
  const cardId=quest.CardId??quest.cardId;let attackTotal=null;
  if(hero===input.playerBoard.player&&['BG24_Quest_123','BG27_Quest_801'].includes(cardId)){
   const missingFields=['ProgressCurrent','ProgressTotal','RewardDbfId'].filter(key=>
    !Number.isSafeInteger(quest[key])||quest[key]<(key==='ProgressCurrent'?0:1));
   if(missingFields.length){
    nativeStatQuestUnknown.set(quest,{entityId:quest.entityId??quest.id??null,cardId,missingFields});return;
   }
   if(cardId==='BG27_Quest_801'&&gameState.recruitStatQuestAttackTotal){
    const board=args[0];
    if(!questAttackKnown||board.some(e=>!Number.isSafeInteger(e.attack)||e.attack<0)){
     nativeStatQuestUnknown.set(quest,{entityId:quest.entityId??quest.id??null,cardId,missingFields:['BoardAttack']});return;
    }
    // The opt-in native slot calls here at its original position among the
    // quests, after stat listeners. This quest tracks the current warband
    // total, not a count of stat updates. Keep SDK completion/reward effects.
    attackTotal=board.reduce((sum,e)=>sum+e.attack,0);
    quest.ProgressCurrent=attackTotal-1;
   }
  }
  const result=oldQuestProgress.call(this,hero,quest,...args);
  if(attackTotal!==null)nativeAttackQuestTotals.set(quest,attackTotal);
  return result;
 };
 function currentAttackBoard(side){return side.board.map(e=>[e.entityId,e.attack]);}
 function syncCurrentAttackQuest(side,before=null){
  if(before&&before.length===side.board.length&&before.every(([id,attack],i)=>side.board[i].entityId===id&&side.board[i].attack===attack))return;
  const total=questAttackKnown&&side.board.every(e=>Number.isSafeInteger(e.attack)&&e.attack>=0)
   ?side.board.reduce((sum,e)=>sum+e.attack,0):null;
  for(const quest of (side.player.questEntities||[]).filter(q=>(q.CardId??q.cardId)==='BG27_Quest_801')){
   if(nativeStatQuestUnknown.has(quest)||total!==null&&nativeAttackQuestTotals.get(quest)===total)continue;
   if(side.player.questEntities.includes(quest))api.quest.onQuestProgressUpdated(side.player,quest,side.board,gameState);
  }
 }
 const jungleKing = require('./spell-trigger-source');
 const summonListeners = new Map();
 const boundSummonProviders = new Set();
 for (const provider of input.playerBoard.board) {
  if (!jungleKing.jungleKingIds.has(provider.cardId)) continue;
  const implementation = api.mappings[provider.cardId];
  if (!summonListeners.has(implementation)) summonListeners.set(implementation, implementation.afterOtherSpawned);
  const unit = draft.board.find(unit => unit.id === provider.entityId && unit.cardId === provider.cardId);
  const pair = jungleKing.jungleKingPair(unit, draft.playerId, id => cards.getCard(id, false));
  if (!pair) continue;
  provider.scriptDataNum1 = pair.attack;
  provider.scriptDataNum2 = pair.health;
  boundSummonProviders.add(provider);
 }
 const summonGrowthUnknown = new Set();
 const warbandRule = api.engine.version==='2.1.5'&&draft.mode==='solo'
  &&draft.board.some(row=>row.cardId==='BG37_400'||row.cardId==='BG37_400_G') ? api.mappings.BG37_400 : null;
 const warbandHooks = warbandRule ? ['onSpawned','onOtherSpawned'].map(hook=>[hook,warbandRule[hook]]) : [];
 const warbandRewards = new Set(), completedWarbandMissions = new Set(), unobservedWarbandMissions = new Set();
 if(warbandRule)for(const row of draft.board){
  if(api.mappings[row.cardId]!==warbandRule)continue;
  const reward=require('../data/season15-mission-rewards').fullWarbandReward(draft,row,id=>cards.getCard(id,false));
  if(reward)warbandRewards.add(row.id);
 }
 const nativeSummonEvents=[],summons=require(path.join(api.dir,'dist/simulation/add-minion-to-board')),
  oldAddMinionToBoard=summons.addMinionToBoard,
  recordSummon=(entity,origin)=>nativeSummonEvents.push({kind:'recruit-minion-summoned',summonCount:1,
   owner:draft.playerId,entityId:entity.entityId,cardId:entity.cardId,sourceEntityId:source.id,
   invocationSourceEntityId:source.id,origin,attack:0,health:0});
 const elementalKeywordReasons=[];
 try{
  for(const [hook,original] of warbandHooks)warbandRule[hook]=function(carrier,args){
   if(args.gameState!==gameState||args.hero!==input.playerBoard.player)return original.call(this,carrier,args);
   if(args.board.length!==7||carrier.silenced||carrier.dormant||carrier.scriptDataNum1===0)return;
   if(!warbandRewards.has(carrier.entityId)){
    unobservedWarbandMissions.add(carrier.entityId);
    return;
   }
   const result=original.call(this,carrier,args);
   if(carrier.scriptDataNum1===0)completedWarbandMissions.add(carrier.entityId);
   return result;
  };
  for (const [implementation, afterSpawn] of summonListeners) {
   implementation.afterOtherSpawned = function(provider, args) {
    if (args.gameState !== gameState || args.hero !== input.playerBoard.player)
     return afterSpawn.call(this, provider, args);
    if (provider.silenced || provider.dormant
      || !api.utils.hasCorrectTribe(args.spawned, args.hero, api.engine.Race.BEAST, gameState.anomalies, cards)) return;
    if (!boundSummonProviders.has(provider)) {
     summonGrowthUnknown.add('recruit-jungle-king-summon-growth-unobserved:' + provider.entityId);
     return;
    }
    return afterSpawn.call(this, provider, args);
   };
  }
  summons.addMinionToBoard=function(board,hero,otherBoard,otherHero,index,entity,state,...rest){
   // The fixed primitive inserts before invoking aura/spawn callbacks. Count
   // that insertion even when a later callback immediately removes the body.
   if(state===gameState&&hero===input.playerBoard.player)recordSummon(entity,'native-add-minion');
   return oldAddMinionToBoard.call(this,board,hero,otherBoard,otherHero,index,entity,state,...rest);
  };
  withActiveCallbacks(api,[...input.playerBoard.board,...input.opponentBoard.board],()=>{if(battlecry){
  invokeBattlecryCallbacks(api,input,gameState,battlecry.sources,battlecry.count,battlecry.historyDispatch);
 }else if(primaryArrivals){
  // Quantity is already bound by the primary acquisition model. Dispatch the
  // original callbacks without creating inventory or choosing unknown cards.
  const side=input.playerBoard;
  // The primary transition already transferred these known entities. Expose
  // them to native acquisition callbacks one at a time: a first arrival must
  // not see a later stolen card as an already owned duplicate (Fireworks).
  const stagedIds=primaryArrivals.entries?primaryArrivals.entries.filter(e=>e.entityId!=null||e.projectedEntityId!=null).map(e=>e.entityId??e.projectedEntityId)
   :primaryArrivals.entityIds?.length>1?primaryArrivals.entityIds:null,
   staged=stagedIds&&new Map(stagedIds.map(id=>[id,side.player.hand.find(e=>e.entityId===id)]));
  if(staged)side.player.hand=side.player.hand.filter(e=>!staged.has(e.entityId));
  for(let i=0;i<primaryArrivals.count;i++){
   const entry=primaryArrivals.entries?.[i],entityId=entry?.entityId??entry?.projectedEntityId??primaryArrivals.entityIds?.[i]??primaryArrivals.projectedEntityIds?.[i],
    spell=entry?.spellCardId??primaryArrivals.spellCardIds?.[i],hasSpell=entry?Object.hasOwn(entry,'spellCardId'):primaryArrivals.spellCardIds!=null,
    added=entityId!=null?(staged?staged.get(entityId):side.player.hand.find(e=>e.entityId===entityId)):entry&&Object.hasOwn(entry,'minionRace')
     ?{recruitAnonymousMinion:true,recruitMinionRace:entry.minionRace}:entry?.unknownMinion===true?null:hasSpell
     ?spell==null?{recruitSpellOnly:true}:{cardId:spell}:null;
   if(entityId!=null&&!added){const error=new Error('sdk-current-arrival-owned-card-unobserved');error.sdkBoundary=true;throw error;}
   if(staged&&entityId!=null)side.player.hand.push(added);
   api.handArrival(side.player,added,side.board,gameState);
  }
 }else if(primaryElementalPlay){
  const side=input.playerBoard,key='FrostlingBonus',before=knownGlobals[key],providers=new Set(primaryElementalPlay.providerIds),
   zeroElementalAura=knownGlobals.ElementalAttackBuff===0&&knownGlobals.ElementalHealthBuff===0,
   args={board:side.board,hero:side.player,otherBoard:input.opponentBoard.board,otherHero:input.opponentBoard.player,
    gameState,applyAttackAuras:true,applyHealthAuras:true,recruitElementalPlayIncrement:true};
  if(Number.isSafeInteger(before)&&before>=0)side.player.globalInfo[key]=before+1;
  for(const provider of [...side.board,...side.player.hand])if(providers.has(provider.entityId)){
   if(!zeroElementalAura){elementalPlayUnpriced.push('frostling-elemental-aura-composition-unobserved:'+provider.cardId+':'+provider.entityId);continue;}
   api.mappings[provider.cardId].onSpawned(provider,args);
  }
 }else if(primaryGoldSpend){
  const side=input.playerBoard,key='GoldSpentThisGame',before=knownGlobals[key],cost=primaryGoldSpend.cost,
   known=Number.isSafeInteger(before)&&before>=0,providers=new Set(primaryGoldSpend.providerIds),
   remainder=primaryGoldSpend.remainder,
   steps=known?Math.floor((before+cost)/3)-Math.floor(before/3)
    :Number.isSafeInteger(remainder)&&remainder>=0&&remainder<3?Math.floor((remainder+cost)/3):cost%3===0?cost/3:null,
   args={board:side.board,hero:side.player,otherBoard:input.opponentBoard.board,otherHero:input.opponentBoard.player,
    gameState,applyAttackAuras:true,applyHealthAuras:true,recruitGoldSpendGrowthSteps:steps};
  if(known)side.player.globalInfo[key]=before+cost;
  for(const provider of [...side.board,...side.player.hand])if(providers.has(provider.entityId)){
   if(steps===null){goldSpendUnpriced.push('gold-spend-history-threshold-unobserved:'+provider.cardId+':'+provider.entityId);continue;}
   api.mappings[provider.cardId].onSpawned(provider,args);
  }
 }else if(primaryGoldenPlay){
  const side=input.playerBoard,key='GoldenMinionsPlayedThisGame',providers=new Set(primaryGoldenPlay.providerIds),
   args={board:side.board,hero:side.player,otherBoard:input.opponentBoard.board,otherHero:input.opponentBoard.player,
    gameState,applyAttackAuras:true,applyHealthAuras:true,recruitGoldenPlayIncrement:true};
  // The physical play owns one history increment; each existing carrier uses
  // only this event's native aura increment, never the full historical layer.
  if(Number.isSafeInteger(knownGlobals[key])&&knownGlobals[key]>=0)side.player.globalInfo[key]=knownGlobals[key]+1;
  for(const provider of [...side.board,...side.player.hand])if(providers.has(provider.entityId))
   api.mappings[provider.cardId].onSpawned(provider,args);
 }else if(primaryWarbandChange){
  // The caller already applied the real owned-board transformation. This
  // event only re-evaluates the current-total quest, without stat/spawn hooks.
  syncCurrentAttackQuest(input.playerBoard);
 }else if(primaryBoardEntry){
  const side=input.playerBoard,spawned=side.board.find(e=>e.entityId===primaryBoardEntry.targetId),
   args={board:side.board,hero:side.player,otherBoard:input.opponentBoard.board,otherHero:input.opponentBoard.player,
    gameState,applySelfAuras:true,applyAttackAuras:true,applyHealthAuras:true},
   tyrant=id=>/^BG31_361(?:_G)?$/.test(id),
   entryArgs=entity=>primaryBoardEntry.physicalBeastEntry===true&&tyrant(entity.cardId)
    ?{...args,recruitPhysicalBeastEntry:true}:args;
  if(primaryBoardEntry.physicalEntry===true)recordSummon(spawned,'physical-hand-entry');
  // One physical Beast entry owns the history increment. Each Tyrant still
  // receives its native stat operation; nested callbacks see the new total.
  if(primaryBoardEntry.physicalBeastEntry===true&&Number.isSafeInteger(knownGlobals.BeastsSummonedThisGame)&&knownGlobals.BeastsSummonedThisGame>=0)
   side.player.globalInfo.BeastsSummonedThisGame=knownGlobals.BeastsSummonedThisGame+1;
  // The SDK exposes only the full self-aura pass, which also replays carried
  // hand/global layers and minion hooks. Its two fixed quest-reward branches
  // are the board-only increment for these already-bound active providers.
  for(const binding of primaryBoardEntry.questRewardProviders||[]){
   if(binding.cardId===ATTACK_DEATH_QUEST_REWARD)applyQuestAttackDeathAura(spawned,gameState);
   else{spawned.attack+=binding.attack;spawned.health+=binding.health;}
  }
  if(primaryBoardEntry.own){
   const hook=api.mappings[spawned.cardId];
   withCurrentAuraAmounts(api,source,side.player,'onSpawned',()=>{
    hook.onSpawnedBoardAura?.(spawned,args);hook.onSpawned?.(spawned,entryArgs(spawned));
   });
  }
  const providers=new Set([...primaryBoardEntry.providerIds,...(primaryBoardEntry.otherSpawnedProviderIds||[])]);
  for(const provider of [...side.board,...side.player.hand])if(providers.has(provider.entityId))
   api.mappings[provider.cardId].onOtherSpawned(provider,{...entryArgs(provider),spawned});
  for(const binding of primaryBoardEntry.trinketProviders||[]){
   const trinket=side.player.trinkets.find(e=>e.entityId===binding.entityId&&e.cardId===binding.cardId);
   api.mappings[binding.cardId].onOtherSpawned(trinket,{...args,spawned});
  }
  for(const provider of side.board)if(primaryBoardEntry.afterOtherSpawnedProviderIds?.includes(provider.entityId))
   api.mappings[provider.cardId].afterOtherSpawned(provider,{...args,spawned,applySelfAuras:false});
  // Entry changes the current warband total even without a stat-gain hook.
  // Preserve the native completion/reward path and unknown-counter wrapper.
  syncCurrentAttackQuest(side);
 }else if(primaryRemoval){
  // Removal is neither a sale nor a death. Native despawn withdraws auras
  // without dispatching Deathrattles, Reborn or on-sale rewards.
  if(active(source)&&/^BG33_842(?:_G)?$/.test(source.cardId)&&!Number.isSafeInteger(knownGlobals.BeastsSummonedThisCombat))
   throw Object.assign(new Error('native-raptor-departure-current-combat-counter-unobserved'),{sdkBoundary:true});
  const side=input.playerBoard,index=side.board.findIndex(e=>e.entityId===primaryRemoval.targetId),
   remove=()=>api.auraRemoval.removeMinionFromBoard(side.board,side.player,index,gameState);
  if(active(source))withCurrentAuraAmounts(api,source,side.player,'onDespawned',remove);else remove();
  syncCurrentAttackQuest(side);
 }else if(primaryTriple){
  const hero=input.playerBoard.player,board=input.playerBoard.board,
   arrived=hero.hand.find(e=>e.entityId===primaryTriple.incomingId),attackBefore=currentAttackBoard(input.playerBoard);
  tripleProjection=_reqTripleReward().projectNativeHeldMerge(arrived,
   {board,hero,gameState,source:unit,acquisition:primaryTriple.acquisition,
    generationScope:primaryTriple.generationScope,combatArrival:primaryTriple.combatArrival},draft,cards,api);
  if(tripleProjection.status!=='modeled'){
   const error=Error(tripleProjection.reasons?.[0]??'native-purchase-triple-unmodeled');error.sdkBoundary=true;throw error;
  }
  syncCurrentAttackQuest(input.playerBoard,attackBefore);
 }else if(primaryHeroDamage){
  applyRecruitHeroDamage(input.playerBoard,unit,primaryHeroDamage.amount);
 }else if(primaryUndeadAttack){
  const {amount,count}=primaryUndeadAttack,hero=input.playerBoard.player,key='UndeadAttackBonus',before=undeadBonus?.attack??knownGlobals[key]??null;
  for(let i=0;i<count;i++){
   api.globalInfoHelpers.increaseUndeadAttackBonus(unit,input.playerBoard.board,hero,amount,gameState);
  }
  undeadAttackDelta=amount*count;
  const after=before==null?null:hero.globalInfo[key];
  if(after!=null)draft.globalInfo={...draft.globalInfo,[key]:after};
  nativeGlobalGrowth={before:{[key]:before},after:{[key]:after},delta:{[key]:undeadAttackDelta},
   scope:before==null?'known-additive-primary; absolute-global-unobserved':'observed-global-primary'};
 }else if(primaryDeity){
  api.deity.buffYourDeity(input.playerBoard.player,input.playerBoard.board,input.playerBoard.player,
   primaryDeity.attack,primaryDeity.health,gameState);
 }else if(primaryGolden){
  const reverting=primaryGolden.mode==='expire',shopTarget=primaryGolden.targetZone==='SHOP',
   side=shopTarget?input.opponentBoard:input.playerBoard,otherSide=shopTarget?input.playerBoard:input.opponentBoard,
   target=side.board.find(e=>e.entityId===primaryGolden.targetId),attackBefore=!shopTarget?currentAttackBoard(side):null,
   normal=cards.getCard(reverting?primaryGolden.normalCardId:target?.cardId,false),
   golden=cards.getCard(primaryGolden.goldenCardId,false);
  const dependent={BG25_008:['EternalKnightsDeadThisGame','EternalKnightHealthBuff'],BGDUO31_208:['SanlaynScribesDeadThisGame'],
   BG28_555:['TavernSpellsCastThisGame'],BGS_081:['PiratesSummonedThisGame'],
   BG_TTN_401:['AstralAutomatonsSummonedThisGame'],BG31_176:['MagnetizedThisGame']}[normal?.id]||[],
   observedTarget=(shopTarget?draft.shop:draft.board).find(e=>e.id===primaryGolden.targetId),
   races=observedTarget&&cerMod().read(observedTarget,draft,id=>cards.getCard(id,false)),
   required=[...dependent,...(!shopTarget&&races?.races.some(r=>r==='BEAST'||r==='ALL')?['GoldrinnBuffAtk','GoldrinnBuffHealth']:[])],
   knownFields=new Set(giMod().fields(draft));
  if(required.some(k=>!knownFields.has(k)||!Number.isSafeInteger(draft.globalInfo?.[k])||draft.globalInfo[k]<0)){
   const error=new Error('golden-current-aura-counters-unobserved:'+required.filter(k=>!knownFields.has(k)).join(','));error.sdkBoundary=true;throw error;
  }
  const carriedDamage=observedTarget?.tags.DAMAGE??0;
  if(!Number.isSafeInteger(carriedDamage)||carriedDamage<0||carriedDamage>0&&required.length){
   const error=new Error('golden-wounded-aura-removal-order-unobserved');error.sdkBoundary=true;throw error;
  }
  if(!target||target.cardId!==primaryGolden.targetCardId||(!reverting&&normal?.id!==primaryGolden.targetCardId)
   ||reverting&&target.cardId!==golden?.id||normal?.premium||golden?.premium!==true
   ||normal.battlegroundsPremiumDbfId!==golden.dbfId||golden.battlegroundsNormalDbfId!==normal.dbfId){
   const error=new Error('golden-current-target-pair-unbound');error.sdkBoundary=true;throw error;
  }
  const allCards=gameState.allCards,anchor=target.entityId,
   healthLayer=!shopTarget&&_reqLifePayment().gildingHealthStats(observedTarget,draft,normal,golden,reverting);
  if(reverting){
   const probeAura=(cardId)=>{
    const board=structuredClone(input.playerBoard.board),hero=structuredClone(input.playerBoard.player),e=board.find(e=>e.entityId===anchor),
     other={board:structuredClone(input.opponentBoard.board),player:structuredClone(input.opponentBoard.player)},
     before={attack:e.attack,health:e.health},shared=new api.SharedState();shared.currentEntityId=gameState.sharedState.currentEntityId;
    e.cardId=cardId;const probe={...gameState,sharedState:shared,gameState:{player:{board,player:hero},opponent:other}},modify=api.stats.modifyStats;
    // Measure only the existing SDK aura layer. A differential probe must not
    // replay stat-gain callbacks or mutate the real planned side.
    api.stats.modifyStats=(...args)=>{args[9]=false;return modify(...args);};
    try{api.auraHelpers.applyAurasToSelf(e,board,hero,probe);}finally{api.stats.modifyStats=modify;}
    return {attack:e.attack-before.attack,health:e.health-before.health};
   },beforeAura=probeAura(golden.id),stats={attack:target.attack,health:target.health,maxAttack:target.maxAttack,maxHealth:target.maxHealth};
   api.auraRemoval.handleMinionRemovedAuraEffect(input.playerBoard.board,target,input.playerBoard.player,gameState);
   Object.assign(target,stats,{cardId:normal.id});
   api.auraHelpers.handleAddedMinionAuraEffect(input.playerBoard.board,input.playerBoard.player,input.opponentBoard.board,input.opponentBoard.player,target,gameState,false,false);
   const afterAura=probeAura(normal.id);
   api.stats.modifyStats(target,null,afterAura.attack-beforeAura.attack-normal.attack,afterAura.health-beforeAura.health-normal.health,
    input.playerBoard.board,input.playerBoard.player,gameState,false,false,false);
   target.maxHealth=target.health+carriedDamage;target.maxAttack=target.attack;target.gildedInCombat=false;
  }else{
  // The existing callback wrapper may expose only getCard(id). Supply this
  // already identity-bound DBF relation to the SDK, without changing services.
  gameState.allCards=Object.assign(Object.create(allCards),{getCardFromDbfId:dbf=>dbf===golden.dbfId?golden:
   typeof allCards.getCardFromDbfId==='function'?allCards.getCardFromDbfId(dbf):allCards.getCard(dbf,false)});
  // SDK773's private Knight/Automaton aura subtraction changes health but
  // leaves maxHealth behind. Recruit exports must not award that aura twice.
  const normalize=t=>{t.maxHealth=t.health+carriedDamage;t.maxAttack=t.attack;},
   gilded=api.mappings[golden.id],onGilded=gilded?.onGilded;
  if(typeof onGilded==='function')gilded.onGilded=function(e){normalize(e);return onGilded.apply(this,arguments);};
  // Offers are not an active friendly warband. An empty callback roster
  // keeps the fixed gilding/self-aura implementation without activating
  // shop neighbors or our own stat listeners. Only intrinsic counters cross.
  if(shopTarget)for(const key of dependent)side.player.globalInfo[key]=draft.globalInfo[key];
  gildingThresholdSource={entity:target,binding:thresholdBindings.get(anchor)};
  try{api.golden.makeMinionGolden(target,unit,shopTarget?[]:side.board,side.player,
   shopTarget?[]:otherSide.board,otherSide.player,gameState);normalize(target);}
  finally{gildingThresholdSource=null;gameState.allCards=allCards;if(typeof onGilded==='function')gilded.onGilded=onGilded;}
  // SDK combat IDs are internal. Keep the planner's original entity anchor;
  // the actual transformed identity is obtained after the game receipt.
  target.entityId=anchor;target.gildedInCombat=false;
  }
  if(healthLayer){
   target.attack+=healthLayer.attack;target.maxAttack=target.attack;
   target.health+=healthLayer.health;target.maxHealth=target.health+carriedDamage;
   goldenHealthLayer=healthLayer;
  }
  if(!shopTarget)syncCurrentAttackQuest(side,attackBefore);
 }else if(primaryGeneratedGems){
  const side=input.playerBoard,other=input.opponentBoard;
  if(primaryGeneratedGems.knownPrefixOnly===true)gameState.recruitRoogugPrefix=(origin,recipient,candidates)=>{
   if(candidates.length<=1)return false;
   generatedGemPrefixOmissions.push({sourceEntityId:origin.entityId,sourceCardId:origin.cardId,
    recipientEntityId:recipient.entityId,recipientCardId:recipient.cardId,
    scope:'conditional-generated-gem-primary; random-roogug-effect-unmodeled',actualGainConfirmed:false});
   return true;
  };
  // The actual source casts generated gems. The native dispatcher owns each
  // gem's enchantments, stat listeners and recipient/recursive gem callbacks.
  for(const id of gemTargets){
   const target=side.board.find(e=>e.entityId===id);
   api.gems.playBloodGemsOn(unit,target,primaryGeneratedGems.count,side.board,side.player,other.board,other.player,gameState);
  }
 }else if(primaryGem){
  const side=input.playerBoard,other=input.opponentBoard,
   target=(gemShopTarget?other:side).board.find(e=>e.entityId===primaryGem.targetId),
   hero=side.player,quality={attack:hero.globalInfo.BloodGemAttackBonus,health:hero.globalInfo.BloodGemHealthBonus},
   oldStats=api.stats.modifyStats,oldTribe=api.utils.hasCorrectTribe,oldTypes=api.utils.getEffectiveTribesForEntity,
   oldSelect=api.utils.getMinionsOfDifferentTypes,types=new Map([[target.entityId,primaryGem.currentTribes]]),
   rows=new Map(draft.board.map(e=>[e.id,e]));
  if(gemShopTarget)rows.set(target.entityId,draft.shop.find(e=>e.id===target.entityId));
  const hasTypedStatListener=draft.board.some(e=>/^(?:BG26_966|BG21_036)(?:_G)?$/.test(e.cardId)&&active(e));
  const currentTypes=entity=>{
   if(!types.has(entity.entityId)){
    const row=rows.get(entity.entityId);
    types.set(entity.entityId,(row&&cerMod().read(row,draft,id=>cards.getCard(id,false))?.races)??null);
   }
   return types.get(entity.entityId);
  };
  const requireTypes=(entity,reason)=>{
   const races=currentTypes(entity);
   if(races===null)throw Object.assign(Error(reason),{sdkBoundary:true});
   return races;
  };
  let detached=true;
  const restoreQuality=()=>{if(detached){hero.globalInfo.BloodGemAttackBonus=quality.attack;
   hero.globalInfo.BloodGemHealthBonus=quality.health;detached=false;}};
  // The original gem writes both native enchantment ledgers before its first
  // stat call. Only this held root sees the observed hand-only quality;
  // its stat listeners and every generated gem see the player's base pair.
  hero.globalInfo.BloodGemAttackBonus=primaryGem.handPair.attack-1;
  hero.globalInfo.BloodGemHealthBonus=primaryGem.handPair.health-1;
  api.stats.modifyStats=(entity,origin,attack,health,board,owner,...rest)=>{
   if(entity===target&&origin===null&&board===side.board&&owner===hero){
    restoreQuality();api.stats.modifyStats=oldStats;
    primaryGemPrimary={targetId:target.entityId,attack,health,sourceEntityId:source.id,sourceCardId:source.cardId};
    const result=oldStats(entity,origin,attack,health,board,owner,...rest);
    primaryGemRootApplied=true;return result;
   }
   return oldStats(entity,origin,attack,health,board,owner,...rest);
  };
  // The held spell's stat grant never requires a Quilboar. Only actual native
  // type consumers need current races, including recursive gem recipients.
  api.utils.getEffectiveTribesForEntity=(entity,owner,...rest)=>{
   if(owner!==hero||!rows.has(entity?.entityId))return oldTypes(entity,owner,...rest);
   const races=hasTypedStatListener?requireTypes(entity,'held-blood-gem-stat-listener-types-unobserved')
    :types.get(entity.entityId);
   return races?races.map(r=>api.engine.Race[r]):oldTypes(entity,owner,...rest);
  };
  api.utils.hasCorrectTribe=(entity,owner,race,...rest)=>{
   if(owner!==hero||!rows.has(entity?.entityId))return oldTribe(entity,owner,race,...rest);
   return requireTypes(entity,'held-blood-gem-conditional-type-unobserved').some(r=>r===api.engine.Race[race]||r==='ALL');
  };
  api.utils.getMinionsOfDifferentTypes=(board,owner,...rest)=>{
   if(owner===hero)for(const entity of board)requireTypes(entity,'held-blood-gem-conditional-type-unobserved');
   return oldSelect(board,owner,...rest);
  };
  try{
   if(source.cardId==='BG20_GEM')api.gems.playBloodGemsOn(hero,target,1,side.board,hero,other.board,other.player,gameState);
   else api.mappings[source.cardId].castTavernSpell(source.cardId,{source:hero,target,hero,board:side.board,
    otherHero:other.player,otherBoard:other.board,gameState,spellCardId:source.cardId});
  }finally{restoreQuality();api.stats.modifyStats=oldStats;api.utils.hasCorrectTribe=oldTribe;
   api.utils.getEffectiveTribesForEntity=oldTypes;api.utils.getMinionsOfDifferentTypes=oldSelect;}
 }else if(primaryTavernSpell){
  if(primaryTavernSpell.mode==='trinket-repair-job'){
   const side=input.playerBoard,target=side.board.find(e=>e.entityId===primaryTavernSpell.targetId);
   if(!target||!unit)throw Object.assign(Error('emergency-gearblade-friendly-repair-target-unbound'),{sdkBoundary:true});
   api.mappings.BG36_624.castTavernSpell('BG36_624',{hero:side.player,board:side.board,target,
    gameState,source:unit,spellCardId:'BG36_624'});
  }else if(primaryTavernSpell.mode==='recruit-deathrattle-replay'){
   const side=input.playerBoard,other=input.opponentBoard,target=side.board.find(e=>e.entityId===primaryTavernSpell.targetId),
    rules=require('./recruit-deathrattle-replay');
   const huhuran=require('./season15/timewarped-huhuran'),count=primaryTavernSpell.huhuranCount;
   if(count!=null){
    const {hasValidDeathrattle}=require(path.join(api.dir,'dist/simulation/deathrattle-utils')),
     {processDeathrattleForMinion}=require(path.join(api.dir,'dist/simulation/deathrattle-orchestration'));
    if(!target||!huhuran.sourceBound(draft,source,id=>cards.getCard(id,false))
     ||huhuran.forms.get(source.cardId)!==count||!hasValidDeathrattle(target,side.player,gameState))
     throw Object.assign(Error('huhuran-current-deathrattle-target-unbound'),{sdkBoundary:true});
    for(let firing=0;firing<count;firing++)invokeRecruitDeath(api,side,other,gameState,cards,recruitDeathUnpriced,draft,target,{
     replay:opponent=>processDeathrattleForMinion(target,side.board.length-side.board.indexOf(target)-1,
      [target],side,opponent,gameState,false)});
   }else{
    if(source.cardId!==rules.CANDLE||!target||typeof impl.castTavernSpell!=='function')
     throw Object.assign(Error('recruit-deathrattle-current-target-unbound'),{sdkBoundary:true});
    invokeRecruitDeath(api,side,other,gameState,cards,recruitDeathUnpriced,draft,target,{replay:opponent=>
     impl.castTavernSpell(source.cardId,{hero:side.player,board:side.board,target,otherHero:opponent.player,
      otherBoard:opponent.board,gameState,source:unit,spellCardId:source.cardId})});
   }
   const history='DeathrattlesTriggeredThisGame';
   if(Number.isSafeInteger(knownGlobals[history]))draft.globalInfo={...draft.globalInfo,[history]:side.player.globalInfo[history]};
  }else if(primaryTavernSpell.mode==='jailer-sticker'){
   const side=input.playerBoard,target=side.board.find(e=>e.entityId===primaryTavernSpell.targetId),
    originalPick=gameState.cardsData.getRandomMinionForTribe,originalAdd=api.handInventory.addCardsInHand,
    originalTribe=api.utils.hasCorrectTribe,probe=primaryTavernSpell.poolCardIds[0];
   if(!target||!probe)throw Object.assign(Error('jailer-sticker-current-target-or-pool-unbound'),{sdkBoundary:true});
   let drawn=0,received=0;
   gameState.cardsData.getRandomMinionForTribe=(race,tier)=>{
    if(race!==api.engine.Race.UNDEAD||tier!==primaryTavernSpell.tier)return null;
    drawn++;return probe;
   };
   api.handInventory.addCardsInHand=(_hero,_board,requested)=>{received+=requested.length;return [];};
   api.utils.hasCorrectTribe=(e,owner,race,...args)=>e===target&&owner===side.player&&race===api.engine.Race.UNDEAD
    ?primaryTavernSpell.currentTribes.some(tribe=>tribe==='UNDEAD'||tribe==='ALL'):originalTribe(e,owner,race,...args);
   try{impl.castTavernSpell(source.cardId,{target,hero:side.player,board:side.board,gameState});}
   finally{gameState.cardsData.getRandomMinionForTribe=originalPick;api.handInventory.addCardsInHand=originalAdd;api.utils.hasCorrectTribe=originalTribe;}
   if(!target.definitelyDead||drawn!==primaryTavernSpell.count||received!==drawn)
    throw Object.assign(Error('jailer-sticker-native-quantity-unbound'),{sdkBoundary:true});
   // In recruit, death and its callbacks settle before the two unknown cards.
   // The probe IDs never enter hand. Inventory and any triple use the receipt.
   applyRecruitDeath();
  }else if(primaryTavernSpell.mode==='health-double-taunt'){
   const side=input.playerBoard,target=side.board.find(e=>e.entityId===primaryTavernSpell.targetId);
   api.recruitKeywords.taunt.updateTaunt(target,true,side.board,side.player,input.opponentBoard.player,gameState);
   api.stats.modifyStats(target,unit,0,target.health,side.board,side.player,gameState);
  }else if(primaryTavernSpell.mode==='trinket-gem-countdown'){
   const actor={...unit,entityId:source.id,cardId:source.cardId,friendly:true,
    scriptDataNum1:primaryTavernSpell.remaining,scriptDataNum2:primaryTavernSpell.threshold};
   impl.afterTavernSpellCast(actor,{hero:input.playerBoard.player,board:input.playerBoard.board,
    otherHero:input.opponentBoard.player,otherBoard:input.opponentBoard.board,gameState,source:input.playerBoard.player});
   // SDK773 resets both editions to four; the fixed upgraded client card
   // uses five. Keep native gem dispatch, adapting only the observed reset.
   const remaining=primaryTavernSpell.remaining===1?primaryTavernSpell.threshold:actor.scriptDataNum1,
    template=cards.getCard(source.cardId,false).text;
   draft.trinkets=draft.trinkets.map(e=>(e.id??e.entityId)!==source.id?e:{...e,scriptDataNum1:remaining,
    ...(e.cardText!=null?{cardText:template}:{}),tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:remaining,
     ...(e.tags.CARDTEXT!=null?{CARDTEXT:template}:{})}});
  }else if(['trinket-after-spell','trinket-on-spell'].includes(primaryTavernSpell.mode)){
   const originalStats=api.stats.modifyStats;
   api.stats.modifyStats=function(target,origin,attack,health,...rest){return originalStats.call(this,target,origin,
    ...(origin?.entityId===unit.entityId?primaryTavernSpell.pair:[attack,health]),...rest);};
   try{impl[primaryTavernSpell.mode==='trinket-on-spell'?'onTavernSpellCast':'afterTavernSpellCast'](unit,{hero:input.playerBoard.player,board:input.playerBoard.board,
    otherHero:input.opponentBoard.player,otherBoard:input.opponentBoard.board,gameState,source:unit,spellCardId:primaryTavernSpell.spellCardId});}
   finally{api.stats.modifyStats=originalStats;}
   if(primaryTavernSpell.undeadAmount){
    const amount=primaryTavernSpell.undeadAmount,key='UndeadAttackBonus',hero=input.playerBoard.player,before=undeadBonus?.attack??knownGlobals[key]??null;
    undeadAttackDelta=amount;const after=before===null?null:hero.globalInfo[key];
    if(after!==null)draft.globalInfo={...draft.globalInfo,[key]:after};
    nativeGlobalGrowth={before:{[key]:before},after:{[key]:after},delta:{[key]:amount},scope:before===null?'known-additive-primary; absolute-global-unobserved':'observed-global-primary'};
   }
  }else if(['keyword-source','spellcraft-tier','deep-blues'].includes(primaryTavernSpell.mode)){
   const side=primaryTavernSpell.targetZone==='SHOP'?input.opponentBoard:input.playerBoard,
    otherSide=primaryTavernSpell.targetZone==='SHOP'?input.playerBoard:input.opponentBoard,
    target=side.board.find(e=>e.entityId===primaryTavernSpell.targetId);
   const tierSpell=primaryTavernSpell.mode==='spellcraft-tier',blue=primaryTavernSpell.mode==='deep-blues',
    cast={hero:tierSpell?{...side.player,tavernTier:primaryTavernSpell.currentTier}:side.player,
     board:(tierSpell||blue)&&primaryTavernSpell.targetZone==='SHOP'?[]:side.board,target,otherHero:otherSide.player,
     otherBoard:otherSide.board,gameState,source:unit,spellCardId:source.cardId};
   if(blue){const model=require('./spell-specialists').deepBlues;deepBluesProjection=model.castNative(api,impl,cast,
    {pair:primaryTavernSpell.pair,observedCounter:model.counter(draft)});}
   else if (source.cardId === 'BG37_Giant_889' && target) {
    // This SDK spell also sets Poisonous. The 37.2 bonus pool grants Venomous instead.
    const poisonous = target.poisonous;
    impl.castTavernSpell(source.cardId,cast);
    target.poisonous = poisonous;
   } else impl.castTavernSpell(source.cardId,cast);
  }else{
  const pair=primaryTavernSpell.pair,oldBuff=api.utils.withTavernSpellStatBuff,oldTribe=api.utils.hasCorrectTribe,
   butchering=primaryTavernSpell.mode==='butchering',targeted=source.cardId==='BG32_815'||butchering,
   targetRace=butchering?api.engine.Race.UNDEAD:api.engine.Race.NAGA,shopTarget=targeted&&primaryTavernSpell.targetZone==='SHOP',
   side=shopTarget?input.opponentBoard:input.playerBoard,otherSide=shopTarget?input.playerBoard:input.opponentBoard,
   target=targeted?side.board.find(e=>e.entityId===primaryTavernSpell.targetId):undefined;
  if(!['BG36_246','BG28_169','BG34_990','BG32_815','BG28_604','BG35_922'].includes(source.cardId)||!Array.isArray(pair)||pair.length!==2
   ||!pair.every(n=>butchering&&n===null||Number.isSafeInteger(n)&&n>=0)){
   const error=new Error('native-tavern-current-pair-unbound');error.sdkBoundary=true;throw error;
  }
  // Current hand slots already include the player's Tavern quality. Keep
  // the pinned primary's target/repeat/stat callbacks and bind only its pair.
  api.utils.withTavernSpellStatBuff=(hero,a,h,allCards,cardId)=>hero===side.player&&cardId===source.cardId
   ?{attack:pair[0],health:pair[1]}:oldBuff(hero,a,h,allCards,cardId);
  if(targeted)api.utils.hasCorrectTribe=(entity,hero,race,...rest)=>entity===target&&race===targetRace
   ?primaryTavernSpell.currentTribes.some(r=>r===(butchering?'UNDEAD':'NAGA')||r==='ALL'):oldTribe(entity,hero,race,...rest);
  else if(primaryTavernSpell.currentBoardTribes)api.utils.hasCorrectTribe=(entity,hero,race,...rest)=>{
   const row=primaryTavernSpell.currentBoardTribes.find(r=>r.entityId===entity.entityId),name=api.engine.Race[race];
   return row&&hero===side.player?row.races.includes(name)||row.races.includes('ALL'):oldTribe(entity,hero,race,...rest);
  };
  // The client settles the death before applying Butchering's own aura.
  // Keep the pinned spell's two native operations and run them in that order.
  const auraOperations=butchering?['increaseUndeadAttackBonus','increaseUndeadHealthBonus']
   .map(key=>[key,api.globalInfoHelpers[key]]):[],deferred=[];
  for(const [key,original] of auraOperations)
   api.globalInfoHelpers[key]=(...args)=>{if(args[3]!==null)deferred.push(()=>original(...args));};
  try{impl.castTavernSpell(source.cardId,{hero:side.player,board:shopTarget?[]:side.board,target,
   otherHero:otherSide.player,otherBoard:otherSide.board,gameState,source:unit,spellCardId:source.cardId});
  }finally{
   api.utils.withTavernSpellStatBuff=oldBuff;api.utils.hasCorrectTribe=oldTribe;
   for(const [key,original] of auraOperations)api.globalInfoHelpers[key]=original;
  }
  if(butchering){
   applyRecruitDeath(()=>{for(const apply of deferred)apply();});
  }
  }
 }else if(primaryStats||primaryKeyword){
  if(primaryStats&&primaryKeyword&&(primaryStats.targetId!==primaryKeyword.targetId||primaryStats.targetZone!==primaryKeyword.targetZone)){
   const error=new Error('compound-primary-targets-differ');error.sdkBoundary=true;throw error;
  }
  for(const change of primaryStatSequence||(primaryStats?[primaryStats]:[])){
  const side=change.targetZone==='SHOP'?input.opponentBoard:input.playerBoard,
   target=(change.targetZone==='HAND'?side.player.hand:side.board).find(e=>e.entityId===change.targetId),
   callbackBoard=side.board;
  if(!target){const error=new Error('hero-stats-current-target-unobserved');error.sdkBoundary=true;throw error;}
  if(change.heroDamageBefore!=null)applyRecruitHeroDamage(side,unit,change.heroDamageBefore,{rewindAtZero:change.rewindAtZero});
  if(change.afterMagnetizePair){
   const original=api.stats.modifyStats;
   api.stats.modifyStats=(victim,provider,attack,health,...rest)=>original(victim,provider,
    ...(provider===unit?change.afterMagnetizePair:[attack,health]),...rest);
   try{api.mappings[unit.cardId].onAfterMagnetize(unit,{board:callbackBoard,hero:side.player,magnetizeTarget:target,gameState});}
   finally{api.stats.modifyStats=original;}
  }else if(change.mode==='set'){
   const beforeAttack=target.attack;
   _reqEngineCurrentCombatPrimaryAdapter().setCurrentTotalStats(api,target,change.attack,change.health,callbackBoard,side.player,gameState);
   // A one-shot attack threshold follows the new total. Dispatch only the
   // target's threshold callback, without recording an additive stat gain.
   if(change.targetZone==='BOARD'&&target.attack!==beforeAttack&&thresholdRules.IDS.has(target.cardId)
    &&target.silenced!==true&&target.dormant!==true)
    api.mappings[target.cardId].onStatsChanged(target,{target,source:unit,board:callbackBoard,hero:side.player,
     otherHero:input.opponentBoard.player,attackAmount:target.attack-beforeAttack,gameState});
   // This setter is an assignment, not a stat-gain callback. Only its actual
   // owned-board attack change updates the current-total quest at this step.
   if(change.targetZone==='BOARD'&&side===input.playerBoard&&target.attack!==beforeAttack)
    for(const quest of (side.player.questEntities||[]).filter(q=>(q.CardId??q.cardId)==='BG27_Quest_801'))
     if(side.player.questEntities.includes(quest))api.quest.onQuestProgressUpdated(side.player,quest,side.board,gameState);
  }
  else if(change.mode==='add-then-double'){
   api.stats.modifyStats(target,unit,change.attack,change.health,callbackBoard,side.player,gameState);
   // Current recruit totals already contain active auras. SDK multiplyStats
   // keeps its gain callbacks, but its final aura reapplication would add
   // that same aura again. Skip only that outer call; nested callbacks keep
   // their original aura handling. No pinned files or persistent exports change.
   const oldAura=api.auraHelpers.applyAurasToSelf,oldStats=api.stats.modifyStats;let depth=0;
   api.stats.modifyStats=(entity,origin,...args)=>{depth++;try{return oldStats(entity,entity===target&&origin===target&&depth===1?unit:origin,...args);}finally{depth--;}};
   api.auraHelpers.applyAurasToSelf=(e,...args)=>e===target&&depth===0?undefined:oldAura(e,...args);
   try{api.stats.multiplyStats(target,2,callbackBoard,side.player,gameState);}
   finally{api.stats.modifyStats=oldStats;api.auraHelpers.applyAurasToSelf=oldAura;}
  }else api.stats.modifyStats(target,unit,change.attack,change.health,callbackBoard,side.player,gameState);
  }
  // A compound primary follows the printed order: stats, then keyword. Cast
  // callbacks remain the caller's responsibility and are not replayed here.
  if(primaryKeyword){
  const side=primaryKeyword.targetZone==='SHOP'?input.opponentBoard:input.playerBoard,
   otherSide=primaryKeyword.targetZone==='SHOP'?input.playerBoard:input.opponentBoard,
   target=(primaryKeyword.targetZone==='HAND'?side.player.hand:side.board).find(e=>e.entityId===primaryKeyword.targetId),
   callbackBoard=primaryKeyword.targetZone==='SHOP'?[]:side.board;
  const value=primaryKeyword.value??true;
  const resilient=resilientTag!==null&&primaryKeyword.keyword===resilientTag;
  if(!target||typeof value!=='boolean'||!bonusKeywordsMod.KEYS.includes(primaryKeyword.keyword)&&!resilient){
   const error=new Error('hero-keyword-current-target-unbound');error.sdkBoundary=true;throw error;}
  const elementalKeyword=require('./season15/elemental-keyword-recruit'),
   keywordMission=elementalKeyword.prepare(draft,side,primaryKeyword,source,gameState);
  if(primaryKeyword.keyword==='DIVINE_SHIELD')api.recruitKeywords.divineShield.updateDivineShield(target,callbackBoard,side.player,otherSide.player,value,gameState);
  else if(primaryKeyword.keyword==='REBORN')api.recruitKeywords.reborn.updateReborn(target,value,callbackBoard,side.player,otherSide.player,gameState);
  else if(primaryKeyword.keyword==='TAUNT')api.recruitKeywords.taunt.updateTaunt(target,value,callbackBoard,side.player,otherSide.player,gameState);
  else if(primaryKeyword.keyword==='VENOMOUS')api.recruitKeywords.venomous.updateVenomous(target,value,callbackBoard,side.player,otherSide.player,gameState);
  else if(primaryKeyword.keyword==='WINDFURY')api.recruitKeywords.windfury.updateWindfury(target,value,callbackBoard,side.player,otherSide.player,gameState);
  else if(primaryKeyword.keyword==='STEALTH')api.recruitKeywords.stealth.updateStealth(target,value,callbackBoard,side.player,otherSide.player,gameState);
  else if(resilient)api.recruitKeywords.updateResilient(target,value,callbackBoard,side.player,otherSide.player,gameState);
  elementalKeywordReasons.push(...elementalKeyword.finish(keywordMission,side));
  }
 }else if(primaryAura){
  const trinket=input.playerBoard.player.trinkets.find(e=>e.entityId===source.id),callback=api.mappings[source.cardId];
  if(!trinket||!['BG36_MagicItem_403','BG36_MagicItem_403t'].includes(source.cardId)){
   const error=new Error('hammer-current-sdk-source-unbound');error.sdkBoundary=true;throw error;
  }
  const args={board:input.playerBoard.board,hero:input.playerBoard.player,gameState};
  if(primaryAura.kind==='discard'){
   // SDK773 finds the first Hammer mark. Present this source's mark first
   // only for this call, retaining SDK arithmetic/callbacks and original order.
   const marks=args.board.map(e=>({e,original:e.enchantments.slice()}));
   for(const {e}of marks)e.enchantments.sort((a,b)=>Number(b.cardId==='BG36_MagicItem_403e'&&b.originEntityId===source.id)-Number(a.cardId==='BG36_MagicItem_403e'&&a.originEntityId===source.id));
   try{callback.onDiscard(trinket,args);}finally{for(const {e,original}of marks)e.enchantments=original;}
  }else if(primaryAura.kind==='arrival'){
   const spawned=args.board.find(e=>e.entityId===primaryAura.targetId);
   if(!spawned){const error=new Error('hammer-current-arrival-unobserved');error.sdkBoundary=true;throw error;}
   callback.onOtherSpawned(trinket,{...args,spawned,applySelfAuras:true,applyAttackAuras:true,applyHealthAuras:true});
  }else {const error=new Error('hammer-current-operation-unbound');error.sdkBoundary=true;throw error;}
 }else if(primaryDiscard){
  const timewarped=unit&&require('./season15/timewarped-discard').kindFor(unit.cardId);
  if(!unit||(!['BG36_106','BG36_106_G','BG36_097','BG36_097_G','BGFYM_005','BGFYM_005_G','BG30_MagicItem_402'].includes(unit.cardId)
   &&(!timewarped||timewarped!==primaryDiscard.kind))){
   const error=new Error('sdk-discard-current-source-unbound');error.sdkBoundary=true;throw error;
  }
  if(timewarped==='voidpriest')unit.scriptDataNum2=primaryDiscard.remaining;
  else if(!timewarped&&unit.cardId!=='BG30_MagicItem_402'){
   unit.scriptDataNum1=primaryDiscard.attack;unit.scriptDataNum2=primaryDiscard.health;
  }
  const callback=timewarped||unit.cardId==='BG30_MagicItem_402'||unit.cardId.replace(/_G$/,'')==='BGFYM_005'?api.mappings[unit.cardId]
   :unit.cardId.replace(/_G$/,'')==='BG36_106'?api.recruitDiscard.cutthroat:api.recruitDiscard.mindbender;
  callback.onDiscard(unit,{discarded:primaryDiscard.discarded,
   board:input.playerBoard.board,hero:input.playerBoard.player,otherBoard:input.opponentBoard.board,
   otherHero:input.opponentBoard.player,gameState});
  if(timewarped==='voidpriest'){
   // Pinned callback decrements slot 2, which is the live per-turn maximum.
   unit.scriptDataNum1=unit.scriptDataNum2;unit.scriptDataNum2=primaryDiscard.max;
  }
 }else if(primarySacrifice||primaryRecruitDeath){
  applyRecruitDeath();
 }else if(primaryBait){
  api.recruitBait.attack({attacker:unit,board:input.playerBoard.board,hero:input.playerBoard.player,
   bait:input.opponentBoard.board.find(e=>e.entityId===nativeBaitId),tavern:input.opponentBoard.board,tavernHero:input.opponentBoard.player,gameState,
   onGeneratedArrival:(arrived,args)=>{
    const mergeArgs=args.arrivalZone==='PLAY'?{...args,
     copyPicker:choices=>pickProjected(choices,random,{probabilityKnown:false})}:args;
    const merged=_reqTripleReward().projectNativeHeldMerge(arrived,mergeArgs,draft,cards,api);
    if(!['modeled','not-triple'].includes(merged.status)){
     const error=Error(merged.reasons?.[0]??'native-recruit-generated-merge-unmodeled');error.sdkBoundary=true;throw error;
    }
   }});
 }else if(primaryRally){
  // Recruit replays trigger the actual primary; they are not attacks and must
  // not manufacture combat attack counters or strike an invented defender.
  const pair=primaryRally.currentPair,oldStats=api.stats.modifyStats,gift=primaryRally.gift,
   giftHandler=gift&&api.mappings[gift.cardId]?.rally,
   mark=gift&&unit.enchantments?.find(m=>m.cardId===gift.cardId&&(gift.entityId!=null?m.entityId===gift.entityId
    :m.projectionAttachmentKey===gift.projectionAttachmentKey));
  if(gift&&(!mark||typeof giftHandler!=='function')){const e=Error('recruit-rally-current-gift-unbound');e.sdkBoundary=true;throw e;}
  let depth=0;
  if(pair){
   if(!['BG33_701','BG33_701_G',...compoundIds].includes(unit.cardId)||!Array.isArray(pair)||pair.length!==2||!pair.every(n=>Number.isSafeInteger(n)&&n>=0)){
    const error=new Error('recruit-rally-current-pair-unbound');error.sdkBoundary=true;throw error;}
   api.stats.modifyStats=(target,origin,a,h,...rest)=>{const direct=origin===unit&&depth===0;depth++;
    try{return oldStats(target,origin,...(direct?pair:[a,h]),...rest);}finally{depth--;}};
  }
  try{for(let i=0;i<primaryRally.count;i++){
   const rallyInput={attacker:unit,attackingBoard:input.playerBoard.board,
    attackingHero:input.playerBoard.player,defendingBoard:[],defendingHero:input.opponentBoard.player,
    defendingEntity:undefined,playerIsFriendly:true,gameState};
   const damage=primaryRally.skipNative?null:compoundIds.has(unit.cardId)?invokeCompound(impl,'rally',unit,rallyInput):impl.rally(unit,rallyInput);
   if(damage?.dmgDoneByAttacker||damage?.dmgDoneByDefender){const error=new Error('recruit-rally-damage-requires-observation');error.sdkBoundary=true;throw error;}
   if(gift){
    const giftRequests=primaryRally.giftResourceRequests,prior=primaryRally.resourceRequests?.length;
    giftHandler(mark,rallyInput);
    if(giftRequests)giftRequests.push(...primaryRally.resourceRequests.splice(prior));
   }
  }}finally{api.stats.modifyStats=oldStats;}
 }else if(primaryBattlecry){
  const pair=primaryBattlecry.currentPair,keywordReference=primaryBattlecry.keywordReference,
   roster=board=>tbMod().bonusKeywordRoster(board,{sdk:true,clientBuild:draft.mode==='solo'?draft.clientBuild:null}),
   stop=reason=>{const error=new Error(reason);error.sdkBoundary=true;throw error;},oldStats=api.stats.modifyStats;
  let statDepth=0;
  const targeted=primaryBattlecry.targetEntityId!=null,oldPickTarget=api.random.pickRandom,
   globalFields=tbMod().nativeGlobalFields(unit.cardId),globalKeys=globalFields.map(([key])=>key),
   spellQuality=tbMod().spellQualityNativeIds.has(unit.cardId);
  if(spellQuality)for(const key of globalKeys)if(!Number.isSafeInteger(knownGlobals[key])){
   const floor=draft.flags?.nativeBeetleGrowthFloor?.[key];
   input.playerBoard.player.globalInfo[key]=Number.isSafeInteger(floor)&&floor>=0?floor:0;
  } // isolated additive probe; not an observed absolute
  const globalStart=Object.fromEntries(globalKeys.map(k=>[k,input.playerBoard.player.globalInfo[k]]));let selectingTarget=false,targetPicks=0;
  if(targeted){
   if(!tbMod().targetNativeIds.has(unit.cardId))stop('sdk-current-battlecry-target-source-unbound');
   api.random.pickRandom=(pool,...rest)=>{
    if(!selectingTarget)return oldPickTarget(pool,...rest);
    const target=pool.find(e=>e.entityId===primaryBattlecry.targetEntityId);
    if(!target)stop('sdk-current-battlecry-target-unavailable');targetPicks++;
    if(tbMod().compositeTargetRules[unit.cardId])selectingTarget=false;
    return target;
   };
   api.stats.modifyStats=(...args)=>{const selecting=selectingTarget;selectingTarget=false;
    try{return oldStats(...args);}finally{selectingTarget=selecting;}};
  }
  if(pair){
   const tribal=tbMod(),keywordPrimary=tribal.keywordNativeIds.has(unit.cardId);
   if(!keywordPrimary&&!tribal.currentStatNativeIds.has(unit.cardId)||!Array.isArray(pair)||pair.length!==2||!pair.every(n=>Number.isSafeInteger(n)&&n>=0)
    ||!['HAND','PLAY'].includes(primaryBattlecry.sourceZone)||keywordPrimary&&!Array.isArray(keywordReference))stop('sdk-current-battlecry-pair-unbound');
   if(keywordPrimary){const prior=primaryBattlecry.sourceZone==='HAND'?input.playerBoard.board.filter(e=>e.entityId!==unit.entityId):input.playerBoard.board;
    if(JSON.stringify(roster(prior))!==JSON.stringify(keywordReference)||JSON.stringify(roster(input.playerBoard.board))!==JSON.stringify(keywordReference))
     stop('sdk-current-battlecry-entry-keywords-require-observation');}
   api.stats.modifyStats=(target,origin,a,h,...rest)=>{
    const direct=origin===unit&&statDepth===0,selecting=selectingTarget;statDepth++;selectingTarget=false;
    try{return oldStats(target,origin,...(direct?pair:[a,h]),...rest);}finally{statDepth--;selectingTarget=selecting;}
   };
  }
  try{for(let i=0;i<primaryBattlecry.count;i++){
   const hero=input.playerBoard.player,before=hero.globalInfo.UndeadAttackBonus;
   selectingTarget=targeted;
   const primaryInput={board:input.playerBoard.board,hero,otherBoard:input.opponentBoard.board,otherHero:input.opponentBoard.player,gameState,piratesBoughtThisTurn:knownGlobals.PiratesBoughtThisTurn,
    recruitDemonBaitDuration:primaryBattlecry.demonBaitDuration??null,
    currentShopBattlecryPair:pair,recordTribalShopBuff:(actor,gain)=>{draft.shopRaceBuffs=_reqShopRaceBuffLedger().plannedTribalShop(draft.shopRaceBuffs,draft,{id:actor.entityId,cardId:actor.cardId},gain);},
    recruitHeroDamage:(actor,hero,board,damage)=>applyRecruitHeroDamage({player:hero,board},actor,damage)};
   try{if(tbMod().balladistIds.has(unit.cardId)){
     const balladist=require('../engine/adapters/engine-current-balladist-adapter');
     if(api.engine.version!=='2.1.5')balladist.recruitBattlecry(impl,unit,primaryInput);
     else if(balladist.assertCurrentSource(unit,gameState.allCards))impl.battlecry(unit,primaryInput);
    }
    else if(tbMod().keywordNativeIds.has(unit.cardId)&&!tbMod().keywordTargetIds.has(unit.cardId))require('../engine/adapters/engine-hackerfin-adapter').recruitBattlecry(impl,unit,primaryInput,{currentPair:pair,keywordReference});
    else if(tbMod().mrrgltonIds.has(unit.cardId))_reqEngineCurrentCombatPrimaryAdapter().recruitMrrgltonBattlecry(impl,unit,primaryInput);
    else if(['BG31_853','BG31_853_G'].includes(unit.cardId))_reqEngineCurrentCombatPrimaryAdapter().recruitEvenTierBattlecry(impl,unit,primaryInput);
    else if(compoundIds.has(unit.cardId))invokeCompound(impl,'battlecry',unit,primaryInput);
    else if(tbMod().alleycatTokens[unit.cardId]){
     const previous=new Set(primaryInput.board.map(e=>e.entityId));
     impl.battlecry(unit,primaryInput);
     for(const born of primaryInput.board)if(!previous.has(born.entityId))nativeBoardOrigins.set(born.entityId,unit.entityId);
     if(battlecryBoardProduct)mergeRecruitSummons(input.playerBoard,unit,previous,battlecryBoardProduct,
      _reqTripleReward().RECRUIT_BATTLECRY_SUMMON,merged=>{
       if(merged.status==='unsupported')stop('recruit-battlecry-summon-merge-unmodeled:'+merged.reasons[0]);
      });
    }
    else if(spellQuality){const before=Object.fromEntries(globalKeys.map(key=>[key,hero.globalInfo[key]]));
     impl.battlecry(unit,primaryInput);
     for(const [key,index,literal]of globalFields)if(literal==null)hero.globalInfo[key]=before[key]+pair[index];}
    else if(globalKeys.length&&api.engine.version!=='2.1.5')_reqEngineCurrentCombatPrimaryAdapter().recruitBeetleBattlecry(impl,unit,primaryInput);
    else if(tbMod().fullWorldIds.has(unit.cardId))invokeTypedBattlecry(api,impl,unit,primaryInput,{ctx:draft,cards,random,entryType:primaryBattlecry.entryType});
    else impl.battlecry(unit,primaryInput);
   }catch(error){if(targeted&&/^unknown-current-combat-input:balladist:/.test(error.message))stop('sdk-current-balladist-parameters-unbound');throw error;
   }finally{selectingTarget=false;}
   if(primaryBattlecry.undeadHandAura&&base==='BG25_011'){
    const delta=hero.globalInfo.UndeadAttackBonus-(before??0);
    if(!Number.isSafeInteger(delta)||delta<=0){const error=new Error('sdk-undead-additive-delta-unbound');error.sdkBoundary=true;throw error;}
    undeadAttackDelta+=delta;
   }
   if(keywordReference&&JSON.stringify(roster(input.playerBoard.board))!==JSON.stringify(keywordReference))stop('sdk-current-battlecry-keywords-require-observation');
  }
  if(targeted&&targetPicks!==primaryBattlecry.count*tbMod().targetApplications(unit.cardId))stop('sdk-current-battlecry-target-repeat-unbound');
  }finally{api.stats.modifyStats=oldStats;api.random.pickRandom=oldPickTarget;}
  if(globalKeys.length){
   const before={},after={},delta={},lowerBoundsAfter={};
   for(const [key,pairIndex,literal]of globalFields){
    delta[key]=input.playerBoard.player.globalInfo[key]-globalStart[key];
    if(!Number.isSafeInteger(delta[key])||delta[key]<0||delta[key]!== (literal??pair[pairIndex])*primaryBattlecry.count)stop('sdk-global-primary-delta-unbound');
    before[key]=Number.isSafeInteger(knownGlobals[key])&&knownGlobals[key]>=0?knownGlobals[key]:null;
    after[key]=before[key]==null?null:input.playerBoard.player.globalInfo[key];
    if(after[key]!=null)draft.globalInfo={...draft.globalInfo,[key]:after[key]};
    else lowerBoundsAfter[key]=input.playerBoard.player.globalInfo[key];
   }
   nativeGlobalGrowth={before,after,delta,...(Object.keys(lowerBoundsAfter).length?{lowerBoundsAfter}:{}),scope:Object.values(before).every(n=>n!=null)?'observed-global-primary':'known-additive-primary; absolute-global-unobserved'};
   if(Object.keys(lowerBoundsAfter).length)draft.flags={...draft.flags,nativeBeetleGrowthFloor:{...draft.flags?.nativeBeetleGrowthFloor,...lowerBoundsAfter}};
  }
 }else{
  const spell=fixedEndSpell&&api.mappings[fixedEndSpell],nativeCast=spell?.castTavernSpell;
  const knownGame=Number.isSafeInteger(knownGlobals.TavernSpellsCastThisGame);
  const knownTurn=Number.isSafeInteger(knownGlobals.TavernSpellsCastThisTurn);
  let generatedTavernCasts=0;
  if(nativeCast)spell.castTavernSpell=(cardId,cast)=>{
   const result=nativeCast(cardId,cast);
   if(cardId===fixedEndSpell&&(cast.source===unit||endStaff&&cast.source===cast.hero)){
    // Minion casts advance the Tavern counts. The hero's last-played spell
    // and general spells-played count belong to the separate hero action.
    if(knownTurn&&cast.source===unit)cast.hero.globalInfo.TavernSpellsCastThisTurn++;
    generatedTavernCasts++;
    if(knownGame&&cast.source===unit)api.globalInfoHelpers.updateTavernSpellsCastThisGame(unit,cast.board,cast.hero,1,cast.gameState);
   }
   return result;
  };
  try{
   invokeEndTurn(api,impl,unit,{board:input.playerBoard.board,hero:input.playerBoard.player,
    otherBoard:input.opponentBoard.board,otherHero:input.opponentBoard.player,gameState},
    {nature,natureTypes:nature?natureTypes:null,cards,primaryPair:sanctifyPair??seasonalPair??(spellCast?spellCast.pair:base==='BG26_152'?currentPair:sylvarPair??sefinPair??(dynamic?[amount,base==='BG24_003'&&!currentNether?0:amount]:null)),
     projectedMagnetizations:base==='BG26_152'?new Map(draft.board.map(e=>[e.id,(e.magneticAttachments||[]).filter(mark=>mark.projectionOnly).length])):null,
     excludeSelf:base==='BG32_171',magnetic:nativeMagneticTurn,magneticPairs,replayBattlecry,resourceFirstGems:base==='BG26_531',typeSelection,random,
     sefinKeywords:sefin?(source.cardId.endsWith('_G')?2:1):0,coalesceNetherStats,mechNeighbours});
  }finally{if(nativeCast)spell.castTavernSpell=nativeCast;}
  if(nativeCast){
   const globals=input.playerBoard.player.globalInfo;
   draft.globalInfo={...draft.globalInfo,
    ...(knownGame?{TavernSpellsCastThisGame:globals.TavernSpellsCastThisGame}:{}),
    ...(knownTurn?{TavernSpellsCastThisTurn:globals.TavernSpellsCastThisTurn}:{})};
   timewarpGrowth.advanceNalaa(draft,generatedTavernCasts);
  }
 }},cards);}
 catch(error){if(primaryGem&&primaryGemRootApplied&&error.sdkBoundary
   &&(error.message==='held-blood-gem-conditional-type-unobserved'
    ||!random&&/^sdk-end-turn-(?:random|admissible)-branch-unexpanded$/.test(error.message)))primaryGemBoundary=error.message;
  else if(error.sdkBoundary)return {status:error.choiceCount?'random-branch':'observation-boundary',reason:error.message,
   ...(error.probabilityKnown===false?{probabilityKnown:false}:{}),
   ...(error.choiceCount?{choiceCount:error.choiceCount}:{})};else throw error;}
 finally{for(const [hook,original] of warbandHooks)warbandRule[hook]=original;
  for(const [implementation,afterSpawn]of summonListeners)implementation.afterOtherSpawned=afterSpawn;
  summons.addMinionToBoard=oldAddMinionToBoard;api.quest.onQuestProgressUpdated=oldQuestProgress;api.random.pickRandom=oldPick;api.random.pickRandomAlive=oldPickAlive;api.random.pickMultipleRandomAlive=oldMultiPick;if(originalTaughtNature)api.mappings.BG28_845.castTavernSpell=originalTaughtNature;
  if(originalTaughtSanctify)api.mappings.BG33_817.castTavernSpell=originalTaughtSanctify;
  if(activeTaughtStaff){if(originalTaughtStaff)api.mappings.BG28_886=originalTaughtStaff;else delete api.mappings.BG28_886;}
  api.gems.playBloodGemsOn=oldGem;api.handInventory.addCardsInHand=oldArrival;api.deity.getOnBoardDeity=oldOnBoardDeity;api.deity.buffYourDeity=oldBuffDeity;api.stats.modifyStats=oldArrivalStats;for(const {impl,original}of arrivalRestores)impl.onCardAddedToHand=original;for(const {shield,hook,original}of thresholdRestores)shield[hook]=original;}
 if(thresholdDeferred.size)draft.flags={...draft.flags,nativeThresholdObservationRequired:{entityIds:[...thresholdDeferred],reason:'threshold-shield-one-shot-state-unobserved'}};
 if(nativeStatQuestUnknown.size)draft.flags={...draft.flags,nativeStatQuestObservationRequired:{
  quests:[...nativeStatQuestUnknown.values()],reason:'native-stat-quest-current-state-unobserved'}};
 if(swallowBinding?.paymentArrivals?.some(p=>!p.done))
  return {status:'observation-boundary',reason:'consume-payment-SDK-schedule-unreached'};
 if(capacityUnknown){
  if(capacityTouched)return {status:'observation-boundary',reason:'sdk-nonstandard-capacity-arrival-requires-observation'};
  const inventory=rows=>rows.map(e=>[e.entityId,e.cardId]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
  if(JSON.stringify(inventory(input.playerBoard.player.hand))!==JSON.stringify(inventory([...hand,...typedHand])))
   return {status:'observation-boundary',reason:'keyword-hand-acquisition-capacity-unobserved'};
 }
 if(auraGlobalBefore){
  const after=input.playerBoard.player.globalInfo,delta=Object.fromEntries(Object.entries(auraGlobalBefore)
   .filter(([key,value])=>Number.isFinite(value)&&Number.isFinite(after[key])&&after[key]!==value)
   .map(([key,value])=>[key,after[key]-value]));
  const permanent=Object.keys(delta).filter(key=>['EternalKnightAttackBuff','EternalKnightHealthBuff','BeastsSummonedThisGame','DeathrattlesTriggeredThisGame','GoldenMinionsPlayedThisGame','GoldSpentThisGame','FrostlingBonus','TavernSpellHealthBuff'].includes(key));
  if(Object.keys(delta).length)nativeGlobalGrowth={before:Object.fromEntries(Object.keys(delta).map(key=>[key,knownGlobals[key]??null])),
   after:Object.fromEntries(Object.entries(delta).map(([key,value])=>[key,Number.isFinite(knownGlobals[key])?knownGlobals[key]+value:null])),
   delta,...(permanent.length?{lifetimes:Object.fromEntries(permanent.map(key=>[key,'permanent']))}:{}),
   scope:permanent.length?'native-player-global-delta; missing-absolute-totals-remain-unobserved'
    :'native-reversible-aura-delta; missing-absolute-totals-remain-unobserved'};
 }
 const events=[];
 if(auraGlobalBefore&&nativeGlobalGrowth)for(const [key,delta]of Object.entries(nativeGlobalGrowth.delta))
  events.push({sourceEntityId:source.id,targetId:'player:'+draft.playerId,globalKey:key,delta,attack:0,health:0,
   trigger:replayDeathrattle?'recruit-deathrattle-replay':primaryElementalPlay?'recruit-elemental-play':primaryGoldSpend?'recruit-gold-spend':primaryGoldenPlay?'recruit-golden-play':primaryBoardEntry?'recruit-board-entry':'recruit-aura-despawn',
   lifetime:nativeGlobalGrowth.lifetimes?.[key]??'while-source-active'});
 if(primarySacrifice||primaryRecruitDeath||primaryRemoval){
  const survivors=new Set(input.playerBoard.board.map(e=>e.entityId));
  draft.board=draft.board.filter(e=>survivors.has(e.id));
  if(primaryRemoval||primaryRecruitDeath)draft.board=draft.board.map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
 }
 const battlecrySummonMerges=battlecryBoardProduct?gameState.recruitGeneratedMerges??[]:[];
 if(primaryBait||primaryTriple||primaryHandCards||primaryResourceBattlecry||primaryRecruitDeath||nativeResourceReplayApplied||battlecrySummonMerges.length){
  const survivors=new Set(input.playerBoard.board.map(e=>e.entityId));
  draft.board=draft.board.filter(e=>survivors.has(e.id));
  draft.board=draft.board.map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
  const held=new Set(input.playerBoard.player.hand.map(e=>e.entityId));
  draft.hand=draft.hand.filter(e=>held.has(e.id));
  if(primaryBait){
   if(primaryBait.targetId==null){draft.shop=[];draft.flags={...draft.flags,shopRefreshUnobserved:true};}
   else{
    const retained=new Set(input.opponentBoard.board.map(e=>e.entityId)),represented=new Set(shop.map(e=>e.id));
    draft.shop=draft.shop.filter(e=>e.id!==primaryBait.targetId&&(!represented.has(e.id)||retained.has(e.id)));
    const remaining=input.opponentBoard.board.find(e=>e.entityId===nativeBaitId);
    if(remaining)draft.shop.push(projectedBeetle(remaining,_reqPlanningState().projectedEntityId(draft,`bait:${source.id}:${nativeBaitId}`),
     source.id,draft.botPlayerId,remaining.position));
   }
  }
  if((primaryBait||primaryHandCards||primaryRecruitDeath)&&gameState.recruitGeneratedMerges?.length)draft.flags={...draft.flags,
   nativeGeneratedTripleProjections:[...(draft.flags?.nativeGeneratedTripleProjections||[]),...gameState.recruitGeneratedMerges]};
  // These worlds still owe their lost board slots. Do not credit the generic
  // merged-slot settlement before every generated outcome has a real refill.
  if((primaryResourceBattlecry||nativeResourceReplayApplied)&&gameState.recruitGeneratedMerges?.length)draft.flags={...draft.flags,
   resourceBattlecryGeneratedMerges:gameState.recruitGeneratedMerges};
  draft.trinkets=(draft.trinkets||[]).map(e=>{
   if(e.cardId==='BG36_MagicItem_450'){
    const next=input.playerBoard.player.trinkets.find(t=>t.entityId===(e.id??e.entityId));
    return {...e,scriptDataNum1:next.scriptDataNum1,scriptDataNum2:next.scriptDataNum2,
     tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:next.scriptDataNum1,TAG_SCRIPT_DATA_NUM_2:next.scriptDataNum2}};
   }
   if(['BG35_MagicItem_731','BG36_MagicItem_217'].includes(e.cardId)){
    const next=input.playerBoard.player.trinkets.find(t=>t.entityId===(e.id??e.entityId));
    return Number.isSafeInteger(next?.scriptDataNum1)
     ?{...e,scriptDataNum1:next.scriptDataNum1,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:next.scriptDataNum1}}:e;
   }
   return e;
  });
 }
 if(primaryRally&&compoundIds.has(source.cardId))for(const key of beetleBounds.unknownFields){
  const value=input.playerBoard.player.globalInfo[key],delta=value-nativeBeetleStart[key];
  if(!Number.isSafeInteger(value)||value<0||delta!==primaryRally.currentPair[beetleKeys.indexOf(key)]*primaryRally.count)
   return {status:'observation-boundary',reason:'sdk-beetle-rally-lower-bound-unbound'};
  draft.flags={...draft.flags,nativeBeetleGrowthFloor:{...draft.flags?.nativeBeetleGrowthFloor,[key]:value}};
 }
 if(primaryRally)for(const key of primaryRally.globalKeys||[]){
  const before=draft.globalInfo?.[key];let after=input.playerBoard.player.globalInfo[key];
  // The frozen Blue Whelp hook owns dispatch; its SDK literal must not
  // replace an observed current script amount, including a literal zero.
  if(base==='BG33_924'&&key==='TavernSpellHealthBuff'&&Number.isSafeInteger(primaryRally.spellHealth))
   after=before+primaryRally.spellHealth*primaryRally.count;
  if(!Number.isSafeInteger(before)||!Number.isSafeInteger(after))return {status:'observation-boundary',reason:'recruit-rally-global-counter-unobserved'};
  draft.globalInfo={...draft.globalInfo,[key]:after};
  if(after!==before)events.push({sourceEntityId:source.id,targetId:'player:'+draft.playerId,globalKey:key,before,after,trigger:'sdk-recruit-rally'});
 }
 if(swallow){
  const retained=new Set(input.opponentBoard.board.map(e=>e.entityId)),meals=new Set(shop.map(e=>e.id)),oldSize=draft.shop.length;
  draft.shop=draft.shop.filter(e=>!meals.has(e.id)||retained.has(e.id));
  if((primaryConsume===true||primaryConsume?.spell||primaryConsume?.playedDemonSticker)&&draft.shop.length!==oldSize)
   draft.shop=draft.shop.map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
  draft.trinkets=(draft.trinkets||[]).map(e=>{
   const s=swallowBinding.statues.find(s=>(s.id??s.entityId)===(e.id??e.entityId));
   return s?{...e,scriptDataNum1:s.remaining,...(e.tags?{tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:s.remaining}}:{})}:e;
  });
 }
 const opened=new Set((swallowBinding?.paymentArrivals||[]).filter(p=>p.done&&(p.family==='chest-open'||p.openedEntityId!=null))
  .map(p=>p.openedEntityId??p.chestEntityId));
 if(opened.size||replayOpenedChests.size)draft.hand=draft.hand.filter(e=>!opened.has(e.id)&&!replayOpenedChests.has(e.id));
 if(primaryGolden&&input.playerBoard.board.some(e=>!draft.board.some(old=>old.id===e.entityId)))
  return {status:'observation-boundary',reason:'golden-created-board-identity-requires-observation'};
 const publishHeldPlayerLayers=(held,next,{newHand=true}={})=>{
  if(next.nativeThresholdShield)_reqThresholdKeywords().projectCopy(next,held,draft);
  const observation=next.nativeBattlecryObservation;
  if(observation?.basis==='new-original-hand-native-parameters'&&observation.creation?.kind==='original-string'
   &&observation.creation.sourceSha256===cards.cardsSource.sha256&&observation.sourceEntityId===next.entityId
   &&observation.cardId===held.cardId){
   held.nativeBattlecryObservation={...structuredClone(observation),sourceEntityId:held.id,
    context:srcMod().stamp(draft)};
  }
  if(next.currentHistorySelfScalingCreationParameters){
   const creation=next.currentHistorySelfScalingCreationParameters;
   held.currentHistorySelfScalingCreationParameters=structuredClone(creation);
   const scriptSlots=creation.scriptSlots??[...creation.pair,null,null,null,null];
   for(let i=0;i<6;i++)held.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]=held['scriptDataNum'+(i+1)]=scriptSlots[i];
  }
  if(next.currentHistorySelfScalingLayer){
   const marker=next.currentHistorySelfScalingLayer;
   held.currentHistorySelfScalingLayer={...structuredClone(marker),entityId:held.id};
   if(newHand&&(marker.status!=='bound'||marker.applied!==true)){
    for(const [axis,tag]of [['attack','ATK'],['health','HEALTH']])held.statBounds={...held.statBounds,
     [axis]:{min:held.tags[tag],max:null,basis:'new-original-hand-history-self-layer-unobserved'}};
    recruitDeathUnpriced.add('native-new-hand-history-self-layer-unobserved:'+next.cardId);
   }
  }
  if(next.currentFleshlingCreationParameters){
   const marker=next.currentFleshlingCreationParameters;
   held.currentFleshlingCreationParameters=structuredClone(marker);
   for(let i=0;i<2;i++)held.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]=held['scriptDataNum'+(i+1)]=marker.pair[i];
   if(newHand&&marker.status!=='known')recruitDeathUnpriced.add('native-new-hand-fleshling-discard-history-unobserved:'+next.cardId);
  }
  if(next.currentCopiedFormOrigin?.expected?.schema==='native-owned-hand-parameter-copy/v1'){
   const marker=next.currentCopiedFormOrigin;
   held.currentCopiedFormOrigin={...structuredClone(marker),resultEntityId:held.id};
   held.projectionFromEntityId=next.projectionFromEntityId;
   const observation=next.nativeBattlecryObservation;
   if(observation?.basis==='owned-current-parameter-copy'&&observation.sourceEntityId===next.entityId
    &&observation.cardId===held.cardId)
    held.nativeBattlecryObservation={...structuredClone(observation),sourceEntityId:held.id,
     context:srcMod().stamp(draft)};
   for(let i=0;i<6;i++){
    const key='TAG_SCRIPT_DATA_NUM_'+(i+1),value=marker.parameters[i];
    if(value===null){delete held.tags[key];delete held['scriptDataNum'+(i+1)];}
    else held.tags[key]=held['scriptDataNum'+(i+1)]=value;
   }
  }
  if(next.currentUndeadPlayerBonus){
   const marker=next.currentUndeadPlayerBonus;
   held.currentUndeadPlayerBonus=structuredClone(marker);
   if(newHand)for(const [axis,tag]of [['attack','ATK'],['health','HEALTH']])
    if(!Number.isSafeInteger(marker[axis])||marker[axis]<0){
     held.statBounds={...held.statBounds,[axis]:{min:held.tags[tag],max:null,
      basis:axis==='attack'?'new-original-hand-stats; existing-player-undead-aura-unobserved'
       :'new-original-hand-stats; existing-player-undead-health-aura-unobserved'}};
     recruitDeathUnpriced.add((axis==='attack'?'native-new-hand-undead-aura-baseline-unobserved:'
      :'native-new-hand-undead-health-aura-baseline-unobserved:')+next.cardId);
    }
  }
  if(next.currentEternalKnightPlayerBonus){
   const marker=next.currentEternalKnightPlayerBonus;
   held.currentEternalKnightPlayerBonus=structuredClone(marker);
   if(newHand)for(const [axis,tag,key]of [['attack','ATK','EternalKnightAttackBuff'],['health','HEALTH','EternalKnightHealthBuff']])
    if(marker.unknownFields.some(field=>field==='EternalKnightsDeadThisGame'||field===key)){
     held.statBounds={...held.statBounds,[axis]:{min:held.tags[tag],max:null,
      basis:'new-original-hand-stats; eternal-knight-known-player-counter-contributions-only'}};
     recruitDeathUnpriced.add('native-new-hand-eternal-knight-'+axis+'-counter-baseline-unobserved:'+next.cardId);
    }
  }
 };
 const carriesQuestAttackDeath=input.playerBoard.player.questRewards.includes(ATTACK_DEATH_QUEST_REWARD),
  nightmareMarks=api.engine.version==='2.1.5'&&(recruitDeathEffects||['butchering','jailer-sticker'].includes(primaryTavernSpell?.mode))
   ?require('../data/season15-nightmare-deathrattle').isNativeGrant:null;
 for(const zone of ['board','hand',...(primaryBait?.targetId!=null||nativeShopTarget||nature||activeTaughtStaff||gemShopTarget||spellCast?.raceReinforcement?.shopIds.length||primaryStats?.targetZone==='SHOP'||primaryGolden?.targetZone==='SHOP'||primaryStatSequence?.some(e=>e.targetZone==='SHOP')||primaryKeyword?.targetZone==='SHOP'||primaryTavernSpell?.targetZone==='SHOP'?['shop']:[])]){
  const output=zone==='board'?input.playerBoard.board:zone==='shop'?input.opponentBoard.board:input.playerBoard.player.hand;
  for(const next of output){
   const old=draft[zone].find(e=>e.id===next.entityId);
   if(old){
    if(timewarpedAlleycat&&zone==='board')old.tags.ZONE_POSITION=output.indexOf(next)+1;
    if(zone==='hand'&&old.cardId==='BG36_520t'&&Number.isSafeInteger(next.scriptDataNum1)&&old.tags?.TAG_SCRIPT_DATA_NUM_1!==next.scriptDataNum1){
     Object.assign(old,_reqSpendChest().updateChest(old,next.scriptDataNum1));continue;
    }
    if(cards.getCard(old.cardId,false)?.type!=='Minion')continue;
    const maximumHealth=assignment?next.maxHealth:next.health,
     attack=next.attack-old.tags.ATK,health=maximumHealth-old.tags.HEALTH,damage=assignment?maximumHealth-next.health:null;
    const damageObserved=assignment&&(primaryStats?.targetId===old.id||_reqMinionCopy().currentDamage(old)!==null);
    old.tags={...old.tags,ATK:next.attack,HEALTH:maximumHealth,...(damageObserved&&Number.isSafeInteger(damage)&&damage>=0?{DAMAGE:damage}:{})};
    if(zone==='hand')publishHeldPlayerLayers(old,next,{newHand:false});
    if(zone==='board'&&next.currentHistorySelfScalingLayer)
     old.currentHistorySelfScalingLayer={...structuredClone(next.currentHistorySelfScalingLayer),entityId:old.id};
    // Native departure clamps a surviving recipient's current health to one.
    // This recruit adapter carries maximum health as its native health axis;
    // preserve that same clamp in the separate observed DAMAGE coordinate.
    if(primaryRemoval&&health<0&&Number.isSafeInteger(old.tags.DAMAGE)&&old.tags.DAMAGE>=0)
     old.tags.DAMAGE=Math.min(old.tags.DAMAGE,Math.max(0,maximumHealth-1));
    if(old.statBounds)old.statBounds=Object.fromEntries(Object.entries(old.statBounds).map(([axis,bound])=>[axis,
     {...bound,min:axis==='attack'?next.attack:maximumHealth}]));
    if(replayTaughtMissingAxes.has('TavernSpellAttackBuff')&&replayTaughtGained.attack.has(old.id))
     old.statBounds={...old.statBounds,attack:{min:next.attack,max:null,basis:'taught-spell-current-bonus-unobserved'}};
    if(replayTaughtMissingAxes.has('TavernSpellHealthBuff')&&replayTaughtGained.health.has(old.id))
     old.statBounds={...old.statBounds,health:{min:maximumHealth,max:null,basis:'taught-spell-current-bonus-unobserved'}};
    if(primaryGolden&&old.id===primaryGolden.targetId){
     const beforeCardId=old.cardId;
     const knownActivity=Object.fromEntries(['SILENCED','DORMANT'].map(key=>[key,_reqDataCurrentActivity().read(old,key).value]));
     old.cardId=next.cardId;old.projectionOnly=true;old.tags.PREMIUM=primaryGolden.mode==='expire'?0:1;old.enchantments=structuredClone(next.enchantments||[]);
     old.goldenFormProjection={kind:'conditional-golden-form',fromCardId:beforeCardId,toCardId:next.cardId,
      normalCardId:primaryGolden.normalCardId??beforeCardId,goldenCardId:primaryGolden.goldenCardId,
      sourceEntityId:source.id,sourceCardId:source.cardId,direction:primaryGolden.mode==='expire'?'normal':'golden',
      ...(goldenHealthLayer?{healthConditional:goldenHealthLayer.binding}:{})};
     // A normal form's live counter/text provenance cannot certify its new
     // golden form. New current parameters await the observed transformation.
     delete old.tagSnapshot;delete old.tagSources;delete old.currentMinionEvidence;delete old.scriptSlotObservation;delete old.tags.CARDTEXT;
     for(const [key,value]of Object.entries(knownActivity))if(value!==null)old.tags[key]=value?1:0;else delete old.tags[key];
     for(let n=1;n<=6;n++){delete old.tags['TAG_SCRIPT_DATA_NUM_'+n];delete old['scriptDataNum'+n];}
    }
    if(zone==='board'&&completedWarbandMissions.has(old.id)){
     const key='TAG_SCRIPT_DATA_NUM_1';
     nativeBoardCounters.push({entityId:old.id,cardId:old.cardId,slot:1,key,before:1,after:0,missionCompleted:true});
     old.tags[key]=old.scriptDataNum1=0;
     old.tags.USE_ALTERNATE_CARD_TEXT=1;
    }
    if(recruitDeathEffects&&zone==='board'&&require('./season15/crypt-crawler-recruit').IDS.has(old.cardId)
     &&Number.isSafeInteger(next.scriptDataNum1)&&next.scriptDataNum1<old.tags.TAG_SCRIPT_DATA_NUM_1){
     const key='TAG_SCRIPT_DATA_NUM_1';
     nativeBoardCounters.push({entityId:old.id,cardId:old.cardId,slot:1,key,before:old.tags[key],after:next.scriptDataNum1});
     old.tags[key]=old.scriptDataNum1=next.scriptDataNum1;
     old.tags.USE_ALTERNATE_CARD_TEXT=next.scriptDataNum1===0?1:0;
    }
    if(currentStatOperations&&api.mappings[old.cardId]?.onStatsChanged||primaryDiscard&&old.id===source.id
     ||(compoundIds.has(source.cardId)||nativeBoardOrigins.size)&&zone==='board')for(let n=1;n<=6;n++){
     const key='TAG_SCRIPT_DATA_NUM_'+n,value=next['scriptDataNum'+n];
     const aphlassHistory=primaryDiscard&&old.id===source.id&&/^BGFYM_005(?:_G)?$/.test(old.cardId)&&(n===3||n===4);
     if((Number.isSafeInteger(old.tags[key])||aphlassHistory)&&Number.isSafeInteger(value)&&value>=0&&old.tags[key]!==value){
      if(compoundIds.has(source.cardId)||nativeBoardOrigins.size)nativeBoardCounters.push({entityId:old.id,cardId:old.cardId,slot:n,key,before:old.tags[key],after:value});
      old.tags[key]=value;old['scriptDataNum'+n]=value;
     }
    }
    if(automaticGems||gemReplayed||keywordGemRecipients.has(old.id)||primaryGem||primaryAura||sylvarPair&&zone==='board'
     ||source.cardId==='BG35_MagicItem_710'&&primaryTavernSpell?.mode==='trinket-after-spell'&&zone==='board')old.enchantments=cloneSharingLive(next.enchantments||[]);
    if(zone==='board'&&nightmareMarks){
     const retained=(old.enchantments||[]).filter(nightmareMarks).length,
      added=next.enchantments.filter(nightmareMarks).slice(retained);
     if(added.length){
      old.enchantments=[...(old.enchantments||[]),...cloneSharingLive(added)];
      old.tags.DEATHRATTLE=1;
     }
    }
    if(zone==='board'&&carriesQuestAttackDeath){
     const previous=(old.enchantments||[]).filter(e=>e.cardId===ATTACK_DEATH_QUEST_AURA).length,
      added=next.enchantments.filter(e=>e.cardId===ATTACK_DEATH_QUEST_AURA).slice(previous);
     if(added.length)old.enchantments=[...(old.enchantments||[]),...cloneSharingLive(added)];
    }
    if(primaryAura&&zone==='board')for(const mark of old.enchantments.filter(m=>m.cardId==='BG36_MagicItem_403e')){
     mark.projectionOnly=true;mark.projectionKind='hammer-aura';mark.projectionContext=srcMod().stamp(draft);
     mark.attachedEntityId=old.id;
    }
    if(currentStatOperations||nativeShopTarget||nativeDamage||replayKeywordPrimary||tbMod().literalTargetRules[source.cardId]?.keyword||thresholdRules.IDS.has(old.cardId)||primaryBait||primaryTriple||primaryKeyword||primaryTavernSpell?.mode==='keyword-source'||primaryGolden||sefin||bubbleBattlecry||(nativeMagneticTurn||swallow&&(swallowBinding.claws.length||swallowBinding.copyMealKeywords))&&zone==='board'){
     if(nativeMagneticTurn)old.enchantments=cloneSharingLive(next.enchantments);
     for(const [key,tag]of Object.entries(keywordFields))if(next[key]||primaryGolden&&old.id===primaryGolden.targetId
        ||(currentStatOperations||nativeDamage||primaryTriple||primaryKeyword||primaryTavernSpell?.mode==='keyword-source')&&Object.hasOwn(old.tags,tag)){
       if(tag==='VENOMOUS'&&next[key]&&temporaryGemVenomous.has(old.id)){
        const life=_reqHeroCurrentStats(),known=bonusKeywordsMod.knowledge(old).venomous;
        draft.flags={...draft.flags,temporaryHeroKeywords:[...life.temporaryKeywordMarks(draft)
         .filter(m=>m.id!==old.id||m.keyword!==tag),{id:old.id,cardId:old.cardId,zone,keyword:tag,
          duration:known?'until-next-turn':'unverified-retention',...(known?{beforeKeyword:false}:{reason:'gem-keyword-underlying-state-unobserved'})}]};
       }
       if(swallow&&!old.tags[tag])events.push({sourceEntityId:source.id,targetId:old.id,zone,attack:0,health:0,
        keyword:tag,trigger:'consume-claw-keyword'});
       if((sefin||bubbleBattlecry)&&!present(old.tags[tag])&&next[key])events.push({sourceEntityId:source.id,targetId:old.id,zone,attack:0,health:0,
        keyword:tag,trigger:bubbleBattlecry?'sdk-primary-battlecry-keyword':'sdk-end-turn-keyword'});
       // SDK keywords are booleans; a live shield tag may carry multiple
       // hits. An unchanged active SDK shield must not erase that count.
       old.tags[tag]=next[key]?(tag==='DIVINE_SHIELD'&&present(old.tags[tag])?old.tags[tag]:1):0;
      }
    }
    if(thresholdRules.IDS.has(old.cardId))thresholdRules.project(old,next,thresholdBindings.get(old.id),draft);
    const hammer=zone==='board'?hammerPairs?.get(old.id):null;
    if(hammer)Object.assign(old,slotsMod.projectPair(old,cards.getCard(hammer.cardId,false).text,hammer.before,
     [next.scriptDataNum1,next.scriptDataNum2]));
    if(zone==='board'&&counters.some(counter=>counter.id===old.id&&counter.cardId===old.cardId)){
     const template=cards.getCard(old.cardId,false)?.text,before=old.tags.TAG_SCRIPT_DATA_NUM_1;
     if(template&&old.tags.CARDTEXT===template.replaceAll('@',String(before)))
      old.tags.CARDTEXT=template.replaceAll('@',String(next.abiityChargesLeft));
     old.tags.TAG_SCRIPT_DATA_NUM_1=next.abiityChargesLeft;old.scriptDataNum1=next.abiityChargesLeft;
    }
    if(!hasPrimary&&old.id===source.id&&base==='BG24_003'){
     const step=currentNether?cards.getCard(source.cardId,false).scriptNums[1]:source.cardId.endsWith('_G')?2:1;
     const value=amount+step;
     if(currentNether&&!startReplay){old.tags.TAG_SCRIPT_DATA_NUM_1=amount;old.scriptDataNum1=amount;}
     old.tags.TAG_SCRIPT_DATA_NUM_2=value;old.scriptDataNum2=value;
    }
    const temporaryHealth=temporaryArrivalGains.get(old.id)||0;
    const healthChanges=healthThresholdEvents.filter(e=>e.targetId===old.id&&e.zone===zone),
     attachedHistory=endTurnBattleScarsGains.filter(e=>e.targetId===old.id&&e.zone===zone),layerChanges=[...healthChanges,...attachedHistory];
    if(layerChanges.length){
     const a=attack-layerChanges.reduce((sum,e)=>sum+e.attack,0),h=health-layerChanges.reduce((sum,e)=>sum+e.health,0);
     if(a||h)events.push({sourceEntityId:source.id,targetId:old.id,zone,attack:a,health:h,trigger:'sdk-stat-callback'});
     events.push(...layerChanges);
    }else if(goldenHealthLayer&&old.id===primaryGolden.targetId&&(goldenHealthLayer.attack||goldenHealthLayer.health)){
     const a=attack-goldenHealthLayer.attack,h=health-goldenHealthLayer.health;
     if(a||h)events.push({sourceEntityId:source.id,targetId:old.id,zone,attack:a,health:h,trigger:'sdk-golden-primary'});
     events.push({sourceEntityId:old.id,sourceCardId:old.cardId,targetId:old.id,zone,
      attack:goldenHealthLayer.attack,health:goldenHealthLayer.health,
      lifetime:'while-owner-health-threshold',trigger:'golden-current-health-condition'});
    }else if(temporaryHealth){
     if(attack||health-temporaryHealth)events.push({sourceEntityId:source.id,targetId:old.id,zone,attack,
      health:health-temporaryHealth,trigger:'sdk-hand-arrival'});
     events.push({sourceEntityId:old.id,targetId:old.id,zone,attack:0,health:temporaryHealth,
      lifetime:'until-next-turn',trigger:'sdk-hand-arrival'});
    }else if(attack||health)events.push({sourceEntityId:source.id,targetId:old.id,zone,attack,health,
      ...(historyCallbackIds.has(old.cardId)||primaryTriple||primaryRemoval||primaryBoardEntry||primaryGoldenPlay||primaryGoldSpend||primaryElementalPlay?{lifetime:'while-source-active'}:{}),trigger:primaryElementalPlay?'recruit-elemental-play':primaryGoldSpend?'recruit-gold-spend':primaryGoldenPlay?'recruit-golden-play':primaryBoardEntry?'recruit-board-entry':primaryRemoval?'recruit-aura-despawn':primaryTriple?'triple-aura-despawn':primaryArrivals?'sdk-hand-arrival':primaryBattlecry?'sdk-primary-battlecry':battlecry?'sdk-battlecry':'sdk-end-turn'});
   }else if(zone==='board'&&(primaryBait||primarySacrifice||primaryRecruitDeath||timewarpedAlleycat||compoundIds.has(source.cardId)||nativeBoardOrigins.size)){
    const definition=cards.getCard(next.cardId,false),token=timewarpedAlleycat?'BG_CFM_315t':tbMod().alleycatTokens[source.cardId];
    if(!primaryBait&&!primarySacrifice&&!primaryRecruitDeath&&next.cardId!==(token??'BG28_603t')||definition?.type!=='Minion'||![next.attack,next.health].every(n=>Number.isSafeInteger(n)&&n>=0))
     return {status:'observation-boundary',reason:'sdk-compound-beetle-created-unit-unbound'};
    const id=_reqPlanningState().projectedEntityId(draft,`spawn:sdk:${source.id}:${draft.board.length}:${next.entityId}`);
    const body=projectedBeetle(next,id,nativeBoardOrigins.get(next.entityId)??source.id,draft.playerId,output.indexOf(next)+1,token||primaryBait||primarySacrifice||primaryRecruitDeath?[]:beetleBounds.unknownFields,!!(primarySacrifice||primaryRecruitDeath||timewarpedAlleycat));
    draft.board.push(projectAcquiredLand(body,draft,{preserveCurrent:!!next.currentCopiedFormOrigin}));
    events.push({sourceEntityId:source.id,targetId:id,cardId:next.cardId,summoned:1,attack:next.attack,health:next.health,trigger:timewarpedAlleycat?'sdk-end-turn':'sdk-primary-battlecry'});
   }else if(zone==='hand'){
    // The installed spell generators return null identities intentionally.
    // Keep only their known type/quantity; never assign a playable spell.
    if(next.cardId==null&&['BG28_595','BG31_178'].includes(base)){
     next.resourceFamily='tavern-spell';next.resourceSourceId=source.id;
    }
    const definition=cards.getCard(next.cardId,false),createdCorruption=base==='BG36_115'&&next.cardId==='BG36_301t';
    if(createdCorruption&&!require('./tavern-spell-primary').primaryDefinitionMatches(next.cardId,definition))
     return {status:'observation-boundary',reason:'sdk-nightmare-corrosion-definition-unbound'};
    const printed=createdCorruption&&catalogRecords[next.cardId].printed.scriptSlots,
     // The server first creates the printed card, then applies the owner's
     // existing tavern quality in the same end-turn sequence.
     quality=printed&&require('./generated-tavern-cast').tavernQuality(draft),
     corruptionPair=quality&&api.utils.withTavernSpellStatBuff({globalInfo:quality.values},
      printed[0],printed[1]),
     damage=Number.isSafeInteger(next.maxHealth)&&Number.isSafeInteger(next.health)&&next.maxHealth>=next.health
      ?next.maxHealth-next.health:null,
     slot=n=>corruptionPair&&n<=2?(n===1?corruptionPair.attack:corruptionPair.health):next['scriptDataNum'+n],
     slots=base==='BG35_123'?{}:Object.fromEntries(Array.from({length:6},(_,i)=>i+1)
      .filter(n=>Number.isFinite(slot(n))).map(n=>['TAG_SCRIPT_DATA_NUM_'+n,slot(n)]));
    draft.hand.push({id:next.recruitReceiptEntityId??(primaryTriple&&next.recruitMergeProjection?tripleProjection.golden.id:_reqPlanningState().projectedEntityId(draft,`end:sdk:${source.id}:${draft.hand.length}:${next.entityId}`)),cardId:next.cardId,generated:true,projectionOnly:true,
     ...(next.recruitMergeStatsUnobserved?{recruitMergeStatsUnobserved:true}:{}),
     ...(next.handAcquisitionHealthConditional?{handAcquisitionHealthConditional:structuredClone(next.handAcquisitionHealthConditional)}:{}),
     ...(next.resourceTokenKey?{resourceTokenKey:next.resourceTokenKey}:{}),
     ...(next.resourceParentKey?{resourceParentKey:next.resourceParentKey}:{}),
     ...(next.resourceFamily?{resourceFamily:next.resourceFamily}:{}),
     ...(next.resourcePrintedCost==null?{}:{resourcePrintedCost:next.resourcePrintedCost}),
     ...(next.resourceMinPrintedCost==null?{}:{resourceMinPrintedCost:next.resourceMinPrintedCost}),
     ...(next.resourceMaxTier==null?{}:{resourceMaxTier:next.resourceMaxTier}),
     ...(primaryResourceBattlecry||nativeResourceReplayApplied?{sdkArrivalCallbacksApplied:true}:{}),
     ...(['tavern-spell','spellcraft','bounty','chest','fixed-battlecry-spell'].includes(next.resourceFamily)&&Number.isSafeInteger(next.resourceSourceId)?{
      resourceSourceId:next.resourceSourceId,sdkArrivalCallbacksApplied:true}:{}),
     enchantments:cloneSharingLive(next.enchantments||[]),tags:{CONTROLLER:draft.playerId,ZONE:'HAND',ZONE_POSITION:draft.hand.length+1,
      CARDTYPE:definition?.type==='Minion'?'MINION':definition?.type==='Battleground_spell'||['tavern-spell','bounty'].includes(next.resourceFamily)?'BATTLEGROUND_SPELL':'SPELL',...slots,
      ...(definition?.type==='Minion'?Object.fromEntries(Object.entries(keywordFields)
       .map(([key,tag])=>[tag,next[key]?1:0])):{}),
      ...(definition?.type==='Minion'?{...(next.silenced===null?{}:{SILENCED:next.silenced?1:0}),
       ...(next.dormant===null?{}:{DORMANT:next.dormant?1:0}),...(damage===null||next.recruitMergeStatsUnobserved?{}:{DAMAGE:damage}),
       PREMIUM:next.premium?1:0,TECH_LEVEL:next.tavernTier??definition.techLevel}:{}),
      ...(next.maxHealth&&!next.recruitMergeStatsUnobserved?{ATK:next.attack,HEALTH:next.maxHealth}:{} )}});
    const projectedHeld=next.recruitReceiptEntityId||next.recruitMergeProjection?draft.hand.at(-1)
     :projectAcquiredLand(draft.hand.at(-1),draft,{preserveCurrent:!!next.currentCopiedFormOrigin});
    draft.hand[draft.hand.length-1]=projectedHeld;
    publishHeldPlayerLayers(projectedHeld,next);
    if(next.recruitDeathGenerationSource)projectedHeld.recruitDeathGenerationSource={...next.recruitDeathGenerationSource};
    if(next.magneticAttachments?.length)projectedHeld.magneticAttachments=structuredClone(next.magneticAttachments);
    for(const m of projectedHeld.enchantments||[])if(m.projectionOnly)m.attachedEntityId=projectedHeld.id;
    if(next.recruitMergeProjection)_reqTripleReward().applyMergedLayers(draft,{...next.recruitMergeProjection,golden:projectedHeld});
    events.push({sourceEntityId:source.id,targetId:draft.hand.at(-1).id,cardId:next.cardId,generatedCards:1,trigger:base==='BG35_123'?'end-turn-copy':'sdk-end-turn',
     ...(quality?{generatedTavernQualityKnown:quality.known}:{}),
     ...(next.recruitDeathGenerationSource?{generatorSource:{...next.recruitDeathGenerationSource}}:{}),
     ...(oneCostSpells&&next.resourceSourceId===source.id?{printedCost:oneCostSpells.printedCost}:{}),
     ...(next.resourceFamily?{resourceFamily:next.resourceFamily,scope:'typed-quantity-not-observed-identity'}:{}),
     ...(next.resourcePool?{resourcePool:next.resourcePool}:{})});
   }
  }
  if(zone==='board'&&(compoundIds.has(source.cardId)||nativeBoardOrigins.size)){
   const projectedIds=new Map(output.map((e,i)=>[e.entityId,i]));
   draft.board.sort((a,b)=>(projectedIds.get(a.id)??a.tags.ZONE_POSITION-1)-(projectedIds.get(b.id)??b.tags.ZONE_POSITION-1));
   draft.board=draft.board.map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
  }
 }
 if(tichondrius){
  // The native trigger advances its first slot. The damage reward uses that
  // same current amount for both stat axes.
  const current=input.playerBoard.board.find(card=>card.entityId===source.id).scriptDataNum1;
  const projected=draft.board.find(card=>card.id===source.id);
  for(const slot of [1,2]){
   projected.tags['TAG_SCRIPT_DATA_NUM_'+slot]=current;
   projected['scriptDataNum'+slot]=current;
  }
 }
 if(timewarpedAlleycat)draft.board.sort((left,right)=>left.tags.ZONE_POSITION-right.tags.ZONE_POSITION);
 if(musician){
  const projected=draft.board.find(card=>card.id===source.id);
  const steps=cards.getCard(source.cardId,false).scriptNums;
  for(const [index,value] of seasonalPair.entries()){
   const updated=value+steps[index];
   projected.tags['TAG_SCRIPT_DATA_NUM_'+(index+1)]=updated;
   projected['scriptDataNum'+(index+1)]=updated;
  }
 }
 if(primaryAura)draft.trinkets=draft.trinkets.map(e=>{
  const next=input.playerBoard.player.trinkets.find(t=>t.entityId===(e.id??e.entityId));
  if(!next||!['BG36_MagicItem_403','BG36_MagicItem_403t'].includes(e.cardId))return e;
  return {...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:next.scriptDataNum1,...(e.cardId.endsWith('403t')?{TAG_SCRIPT_DATA_NUM_2:next.scriptDataNum2}:{})},
   scriptDataNum1:next.scriptDataNum1,...(e.cardId.endsWith('403t')?{scriptDataNum2:next.scriptDataNum2}:{})};
 });
 const secret=input.playerBoard.player.secrets.find(e=>e.cardId==='BG_OldGod');
 if(secret&&draft.deity){
  const attack=secret.scriptDataNum2-draft.deity.attack,health=secret.scriptDataNum3-draft.deity.health;
  draft.deity={...draft.deity,attack:secret.scriptDataNum2,health:secret.scriptDataNum3};
  if(attack||health)events.push({sourceEntityId:source.id,targetId:`player:${draft.deity.playerEntityId}:deity`,
   attack,health,trigger:'sdk-hand-arrival',kind:'permanent-deity-stats'});
 }
 if(primaryRecruitDeath)draft.board.sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
 if(chromadrakes)chromadrakes.publish(draft,knownGlobals.BattlecriesTriggeredThisGame);
 // The SDK already advances acquisition quests and creates their rewards.
 draft.questEntities=structuredClone(input.playerBoard.player.questEntities);
 draft.questRewardEntities=structuredClone(input.playerBoard.player.questRewardEntities);
 const spellHealthDelta=(primaryRecruitDeath||replayDeathrattle)&&nativeGlobalGrowth?.delta.TavernSpellHealthBuff;
 if(primaryBait||primaryTriple||primarySacrifice||primaryRecruitDeath||primaryRemoval||primaryBoardEntry||primaryGoldenPlay||primaryGoldSpend||primaryElementalPlay||primaryGem||primaryGeneratedGems||nativeMagneticTurn||primaryHandCards||primaryResourceBattlecry||nativeResourceReplayApplied||heroResources)for(const key of Object.keys(draft.globalInfo??{}))
  if(!(spellHealthDelta&&key==='TavernSpellHealthBuff')
   &&Number.isFinite(input.playerBoard.player.globalInfo[key])&&(!['BeastsSummonedThisGame','DeathrattlesTriggeredThisGame','GoldenMinionsPlayedThisGame','BattlecriesTriggeredThisGame','GoldSpentThisGame','FrostlingBonus'].includes(key)||Number.isSafeInteger(knownGlobals[key])&&knownGlobals[key]>=0)&&(key!=='UndeadAttackBonus'&&key!=='UndeadHealthBonus'||key==='UndeadAttackBonus'&&undeadBonus||key==='UndeadHealthBonus'&&_reqUndeadPlayerBonus().knownHealth(undeadBonus)||Number.isSafeInteger(knownGlobals[key])))draft.globalInfo[key]=input.playerBoard.player.globalInfo[key];
 if(spellHealthDelta)require('./activation-model').projectKnownSpellQuality(draft,{TavernSpellHealthBuff:spellHealthDelta},id=>cards.getCard(id,false));
 if(primaryRecruitDeath){
  const before={},after={...draft.bloodGemStats},changed=[];
  for(const [axis,key]of [['attack','BloodGemAttackBonus'],['health','BloodGemHealthBonus']]){
   const quality=draft.bloodGemStats?.[axis],knownBonus=knownGlobals[key],settled=input.playerBoard.player.globalInfo[key];
   before[axis]=Number.isSafeInteger(quality)&&quality>=0?quality:
    Number.isSafeInteger(knownBonus)&&knownBonus>=-1?knownBonus+1:null;
   if(before[axis]!==null)after[axis]=before[axis];
   if(before[axis]===null||!Number.isSafeInteger(settled)||settled+1<0||settled+1===before[axis])continue;
   after[axis]=settled+1;changed.push(key);
   draft.globalInfo={...draft.globalInfo,[key]:settled};
  }
  if(changed.length){
   draft.bloodGemStats=after;
   draft.globalInfoKnownFields=[...new Set([...(draft.globalInfoKnownFields||[]),...changed])].sort();
   const context=srcMod().stamp(draft);
   if(context&&['attack','health'].every(axis=>Number.isSafeInteger(before[axis])&&before[axis]>=0
    &&Number.isSafeInteger(after[axis])&&after[axis]>=0))
    _reqGemQualityBattlecry().projectHandSources(draft,before,after,context,id=>cards.getCard(id,false));
  }
 }
 const nextUndeadBonus=input.playerBoard.player.undeadPlayerBonus;
 if(_reqUndeadPlayerBonus().ready(nextUndeadBonus)){
  draft.undeadPlayerBonus=structuredClone(nextUndeadBonus);
  draft.globalInfo={...draft.globalInfo,UndeadAttackBonus:nextUndeadBonus.attack};
  if(_reqUndeadPlayerBonus().knownHealth(nextUndeadBonus))draft.globalInfo.UndeadHealthBonus=nextUndeadBonus.health;
 }else if(Number.isSafeInteger(knownGlobals.UndeadAttackBonus))
  draft.globalInfo={...draft.globalInfo,UndeadAttackBonus:input.playerBoard.player.globalInfo.UndeadAttackBonus};
 if(!_reqUndeadPlayerBonus().knownHealth(nextUndeadBonus)&&Number.isSafeInteger(knownGlobals.UndeadHealthBonus))
  draft.globalInfo={...draft.globalInfo,UndeadHealthBonus:input.playerBoard.player.globalInfo.UndeadHealthBonus};
 if(nativeMagneticTurn)draft.trinkets=(draft.trinkets||[]).map(e=>{
  const binding=magneticPairs.get(e.id??e.entityId);if(binding?.kind!=='coil'||!binding.used)return e;
  return {...e,scriptDataNum1:null,scriptDataNum2:null,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:null,TAG_SCRIPT_DATA_NUM_2:null}};
 });
 if(demonBaitBattlecryTrace.length){
  draft.demonBaitInventory=structuredClone(baitHero.demonBaitInventory);
  draft.flags={...draft.flags,demonBaitBattlecries:[...(draft.flags?.demonBaitBattlecries||[]),...demonBaitBattlecryTrace]};
 }
 if(murkeye||replayEnd){
  if(repeatContext.flags?.nativeBeetleGrowthFloor)draft.flags={...draft.flags,nativeBeetleGrowthFloor:structuredClone(repeatContext.flags.nativeBeetleGrowthFloor)};
  draft.trinkets=repeatContext.trinkets;
  if(replayEvents.some(e=>e.deferredGold))draft.scheduledGold=repeatContext.scheduledGold;
  if(replayEvents.some(e=>e.freeRefresh?.counterObserved))draft.freeRefreshCount=repeatContext.freeRefreshCount;
  if(replayEvents.some(e=>e.upgradeDiscount?.reference))draft.upgradeEntity=repeatContext.upgradeEntity;
  if(replayEvents.some(e=>e.spellDiscount))draft.flags={...draft.flags,nativeNextSpellDiscount:repeatContext.flags.nativeNextSpellDiscount};
  if(replayEvents.some(e=>e.randomRefreshShop))draft.shopRaceBuffs=repeatContext.shopRaceBuffs;
  for(const key of replayGlobalKeys)draft.globalInfo={...draft.globalInfo,[key]:repeatContext.globalInfo[key]};
  const firstGemQuality=replayEvents.find(e=>e.bloodGemQuality)?.bloodGemQuality;
  if(firstGemQuality){
   draft.bloodGemStats=repeatContext.bloodGemStats;
   draft.globalInfo={...draft.globalInfo,BloodGemAttackBonus:draft.bloodGemStats.attack-1,BloodGemHealthBonus:draft.bloodGemStats.health-1};
   _reqGemQualityBattlecry().projectHandSources(draft,firstGemQuality.before,draft.bloodGemStats,
    srcMod().stamp(draft),id=>cards.getCard(id,false));
  }
  for(const [carrierId,{bound,mark}]of endTurnBattleScarsMarks){
   const carrier=draft.board.find(e=>e.id===carrierId);
   carrier.enchantments=carrier.enchantments.map(e=>e.cardId===bound.enchantmentCardId&&(bound.enchantmentEntityId!=null
    ?(e.entityId??e.id)===bound.enchantmentEntityId:e.projectionAttachmentKey===bound.attachmentProjectionKey)?structuredClone(mark):e);
  }
  const old=giMod().select(draft)?.BattlecriesTriggeredThisGame;
  if(replayHistoryTracked)draft.globalInfo={...draft.globalInfo,BattlecriesTriggeredThisGame:input.playerBoard.player.globalInfo.BattlecriesTriggeredThisGame};
  else if(Number.isSafeInteger(old)&&old>=0&&Number.isSafeInteger(old+replayCount))
   draft.globalInfo={...draft.globalInfo,BattlecriesTriggeredThisGame:old+replayCount};
  timewarpGrowth.advanceMurky(draft,replayCount);
  events.push(...replayEvents);
 }
 if(moonsteel){
  // "Improve" does not specify its increment/reset. This payout uses the
  // observed quality; a repeat or later cycle must not reuse the old value.
  draft.board=draft.board.map(e=>e.id!==source.id?e:{...e,scriptDataNum2:null,
   tags:{...e.tags,TAG_SCRIPT_DATA_NUM_2:null}});
 }
 for(const gain of gameState.recruitTemporaryStatEvents||[]){
  let total=events.find(e=>e.targetId===gain.targetId&&e.zone==='board'&&e.lifetime!=='until-next-turn');
  if(!total){total={sourceEntityId:source.id,targetId:gain.targetId,zone:'board',attack:0,health:0,trigger:'sdk-stat-callback'};events.push(total);}
  total.attack-=gain.attack;total.health-=gain.health;
  events.push({...gain,zone:'board',kind:'temporary-stats',lifetime:'until-next-turn',trigger:'sdk-stat-callback'});
 }
 if(heroResources){draft.rawHealth=heroResources.rawHealth;draft.armor=heroResources.armor;draft.health=draft.rawHealth+draft.armor;}
 _reqHeroDamageDiscount().add(draft,heroDiscountSources);
 const temporaryStatEvents=events.filter(e=>e.lifetime==='until-next-turn'),
  heldTemporary=_reqHeroCurrentStats().temporaryStatMarks(draft).length;
 temporaryStatEvents.forEach((event,i)=>{event.temporaryStatKey??=`sdk:${source.id}:${heldTemporary}:${i}`;});
 _reqHeroCurrentStats().recordTemporaryStatEvents(draft,events,{sourceEntityId:source.id,sourceCardId:source.cardId});
 if(primarySacrifice||primaryRecruitDeath)for(const born of draft.board.filter(e=>retainedRebornOrigins.has(e.rebornFromEntityId))){
  born.retainedFromEntityId=born.rebornFromEntityId;
  _reqHeroCurrentStats().carryRetainedRebornLayers(draft,born,born.rebornFromEntityId,previousRebornLayers);
 }
 const warbandUnpriced=[...unobservedWarbandMissions].map(id=>`warband-mission-current-counter-unobserved:${id}`);
 const unpriced=[...elementalKeywordReasons,...demonBaitBattlecryUnpriced,...recruitDeathUnpriced,...summonGrowthUnknown,...warbandUnpriced,...goldSpendUnpriced,...elementalPlayUnpriced,...new Set(battlecryUnknownSources.map(s=>s.reason)),...(gameState.recruitDiscardUnpriced||[]),
  ...[...partialArrivalSources].map(source=>'sdk-current-arrival-card-identity-unobserved:'+source),
  ...[...nativeStatQuestUnknown.values()].map(q=>'native-stat-quest-current-state-unobserved:'+q.cardId+':'+q.missingFields.join(',')),
  ...(thresholdDeferred.size?['threshold-shield-one-shot-state-unobserved']:[]),...(nativeMagneticTurn&&!primaryEndOnly?draft.board.filter(e=>!e.tags.SILENCED&&!e.tags.DORMANT)
   .flatMap(e=>(e.enchantments||[]).filter(m=>/回合结束/.test(cards.getCard(m.cardId,false)?.text||''))
    .map(m=>'sdk-inherited-magnetic-end-turn-unmodeled:'+m.cardId)):[]),
  ...[...magneticPairs.values()].filter(b=>b.kind==='coil'&&b.used).map(b=>'magnetic-coil-next-improvement-unobserved:'+b.cardId),
  ...(swallow&&swallowBinding.generated?['consume-statue-random-spell-identity-and-use-unobserved']:[]),
  ...(moonsteel?['moonsteel-next-improvement-amount-and-reset-unobserved']:[]),
  ...(oneCostSpells?['one-cost-spell-identity-current-cost-and-use-unobserved']:[]),
  ...(events.some(e=>e.generatedTavernQualityKnown===false)?['sdk-nightmare-corrosion-current-tavern-quality-unobserved']:[]),
  ...(fixedEndSpell&&events.some(e=>e.attack||e.health)
   &&['TavernSpellAttackBuff','TavernSpellHealthBuff'].some(key=>knownGlobals[key]==null)
   ?['end-turn-tavern-spell-quality-unobserved']:[]),
  ...(replayTaughtMissingAxes.size&&(replayTaughtGained.attack.size||replayTaughtGained.health.size)?['taught-spell-current-bonus-unobserved; guaranteed-floor-only']:[]),
  ...(replayScarsCounterUnobserved?['battle-scars-history-counter-unobserved']:[]),
  ...(replayChestOpened?['chest-opened-golden-minion-identity-unobserved']:[]),
  ...(replayBountyGenerated?['end-turn-bounty-primary-and-next-recruit-use-unobserved']:[])];
 if(generatedGemPrefixOmissions.length)unpriced.push(generatedGemPrefixReason);
 if(auraGlobalBefore&&(nativeGlobalGrowth?.delta.PirateAttackBuff||nativeGlobalGrowth?.delta.PirateHealthBuff)){
  const ids=[...draft.hand,...draft.shop||[]].filter(e=>tbMod().balladistIds.has(e.cardId)).map(e=>e.id);
  if(ids.length)draft.flags={...draft.flags,balladistParametersRequireObservation:[...new Set([...(draft.flags?.balladistParametersRequireObservation||[]),...ids])]};
 }
 if(!hasPrimary&&base==='BG32_821'){
  // The SDK dispatch owns the trigger. Apply the current increments to the retained spell slots as well as the player totals.
  const [a,h]=currentPair;
  require('./activation-model').projectKnownSpellQuality(draft,{TavernSpellAttackBuff:a,TavernSpellHealthBuff:h},id=>cards.getCard(id,false));
  events.push({sourceEntityId:source.id,targetId:'future-tavern-spells',attack:a,health:h,trigger:'sdk-end-turn-spell-strength'});
 }
 // An unknown next improvement does not hide a summon in this completed
 // invocation. Keep current quantity knowledge separate from future quality.
 const nativeSummonTraceComplete=!primaryGemBoundary&&unpriced.every(reason=>
  reason==='moonsteel-next-improvement-amount-and-reset-unobserved'
  ||summonGrowthUnknown.has(reason)
  ||warbandUnpriced.includes(reason)
  ||reason.startsWith('magnetic-coil-next-improvement-unobserved:'));
 require('./board-entry').projectSummonReplacement(draft,nativeSummonEvents,cards,{complete:nativeSummonTraceComplete});
 if(nativeSummonTraceComplete){
  events.push(...nativeSummonEvents);
 }
 const beastHistoryBefore=knownGlobals.BeastsSummonedThisGame,
  beastSummonDelta=primaryBattlecry&&nativeSummonTraceComplete&&nativeSummonEvents.length
   &&Number.isSafeInteger(beastHistoryBefore)&&beastHistoryBefore>=0
   ?input.playerBoard.player.globalInfo.BeastsSummonedThisGame-beastHistoryBefore:0;
 return {status:primaryGemBoundary||generatedGemPrefixOmissions.length?'observation-boundary':'modeled',events,nativeSummonEvents,nativeSummonTraceComplete,
  ...(battlecrySummonMerges.length?{battlecrySummonMerges}:{}),
  ...(unobservedWarbandMissions.size?{unobservedWarbandMissions:[...unobservedWarbandMissions]}:{}),
  ...(beastSummonDelta>0?{beastSummonDelta}:{}),
  ...(generatedGemPrefixOmissions.length?{knownPrefix:true,nextState:draft,reason:generatedGemPrefixReason,generatedGemPrefixOmissions}:{}),
  ...(primaryGeneratedGems?{nextState:draft,primaryGeneratedGems:{sourceEntityId:source.id,sourceCardId:source.cardId,
   ...(primaryGeneratedGems.targetIds?{targetIds:gemTargets}:{targetId:primaryGeneratedGems.targetId}),
   count:primaryGeneratedGems.count,gemStats:{...primaryGeneratedGems.gemStats},generatedFromHand:false}}:{}),
  ...(primaryGem?{nextState:draft,...(primaryGemPrimary?{primaryGemPrimary}:{}),...(primaryGemBoundary?{
   knownPrefix:true,reason:primaryGemBoundary==='held-blood-gem-conditional-type-unobserved'?primaryGemBoundary:'held-blood-gem-random-target-unobserved',nativeReason:primaryGemBoundary}: {})}:{}),
  ...(demonBaitBattlecryTrace.length?{demonBaitBattlecryTrace}:{}),...(endTurnBattleScarsTrace.length?{endTurnBattleScarsTrace}:{}),...(nativeRecruitShop?{currentShopDeathrattleEvents,currentShopDeathrattleSelections}:{}),...(tripleProjection?{tripleProjection:{...tripleProjection,golden:draft.hand.find(e=>e.id===tripleProjection.golden.id)}}:{}),...(deepBluesProjection?{deepBluesProjection}:{}),...(temporaryStatEvents.length?{temporaryStatEvents}:{}),...(compoundIds.has(source.cardId)||nativeBoardOrigins.size?{beetleBounds}:{}),...(nativeGlobalGrowth?{nativeGlobalGrowth}:{}),...(nativeBoardCounters.length?{nativeBoardCounters}:{}),...(primaryUndeadAttack||primaryBattlecry?.undeadHandAura||primaryTavernSpell?.undeadAmount?{undeadAttackDelta}:{}),...(unpriced.length?{unpriced}:{}),
  implementation:primaryGeneratedGems?'fixed-firestone-sdk/playBloodGemsOn+generated-current-quality':primaryGem?'fixed-firestone-sdk/playBloodGemsOn+held-current-quality':primaryTavernSpell?.mode==='butchering'?'fixed-firestone-sdk/castTavernSpell+recruit-processMinionDeath':primaryHeroDamage?'fixed-firestone-sdk/dealDamageToHero+recruit-life-and-armor':primaryTavernSpell?.mode==='health-double-taunt'?'fixed-firestone-sdk/updateTaunt+modifyStats':primaryElementalPlay?'fixed-firestone-sdk/onSpawned-current-elemental-play-increment':primaryGoldSpend?'fixed-firestone-sdk/onSpawned-current-gold-spend-threshold-increment':primaryGoldenPlay?'fixed-firestone-sdk/onSpawned-current-golden-play-increment':primaryBoardEntry?'fixed-firestone-sdk/board-aura-onSpawned+onOtherSpawned':primaryRemoval?'fixed-firestone-sdk/removeMinionFromBoard':primaryTriple?'fixed-firestone-sdk/removeAurasFromSelf+removeMinionFromBoard+triple-merge':primaryRecruitDeath?'fixed-firestone-sdk/recruit-processMinionDeath':primarySacrifice?'fixed-firestone-sdk/updateReborn+processMinionDeath+modifyStats':primaryUndeadAttack?'fixed-firestone-sdk/increaseUndeadAttackBonus':primaryBait?'fixed-firestone-sdk/recruit-bait-attack':primaryGolden?(primaryGolden.mode==='expire'?'fixed-firestone-sdk/aura-difference-normal-form':'fixed-firestone-sdk/makeMinionGolden'):primaryArrivals?'fixed-firestone-sdk/onCardAddedToHand':primaryDeity?'fixed-firestone-sdk/buffYourDeity':primaryAura?'fixed-firestone-sdk/HammerOfTwilight.'+(primaryAura.kind==='discard'?'onDiscard':'onOtherSpawned'):primaryDiscard?'fixed-firestone-sdk/onDiscard':primaryKeyword?'fixed-firestone-sdk/updateKeyword':primaryStats?primaryStats.mode==='set'?'fixed-firestone-sdk/setEntityStats':primaryStats.mode==='add-then-double'?'fixed-firestone-sdk/modifyStats+multiplyStats':'fixed-firestone-sdk/modifyStats':primaryRally?'fixed-firestone-sdk/rally':primaryTavernSpell?primaryTavernSpell.mode==='trinket-after-spell'?'fixed-firestone-sdk/afterTavernSpellCast':'fixed-firestone-sdk/castTavernSpell':spellCast?'fixed-firestone-sdk/'+(spellCast.callbackPhase||'onTavernSpellCast'):primaryBattlecry?tbMod().nativeImplementation(source.cardId):battlecry?'fixed-firestone-sdk/onBattlecryTriggered':swallow?'frozen-consume-primary/sdk-stats-and-arrival':'fixed-firestone-sdk/endOfTurn',actualGainConfirmed:false};
}
function projectedBeetle(next,id,creator,owner,position,unknownFields=[],damageCoordinates=false){
 return {id,cardId:next.cardId,generated:true,projectionOnly:true,enchantments:structuredClone(next.enchantments||[]),
  ...(next.rebornFromEntityId!=null?{rebornFromEntityId:next.rebornFromEntityId}:{}),
  ...(unknownFields.length?{statBounds:Object.fromEntries(unknownFields.map(key=>[key==='BeetleAttackBuff'?'attack':'health',
    {min:key==='BeetleAttackBuff'?next.attack:next.health,max:null,basis:'nonnegative-aura-plus-known-primary'}]))}:{}),
  tags:{CONTROLLER:owner,ZONE:'PLAY',ZONE_POSITION:position,CARDTYPE:'MINION',CREATOR:creator,
   ATK:next.attack,HEALTH:damageCoordinates?next.maxHealth:next.health,DAMAGE:damageCoordinates?next.maxHealth-next.health:0,SILENCED:0,DORMANT:0,
   ...Object.fromEntries(Object.entries({TAUNT:'taunt',DIVINE_SHIELD:'divineShield',WINDFURY:'windfury',REBORN:'reborn',
    VENOMOUS:'venomous',POISONOUS:'poisonous',STEALTH:'stealth'}).map(([k,v])=>[k,next[v]?1:0]))}};
}
const historyCallbackIds=new Set(['BG36_360t6','BG36_360_Gt6']);
const callbackIds=new Set(['BGS_041','TB_BaconUps_109','BG25_040','BG25_040_G','BG31_142','BG31_142_G','BG36_MagicItem_203',...historyCallbackIds]);
const heldBattlecryCallback=e=>/^BG31_142(?:_G)?$/.test(e.cardId)||historyCallbackIds.has(e.cardId);
function ownsBattlecryHistory(draft,cards){
 if(!cards?.getCard||!srcMod().stamp(draft))return false;
 const anyActive=[...draft.board,...draft.hand].some(e=>historyCallbackIds.has(e.cardId)&&active(e));
 return anyActive&&bindBattlecryCallbacks(draft,cards).status==='modeled';
}
function projectBattlecries(draft,count,{cards,historyReplay=null,source:played=null}={}){
 if(!Number.isSafeInteger(count)||count<1||count>6)return {status:'observation-boundary',reason:'sdk-battlecry-repeat-unbound'};
 const bindings=bindBattlecryCallbacks(draft,cards);if(bindings.status!=='modeled')return bindings;
 const observed=giMod().select(draft)?.BattlecriesTriggeredThisGame,
  historyKnown=Number.isSafeInteger(observed)&&observed>=0,
  bound=bindings.sources;
 if(!bound.length&&!historyReplay&&!historyKnown&&!bindings.unknownSources.length){
  return timewarpGrowth.advanceMurky(draft,count)
   ?{status:'modeled',events:[],implementation:'recruit-battlecry-count',actualGainConfirmed:false}
   :{status:'not-applicable'};
 }
 // Recruit candidate drafts can share entities with their input. Publish
 // only a completed detached SDK result, preserving the observed snapshot.
 const {cloneSharingLive}=ssMod(),working={...draft,board:cloneSharingLive(draft.board),hand:cloneSharingLive(draft.hand),
  trinkets:cloneSharingLive(draft.trinkets||[]),globalInfo:{...draft.globalInfo},deity:cloneSharingLive(draft.deity??null)};
 const historyDispatch=historyReplay||historyKnown?{}:null,
  source=bound[0]??(historyReplay?working.board.find(e=>e.id===historyReplay.sources[0].carrierEntityId):null)
   ??[...working.board,...working.hand].find(e=>bindings.unknownSources.some(s=>s.entityId===e.id))??played,
  result=project(working,source,{cards,projectedOrder:true,battlecry:{sources:bound,count,historyDispatch,unknownSources:bindings.unknownSources}});
 if(result.status==='modeled'){
  for(const key of ['board','hand','deity','questEntities','questRewardEntities'])draft[key]=working[key];
  const old=giMod().select(draft)?.BattlecriesTriggeredThisGame;
  if(historyDispatch&&Number.isSafeInteger(old)&&old>=0)draft.globalInfo={...draft.globalInfo,BattlecriesTriggeredThisGame:historyDispatch.after};
  else if(Number.isSafeInteger(old)&&old>=0&&Number.isSafeInteger(old+count))
   draft.globalInfo={...draft.globalInfo,BattlecriesTriggeredThisGame:old+count};
  timewarpGrowth.advanceMurky(draft,historyDispatch?.delta??count);
 }
 return {...result,...(bindings.unknownSources.length?{unknownSources:bindings.unknownSources,partial:true}:{}),
  ...(historyDispatch&&result.status==='modeled'?{battlecryHistoryDispatch:historyDispatch}:{})};
}
// Exact finite choices over the same isolated SDK projection. No sampled
// state is licensed as the selected physical result or a future resource.
function enumerate(draft,sourceId,options,{maxWorlds=2048,maxWork=8192}={}){
 const {makeSearchState,hashSearchState}=ssMod(),pending=[[]],worlds=new Map(),sharedLiveCache=options.sharedLiveCache??null;let expanded=0;
 const ownsState=!!options.completeTransition&&options.completeTransitionOwnsState===true,
  sharedBase=ownsState?{...draft,...makeSearchState(draft,{copyValues:false}),transitionEvents:draft.transitionEvents||[]}:null,
  sharedSource=sharedBase?[...sharedBase.board,...(sharedBase.trinkets||[]),...sharedBase.hand,...(sharedBase.heroPowers||[]),...sharedBase.shop,
   ...(sharedBase.refreshEntity?[sharedBase.refreshEntity]:[]),...(sharedBase.upgradeEntity?[sharedBase.upgradeEntity]:[])].find(e=>e.id===sourceId):null;
 if(ownsState&&!sharedSource)return {status:'observation-boundary',reason:'sdk-outcome-source-unobserved'};
 while(pending.length){
  if(options.forecastBudget&&options.forecastBudget.now('sdk.enumerate-world')>=options.forecastBudget.deadline)
   return {status:'observation-boundary',reason:'sdk-outcome-time-budget'};
  if(++expanded>maxWork)return {status:'observation-boundary',reason:'sdk-outcome-work-cap'};
  const choices=pending.shift(),
   next=ownsState?{...sharedBase,transitionEvents:sharedBase.transitionEvents}:options.completeTransition
    ?{...draft,...makeSearchState(draft,{copyValues:!ownsState,shareLiveObservations:true}),transitionEvents:ownsState?draft.transitionEvents||[]:structuredClone(draft.transitionEvents||[])}:makeSearchState(draft,{shareLiveObservations:true}),
   source=ownsState?sharedSource:[...next.board,...(next.trinkets||[]),...(options.completeTransition?[...next.hand,...(next.heroPowers||[]),...next.shop,
    ...(next.refreshEntity?[next.refreshEntity]:[]),...(next.upgradeEntity?[next.upgradeEntity]:[])]:[])].find(e=>e.id===sourceId);
  if(!source)return {status:'observation-boundary',reason:'sdk-outcome-source-unobserved'};
  const result=options.completeTransition?options.completeTransition(next,{choices,offset:0}):project(next,source,{...options,random:{choices,offset:0}});
  if(result.status==='random-branch'){
   if(!Number.isSafeInteger(result.choiceCount)||result.choiceCount<2||pending.length+worlds.size+result.choiceCount>maxWorlds)
    return {status:'observation-boundary',reason:'sdk-outcome-enumeration-cap'};
   for(let i=0;i<result.choiceCount;i++)pending.push([...choices,i]);continue;
  }
  if(result.status!=='modeled'&&!(options.completeTransition&&['known','observation_boundary'].includes(result.status)))return result;
  const completed=options.completeTransition?result.nextState:next;
  // A completed zero-choice projection has no sibling world to deduplicate.
  if(choices.length===0&&pending.length===0)
   return {status:'enumerated',worlds:[{draft:completed,events:result.events,result,choices}],expanded};
  const key=hashSearchState(completed,{sharedLiveCache});
  if(!worlds.has(key))worlds.set(key,{draft:completed,events:result.events,result,choices,hash:key});
 }
 return {status:'enumerated',worlds:[...worlds.values()],expanded};
}
module.exports={supports,isSeasonEndSource,seasonEndTurnSpell,project,projectSurgingScales,enumerate,projectBattlecries,callbackIds,historyCallbackIds,heldBattlecryCallback,ownsBattlecryHistory,sdk,projectionData,endTurnResourceQuantity,replayResource,pickProjected,recruitArrivalCallbacks,lastEndTurnSpell};
