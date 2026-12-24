'use strict';
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqMagneticCountGrowth = () => require('./magnetic-count-growth');
const {isDeepStrictEqual:equal}=require('node:util');
const {present}=require('../data/observed-values');
const activity=require('../data/current-activity');
const jouster=()=>require('./season15/junk-jouster');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const plain=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const DRONES=new Set(['BG36_506','BG36_506_G']);
function generatedSources(ctx){return (ctx.board||[]).filter(e=>['BG36_851','BG36_851_G','BG36_853','BG36_853_G'].includes(e.cardId)
 &&e.tags?.CONTROLLER===ctx.playerId&&!e.tags.SILENCED&&!e.tags.DORMANT).map(e=>({
 family:e.cardId.startsWith('BG36_851')?'played-satellite-native-stats':'spell-satellite-native-stats',entityId:e.id,cardId:e.cardId}));}
function localRepeatFor(node,host,cardFor){
 const c=cardFor(host.cardId),expected=host.cardId.endsWith('_G')?3:2;
 const rule=DRONES.has(host.cardId)&&c?.set==='Battlegrounds'&&c.type==='Minion'
  &&plain(c.text)===`圣盾。发动（{0}）：在本回合中，对本随从的下一个磁力吸附额外触发${expected===3?'2次':'一次'}。`;
 const planned=node.flags?.magneticEmpowers?.[host.id];
 if(planned)return rule&&planned.cardId===host.cardId&&planned.repeats===expected?expected:null;
 if(host.tags?.['4945']===1)return rule&&!host.tags.SILENCED&&!host.tags.DORMANT?expected:null;
 const buffs=(host.enchantments||[]).filter(e=>e.cardId==='BG36_506e');
 if(!buffs.length)return 1;
 return rule&&buffs.length===1&&buffs[0].originEntityId===host.id?expected:null;
}
function bindingFor(node,host,cardFor){
 const local=localRepeatFor(node,host,cardFor),global=require('./magnetic-multiplier').inspect(node,cardFor);
 if(local==null||!global)return null;
 // The frozen sources bind each multiplier independently. Their joint
 // ordering remains a lower-bound prefix until observed, rather than zero.
 return {repeats:Math.max(local,global.repeats),localRepeats:local,global,
  exact:local===1||global.repeats===1};
}
function repeatFor(node,host,cardFor){return bindingFor(node,host,cardFor)?.repeats??null;}
function unmodeledCallbacks(node,cardFor,{copiesExact=false}={}){
 const growth=_reqMagneticCountGrowth(),unknown=!cardFor||!growth.inspect(node,cardFor);
 return [...(node.board||[]),...(node.hand||[])].filter(e=>!e.tags?.SILENCED&&!e.tags?.DORMANT
  &&(!copiesExact&&['BG26_149','BG26_149_G'].includes(e.cardId)&&e.tags?.ZONE==='PLAY'||unknown&&(growth.weight(e,cardFor||(()=>null))!==0)));
}
function attach(draft,{hostId,attack,health,keywords={},sourceCardId,sourceEntityId,countGrowthWeight,copying=false},cardFor,
 {cards=null,random=null,nativeStats=false,jousterListeners=[],missionBinding}={}){
 const host=draft.board.find(e=>e.id===hostId);if(!host||![attack,health,host.tags?.ATK,host.tags?.HEALTH].every(integer))return null;
 const magneticMission=require('./season15/magnetic-mission'),mission=missionBinding===undefined
  ?magneticMission.inspect(draft,host,sourceCardId,cardFor):missionBinding;
 if(mission===undefined)return {status:'observation-boundary',reason:'magnetic-mission-current-progress-unobserved'};
 const binding=bindingFor(draft,host,cardFor),repeats=binding?.repeats,
  donorMultiplier=magneticMission.donorMultiplier(draft,sourceCardId,cardFor),
  interpreters=interpreter.inspect(draft,cardFor);
 if(!repeats||!interpreters)return null;
 const growth=_reqMagneticCountGrowth(),growthBinding=growth.inspect(draft,cardFor),
  donorWeight=countGrowthWeight??growth.weight({cardId:sourceCardId,tags:{}},cardFor);
 const rawAttack=attack,rawHealth=health,copySources=copying?[]:copy.inspect(draft,cardFor),
  beforeStats=nativeStats?['board','hand'].flatMap(zone=>(draft[zone]||[]).filter(e=>e.tags?.CARDTYPE==='MINION')
   .map(e=>({id:e.id,cardId:e.cardId,zone,attack:e.tags.ATK,health:e.tags.HEALTH}))):[],nativeEvents=[],unpriced=[];
 let copiesKnown=copySources!=null,copiesExact=true,magnetizations=0;
 attack+=interpreters.attack;health+=interpreters.health;
 if(![host.tags.ATK+attack*repeats,host.tags.HEALTH+health*repeats].every(integer))return null;
 const repeatConsumption=binding.localRepeats>1?repeatReceipt.expectation(draft,host,binding.localRepeats):null;
 let next={...host,tags:{...host.tags,...(binding.localRepeats>1&&DRONES.has(host.cardId)?{'4945':0}:{})},
  enchantments:(host.enchantments||[]).filter(e=>binding.localRepeats===1||e.cardId!=='BG36_506e'),
  magneticAttachments:[...(host.magneticAttachments||[])]};
 draft.board=draft.board.map(e=>e.id===hostId?next:e);
 // The native magnetic operation grants its keywords independently of the
 // host's older temporary grants; expiry of those older layers cannot erase it.
 const countGrowth=[],copies=[];
 const donor={id:sourceEntityId,cardId:sourceCardId,tags:{CONTROLLER:draft.playerId,CARDTYPE:'MINION',ZONE:'HAND'}};
 const multiply=(multiplier,provider)=>{
  const recipient=draft.board.find(e=>e.id===hostId),factor=multiplier-1,
   gainAttack=recipient.tags.ATK*factor,gainHealth=(recipient.tags.HEALTH-(recipient.tags.DAMAGE??0))*factor;
  if(!nativeStats){
   recipient.tags={...recipient.tags,ATK:recipient.tags.ATK+gainAttack,HEALTH:recipient.tags.HEALTH+gainHealth};
   return null;
  }
  const result=_reqSdkEndTurn().project(draft,provider??recipient,{cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),
   projectedOrder:true,random,primaryStats:{targetId:hostId,targetZone:'BOARD',attack:gainAttack,health:gainHealth}});
  if(result.status!=='modeled')return result;
  nativeEvents.push(...result.events);unpriced.push(...result.unpriced||[]);
  return null;
 };
 for(let i=0;i<repeats;i++){
  next=draft.board.find(e=>e.id===hostId);
  const delta=growthBinding?(donorWeight||0)*magnetizations:0,a=attack+delta,h=health+delta;
  if(nativeStats){
   const result=_reqSdkEndTurn().project(draft,donor,
    {cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),projectedOrder:true,random,
     primaryStats:{targetId:hostId,targetZone:'BOARD',attack:a,health:h}});
   if(result.status!=='modeled')return result;
   nativeEvents.push(...result.events);unpriced.push(...result.unpriced||[]);next=draft.board.find(e=>e.id===hostId);
  }
  next={...next,tags:{...next.tags,...(!nativeStats?{ATK:next.tags.ATK+a,HEALTH:next.tags.HEALTH+h}:{})},
   magneticAttachments:[...next.magneticAttachments,{sourceCardId,sourceEntityId,attack:a,health:h,keywords:{...keywords},
    ...(donorWeight?{countGrowthWeight:donorWeight}:{}),projectionOnly:true}]};
  // SDK magnetizeToTarget applies stats and their callbacks before copying
  // donor keywords. Repeats must observe the preceding complete result.
  for(const [key,value]of Object.entries(keywords))if(value&&!present(next.tags[key]))next.tags[key]=1;
  draft.board=draft.board.map(e=>e.id===hostId?next:e);
  draft.flags={...draft.flags,temporaryHeroKeywords:require('./hero-current-stats').temporaryKeywordMarks(draft)
   .filter(m=>m.id!==hostId||!keywords[m.keyword])};
  if(growthBinding)countGrowth.push(...growth.advance(draft,cardFor,{excludeId:sourceEntityId}));
  magnetizations++;
  if(integer(draft.globalInfo?.MagnetizedThisGame))draft.globalInfo={...draft.globalInfo,MagnetizedThisGame:draft.globalInfo.MagnetizedThisGame+1};
  if(donorMultiplier){const boundary=multiply(donorMultiplier,donor);if(boundary)return boundary;}
  if(mission&&i<mission.remainingBefore){
   const recipient=draft.board.find(e=>e.id===hostId),remaining=mission.remainingBefore-i-1;
   magneticMission.advance(recipient,remaining);
   if(remaining===0){const boundary=multiply(mission.multiplier);if(boundary)return boundary;}
  }
  for(const listener of jousterListeners){
   const source=draft.board.find(e=>e.id===listener.entityId);
   if(nativeStats){
    const result=_reqSdkEndTurn().project(draft,source,{cards,projectedOrder:true,random,
     primaryStats:{targetId:hostId,targetZone:'BOARD',afterMagnetizePair:listener.amounts}});
    if(result.status!=='modeled')return result;
    nativeEvents.push(...result.events);unpriced.push(...result.unpriced||[]);
   }else draft.board=draft.board.map(e=>({...e,tags:{...e.tags,
    ATK:e.tags.ATK+listener.amounts[0],HEALTH:e.tags.HEALTH+listener.amounts[1]}}));
  }
  for(const source of copySources||[]){
   if(source.entityId===hostId)continue;
   for(let j=0;j<source.copies;j++){
    const donor=copy.donor({sourceCardId,attack:rawAttack+delta,health:rawHealth+delta,keywords},draft,cardFor);
    if(!donor){copiesKnown=false;continue;}
    copiesExact&&=donor.exact;
    const r=attach(draft,{...donor,hostId:source.entityId,sourceEntityId:source.entityId,copying:true},cardFor,{cards,random,nativeStats,jousterListeners});
    if(!r){copiesKnown=false;continue;}
    if(r.status&&r.status!=='modeled')return r;
    nativeEvents.push(...(r.nativeEvents||[]));
    unpriced.push(...r.unpriced||[]);
    magnetizations+=r.magnetizations;
    copies.push({zone:'board',targetId:source.entityId,targetCardId:source.cardId,sourceCardId,attack:r.attack,health:r.health,
     repeats:r.repeats,scope:donor.exact?'fixed-rule-copy':'known-copy-prefix'});
    countGrowth.push(...(r.countGrowth||[]).filter(e=>e.targetId!==source.entityId));
   }
  }
 }
 if(draft.flags?.magneticEmpowers?.[hostId]){const pending={...draft.flags.magneticEmpowers};delete pending[hostId];draft.flags={...draft.flags,magneticEmpowers:pending};}
 const count=draft.globalInfo?.MagnetizedThisGame;
 if(integer(count)){
  if(!binding.exact||!copiesKnown){
   const keys=draft.globalInfoKnown===true?Object.keys(draft.globalInfo):draft.globalInfoKnownFields||[];
   draft.globalInfo={...draft.globalInfo};delete draft.globalInfo.MagnetizedThisGame;
   draft.globalInfoKnown=false;draft.globalInfoKnownFields=keys.filter(k=>k!=='MagnetizedThisGame');
  }
 }
 const final=draft.board.find(e=>e.id===hostId);
 const events=nativeStats?[...nativeEvents,...beforeStats.flatMap(before=>{
  const after=draft[before.zone]?.find(e=>e.id===before.id);if(!after)return [];
  const attributed=nativeEvents.filter(e=>e.targetId===before.id),attack=after.tags.ATK-before.attack-attributed.reduce((n,e)=>n+(e.attack||0),0),
   health=after.tags.HEALTH-before.health-attributed.reduce((n,e)=>n+(e.health||0),0);
  return attack||health?[{sourceEntityId,targetId:before.id,zone:before.zone,attack,health,lifetime:'permanent'}]:[];
 })]:undefined;
 return {repeats,localRepeats:binding.localRepeats,exact:binding.exact,attack:final.tags.ATK-host.tags.ATK,health:final.tags.HEALTH-host.tags.HEALTH,
  ...(nativeStats?{nativeEvents,events,...(unpriced.length?{unpriced:[...new Set(unpriced)]}:{})}:{}),
  magnetizations,copiesKnown,copiesExact,...(copies.length?{copies}:{}),
  ...(countGrowth.length?{countGrowth}:{}),
  ...(binding.global.repeats>1?{globalRepeat:binding.global}:{}),...(repeatConsumption?{repeatConsumption}:{}),
  ...(interpreters.sources.length?{interpreters}:{})};
}
function spellAttachmentEvents(merged,{sourceId,sourceCardId,target,attack,health}){
 const targetId=target.id??target.entityId;
 return [...(merged.events||[]).map(e=>({...e,kind:e.lifetime==='until-next-turn'?'temporary-stats':'permanent-stats',
   sourceEntityId:e.sourceEntityId??sourceId,trigger:'guide-satellite-native-stats'})),
  {kind:merged.events?'magnetic-attachment':'permanent-stats',zone:'board',targetId,targetCardId:target.cardId,
   attack:merged.events?0:merged.attack,health:merged.events?0:merged.health,sourceEntityId:sourceId,trigger:'guide-satellite-attachment',
   magneticAttachment:{sourceEntityId:sourceId,sourceCardId,targetId,targetCardId:target.cardId,attack,health,repeats:merged.repeats,
    ...(merged.interpreters?{interpreterAttack:merged.interpreters.attack,interpreterHealth:merged.interpreters.health}:{}),
    ...(merged.globalRepeat?{globalRepeats:merged.globalRepeat.repeats}:{})},
   ...(merged.globalRepeat?{magneticGlobalRepeat:merged.globalRepeat}:{}),
   ...(merged.interpreters?{magneticInterpreters:merged.interpreters}:{}),
   ...(merged.repeatConsumption?{magneticRepeatConsumption:merged.repeatConsumption}:{})},
  ...(!merged.events?[...(merged.countGrowth||[]).filter(e=>e.targetId!==targetId).map(e=>({...e,kind:'permanent-stats',
   sourceEntityId:sourceId,trigger:'magnetic-count-growth'})),
   ...(merged.copies||[]).map(e=>({...e,kind:'permanent-stats',sourceEntityId:e.targetId,trigger:'beatboxer-magnetic-copy'}))]:[])];
}
const { magneticDefinition } = require('../data/magnetic-definition');
const extraHostDefinitions=new Map([
 ['BG_DEEP_015',[112364,'UNDEAD','磁力。复生可以磁力吸附在机械或亡灵上。']],
 ['BG_DEEP_015_G',[112366,'UNDEAD','磁力。复生可以磁力吸附在机械或亡灵上。']],
 ['BG31_859',[119202,'ELEMENTAL','磁力。可以磁力吸附在机械和元素上。']],
 ['BG31_859_G',[119203,'ELEMENTAL','磁力。可以磁力吸附在机械和元素上。']],
]);
function extraMagneticHostRace(card){
 const rule=extraHostDefinitions.get(card?.id);
 return rule&&card.dbfId===rule[0]&&card.set==='Battlegrounds'&&card.type==='Minion'
  &&magneticDefinition(card)&&plain(card.text)===rule[2]?rule[1]:null;
}
function simpleMagnetic(card){return card?.set==='Battlegrounds'&&card.type==='Minion'
 &&magneticDefinition(card)&&(/^(?:磁力[。]?(?:圣盾[。]?(?:嘲讽[。]?)?)?|圣盾[。]?磁力[。]?)$/.test(plain(card.text))
  ||extraMagneticHostRace(card)!==null);}
