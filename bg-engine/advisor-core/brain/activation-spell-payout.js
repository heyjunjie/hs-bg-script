'use strict';
const _reqMinionAcquisitionNative = () => require('./minion-acquisition-native');
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
const _reqActivationGemPayout = () => require('./activation-gem-payout');
const _reqHandKnownSpells = () => require('./hand-known-spells');
const _reqGeneratedTavernCast = () => require('./generated-tavern-cast');
const _reqDataEffects = () => require('../data/effects');
const _reqTavernSpellPrimary = () => require('./tavern-spell-primary');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqBoardValue = () => require('./board-value');
// Exact known production, then an observation boundary. No forecast card IDs
// become real hand entities or legal input targets. Primary printed utility is
// conditional; actual generated strengths/callbacks are read after arrival.
const current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),
 activity=require('../data/current-activity'),runtime=require('./spell-runtime-context'),
 {isDeepStrictEqual:equal}=require('node:util');
const sources={
 BG36_346:{dbfId:132917,cost:1,amount:2},BG36_346_G:{dbfId:132918,cost:1,amount:4},
 BG37_Giant_301:{dbfId:136230,cost:0,amount:3,clientBuild:260747},
 BG37_Giant_301_G:{dbfId:136231,cost:0,amount:6,clientBuild:260747},
};
const { handRow, capturePaidUse, captureArrivalInventory } = require('../data/activation-arrival-capture');
const IDS=new Set(Object.keys(sources)),integer=n=>Number.isSafeInteger(n)&&n>=0,
 id=e=>e?.id??e?.entityId,text='<b>发动（{0}）：</b>获取{1}张香蕉果盘。';
const MINION_STAT_TAVERN_SPELLS='minion-stat-tavern-spells';
const TAVERN_SPELL_DISCOVERY='tavern-spell-discovery';
const INVOCATIONS=['BG37_890','BG37_891','BG37_892','BG37_893'];
const supplyNames={'murloc-pair':'鱼人及其复制','spellcraft-spells':'塑造法术',
 [MINION_STAT_TAVERN_SPELLS]:'能使随从获得属性值的酒馆法术'};
const HAND_RESOURCES={BG36_884:{mode:'hand-spell-resource',dbfId:133371,generatedCardId:'EBG_Spell_014',primaryPrinted:{attack:4,health:0},firstUnused:2,quantity:nativeHandQuantity},
 BG37_894:{mode:'hand-spell-list-resource',dbfId:135226,generatedCardId:null,primaryPrinted:null,firstUnused:1,quantity:()=>INVOCATIONS.length},
 BG31_892:{mode:'hand-choice-discovery',dbfId:116221,generatedCardId:null,primaryPrinted:null,firstUnused:1,quantity:()=>1},
 BG28_601:{mode:'hand-random-supply',dbfId:110400,resourceKind:'murloc-pair',generatedCardId:null,primaryPrinted:null,firstUnused:1,quantity:()=>2},
 BG28_606:{mode:'hand-random-supply',dbfId:110406,resourceKind:'spellcraft-spells',generatedCardId:null,primaryPrinted:null,firstUnused:1,quantity:()=>3},
 BG33_319t:{mode:'hand-random-supply',dbfId:122259,resourceKind:MINION_STAT_TAVERN_SPELLS,spellcraft:true,generatedCardId:null,primaryPrinted:null,firstUnused:1,quantity:()=>1},
 BG33_319_Gt:{mode:'hand-random-supply',dbfId:122260,resourceKind:MINION_STAT_TAVERN_SPELLS,spellcraft:true,generatedCardId:null,primaryPrinted:null,firstUnused:1,quantity:()=>2},
 BG28_405t:{mode:'hand-choice-discovery',dbfId:105678,resourceKind:TAVERN_SPELL_DISCOVERY,spellcraft:true,generatedCardId:null,primaryPrinted:null,firstUnused:1,quantity:()=>1},
 BG28_405_Gt:{mode:'hand-choice-discovery',dbfId:105679,resourceKind:TAVERN_SPELL_DISCOVERY,spellcraft:true,generatedCardId:null,primaryPrinted:null,firstUnused:1,quantity:()=>2}},
 isHandResource=e=>Object.values(HAND_RESOURCES).some(c=>c.mode===e?.mode);
let handNativeQuantity;
function handDefinitionBound(cardFor,cardId='BG36_884'){
 const config=HAND_RESOURCES[cardId];
 if(config?.mode==='hand-spell-list-resource'){
  const source=require('../data/season-card-data').seasonCardData(260747),c=source.card(cardId),s=_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[cardId];
  return c?.dbfId===s.dbfId&&c.type===s.type&&c.set===s.set&&c.cost===s.cost&&c.text===s.text
   &&INVOCATIONS.every(id=>_reqTavernSpellPrimary().primaryDefinitionMatches(id,source.card(id)));
 }
 if(config?.mode==='hand-random-supply'||config?.resourceKind===TAVERN_SPELL_DISCOVERY){
  const c=cardFor(cardId),s=_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[cardId],
   kind=config.resourceKind===TAVERN_SPELL_DISCOVERY?TAVERN_SPELL_DISCOVERY:'random-hand-supply';
  return s?.kind===kind&&c?.id===cardId&&c.dbfId===s.dbfId&&c.type===s.type&&c.set===s.set&&c.text===s.text
   &&(!config.spellcraft||c.spellSchool==='SPELLCRAFT'&&c.tags?.SPELL_SCHOOL===10&&c.cost===0)
   &&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??null)===null&&c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]==null);
 }
 if(cardId==='BG31_892'){const c=cardFor(cardId),s=_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[cardId];return c?.id===cardId&&c.dbfId===s.dbfId
  &&c.type===s.type&&c.set===s.set&&c.text===s.text;}
 const c=cardFor('BG36_884');return c?.dbfId===133371&&c.type==='Battleground_spell'&&c.set==='Battlegrounds'&&c.text==='获取3张尖利箭矢。'
  &&_reqTavernSpellPrimary().primaryDefinitionMatches('EBG_Spell_014',cardFor('EBG_Spell_014'));
}
function choiceBothGrant(state,cardFor){
 const choice=state.pendingChoice,scope=require('../bg-choice').ownedRecruitChoiceScope(state,choice);
 if(scope?.sourceCardId!=='BG31_892'||!handDefinitionBound(cardFor,'BG31_892'))return null;
 const source=state.entities.get(scope.sourceEntityId);
 if(source?.cardId!==scope.sourceCardId||source.tags.CONTROLLER!==scope.playerId)return null;
 return {...scope,schema:'discovery-choose-both/v1',offerEntityIds:[...choice.entityIds],
  actualGainConfirmed:false,scope:'conditional-selected-arrival-choose-both'};
}
function nativeHandQuantity(){
 if(handNativeQuantity!=null)return handNativeQuantity;
 const api=require('./sdk-end-turn').sdk(),requests=[],old=api.handInventory.addCardsInHand;
 try{api.handInventory.addCardsInHand=(_hero,_board,ids)=>requests.push(...ids);
  api.mappings.BG36_884.castTavernSpell('BG36_884',{hero:{},board:[],gameState:{}});
 }finally{api.handInventory.addCardsInHand=old;}
 return handNativeQuantity=requests.length&&requests.every(cid=>cid==='EBG_Spell_014')?requests.length:0;
}
function inspectHand(ctx,sourceId,cardFor,cards){
 const source=ctx.hand?.find(e=>id(e)===sourceId),config=HAND_RESOURCES[source?.cardId],context=runtime.stamp(ctx),max=ctx.handMax,
  amount=config?.firstUnused===1?config.quantity():source&&slots.read(source,1).value;
 const invocationSet=config?.mode==='hand-spell-list-resource',clientBuild=ctx.game?.clientBuild??ctx.clientBuild;
 if(invocationSet){
  const season=ctx.mode==='solo'&&require('../data/season-card-data').seasonCardData(clientBuild);
  if(!season)return null;
  const priorCard=cardFor;cardFor=id=>id===source.cardId?season.card(id):priorCard(id);
 }
 if(!context||!config||!handDefinitionBound(cardFor,source.cardId)||!current.visible(source,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})
  ||source.tags.CONTROLLER!==ctx.playerId||!_reqHandKnownSpells().definitionBound(source,{card:cardFor})
  ||config.spellcraft&&require('./spell-trigger-source').spellTriggerSource(source,cardFor)!=='ordinary'
  ||amount!==config.quantity()||!amount||!slots.unused(source,config.firstUnused)||!integer(max)||!max||ctx.hand.length>max||!Number.isFinite(ctx.gold))return null;
 let result=require('./effect-transition').forecastSpellWithBoardTriggers(ctx,{kind:'cast-callbacks-only'},null,cardFor,source,
  {cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor)});
 const casts=result.castCount??1;
 if(config.mode==='hand-random-supply'){
  if(!result.nextState)result={...result,status:'observation-boundary',nextState:{...ctx},events:[],castCount:null,
   forecastScope:'current-source-use-only; callback-suffix-unobserved'};
  const castCount=result.status==='deterministic'?casts:result.castCount??null,
   capacityBound=result.status==='deterministic'&&integer(castCount)&&castCount>0&&!result.spellGeneratedResources?.length
    &&equal((result.nextState.hand||[]).map(handRow),(ctx.hand||[]).map(handRow)),
   requested=integer(castCount)&&castCount>0?amount*castCount:null,arrivals=capacityBound?Math.min(requested,max-ctx.hand.length+1):0;
  const statPool=config.resourceKind===MINION_STAT_TAVERN_SPELLS&&require('../data/pool-view')
   .tavernSpellCandidates({clientBuild:ctx.game?.clientBuild??ctx.clientBuild,mode:ctx.mode??null,minionStats:true});
  return {result,guideSpellExpected:require('./guide-spell-growth').spellExpectation(result,ctx,source,null),expected:{schemaVersion:1,
   mode:config.mode,resourceKind:config.resourceKind,context,sourceEntityId:sourceId,sourceCardId:source.cardId,dbfId:config.dbfId,
   owner:ctx.playerId,cost:0,parameters:{},castCount,count:requested,requested,arrivals,burned:capacityBound?requested-arrivals:null,
   capacityBound,heroCardId:ctx.heroCardId,handMax:max,handBefore:ctx.hand.map(handRow).sort((a,b)=>a.id-b.id),goldBefore:ctx.gold,
   generatedCardId:null,primaryPrinted:null,...(statPool&&{eligibleSpellDefinitions:{poolViewId:statPool.poolViewId,
    knownCount:statPool.cardIds.length,unresolvedCount:statPool.unresolvedDefinitions}}),scope:config.resourceKind===MINION_STAT_TAVERN_SPELLS
    ?'fixed printed quantity and known stat-granting Tavern-spell candidates; remaining membership and actual identity require observation'
    :'fixed printed quantity and typed random supply; actual identity, copy grouping, arrival and merges require observation'}};
 }
 if(result.status!=='deterministic'||!integer(casts)||!casts
  ||invocationSet&&!equal(result.nextState.hand.map(handRow),ctx.hand.map(handRow)))return null;
 const count=amount*casts,arrivals=Math.min(count,max-ctx.hand.length+1),guideSpellExpected=require('./guide-spell-growth').spellExpectation(result,ctx,source,null);
 return {result,guideSpellExpected,expected:{schemaVersion:1,mode:config.mode,context,sourceEntityId:sourceId,sourceCardId:source.cardId,
  ...(config.resourceKind?{resourceKind:config.resourceKind}:{}),
  ...(invocationSet?{clientBuild,eligibleSpellIds:INVOCATIONS}:{}),
  dbfId:config.dbfId,owner:ctx.playerId,cost:0,parameters:config.firstUnused===1?{}:{TAG_SCRIPT_DATA_NUM_1:amount},castCount:casts,count,requested:count,arrivals,burned:count-arrivals,
  handMax:max,handBefore:ctx.hand.map(handRow).sort((a,b)=>a.id-b.id),goldBefore:ctx.gold,generatedCardId:config.generatedCardId,primaryPrinted:config.primaryPrinted,
  scope:config.resourceKind===TAVERN_SPELL_DISCOVERY?'printed Tavern-spell Discover quantity; client offers determine menu count, selections and actual arrivals'
   :invocationSet?'fixed set per observed cast; actual arrivals and capacity order require observation'
   :config.mode==='hand-choice-discovery'?'one actual Choose One discovery per cast with both-effects guarantee; current choices and arrival determine identity/type'
   :'native known quantity and current cast callbacks; source leaves hand before arrivals; actual arrow branches/amounts require observation'}};
}
function handPendingBound(ctx,e,cardFor){const c=HAND_RESOURCES[e?.sourceCardId];return !!c&&e.mode===c.mode&&handDefinitionBound(cardFor,e.sourceCardId)&&e.generatedCardId===c.generatedCardId
 &&equal(runtime.stamp(ctx),e.context)&&ctx.handMax===e.handMax&&ctx.flags?.activated?.[e.sourceEntityId]===true
 &&equal(ctx.flags?.knownSpellPayoutObservationRequired?.expected,e)
 &&equal((ctx.hand||[]).map(handRow).sort((a,b)=>a.id-b.id),e.handBefore.filter(r=>r.id!==e.sourceEntityId));}
