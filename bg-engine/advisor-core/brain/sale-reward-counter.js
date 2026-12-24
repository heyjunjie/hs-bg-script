'use strict';
// Frozen, owned automatic sources share a sale countdown. Random output
// stays an unnamed conditional hand asset until a source-attributed receipt.
const {isDeepStrictEqual:equal}=require('node:util'),catalog=require('../data/card-catalog.json').records,
 runtime=require('./spell-runtime-context'),current=require('../data/current-visible-state'),slots=require('../data/current-script-slots'),
 {saleArrivalCapacity,joinedSaleCapacity,saleArrivalAllocation}=require('./resource-payment-join'),
 trinketMetadata=require('../data/current-trinket-script-metadata'),
 id=e=>e?.id??e?.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
const {SEASON_15_BUILD,seasonCardData}=require('../data/season-card-data');
const currentQuality={collection:'board',type:'MINION',sdkType:'Minion',soldRace:'MURLOC',quantity:0,base:3,spellQuality:true};
const configs=Object.freeze({
 BG34_Giant_320:{...currentQuality,dbfId:127801,printedQuality:[2,1]},
 BG34_Giant_320_G:{...currentQuality,dbfId:127804,printedQuality:[4,2]},
 BG34_Giant_072:{collection:'board',type:'MINION',sdkType:'Minion',dbfId:127129,race:null,triggerKind:'flat-sale',soldTier:2,outputTier:1,quantity:1,handProtection:'unverified'},
 BG34_Giant_072_G:{collection:'board',type:'MINION',sdkType:'Minion',dbfId:127342,race:null,triggerKind:'flat-sale',soldTier:2,outputTier:1,quantity:2,handProtection:'unverified'},
 TB_BaconShop_HP_056:{collection:'heroPowers',type:'HERO_POWER',sdkType:'Hero_power',dbfId:60448,race:'MURLOC',base:5,handProtection:'unverified'},
 BG30_MagicItem_951:{collection:'trinkets',type:'BATTLEGROUND_TRINKET',sdkType:'Battleground_trinket',dbfId:111499,race:'ELEMENTAL',base:6,handProtection:'wait-for-space'},
 BG34_Giant_676:{collection:'board',type:'MINION',sdkType:'Minion',dbfId:129101,race:'ELEMENTAL',soldRace:'ELEMENTAL',base:5,quantity:1,handProtection:'unverified'},
 BG34_Giant_676_G:{collection:'board',type:'MINION',sdkType:'Minion',dbfId:129102,race:'ELEMENTAL',soldRace:'ELEMENTAL',base:5,quantity:2,handProtection:'unverified'},
 BG35_MagicItem_863:{collection:'trinkets',type:'BATTLEGROUND_TRINKET',sdkType:'Battleground_trinket',dbfId:131000,race:null,generatedCardId:'BG33_899',base:4,quantity:1,handProtection:'wait-for-space'},
});
// Fixed local recruit correction to SDK 773's capacity-only hand helper.
// Blizzard, 2026-04-06: all Trinket-generated cards wait for hand space.
// https://us.forums.blizzard.com/en/hearthstone/t/battlegrounds-developer-insights-updated-trinket-rules/158955
// No generated identity, queue inventory, trigger order or arrival is forecast.
function capacityProjection(sources,freeSlots){
 const due=sources.filter(s=>s.triggered),requested=due.reduce((n,s)=>n+s.quantity,0),
  protectedRequested=due.filter(s=>configs[s.cardId]?.handProtection==='wait-for-space').reduce((n,s)=>n+s.quantity,0),
  unprotectedRequested=requested-protectedRequested,pendingCount=Math.min(requested,freeSlots),overflow=requested-pendingCount,
  delayedProtectedRange=[Math.max(0,protectedRequested-pendingCount),Math.min(protectedRequested,overflow)],
  unprotectedOverflowRange=[Math.max(0,unprotectedRequested-pendingCount),Math.min(unprotectedRequested,overflow)];
 return {requested,pendingCount,immediateCount:pendingCount,protectedRequested,
  delayedProtectedRange,delayedProtectedCount:delayedProtectedRange[0]===delayedProtectedRange[1]?delayedProtectedRange[0]:null,
  unprotectedOverflowRange,burned:unprotectedOverflowRange[1]===0?0:null,
  sourceOrderKnown:requested<=1,handProtectionRule:'blizzard-trinkets-2026-04-06'};
}
const cardFor=cards=>cid=>cards?.getCard?.(cid,false),clone=e=>e?structuredClone(e):null,
 handRows=hand=>hand.map(e=>({entityId:id(e),cardId:e.cardId,owner:e.tags?.CONTROLLER,zone:e.tags?.ZONE})).sort((a,b)=>a.entityId-b.entityId);
const { entityTierOf } = require('../data/card-tier');
function tierOf(entity,get){return entityTierOf(entity,{cards:{getCard:get,resolveCardFacts:cid=>catalog[cid]},cardFor:get});}
function definitionFact(cid){return configs[cid]?.spellQuality?seasonCardData(SEASON_15_BUILD).catalog.records[cid]:catalog[cid];}
function definitionMatches(cid,c){const cfg=configs[cid],f=definitionFact(cid);return !!cfg&&f?.status==='resolved'&&c?.id===cid&&c.dbfId===cfg.dbfId
 &&c.type===cfg.sdkType&&c.set==='Battlegrounds'&&c.text===f.printed.templateText&&c.cost===f.printed.cost
 &&[1,2,3,4,5,6].every(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)===(cfg.triggerKind==='flat-sale'?null:n<=2?cfg.base:cfg.printedQuality?.[n-3]??null));}