function knownAttachment(card){return simpleMagnetic(card)||_reqMagneticCountGrowth().definition(card)
 ||require('./volumizer-first-use').definitionBound(card);}
// Value a known generated resource's later use with the SAME attachment
// operation used by recruit planning. The shadow never becomes current state.
function conditionalResourceUse(snapshot,resources,{cards,valueBoard,recruit,forecastBudget}={}){
 const empty={value:0,discount:.5,steps:[],unpriced:[],actualGainConfirmed:false,executionAuthority:false,
  scope:'conditional next-recruit magnetic stat prefix; retained board and resources required'};
 if(!resources?.length||!cards?.getCard||typeof valueBoard!=='function')return empty;
 resources=resources.filter(e=>knownAttachment(cards.getCard(e.cardId,false))
  &&[e.tags?.ATK,e.tags?.HEALTH].every(integer)&&e.tags.HEALTH>0&&!e.tags.SILENCED&&!e.tags.DORMANT);
 if(!resources.length)return empty;
 const expired=recruit?{status:'modeled',nextState:recruit}:require('./hero-current-stats').expireTurnEffects(snapshot,{cards});
 if(expired.status!=='modeled')return {...empty,unpriced:expired.unknown};
 const shadow=require('./state-semantics').makeSearchState(expired.nextState),cardFor=id=>cards.getCard(id,false),steps=[],unpriced=[];
 // A current-turn "next magnetic" activation expires before these cards can
 // be used. Permanent interpreters, copies and global repeats remain bound.
 shadow.flags={...shadow.flags,magneticEmpowers:{}};
 shadow.board=shadow.board.map(e=>({...e,tags:{...e.tags,...(DRONES.has(e.cardId)?{'4945':0}:{})},
  enchantments:(e.enchantments||[]).filter(mark=>mark.cardId!=='BG36_506e')}));
 const baseline=valueBoard(shadow.board);
 if(!Number.isFinite(baseline))return empty;
 let states=[shadow];
 for(const resource of resources){
  const donor=states[0].hand.find(e=>e.id===resource.id&&e.cardId===resource.cardId),card=cardFor(donor?.cardId);
  if(!donor||!knownAttachment(card)||!states.every(s=>s.hand.some(e=>e.id===donor.id&&e.cardId===donor.cardId
   &&[e.tags?.ATK,e.tags?.HEALTH].every(integer)&&e.tags.HEALTH>0)))continue;
  let best=null;
  const hosts=state=>require('./magnetic-merge').observedMagneticHosts(state.board,state.playerId,
   {ctx:state,cardFor,sourceCardId:donor.cardId});
  for(const host of hosts(states[0])){
   require('./decision-budget').checkForecastBudget(forecastBudget,'next-recruit-magnetic.attach');
   if(!states.every(s=>hosts(s).some(e=>e.id===host.id)))continue;
   const outcomes=[];let unavailable=null;
   for(const parent of states){
    const all=_reqSdkEndTurn().enumerate(parent,donor.id,{completeTransition:(draft,random)=>{
     const held=draft.hand.find(e=>e.id===donor.id);draft.hand=draft.hand.filter(e=>e.id!==held.id);
     const effect=attach(draft,{hostId:host.id,attack:held.tags.ATK,health:held.tags.HEALTH,
      sourceCardId:held.cardId,sourceEntityId:held.id,
      keywords:Object.fromEntries(['TAUNT','DIVINE_SHIELD','REBORN','WINDFURY','VENOMOUS','POISONOUS','STEALTH']
       .map(k=>[k,held.tags[k]??card.mechanics?.includes(k)]))},cardFor,{cards,random,nativeStats:true});
     if(!effect)return {status:'observation-boundary',reason:'generated-magnetic-native-use-unmodeled'};
     if(effect.status&&effect.status!=='modeled')return effect;
     const volumizer=require('./volumizer-first-use');
     const firstUse=volumizer.definitionBound(card)?volumizer.projectRetained(draft,parent,held,cardFor):[];
     return {status:'known',nextState:draft,effect,firstUse};
    }});
    if(all.status!=='enumerated'){unavailable=all.reason??'generated-magnetic-native-outcomes-unmodeled';break;}
    outcomes.push(...all.worlds.map(w=>({draft:w.draft,effect:w.result.effect,firstUse:w.result.firstUse,value:valueBoard(w.draft.board)})));
   }
   if(unavailable){unpriced.push(unavailable);continue;}
   if(!outcomes.every(w=>Number.isFinite(w.value)))continue;
   const value=Math.min(...outcomes.map(w=>w.value));
   if(!best||value>best.value)best={outcomes,value,hostId:host.id};
  }
  if(!best)continue;
  states=best.outcomes.map(w=>w.draft);steps.push({sourceEntityId:donor.id,sourceCardId:donor.cardId,hostId:best.hostId,
   attack:Math.min(...best.outcomes.map(w=>w.effect.attack)),health:Math.min(...best.outcomes.map(w=>w.effect.health)),
   repeats:best.outcomes[0].effect.repeats,outcomes:states.length,handSizeAfter:Math.max(...states.map(w=>w.hand.length)),
   ...(best.outcomes.length===1&&best.outcomes[0].firstUse.length?{firstUse:best.outcomes[0].firstUse}:{}),
   exact:best.outcomes.every(w=>w.effect.exact&&w.effect.copiesKnown&&w.effect.copiesExact&&!w.effect.unpriced?.length)});
  unpriced.push(...best.outcomes.flatMap(w=>w.effect.unpriced||[]));
  if(!steps.at(-1).exact)unpriced.push('magnetic-secondary-order-or-copy-quality-unobserved');
 }
 if(!steps.length)unpriced.push('generated-magnetic-next-use-host-or-mechanism-unbound');
 return {...empty,value:Math.max(0,Math.min(...states.map(s=>valueBoard(s.board)))-baseline)*empty.discount,steps,unpriced:[...new Set(unpriced)]};
}

