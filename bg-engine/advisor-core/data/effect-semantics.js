'use strict';
const _modCardCatalog = require('./card-catalog.json');
const _reqTurnTrinketRules = () => require('./turn-trinket-rules');
const _reqCurrentScriptSlots = () => require('./current-script-slots');
const _modTavernSpellMechanisms = require('./tavern-spell-mechanisms.json');
const _modMinionMechanisms = require('./minion-mechanisms.json');
const {fingerprint}=require('../shared/canonical');
const {resolveCardFacts}=require('./card-record');
const {physicalPlayRule}=require('./physical-play-rules');
const {questRule,bindQuestRaceSlots}=require('./battleground-quest-rules');
const plain=s=>String(s||'').replace(/<[^>]*>|\[x\]|\s/g,'');
function statPairsFromText(text){return [...plain(text).matchAll(/\+(\{\d+\}|\d+)\/\+(\{\d+\}|\d+)/g)].map(m=>({attack:m[1],health:m[2]}));}
function compilePhysicalPlay(result,rule,printed,live){
 const {payout,sourceType,race,keyword,counter,onAcquire,rewardTierSlot,unresolved=[]}=rule;
 const {triggers,effects,unknown}=result,source=sourceType==='MINION'?'owned-board-minion':'owned-trinket',
  physicalPlay={event:'minion-played',owner:'self',from:'HAND',source,
   ...(race?{effectiveTypes:[race,'ALL']}:{}),...(keyword?{requiredKeyword:keyword}:{})};
 const printedAmount=value=>({value,slot:null,basis:'printed-literal'});
 const scriptAmount=slot=>{
  const n=(live?live.current?.scriptSlots:printed.scriptSlots)?.[slot-1],value=Number.isSafeInteger(n)&&n>=0?n:null;
  if(value===null)unknown.push('current-physical-play-script-slot-unobserved');
  return {value,slot,basis:live?'current-script-slot':'printed-default'};
 };
 if(counter?.currentSlot!=null){
  const remaining=scriptAmount(counter.currentSlot),threshold=counter.thresholdSlot==null
   ?printedAmount(counter.threshold):scriptAmount(counter.thresholdSlot),cap=counter.kind==='turn_cap';
  result.counter={kind:counter.kind,remaining,threshold,step:-1,reset:cap?'owner-turn-start':'on-payout'};
  if(cap)result.limits={perTurn:counter.threshold,reset:'owner-turn-start'};
  physicalPlay.counter={event:cap?'unspent-use':'countdown-completes',slot:counter.currentSlot};
 }
 triggers.push(physicalPlay);
 result.targets={owner:'self',zone:'PLAYER',selector:'resource-bank',requiresCurrentLegalOptions:false};
 result.duration='until-consumed';
 let effect;
 if(payout.op==='ACQUIRE_CARD'){
  const fixed=payout.generatedDbfId!=null;
  result.random=!fixed;result.duration='immediate';
  result.targets={owner:'self',zone:'HAND',selector:'available-capacity',requiresCurrentLegalOptions:false};
  effect={operation:fixed?'generate-card':'generate-cards',destination:'HAND',count:payout.count,
   rewardPool:payout.kind,...(fixed?{generatedDbfId:payout.generatedDbfId}:{random:true}),
   ...(rewardTierSlot?{rewardTier:scriptAmount(rewardTierSlot),afterPayout:'improve-reward-tier'}:{})};
 }else if(payout.op==='MODIFY_STATS'){
  result.duration='permanent';
  result.targets={owner:'self',zone:'HAND',selector:'leftmost-minion-after-play',count:1,requiresCurrentLegalOptions:false};
  effect={operation:'add-stats',attack:printedAmount(payout.attack),health:printedAmount(payout.health)};
 }else if(payout.kind==='free-refresh'){
  effect={operation:'gain-free-refreshes',count:payout.amount};
 }else{
  effect={operation:payout.kind==='spell-purchase-discount'?'discount-next-tavern-spell-purchase':'discount-next-refresh',
   amount:printedAmount(payout.amount),uses:payout.uses??1,currency:'gold'};
 }
 effects.push({...effect,trigger:physicalPlay.event,targets:result.targets,duration:result.duration,sequence:0});
 if(onAcquire){
  triggers.push({event:'trinket-acquired',owner:'self',source});
  effects.push({...effects[0],trigger:'trinket-acquired',sequence:1});
 }
 const slotsUnknown=unknown.length>0;
 unknown.push(...unresolved);
 if(result.random)unknown.push('random-outcome');
 result.semanticStatus=unresolved.length?'partial':'resolved';
 result.forecastStatus=unresolved.length||slotsUnknown?'unknown':'requires-current-physical-play-context';
 result.executionStatus='passive-trigger';
 result.receiptStatus='requires-observed-source-linked-result';
 result.runtimeRequirements=['owned-active-play-listener','observed-physical-hand-play',
  ...(result.counter?['current-script-counter']:[]),
  ...(payout.op==='ACQUIRE_CARD'?['post-play-hand-capacity','actual-reward-arrival']:[]),
  ...(payout.op==='MODIFY_STATS'?['post-play-hand-order']:[]),
  ...(payout.op==='ECONOMY'?['actual-grant-or-price-change']:[])];
 result.effectId=fingerprint({cardId:result.cardId,rulesetId:result.rulesetId,text:printed.templateText??printed.text,rule});
 result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,counter:result.counter});
 return result;
}
function compileQuestRule(result, rule, printed, live) {
 const { kind, event, filter, counterMode = 'qualifying-events', literalTotal, unresolved = [] } = rule;
 const { triggers, effects, unknown } = result;
 const number = (tag, field, min = 1) => {
  const raw = live?.current?.[field], value = Number.isSafeInteger(raw) && raw >= min ? raw : null;
  if (value === null) unknown.push(field + '-unobserved');
  return { tag, value, basis: 'current-tag' };
 };
 const trigger = { event, owner: 'self' };
 const add = (operation, trigger, fields = {}) => effects.push({ operation, trigger, ...fields, sequence: effects.length });
 const offer = (offerKind, offerCount) => ({
  kind: offerKind, required: 1, offerCount: offerCount ?? null, requiresCurrentLegalOptions: true,
 });
 const progressEvent = 'quest-progress-reaches-total';
 const setCounter = mode => {
  const printedTotal = printed.rawTags?.QUEST_PROGRESS_TOTAL;
  result.counter = { mode, current: number('QUEST_PROGRESS', 'questProgress', 0),
   total: { ...number('QUEST_PROGRESS_TOTAL', 'questProgressTotal'),
    printedDefault: Number.isSafeInteger(printedTotal) && printedTotal > 0 ? printedTotal : null },
   ...(literalTotal != null ? { literalTotal } : {}) };
 };
 result.targets = { owner: 'self', zone: 'PLAYER', requiresCurrentLegalOptions: false };
 result.duration = 'match';
 result.random = false;
 result.executionStatus = 'passive-trigger';
 result.receiptStatus = 'requires-observed-quest-or-reward-event';
 switch (kind) {
  case 'quest-objective': {
   const { anyRaceSlots, ...condition } = filter ?? {};
   if (anyRaceSlots) {
    condition.anyRace = bindQuestRaceSlots(anyRaceSlots, printed, live);
    if (condition.anyRace.some(r => r.value === null)) unknown.push('quest-required-races-unobserved');
   }
   trigger.condition = condition;
   setCounter(counterMode);
   add('update-quest-progress', event, { mode: counterMode, valueFrom: counterMode === 'paid-gold'
    ? 'actually-paid-gold' : counterMode === 'current-board-attack-total' ? 'sum-current-friendly-board-attack' : 'qualifying-event-count' });
   if (literalTotal == null) {
    const reward = number('QUEST_REWARD_DATABASE_ID', 'questRewardDbfId');
    result.reward = reward;
    triggers.push({ event: progressEvent, owner: 'self', scope: 'same-quest-entity' });
    add('grant-linked-quest-reward', progressEvent, { destination: 'PLAYER', reward, removesQuest: true });
   }
   break;
  }
  case 'quest-selection-countdown':
   setCounter('elapsed-owner-turns');
   add('update-quest-progress', event, { mode: 'elapsed-owner-turns', valueFrom: 'qualifying-event-count' });
   triggers.push({ event: progressEvent, owner: 'self', scope: 'same-quest-setup-entity' });
   result.choice = offer('quest', rule.offerCount);
   add('offer-quest-choice', progressEvent, { choice: result.choice });
   break;
  case 'choose-quest-reward-pair':
   result.choice = offer('quest-reward-pair');
   add('choose-paired-quest-and-reward', event, { choice: result.choice });
   result.executionStatus = 'selection-requires-live-options';
   break;
  case 'enable-quests':
   add('enable-quests-and-rewards', event, { scope: 'match' });
   break;
  case 'golden-buddy-quest':
   triggers.push({ event: 'match-initialization', owner: 'self' }, { event: 'selected-quest-completed', owner: 'self' });
   result.choice = offer('quest');
   add('disable-buddy-button', 'match-initialization');
   trigger.condition = { round: rule.firstRound };
   add('offer-quest-choice', event, { choice: result.choice });
   add('grant-golden-hero-buddy', 'selected-quest-completed', { identityFrom: 'selected-hero-buddy', golden: true });
   break;
  case 'recurring-quest-reward-choice':
   trigger.condition = { minimumRound: rule.firstRound };
   result.choice = offer('quest-reward', rule.offerCount);
   add('offer-quest-reward-choice', event, { choice: result.choice, repeats: 'every-owner-turn' });
   break;
 }
 triggers.unshift(trigger);
 const currentUnobserved = unknown.length > 0;
 unknown.push(...unresolved);
 result.semanticStatus = unresolved.length ? 'partial' : 'resolved';
 result.forecastStatus = currentUnobserved || unresolved.length ? 'unknown' : 'requires-current-quest-event';
 result.effectId = fingerprint({ cardId: result.cardId, rulesetId: result.rulesetId, text: printed.templateText ?? printed.text, rule });
 result.instanceHash = fingerprint({ effectId: result.effectId, triggers, effects, counter: result.counter });
 return result;
}
function compileBoundRule(result, rule, printed, live) {
 const { semanticUnresolved=[], observationRequired=[], ...fields }=rule;
 const bind=value=>{
  if(Array.isArray(value))return value.map(bind);
  if(!value||typeof value!=='object')return value;
  if(value.basis==='current-script-slot'&&Number.isInteger(value.slot)){
   const slot=live?.current?.scriptSlots?.[value.slot-1],
    seen=slot??(live?.tags&&typeof live.tags==='object'?_reqCurrentScriptSlots().read(live,value.slot).value:null);
   return Number.isSafeInteger(seen)&&seen>=0?{...value,value:seen}:value;
  }
  return Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,bind(entry)]));
 };
 const bound=live?bind(fields):fields;
 Object.assign(result, bound);
 result.semanticStatus=semanticUnresolved.length?'partial':'resolved';
 result.forecastStatus=semanticUnresolved.length?'unknown':'requires-current-effect-context';
 result.targets=fields.targets??{selector:'per-effect'};
 result.duration=fields.duration??'per-trigger';
 result.executionStatus=fields.executionStatus??'passive-trigger';
 result.receiptStatus=fields.receiptStatus??'requires-observed-source-linked-result';
 result.runtimeRequirements=[...observationRequired];
 result.unknown.push(...semanticUnresolved);
 result.effectId=fingerprint({cardId:result.cardId,rulesetId:result.rulesetId,text:printed.templateText??printed.text});
 result.instanceHash=fingerprint({effectId:result.effectId,fields:bound});
 return result;
}