function rendered(cid,remaining,threshold,pair){
 const values=[remaining,threshold,...(pair??[])];
 return definitionFact(cid).printed.templateText.replace(/\{(\d+)\}/g,(token,i)=>values[i]??token).replace('@',String(remaining));
}
function source(e,ctx,get,{allowZero=false}={}){
 const cfg=configs[e?.cardId],t=e?.tags||{},flat=cfg?.triggerKind==='flat-sale',remaining=flat?null:slots.read(e,1).value,threshold=flat?null:slots.read(e,2).value,
  pair=cfg?.spellQuality?[slots.read(e,3).value,slots.read(e,4).value]:null,
  containerMetadata=cfg?.type==='BATTLEGROUND_TRINKET'?trinketMetadata.inspect(e):null;
 if(!cfg||!definitionMatches(e.cardId,get?.(e.cardId))||!current.visible(e,{types:[cfg.type],zones:['PLAY']})
  ||t.CONTROLLER!==ctx.playerId||!flat&&(!integer(remaining)||remaining<(allowZero?0:1)||!integer(threshold)||threshold<1||remaining>threshold)
  ||pair&&!pair.every(integer)
  ||(cfg.type==='BATTLEGROUND_TRINKET'?!containerMetadata:!slots.unused(e,flat?1:pair?5:3))
  ||[1,2].some(n=>Object.hasOwn(e,'scriptDataNum'+n)&&e['scriptDataNum'+n]!==t['TAG_SCRIPT_DATA_NUM_'+n])
  ||[t.CARDTEXT,e.cardText].some(text=>text!=null&&plain(text)!==plain(definitionFact(e.cardId).printed.templateText)&&plain(text)!==plain(rendered(e.cardId,remaining,threshold,pair)))
  ||t.CARDTEXT!=null&&!current.currentTag(e,'CARDTEXT')
  ||cfg.type==='BATTLEGROUND_TRINKET'&&(t.BACON_TRINKET!==1||!current.currentTag(e,'BACON_TRINKET')))return null;
 if(cfg.collection==='board'&&['SILENCED','DORMANT'].some(k=>require('../data/current-activity').read(e,k).value!==false))return null;
 return {entityId:id(e),cardId:e.cardId,dbfId:cfg.dbfId,collection:cfg.collection,owner:ctx.playerId,race:cfg.race,
  soldRace:cfg.soldRace??null,quantity:cfg.quantity??1,generatedCardId:cfg.generatedCardId??null,
  ...(flat?{triggerKind:'flat-sale',soldTier:cfg.soldTier,outputTier:cfg.outputTier}:{remaining,threshold}),handProtection:cfg.handProtection,containerMetadata,
  ...(pair?{spellQuality:pair}:{})};
}
function currentSources(ctx){
 const unique=new Map();let conflict=false;
 for(const collection of ['heroPowers','trinkets','board'])for(const e of ctx[collection]||[]){
  const cfg=configs[e.cardId];
  if(!cfg||cfg.spellQuality&&(ctx.clientBuild!==SEASON_15_BUILD||ctx.mode!=='solo'))continue;
  if(configs[e.cardId].collection!==collection){conflict=true;continue;}
  if(collection==='board'&&['SILENCED','DORMANT'].some(k=>require('../data/current-activity').read(e,k).value===true))continue;
  const previous=unique.get(id(e));if(previous&&!equal(previous,e))conflict=true;else unique.set(id(e),e);
 }
 return {rows:[...unique.values()].sort((a,b)=>id(a)-id(b)),conflict};
}
function inspect(ctx,action,cards){
 const all=currentSources(ctx);all.rows=all.rows.filter(e=>!(configs[e.cardId].collection==='board'&&id(e)===action?.entityId));
 if(!all.rows.length&&!all.conflict)return {status:'none'};
 const context=runtime.stamp(ctx),sold=(ctx.board||[]).filter(e=>id(e)===action?.entityId&&e.cardId===action.cardId),get=cardFor(cards),
  unknown=reason=>({schema:'sale-reward-counter/v1',status:'unmodeled',context,reason});
 if(action?.kind!=='sell'||!context||sold.length!==1||sold[0].tags?.CONTROLLER!==ctx.playerId||sold[0].tags.ZONE!=='PLAY'||sold[0].tags.CARDTYPE!=='MINION'
  ||!current.visible(sold[0],{zones:['PLAY']})||all.conflict)return unknown('sale-reward-current-source-or-sale-unbound');
 // Only a listener whose condition matches this sale needs a live countdown.
 const requiresRace=all.rows.some(e=>configs[e.cardId].soldRace);
 const requiresTier=all.rows.some(e=>configs[e.cardId].soldTier);
 const soldTypes=requiresRace?require('../data/current-effective-races').read(sold[0],ctx,get):null;
 if(requiresRace&&!soldTypes)return unknown('sale-reward-sold-race-unobserved');
 const soldTier=requiresTier?tierOf(sold[0],get):null;
 if(requiresTier&&(!integer(soldTier)||soldTier===0))return unknown('sale-reward-sold-tier-unobserved');
 const applicable=all.rows.filter(e=>{
  const {soldRace,soldTier:requiredTier}=configs[e.cardId];
  return (!soldRace||soldTypes.races.some(r=>r===soldRace||r==='ALL'))&&(!requiredTier||soldTier===requiredTier);
 }).map(e=>source(e,ctx,get));
 if(!applicable.length)return {status:'none'};
 if(applicable.some(s=>!s))return unknown('sale-reward-current-source-or-sale-unbound');
 if(!integer(ctx.handMax)||ctx.handMax<1||!Array.isArray(ctx.hand)||ctx.hand.length>ctx.handMax||new Set(ctx.hand.map(id)).size!==ctx.hand.length
  ||ctx.hand.some(e=>!integer(id(e))||!e.cardId||e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND'))return unknown('sale-reward-current-hand-capacity-unbound');
 const soldValue=sold[0].tags.BACON_SELL_VALUE??1;if(!integer(soldValue))return unknown('sale-reward-sale-value-unbound');
 const counters=applicable.map(s=>({...s,...(s.triggerKind==='flat-sale'?{triggered:true}:{triggered:s.remaining===1,afterRemaining:s.remaining===1?null:s.remaining-1})})),
  capacity=capacityProjection(counters,ctx.handMax-ctx.hand.length);
 const expected={schema:'sale-reward-counter/v1',status:'bound',context,soldEntityId:action.entityId,soldCardId:action.cardId,soldValue,
  sources:counters,...capacity,handMax:ctx.handMax,handBefore:handRows(ctx.hand),heroCardId:ctx.heroCardId,
  scope:'one owned sale; immediate hand capacity plus conditional protected delay; output order, identities, queue and trigger reset require observation'};
 const joint=saleArrivalCapacity(action.knownGemSaleExpected??action.knownSaleResourceExpected??action.randomMinionSaleExpected,expected);
 return joint?{...expected,[action.knownGemSaleExpected?'jointGemCapacity':'jointSaleCapacity']:joint}:expected;
}
const dueQuality=expected=>expected?.sources?.filter(s=>s.triggered&&s.spellQuality)??[];
function decorate(candidate,ctx,cards){
 if(candidate.action?.kind!=='sell')return candidate;
 const initialSources=currentSources(ctx);if(!initialSources.rows.length&&!initialSources.conflict)return candidate;
 const previousAction=candidate.actionForState,previousTerminal=candidate.terminalForState,actionAt=(node,options)=>previousAction?previousAction(node,options):candidate.action,
  bind=(node,options)=>{const action=actionAt(node,options);if(!action)return null;const expected=inspect(node,action,cards);
   return expected.status==='none'?action:{...action,saleRewardCounterExpected:expected};},initial=bind(ctx);
 return {...candidate,action:initial||candidate.action,actionForState:bind,
  terminalForState:node=>{const action=actionAt(node),expected=action&&inspect(node,action,cards);
   return !!(previousTerminal?previousTerminal(node):candidate.terminal)||!!expected&&expected.status!=='none'&&(expected.status!=='bound'||expected.requested>0||dueQuality(expected).length>0);}};
}
function project(before,draft,candidate,cards){
 if(candidate.action?.kind!=='sell')return {status:'none'};
 const expected=inspect(before,candidate.action,cards);if(expected.status==='none')return expected;
 if(candidate.removeBoard!==candidate.action.entityId||draft.board.some(e=>id(e)===candidate.action.entityId)||candidate.cost!==0
  ||expected.status==='bound'&&candidate.gainGold!==expected.soldValue)
  return {status:'unsupported',reason:'sale-reward-prefix-contradiction'};
 if(expected.status!=='bound'){
  draft.flags={...draft.flags,conditionedOpportunityObservationRequired:{schema:'conditioned-recruit-opportunity/v1',entries:[],reasons:[expected.reason]}};
  return {status:'observation_boundary',expected};
 }
 for(const collection of ['heroPowers','trinkets','board'])draft[collection]=(draft[collection]||[]).map(e=>{
  const s=expected.sources.find(s=>s.entityId===id(e)&&!s.triggered);if(!s)return e;
  const out={...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:s.afterRemaining},scriptDataNum1:s.afterRemaining};
  if(plain(out.tags.CARDTEXT)===plain(rendered(s.cardId,s.remaining,s.threshold,s.spellQuality)))out.tags.CARDTEXT=rendered(s.cardId,s.afterRemaining,s.threshold,s.spellQuality);
  if(plain(out.cardText)===plain(rendered(s.cardId,s.remaining,s.threshold,s.spellQuality)))out.cardText=rendered(s.cardId,s.afterRemaining,s.threshold,s.spellQuality);return out;
 });
 const quality=dueQuality(expected);
 if(quality.length){
  const delta=quality.reduce((sum,{spellQuality:[attack,health]})=>({TavernSpellAttackBuff:sum.TavernSpellAttackBuff+attack,
   TavernSpellHealthBuff:sum.TavernSpellHealthBuff+health}),{TavernSpellAttackBuff:0,TavernSpellHealthBuff:0});
  require('./activation-model').projectKnownSpellQuality(draft,delta,cardFor(cards));
 }
 return {status:expected.requested||quality.length?'observation_boundary':'known',expected};
}
function pendingEntry(before,candidate,cards){
 if(candidate.action?.kind!=='sell')return null;
 const expected=inspect(before,candidate.action,cards);if(expected.status!=='bound'||!expected.requested||joinedSaleCapacity(expected))return null;
 return {...expected.context,kind:'sale-reward-counter-option',sourceEntityId:expected.soldEntityId,sourceCardId:expected.soldCardId,
  value:require('./minion-acquisition-native').unnamedAssetValue(expected.pendingCount),pendingCount:expected.pendingCount,currentGoldGain:0,
  delayedProtectedRange:expected.delayedProtectedRange,
  expected,basis:'existing unnamed-card asset for immediate capacity only; protected delay has no additional priced inventory',
  conditions:['observe-current-source-countdowns','observe-source-attributed-new-tribal-hand-minions',
   ...(expected.delayedProtectedRange[1]>0?['free-hand-space-and-observe-deferred-protected-arrival']:[]),
   'replan-actual-identities-costs-and-use']};
}
function pendingBound(ctx,e,cards){
 const x=e.expected,all=currentSources(ctx),get=cardFor(cards);
 return x?.schema==='sale-reward-counter/v1'&&x.status==='bound'&&equal(x.context,runtime.stamp(ctx))&&x.requested>0&&integer(ctx.handMax)&&ctx.handMax>0&&x.handMax===ctx.handMax
  &&e.sourceEntityId===x.soldEntityId&&e.sourceCardId===x.soldCardId&&e.pendingCount===x.pendingCount
  &&integer(x.pendingCount)&&Object.entries(capacityProjection(x.sources,Math.max(0,x.handMax-x.handBefore.length))).every(([k,v])=>equal(x[k],v))
  &&equal(e.delayedProtectedRange,x.delayedProtectedRange)&&new Set(x.sources.map(s=>s.entityId)).size===x.sources.length
  &&e.value===require('./minion-acquisition-native').unnamedAssetValue(x.pendingCount)&&!ctx.board.some(s=>id(s)===x.soldEntityId)
  &&equal(handRows(ctx.hand),x.handBefore)&&!all.conflict&&x.sources.every(s=>{
   const actual=source(all.rows.find(e=>id(e)===s.entityId),ctx,get);return actual&&(s.triggerKind==='flat-sale'?s.triggered===true
    &&actual.triggerKind===s.triggerKind&&actual.soldTier===s.soldTier&&actual.outputTier===s.outputTier
    :s.triggered===(s.remaining===1)&&s.afterRemaining===(s.triggered?null:s.remaining-1))
    &&actual.cardId===s.cardId&&actual.owner===s.owner&&actual.race===s.race&&actual.quantity===s.quantity&&actual.generatedCardId===s.generatedCardId&&actual.soldRace===s.soldRace
    &&actual.handProtection===s.handProtection&&equal(actual.containerMetadata,s.containerMetadata)&&equal(actual.spellQuality,s.spellQuality)
    &&(s.triggerKind==='flat-sale'||actual.threshold===s.threshold&&actual.remaining===(s.triggered?s.remaining:s.afterRemaining));});
}
const saleFlatSourceModel = (() => {
 const observers=new WeakMap(),IDS=new Set(['BG34_Giant_072','BG34_Giant_072_G']);
 function observe(parser){
  if(observers.has(parser))return observers.get(parser);
  const records=[];observers.set(parser,records);
  parser.on('blockStartDetail',event=>{
   const ledger=parser.lifeResourceLedger(),frame=ledger.frames.at(-1);
   if(event.observation?.channel!=='PowerTaskList'||frame?.type!=='TRIGGER'||!IDS.has(frame.cardId))return;
   records.push({...structuredClone(frame),streamId:ledger.streamId,epoch:ledger.epoch,
    parents:structuredClone(ledger.frames.slice(0,-1))});
   if(records.length>64)records.shift();
  });
  parser.on('blockEndDetail',event=>{
   if(event.channel!=='PowerTaskList')return;
   for(const record of records){
    if(record.streamId!==event.streamId||record.epoch!==event.epoch)continue;
    const frame=record.frameId===event.frameId?record:record.parents.find(f=>f.frameId===event.frameId);
    if(frame)Object.assign(frame,{completed:event.completed,completedAtSource:structuredClone(event.completedAtSource)});
   }
  });
  return records;
 }
 function capture(state){
  const parser=state.parser.originParser??state.parser,records=observe(parser),ledger=parser.lifeResourceLedger();
  return {streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,mark:ledger.watermark(),
   frames:structuredClone(records),gold:structuredClone(ledger.events.filter(e=>e.entityId===state.humanPlayer()?.entityId
    &&['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(e.tag)))};
 }
 function flatSourceProof(action,before,after,source){
  const b=before?.saleRewardCounterProof,a=after?.saleRewardCounterProof,p=b?.flatSourceProof,q=a?.flatSourceProof,
   expected=action.saleRewardCounterExpected,owner=expected?.context.playerId;
  if(source.triggerKind!=='flat-sale'||!source.triggered||!p||!q||p.lost||q.lost||p.streamId!==q.streamId||p.epoch!==q.epoch)return false;
  const completed=f=>f.completed===true&&f.completedAtSource?.channel==='PowerTaskList'
   &&f.completedAtSource.line>f.line&&f.completedAtSource.line<=a.watermark;
  const frames=q.frames.filter(f=>f.entityId===source.entityId&&f.cardId===source.cardId&&f.type==='TRIGGER'
   &&f.owner===owner&&f.channel==='PowerTaskList'&&f.line>b.watermark&&f.line<=a.watermark
   &&f.streamId===p.streamId&&f.epoch===p.epoch&&completed(f)
   &&f.parents.some(parent=>parent.channel==='PowerTaskList'&&parent.owner===owner&&completed(parent)
    &&parent.line>b.watermark&&(parent.type==='POWER'&&parent.entityId===expected.soldEntityId&&parent.cardId===expected.soldCardId
     ||['PLAY','POWER'].includes(parent.type)&&parent.cardId==='TB_BaconShop_DragSell'&&parent.targetId===expected.soldEntityId)
    &&a.sold?.zoneTransitions?.some(z=>z.cardId===expected.soldCardId&&z.from==='PLAY'&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(z.to)
     &&z.channel==='PowerTaskList'&&z.line>b.watermark&&z.line<=a.watermark&&z.causes?.some(c=>c.frameId===parent.frameId))
    &&q.gold.some(row=>row.sequence>p.mark.sequence&&row.channel==='PowerTaskList'&&row.owner===owner
     &&row.line>b.watermark&&row.line<=a.watermark&&row.causes?.some(c=>c.frameId===parent.frameId)
     &&Number.isFinite(row.prev)&&Number.isFinite(row.value)&&(row.tag==='RESOURCES_USED'?row.value<row.prev:row.value>row.prev))));
  if(!frames.length)return false;
  const fresh=(a.generatedAcquisition?.rows??a.hand.map(r=>r.entity)).filter(r=>!b.existingIds.includes(r.id)&&r.tags.CREATOR===source.entityId);
  return fresh.every(r=>r.zoneTransitions?.some(z=>z.cardId===r.cardId&&z.to==='HAND'&&z.channel==='PowerTaskList'
   &&z.line>b.watermark&&z.line<=a.watermark&&z.causes?.some(c=>frames.some(f=>f.frameId===c.frameId&&f.entityId===c.entityId
    &&f.cardId===c.cardId&&c.type==='TRIGGER'&&c.owner===owner))));
 }
 return {capture,flatSourceProof};
})();

function capture(state,action,get){
 const ctx=runtime.fromState(state,get),rows=[...state.entities.values()],x=action.saleRewardCounterExpected;
 const ledger=state.parser.lifeResourceLedger?.();
 return {context:runtime.observedStamp(state),watermark:state.parser?.lineNumber??null,existingIds:[...state.entities.keys()],
  ...(joinedSaleCapacity(x)&&ledger?{saleStream:{streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
   mark:ledger.watermark(),gold:structuredClone(ledger.events.filter(row=>row.entityId===state.humanPlayer()?.entityId
    &&['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(row.tag)))}}:{}),
  ...(x&&ledger&&dueQuality(x).length?{spellQuality:{mark:{...ledger.watermark(),frameSequence:ledger.frameSequence,lost:ledger.lost},
   frames:ledger.identityFrames.filter(f=>f.murlocQualitySale||f.murlocQualitySaleRoot),
   gold:ledger.events.filter(e=>e.entityId===state.humanPlayer()?.entityId&&['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'].includes(e.tag))}}:{}),
  selection:ctx&&inspect(ctx,action,{getCard:get}),sold:clone(state.entities.get(action.entityId)),
  ...(x?.sources.some(s=>s.triggerKind==='flat-sale')?{flatSourceProof:saleFlatSourceModel.capture(state)}:{}),
  ...(x?.sources.some(s=>s.triggered&&(s.triggerKind==='flat-sale'||['BG34_Giant_676','BG34_Giant_676_G'].includes(s.cardId)))?{
   generatedAcquisition:require('./triple-reward').captureGeneratedAcquisition(state,get,{heroCardId:x.heroCardId})}:{}),
  sources:(x?.sources||[]).map(s=>({entity:clone(state.entities.get(s.entityId)),definitionBound:definitionMatches(s.cardId,get?.(s.cardId))})),
  hand:rows.filter(e=>e.tags?.CONTROLLER===ctx?.playerId&&e.tags.ZONE==='HAND').map(e=>{
   const c=get?.(e.cardId),f=(require('../data/season-card-data').seasonCardData(c?.clientBuild)?.catalog.records??catalog)[e.cardId];
   return {entity:clone(e),normalId:f?.identity.normalId??null,races:c?.id===e.cardId&&c.dbfId===f?.identity.dbfId&&c.type==='Minion'
    &&equal(c.races,f.printed.races)?c.races:null,
    tier:tierOf(state.currentEntity?.(e)??e,get),
    definitionBound:!!c&&c.id===e.cardId&&c.dbfId===f?.identity.dbfId&&c.text===f.printed.templateText&&c.type?.toUpperCase()===f.printed.type};})};
}
function validateSpellQualitySale(state,action,get){
 const expected=action.saleRewardCounterExpected,qualitySources=expected?.sources?.filter(s=>s.spellQuality);
 if(!qualitySources?.length)return true;
 const ctx=runtime.fromState(state,get);
 return !!ctx&&equal(inspect(ctx,action,{getCard:get}),expected);
}
function observeQualitySale(expected,before,after,departure){
 const p=before.spellQuality,q=after.spellQuality;
 if(!p||!q||p.mark.lost||q.mark.lost||p.mark.streamId!==q.mark.streamId||p.mark.epoch!==q.mark.epoch)return null;
 const sale=q.frames.find(f=>f.murlocQualitySaleRoot&&f.completed&&f.frameId>p.mark.frameSequence
  &&f.completedAtSource.line<=after.watermark&&f.owner===expected.context.playerId
  &&(f.cardId==='TB_BaconShop_DragSell'&&f.targetId===expected.soldEntityId
   ||f.entityId===expected.soldEntityId&&f.cardId===expected.soldCardId)
  &&departure?.causes?.some(c=>c.frameId===f.frameId));
 if(!sale)return null;
 const proceeds=q.gold.filter(e=>e.sequence>p.mark.sequence&&e.channel==='PowerTaskList'
  &&e.causes.some(c=>c.frameId===sale.frameId)&&integer(e.prev)&&integer(e.value))
  .reduce((sum,e)=>sum+(e.tag==='RESOURCES_USED'?e.prev-e.value:e.value-e.prev),0);
 if(proceeds!==expected.soldValue)return null;
 const rows=[];
 for(const source of dueQuality(expected)){
  const [attack,health]=source.spellQuality;
  const frame=q.frames.find(f=>f.completed&&f.entityId===source.entityId&&f.cardId===source.cardId&&f.owner===source.owner
   &&f.frameId>p.mark.frameSequence&&f.completedAtSource.line<=after.watermark
   &&f.murlocQualitySale?.saleFrameId===sale.frameId
   &&f.counterChanges.some(e=>e.prev===source.remaining&&(e.value===0||e.value===source.threshold))
   &&[['TavernSpellAttackBuff',attack],['TavernSpellHealthBuff',health]].every(([key,amount])=>!amount
    ||f.globalChanges.some(e=>e.key===key&&integer(e.prev)&&e.value-e.prev===amount)));
  if(!frame)return null;
  rows.push({sourceEntityId:source.entityId,sourceCardId:source.cardId,attack,health,frameId:frame.frameId});
 }
 return rows;
}
function receipt(action,before,after){
 const result=receiptWithHandArrivals(action,before,after),expected=action.saleRewardCounterExpected;
 if(result.status!=='confirmed'||!dueQuality(expected).length)return result;
 const p=before.saleRewardCounterProof,q=after.saleRewardCounterProof,
  departure=q.sold?.zoneTransitions?.find(e=>e.from==='PLAY'&&e.channel==='PowerTaskList'&&e.cardId===expected.soldCardId
   &&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(e.to)&&e.line>p.watermark&&e.line<=q.watermark),
  effects=observeQualitySale(expected,p,q,departure);
 return effects?{...result,rewardStatus:expected.requested?result.rewardStatus:'spell-quality-confirmed',
  spellQuality:{status:'confirmed',actualGainConfirmed:true,effects}}:
  {...result,status:'unobserved',reason:'sale-spell-quality-source-write-unobserved',spellQuality:{status:'unobserved',actualGainConfirmed:false}};
}
function receiptWithHandArrivals(action,before,after){
 const x=action.saleRewardCounterExpected,b=before?.saleRewardCounterProof,a=after?.saleRewardCounterProof,
  fail=reason=>({status:'unobserved',reason,prefixConfirmed:false,counterConfirmed:false,rewardStatus:'unobserved',actualGainConfirmed:false});
 if(action.kind!=='sell'||x?.status!=='bound'||x.schema!=='sale-reward-counter/v1'||x.soldEntityId!==action.entityId||x.soldCardId!==action.cardId
  ||!equal(b?.selection,x)||!equal(b.context,x.context)||!equal(a?.context,x.context)||!integer(b.watermark)||!integer(a.watermark)||a.watermark<=b.watermark
  ||b.sold?.id!==action.entityId||b.sold.cardId!==action.cardId||b.sold.tags?.ZONE!=='PLAY'||b.sold.tags.CONTROLLER!==x.context.playerId
  ||a.sold?.tags?.ZONE==='PLAY'||!Number.isFinite(before.gold)||!Number.isFinite(after.gold)||after.gold<before.gold+x.soldValue)return fail('sale-prefix-or-context-unconfirmed');
 const randomJoin=action.randomMinionSaleExpected&&x.requested>0,
  capacity=joinedSaleCapacity(x),joint=capacity&&!randomJoin&&saleArrivalAllocation(action,before,after),
  departure=a.sold?.zoneTransitions?.find(move=>move.cardId===action.cardId&&move.from==='PLAY'
   &&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(move.to)&&move.channel==='PowerTaskList'
   &&move.line>b.watermark&&move.line<=a.watermark),
  closed=joint&&joint.counterArrivals===0&&b.saleStream&&a.saleStream
   &&!b.saleStream.lost&&!a.saleStream.lost&&b.saleStream.streamId===a.saleStream.streamId&&b.saleStream.epoch===a.saleStream.epoch
   &&departure?.causes?.some(frame=>frame.type==='POWER'&&frame.channel==='PowerTaskList'&&frame.owner===x.context.playerId
    &&(frame.entityId===action.entityId&&frame.cardId===action.cardId
     ||frame.cardId==='TB_BaconShop_DragSell'&&frame.targetId===action.entityId)
    &&frame.line>b.watermark&&a.saleStream.gold.some(row=>row.sequence>b.saleStream.mark.sequence
     &&row.channel==='PowerTaskList'&&row.owner===x.context.playerId&&row.line>=frame.line&&row.line<=a.watermark
     &&row.causes?.some(cause=>cause.frameId===frame.frameId)&&row.sourceWindow?.frameId===frame.frameId
     &&row.sourceWindow.completed===true&&row.sourceWindow.endLine<=a.watermark)),
  prefix=(reason,counterConfirmed)=>({...fail(reason),stage:'closed-sale-prefix',prefixConfirmed:true,counterConfirmed,
   closedSaleConfirmed:true,rewardStatus:'capacity-constrained-reward-unobserved',arrivals:0,incomingIds:[],
   context:x.context,soldEntityId:x.soldEntityId,soldCardId:x.soldCardId,jointAllocation:joint});
 if(capacity&&!randomJoin&&!joint)return fail('joint-sale-arrival-allocation-unconfirmed');
 const counterConfirmed=x.sources.some(s=>s.triggerKind!=='flat-sale'),flatTriggerConfirmed=x.sources.some(s=>s.triggerKind==='flat-sale');
 for(const s of x.sources){
  const p=b.sources.find(r=>id(r.entity)===s.entityId),q=a.sources.find(r=>id(r.entity)===s.entityId),
   fact=definitionFact(s.cardId),
   actual=q&&source(q.entity,x.context,cid=>q.definitionBound&&fact?{
    id:cid,dbfId:fact.identity.dbfId,type:configs[cid].sdkType,set:'Battlegrounds',text:fact.printed.templateText,
    cost:fact.printed.cost,scriptNums:fact.printed.scriptSlots}:null,{allowZero:true});
  if(!p?.definitionBound||!q?.definitionBound||p.entity.cardId!==s.cardId||!actual||actual.cardId!==s.cardId||actual.threshold!==s.threshold
   ||!equal(actual.containerMetadata,s.containerMetadata)
   ||s.triggerKind!=='flat-sale'&&((!s.triggered&&actual.remaining!==s.afterRemaining)||!current.currentTag(q.entity,'TAG_SCRIPT_DATA_NUM_1')
   ||q.entity.tagSources?.TAG_SCRIPT_DATA_NUM_1?.channel!=='PowerTaskList'||q.entity.tagSources.TAG_SCRIPT_DATA_NUM_1.line<=b.watermark
   ||q.entity.tagSources.TAG_SCRIPT_DATA_NUM_1.line>a.watermark))return fail('source-countdown-unconfirmed');
  if(s.triggerKind==='flat-sale'&&!saleFlatSourceModel.flatSourceProof(action,before,after,s))return fail('flat-sale-source-trigger-unconfirmed');
 }
 if(randomJoin){
  const allocation=require('./random-minion-sale').settleJoined(action,before,after);
  if(!allocation)return fail('joint-sale-arrival-allocation-unconfirmed');
  const {counterIds,protectedPending}=allocation;
  return {status:'confirmed',stage:'closed-sale-and-source-arrivals',prefixConfirmed:true,counterConfirmed,flatTriggerConfirmed,
   rewardStatus:protectedPending?'protected-reward-awaiting-observation':counterIds.length?'source-attributed-arrival-confirmed':'capacity-constrained-reward-unobserved',
   arrivals:counterIds.length,incomingIds:counterIds,actualGainConfirmed:counterIds.length>0,
   protectedDelayPossible:protectedPending>0,protectedPending,
   context:x.context,soldEntityId:x.soldEntityId,soldCardId:x.soldCardId,jointAllocation:allocation};
 }
 if(joint?.counterArrivals===0)return closed
  ?{...prefix('capacity-constrained-reward-unobserved',counterConfirmed),flatTriggerConfirmed}
  :fail('joint-sale-prefix-still-settling');
 const countedFail=reason=>({...fail(reason),stage:'counter-progress-reward-unconfirmed',prefixConfirmed:true,counterConfirmed,flatTriggerConfirmed,
  rewardStatus:x.delayedProtectedRange[1]>0?'protected-reward-awaiting-observation':'reward-arrival-unobserved',
  protectedDelayPossible:x.delayedProtectedRange[1]>0,sourceOrderUnknown:!x.sourceOrderKnown,
  delayedProtectedRange:x.delayedProtectedRange});
 if(!x.requested)return {status:'confirmed',stage:'counter-progress',prefixConfirmed:true,counterConfirmed,flatTriggerConfirmed,
  rewardStatus:'not-triggered',arrivals:0,actualGainConfirmed:false};
 if(!x.pendingCount&&!x.protectedRequested){
  if(flatTriggerConfirmed&&!counterConfirmed&&equal(handRows(a.hand.map(r=>r.entity)),x.handBefore))
   return {status:'confirmed',stage:'closed-flat-sale-prefix',prefixConfirmed:true,counterConfirmed:false,flatTriggerConfirmed:true,
    rewardStatus:'capacity-constrained-reward-unobserved',arrivals:0,incomingIds:[],actualGainConfirmed:false,burned:null,
    context:x.context,soldEntityId:x.soldEntityId,soldCardId:x.soldCardId};
  return countedFail('full-hand-no-reward-arrival-proven');
 }
 const triggered=x.sources.filter(s=>s.triggered);
 if(triggered.length===1&&(triggered[0].triggerKind==='flat-sale'||['BG34_Giant_676','BG34_Giant_676_G'].includes(triggered[0].cardId))){
  const s=triggered[0],beforeHand=b.hand.map(r=>require('./activation-spell-payout').handRow(r.entity)),
   afterHand=a.hand.map(r=>require('./activation-spell-payout').handRow(r.entity)),
   merged=require('./triple-reward').verifyGeneratedAcquisition({
   sourceEntityId:x.soldEntityId,sourceCardId:x.soldCardId,targetEntityId:s.entityId,targetCardId:s.cardId,
   owner:x.context.playerId,heroCardId:x.heroCardId,requested:s.quantity,arrivals:x.pendingCount,handMax:x.handMax,
   handBefore:beforeHand.sort((a,b)=>a.id-b.id)
  },b,a,{...before,handCards:beforeHand},{...after,handCards:afterHand},{creatorIds:[s.entityId],removedEntityId:x.soldEntityId,receiptAction:action,
   acceptCard:(r,raw)=>r.cardType==='MINION'&&(s.triggerKind==='flat-sale'
    ?tierOf({cardId:r.cardId,tags:raw.tags},cid=>cid===raw.cardId?raw.card:null)===s.outputTier
    :catalog[r.cardId]?.printed.races?.some(race=>race===s.race||race==='ALL'))});
  if(merged.confirmed)return {...merged,status:'confirmed',stage:'source-counter-and-generated-merge',prefixConfirmed:true,counterConfirmed,flatTriggerConfirmed,
   rewardStatus:'source-attributed-merged-arrival-confirmed',arrivals:merged.generatedCount,
   context:x.context,soldEntityId:x.soldEntityId,soldCardId:x.soldCardId,actualGainConfirmed:true};
 }
 const gained=a.hand.filter(r=>!b.existingIds.includes(id(r.entity))&&x.sources.some(s=>s.triggered&&r.entity.tags?.CREATOR===s.entityId
  &&(r.entity.tags.CREATOR_DBID==null||r.entity.tags.CREATOR_DBID===s.dbfId)
  &&(s.generatedCardId?r.definitionBound&&r.entity.cardId===s.generatedCardId:s.outputTier?r.definitionBound&&r.tier===s.outputTier&&r.entity.tags.CARDTYPE==='MINION'
   :Array.isArray(r.races)&&(r.races.includes(s.race)||r.races.includes('ALL'))))),seen=new Map();
 if(gained.some(r=>r.entity.tags.PREMIUM===1&&r.normalId))
  return countedFail('source-attributed-golden-merge-unconfirmed');
 if(gained.length<Math.max(joint?joint.counterArrivals:x.pendingCount,x.protectedRequested)||gained.length>x.requested)
  return countedFail('source-attributed-tribal-arrival-unconfirmed');
 for(const r of gained){const e=r.entity,t=e.tags,s=x.sources.find(s=>s.entityId===t.CREATOR);
  const count=(seen.get(s.entityId)||0)+1,type=s.generatedCardId?catalog[s.generatedCardId].printed.type:'MINION';
  if(count>s.quantity||t.CARDTYPE!==type||!current.visible(e,{types:[type],zones:['HAND']})||t.CONTROLLER!==x.context.playerId
   ||e.tagSnapshot.line<=b.watermark||e.tagSnapshot.line>a.watermark||['CONTROLLER','ZONE','CARDTYPE','CREATOR'].some(k=>!current.currentTag(e,k)
    ||e.tagSources?.[k]?.channel!=='PowerTaskList'||e.tagSources[k].line<=b.watermark||e.tagSources[k].line>a.watermark))return countedFail('arrival-observation-or-source-ambiguous');
  seen.set(s.entityId,count);
 }
 if(x.sources.some(s=>s.triggered&&configs[s.cardId]?.handProtection==='wait-for-space'&&(seen.get(s.entityId)||0)<s.quantity))
  return countedFail('protected-source-arrival-still-unobserved');
 return {status:'confirmed',stage:'source-counter-and-hand-arrival',prefixConfirmed:true,counterConfirmed,flatTriggerConfirmed,
  rewardStatus:'source-attributed-arrival-confirmed',arrivals:gained.length,incomingIds:gained.map(r=>id(r.entity)),
  context:x.context,soldEntityId:x.soldEntityId,soldCardId:x.soldCardId,...(joint?{jointAllocation:joint}:{}),actualGainConfirmed:true};
}
module.exports={configs,definitionMatches,source,inspect,decorate,project,pendingEntry,pendingBound,capture,receipt,tierOf,validateSpellQualitySale};
