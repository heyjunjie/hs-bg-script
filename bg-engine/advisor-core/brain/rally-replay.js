'use strict';
const _reqRallyMinionResource = () => require('./rally-minion-resource');
const _reqStateSemantics = () => require('./state-semantics');
const _reqTribalBattlecry = () => require('./tribal-battlecry');
// Recruit Activate actor over the existing frozen SDK primary and its stat/
// gem callbacks. Combat on-attack hooks alone confer no Rally entitlement.
const equal=require('node:util').isDeepStrictEqual,current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),slots=require('../data/current-script-slots'),
 runtime=require('./spell-runtime-context'),shared=require('./sdk-end-turn'),frozen=require('../data/card-catalog.json').records;
const compoundIds=_reqTribalBattlecry().compoundNativeIds,statRallyIds=new Set(['BG33_701','BG33_701_G',...compoundIds]),
 IDS=new Set(['BG36_243','BG36_243_G']),macawIds=new Set(['BGS_078','TB_BaconUps_135']),
 TARGETS=new Set(['BG20_104','BG20_104_G','BG33_924','BG33_924_G','BG33_240','BG33_240_G',...statRallyIds,...macawIds]),
 multipliers=new Set(['BG34_Giant_376','BG34_Giant_376_G']),qualityKeys=['TavernSpellAttackBuff','TavernSpellHealthBuff'],
 integer=n=>Number.isSafeInteger(n)&&n>=0,cardService=fn=>require('./automatic-gem-battlecry').forCardFunction(fn);
const projections=new WeakMap(),receiptInputs=new WeakMap(),
 frameHash=x=>require('node:crypto').createHash('sha256').update(JSON.stringify(x)).digest('hex');
const shopDeathrattleIds=new Set(['BG27_016','BG27_016_G','BG36_362','BG36_362_G']);
function shopRows(ctx){return (ctx.shop||[]).filter(e=>e.tags.CARDTYPE==='MINION').map(e=>({id:e.id,cardId:e.cardId,
 owner:e.tags.CONTROLLER,zone:e.tags.ZONE,attack:e.tags.ATK,health:e.tags.HEALTH}));}
function shopDeathrattleSource(ctx,sourceId,cardFor){
 const source=ctx.board.find(e=>e.id===sourceId),c=source&&cardFor(source.cardId),f=source&&frozen[source.cardId],
  pair=source&&[1,2].map(n=>slots.read(source,n).value),rendered=c?.text?.replace('{0}',String(pair?.[0])).replace('{1}',String(pair?.[1]));
 if(!shopDeathrattleIds.has(source?.cardId)||c?.dbfId!==f.identity.dbfId||c.text!==f.printed.templateText
  ||!current.visible(source,{zones:['PLAY']})||source.tags.CONTROLLER!==ctx.playerId
  ||activity.read(source,'SILENCED').value!==false||activity.read(source,'DORMANT').value!==false||!pair.every(integer)
  ||source.tags.CARDTEXT!=null&&![c.text,rendered].includes(source.tags.CARDTEXT)
  ||source.rememberedDeathrattles?.length)return null;
 const api=shared.sdk(),path=require('node:path'),dir=path.dirname(require.resolve('@firestone-hs/simulate-bgs-battle/package.json',
  api.engine.baseDir?{paths:[path.join(api.engine.baseDir,'node_modules')]}:undefined)),
  deathrattles=require(path.join(dir,'dist/simulation/deathrattle-utils'));
 if(source.enchantments?.some(e=>deathrattles.isValidDeathrattleEnchantment(e.cardId)))return null;
 if(source.cardId.startsWith('BG27_016')&&pair.some((n,i)=>n!==f.printed.scriptSlots[i]))return null;
 return {entityId:source.id,cardId:source.cardId,pair,position:source.tags.ZONE_POSITION};
}
function macawShopProof(ctx,targetId,projection,cardFor){
 const world=projection.worlds[0],selections=world.shopSelections||[],events=world.shopEvents||[];
 if(!selections.length||!events.length||projection.worlds.length!==1
  ||(ctx.trinkets||[]).some(e=>e.cardId==='BG32_MagicItem_803')
  ||ctx.board.some((e,i)=>e.tags.ZONE_POSITION!==i+1))return null;
 const source=shopDeathrattleSource(ctx,selections[0].sourceEntityId,cardFor);
 if(!source||selections.some(e=>e.macawEntityId!==targetId||e.sourceEntityId!==source.entityId||e.sourceCardId!==source.cardId)
  ||events.some(e=>e.sourceEntityId!==source.entityId||e.sourceCardId!==source.cardId||e.attack!==source.pair[0]||e.health!==source.pair[1]))return null;
 const before=shopRows(ctx),after=shopRows(world.draft);
 if(!before.length||before.some(e=>e.owner!==ctx.botPlayerId||e.zone!=='PLAY'||![e.attack,e.health].every(integer)))return null;
 return {source,boardOrder:ctx.board.map(e=>e.id),selections,events,before,after,applications:events.length,
  scope:'SDK-selected current leftmost non-self deathrattle; current shop primary and persistent relative increment only'};
}
function bound(e,owner,cardFor,{zones=['PLAY']}={}){
 const c=e&&cardFor(e.cardId),f=e&&frozen[e.cardId];
 return !!f&&c?.id===e.cardId&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===(f.printed.templateText??f.printed.text)&&current.visible(e,{zones})
  &&e.tags.CONTROLLER===owner&&activity.read(e,'SILENCED').value===false&&activity.read(e,'DORMANT').value===false
  &&(e.tags.CARDTEXT==null||e.tags.CARDTEXT===c.text
   ||statRallyIds.has(e.cardId)&&(compoundIds.has(e.cardId)
    ?_reqTribalBattlecry().globalTextMatches(c.text,e.tags.CARDTEXT,e.tags)
    :require('../data/guide-rule-text').exactVariants(c.text,e.tags).includes(e.tags.CARDTEXT)));
}
function currentStatPair(target,cardFor){
 if(!statRallyIds.has(target?.cardId))return null;
 const c=cardFor(target.cardId),f=frozen[target.cardId],axes=compoundIds.has(target.cardId)?[3,4]:[1,2],pair=axes.map(n=>slots.read(target,n).value);
 return pair.every(integer)&&f.printed.scriptSlots.every((v,i)=>(c?.scriptNums?.[i]??null)===v)
  &&(compoundIds.has(target.cardId)?[5,6]:[3,4,5,6]).every(n=>target.tags['TAG_SCRIPT_DATA_NUM_'+n]==null||target.tags['TAG_SCRIPT_DATA_NUM_'+n]===0)?pair:null;
}
function actor(ctx,source,cardFor,{spent=false,zones=['PLAY']}={}){
 const override=source?.tags.INTERACTABLE_OBJECT_COST,
  cost=override==null?source&&slots.read(source,1).value
   :current.currentTag(source,'INTERACTABLE_OBJECT_COST')&&integer(override)?override:null;
 if(!IDS.has(source?.cardId)||!bound(source,ctx.playerId,cardFor,{zones})||!integer(cost)
  ||!(spent?[0,1]:[1]).includes(source.tags.INTERACTABLE_OBJECT)||!(spent?[0,1]:[0]).includes(source.tags.EXHAUSTED))return null;
 const giftMultiplier=require('./spell-siphon').activateGiftMultiplier(source,ctx.playerId,cardFor);
 if(giftMultiplier==null)return null;
 const nativeReplays=source.cardId.endsWith('_G')?2:1;
 return {entityId:source.id,cardId:source.cardId,cost,replays:nativeReplays*giftMultiplier};
}
function repeats(ctx,cardFor){
 let mult=1;const sources=[];
 // SDK rally.js uses the strongest double/triple and adds Rallying Cry quest
 // rewards. Apply only active observed sources when invoked outside combat.
 for(const e of ctx.board||[])if(multipliers.has(e.cardId)){
  const inactive=activity.read(e,'SILENCED').value===true||activity.read(e,'DORMANT').value===true;
  if(inactive)continue;if(!bound(e,ctx.playerId,cardFor))return null;
  const n=e.cardId.endsWith('_G')?3:2;mult=Math.max(mult,n);sources.push({id:e.id,cardId:e.cardId,mult:n});
 }
 for(const e of ctx.questRewardEntities||[])if(e.cardId==='BG33_Reward_021'){
  const c=cardFor(e.cardId),f=frozen[e.cardId];
  if(c?.dbfId!==f?.identity.dbfId||c.text!==(f?.printed.templateText??f?.printed.text)
   ||!integer(e.id??e.entityId)||(e.id??e.entityId)===0
   ||e.tags&&(e.tags.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='PLAY'))return null;
  sources.push({id:e.id??e.entityId,cardId:e.cardId,extra:1});
 }
 return {count:mult+sources.filter(s=>s.extra).length,sources};
}
function stateOf(ctx,keys){return {board:(ctx.board||[]).map(e=>({id:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,
 zone:e.tags.ZONE,position:e.tags.ZONE_POSITION,attack:e.tags.ATK,health:e.tags.HEALTH,damage:e.tags.DAMAGE??0})),
 hand:(ctx.hand||[]).map(e=>({id:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,zone:e.tags.ZONE,
  position:e.tags.ZONE_POSITION,attack:e.tags.ATK??null,health:e.tags.HEALTH??null})),
 globals:Object.fromEntries(keys.map(k=>[k,require('./global-info-state').select(ctx)?.[k]])),
 bloodGemStats:ctx.bloodGemStats??null};}
