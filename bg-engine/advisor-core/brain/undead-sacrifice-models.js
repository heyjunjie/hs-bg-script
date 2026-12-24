'use strict';

const equal=require('node:util').isDeepStrictEqual,
 catalog=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),
 runtime=require('./spell-runtime-context'),
 inventory=require('./activation-spell-payout'),
 undead=require('./undead-player-bonus'),
 triple=require('./triple-reward'),
 identity=require('../life-resource-events'),
 choice=require('../bg-choice'),
 repeat=require('./first-spell-repeat'),
 selectionStages=require('./scout-choice-chain').selectionStages;

const POWER_TASK='PowerTaskList';
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const idOf=e=>e?.id??e?.entityId;

// ── Section 1: plaguewalker-portrait ────────────────────────────────────────
const PORTRAIT_ID='BG36_MagicItem_204',PORTRAIT_PRODUCT='BG34_690',
 PORTRAIT_VICTIMS=new Set([PORTRAIT_PRODUCT,'BG34_690_G']);

function portraitSource(e,owner,cardFor){
 const c=cardFor(PORTRAIT_ID),f=catalog[PORTRAIT_ID];
 if(e?.cardId!==PORTRAIT_ID||e.tags.CONTROLLER!==owner||e.tags.BACON_TRINKET!==1||e.tags.SILENCED||e.tags.DORMANT
  ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||c?.dbfId!==f.identity.dbfId
  ||c.id!==PORTRAIT_ID||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'||c.text!==f.printed.templateText
  ||[e.tags.CARDTEXT,e.cardText].some(text=>text!=null&&text!==c.text))return null;
 return {entityId:idOf(e),cardId:PORTRAIT_ID,owner,productCardId:PORTRAIT_PRODUCT};
}

function inspectPortrait(ctx,victim,cardFor){
 if(!PORTRAIT_VICTIMS.has(victim?.cardId)||victim.tags?.CONTROLLER!==ctx.playerId||victim.tags.ZONE!=='PLAY'
  ||victim.tags.CARDTYPE!=='MINION')return [];
 return (ctx.trinkets||[]).filter(e=>e.cardId===PORTRAIT_ID).map(e=>portraitSource(e,ctx.playerId,cardFor)).filter(Boolean);
}

function capturePortrait(state,cardFor){
 const owner=state.humanPlayer?.()?.playerId;
 return [...state.entities.values()].filter(e=>e.cardId===PORTRAIT_ID&&e.tags?.CONTROLLER===owner)
  .map(e=>portraitSource(e,owner,cardFor)).filter(Boolean);
}

function attributedHandArrivals(expected,before,after,outerCast,primary,death,
 {throughLine=primary.completedAtSource?.line}={}){
 const out=[],oldIds=new Set(before.existingIds),owner=expected.context.playerId,
  frameMatches=(frame,parent)=>frame.parents.some(f=>f.frameId===parent.frameId&&f.entityId===parent.entityId
   &&f.cardId===parent.cardId&&f.owner===parent.owner&&f.channel===parent.channel);
 for(const bound of expected.portraitSources??[]){
  if(![before,after].every(proof=>proof.portrait?.some(s=>s.entityId===bound.entityId&&s.cardId===bound.cardId
   &&s.owner===bound.owner&&s.productCardId===bound.productCardId)))continue;
  const frames=after.identity.frames.filter(f=>f.entityId===bound.entityId&&f.cardId===PORTRAIT_ID&&f.owner===owner
   &&f.type==='TRIGGER'&&f.channel===POWER_TASK&&f.completed===true&&f.line>=death.line
   &&f.completedAtSource?.line<=throughLine&&frameMatches(f,primary)&&frameMatches(f,outerCast));
  const arrivals=after.generatedAcquisition.rows.filter(row=>row.cardId===PORTRAIT_PRODUCT&&row.definitionBound
   &&!oldIds.has(row.id)&&row.tags.CONTROLLER===owner&&row.tags.ZONE==='HAND'&&row.tags.PREMIUM!==1
   &&row.tags.CREATOR===bound.entityId&&row.tags.CREATOR_DBID===catalog[PORTRAIT_ID].identity.dbfId
   &&row.tagSnapshot?.complete===true&&row.tagSnapshot.channel===POWER_TASK
   &&!Object.hasOwn(row.tagSnapshot,'hiddenAt')
   &&frames.some(f=>row.zoneTransitions?.some(z=>z.initial&&z.to==='HAND'&&z.cardId===PORTRAIT_PRODUCT
    &&z.channel===POWER_TASK&&row.tagSnapshot.line>f.line&&row.tagSnapshot.line<=z.line
    &&z.line<=f.completedAtSource.line
    &&['CREATOR','CREATOR_DBID','CONTROLLER','CARDTYPE','ZONE'].every(k=>current.currentTag(row,k)
     &&row.tagSources?.[k]?.channel===POWER_TASK&&row.tagSources[k].line>=row.tagSnapshot.line
     &&row.tagSources[k].line<=f.completedAtSource.line)
    &&z.causes?.some(c=>c.frameId===f.frameId&&c.type===f.type&&c.entityId===f.entityId&&c.cardId===PORTRAIT_ID&&c.owner===owner))));
  if(arrivals.length===1)out.push(inventory.handRow(arrivals[0]));
 }
 return out;
}

