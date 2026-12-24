'use strict';
const _reqAttributedStatMarks = () => require('./season15/attributed-stat-marks');
const _reqFelboarSpellCounter = () => require('./felboar-spell-counter');
const _reqMinionAcquisitionNative = () => require('./minion-acquisition-native');
const _reqBountyRepeat = () => require('./bounty-repeat');
const _reqMagneticEffects = () => require('./magnetic-effects');
const _reqTavernSpellPrimary = () => require('./tavern-spell-primary');
const _reqSpellTriggerSource = () => require('./spell-trigger-source');
const _reqGeneratedTavernCast = () => require('./generated-tavern-cast');
const _reqSpellSpecialists = () => require('./spell-specialists');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqTrinketSpellCast = () => require('./trinket-spell-cast');
const _reqDataBloodGemFamily = () => require('../data/blood-gem-family');
const _reqFirstSpellRepeat = () => require('./first-spell-repeat');
const _reqDataEffects = () => require('../data/effects');
const _reqStatAssignmentPrimary = () => require('./stat-assignment-primary');
const _reqEachTypeSpellGrowth = () => require('./each-type-spell-growth');
const _reqTargets = () => require('./targets');
const _reqKeywordStew = () => require('./keyword-stew');
const _reqTrinketSpecialists = () => require('./trinket-specialists');
const _modUtil = require('node:util');

// Frozen public guide identities constrain these rules; only currently visible
// resources and recipients are projected. Generated attachments/random targets
// end the forecast after their independently known prefix.
const {ruleMatches}=require('./guide-strategy');
const {spellTriggerSource}=_reqSpellTriggerSource();
const IDS=new Set(['BG35_883','BG35_883_G','BG30_121','BG30_121_G','BG36_510','BG36_510_G',
 'BG32_892','BG32_892_G','BG31_871','BG31_871_G','BG33_826','BG33_826_G','BG36_853','BG36_853_G','BG36_762','BG36_762_G','BG34_692','BG34_692_G','BG36_640','BG36_640_G']);
