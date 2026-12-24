'use strict';

const { RULES, FROZEN, CURRENT, isBallerId, ballerRule, currentPair, currentTextMatches, describeBallerText } = require('../data/baller-text-defs');
const plain=t=>typeof t==='string'?t.replace(/<[^>]*>/g,'').replace(/\s/g,''):'';
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const currentSlots=require('../data/current-script-slots'),activity=require('../data/current-activity'),
 visible=require('../data/current-visible-state');
const idOf=e=>e?.id??e?.entityId;
const saleMarks = new Map([
 ['BG31_816','BG31_816e'],['BG31_816_G','BG31_816e'],
 ['BG31_818','BG31_818e'],['BG31_818_G','BG31_818e'],
 ['BG36_181','BG36_181e'],['BG36_181_G','BG36_181e'],
]);
const saleMarkIds=new Set(saleMarks.values());
const isSaleMark=cardId=>saleMarkIds.has(cardId);
const COUNTER='BG31_816pe',sharedSaleForms=new Set(['BG31_816','BG31_818','BG36_181']),
 fireForms=['BG31_816','BG31_816_G'];
const growthRule=(forms,shopForms=[])=>Object.freeze({counterCardId:COUNTER,counterSlot:1,countIncrement:1,sameOwner:true,
 remainingSourceZones:Object.freeze(['BOARD','HAND']),requiresCurrentPairAtSameCount:true,
 matchingCurrentShopForms:Object.freeze(shopForms),
 incrementByRemainingForm:Object.freeze(Object.fromEntries([...forms].map(id=>[id,Object.freeze([...CURRENT.get(id).bases])])))});
const sharedGrowth=growthRule(CURRENT.keys(),['BG31_816','BG31_818']),fireGrowth=growthRule(fireForms);
function observedSaleGrowth(cardId,pairedSale=false) {
 if(pairedSale && (cardId==='BG31_816_G'||cardId==='BG31_818_G'))return sharedGrowth;
 return sharedSaleForms.has(cardId)?sharedGrowth:cardId==='BG31_816_G'?fireGrowth:null;
}
function observedBallerCounter(state) {
 const player=state.humanPlayer?.(),owner=player?.playerId,target=player?.entityId;
 if(!integer(owner)||owner===0||!integer(target)||target===0)return null;
 const marks=(state.enchantmentsOn?.(target)??[]).filter(m=>m.cardId===COUNTER);
 if(!marks.length)return null;
 const mark=marks[0],raw={id:mark.entityId,cardId:mark.cardId,tags:mark.sourceTags,tagSnapshot:mark.tagSnapshot,
  tagSources:mark.tagSources,memoryScriptSlots:mark.memoryScriptSlots},count=currentSlots.read(raw,1).value;
 if(marks.length!==1||!visible.visible(raw,{types:['ENCHANTMENT'],zones:['PLAY']})
  ||raw.tags.ATTACHED!==target||raw.tags.CONTROLLER!==owner||!visible.currentTag(raw,'ATTACHED')
  ||!integer(count)||!currentSlots.unused(raw,2))return {status:'unbound',owner};
 return {status:'bound',owner,entityId:raw.id,playerEntityId:target,count};
}
function observedSaleValue(e){
 const evidence=require('../data/current-visible-state');
 if(Object.hasOwn(e?.tags||{},'BACON_SELL_VALUE'))return integer(e.tags.BACON_SELL_VALUE)
  &&evidence.currentTag(e,'BACON_SELL_VALUE')?e.tags.BACON_SELL_VALUE:null;
 // The client omits the ordinary one-gold sale value in a complete current
 // Baller entity. Partial/hidden entities and explicit unknowns stay unknown.
 return isBallerId(e?.cardId)&&evidence.visible(e,{zones:['PLAY','HAND','GRAVEYARD']})?1:null;
}
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
 ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