function buildHandCandidates({action,entity,ctx,brain,durationMs,prospective=false}){
 if(action.target!=null||(action.targets||[]).length)return [];
 const spellSource=HAND_RESOURCES[entity.cardId]?.spellcraft?'ordinary':'tavern',
  cache=new WeakMap(),bound=node=>{if(!cache.has(node))cache.set(node,inspectHand(node,id(entity),cid=>brain.card(cid),brain.cards));return cache.get(node);},initial=bound(ctx);
 if(!initial&&!prospective)return [];
 const bind=node=>{const r=bound(node);return r?{...action,cardId:entity.cardId,target:null,
  spellSource,knownSpellPayoutExpected:r.expected,
  guideSpellExpected:r.guideSpellExpected,reason:r.expected.resourceKind===TAVERN_SPELL_DISCOVERY?'发现酒馆法术；按客户端选项选择，到账后继续经营'
   :r.expected.mode==='hand-choice-discovery'?'发现一张同时拥有双效果的抉择牌；按真实选项选择，到账后继续经营'
   :r.expected.mode==='hand-random-supply'?`获取随机${supplyNames[r.expected.resourceKind]}；按真实到账重新规划`
   :r.expected.mode==='hand-spell-list-resource'?`施放号令元素；核对实际入手的${r.expected.arrivals}张元素祈咒`
   :`打出武器锻造：当前可入手${r.expected.arrivals}张箭矢；到账后读取真实分支和数值继续经营`}:null;};
 // A current shop source can join a later buy→cast line even if the root
 // hand is full. Bind its capacity and callbacks only at the owned node.
 return [{action:initial?bind(ctx):{...action,cardId:entity.cardId,target:null,spellSource},handEntity:id(entity),cost:0,utility:0,durationMs,terminal:true,modelBoundary:'known-spell-production-requires-source-attributed-arrival',
  validate:node=>!!bound(node),actionForState:bind,apply:(draft,node)=>{const r=bound(node);
   if(!r||!require('./spell-forecast-state').applySpellForecast(draft,r.result,{sourceEntityId:id(entity),prefix:'known-hand-spell-supply',
    allowKnownPrefix:r.expected.mode==='hand-random-supply'}))return false;
   draft.flags={...draft.flags,activated:{...draft.flags?.activated,[id(entity)]:true},knownSpellPayoutObservationRequired:{expected:r.expected}};return true;}}];
}
function definitionBound(cid,cardFor){
 const c=cardFor(cid),spec=sources[cid],s=cardFor('BG28_897');
 const tuple=(row,expected)=>expected.every((v,i)=>{
  const key='TAG_SCRIPT_DATA_NUM_'+(i+1);
  return (row.scriptNums?.[i]??row.tags?.[key]??null)===v
   &&(row.tags?.[key]==null||row.tags[key]===v);
 });
 return !!spec&&c?.id===cid&&c.dbfId===spec.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'&&c.text===text
  &&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===text)&&tuple(c,[spec.cost,spec.amount,null,null,null,null])
  &&s?.id==='BG28_897'&&s.dbfId===105752&&s.type==='Battleground_spell'&&s.set==='Battlegrounds'
  &&s.text==='使一个随从获得+{0}/+{1}。'&&(s.tags?.CARDTEXT==null||s.tags.CARDTEXT===s.text)
  &&tuple(s,[2,2,null,null,null,null]);
}
function costFor(e,ctx,spec){
 if(Object.hasOwn(e?.tags||{},'INTERACTABLE_OBJECT_COST'))return current.currentTag(e,'INTERACTABLE_OBJECT_COST')&&integer(e.tags.INTERACTABLE_OBJECT_COST)?e.tags.INTERACTABLE_OBJECT_COST:null;
 const cost=slots.read(e,1).value;
 if(integer(cost))return cost;
 // The client can omit the printed zero cost. A live Activate option with
 // zero gold binds that price independently of the unit's former shop cost.
 return spec?.cost===0&&ctx?.gold===0&&ctx.legal?.some(a=>a.kind==='activate'&&a.entityId===id(e)&&a.cardId===e.cardId)?0:null;
}
function inspect(ctx,source,cardFor){
 const fail=reason=>({status:'observation-boundary',reason}),t=source?.tags||{},cid=source?.cardId,context=runtime.stamp(ctx),spec=sources[cid],
  amount=source&&slots.read(source,2).value,baseCost=source&&slots.read(source,1).value,cost=costFor(source,ctx,spec);
 if(!definitionBound(cid,cardFor)||spec.clientBuild&&(ctx.mode!=='solo'
  ||(ctx.clientBuild??ctx.game?.clientBuild)!==spec.clientBuild))return fail('known-spell-production-definition-unbound');
 if(!context||!current.visible(source)||!integer(id(source))||!id(source)||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false||t.EXHAUSTED===1
  ||!integer(amount)||!amount||!integer(baseCost)&&!spec.clientBuild||!integer(cost)||!Number.isFinite(ctx.gold)||ctx.gold<cost
  ||!slots.unused(source,3)
  ||t.CARDTEXT!=null&&(!current.currentTag(source,'CARDTEXT')||![text,text.replace('{0}',String(baseCost??spec.cost)).replace('{1}',String(amount))].includes(t.CARDTEXT)))
  return fail('known-spell-production-current-source-unbound');
 const hand=ctx.hand||[],max=ctx.handMax;
 if(!integer(max)||!max||hand.length>max||new Set(hand.map(id)).size!==hand.length
  ||hand.some(e=>!integer(id(e))||!id(e)||!e.cardId||e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND'))
  return fail('known-spell-production-capacity-unbound');
 const arrivals=Math.min(amount,max-hand.length);
 const payment=_reqResourcePaymentJoin().planPrimary(ctx,cost,{kind:'known-spell',entityId:id(source),cardId:cid,count:arrivals},cardFor);
 if(payment.status!=='bound')return fail('known-spell-payment-capacity-order-unobserved');
 return {status:'known',expected:{schemaVersion:1,context,sourceEntityId:id(source),sourceCardId:cid,
  dbfId:spec.dbfId,owner:ctx.playerId,cost,count:amount,arrivals,burned:amount-arrivals,
  ...(spec.clientBuild?{clientBuild:spec.clientBuild}:{}),
  parameters:{TAG_SCRIPT_DATA_NUM_1:baseCost,TAG_SCRIPT_DATA_NUM_2:amount},handMax:max,
  ...(payment.join.variablePrimaryCount?{paymentCapacityDependent:true}:{}),
  handBefore:hand.map(handRow).sort((a,b)=>a.id-b.id),generatedCardId:'BG28_897',primaryPrinted:{attack:2,health:2},
  scope:'known-identity-and-current-quantity; current-generated-strength-and-callbacks-require-observation'}};
}
function bindCandidate(candidate,ctx,brain){
 const cardFor=id=>brain.card(id),expectedFor=node=>{
  const source=(node.board||[]).find(e=>id(e)===candidate.action.entityId&&e.cardId===candidate.action.cardId),r=inspect({...node,legal:ctx.legal},source,cardFor);
  return r.status==='known'?r.expected:null;
 },expected=expectedFor(ctx);if(!expected)return null;
 const actionFor=node=>{const e=expectedFor(node);return e?{...candidate.action,target:null,
  activation:{kind:'generate-known-spells',cost:e.cost,amount:e.count,spellCardId:e.generatedCardId},knownSpellPayoutExpected:e}:null;};
 return {...candidate,action:actionFor(ctx),cost:expected.cost,utility:0,terminal:true,
  modelBoundary:'known-spell-production-requires-source-attributed-arrival',actionForState:actionFor,
  validate:node=>!node.flags?.activated?.[candidate.action.entityId]&&!!expectedFor(node),
  apply:(draft,node)=>{const e=expectedFor(node);if(!e||node.flags?.activated?.[e.sourceEntityId])return false;
   draft.flags={...draft.flags,activated:{...(draft.flags?.activated||{}),[e.sourceEntityId]:true},knownSpellPayoutObservationRequired:{expected:e}};return true;}};
}
function buildCandidates({action,ctx,brain,durationMs}){
 const source=ctx.board?.find(e=>id(e)===action.entityId),r=inspect(ctx,source,cid=>brain.card(cid));
 if(r.status!=='known')return [];
 const candidate=bindCandidate({action:{...action,cardId:source.cardId,target:null},cost:r.expected.cost,durationMs},ctx,brain);
 return candidate?[candidate]:[];
}
function fromState(state,cardFor){
 const ctx=runtime.fromState(state,cardFor);if(!ctx)return null;
 ctx.handMax=state.entities.get(state.humanPlayer?.()?.entityId)?.tags.MAXHANDSIZE??state.snapshot?.()?.capacityRules?.handMax??null;return ctx;
}
function currentActivationOptions(state,cardFor){
 return require('../actions').legalActions(state,state.parser.options,{cardFor});
}
function validateAction(state,action,cardFor,cards){
 if(action.kind==='play'&&isHandResource(action.knownSpellPayoutExpected)){
  const ctx=fromState(state,cardFor),r=ctx&&inspectHand(ctx,action.entityId,cardFor,cards);
  return !!r&&action.target==null&&equal(r.expected,action.knownSpellPayoutExpected)&&equal(r.guideSpellExpected,action.guideSpellExpected);
 }
 if(action.kind!=='activate'||!IDS.has(action.cardId)||!action.knownSpellPayoutExpected)return false;
 const ctx=fromState(state,cardFor);if(!ctx)return false;
 ctx.legal=currentActivationOptions(state,cardFor);
 const r=inspect(ctx,ctx.board.find(e=>id(e)===action.entityId),cardFor);
 return r.status==='known'&&equal(r.expected,action.knownSpellPayoutExpected)&&action.activation?.kind==='generate-known-spells'
  &&action.activation.cost===r.expected.cost&&action.activation.amount===r.expected.count&&action.activation.spellCardId===r.expected.generatedCardId;
}
function captureDiscardPowerInventory(state,action,rows){
 const owner=state.humanPlayer()?.playerId,ledger=state.parser?.lifeResourceLedger?.();
 if(!ledger)return null;
 const settled=ledger.identityFrames.filter(f=>f.entityId===action.entityId&&f.cardId===action.cardId
  &&f.owner===owner&&f.type==='POWER'&&f.targetId===action.target&&f.channel==='PowerTaskList'
  &&f.completed&&f.completedAtSource?.channel==='PowerTaskList');
 const actor=state.entities.get(action.entityId),button=actor?.tagSources?.INTERACTABLE_OBJECT;
 return {...captureArrivalInventory(state,rows),context:runtime.observedStamp(state),
  streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
  activation:require('../data/activated-effects').activationRuntime(actor),
  interactable:button?.channel==='PowerTaskList'&&current.currentTag(actor,'INTERACTABLE_OBJECT')
   ?{value:actor.tags.INTERACTABLE_OBJECT,line:button.line}:null,
  targetMoves:structuredClone(state.entities.get(action.target)?.zoneTransitions??[]),
  settled:settled.map(f=>({frameId:f.frameId,line:f.line,endLine:f.completedAtSource.line}))};
}
function closedDiscardPower(before,after){
 if(!before||!after||before.lost||after.lost||before.streamId!==after.streamId||before.epoch!==after.epoch
  ||!equal(before.context,after.context))return null;
 const frames=after.settled.filter(frame=>frame.line>before.watermark&&frame.endLine<=after.watermark);
 return frames.length===1?frames[0]:null;
}
function discardPowerOwnsArrival(root,row){
 return row.zoneTransitions?.some(event=>event.to==='HAND'&&event.channel==='PowerTaskList'
  &&event.line>=root.line&&event.line<=root.endLine&&event.causes?.some(cause=>cause.frameId===root.frameId));
}
function verifyDiscardSpell(action,before,after,quantity){
 const p=before.discardSpellInventory,q=after.discardSpellInventory,a=before.entity,b=after.entity,
  target=before.targetEntity,discarded=after.targetEntity,owner=p?.context?.playerId,
  activation=action.activation??p?.activation,cost=activation?.cost;
 const root=closedDiscardPower(p,q);
 if(!root||!integer(p.handMax)||q.handMax!==p.handMax||!integer(cost)||after.gold!==before.gold-cost
  ||activation?.amount!==quantity||a?.id!==action.entityId||a.cardId!==action.cardId
  ||a.controller!==owner||a.zone!=='PLAY'||b?.id!==a.id||b.cardId!==a.cardId||b.controller!==owner||b.zone!=='PLAY'
  ||target?.id!==action.target||target.controller!==owner||target.zone!=='HAND'||discarded?.id!==target.id
  ||discarded.cardId!==target.cardId||discarded.controller!==owner||!['GRAVEYARD','REMOVEDFROMGAME','SETASIDE'].includes(discarded.zone))return false;
 const existing=new Set(p.existingIds),arrivals=require('./resource-growth').primaryDiscardArrivalCount(action,before,after,
  Math.min(quantity,Math.max(0,p.handMax-p.hand.length+1)));
 if(arrivals===null)return false;
 const sourceArrivals=after.handCards.filter(row=>!existing.has(row.id)&&row.creator===a.id);
 const handCards=after.handCards.filter(row=>existing.has(row.id)||row.creator===a.id);
 const verified=verifyArrivals({owner,sourceEntityId:a.id,arrivals,handBefore:p.hand.map(handRow).sort((x,y)=>x.id-y.id)},
  p,q,before,{...after,handCards},{removedEntityId:target.id,
   acceptCard:row=>['SPELL','BATTLEGROUND_SPELL'].includes(row.cardType)
    &&_modDataCardCatalog.records[row.cardId]?.printed.rawTags.IS_BACON_POOL_SPELL===1,
   acceptCreator:(row,raw)=>row.creator===a.id&&discardPowerOwnsArrival(root,raw)});
 if(verified)action.discardSpellPayoutReceipt={sourceEntityId:a.id,discardedEntityId:target.id,requested:quantity,
  arrivals:sourceArrivals.map(({id,cardId})=>({entityId:id,cardId})),unreceived:quantity-arrivals,actualGainConfirmed:arrivals>0};
 return verified;
}
function capture(state,action,cardFor,cards){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw);
 const spec=sources[action.cardId],versionBound=!spec?.clientBuild
  ||state.parser?.clientBuild===spec.clientBuild&&require('../data/activated-effects').season15ActivationGame(state);
 const zero=action.knownSpellPayoutExpected?.arrivals===0&&!action.knownSpellPayoutExpected.paymentCapacityDependent,
  paidUse=zero?capturePaidUse(state,action):null;
 const hand=isHandResource(action.knownSpellPayoutExpected),ctx=hand&&fromState(state,cardFor),random=action.knownSpellPayoutExpected?.mode==='hand-random-supply',
  inventory=captureArrivalInventory(state),resourceKind=HAND_RESOURCES[action.cardId]?.resourceKind;
 const observedCost=hand?0:costFor(source);
 const sourceCost=observedCost??(spec?.cost===0?costFor(source,{gold:state.snapshot()?.me?.gold,
  legal:currentActivationOptions(state,cardFor)},spec):null);
 if(random){
  inventory.hand=inventory.hand.map(row=>({...row,supplyEligible:randomSupplyEligible(row.cardId,resourceKind,cardFor)}));
  inventory.handUse=_reqHandKnownSpells().captureHandUse(state,action,cardFor);
  inventory.paidUse=capturePaidUse(state,action);
  inventory.castFrames=require('../life-resource-events').captureIdentityFrames(state,[]);
  inventory.generatedAcquisition=require('./triple-reward').captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId});
  inventory.generatedAcquisition.rows=inventory.generatedAcquisition.rows.map(row=>({...row,supplyEligible:randomSupplyEligible(row.cardId,resourceKind,cardFor)}));
 }
 return {definitionBound:typeof cardFor==='function'&&(hand?handDefinitionBound(cardFor,action.cardId):versionBound&&definitionBound(action.cardId,cardFor)),cost:sourceCost,activity:source?activity.capture(source):null,
  ...(hand?{context:ctx&&runtime.stamp(ctx),expected:ctx&&inspectHand(ctx,action.entityId,cardFor,cards)?.expected}:{}),
  ...(paidUse?{paidUse}:{}),
  ...inventory};
}
function verify(action,before,after){
 if(action.knownSpellPayoutExpected?.mode==='hand-random-supply')return verifyRandomHandSupply(action,before,after);
 if(action.knownSpellPayoutExpected?.resourceKind===TAVERN_SPELL_DISCOVERY){
  const e=action.knownSpellPayoutExpected,receipt=action.choiceSpellDiscoveryReceipt;
  return HAND_RESOURCES[action.cardId]?.resourceKind===TAVERN_SPELL_DISCOVERY
   &&equal(e,before?.knownSpellPayoutProof?.expected)
   &&(receipt?.choiceOpeningConfirmed===true||receipt?.actualGainConfirmed===true);
 }
 if(isHandResource(action.knownSpellPayoutExpected)){
  const e=action.knownSpellPayoutExpected,p=before?.knownSpellPayoutProof,q=after?.knownSpellPayoutProof,a=before?.entity,b=after?.entity,config=HAND_RESOURCES[action.cardId],
   seen=new Map(),
   acceptCard=config?.mode==='hand-choice-discovery'?(row,raw)=>{
    const c=_modDataCardCatalog.records[row.cardId];return ['MINION','SPELL','BATTLEGROUND_SPELL'].includes(row.cardType)
     &&c?.printed.set==='BATTLEGROUNDS'&&c.printed.rawTags.CHOOSE_ONE===1&&raw.tags.CHOOSE_ONE===1&&raw.tags.CHOOSE_BOTH===1
     &&current.currentTag(raw,'CHOOSE_ONE')&&current.currentTag(raw,'CHOOSE_BOTH');
   }:config?.mode==='hand-spell-list-resource'?row=>{
    const count=(seen.get(row.cardId)??0)+1;
    seen.set(row.cardId,count);
    return INVOCATIONS.includes(row.cardId)&&['SPELL','BATTLEGROUND_SPELL'].includes(row.cardType)&&count<=e.castCount;
   }:null;
  return !!config&&action.kind==='play'&&action.entityId===e.sourceEntityId&&action.target==null&&equal(e,p?.expected)
   &&(config.mode!=='hand-choice-discovery'||action.choiceSpellDiscoveryReceipt?.actualGainConfirmed===true)
   &&p.definitionBound&&q?.definitionBound&&equal(e.context,p.context)&&equal(e.context,q.context)&&runtime.receiptMatches(e.context,before,after,{required:true})
   &&a?.id===e.sourceEntityId&&a.cardId===e.sourceCardId&&a.controller===e.owner&&a.zone==='HAND'&&['SPELL','BATTLEGROUND_SPELL'].includes(a.cardType)
   &&(!b||b.cardId===a.cardId&&b.controller===e.owner&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(b.zone))
   &&(config.firstUnused===1||slots.captured(a,1)===e.parameters.TAG_SCRIPT_DATA_NUM_1)&&before.gold===e.goldBefore&&after.gold===before.gold
   &&p.handMax===e.handMax&&q.handMax===e.handMax&&q.watermark>p.watermark&&verifyArrivals(e,p,q,before,after,{removedEntityId:e.sourceEntityId,acceptCard});
 }
 action=_reqResourcePaymentJoin().resolve(action,before,after);if(!action)return false;
 const joined=_reqResourcePaymentJoin().views(action,before,after,'primary');if(!joined)return false;
 ({before,after}=joined);
 const e=action.knownSpellPayoutExpected,a=before?.entity,b=after?.entity,p=before?.knownSpellPayoutProof,q=after?.knownSpellPayoutProof;
 if(action.kind!=='activate'||!IDS.has(action.cardId)||e?.schemaVersion!==1||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||e.dbfId!==sources[action.cardId].dbfId||e.clientBuild!==sources[action.cardId].clientBuild||e.generatedCardId!=='BG28_897'
  ||!integer(e.count)||!e.count||!integer(e.arrivals)||!e.arrivals&&!e.paymentCapacityDependent&&e.handBefore.length!==e.handMax||!integer(e.burned)||e.arrivals+e.burned!==e.count
  ||!e.paymentCapacityDependent&&e.arrivals!==Math.min(e.count,e.handMax-e.handBefore.length)||!integer(e.cost)
  ||!runtime.receiptMatches(e.context,before,after,{required:true})||p?.handMax!==e.handMax||q?.handMax!==e.handMax||p.cost!==e.cost
  ||!p.definitionBound||!q.definitionBound||!integer(p.watermark)||!integer(q.watermark)||q.watermark<p.watermark
  ||!a||!b||[a,b].some(x=>x.id!==e.sourceEntityId||x.cardId!==e.sourceCardId||x.controller!==e.owner||x.zone!=='PLAY'||x.cardType!=='MINION')
  ||activity.captured({...a,ballerActivity:p.activity})?.silenced!==false||activity.captured({...a,ballerActivity:p.activity})?.dormant!==false
  ||[1,2].some(n=>slots.captured(a,n)!==e.parameters['TAG_SCRIPT_DATA_NUM_'+n])
  ||action.activation?.kind!=='generate-known-spells'||action.activation.cost!==e.cost||action.activation.amount!==e.count||action.activation.spellCardId!==e.generatedCardId
  ||!Number.isFinite(before.gold)||!Number.isFinite(after.gold)||after.gold!==before.gold-e.cost)return false;
 // Without a birth there is no CREATOR proof. A full-hand paid use instead
 // requires a fresh resource debit inside this exact source's applied POWER
 // block, which must have ended before the observed settlement.
 if(e.arrivals===0&&!e.paymentCapacityDependent&&!zeroArrivalPaid(e,p,q))return false;
 const removedEntityId=action.spendChestExpected?.paymentJoin?.scope==='known-primary'
  ?_reqResourcePaymentJoin().openedId(action):null;
 return verifyArrivals(e,p,q,before,after,{removedEntityId});
}
function randomSupplyEligible(cardId,kind,cardFor){
 const c=cardFor(cardId),f=_modDataCardCatalog.records[cardId];
 if(!f||c?.id!==cardId||c.dbfId!==f.identity.dbfId||c.set!=='Battlegrounds'||c.text!==(f.printed.templateText??f.printed.text))return false;
 if(kind===MINION_STAT_TAVERN_SPELLS)return c.type==='Battleground_spell'&&f.printed.type==='BATTLEGROUND_SPELL'
  &&c.spellSchool==='TAVERN'&&c.tags?.SPELL_SCHOOL===9&&f.printed.rawTags.SPELL_SCHOOL===9
  &&require('../data/pool-view').tavernSpellMinionStatType(cardId)==='known-minion-stat-effect';
 return kind==='murloc-pair'?c.type==='Minion'&&f.identity.form!=='golden'&&equal(c.races||[],f.printed.races||[])&&(c.races||[]).some(r=>['MURLOC','ALL'].includes(r))
  :kind==='spellcraft-spells'&&c.type==='Spell'&&f.printed.type==='SPELL'&&c.spellSchool==='SPELLCRAFT'
   &&c.tags?.SPELL_SCHOOL===10&&f.printed.rawTags.SPELL_SCHOOL===10;
}
function verifyRandomHandSupply(action,before,after){
 const e=action.knownSpellPayoutExpected,p=before?.knownSpellPayoutProof,q=after?.knownSpellPayoutProof,config=HAND_RESOURCES[action.cardId],
  receipt={status:'unobserved',sourceUseConfirmed:false,arrivalsConfirmed:false,copyBindingConfirmed:false,fullPayoutConfirmed:false,
   actualGainConfirmed:false,arrivals:[],resourceKind:e.resourceKind,requested:e.requested,scope:'actual source use and separately observed typed random arrivals'};
 action.randomHandSupplyReceipt=receipt;
 if(config?.mode!=='hand-random-supply'||action.kind!=='play'||action.target!=null||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||e.resourceKind!==config.resourceKind||!p?.definitionBound||!q?.definitionBound||!equal(p.expected,e)
  ||!runtime.receiptMatches(e.context,before,after,{required:true})||p.handMax!==e.handMax||q.handMax!==e.handMax
  ||!_reqHandKnownSpells().verifyHandUse(action,e,p.handUse,q.handUse,before,after))return false;
 const mark=p.castFrames?.watermark,closed=(q.castFrames?.frames||[]).filter(f=>f.frameId>mark?.frameSequence
  &&['PLAY','POWER'].includes(f.type)&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===e.owner
  &&f.channel==='PowerTaskList'&&f.line>p.watermark&&f.completed===true
  &&f.completedAtSource?.channel==='PowerTaskList'&&f.completedAtSource.line<=q.watermark);
 if(!closed.length)return false;
 Object.assign(receipt,{status:'confirmed-input-prefix',sourceUseConfirmed:true,reason:'typed-random-arrivals-unobserved'});
 const arrivalFor=row=>row?.zoneTransitions?.flatMap(z=>z.to==='HAND'&&z.channel==='PowerTaskList'&&z.line>p.watermark&&z.line<=q.watermark
  ?(z.causes||[]).filter(f=>closed.some(root=>root.frameId===f.frameId)&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId
    &&f.owner===e.owner&&f.channel==='PowerTaskList'&&f.line<=z.line).map(f=>({frameId:f.frameId,arrivalLine:z.line})):[]).at(-1),
  acceptCard=(row,raw)=>raw?.supplyEligible===true&&(e.resourceKind==='murloc-pair'?row.cardType==='MINION'
   &&['ATK','HEALTH'].every(k=>current.currentTag(raw,k)):row.cardType==='SPELL'
    ||e.resourceKind===MINION_STAT_TAVERN_SPELLS&&row.cardType==='BATTLEGROUND_SPELL'),
  acceptCreator=(row,raw)=>row.creator===e.sourceEntityId&&!!arrivalFor(raw),
  sourceRows=e.resourceKind==='murloc-pair'?q.generatedAcquisition?.rows||[]:q.hand||[],
  oldIds=new Set(p.existingIds),incoming=sourceRows.flatMap(raw=>{
   if(oldIds.has(id(raw))||raw.tags?.CREATOR!==e.sourceEntityId||raw.tags.CONTROLLER!==e.owner||!acceptCard(handRow(raw),raw)
    ||raw.tagSnapshot?.complete!==true||raw.tagSnapshot.channel!=='PowerTaskList'||raw.tagSnapshot.line<=p.watermark
    ||!['CONTROLLER','CARDTYPE','CREATOR'].every(k=>current.currentTag(raw,k)&&raw.tagSources?.[k]?.channel==='PowerTaskList'
     &&raw.tagSources[k].line>p.watermark&&raw.tagSources[k].line<=q.watermark))return [];
   const entry=arrivalFor(raw);
   return entry?[{entityId:id(raw),cardId:raw.cardId,...entry}]:[];
  });
 receipt.arrivals=incoming.map(({entityId,cardId,frameId})=>({entityId,cardId,frameId}));
 receipt.actualGainConfirmed=incoming.length>0;
 if(!e.capacityBound){receipt.reason='callback-capacity-or-cast-count-unresolved';return true;}
 const options={removedEntityId:e.sourceEntityId,acceptCard,acceptCreator},plain=verifyArrivals(e,p,q,before,after,options),
  merged=!plain&&e.resourceKind==='murloc-pair'?require('./triple-reward').verifyGeneratedAcquisition(e,p,q,before,after,
   {removedEntityId:e.sourceEntityId,creatorIds:[e.sourceEntityId],acceptCard,selectedArrivals:incoming}):null,
  arrivalsConfirmed=(plain||merged?.confirmed===true)&&incoming.length===(merged?.confirmed?merged.generatedCount:e.arrivals);
 receipt.arrivalsConfirmed=arrivalsConfirmed;
 const groups=new Map();for(const row of incoming){if(!groups.has(row.frameId))groups.set(row.frameId,[]);groups.get(row.frameId).push(row);}
 const quantity=config.quantity(),ordered=[...groups].sort(([a],[b])=>a-b).map(([,rows])=>rows),
  groupBound=ordered.length===Math.ceil(incoming.length/quantity)&&ordered.length<=e.castCount
   &&ordered.every((rows,i)=>rows.length===Math.min(quantity,incoming.length-i*quantity)),
  isPair=e.resourceKind==='murloc-pair',
  matchingCopies=!isPair||ordered.every(rows=>rows.every(row=>row.cardId===rows[0].cardId));
 receipt.copyBindingConfirmed=!isPair||groupBound&&matchingCopies&&incoming.length===e.requested;
 if(!arrivalsConfirmed||!groupBound||!matchingCopies){
  receipt.reason=!arrivalsConfirmed?'complete-source-arrival-or-merge-unobserved'
   :!groupBound?'per-cast-arrival-count-unobserved':'per-cast-murloc-copy-binding-unobserved';
  return true;
 }
 if(merged?.confirmed)action.generatedAcquisitionReceipt={...merged,status:'confirmed'};
 Object.assign(receipt,{status:'confirmed',fullPayoutConfirmed:true,reason:null,burned:merged?.confirmed?merged.burned:e.burned});
 return true;
}
function zeroArrivalPaid(e,p,q){
 const a=p.paidUse,b=q.paidUse;
 if(!a||!b||a.lost||b.lost||e.cost<=0||a.mark.streamId!==b.mark.streamId||a.mark.epoch!==b.mark.epoch
  ||a.playerEntityId!==b.playerEntityId||b.mark.sequence<a.mark.sequence)return false;
 const rows=b.payments.filter(r=>r.sequence>a.mark.sequence&&r.sequence<=b.mark.sequence
  &&r.entityId===a.playerEntityId&&r.owner===e.owner&&r.channel==='PowerTaskList'&&r.line>p.watermark&&r.line<=q.watermark);
 if(rows.length!==1||!integer(rows[0].prev)||!integer(rows[0].value)||rows[0].value-rows[0].prev!==e.cost)return false;
 const frame=rows[0].causes?.at(-1);
 return frame?.type==='POWER'&&frame.entityId===e.sourceEntityId&&frame.cardId===e.sourceCardId&&frame.owner===e.owner
  &&frame.channel==='PowerTaskList'&&frame.line>p.watermark&&frame.line<=rows[0].line&&!b.openFrameIds.includes(frame.frameId);
}
// Shared by known spell production and an explicitly bound resource Battlecry.
// The primary effect's entity owns CREATOR, even when another minion replays it.
function verifyArrivals(e,p,q,before,after,{acceptCard=null,acceptCreator=null,creatorIds=[e.generationSourceEntityId??e.sourceEntityId],removedEntityId=null}={}){
 const rows=s=>(s.handCards||[]).map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone})).sort((a,b)=>a.id-b.id);
 if(!equal(rows(before),e.handBefore))return false;
 const old=new Set(e.handBefore.map(r=>r.id)),survivors=e.handBefore.filter(r=>r.id!==removedEntityId),
  afterRows=rows(after),added=(after.handCards||[]).filter(r=>!old.has(r.id));
 if(afterRows.length!==survivors.length+e.arrivals||survivors.some(r=>!equal(afterRows.find(x=>x.id===r.id),r))
  ||added.length!==e.arrivals||new Set(added.map(id)).size!==added.length)return false;
 return added.every(r=>{
  const row=q.hand.find(x=>id(x)===r.id),snap=row?.tagSnapshot;
  const accepted=acceptCard?acceptCard(r,row):r.cardId===e.generatedCardId&&['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType);
  return integer(r.id)&&r.id>0&&accepted&&r.controller===e.owner&&r.zone==='HAND'&&(acceptCreator?acceptCreator(r,row):creatorIds.includes(r.creator))
   &&!p.existingIds.includes(r.id)&&snap?.complete===true&&snap.channel==='PowerTaskList'&&snap.line>p.watermark&&!Object.hasOwn(snap,'hiddenAt')
   &&['CONTROLLER','ZONE','CARDTYPE','CREATOR'].every(k=>current.currentTag(row,k)&&row.tagSources?.[k]?.channel==='PowerTaskList'
    &&row.tagSources[k].line>p.watermark&&row.tagSources[k].line<=q.watermark);
 });
}
function mysticEssenceBinding(entity,owner,cardFor){
 const {MYSTIC_ESSENCE}=require('../engine/adapters/engine-hand-arrival-adapter');
 if(!entity?.enchantments?.some(mark=>mark.cardId===MYSTIC_ESSENCE))return null;
 const gift=require('./spell-siphon').copyableNonCastGift(entity,owner,cardFor,MYSTIC_ESSENCE);
 return gift?{entityId:gift.entityId,cardId:gift.cardId,attachment:gift.attachment}:null;
}
function mysticEssenceArrivals({priorInventory:p,nextInventory:q,sources,frames,owner,rootFrameId,before,after}){
 if(!sources.length||!p||!q)return [];
 const sourceById=new Map(sources.map(source=>[source.entityId,source])),
  frameById=new Map(frames.filter(f=>f.completed&&f.type==='TRIGGER'&&f.triggerKeyword==='DEATHRATTLE'
   &&Number.isInteger(f.effectIndex)&&f.effectIndex>=0&&f.channel==='PowerTaskList'
   &&f.owner===owner&&sourceById.get(f.entityId)?.cardId===f.cardId
   &&f.parents.some(parent=>parent.frameId===rootFrameId)).map(f=>[f.frameId,f])),
  catalog=_modDataCardCatalog.records,
  prior=p.hand.map(handRow).sort((x,y)=>x.id-y.id),old=new Set(prior.map(row=>row.id)),
  found=q.hand.flatMap(row=>{
   if(old.has(row.id)||catalog[row.cardId]?.printed.rawTags.IS_BACON_POOL_SPELL!==1)return [];
   const birth=row.zoneTransitions?.find(z=>z.initial&&z.to==='HAND'&&z.cardId===row.cardId&&z.channel==='PowerTaskList'
    &&z.line>p.watermark&&z.causes?.some(c=>c.frameId===rootFrameId));
   const frame=birth?.causes.map(c=>frameById.get(c.frameId)).findLast(f=>f?.entityId===row.tags.CREATOR
    &&birth.line<=f.completedAtSource.line);
   return frame?[{entityId:row.id,cardId:row.cardId,sourceEntityId:frame.entityId,
    attachment:sourceById.get(frame.entityId).attachment,triggerFrameId:frame.frameId}]:[];
  }),
  unique=found.filter(row=>found.filter(other=>other.triggerFrameId===row.triggerFrameId).length===1),
  byId=new Map(unique.map(row=>[row.entityId,row]));
 // Verify these attributed additions independently of the spent input and
 // other producers' arrivals. Their own receipts check those changes.
 return verifyArrivals({handBefore:prior,arrivals:unique.length,owner},p,q,before,
  {handCards:[...before.handCards,...after.handCards.filter(row=>byId.has(row.id))]},
  {acceptCard:row=>byId.get(row.id)?.cardId===row.cardId,
   acceptCreator:(row,raw)=>byId.get(row.id)?.sourceEntityId===raw.tags.CREATOR})?unique:[];
}
function producedPrimary(ctx,cardId,printed,cardFor){
 const globalInfo=_reqGeneratedTavernCast().tavernQuality(ctx).values;
 const pair=require('./sdk-end-turn').sdk(ctx).utils.withTavernSpellStatBuff({globalInfo},printed.attack,printed.health,{getCard:cardFor},cardId);
 // Arrow's health axis is selected by its actual text-builder branch. Its
 // always-present attack can use known quality before that branch arrives.
 return cardId==='BG28_503'?{attack:0,health:pair.health}
  :cardId==='EBG_Spell_014'?{attack:pair.attack,health:0}
  :cardId==='BG32_337'?require('./keyword-stew').effect(pair,ctx.board):pair;
}
function printedResourceUse(ctx,cardId,count,baseline,cardFor){
 if(!['BG28_168','BG36_301t','BG28_888','BG36_371'].includes(cardId)
  ||!Number.isFinite(baseline?.tempo)||!_reqTavernSpellPrimary().primaryDefinitionMatches(cardId,cardFor(cardId)))return null;
 const card=cardFor(cardId),strength=producedPrimary(ctx,cardId,{attack:card.scriptNums[0],health:card.scriptNums[1]},cardFor),
  primary=_reqActivationGemPayout(),asset=n=>_reqMinionAcquisitionNative().unnamedAssetValue(n),
  options={targeted:false,cardFor,inputAction:{kind:'play',target:null}};
 if(cardId==='BG28_168'||cardId==='BG36_301t')return primary.primaryUseEstimate(ctx,count,strength,baseline,
  {...options,targetSets:[ctx.board.map(id)]});
 if(cardId==='BG28_888'){
  const rows=require('./tribal-primary-spells').recipients(ctx,cardFor),selection=rows&&require('../data/tribal-selection').representativeSets(rows);
  if(!selection?.sets.length)return null;
  if(selection.sets.length===1)return {...primary.primaryUseEstimate(ctx,count,strength,baseline,
   {...options,targetSets:selection.sets}),selectionMode:'exact-visible-set'};
  // Future Tea recipients are not chosen by this planner. Compare every
  // possible first use, then retain the other cards without fixing later draws.
  const references=count?selection.sets.map(set=>primary.primaryUseEstimate(ctx,1,strength,baseline,
   {...options,targetSets:[set]})):[],value=references.length?Math.min(...references.map(r=>r.currentUseValue)):0;
  return {value:value>0?value+asset(count-1):0,selectionMode:'unobserved-subset',recipientSets:selection.sets,
   modeledCards:value>0?1:0,retainedCount:value>0?count-1:count,actualGainConfirmed:false,
   scope:'minimum first-use primary across current recipient sets; remaining resources retained, no recipient probabilities'};
 }
 const deity=require('./deity-state');if(!deity.deityReady(ctx.deity)||ctx.deity.playerId!==ctx.playerId)return null;
 const budget=require('./decision-budget').resourcePlayBudget(ctx,{inputAction:options.inputAction}),
  usable=budget.known?Math.min(count,budget.physicalPlays):count,boardValue=_reqBoardValue(),
  before=baseline.tempo+boardValue.deityAssetValue(ctx.board,ctx);
 let projected=ctx,modeledCards=0;
 for(;modeledCards<usable;modeledCards++){
  const result=deity.forecastPrimary(projected,{entityId:`conditional-resource:${cardId}`,cardId,
   effectKind:'stats-deity',...strength},cardFor,ctx.cards??ctx.brain?.cards);
  if(result.status!=='deterministic')break;projected=result.nextState;
 }
 const valued={...ctx,...projected},value=boardValue.evaluateBoardTempo(projected.board,valued)+boardValue.deityAssetValue(projected.board,valued)-before;
 return {value:Math.max(0,value)*.5+asset(count-modeledCards),modeledCards,retainedCount:count-modeledCards,
  deityBefore:[ctx.deity.attack,ctx.deity.health],deityAfter:[projected.deity.attack,projected.deity.health],
  boardEntityIds:projected.board.map(id),actualGainConfirmed:false,
  scope:'existing deity primary and original tempo/deity asset owners; no awakening, discard repeat or cast callbacks'};
}
function primaryInventoryHand(ctx,expected){
 const projection=expected?.mode==='resource-battlecry-play'&&ctx.flags?.playedMinionResourceProjection;
 if(!projection)return ctx.hand||[];
 const allocation=projection.allocation,old=new Set(expected.handBefore.map(r=>r.id)),
  sources=new Set(allocation?allocation.playedResourceArrivals.filter(r=>r.count>0).map(r=>r.entityId):projection.sourceIds);
 // Another allocated component remains an occupied slot and an anonymous
 // asset in ctx. Only this primary's pre-arrival inventory binding excludes it.
 return (ctx.hand||[]).filter(row=>old.has(id(row))||!require('./played-minion-resource').isProjectedReward(row,sources));
}
function potential(ctx,baseline,{gemResources}={}){
 const e=ctx.pendingKnownSpellPayout?.expected??ctx.flags?.knownSpellPayoutObservationRequired?.expected,none={count:0,total:0};
 // Physical Auto-Accelerator already has a magnetic-quality-aware hand quote.
 if(e?.mode==='resource-battlecry-play'&&e.selection?.kind==='magnetic-volumizer'&&!e.jointReward)return none;
 if(e?.mode==='surging-scales-tavern-spell'||e?.mode==='surging-scales-fixed-spell'){
  const cardFor=id=>ctx.cards?.getCard?.(id,false)??ctx.brain?.card?.(id),
   count=require('./surging-scales-receipt').spellResource.pending(ctx,e,cardFor);
  if(!count)return none;
  const asset=_reqMinionAcquisitionNative().unnamedAssetValue(count),coinSpec=_reqHandKnownSpells().SPECS.BG28_810;
  if(e.generatedCardId){
   const coin=e.generatedCardId==='BG28_810';
   const gem=require('../data/blood-gem-family').isGem(e.generatedCardId);
   return {count,materializedCount:count,resourceType:e.resourceType,generatedCardId:e.generatedCardId,
    total:coin?require('./value-ledger').goldUtility(count*coinSpec.amount):gem?0:asset,
    scope:'conditional fixed spell inventory; projected arrival callbacks applied; real arrival and cast await observation'};
  }
  return {count,materializedCount:count,total:asset,
   resourceType:e.resourceType,poolCardIds:e.poolCardIds,selection:e.selection,
   scope:'conditional unnamed tavern-spell asset; projected arrival callbacks already applied; real identity and use await observation'};
 }
 if(e?.schema==='quilboar-training-prefix/v1'){
  const cardFor=cid=>ctx.cards?.getCard?.(cid,false)??ctx.brain?.card?.(cid),source=ctx.board?.find(s=>id(s)===e.sourceEntityId&&s.cardId===e.sourceCardId);
  if(!['BG31_320','BG31_320_G'].includes(e.sourceCardId)||!source||source.tags.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='PLAY'
   ||!require('./quilboar-cycle').rule(source,cardFor)||!equal(runtime.stamp(ctx),e.context)||ctx.flags?.activated?.[e.sourceEntityId]!==true
   ||!equal(ctx.flags?.knownSpellPayoutObservationRequired?.expected,e)||!equal(ctx.hand.map(handRow).sort((a,b)=>a.id-b.id),e.handBefore))return none;
  const trainingUse=_reqActivationGemPayout().trainingUsePotential(ctx,e.arrivals,baseline,gemResources),
   quantityValue=_reqMinionAcquisitionNative().unnamedAssetValue(e.arrivals);
  return {count:e.arrivals,total:Math.max(quantityValue,trainingUse.value),quantityValue,trainingUse,resources:e.resources,
   scope:'conditional generated Training asset, current-gem incremental use only; observe actual arrival, branch and quality before spending'};
 }
 if(e?.schema==='quilboar-discovery-prefix/v1'){
  const cardFor=cid=>ctx.cards?.getCard?.(cid,false)??ctx.brain?.card?.(cid);
  if(e.sourceCardId!=='BG31_890'||!require('./quilboar-cycle').rule({cardId:e.sourceCardId,tags:{}},cardFor)
   ||!equal(runtime.stamp(ctx),e.context)||ctx.flags?.activated?.[e.sourceEntityId]!==true
   ||!equal(ctx.flags?.knownSpellPayoutObservationRequired?.expected,e)||!equal(ctx.hand.map(handRow).sort((a,b)=>a.id-b.id),e.handBefore))return none;
  return {count:e.arrivals,total:_reqMinionAcquisitionNative().unnamedAssetValue(e.arrivals),resources:e.resources,
   scope:'conditional current-capacity discovery resources by type; actual selections and arrivals still required'};
 }
 const chest=ctx.flags?.chestPayoutObservationRequired?.expected,removed=chest?.paymentJoin?.scope==='known-primary'
  &&chest.paymentJoin.primarySource.entityId===e?.sourceEntityId&&chest.oldOpened?chest.chestBefore?.entityId:null;
 const physical=e?.mode==='resource-battlecry-play',handSpell=isHandResource(e),replay=physical||e?.mode==='resource-battlecry-replay',cardFor=cid=>ctx.cards?.getCard?.(cid,false)??ctx.brain?.card?.(cid);
 if(handSpell){
  if(e.mode==='hand-random-supply'&&!e.capacityBound)return none;
  if(!handPendingBound(ctx,e,cardFor))return none;
  if(e.mode==='hand-random-supply')return {count:e.arrivals,total:_reqMinionAcquisitionNative().unnamedAssetValue(e.arrivals),
   resourceType:e.resourceKind==='murloc-pair'?'MINION':'SPELL',scope:'conditional current-capacity unnamed typed supply; no identity, stat quality or executable projected card',
   unknown:e.resourceKind===MINION_STAT_TAVERN_SPELLS?['actual-random-arrivals','complete-stat-granting-tavern-spell-pool-unobserved']
    :['actual-random-arrivals','per-cast-copy-binding-and-merges-require-observation']};
  if(e.resourceKind===TAVERN_SPELL_DISCOVERY)return {count:e.arrivals,total:_reqMinionAcquisitionNative().unnamedAssetValue(e.arrivals),
   scope:'conditional unnamed Tavern-spell Discover resources; observed menus, selections and arrivals determine playable cards'};
  if(e.mode==='hand-choice-discovery')return {count:e.arrivals,total:_reqMinionAcquisitionNative().unnamedAssetValue(e.arrivals),
   scope:'conditional unnamed Choose One resource; both-effects guarantee; actual offer, identity, type and use await observation'};
  if(e.mode==='hand-spell-list-resource')return {count:e.arrivals,total:_reqMinionAcquisitionNative().unnamedAssetValue(e.arrivals),
   scope:'conditional Elemental Invocation arrivals; actual identities and use require receipt'};
  const primaryUse=producedPrimary(ctx,e.generatedCardId,e.primaryPrinted,cardFor);
  return {count:e.arrivals,total:Number.isFinite(baseline?.tempo)?_reqActivationGemPayout().primaryUseValue(ctx,e.arrivals,primaryUse,baseline):0,
   primaryPrinted:e.primaryPrinted,primaryUse,qualityKnown:_reqGeneratedTavernCast().tavernQuality(ctx).known,
   scope:'conditional Arrow attack floor with current known quality or modeled additive floor; no actual identity/health branch or callbacks',
   unknown:['current-arrow-branch-and-amounts-require-actual-arrival']};
 }
 const source=replay?require('./battlecry-replay-actor').findSource(ctx,e.sourceEntityId)
  :ctx.board?.find(s=>id(s)===e?.sourceEntityId);
 if(!e||!equal(runtime.stamp(ctx),e.context)||!(replay?require('./battlecry-resource').pendingBound(ctx,e,cardFor):IDS.has(e.sourceCardId))||!integer(e.arrivals)||!e.arrivals&&!e.jointReward
  ||!equal(primaryInventoryHand(ctx,e).map(handRow).sort((a,b)=>a.id-b.id),e.handBefore.filter(r=>r.id!==removed&&(!physical||r.id!==e.sourceEntityId)))
  ||!source||source.cardId!==e.sourceCardId||source.tags.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='PLAY')return none;
 if(replay&&['BG35_911','BG28_888','BG28_168','BG36_371','BG36_301t'].includes(e.generatedCardId)){
  // The supplier fixes the card, but its current parameters and eligible use
  // are observed after arrival. Compare retention with a printed-use reference;
  // neither grants an executable generated entity or a current stat gain.
  const references=new Map(),use=count=>{
    const asset=_reqMinionAcquisitionNative().unnamedAssetValue(count);
    if(!references.has(count))references.set(count,printedResourceUse(ctx,e.generatedCardId,count,baseline,cardFor));
    return Math.max(asset,references.get(count)?.value??0);
   };
  const total=e.jointReward?Math.min(...e.jointReward.outcomes.map(o=>use(o.primaryArrivals)+o.rewardArrivals*e.jointReward.reward.optionValue)):use(e.arrivals);
  return {count:e.arrivals,total,...(references.get(e.arrivals)?{primaryUseReference:references.get(e.arrivals),qualityKnown:_reqGeneratedTavernCast().tavernQuality(ctx).known}:{}),
   scope:'observed supplier, conditional hand-space resource; no projected spell identity is executable',
   unknown:['actual-arrival',e.generatedCardId==='BG35_911'
    ?'current-eligible-elemental-and-shop-maximum-at-cast':'current-generated-parameters-and-eligible-use-require-observation']};
 }
 const out={count:e.arrivals,total:0,primaryPrinted:e.primaryPrinted,
  scope:'conditional-primary-printed-use-policy; no-current-entities-or-callbacks',unknown:['other-spell-uses-and-current-generated-strength-require-observation']};
 if(e.selection?.kind==='golden-tier'&&!e.jointReward){
  const reservedSlots=ctx.hand.filter(row=>row.tags?.CARDTYPE==='MINION'&&row.tags.CONTROLLER===ctx.playerId
   &&row.tags.ZONE==='HAND'&&!row.projectionOnly).length,
   deployment=require('./anonymous-minion-value').quote(ctx,[{sourceKey:'battlecry:'+e.sourceEntityId,count:e.arrivals}],
    {reservedSlots,playLimit:ctx.resourcePlayLimit});
  return {count:e.arrivals,total:deployment.total,resourceType:'MINION',selection:e.selection,deployment,
   scope:'conditional open-slot or retained golden body; actual identity, arrival and deployment unobserved'};
 }
 if(e.poolCardIds){
  const use=count=>_reqMinionAcquisitionNative().unnamedAssetValue(count);
  return {...out,total:e.jointReward?Math.min(...e.jointReward.outcomes.map(o=>use(o.primaryArrivals)+o.rewardArrivals*e.jointReward.reward.optionValue)):use(e.arrivals),
   count:e.jointReward?.totalArrivals??e.arrivals,resourceType:e.resourceType,poolCardIds:e.poolCardIds,selection:e.selection,
   scope:'shared conditional unnamed-card asset; no uniform pool expectation, chosen identity, stats or realized gold',
   unknown:['actual-random-arrivals-and-use-require-observation','complete-live-spell-pool-and-probabilities-not-asserted']};
 }
 const coinSpec=_reqHandKnownSpells().SPECS.BG28_810,
  coinCard=replay&&e.generatedCardId==='BG28_810'?cardFor(e.generatedCardId):null,
  coin=coinCard?.id==='BG28_810'&&coinSpec.kind==='coin'
   &&['dbfId','type','set','text'].every(key=>coinCard[key]===coinSpec[key]);
 if(coin){out.scope='conditional fixed coin use value; actual arrival and cast required before gold is spendable';
  out.unknown=['source-attributed-coin-arrival-and-current-cast-require-observation'];}
 if(!coin&&!Number.isFinite(baseline?.tempo))return out;
 // Barrage is a persistent refresh/shop effect in the frozen current text,
 // not an immediate Blood Gem cast on this board. Price its printed future
 // installation with the existing shop-resource policy, without asserting
 // the generated spell's current slots, identity or an installed effect.
 const barrage=replay&&e.generatedCardId==='BG34_689',barrageUse=count=>barrage
  ?require('./shop-race-buff-ledger').printedRefreshOpportunity(cardFor(e.generatedCardId),count):null;
 const gem=replay&&require('../data/blood-gem-family').isGem(e.generatedCardId),gemValues=new Map(),gemUse=count=>{
  if(!gemValues.has(count))gemValues.set(count,_reqActivationGemPayout().generatedPotential(ctx,
   Array.from({length:count},()=>({cardId:e.generatedCardId,generated:true,projectionOnly:true,
    tags:{CONTROLLER:ctx.playerId,ZONE:'HAND',CARDTYPE:'SPELL'}})),{
    cards:{getCard:cardFor},currentRecruit:true,valueBoard:board=>_reqBoardValue().evaluateBoardTempo(board,{...ctx,projectEndTurn:false})}));
  return gemValues.get(count);
 };
 const flame=replay&&e.generatedCardId==='BG35_910'&&equal(e.primaryPrinted,{attack:4,health:4}),
  fortify=replay&&e.generatedCardId==='BG28_503'&&equal(e.primaryPrinted,{attack:0,health:3}),
  knownPrimary=flame||fortify||(!replay||e.generatedCardId==='BG32_337')&&equal(e.primaryPrinted,replay?{attack:1,health:1}:{attack:2,health:2}),
  primary=knownPrimary?producedPrimary(ctx,e.generatedCardId,e.primaryPrinted,cardFor):null,
  useValue=count=>coin?require('./value-ledger').goldUtility(count*coinSpec.amount):gem?gemUse(count).value:barrage?barrageUse(count)?.value??0:primary?_reqActivationGemPayout().primaryUseValue(ctx,count,primary,baseline):0;
 if(gem){out.gemUse=gemUse(e.arrivals);out.unknown=out.gemUse.unpriced;out.scope=out.gemUse.scope;}
 if(barrage){out.futureShopReference=barrageUse(e.arrivals);out.unknown.push('barrage-generated-current-slots-installation-and-next-shop-require-observation');}
 if(e.jointReward){
  const outcomes=e.jointReward.outcomes.map(o=>({...o,primaryValue:useValue(o.primaryArrivals),
   rewardValue:o.rewardArrivals*e.jointReward.reward.optionValue}));
  return {...out,count:e.jointReward.totalArrivals,total:Math.min(...outcomes.map(o=>o.primaryValue+o.rewardValue)),
   primaryCount:e.arrivals,capacityOutcomes:outcomes,scope:'minimum joint conditional use across complete capacity allocations; no probability, future entities or reward double-count'};
 }
 out.total=useValue(e.arrivals);if(primary){out.primaryUse=primary;out.qualityKnown=_reqGeneratedTavernCast().tavernQuality(ctx).known;
  out.scope='conditional primary floor with current known quality or modeled additive floor; actual generated inputs and callbacks require observation';}return out;
}
function arrival(before,draft,candidate,cards){
 const e=draft.flags?.knownSpellPayoutObservationRequired?.expected;
 if(e?.mode==='hand-random-supply'){
  if(!['spellcraft-spells',MINION_STAT_TAVERN_SPELLS].includes(e.resourceKind)||!e.capacityBound)return null;
  const cardFor=cid=>cards?.getCard?.(cid,false),r=inspectHand(before,candidate.action?.entityId,cardFor,cards);
  return candidate.action?.kind==='play'&&candidate.cost===0&&equal(e,r?.expected)&&handPendingBound(draft,e,cardFor)
   ?{count:e.arrivals,cardId:null}:null;
 }
 if(e?.mode==='hand-choice-discovery')return null; // unknown Minion/Spell type cannot trigger either acquisition forecast
 if(e?.mode==='hand-spell-resource'){
  const cardFor=cid=>cards?.getCard?.(cid,false),r=inspectHand(before,candidate.action?.entityId,cardFor,cards);
  return candidate.action?.kind==='play'&&candidate.cost===0&&equal(e,r?.expected)&&handPendingBound(draft,e,cardFor)?{count:e.arrivals,cardId:e.generatedCardId}:null;
 }
 if(['resource-battlecry-replay','resource-battlecry-play'].includes(e?.mode)){
  if(e.resourceType==='MINION')return null; // same acquisition count, never a spell-arrival callback
  const api=require('./battlecry-resource'),lookup=cid=>cards?.getCard?.(cid,false),
   fresh=_reqResourcePaymentJoin().selectPrimary(e.mode==='resource-battlecry-play'?api.inspectPlay(before,candidate.action?.entityId,lookup)
    :api.inspect(before,candidate.action?.entityId,candidate.action?.target,lookup),candidate.paymentAllocationChoice);
  return candidate.cost===e.cost&&draft.flags?.activated?.[e.sourceEntityId]&&equal(e,fresh)&&api.pendingBound(draft,e,lookup)
   ?{count:e.jointReward?.totalArrivals??e.arrivals,cardId:e.jointReward?null:e.generatedCardId}:null;
 }
 if(!e||candidate.action?.kind!=='activate'||!IDS.has(candidate.action.cardId)
  ||candidate.action.entityId!==e.sourceEntityId||candidate.action.cardId!==e.sourceCardId
  ||candidate.cost!==e.cost||!draft.flags?.activated?.[e.sourceEntityId])return null;
 const r=inspect(before,before.board.find(s=>id(s)===e.sourceEntityId),cid=>cards?.getCard?.(cid,false));
 return r.status==='known'&&equal(e,_reqResourcePaymentJoin().selectPrimary(r.expected,candidate.paymentAllocationChoice))?{count:e.arrivals,cardId:e.generatedCardId}:null;
}
// A conditional printed-primary use policy, not a generated entity, live
// parameter claim or cast permission. Share the same board arithmetic as
// existing known-spell/gem payout valuation; do not add a composition bonus.
function primaryOpportunity(cardId,ctx,cards){
 const assignment=require('./stat-assignment-primary');
 if(assignment.IDS.has(cardId))return assignment.primaryOpportunity(cardId,ctx,cards);
 const c=cards?.getCard?.(cardId,false),primary=_reqTavernSpellPrimary();
 if(!primary.primaryDefinitionMatches(cardId,c))return null;
 const profile=_reqDataEffects().effectProfile(cardId,cards),effect=profile?.effect,
  kind=effect?.kind,attack=c.scriptNums?.[0],health=c.scriptNums?.[1];
 if(profile?.executionReady===false||!['stats','stats-all-friendly','stats-leftmost-friendly'].includes(kind)||effect.duration!=='permanent'
  ||![attack,health].every(integer)||effect.attack!==attack||effect.health!==health)return null;
 const baseline=_reqBoardValue().evaluateBoardValue(ctx.board,{...ctx,projectEndTurn:false});
 if(!Number.isFinite(baseline.tempo))return null;
 const targetSets=kind==='stats-all-friendly'?[ctx.board.map(id)]:kind==='stats-leftmost-friendly'?[ctx.board.slice(0,1).map(id)]:null,
  value=_reqActivationGemPayout().primaryUseValue(ctx,1,{attack,health},baseline,{targetSets,inputAction:{kind:'play',...(kind==='stats'?{target:1}:{})}});
 return {value,basis:'shared-printed-primary-current-board-use-policy; conditional-unobserved-copy',
  unpriced:['copied-spell-current-parameters-and-extra-cast-callbacks-require-observation']};
}
module.exports={IDS,inspect,inspectHand,isHandResource,choiceBothGrant,bindCandidate,buildCandidates,buildHandCandidates,validateAction,capture,captureArrivalInventory,captureDiscardPowerInventory,closedDiscardPower,discardPowerOwnsArrival,verifyDiscardSpell,capturePaidUse,verifyPaidUse:zeroArrivalPaid,verify,potential,verifyArrivals,handRow,arrival,primaryOpportunity,mysticEssenceBinding,mysticEssenceArrivals};
