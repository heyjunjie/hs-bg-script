'use strict';
// Actual construction stages share the normal choice executor. Neither stage
// count nor the roles of selected components are inferred from the SDK's RNG.
const ID='BG25_HERO_100p',PRODUCT='BG25_HERO_100pt',catalog=require('../data/card-catalog.json'),
 integer=n=>Number.isSafeInteger(n)&&n>=0,plain=t=>String(t??'').replace(/<[^>]*>|\s/g,''),sessions=new WeakMap();
function definition(card){const f=catalog.records[ID];return card?.id===ID&&card.dbfId===f.identity.dbfId
 &&card.type==='Hero_power'&&card.set==='Battlegrounds'&&plain(card.text)===plain(f.printed.templateText);}
function sourceParameters(source,cardFor){
 if(source?.cardId!==ID||!definition(cardFor(ID)))return null;
 const remaining=require('../data/current-script-slots').read(source,1).value;
 if(!integer(remaining)||source.tags.CARDTEXT!=null&&!require('../data/guide-rule-text')
  .exactVariants(cardFor(ID).text,source.tags).some(t=>plain(t)===plain(source.tags.CARDTEXT)))return null;
 return {remainingCreations:remaining};
}
function sameScope(state,s){return !!s&&state.gameId===s.gameId&&state.turn===s.turn
 &&state.humanPlayer?.()?.playerId===s.owner;}
function captureStart(state,action){
 const expected=action.heroChoiceExpected,old=sessions.get(state);
 if(expected?.policy!=='construct')return;
 if(sameScope(state,old)&&old.sourceAction===action)return;
 sessions.set(state,{gameId:state.gameId,turn:state.turn,owner:expected.owner,sourceEntityId:action.entityId,
  sourceCardId:ID,sourceAction:action,remainingCreations:expected.remainingCreations,watermark:state.parser.lineNumber,
  constructionId:JSON.stringify([state.gameId,state.turn,action.entityId,state.parser.lineNumber]),
  previousChoices:new Set(state.choiceHistory?.keys()||[]),previousEntities:new Set(state.entities.keys())});
}
function captureScope(state){
 const s=sessions.get(state);if(!sameScope(state,s))return null;
 const source=state.entities.get(s.sourceEntityId),ledger=state.parser.lifeResourceLedger(),
  frames=[...ledger.frames,...Object.values(source?.tagSources||{}).flatMap(tag=>tag.causes||[]),
   ...ledger.events.filter(e=>e.line>s.watermark).flatMap(e=>e.causes||[])].filter(f=>f.type==='POWER'
    &&f.entityId===s.sourceEntityId&&f.cardId===ID&&f.owner===s.owner&&f.channel==='PowerTaskList'&&f.line>s.watermark);
 if(!s.sourceFrame&&frames.length)s.sourceFrame=frames.sort((a,b)=>a.line-b.line)[0];
 const latest=s.sourceFrame&&frames.find(f=>f.frameId===s.sourceFrame.frameId&&f.completed===true);
 if(latest)s.sourceFrame=latest;
 return {constructionId:s.constructionId,watermark:s.watermark,sourceFrame:s.sourceFrame?{frameId:s.sourceFrame.frameId,
  line:s.sourceFrame.line,cardId:ID,entityId:s.sourceEntityId}:null};
}
function stageChoices(state,s){return [...(state.choiceHistory?.values()||[])].filter(c=>
 !s.previousChoices.has(c.id)&&c.gameId===s.gameId&&c.turn===s.turn&&c.sourceEntityId===s.sourceEntityId
 &&c.source===ID&&c.playerId===s.owner);}