const handledIds=new Set([...IDS,...require('./targeted-spell-hand-growth').IDS]);
const id=e=>e.id??e.entityId;
const {active,present}=require('../data/observed-values');
const bonusKeywords=require('../data/current-bonus-keywords');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const plain=s=>String(s||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const SELF_SOURCE_PRIMARY_REASONS=new Set([
 'current-turn-spell-parameters-require-observation',
 'primary-tavern-spell-current-identity-unobserved',
 'primary-tavern-spell-rule-unbound',
 'primary-tavern-spell-current-source-unobserved',
 'primary-current-bounty-mark-unobserved',
 'primary-tavern-spell-branch-unbound',
 'primary-tavern-spell-effect-parameters-changed',
 'primary-tavern-spell-current-text-changed',
]);
let _cer,_gss,_hgs,_ss,_sdk,_db,_ds,_gmr,_src,_sqr,_tsc,_et,_bgf;
const cerMod=()=>_cer??(_cer=require('../data/current-effective-races'));
const gssMod=()=>_gss??(_gss=require('./guide-spell-source'));
const hgsMod=()=>_hgs??(_hgs=require('./hand-gem-strength'));
const ssMod=()=>_ss??(_ss=require('./state-semantics'));
const sdkMod=()=>_sdk??(_sdk=require('./sdk-end-turn'));
const dbMod=()=>_db??(_db=_reqSpellSpecialists().deepBlues);
const dsMod=()=>_ds??(_ds=require('./deity-state'));
const gmrMod=()=>_gmr??(_gmr=require('./guide-magnetic-receipt'));
const srcMod=()=>_src??(_src=_reqSpellRuntimeContext());
const sqrMod=()=>_sqr??(_sqr=require('./quest-growth-models').statQuestReceipt);
const tscMod=()=>_tsc??(_tsc=_reqTrinketSpellCast());
const etMod=()=>_et??(_et=require('./effect-transition'));
const bgfMod=()=>_bgf??(_bgf=_reqDataBloodGemFamily());
// Shared recipient policy from the fixed simulator. Callers own how many gem
// events occurred; generated overflow and a held spell have different hooks.
function roogugCallback(recipient,{board,owner,cardFor,picker,applyGem}){
 if(!['BG28_583','BG28_583_G'].includes(recipient.cardId))return null;
 if(!picker||!ruleMatches(recipient,{cardFor}))return 'guide-rugugug-random-target-requires-observation';
 const targets=roogugTargets(board,owner);
 if(!targets.length)return null;
 const index=picker(targets.length);if(!Number.isInteger(index)||!targets[index])return 'guide-random-scenario-invalid';
 return applyGem(targets[index],recipient.cardId.endsWith('_G')?2:1,id(recipient));
}
const roogugTargets=(board,owner)=>board.filter(e=>!['BG28_583','BG28_583_G'].includes(e.cardId)&&e.tags.CONTROLLER===owner);
function roogugCopyCount(recipient,{board,owner,cardFor}){
 return recipient?.tags?.CONTROLLER===owner&&active(recipient)&&['BG28_583','BG28_583_G'].includes(recipient.cardId)
  &&ruleMatches(recipient,{cardFor})&&roogugTargets(board,owner).length?(recipient.cardId.endsWith('_G')?2:1):0;
}
const race=(e,r,cardFor,ctx)=>{const races=cerMod().read(e,ctx,cardFor)?.races;
 return races?races.includes(r)||races.includes('ALL'):null;};
function forecastGuideSpell(draft,effect,targetId,cardFor,spell,singleCast,{guideScenarioPicker=null,teaScenarioPicker=null,cards=null,afterGuideCast=null,magneticRandom=null,heldGemRandom=null,skipMagneticNative=false,castStages=null,projectCastPrimary=null,forecastBudget=null}={}){
 const expired=stage=>forecastBudget&&forecastBudget.now(stage)>=forecastBudget.deadline;
 if(expired('guide-spell.begin'))return {status:'observation-boundary',reasons:['admissible-time-budget'],castCount:0};
 const currentTypeFacts=new Map(),currentRace=(e,r,ctx)=>{
  const observed=cerMod().read(e,ctx,cardFor);if(!observed)return null;
  currentTypeFacts.set(id(e),{entityId:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,...observed});
  return observed.races.includes(r)||observed.races.includes('ALL');
 };
 const bounty=_reqBountyRepeat().inspect(draft,spell,cardFor);
 if(bounty.status!=='known')return bounty;
 const firstRepeat=_reqFirstSpellRepeat(),first=firstRepeat.inspect(draft,spell,cardFor);
 if(first.status!=='known')return first;
 const handGrowth=require('./targeted-spell-hand-growth');
 const {CAPTAINS:captains,INQUISITORS:inquisitors,DREADGUARDS:dreadguards,currentCastEngine}=gssMod(),
  source=spellTriggerSource(spell,cardFor),heroTavernCast=source==='tavern'
  &&(!spell?.projectionOnly||spell.castOrigin?.castSource==='hero');
 const engines=(draft.board||[]).filter(e=>handledIds.has(e.cardId)&&active(e)&&handGrowth.scope(e,targetId,cardFor)!==false
  &&(!currentCastEngine(e.cardId)||heroTavernCast&&((draft.clientBuild??draft.game?.clientBuild)===260747||(draft.clientBuild??draft.game?.clientBuild)===258741)));
 const gem=bgfMod().isGem(spell?.cardId),target=(draft.board||[]).find(e=>id(e)===targetId);
 if(!castStages&&((draft.clientBuild??draft.game?.clientBuild)===260747||(draft.clientBuild??draft.game?.clientBuild)===258741)
  && ['BG37_110','BG37_110_G'].includes(target?.cardId)&&active(target)
  && target.tags?.TAG_SCRIPT_DATA_NUM_1!==0){
  return {status:'observation-boundary',reasons:['ossifier-summon-and-charge-require-observation']};
 }
 // Global repeat modifiers can exist without any minion guide engine. The
 // standalone fast path must preserve the same observation boundary.
 if([...(draft.board||[]),...(draft.trinkets||[]),...(draft.questRewardEntities||[]),...(draft.heroPowers||[])]
  .some(e=>active(e)&&!IDS.has(e.cardId)&&!firstRepeat.handles(e,draft,first.sources)&&!firstRepeat.inactiveDuringRecruit(e,draft,cardFor)&&/法术.{0,20}(?:额外施放|施放两次|施放三次|再次施放)/.test(plain(cardFor(e.cardId)?.text))))
  return {status:'observation-boundary',reasons:['guide-spell-additional-repeat-unmodeled']};
 if(!engines.length&&!gem&&bounty.casts===1&&!first.sources.length&&!afterGuideCast&&!castStages){
  if(expired('guide-spell.single-cast'))return {status:'observation-boundary',reasons:['admissible-time-budget'],castCount:0,requestedCastCount:1};
  return singleCast(draft,effect,{castIndex:0,requestedCastCount:1});
 }
 const unknown=reason=>({status:'observation-boundary',reasons:[reason]});
 const targeted=targetId!=null,owner=draft.playerId??target?.tags?.CONTROLLER??spell?.tags?.CONTROLLER;
 const shopTarget=(draft.shop||[]).find(e=>id(e)===targetId),boundShopSelector=targeted&&shopTarget
  &&shopTarget.tags?.CONTROLLER===draft.botPlayerId&&shopTarget.tags.ZONE==='PLAY'&&shopTarget.tags.CARDTYPE==='MINION'
  &&(['stats','stats-and-toggle-keyword'].includes(effect?.kind)&&effect.allowTavernTarget===true
   ||effect?.kind==='stat-assignment'&&effect.statAssignmentSource&&effect.statAssignmentSource.mode!=='highest'
   ||effect?.eonarSelection?.targetId===targetId||effect?.acquisitionSelection?.status==='bound'&&effect.acquisitionSelection.target?.entityId===targetId
   ||effect?.natureSelection?.status==='bound'&&effect.natureSelection.selectedTargetId===targetId);
 if(!Number.isSafeInteger(owner)||spell?.tags?.CONTROLLER!==owner
  ||targeted&&!boundShopSelector&&(!target||target.tags?.CONTROLLER!==owner||target.tags.ZONE!=='PLAY'||target.tags.CARDTYPE!=='MINION')
  ||!targeted&&(!(effect?.kind==='stats-all-friendly'||['set-armor','stats-deity','stats-leftmost-friendly','gain-gold','schedule-gold','increase-gold-cap','gain-free-refresh','cast-callbacks-only','persistent-all-shop-stats','current-shop-stats'].includes(effect?.kind)||effect?.tribalSelection?.status==='bound'||effect?.fourSelection?.status==='bound'||effect?.acquisitionSelection?.status==='bound')||(draft.board||[]).some(e=>e.tags?.CONTROLLER!==owner)))
  return unknown('guide-spell-source-or-target-owner-unverified');
 if(source==='unknown')return unknown('guide-spell-source-unverified');
 const sources=[...bounty.sources,...first.sources],engineBindings=new Set(),firedGuideEngines=new Set();
 for(const e of engines){
  const bound=handGrowth.IDS.has(e.cardId)?handGrowth.inspect(draft,e,cardFor)
   :gssMod().inspectGuideSpellSource(e,cardFor,owner,draft.clientBuild??draft.game?.clientBuild);
  if(!bound)
   return unknown('guide-spell-engine-rule-or-parameters-changed:'+e.cardId);
  sources.push(bound);engineBindings.add(bound);
 }
 let casts=bounty.casts;
 // Friendly-target repeats and attachments are separate from a legal Bob
 // selector. Glambot can attach to a shop Mech, whose receipt is not modeled.
 if(boundShopSelector&&engines.some(e=>['BG36_853','BG36_853_G'].includes(e.cardId))){
  const mech=currentRace(shopTarget,'MECH',draft);
  if(mech===null)return unknown('guide-shop-target-current-type-unobserved');
  if(mech)return unknown('guide-shop-target-magnetic-callback-unmodeled');
 }
 if(gem){
  if(spell.tags?.ZONE!=='HAND')return unknown('guide-blood-gem-hand-source-unverified');
 }
 casts=gssMod().primaryCastCount(sources,{casts,targeted:!!target,gem})+first.extraCasts;
 let primary=effect,gemPrimarySource=null,gemKeyword=null;
 if(gem){
  const strength=draft.bloodGemStats,c=cardFor('BG20_GEM');
  if(!strength||![strength.attack,strength.health].every(integer)||c?.dbfId!==70136
   ||c.type!=='Spell'||c.set!=='Battlegrounds'||plain(c.text)!=='使一个随从获得+{0}/+{1}。')
   return unknown('guide-blood-gem-current-strength-unobserved');
  const handBinding=hgsMod().inspect(draft,cardFor);
  if(handBinding.status!=='known')return handBinding;
  gemPrimarySource=gssMod().inspectBloodGemSource(spell,cardFor,owner,strength,handBinding,
   {context:draft,projection:draft.flags?.gemQualityHandSources?.[id(spell)]});
  if(!gemPrimarySource)return unknown('guide-blood-gem-current-primary-unbound');
  sources.push(...handBinding.sources);
  if((draft.board||[]).some(e=>active(e)&&['BG32_432','BG32_432_G'].includes(e.cardId)
    &&(draft.phase==='combat'||plain(cardFor(e.cardId)?.text)!==`你在战斗中的鲜血宝石使随从获得的属性值变为${e.cardId.endsWith('_G')?'三':'两'}倍。`)))
   return unknown('guide-blood-gem-strength-multiplier-unmodeled');
  const strengthUsed=gemPrimarySource.handStrength??gemPrimarySource.strength;
  primary={...effect,kind:'native-held-blood-gem',attack:strengthUsed.attack,health:strengthUsed.health,scalesWithBloodGemBuff:false,
   ...(heldGemRandom?{heldGemRandom}:{})};
 }
 const gemMultiplierUnmodeled=()=>state.board.some(e=>active(e)&&['BG32_432','BG32_432_G'].includes(e.cardId)
  &&(state.phase==='combat'||plain(cardFor(e.cardId)?.text)!==`你在战斗中的鲜血宝石使随从获得的属性值变为${e.cardId.endsWith('_G')?'三':'两'}倍。`));
 // Brain contexts include strategy callbacks (copies/cardFor/brain). Effects
 // operate on data only; the shared projection retains live resource state
 // without cloning or invoking those callbacks.
 const isolatedPrimary=!projectCastPrimary&&(primary.kind==='native-held-blood-gem'
  ||primary.nativeCurrentStats&&['stats','stats-all-friendly','stats-leftmost-friendly'].includes(primary.kind));
 // These native primaries copy their input before effects run. The initial
 // read projection can share rows until their isolated nextState is adopted.
 let state={...require('./state-semantics').makeSearchState(draft,{copyValues:!isolatedPrimary,shareLiveObservations:true}),phase:draft.phase??null},events=[],castCount=0,
  gemStrengthUsed=gem,boardOrder=null,visibleShopUsed=false,undeadBonusUsed=false,
  targetedTeaSelection=null,teaChoiceUnknown=false,teaBonusUnknown=false;
 firstRepeat.apply(state,first.sources);
 const reportedSources=()=>projectCastPrimary&&casts===1?sources.filter(s=>!engineBindings.has(s)
  ||s.entityId!==targetId||s.cardId!==target?.cardId||firedGuideEngines.has(s.entityId)
  ||state.board.some(e=>id(e)===s.entityId&&e.cardId===s.cardId)):sources;
 const unpricedPrinted=new Map(),nagaQuality=new Map(),nagaCounters=new Map(),parameterSources=new Map(),nativeCastSources=new Map(),
  selfUnpriced=new Map(),generatedCasts=[],generatedPrimaries=[],generatedPrimaryReasons=[],spellGeneratedResources=[];
 const observedInputs=()=>({...gemStrengthUsed?{bloodGemStats:{...draft.bloodGemStats}}:{},...boardOrder?{boardOrder}:{},
  ...(generatedCasts.length?{generatedCasts,heroTavernCastCount:(source==='tavern'?castCount:0)+generatedCasts.reduce((n,c)=>n+(c.castSource==='hero'?c.castCount:0),0)}:{}),
  ...(generatedPrimaries.length?{generatedPrimaries}:{}),
  ...(spellGeneratedResources.length?{spellGeneratedResources}:{}),
  ...(effect.nativeKeywordPrimary?{nativeKeywordPrimarySource:{sourceEntityId:id(spell),sourceCardId:spell.cardId,targetId,keywords:effect.keywords??[effect.keyword]}}:{}),
  ...(currentTypeFacts.size?{currentTypeRoster:[...currentTypeFacts.values()].sort((a,b)=>a.entityId-b.entityId)}:{}),
  ...(unpricedPrinted.size?{unpricedPrintedGrowth:[...unpricedPrinted.values()]}:{}),
  ...(nagaQuality.size?{nagaQualitySources:[...nagaQuality.values()]}:{}),
  ...(nagaCounters.size?{nagaCounterSources:[...nagaCounters.values()]}:{}),
  ...(parameterSources.size?{spellParameterSources:[...parameterSources.values()]}:{}),
  ...(nativeCastSources.size?{nativeCastSources:[...nativeCastSources.values()]}:{}),
  ...(selfUnpriced.size?{tavernSelfUnpricedSources:[...selfUnpriced.values()]}:{}),
  ...gemPrimarySource?{gemPrimarySource}:{},...visibleShopUsed?{shopPlayerId:state.botPlayerId}:{},
  ...(gemKeyword?{gemKeyword}:{}),
  ...(targetedTeaSelection?{targetedTeaSelection}:{}),
  ...undeadBonusUsed?{undeadPlayerBonus:{before:structuredClone(draft.undeadPlayerBonus),after:structuredClone(state.undeadPlayerBonus)}}:{}});
 const statOnlyPrimaryReasons=new Set(),siphonSources=new Map(),hooktailSources=new Map(),azeriteSources=new Map(),felboarSources=new Map(),deitySources=new Map(),portraitSources=new Map(),trinketSources=new Map(),eachTypeSources=new Map(),eachTypeSelections=[];
 const boundary=reason=>({status:'observation-boundary',reasons:[...new Set([...statOnlyPrimaryReasons,reason])],nextState:state,events,castCount,
  requestedCastCount:casts,guideSources:reportedSources(),...observedInputs(),...(siphonSources.size?{spellSiphonSources:[...siphonSources.values()]}:{}),
  ...(hooktailSources.size?{hooktailSources:[...hooktailSources.values()]}:{}),
  ...(azeriteSources.size?{azeriteSources:[...azeriteSources.values()]}:{}),
  ...(deitySources.size?{deitySpellSources:[...deitySources.values()]}:{}),
  ...(trinketSources.size?{trinketCastSources:[...trinketSources.values()]}:{}),
  ...(portraitSources.size?{deityPortraitSources:[...portraitSources.values()]}:{}),
  ...(eachTypeSources.size?{eachTypeCastSources:[...eachTypeSources.values()],eachTypeSelections}:{}),
  ...(felboarSources.size?{felboarSources:[...felboarSources.values()]}:{}),knownPrefix:true});
 // A completed primary owns its observed prefix, even when later callbacks or
 // mandatory casts are unfinished. Before the first primary there is no cast
 // result to expose as a usable zero-effect transition.
 const budgetBoundary=()=>castCount?boundary('admissible-time-budget')
  :{status:'observation-boundary',reasons:['admissible-time-budget'],castCount:0,requestedCastCount:casts};
 const change=(zone,entityId,attack,health,trigger,sourceEntityId)=>{
  const list=state[zone]||[],unit=list.find(e=>id(e)===entityId);
  if(!unit||list.filter(e=>id(e)===entityId).length!==1||!integer(entityId)||entityId<=0||unit.tags?.CARDTYPE!=='MINION'
   ||unit.tags.ZONE!==(zone==='hand'?'HAND':'PLAY')
   ||(zone==='shop'?(!integer(state.botPlayerId)||state.botPlayerId<=0||state.botPlayerId===owner||unit.tags.CONTROLLER!==state.botPlayerId):unit.tags.CONTROLLER!==owner)
   ||![unit.tags?.ATK,unit.tags?.HEALTH,attack,health,unit.tags.ATK+attack,unit.tags.HEALTH+health].every(integer))return false;
  state[zone]=list.map(e=>id(e)!==entityId?e:{...e,tags:{...e.tags,ATK:e.tags.ATK+attack,HEALTH:e.tags.HEALTH+health}});
  if(zone==='shop')visibleShopUsed=true;
  events.push({kind:zone==='shop'?'permanent-shop-stats':'permanent-stats',zone,targetId:entityId,
   targetCardId:unit.cardId,attack,health,trigger,sourceEntityId});return true;
 };
 const applyGuideEngine=engine=>{
   firedGuideEngines.add(id(engine));
   const cid=engine.cardId;
   if(inquisitors.has(cid)){
    if(spell.projectionOnly)return boundary('dream-inquisitor-generated-cast-requires-observation');
    const actor=state.board.find(e=>id(e)===id(engine)),times=cid.endsWith('_G')?2:1,
     {TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health}=sources.find(s=>s.entityId===id(engine)).parameters,
     eligible=[];
    for(const unit of state.board){
     const demon=currentRace(unit,'DEMON',state);
     if(demon===null)return boundary('dream-inquisitor-effective-type-unobserved');
     if(demon)eligible.push(id(unit));
    }
    const nativeCards=cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),
     price=require('./life-payment').plan({...state,price:times});
    if(!price?.allowed)return boundary('dream-inquisitor-life-payment-unavailable');
    if(!eligible.length)return boundary('dream-inquisitor-demon-roster-unobserved');
    const before={rawHealth:state.rawHealth,armor:state.armor};
    const sequence=Array.from({length:times},()=>eligible.map((targetId,index)=>({
     targetId,targetZone:'BOARD',attack,health,...(index===0?{heroDamageBefore:1}:{}),
    }))).flat();
    const applied=sdkMod().project(state,actor,{cards:nativeCards,projectedOrder:true,primaryStatSequence:sequence});
    if(applied.status==='random-branch')return applied;
    if(applied.status!=='modeled'||applied.unpriced?.length)return boundary(applied.reason??applied.unpriced?.[0]??'dream-inquisitor-damage-callback-unobserved');
    events.push(...applied.events,{kind:'dream-inquisitor-damage',sourceEntityId:id(engine),sourceCardId:cid,
     hits:times,before,after:{rawHealth:state.rawHealth,armor:state.armor}});
    for(const targetId of eligible)events.push({kind:'dream-inquisitor-attribution',sourceEntityId:id(engine),targetId,
     expectedAttack:attack*times,expectedHealth:health*times});
   }
   if(dreadguards.has(cid)){
    if(spell.projectionOnly)return boundary('dreadguard-generated-cast-requires-observation');
    const recipientIds=[],mealIds=[];
    for(const unit of state.board){
     if(id(unit)===id(engine))continue;
     const demon=currentRace(unit,'DEMON',state);
     if(demon===null)return boundary('dreadguard-effective-type-unobserved');
     if(demon)recipientIds.push(id(unit));
    }
    for(const offer of state.shop||[])if(offer.tags?.CARDTYPE==='MINION'&&offer.tags.ZONE==='PLAY'
      &&offer.tags.CONTROLLER===state.botPlayerId)mealIds.push(id(offer));
    if(recipientIds.length&&mealIds.length){
     events.push({kind:'dreadguard-consume',sourceEntityId:id(engine),sourceCardId:cid,recipientIds,mealIds,
      factor:cid.endsWith('_G')?2:1});
     statOnlyPrimaryReasons.add('dreadguard-actual-eater-and-shop-meal-require-observation');
    }
   }
   if(captains.has(cid)){
    if(spell.projectionOnly)return boundary('pirate-spell-captain-generated-cast-requires-observation');
    const {TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health}=sources.find(s=>s.entityId===id(engine)).parameters;
    const count=cid.endsWith('_G')?2:1;
    for(const unit of state.board){
     const pirate=currentRace(unit,'PIRATE',state);
     if(pirate===null)return boundary('pirate-spell-captain-effective-type-unobserved');
     if(pirate&&!change('board',id(unit),attack*count,health*count,'pirate-spell-captain',id(engine)))
      return boundary('pirate-spell-captain-stats-unobserved');
    }
   }
   if(handGrowth.IDS.has(cid)){
    const growth=handGrowth.apply(state,state.board.find(e=>id(e)===id(engine)),cardFor,{cards});
    if(growth.status!=='known')return boundary(growth.reason||'targeted-hand-growth-unmodeled');
    events.push(...growth.events);
   }
   if(['BG36_640','BG36_640_G'].includes(cid)&&id(engine)===targetId){
    const tea=require('./sdk-targeted-tea').project(state,state.board.find(e=>id(e)===id(engine)),cardFor,{scenarioPicker:teaScenarioPicker,spellCardId:spell.cardId,cards});
    if(tea.selection)targetedTeaSelection=tea.selection;
    if(tea.status==='observation-boundary'){
     if(tea.reason!=='targeted-tea-recipient-subset-unobserved')return boundary(tea.reason);
     teaChoiceUnknown=true;
    }else if(tea.status==='modeled'){
     state=tea.nextState;events.push(...tea.events);teaBonusUnknown||=!tea.bonusKnown;teaChoiceUnknown||=tea.selectionUnknown;
    }
   }
   if(['BG36_510','BG36_510_G'].includes(cid)&&id(engine)===targetId){
    const row=(state.board||[]).slice().sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
    if(row.some((e,i)=>e.tags?.ZONE_POSITION!==i+1||e.tags.CONTROLLER!==owner
      ||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION')
     ||new Set(row.map(id)).size!==row.length)return boundary('guide-adjacency-unobserved');
    boardOrder=row.map(e=>({entityId:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,position:e.tags.ZONE_POSITION}));
    const strength=state.bloodGemStats;
    if(!strength||![strength.attack,strength.health].every(integer))return boundary('guide-blood-gem-current-strength-unobserved');
    if(gemMultiplierUnmodeled())return boundary('guide-blood-gem-strength-multiplier-unmodeled');
    const next=require('./state-semantics').makeSearchState({...state,board:row}),
     actor=next.board.find(e=>id(e)===id(engine)),native=require('./sdk-end-turn').project(next,actor,
      {cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),projectedOrder:true,random:magneticRandom,
       spellCast:{targetId:id(actor),targetZone:'BOARD',spellCardId:spell.cardId}});
    if(native.status==='random-branch')return native;
    if(native.status!=='modeled')return boundary(native.reason||'guide-sentinel-gem-native-unobserved');
    state=next;gemStrengthUsed=true;
    events.push(...(native.events||[]).map(event=>({...event,
     kind:event.kind??(event.lifetime==='until-next-turn'?'temporary-stats':'permanent-stats'),
     sourceEntityId:event.sourceEntityId??id(engine),sourceCardId:event.sourceCardId??cid,trigger:'sdk-sentinel-gems'})));
    if(native.unpriced?.length)return boundary(native.unpriced[0]);
   }
   if(['BG36_762','BG36_762_G'].includes(cid)&&id(engine)===targetId){
    const rule=sources.find(s=>s.entityId===id(engine)).parameters,actor=state.board.find(e=>id(e)===id(engine)),
     atk=rule.TAG_SCRIPT_DATA_NUM_1,hp=rule.TAG_SCRIPT_DATA_NUM_2,
     shopMinions=(state.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION'||cardFor(e.cardId)?.type==='Minion'),
     validShop=[],invalidShop=[];
    for(const e of shopMinions){
     const eid=id(e);
     if(integer(eid)&&eid>0&&(state.shop||[]).filter(x=>id(x)===eid).length===1
      &&e.tags?.CARDTYPE==='MINION'&&e.tags.ZONE==='PLAY'
      &&integer(state.botPlayerId)&&state.botPlayerId>0&&state.botPlayerId!==owner&&e.tags.CONTROLLER===state.botPlayerId
      &&[e.tags.ATK,e.tags.HEALTH,atk,hp,e.tags.ATK+atk,e.tags.HEALTH+hp].every(integer))validShop.push(e);
     else invalidShop.push(e);
    }
    if(validShop.length){
     const result=require('./hand-keyword-primary').projectNative(state,
      {attack:atk,health:hp,duration:'permanent'},null,actor,cardFor,
      {cards,stats:true,applyKeyword:false,statOperations:validShop.map(e=>({targetId:id(e),targetZone:'SHOP',attack:atk,health:hp}))});
     if(!result.nextState)return boundary(result.reason||result.reasons?.[0]||'guide-shop-recipient-stats-unobserved');
     state=result.nextState;visibleShopUsed=true;
     events.push(...(result.events||[]).map(({primarySpellEffect,...event})=>({...event,
      kind:event.zone==='shop'?'permanent-shop-stats':event.kind,
      sourceEntityId:event.sourceEntityId??id(engine),sourceCardId:event.sourceCardId??cid,trigger:'guide-demon-shop-growth'})));
     if(result.status!=='deterministic')return boundary(result.reason||result.reasons?.[0]||'guide-shop-native-callback-unobserved');
    }
    if(invalidShop.length)return boundary('guide-shop-recipient-stats-unobserved');
   }
   if(['BG34_692','BG34_692_G'].includes(cid)&&source==='tavern'){
    const proof=state.undeadPlayerBonus,attack=sources.find(s=>s.entityId===id(engine)).parameters.TAG_SCRIPT_DATA_NUM_1,bonus=proof?.attack;
    if(!require('./undead-player-bonus').ready(proof)||proof.playerId!==owner||!integer(bonus+attack)
     ||state.turn!=null&&proof.turn!==state.turn||state.phase!=null&&proof.phase!==state.phase)return boundary('guide-undead-player-bonus-unobserved');
    // A missing identity/race observation is not a non-Undead recipient. Bind
    // the complete visible inventory before projecting this player's aura.
    const undeadTypes=new Map(),normalizeRace=require('../data/current-static-races').normalize;
    for(const zone of ['board','hand'])for(const e of state[zone]||[]){
     const card=cardFor(e.cardId),isMinion=zone==='board'||e.tags?.CARDTYPE==='MINION'||card?.type==='Minion',
      race=e.tags?.CARDRACE,printedRace=card?.tags?.CARDRACE,
      obsRace=race==null?null:normalizeRace(race),defRace=printedRace==null?null:normalizeRace(printedRace);
     // Power.log uses symbolic race names; the fixed card definition can
     // carry their numeric equivalents. Effective type still uses the
     // common observed modifier path below.
     if(!card||card.id!==e.cardId||!isMinion&&!['Spell','Battleground_spell'].includes(card.type))
      return boundary('guide-undead-recipient-race-unobserved');
     if(isMinion&&(card.type!=='Minion'||!Array.isArray(card.races)||e.tags?.CARDTYPE!=='MINION'
       ||e.tags.CONTROLLER!==owner||e.tags.ZONE!==(zone==='hand'?'HAND':'PLAY')
       ||race!=null&&(typeof obsRace!=='string'||obsRace!==defRace)))
      return boundary('guide-undead-recipient-race-unobserved');
     if(isMinion){const matches=currentRace(e,'UNDEAD',state);
      if(matches===null)return boundary('guide-undead-recipient-current-type-unobserved');undeadTypes.set(id(e),matches);}
    }
    for(const zone of ['board','hand'])for(const e of state[zone]||[])if(e.tags?.CARDTYPE==='MINION'&&undeadTypes.get(id(e))
     &&!change(zone,id(e),attack,0,'guide-undead-attack-growth',id(engine)))return boundary('guide-undead-recipient-stats-unobserved');
    state.undeadPlayerBonus={...proof,attack:bonus+attack};undeadBonusUsed=true;
    // The separately bound player aura proves this field even when other
    // globals remain unknown. Keep its new total available to later stages.
    state.globalInfo={...state.globalInfo,UndeadAttackBonus:bonus+attack};
    state.globalInfoKnownFields=[...new Set([...(state.globalInfoKnownFields||[]),'UndeadAttackBonus'])];
   }
   const mechTarget=['BG36_853','BG36_853_G'].includes(cid)&&target?currentRace(target,'MECH',state):false;
   if(mechTarget===null)return boundary('guide-magnetic-target-current-type-unobserved');
   if(mechTarget){
    const rule=sources.find(s=>s.entityId===id(engine)).parameters,count=cid.endsWith('_G')?2:1;
    for(let i=0;i<count;i++){
     const binding=_reqMagneticEffects().bindingFor(state,state.board.find(e=>id(e)===targetId),cardFor);
     if(binding&&!binding.exact)return boundary('guide-magnetic-global-local-order-unobserved');
     const merged=_reqMagneticEffects().attach(state,{hostId:targetId,attack:rule.TAG_SCRIPT_DATA_NUM_1,
      health:rule.TAG_SCRIPT_DATA_NUM_2,sourceCardId:'BG31_171t',sourceEntityId:id(engine)},cardFor,
      {cards,random:magneticRandom,nativeStats:!skipMagneticNative});
     if(!merged)return boundary('guide-magnetic-repeat-state-unobserved');
     if(merged.status==='random-branch')return merged;
     if(merged.status==='observation-boundary')return boundary(merged.reason);
     events.push(...require('./magnetic-effects').spellAttachmentEvents(merged,{sourceId:id(engine),sourceCardId:cid,
      target,attack:rule.TAG_SCRIPT_DATA_NUM_1,health:rule.TAG_SCRIPT_DATA_NUM_2}));
     if(skipMagneticNative)return boundary('guide-magnetic-native-callbacks-require-observation');
     if(merged.unpriced?.length)return boundary(merged.unpriced[0]);
     const callbacks=_reqMagneticEffects().unmodeledCallbacks(state,cardFor,{copiesExact:merged.copiesExact&&merged.copiesKnown});
     if(callbacks.length)return boundary('guide-magnetic-callback-requires-observation:'+callbacks.map(e=>e.cardId).join(','));
    }
   }

  return null;
 };
 const acceptResult=(base,{primaryCast=false,castIndex=0,metadataOnly=false}={})=>{
  if(base.status==='random-branch')return base;
  // Only the intrinsic stat-only callback is omitted. Its unknown amount
  // must not erase separately bound Glambot/Interpreter/etc. increments.
  // Keep the whole action terminal, with those gains still unpriced.
  const statOnlyButchering=primaryCast&&casts===1&&base.status==='observation-boundary'&&base.knownPrefix===true
   &&base.nextState&&effect.recruitDeathSpellExpected?.sourceCardId==='BG28_604'
   &&require('./butchering').statOnlyBoundary(base.reasons);
  if(statOnlyButchering)for(const reason of base.reasons)statOnlyPrimaryReasons.add(reason);
  const intrinsicFloor=statOnlyButchering||base.status==='observation-boundary'&&base.knownPrefix===true&&base.nextState&&base.reasons?.length>0
   &&base.reasons.every(r=>r==='intrinsic-play-stat-growth-unpriced'?base.unpricedPrintedGrowth?.length>0
    :r==='naga-spell-quality-update-requires-observation'&&base.nagaQualitySources?.length>0
     ||['four-friendly-subset-selection-unobserved','four-friendly-recipient-order-unobserved'].includes(r)&&base.primarySpellSource?.family==='generated-tavern-primary'
     ||base.nestedCastResults?.length>0&&['four-friendly-subset-selection-unobserved','four-friendly-recipient-order-unobserved','generated-tavern-spell-quality-unobserved','spell-generated-resource-requires-observation'].includes(r));
  // Mandatory repeats are one input. A prefix's intermediate countdown cannot
  // be required as the final receipt after the unmodeled consume suffix.
  if(!metadataOnly&&base.status!=='deterministic'&&(casts>1||base.nestedCastResults?.length||generatedCasts.length)&&(base.reasons||[]).some(r=>r.startsWith('felboar-')))
   return {status:'observation-boundary',reasons:['felboar-mandatory-repeat-crosses-consume-boundary'],requestedCastCount:casts};
  const stagePrefix=!primaryCast&&base.knownPrefix===true&&base.nextState;
  const localSelfPrefix=base.tavernSelfUnpricedSources?.length>0&&base.reasons?.length>0
   &&base.reasons.every(reason=>base.tavernSelfUnpricedSources.some(source=>source.reason===reason));
  if(!metadataOnly&&base.status!=='deterministic'&&!intrinsicFloor&&!stagePrefix){
   // A component without a declared usable prefix cannot be promoted to
   // one merely because earlier stages ran; its unknown suffix may consume.
   if(!primaryCast)return {...base,requestedCastCount:casts};
   return castIndex?boundary((base.reasons||[])[0]||'guide-primary-unmodeled')
    :base.knownPrefix?{...base,requestedCastCount:casts}:base;
  }
  for(const nested of base.nestedCastResults||[])acceptResult(nested,{metadataOnly:true});
  for(const source of base.guideSources||[])if(!sources.some(s=>s.entityId===source.entityId&&s.family===source.family))sources.push(source);
  generatedCasts.push(...base.generatedCasts||[]);generatedPrimaries.push(...base.generatedPrimaries||[]);
  spellGeneratedResources.push(...base.spellGeneratedResources||[]);
  if(base.primarySpellSource?.family==='generated-tavern-primary'&&base.fourRecipients?.primaryKnown===false)
   generatedPrimaryReasons.push(base.fourRecipients.selection==='unobserved-subset'?'four-friendly-subset-selection-unobserved':'four-friendly-recipient-order-unobserved');
  for(const source of base.unpricedPrintedGrowth||[])unpricedPrinted.set(source.entityId,source);
  for(const source of base.tavernSelfUnpricedSources||[])selfUnpriced.set(source.entityId+':'+source.reason,source);
  for(const source of base.nagaQualitySources||[]){nagaQuality.set(source.entityId,source);nagaCounters.delete(source.entityId);}
  for(const source of base.nagaCounterSources||[])if(!nagaQuality.has(source.entityId)){
   const old=nagaCounters.get(source.entityId);
   nagaCounters.set(source.entityId,old?{...old,afterProgress:source.afterProgress,casts:old.casts+(source.casts??1)}:source);
  }
  for(const source of base.spellParameterSources||[]){
   const previous=parameterSources.get(source.entityId);
   parameterSources.set(source.entityId,previous?require('./tavern-cast-parameters').merge(previous,source):source);
  }
  for(const source of base.nativeCastSources||[]){
   const previous=nativeCastSources.get(source.entityId);
   if(!previous)nativeCastSources.set(source.entityId,source);
   else if(source.globalGrowth){
    const {delta,after}=source.globalGrowth,accumulated=previous.globalGrowth;
    nativeCastSources.set(source.entityId,{...previous,globalGrowth:{...accumulated,after,
     delta:Object.fromEntries(Object.entries(delta).map(([key,amount])=>[key,accumulated.delta[key]+amount]))}});
   }
   else if(['magnetic-threshold','targeted-gem-mission','ossifier'].includes(source.rule))nativeCastSources.set(source.entityId,{...previous,
    remainingAfter:source.remainingAfter,casts:previous.casts+source.casts,
    ...(source.rule==='ossifier'?{summoned:previous.summoned+source.summoned}:{}),
    ...(source.qualityAfter?{qualityBefore:source.qualityBefore,qualityAfter:source.qualityAfter}:{})});
  }
  if(!metadataOnly){state=base.nextState;events.push(...base.events);if(primaryCast)castCount++;}
  if(base.undeadPlayerBonus)undeadBonusUsed=true;if(base.bloodGemStats)gemStrengthUsed=true;
  for(const source of base.spellSiphonSources||[]){const previous=siphonSources.get(source.attachmentId);
   siphonSources.set(source.attachmentId,previous?{...previous,casts:previous.casts+(source.casts??1)}:{...source,casts:source.casts??1});}
  for(const source of base.hooktailSources||[])if(!hooktailSources.has(source.entityId))hooktailSources.set(source.entityId,source);
  for(const source of base.azeriteSources||[])if(!azeriteSources.has(source.entityId))azeriteSources.set(source.entityId,source);
  for(const source of base.deitySpellSources||[])if(!deitySources.has(source.entityId))deitySources.set(source.entityId,source);
  for(const source of base.deityPortraitSources||[])if(!portraitSources.has(source.entityId))portraitSources.set(source.entityId,source);
  for(const source of base.trinketCastSources||[]){
   const previous=trinketSources.get(source.entityId);
   if(source.family==='before-cast-quality'&&previous)trinketSources.set(source.entityId,{...previous,
    casts:previous.casts+(source.casts??1),afterReady:source.afterReady,afterRemaining:source.afterRemaining,
    qualityDelta:Object.fromEntries(Object.entries(source.qualityDelta).map(([k,n])=>[k,previous.qualityDelta[k]+n]))});
   else if(source.family==='trinket-gem-countdown'&&previous)trinketSources.set(source.entityId,{...previous,
    remainingAfter:source.remainingAfter,casts:previous.casts+(source.casts??1),...(source.counterOutcome?{counterOutcome:source.counterOutcome}:{})});
   else if(['trinket-cast-resource','board-cast-resource'].includes(source.family)&&previous)trinketSources.set(source.entityId,{...previous,
    remainingAfter:source.remainingAfter,casts:previous.casts+source.casts,requested:previous.requested+source.requested});
   else if(source.family==='trinket-targeted-gold'&&previous)trinketSources.set(source.entityId,{...previous,
    remainingAfter:source.remainingAfter,casts:previous.casts+source.casts,goldGain:previous.goldGain+source.goldGain});
   else if(source.family==='trinket-spell-replacement'&&previous)trinketSources.set(source.entityId,{...previous,
    remainingAfter:source.remainingAfter,casts:previous.casts+source.casts,triggered:previous.triggered||source.triggered,
    ...(source.castInputs?{castInputs:[...previous.castInputs,...source.castInputs]}:{})});
   else if(source.family==='trinket-spell-quality'&&previous)trinketSources.set(source.entityId,{...previous,
    remainingAfter:source.remainingAfter,casts:previous.casts+source.casts,improvementRequired:source.improvementRequired});
   else if(!previous)trinketSources.set(source.entityId,source);
  }
  for(const source of base.eachTypeCastSources||[])eachTypeSources.set(source.entityId,source);
  eachTypeSelections.push(...base.eachTypeSelections||[]);
  if(base.boardOrder){
   if(boardOrder&&JSON.stringify(boardOrder)!==JSON.stringify(base.boardOrder))return boundary('guide-cast-board-order-changed');
   boardOrder=base.boardOrder;
  }
  for(const source of base.felboarSources||[]){
   const previous=felboarSources.get(source.entityId);
   if(previous&&(previous.afterRemaining!==source.beforeRemaining||previous.threshold!==source.threshold))
    return {status:'observation-boundary',reasons:['felboar-countdown-chain-contradiction']};
   felboarSources.set(source.entityId,previous?_reqFelboarSpellCounter().merge(previous,source):source);
  }

  return !metadataOnly&&stagePrefix&&!intrinsicFloor&&!localSelfPrefix?boundary((base.reasons||[])[0]||'guide-cast-stage-unmodeled'):null;
 };
 for(let n=0;n<casts;n++){
  if(expired('guide-spell.cast'))return budgetBoundary();
  if(castStages?.before){const issue=acceptResult(castStages.before(state),{castIndex:n});if(issue)return issue;}
  const gemKeywordRule=gem&&_reqDataBloodGemFamily().spec(spell.cardId);
  if(gemKeywordRule?.keyword){
   const recipient=(boundShopSelector?state.shop:state.board).find(e=>id(e)===targetId),eligible=recipient?currentRace(recipient,'QUILBOAR',state):null;
   gemKeyword={sourceCardId:spell.cardId,targetEntityId:targetId,keyword:gemKeywordRule.keyword,applied:eligible};
  }
  if(expired('guide-spell.primary'))return budgetBoundary();
  const base=singleCast(state,primary,{castIndex:n,requestedCastCount:casts});
  if(gem&&base.nativeHeldGemPrefix&&base.knownPrefix&&base.nextState){
   state=base.nextState;events.push(...(base.events||[]));castCount=n+1;
   return boundary(base.reasons?.[0]??'held-blood-gem-random-target-unobserved');
  }
  const issue=acceptResult(base,{primaryCast:true,castIndex:n});if(issue)return issue;
  const castPrimary=base.castPrimaryEffect??primary;
  if(castStages){
   for(const phase of ['onTavernSpellCast','afterTavernSpellCast']){
    for(const entity of castStages.roster?castStages.roster(state):state.board.slice()){
     if(!active(entity)||!castStages.phases(entity).includes(phase))continue;
     if(expired('guide-spell.board-callback'))return budgetBoundary();
     const guideEngine=engines.some(e=>id(e)===id(entity)&&e.cardId===entity.cardId),
      issue=guideEngine?applyGuideEngine(entity):acceptResult(castStages.board(state,castPrimary,entity,phase,n),{castIndex:n});
     if(issue)return issue;
    }
    if(expired('guide-spell.trinket-callback'))return budgetBoundary();
    const issue=acceptResult(castStages.trinkets(state,castPrimary,phase,n),{castIndex:n});if(issue)return issue;
   }
  }else for(const engine of engines){
   if(effect.recruitDeathSpellExpected&&!state.board.some(e=>id(e)===id(engine)&&active(e)))continue;
   if(expired('guide-spell.guide-callback'))return budgetBoundary();
   const issue=applyGuideEngine(engine);if(issue)return issue;
  }
  // Linked discards may resolve between mandatory casts. The caller inserts
  // the existing resource transition here; it does not supply a second spell
  // implementation or change the repeat count established above.
  if(afterGuideCast){
   if(expired('guide-spell.between-casts'))return budgetBoundary();
   const inserted=afterGuideCast(state,{castCount,requestedCastCount:casts});
   if(!inserted?.nextState)return boundary('guide-between-casts-resource-unmodeled');
   state=inserted.nextState;events.push(...(inserted.events||[]));
  }
 }
 if(teaChoiceUnknown)return boundary('targeted-tea-recipient-subset-unobserved');
 if(teaBonusUnknown)return boundary('targeted-tea-global-stat-bonus-unobserved');
 if(generatedPrimaryReasons.length)return boundary(generatedPrimaryReasons[0]);
 const partialGenerated=generatedCasts.find(c=>c.scope==='known-prefix-only');
 if(partialGenerated)return boundary(partialGenerated.reasons[0]??'generated-tavern-spell-prefix-only');
 if(spellGeneratedResources.length)return boundary('spell-generated-resource-requires-observation');
 const remainsPartial=unpricedPrinted.size||nagaQuality.size||selfUnpriced.size||statOnlyPrimaryReasons.size;
 return {status:remainsPartial?'observation-boundary':'deterministic',
  ...(remainsPartial?{knownPrefix:true,reasons:[...statOnlyPrimaryReasons,...(unpricedPrinted.size?['intrinsic-play-stat-growth-unpriced']:[]),
    ...(nagaQuality.size?['naga-spell-quality-update-requires-observation']:[]),...[...selfUnpriced.values()].map(source=>source.reason)]}:{}),
  nextState:state,events,castCount,
  ...(statOnlyPrimaryReasons.has('dreadguard-actual-eater-and-shop-meal-require-observation')?{requestedCastCount:casts}:{}),
  guideSources:reportedSources(),...observedInputs(),
  ...(siphonSources.size?{spellSiphonSources:[...siphonSources.values()]}:{}),...(hooktailSources.size?{hooktailSources:[...hooktailSources.values()]}:{}),
  ...(azeriteSources.size?{azeriteSources:[...azeriteSources.values()]}:{}),
  ...(deitySources.size?{deitySpellSources:[...deitySources.values()]}:{}),
  ...(portraitSources.size?{deityPortraitSources:[...portraitSources.values()]}:{}),
  ...(trinketSources.size?{trinketCastSources:[...trinketSources.values()]}:{}),
  ...(eachTypeSources.size?{eachTypeCastSources:[...eachTypeSources.values()],eachTypeSelections}:{}),
  ...(felboarSources.size?{felboarSources:[...felboarSources.values()]}:{})};
}

function deityExpectation(before,after,{includeUnchanged=false}={}){
 const {deityReady}=dsMod();
 if(!deityReady(before)||!deityReady(after)||['playerEntityId','playerId','cardId','dbfId'].some(k=>before[k]!==after[k]))return null;
 const attack=after.attack-before.attack,health=after.health-before.health;
 if(![attack,health].every(integer)||!includeUnchanged&&attack+health<=0)return null;
 return {before:structuredClone(before),after:structuredClone(after),attack,health,scope:'reserved-owned-player-resource'};
}
function spellExpectation(forecast,before,spell,targetId){
 if(!forecast.nextState)return null;
 const bonusKeywordEntries=bonusKeywords.entriesForBuild(before.clientBuild??before.game?.clientBuild);
 const primary=forecast.primarySpellSource,deepBluesProgression=dbMod().expectation(before,forecast.nextState,spell),
  toggle=primary?.effectKind==='stats-and-toggle-keyword',
  noStatChange=forecast.status==='deterministic'&&primary?.family==='tavern-spell-primary'&&primary.attack===0&&primary.health===0
   &&(forecast.castCount??1)===1&&!forecast.guideSources?.length&&!forecast.spellSiphonSources?.length
   &&!forecast.hooktailSources?.length&&!forecast.azeriteSources?.length&&!forecast.trinketCastSources?.length
   &&forecast.events?.length>0&&forecast.events.every(e=>e.kind==='permanent-stats'&&e.attack===0&&e.health===0);
 const primaryStatLifetimes=(forecast.events||[]).filter(e=>e.primarySpellEffect&&e.sourceEntityId===id(spell)&&e.sourceCardId===spell.cardId)
  .map(e=>({targetId:e.targetId,zone:e.zone,attack:e.attack,health:e.health,duration:e.lifetime}));
 const recipients=[];
 for(const zone of ['board','hand','shop'])for(const e of before[zone]||[]){
  if(e.tags?.CARDTYPE!=='MINION')continue;
  const next=(forecast.nextState[zone]||[]).find(u=>id(u)===id(e));
  if(!next||![e.tags.ATK,e.tags.HEALTH,next.tags.ATK,next.tags.HEALTH].every(integer))continue;
  const attack=next.tags.ATK-e.tags.ATK,health=next.tags.HEALTH-e.tags.HEALTH;
  const keywordChanges=bonusKeywordEntries.flatMap(([field,keyword])=>{
   const before=present(e.tags[keyword]),after=present(next.tags[keyword]);
   return before===after?[]:[{field,keyword,before,after}];}),threshold=next.nativeThresholdShield,
   thresholdBefore=threshold&&require('./threshold-keywords').inspect(e,before),
   thresholdChanged=threshold&&thresholdBefore?.remaining!==threshold.remaining;
  const expiring=(forecast.events||[]).filter(event=>event.targetId===id(e)&&(event.zone??'board')===zone
   &&(Object.hasOwn(event,'attack')||Object.hasOwn(event,'health')||event.kind==='temporary-stats')
   &&(event.kind==='temporary-stats'||event.duration==='until-next-turn'||event.lifetime&&event.lifetime!=='permanent')),
   uncertain=expiring.some(event=>event.lifetime&&event.lifetime!=='until-next-turn'||!integer(event.attack)||!integer(event.health)),
   retained=expiring.length?{attack:uncertain?null:Math.max(0,attack-expiring.reduce((n,event)=>n+event.attack,0)),
    health:uncertain?null:Math.max(0,health-expiring.reduce((n,event)=>n+event.health,0))}:null;
  if(forecast.statAssignmentSource&&(attack!==0||health!==0||id(e)===targetId)||attack>0||health>0||keywordChanges.length||thresholdChanged
   ||deepBluesProgression&&id(e)===targetId
   ||(forecast.conditionalKeywordSource?.eligible===true||forecast.nativeKeywordPrimarySource)&&id(e)===targetId
   ||(forecast.fourRecipients||forecast.tribalRecipients)&&zone==='board'||(forecast.handKeywordPrimarySource&&zone==='board'||toggle)&&id(e)===targetId||noStatChange&&zone==='board'&&(primary.effectKind==='stats-all-friendly'||id(e)===targetId))recipients.push({entityId:id(e),cardId:e.cardId,zone,controller:e.tags.CONTROLLER,
   before:{attack:e.tags.ATK,health:e.tags.HEALTH},attack,health,...(retained?{retained}:{}),
   ...(keywordChanges.length?{keywordChanges}:{}),
   ...(thresholdChanged?{thresholdShield:{threshold:threshold.threshold,before:thresholdBefore?.remaining??null,after:threshold.remaining}}:{}),
   ...(toggle&&id(e)===targetId?{tauntBefore:present(e.tags.TAUNT),
    tauntAfter:present(next.tags.TAUNT)}:{}),
   ...(forecast.statAssignmentSource?{damageBefore:e.tags.DAMAGE??0,damageAfter:next.tags.DAMAGE??0}:{})});
 }
 const deity=deityExpectation(before.deity,forecast.nextState.deity,{includeUnchanged:primary?.effectKind==='stats-deity'});
 const magneticAttachments=gmrMod().fromEvents(forecast.events,before.playerId);
 const primaryStatAttachments=require('./stat-attachment-receipt').fromEvents(forecast.events,spell);
 const endurerKeyword=(forecast.events||[]).find(event=>event.kind==='temporary-keyword'
  && require('./season15/timewarp-endurer').IDS.has(event.sourceCardId));
 const targetedGoldGain=(forecast.trinketCastSources||[]).filter(s=>s.family==='trinket-targeted-gold').reduce((n,s)=>n+s.goldGain,0);
 const captainEffects=(forecast.events??[]).filter(e=>e.trigger==='pirate-spell-captain'&&(e.attack||e.health)),
  dreamDamage=(forecast.events??[]).filter(e=>e.kind==='dream-inquisitor-damage'),
  dreamEffects=(forecast.events??[]).filter(e=>e.kind==='dream-inquisitor-attribution'&&(e.expectedAttack||e.expectedHealth))
   .map(({sourceEntityId,targetId,expectedAttack:attack,expectedHealth:health})=>({sourceEntityId,targetId,attack,health})),
  dreadguardMeals=(forecast.events??[]).filter(e=>e.kind==='dreadguard-consume');
 const elementalShopIncrement=((before.clientBuild??before.game?.clientBuild)===260747||(before.clientBuild??before.game?.clientBuild)===258741)&&forecast.azeriteSources?.length
  ?require('./shop-race-buff-ledger').elementalCastIncrement(before,forecast.nextState):null;
 const castContext=srcMod().stamp(before),
  questChanges=sqrMod().describe(before,forecast.nextState);
 const setSail=forecast.trinketCastSources?.some(s=>s.cardId==='BG35_MagicItem_710')
  ?tscMod().setSailExpectation(before,forecast.nextState):[];
 const nagaThresholdSources=forecast.castCount===1&&!forecast.generatedCasts?.length
  ?(forecast.nagaQualitySources||[]).filter(source=>source.thresholdBefore):[];
 return {schemaVersion:1,...(nagaThresholdSources.length?{nagaThresholdSources}:{}),...(castContext?{castContext}:{}),sourceEntityId:id(spell),sourceCardId:spell.cardId,targetId,
  ...(setSail.length?{setSail}:{}),
  ...(captainEffects.length?{captainEffects}:{}),
  ...(dreamDamage.length?{dreamDamage,dreamEffects}:{}),
  ...(dreadguardMeals.length?{dreadguardMeals}:{}),
  ...(elementalShopIncrement?{elementalShopIncrement}:{}),
  ...(targetedGoldGain?{targetedGold:{before:before.gold,after:forecast.nextState.gold,gain:targetedGoldGain,
   exact:forecast.status==='deterministic'}}:{}),
  ...(questChanges?{questChanges}:{}),
  ...(primaryStatLifetimes.length?{primaryStatLifetimes}:{}),...(deepBluesProgression?{deepBluesProgression}:{}),...(deity?{deity}:{}),...(noStatChange?{noStatChange:true}:{}),
  ...(Object.entries(forecast.nextState.flags?.spellcraftRetentionRemaining||{}).some(([,r])=>r.remaining===null)?
   {retentionCounterUnknownTargets:Object.entries(forecast.nextState.flags.spellcraftRetentionRemaining).filter(([,r])=>r.remaining===null).map(([key])=>Number(key))}:{}),
  ...((forecast.nextState.flags?.temporaryHeroKeywords||[]).some(m=>m.duration==='unverified-retention')?
   {keywordRetentionUnknownTargets:[...new Set(forecast.nextState.flags.temporaryHeroKeywords.filter(m=>m.duration==='unverified-retention').map(m=>m.id))]}:{}),
  scope:forecast.status==='deterministic'?'known-cast-chain':'known-prefix-only',castCount:forecast.castCount??1,
  ...(forecast.requestedCastCount!=null?{requestedCastCount:forecast.requestedCastCount}:{}),
  ...(forecast.generatedCasts?.length?{generatedCasts:structuredClone(forecast.generatedCasts)}:{}),
  ...(endurerKeyword?{endurerKeyword:{sourceEntityId:endurerKeyword.sourceEntityId,sourceCardId:endurerKeyword.sourceCardId,
   targetId:endurerKeyword.targetId}}:{}),
  ...(forecast.gemPrimarySource?.tavernGem?{heroTavernCastCount:forecast.heroTavernCastCount??forecast.castCount}
    :forecast.generatedCasts?.length?{heroTavernCastCount:forecast.heroTavernCastCount}:{}),
  ...(forecast.spellGeneratedResources?.length?{generatedResources:structuredClone(forecast.spellGeneratedResources)}:{}),
  ...(forecast.unpricedPrintedGrowth?.length?{unpricedPrintedGrowth:structuredClone(forecast.unpricedPrintedGrowth)}:{}),
  ...(forecast.fourRecipients?{fourRecipients:structuredClone(forecast.fourRecipients)}:{}),
  ...(forecast.natureRecipients?{natureRecipients:structuredClone(forecast.natureRecipients)}:{}),
  ...(forecast.currentTypeRoster?{currentTypeRoster:structuredClone(forecast.currentTypeRoster)}:{}),
  ...(forecast.gemKeyword?{gemKeyword:structuredClone(forecast.gemKeyword)}:{}),
  ...(forecast.tribalRecipients?{tribalRecipients:structuredClone(forecast.tribalRecipients)}:{}),
  ...(forecast.targetedTeaSelection?{targetedTeaSelection:structuredClone(forecast.targetedTeaSelection)}:{}),
  ...(forecast.eachTypeSelections?{eachTypeSelections:structuredClone(forecast.eachTypeSelections)}:{}),
  sources:[...(forecast.guideSources||[]),...(forecast.spellSiphonSources||[]),...(forecast.hooktailSources||[]),...(forecast.azeriteSources||[]),...(forecast.felboarSources||[]),...(forecast.nagaCounterSources||[]),...(forecast.deitySpellSources||[]),
   ...(forecast.deityPortraitSources||[]),...(forecast.trinketCastSources||[]),...(forecast.spellParameterSources||[]),...(forecast.nativeCastSources||[]),...(forecast.eachTypeCastSources||[]),...(forecast.primarySpellSource?[forecast.primarySpellSource]:[]),...(forecast.gemPrimarySource?[forecast.gemPrimarySource]:[]),
   ...(forecast.handKeywordPrimarySource?[forecast.handKeywordPrimarySource]:[]),...(forecast.statAssignmentSource?[forecast.statAssignmentSource]:[])],recipients,
  ...(forecast.spellSiphonSources?.length?{retention:'mixed-primary-and-bound-aura'}:{}),
  ...(forecast.bloodGemStats?{bloodGemStats:structuredClone(forecast.bloodGemStats)}:{}),
  ...(forecast.boardOrder?{boardOrder:structuredClone(forecast.boardOrder)}:{}),
  ...(recipients.some(r=>r.zone==='shop')?{shopPlayerId:forecast.shopPlayerId??before.botPlayerId??null}:{}),
  ...(forecast.undeadPlayerBonus?{undeadPlayerBonus:structuredClone(forecast.undeadPlayerBonus)}:{}),
  ...(magneticAttachments.length?{magneticAttachments}:{}),
  ...(primaryStatAttachments.length?{primaryStatAttachments}:{}),
  ...((forecast.events||[]).some(e=>e.magneticGlobalRepeat)?{
   magneticGlobalRepeat:forecast.events.find(e=>e.magneticGlobalRepeat).magneticGlobalRepeat}:{}),
  ...((forecast.events||[]).some(e=>e.magneticInterpreters)?{
   magneticInterpreters:forecast.events.find(e=>e.magneticInterpreters).magneticInterpreters}:{}),
  ...((forecast.events||[]).some(e=>e.magneticRepeatConsumption)?{
   magneticRepeatConsumptions:forecast.events.filter(e=>e.magneticRepeatConsumption).map(e=>e.magneticRepeatConsumption)}:{}),
  };
}
function currentGuideProfile(source,node,brain){
 const primary=_reqTavernSpellPrimary(),current=primary.currentSource(node,source),effects=_reqDataEffects();
 return current?primary.withCurrentTier(effects.withObservedBuffAmounts(effects.effectProfile(source.cardId,brain.cards),current),node):null;
}
function currentTauntToggleGain(node,spell,target,cards){
 const cardFor=id=>cards?.getCard?.(id,false),effect=currentGuideProfile(spell,node,{cards})?.effect;
 if(effect?.kind!=='stats-and-toggle-keyword')return null;
 const bounty=_reqBountyRepeat().inspect(node,spell,cardFor),first=_reqFirstSpellRepeat().inspect(node,spell,cardFor);
 if(bounty.status!=='known'||first.status!=='known')return null;
 const repeat=node.board.filter(e=>['BG35_883','BG35_883_G'].includes(e.cardId)&&active(e))
  .map(e=>gssMod().inspectGuideSpellSource(e,cardFor,node.playerId));
 if(repeat.some(source=>!source))return null;
 const count=gssMod().primaryCastCount(repeat,{casts:bounty.casts,targeted:true})+first.extraCasts,
  {nextState}=etMod().forecastTargetedSpell({...node,board:[target]},
   {...effect,kind:count%2===0?'stats':effect.kind,attack:effect.attack*count,health:effect.health*count},
   id(target),cardFor,spell,{cards}),
  bodyValue=require('./board-value').observedBodyValue,context={...node,cards,boardSize:node.board.length},
  before=bodyValue(target,context),after=nextState&&bodyValue(nextState.board[0],context);
 return Number.isFinite(before)&&Number.isFinite(after)?after-before:null;
}
function deploymentTargetCandidates({brain,ctx,candidates,durationMs,forecastBudget=null}){
 const shared=require('./planning-state'),targets=shared.observedDeployments(ctx,candidates),out=[];
 for(const entity of ctx.hand){
  if(!['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE))continue;
  const profile=currentGuideProfile(entity,ctx,brain);
  if(profile?.targetType==='friendly-board'&&['stats-all-friendly','stats-four-friendly','stats-leftmost-friendly','tribal-current-stats'].includes(profile.effect?.kind)){
   if(!targets.size||candidates.some(c=>c.action.kind==='play'&&c.action.entityId===id(entity)&&!c.forecastOnly))continue;
   const action={kind:'play',entityId:id(entity),cardId:entity.cardId,target:null,targets:[],forecastOnly:true,
    reason:'先部署已观察到的随从，再比较已持有群体法术；实际阵容与回执后重算'};
   out.push(shared.afterDeploymentCandidate({ctx,targets:[...targets.values()],action,cost:0,durationMs,
    handEntity:id(entity),sampled:true,build:(node,options)=>{
     const source=node.hand.find(e=>id(e)===id(entity)&&e.cardId===entity.cardId);
     return source?buildGuideSpellCandidates({brain,ctx:node,action,entity:source,durationMs,forecastBudget:options?.forecastBudget??forecastBudget})[0]:null;
    }}));continue;
  }
  if(!['friendly-minion','friendly-elemental','live-board-or-tavern-minion'].includes(profile?.targetType)
   ||!['stats','stat-assignment','tavern-half-stats','stats-and-keyword','stats-and-toggle-keyword'].includes(profile.effect?.kind))continue;
  for(const target of targets.values()){
   const action={kind:'play',entityId:id(entity),cardId:entity.cardId,target:target.id,targets:[target.id],forecastOnly:true,
    reason:'先部署已观察到的随从，再比较已持有定向法术的原效果与回调；实际目标回执后重算'};
   out.push(shared.afterDeploymentCandidate({ctx,target,action,cost:0,durationMs,handEntity:id(entity),
    sampled:_reqDataBloodGemFamily().isGem(entity.cardId),build:(node,options)=>{
     const source=node.hand.find(e=>id(e)===id(entity)&&e.cardId===entity.cardId);
     return source?buildGuideSpellCandidates({brain,ctx:node,action,entity:source,durationMs,forecastBudget:options?.forecastBudget??forecastBudget})[0]:null;
    }}));
  }
 }
 return out;
}
function buildGuideSpellCandidates({brain,ctx,action,entity,durationMs=1200,diagnostics,forecastBudget=null}){
 if(['BG28_888','BG34_272'].includes(entity.cardId))return require('./tribal-primary-spells').buildCandidates({brain,ctx,action,entity,durationMs});
 if(entity.cardId==='BG28_845')return require('./nature-blessing-native').buildCandidates({brain,ctx,action,entity,durationMs});
 const observed=(source,node=ctx)=>currentGuideProfile(source,node,brain),
  profile=observed(entity),effect=profile?.effect;
 // Literal snapshot buffs use the same transition even without a special
 // engine. A terminal body-only fallback used to spend the banana without
 // projecting its +2/+2, so the planner repeatedly chose to keep it instead.
 const plainSnapshot=(profile?.currentSpellcraft||profile?.coverage==='card-snapshot-derived-simple-targeted-buff')&&effect?.kind==='stats';
 if(!plainSnapshot&&!_reqStatAssignmentPrimary().IDS.has(entity.cardId)&&!_reqTavernSpellPrimary().IDS.has(entity.cardId)&&!bgfMod().isGem(entity.cardId)&&!['BG32_337','BG_EX1_014t','BG28_897','BG28_503'].includes(entity.cardId)&&![...(ctx.board||[]),...(ctx.hand||[])].some(e=>
  active(e)&&(handledIds.has(e.cardId)||_reqEachTypeSpellGrowth().IDS.has(e.cardId)||require('./deity-spell-source').IDS.has(e.cardId)||_reqSpellTriggerSource().hooktailGrowth(e,cid=>brain.card(cid))?.source
   ||['BG28_707','BG28_707_G'].includes(e.cardId)&&require('../data/patch-history').azeriteGrowth(brain.card(e.cardId))?.exactCurrent
   ||require('./dark-discovery').giftCandidate(e,cid=>brain.card(cid))))
  &&!(entity.cardId==='BGS_Treasures_026'&&brain.cards?.cardsSource?.sha256)&&!(ctx.trinkets||[]).some(e=>tscMod().RULES[e.cardId]))return [];
 if(entity.tags?.CARDTYPE==='MINION'||profile?.executionReady===false||effect?.duration!=='permanent'
   &&!(profile?.currentSpellcraft&&effect?.kind==='stats'&&effect.duration==='until-next-turn')
  ||!(['stats','stats-deity','stats-all-friendly','stats-four-friendly','stats-leftmost-friendly','current-shop-stats','tavern-half-stats','stat-assignment','double-friendly-health-and-taunt'].includes(effect?.kind)
   ||['BG28_825','BG28_503'].includes(entity.cardId)&&effect?.kind==='stats-and-keyword'&&effect.keyword==='TAUNT'
   ||entity.cardId==='BG28_520'&&effect?.kind==='stats-and-toggle-keyword'&&effect.keyword==='TAUNT')
  ||!bgfMod().isGem(entity.cardId)&&(effect.scalesWithTavernEffects||effect.scalesWithBloodGemBuff)
  ||effect.scalesWithTavernSpellBuff||effect.transfersAdjacentBloodGems)return [];
 if(!['friendly-minion','friendly-elemental','friendly-board','live-board-or-tavern-minion'].includes(profile.targetType)&&!(profile.targetType==='none'&&['stats-deity','current-shop-stats'].includes(effect.kind)))return [];
 const primary=_reqTavernSpellPrimary();
 if(primary.IDS.has(entity.cardId)){
  const check=primary.inspectPrimarySpell(ctx,effect,entity,cid=>brain.card(cid),
   entity.cardId==='BG32_815'?{targetId:action.targets?.[0]??null}:{});
  if(check.status==='observation-boundary'&&check.reasons?.some(r=>SELF_SOURCE_PRIMARY_REASONS.has(r)))return [];
 }
 const allowed=e=>(e?.tags?.CONTROLLER===ctx.playerId||profile.targetType==='live-board-or-tavern-minion'&&e?.tags?.CONTROLLER===ctx.botPlayerId)&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
  &&!e.tags.DORMANT&&(profile.targetType!=='friendly-elemental'||race(e,'ELEMENTAL',cid=>brain.card(cid),ctx)===true);
 const targets=['friendly-board','none'].includes(profile.targetType)?
  (!(action.targets||[]).length&&Array.isArray(ctx.board)&&(ctx.board.length||['stats-deity','stats-all-friendly','stats-four-friendly','current-shop-stats'].includes(effect.kind))&&ctx.board.every(allowed)?[null]:[]):
  (action.targets||[]).filter(targetId=>[...ctx.board||[],...ctx.shop||[]].some(e=>id(e)===targetId&&allowed(e)));
 return targets.flatMap(targetId=>{
  const cache=new WeakMap();
  const forecast=(node,teaScenarioPicker=null,typeCastScenarioPicker=null,options={})=>{
   const nativePicker=node.heldGemRandom??node.fourPrimaryRandom??null;
   if(!teaScenarioPicker&&!typeCastScenarioPicker&&cache.get(node)?.has(nativePicker))return cache.get(node).get(nativePicker);
   const source=(node.hand||[]).find(e=>id(e)===id(entity)&&e.cardId===entity.cardId);
   const current=source&&observed(source,node);
   if(!source||!current||current.executionReady===false||source.tags?.ZONE!=='HAND'||source.tags.CONTROLLER!==ctx.playerId
    ||(targetId==null?!(Array.isArray(node.board)&&(node.board.length||['stats-deity','stats-all-friendly','stats-four-friendly'].includes(current.effect.kind))&&node.board.every(allowed)):![...node.board||[],...node.shop||[]].some(e=>id(e)===targetId&&allowed(e))))return null;
   let r=etMod().forecastSpellWithBoardTriggers({...node,playerId:ctx.playerId},current.effect,
    targetId,cid=>brain.card(cid),source,{terrorGrowth:brain.experiment?.terrorGrowth!==false,
     azeriteShopGrowth:brain.experiment?.azeriteShopGrowth!==false,deityGrowth:brain.experiment?.deityGrowth!==false,teaScenarioPicker,typeCastScenarioPicker,cards:brain.cards,
     forecastBudget:options.forecastBudget??forecastBudget,
     magneticRandom:node.magneticNativeRandom,skipMagneticNative:node.magneticNativeSkip===true});
   // The bound forecast keeps the usable primary when a native random
   // callback needs the shared full-transition choice tape. Execution/search
   // with that tape expands the same original operation instead.
   if(r?.status==='random-branch'&&!node.magneticNativeSkip&&!node.magneticNativeRandom&&!node.heldGemRandom)r=forecast({...node,magneticNativeSkip:true},teaScenarioPicker,typeCastScenarioPicker,options);
   if(r?.reasons?.includes('admissible-time-budget'))return r;
   if(!teaScenarioPicker&&!typeCastScenarioPicker){if(!cache.has(node))cache.set(node,new Map());cache.get(node).set(nativePicker,r);}return r;
  };
  const nativeKeyword=effect.kind==='stats-and-keyword'&&effect.nativeKeywordPrimary;
  const timewarpKeywords=entity.cardId==='BG37_Giant_889'&&effect.nativeKeywordSource;
  const toggleKeyword=effect.kind==='stats-and-toggle-keyword';
  const targetedPrimaryInput=(node,includeStats=false)=>{
   if(targetId==null||effect.duration!=='permanent'||!timewarpKeywords&&(!_reqTavernSpellPrimary().IDS.has(entity.cardId)
    ||!(nativeKeyword||includeStats&&(toggleKeyword||effect.kind==='stats'&&effect.nativeCurrentStats))))return null;
   const source=node.hand.find(e=>id(e)===id(entity)&&e.cardId===entity.cardId),
    selected=source&&_reqTargets().chooseTarget({cardId:source.cardId,sourceEntity:source,targets:[targetId],ctx:node,brain});
   if(toggleKeyword)return selected?.supported?{...action,cardId:source.cardId,target:targetId,spellSource:'tavern'}:null;
   return selected?.targetBuffExpected?{...action,cardId:source.cardId,target:targetId,spellSource:spellTriggerSource(source,cid=>brain.card(cid)),
    targetBuffExpected:selected.targetBuffExpected}:null;
  };
  const targetedPrimaryPrefix=(node,reasons=[])=>{
   const source=node.hand.find(e=>id(e)===id(entity)&&e.cardId===entity.cardId);
   if(!source||require('./wandering-spell-link').link(node,source)||reasons?.includes('sdk-stat-sequence-current-source-adapter-unbound'))return null;
   const input=targetedPrimaryInput(node,true);
   if(!input)return null;
   input.reason=timewarpKeywords?'获得六种额外关键词，观察施法后的实际触发'
    :nativeKeyword||toggleKeyword?'先兑现已知属性和关键字，额外触发到账后继续':'先兑现已知属性，额外触发到账后继续';
   const preflight=require('./spell-action-preflight'),
    expected=preflight.terminalBinding(input,node,cid=>brain.card(cid),{cards:brain.cards});
   return expected?preflight.bindTerminalCandidate({action:input,handEntity:id(entity),cost:0,durationMs,
    ownedSpellAssessment:true,modelBoundary:reasons[0]??'spell-secondary-effects-require-observation'},brain,expected):null;
  };
  const resolve=(node,options={})=>{
  const boundForecast=(current,teaScenarioPicker=null,typeCastScenarioPicker=null)=>forecast(current,teaScenarioPicker,typeCastScenarioPicker,options),
   initial=boundForecast(node);
  if(initial?.reasons?.includes('admissible-time-budget'))return null;
  if(!initial?.nextState){
   const fallback=entity.cardId==='BG32_337'
    ?_reqKeywordStew().primaryCandidate({ctx:node,brain,action,entity,targetId,durationMs}):[];
   const prefix=fallback[0]??targetedPrimaryPrefix(node,initial?.reasons);
   if(!prefix&&diagnostics){
    const scope=node?.steps?.length?'search-branch':'current-state';
    for(const reason of initial?.reasons||[]){
     const code='GUIDE_SPELL_REQUIRES_OBSERVATION:'+reason;
     if(!diagnostics.some(d=>d.action?.entityId===id(entity)&&(d.action?.target??null)===(targetId??null)&&d.reason===code&&d.scope===scope))
      diagnostics.push({action:{...action,cardId:entity.cardId,target:targetId},reason:code,scope});
    }
   }
   return prefix;
  }
  if(initial.linkedAdmissible){
   return require('./wandering-spell-link').buildBoundedCandidate({brain,ctx:node,action,entity,targetId,forecast:boundForecast,durationMs});
  }
  const bind=(node,currentOptions=options)=>{
   const r=forecast(node,null,null,currentOptions);if(!r?.nextState||r.reasons?.includes('admissible-time-budget'))return null;
   const legacy=etMod(),spellGrowthExpected=legacy.spellGrowthExpectation(r),shopGrowthExpected=legacy.shopGrowthExpectation(r);
   const expected=spellExpectation(r,node,entity,targetId),retained=expected?.recipients.some(recipient=>{
    const value=recipient.retained??recipient;return integer(value.attack)&&integer(value.health)&&value.attack+value.health>0;
   });
   const currentSpell=(node.hand||[]).find(e=>id(e)===id(entity)),needsTargetBinding=profile.currentSpellcraft||effect.nativeKeywordPrimary||effect.elementalInvocation,
    pick=needsTargetBinding&&_reqTargets().chooseTarget({
    cardId:entity.cardId,sourceEntity:currentSpell,targets:[targetId],ctx:node,brain});
   if(needsTargetBinding&&!pick?.supported)return null;
   const growthRouteIds=[profile.currentSpellcraft&&!retained?'observed-temporary-stat-use':'observed-guide-spell-growth',...(spellGrowthExpected?['aberration-deity-spell-scaling']:[]),
    ...(shopGrowthExpected?['elemental-azerite-shop-scaling']:[]),
    ...((r.events||[]).some(e=>['permanent-board-attack','permanent-board-stats'].includes(e.kind))?['pirate-dragon-spell-scaling']:[])];
   const stew=entity.cardId==='BG32_337'&&_reqKeywordStew().inspect(node,{...action,cardId:entity.cardId,target:targetId},id=>brain.card(id));
   if(entity.cardId==='BG32_337'&&!stew)return null;
   return {...action,cardId:entity.cardId,target:targetId,growthRouteIds,...(stew?{keywordStewExpected:stew}:{}),
    spellSource:spellTriggerSource(entity,cid=>brain.card(cid)),
    guideSpellExpected:expected,...(pick?.targetBuffExpected?{targetBuffExpected:pick.targetBuffExpected}:{}),
    ...(spellGrowthExpected?{spellGrowthExpected}:{}),...(shopGrowthExpected?{shopGrowthExpected}:{}),
    reason:r.reasons?.includes('intrinsic-play-stat-growth-unpriced')
     ?'使用已知法术主效果；卡面自带的额外成长待观察，每次施放后重新决策'
     :r.reasons?.includes('naga-spell-quality-update-requires-observation')
     ?'兑现已知法术效果；纳迦的施法计数与升级数值在实际回执后重读'
     :'比较当前合法法术目标与完整已知成长收益；每次施放后重新观测'};
  };
  const a=bind(node);
  if(!a||!a.guideSpellExpected?.recipients.length&&!a.guideSpellExpected?.deity)return targetedPrimaryPrefix(node,initial.reasons);
  return _reqTargets().bindElementalTargetCandidate({action:a,handEntity:id(entity),cost:0,utility:0,durationMs:_reqBountyRepeat().physicalPlayMs(initial.requestedCastCount??initial.castCount??1,durationMs),
   ...(initial.targetedTeaSelection?.sets.length>1?{
    boundedOutcomesFor:node=>require('./sdk-targeted-tea').outcomes(a,node,boundForecast)
   }:{}),
   ...(initial.eachTypeSelections?.some(s=>s.sets.length>1)&&!initial.targetedTeaSelection?{
    boundedOutcomesFor:node=>_reqEachTypeSpellGrowth().outcomes(a,node,(node,picker)=>boundForecast(node,null,picker))
   }:{}),
   growthRouteIds:a.growthRouteIds,terminal:initial.status!=='deterministic',
   terminalForState:node=>boundForecast(node)?.status!=='deterministic',
   ...(initial.status!=='deterministic'?{modelBoundary:initial.reasons?.[0]||'guide-spell-requires-observation'}:{}),
   actionForState:bind,validate:node=>{const r=boundForecast(node);return !!r?.nextState||r?.status==='random-branch';},
   apply:(draft,node)=>{
    const r=boundForecast(node);if(r?.status==='random-branch')return r;if(!r?.nextState)return false;
    require('./spell-forecast-state').applySpellForecast(draft,r,{sourceEntityId:id(entity),allowKnownPrefix:true,prefix:'guide-spell'});
    if(r.status!=='deterministic')draft.flags={...draft.flags,guideSpellObservationRequired:{reasons:r.reasons}};
    return true;
   }},node,brain);
  };
  // Discovery carries the legal source and target only. The original native
  // transition binds its actual cast chain and receipt when this node is used.
  const primarySlots=require('../data/current-script-slots'),target=ctx.board.find(e=>id(e)===targetId),
   areaPrimary=targetId==null&&effect.kind==='stats-all-friendly'?'board':
    targetId==null&&effect.kind==='stats-four-friendly'?'four-friendly':
    targetId==null&&effect.kind==='stats-deity'?'deity':null,
   primaryPair=(areaPrimary||['stats','stats-and-keyword','stats-and-toggle-keyword'].includes(effect.kind))&&effect.duration==='permanent'
    ?[primarySlots.read(entity,1).value,primarySlots.read(entity,2).value]:null,
   toggleTaunt=effect.kind==='stats-and-toggle-keyword'&&effect.keyword==='TAUNT',
   currentPrimaryOrderHint=(target||areaPrimary)&&primaryPair?.every(integer)&&(primaryPair[0]+primaryPair[1]>0||toggleTaunt)
    &&primaryPair[0]===effect.attack&&primaryPair[1]===effect.health
    ?{sourceEntityId:id(entity),sourceCardId:entity.cardId,...(target?{targetEntityId:targetId,targetCardId:target.cardId}:{area:areaPrimary}),
      attack:primaryPair[0],health:primaryPair[1],...(toggleTaunt?{toggleTaunt:true}:{})}:null;
  const deferredValidate=node=>{if(forecast(node)?.status==='random-branch')return true;const c=resolve(node);return !!c&&(!c.validate||c.validate(node));};
  deferredValidate.deferredDefault=true;
  return [{action:targetedPrimaryInput(ctx)??{...action,cardId:entity.cardId,target:targetId},handEntity:id(entity),cost:0,utility:0,durationMs,
   minimumDurationMs:_reqBountyRepeat().physicalPlayMs(1,durationMs),
   ...(currentPrimaryOrderHint?{currentPrimaryOrderHint,
    ...(target?{currentPrimaryCandidate:targetedPrimaryPrefix}:{})}:{}),
   deferredGuideSpell:true,terminal:true,candidateForState:resolve,
   durationForAction:bound=>bound.guideSpellExpected
    ?_reqBountyRepeat().physicalPlayMs(bound.guideSpellExpected.requestedCastCount??bound.guideSpellExpected.castCount??1,durationMs):durationMs,
   actionForState:(node,options)=>{const c=resolve(node,options);return c?.actionForState?c.actionForState(node,options):c?.action??null;},
   validate:deferredValidate,
   terminalForState:node=>{const c=resolve(node);return c?.terminalForState?c.terminalForState(node):c?.terminal??true;},
   modelBoundaryForState:node=>resolve(node)?.modelBoundary??null,
   unresolvedReasonsForState:(node,options={})=>{
    const r=forecast(node,null,null,options);
    if(!r)return null;
    if(r.reasons?.includes('admissible-time-budget'))return {status:'unsupported',reasons:['admissible-time-budget']};
    if(!r.nextState){
     const fallback=entity.cardId==='BG32_337'
      ?_reqKeywordStew().primaryCandidate({ctx:node,brain,action,entity,targetId,durationMs}):[];
     if(fallback[0]??targetedPrimaryPrefix(node,r.reasons))return null;
     if(r.reasons?.length)return {status:'unsupported',reasons:r.reasons.map(reason=>'GUIDE_SPELL_REQUIRES_OBSERVATION:'+reason)};
    }
    return null;
   },
   boundedOutcomesFor:(node,options)=>resolve(node,options)?.boundedOutcomesFor?.(node,options)??null,
   apply:()=>false}];
 });
}
function verifyGuideSource(source,a,b,playerId,casts,allSources=[],replacementProof=null,consumedAfterCast=false){
 if(['trinket-cast-resource','board-cast-resource'].includes(source.family))return _reqTrinketSpecialists().trinketSpellResource.verify(source,a,b,playerId);
 if(source.family==='trinket-spell-quality')return require('./forest-spell-quality').verify(source,a,b,playerId);
 if(source.family==='generated-cast-trinket')return _reqGeneratedTavernCast().verify(source,a,b,playerId);
 if(source.family==='generated-spell-primary'&&source.cardId===_reqGeneratedTavernCast().SPELLBOOK)
  return _reqGeneratedTavernCast().verify(source,a,b,playerId);
 if(source.family==='trinket-gem-countdown')return require('./trinket-gem-countdown').verify(source,a,b,playerId);
 if(['native-recruit-cast','native-cast-portrait'].includes(source.family))return require('./native-recruit-cast').verify(source,a,b,playerId);
 if(source.family==='tavern-cast-parameters')return require('./tavern-cast-parameters').verify(source,a,b,playerId);
 if(source.family==='before-cast-quality')return _reqSpellSpecialists().bubbleCrown.verify(source,a,b,playerId);
 if(source.family==='first-spell-repeat')return _reqFirstSpellRepeat().verify(source,a,b,playerId);
 if(['each-type-cast-engine','each-type-cast-portrait'].includes(source.family))return source.owner===playerId&&_reqEachTypeSpellGrowth().verify(source,a,b);
 if(['trinket-spell-growth','trinket-targeted-gold'].includes(source.family))return _reqTrinketSpellCast().verifySource(source,a,b,playerId);
 if(source.family==='trinket-spell-replacement')return _reqTrinketSpellCast().verifySource(source,a,b,playerId,replacementProof);
 if(source.family==='stat-assignment-primary')return source.owner===playerId&&_reqStatAssignmentPrimary().verifySource(source,a,b);
 if(source.family==='targeted-spell-hand-growth')return require('./targeted-spell-hand-growth').verifySource(source,a,b,playerId);
 if(source.family==='hand-blood-gem-strength')return hgsMod().verify(source,a,b,playerId);
 if(source.family==='deity-portrait')return source.owner===playerId&&require('./deity-portrait-source').verify(source,a,b);
 if(source.family==='deity-cast-engine')return source.owner===playerId&&require('./deity-spell-source').verify(source,a,b,{consumedAfterCast});
 if(source.family==='hand-keyword-primary')return source.owner===playerId&&require('./hand-keyword-primary').verify(source,a,b);
 if(source.family==='felboar-countdown')return _reqFelboarSpellCounter().verify(source,a,b,playerId,source.casts??casts);
 if(source.family==='naga-spell-countdown')return require('./played-resource-growth').verifyNagaCounter(source,a,b,playerId,source.casts??casts);
 if(source.family==='bounty-repeat')return _reqBountyRepeat().verify(source,a,b,playerId,source.casts);
 if(source.family==='blood-gem-primary')return gssMod().verifyBloodGemSource(source,a,b,playerId,
  allSources.filter(s=>s.family==='hand-blood-gem-strength'));
 if(source.family==='tavern-spell-primary')return source.owner===playerId&&_reqTavernSpellPrimary().verifyPrimarySpellSource(source,a,b);
 if(source.family==='spell-siphon')return a?.controller===playerId&&require('./spell-siphon').verifySource(source,a,b,casts??source.casts);
 if(source.family==='hooktail')return a?.controller===playerId&&_reqSpellTriggerSource().verifyHooktailSource(source,a,b);
 if(source.family==='tavern-self-scaling')return _reqSpellTriggerSource().verifyTavernSelfSource(source,a,b,playerId);
 if(source.family==='azerite')return a?.controller===playerId&&require('../data/patch-history').verifyAzeriteSource(source,a,b);
 return IDS.has(source.cardId)&&gssMod().verifyGuideSpellSource(source,a,b,playerId);
}
function verifyMagneticAttachments(expected,before,after,owner){
 if(expected.magneticAttachments){
  const repeat=_reqMagneticEffects().repeatReceipt;
  if(!repeat.matchesAttachments(expected.magneticRepeatConsumptions,expected.magneticAttachments)
   ||expected.magneticRepeatConsumptions&&!repeat.verify(expected.magneticRepeatConsumptions,
    before.guideMagneticRepeats,after.guideMagneticRepeats,owner))return false;
  if(expected.magneticAttachments.some(m=>(m.globalRepeats??1)>1)&&!expected.magneticGlobalRepeat
   ||expected.magneticGlobalRepeat&&(!require('./magnetic-multiplier').verify(expected.magneticGlobalRepeat,
    before.guideMagneticGlobalRepeat,after.guideMagneticGlobalRepeat,owner)
    ||expected.magneticAttachments.some(m=>(m.globalRepeats??1)!==expected.magneticGlobalRepeat.repeats)))return false;
  if(expected.magneticInterpreters&&(!_reqMagneticEffects().interpreter.verify(expected.magneticInterpreters,
   before.guideMagneticInterpreters,after.guideMagneticInterpreters,owner)
   ||expected.magneticAttachments.some(m=>(m.interpreterAttack??0)!==expected.magneticInterpreters.attack
    ||(m.interpreterHealth??0)!==expected.magneticInterpreters.health)))return false;
  if(!Array.isArray(expected.magneticAttachments)||expected.magneticAttachments.some(m=>{
   const source=expected.sources?.find(s=>s.entityId===m.sourceEntityId&&s.cardId===m.sourceCardId
    &&(s.family==='guide-spell-engine'||s.family==='native-recruit-cast'&&s.rule==='magnetic-threshold')),
    recipient=expected.recipients.find(r=>r.entityId===m.targetId&&r.cardId===m.targetCardId&&r.zone==='board'),
    pair=source?.rule==='magnetic-threshold'?source.pair:[source?.parameters.TAG_SCRIPT_DATA_NUM_1,source?.parameters.TAG_SCRIPT_DATA_NUM_2];
   return !recipient||pair[0]!==m.attack||pair[1]!==m.health;
  })||!require('./guide-magnetic-receipt').verify(expected.magneticAttachments,
    before.guideMagneticProof,after.guideMagneticProof,owner,{allowAdditional:expected.scope==='known-prefix-only'}))return false;
 }
 return true;
}
function verifyGuideSpell(action,before,after,{nativeOutcomeSettled=false,logicalCast=null}={}){
 for(const source of action.guideSpellExpected?.sources??[]){
  if(source.rule!=='ossifier')continue;
  if(!before.ossifierSkeletons||!after.ossifierSkeletons)return false;
  const prior=new Set(before.ossifierSkeletons.map(e=>e.id));
  const arrivals=after.ossifierSkeletons.filter(e=>!prior.has(e.id)&&e.creator===source.entityId);
  if(arrivals.length!==source.summoned)return false;
 }
 const receiptAction=action,expected=action.guideSpellExpected,old=logicalCast?{controller:logicalCast.owner}:before?.entity,next=after?.entity;
 const mealSources=(expected?.sources||[]).filter(s=>s.family==='felboar-countdown'&&s.deferredMeals?.length);
 if(logicalCast)action={...action,entityId:expected.sourceEntityId,cardId:expected.sourceCardId,target:expected.targetId};
 const combatUse=action.combatSpellUseReceipt?.currentPrefixConfirmed===true
  &&action.combatSpellUseReceipt.sourceEntityId===action.entityId
  &&action.combatSpellUseReceipt.castCount===expected?.castCount
  &&action.combatSpellExpected?.castCount===expected?.castCount;
 const installedAsSecret=next?.zone==='SECRET'&&combatUse
  &&action.combatSpellUseReceipt.installedEntityIds?.includes(next.id);
 const observedTavernCount=integer(before?.guideHeroTavernCasts)&&integer(after?.guideHeroTavernCasts);
 if((expected?.sources?.some(source=>source.tavernGem)||expected?.generatedCasts?.length&&observedTavernCount)
  &&(!observedTavernCount||!integer(expected.heroTavernCastCount)
  ||after.guideHeroTavernCasts!==before.guideHeroTavernCasts+expected.heroTavernCastCount))return false;
 if(action.targetBuffExpected?.spellcraftTier!=null&&before?.tier!==action.targetBuffExpected.spellcraftTier)return false;
 const assignment=expected?.sources?.find(s=>s.family==='stat-assignment-primary');
 if(assignment&&!_reqStatAssignmentPrimary().verifyDependencies(assignment,before.statAssignmentInputs))return false;
 if(!_reqSpellRuntimeContext().receiptMatches(expected?.castContext,before,after,
  {required:expected?.sources?.some(s=>['spell-siphon','tavern-self-scaling','hand-blood-gem-strength','trinket-targeted-gold'].includes(s.family))}))return false;
 if(!logicalCast&&action.kind!=='play'||expected?.schemaVersion!==1||expected.sourceEntityId!==action.entityId
  ||expected.sourceCardId!==action.cardId||expected.targetId!==action.target
  ||!['known-cast-chain','known-prefix-only'].includes(expected.scope)
  ||!Number.isSafeInteger(expected.castCount)||expected.castCount<1||expected.castCount>32
  ||!logicalCast&&(!old||old.id!==action.entityId||old.cardId!==action.cardId||old.zone!=='HAND'
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(old.cardType)||!next||next.id!==old.id||next.cardId!==old.cardId
  ||next.controller!==old.controller||!installedAsSecret&&!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(next.zone))
  ||!Array.isArray(expected.recipients)||!expected.recipients.length&&!(action.cardId==='BG36_371'&&expected.deity
    &&expected.sources.some(s=>s.family==='tavern-spell-primary'&&s.effectKind==='stats-deity')
    ||action.armorSetExpected?.castCount===expected.castCount&&require('./armor-set').verify(action,before,after)
    ||_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[action.cardId]?.kind==='coin'
    &&action.coinCastExpected?.amount===_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[action.cardId].amount*expected.castCount
    &&(expected.scope==='known-cast-chain'||expected.scope==='known-prefix-only'&&(expected.generatedResources?.length>0||mealSources.length||expected.dreadguardMeals?.length))
    &&require('./hand-known-spells').verifyCoinCast(action,before,after)==='confirmed'
    ||action.deferredGoldExpected?.kind==='spell'&&action.deferredGoldReceipt?.repeatCount===expected.castCount
    &&(action.deferredGoldReceipt.status==='scheduled-counter-confirmed'||action.deferredGoldReceipt.currentPrefixConfirmed===true)
    ||action.discoverExpected?.sourceCardId==='TB_BaconShop_Triples_01'&&action.tripleDiscoveryReceipt?.actualGainConfirmed===true
    &&action.tripleDiscoveryReceipt.sourceEntityId===action.entityId
    ||action.ordinaryDiscoverReceipt?.currentPrefixConfirmed===true
    &&action.ordinaryDiscoverReceipt.sourceEntityId===action.entityId
    &&action.ordinaryDiscoverReceipt.castCount===expected.castCount
   ||action.freeRefreshExpected?.castCount===expected.castCount&&require('./hand-known-spells').verifyFreeRefreshCast(action,before,after)==='confirmed'
    ||action.goldCapCastExpected?.castCount===expected.castCount
    &&action.capacityInvestmentReceipt?.currentUseConfirmed===true
    &&action.capacityInvestmentReceipt.capacityIncrease===action.goldCapCastExpected.capacityIncrease
    ||action.persistentSpellUseReceipt?.currentPrefixConfirmed===true
    &&action.persistentSpellUseReceipt.castCount===expected.castCount
    &&(action.persistentShopGemExpected??action.randomShopBuffExpected)?.castCount===expected.castCount
    ||action.staffOfEnrichmentReceipt?.currentUseConfirmed===true
    &&action.staffOfEnrichmentReceipt.persistentEffectConfirmed===true
    &&action.staffOfEnrichmentReceipt.sourceEntityId===action.entityId
    &&action.staffOfEnrichmentReceipt.currentShopStatus==='no-current-minions'
    &&action.staffOfEnrichmentReceipt.observedCastCount>=expected.castCount
    ||action.heroPowerDiscoverReceipt?.currentPrefixConfirmed===true
    &&action.heroPowerDiscoverReceipt.sourceEntityId===action.entityId
    &&action.heroPowerDiscoverReceipt.castCount===expected.castCount
    &&action.heroPowerDiscoverExpected?.castCount===expected.castCount
    ||action.combatIncomeUseReceipt?.currentPrefixConfirmed===true
    &&action.combatIncomeUseReceipt.sourceEntityId===action.entityId
    &&action.combatIncomeUseReceipt.castCount===expected.castCount
    &&action.combatIncomeExpected?.castCount===expected.castCount
    ||combatUse
    ||action.lockedDiscoveryUseReceipt?.currentPrefixConfirmed===true
    &&action.lockedDiscoveryUseReceipt.castCount===expected.castCount
    &&action.lockedDiscoveryExpected?.castCount===expected.castCount
    ||_reqMinionAcquisitionNative().configs[action.cardId]&&action.minionAcquisitionExpected
    &&_reqMinionAcquisitionNative().verify(action,before,after)
    ||require('./activation-spell-payout').isHandResource(action.knownSpellPayoutExpected)
    &&action.knownSpellPayoutExpected.castCount===expected.castCount
    &&require('./activation-spell-payout').verify(action,before,after)
    // Non-stat cast callbacks have no stat recipients. Their exact current
    // counters are verified below; this does not confirm a discover reward.
    ||expected.sources?.length>0&&expected.sources.every(s=>['felboar-countdown','board-cast-resource'].includes(s.family))
   ||expected.sources?.some(s=>s.family==='trinket-spell-replacement'&&s.cardId===_reqTrinketSpecialists().runeOfTransmutation.ID)
    ||logicalCast&&nativeOutcomeSettled)
  ||new Set(expected.recipients.map(e=>e.entityId)).size!==expected.recipients.length)return false;
 if(!verifyMagneticAttachments(expected,before,after,old.controller))return false;
 if(expected.noStatChange){
  const source=expected.sources?.[0];
  if(expected.noStatChange!==true||expected.scope!=='known-cast-chain'||expected.castCount!==1||expected.sources.length!==1
    ||source?.family!=='tavern-spell-primary'||source.attack!==0||source.health!==0||expected.deity||expected.undeadAttackBonus
    ||expected.recipients.some(e=>e.zone!=='board'||e.attack!==0||e.health!==0
      ||source.effectKind==='stats'&&e.entityId!==action.target))return false;
 }else if(!assignment&&!expected.fourRecipients&&!expected.tribalRecipients&&expected.recipients.some(e=>e.attack===0&&e.health===0
   &&!(expected.deepBluesProgression&&e.entityId===action.target)
   &&!(e.entityId===action.target&&action.targetBuffExpected?.keyword
    &&(action.targetBuffExpected.keywords??[action.targetBuffExpected.keyword]).every(keyword=>{
     const field=bonusKeywords.fieldForTag(keyword,bonusKeywords.SEASON15_BUILD);
     return field&&after.targetEntity?.[field]===true;}))
   &&!(e.entityId===action.target&&action.targetBuffExpected?.conditionalKeywordExpected?.eligible===true
    &&require('../data/current-spellcraft').verifyConditional(action.targetBuffExpected.conditionalKeywordExpected,before,after))
   &&!(action.cardId==='BG28_520'&&e.entityId===action.target&&typeof e.tauntBefore==='boolean'&&typeof e.tauntAfter==='boolean')
   && !((e.zone==='board'||e.zone==='shop'&&expected.sources?.some(s=>s.family==='hand-keyword-primary'&&s.allowTavernTarget===true))&&e.entityId===action.target&&action.statsAndKeywordExpected?.keyword==='DIVINE_SHIELD'
    &&action.statsAndKeywordExpected.attack===0&&expected.sources?.some(s=>s.family==='hand-keyword-primary'&&s.attack===0))))return false;
 let fourPrimaryReceipt=null;
 if(expected.fourRecipients){
  const current=expected.fourRecipients,source=expected.sources?.find(s=>s.family==='tavern-spell-primary'),
   four=require('./four-friendly-spell'),applied=before.fourFriendlyPrimaryProof?.applied||after.fourFriendlyPrimaryProof?.applied;
  if(!source)return false;
  fourPrimaryReceipt=four.observedPrimary(current,before,after,source,action);
  if(applied&&current.count>0&&(current.attack||current.health)&&!fourPrimaryReceipt)return false;
  if(!four.verify(expected,before,after,source,expected.scope,
    {playedExpected:action.playedCardStatsExpected,playedBefore:before.playedCardStats,playedAfter:after.playedCardStats,
     primaryReceipt:applied?fourPrimaryReceipt:null}))return false;
 }
 if(expected.natureRecipients){
  const source=expected.sources?.find(s=>s.family==='tavern-spell-primary'&&s.cardId==='BG28_845');
  if(!require('./nature-blessing-native').verify(expected.natureRecipients,before.natureBlessingProof,after.natureBlessingProof,source))return false;
 }
 if(expected.tribalRecipients){
  const source=expected.sources?.find(s=>s.family==='tavern-spell-primary'&&s.cardId===expected.tribalRecipients.cardId);
  if(!require('./tribal-primary-spells').verify(expected.tribalRecipients,before.tribalPrimaryProof,after.tribalPrimaryProof,source,
    {playedExpected:action.playedCardStatsExpected,playedBefore:before.playedCardStats,playedAfter:after.playedCardStats}))return false;
 }
 const gemMission=expected.sources?.find(s=>s.rule==='targeted-gem-mission'&&s.qualityAfter);
 if(gemMission){
  if(gemMission.entityId!==expected.targetId||![['guideBloodGemStats',gemMission.qualityBefore,before],
    ['guideBloodGemStats',gemMission.qualityAfter,after]].every(([key,quality,snapshot])=>
     quality&&snapshot[key]?.attack===quality.attack&&snapshot[key]?.health===quality.health))return false;
 }else if(expected.bloodGemStats){
  const strength=expected.bloodGemStats;
  if(![strength.attack,strength.health].every(integer)||[before,after].some(s=>
    s.guideBloodGemStats?.attack!==strength.attack||s.guideBloodGemStats?.health!==strength.health))return false;
 }
 if(expected.recipients.some(r=>r.zone==='shop')&&expected.shopPlayerId===undefined)return false;
 if(expected.shopPlayerId!==undefined&&(!integer(expected.shopPlayerId)||expected.shopPlayerId<=0||expected.shopPlayerId===old.controller
  ||[before,after].some(s=>s.guideShopPlayerId!==expected.shopPlayerId)
  ||expected.recipients.some(r=>r.zone==='shop'&&r.controller!==expected.shopPlayerId)))return false;
 const merged=action.minionAcquisitionReceipt?.stage==='merged-arrival'
  ?_reqMinionAcquisitionNative().mergedSpellGrowth(action,before,after,expected):null;
 if(expected.boardOrder){
  if(!Array.isArray(expected.boardOrder)||!expected.boardOrder.length
   ||expected.boardOrder.some((e,i)=>e.position!==i+1||e.controller!==old.controller)
   ||new Set(expected.boardOrder.map(e=>e.entityId)).size!==expected.boardOrder.length)return false;
  for(const snapshot of [before,after]){
   const row=snapshot.guideBoardOrder,order=snapshot===after&&merged
    ?expected.boardOrder.filter(e=>!merged.consumed.has(e.entityId)):expected.boardOrder;
   if(!Array.isArray(row)||row.length!==order.length||row.some((e,i)=>
    !e||e.id!==order[i].entityId||e.cardId!==order[i].cardId
    ||e.controller!==old.controller||e.position!==i+1||e.zone!=='PLAY'||e.cardType!=='MINION'))return false;
  }
 }
 for(const source of expected.sources||[]){
  if(source.nativeRecipients&&!_modUtil.isDeepStrictEqual(source.nativeRecipients,before.nativeTavernInputs))return false;
  if(source.family==='tavern-spell-primary'&&source.cardId==='BG28_885'&&before.tier!==source.currentTier)return false;
  if(source.family==='hand-blood-gem-strength'&&(!bgfMod().isGem(action.cardId)
   ||!_modUtil.isDeepStrictEqual(source.context,expected.castContext)))return false;
  if(source.family==='hand-keyword-primary'&&(action.statsAndKeywordExpected?.targetEntityId!==action.target
    ||action.statsAndKeywordExpected.sourceCardId!==source.cardId||action.statsAndKeywordExpected.attack!==source.attack
    ||action.statsAndKeywordExpected.health!==0||action.statsAndKeywordExpected.keyword!==source.keyword))return false;
  if(source.family==='tavern-spell-primary'&&source.effectKind==='stats-four-friendly'&&!expected.fourRecipients)return false;
  if(source.family==='tavern-spell-primary'&&source.cardId==='BG28_845'&&!expected.natureRecipients)return false;
  if(source.family==='tavern-spell-primary'&&['BG28_888','BG34_272'].includes(source.cardId)&&!expected.tribalRecipients)return false;
  if(['tavern-spell-primary','blood-gem-primary','hand-keyword-primary','stat-assignment-primary'].includes(source.family)
    &&(source.entityId!==action.entityId||source.cardId!==action.cardId))return false;
  const a=before.guideSpellSources?.find(e=>e?.id===source.entityId),b=after.guideSpellSources?.find(e=>e?.id===source.entityId);
  const combined=action.resourceGrowthExpected?.castSources?.find(e=>e.source?.family===source.family&&e.source.entityId===source.entityId
    &&e.source.attachmentId===source.attachmentId&&_modUtil.isDeepStrictEqual(
     source.family==='tavern-cast-parameters'?{...e.source,after:source.after,casts:source.casts}:e.source,source));
  if(!verifyGuideSource(combined?.source??source,a,b,old.controller,combined?.casts??source.casts??expected.castCount,expected.sources,
   {before:before.spellTrinketReplacement,after:after.spellTrinketReplacement},merged?.consumed.has(source.entityId)))return false;
 }
 for(const r of expected.recipients){
  // The settled native outcome owns final numbers after a reflected
  // assignment; this root prefix still owns input/source/pre-state proof.
  const a=before.guideSpellRecipients?.find(e=>e?.id===r.entityId),b=after.guideSpellRecipients?.find(e=>e?.id===r.entityId),
   finalStatsOwned=nativeOutcomeSettled&&action.playedCardStatsExpected?.scope==='represented-full-transition'
    &&action.playedCardStatsExpected.knownIds.includes(r.entityId);
  if(!a||!b||a.cardId!==r.cardId||b.cardId!==a.cardId||a.controller!==r.controller||b.controller!==a.controller
   ||!integer(r.controller)||r.controller<=0||a.cardType!=='MINION'||b.cardType!=='MINION'||!['board','hand','shop'].includes(r.zone)
   ||a.zone!==(r.zone==='hand'?'HAND':'PLAY')||b.zone!==a.zone&&!merged?.consumed.has(r.entityId)
   ||(r.zone==='shop'?a.controller===old.controller:a.controller!==old.controller)
   ||![a.attack,a.health,b.attack,b.health,r.before?.attack,r.before?.health].every(integer)
   ||![r.attack,r.health].every(assignment?Number.isSafeInteger:integer)
   ||a.attack!==r.before.attack||a.health!==r.before.health
   ||!finalStatsOwned&&(expected.noStatChange&&(b.attack!==a.attack||b.health!==a.health)
    ||b.attack<a.attack+r.attack||b.health<a.health+r.health))return false;
  if(r.keywordChanges?.some(change=>a[change.field]!==change.before||b[change.field]!==change.after))return false;
  if(r.thresholdShield&&(a.thresholdShield?.remaining!==r.thresholdShield.before||b.thresholdShield?.remaining!==r.thresholdShield.after))return false;
  if(action.cardId==='BG28_520'&&r.entityId===action.target
    &&(typeof r.tauntBefore!=='boolean'||typeof r.tauntAfter!=='boolean'
      ||a.taunt!==r.tauntBefore||b.taunt!==r.tauntAfter))return false;
  if(assignment){
   const full=action.resourceGrowthExpected?.recipients?.find(e=>e.entityId===r.entityId&&(e.zone??'board')===r.zone),
    expectedAttack=full?full.before.attack+full.attack:r.before.attack+r.attack,
    expectedHealth=full?full.before.health+full.health:r.before.health+r.health;
   if(!finalStatsOwned&&(b.attack!==expectedAttack||b.health!==expectedHealth||a.damage!==r.damageBefore||b.damage!==r.damageAfter))return false;
  }
 }
 if(expected.captainEffects?.length&&!_reqAttributedStatMarks()
   .verifyCaptain(expected,action,before.captainMarks,after.captainMarks,old.controller))return false;
 if(expected.dreamDamage?.length&&!_reqAttributedStatMarks()
   .verifyDream(expected,action,before.dreamMarks,after.dreamMarks,old.controller))return false;
 if(expected.dreadguardMeals?.length&&!_reqAttributedStatMarks()
   .verifyDreadguard(expected,action,before.dreadguardMeals,after.dreadguardMeals,old.controller,
     require('./consume-attachment').groupMeals))return false;
 if(expected.setSail&&!tscMod().verifySetSail(expected.setSail,before.guideSpellRecipients,after.guideSpellRecipients))return false;
 const reflection=require('./season15/timewarp-reflection'), reflected=expected.generatedCasts?.filter(reflection.isReflection);
 if(reflected?.length){
  const proof=reflection.receipt(reflected,before.timewarpReflectionProof,after.timewarpReflectionProof);
  if(!proof)return false;
  receiptAction.timewarpReflectionReceipt=proof;
 }
 const gemRule=bgfMod().spec(action.cardId);
 if(gemRule?.keyword){
  const g=expected.gemKeyword,types=expected.currentTypeRoster?.find(e=>e.entityId===action.target),
   recipient=after.guideSpellRecipients?.find(e=>e?.id===action.target),
   field={DIVINE_SHIELD:'divineShield',REBORN:'reborn',TAUNT:'taunt'}[gemRule.keyword];
  if(!g||g.sourceCardId!==action.cardId||g.targetEntityId!==action.target||g.keyword!==gemRule.keyword)return false;
  if(g.applied===null){
   if(types||expected.scope!=='known-prefix-only'||!expected.sources.some(s=>s.family==='blood-gem-primary')
    ||!expected.recipients.some(r=>r.entityId===action.target&&['board','shop'].includes(r.zone)&&r.attack+r.health>0))return false;
  }else if(!types||g.applied!==types.races.some(r=>r==='QUILBOAR'||r==='ALL')||g.applied&&recipient?.[field]!==true)return false;
 }
 if(expected.undeadAttackBonus)return false; // legacy unbound aggregate is not an independent receipt
 if(expected.scope==='known-cast-chain'&&expected.sources?.some(s=>['BG34_692','BG34_692_G'].includes(s.cardId))
  &&(old.cardType==='BATTLEGROUND_SPELL'||expected.sources.some(s=>s.family==='tavern-spell-primary'))&&!expected.undeadPlayerBonus)return false;
 if(expected.undeadPlayerBonus&&!require('./undead-player-bonus').verify(expected.undeadPlayerBonus,
  before.guideUndeadPlayerBonus,after.guideUndeadPlayerBonus,old.controller))return false;
 if(expected.deity){
  const a=before.deity,b=after.deity,e=expected.deity,{deityReady}=require('./deity-state');
  if(!deityReady(a)||!deityReady(b)||['playerEntityId','playerId','cardId','dbfId'].some(k=>a[k]!==e.before[k]||b[k]!==a[k])
    ||a.playerId!==old.controller||a.attack!==e.before.attack||a.health!==e.before.health
    ||b.attack<e.after.attack||b.health<e.after.health)return false;
 }
 if(!_reqSpellSpecialists().deepBlues.verify(action,before,after))return false;
 const goldSources=(expected.sources||[]).filter(s=>s.family==='trinket-targeted-gold'),goldGain=goldSources.reduce((n,s)=>n+s.goldGain,0);
 if(goldGain){
  const payout=expected.targetedGold;
  if(!payout||payout.gain!==goldGain||![payout.before,payout.after,before.gold,after.gold].every(integer)
   ||payout.before!==before.gold||payout.after<payout.before+goldGain
   ||(payout.exact?after.gold!==payout.after:after.gold<payout.after))return false;
  action.trinketGoldReceipt={status:'confirmed',gain:goldGain,before:before.gold,after:after.gold,
   sources:goldSources.map(s=>({entityId:s.entityId,cardId:s.cardId,gain:s.goldGain,counterObserved:true})),actualGainConfirmed:true};
 }
 if(expected.generatedResources?.length)_reqTrinketSpecialists().trinketSpellResource.receipts(logicalCast?receiptAction:action,before,after);
 if(mealSources.length&&!logicalCast){
  const mealReceipt=_reqFelboarSpellCounter().verifyMeals(mealSources,action,before,after);
  if(!mealReceipt)return false;
  action.felboarMealReceipt=mealReceipt;
 }
 if(logicalCast&&action.trinketGoldReceipt)receiptAction.trinketGoldReceipt=action.trinketGoldReceipt;
 if(expected.elementalShopIncrement){
  const receipt=require('./shop-race-buff-ledger').elementalCastReceipt(expected.elementalShopIncrement,
   before.elementalShopBuff,after.elementalShopBuff,old.controller);
  if(!receipt&&before.elementalShopBuff?.entry&&expected.scope==='known-cast-chain')return false;
  if(receipt)receiptAction.elementalShopBuffReceipt=receipt;
 }
 if(fourPrimaryReceipt)receiptAction.fourFriendlyPrimaryReceipt=fourPrimaryReceipt;
 if(merged)action.generatedAcquisitionReceipt.statInheritance=merged.statInheritance;
 return true;
}
function combineGeneratedSpellEffects(before,results,origin,{parentExpected=null}={}){
 const keys=['guideSources','spellSiphonSources','hooktailSources','azeriteSources','felboarSources','nagaCounterSources',
  'deitySpellSources','deityPortraitSources','trinketCastSources','spellParameterSources','nativeCastSources','eachTypeCastSources'],
  key=s=>[s.family,s.entityId,s.attachmentId??''].join(':'),merge=(a,b)=>{
   const combined={...a,...b};
   for(const field of ['remainingBefore','beforeProgress','beforeReady','beforeRemaining','before','ready','remaining'])
    if(Object.hasOwn(a,field))combined[field]=a[field];
   if(a.casts!=null||b.casts!=null)combined.casts=(a.casts??1)+(b.casts??1);
   if(a.castInputs||b.castInputs)combined.castInputs=[...a.castInputs??[],...b.castInputs??[]];
   for(const field of ['requested','goldGain'])if(a[field]!=null||b[field]!=null)combined[field]=(a[field]??0)+(b[field]??0);
   if(a.qualityDelta&&b.qualityDelta)combined.qualityDelta=Object.fromEntries(Object.keys(b.qualityDelta).map(k=>[k,(a.qualityDelta[k]??0)+b.qualityDelta[k]]));
   return combined;
  },forecast={status:results.every(r=>r.status==='deterministic')?'deterministic':'observation-boundary',
   nextState:results.at(-1).nextState,events:results.flatMap(r=>r.events||[]),castCount:results.reduce((n,r)=>n+(r.castCount??1),0),
   generatedCasts:results.flatMap(r=>r.generatedCasts||[]),spellGeneratedResources:results.flatMap(r=>r.spellGeneratedResources||[])};
 for(const field of keys){const sources=new Map();for(const r of results)for(const s of r[field]||[]){
   const k=key(s);sources.set(k,sources.has(k)?merge(sources.get(k),s):s);
  }
  forecast[field]=[...sources.values()].map(s=>{const p=parentExpected?.sources?.find(p=>key(p)===key(s));
   return p?merge({...p,casts:p.casts??parentExpected.castCount},s):s;});
 }
 for(const field of ['bloodGemStats','boardOrder','undeadPlayerBonus']){
  const rows=results.filter(r=>r[field]);if(rows.length)forecast[field]=field==='undeadPlayerBonus'
   ?{before:parentExpected?.undeadPlayerBonus?.before??rows[0][field].before,after:rows.at(-1)[field].after}:rows.at(-1)[field];
 }
 const global=require('./global-info-state'),oldCount=global.select(before)?.TavernSpellsCastThisGame,
  nextCount=global.select(forecast.nextState)?.TavernSpellsCastThisGame;
 forecast.heroTavernCastCount=integer(oldCount)&&integer(nextCount)?nextCount-oldCount:null;
 const logical={id:origin.entityId,cardId:origin.generatedCardId},expected=spellExpectation(forecast,before,logical,null);
 expected.sources.push(...results.map(r=>r.primarySpellSource).filter(Boolean)
  .filter((s,i,rows)=>rows.findIndex(p=>key(p)===key(s))===i));
 return expected;
}
function verifyGeneratedSpellEffects(action,expected,before,after,origin,options={}){
 const a=before?.guideSpellSources?.find(e=>e?.id===origin.entityId),b=after?.guideSpellSources?.find(e=>e?.id===origin.entityId);
 if(!_reqGeneratedTavernCast().verify(origin,a,b,origin.owner)
  ||!_reqSpellRuntimeContext().receiptMatches(expected?.castContext,before,after,{required:true}))return false;
 const descriptor={...action,guideSpellExpected:expected},verified=verifyGuideSpell(descriptor,before,after,{...options,logicalCast:origin});
 if(verified)for(const field of ['spellGeneratedResourceReceipt','trinketGoldReceipt'])if(descriptor[field])action[field]=descriptor[field];
 return verified;
}
module.exports={IDS,handledIds,currentGuideProfile,currentTauntToggleGain,forecastGuideSpell,spellExpectation,deityExpectation,buildGuideSpellCandidates,deploymentTargetCandidates,verifyGuideSource,verifyGuideSpell,verifyGeneratedSpellEffects,combineGeneratedSpellEffects,verifyMagneticAttachments,roogugCallback,roogugCopyCount};
