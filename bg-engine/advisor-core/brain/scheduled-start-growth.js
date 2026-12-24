'use strict';
// A scheduled primary is a conditional asset, never present combat stats.
// Installation and future payout remain separate observations.
const schema='scheduled-turn-start-stats/v1';
const {COMPETITIVE_SPIRIT}=require('./secret-power');
function competitiveSpirit(sourceEntityId,context){
 return {schema,sourceEntityId,sourceCardId:COMPETITIVE_SPIRIT,context,
  attack:1,health:1,repetitions:1,timing:'next-own-turn-start',installationConfirmed:true};
}
function forecast(expected,action){
 return {schema,sourceEntityId:action.entityId,sourceCardId:action.cardId,
  context:structuredClone(expected.context),attack:expected.attack,health:expected.health,
  repetitions:expected.repetitions,timing:expected.timing,installationConfirmed:false};
}
function observe(brain,action,receipt){
 const pending=action.resourceGrowthExpected?.quilboar?.pendingStartBuff,installed=action.timeManagementReceipt,
  snapshot=receipt.growthSnapshot;
 if(action.cardId!=='BG31_881'||!pending||installed?.status!=='next-turn-effect-installed'
  ||receipt.result!=='ok'||receipt.effectStatus!=='confirmed'||receipt.receiptLevel!=='sendOption'
  ||!snapshot||pending.context.gameId!==snapshot.gameId||pending.context.turn!==snapshot.turn
  ||pending.context.playerId!==snapshot.playerId)return;
 const row={...forecast(pending,action),installationConfirmed:true,enchantmentEntityId:installed.enchantmentEntityId,
  actionAttemptId:receipt.actionAttemptId};
 brain.scheduledStartGrowth=[...(brain.scheduledStartGrowth||[]).filter(e=>e.sourceEntityId!==row.sourceEntityId
  ||e.context.gameId!==row.context.gameId),row];
}
function current(brain,state,cardFor,secrets=[]){
 if(!brain.scheduledStartGrowth?.length&&!secrets.length)return [];
 const context=require('./spell-runtime-context').observedStamp(state);
 if(!context)return [];
 const marks=brain.scheduledStartGrowth?.length?require('./quilboar-cycle').capturePendingStart(state,null,cardFor).marks:[];
 brain.scheduledStartGrowth=(brain.scheduledStartGrowth||[]).filter(e=>e.context.gameId===context.gameId
  &&e.context.playerId===context.playerId);
 const out=brain.scheduledStartGrowth.filter(e=>e.context.turn===context.turn&&marks.some(m=>m.id===e.enchantmentEntityId));
 if(secrets.length){
  const rule=require('../data/card-catalog.json').records[COMPETITIVE_SPIRIT],
   actual=cardFor(COMPETITIVE_SPIRIT);
  if(actual?.dbfId===rule.identity.dbfId&&actual.text===rule.printed.templateText)
   for(const source of secrets)out.push(competitiveSpirit(source.entityId,context));
 }
 return out;
}
function pendingSources(context){
 const rows=[...(context.scheduledStartGrowth||[]),...(context.flags?.scheduledTurnStartStats||[])],
  unique=new Map(rows.filter(e=>e.schema===schema&&['BG31_881',COMPETITIVE_SPIRIT].includes(e.sourceCardId)
   &&e.context.gameId===context.gameId&&e.context.turn===context.turn&&e.context.playerId===context.playerId)
   .map(e=>[e.sourceEntityId,e]));
 return [...unique.values()];
}
const receivesStartStats=(unit,owner)=>unit.tags.CONTROLLER===owner&&unit.tags.CARDTYPE==='MINION'
 &&unit.tags.ZONE==='PLAY'&&!unit.tags.DORMANT;