// ── Section 2: magnetic-interpreter ─────────────────────────────────────────
const INTERPRETER_TEXT='每当你使用或磁力吸附一个机械时，使其获得+{0}/+{1}。',
 INTERPRETER_DEFS={BG31_177:115678,BG31_177_G:115679};

function inspectInterpreter({board=[],playerId},cardFor){
 const sources=[];let attack=0,health=0;
 for(const e of board){
  if(!INTERPRETER_DEFS[e.cardId]||e.tags?.CONTROLLER!==playerId||e.tags.ZONE!=='PLAY')continue;
  const silenced=activity.read(e,'SILENCED').value,dormant=activity.read(e,'DORMANT').value;
  if(silenced===true||dormant===true)continue;
  const c=cardFor?.(e.cardId),a=e.tags.TAG_SCRIPT_DATA_NUM_1,h=e.tags.TAG_SCRIPT_DATA_NUM_2;
  if(silenced!==false||dormant!==false||![a,h].every(integer)||c?.dbfId!==INTERPRETER_DEFS[e.cardId]
   ||c.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!==INTERPRETER_TEXT
   ||e.tags.CARDTEXT!=null&&plain(e.tags.CARDTEXT)!==INTERPRETER_TEXT)return null;
  attack+=a;health+=h;sources.push({entityId:e.id??e.entityId,cardId:e.cardId,owner:playerId,attack:a,health:h});
 }
 return {schemaVersion:1,attack,health,sources:sources.sort((a,b)=>a.entityId-b.entityId)};
}

