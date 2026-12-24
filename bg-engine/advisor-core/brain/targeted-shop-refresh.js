'use strict';
const _reqFirstSpellRepeat = () => require('./first-spell-repeat');
const _reqHandKnownSpells = () => require('./hand-known-spells');
const _reqDataCurrentEffectiveRaces = () => require('../data/current-effective-races');
// Thin input/observation adapter. The existing client target contract and
// scouting prefix own execution; replacement offers and callbacks stay live.
const runtime=require('./spell-runtime-context'),equal=require('node:util').isDeepStrictEqual,id=e=>e.id??e.entityId;
function currentCasts(ctx,source,target,cardFor){
 const first=_reqFirstSpellRepeat(),extra=first.inspect(ctx,source,cardFor),
  guide=require('./guide-spell-source'),active=require('../data/current-activity'),
  friendly=target?.tags.CONTROLLER===ctx.playerId,
  boardRepeats=friendly?ctx.board.filter(e=>['BG35_883','BG35_883_G'].includes(e.cardId)
   &&active.read(e,'SILENCED').value!==true&&active.read(e,'DORMANT').value!==true):[],
  repeat=boardRepeats.map(e=>guide.inspectGuideSpellSource(e,cardFor,ctx.playerId));
 const potential=[...ctx.board,...(ctx.trinkets||[]),...(ctx.questRewardEntities||[]),...(ctx.heroPowers||[])];
 const repeatSources=extra.status==='known'?extra.sources:[];
 if(extra.status!=='known'||repeat.some(s=>!s)||potential.some(e=>!['BG35_883','BG35_883_G'].includes(e.cardId)
  &&active.read(e,'SILENCED').value!==true&&active.read(e,'DORMANT').value!==true
  &&!first.handles(e,ctx,extra.sources)&&!first.inactiveDuringRecruit(e,ctx,cardFor)
  &&/法术.{0,20}(?:额外施放|施放两次|施放三次|再次施放)/.test(String(cardFor(e.cardId)?.text??'').replace(/<[^>]*>|\s/g,''))))return {castCount:null,repeatSources};
 return {castCount:guide.primaryCastCount(repeat,{targeted:friendly})+extra.extraCasts,repeatSources};
}
function binding(ctx,sourceId,targetId,cardFor){
 const source=ctx.hand.find(e=>id(e)===sourceId),target=[...ctx.board,...ctx.shop].find(e=>id(e)===targetId),
  spec=source&&_reqHandKnownSpells().definitionBound(source,{card:cardFor}),context=runtime.stamp(ctx);
 if(spec?.kind!=='typed-shop-refresh'||!context||source.tags.CONTROLLER!==ctx.playerId||!target||target.tags?.CARDTYPE!=='MINION'
  ||target.tags.ZONE!=='PLAY'||![ctx.playerId,ctx.botPlayerId].includes(target.tags.CONTROLLER))return null;
 const types=_reqDataCurrentEffectiveRaces().read(target,ctx,cardFor);
 return {schema:'targeted-shop-refresh/v1',context,sourceEntityId:sourceId,sourceCardId:source.cardId,
  ...currentCasts(ctx,source,target,cardFor),
  target:{entityId:targetId,cardId:target.cardId,controller:target.tags.CONTROLLER,zone:target.tags.ZONE,cardType:target.tags.CARDTYPE,
   races:types?.races??null,modifier:types?.modifier??null},shop:ctx.shop.map(e=>({entityId:id(e),cardId:e.cardId})),
  scope:'current input and target only; refreshed offers and secondary effects require observation'};
}
function buildCandidates({action,entity,ctx,brain,durationMs}){
 const cardFor=cid=>brain.card(cid);
 return (action.targets||[]).flatMap(targetId=>{
  const bind=node=>{const expected=binding(node,id(entity),targetId,cardFor);if(!expected)return null;
   const a={...action,cardId:entity.cardId,target:targetId,targetedRefreshExpected:expected,spellSource:'tavern',
    reason:`选择${cardFor(expected.target.cardId)?.name||'当前随从'}的类型刷新酒馆；新牌出现后重新决策`},
    input=require('./spell-action-preflight').terminalBinding(a,node,cardFor,{cards:brain.cards});
   return input?{...a,terminalCastExpected:input}:null;
  },initial=bind(ctx);if(!initial)return [];
  const durationForAction=a=>a.targetedRefreshExpected.castCount>1
   ?require('./bounty-repeat').physicalPlayMs(a.targetedRefreshExpected.castCount,durationMs):durationMs;
  return [{action:initial,handEntity:id(entity),cost:0,utility:0,durationMs:durationForAction(initial),durationForAction,
   minimumDurationMs:durationMs,terminal:true,informationSearch:true,
   modelBoundary:'targeted-refresh-offers-and-callbacks-require-observation',actionForState:bind,validate:node=>!!bind(node),
   apply:(draft,node)=>{const a=bind(node);if(!a)return false;
    _reqFirstSpellRepeat().apply(draft,a.targetedRefreshExpected.repeatSources);
    require('./tavern-spell-turn-progress').project(node,draft,a.targetedRefreshExpected.castCount);
    draft.shop=[];draft.flags={...draft.flags,refreshedTavernUnknown:{sourceEntityId:id(entity),targetId}};return true;}}];
 });
}
function selectScout(candidates,ctx,legal,cardFor){
 const eligible=candidates.filter(c=>c.informationSearch&&ctx.hand.some(e=>id(e)===c.handEntity));if(!eligible.length)return null;
 const owned=ctx.board.map(e=>({races:_reqDataCurrentEffectiveRaces().read(e,ctx,cardFor)?.races,
  stats:Number.isFinite(e.tags?.ATK)&&Number.isFinite(e.tags?.HEALTH)?e.tags.ATK+e.tags.HEALTH:0})),rows=[];
 for(const c of eligible){
  const action=c.actionForState?c.actionForState(ctx):c.action;if(!action||!legal.some(a=>require('../actions').matchesLegalAction(action,a)))continue;
  if(action.randomShopGoldenExpected){
   // Revealing a golden offer is useful here only if this shop can still be invested in.
   if(legal.some(a=>a.kind==='buy'&&action.randomShopGoldenExpected.offers.some(o=>o.entityId===a.entityId)))rows.push({action,durationMs:c.durationMs,support:0,stats:Math.min(...action.randomShopGoldenExpected.offers.map(r=>r.printedGain))});
   continue;
  }
  if(action.spellShopRefreshExpected){
   if(spellOpportunity(ctx,action.spellShopRefreshExpected).value>0)
    rows.push({action,durationMs:c.durationMs,support:0,stats:0});
   continue;
  }
  if(!action.targetedRefreshExpected)continue;
  const types=action.targetedRefreshExpected.target.races?.filter(r=>r!=='ALL')||[],support=types.map(type=>owned.filter(e=>e.races?.includes(type)||e.races?.includes('ALL')));
  // Rank current board affinity; a dual type retains its weaker supported
  // branch. This is no distribution or value for the unseen replacement shop.
  rows.push({action,durationMs:c.durationMs,support:support.length?Math.min(...support.map(r=>r.length)):0,
   stats:support.length?Math.min(...support.map(r=>r.reduce((n,e)=>n+e.stats,0))):0});
 }
 return rows.sort((a,b)=>b.support-a.support||b.stats-a.stats||a.action.target-b.action.target)[0]??null;
}
function validate(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);return !!ctx&&equal(binding(ctx,action.entityId,action.target,cardFor),action.targetedRefreshExpected);
}
function captureRefresh(state,action,cardFor,ctx,expected){
 const parser=state.parser,
  frames=parser.lifeResourceLedger().identityFrames.filter(f=>f.type==='POWER'&&f.entityId===action.entityId&&f.cardId===action.cardId);
 return {context:ctx&&runtime.stamp(ctx),
  use:_reqHandKnownSpells().captureHandUse(state,action,cardFor),frames:structuredClone(frames),
  optionsSeq:parser.options?.seq,optionsReady:parser.options?.complete===true&&!parser.options.sent&&parser.optionsCaughtUp(),
  repeatTrinkets:expected.repeatSources.map(s=>{
   const e=ctx?.trinkets.find(e=>id(e)===s.entityId&&e.cardId===s.cardId);
   return e?{id:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE,
    firstSpellRepeatState:_reqFirstSpellRepeat().capture(e)}:null;
  }),
  shop:(ctx?.shop||[]).map(e=>({entityId:id(e),cardId:e.cardId,cardType:e.tags.CARDTYPE,
   tavernSpell:cardFor(e.cardId)?.spellSchool==='TAVERN',
   races:e.tags.CARDTYPE==='MINION'?_reqDataCurrentEffectiveRaces().read(e,ctx,cardFor)?.races??null:null,
   arrivals:structuredClone(state.entities.get(id(e))?.zoneTransitions?.filter(t=>t.to==='PLAY'&&t.channel==='PowerTaskList')??[])}))};
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);
 return {...captureRefresh(state,action,cardFor,ctx,action.targetedRefreshExpected),
  binding:ctx&&binding(ctx,action.entityId,action.target,cardFor)};
}
function replacementStock(e,b,a,target){
 if(!e.repeatSources.every((s,i)=>_reqFirstSpellRepeat().verify(
  s,b.repeatTrinkets[i],a.repeatTrinkets[i],e.context.playerId)))return null;
 const casts=a.frames.filter(f=>f.owner===e.context.playerId&&(f.targetId??0)===target&&f.line>b.use.line
  &&f.completedAtSource?.channel==='PowerTaskList'&&f.completedAtSource.line<=a.use.line);
 if(e.castCount==null?!(a.optionsSeq>b.optionsSeq&&a.optionsReady):casts.length!==e.castCount)return null;
 const last=casts.at(-1),old=new Set(b.shop.map(r=>r.entityId)),fresh=a.shop.filter(r=>!old.has(r.entityId));
 if(!last||!fresh.length||fresh.length!==a.shop.length||fresh.some(r=>!r.arrivals.some(t=>t.cardId===r.cardId
  &&t.line>last.line&&t.line<=last.completedAtSource.line&&t.causes?.some(f=>f.frameId===last.frameId))))return null;
 return {fresh,castsObserved:casts.length,finalFrameId:last.frameId};
}
function verify(action,before,after){
 delete action.targetedRefreshReceipt;
 const e=action.targetedRefreshExpected,b=before.targetedRefreshProof,a=after.targetedRefreshProof;
 if(e?.schema!=='targeted-shop-refresh/v1'||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||e.target.entityId!==action.target
  ||!equal(b?.binding,e)||!equal(a?.context,e.context)||!runtime.receiptMatches(e.context,before,after,{required:true})
  ||!_reqHandKnownSpells().verifyHandUse(action,e,b.use,a.use,before,after))return false;
 const stock=replacementStock(e,b,a,e.target.entityId);
 if(!stock)return false;
 const {fresh,castsObserved,finalFrameId}=stock;
 const minions=fresh.filter(r=>r.cardType==='MINION');
 if(!minions.length||fresh.some(r=>r.cardType!=='MINION'&&!r.tavernSpell))return false;
 const targetTypes=e.target.races||[],allTypes=targetTypes.includes('ALL'),
  possible=allTypes?[...new Set(minions.flatMap(r=>r.races||[]))]:targetTypes,
  consistentTypes=possible.filter(type=>type!=='ALL'&&minions.every(r=>r.races?.includes(type)||r.races?.includes('ALL')));
 if(!consistentTypes.length&&!(allTypes&&minions.every(r=>r.races?.includes('ALL'))))return false;
 action.targetedRefreshReceipt={status:'confirmed-source-use-and-new-shop',freshEntities:fresh.map(r=>r.entityId),consistentTypes,
  castsObserved,finalFrameId,
  scope:'final source-attributed refresh stock; no predicted offers or callback gains'};return true;
}
function spellBinding(ctx,sourceId,cardFor){
 const source=ctx.hand.find(e=>id(e)===sourceId),context=runtime.stamp(ctx),
  spec=source&&_reqHandKnownSpells().definitionBound(source,{card:cardFor});
 if(spec?.kind!=='spell-shop-refresh'||source.cardId!=='BG28_849'||!context
  ||source.tags.CONTROLLER!==ctx.playerId||source.tags.ZONE!=='HAND')return null;
 return {schema:'spell-shop-refresh/v1',context,sourceEntityId:sourceId,sourceCardId:source.cardId,
  shopOwner:ctx.botPlayerId,goldBefore:ctx.gold,handSizeBefore:ctx.hand.length,
  ...currentCasts(ctx,source,null,cardFor),
  shop:ctx.shop.map(e=>({entityId:id(e),cardId:e.cardId})),
  scope:'current input only; actual spell offers, prices, callbacks and stats require observation'};
}
function buildSpellCandidates({action,entity,ctx,brain,durationMs}){
 if(action.target!=null||action.targets?.length)return [];
 const cardFor=cid=>brain.card(cid),bind=node=>{
  const expected=spellBinding(node,id(entity),cardFor);if(!expected)return null;
  const a={...action,cardId:entity.cardId,target:null,spellShopRefreshExpected:expected,spellSource:'tavern',
   reason:'刷新为酒馆法术；实际新法术与报价出现后重新比较购买和施放'},
   input=require('./spell-action-preflight').terminalBinding(a,node,cardFor,{cards:brain.cards});
  return input?{...a,terminalCastExpected:input}:null;
 },initial=bind(ctx);
 const durationForAction=a=>require('./bounty-repeat').physicalPlayMs(a.spellShopRefreshExpected.castCount??1,durationMs);
 return initial?[{action:initial,handEntity:id(entity),cost:0,utility:0,durationMs:durationForAction(initial),durationForAction,terminal:true,informationSearch:true,
  modelBoundary:'spell-shop-refresh-offers-and-callbacks-require-observation',actionForState:bind,validate:node=>!!bind(node),
  apply:(draft,node)=>{const a=bind(node);if(!a)return false;
   _reqFirstSpellRepeat().apply(draft,a.spellShopRefreshExpected.repeatSources);
   require('./tavern-spell-turn-progress').project(node,draft,a.spellShopRefreshExpected.castCount);
   draft.shop=[];draft.flags={...draft.flags,refreshedTavernUnknown:{sourceEntityId:id(entity),kind:'spell-shop-refresh'}};return true;}}]:[];
}
function spellOpportunity(ctx,expected){
 const value=expected?.shop.length&&ctx.gold>0&&expected.handSizeBefore-1<(ctx.handMax??10)
  ?require('./hero-resource-plan').refreshPriors['refresh-tavern-to-spells']:0;
 return {value,basis:'existing-refresh-tavern-to-spells-prior; actual-new-stock-and-purchase-require-observation',
  unpriced:['replacement-spell-identities-prices-primary-effects-and-callbacks']};
}
function pendingBound(ctx,entry,cards){
 const e=entry.expected,flag=ctx.flags?.refreshedTavernUnknown;
 if(!e||entry.sourceCardId!=='BG28_849'||entry.sourceEntityId!==e.sourceEntityId||entry.pendingCount!==0
  ||ctx.hand.some(s=>id(s)===e.sourceEntityId)||ctx.shop.length||ctx.gold!==e.goldBefore
  ||flag?.sourceEntityId!==e.sourceEntityId||flag.kind!=='spell-shop-refresh')return false;
 if(e.repeatSources.some(s=>!(ctx.trinkets||[]).some(t=>id(t)===s.entityId&&t.cardId===s.cardId&&t.tags[s.readyTag]===s.readyAfter)))return false;
 const prior={...ctx,hand:[...ctx.hand,entry.source],shop:e.shop.map(s=>({id:s.entityId,cardId:s.cardId})),
   trinkets:(ctx.trinkets||[]).map(t=>{const s=e.repeatSources.find(s=>s.entityId===id(t));
    return s?{...t,tags:{...t.tags,[s.readyTag]:s.readyBefore}}:t;})},
  expected=spellBinding(prior,e.sourceEntityId,cid=>cards?.getCard?.(cid,false)),opportunity=spellOpportunity(ctx,e);
 return equal(expected,e)&&entry.value===opportunity.value&&entry.basis===opportunity.basis&&equal(entry.unpriced,opportunity.unpriced);
}
function validateSpell(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);
 return action.target==null&&!!ctx&&equal(spellBinding(ctx,action.entityId,cardFor),action.spellShopRefreshExpected);
}
function captureSpell(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);
 return {...captureRefresh(state,action,cardFor,ctx,action.spellShopRefreshExpected),
  binding:ctx&&spellBinding(ctx,action.entityId,cardFor)};
}
function verifySpell(action,before,after){
 const e=action.spellShopRefreshExpected,p=before.spellShopRefreshProof,q=after.spellShopRefreshProof;
 if(action.target!=null||e?.schema!=='spell-shop-refresh/v1'||e.sourceCardId!=='BG28_849'
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||!equal(p?.binding,e)
  ||!_reqHandKnownSpells().verifyHandUse(action,e,p?.use,q?.use,before,after))return false;
 const stock=replacementStock(e,p,q,0),
  refreshed=!!stock&&stock.fresh.every(r=>['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType)&&r.tavernSpell);
 action.spellShopRefreshReceipt={status:refreshed?'confirmed-source-use-and-new-spell-shop':'confirmed-current-source-use',
  sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,currentPrefixConfirmed:true,
  sourceUseConfirmed:true,refreshEffectConfirmed:refreshed,shopResult:refreshed?'observed-new-tavern-spell-stock':'unobserved',
  freshEntities:refreshed?stock.fresh.map(r=>r.entityId):[],castsObserved:refreshed?stock.castsObserved:null,
  finalFrameId:refreshed?stock.finalFrameId:null,actualStatGain:null,actualGainConfirmed:false,trainingLabel:false,
  scope:'owned closed source use; only source-attributed final all-TAVERN stock confirms refresh; prices, callbacks and stat gains require observation'};
 return true;
}
const refreshShopGrowth = (() => {
// One actual post-refresh source window. Replacement offers are read from
// the client; these primaries never predict a future refreshed shop.
const RULES={BG24_Reward_128:{dbf:90914,kind:'shield-six'},
 BG35_MagicItem_150:{dbf:131276,kind:'current-turn-all'},
 BG35_MagicItem_852:{dbf:130976,kind:'extreme-transfer'},BG35_MagicItem_862:{dbf:130874,kind:'highest-health-double'}},
 current=require('../data/current-visible-state'),integer=n=>Number.isSafeInteger(n)&&n>=0,
 supports=e=>Object.hasOwn(RULES,e?.cardId);
function forecastCycle(snapshot,{cards,randomChoices=null,observedTriggerSourceId=null,forecastBudget=null}={}){
 const draft=require('./state-semantics').makeSearchState(snapshot),events=[],unpriced=[],
  source=[...(draft.trinkets||[]),...(draft.questRewardEntities||[])].find(e=>e.id===observedTriggerSourceId&&supports(e)),
  r=source&&RULES[source.cardId],random=randomChoices?{choices:randomChoices,offset:0}:null,
  boundary=reason=>({status:'observation-boundary',unknown:[reason]});
 if(!source)return boundary('post-refresh-current-source-and-shop-required');
 const c=cards.getCard(source.cardId,false),f=require('../data/card-catalog.json').records[source.cardId];
 if(c?.dbfId!==r.dbf||c.text!==f.printed.templateText||source.tags.CONTROLLER!==draft.playerId
  ||!current.visible(source,{types:['BATTLEGROUND_TRINKET','BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']}))return boundary('post-refresh-current-source-unbound');
 const shop=[];
 for(const e of draft.shop){
  if(e.tags.CARDTYPE!=='MINION')continue;
  if(!current.visible(e,{zones:['PLAY']})||e.tags.CONTROLLER!==draft.botPlayerId||![e.tags.ATK,e.tags.HEALTH].every(integer))
   return boundary('post-refresh-current-offer-unobserved');
  if(require('../data/current-activity').read(e,'DORMANT').value===true)continue;
  shop.push(e);
 }
 if(!shop.length)return {status:'modeled',nextState:draft,events,unpriced,unknown:[]};
 let target,donor,sequence;
 if(r.kind==='current-turn-all'){
  const a=require('../data/current-script-slots').read(source,1).value,h=require('../data/current-script-slots').read(source,2).value;
  if(![a,h].every(integer))return boundary('post-refresh-current-turn-amount-unobserved');
  sequence=shop.map(e=>({targetZone:'SHOP',targetId:e.id,attack:a,health:h}));
 }
 try{
  require('./decision-budget').checkForecastBudget(forecastBudget,'refresh-shop.primary');
  const pick=pool=>require('./sdk-end-turn').pickProjected(pool,random,{probabilityKnown:false});
  if(!sequence){
   if(r.kind==='shield-six')target=pick(shop);
   else if(r.kind==='extreme-transfer'){
    target=pick(shop.filter(e=>e.tags.ATK===Math.min(...shop.map(e=>e.tags.ATK))));
    donor=pick(shop.filter(e=>e.tags.ATK===Math.max(...shop.map(e=>e.tags.ATK))));
   }else target=pick(shop.filter(e=>e.tags.HEALTH===Math.max(...shop.map(e=>e.tags.HEALTH))));
  }
 }catch(error){if(!error.sdkBoundary)throw error;return {status:'branch-required',choiceCount:error.choiceCount,probabilityKnown:false};}
 if((donor??(r.kind==='highest-health-double'?target:null))?.tags.DAMAGE>0)
  return boundary('post-refresh-wounded-health-transfer-or-multiply-unbound');
 const result=require('./sdk-end-turn').project(draft,source,{cards,projectedOrder:true,random,
  ...(sequence?{primaryStatSequence:sequence}:{primaryStats:{targetZone:'SHOP',targetId:target.id,mode:r.kind==='highest-health-double'?'add-then-double':'add',
   attack:r.kind==='shield-six'?6:donor?.tags.ATK??0,health:r.kind==='shield-six'?6:donor?.tags.HEALTH??0}}),
  ...(r.kind==='shield-six'?{primaryKeyword:{targetZone:'SHOP',targetId:target.id,keyword:'DIVINE_SHIELD',value:true}}:{})});
 if(result.status==='random-branch')return {status:'branch-required',choiceCount:result.choiceCount,probabilityKnown:result.probabilityKnown};
 if(result.status!=='modeled')return boundary(result.reason);
 events.push(...result.events.map(e=>({...e,trigger:'post-refresh-'+r.kind,actualGainConfirmed:false})));
 unpriced.push(...(result.unpriced||[]));
 if(sequence){
  const held=require('./hero-current-stats').temporaryStatMarks(draft),reason='current-turn-shop-buff-purchase-retention-unobserved';
  draft.flags={...draft.flags,temporaryStats:[...held,...sequence.filter(e=>e.attack||e.health).map(e=>({
   key:`refresh-current-turn:${source.id}:${e.targetId}:${held.length}`,id:e.targetId,cardId:shop.find(t=>t.id===e.targetId).cardId,
   zone:'shop',sourceCardId:source.cardId,attack:e.attack,health:e.health,duration:'until-next-turn',
   purchaseRetentionUnobserved:true,reason}))]};
  unpriced.push(reason);
 }
 return {status:'modeled',nextState:draft,events,unpriced,unknown:[],scope:'one-observed-post-refresh-primary'};
}
function distribution(snapshot,options={}){
 return require('./end-turn-cycle').forecastEndTurnDistribution(snapshot,{...options,maxBranches:options.maxBranches??96,
  cycleProjector:forecastCycle,triggerScope:'refresh-shop'});
}
return { RULES, supports, forecastCycle, distribution };
})();
module.exports={binding,buildCandidates,selectScout,validate,capture,verify,
 spellBinding,buildSpellCandidates,spellOpportunity,pendingBound,validateSpell,captureSpell,verifySpell,refreshShopGrowth};
