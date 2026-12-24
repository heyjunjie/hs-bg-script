'use strict';

// The client defines two different Mystery Box spells. Their printed name cannot
// select a result. Describe only the entity that the server actually supplied.
const prefix='TB_BaconShop_HERO_35_Buddy_t';
const outcomes={
  t1:{operation:'increase-hero-power-repeats',targets:{owner:'self',zone:'HERO_POWER'},amount:1,duration:'match',attachmentCardId:prefix+'1e'},
  t2:{operation:'generate-cards',count:2,pool:'darkmoon-prizes',destination:'HAND',capacity:'current-hand-space'},
  t3:{operation:'add-stats',targets:{owner:'self',zone:'BOARD',selector:'random-minion'},
    statsFrom:{owner:'self',zone:'BOARD',selector:'other-random-minion'},attachmentCardId:prefix+'3e'},
  t5:{operation:'consume-shop-minions',targets:{owner:'self',zone:'BOARD'},meals:'all-current-shop-minions',
    statsFrom:'actual-consumed-entities',then:'refresh-tavern'},
  t6:{operation:'repeat-random-stat-spell',attack:10,health:10,
    targets:{selector:'observed-minion',eligibleZones:['BOARD','SHOP']},
    stopWhen:'bartender-or-owner-hero-hit',attachmentCardId:prefix+'6e'},
  t7:{operation:'set-golden',targets:{owner:'tavern',zone:'SHOP',cardType:'MINION',selector:'one-random-minion'}},
  t8:{operation:'cast-spells',count:4,pool:'tavern-spells',selection:'server-random'},
};
const sourceEvents=new Map([
  ['BG30_MagicItem_994',['trinket-acquired','own-turn-start']],
  ['BG24_Reward_135',['own-turn-start']],['BG28_870',['spell-cast']],
  ['TB_BaconShop_HERO_35_Buddy',['own-turn-start']],['TB_BaconShop_HERO_35_Buddy_G',['own-turn-start']],
  ['BG34_Giant_591',['own-turn-start']],['BG34_Giant_591_G',['own-turn-start']],
]);
const knownResults=Object.fromEntries(Object.entries(outcomes).map(([suffix,op])=>[prefix+suffix.slice(1),op]));
const knownIds=Object.keys(knownResults);
const current=require('./current-visible-state');
const { SEASON_15_BUILD, seasonCardData }=require('./season-card-data');
const axes=['ATK','HEALTH'];
const slots=['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
const roastingResult=prefix+'6';
const statResult=id=>id===prefix+'3'||id===roastingResult;
const facts=id=>seasonCardData(SEASON_15_BUILD).catalog.records[id];

function wheelRule(cardId) {
  const events=sourceEvents.get(cardId), outcome=knownResults[cardId];
  if (!events && !outcome) return null;
  const triggers=(events??['wheel-result-resolved']).map(event=>({event,owner:'self'}));
  if (outcome) return {triggers,effects:[{...outcome,trigger:triggers[0].event,sequence:0}],
    executionStatus:'server-selected-wheel-outcome',observationRequired:['source-attributed-effect-result']};
  return {triggers,effects:triggers.map(({event},sequence)=>({operation:'spin-wheel',trigger:event,sequence,
    wheel:'yogg-saron-wheel-of-fate',effectMultiplier:cardId.endsWith('_G')?2:1,
    knownResultDefinitions:{cardIds:knownIds,membership:'client-definitions-only'},selection:'observe-server-choice'})),
    random:true,semanticUnresolved:['active-wheel-result-membership-and-sampling-unobserved'],
    observationRequired:['wheel-parent-and-explicit-result','subsequent-owned-payout']};
}

function observedWheelOutcome(state,block) {
  if (state.parser.clientBuild!==260747 || state.parser.gameType!=='GT_BATTLEGROUNDS'
      || block.observation?.channel!=='PowerTaskList' || !['POWER','TRIGGER'].includes(block.type)) return null;
  const frames=state.parser.lifeResourceLedger().frames;
  const result=frames.at(-1),source=frames.at(-2);
  if (result?.frameId!==block.frameId || source?.channel!=='PowerTaskList' || !sourceEvents.has(source.cardId)
      || source.owner!==state.humanPlayer()?.playerId || result.owner!==source.owner) return null;
  const outcome=knownResults[result.cardId];
  if (!outcome) return null;
  return wheelIdentity(state,source,result,result.frameId,block.observation.line);
}

function wheelIdentity(state,source,result,resultFrameId,line) {
  return {type:'wheelOutcome',gameId:state.gameId,turn:state.turn,sourceEntityId:source.entityId,
    sourceCardId:source.cardId,sourceFrameId:source.frameId,resultEntityId:result.entityId,
    resultCardId:result.cardId,resultFrameId,line,operation:knownResults[result.cardId].operation,
    effectMultiplier:source.cardId.endsWith('_G')?2:1,status:'result-identity-observed'};
}

// The current client reveals the Rod itself, then fires the shots inside the
// open source trigger. There is no POWER block with the Rod as its entity.
function observedWheelReveal(state, { entity,tag,value }) {
  if (tag!=='REVEALED'||value!==1||entity?.cardId!==roastingResult
    ||state.parser.clientBuild!==SEASON_15_BUILD||state.parser.gameType!=='GT_BATTLEGROUNDS') return null;
  const { frames,streamId,epoch }=state.parser.lifeResourceLedger(),source=frames.at(-1);
  const t=entity.tags,reveal=entity.tagSources?.REVEALED;
  if (!sourceEvents.has(source?.cardId)||source.channel!=='PowerTaskList'
    ||source.owner!==state.humanPlayer()?.playerId||t.CONTROLLER!==source.owner
    ||t.CREATOR!==source.entityId||t.CREATOR_DBID!==facts(source.cardId).identity.dbfId
    ||reveal?.channel!=='PowerTaskList'||t.CARDTYPE!=='SPELL'||t.ZONE!=='SETASIDE'
    ||!entity.zoneTransitions?.some(move=>move.cardId===entity.cardId&&move.to==='SETASIDE'
      &&move.channel==='PowerTaskList'&&move.line>source.line&&move.line<reveal.line
      &&move.causes.some(cause=>cause.frameId===source.frameId))) return null;
  return {wheel:wheelIdentity(state,source,{entityId:entity.id,cardId:entity.cardId},null,reveal.line),streamId,epoch};
}

function captureWheelStats(state,wheel,block) {
  if (!statResult(wheel.resultCardId)) return null;
  const result=state.entities.get(wheel.resultEntityId),owner=state.humanPlayer()?.playerId;
  if (result?.tags.CREATOR!==wheel.sourceEntityId || !current.currentTag(result,'CREATOR')) return null;
  const roasting=wheel.resultCardId===roastingResult, shopOwner=roasting?state.botPlayer()?.playerId:null;
  const board=new Map([...state.entities.values()]
    .filter(e=>(e.tags.CONTROLLER===owner||shopOwner!=null&&e.tags.CONTROLLER===shopOwner)
      &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
      &&axes.every(k=>current.currentTag(e,k)&&Number.isSafeInteger(e.tags[k])))
    .map(e=>[e.id,{cardId:e.cardId,controller:e.tags.CONTROLLER,stats:axes.map(k=>e.tags[k])}]));
  const marksBefore=roasting?new Map([...state.entities.values()].filter(e=>e.cardId===knownResults[roastingResult].attachmentCardId
    &&e.tags.CREATOR===wheel.sourceEntityId&&e.tags.ZONE==='PLAY').map(e=>[e.id,slots.map(k=>
    current.currentTag(e,k)?e.tags[k]:null)])):null;
  return {wheel,owner,board,marksBefore,...(roasting?{shots:[],shopOwner}:{}),streamId:block.streamId,epoch:block.epoch};
}

function wheelScopeCurrent(state,window) {
  const ledger=state.parser.lifeResourceLedger();
  return window.wheel.gameId===state.gameId&&window.wheel.turn===state.turn
    &&ledger.streamId===window.streamId&&ledger.epoch===window.epoch&&!ledger.lost;
}

function recordRoastingShot(state,window,shot) {
  if (!window.shots||shot.sourceEntityId!==window.wheel.sourceEntityId||shot.line<=window.wheel.line) return;
  const id=shot.targetEntityId,entity=state.entities.get(id), player=state.entities.get(state.humanPlayer()?.entityId);
  const target=window.board.get(id),kind=target?'minion':id===player?.tags.HERO_ENTITY?'hero'
    :entity?.cardId==='TB_BaconShopBob'&&entity.tags.CONTROLLER===window.shopOwner?'bartender':'unbound';
  window.shots.push({entityId:id,kind,line:shot.line});
}

function roastingSequence(shots,recipients) {
  const stop=shots?.at(-1);
  if (!stop||!['bartender','hero'].includes(stop.kind)) return null;
  const hits=new Map();
  for (const shot of shots.slice(0,-1)) {
    if (shot.kind!=='minion') return null;
    hits.set(shot.entityId,(hits.get(shot.entityId)??0)+1);
  }
  if (hits.size!==recipients.size||![...hits].every(([id,count])=>recipients.get(id)?.attack===count*10)) return null;
  return { shots, stoppedBy:stop.kind };
}

function closeWheelStats(state,window,block) {
  if (!wheelScopeCurrent(state,window)||!block.completed||block.completedAtSource?.channel!=='PowerTaskList') return null;
  const {wheel,owner,board}=window,attachment=knownResults[wheel.resultCardId].attachmentCardId,
    roasting=wheel.resultCardId===roastingResult,
    creatorId=roasting?wheel.sourceEntityId:wheel.resultEntityId,
    dbfId=facts(roasting?wheel.sourceCardId:wheel.resultCardId).identity.dbfId;
  const recipients=new Map();
  for (const mark of state.entities.values()) {
    const t=mark.tags;
    if (mark.cardId!==attachment||t.CREATOR!==creatorId||t.CREATOR_DBID!==dbfId
      ||t.CONTROLLER!==owner||!board.has(t.ATTACHED)
      ||!current.visible(mark,{types:['ENCHANTMENT'],zones:['PLAY']})) continue;
    if (roasting) {
      if (!slots.every(k=>mark.tagSources?.[k]?.channel==='PowerTaskList'&&mark.tagSources[k].line>wheel.line
        &&mark.tagSources[k].line<=block.completedAtSource.line)) continue;
    } else if (!current.newAttachmentInFrame({zone:t.ZONE,id:mark.id,creator:t.CREATOR,
      first:mark.tagSnapshot,transitions:mark.zoneTransitions??[]},block,[])) continue;
    if (!slots.every(k=>current.currentTag(mark,k)&&Number.isSafeInteger(t[k])&&t[k]>=0)) return null;
    const before=window.marksBefore?.get(mark.id)??[0,0];
    if (!before.every(Number.isSafeInteger)) return null;
    const [attack,health]=slots.map((k,i)=>t[k]-before[i]);
    if (roasting&&(attack!==health||attack<=0||attack%10!==0)) return null;
    const row=recipients.get(t.ATTACHED)??{entityId:t.ATTACHED,...board.get(t.ATTACHED),attack:0,health:0,attachmentIds:[]};
    row.attack+=attack;row.health+=health;row.attachmentIds.push(mark.id);
    recipients.set(t.ATTACHED,row);
  }
  const sequence=roastingSequence(window.shots,recipients);
  return recipients.size||sequence?{...window,recipients:[...recipients.values()],sequence,closedLine:block.completedAtSource.line}:null;
}

function settleWheelStats(state,window) {
  if (!window.recipients||!wheelScopeCurrent(state,window)) return null;
  const recipients=[];
  for (const row of window.recipients) {
    const current=state.entities.get(row.entityId),growth=[row.attack,row.health];
    if (current?.cardId!==row.cardId||current.tags.CONTROLLER!==row.controller||current.tags.ZONE!=='PLAY'
      ||!axes.every((k,i)=>current.tags[k]===row.stats[i]+growth[i]&&(!growth[i]
        ||current.tagSources?.[k]?.channel==='PowerTaskList'&&current.tagSources[k].line>window.wheel.line))
      ||!row.attachmentIds.every(id=>state.entities.get(id)?.tags.ZONE==='PLAY')) return null;
    recipients.push({...row,after:axes.map(k=>current.tags[k]),statLines:axes.map(k=>current.tagSources?.[k]?.line??null)});
  }
  return {...window.wheel,type:'wheelSettlement',status:recipients.length?'stat-payout-observed':'no-stat-payout-observed',
    actualGainConfirmed:recipients.length>0,resultClosedLine:window.closedLine,recipients,
    ...(window.sequence?{roastingSequence:window.sequence}:{})};
}

module.exports={wheelRule,observedWheelOutcome,observedWheelReveal,captureWheelStats,wheelScopeCurrent,closeWheelStats,
  recordRoastingShot,settleWheelStats};
