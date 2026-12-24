'use strict';
const seasonCards=require('../data/season-card-data');
const scriptSlots=require('../data/current-script-slots');
const poolView=require('../data/pool-view');
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
const _reqTripleReward = () => require('./triple-reward');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqActivationSpellPayout = () => require('./activation-spell-payout');
// Reuse the current replay actor, shared repeat entitlement and known spell
// payout inventory/valuation/arrival receipt. No projected hand becomes input.
const {isDeepStrictEqual:equal}=require('node:util'),runtime=require('./spell-runtime-context'),
 actorSource=require('./battlecry-replay-actor'),qualityReplay=require('./gem-quality-replay'),current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),repeats=require('./battlecry-repeat'),gems=require('../data/blood-gem-family');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const supplierIds=require('./end-turn-strategy').RESOURCE_SUPPLIER_IDS;
const randomSuppliers=new Set(['BG34_633','BG34_633_G','BG34_634t','BG34_634_Gt']),quantityCache=new Map();
const courierCounts={BG36_343:1,BG36_343_G:2},elementalCounts={BGS_123:1,TB_BaconUps_162:2};
const volumizerCounts={BG34_170:1,BG34_170_G:2};
const highkeeperCounts={BG34_319:1,BG34_319_G:2};
const seasonSuppliers={
 BG35_143:{cards:['BG35_149'],count:1},
 BG36_854:{cards:['BG36_624'],count:1},
 BG33_888:{cards:['BG20_GEM_DivineShield'],count:1,resourceType:'SPELL'},
 BG37_041:{cards:['BG37_900'],count:1},
 BG37_322:{cards:['BG37_320'],count:1},
 BG37_325:{cards:['BG28_897'],count:2,countSlot:1},
 BG37_016:{cards:['BG37_890','BG37_891','BG37_892','BG37_893'],count:1},
 BG37_514:{cards:['BG36_305'],count:1,resourceType:'MINION',selection:{kind:'fixed-minion'}},
 BG37_Giant_400:{cards:['BG37_311'],count:1},
 BG37_Giant_535:{cards:['BG36_303'],count:1},
 BG37_Giant_816:{cards:['BG20_GEM_Taunt','BG20_GEM_DivineShield','BG20_GEM_Reborn'],count:1,
  selection:{kind:'keyword-blood-gem',scope:'three current gem spell definitions; actual draw and order observed'}},
 BG37_Giant_830:{cards:['BG37_894'],count:1},
};
const seasonIds=new Set(Object.keys(seasonSuppliers).flatMap(id=>[id,id+'_G']));
const seasonData=ctx=>ctx.mode==='solo'?seasonCards.seasonCardData(ctx.game?.clientBuild??ctx.clientBuild):null;
for(const id of seasonIds)supplierIds.add(id);
for(const id of [...randomSuppliers,...Object.keys(courierCounts),...Object.keys(elementalCounts),...Object.keys(volumizerCounts),...Object.keys(highkeeperCounts)])supplierIds.add(id);
function seasonResource(ctx,source){
 const season=seasonData(ctx),golden=source.cardId.endsWith('_G'),rule=seasonSuppliers[source.cardId.replace(/_G$/,'')],
  card=season?.card(source.cardId);
 const resourceType=rule.resourceType??(rule.selection?.kind==='keyword-blood-gem'?'SPELL':'TAVERN_SPELL');
 const productType={MINION:'Minion',SPELL:'Spell',TAVERN_SPELL:'Battleground_spell'}[resourceType];
 if(!card?.mechanics?.includes('BATTLECRY')||!rule.cards.every(id=>season.card(id)?.type===productType))return null;
 const count=rule.count*(golden?2:1);
 if(rule.countSlot&&scriptSlots.read(source,rule.countSlot).value!==count)return null;
 const clientBuild=seasonCards.SEASON_15_BUILD;
 return rule.cards.length===1&&resourceType!=='MINION'?{cardId:rule.cards[0],count,clientBuild,...(rule.countSlot?{countSlot:rule.countSlot}:{})}:
  {cardId:null,count,clientBuild,resourceType,poolCardIds:rule.cards,
   selection:rule.selection??{kind:'elemental-invocation',scope:'four fixed spell definitions; actual draw and order observed'}};
}
function volumizerResource(ctx,source,cardFor){
 const poolCardIds=[...require('./volumizer-first-use').IDs].filter(id=>!id.endsWith('_G')).sort();
 if(!Number.isInteger(ctx.tier)||ctx.tier<2||ctx.tier>7||!poolCardIds.every(id=>resourceDefinitionBound(id,cardFor)
  &&cardFor(id).techLevel===2&&cardFor(id).mechanics.includes('MAGNETIC')))return null;
 return {cardId:null,count:volumizerCounts[source.cardId],resourceType:'MINION',poolCardIds,
  selection:{kind:'magnetic-volumizer',scope:'fixed ordinary Volumizer identities; draw and merge observed'}};
}
function elementalResource(ctx,source,cardFor){
 // The pinned pool bounds eligibility; the live draws and sampling are unobserved.
 const season=seasonData(ctx),clientBuild=season?.clientBuild;
 const poolCardIds=season
  ?poolView.buildPoolView({clientBuild,mode:'solo',source:'shop-minion',tier:7}).cards
   .filter(row=>row.races.includes('ELEMENTAL')||row.races.includes('ALL')).map(row=>row.cardId)
  :require('./rally-minion-resource').tribePool(['ELEMENTAL'],7,cardFor);
 if(!poolCardIds.length)return null;
 return {cardId:null,count:elementalCounts[source.cardId],resourceType:'MINION',poolCardIds,...(season?{clientBuild}:{}),
  selection:{kind:'random-elemental',race:'ELEMENTAL',scope:'fixed-tribe-eligibility-bound; sampling unobserved'}};
}
function highkeeperResource(ctx,source){
 const season=seasonData(ctx);
 if(!season)return null;
 const clientBuild=season.clientBuild,tier=6,lobby=ctx.shopObservedTribes??ctx.game?.availableRaces;
 const poolCardIds=poolView.buildPoolView({clientBuild,mode:'solo',source:'shop-minion',tier,
  lobbyTribes:lobby?.length?lobby:null}).cards.filter(row=>row.tier===tier).map(row=>row.cardId);
 if(!poolCardIds.length)return null;
 return {cardId:null,count:highkeeperCounts[source.cardId],resourceType:'MINION',poolCardIds,clientBuild,
  selection:{kind:'random-tier-minion',tier,scope:'current Tier 6 eligibility; actual draws and merge observed'}};
}
function goldenTierResource(ctx,source){
 const tier=scriptSlots.read(source,1).value;
 if(!Number.isInteger(tier)||tier<1||tier>7)return null;
 const clientBuild=ctx.game?.clientBuild??ctx.clientBuild,mode=ctx.mode==='solo'?'solo':'duos';
 const catalog=(seasonCards.seasonCardData(clientBuild)?.catalog??_modDataCardCatalog).records;
 const poolCardIds=poolView.buildPoolView({clientBuild,mode,source:'shop-minion',tier,lobbyTribes:null})
  .cards.filter(row=>row.tier===tier).map(row=>catalog[row.cardId].identity.goldenId).filter(Boolean).sort();
 if(!poolCardIds.length)return null;
 return {cardId:null,count:courierCounts[source.cardId],resourceType:'MINION',poolCardIds,
  selection:{kind:'golden-tier',tier,scope:'frozen-positive-tier-catalog; actual pool and probabilities unobserved'}};
}
function randomResource(ctx,e,cardFor){
 const minion=e.cardId==='BG34_633'||e.cardId==='BG34_633_G',api=require('./sdk-end-turn').sdk(ctx),
  cost=minion?null:scriptSlots.read(e,1).value,
  mode=['solo','duos'].includes(ctx.mode)?ctx.mode:null;
 if(!minion&&!integer(cost))return null;
 const pool=minion?[...api.chromadrakeIds].sort():poolView
  .tavernSpellCandidates({clientBuild:ctx.game?.clientBuild??ctx.clientBuild,mode,printedCost:cost}).cardIds;
 if(!pool.length)return null;
 let count=quantityCache.get(e.cardId);
 if(count==null){
  const requests=[],oldAdd=api.handInventory.addCardsInHand,oldPick=api.random.pickRandom;
  try{api.handInventory.addCardsInHand=(_hero,_board,ids)=>requests.push(...ids);api.random.pickRandom=xs=>xs[0];
   api.mappings[e.cardId].battlecry({cardId:e.cardId},{hero:{},board:[],gameState:{cardsData:{getTwoCostBattlegroundsSpellIdsImplemented:()=>pool}}});
  }finally{api.handInventory.addCardsInHand=oldAdd;api.random.pickRandom=oldPick;}
  count=requests.length;quantityCache.set(e.cardId,count);
 }
 return {cardId:null,count,resource:minion?'多彩幼龙':'随机酒馆法术',resourceType:minion?'MINION':'TAVERN_SPELL',poolCardIds:pool,
  selection:minion?{kind:'chromadrake',scope:'fixed-SDK-explicit-pool'}:{kind:'tavern-spell-cost',cost,
   scope:'frozen-positive-shop-spell-eligibility-bound; no complete live pool or probabilities',mode,
   ...(mode==null?{poolModes:['solo','duos'],poolScope:'mode-unresolved-superset'}:{})}};
}
function resourceFields(ctx,resource,requested,arrivals){
 const version=resource.clientBuild?{clientBuild:resource.clientBuild}:{};
 if(!resource.poolCardIds)return {generatedCardId:resource.cardId,primaryPrinted:primaryPrinted(resource),...version};
 const minion=resource.resourceType==='MINION',copies=require('./copy-eligibility'),merge=minion&&resource.selection.kind!=='golden-tier'
  &&resource.poolCardIds.some(cardId=>copies.copyEligibility({cardId},ctx.cardFor).eligible&&(!ctx.heroCardId
    ||copies.eligibleCopies([...(ctx.board||[]),...ctx.hand],cardId,ctx.cardFor).length+requested>=copies.requiredCopies(ctx,{cardId},ctx.cardFor)));
 return {generatedCardId:null,primaryPrinted:null,resourceType:resource.resourceType,poolCardIds:resource.poolCardIds,selection:resource.selection,...version,
  ...(minion?{heroCardId:ctx.heroCardId??null,automaticMergePossible:merge,burned:merge?null:requested-arrivals,
   burnedBounds:{min:merge?0:requested-arrivals,max:requested-arrivals}}: {})};
}
const primaryPrinted=resource=>resource.cardId==='BG28_503'?{attack:0,health:3}:resource.cardId==='BG32_337'?{attack:1,health:1}:resource.cardId==='BG35_910'?{attack:4,health:4}:null;
const resourceName=(e,lookup)=>e.generatedCardId?(lookup(e.generatedCardId)?.name||e.generatedCardId)
 :e.selection?.kind==='golden-tier'?`${e.selection.tier}星金色随从`:e.selection?.kind==='random-elemental'?'随机元素随从'
 :e.selection?.kind==='random-tier-minion'?String(e.selection.tier)+'星随从'
 :e.selection?.kind==='fixed-minion'?(lookup(e.poolCardIds[0])?.name??e.poolCardIds[0])
 :e.selection?.kind==='magnetic-volumizer'?'随机磁力扩音机'
 :e.selection?.kind==='keyword-blood-gem'?'随机额外关键词鲜血宝石'
 :e.resourceType==='MINION'?'随机多彩幼龙':'随机酒馆法术';
