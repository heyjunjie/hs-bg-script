'use strict';
const _reqDataEffects = () => require('../data/effects');
const _reqHeroPowerSelection = () => require('./hero-power-selection');
const _reqScoutChoiceChain = () => require('./scout-choice-chain');
const _reqHeroResourcePlan = () => require('./hero-resource-plan');
const _reqTripleReward = () => require('./triple-reward');
const _reqPutricideConstruction = () => require('./putricide-construction');
const _reqLifeResourceEvents = () => require('../life-resource-events');
const _reqActivationSpellPayout = () => require('./activation-spell-payout');
const powerActivity=require('../data/current-hero-power');
// Shared source/cost/candidate/choice or generated-resource contracts.
// Card profiles bind identities; the existing selection policies choose offers.
const runtime=require('./spell-runtime-context'),current=require('../data/current-visible-state'),
 equal=require('node:util').isDeepStrictEqual,catalog=require('../data/card-catalog.json'),
 {captureChoiceOffer,ownedRecruitChoiceScope}=require('../bg-choice'),integer=n=>Number.isSafeInteger(n)&&n>=0,
 plain=t=>String(t??'').replace(/<[^>]*>|\s/g,''),id=e=>e?.id??e?.entityId;
const OPENING_HERO_POWER_ID='TB_BaconShop_HP_057';
const VANESSA_POWER='BG37_HERO_300p';
const {SEASON_15_BUILD,seasonCardData}=require('../data/season-card-data');
const {currentOfferFamily,convictionChoices,zergMutationResult}=require('../data/season15-hero-sources');
const seasonSlots=require('../data/current-script-slots');
const convictionSlots=source=>[1,2,3].map(slot=>seasonSlots.read(source,slot).value);
function seasonSpecialOffer(state,choice,entities){
 const parser=state.parser;
 if(parser?.clientBuild!==SEASON_15_BUILD||parser.gameType!=='GT_BATTLEGROUNDS')return null;
 const allowOpening=['BG22_HERO_201p','BG31_HERO_802p','BG24_HERO_100p'].includes(choice.source);
 const scope=ownedRecruitChoiceScope(state,choice,{allowOpening});
 if(!scope)return null;
 const source=state.entities.get(scope.sourceEntityId);
 if(source?.cardId!==scope.sourceCardId||source.tags?.CONTROLLER!==scope.playerId)return null;
 const family=currentOfferFamily(parser.clientBuild,'solo',scope.sourceCardId,entities.map(e=>e?.cardId));
 if(!family)return null;
 const mutates=family==='zerg-mutations';
 const observedSource=mutates?(state.currentEntity?.(source)??source):source;
 if(mutates&&!current.visible(observedSource))return null;
 const options=entities.map(e=>({entityId:id(e),cardId:e.cardId,
  alreadyOwned:e.tags?.CONTROLLER===scope.playerId&&['HAND','SECRET'].includes(e.tags.ZONE),
  ...(mutates?{resultCardId:zergMutationResult(scope.sourceCardId,e.cardId)}:{}),
  ...(family==='eliminated-warband-discovery'?{attachmentIds:state.enchantmentsOn(e.id).map(mark=>mark.entityId)}:{})}));
 const before=mutates?{zone:source.tags.ZONE,
  attack:current.currentTag(observedSource,'ATK')?observedSource.tags.ATK:null,
  health:current.currentTag(observedSource,'HEALTH')?observedSource.tags.HEALTH:null,
  enchantments:state.enchantmentsOn(source.id).map(row=>row.entityId)}
  :family==='conviction-upgrade'?convictionSlots(source):null;
 return {scope,family,options,before};
}
function seasonSpecialReceipt(state,choice,offer,outcome){
 const {scope,family,options,before}=offer,auth=choice.authoritativeResult,
  selected=_reqScoutChoiceChain().authoritativeIds(auth);
 const result={schema:'season15-hero-offer-receipt/v1',choiceId:scope.choiceId,
  sourceEntityId:scope.sourceEntityId,sourceCardId:scope.sourceCardId,family,
  status:'selection-unobserved',selectionConfirmed:false,actualGainConfirmed:false,actorConfidence:outcome?.actorConfidence??'unknown'};
 if(scope.gameId!==state.gameId||scope.turn!==state.turn||choice.offerConflict||choice.clientConflict||choice.resultConflict
  ||auth?.authoritative!==true||auth.id!==scope.choiceId||auth.sourceEntityId!==scope.sourceEntityId||selected.length!==1)return result;
 const selectedOption=options.find(row=>row.entityId===selected[0]);
 if(!selectedOption)return result;
 const {entityId:selectedEntityId,cardId:selectedCardId}=selectedOption;
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityId,selectedCardId});
 if(family==='conviction-upgrade'){
  const source=state.entities.get(scope.sourceEntityId);
  if(source?.cardId!==scope.sourceCardId||source.tags.CONTROLLER!==scope.playerId||source.tags.ZONE!=='PLAY'||!before.every(integer))return result;
  const [slot,amount]=convictionChoices[selectedCardId],after=convictionSlots(source);
  if(!after.every((value,index)=>value===before[index]+(index===slot-1?amount:0)))return result;
  return {...result,status:'power-upgrade-observed',actualGainConfirmed:true,slot,amount,before,after};
 }
 if(family==='zerg-mutations'){
  const raw=state.entities.get(scope.sourceEntityId),same=raw&&(state.currentEntity?.(raw)??raw);
  if(!same||same.cardId===scope.sourceCardId||same.cardId!==selectedOption.resultCardId
   ||same.tags.CONTROLLER!==scope.playerId||same.tags.ZONE!==before.zone)return result;
  const attachments=state.enchantmentsOn(same.id).map(row=>row.entityId);
  const statsRetained=[before.attack,before.health].every(Number.isFinite)
   &&['ATK','HEALTH'].every(key=>current.currentTag(same,key)&&Number.isFinite(same.tags[key]))
   ?before.attack===same.tags.ATK&&before.health===same.tags.HEALTH:null;
  const originalAttachmentsPresent=before.enchantments.every(entityId=>attachments.includes(entityId));
  const complete=statsRetained===true&&originalAttachmentsPresent;
  return {...result,status:complete?'mutation-observed':'mutation-retention-pending',actualGainConfirmed:complete,
   transformedEntityId:same.id,resultCardId:same.cardId,statsRetained,originalAttachmentsPresent};
 }
 const arrival=state.entities.get(selectedEntityId);
 if(family==='opening-quest-choice'){
  if(selectedOption.alreadyOwned||arrival?.cardId!==selectedCardId||arrival.tags.CONTROLLER!==scope.playerId
   ||arrival.tags.CARDTYPE!=='SPELL'||arrival.tags.QUEST!==1||arrival.tags.ZONE!=='SECRET')return result;
  const questRewardDbfId=current.currentTag(arrival,'QUEST_REWARD_DATABASE_ID')
   ? arrival.tags.QUEST_REWARD_DATABASE_ID??null : null;
  const reward=questRewardDbfId>0&&integer(questRewardDbfId)
   ?Object.values(seasonCardData(SEASON_15_BUILD).catalog.records).find(({identity,printed})=>
    identity.dbfId===questRewardDbfId&&printed.type==='BATTLEGROUND_QUEST_REWARD'&&printed.set==='BATTLEGROUNDS')
   :null;
  return {...result,status:'quest-adopted',actualGainConfirmed:true,questEntityId:arrival.id,
   questRewardDbfId,questRewardCardId:reward?.identity.cardId??null};
 }
 if(selectedOption.alreadyOwned||arrival?.cardId!==selectedCardId
  ||arrival.tags.CONTROLLER!==scope.playerId||arrival.tags.ZONE!=='HAND')return result;
 const payout={...result,status:'payout-observed',actualGainConfirmed:true,arrivalEntityId:arrival.id,arrivalZone:'HAND'};
 if(family==='opening-protoss-choice'||scope.sourceCardId==='BG22_HERO_201p'){
  const handLock=require('../data/enchantment-state-rules').observedHandLock(arrival,state.enchantmentsOn(arrival.id),scope.playerId);
  payout.handLock=handLock?.sourceCardId===scope.sourceCardId?handLock:null;
  payout.playability='requires-current-legal-play';
 }
 if(family==='eliminated-warband-discovery'){
  const attached=new Set(state.enchantmentsOn(arrival.id).map(mark=>mark.entityId));
  payout.knownOfferedAttachmentsRetained=selectedOption.attachmentIds.length
   ?selectedOption.attachmentIds.every(entityId=>attached.has(entityId)):null;
 }
 return payout;
}
function rankZergMutation(choices,ctx,brain,state,boundOffer=null){
 const choice=state.pendingChoice;
 if(!choice||!/^BG31_HERO_811t/.test(choice.source))return null;
 const offer=boundOffer??seasonSpecialOffer(state,choice,choices);
 if(offer?.family!=='zerg-mutations'||![offer.before.attack,offer.before.health].every(Number.isFinite))return null;
 const {sourceEntityId,sourceCardId}=offer.scope,fields=offer.before.zone==='HAND'?ctx.hand:ctx.board;
 const source=fields.find(unit=>unit.id===sourceEntityId&&unit.cardId===sourceCardId);
 if(!source)return null;
 const records=seasonCardData(SEASON_15_BUILD).catalog.records;
 const {attachedPermanentKeyword}=require('./hero-current-stats');
 const old=records[sourceCardId].printed, candidates=offer.options.map((row,index)=>{
  const form=records[row.resultCardId].printed, tags={...source.tags,
   ATK:offer.before.attack,HEALTH:offer.before.health,TECH_LEVEL:form.tier,CARDTEXT:form.text};
  for(const keyword of new Set([...old.keywords,...form.keywords]))
   tags[keyword]=Number(form.keywords.includes(keyword)||attachedPermanentKeyword(source,keyword));
  const projected={...source,cardId:row.resultCardId,tags,live:undefined};
  const field=fields.map(unit=>unit===source?projected:unit);
  const board=offer.before.zone==='PLAY'?field:ctx.board,hand=offer.before.zone==='HAND'?field:ctx.hand;
  const score=brain.boardPlanDetail(board,{...ctx,board,hand}).total;
  return {index,cardId:row.cardId,resultCardId:row.resultCardId,score,sourceEntityId,
   retainedStats:[tags.ATK,tags.HEALTH],actualGainConfirmed:false};
 });
 if(candidates.some(row=>!Number.isFinite(row.score)))return null;
 const best=candidates.reduce((a,b)=>b.score>a.score?b:a);
 return {index:best.index,candidates,reason:'以同一随从保留的身材与附魔比较当前异虫变体'};
}
function isHeroPowerDiscoverySpell(cardId){
 return _reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[cardId]?.kind==='discover-hero-power';
}
function intrinsicGoldenMinion(cardId){
 const f=catalog.records[cardId];
 return f?.printed?.type==='MINION'&&f.identity?.normalDbfId===null
  &&f.printed.rawTags?.ONLY_GOLD_IN_GUIDE===1&&f.printed.rawTags?.PREMIUM===1;
}
const KINDS=Object.freeze({
 'construct-undead':'construct',
 'guess-opponent-minion':'opponent-guess',
 'choose-combat-invocation':'invocation','choose-flight-route':'flight','choose-battlegrounds-secret':'secret',
 'discover-current-tier-minion':'minion','discover-buddy':'minion','discover-magnetic-mech':'minion',
 'discover-dragon':'minion','discover-opponent-original':'minion','discover-last-combat-death':'minion',
 'discover-current-tribe-minion':'minion',
 'remove-for-lower-tier-discover':'minion','discover-higher-tier-shop-replacement':'shop',
 'destroy-undead-for-undead':'arrival',
 'generate-blood-gems':'arrival','generate-pirate':'arrival','generate-random-tavern-spell':'arrival','generate-coupled-random-minions':'arrival','generate-lantern-light':'arrival',
});
const ARRIVAL_RULES=Object.freeze({
 'generate-lantern-light':{type:'SPELL',cardId:'BG28_885'},
 'destroy-undead-for-undead':{type:'MINION',race:'UNDEAD'},'generate-pirate':{type:'MINION',race:'PIRATE'},
 'generate-coupled-random-minions':{type:'MINION',coupled:true},'generate-blood-gems':{type:'SPELL',cardId:'BG20_GEM'},
 'generate-random-tavern-spell':{type:'SPELL',tavern:true},
});
function heroSpellRule(kind){
 const rule=ARRIVAL_RULES[kind];
 return rule?.type==='SPELL'&&(rule.cardId||rule.tavern)?rule:null;
}
function heroMinionRule(kind){
 const rule=ARRIVAL_RULES[kind];
 return rule?.type==='MINION'&&!TARGET_RULES[kind]?rule:null;
}
const TARGET_RULES=Object.freeze({
 'remove-for-lower-tier-discover':{row:'board',policy:'friendly-remove-for-discover',type:'friendly-minion'},
 'discover-higher-tier-shop-replacement':{row:'shop',policy:'current-shop-discover-replacement',type:'tavern-minion'},
 'destroy-undead-for-undead':{row:'board',policy:'friendly-undead-sacrifice',type:'friendly-undead',race:'UNDEAD'},
});
const services=new WeakMap();
// This is input intent, never observed state or input-actor attribution.
const targetIntents=new WeakMap(),intentKey=(state,source)=>JSON.stringify([state.gameId,state.turn,source]);
const flightIntentKey=(state,source)=>'passive-flight:'+intentKey(state,source);
function pruneFlightIntents(state){
 for(const [key,intent]of targetIntents.get(state)||[])if(intent.passiveFlightReward
  &&(intent.context.gameId!==state.gameId||intent.context.turn!==state.turn))targetIntents.get(state).delete(key);
}
function service(cardFor){if(!services.has(cardFor))services.set(cardFor,{getCard:cardFor});return services.get(cardFor);}
function definition(cardId,c,clientBuild=c?.clientBuild){const f=(seasonCardData(clientBuild)?.catalog.records??catalog.records)[cardId];return !!f&&c?.id===cardId&&c.dbfId===f.identity.dbfId
 &&c.set==='Battlegrounds'&&c.type==='Hero_power'&&plain(c.text)===plain(f.printed.templateText??f.printed.text);}
