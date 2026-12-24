'use strict';
const _modUtil = require('node:util');
const _reqPlayedResourceGrowth = () => require('./played-resource-growth');
// Fixed local callbacks missing from the SDK join the physical-card-play
// contract. Resource grants do not invent reward cards or fresh button prices.
const ID='BG30_MagicItem_711',catalog=require('../data/card-catalog.json').records,
 slots=require('../data/current-script-slots'),current=require('../data/current-visible-state'),
 plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),integer=n=>Number.isSafeInteger(n)&&n>=0;
const RECYCLING='BG32_MagicItem_888',refreshFacts=catalog[RECYCLING];
const VIAL='BG30_MagicItem_979',VIAL_MARK='BG30_MagicItem_979e',discountFamily='played-elemental-spell-discount';
const season15MinionSources = new Map([['BG37_022', 1], ['BG37_022_G', 2]]);
const isSeason15MinionSource = cardId => season15MinionSources.has(cardId);
const seasonFacts = build => require('../data/season-card-data').seasonCardData(build)?.catalog.records;
const isSource=p=>['played-minion-resource','played-elemental-free-refresh',discountFamily].includes(p?.family);
const bindings=require('../data/card-taxonomy-compiled.json').entries;
function playRule(cardId){
 const rule=bindings[cardId]?.progressBinding,payout=rule?.payout;
 return rule?.payoutOp==='ACQUIRE_CARD'&&payout?.phase==='minion-play'&&(payout.race||payout.keyword==='BATTLECRY')?rule:null;
}
function counterSlots(cardId){
 if(cardId===ID)return [1,2];
 if(isSeason15MinionSource(cardId))return [1,2,3];
 const rule=playRule(cardId);
 return rule?[rule.currentSlot,...(rule.thresholdSlot?[rule.thresholdSlot]:[])]:[];
}
const dueReward=p=>require('./season15/timewarp-tribal-play').isGemReward(p)||p.family==='played-minion-resource'&&(p.rewardDue===true||p.before[0]===1),
 dueRewards=sources=>sources.filter(dueReward),
 rewardCount=p=>p.rewardCount??1,rewardKind=p=>p.rewardKind??'tavern-spell';
