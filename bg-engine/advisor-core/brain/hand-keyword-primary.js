'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
// The observed hand source, its primary keyword and every cast callback share
// one forecast/receipt. Printed attack is never a substitute for the live slot.
const CARD_ID='BGS_Treasures_015',integer=n=>Number.isSafeInteger(n)&&n>=0;
function inspect(state,effect,spell,cardFor){
 if(![CARD_ID,'BG28_507'].includes(spell?.cardId))return {status:'not-applicable'};
 const cardId=spell.cardId,shieldOnly=cardId==='BG28_507',known=require('./hand-known-spells'),c=cardFor(cardId),t=spell.tags||{},
  current=require('../data/current-visible-state'),a=shieldOnly?0:_reqDataCurrentScriptSlots().read(spell,1).value,
  reject=reason=>({status:'observation-boundary',reasons:[reason]});
 if(!known.definitionBound(spell,{card:cardFor})||c?.tags?.CARDTEXT!=null&&c.tags.CARDTEXT!==known.SPECS[cardId].text
  ||(shieldOnly?[null,null,null,null,null,null]:[10,null,null,null,null,null]).some((n,i)=>(c?.scriptNums?.[i]??c?.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)!==n
   ||c?.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]!=null&&c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]!==n))
  return reject('hand-keyword-primary-rule-unbound');
 if(!integer(state.playerId)||state.playerId<=0||t.CONTROLLER!==state.playerId
  ||!integer(spell.id??spell.entityId)||(spell.id??spell.entityId)<=0||!integer(a)
  ||!_reqDataCurrentScriptSlots().unused(spell,shieldOnly?1:2)
  ||['CONTROLLER','ZONE','CARDTYPE','CARDTEXT'].some(k=>Object.hasOwn(t,k)&&!current.currentTag(spell,k)))
  return reject('hand-keyword-primary-current-source-unobserved');
 if(effect?.kind!=='stats-and-keyword'||effect.attack!==a||effect.health!==0
  ||effect.keyword!=='DIVINE_SHIELD'||effect.duration!=='permanent')return reject('hand-keyword-primary-parameters-changed');
 return {status:'bound',source:{family:'hand-keyword-primary',entityId:spell.id??spell.entityId,cardId,
  dbfId:c.dbfId,owner:state.playerId,ruleText:known.SPECS[cardId].text,
  parameters:shieldOnly?{}:{TAG_SCRIPT_DATA_NUM_1:a},attack:a,health:0,keyword:'DIVINE_SHIELD',
  ...(shieldOnly?{allowTavernTarget:true}:{})}};
}
function verify(source,before,after){
 const known=require('./hand-known-spells'),cardId=source.cardId,shieldOnly=cardId==='BG28_507',spec=known.SPECS[cardId];
 if(![CARD_ID,'BG28_507'].includes(cardId)||source.dbfId!==spec.dbfId||source.ruleText!==spec.text
  ||!integer(source.attack)||(shieldOnly?source.attack!==0||source.allowTavernTarget!==true||Object.keys(source.parameters||{}).length!==0:source.attack!==source.parameters?.TAG_SCRIPT_DATA_NUM_1)
  ||source.health!==0||source.keyword!=='DIVINE_SHIELD'||!before||!after
  ||before.id!==source.entityId||after.id!==before.id||before.cardId!==cardId||after.cardId!==cardId
  ||before.controller!==source.owner||after.controller!==source.owner||before.zone!=='HAND'
  ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(after.zone)
  ||[before,after].some(e=>!['SPELL','BATTLEGROUND_SPELL'].includes(e.cardType)))return false;
 const slots=_reqDataCurrentScriptSlots();
 if(!shieldOnly&&slots.captured(before,1)!==source.attack)return false;
 for(const e of [before,after]){
  if(!slots.unusedCaptured(e,shieldOnly?1:2))return false;
  const observed=e.scriptData?.TAG_SCRIPT_DATA_NUM_1;
  if(observed!=null&&observed!==source.attack)return false;
  const entity={tags:{TAG_SCRIPT_DATA_NUM_1:source.attack}};
  if(!known.liveTextAccepted(e.cardText,spec,cardId,entity))return false;
 }
 return true;
}
function project(state,effect,targetId,spell,cardFor,{cards=null}={}){
 const binding=inspect(state,effect,spell,cardFor);
 if(binding.status!=='bound')return binding;
 return projectNative(state,effect,targetId,spell,cardFor,{cards,stats:spell.cardId!=='BG28_507'});
}
function projectNative(state,effect,targetId,spell,cardFor,{stats=true,applyKeyword=true,cards=null,recipientIds=null,statOperations=null,generatedGems=null,keywordValue=true}={}){
 if(effect.deepBlues&&!effect.reflectedDeepBlues){
  const live=state.hand.find(e=>(e.id??e.entityId)===(spell.id??spell.entityId)),family=require('../data/current-spellcraft'),
   bound=family.bind(family.profile(spell.cardId,{getCard:cardFor}),live);
  if(!bound?.executionReady)return {status:'observation-boundary',reasons:['deep-blues-current-pair-unobserved']};
  effect={...effect,attack:bound.effect.attack,health:bound.effect.health};
 }
 const sequence=recipientIds!==null||statOperations!==null,
  zone=sequence||state.board?.some(e=>(e.id??e.entityId)===targetId)?'board':'shop',
  targetZone=zone==='board'?'BOARD':'SHOP',keywords=effect.keywords??[effect.keyword],
  reject=reason=>({status:'observation-boundary',reasons:[reason]});
 if(generatedGems&&(sequence||zone!=='board'||!stats||applyKeyword||(effect.duration??'permanent')!=='permanent'))
  return reject('hand-keyword-generated-gems-primary-unbound');
 if(sequence&&(!stats||applyKeyword||effect.duration!=='permanent'||effect.deepBlues||effect.spellcraftTier
  ||statOperations===null&&(!Array.isArray(recipientIds)||![effect.attack,effect.health].every(integer))
  ||statOperations!==null&&(!Array.isArray(statOperations)||statOperations.some(op=>!['BOARD','SHOP','HAND'].includes(op?.targetZone)||![op.attack,op.health].every(integer)))))
  return reject('hand-keyword-current-stat-sequence-unbound');
 const wanted=recipientIds!==null?new Set(recipientIds):null,
  operations=statOperations??(sequence?(state.board||[]).filter(e=>wanted.has(e.id??e.entityId))
   .map(e=>({targetId:e.id??e.entityId,targetZone:'BOARD',attack:effect.attack,health:effect.health}))
   :[{targetId,targetZone,attack:generatedGems?generatedGems.count*generatedGems.gemStats?.attack:effect.attack,
    health:generatedGems?generatedGems.count*generatedGems.gemStats?.health:effect.health}]),
  entries=operations.map(op=>{const area=op.targetZone==='BOARD'?'board':op.targetZone==='HAND'?'hand':'shop';
   return {...op,area,entity:state[area]?.find(e=>(e.id??e.entityId)===op.targetId)};}),
  recipients=entries.map(op=>op.entity),target=recipients[0];
 if(wanted&&recipients.length!==wanted.size)return reject('hand-keyword-current-target-unbound');
 if(sequence&&!entries.length)return {status:'deterministic',nextState:{...state},events:[],
  implementation:'empty-current-stat-sequence'};
 if(entries.some(({entity:e,area})=>!e||e.tags?.CONTROLLER!==(area==='shop'?state.botPlayerId:state.playerId)
  ||!sequence&&area==='shop'&&!effect.allowTavernTarget||e.tags.ZONE!==(area==='hand'?'HAND':'PLAY')||e.tags.CARDTYPE!=='MINION'
  ||![e.tags.ATK,e.tags.HEALTH].every(integer)))return reject('hand-keyword-current-target-unbound');
 const primaryAmounts=new Map();
 for(const op of entries){const key=op.area+':'+op.targetId,prior=primaryAmounts.get(key)??{attack:0,health:0};
  primaryAmounts.set(key,{attack:prior.attack+(stats?op.attack:0),health:prior.health+(stats?op.health:0)});}
 const extra=s=>({hand:s.hand,globalInfo:require('./global-info-state').select(s)??{},deity:s.deity,
  questEntities:s.questEntities,questRewardEntities:s.questRewardEntities,trinkets:s.trinkets}),
  next=require('./state-semantics').makeSearchState(state,{shareLiveObservations:true}),prior=extra(state),result=require('./sdk-end-turn').project(next,
   generatedGems?{...spell,id:spell.id??spell.entityId}:spell,
  {cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),projectedOrder:true,
   ...(generatedGems?{random:state.magneticNativeRandom}:{}),
   ...(generatedGems?{primaryGeneratedGems:{...generatedGems,targetId}}:sequence?{primaryStatSequence:operations}
    :stats?effect.deepBlues?{primaryTavernSpell:{mode:'deep-blues',targetId,targetZone,pair:[effect.attack,effect.health]}}:effect.spellcraftTier?{primaryTavernSpell:{mode:'spellcraft-tier',targetId,targetZone,currentTier:effect.spellcraftTier}}:{primaryStats:{targetId,targetZone,attack:effect.attack,health:effect.health}}:{}),
   ...(applyKeyword?(effect.nativeKeywordSource?{primaryTavernSpell:{mode:'keyword-source',targetId,targetZone}}
    :{primaryKeyword:{targetId,targetZone,keyword:effect.keyword,value:keywordValue}}):{})});
 if(result.status!=='modeled')return reject(result.reason||'hand-keyword-sdk-primary-unobserved');
 if(result.deepBluesProjection)require('./spell-specialists').deepBlues.apply(next,result.deepBluesProjection,spell);
 const lifetime=effect.duration??'permanent',temporary=lifetime==='until-next-turn',
  events=[...(stats?entries.map(op=>({kind:temporary?'temporary-stats':'permanent-stats',zone:op.area,targetId:op.targetId,attack:op.attack,health:op.health,lifetime,
   ...((op.statAttachmentCardId??effect.statAttachmentCardId)?{statAttachmentCardId:op.statAttachmentCardId??effect.statAttachmentCardId}:{}),
   primarySpellEffect:true,sourceEntityId:spell.id??spell.entityId,sourceCardId:spell.cardId})):[]),
  ...(!applyKeyword?[]:keywords.flatMap(keyword=>{
   const before=require('../data/observed-values').present(target.tags[keyword]);
   return before===keywordValue?[]:[{kind:temporary?'temporary-keyword':'permanent-keyword',zone,targetId,keyword,lifetime,
    ...(!keywordValue?{value:0,previousValue:1}:{})}];
  }))];
 if(applyKeyword&&lifetime==='permanent'){
  const marks=require('./hero-current-stats').temporaryKeywordMarks(next);
  const retained=spell.cardId==='BG37_Giant_889'
   ?events.filter(event=>event.kind==='permanent-keyword').map(event=>event.keyword):keywords;
  next.flags={...next.flags,temporaryHeroKeywords:marks.filter(m=>m.id!==targetId||!retained.includes(m.keyword))};
 }
 if(temporary){
  const life=require('./hero-current-stats');
  if(stats)life.recordTemporaryStatEvents(next,[{targetId,zone,attack:effect.attack,health:effect.health,lifetime}],
   {sourceEntityId:spell.id??spell.entityId,sourceCardId:spell.cardId});
  if(applyKeyword)next.flags={...next.flags,temporaryHeroKeywords:[...life.temporaryKeywordMarks(next),
   ...keywords.filter(keyword=>!require('../data/observed-values').present(target.tags[keyword])).map(keyword=>
    ({id:targetId,cardId:target.cardId,zone,keyword,duration:lifetime,
     ...(Object.hasOwn(target.tags,keyword)&&[0,false].includes(target.tags[keyword])
       &&require('../data/current-visible-state').currentTag(target,keyword)?{beforeKeyword:false}:{})}))]};
 }
 let secondary=false;
 for(const area of ['board','hand','shop'])for(const before of state[area]||[]){
  const after=next[area]?.find(e=>(e.id??e.entityId)===(before.id??before.entityId));if(!after||before.tags?.CARDTYPE!=='MINION')continue;
  const primary=primaryAmounts.get(area+':'+(before.id??before.entityId)),
   temporary=(result.temporaryStatEvents||[]).filter(e=>e.zone===area&&e.targetId===(before.id??before.entityId)),
   attack=after.tags.ATK-before.tags.ATK-(primary?.attack??0)-temporary.reduce((n,e)=>n+e.attack,0),
   health=after.tags.HEALTH-before.tags.HEALTH-(primary?.health??0)-temporary.reduce((n,e)=>n+e.health,0);
  if(attack||health){secondary=true;
   const native=(result.events||[]).filter(e=>e.targetId===(before.id??before.entityId)&&e.zone===area&&e.lifetime!=='until-next-turn'),
    lifetimes=[...new Set(native.map(e=>e.lifetime??'permanent'))];
   events.push({kind:'sdk-keyword-secondary-stats',zone:area,targetId:before.id??before.entityId,
    attack,health,lifetime:lifetimes.length===1?lifetimes[0]:'unverified-retention',trigger:'sdk-compound-keyword-primary'});}
 }
 events.push(...result.temporaryStatEvents||[]);
 // Additional SDK callbacks may create resources or alter counters. Observe
 // the complete real result before using those conditional assets in a tail.
 const expectedPrior=result.deepBluesProjection?require('./spell-specialists').deepBlues.expectedExtra(prior,result.deepBluesProjection,state.playerId):prior;
 if(secondary||lifetime!=='permanent'&&!temporary||!require('node:util').isDeepStrictEqual(expectedPrior,extra(next)))
  next.flags={...next.flags,handKeywordObservationRequired:true};
 const thresholdUnknown=next.flags?.nativeThresholdObservationRequired,questUnknown=next.flags?.nativeStatQuestObservationRequired,
  missionUnknown=result.unpriced?.filter(reason=>reason.startsWith('cookfire-'))??[];
 return {status:thresholdUnknown||questUnknown||missionUnknown.length?'observation-boundary':'deterministic',
  ...(thresholdUnknown||questUnknown||missionUnknown.length?{knownPrefix:true,reasons:[...missionUnknown,
   ...(thresholdUnknown?['threshold-shield-one-shot-state-unobserved']:[]),
   ...(questUnknown?['native-stat-quest-state-unobserved']:[])]}:{}),nextState:next,events,
  ...(effect.nativeKeywordPrimary?{nativeKeywordPrimarySource:{sourceEntityId:spell.id??spell.entityId,sourceCardId:spell.cardId,targetId,keywords}}:{}),implementation:'fixed-firestone-sdk/'+
  [stats?generatedGems?'playBloodGemsOn':'modifyStats':null,applyKeyword?effect.nativeKeywordSource?'castTavernSpell':{DIVINE_SHIELD:'updateDivineShield',REBORN:'updateReborn',TAUNT:'updateTaunt',
   VENOMOUS:'updateVenomous',WINDFURY:'updateWindfury',STEALTH:'updateStealth'}[effect.keyword]:null].filter(Boolean).join('+')};
}
function captureBonusKeywordCast(state,action){
 const parser=state.parser,ledger=parser.lifeResourceLedger(),source=state.entities.get(action.entityId);
 const cursor={line:parser.lineNumber,stream:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost};
 if(source?.tags.ZONE==='HAND')return cursor;
 const target=state.entities.get(action.target);
 return {...cursor,moves:source?.zoneTransitions?.filter(move=>move.channel==='PowerTaskList')??[],
  powers:ledger.identityFrames.filter(frame=>frame.type==='POWER'&&frame.entityId===action.entityId&&frame.cardId===action.cardId),
  writes:Object.fromEntries(action.targetBuffExpected.keywords.map(tag=>[tag,target?.tagSources?.[tag]]))};
}

