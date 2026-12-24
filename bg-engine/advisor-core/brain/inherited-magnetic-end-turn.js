'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
// Shared binding for natural and inherited magnetic timed effects.
const facts=require('../data/card-catalog.json').records,current=require('../data/current-visible-state'),
 integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
 spriggan={BG32_171:'BG32_171e2',BG32_171_G:'BG32_171_Ge2'},
 sprigganMarks=new Set(Object.values(spriggan)),
 END={name:'end',field:'health',binding:'inheritedEndBinding',
  bodies:{BG26_146:1,BG26_146_G:2,BG32_171:1,BG32_171_G:2},
  marks:{BG26_146e2:1,BG26_146_Ge2:2,BG32_171e2:1,BG32_171_Ge2:2}},
 START={name:'start',field:'gold',binding:'inheritedStartBinding',bodies:{BG26_147:1,BG26_147_G:2},marks:{BG26_147e:'current-slot'}};
const id=e=>e?.id??e?.entityId;
const isSpriggan=cardId=>Object.hasOwn(spriggan,cardId)||sprigganMarks.has(cardId);
const fieldOf=(family,cardId)=>family===END&&isSpriggan(cardId)?'attack':family.field;
function candidate(source,family=END){return Object.hasOwn(family.bodies,source?.cardId??'')&&!(family===END&&isSpriggan(source.cardId))
 ||source?.enchantments?.some(e=>Object.hasOwn(family.marks,e.cardId))
 ||source?.magneticAttachments?.some(e=>e.projectionOnly&&Object.hasOwn(family.bodies,e.sourceCardId));}
function definition(cardId,c,amount,enchantment=false,family=END){const f=facts[cardId];
 return c?.id===cardId&&c.dbfId===f?.identity.dbfId&&c.set==='Battlegrounds'
  &&c.type===(enchantment?'Enchantment':'Minion')
  &&(family===END&&!isSpriggan(cardId)?plain(c.text)===(enchantment?'':'磁力')+`在你的回合结束时，获得+${amount}生命值。`
   :[f.printed.text,f.printed.templateText].some(t=>plain(c.text)===plain(t)));}