function specFor(cardId,cards,clientBuild){
 if(cardId===VANESSA_POWER&&clientBuild===SEASON_15_BUILD)return {
  cardId,kind:'discover-current-tier-minion',policy:'minion',pendingCount:1,seasonTier:true,
  profile:{targetType:'none',resources:{gold:2}},
 };
 const c=cards?.getCard?.(cardId,false);if(!definition(cardId,c,clientBuild??c?.clientBuild))return null;
 const facts=cards.resolveCardFacts?.(cardId);if(['conflict','unknown'].includes(facts?.status))return null;
 // The IR compiler consumes this same profile, so do not recursively attach
 // that compiler's output while asking only for the registered mechanism.
 const profile=_reqDataEffects().registeredEffectProfile(cardId,cards),kind=profile?.effect?.kind,policy=KINDS[kind];
 const targetRule=TARGET_RULES[kind];
 if(!policy||profile.executionReady===false||!(targetRule?profile.targetType===targetRule.type
  &&profile.targetPolicy===targetRule.policy:['none','secret-choice'].includes(profile.targetType)))return null;
 return {cardId,kind,policy,profile,targetRule,arrivalRule:ARRIVAL_RULES[kind],
  ...(clientBuild===SEASON_15_BUILD&&kind==='discover-buddy'?{seasonBuddy:true}:{}),pendingCount:policy==='arrival'
   ?_reqHeroResourcePlan().generatedResourcePolicy(kind).count:['minion','construct'].includes(policy)?1:0,
  choiceIds:policy==='invocation'?require('./invocation-choice').IDS
   :policy==='flight'?[1,2,3].map(n=>'BG20_HERO_283p_t'+n):null};
}
function specForFacts(facts){
 if(facts?.printed?.type!=='HERO_POWER'||!facts.identity?.cardId)return null;
 const id=facts.identity.cardId,record={...facts,provenance:facts.provenance||{}},
  c=require('../data/card-record').toSdkCard({id,dbfId:facts.identity.dbfId,type:facts.printed.type,set:facts.printed.set,
   mechanics:facts.printed.mechanics},{records:{[id]:record}});
 return specFor(id,{getCard:cardId=>cardId===id?c:null,resolveCardFacts:()=>facts});
}
function policyValue(spec,ctx,cardFor,target){
 if(spec.policy==='arrival')return _reqHeroResourcePlan().generatedResourcePolicy(spec.kind).value;
 if(spec.policy==='construct')return _reqHeroResourcePlan().generatedResourcePolicy('generate-pirate').value;
 if(spec.policy==='opponent-guess')return require('./holmes-guess').value();
 if(spec.policy==='flight')return .45;
 if(spec.policy==='secret')return .55;
 if(spec.policy==='minion')return _reqHeroResourcePlan().discoverPrior(spec.kind,ctx.tier);
 if(spec.policy==='shop')return .4*_reqHeroResourcePlan().discoverPrior('discover-current-tier-minion',target.tier+1);
 const cards=service(cardFor),evalCtx={playerId:ctx.playerId,turn:ctx.turn,
  round:ctx.round??(Number.isInteger(ctx.turn)?Math.ceil(ctx.turn/2):undefined),tier:ctx.tier,
  board:ctx.board,heroPowers:ctx.heroPowers,cards},
  api=require('./invocation-choice'),p=api.rankInvocationChoices(api.IDS.map(cardId=>({cardId})),evalCtx,
   {card:cardFor,cards},null,{makeScorer:()=>null});
 return p?Math.min(.8,Math.max(0,...p.candidates.map(e=>e.score))):null;
}
function targetFor(ctx,spec,targetId,cardFor){
 const row=spec.targetRule?.row;if(!row)return targetId==null?null:false;
 const e=(ctx[row]||[]).find(e=>id(e)===targetId),t=e?.tags||{},owner=row==='board'?ctx.playerId:ctx.botPlayerId,
  records=seasonCardData(ctx.clientBuild??ctx.game?.clientBuild)?.catalog.records??catalog.records,
  c=e&&cardFor(e.cardId),f=e&&records[e.cardId];
 if(!e||!current.visible(e,{types:['MINION'],zones:['PLAY']})||t.CONTROLLER!==owner||!integer(t.ATK)
  ||!integer(t.HEALTH)||t.HEALTH<=0||!integer(t.ZONE_POSITION)||t.ZONE_POSITION<1
  ||!integer(t.TECH_LEVEL)||t.TECH_LEVEL<1||t.TECH_LEVEL>7||c?.dbfId!==f?.identity.dbfId
  ||c.type!=='Minion'||c.set!=='Battlegrounds'||row==='shop'&&t.TECH_LEVEL>=7)return null;
 if(spec.targetRule.race){
  const effective=require('../data/current-effective-races').read(e,ctx,cardFor);
  if(!effective?.races.some(r=>r===spec.targetRule.race||r==='ALL'))return null;
 }
 return {entityId:id(e),cardId:e.cardId,row,controller:owner,position:t.ZONE_POSITION,tier:t.TECH_LEVEL,
  attack:t.ATK,health:t.HEALTH};
}
function currentCost(source,spec){
 const tags=source?.tags;
 if(Object.hasOwn(tags??{},'COST'))return current.currentTag(source,'COST')?tags.COST:null;
 // The closed client packets for Holmes, Prestidigitation and invocations omit fixed zero.
 const omittedZero=spec?.policy==='opponent-guess'||['secret','invocation'].includes(spec?.policy)&&spec.profile.resources.gold===0;
 return omittedZero&&!source?.tagSources?.COST
  &&current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})?0:null;
}
function inspect(ctx,source,cardFor,{allowUsed=false,cards=service(cardFor),brain=null,state=null,targetId=null,openedChestRow=null}={}){
 const clientBuild=ctx.clientBuild??state?.parser?.clientBuild;
 const spec=specFor(source?.cardId,cards,clientBuild),
  actor=(ctx.heroPowers||[]).find(e=>id(e)===id(source)&&e.cardId===source?.cardId),t=source?.tags||{},cost=currentCost(source,spec),
  previousExpeditionText=clientBuild===260747&&source?.cardId==='BG22_HERO_007p2'
   &&source.tagSources?.CARDTEXT?.cardId==='BG22_HERO_007p',
  projectedTier=ctx.flags?.vanessaDiscoverTier,
  discoverTier=spec?.seasonTier?(projectedTier?.sourceEntityId===id(source)
    ?projectedTier.tier:seasonSlots.read(source,1).value):null;
 if(!spec||!actor||!runtime.stamp(ctx)||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})
  ||t.CONTROLLER!==ctx.playerId||!integer(cost)||!integer(ctx.gold)
  ||spec.seasonTier&&(!definition(source.cardId,cardFor(source.cardId),clientBuild)
    ||!integer(discoverTier)||discoverTier<1||discoverTier>7)
  ||!allowUsed&&(actor.used===true||ctx.gold<cost||powerActivity.disabled(source)===true
   ||require('../data/live-card-state').projectCardState(source).current.keywords.EXHAUSTED!==false)
  ||t.CARDTEXT!=null&&!previousExpeditionText&&!spec.seasonTier&&!(spec.policy==='construct'
    ?_reqPutricideConstruction().sourceParameters(source,cardFor)
    :source.cardId==='BG36_HERO_002p'
    ?require('./wandering-spell-link').liveRuleBound(source,cardFor(source.cardId))
    :plain(t.CARDTEXT)===plain(cardFor(source.cardId).text)))return null;
 const construction=spec.policy==='construct'?_reqPutricideConstruction().sourceParameters(source,cardFor):null;
 if(spec.policy==='construct'&&(!construction||construction.remainingCreations===0))return null;
 const target=spec.targetRule&&targetFor(ctx,spec,targetId,cardFor),
  quantity=spec.policy==='arrival'?_reqHeroResourcePlan().generatedResourceQuantity(spec.kind,ctx,cardFor):null;
 if(spec.policy==='arrival'&&!quantity)return null;
 const handCount=ctx.hand.length+(openedChestRow?1:0),requestedCount=quantity?.requestedCount??spec.pendingCount,
  pendingCount=spec.policy==='arrival'&&integer(ctx.handMax)?Math.min(requestedCount,Math.max(0,ctx.handMax-handCount)):requestedCount;
 const nativeDestroy=spec.kind==='destroy-undead-for-undead',
  zeroArrivalUse=spec.policy==='arrival'&&!spec.targetRule&&spec.arrivalRule?.type==='SPELL'
  &&pendingCount===0&&integer(ctx.handMax)&&ctx.handMax>0&&handCount===ctx.handMax&&cost>0;
 if(spec.targetRule&&!target||!spec.targetRule&&targetId!=null
  ||spec.policy==='opponent-guess'&&(!integer(ctx.handMax)||handCount>=ctx.handMax)
  ||spec.pendingCount>0&&(!integer(ctx.handMax)||pendingCount<1&&!zeroArrivalUse&&!nativeDestroy||handCount+pendingCount>ctx.handMax))return null;
 if(!allowUsed&&!spec.seasonTier&&!['invocation','arrival','construct','opponent-guess'].includes(spec.policy)&&!spec.targetRule){
  const policyBrain=brain||{cards,card:cardFor,experiment:{}},policyCtx={...ctx,round:ctx.round??Math.ceil(ctx.turn/2)},
   target=require('./targets').chooseTarget({cardId:source.cardId,sourceEntity:source,targets:[],ctx:policyCtx,brain:policyBrain});
  if(!target.supported)return null;
  const assessment=require('./hero-power-opportunity').assessHeroPowerOpportunity({cardId:source.cardId,profile:spec.profile,
   sourceEntity:source,target:null,ctx:policyCtx,brain:policyBrain,cost,state,scope:'current-action'});
  if(!assessment.applicable)return null;
 }
 // Facts/receipt binding must not depend on how much input time remains.
 // The terminal resource owner reprices current use after the real prefix.
 const generation=spec.policy==='arrival'?_reqHeroResourcePlan().generatedResourceValue(spec.kind,{...ctx,cards},pendingCount,{contract:true}):null,
  value=generation?.value??policyValue(spec,spec.seasonTier?{...ctx,tier:discoverTier}:ctx,cardFor,target),
  resource=heroSpellRule(spec.kind)||heroMinionRule(spec.kind);
 if(!Number.isFinite(value)||value<0)return null;
 const carriers=runtime.roster({...ctx,shop:spec.targetRule?ctx.shop:[]}),
  handBefore=resource?ctx.hand.map(_reqActivationSpellPayout().handRow):null;
 if(resource&&openedChestRow)handBefore.push(openedChestRow);
 return {schema:'current-hero-choice/v1',context:runtime.stamp(ctx),sourceEntityId:id(source),sourceCardId:source.cardId,
  owner:ctx.playerId,cost,kind:spec.kind,policy:spec.policy,value,pendingCount,...(construction||{}),
  ...(spec.seasonTier?{discoverTier}:{}),
  ...(generation?{generation,requestedCount,burnedCount:requestedCount-pendingCount}:{}),
  ...(quantity?.bloodGemCopies?{bloodGemCopies:quantity.bloodGemCopies}:{}),
  ...(resource?{generationSourceEntityId:id(source),
   handBefore:handBefore.sort((a,b)=>a.id-b.id)}:{}),
  ...(zeroArrivalUse?{zeroArrivalUse:true}:{}),
  tier:ctx.tier,handCount,handMax:ctx.handMax,heroCardId:ctx.heroCardId??null,
  carriers:resource?carriers.map(({attack,health,...carrier})=>carrier):carriers,
  ...(target?{target}:{}),
  scope:'source-bound choice opportunity; no offered identity, scheduled outcome, hand card or combat stats invented'};
}
function buildCandidates({brain,ctx,state,action,durationMs=1800,forecastOnly=false}){
 const cardId=action.cardId||state.entities.get(action.entityId)?.cardId,spec=specFor(cardId,brain.cards,state.parser?.clientBuild);
 if(action.kind!=='heroPower'||!spec||state.pendingChoice)return [];
 if(spec.targetRule&&action.target==null)return (action.targets||[]).flatMap(target=>buildCandidates({brain,ctx,state,
  action:{...action,target},durationMs}));
 if(spec.targetRule?!(action.targets||[]).includes(action.target):action.target!=null&&action.target!==0||(action.targets||[]).length)return [];
 let preview=ctx,requiresHandSlot=false;
 if(forecastOnly){
  const option=state.parser?.options?.list?.find(o=>o.index===action.optionIndex&&o.entityId===action.entityId&&o.cardId===cardId),
   source=(ctx.heroPowers||[]).find(e=>id(e)===action.entityId&&e.cardId===cardId),cost=currentCost(source,spec),
   handBlocked=ctx.hand.length===ctx.handMax;
  if(!option||option.type!=='POWER'||(option.targets||[]).length||(option.subOptions||[]).length
   ||!['REQ_HAND_NOT_FULL','REQ_ENOUGH_MANA','REQ_NOT_ENOUGH_MANA'].includes(option.error)
   ||!integer(cost)||!integer(ctx.gold)||!integer(ctx.handMax)
   ||(option.error==='REQ_HAND_NOT_FULL'?!handBlocked:ctx.gold>=cost))return [];
  requiresHandSlot=option.error==='REQ_HAND_NOT_FULL';
  // These rows only compile an observed blocked option. Every actual node
  // rebinds through inspectNode with its own real money and hand capacity.
  preview={...ctx,hand:handBlocked?ctx.hand.slice(1):ctx.hand,gold:Math.max(ctx.gold,cost)};
 }
 const inspectNode=node=>requiresHandSlot&&node.hand.length>=node.handMax?null
  :inspect(node,(node.heroPowers||[]).find(e=>id(e)===action.entityId),cid=>brain.card(cid),{cards:brain.cards,brain,state,targetId:action.target??null}),
  initial=inspectNode(preview);if(!initial||initial.value<=0&&!initial.zeroArrivalUse&&initial.kind!=='destroy-undead-for-undead')return [];
 const bind=node=>{const e=inspectNode(node);return e?{...action,cardId,target:e.target?.entityId??null,heroChoiceExpected:e,
  reason:e.policy==='opponent-guess'?'打开特邀侦探的两个线索，猜中后按实际到账的酒馆币重算'
   :e.policy==='construct'?'按当前费用开始构造亡灵，逐次选择真实组件；作品到账后重算'
   :e.policy==='arrival'?(e.target?'消灭当前亡灵，等待奖励实际入手后重算；不计售出金币'
    :`发动技能获取资源（本次可入手${e.pendingCount}张），按真实到账结果重算`)
   :e.policy==='shop'?'替换当前酒馆目标，按实际发现比较；新牌仍需购买'
   :e.target?'移除当前友方目标，按实际发现选择并等待入手；移除不计售出金币'
    :e.discoverTier?`发现当前第${e.discoverTier}级随从，按实际选项选择并等待入手`
    :'发动当前英雄技能，从实际出现的选项选择；奖励或战斗效果到账后重算'}:null;};
 const candidate={action:bind(preview),cost:initial.cost,utility:0,
  durationMs:initial.policy==='secret'?Math.max(5000,durationMs):durationMs,terminal:true,
  ...(forecastOnly?{forecastOnly:true}:{}),
  ...(initial.kind==='destroy-undead-for-undead'?{heroDestroyNative:true}:initial.target?.row==='board'?{removeBoard:initial.target.entityId}:{}),
  modelBoundary:'actual-source-bound-hero-choice-requires-observation',growthRouteIds:['current-hero-choice-opportunity'],
  actionForState:bind,validate:node=>!!inspectNode(node)&&!node.flags?.activated?.[action.entityId],
  apply:(draft,node)=>{if(!inspectNode(node))return false;
   if(initial.target&&initial.kind!=='destroy-undead-for-undead')draft[initial.target.row]=draft[initial.target.row].filter(e=>id(e)!==initial.target.entityId);
   draft.heroPowers=draft.heroPowers.map(p=>id(p)!==action.entityId?p:{...p,used:true,tags:{...p.tags,EXHAUSTED:1}});
   draft.flags={...draft.flags,activated:{...draft.flags?.activated,[action.entityId]:true}};return true;}};
 if(cardId==='TB_BaconShop_HP_072'){
  candidate.costForState=node=>inspectNode(node)?.cost??null;
  candidate.candidateForState=node=>{
   const action=bind(node);return action?{...candidate,action,cost:action.heroChoiceExpected.cost,
    candidateForState:undefined,costForState:undefined}:null;
  };
 }
 return [candidate];
}
function transitionDestroyed(node,candidate,options,applyCandidateTransition){
 const action=candidate.actionForState?candidate.actionForState(node):candidate.action,x=action?.heroChoiceExpected;
 if(x?.kind!=='destroy-undead-for-undead')return {status:'illegal',reasons:['hero-destroy-current-binding-unavailable']};
 const bound={...candidate,action,cost:x.cost,actionForState:undefined,_heroDestroyNativeApplied:true},
  base=applyCandidateTransition(node,{...bound,terminal:false,modelBoundary:undefined},options);
 if(!base.nextState||!['known','observation_boundary'].includes(base.status))return base;
 const outcomes=[],projections=[],unpriced=[];
 for(const state of base.admissibleOutcomes?.outcomes??[base.nextState]){
  const enumeration=require('./sdk-end-turn').enumerate(state,x.target.entityId,
   {cards:options.cards,forecastBudget:options.forecastBudget,projectedOrder:true,primaryRecruitDeath:{targetId:x.target.entityId}});
  if(enumeration.status!=='enumerated')return {status:'unsupported',reasons:[enumeration.reason??'hero-destroy-native-death-unobserved']};
  for(const world of enumeration.worlds){
   const projected=world.result,draft={...structuredClone(state),...world.draft};
   require('./tavern-spell-primary').projectQualityChange(draft,projected.nativeGlobalGrowth?.delta??{},cid=>options.cards.getCard(cid,false));
   const unknown=projected.unpriced||[];unpriced.push(...unknown);
   draft.flags={...draft.flags,heroDestroySettlements:{...draft.flags?.heroDestroySettlements,
    [x.sourceEntityId]:{expected:x,handCountAfterDeath:draft.hand.length,handMax:draft.handMax,capacityKnown:unknown.length===0,unpriced:unknown}},
    ...(unknown.length?{heroDestroyObservationRequired:true}:{})};
   draft.transitionEvents=[...(state.transitionEvents||[]),...(world.events||[]).map(row=>({...row,
    sourceId:String(x.sourceEntityId),targetId:String(row.targetId??x.target.entityId),effectId:'hero-destroy-undead-recruit-death',
    phase:'recruit',uncertainty:enumeration.worlds.length>1?'admissible-not-probabilistic':'deterministic',actualGainConfirmed:false}))];
   _reqHeroResourcePlan().projectConditionedOpportunity(node,draft,bound,options.cards);
   outcomes.push(draft);projections.push({implementation:projected.implementation,choices:world.choices,
    unpriced:unknown,actualGainConfirmed:false});
  }
 }
 const nextState=outcomes[0];
 return {...base,status:'observation_boundary',nextState,events:nextState.transitionEvents,
  reasons:[...(base.reasons||[]),'hero-destroy-random-undead-reward-unobserved',...new Set(unpriced)],
  heroDestroyProjection:{sourceEntityId:x.sourceEntityId,targetEntityId:x.target.entityId,outcomes:projections,
   nativeCallbackStatus:unpriced.length?'unpriced':'modeled',actualGainConfirmed:false,executionAuthority:false},
  admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
   expectedCount:outcomes.length,outcomes,source:{scope:'hero-destroy-native-recruit-death',entityId:x.sourceEntityId,
    targetEntityId:x.target.entityId,...(base.admissibleOutcomes?.source?{priorSource:base.admissibleOutcomes.source}:{})}}};
}
function entry(x){return {...x.context,kind:'hero-choice-open-option',sourceEntityId:x.sourceEntityId,sourceCardId:x.sourceCardId,
 expected:x,value:x.value,pendingCount:x.pendingCount,currentGoldGain:0,
 basis:'existing shared choice-family opportunity; resource cost owned by terminal ledger',
  conditions:x.policy==='arrival'?[...(x.target?['observe-target-destruction']:[]),'observe-source-created-owned-resource','observe-actual-arrival-and-callbacks']
   :['observe-source-bound-actual-offer','observe-authoritative-selection','observe-actual-payout-or-scheduled-effect']};}
