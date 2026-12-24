'use strict';
const _reqMinionAcquisitionNative = () => require('./minion-acquisition-native');
const _reqNativeRecruitCast = () => require('./native-recruit-cast');
const _reqHandKnownSpells = () => require('./hand-known-spells');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqAllianceBanner = () => require('./alliance-banner');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqTavernSpellPrimary = () => require('./tavern-spell-primary');
const _reqEffectTransition = () => require('./effect-transition');
const _reqGuideSpellGrowth = () => require('./guide-spell-growth');
const _reqGraverobber = () => require('./graverobber');
const runtime=require('./spell-runtime-context'),fingerprint=require('../shared/canonical').fingerprint;
function nativePrimaryPreflight(cardId){
 if(cardId==='BG28_845')return {validate:require('./nature-blessing-native').validateAction,
  reason:'自然祝福的施放来源、当前受益集合或独立回调已变化，等待重新决策'};
 if(cardId==='BG35_912')return {validate:require('./eonar-native').validateAction,
  reason:'酒馆永久增益的当前来源、所选类型或受益集合已变化，等待重新决策'};
 if(cardId==='BG28_888'||cardId==='BG34_272')return {validate:require('./tribal-primary-spells').validateAction,
  reason:'当前法术类型、来源或受益集合已变化，等待重新决策'};
 const acquisition=_reqMinionAcquisitionNative();
 if(acquisition.configs[cardId])return {validate:acquisition.validateAction,
  reason:'获取或发现随从的当前来源、类型或容量已变化，等待重新决策'};
 return null;
}
// Every typed cast contract needs the same current-state and staged input
// validation. Siphon is one possible participant, not the authority to run it.
const hasSources=action=>action.keywordStewExpected!=null||action.gemTransferExpected!=null||action.guideSpellExpected!=null||action.terminalCastExpected!=null||!!action.resourceGrowthExpected?.castSources?.length;
// A legal, known spell need not have every secondary callback forecast. Such
// an input ends the search branch and observes the real outcome; this binding
// proves the current input only, never a predicted callback or future resource.
const bannerCandidatesCache=new WeakMap();
function cachedBannerCandidates(action,ctx,source,cardFor,cards,bannerCache=null){
 if(!action.subOptions?.length){
  return _reqAllianceBanner().buildAllianceBannerCandidates({
   action,entity:source,ctx,brain:{card:cardFor,cards},durationMs:0});
 }
 const onlyMatch=action.target!=null&&Number.isInteger(action.subOptionIndex)&&action.subOptionCardId
  ?{target:action.target,subOptionIndex:action.subOptionIndex,subOptionCardId:action.subOptionCardId}:null;
 if(bannerCache){
  return _reqAllianceBanner().buildAllianceBannerCandidates({
   action:{...action,target:undefined,subOptionIndex:undefined,subOptionCardId:undefined},
   entity:source,ctx,brain:{card:cardFor,cards},durationMs:0,onlyMatch,bannerCache});
 }
 let bySource=bannerCandidatesCache.get(ctx);
 if(!bySource){bySource=new Map();bannerCandidatesCache.set(ctx,bySource);}
 const key=onlyMatch
  ?`${source.id}:${onlyMatch.subOptionIndex}:${onlyMatch.subOptionCardId}:${onlyMatch.target}:${fingerprint(action.subOptions)}`
  :`${source.id}:${fingerprint(action.subOptions)}`;
 if(!bySource.has(key)){
  bySource.set(key,_reqAllianceBanner().buildAllianceBannerCandidates({
   action:{...action,target:undefined,subOptionIndex:undefined,subOptionCardId:undefined},
   entity:source,ctx,brain:{card:cardFor,cards},durationMs:0,onlyMatch}));
 }
 return bySource.get(key);
}
function terminalBinding(action,ctx,cardFor,{cards=null,bannerCache=null}={}){
 const season=runtime.season15HeldSpells();
 if(((ctx?.game?.clientBuild??ctx?.clientBuild)===260747||(ctx?.game?.clientBuild??ctx?.clientBuild)===258741) && ctx.mode==='solo' && season.supported(action.cardId))
  return season.binding(action,ctx,cardFor);
 const stamp=runtime.stamp(ctx),source=ctx?.hand?.find(e=>e.id===action.entityId&&e.cardId===action.cardId),
  current=_reqDataCurrentVisibleState();
 if(action.kind!=='play'||!stamp||!source||source.tags.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='HAND'
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)
  ||['CONTROLLER','ZONE','CARDTYPE','CARDTEXT'].some(k=>Object.hasOwn(source.tags,k)&&!current.currentTag(source,k)))return null;
 const effects=require('../data/effects'),profile=_reqTavernSpellPrimary().withCurrentTier(effects.withObservedBuffAmounts(effects.effectProfile(source.cardId,cards??{getCard:cardFor}),source),ctx),
  card=_reqTavernSpellPrimary().invocationCard(ctx,source.cardId)??cardFor(source.cardId),target=action.target==null?null:[...ctx.board,...ctx.hand,...ctx.shop].find(e=>e.id===action.target),
  quilboar=require('./quilboar-cycle'),choice=!profile&&quilboar.isQuilboarChoice(source.cardId)&&quilboar.rule(source,cardFor)
   ?quilboar.chooseMode(ctx,source,action,cardFor):null,
  // The fixed catalog still marks this multi-stage input unavailable. Its
  // existing branch adapter, not a generic override, establishes the current
  // legal branch, amounts, target and repeat count.
  banner=source.cardId==='BG31_880'?cachedBannerCandidates(action,ctx,source,cardFor,cards,bannerCache)
   .find(c=>c.action.target===action.target
    &&c.action.subOptionIndex===action.subOptionIndex&&c.action.subOptionCardId===action.subOptionCardId):null;
 if(!card||card.id!==source.cardId||!profile&&!choice||profile?.executionReady===false&&!banner||action.target!=null&&!target)return null;
 const plain=t=>String(t??'').replace(/<[^>]*>|\s/g,''),template=card.text,
  rendered=String(template??'').replace(/\{(\d+)\}/g,(p,n)=>source.tags['TAG_SCRIPT_DATA_NUM_'+(Number(n)+1)]??p),
  texts=[template,rendered,...String(template??'').split('@'),...rendered.split('@')].map(plain);
 const known=_reqHandKnownSpells();
 if(known.SPECS[source.cardId]&&!known.definitionBound(source,{card:cardFor}))return null;
 if(!known.SPECS[source.cardId]&&[source.tags.CARDTEXT,source.cardText].some(t=>t!=null&&!texts.includes(plain(t))))return null;
 const primary=_reqTavernSpellPrimary();
 if(primary.IDS.has(source.cardId)&&primary.inspectPrimarySpell(ctx,profile?.effect,source,cardFor,{targetId:action.target}).status!=='bound')return null;
 const stableEvolution=source.cardId==='BG30_804'&&require('./stable-evolution').bind(ctx,action,cardFor);
 if(source.cardId==='BG30_804'&&(!stableEvolution||fingerprint(stableEvolution)!==fingerprint(action.stableEvolutionExpected)))return null;
 return {schemaVersion:1,scope:'current-input-only; secondary-effects-require-observation',castContext:stamp,
  source:{entityId:source.id,cardId:source.cardId,controller:source.tags.CONTROLLER,zone:source.tags.ZONE,
   cardType:source.tags.CARDTYPE,cardText:source.cardText??null,
   parameters:Object.fromEntries(Object.entries(source.tags).filter(([k])=>k==='CARDTEXT'||/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(k)))},
  definition:{dbfId:card.dbfId,text:card.text},profile:banner?{kind:'existing-alliance-banner-input',targetBuffExpected:banner.action.targetBuffExpected,
   choiceStats:banner.action.allianceChoiceStats}:profile?{effect:profile.effect??null,targetType:profile.targetType,targetPolicy:profile.targetPolicy}
   :{kind:'existing-quilboar-choice',branches:choice.branches,both:choice.both},
  target:target?{entityId:target.id,cardId:target.cardId,controller:target.tags.CONTROLLER,zone:target.tags.ZONE,cardType:target.tags.CARDTYPE}:null,
  ...(stableEvolution?{stableEvolution}:{}),
  subOptionIndex:action.subOptionIndex??null,subOptionCardId:action.subOptionCardId??null};
}
function bindTerminalCandidate(candidate,brain,expected){
 const action=candidate.action;
 // This is the existing terminal candidate and its existing utility, not a
 // second planner. It must never become a closed growth line at a later node.
 const priorBind=candidate.actionForState,bindings=new WeakMap();
 const bind=(node,options)=>{
  if(bindings.has(node))return bindings.get(node);
  const bound=priorBind?priorBind(node,options):action,
   proof=bound&&terminalBinding(bound,node,id=>brain.card(id),{cards:brain.cards}),
   result=proof?{...bound,terminalCastExpected:proof}:null;
  if(result)bindings.set(node,result);return result;
 };
 const effect=expected.profile?.effect;
 const currentStats=candidate.ownedSpellAssessment&&effect?.duration==='permanent'
  &&(['stats','stats-all-friendly','stats-leftmost-friendly','stats-and-toggle-keyword'].includes(effect.kind)
   ||effect.kind==='stats-and-keyword'&&effect.nativeKeywordPrimary
    &&_reqTavernSpellPrimary().IDS.has(action.cardId));
 return {...candidate,terminal:true,modelBoundary:candidate.modelBoundary??'spell-secondary-effects-require-observation',
  // Buying value is not a second payoff of a spell already in hand. Its
  // bound current effect goes through T and the terminal valuation once.
  ...(currentStats?{validate:node=>!!bind(node),utility:0,utilityForState:undefined,
   apply:(draft,node)=>{
    const bound=bind(node),source=node.hand.find(e=>e.id===action.entityId),effect=bound?.terminalCastExpected?.profile.effect;
    if(!effect)return false;
    const primary=_reqEffectTransition().forecastTargetedSpell(draft,effect,bound.target,id=>brain.card(id),source,{cards:brain.cards});
    if(primary.status!=='deterministic'||!primary.nextState)return false;
    return require('./spell-forecast-state').applySpellForecast(draft,primary,{sourceEntityId:source.id});
   }}:{}),
  action:{...action,terminalCastExpected:expected},terminalForState:()=>true,actionForState:bind};
}
function decorateTerminalCandidate(candidate,{ctx,state,brain,diagnostics=[],getRuntimeContext=null,bannerCache=null}){
 const action=candidate.action,source=state.entities.get(action.entityId);
 // Deferred guides decide the terminal fallback when the cast is resolved.
 if(action.kind!=='play'||source?.tags.ZONE!=='HAND'||!['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)
  ||candidate.forecastOnly||candidate.deferredGuideSpell)return candidate;
 if(requiresSeasonHeldBinding(state,action)&&!action.seasonHeldSpellExpected){
  diagnostics.push({action,reason:'season15-held-spell-binding-missing',scope:'current-state'});return null;
 }
 if(hasSources(action))return candidate;
 const runtimeContext=getRuntimeContext?getRuntimeContext():undefined;
 const check=validate(state,action,id=>brain.card(id),{cards:brain.cards,runtimeContext});if(check.ok)return candidate;
 if(check.reason!=='spell-cast-binding-missing')return candidate;
 const expected=terminalBinding(action,ctx,id=>brain.card(id),{cards:brain.cards,bannerCache});
 if(!expected){diagnostics.push({action,reason:check.reason,scope:'current-state'});return null;}
 return bindTerminalCandidate(candidate,brain,expected);
}
function isCastCallback(unit,cardFor,targetId){
 if(require('./targeted-spell-hand-growth').scope(unit,targetId,cardFor)===false)return false;
 const text=String(cardFor(unit.cardId)?.text??'').replace(/<[^>]*>|\s/g,'');
 return !/^在你的回合结束时/.test(text)&&(_reqGuideSpellGrowth().IDS.has(unit.cardId)
  ||['BG27_005','BG27_005_G','BG28_707','BG28_707_G','BG33_825','BG33_825_G'].includes(unit.cardId)||/施放.{0,8}(?:酒馆)?法术/.test(text));
}
function needsBinding(ctx,action,cardFor){
 if(action.persistentShopGemExpected)return true;
 return (action.kind==='play'||action.kind==='activate'&&ctx.hand.some(e=>e.id===action.target&&['BG36_301t','BG36_371'].includes(e.cardId)))
  &&(action.kind==='play'&&require('../data/blood-gem-family').isGem(action.cardId)||ctx.board.some(e=>e.tags.SILENCED!==1&&e.tags.DORMANT!==1&&isCastCallback(e,cardFor,action.target)));
}
function currentCallbacks(ctx,action,cardFor){
 const entries=action.guideSpellExpected?.sources?.map(source=>({source,casts:action.guideSpellExpected.castCount}))
  ??action.resourceGrowthExpected?.castSources??[],current=_reqDataCurrentVisibleState(),activity=require('../data/current-activity'),
  boundFamilies=new Set(['guide-spell-engine','hooktail','azerite','bounty-repeat','deity-cast-engine','targeted-spell-hand-growth','each-type-cast-engine']);
 for(const unit of ctx.board){
  const isCallback=entries.some(e=>e.source.entityId===unit.id&&boundFamilies.has(e.source.family))||isCastCallback(unit,cardFor,action.target);
  if(!isCallback)continue;
  const s=activity.read(unit,'SILENCED').value,d=activity.read(unit,'DORMANT').value;
  if(s===null||d===null||['CONTROLLER','ZONE','CARDTYPE'].some(k=>!current.currentTag(unit,k)))return false;
  if(s||d)continue;
  if(Object.keys(unit.tags).some(k=>/^(?:CARDTEXT|AURA|TAG_SCRIPT_DATA_NUM_[1-6])$/.test(k)&&!current.currentTag(unit,k)))return false;
 }
 for(const {source,casts}of entries){
  if(source.family==='trinket-spell-replacement'){
   const e=ctx.trinkets?.find(e=>(e.id??e.entityId)===source.entityId),bound=e&&require('./trinket-spell-cast').inspect(e,ctx.playerId,cardFor);
   if(!bound||!['cardId','owner','rule','remainingBefore','threshold'].every(k=>bound[k]===source[k]))return false;
   continue;
  }
  if(source.family==='trinket-spell-quality'){
   const e=ctx.trinkets?.find(e=>e.id===source.entityId),bound=e&&require('./forest-spell-quality').inspect(e,ctx.playerId,cardFor);
   if(!bound||!['remainingBefore','attack','health','threshold','physicalOnly'].every(k=>bound[k]===source[k]))return false;
   continue;
  }
  if(['trinket-cast-resource','board-cast-resource'].includes(source.family)){
   const resources=require('./trinket-specialists').trinketSpellResource,board=source.family==='board-cast-resource',
    e=(board?ctx.board:ctx.trinkets)?.find(e=>e.id===source.entityId),
    bound=e&&(board?resources.boardCastResourceInspect(e,ctx.playerId,cardFor):resources.inspect(e,ctx.playerId,cardFor));
   if(!bound||bound.cardId!==source.cardId||bound.remainingBefore!==source.remainingBefore||bound.threshold!==source.threshold)return false;
   continue;
  }
  if(source.family==='trinket-gem-countdown'){
   const e=ctx.trinkets?.find(e=>e.id===source.entityId),bound=e&&require('./trinket-gem-countdown').inspect(e,ctx.playerId,cardFor);
   if(!bound||bound.remainingBefore!==source.remainingBefore||bound.threshold!==source.threshold)return false;
   continue;
  }
  if(source.family==='native-recruit-cast'){
   if(source.rule==='ossifier'){
    const entity=ctx.board.find(e=>e.id===source.entityId&&e.cardId===source.cardId);
    if(!entity||entity.id!==action.target||entity.tags.SILENCED||entity.tags.DORMANT
     ||!_reqNativeRecruitCast().isOssifier(entity.cardId,cardFor)
     ||entity.tags.TAG_SCRIPT_DATA_NUM_1!==source.remainingBefore
     ||Math.min((entity.cardId.endsWith('_G')?2:1)*source.casts,ctx.boardMax-ctx.board.length)!==source.summoned)return false;
    continue;
   }
   const entity=ctx.board.find(e=>e.id===source.entityId&&e.cardId===source.cardId),bound=entity&&_reqNativeRecruitCast().inspect(ctx,entity,cardFor);
   const {remainingAfter,casts,qualityAfter,globalGrowth,...opening}=source;
   if(['targeted-gem-mission','beast-layer'].includes(source.rule)&&source.entityId!==action.target)return false;
   if(!bound||fingerprint(bound)!==fingerprint(opening))return false;
   continue;
  }
  if(source.family==='native-cast-portrait'){
   if(!_reqNativeRecruitCast().portrait(ctx,cardFor).some(s=>s&&fingerprint(s)===fingerprint(source)))return false;
   continue;
  }
  if(source.family==='tavern-cast-parameters'){
   const shopOwner=source.shopOwner==null?null:ctx.botPlayerId,
    rows=source.shopOwner==null?[...ctx.board,...ctx.hand]:ctx.shop,
    entity=rows?.find(e=>e.id===source.entityId&&e.cardId===source.cardId),
    bound=entity&&require('./tavern-cast-parameters').inspect(entity,ctx.playerId,cardFor,{shopOwner});
   if(!bound||bound.shopOwner!==source.shopOwner||bound.zone!==(source.zone??'PLAY')
    ||fingerprint(bound.before)!==fingerprint(source.before))return false;
   continue;
  }
  if(source.family==='before-cast-quality'){
   const model=require('./spell-specialists').bubbleCrown,entity=ctx.trinkets?.find(e=>(e.id??e.entityId)===source.entityId),
    observed=entity&&model.inspect(entity,ctx.playerId,cardFor);
   if(!observed||fingerprint(observed.input)!==fingerprint(source.input))return false;
   continue;
  }
  if(source.family==='each-type-cast-portrait'){
   const rows=require('./each-type-spell-growth').portrait(ctx,cardFor);
   if(!rows.some(row=>row&&fingerprint(row)===fingerprint(source)))return false;
   continue;
  }
  if(['trinket-spell-growth','generated-cast-trinket'].includes(source.family)){
   const model=require('./trinket-spell-cast'),e=ctx.trinkets?.find(e=>(e.id??e.entityId)===source.entityId&&e.cardId===source.cardId),
    observed=e&&model.inspect(e,ctx.playerId,cardFor);
   if(!observed||fingerprint(observed)!==fingerprint(source))return false;
   continue;
  }
  if(source.family==='deity-portrait'){
   const portrait=require('./deity-portrait-source').inspect(ctx,cardFor);
   if(portrait.status!=='bound'||fingerprint(portrait.source)!==fingerprint(source))return false;
   continue;
  }
  if(!boundFamilies.has(source.family))continue;
   const e=ctx.board.find(e=>e.id===source.entityId&&e.cardId===source.cardId),c=cardFor(source.cardId);
   if(!e)return false;
   if(source.family==='guide-spell-engine'){
    const clientBuild=ctx.game?.clientBuild??ctx.clientBuild;
    if(!require('./guide-spell-source').guideDefinitionMatches(source.cardId,c,clientBuild))return false;
   }else{
    const f=require('../data/card-catalog.json').records[source.cardId];
    if(!f||f.printed.scriptSlots.some((n,i)=>(c?.scriptNums?.[i]??null)!==n
     ||c?.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]!=null&&c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]!==n))return false;
   }
  const row={id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE,
   silenced:activity.read(e,'SILENCED').value,dormant:activity.read(e,'DORMANT').value,bountyAura:e.tags.AURA,
   scriptData:e.tags,scriptSlotObservation:_reqDataCurrentScriptSlots().observation(e),cardText:e.tags.CARDTEXT};
  const verify=r=>_reqGuideSpellGrowth().verifyGuideSource(source,r,r,ctx.playerId,casts);
  if(!verify(row)||e.cardText!=null&&!verify({...row,cardText:e.cardText}))return false;
 }
 return true;
}
function validateResource(ctx,action,cardFor,cards){
 const reject=reason=>({ok:false,reason}),expected=action.resourceGrowthExpected,source=ctx.board.find(e=>e.id===action.entityId&&e.cardId===action.cardId),
  discarded=ctx.hand.find(e=>e.id===action.target&&['BG36_301t','BG36_371'].includes(e.cardId)),activation=require('../data/activated-effects'),
  profile=activation.activationProfile(source?.cardId),parameters=source&&activation.activationRuntime(source,profile),stamp=runtime.stamp(ctx);
 if(!expected?.castContext||!stamp||fingerprint(stamp)!==fingerprint(expected.castContext)
  ||!Array.isArray(expected.castRoster)||fingerprint(runtime.roster(ctx))!==fingerprint(expected.castRoster)
  ||expected.sourceEntityId!==action.entityId||expected.sourceCardId!==action.cardId||expected.discardedEntityId!==action.target
  ||!discarded)return reject('resource-current-cast-source-changed');
 const checkCast=()=>{
  const draft=structuredClone({...ctx,hand:ctx.hand.filter(e=>e.id!==action.target),transitionEvents:[]}),
   r=require('./resource-growth').applyResourceGrowth(ctx,draft,{action,handEntity:action.target},{cards:cards??{getCard:cardFor}});
  return r.reasons.some(reason=>reason!==require('./felboar-spell-counter').MEAL_BOUNDARY)
   ||!r.expected?.castSources||fingerprint(r.expected.castSources)!==fingerprint(expected.castSources)
   ?reject('resource-current-cast-chain-changed'):{ok:true};
 };
 // Executor binds Hatching against the current skill, cost and target before
 // this shared recheck of the discarded spell's cast chain.
 if(action.kind==='heroPower'&&action.cardId===require('./aberration-payout').HERO)return checkCast();
 if(!source||profile?.targetZone!=='HAND'||!parameters||profile.kind!==action.activation?.kind
  ||fingerprint({kind:profile.kind,...parameters})!==fingerprint(action.activation))return reject('resource-current-cast-source-changed');
 const activity=require('../data/current-activity'),current=_reqDataCurrentVisibleState(),script=_reqDataCurrentScriptSlots(),
  c=cardFor(source.cardId),f=require('../data/card-catalog.json').records[source.cardId],
  template=f?.printed.templateText??f?.printed.text,
  slots=new Set([profile.costSlot,...Object.values(profile.slots)]),t=source.tags,
  omittedZeroFee=['generate-tavern-spell','generate-aberration','grow-tavern-spells','discard-for-blood-gems','discard-for-deity'].includes(profile.kind)
   &&parameters.cost===0
   &&f?.printed.scriptSlots[profile.costSlot-1]===0&&!Object.hasOwn(t,'TAG_SCRIPT_DATA_NUM_'+profile.costSlot)
   &&source.tagSnapshot?.complete===true&&source.tagSnapshot.channel==='PowerTaskList'
   &&current.visible(source,{types:['MINION'],zones:['PLAY']}),
  render=explicit=>template.replace(/\{(\d+)\}/g,(placeholder,i)=>{
   const n=Number(i)+1,value=explicit&&n===profile.costSlot?t.INTERACTABLE_OBJECT_COST:script.read(source,n).value;
   return Number.isSafeInteger(value)&&value>=0?String(value):placeholder;
  }),allowedText=[template,render(false),render(true)];
 if(activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
  ||!f||c?.id!==source.cardId||c.dbfId!==f.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.text!==template||c.tags?.CARDTEXT!=null&&c.tags.CARDTEXT!==template
  ||Object.hasOwn(t,'INTERACTABLE_OBJECT_COST')&&(!Number.isSafeInteger(t.INTERACTABLE_OBJECT_COST)||t.INTERACTABLE_OBJECT_COST<0)
  ||!Object.hasOwn(t,'INTERACTABLE_OBJECT_COST')&&!omittedZeroFee&&script.read(source,profile.costSlot).value!==parameters.cost
  ||f.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??null)!==n
   ||c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]!=null&&c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]!==n)
  ||[1,2,3,4,5,6].some(n=>Object.hasOwn(t,'TAG_SCRIPT_DATA_NUM_'+n)&&(!slots.has(n)
   ||!Number.isSafeInteger(t['TAG_SCRIPT_DATA_NUM_'+n])||t['TAG_SCRIPT_DATA_NUM_'+n]<0||!current.currentTag(source,'TAG_SCRIPT_DATA_NUM_'+n)))
  ||t.CARDTEXT!=null&&(!current.currentTag(source,'CARDTEXT')||!allowedText.includes(t.CARDTEXT))
  ||source.cardText!=null&&!allowedText.includes(source.cardText)
  ||['CONTROLLER','CARDTYPE','ZONE','INTERACTABLE_OBJECT_COST','TAG_SCRIPT_DATA_NUM_1'].some(k=>Object.hasOwn(source.tags,k)&&!current.currentTag(source,k)))
  return reject('resource-current-activation-unobserved');
 return checkCast();
}
function requiresSeasonHeldBinding(state,action){
 return action.kind==='play'&&state.parser?.clientBuild===260747&&state.parser.gameType==='GT_BATTLEGROUNDS'
  &&runtime.season15HeldSpells().supported(action.cardId);
}
function validate(state,action,cardFor,{cards=null,runtimeContext=undefined}={}){
 const getCtx=()=>runtimeContext!==undefined?runtimeContext:runtime.fromState(state,cardFor);
 if(requiresSeasonHeldBinding(state,action)
  &&(!action.seasonHeldSpellExpected||!action.terminalCastExpected
  ||fingerprint(action.seasonHeldSpellExpected)!==fingerprint(action.terminalCastExpected)))
  return {ok:false,reason:'season15-held-spell-binding-missing'};
 if(action.keywordStewExpected){
  const ctx=getCtx(),known=ctx&&require('./keyword-stew').inspect(ctx,action,cardFor);
  if(!known||!require('node:util').isDeepStrictEqual(known,action.keywordStewExpected))return {ok:false,reason:'stew-current-target-or-keywords-changed'};
  if(!action.guideSpellExpected)return {ok:true,scope:'stew-primary-only'};
 }
 if(action.gemTransferExpected){
  const ctx=getCtx(),source=ctx?.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
  const current=source&&require('./gem-transfer-model').forecastGemTransfer(ctx,source,action.target,cardFor,cards??{getCard:cardFor});
  return current?.expected&&require('node:util').isDeepStrictEqual(current.expected,action.gemTransferExpected)
   ?{ok:true,scope:current.expected.primaryOnly?'gem-primary-only':'gem-transfer'}:{ok:false,reason:'gem-transfer-current-input-changed'};
 }
 if(action.evolutionExpected&&!require('./minion-evolution').validate(state,action,cardFor))return {ok:false,reason:'evolution-current-input-changed'};
 if(action.consumeSpellExpected&&!require('./sanity-consume').validate(state,action,cardFor,cards))return {ok:false,reason:'consume-current-food-or-target-changed'};
 if(action.randomShopGoldenExpected&&!require('./spell-specialists').randomShopGolden.validate(state,action,cardFor))return {ok:false,reason:'random-shop-golden-offers-changed'};
 if(action.targetedRefreshExpected&&!require('./targeted-shop-refresh').validate(state,action,cardFor))return {ok:false,reason:'targeted-refresh-current-input-changed'};
 if(action.terminalCastExpected){
  const ctx=getCtx(),expected=ctx&&terminalBinding(action,ctx,cardFor,{cards});
  return expected&&fingerprint(expected)===fingerprint(action.terminalCastExpected)
   ?{ok:true,scope:expected.scope}:{ok:false,reason:'spell-terminal-input-binding-changed'};
 }
 if(action.wanderingUseExpected)return require('./wandering-spell-link').validateBoundedAction(state,action,cardFor,{cards});
 if(action.kind==='play'&&action.resourceGrowthExpected?.quilboar){
  const choice=require('./quilboar-cycle').validateSpellChoiceAction(state,action,cardFor,{cards});
  if(choice!=null)return choice?{ok:true,scope:'current-shared-choose-one-spell-chain'}
   :{ok:false,reason:'spell-current-choice-chain-changed'};
 }
 if(typeof cardFor!=='function')cardFor=()=>null;
 if(action.kind==='play'&&(action.persistentShopGemExpected||action.randomShopBuffExpected)
  &&!action.guideSpellExpected&&!action.spellCastCounterExpected){
  const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),spec=_reqHandKnownSpells().definitionBound(source,{card:cardFor}),
   slots=_reqDataCurrentScriptSlots(),attack=source&&slots.read(source,1).value,
   health=source&&slots.read(source,2).value,expected=action.persistentShopGemExpected??action.randomShopBuffExpected;
  return ['persistent-shop-gems','persistent-random-shop-buff'].includes(spec?.kind)&&source.tags.CONTROLLER===state.humanPlayer?.()?.playerId
   &&action.target==null&&expected.sourceEntityId===source.id&&expected.sourceCardId===source.cardId
   &&expected.attack===attack&&expected.health===health&&[attack,health].every(Number.isSafeInteger)
   &&attack>=0&&health>=0&&(spec.kind==='persistent-shop-gems'||attack+health>0)
   ?{ok:true,scope:'persistent-primary-only; installation, callbacks and next refresh require observation'}
   :{ok:false,reason:'random-shop-buff-source-or-current-slots-unbound'};
 }
 if(action.kind==='play'&&action.cardId==='BG34_330'&&action.lockedDiscoveryExpected
  &&!action.guideSpellExpected&&!action.spellCastCounterExpected){
  const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),spec=_reqHandKnownSpells().definitionBound(source,{card:cardFor}),
   expected=action.lockedDiscoveryExpected,tier=state.snapshot?.()?.me?.hero?.tier;
  return spec?.kind==='locked-current-tier-discovery'&&source.tags.CONTROLLER===state.humanPlayer?.()?.playerId
   &&action.target==null&&expected.sourceEntityId===source.id&&expected.sourceCardId===source.cardId
   &&expected.tier===tier&&expected.lockedTurns===spec.lockedTurns
   ?{ok:true,scope:'locked-discovery-primary-only; offer and cast callbacks require observation'}
   :{ok:false,reason:'locked-discovery-current-source-or-tier-unbound'};
 }
 if(action.kind==='play'&&action.cardId==='BG28_805'&&action.goldCapCastExpected
  &&!action.guideSpellExpected&&!action.spellCastCounterExpected){
  const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),spec=_reqHandKnownSpells().definitionBound(source,{card:cardFor});
  return spec?.kind==='gold-cap'&&source.tags.CONTROLLER===state.humanPlayer?.()?.playerId
   &&action.target==null&&action.goldCapCastExpected.sourceEntityId===source.id
   &&(action.goldCapCastExpected.capacityIncrease===spec.amount
    ||action.goldCapCastExpected.castCount===null&&action.goldCapCastExpected.capacityIncrease===null
     &&action.goldCapCastExpected.singleCastAmount===spec.amount)
   ?{ok:true,scope:'capacity-primary-only; cap and cast callbacks require fresh observation'}
   :{ok:false,reason:'gold-cap-current-source-unbound'};
 }
 // Alchemy's fixed golden primary is executable on its fresh target even if
 // secondary cast callbacks are not forecast. It is terminal: no callback is
 // credited and the next decision must use the observed post-cast state.
 const golden=require('./golden-hammer');
 if(action.kind==='play'&&[golden.ALCHEMY,golden.MOTHER_EYE].includes(action.cardId)){
  return action.goldenExpected?.primary&&golden.validateAction(state,action,cardFor,cards)
   ?{ok:true,scope:'golden-primary-only; cast callbacks require fresh observation'}
   :{ok:false,reason:'current-permanent-golden-primary-unbound'};
 }
 const spellcraft=require('../data/current-spellcraft').validateAction(state,action,cardFor);
 if(spellcraft&&!spellcraft.ok)return spellcraft;
 if(require('./activation-spell-payout').isHandResource(action.knownSpellPayoutExpected))return require('./activation-spell-payout').validateAction(state,action,cardFor,cards)
  ?{ok:true}:{ok:false,reason:'known-hand-spell-current-source-or-capacity-changed'};
 if(action.heroPowerDiscoverExpected&&!action.guideSpellExpected)return _reqHandKnownSpells().validateHeroPowerDiscovery(state,action,cardFor)
  ?{ok:true,scope:'current spell input; skill offer and replacement require observation'}
  :{ok:false,reason:'hero-power-discovery-current-source-changed'};
 if(action.combatIncomeExpected&&!action.guideSpellExpected)return _reqHandKnownSpells().validateCombatIncomeUse(state,action,cardFor)
  ?{ok:true,scope:'current source use; conditional income requires actual settlement'}
  :{ok:false,reason:'combat-income-current-source-changed'};
 if(action.combatSpellExpected&&!action.guideSpellExpected)return _reqHandKnownSpells().validateCombatSpellUse(state,action,cardFor)
  ?{ok:true,scope:'current combat-spell source input; installation requires observation'}
  :{ok:false,reason:'combat-spell-current-source-or-installation-changed'};
 if(action.freeRefreshExpected&&!_reqHandKnownSpells().validateFreeRefreshCast(state,action,cardFor))
  return {ok:false,reason:'free-refresh-current-source-or-count-changed'};
 const reject=reason=>({ok:false,reason}),held=state.entities.get(action.entityId),typed=hasSources(action),
  maybeCast=action.kind==='play'&&held?.tags?.CARDTYPE!=='MINION',
  maybeDiscard=action.kind==='activate'&&['BG36_301t','BG36_371'].includes(state.entities.get(action.target)?.cardId);
 if(!typed&&!maybeCast&&!maybeDiscard)return {ok:true};
 const ctx=getCtx();
 if(!ctx){const owner=state.humanPlayer?.()?.playerId,rawPotential=require('../data/blood-gem-family').isGem(held?.cardId)||[...state.entities.values()].some(e=>e.tags?.CONTROLLER===owner&&e.tags.CARDTYPE==='MINION'
   &&(require('./dark-discovery').giftCandidate({...e,enchantments:state.enchantmentsOn?.(e.id)},cardFor)||e.tags.ZONE==='PLAY'&&isCastCallback(e,cardFor)));
  return typed||rawPotential?reject('spell-current-context-unobserved'):{ok:true};}
 const carriers=[...ctx.board,...ctx.hand].filter(e=>e.tags?.CARDTYPE==='MINION'),
  inspected=require('./spell-siphon').inspectCarriers(carriers,ctx.playerId,cardFor);
 if(!typed&&inspected.status==='known'&&!inspected.sources.length&&!needsBinding(ctx,action,cardFor))return {ok:true};
 if(!currentCallbacks(ctx,action,cardFor))return reject('spell-current-callback-unobserved');
 if(action.kind==='activate'||action.kind==='heroPower'&&action.cardId===require('./aberration-payout').HERO)
  return validateResource(ctx,action,cardFor,cards);
 if(action.kind!=='play')return reject('resource-self-cast-preflight-not-bound');
 const expected=action.guideSpellExpected,stamp=runtime.stamp(ctx),source=ctx.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
 if(!expected?.castContext)return reject('spell-cast-binding-missing');
 if(!stamp||fingerprint(stamp)!==fingerprint(expected.castContext)||!source)return reject('spell-cast-context-changed');
 const current=_reqDataCurrentVisibleState();
 if(['CONTROLLER','ZONE','CARDTYPE','CARDTEXT'].some(k=>Object.hasOwn(source.tags,k)&&!current.currentTag(source,k)))return reject('spell-current-source-unobserved');
 const known=_reqHandKnownSpells();
 if(known.SPECS[source.cardId]&&!known.definitionBound(source,{card:cardFor}))return reject('spell-current-source-definition-changed');
 const effects=require('../data/effects'),profile=_reqTavernSpellPrimary().withCurrentTier(effects.withObservedBuffAmounts(effects.effectProfile(source.cardId,{getCard:cardFor}),source),ctx);
 const spec=known.SPECS[source.cardId],discovery=spec?.kind==='discover-tier';
 let effect=profile?.effect;
 if(discovery){
  const tier=_reqDataCurrentScriptSlots().read(source,spec.tierSlot).value,d=action.discoverExpected;
  if(!Number.isSafeInteger(tier)||tier<1||tier>7||d?.tier!==tier||d.sourceEntityId!==source.id
    ||d.sourceCardId!==source.cardId||action.target!=null)return reject('discovery-current-source-or-tier-changed');
  effect={kind:'cast-callbacks-only'};
 }else if(spec?.kind==='discover-minion'){
  const d=action.discoverExpected;
  if(d?.schema!=='ordinary-minion-discover-use/v1'||d.sourceEntityId!==source.id||d.sourceCardId!==source.cardId
   ||d.filter!==(spec.filter??null)||d.fixedTier!==(spec.fixedTier??null)||d.discoveriesPerCast!==(spec.discoveriesPerCast??1)||action.target!=null
   ||d.handCount!==ctx.hand.length||d.handMax!==ctx.handMax||fingerprint(d.context)!==fingerprint(stamp))
   return reject('ordinary-discovery-current-source-changed');
  effect={kind:'cast-callbacks-only'};
 }else if(spec?.kind==='discover-hero-power'&&action.heroPowerDiscoverExpected){
  if(!known.validateHeroPowerDiscovery(state,action,cardFor))return reject('hero-power-discovery-current-source-changed');
  effect={kind:'cast-callbacks-only'};
 }else if(spec?.kind==='combat-outcome-income'&&action.combatIncomeExpected){
  if(!known.validateCombatIncomeUse(state,action,cardFor))return reject('combat-income-current-source-changed');
  effect={kind:'cast-callbacks-only'};
 }else if(spec?.kind==='combat-spell'&&action.combatSpellExpected){
  if(!known.validateCombatSpellUse(state,action,cardFor))return reject('combat-spell-current-source-or-installation-changed');
  effect={kind:'cast-callbacks-only'};
 }else if(spec?.kind==='set-armor'){
  const e=action.armorSetExpected;
  if(action.target!=null||e?.schema!=='armor-set/v1'||e.sourceEntityId!==source.id
   ||e.sourceCardId!==source.cardId||e.owner!==ctx.playerId||e.afterArmor!==spec.armor
   ||e.beforeArmor!==(Number.isSafeInteger(ctx.armor)&&ctx.armor>=0?ctx.armor:null)
   ||fingerprint(e.context)!==fingerprint(stamp))return reject('armor-set-current-source-or-armor-changed');
  effect={kind:'set-armor',armor:spec.armor};
 }else if(spec?.kind==='gold-cap'&&action.goldCapCastExpected){
  if(action.target!=null||action.goldCapCastExpected.sourceEntityId!==source.id
   ||action.goldCapCastExpected.singleCastAmount!==spec.amount)return reject('gold-cap-current-source-unbound');
  effect={kind:'increase-gold-cap',amount:spec.amount};
 }else if(['persistent-shop-gems','persistent-random-shop-buff'].includes(spec?.kind)
  &&(action.persistentShopGemExpected||action.randomShopBuffExpected)){
  const primary=action.persistentShopGemExpected??action.randomShopBuffExpected,
   slots=_reqDataCurrentScriptSlots();
  if(action.target!=null||primary.sourceEntityId!==source.id||primary.sourceCardId!==source.cardId
   ||primary.attack!==slots.read(source,1).value||primary.health!==slots.read(source,2).value)
   return reject('persistent-shop-current-source-or-amount-changed');
  effect={kind:'cast-callbacks-only'};
 }else if(spec?.kind==='locked-current-tier-discovery'&&action.lockedDiscoveryExpected){
  const primary=action.lockedDiscoveryExpected;
  if(action.target!=null||primary.sourceEntityId!==source.id||primary.sourceCardId!==source.cardId
   ||primary.tier!==ctx.tier||primary.lockedTurns!==spec.lockedTurns)
   return reject('locked-discovery-current-source-or-tier-unbound');
  effect={kind:'cast-callbacks-only'};
 }else if(source.cardId==='BG31_880'){
  effect=_reqAllianceBanner().currentPrimary(ctx,action,cardFor);
  if(!effect)return reject('alliance-banner-current-branch-unobserved');
 }else if(!profile||profile.executionReady===false)return reject('spell-primary-current-effect-unobserved');
 const r=_reqEffectTransition().forecastSpellWithBoardTriggers(ctx,effect,action.target??null,cardFor,source,{cards});
 if(!r.nextState)return reject('spell-current-cast-chain-unobserved');
 const actual=_reqGuideSpellGrowth().spellExpectation(r,ctx,source,action.target??null);
 if(fingerprint(actual)!==fingerprint(expected))return reject('spell-current-cast-chain-changed');
 if(spec?.kind==='set-armor'&&action.armorSetExpected.castCount!==actual.castCount)
  return reject('armor-set-current-cast-count-changed');
 if(spec?.kind==='discover-hero-power'&&action.heroPowerDiscoverExpected.castCount!==(r.status==='deterministic'?actual.castCount:null))
  return reject('hero-power-discovery-current-cast-count-changed');
 if(spec?.kind==='combat-outcome-income'&&action.combatIncomeExpected.castCount!==(r.status==='deterministic'?actual.castCount:null))
  return reject('combat-income-current-cast-count-changed');
 if(spec?.kind==='combat-spell'&&action.combatSpellExpected.castCount!==(r.status==='deterministic'?actual.castCount:null))
  return reject('combat-spell-current-cast-count-changed');
 if(spec?.kind==='discover-minion'&&action.discoverExpected.castCount!==(r.status==='deterministic'?actual.castCount:null))
  return reject('ordinary-discovery-current-cast-count-changed');
 if(spec?.kind==='gold-cap'&&action.goldCapCastExpected){
  const count=r.status==='deterministic'?actual.castCount:null,
   amount=count===null?null:spec.amount*count;
  if(action.goldCapCastExpected.castCount!==count||action.goldCapCastExpected.capacityIncrease!==amount)
   return reject('gold-cap-current-cast-count-changed');
 }
 if(['persistent-shop-gems','persistent-random-shop-buff'].includes(spec?.kind)){
  const primary=action.persistentShopGemExpected??action.randomShopBuffExpected,
   count=r.status==='deterministic'?actual.castCount:null;
  if(primary?.castCount!==count)return reject('persistent-shop-current-cast-count-changed');
 }
 if(spec?.kind==='locked-current-tier-discovery'&&action.lockedDiscoveryExpected){
  const count=r.status==='deterministic'?actual.castCount:null;
  if(action.lockedDiscoveryExpected.castCount!==count)return reject('locked-discovery-current-cast-count-changed');
 }
 if(action.resourceGrowthExpected?.linkedDiscardExpected&&action.resourceGrowthExpected.castSources?.length){
  const draft=require('./state-semantics').makeSearchState(ctx);
  require('./spell-forecast-state').applySpellForecast(draft,r,{sourceEntityId:action.entityId,allowKnownPrefix:true});
  const resources=require('./resource-growth').applyResourceGrowth(ctx,draft,{action,handEntity:action.entityId},
   {cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor)});
  if(resources.reasons.length||fingerprint(resources.expected)!==fingerprint(action.resourceGrowthExpected))return reject('linked-discard-current-cast-chain-changed');
 }
 return {ok:true};
}
function bindLegacy(action,{state,ctx,brain,legal,forecastBudget=null}){
 if(!action)return action;
 if(require('../actions').isExcludedVariant(action,legal.find(a=>a.kind===action.kind&&a.entityId===action.entityId)))return null;
 const raw=state.entities.get(action.entityId),held=[...ctx.hand,...ctx.board,...ctx.shop].find(e=>e.id===action.entityId&&e.cardId===raw?.cardId)
  ??(raw&&(state.currentEntity?.(raw)??raw));
 const linked=action.kind==='play'&&require('./wandering-spell-link').link(ctx,held);
 if(action.kind==='play'&&held?.tags.CARDTYPE==='MINION'){
  const expected=require('./tomb-turning').binding(ctx,action.entityId);
  if(expected){
   if(action.magneticExpected||action.magneticOnly||(held.tags.MAGNETIC===1||held.tags.MODULAR===1)&&action.target!=null)return null;
   action={...action,playDeathExpected:expected};
  }
 }
 if(action.kind==='play'&&!linked&&held?.cardId==='BG28_698'){
  if(action.gemTransferExpected)return action;
  const r=require('./gem-transfer-model').forecastGemTransfer(ctx,held,action.target,id=>brain.card(id),brain.cards);
  if(r.expected)return {...action,gemTransferExpected:r.expected};
 }
 if(action.kind==='play'&&require('./undead-sacrifice-models').mawCaster.IDS.has(held?.cardId))
  return action.mawCasterExpected||legal.some(group=>group.kind==='play'&&group.entityId===action.entityId
   &&!(group.targets||[]).length)?action:null;
 if(action.kind==='play'&&_reqGraverobber().IDS.has(held?.cardId)){
  if(action.graverobberExpected)
   return _reqGraverobber().validate(state,{...action,cardId:held.cardId},id=>brain.card(id))?action:null;
  const group=legal.find(g=>g.kind==='play'&&g.entityId===action.entityId);
  if(!group)return null;
  if(!(group.targets||[]).length)return action;
  return _reqGraverobber().candidates({brain,ctx,action:group,entity:held})
   .find(c=>action.target==null||c.action.target===action.target)?.action??null;
 }
 if(action.kind==='play'&&!linked&&held?.cardId==='BG35_912'){
  const group=legal.find(a=>a.kind==='play'&&a.entityId===action.entityId);
  return group?require('./eonar-native').buildCandidates({brain,ctx,action:group,entity:held}).find(c=>action.target==null||c.action.target===action.target)?.action??null:null;
 }
 if(action.kind==='play'&&!linked&&_reqMinionAcquisitionNative().configs[held?.cardId]){
  const group=legal.find(a=>a.kind==='play'&&a.entityId===action.entityId);
  return group?_reqMinionAcquisitionNative().buildCandidates({brain,ctx,action:group,entity:held})[0]?.action??null:null;
 }
 if(action.kind==='play'&&!linked&&['BG28_888','BG34_272'].includes(held?.cardId)){
  const group=legal.find(a=>a.kind==='play'&&a.entityId===action.entityId);
  return group?require('./tribal-primary-spells').buildCandidates({brain,ctx,action:group,entity:held})[0]?.action??null:null;
 }
 const inspect=require('./spell-siphon').inspectCarriers(
  [...ctx.board,...ctx.hand].filter(e=>e.tags?.CARDTYPE==='MINION'),ctx.playerId,id=>brain.card(id));
 if(inspect.status==='known'&&!inspect.sources.length&&!linked&&!hasSources(action)&&!needsBinding(ctx,action,id=>brain.card(id))||!['play','activate'].includes(action.kind))return action;
 if(action.kind==='play'&&!linked&&held?.tags.CARDTYPE==='MINION'||action.kind==='activate'&&!['BG36_301t','BG36_371'].includes(state.entities.get(action.target)?.cardId)
  &&!(action.targets||[]).some(id=>['BG36_301t','BG36_371'].includes(state.entities.get(id)?.cardId)))return action;
 const group=legal.find(a=>a.kind===action.kind&&a.entityId===action.entityId);if(!group||!held)return null;
 if(!linked&&action.consumeSpellExpected&&action.terminalCastExpected)return action;
 const candidates=require('./recruit-candidates').buildRecruitCandidates({brain,ctx,state,legal:[group],forecastBudget});
 let bound;
 if(action.kind==='play'){
  for(const c of candidates){
   if(c.action.kind!=='play'||c.action.entityId!==action.entityId||action.target!=null&&c.action.target!==action.target)continue;
   const input=c.deferredGuideSpell?c.actionForState(ctx,{forecastBudget}):c.action;
   if(!input)continue;
   const linkedInput=input.wanderingUseExpected||input.wanderingDeploymentExpected;
   if(linked&&!linkedInput){
    const effect=_reqEffectTransition().applyCandidateTransition(ctx,c,{strict:true,cards:brain.cards,forecastBudget});
    if(!effect.resourceGrowthExpected?.linkedDiscardExpected)continue;
    bound={...input,resourceGrowthExpected:effect.resourceGrowthExpected,
     ...(effect.playedCardStatsExpected?{playedCardStatsExpected:effect.playedCardStatsExpected}:{})};break;
   }
   if(!input.guideSpellExpected&&!input.terminalCastExpected&&!linkedInput)continue;
   bound=input;break;
  }
 }else{
  for(const c of candidates.filter(c=>c.action.kind==='activate'&&c.action.entityId===action.entityId&&(action.target==null||c.action.target===action.target))){
   const r=_reqEffectTransition().applyCandidateTransition(ctx,c,{cards:brain.cards});
   if(r.nextState&&r.resourceGrowthExpected?.castSources){bound={...c.action,resourceGrowthExpected:r.resourceGrowthExpected};break;}
  }
 }
 if(!bound||!validate(state,bound,id=>brain.card(id),{cards:brain.cards}).ok)return null;
 const rebound={...action,...bound};
 if(!bound.terminalCastExpected)delete rebound.terminalCastExpected;
 return rebound;
}
module.exports={validate,hasSources,bindLegacy,currentCallbacks,terminalBinding,bindTerminalCandidate,decorateTerminalCandidate,nativePrimaryPreflight};
