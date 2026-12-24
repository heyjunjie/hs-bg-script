'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqTavernCastParameters = () => require('./tavern-cast-parameters');
const _reqGuideSpellSource = () => require('./guide-spell-source');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const id=e=>e?.id??e?.entityId;
function gemTotals(entity){
 if(!Array.isArray(entity?.enchantments))return null;
 const rows=entity.enchantments.filter(e=>e.cardId==='BG20_GEMe2');
 if(rows.some(e=>!integer(e.tagScriptDataNum1)||!integer(e.tagScriptDataNum2)))return null;
 const total=rows.reduce((s,e)=>({attack:s.attack+e.tagScriptDataNum1,health:s.health+e.tagScriptDataNum2}),{attack:0,health:0});
 return integer(total.attack)&&integer(total.health)?total:null;
}
const plain=s=>typeof s==='string'?s.replace(/<[^>]*>/g,'').replace(/\s/g,''):'';
function playerGemBonus(state,player,e,key,memory){
 const current=require('../data/current-visible-state').currentTag;
 if(Object.hasOwn(e.tags||{},key))return integer(e.tags[key])&&current(e,key)?e.tags[key]:null;
 const observed=require('../bg-extras').currentCounter(e,key),value=memory?.tags[require('@firestone-hs/reference-data').GameTag[key]];
 if(observed!==undefined)return observed;
 if(integer(value))return value;
 // Player FULL_ENTITY is a closed, same-game tag dictionary. Omitted client
 // tags are zero here, just as for audited minion activity fields; partial
 // entities without this provenance must not inherit that default. This is
 // a player bonus, never the gem's printed or current script-slot value.
 const s=e.tagSnapshot,d=e.duelTagSnapshot,t=e.tags;
 return state.gameId&&['recruit','combat'].includes(state.phase)&&e.id===player.entityId
  &&t.CARDTYPE==='PLAYER'&&t.ZONE==='PLAY'&&t.CONTROLLER===player.playerId&&t.PLAYER_ID===player.playerId
  &&s?.kind==='player'&&s.complete===true&&s.channel==='PowerTaskList'&&s.cardId===''
  &&integer(s.line)&&s.line>0&&!Object.hasOwn(s,'hiddenAt')
  &&d?.id===e.id&&d.kind==='player'&&d.closed===true
  &&['CONTROLLER','PLAYER_ID','CARDTYPE','ZONE'].every(k=>e.tagSources?.[k]&&current(e,k))?0:null;
}
function observedBloodGemStats(state,cards){
 const player=state?.humanPlayer?.(),e=state?.entities?.get(player?.entityId),card=cards?.getCard?.('BG20_GEM',false);
 if(!e||card?.id!=='BG20_GEM'||card.set!=='Battlegrounds'||card.type!=='Spell'
  ||plain(card.text)!=='使一个随从获得+{0}/+{1}。'
  ||!integer(card.tags?.TAG_SCRIPT_DATA_NUM_1)||!integer(card.tags?.TAG_SCRIPT_DATA_NUM_2))return null;
 const memory=require('../data/memory-board').playerCounters({entityId:e.id,playerId:player.playerId,memoryContext:state.memoryContext?.()}),
  a=playerGemBonus(state,player,e,'BACON_BLOODGEMBUFFATKVALUE',memory),h=playerGemBonus(state,player,e,'BACON_BLOODGEMBUFFHEALTHVALUE',memory);
 if(!integer(a)||!integer(h))return null;
 // The player bonus is explicit or backed by a closed player zero default. A stale or incomplete
 // attached bonus cannot be silently preferred by the old max/default path.
 const pool=typeof state.activeRows==='function'?state.activeRows():state.entities.values();
 for(const raw of pool)if(raw.cardId==='BG26_159pe'&&raw.tags?.ATTACHED===e.id&&raw.tags.ZONE==='PLAY'){
  const x=state.currentEntity?.(raw)??raw;
  const slots=require('../data/current-script-slots');
  if(slots.read(x,1).value!==a||slots.read(x,2).value!==h)return null;
 }
 const out={attack:card.tags.TAG_SCRIPT_DATA_NUM_1+a,health:card.tags.TAG_SCRIPT_DATA_NUM_2+h};
 return integer(out.attack)&&integer(out.health)?out:null;
}
// A combat attack or magnetization callback does not run when a tavern spell
// is cast. Reuse the pinned SDK event classification for these exact frozen
// definitions instead of treating every occurrence of “每当/鲜血宝石” as a
// recruit cast callback. The complete single-clause tribal-play rule also
// requires a typed minion play, which this fixed tavern spell cannot provide.
// Missing implementations and actual cast hooks retain the observation boundary.
const unrelatedEvents=new Set(['battlecry','onWheneverAnotherMinionAttacks','onMinionAttacked',
 'afterAnotherMinionAttacks','afterThisAttacks','onBeforeMagnetize','onBeforeMagnetizeSelf',
 'onAfterMagnetize','onAfterMagnetizeSelf','onAfterMagnetizeToSelf','onCardAddedToHand']);
