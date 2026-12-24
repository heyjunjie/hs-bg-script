'use strict';
const _reqGlobalInfoState = () => require('./global-info-state');
const { isGeneratedProjection } = require('../data/projection-identity');

const { createHash } = require('node:crypto');
const { observedScriptCounters } = require('../data/observed-counters');
const { observedValue } = require('../data/observed-values');
let _cur,_act,_ssr,_slots,_tsp,_bgf,_lbg,_ae,_fsr;
const curMod=()=>_cur??(_cur=require('../data/current-visible-state'));
const actMod=()=>_act??(_act=require('../data/current-activity'));
const ssrMod=()=>_ssr??(_ssr=require('../data/spell-siphon-rules'));
const slotsMod=()=>_slots??(_slots=require('../data/current-script-slots'));
const tspMod=()=>_tsp??(_tsp=require('./tavern-spell-primary'));
const bgfMod=()=>_bgf??(_bgf=require('../data/blood-gem-family'));
const lbgMod=()=>_lbg??(_lbg=require('../data/local-battleground-guides.json'));
const aeMod=()=>_ae??(_ae=require('../data/activated-effects'));
const fsrMod=()=>_fsr??(_fsr=require('./first-spell-repeat'));
const castEvidenceKeys=/^(?:CARDTYPE|CONTROLLER|ZONE|ATK|HEALTH|DORMANT|SILENCED|HAS_DARK_GIFT|AURA|DARK_GIFT_ENTITY|COPIED_FROM_ENTITY_ID|ATTACHED|CREATOR|CREATOR_DBID|ENTITY_ID|IS_NIGHTMARE_BONUS|CARDTEXT|USE_ALTERNATE_CARD_TEXT|OVERRIDECARDTEXTBUILDER|INTERACTABLE_OBJECT_COST|TAG_SCRIPT_DATA_NUM_[1-6])$/;
function castEvidence(entity,tags=entity.tags){
 const e={...entity,tags},current=curMod(),activity=actMod();
 return {current:Object.fromEntries(Object.keys(tags||{}).filter(k=>castEvidenceKeys.test(k)).sort().map(k=>[k,current.currentTag(e,k)])),cardText:entity.cardText??null,
  ...(['BG36_360t3','BG36_360_Gt3','EBG_Spell_014'].includes(entity.cardId)?{clientTextSelector:{
    explicit:Object.hasOwn(tags||{},'USE_ALTERNATE_CARD_TEXT'),value:tags?.USE_ALTERNATE_CARD_TEXT??null,
    override:tags?.OVERRIDECARDTEXTBUILDER??null,text:tags?.CARDTEXT??null}}:{}),
  ...(tags?.CARDTYPE==='MINION'?{silenced:activity.read(e,'SILENCED').value,dormant:activity.read(e,'DORMANT').value}:{})};
}
const giftAttachment=e=>Object.hasOwn(ssrMod().RULES,e.cardId)||e.sourceTags?.IS_NIGHTMARE_BONUS===1;
const castParticipant=card=>card.tags?.HAS_DARK_GIFT===1||card.enchantments?.some(giftAttachment)
 ||tspMod().IDS.has(card.cardId)||bgfMod().isGem(card.cardId)
 ||Object.hasOwn(lbgMod().rules,card.cardId)
 ||['BG27_005','BG27_005_G','BG28_707','BG28_707_G','BG33_825','BG33_825_G'].includes(card.cardId)
 ||aeMod().activationProfile(card.cardId)?.targetZone==='HAND';

const minionEvidence=require('../data/current-minion-observation').project;

const observed = (card, name, tag) => {
  const value = observedValue(card,name,tag);
  return Number.isFinite(value) ? value : null;
};
const observedBoolean=(card,name,tag)=>{
 // The parser's complete visible minion snapshot also proves omitted false
 // activity tags. Preserve that same proof used by native admission; dropping
 // it here made an admitted Battlecry throw in the SDK and abort the decision.
 if(['SILENCED','DORMANT'].includes(tag)&&card.tags?.CARDTYPE==='MINION'){
  const current=actMod().read(card,tag).value;
  if(current!=null)return current?1:0;
 }
 const value=observedValue(card,name,tag);
 return value===true||value===1?1:value===false||value===0?0:null;
};

