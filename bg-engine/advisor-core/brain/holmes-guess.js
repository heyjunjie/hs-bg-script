'use strict';
const ID='BG23_HERO_303p2',COIN='BG28_810',EMPTY='BG23_HERO_303pt',
 catalog=require('../data/card-catalog.json').records,current=require('../data/current-visible-state'),
 {captureChoiceOffer,ownedRecruitChoiceScope}=require('../bg-choice');
const {seasonCardData}=require('../data/season-card-data');
const {season15ActivationGame}=require('../data/activated-effects');
const currentMode=260747,emptyWarband='BG37_Giant_910t';
const timewarped=new Map([['BG37_Giant_910',{dbfId:136149,copies:1}],['BG37_Giant_910_G',{dbfId:136150,copies:2}]]);
const isSource=cardId=>cardId===ID||timewarped.has(cardId);
const id=row=>row?.id??row?.entityId;
const openings=new WeakMap();

function definition(card){
 return card?.id===ID&&card.dbfId===90403&&card.type==='Hero_power'&&card.set==='Battlegrounds'
  &&card.text===catalog[ID].printed.templateText;
}
function option(cardId,cardFor){
 const c=cardFor(cardId),f=(seasonCardData(c?.clientBuild)?.catalog.records??catalog)[cardId];
 return !!f&&c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds';
}
function value(){
 // One of two choices pays a coin. The same gold owner prices that
 // uncertain reward, and no spendable gold is created by opening the panel.
 return require('./value-ledger').goldUtility(1)*0.5;
}
function currentDefinition(cardId,cardFor){
 const rule=timewarped.get(cardId);
 if(!rule)return null;
 const fixed=seasonCardData(currentMode).card(cardId),card=cardFor(cardId);
 return card?.id===cardId&&card.dbfId===rule.dbfId&&card.type==='Minion'&&card.set==='Battlegrounds'
  &&card.text===fixed.text?rule:null;
}
function inspectActivation(ctx,action,cardFor){
 const source=ctx?.board?.find(row=>id(row)===action.entityId&&row.cardId===action.cardId),owner=ctx?.playerId;
 const rule=currentDefinition(action.cardId,cardFor),capacity=Number.isSafeInteger(ctx?.handMax)?ctx.handMax-ctx.hand.length:null;
 if(!rule||ctx.mode!=='solo'||(ctx.clientBuild??ctx.game?.clientBuild)!==currentMode||action.kind!=='activate'||action.target!=null
  ||source?.tags.CONTROLLER!==owner||!current.visible(source,{types:['MINION'],zones:['PLAY']})||!(capacity>0))return null;
 return {sourceEntityId:action.entityId,sourceCardId:action.cardId,owner,capacity,requestedCopies:rule.copies};
}
function timewarpedOffer(state,choice,cardFor){
 const scope=ownedRecruitChoiceScope(state,choice),rule=currentDefinition(choice?.source,cardFor),offer=captureChoiceOffer(state,cardFor,choice);
 const source=state.entities.get(scope?.sourceEntityId);
 if(!rule||!scope||state.phase!=='recruit'||!season15ActivationGame(state)||source?.cardId!==scope.sourceCardId
  ||source.tags.CONTROLLER!==scope.playerId||!current.visible(source,{types:['MINION'],zones:['PLAY']})
  ||offer.countMin!==1||offer.countMax!==1||!offer.entities.length
  ||new Set(offer.entities.map(row=>row.id)).size!==offer.entities.length
  ||offer.entities.some(row=>row.cardId!==emptyWarband&&!option(row.cardId,cardFor)||row.cardId===EMPTY))return null;
 return {scope,rule,offer};
}
function captureActivation(state,action){
 const cardFor=cid=>seasonCardData(currentMode).card(cid),ledger=state.parser.lifeResourceLedger();
 const currentChoice=timewarpedOffer(state,state.pendingChoice,cardFor);
 const choices=[...state.choiceHistory.values()].filter(choice=>choice.sourceEntityId===action.entityId
  &&choice.source===action.cardId&&choice.gameId===state.gameId&&choice.turn===state.turn).map(choice=>choice.id);
 return {line:state.parser.lineNumber,streamId:ledger.streamId,epoch:ledger.epoch,
  choice:currentChoice?.scope??null,choices,frames:ledger.identityFrames.filter(frame=>frame.type==='POWER'
   &&frame.cardId===action.cardId&&frame.entityId===action.entityId&&frame.channel==='PowerTaskList'&&!frame.targetId)};
}
function verifyActivation(expected,before,after){
 if(!before||!after||before.streamId!==after.streamId||before.epoch!==after.epoch||after.line<=before.line)return null;
 const choice=after.choice;
 if(choice?.sourceCardId!==expected.sourceCardId||choice.sourceEntityId!==expected.sourceEntityId||choice.playerId!==expected.owner
  ||before.choices.includes(choice.choiceId))return null;
 const frames=after.frames.filter(frame=>frame.owner===expected.owner&&frame.line>before.line&&frame.completed
  &&frame.completedAtSource?.channel==='PowerTaskList'&&frame.completedAtSource.line<=after.line);
 if(frames.length!==1)return null;
 return {choiceId:choice.choiceId,sourceEntityId:choice.sourceEntityId,sourceCardId:choice.sourceCardId,
  frameId:frames[0].frameId,requestedCopies:expected.requestedCopies};
}
function rank(choices,state,cardFor){
 const offer=state.pendingChoice,scope=ownedRecruitChoiceScope(state,offer);
 if(timewarped.has(offer?.source)){
  const current=timewarpedOffer(state,offer,cardFor);
  if(!current||choices.length!==current.offer.entities.length||choices.some((row,index)=>id(row)!==current.offer.entities[index].id))return null;
  const opponentId=state.nextOpponentId,last=state.opponentBoards?.get(opponentId),records=seasonCardData(currentMode).catalog.records;
  const latest=last?.turn===state.turn-1||last?.observedAfterElimination===true;
  const normal=cid=>records[cid]?.identity.normalId??cid;
  const board=latest&&Array.isArray(last?.board)?new Set(last.board.map(row=>normal(row.cardId))):null;
  const matching=board?current.offer.entities.flatMap((row,index)=>
   (row.cardId===emptyWarband?board.size===0:board.has(normal(row.cardId)))?[index]:[]):[];
  return {index:matching.length===1?matching[0]:0,
   reason:matching.length===1?'按下一个对手最近一战的可见阵容猜测，复制牌待到账':'缺少唯一的对手阵容线索，按首个合法选项猜测',
   ...(board?{opponentEvidence:{playerId:opponentId,seenTurn:last.turn,latest,matchCount:matching.length}}:{})};
 }
 if(scope?.sourceCardId!==ID||!definition(cardFor(ID))||choices.length!==2
  ||offer.entityIds.length!==2||choices.some((e,i)=>e?.id!==offer.entityIds[i]||!option(e.cardId,cardFor)))return null;
 const opponentId=state.nextOpponentId,last=state.opponentBoards?.get(opponentId),
  latest=last?.turn===state.turn-1||last?.observedAfterElimination===true,
  records=seasonCardData(state.parser?.clientBuild)?.catalog.records??catalog,
  normal=cid=>records[cid]?.identity.normalId??cid,
  known=Array.isArray(last?.board)?new Set(last.board.map(e=>normal(e.cardId))):null,
  matching=known?choices.map((e,i)=>(e.cardId===EMPTY?latest&&known.size===0:known.has(normal(e.cardId)))?i:-1).filter(i=>i>=0):[];
 const index=matching.length===1?matching[0]:0;
 return {index,reason:matching.length===1?(latest?'按已观察到的对手上一战阵容猜测':'按对手最近一次已见阵容猜测'):'两张线索缺少区分依据，登记猜测，等酒馆币实际到账',
  ...(known?{opponentEvidence:{playerId:opponentId,seenTurn:last.turn,latest,matchCount:matching.length}}:{})};
}
function capture(state,choice){
 const mark={choiceId:choice?.id,gameId:state.gameId,turn:state.turn,watermark:state.parser.lineNumber};
 if(choice?.source===ID)return mark;
 const cardFor=cid=>seasonCardData(currentMode).card(cid),current=timewarpedOffer(state,choice,cardFor);
 if(!current)return null;
 const {scope,rule}=current,inventory=require('./activation-spell-payout').captureArrivalInventory(state);
 const capacity=Number.isSafeInteger(inventory.handMax)?Math.max(0,inventory.handMax-inventory.hand.length):null;
 const ledger=state.parser.lifeResourceLedger();
 const bound={...mark,sourceEntityId:scope.sourceEntityId,sourceCardId:scope.sourceCardId,owner:scope.playerId,
  sourceDbfId:rule.dbfId,requestedCopies:rule.copies,capacity,handIds:inventory.hand.map(id),streamId:ledger.streamId,epoch:ledger.epoch};
 const active=openings.get(state)??new Map();putOpening(active,bound);openings.set(state,active);
 return bound;
}
function putOpening(active,bound){
 for(const [choice,old] of active)if(old.gameId!==bound.gameId||old.turn!==bound.turn)active.delete(choice);
 active.set(bound.choiceId,bound);
}
function timewarpedReward(state,choice,mark,cardFor){
 if(!mark||mark.sourceCardId!==choice.source||mark.sourceEntityId!==choice.sourceEntityId||mark.choiceId!==choice.id
  ||mark.gameId!==state.gameId||mark.turn!==state.turn||mark.owner!==state.humanPlayer()?.playerId)return null;
 const history=state.choiceHistory.get(choice.id),proof=history&&require('../bg-choice').selectionStages(history,mark.sourceEntityId,mark.gameId,mark.turn,mark.owner);
 const offer=history&&captureChoiceOffer(state,cardFor,history),ledger=state.parser.lifeResourceLedger();
 if(!proof?.authoritative||!proof.sent||!offer?.complete||offer.conflict||proof.authIds.length!==1||proof.sentIds.length!==1
  ||ledger.streamId!==mark.streamId||ledger.epoch!==mark.epoch||ledger.lost)return null;
 const selected=offer.entities.find(row=>row.id===proof.authIds[0]);
 const receipt={selectedEntityId:selected?.id,selectedCardId:selected?.cardId,sourceEntityId:mark.sourceEntityId,
  sourceCardId:mark.sourceCardId,requestedCopies:mark.requestedCopies,currentGoldGain:0,actualGainConfirmed:false,complete:false};
 if(selected?.cardId===emptyWarband)return {...receipt,status:'empty-warband-reward-unobserved'};
 if(!selected||!option(selected.cardId,cardFor))return null;
 const nextOpen=Math.min(Infinity,...[...(openings.get(state)?.values()??[])].filter(other=>other.sourceEntityId===mark.sourceEntityId
  &&other.choiceId!==mark.choiceId&&other.watermark>mark.watermark).map(other=>other.watermark));
 const arrivals=[...state.entities.values()].filter(row=>row.cardId===selected.cardId&&row.tags.CONTROLLER===mark.owner
  &&row.tags.CREATOR===mark.sourceEntityId&&row.tags.CREATOR_DBID===mark.sourceDbfId&&!mark.handIds.includes(id(row))
  &&current.visible(row,{types:['MINION'],zones:['HAND']})&&['CREATOR','CREATOR_DBID'].every(key=>current.currentTag(row,key)
    &&row.tagSources?.[key]?.channel==='PowerTaskList')
  &&row.zoneTransitions?.some(zone=>zone.cardId===selected.cardId&&zone.to==='HAND'&&zone.channel==='PowerTaskList'
    &&zone.line>mark.watermark&&zone.line<nextOpen));
 if(arrivals.length>mark.requestedCopies)return {...receipt,status:'conflicting-minion-arrivals'};
 const complete=arrivals.length===mark.requestedCopies||mark.capacity>0&&arrivals.length>=Math.min(mark.capacity,mark.requestedCopies);
 return {...receipt,status:complete?'minion-copies-arrived':arrivals.length?'minion-copies-partially-observed':'choice-resolved-reward-unobserved',
  arrivals:arrivals.map(row=>({entityId:id(row),cardId:row.cardId})),complete,actualGainConfirmed:arrivals.length>0};
}
function reward(state,choice,mark,cardFor){
 if(timewarped.has(choice?.source))return timewarpedReward(state,choice,mark,cardFor);
 if(choice?.source!==ID||!mark||mark.choiceId!==choice.id||mark.gameId!==state.gameId||mark.turn!==state.turn)return null;
 const h=state.choiceHistory.get(choice.id),owner=state.humanPlayer()?.playerId,
  proof=h&&require('./scout-choice-chain').selectionStages(h,choice.sourceEntityId,state.gameId,state.turn,owner),
  offer=h&&captureChoiceOffer(state,cardFor,h);
 if(!proof?.authoritative||!proof.sent||!offer?.complete||offer.conflict||offer.entities.length!==2
  ||proof.authIds.length!==1||proof.sentIds.length!==1)return null;
 const observed=[...state.entities.values()].filter(e=>e.cardId===COIN&&e.tags.CONTROLLER===owner&&e.tags.ZONE==='HAND'
  &&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)
  &&e.tags.CREATOR===choice.sourceEntityId&&e.tags.CREATOR_DBID===90403
  &&['CONTROLLER','ZONE','CARDTYPE','CREATOR','CREATOR_DBID'].every(k=>current.currentTag(e,k)&&e.tagSources?.[k]?.channel==='PowerTaskList')
  &&e.tagSnapshot?.complete&&e.tagSnapshot.channel==='PowerTaskList'&&e.tagSnapshot.line>mark.watermark
  &&e.zoneTransitions?.some(z=>z.to==='HAND'&&z.cardId===COIN&&z.channel==='PowerTaskList'&&z.line>mark.watermark));
 const coin=cardFor(COIN),arrived=observed.length===1&&coin?.id===COIN&&coin.dbfId===104436&&coin.isCoin===true;
 return {selectedEntityId:proof.authIds[0],sourceEntityId:choice.sourceEntityId,
  status:arrived?'coin-arrived':'choice-resolved-reward-unobserved',...(arrived?{coinEntityId:observed[0].id,cardId:COIN}:{}),
  actualGainConfirmed:arrived,currentGoldGain:0};
}
module.exports={ID,isSource,isTimewarped:cardId=>timewarped.has(cardId),definition,option,value,rank,capture,reward,
 inspectActivation,captureActivation,verifyActivation};
