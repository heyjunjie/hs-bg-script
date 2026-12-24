'use strict';
// Observed hand and source-bound generated assignments share the existing
// SDK recruit stat bridge and three operations; no separate planner.
const frozen=require('../data/card-catalog.json').records,current=require('../data/current-visible-state'),
 slots=require('../data/current-script-slots'),equal=require('node:util').isDeepStrictEqual,
 configs=Object.freeze({BG28_838:{mode:'set'},BG31_895:{mode:'highest'},BG34_Treasure_905:{mode:'add-then-double'}}),
 IDS=new Set(Object.keys(configs)),id=e=>e?.id??e?.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0;
const rows=board=>board.map(e=>({id:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,
 attack:e.tags.ATK,health:e.tags.HEALTH})).sort((a,b)=>a.id-b.id);
function definitionMatches(cid,c){const f=frozen[cid];return IDS.has(cid)&&c?.id===cid&&c.dbfId===f.identity.dbfId
 &&c.type==='Battleground_spell'&&c.set==='Battlegrounds'&&c.text===(f.printed.templateText??f.printed.text)
 &&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===n);}
function profile(cid,cards){const f=frozen[cid],config=configs[cid],c=cards?.getCard?.(cid,false),pair=config.mode!=='highest';
 return {cardId:cid,targetType:config.mode==='highest'?'friendly-minion':'live-board-or-tavern-minion',targetPolicy:'current-stat-assignment',
  resources:{gold:c?.cost??f.printed.cost},effect:{kind:'stat-assignment',mode:config.mode,duration:'permanent',
   ...(pair?{attack:f.printed.scriptSlots[0],health:f.printed.scriptSlots[1],parameterSlots:{attack:1,health:2}}:{})},
  steps:['play-from-hand','select-current-minion','observe-assignment-and-cast-callbacks'],executionReady:definitionMatches(cid,c)};
}
function textMatches(text,cid,a,h){const f=frozen[cid],template=f.printed.templateText??f.printed.text;
 return text==null||[template,template.replaceAll('{0}',String(a)).replaceAll('{1}',String(h))].includes(text);}
