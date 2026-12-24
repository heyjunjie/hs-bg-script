'use strict';
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqPlayedMinionResource = () => require('./played-minion-resource');
const _reqMinionCopy = () => require('./minion-copy');
const _modUtil = require('node:util');
const _reqEndTurnTrinket = () => require('./end-turn-trinket');
const _reqPlayedDragonGrowth = () => require('./played-dragon-growth');
const _reqElementalTurnProgress = () => require('./elemental-turn-progress');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const timewarpPlay = require('./season15/timewarp-tribal-play');
// The identified tier-two Warped Monstrosity and client-resolved stat branch.
// Other forms, entry/self-trigger order and unrelated callbacks stay separate.
const IDS=new Map([['BG36_360t3',134704],['BG36_360_Gt3',134705]]);
const branchText=require('../data/branch-template');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const {active}=require('../data/observed-values');
const idOf=e=>e?.id??e?.entityId;
const plain=t=>typeof t==='string'?t.replace(/<[^>]*>/g,'').replace(/\s/g,''):'';
// The fixed build prints this card with an unresolved '@' template:
//   "每当你使用一张牌，获得+{0}攻击力。@每当你使用一张牌，获得+{0}/+{1}。"
// Unbound snapshots still require an observed definite rendering. Two exact
// definitions additionally have the statically audited client type28 contract
// below; a raw/minimal entity does not inherit its complete-visible defaults.
// Legacy binding accepts:
//   · the legacy single-segment text (no '@'), or
//   · a live CARDTEXT that equals exactly one printed variant and carries no
//     '@' any more (i.e. the client already resolved it).
// Other unresolved '@' inputs remain observation boundaries. The audited
// selector, rather than text shape or a printed zero, owns the new exception.
const LEGACY_RULE='每当你使用一张牌，获得+{0}攻击力。';
const HEALTH_RULE='每当你使用一张牌，获得+{1}生命值。';
const intrinsicTemplates=new Set([LEGACY_RULE,HEALTH_RULE].map(rule=>rule+'@每当你使用一张牌，获得+{0}/+{1}。'));
function branchAmounts(rule,entity){
 const slots=require('../data/current-script-slots'),healthOnly=(rule?.branch??rule?.ruleText)===HEALTH_RULE;
 return {amount:healthOnly?0:slots.read(entity,1).value,
  healthAmount:healthOnly||rule?.hasHealthAxis?slots.read(entity,2).value:0,healthOnly};
}
function ruleOf(card,tags){
 const staticText=String(card?.text||card?.tags?.CARDTEXT||'');
 const liveText=String(tags?.CARDTEXT||'');
 if(plain(staticText)===plain(LEGACY_RULE))return {form:'single'};
 if(liveText){
  const resolved=branchText.resolveRendering(staticText,liveText,tags);
  if(resolved)return {form:'live-resolved-branch',hasHealthAxis:resolved.hasHealthAxis,branch:resolved.branch,ruleText:plain(liveText)};
 }
 return null;
}
// These two printed nightmare forms already carry the play trigger in their
// own identity. An unresolved health branch is not an unknown external gift.
// This classifier assigns NO callback stats and grants NO source execution;
// it permits an independently known spell primary to end at observation.
function intrinsicStatBoundary(e,owner,cardFor){
 const c=cardFor(e?.cardId),t=e?.tags||{},current=_reqDataCurrentVisibleState(),
  activity=require('../data/current-activity'),f=require('../data/card-catalog.json').records[e?.cardId],
  primarySlot=plain(c?.text).startsWith(HEALTH_RULE+'@')?2:1,primaryKey='TAG_SCRIPT_DATA_NUM_'+primarySlot;
 if(!IDS.has(e?.cardId)||c?.id!==e.cardId||c.dbfId!==IDS.get(e.cardId)||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.tags?.HAS_DARK_GIFT!==1||c.text!==f?.printed.templateText
  ||!intrinsicTemplates.has(plain(c.text))
  ||!current.visible(e)||t.CONTROLLER!==owner||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'||!require('./dark-discovery').giftFlagsValid(e)
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||!current.currentTag(e,'HAS_DARK_GIFT')||!integer(t[primaryKey])||!current.currentTag(e,primaryKey)
  ||Object.hasOwn(t,'TAG_SCRIPT_DATA_NUM_2')&&(!integer(t.TAG_SCRIPT_DATA_NUM_2)||!current.currentTag(e,'TAG_SCRIPT_DATA_NUM_2'))
  ||!require('../data/current-script-slots').unused(e,3)
  ||t.DARK_GIFT_ENTITY!=null&&t.DARK_GIFT_ENTITY!==0
  ||!Array.isArray(e.enchantments)||e.enchantments.some(a=>a.sourceTags?.IS_NIGHTMARE_BONUS===1)
  ||t.CARDTEXT!=null&&t.CARDTEXT!==c.text&&!branchText.resolveRendering(c.text,t.CARDTEXT,t))return null;
 return {entityId:idOf(e),cardId:e.cardId,scope:'unpriced-intrinsic-physical-play-stat-growth',
  branchSelector:'unobserved',attackGain:null,healthGain:null};
}
function inspectIntrinsic(e,owner,cardFor){
 if(!intrinsicStatBoundary(e,owner,cardFor))return null;
 const c=cardFor(e.cardId),r=branchText.resolveEntity(c,e,owner),t=e.tags,
  {amount,healthAmount}=branchAmounts(r,e),
  damage=_reqMinionCopy().currentDamage(e);
 if(!r||!['ATK','HEALTH'].every(k=>_reqDataCurrentVisibleState().currentTag(e,k))
  ||![t.ATK,t.HEALTH,amount,healthAmount,damage].every(integer)||!t.HEALTH||damage>=t.HEALTH
  ||amount+healthAmount===0||!integer(t.ATK+amount)||!integer(t.HEALTH+healthAmount))return null;
 return {family:'intrinsic-play-growth',entityId:idOf(e),cardId:e.cardId,controller:owner,
  attack:t.ATK,health:t.HEALTH,damage,amount,healthAmount,selector:{index:r.index,basis:r.selectorBasis,builderType:r.builderType}};
}
function captureIntrinsic(state,action,cardFor){
 if(typeof cardFor!=='function')return [];
 return (action.playedCardGrowthExpected?.sources||[]).filter(p=>p.family==='intrinsic-play-growth').map(p=>{
  const e=state.entities.get(p.entityId);return e&&inspectIntrinsic({...e,
   enchantments:typeof state.enchantmentsOn==='function'?state.enchantmentsOn(e.id):e.enchantments},p.controller,cardFor);
 });
}
function validateIntrinsic(state,action,cardFor){
 const actual=captureIntrinsic(state,action,cardFor),equal=_modUtil.isDeepStrictEqual;
 return (action.playedCardGrowthExpected?.sources||[]).filter(p=>p.family==='intrinsic-play-growth')
  .every(({sourceSha256,...p})=>equal(p,actual.find(s=>s?.entityId===p.entityId)));
}
function intrinsicParametersMatch(e,p){
 const record=require('../data/client-card-text-contracts.json').records.find(r=>r.cardId===e.cardId);
 const r=record&&branchText.resolveEntity({id:e.cardId,dbfId:record.dbfId,text:record.template},e,p.controller),
  amounts=branchAmounts(r,e);
 return r&&r.index===p.selector.index&&amounts.amount===p.amount&&amounts.healthAmount===p.healthAmount;
}
function inspectPlayedCardGrowth(node,candidate,{cards,enabled=true}={}){
 const out={status:'not-applicable',sources:[],reasons:[],expected:null,triggerEntityId:candidate?.action?.entityId};
 if(!enabled||candidate?.action?.kind!=='play')return out;
 const sources=(node.board||[]).filter(e=>IDS.has(e.cardId)&&active(e)),played=(node.hand||[]).find(e=>idOf(e)===candidate.action.entityId);
 const entry=require('./deryl-entry-growth').inspect(node,played,id=>cards?.getCard?.(id,false));
 const gifts=cards?.getCard?(node.board||[]).map(e=>require('./card-played-gift').inspect(e,node.playerId,id=>cards.getCard(id,false))).filter(Boolean):[];
 const goldenPlay=_reqEndTurnTrinket().inspectGoldenPlay(node,played,{cards});
 const resourceModel=_reqPlayedMinionResource(),resources=resourceModel.inspect(node,played,cards),
  rewardDue=resourceModel.dueRewards(resources.sources).length>0,
  ownCounterEntry=node.clientBuild===260747&&resourceModel.isSeason15MinionSource(played?.cardId);
 const handGrowth=playedHandGrowth.inspect(node,played,cards);
 const dragonGrowth=_reqPlayedDragonGrowth().inspect(node,played,cards);
 const elemental=_reqElementalTurnProgress().inspect(node,played,cards);
 const painter=_reqSpellRuntimeContext().season15Painter().inspect(node,played,cards,{magnetic:!!candidate.action.magneticExpected});
 const timewarp=timewarpPlay.inspect(node,played,cards,{magnetic:!!candidate.action.magneticExpected});
 if(elemental.length){out.sources=elemental;out.expected={scope:'physical-elemental-play-progress',sources:structuredClone(elemental),ruleForm:'observed-turn-elemental-progress'};}
 const boundary=reason=>{out.status='observation_boundary';out.reasons.push(reason);return out;};
 if(painter.status==='observation_boundary')return boundary(painter.reason);
 if(timewarp.status==='observation_boundary')return boundary(timewarp.reason);
 if(!ownCounterEntry&&!timewarp.sources.length&&!painter.sources.length&&!elemental.length&&!sources.length&&!gifts.length&&!entry&&!IDS.has(played?.cardId)&&goldenPlay.status==='not-applicable'&&resources.status==='not-applicable'&&handGrowth.status==='not-applicable'&&dragonGrowth.status==='not-applicable')return out;
 if(dragonGrowth.status==='observation_boundary')return boundary(dragonGrowth.reason);
 if(handGrowth.status==='observation_boundary')return boundary(handGrowth.reason);
 if(resources.status==='observation_boundary')return boundary(resources.reason);
 if(goldenPlay.status==='observation_boundary')return boundary(goldenPlay.reason);
 if(entry?.status==='observation_boundary')return boundary('DERYL_ENTRY_RULE_OR_CURRENT_SOURCE_UNVERIFIED');
 // The existing magnetic adapter consumes the played body into a host.
 // Keep that valid base prefix; without the hat/merge event ordering, do not
 // require the consumed entity to remain on the board or invent its recipient.
 if(entry&&candidate.action.magneticExpected)return boundary('DERYL_MAGNETIC_ENTRY_ORDER_REQUIRES_OBSERVATION');
 if(IDS.has(played?.cardId))return boundary('PLAY_GROWTH_SOURCE_ENTRY_ORDER_UNVERIFIED');
 if(cards?.cardsSource?.immutable!==true||!/^[a-f0-9]{64}$/i.test(cards.cardsSource.sha256||'')
  ||node.cardsHash!=null&&node.cardsHash!==cards.cardsSource.sha256)return boundary('PLAY_GROWTH_CARD_BINDING_UNVERIFIED');
 const owner=node.playerId,modeledPlay=require('./planning-state').isGeneratedProjection(played)
  &&candidate.action.cardId===played.cardId&&cards.getCard(played.cardId,false)?.id===played.cardId;
 if(!Number.isSafeInteger(owner)||owner<=0||!(Number.isSafeInteger(out.triggerEntityId)&&out.triggerEntityId>0||modeledPlay)
  ||!played||played.tags?.CONTROLLER!==owner||played.tags.ZONE!=='HAND'
  ||!['MINION','SPELL','BATTLEGROUND_SPELL'].includes(played.tags.CARDTYPE))return boundary('PLAY_GROWTH_PLAYER_OR_PLAYED_SOURCE_UNVERIFIED');
 if(new Set(sources.map(idOf)).size!==sources.length)return boundary('PLAY_GROWTH_SOURCE_ID_AMBIGUOUS');
 // The transformed carrier's card identity and attachment lifecycle must be
 // observed after gilding; that uncertainty does not erase other carriers'
 // independently known physical-card-play growth.
 const gilded=candidate.action.goldenExpected?.primary?candidate.action.target:null,
  changedGifts=gifts.filter(p=>p.entityId===gilded),knownGifts=gifts.filter(p=>p.entityId!==gilded),
  expected=knownGifts.map(p=>({...p,sourceSha256:cards.cardsSource.sha256})),ruleForms=new Set(knownGifts.length?['card-played-gift']:[]);
 if(changedGifts.length)out.reasons.push('GOLDEN_GIFT_CARRIER_REQUIRES_OBSERVATION');
 for(const p of goldenPlay.sources)expected.push({...p,sourceSha256:cards.cardsSource.sha256});
 if(goldenPlay.sources.length)ruleForms.add('golden-play-trinket-counter');
 for(const p of resources.sources)expected.push({...p,sourceSha256:cards.cardsSource.sha256});
 if(resources.sources.length)ruleForms.add('played-minion-resource-counter');
 expected.push(...elemental);if(elemental.length)ruleForms.add('observed-turn-elemental-progress');
 for(const p of handGrowth.sources)expected.push({...p,sourceSha256:cards.cardsSource.sha256});
 if(handGrowth.sources.length)ruleForms.add('played-leftmost-hand-growth');
 for(const p of dragonGrowth.sources)expected.push({...p,sourceSha256:cards.cardsSource.sha256});
 if(dragonGrowth.sources.length)ruleForms.add('played-dragon-growth');
 if(rewardDue)out.reasons.push('played-minion-resource-random-reward-requires-observation');
 if(ownCounterEntry)
  out.reasons.push('played-minion-resource-own-entry-counter-requires-observation');
 for(const source of painter.sources){expected.push(source);ruleForms.add(source.family);}
 for(const source of timewarp.sources){expected.push(source);ruleForms.add(source.family);}
 if(entry){expected.push({...entry,sourceSha256:cards.cardsSource.sha256});ruleForms.add('deryl-entry');}
 for(const e of sources){
  const t=e.tags||{},c=cards.getCard?.(e.cardId,false);
  const intrinsic=inspectIntrinsic(e,owner,id=>cards.getCard(id,false));
  if(intrinsic){expected.push({...intrinsic,sourceSha256:cards.cardsSource.sha256});ruleForms.add('client-bound-entity-branch');continue;}
  const rule=ruleOf(c,t);
  if(c?.id!==e.cardId||c.dbfId!==IDS.get(e.cardId)||c.set!=='Battlegrounds'||c.type!=='Minion')
   return boundary('COMPLETE_PLAY_GROWTH_RULE_UNVERIFIED');
  // '@' template with no resolved live rendering: the selector contract is not
  // in the frozen sources, so this stays UNKNOWN instead of being read as one
  // branch, a repeat, or a +0 health addition.
  if(!rule)return boundary(String(c?.text||'').includes('@')
    ?'PLAY_GROWTH_BRANCH_SELECTOR_UNVERIFIED':'COMPLETE_PLAY_GROWTH_RULE_UNVERIFIED');
  if(rule.form==='single'&&t.CARDTEXT!=null&&plain(t.CARDTEXT)!==plain(c.text))
   return boundary('COMPLETE_PLAY_GROWTH_RULE_UNVERIFIED');
  const {amount,healthAmount,healthOnly}=branchAmounts(rule,e),damage=_reqMinionCopy().currentDamage(e);
  ruleForms.add(rule.form);
  if(!Number.isSafeInteger(idOf(e))||idOf(e)<=0||t.CONTROLLER!==owner||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
   ||!integer(t.ATK)||!integer(t.HEALTH)||t.HEALTH===0||!integer(damage)||damage>=t.HEALTH||!integer(amount)||!integer(healthAmount)||amount+healthAmount===0
   ||!integer(t.ATK+amount)||!integer(t.HEALTH+healthAmount))return boundary('LIVE_PLAY_GROWTH_SOURCE_UNVERIFIED');
  expected.push({entityId:idOf(e),cardId:e.cardId,controller:owner,attack:t.ATK,health:t.HEALTH,damage,
   amount,...(rule.hasHealthAxis||healthOnly?{healthAmount}:{}),...(healthOnly?{healthOnly:true}:{}),...(rule.ruleText?{ruleText:rule.ruleText}:{}),sourceSha256:cards.cardsSource.sha256});
 }
 if(!expected.length&&(changedGifts.length||ownCounterEntry)){out.status='observation_boundary';return out;}
 out.status=rewardDue||ownCounterEntry?'observation_boundary':'known';out.sources=expected;
 out.expected={scope:resources.sources.length?'physical-card-play-growth-and-resource-counters':handGrowth.sources.length?'physical-minion-play-and-held-stat-growth':dragonGrowth.sources.length?'physical-card-play-and-native-dragon-growth':entry?'physical-card-play-and-entry-stat-growth':expected.some(p=>p.healthAmount!=null)?'owned-before-play-stat-growth':'owned-before-play-attack-growth',sources:structuredClone(expected),
  ruleForm:[...ruleForms].sort().join('+'),...(changedGifts.length?{unpriced:changedGifts.map(p=>({entityId:p.entityId,reason:'golden-gift-carrier-requires-observation'}))}:{})};
 return out;
}
function bindPlayedCardGrowthAction(node,candidate,options){
 const r=inspectPlayedCardGrowth(node,candidate,options);
 return r.expected?{...candidate.action,playedCardGrowthExpected:structuredClone(r.expected)}:candidate.action;
}
function validateGoldenPlay(state,action,cardFor){
 const handExpected=action.playedCardGrowthExpected?.sources?.filter(p=>p.family==='played-leftmost-hand')||[];
 if(handExpected.length){
  const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),played=ctx?.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId),
   actual=ctx&&playedHandGrowth.inspect(ctx,played,{getCard:cardFor});
  if(actual?.status!=='known'||!_modUtil.isDeepStrictEqual(actual.sources,handExpected.map(({sourceSha256,...p})=>p)))return false;
 }
 const resourceExpected=action.playedCardGrowthExpected?.sources?.filter(_reqPlayedMinionResource().isSource)||[];
 if(resourceExpected.length){
  const playerId=state.humanPlayer?.()?.playerId,played=state.entities.get(action.entityId),trinkets=[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='BATTLEGROUND_TRINKET'),
   runtime=resourceExpected.some(p=>p.playedType||p.sourceCardType==='MINION')?_reqSpellRuntimeContext().fromState(state,cardFor):null,
   actual=_reqPlayedMinionResource().inspect(runtime||{playerId,trinkets},runtime?.hand.find(e=>e.id===action.entityId)||played,{getCard:cardFor});
  if(actual.status!=='known'||!_modUtil.isDeepStrictEqual(actual.sources,resourceExpected.map(({sourceSha256,...p})=>p)))return false;
 }
 const expected=action.playedCardGrowthExpected?.sources?.filter(p=>p.family==='golden-play-trinket')||[];
 if(!expected.length)return true;
 const playerId=state.humanPlayer?.()?.playerId,played=state.entities.get(action.entityId);
 if(played?.cardId!==action.cardId||typeof cardFor!=='function')return false;
 const trinkets=[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='BATTLEGROUND_TRINKET'),
  actual=_reqEndTurnTrinket().inspectGoldenPlay({playerId,trinkets},played,{cards:{getCard:cardFor}});
 return actual.status==='known'&&_modUtil.isDeepStrictEqual(actual.sources,
  expected.map(({sourceSha256,...p})=>p));
}
function nativeStatSources(result){return result.sources.filter(p=>!_reqPlayedMinionResource().isSource(p)
 &&!timewarpPlay.isSource(p)
 &&!require('./season15/painter-growth').isSource(p)
 &&!_reqElementalTurnProgress().isSource(p)
 &&!['golden-play-trinket','played-dragon-growth'].includes(p.family));}
