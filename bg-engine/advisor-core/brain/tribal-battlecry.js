'use strict';
const _reqGlobalInfoState = () => require('./global-info-state');
const _modUtil = require('node:util');
const _reqDemonBaitGrowth = () => require('./demon-bait-growth');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqPlanningState = () => require('./planning-state');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqMinionCopy = () => require('./minion-copy');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _modDataCardCatalog = require('../data/card-catalog.json');
const {seasonCardData} = require('../data/season-card-data');
const alleycatTokens = {BG_CFM_315:'BG_CFM_315t',TB_BaconUps_093:'TB_BaconUps_093t'};
const _reqPlayedResourceGrowth = () => require('./played-resource-growth');
const _reqAutomaticGemBattlecry = () => require('./automatic-gem-battlecry');
const {present}=require('../data/observed-values');
const bonusKeywords=require('../data/current-bonus-keywords');

// The complete, untargeted Green/Red Chromawhelp rule. This models one
// observed Battlecry, verified Brann repeats and the current War Drum charge.
const IDS=new Map([['BG34_636t',126715],['BG34_636_Gt',126729],
  ['BG34_637t',126717],['BG34_637_Gt',126727]]);
const {battlecryRepeats,verifyRepeatSources,consumeRepeatCharges}=require('./battlecry-repeat');
const plain=text=>typeof text==='string'?text.replace(/<[^>]*>/g,'').replace(/\s/g,''):'';
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const rule='战吼：使你的其他龙获得+{0}/+{1}。';
function originalHandScriptSlots(cardId,cards,knownActualCounters={}){
 const key=['BG31_841','BG31_841_G','BG33_846','BG33_846_G'].includes(cardId)?'FriendlyMinionsDeadLastCombat'
  :mrrgltonIds.has(cardId)?'MrrgltonsPlayedThisGame':castTargetRules[cardId]?'TavernSpellsCastThisTurn':null,count=key&&knownActualCounters[key];
 if(key&&integer(count)){
  const slots=Array.from({length:6},(_,i)=>cards.getCard(cardId,false).scriptNums?.[i]??null);
  slots[0]*=count+1;
  if(castTargetRules[cardId])slots[1]*=count+1;
  return slots;
 }
 const fixed=IDS.has(cardId)||currentStatNativeIds.has(cardId)&&!Object.hasOwn(axisTargetRules,cardId)&&!mrrgltonIds.has(cardId)
  ||murlocCountTargetIds.has(cardId);
 if(fixed)return Array.from({length:6},(_,i)=>cards.getCard(cardId,false).scriptNums?.[i]??null);
 // New originals with history-dependent amounts have no client parameter
 // observation yet. The SDK builder's zero is not that observation.
 return nativeIds.has(cardId)&&nativeParameterSlots(cardId).length?Array(6).fill(null):null;
}
const race=require('../data/current-static-races').normalize;
const multiTypeRules={BGS_082:{pair:[1,1],limit:3},TB_BaconUps_144:{pair:[2,2],limit:3},
 BGS_083:{pair:[3,3],limit:3},TB_BaconUps_145:{pair:[6,6],limit:3},
 // Independent ordered tribe picks in the original Fireplace KAR primaries:
 // https://github.com/jleclanche/fireplace/blob/master/fireplace/cards/karazhan/collectible.py
 // Only these frozen BG common definitions are adapted; no Python dependency.
 KAR_095:{pair:[1,1],races:['MURLOC','DRAGON','BEAST']},KAR_702:{pair:[2,2],races:['MURLOC','DRAGON','BEAST']}};
const boardTargetRules={
 BG29_502:{pair:[0,4],race:'PIRATE'},BG29_502_G:{pair:[0,8],race:'PIRATE'},
 BG_EX1_103:{pair:[0,2],race:'MURLOC'},TB_BaconUps_064:{pair:[0,4],race:'MURLOC'},
 BG_GVG_048:{pair:[2,0],race:'MECH'},TB_BaconUps_066:{pair:[4,0],race:'MECH'},
 BGS_053:{pair:[3,0],race:'PIRATE'},TB_BaconUps_138:{pair:[6,0],race:'PIRATE'},
 BG_ICC_807:{pair:[2,2],keyword:'TAUNT',includeSelf:true},TB_BaconUps_072:{pair:[4,4],keyword:'TAUNT',includeSelf:true}};
const splitTargetRules={BG28_630:{pair:[2,3]},BG28_630_G:{pair:[4,6]}};
const damagingNativeRules={BG34_781:{loops:2,races:['BEAST','DEMON']},BG34_781_G:{loops:4,races:['BEAST','DEMON']}};
const heroDamageRules={BG26_522:{loops:1,pair:[2,2],race:'DEMON',damage:2},BG26_522_G:{loops:2,pair:[2,2],race:'DEMON',damage:2}};
const shopBuffRules={BG31_815:{loops:1,race:'ELEMENTAL'},BG31_815_G:{loops:2,race:'ELEMENTAL'},
 BG27_016:{loops:1,race:null},BG27_016_G:{loops:1,race:null},
 BG35_152:{loops:1,maxTier:3},BG35_152_G:{loops:1,maxTier:3}};
const purchaseRepeatRules={BGS_048:{pair:[1,1],race:'PIRATE'},TB_BaconUps_140:{pair:[2,2],race:'PIRATE'}};
const compositeTargetRules={BG29_845:{pair:[2,3],keyword:'TAUNT'},BG29_845_G:{pair:[4,6],keyword:'TAUNT'},
 BG_AT_069:{pair:[0,0],keyword:'TAUNT'},BG_AT_069_G:{pair:[0,0],keyword:'TAUNT'}};
const fullWorldIds=new Set([...Object.keys(multiTypeRules),...Object.keys(boardTargetRules),...Object.keys(splitTargetRules),...Object.keys(damagingNativeRules),...Object.keys(compositeTargetRules),...Object.keys(heroDamageRules),...Object.keys(purchaseRepeatRules),...Object.keys(shopBuffRules),...require('./demon-bait-growth').BATTLECRY_IDS]);
const literalTargetRules={
 BG_UNG_073:{pair:[1,1],race:'MURLOC'},TB_BaconUps_061:{pair:[2,2],race:'MURLOC'},
 BG_DS1_070:{pair:[2,2],race:'BEAST',keyword:'TAUNT'},TB_BaconUps_068:{pair:[4,4],race:'BEAST',keyword:'TAUNT'},
 BGS_001:{pair:[2,2],race:'DEMON'},TB_BaconUps_062:{pair:[4,4],race:'DEMON'},
 CFM_816:{pair:[3,3],race:'BEAST'},GVG_055:{pair:[2,2],race:'MECH'},
 BG25_004:{pair:[2,7],race:'UNDEAD'},BG25_004_G:{pair:[4,14],race:'UNDEAD'},
 BG25_309t:{pair:[5,0],race:'DRAGON'},BG25_309_Gt:{pair:[10,0],race:'DRAGON'},
 BG30_756:{pair:[2,3],race:'MURLOC',keyword:'TAUNT'},BG30_756_G:{pair:[4,6],race:'MURLOC',keyword:'TAUNT'},
 BGS_038:{pair:[2,2],race:'DRAGON'},TB_BaconUps_108:{pair:[4,4],race:'DRAGON'},
 BG21_021:{pair:[0,0],race:'ELEMENTAL',tier:true},BG21_021_G:{pair:[0,0],race:'ELEMENTAL',tier:true,repeat:2},
 BG_DAL_077:{pair:[0,0],race:'MURLOC',keyword:'POISONOUS'},TB_BaconUps_152:{pair:[0,0],race:'MURLOC',keyword:'POISONOUS'},
 BG26_RLK_119:{pair:[0,0],race:'UNDEAD',keyword:'REBORN',nativeReplay:true},
 BG26_RLK_119_G:{pair:[0,0],race:'UNDEAD',keyword:'REBORN',nativeReplay:true,replayOnly:true,targetCount:2},
};
const axisTargetRules={BG31_841:[null,1],BG31_841_G:[null,1],BG33_846:[1,null],BG33_846_G:[1,null],
 BG24_012:[1,2],BG24_012_G:[1,2],BG31_145:[1,2],BG31_145_G:[1,2],BG35_702:[1,2],BG35_702_G:[1,2]};
const castTargetRules={BG35_702:{repeat:1},BG35_702_G:{repeat:2}};
const murlocCountTargetIds=new Set(['BG24_012','BG24_012_G']),keywordTargetIds=new Set(['BG31_145','BG31_145_G']),
 murlocTargetIds=new Set(['BG_UNG_073','TB_BaconUps_061',...murlocCountTargetIds,...keywordTargetIds]);