function nativeSummonExpected(ctx,draft,targetId){
 return {sourceEntityId:targetId,summons:draft.board.filter(e=>!ctx.board.some(old=>old.id===e.id)),
  boardOrder:draft.board.map(e=>e.id),counterChanges:ctx.board.flatMap(old=>{
   const next=draft.board.find(e=>e.id===old.id);
   return [1,2,3,4,5,6].flatMap(slot=>{
    const key='TAG_SCRIPT_DATA_NUM_'+slot;
    return integer(old.tags[key])&&integer(next?.tags[key])&&old.tags[key]!==next.tags[key]
     ?[{entityId:old.id,key,before:old.tags[key],after:next.tags[key]}]:[];
   });
  })};
}
function charismaBoardMergePossible(ctx,gift,cardFor){
 if(!gift.arrivals)return false;
 const copies=require('./copy-eligibility'),owned=ctx.board.concat(ctx.hand),
  batches=gift.selection.kind==='sequential-majority'?gift.selection.triggers.map(pool=>({...pool,requested:1})):
   [{poolCardIds:gift.poolCardIds,requested:gift.requested}],
  requestsFor=cardId=>gift.selection.kind==='sequential-majority'
   ?gift.selection.triggers.filter(pool=>pool.poolCardIds.includes(cardId)).length:gift.requested;
 return require('./triple-reward').possibleMixedAcquisition(ctx,batches,cardFor,{boardOnly:true})
  ||ctx.board.some(row=>copies.copyEligibility(row,cardFor).eligible&&gift.poolCardIds.includes(row.cardId)
   &&copies.eligibleCopies(owned,row.cardId,cardFor).length+requestsFor(row.cardId)>=copies.requiredCopies(ctx,row,cardFor));
}
function charismaArrivalWorlds(draft,targetId,cardId,cards,forecastBudget,observedHandArrival){
 const result=shared.enumerate(draft,targetId,{cards,projectedOrder:true,primaryHandCards:[cardId],
  primaryHandCardsGenerationScope:'native-recruit-charisma-arrival',forecastBudget,observedHandArrival});
 return result.status==='enumerated'?result.worlds:null;
}
function charismaNativeWorlds(draft,e,cards,forecastBudget){
 const result=shared.enumerate(draft,e.targetEntityId,{cards,projectedOrder:true,forecastBudget,
  primaryRally:{count:1,globalKeys:e.globalKeys,spellHealth:e.spellHealth,currentPair:e.currentPair,
   ...(e.shopDeathrattle?{currentShopDeathrattle:true}:{})}});
 return result.status==='enumerated'?result.worlds:null;
}
function macawStage(ctx,targetId,world,cardFor){
 return macawShopProof(ctx,targetId,{worlds:[{draft:world.draft,shopSelections:world.result.currentShopDeathrattleSelections,
  shopEvents:world.result.currentShopDeathrattleEvents}]},cardFor);
}
function charismaArrivalChoices(ctx,pool,cardFor,callbacks,relevant){
 const concrete=[],representatives=new Map(),races=require('../data/current-effective-races');
 for(const cardId of pool.poolCardIds){
  if(callbacks.identity||relevant(cardId)){concrete.push({cardId,keep:true});continue;}
  let pirate=false;
  if(callbacks.pirate){
   const types=races.read({cardId,tags:{ZONE:'HAND',CONTROLLER:ctx.playerId}},ctx,cardFor);
   if(!types)return null;
   pirate=types.races.includes('PIRATE')||types.races.includes('ALL');
  }
  if(!representatives.has(pirate))representatives.set(pirate,{cardId:callbacks.rows.length?cardId:null,keep:false});
 }
 return concrete.concat([...representatives.values()]);
}
function charismaBoardWorlds(ctx,e,cardFor,cards,budget){
 const resources=_reqRallyMinionResource(),copies=require('./copy-eligibility'),
  {makeSearchState,hashSearchState}=_reqStateSemantics(),owned=ctx.board.concat(ctx.hand);
 if(owned.some(row=>row.cardId==='BG26_175'))return null;
 // If an exact-copy listener can remain through a later trigger, keep the
 // card in that private world so the next callback sees the right duplicate.
 const identity=shared.recruitArrivalCallbacks(ctx).identity;
 const canMerge=new Map(),relevant=cardId=>{
  if(!canMerge.has(cardId)){
   const row={cardId,tags:{CARDTYPE:'MINION'}};
   canMerge.set(cardId,copies.copyEligibility(row,cardFor).eligible
    &&copies.eligibleCopies(owned,cardId,cardFor).length+e.resource.requested>=copies.requiredCopies(ctx,row,cardFor));
  }
  return canMerge.get(cardId);
 };
 const overdue=()=>budget&&budget.now('rally.charisma-board-worlds')>=budget.deadline;
 let worlds=[{draft:makeSearchState(ctx),anonymous:0,events:[]}],work=0;
 for(let i=0;i<e.count;i++){
  const next=new Map();
  for(const world of worlds){
   if(overdue()||++work>8192)return null;
   const primaries=charismaNativeWorlds(world.draft,e,cards,budget);
   if(!primaries)return null;
   for(const primary of primaries){
    const {draft:updated,events:nativeEvents}=primary;
    if(e.shopDeathrattle&&!macawStage(world.draft,e.targetEntityId,primary,cardFor))return null;
    const pool=updated.hand.length+world.anonymous<updated.handMax&&resources.majorityPool(updated,cardFor);
    if(pool===null)return null;
    if(pool?.poolCardIds.includes('BG26_175')&&i+1<e.count)return null;
    const callbacks=shared.recruitArrivalCallbacks(updated);
    if(pool&&callbacks.quest)return null;
    const choices=pool?charismaArrivalChoices(updated,pool,cardFor,{...callbacks,identity},relevant):[{cardId:null,keep:false}];
    if(!choices)return null;
    const beforeHand=new Set(updated.hand.map(row=>row.id)),events=[...world.events,...nativeEvents];
    for(const {cardId,keep}of choices){
     if(overdue()||++work>8192)return null;
     const anonymous=world.anonymous+(pool&&!keep?1:0);
     let variants=[{draft:updated,events:[]}];
     if(cardId){
      const staged={...updated,handMax:updated.handMax-world.anonymous};
      variants=charismaArrivalWorlds(staged,e.targetEntityId,cardId,cards,budget);
      if(!variants)return null;
     }
     for(const variant of variants){
      const draft=variant.draft;
      if(cardId){
       draft.handMax=updated.handMax;
       if(!keep)draft.hand=draft.hand.filter(row=>beforeHand.has(row.id));
      }
      const key=hashSearchState(draft)+':'+anonymous;
      if(!next.has(key))next.set(key,{draft,anonymous,events:events.concat(variant.events)});
      if(next.size>2048)return null;
     }
    }
   }
  }
  worlds=[...next.values()];
 }
 const originalHand=new Set(ctx.hand.map(row=>row.id)),unique=new Map();
 for(const {draft,anonymous,events}of worlds){
  const before=draft.hand.length;
  draft.hand=draft.hand.filter(row=>originalHand.has(row.id));
  const forecastArrivals=anonymous+before-draft.hand.length,key=hashSearchState(draft)+':'+forecastArrivals;
  if(!unique.has(key))unique.set(key,{draft,forecastArrivals,events,arrivalCallbacksProjected:true});
 }
 return [...unique.values()];
}
function project(ctx,targetId,cardFor,primaryRally,diagnose=()=>{},cards=null,giftPool=null){
 const fail=reason=>{diagnose(reason);return null;};
 const {makeSearchState,hashSearchState}=_reqStateSemantics();
 let worlds=[{draft:makeSearchState(ctx),events:[],shopEvents:[],shopSelections:[],giftPools:[]}],branches=0,expanded=0;
 for(let trigger=0;trigger<primaryRally.count;trigger++){
  const next=new Map();
  for(const world of worlds){
   const pending=[[]];
   while(pending.length){
   if(++expanded>8192)return fail('RALLY_UNMODELED:outcome-work-cap8192');
   const choices=pending.shift(),draft=makeSearchState(world.draft),
    result=shared.project(draft,draft.board.find(e=>e.id===targetId),{cards:cards??cardService(cardFor),projectedOrder:true,
     primaryRally:{...primaryRally,count:1},random:{choices,offset:0}});
   if(result.status==='random-branch'){
    if(!integer(result.choiceCount)||result.choiceCount<2||pending.length+result.choiceCount>2048)return fail('RALLY_UNMODELED:outcome-enumeration-cap2048');
    for(let i=0;i<result.choiceCount;i++)pending.push([...choices,i]);continue;
   }
   if(result.status!=='modeled')return fail('RALLY_REQUIRES_OBSERVATION:'+(result.reason||result.status));
   if(draft.hand.length!==ctx.hand.length)return fail('RALLY_UNMODELED:generated-hand-arrival-contract');
   const pool=giftPool?.(draft);
   if(giftPool&&!pool)return fail('RALLY_UNOBSERVED:charisma-post-primary-majority');
   const giftPools=pool?[...world.giftPools,pool]:world.giftPools;
   branches++;
   // Merge equivalent complete planning states, including tags, attachments,
   // counters and globals. Equal final stats alone do not license a merge.
   const key=hashSearchState(draft)+(giftPool?JSON.stringify(giftPools):'');
   if(!next.has(key))next.set(key,{draft,giftPools,events:[...world.events,...result.events],
    shopEvents:[...world.shopEvents,...result.currentShopDeathrattleEvents||[]],
    shopSelections:[...world.shopSelections,...result.currentShopDeathrattleSelections||[]]});
   if(next.size>2048)return fail('RALLY_UNMODELED:outcome-enumeration-cap2048');
   }
  }
  if(!next.size)return null;worlds=[...next.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,world])=>world);
 }
 return {draft:worlds[0].draft,worlds,branches,expanded,result:{status:'modeled',events:worlds[0].events,implementation:'fixed-firestone-sdk/rally'}};
}
function inspect(ctx,sourceId,targetId,cardFor,diagnose=()=>{},cards=null){
 const fail=reason=>{diagnose(reason);return null;};
 const context=runtime.stamp(ctx),source=ctx.board?.find(e=>e.id===sourceId),target=ctx.board?.find(e=>e.id===targetId),
  a=actor(ctx,source,cardFor),repeat=repeats(ctx,cardFor);
 if(!TARGETS.has(target?.cardId))return fail('RALLY_UNMODELED_PRIMARY:'+(target?.cardId||'unknown-target'));
 const smallerStatCapacity=['BG33_701','BG33_701_G'].includes(target?.cardId)
  &&Number.isSafeInteger(ctx.handMax)&&ctx.handMax>0&&ctx.handMax<10
  &&Array.isArray(ctx.hand)&&ctx.hand.length<=ctx.handMax;
 if(!context||!a||!repeat||sourceId===targetId||!bound(target,ctx.playerId,cardFor)
  ||!Number.isFinite(ctx.gold)||ctx.gold<a.cost||!Array.isArray(ctx.hand)||ctx.handMax!==10&&!smallerStatCapacity
  ||ctx.board.some(e=>![e.tags.ATK,e.tags.HEALTH].every(integer)))return fail('RALLY_UNOBSERVED:current-actor-target-repeat-stats-or-capacity');
 const c=cardFor(target.cardId);
 if(!(c.mechanics||[]).includes('BACON_RALLY')&&c.tags?.BACON_RALLY!==1)return null;
 const api=shared.sdk(),resources=_reqRallyMinionResource(),
  hasRallyAttachment=target.enchantments?.some(e=>api.mappings[e.cardId]?.rally);
 let resource=hasRallyAttachment&&resources.inspect(ctx,sourceId,targetId,cardFor,diagnose,{onlyGift:true});
 if(hasRallyAttachment&&!resource)return fail('RALLY_UNMODELED:additional-enchantment-primary');
 const g=require('./global-info-state').select(ctx),unknownBeetleFields=compoundIds.has(target.cardId)
  ?['BeetleAttackBuff','BeetleHealthBuff'].filter(k=>!integer(g?.[k])):[],
  globalKeys=target.cardId.startsWith('BG33_924')?qualityKeys:compoundIds.has(target.cardId)?['BeetleAttackBuff','BeetleHealthBuff'].filter(k=>integer(g?.[k])):[];
 if(globalKeys.some(k=>!integer(g?.[k])))return fail('RALLY_UNOBSERVED:'+globalKeys.filter(k=>!integer(g?.[k])).join(','));
 const spellHealth=target.cardId.startsWith('BG33_924')?slots.read(target,1).value:null;
 if(target.cardId.startsWith('BG33_924')&&!integer(spellHealth))return fail('RALLY_UNOBSERVED:current-spell-health-slot1');
 const currentPair=statRallyIds.has(target.cardId)?currentStatPair(target,cardFor):null;
 if(statRallyIds.has(target.cardId)&&!currentPair)return fail('RALLY_UNOBSERVED:current-stat-pair');
 const count=a.replays*repeat.count;if(count>32)return null;
 const macaw=macawIds.has(target.cardId),repool=resource&&compoundIds.has(target.cardId)
  ?draft=>resources.majorityPool(draft,cardFor):null,
  before=stateOf(ctx,globalKeys),projection=project(ctx,targetId,cardFor,{count,globalKeys,spellHealth,
  ...(macaw?{currentShopDeathrattle:true}:{}),...(currentPair?{currentPair}:{})},diagnose,cards,repool);
 if(!projection)return null;const {draft,result,branches}=projection;
 if(repool){
  const pools=projection.worlds[0].giftPools;
  if(projection.worlds.some(w=>!equal(w.giftPools,pools)))return fail('RALLY_UNMODELED:charisma-majority-varies-by-world');
  if(pools.some(pool=>!equal(pool.poolCardIds,resource.poolCardIds)))
   resource=resources.sequence(ctx,resource,pools,cardFor);
  if(!resource)return fail('RALLY_UNOBSERVED:charisma-one-request-per-trigger');
 }
 const shopDeathrattle=macaw?macawShopProof(ctx,targetId,projection,cardFor):null;
 if(macaw&&!shopDeathrattle)return fail('RALLY_UNMODELED:macaw-current-selected-shop-deathrattle-unbound');
 const boardMerge=!!resource&&charismaBoardMergePossible(ctx,resource,cardFor),
  arrivalCallbacks=resource?.arrivals>0&&shared.recruitArrivalCallbacks(ctx).rows.length>0;
 const distinct=projection.worlds.length>1,expected={schemaVersion:1,context,actor:a,sourceEntityId:sourceId,sourceCardId:a.cardId,targetEntityId:targetId,targetCardId:target.cardId,
  cost:a.cost,goldBefore:ctx.gold,handMax:ctx.handMax,count,repeatSources:repeat.sources,globalKeys,spellHealth,branches,before,...(currentPair?{currentPair}:{}),
  ...(distinct?{selection:'admissible-not-probabilistic',outcomeCount:projection.worlds.length,
   afterHashes:[...new Set(projection.worlds.map(w=>frameHash(stateOf(w.draft,globalKeys))))].sort()}:{}),
  after:distinct?null:stateOf(draft,globalKeys),...(shopDeathrattle?{shopDeathrattle}:{}),...(resource?{resource}:{}),
  ...(boardMerge?{charismaBoardMergePossible:true}:{}),
  ...(arrivalCallbacks?{charismaArrivalCallbacks:true}:{}),
  ...(unknownBeetleFields.length&&draft.board.some(e=>!ctx.board.some(old=>old.id===e.id))
   ?{summonBounds:{scope:'guaranteed-lower-bound; absolute-aura-unobserved',unknownFields:unknownBeetleFields}}:{}),
  ...(compoundIds.has(target.cardId)||boardMerge||arrivalCallbacks?{nativeSummons:nativeSummonExpected(ctx,draft,targetId)}:{}),
  implementation:result.implementation};
 projections.set(expected,projection);return expected;
}
function buildCandidates({action,entity,ctx,brain,durationMs,diagnostics=[]}){
 const cardFor=id=>brain.card(id),resources=_reqRallyMinionResource();return [...new Set(action.targets||[])].flatMap(target=>{
  const row=ctx.board.find(e=>e.id===target);
  if(!TARGETS.has(row?.cardId)&&resources.supports(row))
   return resources.buildCandidates({action:{...action,targets:[target]},entity,ctx,brain,durationMs,diagnostics});
  // Nodes are immutable within one decision. Reuse one complete SDK
  // enumeration across binding, validation, application and bound valuation.
  const cache=new WeakMap(),expected=node=>{if(!cache.has(node))cache.set(node,inspect(node,entity.id,target,cardFor,
   reason=>{if(node===ctx)diagnostics.push({action:{...action,target},reason});},brain.cards));return cache.get(node);},initial=expected(ctx);if(!initial)return [];
  const bind=node=>{const e=expected(node);if(!e||e.cost!==initial.cost)return null;
   const recipients=(e.after?.board||[]).flatMap(row=>{
    const old=e.before.board.find(b=>b.id===row.id&&b.cardId===row.cardId);
    if(!old)return [];const attack=row.attack-old.attack,health=row.health-old.health;
    return [attack,health].every(integer)&&attack+health>0?[{entityId:row.id,cardId:row.cardId,attack,health}]:[];
   });
   return {...action,cardId:entity.cardId,target,targetZone:'PLAY',
    activation:{kind:'replay-rally',cost:e.cost},rallyReplayExpected:e,
    ...(e.resource?{rallyResourceExpected:e.resource}:{}),
    ...(recipients.length&&!e.charismaBoardMergePossible&&!e.charismaArrivalCallbacks?{growthRouteIds:['observed-activate-stat-growth'],activationGrowthExpected:{
     sourceEntityId:entity.id,sourceCardId:entity.cardId,recipients}}:{}),
    reason:e.charismaArrivalCallbacks?'发动友方进击：比较召唤、入手成长和留场结果，到账后重算'
     :e.charismaBoardMergePossible?'发动友方进击：按可能的三连、召唤与留场结果比较，到账后重算'
     :e.resource?`发动友方进击：比较已知成长与${e.resource.arrivals}张赐福产物，到账后重算`
     :'发动友方进击：比较当前属性强化、宝石、生命传递和法术质量，效果到账后重算'};};
  const applyWorld=(draft,node,world)=>{
    for(const key of ['board','hand','globalInfo','deity','questEntities','questRewardEntities'])draft[key]=structuredClone(world.draft[key]);
    if(macawIds.has(node.board.find(e=>e.id===target)?.cardId)){draft.shop=structuredClone(world.draft.shop);draft.shopRaceBuffs=structuredClone(world.draft.shopRaceBuffs);}
    draft.flags={...draft.flags,activated:{...draft.flags?.activated,[entity.id]:true}};
    if(world.arrivalCallbacksProjected)draft.flags.rallyArrivalCallbacksProjected=entity.id;
    if(expected(node).resource)resources.applyPending(draft,expected(node).resource,world.forecastArrivals??null);
    if(world.draft.flags?.nativeBeetleGrowthFloor)draft.flags.nativeBeetleGrowthFloor=structuredClone(world.draft.flags.nativeBeetleGrowthFloor);
    draft.transitionEvents=[...(draft.transitionEvents||[]),...world.events.map((r,i)=>({...r,sourceId:String(entity.id),
      targetId:r.globalKey?'global:'+r.globalKey:String(r.targetId),effectId:'sdk-recruit-rally:'+target+':'+i,
      benefit:r.globalKey?null:(r.attack||0)+(r.health||0),
      phase:'recruit',lifetime:'permanent',uncertainty:'deterministic'}))];return true;
  };
  const candidate={action:bind(ctx),actionForState:bind,cost:initial.cost,durationMs,utility:0,
   terminal:initial.selection==='admissible-not-probabilistic'||!!initial.summonBounds||!!initial.resource,
   terminalForState:node=>{const e=expected(node);return e?.selection==='admissible-not-probabilistic'||!!e?.summonBounds||!!e?.resource;},
   modelBoundaryForState:node=>{const e=expected(node);
    return e?.charismaArrivalCallbacks?'rally-hand-growth-requires-observation'
     :e?.charismaBoardMergePossible?'rally-board-merge-requires-observation'
     :e?.resource?'rally-minion-arrival-identity-requires-observation':undefined;
   },
   validate:node=>!node.flags?.activated?.[entity.id]&&!!expected(node),apply:(draft,node)=>{
    const e=expected(node);if(!e||e.cost!==initial.cost||node.flags?.activated?.[entity.id])return false;
    if(e.selection==='admissible-not-probabilistic'||e.charismaBoardMergePossible||e.charismaArrivalCallbacks){
     // Only payment/use is executable. No chosen random board is exposed to
     // continuation; the terminal bound below compares every full successor.
     draft.flags={...draft.flags,activated:{...draft.flags?.activated,[entity.id]:true}};return true;
    }
    return applyWorld(draft,node,projections.get(e).worlds[0]);
   },boundedOutcomesFor:(node,{transition,forecastBudget}={})=>{
    const e=expected(node),projection=e&&projections.get(e);
    if(typeof transition!=='function'||!e)return null;
    const worlds=e.charismaBoardMergePossible||e.charismaArrivalCallbacks?charismaBoardWorlds(node,e,cardFor,brain.cards,forecastBudget)
     :e.selection==='admissible-not-probabilistic'?projection.worlds:null;
    if(!worlds?.length||worlds.some(world=>!world.draft.board.some(row=>row.id===entity.id)
     ||!world.draft.board.some(row=>row.id===target)))return null;
    return {scope:'admissible-not-probabilistic',expectedCount:worlds.length,outcomeAt:i=>{
     const world=worlds[i];
     // Use the same production transition for gold, shared spending,
     // resources and callbacks. A Rally world does not replace that chain.
     const r=transition({...candidate,action:bind(node),apply:(draft,parent)=>applyWorld(draft,parent,world)});
     return ['known','observation_boundary'].includes(r.status)?r.nextState:null;
    }};
   }};
  return [candidate];
 });
}
function validateAction(state,action,cardFor,cards=null){
 if(action.rallyResourceExpected&&!action.rallyReplayExpected)return _reqRallyMinionResource().validateAction(state,action,cardFor);
 const ctx=runtime.fromState(state,cardFor),e=ctx&&inspect(ctx,action.entityId,action.target,cardFor,()=>{},cards);
 return !!e&&equal(e,action.rallyReplayExpected)&&equal(e.resource,action.rallyResourceExpected)
  &&action.activation?.kind==='replay-rally'&&action.activation.cost===e.cost;}
