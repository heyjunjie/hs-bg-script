'use strict';
const _reqSeason15TimewarpRecruitPassives = () => require('./season15/timewarp-recruit-passives');
const _reqDataCurrentActivity = () => require('../data/current-activity');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqRefreshQuote = () => require('./refresh-quote');
const _reqSpellTriggerSource = () => require('./spell-trigger-source');
// Current refresh inventory, not a prediction of the rest of the next shop.
const equal=require('node:util').isDeepStrictEqual,current=require('../data/current-visible-state'),
 slots=require('../data/current-script-slots'),runtime=require('./spell-runtime-context'),present=require('../data/observed-values').present,
 activity=_reqDataCurrentActivity(),
 catalog=_modDataCardCatalog.records;
const integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
 STOCK='BG35_150pe',BAIT='BG35_150t',CRYSTAL='BG35_MagicItem_150',GLOVES='BG30_MagicItem_841',SHIELD='BG36_MagicItem_830',ASHEN='BG31_873pe2',
 SALE_IDS=new Set(['BG35_155','BG35_155_G']),TIMEWARP_ASSISTANTS=new Set(['BG37_Giant_304','BG37_Giant_304_G']),
 BATTLECRY_IDS=new Set(['BG35_150','BG35_150_G',...TIMEWARP_ASSISTANTS]);