const plaguewalker={inspect:inspectPortrait,capture:capturePortrait,attributedHandArrivals};

// ── Section 2: maw-caster ───────────────────────────────────────────────────
const MAW_IDS=new Set(['BG32_340','BG32_340_G']);

function inspectMaw(ctx,action,cardFor){
 const context=runtime.stamp(ctx),source=ctx?.hand?.find(e=>e.id===action.entityId&&e.cardId===action.cardId),
  target=ctx?.board?.find(e=>e.id===action.target);
 if(!context||!source||!MAW_IDS.has(source.cardId)||!target||source.id===target.id)return null;
 const definition=catalog[source.cardId],card=cardFor(source.cardId);
 if(card?.id!==source.cardId||card.dbfId!==definition.identity.dbfId||card.type!=='Minion'
  ||card.set!=='Battlegrounds'||card.text!==definition.printed.templateText
  ||[source.tags.CARDTEXT,source.cardText].some(text=>text!=null&&text!==card.text)
  ||source.tags.CONTROLLER!==context.playerId||source.tags.BATTLECRY!==1
  ||target.tags.CONTROLLER!==context.playerId
  ||!current.visible(source,{types:['MINION'],zones:['HAND']})
  ||!current.visible(target,{types:['MINION'],zones:['PLAY']})
  ||activity.read(target,'DORMANT').value!==false)return null;
 const tribes=require('../data/current-effective-races').read(target,ctx,cardFor);
 if(!tribes?.races.some(race=>race==='UNDEAD'||race==='ALL'))return null;
 const repeats=require('./battlecry-repeat').battlecryRepeats(ctx,cardFor,{source});
 if(repeats.status!=='known')return null;
 const mysticEssence=inventory.mysticEssenceBinding(target,ctx.playerId,cardFor);
 return {schema:'maw-caster-discover/v1',context,sourceEntityId:source.id,sourceCardId:source.cardId,
  targetEntityId:target.id,targetCardId:target.cardId,
  ...(mysticEssence?{mysticEssence}:{}),
  portraitSources:plaguewalker.inspect(ctx,target,cardFor),
  victimDeathrattleAttack:require('./recruit-death-growth').plaguewalkerDeathAttack(target,cardFor),
  discoverCount:source.cardId.endsWith('_G')?2:1,battlecryRepeats:repeats.count};
}

function candidatesMaw({brain,ctx,action,entity,durationMs,forecastOnly=false}){
 const cardFor=id=>brain.card(id);
 return [...new Set(action.targets??[])].flatMap(target=>{
  const bind=node=>{
   const position=node.board.length,play={...action,cardId:entity.cardId,target,position},
    expected=inspectMaw(node,play,cardFor);
   return expected?{...play,mawCasterExpected:expected,reason:'消灭当前亡灵，比较实际亡语与发现后的经营'}:null;
  };
  const ready=bind(ctx);
  if(!ready)return [];
  return [{action:ready,handEntity:entity.id,addBoard:entity,cost:0,
   durationMs:Math.max(5000,durationMs),terminal:true,modelBoundary:'maw-caster-discover-offer-unobserved',
   ...(forecastOnly?{forecastOnly:true}:{}),actionForState:bind,validate:node=>!!bind(node)}];
 });
}