function bonusKeywordCastReceipt(action,before,after){
 const p=before.bonusKeywordCastProof,q=after.bonusKeywordCastProof;
 if(!p||!q||p.lost||q.lost||p.stream!==q.stream||p.epoch!==q.epoch)return null;
 const matches=frame=>frame.entityId===action.entityId&&frame.cardId===action.cardId
  &&frame.owner===before.entity.controller&&frame.targetId===action.target&&frame.channel==='PowerTaskList';
 const entered=q.moves?.find(move=>move.line>p.line&&move.from==='HAND'&&move.to==='PLAY'&&move.cardId===action.cardId);
 const play=entered?.causes.find(frame=>frame.type==='PLAY'&&matches(frame));
 const left=play&&q.moves.find(move=>move.line>entered.line&&move.from==='PLAY'&&move.to===after.entity.zone
  &&move.cardId===action.cardId&&move.causes.some(frame=>frame.frameId===play.frameId));
 if(!left||!['GRAVEYARD','REMOVEDFROMGAME','SETASIDE'].includes(left.to))return null;
 const powers=q.powers.filter(frame=>matches(frame)&&frame.completed&&frame.line>entered.line
  &&frame.completedAtSource.line<=left.line&&frame.parents.some(parent=>parent.frameId===play.frameId));
 if(!powers.length)return null;
 const {fieldForTag,SEASON15_BUILD}=require('../data/current-bonus-keywords');
 const granted=action.targetBuffExpected.keywords.filter(tag=>before.targetEntity[fieldForTag(tag,SEASON15_BUILD)]!==true);
 const grants=granted.map(tag=>{
  const write=q.writes[tag];
  const power=powers.find(frame=>write?.channel==='PowerTaskList'&&write.cardId===after.targetEntity.cardId
   &&write.line>frame.line&&write.line<frame.completedAtSource.line&&write.causes?.at(-1)?.frameId===frame.frameId);
  return power&&{tag,line:write.line,frameId:power.frameId};
 });
 if(grants.some(grant=>!grant))return null;
 return {status:'confirmed',sourceEntityId:action.entityId,targetEntityId:action.target,grants,
  alreadyPresent:action.targetBuffExpected.keywords.filter(tag=>!granted.includes(tag))};
}

module.exports={inspect,verify,project,projectNative,captureBonusKeywordCast,bonusKeywordCastReceipt};