function nativeHook(cardId,api,{physical=false}={}){
 if(_reqDemonBaitGrowth().BATTLECRY_IDS.has(cardId))return {battlecry:(source,input)=>input.gameState.recruitDemonBaitBattlecry(source,input)};
 if(shopBuffRules[cardId])return {battlecry:(source,input)=>{
  const rule=shopBuffRules[cardId],pair=input.currentShopBattlecryPair;
  for(let n=0;n<rule.loops;n++){
   for(const target of input.otherBoard.filter(e=>(!rule.maxTier||input.gameState.cardsData.getTavernLevel(e.cardId)<=rule.maxTier)
    &&(!rule.race||api.utils.hasCorrectTribe(e,input.otherHero,
      api.engine.Race[rule.race],input.gameState.anomalies,input.gameState.allCards))))
    api.stats.modifyStats(target,source,...pair,[],input.otherHero,input.gameState);
   input.recordTribalShopBuff(source,{attack:pair[0],health:pair[1]});
  }return true;
 }};
 if(purchaseRepeatRules[cardId])return {battlecry:(source,input)=>{
  const rule=purchaseRepeatRules[cardId],bought=input.piratesBoughtThisTurn;
  if(!integer(bought))throw Object.assign(new Error('sdk-pirate-purchases-this-turn-unobserved'),{sdkBoundary:true});
  const target=api.random.pickRandom(input.board.filter(e=>e.entityId!==source.entityId&&api.utils.hasCorrectTribe(e,input.hero,
   api.engine.Race[rule.race],input.gameState.anomalies,input.gameState.allCards)));
  if(target)for(let i=0;i<=bought;i++)api.stats.modifyStats(target,source,...rule.pair,input.board,input.hero,input.gameState);
  return true;
 }};
 if(heroDamageRules[cardId])return {battlecry:(source,input)=>{
  const rule=heroDamageRules[cardId];
  for(let i=0;i<rule.loops;i++){
   for(const target of input.board.filter(e=>e.entityId!==source.entityId&&api.utils.hasCorrectTribe(e,input.hero,
    api.engine.Race[rule.race],input.gameState.anomalies,input.gameState.allCards)))
    api.stats.modifyStats(target,source,...rule.pair,input.board,input.hero,input.gameState);
   input.recruitHeroDamage(source,input.hero,input.board,rule.damage);
  }return true;
 }};
 if(compositeTargetRules[cardId])return api.mappings[cardId]??{battlecry:(source,input)=>{
  const target=api.random.pickRandom([...input.board,...input.otherBoard]);
  if(target)api.recruitKeywords.taunt.updateTaunt(target,true,input.board,input.hero,input.otherHero,input.gameState);
  return true;
 }};
 if(splitTargetRules[cardId])return {battlecry:(source,input)=>{
  const pair=splitTargetRules[cardId].pair,boardTarget=api.random.pickRandom(input.board.filter(e=>e.entityId!==source.entityId));
  if(boardTarget)api.stats.modifyStats(boardTarget,source,...pair,input.board,input.hero,input.gameState);
  const handTarget=api.random.pickRandom(input.hero.hand.filter(e=>input.gameState.allCards.getCard(e.cardId).type.toUpperCase()==='MINION'));
  if(handTarget)api.stats.modifyStats(handTarget,source,...pair,[],input.hero,input.gameState);
  return true;
 }};
 if(boardTargetRules[cardId])return {battlecry:(source,input)=>{
  const rule=boardTargetRules[cardId],targets=input.board.filter(e=>(rule.includeSelf||e.entityId!==source.entityId)
   &&(rule.keyword?e.taunt:api.utils.hasCorrectTribe(e,input.hero,api.engine.Race[rule.race],input.gameState.anomalies,input.gameState.allCards)));
  for(const target of targets)api.stats.modifyStats(target,source,...rule.pair,input.board,input.hero,input.gameState);
  return true;
 }};
 if(multiTypeRules[cardId]?.races)return {battlecry:(source,input)=>{
  for(const race of multiTypeRules[cardId].races){
   const target=api.random.pickRandom(input.board.filter(e=>api.utils.hasCorrectTribe(e,input.hero,api.engine.Race[race],
    input.gameState.anomalies,input.gameState.allCards)));
   if(target)api.stats.modifyStats(target,source,...multiTypeRules[cardId].pair,input.board,input.hero,input.gameState);
  }return true;
 }};
 if(multiTypeRules[cardId])return api.mappings[cardId]??{battlecry:(source,input)=>{
  api.utils.grantStatsToMinionsOfEachType(source,input.board,input.hero,...multiTypeRules[cardId].pair,input.gameState,3);return true;
 }};
 const rule=literalTargetRules[cardId]??castTargetRules[cardId];if(!rule)return api.mappings[cardId];
 if(rule.nativeReplay&&!physical)return api.mappings[cardId];
 // The fixed SDK has no primary for these BG definitions. Keep its tribe,
 // target world, stat/keyword operations and active callbacks in one path.
 return {battlecry:(source,input)=>{
  for(let n=0;n<(rule.repeat??1);n++){
  const target=api.random.pickRandom(input.board.filter(e=>rule.race?api.utils.hasCorrectTribe(e,input.hero,
   api.engine.Race[rule.race],input.gameState.anomalies,input.gameState.allCards):e.entityId!==source.entityId));
  if(target){
   const pair=rule.tier?[input.hero.tavernTier,input.hero.tavernTier]:rule.pair??[source.scriptDataNum1,source.scriptDataNum2];
   if(pair.some(n=>n!==0))api.stats.modifyStats(target,source,...pair,input.board,input.hero,input.gameState);
   if(rule.keyword==='TAUNT')api.recruitKeywords.taunt.updateTaunt(target,true,input.board,input.hero,input.otherHero,input.gameState);
   else if(rule.keyword==='REBORN')api.recruitKeywords.reborn.updateReborn(target,true,input.board,input.hero,input.otherHero,input.gameState);
   // The fixed SDK has no Poisonous grant helper/listener. Its combat and
   // magnetic machinery consume this persistent flag, distinct from Venomous.
   else if(rule.keyword==='POISONOUS')target.poisonous=true;
  }
  }
  return true;
 }};
}
function nativeImplementation(cardId){if(_reqDemonBaitGrowth().BATTLECRY_IDS.has(cardId))return 'fixed-current-battlecry-demon-bait-stock/actual-dispatch';return shopBuffRules[cardId]?`fixed-current-${shopBuffRules[cardId].race?'elemental':'all'}-shop-primary/sdk-stats+conditional-shop-resource`
 :purchaseRepeatRules[cardId]?'fixed-current-pirate-purchase-repeat/sdk-target+stats'
 :heroDamageRules[cardId]?'fixed-current-demon-buff-then-damage/sdk-stats+recruit-life'
 :compositeTargetRules[cardId]?(cardId.startsWith('BG29_845')?'fixed-firestone-sdk/assistant-guard-battlecry':'fixed-current-taunt-primary/sdk-keyword')
 :splitTargetRules[cardId]?'fixed-current-board-hand-primary/sdk-random+stats'
 :boardTargetRules[cardId]?'fixed-current-board-primary/sdk-type+stats'
 :multiTypeRules[cardId]?.races?'fixed-race-current-primary/sdk-target+stats'
 :multiTypeRules[cardId]?'fixed-sdk-grantStatsToMinionsOfEachType/current-total-limit':literalTargetRules[cardId]?.keyword==='POISONOUS'?'fixed-current-target-primary/sdk-poisonous-flag'
 :literalTargetRules[cardId]||castTargetRules[cardId]?'fixed-current-target-primary/sdk-stats+keyword':'fixed-firestone-sdk/battlecry';}
function targetApplications(cardId){return literalTargetRules[cardId]?.targetCount??literalTargetRules[cardId]?.repeat??castTargetRules[cardId]?.repeat??(balladistIds.has(cardId)&&cardId.endsWith('_G')?2:1);}
const currentStatNativeRules={BG35_152:[1,2],BG35_152_G:[1,2],BG27_016:[1,2],BG27_016_G:[1,2],BG31_815:[1,2],BG31_815_G:[1,2],BG34_781:[1,2],BG34_781_G:[1,2],BG33_895:[null,2],BG33_895_G:[null,2],BG33_896:[1,null],BG33_896_G:[1,null],
 BG37_864:[1,2],BG37_864_G:[1,2],BGS_030:[1,2],TB_BaconUps_100:[1,2],BG33_701:[1,2],BG33_701_G:[1,2],BG31_801:[3,4],BG31_801_G:[3,4],BG34_Giant_687:[3,4],BG34_Giant_687_G:[3,4],
 BG35_140:[1,null],BG35_140_G:[1,null],BG35_141:[null,1],BG35_141_G:[null,1],BG34_635t:[null,1],BG34_635_Gt:[null,1],
 BG34_638t:[1,null],BG34_638_Gt:[1,null],BG36_110:[1,2],BG36_110_G:[1,2],...axisTargetRules},
 deityNativeIds=new Set(['BG36_110','BG36_110_G']),
 mrrgltonIds=new Set(['BG35_140','BG35_140_G','BG35_141','BG35_141_G']),
 compoundNativeIds=new Set(['BG34_Giant_687','BG34_Giant_687_G']),
 spellQualityFields={BG34_635t:['TavernSpellHealthBuff',1],BG34_635_Gt:['TavernSpellHealthBuff',1],
  BG34_638t:['TavernSpellAttackBuff',0],BG34_638_Gt:['TavernSpellAttackBuff',0],
  BG33_830:['TavernSpellAttackBuff',0,1],BG33_830_G:['TavernSpellAttackBuff',0,2]},
 spellQualityNativeIds=new Set(Object.keys(spellQualityFields)),
 globalStatNativeIds=new Set(['BG31_801','BG31_801_G',...compoundNativeIds,...spellQualityNativeIds]),
 ambitiousRecruitIds=new Set(['BG37_864','BG37_864_G']),
 handStatNativeIds=new Set([...ambitiousRecruitIds,'BG33_895','BG33_895_G','BG33_896','BG33_896_G','BGS_030','TB_BaconUps_100',...Object.keys(splitTargetRules)]),
 currentStatNativeIds=new Set(Object.keys(currentStatNativeRules)),
 constantNativeIds=new Set([...bonusKeywords.BUBBLE_GUNNER_IDS,...Object.keys(alleycatTokens),'BG26_963','BG26_963_G','BG32_824','BG32_824_G','BG31_853','BG31_853_G','BG30_127','BG30_127_G','BG33_830','BG33_830_G',...Object.keys(literalTargetRules),...fullWorldIds]),keywordNativeIds=new Set(['BG31_148','BG31_148_G',...keywordTargetIds]),
 balladistIds=new Set(['BG26_814','BG26_814_G']),
 targetNativeIds=new Set([...balladistIds,...Object.keys(axisTargetRules),...Object.keys(literalTargetRules).filter(id=>!literalTargetRules[id].replayOnly),...Object.keys(compositeTargetRules),...Object.keys(purchaseRepeatRules)]),
 nativeIds=new Set([...constantNativeIds,...keywordNativeIds,...targetNativeIds,...currentStatNativeIds]),
 bonusFields={TAUNT:'taunt',DIVINE_SHIELD:'divineShield',VENOMOUS:'venomous',POISONOUS:'poisonous',WINDFURY:'windfury',STEALTH:'stealth',REBORN:'reborn'};
function nativeGlobalFields(cardId){return spellQualityNativeIds.has(cardId)?[spellQualityFields[cardId]]
 :globalStatNativeIds.has(cardId)?[['BeetleAttackBuff',0],['BeetleHealthBuff',1]]:[];}
const currentKeywordBuild = ctx => ctx?.mode==='solo' ? ctx.clientBuild??ctx.game?.clientBuild : null;
const nativeWorldPlay=(cardId,ctx)=>shopBuffRules[cardId]?.maxTier!=null?currentKeywordBuild(ctx)===260747
 :fullWorldIds.has(cardId)||currentKeywordBuild(ctx)===260747&&bonusKeywords.BUBBLE_GUNNER_IDS.has(cardId);