function pairedSaleParameters(node,source,livePair){
 if(!node.flags?.ballerSaleParametersStale)return livePair;
 const projected=node.flags.ballerSaleParameters?.[idOf(source)];
 return projected?.cardId===source?.cardId&&livePair?.every((value,axis)=>value===projected.observed[axis])
  ?projected.parameters:null;
}
function advanceSaleParameters(node,expected){
 const source=expected.source,parameters=source.parameters,growth=observedSaleGrowth(source.cardId,expected.schemaVersion===2),
  bases=CURRENT.get(source.cardId)?.bases,counter=node.ballerSaleCounter;
 if(!growth||!parameters||counter&&(counter.status==='unbound'||counter.owner!==source.controller))return null;
 // A bound history counts sales independently of any extra stats on the sold form.
 const basis=counter && expected.schemaVersion===2 ? counter.count+1 : parameters[bases[0]>0?0:1]/(bases[0]||bases[1]);
 if(!Number.isSafeInteger(basis)||basis<1||!counter&&!parameters.every((value,i)=>value===basis*bases[i])
  ||counter&&counter.count!==basis-1)return null;
 const next={},shopOwner=node.botPlayerId;
 const shop=integer(shopOwner)&&shopOwner>0&&shopOwner!==source.controller?(node.shop||[]).filter(e=>
  e.tags?.CONTROLLER===shopOwner&&e.tags.ZONE==='PLAY'&&growth.matchingCurrentShopForms.includes(e.cardId)):[];
 const owned=[...node.board,...(node.hand||[])].filter(e=>e.tags?.CONTROLLER===source.controller&&['PLAY','HAND'].includes(e.tags.ZONE));
 for(const entity of [...owned,...shop]){
  const id=idOf(entity),increment=growth.incrementByRemainingForm[entity.cardId];
  if(!integer(id)||id===0||id===source.entityId||!increment||entity.tags.CARDTYPE!=='MINION')continue;
  const livePair=currentPair(entity),pair=pairedSaleParameters(node,entity,livePair);
  if(!pair?.every((value,i)=>value===basis*increment[i]))continue;
  const advanced=pair.map((value,i)=>value+increment[i]);
  if(advanced.every(integer))next[id]={cardId:entity.cardId,controller:entity.tags.CONTROLLER,zone:entity.tags.ZONE,
   observed:livePair,parameters:advanced};
 }
 return {parameters:next,counter:{owner:source.controller,status:'projected',count:basis}};
}
function liveAmount(e,rule) {
 const key='TAG_SCRIPT_DATA_NUM_'+rule.slot,field='scriptDataNum'+rule.slot;
 const tag=e?.tags?.[key],flat=e?.[field];
 if(Object.hasOwn(e?.tags||{},key)&&Object.hasOwn(e||{},field)&&tag!==flat)return null;
 const value=Object.hasOwn(e?.tags||{},key)?tag:flat;
 return integer(value)&&value>0?value:null;
}
function body(e,owner) {
 const t=e?.tags;
 return Number.isSafeInteger(idOf(e))&&idOf(e)>0&&typeof e.cardId==='string'&&e.cardId
  &&t?.CONTROLLER===owner&&t.CARDTYPE==='MINION'&&t.ZONE==='PLAY'
  &&!t.DORMANT&&!e.dormant&&integer(t.ATK)&&integer(t.HEALTH)&&t.HEALTH>0
  &&(t.DAMAGE==null||t.DAMAGE===0);
}
function forecastBallerSale(node,sourceId,cardFor) {
 if(typeof cardFor!=='function'||!Array.isArray(node?.board)
  ||node.board.length>7||!Number.isSafeInteger(node.playerId)||node.playerId<=0||!integer(node.gold))return null;
 // Live rows require real contiguous slots. Search steps use the projected
 // array order because the common play adapter retains the old raw HAND slot.
 if(!node.steps?.length&&!node.board.every((e,i)=>e.tags?.ZONE_POSITION===i+1))return null;
 const source=node.board.find(e=>idOf(e)===sourceId),card=cardFor(source?.cardId),rule=ballerRule(card,source?.cardId,node.cardsHash),
  livePair=rule?.paired?currentPair(source):null,parameters=rule?.paired?pairedSaleParameters(node,source,livePair):null;
 if(!rule||!body(source,node.playerId)||source.tags.SILENCED||source.silenced
  ||(rule.paired?!parameters||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false
   ||!currentTextMatches(source.tags.CARDTEXT,rule,livePair):node.flags?.ballerSaleParametersStale
   ||source.tags.CARDTEXT!=null&&plain(source.tags.CARDTEXT)!==plain(card.text)))return null;
 const amount=rule.paired?null:liveAmount(source,rule),gains=rule.paired?parameters:[rule.slot===1?amount:0,rule.slot===2?amount:0],goldGain=observedSaleValue(source);
 if((!rule.paired&&amount==null)||!integer(goldGain)||!integer(node.gold+goldGain)
  ||new Set(node.board.map(idOf)).size!==node.board.length||!node.board.every(e=>body(e,node.playerId)
   &&(!rule.paired||typeof activity.read(e,'SILENCED').value==='boolean'&&activity.read(e,'DORMANT').value===false)))return null;
 const recipients=node.board.flatMap((e,index)=>idOf(e)===sourceId?[]:[{
  entityId:idOf(e),cardId:e.cardId,controller:node.playerId,zone:'PLAY',position:index+1,
  silenced:rule.paired?activity.read(e,'SILENCED').value:!!(e.tags.SILENCED||e.silenced),dormant:false,
  attack:e.tags.ATK,health:e.tags.HEALTH,attackGain:gains[0],healthGain:gains[1],
 }]);
 if(recipients.some(e=>!integer(e.attack+e.attackGain)||!integer(e.health+e.healthGain)))return null;
 return {schemaVersion:rule.paired?2:1,scope:'observed-baller-sale',cardRule:structuredClone(card),cardsHash:node.cardsHash??null,
  source:{entityId:sourceId,cardId:source.cardId,controller:node.playerId,zone:'PLAY',
   attack:source.tags.ATK,health:source.tags.HEALTH,position:node.board.indexOf(source)+1,
   ...(rule.paired?{parameters}:{slot:rule.slot,amount}),silenced:false,dormant:false},goldBefore:node.gold,goldGain,recipients};
}
function applyBallerSale(draft,node,sourceId,cardFor) {
 const expected=forecastBallerSale(node,sourceId,cardFor);
 if(!expected||draft.gold!==expected.goldBefore+expected.goldGain
  ||draft.board.length!==expected.recipients.length||draft.board.some(e=>idOf(e)===sourceId))return false;
 const byId=new Map(expected.recipients.map(e=>[e.entityId,e]));
 if(!draft.board.every(e=>{const p=byId.get(idOf(e));return p&&body(e,p.controller)&&e.cardId===p.cardId
  &&(expected.schemaVersion===2?activity.read(e,'SILENCED').value===p.silenced&&activity.read(e,'DORMANT').value===false:
   !!(e.tags.SILENCED||e.silenced)===p.silenced)&&e.tags.ATK===p.attack&&e.tags.HEALTH===p.health;}))return false;
 draft.board=draft.board.map(e=>{const p=byId.get(idOf(e));return {...e,tags:{...e.tags,
  ATK:p.attack+p.attackGain,HEALTH:p.health+p.healthGain}};});
 // Keep a proved continuation in search state, separate from observed tags.
 const growth=advanceSaleParameters(node,expected);
 const {ballerSaleParameters,...flags}=draft.flags||{};
 draft.flags={...flags,ballerSaleParametersStale:true,...(growth?{ballerSaleParameters:growth.parameters}:{})};
 if(growth)draft.ballerSaleCounter=growth.counter;
 else if(node.ballerSaleCounter)draft.ballerSaleCounter={status:'unbound',owner:node.playerId};
 draft.transitionEvents=(draft.transitionEvents||[]).concat(expected.recipients.map(p=>({
  sourceId:String(sourceId),targetId:p.entityId,effectId:'baller-sale-stats',phase:'recruit',lifetime:'permanent',
  cost:0,benefit:p.attackGain+p.healthGain,uncertainty:'deterministic',attack:p.attackGain,health:p.healthGain,
 })));
 return true;
}
function bindSaleCandidate(action,source,context,{cardFor,cardsHash}) {
 const sourceId=idOf(source),hydrate=node=>({...node,playerId:node.playerId??context.playerId,
  cardsHash:node.cardsHash??cardsHash??null}),forecast=node=>{
   node=hydrate(node);
   const expected=forecastBallerSale(node,sourceId,cardFor);
   const counter=node.ballerSaleCounter;
   if(!expected||counter!==null&&counter?.status!=='bound')return expected;
   const growth=advanceSaleParameters(node,expected);
   const rows=Object.entries(growth?.parameters??{}).map(([id,row])=>({entityId:Number(id),...row}));
   if(growth&&(counter||growth.counter.count===1))expected.continuation={counter,afterCount:growth.counter.count,rows};
   return expected;
  },
  base={...action,cardId:source.cardId,growthRouteIds:['observed-baller-sale']},initial=forecast(context);
 return {action:initial?{...base,ballerSaleExpected:initial}:base,cost:0,removeBoard:sourceId,
  gainGold:initial?.goldGain??observedSaleValue(source)??0,
  actionForState:node=>{const expected=forecast(node);return expected?{...base,ballerSaleExpected:expected}:null;},
  validate:node=>!!forecast(node),apply:(draft,node)=>applyBallerSale(draft,hydrate(node),sourceId,cardFor)};
}
function validateBallerSaleAction(action,context) {
 if(!action?.ballerSaleExpected)return {ok:true};
 const reject=()=>({ok:false,reasons:['baller-sale-source-parameters-or-recipients-changed']});
 const {continuation,...e}=action.ballerSaleExpected,owner=context?.playerId??context?.humanPlayer?.()?.playerId;
 if(action.kind!=='sell'||action.entityId!==e.source?.entityId||action.cardId!==e.source.cardId
  ||!context?.entities?.values||typeof context.cardFor!=='function')return reject();
 const board=[...context.entities.values()].filter(x=>x.tags?.CONTROLLER===owner&&x.tags.ZONE==='PLAY'&&x.tags.CARDTYPE==='MINION')
  .sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
 const gold=context.gold??context.snapshot?.()?.me?.gold;
 const fresh=forecastBallerSale({board,playerId:owner,gold,cardsHash:e.cardsHash},action.entityId,context.cardFor);
 if(!fresh||JSON.stringify(canonical(fresh))!==JSON.stringify(canonical(e)))return reject();
 if(continuation){
  const state=context.state,counter=state?observedBallerCounter(state):context.ballerSaleCounter;
  if(JSON.stringify(canonical(counter))!==JSON.stringify(canonical(continuation.counter))
   ||!continuation.rows.every(row=>{
    const raw=context.entities.get(row.entityId),live=raw&&(state?.currentEntity?.(raw)??raw);
    return live?.cardId===row.cardId&&live.tags.CONTROLLER===row.controller&&live.tags.ZONE===row.zone
     &&live.tags.CARDTYPE==='MINION'&&samePair(currentPair(live),row.observed);
   }))return reject();
 }
 return {ok:true};
}
function samePair(a,b){return a?.length===2&&b?.length===2&&a[0]===b[0]&&a[1]===b[1];}

