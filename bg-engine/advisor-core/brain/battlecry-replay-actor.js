'use strict';
// Source binding shared by existing Activate replays and the real hero-power
// actor. Primary effects and repeat entitlement stay in their existing models.
const current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 slots=require('../data/current-script-slots');
const HERO='TB_BaconShop_HP_022',HERO_TEXT='触发一个友方随从的<b>战吼</b>。<i>（第3回合解锁。）</i>',
 DEFS={BG36_701:{dbf:132883,replays:1},BG36_701_G:{dbf:132884,replays:2}},
 IDS=new Set([...Object.keys(DEFS),HERO]),integer=n=>Number.isSafeInteger(n)&&n>=0,
 text=cid=>'<b>发动（{0}）：</b>触发一个友方随从的<b>战吼</b>'+(cid==='BG36_701_G'?'，触发两次':'')+'。';
const actionKind=cid=>cid===HERO?'heroPower':DEFS[cid]?'activate':null;
const matchesAction=a=>!!a&&actionKind(a.cardId)===a.kind;
function heroDefinitionMatches(c){return c?.id===HERO&&c.dbfId===58028&&c.type==='Hero_power'&&c.set==='Battlegrounds'
 &&c.cost===0&&c.text===HERO_TEXT&&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===HERO_TEXT)
 &&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===(n===1?2:null));}