const currentHackerfin = (cardId,build) => build===260747&&['BG31_148','BG31_148_G'].includes(cardId);
function bonusKeywordRoster(board,{sdk=false,cardFor=null,requireKnown=false,clientBuild=null}={}){
 if(requireKnown||clientBuild===260747){
  const bonus=require('../data/current-bonus-keywords'),result=[];
  for(const tag of bonus.keysForBuild(clientBuild)){
   const field=tag===bonus.RESILIENT_TAG?'resilient':bonusFields[tag],
    rows=board.map(e=>({known:sdk?typeof e[field]==='boolean'&&e.bonusKeywordKnowledge?.[field]!==false:bonus.knowledge(e,clientBuild)[field],
     value:sdk?e[field]===true:present(e.tags?.[tag])}));
   if(rows.some(r=>r.known&&r.value))result.push(tag);
   else if(rows.some(r=>!r.known))return null;
  }
  return result.sort();
 }
 return require('./keyword-stew').KEYS.filter(k=>board.some(e=>{
  if(sdk)return e[bonusFields[k]]===true;
  if(Object.hasOwn(e.tags||{},k))return present(e.tags[k]);
  return e.tags?.SILENCED!==1&&typeof cardFor==='function'&&cardFor(e.cardId)?.mechanics?.includes(k);
 })).sort();
}
function originalKeywordPair(cardId,cards,keywords){
 const card=cards.getCard(cardId,false),pair=card.scriptNums.slice(0,2);
 if(currentHackerfin(cardId,card.clientBuild??cards.cardCatalogIdentity?.clientBuild))return pair;
 return keywordTargetIds.has(cardId)?pair.map(value=>value*(1+keywords.length))
  :pair.map(value=>value+keywords.length*(cardId.endsWith('_G')?2:1));
}
function withKeywordParameters(entity,pair,observation,cardFor){
 const text=cardFor(entity.cardId).text,rendered=text.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
 return _reqMinionCopy().advanceCopiedParameters(entity,
  {...entity,scriptDataNum1:pair[0],scriptDataNum2:pair[1],nativeBattlecryObservation:structuredClone(observation),
   ...(entity.cardText!=null?{cardText:entity.cardText===text?text:rendered}:{}),
   tags:{...entity.tags,TAG_SCRIPT_DATA_NUM_1:pair[0],TAG_SCRIPT_DATA_NUM_2:pair[1],
    ...(entity.tags.CARDTEXT!=null?{CARDTEXT:entity.tags.CARDTEXT===text?text:rendered}:{})}},
  {1:pair[0],2:pair[1]},{type:'known-warband-keyword-change',after:pair});
}
function projectKeywordSource(entity,node,cardFor){
 const observation=entity?.nativeBattlecryObservation;
 if(!keywordNativeIds.has(entity?.cardId)||observation?.schema!=='current-battlecry-keywords/v1'
  ||observation.sourceEntityId!==entity.id||observation.cardId!==entity.cardId)return entity;
 const original=_reqPlanningState().isGeneratedProjection(entity)
   &&observation.basis==='new-original-hand-native-parameters'&&observation.creation?.kind==='original-string';
 if(!original&&!_reqDataCurrentVisibleState().visible(entity,{types:['MINION'],zones:['HAND','PLAY']})
  &&!_reqMinionCopy().isCopiedProjection(entity))return entity;
 const clientBuild=currentKeywordBuild(node);
 const keywords=bonusKeywordRoster(node.board,{cardFor,requireKnown:true,clientBuild});
 if(!keywords||!Array.isArray(observation.keywords))return null;
 if(_modUtil.isDeepStrictEqual(keywords,observation.keywords))return entity;
 const delta=keywords.length-observation.keywords.length,slots=_reqDataCurrentScriptSlots(),
  step=keywordTargetIds.has(entity.cardId)?cardFor(entity.cardId).scriptNums.slice(0,2)
   :[1,1].map(value=>value*(entity.cardId.endsWith('_G')?2:1)),
  current=[slots.read(entity,1).value,slots.read(entity,2).value];
 if(!current.every(integer))return null;
 if(currentHackerfin(entity.cardId,clientBuild))
  return withKeywordParameters(entity,current,{...observation,keywords},cardFor);
 const pair=original?originalKeywordPair(entity.cardId,{getCard:cardFor},keywords)
  :current.map((value,i)=>value+delta*step[i]);
 return withKeywordParameters(entity,pair,{...observation,keywords},cardFor);
}
function applyKeywordParameters(draft,forecast,cardFor){
 const projection=forecast.nativePrimary?.keywordParameterProjection;if(!projection)return;
 for(const zone of ['board','hand'])draft[zone]=draft[zone].map(entity=>
  entity.id===forecast.sourceEntityId&&entity.cardId===projection.cardId
   ?withKeywordParameters(entity,projection.pair,projection.observation,cardFor):entity);
}
function observeKeywordSource(e,state,cardFor){
 if(require('./hookfang-discovery').IDS.has(e?.cardId))return require('./hookfang-discovery').observeSource(e,state);
 if(mrrgltonIds.has(e?.cardId)){
  const epoch=state.mrrgltonParameterEpoch,parameter=e.tagSources?.TAG_SCRIPT_DATA_NUM_1;
  return {...e,nativeBattlecryObservation:{schema:'current-mrrglton-parameters/v1',sourceEntityId:e.id,cardId:e.cardId,
   context:_reqSpellRuntimeContext().observedStamp(state),familyPlay:epoch?structuredClone(epoch):null,
   parameterCurrent:!epoch||epoch.gameId===state.gameId&&epoch.playerId===state.humanPlayer?.()?.playerId
    &&parameter?.channel==='PowerTaskList'&&parameter.line>=epoch.line}};
 }
 if(!keywordNativeIds.has(e?.cardId))return e;
 const owner=state.humanPlayer?.()?.playerId,context=_reqSpellRuntimeContext().observedStamp(state),
  board=[...state.entities.values()].filter(r=>r.tags?.CONTROLLER===owner&&r.tags.ZONE==='PLAY'&&r.tags.CARDTYPE==='MINION')
   .map(r=>state.currentEntity?.(r)??r);
 return {...e,nativeBattlecryObservation:{schema:'current-battlecry-keywords/v1',context,sourceEntityId:e.id,cardId:e.cardId,
  keywords:bonusKeywordRoster(board,{cardFor,requireKnown:true,
   clientBuild:state.parser?.gameType==='GT_BATTLEGROUNDS'?state.parser.clientBuild:null})}};
}
const ordinaryBalladistSpend = Object.freeze({ baseHealth: 2, healthPerGold: 2 });
const BALLADIST_PORTRAIT='BG30_MagicItem_987';
const balladistPortrait=node=>node.trinkets?.some(trinket=>trinket.cardId===BALLADIST_PORTRAIT);
function ordinaryTurnHealth(node){
  const spent=_reqGlobalInfoState().select(node)?.GoldSpentThisTurn;
  return integer(spent)?ordinaryBalladistSpend.baseHealth+spent*ordinaryBalladistSpend.healthPerGold:null;
}
function ordinaryBalladistHealth(source, cardFor) {
  if (source?.cardId !== 'BG26_814' || !_reqDataCurrentVisibleState().visible(source)) return null;
  const card = cardFor(source.cardId), fixed = _modDataCardCatalog.records.BG26_814;
  if (card?.dbfId !== fixed.identity.dbfId || card.text !== fixed.printed.templateText) return null;
  const slots = _reqDataCurrentScriptSlots(), activity = require('../data/current-activity');
  const health = slots.read(source, 2).value, {baseHealth, healthPerGold} = ordinaryBalladistSpend;
  const healthOnly = fixed.printed.templateText.split('@')[0];
  const matches = text => text == null || plain(text) === plain(fixed.printed.templateText) ||
    nativeTextVariants(source.cardId, healthOnly, {TAG_SCRIPT_DATA_NUM_2: health}).some(value => plain(value) === plain(text));
  if (slots.read(source, 1).value !== 0 || !integer(health) || health < baseHealth || (health - baseHealth) % healthPerGold ||
      activity.read(source, 'SILENCED').value !== false || activity.read(source, 'DORMANT').value !== false ||
      ![source.tags.CARDTEXT, source.cardText].every(matches)) return null;
  return health;
}

function withBalladistHealth(entity, health, nextHealth) {
  const updateText = text => text.replaceAll('+' + health + '生命值', '+' + nextHealth + '生命值');
  return {
    ...entity,
    scriptDataNum1: 0,
    scriptDataNum2: nextHealth,
    ...(entity.cardText != null ? {cardText: updateText(entity.cardText)} : {}),
    tags: {
      ...entity.tags, TAG_SCRIPT_DATA_NUM_1: 0, TAG_SCRIPT_DATA_NUM_2: nextHealth,
      ...(entity.tags.CARDTEXT != null ? {CARDTEXT: updateText(entity.tags.CARDTEXT)} : {}),
    },
  };
}

function projectBalladistSpend(before, draft, cost, cardFor) {
  if (!cost) return;
  const sources = [...before.hand, ...before.board, ...(before.shop || [])];
  const requiresObservation = new Set(draft.flags?.balladistParametersRequireObservation);
  const portrait = balladistPortrait(before), turnHealth=ordinaryTurnHealth(before);
  for (const zone of ['hand', 'board', 'shop']) {
    draft[zone] = draft[zone].map(entity => {
      if (!balladistIds.has(entity.cardId) || requiresObservation.has(entity.id)) return entity;
      const source = sources.find(e => e.id === entity.id && e.cardId === entity.cardId);
      const owner = source?.tags.CONTROLLER;
      const shopOffer = owner === before.botPlayerId && source?.tags.ZONE === 'PLAY';
      const health = portrait ? null : ordinaryBalladistHealth(source, cardFor);
      if (health === null || turnHealth!==null&&health!==turnHealth || (owner !== before.playerId && !shopOffer)) {
        requiresObservation.add(entity.id);
        return entity;
      }
      return withBalladistHealth(entity, health, health + cost * ordinaryBalladistSpend.healthPerGold);
    });
  }
  if (requiresObservation.size) {
    draft.flags = { ...draft.flags, balladistParametersRequireObservation: [...requiresObservation] };
  }
}

