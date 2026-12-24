'use strict';

const CANDLE='BG36_MagicItem_208t';
const runtime=require('./spell-runtime-context'),current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),handUse=require('./hand-known-spells'),
 {cloneSharingLive}=require('./state-semantics'),
 {isDeepStrictEqual:equal}=require('node:util');
const quality=require('./tavern-cast-parameters').deathrattleQuality,activation=require('./activation-model');
const payouts=require('./activation-spell-payout');
const {handlesRandomHandSpell}=require('../engine/adapters/engine-hand-arrival-adapter');
const BOUNDARY='replayed-deathrattle-effects-require-observation';
const id=e=>e?.id??e?.entityId;
const COMMAND='BG37_894';
const THUNDER_KNIGHTS=new Map([['BG37_Giant_830',1],['BG37_Giant_830_G',2]]);

function commandReward(ctx,target,cardFor){
 const count=THUNDER_KNIGHTS.get(target.cardId),build=ctx.clientBuild??ctx.game?.clientBuild;
 const fixed=ctx.mode==='solo'&&count&&require('../data/season-card-data').seasonCardData(build);
 if(!fixed)return null;
 const matches=id=>{const observed=cardFor(id),printed=fixed.card(id);
  return observed?.dbfId===printed.dbfId&&observed.text===printed.text;};
 return matches(target.cardId)&&matches(COMMAND)?{cardId:COMMAND,count,creatorDbf:fixed.card(target.cardId).dbfId}:null;
}
function isTarget(entity,owner,cardFor){
 return current.visible(entity,{zones:['PLAY']})&&entity.tags.CONTROLLER===owner
  &&activity.read(entity,'SILENCED').value===false&&activity.read(entity,'DORMANT').value===false
  &&(cardFor(entity.cardId)?.mechanics?.includes('DEATHRATTLE')||
   entity.tags.DEATHRATTLE===1&&current.currentTag(entity,'DEATHRATTLE')||
   payouts.mysticEssenceBinding(entity,owner,cardFor)!=null);
}
function inspect(ctx,action,cardFor){
 const context=runtime.stamp(ctx);
 if(!context||action.kind!=='play'||action.cardId!==CANDLE)return null;
 const source=ctx.hand.find(e=>id(e)===action.entityId&&e.cardId===CANDLE),
  target=ctx.board.find(e=>id(e)===action.target),definition=cardFor(CANDLE);
 if(!current.visible(source,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})
  ||source.tags.CONTROLLER!==ctx.playerId||definition?.spellSchool!=='SPELLCRAFT'
  ||!handUse.definitionBound(source,{card:cardFor})||!isTarget(target,ctx.playerId,cardFor))return null;
 // The applied client spell omits a COST tag. Use the frozen zero cost
 // unless there is a current explicit quote.
 const cost=source.tags.COST??definition.cost;
 if(!Number.isSafeInteger(cost)||cost<0||cost>ctx.gold
  ||source.tags.COST!=null&&!current.currentTag(source,'COST'))return null;
 const bound=/^BG36_318(?:_G)?$/.test(target.cardId)
  ?require('./tavern-cast-parameters').inspect(target,ctx.playerId,cardFor):null,
  deity=bound&&ctx.deity?.playerId===ctx.playerId&&require('./deity-state').deityReady(ctx.deity)?ctx.deity:null,
  spellQuality=quality.binding(target,ctx.playerId,cardFor),
  mysticEssence=payouts.mysticEssenceBinding(target,ctx.playerId,cardFor),
  tavernSpellDeathrattle=handlesRandomHandSpell(target.cardId,'deathrattleSpawn'),
  fixedSpell=commandReward(ctx,target,cardFor);
 return {schema:'recruit-deathrattle-replay/v1',context,sourceEntityId:id(source),sourceCardId:CANDLE,
  targetEntityId:id(target),targetCardId:target.cardId,cost,
  ...(mysticEssence?{mysticEssence}:{}),
  ...(tavernSpellDeathrattle?{tavernSpellDeathrattle:true}:{}),
  ...(fixedSpell?{fixedSpell}:{}),
  ...(spellQuality?{spellQuality:{amount:spellQuality.amount,
   before:require('./global-info-state').select(ctx)?.[quality.healthKey]??null}}:{}),
  ...(deity?{deity:{entityId:deity.playerEntityId,cardId:deity.cardId,before:[deity.attack,deity.health],pair:bound.before}}:{})};
}
function buildCandidates({action,entity,ctx,brain,durationMs,prospective}){
 if(prospective)return [];
 const get=cid=>brain.card(cid),candidates=[];
 for(const target of action.target==null?action.targets??[]:[action.target]){
  const input={...action,cardId:CANDLE,target,spellSource:'ordinary'};
  const at=node=>inspect(node,input,get),expected=at(ctx);
  if(!expected)continue;
  const pair=expected.deity?.pair??(expected.spellQuality?[0,expected.spellQuality.amount]:null);
  const bind=basis=>({...input,deathrattleReplayExpected:basis,reason:basis.deity
   ?'触发无面转化者的当前亡语，成长到账后继续'
   :basis.spellQuality?'触发黑暗傀儡师的当前亡语，酒馆法术强化后重算'
   :basis.fixedSpell?'触发雷霆骑士的亡语，确认号令元素入手后继续':'触发友方亡语，观察实际结果后继续'});
  candidates.push({action:bind(expected),cost:expected.cost,durationMs,handEntity:id(entity),utility:0,
   terminal:true,modelBoundary:BOUNDARY,
   ...(pair?.some(n=>n>0)?{growthRouteIds:['observed-deathrattle-replay'],
    currentPrimaryOrderHint:{sourceEntityId:expected.sourceEntityId,sourceCardId:CANDLE,
     targetEntityId:expected.targetEntityId,targetCardId:expected.targetCardId,
     attack:pair[0],health:pair[1]}}:{}),
   actionForState:node=>{const basis=at(node);return basis&&basis.cost===expected.cost?bind(basis):null;},
   apply:(draft,node)=>{
    const basis=at(node);if(!basis||!basis.deity&&!basis.spellQuality&&!basis.mysticEssence&&!basis.tavernSpellDeathrattle&&!basis.fixedSpell)return;
    const source=node.hand.find(e=>id(e)===basis.sourceEntityId),working=cloneSharingLive(draft),
     result=require('./sdk-end-turn').project(working,source,{cards:brain.cards,projectedOrder:true,
      primaryTavernSpell:{mode:'recruit-deathrattle-replay',targetId:target}});
    if(result.status!=='modeled')return;
    Object.assign(draft,working);
    draft.transitionEvents=[...(draft.transitionEvents??[]),...result.events.map((event,index)=>({
     ...event,sourceId:String(basis.sourceEntityId),effectId:`deathrattle-replay:${index}:${event.kind??event.trigger}`,
     phase:'recruit',lifetime:event.lifetime??'permanent',uncertainty:'current-modeled-trigger',
     benefit:(event.attack??0)+(event.health??0)
    }))];
   }});
 }
 return candidates;
}
function ownedQualityUse(node,candidate,root){
 const a=candidate.action,spell=node.hand.find(e=>id(e)===a.entityId),
  change=node.flags?.tavernSpellQualityProjections?.[a.entityId];
 return candidate.deferredGuideSpell&&candidate.cost===0&&!candidate.forecastOnly&&!a.forecastOnly
  &&spell?.cardId===a.cardId&&spell.tags.CONTROLLER===node.playerId
  &&root.hand.some(e=>id(e)===a.entityId&&e.cardId===a.cardId)
  &&(a.target==null||node.board.some(e=>id(e)===a.target))&&change?.owner===node.playerId
  &&change.cardId===a.cardId&&!change.branchRequiresObservation&&change.after?.[1]>change.before?.[1];
}
function bindQualityUse(node,candidate,cards){
 const preflight=require('./spell-action-preflight'),cardFor=cid=>cards.getCard(cid,false),
  action={...candidate.action,forecastOnly:true,spellSource:'tavern'};
 delete action.targetBuffExpected;
 const expected=preflight.terminalBinding(action,node,cardFor,{cards}),effect=expected?.profile?.effect;
 if(!effect||effect.duration!=='permanent'
  ||!['stats','stats-all-friendly','stats-leftmost-friendly','stats-and-keyword','stats-and-toggle-keyword'].includes(effect.kind)
  ||effect.kind==='stats-and-keyword'&&!effect.nativeKeywordPrimary)return null;
 // Compare one directly owned primary under the same plan budget. Its input
 // and any cast callbacks are rebound from the actual candle receipt.
 return preflight.bindTerminalCandidate({action,handEntity:candidate.handEntity,
  cost:0,durationMs:candidate.durationMs,ownedSpellAssessment:true}, {card:cardFor,cards},expected);
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);
 return !!ctx&&!!action.deathrattleReplayExpected&&equal(action.deathrattleReplayExpected,inspect(ctx,action,cardFor));
}
function capture(state,action,cardFor){
 const e=action.deathrattleReplayExpected,ledger=state.parser.lifeResourceLedger();
 return {...handUse.captureHandUse(state,action,cardFor),
  firings:structuredClone(ledger.identityFrames.filter(f=>f.triggerKeyword==='DEATHRATTLE'&&f.entityId===e.targetEntityId)),
  ...(e.mysticEssence||e.fixedSpell?{arrivalInventory:payouts.captureArrivalInventory(state)}:{}),
  ...(e.spellQuality?{spellQuality:activation.currentSpellQuality(runtime.fromState(state,cardFor),cardFor),
   playerEntityId:state.humanPlayer()?.entityId}:{}),
  deity:e.deity?require('./deity-state').observedDeity(state):null};
}
function fixedSpellArrivals(e,p,q,frames){
 if(!frames.length)return [];
 const owner=e.context.playerId,a=p.arrivalInventory,b=q.arrivalInventory;
 const handBefore=a.hand.map(payouts.handRow).sort((x,y)=>x.id-y.id),old=new Set(handBefore.map(row=>row.id));
 const arrivals=b.hand.filter(row=>!old.has(row.id)&&row.cardId===e.fixedSpell.cardId&&row.tags.CREATOR===e.targetEntityId
  &&row.tags.CREATOR_DBID===e.fixedSpell.creatorDbf&&current.currentTag(row,'CREATOR_DBID')
  &&row.zoneTransitions?.some(move=>move.to==='HAND'&&move.channel==='PowerTaskList'
   &&frames.some(frame=>move.line>=frame.line&&move.line<=frame.completedAtSource.line
    &&move.causes?.some(cause=>cause.frameId===frame.frameId))));
 if(!arrivals.length||arrivals.length>e.fixedSpell.count*frames.length)return [];
 const byId=new Set(arrivals.map(row=>row.id));
 return payouts.verifyArrivals({handBefore,arrivals:arrivals.length,owner},a,b,{handCards:handBefore},
  {handCards:b.hand.filter(row=>old.has(row.id)||byId.has(row.id)).map(payouts.handRow)},
  {removedEntityId:e.sourceEntityId,acceptCreator:(_row,raw)=>raw.tags.CREATOR===e.targetEntityId,
   acceptCard:row=>byId.has(row.id)&&['SPELL','BATTLEGROUND_SPELL'].includes(row.cardType)})
  ?arrivals.map(row=>({entityId:row.id,cardId:row.cardId,sourceEntityId:e.targetEntityId})):[];
}
function verify(action,before,after){
 const e=action.deathrattleReplayExpected,p=before.deathrattleReplayProof,q=after.deathrattleReplayProof;
 if(!handUse.verifyHandUse(action,e,p,q,before,after)||before.gold-e.cost!==after.gold)return false;
 const owns=(f,type)=>f.type===type&&f.entityId===e.sourceEntityId&&f.cardId===CANDLE
  &&f.owner===e.context.playerId&&f.targetId===e.targetEntityId&&f.channel==='PowerTaskList'&&f.line>p.line;
 const frames=q.firings.filter(f=>f.type==='TRIGGER'&&f.completed&&f.channel==='PowerTaskList'&&f.cardId===e.targetCardId
  &&f.owner===e.context.playerId&&f.line>p.line&&f.completedAtSource?.line<=q.line
  &&f.parents?.some(parent=>owns(parent,'PLAY')&&!q.openFrameIds.includes(parent.frameId))
  &&f.parents?.some(parent=>owns(parent,'POWER')));
 if(!frames.length)return false;
 if((e.deity||e.spellQuality||e.mysticEssence||e.fixedSpell)&&[before.targetEntity,after.targetEntity].some(target=>
  target?.id!==e.targetEntityId||target.cardId!==e.targetCardId
  ||target.controller!==e.context.playerId||target.zone!=='PLAY'))return false;
 const primaryFrames=frames.filter(f=>f.effectIndex==null||f.effectIndex<0),
  sourcePowers=[...new Set(frames.flatMap(f=>f.parents.filter(parent=>owns(parent,'POWER')).map(parent=>parent.frameId)))],
  mysticEssenceArrivals=e.mysticEssence&&sourcePowers.length===1?payouts.mysticEssenceArrivals({
   priorInventory:p.arrivalInventory,nextInventory:q.arrivalInventory,sources:[e.mysticEssence],frames,
   owner:e.context.playerId,rootFrameId:sourcePowers[0],before,after}):[];
 const commands=e.fixedSpell?fixedSpellArrivals(e,p,q,primaryFrames):[];
 if((e.deity||e.spellQuality)&&!primaryFrames.length)return false;
 let deityGain=null,spellQuality=null;
 if(e.deity){
  const a=p.deity,b=q.deity,d=e.deity;
  if([a,b].some(unit=>unit?.playerEntityId!==d.entityId||unit.cardId!==d.cardId||!unit.statsKnown)
   ||!equal([a.attack,a.health],d.before))return false;
  const changes=primaryFrames.flatMap(f=>f.deityChanges||[]);
  const seen=['attack','health'].map((axis,i)=>{
   const rows=changes.filter(r=>r.axis===axis&&r.entityId===d.entityId);
   let value=d.before[i];
   for(const row of rows){if(row.prev!==value||!Number.isSafeInteger(row.value))return null;value=row.value;}
   return value===b[axis]&&value===d.before[i]+primaryFrames.length*d.pair[i]?value-d.before[i]:null;
  });
  if(seen.some(v=>v===null))return false;
  deityGain={attack:seen[0],health:seen[1]};
 }
 if(e.spellQuality){
  const {amount,before:initial}=e.spellQuality,health=amount*primaryFrames.length,
   a=p.spellQuality,b=q.spellQuality,afterHealth=b.quality[quality.healthKey];
  if(a.quality[quality.healthKey]!==initial||p.playerEntityId!==q.playerEntityId)return false;
  const observed=activation.spellQualityApplication({attack:0,health},a,b);
  if(observed.contradicted)return false;
  const changes=primaryFrames.flatMap(f=>f.globalChanges||[])
   .filter(row=>row.entityId===p.playerEntityId&&row.owner===e.context.playerId&&row.key===quality.healthKey),
   baseline=initial??changes[0]?.prev;
  let value=baseline;
  for(const change of changes){
   if(change.prev!==value||!Number.isSafeInteger(change.value))return false;
   value=change.value;
  }
  const applied=health>0&&changes.length>0&&Number.isSafeInteger(baseline)&&value===afterHealth&&value===baseline+health;
  spellQuality={healthDelta:health,applicationStatus:applied?'observed':health?'unobserved':'zero-current-delta',
   actualGainConfirmed:applied,observations:observed.observations};
 }
 action.deathrattleReplayReceipt={status:'confirmed',targetEntityId:e.targetEntityId,
  targetCardId:e.targetCardId,triggerCount:frames.length,currentUseConfirmed:true,
  deityGain,...(spellQuality?{spellQuality}:{}),...(e.mysticEssence?{mysticEssenceArrivals}:{}),
  ...(e.fixedSpell?{fixedSpellArrivals:commands}:{}),
  actualGainConfirmed:!!deityGain||spellQuality?.actualGainConfirmed===true||mysticEssenceArrivals.length>0||commands.length>0,
  trainingLabel:false};
 return true;
}
module.exports={CANDLE,BOUNDARY,isTarget,buildCandidates,ownedQualityUse,bindQualityUse,validateAction,capture,verify};