function observe(state,cardFor){
 const s=sessions.get(state);if(!sameScope(state,s))return null;
 const scope=captureScope(state),choices=stageChoices(state,s),stages=choices.map((c,index)=>{
  const row=require('../bg-choice').selectionStages(c,s.sourceEntityId,s.gameId,s.turn,s.owner);
  return {choiceId:c.id,observedStageOrdinal:index+1,selectionConfirmed:row.authoritative,
   selected:row.authoritative?row.authIds.map(entityId=>({entityId,cardId:c.cardIds[c.entityIds.indexOf(entityId)]})):[]};
 }),open=new Set(state.parser.lifeResourceLedger?.().frames.map(f=>f.frameId)||[]),f=catalog.records[PRODUCT],card=cardFor(PRODUCT),
 products=card?.id===PRODUCT&&card.dbfId===f.identity.dbfId&&card.type==='Minion'&&card.set==='Battlegrounds'
 ?[...state.entities.values()].filter(e=>!s.previousEntities.has(e.id)&&e.cardId===PRODUCT
  &&e.tags.CONTROLLER===s.owner&&e.tags.ZONE==='HAND'&&e.tags.CARDTYPE==='MINION'
  &&integer(e.tags.ATK)&&integer(e.tags.HEALTH)&&e.tags.HEALTH>0
  &&(e.zoneTransitions||[]).some(z=>z.channel==='PowerTaskList'&&z.line>s.watermark&&z.to==='HAND'
   &&(z.causes||[]).some(c=>c.channel==='PowerTaskList'&&c.entityId===s.sourceEntityId&&c.cardId===ID
    &&c.owner===s.owner&&c.frameId===s.sourceFrame?.frameId&&c.line>s.watermark&&!open.has(c.frameId)))):[];
 const complete=s.sourceFrame?.completed===true&&stages.length>0&&stages.every(c=>c.selectionConfirmed)
  &&!state.pendingChoice&&products.length===1;
 return {schema:'putricide-observed-construction/v1',...scope,gameId:s.gameId,turn:s.turn,owner:s.owner,sourceEntityId:s.sourceEntityId,
  status:complete?'creation-arrival-observed':'construction-in-progress',actualGainConfirmed:complete,
  stageCountKnown:false,observedStages:stages,componentRolesKnown:false,additionalCardsKnown:false,
  arrivals:complete?products.map(e=>({entityId:e.id,cardId:e.cardId,zone:'HAND',attack:e.tags.ATK,health:e.tags.HEALTH,
   damage:e.tags.DAMAGE??null,keywords:Object.fromEntries(['TAUNT','DIVINE_SHIELD','REBORN','WINDFURY','DEATHRATTLE','BATTLECRY','POISONOUS','VENOMOUS']
    .filter(k=>Object.hasOwn(e.tags,k)).map(k=>[k,e.tags[k]]))})):[],
  scope:'observed source-created hand body only; selected components are not mapped to SDK effects'};
}
function consumeCompletion(state,cardFor,record){
 const s=sessions.get(state);if(!sameScope(state,s)||s.delivered)return null;
 const receipt=observe(state,cardFor);if(!receipt?.actualGainConfirmed)return null;
 if(record({type:'heroConstructionObservation',gameId:s.gameId,turn:s.turn,owner:s.owner,
  constructionId:s.constructionId,sourceEntityId:s.sourceEntityId,receipt,trainingLabel:false})===true)s.delivered=true;
 return receipt;
}
function selectionReceipt(state,choice,result,cardFor){
 const observed=observe(state,cardFor),stage=observed?.observedStages.find(c=>c.choiceId===choice.id);
 return {...result,status:stage?.selectionConfirmed?(observed.actualGainConfirmed?'construction-payout-observed':'construction-stage-observed'):result.status,
  actualGainConfirmed:!!stage?.selectionConfirmed&&observed.actualGainConfirmed,
  observedStageOrdinal:stage?.observedStageOrdinal??null,stageCountKnown:false,componentRolesKnown:false,
  additionalCardsKnown:false,...(stage?{construction:observed}:{}),
  ...(stage&&observed.actualGainConfirmed?{arrivalEntityId:observed.arrivals[0].entityId,arrivalZone:'HAND'}:{}),
  scope:'one authoritative component choice; completion needs a separately observed constructed hand entity'};
}
function rankChoices(choices,ctx,brain,state){
 const c=state?.pendingChoice;if(c?.source!==ID||c.gameId!==state.gameId||c.turn!==state.turn
  ||c.playerId!==ctx.playerId||!definition(brain.card(ID))||!choices.length)return null;
 captureScope(state);
 const current=state.parser?.clientBuild===260747 && state.parser.gameType==='GT_BATTLEGROUNDS';
 const parts=current?require('../data/season15-putricide.json').components:{};
 const rows=choices.map((entity,index)=>{
  const card=brain.card(entity?.cardId), part=parts[entity?.cardId];
  return {entity,index,card,component:part && part.dbfId===card?.dbfId?part:null};
 });
 if(rows.some(r=>!c.entityIds.includes(r.entity?.id)||r.card?.type!=='Minion'||r.card.set!=='Battlegrounds'&&!r.component))return null;
 const candidates=rows.map(({entity,index,component})=>({index,cardId:entity.cardId,score:brain.cardValue(entity,ctx),
  componentRole:component?(component.pool===1?'base-body':'stitched-component'):'unmapped',
  ...(component?{roleSource:'season15-sdk-component-pool'}:{}),actualGainConfirmed:false,resourceRealization:null,
  basis:'existing card value of this actual offered component; no finished creation forecast'}));
 const best=candidates.reduce((a,b)=>b.score>a.score?b:a);
 return {index:best.index,candidates,model:'observed-construction-component',actualGainConfirmed:false,
  reason:'比较当前实际构造组件；分阶段选择后，按实际作品属性与新选项重新经营'};
}
module.exports={ID,PRODUCT,definition,sourceParameters,captureStart,captureScope,observe,consumeCompletion,selectionReceipt,rankChoices};
