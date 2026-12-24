'use strict';
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqUndeadPlayerBonus = () => require('./undead-player-bonus');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqPlanningState = () => require('./planning-state');
const _reqGlobalInfoState = () => require('./global-info-state');
const _reqMinionCopy = () => require('./minion-copy');
const _reqWeaverPlayGrowth = () => require('./weaver-play-growth');
const _reqScoutSaleEffect = () => require('./scout-sale-effect');
const _reqBattlecryResource = () => require('./battlecry-resource');
const _reqActivationSpellPayout = () => require('./activation-spell-payout');

// Candidate/terminal adapters for current, observed triples. Projected golden
// bodies are ranking evidence only. Every merge/play stops for a fresh receipt;
// no discovery option or reward card is inserted into a forecast hand.
const { copyAcquisition, copyEligibility, goldenPlayReward, requiredCopies,battlegroundMinionDefinition,observedCopyContext } = require('./copy-eligibility');
const {chooseSubsets}=_reqPlanningState();
const VERSION = 1, BOUNDARY = 'triple-merge-and-reward-require-observation';
const RETAINED_COMBAT_ARRIVAL = 'retained-combat-arrival';
const historyScaling=require('../data/history-self-scaling');
const FIXED_GOLDEN_MERGE_SLOTS=Object.freeze({BG36_099:[1,2,3],BG36_104:[1],BG36_511:[1,2,3],
 BG36_520:[1],BG33_155:[1,2],BG36_762:[1,2]});
const recruitDeathTripleCard=sourceCardId=>['BG30_125','BG30_125_G'].includes(sourceCardId)?'BG_ICC_026t':null;
const RECRUIT_BATTLECRY_SUMMON='native-recruit-battlecry-board-arrival';
const historyScriptSlots=creation=>creation.scriptSlots??creation.pair;
const { RESILIENT_TAG } = require('../data/current-bonus-keywords');
const KEYS = ['TAUNT', 'DIVINE_SHIELD', 'REBORN', 'WINDFURY', 'VENOMOUS', 'POISONOUS', 'STEALTH', RESILIENT_TAG];
const card = (cards, id) => typeof cards === 'function' ? cards(id) : cards?.getCard?.(id, false);
const validStat = n => Number.isSafeInteger(n) && n >= 0, present = require('../data/observed-values').present;
const printedKeyword = (definition, key) => definition.mechanics?.includes(key)
  || key === RESILIENT_TAG && present(definition.tags?.[key]);
const keywordSignature = tags => Object.fromEntries(KEYS
  .filter(key => key !== RESILIENT_TAG || present(tags[key]))
  .map(key => [key, present(tags[key])]));
const ownedFields = (e, pid, zone, existingCopy=false) => e?.tags?.CARDTYPE === 'MINION'
  && e.tags.CONTROLLER === pid && e.tags.ZONE === zone && validStat(e.tags.ATK) && validStat(e.tags.HEALTH)
  && e.tags.HEALTH > 0 && (!e.tags.DAMAGE||existingCopy&&zone==='PLAY'&&validStat(e.tags.DAMAGE)&&e.tags.DAMAGE<e.tags.HEALTH)
  && !e.tags.SILENCED && !e.tags.DORMANT;
const owned = (e,pid,zone,existingCopy=false) => Number.isSafeInteger(e?.id)&&e.id>0&&ownedFields(e,pid,zone,existingCopy);
const sig = e => ({ id: e.id, cardId: e.cardId, controller: e.tags.CONTROLLER, zone: e.tags.ZONE,
  attack: e.tags.ATK, health: e.tags.HEALTH, premium: e.tags.PREMIUM ?? null,
  keywords: keywordSignature(e.tags) });