// Applied solo refreshes paid all five queued foods at tier four and all six
// at tier five. Keep the prior bound for other tiers and modes.
const observedSoloFeedCapacity={4:5,5:6};
const firstRefreshFeedCount=(ctx,count)=>Math.min(count,(ctx.mode==='solo'?observedSoloFeedCapacity[ctx.tier]:null)??3);
const feedCount=ctx=>firstRefreshFeedCount(ctx,ctx.demonBaitInventory.queue[0]);
const clawGain=(claws,axis)=>(claws||[]).reduce((total,claw)=>total+claw[axis],0);
const growthPerFood=(expected,axis)=>expected[axis+'LowerBound']+clawGain(expected.claws,axis);
const demonRace=races=>races.races.some(race=>race==='DEMON'||race==='ALL');
function known(e,owner,type,attached,ownedSlot=false){
 const t=e?.tags||{},s=e?.tagSnapshot;
 const structural=key=>current.currentTag(e,key)||ownedSlot&&['CONTROLLER','ZONE'].includes(key)
  &&s?.kind==='reveal-or-change'&&e.tagSources?.[key]?.channel==='PowerTaskList'
  &&/^BG30_Trinket_(?:1st|2nd)$/.test(e.tagSources[key].cardId)
  &&integer(e.tagSources[key].line)&&e.tagSources[key].line>0&&e.tagSources[key].line<s.line;
 return integer(e?.id)&&e.id>0&&t.CONTROLLER===owner&&t.ZONE==='PLAY'&&t.CARDTYPE===type
  &&(attached==null||t.ATTACHED===attached)&&s?.complete===true&&s.cardId===e.cardId&&s.channel==='PowerTaskList'
  &&!Object.hasOwn(s,'hiddenAt')&&['ZONE','CONTROLLER','CARDTYPE',...(attached==null?[]:['ATTACHED'])].every(structural);
}
function observe(state,{allowChoicePhase=false}={}){
 const me=state.humanPlayer?.(),context=runtime.observedStamp(state)||(allowChoicePhase&&state.phase==='combat'
  &&typeof state.gameId==='string'&&state.gameId&&integer(state.turn)&&integer(me?.playerId)&&me.playerId>0
  ?{gameId:state.gameId,turn:state.turn,phase:state.phase,playerId:me.playerId}:null);
 if(!me||!context)return null;
 const all=[...state.entities.values()],marks=all.filter(e=>e.cardId===STOCK&&e.tags.CONTROLLER===me.playerId&&e.tags.ZONE==='PLAY');
 const mark=marks[0],player=state.entities.get(me.entityId),snapshot=player?.tagSnapshot,
  ledger=state.parser?.lifeResourceLedger?.();
 const uninstalled=!marks.length&&state.parser?.clientBuild===260747&&state.parser.gameType==='GT_BATTLEGROUNDS'
  &&!state.restored&&!state.logTruncated&&ledger&&!ledger.lost
  &&snapshot?.kind==='player'&&snapshot.complete===true&&snapshot.channel==='PowerTaskList';
 if(!uninstalled&&(marks.length!==1||!known(mark,me.playerId,'ENCHANTMENT',me.entityId)))return null;
 const queue=mark?[1,2,3].map(n=>slots.read(mark,n).value):[0,0,0];
 if(!queue.every(integer))return null;
 const buffs=[],ownedSlots=new Set(require('../bg-extras').trinketsOf(state.entities,me.playerId).map(e=>e.entityId));
 for(const e of all.filter(e=>[CRYSTAL,GLOVES].includes(e.cardId)&&ownedSlots.has(e.id)&&known(e,me.playerId,'BATTLEGROUND_TRINKET',null,true))){
  // The live slot entity retains generic UI counters (0/0 in the original
  // Crystal game). Its fixed current rule is not those UI counters. The
  // player enchantment below owns the actual accumulated turn amount.
  const [a,h]=catalog[e.cardId].printed.scriptSlots;
  const parent=all.filter(p=>p.cardId==='BG35_MagicItem_150pe'&&known(p,me.playerId,'ENCHANTMENT',me.entityId)
   &&p.tags.CREATOR===e.id&&p.tags.CREATOR_DBID===131276&&current.currentTag(p,'CREATOR'));
  const value=parent.length===1?slots.read(parent[0],1).value:null;
  buffs.push({id:e.id,cardId:e.cardId,attack:a,health:h,
   currentLowerBound:e.cardId===GLOVES?a:integer(value)?value:0,
   currentKnown:e.cardId===GLOVES||integer(value),parentId:parent.length===1?parent[0].id:null});
 }
 const ashen=all.find(e=>e.cardId===ASHEN&&known(e,me.playerId,'ENCHANTMENT',me.entityId)),
  count=slots.read(ashen,1).value;
 return {schema:'demon-bait-inventory/v1',context,entityId:mark?.id??null,cardId:STOCK,owner:me.playerId,queue,buffs,
  ...(integer(count)?{ashen:{entityId:ashen.id,count}}:{})};
}
function inspect(ctx,action,cardFor){
 const r=ctx.demonBaitInventory,context=runtime.stamp(ctx),bait=cardFor(BAIT),stock=cardFor(STOCK);
 if(!context||!r||!equal(r.context,context)||r.schema!=='demon-bait-inventory/v1'||!integer(r.queue?.[0])||r.queue[0]<1
  ||r.queue.length!==3||!r.queue.every(integer)||r.owner!==ctx.playerId||stock?.dbfId!==131350
  ||stock.type!=='Enchantment'||stock.set!=='Battlegrounds'||plain(stock.text)!=='记录你下3次刷新中的饲料。'||bait?.dbfId!==130084
  ||bait.type!=='Minion'||bait.set!=='Battlegrounds'||bait.attack!==2||bait.health!==2
  ||plain(bait.text)!=='当本随从在酒馆中时，会将自身随机喂给一个友方恶魔，并填补空位。'
  ||action.kind!=='refresh')return null;
 const quote=_reqRefreshQuote().inspect({...ctx,cardFor,requireAppliedQuote:true}),
  payment=action.healthRefreshExpected;
 if(quote.status!=='bound'||quote.entityId!==action.entityId||!integer(ctx.gold)
  ||quote.currency==='health'&&(ctx.mode!=='solo'||!payment?.paid||!payment.allowed||!equal(payment.quote,quote)||ctx.steps?.length))return null;
 const claws=ctx.mode==='solo'?require('./end-turn-shop-consume').bindClaws(ctx.trinkets||[],cardFor):[];
 if(!claws)return null;
 // The player's Ashen stack attaches to the new food before it is consumed.
 // It adds the same +1/+2 per stack as the current shop attachment.
 const ashenCount=r.ashen?.count??0;
 let attackBonus=ashenCount,healthBonus=ashenCount*2;
 for(const b of r.buffs||[]){const c=cardFor(b.cardId),pair=catalog[b.cardId]?.printed.scriptSlots;
  if(![CRYSTAL,GLOVES].includes(b.cardId)||c?.dbfId!==({[CRYSTAL]:131276,[GLOVES]:111092})[b.cardId]
   ||c.set!=='Battlegrounds'||c.type!=='Battleground_trinket'||b.attack!==pair[0]||b.health!==pair[1]||!integer(b.currentLowerBound)
   ||c.tags?.TAG_SCRIPT_DATA_NUM_1!==pair[0]||c.tags?.TAG_SCRIPT_DATA_NUM_2!==pair[1]
   ||plain(c.text)!==({[CRYSTAL]:'在酒馆刷新后，在本回合中使酒馆中的随从获得+{0}/+{1}。',
    [GLOVES]:'酒馆中的随从拥有+{0}/+{1}。酒馆中始终会有7张牌。'})[b.cardId])return null;
  attackBonus+=b.currentLowerBound+(b.cardId===CRYSTAL?b.attack:0);
  healthBonus+=b.currentLowerBound+(b.cardId===CRYSTAL?b.health:0);
 }
 const recipients=[],board=[];
 for(const e of ctx.board||[]){const races=require('../data/current-effective-races').read(e,ctx,cardFor),t=e.tags||{};
  if(!races||!current.visible(e)||t.CONTROLLER!==ctx.playerId||![t.ATK,t.HEALTH].every(integer)||!t.HEALTH)return null;
  const row={id:e.id,cardId:e.cardId,attack:t.ATK,health:t.HEALTH,
   keywords:Object.fromEntries(['DIVINE_SHIELD','WINDFURY','REBORN','TAUNT','VENOMOUS','POISONOUS'].map(k=>[k,present(t[k])]))};
  board.push(row);
  if(demonRace(races)){
   const dormant=activity.read(e,'DORMANT').value;
   if(typeof dormant!=='boolean')return null;
   if(!dormant)recipients.push(row);
  }
 }
 if(!recipients.length)return null;
 const count=feedCount(ctx);
 return {schema:'demon-bait-refresh/v1',context,buttonId:action.entityId,buttonCardId:ctx.refreshEntity.cardId,
  cost:quote.goldCost,inventory:structuredClone(r),countLowerBound:count,attackLowerBound:2+attackBonus,healthLowerBound:2+healthBonus,
  ...(payment?{healthPrice:quote.healthPrice}:{}),
  ...(claws.length?{claws:claws.map(c=>({entityId:c.id??c.entityId,attack:c.attack,health:c.health}))}:{}),
  nextQueue:[r.queue[1],r.queue[2],0],board,recipients};
}
function option(expected,cards){
 const growth=expected.recipients.map(e=>require('./board-value').projectedBodyIncrement({cardId:e.cardId,attack:e.attack,health:e.health,
  ...Object.fromEntries(Object.entries(e.keywords).map(([k,v])=>[({DIVINE_SHIELD:'divineShield',WINDFURY:'windfury',REBORN:'reborn',TAUNT:'taunt',VENOMOUS:'venomous',POISONOUS:'poisonous'})[k],v]))},
 growthPerFood(expected,'attack')*expected.countLowerBound,growthPerFood(expected,'health')*expected.countLowerBound,{cards,playerId:expected.context.playerId}));
 if(!growth.every(Number.isFinite))return null;
 return {kind:'demon-bait-feed-option',value:Math.min(2,Math.min(...growth)*.75),pendingCount:0,currentGoldGain:0,
  actualGainConfirmed:false,basis:'current feed inventory; bounded body-growth option, no future shop identities',
  conditions:['observe-shifted-current-feed-counter','observe-actual-feed-entities-and-demon-stat-gain','replan-after-fresh-shop']};
}
function selectionValue(id,ctx,choice,cardFor){
 if(![CRYSTAL,GLOVES].includes(id))return undefined;
 const c=cardFor(id),crystal=id===CRYSTAL,[attack,health]=catalog[id].printed.scriptSlots;
 if(c?.id!==id||c.dbfId!==(crystal?131276:111092)||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||c.spellSchool!=='LESSER_TRINKET'||c.tags?.TAG_SCRIPT_DATA_NUM_1!==attack||c.tags?.TAG_SCRIPT_DATA_NUM_2!==health
  ||plain(c.text)!==(crystal?'在酒馆刷新后，在本回合中使酒馆中的随从获得+{0}/+{1}。'
   :'酒馆中的随从拥有+{0}/+{1}。酒馆中始终会有7张牌。'))return null;
 if(choice.tags?.CARDTEXT!=null&&![c.text,c.text.replace('{0}',String(attack)).replace('{1}',String(health))].some(t=>plain(t)===plain(choice.tags.CARDTEXT)))return null;
 const result={requiredCapabilities:[],immediate:{growth:0},source:'installed-card-rule:'+id,
  reason:'比较已观察饲料库存的下一次刷新强化增量；后续来牌和触发次数未知',
  unknown:['heuristic-utility-not-execution-proof','future-shop-purchases-unpriced',
   ...(crystal?['later-refresh-stacks-unpriced']:['seven-card-shop-opportunity-unpriced'])]};
 const price=require('./offered-power-state').trinketCost(choice,ctx,c)?.value,
  quote=_reqRefreshQuote().inspect({...ctx,cardFor,requireAppliedQuote:true}),
  stock=ctx.demonBaitInventory;
 const unavailable=reason=>{result.unknown.push(reason);return result;};
 if((ctx.trinkets||[]).some(e=>e.cardId===id))return unavailable('initial-augmentation-already-owned');
 if(!integer(price))return unavailable('current-offer-price-unbound');
 if(quote.status!=='bound'||quote.currency!=='gold'||!integer(ctx.gold)||ctx.gold-price<quote.cost)
  return unavailable('next-refresh-budget-unbound');
 if(stock?.schema!=='demon-bait-inventory/v1'||stock.owner!==ctx.playerId||!stock.context
  ||!['gameId','turn','phase','playerId'].every(k=>stock.context[k]===ctx[k])||!stock.queue?.every(integer)||stock.queue.length!==3
  ||stock.queue[0]<1)return unavailable('current-feed-stock-unobserved-or-empty');
 const recipients=[];
 for(const e of ctx.board||[]){const t=e.tags||{},r=require('../data/current-effective-races').read(e,ctx,cardFor);
  if(!r||!current.visible(e)||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
   ||![t.ATK,t.HEALTH].every(integer)||!t.HEALTH)return unavailable('current-feed-recipients-unobserved');
  if(demonRace(r)){
   const dormant=activity.read(e,'DORMANT').value;
   if(typeof dormant!=='boolean')return unavailable('current-feed-recipients-unobserved');
   if(!dormant)recipients.push({id:e.id,cardId:e.cardId,attack:t.ATK,health:t.HEALTH,
    keywords:Object.fromEntries(['DIVINE_SHIELD','WINDFURY','REBORN','TAUNT','VENOMOUS','POISONOUS'].map(k=>[k,present(t[k])]))});
  }
 }
 if(!recipients.length)return unavailable('no-current-demon-for-feed');
 const incremental={context:{playerId:ctx.playerId},recipients,countLowerBound:feedCount(ctx),attackLowerBound:attack,healthLowerBound:health},
  value=option(incremental,{getCard:cardFor});
 if(!value)return unavailable('feed-increment-value-unavailable');
 result.immediate.growth=value.value;
 result.payoffCost=quote.cost;
 result.feedOpportunity={stockEntityId:stock.entityId,count:incremental.countLowerBound,attackIncrementEach:attack,healthIncrementEach:health,
  recipientSelection:'unknown',currentStatsApplied:false,requiresFreshRefreshQuote:true};
 result.reason=`下一次刷新已有${incremental.countLowerBound}个饲料，每个额外+${attack}/+${health}；实际刷新后核验成长`;
 return result;
}
function shieldSources(ctx,cardFor){
 const c=cardFor(SHIELD),sources=(ctx.trinkets||[]).filter(e=>e.cardId===SHIELD);
 if(!sources.length)return [];
 if(c?.id!==SHIELD||c.dbfId!==133066||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'||c.spellSchool!=='GREATER_TRINKET'
  ||plain(c.text)!=='每当你施放一个酒馆法术，在你的下一次刷新中添加一个恶魔饲料。'
  ||(c.scriptNums||[]).some(n=>n!=null)||sources.some(e=>!known(e,ctx.playerId,'BATTLEGROUND_TRINKET',null,true)
   ||e.tags.CARDTEXT!=null&&plain(e.tags.CARDTEXT)!==plain(c.text))
  ||new Set(sources.map(e=>e.id)).size!==sources.length)return null;
 return sources.map(e=>({id:e.id,cardId:e.cardId}));
}
function castSources(ctx,cardFor){
 const shields=shieldSources(ctx,cardFor);
 if(!shields||ctx.clientBuild!==260747||ctx.mode!=='solo')return shields;
 const passives=_reqSeason15TimewarpRecruitPassives(),guards=ctx.board.filter(unit=>
  passives.NEXT_REFRESH_FEED_IDS.has(unit.cardId)&&activity.read(unit,'SILENCED').value!==true
   &&activity.read(unit,'DORMANT').value!==true);
 const sources=guards.map(unit=>{
  const feed=passives.nextRefreshFeed(unit,ctx,cardFor(unit.cardId));
  return feed&&known(unit,ctx.playerId,'MINION')&&integer(feed.count)&&feed.count>0
   &&['SILENCED','DORMANT'].every(key=>activity.read(unit,key).value===false)
   ?{id:feed.sourceEntityId,cardId:feed.sourceCardId,count:feed.count}:null;
 });
 return sources.includes(null)?null:[...shields,...sources];
}
function castExpectation(ctx,action,cardFor){
 const spell=(ctx.hand||[]).find(e=>e.id===action.entityId&&e.cardId===action.cardId);
 if(action.kind!=='play'||!spell||_reqSpellTriggerSource().spellTriggerSource(spell,cardFor)!=='tavern')return null;
 const sources=castSources(ctx,cardFor);if(!sources?.length)return null;
 const inventory=ctx.demonBaitInventory,context=runtime.stamp(ctx);
 if(!context||!current.visible(spell,{types:['BATTLEGROUND_SPELL','SPELL']})||spell.tags.CONTROLLER!==ctx.playerId||spell.tags.ZONE!=='HAND'
  ||inventory?.schema!=='demon-bait-inventory/v1'||!equal(inventory.context,context)||inventory.owner!==ctx.playerId
  ||!inventory.queue?.every(integer)||inventory.queue.length!==3)return null;
 const addedLowerBound=sources.reduce((count,source)=>count+(source.count??1),0);
 return {schema:'shield-spell-stock/v1',context,spellId:spell.id,spellCardId:spell.cardId,sources,
  inventory:structuredClone(inventory),addedLowerBound,
  nextQueue:[inventory.queue[0]+addedLowerBound,inventory.queue[1],inventory.queue[2]]};
}
function projectCast(node,draft,candidate,cards){
 const cardFor=id=>cards?.getCard?.(id,false),a=candidate.action,spell=node.hand.find(e=>e.id===a.entityId&&e.cardId===a.cardId);
 if(a.kind!=='play'||!spell||_reqSpellTriggerSource().spellTriggerSource(spell,cardFor)!=='tavern'
  ||!(node.trinkets||[]).some(e=>e.cardId===SHIELD)&&!(node.clientBuild===260747&&node.mode==='solo'
   &&node.board.some(e=>_reqSeason15TimewarpRecruitPassives().NEXT_REFRESH_FEED_IDS.has(e.cardId)
     &&activity.read(e,'SILENCED').value!==true&&activity.read(e,'DORMANT').value!==true)))return null;
 const expected=castExpectation(node,a,cardFor);
 if(!expected)return {status:'observation_boundary',reason:'shield-current-source-or-stock-unobserved'};
 draft.demonBaitInventory={...draft.demonBaitInventory,queue:expected.nextQueue};
 return {status:'known',expected};
}
function captureCast(state,action,cardFor){const ctx=runtime.fromState(state,cardFor);if(!ctx)return null;
 ctx.demonBaitInventory=observe(state);
 const ledger=state.parser.lifeResourceLedger();
 return {context:runtime.observedStamp(state),inventory:ctx.demonBaitInventory,
  sources:castSources(ctx,cardFor),expected:castExpectation(ctx,action,cardFor),line:state.parser.lineNumber,
  ...(action.demonBaitCastExpected.sources.some(s=>s.count!=null)?{stream:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,
   frames:ledger.identityFrames.filter(frame=>frame.timewarpTribalPlay||frame.timewarpFeedStockChanges)}:{})};
}
function validateCast(state,action,cardFor){return equal(captureCast(state,action,cardFor)?.expected,action.demonBaitCastExpected);}
function recordTimewarpFeedChange(frame,mark,tag,prev,value,source,initial){
 if(frame?.type!=='TRIGGER'||!_reqSeason15TimewarpRecruitPassives().NEXT_REFRESH_FEED_IDS.has(frame.cardId)
  ||tag!=='TAG_SCRIPT_DATA_NUM_1'||source?.channel!=='PowerTaskList'||!integer(value))return;
 const before=integer(prev)?prev:initial?0:null;
 if(before!=null&&value>before)(frame.timewarpFeedStockChanges??=[]).push({id:mark.id,before,after:value,line:source.line});
}
function verifyCast(action,before,after){const e=action.demonBaitCastExpected,p=before.demonBaitCastProof,q=after.demonBaitCastProof;
 if(!e||!equal(p?.expected,e)||!equal(p.context,e.context)||!equal(q?.context,e.context)||!equal(q.sources,e.sources)
  ||!q.inventory||q.line<=p.line||q.inventory.queue[0]<e.nextQueue[0]||!equal(q.inventory.queue.slice(1),e.nextQueue.slice(1)))return false;
 const guards=e.sources.filter(source=>source.count!=null),mark=q.inventory.entityId;
 if(!guards.length)return mark===e.inventory.entityId;
 if(p.lost||q.lost||p.stream!==q.stream||p.epoch!==q.epoch||!mark||e.inventory.entityId!=null&&e.inventory.entityId!==mark)return false;
 const closed=frame=>frame.completed&&frame.line>p.line&&frame.completedAtSource?.line<=q.line;
 const play=q.frames.find(frame=>frame.timewarpTribalPlay&&closed(frame)&&frame.entityId===action.entityId
  &&frame.cardId===action.cardId&&frame.owner===e.context.playerId);
 if(!play)return false;
 const sources=[];
 for(const guard of guards){
  const linked=q.frames.filter(frame=>frame.timewarpFeedStockChanges&&closed(frame)&&frame.entityId===guard.id
   &&frame.cardId===guard.cardId&&frame.owner===play.owner&&frame.parents.some(parent=>parent.frameId===play.frameId));
  const changes=linked.flatMap(frame=>frame.timewarpFeedStockChanges.filter(change=>change.id===mark));
  if(changes.reduce((count,change)=>count+change.after-change.before,0)<guard.count)return false;
  sources.push({...guard,lines:changes.map(change=>change.line)});
 }
 action.demonBaitCastReceipt={status:'confirmed',entityId:mark,before:p.inventory.queue,after:q.inventory.queue,sources};
 return true;
}
function saleDefinition(cardId,cardFor){
 if(!SALE_IDS.has(cardId))return null;
 const c=cardFor(cardId),f=_modDataCardCatalog.records[cardId],
  golden=cardId==='BG35_155_G',text='在你出售一个随从后，在你的下一次刷新中添加'+(golden?'两个':'一个')+'恶魔饲料。';
 return c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===f.printed.templateText&&plain(c.text)===text&&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n)?c:null;
}
function originalParameters(cardId,cards){
 if(cards?.cardsSource?.immutable!==true||cards.cardsSource.sha256!=='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299'
  ||!saleDefinition(cardId,id=>cards.getCard(id,false)))return null;
 return Array.from({length:6},(_,i)=>_modDataCardCatalog.records[cardId].printed.scriptSlots[i]??null);
}
function battlecryCatalog(card){
 return require('../data/season-card-data').seasonCardData(card?.clientBuild)?.catalog??_modDataCardCatalog;
}
function battlecryDefinition(cardId,cardFor){
 if(!BATTLECRY_IDS.has(cardId))return null;
 const c=cardFor(cardId),f=battlecryCatalog(c).records[cardId],golden=cardId.endsWith('_G'),warped=TIMEWARP_ASSISTANTS.has(cardId),
  text=(warped?'战吼，进击：':'战吼：')+'在你的下'+(golden&&!warped?'3':'{0}')+'次刷新中各添加'
   +(golden?(warped?'2个':'两个'):'一个')+'恶魔饲料。';
 return f&&c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===f.printed.templateText&&plain(c.text)===text
  &&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n)?c:null;
}
function originalBattlecryParameters(cardId,cards){
 const c=battlecryDefinition(cardId,id=>cards?.getCard?.(id,false));
 if(!c||cards?.cardsSource?.immutable!==true)return null;
 const source=battlecryCatalog(c),current=source!==_modDataCardCatalog,
  expectedHash=current?source.sources['hsjson-260747'].sha256:'7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299';
 if(cards.cardsSource.sha256!==expectedHash)return null;
 return Array.from({length:6},(_,i)=>source.records[cardId].printed.scriptSlots[i]??null);
}
function battlecrySource(entity,ctx,cards){
 const t=entity?.tags||{},c=battlecryDefinition(entity?.cardId,id=>cards?.getCard?.(id,false)),copy=require('./minion-copy'),
  golden=c?.id.endsWith('_G'),duration=c?.id==='BG35_150_G'?3:slots.read(entity,1).value;
 if(!c||t.CONTROLLER!==ctx.playerId||t.CARDTYPE!=='MINION'||!['HAND','PLAY'].includes(t.ZONE)
  ||!(current.visible(entity,{types:['MINION'],zones:['HAND','PLAY']})||copy.originalParameterSource(entity,ctx.playerId,cards)
   ||copy.historyCopySource(entity,ctx.playerId)||require('./triple-reward').mergedFormSource(entity,ctx.playerId))
  ||!integer(duration)||TIMEWARP_ASSISTANTS.has(c.id)&&duration!==c.scriptNums[0]||!slots.unused(entity,2)
  ||['SILENCED','DORMANT'].some(k=>_reqDataCurrentActivity().read(entity,k).value!==false)
  ||[t.CARDTEXT,entity.cardText].some(value=>value!=null
   &&![plain(c.text),plain(c.text.replaceAll('{0}',String(duration)))].includes(plain(value))))return null;
 return {family:'demon-bait-battlecry-stock',entityId:entity.id??entity.entityId,cardId:entity.cardId,
  owner:ctx.playerId,duration,quantity:golden?2:1};
}
function battlecryIncrement(source,actualDuration,cards){
 const c=battlecryDefinition(source?.cardId,id=>cards?.getCard?.(id,false)),golden=c?.id.endsWith('_G'),
  duration=c?.id==='BG35_150_G'?3:actualDuration,quantity=golden?2:1;
 if(!c)return {status:'unmodeled',reason:'demon-bait-battlecry-source-rule-unbound'};
 if(!integer(duration)||TIMEWARP_ASSISTANTS.has(c.id)&&duration!==c.scriptNums[0])return {status:'unmodeled',reason:'demon-bait-battlecry-current-duration-unobserved'};
 if(duration>3)return {status:'unmodeled',reason:'demon-bait-battlecry-duration-exceeds-three-slot-inventory'};
 return {status:'known',duration,quantity,delta:Array.from({length:3},(_,index)=>index<duration?quantity:0)};
}
function applyBattlecry(source,input){
 const hero=input.hero,increment=battlecryIncrement(source,input.recruitDemonBaitDuration,input.gameState?.allCards),
  owner=hero?.demonBaitOwner,context=runtime.stamp(hero?.demonBaitContext),inventory=hero?.demonBaitInventory;
 if(increment.status!=='known')return {status:'observation_boundary',reason:increment.reason};
 const {duration,quantity,delta}=increment;
 if(!integer(owner)||!context||context.playerId!==owner||inventory?.schema!=='demon-bait-inventory/v1'
  ||!equal(inventory.context,context)||inventory.owner!==owner||inventory.cardId!==STOCK
  ||inventory.queue?.length!==3||!inventory.queue.every(integer))
  return {status:'observation_boundary',reason:'demon-bait-battlecry-current-stock-unobserved'};
 const nextQueue=inventory.queue.map((value,index)=>value+delta[index]),
  expected={schema:'battlecry-bait-stock/v1',context,source:{entityId:source.entityId??source.id,cardId:source.cardId,owner},
   duration,quantity,inventory:structuredClone(inventory),nextQueue};
 hero.demonBaitInventory={...inventory,queue:nextQueue.slice()};
 return {status:'known',expected};
}
function collectBattlecries(before,draft){
 const rows=(draft.flags?.demonBaitBattlecries||[]).slice(before.flags?.demonBaitBattlecries?.length??0),
  none={sources:[],reasons:[]};
 if(!rows.length)return none;
 const reasons=rows.filter(row=>row.status!=='known'||!row.expected)
  .map(row=>row.reason??'demon-bait-battlecry-dispatch-result-unobserved');
 if(reasons.length)return {sources:[],reasons:[...new Set(reasons)]};
 const trace=rows.map(row=>row.expected),first=trace[0],last=trace.at(-1),sameInventory=(a,b)=>
  a?.entityId===b?.entityId&&a?.cardId===STOCK&&b?.cardId===STOCK&&a.owner===b.owner
   &&equal(a.context,b.context)&&equal(a.queue,b.queue),
  linked=trace.every((entry,index)=>entry.schema==='battlecry-bait-stock/v1'&&equal(entry.context,first.context)
   &&(!index||sameInventory(entry.inventory,{...trace[index-1].inventory,queue:trace[index-1].nextQueue})));
 if(!linked||!equal(first.context,runtime.stamp(before))||!equal(first.inventory,before.demonBaitInventory)
  ||!sameInventory(draft.demonBaitInventory,{...last.inventory,queue:last.nextQueue}))
  return {sources:[],reasons:['demon-bait-battlecry-stock-chain-unbound']};
 const sources=[];
 for(const entry of trace){
  const source={family:'demon-bait-battlecry-stock',entityId:entry.source.entityId,cardId:entry.source.cardId,
   owner:entry.source.owner,duration:entry.duration,quantity:entry.quantity};
  if(!sources.some(old=>old.entityId===source.entityId&&old.cardId===source.cardId))sources.push(source);
 }
 return {sources,reasons:[],expected:{...structuredClone(first),inventory:structuredClone(first.inventory),
  nextQueue:last.nextQueue.slice(),dispatches:rows.length,trace:structuredClone(trace),sources:structuredClone(sources)}};
}
function captureBattlecry(state,options){
 const inventory=observe(state,options),mark=state.entities.get(inventory?.entityId);
 const entry=mark?.zoneTransitions?.findLast(z=>z.cardId===STOCK&&z.to==='PLAY'&&z.channel==='PowerTaskList');
 const writes=mark&&[1,2,3].map(n=>mark.tagSources?.['TAG_SCRIPT_DATA_NUM_'+n]);
 return {context:inventory?.context??runtime.observedStamp(state),inventory,line:state.parser.lineNumber,writes,
  ...(entry?{installation:{creator:mark.tags.CREATOR,creatorDbfId:mark.tags.CREATOR_DBID,entry}}:{})};
}
function newStockInstallation(expected,before,after){
 const {creator,creatorDbfId,entry}=after.installation??{},facts=require('../data/season-card-data').seasonCardData(260747).catalog.records;
 return entry?.line>before.line&&entry.line<=after.line&&(expected.sources??[expected.source]).some(source=>
  creator===source.entityId&&facts[source.cardId]?.identity.dbfId===creatorDbfId
  &&entry.causes?.some(frame=>frame.entityId===source.entityId&&frame.cardId===source.cardId
   &&frame.owner===expected.context.playerId&&frame.channel==='PowerTaskList'&&['PLAY','POWER','TRIGGER'].includes(frame.type)
   &&frame.line>before.line&&frame.line<=entry.line));
}
function verifyBattlecry(expected,before,after){
 return expected?.schema==='battlecry-bait-stock/v1'&&equal(before?.context,expected.context)
  &&equal(after?.context,expected.context)&&equal(before.inventory,expected.inventory)
  &&after.inventory?.entityId!=null&&after.inventory.cardId===STOCK
  &&(expected.inventory.entityId===null?newStockInstallation(expected,before,after):after.inventory.entityId===expected.inventory.entityId)
  &&after.inventory.owner===expected.context.playerId&&equal(after.inventory.queue,expected.nextQueue)
  &&integer(before.line)&&integer(after.line)&&after.line>before.line
  &&expected.nextQueue.every((value,index)=>{
   if(value===expected.inventory.queue[index])return true;
   const write=after.writes?.[index];
   return write?.channel==='PowerTaskList'&&write.line>before.line&&write.line<=after.line
    &&(expected.sources??[expected.source]).some(source=>write.causes?.some(frame=>
     frame.entityId===source.entityId&&frame.cardId===source.cardId&&frame.owner===expected.context.playerId
     &&frame.line>before.line&&['PLAY','POWER','TRIGGER'].includes(frame.type)));
  });
}
function beginRally(state,block,cards){
 const source=state.entities.get(block.entityId),owner=state.humanPlayer()?.playerId;
 if(block.observation?.channel!=='PowerTaskList'||state.phase!=='combat'||state.parser.clientBuild!==260747
  ||state.parser.gameType!=='GT_BATTLEGROUNDS'||!TIMEWARP_ASSISTANTS.has(source?.cardId)||!owner)return null;
 const bound=battlecrySource(source,{playerId:owner},cards);
 if(!bound)return null;
 const increment=battlecryIncrement(bound,bound.duration,cards),before=captureBattlecry(state,{allowChoicePhase:true});
 if(increment.status!=='known'||!before.inventory)return null;
 return {before:{...before,line:block.observation.line-1},streamId:block.streamId,epoch:block.epoch,
  expected:{schema:'battlecry-bait-stock/v1',context:before.context,source:bound,inventory:before.inventory,
   nextQueue:before.inventory.queue.map((value,index)=>value+increment.delta[index])}};
}
function settleRally(state,block,window){
 const {before,expected,streamId,epoch}=window;
 if(!block.completed||block.lost||block.channel!=='PowerTaskList'||block.owner!==expected.source.owner
  ||block.streamId!==streamId||block.epoch!==epoch)return null;
 const after=captureBattlecry(state,{allowChoicePhase:true});
 if(!verifyBattlecry(expected,before,after))return null;
 const mark=state.entities.get(after.inventory.entityId);
 const changes=[1,2,3].map(slot=>mark.tagSources?.['TAG_SCRIPT_DATA_NUM_'+slot]);
 if(changes.some(source=>source?.channel!=='PowerTaskList'||source.line<=block.line||source.line>block.completedAtSource.line))return null;
 return {type:'timewarpDemonBaitRally',gameId:state.gameId,turn:state.turn,owner:block.owner,sourceEntityId:block.entityId,
  sourceCardId:block.cardId,stockEntityId:mark.id,before:before.inventory.queue,after:after.inventory.queue,
  frameId:block.frameId,stockLines:changes.map(row=>row.line),trainingLabel:false};
}
function saleSource(entity,ctx,cardFor,cards){
 const t=entity?.tags||{},c=saleDefinition(entity?.cardId,cardFor),copy=require('./minion-copy');
 if(!c
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
  ||!(current.visible(entity,{types:['MINION'],zones:['PLAY']})||copy.originalParameterSource(entity,ctx.playerId,cards)
   ||copy.historyCopySource(entity,ctx.playerId)||require('./triple-reward').mergedFormSource(entity,ctx.playerId))
  ||!slots.unused(entity,1)
  ||['SILENCED','DORMANT'].some(k=>_reqDataCurrentActivity().read(entity,k).value!==false)
  ||[t.CARDTEXT,entity.cardText].some(value=>value!=null&&plain(value)!==plain(c.text)))return null;
 return {base:'BG35_155',family:'sold-minion-bait-stock',entityId:entity.id,cardId:entity.cardId,owner:ctx.playerId,quantity:entity.cardId==='BG35_155_G'?2:1};
}
function saleSources(ctx,action,cardFor,cards){
 const sources=[],reasons=[];
 for(const entity of ctx.board||[]){
  const t=entity.tags||{};
  if(!SALE_IDS.has(entity.cardId)||entity.id===action.entityId||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'
   ||t.CARDTYPE!=='MINION'||t.SILENCED===1||t.DORMANT===1)continue;
  const source=saleSource(entity,ctx,cardFor,cards);
  if(source)sources.push(source);else reasons.push('demon-bait-sale-current-source-unbound:'+entity.cardId+':'+entity.id);
 }
 return {sources,reasons};
}
function saleExpectation(ctx,action,cardFor,cards){
 const context=runtime.stamp(ctx),sold=(ctx.board||[]).find(e=>e.id===action.entityId&&e.cardId===action.cardId),
  bound=saleSources(ctx,action,cardFor,cards),inventory=ctx.demonBaitInventory,definition=cardFor(STOCK);
 if(action.kind!=='sell'||!context||!sold||sold.tags.CONTROLLER!==ctx.playerId||sold.tags.ZONE!=='PLAY'
  ||sold.tags.CARDTYPE!=='MINION'||!current.visible(sold,{types:['MINION'],zones:['PLAY']})
  ||bound.reasons.length||!bound.sources.length)return null;
 if(inventory?.schema!=='demon-bait-inventory/v1'||!equal(inventory.context,context)||inventory.owner!==ctx.playerId
  ||inventory.cardId!==STOCK||!integer(inventory.entityId)||inventory.queue?.length!==3||!inventory.queue.every(integer)
  ||definition?.dbfId!==131350||definition.type!=='Enchantment'||definition.set!=='Battlegrounds'
  ||plain(definition.text)!=='记录你下3次刷新中的饲料。')return null;
 const added=bound.sources.reduce((n,source)=>n+source.quantity,0);
 return {schema:'sale-bait-stock/v1',context,sold:{entityId:sold.id,cardId:sold.cardId,owner:ctx.playerId,zone:'PLAY'},
  sources:bound.sources,inventory:structuredClone(inventory),added,
  nextQueue:[inventory.queue[0]+added,inventory.queue[1],inventory.queue[2]]};
}
function projectSale(before,draft,candidate,cards){
 const action=candidate.action,cardFor=id=>cards?.getCard?.(id,false),none={status:'not-applicable',sources:[],reasons:[]};
 if(action.kind!=='sell')return none;
 const sold=before.board.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
 if(!sold||sold.tags.CONTROLLER!==before.playerId||sold.tags.CARDTYPE!=='MINION'
  ||draft.board.some(e=>e.id===sold.id&&e.cardId===sold.cardId))return none;
 const bound=saleSources(before,action,cardFor,cards);
 if(!bound.sources.length&&!bound.reasons.length)return none;
 if(bound.reasons.length)return {status:'observation_boundary',...bound};
 const survivors=bound.sources.every(source=>{
  const row=draft.board.find(e=>e.id===source.entityId&&e.cardId===source.cardId);
  return row&&equal(source,saleSource(row,draft,cardFor,cards));
 });
 if(!survivors)return {status:'observation_boundary',sources:bound.sources,reasons:['demon-bait-sale-current-source-unbound']};
 const expected=saleExpectation(before,action,cardFor,cards);
 if(!expected)return {status:'observation_boundary',sources:bound.sources,reasons:['demon-bait-sale-current-stock-unobserved']};
 draft.demonBaitInventory={...draft.demonBaitInventory,queue:expected.nextQueue.slice()};
 return {status:'known',expected,sources:bound.sources,reasons:[]};
}
function captureSale(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);if(!ctx)return null;
 ctx.demonBaitInventory=observe(state);
 return {context:runtime.observedStamp(state),inventory:ctx.demonBaitInventory,
  sources:saleSources(ctx,action,cardFor).sources,selection:saleExpectation(ctx,action,cardFor),line:state.parser.lineNumber};
}
function verifySale(expected,before,after){
 return expected?.schema==='sale-bait-stock/v1'&&equal(before?.selection,expected)
  &&equal(before.context,expected.context)&&equal(after?.context,expected.context)
  &&equal(before.sources,expected.sources)&&equal(after.sources,expected.sources)
  &&equal(before.inventory,expected.inventory)&&after.inventory?.entityId===expected.inventory.entityId
  &&after.inventory.cardId===STOCK&&after.inventory.owner===expected.context.playerId
  &&integer(before.line)&&integer(after.line)&&after.line>before.line&&equal(after.inventory.queue,expected.nextQueue);
}
function candidate(ctx,action,cards,durationMs){
 if(!cards?.getCard)return null;
 const cardFor=id=>cards.getCard(id,false),e=inspect(ctx,action,cardFor),sources=shieldSources(ctx,cardFor),
  quote=_reqRefreshQuote().inspect({...ctx,cardFor,requireAppliedQuote:true}),
  prospective=!e&&ctx.demonBaitInventory?.queue?.[0]===0&&quote.status==='bound'&&quote.currency==='gold'
   &&(saleSources(ctx,action,cardFor,cards).sources.length>0||sources?.length>0
    &&ctx.hand.some(spell=>_reqSpellTriggerSource().spellTriggerSource(spell,cardFor)==='tavern'));
 if(!e&&!prospective)return null;
 return {action:{...action,...(e?{demonBaitExpected:e}:{}),reason:'比较当前饲料库存与本回合商店强化后的刷新成长；新商店出现后重算'},
  ...(prospective?{demonBaitProspective:true}:{}),
  cost:e?.cost??quote.cost,utility:0,durationMs:Math.max(durationMs,700+(e?.countLowerBound??1)*600),terminal:true,
  ...(action.healthRefreshExpected?{requiresCurrentHealthObservation:true}:{}),
  durationForAction:bound=>Math.max(durationMs,700+bound.demonBaitExpected.inventory.queue[0]*600),
  modelBoundary:'known-bait-feed-new-shop-unobserved',growthRouteIds:['observed-demon-bait-refresh'],
  apply:draft=>{draft.shop=[];return true;},
  actionForState:node=>{const next=inspect(node,action,id=>cards.getCard(id,false));return next&&node.gold>=next.cost
   ?{...action,demonBaitExpected:next,...((node.steps||[]).length?{forecastOnly:true}:{})}:null;}};
}
function pendingEntry(before,candidate,cards){
 if(!cards?.getCard)return null;
 if((!candidate.action.demonBaitExpected&&!candidate.demonBaitProspective)||!candidate.terminal)return null;
 const action=candidate.actionForState?candidate.actionForState(before):candidate.action,
  e=action&&inspect(before,action,id=>cards.getCard(id,false)),o=e&&option(e,cards);
 return e&&o&&candidate.cost===e.cost&&equal(e,action.demonBaitExpected)
  ?{...e.context,sourceEntityId:e.buttonId,sourceCardId:e.buttonCardId,...o,expected:e,
   ...(action.healthRefreshExpected?{healthRefreshExpected:action.healthRefreshExpected}:{})}:null;
}
function pendingBound(ctx,entry,cards){
 if(!cards?.getCard)return false;
 const e=entry.expected,o=e&&option(e,cards),fresh=e&&inspect({...ctx,gold:ctx.gold+e.cost},
  {kind:'refresh',entityId:e.buttonId,healthRefreshExpected:entry.healthRefreshExpected},id=>cards.getCard(id,false));
 return !!fresh&&equal(e,fresh)&&o&&Object.keys(o).every(k=>equal(o[k],entry[k]));
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);if(!ctx)return null;
 ctx.demonBaitInventory=observe(state);ctx.refreshEntity=state.entities.get(action.entityId);
 const expected=inspect(ctx,action,cardFor),foods=[...state.entities.values()].filter(e=>e.cardId===BAIT).map(e=>({id:e.id,
  creator:e.tags.CREATOR,creatorDbf:e.tags.CREATOR_DBID,attack:e.tags.ATK,health:e.tags.HEALTH,
  snapshotLine:e.tagSnapshot?.line,zone:e.tags.ZONE,controller:e.tags.CONTROLLER}));
 return {context:runtime.observedStamp(state),gold:ctx.gold,inventory:ctx.demonBaitInventory,
  board:ctx.board.map(e=>({id:e.id,cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH})),foods,
  shop:ctx.shop.map(e=>({entityId:e.id,cardId:e.cardId,position:e.tags.ZONE_POSITION})),
  feedEvents:structuredClone(state.demonBaitObservation?.events||[]),
  shopOwner:ctx.botPlayerId,line:state.parser.lineNumber,
  validBefore:!!expected&&ctx.gold>=expected.cost&&!action.forecastOnly&&equal(expected,action.demonBaitExpected)};
}
function validateAction(state,action,cardFor){return capture(state,action,cardFor)?.validBefore===true;}
// A funding sale may leave one slot only when every possible assignment of
// the observed feed stock restores more current tempo than the original board.
// These worlds certify the existing sale contract; they are not observed stats
// and do not add another growth score on top of the conditioned opportunity.
function cashoutProof({node,draft,action,cost,baseline,cards,evaluateLowerBound,withinBudget}){
 const e=action.demonBaitExpected,beforeTempo=baseline?.components?.tempo??baseline?.tempo;
 if(!e||action.kind!=='refresh'||!node.steps.some(a=>a.kind==='sell')||!cost||cost!==e.cost
  ||node.gold<cost||draft.gold!==node.gold-cost||typeof evaluateLowerBound!=='function'
  ||!equal(inspect(node,action,id=>cards.getCard(id,false)),e)||!Number.isFinite(beforeTempo))return null;
 let minimum=Infinity,count=0,complete=true;
 const allocations=Array(e.recipients.length).fill(0);
 function visit(i,left){
  if(!complete)return;
  if(withinBudget&&!withinBudget()){complete=false;return;}
  if(i<allocations.length-1){for(let n=0;n<=left;n++){allocations[i]=n;visit(i+1,left-n);}return;}
  allocations[i]=left;
  const board=draft.board.map(row=>{const j=e.recipients.findIndex(r=>r.id===row.id);
   return j<0?row:{...row,tags:{...row.tags,ATK:row.tags.ATK+allocations[j]*growthPerFood(e,'attack'),
    HEALTH:row.tags.HEALTH+allocations[j]*growthPerFood(e,'health')}};});
  const result=evaluateLowerBound({...draft,board}),tempo=result?.components?.tempo??result?.tempo;
  if(!Number.isFinite(tempo)){complete=false;return;}minimum=Math.min(minimum,tempo);count++;
 }
 visit(0,e.countLowerBound);
 return complete&&count&&minimum>beforeTempo+.00001?{kind:'current-bait-growth-cashout',stepIndex:node.steps.length,
  expected:structuredClone(e),cost,goldAfter:draft.gold,soldEntityIds:node.steps.filter(a=>a.kind==='sell').map(a=>a.entityId),
  beforeTempo,afterTempo:minimum,outcomeCount:count,
  scope:'current feed lower bound restores tempo for every recipient allocation; new shop remains unknown'}:null;
}
function validClosure(p,steps,rows,index){const a=steps[index],r=rows[index],e=a?.demonBaitExpected;
 return p?.kind==='current-bait-growth-cashout'&&p.stepIndex===index&&index===steps.length-1&&a?.kind==='refresh'
  &&e?.schema==='demon-bait-refresh/v1'&&equal(p.expected,e)&&a.entityId===e.buttonId&&a.cardId===e.buttonCardId
  &&p.cost>0&&p.cost===e.cost&&r?.cost===p.cost&&r.gainGold===0&&r.gold===p.goldAfter&&r.known===false
  &&integer(p.outcomeCount)&&p.outcomeCount>0&&Number.isFinite(p.beforeTempo)&&Number.isFinite(p.afterTempo)&&p.afterTempo>p.beforeTempo
  &&p.soldEntityIds?.length>0&&p.soldEntityIds.every(id=>steps.slice(0,index).some(s=>s.kind==='sell'&&s.entityId===id));
}
function coversSale(plan,id){return plan.completion?.closed===true&&(plan.growthCashoutClosures||[])
 .some(p=>p.soldEntityIds?.includes(id)&&validClosure(p,plan.steps,plan.foundationProof?.steps||[],plan.steps.length-1));}
