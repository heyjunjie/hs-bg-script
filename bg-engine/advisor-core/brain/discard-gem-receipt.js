'use strict';
const equal=require('node:util').isDeepStrictEqual,runtime=require('./spell-runtime-context'),
 current=require('../data/current-visible-state'),identity=require('../life-resource-events'),
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
function supportsEvents(events){
 if(!Array.isArray(events)||!events.length)return false;
 const first=events[0],shared=['context','owner','actorEntityId','actorCardId','sources','recipients'];
 return events.every(e=>e?.schema==='discard-gem-trinket/v1'&&shared.every(key=>equal(e[key],first[key])))
  &&new Set(events.map(e=>e.discardedEntityId)).size===events.length
  &&new Set(first.sources.map(s=>s.entityId)).size===first.sources.length;
}
function normalizeGrowth(growth){
 const events=growth?.discardGemEvents??(growth?.discardGems?[growth.discardGems]:[]),counter=growth?.discardCounter;
 if(!events.length){
  if(counter?.field!=='CardsDiscardedThisGame'||counter.tag!==4768||!counter.discardedCards?.length)return null;
  return {schema:'discard-history-observation/v1',context:counter.context,owner:counter.owner,
   actorEntityId:counter.actorEntityId,actorCardId:counter.actorCardId,discards:counter.discardedCards,
   discardedEntityId:counter.discardedCards[0].entityId,discardedCardId:counter.discardedCards[0].cardId,
   discardCount:counter.discardedCards.length,discardCounter:counter,sources:[],recipients:[],bloodGemStats:null,stablePlayerQualityAllowed:false};
 }
 if(!supportsEvents(events))return null;
 const first=events[0],sameQuality=events.every(e=>equal(e.bloodGemStats,first.bloodGemStats));
 return {...first,discards:events.map(e=>({entityId:e.discardedEntityId,cardId:e.discardedCardId})),
  discardCount:events.length,discardCounter:counter??null,bloodGemStats:sameQuality?first.bloodGemStats:null,stablePlayerQualityAllowed:sameQuality};
}
function normalizedExpectation(action){return normalizeGrowth(action?.resourceGrowthExpected);}
const expected=normalizedExpectation;
function applicable(action){return !!expected(action);}
function row(raw){
 if(!raw)return null;
 const stat=key=>integer(raw.tags?.[key])&&current.currentTag(raw,key)?raw.tags[key]:null,
  health=stat('HEALTH'),damage=stat('DAMAGE');
 return {id:id(raw),cardId:raw.cardId,owner:raw.tags.CONTROLLER,zone:raw.tags.ZONE,cardType:raw.tags.CARDTYPE,
  visible:current.visible(raw,{types:['MINION','SPELL','BATTLEGROUND_SPELL','BATTLEGROUND_TRINKET','HERO_POWER'],zones:['PLAY','HAND']}),
  attack:stat('ATK'),health,damage,currentHealth:integer(health)&&integer(damage)?health-damage:null};
}
function capture(state,action,cardFor){
 if(!applicable(action))return null;
 return captureExpected(state,expected(action),cardFor);
}
function captureExpected(state,e,cardFor){
 const ctx=runtime.fromState(state,cardFor),policy=require('./trinket-specialists').discardGemTrinket,
  ids=new Set([e.actorEntityId,...e.discards.map(d=>d.entityId),...e.sources.map(s=>s.entityId),...e.recipients.map(r=>r.entityId)]),
  rows=[...ids].map(entityId=>row(state.entities.get(entityId))).filter(Boolean),
  player=state.humanPlayer?.(),rawPlayer=state.entities.get(player?.entityId),
  counter=rawPlayer?.tags.CARDTYPE==='PLAYER'&&rawPlayer.tags.CONTROLLER===e.owner
   ?require('../bg-extras').currentCounter(rawPlayer,'4768'):undefined;
 return {context:runtime.observedStamp(state),line:state.parser?.lineNumber,
  actor:row(state.entities.get(e.actorEntityId)),discarded:row(state.entities.get(e.discardedEntityId)),
  discardCounter:{field:'CardsDiscardedThisGame',tag:4768,playerEntityId:player?.entityId,owner:e.owner,
   value:counter===undefined?null:counter},
  discardedCards:e.discards.map(d=>row(state.entities.get(d.entityId))),
  sources:e.sources.map(s=>{const raw=state.entities.get(s.entityId),view=ctx?.trinkets?.find(x=>id(x)===s.entityId);
   return {...row(raw),binding:ctx&&view?policy.inspect(ctx,view,cardFor):null};}),
  recipients:e.recipients.map(r=>row(state.entities.get(r.entityId))).filter(Boolean),
  gemTokens:[...state.entities.values()].filter(raw=>raw.cardId==='BG20_GEM').map(raw=>({
   id:raw.id,cardId:raw.cardId,tags:structuredClone(raw.tags),tagSnapshot:structuredClone(raw.tagSnapshot),
   tagSources:structuredClone(raw.tagSources),definitionBound:require('../data/blood-gem-family').definitionBound(cardFor(raw.cardId))})),
  bloodGemStats:require('./gem-transfer-model').observedBloodGemStats(state,{getCard:cardFor}),
  identity:identity.captureIdentityFrames(state,rows)};
}
const sameFrame=(a,b)=>a?.frameId===b?.frameId&&a?.entityId===b?.entityId&&a?.cardId===b?.cardId
 &&a?.owner===b?.owner&&a?.type===b?.type&&a?.channel===b?.channel&&a?.line===b?.line;