const same = (e, s) => !!e && JSON.stringify(sig(e)) === JSON.stringify(s);
const fail = reason => ({ status: 'unsupported', reasons: [reason] });
function rewardOption(kind, ctx, entitled = true) {
  const cap = ctx.maxTavernTier ?? ctx.game?.maxTavernTier;
  const max = Number.isInteger(cap) && cap >= 1 && cap <= 7 ? cap : null;
  const tier = max != null && Number.isInteger(ctx.tier) && ctx.tier >= 1 && ctx.tier <= max
    ? Math.min(max, ctx.tier + 1) : null;
  // An unobserved cap leaves the exact reward tier unknown, but a valid
  // current Tavern tier is a lower bound on min(cap,current+1). Price that
  // conditional option instead of treating the entire earned reward as zero.
  const tierLowerBound=tier??(cap==null&&Number.isInteger(ctx.tier)&&ctx.tier>=1&&ctx.tier<=7?ctx.tier:null);
  return { kind, tier: kind === 'triple-discover' ? tier : null, entitled,
    ...(kind==='triple-discover'&&tier===null&&tierLowerBound!=null?{tierLowerBound,tierBasis:'current-tier-lower-bound; exact-cap-unobserved'}:{}),
    optionValue: !entitled ? 0 : kind === 'hero-coin' ? .1 : kind === 'triple-discover' && tierLowerBound != null ? .35 + .1 * tierLowerBound : 0,
    scope: 'conditional-option-not-observed-reward', observed: false, available: false,
    handSlots: entitled && ['hero-coin', 'triple-discover'].includes(kind) ? 1 : 0 };
}
const WILDCARD='BG26_175',ORIGIN_TAGS=['BACON_TRIPLED_BASE_MINION_ID','BACON_TRIPLED_BASE_MINION_ID2','BACON_TRIPLED_BASE_MINION_ID3'];
function elementalDefinition(cid){return _modDataCardCatalog.records[cid]?.printed.races?.some(r=>r==='ELEMENTAL'||r==='ALL');}
function originDbfs(entity,normal,required){
 const values=ORIGIN_TAGS.map(k=>entity.tags?.[k]).filter(Number.isInteger),
  same=values.filter(n=>n===normal);
 if(same.length>=required)return same.slice(0,required);
 const facts=_modDataCardCatalog.records,normalId=facts[entity.cardId]?.identity.normalId,wild=facts[WILDCARD];
 return required===3&&normalId!==WILDCARD&&elementalDefinition(normalId)&&values.length===required
  &&values.includes(normal)&&values.includes(wild.identity.dbfId)
  &&values.every(n=>n===normal||n===wild.identity.dbfId)?values:null;
}
function mixedAcquisitionExpected(source,ctx,cards){
 const liveMixed=source?mixedElementalAcquisition(source,ctx,cards):null;
 return liveMixed?{schemaVersion:VERSION,stage:'mixed-acquisition',boundary:BOUNDARY,
  playerId:ctx.playerId,source:sig(source),sourceCardId:liveMixed.sourceCardId,
  eligibleIds:[...liveMixed.eligibleIds],requiredCopies:liveMixed.requiredCopies}:null;
}
function mixedElementalAcquisition(incoming,ctx,cards,{copiesArriving=1}={}){
 if(!incoming?.cardId||!copyEligibility(incoming,cards).eligible)return null;
 const required=requiredCopies(ctx,incoming,cards),
  rows=[...(ctx.board||[]),...(ctx.hand||[])].filter(e=>e.id!==incoming.id&&copyEligibility(e,cards).eligible),
  wild=rows.filter(e=>e.cardId===WILDCARD&&definitionWildcard(card(cards,e.cardId))),
  observation=(sourceCardId,candidates)=>({reason:'MIXED_ELEMENTAL_TRIPLE_STATS_REQUIRES_OBSERVATION',sourceCardId,
   eligibleIds:candidates.map(e=>e.id),requiredCopies:required,
   scope:'possible mixed triple; consumed identities, final body and reward require actual observation'});
 if(incoming.cardId===WILDCARD){
  // Incoming surprise elemental: a mixed triple needs owned merge-capable
  // non-golden elementals grouped by cardId (different names never form a
  // group) plus qualifying wildcards. Golden wildcards fail definitionWildcard.
  // The result is a candidate pool only; it never picks which IDs are consumed,
  // the golden body, its stats or the reward.
  if(!definitionWildcard(card(cards,incoming.cardId)))return null;
  const groups=new Map();
  for(const e of rows)if(e.cardId!==WILDCARD&&elementalDefinition(e.cardId)){
   if(!groups.has(e.cardId))groups.set(e.cardId,[]);
   groups.get(e.cardId).push(e);
  }
  // Count only arrivals that fit before the merge. The client settles
  // competing combinations and their consumed identities.
  const qualifying=[...groups.values()].filter(g=>g.length+wild.length+copiesArriving>=required);
  if(!qualifying.length)return null;
  return observation(incoming.cardId,[...qualifying.flat(),...wild]);
 }
 // Ordinary elemental incoming: keep the existing normal+wildcard model.
 if(!elementalDefinition(incoming.cardId))return null;
 const normal=rows.filter(e=>e.cardId===incoming.cardId);
 if(!wild.length||normal.length+wild.length+copiesArriving<required)return null;
 return observation(incoming.cardId,[...normal,...wild]);
}
function definitionWildcard(c){const f=_modDataCardCatalog.records[WILDCARD];
 return c?.id===WILDCARD&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'&&c.text===f.printed.templateText;
}
function possibleMixedAcquisition(ctx,batches,cards,{boardOnly=false}={}){
 if(!definitionWildcard(card(cards,WILDCARD)))return false;
 const owned=[...(ctx.board||[]),...(ctx.hand||[])].filter(e=>copyEligibility(e,cards).eligible),
  wild=owned.filter(e=>e.cardId===WILDCARD);
 if(!wild.length&&!batches.some(b=>b.requested>0&&b.poolCardIds.includes(WILDCARD)))return false;
 const normalIds=new Set([...owned.map(e=>e.cardId),...batches.flatMap(b=>b.poolCardIds)]
   .filter(id=>id!==WILDCARD&&elementalDefinition(id)));
 for(const cardId of normalIds){
  const normal=owned.filter(e=>e.cardId===cardId),contains=(b,id)=>b.poolCardIds.includes(id),
   offers=batches.filter(b=>b.requested>0&&(contains(b,cardId)||contains(b,WILDCARD))),
   need=requiredCopies(ctx,{cardId},cards);
  if(need!==3||!offers.length||boardOnly&&![...normal,...wild].some(e=>e.tags.ZONE==='PLAY'))continue;
  if((normal.length||offers.some(b=>contains(b,cardId)))&&(wild.length||offers.some(b=>contains(b,WILDCARD)))
   &&normal.length+wild.length+offers.reduce((n,b)=>n+b.requested,0)>=need)return true;
 }
 return false;
}
function generatedGoldenRewardOrigin(entity, ctx, normalDbfId) {
  const current = _reqDataCurrentVisibleState();
  const key = ORIGIN_TAGS[0], origin = entity.tagSources?.[key];
  if (origin?.channel !== 'PowerTaskList' || entity.tags[key] !== normalDbfId
    || !current.currentTag(entity, key)) return false;

  // Both sources grant a fresh native reward marker without consuming copies.
  const hatch = entity.chestHatch;
  if (hatch && origin.line > hatch.line
    && require('./spend-chest').observedInPlaceOpening(entity, ctx.playerId, 0, Infinity)) return true;

  const change = entity.shopGoldenChange, normalId = frozenForms[entity.cardId]?.identity.normalId;
  return !!change && change.owner === ctx.playerId && change.changedInZone === 'PLAY'
    && change.changedController === ctx.botPlayerId && change.from === normalId && change.to === entity.cardId
    && change.line === entity.tagSnapshot?.line && origin.line > change.line
    && current.visible(entity, {zones:['HAND']});
}
function earnedGoldenReward(entity, ctx, cards) {
  const kind = goldenPlayReward(entity, ctx, cards), normal = card(cards, entity?.cardId)?.battlegroundsNormalDbfId;
  const entitled = typeof ctx.heroCardId === 'string' && !!ctx.heroCardId
    && owned(entity, ctx.playerId, 'HAND') && Number.isInteger(normal)
    && (!!originDbfs(entity, normal, requiredCopies(ctx, entity, cards))
      || (['triple-discover', 'hero-coin'].includes(kind) && generatedGoldenRewardOrigin(entity, ctx, normal)));
  return rewardOption(kind, ctx, entitled);
}
function ownedGoldenRewardOptions(node,cards){
 const entries=(node.hand||[]).filter(e=>!e.projectionOnly&&!e.generated).flatMap(e=>{
  const reward=earnedGoldenReward(e,node,cards);
  return reward.entitled&&reward.optionValue>0?[{entityId:e.id,cardId:e.cardId,...reward}]:[];
 });
 return {total:entries.reduce((sum,e)=>sum+e.optionValue,0),entries,
  scope:'owned-earned-golden conditional reward; no offered identity or execution authority'};
}
function forecastTripleAcquisition(source, ctx, cards) {
  if (!Number.isSafeInteger(ctx?.playerId) || ctx.playerId <= 0 || !Number.isSafeInteger(ctx?.botPlayerId)
    || ctx.botPlayerId <= 0 || ctx.botPlayerId === ctx.playerId || typeof ctx.heroCardId !== 'string' || !ctx.heroCardId
    || !Array.isArray(ctx.board) || !Array.isArray(ctx.hand) || !Array.isArray(ctx.shop)
    || !Number.isInteger(ctx.boardMax) || !Number.isInteger(ctx.handMax)) return fail('TRIPLE_STATE_UNKNOWN');
  if (ctx.board.length > ctx.boardMax || ctx.hand.length > ctx.handMax) return fail('TRIPLE_CAPACITY_UNTRUSTED');
  const normal = card(cards, source?.cardId), golden = card(cards, normal?.battlegroundsPremiumDbfId)
    ||card(cards,_modDataCardCatalog.records[source?.cardId]?.identity.goldenId);
  if (!battlegroundMinionDefinition(normal)||!battlegroundMinionDefinition(golden)||golden.premium !== true
    || !Number.isSafeInteger(normal.dbfId) || normal.dbfId <= 0 || !Number.isSafeInteger(golden.dbfId) || golden.dbfId <= 0
    || normal.id !== source?.cardId || normal.battlegroundsPremiumDbfId !== golden.dbfId
    || golden.battlegroundsNormalDbfId !== normal.dbfId
    || ![normal.attack, normal.health, golden.attack, golden.health].every(validStat)
    || normal.health <= 0 || golden.health <= 0) return fail('TRIPLE_GOLDEN_RELATION_UNKNOWN');
  const copy = copyAcquisition(source, ctx, cards);
  if (!copy.completes) return { status: 'not-triple', reasons: [] };
  if (!ctx.shop.some(e => same(e, sig(source))) || !owned(source, ctx.botPlayerId, 'PLAY')) return fail('TRIPLE_SOURCE_UNOBSERVED');
  const all = [...ctx.board, ...ctx.hand], copies = all.filter(e => copy.ownedIds.includes(e.id));
  if (copies.length !== copy.requiredExisting || new Set(all.map(e => e.id)).size !== all.length
    || copies.some(e => !owned(e, ctx.playerId, ctx.board.includes(e) ? 'PLAY' : 'HAND',true))
    || [source, ...copies].some(e => e.tags.ATK < normal.attack || e.tags.HEALTH < normal.health)) return fail('TRIPLE_BUFF_OR_COPY_STATE_UNKNOWN');
  if(ctx.flags?.nextPurchaseStats){
   const effect=require('./activation-model').purchaseCopyExpectation(ctx,source.id,id=>card(cards,id));
   if(!effect)return fail('TRIPLE_PENDING_COPY_UNBOUND');
   // A surviving recipient receives the known bought-body floor independently
   // of merge capacity. A recipient that itself merges needs its native order.
   if(effect.sources.some(s=>copy.ownedIds.includes(s.entityId)))return fail('TRIPLE_COPY_RECIPIENT_CONSUMED');
  }
  const forecast=tripleForecast(source,copies,ctx,normal,golden,cards);
  if(forecast.reasons?.some(reason=>['UNDEAD_PLAYER_BONUS_UNOBSERVED','UNDEAD_PLAYER_HEALTH_BONUS_UNOBSERVED','TRIPLE_UNDEAD_HEALTH_LAYER_UNKNOWN',
    'TRIPLE_VOLUMIZER_QUALITY_UNOBSERVED'].includes(reason)))
    return {...forecast,expected:{schemaVersion:VERSION,stage:'acquisition',boundary:BOUNDARY,
      playerId:ctx.playerId,source:sig(source),owned:copies.map(sig),goldenCardId:golden.id}};
  return forecast;
}
function retainedForOrigins(ctx,origins,body){
 const life=require('./hero-current-stats'),previous={stats:life.temporaryStatMarks(ctx),keywords:life.temporaryKeywordMarks(ctx).map(m=>({...m,
   enchantmentCardId:m.enchantmentCardId??origins.find(e=>e.id===m.id)?.enchantments?.find(e=>e.entityId===m.enchantmentEntityId)?.cardId??null}))},
  rows=origins.map(e=>life.retainedLayerRows(body,e.id,previous,'triple')),stats=rows.flatMap(r=>r.stats),keywords=rows.flatMap(r=>r.keywords);
 for(const e of origins){
  const permanent=[...KEYS.filter(k=>present(e.tags[k])&&life.intrinsicKeyword(e,k)),
   ...previous.keywords.filter(m=>m.id===e.id&&m.permanentLayer).map(m=>m.keyword),
   ...(e.ruleDerivedKeywordLifetimes||[]).filter(r=>r.gameId===ctx.gameId&&r.observedTurn===ctx.turn&&r.targetId===e.id
    &&r.targetCardId===e.cardId&&r.owner===ctx.playerId&&r.basis==='confirmed-input-rule-inference'&&r.duration==='permanent').map(r=>r.keyword)];
  for(const keyword of permanent)if(body.tags[keyword])keywords.push({id:body.id,cardId:body.cardId,zone:'hand',keyword,
   duration:'permanent',permanentLayer:true,retainedFromEntityId:e.id});
 }
 const permanent=new Set(keywords.filter(r=>r.permanentLayer).map(r=>r.keyword));
 return {stats,keywords:keywords.filter(r=>!permanent.has(r.keyword)||r.permanentLayer)};
}
function applyMergedLayers(draft,f){
 if(require('./volumizer-first-use').IDs.has(f.golden.cardId))f.golden.tags.MAGNETIC=1;
 if(f.healthConditional)f.golden.tripleHealthConditional=structuredClone(f.healthConditional);
 const mergedOrigin=f.currentMergedFormOrigin??f.golden.currentMergedFormOrigin;
 if(mergedOrigin)f.golden.currentMergedFormOrigin={...structuredClone(mergedOrigin),entityId:f.golden.id};
 const historyCreation=f.currentHistorySelfScalingCreationParameters??f.golden.currentHistorySelfScalingCreationParameters;
 if(historyCreation){
  f.golden.currentHistorySelfScalingCreationParameters=structuredClone(historyCreation);
  for(const[i,value]of historyScriptSlots(historyCreation).entries())
   f.golden.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]=f.golden['scriptDataNum'+(i+1)]=value;
 }
 const historyLayer=f.currentHistorySelfScalingLayer??f.golden.currentHistorySelfScalingLayer;
 if(historyLayer)f.golden.currentHistorySelfScalingLayer={...structuredClone(historyLayer),entityId:f.golden.id};
 const creation=f.currentFleshlingCreationParameters??f.golden.currentFleshlingCreationParameters;
 if(creation){
  f.golden.currentFleshlingCreationParameters=structuredClone(creation);
  for(let i=0;i<2;i++)f.golden.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]=f.golden['scriptDataNum'+(i+1)]=creation.pair[i];
 }
 const life=require('./hero-current-stats'),consumed=new Set([f.expected.source.id,...f.expected.owned.map(r=>r.id)]),
  rebind=r=>({...r,id:f.golden.id,cardId:f.golden.cardId,zone:'hand'}),layers=f.retainedLayers??{stats:[],keywords:[]};
 draft.flags={...draft.flags,temporaryStats:[...life.temporaryStatMarks(draft).filter(r=>!consumed.has(r.id)),...layers.stats.map(rebind)],
  temporaryHeroKeywords:[...life.temporaryKeywordMarks(draft).filter(r=>!consumed.has(r.id)),...layers.keywords.map(rebind)]};
 if(f.capacity&&f.reward){
  const projection={stage:'acquisition',goldenId:f.golden.id,expected:f.expected,reward:f.reward,
   capacity:f.capacity,round:draft.round??Math.ceil(draft.turn/2),boundary:BOUNDARY},
   previous=draft.flags.tripleRewardProjections??(draft.flags.tripleRewardProjection?[draft.flags.tripleRewardProjection]:[]);
  draft.flags={...draft.flags,tripleRewardProjection:projection,
   tripleRewardProjections:[...previous.filter(p=>p.goldenId!==projection.goldenId),projection]};
 }
}
function historySelfMerge(source,copies,ctx,normal,golden,cards,mergeLayers){
 const key=historyScaling.handCounterKey(normal.id);
 if(!key)return null;
 const current=historyScaling,
  counters=mergeLayers.selfCounterKnowledge??_reqGlobalInfoState().select(ctx),count=counters?.[key],
  normalCreation=current.creationParameters(normal.id,cards),goldenCreation=current.creationParameters(golden.id,cards),
  normalPair=normalCreation?.pair,pair=goldenCreation?.pair;
 if(!current.definitionMatches(normal.id,normal)||!current.definitionMatches(golden.id,golden)||!normalCreation||!goldenCreation)
  return {reason:'TRIPLE_HISTORY_SELF_SCALING_DEFINITION_UNBOUND'};
 if(!validStat(count))return {reason:'TRIPLE_HISTORY_SELF_SCALING_HISTORY_UNOBSERVED'};
 const normalSteps=current.historySteps(normal.id,count),goldenSteps=current.historySteps(golden.id,count);
 if(normal.id==='BG26_537'&&(counters.ElementalAttackBuff!==0||counters.ElementalHealthBuff!==0))
  return {reason:'TRIPLE_FROSTLING_ELEMENTAL_AURA_COMPOSITION_UNOBSERVED'};
 const layers=new Map();
 for(const e of[source,...copies]){
  const actual=current.currentPair(e,cards);
  if(!actual)return {reason:'TRIPLE_HISTORY_SELF_SCALING_CURRENT_PAIR_UNOBSERVED'};
  // A new golden's parameters are not inferred by doubling modified normal
  // parameters. Only unchanged originals bind this fixed creation definition.
  if(actual.some((value,i)=>value!==normalPair[i]))
   return {reason:'TRIPLE_HISTORY_SELF_SCALING_GOLDEN_PARAMETERS_UNOBSERVED'};
  const owned=e.tags.CONTROLLER===ctx.playerId,
   incomingUnapplied=e===source&&mergeLayers.incomingHistorySelfApplied===false;
  if(current.painPromoters.has(e.cardId)){
   const marker=current.boundLayer(e)??current.observedAppliedLayer(e,ctx.playerId,count,cards,
    {zone:e.tags.ZONE,controller:owned?ctx.playerId:ctx.botPlayerId});
   if(marker?.owner===ctx.playerId&&marker.count===count){layers.set(e.id,marker);continue;}
   if(count===0||incomingUnapplied){layers.set(e.id,{attack:0,health:0});continue;}
   return {reason:'TRIPLE_HERO_DAMAGE_LAYER_UNOBSERVED'};
  }
  const marker=e.currentHistorySelfScalingLayer,
   handApplied=owned&&!incomingUnapplied&&e.tags.ZONE==='HAND'&&(e.projectionOnly===true||e.generated===true)
    &&marker?.schema==='current-history-self-scaling-layer/v1'&&marker.status==='bound'&&marker.applied===true
    &&marker.entityId===e.id&&marker.cardId===e.cardId&&marker.owner===ctx.playerId&&marker.globalKey===key&&marker.count===count
    &&Array.isArray(marker.pair)&&marker.pair.length===2&&marker.pair.every((value,i)=>value===actual[i])
    &&marker.attack===actual[0]*normalSteps&&marker.health===actual[1]*normalSteps;
  if(owned&&!incomingUnapplied&&e.tags.ZONE==='HAND'&&normalSteps!==0&&!handApplied)
   return {reason:'TRIPLE_HISTORY_SELF_SCALING_HAND_LAYER_UNOBSERVED'};
  const applied=owned&&!incomingUnapplied&&(e.tags.ZONE==='PLAY'||handApplied);
  layers.set(e.id,{attack:applied?actual[0]*normalSteps:0,health:applied?actual[1]*normalSteps:0});
 }
 return {layers,attack:pair[0]*goldenSteps,health:pair[1]*goldenSteps,creation:{schemaVersion:1,status:'known',
  cardId:golden.id,globalKey:key,count,pair,scriptSlots:goldenCreation.scriptSlots.slice(),
  scope:'fixed-original-golden-creation-parameters; predicted own history layer, not observed client slots'}};
}
const { mergedFormSource } = require('../data/projection-identity');
function saleMergeParameters(origins,normal,golden,ctx,cards){
 const resources=require('./resource-growth'),goldenSlots=resources.originalParameters(golden.id,cards);
 if(!goldenSlots)return null;
 const normalSlots=resources.originalParameters(normal.id,cards),slots=_reqDataCurrentScriptSlots(),
  current=_reqDataCurrentVisibleState(),copy=_reqMinionCopy(),
  known=normalSlots&&origins.every(e=>{
   if(e.cardId!==normal.id||!normalSlots.slice(0,2).every((value,i)=>slots.read(e,i+1).value===value)
    ||!slots.unused(e,3))return false;
   if(current.visible(e,{types:['MINION'],zones:['PLAY','HAND']})||copy.originalParameterSource(e,ctx.playerId,cards)
    ||copy.historyCopySource(e,ctx.playerId))return true;
   // Native arrivals merge before receiving a string projection ID. Their
   // existing factory record binds these exact six slots to this new body.
   const observation=e.nativeBattlecryObservation;
   return e.projectionOnly===true&&e.tags.CONTROLLER===ctx.playerId
    &&observation?.schema==='current-sale-growth-parameters/v1'&&observation.family==='sold-elemental-self-growth'
    &&observation.basis==='new-original-hand-native-parameters'&&observation.creation?.kind==='original-string'
    &&observation.creation.sourceSha256===cards.cardsSource.sha256&&observation.sourceEntityId===e.id
    &&observation.cardId===e.cardId&&observation.parameterCurrent===true&&observation.parameters?.length===6
    &&observation.parameters.every((value,i)=>slots.read(e,i+1).value===value);
  });
 return known?goldenSlots:Array(6).fill(null);
}
function fixedGoldenMergeSlots(origins,normal,golden){
 const slots=FIXED_GOLDEN_MERGE_SLOTS[normal.id];
 if(!slots)return {};
 const records=_modDataCardCatalog.records,
  normalFacts=records[normal.id],goldenFacts=records[golden.id],
  matches=(card,facts)=>card.dbfId===facts.identity.dbfId&&card.text===facts.printed.templateText
   &&slots.every(n=>(card.scriptNums?.[n-1]??card.tags?.['TAG_SCRIPT_DATA_NUM_'+n])===facts.printed.scriptSlots[n-1]);
 if(normalFacts.identity.goldenId!==golden.id||!matches(normal,normalFacts)||!matches(golden,goldenFacts))return {};
 const current=_reqDataCurrentScriptSlots();
 if(!origins.every(e=>slots.every(n=>current.read(e,n).value===normalFacts.printed.scriptSlots[n-1])
  &&current.unused(e,slots.at(-1)+1)))return {};
 return Object.fromEntries(slots.map(n=>['TAG_SCRIPT_DATA_NUM_'+n,goldenFacts.printed.scriptSlots[n-1]]));
}
function tripleForecast(source,copies,ctx,normal,golden,cards,generation=null,mergeLayers={}){
  const life=require('./life-payment'),conditional=life.mergingHealthStats(copies,ctx,normal,golden);
  if(conditional.status==='unknown')return fail(conditional.reason);
  const volumizer=require('./volumizer-first-use'), isVolumizer=volumizer.IDs.has(normal.id);
  const quality=isVolumizer?volumizer.mergeQuality([source,...copies],ctx):null;
  if(isVolumizer&&!quality)return fail('TRIPLE_VOLUMIZER_QUALITY_UNOBSERVED');
  // Native generated/copied arrivals may already carry their own life layer.
  // Remove it with the old copies' layers before applying one golden layer.
  const incoming=life.incomingHealthLayer(source,ctx);
  const undead=_reqUndeadPlayerBonus(),cardFor=id=>card(cards,id),origins=[source,...copies],
    bodyId=`triple:${source.id}:${golden.id}`,copy=_reqMinionCopy(),
    quest364Active=require('./board-entry').questRewardEntrySources(ctx,cardFor).some(e=>e.cardId==='BG24_Reward_364'),
    parts=origins.map(e=>{
      const projected=copy.projectCopiedForm(e,{entityId:bodyId,controller:ctx.playerId,position:0});
      copy.projectCopiedAbilities(e,projected,ctx,typeof cards==='function'?{getCard:cards}:cards);
      // This active reward's marker belongs to each old BOARD aura layer.
      // Native merge has withdrawn its stats; the new body earns one fresh
      // marker on entry instead of inheriting the departing copies' markers.
      if(quest364Active&&e.tags.ZONE==='PLAY')
        projected.enchantments=projected.enchantments.filter(mark=>mark.cardId!=='BG24_Reward_364e');
      return projected;
    }),
    inherited={id:bodyId,cardId:golden.id,generated:true,projectionOnly:true,
      currentMergedFormOrigin:{schema:'bound-current-merged-form/v1',entityId:bodyId,owner:ctx.playerId,
        normalCardId:normal.id,goldenCardId:golden.id,normalDbfId:normal.dbfId,goldenDbfId:golden.dbfId,
        origins:origins.map(sig)},
      tags:{CARDTYPE:'MINION',CONTROLLER:ctx.playerId,ZONE:'HAND',ATK:golden.attack,HEALTH:golden.health,DAMAGE:0,SILENCED:0,DORMANT:0},
      enchantments:parts.flatMap(e=>e.enchantments),magneticAttachments:parts.flatMap(e=>e.magneticAttachments||[])},
    own=undead.layerFor(inherited,ctx,cardFor);
  if(own.status!=='known')return fail(own.reason);
  if(!undead.knownHealth(own))return fail(own.reason||'TRIPLE_UNDEAD_HEALTH_LAYER_UNKNOWN');
  const knight=_reqUndeadPlayerBonus(),
    knightCounters=mergeLayers.selfCounterKnowledge??_reqGlobalInfoState().select(ctx),
    ownKnight=knight.eternalKnightCalculate(golden.id,knightCounters);
  if(ownKnight?.status==='partial')return fail('TRIPLE_ETERNAL_KNIGHT_PLAYER_COUNTERS_UNOBSERVED');
  const historySelf=historySelfMerge(source,copies,ctx,normal,golden,cards,mergeLayers);
  if(historySelf?.reason)return fail(historySelf.reason);
  const fleshling=require('./current-fleshling-source'),
    fleshlingCreation=fleshling.applicable({cardId:golden.id},cards)
      &&fleshling.definitionMatches(normal.id,normal)&&fleshling.definitionMatches(golden.id,golden)
      ?fleshling.creationParameters(golden.id,knightCounters?.CardsDiscardedThisGame):null;
  let permanentAttack=0,permanentHealth=-_reqWeaverPlayGrowth().ashenPurchaseHealthLoss(source,ctx);
  for(const e of origins){
    // The SDK already removed every board aura from these stat values. Keep
    // original entity tags intact for identity/receipt signatures.
    const attackStripped=mergeLayers.permanentAttacks?.has(e.id),healthStripped=mergeLayers.permanentHealth?.has(e.id),
      applied=e===source&&mergeLayers.incomingOwnApplied===false?false:
        e.tags.CONTROLLER===ctx.playerId&&['HAND','PLAY'].includes(e.tags.ZONE),
      includedKnight=knight.eternalKnightCalculate(e.cardId,knightCounters),historical=e.currentEternalKnightPlayerBonus;
    if(applied&&includedKnight&&historical&&(historical.status!=='bound'||historical.unknownFields.length
      ||historical.attack!==includedKnight.attack||historical.health!==includedKnight.health
      ||Object.keys(includedKnight.counters).some(key=>historical.counters?.[key]!==includedKnight.counters[key])))
      return fail('TRIPLE_ETERNAL_KNIGHT_HISTORY_CONTEXT_MISMATCH');
    if(attackStripped&&healthStripped){
      permanentAttack+=mergeLayers.permanentAttacks.get(e.id)-normal.attack;
      permanentHealth+=mergeLayers.permanentHealth.get(e.id)-normal.health;continue;
    }
    const layer=undead.layerFor(e,ctx,cardFor);
    if(layer.status!=='known')return fail(layer.reason);
    const included=applied?(e.currentUndeadPlayerBonus?undead.boundHandLayer(e):layer)
      :generation?.scope==='observed-minion-discover-offer'&&e===source
       ?undead.observedDiscoverLayer(e,ctx,layer,cardFor):undead.observedShopLayer(e,ctx,layer,cardFor);
    if(applied&&!healthStripped&&!undead.knownHealth(included))return fail('TRIPLE_UNDEAD_HEALTH_LAYER_UNKNOWN');
    permanentAttack+=(attackStripped?mergeLayers.permanentAttacks.get(e.id):e.tags.ATK-(applied?layer.attack+(includedKnight?.attack??0):included?.attack??0)-(historySelf?.layers.get(e.id).attack??0))-normal.attack;
    permanentHealth+=(healthStripped?mergeLayers.permanentHealth.get(e.id):e.tags.HEALTH-(applied?included.health+(includedKnight?.health??0):included?.health??0)-(historySelf?.layers.get(e.id).health??0))-normal.health;
  }
  const saleSlots=saleMergeParameters(origins,normal,golden,ctx,cards),
    aphlassSlots=normal.id==='BGFYM_005'&&golden.id==='BGFYM_005_G'
      ?require('./sdk-discard-growth').mergedAphlassParameters(origins,ctx.playerId,cards):null,
    fixedSlots=normal.id==='BG28_633'?require('./felboar-spell-counter').mergedCountdown(origins)
     :fixedGoldenMergeSlots(origins,normal,golden),
    scoutTier=mergeLayers.scoutPurchaseTier!==undefined?mergeLayers.scoutPurchaseTier
     :_reqScoutSaleEffect().mergedDiscoverTier(origins,normal,golden,ctx.maxTavernTier??ctx.game?.maxTavernTier);
  if(quality){
    permanentAttack+=quality.total[0]-quality.carried[0];
    permanentHealth+=quality.total[1]-quality.carried[1];
    volumizer.setQualityMark(inherited,quality.total);
  }
  const body = require('./elemental-turn-progress').projectAcquiredLand({ ...inherited,
    ...(saleSlots?Object.fromEntries(saleSlots.map((value,i)=>['scriptDataNum'+(i+1),value])):{}),
    ...(scoutTier!=null?{scriptDataNum1:scoutTier}:{}),
    currentUndeadPlayerBonus:{schemaVersion:1,status:'bound',attack:own.attack,health:own.health,scope:'current-own-player-aura'},
    ...(ownKnight?{currentEternalKnightPlayerBonus:{...ownKnight,scope:'golden-hand-current-own-player-counters'}}:{}),
    ...(historySelf?{currentHistorySelfScalingCreationParameters:structuredClone(historySelf.creation),
       currentHistorySelfScalingLayer:{schema:'current-history-self-scaling-layer/v1',status:'bound',applied:true,
        entityId:`triple:${source.id}:${golden.id}`,cardId:golden.id,owner:ctx.playerId,globalKey:historySelf.creation.globalKey,
        count:historySelf.creation.count,pair:historySelf.creation.pair.slice(),attack:historySelf.attack,health:historySelf.health},
      ...Object.fromEntries(historyScriptSlots(historySelf.creation).map((value,i)=>['scriptDataNum'+(i+1),value]))}:{}),
    ...(fleshlingCreation?{currentFleshlingCreationParameters:structuredClone(fleshlingCreation),
      scriptDataNum1:fleshlingCreation.pair[0],scriptDataNum2:fleshlingCreation.pair[1]}:{}),
    ...(conditional.binding?{tripleHealthConditional:structuredClone(conditional.binding)}:{}),
    tags: { CARDTYPE: 'MINION', CONTROLLER: ctx.playerId, ZONE: 'HAND', PREMIUM: 1, DAMAGE: 0, SILENCED: 0, DORMANT: 0,
      ATK: golden.attack + permanentAttack+own.attack+(ownKnight?.attack??0)+(historySelf?.attack??0)+conditional.attack-(incoming?.attack??0),
      HEALTH: golden.health + permanentHealth+own.health+(ownKnight?.health??0)+(historySelf?.health??0)+conditional.health-(incoming?.health??0),
      ...(saleSlots?Object.fromEntries(saleSlots.map((value,i)=>['TAG_SCRIPT_DATA_NUM_'+(i+1),value])):{}),
      ...(scoutTier!=null?{TAG_SCRIPT_DATA_NUM_1:scoutTier}:{}),
      ...(aphlassSlots?Object.fromEntries(aphlassSlots.map((value,i)=>['TAG_SCRIPT_DATA_NUM_'+(i+1),value])):{}),
      ...(historySelf?Object.fromEntries(historyScriptSlots(historySelf.creation).map((value,i)=>['TAG_SCRIPT_DATA_NUM_'+(i+1),value])):{}),
      ...(ownKnight?Object.fromEntries([1,2].map(n=>['TAG_SCRIPT_DATA_NUM_'+n,
        _modDataCardCatalog.records[golden.id].printed.scriptSlots[n-1]])):{}),
      ...(['BG31_177','BG31_177_G'].includes(golden.id)?{
        TAG_SCRIPT_DATA_NUM_1:golden.tags?.TAG_SCRIPT_DATA_NUM_1,
        TAG_SCRIPT_DATA_NUM_2:golden.tags?.TAG_SCRIPT_DATA_NUM_2}:{}),
      ...(fleshlingCreation?{TAG_SCRIPT_DATA_NUM_1:fleshlingCreation.pair[0],TAG_SCRIPT_DATA_NUM_2:fleshlingCreation.pair[1]}:{}),
      ...fixedSlots,
      ...(quality?{MAGNETIC:1,...Object.fromEntries([2,3].flatMap(n=>{
        const value=_modDataCardCatalog.records[golden.id].printed.scriptSlots[n-1];
        return value==null?[]:[['TAG_SCRIPT_DATA_NUM_'+n,value]];
      }))}:{}),
      ...(Number.isInteger(golden.techLevel) ? { TECH_LEVEL: golden.techLevel } : {}),
      ...(golden.race || golden.races?.[0] ? { CARDRACE: golden.race || golden.races[0] } : {}),
      ...Object.fromEntries(KEYS.map(k => [k, printedKeyword(golden,k) || [source, ...copies].some(e =>
        present((mergeLayers.permanentKeywords?.get(e.id)??e.tags)[k])) ? 1 : 0])) } },ctx);
  if (!validStat(body.tags.ATK) || !validStat(body.tags.HEALTH)) return fail('TRIPLE_STATS_OVERFLOW');
  const retainedLayers=retainedForOrigins(ctx,origins,body);
  const boardCopies = copies.filter(e => ctx.board.includes(e)).length, handCopies = copies.length - boardCopies;
  const capacity = { boardSlotsReleased: boardCopies, handCopiesConsumed: handCopies,
    boardAfterMerge: ctx.board.length - boardCopies, handAfterMerge: ctx.hand.length - handCopies + 1,
    handBeforePurchase: ctx.hand.length, boardMax: ctx.boardMax, handMax: ctx.handMax };
  const reward = rewardOption(goldenPlayReward(body, ctx, cards), ctx);
  const expected = { schemaVersion: VERSION, stage: 'acquisition', boundary: BOUNDARY,
    playerId: ctx.playerId, source: sig(source), owned: copies.map(sig), goldenCardId: golden.id,
    goldenStats: [body.tags.ATK, body.tags.HEALTH], keywords: keywordSignature(body.tags),
    reward: structuredClone(reward),
    ...(scoutTier!=null?{scoutDiscoverTier:scoutTier}:{}) };
  if(generation)expected.generation=structuredClone(generation);
  return { status: 'modeled', golden: body, capacity, reward, expected,retainedLayers,
    ...(conditional.binding?{healthConditional:conditional.binding}:{}) };
}
// A known generated ordinary is a different acquisition origin from a shop
// purchase. Reuse the same merge/body/capacity/reward calculation, retaining
// that origin only as a conditional ranking hypothesis, never a live entity.
function forecastGeneratedTriple(cardId,ctx,cards,generation,mergeLayers={}){
 const normal=card(cards,cardId),frozen=_modDataCardCatalog.records[cardId],
  golden=card(cards,normal?.battlegroundsPremiumDbfId)||card(cards,frozen?.identity.goldenId);
 const copiedSummon=generation?.scope==='zerek-copied-summon'&&generation.sourceCardId==='BG31_HERO_005p'
  &&ctx.board.some(e=>e.id===generation.targetEntityId&&e.cardId===cardId&&owned(e,ctx.playerId,'PLAY'))
  &&_reqMinionCopy().isCopiedProjection(generation.incoming)
  &&generation.incoming.projectionFromEntityId===generation.targetEntityId;
 const charisma=generation?.scope==='native-recruit-charisma-arrival',
  boardRally=generation?.scope==='native-recruit-rally-board-arrival',
  rallySource=(generation?.scope==='native-recruit-rally-arrival'||charisma||boardRally)
  &&ctx.board.find(e=>e.id===generation.sourceEntityId&&e.cardId===generation.sourceCardId&&owned(e,ctx.playerId,'PLAY'));
 let rally=false;
 if(rallySource&&charisma){
  const resources=require('./rally-minion-resource'),lookup=cid=>card(cards,cid);
  rally=!!resources.charismaBinding(rallySource,ctx.playerId,lookup)
   &&resources.majorityPool(ctx,lookup)?.poolCardIds.includes(cardId);
 }else if(rallySource)rally=boardRally?generation.sourceCardId==='BG36_210'&&cardId==='BG36_202'
  :['BG36_204','BG36_204_G'].includes(generation.sourceCardId);
 const trinketSource=generation?.scope==='native-trinket-acquisition'&&(ctx.trinkets||[]).find(e=>
   (e.id??e.entityId)===generation.sourceEntityId&&e.cardId===generation.sourceCardId),
  trinketRule=trinketSource&&require('./trinket-rule-value').startHandRule(trinketSource.cardId,
   cid=>card(cards,cid),{acquisition:true}),
  trinket=!!trinketRule&&trinketRule.acquisitionOnly===true&&trinketRule.count===1&&trinketRule.rewardCardId===cardId
   &&trinketSource.projectionOnly===true&&trinketSource.tags?.CARDTYPE==='BATTLEGROUND_TRINKET'
   &&trinketSource.tags.ZONE==='PLAY'&&trinketSource.tags.CONTROLLER===ctx.playerId
   &&trinketSource.castOrigin?.castSource==='trinket'&&trinketSource.castOrigin.entityId===generation.sourceEntityId
   &&trinketSource.castOrigin.cardId===generation.sourceCardId;
 const reward=(ctx.questRewardEntities||[]).find(e=>e.id===generation?.sourceEntityId&&e.cardId===generation.sourceCardId),
  endTrinketResources=require('./end-turn-trinket-resources'),
  cyclone=generation?.scope===endTrinketResources.CYCLONE_END_ARRIVAL&&endTrinketResources.bindCycloneArrival(
   (ctx.trinkets||[]).find(e=>e.id===generation.sourceEntityId&&e.cardId===generation.sourceCardId),
   ctx.playerId,id=>card(cards,id)),
  nativeEnd=generation?.scope==='native-recruit-end-arrival'&&reward
   &&require('./quest-end-stat-growth').inspect(ctx,reward,cards).selector==='shifter-arrival'
   ||cyclone?.cardId===cardId&&generation.incoming?.tags?.ATK>=cyclone.attack&&generation.incoming.tags.HEALTH>=cyclone.health,
  resourceBattlecry=generation?.scope==='native-resource-battlecry-arrival'
   &&_reqBattlecryResource().nativeArrivalBound(ctx,generation,cardId,cards),
  sale=generation?.scope==='native-recruit-sale-arrival'&&require('./gem-sale-resource').generatedArrivalBound(ctx,generation,cardId),
  deathSummon=generation?.scope==='native-recruit-death-board-arrival'&&cardId===recruitDeathTripleCard(generation.sourceCardId),
  battlecrySummon=generation?.scope===RECRUIT_BATTLECRY_SUMMON
   &&ctx.mode==='solo'&&((ctx.clientBuild??ctx.game?.clientBuild)===260747||(ctx.clientBuild??ctx.game?.clientBuild)===258741)
   &&cardId===require('./tribal-battlecry').alleycatTokens[generation.sourceCardId]
   &&ctx.board.some(e=>e.id===generation.sourceEntityId&&e.cardId===generation.sourceCardId
    &&ownedFields(e,ctx.playerId,'PLAY')),
  deathSource=generation?.incoming?.recruitDeathGenerationSource,
  deathArrival=generation?.scope==='native-recruit-death-arrival'&&
   deathSource?.entityId===generation.sourceEntityId&&deathSource?.cardId===generation.sourceCardId,
  battleDrop=generation?.combatArrival,
  combatArrival=generation?.scope===RETAINED_COMBAT_ARRIVAL&&ctx.mode==='solo'
   &&((ctx.game?.clientBuild??ctx.clientBuild)===260747||(ctx.game?.clientBuild??ctx.clientBuild)===258741)
   &&battleDrop?.cardId===cardId&&battleDrop.sourceEntityId===generation.sourceEntityId
   &&battleDrop.sourceCardId===generation.sourceCardId&&generation.incoming?.combatRetainedEntityId===battleDrop.entityId
   &&require('../engine/combat-resources').matchesHandProducer(battleDrop,260747),
  heroIncoming=generation?.sourceCardId==='TB_BaconShop_HP_102'&&generation.incoming!=null,
  nativeArrival=rally||nativeEnd||resourceBattlecry||sale||trinket||deathSummon||battlecrySummon||deathArrival||heroIncoming||combatArrival,
  forecastOwned=(e,zone,existingCopy=false)=>owned(e,ctx.playerId,zone,existingCopy)
   ||(rally&&charisma||nativeEnd||resourceBattlecry||sale||trinket||deathSummon||battlecrySummon||deathArrival||heroIncoming||combatArrival)
   &&_reqPlanningState().isGeneratedProjection(e)&&ownedFields(e,ctx.playerId,zone,existingCopy);
 if(!nativeArrival&&!copiedSummon&&generation?.sourceCardId!=='TB_BaconShop_HP_102'||!Number.isSafeInteger(generation?.sourceEntityId)
  ||generation.sourceEntityId<=0||generation.owner!==ctx.playerId||!Number.isInteger(ctx.boardMax)||!Number.isInteger(ctx.handMax)
  ||ctx.board.length>ctx.boardMax||ctx.hand.length>ctx.handMax||!copiedSummon&&!battlecrySummon&&ctx.hand.length===ctx.handMax
  ||normal?.id!==cardId||!battlegroundMinionDefinition(normal)||normal.premium===true
  ||golden?.premium!==true||!battlegroundMinionDefinition(golden)
  ||normal.battlegroundsPremiumDbfId!==golden.dbfId||golden.battlegroundsNormalDbfId!==normal.dbfId
  ||![normal.attack,normal.health,golden.attack,golden.health].every(validStat)||!normal.health||!golden.health)
  return fail('GENERATED_TRIPLE_DEFINITION_UNKNOWN');
 const all=[...ctx.board,...ctx.hand],copies=all.filter(e=>e.cardId===cardId&&copyEligibility(e,cards).eligible
  &&(!mergeLayers.selectedOwnedIds||mergeLayers.selectedOwnedIds.includes(e.id)));
 if(copies.length!==requiredCopies(ctx,{cardId},cards)-1||new Set(all.map(e=>e.id)).size!==all.length
   ||copies.some(e=>!forecastOwned(e,ctx.board.includes(e)?'PLAY':'HAND',true)
    ||e.tags.ATK<normal.attack||e.tags.HEALTH<normal.health))return fail('GENERATED_TRIPLE_COPIES_UNKNOWN');
 const source=nativeArrival||copiedSummon?generation.incoming:{id:`generated-third:${generation.sourceEntityId}:${cardId}`,cardId,projectionOnly:true,
  tags:{CARDTYPE:'MINION',CONTROLLER:ctx.playerId,ZONE:'HAND',PREMIUM:0,ATK:normal.attack,HEALTH:normal.health,
   ...Object.fromEntries(KEYS.map(k=>[k,printedKeyword(normal,k)?1:0]))}};
 if(nativeArrival&&(!source?.projectionOnly||source.cardId!==cardId||!forecastOwned(source,'HAND')
  ||source.tags.ATK<normal.attack||source.tags.HEALTH<normal.health))return fail('GENERATED_TRIPLE_ARRIVAL_UNKNOWN');
 if(copiedSummon&&!ownedFields(source,ctx.playerId,'PLAY'))return fail('GENERATED_TRIPLE_ARRIVAL_UNKNOWN');
 const f=tripleForecast(source,copies,ctx,normal,golden,cards,generation,
  {...mergeLayers,...(!nativeArrival&&!copiedSummon?{incomingOwnApplied:false}:{})});
 if(copiedSummon&&f.capacity?.handAfterMerge>ctx.handMax)return fail('GENERATED_TRIPLE_HAND_CAPACITY_UNKNOWN');
 if(battlecrySummon&&f.capacity?.handAfterMerge>ctx.handMax)return {status:'not-triple'};
 return f;
}
function forecastDiscoverTriple(source,ctx,cards,copy=copyAcquisition(source,ctx,cards),bonusCopy=null){
 const scope=ctx.discoveryHandScope;
 const bonusCompletes=bonusCopy&&copy.eligible&&!copy.completes&&copy.ownedIds.length+1===copy.requiredExisting;
 if(!scope?.offers.some(e=>e.id===source.id&&e.cardId===source.cardId)||!copy.completes&&!bonusCompletes)return null;
 const normal=card(cards,source.cardId),golden=card(cards,normal?.battlegroundsPremiumDbfId),
  copies=[...ctx.board,...ctx.hand].filter(e=>copy.ownedIds.includes(e.id)),
  consumed=bonusCompletes?[...copies,bonusCopy]:copies;
 if(!battlegroundMinionDefinition(normal)||!battlegroundMinionDefinition(golden)||golden.premium!==true
  ||golden.battlegroundsNormalDbfId!==normal.dbfId||!owned(source,ctx.playerId,'SETASIDE')
  ||!Number.isInteger(ctx.handMax)||ctx.hand.length>=ctx.handMax||!Number.isInteger(ctx.boardMax)
  ||consumed.length!==copy.requiredExisting||copies.some(e=>!owned(e,ctx.playerId,ctx.board.includes(e)?'PLAY':'HAND',true))
  ||[source,...consumed].some(e=>e.tags.ATK<normal.attack||e.tags.HEALTH<normal.health)
  ||!['ATK','HEALTH'].every(k=>_reqDataCurrentVisibleState().currentTag(source,k)))
  return fail('DISCOVER_TRIPLE_CURRENT_FORMS_UNBOUND');
 const inventory=bonusCopy?{...ctx,hand:[...ctx.hand,bonusCopy]}:ctx;
 const forecast=tripleForecast(source,consumed,inventory,normal,golden,cards,{
  scope:'observed-minion-discover-offer',sourceEntityId:scope.sourceEntityId,sourceCardId:scope.sourceCardId,choiceId:scope.choiceId
 });
 if(forecast.status!=='modeled')return forecast;
 const consumedIds=new Set(consumed.map(e=>e.id)),node={...inventory,board:inventory.board.filter(e=>!consumedIds.has(e.id)),
  hand:[...inventory.hand.filter(e=>!consumedIds.has(e.id)),forecast.golden]};
 applyMergedLayers(node,forecast);
 return {...forecast,node};
}
function projectNativeHeldMerge(arrived,{board,hero,gameState,source,acquisition=null,generationScope='native-recruit-rally-arrival',
 observedArrival=null,arrivalZone='HAND',copyPicker=null,combatArrival=null},ctx,cards,api){
 const names={TAUNT:'taunt',DIVINE_SHIELD:'divineShield',REBORN:'reborn',WINDFURY:'windfury',VENOMOUS:'venomous',POISONOUS:'poisonous',STEALTH:'stealth',
  [RESILIENT_TAG]:'resilient'},
  raw=(e,zone)=>{
   const observed=ctx.board.concat(ctx.hand).find(r=>r.id===e.entityId&&r.cardId===e.cardId),
    saleSource=!!require('./resource-growth').originalParameters(e.cardId,cards),aphlass=e.cardId==='BGFYM_005',
    scout=_reqScoutSaleEffect(),scoutTier=scout.SCOUT_IDS.has(e.cardId)
     ?(observed?scout.discoverTier(observed):null):null,
    fixed=Object.hasOwn(FIXED_GOLDEN_MERGE_SLOTS,e.cardId),
    damageLayer=e.currentHistorySelfScalingLayer??(observed&&historyScaling.painPromoters.has(e.cardId)
     ?historyScaling.observedAppliedLayer(observed,ctx.playerId,hero.globalInfo.HeroDamageTakenThisGame,cards,{zone:observed.tags.ZONE}):null),
    parameters=observed&&(['BG36_372','BG36_372_G'].includes(e.cardId)||historyScaling.handCounterKey(e.cardId)
     ||e.cardId==='BG28_633'||saleSource||aphlass||fixed)?Object.fromEntries((saleSource||fixed?[1,2,3,4,5,6]:aphlass?[1,2,3,4]:[1,2,3]).flatMap(n=>{
     const value=_reqDataCurrentScriptSlots().read(observed,n).value;
     return value===null&&!saleSource?[]:[['TAG_SCRIPT_DATA_NUM_'+n,value]];
    })):{};
   const copied=e.currentCopiedFormOrigin?.expected?.schema==='native-owned-hand-parameter-copy/v1'
    ?{currentCopiedFormOrigin:structuredClone(e.currentCopiedFormOrigin),projectionFromEntityId:e.projectionFromEntityId,
     ...Object.fromEntries(e.currentCopiedFormOrigin.parameters.flatMap((value,i)=>value===null?[]:[['scriptDataNum'+(i+1),value]]))}:{};
   return {...observed,id:e.entityId,cardId:e.cardId,projectionOnly:true,enchantments:structuredClone(e.enchantments||[]),
   ...copied,
   ...(e.recruitDeathGenerationSource?{recruitDeathGenerationSource:{...e.recruitDeathGenerationSource}}:{}),
   ...(saleSource&&e.nativeBattlecryObservation?{nativeBattlecryObservation:structuredClone(e.nativeBattlecryObservation)}:{}),
   ...(e.handAcquisitionHealthConditional?{handAcquisitionHealthConditional:structuredClone(e.handAcquisitionHealthConditional)}:{}),
   ...(e.currentUndeadPlayerBonus?{currentUndeadPlayerBonus:structuredClone(e.currentUndeadPlayerBonus)}:{}),
   ...(e.currentEternalKnightPlayerBonus?{currentEternalKnightPlayerBonus:structuredClone(e.currentEternalKnightPlayerBonus)}:{}),
   ...(e.currentHistorySelfScalingCreationParameters?{currentHistorySelfScalingCreationParameters:structuredClone(e.currentHistorySelfScalingCreationParameters)}:{}),
   ...(damageLayer?{currentHistorySelfScalingLayer:structuredClone(damageLayer)}:{}),
   tags:{...(generationScope==='native-recruit-charisma-arrival'&&observed?Object.fromEntries(
    ['BACON_RALLY','HAS_DARK_GIFT','DARK_GIFT_ENTITY'].filter(k=>Object.hasOwn(observed.tags,k)).map(k=>[k,observed.tags[k]])):{}),
    ...(scoutTier!=null?{TAG_SCRIPT_DATA_NUM_1:scoutTier}:{}),
    ...(saleSource?Object.fromEntries(Object.entries(e).filter(([key])=>/^scriptDataNum[1-6]$/.test(key))
    .map(([key,value])=>['TAG_SCRIPT_DATA_NUM_'+key.slice(-1),value])):{}),...parameters,...Object.fromEntries(Object.entries(copied).filter(([key])=>/^scriptDataNum[1-6]$/.test(key)).map(([key,value])=>['TAG_SCRIPT_DATA_NUM_'+key.slice(-1),value])),...(e.currentHistorySelfScalingCreationParameters?Object.fromEntries(historyScriptSlots(e.currentHistorySelfScalingCreationParameters).map((n,i)=>['TAG_SCRIPT_DATA_NUM_'+(i+1),n])):{}),CARDTYPE:'MINION',CONTROLLER:ctx.playerId,ZONE:zone,
   ATK:e.attack,HEALTH:e.maxHealth??e.health,DAMAGE:(e.maxHealth??e.health)-e.health,PREMIUM:e.premium?1:0,
   SILENCED:e.silenced?1:0,DORMANT:e.dormant?1:0,...Object.fromEntries(Object.entries(names).map(([tag,key])=>[tag,e[key]?1:0]))}};},
  permanentBoardUnit=unit=>{
   const permanent=structuredClone(unit);
   permanent.health=permanent.maxHealth;
   api.auraHelpers.removeAurasFromSelf(permanent,board,hero,gameState);
   permanent.maxHealth=permanent.health;
   permanent.maxAttack=permanent.attack;
   return permanent;
  },
  incoming=raw(arrivalZone==='PLAY'?permanentBoardUnit(arrived):arrived,'HAND'),
  working={...ctx,globalInfo:hero.globalInfo,undeadPlayerBonus:hero.undeadPlayerBonus??ctx.undeadPlayerBonus,
   board:board.filter(e=>e.entityId!==arrived.entityId).map(e=>raw(e,'PLAY')),
   hand:hero.hand.filter(e=>e.entityId!==arrived.entityId).map(e=>raw(e,'HAND'))},
  eligible=[...working.board,...working.hand].filter(e=>e.cardId===incoming.cardId&&copyEligibility(e,cards).eligible),
  mixed=mixedElementalAcquisition(incoming,working,cards);
 const observedMerge=observedArrival?.merge;
 if(observedMerge?.mixed){
  if(!mixed)return fail('OBSERVED_MIXED_TRIPLE_CONSTITUENTS_UNBOUND');
  const {golden,ownedIds}=observedMerge,all=working.board.concat(working.hand),actual=all.filter(e=>ownedIds.includes(e.id)),
   normalId=frozenForms[golden.cardId].identity.normalId;
  if(actual.length!==ownedIds.length||!mixedCandidateSubsets(working,mixed,cards).some(({subset,normalCardId})=>
   normalCardId===normalId&&subset.length===actual.length&&subset.every(e=>ownedIds.includes(e.id))))
   return fail('OBSERVED_MIXED_TRIPLE_CONSTITUENTS_UNBOUND');
  const native=api.utils.buildSingleBoardEntity(golden.cardId,hero,board,cards,true,gameState.sharedState.currentEntityId++,false,
   gameState.cardsData,gameState.sharedState);
  // This body exists only inside receipt replay. Its observed identity and
  // occupied hand slot drive later callbacks; no forecast inherits its stats.
  Object.assign(native,{attack:golden.tags.ATK,health:golden.tags.HEALTH,maxAttack:golden.tags.ATK,maxHealth:golden.tags.HEALTH,
   recruitReceiptEntityId:golden.id});
  settleNativeHeldMerge({board,hero,gameState,api,native,consumed:new Set([...ownedIds,arrived.entityId]),dispatch:true});
  return {status:'modeled'};
 }
 if(mixed&&!observedMerge)return fail(mixed.reason);
 const needed=requiredCopies(ctx,incoming,cards)-1;
 if(!copyEligibility(incoming,cards).eligible||eligible.length<needed)
  return observedMerge?fail('OBSERVED_TRIPLE_CONSTITUENTS_UNBOUND'):{status:'not-triple'};
 if(observedArrival&&!observedMerge)return fail('OBSERVED_TRIPLE_MERGE_UNBOUND');
 const copies=copyPicker&&eligible.length>needed?copyPicker(chooseSubsets(eligible,needed)):eligible;
 const observedSelfCounters=_reqGlobalInfoState().select(ctx)||{},selfCounterKnowledge={...observedSelfCounters};
 for(const key of [historyScaling.handCounterKey(incoming.cardId),'ElementalAttackBuff','ElementalHealthBuff'])
  if(validStat(observedSelfCounters[key])&&validStat(hero.globalInfo[key]))selfCounterKnowledge[key]=hero.globalInfo[key];
 const normal=card(cards,incoming.cardId),
  golden=card(cards,acquisition?.expected.goldenCardId??normal.battlegroundsPremiumDbfId),
  historySelf=historySelfMerge(incoming,copies,working,normal,golden,cards,
   {selfCounterKnowledge,...(acquisition?{incomingHistorySelfApplied:false}:{})});
 // The same known-input boundary applies before native strip as in preview;
 // Frostling's unbound Elemental aura must not enter its strict native hook.
 if(historySelf?.reason)return fail(historySelf.reason);
 // Board totals contain live auras. Strip those through the SDK before
 // carrying permanent gains into the golden hand body; each removed provider
 // then leaves the actual projected board through its native despawn hook.
 const permanentAttacks=new Map(),permanentHealth=new Map(),permanentKeywords=new Map();
 if(arrivalZone==='PLAY'){
  // The incoming body was stripped above, just like the owned board copies.
  permanentAttacks.set(incoming.id,incoming.tags.ATK);
  permanentHealth.set(incoming.id,incoming.tags.HEALTH);
 }
 for(const copy of copies.filter(e=>e.tags.ZONE==='PLAY')){
  const permanent=permanentBoardUnit(board.find(e=>e.entityId===copy.id));
  permanentAttacks.set(copy.id,permanent.attack);
  permanentHealth.set(copy.id,permanent.health);
  permanentKeywords.set(copy.id,raw(permanent,'PLAY').tags);
 }
 const f=acquisition?tripleForecast(incoming,copies,working,card(cards,incoming.cardId),card(cards,acquisition.expected.goldenCardId),cards,null,
  {permanentAttacks,permanentHealth,permanentKeywords,selfCounterKnowledge,incomingHistorySelfApplied:false,
   scoutPurchaseTier:acquisition.expected.scoutDiscoverTier??null})
  :forecastGeneratedTriple(incoming.cardId,working,cards,{scope:generationScope,
   sourceEntityId:source.entityId,sourceCardId:source.cardId,owner:ctx.playerId,incoming,
   ...(combatArrival?{combatArrival}:{})},{permanentAttacks,permanentHealth,permanentKeywords,selfCounterKnowledge,
    ...(copyPicker?{selectedOwnedIds:copies.map(e=>e.id)}:{})});
 // The native recruit summon already proved the copy set and hand space.
 // An unavailable additive Undead layer changes stats, not where the copies end up.
 if(generationScope==='native-recruit-death-board-arrival'&&!observedArrival&&f.status==='unsupported'
  &&['UNDEAD_PLAYER_BONUS_UNOBSERVED','UNDEAD_PLAYER_HEALTH_BONUS_UNOBSERVED'].includes(f.reasons[0])){
  const native=api.utils.buildSingleBoardEntity(golden.id,hero,board,cards,true,gameState.sharedState.currentEntityId++,false,
   gameState.cardsData,gameState.sharedState);
  native.recruitMergeStatsUnobserved=true;
  settleNativeHeldMerge({board,hero,gameState,api,native,
   consumed:new Set([...copies.map(e=>e.id),arrived.entityId]),dispatch:false});
  return {...f,status:'observation-boundary'};
 }
 if(f.status!=='modeled')return f;
 if(observedMerge&&(f.golden.cardId!==observedMerge.golden.cardId||f.expected.owned.length!==observedMerge.ownedIds.length
  ||f.expected.owned.some(e=>!observedMerge.ownedIds.includes(e.id))))return fail('OBSERVED_TRIPLE_CONSTITUENTS_UNBOUND');
 // Purchase legality and receipt identities refer to the original observed
 // offers/copies. Only its conditional result uses the post-purchase state.
 if(acquisition)f.expected={...acquisition.expected,goldenStats:f.expected.goldenStats,keywords:f.expected.keywords};
 const consumed=new Set([...f.expected.owned.map(e=>e.id),arrived.entityId]),
  native=api.utils.buildSingleBoardEntity(f.golden.cardId,hero,board,cards,true,gameState.sharedState.currentEntityId++,false,
   gameState.cardsData,gameState.sharedState);
 Object.assign(native,{attack:f.golden.tags.ATK,health:f.golden.tags.HEALTH,maxAttack:f.golden.tags.ATK,
  maxHealth:f.golden.tags.HEALTH,enchantments:structuredClone(f.golden.enchantments),magneticAttachments:structuredClone(f.golden.magneticAttachments),
  ...(arrived.recruitDeathGenerationSource?{recruitDeathGenerationSource:{...arrived.recruitDeathGenerationSource}}:{}),
  currentUndeadPlayerBonus:structuredClone(f.golden.currentUndeadPlayerBonus),
  currentMergedFormOrigin:{...structuredClone(f.golden.currentMergedFormOrigin),entityId:native.entityId},
  ...(f.golden.currentEternalKnightPlayerBonus?{currentEternalKnightPlayerBonus:structuredClone(f.golden.currentEternalKnightPlayerBonus)}:{}),
  ...(f.golden.currentHistorySelfScalingCreationParameters?{
   currentHistorySelfScalingCreationParameters:structuredClone(f.golden.currentHistorySelfScalingCreationParameters),
   ...Object.fromEntries(historyScriptSlots(f.golden.currentHistorySelfScalingCreationParameters).map((value,i)=>['scriptDataNum'+(i+1),value]))}:{}),
  ...(f.golden.currentHistorySelfScalingLayer?{currentHistorySelfScalingLayer:{...structuredClone(f.golden.currentHistorySelfScalingLayer),entityId:native.entityId}}:{}),
  ...(f.golden.currentFleshlingCreationParameters?{currentFleshlingCreationParameters:structuredClone(f.golden.currentFleshlingCreationParameters)}:{}),
  premium:f.golden.tags.PREMIUM===1,
  ...(observedMerge?{recruitReceiptEntityId:observedMerge.golden.id}:{}),
  ...Object.fromEntries(Object.entries(f.golden.tags).filter(([key])=>/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(key))
   .map(([key,value])=>['scriptDataNum'+key.slice(-1),value])),
  ...(f.golden.cardId==='BG24_715_G'?{scriptDataNum1:f.golden.scriptDataNum1}:{}),
  recruitMergeProjection:{expected:f.expected,retainedLayers:f.retainedLayers,capacity:f.capacity,reward:f.reward,
   currentMergedFormOrigin:structuredClone(f.golden.currentMergedFormOrigin),
   ...(f.golden.currentHistorySelfScalingCreationParameters?{currentHistorySelfScalingCreationParameters:structuredClone(f.golden.currentHistorySelfScalingCreationParameters)}:{}),
   ...(f.golden.currentHistorySelfScalingLayer?{currentHistorySelfScalingLayer:structuredClone(f.golden.currentHistorySelfScalingLayer)}:{}),
   ...(f.golden.currentFleshlingCreationParameters?{currentFleshlingCreationParameters:structuredClone(f.golden.currentFleshlingCreationParameters)}:{}),
   ...(f.healthConditional?{healthConditional:f.healthConditional}:{})},
  ...Object.fromEntries(Object.entries(names).map(([tag,key])=>[key,!!f.golden.tags[tag]]))});
 // Ordinary purchases dispatch their surviving golden arrival through the
 // shared resource-growth stage, after this merge. Rally owns that dispatch.
 settleNativeHeldMerge({board,hero,gameState,api,native,consumed,dispatch:!acquisition});
 gameState.recruitGeneratedMerges=[...(gameState.recruitGeneratedMerges||[]),f.expected];
 return f;
}
function settleNativeHeldMerge({board,hero,gameState,api,native,consumed,dispatch}){
 for(let i=board.length-1;i>=0;i--)if(consumed.has(board[i].entityId))
  api.auraRemoval.removeMinionFromBoard(board,hero,i,gameState);
 for(const entity of board){entity.maxHealth=entity.health;entity.maxAttack=entity.attack;}
 hero.hand=hero.hand.filter(e=>!consumed.has(e.entityId));hero.hand.push(native);
 if(dispatch)api.handArrival(hero,native,board,gameState);
}
function decorateTripleCandidate(base, { ctx, cards, legacyTripleUtility = 0 } = {}) {
  if (base.tripleModelVersion === VERSION) return base;
  const action = base.action;
  if (action?.kind === 'buy' || action?.tavernStealExpected) {
    const source = ctx.shop.find(e => action.tavernStealExpected
      ? e.id === action.tavernStealExpected.targetEntityId && e.cardId === action.tavernStealExpected.targetCardId
      : e.id === action.entityId && e.cardId === action.cardId);
    if (!source) return base;
    const copy = copyAcquisition(source, ctx, cards);
    // Same shared mixed judgment as projectNativeHeldMerge: check every source
    // the same way, before the ordinary copy path, regardless of whether
    // ordinary copies complete. A mixed possibility stays an observation
    // boundary either way; do not treat it as a known ordinary triple or
    // assume which competing combination the client consumes. No golden body,
    // reward or extra capacity is manufactured; a source without wildcards
    // still follows the unchanged ordinary triple path.
    const mixed = mixedElementalAcquisition(source, ctx, cards);
    if (!copy.completes && !mixed) return base;
    const liveMixedAt = node => {
      const s = node.shop?.find(e => e.id === source.id);
      return s ? mixedElementalAcquisition(s, { ...ctx, ...node }, cards) : null;
    };
    const bindMixedExpected = node => {
      const s = node.shop?.find(e => e.id === source.id && e.cardId === source.cardId);
      return mixedAcquisitionExpected(s, { ...ctx, ...node }, cards);
    };
    const contextFor = node => ({ ...ctx, ...node,
      playerId: node.playerId ?? ctx.playerId, botPlayerId: node.botPlayerId ?? ctx.botPlayerId,
      boardMax: node.boardMax ?? ctx.boardMax, handMax: node.handMax ?? ctx.handMax,
      tier: node.tier ?? ctx.tier, game: node.game ?? ctx.game,
      maxTavernTier: node.maxTavernTier ?? ctx.maxTavernTier, heroCardId: node.heroCardId ?? ctx.heroCardId });
    const forecast = node => forecastTripleAcquisition(node.shop.find(e => e.id === source.id), contextFor(node), cards);
    // The client first acquires the incoming copy, then checks the merge.
    const canAcquire = node => !node.flags?.tripleObservationRequired
      && node.hand.length < (node.handMax ?? ctx.handMax ?? 10)
      && (!base.validate || base.validate(node));
    const initial = mixed ? fail(mixed.reason) : forecastTripleAcquisition(source, ctx, cards);
    if (initial.status !== 'modeled') return { ...base,
      tripleModelVersion: VERSION, tripleModelStatus: 'UNKNOWN', tripleUnknownReasons: initial.reasons,
      addHand: undefined, utility: (base.utility || 0) - legacyTripleUtility,
      terminal: true, satisfiesSale: false, modelBoundary: base.modelBoundary ?? BOUNDARY,
      validate: node => canAcquire(node) && (!mixed || !!liveMixedAt(node)),
      ...(mixed && action?.tavernStealExpected ? {
        action: { ...action, mixedTripleExpected: bindMixedExpected(ctx) },
        actionForState: node => {
          const bound = bindMixedExpected(node), a = base.actionForState ? base.actionForState(node) : action;
          return a && bound ? { ...a, mixedTripleExpected: bound } : null;
        }
      } : initial.expected ? {
        // The merge identity is bound even when its stat projection isn't.
        // A transient purchased copy may enter hand before the golden exists.
        action: { ...action, tripleExpected: initial.expected },
        actionForState: node => {
          const bound = forecast(node).expected, a = base.actionForState ? base.actionForState(node) : action;
          return a && bound ? { ...a, tripleExpected: bound } : null;
        }
      } : {}),
      apply: (draft, node) => {
        const liveMixed = mixed ? liveMixedAt(node) : null;
        if (mixed && !liveMixed) return false;
        if (base.apply && base.apply(draft, node) === false) return false;
        draft.flags = { ...draft.flags, tripleObservationRequired: {
          sourceId: source.id, status: 'UNKNOWN', reasons: initial.reasons,
          ...(liveMixed ? { mixed: {
            sourceCardId: liveMixed.sourceCardId,
            eligibleIds: [...liveMixed.eligibleIds],
            requiredCopies: liveMixed.requiredCopies,
            round: node.round ?? ctx.round ?? (Number.isFinite(node.turn ?? ctx.turn) ? Math.ceil((node.turn ?? ctx.turn) / 2) : null),
            tier: node.tier ?? ctx.tier ?? null,
            maxTavernTier: node.maxTavernTier ?? node.game?.maxTavernTier ?? ctx.maxTavernTier ?? ctx.game?.maxTavernTier ?? null,
            boardMax: node.boardMax ?? ctx.boardMax ?? 7,
            handMax: node.handMax ?? ctx.handMax ?? 10,
            heroCardId: node.heroCardId ?? ctx.heroCardId ?? null
          } } : {}) } };
      } };
    return { ...base, tripleModelVersion: VERSION, addHand: undefined, terminal: true, satisfiesSale: true,
      utility: (base.utility || 0) - legacyTripleUtility, modelBoundary: BOUNDARY,
      action: { ...action, tripleExpected: initial.expected },
      actionForState: node => {
        const f = forecast(node), a = base.actionForState ? base.actionForState(node) : action;
        return a && f.status === 'modeled' ? { ...a, tripleExpected: f.expected } : null;
      },
      validate: node => canAcquire(node) && forecast(node).status === 'modeled',
      apply: (draft, node) => {
        let f = forecast(node); if (f.status !== 'modeled') return false;
        if(!draft.hand.some(e=>e.id===source.id)){
          const current=node.shop.find(e=>e.id===source.id);
          // The raw purchase primary needs its real incoming body before the
          // existing merge consumes it. This temporary projection supplies no
          // input identity, and disappears into the same golden preview below.
          const incoming={...current,tags:{...current.tags,CONTROLLER:ctx.playerId,
            ZONE:'HAND',ZONE_POSITION:draft.hand.length+1}},
            layer=_reqUndeadPlayerBonus().layerFor(incoming,contextFor(draft),id=>card(cards,id));
          if(layer.status!=='known'||!_reqUndeadPlayerBonus().knownHealth(layer)){
            if(base.apply&&base.apply(draft,node)===false)return false;
            draft.flags={...draft.flags,tripleObservationRequired:{sourceId:source.id,status:'UNKNOWN',reasons:[layer.reason||'TRIPLE_UNDEAD_HEALTH_LAYER_UNKNOWN']}};
            return;
          }
          const included=_reqUndeadPlayerBonus().observedShopLayer(current,contextFor(node),layer,id=>card(cards,id));
          incoming.tags.ATK+=layer.attack-(included?.attack??0);
          incoming.tags.HEALTH+=layer.health-(included?.health??0)-_reqWeaverPlayGrowth().ashenPurchaseHealthLoss(current,contextFor(node));
          incoming.currentUndeadPlayerBonus={schemaVersion:1,status:'bound',attack:layer.attack,health:layer.health,scope:'current-own-player-aura'};
          draft.hand=[...draft.hand,incoming];
        }
        if (base.apply && base.apply(draft, node) === false) return false;
        const observedExpected=f.expected;
        // The purchase projection changes the incoming copy's owner and zone.
        // Keep the tier read from its current pre-purchase observation.
        f=tripleForecast(draft.hand.find(e=>e.id===source.id),
          observedExpected.owned.map(e=>[...draft.board,...draft.hand].find(n=>n.id===e.id)),
          {...contextFor(draft)},card(cards,source.cardId),card(cards,observedExpected.goldenCardId),cards,null,
          {incomingHistorySelfApplied:false,scoutPurchaseTier:observedExpected.scoutDiscoverTier??null});
        if(f.status!=='modeled'){
          draft.hand=draft.hand.filter(e=>e.id!==source.id);
          draft.flags={...draft.flags,tripleObservationRequired:{sourceId:source.id,status:'UNKNOWN',reasons:f.reasons}};
          return;
        }
        f.expected={...observedExpected,goldenStats:f.expected.goldenStats,keywords:f.expected.keywords};
        const native=require('./sdk-end-turn').project(draft,source,{cards,primaryTriple:{acquisition:f,incomingId:source.id}});
        if(native.status==='modeled')f=native.tripleProjection;
        const ids = new Set(f.expected.owned.map(e => e.id));
        // Unknown purchase callbacks must remain an observation boundary;
        // never overwrite their effects on unrelated bodies or resources.
        draft.board = draft.board.filter(e => !ids.has(e.id)).map((e, i) => ({ ...e, tags: { ...e.tags, ZONE_POSITION: i + 1 } }));
        draft.hand = [...draft.hand.filter(e => !ids.has(e.id) && e.id !== source.id&&e.id!==f.golden.id), structuredClone(f.golden)];
        if(native.status!=='modeled')applyMergedLayers(draft,f);
        draft.flags = { ...draft.flags, tripleObservationRequired: { sourceId: source.id },
          ...(native.status!=='modeled'?{tripleAuraProjectionUnmodeled:native.reason??native.status}:{}),
          tripleRewardProjection: { stage: 'acquisition', goldenId: f.golden.id,
            expected: structuredClone(f.expected), reward: f.reward, capacity: f.capacity,
            round: ctx.round, boundary: BOUNDARY } };
      } };
  }
  if (action?.kind !== 'play' || (!base.addBoard && !action.magneticExpected)) return base;
  const held = ctx.hand.find(e => e.id === action.entityId && e.cardId === action.cardId);
  if (!held || copyEligibility(held, cards).golden !== true) return base;
  const reward = earnedGoldenReward(held, ctx, cards);
  if (!reward.handSlots) return base;
  const expected = { schemaVersion: VERSION, stage: 'golden-play', boundary: BOUNDARY,
    playerId: ctx.playerId, source: sig(held), reward };
  const bindExpected = node => {
    const currentReward = earnedGoldenReward(held, { ...ctx, ...node }, cards);
    return !node.flags?.tripleObservationRequired && currentReward.handSlots
      && same(node.hand.find(e => e.id === held.id), expected.source)
      ? { ...expected, reward: currentReward } : null;
  };
  return { ...base, tripleModelVersion: VERSION, terminal: true, terminalForState: () => true, modelBoundary: base.modelBoundary ?? BOUNDARY,
    action: { ...action, tripleExpected: expected },
    actionForState: node => {
      const bound = bindExpected(node); if (!bound) return null;
      const a = base.actionForState ? base.actionForState(node) : action;
      return a ? { ...a, tripleExpected: bound } : null;
    },
    validate: node => !!bindExpected(node) && (!base.validate || base.validate(node)),
    apply: (draft, node) => {
      const bound = bindExpected(node); if (!bound) return false;
      const result = base.apply?.(draft, node);
      if (result === false || result?.status && result.status !== 'modeled') return result;
      draft.flags = { ...draft.flags, tripleObservationRequired: { sourceId: held.id },
        tripleRewardProjection: { stage: 'golden-play', goldenId:held.id, reward: bound.reward, round: ctx.round, boundary: BOUNDARY,
          capacity: { boardSlotsReleased: 0, handBeforePlay: node.hand.length, handMax: node.handMax ?? ctx.handMax } } };
    } };
}
const total = value => typeof value === 'number' ? value : value?.total;
// Same slot prior used by the legacy board plan. Callers with another slot
// model pass that exact function; rewards reserve capacity, not phantom cards.
const defaultSlotValue = (n, { handMax, round }) => round >= 5 ? .15 * Math.min(3, Math.max(0, handMax - n)) : 0;
function conditionalRewardSlotCost(handBefore, handSlots, context) {
 return defaultSlotValue(handBefore,context)-defaultSlotValue(handBefore+handSlots,context);
}
function deploymentPreview(node,{cards=node.cards??node.brain?.cards,projection=null,forecastBudget=null}={}){
 // Explicit joint previews choose their own feasible subset/order. A route
 // valuation must not silently deploy the unselected legacy last golden.
 if(!projection&&(node.flags?.conditionalTripleDeployment||node.flags?.tripleRewardProjections?.length>1))return null;
 const p=projection??node.flags?.tripleRewardProjection;
 if(p?.stage!=='acquisition')return null;
 const gold=node.hand.find(e=>e.id===p.goldenId&&e.projectionOnly===true);
 if(!gold||node.board.length>=(node.boardMax??p.capacity.boardMax))return null;
 const tribal=require('./tribal-battlecry'),cardFor=id=>card(cards,id),
  action={kind:'play',entityId:gold.id,cardId:gold.cardId,position:node.board.length,forecastOnly:true};
 let preview;
 // Only compare a bound untargeted native primary. The synthetic entity
 // stays inside valuation; actual deployment waits for the merge receipt.
 if(cards?.getCard&&tribal.constantNativeIds.has(gold.cardId)&&!tribal.targetNativeIds.has(gold.cardId)
  &&!tribal.fullWorldIds.has(gold.cardId)){
  const forecast=tribal.forecastTribalBattlecry(node,gold,cardFor,{cards});
  if(forecast.status==='known'){
   const step=require('./effect-transition').applyCandidateTransition(node,{
    action:{...action,tribalBattlecryExpected:{...forecast,sourceCardId:gold.cardId}},
    addBoard:gold,handEntity:gold.id,cost:0,utility:0,
    apply:(draft,parent)=>tribal.applyTribalBattlecry(draft,parent,gold,cardFor,{cards,forecast})
   },{strict:true,cards,boardMax:node.boardMax??p.capacity.boardMax,handMax:node.handMax??p.capacity.handMax,forecastBudget});
   if(step.status==='known')preview=step.nextState;
  }
 }
 if(!preview){
  preview={...node,board:[...node.board,{...gold,tags:{...gold.tags,ZONE:'PLAY',ZONE_POSITION:node.board.length+1}}],
   hand:node.hand.filter(e=>e!==gold)};
  const weaver=_reqWeaverPlayGrowth(),trigger=weaver.inspect(node,{action},cards);
  if(trigger.status!=='not-applicable'){
   if(!trigger.payment)return null;
   // Keep this conditional payment apart from the observed purchase state.
   for(const key of ['board','hand','shop','trinkets','questEntities','questRewardEntities','globalInfo','deity'])
    if(preview[key]!=null)preview[key]=structuredClone(preview[key]);
   if(weaver.apply(preview,trigger,{cards})!==true)return null;
  }
 }
 preview.flags={...preview.flags,conditionalTripleDeployment:true,
  conditionalTripleProjections:[...(node.flags?.conditionalTripleProjections||[]),p]};
 const mallet=require('./end-turn-trinket'),
  growth=mallet.inspectGoldenPlay(node,gold,{cards,projected:true});
 if(growth.status==='known')mallet.applyGoldenPlay(preview,growth.sources);
 return preview;
}
function deploymentBinding(node){
 const selected=node.flags?.conditionalTripleProjections;
 if(selected?.length){const binders=selected.map(p=>({expected:p.expected,goldenId:p.goldenId,
   recipients:node.board.filter(e=>e.projectionOnly&&e.id===p.goldenId)}));
  return binders.length===1?binders[0]:{projections:binders};
 }
 const p=node.flags?.tripleRewardProjection;
 return p?.stage==='acquisition'&&node.board.some(e=>e.projectionOnly&&e.id===p.goldenId)
  ?{expected:p.expected,goldenId:p.goldenId,recipients:node.board.filter(e=>e.projectionOnly&&e.id===p.goldenId)}:null;
}
function addTripleValue(value,adjustment,details,foundationAdjustment=adjustment){
 const result=typeof value==='number'?{total:value}:{...value};
 result.total+=adjustment;result.triple=details;result.components={...result.components,tripleOption:adjustment};
 if(result.foundationValuation)result.foundationValuation={...result.foundationValuation,
  total:result.foundationValuation.total+foundationAdjustment,
  components:[...(result.foundationValuation.components||[]),{component:'triple-option',value:foundationAdjustment,
   actualOrPotential:'potential',timing:'future',evidence:'conditional-not-observed',source:'triple-reward/v1'}]};
 return result;
}
function deploymentLifeCost(before,after,round){
 const damage=before.health-after.health;
 return damage>0?damage*require('./health-cost').lifeValue({round,health:before.health}):0;
}
function acquisitionBodyDeployed(node,projection){
 // Inspect this typed acquisition against the body already in the node;
 // this view neither deploys a held body nor changes reward observation.
 const binding=deploymentBinding({...node,flags:{tripleRewardProjection:projection}});
 return !!binding?.recipients.some(e=>e.cardId===projection.expected.goldenCardId);
}
function jointTripleValue(node,value,evaluate,projections,{cards,handSlotValue,ownedRewards,forecastBudget}){
 const base=total(value),acquisitions=projections.filter(p=>p.stage==='acquisition'),
  deployed=acquisitions.filter(p=>acquisitionBodyDeployed(node,p)),
  ps=acquisitions.filter(p=>!deployed.includes(p)&&node.hand.some(e=>e.id===p.goldenId&&e.projectionOnly===true)),
  rewardSlots=p=>p.rewardValueOwner==='known-spell-payout'?p.jointArrivalCount:p.reward.handSlots||0,
  fixedSlots=deployed.reduce((n,p)=>n+rewardSlots(p),0),
  fixedReward=deployed.reduce((n,p)=>n+(p.rewardValueOwner==='known-spell-payout'?0:p.reward.optionValue),0),
  fixedContext=deployed.length?{handMax:node.handMax??deployed[0].capacity.handMax,round:deployed[0].round}:null,
  fixedCost=deployed.length?Math.max(0,handSlotValue(node.hand.length,fixedContext)-handSlotValue(node.hand.length+fixedSlots,fixedContext)):0,
  fixedIds=deployed.map(p=>p.goldenId),
  empty={scope:'joint-conditional-golden-deployment-and-reward-options',deploymentGain:0,rewardOptionValue:0,rewardSlotCost:0,
   reservedRewardSlots:0,rewardObserved:false,deploymentIds:[],boundary:BOUNDARY,executionAuthority:false};
 let best={adjustment:fixedReward-fixedCost,details:deployed.length?{...empty,rewardOptionValue:fixedReward,rewardSlotCost:fixedCost,
  reservedRewardSlots:fixedSlots,deploymentIds:fixedIds,capacity:{boardMax:node.boardMax,boardAfter:node.board.length,
   handMax:fixedContext.handMax,handAfter:node.hand.length,rewardSlotsReserved:fixedSlots}}:empty},
  frontier=[{state:node,remaining:ps,selected:fixedIds,reward:fixedReward,slots:fixedSlots,lifeCost:0}];
 // Current stock acquisition yields at most two triples. These are prefixes
 // of the existing deployment preview, not executable candidate actions.
 for(let depth=0;depth<ps.length&&frontier.length;depth++){
  const next=[];
  for(const entry of frontier)for(const p of entry.remaining){
   const preview=deploymentPreview(entry.state,{cards,projection:p,forecastBudget});if(!preview)continue;
   const v=total(evaluate(preview));if(!Number.isFinite(v))continue;
   const slots=entry.slots+rewardSlots(p),reward=entry.reward+(p.rewardValueOwner==='known-spell-payout'?0:p.reward.optionValue),
    slotContext={handMax:node.handMax??p.capacity.handMax,round:p.round};
   if(preview.hand.length+slots>slotContext.handMax)continue;
   const cost=Math.max(0,handSlotValue(preview.hand.length,slotContext)-handSlotValue(preview.hand.length+slots,slotContext)),
    lifeCost=entry.lifeCost+deploymentLifeCost(entry.state,preview,p.round),
    deploymentGain=v-base-cost-lifeCost,adjustment=deploymentGain+reward,selected=[...entry.selected,p.goldenId];
   if(adjustment>best.adjustment)best={adjustment,details:{...empty,deploymentGain,rewardOptionValue:reward,rewardSlotCost:cost,deploymentLifeCost:lifeCost,
    reservedRewardSlots:slots,deploymentIds:selected,capacity:{boardMax:node.boardMax,boardAfter:preview.board.length,
     handMax:slotContext.handMax,handAfter:preview.hand.length,rewardSlotsReserved:slots}}};
   next.push({state:preview,remaining:entry.remaining.filter(other=>other!==p),selected,reward,slots,lifeCost});
  }
  frontier=next;
 }
 return addTripleValue(value,best.adjustment+ownedRewards.total,{...best.details,ownedEarnedRewards:ownedRewards});
}
function heldRefillPreviews(node,p,{cards,heldDeployments,remainingMs,goldenDurationMs,forecastBudget}){
 if(node.board.length+2>node.boardMax||!Number.isFinite(remainingMs)||!Number.isFinite(goldenDurationMs))return [];
 const out=[],parent={...node,steps:node.steps??[]};
 for(const c of heldDeployments||[]){
  const held=node.hand.find(e=>e.id===c.handEntity&&e.id!==p.goldenId&&!e.projectionOnly);
  if(!held||c.validate&&!c.validate(parent))continue;
  const action=c.actionForState?c.actionForState(parent):c.action;
  if(!action||action.target!=null||action.subOptions?.length||action.magneticOnly)continue;
  const duration=c.durationForAction?c.durationForAction(action):c.durationMs;
  if(!Number.isFinite(duration)||(node.forecastElapsedMs??0)+duration+goldenDurationMs>remainingMs)continue;
  const step=require('./effect-transition').applyCandidateTransition(parent,{...c,action},{strict:true,cards,forecastBudget});
  // One deterministic Weaver payment can settle before a fresh golden play.
  // Keep every other observation frontier, including undisplayed discoveries.
  if(step.status!=='known'&&!(step.status==='observation_boundary'&&step.reasons?.length===1
    &&step.reasons[0]==='DEMON_GROWTH_REQUIRES_CLIENT_RECEIPT'&&step.nextState?.flags?.weaverPlayGrowthObservationRequired?.payment))continue;
  if(step.nextState.board.length!==node.board.length+1)continue;
  const preview=deploymentPreview(step.nextState,{cards,forecastBudget});
  if(preview)out.push({preview,heldEntityId:held.id,lifeCost:deploymentLifeCost(parent,step.nextState,p.round)
    +deploymentLifeCost(step.nextState,preview,p.round)});
 }
 return out;
}
function heldConsumePreviews(node,preview,p,{brain,remainingMs,goldenDurationMs,forecastBudget}){
 if(!brain||!Number.isFinite(remainingMs)||!Number.isFinite(goldenDurationMs))return [];
 const consume=require('./sanity-consume'),{physicalPlayMs}=require('./bounty-repeat'),
  elapsed=(node.forecastElapsedMs??0)+goldenDurationMs,
  castMs=brain.bestEffortActionDuration({kind:'play',target:p.goldenId});
 if(elapsed+castMs>remainingMs)return [];
 const held=new Set(node.hand.filter(e=>!e.projectionOnly&&Object.hasOwn(consume.SPELLS,e.cardId)).map(e=>e.id));
 if(!held.size)return [];
 const owned=new Set(preview.hand.map(e=>e.id)),out=[];
 for(const source of preview.hand.filter(e=>held.has(e.id))){
  const result=consume.preview(preview,source,p.goldenId,brain,forecastBudget);
  if(!result?.guaranteed)continue;
  const casts=result.expected.castCount??1,
    endMs=elapsed+(casts>1?physicalPlayMs(casts,castMs):castMs);
  if(endMs>remainingMs)continue;
  const draft=result.guaranteed.draft;
  out.push({preview:{...draft,forecastElapsedMs:endMs,hand:draft.hand.filter(e=>e.id!==source.id&&owned.has(e.id))},
    sourceEntityId:source.id,cardId:source.cardId,targetId:p.goldenId,
    minimumGain:{attack:result.guaranteed.attack,health:result.guaranteed.health},
    casts,scope:'conditional after golden deployment; fresh receipts required'});
 }
 return out;
}
function mixedCandidateSubsets(node, mixedInfo, cards) {
  const need = (mixedInfo?.requiredCopies ?? 3) - 1;
  if (!Number.isSafeInteger(need) || need < 1) return [];
  const allowed = new Set(mixedInfo.eligibleIds || []),
    pool = [...(node.board || []), ...(node.hand || [])].filter(e => allowed.has(e.id) && copyEligibility(e, cards).eligible),
    wild = pool.filter(e => e.cardId === WILDCARD && definitionWildcard(card(cards, e.cardId))),
    raw = [];
  if (mixedInfo.sourceCardId === WILDCARD) {
    const groups = new Map();
    for (const e of pool) if (e.cardId !== WILDCARD && elementalDefinition(e.cardId)) {
      if (!groups.has(e.cardId)) groups.set(e.cardId, []);
      groups.get(e.cardId).push(e);
    }
    for (const [cid, group] of groups.entries()) {
      if (group.length + wild.length < need) continue;
      for (const subset of chooseSubsets([...group, ...wild], need)) {
        if (subset.some(e => e.cardId === cid)) raw.push({ subset, normalCardId: cid });
      }
    }
    if (wild.length >= need) {
      for (const subset of chooseSubsets(wild, need)) raw.push({ subset, normalCardId: WILDCARD });
    }
  } else {
    const normal = pool.filter(e => e.cardId === mixedInfo.sourceCardId);
    if (wild.length && normal.length + wild.length >= need) {
      for (const subset of chooseSubsets([...normal, ...wild], need)) raw.push({ subset, normalCardId: mixedInfo.sourceCardId });
    }
  }
  const seen = new Set(), out = [];
  for (const entry of raw) {
    const k = entry.normalCardId + ':' + entry.subset.map(e => e.id).sort((a, b) => a - b).join(',');
    if (seen.has(k)) continue;
    seen.add(k); out.push(entry);
  }
  return out;
}
function evaluateMixedTripleState(node, result, evaluate, mixedInfo, { handSlotValue = defaultSlotValue, cards, remainingMs, goldenDurationMs, ownedRewards }) {
  const subsets = mixedCandidateSubsets(node, mixedInfo, cards);
  if (!subsets.length) {
    return ownedRewards.total
      ? addTripleValue(result, ownedRewards.total, { scope: 'current-owned-earned-golden-reward-options', ownedEarnedRewards: ownedRewards })
      : result;
  }
  const baseTotal = total(result), baseFoundation = result.foundationValuation?.total ?? null,
    boardMax = node.boardMax ?? mixedInfo.boardMax ?? 7,
    handMax = node.handMax ?? mixedInfo.handMax ?? 10,
    round = node.round ?? mixedInfo.round ?? (Number.isFinite(node.turn) ? Math.ceil(node.turn / 2) : 1),
    rewardCtx = {
      ...node,
      tier: node.tier ?? mixedInfo.tier,
      maxTavernTier: node.maxTavernTier ?? node.game?.maxTavernTier ?? mixedInfo.maxTavernTier,
      heroCardId: node.heroCardId ?? mixedInfo.heroCardId,
      boardMax, handMax, round
    },
    slotContext = { handMax, round },
    anon = require('./anonymous-minion-value'),
    facts = _modDataCardCatalog.records;
  let worstTotal = Infinity, worstFoundation = Infinity, worstDetail = null, allFoundation = Number.isFinite(baseFoundation);
  for (const { subset, normalCardId } of subsets) {
    const ids = new Set(subset.map(e => e.id)),
      boardWithout = (node.board || []).filter(e => !ids.has(e.id)).map((e, i) => e.tags ? { ...e, tags: { ...e.tags, ZONE_POSITION: i + 1 } } : e),
      handWithout = (node.hand || []).filter(e => !ids.has(e.id)),
      departed = evaluate({ ...node, board: boardWithout, hand: handWithout, flags: { ...node.flags, tripleObservationRequired: undefined } }),
      depTotal = total(departed);
    if (!Number.isFinite(depTotal)) return result;
    const depFoundation = departed?.foundationValuation?.total ?? null;
    if (!Number.isFinite(depFoundation)) allFoundation = false;
    const normalCard = card(cards, normalCardId),
      goldenCard = card(cards, normalCard?.battlegroundsPremiumDbfId),
      goldenId = goldenCard?.id ?? facts[normalCardId]?.identity?.goldenId ?? null,
      enchantments = subset.flatMap(e => e.enchantments || []),
      reward = goldenId
        ? rewardOption(goldenPlayReward({ cardId: goldenId, enchantments }, rewardCtx, cards), rewardCtx,
          typeof rewardCtx.heroCardId === 'string' && !!rewardCtx.heroCardId)
        : { optionValue: 0, handSlots: 0 },
      rewardSlots = reward.handSlots || 0,
      timeFits = !Number.isFinite(remainingMs) || (node.forecastElapsedMs ?? 0) + (Number.isFinite(goldenDurationMs) ? goldenDurationMs : 1200) + 600 <= remainingMs,
      canDeploy = boardWithout.length < boardMax && timeFits && handWithout.length + rewardSlots <= handMax,
      holdSlotCost = Math.max(0, handSlotValue(handWithout.length, slotContext) - handSlotValue(handWithout.length + 1, slotContext)),
      holdNet = anon.quantity(1) - holdSlotCost,
      deploySlotCost = rewardSlots ? Math.max(0, handSlotValue(handWithout.length, slotContext) - handSlotValue(handWithout.length + rewardSlots, slotContext)) : 0,
      deployNet = 0.45 + (reward.optionValue || 0) - deploySlotCost,
      priorGain = canDeploy ? Math.max(holdNet, deployNet) : holdNet,
      candidateTotal = depTotal + priorGain,
      candidateFoundation = Number.isFinite(depFoundation) ? depFoundation + priorGain : null;
    if (candidateTotal < worstTotal) {
      worstTotal = candidateTotal;
      worstDetail = {
        subsetIds: [...ids], normalCardId, goldenCardId: goldenId,
        boardAfterMerge: boardWithout.length, handAfterMerge: handWithout.length + 1,
        canDeploy, priorGain, departedDelta: depTotal - baseTotal
      };
    }
    if (candidateFoundation !== null && candidateFoundation < worstFoundation) worstFoundation = candidateFoundation;
  }
  const adjustment = worstTotal - baseTotal,
    foundationAdjustment = allFoundation ? worstFoundation - baseFoundation : adjustment;
  return addTripleValue(result, adjustment + ownedRewards.total, {
    scope: 'mixed-elemental-worst-subset-prior-lower-bound',
    subsetCount: subsets.length, worstSubset: worstDetail, boundary: BOUNDARY,
    rewardObserved: false, goldenStatsObserved: false, executionAuthority: false,
    ownedEarnedRewards: ownedRewards
  }, foundationAdjustment + ownedRewards.total);
}
function evaluateTripleState(node, evaluate, { handSlotValue = defaultSlotValue,cards,brain,heldDeployments,remainingMs,goldenDurationMs,forecastBudget,replacementEntityId } = {}) {
  const value = evaluate(node), p = node.flags?.tripleRewardProjection;
  if (!Number.isFinite(total(value))) return value;
  const ownedRewards=ownedGoldenRewardOptions(node,cards);
  if(node.flags?.tripleRewardProjections?.length>1)return jointTripleValue(node,value,evaluate,node.flags.tripleRewardProjections,{cards,handSlotValue,ownedRewards,forecastBudget});
  const result = typeof value === 'number' ? { total: value } : { ...value };
  result.components = { ...result.components, tripleOption: 0 };
  const mixedObs = !p && node.flags?.tripleObservationRequired?.status === 'UNKNOWN'
    && (node.flags.tripleObservationRequired.reasons || []).includes('MIXED_ELEMENTAL_TRIPLE_STATS_REQUIRES_OBSERVATION')
    ? node.flags.tripleObservationRequired.mixed : null;
  if (mixedObs) return evaluateMixedTripleState(node, result, evaluate, mixedObs, { handSlotValue, cards, remainingMs, goldenDurationMs, ownedRewards });
  if (!p) return ownedRewards.total?addTripleValue(result,ownedRewards.total,{scope:'current-owned-earned-golden-reward-options',ownedEarnedRewards:ownedRewards}):result;
  const slotContext = { handMax: node.handMax ?? p.capacity.handMax, round: p.round };
  const bounty=node.flags?.bountyPayoutObservationRequired?.expected;
  const sharedBountyReward=p.stage==='golden-play'&&bounty&&p.goldenId!=null&&bounty.sourceEntityId===p.goldenId?bounty.jointReward:null;
  const rewardSlots=sharedBountyReward?Math.max(...sharedBountyReward.outcomes.map(o=>o.rewardArrivals)):p.reward.handSlots;
  const deployed=acquisitionBodyDeployed(node,p),alreadyDeployed=p.stage==='golden-play'||deployed;
  let deploymentGain = 0, rewardSlotCost = 0, lifeCost = 0, refill = null, consumeFollowup = null, deployedState=null,
    canPlay = p.stage === 'golden-play'||deployed, replacement = null;
  if (p.stage === 'acquisition'&&!deployed) {
    const gold = node.hand.find(e => e.id === p.goldenId && e.projectionOnly === true);
    const boardMax = node.boardMax ?? p.capacity.boardMax;
    // Charge the actual body given up for the valuation only. The purchase
    // still ends at the merge receipt, before any decision to sell.
    if (node.board.length === boardMax && replacementEntityId != null)
      replacement = node.board.find(e => e.id === replacementEntityId) ?? null;
    const deployFrom = replacement ? { ...node, board: node.board.filter(e => e !== replacement) } : node;
    canPlay = !!gold && deployFrom.board.length < boardMax;
    if (canPlay) {
      const preview = deploymentPreview(deployFrom,{cards,forecastBudget});
      const v = preview ? total(evaluate(preview)) : NaN;
      if (!Number.isFinite(v)) canPlay = false;
      else {
        deployedState=preview;
        if (p.reward.handSlots) rewardSlotCost = Math.max(0, handSlotValue(preview.hand.length, slotContext) - handSlotValue(node.hand.length, slotContext));
        lifeCost = deploymentLifeCost(node, preview, p.round);
        deploymentGain = v - total(value) - rewardSlotCost - lifeCost;
        for(const option of heldRefillPreviews(deployFrom,p,{cards,heldDeployments,remainingMs,goldenDurationMs,forecastBudget})){
          const after=option.preview;
          if(after.hand.length+p.reward.handSlots>slotContext.handMax)continue;
          const slotCost=p.reward.handSlots?Math.max(0,handSlotValue(after.hand.length,slotContext)-handSlotValue(after.hand.length+p.reward.handSlots,slotContext)):0,
            gain=total(evaluate(after))-total(value)-slotCost-option.lifeCost;
          if(gain>deploymentGain){
            deploymentGain=gain;rewardSlotCost=slotCost;lifeCost=option.lifeCost;
            refill={heldEntityId:option.heldEntityId,goldenId:p.goldenId,boardSize:after.board.length,
              health:after.health,gold:after.gold,scope:'held-before-golden; conditional on fresh receipts'};
          }
        }
      }
    }
  } else if (rewardSlots) {
    rewardSlotCost = Math.max(0, handSlotValue(node.hand.length, slotContext) - handSlotValue(node.hand.length + (p.rewardValueOwner==='known-spell-payout'?p.jointArrivalCount:rewardSlots), slotContext));
  }
  // Compare the same held payoff again after a fresh golden identity arrives.
  // Its placement or purchase is the executable prefix; the spell remains conditional.
  if(p.stage==='golden-play')deployedState=node;
  if(deployedState&&deployedState.hand.length+rewardSlots<=slotContext.handMax){
    for(const {preview:after,...option} of heldConsumePreviews(node,deployedState,p,{brain,remainingMs,
      goldenDurationMs:alreadyDeployed?0:goldenDurationMs,forecastBudget})){
      const slotCost=rewardSlots?Math.max(0,handSlotValue(after.hand.length,slotContext)-handSlotValue(after.hand.length+rewardSlots,slotContext)):0,
        cost=deploymentLifeCost(node,after,p.round),gain=total(evaluate(after))-total(value)-cost;
      if(gain-slotCost>deploymentGain-(alreadyDeployed?rewardSlotCost:0)){
        deploymentGain=gain-(alreadyDeployed?0:slotCost);rewardSlotCost=slotCost;lifeCost=cost;refill=null;consumeFollowup=option;
      }
    }
  }
  const rewardOptionValue = canPlay && p.rewardValueOwner!=='known-spell-payout'
    &&(!sharedBountyReward||sharedBountyReward.outcomes.every(o=>o.rewardArrivals>0)) ? p.reward.optionValue : 0;
  const net = deploymentGain + rewardOptionValue - (alreadyDeployed ? rewardSlotCost : 0),
    selected=p.stage==='golden-play'||deployed||net>0,adjustment=selected?net:0;
  const details = { scope: 'conditional-golden-body-and-reward-option', deploymentGain:selected?deploymentGain:0, rewardOptionValue:selected?rewardOptionValue:0,
    rewardSlotCost:selected?rewardSlotCost:0, deploymentLifeCost:selected?lifeCost:0, reservedRewardSlots: selected&&canPlay ? rewardSlots : 0, rewardObserved: false,
    capacity: p.capacity, boundary: BOUNDARY,...(selected&&replacement?{replacementEntityId:replacement.id}:{}),
    ...(selected&&refill?{refill}:{}),...(selected&&consumeFollowup?{consumeFollowup}:{}),
    ...(p.rewardValueOwner?{rewardValueOwner:p.rewardValueOwner,jointArrivalCount:p.jointArrivalCount}:{}) };
  return addTripleValue(result,adjustment+ownedRewards.total,{...details,ownedEarnedRewards:ownedRewards});
}
function capturePurchaseMerge(state, { entityId }, owner) {
  const parser=state.parser;
  if((parser?.clientBuild!==260747&&parser?.clientBuild!==258741)||parser.gameType!=='GT_BATTLEGROUNDS')return null;
  const ledger=parser.lifeResourceLedger();
  if(!ledger.hasTaskMetadata)return null;
  const closed=f=>f.completed&&f.owner===owner&&f.channel==='PowerTaskList'&&f.completedAtSource.channel==='PowerTaskList';
  return {gameId:state.gameId,turn:state.turn,streamId:ledger.streamId,epoch:ledger.epoch,line:parser.lineNumber,
    purchases:ledger.actions.filter(f=>closed(f)&&f.type==='PLAY'&&f.cardId==='TB_BaconShop_DragBuy'&&f.targetId===entityId),
    checkers:ledger.identityFrames.filter(f=>closed(f)&&f.type==='POWER'&&f.cardId==='TB_BaconShop_CheckTriples')};
}