function compileTurnTrinket(result, rule, printed, flow = {}) {
 const { requiredObservation, ...authored } = rule;
 const { forecastStatus, ...runtime } = flow;
 const compiled = compileBoundRule(result, { ...authored, ...runtime,
  observationRequired: ['current-trinket-source', 'observed-source-linked-result', ...requiredObservation],
 }, printed);
 if (forecastStatus && compiled.semanticStatus === 'resolved') compiled.forecastStatus = forecastStatus;
 return compiled;
}

function recruitControlRule(cardId,facts,live) {
 const p=facts.printed;
 if(p.set!=='BATTLEGROUNDS'||!['GAME_MODE_BUTTON','MOVE_MINION_HOVER_TARGET'].includes(p.type))return null;
 const fixed=_modCardCatalog.records[cardId],kind=require('../actions').recruitControlKind(cardId);
 if(!kind||!fixed||facts.identity.dbfId!==fixed.identity.dbfId||p.type!==fixed.printed.type
  ||(p.templateText??p.text)!==(fixed.printed.templateText??fixed.printed.text)||p.tier!==fixed.printed.tier)return null;
 const trigger={event:'recruit-control-used',owner:'self',actionKind:kind},triggers=[trigger],
  observationRequired=['fresh-client-options','current-recruit-phase'];
 const currentCost=live?.current?.cost,
  quote=Number.isSafeInteger(currentCost)&&currentCost>=0?currentCost:null;
 const cost=(kind==='freeze'||kind==='sell')?{type:'none',value:0}
  :{type:'current-action-payment',value:kind==='buy'?null:quote,printedDefault:kind==='buy'?null:fixed.printed.cost};
 let targets,effect,random=false,limits;
 switch(kind){
  case 'buy':
   targets={owner:'tavern',zone:'SHOP',type:cardId.endsWith('_Spell')?'BATTLEGROUND_SPELL':'MINION',count:1};
   effect={operation:'buy-shop-card',destination:'HAND',acquisition:'current-hand-capacity-and-triple-rules'};
   observationRequired.push('current-purchase-price-and-currency','observed-arrival-or-merge');break;
  case 'sell':
   targets={owner:'self',zone:'BOARD',type:'MINION',count:1};
   effect={operation:'sell-friendly-minion',proceedsFrom:'current-entity-sell-value',resolve:'owned-sale-callbacks'};
   observationRequired.push('current-sell-value','observed-leave-and-resource-change');break;
  case 'refresh':
   targets={owner:'tavern',zone:'SHOP'};
   effect={operation:'refresh-tavern',usesPool:'current-lobby-and-tavern-tier'};
   random=true;observationRequired.push('current-refresh-price-and-currency','observed-new-shop');break;
  case 'freeze':
   targets={owner:'tavern',zone:'SHOP'};
   effect={operation:'set-tavern-freeze',desiredStateFrom:'current-selected-action'};
   observationRequired.push('current-freeze-state','observed-new-freeze-state');break;
  case 'techUp':
   targets={owner:'self',zone:'PLAYER'};
   effect={operation:'increase-tavern-tier',from:p.tier-1,to:p.tier};
   observationRequired.push('current-upgrade-price','observed-tavern-tier');break;
  case 'darkGift': {
   const {BUTTON_RULE:rule,DISCOVERY_SOURCE}=require('../brain/dark-discovery');
   const {discoverOfferPolicy:policy,publishedPairExclusions}=require('./dark-gift-mechanisms.json');
   const slots=live?.current?.scriptSlots??[];
   targets={owner:'self',zone:'PLAYER'};
   trigger.condition={minimumRound:rule.firstRound};
   limits={perTurn:1,perMatch:rule.maxUses,reset:'next-owner-recruit',readinessTag:rule.readinessTag};
   effect={operation:'offer-dark-discovery',offerCount:rule.offerCount,rewardCount:rule.rewardCount,
    gainDarkGift:true,differentGiftPerOffer:true,choiceSourceCardId:DISCOVERY_SOURCE,
    tiers:{minimum:slots[rule.minTierSlot-1]??null,maximum:slots[rule.maxTierSlot-1]??null,readSlots:[rule.minTierSlot,rule.maxTierSlot]},
    usesRemaining:slots[rule.usesSlot-1]??null,usesSlot:rule.usesSlot,
    publishedMinionOffers:policy.publishedMinions,publishedPairExclusions,
    majorityTypeOffer:{fromRound:policy.fromRound,minimum:policy.minimumMajorityTypeChoices,
     earlierRound:policy.earlierRound}};
   random=true;
   observationRequired.push('current-button-price-tiers-and-exhaustion','source-bound-choice-and-dark-gift-arrival');break;
  }
 }
 targets={...targets,requiresCurrentLegalOptions:true};
 return {triggers,targets,effects:[{...effect,trigger:trigger.event,targets,sequence:0}],cost,random,
  duration:'immediate',executionStatus:'requires-current-legal-option',...(limits?{limits}:{}),observationRequired};
}

function darkDiscoveryChoiceRule(facts) {
 const {DISCOVERY_SOURCE,BUTTON,BUTTON_RULE}=require('../brain/dark-discovery');
 const p=facts.printed,fixed=_modCardCatalog.records[DISCOVERY_SOURCE];
 if(facts.identity?.cardId!==DISCOVERY_SOURCE||facts.identity.dbfId!==fixed.identity.dbfId||p.type!=='SPELL'
  ||p.set!=='BATTLEGROUNDS'||(p.templateText??p.text)!==fixed.printed.templateText||p.rawTags?.DISCOVER!==1)return null;
 const opened='source-linked-dark-discovery-opened',selected='authoritative-dark-discovery-selection';
 return {
  triggers:[{event:opened,owner:'self'},{event:selected,owner:'self'}],
  effects:[
   {operation:'offer-paired-minion-and-dark-gift',trigger:opened,offersFrom:'current-server-choice',
    buttonSource:{cardId:BUTTON,offerCount:BUTTON_RULE.offerCount},usesParentOfferRules:true},
   {operation:'deliver-selected-minion',trigger:selected,count:1,destination:'HAND',mayMerge:true},
   {operation:'apply-selected-dark-gift',trigger:selected,giftFrom:'selected-offer-pair',
    recipient:'owned-selected-minion-or-merged-result',purpose:'gift-specific-effect'},
  ],
  random:true,duration:'until-choice-settled',executionStatus:'server-created-choice-source',
  observationRequired:['actual-creator-and-owned-choices','authoritative-selected-entity',
   'observed-owned-arrival-or-merge','independent-gift-application'],
 };
}

