'use strict';
const _reqMinionCopy = () => require('./minion-copy');
const timewarped=require('./season15/timewarped-discard');
const families={BG36_106:'sdk-cutthroat-discard',BG36_097:'sdk-mindbender-discard',BGFYM_005:'sdk-growing-deity-discard',
 [timewarped.TUMOR]:'sdk-timewarped-tumor-discard',[timewarped.PRIEST]:'sdk-timewarped-voidpriest-discard'},FAMILIES=new Set(Object.values(families)),
 IDS=new Set(Object.keys(families).flatMap(id=>[id,id+'_G'])),frozen=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),equal=require('node:util').isDeepStrictEqual,
 SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),id=e=>e.id??e.entityId;
const seasonFor=card=>require('../data/season-card-data').seasonCardData(card?.clientBuild);
function definition(cardId,cards){
 const c=cards?.getCard?.(cardId,false),f=(seasonFor(c)?.catalog.records??frozen)[cardId];
 return IDS.has(cardId)&&c?.id===cardId&&c.dbfId===f?.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===(f.printed.templateText??f.printed.text)?c:null;
}
function originalParameters(cardId,cards){
 const card=definition(cardId,cards),season=seasonFor(card);
 const signature=season?.catalog.sources['hsjson-260747']?.sha256??SOURCE;
 return cards?.cardsSource?.immutable===true&&cards.cardsSource.sha256===signature&&card
  ?Array.from({length:6},(_,i)=>(season?.catalog.records??frozen)[cardId].printed.scriptSlots[i]??null):null;
}
function originalSource(e,owner,cards){
 return IDS.has(e?.cardId)&&e.nativeBattlecryObservation?.schema==='current-discard-growth-parameters/v1'
  ?_reqMinionCopy().originalParameterSource(e,owner,cards):null;
}
function mergedAphlassParameters(origins,owner,cards){
 const normal=originalParameters('BGFYM_005',cards),golden=originalParameters('BGFYM_005_G',cards);
 if(!normal||!golden)return null;
 let applied=null;
 for(const origin of origins){
  if(origin.cardId!=='BGFYM_005'||!current.visible(origin,{types:['MINION'],zones:['PLAY','HAND']}))return null;
  const next=[1,2].map(n=>slots.read(origin,n).value),history=[3,4].map(n=>slots.read(origin,n).value);
  if(next.every((value,i)=>value===normal[i])&&history.every(value=>value===null||value===0))continue;
  // The observed merge preserves one applied board history. Its last applied
  // pair and the golden base together determine the next discard's payout.
  if(applied||origin.tags.ZONE!=='PLAY'||origin.tags.CONTROLLER!==owner
   ||!history.every(integer)||!next.every((value,i)=>value===normal[i]+history[i]))return null;
  applied=history;
 }
 const history=applied??[0,0];
 return [golden[0]+history[0],golden[1]+history[1],...history];
}
function mergedAphlassSource(e,owner,cards){
 if(e?.cardId!=='BGFYM_005_G'||!require('./triple-reward').mergedFormSource(e,owner))return false;
 const base=originalParameters(e.cardId,cards),history=[3,4].map(n=>slots.read(e,n).value);
 return !!base&&history.every(integer)&&[1,2].every((n,i)=>slots.read(e,n).value===base[i]+history[i]);
}
function inspect(ctx,e,cards,{zone='PLAY'}={}){
 const c=e&&definition(e.cardId,cards);
 if(c&&timewarped.kindFor(e.cardId))return timewarped.inspect(ctx,e,c);
 const f=frozen[e?.cardId],a=e&&slots.read(e,1).value,h=e&&slots.read(e,2).value,
  template=f?.printed.templateText??f?.printed.text,live=plain(e?.tags?.CARDTEXT??e?.cardText??c?.text);
 if(!c||!(current.visible(e,{zones:[zone]})||_reqMinionCopy().historyCopySource(e,ctx.playerId)
  ||originalSource(e,ctx.playerId,cards)||mergedAphlassSource(e,ctx.playerId,cards))
  ||e.tags.CONTROLLER!==ctx.playerId||e.tags.ZONE!==zone
  ||['SILENCED','DORMANT'].some(k=>require('../data/current-activity').read(e,k).value!==false)
  ||![a,h,e.tags.ATK,e.tags.HEALTH].every(integer)
  ||![plain(template),plain(template?.replaceAll('{0}',String(a)).replaceAll('{1}',String(h)))].includes(live))return null;
 const base=e.cardId.replace(/_G$/,'');return {family:families[base],base,entityId:id(e),cardId:e.cardId,dbfId:c.dbfId,owner:ctx.playerId,
  attack:a,health:h,attackBefore:e.tags.ATK,healthBefore:e.tags.HEALTH,ruleText:template,liveText:live};
}
function apply(before,draft,e,discarded,cards,{copyCapacityBound=true}={}){
 const kind=timewarped.kindFor(e.cardId),empty={events:[],sources:[],reasons:[]};
 if(kind==='tumor'&&discarded.tags.CARDTYPE!=='MINION')return empty;
 const source=inspect(before,e,cards),deity=require('./deity-state');
 if(!source)return {reasons:['sdk-current-discard-source-unobserved'],events:[],sources:[]};
 if(['BG36_106','BGFYM_005'].includes(source.base)&&(!deity.deityReady(draft.deity)||draft.deity.playerId!==before.playerId))
  return {reasons:['cutthroat-current-deity-unobserved'],events:[],sources:[]};
 if(kind==='voidpriest'&&source.remaining===0)return {...empty,sources:[source]};
 if(kind==='voidpriest'&&!copyCapacityBound)return {...empty,reasons:['timewarped-discard-copy-order-unobserved']};
 const body=kind?timewarped.victimBody(discarded,source,cards):{entityId:id(discarded),cardId:discarded.cardId};
 if(!body)return {...empty,reasons:['timewarped-discard-carried-state-unobserved']};
 if(kind==='voidpriest'&&discarded.tags.CARDTYPE==='MINION'&&draft.hand.length<draft.handMax){
  const copies=require('./copy-eligibility');
  if(copies.copyEligibility(discarded,cards).eligible
   &&(copies.eligibleCopies([...draft.board,...draft.hand],body.cardId,cards).length+1>=copies.requiredCopies(draft,discarded,cards)
    ||require('./triple-reward').mixedElementalAcquisition(discarded,draft,cards,{copiesArriving:1})))
   return {...empty,reasons:['timewarped-discard-copy-merge-unobserved']};
 }
 const held=new Set(draft.hand.map(id));
 const next=require('./state-semantics').makeSearchState({...before,...draft},{shareLiveObservations:true}),
  result=require('./sdk-end-turn').project(next,next.board.find(n=>id(n)===source.entityId),{cards,projectedOrder:true,
   primaryDiscard:{attack:source.attack,health:source.health,discarded:body,
    ...(kind?{kind,remaining:source.remaining,max:source.max}:{}),}});
 if(result.status!=='modeled')return {reasons:[result.reason||'cutthroat-sdk-discard-unobserved'],events:[],sources:[]};
 if(!kind)next.board=next.board.map(row=>{
  if(id(row)!==source.entityId)return row;
  const pair=[1,2].map(n=>slots.read(row,n).value);
  if(pair[0]===source.attack&&pair[1]===source.health)return row;
  const rendered=source.ruleText.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1])),
   projected={...row,tags:{...row.tags,
    ...(row.tags.CARDTEXT!=null&&row.tags.CARDTEXT!==source.ruleText?{CARDTEXT:rendered}:{})},
    ...(row.cardText!=null&&row.cardText!==source.ruleText?{cardText:rendered}:{})};
  const changes={1:pair[0],2:pair[1],...(source.base==='BGFYM_005'
   ?{3:slots.read(row,3).value,4:slots.read(row,4).value}:{})},
   event={type:'known-native-discard-parameter-change',before:[source.attack,source.health],after:pair},
   advanced=_reqMinionCopy().advanceCopiedParameters(e,projected,changes,event);
  return _reqMinionCopy().advanceOriginalParameters(e,advanced,changes,event,cards);
 });
 if(kind==='voidpriest')for(const row of next.hand.filter(row=>!held.has(id(row)))){
  if(row.cardId!==body.cardId)return {...empty,reasons:['timewarped-discard-copy-merge-unobserved']};
  row.sdkArrivalCallbacksApplied=true;
  row.projectionFromEntityId=body.entityId;
  if(body.resilient)row.tags.KEYWORD_RESILIENT=1;
 }
 const arrivals=kind==='voidpriest'?next.hand.filter(row=>!held.has(id(row))).length:0;
 const events=result.events.map(event=>({...event,kind:event.kind??'permanent-stats',trigger:'sdk-discard-growth'}));
 for(const key of ['board','hand','shop','deity','globalInfo','questEntities','questRewardEntities','trinkets'])if(Object.hasOwn(next,key))draft[key]=next[key];
 return {events,sources:[source],reasons:[],...(kind?{timewarped:timewarped.outcome(source,body,arrivals),arrivals}:{} )};
}
function validateAction(state,action,cardFor){
 const sources=action.resourceGrowthExpected?.sources?.filter(s=>FAMILIES.has(s.family))||[];if(!sources.length)return true;
 const ctx=require('./spell-runtime-context').fromState(state,cardFor);if(!ctx)return false;
 return sources.every(s=>equal(s,inspect(ctx,ctx.board.find(e=>id(e)===s.entityId),{getCard:cardFor})));
}
module.exports={IDS,FAMILIES,originalParameters,originalSource,mergedAphlassParameters,mergedAphlassSource,inspect,apply,validateAction};