function captureSource(state,growth,cardFor,block){
 const e=normalizeGrowth(growth);if(!e)return null;
 const ledger=state.parser.lifeResourceLedger(),frame={frameId:block.frameId,type:block.type,
  entityId:block.entityId,cardId:e.actorCardId,owner:e.owner,line:block.observation?.line??block.line,
  channel:block.observation?.channel??block.channel},
  actual=[...ledger.frames,...ledger.identityFrames].find(f=>sameFrame(f,frame));
 if(!actual||actual.type!=='TRIGGER'||actual.triggerKeyword!=='END_OF_TURN_TRIGGER'
  ||frame.entityId!==e.actorEntityId||frame.channel!=='PowerTaskList')return null;
 return {...captureExpected(state,e,cardFor),observedSourceFrame:{...frame,triggerKeyword:actual.triggerKeyword,
  gameId:state.gameId,turn:state.turn,streamId:ledger.streamId,epoch:ledger.epoch}};
}
function receipt(action,before,after,{parentConfirmed=false}={}){
 return receiptExpected(expected(action),before,after,{parentConfirmed,inputAction:action});
}
function receiptSource(growth,before,after){
 const result=receiptExpected(normalizeGrowth(growth),{discardGemProof:before},{discardGemProof:after},
  {parentConfirmed:true,observedSourceFrame:before?.observedSourceFrame});
 return {...result,parentKind:'observed-source-window'};
}
function receiptExpected(e,before,after,{parentConfirmed=false,inputAction=null,observedSourceFrame=null}={}){
 const a=before?.discardGemProof,b=after?.discardGemProof,
  result={schema:'discard-gem-trinket-result/v1',status:'unobserved',actualGainConfirmed:false,parentConfirmed,
   discardConfirmed:false,observedGemCasts:0,recipientGrowth:[],sources:[],trainingLabel:false,
   scope:'actual HAND discard, source-owned Blood Gem casts and observed recipient current/max stats; parent input confirmation remains separate'},
  no=reason=>({...result,reason});
 if(!e)return {...result,status:'not-applicable'};
 result.counterReceipt={field:'CardsDiscardedThisGame',tag:4768,status:'unobserved',actualGainConfirmed:false,
  before:a?.discardCounter?.value??null,after:b?.discardCounter?.value??null,observedDelta:null,actualDiscardCount:null};
 if(!a||!b||!equal(e.context,a.context)||!equal(a.context,b.context))return no('same-recruit-context-unobserved');
 const owner=e.owner,mark=a.identity?.watermark,next=b.identity?.watermark,actor=a.actor;
 if(!mark||!next||a.identity.lost||b.identity.lost||mark.streamId!==next.streamId||mark.epoch!==next.epoch
  ||typeof mark.streamId!=='string'||!integer(mark.frameSequence)||!integer(next.frameSequence)
  ||next.frameSequence<mark.frameSequence||!integer(a.line)||!integer(b.line)||b.line<=a.line)
  return no('discard-source-stream-unobserved');
 if(inputAction&&(['buy','sell'].includes(inputAction.kind)||e.actorEntityId!==inputAction.entityId||e.actorCardId!==inputAction.cardId)
  ||e.discards.some(d=>d.entityId===e.actorEntityId)||actor?.id!==e.actorEntityId||actor.cardId!==e.actorCardId||actor.owner!==owner)
  return no('actual-owned-hand-discard-unbound');
 const window=observedSourceFrame,boundOpening=!!window&&equal(window,a.observedSourceFrame)&&equal(window,b.observedSourceFrame)
  &&window.gameId===e.context.gameId&&window.turn===e.context.turn&&window.streamId===mark.streamId&&window.epoch===mark.epoch
  &&window.type==='TRIGGER'&&window.triggerKeyword==='END_OF_TURN_TRIGGER'&&window.owner===owner
  &&window.entityId===e.actorEntityId&&window.cardId===e.actorCardId&&window.channel==='PowerTaskList'
  &&window.line===a.line&&window.frameId===mark.frameSequence&&a.identity.open.some(f=>f.frameId===window.frameId);
 if(!inputAction&&!boundOpening)return no('observed-end-trigger-opening-unbound');
 if(boundOpening)result.observedSourceWindow=window;
 const actorMatch=f=>(f.frameId>mark.frameSequence&&f.line>a.line||boundOpening&&sameFrame(f,window))
  &&f.entityId===e.actorEntityId&&f.cardId===e.actorCardId&&f.owner===owner
  &&['POWER','PLAY','TRIGGER'].includes(f.type)&&f.channel==='PowerTaskList';
 const moves=[];
 for(const discarded of e.discards){
  const old=(a.discardedCards??[a.discarded]).find(r=>r?.id===discarded.entityId),
   now=(b.discardedCards??[b.discarded]).find(r=>r?.id===discarded.entityId);
  if(old?.cardId!==discarded.cardId||now?.cardId!==discarded.cardId||old.owner!==owner||now.owner!==owner
   ||old.zone!=='HAND'||!old.visible||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(now.zone))
   return no('actual-owned-hand-discard-unbound');
  const move=b.identity.bodies.find(x=>x.id===discarded.entityId)?.transitions.find(z=>!z.initial&&z.cardId===discarded.cardId
   &&z.from==='HAND'&&z.to===now.zone&&z.channel==='PowerTaskList'&&z.line>a.line&&z.line<=b.line&&z.causes?.some(actorMatch));
  if(!move)return no('actual-owned-hand-discard-unbound');
  moves.push(move);
 }
 const closed=f=>f.completed&&f.completedAtSource?.channel==='PowerTaskList'
   &&f.completedAtSource.line>=f.line&&f.completedAtSource.line<=b.line&&!b.identity.open.some(o=>o.frameId===f.frameId);
 const actors=moves[0].causes.filter(actorMatch);
 // Group observations keep the outer window to cover callbacks next to the discard.
 const roots=boundOpening||e.sources.length?actors.slice(0,1):actors;
 const root=roots.find(actor=>moves.every(move=>move.causes.some(f=>sameFrame(f,actor)))
   &&b.identity.frames.some(f=>sameFrame(f,actor)&&closed(f)));
 if(!root)return no('closed-discard-actor-unobserved');
 result.discardConfirmed=true;result.actorFrameId=root.frameId;result.discardLine=Math.min(...moves.map(m=>m.line));
 result.discardCount=moves.length;result.discardedEntityIds=e.discards.map(d=>d.entityId);result.discardLines=moves.map(m=>m.line);
 const oldCounter=a.discardCounter,newCounter=b.discardCounter,counterKnown=oldCounter?.owner===owner&&newCounter?.owner===owner
  &&oldCounter.playerEntityId===newCounter.playerEntityId&&integer(oldCounter.value)&&integer(newCounter.value),
  counterDelta=counterKnown?newCounter.value-oldCounter.value:null,
  counterMatches=counterKnown&&counterDelta===moves.length;
 Object.assign(result.counterReceipt,{status:counterMatches?'confirmed':counterKnown?'mismatch':'unknown',
  actualGainConfirmed:counterMatches&&parentConfirmed,observedDelta:counterDelta,actualDiscardCount:moves.length,
  prediction:e.discardCounter??null});
 const strength=a.bloodGemStats,strengthKnown=strength&&[strength.attack,strength.health].every(integer)
  &&e.stablePlayerQualityAllowed&&equal(strength,b.bloodGemStats)&&(!e.bloodGemStats||equal(e.bloodGemStats,strength));
 result.bloodGemStats=a.bloodGemStats;
 for(const source of e.sources){
  const p=a.sources.find(s=>s.id===source.entityId),q=b.sources.find(s=>s.id===source.entityId),
   sourceResult={sourceEntityId:source.entityId,sourceCardId:source.cardId,status:'unobserved',recipientGrowth:[]};
  result.sources.push(sourceResult);
  if(!p?.visible||!q?.visible||p.zone!=='PLAY'||q.zone!=='PLAY'||!equal(p.binding,source)||!equal(q.binding,source))continue;
  const frames=b.identity.frames.filter(f=>f.frameId>mark.frameSequence&&f.entityId===source.entityId
   &&f.cardId===source.cardId&&f.owner===owner&&['TRIGGER','POWER'].includes(f.type)&&f.channel==='PowerTaskList'
   &&f.line>a.line&&closed(f)&&f.parents?.some(parent=>sameFrame(parent,root))
   &&moves.some(move=>f.line>move.line||move.causes?.some(parent=>sameFrame(parent,f))));
  if(!frames.length)continue;
  sourceResult.frameIds=frames.map(f=>f.frameId);
  for(const target of e.recipients){
   const p=a.recipients.find(r=>r.id===target.entityId&&r.cardId===target.cardId),
    q=b.recipients.find(r=>r.id===target.entityId&&r.cardId===target.cardId),
    gemFrames=b.identity.frames.filter(f=>f.targetId===target.entityId&&f.channel==='PowerTaskList'&&closed(f)
     &&['POWER','PLAY','TRIGGER'].includes(f.type)&&(f.cardId==='BG20_GEM'||f.effectCardId==='BG20_GEM')
     &&frames.some(s=>sameFrame(s,f)||f.parents?.some(parent=>sameFrame(parent,s)))),
    oneCastPerSource=frames.every(sourceFrame=>gemFrames.filter(gem=>{
     const nearest=frames.find(f=>sameFrame(f,gem))??gem.parents?.slice().reverse().find(parent=>frames.some(f=>sameFrame(parent,f)));
     return sameFrame(nearest,sourceFrame);
    }).length===1),
    changes=frames.flatMap(f=>f.statChanges||[]).filter(r=>r.entityId===target.entityId&&r.cardId===target.cardId
     &&r.owner===owner&&gemFrames.some(f=>f.frameId===r.causeFrameId)),
    castStrengths=gemFrames.map(frame=>{const observed=castStrength(frame,b.gemTokens,changes,owner);
     return {frameId:frame.frameId,strength:observed||(strengthKnown?strength:null),
      basis:observed?'actual-cast-script-parameters':strengthKnown?'stable-observed-player-gem-quality':'unobserved'};}),
    castsKnown=castStrengths.every(c=>c.strength),
    departed=b.identity.bodies.find(r=>r.id===target.entityId)?.transitions.some(z=>!z.initial
     &&z.channel==='PowerTaskList'&&z.line>a.line&&z.line<=b.line&&z.from==='PLAY'&&z.to!=='PLAY'),
    statsKnown=p&&q&&p.visible&&q.visible&&p.owner===owner&&q.owner===owner&&p.zone==='PLAY'&&q.zone==='PLAY'&&!departed
     &&[p.attack,p.health,p.damage,p.currentHealth,q.attack,q.health,q.damage,q.currentHealth].every(integer),
    confirmed=statsKnown&&castsKnown&&frames.length===e.discardCount&&gemFrames.length===frames.length&&oneCastPerSource&&q.damage===p.damage
     &&q.currentHealth-p.currentHealth===q.health-p.health&&axesMatch(changes,gemFrames,p,q,castStrengths),
    growth={sourceEntityId:source.entityId,entityId:target.entityId,cardId:target.cardId,status:confirmed?'confirmed':'unobserved',
     observedGemCasts:gemFrames.length,gemFrameIds:gemFrames.map(f=>f.frameId),
     castStrengths,actualGemGrowth:confirmed?['attack','health'].map(key=>castStrengths.reduce((sum,c)=>sum+c.strength[key],0)):null,
     before:p?{attack:p.attack,maxHealth:p.health,currentHealth:p.currentHealth,damage:p.damage}:null,
     after:q?{attack:q.attack,maxHealth:q.health,currentHealth:q.currentHealth,damage:q.damage}:null};
   result.observedGemCasts+=gemFrames.length;sourceResult.recipientGrowth.push(growth);result.recipientGrowth.push(growth);
  }
  if(sourceResult.recipientGrowth.length&&sourceResult.recipientGrowth.every(r=>r.status==='confirmed'))sourceResult.status='confirmed';
 }
 const confirmed=result.sources.length>0&&result.sources.every(s=>s.status==='confirmed');
 result.status=confirmed&&parentConfirmed?'confirmed':result.observedGemCasts?'partial':'unobserved';
 result.actualGainConfirmed=confirmed&&parentConfirmed;
 if(!e.sources.length)result.status=result.counterReceipt.status==='confirmed'&&parentConfirmed?'confirmed-counter-history'
  :result.counterReceipt.status==='unknown'?'unknown-counter-history':result.counterReceipt.status==='mismatch'?'counter-mismatch':'unobserved';
 if(!parentConfirmed)result.reason='parent-discard-input-unconfirmed';
 else if(!confirmed&&!strengthKnown&&result.recipientGrowth.some(r=>r.castStrengths.some(c=>!c.strength)))result.reason='current-blood-gem-strength-unobserved';
 return result;
}
function castStrength(frame,tokens,changes,owner){
 if(frame.cardId!=='BG20_GEM'||frame.owner!==owner)return null;
 const token=tokens?.find(t=>t.id===frame.entityId&&t.cardId===frame.cardId),s=token?.tagSnapshot,
  firstStat=Math.min(frame.completedAtSource.line,...changes.filter(r=>r.causeFrameId===frame.frameId).map(r=>r.line));
 if(!token?.definitionBound||token.tags.CONTROLLER!==owner||token.tags.CARDTYPE!=='SPELL'
  ||!s?.complete||s.cardId!==frame.cardId||s.channel!=='PowerTaskList'||s.line>firstStat)return null;
 const pair=[1,2].map(n=>{const key='TAG_SCRIPT_DATA_NUM_'+n,source=token.tagSources?.[key];
  return source?.channel==='PowerTaskList'&&source.cardId===frame.cardId&&integer(source.line)&&source.line>0
   &&source.line<=firstStat?require('../data/current-script-slots').read(token,n).value:null;});
 return pair.every(integer)?{attack:pair[0],health:pair[1]}:null;
}
function axesMatch(changes,frames,before,after,castStrengths){
 return [['ATK','attack'],['HEALTH','health']].every(([tag,key])=>{
  let previous=before[key];
  for(const frame of frames.slice().sort((a,b)=>a.line-b.line)){
   const strength=castStrengths.find(c=>c.frameId===frame.frameId).strength;
   const rows=changes.filter(r=>r.tag===tag&&r.causeFrameId===frame.frameId).sort((a,b)=>a.line-b.line);
   if(!rows.length){if(strength[key]!==0)return false;continue;}
   let value=rows[0].prev,total=0;
   if(!integer(value)||value<previous)return false;
   for(const r of rows){
    if(r.channel!=='PowerTaskList'||!integer(r.prev)||!integer(r.value)||r.prev!==value
     ||r.line<frame.line||r.line>frame.completedAtSource.line)return false;
    total+=r.value-r.prev;value=r.value;
   }
   if(total!==strength[key]||value>after[key])return false;
   previous=value;
  }
  return true;
 });
}
module.exports={applicable,capture,receipt,normalizedExpectation,supportsEvents,captureSource,receiptSource};
