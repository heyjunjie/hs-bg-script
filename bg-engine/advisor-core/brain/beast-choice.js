'use strict';
const _reqQuilboarCycle = () => require('./quilboar-cycle');
// A source-bound Choose One adapter. Deployment, primary stat/keyword work,
// complete native outcomes and the common Choose One callbacks stay shared.
const IDS=new Set(['BG27_084','BG27_084_G']),catalog=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),
 activity=require('../data/current-activity'),runtime=require('./spell-runtime-context'),
 equal=require('node:util').isDeepStrictEqual,integer=n=>Number.isSafeInteger(n)&&n>=0;
function definitionMatches(cid,cardFor){
 const c=cardFor?.(cid),f=catalog[cid];
 return IDS.has(cid)&&c?.id===cid&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===f.printed.templateText&&c.mechanics?.includes('CHOOSE_ONE');
}
function inspect(ctx,action,cardFor,cards=null){
 const source=ctx.hand?.find(e=>e.id===action?.entityId&&e.cardId===action.cardId),context=runtime.stamp(ctx);
 if(action?.kind!=='play'||!context||!source||!definitionMatches(source.cardId,cardFor)
  ||source.tags.CONTROLLER!==ctx.playerId||!current.visible(source,{types:['MINION'],zones:['HAND']})
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false)return null;
 const texts=require('../data/guide-rule-text').exactVariants(cardFor(source.cardId).text,source.tags);
 if([source.tags.CARDTEXT,source.cardText].some(t=>t!=null&&!texts.includes(t)))return null;
 const mode=_reqQuilboarCycle().chooseMode(ctx,source,action,cardFor,{forecast:!!action.deferredSubOptionCardId});
 if(!mode)return null;
 const target=[...ctx.board,...ctx.shop,source].find(e=>e.id===action.target),self=target?.id===source.id,
  zone=self?'HAND':ctx.board.some(e=>e.id===target?.id)?'PLAY':ctx.shop.some(e=>e.id===target?.id)?'PLAY':null,
  types=target&&require('../data/current-effective-races').read(target,ctx,cardFor),
  parameters=Object.fromEntries([1,2,3].map(n=>['TAG_SCRIPT_DATA_NUM_'+n,slots.read(source,n).value])),
  changes=mode.branches.map(branch=>({branch,attack:parameters['TAG_SCRIPT_DATA_NUM_'+(branch===0?1:3)],
   health:branch===0?parameters.TAG_SCRIPT_DATA_NUM_2:0,keyword:branch===0?'REBORN':'WINDFURY'}));
 if(!zone||!current.visible(target,{types:['MINION'],zones:[zone]})||!types?.races.some(r=>r==='BEAST'||r==='ALL')
  ||activity.read(target,'DORMANT').value!==false||![target.tags.ATK,target.tags.HEALTH].every(integer)
  ||target.tags.HEALTH===0||changes.some(c=>![c.attack,c.health].every(integer)))return null;
 return {schema:'beast-choice/v1',context,sourceEntityId:source.id,sourceCardId:source.cardId,
  sourceParameters:parameters,mode:mode.both?'both':action.deferredSubOptionCardId?'forecast-suboption':'suboption',
  forecast:action.forecastOnly===true,branches:mode.branches,
  subOptionIndex:action.subOptionIndex??null,subOptionCardId:action.subOptionCardId??null,
  targetEntityId:target.id,targetCardId:target.cardId,targetOwner:target.tags.CONTROLLER,targetBeforeZone:zone,
  targetZone:ctx.shop.some(e=>e.id===target.id)?'SHOP':'BOARD',
  targetBefore:{attack:target.tags.ATK,health:target.tags.HEALTH},changes,
  attack:changes.reduce((n,c)=>n+c.attack,0),health:changes.reduce((n,c)=>n+c.health,0),
  keywords:changes.map(c=>c.keyword),
  consume:mode.consume?{entityId:mode.consume.id,cardId:mode.consume.cardId,before:mode.consume.tags.TAG_SCRIPT_DATA_NUM_1,
   after:mode.consume.tags.TAG_SCRIPT_DATA_NUM_1-1}:null,
  unknownCounterConsumption:(mode.unknownConsumption||[]).map(e=>({entityId:e.id,cardId:e.cardId})),
  scope:'current primary; native callbacks and Choose One consumption share the production transition'};
}
function offered(state,action,ctx,cardFor){
 const raw=state.parser?.options?.list.find(o=>o.entityId===action.entityId&&o.cardId===action.cardId&&o.error==='NONE');
 if(!raw)return false;
 const source=ctx.hand.find(e=>e.id===action.entityId),mode=source&&_reqQuilboarCycle().chooseMode(ctx,source,action,cardFor);
 if(!mode)return false;
 const branch=mode.both?null:raw.subOptions?.find(o=>o.index===action.subOptionIndex&&o.cardId===action.subOptionCardId&&o.error==='NONE');
 return (mode.both||!!branch)&&[...(raw.rootTargets||[]),...(mode.both?raw.targets||[]:branch.targets||[])]
  .some(t=>t.entityId===action.target&&t.error==='NONE');
}
function buildCandidates({brain,ctx,state,action,entity,durationMs,forecastOnly=false,prospective=false}){
 const get=cid=>brain.card(cid),raw=state.parser?.options?.list.find(o=>o.entityId===entity.id&&o.cardId===entity.cardId
  &&(o.error==='NONE'||forecastOnly&&o.error==='REQ_MINION_CAP'));
 if(!raw&&!prospective||!definitionMatches(entity.cardId,get))return [];
 const hidden=raw?.error==='REQ_MINION_CAP',future=hidden||prospective,
  base={...action,cardId:entity.cardId,...(future?{forecastOnly:true}:{})},
  mode=_reqQuilboarCycle().chooseMode(ctx,entity,base,get),variants=[];
 if(future){
  for(const target of [...ctx.board,...ctx.shop,entity]){
   if(mode?.both)variants.push({...base,target:target.id});
   else for(const branch of [entity.cardId+'t',entity.cardId+'t2'])variants.push({...base,target:target.id,deferredSubOptionCardId:branch});
  }
 }else if(mode?.both){for(const target of raw.rootTargets?.length?raw.rootTargets:raw.targets||[])if(target.error==='NONE')variants.push({...base,target:target.entityId});}
 else for(const [position,sub]of (raw.subOptions||[]).entries()){
  if(sub.error!=='NONE'||![entity.cardId+'t',entity.cardId+'t2'].includes(sub.cardId))continue;
  for(const target of [...raw.rootTargets||[],...sub.targets||[]])if(target.error==='NONE')variants.push({...base,
   target:target.entityId,subOptionIndex:sub.index,subOptionCardId:sub.cardId,
   subOptionPosition:position,subOptionCount:raw.subOptions.length});
 }
 return variants.flatMap(a=>{
  const bind=node=>{const e=inspect(node,a,get,brain.cards);return e?{...a,targetZone:e.targetZone==='SHOP'?'SHOP':'PLAY',
   beastChoiceExpected:e,reason:'按当前真实抉择和野兽目标比较机变甲虫的属性与关键词'}:null;},initial=bind(ctx);
  if(!initial)return [];
  return [{action:initial,handEntity:entity.id,addBoard:entity,cost:0,utility:0,durationMs,
   terminal:future||initial.beastChoiceExpected.unknownCounterConsumption.length>0,beastChoicePrimaryModeled:true,
   ...(future?{modelBoundary:require('./copy-eligibility').goldenPlayReward(entity,ctx,brain.cards)!=='none'
     ?'golden-play-reward-requires-observation':prospective?'purchase-choice-requires-fresh-options':'capacity-choice-requires-fresh-options',
     quilboarCycle:{forecastChoice:true}}
    :initial.beastChoiceExpected.unknownCounterConsumption.length?{modelBoundary:'choose-both-counter-consumption-requires-observation'}:{}),
   actionForState:bind,validate:node=>(!hidden||node.board.length<(node.boardMax??7)&&node.steps?.some(a=>a.kind==='sell'))&&!!bind(node),apply:(draft,node)=>{
    const expected=inspect(node,a,get,brain.cards);if(!expected)return false;
    const source=draft.board.find(e=>e.id===entity.id);
    for(const change of expected.changes){
     const r=require('./sdk-end-turn').project(draft,source,{cards:brain.cards,projectedOrder:true,random:node.magneticNativeRandom,
      primaryStats:{targetId:expected.targetEntityId,targetZone:expected.targetZone,attack:change.attack,health:change.health},
      primaryKeyword:{targetId:expected.targetEntityId,targetZone:expected.targetZone,keyword:change.keyword,value:true}});
     if(r.status!=='modeled')return r;
     draft.transitionEvents=[...draft.transitionEvents||[],...r.events.map(e=>({sourceId:String(e.sourceEntityId??entity.id),
      targetId:String(e.targetId),effectId:'beast-choice-native-stats',phase:'recruit',lifetime:e.lifetime??'permanent',
      attack:e.attack,health:e.health,benefit:(e.attack||0)+(e.health||0),uncertainty:'deterministic'}))];
    }
   }}];
 });
}
function buildProspectiveCandidates({brain,ctx,entity,durationMs}){
 const get=cid=>brain.card(cid);
 if(!ctx.shop.some(e=>e.id===entity.id&&e.cardId===entity.cardId)||entity.tags.CONTROLLER!==ctx.botPlayerId
  ||!current.visible(entity,{types:['MINION'],zones:['PLAY']})||!definitionMatches(entity.cardId,get))return [];
 const cache=new WeakMap(),pool=node=>{
  const source=node.hand.find(e=>e.id===entity.id&&e.cardId===entity.cardId&&e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='HAND');
  if(!source||!node.steps?.some(a=>a.kind==='buy'&&a.entityId===entity.id&&a.cardId===entity.cardId))return [];
  if(!cache.has(node))cache.set(node,buildCandidates({brain,ctx:{...ctx,...node},state:{},entity:source,
   action:{kind:'play',entityId:source.id,cardId:source.cardId},durationMs,prospective:true}));
  return cache.get(node);
 },both=_reqQuilboarCycle().chooseMode(ctx,entity,{kind:'play',entityId:entity.id,cardId:entity.cardId},get)?.both===true,
  branches=[entity.cardId+'t',entity.cardId+'t2',...(both?[null]:[])],
  targets=[...ctx.board,...ctx.shop].filter(e=>require('../data/current-effective-races').read(e,ctx,get)?.races.some(r=>r==='BEAST'||r==='ALL'));
 return targets.flatMap(target=>branches.map(branch=>{
  const resolve=node=>pool(node).find(c=>c.action.target===target.id&&(c.action.deferredSubOptionCardId??null)===branch)??null;
  return {action:{kind:'play',entityId:entity.id,cardId:entity.cardId,target:target.id,forecastOnly:true,
    ...(branch?{deferredSubOptionCardId:branch}:{})},handEntity:entity.id,addBoard:entity,cost:0,utility:0,durationMs,
   terminal:true,modelBoundary:'purchase-choice-requires-fresh-options',candidateForState:resolve,
   actionForState:node=>resolve(node)?.actionForState?.(node)??null,
   validate:node=>{const c=resolve(node);return !!c&&c.validate(node);},apply:()=>false};
 }));
}
function capture(state,action,cardFor,cards=null){
 const ctx=runtime.fromState(state,cardFor);if(!ctx)return null;
 const rows=[...ctx.board,...ctx.hand,...ctx.shop].map(e=>({id:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,
  zone:e.tags.ZONE,type:e.tags.CARDTYPE,attack:e.tags.ATK,health:e.tags.HEALTH,
  keywords:Object.fromEntries(['REBORN','WINDFURY'].map(k=>[k,require('../data/observed-values').present(e.tags[k])])),
  counter:slots.read(e,1).value}));
 const choice=ctx.mode==='solo'&&(ctx.clientBuild===260747||ctx.clientBuild===258741)?_reqQuilboarCycle().captureAppliedChoice(state,action):null;
 return {context:runtime.stamp(ctx),expected:offered(state,action,ctx,cardFor)?inspect(ctx,action,cardFor,cards):null,rows,choice};
}
function validate(state,action,cardFor,cards=null){return !action.forecastOnly&&!action.deferredSubOptionCardId
 &&equal(capture(state,action,cardFor,cards)?.expected,action.beastChoiceExpected);}