function snapshotContext(snapshot){
 const entities=snapshot.entities,owner=snapshot.playerId,player=[...(entities?.values()||[])]
  .find(e=>e.tags?.CARDTYPE==='PLAYER'&&e.tags.PLAYER_ID===owner);
 if(!player)return null;
 const state={...snapshot,entities,humanPlayer:()=>({playerId:owner,entityId:player.id})};
 return {...snapshot,board:[...entities.values()].filter(e=>e.tags?.CONTROLLER===owner&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION')
  .sort((a,b)=>(a.tags.ZONE_POSITION??a.id)-(b.tags.ZONE_POSITION??b.id))
  .map(e=>({...e,enchantments:snapshot.enchantmentsOn?.(e.id)||[]})),
  trinkets:require('../bg-extras').trinketsOf(entities,owner).map(e=>entities.get(e.entityId)),demonBaitInventory:observe(state)};
}
function resolveForecast(action,snapshot,live){const ctx=snapshotContext(snapshot);
 if(!ctx||typeof snapshot.cardFor!=='function')return null;
 ctx.refreshEntity=snapshot.entities.get(action.entityId);const e=inspect(ctx,action,snapshot.cardFor);
 return e&&ctx.gold>=e.cost&&equal(e,action.demonBaitExpected)?{...live,...action,optionIndex:live.optionIndex,
  forecastOnly:false,basedOnRevision:snapshot.stateRevision??snapshot.optionsSeq??live.basedOnRevision}:null;
}
function settledCommitment(c,next,snapshot){
 const a=c.steps.at(-1),e=a?.demonBaitExpected,ctx=snapshotContext(snapshot),p=(c.growthCashoutClosures||[])
  .find(p=>validClosure(p,c.steps,c.cashoutProofRows||[],c.steps.length-1));
 if(!e||!ctx||!p||next.confirmedSteps?.length!==c.steps.length
  ||next.confirmedSteps.some(r=>r.result!=='ok'||r.effectStatus!=='confirmed'||r.receiptLevel!=='sendOption')
  ||!equal(runtime.stamp(snapshot),e.context)||ctx.gold!==p.goldAfter||ctx.board.length!==c.minBoardSize-1
  ||ctx.board.length!==e.board.length||ctx.demonBaitInventory?.entityId!==e.inventory.entityId
  ||!equal(ctx.demonBaitInventory.queue,e.nextQueue))return null;
 let attack=0,health=0;for(const old of e.board){const row=ctx.board.find(r=>r.id===old.id&&r.cardId===old.cardId);
  if(!row||![row.tags.ATK,row.tags.HEALTH].every(integer))return null;
  if(e.recipients.some(r=>r.id===old.id)){attack+=row.tags.ATK-old.attack;health+=row.tags.HEALTH-old.health;}}
 if(attack<e.countLowerBound*growthPerFood(e,'attack')||health<e.countLowerBound*growthPerFood(e,'health'))return null;
 return {kind:'observed-bait-growth-cashout',gameId:c.gameId,turn:c.turn,boardSize:ctx.board.length,gold:ctx.gold,
  attackGain:attack,healthGain:health,receiptIds:next.confirmedSteps.map(r=>r.actionAttemptId)};
}
function verify(action,before,after){
 const e=action.demonBaitExpected,p=before?.demonBaitProof,q=after?.demonBaitProof;
 if(!e||!p?.validBefore||!q||!equal(p.context,e.context)||!equal(q.context,e.context)||p.gold-q.gold!==e.cost
  ||!equal(q.inventory?.queue,e.nextQueue)||q.inventory?.entityId!==e.inventory.entityId)return 'unobserved';
 const fresh=new Map(),meals=[],refills=[],recipient=d=>e.recipients.some(r=>r.id===d.id&&r.cardId===d.cardId);
 for(const f of q.feedEvents){
  if(!equal(f.context,e.context)||f.startLine<=p.line||f.endLine>q.line||f.creator!==e.buttonId||f.creatorDbf!==131350)continue;
  const foods=f.foods.filter(food=>food.snapshotLine>p.line&&food.attack>=e.attackLowerBound&&food.health>=e.healthLowerBound);
  if(!['attack','health'].every(axis=>f.growth.filter(recipient).reduce((n,d)=>n+d[axis],0)
   >=foods.reduce((n,d)=>n+d[axis]+clawGain(e.claws,axis),0)))continue;
  for(const food of foods)fresh.set(food.id,food);
  meals.push(...require('./consume-attachment').groupMeals(f.consumeFrame,{owner:e.context.playerId,shopOwner:q.shopOwner,
   recipientIds:e.recipients.map(r=>r.id),mealIds:foods.map(row=>row.id)}));
  if(f.refills?.length===foods.length&&f.refills.every(({entityId,cardId,position,creatorEntityId})=>
   creatorEntityId===f.foodEntityId&&q.shop.some(row=>equal(row,{entityId,cardId,position}))
   &&action.refreshReceipt.added.some(row=>row.entityId===entityId)))refills.push(...f.refills);
 }
 if(fresh.size<e.countLowerBound||q.board.length!==e.board.length)return 'unobserved';
 let attack=0,health=0;for(const old of e.board){const n=q.board.find(n=>n.id===old.id&&n.cardId===old.cardId);if(!n)return 'unobserved';
  if(e.recipients.some(r=>r.id===old.id)){attack+=n.attack-old.attack;health+=n.health-old.health;}}
 if(attack<growthPerFood(e,'attack')*e.countLowerBound||health<growthPerFood(e,'health')*e.countLowerBound)return 'unobserved';
 if(e.claws&&(meals.length!==fresh.size||!require('./consume-attachment').sameClaws(meals,e.claws)))return 'unobserved';
 const food=[...fresh.values()];
 action.refreshReceipt.demonBait={ids:food.map(row=>row.id),plannedLowerBound:e.countLowerBound,
  foodAttack:food.reduce((sum,row)=>sum+row.attack,0),foodHealth:food.reduce((sum,row)=>sum+row.health,0),
  observedAttackDelta:attack,observedHealthDelta:health,...(meals.length===food.length?{meals}:{}),
  ...(refills.length===food.length?{refills}:{})};
 return 'confirmed';
}
function start(block,state){
 const history=state.demonBaitObservation??={stack:[],events:[]},food=state.entities.get(block.entityId),context=runtime.observedStamp(state);
 if(block.observation?.channel!=='PowerTaskList'||!context||food?.cardId!==BAIT||!food.tags.CREATOR
  ||history.stack.some(frame=>frame?.creator===food.tags.CREATOR)){
  history.stack.push(null);return;
 }
 const all=[...state.entities.values()],creator=food.tags.CREATOR,creatorDbf=food.tags.CREATOR_DBID;
 // The original client groups several food removals under the first food's
 // trigger. Capture every eligible food in that block before its stats reset.
 history.stack.push({
  context,creator,creatorDbf,foodEntityId:food.id,frameId:block.frameId,startLine:state.parser.lineNumber,
  foods:all.filter(e=>e.cardId===BAIT&&e.tags.ZONE==='PLAY'&&e.tags.CREATOR===creator&&e.tags.CREATOR_DBID===creatorDbf
    &&e.tags.CONTROLLER===food.tags.CONTROLLER).map(e=>({id:e.id,position:e.tags.ZONE_POSITION,
     attack:e.tags.ATK,health:e.tags.HEALTH,snapshotLine:e.tagSnapshot?.line})),
  before:all.filter(e=>e.tags.CONTROLLER===context.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION')
   .map(e=>({id:e.id,cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH}))});
}
function end(state){
 const history=state.demonBaitObservation,frame=history?.stack.pop();if(!frame)return;
 frame.endLine=state.parser.lineNumber;
 frame.foods=frame.foods.filter(({id})=>{
  const food=state.entities.get(id);
  return food?.cardId===BAIT&&['GRAVEYARD','REMOVEDFROMGAME'].includes(food.tags.ZONE);
 });
 if(!frame.foods.length)return;
 frame.growth=frame.before.flatMap(b=>{const e=state.entities.get(b.id);
  return e?.cardId===b.cardId&&e.tags.ZONE==='PLAY'&&e.tags.CONTROLLER===frame.context.playerId
   &&[b.attack,b.health,e.tags.ATK,e.tags.HEALTH].every(integer)
   ?[{id:b.id,cardId:b.cardId,attack:e.tags.ATK-b.attack,health:e.tags.HEALTH-b.health}]:[];});
 delete frame.before;
 const settled=state.parser.lifeResourceLedger().identityFrames.at(-1);
 if(settled?.frameId===frame.frameId){
  frame.consumeFrame=settled;
  const owner=state.botPlayer()?.playerId,slots=frame.foods.map(e=>e.position),refills=[];
  for(const e of state.entities.values()){
   const t=e.tags;
   if(t.CONTROLLER!==owner||t.CARDTYPE!=='MINION'||t.ZONE!=='PLAY'||t.CREATOR!==frame.foodEntityId||t.CREATOR_DBID!==130084
    ||!slots.includes(t.ZONE_POSITION))continue;
   const entry=e.zoneTransitions?.findLast(z=>z.cardId===e.cardId&&z.initial&&z.to==='PLAY'&&z.channel==='PowerTaskList'
    &&z.line>frame.startLine&&z.line<=frame.endLine&&z.causes.some(f=>f.frameId===frame.frameId));
   if(entry)refills.push({entityId:e.id,cardId:e.cardId,position:t.ZONE_POSITION,creatorEntityId:t.CREATOR,arrivalLine:entry.line});
  }
  if(refills.length===slots.length&&new Set(refills.map(r=>r.position)).size===slots.length)
   frame.refills=refills.sort((a,b)=>a.position-b.position);
 }
 history.events.push(frame);history.events=history.events.filter(e=>equal(e.context,frame.context)).slice(-64);
}
module.exports={observe,inspect,option,firstRefreshFeedCount,candidate,pendingEntry,pendingBound,capture,validateAction,verify,start,end,
 cashoutProof,validClosure,coversSale,resolveForecast,settledCommitment,selectionValue,projectCast,captureCast,validateCast,verifyCast,recordTimewarpFeedChange,
 projectSale,captureSale,verifySale,originalParameters,BATTLECRY_IDS,TIMEWARP_ASSISTANTS,battlecryDefinition,originalBattlecryParameters,
 battlecrySource,battlecryIncrement,applyBattlecry,collectBattlecries,captureBattlecry,verifyBattlecry,beginRally,settleRally};