function playedBattlecry(played,cardFor){
 if(Object.hasOwn(played?.tags??{},'BATTLECRY')){
  const n=played.tags.BATTLECRY;
  return current.currentTag(played,'BATTLECRY')&&[0,1].includes(n)?n===1:null;
 }
 const c=played&&cardFor?.(played.cardId),f=catalog[played?.cardId];
 return c&&c.id===played.cardId&&c.dbfId===f?.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  ?(c.mechanics??[]).includes('BATTLECRY'):null;
}
function inspectElementalEconomy(ctx,played,cards){
 const none={status:'not-applicable',sources:[]},sources=[...new Map((ctx.trinkets||[])
  .filter(e=>[RECYCLING,VIAL].includes(e.cardId)&&!e.tags.SILENCED&&!e.tags.DORMANT).map(e=>[e.id??e.entityId,e])).values()];
 if(!sources.length)return none;
 const get=id=>cards?.getCard?.(id,false),types=_reqPlayedResourceGrowth().typeBinding(ctx,played,get),
  unknown=reason=>({status:'observation_boundary',sources:[],reason});
 if(!types)return unknown('played-elemental-economy-current-type-unobserved');
 if(!types.races.some(r=>r==='ELEMENTAL'||r==='ALL'))return none;
 const refreshCount=sources.filter(e=>e.cardId===RECYCLING).length,out=[];
 for(const e of sources){
  const {cardId}=e,f=cardId===RECYCLING?refreshFacts:catalog[VIAL],c=get(cardId),text=f.printed.templateText;
  if(c?.dbfId!==f.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'||plain(c.text)!==plain(text)
   ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
   ||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&plain(t)!==plain(text)))return unknown('played-elemental-economy-current-source-unobserved');
  const source={entityId:e.id??e.entityId,cardId,controller:ctx.playerId,playedType:types};
  if(cardId===VIAL){
   const {payout}=bindings[VIAL].progressBinding,mark=catalog[VIAL_MARK],m=get(VIAL_MARK);
   if(payout.kind!=='spell-purchase-discount'||m?.dbfId!==mark.identity.dbfId||m.type!=='Enchantment'||m.set!=='Battlegrounds'
    ||plain(m.text)!==plain(mark.printed.templateText))return unknown('played-elemental-discount-definition-unbound');
   out.push({...source,family:discountFamily,amount:payout.amount});
  }else{
   if(!integer(ctx.freeRefreshCount))return unknown('played-elemental-refresh-counter-unobserved');
   out.push({...source,family:'played-elemental-free-refresh',count:1,before:ctx.freeRefreshCount,after:ctx.freeRefreshCount+refreshCount});
  }
 }
 return {status:'known',sources:out};
}
function inspect(ctx,played,cards){
 const none={status:'not-applicable',sources:[]};if(played?.tags?.CARDTYPE!=='MINION')return none;
 const elemental=inspectElementalEconomy(ctx,played,cards);if(elemental.status==='observation_boundary')return elemental;
 const sources=(ctx.trinkets||[]).filter(e=>{
  if(e.cardId===ID)return true;
  const rule=playRule(e.cardId);
  return rule&&!e.tags.SILENCED&&!e.tags.DORMANT
   &&!(rule.kind==='turn_cap'&&slots.read(e,rule.currentSlot).value===0);
 });
 const get=cid=>cards?.getCard?.(cid,false);
 const playedType=sources.some(e=>playRule(e.cardId)?.payout.race)&&_reqPlayedResourceGrowth().typeBinding(ctx,played,get),
  battlecry=sources.some(e=>playRule(e.cardId)?.payout.keyword==='BATTLECRY')?playedBattlecry(played,get):null;
 const out=[...elemental.sources];for(const e of sources){
  const {cardId}=e,rule=playRule(cardId),race=rule?.payout.race,needsBattlecry=rule?.payout.keyword==='BATTLECRY';
  if(race&&!playedType||needsBattlecry&&battlecry===null)
   return {status:'observation_boundary',sources:[],reason:'played-minion-resource-current-type-or-keyword-unobserved'};
  if(race&&!playedType.races.some(r=>r===race||r==='ALL')||needsBattlecry&&!battlecry)continue;
  const definition=catalog[cardId],c=get(cardId),before=counterSlots(cardId).map(n=>slots.read(e,n).value),
   template=definition.printed.templateText,
   rendered=before.reduce((text,n,i)=>text.replaceAll('{'+i+'}',String(n)),template),
   texts=[template,...template.split('@'),rendered,...rendered.split('@')].map(plain),threshold=rule?.threshold??4;
  if(c?.dbfId!==definition.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'||plain(c.text)!==plain(template)
   ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
   ||e.tags.SILENCED===1||e.tags.DORMANT===1||!before.every(integer)||before[0]<1||before[0]>threshold
   ||!rule&&(before[1]<1||before[1]>7)||rule?.thresholdSlot&&before[1]!==threshold
   ||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&!texts.includes(plain(t))))return {status:'observation_boundary',sources:[],reason:'played-minion-resource-current-counter-unobserved'};
  const rewardDbfId=rule?.payout.generatedDbfId,generatedCardId=rewardDbfId&&definition.identity.relations
   .find(r=>r.kind==='BACON_EVOLUTION_CARD_ID'&&r.dbfId===rewardDbfId)?.cardId,
   reward=generatedCardId&&get(generatedCardId);
  if(rewardDbfId&&(reward?.dbfId!==rewardDbfId
   ||!require('./minion-acquisition-native').definitionMatches(generatedCardId,reward)))
   return {status:'observation_boundary',sources:[],reason:'played-minion-resource-known-reward-unbound'};
  out.push({family:'played-minion-resource',entityId:e.id??e.entityId,cardId,controller:ctx.playerId,before,
   after:rule?.kind==='turn_cap'||before[0]>1?[before[0]-1,...before.slice(1)]:null,
   ...(rule?.kind==='turn_cap'?{rewardDue:true}:{}),
   ...(rule?{rewardCount:rule.payout.count,rewardKind:rule.payout.kind,
    ...(race?{playedType}:{}),...(needsBattlecry?{playedBattlecry:true}:{})}:{rewardTier:before[1]}),
   ...(generatedCardId?{generatedCardId}:{}),rewardIdentityKnown:!!generatedCardId});
 }
 for(const e of (ctx.board||[]).filter(row=>isSeason15MinionSource(row.cardId)&&!row.tags.SILENCED&&!row.tags.DORMANT)){
  const {cardId}=e,definition=seasonFacts(ctx.clientBuild)?.[cardId],c=get(cardId),
   before=counterSlots(cardId).map(n=>slots.read(e,n).value),[remaining,threshold,tier]=before;
  if(!definition||c?.dbfId!==definition.identity.dbfId||c?.text!==definition.printed.templateText
   ||!current.visible(e,{types:['MINION'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
   ||!before.every(integer)||remaining<1||remaining>threshold||tier<1||tier>7)
   return {status:'observation_boundary',sources:[],reason:'season15-minion-play-counter-unobserved'};
  out.push({family:'played-minion-resource',sourceCardType:'MINION',entityId:e.id??e.entityId,
   cardId,controller:ctx.playerId,before,after:remaining>1?[remaining-1,threshold,tier]:null,
   rewardCount:season15MinionSources.get(cardId),rewardTier:tier,rewardIdentityKnown:false});
 }
 return out.length?{status:'known',sources:out}:none;
}
function apply(ctx,sources){
 const discounts=sources.filter(p=>p.family===discountFamily).map(({entityId,cardId,amount})=>({entityId,cardId,amount}));
 if(discounts.length)require('./hero-damage-discount').add(ctx,discounts);
 const refresh=sources.filter(p=>p.family==='played-elemental-free-refresh');
 if(refresh.length){
  const grant=require('./refresh-quote').grantFree(ctx,refresh.reduce((n,p)=>n+p.count,0));
  if(grant?.count>0)ctx.flags={...ctx.flags,refreshQuoteObservationRequired:true};
 }
 function updateCounter(e){
  const p=sources.find(p=>p.family==='played-minion-resource'&&p.entityId===(e.id??e.entityId));if(!p)return e;
  const minion=p.sourceCardType==='MINION',definition=(minion?seasonFacts(ctx.clientBuild):catalog)[p.cardId],
   template=definition.printed.templateText,rule=playRule(p.cardId),
   numbers=p.after??(minion?[p.before[1],...p.before.slice(1)]:rule?[]:[4,null]),next={...e,tags:{...e.tags}};
  for(const [i,slot] of counterSlots(p.cardId).entries())if(i<numbers.length){
   next[`scriptDataNum${slot}`]=numbers[i];next.tags[`TAG_SCRIPT_DATA_NUM_${slot}`]=numbers[i];
  }
  if(p.after&&e.cardText!=null)next.cardText=template;
  if(p.after&&e.tags.CARDTEXT!=null)next.tags.CARDTEXT=template;
  return next;
 }
 ctx.trinkets=(ctx.trinkets||[]).map(updateCounter);
 if(sources.some(p=>p.sourceCardType==='MINION'))ctx.board=ctx.board.map(updateCounter);
}
function projectRewards(draft,sources,{allocation=null}={}){
 const due=dueRewards(sources);
 if(!due.length)return;
 const requested=due.reduce((sum,p)=>sum+rewardCount(p),0),
  arrivals=allocation?allocation.playedResourceArrivals.reduce((sum,p)=>sum+p.count,0)
   :Math.min(requested,Math.max(0,draft.handMax-draft.hand.length)),
  assigned=allocation||arrivals===requested?due.flatMap(p=>Array(allocation
   ?allocation.playedResourceArrivals.find(r=>r.entityId===p.entityId).count:rewardCount(p)).fill(p)):null,
  tiers=[...new Set(due.map(s=>s.rewardTier).filter(Number.isInteger))],sourceIds=due.map(s=>s.entityId),
  tiersBound=due.every(p=>Number.isInteger(p.rewardTier)),
  kinds=[...new Set(due.map(rewardKind))],
  // During overflow with unknown ordering, price only the minimum number of
  // new racial rewards represented. These projected IDs remain unusable.
  isCounterReward=p=>isSeason15MinionSource(p.cardId)||Boolean(playRule(p.cardId))||require('./season15/timewarp-tribal-play').isGemReward(p),
  rewardFloor=assigned?0:Math.max(0,arrivals-due.filter(p=>!isCounterReward(p)).length);
 for(let i=0;i<arrivals;i++){
  const source=assigned?.[i],family=source?rewardKind(source):kinds.length===1?kinds[0]
   :kinds.includes('chromadrake-minion')?'unidentified-resource':'unidentified-spell',
   type=family==='chromadrake-minion'?'MINION':family==='tavern-spell'?'BATTLEGROUND_SPELL':family==='unidentified-resource'?null:'SPELL',
   tier=source?source.rewardTier:tiersBound&&tiers.length===1?tiers[0]:null;
  draft.hand.push({id:require('./planning-state').projectedEntityId(draft,`played-resource:${sourceIds.join('-')}:${i}`),
   cardId:null,generated:true,projectionOnly:true,resourceFamily:family,resourceSourceIds:source?[source.entityId]:sourceIds,
   ...(source?.generatedCardId?{generatedCardId:source.generatedCardId}:{}),
   playedMinionResource:true,...((source?isCounterReward(source):i<rewardFloor)?{playedCounterReward:true}:{}),
   ...(Number.isInteger(tier)?{resourceTier:tier}:!source&&tiersBound&&tiers.length>1?{possibleResourceTiers:tiers}:{}),
   tags:{CARDTYPE:type,CONTROLLER:draft.playerId,ZONE:'HAND',ZONE_POSITION:draft.hand.length+1}});
 }
 draft.flags={...draft.flags,playedMinionResourceProjection:{requested,arrivals,
  unarrived:requested-arrivals,sourceIds,tiers,identityKnown:false,allocationObserved:false,...(allocation?{allocation}:{})}};
}
function isProjectedReward(row,sourceIds){
 return row.projectionOnly===true&&row.playedMinionResource===true
  &&row.resourceSourceIds.length===1&&sourceIds.has(row.resourceSourceIds[0]);
}
function projectedRewardValue(ctx){
 const count=(ctx.hand||[]).filter(row=>row.projectionOnly===true&&row.cardId==null&&row.playedCounterReward===true).length;
 return {count,total:require('./minion-acquisition-native').unnamedAssetValue(count)};
}
function captureElementalDiscount(state){
 const context=require('./spell-runtime-context').observedStamp(state),
  marks=(require('./hero-damage-discount').observe(state)?.marks??[]).filter(m=>m.cardId===VIAL_MARK).map(m=>{
   const raw=state.entities.get(m.entityId),e=state.currentEntity?.(raw)??raw,source=e.tagSources?.TAG_SCRIPT_DATA_NUM_1;
   return {...m,freshLine:source?.channel==='PowerTaskList'?source.line:null};
  });
 return {context,watermark:state.parser?.lineNumber,marks};
}
function capture(state,action,rows=[...state.entities.values()],cardFor){
 const base=require('./activation-spell-payout').captureArrivalInventory(state,rows),
  ledger=state.parser?.lifeResourceLedger?.();
 if(action.playedCardGrowthExpected.sources.some(p=>p.playedType))base.playedType=
  _reqPlayedResourceGrowth().capturePlayedType(state,action,cardFor);
 const raw=state.entities.get(action.entityId);
 if(action.playedCardGrowthExpected.sources.some(p=>p.family===discountFamily))base.elementalDiscount=captureElementalDiscount(state);
 if(action.playedCardGrowthExpected.sources.some(p=>p.playedBattlecry))base.playedBattlecry=
  playedBattlecry(raw&&(state.currentEntity?.(raw)??raw),cardFor);
 if(!ledger)return base;
 const context=require('./spell-runtime-context').observedStamp(state),
  frames=ledger.identityFrames.filter(f=>f.type==='PLAY'&&f.handMinionPlay&&f.entityId===action.entityId
   &&f.cardId===action.cardId&&f.playedMinionResourceCounters?.length),
  window={mark:ledger.watermark(),lost:ledger.lost,context,frames:structuredClone(frames)};
 if(!frames.length)return {...base,signetWindow:window};
 const due=new Set(dueRewards(action.playedCardGrowthExpected.sources).map(p=>p.entityId)),
  source=state.entities.get(action.entityId);
 return {...base,signetWindow:{...window,moves:structuredClone(source?.zoneTransitions||[]),
  rewards:rows.filter(row=>row.tags.CONTROLLER===context?.playerId&&due.has(row.tags.CREATOR)
   &&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(row.tags.CARDTYPE)).map(row=>structuredClone(row))}};
}
function rewardCardMatches(p,cardId,type){
 const printed=(p.sourceCardType==='MINION'?seasonFacts(260747):catalog)[cardId]?.printed;
 if(rewardKind(p)==='chromadrake-minion')return type==='MINION'&&printed?.type==='MINION'
  &&require('./sdk-end-turn').sdk().chromadrakeIds.includes(cardId);
 if(!['SPELL','BATTLEGROUND_SPELL'].includes(type))return false;
 if(p.sourceCardType==='MINION')return require('../data/pool-view').tavernSpellCandidates({
  clientBuild:260747,mode:'solo',exactTier:p.rewardTier}).cardIds.includes(cardId);
 if(p.generatedCardId)return cardId===p.generatedCardId&&printed?.type==='BATTLEGROUND_SPELL'&&printed.rawTags.SPELL_SCHOOL===9;
 if(rewardKind(p)==='spellcraft')return printed?.type==='SPELL'&&printed.rawTags.SPELL_SCHOOL===10;
 return printed?.type==='BATTLEGROUND_SPELL'&&(p.rewardTier==null
  ?printed.rawTags.IS_BACON_POOL_SPELL===1:printed.tier===p.rewardTier);
}
function historicalReceipt(p,action,before,after){
 const a=before?.playedMinionResourceProof,b=after?.playedMinionResourceProof,prior=a?.signetWindow,next=b?.signetWindow,
  source=before?.entity,same=_modUtil.isDeepStrictEqual;
 if(!prior?.context||!next||prior.lost||next.lost||!same(prior.context,next.context)||prior.context.playerId!==p.controller
  ||prior.mark.streamId!==next.mark.streamId||prior.mark.epoch!==next.mark.epoch
  ||source?.id!==action.entityId||source.cardId!==action.cardId||source.zone!=='HAND'
  ||source.cardType!=='MINION'||source.controller!==p.controller)return null;
 const roots=next.frames.filter(f=>f.owner===p.controller&&f.channel==='PowerTaskList'
  &&f.line>a.watermark&&f.completed&&f.completedAtSource?.channel==='PowerTaskList'&&f.completedAtSource.line<=b.watermark);
 if(roots.length!==1)return null;
 const [root]=roots,end=root.completedAtSource.line,
  inWindow=z=>z.channel==='PowerTaskList'&&z.line>root.line&&z.line<=end&&z.causes?.some(f=>f.frameId===root.frameId);
 if(!next.moves.some(z=>z.cardId===action.cardId&&z.from==='HAND'&&z.to==='PLAY'&&inWindow(z)))return null;
 const changes=root.playedMinionResourceCounters.filter(c=>c.entityId===p.entityId&&c.cardId===p.cardId&&c.owner===p.controller),
  actual=[...p.before];
 if(!changes.some(c=>c.slot===1))return null;
 for(const change of changes){
  const i=counterSlots(p.cardId).indexOf(change.slot);
  if(change.line<=root.line||change.line>end||change.prev!==actual[i]||!integer(change.value))return null;
  actual[i]=change.value;
 }
 if(!dueReward(p))return {actual};
 const old=new Set(a.existingIds),births=next.rewards.flatMap(row=>{
  const entry=row.zoneTransitions?.find(z=>z.cardId===row.cardId&&z.to==='HAND'&&inWindow(z));
  return row.tags.CREATOR===p.entityId&&!old.has(row.id)&&entry?[{row,entry}]:[];
 }),arrivals=births.flatMap(({row,entry})=>{
  const t=row.tags,snap=row.tagSnapshot;
  if(!snap?.complete||snap.channel!=='PowerTaskList'
   ||snap.line<=root.line||snap.line>entry.line||!['CREATOR','CONTROLLER','CARDTYPE'].every(key=>current.currentTag(row,key)
    &&row.tagSources?.[key]?.channel==='PowerTaskList'&&row.tagSources[key].line>=snap.line&&row.tagSources[key].line<=end))return [];
  const cast=row.zoneTransitions.find(z=>z.cardId===row.cardId&&z.from==='HAND'&&z.to!=='HAND'
   &&z.channel==='PowerTaskList'&&z.line>end&&z.line<=b.watermark&&z.causes?.some(f=>
    f.type==='PLAY'&&f.entityId===row.id&&f.cardId===row.cardId&&f.owner===p.controller&&f.channel==='PowerTaskList'));
  return [{row,arrival:{entityId:row.id,cardId:row.cardId,tier:p.rewardTier,arrivalLine:entry.line,currentZone:t.ZONE,
   availability:t.ZONE==='HAND'?'held':cast?'played':'not-in-hand',...(cast?{useLine:cast.line}:{})}}];
 });
 const rewardObserved=arrivals.length>0&&arrivals.length<=rewardCount(p)&&arrivals.length===births.length
  &&arrivals.every(({row})=>rewardCardMatches(p,row.cardId,row.tags.CARDTYPE));
 return {actual,context:prior.context,reward:{historical:true,sourceFrameId:root.frameId,closedAtLine:end,rewardObserved,
  rewardDispositionKnown:births.length===0||rewardObserved,
  rewardIdentityKnown:rewardObserved,arrivals:rewardObserved?arrivals.map(r=>r.arrival):[],
  ...(rewardObserved?{scope:'source-linked reward in the original closed physical play'}:
   {reason:'source-linked-arrival-or-tier-unobserved'})}};
}
function rewardReceipt(p,action,before,after){
 ({before,after}=require('./resource-payment-join').physicalSecondaryView(action,before,after));
 const inventory=require('./activation-spell-payout'),a=before?.playedMinionResourceProof,b=after?.playedMinionResourceProof;
 if(!a||!b)return {rewardObserved:false,reason:'source-linked-arrival-unobserved'};
 const old=new Set(a.hand.map(e=>e.id)),handBefore=a.hand.map(inventory.handRow).sort((a,b)=>a.id-b.id),
  own=(after.handCards||[]).filter(e=>!old.has(e.id)&&e.creator===p.entityId),
  accepted=own.length>0&&own.length<=rewardCount(p)
   &&inventory.verifyArrivals({handBefore,arrivals:own.length,owner:p.controller,sourceEntityId:p.entityId},a,b,
   {...before,handCards:handBefore},{...after,handCards:(after.handCards||[]).filter(e=>old.has(e.id)||e.creator===p.entityId)},
   {removedEntityId:action.entityId,acceptCard:r=>rewardCardMatches(p,r.cardId,r.cardType)});
 return accepted?{rewardObserved:true,rewardIdentityKnown:true,arrivals:own.map(e=>({entityId:e.id,cardId:e.cardId,tier:p.rewardTier})),
  scope:'fresh current hand births attributed to this source; unrelated arrivals excluded'}
  :{rewardObserved:false,reason:'source-linked-arrival-or-tier-unobserved'};
}
function verify(p,a,b,action,observations){
 if(p.family==='played-elemental-free-refresh'){
  const primary=action.freeRefreshExpected,
   primaryCount=primary?.schema==='free-refresh-battlecry/v1'?primary.amount*primary.castCount:0;
  return !!a&&!!b
  &&[a,b].every(e=>e.cardId===p.cardId&&e.controller===p.controller&&e.cardType==='BATTLEGROUND_TRINKET'&&e.zone==='PLAY'&&!e.silenced&&!e.dormant)
  &&observations.before.playedMinionFreeRefreshCount===p.before&&observations.after.playedMinionFreeRefreshCount-primaryCount===p.after
  &&_modUtil.isDeepStrictEqual(observations.before.playedMinionResourceType,p.playedType);
 }
 if(p.family===discountFamily){
  const equal=_modUtil.isDeepStrictEqual,before=observations?.before?.playedMinionResourceProof,
   after=observations?.after?.playedMinionResourceProof,x=before?.elementalDiscount,y=after?.elementalDiscount;
  if(![a,b].every(e=>e?.id===p.entityId&&e.cardId===VIAL&&e.controller===p.controller
   &&e.cardType==='BATTLEGROUND_TRINKET'&&e.zone==='PLAY'&&!e.silenced&&!e.dormant)
   ||!equal(before?.playedType,p.playedType)||!x?.context||!equal(x.context,y?.context)||x.context.playerId!==p.controller)return false;
  const prior=x.marks.filter(m=>m.sourceEntityId===p.entityId),next=y.marks.filter(m=>m.sourceEntityId===p.entityId);
  if([...prior,...next].some(m=>!integer(m.amount)))return false;
  const amount=marks=>marks.reduce((sum,m)=>sum+m.amount,0),actual=amount(next)-amount(prior);
  return actual===p.amount&&next.some(m=>m.freshLine>x.watermark);
 }
 const bound=e=>e?.cardId===p.cardId&&e.controller===p.controller
  &&e.cardType===(p.sourceCardType??'BATTLEGROUND_TRINKET')&&e.zone==='PLAY'
  &&(!p.sourceCardType||!e.silenced&&!e.dormant),
  counters=counterSlots(p.cardId),rule=playRule(p.cardId);
 if(!bound(a)||counters.some((n,i)=>slots.captured(a,n)!==p.before[i]))return false;
 const proof=observations?.before?.playedMinionResourceProof;
 if(p.playedType&&!_modUtil.isDeepStrictEqual(proof?.playedType,p.playedType)
  ||p.playedBattlecry&&proof?.playedBattlecry!==true)return false;
 const historical=historicalReceipt(p,action,observations?.before,observations?.after);
 if(!historical&&!bound(b))return false;
 const actual=historical?.actual??counters.map(n=>slots.captured(b,n));
 // Counter settlement and generated identity are separate: the latter needs
 // its own fresh hand birth, creator and tier evidence.
 const counterSettled=p.after?actual.every((v,i)=>v===p.after[i])
  :p.sourceCardType==='MINION'?actual.every(integer)&&actual[0]===p.before[1]
   &&actual[1]===p.before[1]&&actual[2]===p.before[2]
  :actual.every(integer)&&actual[0]===(rule?.threshold??4)
   &&(rule?(!rule.thresholdSlot||actual[1]===rule.threshold):actual[1]>=p.before[1]&&actual[1]<=7);
 if(!counterSettled)return false;
 if(!dueReward(p))return true;
 const reward=historical?.reward??rewardReceipt(p,action,observations?.before,observations?.after),row={
  status:reward.rewardObserved?'confirmed-counter-and-source-linked-reward'
   :p.generatedCardId?'confirmed-counter-change; fixed-reward-unattributed':'confirmed-counter-change; random-reward-unattributed',
  sourceEntityId:p.entityId,sourceCardId:p.cardId,
  before:p.before,after:actual,rewardTier:p.rewardTier,...(p.generatedCardId?{generatedCardId:p.generatedCardId}:{}),
  rewardIdentityKnown:false,...reward,
  ...(p.sourceCardType==='MINION'?{printedRewardCount:rewardCount(p),observedRewardCount:reward.arrivals?.length??0}:{}),
  context:observations?.before?.castContext??historical?.context??null,action:{kind:action.kind,entityId:action.entityId,cardId:action.cardId},trainingLabel:false},
  records=[...(action.playedMinionResourceReceipt?.records||[]).filter(r=>r.sourceEntityId!==p.entityId),row];
 action.playedMinionResourceReceipt={...row,records};return true;
}
module.exports={inspect,apply,projectRewards,capture,verify,isSource,counterSlots,dueRewards,rewardCount,isProjectedReward,projectedRewardValue,isSeason15MinionSource};