const rewardIds={'triple-discover':['TB_BaconShop_Triples_01',59604],'hero-coin':['BG28_810',104436]};
function rewardDefinition(reward,cardFor){
 if(typeof cardFor!=='function')return false;
 const pair=rewardIds[reward?.kind],c=pair&&cardFor(pair[0]),f=pair&&_modDataCardCatalog.records[pair[0]];
 return !!c&&c.id===pair[0]&&c.dbfId===pair[1]&&c.set==='Battlegrounds'
  &&['Spell','Battleground_spell'].includes(c.type)&&c.text===(f.printed.templateText??f.printed.text);
}
function rewardCardMatches(reward,row){
 return row.cardId===rewardIds[reward?.kind]?.[0]
  &&(row.cardType==='SPELL'||reward.kind==='hero-coin'&&row.cardType==='BATTLEGROUND_SPELL');
}
function jointReward(source,ctx,cardFor,requested,room){
 const reward=_reqTripleReward().earnedGoldenReward(source,ctx,{getCard:cardFor});
 // A witnessed shop transformation establishes a golden body but does not itself prove a reward delivery.
 const form=source.shopGoldenChange,normal=_modDataCardCatalog.records[source.cardId]?.identity.normalId;
 if(!reward.handSlots&&form?.to===source.cardId&&form.from===normal&&form.owner===ctx.playerId&&rewardDefinition(reward,cardFor)){
  const without=Math.min(requested,room),withReward=Math.min(requested+1,room);
  const outcomes=[{primaryArrivals:without,rewardArrivals:0}];
  if(withReward>0)outcomes.push({primaryArrivals:withReward-1,rewardArrivals:1});
  return {schema:'physical-resource-reward-capacity/v1',reward,cardId:rewardIds[reward.kind][0],dbfId:rewardIds[reward.kind][1],
   optional:true,totalArrivals:without,outcomes,scope:'independent helper optional; zero reward value until arrival'};
 }
 if(!reward.handSlots)return null;
 if(!rewardDefinition(reward,cardFor)||reward.handSlots!==1)return false;
 const totalArrivals=Math.min(requested+1,room),outcomes=[0,1].flatMap(rewardArrivals=>{
  const primaryArrivals=totalArrivals-rewardArrivals;
  return primaryArrivals>=0&&primaryArrivals<=requested&&rewardArrivals<=1
   &&(totalArrivals===requested+1?rewardArrivals===1:true)?[{primaryArrivals,rewardArrivals}]:[];
 });
 return {schema:'physical-resource-reward-capacity/v1',reward,cardId:rewardIds[reward.kind][0],dbfId:rewardIds[reward.kind][1],
  totalArrivals,outcomes,scope:'complete capacity allocations; source order unobserved; no assigned probabilities'};
}
function supplyRule(ctx,source,cardFor){
 if(seasonIds.has(source.cardId)&&(source.cardId.replace(/_G$/,'')!=='BG33_888'||seasonData(ctx)))
  return seasonResource(ctx,source);
 if(highkeeperCounts[source.cardId])return highkeeperResource(ctx,source);
 if(volumizerCounts[source.cardId])return volumizerResource(ctx,source,cardFor);
 if(courierCounts[source.cardId])return goldenTierResource(ctx,source);
 if(elementalCounts[source.cardId])return elementalResource(ctx,source,cardFor);
 if(randomSuppliers.has(source.cardId))return randomResource(ctx,source,cardFor);
 return require('./end-turn-strategy').knownBattlecryResource(source,cardFor);
}
function supplier(ctx,e,cardFor,{zone='PLAY'}={}){
 if(!supplierIds.has(e?.cardId)||!current.visible(e,{zones:[zone]})
  ||e.tags.CONTROLLER!==ctx.playerId||e.tags.CARDTYPE!=='MINION'
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false)return null;
 const resource=supplyRule(ctx,e,cardFor),season=resource?.clientBuild?seasonData(ctx):null,
  c=season?season.card(e.cardId):cardFor(e.cardId),f=(season?.catalog.records??_modDataCardCatalog.records)[e.cardId];
 const slot=resource?.countSlot===1?resource.count:resource?.selection?.cost??resource?.selection?.tier;
 const texts=c?[c.text,...(slot!=null?[c.text.replace('{0}',String(slot))]:[])]:[];
 if(!resource||c?.dbfId!==f?.identity.dbfId||c.text!==(f.printed.templateText??f.printed.text)
  ||e.tags.CARDTEXT!=null&&(!current.currentTag(e,'CARDTEXT')||!texts.includes(e.tags.CARDTEXT)))return null;
 return resource;
}
function supplyCount(ctx,resource,repeats,cardFor){
 const primaryRequested=resource.count*repeats;
 if(!gems.isGem(resource.cardId)&&resource.selection?.kind!=='keyword-blood-gem')return {requested:primaryRequested};
 const copies=gems.copyRequests(ctx,cardFor,primaryRequested);
 if(!copies)return null;
 return {requested:primaryRequested+copies.additionalRequested,
  ...(copies.sources.length?{bloodGemCopies:copies}:{})};
}
// A physical play frees its own hand slot before producing cards. Keep the
// same known-arrival contract as replay; never invent actionable spell IDs.
function forecastPlay(ctx,sourceId,cardFor){
 const source=ctx.hand?.find(e=>e.id===sourceId),
  planning=['BG34_682','BG34_682_G'].includes(source?.cardId)&&integer(source.id)&&source.id>0
   &&source.generated!==true&&source.projectionOnly!==true;
 return inspectPlay(ctx,sourceId,cardFor,{planning});
}
function inspectPlay(ctx,sourceId,cardFor,{planning=false}={}){
 const context=runtime.stamp(ctx),source=ctx.hand?.find(e=>e.id===sourceId),
  resource=supplier(ctx,source,cardFor,{zone:'HAND'}),hand=ctx.hand||[],max=ctx.handMax;
 if(!context||!resource||!Number.isFinite(ctx.gold)||!integer(max)||!max||hand.length>max
  ||new Set(hand.map(e=>e.id)).size!==hand.length
  ||hand.some(e=>(!integer(e.id)||!e.id)&&!(planning&&e.generated===true&&e.projectionOnly===true)
   ||!e.cardId||e.tags.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND'))return null;
 const repeat=repeats.battlecryRepeats(ctx,cardFor,{source});if(repeat.status!=='known')return null;
 const supply=supplyCount(ctx,resource,repeat.count,cardFor);if(!supply)return null;
 const {requested}=supply,room=max-hand.length+1,joint=jointReward(source,ctx,cardFor,requested,room);
 if(joint===false)return null;
 const arrivals=joint?Math.min(...joint.outcomes.map(o=>o.primaryArrivals)):Math.min(requested,room),row=_reqActivationSpellPayout().handRow;
 const expected={schemaVersion:1,mode:'resource-battlecry-play',context,sourceEntityId:sourceId,sourceCardId:source.cardId,
  targetEntityId:sourceId,targetCardId:source.cardId,generationSourceEntityId:sourceId,owner:ctx.playerId,cost:0,
  count:repeat.count,repeatSources:repeat.sources,consumed:repeat.consumed,...supply,arrivals,burned:requested-arrivals,
  // A projected neighbour occupies capacity but cannot bind a real receipt.
  ...(planning&&hand.some(e=>e.projectionOnly===true)?{planningOnly:true,executionAuthority:false,knownDeployment:{entityId:source.id,cardId:source.cardId,sourceZone:'HAND'}}:{}),
  handMax:max,handBefore:hand.map(row).sort((a,b)=>a.id-b.id),goldBefore:ctx.gold,
  ...resourceFields({...ctx,cardFor},resource,requested,arrivals),rewardCount:arrivals,
  ...(joint?{jointReward:joint,...(joint.optional?{burned:null,burnedBounds:{min:requested-Math.max(...joint.outcomes.map(o=>o.primaryArrivals)),max:requested-arrivals}}:{})}:{}),
  scope:'physical Battlecry production; source leaves hand first; actual arrivals require fresh observation'};
 const resources=require('./played-minion-resource').inspect(ctx,source,{getCard:cardFor}),
  shared=resources.status!=='observation_boundary'?_reqResourcePaymentJoin().planPhysicalResources(ctx,expected,resources.sources,
   joint?{outcomesForRoom:remaining=>jointReward(source,ctx,cardFor,requested,remaining)}:{}):null;
 if(!shared)return expected;
 const counts=shared.allocations.map(row=>row.primaryArrivals.reduce((n,p)=>n+p.count,0));
 return {...expected,physicalResourceJoin:shared,paymentCapacityDependent:true,arrivals:Math.min(...counts),
  rewardCount:Math.min(...counts),burned:null,burnedBounds:{min:requested-Math.max(...counts),max:requested-Math.min(...counts)}};
}
function decoratePlay(candidate,ctx,cards){
 if(candidate.action.kind!=='play'||candidate.action.target!=null||!supplierIds.has(candidate.addBoard?.cardId))return candidate;
 const lookup=id=>cards?.getCard?.(id,false),expected=node=>forecastPlay(node,candidate.action.entityId,lookup);
 const bind=(node,options)=>{const e=expected(node),a=candidate.actionForState?candidate.actionForState(node,options):candidate.action;
  return e&&a?{...a,battlecryReplayExpected:e,reason:`打出随从腾出手牌位，获取${e.arrivals}张${resourceName(e,lookup)}；到账后按实际机制与用途重算`}:null;};
 // A prospective shop play is bound only after the real buy transition.
 const initial=bind(ctx);
 if(!initial&&ctx.hand?.some(e=>e.id===candidate.action.entityId))return candidate;
 return {...candidate,action:initial??candidate.action,actionForState:bind,terminal:true,utility:0,
  modelBoundary:'known-spell-production-requires-source-attributed-arrival',
  validate:node=>(!candidate.validate||candidate.validate(node))&&!!expected(node),apply:(draft,node)=>{
   const e=expected(node);if(!e||candidate.apply?.(draft,node)===false)return false;
   draft.flags={...draft.flags,activated:{...draft.flags?.activated,[e.sourceEntityId]:true},knownSpellPayoutObservationRequired:{expected:e}};
   if(e.jointReward&&!e.jointReward.optional){
    const p=draft.flags.tripleRewardProjection;
    if(p?.stage!=='golden-play'||!equal(p.reward,e.jointReward.reward))return false;
    draft.flags={...draft.flags,tripleRewardProjection:{...p,rewardValueOwner:'known-spell-payout',jointArrivalCount:e.jointReward.totalArrivals}};
   }
   if(e.consumed.length)draft.trinkets=(draft.trinkets||[]).map(t=>e.consumed.some(s=>s.entityId===t.id)
    ?{...t,scriptDataNum1:0,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0}}:t);
   return true;
  }};
}
function inspect(ctx,sourceId,targetId,cardFor){
 const context=runtime.stamp(ctx),source=actorSource.findSource(ctx,sourceId),target=ctx.board?.find(e=>e.id===targetId),
  actor=source&&actorSource.sourceBinding(ctx,source,cardFor),resource=supplier(ctx,target,cardFor),hand=ctx.hand||[],max=ctx.handMax;
 if(!context||!actor||!resource||sourceId===targetId||!Number.isFinite(ctx.gold)||ctx.gold<actor.cost
  ||!integer(max)||max===0||hand.length>max||new Set(hand.map(e=>e.id)).size!==hand.length
  ||hand.some(e=>!integer(e.id)||!e.id||!e.cardId||e.tags.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND'))return null;
 const repeat=repeats.battlecryRepeats(ctx,cardFor,{replays:actor.replays,source:target});if(repeat.status!=='known')return null;
 const supply=supplyCount(ctx,resource,repeat.count,cardFor);if(!supply)return null;
 const {requested}=supply,arrivals=Math.min(requested,max-hand.length),row=_reqActivationSpellPayout().handRow;
 const payment=_reqResourcePaymentJoin().planPrimary(ctx,actor.cost,{kind:'resource-replay',entityId:sourceId,cardId:actor.cardId,
  creatorId:targetId,count:arrivals},cardFor);if(payment.status!=='bound')return null;
 return {schemaVersion:1,mode:'resource-battlecry-replay',context,sourceEntityId:sourceId,sourceCardId:actor.cardId,
  targetEntityId:targetId,targetCardId:target.cardId,generationSourceEntityId:targetId,owner:ctx.playerId,actor,cost:actor.cost,
  count:repeat.count,repeatSources:repeat.sources,consumed:repeat.consumed,...supply,
  arrivals,burned:requested-arrivals,handMax:max,handBefore:hand.map(row).sort((a,b)=>a.id-b.id),goldBefore:ctx.gold,
  ...(arrivals===0?{zeroArrivalUse:true}:{}),
  ...(payment.join.variablePrimaryCount?{paymentCapacityDependent:true}:{}),
  ...resourceFields({...ctx,cardFor},resource,requested,arrivals),rewardCount:arrivals,
  scope:'current known resource quantity; actual generated strength and legal use require fresh observation'};
}
function steps({action,entity,runtime:activation,ctx,brain}){
 const cardFor=id=>brain.card(id),knownQuality=(action.targets||[]).flatMap(target=>{
  const e=qualityReplay.inspect(ctx,entity.id,target,cardFor);return e&&e.actor.cost===activation.cost?[{target,cost:activation.cost}]:[];
 });
 return [...knownQuality,...[...new Set(action.targets||[])].flatMap(target=>{
  const e=inspect(ctx,entity.id,target,cardFor);return e&&e.cost===activation.cost?[{target,cost:e.cost,battlecryReplayExpected:e}]:[];
 })];
}
function bindCandidate(candidate,ctx,brain){
 if(!actorSource.matchesAction(candidate.action))return null;
 const cardFor=id=>brain.card(id),expected=node=>inspect(node,candidate.action.entityId,candidate.action.target,cardFor),initial=expected(ctx);
 if(!initial||initial.cost!==candidate.cost)return null;
 const bind=node=>{const e=expected(node);return e?{...candidate.action,battlecryReplayExpected:e,
   ...actorSource.actionFields(e.actor,candidate.action),reason:`重触发当前战吼获取${e.arrivals}张${resourceName(e,cardFor)}；实际到账后重算`}:null;};
 return {...candidate,action:bind(ctx),actionForState:bind,utility:0,terminal:true,
  modelBoundary:'known-spell-production-requires-source-attributed-arrival',
  validate:node=>!node.flags?.activated?.[candidate.action.entityId]&&!!expected(node),apply:(draft,node)=>{
   const e=expected(node);if(!e||e.cost!==initial.cost||node.flags?.activated?.[e.sourceEntityId])return false;
   draft.flags={...draft.flags,activated:{...draft.flags?.activated,[e.sourceEntityId]:true},knownSpellPayoutObservationRequired:{expected:e}};
   if(e.consumed.length)draft.trinkets=(draft.trinkets||[]).map(t=>e.consumed.some(s=>s.entityId===t.id)
    ?{...t,scriptDataNum1:0,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0}}:t);
   return true;
  }};
}
// Deployment continuations reuse the same typed replay producers as live
// Activate candidates, including quality, tribal and random Bounty variants.
function buildCandidates({action,entity,ctx,brain,durationMs}){
 const actor=actorSource.sourceBinding(ctx,entity,id=>brain.card(id));
 if(!actor||!actorSource.matchesAction(action))return [];
 const out=[...require('./bounty-supply').buildReplayCandidates({action,entity,ctx,brain,durationMs}),
  ...require('./shudderwock-replay').buildUpgradeDiscountCandidates({action,entity,ctx,brain,durationMs}),
  ...require('./tribal-battlecry-replay').buildCandidates({action,entity,ctx,brain,durationMs})];
 for(const step of steps({action,entity,runtime:{cost:actor.cost},ctx,brain})){
  const candidate={action:{...action,target:step.target,targetZone:'PLAY'},cost:step.cost,durationMs},
   bound=step.battlecryReplayExpected?bindCandidate(candidate,ctx,brain):qualityReplay.bindCandidate(candidate,ctx,brain);
  if(bound)out.push(bound);
 }
 return out;
}
function pendingBound(ctx,e,cardFor){
 if(e?.planningOnly===true)return false;
 if(equal(ctx.flags?.resourceBattlecryNativeApplied?.expected,e))return false;
 const resource=supplier(ctx,ctx.board?.find(s=>s.id===e.targetEntityId&&s.cardId===e.targetCardId),cardFor);
 if(!resource||e.generatedCardId!==resource.cardId||!equal(e.primaryPrinted,primaryPrinted(resource))
  ||!equal(e.poolCardIds,resource.poolCardIds)||!equal(e.selection,resource.selection)||e.resourceType!==resource.resourceType)return false;
 if(e.mode==='resource-battlecry-play')return e.sourceEntityId===e.targetEntityId
  &&e.sourceCardId===e.targetCardId;
 return e.mode==='resource-battlecry-replay'&&actorSource.IDS.has(e.sourceCardId)
  &&actorSource.findSource(ctx,e.sourceEntityId)?.cardId===e.sourceCardId;
}
function nativePlayBinding(ctx,action,cards){
 const e=action?.battlecryReplayExpected,cardFor=cid=>cards?.getCard?.(cid,false);
 return action?.kind==='play'&&action.target==null&&e?.mode==='resource-battlecry-play'
  &&e.resourceType==='MINION'&&e.selection?.kind==='chromadrake'&&e.automaticMergePossible===true
  &&e.planningOnly!==true&&!!e.heroCardId&&e.heroCardId===ctx.heroCardId
  &&equal(e,inspectPlay(ctx,action.entityId,cardFor))?e:null;
}
function nativeEndTurnBinding(ctx,sourceId,cardFor){
 const source=ctx.board?.find(e=>e.id===sourceId),resource=supplier(ctx,source,cardFor),context=runtime.stamp(ctx);
 if(!context||!ctx.heroCardId||resource?.resourceType!=='MINION'||resource.selection?.kind!=='chromadrake')return null;
 return {mode:'resource-battlecry-end-turn',context,sourceEntityId:sourceId,sourceCardId:source.cardId,
  owner:ctx.playerId,heroCardId:ctx.heroCardId,poolCardIds:resource.poolCardIds,requestedPerTrigger:resource.count};
}
function nativeArrivalBound(ctx,generation,cardId,cards){
 const end=ctx.flags?.nativeEndTurnResourceBattlecryExpected;
 if(end?.sourceEntityId===generation?.sourceEntityId&&end.sourceCardId===generation.sourceCardId)
  return generation.scope==='native-resource-battlecry-arrival'&&generation.owner===ctx.playerId
   &&end.poolCardIds.includes(cardId)&&equal(end,nativeEndTurnBinding(ctx,end.sourceEntityId,cid=>cards?.getCard?.(cid,false)));
 const e=ctx.flags?.knownSpellPayoutObservationRequired?.expected;
 return generation?.scope==='native-resource-battlecry-arrival'&&generation.owner===ctx.playerId
  &&e?.mode==='resource-battlecry-play'&&e.resourceType==='MINION'&&e.selection?.kind==='chromadrake'
  &&e.sourceEntityId===generation.sourceEntityId&&e.sourceCardId===generation.sourceCardId
  &&e.owner===ctx.playerId&&e.heroCardId===ctx.heroCardId&&e.poolCardIds?.includes(cardId)
  &&equal(e.context,runtime.stamp(ctx))&&pendingBound(ctx,e,cid=>cards?.getCard?.(cid,false));
}
function applyNativePlay(before,draft,candidate,cards){
 if(!candidate.playedDragonBound||candidate.playedDragonSkip)return null;
 const expected=nativePlayBinding(before,candidate.action,cards);if(!expected)return null;
 if(!equal(draft.flags?.knownSpellPayoutObservationRequired?.expected,expected))return {status:'observation-boundary',reason:'resource-battlecry-native-source-unbound'};
 const source=draft.board.find(e=>e.id===expected.sourceEntityId&&e.cardId===expected.sourceCardId),
  result=require('./sdk-end-turn').project(draft,source,{cards,random:candidate.playedDragonRandom,
   primaryResourceBattlecry:expected});
 if(result.status==='modeled')draft.flags={...draft.flags,resourceBattlecryNativeApplied:{expected}};
 return result;
}
// Only the body is closed here; its payout still needs the original arrival
// receipt. A shop body additionally needs its actual known purchase prefix.
function deploymentResourceType(resource){
 if(resource?.poolCardIds){
  if(!Array.isArray(resource.poolCardIds)||!resource.poolCardIds.length)return null;
  if(resource.resourceType==='TAVERN_SPELL'||resource.resourceType==='SPELL')return 'SPELL';
  return resource.resourceType==='MINION'&&['chromadrake','golden-tier','random-elemental','magnetic-volumizer','random-tier-minion','fixed-minion'].includes(resource.selection?.kind)?'MINION':null;
 }
 const catalog=seasonCards.seasonCardData(resource?.clientBuild)?.catalog??_modDataCardCatalog,
  product=catalog.records[resource?.generatedCardId??resource?.cardId];
 return ['SPELL','BATTLEGROUND_SPELL'].includes(product?.printed.type)?'SPELL':null;
}
function fixedSpellDeployment(action,root,{candidate=false}={}){
 const expected=action?.battlecryReplayExpected,type=deploymentResourceType(expected);
 return action?.kind==='play'&&action.target==null&&!action.magneticOnly&&!action.sacrificesFriendly
  &&expected?.schemaVersion===1&&expected.mode==='resource-battlecry-play'&&expected.planningOnly!==true
  &&supplierIds.has(action.cardId)
  &&expected.sourceEntityId===action.entityId&&expected.sourceCardId===action.cardId
  &&expected.targetEntityId===action.entityId&&expected.targetCardId===action.cardId
  &&expected.generationSourceEntityId===action.entityId&&expected.owner===root.playerId&&expected.cost===0
  &&equal(expected.context,runtime.stamp(root))
  &&(type==='SPELL'||type==='MINION'&&(expected.automaticMergePossible===false
    ||candidate&&expected.automaticMergePossible===true));
}
function ownedDeploymentSource(action,root){
 const held=root.hand?.find(e=>e.id===action?.entityId&&e.cardId===action.cardId),raw=held&&(root.entities?.get?.(held.id)??held);
 return !!held&&integer(held.id)&&held.id>0&&held.generated!==true&&held.projectionOnly!==true
  &&raw.cardId===held.cardId&&raw.generated!==true&&raw.projectionOnly!==true
  &&raw.tags?.CONTROLLER===root.playerId&&raw.tags.CARDTYPE==='MINION'&&raw.tags.ZONE==='HAND';
}
function fixedDiscoveryDeployment(action,root){
 const expected=action?.battlecryDiscoveryExpected;
 return action?.kind==='play'&&action.target==null&&!action.magneticOnly&&!action.sacrificesFriendly
  &&!!expected&&expected.sourceEntityId===action.entityId&&expected.sourceCardId===action.cardId
  &&require('./triple-discovery-receipt').isBattlecryDiscover(action.cardId,root.clientBuild??root.game?.clientBuild,root.mode==='solo')
  &&equal(expected.context,runtime.stamp(root));
}
function ownedSpellDeployment(action,root){
 return (fixedSpellDeployment(action,root)||fixedDiscoveryDeployment(action,root))&&ownedDeploymentSource(action,root);
}
function shopSpellDeployment(action,root,cards){
 const source=root.shop?.find(e=>e.id===action?.entityId&&e.cardId===action.cardId),raw=source&&(root.entities?.get?.(source.id)??source);
 if(action?.kind!=='play'||action.target!=null||action.magneticOnly||action.sacrificesFriendly
  ||!source||!integer(source.id)||!source.id||source.generated===true||source.projectionOnly===true
  ||raw.cardId!==source.cardId||raw.generated===true||raw.projectionOnly===true
  ||!integer(root.botPlayerId)||!root.botPlayerId||root.botPlayerId===root.playerId
  ||raw.tags?.CONTROLLER!==root.botPlayerId||raw.tags.CARDTYPE!=='MINION'||!current.visible(raw,{zones:['PLAY']}))return false;
 if(action.battlecryReplayExpected)return fixedSpellDeployment(action,root);
 const cardFor=id=>(cards??root.cards)?.getCard?.(id,false),
  resource=supplierIds.has(source.cardId)&&supplyRule(root,source,cardFor),season=resource?.clientBuild?seasonData(root):null,
  card=season?season.card(source.cardId):cardFor(source.cardId),fixed=(season?.catalog.records??_modDataCardCatalog.records)[source.cardId];
 // This enables proof recording only. The purchased play must later bind its
 // typed payout, including an explicit no-merge result for a minion pool.
 return !!resource&&card?.dbfId===fixed?.identity.dbfId&&card.text===(fixed.printed.templateText??fixed.printed.text)
  &&deploymentResourceType(resource)!=null;
}
function spellDeploymentCandidate(candidate,root,cards){
 return candidate?.addBoard!=null&&candidate.addBoard.id===candidate?.action?.entityId&&candidate.addBoard.cardId===candidate.action.cardId
  // A real preceding sale may remove a matching copy. This records an address
  // to compare; only the rebound no-merge contract can close its body later.
  &&((fixedSpellDeployment(candidate.action,root,{candidate:true})||fixedDiscoveryDeployment(candidate.action,root))
   &&ownedDeploymentSource(candidate.action,root)
   ||shopSpellDeployment(candidate.action,root,cards));
}
function deploymentPurchase(line,root){
 const steps=line?.steps,rows=line?.foundationProof?.steps,action=steps?.at(-1);
 if(steps?.length!==3||steps[0].kind!=='sell'||steps[1].kind!=='buy'
  ||steps[1].entityId!==action.entityId||steps[1].cardId!==action.cardId||rows?.length!==3
  ||rows.slice(0,2).some(row=>row.known!==true)
  ||rows[0].boardSize!==root.board.length-1||rows[1].boardSize!==rows[0].boardSize
  ||rows[0].handSize!==root.hand.length||rows[1].handSize!==root.hand.length+1
  ||!Number.isFinite(rows[1].cost)||rows[1].cost<0||rows[1].cost>rows[0].gold
  ||rows[1].gold!==rows[0].gold-rows[1].cost+rows[1].gainGold)return null;
 return {stepIndex:1,entityId:action.entityId,cardId:action.cardId,owner:root.botPlayerId,
  cost:rows[1].cost,goldBefore:rows[0].gold,goldAfter:rows[1].gold};
}
function deploymentProof(action,root,boardSize,handSize,purchase=null){
 const discovery=action.battlecryDiscoveryExpected;
 return {context:(discovery??action.battlecryReplayExpected).context,
  source:{entityId:action.entityId,cardId:action.cardId,owner:root.playerId},
  initial:{boardSize:root.board.length,handSize:root.hand.length},final:{boardSize,handSize},...(purchase?{purchase}:{}),
  soleObservationRequired:discovery?'conditionedOpportunityObservationRequired':'knownSpellPayoutObservationRequired'};
}
function hasClosedDeploymentProof(action,root,row,plan=null){
 const held=ownedSpellDeployment(action,root),purchase=!held&&shopSpellDeployment(action,root)&&deploymentPurchase(plan,root);
 return (held||!!purchase)&&row?.boardSize>=root.board.length
  &&row.handSize===root.hand.length-(held?1:0)
  &&equal(row.ownedSpellDeployment,deploymentProof(action,root,row.boardSize,row.handSize,purchase||null));
}
function closedDeploymentProof(line,root){
 const action=line.steps?.at(-1),discovery=action?.battlecryDiscoveryExpected,expected=action?.battlecryReplayExpected,proof=expected?.knownDeployment,
  state=line.semanticState,legacy=expected?.planningOnly===true&&expected.executionAuthority===false&&proof?.sourceZone==='HAND',
  held=root.hand?.find(e=>e.id===(legacy?proof.entityId:action?.entityId)&&e.cardId===(legacy?proof.cardId:action?.cardId)),
  owned=ownedSpellDeployment(action,root),purchase=!legacy&&!owned&&shopSpellDeployment(action,root)&&deploymentPurchase(line,root);
 if(line.searchStatus!=='model_boundary'||action?.kind!=='play'||!legacy&&!owned&&!purchase
  ||legacy&&(!held||held.projectionOnly===true||action.entityId!==held.id||action.cardId!==held.cardId)
  ||!state||state.board.length<root.board.length
  ||!state.board.some(e=>e.id===action.entityId&&e.cardId===action.cardId
    &&(legacy||owned||e.tags?.CONTROLLER===root.playerId&&e.tags.ZONE==='PLAY'))||state.hand.some(e=>e.id===action.entityId)
  ||purchase&&state.shop?.some(e=>e.id===action.entityId))return null;
 const deployment=deploymentProof(action,root,state.board.length,state.hand.length,purchase||null);
 const pending=state.flags?.[deployment.soleObservationRequired];
 if(discovery){
  const entries=pending?.entries;
  if(entries?.length!==1||!require('./triple-discovery-receipt').isBattlecryDiscoverOption(entries[0].kind)
   ||!equal(entries[0].expected,discovery))return null;
 }else if(!equal(pending?.expected,expected))return null;
 if(Object.entries(state.flags||{}).some(([key,value])=>value&&key.endsWith('ObservationRequired')
  &&key!==deployment.soleObservationRequired))return null;
 return deployment;
}
function closedDeployment(line,root){return !!closedDeploymentProof(line,root);}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor,{includeProtectedHand:action.kind==='play'});
 if(action.kind==='play')return !!ctx&&equal(inspectPlay(ctx,action.entityId,cardFor),action.battlecryReplayExpected)&&!!action.battlecryReplayExpected;
 const e=ctx&&inspect(ctx,action.entityId,action.target,cardFor);
 return !!e&&actorSource.parametersMatch(action,e.actor)&&equal(e,action.battlecryReplayExpected);
}
function resourceDefinitionBound(cardId,cardFor,clientBuild=null){
 const season=seasonCards.seasonCardData(clientBuild),
  c=season?season.card(cardId):cardFor(cardId),f=(season?.catalog.records??_modDataCardCatalog.records)[cardId];
 return !!f&&c?.dbfId===f.identity.dbfId&&c.set==='Battlegrounds'&&c.text===(f.printed.templateText??f.printed.text);
}
function captureVolumizerGeneration(state,ctx,expected){
 const ledger=state.parser.lifeResourceLedger(),supplier=expected.generationSourceEntityId,
  frames=ledger.identityFrames.filter(frame=>frame.entityId===supplier&&frame.cardId===expected.targetCardId
   &&frame.owner===expected.owner&&frame.type==='POWER'&&frame.channel==='PowerTaskList'
   &&frame.completed&&frame.completedAtSource?.channel==='PowerTaskList'),
  quality=require('./global-info-state').select(ctx),layer=require('./volumizer-first-use').qualityLayer;
 return {streamId:ledger.streamId,epoch:ledger.epoch,frames,
  quality:[quality?.VolumizerAttackBuff??null,quality?.VolumizerHealthBuff??null],
  hand:ctx.hand.filter(row=>expected.poolCardIds.includes(row.cardId)&&row.tags.CREATOR===supplier).map(row=>({
   id:row.id,cardId:row.cardId,attack:row.tags.ATK,health:row.tags.HEALTH,layer:layer(row,ctx.playerId),
  }))};
}
function volumizerGenerationSettled(e,p,q){
 const a=p?.volumizerGeneration,b=q?.volumizerGeneration;
 if(!a||!b||a.streamId!==b.streamId||a.epoch!==b.epoch||!b.frames.some(frame=>frame.line>p.watermark
  &&frame.completedAtSource.line<=q.watermark))return false;
 return b.hand.filter(row=>!p.existingIds.includes(row.id)).every(row=>{
  const printed=_modDataCardCatalog.records[row.cardId].printed;
  return a.quality.every((value,i)=>!value||(row.layer?.[i]===value
   &&(i===0?row.attack:row.health)>=(i===0?printed.attack:printed.health)+value));
 });
}
function capturePhysicalResourceWindow(state,action,cardFor){
 const e=action.battlecryReplayExpected,join=e?.physicalResourceJoin,type=deploymentResourceType(e);
 if(action.kind!=='play'||e?.mode!=='resource-battlecry-play'||!type||e.selection?.kind==='golden-tier'
  ||!(e.arrivals>0||e.jointReward?.outcomes.some(r=>r.rewardArrivals>0)||join?.allocations.some(r=>r.totalArrivals>0)))return null;
 const ledger=state.parser?.lifeResourceLedger?.(),source=state.entities.get(action.entityId);
 if(!ledger||!source)return null;
 const mark=ledger.watermark(),base={mark,lost:ledger.lost};
 if(source.tags.ZONE==='HAND')return base;
 const frames=ledger.identityFrames.filter(f=>f.type==='PLAY'&&f.entityId===source.id&&f.cardId===source.cardId&&f.completed);
 if(!frames.length)return base;
 const creators=new Set([source.id,...(e.bloodGemCopies?.sources??[]).map(r=>r.entityId)]),
  player=state.humanPlayer()?.entityId,resources=[...state.entities.values()].filter(row=>row.tags.CONTROLLER===e.owner
  &&(type==='MINION'&&row.tags.CARDTYPE==='MINION'||['SPELL','BATTLEGROUND_SPELL'].includes(row.tags.CARDTYPE))
  &&(creators.has(row.tags.CREATOR)||row.cardId===e.jointReward?.cardId));
 return {...base,firstEvent:ledger.events[0]?.sequence??mark.sequence+1,frames,
  moves:structuredClone(source.zoneTransitions??[]),
  resources:resources.map(row=>structuredClone({id:row.id,cardId:row.cardId,tags:row.tags,tagSources:row.tagSources,
   tagSnapshot:row.tagSnapshot,zoneTransitions:row.zoneTransitions,definitionBound:resourceDefinitionBound(row.cardId,cardFor,e.clientBuild)})),
  goldChanges:ledger.events.filter(r=>r.entityId===player&&r.channel==='PowerTaskList'
   &&['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(r.tag)&&r.prev!==r.value).map(r=>r.line)};
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor,{includeProtectedHand:action.kind==='play'}),source=ctx&&actorSource.findSource(ctx,action.entityId);
 const expected=action.battlecryReplayExpected;
 const base=_reqActivationSpellPayout().capture(state,action,cardFor),
  physicalResourceWindow=capturePhysicalResourceWindow(state,action,cardFor),
  goldenTier=action.battlecryReplayExpected?.selection?.kind==='golden-tier';
 return {...base,context:ctx&&runtime.stamp(ctx),
  ...(ctx&&action.kind==='play'&&expected?.selection?.kind==='magnetic-volumizer'
   ?{volumizerGeneration:captureVolumizerGeneration(state,ctx,expected)}:{}),
  ...(physicalResourceWindow?{physicalResourceWindow}:{}),
  ...(action.battlecryReplayExpected?.physicalResourceJoin?.protectedSpawns
   ?_reqResourcePaymentJoin().captureProtectedPhysicalPlay(state,action,cardFor,ctx?.heroCardId,
    row=>({...row,definitionBound:resourceDefinitionBound(row.cardId,cardFor,expected.clientBuild)})):{}),
  ...(action.battlecryReplayExpected?.bloodGemCopies?{gemFrames:require('../life-resource-events').captureIdentityFrames(state,[])}:{}),
  ...(action.battlecryReplayExpected?.poolCardIds?{
   ...(!goldenTier?{generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId})}:{}),
   hand:base.hand.map(e=>({...e,definitionBound:resourceDefinitionBound(e.cardId,cardFor,expected.clientBuild),
    ...(goldenTier?{courierGolden:require('./copy-eligibility').courierGoldenNoReward({...e,enchantments:state.enchantmentsOn(e.id)})}:{})}))}:{}),
  ...(action.battlecryReplayExpected?.zeroArrivalUse?{sourceUse:actorSource.captureUse(state,action),
   ...(action.battlecryReplayExpected.cost>0?{paidUse:_reqActivationSpellPayout().capturePaidUse(state,action)}:{})}:{}),
  ...(action.kind==='heroPower'?{cost:source&&actorSource.sourceBinding(ctx,source,cardFor,{allowSpent:true})?.cost}:{}),
  expected:ctx&&(action.kind==='play'?inspectPlay(ctx,action.entityId,cardFor):inspect(ctx,action.entityId,action.target,cardFor)),
  ...(action.battlecryReplayExpected?.jointReward?{rewardDefinitionBound:rewardDefinition(action.battlecryReplayExpected.jointReward.reward,cardFor),
   rewardHelpers:_reqTripleReward().captureRewardHelpers(state,cardFor)}:{}),
  actor:source&&actorSource.sourceBinding(ctx,source,cardFor,{allowSpent:true}),
  supplierCardId:ctx?.board.find(e=>e.id===(action.kind==='play'?action.entityId:action.target))?.cardId,
  supplierBound:!!ctx&&!!supplier(ctx,ctx.board.find(e=>e.id===(action.kind==='play'?action.entityId:action.target)),cardFor)};
}
function acceptsResource(e,r,row){return e.poolCardIds?row?.definitionBound===true&&e.poolCardIds.includes(r.cardId)
 &&(e.resourceType==='MINION'?r.cardType==='MINION':['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType))
 &&(e.selection?.kind!=='golden-tier'||row.courierGolden===true&&row.tags.TECH_LEVEL===e.selection.tier)
 :r.cardId===e.generatedCardId&&['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType);}
function isJointRewardArrival(e,p,q,r){
 if(!e.jointReward||!rewardCardMatches(e.jointReward.reward,r))return false;
 const row=q.hand.find(h=>h.id===r.id);
 // A golden coin supplier and the hero can create the same card. The
 // supplier's own arrival stays primary; the triple helper owns the reward.
 if(acceptsResource(e,r,row)&&row?.tags.CREATOR===(e.generationSourceEntityId??e.sourceEntityId))return false;
 return _reqTripleReward().rewardCreatorMatches(e,p,q,row);
}
function gemArrivalCreator(e,p,q,row,card=q.hand.find(h=>h.id===row.id)){
 const x=p?.gemFrames,y=q?.gemFrames,physical=e?.mode==='resource-battlecry-play';
 if(!e?.bloodGemCopies||!acceptsResource(e,row,card)||!x||!y||x.lost||y.lost
  ||x.watermark.streamId!==y.watermark.streamId||x.watermark.epoch!==y.watermark.epoch)return null;
 const frames=y.frames.filter(f=>f.frameId>x.watermark.frameSequence&&f.owner===e.owner
  &&f.channel==='PowerTaskList'&&f.line>p.watermark&&f.completed===true
  &&f.completedAtSource?.line<=q.watermark),
  roots=frames.filter(f=>f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId
   &&f.type===(physical?'PLAY':'POWER')&&(physical||f.targetId===e.targetEntityId));
 if(roots.length!==1||p.existingIds.includes(row.id)||!card)return null;
 const root=roots[0],targets=physical?[root]:frames.filter(f=>['POWER','TRIGGER'].includes(f.type)
  &&f.entityId===e.targetEntityId&&f.cardId===e.targetCardId&&f.parents?.some(parent=>parent.frameId===root.frameId));
 for(const event of card.zoneTransitions??[]){
  if(event.channel!=='PowerTaskList'||event.to!=='HAND'||event.cardId!==row.cardId||!event.causes?.some(f=>f.frameId===root.frameId)
   ||event.line<=root.line||event.line>root.completedAtSource.line)continue;
  const target=targets.find(f=>f.line<=event.line&&event.line<=f.completedAtSource.line&&event.causes.some(c=>c.frameId===f.frameId));
  if(!target)continue;
  const source=gems.arrivalSource(e,event,row.creator,{targetFrameId:target.frameId});
  if(source===e.generationSourceEntityId)return source;
  if(source!=null&&frames.some(f=>f.entityId===source&&f.line<=event.line&&event.line<=f.completedAtSource.line
   &&event.causes.some(c=>c.frameId===f.frameId)))return source;
 }
 return null;
}
function gemArrivalLimits(e){
 const copies=e.bloodGemCopies;
 return new Map([[e.generationSourceEntityId,copies.primaryRequested],
  ...copies.sources.map(s=>[s.entityId,s.additionalPerGem*copies.primaryRequested])]);
}
function gemCreatorPredicate(action,before,after){
 const e=action.battlecryReplayExpected;
 if(!e.bloodGemCopies)return null;
 const limits=gemArrivalLimits(e),counts=new Map(),p=before.battlecryReplayProof,q=after.battlecryReplayProof;
 return row=>{
  const source=gemArrivalCreator(e,p,q,row),seen=(counts.get(source)??0)+1;
  if(source==null||seen>limits.get(source))return false;
  counts.set(source,seen);return true;
 };
}
function verifyResourceArrivals(e,p,q,before,after,removedEntityId,receiptAction,attributionAction){
 const payout=_reqActivationSpellPayout(),options={removedEntityId,receiptAction,
  creatorIds:[e.generationSourceEntityId??e.sourceEntityId],acceptCreator:gemCreatorPredicate(attributionAction,before,after),
  acceptCard:(r,row)=>acceptsResource(e,r,row)};
 if(payout.verifyArrivals(e,p,q,before,after,options))return true;
 return e.resourceType==='MINION'&&e.selection?.kind!=='golden-tier'
  &&_reqTripleReward().verifyGeneratedAcquisition(e,p,q,before,after,options).confirmed;
}
function verifyClosedPhysicalResource(e,p,q,after,action){
 const prior=p.physicalResourceWindow,observed=q.physicalResourceWindow;
 if(!prior||!observed?.frames||prior.lost||observed.lost
  ||prior.mark.streamId!==observed.mark.streamId||prior.mark.epoch!==observed.mark.epoch
  ||prior.mark.sequence<observed.firstEvent-1)return false;
 const frames=observed.frames.filter(f=>f.completed===true&&f.owner===e.owner&&f.channel==='PowerTaskList'
  &&f.line>p.watermark&&f.completedAtSource.line<=q.watermark);
 if(frames.length!==1)return false;
 const frame=frames[0],end=frame.completedAtSource.line,applied=z=>z.cardId===e.sourceCardId&&z.channel==='PowerTaskList';
 if(!observed.moves.some(z=>applied(z)&&!z.initial&&z.from==='HAND'&&z.to==='PLAY'&&z.line>frame.line&&z.line<=end
   &&z.causes?.some(c=>c.frameId===frame.frameId))
  ||after.entity.zone!=='PLAY'&&!observed.moves.some(z=>applied(z)&&z.from==='PLAY'&&z.line>end&&z.line<=q.watermark)
  ||observed.goldChanges.some(line=>line>p.watermark&&line<=end))return false;
 const joint=e.jointReward,afterClosure={...q,watermark:end},triple=_reqTripleReward();
 if(joint&&(!p.rewardDefinitionBound||!q.rewardDefinitionBound))return false;
 const arrivals=observed.resources.flatMap(row=>{
  const snap=row.tagSnapshot,t=row.tags,move=row.zoneTransitions?.find(z=>z.cardId===row.cardId&&z.channel==='PowerTaskList'&&z.to==='HAND'
   &&z.line>frame.line&&z.line<=end&&z.causes?.some(c=>c.frameId===frame.frameId));
  if(!move||p.existingIds.includes(row.id)||!snap?.complete||snap.channel!=='PowerTaskList'||snap.line<=frame.line||snap.line>end
   ||t.CONTROLLER!==e.owner
   ||!['CREATOR','CONTROLLER','CARDTYPE'].every(key=>current.currentTag(row,key)&&row.tagSources[key]?.channel==='PowerTaskList'
    &&row.tagSources[key].line>frame.line&&row.tagSources[key].line<=end))return [];
  const card={id:row.id,cardId:row.cardId,cardType:t.CARDTYPE,creator:t.CREATOR},
   primarySource=acceptsResource(e,card,row)?(e.bloodGemCopies?gemArrivalCreator(e,p,afterClosure,card,q.hand.find(h=>h.id===row.id)??row)
    :t.CREATOR===e.generationSourceEntityId?t.CREATOR:null):null,
   reward=primarySource==null&&joint&&rewardCardMatches(joint.reward,card)&&triple.rewardCreatorMatches(e,p,afterClosure,row);
  if(primarySource==null&&!reward)return [];
  const held=t.ZONE==='HAND'&&after.handCards.some(card=>card.id===row.id&&card.cardId===row.cardId)
    &&(!Array.isArray(q.hand)||q.hand.some(card=>card.id===row.id&&card.cardId===row.cardId)),
   played=row.zoneTransitions.find(z=>z.cardId===row.cardId&&z.channel==='PowerTaskList'&&z.from==='HAND'&&z.line>end
    &&z.line<=q.watermark&&z.causes?.some(c=>c.type==='PLAY'&&c.entityId===row.id&&c.cardId===row.cardId&&c.owner===e.owner));
  if(!held&&!played)return [];
  return [{entityId:row.id,held,played:!!played,primarySource,reward:reward?row:null}];
 });
 const primary=arrivals.filter(r=>r.reward==null),rewards=arrivals.filter(r=>r.reward!=null),join=e.physicalResourceJoin;
 const primarySources=e.bloodGemCopies&&[...gemArrivalLimits(e)].map(([sourceEntityId,limit])=>({
  sourceEntityId,limit,entityIds:primary.filter(r=>r.primarySource===sourceEntityId).map(r=>r.entityId)
 }));
 if(primarySources&&primarySources.some(r=>r.entityIds.length>r.limit))return false;
 const sideRecords=join?.sources.map(source=>(action.playedMinionResourceReceipt?.records||[]).find(record=>
  record.historical===true&&record.rewardDispositionKnown===true&&record.sourceFrameId===frame.frameId&&record.closedAtLine===end
  &&record.sourceEntityId===source.entityId&&equal(record.context,e.context)
  &&equal(record.before,source.before)&&record.rewardTier===source.rewardTier));
 if(sideRecords?.some(record=>!record))return false;
 const side=sideRecords?.flatMap(record=>record.arrivals??[])??[],
  releases=(q.protectedReleases??[]).filter(r=>r.actionFrameId===frame.frameId&&r.line>frame.line);
 if(releases.some(r=>!r.presentAtPlayClose||r.actionClosedAt!==end)
  ||(frame.protectedReleaseFrames??[]).some(id=>!releases.some(r=>r.bridge.arrivalFrameId===id)))return false;
 const payoutCount=arrivals.length+side.length+releases.length;
 if(new Set([...arrivals,...side,...releases].map(r=>r.entityId)).size!==payoutCount)return false;
 const allocation=join?.allocations.find(a=>a.primaryArrivals.reduce((n,r)=>n+r.count,0)===primary.length
   &&(a.rewardArrivals??0)===rewards.length&&(a.protectedArrivals??0)===releases.length&&a.totalArrivals===payoutCount
   &&a.playedResourceArrivals.every(x=>x.count===(sideRecords.find(r=>r.sourceEntityId===x.entityId)?.arrivals?.length??0)));
 if(!payoutCount||(join?!allocation:joint
  ?!joint.outcomes.some(o=>o.primaryArrivals===primary.length&&o.rewardArrivals===rewards.length)
  :primary.length!==e.arrivals))return false;
 if(rewards.length===1)action.tripleRewardReceipt=triple.confirmedGoldenRewardReceipt(rewards[0].reward);
 action.physicalResourceReceipt={status:'confirmed',scope:'source-attributed arrivals in the closed physical play',
  sourceFrameId:frame.frameId,closedAtLine:end,primaryIds:primary.map(r=>r.entityId),
  ...(primarySources?{primarySources:primarySources.map(({sourceEntityId,entityIds})=>({sourceEntityId,entityIds}))}:{}),
  availablePrimaryIds:primary.filter(r=>r.held).map(r=>r.entityId),usedPrimaryIds:primary.filter(r=>r.played).map(r=>r.entityId),
  ...(joint?{rewardIds:rewards.map(r=>r.entityId),availableRewardIds:rewards.filter(r=>r.held).map(r=>r.entityId),
   usedRewardIds:rewards.filter(r=>r.played).map(r=>r.entityId),rewardActualGainConfirmed:rewards.length>0}:{}),
  ...(allocation?{allocation,playedResourceIds:side.map(r=>r.entityId),
   availablePlayedResourceIds:side.filter(r=>r.availability==='held').map(r=>r.entityId),
   usedPlayedResourceIds:side.filter(r=>r.availability==='played').map(r=>r.entityId),
   ...(join.protectedSpawns?.length?{protectedReleaseIds:releases.map(r=>r.entityId),
    availableProtectedReleaseIds:releases.filter(r=>after.handCards.some(card=>card.id===r.entityId&&card.cardId===r.cardId)).map(r=>r.entityId),
    usedProtectedReleaseIds:releases.filter(r=>r.playedAt!=null).map(r=>r.entityId)}:{})}:{}),
  primaryActualGainConfirmed:primary.length>0,actualGainConfirmed:true};
 return true;
}
function physicalPlayMatches(action,before,after){
 const e=action.battlecryReplayExpected,p=before?.battlecryReplayProof,q=after?.battlecryReplayProof,
  a=before?.entity,b=after?.entity;
 return e?.mode==='resource-battlecry-play'&&equal(e,p?.expected)&&action.target==null
  &&e.sourceEntityId===action.entityId&&e.sourceCardId===action.cardId
  &&a?.id===e.sourceEntityId&&b?.id===a.id&&a.cardId===e.sourceCardId&&b.cardId===a.cardId
  &&a.zone==='HAND'&&a.controller===e.owner&&b.controller===e.owner&&a.cardType==='MINION'&&b.cardType==='MINION'
  &&equal(e.context,p.context)&&equal(e.context,q?.context)&&runtime.receiptMatches(e.context,before,after,{required:true})
  &&integer(p.watermark)&&integer(q.watermark)&&q.watermark>p.watermark
  &&before.gold===e.goldBefore&&p.handMax===e.handMax&&q.handMax===e.handMax;
}
function verify(action,before,after){
 const receiptAction=action;
 const bound=action.battlecryReplayExpected;
 if(action.kind==='play'&&bound?.physicalResourceJoin&&physicalPlayMatches(action,before,after)
  &&verifyClosedPhysicalResource(bound,before.battlecryReplayProof,after.battlecryReplayProof,after,action))return true;
 action=_reqResourcePaymentJoin().resolve(action,before,after);if(!action)return false;
 const joined=_reqResourcePaymentJoin().views(action,before,after,
  action.battlecryReplayExpected?.mode==='resource-battlecry-play'?'physical-primary':'primary');if(!joined)return false;
 ({before,after}=joined);
 const e=action.battlecryReplayExpected,p=before?.battlecryReplayProof,q=after?.battlecryReplayProof;
 if(action.kind==='play'){
  if(!physicalPlayMatches(action,before,after))return false;
  if(e.selection?.kind==='magnetic-volumizer'&&!volumizerGenerationSettled(e,p,q))return false;
  const historicalSource=q.protectedPhysicalClose?.closedAtLine===q.watermark
   &&q.protectedPhysicalClose.sourceAtClose?.id===action.entityId;
  if(after.entity.zone!=='PLAY'||(!historicalSource&&(!q.supplierBound||q.supplierCardId!==e.sourceCardId))||after.gold!==before.gold
   ||!repeats.verifyRepeatSources(e,before.battlecryReplayRows,after.battlecryReplayRows,e.owner))
   return verifyClosedPhysicalResource(e,p,q,after,receiptAction);
  const confirmedPhysical=(confirmed,rewards=[])=>{
   const primaryAcquisition=action.resolvedProtectedMerge?null:receiptAction.generatedAcquisitionReceipt;
   if(confirmed&&action.resolvedProtectedMerge)receiptAction.generatedAcquisitionReceipt=action.resolvedProtectedMerge;
   if(confirmed&&rewards.length===1)
    receiptAction.tripleRewardReceipt=_reqTripleReward().confirmedGoldenRewardReceipt(q.hand.find(row=>row.id===rewards[0].id));
   if(confirmed&&e.physicalResourceJoin){
    const old=new Set(e.handBefore.map(r=>r.id)),rewardIds=new Set(action.resolvedPhysicalRewardIds||[]),
     primaryIds=primaryAcquisition?.incomingIds??after.handCards.filter(r=>!old.has(r.id)&&!rewardIds.has(r.id)).map(r=>r.id);
    receiptAction.physicalResourceReceipt=_reqResourcePaymentJoin().physicalCloseDisposition(action,{status:'confirmed',allocation:action.resolvedPaymentAllocation,
     primaryIds,playedResourceIds:action.resolvedPhysicalResourceIds,
     ...(action.resolvedProtectedReleaseIds?{protectedReleaseIds:action.resolvedProtectedReleaseIds}:{}),
     ...(primaryAcquisition?{generatedCount:primaryAcquisition.generatedCount,
      consumedIds:primaryAcquisition.consumedIds,goldenIds:primaryAcquisition.goldenIds}:{}),
     ...(e.jointReward?{rewardIds:[...rewardIds],rewardActualGainConfirmed:rewardIds.size>0}:{}),
     primaryActualGainConfirmed:primaryIds.length>0,
     actualGainConfirmed:primaryIds.length+rewardIds.size+(action.resolvedPhysicalResourceIds?.length||0)+(action.resolvedProtectedReleaseIds?.length||0)>0,burned:null,
     scope:'same physical play; attributed current hand arrivals, no unreceived reward or burn claim'});
   }
   return confirmed;
  };
  if(e.jointReward){
   if(!p.rewardDefinitionBound||!q.rewardDefinitionBound)return false;
   const payout=_reqActivationSpellPayout(),triple=_reqTripleReward();
   const primaryCreator=gemCreatorPredicate(action,before,after)??(r=>r.creator===e.sourceEntityId),
    old=new Set(e.handBefore.map(r=>r.id)),added=(after.handCards||[]).filter(r=>!old.has(r.id)),
    rewards=added.filter(r=>isJointRewardArrival(e,p,q,r)),rewardArrivals=rewards.length,rewardIds=new Set(rewards.map(r=>r.id)),
    primaryArrivals=added.filter(r=>!rewardIds.has(r.id)&&acceptsResource(e,r,q.hand.find(x=>x.id===r.id))).length,
    rewardCard=r=>rewardIds.has(r.id),
    creator=r=>rewardCard(r)||primaryCreator(r);
   if(e.jointReward.outcomes.some(o=>o.primaryArrivals===primaryArrivals&&o.rewardArrivals===rewardArrivals)
    &&payout.verifyArrivals({...e,arrivals:e.jointReward.optional?primaryArrivals+rewardArrivals:e.jointReward.totalArrivals},p,q,before,after,
    {removedEntityId:e.sourceEntityId,acceptCard:(r,row)=>acceptsResource(e,r,row)?true
     :rewardCard(r),acceptCreator:creator}))return confirmedPhysical(true,rewards);
   // A real merge can release slots and admit more primary cards than the
   // conservative pre-arrival allocation. Verify the reward birth separately,
   // then reuse the exact original→golden lifecycle over the remaining hand.
   if(e.resourceType!=='MINION')return verifyClosedPhysicalResource(e,p,q,after,receiptAction);
   const allocations=e.jointReward.outcomes.filter(o=>o.rewardArrivals===rewardArrivals);
   if(!allocations.length||!payout.verifyArrivals({...e,handBefore:[],arrivals:rewardArrivals},p,q,
    {...before,handCards:[]},{...after,handCards:rewards},{acceptCard:rewardCard,acceptCreator:creator}))return false;
   const actual=_reqResourcePaymentJoin().physicalAcquisition(action);
   if(actual){receiptAction.generatedAcquisitionReceipt={...actual,status:'confirmed'};return confirmedPhysical(true,rewards);}
   return confirmedPhysical(triple.verifyGeneratedAcquisition({...e,arrivals:Math.min(...allocations.map(o=>o.primaryArrivals))},p,q,before,
    {...after,handCards:after.handCards.filter(r=>r.cardId!==e.jointReward.cardId||old.has(r.id))},
    {removedEntityId:e.sourceEntityId,creatorIds:[e.sourceEntityId],receiptAction,acceptCard:(r,row)=>acceptsResource(e,r,row)}).confirmed,rewards);
  }
  const actual=_reqResourcePaymentJoin().physicalAcquisition(action);
  if(actual){receiptAction.generatedAcquisitionReceipt={...actual,status:'confirmed'};return confirmedPhysical(true);}
  return confirmedPhysical(verifyResourceArrivals(e,p,q,before,after,e.sourceEntityId,receiptAction,action))
   ||verifyClosedPhysicalResource(e,p,q,after,receiptAction);
 }
 if(!actorSource.matchesAction(action)||e?.mode!=='resource-battlecry-replay'||!actorSource.parametersMatch(action,e.actor)
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||e.targetEntityId!==action.target
  ||!equal(e,_reqResourcePaymentJoin().selectPrimary(p?.expected,action.resolvedPaymentAllocation))
  ||!q?.supplierBound||q.supplierCardId!==e.targetCardId||!equal(e.actor,q.actor)||!equal(e.context,p.context)||!equal(e.context,q.context)
  ||!runtime.receiptMatches(e.context,before,after,{required:true})||!integer(p.watermark)||!integer(q.watermark)||q.watermark<=p.watermark
  ||before.gold!==e.goldBefore||after.gold!==before.gold-e.cost||p.handMax!==e.handMax||q.handMax!==e.handMax
  ||!repeats.verifyRepeatSources(e,before.battlecryReplayRows,after.battlecryReplayRows,e.owner,{replays:e.actor.replays}))return false;
 const removedEntityId=action.spendChestExpected?.paymentJoin?.scope==='known-primary'?_reqResourcePaymentJoin().openedId(action):null;
 if(e.zeroArrivalUse&&(e.arrivals!==0||e.handBefore.length!==e.handMax
  ||!(e.cost>0?_reqActivationSpellPayout().verifyPaidUse(e,p,q):actorSource.verifyUse(e,p,q))))return false;
 return verifyResourceArrivals(e,p,q,before,after,removedEntityId,receiptAction,action);
}
module.exports={supplierIds,steps,buildCandidates,inspect,inspectPlay,forecastPlay,supplier,nativePlayBinding,nativeEndTurnBinding,nativeArrivalBound,applyNativePlay,ownedSpellDeployment,shopSpellDeployment,spellDeploymentCandidate,closedDeploymentProof,hasClosedDeploymentProof,closedDeployment,decoratePlay,bindCandidate,pendingBound,validateAction,capture,verify,
 gemArrivalCreator,jointReward,rewardDefinition,rewardCardMatches,isJointRewardArrival,rewardCardId:reward=>rewardIds[reward?.kind]?.[0]??null};