function validateMaw(state,action,cardFor){
 const context=runtime.fromState(state,cardFor);
 return !!context&&!!action.mawCasterExpected
  &&equal(action.mawCasterExpected,inspectMaw(context,action,cardFor));
}

function transitionMaw(node,candidate,options,apply){
 const action=candidate.actionForState?candidate.actionForState(node):candidate.action,expected=action?.mawCasterExpected;
 if(!expected)return {status:'illegal',reasons:['maw-caster-target-unbound']};
 const base=apply(node,{...candidate,action,actionForState:undefined,mawCasterBound:true,terminal:false,modelBoundary:undefined},options);
 if(!base.nextState||!['known','observation_boundary'].includes(base.status))return base;
 const outcomes=[],unpriced=new Set(),sdk=require('./sdk-end-turn');
 for(const state of base.admissibleOutcomes?.outcomes??[base.nextState]){
  const projected=sdk.enumerate(state,expected.sourceEntityId,{
   cards:options.cards,forecastBudget:options.forecastBudget,projectedOrder:true,
   primaryRecruitDeath:{targetId:expected.targetEntityId,portraitSources:expected.portraitSources,portraitBeforeDeathrattle:true}
  });
  if(projected.status!=='enumerated')return {status:'unsupported',reasons:[projected.reason??'maw-caster-native-death-unobserved']};
  for(const world of projected.worlds){
   const draft=world.draft;
   require('./tavern-spell-primary').projectQualityChange(draft,world.result.nativeGlobalGrowth?.delta??{},id=>options.cards.getCard(id,false));
   for(const reason of world.result.unpriced||[])unpriced.add(reason);
   draft.transitionEvents=[...(state.transitionEvents||[]),...(world.events||[]).map(event=>({...event,
    sourceId:String(expected.sourceEntityId),targetId:String(event.targetId??expected.targetEntityId),
    effectId:'maw-caster-recruit-death',phase:'recruit',uncertainty:'admissible-not-probabilistic',actualGainConfirmed:false}))];
   outcomes.push(draft);
  }
 }
 const nextState=outcomes[0];
 return {...base,status:'observation_boundary',nextState,events:nextState.transitionEvents,
  reasons:[...(base.reasons||[]),'maw-caster-discover-offer-unobserved',...unpriced],
  admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
   expectedCount:outcomes.length,outcomes,source:{scope:'maw-caster-recruit-death',
    entityId:expected.sourceEntityId,targetEntityId:expected.targetEntityId}}};
}

const mawCaster={IDS:MAW_IDS,inspect:inspectMaw,candidates:candidatesMaw,validate:validateMaw,transition:transitionMaw};

// ── Section 3: maw-caster-receipt ───────────────────────────────────────────
function observedSelection(state,history,offer){
 const stages=selectionStages(history,offer.sourceEntityId,offer.gameId,offer.turn,offer.playerId);
 if(!stages.sent||!stages.authoritative||stages.authIds.length!==1||stages.sentIds.length!==1
  ||stages.authIds[0]!==stages.sentIds[0])return null;
 const id=stages.authIds[0],selected=offer.entities.find(row=>row.id===id),e=state.entities.get(id);
 if(!selected||e?.cardId!==selected.cardId||e.tags.CARDTYPE!=='MINION'
  ||e.tags.CONTROLLER!==offer.playerId||e.tags.CREATOR!==offer.sourceEntityId)return null;
 return {id,cardId:e.cardId,transitions:structuredClone(e.zoneTransitions||[])};
}

