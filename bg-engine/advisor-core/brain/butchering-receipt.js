'use strict';
const equal=require('node:util').isDeepStrictEqual,core=require('./butchering'),
 runtime=require('./spell-runtime-context'),handUse=require('./hand-known-spells'),
 undead=require('./undead-player-bonus'),current=require('../data/current-visible-state'),
 identity=require('../life-resource-events'),races=require('../data/current-effective-races'),
 portrait=require('./undead-sacrifice-models').plaguewalker,triples=require('./triple-reward'),
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;

function validate(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=action.butcheringExpected;
 return action.kind==='play'&&action.cardId===core.ID&&action.target===e?.targetEntityId&&!!ctx
  &&equal(core.inspect(ctx,ctx.hand.find(x=>id(x)===action.entityId),action.target,cardFor),e);
}
function row(raw){
 if(!raw)return null;
 const stat=key=>current.currentTag(raw,key)&&integer(raw.tags?.[key])?raw.tags[key]:null,
  health=stat('HEALTH'),damage=stat('DAMAGE');
 return {id:id(raw),cardId:raw.cardId,owner:raw.tags?.CONTROLLER,zone:raw.tags?.ZONE,
  cardType:raw.tags?.CARDTYPE,visible:current.visible(raw,{zones:['PLAY','HAND']}),
  attack:stat('ATK'),health,damage,currentHealth:integer(health)&&integer(damage)?health-damage:null,
  reborn:current.currentTag(raw,'REBORN')&&raw.tags.REBORN===1,
  ...(raw.cardId==='BG25_011pe'?{auraSlots:[1,2].map(i=>raw.tagSources?.['TAG_SCRIPT_DATA_NUM_'+i])}:{})};
}
function capture(state,action,cardFor){
 const e=action.butcheringExpected,ctx=runtime.fromState(state,cardFor),context=runtime.observedStamp(state),
  source=ctx?.hand.find(x=>id(x)===action.entityId),binding=ctx&&core.inspect(ctx,source,e.targetEntityId,cardFor),
  use=handUse.captureHandUse(state,action,cardFor),
  rows=[...state.entities.values()].filter(x=>x.tags?.CONTROLLER===context?.playerId
   &&(x.tags.CARDTYPE==='MINION'||x.cardId==='BG25_011pe'&&x.tags.ZONE==='PLAY')
   ||id(x)===e.sourceEntityId||id(x)===e.targetEntityId).map(row),
  cohort=[...(ctx?.board||[]),...(ctx?.hand||[])].filter(x=>x.tags?.CARDTYPE==='MINION').map(x=>
   ({...row(state.entities.get(id(x))),races:races.read(x,ctx,cardFor)}));
 // The card-specific current binding vouches for this hand definition; the
 // shared hand-use verifier owns departure and the closed actor frame.
 use.handBound=!!binding;
 return {context,line:state.parser?.lineNumber,binding,use,definitionBound:core.definition(cardFor(core.ID)),
  ...(e.portraitSources?.length||triples.recruitDeathTripleCard(e.targetCardId)?triples.captureSelectedAcquisition(state,cardFor):{}),
  ...(e.portraitSources?.length?{portrait:portrait.capture(state,cardFor)}:{}),
  source:row(state.entities.get(e.sourceEntityId)),target:row(state.entities.get(e.targetEntityId)),
  aura:undead.observe(state,cardFor),cohort,cohortKnown:!!ctx,identity:identity.captureIdentityFrames(state,rows)};
}
function targetDeath(e,a,b){
 const mark=a.identity?.watermark,next=b.identity?.watermark,old=a.target,now=b.target,owner=e.context.playerId;
 if(!equal(e.context,a.context)||!equal(a.context,b.context)||!mark||!next||a.identity.lost||b.identity.lost
  ||typeof mark.streamId!=='string'||mark.streamId!==next.streamId||mark.epoch!==next.epoch
  ||!integer(mark.frameSequence)||!integer(next.frameSequence)||next.frameSequence<mark.frameSequence
  ||!integer(a.line)||!integer(b.line)||b.line<=a.line
  ||old?.id!==e.targetEntityId||now?.id!==old.id||old.cardId!==e.targetCardId||now.cardId!==old.cardId
  ||old.owner!==owner||now.owner!==owner||old.cardType!=='MINION'||now.cardType!=='MINION'
  ||old.zone!=='PLAY'||!old.visible)return null;
 const actor=f=>f.frameId>mark.frameSequence&&['PLAY','POWER'].includes(f.type)
  &&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===owner
  &&f.channel==='PowerTaskList'&&f.line>a.line&&(f.targetId==null||f.targetId===e.targetEntityId),
  sourceMoves=b.use.transitions.filter(t=>t.cardId===e.sourceCardId&&!t.initial&&t.from==='HAND'
   &&t.channel==='PowerTaskList'&&t.line>a.line&&t.line<=b.line),
  death=b.identity.bodies.find(x=>x.id===old.id)?.transitions.find(t=>t.cardId===old.cardId&&!t.initial
   &&t.from==='PLAY'&&t.to==='GRAVEYARD'&&t.channel==='PowerTaskList'&&t.line>a.line&&t.line<=b.line
   &&t.causes?.some(f=>actor(f)&&!b.identity.open.some(o=>o.frameId===f.frameId)
    &&sourceMoves.some(m=>m.causes?.some(s=>actor(s)&&s.frameId===f.frameId&&s.line===f.line))));
 if(!death)return null;
 const root=death.causes.find(f=>actor(f)&&!b.identity.open.some(o=>o.frameId===f.frameId)
  &&sourceMoves.some(m=>m.causes?.some(s=>actor(s)&&s.frameId===f.frameId&&s.line===f.line)));
 return {entityId:old.id,cardId:old.cardId,line:death.line,actorFrameId:root.frameId};
}
function castFrames(e,frames,death){
 const outer=frames.find(f=>f.frameId===death.actorFrameId&&f.type==='PLAY'&&f.completed),
  primary=outer&&frames.find(f=>f.type==='POWER'&&f.completed&&f.owner===e.context.playerId
   &&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.targetId===e.targetEntityId
   &&f.line<death.line&&f.completedAtSource.line>death.line&&f.parents.some(p=>p.frameId===outer.frameId));
 return {outer,primary};
}
function attackContributions(e,b,death,frames,auraBefore,auraAfter){
 const {primary,outer}=frames,weavers=(e.weaverSources??[]).filter(source=>source.attack>0),
  victimAttack=e.victimDeathrattleAttack??0;
 if(!death||!primary||!victimAttack&&!weavers.length)return null;
 const changes=outer.butcheringAuraChanges?.filter(change=>change.tag==='TAG_SCRIPT_DATA_NUM_1'
   &&change.entityId===auraBefore.auraEntityId&&change.attached===auraBefore.playerEntityId)??[],
  victim=victimAttack>0?changes[0]:null,index=victim?1:0,spell=changes[index];
 if(changes.length!==index+1+weavers.length||!spell||spell.frameId!==primary.frameId
  ||spell.line<=death.line||spell.line>primary.completedAtSource.line)return null;
 const observed=[];
 let attack=auraBefore.attack;
 function add(change,source,entityId,cardId,delta){
  if(change.prev!==attack||change.value!==attack+delta)return false;
  observed.push({source,entityId,cardId,line:change.line,delta});
  attack=change.value;
  return true;
 }
 if(victim){
  const frame=b.identity.frames.find(f=>f.frameId===victim.frameId&&f.type==='TRIGGER'&&f.triggerKeyword==='DEATHRATTLE'
   &&f.completed&&f.entityId===death.entityId&&f.cardId===death.cardId&&f.owner===e.context.playerId
   &&death.line<=f.line&&f.line<=victim.line&&victim.line<=f.completedAtSource.line
   &&f.completedAtSource.line<spell.line&&f.parents.some(p=>p.frameId===primary.frameId));
  if(!frame||!add(victim,'deathrattle',death.entityId,death.cardId,victimAttack))return null;
 }
 if(!add(spell,'spell',e.sourceEntityId,e.sourceCardId,e.pair[0]))return null;
 const remaining=new Map(weavers.map(source=>[source.entityId,source]));
 for(const change of changes.slice(index+1)){
  const frame=b.identity.frames.find(f=>f.frameId===change.frameId&&f.type==='TRIGGER'&&f.completed
   &&f.owner===e.context.playerId&&f.line>primary.completedAtSource.line&&f.line<=change.line
   &&change.line<=f.completedAtSource.line&&f.completedAtSource.line<=outer.completedAtSource.line
   &&f.parents.some(p=>p.frameId===outer.frameId));
  const source=remaining.get(frame?.entityId);
  if(!source||frame.cardId!==source.cardId||!add(change,'weaver',source.entityId,source.cardId,source.attack))return null;
  remaining.delete(source.entityId);
 }
 return !remaining.size&&attack===auraAfter.attack?observed:null;
}
function initialAuraReceipt(e,a,b,primary){
 if(!primary||a.identity.bodies.some(row=>row.cardId==='BG25_011pe'&&row.zone==='PLAY')
  ||!undead.ready(b.aura)||!equal([b.aura.attack,b.aura.health],e.pair))return null;
 const body=b.identity.bodies.find(row=>row.id===b.aura.auraEntityId),created=body?.created;
 if(!body||a.identity.entityIds.includes(body.id)||created?.kind!=='full'||created.complete!==true
  ||created.cardId!=='BG25_011pe'||created.channel!=='PowerTaskList'||created.line<=primary.line
  ||!body.auraSlots.every(slot=>slot?.initial&&slot.channel===created.channel
   &&slot.line>=created.line&&slot.line<=primary.completedAtSource.line))return null;
 const birth=body.transitions.find(move=>move.initial&&move.to==='PLAY'&&move.channel==='PowerTaskList'
  &&move.line>=created.line&&move.line<=primary.completedAtSource.line&&move.causes?.at(-1)?.frameId===primary.frameId);
 return birth?{status:'confirmed',frameId:primary.frameId,pair:e.pair,createdEntityId:body.id}:null;
}
function primaryAuraReceipt(e,aura,{outer,primary}){
 if(!primary)return null;
 if(!undead.ready(aura))return {status:'unobserved',frameId:primary.frameId};
 const relevant=outer.butcheringAuraChanges.filter(change=>change.entityId===aura.auraEntityId
  &&change.attached===aura.playerEntityId&&change.frameId===primary.frameId),
  axes=e.pair.map((delta,index)=>{
   const changes=relevant.filter(change=>change.tag==='TAG_SCRIPT_DATA_NUM_'+(index+1));
   return delta===0&&!changes.length||changes.length===1&&integer(changes[0].prev)
    &&changes[0].value-changes[0].prev===delta;
  });
 return axes.every(Boolean)?{status:'confirmed',frameId:primary.frameId,pair:e.pair}:
  {status:'unobserved',frameId:primary.frameId};
}
function rebornReceipt(e,a,b,death,{primary}){
 if(!death||!a.target.reborn)return null;
 const entities=primary?b.identity.bodies.flatMap(body=>{
  if(body.cardId!==e.targetCardId||body.owner!==e.context.playerId||body.zone!=='PLAY'
   ||a.identity.entityIds.includes(body.id)||body.created?.complete!==true||body.created.channel!=='PowerTaskList')return [];
  const arrival=body.transitions.find(move=>{
   const leaf=move.causes?.at(-1);
   return move.initial&&move.to==='PLAY'&&move.channel==='PowerTaskList'&&move.line>death.line
    &&move.causes.some(f=>f.frameId===primary.frameId)&&leaf?.type==='TRIGGER'&&leaf.triggerKeyword==='REBORN'
    &&leaf.entityId===death.entityId&&leaf.cardId===death.cardId&&leaf.owner===e.context.playerId
    &&b.identity.frames.some(f=>f.frameId===leaf.frameId&&f.completed);
  });
  return arrival?[{fromEntityId:death.entityId,entityId:body.id,cardId:body.cardId,line:arrival.line,
   attack:body.attack,maxHealth:body.health,currentHealth:body.currentHealth,damage:body.damage}]:[];
 }):[];
 return {status:entities.length===1?'confirmed':'unobserved',entities};
}
function auraReceipt(e,p,q,death,frames){
 const a=p.aura,b=q.aura,known=undead.ready(a)&&undead.ready(b)&&integer(e.pair[0]),
  weaverAttack=(e.weaverSources??[]).reduce((sum,source)=>sum+source.attack,0),
  attackDelta=known?e.pair[0]+(e.victimDeathrattleAttack??0)+weaverAttack:null,
  before=known?{...a,health:null}:null,after=known?{...b,health:null}:null,
  contributions=known?attackContributions(e,q,death,frames,a,b):null,
  attack=known&&(!e.victimDeathrattleAttack||!!death)&&(!weaverAttack||!!contributions)
   &&undead.verify({before,after:{...before,attack:before.attack+attackDelta}},before,after,e.context.playerId),
  health=attack&&integer(e.pair[1])&&undead.knownHealth(a)&&undead.knownHealth(b)&&undead.verify({before:a,
   after:{...a,attack:a.attack+attackDelta,health:a.health+e.pair[1]}},a,b,e.context.playerId);
 return {attack:{status:attack?'confirmed':'unobserved',before:a?.attack??null,after:b?.attack??null,delta:attack?attackDelta:null,
   ...(attack&&contributions?{contributions}:attack&&e.victimDeathrattleAttack>0?{scope:'observed-aggregate-attack'}:{})},
  health:{status:health?'confirmed':'unobserved',before:a?.health??null,after:b?.health??null,delta:health?e.pair[1]:null}};
}
function portraitReceipt(e,a,b,death,frames){
 if(!e.portraitSources?.length)return null;
 const expected=integer(a.handMax)?Math.min(e.portraitSources.length,Math.max(0,a.handMax-a.hand.length+1)):null,
  arrivals=frames.primary?portrait.attributedHandArrivals(e,a,b,frames.outer,frames.primary,death):[];
 return {status:frames.primary&&arrivals.length===expected?'confirmed':'unobserved',expected,arrivals};
}
function summonTripleReceipt(e,before,after,frames){
 const cardId=triples.recruitDeathTripleCard(e.targetCardId),{outer,primary}=frames;
 if(!cardId||!outer||!primary||!before.generatedAcquisition||!after.generatedAcquisition)return null;
 const owner=e.context.playerId,oldIds=new Set(before.existingIds),
  dbfId=require('../data/card-catalog.json').records[e.targetCardId].identity.dbfId,
  arrivals=after.generatedAcquisition.rows.flatMap(row=>{
   if(row.cardId!==cardId||oldIds.has(row.id)||row.tags.CREATOR!==e.targetEntityId||row.tags.CREATOR_DBID!==dbfId)return [];
   const birth=row.zoneTransitions?.find(z=>z.to==='PLAY'&&z.initial&&z.channel==='PowerTaskList'
    &&z.causes?.some(f=>f.frameId===primary.frameId)&&z.causes.some(f=>f.type==='TRIGGER'
     &&f.triggerKeyword==='DEATHRATTLE'&&f.entityId===e.targetEntityId&&f.cardId===e.targetCardId&&f.owner===owner));
   return birth?[{entityId:row.id,cardId,arrivalLine:birth.line,stayed:row.tags.ZONE==='PLAY'}]:[];
  });
 if(!arrivals.length)return null;
 const handRow=require('./activation-spell-payout').handRow,
  handBefore=before.hand.map(handRow).sort((a,b)=>a.id-b.id),
  checker=after.identity.frames.filter(f=>f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'
   &&f.owner===owner&&f.completed&&f.parents.some(p=>p.frameId===outer.frameId));
 const merge=triples.verifyGeneratedAcquisition({...e,owner,heroCardId:before.generatedAcquisition.heroCardId,
  handMax:before.handMax,handBefore,requested:arrivals.length,arrivals:arrivals.length},before,after,
  {handCards:handBefore},{handCards:after.hand.map(handRow)},{
   creatorIds:[e.sourceEntityId,e.targetEntityId],removedEntityIds:[e.sourceEntityId,e.targetEntityId],
   acceptCard:row=>arrivals.some(arrival=>arrival.entityId===row.id),
   selectedBoardArrivals:arrivals,attributedBoardArrivals:arrivals.filter(a=>a.stayed).map(a=>a.entityId),
   tripleCheckerFrames:checker,matchEffectCause:zone=>zone.causes?.find(f=>f.frameId===outer.frameId)
  });
 return merge.confirmed?{...merge,status:'confirmed'}:null;
}
function survivingReceipt(e,a,b,attackAxis){
 const rows=[];
 for(const old of a.cohort.filter(x=>x.id!==e.targetEntityId)){
  const next=b.cohort.find(x=>x.id===old.id&&x.cardId===old.cardId&&x.owner===old.owner),
   undeadType=old.races?.races?.some(r=>r==='UNDEAD'||r==='ALL');
  const departed=b.identity?.bodies.find(x=>x.id===old.id)?.transitions.some(t=>!t.initial
    &&t.channel==='PowerTaskList'&&t.line>a.line&&t.line<=b.line&&t.from===old.zone&&t.to!==old.zone);
  if(!next||next.zone!==old.zone){
   if(!departed)rows.push({entityId:old.id,cardId:old.cardId,zone:old.zone,status:'unobserved',reason:'surviving-identity-unobserved'});
   continue;
  }
  const
   known=old.visible&&next.visible&&!departed&&old.owner===e.context.playerId
    &&!!old.races&&equal(old.races,next.races)&&e.pair.every(integer)
    &&[old.attack,next.attack,old.health,next.health,old.damage,next.damage,old.currentHealth,next.currentHealth].every(integer),
   pair=undeadType?[attackAxis.delta??e.pair[0]+(e.victimDeathrattleAttack??0),e.pair[1]]:[0,0],
   confirmed=known&&(!(e.weaverSources?.some(source=>source.attack>0))||attackAxis.status==='confirmed')
    &&next.attack>=old.attack+pair[0]
    &&next.health>=old.health+pair[1]&&next.currentHealth>=old.currentHealth+pair[1]&&next.damage===old.damage;
  rows.push({entityId:old.id,cardId:old.cardId,zone:old.zone,status:confirmed?'confirmed':'unobserved',
   undead:old.races?!!undeadType:null,expectedGain:e.pair.every(integer)?pair:null,
   before:{attack:old.attack,maxHealth:old.health,currentHealth:old.currentHealth,damage:old.damage},
   after:{attack:next.attack,maxHealth:next.health,currentHealth:next.currentHealth,damage:next.damage}});
 }
 return rows;
}
function verify(action,before,after){
 const e=action.butcheringExpected,a=before?.butcheringProof,b=after?.butcheringProof;
 if(!e||action.kind!=='play'||action.cardId!==core.ID||e.sourceEntityId!==action.entityId
  ||e.sourceCardId!==action.cardId||action.target!==e.targetEntityId||!a||!b||!equal(a.binding,e)
  ||!a.definitionBound||!b.definitionBound)return false;
 const sourceUseConfirmed=handUse.verifyHandUse(action,e,a.use,b.use,before,after),
  death=sourceUseConfirmed?targetDeath(e,a,b):null,frames=death?castFrames(e,b.identity.frames,death):{},
  initialAuraGain=initialAuraReceipt(e,a,b,frames.primary),
  auraBefore=initialAuraGain?{...a,aura:{...b.aura,attack:0,health:0}}:a,
  auraAxes=auraReceipt(e,auraBefore,b,death,frames),portraitArrival=portraitReceipt(e,a,b,death,frames),
  summonTriple=summonTripleReceipt(e,a,b,frames),
  survivingStats=survivingReceipt(e,a,b,auraAxes.attack),
  primaryAuraGain=initialAuraGain??primaryAuraReceipt(e,b.aura,frames),rebornArrival=rebornReceipt(e,a,b,death,frames),
  actualGainConfirmed=!!death&&auraAxes.attack.status==='confirmed'&&auraAxes.health.status==='confirmed'
   &&(!primaryAuraGain||primaryAuraGain.status==='confirmed')
   &&a.cohortKnown&&b.cohortKnown&&survivingStats.every(x=>x.status==='confirmed'),
  oldIds=new Set(a.identity?.entityIds||[]),observedNewEntityIds=b.cohort.filter(x=>!oldIds.has(x.id)).map(x=>x.id);
 action.butcheringReceipt={schema:'butchering-cast-result/v1',context:e.context,sourceEntityId:e.sourceEntityId,
  sourceCardId:e.sourceCardId,targetEntityId:e.targetEntityId,targetCardId:e.targetCardId,
  status:death?'confirmed-source-use-and-target-death':sourceUseConfirmed?'confirmed-source-use':'input-unobserved',
  sourceUseConfirmed,targetDeathConfirmed:!!death,targetDeath:death,auraAxes,survivingStats,
  ...(portraitArrival?{portraitArrival}:{}),
  ...(summonTriple?{summonTriple}:{}),
  ...(primaryAuraGain?{primaryAuraGain}:{}),...(rebornArrival?{rebornArrival}:{}),
  observedNewEntityIds,nativeCallbackStatus:'unconfirmed',actualGainConfirmed,trainingLabel:false,
  scope:'actual hand use, same-actor target death, observed own aura, surviving current/max health and attributed arrivals'};
 return sourceUseConfirmed&&!!death&&(!portraitArrival||portraitArrival.status==='confirmed');
}
module.exports={validate,capture,verify,targetDeath};