function compileEffect(cardId,{facts=null,live=null,ruleset=null,context=null,catalog=null,clientBuild=null}={}){
 if(clientBuild==null && facts?.availability?.rulesetId==='hsdata-260747-37.2.2')clientBuild=260747;
 if(clientBuild!=null){
  const season=require('./season-card-data').seasonCardData(clientBuild);
  catalog??=season?.catalog;ruleset??=season?.ruleset;
 }
 facts??=resolveCardFacts(cardId,{catalog});const printed=facts.printed||{},text=plain(printed.templateText??printed.text),own=new Set(printed.mechanics||[]),unknown=[],triggers=[],effects=[];
 const records=(catalog??_modCardCatalog).records;
 const result={schema:'bg-effect-ir/v1',cardId,rulesetId:ruleset?.id??facts.availability?.rulesetId??null,
  semanticStatus:'unsupported',forecastStatus:'unknown',executionStatus:'unverified-flow',receiptStatus:'unverified',
  sourceReferences:facts.provenance?.['printed.templateText']||facts.provenance?.['printed.text']||[],referencedTags:printed.referencedTags||[],triggers,effects,unknown,
  targets:{owner:/友方/.test(text)?'friendly':'legal-option',zone:/酒馆/.test(text)?'SHOP':/手牌/.test(text)?'HAND':'BOARD',race:/鱼人/.test(text)?'MURLOC':/机械/.test(text)?'MECH':/亡灵/.test(text)?'UNDEAD':null,count:/所有|全部/.test(text)?'all':1,requiresCurrentLegalOptions:true},
  limits:{perTurn:/每回合一次/.test(text)?1:null,reset:/每回合一次/.test(text)?'turn-start':null},random:/随机|发现/.test(text),
  cost:{type:'none',value:0,basis:'trigger-has-no-explicit-paid-activation'},stacking:{mode:'ordered-operations',extraTriggers:'unmodeled-unless-explicit'},duration:'unknown'};
 if(facts.status==='conflict'){result.semanticStatus='conflict';unknown.push('conflicting-card-facts');return result;}
 if(printed.templateText==null&&printed.text==null){result.semanticStatus='unknown';unknown.push('card-text-unavailable');return result;}
 if(live&&live.cardId!==cardId){result.semanticStatus='conflict';unknown.push('live-card-identity-mismatch');return result;}
 const revised=require('./season15-hero-effects').season15HeroEffect(facts,live,require('./battleground-hero-economy-rules').heroEconomyRule)
  ??require('./season15-revised-effects').revisedEffect(facts);
 if(revised)return compileBoundRule(result,revised,printed,live);
 const control=recruitControlRule(cardId,facts,live);
 if(control)return compileBoundRule(result,control,printed,live);
 if(cardId==='BG36_MidGameEffect_010'){
  const choiceRule=darkDiscoveryChoiceRule(facts);
  if(choiceRule)return compileBoundRule(result,choiceRule,printed,live);
 }
 const turnLayer=require('./attachment-stat-rules').turnLayerRule(cardId,facts.identity,printed,live);
 if(turnLayer)return compileBoundRule(result,turnLayer,printed,live);
 const choiceBranch=facts.identity?.cardId===cardId&&printed.type==='SPELL'&&
  require('./choice-branch-rules').choiceBranchRule(printed,facts.identity);
 if(choiceBranch)return compileBoundRule(result,choiceBranch,printed,live);
 const battlecruiser=facts.identity?.cardId===cardId&&require('./battlecruiser-upgrade-rules').battlecruiserRule(facts,live);
 if(battlecruiser)return compileBoundRule(result,battlecruiser,printed,live);
 const endResources=printed.type==='MINION'&&facts.identity?.cardId===cardId&&
  require('./end-turn-resource-rules').endTurnResourceRule(printed,facts.identity);
 if(endResources)return compileBoundRule(result,endResources,printed,live);
 const discardGold=facts.identity?.cardId===cardId&&require('../brain/opening-discard-income')
  .amount(cardId,facts.identity.dbfId,printed.type,printed.templateText??printed.text);
 if(discardGold)return compileBoundRule(result,{
  triggers:[{event:'turn-start',owner:'self'}],duration:'while-source-active',
  targets:{owner:'self',zone:'HAND',cardType:'SPELL',count:1,requiresCurrentLegalOptions:false},
  effects:[{operation:'discard-card',count:1,from:'HAND',requiresDiscardableSpell:true,selection:'owner-start-client-choice-of-instance'},
   {operation:'gain-gold',amount:discardGold,condition:'one-spell-discarded-by-this-source'}],
  semanticUnresolved:['opening-discard-client-selection-rule-unobserved'],
  observationRequired:['post-expiry-hand','source-linked-discard-and-opening-money'],
 },printed,live);
 const openingIncome=facts.identity?.cardId===cardId&&require('../brain/scheduled-trinket-income')
  .minionDefinition(cardId,facts.identity.dbfId,printed.type,printed.templateText??printed.text);
 if(openingIncome)return compileBoundRule(result,{
  triggers:[{event:'own-turn-start'}],duration:'while-source-active',
  targets:{owner:'self',zone:'PLAYER',count:1,requiresCurrentLegalOptions:false},
  effects:[{operation:'gain-gold',amount:openingIncome.gold,when:'own-turn-start'},
   {operation:'gain-gold',amount:openingIncome.gold,when:'own-turn-start',
    condition:openingIncome.perGolden?{kind:'for-each-friendly-golden-minion',includeSource:true}:
     {kind:'at-least-friendly-race-count',race:'PIRATE',count:openingIncome.pirateThreshold,includeAllRaces:true}}],
  observationRequired:['active-source-and-retained-opening-cohort','source-linked-current-player-gold-delta'],
 },printed,live);
 const heroIdentity=printed.type==='HERO'&&facts.identity?.cardId===cardId
  ?require('./battleground-hero-identity').heroIdentityRule(facts,catalog??_modCardCatalog):null;
 if(heroIdentity)return compileBoundRule(result,heroIdentity,printed,live);
 const automaticGem=cardId==='BG20_GEM_No_Impact'&&require('./blood-gem-family').automaticApplicationRule(facts);
 if(automaticGem)return compileBoundRule(result,automaticGem,printed,live);
 if(!text&&printed.type!=='MINION'){
  const attachment=printed.type==='ENCHANTMENT'&&require('./enchantment-state-rules').enchantmentStateRule(cardId,facts);
  if(attachment)return compileBoundRule(result,attachment,printed,live);
  result.semanticStatus='unknown';result.forecastStatus='unknown';unknown.push('blank-description-not-mechanism-proof');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort()});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});return result;
 }
 const physicalPlay=physicalPlayRule(printed);
 if(physicalPlay)return compilePhysicalPlay(result,physicalPlay,printed,live);
 const quest=questRule(printed);
 if(quest)return compileQuestRule(result,quest,printed,live);
 const minionDiscover=require('./effects').HAND_KNOWN_SPELL_BINDINGS[cardId];
 if(minionDiscover?.kind==='discover-minion'&&!minionDiscover.sameTurnPlayDeath&&!_modTavernSpellMechanisms.rules[cardId]
  &&facts.identity?.cardId===cardId&&facts.identity.dbfId===minionDiscover.dbfId&&printed.type==='BATTLEGROUND_SPELL'
  &&printed.set==='BATTLEGROUNDS'&&(printed.templateText??printed.text)===minionDiscover.text){
  const count=minionDiscover.discoveriesPerCast??1;
  return compileBoundRule(result,{triggers:[{event:'cast-spell'}],duration:'immediate',
   targets:{owner:'self',zone:'HAND',cardType:'MINION',count,requiresCurrentLegalOptions:true},
   effects:[{operation:'discover-minion',count,destination:'HAND',fixedTier:minionDiscover.fixedTier??null,
    keyword:minionDiscover.filter??null,selection:'owner-chooses-from-observed-offer',respectHandCapacity:true}],
   observationRequired:['source-bound-client-offers','selected-owned-minion-arrivals']},printed,live);
 }
 const dynamicSpellcraft=printed.type==='SPELL'&&facts.identity?.cardId===cardId
  ?require('./current-spellcraft').tokenSemanticRule(facts):null;
 if(dynamicSpellcraft)return compileBoundRule(result,dynamicSpellcraft,printed,live);
 const eggs=require('../brain/hand-transform-lifecycle');
 if([eggs.SCROLL_ANOMALY,eggs.EVOLUTION_SCROLL,eggs.EVOLUTION_MARK].includes(cardId)){
  const fixed=_modCardCatalog.records[cardId],gift=cardId===eggs.SCROLL_ANOMALY;
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==fixed.identity.dbfId
   ||printed.type!==fixed.printed.type||printed.set!==fixed.printed.set
   ||(printed.templateText??printed.text)!==fixed.printed.templateText){
   result.semanticStatus='conflict';unknown.push('evolution-scroll-definition-conflict');
  }else{
   result.semanticStatus='partial';result.duration=gift?'on-each-owner-turn-start':'while-held';
   result.forecastStatus=gift?'one-requested-scroll; hand-arrival-unobserved':'future-same-hand-slot; spell-identity-unobserved';
   result.executionStatus='passive-trigger';
   result.receiptStatus=gift?'source-linked-hand-arrival':'same-entity-applied-tavern-spell-form';
   result.targets={owner:'self',zone:'HAND',count:1};
   triggers.push({event:'owner-turn-start',...(gift?{}:{whileIn:'HAND'})});
   effects.push(gift?{operation:'generate-card',cardId:eggs.EVOLUTION_SCROLL,count:1,destination:'HAND',sequence:0}
    :{operation:'transform-spell',resultType:'tavern-spell',tierGain:1,destination:'HAND',usesOriginalSlot:true,sequence:0});
   unknown.push('natural-gift-and-evolution-order-unverified');
   if(!gift){result.random=true;unknown.push('first-tier-cap-and-random-pool-unverified');}
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration});return result;
 }
 if(eggs.isEgg(cardId)){
  const rule=printed.type==='MINION'&&printed.set==='BATTLEGROUNDS'&&facts.identity?.cardId===cardId
   &&eggs.eggRule(cardId,facts.identity.dbfId,printed.templateText??printed.text,printed.scriptSlots);
  if(!rule){result.semanticStatus='conflict';unknown.push('egg-definition-conflict');}
  else{
   const battlecry=rule.trigger==='battlecry';
   result.semanticStatus='partial';
   result.forecastStatus=battlecry?'observed-minion-play; chosen-golden-form-unobserved':'observed-hand-countdown; chosen-form-unobserved';
   result.executionStatus=battlecry?'legal-minion-play; selection-live-pending':'passive-trigger; selection-live-pending';
   result.receiptStatus='observed-choice-and-applied-in-place-or-source-linked-form';
   result.duration=battlecry?'permanent':'owner-turn-countdown';
   result.targets={owner:'self',zone:'source-zone',count:1};
   result.choice={kind:'choose-transformation',required:1,offerCount:rule.optionCount??null,
    tier:rule.tier,race:rule.race??null,golden:rule.goldenOnly};
   triggers.push(battlecry?{event:'battlecry'}:{event:'owner-turn-countdown',slot:1,
    remaining:_reqCurrentScriptSlots().read(live,1).value,baseTurns:rule.baseDuration});
   effects.push({operation:'transform-minion',destination:'source-zone',usesOriginalSlot:true,
    sourceZonesForObservation:rule.zones,selection:'current-accepted-choice',sequence:0});
   unknown.push('natural-timing-pool-and-attachment-retention-unverified');
   if(rule.durationSlot)unknown.push('greater-portrait-one-turn-exception-requires-origin');
   if(!battlecry&&rule.zones.includes('PLAY'))unknown.push('board-countdown-timing-unverified');
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration});return result;
 }
 if(cardId===eggs.OLD_SOUL||cardId===eggs.GOLDEN_SOUL){
  const fixed=_modCardCatalog.records[cardId];
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==fixed.identity.dbfId
   ||printed.type!==fixed.printed.type||printed.set!==fixed.printed.set
   ||(printed.templateText??printed.text)!==fixed.printed.templateText||printed.scriptSlots?.[1]!==15){
   result.semanticStatus='conflict';unknown.push('old-soul-definition-conflict');
  }else if(cardId===eggs.GOLDEN_SOUL){
   result.semanticStatus='resolved';result.forecastStatus='no-triggered-effect';
  }else{
   result.semanticStatus='partial';result.forecastStatus='held-counter-and-golden-identity-in-fixed-combat';
   result.executionStatus='passive-trigger';result.receiptStatus='natural-held-counter-and-form-pending';
   result.duration='while-held-until-golden';
   result.targets={owner:'self',zone:'HAND',count:1};
   triggers.push({event:'friendly-minion-died',whileIn:'HAND',slot:1,
    remaining:_reqCurrentScriptSlots().read(live,1).value,baseDeaths:15});
   effects.push({operation:'transform-minion',resultCardId:eggs.GOLDEN_SOUL,whenRemaining:0,
    destination:'HAND',usesOriginalSlot:true,sequence:0});
   unknown.push('natural-gilding-and-modified-stat-retention-unobserved');
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration});return result;
 }
 const deferredApi=require('../brain/deferred-gold-primary'),deferredRule=deferredApi.RULES[cardId]??deferredApi.PARENTS[cardId];
 if(deferredRule){
  const fixed=_modCardCatalog.records[cardId];
  const fixedNextTurn=Number.isSafeInteger(deferredRule.amount)&&(deferredRule.dueIn??1)===1;
  const observedBusker=clientBuild===260747&&cardId==='BG34_Giant_001';
  const boundNextTurn=fixedNextTurn||observedBusker;
  const registry=[_modTavernSpellMechanisms,_modMinionMechanisms].find(r=>r.rules[cardId]);
  if(registry){result.mechanismRegistry=registry.schema;result.mechanismRegistryHash=fingerprint(registry.rules[cardId]);
   if(!boundNextTurn)unknown.push('native-forecast-positive-negative-cases-unverified');}
  if(facts.identity?.cardId!==cardId||facts.identity?.dbfId!==fixed.identity.dbfId||printed.type!==fixed.printed.type||printed.set!==fixed.printed.set
   ||fixed.printed.scriptSlots.some((n,i)=>(printed.scriptSlots?.[i]??null)!==n)
   ||(printed.templateText??printed.text)!==fixed.printed.templateText){
   result.semanticStatus='conflict';unknown.push('deferred-gold-definition-conflict');
  }else{
   result.semanticStatus=boundNextTurn?'resolved':'partial';result.forecastStatus='conditional-time-indexed-income-never-spendable-now';
   result.executionStatus=observedBusker?'shared-play-current-options':'shared-play-or-activate-current-options-live-pending';
   result.receiptStatus=deferredRule.kind==='choose'?'current-chosen-branch-and-scheduling-counter; two-turn-pending-unbound'
    :observedBusker?'owned-source-deposit-and-recruit-opening-payment'
    :(deferredRule.dueIn??1)===1?'actual-player-future-gold-counter-required':'two-turn-pending-enchantment-unbound';
   result.cost={type:'gold',value:null,basis:'current-source-cost; passive-battlecry-no-extra-fee'};
   result.duration='scheduled-owner-turn';result.targets={owner:'self',zone:'PLAYER',count:1,requiresCurrentLegalOptions:true};
   triggers.push({event:deferredRule.kind==='choose'?'minion-choose-one':deferredRule.kind==='battlecry'?'physical-minion-battlecry':deferredRule.kind==='activate'?'activate':'spell-played'});
   if(deferredRule.kind==='choose'){
    const branches=['t','t2'].map(suffix=>({cardId:cardId+suffix,...deferredApi.RULES[cardId+suffix],dueIn:deferredApi.RULES[cardId+suffix].dueIn??1}));
    result.choice={kind:'choose-one',required:1,branches,bothCondition:'current-shared-choose-mode-entitlement'};
    effects.push({operation:'choose-one',branches,mutuallyExclusive:true,simultaneousOnlyWithObservedEntitlement:true,
     currentSpendableGold:0,valuationOwner:'scheduled-trinket-income'});
    unknown.push('two-turn-pending-enchantment-quantity-and-age-unbound','natural-parent-choice-OCR-and-receipt-live-pending');
   }else effects.push({operation:'schedule-gold',amount:deferredRule.amount??null,slot:deferredRule.slot??null,
    dueIn:deferredRule.dueIn??1,currentSpendableGold:0,repeatOwner:deferredRule.kind==='battlecry'?'shared-battlecry-repeat':'shared-cast-or-activation',
    valuationOwner:'scheduled-trinket-income',receipt:'player-BACON_PLAYER_EXTRA_GOLD_NEXT_TURN'});
   if(boundNextTurn){
    result.runtimeRequirements=['confirmed-source-bound-next-turn-gold-counter','observed-opening-income-and-gold-cap'];
   }else{
    unknown.push('actual-future-payment-and-gold-cap-reconciliation-unclosed','natural-input-and-counter-lifecycle-live-pending');
   }
   if((deferredRule.dueIn??1)===2)unknown.push('two-turn-pending-enchantment-quantity-and-age-unbound');
   if(deferredRule.combatDeathrattle){
    triggers.push({event:'combat-deathrattle'});
    effects.push({operation:'schedule-gold',trigger:'combat-deathrattle',amount:null,slot:deferredRule.slot,
     dueIn:1,currentSpendableGold:0,repeatOwner:'fixed-sdk-deathrattle',valuationOwner:'combat-resources'});
    if(!observedBusker)unknown.push('natural-combat-deathrattle-scheduling-and-payment-unobserved');
   }
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration});return result;
 }
 const tribal=require('../brain/tribal-battlecry');
 if(['BG21_004','BG21_004_G'].includes(cardId)){
  const fixed=_modCardCatalog.records[cardId],minionRegistry=_modMinionMechanisms,minionRule=minionRegistry.rules[cardId],
   golden=cardId==='BG21_004_G';
  if(minionRule){
   result.mechanismRegistry=minionRegistry.schema;result.mechanismRegistryHash=fingerprint(minionRule);
   unknown.push('native-forecast-positive-negative-cases-unverified');
  }
  if(!fixed||facts.identity?.cardId!==cardId||facts.identity?.dbfId!==fixed.identity.dbfId
   ||printed.type!==fixed.printed.type||printed.set!==fixed.printed.set
   ||fixed.printed.scriptSlots.some((n,i)=>(printed.scriptSlots?.[i]??null)!==n)
   ||(printed.templateText??printed.text)!==fixed.printed.templateText){
   result.semanticStatus='conflict';result.forecastStatus='unknown';unknown.push('minion-source-binding-mismatch');
  }else{
   result.semanticStatus=golden?'partial':'resolved';result.forecastStatus='current-existing-source-demon-play-complete-consume-worlds';result.random=true;
   result.executionStatus='automatic-after-demon-play-shared-physical-transition';result.receiptStatus='owned-and-tavern-departure-current-frame-natural-live-pending';
   result.duration='permanent';triggers.push({event:'minion-played',effectiveTypes:['DEMON','ALL'],sourceAlreadyOnBoard:true});
   result.targets={owner:'self',zone:'BOARD',count:1};
   effects.push({operation:'consume-tavern-minion',targets:result.targets,input:{owner:'tavern',zone:'SHOP',type:'MINION',count:1},
    statsFactor:golden?2:1,selection:'shared-current-consume-including-owned-portrait',duration:'permanent',sequence:0,
    implementation:'shared-consume-primary/fixed-sdk-stats-arrival'});
   if(golden)unknown.push('source-own-entry-trigger-entitlement-unobserved');
   else result.semanticReferences=[{source:'PowerTaskList',capture:'Hearthstone_2026_11_29_14_29_54/Power.log',mode:'GT_BATTLEGROUNDS',
    ranges:[[705809,705821],[706289,706330],[798418,798473],[798975,799018]],
    note:'Two own deployments with populated taverns close without a self trigger or shop consume.'}];
   unknown.push('natural-live-and-unrepresented-composite-order-pending');
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration});return result;
 }
 const nativeTribal=require('./tribal-battlecry-rules').tribalBattlecryRule(cardId,facts,context,tribal,{rulesetId:result.rulesetId,live});
 if(nativeTribal){
  if(nativeTribal.conflict){
   result.semanticStatus='conflict';unknown.push(nativeTribal.conflict);
   result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
   result.instanceHash=fingerprint({effectId:result.effectId,unknown});return result;
  }
  const compiled=compileBoundRule(result,nativeTribal.rule,printed,live);
  compiled.forecastStatus=nativeTribal.forecast;
  return compiled;
 }
 if(facts.identity?.cardId===cardId&&(printed.type==='BATTLEGROUND_QUEST_REWARD'||/^BG(?:24|27|28|33)_Reward_/.test(cardId))){
  const reward=require('./battleground-quest-reward-rules').questRewardRule(facts);
  if(reward){
   if(printed.type==='SPELL'){
    const seen=live?.current?.cost;
    reward.cost={type:'current-action-payment',value:Number.isSafeInteger(seen)&&seen>=0?seen:null,printedDefault:printed.cost};
    reward.executionStatus='requires-current-legal-option';
   }else{
    const implemented=require('../brain/quest-end-stat-growth').RULES[cardId]
     ||require('../brain/quest-start-growth').RULES[cardId]||require('../brain/targeted-shop-refresh').refreshShopGrowth.RULES[cardId];
    if(implemented){
     reward.executionStatus='automatic-game-trigger-no-input';
     reward.receiptStatus='closed-source-window-implemented-natural-live-pending';
    }
   }
   return compileBoundRule(result,reward,printed,live);
  }
 }
 const refreshRule=require('../brain/targeted-shop-refresh').refreshShopGrowth.RULES[cardId];
 if(refreshRule&&facts.identity?.dbfId===refreshRule.dbf
  &&text===plain(_modCardCatalog.records[cardId].printed.templateText)){
  const authored=printed.type==='BATTLEGROUND_TRINKET'&&facts.identity.cardId===cardId
   ?_reqTurnTrinketRules().turnTrinketRule(facts,live):null;
  if(authored)return compileTurnTrinket(result,authored,printed,{
   forecastStatus:'current-post-refresh-shop-fixed-sdk-primary',
   executionStatus:'automatic-game-trigger-no-input',
   receiptStatus:'closed-refresh-source-window-implemented-natural-live-pending',
  });
  result.semanticStatus='partial';result.forecastStatus='current-post-refresh-shop-fixed-sdk-primary';
  result.executionStatus='automatic-game-trigger-no-input';result.receiptStatus='closed-refresh-source-window-implemented-natural-live-pending';
  result.duration=refreshRule.kind==='current-turn-all'?'current-turn-retention-unverified':'permanent';
  result.random=refreshRule.kind!=='current-turn-all';triggers.push({event:'tavern-refreshed'});
  result.targets={owner:'tavern',zone:'SHOP',count:1,requiresCurrentLegalOptions:false};
  if(refreshRule.kind==='current-turn-all'){
   Object.assign(result.targets,{count:'all'});
   effects.push({operation:'add-stats',attack:{slot:1,value:live?.current?.scriptSlots?.[0]??null,basis:'current-source-only'},
    health:{slot:2,value:live?.current?.scriptSlots?.[1]??null,basis:'current-source-only'},timing:'after-refresh',duration:'current-turn-retention-unverified'});
   unknown.push('current-turn-shop-buff-expiry-and-purchase-retention-unbound');
  }else if(refreshRule.kind==='shield-six'){
   Object.assign(result.targets,{selection:'unobserved-current-minion'});
   effects.push({operation:'add-stats',attack:{value:6,basis:'fixed-rule'},health:{value:6,basis:'fixed-rule'},timing:'after-refresh'});
   effects.push({operation:'grant-keyword',keyword:'DIVINE_SHIELD',timing:'after-refresh'});
  }else if(refreshRule.kind==='extreme-transfer'){
   Object.assign(result.targets,{selection:'current-lowest-attack-minion'});
   effects.push({operation:'add-current-stats',donor:'current-highest-attack-minion',timing:'after-refresh',readTiming:'before-this-primary'});
  }else{
   Object.assign(result.targets,{selection:'current-highest-health-minion'});
   effects.push({operation:'multiply-stats',factor:2,timing:'after-refresh'});
  }
  unknown.push('future-refreshed-offers-unobserved',...(result.random?['selection-probabilities-unobserved']:[]),'natural-live-pending',
   ...(['shield-six','current-turn-all'].includes(refreshRule.kind)?[]:['wounded-health-copy-or-multiply-unbound']));
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,targets:result.targets,duration:result.duration,cost:result.cost});return result;
 }
 if(cardId==='BG30_MagicItem_703'&&facts.identity?.dbfId===117801&&printed.type==='BATTLEGROUND_TRINKET'){
  const rule=_reqTurnTrinketRules().turnTrinketRule(facts,live);
  if(rule){
   const source=rule.effects[0];
   return compileTurnTrinket(result,rule,printed,{
    forecastStatus:'next-replacement-requires-current-menu',executionStatus:'observed-source-bound-trinket-choice',
    receiptStatus:'observed-origin-bound-replacement',duration:'through-later-replacements',random:true,
    targets:{owner:'friendly',zone:'EQUIPPED_LESSER_TRINKET_SLOT',count:source.choices,requiresCurrentLegalOptions:true},
    cost:{type:'none',value:source.price.amount,basis:'replacement-only; original trinket purchase uses current quote'},
    choice:{kind:'choose-trinket-replacement',offerCount:source.offerCount,required:source.choices,edition:source.edition},
   });
  }
 }
 const chosenEvolution=cardId==='BG30_MagicItem_416t'&&facts.identity?.dbfId===112813
  &&text==='选择一个随从，将其变形成为你另选的高一级的随从。';
 if(printed.type==='SPELL'&&(chosenEvolution||cardId==='BG27_Reward_504t'&&facts.identity?.dbfId===104725
  &&text==='将一个随从变形成为高一级的随从。')){
  result.semanticStatus='partial';result.forecastStatus='known-input-unknown-transformed-minion';
  result.executionStatus=chosenEvolution?'observed-target-and-selection-flow':'shared-current-target-terminal-flow-live-pending';
  result.receiptStatus=chosenEvolution?'actual-selected-same-entity-transformation-required':'actual-one-tier-transformation-required';
  result.cost={type:'none',value:0,basis:chosenEvolution?'held-spellcraft':'held-reward-spell'};result.duration='transformation';result.random=true;
  result.targets={owner:'legal-option',zone:'BOARD_OR_SHOP',count:1,requiresCurrentLegalOptions:true};
  if(chosenEvolution)result.choice={kind:'choose-transformation',required:1,source:'actual-source-menu'};
  triggers.push({event:'spell-played',source:'hand'});
  effects.push({operation:'transform-minion',tierGain:1,preserveStats:false,
   identity:'client-observation-required',retention:'not-inferred',...(chosenEvolution?{selection:'offered-one-tier-minion'}:{})});
  unknown.push('replacement-identity-stats-and-retention-unobserved','top-tier-clamp-rule-unbound','natural-live-pending');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});return result;
 }
 const goldenRule={TB_BaconShop_HP_046:{dbf:60216,type:'HERO_POWER',duration:'permanent'},
  BG25_044t:{dbf:96866,type:'SPELL',duration:'until-next-turn'}}[cardId];
 if(goldenRule&&facts.identity?.dbfId===goldenRule.dbf&&printed.type===goldenRule.type
  &&(text===plain(_modCardCatalog.records[cardId].printed.templateText)
   ||(cardId==='TB_BaconShop_HP_046'&&facts.availability?.rulesetId==='hsdata-260747-37.2.2'&&text==='每局对战限一次。使一个友方随从变为金色。'))){
  result.semanticStatus='partial';result.forecastStatus='known-SDK-golden-primary-current-owned-cast-opportunity';
  result.executionStatus='shared-current-target-flow-implemented-live-pending';result.receiptStatus='actual-target-golden-form-required';
  result.cost={type:'gold',value:null,basis:'current-source-cost'};result.duration=goldenRule.duration;
  result.targets={owner:'friendly',zone:'BOARD',count:1,requiresCurrentLegalOptions:true,
   ...(cardId==='BG25_044t'?{races:['PIRATE','NAGA'],excludeCardId:'BG25_044'}:{})};
  triggers.push({event:goldenRule.type==='HERO_POWER'?'hero-power-used':'spell-played'});
  effects.push({operation:'make-golden',implementation:'pinned-SDK-makeMinionGolden',existingBuffs:'preserve-once',
   grantsEarnedTripleReward:false,replaysBattlecry:false,identity:'planner-anchor-only; actual-identity-after-receipt'});
  unknown.push('new-form-current-counters-require-observation','natural-gilding-callback-and-copy-identity-live-pending',
   ...(goldenRule.duration==='until-next-turn'?['temporary-form-expiry-and-cross-turn-reversion-unclosed']:[]));
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});return result;
 }
 if(cardId==='BG25_HERO_103p'&&facts.identity?.dbfId===98728&&printed.type==='HERO_POWER'
  &&text==='选择一个友方随从。战斗开始时：将其消灭。当你有空位时，重新召唤一个完全相同的复制。'){
  result.semanticStatus='partial';result.forecastStatus='known-recruit-marker-fixed-SDK-combat';
  result.executionStatus='shared-current-target-flow-implemented-live-pending';result.receiptStatus='source-created-attached-marker-contract-modeled';
  result.cost={type:'gold',value:null,basis:'current-owned-power-cost'};result.duration='next-combat-only';
  result.targets={owner:'friendly',zone:'BOARD',count:1,requiresCurrentLegalOptions:true};
  triggers.push({event:'hero-power-used'},{event:'combat-start'},{event:'friendly-board-space-available'});
  effects.push({operation:'attach-combat-marker',cardId:'BG25_HERO_103pe',sequence:0},
   {operation:'destroy-and-resummon-exact-copy',implementation:'pinned-SDK-RapidReanimation',timing:'combat-only',grantsRecruitStats:false});
  unknown.push('natural-source-marker-creator-and-expiry-still-live-pending','combat-death-summon-callbacks-owned-by-fixed-SDK');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});return result;
 }
 const heroEconomy=printed.type==='HERO_POWER'&&facts.identity?.cardId===cardId
  ? require('./battleground-hero-economy-rules').heroEconomyRule(cardId,printed,facts.identity.dbfId,facts.availability.rulesetId):null;
 if(heroEconomy){
  if(heroEconomy.triggers.some(trigger=>trigger.event==='hero-power-used')){
   const seen=live?.current?.cost;
   heroEconomy.cost={type:'current-action-payment',value:Number.isSafeInteger(seen)&&seen>=0?seen:null,printedDefault:printed.cost};
   heroEconomy.executionStatus='requires-current-legal-option';
  }
  return compileBoundRule(result,heroEconomy,printed,live);
 }
 const heroChoice=printed.type==='HERO_POWER'?require('../brain/hero-choice-opener').specForFacts(facts):null;
 if(heroChoice){
  result.semanticStatus='partial';result.forecastStatus='conditional-current-choice-opportunity';
  result.executionStatus='shared-current-source-flow-implemented-live-pending';result.receiptStatus=heroChoice.policy==='construct'
   ?'actual-construction-opening-stages-and-separate-arrival-contract-modeled':heroChoice.policy==='arrival'
   ?'actual-source-generation-and-owned-arrival-contract-modeled':'actual-source-choice-and-payout-contract-modeled';
  result.cost={type:'gold',value:null,basis:'current-owned-power-cost'};
  result.targets=heroChoice.policy==='arrival'?{owner:heroChoice.targetRule?'friendly':'self',zone:heroChoice.targetRule?'board':'power',count:heroChoice.targetRule?1:0,requiresCurrentLegalOptions:true}
   :{owner:'self',zone:'current-source-bound-choice',count:1,requiresCurrentLegalOptions:true};
  if(heroChoice.targetRule)result.targets.activation={owner:heroChoice.targetRule.row==='shop'?'tavern':'friendly',
   zone:heroChoice.targetRule.row,count:1,requiresCurrentLegalOptions:true};
  result.duration=heroChoice.policy==='invocation'?'next-combat':heroChoice.policy==='flight'?'delayed-selected-flight'
   :heroChoice.policy==='shop'?'observed-tavern-replacement-not-owned':'actual-acquired-resource';
  triggers.push({event:'hero-power-used'});
  if(heroChoice.targetRule)effects.push({operation:heroChoice.policy==='arrival'?'destroy-friendly-minion'
    :heroChoice.targetRule.row==='shop'?'replace-tavern-minion-with-observed-choice':'remove-friendly-minion',
   target:'current-legal-activation-target',sequence:0,grantsSaleGold:false});
  effects.push(heroChoice.policy==='arrival'?{operation:'generate',count:heroChoice.pendingCount,
    ...(heroChoice.arrivalRule.race?{race:heroChoice.arrivalRule.race}:{}),
    ...(heroChoice.arrivalRule.cardId?{cardId:heroChoice.arrivalRule.cardId}:{family:heroChoice.arrivalRule.tavern?'tavern-spell':'minion'}),
    ...(heroChoice.arrivalRule.coupled?{linkedUse:'playing-one-discards-the-other; observe-actual-creation-group'}:{}),
    destination:'HAND',random:!heroChoice.arrivalRule.cardId,identity:heroChoice.arrivalRule.cardId?'known-definition-not-owned':'unassigned-until-observed',
    source:'current-owned-power',sequence:effects.length}
   :heroChoice.policy==='construct'?{operation:'choose-observed-stages',stageCount:null,componentRoles:'unmapped',
    destination:'actual-constructed-hand-entity',source:'current-owned-power',sequence:effects.length}
   :{operation:'choose-one',...(heroChoice.choiceIds?{choiceCardIds:heroChoice.choiceIds}:{choiceFamily:heroChoice.policy}),
    selection:'actual-offered-options-only',source:'current-owned-power',sequence:effects.length});
  if(heroChoice.policy==='construct'){
   if(facts.availability.rulesetId==='hsdata-260747-37.2.2'){
    const construction=effects.find(effect=>effect.operation==='choose-observed-stages');
    construction.componentRoles='sdk-base-body-and-stitched-component';
    construction.componentSource='season15-putricide';
    unknown.push('server-stage-membership-and-resulting-creation-require-observation');
   }else unknown.push('component-stage-roles-and-composite-SDK-effects-unmapped');
  }
  if(heroChoice.policy==='invocation')triggers.push({event:'combat-start',condition:'actual-selected-invocation-observed'});
  unknown.push(heroChoice.policy==='arrival'?'generated-identity-and-destruction-callbacks-require-observation':'offer-identity-not-assigned-before-observation',
   'actual-payout-or-scheduled-effect-requires-entity-events','physical-input-and-natural-effect-live-pending');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});return result;
 }
 if(cardId==='TB_BaconShop_HP_008'&&printed.type==='HERO_POWER'
  &&facts.identity?.dbfId===57559&&text===plain(_modCardCatalog.records[cardId].printed.templateText)){
  result.semanticStatus='partial';result.forecastStatus='observed-current-bank-and-next-turn-only';
  result.duration='permanent';
  result.executionStatus='automatic-trigger-no-activation-input';result.receiptStatus='same-sale-and-owned-bank-counter-contract-modeled';
  result.cost={type:'none',value:0,basis:'passive-sale-trigger-not-hidden-printed-COST'};
  triggers.push({event:'friendly-minion-sold'},{event:'next-owner-turn-start'});
  effects.push({operation:'increment-deferred-gold-counter',slot:1,amount:1,sequence:0,currentSpendableGold:0},
   {operation:'gain-stored-gold-once',slot:1,timing:'next-turn',requiresSurvival:true,requiresActualResourceObservation:true,sequence:1});
  unknown.push('next-turn-resource-cap-and-actual-income-reconciliation-pending');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});return result;
 }
 if(cardId==='BG36_MagicItem_852'&&facts.identity?.dbfId===134639&&printed.type==='BATTLEGROUND_TRINKET'
  &&text===plain(_modCardCatalog.records[cardId].printed.templateText)){
  result.semanticStatus='partial';result.forecastStatus='observed-pair-and-linked-discard';
  result.receiptStatus='source-bound-creation-and-closed-discard-frame';result.random=true;
  result.targets={owner:'friendly',zone:'HAND',count:2,requiresCurrentLegalOptions:false};
  triggers.push({event:'trinket-acquired'},{event:'turn-start'},{event:'play-linked-spell'});
  effects.push({operation:'generate-cards',resourceType:'tavern-spell',count:2,destination:'HAND',selection:'unobserved'},
   {operation:'discard-partner',binding:'source-frame-and-pair-enchantment',maximum:1});
  unknown.push('future-tavern-spell-identities-and-full-hand-resolution-unobserved','duos-pass-trigger-unverified');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,targets:result.targets});return result;
 }
 if(cardId==='BG30_MagicItem_418'&&facts.identity?.dbfId===111607&&printed.type==='BATTLEGROUND_TRINKET'
  &&text===plain(_modCardCatalog.records[cardId].printed.templateText)){
  result.semanticStatus='partial';result.forecastStatus='known-minion-plus-conditional-battlecry-resource';
  result.receiptStatus='separate-source-bound-gifts';result.random=true;
  result.targets={owner:'friendly',zone:'HAND',count:2,requiresCurrentLegalOptions:false};
  triggers.push({event:'trinket-acquired'},{event:'trinket-active'});
  effects.push({operation:'generate-cards',cardIds:['BG_LOE_077'],count:1,destination:'HAND',selection:'fixed-card'},
   {operation:'generate-cards',resourceType:'battlecry-minion',count:1,destination:'HAND',selection:'client-observation-required'},
   {operation:'add-races',cardIds:['BG_LOE_077','TB_BaconUps_045'],races:['MURLOC','DRAGON'],lifetime:'while-source-active'});
  unknown.push('random-battlecry-pool-and-natural-overflow-order-unobserved');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,targets:result.targets});return result;
 }
 const income=require('../brain/scheduled-trinket-income').RULES[cardId];
 if(income){
  const authored=facts.identity?.cardId===cardId&&facts.identity.dbfId===income.dbf
   ?_reqTurnTrinketRules().turnTrinketRule(facts,live):null;
  if(authored){
   authored.requiredObservation.push('actual-owner-opening-admitted-resource-and-cap', 'future-cohort-and-survival-conditional');
   return compileTurnTrinket(result,authored,printed,{
    forecastStatus:'conditional-current-cohort-and-finite-survival-window',
    executionStatus:authored.executionStatus==='selection-requires-live-options'
     ?authored.executionStatus:'automatic-trigger-no-activation-input',
    receiptStatus:'requires-observed-scheduled-resource-settlement',
    duration:'while-equipped',
   });
  }
  result.semanticStatus='conflict';unknown.push('scheduled-income-definition-conflict');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,unknown});return result;
 }
 if(cardId==='BG20_HERO_201p'){
  const ownText='选择2个随从。直到下个回合，它们会获得对方的攻击力。';
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==71464||printed.type!=='HERO_POWER'
   ||printed.set!=='BATTLEGROUNDS'||text!==plain(ownText)||printed.scriptSlots?.some(value=>value!=null)){
   result.semanticStatus='conflict';unknown.push('spirit-swap-current-definition-conflict');
  }else{
   result.semanticStatus='resolved';result.duration='until-next-turn';
   result.cost={type:'gold',value:null,basis:'current-power-entity-cost-required'};
   result.targets={owner:'legal-option',zone:'current-legal-option',count:2,distinct:true,requiresCurrentLegalOptions:true};
   triggers.push({event:'hero-power-used'});
   for(const index of [0,1])effects.push({operation:'add-stats',targetIndex:index,
    attack:{value:null,source:'other-selected-minion-current-attack',targetIndex:1-index,
     captureTiming:'before-either-primary-gain'},
    health:{value:0,basis:'primary-effect-grants-attack-only'},attachmentCardId:'BG20_HERO_201p2e2',
    duration:'until-next-turn',sequence:index});
   result.forecastStatus='requires-two-current-targets';
   result.runtimeRequirements=['two-current-legal-targets','observed-current-attack-of-both-targets',
    'observed-power-use-and-cross-attack-receipt','current-second-stage-option-required-for-natural-input'];
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});return result;
 }
 if(cardId==='BG20_HERO_201p2'){
  const ownText='选择一个随从，与{0}一起获得攻击力。';
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==71644||printed.type!=='HERO_POWER'
   ||printed.set!=='BATTLEGROUNDS'||text!==plain(ownText)||printed.scriptSlots?.[0]!==0
   ||printed.scriptSlots.slice(1).some(value=>value!=null)){
   result.semanticStatus='conflict';unknown.push('spirit-swap-second-stage-current-definition-conflict');
  }else{
   result.semanticStatus='partial';result.duration='until-next-turn';
   result.cost={type:'gold',value:null,basis:'current-power-entity-cost-required'};
   result.targets={owner:'legal-option',zone:'current-legal-option',count:1,exclude:'bound-first-target',requiresCurrentLegalOptions:true};
   triggers.push({event:'hero-power-used',stage:2,parentCardId:'BG20_HERO_201p'});
   for(const index of [0,1])effects.push({operation:'add-stats',targetIndex:index,
    attack:{value:null,source:'other-selected-minion-current-attack',targetIndex:1-index,
     captureTiming:'before-either-primary-gain'},
    health:{value:0,basis:'primary-effect-grants-attack-only'},attachmentCardId:'BG20_HERO_201p2e2',
    duration:'until-next-turn',sequence:index});
   result.forecastStatus='requires-first-stage-target-and-second-target';
   unknown.push('bound-first-target-entity-reference-unobserved');
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort()});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});return result;
 }
 if(cardId==='BG20_HERO_301p'){
  const ownText='出售一个友方随从，将它的属性值吐到另一个友方随从身上。';
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==71914||printed.type!=='HERO_POWER'
   ||printed.set!=='BATTLEGROUNDS'||text!==plain(ownText)){
   result.semanticStatus='conflict';unknown.push('devour-current-definition-conflict');
  }else{
   result.semanticStatus='partial';result.duration='permanent';
   result.cost={type:'gold',value:null,basis:'current-power-entity-cost-required'};
   result.targets={owner:'friendly',zone:'board',count:1,role:'consumed-friendly-minion',requiresCurrentLegalOptions:true};
   triggers.push({event:'hero-power-used'});
   effects.push(
    {operation:'sell-entity',targetIndex:0,role:'consumed-friendly-minion',
     triggersSaleEffects:true,commitmentTiming:'requires-source-bound-sale-observation',sequence:0},
    {operation:'transfer-stats',recipient:{owner:'friendly',zone:'board',count:1,exclude:'sold-entity',
     selection:'requires-source-bound-recipient-observation'},
     attack:{value:null,source:'consumed-minion-current-attack',targetIndex:0},
     health:{value:null,source:'consumed-minion-current-health',targetIndex:0},
     attachmentCardId:'BG20_HERO_301pe',duration:'permanent',sequence:1}
   );
   result.forecastStatus='requires-sale-timing-and-recipient-selection';
   unknown.push('sale-commitment-and-refund-timing-unverified','recipient-selection-protocol-unverified','native-sdk-handler-absent');
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort()});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});return result;
 }
 const endStats=require('../brain/end-turn-trinket'),statRule=endStats.STAT_RULES[cardId],extraEnd=cardId==='BG32_MagicItem_367';
 if(statRule||extraEnd){
  const authored=facts.identity?.cardId===cardId&&facts.identity.dbfId===(statRule?.dbf??120873)
   ?_reqTurnTrinketRules().turnTrinketRule(facts,live):null;
  if(authored){
   if(extraEnd)authored.effects[0].stacking='additive-after-strongest-Drakkari';
   return compileTurnTrinket(result,authored,printed,{
    forecastStatus:'source-bound-current-primary',
    executionStatus:'passive-no-input-flow',
    receiptStatus:'requires-natural-trigger-observation',
    cost:{type:'none',value:0,basis:'owned-passive-trinket-trigger'},
   });
  }
  result.semanticStatus='conflict';unknown.push('end-turn-trinket-current-definition-conflict');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId});
  result.instanceHash=fingerprint({effectId:result.effectId,unknown});return result;
 }
 const siphon=require('./spell-siphon-rules'),specific=siphon.definition(cardId);
 if(specific){
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==specific.dbfId||printed.type!==specific.type||printed.set!=='BATTLEGROUNDS'
    ||(printed.templateText??printed.text)!==siphon.text(specific.amount)){
   result.semanticStatus='conflict';unknown.push('card-specific-rule-binding-mismatch');
   result.effectId=fingerprint({cardId,printed,rulesetId:result.rulesetId});
   result.instanceHash=fingerprint({effectId:result.effectId,unknown});return result;
  }
  else{
   const count=live?.current?.scriptSlots?.[1],knownCount=Number.isSafeInteger(count)&&count>=0;
   result.targets={owner:'self',zone:'CARRIER',allowedZones:['BOARD','HAND'],count:1,requiresCurrentLegalOptions:false};
   result.duration='while-attached';triggers.push({event:'tavern-spell-cast',condition:'owner-casts-after-application'});
   effects.push({operation:'bound-history-stats',attack:{value:specific.amount,slot:null,basis:'printed-literal'},
    health:{value:specific.amount,slot:null,basis:'printed-literal'},duration:result.duration,targets:result.targets,
    counter:{slot:2,scope:'match',value:knownCount?count:null,basis:'current-attachment-counter'},
    attachmentCardId:specific.attachment,giftCardId:specific.gift,increment:'once-per-tavern-cast',sequence:0});
   result.semanticStatus='resolved';result.forecastStatus=live?knownCount?'conditional-current-state':'unknown':'requires-current-instance';
   result.cost={type:'none',value:0,basis:'passive-attached-aura'};
   result.runtimeRequirements=['exact-attachment-and-current-counter','same-owner-active-carrier','verified-tavern-spell-source'];
   if(live&&!knownCount)unknown.push('current-spell-counter-unobserved');
   result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort()});
   result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration:result.duration,cost:result.cost});
   return result;
  }
 }
 const gift=require('./dark-gift-mechanisms.json').rules[cardId];
 if(gift){
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==gift.dbfId||printed.type!==gift.type||printed.set!==gift.set
    ||(printed.templateText??printed.text)!==gift.sourceText||facts.availability?.channels?.darkGift!==true){
   result.semanticStatus='conflict';result.forecastStatus='unknown';unknown.push('dark-gift-source-binding-mismatch');
  }else{
   const parameters=effect=>{
    const out={...structuredClone(effect)};
    for(const key of ['attack','health'])if(Object.hasOwn(out,key)){
     const amount=out[key],slot=amount?.slot;
     out[key]=slot?{slot,value:live?live.current?.scriptSlots?.[slot-1]??null:printed.scriptSlots?.[slot-1]??null,
      basis:live?'current-attachment-slot':'printed-default'}:{slot:null,value:amount,basis:'source-rule-literal'};
    }
    return out;
   };
   triggers.push(...structuredClone(gift.triggers));effects.push(...gift.effects.map((e,sequence)=>({...parameters(e),sequence})));
   result.initialEffects=(gift.initialEffects||[]).map(parameters);
   result.targets={owner:'self',zone:'CARRIER',allowedZones:['BOARD','HAND'],count:1,requiresCurrentLegalOptions:false};
   result.semanticStatus='resolved';result.forecastStatus='requires-native-model-and-current-instance';
   result.cost={type:'none',value:0,basis:'passive-after-attachment-application'};
   result.acquisition={kind:'discover-reward-attachment',buttonCost:'separate-current-button-contract',handCast:false};
   result.random=gift.random===true;result.duration='phase-and-operation-specific';
   result.runtimeRequirements=['exact-owned-attachment',...(gift.runtimeRequirements||[])];
   result.mechanismRegistryHash=fingerprint(gift);
   unknown.push('native-forecast-positive-negative-cases-unverified',...(gift.boundaries||[]));
   if(result.random)unknown.push('random-outcome');
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort()});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,initialEffects:result.initialEffects,
   mechanismRegistryHash:result.mechanismRegistryHash});return result;
 }
 const tavernRegistry=_modTavernSpellMechanisms,tavernSpell=tavernRegistry.rules[cardId];
 if(tavernSpell){
  result.mechanismRegistry=tavernRegistry.schema;
  result.mechanismRegistryHash=fingerprint(tavernSpell);
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==tavernSpell.dbfId||printed.type!==tavernSpell.type
    ||printed.set!==tavernSpell.set||(printed.templateText??printed.text)!==tavernSpell.sourceText
    ||tavernSpell.printedSlots.some((n,i)=>(printed.scriptSlots?.[i]??null)!==n)){
   result.semanticStatus='conflict';result.forecastStatus='unknown';unknown.push('tavern-spell-source-binding-mismatch');
  }else{
   // Printed tavern-spell COST prices acquisition. Holding the acquired card
   // does not turn that amount into a second activation charge.
   result.cost={type:'none',value:0,basis:'cast-after-acquisition-current-legal-option-required'};
   result.acquisition={kind:'buy-from-tavern',cost:{currency:tavernSpell.purchaseCurrency||'gold',
    value:live?live.current?.cost??null:printed.cost??null,basis:live?'current-purchase-price':'printed-purchase-price'}};
   result.triggers=[{event:tavernSpell.trigger},...(tavernSpell.additionalTriggers||[]).map(event=>({event}))];
   const parameters=value=>{
    if(Array.isArray(value))return value.map(parameters);
    if(!value||typeof value!=='object')return value;
    if(Object.hasOwn(value,'slot')){
     const slot=value.slot,n=live?live.current?.scriptSlots?.[slot-1]:printed.scriptSlots?.[slot-1];
     if(!Number.isSafeInteger(n)||n<0)unknown.push('current-spell-parameters-unobserved');
     return {slot,value:Number.isSafeInteger(n)&&n>=0?n:null,basis:live?'current-script-slot':'printed-default'};
    }
    return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,parameters(v)]));
   };
   result.effects=tavernSpell.effects.map((e,sequence)=>({...parameters(e),sequence,
    ...(e.choiceBranch!=null?{guard:{choiceBranch:e.choiceBranch}}:{})}));
   result.targets={kind:'per-operation',selection:tavernSpell.selection??null,requiresCurrentLegalOptions:true};
   result.duration='per-operation';result.random=tavernSpell.random===true;
   result.semanticStatus=tavernSpell.semanticUnresolved?.length?'partial':'resolved';
   result.forecastStatus=unknown.length?'unknown':'requires-native-runtime-context';
   result.runtimeRequirements=['current-acquisition-and-cast-are-separate','current-legal-options','exact-card-current-source'];
   if(tavernSpell.choice)result.choice=structuredClone(tavernSpell.choice);
   if(tavernSpell.exclusiveConditions)result.exclusiveConditions=true;
   if(tavernSpell.mode)result.mode=tavernSpell.mode;
   if(tavernSpell.display)result.clientDisplay={rule:tavernSpell.display,raw:tavernSpell.sourceText};
   unknown.push(...tavernSpell.boundaries,...(tavernSpell.semanticUnresolved||[]));
  }
  result.unknown=[...new Set(unknown)];
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort(),mechanismRegistryHash:result.mechanismRegistryHash});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers:result.triggers,effects:result.effects,cost:result.cost,acquisition:result.acquisition});
  return result;
 }
 const extraSpell=facts.identity?.cardId===cardId
  ?require('./choice-branch-rules').deterministicSpellRule(facts,live):null;
 if(extraSpell)return compileBoundRule(result,extraSpell,printed,live);
 const clauseSpell=['SPELL','BATTLEGROUND_SPELL'].includes(printed.type)&&facts.identity?.cardId===cardId
  ?require('./spell-clause-rules').spellClauseRule(facts,live):null;
 if(clauseSpell)return compileBoundRule(result,clauseSpell,printed,live);
 const castGrowth=require('./cast-growth-mechanisms.json').rules[cardId];
 if(castGrowth){
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==castGrowth.dbfId||printed.type!==castGrowth.type||printed.set!==castGrowth.set
    ||(printed.templateText??printed.text)!==castGrowth.sourceText||castGrowth.defaults.some((n,i)=>printed.scriptSlots?.[i]!==n)){
   result.semanticStatus='conflict';result.forecastStatus='unknown';unknown.push('cast-growth-source-binding-mismatch');
  }else{
   const amount=index=>({value:live?live.current?.scriptSlots?.[index]??null:printed.scriptSlots[index],slot:index+1,
    basis:live?'current-source-slot':'printed-default'});
   triggers.push({event:'spell-cast',condition:'owner-tavern-spell'});result.targets=structuredClone(castGrowth.targets);
   effects.push({operation:castGrowth.kind==='azerite'?'increase-elemental-tavern-stats-for-match':'add-stats-per-trigger',
    attack:amount(0),health:amount(1),targets:result.targets,duration:castGrowth.duration,sequence:0});
   result.semanticStatus='resolved';result.forecastStatus='requires-native-runtime-context';
   result.duration=castGrowth.duration;result.cost={type:'none',value:0,basis:'passive-trigger-only'};
   result.stacking={mode:'per-source-per-cast',triggersPerCast:castGrowth.triggers};
   result.runtimeRequirements=['exact-owned-active-source','current-source-slot-1-and-2','verified-tavern-cast',
    ...(castGrowth.kind==='azerite'?['visible-shop-or-observed-persistent-shop-state']:['observed-phase-and-retention'])];
   result.forecastScope='current-recruit-state-only';unknown.push(...castGrowth.unknown);
   if(live&&effects.some(e=>e.attack.value==null||e.health.value==null)){
    result.forecastStatus='unknown';unknown.push('current-cast-growth-parameters-unobserved');
   }
   result.mechanismRegistryHash=fingerprint(castGrowth);
  }
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort()});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,stacking:result.stacking,
   mechanismRegistryHash:result.mechanismRegistryHash});return result;
 }
 const nativeMinion=printed.type==='MINION'&&facts.identity?.cardId===cardId&&
  require('./minion-native-trigger-rules').minionNativeTriggerRule(printed,facts.identity);
 const minionRegistry=_modMinionMechanisms,
  minionRule=minionRegistry.rules[cardId]??(printed.type==='MINION'
   ?require('./minion-rule-alias').linkedMinionRule(cardId,minionRegistry.rules,records):null);
 if(minionRule){
  const operations=[...minionRule.effects,...(minionRule.additionalEffects??[])];
  const spellcraft=operations.find(effect=>effect.operation==='generate-spellcraft');
  const issued=spellcraft&&require('./minion-rule-alias').linkedSpellcraftToken(facts,records);
  result.mechanismRegistry=minionRegistry.schema;result.mechanismRegistryHash=fingerprint(minionRule);
  if(facts.identity?.cardId!==cardId||facts.identity.dbfId!==minionRule.dbfId||printed.type!==minionRule.type
   ||(minionRule.sourceFormCardId&&facts.identity.normalId!==minionRule.sourceFormCardId)
   ||printed.set!==minionRule.set||(printed.templateText??printed.text)!==minionRule.sourceText
   ||(spellcraft&&(!issued||(spellcraft.cardId&&spellcraft.cardId!==issued.identity.cardId)))
   ||minionRule.printedSlots.some((n,i)=>(printed.scriptSlots?.[i]??null)!==n)){
   result.semanticStatus='conflict';result.forecastStatus='unknown';unknown.push('minion-source-binding-mismatch');
  }else if(nativeMinion?.registryPriority){
   const {registryPriority,...rule}=nativeMinion;
   unknown.push('native-forecast-positive-negative-cases-unverified');
   return compileBoundRule(result,rule,printed,live);
  }else{
   const parameters=value=>{
    if(Array.isArray(value))return value.map(parameters);
    if(!value||typeof value!=='object')return value;
    if(Object.hasOwn(value,'slot')){
     const slot=value.slot,n=live?live.current?.scriptSlots?.[slot-1]:printed.scriptSlots?.[slot-1];
     const known=Number.isSafeInteger(n)&&n>=0,bounded=Number.isSafeInteger(value.min)&&value.min>=0
      &&Number.isSafeInteger(value.max)&&value.max>=value.min,inRange=!bounded||n>=value.min&&n<=value.max;
     if(!known)unknown.push('current-minion-parameters-unobserved');
     else if(!inRange)unknown.push('current-minion-parameters-out-of-range');
     return {slot,value:known&&inRange?n:null,basis:live?'current-script-slot':'printed-default',
      ...(bounded?{bounds:{minimum:value.min,maximum:value.max}}:{})};
    }
    return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,parameters(v)]));
   };
   const ballerGrowth=operations.some(e=>e.operation==='increase-future-family-effect'&&e.family==='BALLER')
    ?require('../brain/baller-sale-effect').observedSaleGrowth(cardId,clientBuild===260747):null;
   result.triggers=[...structuredClone(minionRule.triggers),...(minionRule.additionalTriggers||[]).map(event=>({event}))];
   result.effects=operations.map((e,sequence)=>({...parameters(e),sequence,trigger:e.trigger??minionRule.triggers[0].event,
    ...(ballerGrowth&&e.operation==='increase-future-family-effect'
     ?{amount:'current-form-base-per-sale',observedCase:ballerGrowth,interpretation:'matching-current-pairs-and-bound-continuation'}:{}),
    ...(e.choiceBranch!=null?{guard:{choiceBranch:e.choiceBranch}}:{})}));
   result.ownMechanics=[...own];result.targets={kind:'per-operation',selection:minionRule.selection??null,
    requiresCurrentLegalOptions:!!minionRule.selection||minionRule.activationCostSlot!=null};
   result.duration='per-operation';result.random=minionRule.random===true;
   const currentBaller=clientBuild===260747 && ballerGrowth && /^BG31_81[68](_G)?$/.test(cardId);
   const unresolved=(minionRule.semanticUnresolved||[]).filter(reason=>!currentBaller||![
    'future-baller-improvement-formula-unobserved','cross-form-and-nonzero-attack-future-baller-increments-unobserved',
   ].includes(reason));
   result.semanticStatus=unresolved.length?'partial':'resolved';
   if(minionRule.semanticEvidence)result.semanticReferences=structuredClone(minionRule.semanticEvidence);
   const matchForm=result.effects.find(effect=>effect.operation==='read-current-minion-form-and-intrinsic-gift');
   if(matchForm){
    const {formsOf,DARK_PARADOX_RULE_SOURCE}=require('./frozen-form-inventory');
    matchForm.knownForms=formsOf(cardId).map(({cardId,tier,attack,health,excludedLobbyTribes})=>({cardId,tier,attack,health,
     ...(excludedLobbyTribes?{excludedLobbyTribes}:{})}));
    matchForm.selection={timing:'match-start',countPerMatch:1,weights:null};
    result.semanticReferences=[{type:'published-match-form-rule',url:DARK_PARADOX_RULE_SOURCE}];
   }
   if(minionRule.sourceFormCardId)result.sourceFormCardId=minionRule.sourceFormCardId;
   if(minionRule.activationCostSlot){
    const observed=live?live.current?.activationCost:printed.scriptSlots?.[minionRule.activationCostSlot-1],known=Number.isSafeInteger(observed)&&observed>=0;
    result.cost={type:'gold',slot:minionRule.activationCostSlot,value:known?observed:null,basis:live?'current-activation-cost':'printed-activation-default'};
    if(!known)unknown.push('current-activation-cost-unobserved');
   }else result.cost={type:'none',value:0,basis:'passive-trigger-no-paid-activation'};
   for(const key of ['choice','counter','limits','threshold','remaining','scalingDependencies'])if(minionRule[key])result[key]=parameters(minionRule[key]);
   if(minionRule.condition)result.condition=minionRule.condition;
   if(minionRule.mode)result.mode=minionRule.mode;
   if(minionRule.exclusiveConditions)result.exclusiveConditions=true;
   result.forecastStatus=unknown.length?'unknown':'requires-native-runtime-context';
   result.runtimeRequirements=['exact-source-in-bound-trigger-context','current-trigger-context','per-operation-target-and-retention',
    ...(minionRule.runtimeRequirements||[])];
   if(currentBaller)result.runtimeRequirements.push('read-new-baller-pair-at-arrival','bind-sale-history-before-extrapolating-modified-pairs');
   unknown.push(...minionRule.boundaries,...(ballerGrowth?unresolved.map(reason=>[
    'future-baller-improvement-formula-unobserved','cross-form-and-nonzero-attack-future-baller-increments-unobserved',
   ].includes(reason)?(cardId==='BG31_816_G'?'golden-fire-cross-family-and-new-baller-increments-unobserved'
    :'nonstandard-pairs-and-new-baller-increments-unobserved'):reason):unresolved));
   if(result.random)unknown.push('random-outcome');
  }
  result.unknown=[...new Set(unknown)];
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort(),mechanismRegistryHash:result.mechanismRegistryHash});
  result.instanceHash=fingerprint({effectId:result.effectId,triggers:result.triggers,effects:result.effects,cost:result.cost,counter:result.counter});
  return result;
 }
 if(printed.type==='ENCHANTMENT'){
  const attached=require('./attachment-stat-rules');
  const attachment=attached.shopAttachmentRule(cardId,facts.identity?.dbfId,text,printed)??attached.attachmentStatRule(text,printed)??require('./enchantment-state-rules').enchantmentStateRule(cardId,facts);
  if(attachment)return compileBoundRule(result,attachment,printed,live);
 }
 const types=printed.type==='MINION'&&text==='本随从拥有全部随从类型。'&&printed.races?.includes('ALL');
 if(types)return compileBoundRule(result,{
  triggers:[{event:'effective-minion-types-read'}],
  effects:[{operation:'bind-all-minion-types',scope:'own-current-minion-type',trigger:'effective-minion-types-read',sequence:0}],
  duration:'intrinsic-type',
  executionStatus:'definition-binding-only',
  observationRequired:['current-form-and-lobby-effective-type-modifiers'],
 },printed,live);
 const scMinion=printed.type==='MINION'&&facts.identity?.cardId===cardId
  ?require('./current-spellcraft').minionSpellcraftRule(facts,live,records):null;
 if(scMinion)return compileBoundRule(result,scMinion,printed,live);
 const minionEvents=printed.type==='MINION'?require('./minion-event-rules'):null;
 if(nativeMinion){
  const {registryPriority,...rule}=nativeMinion;
  return compileBoundRule(result,rule,printed,live);
 }
 const minionEvent=minionEvents&&(minionEvents.fixedZergMutationRule(printed,facts.identity,result.rulesetId)??minionEvents.fixedTavernFeedRule(printed,facts.identity,result.rulesetId)??minionEvents.fixedSaleRule(printed,facts.identity)
  ??minionEvents.fixedCombatTraitRule(printed,facts.identity)??minionEvents.minionEventRule(text,printed,facts.identity,result.rulesetId));
 if(minionEvent)return compileBoundRule(result,minionEvent,printed,live);
 const clauseMinion=printed.type==='MINION'&&facts.identity?.cardId===cardId
  ?require('./minion-clause-rules').minionClauseRule(facts,live):null;
 if(clauseMinion)return compileBoundRule(result,clauseMinion,printed,live);
 const anomaly=printed.type==='BATTLEGROUND_ANOMALY'&&facts.identity?.cardId===cardId
  ? require('./battleground-anomaly-rules').anomalyRule(facts):null;
 if(anomaly)return compileBoundRule(result,anomaly,printed,live);
 const turnTrinket=printed.type==='BATTLEGROUND_TRINKET'?_reqTurnTrinketRules().turnTrinketRule(facts,live):null;
 if(turnTrinket)return compileTurnTrinket(result,turnTrinket,printed);
 if(text.includes('@')){
  // Preserve the client control syntax without treating its display fragments
  // as consecutive gameplay effects. A source-bound native model may resolve
  // one mechanism; the generic compiler cannot choose a branch from text alone.
  result.clientTemplate={syntax:'unresolved-client-control',fragments:text.split('@'),raw:printed.templateText??printed.text};
  result.semanticStatus='partial';result.forecastStatus='unknown';unknown.push('client-template-control-unresolved');
  result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort()});
  result.instanceHash=fingerprint({effectId:result.effectId,clientTemplate:result.clientTemplate});return result;
 }
 const amount=token=>{const m=/^\{(\d+)\}$/.exec(token);if(!m)return {value:Number(token),slot:null,basis:'printed-literal'};const index=Number(m[1]),n=live?live.current?.scriptSlots?.[index]:printed.scriptSlots?.[index];return {value:typeof n==='number'&&Number.isFinite(n)?n:null,slot:index+1,basis:live?'current-script-slot':'printed-default'};};
 const trigger=(event,condition=null)=>{if(!triggers.some(t=>t.event===event))triggers.push({event,condition});};
 if(/^发动/.test(text)){trigger('activate');const cost=text.match(/^发动[（(](\{\d+\}|\d+)[）)]/),observed=live?.current?.activationCost;
  result.cost={type:'gold',...(typeof observed==='number'&&Number.isFinite(observed)?{value:observed,slot:null,basis:'current-activation-cost'}:cost?amount(cost[1]):{value:null,basis:'unknown-activation-cost'})};
 }else if(printed.type==='BATTLEGROUND_SPELL'||printed.type==='SPELL'){trigger('spell-cast');result.cost={type:'gold',value:live?live.current?.cost??null:printed.cost??null,basis:live?'current-cost':'printed-cost'};}
 if(/^战吼/.test(text)||own.has('BATTLECRY'))trigger('battlecry');
 if(/^亡语/.test(text)||own.has('DEATHRATTLE'))trigger('deathrattle');
 if(/^进击/.test(text)||own.has('BACON_RALLY'))trigger('rally');
 if(/在你的回合结束时|回合结束时/.test(text)||own.has('END_OF_TURN_TRIGGER'))trigger('turn-end');
 if(/在你的回合开始时|回合开始时/.test(text))trigger('turn-start');
 for(const [pattern,event] of [[/每当你购买|在你购买/,'purchase'],[/每当你出售|在你出售/,'sale'],[/每当你施放|在你施放/,'spell-cast'],[/每当你使用|在你使用/,'card-play'],[/复仇[（(]/,'avenge'],[/战斗开始时/,'combat-start'],[/战斗结束时/,'combat-end']])if(pattern.test(text))trigger(event);
 const duration=/直到(?:你的)?下个回合|直到下回合/.test(text)?'until-next-turn':/本场战斗|在战斗中/.test(text)?'combat':/直到回合结束|直到本回合结束/.test(text)?'turn':printed.type==='BATTLEGROUND_SPELL'||triggers.some(t=>t.event==='battlecry')?'permanent':'unspecified';result.duration=duration;
 for(const pair of statPairsFromText(text))effects.push({operation:'add-stats',attack:amount(pair.attack),health:amount(pair.health),duration,targets:result.targets,sequence:effects.length});
 if(/^抉择/.test(text)){
  result.choice={kind:'choose-one',required:1,branches:effects.map((e,i)=>({position:i,effectSequence:e.sequence}))};
  effects.forEach((e,i)=>{e.guard={choiceBranch:i};});unknown.push('choice-branch-requires-current-selection');
 }
 const gain=text.match(/(?:获得|获取)(\{\d+\}|\d+)枚铸币/);if(gain)effects.push({operation:'gain-gold',amount:amount(gain[1]),duration:'immediate',sequence:effects.length});
 if(/攻击力翻倍|生命值翻倍/.test(text))effects.push({operation:'multiply-stat',stat:/攻击力翻倍/.test(text)?'attack':'health',multiplier:2,duration,sequence:effects.length});
 if(/成为.*复制|复制一个/.test(text)){effects.push({operation:'copy-entity',source:'current-legal-target',duration,sequence:effects.length});unknown.push('copy-requires-post-action-observation');}
 if(/触发.*战吼/.test(text)){effects.push({operation:'trigger-effect',effectFamily:'battlecry',target:/相邻/.test(text)?'adjacent':'legal-option',sequence:effects.length});unknown.push('target-effect-model-required');}
 if(/召唤/.test(text)){effects.push({operation:'summon',destination:'board',duration:/仅限本场战斗/.test(text)?'combat':'unspecified',sequence:effects.length});unknown.push('summon-identity-count-or-trigger-model-required');}
 if(/获取一张|获取两张|获取(\{\d+\}|\d+)张|发现/.test(text)){effects.push({operation:'generate-or-discover',destination:'hand',sequence:effects.length});unknown.push('generated-card-boundary');}
 if(result.random)unknown.push('random-outcome');if(result.cost.value==null&&result.cost.type!=='none')unknown.push('current-cost-unknown');
 for(const effect of effects)for(const v of Object.values(effect))if(v&&typeof v==='object'&&Object.hasOwn(v,'value')&&v.value==null)unknown.push('script-parameter-unknown');
 const ownKeywordOnly=!text||/^(?:(?:嘲讽|圣盾|剧毒|烈毒|复生|风怒|磁力|潜行)[，。、]*)*$/.test(text);
 result.semanticStatus=effects.length?'partial':ownKeywordOnly?'resolved':'unsupported';
 const simpleStat=/^(?:使一个(?:友方)?随从获得|本场战斗中，使一个随从获得)\+(?:\{\d+\}|\d+)\/\+(?:\{\d+\}|\d+)[。.]?$/.test(text);
 if(!specific&&(simpleStat||gain&&text===gain[0]+'。'))result.semanticStatus='resolved';
 // 附魔的"整句只有身材"形态：文本就是 `+X/+Y`，没有第二个子句。
 // 附魔的语义就是"给所附着的随从 +X/+Y"，这类文本不存在未解析部分，
 // 可以确认为 resolved（实测 518 行，全部是 ENCHANTMENT，占全部 partial 的 20%）。
 // 守卫：必须恰好一个 add-stats 效果、攻防值都已知、且没有其它 unknown——
 // 只要有一个条件不满足就仍按 partial 处理，避免把"没读懂"当成"读完了"。
 if(!specific&&printed.type==='ENCHANTMENT'&&result.semanticStatus==='partial'&&unknown.length===0
   &&/^\+(?:\{\d+\}|\d+)\/\+(?:\{\d+\}|\d+)[。.]?$/.test(text)
   &&effects.length===1&&effects[0].operation==='add-stats'
   &&effects[0].attack.value!=null&&effects[0].health.value!=null)result.semanticStatus='resolved';
 if(result.semanticStatus==='partial')unknown.push('unparsed-rule-clauses');
 const hasUnknown=unknown.length>0;
 result.forecastStatus=!effects.length&&ownKeywordOnly?'no-triggered-effect':unknown.includes('script-parameter-unknown')?'unknown':result.semanticStatus==='unsupported'?'unknown':hasUnknown?'known-prefix':live?'deterministic':'static-only';
 if(result.semanticStatus==='unsupported')unknown.push('unmodeled-operation');
 result.unknown=[...new Set(unknown)];result.effectId=fingerprint({cardId,text,rulesetId:result.rulesetId,ownMechanics:[...own].sort()});result.instanceHash=fingerprint({effectId:result.effectId,triggers,effects,duration,cost:result.cost});return result;
}
module.exports={compileEffect,statPairsFromText};