function resetBalladistsForRecruit(state, cardFor) {
  if (balladistPortrait(state)) return;
  const {baseHealth} = ordinaryBalladistSpend;
  const stale = new Set(state.flags?.balladistParametersRequireObservation);
  for (const zone of ['board', 'hand']) {
    state[zone] = (state[zone] || []).map(entity => {
      if (stale.has(entity.id)) return entity;
      const health = ordinaryBalladistHealth(entity, cardFor);
      return health === null || health === baseHealth || entity.tags.CONTROLLER !== state.playerId
        ? entity : withBalladistHealth(entity, health, baseHealth);
    });
  }
}
// This recognizes the current rule's rendered shape; it never supplies a
// missing duration. The stock primary keeps that value unobserved.
function stockBattlecryTextMatches(template,text){
 if(text==null||plain(text)===plain(template))return true;
 const escaped=plain(template).split('{0}').map(part=>part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\d+');
 return new RegExp('^'+escaped+'$').test(plain(text));
}
function nativeForecast(node,source,cardFor,{zone='HAND',replays=1,targetId=null,cards=null,primaryOnly=false,sourcePosition=null,random=null}={}){
 const clientBuild=currentKeywordBuild(node),hackerfin=currentHackerfin(source?.cardId,clientBuild),
  bubble=bonusKeywords.BUBBLE_GUNNER_IDS.has(source?.cardId),
  token=alleycatTokens[source?.cardId],timewarpBait=_reqDemonBaitGrowth().TIMEWARP_ASSISTANTS.has(source?.cardId),
  currentCatalog=token||bubble||timewarpBait||ambitiousRecruitIds.has(source?.cardId)||shopBuffRules[source?.cardId]?.maxTier!=null?seasonCardData(clientBuild)?.catalog:null,
  unknown=reason=>({status:'unmodeled',reason}),
  f=(hackerfin?seasonCardData(clientBuild).catalog:currentCatalog??_modDataCardCatalog).records[source?.cardId],
  c=source&&cardFor(source.cardId),
  current=_reqDataCurrentVisibleState(),activity=require('../data/current-activity'),context=_reqSpellRuntimeContext().stamp(node);
 source=(zone==='HAND'?node.hand:node.board)?.find(e=>e.id===source?.id&&e.cardId===source.cardId);
 if(shopBuffRules[source?.cardId]?.maxTier!=null&&clientBuild!==260747)return unknown('void-pup-current-solo-source-unbound');
 if(bubble&&(clientBuild!==260747||zone!=='HAND'||targetId!=null))return unknown('bubble-gunner-current-physical-play-unbound');
 if(token&&!currentCatalog)return unknown('alleycat-current-solo-source-unbound');
 if(token&&zone!=='HAND')return unknown('alleycat-repeat-source-requires-observation');
 const observedSource=source;
 source=projectKeywordSource(source,node,cardFor);
 if(!source)return unknown('sdk-keyword-battlecry-current-parameters-or-roster-unbound');
 const keywordParameterProjection=source!==observedSource?{cardId:source.cardId,
  pair:[source.scriptDataNum1,source.scriptDataNum2],observation:source.nativeBattlecryObservation}:null;
 const keywordPrimary=keywordNativeIds.has(source?.cardId),literal=literalTargetRules[source?.cardId],composite=compositeTargetRules[source?.cardId],purchaseRepeat=purchaseRepeatRules[source?.cardId],targeted=targetNativeIds.has(source?.cardId)||literal?.replayOnly===true,
  statRule=currentStatNativeRules[source?.cardId],equal=_modUtil.isDeepStrictEqual,
  parameters=source&&Object.fromEntries(Object.entries(source.tags).filter(([k])=>/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(k)
   &&(!(globalStatNativeIds.has(source.cardId)||mrrgltonIds.has(source.cardId))||nativeParameterSlots(source.cardId).some(n=>k==='TAG_SCRIPT_DATA_NUM_'+n)))),
  amounts=literal?.tier?[node.tier,node.tier]:literal?.pair??composite?.pair??purchaseRepeat?.pair??(keywordPrimary||targeted||statRule?(statRule??[1,2]).map(n=>n==null?0:_reqDataCurrentScriptSlots().read(source,n).value):null),
  textMatches=text=>_reqDemonBaitGrowth().BATTLECRY_IDS.has(source?.cardId)?stockBattlecryTextMatches(c?.text,text):globalStatNativeIds.has(source?.cardId)?globalTextMatches(c?.text,text,parameters):text==null||[c?.text,...(targeted?c?.text?.split('@').slice(amounts?.[0]===0?0:1)||[]:[])].filter(Boolean)
   .some(t=>nativeTextVariants(source.cardId,t,parameters).includes(text));
 if(!context||!source||!nativeIds.has(source.cardId)||!['HAND','PLAY'].includes(zone)
  ||!current.visible(source,{types:['MINION'],zones:[zone]})&&!_reqMinionCopy().isCopiedProjection(source)
    &&!_reqPlanningState().isGeneratedProjection(source)
  ||source.tags.CONTROLLER!==node.playerId||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||c?.dbfId!==f?.identity.dbfId||!require('./copy-eligibility').battlegroundMinionDefinition(c)||c.text!==f.printed.templateText
  ||!textMatches(source.tags.CARDTEXT)||!textMatches(source.cardText)
  ||Array.from({length:6},(_,i)=>i+1).some(n=>(c.scriptNums?.[n-1]??null)!==f.printed.scriptSlots[n-1]
   ||!nativeParameterSlots(source.cardId).includes(n)&&!mrrgltonIds.has(source.cardId)&&!(globalStatNativeIds.has(source.cardId)&&n<=2)&&source.tags['TAG_SCRIPT_DATA_NUM_'+n]!=null&&source.tags['TAG_SCRIPT_DATA_NUM_'+n]!==0))
  return unknown('sdk-tribal-literal-source-unbound');
 const selfKeywordBefore=bubble?bonusKeywordRoster([source],{cardFor,requireKnown:true,clientBuild}):null;
 if(bubble&&!selfKeywordBefore)return unknown('bubble-gunner-current-keywords-unobserved');
 if(statRule&&!amounts.every(integer))return unknown('sdk-tribal-current-stat-parameters-unbound');
 const deityPrimary=deityNativeIds.has(source.cardId);
 if(deityPrimary&&(!require('./deity-state').deityReady(node.deity)||node.deity.playerId!==node.playerId
  ||!amounts.every((n,i)=>n===f.printed.scriptSlots[i])))return unknown('sdk-deity-battlecry-current-source-unbound');
 const piratesBoughtThisTurn=purchaseRepeat?_reqGlobalInfoState().select(node)?.PiratesBoughtThisTurn:null;
 if(purchaseRepeat&&!integer(piratesBoughtThisTurn))return unknown('sdk-pirate-purchases-this-turn-unobserved');
 if(literal?.tier&&(!Number.isSafeInteger(node.tier)||node.tier<1||node.tier>7))return unknown('sdk-targeted-battlecry-current-tavern-tier-unobserved');
 if(literal?.replayOnly&&zone==='HAND')return unknown('sdk-targeted-battlecry-multi-target-physical-input-unbound');
 if((castTargetRules[source.cardId]||ambitiousRecruitIds.has(source.cardId))&&node.flags?.castBattlecryParametersRequireObservation?.includes(source.id))
  return unknown('sdk-targeted-battlecry-after-tavern-cast-current-parameters-require-observation');
 if(balladistIds.has(source.cardId)&&node.flags?.balladistParametersRequireObservation?.includes(source.id))
  return unknown('sdk-balladist-after-payment-current-parameters-require-observation');
 if(source.cardId==='BG26_814'&&amounts[0]===0&&!balladistPortrait(node)){
  const turnHealth=ordinaryTurnHealth(node);
  if(turnHealth!==null&&amounts[1]!==turnHealth)return unknown('sdk-balladist-current-turn-spend-not-applied');
 }
 if(mrrgltonIds.has(source.cardId)&&node.flags?.mrrgltonParametersRequireObservation?.includes(source.id))return unknown('sdk-mrrglton-family-play-current-parameters-require-observation');
 let mrrgltonBounds=null,mrrgltonEpoch=null;
 if(mrrgltonIds.has(source.cardId)){
  const observed=source.nativeBattlecryObservation;
  if(observed?.schema!=='current-mrrglton-parameters/v1'||observed.sourceEntityId!==source.id||observed.cardId!==source.cardId
    ||!equal(observed.context,context))return unknown('sdk-mrrglton-current-observation-unbound');
  mrrgltonEpoch=observed.familyPlay;
  if(observed.parameterCurrent!==true)return unknown('sdk-mrrglton-family-play-current-slot-not-refreshed');
  if(zone==='HAND')mrrgltonBounds={scope:'guaranteed-current-primary-floor',reason:'mrrglton-own-play-history-update-unobserved'};
 }
 if(keywordPrimary){
  const observed=source.nativeBattlecryObservation;
  if(!amounts.every(integer)||observed?.schema!=='current-battlecry-keywords/v1'||observed.sourceEntityId!==source.id||observed.cardId!==source.cardId
   ||!equal(observed.context,context)||!equal(observed.keywords,bonusKeywordRoster(node.board,{cardFor,clientBuild})))return unknown('sdk-keyword-battlecry-current-parameters-or-roster-unbound');
 }
 let targetType=null;
 if(targeted&&zone==='HAND'){
  const target=[...node.board,...(composite?node.shop:[])].find(e=>e.id===targetId);
  targetType=composite?null:_reqPlayedResourceGrowth().typeBinding(node,target,cardFor);
  if((composite?!current.visible(target,{types:['MINION'],zones:['PLAY']}):!targetType)||!amounts.every(integer)||balladistIds.has(source.cardId)
   &&(node.flags?.balladistParametersRequireObservation?.includes(source.id)||!targetType.races.some(r=>r==='PIRATE'||r==='ALL')))
   return unknown('sdk-targeted-battlecry-current-source-or-target-unbound');
  if(literalTargetRules[source.cardId]&&!targetType.races.some(r=>r===literalTargetRules[source.cardId].race||r==='ALL'))
   return unknown('sdk-targeted-battlecry-current-target-tribe-unbound');
  if(purchaseRepeat&&!targetType.races.some(r=>r==='PIRATE'||r==='ALL'))return unknown('sdk-targeted-battlecry-current-target-tribe-unbound');
  if(murlocTargetIds.has(source.cardId)&&!targetType.races.some(r=>r==='MURLOC'||r==='ALL'))
   return unknown('sdk-targeted-battlecry-current-target-tribe-unbound');
 }
 let primaryPair=hackerfin?amounts.map(value=>value*(1+source.nativeBattlecryObservation.keywords.length)):amounts;
 if(murlocCountTargetIds.has(source.cardId)){
  const roster=[...node.board,...(zone==='HAND'?[source]:[])].map(e=>_reqPlayedResourceGrowth().typeBinding(node,e,cardFor));
  if(roster.some(t=>!t))return unknown('sdk-targeted-battlecry-current-murloc-roster-unbound');
  const count=roster.filter(t=>t.races.some(r=>r==='MURLOC'||r==='ALL')).length;
  primaryPair=amounts.map(n=>n*count);
 }
 const stockBattlecry=_reqDemonBaitGrowth().BATTLECRY_IDS.has(source.cardId),
  stockSource=stockBattlecry&&_reqDemonBaitGrowth().battlecrySource(source,node,cards??{getCard:cardFor});
 const repeated=battlecryRepeats(node,cardFor,{replays,source});if(repeated.status!=='known')return unknown(repeated.reason);
 const nativePrimary={context,dbfId:c.dbfId,ruleText:c.text,parameters,...(hackerfin||token||bubble||timewarpBait||ambitiousRecruitIds.has(source.cardId)?{clientBuild}:{}),
  ...(bubble?{selfKeywordBefore}:{}),
  ...(stockBattlecry?{demonBaitDuration:stockSource?.duration??null}:{}),
  ...(keywordParameterProjection?{keywordParameterProjection}:{}),
  ...(purchaseRepeat?{piratesBoughtThisTurn,applicationsPerBattlecry:1+piratesBoughtThisTurn}:{}),
  ...(literal?.tier?{tavernTier:node.tier}:{}),
  ...(keywordPrimary?{currentPair:primaryPair,keywordReference:source.nativeBattlecryObservation.keywords}:statRule?{currentPair:primaryPair}:{}),
  ...(targeted&&zone==='HAND'?{targetId,...(targetType?{targetType}:{})}:{}),...(mrrgltonIds.has(source.cardId)?{parameterEpoch:mrrgltonEpoch}:{}),
  implementation:nativeImplementation(source.cardId)};
 // Replay dispatch needs the current primary/repeat contract before it
 // chooses a target. Let the existing outer SDK world choose exactly once.
 if(primaryOnly&&(targeted&&zone==='PLAY'||nativeWorldPlay(source.cardId,node)))return {status:'known-primary',sourceEntityId:source.id,count:repeated.count,
  consumed:repeated.consumed,repeatSources:repeated.sources,nativePrimary};
 if(damagingNativeRules[source.cardId]||heroDamageRules[source.cardId])return unknown('sdk-buff-damage-requires-complete-transition');
 if(purchaseRepeat)return unknown('sdk-pirate-purchase-repeat-requires-complete-transition');
 const {makeSearchState,cloneSharingLive}=require('./state-semantics');
 const draft=makeSearchState(node,{shareLiveObservations:true});
 applyKeywordParameters(draft,{sourceEntityId:source.id,nativePrimary},cardFor);
 if(zone==='HAND'){
  const position=token&&sourcePosition!=null?sourcePosition:draft.board.length;
  draft.hand=draft.hand.filter(e=>e.id!==source.id);
  draft.board.splice(position,0,{...cloneSharingLive(source),tags:{...source.tags,ZONE:'PLAY',ZONE_POSITION:position+1}});
  if(token)draft.board=draft.board.map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
 }
 if(!random&&ambitiousRecruitIds.has(source.cardId)&&draft.hand.filter(e=>cardFor(e.cardId)?.type==='Minion').length>1)
  return unknown('ambitious-recruit-random-hand-recipient-unobserved');
 const before=cloneSharingLive(draft),sdk=require('./sdk-end-turn'),r=sdk.project(draft,draft.board.find(e=>e.id===source.id),
  {cards:cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor),projectedOrder:true,random,primaryBattlecry:{count:repeated.count,
   ...(stockBattlecry?{demonBaitDuration:stockSource?.duration??null}:{}),
   ...(keywordPrimary?{currentPair:primaryPair,sourceZone:zone,keywordReference:source.nativeBattlecryObservation.keywords}:{}),
   ...(statRule?{currentPair:primaryPair,sourceZone:zone}:{}),
   ...(targeted&&zone==='HAND'?{targetEntityId:targetId}:{})}});
 if(r.status==='random-branch'&&random)return r;
 if(r.status!=='modeled')return unknown(r.reason||'sdk-tribal-primary-unmodeled');
 const merges=r.battlecrySummonMerges??[],mergedCopies=new Set(merges.flatMap(m=>m.owned.map(copy=>copy.id))),
  priorBoard=before.board.filter(e=>!mergedCopies.has(e.id)),
  priorHand=before.hand.filter(e=>!mergedCopies.has(e.id)),
  acquired=merges.length?draft.hand.filter(e=>!priorHand.some(old=>old.id===e.id)):[],
  retainedHand=draft.hand.filter(e=>!acquired.includes(e));
 const summonCounterProjection={playerId:node.playerId,trinkets:before.trinkets,flags:{...before.flags}};
 require('./board-entry').projectSummonReplacement(summonCounterProjection,r.nativeSummonEvents||[],
  cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor),{complete:r.nativeSummonTraceComplete===true});
 if(['shop',...(deityPrimary?[]:['deity']),
  'questEntities','questRewardEntities',...(globalStatNativeIds.has(source.cardId)?[]:['globalInfo'])].some(k=>!equal(before[k],draft[k]))
  ||!handStatNativeIds.has(source.cardId)&&!equal(priorHand,retainedHand)
  ||acquired.length!==merges.length||acquired.some((e,i)=>!e.projectionOnly||e.cardId!==merges[i].goldenCardId)
  ||!equal(summonCounterProjection.trinkets,draft.trinkets)
  ||!equal(priorHand.map(e=>[e.id,e.cardId]),retainedHand.map(e=>[e.id,e.cardId]))
  ||!equal(priorBoard.map(e=>[e.id,e.cardId]),draft.board.filter(e=>!(token||compoundNativeIds.has(source.cardId))
   ||priorBoard.some(old=>old.id===e.id)).map(e=>[e.id,e.cardId])))return unknown('sdk-tribal-primary-extra-resources-unmodeled');
 const summons=token||compoundNativeIds.has(source.cardId)?draft.board.filter(e=>!before.board.some(old=>old.id===e.id)):[];
 if(summons.some(e=>e.cardId!==(token??'BG28_603t')||!e.projectionOnly||typeof e.id!=='string'
  ||![e.tags.ATK,e.tags.HEALTH].every(integer)))return unknown('sdk-compound-beetle-created-board-unbound');
 const recipients=[];
 for(const recipientZone of handStatNativeIds.has(source.cardId)?['board','hand']:['board'])for(const old of recipientZone==='board'?priorBoard:priorHand){
  const next=draft[recipientZone].find(e=>e.id===old.id);if(old.tags.CARDTYPE!=='MINION'){if(!equal(old,next))return unknown('sdk-tribal-primary-nonminion-change');continue;}
  const a=next.tags.ATK-old.tags.ATK,h=next.tags.HEALTH-old.tags.HEALTH;
  const keywords=['TAUNT','DIVINE_SHIELD','WINDFURY','REBORN','VENOMOUS','POISONOUS','STEALTH','IMMUNE'].filter(k=>!!old.tags[k]!==!!next.tags[k]);
  const threshold=require('./threshold-keywords'),shieldBefore=threshold.inspect(old,node),shieldAfter=threshold.inspect(next,draft),
   completion=(next.enchantments||[]).find(m=>m.cardId===threshold.MARKER&&m.projectionKind==='threshold-shield-completion'&&m.attachedEntityId===old.id),
   shieldFields=['entityId','cardId','owner','threshold','remaining'],
   thresholdShield=shieldBefore?.remaining===1&&shieldAfter?.remaining===0&&integer(shieldBefore.threshold)
    &&['entityId','cardId','owner','threshold'].every(k=>shieldBefore[k]===shieldAfter[k])&&completion&&next.tags.DIVINE_SHIELD
    ?{before:Object.fromEntries(shieldFields.map(k=>[k,shieldBefore[k]])),after:Object.fromEntries(shieldFields.map(k=>[k,shieldAfter[k]])),completion:structuredClone(completion)}:null;
  if(![a,h].every(integer)||keywords.some(k=>!(k===literalTargetRules[source.cardId]?.keyword||k==='DIVINE_SHIELD'&&thresholdShield)||!next.tags[k]))
   return unknown('sdk-tribal-primary-nonstat-suffix-unmodeled');
  if(a||h||keywords.length){
   recipients.push({entityId:old.id,cardId:old.cardId,attack:a,health:h,...(keywords.length?{keywords}:{}),
    ...(thresholdShield?{thresholdShield}:{}),...(recipientZone==='hand'?{zone:'HAND'}:{})});}
 }
 if(globalStatNativeIds.has(source.cardId)&&!r.nativeGlobalGrowth)return unknown('sdk-beetle-global-growth-unbound');
 const deityGrowth=deityPrimary?{before:before.deity,after:draft.deity}:null;
 if(deityGrowth&&![draft.deity.attack-before.deity.attack,draft.deity.health-before.deity.health]
  .every((n,i)=>n===amounts[i]*repeated.count))return unknown('sdk-deity-battlecry-payout-unbound');
 return {status:'known',sourceEntityId:source.id,count:repeated.count,recipients,consumed:repeated.consumed,repeatSources:repeated.sources,
  nativeSummonEvents:r.nativeSummonEvents,nativeSummonTraceComplete:r.nativeSummonTraceComplete,
  ...(r.unobservedWarbandMissions?{unobservedWarbandMissions:r.unobservedWarbandMissions}:{}),
  ...(r.beastSummonDelta?{beastSummonDelta:r.beastSummonDelta}:{}),
  ...(token||compoundNativeIds.has(source.cardId)?{summons,boardOrder:draft.board.map(e=>e.id),counterChanges:r.nativeBoardCounters||[],
   ...(!token&&summons.length&&r.beetleBounds?.unknownFields.length?{summonBounds:r.beetleBounds}:{} )}:{}),
  ...(merges.length?{summonMerges:merges,summonMergeArrivals:acquired}:{}),
  ...(r.nativeGlobalGrowth?{globalGrowth:{...r.nativeGlobalGrowth,
   ...(spellQualityFields[source.cardId]?.[2]!=null?{heldSpells:heldSpellQualityChanges(before,draft,r.nativeGlobalGrowth.delta,cardFor)}:{})}}:{}),
  ...(deityGrowth?{deityGrowth}:{}),
  ...(mrrgltonBounds?{primaryGrowthBounds:mrrgltonBounds}:{}),
  nativePrimary};
}
function nativeTextVariants(cardId,template,parameters){
 const variants=require('../data/guide-rule-text').exactVariants(template,parameters);
 if(['BG31_841','BG31_841_G'].includes(cardId)&&integer(parameters?.TAG_SCRIPT_DATA_NUM_1))
  variants.push(template.replaceAll('@',String(parameters.TAG_SCRIPT_DATA_NUM_1)));
 return variants;
}
function bindNativePlay(node,source,cardFor,{cards=null,targetId=null}={}){
 if(!nativeWorldPlay(source?.cardId,node))return null;
 const contract=forecastTribalBattlecry(node,source,cardFor,{cards,primaryOnly:true,targetId});
 const sourceType=_reqPlayedResourceGrowth().typeBinding(node,source,cardFor);
 return contract.status==='known-primary'&&sourceType?{...contract,nativePrimary:{...contract.nativePrimary,sourceType},sourceCardId:source.cardId,randomNative:true,
  recipients:node.board.map(e=>({entityId:e.id,cardId:e.cardId,attack:0,health:0}))}:null;
}
function globalTextMatches(template,text,parameters){
 if(text==null)return true;if(text===template)return true;
 if(typeof template!=='string')return false;
 const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),pattern=plain(template).split(/(\{[0-9]+\})/).map(s=>{
  const m=s.match(/^\{([0-9]+)\}$/);if(!m)return escape(s);
  const n=Number(m[1])+1,v=parameters?.['TAG_SCRIPT_DATA_NUM_'+n];return integer(v)?String(v):n<=2?'[0-9]+':escape(s);
 }).join('');return new RegExp('^'+pattern+'$').test(plain(text));
}
function heldSpellQualityChanges(before,draft,delta,cardFor){
 const quality=require('./activation-model').currentSpellQuality;
 require('./tavern-spell-primary').projectQualityChange(draft,delta,cardFor);
 return quality(before,cardFor).hand.flatMap(({entityId,cardId,slots})=>{
  const projected=draft.flags?.tavernSpellQualityProjections?.[entityId];
  return projected?.before?.every((value,index)=>value===slots[index])
   ?[{entityId,cardId,before:projected.before,after:projected.after}]:[];
 });
}
function captureNativeGlobals(state,expected,g=require('../bg-extras').currentPlayerGlobals(state).globalInfo){
 const globals=Object.fromEntries(Object.keys(expected?.delta||{}).map(k=>[k,integer(g[k])?g[k]:null]));
 if(expected?.heldSpells?.length){
  const owner=state.humanPlayer()?.playerId,slots=_reqDataCurrentScriptSlots();
  globals.heldSpells=expected.heldSpells.map(({entityId,cardId})=>{
   const raw=state.entities.get(entityId),entity=raw&&(state.currentEntity?.(raw)??raw);
   return entity?.cardId===cardId&&entity.tags.CONTROLLER===owner&&entity.tags.ZONE==='HAND'
    ?[1,2].map(slot=>slots.read(entity,slot).value):null;
  });
 }
 return globals;
}
function nativeParameterSlots(cardId){return _reqDemonBaitGrowth().BATTLECRY_IDS.has(cardId)?[1]:currentStatNativeRules[cardId]?.filter(n=>n!=null)??(constantNativeIds.has(cardId)?[]:[1,2]);}

