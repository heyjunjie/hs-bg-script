'use strict';
const _reqGlobalInfoState = () => require('./global-info-state');
const {isDeepStrictEqual:equal}=require('node:util'),runtime=require('./spell-runtime-context'),
 current=require('../data/current-visible-state'),activity=require('../data/current-activity'),sdk=require('./sdk-end-turn');
const integer=n=>Number.isSafeInteger(n)&&n>=0,all=ctx=>[...ctx.board,...ctx.hand,...(ctx.trinkets||[])],
 identity=a=>({kind:a.kind,entityId:a.entityId,cardId:a.cardId,target:a.target??null});
const keys=['CONTROLLER','ZONE','ZONE_POSITION','CARDTYPE','ATK','HEALTH','DAMAGE','CARDRACE','CARDRACE2','CARDTEXT',
 'SILENCED','DORMANT','INTERACTABLE_OBJECT','INTERACTABLE_OBJECT_COST','EXHAUSTED',
 ...require('./keyword-stew').KEYS,...Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1))];
function sources(ctx){
 const rows=[...ctx.board,...ctx.hand.filter(sdk.heldBattlecryCallback),...(ctx.trinkets||[])],out=[];
 for(const e of rows.filter(e=>sdk.callbackIds.has(e.cardId))){
  const flag=k=>e.tags.CARDTYPE==='BATTLEGROUND_TRINKET'&&!Object.hasOwn(e.tags,k)
   &&current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})?false:activity.read(e,k).value;
  const s=flag('SILENCED'),d=flag('DORMANT');
  if(s===true||d===true)continue;if(s===null||d===null)return null;
  const pair=sdk.historyCallbackIds.has(e.cardId)||['BGS_041','TB_BaconUps_109','BG36_MagicItem_203'].includes(e.cardId)
   ?[e.tags.TAG_SCRIPT_DATA_NUM_1,e.tags.TAG_SCRIPT_DATA_NUM_2]:null;
  if(pair&&!pair.every(integer))return null;
  out.push({entityId:e.id,cardId:e.cardId,zone:e.tags.ZONE,owner:e.tags.CONTROLLER,pair});
 }return out;
}
function facts(ctx,action,cardFor){
 const context=runtime.stamp(ctx);if(!context||!['play','activate','heroPower'].includes(action.kind))return null;
 const played=(action.kind==='play'?ctx.hand:ctx.board).find(e=>e.id===(action.kind==='play'?action.entityId:action.target)),c=played&&cardFor(played.cardId);
 if(!played||played.tags?.CARDTYPE!=='MINION'||!c?.mechanics?.includes('BATTLECRY')
  ||activity.read(played,'SILENCED').value!==false||activity.read(played,'DORMANT').value!==false)return null;
 let actor=null,replays=1;
 if(action.kind!=='play'){
  const actors=require('./battlecry-replay-actor');
  actor=actors.sourceBinding(ctx,actors.findSource(ctx,action.entityId),cardFor);
  if(!actor||!actors.parametersMatch(action,actor))return null;replays=actor.replays;
 }
 const repeat=require('./battlecry-repeat').battlecryRepeats(ctx,cardFor,{replays,source:played}),bound=sources(ctx);
 if(repeat.status!=='known'||!bound?.length)return null;
 return {context,action:identity({...action,cardId:action.cardId??played.cardId}),actor,repeat,sources:bound,
  roster:all(ctx).map(e=>({entityId:e.id,cardId:e.cardId,
   tags:Object.fromEntries(keys.map(k=>[k,e.tags?.[k]??null])),
   enchantments:e.enchantments?.map(a=>({entityId:a.entityId??a.id??null,cardId:a.cardId,originEntityId:a.originEntityId??null,
    attachedEntityId:a.attachedEntityId??null,sourceTags:a.sourceTags??null}))??[]})),
  // Search uses only verified counters; runtime must bind the same projection.
  globalInfo:_reqGlobalInfoState().select(ctx)??{},tier:ctx.tier??null,gold:ctx.gold};
}
function create(node,draft,candidate,result,cards){
 if(result?.status!=='modeled'||!result.events?.length)return null;
 const bound=facts(node,candidate.action,id=>cards.getCard(id,false));if(!bound)return null;
 const recipients=[];
 for(const event of result.events){
  const a=all(node).find(e=>e.id===event.targetId),b=all(draft).find(e=>e.id===event.targetId);
  const copied=b&&require('./minion-copy').historyCopySource(b,node.playerId),
   copyOrigin=copied&&equal(copied.expected,candidate.action.copiedFormExpected)
    &&a?.id===candidate.action.entityId&&a.cardId===copied.expected.source.cardId?copied:null,
   baseline=copyOrigin?copyOrigin.expected.target:{attack:a?.tags.ATK,health:a?.tags.HEALTH};
  if(!a||!b||!Number.isSafeInteger(a.id)||a.cardId!==b.cardId&&!copyOrigin||a.tags.CONTROLLER!==node.playerId
   ||![baseline.attack,baseline.health,b.tags.ATK,b.tags.HEALTH].every(integer))return null;
  recipients.push({entityId:a.id,cardId:b.cardId,beforeZone:a.tags.ZONE,afterZone:b.tags.ZONE,
   ...(copyOrigin?{copyOrigin:structuredClone(copyOrigin)}:{}),
   before:{attack:baseline.attack,health:baseline.health},after:{attack:b.tags.ATK,health:b.tags.HEALTH},
   callback:{attack:event.attack,health:event.health}});
 }
 const transformed=recipients.some(r=>r.copyOrigin),sourcesAfter=transformed?sources(draft):null;
 if(transformed&&!sourcesAfter)return null;
 return {schemaVersion:1,facts:bound,goldAfter:draft.gold,recipients,
  ...(transformed?{sourcesAfter,historyAfter:_reqGlobalInfoState().select(draft)?.BattlecriesTriggeredThisGame??null}:{}),
  scope:'modeled combined primary and shared SDK callback growth; independent current observations required'};
}
function growthRecipients(expected){
 if(expected?.schemaVersion!==1||!Array.isArray(expected.recipients))return [];
 const rows=[],seen=new Set();
 for(const r of expected.recipients){
  // Deployment is a zone change, not growth of an already retained asset.
  if(r.beforeZone!==r.afterZone||!['PLAY','HAND'].includes(r.beforeZone))continue;
  if(seen.has(r.entityId)||![r.before?.attack,r.before?.health,r.after?.attack,r.after?.health].every(integer))return [];
  seen.add(r.entityId);
  const attack=r.after.attack-r.before.attack,health=r.after.health-r.before.health;
  if(attack<0||health<0||attack+health===0)continue;
  rows.push({entityId:r.entityId,cardId:r.cardId,zone:r.beforeZone==='PLAY'?'board':'hand',attack,health});
 }return rows;
}
function growthEvidence(action,ctx,cardFor){
 const expected=action.battlecryCallbacksExpected;
 if(!expected||!equal(expected.facts,facts(ctx,action,cardFor)))return null;
 const recipients=growthRecipients(expected);
 if(!recipients.length||recipients.some(r=>{
  const before=expected.recipients.find(e=>e.entityId===r.entityId),actual=ctx[r.zone].find(e=>e.id===r.entityId&&e.cardId===r.cardId);
  return !actual||actual.tags.ATK!==before.before.attack||actual.tags.HEALTH!==before.before.health;
 }))return null;
 const zones=new Set(recipients.map(r=>r.zone));
 return {routeId:'observed-battlecry-callback-growth',recipients,payoffZone:zones.size===1?[...zones][0]:'mixed',scope:expected.scope};
}
function validateAction(state,action,cardFor){
 const e=action.battlecryCallbacksExpected,ctx=runtime.fromState(state,cardFor);
 return e?.schemaVersion===1&&!!ctx&&equal(e.facts,facts(ctx,action,cardFor));
}
function capture(state,action,cardFor,entity){
 const ctx=typeof cardFor==='function'?runtime.fromState(state,cardFor):null,e=action.battlecryCallbacksExpected;
 return {context:ctx&&runtime.stamp(ctx),watermark:state.parser?.lineNumber??null,facts:ctx&&facts(ctx,action,cardFor),
  ...(e?.sourcesAfter?{identity:require('../life-resource-events').captureIdentityFrames(state,[]),
   history:(ctx&&_reqGlobalInfoState().select(ctx)?.BattlecriesTriggeredThisGame)??null}:{}),
  sources:ctx&&sources(ctx),recipients:(e?.recipients||[]).map(r=>entity(r.entityId)),
  modifiers:[...(e?.facts.repeat.sources||[]),...(e?.facts.repeat.consumed||[])].map(r=>entity(r.entityId)),
  observations:(e?.recipients||[]).map(r=>{const raw=state.entities.get(r.entityId);return {entityId:r.entityId,
   visible:current.visible(raw,{zones:['PLAY','HAND']}),
   lines:Object.fromEntries(['ATK','HEALTH'].map(k=>[k,current.currentTag(raw,k)?raw?.tagSources?.[k]?.line??null:null]))};})};
}
function observedCopyCallbacks(action,expected,p,q,r){
 const owner=expected.facts.context.playerId,copy=expected.recipients.find(v=>v.copyOrigin)?.copyOrigin,
  start=p.identity,end=q.identity;
 if(!copy||!equal(copy.expected,action.copiedFormExpected)||!start||!end||start.lost||end.lost
  ||start.watermark.streamId!==end.watermark.streamId||start.watermark.epoch!==end.watermark.epoch
  ||!integer(expected.historyAfter)||q.history!==expected.historyAfter)return false;
 const root=f=>f.entityId===action.entityId&&f.cardId===action.cardId&&f.owner===owner
  &&f.targetId===action.target&&['PLAY','POWER'].includes(f.type)&&f.channel==='PowerTaskList'
  &&f.line>p.watermark&&f.line<q.watermark;
 const frames=end.frames.filter(f=>f.frameId>start.watermark.frameSequence&&f.completed===true
  &&f.entityId===r.entityId&&f.cardId===r.cardId&&f.owner===owner&&['TRIGGER','POWER'].includes(f.type)
  &&f.channel==='PowerTaskList'&&f.parents?.some(root));
 if(!frames.length||end.open.some(root))return false;
 return [['attack','ATK'],['health','HEALTH']].every(([axis,tag])=>{
  const rows=frames.flatMap(f=>(f.statChanges||[]).filter(v=>v.entityId===r.entityId&&v.cardId===r.cardId
   &&v.owner===owner&&v.tag===tag).map(row=>({row,frame:f}))).sort((a,b)=>a.row.line-b.row.line);
  let value=r.before[axis],total=0;
  for(const {row:v,frame:f} of rows){
   if(v.channel!=='PowerTaskList'||v.prev!==value||!integer(v.value)||v.line<=f.line
    ||v.line>f.completedAtSource?.line||v.line<=p.watermark||v.line>q.watermark)return false;
   total+=v.value-value;value=v.value;
  }
  return total===r.callback[axis]&&value===r.after[axis]&&(r.callback[axis]===0||rows.length>0);
 });
}
function verify(action,before,after){
 const e=action.battlecryCallbacksExpected,p=before?.battlecryCallbacksProof,q=after?.battlecryCallbacksProof;
 if(e?.schemaVersion!==1||!equal(e.facts.action,identity(action))||!equal(e.facts,p?.facts)
  ||!equal(e.facts.context,p?.context)||!equal(e.facts.context,q?.context)||!equal(e.sourcesAfter??e.facts.sources,q?.sources)
  ||!Number.isSafeInteger(p?.watermark)||!Number.isSafeInteger(q?.watermark)||q.watermark<=p.watermark
  ||after.gold!==e.goldAfter||!e.recipients?.length
  ||!require('./battlecry-repeat').verifyRepeatSources({...e.facts.repeat,repeatSources:e.facts.repeat.sources},
   p.modifiers,q.modifiers,e.facts.context.playerId,{replays:e.facts.actor?.replays??1}))return false;
 return e.recipients.every(r=>{
  const a=p.recipients.find(t=>t?.id===r.entityId),b=q.recipients.find(t=>t?.id===r.entityId),obs=q.observations.find(t=>t.entityId===r.entityId);
  const copy=r.copyOrigin?.expected,
   beforeMatches=copy?equal(copy,action.copiedFormExpected)&&a?.cardId===copy.source.cardId
    &&a?.id===copy.source.id&&a?.zone===copy.source.zone&&require('./minion-copy').verify(action,before,after)
    :a?.cardId===r.cardId&&a?.attack===r.before.attack&&a?.health===r.before.health;
  if(!a||!b||!obs?.visible||!beforeMatches||b.cardId!==r.cardId||a.zone!==r.beforeZone||b.zone!==r.afterZone
   ||a.controller!==e.facts.context.playerId||b.controller!==a.controller
   ||![b.attack,b.health].every(integer)||b.attack<r.after.attack||b.health<r.after.health)return false;
  if(e.sourcesAfter&&!observedCopyCallbacks(action,e,p,q,r))return false;
  return [['attack','ATK'],['health','HEALTH']].every(([axis,tag])=>r.after[axis]<=r.before[axis]
   ||b.statsBasisDetail?.[axis]==='memory'||Number.isSafeInteger(obs.lines[tag])&&obs.lines[tag]>p.watermark&&obs.lines[tag]<=q.watermark);
 });
}
module.exports={create,validateAction,capture,verify,growthRecipients,growthEvidence};