function resolveForecast(action,state,live){
 const ctx=state.recruitContextForActivation?.(),cardFor=state.cardFor;
 if(!ctx||typeof cardFor!=='function'||!IDS.has(action.cardId)||!action.forecastOnly)return null;
 const expected=action.beastChoiceExpected,wantedCardId=action.deferredSubOptionCardId??action.subOptionCardId,
  branch=wantedCardId?live.subOptions?.find(b=>b.cardId===wantedCardId)
   :(action.subOptionIndex!=null?live.subOptions?.find(b=>b.index===action.subOptionIndex):null),
  targets=[...live.rootTargets||[],...(branch?branch.targets:live.targets)||[]];
 if(action.deferredSubOptionCardId&&!branch||!targets.includes(action.target))return null;
 const {deferredSubOptionCardId,forecastOnly,subOptionIndex,subOptionCardId,subOptionPosition,subOptionCount,...prior}=action,
  selected={...prior,...live,target:action.target,
   ...(branch?{subOptionIndex:branch.index,subOptionCardId:branch.cardId,
    subOptionPosition:live.subOptions.indexOf(branch),subOptionCount:live.subOptions.length}
    :{...(subOptionIndex!=null?{subOptionIndex}:{}),...(subOptionCardId?{subOptionCardId}:{}),
      ...(subOptionPosition!=null?{subOptionPosition}:{}),...(subOptionCount!=null?{subOptionCount}:{})})},
  current=inspect(ctx,selected,cardFor,state.cards);
 if(!current)return null;
 const semantic=e=>{const {mode,forecast,subOptionIndex,subOptionCardId,...rest}=e;return rest;};
 if(!equal(semantic(expected),semantic(current)))return null;
 return {...prior,...live,...require('./plan-commitment').growthActionMetadata(prior),...selected,
  beastChoiceExpected:current,forecastOnly:false,basedOnRevision:state.optionsSeq,
  reason:'取得手牌或腾场已确认；按当前真实分支、野兽目标和槽位重新绑定机变甲虫'};
}
function verify(action,before,after){
 const e=action.beastChoiceExpected,a=before.beastChoiceProof,b=after.beastChoiceProof;
 if(e?.schema!=='beast-choice/v1'||!equal(a?.expected,e)||!equal(a.context,e.context)||!equal(b?.context,e.context))return false;
 const source=a.rows.find(r=>r.id===e.sourceEntityId),deployed=b.rows.find(r=>r.id===e.sourceEntityId),
  target=a.rows.find(r=>r.id===e.targetEntityId),next=b.rows.find(r=>r.id===e.targetEntityId);
 if(!source||!deployed||source.cardId!==e.sourceCardId||deployed.cardId!==e.sourceCardId||source.zone!=='HAND'||deployed.zone!=='PLAY'
  ||source.owner!==e.context.playerId||deployed.owner!==source.owner||source.type!=='MINION'||deployed.type!=='MINION'
  ||!target||!next||target.cardId!==e.targetCardId||next.cardId!==target.cardId||target.owner!==e.targetOwner||next.owner!==target.owner
  ||target.zone!==e.targetBeforeZone||next.zone!=='PLAY'||target.attack!==e.targetBefore.attack||target.health!==e.targetBefore.health
  ||next.attack<target.attack+e.attack||next.health<target.health+e.health||!e.keywords.every(k=>next.keywords[k]===true))return false;
 if(e.consume){const p=a.rows.find(r=>r.id===e.consume.entityId),q=b.rows.find(r=>r.id===e.consume.entityId);
  if(p?.cardId!==e.consume.cardId||q?.cardId!==p.cardId||p.counter!==e.consume.before||q.counter!==e.consume.after)return false;}
 const frame=a.choice?_reqQuilboarCycle().appliedChoiceFrame({
  playerId:e.context.playerId,targetId:e.targetEntityId,subOptionIndex:e.subOptionIndex,
 },a.choice,b.choice):null;
 if(a.choice&&!frame)return false;
 action.beastChoiceReceipt={status:'current-primary-confirmed',branches:e.branches,targetEntityId:e.targetEntityId,
  ...(frame?{appliedLine:frame.line}:{}),unknownCounterConsumption:e.unknownCounterConsumption,trainingLabel:false};return true;
}
module.exports={IDS,definitionMatches,inspect,buildCandidates,buildProspectiveCandidates,capture,validate,resolveForecast,verify};