function applyPlayedCardGrowth(draft,result,{cards,random,skipDragon=false}={}){
 if(result.status==='not-applicable')return true;
 if(result.status==='observation_boundary'&&!result.sources?.length){
  draft.flags={...draft.flags,playedCardGrowthObservationRequired:{reasons:[...result.reasons]}};return true;
 }
 if(result.reasons.length)draft.flags={...draft.flags,playedCardGrowthObservationRequired:{reasons:[...result.reasons]}};
 const painter=_reqSpellRuntimeContext().season15Painter(),painterSources=result.sources.filter(painter.isSource);
 if(painterSources.length){
  const reason=painter.project(draft,painterSources,cards,result.triggerEntityId);
  if(reason){result.status='observation_boundary';result.reasons.push(reason);}
 }
 _reqElementalTurnProgress().apply(draft,result.sources,cards);
 _reqPlayedMinionResource().apply(draft,result.sources.filter(_reqPlayedMinionResource().isSource));
 const tribalSources=result.sources.filter(timewarpPlay.isSource);
 if(tribalSources.length){
  const tribalBoundary=timewarpPlay.apply(draft,tribalSources,{cards,random,triggerEntityId:result.triggerEntityId});
  if(tribalBoundary?.status==='random-branch')return tribalBoundary;
  if(tribalBoundary){result.status='observation_boundary';result.reasons.push(tribalBoundary);
   draft.flags={...draft.flags,playedCardGrowthObservationRequired:{reasons:[...result.reasons]}};}
 }
 const handBoundary=playedHandGrowth.apply(draft,result.sources.filter(p=>p.family==='played-leftmost-hand'),
  {cards,random,skipNative:skipDragon,triggerEntityId:result.triggerEntityId});
 if(handBoundary?.status==='random-branch')return handBoundary;
 if(handBoundary){result.status='observation_boundary';result.reasons.push(handBoundary);draft.flags={...draft.flags,playedCardGrowthObservationRequired:{reasons:[...result.reasons]}};}
 const statSources=nativeStatSources(result).filter(p=>p.family!=='played-leftmost-hand');
 if(!statSources.every(p=>draft.board.some(e=>idOf(e)===p.entityId&&e.cardId===p.cardId
  &&e.tags?.CONTROLLER===p.controller&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
  &&(p.family==='deryl-entry'?!e.tags.DORMANT:active(e))
  &&integer(e.tags.ATK)&&integer(e.tags.ATK+p.amount)
  &&integer(e.tags.HEALTH)&&e.tags.HEALTH>0&&integer(e.tags.HEALTH+(p.healthAmount??0))
  // Primary assignment has already run; the play trigger grows that current body.
  &&(p.damage!=null?integer(_reqMinionCopy().currentDamage(e))&&_reqMinionCopy().currentDamage(e)<e.tags.HEALTH:e.tags.DAMAGE===0||['card-played-gift','deryl-entry'].includes(p.family)&&e.tags.DAMAGE==null
    ||p.family==='intrinsic-play-growth'&&require('../data/live-card-state').projectCardState(e).current.damage===0)
  &&(['card-played-gift','deryl-entry'].includes(p.family)||(p.family==='intrinsic-play-growth'
    ?intrinsicParametersMatch(e,p)
    :(p.healthOnly||e.tags.TAG_SCRIPT_DATA_NUM_1===p.amount)&&(p.healthAmount==null||e.tags.TAG_SCRIPT_DATA_NUM_2===p.healthAmount))))))return false;
 if(!_reqEndTurnTrinket().applyGoldenPlay(draft,result.sources.filter(p=>p.family==='golden-play-trinket')))return false;
 const dragonSources=result.sources.filter(p=>p.family==='played-dragon-growth'),
  legacyStatOnly=!dragonSources.length&&statSources.length>0&&statSources.every(p=>!p.family)
   &&(!_reqSpellRuntimeContext().stamp(draft)||!require('../engine/adapters/engine-retention-stats-adapter').supportsRecruit(require('./sdk-end-turn').sdk(cards).engine,cards));
 if(legacyStatOnly){
  for(const p of statSources){
   draft.board=draft.board.map(e=>idOf(e)!==p.entityId?e:{...e,tags:{...e.tags,ATK:e.tags.ATK+p.amount,HEALTH:e.tags.HEALTH+(p.healthAmount??0)}});
   draft.transitionEvents=[...(draft.transitionEvents||[]),{sourceId:String(p.entityId),targetId:String(p.entityId),
    effectId:'physical-card-play-native-growth:'+result.triggerEntityId,phase:'recruit',lifetime:'permanent',
    attack:p.amount,health:p.healthAmount??0,uncertainty:'deterministic'}];
  }
  return true;
 }
 const dragon=_reqPlayedDragonGrowth().apply(draft,dragonSources,{cards,random,skip:skipDragon,selfSources:statSources,triggerEntityId:result.triggerEntityId});
 if(dragon.status==='random-branch')return dragon;
 if(dragon.status!=='modeled'){result.status='observation_boundary';result.reasons.push(dragon.reason);draft.flags={...draft.flags,playedCardGrowthObservationRequired:{reasons:[...result.reasons]}};}
 return true;
}
function verifyPlayedCardGrowth(action,before,after){
 const sources=action.playedCardGrowthExpected?.sources;
 if(action.kind!=='play'||!Array.isArray(sources)||!sources.length
  ||new Set(sources.map(p=>JSON.stringify([p.entityId,p.family]))).size!==sources.length)return 'unobserved';
 if(!timewarpPlay.verify(sources.filter(timewarpPlay.isSource),action,before,after))return 'unobserved';
 if(!playedHandGrowth.verify(sources.filter(p=>p.family==='played-leftmost-hand'),action,before,after))return 'unobserved';
 if((action.playedCardStatsExpected||sources.some(p=>p.family==='played-dragon-growth'))&&!_reqPlayedDragonGrowth().verify(action,before,after))return 'unobserved';
 return sources.every(p=>{
  const completeTransitionVerified=action.playedCardStatsExpected?.scope==='represented-full-transition'
   &&action.playedCardStatsExpected.nativeSources?.some(s=>s.family===p.family&&s.entityId===p.entityId&&s.cardId===p.cardId);
  if(require('./season15/painter-growth').isSource(p))return _reqSpellRuntimeContext().season15Painter().verify(p,action,before,after);
  if(timewarpPlay.isSource(p))return true;
  if(_reqElementalTurnProgress().isSource(p))return _reqElementalTurnProgress().verify(p,before,after);
  if(['played-leftmost-hand','played-dragon-growth'].includes(p.family))return true;
  if(_reqPlayedMinionResource().isSource(p))return _reqPlayedMinionResource().verify(p,
   before?.playedCardGrowthSources?.find(e=>e?.id===p.entityId),after?.playedCardGrowthSources?.find(e=>e?.id===p.entityId),action,{before,after});
  if(p.family==='golden-play-trinket'){
   const a=before?.playedCardGrowthSources?.find(e=>e?.id===p.entityId),b=after?.playedCardGrowthSources?.find(e=>e?.id===p.entityId);
   return a&&b&&[a,b].every(e=>e.cardId===p.cardId&&e.controller===p.controller&&e.zone==='PLAY'&&e.cardType==='BATTLEGROUND_TRINKET')
    &&[1,2].every(n=>a.scriptData?.['TAG_SCRIPT_DATA_NUM_'+n]===p.before[n-1]
      &&b.scriptData?.['TAG_SCRIPT_DATA_NUM_'+n]===p.after[n-1]);
  }
  if(p.family==='card-played-gift'){
   if(!require('./card-played-gift').verify(p,before,after,{completeTransitionVerified}))return false;
   if(completeTransitionVerified)return true;
   // The physical card-play gift and its spell cast are different triggers.
   // When both buff this carrier, one observed increment cannot prove both.
   const cast=action.guideSpellExpected?.recipients?.find(r=>r.zone==='board'&&r.entityId===p.entityId);
   if(!cast)return true;
   const a=before.cardPlayedGiftProof.find(e=>e?.entityId===p.entityId),b=after.cardPlayedGiftProof.find(e=>e?.entityId===p.entityId);
   return [cast.before?.attack,cast.before?.health,cast.attack,cast.health].every(integer)
    &&cast.before.attack===a.attack&&cast.before.health===a.health
    &&b.attack>=a.attack+cast.attack+p.amount&&b.health>=a.health+cast.health+p.healthAmount;
  }
  if(p.family==='deryl-entry')return require('./deryl-entry-growth').verify(p,before,after);
  if(p.family==='intrinsic-play-growth'){
   const a=before?.playedIntrinsicGrowthProof?.find(s=>s?.entityId===p.entityId),b=after?.playedIntrinsicGrowthProof?.find(s=>s?.entityId===p.entityId);
   return a&&b&&[a,b].every(s=>s.cardId===p.cardId&&s.controller===p.controller&&s.amount===p.amount
    &&s.healthAmount===p.healthAmount&&s.selector.index===p.selector.index&&s.selector.builderType===28)
    &&a.attack===p.attack&&a.health===p.health&&a.damage===(p.damage??0)
    &&(completeTransitionVerified||b.damage===(p.damage??0)&&b.attack>=a.attack+p.amount&&b.health>=a.health+p.healthAmount);
  }
  const a=before?.playedCardGrowthSources?.find(e=>e?.id===p.entityId),b=after?.playedCardGrowthSources?.find(e=>e?.id===p.entityId);
  return IDS.has(p.cardId)&&Number.isSafeInteger(p.entityId)&&p.entityId>0&&Number.isSafeInteger(p.controller)&&p.controller>0
   &&integer(p.attack)&&integer(p.health)&&p.health>0&&integer(p.amount)&&integer(p.healthAmount??0)&&p.amount+(p.healthAmount??0)>0&&integer(p.attack+p.amount)&&integer(p.health+(p.healthAmount??0))
   &&a&&b&&a.cardId===p.cardId&&b.cardId===a.cardId&&a.controller===p.controller&&b.controller===a.controller
   &&a.zone==='PLAY'&&b.zone==='PLAY'&&a.cardType==='MINION'&&b.cardType===a.cardType&&!a.silenced&&!b.silenced&&!a.dormant&&!b.dormant
   &&[a,b].every(s=>p.ruleText?plain(s.cardText)===p.ruleText:s.cardText==null||plain(s.cardText)===plain(LEGACY_RULE))
   &&a.damage===(p.damage??0)&&a.attack===p.attack&&a.health===p.health&&integer(b.attack)&&integer(b.health)
   &&(completeTransitionVerified||b.damage===(p.damage??0)&&b.attack>=p.attack+p.amount&&b.health>=p.health+(p.healthAmount??0))
   &&(p.healthOnly||a.scriptData.TAG_SCRIPT_DATA_NUM_1===p.amount&&b.scriptData.TAG_SCRIPT_DATA_NUM_1===p.amount)
   &&(p.healthAmount==null||a.scriptData.TAG_SCRIPT_DATA_NUM_2===p.healthAmount&&b.scriptData.TAG_SCRIPT_DATA_NUM_2===p.healthAmount);
 })?'confirmed':'unobserved';
}
const playedHandGrowth = (() => {
// SDK773 has no BG30_MagicItem_914 hook. Reuse its existing recruit hand-stat
// operation, once per physical minion play and after the primary hand changes.
const IDS=new Set(['BG30_MagicItem_914','BG30_MagicItem_914t']),facts=require('../data/card-catalog.json').records,current=_reqDataCurrentVisibleState(),
 integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),id=e=>e.id??e.entityId;
function inspect(ctx,played,cards){
 const none={status:'not-applicable',sources:[]};if(played?.tags?.CARDTYPE!=='MINION')return none;
 const sources=(ctx.trinkets||[]).filter(e=>IDS.has(e.cardId));if(!sources.length)return none;
 const hand=(ctx.hand||[]).filter(e=>e.tags.CARDTYPE==='MINION'&&id(e)!==id(played)).sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION);
 if(hand.some(e=>!integer(e.tags.ZONE_POSITION)||e.tags.ZONE_POSITION===0))return {status:'observation_boundary',sources:[],reason:'played-hand-growth-order-unobserved'};
 const out=[];
 for(const e of sources){
  const c=cards?.getCard?.(e.cardId,false),fixed=facts[e.cardId],pair=plain(c?.text).match(/^在你使用一张随从牌后，使你手牌中最左边的随从牌获得\+(\d+)\/\+(\d+)。$/);
  if(c?.dbfId!==fixed.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'||plain(c.text)!==plain(fixed.printed.templateText)
   ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
   ||!pair||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&plain(t)!==plain(c.text)))return {status:'observation_boundary',sources:[],reason:'played-hand-growth-source-unobserved'};
  out.push({family:'played-leftmost-hand',entityId:id(e),cardId:e.cardId,controller:ctx.playerId,attack:Number(pair[1]),health:Number(pair[2]),
   handOrder:hand.map(e=>({entityId:id(e),cardId:e.cardId,position:e.tags.ZONE_POSITION}))});
 }return {status:'known',sources:out};
}
function apply(ctx,sources,{cards,random,skipNative=false,triggerEntityId}={}){
 const hand=(ctx.hand||[]).filter(e=>e.tags.CARDTYPE==='MINION');
 if(sources.length&&hand.some(e=>!integer(e.tags.ZONE_POSITION)||e.tags.ZONE_POSITION===0))return 'played-hand-growth-post-primary-order-unobserved';
 const target=hand.sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION)[0];
 if(!target||!sources.length)return null;
 if(![target.tags.ATK,target.tags.HEALTH,target.tags.ZONE_POSITION].every(integer))return 'played-hand-growth-post-primary-target-unobserved';
 if(skipNative||!cards){
  const attack=sources.reduce((n,p)=>n+p.attack,0),health=sources.reduce((n,p)=>n+p.health,0);
  require('./trinket-spell-cast').applyDirectHandStats(ctx,[id(target)],{attack,health});
  ctx.transitionEvents=[...ctx.transitionEvents||[],{sourceId:sources.map(p=>p.entityId).join(','),targetId:String(id(target)),
   effectId:'physical-minion-play-leftmost-hand:'+triggerEntityId,phase:'recruit',lifetime:'permanent',attack,health,benefit:attack+health,uncertainty:'deterministic'}];
  return 'played-hand-growth-native-callbacks-require-observation';
 }
 const sdk=require('./sdk-end-turn'),unpriced=[];
 try{for(const p of sources){
  const source=(ctx.trinkets||[]).find(e=>id(e)===p.entityId&&e.cardId===p.cardId);
  if(!source)return 'played-hand-growth-current-source-unobserved';
  const result=sdk.project(ctx,source,{cards,random,projectedOrder:true,
   primaryStatSequence:[{targetId:id(target),targetZone:'HAND',attack:p.attack,health:p.health}]});
  if(result.status==='random-branch')return result;
  if(result.status!=='modeled')return result.reason||result.reasons?.join(';')||'played-hand-growth-native-grant-unmodeled';
  ctx.transitionEvents=[...ctx.transitionEvents||[],...(result.events||[]).map(e=>({...e,
   sourceId:String(p.entityId),targetId:String(e.targetId),effectId:'physical-minion-play-leftmost-hand:'+triggerEntityId,
   phase:'recruit',lifetime:e.lifetime??'permanent',uncertainty:'deterministic'}))];
  unpriced.push(...result.unpriced||[]);
 }return unpriced.length?unpriced.join(';'):null;
 }catch(error){if(!error.sdkBoundary)throw error;
  return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}:error.message;
 }
}
function verify(sources,action,before,after){
 if(!sources.length)return true;
 if(sources.some(p=>!IDS.has(p.cardId)||[before,after].some(s=>!s.playedCardGrowthSources?.some(e=>e?.id===p.entityId&&e.cardId===p.cardId&&e.controller===p.controller&&e.zone==='PLAY'&&e.cardType==='BATTLEGROUND_TRINKET'))))return false;
 const hand=(after.playedHandGrowthTargets||[]).sort((a,b)=>a.position-b.position),target=hand[0];
 if(!target)return true;
 if(!hand.every(e=>integer(e.position)&&e.position>0))return false;
 const old=before.playedHandGrowthTargets?.find(e=>e.id===target.id&&e.cardId===target.cardId);
 if(!old){action.playedHandGrowthReceipt={status:'primary-play-confirmed; new-hand-target-growth-unattributed',targetId:target.id,trainingLabel:false};return true;}
 const other=action.tribalBattlecryExpected?.recipients?.find(r=>r.entityId===target.id&&r.zone==='HAND'),
  attack=sources.reduce((n,p)=>n+p.attack,0)+(other?.attack??0),health=sources.reduce((n,p)=>n+p.health,0)+(other?.health??0);
 return [old.attack,old.health,target.attack,target.health].every(integer)&&target.attack>=old.attack+attack&&target.health>=old.health+health;
}
return { inspect, apply, verify };
})();
module.exports={inspectPlayedCardGrowth,bindPlayedCardGrowthAction,applyPlayedCardGrowth,verifyPlayedCardGrowth,intrinsicStatBoundary,inspectIntrinsic,captureIntrinsic,validateIntrinsic,validateGoldenPlay,nativeStatSources,playedHandGrowth};
