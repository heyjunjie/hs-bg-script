'use strict';

const records=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),choice=require('../bg-choice'),
 {selectionStages}=require('./scout-choice-chain');
const BOOKS=Object.freeze({BG30_MagicItem_420:1,BG30_MagicItem_420t:2}),GLOBE='BG30_MagicItem_425',HEARTH='BG32_MagicItem_362t',
 FACTORIES=Object.freeze({BG32_MagicItem_361:4,BG32_MagicItem_361t:6}),IDS=new Set([GLOBE,HEARTH,...Object.keys(BOOKS),...Object.keys(FACTORIES)]);

function bookCount(cardId,card){
 if(!Object.hasOwn(BOOKS,cardId))return null;
 const f=records[cardId],school=BOOKS[cardId]===1?'LESSER_TRINKET':'GREATER_TRINKET';
 return card?.id===cardId&&card.dbfId===f.identity.dbfId&&card.type==='Battleground_trinket'
  &&card.set==='Battlegrounds'&&card.spellSchool===school&&card.text===f.printed.templateText?BOOKS[cardId]:null;
}

function sourceFrame(frame,history){
 return (frame.openingDiscoveryTurn??frame.globeStartTurn)===history.turn&&frame.type==='TRIGGER'
  &&frame.cardId===history.source&&frame.entityId===history.sourceEntityId&&frame.owner===history.playerId
  &&frame.channel==='PowerTaskList';
}

function triggerTiming(frame,game){
 if(!IDS.has(frame.cardId)||frame.type!=='TRIGGER'||frame.channel!=='PowerTaskList'||game?.tags.TURN%2!==1)return null;
 const {cardId,effectIndex,triggerKeyword}=frame;
 if(cardId===HEARTH)return effectIndex===1&&triggerKeyword==='TAG_NOT_SET'?'acquisition':null;
 if(FACTORIES[cardId])return triggerKeyword==='TAG_NOT_SET'?'acquisition':null;
 if(BOOKS[cardId]&&triggerKeyword==='TAG_NOT_SET'&&(cardId!=='BG30_MagicItem_420'||effectIndex===2))return 'acquisition';
 if(!['MAIN_READY','MAIN_START_TRIGGERS'].includes(game.tags.STEP))return null;
 return cardId===GLOBE||triggerKeyword==='TRIGGER_VISUAL'&&(cardId!=='BG30_MagicItem_420'||effectIndex===3)?'turn-start':null;
}

function hearthCount(card){
 const facts=records[HEARTH];
 return card?.id===HEARTH&&card.dbfId===facts.identity.dbfId&&card.type==='Battleground_trinket'
  &&card.set==='Battlegrounds'&&card.spellSchool==='GREATER_TRINKET'&&card.text===facts.printed.templateText?2:null;
}

function factoryTier(id,card){
 const tier=FACTORIES[id],facts=records[id];
 return tier&&card?.id===id&&card.dbfId===facts.identity.dbfId&&card.type==='Battleground_trinket'
  &&card.set==='Battlegrounds'&&card.spellSchool===(tier===4?'LESSER_TRINKET':'GREATER_TRINKET')
  &&card.text===facts.printed.templateText?tier:null;
}

function factoryProduct(id,card){
 const tier=FACTORIES[id],fact=records[card?.id];
 return Boolean(tier&&card?.type==='Minion'&&card.set==='Battlegrounds'&&card.techLevel===tier
  &&card.dbfId===fact?.identity.dbfId&&fact.printed.tier===tier&&fact.printed.races?.length
  &&!card.premium&&fact.printed.rawTags.PREMIUM!==1);
}

function choiceInFrame(frame,history,ledger){
 if(!sourceFrame(frame,history)||!Number.isSafeInteger(history.offerLine)
  ||frame.completedAtSource&&history.offerLine>frame.completedAtSource.line)return false;
 if(history.offerLine<=frame.line)return history.taskList===frame.taskListId&&ledger.taskBelongsTo(frame.taskListId,history.taskList);
 return !frame.taskListId||!history.taskList||ledger.taskBelongsTo(frame.taskListId,history.taskList);
}

