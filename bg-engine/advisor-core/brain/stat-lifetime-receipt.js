'use strict';
const _reqHeroCurrentStats = () => require('./hero-current-stats');
const _reqDataCurrentSpellcraft = () => require('../data/current-spellcraft');
const _reqCopiedTimedEffects = () => require('./copied-timed-effects');
// Reuse the accepted-input receipt. These records bind a specific current
// enchantment to its rule lifetime; they do not certify actual turn expiry.
const equal=require('node:util').isDeepStrictEqual,
 id=e=>e.id??e.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0;
function prepare(snapshot,action,{cardFor,cards,state,keywordProjection}={}){
 const api=_reqDataCurrentSpellcraft();
 if(action.tripleExpected?.stage==='acquisition'){
  const expected=action.tripleExpected,ids=new Set([expected.source.id,...expected.owned.map(e=>e.id)]),
   origins=[...snapshot.board,...snapshot.hand,...snapshot.shop].filter(e=>ids.has(id(e)));
  if(origins.length!==ids.size)return null;
  const body={id:'pending-triple:'+action.entityId,cardId:expected.goldenCardId,tags:{CONTROLLER:snapshot.playerId,ZONE:'HAND',SILENCED:0,DORMANT:0,
   ...Object.fromEntries(Object.entries(expected.keywords).map(([k,v])=>[k,v?1:0]))}},
   layers=require('./triple-reward').retainedForOrigins(snapshot,origins,body),
   effectLayers=origins.flatMap(e=>_reqCopiedTimedEffects().collect(e,snapshot,cards??{getCard:cardFor}));
  if(!layers.stats.length&&!layers.keywords.length&&!effectLayers.length)return null;
  return {identityChange:'confirmed-triple-merge',gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,
   sourceEntityId:action.entityId,sourceCardId:action.cardId,targetId:action.entityId,targetCardId:action.cardId,
   mergedCardId:expected.goldenCardId,stats:layers.stats,keywords:layers.keywords,effectLayers,inputPtlLine:state?.parser?.ptlPowerLines??null};
 }
 const copiedForm=action.kind==='play'&&require('./minion-copy').IDS.has(action.cardId),
  summonedCopy=action.kind==='heroPower'&&action.cardId==='BG31_HERO_005p'&&action.zerekCopyExpected;
 if(copiedForm||summonedCopy||action.sacrificeExpected&&action.activationNativeStatsExpected?.rebornOutcomes?.some(rows=>rows.some(r=>r.retainedAttributes))){
  const life=_reqHeroCurrentStats(),target=snapshot.board?.find(e=>id(e)===action.target),
   stats=life.temporaryStatMarks(snapshot).filter(r=>r.id===action.target&&r.duration!=='permanent'),
   keywords=life.temporaryKeywordMarks(snapshot).filter(r=>r.id===action.target&&r.duration!=='permanent'&&!r.permanentLayer);
  if(copiedForm&&!require('./minion-copy').forecastFriendlyCopy(snapshot.hand?.find(e=>id(e)===action.entityId),target))return null;
  if(summonedCopy&&!require('./zerek-copy').targetMatches(target,action.zerekCopyExpected))return null;
  const effectLayers=_reqCopiedTimedEffects().collect(target,snapshot,cards??{getCard:cardFor});
  if(target&&(stats.length||keywords.length||effectLayers.length))return {identityChange:copiedForm?'confirmed-minion-copy':summonedCopy?'source-linked-minion-copy':'source-linked-reborn',gameId:snapshot.gameId,turn:snapshot.turn,
   owner:snapshot.playerId,sourceEntityId:action.entityId,sourceCardId:action.cardId,targetId:action.target,targetCardId:target.cardId,
   effectLayers,inputPtlLine:state?.parser?.ptlPowerLines??null,stats:structuredClone(stats),keywords:keywords.map(m=>({...structuredClone(m),
    enchantmentCardId:target.enchantments?.find(e=>e.entityId===m.enchantmentEntityId)?.cardId??null}))};
 }
 if(action.keywordTransferExpected?.statLifetimes?.length){
  const source=snapshot[action.kind==='buy'?'shop':'hand']?.find(e=>id(e)===action.entityId),layers=source?.ruleDerivedStatLifetimes;
  if(!layers?.length)return null;
  return {identityChange:'confirmed-zone-transfer',gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,
   sourceEntityId:action.entityId,sourceCardId:action.cardId,targetId:action.entityId,targetCardId:source.cardId,
   transfer:action.keywordTransferExpected,layers:structuredClone(layers)};
 }
 if(action.heroStatsExpected?.goldenForm||action.goldenExpected?.primary){
  const layers=snapshot.board?.find(e=>id(e)===action.target)?.ruleDerivedStatLifetimes;if(!layers?.length)return null;
  const proof=keywordProjection?.identityChange==='confirmed-golden-form'?keywordProjection:api.prepareGoldenKeywordInference(snapshot,action,cardFor,cards,state,layers);
  return proof?{...proof,layers:structuredClone(layers)}:null;
 }
 if(action.kind==='heroPower'&&action.heroStatsExpected?.temporaryPrimaries?.length){
  const expected=action.heroStatsExpected,actual=_reqHeroCurrentStats().inspect(snapshot,action.entityId,action.target,cardFor,cards,action.additionalTarget);
  if(!actual||!equal(actual,expected))return null;
  const base={gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,sourceKind:'heroPower',
   sourceEntityId:action.entityId,sourceCardId:action.cardId,additionalTarget:action.additionalTarget},statPrimaries=[];
  for(const p of expected.temporaryPrimaries){
   const target=snapshot[p.zone]?.find(e=>id(e)===p.targetId&&e.cardId===p.cardId);
   if(!target)return null;
   statPrimaries.push({...base,targetId:p.targetId,targetCardId:p.cardId,targetOwner:target.tags.CONTROLLER,
    targetZone:p.zone,attack:p.attack,health:p.health,duration:p.duration,
    beforeAttachmentIds:(target.enchantments||[]).map(m=>m.entityId)});
  }
  return {...statPrimaries[0],statPrimaries};
 }
 const expected=action.guideSpellExpected,rows=expected?.primaryStatLifetimes,
  zone=snapshot.board?.some(e=>id(e)===action.target)?'board':'shop',target=snapshot[zone]?.find(e=>id(e)===action.target);
 if(action.kind!=='play'||!action.targetBuffExpected?.spellcraftLifetime||!_reqHeroCurrentStats().statAttachmentIds(action.cardId).length||expected?.scope!=='known-cast-chain'||!rows?.length||!target)return null;
 const durations=new Set(rows.map(r=>r.duration)),duration=durations.size===1?[...durations][0]:'unverified-retention',
  attack=rows.reduce((n,r)=>n+r.attack,0),health=rows.reduce((n,r)=>n+r.health,0);
 if(rows.some(r=>r.targetId!==action.target||r.zone!==zone||![r.attack,r.health].every(integer))||attack+health===0)return null;
 return {gameId:snapshot.gameId,turn:snapshot.turn,owner:snapshot.playerId,sourceEntityId:action.entityId,sourceCardId:action.cardId,
  targetId:action.target,targetCardId:target.cardId,targetOwner:target.tags.CONTROLLER,targetZone:zone,attack,health,duration,
  beforeAttachmentIds:(target.enchantments||[]).map(m=>m.entityId)};
}
function heroPairAttachment(proof,target,mark){
 if(proof.sourceKind!=='heroPower'||proof.sourceCardId!=='BG20_HERO_201p'||mark.cardId!=='BG20_HERO_201p2e2')return null;
 const ctx={gameId:proof.gameId,turn:proof.turn,playerId:proof.owner,board:[],shop:[],hand:[],[proof.targetZone]:[target]},
  bound=_reqHeroCurrentStats().temporaryStatMarks(ctx).find(r=>r.enchantmentEntityId===mark.entityId
   &&r.enchantmentCardId===mark.cardId&&r.id===proof.targetId&&r.cardId===proof.targetCardId&&r.health===0);
 // The current stage-two slot takes precedence when present. Older complete
 // receipts can still supply the amount for an otherwise bound marker.
 return bound&&(bound.attack===proof.attack||bound.attack==null&&!Object.hasOwn(mark.sourceTags||{},'TAG_SCRIPT_DATA_NUM_1'))
  ?{bound:true,attack:proof.attack,health:proof.health}:null;
}
function bindAttachments(proof,target){
 const api=_reqHeroCurrentStats(),heroPair=proof.sourceKind==='heroPower'&&proof.sourceCardId==='BG20_HERO_201p',
  markerIds=heroPair?['BG20_HERO_201p2e2']:api.statAttachmentIds(proof.sourceCardId);
 const candidates=(target.enchantments||[]).filter(m=>markerIds.includes(m.cardId)&&!proof.beforeAttachmentIds.includes(m.entityId))
  .map(m=>({mark:m,stats:heroPair?heroPairAttachment(proof,target,m):api.currentStatAttachment(target,m)}));
 if(!candidates.length||candidates.some(r=>!r.stats?.bound||![r.stats.attack,r.stats.health].every(integer))
  ||candidates.reduce((n,r)=>n+r.stats.attack,0)!==proof.attack||candidates.reduce((n,r)=>n+r.stats.health,0)!==proof.health)return [];
 return candidates.map(({mark,stats})=>({...proof,unboundAttachment:false,enchantmentEntityId:mark.entityId,enchantmentCardId:mark.cardId,
  attack:stats.attack,health:stats.health}));
}
function record(state,pending,action,receipt){
 const proof=pending?.statProjection;
 if(!_reqDataCurrentSpellcraft().confirmedInferenceInput(state,pending,action,proof,receipt))return null;
 if(proof.identityChange==='source-linked-reborn')return recordRetainedReborn(state,proof,action,receipt);
 if(proof.identityChange==='confirmed-minion-copy')return recordRetainedLayers(state,proof,[{entityId:action.entityId,cardId:proof.targetCardId}],receipt);
 if(proof.identityChange==='source-linked-minion-copy'){
  const observed=action.zerekCopyReceipt;
  return observed?.status==='confirmed-source-linked-copy'&&observed.fromEntityId===proof.targetId
   ?recordRetainedLayers(state,proof,[{entityId:observed.entityId,cardId:observed.cardId}],receipt):null;
 }
 if(proof.identityChange==='confirmed-triple-merge'){
  const observed=action.tripleAcquisitionReceipt;
  return observed?.status==='confirmed'&&observed.cardId===proof.mergedCardId
   ?recordRetainedLayers(state,proof,[{entityId:observed.entityId,cardId:observed.cardId,zone:'hand'}],receipt):null;
 }
 if(proof.identityChange)return migrate(state,proof,receipt);
 if(proof.statPrimaries){
  const source=receipt.growthSnapshot.heroPowers?.find(e=>id(e)===proof.sourceEntityId&&e.cardId===proof.sourceCardId);
  if(action.kind!=='heroPower'||action.additionalTarget!==proof.additionalTarget||!source||source.tags.CONTROLLER!==proof.owner
   ||!require('../data/current-visible-state').visible(source,{types:['HERO_POWER'],zones:['PLAY']}))return null;
 }
 if(receipt.growthSnapshot.hand?.some(e=>id(e)===action.entityId))return null;
 const records=[];
 for(const primary of proof.statPrimaries??[proof]){
  const target=receipt.growthSnapshot[primary.targetZone]?.find(e=>id(e)===primary.targetId&&e.cardId===primary.targetCardId);
  if(!target||target.tags.CONTROLLER!==primary.targetOwner)return null;
  const bindings=bindAttachments(primary,target);
  records.push(...(bindings.length?bindings:[{...primary,unboundAttachment:true}]).map(row=>({...row,
   actionAttemptId:receipt.actionAttemptId,basis:'confirmed-input-rule-inference',lifecycleObserved:false,
   controlEpoch:state.keywordInferenceControlEpoch??0,silenceRevision:structuredClone(target.tagSources?.SILENCED??null),
   scope:row.unboundAttachment?'confirmed input; current attachment unmatched':'matched current attachment after confirmed input; lifecycle remains rule inferred'})));
 }
 const prior=(state.ruleDerivedStatLifetimes||[]).filter(r=>r.gameId===state.gameId&&!records.some(n=>n.actionAttemptId===r.actionAttemptId||n.enchantmentEntityId!=null&&n.enchantmentEntityId===r.enchantmentEntityId));
 state.ruleDerivedStatLifetimes=[...prior,...records];return {records};
}
function forEntity(state,entity){
 if(state.phase!=='recruit'||!state.ruleDerivedStatLifetimes?.length)return [];
 const api=_reqHeroCurrentStats();let marks;
 return (state.ruleDerivedStatLifetimes||[]).flatMap(prior=>{
  if(prior.gameId!==state.gameId||prior.targetId!==id(entity))return [];
  let row=_reqDataCurrentSpellcraft().restoreKnownNormalKeywordIdentity(state,entity,prior);
  if(row!==prior)state.ruleDerivedStatLifetimes[state.ruleDerivedStatLifetimes.indexOf(prior)]=row;
  if(row.gameId!==state.gameId||row.targetId!==id(entity)||row.targetCardId!==entity.cardId||row.targetOwner!==entity.tags.CONTROLLER
   ||!['PLAY','HAND'].includes(entity.tags.ZONE)||row.turn>state.turn)return [];
  if(['source-linked-reborn','confirmed-minion-copy','source-linked-minion-copy','confirmed-triple-merge'].includes(row.identityChange)&&row.unboundAttachment){
   const reconciled=api.reconcileRetainedLayer(state,entity,row);
   if(!reconciled)return [{...row,observedTurn:state.turn,duration:'unverified-retention',
    reason:(row.identityChange==='source-linked-reborn'?'reborn':row.identityChange==='confirmed-triple-merge'?'triple':'copy')+'-retained-stat-duration-unobserved'}];
   state.ruleDerivedStatLifetimes[state.ruleDerivedStatLifetimes.indexOf(row)]=reconciled;row=reconciled;
  }
  marks??=state.enchantmentsOn(id(entity));
  if(row.unboundAttachment){
   const bound=row.turn===state.turn&&row.controlEpoch===(state.keywordInferenceControlEpoch??0)?bindAttachments(row,{...entity,enchantments:marks}):[];
   if(bound.length){state.ruleDerivedStatLifetimes=state.ruleDerivedStatLifetimes.flatMap(r=>r===row?bound:r);
    return forEntity(state,entity).filter(r=>r.actionAttemptId===row.actionAttemptId);}
   return [{...row,observedTurn:state.turn,duration:'unverified-retention',reason:'stat-lifetime-current-attachment-not-matched'}];
  }
  const mark=marks.find(m=>m.entityId===row.enchantmentEntityId&&m.cardId===row.enchantmentCardId),
   stats=mark&&(row.sourceKind==='heroPower'&&row.sourceCardId==='BG20_HERO_201p'
    ?heroPairAttachment(row,{...entity,enchantments:marks},mark):api.currentStatAttachment(entity,mark));
  if(!stats?.bound||stats.attack!==row.attack||stats.health!==row.health)return [];
  const changedControl=row.controlEpoch!==(state.keywordInferenceControlEpoch??0),
   changedSilence=entity.tags.SILENCED===1&&!equal(entity.tagSources?.SILENCED??null,row.silenceRevision),
   pastTemporaryTurn=row.duration!=='permanent'&&row.turn!==state.turn;
  return [{...row,observedTurn:state.turn,...(changedControl||changedSilence||pastTemporaryTurn?{duration:'unverified-retention',
   reason:changedControl?'stat-lifetime-not-reconciled-after-control-change':changedSilence?'stat-lifetime-not-reconciled-after-silence':'stat-lifetime-not-reconciled-after-turn-change'}:{})}];
 });
}
function migrate(state,proof,receipt){
 const zone=proof.identityChange==='confirmed-zone-transfer'?(proof.transfer.to.zone==='HAND'?'hand':'board'):'board',
  cardId=proof.goldenCardId??proof.targetCardId,target=receipt.growthSnapshot[zone]?.find(e=>id(e)===proof.targetId&&e.cardId===cardId),records=[];
 if(!target||target.tags.CONTROLLER!==proof.owner)return null;
 for(const layer of proof.layers){
  const index=state.ruleDerivedStatLifetimes?.findIndex(r=>r.actionAttemptId===layer.actionAttemptId&&r.targetId===layer.targetId
   &&r.enchantmentEntityId===layer.enchantmentEntityId&&r.targetCardId===layer.targetCardId);
  if(index==null||index<0||layer.controlEpoch!==(state.keywordInferenceControlEpoch??0))continue;
  const prior=state.ruleDerivedStatLifetimes[index],row={...prior,targetCardId:cardId,targetOwner:proof.owner,targetZone:zone,
   targetSnapshotLine:target.tagSnapshot?.line??null,identityHistory:[...prior.identityHistory||[],{
    kind:proof.identityChange,from:proof.transfer?.from,to:proof.transfer?.to,normalCardId:proof.normalCardId,goldenCardId:proof.goldenCardId,
    sourceCardId:proof.sourceCardId,duration:proof.formDuration,turn:proof.turn,actionAttemptId:receipt.actionAttemptId,ptlLine:state.parser?.ptlPowerLines}]};
  state.ruleDerivedStatLifetimes[index]=row;records.push(row);
 }
 return records.length?{kind:proof.identityChange,records}:null;
}
function recordRetainedReborn(state,proof,action,receipt){
 const observed=action.activationNativeStatsReceipt?.reborn;if(observed?.status!=='confirmed-source-linked-reborn')return null;
 return recordRetainedLayers(state,proof,observed.entities.filter(r=>r.fromEntityId===proof.targetId&&r.retainedAttributes),receipt);
}
function recordRetainedLayers(state,proof,links,receipt){
 const kind=proof.identityChange==='source-linked-reborn'?'reborn':proof.identityChange==='confirmed-triple-merge'?'triple':'copy';
 const records=[],keywordRecords=[],effectLinks=[];
 for(const link of links){
  const zone=link.zone??'board',target=receipt.growthSnapshot[zone]?.find(e=>id(e)===link.entityId&&e.cardId===link.cardId&&e.tags.CONTROLLER===proof.owner);if(!target)continue;
  effectLinks.push(link);
  const base={identityChange:proof.identityChange,gameId:proof.gameId,turn:proof.turn,owner:proof.owner,targetOwner:proof.owner,
   targetId:link.entityId,targetCardId:link.cardId,targetZone:zone,sourceEntityId:proof.sourceEntityId,sourceCardId:proof.sourceCardId,
   retainedFromEntityId:proof.targetId,sourceActionAttemptId:receipt.actionAttemptId,controlEpoch:state.keywordInferenceControlEpoch??0,
   silenceRevision:structuredClone(target.tagSources?.SILENCED??null),targetSnapshotLine:target.tagSnapshot?.line??null,
   basis:'confirmed-input-rule-inference',lifecycleObserved:false,duration:'unverified-retention',
   scope:`confirmed current ${kind} attributes; prior layer duration remains unverified`};
  for(const [i,layer]of proof.stats.entries())records.push({...base,actionAttemptId:`${receipt.actionAttemptId}:${kind}:${link.entityId}:stat:${i}`,
   unboundAttachment:true,attack:layer.attack??null,health:layer.health??null,parentLayerKey:layer.key,
   retainedFromEntityId:layer.retainedFromEntityId??proof.targetId,
   retainedEnchantmentCardId:layer.enchantmentCardId??null,
   reason:`${kind}-retained-stat-duration-unobserved`});
  for(const keyword of new Set(proof.keywords.map(r=>r.keyword)))if(target.tags[keyword]===1){
   const layers=proof.keywords.filter(r=>r.keyword===keyword),permanent=layers.some(r=>r.permanentLayer),
    ancestors=[...new Set(layers.map(r=>r.retainedFromEntityId??proof.targetId))];
   keywordRecords.push({...base,keyword,keywordBefore:false,duration:permanent?'permanent':'unverified-retention',
    retainedEnchantmentCardId:layers.length===1?layers[0].enchantmentCardId??null:null,
    retainedFromEntityIds:ancestors,retainedFromEntityId:ancestors.length===1?ancestors[0]:null,
    actionAttemptId:`${receipt.actionAttemptId}:${kind}:${link.entityId}:keyword:${keyword}`,
    ...(permanent?{permanentLayer:true}:{reason:`${kind}-retained-keyword-duration-unobserved`})});
  }
 }
 if(records.length)state.ruleDerivedStatLifetimes=[...(state.ruleDerivedStatLifetimes||[]).filter(r=>!records.some(n=>n.actionAttemptId===r.actionAttemptId)),...records];
 if(keywordRecords.length)state.ruleDerivedKeywordLifetimes=[...(state.ruleDerivedKeywordLifetimes||[]).filter(r=>!keywordRecords.some(n=>n.actionAttemptId===r.actionAttemptId)),...keywordRecords];
 const effectRecords=_reqCopiedTimedEffects().record(state,proof,effectLinks,receipt);
 return records.length||keywordRecords.length||effectRecords.length?{records,keywordRecords,...(effectRecords.length?{effectRecords}:{})}:null;
}
function projectIdentity(draft,action,before){
 const source=action.kind==='buy'?before.shop.find(e=>id(e)===action.entityId):action.kind==='play'?before.hand.find(e=>id(e)===action.entityId&&e.tags?.CARDTYPE==='MINION'):null,
  transfer=source?.ruleDerivedStatLifetimes?.length,entityId=transfer?action.entityId:action.goldenExpected?.primary||action.heroStatsExpected?.goldenForm?action.target:null;
 if(entityId==null)return;
 const target=[...draft.board,...draft.hand].find(e=>id(e)===entityId);if(!target?.ruleDerivedStatLifetimes?.length)return;
 const f=require('../data/card-catalog.json').records;
 target.ruleDerivedStatLifetimes=target.ruleDerivedStatLifetimes.map(r=>{
  if(transfer||f[r.targetCardId]?.identity.goldenId===target.cardId)return {...r,targetCardId:target.cardId,
   targetOwner:target.tags.CONTROLLER,targetZone:target.tags.ZONE==='HAND'?'hand':'board'};
  return r;
 });
}
module.exports={prepare,record,forEntity,projectIdentity};