function deityFrame(ctx){
 const d=ctx?.deity;
 return d?[d.playerEntityId,d.dbfId,d.attack,d.health]:null;
}
function capture(state,action,cardFor,cards=null){
 const ctx=runtime.fromState(state,cardFor),e=action.rallyReplayExpected,source=ctx?.board.find(s=>s.id===action.entityId),
  target=ctx?.board.find(s=>s.id===action.target);
 const captured={context:ctx&&runtime.stamp(ctx),actor:ctx&&actor(ctx,source,cardFor,{spent:true}),
  expected:ctx&&inspect(ctx,action.entityId,action.target,cardFor,()=>{},cards),state:ctx&&stateOf(ctx,e?.globalKeys||[]),
  targetBound:!!ctx&&!!target&&bound(target,ctx.playerId,cardFor),repeat:ctx&&repeats(ctx,cardFor),
  ...(e?.charismaArrivalCallbacks?{arrivalDeity:deityFrame(ctx)}:{}),
  ...(e?.currentPair?{currentPair:target&&currentStatPair(target,cardFor)}:{}),
  ...(e?.shopDeathrattle?{shopDeathrattle:captureMacawShop(state,ctx,action,cardFor)}:{}),
  watermark:state.parser?.ptlPowerLines};
 if(captured.expected?.nativeSummons&&(captured.expected.resource?.automaticMergePossible||captured.expected.charismaArrivalCallbacks))
  receiptInputs.set(captured,{ctx:_reqStateSemantics().makeSearchState(ctx),cardFor,cards:cards??cardService(cardFor)});
 return captured;
}
function captureMacawShop(state,ctx,action,cardFor){
 const ledger=state.parser.lifeResourceLedger(),source=state.entities.get(action.entityId),proof=action.rallyReplayExpected.shopDeathrattle;
 return {watermark:state.parser.lineNumber,streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
  source:ctx&&shopDeathrattleSource(ctx,proof.source.entityId,cardFor),boardOrder:ctx?.board.map(e=>e.id),
  sourceUse:structuredClone(source?.tagSources?.EXHAUSTED),rows:ctx&&shopRows(ctx).map(row=>{
   const raw=state.entities.get(row.id);return {...row,observations:Object.fromEntries(['ATK','HEALTH'].map(tag=>[tag,
    {current:current.currentTag(raw,tag),...structuredClone(raw.tagSources?.[tag])}]))};})};
}
function verifyMacawShop(action,p,q){
 const e=action.rallyReplayExpected.shopDeathrattle,a=p?.shopDeathrattle,b=q?.shopDeathrattle;
 if(!a||!b||a.lost||b.lost||a.streamId!==b.streamId||a.epoch!==b.epoch||!equal(e.source,a.source)||!equal(e.source,b.source)
  ||!equal(e.boardOrder,a.boardOrder)||!equal(e.boardOrder,b.boardOrder)||!equal(e.before,a.rows.map(({observations,...row})=>row))
  ||!equal(e.after,b.rows.map(({observations,...row})=>row)))return false;
 const closed=(b.sourceUse?.causes||[]).find(f=>f.entityId===action.entityId&&f.cardId===action.cardId
  &&f.type==='POWER'&&f.channel==='PowerTaskList'&&f.completed===true&&f.line>a.watermark);
 if(!closed||!e.after.some(row=>{const old=e.before.find(r=>r.id===row.id);return row.attack!==old.attack||row.health!==old.health;}))return false;
 return b.rows.every(row=>['ATK','HEALTH'].every(tag=>{const observed=row.observations[tag],causes=observed.causes||[],
  axis=tag==='ATK'?'attack':'health',old=e.before.find(r=>r.id===row.id),expected=e.after.find(r=>r.id===row.id),
  outer=causes.findIndex(f=>f.frameId===closed.frameId&&f.type==='POWER'&&f.entityId===action.entityId&&f.cardId===action.cardId),
  rally=causes.findIndex((f,i)=>i>outer&&f.entityId===action.target&&macawIds.has(f.cardId)&&f.triggerKeyword==='RALLY'),
  death=causes.findIndex((f,i)=>i>rally&&f.entityId===e.source.entityId&&f.cardId===e.source.cardId&&f.triggerKeyword==='DEATHRATTLE');
  if(expected[axis]===old[axis])return observed.current&&row[axis]===old[axis];
  return observed.current&&observed.channel==='PowerTaskList'&&observed.line>a.watermark&&observed.line<=b.watermark
   &&outer>=0&&rally>outer&&death>rally&&causes.slice(outer,death+1).every(f=>f.channel==='PowerTaskList'
    &&f.owner===action.rallyReplayExpected.context.playerId&&f.line>a.watermark&&f.line<=observed.line)
   &&[causes[outer],causes[rally],causes[death]].every(f=>f.completed===true);
 }));
}
function verifyMacawStage(proof,frameId,receivedAt,q){
 const frames=q.rallyResourceProof.rallyFrames.frames.filter(f=>f.shopStatChanges&&f.completed&&f.owner===q.rallyResourceProof.context.playerId
  &&f.channel==='PowerTaskList'&&f.parents.some(parent=>parent.frameId===frameId));
 if(!frames.length||frames.some(f=>f.entityId!==proof.source.entityId||f.cardId!==proof.source.cardId
  ||f.completedAtSource.line>=receivedAt))return false;
 const changes=frames.flatMap(f=>f.shopStatChanges).sort((a,b)=>a.line-b.line);
 return proof.before.every(row=>{
  const final=proof.after.find(r=>r.id===row.id&&r.cardId===row.cardId&&r.owner===row.owner);
  if(!final)return false;
  return ['ATK','HEALTH'].every(tag=>{
   const axis=tag==='ATK'?'attack':'health';
   let currentValue=row[axis];
   for(const change of changes.filter(c=>c.id===row.id&&c.tag===tag)){
    if(change.cardId!==row.cardId||change.owner!==row.owner||change.prev!==currentValue||!integer(change.value))return false;
    currentValue=change.value;
   }
   return final[axis]===currentValue;
  });
 });
}
function projectObservedCharisma(e,input,stages,result,cause,after,arrivals){
 const {ctx,cardFor,cards}=input,resources=_reqRallyMinionResource(),
  {makeSearchState,hashSearchState}=_reqStateSemantics(),
  observed=new Map(after.rallyResourceProof.generatedAcquisition.rows.map(row=>[row.id,row])),
  birthRows=arrivals.map(id=>observed.get(id));
 let worlds=[makeSearchState(ctx)];
 for(const {frameId,arrival}of stages){
  const next=new Map(),receivedAt=arrival?.zoneTransitions.find(z=>z.to==='HAND'&&cause(z)?.frameId===frameId)?.line??Infinity,
   actualBirths=birthRows.filter(row=>row.zoneTransitions?.some(z=>z.to==='PLAY'&&z.line<receivedAt&&cause(z)?.frameId===frameId)),
   departures=(result.consumedBoardCopies||[]).filter(row=>observed.get(row.id)?.zoneTransitions
    ?.some(z=>z.from==='PLAY'&&cause(z)?.frameId===frameId)).map(row=>row.id).sort();
  const merge=arrival&&result.merges?.find(group=>group.consumedIds.includes(arrival.id)
    &&observed.get(group.goldenId)?.zoneTransitions.some(z=>z.to==='HAND'&&cause(z)?.frameId===frameId)),
   golden=merge&&observed.get(merge.goldenId),
   ownedIds=merge&&merge.consumedIds.filter(id=>id!==arrival.id),
   mixed=merge&&merge.consumedIds.some(id=>observed.get(id)?.cardId==='BG26_175')
    &&merge.consumedIds.some(id=>observed.get(id)?.cardId!=='BG26_175');
  if(mixed&&(!integer(golden?.tags.ATK)||!integer(golden.tags.HEALTH)||golden.tags.HEALTH===0))return [];
  const observedArrival=arrival&&{id:arrival.id,...(merge?{merge:{golden,ownedIds,mixed}}:{})};
  for(const world of worlds){
   const oldIds=new Set(world.board.map(row=>row.id)),primaries=charismaNativeWorlds(world,e,cards);
   if(!primaries)return [];
   for(const primary of primaries){
    const {draft}=primary;
    if(e.shopDeathrattle){
     const shop=macawStage(world,e.targetEntityId,primary,cardFor);
     if(!shop||!verifyMacawStage(shop,frameId,receivedAt,after))continue;
    }
    if(!equal(draft.board.filter(row=>!oldIds.has(row.id)).map(row=>row.cardId),actualBirths.map(row=>row.cardId)))continue;
    if(!arrival){
     if(draft.hand.length===draft.handMax)next.set(hashSearchState(draft),draft);
     continue;
    }
    if(!resources.majorityPool(draft,cardFor)?.poolCardIds.includes(arrival.cardId))continue;
    const rewards=charismaArrivalWorlds(draft,e.targetEntityId,arrival.cardId,cards,null,observedArrival);
    if(!rewards)continue;
    for(const {draft:reward}of rewards){
     const afterReward=new Set(reward.board.map(row=>row.id));
     if(equal(departures,[...oldIds].filter(id=>!afterReward.has(id)).sort()))next.set(hashSearchState(reward),reward);
     if(next.size>2048)return [];
    }
   }
  }
  worlds=[...next.values()];
 }
 return worlds.map(draft=>({state:stateOf(draft,e.globalKeys),deity:deityFrame(draft),shop:shopRows(draft),
  nativeSummons:nativeSummonExpected(ctx,draft,e.targetEntityId)}));
}
function rallyResultMatches(e,root,actual,expected,summons,consumedIds=[],staged=false){
 const consumed=new Set(consumedIds),held=new Set(e.resource?.handBefore.map(row=>row.id)),
  originalHand=hand=>hand.filter(row=>held.has(row.id)&&!consumed.has(row.id));
 if(e.resource){
  actual={...actual,hand:originalHand(actual.hand)};
  if(expected)expected={...expected,hand:originalHand(expected.hand)};
 }
 if(consumed.size){
  if(!expected)return false;
  const positions=rows=>rows.map((row,i)=>({...row,position:i+1}));
  expected={...expected,board:positions(expected.board.filter(row=>!consumed.has(row.id))),
   hand:positions(expected.hand)};
  actual={...actual,board:positions(actual.board),hand:positions(actual.hand)};
 }
 if(summons){
  const old=new Set(root.board.map(row=>row.id));
  actual={...actual,board:actual.board.map(row=>{
   if(old.has(row.id))return row;
   const birth=expected?.board.find(r=>typeof r.id==='string'&&r.position===row.position&&r.cardId===row.cardId),
    floor=summons.summons.find(s=>s.tags.ZONE_POSITION===row.position)?.statBounds??{};
   return {...row,id:birth?.id,...(floor.attack&&row.attack>=birth?.attack?{attack:birth.attack}:{}),
    ...(floor.health&&row.health>=birth?.health?{health:birth.health}:{})};
  })};
 }
 return !staged&&e.selection==='admissible-not-probabilistic'?e.afterHashes?.includes(frameHash(actual)):equal(expected,actual);
}
function verify(action,before,after){const e=action.rallyReplayExpected,p=before?.rallyReplayProof,q=after?.rallyReplayProof;
 const resource=action.rallyResourceExpected&&_reqRallyMinionResource();
 if(resource&&!e)return resource.verify(action,before,after);
 const nativeSummons=e?.nativeSummons,actualAfter=q?.state;
 let receipt=null;
 const nativeProof=expected=>_reqTribalBattlecry().verifyNativeSummons(expected,before.nativeSummonProof,after.nativeSummonProof);
 const input=nativeSummons&&resource&&receiptInputs.get(p),
  useObserved=input&&actualAfter&&(e.charismaArrivalCallbacks||p.state.board.some(row=>!actualAfter.board.some(r=>r.id===row.id)));
 if(nativeSummons&&!useObserved&&!nativeProof(nativeSummons))return false;
 if(resource){
  const resourceAction={...action},known=new Set(before.nativeSummonProof?.knownEntityIds),attributedBoardArrivals=nativeSummons
   ?after.nativeSummonProof.board.filter(r=>r.creator===e.targetEntityId&&!known.has(r.id)).map(r=>r.id):[],
   resolveObserved=useObserved?(stages,result,cause)=>projectObservedCharisma(e,input,stages,result,cause,after,attributedBoardArrivals)
    .some(world=>nativeProof(world.nativeSummons)&&(!e.charismaArrivalCallbacks||equal(world.deity,q.arrivalDeity))
     &&(!e.shopDeathrattle||equal(world.shop,q.shopDeathrattle.rows.map(({observations,...row})=>row)))
     &&rallyResultMatches(e,p.state,actualAfter,world.state,world.nativeSummons,result.consumedIds,true)):null;
  if(!actualAfter||!equal(e.resource,action.rallyResourceExpected)
   ||!resource.verify(resourceAction,before,after,{attributedBoardArrivals,resolveObserved}))return false;
  receipt=resourceAction.generatedAcquisitionReceipt;
 }
 const confirmed=IDS.has(action.cardId)&&e?.sourceEntityId===action.entityId&&e.sourceCardId===action.cardId&&e.targetEntityId===action.target
  &&equal(e,p?.expected)&&equal(e.context,p.context)&&equal(e.context,q?.context)
  &&(!e.currentPair||equal(e.currentPair,p.currentPair)
   &&(receipt?.consumedIds.includes(e.targetEntityId)||equal(e.currentPair,q?.currentPair)))
  &&(resource||q.actor?.entityId===e.actor.entityId&&q.actor.cardId===e.actor.cardId&&q.actor.replays===e.actor.replays&&q.targetBound
   &&equal(e.repeatSources,q.repeat?.sources)&&e.count===e.actor.replays*q.repeat.count)
  &&Number.isSafeInteger(p.watermark)&&q.watermark>p.watermark
  &&before.gold===e.goldBefore&&after.gold===before.gold-e.cost&&equal(e.before,p.state)
  &&(!e.shopDeathrattle||useObserved||verifyMacawShop(action,p,q))
  &&(useObserved||rallyResultMatches(e,p.state,actualAfter,e.after,nativeSummons,receipt?.consumedIds));
 if(confirmed&&receipt)action.generatedAcquisitionReceipt=receipt;
 return confirmed;
}
module.exports={IDS,TARGETS,bound,actor,repeats,inspect,buildCandidates,validateAction,capture,verify};