function paymentEntry(e,paymentJoin,allocation){
 const pendingCount=allocation.primaryArrivals.reduce((n,source)=>n+source.count,0),
  policy=_reqHeroResourcePlan().generatedResourcePolicy(e.expected.kind);
 return {...e,paymentJoin,paymentAllocation:allocation,pendingCount,value:policy.value*pendingCount/policy.count};
}
const destroyCapacityModel = (() => {
 const equal=require('node:util').isDeepStrictEqual,runtime=require('./spell-runtime-context');
 function project(expected,after,cards){
  const settlement=after?.flags?.heroDestroySettlements?.[expected.sourceEntityId];
  if(expected.kind!=='destroy-undead-for-undead'||!settlement||!equal(settlement.expected,expected))return null;
  const api=_reqHeroResourcePlan(),requested=api.generatedResourcePolicy(expected.kind).count,
   known=settlement.capacityKnown===true,
   count=known?Math.min(requested,Math.max(0,after.handMax-after.hand.length)):0,
   generation=api.generatedResourceValue(expected.kind,{...after,cards},count,{contract:true});
  return {value:generation.value,pendingCount:count,destroyCapacity:{
   capacityKnown:known,conditionalCount:known?count:null,requestedCount:requested,
   burnedCount:known?requested-count:null,
   handCountAfterDeath:settlement.handCountAfterDeath,handMax:settlement.handMax,
   hand:after.hand.map(e=>({entityId:e.id??e.entityId,cardId:e.cardId,cardType:e.tags.CARDTYPE,
    controller:e.tags.CONTROLLER,zone:e.tags.ZONE})),carriers:runtime.roster(after),
   tier:after.tier,heroCardId:after.heroCardId??null,unpriced:[...(settlement.unpriced||[])],
   scope:known?'post-death conditional reward capacity; no received reward identity'
    :'post-death reward capacity unknown; no priced or received reward'}};
 }
 function bound(ctx,e,cards){
  const x=e.expected,p=(ctx.heroPowers||[]).find(p=>(p.id??p.entityId)===e.sourceEntityId),
   projected=x&&project(x,ctx,cards);
  return !!projected&&x.schema==='current-hero-choice/v1'&&p?.used===true
   &&p.cardId===x.sourceCardId&&(p.id??p.entityId)===x.sourceEntityId
   &&p.tags.CONTROLLER===x.owner&&p.tags.COST===x.cost&&p.tags.ZONE==='PLAY'&&p.tags.CARDTYPE==='HERO_POWER'
   &&equal(runtime.stamp(ctx),x.context)&&!ctx.board.some(row=>(row.id??row.entityId)===x.target.entityId)
   &&equal(projected.destroyCapacity,e.destroyCapacity)&&projected.value===e.value&&projected.pendingCount===e.pendingCount;
 }
 return {project,bound};
})();