function captureSaleAttachments(state, action, rows) {
 const markId=saleMarks.get(action.cardId),ledger=state.parser?.lifeResourceLedger?.();
 if(!markId||action.ballerSaleExpected?.schemaVersion!==2||!ledger?.hasTaskMetadata)return null;
 const targets=new Set(action.ballerSaleExpected.recipients.map(row=>row.entityId));
 const marks=rows.filter(e=>e.cardId===markId&&e.tags.ZONE==='PLAY'&&targets.has(e.tags.ATTACHED));
 return {streamId:ledger.streamId,epoch:ledger.epoch,line:state.parser.lineNumber,marks:marks.map(e=>{
  const t=e.tags,axes=['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
  return {entityId:e.id,targetId:t.ATTACHED,controller:t.CONTROLLER,creator:t.CREATOR,creatorDbf:t.CREATOR_DBID,
   valid:t.CARDTYPE==='ENCHANTMENT'&&visible.currentTag(e,'ATTACHED'),
   amounts:axes.map(key=>!Object.hasOwn(t,key)?0:visible.currentTag(e,key)?t[key]:null),
   changes:axes.map(key=>e.tagSources?.[key]??null),zone:e.tagSources?.ZONE};
 })};
}

function verifySaleAttachments(expected, prior, next) {
 if(!prior&&!next)return [];
 if(!prior||!next||prior.streamId!==next.streamId||prior.epoch!==next.epoch)return null;
 const source=expected.source,old=new Map(prior.marks.map(e=>[e.entityId,e]));
 const fromSale=observation=>{
  const trigger=observation?.ballerSaleTrigger;
  return observation?.line>prior.line&&observation.line<=next.line&&trigger?.line>prior.line
   &&trigger.streamId===next.streamId&&trigger.epoch===next.epoch
   &&trigger.entityId===source.entityId&&trigger.cardId===source.cardId&&trigger.owner===source.controller;
 };
 const fresh=next.marks.filter(e=>[e.zone,...e.changes].some(fromSale));
 if(fresh.length!==expected.recipients.filter(r=>r.attackGain+r.healthGain>0).length)return null;
 const result=[];
 for(const target of expected.recipients){
  if(!target.attackGain&&!target.healthGain)continue;
  const marks=fresh.filter(e=>e.targetId===target.entityId);
  if(marks.length!==1) return null;
  const mark=marks[0],previous=old.get(mark.entityId),gains=[target.attackGain,target.healthGain];
  if(!mark.valid||mark.controller!==source.controller||!mark.amounts.every(integer)
   ||(previous?previous.targetId!==mark.targetId||previous.controller!==mark.controller
    ||!previous.amounts.every(integer):mark.creator!==source.entityId||mark.creatorDbf!==expected.cardRule.dbfId
    ||!fromSale(mark.zone)))return null;
  if(!mark.amounts.every((amount,axis)=>{
   const start=previous?.amounts[axis]??0,change=mark.changes[axis];
   return amount-start===gains[axis]&&(!gains[axis]||fromSale(change)&&change.ballerSalePrevious===start);
  }))return null;
  result.push({entityId:mark.entityId,targetId:mark.targetId,attack:gains[0],health:gains[1]});
 }
 return result;
}

function verifyContinuation(expected,before,after,counterProgress){
 const proof=expected.continuation;
 if(!proof)return null;
 const {counter,rows}=proof;
 const prior=before.ballerSaleCounter,next=after.ballerSaleCounter;
 const matched=counter?counterProgress?.entityId===counter.entityId&&counterProgress.before===counter.count
  &&counterProgress.after===proof.afterCount&&prior?.owner===counter.owner&&prior?.playerEntityId===counter.playerEntityId
  :prior===null&&proof.afterCount===1&&next?.status==='bound'&&next.count===1&&next.owner===expected.source.controller;
 const rowMatches=(snapshot,row,values)=>{
  const seen=snapshot.ballerSaleContinuationRows?.find(x=>x?.id===row.entityId);
  return seen?.cardId===row.cardId&&seen.cardType==='MINION'&&seen.controller===row.controller&&seen.zone===row.zone
   &&samePair(currentPair(seen,true),values);
 };
 const pending=rows.filter(row=>!rowMatches(before,row,row.observed)||!rowMatches(after,row,row.parameters));
 return {status:matched&&!pending.length?'confirmed':'unobserved',counterConfirmed:!!matched,
  pendingEntityIds:pending.map(row=>row.entityId)};
}
function verifyBallerSale(action,before,after) {
 const e=action?.ballerSaleExpected,rule=ballerRule(e?.cardRule,e?.source?.cardId,e?.cardsHash),
  gains=rule?.paired?e.source?.parameters:rule?[rule.slot===1?e.source?.amount:0,rule.slot===2?e.source?.amount:0]:null;
 const old=before?.entity,next=after?.entity,rows=before?.ballerSaleRows,actual=after?.ballerSaleRows;
 const receipt={status:'unobserved',scope:'observed-baller-sale',sourceEntityId:action?.entityId,
  goldBefore:before?.gold??null,goldAfter:after?.gold??null,recipients:[]};
 const fail=reason=>({...receipt,reasons:[reason]});
 if(!rule||e.schemaVersion!==(rule.paired?2:1)||e.scope!==receipt.scope||action.kind!=='sell'||action.entityId!==e.source.entityId
  ||action.cardId!==e.source.cardId||!Array.isArray(e.recipients)||!Array.isArray(rows)||!Array.isArray(actual)
  ||!integer(e.goldBefore)||!integer(e.goldGain)||e.goldBefore!==before.gold||after.gold!==before.gold+e.goldGain
  ||(rule.paired?!Array.isArray(gains)||gains.length!==2||!gains.every(integer):!integer(e.source.amount)||e.source.amount<=0||e.source.slot!==rule.slot))return fail('sale-binding-or-currency-unverified');
 const sameSource=x=>x&&x.id===e.source.entityId&&x.cardId===e.source.cardId&&x.cardType==='MINION'
  &&x.controller===e.source.controller&&!x.silenced&&!x.dormant
  &&(rule.paired?activity.captured(x)?.silenced===false&&activity.captured(x)?.dormant===false
   &&currentTextMatches(x.cardText,rule,gains)&&JSON.stringify(currentPair(x,true))===JSON.stringify(gains):
   (x.cardText==null||plain(x.cardText)===rule.text)&&x.scriptData?.['TAG_SCRIPT_DATA_NUM_'+rule.slot]===e.source.amount);
 // The sale can itself upgrade this source's shared counters, and activity
 // knowledge expires on leaving PLAY. Bind its effect to the current BEFORE
 // tuple; AFTER must prove departure/identity, not unchanged live counters.
 const departed=!next||next.id===e.source.entityId&&next.cardId===e.source.cardId
   &&next.cardType==='MINION'&&next.controller===e.source.controller
   &&['SETASIDE','GRAVEYARD','REMOVEDFROMGAME','DECK','HAND'].includes(next.zone);
 if(!sameSource(old)||old.zone!=='PLAY'||old.attack!==e.source.attack||old.health!==e.source.health
  ||old.position!==e.source.position
  ||old.saleValue!==e.goldGain||!departed
  ||before.ballerSalePlayerId!==e.source.controller||after.ballerSalePlayerId!==e.source.controller)return fail('sale-source-changed');
 if(rows.length!==e.recipients.length+1||actual.length!==e.recipients.length
  ||new Set(rows.map(x=>x.id)).size!==rows.length||new Set(actual.map(x=>x.id)).size!==actual.length
  ||!rows.every((x,i)=>x.position===i+1)||!sameSource(rows.find(x=>x.id===e.source.entityId))
  ||new Set(e.recipients.map(x=>x.entityId)).size!==e.recipients.length)return fail('sale-recipient-set-changed');
 for(const [index,p] of e.recipients.entries()) {
  const a=rows.find(x=>x.id===p.entityId),b=actual.find(x=>x.id===p.entityId);
  receipt.recipients.push({entityId:p.entityId,cardId:p.cardId,before:a?{attack:a.attack,health:a.health}:null,
   after:b?{attack:b.attack,health:b.health}:null,attackGain:p.attackGain,healthGain:p.healthGain});
  if(p.entityId===e.source.entityId||p.controller!==e.source.controller||p.zone!=='PLAY'
   ||p.attackGain!==gains[0]||p.healthGain!==gains[1]
   ||!a||!b||a.cardId!==p.cardId||b.cardId!==p.cardId||a.controller!==p.controller||b.controller!==p.controller
   ||a.cardType!=='MINION'||b.cardType!=='MINION'||a.zone!=='PLAY'||b.zone!=='PLAY'
   ||typeof p.silenced!=='boolean'||a.silenced!==p.silenced||b.silenced!==p.silenced
   ||rule.paired&&(activity.captured(a)?.silenced!==p.silenced||activity.captured(b)?.silenced!==p.silenced
    ||activity.captured(a)?.dormant!==false||activity.captured(b)?.dormant!==false)
   ||p.dormant!==false||a.dormant||b.dormant
   ||a.position!==p.position||b.position!==index+1||a.attack!==p.attack||a.health!==p.health
   ||!integer(b.attack)||!integer(b.health)||b.attack!==p.attack+p.attackGain||b.health!==p.health+p.healthGain
   ||(a.damage??0)!==0||(b.damage??0)!==0)return fail('sale-recipient-growth-unobserved');
 }
 const attachments=verifySaleAttachments(e,before.ballerSaleAttachments,after.ballerSaleAttachments);
 if(!attachments)return fail('sale-source-attachment-unobserved');
 const start=before.ballerSaleCounter,end=after.ballerSaleCounter,increment=observedSaleGrowth(e.source.cardId,e.schemaVersion===2);
 const counterProgress=increment&&start?.status==='bound'&&end?.status==='bound'&&start.owner===e.source.controller
  &&end.owner===start.owner&&end.entityId===start.entityId&&end.playerEntityId===start.playerEntityId&&end.count===start.count+1
  ?{entityId:end.entityId,before:start.count,after:end.count}:null;
 const continuation=verifyContinuation(e,before,after,counterProgress);
 return {...receipt,status:'confirmed',reasons:[],...(attachments.length?{attachments}:{}),
  ...(counterProgress?{counterProgress}:{}),...(continuation?{continuation}:{})};
}
function ballerReceiptMatches(receipt,expected) {
 const r=receipt?.ballerSaleReceipt;
 return !!expected&&r?.status==='confirmed'&&r.scope==='observed-baller-sale'
  &&r.sourceEntityId===expected.source?.entityId&&r.goldBefore===expected.goldBefore
  &&(!expected.continuation||r.continuation?.status==='confirmed')
  &&r.goldAfter===expected.goldBefore+expected.goldGain&&Array.isArray(r.recipients)
  &&r.recipients.length===expected.recipients?.length&&expected.recipients.every(p=>{
   const row=r.recipients.find(x=>x.entityId===p.entityId);
   return row&&row.cardId===p.cardId&&row.before?.attack===p.attack&&row.before?.health===p.health
    &&row.attackGain===p.attackGain&&row.healthGain===p.healthGain
    &&row.after?.attack===p.attack+p.attackGain&&row.after?.health===p.health+p.healthGain;
  });
}
module.exports={isBallerId,isSaleMark,observedSaleValue,ballerRule,describeBallerText,forecastBallerSale,applyBallerSale,bindSaleCandidate,validateBallerSaleAction,verifyBallerSale,ballerReceiptMatches,observedSaleGrowth,observedBallerCounter,captureSaleAttachments};
