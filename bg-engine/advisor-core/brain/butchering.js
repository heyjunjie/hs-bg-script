'use strict';
// The frozen primary owns the kill and everywhere buff. Recruitment owns
// death settlement; all possible native worlds stay in the shared transition.
const ID='BG28_604',STICKER='BG35_MagicItem_733t',integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId,
 runtime=require('./spell-runtime-context'),
 records=require('../data/card-catalog.json').records,fixed=records[ID],sticker=records[STICKER];
function definition(card){
 return card?.id===ID&&card.dbfId===fixed.identity.dbfId&&card.set==='Battlegrounds'
  &&card.type==='Battleground_spell'&&card.text===fixed.printed.templateText;
}
function textMatches(text,pair){
 if(text==null||text===fixed.printed.templateText)return true;
 return fixed.printed.templateText.split('@').some(branch=>{
  if(text===branch)return true;
  const pattern=branch.split(/(\{[01]\})/).map(part=>/^\{[01]\}$/.test(part)
   ?integer(pair[Number(part[1])])?String(pair[Number(part[1])]):'\\d+'
   :part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('');
  return new RegExp('^'+pattern+'$').test(text);
 });
}
function quality(node){
 const globals=require('./global-info-state').select(node),relative=node.flags?.tavernSpellQualityRelative;
 return ['TavernSpellAttackBuff','TavernSpellHealthBuff'].map(key=>({
  absolute:integer(globals?.[key])?globals[key]:null,relative:relative?.[key]??0}));
}
function parameters(node,source){
 const slots=require('../data/current-script-slots'),globals=require('./global-info-state').select(node),
  keys=['TavernSpellAttackBuff','TavernSpellHealthBuff'],base=[8,0],basis=[];
 const pair=keys.map((key,i)=>{const current=slots.read(source,i+1);
  if(integer(current.value)){basis.push(current.basis);return current.value;}
  if(integer(globals?.[key])){basis.push('known-player-quality:'+key);return base[i]+globals[key];}
  basis.push('unobserved');return null;
 });
 return {pair,basis,known:pair.every(integer)};
}
function inspect(node,source,targetId,cardFor){
 const context=runtime.stamp(node),target=node.board.find(e=>id(e)===targetId);
 if(!context||!definition(cardFor(ID))||!source||source.cardId!==ID||source.tags?.ZONE!=='HAND'
  ||source.tags.CONTROLLER!==node.playerId||!['SPELL','BATTLEGROUND_SPELL'].includes(source.tags.CARDTYPE)
  ||!target||target.tags?.ZONE!=='PLAY'||target.tags.CONTROLLER!==node.playerId||target.tags.CARDTYPE!=='MINION')return null;
 const effective=require('../data/current-effective-races').read(target,node,cardFor),p=parameters(node,source);
 if(!effective?.races.some(r=>r==='UNDEAD'||r==='ALL')
  ||!textMatches(source.tags.CARDTEXT,p.pair)||!textMatches(source.cardText,p.pair))return null;
 const portraitSources=require('./undead-sacrifice-models').plaguewalker.inspect(node,target,cardFor),
  plaguewalker=['BG34_690','BG34_690_G'].includes(target.cardId),
  weaverSources=node.board.flatMap(unit=>{
   if(id(unit)===targetId||!['BG34_692','BG34_692_G'].includes(unit.cardId))return [];
   const bound=require('./guide-spell-source').inspectGuideSpellSource(unit,cardFor,node.playerId);
   return bound?[{entityId:bound.entityId,cardId:bound.cardId,attack:bound.parameters.TAG_SCRIPT_DATA_NUM_1}]:[];
  });
 return {schema:'butchering-cast/v1',context,sourceEntityId:id(source),sourceCardId:ID,
  targetEntityId:targetId,targetCardId:target.cardId,currentTribes:effective.races,
  pair:p.pair,parameterBasis:p.basis,parametersKnown:p.known,quality:quality(node),
  ...(plaguewalker?{victimDeathrattleAttack:require('./recruit-death-growth').plaguewalkerDeathAttack(target,cardFor)}:{}),
  ...(portraitSources.length?{portraitSources}:{}),
  ...(weaverSources.length?{weaverSources}:{}),
  receiptScope:'actual-source-use-and-target-death; aura-and-surviving-stats-observed-separately',actualGainConfirmed:false};
}
function stickerDefinition(card){
 return card?.id===STICKER&&card.dbfId===sticker.identity.dbfId&&card.type==='Spell'&&card.set==='Battlegrounds'
  &&card.cost===0&&card.spellSchool==='SPELLCRAFT'&&card.text===sticker.printed.templateText;
}
function inspectSticker(node,source,targetId,cardFor){
 const context=runtime.stamp(node),target=node.board.find(e=>id(e)===targetId),t=source?.tags,
  current=require('../data/current-visible-state');
 if(!context||!stickerDefinition(cardFor(STICKER))||source?.cardId!==STICKER||!current.visible(source,{types:['SPELL'],zones:['HAND']})
  ||t.CONTROLLER!==node.playerId||t.COST!=null&&(t.COST!==0||!current.currentTag(source,'COST'))
  ||[t.CARDTEXT,source.cardText].some(text=>text!=null&&text!==sticker.printed.templateText)
  ||!integer(node.handMax)||node.hand.length>node.handMax||!integer(node.tier)||node.tier<1||node.tier>6
  ||!target||target.tags.ZONE!=='PLAY'||target.tags.CONTROLLER!==node.playerId||target.tags.CARDTYPE!=='MINION')return null;
 const effective=require('../data/current-effective-races').read(target,node,cardFor);
 if(!effective?.races.some(race=>race==='UNDEAD'||race==='ALL'))return null;
 const poolCardIds=require('./rally-minion-resource').tribePool(['UNDEAD'],node.tier,cardFor),
  repeat=require('./first-spell-repeat').inspect(node,source,cardFor),
  portraitSources=require('./undead-sacrifice-models').plaguewalker.inspect(node,target,cardFor);
 if(!poolCardIds.length||repeat.status!=='known')return null;
 const casts=1+repeat.extraCasts,count=2*casts,arrivals=Math.max(0,Math.min(count,node.handMax-node.hand.length+1-portraitSources.length));
 return {schema:'jailer-sticker/v1',context,sourceEntityId:id(source),sourceCardId:STICKER,targetEntityId:targetId,
  targetCardId:target.cardId,currentTribes:effective.races,count,casts,repeatSources:repeat.sources,portraitSources,arrivals,
  handMax:node.handMax,tier:node.tier,poolCardIds,payment:0,
  handBefore:node.hand.map(require('./activation-spell-payout').handRow).sort((a,b)=>a.id-b.id)};
}
function buildCandidates({action,entity,ctx,brain,durationMs}){
 const cardFor=cid=>brain.card(cid),targets=action.targets??(action.target!=null?[action.target]:[]),
  isSticker=entity.cardId===STICKER,inspectSpell=isSticker?inspectSticker:inspect,cardId=entity.cardId,
  unique=[...new Set(targets)];
 if(isSticker){
  const body=require('./board-value').observedBodyValue,context={cards:brain.cards,playerId:ctx.playerId,boardSize:ctx.board.length},
   value=new Map(unique.map(targetId=>[targetId,body(ctx.board.find(e=>id(e)===targetId),context)??Infinity]));
  unique.sort((a,b)=>value.get(a)-value.get(b));
 }
 return unique.flatMap(targetId=>{
  const inspectNode=node=>inspectSpell(node,node.hand.find(e=>id(e)===id(entity)&&e.cardId===cardId),targetId,cardFor),
   initial=inspectNode(ctx);if(!initial)return [];
  const bind=node=>{const expected=inspectNode(node);return expected?{...action,cardId,target:targetId,
   ...(isSticker?{jailerStickerExpected:expected,spellSource:'ordinary',growthRouteIds:['observed-minion-acquisition'],
     reason:'比较典狱长标签的亡语收益和入手后的补场空间'}
    :{butcheringExpected:expected,spellSource:'tavern',reason:'比较宰割目标、亡灵永久成长及原生招募死亡结算'})}:null;};
  const refillCache={};
  return [{action:bind(ctx),handEntity:id(entity),cost:0,utility:0,durationMs,
   ...(!isSticker&&integer(initial.pair[0])?{observedRefillCache:()=>refillCache}:{}),
   ...(isSticker?{durationForAction:a=>require('./bounty-repeat').physicalPlayMs(a.jailerStickerExpected.casts,durationMs)}:{}),
   recruitDeathSpellNative:true,terminal:isSticker||!initial.parametersKnown,
   ...(isSticker?{modelBoundary:'jailer-sticker-arrival-identity-requires-observation'}
    :!initial.parametersKnown?{modelBoundary:'butchering-current-pair-unobserved'}:{}),
   actionForState:bind,validate:node=>!!inspectNode(node)}];
 });
}
function forecastNative(draft,effect,targetId,spell,cardFor,cards){
 const e=effect.recruitDeathSpellExpected,isSticker=e.sourceCardId===STICKER;
 // The repeated cast is still attached to the same dead target. The first
 // primary establishes the two requests; a repeat adds no second victim.
 if(isSticker&&draft.flags?.jailerStickerVictimResolved===e.sourceEntityId)
  return {status:'deterministic',nextState:draft,events:[],implementation:'fixed-jailer-sticker-repeat-draw'};
 const current=isSticker?null:quality(draft),
  primary=isSticker?{mode:'jailer-sticker',targetId,currentTribes:e.currentTribes,count:2,tier:e.tier,poolCardIds:e.poolCardIds}
   :{mode:'butchering',targetId,currentTribes:e.currentTribes,pair:e.pair.map((n,i)=>n==null?null:n+
     (integer(e.quality[i].absolute)&&integer(current[i].absolute)
      ?current[i].absolute-e.quality[i].absolute:current[i].relative-e.quality[i].relative))},
  next=require('./state-semantics').makeSearchState(draft),
  result=require('./sdk-end-turn').project(next,spell,{cards,projectedOrder:true,random:effect.nativeRandom,
   primaryTavernSpell:primary,primaryRecruitDeath:{targetId,portraitSources:e.portraitSources}});
 effect.reportNative?.(result);
 if(result.status!=='modeled')return result.status==='random-branch'?result:
  {status:'observation-boundary',reasons:[result.reason??'butchering-native-primary-unavailable']};
 if(isSticker)next.flags={...next.flags,jailerStickerVictimResolved:e.sourceEntityId};
 else require('./tavern-spell-primary').projectQualityChange(next,result.nativeGlobalGrowth?.delta??{},cardFor);
 const unpriced=[...(result.unpriced||[]),...(!isSticker&&!e.parametersKnown?['butchering-current-pair-unobserved']:[])];
 return {status:unpriced.length?'observation-boundary':'deterministic',nextState:next,
  ...(unpriced.length?{knownPrefix:true,reasons:unpriced}:{}),
  events:result.events.map(row=>({...row,kind:row.zone==='hand'?'permanent-hand-stats':'permanent-stats',trigger:'butchering-native-recruit'})),
  implementation:result.implementation};
}
function transition(node,candidate,options,applyCandidateTransition){
 const action=candidate.actionForState?candidate.actionForState(node):candidate.action,
  e=action?.butcheringExpected??action?.jailerStickerExpected,isSticker=e?.sourceCardId===STICKER,
  source=node.hand.find(row=>id(row)===action?.entityId&&row.cardId===e?.sourceCardId);
 if(!e||!source)return {status:'illegal',reasons:['recruit-death-spell-current-input-unavailable']};
 const bound={...candidate,action,actionForState:undefined,recruitDeathSpellApplied:true},primaryKnown=isSticker||e.pair.some(integer),
  base=applyCandidateTransition(node,{...bound,terminal:!primaryKnown,
   modelBoundary:primaryKnown?undefined:'butchering-current-pair-unobserved'},options);
 if(!primaryKnown||!base.nextState||!['known','observation_boundary'].includes(base.status))return base;
 const outcomes=[],projections=[],unpriced=[];
 for(const state of base.admissibleOutcomes?.outcomes??[base.nextState]){
  const enumeration=require('./sdk-end-turn').enumerate(state,e.targetEntityId,{cards:options.cards,
   forecastBudget:options.forecastBudget,completeTransition:(draft,random)=>{
    const nativeResults=[],result=require('./effect-transition').forecastSpellWithBoardTriggers(draft,
     {kind:'recruit-death-spell-native',recruitDeathSpellExpected:e,nativeRandom:random,reportNative:r=>nativeResults.push(r)},
     e.targetEntityId,cid=>options.cards.getCard(cid,false),source,{cards:options.cards,magneticRandom:random});
    if(result.status==='random-branch')return result;
    if(!result.nextState||!['deterministic','observation-boundary'].includes(result.status))return result;
    const next=result.nextState;
    if(isSticker){
     const casts=result.castCount??(nativeResults.some(r=>r.status==='modeled')?1:0),
      count=Math.min(e.count,2*casts,Math.max(0,next.handMax-next.hand.length));
     next.flags={...next.flags,minionAcquisitionReceiptRequired:e.sourceEntityId,
      ...(count?{pendingMinionAcquisitions:[...(next.flags?.pendingMinionAcquisitions||[]),
       {schema:'pending-jailer-sticker/v1',sourceEntityId:e.sourceEntityId,cardId:e.sourceCardId,context:e.context,count}]}:{})};
     delete next.flags.jailerStickerVictimResolved;
    }
    next.transitionEvents=[...(state.transitionEvents||[]),...(result.events||[]).map(row=>({...row,
     sourceId:String(e.sourceEntityId),targetId:String(row.targetId??e.targetEntityId),
     effectId:isSticker?'jailer-sticker-native-recruit':'butchering-native-recruit',
     phase:'recruit',uncertainty:'admissible-not-probabilistic',actualGainConfirmed:false}))];
    return {...result,status:result.status==='deterministic'?'known':'observation_boundary',nextState:next,
     unpriced:[...(result.reasons||[]),...nativeResults.flatMap(r=>r.unpriced||[])],
     implementation:nativeResults.map(r=>r.implementation).join('+'),events:next.transitionEvents};
   }});
  if(enumeration.status!=='enumerated')return {status:'unsupported',reasons:[enumeration.reason??'butchering-native-worlds-unavailable']};
  for(const world of enumeration.worlds){
   const unknown=world.result.unpriced||[];unpriced.push(...unknown);outcomes.push(world.draft);
   projections.push({implementation:world.result.implementation,choices:world.choices,unpriced:unknown,actualGainConfirmed:false});
  }
 }
 const boundary=isSticker||unpriced.length>0||base.status==='observation_boundary',nextState=outcomes[0];
 return {...base,status:boundary?'observation_boundary':'known',nextState,events:nextState.transitionEvents,
  ...(unpriced.length?{reasons:[...(base.reasons||[]),...new Set(unpriced)]}:{}),
  [isSticker?'jailerStickerProjection':'butcheringProjection']:{expected:e,outcomes:projections,nativeCallbackStatus:unpriced.length?'unpriced':'modeled',actualGainConfirmed:false},
  admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,expectedCount:outcomes.length,outcomes,
   ...(boundary?{terminalObservation:true}:{}),source:{scope:isSticker?'jailer-sticker-native-recruit-death':'butchering-native-recruit-death',entityId:e.sourceEntityId,
    targetEntityId:e.targetEntityId,...(base.admissibleOutcomes?.source?{priorSource:base.admissibleOutcomes.source}:{})}}};
}
// The only unresolved values allowed here are the spell health bonus and
// inherited health of new hand cards. Existing owned bodies can still price
// a refill, with no authority to use a new portrait copy before observation.
function statOnlyBoundary(reasons){
 return !!reasons?.length&&reasons.every(reason=>reason==='butchering-current-pair-unobserved'
  ||reason.startsWith('native-new-hand-undead-health-aura-baseline-unobserved:'));
}
function ownedRefillSource(node,action,transition){
 const expected=action?.butcheringExpected,set=transition.admissibleOutcomes;
 if(action?.kind!=='play'||action.cardId!==ID||expected?.sourceEntityId!==action.entityId
  ||expected.targetEntityId!==action.target||!integer(expected.pair[0])
  ||transition.status!=='observation_boundary'||set?.source?.scope!=='butchering-native-recruit-death'
  ||set.source.entityId!==action.entityId||set.source.targetEntityId!==action.target||!set.completeTransitions
  ||!set.outcomes.length||set.outcomes.length!==set.expectedCount
  ||!statOnlyBoundary(transition.reasons))return null;
 const priorBoard=node.board.filter(e=>id(e)!==action.target),
  owned=e=>id(e)>0&&Number.isSafeInteger(id(e))&&!e.projectionOnly&&!e.generated
   &&e.tags?.CONTROLLER===node.playerId&&e.tags.ZONE==='HAND'&&e.tags.CARDTYPE==='MINION',
  sameCard=(a,b)=>id(a)===id(b)&&a.cardId===b.cardId,
  handed=node.hand.filter(owned),
  ownedContinuationEntityIds=handed.filter(e=>set.outcomes.every(state=>state.hand.some(h=>owned(h)&&sameCard(e,h)))).map(id);
 if(!ownedContinuationEntityIds.length||priorBoard.length!==node.board.length-1
  ||!set.outcomes.every(state=>state.gold===node.gold&&!state.hand.some(e=>id(e)===action.entityId)
   &&state.board.length===priorBoard.length&&priorBoard.every((e,i)=>sameCard(e,state.board[i]))
   &&(state.flags?.nativeGeneratedTripleProjections?.length??0)===(node.flags?.nativeGeneratedTripleProjections?.length??0)))return null;
 return {scope:'current-butchering-owned-refill',sourceEntityId:action.entityId,sourceCardId:ID,targetEntityId:action.target,
  expected,ownedContinuationEntityIds,completeOutcomes:set.outcomes.length};
}
module.exports={ID,STICKER,definition,stickerDefinition,textMatches,parameters,inspect,inspectSticker,buildCandidates,forecastNative,transition,
 ownedRefillSource,statOnlyBoundary};
