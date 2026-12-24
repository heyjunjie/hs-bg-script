'use strict';

// Use the pinned SDK's gem application and callbacks, with its local recruit/
// combat phase correction; Crone's multiplier is combat-only.
// The planner prices the resulting board, never a guide-name or flat bonus.
const sdk=require('./sdk-end-turn'),{battlecryRepeats}=require('./battlecry-repeat');
const dauntlessIds=new Set(['BG37_035','BG37_035_G']);
const IDS=new Set(['BG25_155','BG25_155_G','BG37_Giant_812','BG37_Giant_812_G',...dauntlessIds]);
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const services=new WeakMap();
function forCardFunction(cardFor){
 if(!services.has(cardFor))services.set(cardFor,{getCard:cardFor});
 return services.get(cardFor);
}
function forecast(node,source,cards,{zone='HAND',replays=1,random=null}={}){
 const boundary=reason=>({status:'observation-boundary',reason});
 if(!IDS.has(source?.cardId))return boundary('automatic-gem-battlecry-not-applicable');
 source=(zone==='HAND'?node.hand:node.board)?.find(e=>e.id===source.id&&e.cardId===source.cardId);
 const c=source&&cards.getCard(source.cardId,false),gold=source?.cardId.endsWith('_G'),n=gold?4:2;
 const warped=source?.cardId.startsWith('BG37_Giant_812');
 const dauntless=dauntlessIds.has(source?.cardId);
 const current=(warped||dauntless)&&require('../data/season-card-data').seasonCardData(260747).catalog.records[source.cardId];
 if(dauntless&&current&&!current.printed?.mechanics?.includes('BATTLECRY'))return boundary('automatic-gem-battlecry-not-applicable');
 const amount=warped?require('../data/current-script-slots').read(source,1).value:n;
 if(warped&&(!valid(amount)||!amount))return boundary('automatic-gem-current-amount-unobserved');
 if(!source||source.tags.CONTROLLER!==node.playerId||source.tags.ZONE!==zone
  ||source.tags.CARDTYPE!=='MINION'||source.tags.SILENCED||source.tags.DORMANT
  ||((warped||dauntless)?c?.clientBuild!==260747||node.mode!=='solo'||c.dbfId!==current.identity.dbfId||c.text!==current.printed.templateText
    :c?.dbfId!==(gold?101595:101594)||c.text!==`<b>战吼：</b>本随从对你的所有其他随从各使用${n}张<b>鲜血宝石</b>。`)
  ||source.tags.CARDTEXT!=null&&source.tags.CARDTEXT!==c.text)return boundary('automatic-gem-source-unbound');
 if(!node.bloodGemStats||!['attack','health'].every(k=>valid(node.bloodGemStats[k])&&node.bloodGemStats[k]>=1))
  return boundary('automatic-gem-current-strength-unobserved');
 const repeats=battlecryRepeats(node,id=>cards.getCard(id,false),{replays,source});
 if(repeats.status!=='known')return repeats;
 const draft={...node,board:structuredClone(node.board),hand:structuredClone(node.hand),
  trinkets:structuredClone(node.trinkets||[]),globalInfo:{...node.globalInfo},handMax:node.handMax??10};
 if(zone==='HAND'){
  draft.hand=draft.hand.filter(e=>e.id!==source.id);
  draft.board.push({...structuredClone(source),tags:{...source.tags,ZONE:'PLAY',ZONE_POSITION:draft.board.length+1}});
 }
 const played=draft.board.find(e=>e.id===source.id);
 if(dauntless){
  const cardFor=id=>cards.getCard(id,false);
  const tribes=draft.board.map(e=>require('../data/current-effective-races').read(e,draft,cardFor)?.races);
  if(tribes.some(r=>!r)||!require('./tribal-battlecry').bonusKeywordRoster(draft.board,{cardFor,clientBuild:260747,requireKnown:true}))
   return boundary('dauntless-current-tribes-or-keywords-unobserved');
  if(!random&&tribes.filter(r=>r.includes('QUILBOAR')||r.includes('ALL')).length>1){
   if(zone!=='HAND')return boundary('dauntless-random-quilboar-unobserved');
   const pending=[[]],outcomes=[];
   while(pending.length){
    const choices=pending.shift();
    const result=forecast(node,source,cards,{zone,replays,random:{choices,offset:0}});
    if(result.status==='random-branch'){
     if(pending.length+outcomes.length+result.choiceCount>64)return boundary('dauntless-random-quilboar-unobserved');
     for(let i=0;i<result.choiceCount;i++)pending.push([...choices,i]);
    }else if(result.status==='known')outcomes.push(result);
    else return result;
   }
   return {...outcomes[0],nextState:null,board:null,events:[],randomRecipients:outcomes.map(o=>o.recipients)};
  }
 }
 const priorBoard=dauntless?structuredClone(draft.board):node.board.filter(e=>e.id!==source.id);
 const result=sdk.project(draft,played,{cards,projectedOrder:true,random,primaryBattlecry:{count:repeats.count}});
 if(result.status!=='modeled')return result;
 const recipients=priorBoard.map(e=>{
  const next=draft.board.find(x=>x.id===e.id);
  return {entityId:e.id,cardId:e.cardId,attack:next.tags.ATK-e.tags.ATK,health:next.tags.HEALTH-e.tags.HEALTH};
 });
 if(recipients.some(e=>![e.attack,e.health].every(valid)))return boundary('automatic-gem-result-unbound');
 return {status:'known',sourceEntityId:source.id,sourceCardId:source.cardId,owner:node.playerId,
  count:repeats.count,repeatSources:repeats.sources,consumed:repeats.consumed,
  gemStats:{...node.bloodGemStats},recipients,board:draft.board,nextState:draft,events:result.events};
}
const expectedOf=f=>({status:f.status,sourceEntityId:f.sourceEntityId,sourceCardId:f.sourceCardId,owner:f.owner,
 count:f.count,repeatSources:f.repeatSources,consumed:f.consumed,gemStats:f.gemStats,recipients:f.recipients,
 ...(f.randomRecipients?{randomRecipients:f.randomRecipients}:{})});
