'use strict';
const _reqMinionAcquisitionNative = () => require('./minion-acquisition-native');

// Shared purchase-triggered hand resources. The purchase is the only real
// prefix; random identities, taught spells and delayed full-hand arrivals are
// observed separately. No reward card is created by this model.
const facts=require('../data/card-catalog.json').records,current=require('../data/current-visible-state'),
 slots=require('../data/current-script-slots'),runtime=require('./spell-runtime-context'),
 {seasonCardData}=require('../data/season-card-data'),
 {coinPurchaseProgress}=require('../data/observed-counters'),
 equal=require('node:util').isDeepStrictEqual,id=e=>e?.id??e?.entityId,
 integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
const boardRewardRules=Object.fromEntries(['BG28_903','BG28_903_G','BG28_HERO_801_Buddy','BG28_HERO_801_Buddy_G',
 'BG34_Giant_309','BG34_Giant_309_G'].flatMap(cardId=>{
  const clause=require('./card-taxonomy').lookup(cardId)?.clauses.find(c=>c.trigger==='ON_BUY'&&c.op==='ACQUIRE_CARD');
  const rule=clause?.params.purchaseReward;
  return rule?.reward==='tavern-spell'&&clause.scope==='HAND_OR_PLAYER'?[[cardId,{
   kind:rule.sameTier?'same-tier-tavern-spell':'random-tavern-spell',trigger:rule.input,
   ...(rule.threshold?{threshold:rule.threshold,inlineRemaining:true}:{supply:facts[cardId].printed.scriptSlots[0]}),
   rewardCount:rule.count,sourceType:'MINION',
  }]]:[];
 }));
const SULFURAS='TB_BaconShop_HP_087t';
const RULES=Object.freeze({
 BG32_MagicItem_278:{kind:'purchased-stats-satellite',trigger:'minion',uses:2},
 BG36_MagicItem_840:{kind:'random-tavern-spell',trigger:'mech',minimumCost:2},
 BG30_MagicItem_982:{kind:'random-battlecry-minion',trigger:'battlecry',threshold:2},
 BG35_MagicItem_750:{kind:'taught-murloc',trigger:'tavern-spell',limit:2},
 BG20_HERO_280p5:{kind:'random-purchased-copy',trigger:'minion',threshold:3,charges:1,sourceType:'HERO_POWER'},
 TB_BaconShop_HP_048:{kind:'known-brann',trigger:'battlecry',threshold:4,onceGame:true,sourceType:'HERO_POWER'},
 TB_BaconShop_HP_087:{kind:'hero-power-unlock',trigger:'card',threshold:12,inlineRemaining:true,sourceType:'HERO_POWER',upgradeTo:SULFURAS},
 BG20_HERO_242p:{kind:'triple-reward',trigger:'tier',threshold:20,sourceType:'HERO_POWER'},
 TB_BaconShop_HP_066:{kind:'observed-purchase-resource',trigger:'minion',observationOnly:true,sourceType:'HERO_POWER'},
 ...boardRewardRules,
});
const HP066='TB_BaconShop_HP_066',COIN='BG28_810';
function clearObservedPurchaseProgress(state){
 for(const e of state.entities.values())delete e.hp066PurchaseProgress;
 for(const frame of state.parser.lifeResourceLedger().frames){delete frame.hp066Purchase;delete frame.hp066Reward;}
}
function observedPurchaseContext(state){
 const ledger=state.parser.lifeResourceLedger(),owner=state.humanPlayer()?.playerId;
 if(state.restored||state.logTruncated||ledger.lost||typeof state.gameId!=='string'||!state.gameId||!integer(owner)||!owner){
  clearObservedPurchaseProgress(state);return null;
 }
 for(const e of state.entities.values())if(e.hp066PurchaseProgress){
  const p=e.hp066PurchaseProgress;
  if(e.cardId!==HP066||e.tags.CONTROLLER!==owner||!current.visible(e,{types:['HERO_POWER'],zones:['PLAY']})
   ||p.gameId!==state.gameId||p.owner!==owner||p.streamId!==ledger.streamId||p.epoch!==ledger.epoch
   ||p.sourceId!==id(e)||p.cardId!==e.cardId)delete e.hp066PurchaseProgress;
 }
 const clientBuild=state.parser.clientBuild,season=state.parser.gameType==='GT_BATTLEGROUNDS'&&seasonCardData(clientBuild);
 return {ledger,owner,clientBuild,get:season?season.card:state.cardFor??require('./elemental-turn-progress').cardFor};
}
function observedPurchaseSource(state,sourceId,context){
 const e=state.entities.get(sourceId);
 return e?.cardId===HP066&&e.tags.CONTROLLER===context.owner&&definition(e,context.get)
  &&current.visible(e,{types:['HERO_POWER'],zones:['PLAY']})?e:null;
}
function onBlockStart(state,b){
 const actor=state.entities.get(b.entityId);
 if(!(b.type==='PLAY'&&actor?.cardId==='TB_BaconShop_DragBuy'
   ||b.type==='TRIGGER'&&actor?.cardId===HP066))return;
 const c=observedPurchaseContext(state);if(!c||state.phase!=='recruit'||b.observation?.channel!=='PowerTaskList')return;
 const frame=c.ledger.frames.find(f=>f.frameId===b.frameId);
 if(!frame)return;
 if(b.type==='PLAY'&&actor?.cardId==='TB_BaconShop_DragBuy'){
  const sources=[...state.entities.values()].filter(e=>observedPurchaseSource(state,id(e),c)).map(id);
  if(!sources.length)return;
  const target=state.entities.get(b.targetId),bob=state.botPlayer()?.playerId,
   visible=target&&current.visible(target,{types:['MINION','SPELL','BATTLEGROUND_SPELL'],zones:['PLAY']})
    &&target.tags.CONTROLLER===bob&&bob!==c.owner;
  if(visible&&target.tags.CARDTYPE!=='MINION')return;
  frame.hp066Purchase={gameId:state.gameId,owner:c.owner,streamId:c.ledger.streamId,epoch:c.ledger.epoch,
   sourceIds:sources,targetId:b.targetId,cardId:target?.cardId,shopOwner:bob,known:frame.owner===c.owner&&!!visible&&target.tags.CARDTYPE==='MINION'
    &&purchaseKind(target,{playerId:c.owner,botPlayerId:bob,clientBuild:c.clientBuild},c.get,false)?.type==='minion',
   enteredHand:false,rewards:[]};
 }else if(b.type==='TRIGGER'&&actor?.cardId===HP066&&observedPurchaseSource(state,id(actor),c)){
  const root=c.ledger.frames.findLast(f=>f.hp066Purchase?.known&&f.hp066Purchase.sourceIds.includes(id(actor)));
  if(root)frame.hp066Reward={sourceId:id(actor),buyFrameId:root.frameId,startLine:b.observation.line};
 }
}
function onTag(state,ev){
 const handEntry=ev.tag==='ZONE'&&ev.value==='HAND',ownership=ev.tag==='CONTROLLER';
 if(!ev.entity.hp066PurchaseProgress&&!handEntry&&!ownership)return;
 const roots=state.parser.lifeResourceLedger().frames.filter(f=>f.hp066Purchase?.targetId===id(ev.entity));
 if(!ev.entity.hp066PurchaseProgress&&!roots.length)return;
 const c=observedPurchaseContext(state);if(!c||state.parser.appliedSource?.channel!=='PowerTaskList')return;
 if(!handEntry&&!ownership)return;
 for(const root of roots){
  const p=root.hp066Purchase,e=ev.entity,observed=e.tagSources?.[ev.tag];
  if(!p?.known||p.acquired||e.cardId!==p.cardId||e.tags.CARDTYPE!=='MINION'
   ||observed?.channel!=='PowerTaskList'||observed.initial!==false||observed.cardId!==p.cardId
   ||observed.line!==state.parser.appliedSource.line||observed.line<=root.line
   ||root.type!=='PLAY'||root.cardId!=='TB_BaconShop_DragBuy'||root.owner!==p.owner)continue;
  if(handEntry){
   const move=e.zoneTransitions?.at(-1);
   if(move?.cardId===p.cardId&&!move.initial&&move.from==='PLAY'&&move.to==='HAND'
    &&move.channel==='PowerTaskList'&&move.line===observed.line
    &&move.causes?.some(f=>f.frameId===root.frameId&&f.type===root.type&&f.cardId===root.cardId&&f.owner===p.owner)){
    p.enteredHand=true;p.handEntry={line:observed.line,frameId:root.frameId};
   }
  }else if(ev.value===p.owner&&ev.prev===p.shopOwner){
   // Capture ancestry while the applied CONTROLLER event is inside this
   // actual buy root; the parser does not persist causes on that tag.
   p.ownerEntry={line:observed.line,frameId:root.frameId,from:ev.prev,to:ev.value};
  }
  if(p.handEntry&&p.ownerEntry)p.acquired={entityId:id(e),cardId:p.cardId,cardType:'MINION',
   fromOwner:p.shopOwner,owner:p.owner,handLine:p.handEntry.line,ownerLine:p.ownerEntry.line,
   frameId:root.frameId,rootLine:root.line,channel:'PowerTaskList',streamId:p.streamId,epoch:p.epoch};
 }
}
function onBlockEnd(state,b){
 if(!b.hp066Reward&&!b.hp066Purchase)return;
 const c=observedPurchaseContext(state);if(!c)return;
 const reward=b.hp066Reward;
 if(reward){
  const root=c.ledger.frames.find(f=>f.frameId===reward.buyFrameId),purchase=root?.hp066Purchase,
   source=observedPurchaseSource(state,reward.sourceId,c),end=b.completedAtSource?.line,
   coin=c.get(COIN),fixed=facts[COIN],matches=f=>f.frameId===b.frameId&&f.entityId===reward.sourceId
    &&f.cardId===HP066&&f.owner===c.owner&&f.type==='TRIGGER'&&f.channel==='PowerTaskList';
  if(purchase&&source&&b.completed&&!b.lost&&b.streamId===c.ledger.streamId&&b.epoch===c.ledger.epoch
   &&b.channel==='PowerTaskList'&&b.completedAtSource?.channel==='PowerTaskList'
   &&coin?.dbfId===fixed.identity.dbfId&&coin.type==='Battleground_spell'&&coin.set==='Battlegrounds'
   &&plain(coin.text)===plain(fixed.printed.templateText??fixed.printed.text)){
   const arrivals=[...state.entities.values()].filter(e=>e.cardId===COIN&&e.tags.CONTROLLER===c.owner
    &&e.tags.CREATOR===reward.sourceId&&current.visible(e,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})
    &&['CARDTYPE','CONTROLLER','CREATOR','ZONE'].every(k=>current.currentTag(e,k)&&e.tagSources[k]?.channel==='PowerTaskList'
     &&e.tagSources[k].line>reward.startLine&&e.tagSources[k].line<=end)
    &&e.tagSnapshot?.complete===true&&['full','full-update'].includes(e.tagSnapshot.kind)
    &&e.tagSnapshot.line>reward.startLine&&e.tagSnapshot.line<=end
    &&e.zoneTransitions?.some(z=>z.cardId===COIN&&z.to==='HAND'&&z.channel==='PowerTaskList'
     &&z.line>reward.startLine&&z.line<=end&&z.causes?.some(matches)
     &&z.causes.some(f=>f.frameId===root.frameId&&f.cardId==='TB_BaconShop_DragBuy'&&f.owner===c.owner)));
   if(arrivals.length===1)purchase.rewards.push({sourceId:reward.sourceId,entityId:id(arrivals[0]),
    frameId:b.frameId,line:end});
  }
 }
 const purchase=b.hp066Purchase;if(!purchase)return;
 const acquired=purchase.acquired,end=b.completedAtSource?.line,
  bought=b.type==='PLAY'&&b.cardId==='TB_BaconShop_DragBuy'&&b.owner===c.owner
   &&b.completed&&!b.lost&&b.channel==='PowerTaskList'&&b.completedAtSource?.channel==='PowerTaskList'
   &&purchase.gameId===state.gameId&&purchase.streamId===c.ledger.streamId&&purchase.epoch===c.ledger.epoch
   &&purchase.owner===c.owner&&purchase.known&&acquired?.entityId===purchase.targetId&&acquired.cardId===purchase.cardId
   &&acquired.cardType==='MINION'&&acquired.fromOwner===purchase.shopOwner&&acquired.owner===c.owner
   &&acquired.frameId===b.frameId&&acquired.rootLine===b.line&&acquired.channel==='PowerTaskList'
   &&acquired.streamId===c.ledger.streamId&&acquired.epoch===c.ledger.epoch
   &&acquired.handLine>b.line&&acquired.handLine<=end&&acquired.ownerLine>b.line&&acquired.ownerLine<=end;
 for(const sourceId of purchase.sourceIds){
  const source=observedPurchaseSource(state,sourceId,c);if(!source)continue;
  if(!bought){delete source.hp066PurchaseProgress;continue;}
  const rewards=purchase.rewards.filter(r=>r.sourceId===sourceId),previous=source.hp066PurchaseProgress;
  if(rewards.length===1){
   source.hp066PurchaseProgress={gameId:state.gameId,owner:c.owner,streamId:c.ledger.streamId,epoch:c.ledger.epoch,
    sourceId,cardId:HP066,count:0,anchorBuyFrameId:b.frameId,anchorRewardFrameId:rewards[0].frameId,
    anchorCoinEntityId:rewards[0].entityId,anchorLine:rewards[0].line,lastBuyFrameId:b.frameId,line:end};
  }else if(previous&&b.frameId>previous.lastBuyFrameId){
   if(previous.count>=2)delete source.hp066PurchaseProgress;
   else source.hp066PurchaseProgress={...previous,count:previous.count+1,lastBuyFrameId:b.frameId,line:end};
  }
 }
}
function resourceSources(ctx){return [...(ctx.trinkets||[]),...(ctx.heroPowers||[]),
 ...(ctx.board||[]).filter(e=>RULES[e.cardId]?.sourceType==='MINION'&&!e.tags?.SILENCED&&!e.tags?.DORMANT)].filter(e=>RULES[e.cardId]);}
