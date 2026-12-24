'use strict';
// A known input with an unknown replacement. Reuse the existing terminal
// spell contract; only the client can supply the transformed minion.
const CARD='BG27_Reward_504t',CHOSEN_CARD='BG30_MagicItem_416t',runtime=require('./spell-runtime-context'),current=require('../data/current-visible-state'),
 equal=require('node:util').isDeepStrictEqual,id=e=>e.id??e.entityId;
const TIMEWARP_CARD='BG34_Treasure_933';
const TIMEWARP_RESULT=Object.freeze({tier:6,attack:40,health:40});
const TIMEWARP_RESULT_258741=Object.freeze({tier:6,attack:30,health:30});
function profile(cards){
 const c=cards?.getCard?.(CARD,false),f=require('../data/card-catalog.json').records[CARD];
 return {cardId:CARD,targetType:'live-board-or-tavern-minion',targetPolicy:'current-one-tier-evolution',
  effect:{kind:'evolve-minion',tierGain:1,preserveStats:false},resources:{gold:0},random:true,
  steps:['play-from-hand','select-current-minion','observe-transformation','replan'],
  executionReady:c?.dbfId===104725&&c.type==='Spell'&&c.text===f.printed.templateText};
}
function chosenProfile(cards){
 const c=cards?.getCard?.(CHOSEN_CARD,false),facts=require('../data/card-catalog.json').records[CHOSEN_CARD];
 if(c?.dbfId!==facts.identity.dbfId||c.type!=='Spell'||c.set!=='Battlegrounds'||c.spellSchool!=='SPELLCRAFT'
  ||c.text!==facts.printed.templateText)return null;
 return {cardId:CHOSEN_CARD,targetType:'live-board-or-tavern-minion',targetPolicy:'current-one-tier-evolution',
  effect:{kind:'evolve-minion',tierGain:1,chooseReplacement:true,preserveStats:false},random:true,
  steps:['play-from-hand','select-current-minion','observe-replacement-menu','select-replacement','observe-transformation'],
  requiresSnapshotModel:true,executionReady:false};
}
function openChosen(state,block,cards){
 if(block.type!=='PLAY'||block.observation?.channel!=='PowerTaskList')return null;
 const source=state.entities.get(block.entityId);
 if(source?.cardId!==CHOSEN_CARD||!chosenProfile(cards))return null;
 const context=runtime.observedStamp(state),owner=source.tags.CONTROLLER,bob=state.botPlayer()?.playerId,
  target=state.entities.get(block.targetId),tier=target?.tags.TECH_LEVEL,position=target?.tags.ZONE_POSITION;
 if(!context||context.playerId!==owner||!current.visible(source,{types:['SPELL'],zones:['HAND']})
  ||!current.visible(target,{types:['MINION'],zones:['PLAY']})||![owner,bob].includes(target.tags.CONTROLLER)
  ||!Number.isSafeInteger(tier)||tier<1||!Number.isSafeInteger(position)
  ||!['TECH_LEVEL','ZONE_POSITION'].every(k=>current.currentTag(target,k)))return null;
 return {kind:'chosen-minion-evolution',context,streamId:block.streamId,epoch:block.epoch,frameId:block.frameId,
  sourceEntityId:source.id,sourceCardId:CHOSEN_CARD,entityId:target.id,beforeCardId:target.cardId,
  targetOwner:target.tags.CONTROLLER,zone:target.tags.CONTROLLER===owner?'board':'shop',position,tierBefore:tier,
  maxTavernTier:state.snapshot().game?.maxTavernTier??null,startLine:block.observation.line,steps:[]};
}
function finalizeChosenStep(state,origin,block,cards){
 const ledger=state.parser.lifeResourceLedger();
 if(block.type!=='POWER'||block.cardId!==origin.sourceCardId||block.entityId!==origin.sourceEntityId
  ||block.targetId!==origin.entityId||block.owner!==origin.context.playerId
  ||block.streamId!==origin.streamId||block.epoch!==origin.epoch
  ||!block.completed||block.completedAtSource?.channel!=='PowerTaskList'
  ||!(origin.fixedResult?block.parents:ledger.frames).some(frame=>frame.frameId===origin.frameId))return;
 const {completedAtSource:end}=block,source=state.entities.get(origin.sourceEntityId),target=state.entities.get(origin.entityId),
  snapshot=target?.tagSnapshot,change=snapshot?.changeRef,owner=origin.context.playerId,cardFor=id=>cards.getCard(id,false),
  previous=origin.steps.at(-1),tierBefore=previous?.resultTier??origin.tierBefore,
  beforeCardId=previous?.afterCardId??origin.beforeCardId,
  resultTier=origin.fixedResult?.tier??Math.min(tierBefore+1,origin.maxTavernTier??Infinity);
 if(!equal(runtime.observedStamp(state),origin.context)||source?.cardId!==origin.sourceCardId
  ||!snapshot?.complete||snapshot.channel!=='PowerTaskList'||snapshot.cardId!==target.cardId
  ||snapshot.line<=block.line||snapshot.line>end.line
  ||change?.cardId!==beforeCardId||change.zone!=='PLAY'||change.controller!==origin.targetOwner||change.position!==origin.position
  ||target.tags.CARDTYPE!=='MINION'||target.tags.ZONE!=='PLAY'||target.tags.CONTROLLER!==origin.targetOwner
  ||target.tags.ZONE_POSITION!==origin.position||target.tags.TECH_LEVEL!==resultTier
  ||target.tags.CREATOR!==source.id||target.tags.CREATOR_DBID!==cardFor(origin.sourceCardId).dbfId
  ||origin.fixedResult&&(target.tags.ATK!==origin.fixedResult.attack||target.tags.HEALTH!==origin.fixedResult.health
   ||!['ATK','HEALTH'].every(key=>target.tagSources[key]?.channel==='PowerTaskList'
    &&target.tagSources[key].line>block.line&&target.tagSources[key].line<=end.line))
  ||!['CARDTYPE','CREATOR','CREATOR_DBID','TECH_LEVEL','ATK','HEALTH'].every(k=>current.currentTag(target,k)))return null;
 const outcomes=require('../bg-choice'),selectionStages=require('./scout-choice-chain').selectionStages,
  menus=[...state.choiceHistory.values()].filter(h=>h.source===origin.sourceCardId&&h.sourceEntityId===source.id
   &&(h.taskList===block.taskListId||origin.fixedResult&&h.taskList==null&&h.offerLine>block.line)
   &&h.offerLine>origin.startLine&&h.offerLine<snapshot.line&&outcomes.ownedRecruitChoiceScope(state,h));
 if(menus.length!==1)return null;
 const menu=menus[0],offers=outcomes.captureChoiceOffer(state,cardFor,menu).entities,
  selection=selectionStages(menu,source.id,origin.context.gameId,origin.context.turn,owner),
  chosen=selection.sent&&selection.authoritative&&selection.sentIds.length===1&&selection.authIds.length===1
   &&offers.find(e=>e.id===selection.authIds[0]);
 if(!chosen||chosen.cardId!==target.cardId||!offers.every(e=>{
  const c=cardFor(e.cardId);
  return c?.type==='Minion'&&c.set==='Battlegrounds'&&c.techLevel===resultTier;
 }))return null;
 origin.steps.push({choiceId:menu.id,frameId:block.frameId,tierBefore,resultTier,beforeCardId,
  offers:offers.map(e=>({entityId:e.id,cardId:e.cardId})),selectedEntityId:chosen.id,afterCardId:target.cardId,
  attack:target.tags.ATK,health:target.tags.HEALTH,transformLine:snapshot.line,endLine:end.line});
}
function closeChosen(state,origin,block){
 const end=block.completedAtSource,source=state.entities.get(origin.sourceEntityId),target=state.entities.get(origin.entityId),
  last=origin.steps.at(-1);
 if(!last||!block.completed||block.type!=='PLAY'||block.frameId!==origin.frameId||block.streamId!==origin.streamId||block.epoch!==origin.epoch
  ||!equal(runtime.observedStamp(state),origin.context)||source?.cardId!==CHOSEN_CARD||source.tags.ZONE!=='GRAVEYARD'
  ||!source.zoneTransitions?.some(z=>z.from==='HAND'&&z.to==='PLAY'&&z.causes?.some(f=>f.frameId===origin.frameId))
  ||target?.cardId!==last.afterCardId||target.tagSnapshot?.line!==last.transformLine||last.endLine>end.line)return null;
 const menuIds=[...state.choiceHistory.values()].filter(h=>h.source===CHOSEN_CARD&&h.sourceEntityId===source.id
  &&h.gameId===origin.context.gameId&&h.turn===origin.context.turn&&h.offerLine>origin.startLine&&h.offerLine<=end.line).map(h=>h.id);
 if(!equal(menuIds,origin.steps.map(step=>step.choiceId)))return null;
 return {type:'chosenMinionEvolution',schema:'chosen-minion-evolution/v1',...origin,
  choiceId:last.choiceId,offers:last.offers,selectedEntityId:last.selectedEntityId,afterCardId:last.afterCardId,
  resultTier:last.resultTier,attack:last.attack,health:last.health,transformLine:last.transformLine,endLine:end.line,
  status:'confirmed',actualGainConfirmed:true,trainingLabel:false};
}
function timewarpTarget(target,ctx){
 const tags=target.tags;
 if(![ctx.playerId,ctx.botPlayerId].includes(tags.CONTROLLER)
  ||!['TECH_LEVEL','ZONE_POSITION'].every(key=>current.currentTag(target,key))
  ||!Number.isInteger(tags.TECH_LEVEL)||tags.TECH_LEVEL<1||!Number.isInteger(tags.ZONE_POSITION)
  ||tags.ZONE_POSITION<1)return null;
 return {tier:tags.TECH_LEVEL,position:tags.ZONE_POSITION,result:(ctx?.clientBuild??ctx?.game?.clientBuild)===258741?TIMEWARP_RESULT_258741:TIMEWARP_RESULT};
}
function observedTimewarp(state,expected,root,power,cardFor){
 const ledger=state.parser.lifeResourceLedger();
 const origin={context:expected.castContext,sourceEntityId:expected.source.id,sourceCardId:TIMEWARP_CARD,
  entityId:expected.target.id,beforeCardId:expected.target.cardId,targetOwner:expected.target.owner,
  position:expected.evolution.position,tierBefore:expected.evolution.tier,
  fixedResult:expected.evolution.result,startLine:root.line,frameId:root.frameId,
  streamId:ledger.streamId,epoch:ledger.epoch,steps:[]};
 finalizeChosenStep(state,origin,{...power,streamId:ledger.streamId,epoch:ledger.epoch},{getCard:cardFor});
 return origin.steps[0]??null;
}
function binding(ctx,sourceId,targetId,cardFor){
 const source=ctx.hand.find(e=>id(e)===sourceId&&e.cardId===CARD),
  target=[...ctx.board,...ctx.shop].find(e=>id(e)===targetId),p=profile({getCard:cardFor}),
  tier=target&&(target.tier??target.tags.TECH_LEVEL??cardFor(target.cardId)?.techLevel),context=runtime.stamp(ctx);
 if(!context||!p.executionReady||!source||!current.visible(source,{types:['SPELL'],zones:['HAND']})
  ||source.tags.CONTROLLER!==ctx.playerId||!target||!current.visible(target,{zones:['PLAY']})
  ||![ctx.playerId,ctx.botPlayerId].includes(target.tags.CONTROLLER)||!Number.isSafeInteger(tier)||tier<1)return null;
 return {schema:'current-minion-evolution/v1',context,sourceEntityId:sourceId,sourceCardId:CARD,dbfId:104725,
  target:{entityId:targetId,cardId:target.cardId,controller:target.tags.CONTROLLER,zone:'PLAY',tier,
   attack:target.tags.ATK,health:target.tags.HEALTH},resultTier:tier+1,preserveStats:false,
  scope:'known input and tier; replacement identity, stats and retention require actual observation'};
}
function buildCandidates({brain,ctx,action,entity,durationMs}){
 return [...new Set(action.targets||[])].flatMap(target=>{
  const bind=node=>{const expected=binding(node,id(entity),target,cid=>brain.card(cid));if(!expected)return null;
   const bound={...action,cardId:CARD,target,evolutionExpected:expected,spellSource:'ordinary',
    reason:'将当前随从变为高一级随从；实际身份、属性与附魔到账后重新比较'},
    input=require('./spell-action-preflight').terminalBinding(bound,node,cid=>brain.card(cid),{cards:brain.cards});
   return input?{...bound,terminalCastExpected:input}:null;
  },first=bind(ctx);if(!first)return [];
  return [{action:first,handEntity:id(entity),cost:0,utility:0,durationMs,terminal:true,informationSearch:true,
   modelBoundary:'transformed-minion-requires-client-observation',actionForState:bind,validate:node=>!!bind(node),
   apply:(draft,node)=>{draft.flags={...draft.flags,minionEvolutionObservationRequired:binding(node,id(entity),target,cid=>brain.card(cid))};}}];
 });
}
function validate(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);
 return !!ctx&&equal(binding(ctx,action.entityId,action.target,cardFor),action.evolutionExpected);
}
function verify(action,before,after){
 const e=action.evolutionExpected,a=before.targetEntity,b=after.targetEntity;
 if(e?.schema!=='current-minion-evolution/v1'||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||e.target.entityId!==action.target||!runtime.receiptMatches(e.context,before,after,{required:true})
  ||!require('./hand-known-spells').consumedFromHand(action,before,after)
  ||a?.id!==e.target.entityId||a.cardId!==e.target.cardId||a.tier!==e.target.tier||a.controller!==e.target.controller||a.zone!=='PLAY'
  ||b?.id!==a.id||b.cardType!=='MINION'||b.controller!==a.controller||b.zone!=='PLAY'
  ||typeof b.cardId!=='string'||!b.cardId||b.cardId===a.cardId||!Number.isSafeInteger(b.attack)||!Number.isSafeInteger(b.health)||b.health<1)return 'unobserved';
 const confirmed=b.tier===e.resultTier;
 action.evolutionReceipt={status:confirmed?'observed-one-tier-transformation':'observed-transformation-tier-unresolved',sourceEntityId:action.entityId,
  targetEntityId:b.id,beforeCardId:a.cardId,afterCardId:b.cardId,tierBefore:a.tier,tierAfter:b.tier,
  attack:b.attack,health:b.health,retention:'observed result only; old stats and attachments not carried by prediction',actualGainConfirmed:confirmed};
 return confirmed?'confirmed':'unknown';
}
module.exports={CARD,CHOSEN_CARD,TIMEWARP_CARD,timewarpTarget,observedTimewarp,profile,chosenProfile,openChosen,finalizeChosenStep,closeChosen,binding,buildCandidates,validate,verify};