function captureOpeningMinion(state,block,cardFor){
 const source=state.entities.get(block.entityId),id=source?.cardId;
 if(block.type!=='TRIGGER'||block.observation?.channel!=='PowerTaskList'||id!==GLOBE&&id!==HEARTH&&!FACTORIES[id])return null;
 const ledger=state.parser.lifeResourceLedger(),frame=ledger.frames.at(-1),owner=state.humanPlayer()?.playerId;
 if(frame?.frameId!==block.frameId||frame.openingDiscoveryTurn!==state.turn||frame.owner!==owner||ledger.lost)return null;
 if(id===GLOBE){
  if(require('./trinket-specialists').azerothGlobe.countdown(source,owner,cardFor(id))==null)return null;
 }else if(id===HEARTH){
  if(!hearthCount(cardFor(id))||frame.hearthAmount==null)return null;
 }else if(!factoryTier(id,cardFor(id)))return null;
 return {turn:state.turn,sourceFrame:{...frame,gameId:state.gameId,streamId:ledger.streamId,epoch:ledger.epoch},
  before:require('./triple-reward').captureSelectedAcquisition(state,cardFor)};
}

function selection(state,history,outcome,cardFor,observation=null){
 if(!IDS.has(history?.source))return null;
 const id=history.source,source=state.entities.get(history.sourceEntityId),card=cardFor(id),globe=id===GLOBE,hearth=id===HEARTH,
  factory=factoryTier(id,card),minion=globe||hearth||factory,
  scope=choice.ownedRecruitChoiceScope(state,history,{maxSelections:BOOKS[id]??1});
 if(!scope||source?.cardId!==id||source.tags.CONTROLLER!==scope.playerId||source.tags.BACON_TRINKET!==1
  ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return null;
 const count=globe?(require('./trinket-specialists').azerothGlobe.countdown(source,scope.playerId,card)==null?null:1):hearth?hearthCount(card):factory?1:bookCount(id,card);
 if(!count)return null;
 const offer=choice.captureChoiceOffer(state,cardFor,history),offers=new Map(offer.entities.map(e=>[e.id,e]));
 if(!offers.size||offers.size!==offer.entities.length||offer.entities.some(e=>{
  const c=cardFor(e.cardId);
  return c?.id!==e.cardId||c.set!=='Battlegrounds'||(factory?!factoryProduct(id,c):minion?c.type!=='Minion'||c.techLevel!==6:
   !['Battleground_spell','Spell'].includes(c.type)||c.spellSchool!=='TAVERN');
 }))return null;
 const ledger=state.parser.lifeResourceLedger();
 if(ledger.lost)return null;
 const frame=[...ledger.identityFrames,...ledger.frames].findLast(f=>choiceInFrame(f,history,ledger));
 if(!frame)return null;
 const stages=selectionStages(history,scope.sourceEntityId,scope.gameId,scope.turn,scope.playerId),result={
  schema:globe?'azeroth-globe-discovery/v1':'opening-trinket-discovery/v1',
  kind:factory?'discover-typed-minion':minion?'discover-tier-6-minion':'discover-tavern-spell',choiceId:history.id,sourceEntityId:source.id,
  sourceCardId:id,frameId:frame.frameId,timing:frame.openingDiscoveryTiming,status:stages.sent?'selection-sent':'choice-opened',
  selectionConfirmed:false,actualGainConfirmed:false,actorConfidence:outcome?.actorConfidence??'unknown'};
 if(!stages.sent||!stages.authoritative||stages.sentIds.length!==stages.authIds.length
  ||new Set(stages.sentIds).size!==stages.sentIds.length||new Set(stages.authIds).size!==stages.authIds.length)return result;
 const selected=stages.authIds.map(entityId=>offers.get(entityId)),
  typed={...result,status:'selection-observed',selectionConfirmed:true,
   ...(selected.length===1?{selectedEntityId:selected[0].id,selectedCardId:selected[0].cardId}:{}),
   ...(!globe?{selectedEntityIds:stages.authIds}:{})};
 if(!frame.completed)return typed;
 if(factory){
  const remembered=frame.factorySlot?.dbfId;
  if(remembered!==cardFor(selected[0].cardId).dbfId)return typed;
  typed.rememberedDbfId=remembered;
 }
 const arrivals=selected.flatMap(({id:entityId,cardId})=>{
  const observed=[...state.entities.values()].filter(unit=>unit.cardId===cardId&&(unit.id===entityId||unit.tags.COPIED_FROM_ENTITY_ID===entityId)
   &&unit.tags.CONTROLLER===scope.playerId&&unit.tags.CREATOR===source.id&&unit.tags.CREATOR_DBID===card.dbfId
   &&(minion?unit.tags.CARDTYPE==='MINION':['SPELL','BATTLEGROUND_SPELL'].includes(unit.tags.CARDTYPE))).flatMap(unit=>{
   const z=unit.zoneTransitions?.find(z=>z.cardId===cardId&&z.to==='HAND'&&z.channel==='PowerTaskList'
    &&z.line>history.offerLine&&z.line<=frame.completedAtSource.line&&z.causes?.some(f=>f.frameId===frame.frameId
     &&f.entityId===source.id&&f.cardId===id&&f.owner===scope.playerId));
   if(!z)return [];
   const arrival={entityId:unit.id,cardId,arrivalLine:z.line,currentZone:unit.tags.ZONE};
   if(!hearth)return [arrival];
   const writes=frame.hearthAssignments?.filter(w=>w.entityId===unit.id&&w.cardId===cardId&&w.line>z.line),
    attack=writes?.findLast(w=>w.tag==='ATK'),health=writes?.findLast(w=>w.tag==='HEALTH');
   return attack&&health&&attack.value===frame.hearthAmount&&health.value===frame.hearthAmount
    ?[{...arrival,assignment:{attack:attack.value,health:health.value,attackLine:attack.line,healthLine:health.line}}]:[];
  });
  return observed.length===1?observed:[];
 });
 const confirmed=arrivals.length===selected.length&&(!(hearth||factory)||arrivals.every(stillOwned)),one=arrivals[0];
 if(globe&&one){
  const recorded={arrivalEntityId:one.entityId,arrivalZone:'HAND',currentZone:one.currentZone,arrivalLine:one.arrivalLine,frames:[frame]};
  if(['HAND','PLAY'].includes(one.currentZone))
   return {...typed,...recorded,status:'payout-observed',actualGainConfirmed:true,resultEntityIds:[one.entityId]};
  const merge=selectedMinionMerge(state,frame,[one],cardFor,observation,ledger);
  return merge?.confirmed?{...typed,...recorded,status:'payout-observed',actualGainConfirmed:true,resultEntityIds:merge.goldenIds,
   generatedAcquisitionReceipt:{...merge,status:'confirmed'}}:{...typed,...recorded,status:'arrival-observed-result-unconfirmed'};
 }
 return {...typed,status:confirmed?'payout-observed':arrivals.length?'partial-payout-observed':typed.status,
  actualGainConfirmed:confirmed,...(!globe?{arrivals}:{})};
}

function selectedMinionMerge(state,root,arrivals,cardFor,observation,ledger){
 if(observation?.sourceFrame?.frameId!==root.frameId||observation.turn!==state.turn)return null;
 const triple=require('./triple-reward'),before=observation.before,after=triple.captureSelectedAcquisition(state,cardFor),
  args={root,arrivals,checkers:ledger.identityFrames,observedSourceFrame:observation.sourceFrame};
 const nested=triple.verifySelectedMinionMerge(before,after,args);
 if(nested.confirmed)return nested;
 const checker=arrivals.flatMap(arrival=>state.entities.get(arrival.entityId).zoneTransitions?.filter(z=>
   z.line>arrival.arrivalLine&&z.from==='HAND'&&['SETASIDE','GRAVEYARD','REMOVEDFROMGAME'].includes(z.to))??[])
  .flatMap(exit=>exit.causes??[]).find(f=>f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'&&f.owner===root.owner
   &&f.line>root.completedAtSource.line),
  closedChecker=checker&&ledger.identityFrames.find(f=>f.frameId===checker.frameId&&f.completed);
 return closedChecker?triple.verifySelectedMinionMerge(before,after,{...args,
  followingTripleChecker:{...closedChecker,streamId:ledger.streamId,epoch:ledger.epoch}}):null;
}

const stillOwned=arrival=>['HAND','PLAY'].includes(arrival.currentZone);
const uniqueArrivals=rows=>[...new Map(rows.flatMap(r=>r.arrivals??[]).map(a=>[a.entityId,a])).values()];

function selectedMinionChoices(state,block,choices,cardFor,observation){
 const arrivals=uniqueArrivals(choices),ledger=state.parser.lifeResourceLedger(),
  proof=arrivals.some(row=>!stillOwned(row))?selectedMinionMerge(state,block,arrivals,cardFor,observation,ledger):null;
 const settled=choices.map(row=>{
  const rewards=(row.arrivals??[]).flatMap(arrival=>{
   const resultEntityId=stillOwned(arrival)?arrival.entityId:proof?.merges.find(m=>m.consumedIds.includes(arrival.entityId))?.goldenId;
   return resultEntityId==null?[]:[{...arrival,resultEntityId}];
  });
  return rewards.length?{...row,status:'payout-observed',actualGainConfirmed:true,arrivals:rewards}:{...row,arrivals:[]};
 });
 return {settled,proof};
}

function closedDiscovery(state,block,cardFor,observation=null){
 if((block.openingDiscoveryTurn??block.globeStartTurn)!==state.turn||block.owner!==state.humanPlayer()?.playerId||!block.completed)return null;
 const results=[...state.choiceHistory.values()].filter(h=>sourceFrame(block,h)).map(h=>selection(state,h,null,cardFor,observation)).filter(Boolean);
 let observed=results.filter(r=>r.frameId===block.frameId),merge=null;
 if(block.cardId===GLOBE){
  const row=observed.find(r=>r.actualGainConfirmed);
  return row?{type:'azerothGlobeDiscovery',gameId:state.gameId,turn:state.turn,arrivalTurn:state.turn,owner:block.owner,
   trainingLabel:false,...row}:null;
 }
 if(!observed.length)return null;
 const hearth=block.cardId===HEARTH,factory=FACTORIES[block.cardId],selectedMinion=hearth||factory;
 if(selectedMinion){const resolved=selectedMinionChoices(state,block,observed,cardFor,observation);observed=resolved.settled;merge=resolved.proof;}
 const requestedCount=hearth?hearthCount(cardFor(block.cardId)):factory?1:bookCount(block.cardId,cardFor(block.cardId)),arrivals=uniqueArrivals(observed),
  confirmedCount=selectedMinion?arrivals.length:uniqueArrivals(results.filter(row=>row.timing===block.openingDiscoveryTiming)).length;
 return {type:'openingTrinketDiscovery',schema:'opening-trinket-discovery/v1',gameId:state.gameId,turn:state.turn,arrivalTurn:state.turn,owner:block.owner,
  frameId:block.frameId,sourceEntityId:block.entityId,sourceCardId:block.cardId,timing:block.openingDiscoveryTiming,requestedCount,confirmedCount,choices:observed,arrivals,
  complete:confirmedCount===requestedCount,actualGainConfirmed:arrivals.length>0,trainingLabel:false,
  ...(merge?.confirmed?{generatedAcquisitionReceipt:{...merge,status:'confirmed'}}:{})};
}

module.exports={IDS,BOOKS,HEARTH,FACTORIES,bookCount,factoryTier,factoryProduct,triggerTiming,selection,closedDiscovery,captureOpeningMinion};