function sameInterpreterRoster(expected,board,owner){
 if(!expected)return false;
 const current=inspectInterpreter({board,playerId:owner},id=>({id,dbfId:INTERPRETER_DEFS[id],type:'Minion',set:'Battlegrounds',text:INTERPRETER_TEXT}));
 return equal(current,expected);
}

function captureInterpreter(state,cardFor){
 const owner=state.humanPlayer?.()?.playerId;
 return {gameId:state.gameId,turn:state.turn,phase:state.phase,owner,
  binding:inspectInterpreter({board:[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION')
   .map(e=>state.currentEntity?.(e)??e),playerId:owner},cardFor)};
}

function verifyInterpreter(expected,before,after,owner){
 return !!expected&&before?.phase==='recruit'&&after?.phase==='recruit'
  &&before.gameId===after.gameId&&before.turn===after.turn&&before.owner===owner&&after.owner===owner
  &&equal(expected,before.binding)&&equal(expected,after.binding);
}

function routeUnits(entity,playerId,cardFor){
 if(!INTERPRETER_DEFS[entity.cardId])return 1;
 const binding=inspectInterpreter({board:[entity],playerId},cardFor),normal=cardFor('BG31_177');
 const a=normal?.tags?.TAG_SCRIPT_DATA_NUM_1,h=normal?.tags?.TAG_SCRIPT_DATA_NUM_2;
 if(!binding||!integer(a)||!integer(h)||a<=0||h<=0)return 1;
 const units=binding.attack/a;
 return Number.isInteger(units)&&units>=1&&binding.health/h===units?units:1;
}

function deploymentBinding(entity,playerId,cardFor){
 if(!INTERPRETER_DEFS[entity?.cardId]||entity.tags?.ZONE!=='HAND'||entity.tags.CONTROLLER!==playerId)return null;
 return inspectInterpreter({board:[{...entity,tags:{...entity.tags,ZONE:'PLAY'}}],playerId},cardFor);
}

const interpreter={inspect:inspectInterpreter,sameRoster:sameInterpreterRoster,capture:captureInterpreter,
 verify:verifyInterpreter,routeUnits,deploymentBinding};

// ── Section 3: magnetic-copy ────────────────────────────────────────────────
const COPY_DEFS={BG26_149:{dbfId:98713,copies:1},BG26_149_G:{dbfId:98718,copies:2}};
const copyReference=id=>COPY_DEFS[id]?{id,dbfId:COPY_DEFS[id].dbfId,type:'Minion',set:'Battlegrounds',
 text:`每当你对一个不同的随从磁力吸附时，还会对本随从磁力吸附${COPY_DEFS[id].copies===2?'两次':''}。`}:null;

function inspectCopy(node,cardFor){
 const sources=[];
 for(const e of node.board||[]){
  const d=COPY_DEFS[e.cardId];if(!d||e.tags?.CONTROLLER!==node.playerId||e.tags.ZONE!=='PLAY'||e.tags.SILENCED||e.tags.DORMANT)continue;
  const c=cardFor(e.cardId),text=`每当你对一个不同的随从磁力吸附时，还会对本随从磁力吸附${d.copies===2?'两次':''}。`;
  if(c?.dbfId!==d.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!==text
   ||e.tags.CARDTEXT!=null&&plain(e.tags.CARDTEXT)!==text)return null;
  sources.push({entityId:e.id,cardId:e.cardId,copies:d.copies});
 }
 return sources;
}

function copyDonor(input,node,cardFor){
 const c=cardFor(input.sourceCardId),growth=_reqMagneticCountGrowth();
 const multiplier=require('./season15/magnetic-mission').donorMultiplier(node,input.sourceCardId,cardFor);
 if(!simpleMagnetic(c)&&!growth.definition(c)&&!multiplier||![c?.attack,c?.health,input.attack,input.health].every(integer))return null;
 const weight=growth.weight({cardId:c.id,tags:{}},cardFor),counter=node.globalInfo?.MagnetizedThisGame,
  aura=integer(counter)?weight*counter:0;
 const attack=Math.min(input.attack,c.attack+aura),health=Math.min(input.health,c.health+aura),
  keywords=Object.fromEntries(Object.entries(input.keywords||{}).filter(([k,v])=>v&&c.mechanics?.includes(k)));
 return {hostId:null,sourceCardId:c.id,attack,health,keywords,
  exact:attack===input.attack&&health===input.health&&(!weight||integer(counter))
   &&Object.entries(input.keywords||{}).every(([k,v])=>!v||keywords[k])};
}

function copyExpectation(node,input,hostId,repeats,interpreters,cardFor){
 const sources=inspectCopy(node,cardFor);if(!sources?.length)return null;
 const base=copyDonor(input,node,cardFor),c=cardFor(input.sourceCardId),
  mark=c&&(c.enchantmentDbfId??c.tags?.UNKNOWN_2787),markCard=mark!=null?(cardFor(mark)||cardFor(c.id+'e')):null,
  enchantment=markCard?.dbfId===mark?markCard.id:null;
 if(!base||!enchantment)return null;
 const global=require('./magnetic-multiplier').inspect(node,cardFor);if(!global)return null;
 const recipients=sources.filter(s=>s.entityId!==hostId);
 return {schemaVersion:1,scope:'known-copy-prefix',sources,
  exact:!recipients.length||base.exact&&simpleMagnetic(c),
  recipients:recipients.map(s=>({entityId:s.entityId,cardId:s.cardId,enchantment,
   count:repeats*s.copies*global.repeats,attack:(base.attack+interpreters.attack)*repeats*s.copies*global.repeats,
   health:(base.health+interpreters.health)*repeats*s.copies*global.repeats}))};
}

function captureCopy(state,cardFor=copyReference){
 const owner=state.humanPlayer?.()?.playerId,board=[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===owner
  &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION').map(e=>state.currentEntity?.(e)??e);
 return {gameId:state.gameId,turn:state.turn,phase:state.phase,owner,sources:inspectCopy({board,playerId:owner},cardFor),
  recipients:board.filter(e=>COPY_DEFS[e.cardId]).map(e=>({entityId:e.id,cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH,
   marks:(typeof state.enchantmentsOn==='function'?state.enchantmentsOn(e.id):[]).map(a=>({entityId:a.id??a.entityId,cardId:a.cardId}))}))};
}

function verifyCopy(expected,before,after,owner){
 if(!expected||expected.scope!=='known-copy-prefix'||!before||!after||before.owner!==owner||after.owner!==owner
  ||before.gameId!==after.gameId||before.turn!==after.turn||before.phase!=='recruit'||after.phase!=='recruit'
  ||!equal(expected.sources,before.sources)||!equal(expected.sources,after.sources))return false;
 return expected.recipients.every(r=>{
  const old=before.recipients.find(e=>e.entityId===r.entityId&&e.cardId===r.cardId),
   next=after.recipients.find(e=>e.entityId===r.entityId&&e.cardId===r.cardId);
  return old&&next&&next.attack>=old.attack+r.attack&&next.health>=old.health+r.health
   &&new Set(next.marks.filter(e=>e.cardId===r.enchantment&&e.entityId!=null&&!old.marks.some(a=>a.entityId===e.entityId)).map(e=>e.entityId)).size>=r.count;
 });
}

const copy={inspect:inspectCopy,donor:copyDonor,expectation:copyExpectation,capture:captureCopy,verify:verifyCopy};

// ── Section 4: magnetic-repeat-receipt ──────────────────────────────────────
const DRONE_MAP=new Map([['BG36_506',132312],['BG36_506_G',132313]]),DRONE_MARK='BG36_506e';

function droneDefinitionBound(cardId,cardFor){
 const c=cardFor?.(cardId),gold=cardId.endsWith('_G'),e=cardFor?.(DRONE_MARK);
 return DRONE_MAP.has(cardId)&&c?.id===cardId&&c.dbfId===DRONE_MAP.get(cardId)&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&plain(c.text)===`圣盾。发动（{0}）：在本回合中，对本随从的下一个磁力吸附额外触发${gold?'2次':'一次'}。`
  &&Array.from({length:6},(_,i)=>c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null).every((n,i)=>n===(i===0?1:null))
  &&e?.id===DRONE_MARK&&e.dbfId===134367&&e.type==='Enchantment'&&e.set==='Battlegrounds'
  &&plain(e.text)==='额外磁力吸附一个机械。'&&e.tags?.UNKNOWN_3049===1;
}

function repeatExpectation(node,host,repeats){
 if(repeats===1)return null;
 const mark=host.enchantments?.find(e=>e.cardId===DRONE_MARK),planned=node.flags?.magneticEmpowers?.[host.id];
 return {schemaVersion:1,hostId:host.id,hostCardId:host.cardId,owner:host.tags.CONTROLLER,repeats,
  basis:host.tags['4945']===1?'armed-tag':planned?'projected-activation':'bound-enchantment',
  ...(host.tags['4945']!==1&&!planned?{enchantmentId:mark?.entityId??mark?.id}:{}),afterArmed:0};
}

function captureRepeat(state,expected,cardFor){
 const rows=[...state.entities.values()],ids=new Set((expected||[]).map(e=>e.hostId));
 const row=e=>({id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE,
  armed:e.tags['4945'],creator:e.tags.CREATOR,attached:e.tags.ATTACHED,silenced:!!e.tags.SILENCED,dormant:!!e.tags.DORMANT});
 return {gameId:state.gameId??null,turn:state.turn??null,phase:state.phase,
  hosts:rows.filter(e=>ids.has(e.id)).map(e=>state.currentEntity?.(e)??e).map(e=>{
   const c=cardFor?.(e.cardId),cost=e.tags.TAG_SCRIPT_DATA_NUM_1,text=e.tags.CARDTEXT;
   return {...row(e),definitionBound:droneDefinitionBound(e.cardId,cardFor)&&integer(cost)
    &&require('../data/current-script-slots').unused(e,2)
    &&(text==null||[plain(c.text),plain(c.text).replaceAll('{0}',String(cost))].includes(plain(text)))};
  }),
  marks:rows.filter(e=>e.cardId===DRONE_MARK).map(row)};
}

function verifyRepeat(expected,before,after,owner){
 if(!integer(owner)||owner<=0||!Array.isArray(expected)||!expected.length||!before||!after||before.gameId!==after.gameId
  ||!Number.isSafeInteger(before.turn)||before.turn!==after.turn||before.phase!=='recruit'||after.phase!=='recruit'
  ||new Set(expected.map(e=>e.hostId)).size!==expected.length
  ||![before,after].every(s=>Array.isArray(s.hosts)&&Array.isArray(s.marks)
    &&new Set([...s.hosts,...s.marks].map(e=>e.id)).size===s.hosts.length+s.marks.length))return false;
 for(const e of expected){
  const a=before.hosts.find(h=>h.id===e.hostId),b=after.hosts.find(h=>h.id===e.hostId),
   active=s=>s.marks.filter(m=>m.attached===e.hostId&&m.zone==='PLAY'),oldMarks=active(before),newMarks=active(after);
  if(e.schemaVersion!==1||e.owner!==owner||!DRONE_MAP.has(e.hostCardId)||e.repeats!==(e.hostCardId.endsWith('_G')?3:2)||e.afterArmed!==0
   ||!['armed-tag','projected-activation','bound-enchantment'].includes(e.basis)
   ||[a,b].some(h=>!h?.definitionBound||h.cardId!==e.hostCardId||h.controller!==owner||h.zone!=='PLAY'
    ||h.cardType!=='MINION'||h.silenced||h.dormant)||oldMarks.length>1||newMarks.length||b.armed===1)return false;
  if(oldMarks.some(m=>m.controller!==owner||m.creator!==e.hostId||m.cardType!=='ENCHANTMENT'))return false;
  const armed=a.armed===1;
  if(e.basis==='armed-tag'&&!armed||e.basis==='bound-enchantment'&&(oldMarks.length!==1||oldMarks[0].id!==e.enchantmentId)
   ||!armed&&!oldMarks.length||armed&&b.armed!==0||!armed&&a.armed!=null&&a.armed!==0)return false;
  for(const old of oldMarks){const retired=after.marks.find(m=>m.id===old.id);
   if(!retired||retired.cardId!==DRONE_MARK||retired.controller!==owner||retired.creator!==e.hostId||retired.cardType!=='ENCHANTMENT'
    ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(retired.zone))return false;
  }
 }
 return true;
}

function matchesAttachments(expected,attachments){
 const extra=new Map();
 for(const a of attachments||[])extra.set(a.targetId,(extra.get(a.targetId)||0)+a.attachmentCount-a.generatedCount*(a.globalRepeats??1));
 const required=[...extra].filter(([,n])=>n>0);
 return (expected||[]).length===required.length&&required.every(([hostId,n])=>(expected||[]).some(e=>
  e.hostId===hostId&&integer(n)&&e.repeats===n+1));
}

const repeatReceipt={expectation:repeatExpectation,capture:captureRepeat,verify:verifyRepeat,matchesAttachments};

module.exports={attach,spellAttachmentEvents,repeatFor,bindingFor,simpleMagnetic,knownAttachment,magneticDefinition,extraMagneticHostRace,unmodeledCallbacks,conditionalResourceUse,generatedSources,jouster,
 interpreter,copy,repeatReceipt};