// Raw observed counters are preserved without guessing what a given card uses
// them for. The effect profile supplies that meaning separately.
function projectPlanningCounters(cards = [], {includeEnchantments=true}={}) {
  const slotsApi=slotsMod();
  return cards.map(card => {const currentMinionEvidence=minionEvidence(card),slotObs=slotsApi.observation(card);return { entityId: card.entityId ?? card.id ?? null,
    cardId: card.cardId ?? card.CardId ?? null,
    ...(card.goldenFormProjection?{goldenFormProjection:structuredClone(card.goldenFormProjection)}:{}),
    ...(card.handAcquisitionHealthConditional?{handAcquisitionHealthConditional:structuredClone(card.handAcquisitionHealthConditional)}:{}),
    ...(card.cardId==='BG30_MagicItem_434'?{firstSpellRepeatReady:fsrMod().capture(card)}:{}),
    ...(card.nativeThresholdShield?{nativeThresholdShield:structuredClone(card.nativeThresholdShield)}:{}),
    ...(slotObs?{scriptSlotObservation:slotObs}:{}),
    ...(card.nativeBattlecryObservation?{nativeBattlecryObservation:structuredClone(card.nativeBattlecryObservation)}:{}),
    ...(card.statBounds?{statBounds:structuredClone(card.statBounds)}:{}),
    ...(card.ruleDerivedKeywordLifetimes?.length?{ruleDerivedKeywordEvidence:card.ruleDerivedKeywordLifetimes.map(r=>({
      keyword:r.keyword,duration:r.duration,basis:r.basis,lifecycleObserved:r.lifecycleObserved,originTurn:r.turn,observedTurn:r.observedTurn}))}:{}),
    ...(card.ruleDerivedStatLifetimes?.length?{ruleDerivedStatEvidence:card.ruleDerivedStatLifetimes.map(r=>({
      enchantmentEntityId:r.enchantmentEntityId,enchantmentCardId:r.enchantmentCardId,attack:r.attack,health:r.health,duration:r.duration,
      basis:r.basis,lifecycleObserved:r.lifecycleObserved,originTurn:r.turn,observedTurn:r.observedTurn}))}:{}),
    attack: observed(card, 'attack', 'ATK'),
    health: observed(card, 'health', 'HEALTH'),
    tier: observed(card, 'tier', 'TECH_LEVEL'),
    position: observed(card, 'position', 'ZONE_POSITION'),
    controller:observed(card,'controller','CONTROLLER'),zone:observedValue(card,'zone','ZONE')??null,
    damage:observed(card,'damage','DAMAGE'),silenced:observedBoolean(card,'silenced','SILENCED'),
    dormant:observedBoolean(card,'dormant','DORMANT'),
    ...(currentMinionEvidence?{currentMinionEvidence}:{}),
    ...(castParticipant(card)?{currentCastEvidence:castEvidence(card)}:{}),
    premium:observedBoolean(card,'premium','PREMIUM'),
    magneticAttachments:Array.isArray(card.magneticAttachments)?structuredClone(card.magneticAttachments):null,
    ...(!Object.hasOwn(card.tags||{},'DARK_GIFT_ENTITY')&&card.tags?.HAS_DARK_GIFT===1&&card.tags.COPIED_FROM_ENTITY_ID!=null
      &&card.enchantments?.some(e=>['BG36_MidGameEffect_000t30e','BG36_MidGameEffect_000t30te'].includes(e.cardId))
      ?{copiedSiphonCarrier:card.tags.COPIED_FROM_ENTITY_ID}:{}),
    enchantments:includeEnchantments&&Array.isArray(card.enchantments)?card.enchantments.map(e=>({
      entityId:e.entityId??e.id??null,attachedEntityId:e.attachedEntityId??null,cardId:e.cardId??null,
      originEntityId:e.originEntityId??null,
      tagScriptDataNum1:Number.isFinite(e.tagScriptDataNum1)?e.tagScriptDataNum1:null,
      tagScriptDataNum2:Number.isFinite(e.tagScriptDataNum2)?e.tagScriptDataNum2:null,
      ...Object.fromEntries(Array.from({length:4},(_,i)=>['tagScriptDataNum'+(i+3),
        Number.isFinite(e['tagScriptDataNum'+(i+3)])?e['tagScriptDataNum'+(i+3)]:null])),
      ...(e.sourceTags?{sourceTags:structuredClone(e.sourceTags)}:{}),
      ...(giftAttachment(e)?{currentCastEvidence:castEvidence({...e,id:e.entityId??e.id},e.sourceTags),cardText:e.cardText??null}:{}),
      ...(e.duration!=null?{duration:e.duration}:{}),
    })):null,
    ...observedScriptCounters(card) };});
}