function forecastTribalBattlecry(node,source,cardFor,{zone='HAND',replays=1,targetId=null,cards=null,primaryOnly=false,sourcePosition=null,random=null}={}){
  if(nativeIds.has(source?.cardId)){
   const options={zone,replays,targetId,cards,primaryOnly,sourcePosition,random};
   const result=nativeForecast(node,source,cardFor,options);
   if(zone!=='HAND'||result.reason!=='ambitious-recruit-random-hand-recipient-unobserved')return result;
   const pending=[[]],outcomes=[];
   while(pending.length){
    const choices=pending.shift();
    const outcome=nativeForecast(node,source,cardFor,{...options,random:{choices,offset:0}});
    if(outcome.status==='random-branch'){
     if(outcomes.length+pending.length+outcome.choiceCount>64)return result;
     for(let i=0;i<outcome.choiceCount;i++)pending.push([...choices,i]);
    }else if(outcome.status==='known')outcomes.push(outcome);
    else return result;
   }
   const recipients=[...new Map(outcomes.flatMap(outcome=>outcome.recipients).map(row=>[row.entityId,row])).values()];
   return {...outcomes[0],recipients,randomHandOutcomes:outcomes.map(outcome=>outcome.recipients)};
  }
  const unknown=reason=>({status:'unmodeled',reason});
  if(!IDS.has(source?.cardId))return unknown('battlecry-rule-unmodeled');
  if(!['HAND','PLAY'].includes(zone)||![1,2].includes(replays))return unknown('battlecry-source-mode-unmodeled');
  const held=(node[zone==='HAND'?'hand':'board']||[]).filter(e=>e.id===source.id);
  if(held.length!==1||held[0].cardId!==source.cardId)return unknown('live-battlecry-source-unverified');
  source=held[0];
  const card=cardFor(source.cardId),tags=source.tags||{},owner=node.playerId;
  if(card?.id!==source.cardId||card.dbfId!==IDS.get(source.cardId)
    ||card.set!=='Battlegrounds'||card.type!=='Minion'
    ||!card.mechanics?.includes('BATTLECRY')||plain(card.text)!==rule
    ||tags.CARDTEXT!=null&&plain(tags.CARDTEXT)!==rule)
    return unknown('complete-battlecry-rule-unverified');
  const attack=tags.TAG_SCRIPT_DATA_NUM_1,health=tags.TAG_SCRIPT_DATA_NUM_2;
  if(!Number.isSafeInteger(owner)||owner<=0||!(Number.isSafeInteger(source.id)&&source.id>0||_reqPlanningState().isGeneratedProjection(source))
    ||tags.ZONE!==zone||tags.CARDTYPE!=='MINION'||tags.CONTROLLER!==owner
    ||tags.SILENCED||tags.DORMANT||source.silenced||source.dormant
    ||!integer(attack)||!integer(health)||attack+health===0
    ||Object.hasOwn(source,'scriptDataNum1')&&source.scriptDataNum1!==attack
    ||Object.hasOwn(source,'scriptDataNum2')&&source.scriptDataNum2!==health)
    return unknown('live-battlecry-source-or-amount-unverified');
  const repeats=battlecryRepeats(node,cardFor,{replays,source});
  if(repeats.status!=='known')return unknown(repeats.reason);
  const count=repeats.count,consumed=repeats.consumed;
  const recipients=[];
  if(new Set((node.board||[]).map(e=>e.id)).size!==(node.board||[]).length)
    return unknown('battlecry-recipient-identity-ambiguous');
  for(const e of node.board||[]){
    const t=e.tags||{},c=cardFor(e.cardId);
    if(zone==='PLAY'&&e.id===source.id)continue;
    if(e.id===source.id||!(Number.isSafeInteger(e.id)&&e.id>0||_reqPlanningState().isGeneratedProjection(e))
      ||t.CONTROLLER!==owner||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
      ||c?.id!==e.cardId||c.type!=='Minion')return unknown('battlecry-recipient-unverified');
    const effective=require('../data/current-effective-races').read(e,node,cardFor),races=effective?.races?.map(race);
    if(!Array.isArray(races)||!effective.modifier&&t.CARDRACE!=null&&!races.includes(race(t.CARDRACE)))
      return unknown('battlecry-recipient-race-unverified');
    if(!races.includes('DRAGON')&&!races.includes('ALL'))continue;
    if(t.DORMANT||e.dormant||!integer(t.ATK)||!integer(t.HEALTH)||t.HEALTH===0
      ||!integer(t.ATK+attack*count)||!integer(t.HEALTH+health*count))
      return unknown('battlecry-recipient-stats-unverified');
    recipients.push({entityId:e.id,cardId:e.cardId,attack:attack*count,health:health*count});
  }
  return {status:'known',sourceEntityId:source.id,count,recipients,consumed,repeatSources:repeats.sources};
}