function purchaseMergePublication(before,after,golden) {
  const p=before.purchaseMerge,q=after.purchaseMerge;
  if(!p||!q||p.streamId!==q.streamId||p.epoch!==q.epoch||p.gameId!==q.gameId||p.turn!==q.turn)return null;
  for(const birth of golden.zoneTransitions||[]){
    if(birth.to!=='HAND'||birth.cardId!==golden.cardId||birth.channel!=='PowerTaskList'||birth.line<=p.line)continue;
    const checker=q.checkers.find(f=>f.completedAtSource.line>=birth.line&&birth.causes?.some(c=>c.frameId===f.frameId));
    const purchase=checker&&q.purchases.find(f=>f.line>p.line&&f.completedAtSource.line>=checker.completedAtSource.line
      &&checker.parents.some(parent=>parent.frameId===f.frameId));
    if(purchase)return {purchaseFrameId:purchase.frameId,checkerFrameId:checker.frameId,
      arrivalLine:birth.line,settledAtLine:purchase.completedAtSource.line};
  }
  return null;
}

function tripleAcquisitionReceipt(expected, before, after) {
  const no={status:'unobserved'};
  if (expected?.schemaVersion !== VERSION || expected.stage !== 'acquisition' || expected.boundary !== BOUNDARY
    || !same(before.shop?.find(e => e.id === expected.source.id), expected.source)
    || !expected.owned.every(s => same([...before.board, ...before.hand].find(e => e.id === s.id), s))) return no;
  return mergedAcquisitionReceipt(expected,before,after);
}
function summonedTripleAcquisitionReceipt(expected,before,after,identity){
 const g=expected?.generation,no={status:'unobserved'};
 if(expected?.schemaVersion!==VERSION||expected.stage!=='acquisition'||expected.boundary!==BOUNDARY
  ||g?.scope!=='zerek-copied-summon'||g.sourceCardId!=='BG31_HERO_005p'
  ||identity?.status!=='confirmed-source-linked-copy'||identity.sourceEntityId!==g.sourceEntityId
  ||identity.sourceCardId!==g.sourceCardId||identity.fromEntityId!==g.targetEntityId
  ||identity.cardId!==expected.source.cardId
  ||!expected.owned.every(s=>same([...before.board,...before.hand].find(e=>e.id===s.id),s)))return no;
 return mergedAcquisitionReceipt({...expected,source:{...expected.source,id:identity.entityId}},before,after);
}
// Transformation keeps its original entity ID; it is not a generated HAND arrival.
// The caller supplies the completed source-linked CHANGE/departure proof.
function transformedTripleAcquisitionReceipt(before,after,identity,cards,context){
 const no={status:'unobserved'},all=[...before.board,...before.hand],
  source=all.find(e=>e.id===identity?.entityId),normal=card(cards,identity?.cardId),
  golden=card(cards,normal?.battlegroundsPremiumDbfId)
   ||card(cards,_modDataCardCatalog.records[identity?.cardId]?.identity.goldenId);
 if(identity?.status!=='confirmed-source-linked-transformation'||identity.sourceCardId!=='TB_BaconShop_HP_052'
  ||!source||source.cardId!==identity.previousCardId||source.tags.CONTROLLER!==context.playerId
  ||!battlegroundMinionDefinition(normal)||!battlegroundMinionDefinition(golden)||golden.premium!==true
  ||normal.battlegroundsPremiumDbfId!==golden.dbfId||golden.battlegroundsNormalDbfId!==normal.dbfId)return no;
 const copies=all.filter(e=>e.id!==source.id&&identity.consumedIds.includes(e.id)&&e.cardId===normal.id
  &&e.tags.CONTROLLER===context.playerId&&copyEligibility(e,cards).eligible),
  required=requiredCopies(context,{cardId:normal.id},cards);
 if(copies.length!==required-1||new Set(identity.consumedIds).size!==required||!identity.consumedIds.includes(source.id))return no;
 const receipt=mergedAcquisitionReceipt({playerId:context.playerId,source:{id:source.id,cardId:normal.id},
  owned:copies.map(sig),goldenCardId:golden.id},before,after);
 if(receipt.status!=='confirmed'||receipt.entityId!==identity.goldenEntityId)return no;
 if(source.tags.ZONE==='PLAY')receipt.consumedBoardCopies.push({id:source.id,cardId:source.cardId,controller:source.tags.CONTROLLER});
 return {...receipt,transformedEntityId:source.id,previousCardId:source.cardId,replacementCardId:normal.id};
}
function mergedAcquisitionReceipt(expected,before,after){
  const no={status:'unobserved'};
  const rows = [...after.board, ...after.hand], consumed = [...expected.owned.map(e => e.id), expected.source.id];
  if (rows.some(e => consumed.includes(e.id)) || after.shop?.some(e => e.id === expected.source.id)) return no;
  const priorIds = new Set([...before.board, ...before.hand].map(e => e.id));
  const arrived = after.hand.filter(e => !priorIds.has(e.id) && !e.projectionOnly
    && e.cardId === expected.goldenCardId && e.tags?.CONTROLLER === expected.playerId && e.tags.ZONE === 'HAND'
    && e.tags.CARDTYPE === 'MINION' && e.tags.PREMIUM === 1
      && validStat(e.tags.ATK) && validStat(e.tags.HEALTH) && e.tags.HEALTH > 0);
    // Acquisition is proved by all exact source copies disappearing and one
    // new owned golden arriving. Forecast stats/keywords are ranking estimates,
    // not server postconditions: removable auras or stale base stats can differ.
    // The next plan must use the observed golden, never the projected body.
  if(arrived.length!==1)return no;
  const mergePublication=purchaseMergePublication(before,after,arrived[0]);
  if(before.purchaseMerge&&!mergePublication)return no;
  const scout=_reqScoutSaleEffect(),actualTier=scout.discoverTier(arrived[0]),
    scoutDiscoverTier=arrived[0].cardId==='BG24_715_G'?{predicted:expected.scoutDiscoverTier??null,observed:actualTier,
      match:actualTier!=null&&expected.scoutDiscoverTier!=null?actualTier===expected.scoutDiscoverTier:null}:null;
  return {status:'confirmed',entityId:arrived[0].id,cardId:arrived[0].cardId,consumedIds:consumed,
   consumedBoardCopies:expected.owned.filter(e=>e.zone==='PLAY').map(({id,cardId,controller})=>({id,cardId,controller})),
   ...(scoutDiscoverTier?{scoutDiscoverTier}:{}),...(mergePublication?{mergePublication}:{}),
   scope:'observed acquisition identity/current form; forecast stats and lifetime not certified',trainingLabel:false};
}
function mixedTripleAcquisitionReceipt(expected,before,after){
  const no={status:'unobserved'};
  if(expected?.schemaVersion!==VERSION||expected.stage!=='mixed-acquisition'||expected.boundary!==BOUNDARY)return no;
  if(!same(before?.shop?.find(e=>e.id===expected.source?.id),expected.source)||after?.shop?.some(e=>e.id===expected.source.id))return no;
  const beforeOwned=[...(before.board||[]),...(before.hand||[])],afterOwned=[...(after.board||[]),...(after.hand||[])];
  const afterIds=new Set(afterOwned.map(e=>e.id));
  if(afterIds.has(expected.source.id)||!Array.isArray(expected.eligibleIds)||!Number.isSafeInteger(expected.requiredCopies)||expected.requiredCopies<2)return no;
  const byBeforeId=new Map(beforeOwned.map(e=>[e.id,e]));
  if(expected.eligibleIds.some(eid=>!byBeforeId.has(eid)))return no;
  const eligibleBefore=expected.eligibleIds.map(eid=>byBeforeId.get(eid)),
    consumedOwned=eligibleBefore.filter(e=>!afterIds.has(e.id)),
    keptOwned=eligibleBefore.filter(e=>afterIds.has(e.id));
  if(consumedOwned.length!==expected.requiredCopies-1)return no;
  const beforeBoardIds=new Set((before.board||[]).map(e=>e.id)),afterBoardIds=new Set((after.board||[]).map(e=>e.id));
  if(keptOwned.some(e=>beforeBoardIds.has(e.id)!==afterBoardIds.has(e.id)))return no;
  const consumedCards=[expected.source.cardId,...consumedOwned.map(e=>e.cardId)],
    normals=[...new Set(consumedCards.filter(cid=>cid!==WILDCARD))];
  if(normals.length!==1||!elementalDefinition(normals[0]))return no;
  const normalId=normals[0],normalFacts=frozenForms[normalId],goldenCardId=normalFacts?.identity?.goldenId;
  if(typeof goldenCardId!=='string'||!goldenCardId)return no;
  const priorIds=new Set(beforeOwned.map(e=>e.id)),
    arrived=(after.hand||[]).filter(e=>!priorIds.has(e.id)&&!e.projectionOnly
      &&e.cardId===goldenCardId&&e.tags?.CONTROLLER===expected.playerId&&e.tags.ZONE==='HAND'
      &&e.tags.CARDTYPE==='MINION'&&e.tags.PREMIUM===1&&validStat(e.tags.ATK)&&validStat(e.tags.HEALTH)&&e.tags.HEALTH>0);
  if(arrived.length!==1)return no;
  if(ORIGIN_TAGS.some(k=>Number.isInteger(arrived[0].tags?.[k]))&&!originDbfs(arrived[0],normalFacts.identity.dbfId,expected.requiredCopies))return no;
  const mergePublication=purchaseMergePublication(before,after,arrived[0]);
  if(before.purchaseMerge&&!mergePublication)return no;
  return {status:'confirmed',entityId:arrived[0].id,cardId:arrived[0].cardId,
    consumedIds:[...consumedOwned.map(e=>e.id),expected.source.id],
    consumedBoardCopies:consumedOwned.filter(e=>beforeBoardIds.has(e.id)).map(e=>({id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER})),
    ...(mergePublication?{mergePublication}:{}),
    scope:'observed mixed-triple acquisition identity/current form; forecast stats and lifetime not certified',trainingLabel:false};
}
function verifyTripleAcquisition(expected,before,after){return tripleAcquisitionReceipt(expected,before,after).status;}
const frozenForms=_modDataCardCatalog.records,eq=require('node:util').isDeepStrictEqual,
 integer=n=>Number.isSafeInteger(n)&&n>=0,departed=z=>['SETASIDE','GRAVEYARD','REMOVEDFROMGAME'].includes(z);
