'use strict';
const _reqBattlecryReplayActor = () => require('./battlecry-replay-actor');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
const _modUtil = require('node:util');
// Frozen local cards sharing the Twister player mark. Printed rules specify the
// trigger and repetitions; current slots specify the actual increment.
const facts=require('../data/card-catalog.json').records,slots=require('../data/current-script-slots'),
 current=require('../data/current-visible-state'),base=id=>id?.replace(/_G$/,''),
 plain=s=>String(s??'').replace(/<[^>]*>|\\n|\s/g,''),integer=n=>Number.isSafeInteger(n)&&n>=0;
const PARENT='BG34_854pe',CHILD='BG34_854e',KIND='random-refresh-shop-stats';
const families={BG34_856:'deathrattle',BG34_865:'battlecry',BG34_444:'spell'};
const BATTLECRY_IDS=new Set(Object.keys(families).filter(id=>families[id]==='battlecry').flatMap(id=>[id,id+'_G']));
function originalMinionParameters(cardId,cards){
 const kind=families[base(cardId)];
 if(kind!=='battlecry'&&kind!=='deathrattle')return null;
 const f=facts[cardId],card=cards.getCard(cardId,false);
 return f&&card?.dbfId===f.identity.dbfId&&card.text===f.printed.templateText
  ?f.printed.scriptSlots:null;
}
function currentPair(entity){
 if(!entity)return null;
 const attack=slots.read(entity,1).value,health=slots.read(entity,2).value;
 return integer(attack)&&integer(health)?{attack,health}:null;
}
function trigger(entity,cardFor){
 const id=entity?.cardId,kind=families[base(id)],f=facts[id],c=kind&&cardFor(id),pair=currentPair(entity);
 if(!kind||!pair||c?.id!==id||c.dbfId!==f.identity.dbfId||c.set!=='Battlegrounds'
   ||c.type!==(kind==='spell'?'Battleground_spell':'Minion')||c.text!==f.printed.templateText)return null;
 const texts=[f.printed.templateText,f.printed.templateText.replaceAll('{0}',String(pair.attack)).replaceAll('{1}',String(pair.health))].map(plain);
 if([entity.tags.CARDTEXT,entity.cardText].some(t=>t!=null&&!texts.includes(plain(t))))return null;
 return {sourceEntityId:entity.id??entity.entityId,cardId:id,trigger:kind,...pair,repeats:id.endsWith('_G')?2:1};
}
function projectBattlecry(node,draft,candidate,cards){
 if(candidate.action?.kind!=='play'||base(candidate.addBoard?.cardId)!=='BG34_865')return;
 const source=node.hand.find(e=>e.id===candidate.action.entityId&&e.cardId===candidate.addBoard.cardId);
 if(!source||source.tags.CONTROLLER!==node.playerId||source.tags.ZONE!=='HAND'||source.tags.SILENCED||source.tags.DORMANT)return;
 const cardFor=id=>cards?.getCard?.(id,false),bound=trigger(source,cardFor);
 if(!bound)return;
 const repeat=_reqBattlecryRepeat().battlecryRepeats(node,cardFor,{source});
 if(repeat.status!=='known')return;
 projectBoundBattlecry(node,draft,bound,repeat.count);
 _reqBattlecryRepeat().consumeRepeatCharges(draft,repeat.consumed);
 const context=_reqSpellRuntimeContext().stamp(node);
 if(context&&node.mode==='solo'&&(node.clientBuild??node.game?.clientBuild)===260747)
  return {context,sourceEntityId:bound.sourceEntityId,sourceCardId:bound.cardId,
   attack:bound.attack,health:bound.health,futureApplications:bound.repeats*repeat.count};
}
function projectBoundBattlecry(node,draft,bound,firingCount){
 const resource=draft.shopRaceBuffs??{schema:'shop-race-buffs/v1',gameId:node.gameId,playerId:node.playerId,entries:[],baselineKnown:false,missing:['shop-race-history-unavailable']};
 const entry={schema:'shop-race-buff-entry/v1',gameId:node.gameId,playerId:node.playerId,castTurn:node.turn,
  ...bound,effectKind:KIND,status:'planned-cast',futureApplications:bound.repeats*firingCount,
  currentOwnedStatGain:0,actualGainConfirmed:false,scope:'conditional on future refresh, recipient and use'};
 const prior=resource.entries.find(e=>e.effectKind===KIND&&e.status==='planned-cast'&&e.sourceEntityId===bound.sourceEntityId
  &&e.cardId===bound.cardId&&e.attack===bound.attack&&e.health===bound.health),
  entries=prior?resource.entries.map(e=>e===prior?{...e,futureApplications:e.futureApplications+entry.futureApplications}:e)
   :[...resource.entries,entry];
 draft.shopRaceBuffs={...resource,entries};
}
// A removed child can still prove a previous application. Use only the fields
// observed in its own public PTL interval, never as current input or shop stats.
function retiredEvidence(mark){
 const s=mark.tagSnapshot;
 if(mark.tags.ZONE!=='REMOVEDFROMGAME'||s?.cardId!==mark.cardId||!s.complete||s.channel!=='PowerTaskList'
  ||!(s.visibilityLine>=s.line&&s.hiddenAt>s.visibilityLine))return false;
 return ['CARDTYPE','ATTACHED','CREATOR','CREATOR_DBID','CONTROLLER','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].every(key=>{
  const row=mark.tagSources?.[key];return row?.channel==='PowerTaskList'&&row.cardId===mark.cardId&&row.line>=s.line&&row.line<s.hiddenAt;
 });
}
function applied(entity,sourceId,sourceCardId,owner,retired=false){
 if(entity?.tagSnapshot?.complete!==true||entity.tagSnapshot.channel!=='PowerTaskList'||!retired&&entity.tagSnapshot.visibility!=='public')return null;
 for(const t of entity.zoneTransitions??[]){
  if(t.to!=='PLAY'||t.cardId!==entity.cardId||t.channel!=='PowerTaskList'||retired&&t.line>=entity.tagSnapshot.hiddenAt)continue;
  const cause=t.causes?.findLast(f=>f.entityId===sourceId&&f.cardId===sourceCardId&&f.owner===owner
   &&f.channel==='PowerTaskList'&&['TRIGGER','POWER','PLAY'].includes(f.type)&&f.line<=t.line);
  if(cause){
   const refresh=t.causes.findLast(frame=>frame.cardId==='TB_BaconShop_8p_Reroll_Button'&&frame.owner===owner
    &&frame.channel==='PowerTaskList'&&['POWER','PLAY'].includes(frame.type)&&frame.line<=cause.line);
   const refreshFrame=refresh?{entityId:refresh.entityId,cardId:refresh.cardId,owner:refresh.owner,type:refresh.type,
    startLine:refresh.line,frameId:refresh.frameId}:null;
   return {line:t.line,sourceLine:cause.line,sourceFrame:cause.type,refreshFrame};
  }
 }
 return null;
}
function attachment(mark,owner){
 return mark.tags.CARDTYPE==='ENCHANTMENT'&&mark.tags.CONTROLLER===owner&&['ATTACHED','CREATOR','CREATOR_DBID','CONTROLLER']
  .every(k=>current.currentTag(mark,k));
}
function observed(state,parents,children){
 const player=state.humanPlayer?.(),owner=player?.playerId,shopOwner=state.botPlayer?.()?.playerId,entries=[],missing=[];
 if(!state.gameId||!integer(owner))return {entries,missing};
 const byParent=new Map();
 for(const mark of parents){
  if(mark.tags.ZONE!=='PLAY'||mark.tags.CONTROLLER!==owner)continue;
  const src=state.entities.get(mark.tags.CREATOR),sourceId=src?.cardId,kind=families[base(sourceId)],pair=currentPair(mark),
   proof=src&&applied(mark,src.id,sourceId,owner);
  if(!kind||!proof||kind!=='spell'&&proof.sourceFrame==='PLAY'||!pair||src.tags.CONTROLLER!==owner||mark.tags.CREATOR_DBID!==facts[sourceId].identity.dbfId
   ||mark.tags.ATTACHED!==player.entityId||!attachment(mark,owner)){missing.push('unbound-random-refresh-player-mark:'+mark.id);continue;}
  const entry={schema:'shop-race-buff-entry/v1',gameId:state.gameId,playerId:owner,sourceEntityId:src.id,cardId:sourceId,trigger:kind,
   effectKind:KIND,status:'observed-effect',...pair,enchantmentEntityId:mark.id,installationLine:proof.line,sourceFrameLine:proof.sourceLine,
   observedTurn:state.turn,futureApplications:1,refreshPayments:[],currentOwnedStatGain:0,scope:'one observed player mark; future recipient and multiplicity unobserved'};
  entries.push(entry);byParent.set(mark.id,entry);
 }
 for(const mark of children){
  const entry=byParent.get(mark.tags.CREATOR),retired=retiredEvidence(mark);
  if(!entry||mark.tags.CREATOR_DBID!==facts[PARENT].identity.dbfId||mark.tags.CONTROLLER!==owner||mark.tags.CARDTYPE!=='ENCHANTMENT'
   ||!retired&&!attachment(mark,owner))continue;
  const recipient=state.entities.get(mark.tags.ATTACHED),pair=retired?{attack:mark.tags.TAG_SCRIPT_DATA_NUM_1,health:mark.tags.TAG_SCRIPT_DATA_NUM_2}:currentPair(mark),
   proof=applied(mark,mark.tags.CREATOR,PARENT,owner,retired);
  if(!recipient||recipient.tags.CONTROLLER!==shopOwner||recipient.tags.CARDTYPE!=='MINION'||!pair||![pair.attack,pair.health].every(integer)||!proof||proof.sourceLine<entry.installationLine)continue;
  entry.refreshPayments.push({startLine:proof.sourceLine,endLine:proof.line,status:'observed-random-recipient-attachment',recipientId:recipient.id,recipientCardId:recipient.cardId,
   enchantmentEntityId:mark.id,applicationEntityId:mark.id,sourcePlayerMarkId:entry.enchantmentEntityId,refreshFrame:proof.refreshFrame,
   attack:pair.attack,health:pair.health,
   activeInCurrentShop:mark.tags.ZONE==='PLAY'&&recipient.tags.ZONE==='PLAY',
   actualGainConfirmed:true,actualStatGain:pair.attack+pair.health,trainingLabel:false,
   scope:'attributed attachment contribution already present in the observed stats; no second application'});
 }
 return {entries,missing};
}
function inspectReplay(ctx,sourceId,targetId,cardFor,cards=null){
 const actors=_reqBattlecryReplayActor(),runtime=_reqSpellRuntimeContext(),
  activity=require('../data/current-activity'),context=runtime.stamp(ctx),
  actor=actors.sourceBinding(ctx,actors.findSource(ctx,sourceId),cardFor),target=ctx.board?.find(e=>e.id===targetId);
 if(!context||!actor||sourceId===targetId||!BATTLECRY_IDS.has(target?.cardId)
  ||!integer(ctx.gold)||ctx.gold<actor.cost||ctx.flags?.activated?.[sourceId]
  ||ctx.flags?.heroReplayOptionUsed?.[sourceId]!=null||!current.visible(target,{types:['MINION'],zones:['PLAY']})
  ||target.tags.CONTROLLER!==ctx.playerId||activity.read(target,'SILENCED').value!==false
  ||activity.read(target,'DORMANT').value!==false)return null;
 const primary=trigger(target,cardFor),repeat=_reqBattlecryRepeat().battlecryRepeats(ctx,cardFor,{source:target,replays:actor.replays});
 if(!primary||repeat.status!=='known')return null;
 return {schema:'random-refresh-replay/v1',context,sourceEntityId:sourceId,sourceCardId:actor.cardId,actor,
  targetEntityId:targetId,targetCardId:target.cardId,primary,count:repeat.count,repeatSources:repeat.sources,consumed:repeat.consumed,
  futureApplications:primary.repeats*repeat.count,
  scope:'projected future refresh applications; actual input prefix requires a new attributed player mark'};
}
function bindReplayCandidate(candidate,ctx,brain){
 const actors=_reqBattlecryReplayActor();
 if(!actors.matchesAction(candidate.action))return null;
 const bindings=new WeakMap(),cardFor=id=>brain.card(id),expected=node=>{
  if(!bindings.has(node))bindings.set(node,inspectReplay(node,candidate.action.entityId,candidate.action.target,cardFor,brain.cards));
  return bindings.get(node);
 },initial=expected(ctx);
 if(!initial||initial.actor.cost!==candidate.cost)return null;
 const actionFor=node=>{const e=expected(node);return e&&e.actor.cost===candidate.cost?{...candidate.action,
  ...actors.actionFields(e.actor,candidate.action),targetZone:'PLAY',randomRefreshReplayExpected:e,
  reason:'重触发当前扭曲者战吼，安装未来刷新强化；实际附魔到账后重新比较'}:null;};
 return {...candidate,action:actionFor(ctx),actionForState:actionFor,utility:0,terminal:false,modelBoundary:null,
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!actionFor(node),apply:(draft,node)=>{
   const e=expected(node);if(!e||e.actor.cost!==candidate.cost)return false;
   projectBoundBattlecry(node,draft,e.primary,e.count);
   if(e.actor.cardId!==actors.HERO)draft.flags={...draft.flags,activated:{...draft.flags?.activated,[e.sourceEntityId]:true}};
   return true;
  }};
}
function buildReplayCandidates({action,entity,ctx,brain,durationMs=1200}){
 const actors=_reqBattlecryReplayActor(),actor=actors.sourceBinding(ctx,entity,id=>brain.card(id));
 if(!actor||actors.actionKind(actor.cardId)!=='activate'||!actors.matchesAction({...action,cardId:actor.cardId}))return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const c=bindReplayCandidate({action:{...action,cardId:actor.cardId,target,...actors.actionFields(actor,action)},
   cost:actor.cost,durationMs,utility:0},ctx,brain);return c?[c]:[];
 });
}
function validateAction(state,action,cardFor,cards=null){
 const actors=_reqBattlecryReplayActor(),ctx=_reqSpellRuntimeContext().fromState(state,cardFor),
  expected=ctx&&inspectReplay(ctx,action.entityId,action.target,cardFor,cards);
 return !!expected&&actors.parametersMatch(action,expected.actor)
  &&_modUtil.isDeepStrictEqual(expected,action.randomRefreshReplayExpected);
}
function resolveForecast(action,state,live){
 const runtime=_reqSpellRuntimeContext(),actors=_reqBattlecryReplayActor(),
  ctx=state.recruitContextForActivation?.()??runtime.fromState(state,state.cardFor),
  prior=action.randomRefreshReplayExpected,e=ctx&&inspectReplay(ctx,action.entityId,action.target,state.cardFor);
 if(!prior||!e||!_modUtil.isDeepStrictEqual(e,prior))return null;
 return {...action,...live,...require('./plan-commitment').growthActionMetadata(action),
  target:action.target,targetZone:'PLAY',...actors.actionFields(e.actor,action),randomRefreshReplayExpected:e,
  optionIndex:live.optionIndex,basedOnRevision:state.stateRevision??state.optionsSeq??live.basedOnRevision,forecastOnly:false};
}
function playerMarkMovement(rows, tag, before) {
 const writes=rows.filter(row=>row.tag===tag);
 let value=before;
 if(!integer(before)||!writes.length)return null;
 for(const row of writes){
  if(row.prev!==value||!integer(row.value))return null;
  value=row.value;
 }
 return {before,after:value,delta:value-before};
}
function stackedSpells(entries, updates) {
 const sources=new Map(entries.map(entry=>[entry.enchantmentEntityId,entry])), casts=new Map();
 for(const row of updates){
  const source=sources.get(row.entityId), frame=row.causes?.at(-1), window=row.sourceWindow;
  if(!source||source.playerId!==row.owner||frame?.type!=='POWER'||frame.cardId!=='BG34_444'
   ||frame.owner!==row.owner||frame.channel!=='PowerTaskList'||row.channel!==frame.channel
   ||source.installationLine>=frame.line||row.line<frame.line||!window?.completed
   ||window.frameId!==frame.frameId||row.line>window.endLine)continue;
  const key=frame.frameId+':'+row.entityId;
  const group=casts.get(key)??{source,frame,endLine:window.endLine,rows:[]};
  group.rows.push(row);
  casts.set(key,group);
 }
 return [...casts.values()].flatMap(({source,frame,endLine,rows})=>{
  const axes=[1,2].map(slot=>{
   const tag='TAG_SCRIPT_DATA_NUM_'+slot;
   return playerMarkMovement(rows,tag,rows.find(row=>row.tag===tag)?.prev);
  });
  if(axes.some(axis=>!axis||axis.delta<0)||!axes.some(axis=>axis.delta>0))return [];
  return [{sourceEntityId:frame.entityId,owner:frame.owner,startLine:frame.line,endLine,
   entityId:source.enchantmentEntityId,attack:axes[0].delta,health:axes[1].delta,
   before:axes.map(axis=>axis.before),after:axes.map(axis=>axis.after),line:rows.at(-1).line,reused:true}];
 });
}
function captureInstallation(state,{appliedStacks=false}={}){
 const parents=[...state.entities.values()].filter(row=>row.cardId===PARENT).map(row=>state.currentEntity?.(row)??row);
 const entries=observed(state,parents,[]).entries;
 const ledger=state.parser?.lifeResourceLedger?.();
 const counterUpdates=structuredClone(ledger?.events?.filter(row=>row.cardId===PARENT)??[]);
 return {context:_reqSpellRuntimeContext().observedStamp(state),watermark:state.parser?.lineNumber??null,
  knownParentIds:parents.map(row=>row.id),parents:structuredClone(parents),entries,counterUpdates,
  openSourceLines:ledger?.frames.map(frame=>frame.line)??[],
  ...(appliedStacks?{stackedSpells:stackedSpells(entries,counterUpdates)}:{})};
}
function verifyBattlecry(expected,before,after){
 const equal=_modUtil.isDeepStrictEqual;
 if(!equal(before?.context,expected.context)||!equal(after?.context,expected.context))return false;
 const installed=after.entries.filter(mark=>mark.sourceEntityId===expected.sourceEntityId
  &&mark.cardId===expected.sourceCardId&&mark.attack===expected.attack&&mark.health===expected.health
  &&!before.knownParentIds.includes(mark.enchantmentEntityId)&&mark.sourceFrameLine>before.watermark
  &&mark.installationLine<=after.watermark&&!after.openSourceLines.includes(mark.sourceFrameLine));
 return installed.length===expected.futureApplications;
}
function spellInstallations(expected,before,after){
 if(!before||!after)return [];
 const {sourceEntityId,sourceCardId,attack,health,context}=expected;
 const changes=(after.counterUpdates||[]).filter(row=>{
  const frame=row.causes?.at(-1),window=row.sourceWindow;
  return row.owner===context.playerId&&row.channel==='PowerTaskList'&&frame?.type==='POWER'
   &&frame.channel===row.channel&&frame.owner===row.owner&&frame.entityId===sourceEntityId&&frame.cardId===sourceCardId
   &&frame.line>before.watermark&&frame.line<=row.line&&window?.completed&&window.frameId===frame.frameId
   &&window.endLine>=row.line&&window.endLine<=after.watermark;
 });
 return after.entries.flatMap(mark=>{
  const id=mark.enchantmentEntityId,previous=before.entries.find(row=>row.enchantmentEntityId===id);
  if(!previous){
   return !before.knownParentIds.includes(id)&&mark.sourceEntityId===sourceEntityId&&mark.cardId===sourceCardId
    &&mark.installationLine>before.watermark&&mark.installationLine<=after.watermark&&mark.attack===attack&&mark.health===health
    ?[{enchantmentEntityId:id,attack,health,applications:1}]:[];
  }
  const rows=changes.filter(row=>row.entityId===id);
  if(!rows.length)return [];
  const totals=['attack','health'].map((axis,i)=>{
   const tag='TAG_SCRIPT_DATA_NUM_'+(i+1);
   if(!rows.some(row=>row.tag===tag))return mark[axis]===previous[axis]?0:null;
   const movement=playerMarkMovement(rows,tag,previous[axis]);
   return movement?.after===mark[axis]?movement.delta:null;
  });
  const applications=attack>0?totals[0]/attack:totals[1]/health;
  if(!integer(applications)||applications===0||totals[0]!==attack*applications||totals[1]!==health*applications)return [];
  const play=rows[0].causes.findLast(frame=>frame.type==='PLAY'&&frame.entityId===sourceEntityId
   &&frame.cardId===sourceCardId&&frame.owner===context.playerId&&frame.channel==='PowerTaskList'
   &&frame.line>before.watermark);
  const playFrameId=play&&rows.every(row=>row.causes.some(frame=>frame.frameId===play.frameId))?play.frameId:null;
  return [{enchantmentEntityId:id,attack,health,applications,reused:true,playFrameId}];
 });
}
function capture(state,action,cardFor){
 const actors=_reqBattlecryReplayActor(),runtime=_reqSpellRuntimeContext(),
  ctx=runtime.fromState(state,cardFor),e=action.randomRefreshReplayExpected,
  source=ctx&&actors.findSource(ctx,action.entityId),target=ctx?.board.find(row=>row.id===action.target),
  ids=new Set([...(e?.repeatSources||[]),...(e?.consumed||[])].map(row=>row.entityId)),row=require('./gem-quality-battlecry').row;
 return {...captureInstallation(state),
  expected:ctx&&inspectReplay(ctx,action.entityId,action.target,cardFor),
  actor:source&&actors.sourceBinding(ctx,source,cardFor,{allowSpent:true}),sourceUse:actors.captureUse(state,action),
  target:target&&structuredClone(target),targetPrimary:target&&trigger(target,cardFor),
  modifiers:[...(ctx?.board||[]),...(ctx?.trinkets||[]),...(ctx?.questRewardEntities||[])].filter(e=>ids.has(e.id??e.entityId)).map(row)};
}
function installationReceipt(e,p,q,matchCause){
 const result={status:'unobserved',currentPrefixConfirmed:false,fullEffectConfirmed:false,futureApplicationsConfirmed:false,
  trainingLabel:false,actualGainConfirmed:false,currentOwnedStatGain:0,predictedFutureApplications:e?.futureApplications??null,
  observedParentCount:0,installations:[],scope:'current actor use and attributed player-mark installation only; future multiplicity and recipients remain unobserved'};
 if(!matchCause)return result;
 const installed=q.entries.filter(entry=>entry.sourceEntityId===e.targetEntityId&&entry.cardId===e.targetCardId
  &&entry.attack===e.primary.attack&&entry.health===e.primary.health&&!p.knownParentIds.includes(entry.enchantmentEntityId)
  &&entry.installationLine>p.watermark&&entry.installationLine<=q.watermark).flatMap(entry=>{
   const mark=q.parents.find(row=>row.id===entry.enchantmentEntityId),transition=mark?.zoneTransitions?.find(t=>t.to==='PLAY'
    &&t.cardId===PARENT&&t.channel==='PowerTaskList'&&t.line===entry.installationLine),
    cause=transition&&matchCause(transition);
   return cause?[{enchantmentEntityId:entry.enchantmentEntityId,installationLine:entry.installationLine,
    ...cause,attack:entry.attack,health:entry.health}]:[];
  });
 if(e.sourceCardId===_reqBattlecryReplayActor().HERO){
  for(const mark of q.entries){
   const prior=p.entries.find(row=>row.enchantmentEntityId===mark.enchantmentEntityId&&row.playerId===mark.playerId);
   if(!prior||mark.playerId!==e.context.playerId)continue;
   const attributed=q.counterUpdates.flatMap(write=>{
    if(write.entityId!==mark.enchantmentEntityId||write.owner!==mark.playerId||write.channel!=='PowerTaskList'
     ||write.line<=p.watermark||write.line>q.watermark)return [];
    const cause=matchCause(write),window=write.sourceWindow;
    return cause&&window?.completed&&window.frameId===cause.targetFrameId&&window.endLine<=q.watermark
     ?[{write,cause}]:[];
   });
   if(!attributed.length)continue;
   const first=attributed[0].cause;
   if(!attributed.every(({cause})=>cause.actorFrameId===first.actorFrameId))continue;
   const writes=attributed.map(row=>row.write),axes=['attack','health'].map((axis,i)=>{
    const tag='TAG_SCRIPT_DATA_NUM_'+(i+1);
    const change=playerMarkMovement(writes,tag,prior[axis]);
    return change?.after===mark[axis]?change.delta:mark[axis]===prior[axis]&&!writes.some(w=>w.tag===tag)?0:null;
   });
   if(axes[0]!==e.primary.attack*e.count||axes[1]!==e.primary.health*e.count)continue;
   installed.push({enchantmentEntityId:mark.enchantmentEntityId,installationLine:writes.at(-1).line,
    ...first,attack:axes[0],health:axes[1],reused:true});
  }
 }
 if(installed.length)Object.assign(result,{status:'installation-confirmed',currentPrefixConfirmed:true,
  observedParentCount:installed.length,installations:installed});
 return result;
}
function verify(action,before,after){
 const actors=_reqBattlecryReplayActor(),activity=require('../data/current-activity'),equal=_modUtil.isDeepStrictEqual,
  e=action.randomRefreshReplayExpected,p=before?.randomRefreshReplayProof,q=after?.randomRefreshReplayProof;
 action.randomRefreshReplayReceipt=installationReceipt(e);
 if(!actors.matchesAction(action)||e?.schema!=='random-refresh-replay/v1'||!actors.parametersMatch(action,e.actor)
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||e.targetEntityId!==action.target
  ||!equal(e,p?.expected)||!equal(e.actor,p.actor)||!equal(e.actor,q?.actor)
  ||!equal(e.context,p.context)||!equal(e.context,q.context)||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark
  ||!integer(before.gold)||after.gold!==before.gold-e.actor.cost
  ||![p,q].every(proof=>proof.target?.id===e.targetEntityId&&proof.target.cardId===e.targetCardId
   &&proof.target.tags.CONTROLLER===e.context.playerId&&current.visible(proof.target,{types:['MINION'],zones:['PLAY']})
   &&activity.read(proof.target,'SILENCED').value===false&&activity.read(proof.target,'DORMANT').value===false
   &&equal(proof.targetPrimary,e.primary))
  ||!_reqBattlecryRepeat().verifyRepeatSources(e,p.modifiers,q.modifiers,e.context.playerId,{replays:e.actor.replays}))return false;
 const matchCause=actors.replayEffectCauseMatcher(e,p.sourceUse,q.sourceUse);
 const receipt=installationReceipt(e,p,q,matchCause);
 action.randomRefreshReplayReceipt=receipt;
 return receipt.currentPrefixConfirmed;
}
module.exports={PARENT,CHILD,KIND,BATTLECRY_IDS,originalMinionParameters,trigger,projectBoundBattlecry,projectBattlecry,observed,
 inspectReplay,bindReplayCandidate,buildReplayCandidates,validateAction,resolveForecast,
 captureInstallation,verifyBattlecry,spellInstallations,installationReceipt,capture,verify};