function captureMawReceipt(state,action,cardFor){
 const expected=action.mawCasterExpected,context=runtime.observedStamp(state),
  read=id=>{
   const entity=state.entities.get(id);
   return {id,cardId:entity?.cardId,owner:entity?.tags.CONTROLLER,zone:entity?.tags.ZONE,cardType:entity?.tags.CARDTYPE};
  },
  source=read(expected.sourceEntityId),target=read(expected.targetEntityId),
  aura=undead.observe(state,cardFor),
  offers=[...(state.choiceHistory?.values()||[])].filter(h=>h.source===source.cardId&&h.sourceEntityId===source.id
   &&choice.ownedRecruitChoiceScope(state,h)).map(h=>{
   const offer=choice.captureChoiceOffer(state,cardFor,h);
   return {...offer,taskReached:h.taskList==null||h.taskListReachedAt!=null,selection:observedSelection(state,h,offer),
    undead:offer.entities.every(row=>{
     const c=cardFor(row.cardId);
     return c?.type==='Minion'&&c.set==='Battlegrounds'&&c.races?.some(r=>r==='UNDEAD'||r==='ALL');
    })};
  });
 return {context,line:state.parser.lineNumber,source,target,offers,aura,
  auraUpdate:aura&&state.entities.get(aura.auraEntityId)?.tagSources?.TAG_SCRIPT_DATA_NUM_1,
  identity:identity.captureIdentityFrames(state,[source,target]),
  ...(expected.mysticEssence||expected.portraitSources?.length?inventory.captureArrivalInventory(state):{}),
  ...(expected.portraitSources?.length?{
   portrait:plaguewalker.capture(state,cardFor),generatedAcquisition:triple.captureGeneratedAcquisition(state,cardFor)}:{})};
}

function framesForMaw(e,before,after){
 const p=before.identity,q=after.identity,owner=e.context.playerId;
 if(!p||!q||p.lost||q.lost||typeof p.watermark.streamId!=='string'
  ||p.watermark.streamId!==q.watermark.streamId||p.watermark.epoch!==q.watermark.epoch)return null;
 const roots=f=>f.frameId>p.watermark.frameSequence&&f.channel===POWER_TASK
  &&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===owner&&f.targetId===e.targetEntityId,
  source=q.bodies.find(b=>b.id===e.sourceEntityId),target=q.bodies.find(b=>b.id===e.targetEntityId),
  inInterval=t=>!t.initial&&t.channel===POWER_TASK&&t.line>before.line&&t.line<=after.line,
  play=source?.transitions.find(t=>t.cardId===e.sourceCardId&&inInterval(t)&&t.from==='HAND'&&t.to==='PLAY'
   &&t.causes?.some(f=>f.type==='PLAY'&&roots(f))),
  outer=play?.causes?.find(f=>f.type==='PLAY'&&roots(f));
 if(!outer)return null;
 const death=target?.transitions.find(t=>t.cardId===e.targetCardId&&inInterval(t)&&t.line>play.line
  &&t.from==='PLAY'&&t.to==='GRAVEYARD'&&t.causes?.some(f=>f.frameId===outer.frameId)
  &&t.causes?.some(f=>f.type==='POWER'&&roots(f))),
  primary=death?.causes.find(f=>f.type==='POWER'&&roots(f)&&f.line<death.line);
 if(!primary)return null;
 const closed=q.frames.find(f=>f.frameId===primary.frameId&&f.completed&&f.completedAtSource?.line>=death.line);
 return closed||q.open.some(f=>f.frameId===primary.frameId)?{outer,primary,death}:null;
}

function observedMawDeathrattle(e,before,after,frames){
 const amount=e.victimDeathrattleAttack;
 if(!(Number.isSafeInteger(amount)&&amount>0))return null;
 const {aura,auraUpdate}=after, prior=before.aura;
 if(!undead.ready(aura)||auraUpdate?.channel!==POWER_TASK||auraUpdate.line<=frames.death.line)return false;
 const deathrattle=after.identity.frames.find(f=>f.type==='TRIGGER'&&f.triggerKeyword==='DEATHRATTLE'
  &&f.entityId===e.targetEntityId&&f.cardId===e.targetCardId&&f.owner===e.context.playerId
  &&f.channel===POWER_TASK&&f.completed&&f.line>=frames.death.line&&f.line<=auraUpdate.line
  &&f.completedAtSource.line>=auraUpdate.line&&f.parents.some(a=>a.frameId===frames.outer.frameId));
 if(!deathrattle)return false;
 if(undead.ready(prior)){
  const old={...prior,health:null},next={...aura,health:null};
  if(!undead.verify({before:old,after:{...old,attack:old.attack+amount}},old,next,e.context.playerId))return false;
 }else if(aura.attack<amount)return false;
 return {before:prior?.attack??null,after:aura.attack,line:auraUpdate.line,delta:prior?amount:null};
}

