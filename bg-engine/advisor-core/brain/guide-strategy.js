'use strict';

// Route knowledge admits comparisons, not commands or unobserved stat gains.
// Effects, affordability, capacity and the legal first action remain owned by
// the existing candidate/transition/planner/executor pipeline.
const catalog=require('../data/local-battleground-guides.json');
const {seasonCardData}=require('../data/season-card-data');
const {planningGuides,guideSource}=require('./season15/guide-migration');
let _bv,_grt,_sts,_cer,_deity,_lbk;
const bvMod=()=>_bv??(_bv=require('./board-value'));
const grtMod=()=>_grt??(_grt=require('../data/guide-rule-text'));
const stsMod=()=>_sts??(_sts=require('./spell-trigger-source'));
const cerMod=()=>_cer??(_cer=require('../data/current-effective-races'));
const deityMod=()=>_deity??(_deity=require('./deity-state'));
const lbkMod=()=>_lbk??(_lbk=require('./local-box-knowledge'));
const id=e=>e?.id??e?.entityId;
const base=cardId=>catalog.aliases[cardId]||cardId?.replace(/_G$/,'');
const cardFor=(ctx,cardId)=>bvMod().cardFor(cardId,ctx)||ctx.cardFor?.(cardId)||null;
const {active}=require('../data/observed-values');
const {normTribe}=require('../data/current-static-races');
const {keysForBuild,SEASON15_BUILD}=require('../data/current-bonus-keywords');
const {read:activity}=require('../data/current-activity');
const {isExcludedVariant}=require('../actions');
const {INVOCATIONS,inspectPrimarySpell}=require('./tavern-spell-primary');
const races=(ctx,e)=>cardFor(ctx,e.cardId)?.races||[];
const tribe=(ctx,e,race)=>races(ctx,e).some(r=>normTribe(r)===race||r==='ALL');
const isMinion=(ctx,e)=>e.tags?.CARDTYPE==='MINION'||cardFor(ctx,e.cardId)?.type==='Minion';
const owned=(ctx)=>[...(ctx.board||[]),...(ctx.hand||[])];
const axisFor=role=>['supply','discard'].includes(role)?'resourceSources':role==='payoff'?'payoff':'keyCards';
const currentKeywords=ctx=>ctx.mode==='solo'&&(ctx.game?.clientBuild??ctx.clientBuild)===SEASON15_BUILD;
const observedActive=unit=>activity(unit,'SILENCED').value===false&&activity(unit,'DORMANT').value===false;
const keywordRoster=board=>require('./tribal-battlecry').bonusKeywordRoster(board,{clientBuild:SEASON15_BUILD});
const friendly=ctx=>(ctx.board??[]).filter(unit=>unit.tags?.CONTROLLER===ctx.playerId);
const keywordEngine=(board,cardId)=>board.some(unit=>base(unit.cardId)===cardId&&observedActive(unit));
const knownGems=ctx=>Number.isSafeInteger(ctx.bloodGemStats?.attack)&&Number.isSafeInteger(ctx.bloodGemStats?.health);

function waveGrowth(ctx,lookup){
 const board=friendly(ctx);
 if(!currentKeywords(ctx)||!keywordEngine(board,'BG37_883'))return null;
 const ally=board.some(unit=>base(unit.cardId)!=='BG37_883'&&cerMod().read(unit,ctx,lookup)?.races.some(r=>r==='ELEMENTAL'||r==='ALL'));
 return ally?keywordRoster(board):null;
}

function newInvocationTargets(ctx,spell,targets,lookup){
 if(!currentKeywords(ctx)||!INVOCATIONS[spell.cardId]||spell.tags?.LITERALLY_UNPLAYABLE)return [];
 const {effectProfile,withObservedBuffAmounts}=require('../data/effects');
 const {effect}=withObservedBuffAmounts(effectProfile(spell.cardId),spell);
 if(inspectPrimarySpell(ctx,effect,spell,lookup).status!=='bound')return [];
 const {conditionalPrimary}=require('../data/current-spellcraft');
 return friendly(ctx).filter(unit=>targets.includes(id(unit))&&observedActive(unit)).filter(unit=>{
  const proof=conditionalPrimary(ctx,effect,spell,unit,lookup);
  return proof.eligible===true&&proof.keywordBefore===false;
 }).map(id);
}

function offeredTargets(action){
 return (action.targets?.length?action.targets:[action.target])
  .filter(target=>target!=null&&!isExcludedVariant({...action,target},action));
}

function discardBindings(ctx, sourceIds, targetIds) {
 const {activationProfile,activationRuntime}=require('../data/activated-effects');
 const {isDiscardKind}=require('./resource-growth');
 return (ctx.legal??[]).flatMap(action=>{
  if(action.kind!=='activate')return [];
  const source=(ctx.board??[]).find(unit=>id(unit)===action.entityId&&sourceIds.includes(base(unit.cardId))
   &&(!action.cardId||action.cardId===unit.cardId)&&observedActive(unit));
  const profile=activationProfile(source?.cardId),runtime=activationRuntime(source,profile);
  if(!profile?.executionReady||profile.targetZone!=='HAND'||!isDiscardKind(profile.kind)
    ||source.tags?.EXHAUSTED===1||!Number.isSafeInteger(runtime?.cost)||!(ctx.gold>=runtime.cost))return [];
  const targetEntityIds=offeredTargets(action).filter(target=>targetIds.has(target));
  return targetEntityIds.length?[{kind:'activate',sourceEntityId:action.entityId,targetEntityIds}]:[];
 });
}

