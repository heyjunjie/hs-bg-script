'use strict';
const _modUtil = require('node:util');
const _reqPlayedDragonGrowth = () => require('./played-dragon-growth');
// The fixed 1.1.773 selector samples living recipients without replacement.
// Unknown subsets use the shared complete-transition native enumerator.
const integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e.id??e.entityId;
// The pinned native stat update may change other recipients or a quest.
// Only its independent stat operations can share one replay per subset.
const crossRecipientStats=/^(?:BG26_966|BG21_036|TB_BaconShop_HERO_39_Buddy|TB_BaconShop_HERO_29_Buddy)(?:_G)?$/;
function independentRecipientOrder(ctx,sdk){
 return !ctx.questEntities?.length&&ctx.board.every(e=>!crossRecipientStats.test(e.cardId)
  &&typeof sdk.mappings[e.cardId]?.onStatsChanged!=='function');
}
function recipientSubsets(ids,count){
 if(count===0)return [[]];
 return ids.slice(0,ids.length-count+1).flatMap((id,i)=>recipientSubsets(ids.slice(i+1),count-1)
  .map(rest=>[id,...rest]));
}
function inspect(state){
 const board=state.board||[],owner=state.playerId;
 if(!integer(owner)||owner<=0||board.length>7
  ||new Set(board.map(id)).size!==board.length||board.some(e=>!integer(id(e))||id(e)<=0
   ||e.tags?.CONTROLLER!==owner||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION'||e.tags.DORMANT
   ||e.tags.TAG_ONE_TURN_EFFECT===1||e.expiresAt!=null
   ||e.tags.DAMAGE!=null&&(!integer(e.tags.DAMAGE)||e.tags.DAMAGE>=e.tags.HEALTH)||![e.tags.ATK,e.tags.HEALTH].every(integer)||e.tags.HEALTH<=0))
  return {status:'observation-boundary',reasons:['four-friendly-current-recipients-or-cardinality-unproved']};
 return {status:'bound',ids:board.map(id),count:Math.min(4,board.length),exact:board.length<=4};
}
function apply(ctx,effect,{spell,cardFor,cards}={}){
 const selection=inspect(ctx),initial=effect.fourSelection;
 if(selection.status!=='bound')return selection;
 if(initial&&(!_modUtil.isDeepStrictEqual(initial.ids,selection.ids)||initial.count!==selection.count))
  return {status:'observation-boundary',reasons:['four-friendly-repeat-recipient-footprint-changed']};
 const random=ctx.fourPrimaryRandom??effect.fourPrimaryRandom;
 const sdk=require('./sdk-end-turn');
 const independent=(!random&&selection.exact||random?.fourPrimarySubsets)&&independentRecipientOrder(ctx,sdk.sdk());
 if(!random&&selection.count>1&&!independent)return {status:'deterministic',nextState:{...ctx},events:[]};
 const subset=independent?selection.exact?[...selection.ids]
  :sdk.pickProjected(recipientSubsets(selection.ids,selection.count),random,{probabilityKnown:false}):null;
 const remaining=[...selection.ids],selected=subset??[];
 // The SDK draws the complete ordered set first, then modifies each target
 // in that draw order. Even a board of at most four has an unknown order.
 while(selected.length<selection.count){
  const target=sdk.pickProjected(remaining,random,{probabilityKnown:false});
  selected.push(target);remaining.splice(remaining.indexOf(target),1);
 }
 const cache=independent&&!selection.exact?ctx.fourPrimaryCache:null;
 if(cache?.verified&&cache.board===ctx.board&&cache.spellId===id(spell)&&cache.attack===effect.attack&&cache.health===effect.health){
  const sel=new Set(selected);
  const next={...ctx,board:ctx.board.map(e=>sel.has(id(e))?{...e,tags:{...e.tags,ATK:e.tags.ATK+effect.attack,HEALTH:e.tags.HEALTH+effect.health}}:e)};
  delete next.fourPrimaryCache;
  const events=selected.map(targetId=>({kind:'permanent-stats',zone:'board',targetId,attack:effect.attack,health:effect.health,
   lifetime:'permanent',primarySpellEffect:true,sourceEntityId:id(spell),sourceCardId:spell.cardId,trigger:'four-friendly-primary'}));
  return {status:'deterministic',nextState:next,events,implementation:cache.implementation};
 }
 const raw=require('./hand-keyword-primary').projectNative(ctx,{kind:'stats',attack:effect.attack,health:effect.health,duration:'permanent'},null,spell,cardFor,
  {cards,stats:true,applyKeyword:false,statOperations:selected.map(targetId=>({targetId,targetZone:'BOARD',attack:effect.attack,health:effect.health}))});
 if(cache&&!cache.verified&&!cache.failed){
  const sel=new Set(selected),mappings=sdk.sdk().mappings;
  const ok=raw?.status==='deterministic'&&!raw.nextState?.flags?.handKeywordObservationRequired
   &&!ctx.questRewardEntities?.length
   &&!(ctx.trinkets||[]).some(e=>typeof mappings[e.cardId]?.onStatsChanged==='function')
   &&!(ctx.heroPowers||[]).some(e=>typeof mappings[e.cardId]?.onStatsChanged==='function')
   &&[effect.attack,effect.health].every(integer)
   &&raw.events?.length===selected.length&&raw.events.every(e=>e.primarySpellEffect===true&&e.kind==='permanent-stats'&&e.zone==='board')
   &&raw.nextState?.board?.length===ctx.board.length
   &&raw.nextState.board.every((after,i)=>{const before=ctx.board[i],hit=sel.has(id(before));
    return id(after)===id(before)&&after.tags?.ATK===before.tags.ATK+(hit?effect.attack:0)&&after.tags?.HEALTH===before.tags.HEALTH+(hit?effect.health:0);});
  if(ok)Object.assign(cache,{verified:true,board:ctx.board,spellId:id(spell),attack:effect.attack,health:effect.health,implementation:raw.implementation});
  else cache.failed=true;
 }
 let result=raw;
 if(result.nextState&&Object.hasOwn(result.nextState,'fourPrimaryCache')){
  const clean={...result.nextState};delete clean.fourPrimaryCache;
  result={...result,nextState:clean};
 }
 return {...result,events:(result.events||[]).map(event=>event.primarySpellEffect?{...event,trigger:'four-friendly-primary'}:event)};
}
function decorate(result,before,effect,selection){
 if(!result.nextState)return result;
 const casts=result.castCount??1,totals=new Map(),primaries=(result.events||[]).filter(event=>event.primarySpellEffect&&event.trigger==='four-friendly-primary'),
  sources=[...new Map(primaries.map(event=>[event.sourceEntityId,event.sourceCardId])).entries()],
  source=selection.sourceEntityId!=null?[selection.sourceEntityId,selection.sourceCardId]:sources.length===1?sources[0]:null;
 for(const event of primaries){
  if(!source||event.sourceEntityId!==source[0]||event.sourceCardId!==source[1])continue;
  const prior=totals.get(event.targetId)??{attack:0,health:0,count:0};
  totals.set(event.targetId,{attack:prior.attack+event.attack,health:prior.health+event.health,count:prior.count+1});
 }
 const primaryKnown=selection.count===0||totals.size>0,
  rows=before.board.map(e=>{const next=result.nextState.board.find(n=>id(n)===id(e)),primary=totals.get(id(e))??{attack:0,health:0,count:0};
   return {entityId:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,
    before:{attack:e.tags.ATK,health:e.tags.HEALTH,damage:e.tags.DAMAGE??null},
    ...(primaryKnown?{primary}:{}),secondary:{attack:next.tags.ATK-e.tags.ATK-primary.attack,health:next.tags.HEALTH-e.tags.HEALTH-primary.health}};});
 const fourRecipients={count:selection.count,castCount:casts,selection:selection.exact?'exact-visible-set':'unobserved-subset',
  attack:effect.attack,health:effect.health,primaryKnown,order:primaryKnown?'represented-native-order':'unobserved-order',rows};
 return {...result,fourRecipients,...(!primaryKnown?{status:'observation-boundary',knownPrefix:true,
  reasons:[...(result.reasons||[]),'four-friendly-recipient-order-unobserved',...(!selection.exact?['four-friendly-subset-selection-unobserved']:[])]}:{} )};
}
function verify(expected,before,after,source,scope,{playedExpected,playedBefore,playedAfter,primaryReceipt}={}){
 const x=expected.fourRecipients;
 const casts=expected.castCount;
 if(!x||!Number.isSafeInteger(casts)||casts<1||casts>32||(x.castCount??1)!==casts||source?.effectKind!=='stats-four-friendly'||source.attack!==x.attack||source.health!==x.health
  ||![x.attack,x.health].every(integer)||!Array.isArray(x.rows)||x.rows.length>7||x.count!==Math.min(4,x.rows.length)
  ||new Set(x.rows.map(r=>r.entityId)).size!==x.rows.length
  ||x.selection!==(x.rows.length<=4?'exact-visible-set':'unobserved-subset')
  ||x.selection==='unobserved-subset'&&!x.primaryKnown&&scope!=='known-prefix-only')return false;
 if(!x.primaryKnown&&playedExpected&&(x.selection==='unobserved-subset'||x.order==='unobserved-order')){
  const frames=_reqPlayedDragonGrowth(),equal=_modUtil.isDeepStrictEqual,plans=playedExpected.fourPrimaryOutcomes;
  if(playedExpected.scope!=='represented-full-transition'||!Array.isArray(plans)||plans.length!==playedExpected.outcomes.length
   ||!equal(playedBefore?.context,playedExpected.context)||!equal(playedAfter?.context,playedExpected.context)
   ||!frames.matches(playedExpected.before,playedBefore.frame))return false;
  return plans.some((plan,index)=>{
   const frame=playedExpected.outcomes[index];if(!frames.matches(frame,playedAfter.frame))return false;
   const rows=x.rows.map(row=>{const current=frame.find(entity=>entity.id===row.entityId),
    primary=plan.find(primary=>primary.entityId===row.entityId)??{attack:0,health:0,count:0};
    return current&&{...row,primary,secondary:{attack:current.attack-row.before.attack-primary.attack,health:current.health-row.before.health-primary.health}};});
   return rows.every(Boolean)&&verify({...expected,fourRecipients:{...x,primaryKnown:true,rows}},before,after,source,
    'known-cast-chain',{primaryReceipt});
  });
 }
 const base=require('./bounty-repeat').castCount(expected.sources||[]),
  extra=(expected.sources||[]).filter(s=>s.family==='first-spell-repeat').reduce((n,s)=>n+s.extraCasts,0);
 if(casts!==base+extra)return false;
 const ids=x.rows.map(r=>r.entityId).sort((a,b)=>a-b);
 for(const snap of [before,after]){
  const board=snap.guideFourBoard;
  if(!Array.isArray(board)||board.length!==ids.length||new Set(board.map(e=>e?.id)).size!==ids.length
   ||board.map(e=>e?.id).sort((a,b)=>a-b).some((id,i)=>id!==ids[i]))return false;
 }
 const primaryByTarget=primaryReceipt&&new Map(primaryReceipt.recipients.map(row=>[row.entityId,row]));
 let selected=0;
 for(const row of x.rows){
  const a=before.guideFourBoard.find(e=>e?.id===row.entityId),b=after.guideFourBoard.find(e=>e?.id===row.entityId);
  if(!a||!b||a.cardId!==row.cardId||b.cardId!==a.cardId||row.controller!==source.owner
   ||[a,b].some(e=>e.controller!==source.owner||e.zone!=='PLAY'||e.cardType!=='MINION'||e.dormant
    ||e.oneTurnEffect===1||e.damage!=null&&(!integer(e.damage)||e.damage>e.health))
   ||![a.attack,a.health,b.attack,b.health,row.before?.attack,row.before?.health,row.secondary?.attack,row.secondary?.health].every(integer)
   ||a.attack!==row.before.attack||a.health!==row.before.health
   ||[a,b].some(e=>(e.damage??null)!==(row.before.damage??null)))return false;
  const da=b.attack-a.attack-row.secondary.attack,dh=b.health-a.health-row.secondary.health;
  if(primaryByTarget){
   const primary=primaryByTarget.get(row.entityId);
   if(da!==(primary?.attack??0)||dh!==(primary?.health??0))return false;
  }
  if(x.primaryKnown){
   const primary=row.primary;
   if(!primary||![primary.attack,primary.health,primary.count].every(integer)||primary.count>casts
    ||da!==primary.attack||dh!==primary.health||x.selection==='exact-visible-set'&&primary.count!==casts)return false;
   selected+=primary.count;continue;
  }
  if(x.attack===0&&x.health===0){if(da!==0||dh!==0)return false;continue;}
  const count=x.attack>0?da/x.attack:dh/x.health;
  if(!integer(count)||count>casts||da!==count*x.attack||dh!==count*x.health||x.selection==='exact-visible-set'&&count!==casts)return false;
  selected+=count;
 }
 return !x.primaryKnown&&x.attack===0&&x.health===0||selected===x.count*casts;
}
// Separate the selected spell's primary attachments from aggregated board
// deltas that may contain other callbacks in the same cast.
function capturePrimary(state,action,rows){
 const applied=require('./stat-attachment-receipt').capture(state,action,rows);
 if(applied)return {line:applied.line,applied};
 const mark=action.cardId+'e',owner=state.humanPlayer?.()?.playerId,
  visible=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),
  marks=rows.flatMap(e=>{
   const t=e.tags;
   if(e.cardId!==mark||t.CREATOR!==action.entityId||t.CONTROLLER!==owner
    ||!visible.visible(e,{types:['ENCHANTMENT'],zones:['PLAY']})
    ||!['ATTACHED','CREATOR','CREATOR_DBID'].every(key=>visible.currentTag(e,key)))return [];
   const attack=slots.read(e,1).value,health=slots.read(e,2).value;
   return [attack,health].every(integer)?[{entityId:e.id,targetId:t.ATTACHED,dbfId:t.CREATOR_DBID,
    attack,health,line:e.tagSnapshot.line}]:[];
  });
 return {line:state.parser?.lineNumber,marks};
}
function observedPrimary(x,before,after,source,action){
 const a=before.fourFriendlyPrimaryProof,b=after.fourFriendlyPrimaryProof;
 if(!a||!b||!integer(a.line)||!(b.line>a.line)||!x?.count||!(x.attack+x.health>0))return null;
 const applied=a.applied||b.applied;
 let marks;
 if(applied){
  marks=require('./stat-attachment-receipt').heldMarks(action,a.applied,b.applied,source.owner);
  if(!marks)return null;
 }else{
  const oldIds=new Set(a.marks.map(mark=>mark.entityId));
  marks=b.marks.filter(mark=>!oldIds.has(mark.entityId)&&mark.line>a.line&&mark.line<=b.line)
   .map(mark=>({...mark,attachmentIds:[mark.entityId]}));
 }
 const recipients=new Map(),byTarget=new Map(x.rows.map(row=>[row.entityId,row]));
 let count=0;
 for(const mark of marks){
  const r=byTarget.get(mark.targetId),afterRow=after.guideFourBoard.find(entity=>entity.id===mark.targetId),
   marksCount=x.attack>0?mark.attack/x.attack:mark.health/x.health;
  if(!r||!afterRow||!applied&&mark.dbfId!==source.dbfId||!integer(marksCount)||marksCount<1
   ||mark.attack!==x.attack*marksCount||mark.health!==x.health*marksCount)return null;
  const total=recipients.get(r.entityId)??{entityId:r.entityId,cardId:r.cardId,controller:r.controller,zone:'board',
   attack:0,health:0,count:0,attachments:[]};
  total.count+=marksCount;total.attack+=mark.attack;total.health+=mark.health;total.attachments.push(...mark.attachmentIds);
  if(total.count>x.castCount||afterRow.attack<r.before.attack+total.attack||afterRow.health<r.before.health+total.health)return null;
  recipients.set(r.entityId,total);count+=marksCount;
 }
 if(count!==x.count*x.castCount)return null;
 return {status:'confirmed',sourceEntityId:source.entityId,sourceCardId:source.cardId,
  recipients:[...recipients.values()],appliedCount:count,attack:x.attack*count,health:x.health*count,
  basis:applied?'applied-source-enchantment-increments-and-owned-recipient-stats':
   'observed-new-source-enchantments-and-owned-recipient-stats',actualGainConfirmed:true};
}
function needsSubset(node,candidate){
 const action=candidate.action,expected=action?.guideSpellExpected;
 return !candidate.fourSubsetBound&&action?.kind==='play'&&expected?.fourRecipients?.count>1&&!expected.fourRecipients.primaryKnown
  &&Number.isSafeInteger(expected.castCount)&&expected.castCount>=1&&expected.castCount<=32;
}
function synthesizeCompleteSubsets(node,candidate,options,transition){
 const exp=candidate.action?.guideSpellExpected;
 if(exp?.castCount!==1||!(exp?.fourRecipients?.count>1)||exp.fourRecipients.selection!=='unobserved-subset')return null;
 const selection=inspect(node);
 if(selection.status!=='bound'||selection.exact||selection.count!==exp.fourRecipients.count||selection.count>=selection.ids.length)return null;
 if(candidate.action.magneticExpected||candidate.action.beastChoiceExpected||_reqPlayedDragonGrowth().hasSource(node,candidate.action))return null;
 const sdk=require('./sdk-end-turn');
 if(!independentRecipientOrder(node,sdk.sdk()))return null;
 const subsets=recipientSubsets(selection.ids,selection.count);
 if(subsets.length<3||subsets.length>2048)return null;
 const {makeSearchState,hashSearchState}=require('./state-semantics'),{isDeepStrictEqual}=_modUtil;
 const sharedBase={...node,...makeSearchState(node,{copyValues:false}),transitionEvents:node.transitionEvents||[]};
 const sourcePresent=[...sharedBase.board,...(sharedBase.trinkets||[]),...sharedBase.hand,...(sharedBase.heroPowers||[]),...sharedBase.shop,
  ...(sharedBase.refreshEntity?[sharedBase.refreshEntity]:[]),...(sharedBase.upgradeEntity?[sharedBase.upgradeEntity]:[])].some(e=>id(e)===candidate.action.entityId);
 if(!sourcePresent)return null;
 const fourPrimaryCache={verified:false,failed:false};
 const runWorld=choiceIdx=>{
  if(options.forecastBudget&&options.forecastBudget.now('four-friendly.fast-path')>=options.forecastBudget.deadline)return null;
  const random={choices:[choiceIdx],offset:0,fourPrimarySubsets:true};
  try{
   let out=transition({...sharedBase,fourPrimaryRandom:random,fourPrimaryCache},
    {...candidate,playedDragonBound:true,playedDragonRandom:random,fourSubsetBound:true,terminal:false,terminalForState:()=>false},options);
   if(out?.nextState&&Object.hasOwn(out.nextState,'fourPrimaryCache')){
    const clean={...out.nextState};delete clean.fourPrimaryCache;
    out={...out,nextState:clean};
   }
   return {out,random};
  }catch(error){if(!error.sdkBoundary)throw error;return null;}
 };
 const w0=runWorld(0),lastIdx=subsets.length-1,wLast=w0&&runWorld(lastIdx);
 if(!w0||!wLast||!fourPrimaryCache.verified||!integer(fourPrimaryCache.attack)||!integer(fourPrimaryCache.health))return null;
 if(w0.random.offset!==1||wLast.random.offset!==1)return null;
 if(w0.out?.status!=='known'||wLast.out?.status!=='known'||w0.out.admissibleOutcomes||wLast.out.admissibleOutcomes)return null;
 if(!w0.out.nextState||!wLast.out.nextState)return null;
 const {nextState:_ns0,events:ev0,...meta0}=w0.out,{nextState:_ns1,events:ev1,...meta1}=wLast.out;
 if((ev0!==undefined)!==(ev1!==undefined)||!isDeepStrictEqual(meta0,meta1))return null;
 if(ev0!==undefined&&(!isDeepStrictEqual(ev0,w0.out.nextState.transitionEvents)||!isDeepStrictEqual(ev1,wLast.out.nextState.transitionEvents)))return null;
 const attack=fourPrimaryCache.attack,health=fourPrimaryCache.health;
 const stripPrimaryStats=(board,subset)=>{
  if(!Array.isArray(board)||board.length!==node.board.length)return null;
  const sel=new Set(subset),out=new Array(board.length);
  for(let i=0;i<board.length;i++){
   const e=board[i];
   if(id(e)!==id(node.board[i]))return null;
   if(!sel.has(id(e))){out[i]=e;continue;}
   if(!integer(e.tags?.ATK)||!integer(e.tags?.HEALTH)||e.tags.ATK<attack||e.tags.HEALTH<health)return null;
   out[i]={...e,tags:{...e.tags,ATK:e.tags.ATK-attack,HEALTH:e.tags.HEALTH-health}};
  }
  return out;
 };
 const baseBoard0=stripPrimaryStats(w0.out.nextState.board,subsets[0]),
  baseBoardLast=stripPrimaryStats(wLast.out.nextState.board,subsets[lastIdx]);
 if(!baseBoard0||!baseBoardLast||!isDeepStrictEqual(baseBoard0,baseBoardLast))return null;
 const priorLen=node.transitionEvents?.length??0,
  te0=w0.out.nextState.transitionEvents||[],teLast=wLast.out.nextState.transitionEvents||[];
 if(te0.length<priorLen||teLast.length<priorLen)return null;
 const priorEvents=te0.slice(0,priorLen);
 if(!isDeepStrictEqual(priorEvents,teLast.slice(0,priorLen)))return null;
 const new0=te0.slice(priorLen),newLast=teLast.slice(priorLen);
 const isPrimary=ev=>ev?.sourceId===String(candidate.action.entityId)&&ev.sourceCardId===candidate.action.cardId
  &&ev.primarySpellEffect===true&&ev.trigger==='four-friendly-primary';
 const pStart=new0.findIndex(isPrimary);
 if(pStart<0||new0.length<pStart+selection.count||newLast.length!==new0.length)return null;
 if(newLast.findIndex(isPrimary)!==pStart)return null;
 const {targetId:_tid0,effectId:_eid0,...slotInvariant}=new0[pStart],primaryTemplates=[];
 for(let i=0;i<new0.length;i++){
  const inWin=i>=pStart&&i<pStart+selection.count;
  if(isPrimary(new0[i])!==inWin||isPrimary(newLast[i])!==inWin)return null;
  if(inWin){
   const j=i-pStart,{targetId:t0,...rest0}=new0[i],{targetId:t1,...rest1}=newLast[i],
    {effectId:_e0,...inv0}=rest0;
   if(t0!==String(subsets[0][j])||t1!==String(subsets[lastIdx][j]))return null;
   if(!isDeepStrictEqual(rest0,rest1)||!isDeepStrictEqual(inv0,slotInvariant))return null;
   primaryTemplates.push(rest0);
  }
 }
 const prefixEvents=new0.slice(0,pStart),suffixEvents=new0.slice(pStart+selection.count);
 if(!isDeepStrictEqual(prefixEvents,newLast.slice(0,pStart))||!isDeepStrictEqual(suffixEvents,newLast.slice(pStart+selection.count)))return null;
 if(!isDeepStrictEqual(makeSearchState({...w0.out.nextState,board:baseBoard0,transitionEvents:[]},{copyValues:false}),
  makeSearchState({...wLast.out.nextState,board:baseBoardLast,transitionEvents:[]},{copyValues:false})))return null;
 const objectCache=new WeakMap(),worlds=new Map(),sharedLiveCache=options.sharedLiveCache??null,hasOwnEvents=ev0!==undefined;
 for(let idx=0;idx<subsets.length;idx++){
  if(options.forecastBudget&&options.forecastBudget.now('four-friendly.fast-path-synth')>=options.forecastBudget.deadline)return null;
  const sub=subsets[idx],sel=new Set(sub);
  const board=baseBoard0.map(e=>sel.has(id(e))?{...e,tags:{...e.tags,ATK:e.tags.ATK+attack,HEALTH:e.tags.HEALTH+health}}:e);
  const primaryEvents=sub.map((tid,j)=>({...primaryTemplates[j],targetId:String(tid)}));
  const transitionEvents=[...priorEvents,...prefixEvents,...primaryEvents,...suffixEvents];
  const nextState={...w0.out.nextState,board,transitionEvents};
  const result={...w0.out,...(hasOwnEvents?{events:transitionEvents}:{}),nextState};
  const key=hashSearchState(nextState,{sharedLiveCache,objectCache});
  if(!worlds.has(key))worlds.set(key,{draft:nextState,events:result.events,result,choices:[idx],hash:key});
 }
 return {status:'enumerated',worlds:[...worlds.values()],expanded:subsets.length+1};
}
function complete(node,candidate,options,transition){
 const preEnumerated=synthesizeCompleteSubsets(node,candidate,options,transition);
 const fourPrimaryCache={verified:false,failed:false};
 const result=_reqPlayedDragonGrowth().complete(node,candidate,{...options,...(preEnumerated?{preEnumerated}:{})},(ctx,bound)=>{
  const random=bound.playedDragonRandom;
  if(random)random.fourPrimarySubsets=true;
  try{
   const out=transition({...ctx,...(random?{fourPrimaryRandom:random,fourPrimaryCache}:{})},
    {...bound,fourSubsetBound:true,...(random?{terminal:false,terminalForState:()=>false}:{})},options);
   if(out?.nextState&&Object.hasOwn(out.nextState,'fourPrimaryCache')){
    const clean={...out.nextState};delete clean.fourPrimaryCache;
    return {...out,nextState:clean};
   }
   return out;
  }catch(error){if(!error.sdkBoundary)throw error;
   return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}
    :{status:'observation-boundary',reason:error.message};}
 },null,[{family:'four-subset-native',entityId:candidate.action.entityId,cardId:candidate.action.cardId}]);
 const expected=result.playedCardStatsExpected??result.playedDragonGrowthExpected,worlds=result.admissibleOutcomes?.outcomes;
 if(expected&&worlds?.length){
  const identities=new Map(node.board.map(entity=>[String(id(entity)),id(entity)])),plans=worlds.map(state=>{
   const events=(state.transitionEvents||[]).slice(node.transitionEvents?.length??0).filter(event=>event.sourceId===String(candidate.action.entityId)
    &&event.sourceCardId===candidate.action.cardId&&event.primarySpellEffect&&event.trigger==='four-friendly-primary'),totals=new Map();
   if(!events.length||events.some(event=>!identities.has(String(event.targetId))||![event.attack,event.health].every(integer)))return null;
   for(const event of events){const entityId=identities.get(String(event.targetId)),prior=totals.get(entityId)??{entityId,attack:0,health:0,count:0};
    totals.set(entityId,{entityId,attack:prior.attack+event.attack,health:prior.health+event.health,count:prior.count+1});}
   return [...totals.values()];
  });
  if(plans.every(Boolean)&&plans.length===expected.outcomes.length)expected.fourPrimaryOutcomes=plans;
 }
 return result;
}
module.exports={inspect,apply,decorate,verify,capturePrimary,observedPrimary,needsSubset,complete,independentRecipientOrder};