function verifyMawReceipt(action,before,after){
 const e=action.mawCasterExpected,p=before?.mawCasterProof,q=after?.mawCasterProof, owner=e?.context.playerId;
 if(e?.schema!=='maw-caster-discover/v1'||action.kind!=='play'||action.cardId!==e.sourceCardId
  ||action.entityId!==e.sourceEntityId||action.target!==e.targetEntityId||!p||!q
  ||!equal(p.context,e.context)||!equal(q.context,e.context)
  ||!Number.isSafeInteger(before.gold)||before.gold!==after.gold
  ||![[p.source,q.source,e.sourceEntityId,e.sourceCardId],[p.target,q.target,e.targetEntityId,e.targetCardId]].every(
   ([a,b,id,cid])=>[a,b].every(r=>r.id===id&&r.cardId===cid&&r.owner===owner&&r.cardType==='MINION'))
  ||p.source.zone!=='HAND'||q.source.zone!=='PLAY'||p.target.zone!=='PLAY'||q.target.zone!=='GRAVEYARD')return false;
 const frames=framesForMaw(e,p,q);
 if(!frames)return false;
 const offers=q.offers.filter(c=>!p.offers.some(o=>o.id===c.id)&&c.complete&&!c.conflict&&c.taskReached&&c.undead
  &&c.playerId===owner&&c.entities.length>0&&new Set(c.entities.map(row=>row.id)).size===c.entities.length);
 const offered=offers[0];
 if(!offered)return false;
 let portraitArrivals=[];
 if(e.portraitSources?.length){
  if(!Number.isSafeInteger(p.handMax)||!p.hand.some(row=>row.id===e.sourceEntityId))return false;
  const expectedCount=Math.min(e.portraitSources.length,Math.max(0,p.handMax-p.hand.length+1));
  portraitArrivals=plaguewalker.attributedHandArrivals(e,p,q,frames.outer,frames.primary,frames.death,{throughLine:q.line});
  if(portraitArrivals.length!==expectedCount)return false;
 }
 const aura=observedMawDeathrattle(e,p,q,frames);
 if(aura===false)return false;
 const mysticEssenceArrivals=e.mysticEssence?inventory.mysticEssenceArrivals({
  priorInventory:p,nextInventory:q,sources:[e.mysticEssence],frames:q.identity.frames,
  owner,rootFrameId:frames.primary.frameId,before,after}):[];
 const selectedArrivals=offers.flatMap(offer=>{
  const selected=offer.selection;
  const move=selected?.transitions.find(t=>t.cardId===selected.cardId&&t.channel===POWER_TASK
   &&t.from==='SETASIDE'&&t.to==='HAND'&&t.line>frames.death.line&&t.line<=q.line
   &&t.causes?.some(f=>f.frameId===frames.outer.frameId));
  return move?[{choiceId:offer.id,entityId:selected.id,cardId:selected.cardId,arrivalLine:move.line}]:[];
 });
 const actualGainConfirmed=selectedArrivals.length===e.discoverCount
  &&new Set(selectedArrivals.map(row=>row.entityId)).size===selectedArrivals.length;
 action.mawCasterReceipt={schema:'maw-caster-discover-result/v1',context:e.context,sourceEntityId:e.sourceEntityId,
  sourceCardId:e.sourceCardId,targetEntityId:e.targetEntityId,targetCardId:e.targetCardId,
  confirmedTargetDeath:true,choiceOpeningConfirmed:true,choiceId:offered.id,
  offeredEntities:offered.entities.map(row=>row.id),discoverCount:e.discoverCount,
  portraitArrivals,...(aura?{undeadAttack:aura}:{}),...(e.mysticEssence?{mysticEssenceArrivals}:{}),
  rewardStatus:actualGainConfirmed?'payout-observed':selectedArrivals.length?'partial-payout-observed':'choice-opening-observed',
  selectedArrivals,actualGainConfirmed,actorConfidence:'unknown',trainingLabel:false};
 return true;
}