function definition(e,get){const f=facts[e?.cardId],c=e&&get(e.cardId);return !!RULES[e?.cardId]&&f?.status==='resolved'
 &&c?.id===e.cardId&&c.dbfId===f.identity.dbfId&&c.type===({HERO_POWER:'Hero_power',MINION:'Minion'}[RULES[e.cardId].sourceType]??'Battleground_trinket')&&c.set==='Battlegrounds'
 &&plain(c.text)===plain(f.printed.templateText??f.printed.text)
 &&f.printed.scriptSlots.every((v,i)=>(c.scriptNums?.[i]??null)===v);}
function rendered(cardId,remaining,limit){return String(facts[cardId].printed.templateText)
 .replaceAll('{0}',String(remaining)).replaceAll('{1}',String(limit))
 .replaceAll('@',cardId==='BG20_HERO_242p'||RULES[cardId].inlineRemaining?String(remaining):'@');}
function source(e,ctx,get){
 const rule=RULES[e?.cardId],t=e?.tags||{};if(!rule||!definition(e,get)||!current.visible(e,{types:[rule.sourceType??'BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||t.CONTROLLER!==ctx.playerId||!integer(id(e))||id(e)<=0)return null;
 if(rule.onceGame&&(t.EXHAUSTED===1&&current.currentTag(e,'EXHAUSTED')||require('../data/current-hero-power').disabled(e)===true))
  return {entityId:id(e),cardId:e.cardId,kind:rule.kind,sourceType:rule.sourceType,inactive:true};
 const remaining=rule.threshold||rule.limit||rule.uses||rule.supply?slots.read(e,1).value:null,limit=rule.uses??(rule.limit?slots.read(e,2).value:null),
  charges=rule.charges?slots.read(e,2).value:null;
 if(rule.charges&&(!integer(charges)||charges>rule.charges))return null;
 if(rule.threshold&&(!integer(remaining)||remaining<(charges===0?0:1)||remaining>rule.threshold)
  ||rule.limit&&(!integer(remaining)||remaining>rule.limit||limit!==rule.limit)
  ||rule.uses&&(!integer(remaining)||remaining>rule.uses||!slots.unused(e,2))
  ||rule.supply&&(!integer(remaining)||remaining>rule.supply))return null;
 const template=facts[e.cardId].printed.templateText,live=[t.CARDTEXT,e.cardText].filter(v=>v!=null),
  allowed=[template,rendered(e.cardId,remaining,limit),...template.split('@'),...rendered(e.cardId,remaining,limit).split('@')].map(plain);
 if(live.some(v=>!allowed.includes(plain(v))))return null;
 if(rule.observationOnly){
  const p=coinPurchaseProgress(e,ctx);
  if(p)
   return {entityId:id(e),cardId:e.cardId,kind:'purchase-coin',sourceType:rule.sourceType,
    counterStatus:'observed-reward-anchor',remaining:3-p.count,limit:null,threshold:3,progress:structuredClone(p)};
  return {entityId:id(e),cardId:e.cardId,kind:rule.kind,sourceType:rule.sourceType,
   observationOnly:true,counterStatus:'unmodeled',remaining:null,limit:null,threshold:null};
 }
 return {entityId:id(e),cardId:e.cardId,kind:rule.kind,remaining,limit,threshold:rule.threshold??null,
  ...(rule.uses?{uses:rule.uses}:{}),...(rule.uses||rule.limit?{inactive:remaining===0}:{}),
  ...(rule.minimumCost!=null?{minimumCost:rule.minimumCost}:{}),
  ...(rule.upgradeTo?{upgradeTo:rule.upgradeTo}:{}),
  ...(rule.sourceType?{sourceType:rule.sourceType,charges,inactive:charges===0||rule.supply!=null&&remaining===0}:{}),
  ...(rule.rewardCount!=null?{rewardCount:rule.supply?Math.min(rule.rewardCount,remaining):rule.rewardCount}:{}),
  ...(rule.supply&&remaining>0&&remaining<rule.rewardCount?{additionalRewardUnobserved:true}:{})};
}
function purchaseTier(entity,card,fixed){
 const tags=entity.tags;
 if(Object.hasOwn(tags,'TECH_LEVEL')||entity.tagSources?.TECH_LEVEL)
  return current.currentTag(entity,'TECH_LEVEL')?tags.TECH_LEVEL:null;
 return card?.id===entity.cardId&&card.dbfId===fixed?.identity.dbfId&&(card.techLevel??card.tier)===fixed.printed.tier
  ?fixed.printed.tier:null;
}
function purchaseKind(entity,ctx,get,needRace){
 if(entity?.tags?.CARDTYPE==='MINION'){
  const records=seasonCardData(ctx.clientBuild??ctx.game?.clientBuild)?.catalog.records??facts,
   c=get(entity.cardId),f=records[entity.cardId],types=needRace?require('../data/current-effective-races').read(entity,ctx,get):null;
  if(c?.id!==entity.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Minion')return null;
  const races=types?.races.map(require('../data/current-static-races').normalize),tag=entity.tags.BATTLECRY,
   battlecry=tag===1?true:tag===0?false:(c.mechanics||[]).includes('BATTLECRY');
  return {type:'minion',mech:races?races.includes('MECH')||races.includes('ALL'):null,battlecry,
   tier:current.currentTag(entity,'TECH_LEVEL')?entity.tags.TECH_LEVEL:null,
   printedTier:purchaseTier(entity,c,f)};
 }
 const kind=require('./spell-trigger-source').spellTriggerSource(entity,get);
 return kind==='tavern'?{type:'tavern-spell',tier:current.currentTag(entity,'TECH_LEVEL')?entity.tags.TECH_LEVEL:null}:kind==='ordinary'?{type:'ordinary-spell'}:null;
}
function inspect(ctx,action,cards){
 if(action?.kind!=='buy')return {status:'none'};
 const sources=resourceSources(ctx),get=cid=>cards?.getCard?.(cid,false);
 if(!sources.length)return {status:'none'};
 const context=runtime.stamp(ctx),bought=(ctx.shop||[]).find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  kind=bought&&purchaseKind(bought,ctx,get,sources.some(e=>RULES[e.cardId].trigger==='mech')),
  unmodeled=reason=>({schema:'purchase-trinket-resource/v1',status:'unmodeled',context,reason});
 if(!context||!bought||bought.tags.CONTROLLER!==ctx.botPlayerId||bought.tags.ZONE!=='PLAY'||!kind
  ||new Set(sources.map(id)).size!==sources.length)
  return unmodeled('purchase-or-current-type-unobserved');
 const unknown=sources.filter(e=>RULES[e.cardId].trigger==='mech'&&kind.type==='minion'&&kind.mech===null)
  .map(e=>({entityId:id(e),cardId:e.cardId,reason:'purchased-minion-effective-race-unobserved'}));
 const relevant=sources.filter(e=>{const rule=RULES[e.cardId];return rule.trigger==='mech'?kind.type==='minion'&&kind.mech===true
  :rule.trigger==='battlecry'?kind.type==='minion'&&kind.battlecry:rule.trigger==='minion'?kind.type==='minion'
   :['tier','card'].includes(rule.trigger)?['minion','tavern-spell'].includes(kind.type):kind.type==='tavern-spell';});
 if(!relevant.length)return unknown.length?unmodeled(unknown[0].reason):{status:'none'};
 const mapped=relevant.map(e=>source(e,ctx,get));
 if(mapped.some(s=>s?.kind==='purchase-coin'&&s.progress.awaitingReward))return unmodeled('purchase-coin-arrival-requires-observation');
 unknown.push(...relevant.filter((_,i)=>!mapped[i]).map(e=>({entityId:id(e),cardId:e.cardId,reason:'purchase-trinket-source-or-counter-unobserved'})));
 const tierKnown=integer(kind.tier)&&kind.tier>=1&&kind.tier<=7,spellTier=kind.printedTier,
  boardCopies=kind.type==='minion'&&mapped.some(s=>s?.sourceType==='MINION'&&s.cardId===bought.cardId)
   ?require('./copy-eligibility').copyAcquisition(bought,ctx,cards):null,
  bound=mapped.filter(s=>{
   if(!s||s.inactive)return false;
   const merging=boardCopies?.completes&&boardCopies.ownedIds.includes(s.entityId);
   const reason=merging?'purchase-source-triple-order-unobserved'
    :s.upgradeTo&&s.remaining===1&&!require('./end-turn-trinket').statDefinition(s.upgradeTo,get(s.upgradeTo))
     ?'purchase-power-upgrade-definition-unavailable'
    :s.kind==='triple-reward'&&!tierKnown||s.kind==='same-tier-tavern-spell'&&!(integer(spellTier)&&spellTier>=1&&spellTier<=7)
     ?'current-purchased-tier-unobserved':null;
   if(!reason)return true;
   unknown.push({entityId:s.entityId,cardId:s.cardId,reason});return false;
  });
 if(!bound.length)return unknown.length?unmodeled(unknown[0].reason):{status:'none'};
 if(!Array.isArray(ctx.hand)||!integer(ctx.handMax)||ctx.handMax<1||ctx.hand.length>=ctx.handMax)
  return unmodeled('current-hand-capacity-unobserved');
 const satellite=bound.some(s=>s.kind==='purchased-stats-satellite');
 if(satellite&&(!current.currentTag(bought,'ATK')||!current.currentTag(bought,'HEALTH')
  ||![bought.tags.ATK,bought.tags.HEALTH].every(integer)||bought.tags.HEALTH<1))
  return unmodeled('purchased-satellite-current-stats-unobserved');
 const rows=bound.map(s=>{const progress=s.kind==='triple-reward'?kind.tier:1;return {...s,
  ...(s.kind==='purchased-stats-satellite'?{purchasedStats:{attack:bought.tags.ATK,health:bought.tags.HEALTH}}:{}),
  ...(s.kind==='same-tier-tavern-spell'?{spellTier}:{}),
  triggered:s.observationOnly?null:s.threshold?s.remaining<=progress:true,
  afterRemaining:s.kind==='purchase-coin'||s.limit!=null?Math.max(0,s.remaining-progress):s.threshold&&s.remaining>progress?s.remaining-progress:null};}),
  observedOnlySources=rows.filter(s=>s.observationOnly),
  triggered=rows.filter(s=>s.triggered),space=Math.max(0,ctx.handMax-ctx.hand.length-1),
  requested=triggered.reduce((n,s)=>n+rewardCount(s),0),pendingCount=Math.min(space,requested),
  protectedDelay=Math.max(0,triggered.filter(s=>!s.sourceType).reduce((n,s)=>n+rewardCount(s),0)-pendingCount),
  weights=triggered.flatMap(s=>Array(rewardCount(s)).fill(s.kind==='purchase-coin'?require('./value-ledger').goldUtility(1)
   :['random-tavern-spell','same-tier-tavern-spell'].includes(s.kind)?require('./hero-resource-plan').randomTavernSpellPrior(1)
    :_reqMinionAcquisitionNative().unnamedAssetValue(1))).sort((a,b)=>a-b),
  value=Math.min(.8,weights.slice(0,pendingCount).reduce((n,v)=>n+v,0));
 unknown.push(...observedOnlySources.map(s=>({entityId:s.entityId,cardId:s.cardId,reason:'purchase-resource-counter-unmodeled'})));
 unknown.push(...triggered.filter(s=>s.additionalRewardUnobserved)
  .map(s=>({entityId:s.entityId,cardId:s.cardId,reason:'purchase-resource-final-reward-count-unobserved'})));
 return {schema:'purchase-trinket-resource/v1',status:'bound',context,purchasedEntityId:action.entityId,purchasedCardId:action.cardId,
  ...(!satellite&&rows.every(bodyResourceSource)
    &&kind.type==='minion'&&['ATK','HEALTH'].every(k=>current.currentTag(bought,k))
    &&[bought.tags.ATK,bought.tags.HEALTH].every(integer)&&bought.tags.HEALTH>0
    ?{purchasedBodyStats:{attack:bought.tags.ATK,health:bought.tags.HEALTH}}:{}),
  handBefore:ctx.hand.map(id).sort((a,b)=>a-b),handMax:ctx.handMax,sources:rows,unknown,requested,pendingCount,protectedDelay,
  ...(observedOnlySources.length?{observedOnlySources}:{}),
  ...(requested>pendingCount+protectedDelay?{unresolvedOverflow:requested-pendingCount-protectedDelay}:{}),
  value,scope:'purchase prefix plus conditional source-bound hand resources; unprotected overflow requires observation'};
}
function rewardCount(source){return source.upgradeTo?0:source.rewardCount??1;}
function powerUnlocks(expected){return expected?.sources?.filter(s=>s.triggered&&s.upgradeTo)??[];}
function observationRequired(expected){
 return expected.requested>0||powerUnlocks(expected).length>0||expected.unknown.some(u=>u.reason!=='purchase-resource-counter-unmodeled'
  ||!expected.observedOnlySources?.some(s=>s.entityId===u.entityId&&s.cardId===u.cardId));
}
function decorate(candidate,ctx,cards){
 if(candidate.action?.kind!=='buy'||!resourceSources(ctx).length)return candidate;
 const previous=candidate.actionForState,terminal=candidate.terminalForState,at=(node,options)=>previous?previous(node,options):candidate.action,
  bind=(node,options)=>{const action=at(node,options);if(!action)return null;const expected=inspect(node,action,cards);
   return expected.status==='none'?action:{...action,purchaseTrinketExpected:expected};};
 return {...candidate,action:bind(ctx)||candidate.action,actionForState:bind,
  terminalForState:node=>{const action=at(node),e=action&&inspect(node,action,cards);
   return !!(terminal?terminal(node):candidate.terminal)||!!e&&e.status!=='none'&&(e.status!=='bound'||observationRequired(e));}};
}
function project(before,draft,candidate,cards){
 const expected=inspect(before,candidate.action,cards);if(expected.status==='none')return expected;
 if(expected.status!=='bound'){
  draft.flags={...draft.flags,purchaseTrinketObservationRequired:{reason:expected.reason}};return {status:'observation_boundary',expected};
 }
 for(const s of expected.sources.filter(s=>s.afterRemaining!=null)){
  const field=s.sourceType==='HERO_POWER'?'heroPowers':s.sourceType==='MINION'?'board':'trinkets';draft[field]=(draft[field]||[]).map(e=>{
  if(id(e)!==s.entityId)return e;
  if(s.kind==='purchase-coin')return {...e,hp066PurchaseProgress:{...s.progress,count:3-s.afterRemaining,
   ...(s.triggered?{awaitingReward:true}:{})}};
  const before=rendered(s.cardId,s.remaining,s.limit),after=rendered(s.cardId,s.afterRemaining,s.limit),
   text=plain(e.tags?.CARDTEXT)===plain(before)?after:e.tags?.CARDTEXT,
   flat=plain(e.cardText)===plain(before)?after:e.cardText;
  return {...e,scriptDataNum1:s.afterRemaining,...(e.cardText!=null?{cardText:flat}:{}),
   tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:s.afterRemaining,...(e.tags?.CARDTEXT!=null?{CARDTEXT:text}:{})}};
  });
 }
 for(const s of powerUnlocks(expected)){
  // The old identity keys the passive forecast until the client supplies a new entity.
  // This purchase closes the projected execution prefix.
  draft.heroPowers=draft.heroPowers.map(e=>id(e)===s.entityId?{id:s.entityId,cardId:s.upgradeTo,
   tags:{CONTROLLER:before.playerId,ZONE:'PLAY',CARDTYPE:'HERO_POWER'}}:e);
 }
 const needsObservation=observationRequired(expected);
 if(needsObservation)draft.flags={...draft.flags,purchaseTrinketObservationRequired:{expected}};
 return {status:needsObservation?'observation_boundary':'known',expected};
}
function pendingEntry(before,candidate,cards){
 const e=inspect(before,candidate.action,cards);if(e.status!=='bound'||!e.requested||!e.pendingCount)return null;
 return {...e.context,kind:'purchase-trinket-resource-option',sourceEntityId:e.purchasedEntityId,sourceCardId:e.purchasedCardId,
  value:e.value,pendingCount:e.pendingCount,currentGoldGain:0,expected:e,
  basis:'existing resource priors; fixed purchase coin uses goldUtility(1); actual output and use require observation',
  conditions:['observe-current-purchase','observe-source-attributed-arrivals','replan-real-card-and-its-use']};
}
function pendingBound(ctx,entry,cards){
 const e=entry.expected;if(e?.status!=='bound'||!equal(runtime.stamp(ctx),e.context)||entry.sourceEntityId!==e.purchasedEntityId
  ||entry.sourceCardId!==e.purchasedCardId||entry.pendingCount!==e.pendingCount||entry.value!==e.value||!e.pendingCount
  ||ctx.handMax!==e.handMax||e.pendingCount>Math.max(0,ctx.handMax-ctx.hand.length)
  ||!require('./purchase-trinket-outcomes').purchasePresent(ctx,e))return false;
 const get=cid=>cards?.getCard?.(cid,false);
 return e.sources.every(s=>{const raw=resourceSources(ctx).find(x=>id(x)===s.entityId&&x.cardId===s.cardId),actual=raw&&source(raw,ctx,get);
  return !!actual&&actual.kind===s.kind&&actual.remaining===(s.afterRemaining??s.remaining);});
}
function bodyResourceSource(s){return s.triggered===true&&(s.cardId==='BG32_MagicItem_278'&&s.kind==='purchased-stats-satellite'
 &&s.remaining>=1&&s.remaining<=2&&s.afterRemaining===s.remaining-1
 ||s.cardId==='BG36_MagicItem_840'&&s.kind==='random-tavern-spell'&&s.minimumCost===2&&s.remaining===null&&s.afterRemaining===null
 ||s.cardId===HP066&&s.kind==='purchase-coin'&&s.progress?.count===2&&s.remaining===1&&s.afterRemaining===0);}
function bodyResourceExpected(e){return e?.schema==='purchase-trinket-resource/v1'&&e.status==='bound'
 &&e.sources?.length>0&&e.sources.every(bodyResourceSource)&&e.unknown?.length===0&&!e.observedOnlySources?.length
 &&e.requested===e.sources.length&&e.pendingCount===e.requested&&e.protectedDelay===0&&!e.unresolvedOverflow;}
function purchasedBodyStats(e){return e.purchasedBodyStats??e.sources.find(s=>s.kind==='purchased-stats-satellite')?.purchasedStats;}
function purchasedBodyPrefix(node,cards){
 const expected=node.flags?.purchaseTrinketObservationRequired?.expected;
 if(!bodyResourceExpected(expected))return null;
 const s=expected.sources[0],pair=purchasedBodyStats(expected);if(!pair)return null;
 const entry={...expected.context,kind:'purchase-trinket-resource-option',sourceEntityId:expected.purchasedEntityId,
  sourceCardId:expected.purchasedCardId,pendingCount:expected.pendingCount,value:expected.value,currentGoldGain:0,actualGainConfirmed:false,expected};
 if(!pendingBound(node,entry,cards))return null;
 const conditioned=node.flags.conditionedOpportunityObservationRequired;
 if(conditioned&&(conditioned.schema!=='conditioned-recruit-opportunity/v1'||conditioned.entries?.length!==1
  ||conditioned.entries[0].kind!==entry.kind||conditioned.entries[0].sourceEntityId!==entry.sourceEntityId
  ||conditioned.entries[0].sourceCardId!==entry.sourceCardId||conditioned.entries[0].pendingCount!==expected.pendingCount
  ||conditioned.entries[0].value!==entry.value||!equal(conditioned.entries[0].expected,expected)))return null;
 if(Object.entries(node.flags).some(([key,value])=>value&&key.endsWith('ObservationRequired')
  &&!['purchaseTrinketObservationRequired','conditionedOpportunityObservationRequired'].includes(key)))return null;
 const body=node.hand?.find(e=>id(e)===expected.purchasedEntityId&&e.cardId===expected.purchasedCardId),
  definition=body&&cards?.getCard?.(body.cardId,false),
  fixed=body&&(seasonCardData(node.clientBuild)?.catalog.records[body.cardId]??facts[body.cardId]);
 if(!body||body.generated===true||body.projectionOnly===true||!current.visible(body,{types:['MINION'],zones:['HAND']})
  ||body.tags.CONTROLLER!==node.playerId||definition?.dbfId!==fixed?.identity.dbfId||definition.type!=='Minion'
  ||definition.set!=='Battlegrounds'||!integer(id(body))||!id(body)||!Array.isArray(expected.handBefore)
  ||expected.handBefore.includes(id(body))||node.hand.length!==expected.handBefore.length+1
  ||expected.handBefore.some(beforeId=>!node.hand.some(e=>id(e)===beforeId))
  ||node.shop?.some(e=>id(e)===id(body))||node.board?.some(e=>id(e)===id(body))
  ||body.tags.ATK!==pair.attack||body.tags.HEALTH!==pair.health)return null;
 return {scope:'current-purchase-owned-body',context:expected.context,entityId:id(body),cardId:body.cardId,owner:node.playerId,
  sourceEntityId:s.entityId,sourceCardId:s.cardId,ownedContinuationEntityIds:[id(body)]};
}
function purchasedBodyContinuation(node,candidate,cards){
 const prefix=purchasedBodyPrefix(node,cards),action=candidate?.action,body=candidate?.addBoard;
 return !!prefix&&action?.kind==='play'&&action.entityId===prefix.entityId&&action.cardId===prefix.cardId
  &&(candidate.handEntity??action.entityId)===prefix.entityId&&candidate.cost===0
  &&id(body)===prefix.entityId&&body.cardId===prefix.cardId&&body.projectionOnly!==true
  &&!action.magneticOnly&&!action.magneticExpected&&!action.sacrificesFriendly&&candidate.removeBoard==null;
}
function purchaseDeploymentBinding(plan,root){
 const steps=plan?.steps,rows=plan?.foundationProof?.steps,play=steps?.at(-1),buy=steps?.at(-2),e=buy?.purchaseTrinketExpected;
 if(!steps||steps.length<2||rows?.length!==steps.length||buy.kind!=='buy'||play?.kind!=='play'
  ||play.entityId!==buy.entityId||play.cardId!==buy.cardId||play.magneticOnly||play.magneticExpected||play.sacrificesFriendly
  ||steps.slice(0,-2).some((a,i)=>a.kind!=='sell'||rows[i].known!==true)
  ||!bodyResourceExpected(e))return null;
 const before=root.board||[],hand=root.hand||[],sales=steps.slice(0,-2),sale=sales[0],
  expectedArrival=sale?.knownSaleResourceExpected,
  afterSale=expectedArrival&&plan.semanticState?.hand?.filter(x=>x.projectionOnly===true&&x.resourceSourceId===sale.entityId);
 if(expectedArrival&&(!afterSale||expectedArrival.mergeExpected||afterSale.length!==expectedArrival.arrivals
  ||afterSale.some(row=>row.cardId!==expectedArrival.generatedCardId
   ||row.tags?.CONTROLLER!==root.playerId||row.tags.ZONE!=='HAND')))return null;
 const purchaseHand=[...hand,...(afterSale??[])];
 const entities=root.entities?[...root.entities.values()]:[],cards=root.cards??root.brain?.cards,
  stock=(root.shop||entities).find(x=>id(x)===buy.entityId&&x.cardId===buy.cardId),
  ctx={...root,cards,hand:purchaseHand,shop:root.shop??entities.filter(x=>x.tags?.ZONE==='PLAY'&&x.tags.CONTROLLER===stock?.tags.CONTROLLER),
   trinkets:root.trinkets??entities.filter(x=>x.tags?.CONTROLLER===root.playerId&&x.tags.ZONE==='PLAY'&&x.tags.CARDTYPE==='BATTLEGROUND_TRINKET'),
   heroPowers:root.heroPowers??entities.filter(x=>x.tags?.CONTROLLER===root.playerId&&x.tags.ZONE==='PLAY'&&x.tags.CARDTYPE==='HERO_POWER'),
   botPlayerId:root.botPlayerId??stock?.tags.CONTROLLER,handMax:root.handMax??e.handMax};
 if(!stock||stock.generated||stock.projectionOnly||stock.tags?.CONTROLLER===root.playerId
  ||!equal(inspect(ctx,buy,cards),e))return null;
 const buyIndex=steps.length-2,
  bought=rows[buyIndex],prior=buyIndex?rows[buyIndex-1]:{gold:root.gold},last=rows.at(-1);
 if(sales.length>1||sales.some((a,i)=>!before.some(x=>id(x)===a.entityId&&x.cardId===a.cardId)
   ||rows[i].boardSize!==before.length-i-1||rows[i].handSize!==purchaseHand.length)
  ||bought.known!=='bounded'||bought.boardSize!==before.length-sales.length||bought.handSize!==purchaseHand.length+1
  ||!Number.isFinite(bought.cost)||bought.cost<0||bought.cost>prior.gold
  ||bought.gold!==prior.gold-bought.cost+(bought.gainGold??0)
  ||last.known!==false||last.boardSize!==bought.boardSize+1||last.boardSize<before.length
  ||last.handSize!==purchaseHand.length||last.cost!==0)return null;
 const old=sales.length?before.find(x=>id(x)===sales[0].entityId):null,s=e.sources[0],pair=purchasedBodyStats(e),
  sources=e.sources.map(s=>({entityId:s.entityId,cardId:s.cardId,owner:root.playerId,remainingBefore:s.remaining,remainingAfter:s.afterRemaining}));
 if(!pair||old&&![old.tags?.ATK,old.tags?.HEALTH].every(integer))return null;
 return {expected:e,ctx,purchaseHandIds:purchaseHand.map(id).sort(),proof:{scope:'purchased-body-closed-resource-arrival-unobserved',context:e.context,
  source:{entityId:s.entityId,cardId:s.cardId,owner:root.playerId,remainingBefore:s.remaining,remainingAfter:s.afterRemaining},
  ...(sources.length>1||s.cardId!=='BG32_MagicItem_278'?{sources}:{}),
  purchase:{stepIndex:buyIndex,entityId:buy.entityId,cardId:buy.cardId,owner:stock.tags.CONTROLLER,
   cost:bought.cost,goldBefore:prior.gold,goldAfter:bought.gold},
  initial:{boardSize:before.length,handSize:hand.length},final:{boardSize:last.boardSize,handSize:last.handSize},
  replaced:old?{entityId:id(old),cardId:old.cardId,attack:old.tags.ATK,health:old.tags.HEALTH}:null,
  deployed:{entityId:play.entityId,cardId:play.cardId,owner:root.playerId,attack:pair.attack,health:pair.health},
  primaryStatsGain:old?pair.attack+pair.health-old.tags.ATK-old.tags.HEALTH:0,
  soleResourceObservation:'purchaseTrinketObservationRequired'}};
}
function closedDeploymentProof(line,root){
 const bound=purchaseDeploymentBinding(line,root),state=line.semanticState;if(!bound||!state)return null;
 const e=bound.expected,pair=purchasedBodyStats(e),play=line.steps.at(-1),body=state.board?.find(x=>id(x)===play.entityId&&x.cardId===play.cardId),
  sourcesBound=e.sources.every(s=>{const raw=resourceSources(state).find(x=>id(x)===s.entityId&&x.cardId===s.cardId),
   actual=raw&&source(raw,state,id=>bound.ctx.cards.getCard(id,false));return !!actual&&actual.kind===s.kind&&actual.remaining===(s.afterRemaining??s.remaining);}),
  conditioned=state.flags?.conditionedOpportunityObservationRequired;
 if(!equal(state.flags?.purchaseTrinketObservationRequired?.expected,e)||!sourcesBound
  ||!body||body.projectionOnly||body.tags?.CONTROLLER!==root.playerId||body.tags.ZONE!=='PLAY'
  ||body.tags.ATK!==pair.attack||body.tags.HEALTH!==pair.health
  ||state.board.length!==bound.proof.final.boardSize||state.hand.length!==bound.proof.final.handSize
  ||state.hand.some(x=>id(x)===play.entityId)||state.shop?.some(x=>id(x)===play.entityId)
  ||!equal(state.hand.map(id).sort(),bound.purchaseHandIds)
  ||Object.entries(state.flags||{}).some(([key,value])=>value&&key.endsWith('ObservationRequired')
    &&!['purchaseTrinketObservationRequired','conditionedOpportunityObservationRequired'].includes(key))
  ||conditioned&&(conditioned.entries?.length!==1||conditioned.entries[0].kind!=='purchase-trinket-resource-option'
    ||!equal(conditioned.entries[0].expected,e)))return null;
 return bound.proof;
}
function hasClosedDeploymentProof(action,root,row,plan){
 const bound=purchaseDeploymentBinding(plan,root);
 return !!bound&&action?.kind==='play'&&action.entityId===bound.proof.deployed.entityId&&action.cardId===bound.proof.deployed.cardId
  &&row?.boardSize===bound.proof.final.boardSize&&row.handSize===bound.proof.final.handSize&&equal(row.ownedPurchaseDeployment,bound.proof);
}
function satellitePurchaseValue(ctx,purchases,get){
 const quantityValue=_reqMinionAcquisitionNative().unnamedAssetValue(purchases.length),
  hosts=require('./magnetic-merge').observedMagneticHosts(ctx.board,ctx.playerId).filter(e=>
   [e.tags.ATK,e.tags.HEALTH].every(integer)&&['ATK','HEALTH'].every(k=>current.currentTag(e,k))),
  values=require('./board-value'),discount=require('./magnetic-effects').conditionalResourceUse(ctx,[]).discount,
  attack=purchases.reduce((n,p)=>n+p.entity.tags.ATK,0),health=purchases.reduce((n,p)=>n+p.entity.tags.HEALTH,0),
  context={...ctx,cards:ctx.brain?.cards??{getCard:get},boardSize:ctx.board.length};
 let gain=0;
 for(const e of hosts){
    const body={...e,attack:e.tags.ATK,health:e.tags.HEALTH,
     ...Object.fromEntries(Object.entries({DIVINE_SHIELD:'divineShield',WINDFURY:'windfury',REBORN:'reborn',TAUNT:'taunt',VENOMOUS:'venomous',POISONOUS:'poisonous'})
      .map(([tag,key])=>[key,!!e.tags[tag]]))},n=values.projectedBodyIncrement(body,attack,health,context);
    if(n!=null)gain=Math.max(gain,n);
 }
 const magneticUseValue=gain*discount;
 return {value:Math.max(quantityValue,magneticUseValue),quantityValue,magneticUseValue,discount,hostIds:hosts.map(id),
  purchasedStats:purchases.map(p=>({entityId:id(p.entity),attack:p.entity.tags.ATK,health:p.entity.tags.HEALTH})),
  scope:'conditional satellite primary stats; use substitutes quantity; no generated identity or input authority'};
}
function selectionValue(cardId,ctx,choice,get){
 if(!['BG32_MagicItem_278','BG36_MagicItem_840','BG30_MagicItem_982'].includes(cardId))return undefined;
 if(!definition({cardId},get))return null;
 const battery=cardId==='BG32_MagicItem_278';
 const profile=(value=0,ids=[],extraUnknown=[],requiredDeployments=0,initialDeployments=0)=>({requiredCapabilities:[],immediate:{economy:value},
  source:'current-purchase-resource:'+cardId,reason:'按当前可支付的商店购买比较饰品的条件产牌机会',
  unknown:['selection-and-purchases-not-yet-observed','future-shops-and-reward-identity-unobserved',...extraUnknown],
  purchaseResourceOption:{value,purchaseEntityIds:ids,requiredDeployments,initialDeployments,actualGainConfirmed:false}});
 if((ctx.trinkets||[]).some(e=>e.cardId===cardId))return profile();
 const quote=require('./offered-power-state').trinketCost(choice,ctx,get(cardId)),
  cost=choice?.tags?.COST??choice?.cost??ctx.costs?.[cardId]??quote?.value,
  hasSlot=Object.hasOwn(choice?.tags||{},'TAG_SCRIPT_DATA_NUM_1'),
  remaining=cardId==='BG30_MagicItem_982'||battery
   ?hasSlot?slots.read(choice,1).value:Object.hasOwn(choice||{},'scriptDataNum1')?choice.scriptDataNum1:facts[cardId].printed.scriptSlots[0]:1;
 if(!integer(cost)||!integer(ctx.gold)||!integer(remaining)||remaining<1||remaining>2
  ||!Array.isArray(ctx.hand)||!integer(ctx.handMax)||!ctx.brain?.purchaseAssessment)return profile();
 const capacity=ctx.handMax-ctx.hand.length,budget=ctx.gold-cost;
 if(budget<0)return profile();
 const boardFree=integer(ctx.boardMax)&&Array.isArray(ctx.board)?Math.max(0,ctx.boardMax-ctx.board.length):0,
  initialDeployments=Math.max(0,2-capacity),
  heldMinions=ctx.hand.filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.ZONE==='HAND'
   &&e.tags.CONTROLLER===ctx.playerId&&id(e)!=null).length;
 if(initialDeployments>Math.min(boardFree,heldMinions))
  return profile(0,[],['current-hand-deployment-or-protected-arrival-unpriced']);
 // The final buy needs one free hand slot for its immediate reward. Earlier
 // bought minions may be deployed between buys to recover capacity, but that
 // is a conditional line and will require actual play options and receipts.
 const laterDeployments=Math.max(0,remaining+1-capacity-initialDeployments),
  requiredDeployments=initialDeployments+laterDeployments;
 if(!battery&&(requiredDeployments>boardFree||laterDeployments>remaining-1))
  return profile(0,[],['board-slot-replacement-before-purchase-unpriced']);
 let paymentUnknown=false;
 const eligible=(ctx.shop||[]).flatMap(e=>{
  if(e.tags?.CONTROLLER!==ctx.botPlayerId||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION')return [];
  const kind=purchaseKind(e,ctx,get,cardId==='BG36_MagicItem_840');
  if(!kind||(cardId==='BG36_MagicItem_840'?!kind.mech:!battery&&!kind.battlecry))return [];
  if(battery&&(![e.tags.ATK,e.tags.HEALTH].every(integer)||e.tags.HEALTH<1||!['ATK','HEALTH'].every(k=>current.currentTag(e,k))))return [];
  const payment=require('./health-purchase').selectionQuote(e,ctx,{cardFor:get,goldBudget:budget});
  if(!payment.known){paymentUnknown=true;return [];}
  if(!payment.allowed)return [];
  try{
   const assessment=ctx.brain.purchaseAssessment(e,{...ctx,gold:budget},payment.goldCost);
   return assessment?.worth===true?[{entity:e,payment,value:Number.isFinite(assessment.value)?assessment.value:0}]:[];
  }catch{return [];}
 });
 // One current health payment can be bounded from the observed life total.
 // A second requires a new observation of intervening health effects.
 const repeatHealthUnobserved=remaining>1&&eligible.filter(o=>o.payment.currency==='health').length>1,
  combinations=remaining===1?eligible.map(o=>[o]):[
   ...(battery?eligible.map(o=>[o]):[]),...eligible.flatMap((a,i)=>eligible.slice(i+1).map(b=>[a,b]))];
 let best=null;
 for(const group of combinations){
  const spent=group.reduce((n,o)=>n+o.payment.goldCost,0);
  if(spent>budget||group.filter(o=>o.payment.currency==='health').length>1)continue;
  // Purchase assessment already prices life; charge gold once only for
  // comparing these conditional alternatives, not as an extra reward.
  const resource=battery?satellitePurchaseValue(ctx,group,get):null,
   magneticUses=resource?.hostIds.length?Math.min(group.length-1,Math.max(0,2*group.length-capacity-initialDeployments)):0,
   deployments=battery?initialDeployments+Math.max(0,2*group.length-capacity-initialDeployments-magneticUses):requiredDeployments;
  if(battery&&(deployments>boardFree||deployments-initialDeployments>group.length-1))continue;
  const score=group.reduce((n,o)=>n+o.value,0)-require('./value-ledger').goldUtility(spent)+(resource?.value??0);
  if(!best||score>best.score)best={group,score,resource,deployments,magneticUses};
 }
 const selected=best?best.group.map(o=>id(o.entity)):[];
 const missing=[...(paymentUnknown?['other-current-purchase-payment-unobserved']:[]),
  ...(repeatHealthUnobserved?['subsequent-health-purchase-requires-new-observation']:[]),
  ...(initialDeployments?['deploy-held-minions-before-purchase']:[]),
  ...((battery?best?.deployments-initialDeployments:laterDeployments)>0?['deploy-earlier-purchase-before-next-buy']:[]),
  ...(battery&&best?.magneticUses?['observe-and-magnetize-earlier-satellite-before-next-buy']:[])];
 if(selected.length<remaining&&!battery||!selected.length)return profile(0,[],missing);
 const value=battery?best.resource.value:cardId==='BG36_MagicItem_840'?require('./hero-resource-plan').randomTavernSpellPrior(1)
  :_reqMinionAcquisitionNative().unnamedAssetValue(1);
 const result=profile(value,selected,missing,battery?best.deployments:requiredDeployments,initialDeployments);
 if(battery)result.purchaseResourceOption={...result.purchaseResourceOption,remaining,uses:selected.length,satellite:best.resource,
  magneticUsesBetweenPurchases:best.magneticUses};
 return result;
}
function captureHeroPowerUnlock(state,sourcePower){
 const owner=state.humanPlayer()?.playerId,player=state.entities.get(state.humanPlayer()?.entityId),
  raw=state.entities.get(player?.tags?.HERO_ENTITY),hero=raw&&(state.currentEntity?.(raw)??raw);
 const hasPointer=hero?.tags?.HERO_POWER_ENTITY>0&&current.currentTag(hero,'HERO_POWER_ENTITY');
 if(hero?.tags?.CONTROLLER!==owner||!hasPointer&&(!current.currentTag(hero,'HERO_POWER')
  ||hero.tags.HERO_POWER!==facts[sourcePower.cardId].identity.dbfId))return null;
 const powerId=hasPointer?hero.tags.HERO_POWER_ENTITY:sourcePower.entityId,
  source=hasPointer?hero.tagSources.HERO_POWER_ENTITY:null,rawPower=state.entities.get(powerId),
  power=rawPower&&(state.currentEntity?.(rawPower)??rawPower);
 if(power?.tags?.CONTROLLER!==owner||!current.visible(power,{types:['HERO_POWER'],zones:['PLAY']}))return null;
 return {heroId:id(hero),entityId:powerId,cardId:power.cardId,source,entityCreatedAt:power.tagSnapshot.line,
  ...(power.tags.LINKED_ENTITY>0&&current.currentTag(power,'LINKED_ENTITY')
    ?{previousPowerLink:{entityId:power.tags.LINKED_ENTITY,source:power.tagSources.LINKED_ENTITY}}:{}),
  creatorDbid:current.currentTag(power,'CREATOR_DBID')?power.tags.CREATOR_DBID:null};
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),entities=[...state.entities.values()],ledger=state.parser?.lifeResourceLedger?.(),
  purchased=state.entities.get(action.entityId),[unlockSource]=powerUnlocks(action.purchaseTrinketExpected);
 return {context:ctx&&runtime.stamp(ctx),expected:ctx&&inspect(ctx,action,{getCard:cardFor}),existingIds:entities.map(id),
  line:state.parser?.lineNumber,watermark:state.parser?.lineNumber,mark:ledger?.watermark(),lost:ledger?.lost,
  generatedAcquisition:require('./triple-reward').captureGeneratedAcquisition(state,cardFor),
  ...(unlockSource?{heroPowerUnlock:captureHeroPowerUnlock(state,unlockSource)}:{}),
  buyRoots:structuredClone([...(ledger?.actions||[]),...(ledger?.frames||[]).filter(r=>r.actionId).map(r=>({...r,pending:true}))]
   .filter(r=>['TB_BaconShop_DragBuy','TB_BaconShop_DragBuy_Spell'].includes(r.cardId))),
  purchased:purchased?{entityId:id(purchased),cardId:purchased.cardId,controller:purchased.tags.CONTROLLER,
   zoneTransitions:structuredClone(purchased.zoneTransitions||[])}:null,
  sources:ctx?resourceSources(ctx).map(e=>source(e,ctx,cardFor)).filter(Boolean):[],
  hand:entities.filter(e=>e.tags?.CONTROLLER===ctx?.playerId&&e.tags.ZONE==='HAND').map(e=>{
   const c=cardFor(e.cardId);return {entityId:id(e),cardId:e.cardId,creator:e.tags.CREATOR,cardType:e.tags.CARDTYPE,
    ...(e.cardId==='BG33_890t'?{learnedDbfId:require('./season15/timewarp-mycologist').learnedDbfId(e)}:{}),
    attack:e.tags.ATK,health:e.tags.HEALTH,
    controller:e.tags.CONTROLLER,zone:e.tags.ZONE,zoneTransitions:structuredClone(e.zoneTransitions||[]),
    spellTier:purchaseTier(e,c),
    definition:c?{id:c.id,dbfId:c.dbfId,text:c.text,type:c.type,set:c.set,mechanics:c.mechanics,spellSchool:c.spellSchool,premium:c.premium,cost:c.cost}:null};})};
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),expected=ctx&&inspect(ctx,action,{getCard:cardFor});
 return !!expected&&equal(expected,action.purchaseTrinketExpected);
}
function rewardMatches(s,r){
 return s.kind==='purchase-coin'||s.cardId===HP066?r.cardId===COIN&&['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType)
  &&r.definition?.id===COIN&&r.definition.type==='Battleground_spell'&&r.definition.set==='Battlegrounds'
  :s.observationOnly?true:s.kind==='purchased-stats-satellite'?satelliteMatches(s,r)
  :s.kind==='taught-murloc'?r.cardId==='BG33_890t':s.kind==='known-brann'?r.cardId==='BG_LOE_077'
  :s.kind==='triple-reward'?r.cardId==='TB_BaconShop_Triples_01'
  :s.kind==='random-purchased-copy'?r.definition?.type==='Minion'&&r.definition.premium!==true:s.kind==='random-battlecry-minion'
  ?r.definition?.type==='Minion'&&(r.definition.mechanics||[]).includes('BATTLECRY')
  :require('./spell-trigger-source').spellTriggerSource({cardId:r.cardId,tags:{CARDTYPE:r.cardType}},()=>r.definition)==='tavern'
   &&(s.minimumCost==null||integer(r.definition?.cost)&&r.definition.cost>=s.minimumCost)
   &&(s.spellTier==null||s.spellTier===r.spellTier);
}
function satelliteMatches(source,row){
 const f=facts[row.cardId],c=row.definition,pair=source.purchasedStats;
 // The purchase contract names the output family, not a predicted token ID.
 // Its actual creator/frame and current stats are checked on real arrival.
 return row.cardType==='MINION'&&c?.id===row.cardId&&c.dbfId===f?.identity.dbfId
  &&c.type==='Minion'&&c.set==='Battlegrounds'&&f.printed.name==='卫星'
  &&plain(c.text)==='磁力'&&(f.printed.mechanics||[]).includes('MAGNETIC')
  &&!!pair&&row.attack===pair.attack&&row.health===pair.health;
}
function acquisition(e,a,b,arrived,action,before,after){
 const minionSources=e.sources.filter(s=>s.triggered&&['purchased-stats-satellite','taught-murloc','known-brann','random-purchased-copy','random-battlecry-minion'].includes(s.kind));
 if(!minionSources.length||!a.generatedAcquisition||!b.generatedAcquisition)return null;
 const attribution=attributePurchase(e,a,b,arrived,action),root=b.buyRoots.find(r=>r.frameId===attribution.frameId&&r.completed);
 if(!root)return null;
 const handRow=r=>({id:r.entityId,cardId:r.cardId,cardType:r.cardType,controller:r.controller,zone:r.zone}),
  original=a.hand.map(handRow).sort((a,b)=>a.id-b.id),
  purchase=b.generatedAcquisition.rows.find(r=>r.id===e.purchasedEntityId&&r.cardId===e.purchasedCardId),
  otherArrivals=arrived.filter(r=>r.cardType!=='MINION'&&attribution.sources.includes(r.creator)).map(handRow),
  purchasedSpell=!purchase&&b.hand.find(r=>r.entityId===e.purchasedEntityId&&r.cardType!=='MINION');
 if(purchasedSpell)otherArrivals.push(handRow(purchasedSpell));
 const sourceBindings=[{entityId:root.entityId,cardId:root.cardId},...minionSources],creatorIds=sourceBindings.map(s=>s.entityId),
  result=require('./triple-reward').verifyGeneratedAcquisition({owner:e.context.playerId,sourceEntityId:root.entityId,sourceCardId:root.cardId,
   requested:minionSources.length+(purchase?1:0),arrivals:purchase?1:0,handBefore:original,handMax:e.handMax,
   heroCardId:a.generatedAcquisition.heroCardId},a,b,{...before,handCards:original},{...after,handCards:b.hand.map(handRow)},{creatorIds,sourceBindings,
   stockSources:purchase?[{id:e.purchasedEntityId,cardId:e.purchasedCardId}]:[],attributedHandArrivals:otherArrivals,
   acceptCard:(row,raw)=>row.id===e.purchasedEntityId&&row.cardId===e.purchasedCardId||minionSources.some(s=>s.entityId===raw.tags.CREATOR
    &&rewardMatches(s,{cardId:row.cardId,cardType:'MINION',attack:raw.tags.ATK,health:raw.tags.HEALTH,
      definition:{...raw.card,mechanics:facts[row.cardId]?.printed.mechanics}}))});
 if(!result.confirmed)return null;
 const rewards=result.incomingIds.filter(id=>id!==e.purchasedEntityId).map(id=>b.generatedAcquisition.rows.find(r=>r.id===id)),
  rewardIds=rewards.map(r=>r.id),merges=result.merges.filter(m=>m.consumedIds.some(id=>rewardIds.includes(id))),
  consumedIds=[...new Set(merges.flatMap(m=>m.consumedIds))];
 return {arrivals:rewards.map(r=>({entityId:r.id,cardId:r.cardId,creator:r.tags.CREATOR,controller:r.tags.CONTROLLER,
  cardType:'MINION',attack:r.tags.ATK,health:r.tags.HEALTH,definition:r.card?{...r.card,mechanics:facts[r.cardId]?.printed.mechanics}:null,
  zone:r.tags.ZONE,zoneTransitions:r.zoneTransitions,acquisitionConfirmed:true})),
  ...(merges.length?{receipt:{status:'confirmed',confirmed:true,generatedCount:rewardIds.length,incomingIds:rewardIds,
   consumedIds,consumedBoardCopies:result.consumedBoardCopies.filter(r=>consumedIds.includes(r.id)),goldenIds:merges.map(m=>m.goldenId),merges,
   purchasedEntityId:e.purchasedEntityId,purchaseParticipatedInMerge:consumedIds.includes(e.purchasedEntityId),
   scope:'observed purchase-triggered minion rewards and their actual merges; purchase body retains its own receipt'}}:{})};
}
function heroPowerUnlockReceipt(expected,a,b,attribution){
 const [source]=powerUnlocks(expected);
 if(!source)return null;
 const previous=a.heroPowerUnlock,replacement=b.heroPowerUnlock,update=replacement?.source,
  link=replacement?.previousPowerLink,linkSource=link?.source;
 if(!attribution.completed||previous?.entityId!==source.entityId||previous.cardId!==source.cardId
  ||replacement?.heroId!==previous.heroId||replacement.cardId!==source.upgradeTo
  ||a.existingIds.includes(replacement.entityId)||replacement.entityCreatedAt<=a.line
  ||update?.channel!=='PowerTaskList'||update.line<=a.line||update.line>b.line
  ||!previous.source&&(link?.entityId!==source.entityId||linkSource?.channel!=='PowerTaskList'
    ||linkSource.line<=a.line||linkSource.line>b.line)
  ||replacement.creatorDbid!=null&&replacement.creatorDbid!==facts[source.cardId].identity.dbfId)
  return {status:'unobserved'};
 return {status:'confirmed',previousEntityId:source.entityId,previousCardId:source.cardId,
  entityId:replacement.entityId,cardId:replacement.cardId,heroId:replacement.heroId,line:update.line};
}
function receipt(action,before,after){
 const e=action.purchaseTrinketExpected,a=before?.purchaseTrinketProof,b=after?.purchaseTrinketProof,
  unobserved=reason=>({status:'unobserved',reason,arrivals:0,actualGainConfirmed:false});
 if(e?.status!=='bound'||!equal(a?.expected,e)||!equal(a.context,e.context)||!equal(b?.context,e.context))
  return unobserved('purchase-trigger-context-unobserved');
 const held=b.hand.filter(r=>!a.existingIds.includes(r.entityId)&&e.sources.some(s=>(s.triggered||s.observationOnly)&&s.entityId===r.creator&&rewardMatches(s,r))),
  merged=acquisition(e,a,b,held,action,before,after),arrived=[...new Map([...held,...(merged?.arrivals||[])].map(r=>[r.entityId,r])).values()];
 const attribution=attributePurchase(e,a,b,arrived,action);
 const heroPowerUnlock=heroPowerUnlockReceipt(e,a,b,attribution);
 const progress=e.sources.filter(s=>s.afterRemaining!=null);
 const confirmedProgress=new Set(progress.filter(s=>
  b.sources?.some(current=>current.entityId===s.entityId&&current.cardId===s.cardId
   &&current.remaining===(s.kind==='purchase-coin'&&s.triggered?3:s.afterRemaining)
   &&(s.kind!=='purchase-coin'||!s.triggered||current.progress?.anchorBuyFrameId===attribution.frameId)))
  .map(s=>s.entityId));
 const counterProgressConfirmed=progress.length?confirmedProgress.size===progress.length:null;
 const receiptArrivals=e.sources.filter(s=>s.triggered&&(s.limit==null||confirmedProgress.has(s.entityId)))
  .flatMap(s=>arrived.filter(r=>s.entityId===r.creator&&rewardMatches(s,r)
   &&(s.kind!=='purchase-coin'||attribution.arrivalEntityIds?.includes(r.entityId))).slice(0,rewardCount(s)));
 const knownArrivalsConfirmed=e.requested>0&&receiptArrivals.length===e.requested;
 const teachers=e.sources.filter(s=>s.kind==='taught-murloc'&&s.triggered);
 const learned=teachers.flatMap(s=>receiptArrivals.filter(r=>r.creator===s.entityId&&r.cardId==='BG33_890t'));
 const bought=teachers.length&&b.hand.find(r=>r.entityId===action.entityId&&r.cardId===action.cardId);
 const taught=learned.length===teachers.length&&bought?.definition?.dbfId>0
  &&learned.every(r=>r.learnedDbfId===bought.definition.dbfId);
 const observedSourceRewards=arrived.filter(r=>attribution.arrivalEntityIds?.includes(r.entityId)
  &&e.sources.some(s=>s.observationOnly&&s.entityId===r.creator)).map(r=>({
   sourceEntityId:r.creator,sourceCardId:e.sources.find(s=>s.entityId===r.creator).cardId,
   entityId:r.entityId,cardId:r.cardId,
   resourceKind:r.cardId==='BG28_810'&&r.cardType==='BATTLEGROUND_SPELL'
    &&r.definition?.id===r.cardId&&r.definition.type==='Battleground_spell'&&r.definition.set==='Battlegrounds'
    ?'tavern-coin':'unmodeled',actualGainConfirmed:true})),
  observedArrivalsConfirmed=observedSourceRewards.length>0,observationOnly=!!e.observedOnlySources?.length;
 return {status:!e.requested&&heroPowerUnlock?heroPowerUnlock.status==='confirmed'?'hero-power-unlock-confirmed':'unobserved':observedArrivalsConfirmed?'observed-source-arrivals':!e.requested?(observationOnly?'unobserved':!progress.length?'no-current-reward-expected':counterProgressConfirmed?'counter-progress-no-reward':'unobserved')
  :knownArrivalsConfirmed?'source-attributed-arrivals':'unobserved',arrivals:receiptArrivals.length+observedSourceRewards.length,
  counterProgressConfirmed,...(heroPowerUnlock?{heroPowerUnlock}:{}),
  expected:e.requested,protectedDelay:e.protectedDelay,knownArrivalsConfirmed,
  unknownSources:e.unknown,actualGainConfirmed:observedArrivalsConfirmed||knownArrivalsConfirmed&&!e.unknown.length,
  attributionToThisPurchase:attribution.confirmed||observedArrivalsConfirmed?'confirmed-current-purchase-trigger-frame':'unproven-without-trigger-or-pending-queue-evidence',
  attributedArrivals:attribution.arrivalEntityIds?.length??0,attributedSourceEntityIds:attribution.sources,
  purchaseFramePending:attribution.pending===true,
  ...(observationOnly?{observedSourceRewards,observedArrivals:observedSourceRewards.length,observedArrivalsConfirmed,
   purchaseFrameCompleted:attribution.completed===true,counterStatus:'unmodeled'}:{}),
  ...(attribution.confirmed||observedArrivalsConfirmed?{purchaseFrameId:attribution.frameId}:{}),
  ...(merged?.receipt?{generatedAcquisitionReceipt:merged.receipt}:{}),
   ...(teachers.length?{taughtSpell:taught?action.cardId:'requires-separate-observation',
    taughtEntityIds:taught?learned.map(r=>r.entityId):[]}:{}),
   ...(e.sources.some(s=>s.kind==='purchased-stats-satellite')?{satelliteStatsConfirmed:knownArrivalsConfirmed,
    satelliteCounterConfirmed:counterProgressConfirmed}: {})};
}
function attributePurchase(e,before,after,arrivals,action){
 const no={confirmed:false,sources:[]},p=after.purchased;
 if(before.lost||after.lost||!before.mark||!after.mark||before.mark.streamId!==after.mark.streamId
  ||before.mark.epoch!==after.mark.epoch||!integer(before.line)||!integer(after.line)||after.line<=before.line
  ||p?.entityId!==e.purchasedEntityId||p.cardId!==e.purchasedCardId||p.controller!==e.context.playerId)return no;
 const roots=(after.buyRoots||[]).filter(r=>(r.completed||r.pending)&&r.owner===e.context.playerId&&r.channel==='PowerTaskList'
  &&r.actionId>before.mark.actionSequence&&r.line>before.line&&(r.pending||r.completedAtSource?.line<=after.line)
  &&(action.buyerId==null||action.buyerId===r.entityId)
  &&p.zoneTransitions.some(z=>z.cardId===e.purchasedCardId&&z.to==='HAND'&&z.channel==='PowerTaskList'
   &&z.line>r.line&&z.line<=(r.pending?after.line:r.completedAtSource.line)&&z.causes?.some(c=>c.frameId===r.frameId&&c.cardId===r.cardId)));
 if(roots.length!==1)return no;const root=roots[0],sources=new Set(),arrivalEntityIds=[];
 if(root.pending)return {...no,pending:true};
 for(const r of arrivals){const source=e.sources.find(s=>(s.triggered||s.observationOnly)&&s.entityId===r.creator);
  if(source&&r.controller===e.context.playerId&&(r.zone==='HAND'||r.acquisitionConfirmed)&&r.zoneTransitions.some(z=>z.cardId===r.cardId
   &&z.to==='HAND'&&z.channel==='PowerTaskList'&&z.line>root.line&&z.line<=root.completedAtSource.line
   &&z.causes?.some(c=>c.frameId===root.frameId&&c.cardId===root.cardId)
   &&z.causes?.some(c=>c.entityId===source.entityId&&c.cardId===source.cardId&&c.owner===e.context.playerId
     &&['TRIGGER','POWER'].includes(c.type)&&c.channel==='PowerTaskList'&&c.line>root.line&&c.line<z.line))){sources.add(source.entityId);arrivalEntityIds.push(r.entityId);}
 }
 const rewardsConfirmed=e.sources.filter(s=>s.triggered).every(s=>arrivals
  .filter(r=>r.creator===s.entityId&&arrivalEntityIds.includes(r.entityId)).length===rewardCount(s));
 return {confirmed:e.requested>0&&!e.unknown.length&&rewardsConfirmed,completed:true,
  frameId:root.frameId,sources:[...sources],arrivalEntityIds};
}
module.exports={RULES,inspect,decorate,project,pendingEntry,pendingBound,selectionValue,validateAction,capture,receipt,
 purchasedBodyPrefix,purchasedBodyContinuation,closedDeploymentProof,hasClosedDeploymentProof,onBlockStart,onTag,onBlockEnd,clearObservedPurchaseProgress};