const paidMagneticMarks={BG26_146:'BG26_146e2',BG26_146_G:'BG26_146_Ge2',BG26_147:'BG26_147e',BG26_147_G:'BG26_147e'};
const hypnoMark=paidMagneticMarks.BG26_146;
const statSlots=['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
const stacksOnHost=grant=>grant.repeats===1&&['BG26_146','BG26_147'].includes(grant.sourceCardId);
function hypnoStack(mark,entities){
 // A recruit board can receive a new copy of the same enchantment after combat.
 const owner=mark.tags.CONTROLLER,creator=mark.tags.CREATOR;
 while(mark?.cardId===hypnoMark&&mark.tags.CONTROLLER===owner&&mark.tags.CREATOR===creator){
  if(mark.hypnoStack)return mark.hypnoStack;
  const parent=mark.tags.COPIED_FROM_ENTITY_ID;
  if(!integer(parent)||parent>=mark.id||!current.currentTag(mark,'COPIED_FROM_ENTITY_ID'))return null;
  mark=entities.get(parent);
 }
 return null;
}
function observedHypnoLayers(mark,entities){
 if(mark.cardId!==hypnoMark)return null;
 const stack=hypnoStack(mark,entities);
 return stack&&statSlots.every((key,i)=>current.currentTag(mark,key)&&mark.tags[key]===stack.stats[i])
  ?stack.layers:null;
}
function recordHypnoMerge(frame,entities){
 const donor=entities.get(frame.entityId),hostId=donor?.tags.TAG_SCRIPT_DATA_NUM_1;
 const within=line=>line>=frame.line&&line<=frame.completedAtSource.line;
 if(donor?.tagSources.TAG_SCRIPT_DATA_NUM_1?.channel!=='PowerTaskList'
  ||!donor.zoneTransitions?.some(move=>move.from==='PLAY'&&move.to==='SETASIDE'
   &&move.causes?.at(-1)?.frameId===frame.frameId&&move.channel==='PowerTaskList')
  ||entities.get(hostId)?.tags.CONTROLLER!==frame.owner)return;
 const delta=[donor.tags.ATK,donor.tags.HEALTH];
 if(!delta.every(integer)||!delta.some(n=>n>0))return;
 for(const mark of entities.values()){
  const t=mark.tags;
  if(mark.cardId!==hypnoMark||t.ATTACHED!==hostId||t.CONTROLLER!==frame.owner||t.ZONE!=='PLAY'||t.MAGNETIC!==1
   ||t.CREATOR_DBID!==facts.BG26_146.identity.dbfId||!statSlots.every(key=>{
    const write=mark.tagSources?.[key];return write?.channel==='PowerTaskList'&&within(write.line);
   }))continue;
  const installed=t.CREATOR===donor.id&&mark.zoneTransitions?.some(move=>move.to==='PLAY'
   &&move.causes?.at(-1)?.frameId===frame.frameId&&move.channel==='PowerTaskList');
  const prior=installed?{layers:0,stats:[0,0]}:hypnoStack(mark,entities);
  const stats=statSlots.map(key=>t[key]);
  if(prior&&stats.every((value,i)=>value-prior.stats[i]===delta[i]))mark.hypnoStack={layers:prior.layers+1,stats};
 }
}
function magneticGrant(source,host,repeats,cardFor){
 const sourceCardId=source.cardId,markCardId=paidMagneticMarks[sourceCardId];
 if(!markCardId)return null;
 const family=Object.hasOwn(START.bodies,sourceCardId)?START:END,amount=family.bodies[sourceCardId],
  card=cardFor(sourceCardId),mark=cardFor(markCardId);
 if(!definition(sourceCardId,card,amount,false,family)||!definition(markCardId,mark,amount,true,family)
  ||facts[sourceCardId].printed.rawTags.UNKNOWN_2787!==mark.dbfId)return null;
 return {owner:source.tags.CONTROLLER,sourceEntityId:id(source),sourceCardId,sourceDbfId:card.dbfId,
  hostId:id(host),markCardId,amount,timing:family.name,repeats};
}
function captureMagneticGrant(state,grant){
 const ledger=state.parser?.lifeResourceLedger?.();
 if(!ledger)return null;
 const canStack=stacksOnHost(grant);
 const taskSlot=(entity,slot)=>{
  const key='TAG_SCRIPT_DATA_NUM_'+slot,source=entity?.tagSources?.[key];
  return source?.channel==='PowerTaskList'&&current.currentTag(entity,key)
   ?{value:entity.tags[key],line:source.line}:null;
 };
 const marks=[];
 for(const entity of state.entities.values()){
  if(entity.cardId!==grant.markCardId||!current.visible(entity,{types:['ENCHANTMENT'],zones:['PLAY']}))continue;
  const t=entity.tags;
  if(t.ATTACHED!==grant.hostId||t.CONTROLLER!==grant.owner||(!canStack&&t.CREATOR!==grant.sourceEntityId)
   ||t.CREATOR_DBID!==grant.sourceDbfId||t.MAGNETIC!==1)continue;
  const amountTag=entity.tagSources?.TAG_SCRIPT_DATA_NUM_1;
  marks.push({id:entity.id,amount:grant.timing==='start'?_reqDataCurrentScriptSlots().read(entity,1).value:null,
   amountLine:amountTag?.channel==='PowerTaskList'?amountTag.line:null,
   creator:t.CREATOR,...(canStack&&grant.timing==='end'?{stats:[taskSlot(entity,1),taskSlot(entity,2)]}:{})});
 }
 const donor=state.entities.get(grant.sourceEntityId);
 const proof=require('../life-resource-events').captureIdentityFrames(state,
  [{id:grant.sourceEntityId,...(canStack?{hostSlot:taskSlot(donor,1)}:{})},...marks],ledger);
 return {...proof,line:state.parser.lineNumber};
}
function verifyMagneticGrant(grant,before,after,donorStats){
 if(!before||!after||before.lost||after.lost||before.context.playerId!==grant.owner
  ||before.context.playerId!==after.context.playerId||before.context.turn!==after.context.turn
  ||before.context.gameId!==after.context.gameId||before.watermark.streamId!==after.watermark.streamId
  ||before.watermark.epoch!==after.watermark.epoch)return false;
 const [source,...marks]=after.bodies,prior=new Map(before.bodies.slice(1).map(row=>[row.id,row])),
  fresh=marks.filter(row=>!prior.has(row.id)&&row.creator===grant.sourceEntityId),
  closed=after.frames.filter(f=>f.completed&&f.frameId>before.watermark.frameSequence&&f.line>before.line
   &&f.channel==='PowerTaskList'&&f.entityId===grant.sourceEntityId&&f.cardId===grant.sourceCardId
   &&f.owner===grant.owner&&['POWER','PLAY'].includes(f.type));
 const caused=(move,frame)=>move.channel==='PowerTaskList'&&move.line>before.line
  &&move.line<=frame.completedAtSource.line&&move.causes?.at(-1)?.frameId===frame.frameId;
 const departures=source.transitions.filter(z=>z.cardId===grant.sourceCardId&&!z.initial
  &&['HAND','PLAY'].includes(z.from)&&['SETASIDE','GRAVEYARD','REMOVEDFROMGAME'].includes(z.to));
 if(fresh.length===grant.repeats&&fresh.every(mark=>closed.some(frame=>departures.some(z=>caused(z,frame))
  &&mark.transitions.some(z=>z.cardId===grant.markCardId&&z.to==='PLAY'&&caused(z,frame))
  &&(grant.timing==='end'||mark.amount===grant.amount&&mark.amountLine>=frame.line&&mark.amountLine<=frame.completedAtSource.line))))return true;
 // In 37.2 repeated grants can update an existing mark with its original creator.
 if(!stacksOnHost(grant)||fresh.length||source.hostSlot?.value!==grant.hostId
  ||source.hostSlot.line<=before.line)return false;
 const pair=[donorStats?.attack,donorStats?.health];
 const healthStack=grant.timing==='end';
 return (!healthStack||pair.every(integer)&&pair.some(n=>n>0))&&closed.some(frame=>frame.type==='POWER'
  &&source.hostSlot.line<=frame.completedAtSource.line&&departures.some(z=>caused(z,frame))
  &&marks.some(mark=>{
   const previous=prior.get(mark.id);
   if(!previous||previous.creator!==mark.creator)return false;
   if(!healthStack)return integer(previous.amount)&&integer(mark.amount)&&mark.amount-previous.amount===grant.amount
    &&mark.amountLine>=frame.line&&mark.amountLine<=frame.completedAtSource.line;
   return mark.stats.every((slot,i)=>slot&&previous.stats[i]
    &&slot.line>=frame.line&&slot.line<=frame.completedAtSource.line&&slot.value-previous.stats[i].value===pair[i]);
  }));
}
function observedStartIncomeCarrier(source,entities,owner){
 const printed=facts[source?.cardId]?.printed;
 if(!printed||printed.mechanics.includes('TRIGGER_VISUAL')||printed.text?.includes('回合开始')
  ||!current.visible(source,{types:['MINION'],zones:['PLAY']})||source.tags.CONTROLLER!==owner
  ||source.tags.SILENCED||source.tags.DORMANT)return null;
 const layers=[];
 for(const mark of entities.values()){
  if(mark.tags?.ATTACHED!==source.id||mark.tags.CONTROLLER!==owner
   ||!current.visible(mark,{types:['ENCHANTMENT'],zones:['PLAY']}))continue;
  if(mark.cardId!=='BG26_147e'){
   if(facts[mark.cardId]?.printed.text?.includes('回合开始'))return null;
   continue;
  }
  const amount=_reqDataCurrentScriptSlots().read(mark,1).value;
  if(mark.tags.MAGNETIC!==1||!current.currentTag(mark,'ATTACHED')||!integer(amount))return null;
  layers.push({entityId:mark.id,cardId:mark.cardId,amount});
 }
 return layers.length?layers:null;
}
function bindNativeTimedAttachment(mark,hostId,index,cards){
 const family=Object.hasOwn(START.marks,mark.cardId)?START:Object.hasOwn(END.marks,mark.cardId)?END:null;
 if(!family)return;
 // SDK's projected origin is a donor DBF ID, while a client origin is an entity ID.
 const donor=Object.keys(family.bodies).find(cardId=>facts[cardId].identity.dbfId===mark.originEntityId);
 if(!donor)return;
 const card=cards.getCard(donor,false),amount=family.bodies[donor];
 if(!definition(donor,card,amount,false,family)||facts[donor].printed.rawTags.UNKNOWN_2787!==facts[mark.cardId].identity.dbfId)return;
 Object.assign(mark,{projectionOnly:true,projectionKind:'native-magnetic',attachedEntityId:hostId,
  projectionAttachmentKey:`native-magnetic:${hostId}:${index}:${mark.cardId}`,
  [family.binding]:{sourceCardId:mark.cardId,[fieldOf(family,mark.cardId)]:amount}});
}
function inspect(source,ctx,cards,{zone='PLAY',family=END}={}){
 if(!candidate(source,family))return null;
 const {bodies,marks}=family,fail=reason=>({status:'observation-boundary',reason}),get=cid=>cards.getCard(cid,false),
  // Spriggan's body already has a native primary with its own target correction.
  // Keep that primary separate from the attached grants in the same window.
  natural=family===END&&isSpriggan(source.cardId)?0:bodies[source.cardId],
  steps=[],enchantmentIds=[],projectionAttachmentKeys=[],seen=new Set();
 if(!(current.visible(source,{types:['MINION'],zones:[zone]})||require('./planning-state').isGeneratedProjection(source)
  ||require('./minion-copy').isCopiedProjection(source)||require('./golden-hammer').isProjectedForm(source))
  ||source.tags?.CARDTYPE!=='MINION'||source.tags.ZONE!==zone||source.tags.CONTROLLER!==ctx.playerId
  ||source.tags.SILENCED||source.tags.DORMANT)return fail('inherited-magnetic-end-current-host-unbound');
 if(natural){
  if(!definition(source.cardId,get(source.cardId),natural,false,family)||source.tags.CARDTEXT!=null
   &&plain(source.tags.CARDTEXT)!==plain(get(source.cardId).text))return fail('inherited-magnetic-end-body-definition-unbound');
  steps.push({[family.field]:natural,kind:'natural',sourceCardId:source.cardId});
 }
 for(const m of (source.enchantments||[]).filter(e=>Object.hasOwn(marks,e.cardId)).slice().sort((a,b)=>(a.timing??a.entityId)-(b.timing??b.entityId))){
  const field=fieldOf(family,m.cardId);
  if(m.projectionOnly&&(m.projectionKind==='copied-form'||m.projectionKind==='native-magnetic')&&m.attachedEntityId===id(source)
   &&m[family.binding]?.sourceCardId===m.cardId&&integer(m[family.binding][field])
   &&(marks[m.cardId]==='current-slot'||m[family.binding][field]===marks[m.cardId])
   &&definition(m.cardId,get(m.cardId),m[family.binding][field],true,family)){
   for(let i=0;i<(m[family.binding].layers??1);i++)steps.push({[field]:m[family.binding][field],kind:'projected-inherited-attachment',sourceCardId:m.cardId,projectionAttachmentKey:m.projectionAttachmentKey});
   projectionAttachmentKeys.push(m.projectionAttachmentKey);continue;
  }
  const raw={id:m.entityId,cardId:m.cardId,tags:m.sourceTags,tagSnapshot:m.tagSnapshot,tagSources:m.tagSources,memoryScriptSlots:m.memoryScriptSlots,live:m.live},t=raw.tags||{},
   amount=marks[m.cardId]==='current-slot'?_reqDataCurrentScriptSlots().read(raw,1).value:marks[m.cardId],
   texts=[get(m.cardId)?.text,facts[m.cardId]?.printed.templateText?.replaceAll('{0}',String(amount))];
  if(!integer(amount)||!definition(m.cardId,get(m.cardId),amount,true,family)||!current.visible(raw,{types:['ENCHANTMENT'],zones:['PLAY']})
   ||t.CONTROLLER!==ctx.playerId||t.ATTACHED!==id(source)||!current.currentTag(raw,'ATTACHED')
   ||[t.CARDTEXT,m.cardText].some(text=>text!=null&&!texts.some(known=>plain(text)===plain(known))))return fail(`inherited-magnetic-${family.name}-attachment-unbound:`+m.cardId);
  if(seen.has(m.entityId))continue;seen.add(m.entityId);
  if((natural||family===END&&isSpriggan(source.cardId)&&isSpriggan(m.cardId))
   &&(!integer(m.originEntityId)||!m.originEntityId||m.originEntityId===id(source)||!current.currentTag(raw,'CREATOR')))
   return fail('inherited-magnetic-end-natural-attachment-overlap-unbound');
  for(let i=0;i<(m.hypnoLayers??1);i++)steps.push({[field]:amount,kind:'observed-attachment',sourceCardId:m.cardId,enchantmentEntityId:m.entityId});
  enchantmentIds.push(m.entityId);
 }
 for(const m of source.magneticAttachments||[])if(m.projectionOnly&&Object.hasOwn(bodies,m.sourceCardId)){
  const amount=bodies[m.sourceCardId];if(!definition(m.sourceCardId,get(m.sourceCardId),amount,false,family)
   ||!(integer(m.sourceEntityId)&&m.sourceEntityId>0||typeof m.sourceEntityId==='string'&&m.sourceEntityId.length>0))return fail('inherited-magnetic-end-projected-donor-unbound');
  steps.push({[fieldOf(family,m.sourceCardId)]:amount,kind:'projected-magnetic-attachment',sourceCardId:m.sourceCardId,sourceEntityId:m.sourceEntityId});
 }
 return {status:'bound',natural:!!natural,hasAttachments:steps.some(s=>s.kind!=='natural'),enchantmentIds,projectionAttachmentKeys,steps,
  ...(family===START?{gold:steps.reduce((n,s)=>n+s.gold,0),naturalGold:natural??0,timing:'next-own-turn-start'}:{}),
  scope:family===END?'current ordered self-health and other-Mech Attack; fixed SDK stat callbacks; client chronology not live-verified'
   :'current natural/inherited start income; conditional retention; no current gold mutation'};
}
function endStatSequence(steps,source,ctx,cards){
 const recipients=[],sequence=[];
 if(steps.some(step=>step.attack!=null)){
  const races=require('../data/current-effective-races'),cardFor=cid=>cards.getCard(cid,false);
  for(const target of ctx.board){
   if(id(target)===id(source)||target.tags?.CONTROLLER!==ctx.playerId||target.tags.CARDTYPE!=='MINION'||target.tags.ZONE!=='PLAY')continue;
   const types=races.read(target,ctx,cardFor);
   if(!types)return null;
   if(types.races.some(r=>r==='MECHANICAL'||r==='MECH'||r==='ALL'))recipients.push(id(target));
  }
 }
 for(const step of steps){
  if(step.health!=null)sequence.push({targetId:id(source),targetZone:'BOARD',attack:0,health:step.health});
  else for(const targetId of recipients)sequence.push({targetId,targetZone:'BOARD',attack:step.attack,health:0});
 }
 return sequence;
}
function ownsAttachment(binding,m){return m.projectionOnly?binding.projectionAttachmentKeys?.includes(m.projectionAttachmentKey):binding.enchantmentIds.includes(m.entityId);}
function projectCopyBindings(source,projected,ctx,cards){
 for(const family of [END,START]){
 const bound=inspect(source,ctx,cards,{zone:source.tags.ZONE,family});if(bound?.status!=='bound')continue;
 for(const [i,m]of (source.enchantments||[]).entries()){
  const matching=bound.steps.filter(s=>s.kind==='observed-attachment'&&s.enchantmentEntityId===m.entityId
   ||s.kind==='projected-inherited-attachment'&&s.projectionAttachmentKey===m.projectionAttachmentKey);
  const [step]=matching;
  if(step&&projected.enchantments?.[i]){
   const field=fieldOf(family,step.sourceCardId);
   projected.enchantments[i][family.binding]={sourceCardId:step.sourceCardId,[field]:step[field],
    ...(matching.length>1?{layers:matching.length}:{})};
  }
 }
 }
}
module.exports={candidate,inspect,ownsAttachment,endStatSequence,projectCopyBindings,bindNativeTimedAttachment,recordHypnoMerge,observedHypnoLayers,
 magneticGrant,captureMagneticGrant,verifyMagneticGrant,observedStartIncomeCarrier,isPaidTimedDonor:cardId=>Object.hasOwn(paidMagneticMarks,cardId),
 endField:cardId=>fieldOf(END,cardId),endAttachmentId:cardId=>spriggan[cardId]??(cardId==='BG26_146'?'BG26_146e2':cardId==='BG26_146_G'?'BG26_146_Ge2':cardId),
 startBodyGold:(cardId,cards)=>!Object.hasOwn(START.bodies,cardId)?0:
  definition(cardId,cards.getCard(cardId,false),START.bodies[cardId],false,START)?START.bodies[cardId]:null,
 candidateStart:source=>candidate(source,START),inspectStart:(source,ctx,cards,options)=>inspect(source,ctx,cards,{...options,family:START})};