function choicePayoutMaw(state,pending,cardFor){
 const history=state.choiceHistory?.get(pending.id);
 if(!MAW_IDS.has(pending.source)||!choice.ownedRecruitChoiceScope(state,history))return null;
 const offer=choice.captureChoiceOffer(state,cardFor,history),source=state.entities.get(offer.sourceEntityId);
 if(source?.cardId!==offer.source||source.tags.CONTROLLER!==offer.playerId)return null;
 const selection=observedSelection(state,history,offer);
 const moved=selection?.transitions.find(move=>move.channel===POWER_TASK&&move.from==='SETASIDE'&&move.to==='HAND'
  &&move.cardId===selection.cardId&&move.causes?.some(frame=>frame.channel===POWER_TASK&&frame.type==='PLAY'
   &&frame.entityId===offer.sourceEntityId&&frame.cardId===offer.source&&frame.owner===offer.playerId));
 const card=selection&&cardFor(selection.cardId);
 const realized=!!moved&&card?.type==='Minion'&&card.set==='Battlegrounds'&&card.races?.some(race=>race==='UNDEAD'||race==='ALL');
 return {schema:'maw-caster-choice-result/v1',choiceId:offer.id,sourceEntityId:offer.sourceEntityId,sourceCardId:offer.source,
  status:realized?'payout-observed':'selection-payout-unobserved',actualGainConfirmed:!!realized,
  ...(realized?{entityId:selection.id,cardId:selection.cardId,arrivalLine:moved.line}:{}),
  actorConfidence:'unknown',trainingLabel:false};
}

const mawCasterReceipt={capture:captureMawReceipt,verify:verifyMawReceipt,choicePayout:choicePayoutMaw};

// ── Section 4: jailer-sticker-receipt ───────────────────────────────────────
const STICKER='BG35_MagicItem_733t',CHECKER='TB_BaconShop_CheckTriples';

function jailerBinding(ctx,action,cardFor){
 const source=ctx?.hand.find(e=>e.id===action.entityId&&e.cardId===STICKER);
 return source?require('./butchering').inspectSticker(ctx,source,action.target,cardFor):null;
}

function validateJailer(state,action,cardFor){
 return action.kind==='play'&&action.cardId===STICKER&&!!action.jailerStickerExpected
  &&equal(jailerBinding(runtime.fromState(state,cardFor),action,cardFor),action.jailerStickerExpected);
}

function captureJailer(state,action,cardFor){
 const e=action.jailerStickerExpected,ctx=runtime.fromState(state,cardFor),owner=state.humanPlayer?.()?.playerId,
  handUse=require('./hand-known-spells'),
  spec=jailerBinding(ctx,action,cardFor),use={...handUse.captureHandUse(state,action,cardFor),handBound:!!spec},
  victim=state.entities.get(e.targetEntityId),
  target=victim&&{...inventory.handRow(victim),owner:victim.tags.CONTROLLER,visible:current.visible(victim,{zones:['PLAY']})},
  player=state.entities.get(state.humanPlayer?.()?.entityId),frames=identity.captureIdentityFrames(state,target?[target]:[]),
  repeatSources=(e.repeatSources||[]).map(({entityId})=>{
   const raw=state.entities.get(entityId);
   return raw&&{id:raw.id,cardId:raw.cardId,controller:raw.tags.CONTROLLER,zone:raw.tags.ZONE,cardType:raw.tags.CARDTYPE,
    firstSpellRepeatState:repeat.capture(raw)};
  }),
  rebornBirths=identity.captureRebornBirths(state,ctx?.board||[],e.targetEntityId,e.targetCardId),
  checkers=(frames?.frames||[]).filter(f=>f.cardId===CHECKER&&f.type==='POWER'&&f.owner===owner)
   .map(f=>{const raw=state.entities.get(f.entityId);
    return {frameId:f.frameId,id:f.entityId,current:current.currentTag(raw,'CREATOR'),
     creator:raw?.tags.CREATOR,cardId:raw?.cardId,owner:raw?.tags.CONTROLLER,type:raw?.tags.CARDTYPE};
   });
 return {...inventory.captureArrivalInventory(state),binding:spec,use,target,identity:frames,repeatSources,rebornBirths,
  portrait:plaguewalker.capture(state,cardFor),
  line:state.parser?.lineNumber,context:runtime.observedStamp(state),checkers,
  payment:['RESOURCES','RESOURCES_USED','TEMP_RESOURCES'].map(k=>player?.tags[k]),
  generatedAcquisition:triple.captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId}),
  helpers:triple.captureRewardHelpers(state,cardFor)};
}