function projectPrimary(draft,source,{cards,random=null}={}){
 const recipients=draft.board.filter(unit=>receivesStartStats(unit,draft.playerId));
 if(!recipients.length&&source.sourceCardId===COMPETITIVE_SPIRIT)
  return {status:'modeled',events:[],unpriced:['competitive-spirit-empty-board-trigger-unobserved']};
 const sequence=[];
 for(let n=0;n<source.repetitions;n++)for(const unit of recipients)
  sequence.push({targetZone:'BOARD',targetId:unit.id,attack:source.attack,health:source.health});
 const actor={id:source.sourceEntityId,cardId:source.sourceCardId,tags:{CONTROLLER:draft.playerId,
  ZONE:source.sourceCardId===COMPETITIVE_SPIRIT?'SECRET':'GRAVEYARD',CARDTYPE:'SPELL'}};
 const result=sequence.length
  ?require('./sdk-end-turn').project(draft,actor,{cards,projectedOrder:true,random,primaryStatSequence:sequence})
  :{status:'modeled',events:[]};
 if(result.status!=='modeled')return result;
 // The payout belongs to this start only; even repeated projections across
 // later turns must not consume an already paid secret or Time Management.
 const waiting=e=>e.sourceEntityId!==source.sourceEntityId;
 if(draft.scheduledStartGrowth)draft.scheduledStartGrowth=draft.scheduledStartGrowth.filter(waiting);
 if(draft.flags?.scheduledTurnStartStats)
  draft.flags={...draft.flags,scheduledTurnStartStats:draft.flags.scheduledTurnStartStats.filter(waiting)};
 return {...result,events:result.events.map(e=>({...e,trigger:'scheduled-turn-start-primary',actualGainConfirmed:false}))};
}