function inspect(ctx,effect,spell,cardFor){
 if(!IDS.has(spell?.cardId))return {status:'not-applicable'};
 const reject=reason=>({status:'observation-boundary',reasons:[reason]}),c=cardFor(spell.cardId),mode=configs[spell.cardId].mode,
  generated=spell.projectionOnly===true&&spell.castOrigin?.castSource==='trinket',
  a=mode==='highest'?null:generated?c?.scriptNums?.[0]:slots.read(spell,1).value,
  h=mode==='highest'?null:generated?c?.scriptNums?.[1]:slots.read(spell,2).value,t=spell.tags||{};
 if(!definitionMatches(spell.cardId,c)||!generated&&!require('./wandering-spell-link').liveRuleBound(spell,c))return reject('stat-assignment-rule-unbound');
 if(!integer(ctx.playerId)||!ctx.playerId||t.CONTROLLER!==ctx.playerId||!generated&&(t.ZONE!=='HAND'
  ||!current.visible(spell,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']}))
  ||mode!=='highest'&&(!integer(a)||!integer(h)||h===0)
  ||!generated&&!slots.unused(spell,mode==='highest'?1:3))return reject('stat-assignment-current-source-unobserved');
 if(effect?.kind!=='stat-assignment'||effect.mode!==mode||effect.duration!=='permanent'
  ||mode!=='highest'&&(effect.attack!==a||effect.health!==h))return reject('stat-assignment-current-parameters-changed');
 const dependencies=mode==='highest'?rows(ctx.board||[]):[];
 if(mode==='highest'&&(!dependencies.length||dependencies.some(e=>e.controller!==ctx.playerId||e.zone!=='PLAY'||!integer(e.attack)||!integer(e.health)||!e.health)))
  return reject('stat-assignment-highest-board-unobserved');
 return {status:'bound',source:{family:generated?'generated-stat-assignment-primary':'stat-assignment-primary',entityId:id(spell),cardId:spell.cardId,dbfId:c.dbfId,
  owner:ctx.playerId,ruleText:c.text,mode,parameters:mode==='highest'?{}:{TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h},
  ...(generated?{generatedBy:spell.castOrigin}:{}),
  ...(dependencies.length?{dependencies}:{})}};
}
function operation(ctx,source){
 const attack=source.mode==='highest'?Math.max(...ctx.board.map(e=>e.tags.ATK)):source.parameters?.TAG_SCRIPT_DATA_NUM_1,
  health=source.mode==='highest'?Math.max(...ctx.board.map(e=>e.tags.HEALTH)):source.parameters?.TAG_SCRIPT_DATA_NUM_2;
 return integer(attack)&&integer(health)&&health>0?{mode:source.mode==='highest'?'set':source.mode,attack,health}:null;
}
function project(ctx,source,targetId,cardFor,cards=null){
 const reject=reason=>({status:'observation-boundary',reasons:[reason]}),own=ctx.board.find(e=>id(e)===targetId),
  target=own??ctx.shop?.find(e=>id(e)===targetId);
 if(!target||source.mode==='highest'&&!own||!current.visible(target,{types:['MINION'],zones:['PLAY']})
  ||target.tags.CONTROLLER!==(own?ctx.playerId:ctx.botPlayerId)||!integer(target.tags.ATK)||!integer(target.tags.HEALTH)
  ||!integer(target.tags.DAMAGE??0))return reject('stat-assignment-current-target-unobserved');
 const op=operation(ctx,source);if(!op)return reject('stat-assignment-current-highest-unobserved');
 let effectiveOp=op;
 const hammer=require('./hammer-aura-growth');
 if(own&&(ctx.trinkets||[]).some(e=>hammer.IDS.has(e.cardId))){
  const boundHammer=hammer.inspect(ctx,cardFor);
  if(boundHammer.status!=='known')return reject(boundHammer.reason);
  if(source.mode==='highest'&&boundHammer.sources.length)return reject('stat-assignment-highest-hammer-aura-composition-unmodeled');
  if(source.mode==='set'){
   const marks=boundHammer.board.find(r=>r.entityId===targetId)?.marks||[],
    auraAttack=marks.reduce((sum,m)=>sum+m.attack,0),
    auraHealth=marks.reduce((sum,m)=>sum+m.health,0);
   effectiveOp={...op,attack:op.attack+auraAttack,health:op.health+auraHealth};
  }
 }
 const draft=require('./state-semantics').makeSearchState(ctx),prior=JSON.stringify([draft.hand.map(e=>[id(e),e.cardId]),draft.deity,draft.questEntities,draft.questRewardEntities]),
  actual=source.generatedBy?{id:source.entityId,cardId:source.cardId,projectionOnly:true,castOrigin:source.generatedBy,
   tags:{CONTROLLER:ctx.playerId,ZONE:'PLAY',CARDTYPE:'BATTLEGROUND_SPELL'}}:ctx.hand.find(e=>id(e)===source.entityId&&e.cardId===source.cardId),
  r=actual&&require('./sdk-end-turn').project(draft,actual,
   {cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),projectedOrder:true,
    primaryStats:{...effectiveOp,targetId,targetZone:own?'BOARD':'SHOP'}});
 if(r?.status!=='modeled')return reject(r?.reason??'stat-assignment-sdk-primary-unobserved');
 if(prior!==JSON.stringify([draft.hand.map(e=>[id(e),e.cardId]),draft.deity,draft.questEntities,draft.questRewardEntities]))
  draft.flags={...draft.flags,statAssignmentObservationRequired:true};
 return {status:'deterministic',nextState:draft,events:r.events.map(e=>({...e,kind:e.zone==='shop'?'permanent-shop-stats':'permanent-stats',trigger:'sdk-stat-assignment'})),implementation:r.implementation};
}
function verifySource(source,before,after){
 const f=frozen[source.cardId],config=configs[source.cardId];
 if(!config||source.mode!==config.mode||source.dbfId!==f.identity.dbfId||source.ruleText!==(f.printed.templateText??f.printed.text)
  ||!before||!after||before.id!==source.entityId||after.id!==source.entityId||before.cardId!==source.cardId||after.cardId!==source.cardId
  ||before.controller!==source.owner||after.controller!==source.owner||before.zone!=='HAND'
  ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(after.zone)||!['SPELL','BATTLEGROUND_SPELL'].includes(before.cardType)
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(after.cardType))return false;
 const a=source.parameters.TAG_SCRIPT_DATA_NUM_1,h=source.parameters.TAG_SCRIPT_DATA_NUM_2;
 if(config.mode!=='highest'&&(!integer(a)||!integer(h)||slots.captured(before,1)!==a||slots.captured(before,2)!==h))return false;
 return [before,after].every(e=>textMatches(e.cardText,source.cardId,a,h)
  &&Object.entries(e.scriptData||{}).every(([k,v])=>!/^TAG_SCRIPT_DATA_NUM_[1-6]$/.test(k)||v==null
   ||!Object.hasOwn(source.parameters,k)&&v===0&&slots.captured(e,Number(k.slice(-1)))===0
   ||config.mode!=='highest'&&Object.hasOwn(source.parameters,k)&&source.parameters[k]===v));
}
function verifyDependencies(source,observed){return !source.dependencies||source.dependencies.every(e=>{
 const actual=observed?.find(r=>r?.id===e.id);return actual&&['cardId','controller','zone','attack','health'].every(k=>actual[k]===e[k]);
});}
function chooseTarget({sourceEntity,targets,ctx,brain,profile:boundProfile}){
 const held=sourceEntity?.tags?.ZONE==='HAND'&&sourceEntity.tags.CONTROLLER===ctx.playerId,
  pool=[...ctx.board,...(held&&configs[sourceEntity.cardId].mode!=='highest'?ctx.shop:[])],
  value=state=>require('./board-value').evaluateBoardValue(state.board,{...ctx,...state,projectEndTurn:false}).total,
  baseline=value(ctx),candidates=pool.filter(e=>targets.includes(id(e))&&e.tags.CARDTYPE==='MINION').flatMap(e=>{
   const forecast=require('./spell-purchase').previewOwnedCast(sourceEntity,ctx,brain,boundProfile,id(e));
   if(!forecast?.nextState||forecast.status!=='deterministic')return [];
   return [{entityId:id(e),value:value(forecast.nextState)-baseline}];
  }).sort((a,b)=>b.value-a.value||a.entityId-b.entityId);
 return {target:candidates[0]?.entityId??null,supported:!!candidates.length,profile:boundProfile,
  reason:candidates.length?'比较实际属性赋值与当前完整场面变化':'当前没有可完整预测的属性赋值目标',
  audit:{policy:'current-stat-assignment',value:candidates[0]?.value??null,candidates}};
}
// Conditional use policy for an unreceived, known-identity copy. The live
// transition above retains the SDK and actual source/parameter requirements.
function primaryOpportunity(cid,ctx,cards){
 const c=cards?.getCard?.(cid,false);if(!definitionMatches(cid,c))return null;
 const op=operation(ctx,{mode:configs[cid].mode,parameters:{TAG_SCRIPT_DATA_NUM_1:c.scriptNums?.[0],TAG_SCRIPT_DATA_NUM_2:c.scriptNums?.[1]}});
 if(!op)return null;
 const value=board=>require('./board-value').evaluateBoardValue(board,{...ctx,board,projectEndTurn:false}).tempo,
  baseline=value(ctx.board);if(!Number.isFinite(baseline))return null;
 let best=0;
 for(const target of ctx.board){
  const t=target.tags||{};if(!current.visible(target,{types:['MINION'],zones:['PLAY']})||t.CONTROLLER!==ctx.playerId
   ||!integer(t.ATK)||!integer(t.HEALTH)||!t.HEALTH||(t.DAMAGE??0)!==0)continue;
  const attack=op.mode==='set'?op.attack:2*(t.ATK+op.attack),health=op.mode==='set'?op.health:2*(t.HEALTH+op.health);
  if(!integer(attack)||!integer(health)||!health)continue;
  const next=ctx.board.map(e=>id(e)===id(target)?{...e,tags:{...e.tags,ATK:attack,HEALTH:health}}:e),gain=value(next)-baseline;
  if(Number.isFinite(gain))best=Math.max(best,gain);
 }
 return {value:best*.5,basis:'shared-stat-assignment-current-board-use-policy; conditional-unobserved-copy',
  unpriced:['copied-spell-current-parameters-and-extra-cast-callbacks-require-observation',
   'stat-change-callbacks-and-buff-retention-require-observation']};
}
module.exports={IDS,configs,definitionMatches,profile,inspect,project,verifySource,verifyDependencies,chooseTarget,primaryOpportunity};