function jailerCheckerFrames(p,q,pulses,cast,e){
 return q.identity.frames.filter(f=>{
  const prior=pulses.findLast(pulse=>pulse.completedAtSource.line<f.line);
  if(f.cardId!==CHECKER||f.type!=='POWER'||f.owner!==e.context.playerId||f.channel!==POWER_TASK
   ||!f.completed||!prior||f.completedAtSource.line>cast.completedAtSource.line
   ||!f.parents.some(parent=>parent.frameId===cast.frameId))return false;
  const checker=q.checkers.find(c=>c.frameId===f.frameId&&c.id===f.entityId);
  if(!checker?.current||checker.cardId!==CHECKER||checker.owner!==f.owner||checker.type!=='SPELL'
   ||p.existingIds.includes(checker.id)||p.helpers.playerEntityId!==q.helpers.playerEntityId)return false;
  const helper=p.helpers.helpers.find(h=>h.id===checker.creator);
  return !!helper&&helper.definitionBound&&helper.current&&helper.zone==='PLAY'&&helper.type==='ENCHANTMENT'
   &&helper.owner===f.owner&&helper.attached===p.helpers.playerEntityId
   &&f.parents.some(parent=>parent.type==='TRIGGER'&&parent.channel===POWER_TASK&&parent.entityId===helper.id
    &&parent.cardId===helper.cardId&&parent.owner===helper.owner&&parent.line>prior.completedAtSource.line);
 });
}

function enteredUnder(row,to,frame){
 return row?.zoneTransitions?.some(z=>z.initial&&z.to===to&&z.cardId===row.cardId&&z.channel===POWER_TASK
  &&z.line>frame.line&&z.line<=frame.completedAtSource.line
  &&z.causes?.some(f=>f.frameId===frame.frameId&&f.entityId===frame.entityId&&f.cardId===frame.cardId&&f.owner===frame.owner));
}

