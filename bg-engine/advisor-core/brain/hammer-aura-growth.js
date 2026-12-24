'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
// Bind current auras, then delegate their arithmetic and stat callbacks to the
// fixed SDK. Marks are continuous source-owned effects, never permanent buffs.
const IDS=new Set(['BG36_MagicItem_403','BG36_MagicItem_403t']),MARK='BG36_MagicItem_403e',
 frozen=require('../data/card-catalog.json').records,current=require('../data/current-visible-state'),equal=require('node:util').isDeepStrictEqual,
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
function definition(cid,cardFor){const c=cardFor?.(cid),f=frozen[cid];return c?.id===cid&&c.dbfId===f?.identity.dbfId
 &&c.set==='Battlegrounds'&&c.text===(f.printed.templateText??f.printed.text)?c:null;}
function inspect(ctx,cardFor){
 const sources=[],board=[],reject=reason=>({status:'observation-boundary',reason}),rows=(ctx.trinkets||[]).filter(e=>IDS.has(e.cardId));
 for(const e of rows){const c=definition(e.cardId,cardFor),t=e.tags||{},greater=e.cardId.endsWith('403t'),a=t.TAG_SCRIPT_DATA_NUM_1,h=greater?t.TAG_SCRIPT_DATA_NUM_2:0;
  if(!c||c.type!=='Battleground_trinket'||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
   ||t.CONTROLLER!==ctx.playerId||t.BACON_TRINKET!==1||![a,h].every(integer)||!current.currentTag(e,'TAG_SCRIPT_DATA_NUM_1')
   ||greater&&!current.currentTag(e,'TAG_SCRIPT_DATA_NUM_2')||!require('./wandering-spell-link').liveRuleBound(e,c))return reject('hammer-current-source-unobserved');
  sources.push({entityId:id(e),cardId:e.cardId,dbfId:c.dbfId,owner:ctx.playerId,attack:a,health:h});
 }
 sources.sort((a,b)=>a.entityId-b.entityId);
 if(new Set(sources.map(s=>s.entityId)).size!==sources.length)return reject('hammer-current-source-duplicate');
 for(const e of ctx.board||[]){
  const marks=[];if(!sources.length)break;
  if(e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION'||![e.tags.ATK,e.tags.HEALTH].every(integer))return reject('hammer-current-recipient-unobserved');
  const attached=(e.enchantments||[]).filter(m=>m.cardId===MARK);
  if(attached.length!==sources.length)return reject('hammer-current-attachments-unobserved');
  for(const s of sources){const ms=attached.filter(m=>m.originEntityId===s.entityId),m=ms[0],t=m?.sourceTags,
    projected=m?.projectionOnly===true&&m.projectionKind==='hammer-aura'&&equal(m.projectionContext,_reqSpellRuntimeContext().stamp(ctx)),
    a=m?.tagScriptDataNum1,h=m?.tagScriptDataNum2??(s.cardId==='BG36_MagicItem_403'?0:null);
   if(ms.length!==1||a!==s.attack||h!==s.health||!definition(MARK,cardFor)
    ||!projected&&(!m?.entityId||m.attachedEntityId!==id(e)||t?.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.ATTACHED!==id(e)||t.CREATOR!==s.entityId
      ||!['CONTROLLER','ZONE','ATTACHED','CREATOR','TAG_SCRIPT_DATA_NUM_1',...(s.cardId.endsWith('403t')?['TAG_SCRIPT_DATA_NUM_2']:[])].every(k=>current.currentTag({id:m.entityId,cardId:MARK,tags:t,tagSnapshot:m.tagSnapshot,tagSources:m.tagSources,memoryScriptSlots:m.memoryScriptSlots,live:m.live},k))))return reject('hammer-current-attachment-source-unbound');
   marks.push({sourceEntityId:s.entityId,attack:a,health:h});
  }
  board.push({entityId:id(e),cardId:e.cardId,controller:ctx.playerId,attack:e.tags.ATK,health:e.tags.HEALTH,marks});
 }
 return {status:'known',context:_reqSpellRuntimeContext().stamp(ctx),sources,board:board.sort((a,b)=>a.entityId-b.entityId)};
}
function frame(ctx,cardFor){const r=inspect(ctx,cardFor);if(r.status!=='known'||!r.context)return null;const {status,...f}=r;return f;}
function apply(before,draft,candidate,discarded,cards){
 const events=[],reasons=[],cardFor=cid=>cards?.getCard?.(cid,false),played=candidate.action?.kind==='play'
  &&before.hand.find(e=>id(e)===candidate.action.entityId&&e.tags?.CARDTYPE==='MINION'),target=played&&draft.board.find(e=>id(e)===id(played));
 if(!discarded&&!target||!(before.trinkets||[]).some(e=>IDS.has(e.cardId)))return {events,reasons};
 const bound=inspect(before,cardFor);if(bound.status!=='known')return {events,reasons:[bound.reason]};
 const next=require('./state-semantics').makeSearchState({...before,...draft});
 for(const s of bound.sources){const source=next.trinkets.find(e=>id(e)===s.entityId),r=require('./sdk-end-turn').project(next,source,
   {cards,projectedOrder:true,primaryAura:{kind:discarded?'discard':'arrival',targetId:target?id(target):null}});
  if(r.status!=='modeled')return {events,reasons:[r.reason||'hammer-sdk-aura-unmodeled']};
  events.push(...r.events.map(e=>({...e,kind:'current-aura-stats',lifetime:'while-attached',sourceCardId:s.cardId,trigger:'hammer-'+(discarded?'discard':'arrival')})));
  if(discarded){const t=next.trinkets.find(e=>id(e)===s.entityId).tags;
   events.push({kind:'current-aura-quality',lifetime:'while-source-active',sourceEntityId:s.entityId,sourceCardId:s.cardId,
    targetId:'trinket:'+s.entityId,attack:0,health:0,auraAttackDelta:t.TAG_SCRIPT_DATA_NUM_1-s.attack,
    auraHealthDelta:(s.cardId.endsWith('403t')?t.TAG_SCRIPT_DATA_NUM_2:0)-s.health,trigger:'hammer-discard-quality'});
  }
 }
 for(const key of ['board','hand','shop','trinkets','globalInfo','deity','questEntities','questRewardEntities'])if(Object.hasOwn(next,key))draft[key]=next[key];
 return {events,reasons};
}
function expected(before,draft,events,cards){if(!events.some(e=>/^hammer-/.test(e.trigger??'')))return null;
 const cardFor=cid=>cards?.getCard?.(cid,false),a=frame(before,cardFor),b=frame(draft,cardFor);return a&&b?{schema:'current-hammer-aura/v1',before:a,after:b}:null;
}
function capture(state,cardFor){const ctx=_reqSpellRuntimeContext().fromState(state,cardFor);return ctx&&frame(ctx,cardFor);}
function validateAction(state,action,cardFor){const e=action.resourceGrowthExpected?.hammer;return !e||equal(capture(state,cardFor),e.before);}
function verify(e,before,after){return e?.schema==='current-hammer-aura/v1'&&equal(before?.hammerAuraProof,e.before)&&equal(after?.hammerAuraProof,e.after);}
module.exports={IDS,MARK,definition,inspect,frame,apply,expected,capture,validateAction,verify};