function discardResources(route,ctx,hand){
 const targetIds=new Set(hand.filter(e=>!isProtectedCarrier(e,ctx)&&!cardFor(ctx,e.cardId)?.mechanics?.includes('BACON_OLD_GOD')).map(id));
 const linkedSources=route.loop.linkedDiscardSources??[];
 const sourceIds=route.coreGroups.filter(g=>g.role==='discard'||g.role==='supply').flatMap(g=>g.cardIds);
 const bindings=discardBindings(ctx,sourceIds,targetIds);
 if(linkedSources.length&&(ctx.wanderingSpellGroups??[]).length){
  const linked=require('./wandering-spell-link');
  for(const spell of hand){
   if(!(ctx.legal??[]).some(a=>a.kind==='play'&&a.entityId===id(spell)&&(!a.cardId||a.cardId===spell.cardId)))continue;
   const proof=linked.link(ctx,spell);
   if(proof?.status!=='bound'||!linkedSources.includes(base(proof.sourceCardId)))continue;
   const targets=linked.discardMembers(proof);
   if(targets.length&&targets.every(target=>targetIds.has(target.entityId)))bindings.push({kind:'play',sourceEntityId:id(spell),
    producerCardId:base(proof.sourceCardId),targetEntityIds:targets.map(target=>target.entityId)});
  }
 }
 return {resource:'discard-fodder',ready:bindings.length>0,amount:bindings.length,
  entityIds:[...new Set(bindings.map(binding=>binding.sourceEntityId))],discardBindings:bindings,
  unknown:['future-discard-resources-or-random-arrivals']};
}

function invocationBindings(ctx,lookup,existingKeywords=[]){
 return (ctx.hand??[]).flatMap(spell=>{
  const rule=INVOCATIONS[spell.cardId];
  if(!rule||existingKeywords.includes(rule.keyword))return [];
  const targets=(ctx.legal??[]).filter(action=>action.kind==='play'&&action.entityId===id(spell)
   &&(!action.cardId||action.cardId===spell.cardId)).flatMap(offeredTargets);
  if(!targets.length)return [];
  const targetEntityIds=newInvocationTargets(ctx,spell,targets,lookup);
  return targetEntityIds.length?[{sourceEntityId:id(spell),targetEntityIds,keyword:rule.keyword}]:[];
 });
}

function preferredInvocationTargets(ctx,spell,targets,lookup){
 const rule=INVOCATIONS[spell.cardId];
 if(!rule||!currentKeywords(ctx))return [];
 const board=friendly(ctx),keywords=waveGrowth(ctx,lookup);
 if(!(keywords&&!keywords.includes(rule.keyword))&&!(knownGems(ctx)&&keywordEngine(board,'BG37_034'))
   &&!keywordEngine(board,'BG37_887')&&!keywordEngine(board,'BG37_888'))return [];
 return newInvocationTargets(ctx,spell,targets,lookup);
}

