'use strict';
// Frozen SDK has no Hookfang hook. Translate the observed Discover event
// into its existing recruit stat-sequence service; retain its gain callbacks.
const IDS=require('../data/hookfang-ids').HOOKFANG_IDS,frozen=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),activity=require('../data/current-activity'),runtime=require('./spell-runtime-context'),
 slots=require('../data/current-script-slots'),equal=require('node:util').isDeepStrictEqual,integer=n=>Number.isSafeInteger(n)&&n>=0;
const GROWTH_MARK='BG36_344e';
const recordsFor=build=>require('../data/season-card-data').seasonCardData(build)?.catalog.records??frozen;
const gainTags=['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
const choiceScope=require('../bg-choice').ownedRecruitChoiceScope;
const recipientTexts=new Map([
 ['在你发现一张牌后，使你的其他海盗获得+{0}/+{1}。（在本局对战中你每使用过一张金色随从牌都会提升！）',false],
 ['在你发现一张牌后，使你的海盗获得+{0}/+{1}。（在本局对战中你每使用过一张金色随从牌都会提升！）',true],
]);
function sourceContext(state){return typeof state.gameId==='string'&&state.gameId&&integer(state.turn)
 &&integer(state.humanPlayer?.()?.playerId)?{gameId:state.gameId,turn:state.turn,phase:state.phase,playerId:state.humanPlayer().playerId}:null;}
const contextOf=ctx=>ctx?.discoveryScope??runtime.stamp(ctx);
function observeSource(e,state){const epoch=state.hookfangParameterEpoch;
 return {...e,nativeBattlecryObservation:{schema:'current-hookfang-parameters/v1',context:sourceContext(state),
  sourceEntityId:e.id,cardId:e.cardId,goldenPlay:epoch?structuredClone(epoch):null,
  parameterCurrent:!epoch||epoch.gameId===state.gameId&&epoch.playerId===state.humanPlayer?.()?.playerId
   &&[1,2].every(n=>e.tagSources?.['TAG_SCRIPT_DATA_NUM_'+n]?.channel==='PowerTaskList'&&e.tagSources['TAG_SCRIPT_DATA_NUM_'+n].line>=epoch.line)}};
}
function observeGoldenPlay(block,state){
 const e=state.entities.get(block?.entityId),line=block?.observation?.line,owner=state.humanPlayer?.()?.playerId;
 if(block?.type!=='PLAY'||block.observation?.channel!=='PowerTaskList'||state.phase!=='recruit'||!state.gameId
  ||!e||e.tags.CONTROLLER!==owner||e.tags.CARDTYPE!=='MINION'||e.tags.ZONE!=='HAND'||!integer(line)||!line
  ||!(recordsFor(state.parser?.clientBuild)[e.cardId]?.identity.form==='golden'||e.tags.PREMIUM===1&&current.currentTag(e,'PREMIUM')))return;
 state.hookfangParameterEpoch={gameId:state.gameId,playerId:owner,line};
}
function sourceBinding(ctx,e,cards){
 if(!IDS.has(e?.cardId))return null;
 const c=cards.getCard(e.cardId,false),f=recordsFor(ctx.clientBuild??ctx.game?.clientBuild)[e.cardId],o=e.nativeBattlecryObservation,
  pair=[1,2].map(n=>require('../data/current-script-slots').read(e,n).value),
  includeSelf=recipientTexts.get(String(c?.text??'').replace(/<[^>]*>|\s/g,''));
 if(!IDS.has(e.cardId)||!current.visible(e,{zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||c?.dbfId!==f.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==f.printed.templateText||includeSelf==null
  ||!pair.every(integer)||!f.printed.scriptSlots.every((v,i)=>(c.scriptNums?.[i]??null)===v)
  ||o?.schema!=='current-hookfang-parameters/v1'||o.sourceEntityId!==e.id||o.cardId!==e.cardId||!o.parameterCurrent
  ||!equal(o.context,{gameId:ctx.gameId,turn:ctx.turn,phase:ctx.phase,playerId:ctx.playerId})
  ||!contextOf(ctx)||ctx.flags?.hookfangParametersRequireObservation?.includes(e.id)
  ||e.tags.CARDTEXT!=null&&!require('../data/guide-rule-text').exactVariants(c.text,e.tags).includes(e.tags.CARDTEXT))return null;
 return {entityId:e.id,cardId:e.cardId,pair,includeSelf,goldenPlay:o.goldenPlay};
}
function discoverSource(ctx,sourceId,cid,cards){
 if(typeof cid!=='string'||!cards?.getCard)return false;
 const c=cards.getCard(cid,false),f=recordsFor(ctx.clientBuild??ctx.game?.clientBuild)[cid],profile=require('../data/effects').effectProfile(cid,cards),
  rule=require('./scout-sale-effect').ruleFor(cid),registered=profile?.effect?.kind?.includes('discover')||rule?.effect?.operation==='discover-card',
  // Books have no SDK hook/active profile. An actual owned server choice
  // plus this exact frozen immediate Discover instruction proves the event;
  // a reference cue alone never grants execution or forecasts another turn.
  trinketDiscover=c?.type==='Battleground_trinket'&&require('../data/hero-trinket-knowledge').lookup(cid)
   &&/^发现/.test(String(c.text).replace(/<[^>]*>|\s/g,''));
 return integer(sourceId)&&sourceId>0&&c?.id===cid&&c.dbfId===f?.identity.dbfId&&c.set==='Battlegrounds'
  &&c.text===(f.printed.templateText??f.printed.text)&&(c.mechanics?.includes('DISCOVER')===true||registered||trinketDiscover)
  &&!c.mechanics?.includes('CHOOSE_ONE');
}
function forecast(ctx,{sourceEntityId,sourceCardId,count=1,choiceId=null,selectedEntityId=null}={},cards){
 const active=(ctx.board||[]).filter(e=>IDS.has(e.cardId)&&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true);
 if(!active.length)return {status:'not-applicable'};
 const fail=reason=>({status:'observation-boundary',reason});
 if(!contextOf(ctx)||!cards?.getCard||!integer(count)||count<1||count>3
  ||!discoverSource(ctx,sourceEntityId,sourceCardId,cards))return fail('hookfang-discover-source-unbound');
 const draft=require('./state-semantics').makeSearchState(ctx),sources=[],events=[],primaryBonuses=[];
 for(const source of active){
  const binding=sourceBinding(ctx,source,cards);if(!binding)return fail('hookfang-current-pair-or-golden-play-refresh-unobserved');
  const targets=[];
  for(const e of draft.board){if(!binding.includeSelf&&e.id===source.id||activity.read(e,'DORMANT').value===true)continue;
   const t=require('./played-resource-growth').typeBinding(ctx,e,id=>cards.getCard(id,false));
   if(!t)return fail('hookfang-current-recipient-type-unobserved');
   if(t.races.some(r=>r==='PIRATE'||r==='ALL'))targets.push(e);
  }
  sources.push(binding);if(!targets.length)continue;
  const pair=binding.pair.map(amount=>amount*count);
  if(pair.some(Boolean))for(const target of targets)primaryBonuses.push({targetId:target.id,sourceId:source.id,
   sourceDbfId:recordsFor(ctx.clientBuild??ctx.game?.clientBuild)[source.cardId].identity.dbfId,pair});
  const sequence=Array.from({length:count},()=>targets.map(e=>({targetId:e.id,targetZone:'BOARD',attack:binding.pair[0],health:binding.pair[1]}))).flat(),
   r=require('./sdk-end-turn').project(draft,draft.board.find(e=>e.id===source.id),{cards,projectedOrder:true,primaryStatSequence:sequence});
  if(r.status!=='modeled')return fail(r.reason||'hookfang-stat-callback-requires-observation');events.push(...r.events);
 }
 const recipients=[];
 for(const zone of ['board','hand'])for(const old of ctx[zone]||[]){
  const next=draft[zone].find(e=>e.id===old.id&&e.cardId===old.cardId);if(!next)return fail('hookfang-secondary-identity-change-unmodeled');
  if(old.tags.CARDTYPE!=='MINION')continue;
  const attack=next.tags.ATK-old.tags.ATK,health=next.tags.HEALTH-old.tags.HEALTH;
  if(![attack,health].every(integer))return fail('hookfang-secondary-stat-transition-unmodeled');
  if(attack||health)recipients.push({entityId:old.id,cardId:old.cardId,zone:zone==='board'?'PLAY':'HAND',before:[old.tags.ATK,old.tags.HEALTH],attack,health});
 }
 if(draft.hand.length!==ctx.hand.length)return fail('hookfang-generated-secondary-arrival-unmodeled');
 return {status:'known',nextState:draft,events,expected:{schema:'hookfang-discover-growth/v1',context:contextOf(ctx),
  choiceId,sourceEntityId,sourceCardId,selectedEntityId,count,sources,recipients,primaryBonuses,actualGainConfirmed:false}};
}
function rewardMayRemoveSource(reward,ctx,cards){
 if(!cards||!reward)return false;
 const merge=require('./copy-eligibility').copyAcquisition(reward,ctx,cards);
 if(merge.completes&&merge.ownedIds.some(id=>ctx.board.some(e=>e.id===id)))return true;
 const mixed=require('./triple-reward').mixedElementalAcquisition(reward,ctx,cards);
 return !!(mixed&&mixed.eligibleIds.some(id=>ctx.board.some(e=>e.id===id)));
}
function forChoice(state,choice,cards,selectedEntityId=null){
 if(!cards?.getCard)return {status:'observation-boundary',reason:'hookfang-card-service-unbound'};
 const owner=state.humanPlayer?.()?.playerId;
 if(owner==null||!state.entities?.values)return {status:'not-applicable'};
 if(![...state.entities.values()].some(e=>IDS.has(e.cardId)&&e.tags.CONTROLLER===owner&&e.tags.ZONE==='PLAY'
  &&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true))return {status:'not-applicable'};
 const ctx=runtime.fromState(state,id=>cards.getCard(id,false)),scope=choiceScope(state,choice);
 if(!ctx||!scope)return {status:'observation-boundary',reason:'hookfang-choice-scope-unbound'};
 ctx.discoveryScope=scope;
 const parent=state.entities.get(choice.sourceEntityId);
 if(parent?.cardId!==choice.source||parent.tags?.CONTROLLER!==owner)return {status:'observation-boundary',reason:'hookfang-choice-owner-unbound'};
 if(selectedEntityId!=null&&!choice.entityIds.includes(selectedEntityId))return {status:'observation-boundary',reason:'hookfang-selected-offer-unbound'};
 if(selectedEntityId!=null&&rewardMayRemoveSource(state.entities.get(selectedEntityId),ctx,cards))
  return {status:'observation-boundary',reason:'hookfang-discovery-copy-trigger-order-unobserved'};
 return forecast(ctx,{sourceEntityId:choice.sourceEntityId,sourceCardId:choice.source,count:1,choiceId:choice.id,selectedEntityId},cards);
}
function observedGrowthMarks(state,expected){
 const bonuses=expected.primaryBonuses??[],marks=[];
 if(!bonuses.length)return marks;
 for(const e of state.entities.values()){
  const t=e.tags;
  if(e.cardId!==GROWTH_MARK||t.ZONE!=='PLAY'||t.CONTROLLER!==expected.context.playerId)continue;
  if(!bonuses.some(b=>b.targetId===t.ATTACHED&&b.sourceId===t.CREATOR&&b.sourceDbfId===t.CREATOR_DBID))continue;
  const pair=gainTags.map((_,i)=>slots.read(e,i+1).value),lines=gainTags.map(tag=>
   e.tagSources?.[tag]?.channel==='PowerTaskList'?e.tagSources[tag].line:null);
  const valid=current.visible(e,{types:['ENCHANTMENT'],zones:['PLAY']})&&pair.every(integer)&&slots.unused(e,3)
   &&['ATTACHED','CREATOR','CREATOR_DBID'].every(tag=>e.tagSources?.[tag]&&current.currentTag(e,tag));
  marks.push({id:e.id,targetId:t.ATTACHED,sourceId:t.CREATOR,pair:valid?pair:null,lines});
 }
 return marks;
}
function settledGrowthMarks(expected,before,after){
 const bonuses=expected.primaryBonuses??[];
 // The mark covers Hookfang's primary only. A secondary callback still needs
 // its own applied window, even when the recipient also has a primary mark.
 if(!bonuses.length||!expected.recipients.every(r=>r.zone==='PLAY'&&[r.attack,r.health].every((amount,i)=>
  bonuses.filter(b=>b.targetId===r.entityId).reduce((total,b)=>total+b.pair[i],0)===amount)))return false;
 return bonuses.every(b=>{
  const match=m=>m.targetId===b.targetId&&m.sourceId===b.sourceId,
   older=before.marks.filter(match),newer=after.marks.filter(match),delta=[0,0];
  if(older.some(m=>!m.pair||!newer.some(n=>n.id===m.id)))return false;
  for(const mark of newer){
   if(!mark.pair)return false;
   const old=older.find(m=>m.id===mark.id)?.pair??[0,0];
   for(const [i,value] of mark.pair.entries()){
    if(value<old[i]||value>old[i]&&!(mark.lines[i]>before.appliedLine))return false;
    delta[i]+=value-old[i];
   }
  }
  return equal(delta,b.pair);
 });
}
function capture(state,expected,cards){
 const ctx=runtime.fromState(state,id=>cards.getCard(id,false)),scope=expected.context?.scope==='owned-recruit-choice/v1'
  ?choiceScope(state,state.choiceHistory.get(expected.choiceId)):null;
 if(ctx&&scope)ctx.discoveryScope=scope;
 return {context:ctx&&contextOf(ctx),observedPhase:state.phase,sources:ctx&&expected.sources.map(s=>sourceBinding(ctx,ctx.board.find(e=>e.id===s.entityId)||{},cards)),
  marks:observedGrowthMarks(state,expected),
  rows:expected.recipients.map(r=>{const e=state.entities.get(r.entityId),live=e&&state.toBoardEntity(e,true);
   return e&&{id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,attack:live.attack,health:live.maxHealth};}),
  appliedLine:state.parser.lineNumber,
  watermark:state.parser.ptlPowerLines};
}
function settledChoiceWindow(state,expected,afterLine){
 if(!integer(afterLine)||!expected.recipients.length)return null;
 const {playerId}=expected.context;
 return state.parser.lifeResourceLedger().identityFrames.findLast(frame=>{
  const growth=frame.hookfangGrowth;
  if(!growth||!frame.completed||frame.entityId!==expected.sourceEntityId||frame.cardId!==expected.sourceCardId
   ||frame.owner!==playerId||growth.triggers.length!==expected.sources.length)return false;
  if(!expected.sources.every(s=>growth.triggers.some(t=>t.entityId===s.entityId&&t.cardId===s.cardId&&t.line>afterLine)))return false;
  const firstTrigger=Math.min(...growth.triggers.map(t=>t.line));
  return expected.recipients.every(r=>r.zone==='PLAY'&&[['ATK',r.attack],['HEALTH',r.health]].every(([tag,gain],i)=>{
   const changes=growth.changes.filter(c=>c.entityId===r.entityId&&c.cardId===r.cardId&&c.tag===tag&&c.line>firstTrigger);
   let total=r.before[i];
   for(const c of changes){if(c.prev!==total||!integer(c.value))return false;total=c.value;}
   return total===r.before[i]+gain;
  }));
 })??null;
}
function receipt(state,choice,outcome,pending,cards){
 if(!pending)return null;const {expected:e,before}=pending,after=capture(state,e,cards),c=state.choiceHistory.get(choice.id),
  selected=require('./scout-choice-chain').authoritativeIds(c?.authoritativeResult),
  result={schema:e.schema,choiceId:choice.id,status:'selection-unobserved',actualGainConfirmed:false,actorConfidence:outcome?.actorConfidence??'unknown',sources:e.sources};
 if(!c||!equal(e.context,before.context)||!equal(e.context,after.context)||c.gameId!==e.context.gameId||c.turn!==e.context.turn
  ||c.sourceEntityId!==e.sourceEntityId||c.source!==e.sourceCardId||c.offerConflict||c.clientConflict||c.resultConflict
  ||!c.choicesComplete||selected.length!==1||!c.entityIds.includes(selected[0])||!equal(c.clientSent?.selectedEntities,selected)
  ||e.selectedEntityId!=null&&e.selectedEntityId!==selected[0]
  ||c.authoritativeResult?.authoritative!==true||c.authoritativeResult.id!==c.id||c.authoritativeResult.sourceEntityId!==e.sourceEntityId
  ||outcome?.resultMatchesAttempt!==true)return result;
 result.status='growth-awaiting-observation';
 if(!equal(before.sources,e.sources)||!(after.watermark>before.watermark))return result;
 const currentGain=equal(after.sources,e.sources)&&(e.recipients.length===0||settledGrowthMarks(e,before,after))
  &&e.recipients.every(r=>{const a=before.rows.find(e=>e?.id===r.entityId),b=after.rows.find(e=>e?.id===r.entityId);
   return a&&b&&a.cardId===r.cardId&&b.cardId===r.cardId&&a.controller===e.context.playerId&&b.controller===a.controller&&a.zone===r.zone&&b.zone===a.zone
    &&a.attack===r.before[0]&&a.health===r.before[1]&&integer(b.attack)&&integer(b.health)&&b.attack>=a.attack+r.attack&&b.health>=a.health+r.health;
  });
 const appliedWindow=currentGain?null:settledChoiceWindow(state,e,before.appliedLine);
 if(!currentGain&&!appliedWindow)return result;
 return {...result,status:'confirmed',actualGainConfirmed:e.recipients.length>0,recipients:e.recipients,
  ...(appliedWindow?{sourceFrameId:appliedWindow.frameId,settlementBasis:'applied-discovery-window'}
   :e.recipients.length?{settlementBasis:'hookfang-attachment-growth'}:{})};
}
function projectGoldenPlay(before,draft,candidate,cards){
 const a=candidate.action,played=a.kind==='play'&&before.hand.find(e=>e.id===a.entityId),
  sources=[...before.board,...(IDS.has(played?.cardId)?[played]:[])].filter(e=>IDS.has(e.cardId)&&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true);
 if(!sources.length||!played||played.tags.CARDTYPE!=='MINION'||!require('./copy-eligibility').copyEligibility(played,cards).golden)return;
 const globals=require('./global-info-state'),history=globals.select(before)?.GoldenMinionsPlayedThisGame,
  afterHistory=globals.select(draft)?.GoldenMinionsPlayedThisGame,unresolved=[];
 draft.board=draft.board.map(unit=>{
  const source=sources.find(e=>e.id===unit.id&&e.cardId===unit.cardId);
  if(!source)return unit;
  const binding=sourceBinding(before,source,cards),step=source.cardId==='BG36_344_G'?2:1,
   previous=integer(history)?(history+1)*step:null,amount=integer(afterHistory)?(afterHistory+1)*step:null;
  // Keep the current pair authoritative until the observed history and both axes agree.
  if(!integer(previous)||!integer(amount)||afterHistory!==history+1||!binding?.pair.every(n=>n===previous)){
   unresolved.push(unit.id);
   return unit;
  }
  const render=text=>typeof text==='string'?text.replace('+'+previous+'/+'+previous,'+'+amount+'/+'+amount):text;
  return {...unit,tags:{...unit.tags,TAG_SCRIPT_DATA_NUM_1:amount,TAG_SCRIPT_DATA_NUM_2:amount,
   ...(unit.tags.CARDTEXT!=null?{CARDTEXT:render(unit.tags.CARDTEXT)}:{})},scriptDataNum1:amount,scriptDataNum2:amount,
   ...(unit.cardText!=null?{cardText:render(unit.cardText)}:{})};
 });
 if(unresolved.length)draft.flags={...draft.flags,hookfangParametersRequireObservation:unresolved,
  nativeBattlecryObservationRequired:'hookfang-golden-play-improvement-requires-current-pair'};
}
function conditionalValue(ctx,entry,cards){
 const r=forecast(ctx,{sourceEntityId:entry.sourceEntityId,sourceCardId:entry.sourceCardId,count:entry.pendingCount||1},cards);
 if(r.status!=='known')return null;
 const value=require('./board-value'),before=value.evaluateBoardValue(ctx.board,{...ctx,cards}),after=value.evaluateBoardValue(r.nextState.board,{...ctx,...r.nextState,cards});
 return {scope:'known-current-growth-after-committed-discovery',value:Math.max(0,after.total-before.total),expected:r.expected,
  actualGainConfirmed:false,ownedRewardAdded:false,conditions:['selected-reward-keeps-current-sources-until-callback','observe-discovery-completion','observe-stat-payout']};
}
module.exports={IDS,observeSource,observeGoldenPlay,forecast,forChoice,capture,receipt,projectGoldenPlay,conditionalValue,rewardMayRemoveSource};