function unrelatedSdkEvents(entity,card){
 const frozen=require('../data/card-catalog.json').records[entity.cardId];
 const texts=[frozen?.printed.text,frozen?.printed.templateText].filter(t=>typeof t==='string').map(plain);
 if(card?.type!=='Minion'||card.set!=='Battlegrounds'||card.dbfId!==frozen?.identity.dbfId
  ||!texts.includes(plain(card.text))
  ||entity.tags?.CARDTEXT!=null&&!texts.includes(plain(entity.tags.CARDTEXT)))return false;
 if(['BG32_432','BG32_432_G'].includes(entity.cardId)&&/^你在战斗中的鲜血宝石/.test(plain(card.text)))return true;
 if(['BG36_370','BG36_370_G'].includes(entity.cardId)
  &&require('../data/activated-effects').activationProfile(entity.cardId)?.kind==='generate-blood-gems')return true;
 if(/^在你使用一张(?:元素|机械|鱼人|野兽|恶魔|海盗|纳迦|野猪人|龙|亡灵|畸变怪)牌后，[^。]+。$/.test(plain(card.text)))return true;
 const api=require('./sdk-end-turn').sdk(card);
 if(!api.pinned)return false;
 const impl=api.mappings[entity.cardId];if(!impl)return false;
 const events=Object.keys(impl).filter(k=>typeof impl[k]==='function');
 return events.length>0&&events.every(k=>unrelatedEvents.has(k));
}
function observedDamage(entity){
 const current=require('../data/current-visible-state');
 return Object.hasOwn(entity.tags||{},'DAMAGE')?integer(entity.tags.DAMAGE)&&current.currentTag(entity,'DAMAGE')?entity.tags.DAMAGE:null
  :current.visible(entity,{zones:['PLAY']})?0:null;
}
function satelliteAfterGems(node,spell,targetId,cardFor,cards){
 if(!cards)return null;
 const guide=require('./guide-spell-growth'),primary={kind:'stats',attack:0,health:0};
 // The gem stage is already settled in this node. Run the shared cast listener
 // once without applying gems again. Other casts/branches retain the boundary.
 const r=guide.forecastGuideSpell(node,primary,targetId,cardFor,spell,
  state=>({status:'deterministic',nextState:state,events:[]}),{cards});
 if(r.status!=='deterministic'||r.castCount!==1||!r.guideSources?.length||
  r.guideSources.some(s=>s.family!=='guide-spell-engine'||!['BG36_853','BG36_853_G'].includes(s.cardId)))return null;
 const magnetic=guide.spellExpectation(r,node,spell,targetId);
 return magnetic?.magneticAttachments?.length&&magnetic.sources.length===r.guideSources.length?{magnetic,state:r.nextState,events:r.events}:null;
}
function forecastGemTransferPrimary(node,spell,targetId,cardFor=()=>null,cards=null){
 const unknown=reason=>({status:'observation-boundary',reasons:[reason]});
 if(spell?.cardId!=='BG28_698'||spell.tags?.ZONE!=='HAND'
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(spell.tags.CARDTYPE))return unknown('gem-spell-source-unverified');
 const card=cardFor(spell.cardId),text=plain(card?.text);
 const match=card?.id===spell.cardId&&card.set==='Battlegrounds'&&card.type==='Battleground_spell'
  &&text.match(/^本牌对一个随从使用([23])张鲜血宝石(?:，并使其偷取相邻随从的所有鲜血宝石。|。偷取相邻随从的所有鲜血宝石。)$/);
 if(!match)return unknown('gem-complete-effect-text-unverified');
 const strength=node.bloodGemStats;
 if(!strength||!integer(strength.attack)||!integer(strength.health))return unknown('gem-current-strength-unobserved');
 const matches=['board','shop'].flatMap(scope=>(node[scope]||[]).filter(e=>id(e)===targetId).map(e=>({scope,e})));
 if(matches.length!==1)return unknown('gem-target-scope-ambiguous');
 const {scope,e:target}=matches[0],row=(node[scope]||[]).slice().sort((a,b)=>a.tags?.ZONE_POSITION-b.tags?.ZONE_POSITION);
 if(row.some(e=>!Number.isSafeInteger(e.tags?.ZONE_POSITION)||e.tags.ZONE_POSITION<1)
  ||new Set(row.map(e=>e.tags.ZONE_POSITION)).size!==row.length)return unknown('gem-adjacency-unobserved');
 if(scope==='board'&&target.tags?.CONTROLLER!==spell.tags.CONTROLLER)return unknown('gem-target-owner-conflict');
 if(scope==='shop'&&(!Number.isInteger(node.botPlayerId)||target.tags?.CONTROLLER!==node.botPlayerId))return unknown('gem-shop-owner-unobserved');
 const at=row.indexOf(target),donors=[row[at-1],row[at+1]].filter(e=>e?.tags?.CARDTYPE==='MINION');
 const participants=[target,...donors];
 if(participants.some(e=>e.tags?.CARDTYPE!=='MINION'||e.tags.ZONE!=='PLAY'
  ||e.tags.CONTROLLER!==target.tags.CONTROLLER||!integer(e.tags.ATK)||!integer(e.tags.HEALTH)
  ||e.tags.HEALTH<1||observedDamage(e)===null||observedDamage(e)>=e.tags.HEALTH||id(e)==null))return unknown('gem-participant-state-incomplete');
 const totals=participants.map(gemTotals);
 if(totals.some(t=>!t))return unknown('gem-aggregate-ledger-unobserved');
 // Cast/played-card/gem callbacks can change the outcome beyond redistribution.
 // A missing card is unknown, not evidence that its text has no callback.
 const inventory=['board','trinkets','heroPowers','questEntities','questRewardEntities'];
 if(inventory.some(k=>!Array.isArray(node[k])))return unknown('gem-trigger-inventory-unobserved');
 const callbackReasons=[],satellites=[];
 for(const e of inventory.flatMap(k=>node[k])){
  if(e.tags?.SILENCED===1)continue;
  const cardId=e.cardId??e.CardId,printed=cardFor(cardId);
  if(printed?.id!==cardId||typeof printed.text!=='string')return unknown('gem-board-interactions-unobserved');
  const text=plain(printed.text);
  if(!/鲜血宝石|(?:使用|施放).{0,18}(?:法术|牌)|每当|在你/.test(text)
   ||_reqTavernCastParameters().IDS.has(cardId)||unrelatedSdkEvents(e,printed))continue;
  if(['BG36_853','BG36_853_G'].includes(e.cardId)&&require('./guide-strategy').ruleMatches(e,{cardFor})){
   const races=require('../data/current-effective-races').read(target,node,cardFor)?.races;
   if(races&&!races.includes('MECH')&&!races.includes('ALL'))continue;
   if(scope==='board'&&races){satellites.push(e);continue;}
  }
  // A fixed start/end-of-turn instruction does not fire on this cast.
  const fixed=require('../data/card-catalog.json').records[cardId];
  if(['BG30_123','BG30_123_G'].includes(cardId)&&fixed&&printed.dbfId===fixed.identity.dbfId&&printed.text===fixed.printed.templateText)continue;
  if(fixed&&printed.dbfId===fixed.identity.dbfId&&printed.text===fixed.printed.templateText&&/^在你的回合(?:开始|结束)时，[^。]+。$/.test(text))continue;
  callbackReasons.push('gem-cast-callback-requires-observation:'+cardId);
 }
 const attachments=require('./spell-siphon').inspectCarriers(node.board,node.playerId,cardFor);
 if(attachments.status!=='known')callbackReasons.push(...attachments.reasons||['gem-cast-attachment-inputs-unobserved']);
 else if(attachments.sources.length)callbackReasons.push('gem-cast-attachment-callbacks-require-observation');
 const count=Number(match[1]),fresh={attack:count*strength.attack,health:count*strength.health};
 const transferred=totals.slice(1).reduce((s,t)=>({attack:s.attack+t.attack,health:s.health+t.health}),{attack:0,health:0});
 if(!integer(fresh.attack)||!integer(fresh.health))return unknown('gem-stat-overflow');
 // Reuse the native per-gem grants before returning the represented cast.
 // Retained-gem transfers still need their own observed callback ordering;
 // they must not be disguised as additional newly played gems.
 const nativeGems=!!cards&&scope==='board'&&transferred.attack===0&&transferred.health===0
  &&!['BG28_583','BG28_583_G','BG20_302','BG20_302_G'].includes(target.cardId);
 if(!nativeGems&&participants.some(e=>observedDamage(e)!==0))return unknown('gem-damaged-retained-transfer-requires-observation');
 let native=null;
 if(nativeGems&&!node.magneticNativeSkip){
  const consumed={...node,hand:(node.hand||[]).filter(e=>id(e)!==id(spell))};
  const r=require('./hand-keyword-primary').projectNative(consumed,
   {kind:'stats',attack:fresh.attack,health:fresh.health,duration:'permanent'},targetId,spell,cardFor,
   {cards,applyKeyword:false,generatedGems:{count,gemStats:strength}});
  if(r.nextState&&donors.every(d=>{const g=gemTotals(r.nextState.board.find(e=>id(e)===id(d)));
   return g&&g.attack===0&&g.health===0;}))native=r;
 }
 if(nativeGems&&!native)callbackReasons.push('gem-native-grants-require-observation');
 if(native){
  const nativeReasons=native.reasons||[],gemState=native.nextState,
   satellite=satellites.length?satelliteAfterGems(gemState,spell,targetId,cardFor,cards):null;
  if(satellites.length&&!satellite)callbackReasons.push('gem-magnetic-callback-requires-observation');
  callbackReasons.push(...nativeReasons);
  const nextState=satellite?.state??gemState,targetGems=gemTotals(nextState.board.find(e=>id(e)===targetId)),
   actualFresh={attack:targetGems.attack-totals[0].attack,health:targetGems.health-totals[0].health};
  return {status:callbackReasons.length?'observation-boundary':'deterministic',
   ...(callbackReasons.length?{knownPrefix:true,reasons:callbackReasons}:{}),nextState,
   expected:{sourceId:id(spell),sourceCardId:spell.cardId,targetId,scope,count,fresh:actualFresh,transferred,nativeGems:true,
    ...(satellite?{magnetic:satellite.magnetic}:{}),
    ...(callbackReasons.length?{primaryOnly:true,unmodeledCallbacks:callbackReasons,
     modelScope:'observed gem primary only; additional callbacks require observation'}:{}),
    participants:participants.map(e=>{const final=nextState.board.find(u=>id(u)===id(e));
     return {entityId:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,position:e.tags.ZONE_POSITION,
      before:{attack:e.tags.ATK,health:e.tags.HEALTH,damage:observedDamage(e),gems:gemTotals(e)},
      after:{attack:final.tags.ATK,health:final.tags.HEALTH,damage:observedDamage(final),gems:gemTotals(final)}};})},
   events:[...native.events,...satellite?.events||[]]};
 }
 const updates=new Map([[targetId,{attack:target.tags.ATK+fresh.attack+transferred.attack,
  health:target.tags.HEALTH+fresh.health+transferred.health,
  gems:{attack:totals[0].attack+fresh.attack+transferred.attack,health:totals[0].health+fresh.health+transferred.health}}]]);
 donors.forEach((d,i)=>updates.set(id(d),{attack:d.tags.ATK-totals[i+1].attack,health:d.tags.HEALTH-totals[i+1].health,gems:{attack:0,health:0}}));
 if([...updates.values()].some(u=>!integer(u.attack)||!integer(u.health)||u.health<1
  ||!integer(u.gems.attack)||!integer(u.gems.health)))return unknown('gem-removal-survival-unverified');
 const next=(node[scope]||[]).map(e=>{
  const u=updates.get(id(e));if(!u)return e;
  return {...e,tags:{...e.tags,ATK:u.attack,HEALTH:u.health},enchantments:[
   ...e.enchantments.filter(e=>e.cardId!=='BG20_GEMe2'),
   {cardId:'BG20_GEMe2',tagScriptDataNum1:u.gems.attack,tagScriptDataNum2:u.gems.health,planningOnly:true}]};
 });
 const gemState={...node,[scope]:next},satellite=satellites.length?satelliteAfterGems(gemState,spell,targetId,cardFor,cards):null;
 if(satellites.length&&!satellite)callbackReasons.push('gem-magnetic-callback-requires-observation');
 const nextState=satellite?.state??gemState;
 return {status:callbackReasons.length?'observation-boundary':'deterministic',
  ...(callbackReasons.length?{knownPrefix:true,reasons:callbackReasons}:{}),nextState,
  expected:{sourceId:id(spell),sourceCardId:spell.cardId,targetId,scope,count,fresh,transferred,...(nativeGems?{nativeGems:true}:{}),
   ...(satellite?{magnetic:satellite.magnetic}:{}),
   ...(callbackReasons.length?{primaryOnly:true,unmodeledCallbacks:callbackReasons,
    modelScope:'observed gem primary only; additional callbacks require observation'}:{}),
   participants:participants.map(e=>{const final=nextState[scope].find(u=>id(u)===id(e)).tags;
    return {entityId:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,position:e.tags.ZONE_POSITION,
     before:{attack:e.tags.ATK,health:e.tags.HEALTH,damage:observedDamage(e),gems:gemTotals(e)},after:{...updates.get(id(e)),attack:final.ATK,health:final.HEALTH,damage:observedDamage(e)}};})},
  events:[{kind:'permanent-stats',targetId,attack:fresh.attack,health:fresh.health},
   {kind:'blood-gem-redistribution',targetId,donorIds:donors.map(id),attack:transferred.attack,health:transferred.health,netGrowth:0},...(satellite?.events||[])]};
}
function settleCastParameters(result,node,spell,cardFor,cards){
 const parameters=_reqTavernCastParameters(),
  projected=parameters.apply(result,spell,cardFor,{cards,allowKnownPrefix:true}),
  settled=require('./effect-transition').advanceTavernCastHistory(projected,node,spell,cardFor,cards);
 return {...settled,expected:{...settled.expected,
  ...(settled.spellParameterSources?.length?{parameterSources:settled.spellParameterSources}:{}),
  ...(settled.knownPrefix&&settled.reasons?.length?{primaryOnly:true,unmodeledCallbacks:settled.reasons,
   modelScope:'observed gem primary only; additional callbacks require observation'}:{})}};
}
function forecastGemTransfer(node,spell,targetId,cardFor=()=>null,cards=null){
 const guideSource=_reqGuideSpellSource(),firstRepeat=require('./first-spell-repeat'),
  targeted=node.board.some(e=>id(e)===targetId),repeaters=targeted?node.board.filter(e=>
   ['BG35_883','BG35_883_G'].includes(e.cardId)&&!e.tags.SILENCED&&!e.tags.DORMANT):[],
  sources=repeaters.map(e=>guideSource.inspectGuideSpellSource(e,cardFor,node.playerId)),
  first=firstRepeat.inspect(node,spell,cardFor);
 if(first.status!=='known')return first;
 if(sources.some(s=>!s))return {status:'observation-boundary',reasons:['gem-targeted-repeat-source-unbound']};
 const castCount=guideSource.primaryCastCount(sources,{targeted})+first.extraCasts,
  repeatSources=[...sources,...first.sources];
 if(!repeatSources.length){
  const result=forecastGemTransferPrimary(node,spell,targetId,cardFor,cards);
  return result.nextState&&result.expected?settleCastParameters(result,node,spell,cardFor,cards):result;
 }
 let state=node;
 if(first.sources.length){state={...node};firstRepeat.apply(state,first.sources);}
 let main=null,latest=null;
 const events=[],reasons=new Set(),parameterSources=new Map(),fresh={attack:0,health:0},transferred={attack:0,health:0};
 for(let n=0;n<castCount;n++){
  const result=forecastGemTransferPrimary(state,spell,targetId,cardFor,cards);
  if(!result.nextState||!result.expected)return result;
  latest=settleCastParameters(result,state,spell,cardFor,cards);state=latest.nextState;
  main??=result.expected;
  for(const axis of ['attack','health']){
   fresh[axis]+=result.expected.fresh[axis];
   transferred[axis]+=result.expected.transferred[axis];
  }
  events.push(...latest.events);
  for(const reason of latest.reasons||[])reasons.add(reason);
  for(const source of latest.spellParameterSources||[]){
   const prior=parameterSources.get(source.entityId);
   parameterSources.set(source.entityId,prior?_reqTavernCastParameters().merge(prior,source):source);
  }
 }
 const observed=latest.expected;
 return {...latest,events,
  ...(reasons.size?{status:'observation-boundary',knownPrefix:true,reasons:[...reasons]}:{}),
  expected:{...observed,fresh,transferred,
   ...(parameterSources.size?{parameterSources:[...parameterSources.values()]}:{}),
   ...(reasons.size?{primaryOnly:true,unmodeledCallbacks:[...reasons],
    modelScope:'observed gem primary only; additional callbacks require observation'}:{}),
   participants:main.participants.map((p,i)=>({...p,after:observed.participants[i].after})),
   repeat:{castCount,sources:repeatSources,context:_reqSpellRuntimeContext().stamp(node)}}};
}
function captureRepeat(state,action,entity){
 const ledger=state.parser.lifeResourceLedger(),{repeat,primaryOnly}=action.gemTransferExpected;
 const bodies=[{id:action.entityId}];
 if(primaryOnly&&ledger.hasTaskMetadata){
  const slots=require('../data/current-script-slots');
  for(const e of state.entities.values())if(e.cardId==='BG20_GEM_No_Impact'&&e.tags.CREATOR===action.entityId){
   bodies.push({id:e.id,owner:e.tags.CONTROLLER,pair:[slots.read(e,1).value,slots.read(e,2).value]});
  }
 }
 return {castContext:_reqSpellRuntimeContext().observedStamp(state),appliedTimeline:ledger.hasTaskMetadata,
  sources:repeat?.sources.map(s=>entity(s.entityId))??[],
  ...(ledger.hasTaskMetadata||repeat?.castCount>1
   ?{frames:require('../life-resource-events').captureIdentityFrames(state,bodies,ledger)}:{})};
}
function repeatConfirmed(exp,before,after,owner){
 const repeat=exp.repeat,a=before.gemTransferRepeat,b=after.gemTransferRepeat,
  guide=_reqGuideSpellSource(),first=require('./first-spell-repeat'),applied=a?.appliedTimeline||b?.appliedTimeline;
 if(!repeat&&!applied)return true;
 if(!a||!b||!_reqSpellRuntimeContext().receiptMatches(repeat?.context??a.castContext,a,b,{required:true}))return false;
 if(repeat&&!repeat.sources.every(s=>{
  const prior=a.sources.find(e=>e?.id===s.entityId),next=b.sources.find(e=>e?.id===s.entityId);
  return s.family==='first-spell-repeat'?first.verify(s,prior,next,owner):guide.verifyGuideSpellSource(s,prior,next,owner);
 }))return false;
 const castCount=repeat?.castCount??1;
 if(castCount===1&&!applied)return true;
 return appliedCastFrames(exp,a.frames,b.frames,owner).length===castCount;
}
function appliedCastFrames(exp,x,y,owner){
 if(!x||!y||x.lost||y.lost||x.watermark.streamId!==y.watermark.streamId||x.watermark.epoch!==y.watermark.epoch)return [];
 // The play and its effect blocks can be in adjacent task lists. The card's
 // move anchors the input even when the outer PLAY block has no close event.
 const move=y.bodies.find(e=>e.id===exp.sourceId)?.transitions.find(z=>z.channel==='PowerTaskList'
  &&z.cardId===exp.sourceCardId&&z.from==='HAND'&&z.to==='PLAY'&&z.causes?.some(f=>
   f.frameId>x.watermark.frameSequence&&f.type==='PLAY'&&f.owner===owner&&f.entityId===exp.sourceId&&f.targetId===exp.targetId));
 return move?y.frames.filter(f=>f.type==='POWER'&&f.completed&&f.channel==='PowerTaskList'
  &&f.line>move.line&&f.owner===owner&&f.entityId===exp.sourceId&&f.cardId===exp.sourceCardId
  &&f.targetId===exp.targetId):[];
}
function sourceGemApplications(exp,before,after,owner){
 const x=before.gemTransferRepeat?.frames,y=after.gemTransferRepeat?.frames;
 const casts=appliedCastFrames(exp,x,y,owner);
 if(!casts.length)return [];
 const existing=new Set(x.entityIds),bodies=new Map(y.bodies.map(e=>[e.id,e]));
 const applications=y.frames.filter(f=>f.type==='POWER'&&f.cardId==='BG20_GEM_No_Impact'
  &&f.completed&&f.channel==='PowerTaskList'&&f.owner===owner&&f.targetId===exp.targetId
  &&casts.some(parent=>parent.line<f.line&&f.completedAtSource.line<=parent.completedAtSource.line
   &&f.parents.some(frame=>frame.frameId===parent.frameId)));
 return applications.flatMap(f=>{
  const gem=bodies.get(f.entityId);
  return gem?.owner===owner&&!existing.has(gem.id)&&gem.created?.complete===true&&gem.created.channel==='PowerTaskList'
   &&gem.created.line<f.line&&gem.creationIdentity.creatorCurrent&&gem.creationIdentity.creator===exp.sourceId
   &&gem.pair.every(integer)?[{entityId:gem.id,attack:gem.pair[0],health:gem.pair[1]}]:[];
 });
}
function captureMagnetic(state,expected,entity,cardFor){
 const out={castContext:_reqSpellRuntimeContext().observedStamp(state),sources:expected.sources.map(s=>entity(s.entityId)),
  guideMagneticProof:require('./guide-magnetic-receipt').capture(state,cardFor)};
 if(expected.magneticRepeatConsumptions)out.guideMagneticRepeats=require('./magnetic-effects').repeatReceipt.capture(state,expected.magneticRepeatConsumptions,cardFor);
 if(expected.magneticGlobalRepeat)out.guideMagneticGlobalRepeat=require('./magnetic-multiplier').capture(state,cardFor);
 if(expected.magneticInterpreters)out.guideMagneticInterpreters=require('./magnetic-effects').interpreter.capture(state,cardFor);
 return out;
}
function magneticConfirmed(magnetic,before,after,owner){
 const a=before.gemTransferMagnetic,b=after.gemTransferMagnetic;
 return a&&b&&_reqSpellRuntimeContext().receiptMatches(magnetic.castContext,a,b,{required:true})
  &&magnetic.sources.every(s=>_reqGuideSpellSource().verifyGuideSpellSource(s,
    a.sources.find(r=>r?.id===s.entityId),b.sources.find(r=>r?.id===s.entityId),owner))
  &&require('./guide-spell-growth').verifyMagneticAttachments(magnetic,a,b,owner);
}
function verifyGemTransfer(action,before,after){
 const exp=action.gemTransferExpected,a=before?.entity,b=after?.entity;
 if(action.kind!=='play'||action.cardId!=='BG28_698'||exp?.sourceId!==action.entityId
  ||exp.sourceCardId!==action.cardId||exp.targetId!==action.target
  ||exp.primaryOnly===true&&(!Array.isArray(exp.unmodeledCallbacks)||!exp.unmodeledCallbacks.length
   ||!['observed gem primary only; attached cast callbacks are not modeled','observed gem primary only; additional callbacks require observation'].includes(exp.modelScope))
  ||!['board','shop'].includes(exp.scope)||![2,3].includes(exp.count)
  ||!a||a.id!==action.entityId||a.cardId!==action.cardId||a.zone!=='HAND'
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(a.cardType)||!b
  ||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(b.zone)
  ||b.id!==a.id||b.cardId!==a.cardId||b.controller!==a.controller
  ||!Array.isArray(exp.participants)||exp.participants.length<1||exp.participants.length>3
  ||new Set(exp.participants.map(p=>p.entityId)).size!==exp.participants.length)return 'unobserved';
 const paid=[];
 let applications=null;
 for(const p of exp.participants){
  const old=before.gemTransferParticipants?.find(e=>e?.id===p.entityId),next=after.gemTransferParticipants?.find(e=>e?.id===p.entityId);
  if(!old||!next||old.cardId!==p.cardId||next.cardId!==p.cardId
   ||old.controller!==p.controller||next.controller!==p.controller
   ||old.cardType!=='MINION'||next.cardType!=='MINION'||old.zone!=='PLAY'||next.zone!=='PLAY'
   ||old.position!==p.position||next.position!==p.position
   ||old.damage!==(p.before.damage??0)||next.damage!==(p.after.damage??0)
   ||old.attack!==p.before.attack||old.health!==p.before.health
   ||(exp.primaryOnly===true||exp.magnetic?!integer(next.attack)||!integer(next.health)||next.health<1
    :next.attack!==p.after.attack||next.health!==p.after.health))return 'unobserved';
  const g0=gemTotals(old),g1=gemTotals(next);
  if(!g0||!g1||g0.attack!==p.before.gems.attack||g0.health!==p.before.gems.health)return 'unobserved';
  if(g1.attack!==p.after.gems.attack||g1.health!==p.after.gems.health){
   if(!exp.primaryOnly||p.entityId!==exp.targetId||g1.attack<p.after.gems.attack||g1.health<p.after.gems.health)return 'unobserved';
   applications=sourceGemApplications(exp,before,after,a.controller);
   if(applications.length!==exp.count*(exp.repeat?.castCount??1)
    ||new Set(applications.map(g=>g.entityId)).size!==applications.length
    ||!['attack','health'].every(axis=>applications.reduce((sum,g)=>sum+g[axis],0)===exp.fresh[axis]))return 'unobserved';
  }
  if(exp.scope==='board'&&p.controller!==a.controller)return 'unobserved';
  paid.push({entityId:p.entityId,attack:g1.attack-g0.attack,health:g1.health-g0.health});
 }
 const fresh=paid.reduce((sum,p)=>({attack:sum.attack+p.attack,health:sum.health+p.health}),{attack:0,health:0});
 const donor=paid.filter(p=>p.entityId!==exp.targetId).reduce((sum,p)=>({attack:sum.attack-p.attack,health:sum.health-p.health}),{attack:0,health:0});
 if(!repeatConfirmed(exp,before,after,a.controller))return 'unobserved';
 if(exp.parameterSources?.some(source=>!_reqTavernCastParameters().verify(source,
  before.gemTransferParameters?.find(e=>e?.id===source.entityId),
  after.gemTransferParameters?.find(e=>e?.id===source.entityId),a.controller)))return 'unobserved';
 const magnetic=exp.magnetic,settled=!magnetic||magneticConfirmed(magnetic,before,after,a.controller)&&exp.participants.every(p=>{
  const actual=after.gemTransferParticipants.find(e=>e?.id===p.entityId);
  return actual.attack>=p.after.attack&&actual.health>=p.after.health;
 });
 action.gemTransferReceipt={status:settled?'confirmed':'primary-observed',targetId:exp.targetId,scope:exp.scope,
  fresh:applications?exp.fresh:fresh,transferred:donor,
  ...(applications?{primaryGemEntityIds:applications.map(g=>g.entityId),
   additionalGemDelta:{attack:fresh.attack-exp.fresh.attack,health:fresh.health-exp.fresh.health}}:{}),
  ...(exp.repeat?{castCount:exp.repeat.castCount}:{}),
  ...(exp.parameterSources?.length?{storedParameters:exp.parameterSources}:{}),
  ...(magnetic?{magneticStatus:settled?'observed':'unobserved',attachments:settled?magnetic.magneticAttachments:[]}:{}),
  callbackStatus:exp.primaryOnly||!settled?'unobserved':magnetic||exp.parameterSources?.length?'observed':'not-applicable',
  unmodeledCallbacks:exp.unmodeledCallbacks??[]};
 return settled?'confirmed':'unobserved';
}
module.exports={gemTotals,forecastGemTransfer,observedBloodGemStats,verifyGemTransfer,captureMagnetic,captureRepeat};