const seasonTentacleBuild=260747;
function generatedFormBound(c,build){
 const currentTentacle=build===seasonTentacleBuild&&['BGFYM_002t','BGFYM_002t_G'].includes(c?.id);
 const f=c&&(currentTentacle?require('../data/card-catalog-37.2.2-260747.json').records[c.id]:frozenForms[c.id]);
 return !!f&&c.dbfId===f.identity.dbfId&&battlegroundMinionDefinition(c)
 &&c.text===(f.printed.templateText??f.printed.text)&&(c.battlegroundsNormalDbfId??null)===(f.identity.normalDbfId??null)
 &&(c.battlegroundsPremiumDbfId??null)===(f.identity.goldenDbfId??null)
 &&(c.premium===true)===(f.printed.rawTags?.PREMIUM===1);}
function captureGeneratedAcquisition(state,cardFor,{heroCardId}={}){
 const owner=state.humanPlayer?.()?.playerId,keys=['CONTROLLER','ZONE','CARDTYPE','CREATOR','CREATOR_DBID','BACON_AWAITING_HAND_PROTECTED_SPAWN','TRANSIENT_ENTITY','COPIED_FROM_ENTITY_ID','PREMIUM','ATK','HEALTH','DAMAGE','SILENCED','DORMANT',
  'BACON_TRIPLED_BASE_MINION_ID','BACON_TRIPLED_BASE_MINION_ID2','BACON_TRIPLED_BASE_MINION_ID3'];
 const ledger=state.parser?.lifeResourceLedger?.(),entities=[...state.entities.values()],
  consumeAttachments=require('./consume-attachment').captureTransfers(entities,owner);
 const build=state.parser?.gameType==='GT_BATTLEGROUNDS'&&(state.parser.clientBuild===seasonTentacleBuild||state.parser.clientBuild===258741)?state.parser.clientBuild:null;
 return {gameId:state.gameId,streamId:ledger?.streamId,epoch:ledger?.epoch,heroCardId:(heroCardId??require('../data/hero-power-strategy').baseHero(state.snapshot?.()?.me?.hero?.cardId))||null,
  ...(build===null?{}:{clientBuild:build,copyContext:observedCopyContext(state,entities,owner,cardFor)}),
  ...(consumeAttachments.length?{consumeAttachments}:{}),
  rows:entities.filter(e=>e.tags.CONTROLLER===owner&&e.tags.CARDTYPE==='MINION').map(e=>{
   const c=cardFor(e.cardId),definition=c&&Object.fromEntries(['id','dbfId','type','set','text','premium','battlegroundsNormalDbfId','battlegroundsPremiumDbfId'].filter(k=>c[k]!=null).map(k=>[k,c[k]]));
   return {id:e.id,cardId:e.cardId,card:definition,definitionBound:generatedFormBound(definition,build),
    tags:Object.fromEntries(keys.filter(k=>Object.hasOwn(e.tags,k)).map(k=>[k,e.tags[k]])),
    tagSnapshot:structuredClone(e.tagSnapshot??null),tagSources:structuredClone(Object.fromEntries(keys.filter(k=>e.tagSources?.[k]).map(k=>[k,e.tagSources[k]]))),
    zoneTransitions:structuredClone(e.zoneTransitions??null)};
  })};
}
function captureSelectedAcquisition(state,cardFor){
 const inventory=_reqActivationSpellPayout().captureArrivalInventory(state);
 return {...inventory,generatedAcquisition:captureGeneratedAcquisition(state,cardFor)};
}
function verifySelectedMinionMerge(p,q,{root,arrival,arrivals=[arrival],checkers,removedEntityId=null,observedSourceFrame=null,followingTripleChecker=null,summonSource=null}){
 const a=p.generatedAcquisition,b=q.generatedAcquisition,
  frames=checkers.filter(f=>f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'&&f.owner===root.owner
   &&f.completed&&f.completedAtSource?.channel==='PowerTaskList'&&f.parents.some(parent=>parent.frameId===root.frameId));
 if(a.streamId!==b.streamId||a.epoch!==b.epoch||!frames.length&&!followingTripleChecker)return {confirmed:false};
 const {handRow}=_reqActivationSpellPayout(),handBefore=p.hand.map(handRow).sort((x,y)=>x.id-y.id);
 return verifyGeneratedAcquisition({
  sourceEntityId:root.entityId,sourceCardId:root.cardId,owner:root.owner,heroCardId:a.heroCardId,
  handMax:p.handMax,handBefore,requested:arrivals.length,arrivals:arrivals.length,
 },p,q,{handCards:handBefore},{handCards:q.hand.map(handRow)},{
  creatorIds:[root.entityId,...(summonSource?[summonSource.entityId]:[])],removedEntityId,...(summonSource
   ?{selectedBoardArrivals:arrivals,attributedBoardArrivals:arrivals.map(e=>e.entityId),sourceBindings:[summonSource]}
   :{selectedArrivals:arrivals}),
  acceptCard:r=>arrivals.some(a=>r.id===a.entityId&&r.cardId===a.cardId),
  matchEffectCause:z=>z.causes.find(f=>f.frameId===root.frameId),tripleCheckerFrames:frames,observedSourceFrame,followingTripleChecker,
 });
}
// Golden reward creation belongs to the player's triple-check enchantment.
// Keep this exact helper and the existing recorded PLAY/TRIGGER ancestry;
// another friendly creator is not evidence of this played golden's reward.
function captureRewardHelpers(state,cardFor){
 const me=state.humanPlayer?.(),helperId='TB_BaconShop_3ofKindChecke',c=cardFor(helperId),f=frozenForms[helperId],
  bound=c?.dbfId===f?.identity.dbfId&&c.type==='Enchantment'&&c.set==='Battlegrounds'&&c.text===(f.printed.templateText??f.printed.text),
  current=_reqDataCurrentVisibleState();
 return {playerEntityId:me?.entityId,helpers:[...state.entities.values()].filter(e=>e.cardId===helperId&&e.tags.CONTROLLER===me?.playerId).map(e=>({
  id:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,attached:e.tags.ATTACHED,type:e.tags.CARDTYPE,zone:e.tags.ZONE,
  definitionBound:bound,current:['CONTROLLER','ATTACHED','CARDTYPE','ZONE'].every(k=>current.currentTag(e,k))}))};
}
function needsGoldenPlayRewardReceipt(action){
 return action.tripleExpected?.stage==='golden-play'&&action.tripleExpected.reward?.entitled===true
  &&['triple-discover','hero-coin'].includes(action.tripleExpected.reward.kind)
  &&!Object.values(action).some(e=>e&&typeof e==='object'&&e.jointReward?.reward?.entitled===true);
}
function captureGoldenPlayReward(state,action,cardFor){
 const reward=action.tripleExpected.reward,model=_reqBattlecryResource();
 return {...require('./activation-spell-payout').captureArrivalInventory(state),
  rewardCardId:model.rewardCardId(reward),definitionBound:model.rewardDefinition(reward,cardFor),
  rewardHelpers:captureRewardHelpers(state,cardFor)};
}
function confirmedGoldenRewardReceipt(row){
 const receipt={status:'confirmed',rewardObserved:true,rewardEntityId:row.id,
  rewardCardId:row.cardId,actualGainConfirmed:true};
 if(row.cardId!=='TB_BaconShop_Triples_01')return receipt;
 const {value,basis}=_reqDataCurrentScriptSlots().read(row,1);
 const observed=Number.isInteger(value)&&value>=1&&value<=7;
 return {...receipt,rewardTier:observed?value:null,rewardTierBasis:observed?basis:'unobserved'};
}
function verifyGoldenPlayReward(action,before,after){
 const e=action.tripleExpected,p=before?.goldenPlayRewardProof,q=after?.goldenPlayRewardProof,
  no={status:'unobserved',rewardObserved:false},runtime=require('./spell-runtime-context');
 if(!needsGoldenPlayRewardReceipt(action)||action.kind!=='play'||!p?.definitionBound||!q?.definitionBound
  ||!p.rewardCardId||p.rewardCardId!==q.rewardCardId||before?.entity?.id!==e.source.id
  ||before.entity.cardId!==e.source.cardId||before.entity.controller!==e.playerId
  ||before.castContext?.playerId!==e.playerId||!runtime.receiptMatches(before.castContext,before,after,{required:true}))return no;
 const inventory=_reqActivationSpellPayout(),model=_reqBattlecryResource(),old=new Set(p.existingIds),
  arrived=q.hand.filter(r=>!old.has(r.id)&&r.cardId===p.rewardCardId),
  payout={sourceEntityId:e.source.id,sourceCardId:e.source.cardId,owner:e.playerId,generatedCardId:p.rewardCardId,
   arrivals:1,handBefore:[],jointReward:{reward:e.reward,cardId:p.rewardCardId}},
  confirmed=inventory.verifyArrivals(payout,p,q,{...before,handCards:[]},{...after,handCards:arrived.map(inventory.handRow)},
   {acceptCard:row=>model.rewardCardMatches(e.reward,row),acceptCreator:(row,raw)=>rewardCreatorMatches(payout,p,q,raw)});
 return confirmed?confirmedGoldenRewardReceipt(arrived[0]):no;
}
function rewardCreatorMatches(e,p,q,row){
 if(row?.tags?.CREATOR===e.sourceEntityId)return true;
 if(!['triple-discover','hero-coin'].includes(e.jointReward?.reward.kind))return false;
 const a=p.rewardHelpers,b=q.rewardHelpers,creator=row?.tags?.CREATOR,
  helper=a?.helpers.find(h=>h.id===creator),after=b?.helpers.find(h=>h.id===creator);
 if(!a||!b||a.playerEntityId!==b.playerEntityId||!helper||!after
  ||[helper,after].some(h=>!h.definitionBound||!h.current||h.cardId!=='TB_BaconShop_3ofKindChecke'
    ||h.type!=='ENCHANTMENT'||h.owner!==e.owner||h.attached!==a.playerEntityId)||helper.zone!=='PLAY')return false;
 return row.zoneTransitions?.some(z=>z.initial&&z.to==='HAND'&&z.cardId===e.jointReward.cardId&&z.channel==='PowerTaskList'
  &&z.line>p.watermark&&z.line<=q.watermark&&z.causes?.some((source,i)=>source.entityId===e.sourceEntityId&&source.cardId===e.sourceCardId
   &&['PLAY','POWER'].includes(source.type)&&source.owner===e.owner&&source.channel==='PowerTaskList'&&source.line>p.watermark
   &&z.causes.slice(i+1).some(h=>h.entityId===creator&&h.cardId===helper.cardId&&h.type==='TRIGGER'&&h.owner===e.owner
    &&h.channel==='PowerTaskList'&&h.line>source.line&&h.line<=z.line)))??false;
}
// Receipt only: original shop acquisition remains unchanged. A generated
// ordinary enters HAND, or is directly copied into one observed triple check.
function verifyGeneratedAcquisition(e,p,q,before,after,{creatorIds,acceptCard,acceptDirectCard=acceptCard,stockSources,removedEntityId=null,removedEntityIds=[],receiptAction=null,protectedArrivals=[],observedSourceFrame=null,sourceBindings=[],attributedHandArrivals=[],attributedBoardArrivals=[],selectedArrivals=[],selectedBoardArrivals=[],matchEffectCause=null,stagedArrivals=false,tripleCheckerFrames=null,followingTripleChecker=null,directMergeFromSetaside=false,saleRoot=null}={}){
 const no={confirmed:false},b=p.generatedAcquisition,a=q.generatedAcquisition;
 if(!b||!a||!Array.isArray(b.rows)||!Array.isArray(a.rows)||typeof e.heroCardId!=='string'||!e.heroCardId
  ||b.heroCardId!==e.heroCardId||a.heroCardId!==e.heroCardId||b.clientBuild!==a.clientBuild||!integer(e.requested)||!integer(e.arrivals)
  ||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark||!Array.isArray(creatorIds))return no;
 const boundForm=definition=>generatedFormBound(definition,b.clientBuild),
  copyContext={...b.copyContext,heroCardId:e.heroCardId,playerId:e.owner};
 const removed=new Set([removedEntityId,...removedEntityIds]),
  normalized=r=>({id:r.id,cardId:r.cardId,cardType:r.tags.CARDTYPE,controller:r.tags.CONTROLLER,zone:r.tags.ZONE}),
  rowMap=new Map(a.rows.map(r=>[r.id,r])),previous=new Map(b.rows.filter(r=>!removed.has(r.id)&&['PLAY','HAND'].includes(r.tags.ZONE)).map(r=>[r.id,r])),
  current=_reqDataCurrentVisibleState(),oldIds=new Set(p.existingIds),sources=new Map([[e.sourceEntityId,e.sourceCardId],[e.targetEntityId,e.targetCardId],...sourceBindings.map(s=>[s.entityId,s.cardId])]);
 if(rowMap.size!==a.rows.length||!eq((before.handCards||[]).map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone})).sort((a,b)=>a.id-b.id),e.handBefore))return no;
 // A source observer captures at blockStart, exactly on the opening frame
 // line. Only that independently captured frame may equal the watermark;
 // HAND, consumption and golden events still have to occur strictly after it.
 const sourceFrame=observedSourceFrame,
  boundOpening=!!sourceFrame&&sourceFrame.gameId===b.gameId&&sourceFrame.gameId===a.gameId
   &&sourceFrame.streamId===b.streamId&&sourceFrame.streamId===a.streamId
   &&sourceFrame.epoch===b.epoch&&sourceFrame.epoch===a.epoch&&sourceFrame.owner===e.owner
   &&sourceFrame.type==='TRIGGER'&&creatorIds.includes(sourceFrame.entityId)
   &&sourceFrame.cardId===sources.get(sourceFrame.entityId)&&sourceFrame.line===p.watermark
   &&integer(sourceFrame.frameId)&&sourceFrame.frameId>0,
  afterOpening=f=>f.line>p.watermark||boundOpening&&f.line===sourceFrame.line&&f.frameId===sourceFrame.frameId
   &&f.entityId===sourceFrame.entityId&&f.cardId===sourceFrame.cardId&&f.type===sourceFrame.type;
 const fresh=(r,key)=>current.currentTag(r,key)&&r.tagSources?.[key]?.channel==='PowerTaskList'
  &&r.tagSources[key].line>p.watermark&&r.tagSources[key].line<=q.watermark;
 const zones=(r,to)=>Array.isArray(r.zoneTransitions)?r.zoneTransitions.filter(z=>z.cardId===r.cardId&&z.to===to&&z.channel==='PowerTaskList'
  &&integer(z.line)&&z.line>p.watermark&&z.line<=q.watermark):[];
 // A protected card was created before this release window. Bind that exact
 // old SETASIDE entity to its observed HAND event; only the release frame
 // owns the following consumption and golden arrival.
 const protectedEntries=new Map(),releaseFrames=new Map();
 for(const bridge of protectedArrivals){
  const old=b.rows.find(r=>r.id===bridge.entityId),row=rowMap.get(bridge.entityId);
  if(bridge.schema!=='protected-hand-acquisition/v1'||bridge.gameId!==b.gameId||bridge.gameId!==a.gameId
   ||bridge.owner!==e.owner||bridge.streamId!==b.streamId||bridge.streamId!==a.streamId
   ||bridge.epoch!==b.epoch||bridge.epoch!==a.epoch||!oldIds.has(bridge.entityId)
   ||!creatorIds.includes(bridge.sourceEntityId)||sources.get(bridge.sourceEntityId)!==bridge.sourceCardId
   ||!old||!row||old.cardId!==bridge.cardId||row.cardId!==old.cardId||!boundForm(old.card)
   ||old.tags.ZONE!=='SETASIDE'||old.tags.BACON_AWAITING_HAND_PROTECTED_SPAWN!==1
   ||old.tags.CONTROLLER!==e.owner||row.tags.CONTROLLER!==e.owner
   ||old.tags.CREATOR!==bridge.sourceEntityId||row.tags.CREATOR!==old.tags.CREATOR
   ||old.tags.CREATOR_DBID!==frozenForms[bridge.sourceCardId]?.identity.dbfId||row.tags.CREATOR_DBID!==old.tags.CREATOR_DBID
   ||!integer(bridge.generatedLine)||bridge.generatedLine>p.watermark
   ||!integer(bridge.arrivalFrameId)||bridge.arrivalFrameId===bridge.generatedFrameId)return no;
  const generated=old.zoneTransitions?.find(z=>z.cardId===old.cardId&&z.initial&&z.to==='SETASIDE'
   &&z.channel==='PowerTaskList'&&z.line===bridge.generatedLine&&z.causes?.some(f=>f.frameId===bridge.generatedFrameId
    &&f.entityId===bridge.sourceEntityId&&f.cardId===bridge.sourceCardId&&f.type==='TRIGGER'&&f.owner===e.owner));
  const entry=zones(row,'HAND').find(z=>z.from==='SETASIDE'&&z.line===bridge.arrivalLine),frame=entry?.causes?.find(f=>
   f.frameId===bridge.arrivalFrameId&&f.entityId===bridge.arrivalSourceEntityId&&f.cardId===bridge.arrivalSourceCardId
   &&f.type===bridge.arrivalFrameType&&f.type==='TRIGGER'&&f.owner===e.owner&&f.channel==='PowerTaskList'
   &&f.line===bridge.arrivalFrameLine&&f.line>=p.watermark&&f.line<entry.line);
  if(!generated||!frame||protectedEntries.has(row.id))return no;
  protectedEntries.set(row.id,{bridge,entry,frame:frame.frameId});releaseFrames.set(frame.frameId,frame);
 }
 // The sale trigger creates the cards. The sibling triple checker shares
 // its enclosing DragSell play, rather than repeating the seller trigger.
 const saleCause=z=>z.causes?.find(f=>f.frameId===saleRoot.frameId&&f.type===saleRoot.type&&f.cardId===saleRoot.cardId
  &&f.entityId===saleRoot.entityId&&f.owner===saleRoot.owner&&f.targetId===e.sourceEntityId&&f.line===saleRoot.line
  &&f.channel==='PowerTaskList'&&z.line<=saleRoot.completedAtSource.line);
 const sourceCause=z=>z.causes?.find(f=>creatorIds.includes(f.entityId)&&f.cardId===sources.get(f.entityId)&&f.owner===e.owner
  &&f.channel==='PowerTaskList'&&integer(f.frameId)&&f.frameId>0&&integer(f.line)&&afterOpening(f)&&f.line<=z.line)
  ??z.causes?.find(f=>{const bound=releaseFrames.get(f.frameId);return bound&&f.entityId===bound.entityId
   &&f.cardId===bound.cardId&&f.owner===e.owner&&f.type===bound.type&&f.channel==='PowerTaskList'&&f.line===bound.line&&f.line<z.line;});
 const cause=saleRoot?z=>sourceCause(z)&&saleCause(z)
  :matchEffectCause?z=>{const frame=sourceCause(z);return frame&&matchEffectCause(z,frame);}:sourceCause;
 let directChecker=null;
 const sameChecker=(a,b)=>a.frameId===b.frameId&&a.entityId===b.entityId&&a.cardId===b.cardId&&a.owner===b.owner;
 // A checked triple uses the same enclosing cast, with its own completed
 // POWER for copy departures and golden delivery. The draw stays in the cast.
 const mergeCause=z=>{
  if(followingTripleChecker){
   const checker=followingTripleChecker;
   return boundOpening&&checker.cardId==='TB_BaconShop_CheckTriples'&&checker.type==='POWER'
    &&checker.owner===e.owner&&checker.streamId===b.streamId&&checker.epoch===b.epoch
    &&checker.completed&&checker.channel==='PowerTaskList'&&checker.completedAtSource.channel==='PowerTaskList'
    &&sourceFrame.line<checker.line&&checker.line<z.line&&z.line<=checker.completedAtSource.line
    &&z.causes?.some(f=>sameChecker(f,checker))?{...checker,primaryFrameId:sourceFrame.frameId}:null;
  }
  const primary=saleRoot?saleCause(z):cause(z);
  if(directChecker)return primary&&z.causes?.some(f=>sameChecker(f,directChecker))
   ?{...directChecker,primaryFrameId:primary.frameId}:null;
  if(!primary||tripleCheckerFrames===null)return primary;
  const checker=tripleCheckerFrames.find(f=>f.parents.some(parent=>parent.frameId===primary.frameId)
   &&f.completedAtSource.line>=z.line&&z.causes?.some(c=>c.frameId===f.frameId&&c.entityId===f.entityId
    &&c.cardId===f.cardId&&c.owner===e.owner&&c.channel==='PowerTaskList'&&c.line===f.line&&f.line<z.line));
  return checker&&{...checker,primaryFrameId:primary.frameId};
 };
 const born=r=>r.tagSnapshot?.complete===true&&['full','full-update'].includes(r.tagSnapshot.kind)&&r.tagSnapshot.channel==='PowerTaskList'
  &&r.tagSnapshot.line>p.watermark&&!Object.hasOwn(r.tagSnapshot,'hiddenAt')&&boundForm(r.card)
  &&['CONTROLLER','CARDTYPE'].every(k=>fresh(r,k));
 // A transient input need not move to HAND if the checker copies that exact
 // entity into a triple. For a sale the producer and checker are siblings.
 const directInput=r=>{
  const t=r.tags;
  if(t.ZONE!=='SETASIDE'||t.TRANSIENT_ENTITY!==1||t.CREATOR_DBID!==frozenForms[sources.get(t.CREATOR)]?.identity.dbfId
   ||!fresh(r,'TRANSIENT_ENTITY')||!fresh(r,'CREATOR_DBID'))return null;
  const entry=zones(r,'SETASIDE').find(z=>z.initial&&cause(z)),primary=entry&&cause(entry);
  if(!primary)return null;
  const sameEffect=saleRoot?z=>!!saleCause(z):z=>cause(z)?.frameId===primary.frameId;
  const checkerCardId='TB_BaconShop_CheckTriples',checkerDbfId=frozenForms[checkerCardId].identity.dbfId,staged=[];
  for(const copy of a.rows){
   const t=copy.tags;
   if(copy.cardId!==r.cardId||oldIds.has(copy.id)||!born(copy)||t.CONTROLLER!==e.owner||t.ZONE!=='SETASIDE'
    ||t.TRANSIENT_ENTITY!==1||t.COPIED_FROM_ENTITY_ID!==r.id||t.CREATOR_DBID!==checkerDbfId
    ||!['COPIED_FROM_ENTITY_ID','CREATOR','CREATOR_DBID','TRANSIENT_ENTITY'].every(k=>fresh(copy,k)))continue;
   const line=copy.tagSources.COPIED_FROM_ENTITY_ID.line;
   const move=zones(copy,'SETASIDE').find(z=>z.initial&&z.line<=line&&sameEffect(z)),
    checker=move?.causes.find(f=>f.type==='POWER'&&f.cardId===checkerCardId&&f.entityId===t.CREATOR&&f.owner===e.owner);
   if(checker&&(!saleRoot||tripleCheckerFrames?.some(frame=>sameChecker(frame,checker)
    &&entry.line<frame.line&&line<=frame.completedAtSource.line)))staged.push({checker,line});
  }
  return staged.length===1?{row:r,entry,frame:primary.frameId,direct:staged[0]}:null;
 };
 const incoming=[];
 for(const r of a.rows){
  const protectedEntry=protectedEntries.get(r.id);
  if(protectedEntry){
   if(!boundForm(r.card)||!copyEligibility(r,id=>id===r.cardId?r.card:null).eligible||!acceptCard?.(normalized(r),r))return no;
   incoming.push({row:r,entry:protectedEntry.entry,frame:protectedEntry.frame,protectedArrival:protectedEntry.bridge});continue;
  }
  const stock=stockSources?.find(s=>s.id===r.id&&s.cardId===r.cardId);
  if((stock?!oldIds.has(r.id)||!boundForm(r.card)||!['CONTROLLER','ZONE'].every(k=>fresh(r,k))
    :oldIds.has(r.id)||!born(r))||!copyEligibility(r,id=>id===r.cardId?r.card:null).eligible)continue;
  if(!stock&&(!creatorIds.includes(r.tags.CREATOR)||!fresh(r,'CREATOR')))continue;
  const z=acceptCard?.(normalized(r),r)&&(zones(r,'HAND').find(z=>(stock||z.initial||z.from==='SETASIDE'&&selectedArrivals.some(s=>s.entityId===r.id&&s.cardId===r.cardId&&s.arrivalLine===z.line))&&cause(z))
   ??zones(r,'PLAY').find(z=>z.initial&&selectedBoardArrivals.some(s=>s.entityId===r.id&&s.cardId===r.cardId&&s.arrivalLine===z.line)&&cause(z)));
  if(z)incoming.push({row:r,entry:z,frame:cause(z).frameId});
  else if(directMergeFromSetaside&&!stock&&acceptDirectCard?.(normalized(r),r)){const input=directInput(r);if(input)incoming.push(input);}
 }
 if(incoming.length<e.arrivals||incoming.length>e.requested)return no;
 if(!saleRoot)directChecker=incoming[0]?.direct?.checker??null;
 const entries=new Map(incoming.map(x=>[x.row.id,x])),all=new Map([...previous,...incoming.map(x=>[x.row.id,x.row])]),
  consumed=[],kept=[];
 for(const [id,old]of all){const r=rowMap.get(id);if(!r||r.cardId!==old.cardId||r.tags.CONTROLLER!==e.owner)return no;
  if(['PLAY','HAND'].includes(r.tags.ZONE)){
   const was=previous.get(id);if(was&&r.tags.ZONE!==was.tags.ZONE)return no;kept.push(r);continue;
  }
  if(!boundForm(r.card)||!departed(r.tags.ZONE)||!fresh(r,'ZONE')||!copyEligibility(old,cid=>cid===old.cardId?old.card:null).eligible)return no;
  const entry=entries.get(id);
  if(entry?.direct){consumed.push({row:r,line:entry.direct.line,frame:entry.direct.checker.frameId});continue;}
  const exit=zones(r,r.tags.ZONE).find(z=>{
   const frame=mergeCause(z);
   return frame&&(!entry||z.line>entry.entry.line&&(stagedArrivals||frame.frameId===entry.frame||frame.primaryFrameId===entry.frame));
  });
  if(!exit)return no;
  consumed.push({row:r,line:exit.line,frame:mergeCause(exit).frameId});
 }
 const primaryIds=new Set([...incoming.map(x=>x.row.id),...attributedHandArrivals.map(x=>x.id)]),goldens=[];
 for(const r of a.rows.filter(r=>r.tags.ZONE==='HAND'&&!oldIds.has(r.id)&&!primaryIds.has(r.id))){
  if(!born(r)||r.tags.PREMIUM!==1||!fresh(r,'PREMIUM'))return no;
  const lookup=cid=>cid===r.cardId?r.card:null,reward=earnedGoldenReward(r,copyContext,lookup),f=frozenForms[r.cardId];
  const required=requiredCopies(copyContext,r,lookup),origins=originDbfs(r,f?.identity.normalDbfId,required);
  if(!reward.entitled||!f?.identity.normalId||frozenForms[f.identity.normalId]?.identity.goldenId!==r.cardId||!origins
   ||ORIGIN_TAGS.filter(k=>origins.includes(r.tags[k])&&fresh(r,k)).length<required)return no;
  const entry=zones(r,'HAND').find(z=>z.initial&&mergeCause(z));if(!entry)return no;
  const frame=mergeCause(entry);
  if(frame.primaryFrameId!=null&&(r.tags.CREATOR!==frame.entityId||!fresh(r,'CREATOR')))return no;
  goldens.push({row:r,normalId:f.identity.normalId,line:entry.line,frame:frame.frameId,primaryFrameId:frame.primaryFrameId,required,origins});
 }
 const used=new Set(),mergeGroups=[],consumeTransfers=[];
 for(const g of goldens.sort((a,b)=>a.line-b.line)){
  const required=g.required;
  const copies=consumed.filter(c=>!used.has(c.row.id)&&g.origins.includes(c.row.card.dbfId)
   &&(c.row.cardId===g.normalId||c.row.cardId===WILDCARD&&definitionWildcard(c.row.card))
   &&c.frame===g.frame&&c.line<g.line).sort((a,b)=>a.line-b.line).slice(0,required);
  if(copies.length!==required||!copies.some(c=>{
   const entry=entries.get(c.row.id);return entry&&(entry.direct?entry.direct.checker.frameId===g.frame
    :entry.frame===g.frame||entry.frame===g.primaryFrameId&&entry.entry.line<c.line);
  }))return no;
  if(!eq(copies.map(c=>c.row.card.dbfId).sort((a,b)=>a-b),g.origins.slice().sort((a,b)=>a-b)))return no;
  copies.forEach(c=>used.add(c.row.id));
  const group={goldenId:g.row.id,goldenCardId:g.row.cardId,consumedIds:copies.map(c=>c.row.id)};
  mergeGroups.push(group);
  if(b.consumeAttachments?.length)consumeTransfers.push(...require('./consume-attachment').verifyTransfers(b,a,
   {...group,frameId:g.frame,from:p.watermark,to:q.watermark}));
 }
 if(consumed.length!==used.size||!goldens.length)return no;
 const expectedHand=[...e.handBefore.filter(r=>!removed.has(r.id)&&!used.has(r.id)),...incoming.filter(x=>x.row.tags.ZONE==='HAND').map(x=>normalized(x.row)),...goldens.map(x=>normalized(x.row)),...attributedHandArrivals].sort((a,b)=>a.id-b.id),
  actualHand=(after.handCards||[]).map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone})).sort((a,b)=>a.id-b.id);
 if(!eq(actualHand,expectedHand)||actualHand.length>e.handMax
  ||a.rows.some(r=>!removed.has(r.id)&&r.tags.ZONE==='PLAY'&&!previous.has(r.id)&&!attributedBoardArrivals.includes(r.id)))return no;
 const result={confirmed:true,generatedCount:incoming.length,burned:e.requested-incoming.length,consumedIds:[...used],
  consumedBoardCopies:[...used].flatMap(id=>{const old=previous.get(id);return old?.tags.ZONE==='PLAY'
   ?[{id:old.id,cardId:old.cardId,controller:old.tags.CONTROLLER}]:[];}),goldenIds:goldens.map(g=>g.row.id),
  incomingIds:incoming.map(x=>x.row.id),merges:mergeGroups,
  ...(consumeTransfers.length?{consumeTransfers}:{}),
  ...(incoming.some(x=>x.direct)?{directMergeInputIds:incoming.filter(x=>x.direct).map(x=>x.row.id),
   mergeCheckerEntityId:(directChecker??incoming.find(x=>x.direct).direct.checker).entityId}:{}),
  ...(protectedEntries.size?{
   protectedArrivals:incoming.filter(x=>x.protectedArrival).map(x=>x.protectedArrival),
   generatedInReceiptWindow:incoming.filter(x=>!x.protectedArrival).length,scope:'observed protected release and same-release-frame triple'}:{})};
 if(receiptAction)receiptAction.generatedAcquisitionReceipt={...result,status:'confirmed'};
 return result;
}
module.exports = { VERSION, BOUNDARY, RETAINED_COMBAT_ARRIVAL, RECRUIT_BATTLECRY_SUMMON, rewardOption, conditionalRewardSlotCost, forecastTripleAcquisition, forecastGeneratedTriple,forecastDiscoverTriple,projectNativeHeldMerge,recruitDeathTripleCard, earnedGoldenReward,deploymentBinding,summonedTripleAcquisitionReceipt,transformedTripleAcquisitionReceipt,
  decorateTripleCandidate, evaluateTripleState, verifyTripleAcquisition,tripleAcquisitionReceipt,mixedTripleAcquisitionReceipt,capturePurchaseMerge,retainedForOrigins,applyMergedLayers,mergedFormSource, deploymentPreview,captureGeneratedAcquisition,verifyGeneratedAcquisition,captureSelectedAcquisition,verifySelectedMinionMerge,
  captureRewardHelpers,rewardCreatorMatches,needsGoldenPlayRewardReceipt,captureGoldenPlayReward,confirmedGoldenRewardReceipt,verifyGoldenPlayReward,mixedElementalAcquisition,mixedAcquisitionExpected,mixedCandidateSubsets,possibleMixedAcquisition };