function ruleMatches(entity,ctx){
 const text=grtMod(),card=cardFor(ctx,entity.cardId);
 const season=ctx.mode!=='duos'&&seasonCardData(ctx.clientBuild??ctx.game?.clientBuild);
 if(season){
  const definition=season.card(entity.cardId),template=definition?.text;
  if(!definition||card?.id!==definition.id||card?.dbfId!==definition.dbfId||card?.text!==template)return false;
  const variants=template?.split('@').flatMap(t=>text.exactVariants(t,entity.tags))??[];
  return [entity.cardText,entity.tags?.CARDTEXT].every(t=>t==null||t===template||variants.includes(t));
 }
 return text.definitionMatches(entity.cardId,card)
  &&text.currentMatches(entity.cardId,entity.tags?.CARDTEXT,entity.tags)
  &&text.currentMatches(entity.cardId,entity.cardText,entity.tags);
}
function liveResourceState(route,ctx,inputs,definitionMatches){
 const kind=route.loop.resource,lookup=cid=>cardFor(ctx,cid),specific=role=>route.coreGroups.filter(g=>g.role===role).flatMap(g=>g.cardIds);
 const direct=rows=>{
  const entityIds=[...new Set(rows.map(row=>row.entityId))];
  return {ready:entityIds.length>0,amount:entityIds.length,entityIds,inputs:rows,resource:kind,unknown:['actual-action-and-payout-unobserved']};
 };
 const play=(test,options)=>direct(inputs.playable(test,options));
 const spell=e=>['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE);
 const death=e=>e.tags.DEATHRATTLE===1||lookup(e.cardId)?.mechanics?.includes('DEATHRATTLE');
 const combat=rows=>({...direct([]),ready:rows.length>0,amount:rows.length,entityIds:rows.map(id),unknown:['combat-trigger-order-and-survival-unobserved']});
 if(kind==='battlecry')return play(e=>(route.id!=='guide-murloc-keywords'||specific('growth').includes(base(e.cardId)))
  &&(e.tags.BATTLECRY===1||lookup(e.cardId)?.mechanics?.includes('BATTLECRY')),{minion:true});
 if(kind==='elemental-play')return play(e=>inputs.ofRace(e,'ELEMENTAL'),{minion:true});
 if(kind==='mech-play')return direct([...inputs.playable(e=>inputs.ofRace(e,'MECH'),{minion:true}),...inputs.magnetic()]);
 if(kind==='magnetic')return direct(inputs.magnetic());
 if(kind==='choose-one')return play(e=>!!require('../data/choice-capability').getChooseOneSpec(e.cardId,route.clientBuild),{minion:true});
 if(kind==='blood-gem')return play(e=>spell(e)&&require('../data/blood-gem-family').isGem(e.cardId));
 if(['tavern-spell','held-tavern-spell','blood-gem-or-tavern-spell','hand-acquisition-or-spell'].includes(kind)){
  const directSpells=inputs.playable(e=>spell(e)&&(stsMod().spellTriggerSource(e,lookup)==='tavern'
   ||kind==='blood-gem-or-tavern-spell'&&require('../data/blood-gem-family').isGem(e.cardId)));
  return direct(kind==='hand-acquisition-or-spell'&&inputs.board.some(e=>specific('growth').includes(base(e.cardId)))
   ?directSpells.concat(inputs.purchases().filter(row=>row.quote.allowed)
   .map(({action})=>({kind:'buy',entityId:action.entityId,cardId:action.cardId}))):directSpells);
 }
 if(kind==='gold-spent'){
  const {hasPaidTrigger}=require('./season15/ordinary-spend-effects'),captains=inputs.board.filter(e=>specific('growth').includes(base(e.cardId)));
  return direct(captains.length?inputs.paid().filter(row=>hasPaidTrigger({...ctx,board:captains},row.gold,lookup)):[]);
 }
 if(kind==='demon-play-or-refresh')return direct([...inputs.demons(),...inputs.lifeRefresh()]);
 if(kind==='chest-or-discover'){
  const chest=require('./spend-chest'),opensChest=inputs.playable(e=>chest.BATTLECRIES.has(e.cardId)
   &&chest.inspectBattlecry(ctx,e,lookup)!==null,{minion:true});
  const spend=inputs.board.some(e=>chest.IDS.has(e.cardId))
   ?inputs.paid().filter(row=>chest.inspect(ctx,row.gold,lookup).sources.some(source=>source.triggers>0)):[];
  const discover=inputs.playable(e=>spell(e)&&/^发现/.test(String(lookup(e.cardId)?.text||'').replace(/<[^>]*>/g,'').trim()));
  const aboard=inputs.board.filter(e=>['BG36_521','BG37_Giant_230'].includes(base(e.cardId))&&death(e)&&definitionMatches(e));
  const result=direct([...opensChest,...spend,...discover]);
  if(!aboard.length)return result;
  const combatSourceEntityIds=aboard.map(id),entityIds=[...new Set([...result.entityIds,...combatSourceEntityIds])];
  return {...result,ready:true,amount:entityIds.length,entityIds,combatSourceEntityIds};
 }
 if(kind==='combat-attack'||kind==='rally-or-deathrattle'||kind==='summon-beast'){
  const growth=specific('growth'),local=inputs.board.filter(definitionMatches);
  if(route.id==='guide-beast-lobster')return combat(local.filter(death));
  if(route.id==='guide-dragon-rally'||route.id==='guide-beast-goldrinn'||route.id==='guide-aberration-deathrattle')
   return combat(local.filter(e=>growth.includes(base(e.cardId))&&death(e)));
  const {catalog}=seasonCardData(route.clientBuild),{minionNativeTriggerRule}=require('../data/minion-native-trigger-rules');
  return combat(local.filter(e=>{
   const record=catalog.records[e.cardId],native=record&&minionNativeTriggerRule(record.printed,record.identity);
   return native?.effects.some(effect=>effect.operation==='summon'&&effect.trigger!=='battlecry'
    &&effect.trigger!=='owner-turn-end'&&tribe(ctx,effect,'BEAST'))===true;
  }));
 }
 return null;
}
function resourceState(route,ctx,inputs,definitionMatches){
 const live=inputs&&liveResourceState(route,ctx,inputs,definitionMatches);
 if(live)return live;
 const hand=ctx.hand||[],board=ctx.board||[],playable=hand.filter(e=>!e.tags?.LITERALLY_UNPLAYABLE);
 const minions=playable.filter(e=>isMinion(ctx,e));
 const spells=playable.filter(e=>!isMinion(ctx,e)&&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags?.CARDTYPE));
 const spellSource=e=>stsMod().spellTriggerSource(e,cid=>cardFor(ctx,cid));
 const kind=route.loop.resource;
 if(kind==='elemental-invocation'){
  const lookup=cid=>cardFor(ctx,cid),existingKeywords=waveGrowth(ctx,lookup);
  const targetBindings=existingKeywords===null?[]:invocationBindings(ctx,lookup,existingKeywords);
  return {ready:existingKeywords!==null,amount:targetBindings.length,entityIds:targetBindings.map(b=>b.sourceEntityId),
   targetBindings,existingKeywords,unknown:['future-invocation-supply-and-retention'],resource:kind};
 }
 if(kind==='discard-fodder'&&route.clientBuild)return discardResources(route,ctx,hand);
 let sources=[],targetBindings=[];
 if(kind==='battlecry')sources=minions.filter(e=>e.tags?.BATTLECRY===1||cardFor(ctx,e.cardId)?.mechanics?.includes('BATTLECRY'));
 else if(kind==='murloc-play'){
  const fuels=minions.filter(e=>!route.coreGroups.some(g=>g.zone==='HAND'&&g.cardIds.includes(base(e.cardId))));
  if(!route.clientBuild)sources=fuels.filter(e=>tribe(ctx,e,'MURLOC'));
  else {
   const lookup=c=>cardFor(ctx,c),played=require('./played-resource-growth');
   const carrier=hand.some(e=>played.heldMurlocSource(ctx,e,lookup));
   if(carrier)sources=fuels.filter(e=>(ctx.legal??[]).some(a=>a.kind==='play'&&!a.magneticOnly&&a.entityId===id(e)
      &&(!a.cardId||a.cardId===e.cardId))&&played.typeBinding(ctx,e,lookup)?.races.some(r=>r==='MURLOC'||r==='ALL'));
  }
 }
 else if(kind==='elemental-play')sources=minions.filter(e=>tribe(ctx,e,'ELEMENTAL'));
 else if(kind==='mech-play')sources=minions.filter(e=>tribe(ctx,e,'MECH'));
 else if(kind==='choose-one')sources=playable.filter(e=>cardFor(ctx,e.cardId)?.mechanics?.includes('CHOOSE_ONE')
  ||cardFor(ctx,e.cardId)?.tags?.CHOOSE_ONE===1);
 else if(kind==='blood-gem')sources=spells.filter(e=>e.cardId==='BG20_GEM');
 else if(kind==='tavern-spell'||kind==='held-tavern-spell')sources=spells.filter(e=>spellSource(e)==='tavern');
 else if(kind==='targeted-spell'||kind==='targeted-spell-or-self-damage'){
  const growthIds=route.coreGroups.filter(g=>g.role==='growth').flatMap(g=>g.cardIds);
  const triggers=e=>{
   if(!e||!active(e)||e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION')return false;
   if(['spell-on-mech','buff-mech-then-magnetize'].includes(route.loop.trigger)){
    const current=cerMod().read(e,ctx,cid=>cardFor(ctx,cid));
    return current?.races.some(r=>r==='MECH'||r==='ALL')===true;
   }
   // The other targeted tutorials refer to a spell ON the growth source,
   // not any targeted spell on any friendly minion. This admits a comparison,
   // while its effect model still owns all forecasts and input authority.
   if(!growthIds.includes(base(e.cardId)))return false;
   if(route.loop.trigger==='beast-layer-on-self-cast')return !!require('./native-recruit-cast').inspect(ctx,e,cid=>cardFor(ctx,cid));
   if(route.loop.repeatable===false)return require('./season15/targeted-gem-mission').capture(e)?.remaining>0;
   return true;
  };
  sources=spells.filter(e=>{
   if(spellSource(e)==='unknown')return false;
   const offered=(ctx.legal||[]).filter(a=>a.kind==='play'&&a.entityId===id(e)&&(!a.cardId||a.cardId===e.cardId));
   const targets=[...new Set(offered.flatMap(offeredTargets))]
    .filter(target=>board.some(row=>id(row)===target&&triggers(row)));
   if(!targets.length)return false;
   targetBindings.push({sourceEntityId:id(e),targetEntityIds:targets});return true;
  });
  if(kind==='targeted-spell-or-self-damage'&&!route.clientBuild)sources.push(...minions.filter(e=>tribe(ctx,e,'DEMON')));
 }
 else if(kind==='magnetic')sources=minions.filter(e=>e.tags?.MAGNETIC===1||e.tags?.MODULAR===1
  ||cardFor(ctx,e.cardId)?.mechanics?.includes('MAGNETIC')||cardFor(ctx,e.cardId)?.tags?.MODULAR===1);
 else if(kind==='reborn-or-venom')sources=board.filter(e=>active(e)&&(e.tags?.REBORN===1||e.tags?.VENOMOUS===1));
 else if(kind==='blood-gem-or-tavern-spell')sources=spells.filter(e=>e.cardId==='BG20_GEM'||spellSource(e)==='tavern');
 else if(kind==='hand-acquisition-or-spell')sources=[...spells,...(ctx.shop||[]).filter(e=>
  Number.isFinite(ctx.buyCost)&&ctx.gold>=ctx.buyCost&&(ctx.handMax==null||hand.length<ctx.handMax)
  &&(!ctx.legal||(ctx.legal||[]).some(a=>a.kind==='buy'&&a.entityId===id(e))))];
 else if(kind==='discard-fodder')sources=hand.filter(e=>!isProtectedCarrier(e,ctx)&&!cardFor(ctx,e.cardId)?.mechanics?.includes('BACON_OLD_GOD'));
 else if(kind==='activation')sources=board.filter(e=>active(e)&&route.coreGroups.some(g=>g.cardIds.includes(base(e.cardId)))
  &&(ctx.legal||[]).some(a=>a.kind==='activate'&&a.entityId===id(e)));
 else if(kind==='sacrifice')sources=board.filter(e=>active(e)&&['BG36_511','BG36_511_G'].includes(e.cardId)
  &&(ctx.legal||[]).some(a=>a.kind==='activate'&&a.entityId===id(e)
    &&(a.targets||[]).some(t=>t!==id(e)&&board.some(b=>id(b)===t))));
 else if(kind==='purchase'||kind==='gold-spent')sources=(ctx.shop||[]).filter(e=>Number.isFinite(ctx.gold)&&Number.isFinite(ctx.buyCost)
  &&ctx.gold>=ctx.buyCost&&(!route.clientBuild||!ctx.legal||ctx.legal.some(a=>a.kind==='buy'&&a.entityId===id(e))));
 else if(kind==='demon-play-or-refresh')sources=minions.filter(e=>tribe(ctx,e,'DEMON'));
 else if(kind==='self-damage')sources=minions.filter(e=>tribe(ctx,e,'DEMON'));
 else if(kind==='end-turn-magnetic')sources=board.filter(e=>base(e.cardId)==='BG36_366'&&active(e));
 else if(kind==='summon-beast'&&route.clientBuild){
  const {catalog}=seasonCardData(route.clientBuild);
  const {minionNativeTriggerRule}=require('../data/minion-native-trigger-rules');
  sources=board.filter(e=>{
   const record=catalog.records[e.cardId];
   if(!record||!active(e)||!ruleMatches(e,ctx))return false;
   const native=minionNativeTriggerRule(record.printed,record.identity);
   return native?.effects.some(effect=>effect.operation==='summon'&&effect.trigger!=='battlecry'
    &&effect.trigger!=='owner-turn-end'&&tribe(ctx,effect,'BEAST'))===true;
  });
 }
 else if(/combat|rally|summon|reborn/.test(kind))sources=board.filter(e=>active(e)&&tribe(ctx,e,route.race));
 return {ready:sources.length>0,amount:sources.length,entityIds:sources.map(id),
  ...(kind.startsWith('targeted-spell')?{targetBindings}:{}),
  unknown:['generated-card-or-combat-outcome-not-credited'],resource:kind};
}
function isProtectedCarrier(entity,ctx){
 return (ctx.board||[]).some(e=>active(e)&&['BG26_354','BG27_556'].includes(base(e.cardId)))
  &&entity.tags?.ZONE==='HAND'&&tribe(ctx,entity,'MURLOC');
}
function payoffReady(route,ctx){
 const board=ctx.board||[],p=route.loop.payoff;
 if(p==='held-murloc'){
  if(!route.clientBuild)return (ctx.hand||[]).some(e=>tribe(ctx,e,'MURLOC'))
   &&board.some(e=>active(e)&&['BG26_354','BG27_556'].includes(base(e.cardId)));
  const lookup=c=>cardFor(ctx,c),{shouldPreserveInHand}=require('../data/card-behaviors');
  return (ctx.hand||[]).some(e=>require('./played-resource-growth').heldMurlocSource(ctx,e,lookup)
   &&shouldPreserveInHand(e.cardId,board,lookup));
 }
 if(p==='other-dragon'||p==='other-quilboar'||p==='other-murloc'||p==='other-pirate'){
  const keys=route.coreGroups.filter(g=>g.role==='growth').flatMap(g=>g.cardIds);
  return board.some(e=>active(e)&&!keys.includes(base(e.cardId))&&tribe(ctx,e,route.race));
 }
 if(p==='multiple-beasts')return board.filter(e=>active(e)&&cerMod().read(e,ctx,cid=>cardFor(ctx,cid))
  ?.races.some(r=>r==='BEAST'||r==='ALL')).length>=2;
 if(p==='magnetic-host'||p==='magnetized-board')return board.some(e=>active(e)&&tribe(ctx,e,'MECH'));
 if(p==='elemental-shop')return (ctx.shop||[]).some(e=>isMinion(ctx,e)&&tribe(ctx,e,'ELEMENTAL'));
 if(p==='adjacent-board')return board.length>=2;
 if(p==='deity'||p==='deity-resurrection')return deityMod().deityReady(ctx.deity);
 if(p==='poet-adjacent-dragon'&&route.clientBuild)return board.some((entity,index)=>active(entity)
  &&(base(entity.cardId)==='BG34_Giant_314'&&board.some(e=>e!==entity&&active(e)&&tribe(ctx,e,'DRAGON'))
   ||base(entity.cardId)==='BG29_813'&&[board[index-1],board[index+1]]
     .some(e=>e&&active(e)&&tribe(ctx,e,'DRAGON'))));
 if(p==='highest-health-shop'||p==='consume-shop'||p==='shop-to-board')return (ctx.shop||[]).some(e=>isMinion(ctx,e));
 return board.some(e=>active(e)&&(route.race==='ALL'||tribe(ctx,e,route.race)));
}

function confirmedGuideGrowth(ctx){
 const gains=new Map();
 if(!ctx.gameId||!Number.isInteger(ctx.round))return gains;
 for(const receipt of ctx.brain?.growthLoopObservations??[]){
  if(receipt.gameId===ctx.gameId&&receipt.playerId===ctx.playerId
    &&receipt.round>=ctx.round-2&&receipt.round<=ctx.round&&receipt.status==='observed'&&receipt.coverage==='complete'
    &&receipt.actionAttemptId&&receipt.observedStatGain>0
    &&(!receipt.stateComparison||receipt.stateComparison.status==='predicted-axes-matched')){
   for(const routeId of receipt.guideRouteIds??[]){
    if(!gains.has(routeId))gains.set(routeId,new Map());
    gains.get(routeId).set(receipt.actionAttemptId,receipt);
   }
  }
 }
 return new Map([...gains].map(([routeId,events])=>[routeId,[...events.values()]
  .reduce((out,e)=>({gain:out.gain+e.observedStatGain,round:Math.max(out.round,e.round)}),{gain:0,round:0})]));
}

function matchesGuideResource(action,guide){
 const {resources}=guide;
 if(resources.inputs)return resources.inputs.some(input=>input.kind===action.kind&&input.entityId===action.entityId
  &&(!input.cardId||input.cardId===action.cardId)&&(!input.targetEntityIds||input.targetEntityIds.includes(action.target)));
 if(resources.discardBindings)return resources.discardBindings.some(binding=>binding.kind===action.kind
  &&binding.sourceEntityId===action.entityId&&(action.kind==='play'||binding.targetEntityIds.includes(action.target)));
 if(!resources.entityIds.includes(action.entityId)
   &&!(action.target!=null&&resources.resource==='discard-fodder'&&resources.entityIds.includes(action.target)))return false;
 if(resources.targetBindings&&!(resources.resource==='targeted-spell-or-self-damage'
   &&action.kind==='play'&&action.target==null)){
  if(!resources.targetBindings.some(binding=>binding.sourceEntityId===action.entityId
    &&binding.targetEntityIds.includes(action.target)))return false;
 }
 return ['buy','play','activate','heroPower'].includes(action.kind);
}

function quotedAssemblyCost(groups,ctx){
 const missing=groups.filter(g=>!g.ready);
 if(!missing.length)return 0;
 const quotes=(ctx.legal??[]).filter(action=>action.kind==='buy'&&!action.healthPurchase);
 const used=new Set();
 let total=0;
 for(const group of missing){
  const matches=quotes.filter(a=>!used.has(a.entityId)&&ctx.shop.some(e=>id(e)===a.entityId
    &&group.cardIds.includes(base(e.cardId))));
  const count=group.minCopies-group.owned.length;
  if(matches.length<count||!ctx.state||!ctx.brain?.buyCost)return null;
  const priced=matches.map(a=>({entityId:a.entityId,cost:ctx.brain.buyCost(ctx.state,a)}))
   .filter(a=>Number.isFinite(a.cost)&&a.cost>=0).sort((a,b)=>a.cost-b.cost).slice(0,count);
  if(priced.length<count)return null;
  for(const row of priced){used.add(row.entityId);total+=row.cost;}
 }
 return total;
}

function ordinaryGuidePool(ctx){
 if(ctx.mode==='duos'||(ctx.clientBuild??ctx.game?.clientBuild)!==SEASON15_BUILD)return null;
 const {buildPoolView,recruitPoolContext}=require('../data/pool-view');
 const view=buildPoolView({...recruitPoolContext(ctx),mode:'solo',tier:ctx.maxTavernTier??ctx.game?.maxTavernTier??6});
 return {view,tiers:new Map(view.cards.map(row=>[row.cardId,row.tier]))};
}

function assessGuideRoutes(snapshot={}, ordinaryPool=null){
 const owner=snapshot.playerId??snapshot.me?.playerId;
 const valid=(e,zone)=>Number.isSafeInteger(owner)&&e.tags?.CONTROLLER===owner&&e.tags.ZONE===zone&&isMinion(snapshot,e);
 const ctx={...snapshot,board:(snapshot.board||snapshot.me?.board||[]).filter(e=>valid(e,'PLAY')),
  hand:(snapshot.hand||snapshot.me?.hand||[]).filter(e=>Number.isSafeInteger(owner)&&e.tags?.CONTROLLER===owner&&e.tags.ZONE==='HAND'),
  shop:snapshot.shop||[]};
 const clientBuild=ctx.mode==='duos'?null:ctx.clientBuild??ctx.game?.clientBuild;
 const season=seasonCardData(clientBuild);
 const all=owned(ctx),visible=ctx.shop,knownRaces=Array.isArray(ctx.availableRaces)
  &&(!season||ctx.availableRaces.length)?new Set(ctx.availableRaces.map(normTribe)):null;
 const visibleBases=new Set([...all,...visible].map(e=>base(e.cardId)));
 const matches=new WeakMap();
 const definitionMatches=e=>{
  if(!matches.has(e))matches.set(e,ruleMatches(e,ctx));
  return matches.get(e);
 };
 const knowledge=lbkMod();
 const growth=confirmedGuideGrowth(ctx);
 const inputs=clientBuild===SEASON15_BUILD?require('./season15/guide-live-inputs').liveGuideInputs(ctx,cid=>cardFor(ctx,cid)):null;
 const {view:tavernPool,tiers:tavernTiers}=ordinaryPool??ordinaryGuidePool(ctx)??{};
 return planningGuides(knowledge.activeGuideRoutes(),clientBuild).map(route=>{
  const resources=resourceState(route,ctx,inputs,definitionMatches);
  const linkedProducers=(resources.discardBindings??[]).flatMap(binding=>binding.producerCardId?[binding.producerCardId]:[]);
  const groups=route.coreGroups.map(g=>{
   const zone=g.zone==='HAND'?ctx.hand:ctx.board;
   const matches=zone.filter(e=>active(e)&&g.cardIds.includes(base(e.cardId)));
   const linkedReady=g.role==='supply'?linkedProducers.some(cid=>g.cardIds.includes(cid)):g.role==='discard'&&linkedProducers.length>0;
   return {...g,axis:axisFor(g.role),owned:matches,ready:matches.length>=g.minCopies||linkedReady};
  });
  const mainGroups=groups.filter(g=>!['multiplier','retention','protection'].includes(g.role));
  const conflicts=all.filter(e=>groups.some(g=>g.cardIds.includes(base(e.cardId)))&&!definitionMatches(e))
   .map(e=>'guide-rule-changed:'+e.cardId);
  const essential=group=>!['multiplier','retention','protection'].includes(group.role);
  const poolConflicts=groups.filter(g=>(!route.clientBuild||essential(g))&&g.cardIds.every(cid=>
   route.clientBuild?(tavernPool?.status==='complete'?!tavernTiers.has(cid):guideSource(clientBuild,cid)!=='ordinary-tavern')
     &&!visibleBases.has(cid)&&!linkedProducers.includes(cid)
    :cardFor(ctx,cid)?.isBaconPool===false&&!all.some(e=>base(e.cardId)===cid))).map(g=>'guide-core-not-in-pool:'+g.id);
  const conditional=route.migration?.conditionalTrinkets;
  const conditionMet=!conditional||(ctx.trinkets||[]).some(e=>conditional.includes(e.cardId));
  const available=Boolean((!knownRaces||route.race==='ALL'||knownRaces.has(route.race)
    ||route.clientBuild&&route.race==='ABERRATION'&&deityMod().deityReady(ctx.deity))
   &&!poolConflicts.length&&conditionMet&&!route.migration?.successors);
  const hasEngine=mainGroups.some(g=>g.owned.length>0);
  const payoff=resources.resource==='elemental-invocation'?resources.ready:payoffReady(route,ctx);
  const keyCards=mainGroups.length?mainGroups.filter(g=>g.ready).length/mainGroups.length:0;
  const strategyScores={keyCards,resourceSources:resources.ready?1:0,payoff:payoff?1:0};
  const missingAxes=Object.keys(strategyScores).filter(k=>strategyScores[k]<1);
  const combatOnly=/combat|death|summon|rally|reborn|end-turn/.test(route.loop.trigger);
  const ready=available&&!conflicts.length&&hasEngine&&!missingAxes.length;
  const pressured=Number.isFinite(ctx.health)&&ctx.health<=10
   ||ctx.survivalRisk?.riskBand==='critical'||ctx.survivalRisk?.prioritizeCurrentCombat===true
   ||ctx.survivalRisk?.level==='critical'||ctx.survivalRisk?.blocked===true;
  const exitReasons=[...(!available?['pool-unavailable']:[]),...(conflicts.length?['rules-changed']:[]),
   ...(pressured?['survival-pressure']:[]),...(!resources.ready?['resource-unavailable']:[])];
  const phase=pressured&&hasEngine?'survival':ready?'committed':hasEngine?'assembling':'open';
  const knowledge=lbkMod(),statisticPrior=knowledge.statisticPrior('route',route.name,ctx),
   racePrior=knowledge.statisticPrior('race',route.group,ctx);
  const priorAdjustment=hasEngine&&available&&!conflicts.length&&!pressured?statisticPrior.adjustment:0;
  const ownedCore=groups.filter(g=>g.owned.length).map(g=>({id:g.id,axis:g.axis,cardIds:g.cardIds,
   entityIds:g.owned.map(id),role:g.role,zone:g.zone}));
  const missingCore=groups.filter(g=>!g.ready).map(({owned,...g})=>g);
  const ordinaryAssembly=inputs?mainGroups.filter(g=>!g.ready).map(group=>{
   if(Number.isSafeInteger(ctx.tier)&&group.zone==='PLAY'&&inputs.playable(e=>group.cardIds.includes(base(e.cardId)),{minion:true})
    .length>=group.minCopies-group.owned.length)return {tier:ctx.tier,needsShop:false};
   const tiers=group.cardIds.map(cid=>tavernTiers.get(cid)).filter(Number.isSafeInteger);
   return {tier:tiers.length?Math.min(...tiers):null,needsShop:true};
  }):[];
  const ordinaryAssemblyTiers=ordinaryAssembly.flatMap(row=>row.tier==null?[]:[row.tier]);
  const canSearchAtCurrentTier=tavernPool?.status==='complete'&&ordinaryAssembly.some(row=>row.needsShop)
   &&ordinaryAssembly.every(row=>row.tier!=null&&row.tier<=ctx.tier);
  const missingVisible=e=>missingCore.some(g=>g.cardIds.includes(base(e.cardId)));
  const visibleEntry=hasEngine&&!pressured&&(inputs?inputs.purchases().some(({action,quote})=>(quote.allowed
   ||quote.currency==='gold'&&quote.goldCost<=ctx.gold+(ctx.fundingPotential||0))
   &&visible.some(e=>id(e)===action.entityId&&missingVisible(e)))
   :visible.some(missingVisible)&&Number.isFinite(ctx.gold)&&Number.isFinite(ctx.buyCost)&&ctx.gold+(ctx.fundingPotential||0)>=ctx.buyCost);
  const protection=all.filter(e=>isProtectedCarrier(e,ctx)||hasEngine&&mainGroups.some(g=>g.cardIds.includes(base(e.cardId))))
   .map(e=>({entityId:id(e),cardId:e.cardId,zone:e.tags?.ZONE||null,value:1,source:route.id}));
  return {id:route.id,name:route.name,source:'local-guide',...(route.replayEvidence?{replayEvidence:route.replayEvidence}
    :{sourceUrl:catalog.source.url,sourceSha256:catalog.source.sha256}),
   available,phase,ownedCore,missingCore,missingAxes,strategyScores,resources,visibleEntry,
   statisticPrior,racePrior,priorAdjustment,learningRank:route.learningRank,
   score:hasEngine?2*keyCards+(resources.ready?1:0)+(payoff?1:0)+(ready?1:0)+priorAdjustment:0,
   evidenceScore:hasEngine?2*keyCards+(resources.ready?1:0)+(payoff?1:0):0,
   commitment:ready?1:0,verifiedGrowth:route.clientBuild?(growth.get(route.id)?.gain??0):0,
   allowAssembly:!pressured&&available&&!conflicts.length,
   switchCost:route.clientBuild?quotedAssemblyCost(mainGroups,ctx):0,protection,exitReasons,loop:route.loop,conditions:route.conditions,
   ...(route.clientBuild?{clientBuild,ordinaryAssemblyTiers,canSearchAtCurrentTier,lastGrowthRound:growth.get(route.id)?.round??null,successorRouteIds:route.migration?.successors??[],
     coreSources:groups.flatMap(g=>g.cardIds.map(cardId=>({group:g.id,cardId,source:guideSource(clientBuild,cardId)})))}:{}),
   coverage:{status:ready?'ready':available?'partial':'unavailable',patch:conflicts.length?'incompatible':'card-rule-bound',
    complete:false,unsupported:[],effectConflicts:conflicts,execution:combatOnly?'existing-combat-engine-and-retained-observation':'existing-candidate-transition-and-executor'},
   reasons:[route.description],unknown:[...route.boundaries,...poolConflicts,...(!knownRaces?['availableRaces']:[])],
   reviewedAt:catalog.source.capturedAt,legacyCompId:null};
 });
}
function isGuideCycleFodder(entity,ctx){
 if(isProtectedCarrier(entity,ctx))return false;
 return !assessGuideRoutes(ctx).some(r=>r.available&&r.ownedCore.some(g=>g.entityIds.includes(id(entity))));
}
function annotateGuideCandidates(candidates,ctx){
 // Cache reference labels by structural state within this one decision.
 // Numeric effect forecasts/receipts still bind every fresh search node.
 const rootRacesKey=JSON.stringify(ctx.availableRaces),rootLegalKey=JSON.stringify(ctx.legal),rootModsKey=JSON.stringify(ctx.typeModifiers);
 const rootLinkedKey=JSON.stringify(ctx.wanderingSpellGroups);
 const keywordTags=(ctx.clientBuild??ctx.game?.clientBuild)===SEASON15_BUILD?keysForBuild(SEASON15_BUILD):[];
 const keys=new WeakMap(),key=s=>{
  if(!keys.has(s))keys.set(s,JSON.stringify([s.playerId,s.gold,s.health,s.rawHealth,s.armor,s.tier,s.boardMax,
   s.refreshEntity?.tags?.COST,s.refreshEntity?.tags?.CARD_ALTERNATE_COST,s.freeRefreshCount,s.upgradeEntity?.tags?.COST,
   s.availableRaces===ctx.availableRaces?rootRacesKey:JSON.stringify(s.availableRaces),
   s.survivalRisk?.riskBand,s.survivalRisk?.prioritizeCurrentCombat,s.survivalRisk?.level,s.survivalRisk?.blocked,deityMod().deityReady(s.deity),
   s.legal===ctx.legal?rootLegalKey:JSON.stringify(s.legal),
   s.typeModifiers===ctx.typeModifiers?rootModsKey:JSON.stringify(s.typeModifiers),
   s.wanderingSpellGroups===ctx.wanderingSpellGroups?rootLinkedKey:JSON.stringify(s.wanderingSpellGroups),
   ...['board','hand','shop'].map(zone=>(s[zone]||[]).map(e=>
    [id(e),e.cardId,e.tags?.CONTROLLER,e.tags?.ZONE,e.tags?.CARDTYPE,e.tags?.SILENCED,e.tags?.DORMANT,e.silenced,e.dormant,e.tags?.CARDTEXT,e.cardText,
     e.tags?.EXHAUSTED,e.tags?.INTERACTABLE_OBJECT_COST,e.tags?.LITERALLY_UNPLAYABLE,e.timewarpPurchaseLock?.playLocked,
     e.tags?.COST,e.tags?.BACON_COSTS_HEALTH_TO_BUY,e.tags?.ATK,e.tags?.HEALTH,e.tags?.DAMAGE,
     ...[1,2,3,4,5,6].map(n=>e.tags?.['TAG_SCRIPT_DATA_NUM_'+n]),...keywordTags.map(tag=>e.tags?.[tag]),
     e.tags?.IS_BACON_POOL_SPELL,e.tags?.SPELL_SCHOOL,e.tags?.CARDRACE,e.tags?.CARDRACE2,e.enchantments]))]));
  return keys.get(s);
 };
 const cache=new Map(),links=new Map(),relationsFor=s=>{
  const k=key(s);if(!links.has(k))links.set(k,lbkMod().visibleRelations(s));return links.get(k);
 };
 const routesFor=s=>{
  const k=key(s);
  if(!cache.has(k))cache.set(k,assessGuideRoutes(s).filter(r=>r.available&&r.coverage.patch!=='incompatible'
   &&!r.coverage.effectConflicts.length&&r.ownedCore.some(g=>!['multiplier','retention'].includes(g.role))));
  const result=cache.get(k);if(cache.size>128){cache.delete(cache.keys().next().value);links.delete(links.keys().next().value);}
  return result;
 };
 const tag=(a,s,routes)=>{
  const entity=owned(s).concat(s.shop||[]).find(e=>id(e)===a?.entityId);
  if(!a||!entity)return a;
  const matched=routes.filter(r=>matchesGuideResource(a,r)
   ||r.ownedCore.some(g=>g.entityIds.includes(id(entity)))
   ||a.kind==='buy'&&r.allowAssembly&&r.missingCore.some(g=>g.cardIds.includes(base(entity.cardId))));
  const related=relationsFor(s).filter(r=>r.sourceEntityId===a.entityId||r.visibleTargets.some(t=>t.entityId===a.entityId||t.entityId===a.target));
  return {...a,...(matched.length?{guideRouteIds:matched.map(r=>r.id),strategySource:'local-guide',
    ...(matched.some(r=>r.sourceSha256)?{strategySourceSha256:catalog.source.sha256}:{})}:{}),
   ...(related.length?{relatedCardEvidence:related}: {})};
 };
 const projected=new WeakMap();
 const projectNode=node=>{if(!projected.has(node))projected.set(node,{...ctx,...node});return projected.get(node);};
 const wrapCandidate=(cand,s)=>({...cand,action:tag(cand.action,s,routesFor(s)),
  ...(cand.actionForState?{actionForState:(node,options)=>{
   const a=cand.actionForState(node,options);if(!a)return a;
   const ns=projectNode(node);return tag(a,ns,routesFor(ns));
  }}:{}),
  ...(cand.candidateForState?{candidateForState:(node,options)=>{
   const c=cand.candidateForState(node,options);if(!c)return c;
   return wrapCandidate(c,projectNode(node));
  }}:{})});
 return candidates.map(candidate=>wrapCandidate(candidate,ctx));
}
module.exports={assessGuideRoutes,ordinaryGuidePool,annotateGuideCandidates,isGuideCycleFodder,ruleMatches,matchesGuideResource,
 currentKeywords,observedActive,keywordRoster,offeredTargets,knownGems,invocationBindings,preferredInvocationTargets,discardBindings};