function applyTribalBattlecry(draft,node,source,cardFor,options){
 const forecast=options?.forecast??forecastTribalBattlecry(node,source,cardFor,options);
  // An ordinary legal play may still end at observation without crediting
  // unknown effects. A preceding sale separately requires a known forecast.
  if(forecast.status!=='known')return;
  if(forecast.randomHandOutcomes)return;
  applyKeywordParameters(draft,forecast,cardFor);
  if(castTargetRules[source.cardId]&&draft.flags?.castBattlecryParametersRequireObservation?.includes(source.id)){
   draft.flags={...draft.flags,nativeBattlecryObservationRequired:'targeted-battlecry-entry-cast-parameters-require-observation'};return;
  }
  for(const zone of ['board','hand'])draft[zone]=draft[zone].map(e=>{
    const r=forecast.recipients.find(r=>r.entityId===e.id&&r.cardId===e.cardId&&(r.zone??'PLAY')===(zone==='hand'?'HAND':'PLAY'));
    if(!r)return e;
    const projected={...e,tags:{...e.tags,ATK:e.tags.ATK+r.attack,HEALTH:e.tags.HEALTH+r.health,
     ...Object.fromEntries((r.keywords||[]).map(k=>[k,1]))}};
    if(r.thresholdShield)require('./threshold-keywords').project(projected,{divineShield:!!projected.tags.DIVINE_SHIELD,
      abiityChargesLeft:r.thresholdShield.after.remaining,enchantments:[r.thresholdShield.completion]},r.thresholdShield.before,draft);
    return projected;
  });
  consumeRepeatCharges(draft,forecast.consumed);
  if(forecast.globalGrowth)for(const [key,value]of Object.entries(forecast.globalGrowth.after))if(value!=null)draft.globalInfo={...draft.globalInfo,[key]:value};
  if(forecast.beastSummonDelta){
   // The physical entry was already counted before this Battlecry. Apply only its native summon delta.
   const beasts=_reqGlobalInfoState().select(draft)?.BeastsSummonedThisGame;
   if(beasts!=null)draft.globalInfo={...draft.globalInfo,BeastsSummonedThisGame:beasts+forecast.beastSummonDelta};
  }
  if(forecast.deityGrowth){
   const {before,after}=forecast.deityGrowth,attack=after.attack-before.attack,health=after.health-before.health;
   draft.deity={...after};
   (draft.transitionEvents??=[]).push({sourceId:String(source.id),targetId:`player:${after.playerEntityId}:deity`,
    effectId:`permanent-deity-stats:battlecry:${source.id}`,phase:'recruit',lifetime:'permanent',cost:null,
    benefit:attack+health,attack,health,uncertainty:'deterministic'});
  }
  if(spellQualityNativeIds.has(source.cardId)&&forecast.globalGrowth)
   require('./tavern-spell-primary').projectQualityChange(draft,forecast.globalGrowth.delta,cardFor);
  if(forecast.globalGrowth?.lowerBoundsAfter)draft.flags={...draft.flags,nativeBeetleGrowthFloor:{...draft.flags?.nativeBeetleGrowthFloor,...forecast.globalGrowth.lowerBoundsAfter}};
  if(forecast.summonBounds)draft.flags={...draft.flags,nativeBattlecryObservationRequired:'beetle-spawn-absolute-stats-unobserved; guaranteed-floor-only'};
  if(mrrgltonIds.has(source.cardId)&&options?.zone!=='PLAY')draft.flags={...draft.flags,
   nativeBattlecryObservationRequired:forecast.primaryGrowthBounds.reason,
   mrrgltonParametersRequireObservation:[...new Set([...(draft.flags?.mrrgltonParametersRequireObservation||[]),
    ...[...draft.board,...draft.hand].filter(e=>mrrgltonIds.has(e.cardId)).map(e=>e.id)])]};
  if(forecast.primaryGrowthBounds)draft.flags={...draft.flags,nativeBattlecryObservationRequired:forecast.primaryGrowthBounds.reason};
  if(forecast.primaryGrowthBounds)for(const r of forecast.recipients){const e=draft.board.find(e=>e.id===r.entityId);
   if(e)for(const [axis,tag]of [['attack','ATK'],['health','HEALTH']])if(r[axis]>0)e.statBounds={...e.statBounds,
    [axis]:{min:e.tags[tag],max:null,basis:forecast.primaryGrowthBounds.reason}};
  }
  if(forecast.summons){
   if(forecast.summonMerges){
    const consumed=new Set(forecast.summonMerges.flatMap(m=>m.owned.map(copy=>copy.id)));
    draft.board=draft.board.filter(e=>!consumed.has(e.id));
    draft.hand=[...draft.hand.filter(e=>!consumed.has(e.id)),...structuredClone(forecast.summonMergeArrivals)];
    draft.flags={...draft.flags,nativeGeneratedTripleProjections:[
     ...(draft.flags?.nativeGeneratedTripleProjections??[]),...forecast.summonMerges]};
   }
   draft.board.push(...structuredClone(forecast.summons));
   draft.board.sort((a,b)=>forecast.boardOrder.indexOf(a.id)-forecast.boardOrder.indexOf(b.id));
   draft.board=draft.board.map((e,i)=>({...e,tags:{...e.tags,ZONE_POSITION:i+1}}));
   for(const counter of forecast.counterChanges){
    const entity=draft.board.find(row=>row.id===counter.entityId);
    if(!entity)continue;
    entity.tags[counter.key]=entity['scriptDataNum'+counter.slot]=counter.after;
    if(counter.missionCompleted)entity.tags.USE_ALTERNATE_CARD_TEXT=1;
   }
  }
  if(forecast.unobservedWarbandMissions)draft.flags={...draft.flags,boardEntryObservationRequired:[
   ...(draft.flags?.boardEntryObservationRequired??[]),...forecast.unobservedWarbandMissions.map(entityId=>({
    entityId,entryEntityId:source.id,reason:'warband-mission-current-counter-unobserved',
   }))]};
  if(forecast.nativeSummonEvents){
   require('./board-entry').projectSummonReplacement(draft,forecast.nativeSummonEvents,
    options?.cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor),{complete:forecast.nativeSummonTraceComplete===true});
   draft.transitionEvents=[...(draft.transitionEvents||[]),...forecast.nativeSummonEvents.map((event,index)=>({...event,
    sourceId:String(source.id),targetId:String(event.entityId),effectId:`recruit-minion-summoned:${source.id}:${index}`,
    phase:'recruit',lifetime:'permanent',cost:null,benefit:0,uncertainty:'deterministic'}))];
  }
  draft.transitionEvents=[...(draft.transitionEvents||[]),...forecast.recipients.map(r=>({
    sourceId:String(source.id),targetId:String(r.entityId),effectId:`tribal-battlecry:${source.id}`,
    phase:'recruit',lifetime:'permanent',cost:null,benefit:r.attack+r.health,attack:r.attack,health:r.health,
    ...(r.keywords?.length?{keywords:r.keywords}:{}),uncertainty:'deterministic'}))];
}

