'use strict';
const guideRuleText = () => require('../data/guide-rule-text');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modUtil = require('node:util');
const _reqActivationSpellPayout = () => require('./activation-spell-payout');
const _reqEffectTransition = () => require('./effect-transition');
const _reqGuideSpellGrowth = () => require('./guide-spell-growth');
const _reqStateSemantics = () => require('./state-semantics');
const _reqActivationModel = () => require('./activation-model');
const _reqAutomaticGemBattlecry = () => require('./automatic-gem-battlecry');

// These are source-bound recruit effects. Resources stop at arrival; no
// generated identity, discovery result or future shop enters the forecast.
const guide=require('../data/local-battleground-guides.json');
const botanist=require('../data/botanist-choice');
const {SEASON_15_BUILD,isSeason15Build}=require('../data/season-card-data');
const plain=s=>String(s||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const id=e=>e?.id??e?.entityId;
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const base=cid=>cid?.replace(/_G$/,'');
const BODIES=new Set(['BG32_237','BG30_123','BG31_320','BG36_341','BG36_330','BG36_332']);
const ALLIANCE_FLAG='BG31_880';
const CHOICE_SPELLS=new Set([ALLIANCE_FLAG,'BG31_881','BG31_886','BG31_890','BG31_893']);
const STAT_CHOICE_SPELLS=new Set([ALLIANCE_FLAG,'BG31_881','BG31_886']);
const isShopChoiceSpell=cid=>STAT_CHOICE_SPELLS.has(cid)||cid==='BG31_890';
const branchIds=cid=>cid==='BG31_893'?['BG31_326t','BG31_326t2']:[cid+'t',cid+'t2'];
const RULES={
 BG32_237:{dbfId:120223,text:'抉择：在本局对战中，你的酒馆法术使随从额外获得+1攻击力；或者+1生命值。'},
 BG32_237_G:{dbfId:120224,text:'抉择：在本局对战中，你的酒馆法术使随从额外获得+2攻击力；或者+2生命值。'},
 BG27_084:{dbfId:108909,text:'抉择：使一只野兽获得+{0}/+{1}和复生；或者+{2}攻击力和风怒。'},
 BG27_084_G:{dbfId:108910,text:'抉择：使一只野兽获得+{0}/+{1}和复生；或者+{2}攻击力和风怒。'},
 BG36_330:{dbfId:132630,text:'抉择：获得{0}次免费的刷新；或者获取{1}张鲜血宝石。'},
 BG36_330_G:{dbfId:132631,text:'抉择：获得{0}次免费的刷新；或者获取{1}张鲜血宝石。'},
 BG36_332:{dbfId:132634,text:'抉择：随机获取一张野猪人牌；或者使你的铸币上限提高{0}枚。'},
 BG36_332_G:{dbfId:132635,text:'抉择：随机获取2张野猪人牌；或者使你的铸币上限提高{0}枚。'},
 BG31_825:{dbfId:115897,text:'抉择：下回合获得2枚铸币；或者在两回合后获得4枚铸币。'},
 BG31_825_G:{dbfId:115898,text:'抉择：下回合获得4枚铸币；或者在两回合后获得8枚铸币。'},
 BG30_123:{dbfId:113154,text:'抉择：在本局对战中，你的鲜血宝石使随从额外获得+{0}/+{1}；或者获取{2}张鲜血宝石。'},
 BG30_123_G:{dbfId:113155,text:'抉择：在本局对战中，你的鲜血宝石使随从额外获得+{0}/+{1}；或者获取{2}张鲜血宝石。'},
 BG31_320:{dbfId:116182,text:'抉择：获取{0}张鲜血宝石；或者获取一张宝石特训。'},
 BG31_320_G:{dbfId:116183,text:'抉择：获取{0}张鲜血宝石；或者获取2张宝石特训。'},
 [ALLIANCE_FLAG]:{dbfId:117567,type:'Battleground_spell',text:'抉择：使一个随从获得+{0}/+{1}；或者+{2}/+{3}。'},
 BG31_886:{dbfId:117584,type:'Battleground_spell',text:'抉择：使一个随从获得+{0}/+{1}，触发两次；或者使你的随从获得+{2}/+{3}。'},
 BG31_881:{dbfId:117573,type:'Battleground_spell',text:'抉择：使你的随从获得+{0}/+{1}；或者在你的下个回合开始时，使你的随从获得+{0}/+{1}，触发两次。'},
 BG31_890:{dbfId:115910,type:'Battleground_spell',text:'抉择：发现一张你当前等级的随从牌；或者一张你当前等级的酒馆法术牌。'},
 BG31_893:{dbfId:116596,type:'Spell',text:'抉择：在本局对战中，你的鲜血宝石会使随从额外获得+1攻击力；或者+1生命值。'}
};
const { BRANCHES, branchDefinition } = require('../data/quilboar-branch-defs');
function rule(e,cardFor,context){
 if(botanist.isCurrent(context,e?.cardId)){
  const card=cardFor(e.cardId), definition=botanist.definition(e.cardId);
  return botanist.matches(card,definition)&&[e.tags?.CARDTEXT,e.cardText].every(text=>text==null
   ||guideRuleText().exactVariants(definition.text,e.tags||{}).some(rendered=>plain(text)===plain(rendered)));
 }
 const expected=RULES[e?.cardId]||guide.rules[e?.cardId],c=cardFor(e?.cardId);
 const ok=t=>plain(t)===expected.text||plain(t)===expected.currentText
  ||guideRuleText().exactVariants(expected.text,e.tags||{}).some(v=>plain(t)===plain(v));
 return !!expected&&c?.id===e.cardId&&c.dbfId===expected.dbfId&&c.set==='Battlegrounds'
  &&c.type===(expected.type||'Minion')&&ok(c.text)
  &&(e.tags?.CARDTEXT==null||ok(e.tags.CARDTEXT));
}
const owned=(e,p,zone='PLAY')=>e?.tags?.CONTROLLER===p&&e.tags.ZONE===zone;
const active=(e,p)=>owned(e,p)&&e.tags.CARDTYPE==='MINION'&&!e.tags.SILENCED&&!e.tags.DORMANT;
const slots=e=>Object.fromEntries(Object.entries(e.tags||{}).filter(([k])=>/^TAG_SCRIPT_DATA_NUM_/.test(k)));
function chooseMode(before,e,action,cardFor,{forecast=false,discoveryBoth=null}={}){
 // Missing attachment observations are not proof that an intrinsic
 // both-effects enchantment is absent.
 const nativeBoth=e.tags.CHOOSE_BOTH===1&&require('../data/current-visible-state').currentTag(e,'CHOOSE_BOTH');
 if(!Array.isArray(e.enchantments)&&!nativeBoth)return null;
 const sources=(before.board||[]).filter(x=>active(x,before.playerId)&&base(x.cardId)==='BG31_327');
 if(sources.some(x=>!rule(x,cardFor)||!integer(x.tags.TAG_SCRIPT_DATA_NUM_1)
   ||x.tags.TAG_SCRIPT_DATA_NUM_1>(x.cardId.endsWith('_G')?2:1)))return null;
 const enchant=(e.enchantments||[]).find(x=>x.cardId==='BG31_850e'&&x.attachedEntityId===id(e));
 if(e.cardId==='BG31_893'&&(enchant||nativeBoth||forecast&&discoveryBoth))return null;
 if(enchant){const c=cardFor('BG31_850e');
  if(c?.dbfId!==116012||c.type!=='Enchantment'||c.set!=='Battlegrounds'
   ||plain(c.text)!=='这张抉择随从牌同时拥有两种效果。')return null;
 }
 const charged=sources.filter(x=>x.tags.TAG_SCRIPT_DATA_NUM_1>0);
 const granted=forecast?discoveryBoth:null;
 if(enchant||charged.length||nativeBoth||granted){
  if(action.subOptionIndex!=null||action.subOptionCardId!=null)return null;
  // Original R12: the first pioneer exhausted, the second still at one.
  // Overlapping active charges have no observed consumption order here.
  if(!enchant&&!granted&&charged.length>1)return null;
  return {both:true,branches:[0,1],sources,consume:enchant||granted?null:charged[0],enchant:enchant||null,nativeBoth,discoveryBoth:granted,
   unknownConsumption:enchant||granted?charged:[]};
 }
 const branches=branchIds(e.cardId);
 const branchId=forecast?action.deferredSubOptionCardId:action.subOptionCardId;
 if(!forecast&&!Number.isInteger(action.subOptionIndex)||!branches.includes(branchId))return null;
 const branch=cardFor(branchId),expected=BRANCHES[branchId];
 if(botanist.isCurrent(before,e.cardId)){
  if(!botanist.matches(branch,botanist.definition(branchId)))return null;
 }else if(!expected||branch?.id!==branchId||branch.dbfId!==expected[0]||branch.set!=='Battlegrounds'
  ||branch.type!=='Spell'||plain(branch.text)!==expected[1])return null;
 return {both:false,branches:[expected[2]??branches.indexOf(branchId)],sources,consume:null,enchant:null};
}
function statChoiceEffect(source,branches){
 const n=k=>source.tags['TAG_SCRIPT_DATA_NUM_'+k];
 if(source.cardId===ALLIANCE_FLAG){
  const read=slot=>require('../data/current-script-slots').read(source,slot).value,
   amounts=[1,2,3,4].map(read);
  if(!amounts.every(integer))return {};
  const [hammerAttack,hammerHealth,shieldAttack,shieldHealth]=amounts;
  return {kind:'stats',attack:hammerAttack+shieldAttack,health:hammerHealth+shieldHealth,
   duration:'permanent',nativeCurrentStats:true,statApplications:[
    {attack:hammerAttack,health:hammerHealth,count:1,statAttachmentCardId:'BG31_880te'},
    {attack:shieldAttack,health:shieldHealth,count:1,statAttachmentCardId:'BG31_880te2'}]};
 }
 if(source.cardId==='BG31_881')return {kind:branches.includes(0)?'stats-all-friendly':'cast-callbacks-only',
  attack:n(1),health:n(2),duration:'permanent',nativeCurrentStats:true,statAttachmentCardId:'BG31_881te'};
 const targeted={attack:n(1),health:n(2),count:2,statAttachmentCardId:'BG31_886te'};
 return branches.includes(0)?{kind:'stats',attack:2*n(1),health:2*n(2),duration:'permanent',
  nativeCurrentStats:true,statApplications:branches.includes(1)?[targeted,
   {attack:n(3),health:n(4),count:1,target:'board',statAttachmentCardId:'BG31_886t2e'}]:targeted}
  :{kind:'stats-all-friendly',attack:n(3),health:n(4),duration:'permanent',nativeCurrentStats:true,
   statAttachmentCardId:'BG31_886t2e'};
}
function statChoiceOrderGain(ctx,source,action,cardFor){
 if(!STAT_CHOICE_SPELLS.has(source.cardId)||!rule(source,cardFor))return 0;
 const mode=chooseMode(ctx,source,action,cardFor,{forecast:!!action.deferredSubOptionCardId});
 if(!mode)return 0;
 const effect=statChoiceEffect(source,mode.branches),recipients=ctx.board.filter(e=>owned(e,ctx.playerId)&&e.tags.CARDTYPE==='MINION'&&!e.tags.DORMANT);
 if(![effect.attack,effect.health].every(integer))return 0;
 if(effect.kind==='stats-all-friendly')return (effect.attack+effect.health)*recipients.length;
 if(effect.kind!=='stats'||!recipients.some(e=>id(e)===action.target))return 0;
 const group=Array.isArray(effect.statApplications)?effect.statApplications.find(a=>a.target==='board'):null;
 return effect.attack+effect.health+(group&&[group.attack,group.health].every(integer)?(group.attack+group.health)*recipients.length:0);
}
function forestPrimaryForecast(draft,source,mode,action,cardFor,{cards,forecastBudget=null}={}){
 const shared=_reqEffectTransition(),bindChoicePrimary=castSource=>statChoiceEffect(castSource,mode.branches);
 const effect=bindChoicePrimary(source);
 if(![effect.attack,effect.health].every(integer))return null;
 const state=_reqStateSemantics().makeSearchState(draft,{shareLiveObservations:true}),targeted=effect.kind==='stats',targetId=targeted?action.target:null;
 const affected=targeted?state.board.filter(e=>id(e)===targetId):state.board;
 if(!affected.length||affected.some(e=>!owned(e,state.playerId)||e.tags.CARDTYPE!=='MINION'
   ||e.tags.DORMANT||![e.tags.ATK,e.tags.HEALTH].every(integer)))return null;
 let r=shared.forecastSpellWithBoardTriggers(state,effect,targetId,cardFor,source,{cards,forecastBudget,bindChoicePrimary});
 if(r.reasons?.includes('admissible-time-budget'))return r;
 // The shared helper's no-engine fast path does not inspect trinkets.
 // An unknown repeat modifier must still stop this typed route there.
 const knownEngines=_reqGuideSpellGrowth().IDS;
 if([...(state.board||[]),...(state.trinkets||[]),...(state.questRewardEntities||[]),...(state.heroPowers||[])]
  .some(e=>!e.tags?.SILENCED&&!e.tags?.DORMANT&&!knownEngines.has(e.cardId)
   &&!require('./first-spell-repeat').handles(e,state,r.guideSources?.filter(s=>s.family==='first-spell-repeat')||[])
   &&!require('./first-spell-repeat').inactiveDuringRecruit(e,state,cardFor)
   &&/法术.{0,20}(?:额外施放|施放两次|施放三次|再次施放)/.test(plain(e.tags?.CARDTEXT??cardFor(e.cardId)?.text))))
  r={status:'observation-boundary',reasons:['guide-spell-additional-repeat-unmodeled']};
 if(!r.nextState){
  const prefix=shared.forecastTargetedSpell(state,effect,targetId,cardFor,source,{cards});
  if(!prefix.nextState)return null;
  r={...prefix,status:'observation-boundary',knownPrefix:true,castCount:1,
   requestedCastCount:r.requestedCastCount??r.castCount??null,
   guideSources:[],
   reasons:[...(r.reasons||[]),...(prefix.reasons||[]),'quilboar-spell-interaction-requires-observation']};
 }
 return {...r,castCount:r.castCount??1};
}
function applyQuilboarGrowth(before,draft,candidate,{cards,forecastBudget=null,random=null}={}){
 const events=[],sources=[],reasons=[],a=candidate.action||{},p=before.playerId,cardFor=cid=>cards?.getCard?.(cid,false);
 const e=(before.hand||[]).find(e=>id(e)===a.entityId&&e.cardId===a.cardId),c=cardFor(e?.cardId);
 if(a.kind!=='play'||!e||!(e.tags?.CHOOSE_ONE===1||c?.mechanics?.includes('CHOOSE_ONE')))return {events,sources,reasons};
 const deferredPrimary=candidate.deferredGoldPrimaryModeled===true&&['BG31_825','BG31_825_G'].includes(e.cardId),
  beastPrimary=candidate.beastChoicePrimaryModeled===true&&['BG27_084','BG27_084_G'].includes(e.cardId);
 // Its primary and Pioneer charge already belong to the shared income
 // transition. Only a real Rider callback needs the gem model afterwards.
 if(deferredPrimary&&!(before.board||[]).some(x=>active(x,p)&&base(x.cardId)==='BG31_323'))return {events,sources,reasons};
 if(!BODIES.has(base(e.cardId))&&!CHOICE_SPELLS.has(e.cardId)
   &&!(before.board||[]).some(x=>active(x,p)&&['BG31_323','BG31_327'].includes(base(x.cardId))))return {events,sources,reasons};
 const fail=reason=>({events:[],sources:[],reasons:[reason],expected:null});
 if(before.phase==='combat')return fail('quilboar-recruit-phase-unverified');
 if(!integer(p)||p===0||!owned(e,p,'HAND')||!rule(e,cardFor,before)||!c?.mechanics?.includes('CHOOSE_ONE'))
  return fail('quilboar-play-source-or-rule-unverified');
 const trainingChoice=e.cardId==='BG31_893';
 let qualityContext=trainingChoice?_reqSpellRuntimeContext().stamp(before):null;
 if(trainingChoice&&!qualityContext)return fail('quilboar-training-current-context-unobserved');
 let mode=chooseMode(before,e,a,cardFor,{forecast:candidate.quilboarCycle?.forecastChoice===true||deferredPrimary&&!!a.deferredSubOptionCardId,
  discoveryBoth:candidate.quilboarCycle?.discoveryBoth});
 if(e.cardId===ALLIANCE_FLAG&&!mode?.both)return {events,sources,reasons};
 if(!mode)return fail('quilboar-choice-semantics-or-remaining-unobserved');
 if(deferredPrimary)mode={...mode,consume:null};
 const riders=before.board.filter(x=>active(x,p)&&base(x.cardId)==='BG31_323'
  &&draft.board.some(y=>id(y)===id(x)&&y.cardId===x.cardId&&active(y,p)));
 // The frozen normal rider actually exposes 2, and the observed cast has
 // two separate gem effects. Never replace that live amount with printed 1.
 if(riders.some(x=>!rule(x,cardFor)||!integer(x.tags.TAG_SCRIPT_DATA_NUM_1)||x.tags.TAG_SCRIPT_DATA_NUM_1<1))
  return fail('quilboar-rider-live-count-unobserved');
 const handRepeats=before.board.filter(x=>active(x,p)&&base(x.cardId)==='BG30_121');
 if(handRepeats.some(x=>!rule(x,cardFor)))return fail('quilboar-hand-only-repeat-rule-unverified');
 const currentFoodie=base(e.cardId)==='BG30_123'&&before.mode==='solo'&&isSeason15Build(before.clientBuild??before.game?.clientBuild);
 if(currentFoodie&&mode.branches.includes(0)){
  qualityContext=_reqSpellRuntimeContext().stamp(before);
  if(!qualityContext)return fail('foodie-quality-current-context-unobserved');
 }
 const strengthKnown=!!before.bloodGemStats&&[before.bloodGemStats.attack,before.bloodGemStats.health].every(integer),
  strength=strengthKnown?before.bloodGemStats:null,gem=cardFor('BG20_GEM'),b=base(e.cardId),
  qualityRequired=riders.length>0||b==='BG31_893'||['BG30_123','BG36_341'].includes(b)&&mode.branches.includes(0);
 if((qualityRequired&&!strengthKnown)||gem?.dbfId!==70136
   ||gem.type!=='Spell'||gem.set!=='Battlegrounds'||plain(gem.text)!=='使一个随从获得+{0}/+{1}。')
  return fail('quilboar-gem-strength-unobserved');
 if(c.type==='Minion'&&!draft.board.some(x=>id(x)===id(e)&&x.cardId===e.cardId&&active(x,p)))
  return fail('quilboar-deployed-source-unverified');
 const restoreKeys=['board','hand','shop','shopRaceBuffs','trinkets','questEntities','questRewardEntities','deity','globalInfo','globalInfoKnown','globalInfoKnownFields','flags','bloodGemStats','undeadPlayerBonus','freeRefreshCount','goldCap','projectedRecruitBaseGold'];
 const start=_reqStateSemantics().cloneSharingLive(Object.fromEntries(restoreKeys.map(k=>[k,draft[k]]))),generated=[];
 let primaryForecast=null,projectedBarrageHistory=null;
 const nativeGemSources=[],nativeGemChoiceStart=random?.offset??0;
 const changedSources=[...mode.sources,...riders,...handRepeats];
 const expected={schemaVersion:1,playerId:p,sourceEntityId:id(e),sourceCardId:e.cardId,
  ...(qualityContext?{qualityContext}:{}),
  ...(currentFoodie?{foodieBuild:SEASON_15_BUILD}:{}),
  sourceText:plain(c.text),sourceCardType:e.tags.CARDTYPE,targetId:a.target??null,
  sourceParameters:slots(e),mode:mode.both?'both':candidate.quilboarCycle?.forecastChoice?'forecast-suboption':'suboption',subOptionIndex:a.subOptionIndex??null,
  subOptionCardId:a.subOptionCardId??null,gemStrength:{...(!strength?{required:false}:{}),before:strength?{...strength}:null,after:strength?{...strength}:null},
  counterUpdates:[],unknownCounterConsumption:(mode.unknownConsumption||[]).map(x=>({entityId:id(x),cardId:x.cardId,before:x.tags.TAG_SCRIPT_DATA_NUM_1})),
  generated,recipients:[],sources:[],bothEnchantment:mode.enchant?{...mode.enchant}:null};
 if(mode.nativeBoth)expected.nativeChooseBoth=true;
 if(mode.discoveryBoth)expected.forecastChooseBothGrant=mode.discoveryBoth;
 const boardGems=(targets,count,source)=>{
  if(!integer(count))throw Error('quilboar-gem-count-unobserved');
  if(!count)return;
  if(!nativeGemSources.some(s=>s.entityId===id(source)))nativeGemSources.push({
   family:'quilboar-generated-gems-native',entityId:id(source),cardId:source.cardId});
  for(const target of targets){
   const actor=draft.board.find(x=>id(x)===id(source)&&x.cardId===source.cardId),
    result=require('./sdk-end-turn').project(draft,actor,{cards,projectedOrder:true,random,
     primaryGeneratedGems:{targetId:id(target),count,gemStats:{...draft.bloodGemStats},
      ...(candidate.quilboarGemPrefixOnly?{knownPrefixOnly:true}:{})}});
   if(result.status==='random-branch')throw Object.assign(Error('quilboar-generated-gem-branch-required'),
    {sdkBoundary:true,choiceCount:result.choiceCount});
   if(result.status!=='modeled'&&!(result.knownPrefix&&result.nextState))
    throw Error(result.reason??result.reasons?.join(';')??'quilboar-generated-gem-primary-unobserved');
   if(result.knownPrefix){expected.nativeGemPrefixOnly=true;reasons.push(result.reason);}
   events.push(...(result.events||[]).map(event=>({...event,
    kind:event.kind??(event.lifetime==='until-next-turn'?'temporary-stats':'permanent-stats'),
    sourceEntityId:event.sourceEntityId??id(source),sourceCardId:event.sourceCardId??source.cardId,
    trigger:event.trigger??'quilboar-board-source-gem'})));
   reasons.push(...result.unpriced||[]);
  }
 };
 try{
  draft.bloodGemStats=strength?{...strength}:null;
  const b=base(e.cardId),n=k=>e.tags['TAG_SCRIPT_DATA_NUM_'+k];
  if(b==='BG32_237'){
   const current=botanist.isCurrent(before,e.cardId),amount=botanist.projectedAmount(before,e);
   if(amount==null)throw Error('botanist-quality-amount-unobserved');
   const attack=mode.branches.includes(0)?amount:0,health=mode.branches.includes(1)?amount:0;
   expected.tavernSpellQuality={attack,health};
   if(current)expected.tavernSpellQualityBuild=botanist.build;
   _reqActivationModel().projectKnownSpellQuality(draft,{TavernSpellAttackBuff:attack,TavernSpellHealthBuff:health},cardFor);
  }else if(b==='BG36_332'){
   if(mode.branches.includes(0))generated.push({kind:'random-quilboar',count:e.cardId.endsWith('_G')?2:1});
   if(mode.branches.includes(1)){
    if(!integer(n(1)))throw Error('quilboar-capacity-amount-unobserved');
    const context=_reqSpellRuntimeContext().stamp(before);
    if(!context)throw Error('quilboar-capacity-current-context-unobserved');
    expected.goldCap={kind:'gold-cap-increase',context,sourceEntityId:id(e),sourceCardId:e.cardId,owner:p,
     ...require('./economy-investment').projectGoldCap(before,draft,n(1),{raisesRecruitBase:true})};
   }
  }else if(b==='BG36_330'){
   if(mode.branches.includes(0)){
    expected.freeRefresh=require('./refresh-quote').grantFree(draft,n(1));
    if(!expected.freeRefresh)throw Error('quilboar-free-refresh-count-unobserved');
    // The new zero-price button is a fresh client quote, not this old one.
    reasons.push('quilboar-free-refresh-requires-fresh-quote');
   }
   if(mode.branches.includes(1)){if(!integer(n(2)))throw Error('quilboar-infiltrator-gem-count-unobserved');generated.push({kind:'blood-gem',count:n(2)});}
  }else if(b==='BG30_123'){
   if(mode.branches.includes(0)){
    if(![n(1),n(2),strength.attack+n(1),strength.health+n(2)].every(integer))throw Error('quilboar-eater-quality-unobserved');
    draft.bloodGemStats={attack:strength.attack+n(1),health:strength.health+n(2)};
   }
   if(mode.branches.includes(1)){if(!integer(n(3)))throw Error('quilboar-eater-gem-count-unobserved');generated.push({kind:'blood-gem',count:n(3)});}
  }else if(b==='BG31_893'){
   const training=_reqEffectTransition().forecastSpellWithBoardTriggers(draft,{kind:'cast-callbacks-only'},null,cardFor,e,
    {cards,forecastBudget,deferFelboarMeal:true});
   if(training.reasons?.includes('admissible-time-budget'))throw Error('admissible-time-budget');
   if(training.nextState&&(training.castCount??1)===1
    &&(training.status==='deterministic'||require('./felboar-spell-counter').deferredPrefix(training))){
    primaryForecast=training;
    for(const key of restoreKeys)if(Object.hasOwn(training.nextState,key))draft[key]=training.nextState[key];
    events.push(...training.events);
    if(training.status!=='deterministic')reasons.push(...training.reasons);
   }else reasons.push('quilboar-training-callbacks-require-observation',...(training.reasons||[]));
   const attack=strength.attack+Number(mode.branches.includes(0)),health=strength.health+Number(mode.branches.includes(1));
   if(![attack,health].every(integer))throw Error('quilboar-training-quality-overflow');
   draft.bloodGemStats={attack,health};
  }else if(b==='BG31_320'){
   if(mode.branches.includes(0)){if(!integer(n(1)))throw Error('quilboar-miner-gem-count-unobserved');generated.push({kind:'blood-gem',count:n(1)});}
   if(mode.branches.includes(1))generated.push({kind:'gem-training',count:e.cardId.endsWith('_G')?2:1});
  }else if(b==='BG36_341'){
   if(mode.branches.includes(0))boardGems(draft.board.filter(x=>owned(x,p)&&x.tags.CARDTYPE==='MINION'),n(1),e);
   if(mode.branches.includes(1)){
    const count=n(2),ledger=require('./shop-race-buff-ledger');
    if(!integer(count))throw Error('quilboar-barrage-count-unobserved');
    expected.barrageCastCount=count;
   const logical={id:id(e),cardId:'BG34_689',projectionOnly:true,
    castOrigin:{castSource:'minion',entityId:id(e),cardId:e.cardId,generatedCardId:'BG34_689'},
    tags:{CONTROLLER:p,CARDTYPE:'SPELL',ZONE:'SETASIDE'}};
   const printed=ledger.printedRefreshOpportunity(cardFor(logical.cardId),count),gems=draft.bloodGemStats,
    global=require('./global-info-state'),quality=global.select(draft)??{};
   let projectedCount=0;
   if(count&&!reasons.length&&ledger.boundBanditSpell(draft,logical,cardFor)){
    const shared=_reqEffectTransition();
    let state=_reqStateSemantics().makeSearchState(draft,{shareLiveObservations:true});
    for(;projectedCount<count;projectedCount++){
     const result=shared.forecastSpellWithBoardTriggers(state,{kind:'cast-callbacks-only'},null,cardFor,logical,{cards,forecastBudget});
     if(result.reasons?.includes('admissible-time-budget'))throw Error('admissible-time-budget');
     // A shared repeat or an unresolved callback cannot stand in for the next
     // observed child of the Bandit's PLAY.
     if(result.status!=='deterministic'||(result.castCount??1)!==1||(result.requestedCastCount??1)!==1){
      reasons.push(...(result.reasons??[]));break;
     }
     // Bandit children advance counters without replacing the copy target.
     state={...result.nextState,lastTavernSpell:state.lastTavernSpell};
     for(const key of restoreKeys)if(Object.hasOwn(state,key))draft[key]=state[key];
     events.push(...result.events);
    }
    if(projectedCount===count){
     const history=state.lastTavernSpell,
      copy=history?.basis==='projected-known-cast'?history:require('./nobundo-spell-copy').lastSpell(before,cardFor);
     if(copy)projectedBarrageHistory={cardId:copy.cardId,basis:'projected-known-cast'};
    }
   }
   expected.barrageCallbacks={projectedCount,requestedCount:count};
   const afterQuality=global.select(draft)??{},afterGems=draft.bloodGemStats;
   if(count&&printed&&gems&&gems.attack===afterGems?.attack&&gems.health===afterGems?.health
    &&quality.TavernSpellAttackBuff===afterQuality.TavernSpellAttackBuff&&quality.TavernSpellHealthBuff===afterQuality.TavernSpellHealthBuff)
    draft.shopRaceBuffs=ledger.plannedRefresh(draft.shopRaceBuffs,before,{
     sourceEntityId:id(e),sourceCardId:'BG34_689',
     attack:(printed.attack+gems.attack-1+(quality.TavernSpellAttackBuff??0))*count,
     health:(printed.health+gems.health-1+(quality.TavernSpellHealthBuff??0))*count});
   reasons.push('quilboar-barrage-requires-observation');
   }
 }else if(STAT_CHOICE_SPELLS.has(b)){
   primaryForecast=forestPrimaryForecast({...draft,playerId:p},e,mode,a,cardFor,{cards,forecastBudget});
   if(primaryForecast?.reasons?.includes('admissible-time-budget'))throw Error('admissible-time-budget');
   if(!primaryForecast?.nextState)throw Error('quilboar-forest-primary-unobserved');
   const copiedPrimary=_reqStateSemantics().cloneSharingLive(primaryForecast.nextState);
   for(const key of restoreKeys)if(Object.hasOwn(copiedPrimary,key))draft[key]=copiedPrimary[key];
   for(const event of primaryForecast.events){
    if(['permanent-board-attack','permanent-board-stats'].includes(event.kind)){
     for(const source of event.sources||[])for(const recipient of draft.board)events.push({kind:'permanent-stats',zone:'board',
      targetId:id(recipient),sourceEntityId:source.entityId,sourceCardId:source.cardId,attack:source.attackEach,health:source.healthEach||0,trigger:'quilboar-primary-spell-callback'});
    }else events.push({...event,sourceEntityId:event.sourceEntityId??id(e),sourceCardId:event.sourceCardId??e.cardId,
     trigger:event.trigger||'quilboar-primary-spell'});
   }
   const callbackIds=new Set((primaryForecast.guideSources||[]).map(s=>s.entityId).concat(events.map(e=>e.sourceEntityId)));
   changedSources.push(...before.board.filter(x=>callbackIds.has(id(x))&&active(x,p)));
   expected.primarySpell={status:primaryForecast.status,castCount:primaryForecast.castCount,
    requestedCastCount:Object.hasOwn(primaryForecast,'requestedCastCount')?primaryForecast.requestedCastCount:primaryForecast.castCount,
    reasons:primaryForecast.reasons||[]};
   if(primaryForecast.status!=='deterministic')reasons.push('quilboar-primary-effect-requires-observation',...(primaryForecast.reasons||[]));
   if(b==='BG31_881'&&mode.branches.includes(1)){
    expected.pendingStartBuff={attack:n(1),health:n(2),repetitions:2,timing:'next-own-turn-start',
     context:_reqSpellRuntimeContext().stamp(before),
     scope:'future recipients and effect installation require observation'};
    draft.flags={...draft.flags,scheduledTurnStartStats:[...(draft.flags?.scheduledTurnStartStats||[]),
     require('./scheduled-start-growth').forecast(expected.pendingStartBuff,a)]};
    reasons.push('time-management-next-turn-start-requires-observation');
   }
  }else if(b==='BG31_890'){
   if(mode.branches.includes(0))generated.push({kind:'discover-current-tier-minion',count:1});
   if(mode.branches.includes(1))generated.push({kind:'discover-current-tier-tavern-spell',count:1});
  }else if(!deferredPrimary&&!beastPrimary)reasons.push('quilboar-primary-effect-requires-observation');
  // An unmodeled primary (such as barrage) can change state first. Its
  // rider suffix is conditional; don't credit it before that boundary.
  if(!reasons.some(r=>/barrage|primary-effect/.test(r)))for(const rider of riders){
   // Original R12 seq322218/322219 and 322411/322412 prove that the
   // rider receives its own gems too; the frozen cache's "other" is stale.
   const targets=draft.board.filter(x=>owned(x,p)&&x.tags.CARDTYPE==='MINION'
    &&(cardFor(x.cardId)?.races||[]).some(r=>r==='QUILBOAR'||r==='ALL'));
   boardGems(targets,rider.tags.TAG_SCRIPT_DATA_NUM_1,rider);
  }
  if(mode.consume){const source=mode.consume,beforeCount=source.tags.TAG_SCRIPT_DATA_NUM_1;
   draft.board=draft.board.map(x=>id(x)!==id(source)?x:{...x,tags:{...x.tags,TAG_SCRIPT_DATA_NUM_1:beforeCount-1},scriptDataNum1:beforeCount-1});
   expected.counterUpdates.push({entityId:id(source),cardId:source.cardId,slot:1,before:beforeCount,after:beforeCount-1});
  }
 }catch(error){for(const key of restoreKeys)draft[key]=start[key];
  return error.sdkBoundary&&error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false,
   events:[],sources:[],reasons:[],nativeGemSources}:fail(error.message);}
 if(projectedBarrageHistory)draft.lastTavernSpell=projectedBarrageHistory;
 if(generated.some(g=>g.count>0))reasons.push('quilboar-generated-resources-require-observation');
 if(mode.unknownConsumption?.length)reasons.push('quilboar-intrinsic-both-charge-consumption-requires-observation');
 let capacity=Number.isSafeInteger(before.handMax)?Math.max(0,before.handMax-draft.hand.length):null;
 if(capacity!=null&&(generated.some(g=>g.kind==='random-quilboar')
  ||generated.length>0&&['BG31_320','BG36_330'].includes(b))){
  const reward=require('./triple-reward').earnedGoldenReward(e,before,cards);
  if(reward.entitled&&['triple-discover','hero-coin'].includes(reward.kind))capacity=Math.max(0,capacity-1);
 }
 for(const g of generated){g.requestedCount=g.count;
  if(capacity!=null){g.count=Math.min(g.count,capacity);capacity-=g.count;}
 }
 const gemCount=generated.filter(g=>g.kind==='blood-gem').reduce((n,g)=>n+g.count,0),context=_reqSpellRuntimeContext().stamp(before);
 if(gemCount&&context&&draft.bloodGemStats){
  const payout={schema:'quilboar-gem-prefix/v1',context,sourceEntityId:id(e),sourceCardId:e.cardId,arrivals:gemCount,
   bloodGemStats:{...draft.bloodGemStats},handBefore:draft.hand.map(require('./activation-gem-payout').handRow).sort((a,b)=>a.id-b.id)};
  draft.flags={...draft.flags,gemPayoutObservationRequired:{expected:payout}};
 }
 const discoveries=generated.filter(g=>['discover-current-tier-minion','discover-current-tier-tavern-spell'].includes(g.kind)&&g.count>0);
 if(discoveries.length&&context){
  const payout={schema:'quilboar-discovery-prefix/v1',context,sourceEntityId:id(e),sourceCardId:e.cardId,resources:discoveries.map(g=>({...g})),
   arrivals:discoveries.reduce((n,g)=>n+g.count,0),handBefore:draft.hand.map(_reqActivationSpellPayout().handRow).sort((a,b)=>a.id-b.id)};
  draft.flags={...draft.flags,activated:{...draft.flags?.activated,[id(e)]:true},knownSpellPayoutObservationRequired:{expected:payout}};
 }
 const training=generated.filter(g=>g.kind==='gem-training'&&g.count>0);
 if(training.length&&context){
  const payout={schema:'quilboar-training-prefix/v1',context,sourceEntityId:id(e),sourceCardId:e.cardId,
   resources:training.map(g=>({...g})),arrivals:training.reduce((n,g)=>n+g.count,0),
   handBefore:draft.hand.map(_reqActivationSpellPayout().handRow).sort((a,b)=>a.id-b.id)};
  draft.flags={...draft.flags,activated:{...draft.flags?.activated,[id(e)]:true},knownSpellPayoutObservationRequired:{expected:payout}};
 }
 expected.gemStrength.after=draft.bloodGemStats?{...draft.bloodGemStats}:null;
 if(strength&&draft.bloodGemStats&&(strength.attack!==draft.bloodGemStats.attack||strength.health!==draft.bloodGemStats.health)){
  draft.globalInfo={...draft.globalInfo,
   BloodGemAttackBonus:draft.bloodGemStats.attack-1,BloodGemHealthBonus:draft.bloodGemStats.health-1};
  draft.globalInfoKnownFields=[...new Set([...(draft.globalInfoKnownFields||[]),'BloodGemAttackBonus','BloodGemHealthBonus'])].sort();
  const context=_reqSpellRuntimeContext().stamp(before);
  if(context)require('./gem-quality-battlecry').projectHandSources(draft,strength,draft.bloodGemStats,context,cardFor);
 }
 const uniqueSources=[...new Map(changedSources.map(x=>[id(x),x])).values()];
 expected.sources=uniqueSources.map(x=>{const after=slots(draft.board.find(y=>id(y)===id(x)));
  if(mode.unknownConsumption?.some(s=>id(s)===id(x)))delete after.TAG_SCRIPT_DATA_NUM_1;
  return {entityId:id(x),cardId:x.cardId,text:plain(cardFor(x.cardId).text),before:slots(x),after};});
 for(const old of start.board){const next=draft.board.find(x=>id(x)===id(old)&&x.cardId===old.cardId);
  if(!next)continue;
  const attack=next.tags.ATK-old.tags.ATK,health=next.tags.HEALTH-old.tags.HEALTH;
  if(attack>0||health>0)expected.recipients.push({entityId:id(old),cardId:old.cardId,before:{attack:old.tags.ATK,health:old.tags.HEALTH},attack,health,
   beforeZone:before.board.some(x=>id(x)===id(old))?'PLAY':'HAND'});
 }
 expected.scope=reasons.length?'known-prefix':'known-choose-one-growth';
 const anonymous=generated.find(g=>g.kind==='random-quilboar'&&g.count>0);
 if(anonymous&&context){
  const pending={schema:'pending-quilboar-minion/v1',context,sourceEntityId:id(e),cardId:e.cardId,owner:p,
   count:anonymous.count,handMax:before.handMax,
   handBefore:draft.hand.map(_reqActivationSpellPayout().handRow).sort((a,b)=>a.id-b.id),expected,
   selection:{subOptionIndex:a.subOptionIndex??null,subOptionCardId:a.subOptionCardId??null,
    deferredSubOptionCardId:a.deferredSubOptionCardId??null}};
  draft.flags={...draft.flags,pendingMinionAcquisitions:[...(draft.flags?.pendingMinionAcquisitions||[]),pending]};
 }
 sources.push(...uniqueSources.map(x=>({entityId:id(x),cardId:x.cardId})));
 if(random?.choices&&random.offset>nativeGemChoiceStart)
  expected.nativeGemChoices=random.choices.slice(nativeGemChoiceStart,random.offset);
 return {events,sources,reasons:[...new Set(reasons)],expected,nativeGemSources,...(primaryForecast?{primaryForecast}:{})};
}
function pendingAnonymousMinions(ctx){
 const context=_reqSpellRuntimeContext().stamp(ctx),cards=ctx.cards??ctx.brain?.cards,cardFor=cid=>cards?.getCard?.(cid,false),
  equal=_modUtil.isDeepStrictEqual,hand=(ctx.hand||[]).map(_reqActivationSpellPayout().handRow).sort((a,b)=>a.id-b.id),seen=new Map();
 if(!context)return [];
 for(const pending of ctx.pendingMinionAcquisitions??ctx.flags?.pendingMinionAcquisitions??[]){
  if(pending?.schema!=='pending-quilboar-minion/v1'||base(pending.cardId)!=='BG36_332'
   ||pending.owner!==ctx.playerId||!equal(pending.context,context)||pending.handMax!==ctx.handMax
   ||!integer(pending.count)||!pending.count||!equal(pending.handBefore,hand))continue;
  const source=ctx.board?.find(e=>id(e)===pending.sourceEntityId&&e.cardId===pending.cardId),expected=pending.expected,
   selection=pending.selection,generated=expected?.generated?.[0];
  if(!source||!owned(source,ctx.playerId,'PLAY')||source.tags.CARDTYPE!=='MINION'||!rule(source,cardFor)
   ||expected?.schemaVersion!==1||expected.playerId!==ctx.playerId||expected.sourceEntityId!==id(source)
   ||expected.sourceCardId!==source.cardId||expected.sourceCardType!=='MINION'
   ||expected.sourceText!==plain(cardFor(source.cardId).text)||!equal(expected.sourceParameters,slots(source))
   ||!selection||expected.subOptionIndex!==selection.subOptionIndex||expected.subOptionCardId!==selection.subOptionCardId
   ||expected.generated.length!==1||generated?.kind!=='random-quilboar'||generated.count!==pending.count
   ||generated.requestedCount!==(source.cardId.endsWith('_G')?2:1)
   ||pending.count!==Math.min(generated.requestedCount,Math.max(0,ctx.handMax-hand.length)))continue;
  if(expected.mode==='both'){
   if(selection.subOptionIndex!=null||selection.subOptionCardId!=null)continue;
  }else{
   const forecast=expected.mode==='forecast-suboption',branch=forecast?selection.deferredSubOptionCardId:selection.subOptionCardId,
    definition=cardFor(branch),frozen=BRANCHES[branch];
   if(!forecast&&expected.mode!=='suboption'||branch!==branchIds(source.cardId)[0]
    ||!forecast&&!integer(selection.subOptionIndex)||forecast&&selection.subOptionIndex!=null
    ||!frozen||definition?.dbfId!==frozen[0]||definition.type!=='Spell'||definition.set!=='Battlegrounds'
    ||plain(definition.text)!==frozen[1])continue;
  }
  seen.set(String(pending.sourceEntityId),{sourceKey:String(pending.sourceEntityId),count:pending.count,
   owner:'acquisition',acquisitionMode:'quilboar-generate',deployment:false});
 }
 return [...seen.values()];
}
function forecastChoiceAction(node,e,action,cards,{forecastBudget=null,random=null}={}){
 const source=node.hand.find(x=>id(x)===id(e)&&x.cardId===e.cardId);if(!source)return null;
 const draft=_reqStateSemantics().makeSearchState(node,{shareLiveObservations:true}),held=draft.hand.find(x=>id(x)===id(source));
 draft.hand=draft.hand.filter(x=>id(x)!==id(e));
 if(cTypeMinion(e))draft.board.push({...held,tags:{...held.tags,ZONE:'PLAY',ZONE_POSITION:draft.board.length+1}});
 const r=applyQuilboarGrowth(node,draft,{action,quilboarCycle:{forecastChoice:!!action.deferredSubOptionCardId}},
  {cards,forecastBudget,random:random??{choices:[],offset:0}});
 if(r.status==='random-branch')return r;
 if(r.reasons?.includes('admissible-time-budget'))return r;
 return r.expected?{...r,nextState:draft}:null;
}
function resourceDeploymentSource(action,root,cards=root.cards??root.brain?.cards){
 const source=root.hand?.find(e=>id(e)===action?.entityId&&e.cardId===action.cardId),
  raw=source&&(root.entities?.get?.(id(source))??source),cardFor=cid=>cards?.getCard?.(cid,false),
  context=_reqSpellRuntimeContext().stamp(root);
 if(action?.kind!=='play'||!['BG36_330','BG32_237'].includes(base(action.cardId))||action.target!=null||action.magneticOnly||action.sacrificesFriendly
  ||!context||!source||!integer(id(source))||!id(source)||source.generated===true||source.projectionOnly===true
  ||raw.cardId!==source.cardId||raw.generated===true||raw.projectionOnly===true
  ||!owned(raw,root.playerId,'HAND')||raw.tags.CARDTYPE!=='MINION'||!rule(source,cardFor,root))return null;
 return {source,cardFor,context};
}
function resourceDeploymentBinding(action,root){
 const bound=resourceDeploymentSource(action,root),growth=action?.resourceGrowthExpected,e=growth?.quilboar;
 if(!bound||growth?.schemaVersion!==1||growth.playerId!==root.playerId||growth.sourceEntityId!==action.entityId
  ||growth.sourceCardId!==action.cardId||e?.schemaVersion!==1||e.playerId!==root.playerId
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||e.sourceCardType!=='MINION'||e.targetId!==null
  ||e.sourceText!==plain(bound.cardFor(action.cardId).text)
  ||!_modUtil.isDeepStrictEqual(e.sourceParameters,slots(bound.source))
  ||!Array.isArray(e.generated)||!Array.isArray(e.sources)||!Array.isArray(e.counterUpdates)
  ||!Array.isArray(e.unknownCounterConsumption)||e.unknownCounterConsumption.length)return null;
 const forecast=e.mode==='forecast-suboption',mode=chooseMode(root,bound.source,action,bound.cardFor,{forecast});
 if(!mode||mode.unknownConsumption?.length||e.mode!==(mode.both?'both':forecast?'forecast-suboption':'suboption')
  ||e.subOptionIndex!==(action.subOptionIndex??null)||e.subOptionCardId!==(action.subOptionCardId??null))return null;
 let reasons=[];
 if(base(action.cardId)==='BG32_237'){
  if(!forecast)return null;
  const current=botanist.isCurrent(root,action.cardId),amount=botanist.projectedAmount(root,bound.source);
  if(amount==null||(e.tavernSpellQualityBuild??null)!==(current?botanist.build:null))return null;
  const attack=mode.branches.includes(0)?amount:0,health=mode.branches.includes(1)?amount:0;
  if(e.freeRefresh||e.generated.length>0||e.tavernSpellQuality?.attack!==attack||e.tavernSpellQuality?.health!==health)return null;
 }else{
  const free=mode.branches.includes(0),gems=mode.branches.includes(1),n=k=>bound.source.tags['TAG_SCRIPT_DATA_NUM_'+k];
  if(free?(!e.freeRefresh||!integer(n(1))||e.freeRefresh.count!==n(1)||!integer(e.freeRefresh.before)
     ||e.freeRefresh.after!==e.freeRefresh.before+n(1)):!!e.freeRefresh)return null;
  if(gems?(!integer(n(2))||e.generated.length!==1||e.generated[0].kind!=='blood-gem'
     ||e.generated[0].requestedCount!==n(2)||!integer(e.generated[0].count)||e.generated[0].count>n(2)):e.generated.length>0)return null;
  reasons=[...(free?['quilboar-free-refresh-requires-fresh-quote']:[]),
   ...(gems&&n(2)>0?['quilboar-generated-resources-require-observation']:[])];
 }
 return {...bound,expected:e,reasons};
}
function ownedResourceDeployment(action,root){return !!resourceDeploymentBinding(action,root);}
function resourceDeploymentCandidate(candidate,root,cards=root.cards??root.brain?.cards){
 const action=candidate?.action,bound=resourceDeploymentSource(action,root,cards);
 if(!bound||!candidate.quilboarCycle||id(candidate.addBoard)!==action.entityId||candidate.addBoard.cardId!==action.cardId)return false;
 const mode=chooseMode(root,bound.source,action,bound.cardFor,{forecast:candidate.quilboarCycle.forecastChoice===true});
 return !!mode&&!mode.unknownConsumption?.length;
}
function resourceNativePrefix(action,root,plan){
 const envelope=plan?.admissibleForecast,source=envelope?.rootSource,expected=action?.playedCardStatsExpected;
 if(envelope?.scope!=='admissible-not-probabilistic'||envelope.completeEnumeration!==true
  ||envelope.sameActionInEveryState!==true||envelope.commonResourceShape!==true
  ||!integer(envelope.outcomes)||!envelope.outcomes||envelope.outcomes!==envelope.requiredOutcomes
  ||source?.scope!=='physical-card-play-native-stats'||source.actionKind!==action.kind
  ||source.sourceEntityId!==action.entityId||source.sourceCardId!==action.cardId
  ||expected?.schema!=='physical-card-play-native-stats/v1'||expected.scope!=='known-prefix-only'
  ||expected.sourceEntityId!==action.entityId||expected.sourceCardId!==action.cardId
  ||!_modUtil.isDeepStrictEqual(expected.context,_reqSpellRuntimeContext().stamp(root))
  ||!_modUtil.isDeepStrictEqual(source.expected,expected)
  ||expected.outcomes?.length!==envelope.outcomes)return null;
 return {scope:source.scope,sourceEntityId:action.entityId,sourceCardId:action.cardId,context:expected.context,
  outcomes:envelope.outcomes,expectedScope:expected.scope};
}
function resourceDeploymentProof(action,root,boardSize,handSize,bound,nativePrefix=null){
 const e=bound.expected;
 return {context:bound.context,source:{entityId:action.entityId,cardId:action.cardId,owner:root.playerId,
   dbfId:RULES[action.cardId].dbfId,parameters:e.sourceParameters},
  choice:{mode:e.mode,subOptionIndex:e.subOptionIndex,subOptionCardId:e.subOptionCardId,
   deferredSubOptionCardId:action.deferredSubOptionCardId??null,freeRefresh:e.freeRefresh??null,
   ...(e.tavernSpellQuality?{tavernSpellQuality:e.tavernSpellQuality}:{}),generated:e.generated,
   sources:e.sources,counterUpdates:e.counterUpdates},
  initial:{boardSize:root.board.length,handSize:root.hand.length},final:{boardSize,handSize},
  observationReasons:bound.reasons,...(nativePrefix?{nativePrefix}:{})};
}
function closedDeploymentProof(line,root){
 const action=line.steps?.at(-1),bound=resourceDeploymentBinding(action,root),state=line.semanticState,
  bounded=line.foundationProof?.steps?.at(-1)?.known==='bounded',nativePrefix=bounded?resourceNativePrefix(action,root,line):null;
 if(!bound||line.searchStatus!=='model_boundary'||!state||state.board.length<root.board.length
  ||bounded&&!nativePrefix
  ||!state.board.some(e=>id(e)===action.entityId&&e.cardId===action.cardId&&owned(e,root.playerId,'PLAY'))
  ||state.hand.some(e=>id(e)===action.entityId))return null;
 const boundary=line.boundaryReason,forecast=bound.expected.mode==='forecast-suboption',
  reasons=state.flags?.resourceGrowthObservationRequired?.reasons||[],allowed=new Set(bound.reasons);
 if(boundary&&!allowed.has(boundary)&&!(forecast&&boundary==='capacity-choice-requires-fresh-options')
  ||reasons.length!==allowed.size||reasons.some(reason=>!allowed.has(reason))
  ||Object.entries(state.flags||{}).some(([key,value])=>value&&key.endsWith('ObservationRequired')
   &&!['resourceGrowthObservationRequired','gemPayoutObservationRequired'].includes(key)))return null;
 const free=bound.expected.freeRefresh,gem=bound.expected.generated[0],payout=state.flags?.gemPayoutObservationRequired?.expected;
 if(free&&state.freeRefreshCount!==free.after)return null;
 if(payout&&(!gem||payout.schema!=='quilboar-gem-prefix/v1'||payout.sourceEntityId!==action.entityId
  ||payout.sourceCardId!==action.cardId||payout.arrivals!==gem.count
  ||!_modUtil.isDeepStrictEqual(payout.context,bound.context)
  ||!_modUtil.isDeepStrictEqual(payout.bloodGemStats,bound.expected.gemStrength?.after)))return null;
 if(gem?.count>0&&bound.expected.gemStrength?.after&&!payout)return null;
 return resourceDeploymentProof(action,root,state.board.length,state.hand.length,bound,nativePrefix);
}
function hasClosedDeploymentProof(action,root,row,plan=null){
 const bound=resourceDeploymentBinding(action,root),bounded=row?.known==='bounded',nativePrefix=bounded?resourceNativePrefix(action,root,plan):null;
 return !!bound&&(!bounded||!!nativePrefix)&&integer(row?.boardSize)&&row.boardSize>=root.board.length&&integer(row.handSize)
  &&_modUtil.isDeepStrictEqual(row.ownedQuilboarDeployment,
   resourceDeploymentProof(action,root,row.boardSize,row.handSize,bound,nativePrefix));
}
function withChoicePrimary(action,result,node,source){
 const primary=result.primaryForecast;if(!primary)return action;
 const shared=_reqEffectTransition(),guide=_reqGuideSpellGrowth().spellExpectation(primary,node,source,action.target??null),
  guideSpellExpected=guide&&(guide.recipients.length||guide.sources.length||guide.deity)?guide:null,
  spellGrowthExpected=shared.spellGrowthExpectation(primary),shopGrowthExpected=shared.shopGrowthExpectation(primary);
 return {...action,...(guideSpellExpected?{guideSpellExpected}:{}),...(spellGrowthExpected?{spellGrowthExpected}:{}),
  ...(shopGrowthExpected?{shopGrowthExpected}:{})};
}
function buildQuilboarCandidates({brain,ctx,state,legal=[],durationMs=1200,prospective=false,sourceEntityId=null,forecastBudget=null}){
 const out=[],cardFor=cid=>brain.card(cid),cards=brain.cards;
 for(const e of ctx.hand){
  if(sourceEntityId!=null&&id(e)!==sourceEntityId)continue;
  if(!BODIES.has(base(e.cardId))&&!CHOICE_SPELLS.has(e.cardId))continue;
  if(!rule(e,cardFor,ctx)||!owned(e,ctx.playerId,'HAND'))continue;
  const raw=state.parser?.options?.list.find(x=>x.entityId===id(e)&&x.cardId===e.cardId&&['NONE','REQ_MINION_CAP'].includes(x.error));
  if(!raw&&!prospective)continue;
  const live=legal.find(a=>a.kind==='play'&&a.entityId===id(e));
  const a={...(live||{kind:'play',entityId:id(e),cardId:e.cardId}),...(prospective?{forecastOnly:true}:{})};
  const variants=[];
  // A charged pioneer grants BOTH effects, so the printed branch choice is
  // irrelevant and a single-branch action is rejected downstream. Offer the
  // both-effects cast even when the option list still exposes sub-options.
  const bothMode=chooseMode(ctx,e,a,cardFor)?.both===true;
  if(e.cardId===ALLIANCE_FLAG&&(!bothMode||!prospective&&(!live||raw.subOptions?.length)))continue;
  if(bothMode)variants.push(a);
  else if(prospective||!(raw.subOptions||[]).length){
   // Full-board Options omit the branches altogether. Keep both frozen
   // semantic alternatives for the existing sale -> deployment comparison;
   // neither has an executable option index. Replan after the actual sale.
   if(prospective&&isShopChoiceSpell(e.cardId)){
    for(const branch of branchIds(e.cardId))variants.push({...a,deferredSubOptionCardId:branch});
   }else if((prospective||raw.error==='REQ_MINION_CAP')&&cTypeMinion(e)&&Array.isArray(e.enchantments)
    &&require('../data/choice-capability').minionChoiceSupported(e.cardId,e.tags,cardFor(e.cardId)))
    for(const branch of [e.cardId+'t',e.cardId+'t2'])variants.push({...a,deferredSubOptionCardId:branch});
  }
  else for(const [pos,sub]of raw.subOptions.entries())if(sub.error==='NONE'&&branchIds(e.cardId).includes(sub.cardId)){
   // The live branch identity and index own semantics; array order does not.
   const selected={...a,subOptionIndex:sub.index,subOptionCardId:sub.cardId,subOptionPosition:pos,subOptionCount:raw.subOptions.length};
   const targets=[...(raw.rootTargets||[]),...(sub.targets||[])].filter(x=>x.error==='NONE').map(x=>x.entityId);
   if(e.cardId==='BG31_886'&&sub.cardId.endsWith('t'))for(const target of targets)variants.push({...selected,target});
   else variants.push(selected);
  }
  if(e.cardId==='BG31_886'||e.cardId===ALLIANCE_FLAG){
   const needsTarget=variants.filter(a=>a.subOptionIndex==null&&a.deferredSubOptionCardId!=='BG31_886t2');
   const targets=prospective?ctx.board.map(id):live?.targets||[];
   for(const a of needsTarget){variants.splice(variants.indexOf(a),1);
    for(const target of targets)if(ctx.board.some(x=>id(x)===target))variants.push({...a,target});}
  }
  for(const action of variants){
   const forecastChoice=!!action.deferredSubOptionCardId;
   const cache=new WeakMap();
   const forecast=(node,options={})=>{
    if(cache.has(node))return cache.get(node);
    const result=forecastChoiceAction(node,e,action,cards,{forecastBudget:options.forecastBudget??forecastBudget});
    if(result?.reasons?.includes('admissible-time-budget'))return null;
    cache.set(node,result);return result;
   };
   const resolve=(node,options={})=>{
   const r=forecast(node,options);if(!r)return null;
   // A both-effects eater needs no OCR choice. Other branches retain the
   // existing verified minion-choice capability gate.
   const randomGems=r.status==='random-branch',both=r.expected?r.expected.mode.includes('both')
    :chooseMode(node,e,action,cardFor,{forecast:forecastChoice})?.both;
   if(cTypeMinion(e)&&!both&&!require('../data/choice-capability').minionChoiceSupported(e.cardId,e.tags,cardFor(e.cardId)))return null;
   const terminal=prospective||forecastChoice||r.reasons.length>0||randomGems;
   const bound={...action,target:action.target??null,growthRouteIds:['observed-quilboar-choose-one-growth'],reason:e.cardId==='BG31_881'
    ?'使用时间管理，比较当前全场成长与延迟分支；不把下回合收益计入当前场面'
    :'使用已持有的抉择牌，兑现已知野猪人成长；资源到账后重新规划'};
   const bind=(node,currentOptions=options)=>{
    const result=forecast(node,currentOptions);if(!result)return null;
    const current={...bound,...(result.expected?.goldCap?{quilboarGoldCapExpected:result.expected.goldCap}:{})};
    return withChoicePrimary(current,result,node,e);
   };
   return {action:bind(node),handEntity:id(e),
    ...(cTypeMinion(e)?{addBoard:e}:{}),cost:0,utility:0,durationMs,terminal,
    ...(terminal?{modelBoundary:prospective&&require('./copy-eligibility').goldenPlayReward(e,ctx,cards)!=='none'
     ?'golden-play-reward-requires-observation':prospective?'purchase-choice-requires-fresh-options':forecastChoice?'capacity-choice-requires-fresh-options':randomGems?'quilboar-gem-outcome-requires-observation':r.reasons[0]}:{}),
    ...(r.nativeGemSources?.length?{quilboarNativeGemSources:r.nativeGemSources}:{}),
    ...(randomGems?{quilboarGemRandom:true}:{}),
    quilboarCycle:{knownPrefix:true,forecastChoice},growthRouteIds:['observed-quilboar-choose-one-growth'],
    validate:node=>(!forecastChoice||(!cTypeMinion(e)||node.board.length<(node.boardMax??7))
     &&node.steps?.some(a=>a.kind===(prospective?'buy':'sell')))&&!!forecast(node,options),actionForState:bind};
   };
   if(STAT_CHOICE_SPELLS.has(e.cardId)){
    // Keep the current legal branch cheap; its original transition binds the
    // actual cast chain, growth receipts and boundary at the selected node.
    out.push({action:{...action,target:action.target??null},handEntity:id(e),cost:0,utility:0,durationMs,
     deferredGuideSpell:true,terminal:true,candidateForState:resolve,
     actionForState:(node,options)=>resolve(node,options)?.actionForState(node,options)??null,
     validate:node=>{const c=resolve(node);return !!c&&c.validate(node);},
     terminalForState:node=>resolve(node)?.terminal??true,
     modelBoundaryForState:node=>resolve(node)?.modelBoundary??null});
   }else{
    const candidate=resolve(ctx);if(candidate)out.push({...candidate,candidateForState:resolve,
     terminalForState:node=>resolve(node)?.terminal??true,
     modelBoundaryForState:node=>resolve(node)?.modelBoundary??null});
   }
  }
 }
 return out;
}
function buildProspectiveCandidates({brain,ctx,entity,durationMs=1200}){
 const cardFor=cid=>brain.card(cid),body=BODIES.has(base(entity.cardId)),
  spell=isShopChoiceSpell(entity.cardId)&&['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE);
 if(!body&&!spell||!rule(entity,cardFor,ctx)
  ||!ctx.shop.some(e=>id(e)===id(entity)&&e.cardId===entity.cardId)||entity.tags.CONTROLLER!==ctx.botPlayerId)return [];
 const cache=new WeakMap(),pool=(node,forecastBudget)=>{
  const source=node.hand.find(e=>id(e)===id(entity)&&e.cardId===entity.cardId&&owned(e,ctx.playerId,'HAND'));
  if(!source||!node.steps?.some(a=>a.kind==='buy'&&a.entityId===id(entity)&&a.cardId===entity.cardId))return [];
  if(!cache.has(node))cache.set(node,buildQuilboarCandidates({brain,ctx:{...ctx,...node},state:{},durationMs,
   prospective:true,sourceEntityId:id(entity),forecastBudget}));
  return cache.get(node);
 },both=chooseMode(ctx,entity,{kind:'play',entityId:id(entity),cardId:entity.cardId},cardFor)?.both===true;
 const branches=entity.cardId===ALLIANCE_FLAG?(both?[null]:[]):[...branchIds(entity.cardId),...(both?[null]:[])];
 return branches.flatMap(branch=>{
  const targeted=entity.cardId===ALLIANCE_FLAG||entity.cardId==='BG31_886'&&branch!=='BG31_886t2';
  const targets=targeted?ctx.board.map(id):[null];
  return targets.map(target=>{
   const resolve=(node,{forecastBudget}={})=>pool(node,forecastBudget).find(c=>(c.action.deferredSubOptionCardId??null)===branch
    &&(c.action.target??null)===target)??null;
   return {action:{kind:'play',entityId:id(entity),cardId:entity.cardId,forecastOnly:true,
     ...(branch?{deferredSubOptionCardId:branch}:{}),...(target==null?{}:{target})},handEntity:id(entity),...(body?{addBoard:entity}:{}),cost:0,utility:0,durationMs,
    terminal:true,modelBoundary:'purchase-choice-requires-fresh-options',candidateForState:resolve,
    actionForState:(node,options)=>resolve(node,options)?.actionForState?.(node,options)??null,
    validate:(node,options)=>{const c=resolve(node,options);return !!c&&c.validate(node,options);}};
  });
 });
}
function resolveForecast(action,state,live){
 const ctx=state.recruitContextForActivation?.(),cardFor=state.cardFor;
 if(!ctx||typeof cardFor!=='function'||!(BODIES.has(base(action.cardId))||isShopChoiceSpell(action.cardId)))return null;
 const source=ctx.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  wantedCardId=action.deferredSubOptionCardId??action.subOptionCardId,
  branch=wantedCardId?live.subOptions?.find(b=>b.cardId===wantedCardId)
   :(action.subOptionIndex!=null?live.subOptions?.find(b=>b.index===action.subOptionIndex):null);
 if(!source||(action.deferredSubOptionCardId||wantedCardId&&live.subOptions?.length)&&!branch)return null;
 const {deferredSubOptionCardId,forecastOnly,subOptionIndex,subOptionCardId,subOptionPosition,subOptionCount,...prior}=action,
  selected={...prior,...live,...(branch?{subOptionIndex:branch.index,subOptionCardId:branch.cardId,
    subOptionPosition:live.subOptions.indexOf(branch),subOptionCount:live.subOptions.length}
    :{...(subOptionIndex!=null?{subOptionIndex}:{}),...(subOptionCardId?{subOptionCardId}:{}),
      ...(subOptionPosition!=null?{subOptionPosition}:{}),...(subOptionCount!=null?{subOptionCount}:{})})},
  cards=state.cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor);
 if(!require('../actions').matchesLegalAction(selected,live))return null;
 const current=forecastChoiceAction(ctx,source,selected,cards),
  expected=action.resourceGrowthExpected?.quilboar;
 if(!current?.expected||!expected)return null;
 const semantic=({mode,subOptionIndex,subOptionCardId,sourceCardType,...rest})=>({
  ...rest,sourceCardType:isShopChoiceSpell(action.cardId)&&['SPELL','BATTLEGROUND_SPELL'].includes(sourceCardType)
   ?'SPELL':sourceCardType
 });
 if(!_modUtil.isDeepStrictEqual(semantic(expected),semantic(current.expected)))return null;
 const rebound=withChoicePrimary(selected,current,ctx,source);
 return {...prior,...require('./plan-commitment').growthActionMetadata(prior),...rebound,
  resourceGrowthExpected:{...action.resourceGrowthExpected,quilboar:current.expected},forecastOnly:false,
  basedOnRevision:state.optionsSeq,reason:'购买或腾场已确认；按当前真实抉择分支和资源重新绑定'};
}
const cTypeMinion=e=>e.tags?.CARDTYPE==='MINION';
function captureRandomQuilboar(state,action,cardFor){
 const ledger=state.parser.lifeResourceLedger(),runtime=_reqSpellRuntimeContext();
 return {...require('./triple-reward').captureSelectedAcquisition(state,cardFor),context:runtime.observedStamp(state),
  frames:ledger.identityFrames.filter(f=>f.handMinionPlay&&f.entityId===action.entityId&&f.cardId===action.cardId)};
}
function verifyRandomQuilboar(action,before,after,g){
 const p=before.quilboarAcquisitionProof,q=after.quilboarAcquisitionProof,
  runtime=_reqSpellRuntimeContext(),triple=require('./triple-reward'),payout=_reqActivationSpellPayout(),
  equal=_modUtil.isDeepStrictEqual,owner=before.entity.controller;
 if(!p?.context||!equal(p.context,q?.context)||p.generatedAcquisition.streamId!==q.generatedAcquisition.streamId
  ||p.generatedAcquisition.epoch!==q.generatedAcquisition.epoch
  ||p.handMax!==q.handMax||!runtime.receiptMatches(p.context,before,after))return false;
 const frames=q.frames.filter(f=>f.owner===owner&&f.line>p.watermark&&f.completed
  &&f.channel==='PowerTaskList'&&f.completedAtSource.line<=q.watermark);
 if(frames.length!==1)return false;
 const [root]=frames,end=root.completedAtSource.line,
  inPlay=z=>z.line>root.line&&z.line<=end&&z.channel==='PowerTaskList'&&z.causes?.some(c=>c.frameId===root.frameId);
 const frozen=require('../data/card-catalog.json').records,
  accepts=r=>r.cardType==='MINION'&&(frozen[r.cardId]?.printed.races||[]).some(race=>race==='QUILBOAR'||race==='ALL');
 const arrivals=q.generatedAcquisition.rows.flatMap(row=>{
  if(p.existingIds.includes(row.id)||row.tags.CREATOR!==action.entityId||!accepts(payout.handRow(row)))return [];
  const entry=row.zoneTransitions?.find(z=>z.cardId===row.cardId&&z.to==='HAND'&&inPlay(z));
  return entry?[{entityId:row.id,cardId:row.cardId,arrivalLine:entry.line}]:[];
 });
 const reward=action.tripleRewardReceipt;
 const rewardRows=reward?.rewardObserved?q.hand.filter(r=>r.id===reward.rewardEntityId
  &&r.zoneTransitions?.some(z=>z.to==='HAND'&&inPlay(z))).map(payout.handRow):[];
 const old={...before,handCards:before.quilboarHand},current={...after,handCards:after.quilboarHand};
 if(!arrivals.length&&(!rewardRows.length||current.handCards.length!==p.handMax))return false;
 const e={owner,sourceEntityId:action.entityId,sourceCardId:action.cardId,heroCardId:p.generatedAcquisition.heroCardId,
  requested:g.requestedCount,arrivals:g.count,handMax:p.handMax,
  handBefore:p.hand.map(payout.handRow).sort((a,b)=>a.id-b.id)},qAtClose={...q,watermark:end},
  acceptCard=r=>arrivals.some(entry=>entry.entityId===r.id&&entry.cardId===r.cardId),
  options={creatorIds:[action.entityId],removedEntityId:action.entityId,acceptCard};
 const direct=arrivals.length>=g.count&&arrivals.length<=g.requestedCount
  &&payout.verifyArrivals({...e,arrivals:arrivals.length},p,qAtClose,old,
   {...current,handCards:current.handCards.filter(r=>!rewardRows.some(reward=>reward.id===r.id))},options);
 const merge=direct?null:triple.verifyGeneratedAcquisition(e,p,qAtClose,old,current,
  {...options,matchEffectCause:inPlay,selectedArrivals:arrivals,attributedHandArrivals:rewardRows});
 if(!direct&&!merge.confirmed)return false;
 if(merge)action.generatedAcquisitionReceipt={...merge,status:'confirmed'};
 const entityIds=merge?.incomingIds??arrivals.map(r=>r.entityId);
 action.quilboarAcquisitionReceipt={status:'confirmed',entityIds,actualGainConfirmed:entityIds.length>0,
  sourceFrameId:root.frameId,closedAtLine:end,...(rewardRows.length?{rewardEntityIds:rewardRows.map(r=>r.id)}:{})};
 return true;
}
// Parent verifier passes the existing normalized resourceGrowthRows plus
// bloodGemStats. Missing observations never turn a forecast into a receipt.
const SUPPLY_CARD_IDS={'blood-gem':'BG20_GEM','gem-training':'BG31_893'};
const SUPPLY_CARDS=new Set(Object.values(SUPPLY_CARD_IDS));
function captureAppliedChoice(state,action){
 const ledger=state.parser.lifeResourceLedger();
 return {line:state.parser.lineNumber,streamId:ledger.streamId,epoch:ledger.epoch,
  frames:ledger.identityFrames.filter(f=>f.entityId===action.entityId&&f.cardId===action.cardId&&f.type==='POWER')};
}
function appliedChoiceFrame(expected,before,after){
 if(!before||!after||before.streamId!==after.streamId||before.epoch!==after.epoch)return null;
 return after.frames.find(f=>f.line>before.line&&f.completed&&f.channel==='PowerTaskList'
  &&f.owner===expected.playerId&&(f.targetId||null)===(expected.targetId??null)
  &&f.subOption===(expected.subOptionIndex??-1))??null;
}
function captureSupplyChoice(state,action,rows){
 const family=base(action.cardId),expected=action.resourceGrowthExpected.quilboar;
 if(!['BG31_320','BG36_330'].includes(family)&&!isSeason15Build(expected.foodieBuild))return null;
 const ledger=state.parser?.lifeResourceLedger?.();
 if(!ledger||family==='BG31_320'&&!ledger.hasTaskMetadata)return null;
 const bank=expected.freeRefresh?require('./health-cost').observeFreeRefreshCounter(state):null;
 const owner=state.humanPlayer()?.playerId;
 return {...captureAppliedChoice(state,action),
  creditSource:bank?state.entities.get(bank.entityId)?.tagSources?.BACON_FREE_REFRESH_COUNT:null,
  arrivals:rows.filter(e=>SUPPLY_CARDS.has(e.cardId)&&e.tags.ZONE==='HAND'&&e.tags.CARDTYPE==='SPELL'
   &&e.tags.CREATOR===action.entityId&&e.tags.CONTROLLER===owner)
   .map(e=>({id:e.id,cardId:e.cardId,transitions:e.zoneTransitions??[]}))};
}
function supplyChoiceReceipt(expected,p,q){
 const frame=appliedChoiceFrame(expected,p,q);
 if(!frame)return null;
 const within=row=>row?.channel==='PowerTaskList'&&row.line>frame.line&&row.line<=frame.completedAtSource.line;
 if(expected.freeRefresh?.count>0&&!within(q.creditSource))return null;
 const arrivals=q.arrivals.filter(e=>!p.arrivals.some(old=>old.id===e.id)&&e.transitions.some(z=>z.to==='HAND'
  &&z.cardId===e.cardId&&within(z)&&z.causes?.some(c=>c.frameId===frame.frameId)));
 const ids=cardId=>arrivals.filter(e=>e.cardId===cardId).map(e=>e.id);
 const byResource=Object.fromEntries(Object.entries(SUPPLY_CARD_IDS).map(([kind,cardId])=>[kind,ids(cardId)]));
 if(Object.entries(byResource).some(([kind,received])=>received.length!==(expected.generated.find(g=>g.kind===kind)?.count??0)))return null;
 return {subOptionIndex:expected.subOptionIndex,subOptionCardId:expected.subOptionCardId,
  appliedLine:frame.line,bloodGemIds:byResource['blood-gem'], ...(byResource['gem-training'].length?{trainingIds:byResource['gem-training']}:{}),
  freeRefresh:expected.freeRefresh??null};
}
function capturePioneerCharges(state,action){
 const charges=action.resourceGrowthExpected.quilboar.counterUpdates;
 if(!charges?.length)return null;
 const ledger=state.parser?.lifeResourceLedger?.();
 if(!ledger?.hasTaskMetadata)return null;
 return {line:state.parser.lineNumber,streamId:ledger.streamId,epoch:ledger.epoch,
  sources:charges.map(row=>state.entities.get(row.entityId)?.tagSources?.TAG_SCRIPT_DATA_NUM_1??null)};
}
function pioneerChoiceReceipt(expected,before,after){
 const p=before.pioneerChargeProof,q=after.pioneerChargeProof;
 if(!p&&!q)return [];
 if(!p||!q||p.streamId!==q.streamId||p.epoch!==q.epoch)return null;
 const charges=expected.counterUpdates;
 const consumed=charges.map((charge,index)=>{
  const source=q.sources[index],causes=source?.causes??[];
  const choice=causes.find(f=>['PLAY','POWER'].includes(f.type)&&f.entityId===expected.sourceEntityId
   &&f.cardId===expected.sourceCardId&&f.owner===expected.playerId&&f.line>p.line
   &&(f.targetId||null)===expected.targetId&&f.subOption===-1);
  if(!choice)return null;
  const trigger=causes.find(f=>f.type==='TRIGGER'&&f.triggerKeyword==='TRIGGER_VISUAL'
   &&f.entityId===charge.entityId&&f.cardId===charge.cardId&&f.owner===expected.playerId&&f.line>=choice.line);
  return source?.channel==='PowerTaskList'&&source.cardId===charge.cardId&&source.line<=q.line&&trigger
   ?{...charge,appliedLine:source.line,choiceLine:choice.line}:null;
 });
 return consumed.some(row=>!row)?null:consumed;
}
function verifyQuilboarExpected(expected,action,before,after){
 if(action.deferredSubOptionCardId||expected?.mode==='forecast-suboption')return false;
 if(expected?.schemaVersion!==1||action.kind!=='play'||expected.sourceEntityId!==action.entityId
  ||expected.sourceCardId!==action.cardId||expected.subOptionIndex!==(action.subOptionIndex??null)
  ||expected.subOptionCardId!==(action.subOptionCardId??null)||expected.targetId!==(action.target??null)
  ||!expected.sourceParameters||!expected.gemStrength
  ||!['sources','recipients','generated','counterUpdates'].every(k=>Array.isArray(expected[k])))return false;
 const startInstalled=expected.pendingStartBuff&&verifyPendingStart(expected.pendingStartBuff,action,before,after);
 if(expected.pendingStartBuff&&!startInstalled)return false;
 const quality=expected.gemStrength;
 if(!(quality.required===false&&quality.before===null&&quality.after===null)
  &&(!quality.before||!quality.after))return false;
 if((action.cardId==='BG31_893'||expected.qualityContext)&&(!_reqSpellRuntimeContext().receiptMatches(expected.qualityContext,before,after,{required:true})
   ||!require('./gem-quality-battlecry').verifyCounterChange({owner:expected.playerId,
     before:expected.gemStrength.before,after:expected.gemStrength.after},before.quilboarQualityProof,after.quilboarQualityProof)))return false;
 if(expected.freeRefresh&&(before.quilboarFreeRefreshCount!==expected.freeRefresh.before
  ||after.quilboarFreeRefreshCount!==expected.freeRefresh.after
  ||!integer(expected.freeRefresh.count)||expected.freeRefresh.after!==expected.freeRefresh.before+expected.freeRefresh.count))return false;
 const source=before?.entity, currentBotanist=expected.tavernSpellQualityBuild===botanist.build,
  sourceTexts=currentBotanist?guideRuleText().exactVariants(expected.sourceText,expected.sourceParameters):[expected.sourceText];
 if(source?.id!==action.entityId||source.cardId!==action.cardId||source.controller!==expected.playerId||source.zone!=='HAND'
  ||source.cardText!=null&&!sourceTexts.includes(plain(source.cardText))
  ||Object.entries(expected.sourceParameters).some(([k,v])=>source.scriptData?.[k]!==v))return false;
 const nextSource=after?.entity;
 if(!nextSource||nextSource.id!==source.id||nextSource.cardId!==source.cardId||nextSource.controller!==expected.playerId
   ||nextSource.cardType!==expected.sourceCardType||source.cardType!==expected.sourceCardType
   ||(expected.sourceCardType==='MINION'?nextSource.zone!=='PLAY':!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(nextSource.zone)))return false;
 for(const [snapshot,key]of [[before,'before'],[after,'after']]){
  const strength=snapshot?.bloodGemStats;
  const expectedStrength=expected.gemStrength[key];
  if(expectedStrength&&(!strength||strength.attack!==expectedStrength.attack||strength.health!==expectedStrength.health))return false;
  for(const s of expected.sources){const row=snapshot.resourceGrowthRows?.find(x=>x.id===s.entityId);
   if(!row||row.cardId!==s.cardId||row.controller!==expected.playerId||row.zone!=='PLAY'||row.cardType!=='MINION'
    ||row.silenced||row.dormant||row.cardText!=null&&plain(row.cardText)!==s.text
    ||Object.entries(s[key]).some(([k,v])=>row.scriptData?.[k]!==v))return false;
  }
 }
 if(expected.bothEnchantment&&!before.quilboarEnchantments?.some(x=>x.cardId==='BG31_850e'
   &&x.entityId===expected.bothEnchantment.entityId&&x.attachedEntityId===action.entityId))return false;
 for(const r of expected.recipients){const old=before.resourceGrowthRows?.find(x=>x.id===r.entityId),next=after.resourceGrowthRows?.find(x=>x.id===r.entityId);
  if(!old||!next||old.cardId!==r.cardId||next.cardId!==r.cardId||old.controller!==expected.playerId||next.controller!==expected.playerId
   ||old.zone!==r.beforeZone||next.zone!=='PLAY'||old.attack!==r.before.attack||old.health!==r.before.health
   ||next.attack<old.attack+r.attack||next.health<old.health+r.health)return false;
 }
 for(const counter of expected.unknownCounterConsumption||[]){const row=after.resourceGrowthRows?.find(x=>x.id===counter.entityId),value=row?.scriptData?.TAG_SCRIPT_DATA_NUM_1;
  if(!integer(value)||value>counter.before)return false;
 }
 const consumed=pioneerChoiceReceipt(expected,before,after);
 if(!consumed)return false;
 const capacityUsed=expected.goldCap?require('./economy-investment').observeChoiceCapacity(action,before,after,expected.goldCap):false;
 if(expected.goldCap&&!capacityUsed)return false;
 const barrage=expected.barrageCastCount==null?null:require('./shop-race-buff-ledger').banditReceipt(action,before,after,expected.barrageCastCount);
 if(expected.barrageCastCount!=null&&!barrage)return false;
 const infiltrator=base(action.cardId)==='BG36_330',foodie=isSeason15Build(expected.foodieBuild),
  boundSupply=infiltrator||foodie||before.quilboarSupplyProof||after.quilboarSupplyProof;
 const choice=boundSupply&&supplyChoiceReceipt(expected,before.quilboarSupplyProof,after.quilboarSupplyProof);
 if(boundSupply&&!choice)return false;
 const randomQuilboar=expected.generated.find(g=>g.kind==='random-quilboar'&&g.requestedCount>0);
 if(randomQuilboar&&!verifyRandomQuilboar(action,before,after,randomQuilboar))return false;
 if(expected.generated.some(g=>g.count>0)&&action.cardId==='BG31_890'){
  if(!action.choiceSpellDiscoveryReceipt?.actualGainConfirmed)return false;
 }else if(!boundSupply&&expected.generated.some(g=>g.count>0)){
  if(!Array.isArray(before.quilboarHand)||!Array.isArray(after.quilboarHand))return false;
  const arrivals=after.quilboarHand.filter(x=>x.controller===expected.playerId&&x.zone==='HAND'
   &&!before.quilboarHand.some(old=>old.id===x.id));
  for(const g of expected.generated){
   if(g===randomQuilboar)continue;
   const received=arrivals.filter(x=>x.cardId===SUPPLY_CARD_IDS[g.kind]);
   if(received.length<g.count)return false;
  }
 }
 const spellQuality=expected.tavernSpellQuality&&verifyTavernSpellQuality(expected,action,before,after);
 if(expected.tavernSpellQuality&&!spellQuality)return false;
 const qualityChanged=quality.before&&quality.after&&(quality.before.attack!==quality.after.attack||quality.before.health!==quality.after.health);
 if(!expected.recipients.length&&!expected.counterUpdates.length&&!expected.generated.some(g=>g.count>0)&&!qualityChanged
  &&!choice&&!randomQuilboar&&!barrage&&!(expected.freeRefresh?.count>0)&&!startInstalled&&!capacityUsed&&!spellQuality)return false;
 if(choice)action[infiltrator?'infiltratorChoiceReceipt':foodie?'foodieChoiceReceipt':'minerChoiceReceipt']=choice;
 if(consumed.length)action.pioneerChoiceReceipt={choiceEntityId:action.entityId,targetId:expected.targetId,consumed};
 if(startInstalled)action.timeManagementReceipt=startInstalled;
 if(barrage)action.banditBarrageReceipt=barrage;
 return true;
}
function captureTavernSpellQuality(state,action,cardFor){
 const ledger=state.parser.lifeResourceLedger(),ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
 const quality=ctx&&_reqActivationModel().currentSpellQuality({...ctx,hand:[...ctx.hand,...ctx.shop]},cardFor);
 const build=botanist.isCurrent(ctx,action.cardId)?botanist.build:null;
 const source=build?state.parser.mutationProgress().botanistQualityFrames??[]:ledger.identityFrames;
 const frames=source.filter(f=>f.entityId===action.entityId&&f.cardId===action.cardId&&(build||f.globalChanges));
 return {line:state.parser.lineNumber,...(build?{build}:{}),streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
  context:_reqSpellRuntimeContext().observedStamp(state),frames:structuredClone(frames),...quality};
}
function verifyTavernSpellQuality(expected,action,before,after){
 const p=before?.botanistQualityProof,q=after?.botanistQualityProof,delta=expected.tavernSpellQuality,
  equal=_modUtil.isDeepStrictEqual;
 if(!p?.context||!equal(p.context,q?.context)||p.context.playerId!==expected.playerId
  ||p.streamId!==q.streamId||p.epoch!==q.epoch||p.lost||q.lost)return false;
 if(expected.tavernSpellQualityBuild===botanist.build)return verifyCurrentBotanistQuality(expected,action,p,q);
 const frames=q.frames.filter(f=>f.completed&&f.type==='POWER'&&f.channel==='PowerTaskList'
  &&f.line>p.line&&f.completedAtSource?.line<=q.line&&f.owner===expected.playerId
  &&f.parents.some(parent=>parent.type==='PLAY'&&parent.entityId===action.entityId&&parent.cardId===action.cardId
   &&parent.owner===expected.playerId&&parent.line>p.line)),
  changes=frames.flatMap(frame=>frame.globalChanges);
 const axes=[['attack','TavernSpellAttackBuff'],['health','TavernSpellHealthBuff']].filter(([axis])=>delta[axis]>0);
 if(!axes.length||!axes.every(([axis,key])=>changes.some(row=>row.key===key&&integer(row.value)
  &&row.value>=delta[axis]&&(row.prev==null||row.value-row.prev>=delta[axis]))))return false;
 const application=p.quality&&q.quality?_reqActivationModel().spellQualityApplication(delta,p,q):null;
 if(application?.contradicted)return false;
 action.botanistQualityReceipt={status:'confirmed',expectedIncrease:delta,changes,observations:application?.observations||[],
  actualGainConfirmed:application?.applied===true,sourceEntityId:action.entityId};
 return true;
}
function verifyCurrentBotanistQuality(expected,action,p,q){
 if(p.build!==botanist.build||q.build!==botanist.build)return false;
 const branch=action.subOptionIndex??-1,
  frame=q.frames.find(f=>f.owner===expected.playerId&&f.line>p.line&&f.endLine<=q.line&&f.subOption===branch);
 if(!frame)return false;
 const changes=frame.changes,
  delta=expected.tavernSpellQuality,
  application=_reqActivationModel().spellQualityApplication(delta,p,q);
 if(application.contradicted)return false;
 for(const [axis,key] of [['attack','TavernSpellAttackBuff'],['health','TavernSpellHealthBuff']]){
  const rows=changes.filter(row=>row.key===key);
  if(delta[axis]===0){if(rows.some(row=>row.prev!==row.value))return false;continue;}
  const first=rows[0],last=rows.at(-1);
  if(!first||q.quality[key]!==last.value)return false;
  const baseline=p.quality[key];
  if(integer(first.prev)&&first.prev!==baseline)return false;
  if(integer(baseline)?last.value-baseline!==delta[axis]:last.value<delta[axis])return false;
 }
 const actualGainConfirmed=['attack','health'].every(axis=>!delta[axis]||application.observations.some(o=>
  o.axis===axis&&o.after-o.before===delta[axis]));
 action.botanistQualityReceipt={status:'confirmed',expectedIncrease:delta,changes,observations:application.observations,
  applicationStatus:actualGainConfirmed?'observed':'counter-published',actualGainConfirmed,sourceEntityId:action.entityId};
 return true;
}
function capturePendingStart(state,action,cardFor){
 const owner=state.humanPlayer?.()?.playerId,player=state.humanPlayer?.()?.entityId,
  hero=typeof state.myHero==='function'?state.myHero()?.id:null,definition=cardFor?.('BG31_881te2'),
  frozen=require('../data/card-catalog.json').records.BG31_881te2,visible=require('../data/current-visible-state'),
  ledger=state.parser.lifeResourceLedger(),appliedTasks=ledger.hasTaskMetadata,
  open=new Set(ledger.frames.map(frame=>frame.frameId));
 const marks=definition?.dbfId===frozen.identity.dbfId&&definition.type==='Enchantment'&&definition.text===frozen.printed.templateText
  ?[...state.entities.values()].filter(e=>e.cardId==='BG31_881te2'&&e.tags.CONTROLLER===owner
    &&[player,hero].includes(e.tags.ATTACHED)&&visible.visible(e,{types:['ENCHANTMENT'],zones:['PLAY']}))
   .map(e=>{
    const axes=['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
    const castLines=action&&appliedTasks?axes.map(axis=>{
     const observed=e.tagSources?.[axis];
     if(observed?.channel!=='PowerTaskList')return null;
     const cast=observed.causes?.findLast(frame=>['PLAY','POWER'].includes(frame.type)
      &&frame.cardId==='BG31_881'&&frame.entityId===action.entityId&&frame.owner===owner
      &&(frame.subOption??-1)===(action.subOptionIndex??-1));
     return cast&&!open.has(cast.frameId)?cast.line:null;
    }):null;
    return {id:e.id,attached:e.tags.ATTACHED,creator:e.tags.CREATOR??null,line:e.tagSnapshot?.line??null,
     ...(castLines?{castLines,creatorDbf:e.tags.CREATOR_DBID,amounts:axes.map(axis=>e.tags[axis])}:{})};
   }):[];
 return {context:_reqSpellRuntimeContext().observedStamp(state),watermark:state.parser.lineNumber,appliedTasks,marks};
}
function verifyPendingStart(expected,action,before,after){
 const a=before?.timeManagementProof,b=after?.timeManagementProof,equal=_modUtil.isDeepStrictEqual;
 if(action.cardId!=='BG31_881'||!expected.context||!equal(a?.context,expected.context)||!equal(b?.context,expected.context)
  ||!(b.watermark>a.watermark))return false;
 const installed=b.marks.find(m=>!a.marks.some(old=>old.id===m.id)&&m.line>a.watermark
  &&(b.appliedTasks?m.creator===action.entityId&&m.creatorDbf===RULES.BG31_881.dbfId
    &&equal(m.amounts,[expected.attack,expected.health])&&m.castLines?.every(line=>line>a.watermark)
    :m.creator==null||m.creator===action.entityId));
 if(!installed)return false;
 return {status:'next-turn-effect-installed',enchantmentEntityId:installed.id,
  attack:expected.attack,health:expected.health,repetitions:expected.repetitions,
  currentStatGain:0,futurePayoutConfirmed:false,scope:'installation only; next-turn recipients and payout require observation'};
}
function needsNative(node,candidate){
 return !candidate.quilboarNativeBound&&candidate.action?.kind==='play'&&candidate.quilboarNativeGemSources?.length>0;
}
function complete(node,candidate,options,transition){
 const api=require('./played-dragon-growth'),nativeSources=candidate.quilboarNativeGemSources.map(source=>({...source,entryEntityId:candidate.action.entityId})),
  project=(ctx,bound)=>transition(ctx,{
  ...bound,quilboarNativeBound:true,
  ...(bound.modelBoundary==='quilboar-gem-outcome-requires-observation'
   ?{terminal:false,terminalForState:()=>false,modelBoundary:null,modelBoundaryForState:()=>null}:{})
 },options),
  prefix=candidate.quilboarGemRandom?api.complete(node,{...candidate,quilboarGemPrefixOnly:true,
   terminal:true,terminalForState:()=>true,modelBoundary:'generated-blood-gem-random-target-unobserved',
   modelBoundaryForState:()=> 'generated-blood-gem-random-target-unobserved'},options,project,null,nativeSources):null;
 return api.complete(node,candidate,options,project,null,nativeSources,prefix);
}
function validateBotanistAction(state,action,cardFor,{cards=null}={}){
 const parser=state.parser,context={clientBuild:parser?.clientBuild,mode:parser?.gameType==='GT_BATTLEGROUNDS'?'solo':null};
 if(!botanist.isCurrent(context,action.cardId))return true;
 const expected=action.resourceGrowthExpected?.quilboar,ctx=_reqSpellRuntimeContext().fromState(state,cardFor),
  source=ctx?.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId);
 const current=source&&expected&&forecastChoiceAction(ctx,source,action,cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor));
 return !!current?.expected&&_modUtil.isDeepStrictEqual(current.expected,expected);
}
function validateTrainingAction(state,action,cardFor,{cards=null}={}){
 if(action.cardId!=='BG31_893')return true;
 const expected=action.resourceGrowthExpected?.quilboar,ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
 if(!expected||!ctx)return false;
 ctx.hand=ctx.hand.map(e=>({...e,enchantments:state.enchantmentsOn(id(e))}));
 const source=ctx.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId);
 if(!source)return false;
 const draft=structuredClone({...ctx,hand:ctx.hand.filter(e=>id(e)!==id(source))});
 const current=applyQuilboarGrowth(ctx,draft,{action,quilboarGemPrefixOnly:expected.nativeGemPrefixOnly===true},{cards:cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor),
  ...(expected.nativeGemChoices?{random:{choices:expected.nativeGemChoices,offset:0}}:{})});
 // A typed known prefix may deliberately stop at an unknown secondary
 // callback. Revalidate the same prefix, not a fictitious complete suffix.
 return !!current.expected&&_modUtil.isDeepStrictEqual(current.expected,expected);
}
function validateSpellChoiceAction(state,action,cardFor,{cards=null}={}){
 if(!CHOICE_SPELLS.has(action.cardId))return null;
 const expected=action.resourceGrowthExpected?.quilboar,ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
 if(action.cardId===ALLIANCE_FLAG&&!expected)return null;
 if(!expected||!ctx)return false;
 const source=ctx.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId);
 if(!source)return false;
 const draft=structuredClone({...ctx,hand:ctx.hand.filter(e=>id(e)!==source.id)}),
  current=applyQuilboarGrowth(ctx,draft,{action,quilboarGemPrefixOnly:expected.nativeGemPrefixOnly===true},{cards:cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor),
   ...(expected.nativeGemChoices?{random:{choices:expected.nativeGemChoices,offset:0}}:{})}),
  equal=_modUtil.isDeepStrictEqual;
 if(!current.expected||!equal(current.expected,expected))return false;
 if(action.guideSpellExpected){
  if(!current.primaryForecast)return false;
  const actual=_reqGuideSpellGrowth().spellExpectation(current.primaryForecast,ctx,source,action.target??null);
  if(!equal(actual,action.guideSpellExpected))return false;
 }
 return true;
}
module.exports={applyQuilboarGrowth,buildQuilboarCandidates,buildProspectiveCandidates,resolveForecast,chooseMode,branchIds,rule,isShopChoiceSpell,statChoiceOrderGain,verifyQuilboarExpected,validateBotanistAction,validateTrainingAction,validateSpellChoiceAction,captureTavernSpellQuality,capturePendingStart,verifyPendingStart,captureRandomQuilboar,needsNative,complete,
 captureAppliedChoice,appliedChoiceFrame,captureSupplyChoice,capturePioneerCharges,
 branchDefinition,
 ownedResourceDeployment,resourceDeploymentCandidate,closedDeploymentProof,hasClosedDeploymentProof,pendingAnonymousMinions,
 isQuilboarBody:cid=>BODIES.has(base(cid)),
 isQuilboarChoice:cid=>BODIES.has(base(cid))||CHOICE_SPELLS.has(cid)};