function projectPlayerObservations(state={}, {shareLiveObservations=false}={}) {
 const clone=shareLiveObservations?require('./state-semantics').cloneSharingLive:structuredClone;
 return {...(Number.isSafeInteger(state.requiredBoardSize)?{requiredBoardSize:state.requiredBoardSize}:{}),gameId:state.gameId??null,phase:state.phase??null,turn:state.turn??null,
  clientBuild:state.clientBuild??state.game?.clientBuild??null,
  heroCardId:state.heroCardId??null,mode:state.mode??null,availableRaces:clone(state.availableRaces??null),poolObservationId:state.poolObservationId??state.observedPool?.id??null,
  wanderingSpellGroups:clone(state.wanderingSpellGroups||[]),
  combatSecrets:clone(state.combatSecrets||[]),combatSecretsUnknown:clone(state.combatSecretsUnknown||[]),
  playDeathObligations:clone(state.playDeathObligations||[]),
  boardMax:state.boardMax??null,handMax:state.handMax??null,tier:state.tier??null,maxTavernTier:state.maxTavernTier??state.game?.maxTavernTier??null,
  scheduledGold:clone(state.scheduledGold??null),
  observedRecruitBaseGold:state.observedRecruitBaseGold??state.resourceState?.current?.resources?.RESOURCES??null,
  projectedRecruitBaseGold:state.projectedRecruitBaseGold??null,
  typeModifiers:clone(state.typeModifiers??null),
  shopRaceBuffs:clone(state.shopRaceBuffs??null),
  ...(state.tavernSpellDiscounts?{tavernSpellDiscounts:clone(state.tavernSpellDiscounts)}:{}),
  ...(state.freePurchaseAura?{freePurchaseAura:clone(state.freePurchaseAura)}:{}),
  ...(state.nextPurchaseGolden?{nextPurchaseGolden:clone(state.nextPurchaseGolden)}:{}),
  ...(state.ballerSaleCounter?{ballerSaleCounter:clone(state.ballerSaleCounter)}:{}),
  ...(state.turnBattlecryPrizes?.length?{turnBattlecryPrizes:clone(state.turnBattlecryPrizes)}:{}),
  trinkets:clone(state.trinkets||[]),questEntities:clone(state.questEntities||[]),
  bloodGemStats:clone(state.bloodGemStats??null),undeadPlayerBonus:clone(state.undeadPlayerBonus??null),playerId:state.playerId??null,botPlayerId:state.botPlayerId??null,
  freeRefreshCount:state.freeRefreshCount??null,goldCap:state.goldCap??null,health:state.health??null,rawHealth:state.rawHealth??null,heroMaxHealth:state.heroMaxHealth??null,armor:state.armor??null,
  refreshEntity:clone(state.refreshEntity??null),upgradeEntity:clone(state.upgradeEntity??null),refreshPriceInventory:clone(state.refreshPriceInventory??null),
  demonBaitInventory:clone(state.demonBaitInventory??null),
  purchaseResources:clone(state.purchaseResources??null),
  protectedHandSpawns:clone(state.protectedHandSpawns||[]),
  questRewardEntities:clone(state.questRewardEntities||[]),heroPowers:clone(state.heroPowers||[]),
  globalInfo:clone(_reqGlobalInfoState().select(state)),
  globalInfoKnownFields:_reqGlobalInfoState().fields(state),
  globalInfoKnown:state.globalInfoKnown??null,lastTavernSpell:clone(state.lastTavernSpell??null)};
}
function planningStateHash(state) {
  const globalInfo=state.globalInfo&&typeof state.globalInfo==='object'
    ?Object.fromEntries(Object.entries(state.globalInfo)
      .filter(([,value])=>Number.isFinite(value))
      .sort(([left],[right])=>left.localeCompare(right))):null;
  const data = {...(Number.isSafeInteger(state.requiredBoardSize)?{requiredBoardSize:state.requiredBoardSize}:{}),gameId:state.gameId??null,phase:state.phase??null,gold: Number.isFinite(state.gold) ? state.gold : null,
    availableRaces:state.availableRaces??null,poolObservationId:state.poolObservationId??state.observedPool?.id??null,
    wanderingSpellGroups:state.wanderingSpellGroups||[],
    combatSecrets:state.combatSecrets||[],combatSecretsUnknown:state.combatSecretsUnknown||[],
    playDeathObligations:state.playDeathObligations||[],
    turn: Number.isInteger(state.turn) ? state.turn : null,mode:state.mode??null,
    tier: Number.isInteger(state.tier) ? state.tier : null,
    maxTavernTier:state.maxTavernTier??state.game?.maxTavernTier??null,
    scheduledGold:state.scheduledGold??null,
    goldCap:state.goldCap??null,
    observedRecruitBaseGold:state.observedRecruitBaseGold??null,projectedRecruitBaseGold:state.projectedRecruitBaseGold??null,
    effectsVersion: state.effectsVersion ?? null,
    globalInfo,
    globalInfoKnown:state.globalInfoKnown??null,globalInfoKnownFields:_reqGlobalInfoState().fields(state),
    bloodGemStats:state.bloodGemStats??null,undeadPlayerBonus:state.undeadPlayerBonus??null,shopRaceBuffs:state.shopRaceBuffs??null,playerId:state.playerId??null,botPlayerId:state.botPlayerId??null,
    freeRefreshCount:state.freeRefreshCount??null,health:state.health??null,rawHealth:state.rawHealth??null,heroMaxHealth:state.heroMaxHealth??null,armor:state.armor??null,
    refreshEntity:state.refreshEntity??null,refreshPriceInventory:state.refreshPriceInventory??null,
    demonBaitInventory:state.demonBaitInventory??null,
    purchaseResources:state.purchaseResources??null,
    protectedHandSpawns:state.protectedHandSpawns||[],
    obligations: state.obligations || [],
    board: projectPlanningCounters(state.board),
    hand: projectPlanningCounters(state.hand),
    ...(state.tavernSpellDiscounts?{tavernSpellDiscounts:state.tavernSpellDiscounts}:{}),
    ...(state.freePurchaseAura?{freePurchaseAura:state.freePurchaseAura}:{}),
    ...(state.nextPurchaseGolden?{nextPurchaseGolden:state.nextPurchaseGolden}:{}),
    ...(state.ballerSaleCounter?{ballerSaleCounter:state.ballerSaleCounter}:{}),
    ...(state.turnBattlecryPrizes?.length?{turnBattlecryPrizes:state.turnBattlecryPrizes}:{}),
    shop: projectPlanningCounters(state.shop),
    trinkets:projectPlanningCounters(state.trinkets),
    questRewardEntities:projectPlanningCounters(state.questRewardEntities),
    questEntities:(state.questEntities||[]).map(q=>({...projectPlanningCounters([q])[0],
      RewardDbfId:Number.isFinite(q.RewardDbfId)?q.RewardDbfId:null,
      ProgressCurrent:Number.isFinite(q.ProgressCurrent)?q.ProgressCurrent:null,
      ProgressTotal:Number.isFinite(q.ProgressTotal)?q.ProgressTotal:null})),
    heroPowers: (state.heroPowers || []).map(power => ({
      ...projectPlanningCounters([power])[0], used: power.used ?? null,
      ...(power.cardId==='BG22_HERO_000p_Alt'?{tavernProjectile:power.tavernProjectile??null}:{}),
      cost: Number.isFinite(power.cost) ? power.cost : null })),
    lastTavernSpell:state.lastTavernSpell??null,flags: state.flags || {} };
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

const samePlanningState = (a, b) => planningStateHash(a) === planningStateHash(b);

// This is a terminal model projection, never an observed game snapshot. Only
// observations carried into the search can override the original combat side.
function projectCombatState(node, initial={}) {
  const reasons=node.boundaryReason&&!node.combatKnownBeforeReceipt?[node.boundaryReason]:[];
  if(node.combatObservationBoundary&&!node.combatKnownBeforeReceipt&&!reasons.length) reasons.push('terminal-effect-requires-observation');
  if(node.flags?.nativeBattlecryObservationRequired)reasons.push(node.flags.nativeBattlecryObservationRequired);
  if(node.flags?.tombPlayDeathObservationRequired)reasons.push('tomb-play-death-native-effects-require-observation');
  if(node.flags?.heroDestroyObservationRequired)reasons.push('hero-destroy-native-effects-require-observation');
  for(const source of node.flags?.combatParameterObservationRequired||[])
    if(node.board?.some(e=>(e.id??e.entityId)===source.entityId&&e.cardId===source.cardId
      &&require('../data/observed-values').active(e)))reasons.push(source.reason);
  if(node.board?.some(e=>e.statBounds))reasons.push('current-minion-stats-lower-bound-only');
  if (JSON.stringify(node.deity??null)!==JSON.stringify(initial.deity??null)
    &&!require('./deity-state').deitySecrets(node.deity).length)
    reasons.push('deity-combat-side-not-modeled');
  if (node.steps?.some(a=>a.kind==='heroPower'&&!(a.heroStatsExpected?.schema==='hero-current-stats/v1'
    &&node.flags?.heroCombatModeledUses?.[a.entityId]?.cardId===a.cardId
    &&node.flags.heroCombatModeledUses[a.entityId].targetId===a.target
    &&node.heroPowers?.some(p=>(p.id??p.entityId)===a.entityId&&p.cardId===a.cardId&&p.used===true))))
    reasons.push('hero-power-use-state-requires-observation');
  if(Number.isFinite(node.rawHealth)&&node.rawHealth<=0)reasons.push('hero-eliminated-before-combat');
  const {cloneSharingLive}=require('./state-semantics'),result={schemaVersion:1,scope:'modeled-recruit-side',
    status:reasons.length?'observation-boundary':'modeled',reasons,
    gameId:initial.gameId??null,turn:initial.turn??null,playerId:initial.playerId??null,
    stateRevision:initial.stateRevision??null,hand:cloneSharingLive(node.hand||[]),
    ...(require('./deity-state').deitySecrets(node.deity).length?{deity:cloneSharingLive(node.deity)}:{})};
  for(const field of ['heroPowers','trinkets','questEntities','questRewardEntities'])
    if(Object.hasOwn(initial,field)) result[field]=cloneSharingLive(node[field]??initial[field]);
  for(const field of ['combatSecrets','combatSecretsUnknown','demonBaitInventory'])
    if(Object.hasOwn(node,field)||Object.hasOwn(initial,field))
      result[field]=cloneSharingLive(Object.hasOwn(node,field)?node[field]:initial[field]);
  if(Number.isInteger(node.tier)&&Number.isInteger(initial.tier)) result.tier=node.tier;
  if(Number.isFinite(node.rawHealth))result.rawHealth=node.rawHealth;
  if(Number.isFinite(node.armor))result.armor=node.armor;
  result.endTurnState={};
  for(const key of ['shop','gold','handMax','lastTavernSpell','bloodGemStats','typeModifiers','mode','heroMaxHealth','scheduledGold','goldCap',
    'observedRecruitBaseGold','projectedRecruitBaseGold','shopRaceBuffs','freeRefreshCount',
    'availableRaces','ballerSaleCounter','turnBattlecryPrizes'])
    if(Object.hasOwn(node,key)||Object.hasOwn(initial,key))result.endTurnState[key]=cloneSharingLive(Object.hasOwn(node,key)?node[key]:initial[key]);
  for(const key of ['temporaryHeroKeywords','temporaryHeroCombatMarkers','temporaryStats','spellcraftRetentionRemaining','spellcraftRetentionInputs','nativeBeetleGrowthFloor','combatParameterObservationRequired','goldSpentRemainder'])if(node.flags?.[key])
    result.endTurnState.flags={...result.endTurnState.flags,[key]:cloneSharingLive(node.flags[key])};
  if(initial.globalInfoKnown===true && node.globalInfoKnown===true && node.globalInfo && typeof node.globalInfo==='object') {
    result.globalInfo=cloneSharingLive(node.globalInfo);result.globalInfoKnown=true;
  }else{
    const api=_reqGlobalInfoState(),initialFields=new Set(api.fields(initial)),keys=api.fields(node).filter(k=>initialFields.has(k));
    if(keys.length){result.globalInfo=Object.fromEntries(keys.map(k=>[k,node.globalInfo[k]]));result.globalInfoKnown=false;result.globalInfoKnownFields=keys;}
  }
  return result;
}

// Deterministic identities for newly modeled entities. Retained resources
// from an earlier projected turn keep their IDs; no client ID is created.
function projectedEntityId(state,prefix){
 const used=new Set([...(state.board||[]),...(state.hand||[]),...(state.shop||[]),...(state.trinkets||[])]
  .map(e=>e.id??e.entityId));
let id=prefix,index=0;while(used.has(id))id=prefix+':'+(++index);return id;
}
function observedDeployments(ctx,candidates){
 return new Map(candidates.filter(c=>c.action.kind==='play'&&c.addBoard&&!c.action.magneticOnly
  &&!c.terminal&&!c.modelBoundary&&!ctx.board.some(e=>e.id===c.addBoard.id)
  &&[...ctx.hand,...ctx.shop].some(e=>e.id===c.addBoard.id&&e.cardId===c.addBoard.cardId))
  .map(c=>[c.addBoard.id,c.addBoard]));
}
function deployedEntity(node,target,playerId){
 const entity=node.board.find(e=>e.id===target.id&&e.tags.CONTROLLER===playerId&&e.tags.ZONE==='PLAY'),
  plays=(node.steps||[]).filter(a=>a.kind==='play'&&a.entityId===target.id);
 if(!entity||!plays.length)return null;
 if(entity.cardId===target.cardId)return entity;
 const origin=entity.currentCopiedFormOrigin,expected=origin?.expected;
 if(origin?.schema!=='bound-current-copied-form/v1'||expected?.schema!=='copied-form/v1'
  ||expected.source.id!==target.id||expected.source.cardId!==target.cardId
  ||expected.source.cardType!=='MINION'||expected.source.controller!==playerId||expected.source.zone!=='HAND'
  ||expected.target.cardId!==entity.cardId||expected.target.cardType!=='MINION'
  ||expected.target.controller!==playerId||expected.target.zone!=='PLAY'||entity.tags.CARDTYPE!=='MINION')return null;
 const identityKeys=['id','cardId','cardType','controller','zone'];
 return plays.some(a=>a.cardId===target.cardId&&a.target===expected.target.id&&a.copiedFormExpected?.schema==='copied-form/v1'
  &&['source','target'].every(side=>identityKeys.every(key=>a.copiedFormExpected[side]?.[key]===expected[side][key])))?entity:null;
}
// Shared late binding to an observed body's real projected deployment. The
// effect itself stays with the supplied original candidate provider and T.
function afterDeploymentCandidate({ctx,target,targets=target?[target]:[],action,cost,durationMs,build,handEntity=null,sampled=false}){
 const cache=new WeakMap(),resolve=(node,options)=>{
  if(!targets.some(target=>deployedEntity(node,target,ctx.playerId)))return null;
  if(!cache.has(node)){const c=build(node,options);cache.set(node,c?.cost===cost?c:null);}
  return cache.get(node);
 };
 return {action,cost,utility:0,durationMs,terminal:false,forecastOnly:true,...(handEntity!=null?{handEntity}:{}),
  candidateForState:resolve,
  actionForState:(node,options)=>{const c=resolve(node,options);return c?.actionForState?c.actionForState(node,options):c?.action??null;},
  validate:node=>{const c=resolve(node);return !!c&&(!c.validate||c.validate(node));},
  terminalForState:node=>{const c=resolve(node);return c?.terminalForState?c.terminalForState(node):c?.terminal??true;},
  repeatableForState:node=>resolve(node)?.repeatableForState?.(node)??false,
  boundedOutcomesFor:(node,options)=>resolve(node)?.boundedOutcomesFor?.(node,options)??null,
  ...(sampled?{chanceOutcomeFor:(node,sample)=>resolve(node)?.chanceOutcomeFor?.(node,sample)??null}:{}),apply:()=>false};
}
function chooseSubsets(items,k){
 if(k===0)return [[]];
 if(k>items.length)return [];
 if(k===items.length)return [items.slice()];
 const out=[];
 for(let i=0;i<=items.length-k;i++){
  for(const rest of chooseSubsets(items.slice(i+1),k-1))out.push([items[i],...rest]);
 }
 return out;
}
module.exports = { projectPlanningCounters, projectPlayerObservations, planningStateHash, samePlanningState, projectCombatState, projectedEntityId, isGeneratedProjection, observedDeployments, deployedEntity, afterDeploymentCandidate, chooseSubsets };