function bubbleGunnerSnapshot(entity,watermark){
 const keys=bonusKeywords.keysForBuild(260747);
 return {watermark,keywords:bonusKeywordRoster([entity],{requireKnown:true,clientBuild:260747}),
  grants:Object.fromEntries(keys.filter(tag=>present(entity.tags[tag])&&entity.tagSources?.[tag]).map(tag=>[tag,entity.tagSources[tag]]))};
}
function verifyBubbleGunner(expected,before,after){
 const a=before.bubbleGunner,b=after.bubbleGunner,held=expected.nativePrimary.selfKeywordBefore,
  added=b?.keywords?.filter(tag=>!a?.keywords?.includes(tag));
 if(!a||!b||!Array.isArray(added)||!_modUtil.isDeepStrictEqual(a.keywords,held)
  ||held.some(tag=>!b.keywords.includes(tag)))return false;
 const perPlay=expected.sourceCardId==='BG31_149_G'?2:1;
 return added.length===Math.min(bonusKeywords.keysForBuild(260747).length-held.length,expected.count*perPlay)
  &&added.every(tag=>{
   const source=b.grants[tag];
   return source?.channel==='PowerTaskList'&&source.initial===false
    &&source.line>a.watermark&&source.line<=b.watermark
    &&source.causes?.some(frame=>frame.type==='POWER'&&frame.entityId===after.id
     &&frame.cardId===after.cardId&&frame.owner===after.controller&&frame.line>a.watermark&&frame.line<source.line);
  });
}
function verifyTribalBattlecry(action,before,after){
 const e=action.tribalBattlecryExpected,a=before?.entity,b=after?.entity;
 if(action.kind!=='play'||e?.sourceEntityId!==action.entityId||e?.sourceCardId!==action.cardId
  ||targetNativeIds.has(action.cardId)&&e.nativePrimary?.targetId!==action.target)return false;
 if(e.randomNative)return e.status==='known-primary'&&!!action.activationNativeStatsExpected
  &&a?.id===e.sourceEntityId&&a.cardId===e.sourceCardId&&a.cardType==='MINION'&&a.zone==='HAND'
  &&b?.id===a.id&&b.cardId===a.cardId&&b.cardType==='MINION'&&b.zone==='PLAY'&&b.controller===a.controller
  &&_reqSpellRuntimeContext().receiptMatches(e.nativePrimary.context,before,after,{required:true})
  &&_modUtil.isDeepStrictEqual(e.nativePrimary.sourceType,before.nativePlayedTypeProof)
  &&_modUtil.isDeepStrictEqual(e.nativePrimary.sourceType,after.nativePlayedTypeProof)
  &&verifyRepeatSources(e,before.tribalBattlecryModifiers,after.tribalBattlecryModifiers,a.controller)
  &&(!bonusKeywords.BUBBLE_GUNNER_IDS.has(action.cardId)||verifyBubbleGunner(e,a,b))
  &&(!shopBuffRules[action.cardId]?.maxTier||require('./shop-race-buff-ledger').verifyTierInstallation(e,before,after,action));
 if(e.randomHandOutcomes)return e.randomHandOutcomes.some(recipients=>
  e.recipients.every(row=>{
   const delta=recipients.find(r=>r.entityId===row.entityId);
   const old=before.tribalBattlecryRecipients.find(r=>r?.id===row.entityId);
   const current=after.tribalBattlecryRecipients.find(r=>r?.id===row.entityId);
   return old?.cardId===row.cardId&&current?.cardId===row.cardId
    &&current.zone==='HAND'&&old.zone==='HAND'
    &&current.attack===old.attack+(delta?.attack??0)&&current.health===old.health+(delta?.health??0);
  })&&verifyTribalGrowth({...e,recipients},before,after,a,b,{receiptAction:action}));
 return verifyTribalGrowth(e,before,after,a,b,{receiptAction:action});
}
function validateNativeAction(state,action,cardFor,cards=null){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),source=ctx?.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
 if(action.kind!=='play'||action.target!=null&&!targetNativeIds.has(source?.cardId)||!source||!nativeIds.has(source.cardId))return false;
 if(action.tribalBattlecryExpected?.randomNative)return !!action.activationNativeStatsExpected
  &&_modUtil.isDeepStrictEqual(bindNativePlay(ctx,source,cardFor,{cards,targetId:action.target??null}),action.tribalBattlecryExpected);
 const f=forecastTribalBattlecry(ctx,source,cardFor,{cards,targetId:action.target,sourcePosition:action.position});
 return f.status==='known'&&_modUtil.isDeepStrictEqual({...f,sourceCardId:source.cardId},action.tribalBattlecryExpected);
}
function verifyTribalGrowth(e,before,after,a,b,{zone='HAND',replays=1,receiptAction=null}={}){
 if(!IDS.has(e?.sourceCardId)&&!nativeIds.has(e?.sourceCardId)||e.status!=='known'||a?.id!==e.sourceEntityId||a.cardId!==e.sourceCardId
  ||a.zone!==zone||a.cardType!=='MINION'||a.silenced||a.dormant||!b||b.id!==a.id||b.cardId!==a.cardId||b.silenced||b.dormant
  ||b.zone!=='PLAY'||b.cardType!=='MINION'||b.controller!==a.controller
  ||![1,2].includes(replays)||!Number.isSafeInteger(e.count)||e.count<1
  ||!Array.isArray(e.recipients)||!Array.isArray(e.consumed)||e.consumed.length>1
  ||!verifyRepeatSources(e,before?.tribalBattlecryModifiers,after?.tribalBattlecryModifiers,a.controller,{replays})
  ||new Set(e.recipients.map(r=>r.entityId)).size!==e.recipients.length)return false;
 if(nativeIds.has(e.sourceCardId)){
  const n=e.nativePrimary,build=n?.clientBuild;
  if(build!=null&&(before.tribalRulesBuild!==build||after.tribalRulesBuild!==build
    ||!alleycatTokens[e.sourceCardId]&&!currentHackerfin(e.sourceCardId,build)
      &&!(build===260747&&(_reqDemonBaitGrowth().TIMEWARP_ASSISTANTS.has(e.sourceCardId)||ambitiousRecruitIds.has(e.sourceCardId)))))return false;
  const f=(build==null?_modDataCardCatalog:seasonCardData(build).catalog).records[e.sourceCardId];
  if(n?.targetType&&(!_modUtil.isDeepStrictEqual(n.targetType,before.nativeTargetTypeProof)
   ||!_modUtil.isDeepStrictEqual(n.targetType,after.nativeTargetTypeProof)))return false;
  if(n?.tavernTier!=null&&(before.tier!==n.tavernTier||after.tier!==n.tavernTier))return false;
  if(e.globalGrowth&&Object.keys(e.globalGrowth.delta).some(k=>e.globalGrowth.before[k]!=null
   &&(before.nativeGlobalGrowthProof?.[k]!==e.globalGrowth.before[k]||after.nativeGlobalGrowthProof?.[k]!==e.globalGrowth.after[k])))return false;
  if(e.globalGrowth?.heldSpells?.some((row,index)=>[[before,row.before],[after,row.after]]
   .some(([frame,pair])=>!pair.every((value,axis)=>frame.nativeGlobalGrowthProof?.heldSpells?.[index]?.[axis]===value))))return false;
  if(deityNativeIds.has(e.sourceCardId)&&(!e.deityGrowth||[[before.deity,e.deityGrowth.before],[after.deity,e.deityGrowth.after]]
   .some(([observed,expected])=>!require('./deity-state').deityReady(observed)
    ||['playerEntityId','playerId','dbfId','attack','health'].some(key=>observed[key]!==expected[key]))))return false;
  if(n?.dbfId!==f.identity.dbfId||n.ruleText!==f.printed.templateText||n.implementation!==nativeImplementation(e.sourceCardId)
   ||!_reqSpellRuntimeContext().receiptMatches(n.context,before,after,{required:true})
   ||[a,b].some(r=>globalStatNativeIds.has(e.sourceCardId)?!globalTextMatches(n.ruleText,r.cardText,r.scriptData):r.cardText!=null&&![n.ruleText,...(targetNativeIds.has(e.sourceCardId)?n.ruleText.split('@'):[])]
    .some(t=>nativeTextVariants(e.sourceCardId,t,r.scriptData).includes(r.cardText)))
   ||Object.entries(n.parameters||{}).some(([k,v])=>a.scriptData?.[k]!==v
     ||(mrrgltonIds.has(e.sourceCardId)&&e.primaryGrowthBounds? !integer(b.scriptData?.[k])||b.scriptData[k]<v:b.scriptData?.[k]!==v)))return false;
  return e.recipients.every(r=>{const self=r.entityId===a.id,
    x=self?a:before.tribalBattlecryRecipients?.find(t=>t?.id===r.entityId),
    y=self?b:after.tribalBattlecryRecipients?.find(t=>t?.id===r.entityId);
   return x&&y&&x.cardId===r.cardId&&y.cardId===x.cardId&&x.controller===a.controller&&y.controller===x.controller
    &&(self?(r.zone??'PLAY')==='PLAY'&&x.zone===zone&&y.zone==='PLAY':x.zone===(r.zone??'PLAY')&&y.zone===x.zone)
    &&x.cardType==='MINION'&&y.cardType==='MINION'
    &&[r.attack,r.health,x.attack,x.health,y.attack,y.health].every(integer)&&y.attack>=x.attack+r.attack&&y.health>=x.health+r.health
    &&(r.keywords||[]).every(k=>y[bonusFields[k]]===true)
    &&(!r.thresholdShield||[[r.thresholdShield.before,x.thresholdShield],[r.thresholdShield.after,y.thresholdShield]]
      .every(([expected,actual])=>actual&&['entityId','cardId','owner','threshold','remaining'].every(k=>actual[k]===expected[k])));
  })&&(!e.summons||verifyNativeSummons(e,before.nativeSummonProof,after.nativeSummonProof,receiptAction));
 }
 const attack=a.scriptData?.TAG_SCRIPT_DATA_NUM_1,health=a.scriptData?.TAG_SCRIPT_DATA_NUM_2;
 if(!integer(attack)||!integer(health)||attack+health===0)return false;
 if(!e.recipients.every(r=>{
  const x=before.tribalBattlecryRecipients?.find(t=>t?.id===r.entityId),y=after.tribalBattlecryRecipients?.find(t=>t?.id===r.entityId);
  return x&&y&&x.id!==a.id&&x.cardId===r.cardId&&y.cardId===x.cardId&&x.controller===a.controller&&y.controller===x.controller
   &&x.zone==='PLAY'&&y.zone==='PLAY'&&x.cardType==='MINION'&&y.cardType==='MINION'
   &&r.attack===attack*e.count&&r.health===health*e.count&&[x.attack,x.health,y.attack,y.health].every(integer)
   &&y.attack>=x.attack+r.attack&&y.health>=x.health+r.health;
 }))return false;
 return true;
}
function verifyNativeSummons(expected,before,after,receiptAction=null){
 if(!before||!after||!Array.isArray(expected.boardOrder)||!Array.isArray(expected.summons)||!Array.isArray(before.knownEntityIds)
  ||!Array.isArray(after.board)||after.board.length!==expected.boardOrder.length)return false;
 const known=new Set(before.knownEntityIds),births=after.board.filter(e=>!known.has(e.id)),used=new Set();
 if(new Set(after.board.map(e=>e.position)).size!==after.board.length||after.board.some(e=>!Number.isSafeInteger(e.position)||e.position<1||e.position>after.board.length))return false;
 if(births.length!==expected.summons.length)return false;
 for(const s of expected.summons){const r=births.find(e=>!used.has(e.id)&&e.position===s.tags.ZONE_POSITION&&e.cardId===s.cardId&&e.creator===expected.sourceEntityId
   &&integer(e.attack)&&integer(e.health)&&e.attack>=s.tags.ATK&&e.health>=s.tags.HEALTH);
  if(!r)return false;used.add(r.id);
 }
 const oldIds=expected.boardOrder.filter(id=>typeof id==='number');
 if(oldIds.some(id=>!after.board.some(e=>e.id===id&&e.position===expected.boardOrder.indexOf(id)+1)))return false;
 if(!(expected.counterChanges||[]).every(change=>{
  const old=before.board.find(e=>e.id===change.entityId),current=after.board.find(e=>e.id===change.entityId);
  return old?.scriptData?.[change.key]===change.before&&current?.scriptData?.[change.key]===change.after
   &&(!change.missionCompleted||old.cardId===change.cardId&&current.cardId===change.cardId
     &&!old.missionCompleted&&current.missionCompleted);
 }))return false;
 if(!expected.summonMerges)return true;
 const merge=verifyBoardSummonMerges(expected,before,after);
 if(merge.confirmed&&receiptAction)receiptAction.generatedAcquisitionReceipt={...merge,status:'confirmed'};
 return merge.confirmed;
}
function captureBoardSummonMerge(state,action,cardFor){
 const triple=require('./triple-reward'),owner=state.humanPlayer()?.playerId,ledger=state.parser.lifeResourceLedger();
 const checkers=ledger.identityFrames.filter(f=>f.owner===owner&&f.completed&&f.type==='POWER'
  &&f.cardId==='TB_BaconShop_CheckTriples'&&f.channel==='PowerTaskList'&&f.completedAtSource?.channel==='PowerTaskList');
 return {...triple.captureSelectedAcquisition(state,cardFor),checkers,
  actor:{entityId:action.entityId,cardId:action.cardId,owner,type:action.kind==='play'?'PLAY':'POWER'}};
}
function verifyBoardSummonMerges(expected,before,after){
 const p=before?.merge,q=after?.merge,no={confirmed:false};
 if(!p||!q)return no;
 const root=q.checkers.flatMap(f=>f.parents).find(f=>f.line>p.watermark&&f.channel==='PowerTaskList'
  &&Object.entries(p.actor).every(([key,value])=>f[key]===value));
 if(!root)return no;
 const token=alleycatTokens[expected.sourceCardId];
 const arrivals=q.generatedAcquisition.rows.flatMap(row=>{
  if(row.cardId!==token||p.existingIds.includes(row.id)||row.tags.CREATOR!==expected.sourceEntityId)return [];
  const entry=row.zoneTransitions?.find(z=>z.to==='PLAY'&&z.channel==='PowerTaskList'
   &&z.line>p.watermark&&z.causes.some(f=>f.frameId===root.frameId));
  return entry?[{entityId:row.id,cardId:row.cardId,arrivalLine:entry.line}]:[];
 });
 if(arrivals.length!==expected.nativeSummonEvents.length)return no;
 const result=require('./triple-reward').verifySelectedMinionMerge(p,q,{
  root,arrivals,checkers:q.checkers,removedEntityId:root.type==='PLAY'?root.entityId:null,
  summonSource:{entityId:expected.sourceEntityId,cardId:expected.sourceCardId}});
 if(!result.confirmed||result.merges.length!==expected.summonMerges.length)return no;
 const ownedIds=new Set([...before.board,...p.hand].map(e=>e.id));
 if(result.merges.some((merge,index)=>{
  const projected=expected.summonMerges[index];
  const ownedCopies=projected.owned.filter(copy=>ownedIds.has(copy.id));
  return merge.goldenCardId!==projected.goldenCardId
   ||merge.consumedIds.filter(id=>ownedIds.has(id)).length!==ownedCopies.length
   ||!ownedCopies.every(copy=>merge.consumedIds.includes(copy.id));
 }))return no;
 return result;
}
function observeMrrgltonPlay(block,state){
 const entity=state.entities.get(block?.entityId),owner=state.humanPlayer?.()?.playerId,line=block?.observation?.line;
 if(block?.type!=='PLAY'||block.observation?.channel!=='PowerTaskList'||state.phase!=='recruit'
  ||!mrrgltonIds.has(entity?.cardId)||entity.tags?.CONTROLLER!==owner||entity.tags.CARDTYPE!=='MINION'
  ||!integer(line)||line===0||!state.gameId)return;
 if(!state.mrrgltonParameterEpoch||state.mrrgltonParameterEpoch.gameId!==state.gameId||line>state.mrrgltonParameterEpoch.line)
  state.mrrgltonParameterEpoch={gameId:state.gameId,playerId:owner,line};
}
module.exports={alleycatTokens,forecastTribalBattlecry,applyTribalBattlecry,verifyTribalBattlecry,verifyTribalGrowth,bindNativePlay,nativeIds,constantNativeIds,keywordNativeIds,targetNativeIds,balladistIds,ordinaryBalladistSpend,projectBalladistSpend,resetBalladistsForRecruit,compoundNativeIds,mrrgltonIds,observeMrrgltonPlay,nativeTextVariants,literalTargetRules,axisTargetRules,multiTypeRules,boardTargetRules,splitTargetRules,damagingNativeRules,heroDamageRules,compositeTargetRules,fullWorldIds,nativeWorldPlay,bubbleGunnerSnapshot,murlocCountTargetIds,keywordTargetIds,murlocTargetIds,castTargetRules,targetApplications,nativeHook,nativeImplementation,
 purchaseRepeatRules,shopBuffRules,originalHandScriptSlots,originalKeywordPair,applyKeywordParameters,
 currentStatNativeIds,globalStatNativeIds,spellQualityNativeIds,nativeGlobalFields,nativeParameterSlots,captureNativeGlobals,bonusKeywordRoster,observeKeywordSource,validateNativeAction,verifyNativeSummons,captureBoardSummonMerge,globalTextMatches};