function verifyJailer(action,before,after){
 const e=action.jailerStickerExpected,p=before?.jailerStickerProof,q=after?.jailerStickerProof,
  handUse=require('./hand-known-spells');
 if(action.kind!=='play'||action.cardId!==STICKER||e?.schema!=='jailer-sticker/v1'||e.payment!==0
  ||!integer(e.casts)||e.casts<1||e.count!==2*e.casts
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||e.targetEntityId!==action.target
  ||!equal(e,p?.binding)||!q||p.handMax!==e.handMax||q.handMax!==e.handMax
  ||!integer(before.gold)||before.gold!==after.gold||!p.payment.every(integer)||!equal(p.payment,q.payment)
  ||!handUse.verifyHandUse(action,e,p.use,q.use,before,after))return false;
 if(!e.repeatSources.every((source,i)=>repeat.verify(source,p.repeatSources[i],q.repeatSources[i],e.context.playerId)))return false;
 const death=require('./butchering-receipt').targetDeath(e,p,q);
 if(!death)return false;
 const cast=q.identity.frames.find(f=>f.frameId===death.actorFrameId&&f.type==='PLAY'&&f.completed),
  pulses=cast&&q.identity.frames.filter(f=>f.type==='POWER'&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId
   &&f.owner===e.context.playerId&&f.targetId===e.targetEntityId&&f.channel===POWER_TASK
   &&f.parents.some(parent=>parent.frameId===cast.frameId)).sort((a,b)=>a.line-b.line);
 if(pulses?.length!==e.casts||pulses.some((frame,i)=>!frame.completed||frame.completedAtSource.line>=
  (pulses[i+1]?.line??cast.completedAtSource.line)))return false;
 const [primary]=pulses;
 if(death.line<=primary.line||death.line>=primary.completedAtSource.line)return false;
 const sourceRows=q.generatedAcquisition.rows.filter(row=>row.tags.CREATOR===e.sourceEntityId
  &&!p.existingIds.includes(row.id));
 if(pulses.some(frame=>sourceRows.filter(row=>enteredUnder(row,'HAND',frame)).length>2))return false;
 const acceptCard=(entry,row)=>entry.cardType==='MINION'&&e.poolCardIds.includes(entry.cardId)
  &&row?.tags.CREATOR===e.sourceEntityId&&row.tags.PREMIUM!==1&&pulses.some(frame=>enteredUnder(row,'HAND',frame)),
  arrivals=plaguewalker.attributedHandArrivals(e,p,q,cast,primary,death),
  attributedIds=new Set(arrivals.map(row=>row.id)),
  plainInventory=attributedIds.size?{...q,hand:q.hand.filter(row=>!attributedIds.has(row.id))}:q,
  plainAfter=attributedIds.size?{...after,handCards:after.handCards.filter(row=>!attributedIds.has(row.id))}:after,
  expected={...e,owner:e.context.playerId,requested:e.count,heroCardId:p.generatedAcquisition.heroCardId},
  afterById=new Map(q.generatedAcquisition.rows.map(row=>[row.id,row])),
  copiesRetained=p.generatedAcquisition.rows.filter(r=>r.id!==e.targetEntityId&&['PLAY','HAND'].includes(r.tags.ZONE))
   .every(r=>{const row=afterById.get(r.id);return row?.cardId===r.cardId&&row.tags.ZONE===r.tags.ZONE;});
 let result;
 if(copiesRetained&&inventory.verifyArrivals(expected,p,plainInventory,before,plainAfter,
  {removedEntityId:e.sourceEntityId,acceptCard,acceptCreator:(_r,row)=>row.tags.CREATOR===e.sourceEntityId})){
  const arrived=q.hand.filter(row=>!p.existingIds.includes(row.id)&&acceptCard(inventory.handRow(row),row));
  result={confirmed:true,generatedCount:arrived.length,burned:e.count-arrived.length,incomingIds:arrived.map(row=>row.id),merges:[]};
 }else{
  const attributedBoardArrivals=q.generatedAcquisition.rows.filter(row=>!p.existingIds.includes(row.id)
   &&row.tags.ZONE==='PLAY'&&enteredUnder(row,'PLAY',primary)
   &&(q.rebornBirths.some(b=>b.id===row.id&&b.rebornLine>death.line&&b.rebornLine<=primary.completedAtSource.line)
    ||row.zoneTransitions.some(z=>z.to==='PLAY'&&z.causes?.some(f=>f.entityId===e.targetEntityId
     &&f.cardId===e.targetCardId&&f.owner===e.context.playerId&&f.line>=death.line)))).map(row=>row.id);
  result=triple.verifyGeneratedAcquisition(expected,p,q,before,after,
   {creatorIds:[e.sourceEntityId],removedEntityIds:[e.sourceEntityId,e.targetEntityId],acceptCard,
    matchEffectCause:(_z,frame)=>frame.frameId===cast.frameId?frame:null,
    tripleCheckerFrames:jailerCheckerFrames(p,q,pulses,cast,e),attributedHandArrivals:arrivals,attributedBoardArrivals});
  if(result.confirmed)action.generatedAcquisitionReceipt={...result,status:'confirmed'};
 }
 if(!result.confirmed)return false;
 action.jailerStickerReceipt={schema:'jailer-sticker-result/v1',status:'confirmed',sourceEntityId:e.sourceEntityId,
  casts:e.casts,castFrameIds:pulses.map(f=>f.frameId),
  ...(arrivals.length?{additionalHandArrivals:arrivals}:{}),
  targetDeath:death,generatedCount:result.generatedCount,incomingIds:result.incomingIds,burned:result.burned,
  merges:result.merges,goldSpent:0,trainingLabel:false};
 return true;
}

const jailerStickerReceipt={validate:validateJailer,capture:captureJailer,verify:verifyJailer};

module.exports={plaguewalker,mawCaster,mawCasterReceipt,jailerStickerReceipt};