function pendingEntry(before,candidate,cards,{after=null}={}){
 const a=candidate.action;if(!candidate.terminal||!a.heroChoiceExpected)return null;
 const x=inspect(before,(before.heroPowers||[]).find(p=>id(p)===a.entityId),cid=>cards.getCard(cid,false),{cards,targetId:a.target??null});
 if(!x||!equal(x,a.heroChoiceExpected))return null;
 if(x.kind==='destroy-undead-for-undead'){
  const projected=destroyCapacityModel.project(x,after,cards);
  return projected?{...entry(x),...projected}:null;
 }
 return entry(x);
}
function pendingBound(ctx,e,cards){
 const p=(ctx.heroPowers||[]).find(p=>id(p)===e.sourceEntityId),x=e.expected;
 if(x?.kind==='destroy-undead-for-undead')return destroyCapacityModel.bound(ctx,e,cards);
 if(x?.target){
  const spec=specFor(p?.cardId,cards),target=x.target;
  return x.schema==='current-hero-choice/v1'&&spec?.targetRule?.row===target.row&&p?.used===true
   &&spec.kind===x.kind&&spec.policy===x.policy&&spec.pendingCount===x.pendingCount
   &&id(p)===x.sourceEntityId&&p.cardId===x.sourceCardId&&p.tags.CONTROLLER===x.owner&&p.tags.COST===x.cost
   &&p.tags.ZONE==='PLAY'&&p.tags.CARDTYPE==='HERO_POWER'
   &&equal(runtime.stamp(ctx),x.context)&&ctx.hand.length===x.handCount&&ctx.tier===x.tier
   &&ctx.handMax===x.handMax&&(ctx.heroCardId??null)===x.heroCardId
   &&!(ctx[target.row]||[]).some(e=>id(e)===target.entityId)
   &&equal(runtime.roster(ctx),x.carriers.filter(e=>e.entityId!==target.entityId))
   &&equal(entry(x),Object.fromEntries(Object.keys(entry(x)).map(k=>[k,e[k]])));
 }
 const payment=['hero-spell','hero-minion'].includes(e.paymentJoin?.primarySource?.kind)&&equal(e.paymentJoin.primarySource.expected,x)
  &&e.paymentJoin.allocations?.some(a=>equal(a,e.paymentAllocation))?paymentEntry(entry(x),e.paymentJoin,e.paymentAllocation):null;
 const openedId=payment?e.paymentJoin.sdkOpenedChestId:null,payout=ctx.flags?.chestPayoutObservationRequired?.expected;
 const openedChestRow=openedId!=null&&payout?.oldOpened===true&&payout.chestBefore?.entityId===openedId
  &&equal(payout.paymentJoin,e.paymentJoin)&&!ctx.hand.some(row=>id(row)===openedId)
  ?x.handBefore.find(row=>row.id===openedId&&row.cardId===require('./spend-chest').CHEST):null;
 if(openedId!=null&&!openedChestRow)return false;
 const after=p&&inspect(ctx,p,cid=>cards.getCard(cid,false),{allowUsed:true,cards,openedChestRow});
 const bound=payment??entry(x);
 return x?.schema==='current-hero-choice/v1'&&p?.used===true&&!!after&&equal(after,x)
  &&equal(bound,Object.fromEntries(Object.keys(bound).map(k=>[k,e[k]])));
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),source=ctx?.heroPowers.find(e=>id(e)===action.entityId),
  x=ctx&&inspect(ctx,source,cardFor,{targetId:action.target??null});
 return action.kind==='heroPower'&&(x?.target?x.target.entityId===action.target:action.target==null&&!action.targets?.length)&&!state.pendingChoice
  &&!!x&&action.cardId===x.sourceCardId&&equal(x,action.heroChoiceExpected);
}
function accepts(spec,e,cardFor,discoverTier){
 if(spec.policy==='opponent-guess')return require('./holmes-guess').option(e.cardId,cardFor);
 if(spec.choiceIds)return spec.choiceIds.includes(e.cardId)&&definition(e.cardId,cardFor(e.cardId));
 if(spec.seasonTier){
  const printed=seasonCardData(SEASON_15_BUILD).catalog.records[e.cardId]?.printed;
  return printed?.type==='MINION'&&printed.tier===discoverTier;
 }
 if(spec.seasonBuddy)return currentOfferFamily(SEASON_15_BUILD,'solo',spec.cardId,[e.cardId])==='buddies';
 const c=cardFor(e.cardId),f=(seasonCardData(c?.clientBuild)?.catalog.records??catalog.records)[e.cardId];
 if(!c||c.dbfId!==f?.identity.dbfId)return false;
 const race=spec.kind==='discover-current-tribe-minion'&&spec.profile.effect.race;
 if(race&&c.clientBuild===SEASON_15_BUILD){
  const races=f.printed.races;
  if(!races.includes('ALL')&&!races.includes(race==='MECH'?'MECHANICAL':race))return false;
 }
 return ['minion','shop','construct'].includes(spec.policy)?c.type==='Minion'&&c.set==='Battlegrounds'
  :spec.policy==='secret'&&['Spell','Battleground_spell'].includes(c.type)
   &&require('./secret-power').isSecretChoice([{cardId:e.cardId}]);
}
function spellDefinitionBound(cardId,cardFor){
 const card=cardFor(cardId),f=(seasonCardData(card?.clientBuild)?.catalog.records??catalog.records)[cardId];
 if(cardId==='BG20_GEM')return require('../data/blood-gem-family').definitionBound(card);
 return !!f&&card?.id===cardId&&card.dbfId===f.identity.dbfId&&card.set==='Battlegrounds'
  &&['Spell','Battleground_spell'].includes(card.type)&&card.text===(f.printed.templateText??f.printed.text);
}
function randomTavernEligible(e,cardFor){
 return e.tags.BACON_BOUNTY!==1&&cardFor(e.cardId)?.tags?.BACON_BOUNTY!==1
  &&spellDefinitionBound(e.cardId,cardFor)&&require('./spell-trigger-source').spellTriggerSource(e,cardFor)==='tavern';
}
function heroSpellMatches(kind,row,entity){
 const rule=heroSpellRule(kind);
 return !!rule&&(rule.tavern?entity?.cardId===row.cardId&&entity.heroSpellEligible===true:row.cardId===rule.cardId)
  &&(row.cardType==='SPELL'||row.cardId!=='BG20_GEM'&&row.cardType==='BATTLEGROUND_SPELL');
}
function capture(state,action,cardFor){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),
  cards=service(cardFor),spec=specFor(action.cardId,cards,state.parser?.clientBuild),
  histories=[...(state.choiceHistory?.values()||[])].filter(c=>c.sourceEntityId===action.entityId&&c.source===action.cardId
   &&c.gameId===state.gameId&&c.turn===state.turn),views=histories.map(c=>captureChoiceOffer(state,cardFor,c)),pending=captureChoiceOffer(state,cardFor);
 if(pending&&!views.some(c=>c.id===pending.id))views.push(pending);
 const validBefore=validateAction(state,action,cardFor);
 if(validBefore&&spec?.policy==='construct')_reqPutricideConstruction().captureStart(state,action);
 if(validBefore&&(action.heroChoiceExpected?.target||spec?.policy==='minion')){
  if(!targetIntents.has(state))targetIntents.set(state,new Map());
  pruneFlightIntents(state);
  const intents=targetIntents.get(state);for(const [k,v]of intents)if(!v.passiveFlightReward&&!equal(v.context,runtime.observedStamp(state)))intents.delete(k);
  const choice=structuredClone(action.heroChoiceExpected);
  if(spec.policy==='minion')choice.beforeAcquisition=_reqTripleReward().captureSelectedAcquisition(state,cardFor);
  intents.set(intentKey(state,action.entityId),choice);
 }
 const target=action.target!=null?state.entities.get(action.target):null;
 const observationContext=spec?.policy==='arrival'?runtime.fromState(state,cardFor):null;
 const generatedAcquisition=spec?.policy==='arrival'?_reqTripleReward().captureGeneratedAcquisition(state,cardFor):null,
  join=require('./resource-payment-join').descriptor(action),joinedSpell=join?.primarySource?.kind==='hero-spell',
  joinedMinion=join?.primarySource?.kind==='hero-minion',
  expected=action.heroChoiceExpected,spell=heroSpellRule(expected?.kind),minion=heroMinionRule(expected?.kind),
  inventory=(expected?.bloodGemCopies||joinedSpell)&&(!expected.zeroArrivalUse||join?.sdkOpenedChestId!=null)
   ?_reqActivationSpellPayout().captureArrivalInventory(state):null;
 const installedInvocation=spec?.policy==='invocation'&&source?.tags.ZONE==='SETASIDE'
  ?[...state.entities.values()].find(p=>p.tags.CONTROLLER===source.tags.CONTROLLER&&p.tags.ZONE==='PLAY'
   &&p.tags.CARDTYPE==='HERO_POWER'&&current.visible(p,{types:['HERO_POWER'],zones:['PLAY']})
   &&p.tags.CREATOR===source.id&&p.tags.LINKED_ENTITY===source.id&&p.tags.BACON_HERO_POWER_ACTIVATED===1
   &&accepts(spec,{cardId:p.cardId},cardFor)):null;
 return {castContext:runtime.observedStamp(state),watermark:state.parser.lineNumber,
  validBefore,definitionBound:!!spec,
  ...(spec?.kind==='destroy-undead-for-undead'?{destroyFrames:_reqLifeResourceEvents().captureIdentityFrames(state,[{id:action.target}])}:{}),
  ...(inventory?{heroSpellFrames:_reqLifeResourceEvents().captureIdentityFrames(state,[]),
   heroSpellInventory:spell?.tavern?{...inventory,hand:inventory.hand.map(e=>({...e,heroSpellEligible:randomTavernEligible(e,cardFor)}))}:inventory,
   heroSpellDefinitionBound:spell?.tavern===true||!!spell?.cardId&&spellDefinitionBound(spell.cardId,cardFor)}:{}),
  ...(minion?{heroMinionFrames:_reqLifeResourceEvents().captureIdentityFrames(state,[]),
   heroMinionStatSources:[...state.entities.values()].filter(e=>e.tags.CONTROLLER===expected.owner
    &&_reqLifeResourceEvents().MINION_ARRIVAL_STATS.has(e.cardId)
    &&current.visible(e,{types:['MINION','BATTLEGROUND_TRINKET'],zones:['PLAY']}))
    .filter(e=>{
     const link=require('./wandering-spell-link'),c=link.definition(e.cardId,cardFor);
     return c&&link.liveRuleBound(e,c);
    }).map(e=>({entityId:e.id,cardId:e.cardId}))}:{}),
  ...(spec?.policy==='construct'?{constructionScope:_reqPutricideConstruction().captureScope(state)}:{}),
  ...(action.heroChoiceExpected?.zeroArrivalUse||spec?.kind==='destroy-undead-for-undead'||joinedSpell||joinedMinion
   ?{paidUse:_reqActivationSpellPayout().capturePaidUse(state,action)}:{}),
  target:target?{entityId:target.id,cardId:target.cardId,zone:target.tags.ZONE,controller:target.tags.CONTROLLER}:null,
  source:source?{id:source.id,cardId:source.cardId,owner:source.tags.CONTROLLER,zone:source.tags.ZONE,exhausted:source.tags.EXHAUSTED,
   uses:source.tags.HEROPOWER_ACTIVATIONS_THIS_TURN}:null,
  ...(installedInvocation?{installedInvocation:{id:installedInvocation.id,cardId:installedInvocation.cardId,
   owner:installedInvocation.tags.CONTROLLER,creator:installedInvocation.tags.CREATOR,linked:installedInvocation.tags.LINKED_ENTITY}}:{}),
  ...(spec?.policy==='arrival'?{knownEntityIds:[...state.entities.keys()],handMax:observationContext?.handMax,
   generatedAcquisition:{...generatedAcquisition,
    rows:generatedAcquisition.rows.map(row=>({...row,rewardRaces:cardFor(row.cardId)?.races||[]}))},
   handRows:[...state.entities.values()]
   .filter(e=>e.tags.CONTROLLER===state.humanPlayer()?.playerId&&e.tags.ZONE==='HAND'&&['MINION','SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE))
   .map(e=>{const c=cardFor(e.cardId),f=catalog.records[e.cardId];return {id:e.id,cardId:e.cardId,creator:e.tags.CREATOR,
    definitionBound:c?.id===e.cardId&&c?.dbfId===f?.identity.dbfId&&c?.set==='Battlegrounds'
     &&(e.tags.CARDTYPE==='MINION'?c.type==='Minion':['Spell','Battleground_spell'].includes(c?.type)),
    cardType:e.tags.CARDTYPE,tavern:spell?.tavern?randomTavernEligible(e,cardFor)
     :require('./spell-trigger-source').spellTriggerSource(e,cardFor)==='tavern',
    generationFrames:(e.zoneTransitions||[]).filter(z=>z.initial&&z.cardId===e.cardId&&z.channel==='PowerTaskList')
     .flatMap(z=>(z.causes||[]).filter(f=>f.entityId===action.entityId&&f.cardId===action.cardId&&f.owner===state.humanPlayer()?.playerId&&f.channel==='PowerTaskList')),
    races:e.tags.CARDTYPE==='MINION'&&observationContext?require('../data/current-effective-races').read(e,observationContext,cardFor)?.races||[]:[]};}),
   openFrameIds:state.parser.lifeResourceLedger?.().frames.map(f=>f.frameId)||[]}:{}),
  choices:views.map(c=>({...c,accepted:!!spec&&c.entities.length>0&&c.entities.every(e=>accepts(spec,e,cardFor,expected?.discoverTier))}))};
}

function closedResourcePower(expected,before,after,key){
 const a=before?.[key],b=after?.[key];
 if(!a||!b||a.lost||b.lost||a.watermark.streamId!==b.watermark.streamId||a.watermark.epoch!==b.watermark.epoch)return null;
 const frames=b.frames.filter(f=>f.frameId>a.watermark.frameSequence&&f.owner===expected.owner&&f.channel==='PowerTaskList'
  &&f.line>before.watermark&&f.completed===true&&f.completedAtSource?.line<=after.watermark);
 const roots=frames.filter(f=>f.type==='POWER'&&f.entityId===expected.sourceEntityId&&f.cardId===expected.sourceCardId&&!f.targetId);
 return roots.length===1?{root:roots[0],frames}:null;
}
function heroSpellPowerScope(expected,before,after){
 const p=before?.heroSpellInventory,q=after?.heroSpellInventory;
 if(p?.handMax!==expected.handMax||q?.handMax!==expected.handMax||!before?.heroSpellDefinitionBound||!after?.heroSpellDefinitionBound)return null;
 const scope=closedResourcePower(expected,before,after,'heroSpellFrames');
 return scope?{...scope,p,q}:null;
}
function heroMinionPowerScope(expected,before,after){
 if(!heroMinionRule(expected.kind)||before?.handMax!==expected.handMax||after?.handMax!==expected.handMax)return null;
 return closedResourcePower(expected,before,after,'heroMinionFrames');
}
function observedByPower(root,event){
 return event.channel==='PowerTaskList'&&event.line>root.line&&event.line<=root.completedAtSource.line
  &&event.causes?.some(c=>c.frameId===root.frameId);
}

function heroSpellSource(expected,{root,frames},row,entity){
 const {arrivalSource}=require('../data/blood-gem-family');
 if(!heroSpellMatches(expected.kind,row,entity))return null;
 for(const event of entity?.zoneTransitions??[]){
  if(event.to!=='HAND'||event.cardId!==row.cardId||!observedByPower(root,event))continue;
  const source=expected.bloodGemCopies?arrivalSource(expected,event,row.creator,{targetFrameId:root.frameId})
   :row.creator===root.entityId?root.entityId:null;
  if(source===root.entityId||source!=null&&frames.some(f=>f.entityId===source
   &&f.parents?.some(parent=>parent.frameId===root.frameId)&&f.line<=event.line&&event.line<=f.completedAtSource.line
   &&event.causes.some(c=>c.frameId===f.frameId)))return source;
 }
 return null;
}

function heroSpellArrivalCreator(action,before,after,row){
 const expected=action.heroChoiceExpected,scope=heroSpellPowerScope(expected,before.heroChoiceProof,after.heroChoiceProof);
 if(!scope||scope.p.existingIds.includes(row.id))return null;
 return heroSpellSource(expected,scope,row,scope.q.hand.find(e=>e.id===row.id));
}

function observedHeroSpellArrivals(expected,before,after,{removedEntityId=null}={}){
 const scope=heroSpellPowerScope(expected,before,after);
 if(!scope)return null;
 const {p,q}=scope,copies=expected.bloodGemCopies,payout=_reqActivationSpellPayout(),
  limits=new Map([[expected.sourceEntityId,copies?.primaryRequested??expected.requestedCount],
   ...(copies?.sources.map(source=>[source.entityId,source.additionalPerGem*copies.primaryRequested])??[])]),
  counts=new Map(),gained=[],handCards=inventory=>inventory.hand.map(row=>({...payout.handRow(row),creator:row.tags.CREATOR}));
 const verified=payout.verifyArrivals({...expected,arrivals:expected.pendingCount},p,q,
  {handCards:handCards(p)},{handCards:handCards(q)},{
   removedEntityId,acceptCard:(row,entity)=>heroSpellMatches(expected.kind,row,entity),
   acceptCreator:(row,entity)=>{
    const source=heroSpellSource(expected,scope,row,entity),next=(counts.get(source)??0)+1;
    if(source==null||next>limits.get(source))return false;
    counts.set(source,next);gained.push(row);
    return true;
   },
  });
 return verified?gained:null;
}

function minionResult(rule,row,entity){
 return row.cardType==='MINION'&&entity?.cardId===row.cardId&&entity.definitionBound
  &&(entity.tags.PREMIUM!==1||intrinsicGoldenMinion(entity.cardId))
  &&(!rule.race||entity.rewardRaces.some(r=>r===rule.race||r==='ALL'));
}
function minionSource(expected,root,row,entity){
 return minionResult(heroMinionRule(expected.kind),row,entity)&&row.creator===expected.sourceEntityId
  &&entity.zoneTransitions?.some(event=>event.to==='HAND'&&event.cardId===row.cardId&&observedByPower(root,event))
  ?expected.sourceEntityId:null;
}
function heroMinionArrivalCreator(action,before,after,row){
 const expected=action.heroChoiceExpected,a=before.heroChoiceProof,b=after.heroChoiceProof,
  scope=heroMinionPowerScope(expected,a,b);
 if(!scope||a.knownEntityIds.includes(row.id))return null;
 return minionSource(expected,scope.root,row,b.generatedAcquisition.rows.find(e=>e.id===row.id));
}
function observedHeroMinionArrivals(expected,before,after,{removedEntityId=null}={}){
 const a=before.heroChoiceProof,b=after.heroChoiceProof,scope=heroMinionPowerScope(expected,a,b);
 if(!scope)return null;
 const p={...a,existingIds:a.knownEntityIds},q={...b,hand:b.generatedAcquisition.rows},gained=[];
 const result=_reqActivationSpellPayout().verifyArrivals({...expected,arrivals:expected.pendingCount},p,q,before,after,{
  removedEntityId,acceptCard:(row,entity)=>minionResult(heroMinionRule(expected.kind),row,entity),
  acceptCreator:(row,entity)=>{
   if(!minionSource(expected,scope.root,row,entity))return false;
   gained.push(row);return true;
  },
 });
 return result?gained:null;
}
function heroMinionAcquisition(action,before,after,{sideIds=[],removedEntityId=null}={}){
 const expected=action.heroChoiceExpected,rule=heroMinionRule(expected.kind),a=before.heroChoiceProof,b=after.heroChoiceProof,
  scope=heroMinionPowerScope(expected,a,b);
 if(!scope)return null;
 const excluded=new Set(sideIds),keep=row=>!excluded.has(row.id),
  p={...a,existingIds:a.knownEntityIds},
  q={...b,generatedAcquisition:{...b.generatedAcquisition,rows:b.generatedAcquisition.rows.filter(keep)}},
  merged=_reqTripleReward().verifyGeneratedAcquisition({...expected,requested:expected.requestedCount,arrivals:0},
   p,q,before,{...after,handCards:after.handCards.filter(keep)},
   {creatorIds:[expected.sourceEntityId],acceptCard:(row,entity)=>minionResult(rule,row,entity),removedEntityId,
    matchEffectCause:(event,frame)=>frame.frameId===scope.root.frameId&&observedByPower(scope.root,event)?frame:null});
 return merged.confirmed?merged:null;
}

function observedHeroMinionGrowth(expected,before,after,arrivalIds){
 const scope=heroMinionPowerScope(expected,before,after);
 if(!scope||!arrivalIds.length)return [];
 const {root,frames}=scope,oldRows=before.generatedAcquisition.rows,rows=after.generatedAcquisition.rows,
  births=rows.filter(row=>row.definitionBound&&!before.knownEntityIds.includes(row.id)).flatMap(row=>{
   const arrival=row.zoneTransitions?.find(z=>z.initial&&z.to==='HAND'&&z.cardId===row.cardId&&observedByPower(root,z));
   return arrival?[{row,line:arrival.line}]:[];
  }).sort((a,b)=>a.line-b.line);
 const original=oldRows.map(row=>({row,zone:row.tags.ZONE})),priorCopies=({row,line})=>
  original.concat(births.filter(b=>b.line<line).map(b=>({row:b.row,zone:'HAND'}))).some(old=>{
    if(old.row.cardId!==row.cardId||!old.row.definitionBound)return false;
    const next=rows.find(r=>r.id===old.row.id&&r.cardId===old.row.cardId);
    if(!next)return false;
    const zone=next.zoneTransitions?.findLast(z=>z.line>before.watermark&&z.line<line)?.to??old.zone;
    return ['HAND','PLAY'].includes(zone);
  }),
  isPirate=({row})=>(after.handRows.find(e=>e.id===row.id)?.races??(expected.kind==='generate-pirate'?row.rewardRaces:[]))
   .some(r=>r==='PIRATE'||r==='ALL');
 const grown=[],confirmed=new Set();
 for(const frame of frames){
  if(!frame.minionArrivalStats||!frame.parents?.some(p=>p.frameId===root.frameId)
   ||!before.heroMinionStatSources.some(s=>s.entityId===frame.entityId&&s.cardId===frame.cardId))continue;
  const accepts=frame.cardId.startsWith('BG25_922')?priorCopies:isPirate,
   key=id=>frame.entityId+':'+id;
  // In this callback family each source processes one trigger per arrival.
  const preceding=births.filter(b=>b.line<frame.line&&(!frame.targetId||frame.targetId===b.row.id)
   &&!confirmed.has(key(b.row.id))&&accepts(b));
  if(preceding.length!==1||!arrivalIds.includes(preceding[0].row.id))continue;
  const {row}=preceding[0];
  const recipients=new Map();
  for(const change of frame.statChanges){
   if(!integer(change.prev)||!integer(change.value)||change.value<=change.prev)continue;
   const actual=rows.find(r=>r.id===change.entityId&&r.cardId===change.cardId);
   const recipient=recipients.get(change.entityId)??{entityId:change.entityId,cardId:change.cardId,
    attack:0,health:0,zoneAfter:actual?.tags.ZONE??null};
   recipient[change.tag==='ATK'?'attack':'health']+=change.value-change.prev;
   recipients.set(change.entityId,recipient);
  }
  if(recipients.size){
   confirmed.add(key(row.id));
   grown.push({sourceEntityId:frame.entityId,sourceCardId:frame.cardId,
    frameId:frame.frameId,arrivalEntityId:row.id,arrivalCardId:row.cardId,recipients:[...recipients.values()]});
  }
 }
 return grown;
}

function receipt(action,before,after){
 const pending={status:'unobserved',stage:'actual-source-bound-choice',actualGainConfirmed:false},receiptAction=action,
  fullAfter=after?.heroChoiceProof,
  payment=require('./resource-payment-join'),kind=payment.descriptor(action)?.primarySource?.kind,
  joinedSpell=kind==='hero-spell',joinedMinion=kind==='hero-minion',joined=joinedSpell||joinedMinion;
 if(joined){
  action=payment.resolve(action,before,after);if(!action)return pending;
  const view=payment.views(action,before,after,'primary');if(!view)return pending;
  ({before,after}=view);
 }
 const x=action.heroChoiceExpected,a=before?.heroChoiceProof,b=after?.heroChoiceProof;
 const bSourceZoneOk=b.source?.zone==='PLAY'||x.policy==='invocation'&&b.source?.zone==='SETASIDE'
  &&b.source.cardId===x.sourceCardId&&b.installedInvocation?.owner===x.owner
  &&b.installedInvocation.creator===a.source.id&&b.installedInvocation.linked===a.source.id;
 if(action.kind!=='heroPower'||x?.schema!=='current-hero-choice/v1'||!a?.validBefore||!a.definitionBound||!b?.definitionBound
  ||!integer(before.gold)||!integer(after.gold)
  ||!runtime.receiptMatches(x.context,a,b,{required:true})||!integer(a.watermark)||!integer(b.watermark)||b.watermark<=a.watermark
  ||(x.policy==='arrival'?after.gold<before.gold-x.cost:before.gold-after.gold!==x.cost)
  ||a.source?.id!==x.sourceEntityId||a.source.cardId!==x.sourceCardId
  ||a.source.owner!==x.owner||a.source.zone!=='PLAY'||b.source?.id!==a.source.id||b.source.owner!==x.owner||!bSourceZoneOk)return pending;
 if(x.policy==='arrival'){
  const openedChestId=joined?payment.openedId(action):null;
  if(x.zeroArrivalUse&&openedChestId==null){
   const view=s=>(s.handRows||[]).map(e=>({id:e.id,cardId:e.cardId,cardType:e.cardType})).sort((a,b)=>a.id-b.id),
    valid=ARRIVAL_RULES[x.kind]?.type==='SPELL'&&!x.target&&x.pendingCount===0&&x.requestedCount>0
     &&x.burnedCount===x.requestedCount&&a.handMax===x.handMax&&b.handMax===x.handMax
     &&view(a).length===x.handMax&&equal(view(a),view(b))
     &&_reqActivationSpellPayout().verifyPaidUse(x,a,b);
   return valid?{...pending,status:'confirmed',stage:'actual-source-bound-zero-arrival-use',currentUseConfirmed:true,
    actualGainConfirmed:false,arrivalEntityIds:[],requestedCount:x.requestedCount,burnedCount:x.burnedCount,
    scope:'actual paid source use without hand arrivals; independent spend callbacks require their own receipts'}:pending;
  }
  if(joined&&!_reqActivationSpellPayout().verifyPaidUse(x,a,b))return pending;
  const destroy=x.kind==='destroy-undead-for-undead',deathObserved=destroy&&observedDestruction(x,a,b),
   paidDestroy=!destroy||x.cost===0||_reqActivationSpellPayout().verifyPaidUse(x,a,b),
   removed=destroy?deathObserved:!x.target||a.target?.entityId===x.target.entityId&&a.target.cardId===x.target.cardId
    &&a.target.zone==='PLAY'&&a.target.controller===x.owner&&(!b.target||b.target.zone!=='PLAY'||b.target.controller!==x.owner),
   rule=ARRIVAL_RULES[x.kind],scopedSpell=!!x.bloodGemCopies||joinedSpell,
   scoped=scopedSpell||joinedMinion,options={removedEntityId:openedChestId??null},
   arrivals=scopedSpell?observedHeroSpellArrivals(x,a,b,options):joinedMinion?observedHeroMinionArrivals(x,before,after,options):null,
   gained=scoped?(arrivals??[]):(b.handRows||[]).filter(e=>!(a.knownEntityIds||[]).includes(e.id)&&e.definitionBound
    &&e.creator===x.sourceEntityId&&rule&&(rule.type==='MINION'?e.cardType==='MINION':['SPELL','BATTLEGROUND_SPELL'].includes(e.cardType))
    &&(!rule.cardId||e.cardId===rule.cardId)&&(!rule.tavern||e.tavern)&&(!rule.race||e.races.some(r=>r===rule.race||r==='ALL'))),
   counted=integer(a.source.uses)&&integer(b.source.uses)&&b.source.uses===a.source.uses+1,
   framed=scoped?!!arrivals:gained.length>0&&gained.every(e=>e.generationFrames.some(f=>integer(f.frameId)&&f.line>a.watermark&&!b.openFrameIds.includes(f.frameId)));
  // A consumed first arrival and a retained second can equal pendingCount.
  // The shared causal merge receipt, not the surviving hand count, owns that case.
  const mergeObserved=rule?.type==='MINION'&&(b.generatedAcquisition?.rows||[]).some(r=>r.tags.ZONE==='HAND'
   &&r.tags.PREMIUM===1&&!intrinsicGoldenMinion(r.cardId)&&!(a.knownEntityIds||[]).includes(r.id)),
   merged=removed&&rule?.type==='MINION'
    ?joinedMinion?action.resolvedHeroMinionAcquisition??heroMinionAcquisition(action,before,after,options)
     :generatedMergeReceipt(x,a,b,before,after,rule,receiptAction):null;
  if(joinedMinion&&merged?.confirmed)receiptAction.generatedAcquisitionReceipt={...merged,status:'confirmed'};
  const inputPrefix=destroy&&deathObserved&&paidDestroy&&b.source.cardId===x.sourceCardId
    &&(b.source.exhausted===1||counted||framed||merged?.confirmed),
   inputReceipt=inputPrefix?{...pending,status:'confirmed',stage:'actual-source-bound-destruction-prefix',
    currentUseConfirmed:true,targetDeathObserved:true,targetEntityId:x.target.entityId,sourceEntityId:x.sourceEntityId,
    deathCallbacksConfirmed:false,deathCallbackStatus:'unobserved',actualGainConfirmed:false,
    rewardStatus:'unobserved',scope:'paid source input and causal target death; reward and death callbacks require separate observed receipts'}:pending;
  if(!removed||!paidDestroy||scoped&&!framed&&!merged?.confirmed||!(b.source.exhausted===1||counted||framed||merged?.confirmed)
   ||!merged?.confirmed&&(mergeObserved||gained.length!==(destroy?x.requestedCount:x.pendingCount)))return inputReceipt;
  const arrivalEntityIds=merged?.confirmed?merged.incomingIds:gained.map(e=>e.id),
   arrivalGrowth=heroMinionRule(x.kind)?observedHeroMinionGrowth(x,a,fullAfter,arrivalEntityIds):[];
  return {...pending,status:'confirmed',stage:'actual-source-bound-hand-arrival',actualGainConfirmed:arrivalEntityIds.length>0,
     sourceEntityId:x.sourceEntityId,targetEntityId:x.target?.entityId??null,arrivalEntityIds,
     ...(arrivalGrowth.length?{arrivalGrowth}:{}),
     ...(action.resolvedHeroChestCapacity?{chestCapacity:{handMax:x.handMax,initialHandCount:x.handCount,
      changes:action.resolvedHeroChestCapacity}}:{}),
     activationEvidence:counted?'observed-use-count':framed?'closed-source-creation-frame':merged?.confirmed?'closed-source-acquisition-merge':'source-exhausted',
     ...(merged?.confirmed?{generatedCount:merged.generatedCount,
       consumedEntityIds:merged.consumedIds,goldenEntityIds:merged.goldenIds,actualBurnedCount:merged.burned}:{}),
     requestedCount:x.requestedCount,burnedCount:x.burnedCount,
     ...(joined?{currentUseConfirmed:true}:{}),
     ...(destroy?{currentUseConfirmed:true,targetDeathObserved:true,deathCallbacksConfirmed:false,deathCallbackStatus:'unobserved'}:{}),
     plannedCost:x.cost,netGoldPaid:before.gold-after.gold,costDeltaIsolated:before.gold-after.gold===x.cost,
     scope:merged?.confirmed?'actual source-created minion acquisition and earned triple; unrelated callbacks remain separate'
       :'actual source-created owned reward and optional target destruction; callbacks/triple arrival remain separate'};
 }
 const c=b.choices.find(c=>!a.choices.some(old=>old.id===c.id)&&c.complete&&!c.conflict&&c.accepted
   &&c.gameId===x.context.gameId&&c.turn===x.context.turn&&c.sourceEntityId===x.sourceEntityId&&c.source===x.sourceCardId
   &&(x.policy!=='opponent-guess'||c.entities.length===2)
   &&(b.source.zone==='PLAY'||c.entities.some(e=>e.cardId===b.installedInvocation?.cardId))
  &&[c.playerId,c.sourcePlayerId].includes(x.owner)&&c.countMin===1&&c.countMax===1
  &&new Set(c.entities.map(e=>e.id)).size===c.entities.length);
 const targetRemoved=x.target?b.target?.entityId!==x.target.entityId||b.target.cardId!==x.target.cardId
  ||b.target.zone!=='PLAY'||b.target.controller!==x.target.controller:null;
 return c?{...pending,status:'confirmed',choiceId:c.id,sourceEntityId:x.sourceEntityId,sourceCardId:x.sourceCardId,
  ...(x.policy==='construct'?{constructionId:a.constructionScope?.constructionId,stageCountKnown:false,componentRolesKnown:false}:{}),
  ...(x.target?{targetEntityId:x.target.entityId,targetRow:x.target.row,targetRemovedObserved:targetRemoved}:{}),
  policy:x.policy,offerCardIds:c.entities.map(e=>e.cardId),paid:x.cost,scope:'choice-opening-prefix-only'}:pending;
}
function observedDestruction(x,a,b){
 const mark=a.destroyFrames?.watermark,frames=b.destroyFrames,
  target=a.target;
 if(!mark||target?.entityId!==x.target.entityId||target.cardId!==x.target.cardId||target.zone!=='PLAY'
  ||target.controller!==x.owner||b.source?.cardId!==x.sourceCardId)return false;
 return (frames?.frames||[]).some(f=>f.frameId>mark.frameSequence&&['PLAY','POWER'].includes(f.type)
  &&f.entityId===x.sourceEntityId&&f.cardId===x.sourceCardId&&f.owner===x.owner
  &&f.channel==='PowerTaskList'&&f.line>a.watermark&&f.completed===true
  &&f.completedAtSource?.channel==='PowerTaskList'&&f.completedAtSource.line<=b.watermark
  &&(frames.bodies||[]).some(body=>body.id===x.target.entityId&&body.transitions.some(t=>t.cardId===x.target.cardId
   &&t.from==='PLAY'&&t.to==='GRAVEYARD'
   &&t.channel==='PowerTaskList'&&t.line>f.line&&t.line<=f.completedAtSource.line
   &&t.causes?.some(c=>c.frameId===f.frameId&&c.entityId===f.entityId&&c.cardId===f.cardId))));
}
function generatedMergeReceipt(x,a,b,before,after,rule,action){
 if(a.handMax!==x.handMax||b.handMax!==x.handMax)return null;
 const withoutTarget=proof=>({...proof,rows:proof?.rows?.filter(r=>r.id!==x.target?.entityId)}),
  p={...a,existingIds:a.knownEntityIds,generatedAcquisition:withoutTarget(a.generatedAcquisition)},
  q={...b,generatedAcquisition:withoutTarget(b.generatedAcquisition)},
  expected={...x,requested:x.requestedCount??x.pendingCount,arrivals:x.kind==='destroy-undead-for-undead'?x.requestedCount:x.pendingCount,
   handBefore:(before.handCards||[]).map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone})).sort((a,b)=>a.id-b.id)},
  merged=_reqTripleReward().verifyGeneratedAcquisition(expected,p,q,before,after,{creatorIds:[x.sourceEntityId],
   acceptCard:(r,row)=>r.cardType==='MINION'&&(!rule.race||row.rewardRaces.some(r=>r===rule.race||r==='ALL'))});
 if(!merged.confirmed)return null;
 const closed=merged.incomingIds.every(id=>q.generatedAcquisition.rows.find(r=>r.id===id)?.zoneTransitions?.some(z=>{
  if(z.to!=='HAND'||z.line<=a.watermark)return false;
  const cause=z.causes?.find(f=>f.entityId===x.sourceEntityId&&f.cardId===x.sourceCardId&&f.owner===x.owner&&f.line>a.watermark);
  return cause&&!(b.openFrameIds||[]).includes(cause.frameId);
 }));
 if(closed)action.generatedAcquisitionReceipt={...merged,status:'confirmed'};
 return closed?merged:null;
}
function verify(action,before,after){return receipt(action,before,after).status==='confirmed';}
function spellDiscoverySpec(cardId,cardFor){
 const spec=require('./hand-known-spells').SPECS[cardId],card=cardFor(cardId);
 return spec?.kind==='discover-hero-power'&&card?.id===cardId&&card.dbfId===spec.dbfId
  &&card.type===spec.type&&card.set===spec.set&&card.text===spec.text?{policy:'hero-power'}:null;
}
function captureSpellDiscovery(state,action,cardFor){
 const key=intentKey(state,action.entityId),existing=targetIntents.get(state)?.get(key);
 if(existing?.sourceCardId===action.cardId)return existing;
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),
  context=runtime.observedStamp(state),owner=context?.playerId;
 if(action.kind!=='play'||!context||!source||source.cardId!==action.cardId
  ||source.tags.CONTROLLER!==owner||!current.visible(source,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})
  ||require('./hand-known-spells').definitionBound(source,{card:cardFor})?.kind!=='discover-hero-power')return null;
 const oldPowers=[...state.entities.values()]
  .filter(raw=>raw.tags.CARDTYPE==='HERO_POWER'||catalog.records[raw.cardId]?.printed.type==='HERO_POWER')
  .map(raw=>state.currentEntity?.(raw)??raw)
  .filter(e=>e.tags.CONTROLLER===owner&&current.visible(e,{types:['HERO_POWER'],zones:['PLAY']}))
  .map(e=>({entityId:id(e),cardId:e.cardId}));
 const intent={context,watermark:state.parser.lineNumber,sourceEntityId:action.entityId,sourceCardId:source.cardId,
  owner,oldPowers,castCount:action.heroPowerDiscoverExpected?.castCount};
 if(!targetIntents.has(state))targetIntents.set(state,new Map());
 targetIntents.get(state).set(key,intent);
 return intent;
}
function spellPowerReplacement(state,c,result,intent,cardFor){
 if(intent&&intent.castCount!==1)return {...result,replacementStatus:'repeat-menu-sequence-unobserved'};
 if(intent?.sourceCardId!==c.source||!equal(intent.context,runtime.observedStamp(state))||!intent.oldPowers?.length
  ||!integer(intent.watermark)||state.parser.lineNumber<=intent.watermark
  ||!_reqHeroPowerSelection().isHeroPowerChoice(c.cardIds.map(cardId=>({cardId})),cardFor))return result;
 const owner=c.playerId,project=raw=>raw&&(state.currentEntity?.(raw)??raw),
  active=e=>e?.tags.CONTROLLER===owner&&e.tags.CARDTYPE==='HERO_POWER'&&e.tags.ZONE==='PLAY',
  oldGone=intent.oldPowers.every(old=>{const e=project(state.entities.get(old.entityId));return !active(e)||e.cardId!==old.cardId;});
 if(!oldGone)return result;
 const openFrames=state.parser.lifeResourceLedger?.().frames||[],
  linked=e=>(e.zoneTransitions||[]).some(z=>z.cardId===result.selectedCardId&&z.to==='PLAY'
   &&z.channel==='PowerTaskList'&&z.line>intent.watermark&&(z.causes||[]).some(f=>f.entityId===c.sourceEntityId
    &&f.cardId===c.source&&f.owner===owner&&f.channel==='PowerTaskList'&&f.line>intent.watermark
    &&integer(f.frameId)&&!openFrames.some(open=>open.frameId===f.frameId))),
  replacement=[...state.entities.values()].filter(raw=>raw.cardId===result.selectedCardId).map(project).find(e=>active(e)&&e.cardId===result.selectedCardId
   &&current.visible(e,{types:['HERO_POWER'],zones:['PLAY']})
   &&(id(e)===result.selectedEntityId||intent.oldPowers.some(old=>old.entityId===id(e)&&old.cardId!==e.cardId)||linked(e)));
 if(replacement)Object.assign(result,{status:'hero-power-replacement-observed',replacementConfirmed:true,
  activePowerEntityId:id(replacement),replacementEntityId:id(replacement),previousPowerEntityIds:intent.oldPowers.map(p=>p.entityId),
  scope:'selected power observed replacing previous owned power; future lifetime and effects remain unobserved'});
 return result;
}
// Keep each independently closed menu separate from completion of the whole cast.
const spellPowerSequences=new WeakMap();
function settleSpellPowerReplacement(state,choice,result,intent,cardFor){
 if(!intent)return observedPowerSlotReplacement(state,choice,result);
 const sequence=spellPowerSequences.get(intent)??[],
  known=sequence.find(step=>step.choiceId===choice.id&&step.selectedEntityId===result.selectedEntityId);
 if(known)return withPowerSequence(known,intent,sequence);
 const observed=observedPowerSlotReplacement(state,choice,result),
  last=sequence.at(-1),priorIds=last?[last.activePowerEntityId]:intent.oldPowers?.map(row=>row.entityId);
 if(!observed.actualGainConfirmed||!observed.previousPowerEntityIds.every(id=>priorIds?.includes(id))
  ||last&&observed.frameId<=last.frameId
  ||Number.isSafeInteger(intent.castCount)&&sequence.length>=intent.castCount)
  return spellPowerReplacement(state,choice,result,intent,cardFor);
 const settled=[...sequence,observed];
 spellPowerSequences.set(intent,settled);
 return withPowerSequence(observed,intent,settled);
}
function withPowerSequence(receipt,intent,steps){
 const complete=Number.isSafeInteger(intent.castCount)&&steps.length===intent.castCount;
 return {...receipt,expectedMenus:intent.castCount??null,observedMenus:steps.length,menuSequenceComplete:complete,
  menuSequenceStatus:complete?'complete':'partial-observed'};
}
function openingPowerReplacement(state,choice,outcome,cardFor){
 const player=state.humanPlayer?.(),owner=player?.playerId,sourceId=choice.sourceEntityId,
  definition=cardFor(OPENING_HERO_POWER_ID),fixed=catalog.records[OPENING_HERO_POWER_ID];
 if(state.parser.gameType!=='GT_BATTLEGROUNDS'||state.turn!==1||choice.turn!==state.turn||choice.gameId!==state.gameId
  ||choice.type!=='GENERAL'||!['heroSelect','recruit'].includes(state.phase)
  ||!integer(owner)||choice.playerId!==owner||choice.sourcePlayerId!=null&&choice.sourcePlayerId!==owner
  ||choice.countMin!==1||choice.countMax!==1||!choice.choicesComplete||choice.offerConflict||choice.clientConflict||choice.resultConflict
  ||definition?.id!==OPENING_HERO_POWER_ID||definition.dbfId!==fixed.identity.dbfId||definition.text!==fixed.printed.templateText
  ||!_reqHeroPowerSelection().isHeroPowerChoice(choice.cardIds.map(cardId=>({cardId})),cardFor))return null;
 const result={schema:'hero-choice-result/v1',sourceEntityId:sourceId,sourceCardId:choice.source,choiceId:choice.id,
  policy:'hero-power',status:'selection-unobserved',selectionConfirmed:false,actualGainConfirmed:false,replacementConfirmed:false,
  actorConfidence:outcome?.actorConfidence??'unknown'};
 const stages=_reqScoutChoiceChain().selectionStages(choice,sourceId,state.gameId,state.turn,owner);
 if(!stages.authoritative||stages.authIds.length!==1)return result;
 const selectedEntityId=stages.authIds[0],selectedCardId=choice.cardIds[stages.optionIds.indexOf(selectedEntityId)];
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityId,selectedCardId});
 return observedPowerSlotReplacement(state,choice,result);
}
function observedPowerSlotReplacement(state,choice,result){
 if(state.parser.gameType!=='GT_BATTLEGROUNDS')return result;
 const player=state.humanPlayer?.(),owner=choice.playerId,sourceId=choice.sourceEntityId,
  opening=choice.source===OPENING_HERO_POWER_ID,frameType=opening?'TRIGGER':'POWER',
  sourceDbf=catalog.records[choice.source].identity.dbfId;
 const heroId=state.entities.get(player.entityId)?.tags.HERO_ENTITY,hero=state.entities.get(heroId),
  activePowerEntityId=hero?.tags.HERO_POWER_ENTITY,active=state.entities.get(activePowerEntityId),
  previousPowerId=active?.tags.LINKED_ENTITY,previous=state.entities.get(previousPowerId),
  selected=state.entities.get(result.selectedEntityId),slot=hero?.tagSources?.HERO_POWER_ENTITY;
 if(hero?.tags.CONTROLLER!==owner||!current.visible(hero,{types:['HERO'],zones:['PLAY']})
  ||slot?.channel!=='PowerTaskList'||!current.currentTag(hero,'HERO_POWER_ENTITY')
  ||previous?.tags.CONTROLLER!==owner||previous.tags.CARDTYPE!=='HERO_POWER'||previous.tags.ZONE==='PLAY'
  ||opening&&(hero.cardId!=='TB_BaconShop_HERO_40'||previousPowerId!==sourceId||previous.cardId!==choice.source)
  ||selected?.tags.CONTROLLER!==owner||selected.tags.CREATOR!==sourceId||selected.tags.CREATOR_DBID!==sourceDbf
  ||active?.cardId!==result.selectedCardId||active.tags.CONTROLLER!==owner||active.tags.CREATOR!==sourceId
  ||active.tags.CREATOR_DBID!==sourceDbf
  ||!current.visible(active,{types:['HERO_POWER'],zones:['PLAY']}))return result;
 const offer=selected.zoneTransitions?.find(move=>move.cardId===result.selectedCardId&&move.to==='SETASIDE'
  &&move.channel==='PowerTaskList'&&(choice.taskList==null||move.taskListId===choice.taskList)),
  frame=offer?.causes?.find(cause=>cause.type===frameType&&cause.channel==='PowerTaskList'&&cause.entityId===sourceId
   &&cause.cardId===choice.source&&cause.owner===owner),
  settled=state.parser.lifeResourceLedger().identityFrames.find(row=>row.frameId===frame?.frameId&&row.completed
   &&row.completedAtSource?.channel==='PowerTaskList'&&row.completedAtSource.line>slot.line);
 if(!settled)return result;
 const settledMove=(entity,to,from)=>entity.zoneTransitions?.some(move=>move.cardId===entity.cardId&&move.to===to&&move.from===from
  &&move.line>offer.line&&move.line<slot.line&&move.channel==='PowerTaskList'
  &&move.causes?.some(cause=>cause.frameId===frame.frameId));
 if(!settledMove(previous,'SETASIDE','PLAY')||!settledMove(active,'PLAY',null))return result;
 return {...result,status:'hero-power-replacement-observed',replacementConfirmed:true,actualGainConfirmed:true,
  activePowerEntityId,replacementEntityId:activePowerEntityId,previousPowerEntityIds:[previousPowerId],frameId:frame.frameId};
}
function beginFlightReward(state,block,cards,sourceBinding,inventory){
 pruneFlightIntents(state);
 const cardFor=cid=>cards.getCard(cid,false),policy=_reqHeroResourcePlan().flightStagePolicy(sourceBinding?.sourceCardId,cards),
  ledger=state.parser.lifeResourceLedger(),frame=ledger.frames.find(f=>f.frameId===block.frameId
   &&f.entityId===block.entityId&&f.cardId===sourceBinding?.sourceCardId&&f.owner===sourceBinding?.owner
   &&f.type===block.type&&f.line===block.observation?.line&&f.channel==='PowerTaskList');
 if(policy?.stage!==3||sourceBinding.sourceEntityId!==block.entityId||sourceBinding.owner!==state.humanPlayer()?.playerId
  ||!frame||!['POWER','TRIGGER'].includes(frame.type))return null;
 const ctx=runtime.fromState(state,cardFor),context=runtime.observedSourceStamp(state);
 if(!context)return null;
 const tier=integer(ctx?.tier)&&ctx.tier>0?ctx.tier:null;
 const before=inventory??{..._reqActivationSpellPayout().captureArrivalInventory(state),
  generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor)},
  intent={schema:'passive-flight-discovery/v1',passiveFlightReward:true,context,
   sourceEntityId:block.entityId,sourceCardId:sourceBinding.sourceCardId,owner:sourceBinding.owner,tier,
   sourceBinding:structuredClone(sourceBinding),before,
   frame:{gameId:state.gameId,streamId:ledger.streamId,epoch:ledger.epoch,frameId:frame.frameId,type:frame.type,
    entityId:frame.entityId,cardId:frame.cardId,owner:frame.owner,line:frame.line}};
 if(!targetIntents.has(state))targetIntents.set(state,new Map());
 targetIntents.get(state).set(flightIntentKey(state,block.entityId),intent);return intent;
}
function flightSourceClosed(state,intent){
 const ledger=state.parser.lifeResourceLedger(),f=intent.frame;
 return ledger.streamId===f.streamId&&ledger.epoch===f.epoch&&ledger.identityFrames.some(row=>row.frameId===f.frameId
  &&row.type===f.type&&row.entityId===f.entityId&&row.cardId===f.cardId&&row.owner===f.owner&&row.line===f.line
  &&row.channel==='PowerTaskList'&&row.completed&&row.completedAtSource?.channel==='PowerTaskList'
  &&row.completedAtSource.line<=state.parser.lineNumber)&&!ledger.frames.some(row=>row.frameId===f.frameId);
}
function passiveFlightSelection(state,c,outcome,cardFor,intent){
 const result={schema:'hero-choice-result/v1',sourceEntityId:c.sourceEntityId,sourceCardId:c.source,choiceId:c.id,
  policy:'passive-flight-minion',status:'selection-unobserved',selectionConfirmed:false,actualGainConfirmed:false,
  currentTier:intent?.tier??null,currentTierMatches:null,
  actorConfidence:outcome?.actorConfidence??'unknown',scope:'actual passive flight source, authoritative selection and actual HAND payout remain separate'};
 const offer=captureChoiceOffer(state,cardFor,c),auth=c.authoritativeResult,context=runtime.observedSourceStamp(state),
  selected=_reqScoutChoiceChain().authoritativeIds(auth);
 if(!intent||!context||intent.context.gameId!==context.gameId||intent.context.turn!==context.turn||intent.owner!==context.playerId
  ||c.gameId!==state.gameId||c.turn!==state.turn||c.playerId!==intent.owner||c.sourceEntityId!==intent.sourceEntityId
  ||c.source!==intent.sourceCardId||!offer?.complete||offer.conflict||offer.countMin!==1||offer.countMax!==1
  ||!offer.entities.length||!offer.entities.every(row=>{const card=cardFor(row.cardId);return card?.type==='Minion'
   &&card.set==='Battlegrounds'&&(intent.tier===null||card.techLevel===intent.tier);})
  ||auth?.authoritative!==true||auth.id!==c.id||auth.sourceEntityId!==intent.sourceEntityId
  ||selected.length!==1||!offer.entities.some(row=>row.id===selected[0]))return result;
 const chosen=offer.entities.find(row=>row.id===selected[0]),ledger=state.parser.lifeResourceLedger();
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityId:chosen.id,selectedCardId:chosen.cardId,
  originSourceFrameId:intent.frame.frameId,currentTierMatches:intent.tier===null?null:true});
 if(!flightSourceClosed(state,intent))return result;
 const inventory=_reqActivationSpellPayout(),p=intent.before,
  q={...inventory.captureArrivalInventory(state),generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor)},
  candidates=[...state.entities.values()].filter(raw=>raw.cardId===chosen.cardId&&raw.tags.CONTROLLER===intent.owner
   &&raw.tags.CARDTYPE==='MINION'&&raw.tags.CREATOR===intent.sourceEntityId
   &&(raw.id===chosen.id||raw.tags.COPIED_FROM_ENTITY_ID===chosen.id)),arrivals=[];
 for(const raw of candidates){
  const move=raw.zoneTransitions?.find(z=>z.cardId===raw.cardId&&z.to==='HAND'&&z.channel==='PowerTaskList'
   &&z.line>p.watermark&&z.line<=q.watermark&&z.causes?.some(f=>f.entityId===intent.sourceEntityId&&f.cardId===intent.sourceCardId
    &&f.owner===intent.owner&&['POWER','TRIGGER'].includes(f.type)&&f.channel==='PowerTaskList'
    &&ledger.identityFrames.some(done=>done.frameId===f.frameId&&done.completed
     &&done.completedAtSource?.channel==='PowerTaskList'&&done.completedAtSource.line<=q.watermark)
    &&!ledger.frames.some(open=>open.frameId===f.frameId)));
  if(move)arrivals.push({entityId:raw.id,cardId:raw.cardId,arrivalLine:move.line,currentZone:raw.tags.ZONE});
 }
 if(arrivals.length!==1)return result;
 const handBefore=p.hand.map(inventory.handRow).sort((a,b)=>a.id-b.id),
  merged=_reqTripleReward().verifyGeneratedAcquisition({sourceEntityId:intent.sourceEntityId,sourceCardId:intent.sourceCardId,
   owner:intent.owner,heroCardId:p.generatedAcquisition.heroCardId,handMax:p.handMax,requested:1,arrivals:1,handBefore},p,q,
   {handCards:handBefore},{handCards:q.hand.map(inventory.handRow)},
   {creatorIds:[intent.sourceEntityId],observedSourceFrame:intent.frame,selectedArrivals:arrivals,
    acceptCard:r=>arrivals.some(a=>a.entityId===r.id&&a.cardId===r.cardId)}),
  retained=q.hand.some(r=>r.id===arrivals[0].entityId&&r.cardId===chosen.cardId);
 if(!retained&&!merged.confirmed)return {...result,arrivals};
 return {...result,status:'payout-observed',actualGainConfirmed:true,arrivals,arrivalEntityId:arrivals[0].entityId,arrivalZone:'HAND',
  resultEntityIds:merged.confirmed?merged.goldenIds:[arrivals[0].entityId],
  ...(merged.confirmed?{generatedAcquisitionReceipt:{...merged,status:'confirmed'}}:{}),
  scope:'actual selected flight reward entered HAND; a consumed arrival requires observed original consumption and earned golden'};
}
function flightRewardReceipt(state,intent,cards){
 const cardFor=cid=>cards.getCard(cid,false),histories=[...state.choiceHistory.values()].filter(c=>
  c.gameId===intent.context.gameId&&c.turn===intent.context.turn&&c.sourceEntityId===intent.sourceEntityId&&c.source===intent.sourceCardId),
  receipts=histories.map(c=>passiveFlightSelection(state,c,null,cardFor,intent));
 return receipts.length===1?receipts[0]:{schema:'hero-choice-result/v1',policy:'passive-flight-minion',
  sourceEntityId:intent.sourceEntityId,sourceCardId:intent.sourceCardId,status:'selection-unobserved',
  selectionConfirmed:false,actualGainConfirmed:false,choices:receipts,scope:'one actual flight discovery required; no payout inferred'};
}
function observeFlightRewardSource(state,block,cards){
 pruneFlightIntents(state);
 if(!block.completed||block.channel!=='PowerTaskList')return [];
 const rows=[];
 for(const intent of targetIntents.get(state)?.values()||[]){
  const frame=intent.frame;
  if(!intent.passiveFlightReward||intent.context.gameId!==state.gameId||intent.context.turn!==state.turn
   ||block.frameId===frame.frameId||block.streamId!==frame.streamId||block.epoch!==frame.epoch
   ||block.entityId!==intent.sourceEntityId||block.cardId!==intent.sourceCardId||block.owner!==intent.owner)continue;
  const discovery=flightRewardReceipt(state,intent,cards),arrivals=(discovery.arrivals||[]).filter(arrival=>
   state.entities.get(arrival.entityId)?.zoneTransitions?.some(z=>z.cardId===arrival.cardId&&z.to==='HAND'
    &&z.channel==='PowerTaskList'&&z.line===arrival.arrivalLine&&z.line<=block.completedAtSource.line
    &&z.causes?.some(f=>f.frameId===block.frameId&&f.entityId===intent.sourceEntityId
     &&f.cardId===intent.sourceCardId&&f.owner===intent.owner)));
  if(!arrivals.length)continue;
  const signature=JSON.stringify({choiceId:discovery.choiceId,status:discovery.status,
   resultEntityIds:discovery.resultEntityIds,arrivals:arrivals.map(a=>[a.entityId,a.cardId,a.arrivalLine])});
  if(signature===intent.observedRewardSignature)continue;
  intent.observedRewardSignature=signature;
  rows.push({type:'heroFlightReward',schema:'hero-flight-reward/v1',gameId:intent.context.gameId,
   turn:intent.context.turn,owner:intent.owner,frameId:frame.frameId,streamId:frame.streamId,epoch:frame.epoch,
   sourceEntityId:intent.sourceEntityId,sourceCardId:intent.sourceCardId,dbfId:intent.sourceBinding.dbfId,
   requestedCount:intent.sourceBinding.requestedCount,timing:'turn-start',startLine:frame.line,
   flightStage:intent.sourceBinding,beforeHandEntityIds:intent.before.hand.map(id),beforeHandCount:intent.before.hand.length,
   handMax:intent.before.handMax,arrivals:arrivals.map(a=>({entityId:a.entityId,cardId:a.cardId,line:a.arrivalLine,
    frameId:block.frameId,postArrivalZone:a.currentZone})),burns:[],endLine:block.completedAtSource.line,
   status:discovery.actualGainConfirmed?'confirmed':discovery.selectionConfirmed?'selection-observed':'discovery-unobserved',
   actualGainConfirmed:discovery.actualGainConfirmed===true,discoveryReceipt:discovery,
   ...(discovery.generatedAcquisitionReceipt?{generatedAcquisitionReceipt:discovery.generatedAcquisitionReceipt}:{}),
   arrivalSourceFrameId:block.frameId,originalReceiptPreserved:true,trainingLabel:false,
   scope:'later actual source-owned selected HAND payout linked to the original flight window; original record preserved'});
 }
 return rows;
}
function boundChoiceIntent(state,choice){
 const intent=targetIntents.get(state)?.get(intentKey(state,choice.sourceEntityId));
 return intent?.sourceCardId===choice.source&&equal(intent.context,runtime.observedStamp(state))?intent:null;
}
// Undefined leaves other delivery forms to the ordinary hand check.
// Null means this observed source transfer is still settling.
function selectedMinionPayout(state,choice,result,intent,cardFor){
 const p=intent.beforeAcquisition,owner=choice.playerId,
  selected=state.entities.get(result.selectedEntityId),cardId=result.selectedCardId;
 if(!selected||selected.cardId!==cardId||selected.tags.CONTROLLER!==owner||selected.tags.CARDTYPE!=='MINION'
  ||selected.tags.CREATOR!==choice.sourceEntityId)return undefined;
 const move=selected.zoneTransitions?.find(z=>z.cardId===cardId&&z.channel==='PowerTaskList'
  &&z.from==='SETASIDE'&&z.to==='HAND'&&z.line>p.watermark
  &&z.causes?.some(f=>f.type==='POWER'&&f.cardId===choice.source&&f.entityId===choice.sourceEntityId
   &&f.owner===owner&&f.line>p.watermark));
 if(!move)return undefined;
 const root=move.causes.findLast(f=>f.type==='POWER'&&f.entityId===choice.sourceEntityId&&f.cardId===choice.source),
  ledger=state.parser.lifeResourceLedger();
 if(ledger.frames.some(f=>f.frameId===root.frameId))return null;
 const payout={status:'payout-observed',actualGainConfirmed:true,arrivalEntityId:selected.id,arrivalZone:'HAND',arrivalLine:move.line};
 if(selected.tags.ZONE==='HAND')return {...payout,resultEntityIds:[selected.id]};
 const triples=_reqTripleReward(),q=triples.captureSelectedAcquisition(state,cardFor),
  merged=triples.verifySelectedMinionMerge(p,q,{
   root,checkers:ledger.identityFrames,arrival:{entityId:selected.id,cardId,arrivalLine:move.line},
   removedEntityId:intent.target?.row==='board'?intent.target.entityId:null,
  });
 return merged.confirmed?{...payout,resultEntityIds:merged.goldenIds,
  generatedAcquisitionReceipt:{...merged,status:'confirmed'}}:null;
}
function choiceReceipt(state,choice,outcome,cardFor){
 if(typeof cardFor!=='function')return null;
 const c=state.choiceHistory?.get(choice.id);
 if(c?.source===OPENING_HERO_POWER_ID)return openingPowerReplacement(state,c,outcome,cardFor);
 const trinkets=require('./trinket-specialists');
 if(c?.source===trinkets.lightOfRenewal.ID)
  return trinkets.lightOfRenewal.receipt(state,c,outcome,cardFor);
 if(c?.source===require('../data/current-visible-state').TRAVEL_VOUCHER)
  return trinkets.travelVoucher.receipt(state,c,outcome,cardFor);
 if(c?.source==='BG30_MagicItem_703t')
  return trinkets.mysteryCube.receipt(state,c,cardFor);
 const openingTrinket=require('./opening-trinket-discovery');
 if(openingTrinket.IDS.has(c?.source))return openingTrinket.selection(state,c,outcome,cardFor);
 const candlestick=trinkets.oldCandlestick.selection(state,c,outcome,cardFor);
 if(candlestick)return candlestick;
 if(c?.source==='BG34_330')return require('./spell-specialists').lockedDiscoveryReceipt.selection(state,c,outcome,cardFor);
 if(require('./dark-discovery').isGiftChoice(c?.source))
  return require('./dark-gift-settlement').trinketChoiceReceipt(state,c,outcome,cardFor);
 const flightIntent=c&&targetIntents.get(state)?.get(flightIntentKey(state,c.sourceEntityId));
 if(c?.source==='BG20_HERO_283p_t3'&&flightIntent)return passiveFlightSelection(state,c,outcome,cardFor,flightIntent);
 const discovery=require('./triple-discovery-receipt');
 if(c?.source===discovery.ID||discovery.isChoiceSpell(c?.source)
  ||discovery.isBattlecryDiscover(c?.source,state.parser?.clientBuild,state.parser?.gameType==='GT_BATTLEGROUNDS')
  ||require('./demon-play-growth').isDiscoverySource(c?.source,state.parser?.clientBuild,
   state.parser?.gameType==='GT_BATTLEGROUNDS'?'solo':null))
  return discovery.selection(state,c,outcome,cardFor);
 if(_reqDataEffects().HAND_KNOWN_SPELL_BINDINGS[c?.source]?.kind==='discover-minion')
  return require('./triple-discovery-receipt').selection(state,c,outcome,cardFor);
 const pot=require('./cookie-pot'),spec=c&&(specFor(c.source,service(cardFor),state.parser?.clientBuild)||spellDiscoverySpec(c.source,cardFor)
  // Cookie owns its counter/removal candidates; reuse only the selected
  // minion result contract after the actual source-bound offer appears.
  ||c.source===pot.ID&&pot.definition(cardFor(c.source))&&{policy:'minion'});if(!spec)return null;
 const result={schema:'hero-choice-result/v1',sourceEntityId:c.sourceEntityId,sourceCardId:c.source,choiceId:c.id,
  policy:spec.policy,status:'selection-unobserved',selectionConfirmed:false,actualGainConfirmed:false,
  ...(spec.policy==='hero-power'?{replacementConfirmed:false}:{}),
  actorConfidence:outcome?.actorConfidence??'unknown',scope:'actual-choice-result-and-owned-arrival-only'},auth=c.authoritativeResult,
  selected=_reqScoutChoiceChain().authoritativeIds(auth);
 if(c.gameId!==state.gameId||c.turn!==state.turn||c.playerId!==state.humanPlayer?.()?.playerId
  ||!integer(c.sourceEntityId)||c.sourceEntityId===0||!c.choicesComplete||c.offerConflict||c.clientConflict||c.resultConflict
  ||auth?.authoritative!==true||auth.id!==c.id||auth.sourceEntityId!==c.sourceEntityId||selected.length!==1
  ||c.countMin!==1||c.countMax!==1||!c.entityIds.includes(selected[0]))return result;
 if(spec.policy==='hero-power'&&(c.sourcePlayerId!=null&&c.sourcePlayerId!==c.playerId
  ||!_reqHeroPowerSelection().isHeroPowerChoice(c.cardIds.map(cardId=>({cardId})),cardFor)))return result;
 const index=c.entityIds.indexOf(selected[0]),cardId=c.cardIds[index],e=state.entities.get(selected[0]),owner=c.playerId;
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityId:selected[0],selectedCardId:cardId});
 if(spec.policy==='construct')return _reqPutricideConstruction().selectionReceipt(state,c,result,cardFor);
 const boundIntent=boundChoiceIntent(state,c),target=boundIntent?.target;
 if(spec.policy==='hero-power')return settleSpellPowerReplacement(state,c,result,boundIntent,cardFor);
 if(spec.policy==='shop'){
  const shopOwner=state.botPlayer?.()?.playerId,old=target&&state.entities.get(target.entityId),
   oldGone=!!target&&(!old||old.cardId!==target.cardId||old.tags.ZONE!=='PLAY'||old.tags.CONTROLLER!==target.controller),
   replacement=target?.row==='shop'&&oldGone&&[...state.entities.values()].find(e=>e.cardId===cardId
    &&e.tags.CONTROLLER===shopOwner&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
    &&e.tags.ZONE_POSITION===target.position);
  Object.assign(result,{destination:'shop',actualGainConfirmed:false,requiresPurchase:true,currentGoldGain:0});
  if(replacement)Object.assign(result,{status:'shop-replacement-observed',replacementConfirmed:true,
   replacementEntityId:replacement.id,targetEntityId:target.entityId,
   scope:'selected card observed in intended tavern slot; no owned hand card or free purchase claimed'});
  return result;
 }
 if(spec.policy==='secret'){
  const placed=require('./secret-power').observePlacement(state,c,selected[0],cardId,cardFor(c.source).dbfId);
  return placed?{...result,status:'payout-observed',actualGainConfirmed:true,arrivalEntityId:placed.entityId,arrivalZone:'SECRET',
   ...(placed.arrivalLine==null?{}:{arrivalLine:placed.arrivalLine,sourceFrameId:placed.sourceFrameId})}:result;
 }
 if(spec.policy==='minion'){
  if((spec.seasonBuddy||spec.kind==='discover-current-tribe-minion')&&!accepts(spec,{cardId},cardFor))return result;
  if(spec.seasonTier&&boundIntent?.discoverTier!=null&&!accepts(spec,{cardId},cardFor,boundIntent.discoverTier))return result;
  const payout=boundIntent?.beforeAcquisition&&selectedMinionPayout(state,c,result,boundIntent,cardFor);
  if(payout)Object.assign(result,payout);
  else if(payout===undefined&&e?.cardId===cardId&&e.tags.CONTROLLER===owner&&e.tags.ZONE==='HAND'&&e.tags.CARDTYPE==='MINION')
   Object.assign(result,{status:'payout-observed',actualGainConfirmed:true,arrivalEntityId:e.id,arrivalZone:'HAND'});
  if(target?.row==='board'){
   const old=state.entities.get(target.entityId);
   result.targetRemovedObserved=!old||old.cardId!==target.cardId||old.tags.ZONE!=='PLAY'||old.tags.CONTROLLER!==owner;
  }
 }else{
  const actor=state.entities.get(c.sourceEntityId),isActive=p=>p?.cardId===cardId
   &&p.tags.CONTROLLER===owner&&p.tags.ZONE==='PLAY'&&p.tags.CARDTYPE==='HERO_POWER';
  let active=[actor,e].find(isActive);
  if(!active&&spec.policy==='invocation'&&actor?.cardId===c.source&&actor.tags.CONTROLLER===owner
   &&actor.tags.ZONE==='SETASIDE'&&accepts(spec,{cardId},cardFor)){
   // The selected offer can be discarded while the power is installed on a new entity.
   active=[...state.entities.values()].find(p=>isActive(p)&&p.tagSnapshot?.gsPowerLines>=c.gsMark
    &&current.visible(p,{types:['HERO_POWER'],zones:['PLAY']})
    &&p.tags.CREATOR===c.sourceEntityId&&p.tags.LINKED_ENTITY===c.sourceEntityId
    &&p.tags.BACON_HERO_POWER_ACTIVATED===1);
  }
  if(active)Object.assign(result,{status:'scheduled-power-observed',activePowerEntityId:active.id,
   scope:'selected-power-observed; delayed payout or combat effect still unobserved'});
 }
 return result;
}
module.exports={KINDS,ARRIVAL_RULES,OPENING_HERO_POWER_ID,isHeroPowerDiscoverySpell,specFor,specForFacts,definition,inspect,buildCandidates,transitionDestroyed,pendingEntry,pendingBound,paymentEntry,validateAction,capture,
 heroSpellPowerScope,heroSpellArrivalCreator,heroMinionPowerScope,heroMinionArrivalCreator,heroMinionAcquisition,receipt,verify,choiceReceipt,
 captureSpellDiscovery,beginFlightReward,flightRewardReceipt,observeFlightRewardSource,
 seasonSpecialOffer,seasonSpecialReceipt,rankZergMutation,
 hasMinionDiscoveryPayout:(state,choice)=>!!boundChoiceIntent(state,choice)?.beforeAcquisition};