function findSource(ctx,sourceId){
 const rows=[...(ctx.board||[]),...(ctx.heroPowers||[])].filter(e=>(e.id??e.entityId)===sourceId);
 return rows.length===1?rows[0]:null;
}
function sourceBinding(ctx,s,cardFor,{allowSpent=false}={}){
 const t=s?.tags||{},c=s&&cardFor(s.cardId);
 if(s?.cardId===HERO){
  const disabled=require('../data/current-hero-power').read(s);
  if(!heroDefinitionMatches(c)||!current.visible(s,{types:['HERO_POWER'],zones:['PLAY']})||t.CONTROLLER!==ctx.playerId
   ||!integer(ctx.turn)||ctx.turn<5||!integer(t.COST)||!current.currentTag(s,'COST')
   ||t.EXHAUSTED!=null&&(!(allowSpent?[0,1]:[0]).includes(t.EXHAUSTED)||!current.currentTag(s,'EXHAUSTED'))
   ||disabled.key!=null&&(disabled.value===null||!allowSpent&&disabled.value===true)
   ||!slots.unused(s,2)
   ||t.TAG_SCRIPT_DATA_NUM_1!=null&&slots.read(s,1).value==null
   ||t.CARDTEXT!=null&&(!current.currentTag(s,'CARDTEXT')||t.CARDTEXT!==HERO_TEXT)
   ||s.cardText!=null&&s.cardText!==HERO_TEXT)return null;
  return {entityId:s.id??s.entityId,cardId:HERO,dbfId:58028,owner:ctx.playerId,cost:t.COST,replays:1};
 }
 const d=DEFS[s?.cardId],baseCost=s&&slots.read(s,1).value,
  cost=t.INTERACTABLE_OBJECT_COST??baseCost;
 if(!d||!current.visible(s,{zones:['PLAY']})||t.CONTROLLER!==ctx.playerId||t.INTERACTABLE_OBJECT!==1
  ||!(allowSpent?[0,1]:[0]).includes(t.EXHAUSTED)||activity.read(s,'SILENCED').value!==false||activity.read(s,'DORMANT').value!==false
  ||!integer(baseCost)||!integer(cost)||!current.currentTag(s,'INTERACTABLE_OBJECT')||!current.currentTag(s,'EXHAUSTED')
  ||t.INTERACTABLE_OBJECT_COST!=null&&!current.currentTag(s,'INTERACTABLE_OBJECT_COST')
  ||!slots.unused(s,2)
  ||t.CARDTEXT!=null&&(!current.currentTag(s,'CARDTEXT')||![text(s.cardId),text(s.cardId).replace('{0}',String(baseCost))].includes(t.CARDTEXT))
  ||c?.id!==s.cardId||c.dbfId!==d.dbf||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==text(s.cardId)
  ||c.tags?.CARDTEXT!=null&&c.tags.CARDTEXT!==c.text||c.tags?.INTERACTABLE_OBJECT!==1||c.tags.INTERACTABLE_OBJECT_COST!==1
  ||[1,2,3,4,5,6].some(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)!==(n===1?1:null)))return null;
 return {entityId:s.id,cardId:s.cardId,dbfId:d.dbf,owner:ctx.playerId,cost,replays:d.replays};
}
function actionFields(actor,action={}){
 return actionKind(actor.cardId)==='heroPower'?{battlecryReplayActor:{kind:'heroPower',cost:actor.cost,replays:actor.replays}}
  :{activation:{...action.activation,kind:'replay-battlecry',cost:actor.cost}};
}
function parametersMatch(action,actor){
 if(!actor||!matchesAction(action)||action.cardId!==actor.cardId||action.entityId!==actor.entityId)return false;
 return action.kind==='heroPower'?action.activation==null&&action.battlecryReplayActor?.kind==='heroPower'
  &&action.battlecryReplayActor.cost===actor.cost&&action.battlecryReplayActor.replays===actor.replays
  :action.activation?.kind==='replay-battlecry'&&action.activation.cost===actor.cost;
}
// A free replay with a full hand has no new CREATOR entity or debit. Reuse
// the applied tag's causal frame to prove source use, rather than elapsed
// time or a predicted reward. Paid zero-output uses share the debit receipt.
function captureUse(state,action){
 const raw=state.entities.get(action.entityId),source=state.currentEntity?.(raw)??raw,ledger=state.parser?.lifeResourceLedger?.();
 if(!source||!ledger)return null;
 return {streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
  watermark:state.parser.lineNumber,openFrameIds:ledger.frames.map(f=>f.frameId),
  ...(action.cardId===HERO?{completedHeroPowers:ledger.identityFrames.filter(frame=>
   frame.type==='POWER'&&frame.entityId===action.entityId&&frame.cardId===HERO)}:{}),
  fields:Object.fromEntries(['EXHAUSTED','HERO_POWER_DISABLED','HERO_POWER_DEACTIVATED','HEROPOWER_ACTIVATIONS_THIS_TURN'].map(tag=>[tag,
   current.currentTag(source,tag)?{value:source.tags[tag],source:structuredClone(source.tagSources?.[tag]??null)}:null]))};
}
function useFrames(expected,p,q){
 if(!p||!q||p.lost||q.lost||p.streamId!==q.streamId||p.epoch!==q.epoch||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark)return null;
 const direct=Object.entries(q.fields).flatMap(([tag,field])=>{
  const previous=p.fields[tag]?.value,next=field?.value,
   changed=tag==='HEROPOWER_ACTIVATIONS_THIS_TURN'?integer(previous)&&next===previous+1:previous===0&&next===1;
  return changed&&field.source?.channel==='PowerTaskList'&&field.source.line>p.watermark&&field.source.line<=q.watermark
   ?(field.source.causes||[]).filter(frame=>frame.type==='POWER'&&frame.entityId===expected.sourceEntityId
    &&frame.cardId===expected.sourceCardId&&frame.owner===expected.owner&&frame.channel==='PowerTaskList'
    &&frame.line>p.watermark&&frame.line<=field.source.line&&frame.completed===true
    &&frame.completedAtSource?.channel==='PowerTaskList'&&frame.completedAtSource.line<=q.watermark
    &&!q.openFrameIds.includes(frame.frameId)):[];
 });
 if(direct.length||expected.sourceCardId!==HERO||!integer(expected.targetEntityId))return direct;
 // The client can publish the use counter on PLAY after its nested POWER closes.
 const activation=q.fields.HEROPOWER_ACTIVATIONS_THIS_TURN,previous=p.fields.HEROPOWER_ACTIVATIONS_THIS_TURN?.value;
 if(!integer(previous)||activation?.value!==previous+1||activation.source?.channel!=='PowerTaskList'
  ||activation.source.line<=p.watermark||activation.source.line>q.watermark)return [];
 return (q.completedHeroPowers??[]).filter(frame=>{
  const same=row=>row.entityId===expected.sourceEntityId&&row.cardId===HERO&&row.owner===expected.owner
   &&row.targetId===expected.targetEntityId&&row.channel==='PowerTaskList'&&row.line>p.watermark;
  const parent=frame.parents.at(-1);
  return same(frame)&&frame.completed&&frame.completedAtSource.line<activation.source.line
   &&parent?.type==='PLAY'&&same(parent)&&activation.source.causes?.some(cause=>cause.frameId===parent.frameId);
 });
}
function verifyUse(expected,before,after){
 return !!useFrames(expected,before?.sourceUse,after?.sourceUse)?.length;
}
function replayEffectCauseMatcher(expected,beforeUse,afterUse){
 const frames=useFrames({sourceEntityId:expected.sourceEntityId,sourceCardId:expected.sourceCardId,
  owner:expected.context.playerId,targetEntityId:expected.targetEntityId},beforeUse,afterUse);
 if(!frames?.length)return null;
 const frameIds=new Set(frames.map(frame=>frame.frameId));
 return event=>{
  if(!(event?.line>beforeUse.watermark&&event.line<=afterUse.watermark))return null;
  const actor=event.causes?.find(frame=>frame.type==='POWER'&&frame.entityId===expected.sourceEntityId
   &&frame.cardId===expected.sourceCardId&&frame.owner===expected.context.playerId&&frame.targetId===expected.targetEntityId
   &&frameIds.has(frame.frameId)&&frame.channel==='PowerTaskList'&&frame.line>beforeUse.watermark&&frame.line<=event.line),
   target=actor&&event.causes.find(frame=>['TRIGGER','POWER'].includes(frame.type)&&frame.entityId===expected.targetEntityId
    &&frame.cardId===expected.targetCardId&&frame.owner===expected.context.playerId&&frame.channel==='PowerTaskList'
    &&frame.line>=actor.line&&frame.line<=event.line&&!afterUse.openFrameIds.includes(frame.frameId));
  return target?{actorFrameId:actor.frameId,targetFrameId:target.frameId}:null;
 };
}
module.exports={HERO,HERO_TEXT,IDS,actionKind,matchesAction,heroDefinitionMatches,findSource,sourceBinding,actionFields,parametersMatch,captureUse,verifyUse,replayEffectCauseMatcher};