function potential(context,board,horizon,increment){
 const pending=pendingSources(context),risk=context.survivalRisk;
 if(!pending.length)return {total:0,entries:[],status:'not-applicable'};
  // Same survival window as retained end-turn resources, with an explicit
  // one-round discount. This is a policy weight, not a survival probability.
 const weight=risk?.emergencySurvival||risk?.actualLethal||risk?.actualLethalRisk?0:Math.max(0,Math.min(1,horizon-1))*.7,
  projected=board.map(e=>({...e,tags:{...e.tags}})),entries=[];
 let total=0;
 for(const row of pending){
  const attack=row.attack*row.repetitions,health=row.health*row.repetitions,recipients=[];let primary=0;
  for(const unit of projected){
   if(!receivesStartStats(unit,context.playerId))continue;
   const gain=increment(unit,attack,health);if(!Number.isFinite(gain))continue;
   primary+=gain;recipients.push({entityId:unit.id,cardId:unit.cardId,attack,health});
   unit.tags.ATK+=attack;unit.tags.HEALTH+=health;
  }
  const value=primary*weight;total+=value;
  entries.push({...row,recipients,value,weight,primaryValue:primary,currentStatGain:0,
   timing:'next-own-turn-start',scope:'conditional primary on retained current roster; no extra stat callbacks credited',
   assumptions:['survive-next-combat','retain-recipients-until-next-own-start'],futurePayoutConfirmed:false});
 }
 return {total,entries,status:entries.length?'conditional-scheduled-primary':'not-applicable'};
}
function payments(brain,state){
 const context=require('./spell-runtime-context').observedStamp(state),ledger=state.parser?.lifeResourceLedger?.();
 if(!context||!ledger||ledger.lost)return [];
 const out=[],integer=n=>Number.isSafeInteger(n)&&n>=0,growthFrames=(ledger.scheduledGrowthActivations||[])
  .filter(f=>f.owner===context.playerId&&f.completed&&f.channel==='PowerTaskList'
   &&f.gameTurn===context.turn&&['MAIN_READY','MAIN_START_TRIGGERS'].includes(f.gameStep)),
  groups=[];
 for(const installed of brain.scheduledStartGrowth||[]){
  if(installed.context.gameId!==context.gameId||installed.context.playerId!==context.playerId
   ||context.turn!==installed.context.turn+2)continue;
  const frames=growthFrames.filter(f=>f.entityId===installed.enchantmentEntityId&&f.cardId==='BG31_881te2').sort((a,b)=>a.line-b.line);
  if(frames.length)groups.push({installed,frames});
 }
 for(const frame of growthFrames.filter(f=>f.cardId===COMPETITIVE_SPIRIT)){
  const source=state.entities.get(frame.entityId);
  if(source?.cardId!==COMPETITIVE_SPIRIT||source.tags.CONTROLLER!==context.playerId
   ||!['GRAVEYARD','REMOVEDFROMGAME'].includes(source.tags.ZONE))continue;
  groups.push({installed:competitiveSpirit(frame.entityId,context),frames:[frame]});
 }
 for(const {installed,frames} of groups){
  const cohort=frames[0].startBoard,attachments=frames.flatMap(f=>f.scheduledStatAttachments??[]),
   sourceAttached=attachments.length>0,rows=sourceAttached?attachments:frames.flatMap(f=>f.scheduledStatChanges),recipients=[];
  for(const unit of cohort){
   const changes=rows.filter(r=>r.entityId===unit.entityId&&(sourceAttached||r.cardId===unit.cardId)&&r.owner===context.playerId
    &&r.gameTurn===context.turn
    &&integer(r.prev)&&integer(r.value)&&r.value>=r.prev),axes={};
   for(const [tag,amount]of [['ATK',installed.attack],['HEALTH',installed.health]]){
    const pulses=changes.filter(r=>r.tag===tag&&r.value>r.prev);
    const matched=pulses.filter(r=>sourceAttached?r.value-r.prev===amount:r.value-r.prev>=amount);
    axes[tag]={pulses:matched.length,gain:matched.reduce((n,r)=>n+r.value-r.prev,0),
     nominal:amount*installed.repetitions,confirmed:amount===0||
      (sourceAttached?matched.length===installed.repetitions&&matched.length===pulses.length:matched.length>=installed.repetitions)};
   }
   recipients.push({...unit,attackGain:axes.ATK.gain,healthGain:axes.HEALTH.gain,
    attackPulses:axes.ATK.pulses,healthPulses:axes.HEALTH.pulses,
    expectedAttack:axes.ATK.nominal,expectedHealth:axes.HEALTH.nominal,
    confirmed:axes.ATK.confirmed&&axes.HEALTH.confirmed});
  }
  const extraRecipientIds=[...new Set(rows.filter(r=>!cohort.some(e=>e.entityId===r.entityId)).map(r=>r.entityId))],
   confirmed=recipients.length>0&&recipients.every(r=>r.confirmed)&&!extraRecipientIds.length;
  out.push({schema:'scheduled-stat-payment/v1',status:confirmed?'observed-next-start-primary':'partial-source-stat-changes',
   context,sourceEntityId:installed.sourceEntityId,sourceCardId:installed.sourceCardId,
   enchantmentEntityId:installed.enchantmentEntityId,originActionAttemptId:installed.actionAttemptId,
   observationId:[ledger.streamId,ledger.epoch,installed.sourceEntityId,context.turn,frames.map(f=>f.frameId).join(',')].join(':'),
   recipients,extraRecipientIds,frameIds:frames.map(f=>f.frameId),...(sourceAttached?{proof:'source-attached-stat-pulses'}:{}),
   evidence:{streamId:ledger.streamId,epoch:ledger.epoch,frames:structuredClone(frames)},
   observedSourceStatGain:recipients.reduce((n,r)=>n+r.attackGain+r.healthGain,0),
   futurePayoutConfirmed:confirmed,actualGainConfirmed:confirmed,trainingLabel:false,
   scope:'applied next-own-start source frames; initial cohort; nested other-source growth excluded'});
 }
 return out;
}
module.exports={forecast,observe,current,pendingSources,projectPrimary,potential,payments};