function bindCandidate(candidate,ctx,brain,{prospectiveForecast=null}={}){
 if(candidate.action.kind!=='play'||candidate.action.target!=null||!IDS.has(candidate.addBoard?.cardId))return null;
 const cid=candidate.addBoard.cardId,id=candidate.action.entityId;
 const forecasts=new WeakMap(),inspect=node=>{
  if(!forecasts.has(node))forecasts.set(node,forecast(node,{id,cardId:cid},brain.cards));
  return forecasts.get(node);
 };
 let initial=inspect(ctx);
 // A shop minion is only a prospective play after the actual buy transition.
 if(initial.status!=='known'){
  const shop=ctx.shop?.find(e=>e.id===id&&e.cardId===cid);
  if(!shop)return null;
  const acquired={...shop,tags:{...shop.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}};
  initial=prospectiveForecast??forecast({...ctx,hand:[...ctx.hand,acquired]},acquired,brain.cards);
  if(initial.status!=='known')return null;
 }
 const actionForState=node=>{const f=inspect(node),base=candidate.actionForState?candidate.actionForState(node):candidate.action;
  return base&&f.status==='known'?{...base,automaticGemExpected:expectedOf(f),
   growthRouteIds:[...new Set([...(base.growthRouteIds||[]),'observed-automatic-gem-growth'])],
   reason:'把当前宝石质量与战吼倍率兑现为保留场面的永久属性'}:null;};
 return {...candidate,action:actionForState(ctx)||candidate.action,terminal:!!initial.randomRecipients,utility:0,
  terminalForState:node=>!!inspect(node).randomRecipients||!!candidate.terminalForState?.(node),
  growthRouteIds:[...(candidate.growthRouteIds||[]),'observed-automatic-gem-growth'],
  validate:node=>{const f=inspect(node);return f.status==='known'
   &&(!candidate.validate||candidate.validate(node,{automaticGemForecast:f}));},actionForState,
  apply:(draft,node)=>{
   const f=inspect(node);if(f.status!=='known'||candidate.apply?.(draft,node)===false)return false;
   if(f.randomRecipients)return true;
   // Payment and board-entry effects already belong to this draft. Reuse the
   // cached node preview only when the pre-grant state matches it exactly.
   const equal=require('node:util').isDeepStrictEqual,rawSource=node.hand?.find(e=>e.id===id&&e.cardId===cid),
    expectedPlayed=rawSource&&{...rawSource,tags:{...rawSource.tags,ZONE:'PLAY',ZONE_POSITION:node.board.length+1}},
    unchanged=!!expectedPlayed&&equal(draft.board,[...node.board,expectedPlayed])
     &&equal(draft.hand,node.hand.filter(e=>e.id!==id))&&equal(draft.trinkets||[],node.trinkets||[])
     &&equal(draft.bloodGemStats,node.bloodGemStats)&&equal(draft.globalInfo||{},node.globalInfo||{});
   let events=f.events;
   if(unchanged){
    draft.board=structuredClone(f.nextState.board);draft.hand=structuredClone(f.nextState.hand);
    draft.trinkets=structuredClone(f.nextState.trinkets);draft.globalInfo=structuredClone(f.nextState.globalInfo);
   }else{
    const played=draft.board.find(e=>e.id===id&&e.cardId===cid),
     result=sdk.project(draft,played,{cards:brain.cards,projectedOrder:true,primaryBattlecry:{count:f.count}});
    if(result.status!=='modeled')return result;
    events=result.events;
   }
   if(f.consumed.length)draft.trinkets=draft.trinkets.map(e=>f.consumed.some(s=>s.entityId===e.id)
    ?{...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:0},scriptDataNum1:0}:e);
   draft.transitionEvents=[...(draft.transitionEvents||[]),...events.map(e=>({sourceId:String(e.sourceEntityId??id),targetId:String(e.targetId),
    effectId:`automatic-gem:${id}`,phase:'recruit',lifetime:e.lifetime??'permanent',attack:e.attack??0,health:e.health??0,
    benefit:(e.attack??0)+(e.health??0),uncertainty:'deterministic'}))];
   return true;
  }};
}
function validateAction(state,action,cardFor,cards=null){
 const ctx=require('./spell-runtime-context').fromState(state,cardFor);
 if(!ctx)return false;
 const f=forecast(ctx,state.entities.get(action.entityId),cards??forCardFunction(cardFor));
 return f.status==='known'&&require('node:util').isDeepStrictEqual(expectedOf(f),action.automaticGemExpected);
}
function verify(action,before,after){
 const e=action.automaticGemExpected,a=before?.entity,b=after?.entity;
 return verifyGrowth(e,before,after,a,b);
}
function verifyGrowth(e,before,after,a,b,{zone='HAND',replays=1}={}){
 return e?.status==='known'&&a?.id===e.sourceEntityId&&a.cardId===e.sourceCardId&&a.zone===zone
  &&b?.id===a.id&&b.cardId===a.cardId&&b.zone==='PLAY'&&a.controller===e.owner&&b.controller===e.owner
  &&require('./battlecry-repeat').verifyRepeatSources(e,before.tribalBattlecryModifiers,after.tribalBattlecryModifiers,e.owner,{replays})
  &&(e.randomRecipients??[e.recipients]).some(recipients=>recipients.every(r=>{
   const old=before.boardStats?.[r.entityId]??(r.entityId===a.id?[a.attack,a.health]:null),next=after.boardStats?.[r.entityId];
   return old&&next&&after.boardMinions?.some(x=>x.id===r.entityId&&x.cardId===r.cardId)
    &&(e.randomRecipients?next[0]===old[0]+r.attack&&next[1]===old[1]+r.health
     :next[0]>=old[0]+r.attack&&next[1]>=old[1]+r.health);
  }));
}
module.exports={IDS,forecast,expectedOf,bindCandidate,validateAction,verify,verifyGrowth,forCardFunction};
